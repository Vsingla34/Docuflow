import { Asset, AssetState, AssetStatus, CustodyAck, Employee, LIVE_ASSET_STATUSES } from '../types';
import { today } from './format';

/**
 * Custody acknowledgement: an employee signs to say "this asset is with me, in this condition,
 * and I will look after it". Pure rules here (no store, no React) so they can be tested.
 *
 * The e-signature is a "simple" electronic signature under the IT Act: the person's typed name
 * (which must match their employee record), their drawn signature, the time, and a SHA-256 hash
 * over all of it. It is not an Aadhaar eSign / Digital Signature Certificate.
 */

export const ACK_REASONS = ['Assigned', 'Transferred', 'Periodic check', 'Requested'] as const;

export const custodyStatement = (a: { assetTag: string; assetName: string }): string =>
    `I confirm that the asset ${a.assetTag} (${a.assetName}) is in my custody and was received in the condition shown. `
    + 'I will use it only for company work, keep it safe, report any loss, damage or fault promptly, '
    + 'and return it when asked or when I leave the company.';

/** A pending acknowledgement for an asset the employee currently holds. */
export const buildAck = (input: {
    id: string; ackNo: string; asset: Asset; employee: Pick<Employee, 'id' | 'name'>;
    reason: string; refNo?: string; requestedBy: string; requestedOn?: string;
}): CustodyAck => ({
    id: input.id,
    ackNo: input.ackNo,
    assetId: input.asset.id,
    assetTag: input.asset.assetTag,
    assetName: input.asset.name,
    serialNumber: input.asset.serialNumber || undefined,
    conditionAtHandover: input.asset.condition,
    employeeId: input.employee.id,
    employeeName: input.employee.name,
    reason: input.reason,
    refNo: input.refNo,
    statement: custodyStatement({ assetTag: input.asset.assetTag, assetName: input.asset.name }),
    status: 'Pending',
    requestedOn: input.requestedOn || today(),
    requestedBy: input.requestedBy,
});

const normName = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
const PNG_PREFIX = 'data:image/png;base64,';
export const MAX_SIGNATURE_CHARS = 80_000;

export interface SignInput { typedName: string; signatureData: string; confirmed: boolean }

/** What is wrong with a signing attempt, or null if it can go ahead. */
export const validateSigning = (ack: CustodyAck, input: SignInput, signer: Pick<Employee, 'id' | 'name'> | undefined): string | null => {
    if (ack.status !== 'Pending') return `This acknowledgement is already ${ack.status.toLowerCase()}.`;
    if (!signer) return 'Your login is not linked to an employee record, so you cannot sign.';
    if (signer.id !== ack.employeeId) return `This acknowledgement is for ${ack.employeeName}; only they can sign it.`;
    if (!input.confirmed) return 'Tick the box to confirm the statement.';
    if (!input.typedName.trim()) return 'Type your full name.';
    if (normName(input.typedName) !== normName(ack.employeeName)) return `Type your name exactly as it is on record: ${ack.employeeName}.`;
    if (!input.signatureData.startsWith(PNG_PREFIX) || input.signatureData.length < PNG_PREFIX.length + 100) return 'Draw your signature in the box.';
    if (input.signatureData.length > MAX_SIGNATURE_CHARS) return 'The signature image is too large. Clear it and sign again.';
    return null;
};

export const validateDecline = (ack: CustodyAck, reason: string, signer: Pick<Employee, 'id'> | undefined): string | null => {
    if (ack.status !== 'Pending') return `This acknowledgement is already ${ack.status.toLowerCase()}.`;
    if (!signer || signer.id !== ack.employeeId) return `Only ${ack.employeeName} can decline this.`;
    if (!reason.trim()) return 'Say why you are declining (for example "this is not with me").';
    return null;
};

const toHex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');

/** Canonical text the hash covers. Any change to who, what, when or the signature changes the hash. */
export const signedContent = (ack: Pick<CustodyAck, 'id' | 'assetId' | 'assetTag' | 'employeeId' | 'statement' | 'conditionAtHandover' | 'typedName' | 'signedOn' | 'signatureData' | 'remarks'>): string =>
    [ack.id, ack.assetId, ack.assetTag, ack.employeeId, ack.statement, ack.conditionAtHandover || '', ack.typedName || '', ack.signedOn || '', ack.remarks || '', ack.signatureData || ''].join('␟');

export const hashSignedContent = async (ack: Parameters<typeof signedContent>[0]): Promise<string> => {
    const data = new TextEncoder().encode(signedContent(ack));
    return toHex(await globalThis.crypto.subtle.digest('SHA-256', data));
};

/** True when a signed record still matches the hash taken when it was signed. */
export const verifyAck = async (ack: CustodyAck): Promise<boolean> =>
    ack.status === 'Signed' && !!ack.signatureHash && (await hashSignedContent(ack)) === ack.signatureHash;

/** Applies a validated signature to a pending acknowledgement. */
export const signAck = async (ack: CustodyAck, input: SignInput, signedOn: string, remarks?: string): Promise<CustodyAck> => {
    const signed: CustodyAck = { ...ack, status: 'Signed', typedName: input.typedName.trim().replace(/\s+/g, ' '), signatureData: input.signatureData, signedOn, remarks: remarks?.trim() || undefined };
    return { ...signed, signatureHash: await hashSignedContent(signed) };
};

/** Where an employee's custody of one asset stands: the most recent live acknowledgement for that person. */
export const ackFor = (acks: CustodyAck[], assetId: string, employeeId: string | undefined): CustodyAck | undefined => {
    if (!employeeId) return undefined;
    return acks
        .filter(a => a.assetId === assetId && a.employeeId === employeeId && a.status !== 'Withdrawn')
        .sort((a, b) => (b.requestedOn + b.id).localeCompare(a.requestedOn + a.id))[0];
};

export type CustodyState = 'Signed' | 'Pending' | 'Declined' | 'Not requested' | 'No custodian';
export const custodyStateOf = (asset: Pick<Asset, 'id' | 'custodianId'>, acks: CustodyAck[]): { state: CustodyState; ack?: CustodyAck } => {
    if (!asset.custodianId) return { state: 'No custodian' };
    const ack = ackFor(acks, asset.id, asset.custodianId);
    return ack ? { state: ack.status as CustodyState, ack } : { state: 'Not requested' };
};

/** Assets that have a custodian but no signed or pending acknowledgement from them (declined ones included, so they get chased). */
export const assetsNeedingAck = (state: Pick<AssetState, 'assets' | 'custodyAcks' | 'employees'>): Asset[] =>
    state.assets.filter(a => {
        if (!a.custodianId || a.archivedOn || a.status === AssetStatus.InStore || !LIVE_ASSET_STATUSES.includes(a.status)) return false;
        if (!state.employees.some(e => e.id === a.custodianId)) return false;
        const s = custodyStateOf(a, state.custodyAcks || []).state;
        return s === 'Not requested' || s === 'Declined';
    });

export const pendingFor = (acks: CustodyAck[], employeeId: string | undefined): CustodyAck[] =>
    employeeId ? acks.filter(a => a.employeeId === employeeId && a.status === 'Pending') : [];

/** Newest first; used by the admin list. */
export const sortAcks = (acks: CustodyAck[]): CustodyAck[] =>
    [...acks].sort((a, b) => (b.requestedOn + b.id).localeCompare(a.requestedOn + a.id));