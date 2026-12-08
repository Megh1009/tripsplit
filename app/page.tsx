'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  Compass,
  LoaderCircle,
  MapPin,
  MoreVertical,
  Plane,
  Plus,
  Sparkles,
  Ticket,
  Trash2,
  WalletCards,
  X,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { z } from 'zod';
import {
  addMembership,
  getMemberships,
  removeMembership,
  savedDisplayName,
  type TripMemberships,
} from '@/lib/device';
import { requireSupabase } from '@/lib/db';
import type { Trip } from '@/types';

const cities = [
  'Agra',
  'Ahmedabad',
  'Ajmer',
  'Amritsar',
  'Aurangabad',
  'Bengaluru',
  'Bhopal',
  'Bhubaneswar',
  'Chandigarh',
  'Chennai',
  'Coimbatore',
  'Dehradun',
  'Delhi',
  'Dharamshala',
  'Gangtok',
  'Goa',
  'Gurugram',
  'Guwahati',
  'Gwalior',
  'Hyderabad',
  'Indore',
  'Jaipur',
  'Jaisalmer',
  'Jalandhar',
  'Jodhpur',
  'Kanpur',
  'Kochi',
  'Kolkata',
  'Leh',
  'Lucknow',
  'Madurai',
  'Manali',
  'Mumbai',
  'Mysuru',
  'Nagpur',
  'Nainital',
  'Nashik',
  'Ooty',
  'Patna',
  'Pondicherry',
  'Prayagraj',
  'Pune',
  'Pushkar',
  'Raipur',
  'Ranchi',
  'Rishikesh',
  'Shillong',
  'Shimla',
  'Srinagar',
  'Surat',
  'Thiruvananthapuram',
  'Udaipur',
  'Vadodara',
  'Varanasi',
  'Visakhapatnam',
  'Dubai',
  'London',
  'New York',
  'Paris',
  'Singapore',
  'Tokyo',
];
const tripSchema = z
  .object({
    origin: z.string().trim().min(1, 'Origin is required'),
    destination: z.string().trim().min(1, 'Destination is required'),
    name: z.string().trim().min(1, 'Trip name is required'),
    start_date: z.string().min(1, 'Start date is required'),
    end_date: z.string().min(1, 'End date is required'),
  })
  .refine((x) => x.origin.toLocaleLowerCase() !== x.destination.toLocaleLowerCase(), {
    path: ['destination'],
    message: 'Choose a destination different from origin',
  })
  .refine((x) => x.end_date >= x.start_date, {
    path: ['end_date'],
    message: 'End date cannot be before the start date',
  });
