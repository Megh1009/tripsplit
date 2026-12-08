'use client';

import Image from 'next/image';
import { Copy, X } from 'lucide-react';
import { formatMoney } from '@/lib/money';
import type { Currency, Member } from '@/types';

type Props = {
  recipient: Member;
  amountMinor: number;
  currency?: Currency;
  currentMemberId: string | null;
  onClose: () => void;
  onAddQr: () => void;
};

export default function PayDialog({
  recipient,
  amountMinor,
  currency,
  currentMemberId,
  onClose,
  onAddQr,
}: Props) {
  return (
    <div
      className="fixed inset-0 z-40 grid place-items-center bg-slate-950/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="payment-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="card w-full max-w-sm p-6">
        <div className="flex items-start justify-between">
          <div>
            <h2 id="payment-title" className="text-xl font-black text-ink">
              Pay {recipient.name}
            </h2>
            <p className="mt-1 text-sm text-slate-500">Exact amount</p>
          </div>
          <button
            aria-label="Close payment details"
            className="text-2xl text-slate-400"
            onClick={onClose}
          >
            <X className="inline" size={18} />
          </button>
        </div>
        <p className="my-4 text-3xl font-black text-ink">{formatMoney(amountMinor, currency)}</p>
        {recipient.payment_qr_url ? (
          <Image
            src={recipient.payment_qr_url}
            alt={`${recipient.name} payment QR`}
            width={256}
            height={256}
            unoptimized
            loading="lazy"
            className="mx-auto mb-4 max-h-64 w-full rounded-xl border border-slate-200 object-contain"
          />
        ) : (
          <div className="mb-4 rounded-xl bg-slate-50 p-4 text-sm text-slate-600">
            {recipient.name} hasn&apos;t added a payment QR yet.
            {recipient.id === currentMemberId && (
              <button className="ml-1 font-bold text-ink underline" onClick={onAddQr}>
                Add my QR
              </button>
            )}
          </div>
        )}
        {recipient.upi_id && (
          <div className="mb-4 flex items-center justify-between rounded-xl bg-indigo-50 p-3">
            <div>
              <p className="text-[10px] font-bold uppercase text-slate-500">UPI ID</p>
              <p className="font-bold text-ink">{recipient.upi_id}</p>
            </div>
            <button
              aria-label="Copy UPI ID"
              className="rounded-lg bg-white p-2 text-ink"
              onClick={() => void navigator.clipboard.writeText(recipient.upi_id ?? '')}
            >
              <Copy size={15} />
            </button>
          </div>
        )}
        {currency === 'INR' && recipient.upi_id && (
          <a
            className="block rounded-xl bg-emerald-700 px-4 py-3 text-center text-sm font-bold text-white"
            href={`upi://pay?pa=${encodeURIComponent(recipient.upi_id)}&pn=${encodeURIComponent(recipient.name)}&am=${(amountMinor / 100).toFixed(2)}&cu=INR`}
          >
            Pay via UPI app
          </a>
        )}
        <button
          className="mt-3 w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-600 modal-cancel"
          onClick={onClose}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
