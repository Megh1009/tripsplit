import type { Expense, Member, Share } from '@/types';

export type Balance = { member_id: string; paid: number; consumed: number; net: number };
export type Debt = { from_member: string; to_member: string; amount_minor: number };

function allocateWeighted(
  amount: number,
  weights: Record<string, number>,
  denominator: number,
): Record<string, number> {
  if (!Number.isSafeInteger(amount) || amount < 0)
    throw new Error('Amount must be a non-negative integer in minor units');
  const ids = Object.keys(weights).sort();
  if (!ids.length) throw new Error('At least one person is required');
  const parts = ids.map((id) => {
    const weight = weights[id];
    if (!Number.isSafeInteger(weight) || weight <= 0)
      throw new Error('Every selected person must have a positive weight');
    const numerator = amount * weight;
    if (!Number.isSafeInteger(numerator)) throw new Error('Split is too large');
    return { id, base: Math.floor(numerator / denominator), remainder: numerator % denominator };
  });
  const remaining = amount - parts.reduce((n, p) => n + p.base, 0);
  parts.sort((a, b) => b.remainder - a.remainder || a.id.localeCompare(b.id));
  for (let i = 0; i < remaining; i++) parts[i].base++;
  return Object.fromEntries(
    [...parts].sort((a, b) => a.id.localeCompare(b.id)).map((p) => [p.id, p.base]),
  );
}

/** Allocates integer minor units from percentage weights using deterministic largest remainders. */
export function splitByPercent(
  amount: number,
  percentages: Record<string, number>,
): Record<string, number> {
  const basisPoints: Record<string, number> = {};
  for (const [id, value] of Object.entries(percentages)) {
    const basis = Math.round(value * 100);
    if (!Number.isFinite(value) || value <= 0 || Math.abs(value * 100 - basis) > 1e-7)
      throw new Error('Percentages must be positive, with up to two decimal places');
    basisPoints[id] = basis;
  }
  if (Object.values(basisPoints).reduce((a, b) => a + b, 0) !== 10000)
    throw new Error('Percentages must total exactly 100');
  return allocateWeighted(amount, basisPoints, 10000);
}

/** Allocates integer minor units from positive whole-number weights. */
export function splitByShares(
  amount: number,
  weights: Record<string, number>,
): Record<string, number> {
  const total = Object.values(weights).reduce((a, b) => a + b, 0);
  if (!Number.isSafeInteger(total) || total <= 0)
    throw new Error('Share weights must be positive integers');
  return allocateWeighted(amount, weights, total);
}

/** Splits an amount equally, assigning remainder units in stable member-ID order. */
export function splitEqual(amount: number, memberIds: string[]): Record<string, number> {
  if (!Number.isSafeInteger(amount) || amount < 0)
    throw new Error('Amount must be a non-negative integer in minor units');
  const ids = [...new Set(memberIds)].sort();
  if (!ids.length && amount) throw new Error('At least one person is required');
  const base = Math.floor(amount / ids.length),
    remainder = amount % ids.length;
  return Object.fromEntries(ids.map((id, i) => [id, base + (i < remainder ? 1 : 0)]));
}

/** Validates and returns exact per-member allocations in integer minor units. */
export function splitExact(amount: number, shares: Record<string, number>): Record<string, number> {
  const entries = Object.entries(shares).filter(([, value]) => value !== 0);
  if (entries.some(([, value]) => !Number.isSafeInteger(value) || value < 0))
    throw new Error('Exact shares must be non-negative integer minor units');
  if (entries.reduce((sum, [, value]) => sum + value, 0) !== amount)
    throw new Error('Shares must add up to the expense total');
  return Object.fromEntries(entries);
}

/** Reports whether a member's membership dates include the expense timestamp. */
export function isEligible(
  member: Pick<Member, 'joined_at' | 'left_at'>,
  expenseAt: string | Date | null | undefined,
): boolean {
  const now = Date.now();
  const parseOrNow = (value: string | Date | null | undefined) => {
    if (value == null || value === '') return now;
    const timestamp = new Date(value).getTime();
    return Number.isFinite(timestamp) ? timestamp : now;
  };
  const when = parseOrNow(expenseAt);
  const joinedAt = parseOrNow(member.joined_at);
  const leftAt = member.left_at ? new Date(member.left_at).getTime() : Number.NaN;
  // datetime-local values have minute precision. Allow for a just-created member's
  // server timestamp to be slightly later than the value represented in the field.
  const joinToleranceMs = 2 * 60 * 1000;
  return joinedAt <= when + joinToleranceMs && (!Number.isFinite(leftAt) || when < leftAt);
}

