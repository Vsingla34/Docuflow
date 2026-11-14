// AUDIT fix C6 (Code Review and Change Report, Phase 3): "No employee exit control."
//
// Finding: "Status Exited exists but there is no handover checklist, no block while assets are
// assigned, and deleteEmployee does not check custodian assets or open documents." Fix text:
// "exit workflow that must clear assets, and block delete if referenced."
//
// This module is the pure logic behind both halves of that fix, mirroring the shape of
// lib/assetLock.ts's "open document" check (AUDIT fix C1) -- a plain function over a structural
// slice of AssetState, easy to unit test, called from store/AssetStore.tsx's saveEmployee (the
// "must clear assets before exit" half) and deleteEmployee (the "block delete if referenced"
// half, which additionally covers open documents -- deleting an employee who initiated a still-
// open requisition/PO/transfer/etc. would erase the only record of who did, not just orphan an
// asset).
//
// Scope note (disclosed): this is a client-side, in-memory guard -- like deleteVendor/
// deleteDepartment/deleteCategory/deleteLocation already in this file, it is not re-enforced by a
// database RLS policy or RPC. That matches this finding's Medium severity/P2 priority (it is an
// admin-workflow safeguard, not a security control like A1's authorisation gap); a determined
// direct-API caller could still delete an employee row the UI would have blocked. Hardening that
// further is the same kind of server-side-enforcement work A1/A4 already cover for other actions,
// not something this finding's own fix text asked for.

import { AmcContract, Asset, Disposal, DocStatus, GatePass, PurchaseOrder, Replacement, Requisition, ServiceTicket, Transfer } from '../types';

export type EmployeeDocCollection =
    | 'requisitions' | 'purchaseOrders' | 'transfers' | 'gatePasses'
    | 'amcContracts' | 'serviceTickets' | 'replacements' | 'disposals';

export interface OpenEmployeeDocumentRef {
    collection: EmployeeDocCollection;
    id: string;
    docNo: string;
    status: DocStatus;
    label: string;
}

/** The slice of AssetState this module needs -- structural, so lighter stand-ins in tests
 *  (and the real AssetState) both satisfy it without extra mapping. */
export interface EmployeeDocSourceState {
    requisitions: Pick<Requisition, 'id' | 'prNo' | 'status' | 'requestedById'>[];
    purchaseOrders: Pick<PurchaseOrder, 'id' | 'poNo' | 'status' | 'createdById'>[];
    transfers: Pick<Transfer, 'id' | 'transferNo' | 'status' | 'requestedById'>[];
    gatePasses: Pick<GatePass, 'id' | 'gatePassNo' | 'status' | 'issuedById'>[];
    amcContracts: Pick<AmcContract, 'id' | 'contractNo' | 'status' | 'ownerId'>[];
    serviceTickets: Pick<ServiceTicket, 'id' | 'ticketNo' | 'status' | 'reportedById'>[];
    replacements: Pick<Replacement, 'id' | 'replacementNo' | 'status' | 'requestedById'>[];
    disposals: Pick<Disposal, 'id' | 'disposalNo' | 'status' | 'requestedById'>[];
}

export interface EmployeeExitSourceState extends EmployeeDocSourceState {
    assets: Pick<Asset, 'id' | 'custodianId' | 'assetTag' | 'name'>[];
}

// A document in one of these statuses is done -- it no longer needs its initiator's own record
// to stay in place for anyone to make sense of it. Each collection's own lifecycle decides what
// "done" means for it, same reasoning as lib/assetLock.ts's TERMINAL_DEFAULT/TERMINAL_GATE_PASS.
const TERMINAL_DEFAULT: DocStatus[] = [DocStatus.Completed, DocStatus.Cancelled, DocStatus.Rejected];
const TERMINAL_GATE_PASS: DocStatus[] = [DocStatus.Returned, DocStatus.Cancelled, DocStatus.Rejected];
// A requisition that's Approved but not yet converted is still open (someone still needs to act
// on it); once Converted to PO (or Rejected/Cancelled) there's nothing further for it to do.
const TERMINAL_REQUISITION: DocStatus[] = [DocStatus.Rejected, DocStatus.Cancelled, DocStatus.Converted];
// An Active AMC contract is still an open commitment its owner is responsible for; Renewed means
// a successor contract now carries that forward, so the old one is done too.
const TERMINAL_AMC: DocStatus[] = [DocStatus.Expired, DocStatus.Terminated, DocStatus.Renewed, DocStatus.Rejected, DocStatus.Cancelled];
const TERMINAL_SERVICE_TICKET: DocStatus[] = [DocStatus.Closed, DocStatus.Rejected, DocStatus.Cancelled];

/** Every asset this employee is currently the custodian of. */
export const custodianAssets = <T extends { custodianId?: string }>(employeeId: string, assets: T[]): T[] =>
    assets.filter(a => a.custodianId === employeeId);

