'use client';
import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Compass } from 'lucide-react';
import { requireSupabase } from '@/lib/db';
import { addMembership, savedDisplayName } from '@/lib/device';

export default function JoinPage() {
  const { code } = useParams<{ code: string }>();
  const router = useRouter();
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => setName(savedDisplayName()), []);
  async function join(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const db = requireSupabase();
      const { data, error } = await db
        .from('trips')
        .select('id,name,status')
        .eq('join_code', code.toUpperCase())
        .single();
      if (error || !data) throw new Error('This invite link is no longer valid.');
      if (data.status === 'closed') throw new Error('This trip has been closed.');
      const memberId = crypto.randomUUID();
      const { error: joinError } = await db
        .from('members')
        .insert({
          id: memberId,
          trip_id: data.id,
          name: name.trim(),
          role: 'member',
          joined_at: new Date().toISOString(),
          is_active: true,
        });
      if (joinError) throw joinError;
      addMembership(data.id, memberId, name);
      router.replace(`/trip/${data.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not join trip.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <main id="main-content" className="grid min-h-screen place-items-center p-5">
      <form className="card w-full max-w-md p-7" onSubmit={join}>
        <a href="/" className="mb-6 flex items-center gap-2 text-lg font-black text-ink">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-ink text-white">
            <Compass size={18} />
          </span>
          TripSplit
        </a>
        <p className="text-xs font-black tracking-widest text-orange-500">YOU’RE INVITED</p>
        <h1 className="mt-2 text-3xl font-black text-ink">Join the trip</h1>
        <p className="mb-6 mt-2 text-sm text-slate-500">
          Invite code <b className="tracking-widest text-ink">{code.toUpperCase()}</b>
        </p>
        <label className="mb-1 block text-sm font-bold">What should we call you?</label>
        <input
          required
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="field-light mb-4 w-full rounded-xl border border-slate-200 px-4 py-3 placeholder:text-slate-400"
          placeholder="Your name"
        />
        {error && <p className="mb-3 text-sm text-red-600">{error}</p>}
        <button disabled={busy} className="primary w-full">
          {busy ? 'Joining…' : 'Join trip'}
        </button>
      </form>
    </main>
  );
}
