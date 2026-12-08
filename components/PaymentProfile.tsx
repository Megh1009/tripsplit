'use client';
import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { Copy, ImagePlus, Trash2 } from 'lucide-react';
import { requireSupabase } from '@/lib/db';
import type { Member } from '@/types';

type Props = { tripId: string; member: Member; canEdit: boolean; onUpdated: () => void };
async function compressImage(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 800 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not prepare this image.');
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return await new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Image compression failed.'))),
      'image/webp',
      0.84,
    ),
  );
}
export function PaymentProfile({ tripId, member, canEdit, onUpdated }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [upi, setUpi] = useState(member.upi_id ?? '');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [copied, setCopied] = useState(false);
  useEffect(() => setUpi(member.upi_id ?? ''), [member.upi_id]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && open) {
        setUpi(member.upi_id ?? '');
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, member.upi_id]);
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) {
        setUpi(member.upi_id ?? '');
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, [open, member.upi_id]);
  async function saveUpi() {
    if (!canEdit || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const { error } = await requireSupabase()
        .from('members')
        .update({ upi_id: upi.trim() || null })
        .eq('id', member.id)
        .eq('trip_id', tripId);
      if (error) throw error;
      setMessage('Payment details saved.');
      onUpdated();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save payment details.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  async function upload(file?: File) {
    if (!canEdit || !file || busyRef.current) return;
    setError('');
    setMessage('');
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('Choose a PNG, JPG, or WebP image.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setError('Image must be 2 MB or smaller.');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    let newPath = '';
    try {
      const blob = await compressImage(file);
      if (blob.size > 2 * 1024 * 1024)
        throw new Error('The resized image is still larger than 2 MB.');
      const ext = 'webp',
        stamp = Date.now();
      newPath = `${tripId}/${member.id}-${stamp}.${ext}`;
      const db = requireSupabase();
      const { error: uploadError } = await db.storage
        .from('payment-qr')
        .upload(newPath, blob, { contentType: 'image/webp', upsert: false });
      if (uploadError) throw uploadError;
      const { data } = db.storage.from('payment-qr').getPublicUrl(newPath);
      const { error: updateError } = await db
        .from('members')
        .update({ payment_qr_url: data.publicUrl })
        .eq('id', member.id)
        .eq('trip_id', tripId);
      if (updateError) {
        await db.storage.from('payment-qr').remove([newPath]);
        throw updateError;
      }
      setMessage('Payment QR uploaded.');
      onUpdated();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not upload your payment QR. Try again.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  async function removeQr() {
    if (!canEdit || !member.payment_qr_url || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      const db = requireSupabase();
      const marker = '/payment-qr/';
      const path = member.payment_qr_url.split(marker)[1]?.split('?')[0];
      if (path) {
        const { error } = await db.storage.from('payment-qr').remove([decodeURIComponent(path)]);
        if (error) throw error;
      }
      const { error } = await db
        .from('members')
        .update({ payment_qr_url: null })
        .eq('id', member.id)
        .eq('trip_id', tripId);
      if (error) throw error;
      setMessage('Payment QR removed.');
      onUpdated();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not remove this QR image.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  async function copyUpi() {
    if (!member.upi_id) return;
    await navigator.clipboard.writeText(member.upi_id);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }
  return (
    <div ref={rootRef} className="payment-profile mt-3 rounded-xl bg-slate-50 p-3">
      <button
        className="text-xs font-bold text-ink underline"
        onClick={() => {
          if (open) {
            setUpi(member.upi_id ?? '');
            setOpen(false);
          } else setOpen(true);
        }}
      >
        {open ? 'Hide payment details' : 'Payment details'}
      </button>
      {open && (
        <div className="mt-3 grid gap-3 sm:grid-cols-[100px_1fr]">
          <div>
            {member.payment_qr_url ? (
              <a href={member.payment_qr_url} target="_blank" rel="noreferrer">
                <Image
                  src={member.payment_qr_url}
                  alt={`${member.name} payment QR`}
                  width={96}
                  height={96}
                  unoptimized
                  loading="lazy"
                  className="h-24 w-24 rounded-lg border border-slate-200 bg-white object-contain"
                />
              </a>
            ) : (
              <div className="grid h-24 w-24 place-items-center rounded-lg border border-dashed border-slate-300 text-center text-[10px] text-slate-500">
                No QR uploaded
              </div>
            )}
          </div>
          <div className="space-y-2">
            <div className="flex flex-wrap gap-2">
              <input
                aria-label={`${member.name} UPI ID`}
                disabled={!canEdit || busy}
                value={upi}
                onChange={(e) => setUpi(e.target.value)}
                placeholder="UPI ID (optional)"
                className="min-w-0 flex-1 rounded-lg border border-slate-200 px-2 py-1.5 text-xs"
              />
              {canEdit && (
                <button
                  disabled={busy}
                  className="rounded-lg bg-ink px-3 py-1 text-xs font-bold text-white disabled:opacity-50"
                  onClick={() => void saveUpi()}
                >
                  {busy ? 'Saving...' : 'Save'}
                </button>
              )}
              {member.upi_id && (
                <button
                  title="Copy UPI ID"
                  className="rounded-lg border px-2"
                  onClick={() => void copyUpi()}
                >
                  <Copy size={14} />
                </button>
              )}
            </div>
            {member.upi_id && (
              <p className="text-xs text-slate-600">
                UPI: <b>{member.upi_id}</b> {copied && 'Copied'}
              </p>
            )}
            {canEdit && (
              <div className="flex flex-wrap gap-2">
                <label className="flex cursor-pointer items-center gap-1 rounded-lg bg-orange-100 px-3 py-1.5 text-xs font-bold text-orange-800">
                  <ImagePlus size={14} />
                  {busy ? 'Uploading...' : member.payment_qr_url ? 'Replace' : 'Upload QR'}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    disabled={busy}
                    className="hidden"
                    onChange={(e) => {
                      void upload(e.target.files?.[0]);
                      e.currentTarget.value = '';
                    }}
                  />
                </label>
                {member.payment_qr_url && (
                  <button
                    disabled={busy}
                    className="flex items-center gap-1 rounded-lg border border-red-200 px-3 py-1.5 text-xs font-bold text-red-700 disabled:opacity-50"
                    onClick={() => void removeQr()}
                  >
                    <Trash2 size={13} />
                    Remove
                  </button>
                )}
              </div>
            )}
            {error && (
              <p role="alert" className="text-xs text-red-600">
                {error}
              </p>
            )}
            {message && <p className="text-xs text-emerald-700">{message}</p>}
            <button
              className="text-xs font-bold text-slate-500 underline"
              onClick={() => {
                setUpi(member.upi_id ?? '');
                setError('');
                setMessage('');
                setOpen(false);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
