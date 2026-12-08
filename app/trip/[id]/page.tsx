'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Banknote,
  Bike,
  Bus,
  CalendarDays,
  Car,
  Check,
  Clock3,
  Copy,
  Footprints,
  MapPin,
  Plane,
  Plus,
  Route,
  Train,
  Users,
  Wallet,
  X,
  Wifi,
} from 'lucide-react';
import { useParams, useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import { requireSupabase } from '@/lib/db';
import {
  computeBalances,
  computeShares,
  formatMoney,
  isEligible,
  parseMoneyToMinor,
  simplifyDebts,
  splitByPercent,
  splitByShares,
  splitEqual,
  splitExact,
} from '@/lib/money';
import { getMemberships, removeMembership } from '@/lib/device';
import { defaultInsertAfterId, insertStopId, planStopInsert } from '@/lib/route-insert';
import { PaymentProfile } from '@/components/PaymentProfile';
const PayDialog = dynamic(() => import('@/components/trip/PayDialog'), { ssr: false });
import type { Expense, Leg, Member, Stop, Trip, Share } from '@/types';

type Tab = 'Route' | 'Expenses' | 'Balances' | 'Members' | 'Analysis';
const tabs: Tab[] = ['Route', 'Expenses', 'Balances', 'Members', 'Analysis'];
const modes = ['car', 'bus', 'train', 'flight', 'bike', 'walk'] as const;
function modeIcon(mode: string) {
  switch (mode) {
    case 'bus':
      return <Bus size={15} />;
    case 'train':
      return <Train size={15} />;
    case 'flight':
      return <Plane size={15} />;
    case 'bike':
      return <Bike size={15} />;
    case 'walk':
      return <Footprints size={15} />;
    default:
      return <Car size={15} />;
  }
}
function localDateTimeValue() {
  const now = new Date(Date.now() - new Date().getTimezoneOffset() * 60000);
  return now.toISOString().slice(0, 16);
}
function expenseDateIso(value: string) {
  const parsed = value ? new Date(value) : new Date();
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : new Date().toISOString();
}
function eligibilityReason(
  member: Pick<Member, 'joined_at' | 'left_at' | 'is_active'>,
  value: string,
) {
  if (!member.is_active) return 'Inactive member';
  const when = Date.parse(expenseDateIso(value)),
    left = member.left_at ? Date.parse(member.left_at) : Number.NaN;
  return Number.isFinite(left) && when >= left ? 'Left before this date' : 'Joined after this date';
}
function initialAllocations(
  type: 'equal' | 'exact' | 'percent' | 'shares',
  ids: string[],
): Record<string, string> {
  if (type === 'percent' && ids.length) {
    const per = Math.floor(10000 / ids.length),
      out = Object.fromEntries(ids.map((id) => [id, (per / 100).toFixed(2)]));
    out[ids[ids.length - 1]] = ((10000 - per * (ids.length - 1)) / 100).toFixed(2);
    return out;
  }
  return Object.fromEntries(ids.map((id) => [id, type === 'exact' ? '0.00' : '1']));
}
export default function TripPage() {
  const params = useParams<{ id: string }>(),
    tripId = params.id,
    router = useRouter();
  const [tab, setTab] = useState<Tab>('Route');
  const [trip, setTrip] = useState<Trip | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [stops, setStops] = useState<Stop[]>([]);
  const [legs, setLegs] = useState<Leg[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [shares, setShares] = useState<Share[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [live, setLive] = useState(false);
  const [modal, setModal] = useState(false);
  const [stopSheetOpen, setStopSheetOpen] = useState(false);
  const [insertAfterId, setInsertAfterId] = useState('');
  const [insertPositionFixed, setInsertPositionFixed] = useState(false);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [statusBusy, setStatusBusy] = useState(false);
  const [memberId, setMemberId] = useState<string | null>(null);
  const [myTrips, setMyTrips] = useState<Trip[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [splitSearch, setSplitSearch] = useState('');
  const [splitType, setSplitType] = useState<'equal' | 'exact' | 'percent' | 'shares'>('equal');
  const [allocations, setAllocations] = useState<Record<string, string>>({});
  const [payRecipient, setPayRecipient] = useState<Member | null>(null);
  const [payAmount, setPayAmount] = useState(0);
  const [newStop, setNewStop] = useState('');
  const [stopBusy, setStopBusy] = useState(false);
  const [expenseBusy, setExpenseBusy] = useState(false);
  const stopSubmitRef = useRef(false);
  const expenseSubmitRef = useRef(false);
  const [cancelDialog, setCancelDialog] = useState(false);
  const [deleteDialog, setDeleteDialog] = useState(false);
  const [deleteName, setDeleteName] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const actionRef = useRef(false);
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [expenseDate, setExpenseDate] = useState('');
  const [category, setCategory] = useState('food');
  const [paidBy, setPaidBy] = useState('');
  const [notice, setNotice] = useState('');
  const me = members.find((m) => m.id === memberId);
  const isAdmin = me?.role === 'admin';
  const canCloseTrip = isAdmin && trip?.status === 'active';
  const canReopenTrip = isAdmin && trip?.status === 'closed';
  const readOnly = trip?.status !== 'active';
  const refresh = useCallback(async () => {
    try {
      const db = requireSupabase();
      const [t, m, s, l, e] = await Promise.all([
        db.from('trips').select('*').eq('id', tripId).single(),
        db.from('members').select('*').eq('trip_id', tripId).order('joined_at'),
        db.from('stops').select('*').eq('trip_id', tripId).order('position'),
        db.from('legs').select('*').eq('trip_id', tripId),
        db
          .from('expenses')
          .select('*')
          .eq('trip_id', tripId)
          .order('expense_at', { ascending: false }),
      ]);
      if (t.error) throw t.error;
      if (m.error) throw m.error;
      if (s.error) throw s.error;
      if (l.error) throw l.error;
      if (e.error) throw e.error;
      setTrip(t.data as Trip);
      setMembers(m.data as Member[]);
      setStops(s.data as Stop[]);
      setLegs(l.data as Leg[]);
      setExpenses(e.data as Expense[]);
      const expIds = (e.data ?? []).map((x) => x.id);
      if (expIds.length) {
        const sh = await db.from('expense_shares').select('*').in('expense_id', expIds);
        if (sh.error) throw sh.error;
        setShares(sh.data as Share[]);
      } else setShares([]);
      setError('');
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : 'Unable to load trip. Check the Supabase schema and connection.',
      );
    } finally {
      setLoading(false);
    }
  }, [tripId]);
  useEffect(() => {
    const map = getMemberships();
    setMemberId(map[tripId] ?? localStorage.getItem(`tripsplit:member:${tripId}`));
    void (async () => {
      try {
        const ids = Object.keys(map);
        if (!ids.length) return;
        const { data } = await requireSupabase().from('trips').select('*').in('id', ids);
        setMyTrips((data ?? []) as Trip[]);
      } catch {
        /* Trip data remains usable if switcher refresh fails. */
      }
    })();
  }, [tripId]);
  useEffect(() => {
    void refresh();
    let db: ReturnType<typeof requireSupabase> | null = null;
    let channel: ReturnType<ReturnType<typeof requireSupabase>['channel']> | undefined;
    try {
      db = requireSupabase();
      channel = db
        .channel(`trip-${tripId}`)
        .on('postgres_changes', { event: '*', schema: 'public' }, () => {
          void refresh();
        })
        .subscribe((s) => setLive(s === 'SUBSCRIBED'));
    } catch {
      /* refresh already shows configuration error */
    }
    const focus = () => void refresh();
    window.addEventListener('focus', focus);
    const timer = window.setInterval(focus, 20000);
    return () => {
      window.removeEventListener('focus', focus);
      window.clearInterval(timer);
      if (db && channel) void db.removeChannel(channel);
    };
  }, [tripId, refresh]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setStopSheetOpen(false);
        setModal(false);
        setCancelDialog(false);
        setDeleteDialog(false);
        setPayRecipient(null);
        setNewStop('');
        setDeleteName('');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const balances = useMemo(() => {
    try {
      return computeBalances(members, expenses, shares);
    } catch {
      return [];
    }
  }, [members, expenses, shares]);
  const debts = useMemo(() => simplifyDebts(balances), [balances]);
  const filteredMembers = useMemo(() => {
    const query = splitSearch.trim().toLocaleLowerCase();
    return query ? members.filter((m) => m.name.toLocaleLowerCase().includes(query)) : members;
  }, [members, splitSearch]);
  function openAddExpense() {
    const value = localDateTimeValue(),
      at = expenseDateIso(value);
    const ids = members.filter((m) => m.is_active && isEligible(m, at)).map((m) => m.id);
    setEditingExpense(null);
    setSplitSearch('');
    setExpenseDate(value);
    setSelectedIds(ids);
    setAllocations(initialAllocations('equal', ids));
    setSplitType('equal');
    setCategory('food');
    setPaidBy(memberId ?? '');
    setTitle('');
    setAmount('');
    setModal(true);
  }
  function openEditExpense(expense: Expense) {
    const saved = shares.filter((s) => s.expense_id === expense.id),
      ids = saved.map((s) => s.member_id),
      local = new Date(expense.expense_at);
    local.setMinutes(local.getMinutes() - local.getTimezoneOffset());
    const type = expense.split_type;
    let allocation: Record<string, string> = {};
    if (type === 'exact')
      allocation = Object.fromEntries(
        saved.map((s) => [s.member_id, (s.share_minor / 100).toFixed(2)]),
      );
    else if (type === 'percent') {
      allocation = Object.fromEntries(
        saved.map((s) => [
          s.member_id,
          expense.amount_minor
            ? ((s.share_minor * 10000) / expense.amount_minor / 100).toFixed(2)
            : '',
        ]),
      );
      const vals = Object.values(allocation).map(Number),
        last = ids[ids.length - 1];
      if (last) allocation[last] = (100 - vals.slice(0, -1).reduce((a, b) => a + b, 0)).toFixed(2);
    } else if (type === 'shares')
      allocation = Object.fromEntries(
        saved.map((s) => [s.member_id, String(Math.max(1, s.share_minor))]),
      );
    setEditingExpense(expense);
    setSplitSearch('');
    setTitle(expense.title);
    setAmount((expense.amount_minor / 100).toFixed(2));
    setCategory(expense.category);
    setPaidBy(expense.paid_by);
    setExpenseDate(local.toISOString().slice(0, 16));
    setSelectedIds(ids);
    setSplitType(type);
    setAllocations(allocation);
    setModal(true);
  }
  function updateSelected(ids: string[]) {
    setSelectedIds(ids);
    setAllocations((prev) => {
      const next = { ...prev };
      for (const id of ids)
        if (!(id in next))
          next[id] =
            splitType === 'percent'
              ? (100 / Math.max(ids.length, 1)).toFixed(2)
              : splitType === 'exact'
                ? '0'
                : '1';
      return next;
    });
  }
  function currentPreview() {
    try {
      const total = parseMoneyToMinor(amount);
      const input = Object.fromEntries(
        selectedIds.map((id) => [
          id,
          splitType === 'exact'
            ? parseMoneyToMinor(allocations[id] || '0')
            : Number(allocations[id] || 0),
        ]),
      );
      if (splitType === 'equal') return splitEqual(total, selectedIds);
      if (splitType === 'exact') return splitExact(total, input);
      if (splitType === 'percent') return splitByPercent(total, input);
      return splitByShares(total, input);
    } catch {
      return null;
    }
  }
  const splitPreview = currentPreview();
  function openStopSheet(afterId?: string) {
    if (readOnly) return;
    const sorted = [...stops].sort((a, b) => a.position - b.position);
    setNewStop('');
    setInsertAfterId(afterId ?? defaultInsertAfterId(sorted));
    setInsertPositionFixed(Boolean(afterId));
    setStopSheetOpen(true);
  }
  async function addStop() {
    if (stopSubmitRef.current || readOnly || !newStop.trim() || !insertAfterId) return;
    stopSubmitRef.current = true;
    setStopBusy(true);
    setError('');
    try {
      const sorted = [...stops].sort((a, b) => a.position - b.position),
        plan = planStopInsert(sorted, insertAfterId),
        db = requireSupabase();
      const { data, error: insertError } = await db
        .from('stops')
        .insert({ trip_id: tripId, position: plan.position, name: newStop.trim(), notes: '' })
        .select('id')
        .single();
      if (insertError) throw insertError;
      const newId = data.id as string;
      const { error: reorderError } = await db.rpc('reorder_stops', {
        p_trip_id: tripId,
        p_stop_ids: insertStopId(plan, newId),
      });
      if (reorderError) {
        await db.from('stops').delete().eq('id', newId).eq('trip_id', tripId);
        throw reorderError;
      }
      setStopSheetOpen(false);
      setNewStop('');
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not insert this stop.');
    } finally {
      stopSubmitRef.current = false;
      setStopBusy(false);
    }
  }
  async function addExpense() {
    if (expenseSubmitRef.current || !memberId || !title.trim() || trip?.status !== 'active') return;
    expenseSubmitRef.current = true;
    setExpenseBusy(true);
    try {
      const db = requireSupabase(),
        minor = parseMoneyToMinor(amount),
        at = expenseDateIso(expenseDate);
      if (!selectedIds.length) throw new Error('Select at least one person to split this expense.');
      const input = Object.fromEntries(
        selectedIds.map((id) => [
          id,
          splitType === 'exact'
            ? parseMoneyToMinor(allocations[id] || '0')
            : Number(allocations[id] || 0),
        ]),
      );
      const force = selectedIds.filter((id) => {
        const m = members.find((x) => x.id === id);
        return m && (!m.is_active || !isEligible(m, at));
      });
      const computed = computeShares(
        { amount_minor: minor, expense_at: at, split_type: splitType },
        members,
        selectedIds,
        input,
        force,
        isAdmin === true,
      );
      const { error } = await db.rpc('save_expense', {
        p_expense_id: editingExpense?.id ?? null,
        p_trip_id: tripId,
        p_title: title.trim(),
        p_amount_minor: minor,
        p_category: category,
        p_expense_at: at,
        p_paid_by: paidBy || memberId,
        p_split_type: splitType,
        p_is_fixed_cost: editingExpense?.is_fixed_cost ?? false,
        p_created_by: memberId,
        p_expected_version: editingExpense?.version ?? null,
        p_shares: computed.map(({ member_id, share_minor, force_included }) => ({
          member_id,
          share_minor,
          force_included,
        })),
      });
      if (error) throw error;
      setModal(false);
      setEditingExpense(null);
      setTitle('');
      setAmount('');
      setNotice(`${me?.name ?? 'Someone'} ${editingExpense ? 'updated' : 'added'} ${title.trim()}`);
      setTimeout(() => setNotice(''), 4000);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save this expense.');
    } finally {
      expenseSubmitRef.current = false;
      setExpenseBusy(false);
    }
  }
  async function setMode(from: string, to: string, mode: string) {
    if (readOnly) return;
    try {
      const db = requireSupabase();
      const old = legs.find((l) => l.from_stop_id === from && l.to_stop_id === to);
      if (old) {
        const { error } = await db.from('legs').update({ mode }).eq('id', old.id);
        if (error) throw error;
      } else {
        const { error } = await db
          .from('legs')
          .insert({ trip_id: tripId, from_stop_id: from, to_stop_id: to, mode, notes: '' });
        if (error) throw error;
      }
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function copyCode() {
    if (!trip) return;
    await navigator.clipboard.writeText(`${location.origin}/join/${trip.join_code}`);
    setNotice('Invite link copied');
    setTimeout(() => setNotice(''), 2500);
  }
  async function changeTripStatus(nextStatus: 'active' | 'closed') {
    if (!trip || !memberId || !isAdmin || trip.status === nextStatus || statusBusy) return;
    const prompt =
      nextStatus === 'closed'
        ? 'Close this trip? Expense changes will be locked and the Analysis tab will open.'
        : 'Reopen this trip? Expense editing will be enabled again.';
    if (!window.confirm(prompt)) return;
    setStatusBusy(true);
    setError('');
    try {
      const db = requireSupabase();
      const { error } = await db.from('trips').update({ status: nextStatus }).eq('id', tripId);
      if (error) throw error;
      setTrip({ ...trip, status: nextStatus });
      if (nextStatus === 'closed') setTab('Analysis');
      setNotice(nextStatus === 'closed' ? 'Trip closed' : 'Trip reopened');
      setTimeout(() => setNotice(''), 3000);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update trip status.');
    } finally {
      setStatusBusy(false);
    }
  }
  async function cancelTrip() {
    if (!trip || !isAdmin || actionRef.current) return;
    actionRef.current = true;
    setActionBusy(true);
    try {
      const { error } = await requireSupabase()
        .from('trips')
        .update({ status: 'cancelled' })
        .eq('id', tripId);
      if (error) throw error;
      setTrip({ ...trip, status: 'cancelled' });
      setCancelDialog(false);
      setNotice('Trip cancelled');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not cancel this trip.');
    } finally {
      actionRef.current = false;
      setActionBusy(false);
    }
  }
  async function restoreTrip() {
    if (!trip || !isAdmin || trip.status !== 'cancelled' || actionRef.current) return;
    actionRef.current = true;
    setActionBusy(true);
    try {
      const { error } = await requireSupabase()
        .from('trips')
        .update({ status: 'active' })
        .eq('id', tripId);
      if (error) throw error;
      setTrip({ ...trip, status: 'active' });
      setNotice('Trip restored');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not restore this trip.');
    } finally {
      actionRef.current = false;
      setActionBusy(false);
    }
  }
  async function deleteTripPermanently() {
    if (
      !trip ||
      !isAdmin ||
      trip.status !== 'cancelled' ||
      deleteName !== trip.name ||
      actionRef.current
    )
      return;
    actionRef.current = true;
    setActionBusy(true);
    try {
      const { error } = await requireSupabase().rpc('delete_trip', {
        p_trip_id: tripId,
        p_admin_id: memberId,
      });
      if (error) throw error;
      removeMembership(tripId);
      router.replace('/');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not permanently delete this trip.');
    } finally {
      actionRef.current = false;
      setActionBusy(false);
    }
  }
  if (loading)
    return (
      <main id="main-content" className="app-shell">
        <div className="card animate-pulse p-8">
          <div className="h-8 w-60 rounded bg-slate-100" />
          <div className="mt-8 h-48 rounded bg-slate-50" />
        </div>
      </main>
    );
  return (
    <main id="main-content" className="app-shell">
      <header className="mb-7 flex flex-wrap items-center justify-between gap-3">
        <a href="/" className="flex items-center gap-2 text-xl font-black text-ink">
          <span className="grid h-10 w-10 place-items-center rounded-2xl bg-ink text-white">
            <Route size={20} />
          </span>
          TripSplit
        </a>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Switch trip"
            value={tripId}
            onChange={(e) => router.push(`/trip/${e.target.value}`)}
            className="max-w-44 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-ink"
          >
            {myTrips.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <button
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-600"
            onClick={() => {
              removeMembership(tripId);
              router.replace('/');
            }}
          >
            Leave from this device
          </button>
          <span
            className={`flex items-center gap-1.5 rounded-full px-3 py-2 text-xs font-bold ${live ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}
          >
            <Wifi size={14} />
            {live ? 'Live' : 'Syncing'}
          </span>
          {me && (
            <span className="flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-2 text-xs">
              <span className="font-bold text-slate-700">{me.name}</span>
              {isAdmin && (
                <b className="rounded-full bg-orange-100 px-2 py-1 text-[10px] uppercase tracking-wide text-orange-700">
                  You are Admin
                </b>
              )}
            </span>
          )}
          {canCloseTrip && (
            <button
              className="rounded-xl bg-red-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-red-700"
              onClick={() => void changeTripStatus('closed')}
            >
              Close trip
            </button>
          )}
          {canReopenTrip && (
            <button
              className="rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-emerald-800"
              onClick={() => void changeTripStatus('active')}
            >
              Reopen trip
            </button>
          )}
          <button
            className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-ink"
            onClick={() => router.push('/?create=1')}
          >
            New trip
          </button>
          <button className="pill flex items-center gap-2 text-xs" onClick={copyCode}>
            <Copy size={14} />
            Invite {trip?.join_code}
          </button>
        </div>
      </header>
      {error && (
        <div className="mb-5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      )}
      {trip?.status === 'closed' && (
        <div className="mb-5 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm font-semibold text-amber-900">
          <Check size={16} />
          This trip is closed. Expense editing is locked.
        </div>
      )}
      {trip?.status === 'cancelled' && (
        <div className="mb-5 flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm font-semibold text-red-800">
          <span>This trip is cancelled and read-only.</span>
          {isAdmin && (
            <button
              className="rounded-lg bg-white px-3 py-2 font-bold"
              onClick={() => void restoreTrip()}
            >
              Restore trip
            </button>
          )}
        </div>
      )}
      {notice && (
        <div className="fixed right-5 top-5 z-20 rounded-xl bg-ink px-4 py-3 text-sm font-bold text-white shadow-lg">
          {notice}
        </div>
      )}
      {!trip ? (
        <div className="card p-8">
          Trip unavailable.{' '}
          <a href="/" className="text-ink underline">
            Go home
          </a>
        </div>
      ) : (
        <>
          <section className="card mb-6 overflow-hidden">
            <div className="bg-gradient-to-r from-ink to-[#4844a0] p-6 text-white md:p-8">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="mb-3 inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1.5 text-xs font-bold">
                    <CalendarDays size={14} />
                    {trip.start_date} &mdash; {trip.end_date}
                  </div>
                  <h1 className="text-3xl font-black md:text-4xl">{trip.name}</h1>
                  <p className="mt-2 text-white/75">
                    {trip.origin} <span className="px-2 text-orange-300">&rarr;</span>
                    {trip.destination}
                  </p>
                </div>
                <div className="rounded-2xl bg-white/10 px-4 py-3">
                  <p className="text-xs text-white/70">TRAVEL CREW</p>
                  <p className="mt-1 text-xl font-black">
                    {members.filter((m) => m.is_active).length} people
                  </p>
                </div>
              </div>
            </div>
            <nav className="nav border-t border-slate-100 p-2">
              {tabs.map((x) => (
                <button
                  key={x}
                  onClick={() => setTab(x)}
                  className={`tab ${tab === x ? 'active' : ''}`}
                >
                  {x}
                </button>
              ))}
            </nav>
          </section>
          {tab === 'Route' && (
            <section className="grid gap-5 md:grid-cols-[1fr_300px]">
              <div className="card p-5 md:p-7">
                <div className="mb-5 flex items-center justify-between">
                  <div>
                    <p className="text-xs font-black uppercase tracking-[.18em] text-teal">
                      The way there
                    </p>
                    <h2 className="text-2xl font-extrabold text-ink">Your route</h2>
                    <p className="text-sm text-slate-500">A shared plan, one stop at a time.</p>
                  </div>
                  <span className="pill text-xs">{stops.length} stops</span>
                </div>
                {stops.length > 0 && (
                  <div className="mb-7 overflow-x-auto rounded-2xl bg-indigo-50/70 px-4 py-3">
                    <div className="flex min-w-max items-center gap-2">
                      {stops.map((s, i) => (
                        <div key={s.id} className="flex items-center gap-2">
                          <span
                            className={`h-2.5 w-2.5 rounded-full ${i === 0 || i === stops.length - 1 ? 'bg-orange-500' : 'bg-teal'}`}
                          />
                          <span className="text-xs font-extrabold text-ink">{s.name}</span>
                          {i < stops.length - 1 && (
                            <span className="mx-1 w-8 border-t border-dashed border-indigo-300" />
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {stops.length === 0 ? (
                  <div className="py-12 text-center">
                    <MapPin className="mx-auto text-orange-400" size={34} />
                    <p className="mt-3 font-extrabold text-ink">
                      Every great trip starts somewhere
                    </p>
                    <p className="mt-1 text-sm text-slate-500">Add your first stop below.</p>
                  </div>
                ) : (
                  <div className="space-y-1">
                    {stops.map((s, i) => {
                      const leg = legs.find(
                        (l) => l.from_stop_id === s.id && l.to_stop_id === stops[i + 1]?.id,
                      );
                      return (
                        <div key={s.id} className="route-stop flex gap-3 rounded-3xl p-2 sm:gap-4">
                          <div className="flex w-11 shrink-0 flex-col items-center">
                            <span
                              className={`grid h-10 w-10 place-items-center rounded-2xl text-sm font-black shadow-sm ${i === 0 || i === stops.length - 1 ? 'bg-orange-500 text-white' : 'bg-teal text-white'}`}
                            >
                              {String(i + 1).padStart(2, '0')}
                            </span>
                            {i < stops.length - 1 && (
                              <span className="route-line my-1 min-h-8 w-1 flex-1 rounded-full" />
                            )}
                          </div>
                          <article className="mb-3 min-w-0 flex-1 rounded-3xl border border-slate-100 bg-white/80 p-4 sm:p-5">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <div className="flex items-center gap-2">
                                  <h3 className="text-lg font-extrabold text-ink">{s.name}</h3>
                                  {(i === 0 || i === stops.length - 1) && (
                                    <span className="rounded-full bg-orange-50 px-2 py-1 text-[9px] font-black uppercase tracking-wider text-orange-700">
                                      {i === 0 ? 'Start' : 'Finish'}
                                    </span>
                                  )}
                                </div>
                                {s.notes && (
                                  <p className="mt-1 text-sm text-slate-500">{s.notes}</p>
                                )}
                              </div>
                              <MapPin className="text-orange-500" size={18} />
                            </div>
                            <div className="mt-3 flex flex-wrap gap-2">
                              {s.arrival_at && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-1 text-[11px] font-bold text-ink">
                                  <Clock3 size={12} />
                                  Arrive{' '}
                                  {new Date(s.arrival_at).toLocaleString([], {
                                    month: 'short',
                                    day: 'numeric',
                                    hour: 'numeric',
                                    minute: '2-digit',
                                  })}
                                </span>
                              )}
                              {s.departure_at && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-orange-50 px-2.5 py-1 text-[11px] font-bold text-orange-800">
                                  <Clock3 size={12} />
                                  Depart{' '}
                                  {new Date(s.departure_at).toLocaleString([], {
                                    month: 'short',
                                    day: 'numeric',
                                    hour: 'numeric',
                                    minute: '2-digit',
                                  })}
                                </span>
                              )}
                              {s.stay_duration_hours != null && (
                                <span className="rounded-full bg-teal/10 px-2.5 py-1 text-[11px] font-bold text-teal">
                                  Stay {s.stay_duration_hours}h
                                </span>
                              )}
                            </div>
                            {i < stops.length - 1 && (
                              <div className="mt-4">
                                <div className="mode-pill inline-flex items-center gap-2 rounded-full bg-indigo-50 px-3 py-2 text-xs font-extrabold text-ink">
                                  <span className="grid h-7 w-7 place-items-center rounded-full bg-white text-orange-600 shadow-sm">
                                    {modeIcon(leg?.mode ?? 'car')}
                                  </span>
                                  <span>To {stops[i + 1].name}</span>
                                  <select
                                    aria-label={`Travel from ${s.name} to ${stops[i + 1].name}`}
                                    disabled={readOnly}
                                    className="rounded-full border-0 bg-transparent py-1 pl-1 pr-5 text-xs font-extrabold capitalize text-ink focus:ring-0"
                                    value={leg?.mode ?? 'car'}
                                    onChange={(e) =>
                                      void setMode(s.id, stops[i + 1].id, e.target.value)
                                    }
                                  >
                                    {modes.map((x) => (
                                      <option key={x} value={x}>
                                        {x === 'car'
                                          ? 'Car / cab'
                                          : x === 'bike'
                                            ? 'Bike / two-wheeler'
                                            : x}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <button
                                  type="button"
                                  disabled={readOnly}
                                  className="mt-3 inline-flex items-center gap-1 rounded-full border border-dashed border-teal px-3 py-1.5 text-[11px] font-extrabold text-teal disabled:opacity-40"
                                  onClick={() => openStopSheet(s.id)}
                                >
                                  <Plus size={13} />
                                  Insert stop here
                                </button>
                              </div>
                            )}
                          </article>
                        </div>
                      );
                    })}
                  </div>
                )}
                <div className="mt-2 flex justify-end rounded-2xl bg-orange-50/70 p-2">
                  <button
                    disabled={readOnly}
                    className="primary flex items-center gap-2 disabled:opacity-50"
                    onClick={() => openStopSheet()}
                  >
                    <Plus size={17} />
                    Add stop
                  </button>
                </div>
              </div>
              <aside className="card h-fit p-5">
                <h3 className="font-extrabold text-ink">Trip snapshot</h3>
                <div className="mt-4 space-y-3 text-sm">
                  <div className="flex justify-between">
                    <span className="muted">Crew</span>
                    <b>{members.filter((m) => m.is_active).length}</b>
                  </div>
                  <div className="flex justify-between">
                    <span className="muted">Stops</span>
                    <b>{stops.length}</b>
                  </div>
                  <div className="flex justify-between">
                    <span className="muted">Tracked spend</span>
                    <b>
                      {formatMoney(
                        expenses.reduce((a, e) => a + e.amount_minor, 0),
                        trip.base_currency,
                      )}
                    </b>
                  </div>
                </div>
                <button
                  onClick={() => setTab('Expenses')}
                  className="mt-5 w-full rounded-xl bg-orange-50 p-3 text-sm font-extrabold text-orange-700"
                >
                  View expenses <ArrowRight className="ml-1 inline" size={14} />
                </button>
              </aside>
            </section>
          )}{' '}
          {tab === 'Expenses' && (
            <section className="card p-5 md:p-7">
              <div className="mb-5 flex items-center justify-between">
                <div>
                  <h2 className="text-xl font-black text-ink">Trip expenses</h2>
                  <p className="text-sm text-slate-500">Every cost, clear for everyone.</p>
                </div>
                <button
                  disabled={readOnly}
                  className="primary flex items-center gap-2 disabled:cursor-not-allowed disabled:opacity-50"
                  onClick={openAddExpense}
                >
                  <Plus size={17} />
                  {readOnly ? `Trip ${trip.status}` : 'Add expense'}
                </button>
              </div>
              {expenses.length === 0 ? (
                <div className="py-16 text-center">
                  <Wallet className="mx-auto mb-3 text-slate-300" size={34} />
                  <h3 className="font-bold">No expenses yet</h3>
                  <p className="mt-1 text-sm text-slate-500">
                    Add the first one and your group balance comes alive.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {expenses.map((e) => (
                    <article
                      key={e.id}
                      className="expense-card flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-slate-100 bg-gradient-to-r from-white to-orange-50/40 p-4 sm:p-5"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="font-extrabold text-ink">{e.title}</h3>
                          {e.is_fixed_cost && (
                            <span className="rounded-full bg-orange-50 px-2 py-1 text-[10px] font-bold text-orange-600">
                              FIXED COST
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-xs capitalize text-slate-500">
                          {e.category} &middot; paid by{' '}
                          {members.find((m) => m.id === e.paid_by)?.name ?? 'Member'} &middot;{' '}
                          {new Date(e.expense_at).toLocaleDateString()}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        {trip.status === 'active' && (isAdmin || e.created_by === memberId) && (
                          <button
                            className="text-xs font-bold text-ink underline"
                            onClick={() => openEditExpense(e)}
                          >
                            Edit
                          </button>
                        )}
                        <strong className="rounded-2xl bg-white px-3 py-2 text-lg font-black text-ink shadow-sm">
                          {formatMoney(e.amount_minor, trip.base_currency)}
                        </strong>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}
          {tab === 'Balances' && (
            <section className="grid gap-5 md:grid-cols-[1.1fr_.9fr]">
              <div className="card p-5 md:p-7">
                <h2 className="text-xl font-black text-ink">Balances</h2>
                <p className="mb-5 text-sm text-slate-500">
                  Paid minus consumed. It all adds up to zero.
                </p>
                <div className="space-y-3">
                  {balances.map((b) => (
                    <div
                      key={b.member_id}
                      className="flex items-center justify-between rounded-2xl border border-slate-100 p-4"
                    >
                      <div className="flex items-center gap-3">
                        <span className="grid h-10 w-10 place-items-center rounded-full bg-indigo-50 font-black text-ink">
                          {members.find((m) => m.id === b.member_id)?.name[0]}
                        </span>
                        <div>
                          <b>{members.find((m) => m.id === b.member_id)?.name}</b>
                          <p className="text-xs text-slate-500">
                            Paid {formatMoney(b.paid, trip.base_currency)} &middot; share{' '}
                            {formatMoney(b.consumed, trip.base_currency)}
                          </p>
                        </div>
                      </div>
                      <b className={b.net >= 0 ? 'text-emerald-600' : 'text-red-600'}>
                        {b.net >= 0 ? '+' : ''}
                        {formatMoney(b.net, trip.base_currency)}
                      </b>
                    </div>
                  ))}
                </div>
              </div>
              <aside className="card p-5 md:p-7">
                <div className="mb-4 flex items-center gap-2">
                  <Banknote className="text-orange-500" />
                  <h2 className="text-xl font-black text-ink">Suggested settlements</h2>
                </div>
                {debts.length === 0 ? (
                  <div className="rounded-2xl bg-emerald-50 p-4 text-sm font-bold text-emerald-700">
                    All settled{' '}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {debts.map((d, i) => {
                      const recipient = members.find((m) => m.id === d.to_member);
                      return (
                        <div key={i} className="settlement-flow rounded-3xl bg-indigo-50 p-4">
                          <div>
                            <p className="text-sm font-bold">
                              {members.find((m) => m.id === d.from_member)?.name} pays{' '}
                              {recipient?.name}
                            </p>
                            <p className="mt-1 text-lg font-black text-ink">
                              {formatMoney(d.amount_minor, trip.base_currency)}
                            </p>
                          </div>
                          <button
                            className="rounded-lg bg-ink px-3 py-2 text-xs font-bold text-white"
                            onClick={() => {
                              if (recipient) {
                                setPayRecipient(recipient);
                                setPayAmount(d.amount_minor);
                              }
                            }}
                          >
                            Pay
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </aside>
            </section>
          )}{' '}
          {tab === 'Members' && (
            <section className="card p-5 md:p-7">
              <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <Users className="text-orange-500" />
                  <div>
                    <h2 className="text-xl font-black text-ink">Your crew</h2>
                    <p className="text-sm text-slate-500">
                      Invite your people with code <b>{trip.join_code}</b>
                    </p>
                  </div>
                </div>
                <div className="flex gap-2">
                  {canCloseTrip && (
                    <button
                      className="rounded-xl bg-red-600 px-4 py-2.5 text-sm font-bold text-white"
                      onClick={() => void changeTripStatus('closed')}
                    >
                      Close trip
                    </button>
                  )}
                  {isAdmin && trip.status !== 'cancelled' && (
                    <button
                      className="rounded-xl border border-red-200 bg-white px-4 py-2.5 text-sm font-bold text-red-700"
                      onClick={() => setCancelDialog(true)}
                    >
                      Cancel trip
                    </button>
                  )}
                  {isAdmin && trip.status === 'cancelled' && (
                    <>
                      <button
                        className="rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-bold text-white"
                        onClick={() => void restoreTrip()}
                      >
                        Restore
                      </button>
                      <button
                        className="rounded-xl border border-red-200 bg-white px-4 py-2.5 text-sm font-bold text-red-700"
                        onClick={() => {
                          setDeleteName('');
                          setDeleteDialog(true);
                        }}
                      >
                        Delete permanently
                      </button>
                    </>
                  )}
                  {canReopenTrip && (
                    <>
                      <button
                        className="rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-bold text-white"
                        onClick={() => void changeTripStatus('active')}
                      >
                        Reopen trip
                      </button>
                      <button
                        className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-ink"
                        onClick={() => router.push('/?create=1')}
                      >
                        New trip
                      </button>
                    </>
                  )}
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {members.map((m) => (
                  <article key={m.id} className="rounded-2xl border border-slate-100 p-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <span className="grid h-11 w-11 place-items-center rounded-full bg-orange-100 font-black text-orange-700">
                          {m.name[0]}
                        </span>
                        <div>
                          <b>
                            {m.name}{' '}
                            {m.id === memberId && (
                              <span className="text-xs text-ink">&middot; YOU</span>
                            )}
                          </b>
                          <p className="text-xs capitalize text-slate-500">
                            {m.role} &middot; joined {new Date(m.joined_at).toLocaleDateString()}
                          </p>
                        </div>
                      </div>
                      {m.is_active && <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />}
                    </div>
                    <PaymentProfile
                      tripId={tripId}
                      member={m}
                      canEdit={!readOnly && (m.id === memberId || isAdmin === true)}
                      onUpdated={() => void refresh()}
                    />
                  </article>
                ))}
              </div>
            </section>
          )}{' '}
          {tab === 'Analysis' && (
            <section className="card p-5 md:p-7">
              <div className="mb-6 flex items-start justify-between">
                <div>
                  <p className="text-xs font-black tracking-widest text-orange-500">
                    THE NUMBERS, NICELY
                  </p>
                  <h2 className="mt-1 text-2xl font-black text-ink">Trip analysis</h2>
                </div>
                <button className="pill text-xs" onClick={() => window.print()}>
                  Print
                </button>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="money-glow rounded-3xl p-5">
                  <p className="text-xs font-black tracking-wider text-slate-500">TOTAL COST</p>
                  <p className="mt-2 text-2xl font-black text-ink">
                    {formatMoney(
                      expenses.reduce((a, e) => a + e.amount_minor, 0),
                      trip.base_currency,
                    )}
                  </p>
                </div>
                <div className="rounded-3xl bg-orange-50 p-5">
                  <p className="text-xs font-black tracking-wider text-slate-500">EXPENSES</p>
                  <p className="mt-2 text-2xl font-black">{expenses.length}</p>
                </div>
                <div className="rounded-3xl bg-emerald-50 p-5">
                  <p className="text-xs font-black tracking-wider text-slate-500">CREW</p>
                  <p className="mt-2 text-2xl font-black">{members.length}</p>
                </div>
              </div>
              <h3 className="mb-3 mt-7 font-black">Per-person spend</h3>
              <div className="space-y-2">
                {balances.map((b) => (
                  <div
                    key={b.member_id}
                    className="flex justify-between border-b border-slate-100 py-3"
                  >
                    <span>{members.find((m) => m.id === b.member_id)?.name}</span>
                    <b>{formatMoney(b.consumed, trip.base_currency)}</b>
                  </div>
                ))}
              </div>
              <h3 className="mb-3 mt-7 flex items-center gap-2 font-black">
                <Banknote className="text-orange-500" size={18} />
                Settlement plan
              </h3>
              {debts.length === 0 ? (
                <p className="rounded-xl bg-emerald-50 p-4 text-sm font-bold text-emerald-700">
                  All settled{' '}
                </p>
              ) : (
                <div className="space-y-2">
                  {debts.map((d, i) => {
                    const recipient = members.find((m) => m.id === d.to_member);
                    return (
                      <div
                        key={i}
                        className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 p-4"
                      >
                        <div>
                          <b>
                            {members.find((m) => m.id === d.from_member)?.name} pays{' '}
                            {recipient?.name}
                          </b>
                          <p className="text-sm text-slate-500">
                            {formatMoney(d.amount_minor, trip.base_currency)}
                          </p>
                        </div>
                        <button
                          className="rounded-lg bg-ink px-3 py-2 text-xs font-bold text-white"
                          onClick={() => {
                            if (recipient) {
                              setPayRecipient(recipient);
                              setPayAmount(d.amount_minor);
                            }
                          }}
                        >
                          Pay
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}{' '}
        </>
      )}
      {payRecipient && (
        <PayDialog
          recipient={payRecipient}
          amountMinor={payAmount}
          currency={trip?.base_currency}
          currentMemberId={memberId}
          onClose={() => setPayRecipient(null)}
          onAddQr={() => {
            setPayRecipient(null);
            setTab('Members');
          }}
        />
      )}{' '}
      {cancelDialog && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-slate-950/55 p-4"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setCancelDialog(false);
          }}
        >
          <section className="card w-full max-w-md p-6">
            <h2 className="text-xl font-black text-ink">Cancel &quot;{trip?.name}&quot;?</h2>
            <p className="mt-2 text-sm text-slate-600">
              It will be hidden from My Trips. You can restore it later.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                className="rounded-xl border border-slate-200 px-4 py-2.5 font-bold"
                onClick={() => setCancelDialog(false)}
              >
                Keep trip
              </button>
              <button
                disabled={actionBusy}
                className="rounded-xl bg-red-600 px-4 py-2.5 font-bold text-white disabled:opacity-50"
                onClick={() => void cancelTrip()}
              >
                {actionBusy ? 'Cancelling...' : 'Cancel trip'}
              </button>
            </div>
          </section>
        </div>
      )}
      {deleteDialog && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-slate-950/55 p-4"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setDeleteDialog(false);
              setDeleteName('');
            }
          }}
        >
          <section className="card w-full max-w-md p-6">
            <h2 className="text-xl font-black text-red-700">
              Delete &quot;{trip?.name}&quot; permanently?
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              This permanently deletes this trip and all of its data. Type the trip name to confirm.
            </p>
            <input
              aria-label="Type trip name to confirm deletion"
              value={deleteName}
              onChange={(e) => setDeleteName(e.target.value)}
              className="mt-4 w-full rounded-xl border border-slate-200 px-4 py-3"
            />
            <div className="mt-5 flex justify-end gap-2">
              <button
                className="rounded-xl border border-slate-200 px-4 py-2.5 font-bold modal-cancel"
                onClick={() => {
                  setDeleteDialog(false);
                  setDeleteName('');
                }}
              >
                Cancel
              </button>
              <button
                disabled={actionBusy || deleteName !== trip?.name}
                className="rounded-xl bg-red-700 px-4 py-2.5 font-bold text-white disabled:opacity-40"
                onClick={() => void deleteTripPermanently()}
              >
                Delete permanently
              </button>
            </div>
          </section>
        </div>
      )}
      {stopSheetOpen && (
        <div
          className="fixed inset-0 z-40 grid place-items-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="insert-stop-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setStopSheetOpen(false);
              setNewStop('');
            }
          }}
        >
          <section className="card w-full max-w-md p-6">
            <div className="flex items-start justify-between">
              <div>
                <h2 id="insert-stop-title" className="text-xl font-black text-ink">
                  Add a route stop
                </h2>
                <p className="mt-1 text-sm text-slate-500">
                  Choose where it belongs in the journey.
                </p>
              </div>
              <button
                aria-label="Close"
                className="rounded-full p-2 text-slate-500"
                onClick={() => {
                  setStopSheetOpen(false);
                  setNewStop('');
                }}
              >
                <X size={18} />
              </button>
            </div>
            <label className="mt-5 block text-sm font-bold">Stop name</label>
            <input
              autoFocus
              value={newStop}
              onChange={(e) => setNewStop(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void addStop();
                }
              }}
              className="mt-1 w-full rounded-xl border border-slate-200 px-4 py-3"
              placeholder="e.g. Pushkar"
            />
            <label className="mt-4 block text-sm font-bold">Insert after</label>
            {insertPositionFixed ? (
              <div className="mt-1 rounded-xl border border-teal/30 bg-teal/5 px-4 py-3 text-sm font-bold text-ink">
                After {[...stops].find((stop) => stop.id === insertAfterId)?.name}
              </div>
            ) : (
              <select
                required
                value={insertAfterId}
                onChange={(e) => setInsertAfterId(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-200 px-4 py-3"
              >
                {[...stops]
                  .sort((a, b) => a.position - b.position)
                  .slice(0, -1)
                  .map((stop) => (
                    <option key={stop.id} value={stop.id}>
                      After {stop.name}
                    </option>
                  ))}
              </select>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button
                className="rounded-xl border border-slate-200 px-4 py-2.5 font-bold modal-cancel"
                onClick={() => {
                  setStopSheetOpen(false);
                  setNewStop('');
                }}
              >
                Cancel
              </button>
              <button
                disabled={!newStop.trim() || !insertAfterId || stopBusy}
                className="primary flex items-center gap-2 disabled:opacity-50"
                onClick={() => void addStop()}
              >
                {stopBusy ? 'Adding...' : 'Add stop'}
              </button>
            </div>
          </section>
        </div>
      )}
      {modal && (
        <div
          className="fixed inset-0 z-20 grid place-items-center overflow-y-auto bg-slate-950/45 p-4"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setModal(false);
              setTitle('');
              setAmount('');
            }
          }}
        >
          <div className="card my-5 w-full max-w-xl overflow-hidden p-0">
            <div className="bg-gradient-to-r from-ink to-[#4844a0] p-6 text-white">
              <div className="mb-5 flex items-start justify-between">
                <div>
                  <h2 className="text-2xl font-black">
                    {editingExpense ? 'Edit expense' : 'Add an expense'}
                  </h2>
                  <p className="text-sm text-white/75">
                    Add a stop along the way and share the cost.
                  </p>
                </div>
                <button
                  aria-label="Close expense form"
                  className="rounded-full bg-white/15 p-2 text-white"
                  onClick={() => setModal(false)}
                >
                  <X size={18} />
                </button>
              </div>
              <div className="p-6">
                <label className="mb-1 block text-sm font-bold">What was it for?</label>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="mb-4 w-full rounded-xl border border-slate-200 px-4 py-3"
                  placeholder="e.g. Dinner at the haveli"
                />
                <label className="mb-1 block text-sm font-bold">
                  Amount ({trip?.base_currency})
                </label>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="mb-4 w-full rounded-xl border border-slate-200 px-4 py-3"
                  placeholder="0.00"
                />
                <label className="mb-1 block text-sm font-bold">Expense date and time</label>
                <input
                  type="datetime-local"
                  value={expenseDate}
                  onChange={(e) => {
                    setExpenseDate(e.target.value);
                    const at = expenseDateIso(e.target.value);
                    updateSelected(
                      selectedIds.filter((id) => {
                        const m = members.find((x) => x.id === id);
                        return !!m && ((m.is_active && isEligible(m, at)) || isAdmin);
                      }),
                    );
                  }}
                  className="mb-4 w-full rounded-xl border border-slate-200 px-4 py-3"
                />
                <div className="mb-4 grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-sm font-bold">Category</label>
                    <select
                      className="w-full rounded-xl border border-slate-200 px-3 py-3"
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                    >
                      {['stay', 'food', 'transport', 'activities', 'shopping', 'other'].map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-sm font-bold">Paid by</label>
                    <select
                      className="w-full rounded-xl border border-slate-200 px-3 py-3"
                      value={paidBy || memberId || ''}
                      onChange={(e) => setPaidBy(e.target.value)}
                    >
                      {members.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <section className="rounded-2xl border border-slate-200 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-black text-ink">
                      Split among {selectedIds.length} of {members.length} people
                    </h3>
                    <div className="flex gap-2 text-xs font-bold">
                      <button
                        type="button"
                        className="text-ink underline"
                        onClick={() =>
                          updateSelected(
                            members
                              .filter(
                                (m) => m.is_active && isEligible(m, expenseDateIso(expenseDate)),
                              )
                              .map((m) => m.id),
                          )
                        }
                      >
                        Select all
                      </button>
                      <button
                        type="button"
                        className="text-ink underline"
                        onClick={() => updateSelected([])}
                      >
                        Select none
                      </button>
                      <button
                        type="button"
                        className="text-ink underline"
                        onClick={() =>
                          updateSelected(
                            members
                              .filter(
                                (m) =>
                                  m.is_active &&
                                  isEligible(m, expenseDateIso(expenseDate)) &&
                                  !selectedIds.includes(m.id),
                              )
                              .map((m) => m.id)
                              .concat(
                                selectedIds.filter((id) => {
                                  const m = members.find((x) => x.id === id);
                                  return (
                                    !!m &&
                                    !m.is_active &&
                                    isEligible(m, expenseDateIso(expenseDate)) &&
                                    isAdmin
                                  );
                                }),
                              ),
                          )
                        }
                      >
                        Invert
                      </button>
                    </div>
                  </div>
                  <div className="mt-3">
                    <input
                      type="search"
                      value={splitSearch}
                      onChange={(e) => setSplitSearch(e.target.value)}
                      placeholder="Search people&hellip;"
                      aria-label="Search people to split with"
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="mt-3 max-h-48 space-y-2 overflow-y-auto">
                    {filteredMembers.map((m) => {
                      const eligible = m.is_active && isEligible(m, expenseDateIso(expenseDate)),
                        selected = selectedIds.includes(m.id);
                      return (
                        <label
                          key={m.id}
                          className={`flex items-center justify-between rounded-xl p-2 text-sm ${eligible ? '' : 'bg-slate-50 text-slate-400'}`}
                        >
                          <span className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={selected}
                              disabled={!eligible && !isAdmin}
                              onChange={(e) =>
                                updateSelected(
                                  e.target.checked
                                    ? [...selectedIds, m.id]
                                    : selectedIds.filter((id) => id !== m.id),
                                )
                              }
                            />
                            <span>{m.name}</span>
                            {!eligible && (
                              <span className="text-xs">{eligibilityReason(m, expenseDate)}</span>
                            )}
                            {!eligible && isAdmin && (
                              <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[10px] font-bold text-orange-700">
                                Include anyway
                              </span>
                            )}
                          </span>
                          {selected && splitType !== 'equal' && (
                            <input
                              aria-label={`${m.name} ${splitType}`}
                              type="number"
                              min={splitType === 'exact' ? '0.00' : '0.01'}
                              step={
                                splitType === 'exact'
                                  ? '0.01'
                                  : splitType === 'percent'
                                    ? '0.01'
                                    : '1'
                              }
                              value={allocations[m.id] ?? ''}
                              onChange={(e) =>
                                setAllocations({ ...allocations, [m.id]: e.target.value })
                              }
                              className="w-28 rounded-lg border border-slate-200 px-2 py-1 text-right text-slate-800"
                              placeholder={
                                splitType === 'exact'
                                  ? '0.00'
                                  : splitType === 'percent'
                                    ? '%'
                                    : 'shares'
                              }
                            />
                          )}
                        </label>
                      );
                    })}
                  </div>
                  <div className="mt-4">
                    <label className="mb-1 block text-sm font-bold">Split type</label>
                    <select
                      className="w-full rounded-xl border border-slate-200 px-3 py-2.5"
                      value={splitType}
                      onChange={(e) => {
                        const type = e.target.value as typeof splitType;
                        setSplitType(type);
                        setAllocations(initialAllocations(type, selectedIds));
                      }}
                    >
                      <option value="equal">Equal</option>
                      <option value="exact">By amount</option>
                      <option value="percent">By percentage</option>
                      <option value="shares">By shares</option>
                    </select>
                  </div>
                  <p className="mt-3 text-xs font-semibold text-slate-600">
                    {splitType === 'exact'
                      ? `Remaining to allocate: ${(() => {
                          try {
                            return formatMoney(
                              parseMoneyToMinor(amount) -
                                selectedIds.reduce(
                                  (sum, id) => sum + parseMoneyToMinor(allocations[id] || '0'),
                                  0,
                                ),
                              trip?.base_currency,
                            );
                          } catch {
                            return 'N/A';
                          }
                        })()}`
                      : splitType === 'percent'
                        ? `Percentage total: ${selectedIds.reduce((sum, id) => sum + Number(allocations[id] || 0), 0).toFixed(2)}% (must be 100%)`
                        : splitType === 'shares'
                          ? 'Weights must be positive integers.'
                          : 'Equal portions use deterministic paise/cents rounding.'}
                  </p>
                  <div className="mt-3 space-y-1">
                    {selectedIds.map((id) => {
                      const m = members.find((x) => x.id === id),
                        minor =
                          splitType === 'equal'
                            ? splitEqual(
                                (() => {
                                  try {
                                    return parseMoneyToMinor(amount);
                                  } catch {
                                    return 0;
                                  }
                                })(),
                                selectedIds,
                              )[id]
                            : splitPreview?.[id];
                      return (
                        <div key={id} className="flex justify-between text-xs text-slate-500">
                          <span>{m?.name}</span>
                          <span>
                            {minor === undefined
                              ? 'Enter a valid split'
                              : formatMoney(minor, trip?.base_currency)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </section>
                <div className="mt-4 flex gap-2">
                  <button
                    type="button"
                    className="flex-1 rounded-xl border border-slate-200 px-4 py-3 font-bold text-slate-600 modal-cancel"
                    onClick={() => {
                      setModal(false);
                      setTitle('');
                      setAmount('');
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    disabled={
                      !selectedIds.length ||
                      trip?.status !== 'active' ||
                      !splitPreview ||
                      expenseBusy
                    }
                    className="primary flex-1 disabled:opacity-50"
                    onClick={() => void addExpense()}
                  >
                    {expenseBusy ? 'Saving...' : editingExpense ? 'Save changes' : 'Save expense'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
      <div className="fixed bottom-3 left-1/2 z-10 flex -translate-x-1/2 gap-0 rounded-2xl border border-slate-200 bg-white/95 p-1 shadow-lg backdrop-blur md:hidden">
        {tabs.map((x, i) => (
          <button
            key={x}
            onClick={() => setTab(x)}
            className={`rounded-xl px-3 py-2 text-[10px] font-bold ${tab === x ? 'bg-indigo-50 text-ink' : 'text-slate-500'}`}
          >
            {
              [
                <Route key="route-icon" size={16} />,
                <Wallet key="expenses-icon" size={16} />,
                <Banknote key="balances-icon" size={16} />,
                <Users key="members-icon" size={16} />,
                <Activity key="analysis-icon" size={16} />,
              ][i]
            }
            <span className="mt-1 block">{x}</span>
          </button>
        ))}
      </div>
    </main>
  );
}
