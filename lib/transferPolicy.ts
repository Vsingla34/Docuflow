import { TransferType } from '../types';

/**
 * Which transfers go through the DOA approval chain.
 *  - Issuing an asset to an employee / changing custodian ("Issue / Custodian Change") is routine
 *    work and is always approved automatically.
 *  - Every other transfer type follows the DOA rules for Asset Transfer, but only once such rules
 *    exist. While none are configured the transfer is approved automatically instead of being
 *    blocked with a "configure DOA rules first" error.
 * An approved transfer still has to be dispatched and received as usual.
 */
export function transferNeedsApproval(type: TransferType, hasTransferRules = true): boolean {
    if (type === TransferType.Custodian) return false;
    return hasTransferRules;
}