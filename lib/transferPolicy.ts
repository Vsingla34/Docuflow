import { TransferType } from '../types';

/**
 * Which transfers go through the DOA approval chain. Issuing an asset to an employee or changing
 * its custodian ("Issue / Custodian Change") is routine day-to-day work and is approved
 * automatically: it needs no DOA rule, creates no pending approval, and goes straight to
 * Approved. Every other transfer type (location, department, inter-branch, return to store)
 * still follows the DOA rules for Asset Transfer.
 */
export function transferNeedsApproval(type: TransferType): boolean {
    return type !== TransferType.Custodian;
}