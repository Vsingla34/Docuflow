import React, { useState } from 'react';
import { useAssetStore } from '../store/AssetStore';
import { AssetCondition, AuditPlan, DocStatus, VerificationLine, VerificationResult } from '../types';
import { ListToolbar, TableCard, THead, Tr, Td, FilterSelect, Pager } from '../components/ui/Table';
import { usePagination } from '../lib/pagination';
import { Pill, StatusBadge } from '../components/ui/Badge';
import { Drawer, Modal } from '../components/ui/Overlay';
import { Field, Input, Select, TextArea, PrimaryButton, SecondaryButton } from '../components/ui/FormControls';
import { EmptyState } from '../components/ui/EmptyState';
import Icon from '../components/icons/Icon';
import { formatDate, today } from '../lib/format';
import { useToast } from '../components/ui/Toast';
import { canEditModule, getCustomRole } from '../lib/permissions';
// AUDIT fix C5 ("Audit does not act on findings"): Location/Custodian/Condition findings now
// queue for a separate, role-gated decision instead of being applied at sign-off automatically.
import { canDecideAuditCorrection, resultNeedsCorrectionApproval, resultNeedsWriteOff } from '../lib/audit';

const RESULT_TONE: Record<VerificationResult, 'slate' | 'green' | 'red' | 'amber'> = {
  [VerificationResult.Pending]: 'slate',
  [VerificationResult.Found]: 'green',
  [VerificationResult.NotFound]: 'red',
  [VerificationResult.LocationMismatch]: 'amber',
  [VerificationResult.CustodianMismatch]: 'amber',
  [VerificationResult.ConditionIssue]: 'amber',
};