type TripCard = Trip & { memberCount: number; role: string };
const tripCovers = [
  'linear-gradient(135deg,#1e1b6b,#6056bd 55%,#ff8a2a)',
  'linear-gradient(135deg,#0f766e,#35a69b 55%,#f5b35e)',
  'linear-gradient(135deg,#a84269,#e96d8a 55%,#ffba78)',
  'linear-gradient(135deg,#244e82,#3e8da5 55%,#86c9b5)',
  'linear-gradient(135deg,#58388b,#9c65b6 55%,#f08a70)',
  'linear-gradient(135deg,#b3542f,#ef9353 55%,#f6c879)',
  'linear-gradient(135deg,#315e4a,#559376 55%,#e0be74)',
  'linear-gradient(135deg,#42378c,#6f78c9 55%,#cf7eaa)',
];
function coverFor(name: string) {
  let hash = 0;
  for (const c of name) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  return tripCovers[hash % tripCovers.length];
}
export default function Home() {
  const router = useRouter();
  const [mode, setMode] = useState<'create' | 'join' | null>(null);
  const [demoOpen, setDemoOpen] = useState(false);
  const [trips, setTrips] = useState<TripCard[]>([]);
  const [memberships, setMembers] = useState<TripMemberships>({});
  const [person, setPerson] = useState('');
  const [name, setName] = useState('');
  const [origin, setOrigin] = useState('');
  const [destination, setDestination] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [currency, setCurrency] = useState('INR');
  const [code, setCode] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submitRef = useRef(false);
  const [cancelTarget, setCancelTarget] = useState<TripCard | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TripCard | null>(null);
  const [deleteName, setDeleteName] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const actionRef = useRef(false);
  const [cancelledExpanded, setCancelledExpanded] = useState(false);
  const visibleTrips = trips.filter((t) => t.status !== 'cancelled');
  const cancelledTrips = trips.filter((t) => t.status === 'cancelled' && t.role === 'admin');
  const hasTrips = visibleTrips.length > 0 || cancelledTrips.length > 0;
  const closeMode = useCallback(() => {
    if (busy) return;
    setMode(null);
    setOrigin('');
    setDestination('');
    setName('');
    setStartDate(new Date().toISOString().slice(0, 10));
    setEndDate(new Date().toISOString().slice(0, 10));
    setCode('');
    setPerson(savedDisplayName());
    setErrors({});
    setError('');
  }, [busy]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeMode();
        setCancelTarget(null);
        setDeleteTarget(null);
        setDeleteName('');
        setDemoOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [closeMode]);
  useEffect(() => {
    const all = getMemberships();
    setMembers(all);
    setPerson(savedDisplayName());
    const today = new Date().toISOString().slice(0, 10);
    setStartDate(today);
    setEndDate(today);
    if (new URLSearchParams(location.search).get('create') === '1') setMode('create');
    if (!Object.keys(all).length) return;
    void (async () => {
      try {
        const db = requireSupabase(),
          ids = Object.keys(all);
        const { data, error } = await db.from('trips').select('*').in('id', ids);
        if (error) throw error;
        const rows = (data ?? []) as Trip[];
        const details: TripCard[] = await Promise.all(
          rows.map(async (t) => {
            const [m, r] = await Promise.all([
              db.from('members').select('id', { count: 'exact', head: true }).eq('trip_id', t.id),
              db.from('members').select('role').eq('id', all[t.id]).maybeSingle(),
            ]);
            return {
              ...t,
              memberCount: m.count ?? 0,
              role: (r.data as { role?: string } | null)?.role ?? 'member',
            };
          }),
        );
        setTrips(details.sort((a, b) => b.created_at.localeCompare(a.created_at)));
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not load your trips.');
      }
    })();
  }, []);
  async function createTrip() {
    if (submitRef.current || busy) return;
    setErrors({});
    setError('');
    const check = tripSchema.safeParse({
      origin,
      destination,
      name,
      start_date: startDate,
      end_date: endDate,
    });
    if (!check.success) {
      setErrors(Object.fromEntries(check.error.issues.map((i) => [String(i.path[0]), i.message])));
      return;
    }
    if (!person.trim()) {
      setErrors({ displayName: 'Enter your display name' });
      return;
    }
    submitRef.current = true;
    let succeeded = false;
    setBusy(true);
    try {
      const db = requireSupabase(),
        tripId = crypto.randomUUID(),
        memberId = crypto.randomUUID(),
        joinCode = crypto.randomUUID().replaceAll('-', '').slice(0, 6).toUpperCase();
      const { error } = await db
        .from('trips')
        .insert({
          id: tripId,
          name: name.trim(),
          origin: origin.trim(),
          destination: destination.trim(),
          start_date: startDate,
          end_date: endDate,
          base_currency: currency,
          join_code: joinCode,
          status: 'active',
          version: 1,
        });
      if (error) throw error;
      const { error: memberError } = await db
        .from('members')
        .insert({
          id: memberId,
          trip_id: tripId,
          name: person.trim(),
          role: 'admin',
          joined_at: new Date().toISOString(),
          is_active: true,
        });
      if (memberError) throw memberError;
      const { error: stopError } = await db.from('stops').insert([
        { trip_id: tripId, position: 100, name: origin.trim(), notes: '' },
        { trip_id: tripId, position: 200, name: destination.trim(), notes: '' },
      ]);
      if (stopError) throw stopError;
      addMembership(tripId, memberId, person);
      succeeded = true;
      router.push(`/trip/${tripId}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create trip. Check Supabase setup.');
    } finally {
      submitRef.current = false;
      if (!succeeded) setBusy(false);
    }
  }
  async function cancelTripFromHome() {
    if (!cancelTarget || actionRef.current) return;
    actionRef.current = true;
    setActionBusy(true);
    try {
      const { error } = await requireSupabase()
        .from('trips')
        .update({ status: 'cancelled' })
        .eq('id', cancelTarget.id);
      if (error) throw error;
      setTrips((prev) =>
        prev.map((t) => (t.id === cancelTarget.id ? { ...t, status: 'cancelled' } : t)),
      );
      setCancelTarget(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not cancel this trip.');
    } finally {
      actionRef.current = false;
      setActionBusy(false);
    }
  }
  async function restoreTripFromHome(t: TripCard) {
    if (t.role !== 'admin' || actionRef.current) return;
    actionRef.current = true;
    setActionBusy(true);
    try {
      const { error } = await requireSupabase()
        .from('trips')
        .update({ status: 'active' })
        .eq('id', t.id);
      if (error) throw error;
      setTrips((prev) => prev.map((x) => (x.id === t.id ? { ...x, status: 'active' } : x)));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not restore this trip.');
    } finally {
      actionRef.current = false;
      setActionBusy(false);
    }
  }
  async function deleteTripFromHome(t: TripCard) {
    if (
      t.role !== 'admin' ||
      t.status !== 'cancelled' ||
      deleteName !== t.name ||
      actionRef.current
    )
      return;
    actionRef.current = true;
    setActionBusy(true);
    try {
      const { error } = await requireSupabase().rpc('delete_trip', {
        p_trip_id: t.id,
        p_admin_id: memberships[t.id],
      });
      if (error) throw error;
      removeMembership(t.id);
      const left = { ...memberships };
      delete left[t.id];
      setMembers(left);
      setTrips((prev) => prev.filter((x) => x.id !== t.id));
      setDeleteTarget(null);
      setDeleteName('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not permanently delete this trip.');
    } finally {
      actionRef.current = false;
      setActionBusy(false);
    }
  }
  async function joinTrip() {
    if (submitRef.current || busy) return;
    if (!person.trim()) {
      setError('Enter your display name');
      return;
    }
    submitRef.current = true;
    let succeeded = false;
    setBusy(true);
    setError('');
    try {
      const db = requireSupabase();
      const { data, error } = await db
        .from('trips')
        .select('id,status')
        .eq('join_code', code.trim().toUpperCase())
        .single();
      if (error || !data) throw new Error('That invite code was not found.');
      if (data.status !== 'active')
        throw new Error(
          data.status === 'cancelled' ? 'This trip has been cancelled.' : 'This trip is closed.',
        );
      const memberId = crypto.randomUUID();
      const { error: joinError } = await db
        .from('members')
        .insert({
          id: memberId,
          trip_id: data.id,
          name: person.trim(),
          role: 'member',
          joined_at: new Date().toISOString(),
          is_active: true,
        });
      if (joinError) throw joinError;
      addMembership(data.id, memberId, person);
      succeeded = true;
      router.push(`/trip/${data.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not join trip.');
    } finally {
      submitRef.current = false;
      if (!succeeded) setBusy(false);
    }
  }
  const dateLabel = (trip: Trip) =>
    `${new Date(`${trip.start_date}T00:00:00`).toLocaleDateString()} to ${new Date(`${trip.end_date}T00:00:00`).toLocaleDateString()}`;
  return (
    <main id="main-content" className="min-h-screen overflow-hidden">
      <div className="app-shell">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <a className="flex items-center gap-2 font-black text-ink text-xl" href="/">
            <span className="grid h-10 w-10 place-items-center rounded-2xl bg-ink text-white">
              <Compass size={21} />
            </span>
            TripSplit
          </a>
          <div className="flex items-center gap-3">
            <button className="primary flex items-center gap-2" onClick={() => setMode('create')}>
              <Plus size={17} />
              New trip
            </button>
            <span className="pill text-xs">PLAN TOGETHER &middot; SETTLE SIMPLY</span>
          </div>
        </header>
        {!hasTrips ? (
          <>
            <section className="hero-sky grid items-center gap-8 px-6 py-8 md:grid-cols-[1fr_1fr] md:px-12 md:py-14">
              <div className="relative z-10">
                <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-4 py-2 text-sm font-extrabold text-white">
                  <Sparkles size={16} />A little more adventure
                </div>
                <h1 className="max-w-xl text-5xl font-extrabold leading-[1.02] tracking-tight md:text-7xl">
                  The world is
                  <br />
                  better <span className="text-orange-200">together.</span>
                </h1>
                <p className="mt-6 max-w-lg text-lg leading-8 text-white/80">
                  Map the memories, split the costs, and keep the whole crew on the same page.
                </p>
                <div className="mt-8 flex flex-wrap gap-3">
                  <button
                    className="rounded-2xl bg-white px-5 py-3.5 font-extrabold text-ink shadow-lg hover:-translate-y-1"
                    onClick={() => setMode('create')}
                  >
                    Create a trip <ArrowRight className="ml-2 inline" size={17} />
                  </button>
                  <button
                    className="rounded-2xl border border-white/40 bg-white/10 px-5 py-3.5 font-extrabold text-white backdrop-blur hover:bg-white/20"
                    onClick={() => setMode('join')}
                  >
                    Join with code
                  </button>
                  <button
                    className="rounded-2xl border border-orange-200/50 bg-orange-300/20 px-5 py-3.5 font-extrabold text-white hover:bg-orange-300/30"
                    onClick={() => setDemoOpen(true)}
                  >
                    Try the demo
                  </button>
                </div>
                <div className="mt-8 flex flex-wrap gap-3 text-xs font-bold text-white/75">
                  <span className="rounded-full bg-white/10 px-3 py-2">No login wall</span>
                  <span className="rounded-full bg-white/10 px-3 py-2">Money in exact cents</span>
                  <span className="rounded-full bg-white/10 px-3 py-2">Live with your group</span>
                </div>
              </div>
              <div className="relative min-h-[330px] md:min-h-[430px]">
                <svg
                  className="travel-art absolute inset-0 h-full"
                  viewBox="0 0 600 420"
                  fill="none"
                  role="img"
                  aria-label="A playful illustrated route through the mountains"
                >
                  <path
                    d="M0 250 C80 190 110 295 180 250 S270 180 330 230 S440 300 500 230 S560 180 620 190"
                    stroke="rgba(255,255,255,.32)"
                    strokeWidth="70"
                    strokeLinecap="round"
                  />
                  <path
                    className="route-dash"
                    d="M0 250 C80 190 110 295 180 250 S270 180 330 230 S440 300 500 230 S560 180 620 190"
                    stroke="#FFE7B5"
                    strokeWidth="4"
                    strokeLinecap="round"
                  />
                  <path d="M40 325 170 165 270 325Z" fill="rgba(255,255,255,.17)" />
                  <path d="m185 325 150-220 150 220Z" fill="rgba(255,255,255,.25)" />
                  <path d="m310 170 25-65 28 65" fill="#FFE7B5" opacity=".8" />
                  <circle cx="177" cy="250" r="15" fill="#FF8A2A" stroke="white" strokeWidth="5" />
                  <circle cx="485" cy="236" r="15" fill="#35B6A4" stroke="white" strokeWidth="5" />
                  <ellipse cx="96" cy="88" rx="43" ry="14" fill="rgba(255,255,255,.28)" />
                  <ellipse cx="118" cy="78" rx="25" ry="20" fill="rgba(255,255,255,.28)" />
                  <ellipse cx="442" cy="95" rx="38" ry="12" fill="rgba(255,255,255,.24)" />
                  <ellipse cx="463" cy="85" rx="23" ry="18" fill="rgba(255,255,255,.24)" />
                </svg>
                <Plane
                  className="absolute right-[14%] top-[23%] rotate-[-12deg] text-orange-100 drop-shadow-lg"
                  size={43}
                />
                <div className="card absolute bottom-1 left-1 right-4 max-w-sm rotate-[-2deg] p-5 text-slate-800 md:left-8">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="text-[10px] font-black tracking-[.2em] text-orange-600">
                        WEEKEND ESCAPE
                      </p>
                      <h2 className="mt-1 text-xl font-extrabold text-ink">Rajasthan, together</h2>
                    </div>
                    <span className="rounded-full bg-teal/10 px-3 py-1.5 text-[10px] font-black text-teal">
                      4 DAYS
                    </span>
                  </div>
                  <div className="my-4 flex items-center justify-between text-xs font-extrabold">
                    <span>Delhi</span>
                    <span className="h-px flex-1 border-t border-dashed border-orange-300 mx-3" />
                    <Plane size={15} className="text-orange-500" />
                    <span className="h-px flex-1 border-t border-dashed border-orange-300 mx-3" />
                    <span>Udaipur</span>
                  </div>
                  <div className="flex gap-2">
                    <div className="money-glow flex-1 rounded-2xl p-3">
                      <p className="text-[9px] font-black text-slate-500">TRIP SPEND</p>
                      <p className="mt-1 text-lg font-extrabold text-ink">&#8377;12,600</p>
                    </div>
                    <div className="rounded-2xl bg-teal/10 p-3">
                      <p className="text-[9px] font-black text-teal">THE CREW</p>
                      <p className="mt-1 text-lg font-extrabold text-teal">4 friends</p>
                    </div>
                  </div>
                </div>
              </div>
            </section>
            <section className="mt-10 grid gap-4 md:grid-cols-3">
              {[
                {
                  icon: <MapPin size={20} />,
                  title: 'Plan routes',
                  copy: 'Every stop, turn, and train in one shared place.',
                  color: 'bg-orange-100 text-orange-700',
                },
                {
                  icon: <WalletCards size={20} />,
                  title: 'Split fairly',
                  copy: 'Clear shares, careful rounding, no awkward math.',
                  color: 'bg-indigo-100 text-ink',
                },
                {
                  icon: <Ticket size={20} />,
                  title: 'Settle smartly',
                  copy: 'See the fewest transfers that square things up.',
                  color: 'bg-teal/10 text-teal',
                },
              ].map((item) => (
                <article
                  key={item.title}
                  className="card group p-5 transition hover:-translate-y-1 hover:shadow-lift"
                >
                  <span className={`grid h-11 w-11 place-items-center rounded-2xl ${item.color}`}>
                    {item.icon}
                  </span>
                  <h2 className="mt-4 text-lg font-extrabold text-ink">{item.title}</h2>
                  <p className="mt-1 text-sm leading-6 text-slate-600">{item.copy}</p>
                </article>
              ))}
            </section>
          </>
        ) : (
          <section className="py-10">
            <div className="mb-7 flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-sm font-black uppercase tracking-wider text-orange-500">
                  Welcome back{person ? `, ${person}` : ''}
                </p>
                <h1 className="mt-1 text-4xl font-extrabold text-ink md:text-5xl">My Trips</h1>
                <p className="mt-2 text-slate-500">Your boarding passes to everywhere.</p>
              </div>
              <div className="flex gap-2">
                <button
                  className="primary flex items-center gap-2"
                  onClick={() => setMode('create')}
                >
                  <Plus size={17} />
                  New trip
                </button>
                <button
                  className="rounded-2xl border border-slate-200 bg-white px-4 py-2.5 font-extrabold text-ink"
                  onClick={() => setMode('join')}
                >
                  Join with code
                </button>
              </div>
            </div>
            {error && <p className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
            {visibleTrips.length === 0 && !cancelledTrips.length ? (
              <div className="card p-8 text-center">
                <Ticket className="mx-auto text-orange-500" size={34} />
                <h2 className="mt-3 font-extrabold text-ink">
                  Your trips are taking a moment to arrive
                </h2>
                <p className="mt-1 text-sm text-slate-500">
                  Refresh the page or join another trip.
                </p>
              </div>
            ) : (
              <div className="grid gap-5 md:grid-cols-2">
                {visibleTrips.map((t) => (
                  <article
                    key={t.id}
                    style={{ backgroundImage: coverFor(t.destination) }}
                    className="trip-ticket card relative text-white"
                  >
                    <button
                      onClick={() => router.push(`/trip/${t.id}`)}
                      className="block w-full rounded-3xl p-5 text-left md:p-6"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1.5 text-[10px] font-black uppercase tracking-widest">
                          <Ticket size={13} /> BOARDING PASS
                        </span>
                        <span
                          className={`rounded-full px-3 py-1 text-xs font-black ${t.status === 'active' ? 'bg-emerald-300 text-emerald-950' : 'bg-white/20 text-white'}`}
                        >
                          {t.status === 'active' ? 'Active' : 'Closed'}
                        </span>
                      </div>
                      <div className="mt-7 grid grid-cols-[1fr_auto_1fr] items-center gap-3">
                        <div>
                          <p className="text-[10px] font-bold uppercase tracking-widest text-white/65">
                            FROM
                          </p>
                          <h2 className="mt-1 text-2xl font-extrabold md:text-3xl">{t.origin}</h2>
                        </div>
                        <div className="ticket-divider flex min-w-16 items-center justify-center border-white/60 pt-0">
                          <Plane size={22} className="text-orange-100" />
                        </div>
                        <div className="text-right">
                          <p className="text-[10px] font-bold uppercase tracking-widest text-white/65">
                            TO
                          </p>
                          <h2 className="mt-1 text-2xl font-extrabold md:text-3xl">
                            {t.destination}
                          </h2>
                        </div>
                      </div>
                      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-dashed border-white/40 pt-4">
                        <span className="text-xs font-bold text-white/80">{dateLabel(t)}</span>
                        <span className="flex items-center gap-2">
                          <span className="avatar-stack flex">
                            <span className="grid h-8 w-8 place-items-center rounded-full border-2 border-white/60 bg-orange-400 text-xs font-black text-white">
                              {(person || t.name).slice(0, 1).toUpperCase()}
                            </span>
                            {t.memberCount > 1 && (
                              <span className="grid h-8 min-w-8 place-items-center rounded-full border-2 border-white/60 bg-white/20 px-1 text-[10px] font-black text-white">
                                +{t.memberCount - 1}
                              </span>
                            )}
                          </span>
                          <span className="text-xs font-bold text-white/80">
                            {t.memberCount} {t.memberCount === 1 ? 'traveler' : 'travelers'}{' '}
                            &middot; {t.role}
                          </span>
                        </span>
                      </div>
                    </button>
                    {t.role === 'admin' && (
                      <button
                        aria-label={`Trip actions for ${t.name}`}
                        title="Trip actions"
                        className="absolute right-3 top-3 rounded-full bg-white/20 p-2 text-white hover:bg-white/35"
                        onClick={(e) => {
                          e.stopPropagation();
                          setCancelTarget(t);
                        }}
                      >
                        <MoreVertical size={18} />
                      </button>
                    )}
                  </article>
                ))}
              </div>
            )}
            {cancelledTrips.length > 0 && (
              <section className="mt-8">
                <button
                  className="flex items-center gap-2 text-sm font-extrabold text-slate-600"
                  aria-expanded={cancelledExpanded}
                  onClick={() => setCancelledExpanded(!cancelledExpanded)}
                >
                  <Ticket size={16} />
                  {cancelledExpanded ? 'Hide' : 'Show'} Cancelled trips ({cancelledTrips.length})
                </button>
                {cancelledExpanded && (
                  <div className="mt-3 grid gap-3 md:grid-cols-2">
                    {cancelledTrips.map((t) => (
                      <article
                        key={t.id}
                        className="card flex flex-wrap items-center justify-between gap-3 p-4"
                      >
                        <div>
                          <p className="font-extrabold text-ink">{t.name}</p>
                          <p className="text-xs text-slate-500">
                            {t.origin} to {t.destination}
                          </p>
                        </div>
                        <div className="flex gap-2">
                          <button
                            disabled={actionBusy}
                            className="rounded-lg bg-emerald-700 px-3 py-2 text-xs font-bold text-white"
                            onClick={() => void restoreTripFromHome(t)}
                          >
                            Restore
                          </button>
                          <button
                            className="rounded-lg border border-red-200 px-3 py-2 text-xs font-bold text-red-700"
                            onClick={() => {
                              setDeleteTarget(t);
                              setDeleteName('');
                            }}
                          >
                            Delete permanently
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </section>
            )}
          </section>
        )}
        <footer className="flex flex-wrap items-center justify-between border-t border-slate-200 py-6 text-sm text-slate-500">
          <span>Made for the group chat that finally picked a date.</span>
          <span>TripSplit &copy; 2026</span>
        </footer>
      </div>
      {cancelTarget && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-slate-950/55 p-4"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setCancelTarget(null);
          }}
        >
          <section className="card w-full max-w-md p-6">
            <h2 className="text-xl font-black text-ink">Cancel &quot;{cancelTarget.name}&quot;?</h2>
            <p className="mt-2 text-sm text-slate-600">
              It will be hidden from My Trips. You can restore it later.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                className="rounded-xl border border-slate-200 px-4 py-2.5 font-bold"
                onClick={() => setCancelTarget(null)}
              >
                Keep trip
              </button>
              <button
                disabled={actionBusy}
                className="rounded-xl bg-red-600 px-4 py-2.5 font-bold text-white disabled:opacity-50"
                onClick={() => void cancelTripFromHome()}
              >
                {actionBusy ? 'Cancelling...' : 'Cancel trip'}
              </button>
            </div>
          </section>
        </div>
      )}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-slate-950/55 p-4"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setDeleteTarget(null);
              setDeleteName('');
            }
          }}
        >
          <section className="card w-full max-w-md p-6">
            <h2 className="text-xl font-black text-red-700">
              Delete &quot;{deleteTarget.name}&quot; permanently?
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              This permanently deletes the trip and all its data. Type its name to confirm.
            </p>
            <input
              value={deleteName}
              onChange={(e) => setDeleteName(e.target.value)}
              aria-label="Type trip name to confirm deletion"
              className="mt-4 w-full rounded-xl border border-slate-200 px-4 py-3"
            />
            <div className="mt-5 flex justify-end gap-2">
              <button
                className="rounded-xl border border-slate-200 px-4 py-2.5 font-bold modal-cancel"
                onClick={() => {
                  setDeleteTarget(null);
                  setDeleteName('');
                }}
              >
                Cancel
              </button>
              <button
                disabled={actionBusy || deleteName !== deleteTarget.name}
                className="rounded-xl bg-red-700 px-4 py-2.5 font-bold text-white disabled:opacity-40"
                onClick={() => void deleteTripFromHome(deleteTarget)}
              >
                <Trash2 className="mr-1 inline" size={15} />
                Delete permanently
              </button>
            </div>
          </section>
        </div>
      )}
      {demoOpen && (
        <div
          className="fixed inset-0 z-30 grid place-items-center bg-slate-950/55 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="demo-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDemoOpen(false);
          }}
        >
          <section className="card w-full max-w-lg overflow-hidden">
            <div className="hero-sky rounded-none px-6 py-6">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs font-black uppercase tracking-[.2em] text-orange-100">
                    SAMPLE JOURNEY
                  </p>
                  <h2 id="demo-title" className="mt-1 text-2xl font-extrabold">
                    Rajasthan, together
                  </h2>
                </div>
                <button
                  aria-label="Close demo preview"
                  className="rounded-full bg-white/15 px-3 py-1.5 text-white"
                  onClick={() => setDemoOpen(false)}
                >
                  &times;
                </button>
              </div>
              <p className="mt-2 text-sm text-white/75">
                A little preview of the shared trip workspace.
              </p>
            </div>
            <div className="p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                {['Delhi', 'Jaipur', 'Ajmer', 'Pushkar', 'Udaipur'].map((city, index) => (
                  <div key={city} className="flex items-center gap-1">
                    <span className="grid h-8 w-8 place-items-center rounded-full bg-orange-100 text-xs font-black text-orange-700">
                      {index + 1}
                    </span>
                    <span className="text-xs font-extrabold text-ink">{city}</span>
                    {index < 4 && (
                      <span className="mx-1 h-px w-4 border-t border-dashed border-orange-300" />
                    )}
                  </div>
                ))}
              </div>
              <div className="mt-5 grid grid-cols-2 gap-3">
                <div className="money-glow rounded-2xl p-4">
                  <p className="text-[10px] font-black uppercase text-slate-500">Sample expenses</p>
                  <p className="mt-1 text-xl font-extrabold text-ink">&#8377;12,600</p>
                </div>
                <div className="rounded-2xl bg-teal/10 p-4">
                  <p className="text-[10px] font-black uppercase text-teal">Suggested transfers</p>
                  <p className="mt-1 text-xl font-extrabold text-teal">2 payments</p>
                </div>
              </div>
              <p className="mt-4 text-xs text-slate-500">
                This is a visual preview. Create or join a trip to start collaborating.
              </p>
              <div className="mt-5 flex gap-2">
                <button
                  className="flex-1 rounded-xl border border-slate-200 px-4 py-3 font-bold modal-cancel"
                  onClick={() => setDemoOpen(false)}
                >
                  Cancel
                </button>
                <button
                  className="primary flex-1"
                  onClick={() => {
                    setDemoOpen(false);
                    setMode('create');
                  }}
                >
                  Start planning <ArrowRight className="ml-2 inline" size={16} />
                </button>
              </div>
            </div>
          </section>
        </div>
      )}{' '}
      {mode && (
        <div
          className="fixed inset-0 z-20 grid place-items-center overflow-y-auto bg-slate-950/45 p-4"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeMode();
          }}
        >
          <form
            className="card my-5 w-full max-w-md p-6"
            onSubmit={(e) => {
              e.preventDefault();
              if (mode === 'create') void createTrip();
              else void joinTrip();
            }}
          >
            <button
              type="button"
              aria-label="Close form"
              className="float-right rounded-full p-2 text-slate-400"
              onClick={closeMode}
            >
              <X size={18} />
            </button>
            <h2 className="text-2xl font-black text-ink">
              {mode === 'create' ? 'Create a trip' : 'Join your group'}
            </h2>
            <p className="mb-5 mt-1 text-sm text-slate-500">
              Your name is saved on this device for next time.
            </p>
            {mode === 'join' && (
              <>
                <label className="mb-1 block text-sm font-bold">Your display name</label>
                <input
                  required
                  value={person}
                  onChange={(e) => setPerson(e.target.value)}
                  className="mb-4 w-full rounded-xl border border-slate-200 px-4 py-3"
                  placeholder="e.g. Aman"
                />
              </>
            )}
            {mode === 'create' ? (
              <>
                <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-2">
                  <div>
                    <label className="mb-1 block text-sm font-bold">Origin</label>
                    <input
                      list="popular-cities"
                      required
                      value={origin}
                      onChange={(e) => setOrigin(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 px-3 py-3"
                      placeholder="Choose or type"
                    />
                    <p className="text-xs text-red-600">{errors.origin}</p>
                  </div>
                  <button
                    type="button"
                    aria-label="Swap origin and destination"
                    className="mb-6 rounded-xl bg-indigo-50 p-3 text-ink"
                    onClick={() => {
                      setOrigin(destination);
                      setDestination(origin);
                    }}
                  >
                    <ArrowLeftRight size={18} />
                  </button>
                  <div>
                    <label className="mb-1 block text-sm font-bold">Destination</label>
                    <input
                      list="popular-cities"
                      required
                      value={destination}
                      onChange={(e) => setDestination(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 px-3 py-3"
                      placeholder="Choose or type"
                    />
                    <p className="text-xs text-red-600">{errors.destination}</p>
                  </div>
                </div>
                <datalist id="popular-cities">
                  {cities.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
                <label className="mb-1 mt-1 block text-sm font-bold">Trip name</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="mb-1 w-full rounded-xl border border-slate-200 px-4 py-3"
                  placeholder="e.g. Rajasthan road trip"
                />
                <p className="mb-3 text-xs text-red-600">{errors.name}</p>
                <label className="mb-1 block text-sm font-bold">Your display name</label>
                <input
                  required
                  value={person}
                  onChange={(e) => setPerson(e.target.value)}
                  className="mb-1 w-full rounded-xl border border-slate-200 px-4 py-3"
                  placeholder="e.g. Aman"
                />
                <p className="mb-3 text-xs text-red-600">{errors.displayName}</p>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-sm font-bold">Start date</label>
                    <input
                      type="date"
                      required
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 px-3 py-3"
                    />
                    <p className="text-xs text-red-600">{errors.start_date}</p>
                  </div>
                  <div>
                    <label className="mb-1 block text-sm font-bold">End date</label>
                    <input
                      type="date"
                      required
                      value={endDate}
                      onChange={(e) => setEndDate(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 px-3 py-3"
                    />
                    <p className="text-xs text-red-600">{errors.end_date}</p>
                  </div>
                </div>
                <label className="mb-1 mt-3 block text-sm font-bold">Base currency</label>
                <select
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  className="mb-4 w-full rounded-xl border border-slate-200 px-4 py-3"
                >
                  {['INR', 'USD', 'EUR', 'GBP', 'AED', 'CAD', 'AUD', 'JPY'].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </>
            ) : (
              <>
                <label className="mb-1 block text-sm font-bold">Invite code</label>
                <input
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  className="mb-4 w-full rounded-xl border border-slate-200 px-4 py-3 uppercase tracking-widest"
                  placeholder="ABC123"
                />
              </>
            )}
            {error && <p className="mb-3 text-sm text-red-600">{error}</p>}
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                disabled={busy}
                className="flex-1 rounded-xl border border-slate-200 px-4 py-3 font-bold text-slate-600 modal-cancel disabled:opacity-50"
                onClick={closeMode}
              >
                Cancel
              </button>
              <button
                disabled={busy}
                className="primary flex flex-1 items-center justify-center gap-2 disabled:opacity-60"
              >
                {busy && <LoaderCircle className="animate-spin" size={17} />}
                {busy ? 'Please wait...' : mode === 'create' ? 'Create trip' : 'Join trip'}
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}
