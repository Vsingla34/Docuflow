import React, { useEffect, useState } from 'react';
import { Asset } from '../../types';
import { Modal } from '../ui/Overlay';
import { PrimaryButton, SecondaryButton } from '../ui/FormControls';
import { supabase } from '../../lib/supabase';
import { generateQrDataUrl } from '../../lib/qr';
import { reportUrl } from '../../lib/publicReport';
import { useToast } from '../ui/Toast';

/** Shows (and prints) the public "report a problem" QR for one asset; staff can rotate the link. */
const ReportQrModal: React.FC<{ asset: Asset | null; companyName: string; onClose: () => void }> = ({ asset, companyName, onClose }) => {
    const showToast = useToast();
    const [qr, setQr] = useState('');
    const [url, setUrl] = useState('');
    const [busy, setBusy] = useState(false);
    const [confirmRotate, setConfirmRotate] = useState(false);

    const load = async (rotate: boolean) => {
        if (!asset) return;
        setBusy(true);
        const { data, error } = await supabase.rpc('get_asset_report_token', { p_asset_id: asset.id, p_rotate: rotate });
        if (error || !data) {
            setBusy(false);
            showToast(/does not exist/i.test(error?.message || '') ? 'Public reporting is not installed yet. Run the latest database migration (51_public_problem_reports.sql).' : (error?.message || 'Could not get the report link.'), 'error');
            return;
        }
        const link = reportUrl(window.location.origin, String(data));
        setUrl(link);
        setQr(await generateQrDataUrl(link));
        setBusy(false);
        if (rotate) showToast('New link created. Old printed QR stickers for this asset no longer work.');
    };

    useEffect(() => { setQr(''); setUrl(''); setConfirmRotate(false); if (asset) void load(false); /* eslint-disable-next-line */ }, [asset?.id]);

    const print = () => {
        if (!qr || !asset) return;
        const w = window.open('', '_blank', 'width=420,height=560');
        if (!w) return;
        const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
        w.document.write(`<!DOCTYPE html><html><head><title>Report-a-problem sticker ${esc(asset.assetTag)}</title><meta charset="utf-8"/>
<style>*{box-sizing:border-box;margin:0;padding:0}body{font-family:'Segoe UI',Arial,sans-serif}
.s{width:70mm;border:1.5px solid #0F172A;border-radius:6px;padding:8px;text-align:center}
.s img{width:48mm;height:48mm}.t{font-weight:700;font-size:13px;margin:4px 0}.m{font-size:10px;color:#475569}</style></head>
<body><div class="s"><div class="t">Something wrong? Scan to report</div><img src="${qr}" alt="QR"/>
<div class="t">${esc(asset.assetTag)}</div><div class="m">${esc(asset.name)} · ${esc(companyName)}</div></div>
<script>window.onload=function(){window.print()}</script></body></html>`);
        w.document.close();
    };

    return (
        <Modal isOpen={!!asset} onClose={onClose} title="Public problem-report QR">
            {asset && (
                <div className="space-y-4 text-center">
                    <p className="text-sm text-text-light">Anyone who scans this can report a fault on <strong>{asset.assetTag}</strong> without signing in. Reports reach the Reported Problems inbox for review.</p>
                    {qr ? <img src={qr} alt="Report a problem QR code" className="mx-auto w-48 h-48" /> : <div className="text-sm text-text-light py-10">{busy ? 'Preparing…' : 'No link available.'}</div>}
                    {url && <p className="text-[11px] text-text-light break-all">{url}</p>}
                    <div className="flex flex-wrap justify-center gap-2">
                        <PrimaryButton onClick={print} disabled={!qr}>Print sticker</PrimaryButton>
                        {!confirmRotate
                            ? <SecondaryButton onClick={() => setConfirmRotate(true)} disabled={busy || !qr}>Replace link…</SecondaryButton>
                            : <SecondaryButton onClick={() => { setConfirmRotate(false); void load(true); }} className="!text-red-600 !border-red-200">Confirm: old stickers stop working</SecondaryButton>}
                    </div>
                </div>
            )}
        </Modal>
    );
};

export default ReportQrModal;