/** Computes and validates expense shares for the selected trip members. */
export function computeShares(
  expense: Pick<Expense, 'amount_minor' | 'expense_at' | 'split_type'>,
  members: Member[],
  selectedIds: string[],
  allocation?: Record<string, number>,
  forceIncluded: string[] = [],
  actorIsAdmin = false,
): Share[] {
  const selected = [...new Set(selectedIds)].sort();
  const byId = new Map(members.map((m) => [m.id, m]));
  for (const id of selected) {
    const m = byId.get(id);
    if (!m) throw new Error(`Unknown member ${id}`);
    if (!isEligible(m, expense.expense_at) && (!actorIsAdmin || !forceIncluded.includes(id)))
      throw new Error('Only admins can include members who are not eligible for this expense');
  }
  const input = allocation ?? {};
  if (expense.split_type !== 'equal' && Object.keys(input).sort().join('|') !== selected.join('|'))
    throw new Error('Split inputs must match the selected members');
  const values =
    expense.split_type === 'equal'
      ? splitEqual(expense.amount_minor, selected)
      : expense.split_type === 'exact'
        ? splitExact(expense.amount_minor, input)
        : expense.split_type === 'percent'
          ? splitByPercent(expense.amount_minor, input)
          : splitByShares(expense.amount_minor, input);
  if (Object.keys(values).some((id) => !selected.includes(id)))
    throw new Error('Exact split members must match selected members');
  return Object.entries(values).map(([member_id, share_minor]) => ({
    id: '',
    expense_id: '',
    member_id,
    share_minor,
    force_included: forceIncluded.includes(member_id),
  }));
}

/** Computes paid, consumed, and net integer-minor-unit balances for each member. */
export function computeBalances(
  members: Pick<Member, 'id'>[],
  expenses: Expense[],
  shares: Share[],
): Balance[] {
  const byId = new Map(
    members.map((m) => [m.id, { member_id: m.id, paid: 0, consumed: 0, net: 0 }]),
  );
  for (const e of expenses) {
    const b = byId.get(e.paid_by);
    if (b) b.paid += e.amount_minor;
  }
  for (const s of shares) {
    const b = byId.get(s.member_id);
    if (b) b.consumed += s.share_minor;
  }
  const result = [...byId.values()].map((b) => ({ ...b, net: b.paid - b.consumed }));
  if (result.reduce((sum, b) => sum + b.net, 0) !== 0)
    throw new Error('Balances do not sum to zero; expense shares may be incomplete');
  return result;
}

/** Reduces zero-sum balances to a deterministic set of direct transfers. */
export function simplifyDebts(balances: Pick<Balance, 'member_id' | 'net'>[]): Debt[] {
  const creditors = balances
    .filter((b) => b.net > 0)
    .map((b) => ({ id: b.member_id, amount: b.net }))
    .sort((a, b) => b.amount - a.amount || a.id.localeCompare(b.id));
  const debtors = balances
    .filter((b) => b.net < 0)
    .map((b) => ({ id: b.member_id, amount: -b.net }))
    .sort((a, b) => b.amount - a.amount || a.id.localeCompare(b.id));
  const result: Debt[] = [];
  let i = 0,
    j = 0;
  while (i < debtors.length && j < creditors.length) {
    const amount_minor = Math.min(debtors[i].amount, creditors[j].amount);
    if (amount_minor)
      result.push({ from_member: debtors[i].id, to_member: creditors[j].id, amount_minor });
    debtors[i].amount -= amount_minor;
    creditors[j].amount -= amount_minor;
    if (!debtors[i].amount) i++;
    if (!creditors[j].amount) j++;
  }
  return result;
}

/** Formats an integer minor-unit amount for display without changing its stored value. */
export function formatMoney(minor: number, currency = 'INR', locale = 'en-IN'): string {
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(minor / 100);
}
/** Parses a decimal amount into integer minor units. */
export function parseMoneyToMinor(value: string): number {
  if (!/^\d+(\.\d{0,2})?$/.test(value.trim()))
    throw new Error('Enter a valid amount with up to two decimal places');
  const [whole, fraction = ''] = value.trim().split('.');
  return Number(whole) * 100 + Number((fraction + '00').slice(0, 2));
}