/** Every still-open document that names this employee as its requester/owner/issuer/reporter. */
export const findOpenEmployeeDocumentRefs = (employeeId: string, state: EmployeeDocSourceState): OpenEmployeeDocumentRef[] => {
    const refs: OpenEmployeeDocumentRef[] = [];
    for (const r of state.requisitions) {
        if (r.requestedById === employeeId && !TERMINAL_REQUISITION.includes(r.status)) {
            refs.push({ collection: 'requisitions', id: r.id, docNo: r.prNo, status: r.status, label: `Requisition ${r.prNo} (${r.status})` });
        }
    }
    for (const po of state.purchaseOrders) {
        if (po.createdById === employeeId && !TERMINAL_DEFAULT.includes(po.status)) {
            refs.push({ collection: 'purchaseOrders', id: po.id, docNo: po.poNo, status: po.status, label: `Purchase Order ${po.poNo} (${po.status})` });
        }
    }
    for (const t of state.transfers) {
        if (t.requestedById === employeeId && !TERMINAL_DEFAULT.includes(t.status)) {
            refs.push({ collection: 'transfers', id: t.id, docNo: t.transferNo, status: t.status, label: `Transfer ${t.transferNo} (${t.status})` });
        }
    }
    for (const g of state.gatePasses) {
        if (g.issuedById === employeeId && !TERMINAL_GATE_PASS.includes(g.status)) {
            refs.push({ collection: 'gatePasses', id: g.id, docNo: g.gatePassNo, status: g.status, label: `Gate pass ${g.gatePassNo} (${g.status})` });
        }
    }
    for (const c of state.amcContracts) {
        if (c.ownerId === employeeId && !TERMINAL_AMC.includes(c.status)) {
            refs.push({ collection: 'amcContracts', id: c.id, docNo: c.contractNo, status: c.status, label: `AMC contract ${c.contractNo} (${c.status})` });
        }
    }
    for (const s of state.serviceTickets) {
        if (s.reportedById === employeeId && !TERMINAL_SERVICE_TICKET.includes(s.status)) {
            refs.push({ collection: 'serviceTickets', id: s.id, docNo: s.ticketNo, status: s.status, label: `Service ticket ${s.ticketNo} (${s.status})` });
        }
    }
    for (const rp of state.replacements) {
        if (rp.requestedById === employeeId && !TERMINAL_DEFAULT.includes(rp.status)) {
            refs.push({ collection: 'replacements', id: rp.id, docNo: rp.replacementNo, status: rp.status, label: `Replacement ${rp.replacementNo} (${rp.status})` });
        }
    }
    for (const d of state.disposals) {
        if (d.requestedById === employeeId && !TERMINAL_DEFAULT.includes(d.status)) {
            refs.push({ collection: 'disposals', id: d.id, docNo: d.disposalNo, status: d.status, label: `Disposal ${d.disposalNo} (${d.status})` });
        }
    }
    return refs;
};

const describeAssets = (held: { assetTag?: string; name?: string }[]): string => {
    const sample = held.slice(0, 3).map(a => a.assetTag || a.name || 'unnamed asset').join(', ');
    const more = held.length > 3 ? ` and ${held.length - 3} more` : '';
    return `${sample}${more}`;
};

const describeOpenDocs = (refs: OpenEmployeeDocumentRef[]): string => refs.map(r => r.label).join(', ');

/** AUDIT fix C6, "must clear assets" half: an employee cannot be marked Exited while still the
 *  custodian of any asset -- this is the handover step the report asked for. Custody has to be
 *  formally cleared (a transfer, a return to store) before HR can close out the exit; nothing
 *  else in the app currently stops a custodian field from silently pointing at someone who's
 *  gone. */
export const canExitEmployee = (
    employeeId: string,
    assets: Pick<Asset, 'id' | 'custodianId' | 'assetTag' | 'name'>[],
): { ok: boolean; error?: string } => {
    const held = custodianAssets(employeeId, assets);
    if (held.length === 0) return { ok: true };
    return {
        ok: false,
        error: `Cannot mark this employee Exited: they are still the custodian of ${held.length} asset(s) (${describeAssets(held)}). Transfer or return them to store first.`,
    };
};

/** AUDIT fix C6, "block delete if referenced" half: deleteEmployee must never silently orphan an
 *  asset's custodian field, and must never erase the only record of who requested/owns/issued/
 *  reported a document that's still open. A terminal document (Completed/Rejected/Cancelled/...)
 *  is a closed historical record -- deleting the employee who created it doesn't change what
 *  happened, so those are left out of this check (same reasoning lib/assetLock.ts uses for which
 *  documents still "hold" an asset). */
export const canDeleteEmployee = (employeeId: string, state: EmployeeExitSourceState): { ok: boolean; error?: string } => {
    const held = custodianAssets(employeeId, state.assets);
    if (held.length > 0) {
        return {
            ok: false,
            error: `Cannot delete: ${held.length} asset(s) are currently assigned to this employee (${describeAssets(held)}). Reassign them first.`,
        };
    }
    const refs = findOpenEmployeeDocumentRefs(employeeId, state);
    if (refs.length > 0) {
        return {
            ok: false,
            error: `Cannot delete: this employee is referenced on ${refs.length} still-open document(s) -- ${describeOpenDocs(refs)}.`,
        };
    }
    return { ok: true };
};