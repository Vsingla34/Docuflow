// Inventory: received goods wait here until they are assigned to an employee or department.
// Pure helpers (no store/React) so the rules are unit-tested.

import {
    Asset, AssetCondition, AssetEventType, AssetStatus, Criticality, Employee, InventoryItem, InventoryStatus,
} from '../types';
import { parseFlexibleDate } from './dateInput';

export interface AssignmentInput {
    /** Employee receiving the unit (optional if a department is given). */
    employeeId?: string;
    /** Department receiving the unit (optional if an employee is given). */
    departmentId?: string;
    locationId: string;
    /** Date the unit was put to use; depreciation starts here. ISO yyyy-mm-dd. */
    assignedOn: string;
}

/** A unit still waiting in inventory. Also covers a unit whose asset already exists (e.g. the
 *  inventory record failed to save after the asset did) so it is never offered twice. */
export const isInInventory = (item: InventoryItem, assets: Pick<Asset, 'id' | 'assetTag'>[]): boolean =>
    item.status === InventoryStatus.InInventory
    // A moved-in legacy asset keeps its tag (it is archived, not deleted), so it is exempt from the tag check.
    && !assets.some(a => a.id === item.assetId || (a.id !== item.legacyAssetId && a.assetTag.toLowerCase() === item.itemTag.toLowerCase()));

/** An existing asset that is sitting unassigned in the store: it belongs in Inventory, not the register. */
export const canMoveToInventory = (a: Asset, alreadyMovedAssetIds: Set<string>): boolean =>
    a.status === AssetStatus.InStore && !a.custodianId && !a.archivedOn && a.ownershipType !== 'Leased' && !alreadyMovedAssetIds.has(a.id);

/** The inventory record for an existing asset being moved in. Same tag, cost and depreciation settings. */
export const inventoryItemFromAsset = (a: Asset, newId: string): InventoryItem => ({
    id: newId,
    itemTag: a.assetTag,
    name: a.name,
    categoryId: a.categoryId,
    variantId: a.variantId,
    serialNumber: a.serialNumber,
    vendorId: a.vendorId,
    poNo: a.poNo,
    grnNo: a.grnNo || '—',
    grnId: '',
    invoiceNo: a.invoiceNo,
    locationId: a.locationId,
    departmentId: a.departmentId,
    receivedOn: a.purchaseDate,
    purchaseCost: a.purchaseCost,
    costBreakdown: a.costBreakdown,
    usefulLifeYears: a.usefulLifeYears,
    salvageValuePct: a.salvageValuePct,
    depreciationMethod: a.depreciationMethod,
    status: InventoryStatus.InInventory,
    legacyAssetId: a.id,
});

export const validateAssignment = (
    item: InventoryItem,
    input: AssignmentInput,
    employees: Pick<Employee, 'id' | 'departmentId'>[],
    todayIso: string,
): string | null => {
    if (item.status !== InventoryStatus.InInventory) return 'This item has already been assigned.';
    if (!input.employeeId && !input.departmentId) return 'Choose an employee or a department to assign this item to.';
    if (input.employeeId && !employees.some(e => e.id === input.employeeId)) return 'The selected employee no longer exists.';
    if (!input.locationId) return 'Choose the location where the item will be used.';
    const d = parseFlexibleDate(input.assignedOn);
    if (!d) return 'Enter a valid assignment date.';
    if (d < item.receivedOn) return `The assignment date cannot be before the goods were received (${item.receivedOn}).`;
    if (d > todayIso) return 'The assignment date cannot be in the future.';
    return null;
};

/** Department the new asset is booked to: the one chosen, else the employee's, else the GRN's. */
export const resolveAssignmentDepartment = (
    item: InventoryItem,
    input: AssignmentInput,
    employees: Pick<Employee, 'id' | 'departmentId'>[],
): string =>
    input.departmentId
    || employees.find(e => e.id === input.employeeId)?.departmentId
    || item.departmentId;

/** Builds the Asset created when an inventory item is assigned. Capitalised (and so depreciating)
 *  from the assignment date; the purchase date stays the receipt date. The tag is the one issued at GRN. */
export const assetFromInventory = (
    item: InventoryItem,
    input: AssignmentInput,
    ctx: { assetId: string; departmentId: string; actor: string; trackComponents?: boolean; uid: (prefix: string) => string },
): Asset => ({
    id: ctx.assetId,
    assetTag: item.itemTag,
    name: item.name,
    categoryId: item.categoryId,
    variantId: item.variantId,
    serialNumber: item.serialNumber,
    status: AssetStatus.InUse,
    condition: AssetCondition.New,
    criticality: ctx.trackComponents ? Criticality.Medium : Criticality.Low,
    custodianId: input.employeeId || undefined,
    departmentId: ctx.departmentId,
    locationId: input.locationId,
    vendorId: item.vendorId,
    poNo: item.poNo,
    grnNo: item.grnNo,
    invoiceNo: item.invoiceNo,
    purchaseDate: item.receivedOn,
    capitalizedOn: input.assignedOn,
    purchaseCost: item.purchaseCost,
    costBreakdown: item.costBreakdown,
    usefulLifeYears: item.usefulLifeYears,
    salvageValuePct: item.salvageValuePct,
    depreciationMethod: item.depreciationMethod,
    history: [
        { id: ctx.uid('evt'), date: item.receivedOn, type: AssetEventType.Received, title: 'Received into inventory', detail: `GRN ${item.grnNo}${item.poNo ? ` against ${item.poNo}` : ''}`, actor: ctx.actor, refNo: item.grnNo },
        { id: ctx.uid('evt'), date: input.assignedOn, type: AssetEventType.Assigned, title: 'Assigned and capitalised', detail: 'Moved from inventory to the asset register; depreciation starts from this date.', actor: ctx.actor, refNo: item.grnNo },
    ],
} as Asset);

export const markAssigned = (item: InventoryItem, assetId: string, input: AssignmentInput): InventoryItem => ({
    ...item,
    status: InventoryStatus.Assigned,
    assetId,
    assignedOn: input.assignedOn,
    assignedToEmployeeId: input.employeeId || undefined,
    assignedToDepartmentId: input.departmentId || undefined,
});

/** Label sheets print from Asset-shaped records; this lets the same sheet print stock labels
 *  (the printed "Cap. Date" shows the receipt date until the unit is assigned). */
export const inventoryItemAsLabelAsset = (item: InventoryItem): Asset => ({
    id: item.id, assetTag: item.itemTag, name: item.name, categoryId: item.categoryId, serialNumber: item.serialNumber,
    locationId: item.locationId, departmentId: item.departmentId, purchaseDate: item.receivedOn, capitalizedOn: item.receivedOn,
    purchaseCost: item.purchaseCost, status: AssetStatus.InStore, condition: AssetCondition.New, criticality: Criticality.Low,
    usefulLifeYears: item.usefulLifeYears, salvageValuePct: item.salvageValuePct, depreciationMethod: item.depreciationMethod, history: [],
} as Asset);