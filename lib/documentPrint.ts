import { formatCurrency, formatDate } from './format';
import { CustodyAck, GatePass, Grn, PurchaseOrder, PurchaseOrderLine, Vendor } from '../types';


const escapeHtml = (value: string | number | null | undefined): string =>
  String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const SHARED_STYLES = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Segoe UI', Arial, sans-serif; color: #0F172A; background: #fff; padding: 16mm 14mm; }
  .doc-header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0F172A; padding-bottom: 10px; margin-bottom: 16px; }
  .doc-header .company { display: flex; align-items: center; gap: 10px; }
  .doc-header .logo { width: 40px; height: 40px; object-fit: contain; border-radius: 6px; }
  .doc-header .company-name { font-size: 16px; font-weight: 800; }
  .doc-header .doc-title { text-align: right; }
  .doc-header .doc-title h1 { font-size: 18px; font-weight: 800; letter-spacing: 0.5px; text-transform: uppercase; }
  .doc-header .doc-title p { font-size: 11px; color: #475569; font-family: 'Courier New', monospace; margin-top: 2px; }
  .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 24px; font-size: 11px; margin-bottom: 16px; }
  .meta-grid .label { color: #64748B; }
  .meta-grid .value { font-weight: 600; text-align: right; }
  .party-block { border: 1px solid #E2E8F0; border-radius: 8px; padding: 10px 12px; margin-bottom: 16px; }
  .party-block .title { font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; color: #64748B; margin-bottom: 4px; }
  .party-block .name { font-size: 13px; font-weight: 700; }
  .party-block .line { font-size: 11px; color: #334155; margin-top: 1px; }
  table.items { width: 100%; border-collapse: collapse; font-size: 11px; margin-bottom: 14px; }
  table.items th { text-align: left; background: #F1F5F9; padding: 6px 8px; border: 1px solid #E2E8F0; font-size: 10px; text-transform: uppercase; letter-spacing: 0.3px; color: #475569; }
  table.items td { padding: 6px 8px; border: 1px solid #E2E8F0; vertical-align: top; }
  table.items td.num, table.items th.num { text-align: right; }
  .totals { display: flex; justify-content: flex-end; margin-bottom: 20px; }
  .totals table { font-size: 12px; }
  .totals td { padding: 3px 10px; }
  .totals td.label { color: #64748B; text-align: right; }
  .totals td.value { text-align: right; font-weight: 600; min-width: 90px; }
  .totals tr.grand td { font-weight: 800; font-size: 14px; border-top: 1.5px solid #0F172A; padding-top: 6px; }
  .terms { font-size: 10px; color: #475569; margin-bottom: 20px; }
  .terms .title { font-weight: 700; color: #0F172A; margin-bottom: 2px; }
  .signatures { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-top: 40px; }
  .signatures .box { border-top: 1px solid #0F172A; padding-top: 6px; font-size: 10px; color: #475569; }
  .footer-note { margin-top: 24px; font-size: 9px; color: #94A3B8; text-align: center; }
  @media print { body { padding: 10mm 12mm; } }
`;


const openPrintWindow = (title: string, bodyHtml: string) => {
  const printWin = window.open('', '_blank', 'width=900,height=1000');
  if (!printWin) return;
  printWin.document.write(`
    <!DOCTYPE html>
    <html>
      <head>
        <title>${escapeHtml(title)}</title>
        <meta charset="utf-8" />
        <style>${SHARED_STYLES}</style>
      </head>
      <body onload="window.print(); window.close();">
        ${bodyHtml}
      </body>
    </html>
  `);
  printWin.document.close();
};

const headerHtml = (companyName: string, companyLogoUrl: string | undefined, docTitle: string, docNo: string, dateLabel: string, dateValue: string) => `
  <div class="doc-header">
    <div class="company">
      ${companyLogoUrl ? `<img class="logo" src="${escapeHtml(companyLogoUrl)}" alt="logo" />` : ''}
      <div>
        <div class="company-name">${escapeHtml(companyName || 'Your Company')}</div>
        <div style="font-size:10px;color:#64748B;">Asset Lifecycle Management</div>
      </div>
    </div>
    <div class="doc-title">
      <h1>${escapeHtml(docTitle)}</h1>
      <p>${escapeHtml(docNo)}</p>
      <p>${escapeHtml(dateLabel)}: ${escapeHtml(formatDate(dateValue))}</p>
    </div>
  </div>
`;


export const printPurchaseOrder = (
  po: PurchaseOrder,
  vendor: Vendor | undefined,
  companyName: string,
  companyLogoUrl: string | undefined,
  deliverToLocationName: string,
  departmentName: string,
) => {
  const lineRows = po.lines.map((l: PurchaseOrderLine) => `
    <tr>
      <td>${escapeHtml(l.description)}</td>
      <td class="num">${escapeHtml(l.quantity)}</td>
      <td class="num">${escapeHtml(formatCurrency(l.unitPrice))}</td>
      <td class="num">${escapeHtml(l.taxPercent)}%</td>
      <td class="num">${escapeHtml(formatCurrency(l.quantity * l.unitPrice * (1 + l.taxPercent / 100)))}</td>
    </tr>
  `).join('');

  const body = `
    ${headerHtml(companyName, companyLogoUrl, 'Purchase Order', po.poNo, 'Order Date', po.orderDate)}
    <div class="meta-grid">
      <div><span class="label">Expected Delivery</span></div><div class="value">${escapeHtml(formatDate(po.expectedDeliveryDate))}</div>
      <div><span class="label">Deliver To</span></div><div class="value">${escapeHtml(deliverToLocationName)}</div>
      <div><span class="label">Department</span></div><div class="value">${escapeHtml(departmentName)}</div>
      <div><span class="label">Source Requisition</span></div><div class="value">${escapeHtml(po.prNo || (po.isEmergencyPurchase ? 'Emergency purchase (no requisition)' : '—'))}</div>
    </div>
    <div class="party-block">
      <div class="title">Vendor</div>
      <div class="name">${escapeHtml(vendor?.name || '—')}</div>
      ${vendor?.address ? `<div class="line">${escapeHtml(vendor.address)}</div>` : ''}
      ${vendor?.gstin ? `<div class="line">GSTIN: ${escapeHtml(vendor.gstin)}</div>` : ''}
      ${vendor?.contactPerson ? `<div class="line">Attn: ${escapeHtml(vendor.contactPerson)}${vendor.phone ? ` · ${escapeHtml(vendor.phone)}` : ''}${vendor.email ? ` · ${escapeHtml(vendor.email)}` : ''}</div>` : ''}
    </div>
    <table class="items">
      <thead><tr><th>Description</th><th class="num">Qty</th><th class="num">Unit Price</th><th class="num">Tax</th><th class="num">Amount</th></tr></thead>
      <tbody>${lineRows}</tbody>
    </table>
    <div class="totals">
      <table>
        <tr><td class="label">Subtotal</td><td class="value">${escapeHtml(formatCurrency(po.subTotal))}</td></tr>
        <tr><td class="label">Tax</td><td class="value">${escapeHtml(formatCurrency(po.taxTotal))}</td></tr>
        <tr class="grand"><td class="label">Grand Total</td><td class="value">${escapeHtml(formatCurrency(po.grandTotal))}</td></tr>
      </table>
    </div>
    <div class="terms">
      <p class="title">Payment Terms</p><p>${escapeHtml(po.paymentTerms || '—')}</p>
      <p class="title" style="margin-top:8px;">Warranty Terms</p><p>${escapeHtml(po.warrantyTerms || '—')}</p>
      ${po.remarks ? `<p class="title" style="margin-top:8px;">Remarks</p><p>${escapeHtml(po.remarks)}</p>` : ''}
    </div>
    <div class="signatures">
      <div class="box">Authorized Signatory (Buyer)</div>
      <div class="box">Vendor Acknowledgement</div>
    </div>
    <p class="footer-note">This is a system-generated purchase order from ${escapeHtml(companyName || 'the company')}'s Asset Lifecycle Manager.</p>
  `;
  openPrintWindow(`Purchase Order ${po.poNo}`, body);
};


export const printGrn = (
  grn: Grn,
  vendor: Vendor | undefined,
  companyName: string,
  companyLogoUrl: string | undefined,
  receivedAtLocationName: string,
  receivedByName: string,
) => {
  const lineRows = grn.lines.map(l => `
    <tr>
      <td>${escapeHtml(l.description)}</td>
      <td class="num">${escapeHtml(l.orderedQty)}</td>
      <td class="num">${escapeHtml(l.acceptedQty)}</td>
      <td class="num">${escapeHtml(l.rejectedQty)}</td>
      <td>${escapeHtml(l.serialNumbers.join(', ') || '—')}</td>
      <td class="num">${escapeHtml(formatCurrency(l.unitPrice * l.acceptedQty))}</td>
    </tr>
  `).join('');

  const body = `
    ${headerHtml(companyName, companyLogoUrl, 'Goods Receipt Note', grn.grnNo, 'Received On', grn.receivedOn)}
    <div class="meta-grid">
      <div><span class="label">Against PO</span></div><div class="value">${escapeHtml(grn.poNo)}</div>
      <div><span class="label">Received At</span></div><div class="value">${escapeHtml(receivedAtLocationName)}</div>
      <div><span class="label">Received By</span></div><div class="value">${escapeHtml(receivedByName)}</div>
      <div><span class="label">Invoice No.</span></div><div class="value">${escapeHtml(grn.invoiceNo)}</div>
      <div><span class="label">Invoice Date</span></div><div class="value">${escapeHtml(formatDate(grn.invoiceDate))}</div>
    </div>
    <div class="party-block">
      <div class="title">Vendor</div>
      <div class="name">${escapeHtml(vendor?.name || '—')}</div>
      ${vendor?.address ? `<div class="line">${escapeHtml(vendor.address)}</div>` : ''}
      ${vendor?.gstin ? `<div class="line">GSTIN: ${escapeHtml(vendor.gstin)}</div>` : ''}
    </div>
    <table class="items">
      <thead><tr><th>Description</th><th class="num">Ordered</th><th class="num">Accepted</th><th class="num">Rejected</th><th>Serial No(s)</th><th class="num">Value</th></tr></thead>
      <tbody>${lineRows}</tbody>
    </table>
    <div class="totals">
      <table>
        <tr class="grand"><td class="label">Invoice Value</td><td class="value">${escapeHtml(formatCurrency(grn.invoiceValue))}</td></tr>
      </table>
    </div>
    ${grn.inspectionRemarks ? `<div class="terms"><p class="title">Inspection Remarks</p><p>${escapeHtml(grn.inspectionRemarks)}</p></div>` : ''}
    <div class="signatures">
      <div class="box">Received By (Store)</div>
      <div class="box">Quality / Inspection Sign-off</div>
    </div>
    <p class="footer-note">This is a system-generated goods receipt note from ${escapeHtml(companyName || 'the company')}'s Asset Lifecycle Manager.</p>
  `;
  openPrintWindow(`GRN ${grn.grnNo}`, body);
};


export const printGatePass = (
  gatePass: GatePass,
  companyName: string,
  companyLogoUrl: string | undefined,
  fromLocationName: string,
  issuedByName: string,
  assetRows: { assetTag: string; name: string }[],
) => {
  const rows = assetRows.map(a => `
    <tr><td style="font-family:'Courier New',monospace;">${escapeHtml(a.assetTag)}</td><td>${escapeHtml(a.name)}</td></tr>
  `).join('');

  const body = `
    ${headerHtml(companyName, companyLogoUrl, `${gatePass.type} Gate Pass`, gatePass.gatePassNo, 'Issue Date', gatePass.issueDate)}
    <div class="meta-grid">
      <div><span class="label">Purpose</span></div><div class="value">${escapeHtml(gatePass.purpose)}</div>
      <div><span class="label">From Location</span></div><div class="value">${escapeHtml(fromLocationName)}</div>
      <div><span class="label">Destination</span></div><div class="value">${escapeHtml(gatePass.destination)}</div>
      ${gatePass.carrierName ? `<div><span class="label">Carrier / Vehicle</span></div><div class="value">${escapeHtml(gatePass.carrierName)}</div>` : ''}
      ${gatePass.expectedReturnDate ? `<div><span class="label">Expected Return</span></div><div class="value">${escapeHtml(formatDate(gatePass.expectedReturnDate))}</div>` : ''}
      <div><span class="label">Issued By</span></div><div class="value">${escapeHtml(issuedByName)}</div>
      <div><span class="label">Declared Value</span></div><div class="value">${escapeHtml(formatCurrency(gatePass.value))}</div>
    </div>
    <div class="party-block">
      <div class="title">Issued To</div>
      <div class="name">${escapeHtml(gatePass.issuedToName)} <span style="font-weight:400;color:#64748B;">(${escapeHtml(gatePass.issuedToType)})</span></div>
      ${gatePass.issuedToContact ? `<div class="line">${escapeHtml(gatePass.issuedToContact)}</div>` : ''}
    </div>
    <table class="items">
      <thead><tr><th>Asset Tag</th><th>Description</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    ${gatePass.securityRemarks ? `<div class="terms"><p class="title">Security Remarks</p><p>${escapeHtml(gatePass.securityRemarks)}</p></div>` : ''}
    <div class="signatures">
      <div class="box">Issued By</div>
      <div class="box">Security / Gate Verification</div>
    </div>
    <p class="footer-note">This is a system-generated gate pass from ${escapeHtml(companyName || 'the company')}'s Asset Lifecycle Manager — present with the asset(s) at the gate.</p>
  `;
  openPrintWindow(`Gate Pass ${gatePass.gatePassNo}`, body);
};

/** A signed (or pending) custody acknowledgement, with the drawn signature and the integrity hash. */
export const printCustodyAck = (
  ack: CustodyAck,
  companyName: string,
  companyLogoUrl: string | undefined,
) => {
  const signed = ack.status === 'Signed';
  const body = `
    ${headerHtml(companyName, companyLogoUrl, 'Custody Acknowledgement', ack.ackNo, signed ? 'Signed on' : 'Requested on', signed ? (ack.signedOn || ack.requestedOn) : ack.requestedOn)}
    <div class="meta-grid">
      <div><span class="label">Asset</span></div><div class="value">${escapeHtml(ack.assetTag)} · ${escapeHtml(ack.assetName)}</div>
      <div><span class="label">Serial number</span></div><div class="value">${escapeHtml(ack.serialNumber || '—')}</div>
      <div><span class="label">Condition at handover</span></div><div class="value">${escapeHtml(ack.conditionAtHandover || '—')}</div>
      <div><span class="label">Held by</span></div><div class="value">${escapeHtml(ack.employeeName)}</div>
      <div><span class="label">Reason</span></div><div class="value">${escapeHtml(ack.reason)}${ack.refNo ? ` (${escapeHtml(ack.refNo)})` : ''}</div>
      <div><span class="label">Status</span></div><div class="value">${escapeHtml(ack.status)}</div>
    </div>
    <div class="terms"><p class="title">Declaration</p><p>${escapeHtml(ack.statement)}</p>
      ${ack.remarks ? `<p class="title" style="margin-top:8px;">Employee remarks</p><p>${escapeHtml(ack.remarks)}</p>` : ''}
      ${ack.declinedReason ? `<p class="title" style="margin-top:8px;">Declined because</p><p>${escapeHtml(ack.declinedReason)}</p>` : ''}
    </div>
    ${signed && ack.signatureData?.startsWith('data:image/png;base64,') ? `
    <div class="signatures">
      <div class="box"><img src="${escapeHtml(ack.signatureData)}" alt="signature" style="max-height:70px;display:block;margin-bottom:4px;" />Signed electronically by ${escapeHtml(ack.typedName || ack.employeeName)} on ${escapeHtml(formatDate(ack.signedOn || ''))}</div>
      <div class="box">Record check (SHA-256)<br /><span style="font-family:'Courier New',monospace;word-break:break-all;">${escapeHtml(ack.signatureHash || '—')}</span></div>
    </div>` : ''}
    <p class="footer-note">Electronic acknowledgement recorded in ${escapeHtml(companyName || 'the company')}'s Asset Lifecycle Manager.</p>
  `;
  openPrintWindow(`Custody Acknowledgement ${ack.ackNo}`, body);
};