const Audits: React.FC = () => {
  const { state, currentUser, me, createAuditPlan, recordVerification, signOffAudit, decideAuditCorrection } = useAssetStore();
  const canDecideCorrections = canDecideAuditCorrection(currentUser.role);
  const canEdit = canEditModule(getCustomRole(currentUser, state.customRoles), 'audits');
  const showToast = useToast();
  const { auditPlans, assets, locations, departments, categories, employees } = state;

  const [statusFilter, setStatusFilter] = useState('all');
  const [selected, setSelected] = useState<AuditPlan | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [signOffOpen, setSignOffOpen] = useState(false);

  const filtered = statusFilter === 'all' ? auditPlans : auditPlans.filter(p => p.status === statusFilter);
  // AUDIT fix D2: see lib/pagination.ts.
  const { pageItems: pagedPlans, ...pager } = usePagination(filtered, { resetKey: statusFilter });
  const selectedLive = selected ? auditPlans.find(p => p.id === selected.id) || selected : null;
  const assetOf = (id: string) => assets.find(a => a.id === id);
  const foundCount = selectedLive?.lines.filter(l => l.result !== VerificationResult.Pending).length || 0;

  return (
    <div>
      <ListToolbar title="Physical Verification Audits" count={filtered.length}>
        <FilterSelect value={statusFilter} onChange={setStatusFilter} options={[{ value: 'all', label: 'All statuses' }, ...Object.values(DocStatus).filter(s => auditPlans.some(p => p.status === s)).map(s => ({ value: s, label: s }))]} />
        {canEdit && <PrimaryButton icon={<Icon name="plus" className="w-4 h-4" />} onClick={() => setNewOpen(true)}>New Audit Plan</PrimaryButton>}
      </ListToolbar>

      {filtered.length === 0 ? <EmptyState icon="scan" title="No audit plans" /> : (
        <TableCard>
          <THead columns={['Audit No.', 'Title', 'Scope', 'Auditor', 'Coverage', 'Status', '']} />
          <tbody>
            {pagedPlans.map(p => (
              <Tr key={p.id} onClick={() => setSelected(p)}>
                <Td className="font-mono text-xs">{p.auditNo}</Td>
                <Td className="font-medium">{p.title}</Td>
                <Td>{p.scopeType}</Td>
                <Td>{employees.find(e => e.id === p.auditorId)?.name}</Td>
                <Td>{p.lines.filter(l => l.result !== VerificationResult.Pending).length}/{p.lines.length}</Td>
                <Td><StatusBadge status={p.status} /></Td>
                <Td><button className="text-primary text-sm font-semibold">View</button></Td>
              </Tr>
            ))}
          </tbody>
        </TableCard>
      )}
      {filtered.length > 0 && (
        <Pager page={pager.page} pageCount={pager.pageCount} pageSize={pager.pageSize} rangeLabel={pager.rangeLabel} onPageChange={pager.setPage} onPageSizeChange={pager.setPageSize} />
      )}

      <Drawer isOpen={!!selectedLive} onClose={() => setSelected(null)} title={selectedLive?.auditNo || ''} subtitle={selectedLive?.title}>
        {selectedLive && (
          <>
            <div className="flex items-center gap-2 flex-wrap">
              <StatusBadge status={selectedLive.status} />
              <Pill label={`${foundCount}/${selectedLive.lines.length} verified`} tone={foundCount === selectedLive.lines.length ? 'green' : 'amber'} />
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              <dt className="text-text-light">Planned Window</dt><dd className="text-right font-medium">{formatDate(selectedLive.plannedFrom)} – {formatDate(selectedLive.plannedTo)}</dd>
              <dt className="text-text-light">Auditor</dt><dd className="text-right font-medium">{employees.find(e => e.id === selectedLive.auditorId)?.name}</dd>
            </dl>
            <section>
              <h3 className="text-sm font-semibold mb-2">Assets in Scope</h3>
              <div className="space-y-2">
                {selectedLive.lines.map(line => (
                  <VerificationRow
                    key={line.assetId}
                    line={line}
                    assetLabel={`${assetOf(line.assetId)?.assetTag} · ${assetOf(line.assetId)?.name}`}
                    locations={locations}
                    employees={employees}
                    readOnly={selectedLive.status === DocStatus.SignedOff}
                    onSave={updated => recordVerification(selectedLive.id, updated)}
                    canDecideCorrection={canDecideCorrections}
                    onDecideCorrection={(decision, reason) => {
                      const res = decideAuditCorrection(selectedLive.id, line.assetId, decision, reason);
                      if (!res.ok) { showToast(res.error || 'Could not record the decision.', 'error'); return; }
                      showToast(decision === 'Approved' ? 'Correction applied to the register.' : 'Correction discarded.', decision === 'Approved' ? 'success' : 'error');
                    }}
                  />
                ))}
              </div>
            </section>
            {selectedLive.observations && (
              <section className="rounded-lg bg-slate-50 border border-border p-3">
                <p className="text-sm font-semibold">Sign-off Observations</p>
                <p className="text-sm text-text-light mt-1">{selectedLive.observations}</p>
                <p className="text-xs text-text-light mt-2">Signed off by {selectedLive.signedOffBy} on {formatDate(selectedLive.signedOffOn)}</p>
              </section>
            )}
            {selectedLive.status !== DocStatus.SignedOff && (
              <PrimaryButton icon={<Icon name="check" className="w-4 h-4" />} onClick={() => setSignOffOpen(true)}>Sign Off Audit</PrimaryButton>
            )}
          </>
        )}
      </Drawer>

      <Modal isOpen={newOpen} onClose={() => setNewOpen(false)} title="New Audit Plan" wide>
        <NewAuditForm
          locations={locations}
          departments={departments}
          categories={categories}
          employees={employees}
          defaultAuditorId={me?.id}
          onSubmit={async draft => {
            try {
              await createAuditPlan(draft);
              showToast('Audit plan created with assets in scope.');
              setNewOpen(false);
            } catch (e) {
              showToast(e instanceof Error ? e.message : 'Could not create audit plan.', 'error');
            }
          }}
        />
      </Modal>

      {selectedLive && (
        <Modal isOpen={signOffOpen} onClose={() => setSignOffOpen(false)} title="Sign Off Audit">
          <SignOffForm
            pendingCount={selectedLive.lines.filter(l => l.result === VerificationResult.Pending).length}
            onSubmit={async observations => {
              // AUDIT fix C5: signOffAudit is now async -- it draws a document number for every
              // Not Found finding's auto-raised write-off disposal before committing.
              await signOffAudit(selectedLive.id, observations);
              showToast('Audit signed off.');
              setSignOffOpen(false);
            }}
          />
        </Modal>
      )}
    </div>
  );
};

