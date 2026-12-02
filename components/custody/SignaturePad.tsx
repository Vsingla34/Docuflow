import React, { useEffect, useRef, useState } from 'react';
import { SecondaryButton } from '../ui/FormControls';

const W = 480;
const H = 160;
/** Fewer drawn points than this is treated as an accidental tap, not a signature. */
const MIN_POINTS = 12;

/** Draw-your-signature box (mouse, finger or stylus). Reports a PNG data URL, or '' while empty. */
const SignaturePad: React.FC<{ onChange: (dataUrl: string) => void }> = ({ onChange }) => {
    const canvas = useRef<HTMLCanvasElement>(null);
    const drawing = useRef(false);
    const points = useRef(0);
    const [hasInk, setHasInk] = useState(false);

    const reset = () => {
        const ctx = canvas.current?.getContext('2d');
        if (!ctx) return;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, W, H);
        ctx.strokeStyle = '#0F172A';
        ctx.lineWidth = 2.2;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
    };
    useEffect(() => { reset(); }, []);

    const pos = (e: React.PointerEvent<HTMLCanvasElement>) => {
        const r = e.currentTarget.getBoundingClientRect();
        return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
    };
    const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        drawing.current = true;
        const ctx = e.currentTarget.getContext('2d')!;
        const p = pos(e);
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x + 0.01, p.y + 0.01);
        ctx.stroke();
    };
    const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
        if (!drawing.current) return;
        const ctx = e.currentTarget.getContext('2d')!;
        const p = pos(e);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
        points.current += 1;
    };
    const up = () => {
        if (!drawing.current) return;
        drawing.current = false;
        if (points.current >= MIN_POINTS && canvas.current) {
            setHasInk(true);
            onChange(canvas.current.toDataURL('image/png'));
        }
    };
    const clear = () => { reset(); points.current = 0; setHasInk(false); onChange(''); };

    return (
        <div>
            <canvas
                ref={canvas} width={W} height={H} aria-label="Signature box"
                className="w-full max-w-md border border-border rounded-lg bg-white touch-none cursor-crosshair"
                onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={up}
            />
            <div className="flex items-center gap-3 mt-2">
                <SecondaryButton type="button" onClick={clear}>Clear</SecondaryButton>
                <span className="text-xs text-text-light">{hasInk ? 'Signature captured.' : 'Sign inside the box with your mouse, finger or stylus.'}</span>
            </div>
        </div>
    );
};

export default SignaturePad;