const VerificationRow: React.FC<{
  line: VerificationLine;
  assetLabel: string;
  locations: { id: string; name: string }[];
  employees: { id: string; name: string }[];
  readOnly: boolean;
  onSave: (line: VerificationLine) => void;
  // AUDIT fix C5 ("require approval for register corrections" / "mark Not Found as Lost
  // pending investigation with DOA-approved write-off"): a Location/Custodian/Condition
  // Mismatch finding now queues as a correction instead of silently overwriting the register,
  // and a Not Found finding auto-raises a linked write-off Disposal -- both need surfacing here.
  canDecideCorrection: boolean;
  onDecideCorrection: (decision: 'Approved' | 'Rejected', reason: string) => void;
}> = ({ line, assetLabel, locations, employees, readOnly, onSave, canDecideCorrection, onDecideCorrection }) => {
  const [result, setResult] = useState(line.result);
  const [actualLocationId, setActualLocationId] = useState(line.actualLocationId || line.expectedLocationId);
  const [actualCustodianId, setActualCustodianId] = useState(line.actualCustodianId || line.expectedCustodianId || '');
  const [condition, setCondition] = useState<AssetCondition>(line.condition || AssetCondition.Good);
  const [remarks, setRemarks] = useState(line.remarks || '');
  // AUDIT fix C5: a required evidence note for any non-Found result -- "evidence" here means a
  // text note, not a photo (see lib/audit.ts's disclosed scope cut: no file-upload infra exists
  // elsewhere in this app to build real photo capture on).
  const [evidenceNote, setEvidenceNote] = useState(line.evidenceNote || '');
  const [correctionReason, setCorrectionReason] = useState('');
  // Previously only compared `result`, so editing remarks/condition/location/custodian without
  // also changing the result dropdown left the "Save Finding" button hidden and those edits were
  // silently lost when the drawer closed.
  const dirty = result !== line.result
    || remarks !== (line.remarks || '')
    || condition !== (line.condition || AssetCondition.Good)
    || actualLocationId !== (line.actualLocationId || line.expectedLocationId)
    || actualCustodianId !== (line.actualCustodianId || line.expectedCustodianId || '')
    || evidenceNote !== (line.evidenceNote || '');
  const needsEvidence = result !== VerificationResult.Pending && result !== VerificationResult.Found;

  return (
    <div className="border border-border rounded-lg p-3 space-y-2">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium">{assetLabel}</p>
        <Pill label={line.result} tone={RESULT_TONE[line.result]} />
      </div>
      {!readOnly && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <Select value={result} onChange={e => setResult(e.target.value as VerificationResult)}>
              {Object.values(VerificationResult).map(r => <option key={r} value={r}>{r}</option>)}
            </Select>
            {result === VerificationResult.ConditionIssue && (
              <Select value={condition} onChange={e => setCondition(e.target.value as AssetCondition)}>{Object.values(AssetCondition).map(c => <option key={c} value={c}>{c}</option>)}</Select>
            )}
            {result === VerificationResult.LocationMismatch && (
              <Select value={actualLocationId} onChange={e => setActualLocationId(e.target.value)}>{locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</Select>
            )}
            {result === VerificationResult.CustodianMismatch && (
              <Select value={actualCustodianId} onChange={e => setActualCustodianId(e.target.value)}><option value="">— None —</option>{employees.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</Select>
            )}
          </div>
          <Input placeholder="Remarks (optional)" value={remarks} onChange={e => setRemarks(e.target.value)} />
          {needsEvidence && (
            <Input
              placeholder="Evidence note (required for a Found-exception result)"
              value={evidenceNote}
              onChange={e => setEvidenceNote(e.target.value)}
            />
          )}
          {dirty && (
            <SecondaryButton
              disabled={needsEvidence && !evidenceNote.trim()}
              onClick={() => onSave({
                ...line,
                result,
                actualLocationId,
                actualCustodianId: actualCustodianId || undefined,
                condition,
                remarks: remarks || undefined,
                evidenceNote: evidenceNote.trim() || undefined,
              })}
            >
              Save Finding
            </SecondaryButton>
          )}
        </>
      )}

      {/* AUDIT fix C5: a Not Found finding's auto-raised write-off disposal, surfaced here so
         it's visible on the asset rather than silently happening with no trace. */}
      {line.linkedDisposalNo && (
        <p className="text-xs text-text-light bg-slate-50 rounded px-2 py-1">
          Not Found — write-off requested under <span className="font-mono">{line.linkedDisposalNo}</span>, pending approval.
        </p>
      )}

      {/* AUDIT fix C5: a queued register correction -- decided here instead of being applied
         automatically at sign-off. */}
      {line.correctionStatus === 'Pending' && (
        canDecideCorrection ? (
          <div className="rounded-lg bg-amber-50 border border-amber-200 p-2 space-y-2">
            <p className="text-xs font-medium text-amber-800">Register correction pending approval</p>
            <Input placeholder="Reason (required)" value={correctionReason} onChange={e => setCorrectionReason(e.target.value)} />
            <div className="flex gap-2">
              <SecondaryButton disabled={!correctionReason.trim()} onClick={() => { onDecideCorrection('Approved', correctionReason); setCorrectionReason(''); }}>Approve</SecondaryButton>
              <SecondaryButton disabled={!correctionReason.trim()} onClick={() => { onDecideCorrection('Rejected', correctionReason); setCorrectionReason(''); }}>Reject</SecondaryButton>
            </div>
          </div>
        ) : (
          <p className="text-xs text-amber-700">Register correction pending approval (Admin, Management or Superadmin).</p>
        )
      )}
      {line.correctionStatus === 'Approved' && (
        <p className="text-xs text-green-700">Correction approved by {line.correctionDecidedBy} on {formatDate(line.correctionDecidedOn)}{line.correctionReason ? `: ${line.correctionReason}` : ''}.</p>
      )}
      {line.correctionStatus === 'Rejected' && (
        <p className="text-xs text-red-700">Correction rejected by {line.correctionDecidedBy} on {formatDate(line.correctionDecidedOn)}{line.correctionReason ? `: ${line.correctionReason}` : ''}.</p>
      )}
    </div>
  );
};

const NewAuditForm: React.FC<{
  locations: { id: string; name: string }[];
  departments: { id: string; name: string }[];
  categories: { id: string; name: string }[];
  employees: { id: string; name: string }[];
  defaultAuditorId?: string;
  onSubmit: (draft: Omit<AuditPlan, 'id' | 'auditNo' | 'status' | 'lines' | 'createdOn'>) => void;
}> = ({ locations, departments, categories, employees, defaultAuditorId, onSubmit }) => {
  const [title, setTitle] = useState('');
  const [scopeType, setScopeType] = useState<AuditPlan['scopeType']>('Location');
  const [scopeIds, setScopeIds] = useState<string[]>([]);
  const [plannedFrom, setPlannedFrom] = useState(today());
  const [plannedTo, setPlannedTo] = useState(today());
  const [auditorId, setAuditorId] = useState(defaultAuditorId || employees[0]?.id || '');

  const options = scopeType === 'Location' ? locations : scopeType === 'Department' ? departments : scopeType === 'Category' ? categories : [];
  const toggle = (id: string) => setScopeIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));

  return (
    <div className="space-y-4">
      <Field label="Title" required><Input value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. Q3 Cyclical Audit - Bengaluru Branch" /></Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Scope Type"><Select value={scopeType} onChange={e => { setScopeType(e.target.value as AuditPlan['scopeType']); setScopeIds([]); }}><option value="All">All Assets</option><option value="Location">By Location</option><option value="Department">By Department</option><option value="Category">By Category</option></Select></Field>
        <Field label="Auditor"><Select value={auditorId} onChange={e => setAuditorId(e.target.value)}>{employees.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</Select></Field>
        <Field label="Planned From"><Input type="date" value={plannedFrom} onChange={e => setPlannedFrom(e.target.value)} /></Field>
        <Field label="Planned To"><Input type="date" value={plannedTo} onChange={e => setPlannedTo(e.target.value)} /></Field>
      </div>
      {scopeType !== 'All' && (
        <Field label={`Scope (${scopeIds.length} selected)`} required>
          <div className="border border-border rounded-lg max-h-40 overflow-y-auto divide-y divide-border">
            {options.map(o => (
              <label key={o.id} className="flex items-center gap-2 px-3 py-2 text-sm cursor-pointer hover:bg-slate-50">
                <input type="checkbox" checked={scopeIds.includes(o.id)} onChange={() => toggle(o.id)} className="rounded border-border text-primary" />
                {o.name}
              </label>
            ))}
          </div>
        </Field>
      )}
      <div className="flex justify-end">
        <PrimaryButton disabled={!title || (scopeType !== 'All' && scopeIds.length === 0)} onClick={() => onSubmit({ title, scopeType, scopeIds, plannedFrom, plannedTo, auditorId })}>
          Create Audit Plan
        </PrimaryButton>
      </div>
    </div>
  );
};

const SignOffForm: React.FC<{ pendingCount: number; onSubmit: (observations: string) => void }> = ({ pendingCount, onSubmit }) => {
  const [observations, setObservations] = useState('');
  return (
    <div className="space-y-4">
      {pendingCount > 0 && <p className="text-sm text-amber-600">{pendingCount} asset(s) still unverified. You can still sign off, but consider completing verification first.</p>}
      <Field label="Observations" required><TextArea rows={3} value={observations} onChange={e => setObservations(e.target.value)} /></Field>
      <div className="flex justify-end"><PrimaryButton disabled={!observations} onClick={() => onSubmit(observations)}>Sign Off</PrimaryButton></div>
    </div>
  );
};

export default Audits;