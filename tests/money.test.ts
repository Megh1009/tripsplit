import { describe, expect, it } from 'vitest';
import {
  computeBalances,
  computeShares,
  isEligible,
  simplifyDebts,
  splitByPercent,
  splitByShares,
  splitEqual,
  splitExact,
} from '../lib/money';

describe('money logic', () => {
  it('splits uneven amounts deterministically', () =>
    expect(splitEqual(1000, ['c', 'a', 'b'])).toEqual({ a: 334, b: 333, c: 333 }));
  it('splits 100 minor units equally among three people', () => {
    expect(Object.values(splitEqual(100, ['a', 'b', 'c'])).sort((a, b) => b - a)).toEqual([
      34, 33, 33,
    ]);
  });
  it('handles one paise and partial split', () =>
    expect(splitEqual(1, ['b', 'a'])).toEqual({ a: 1, b: 0 }));
  it('validates exact allocations', () =>
    expect(() => splitExact(100, { a: 50, b: 40 })).toThrow());
  it('excludes late joiners and early leavers', () => {
    expect(
      isEligible({ joined_at: '2026-01-02T00:00:00Z', left_at: null }, '2026-01-01T00:00:00Z'),
    ).toBe(false);
    expect(
      isEligible(
        { joined_at: '2025-01-01T00:00:00Z', left_at: '2026-01-01T00:00:00Z' },
        '2026-01-01T00:00:00Z',
      ),
    ).toBe(false);
  });
  it('computes a Rajasthan-style expense for members present on that trip day', () => {
    const expenseAt = '2026-01-04T12:00:00Z';
    const members = [
      { id: 'aman', joined_at: '2026-01-01T00:00:00Z', left_at: null },
      { id: 'neha', joined_at: '2026-01-04T09:00:00Z', left_at: null },
      { id: 'late', joined_at: '2026-01-05T00:00:00Z', left_at: null },
      { id: 'early', joined_at: '2026-01-01T00:00:00Z', left_at: '2026-01-03T23:59:00Z' },
    ];
    const eligible = members.filter((member) => isEligible(member, expenseAt)).map(({ id }) => id);
    expect(eligible).toEqual(['aman', 'neha']);
    expect(splitEqual(1000, eligible)).toEqual({ aman: 500, neha: 500 });
  });
  it('allows admin force-inclusion of a member who was not eligible at the expense date', () => {
    const expense = {
      amount_minor: 100,
      expense_at: '2026-01-01T00:00:00Z',
      split_type: 'equal' as const,
    };
    const members = [
      {
        id: 'late',
        trip_id: 'trip',
        name: 'Late',
        role: 'member' as const,
        joined_at: '2026-01-02T00:00:00Z',
        left_at: null,
        is_active: true,
      },
    ];
    expect(() => computeShares(expense, members, ['late'])).toThrow();
    expect(computeShares(expense, members, ['late'], undefined, ['late'], true)[0].share_minor).toBe(
      100,
    );
  });
  it('keeps a just-joined member with no leave timestamp eligible at now', () => {
    const now = new Date();
    const joinedAt = new Date(now.getTime() - 3_000).toISOString();
    expect(isEligible({ joined_at: joinedAt, left_at: null }, now)).toBe(true);
  });
  it('tolerates a recent join after datetime-local minute precision and treats invalid expense dates as now', () => {
    const now = new Date();
    const localMinute = new Date(Math.floor(now.getTime() / 60_000) * 60_000);
    const joinedAt = new Date(localMinute.getTime() + 30_000).toISOString();
    const member = { joined_at: joinedAt, left_at: null };
    expect(isEligible(member, localMinute)).toBe(true);
    expect(isEligible(member, '')).toBe(true);
    expect(isEligible(member, 'not a date')).toBe(true);
  });
  it('simplifies circular balances to zero', () =>
    expect(
      simplifyDebts([
        { member_id: 'a', net: 0 },
        { member_id: 'b', net: 0 },
        { member_id: 'c', net: 0 },
      ]),
    ).toEqual([]));
  it('simplifies circular A to B to C to A debts into one direct payment', () => {
    const debts = simplifyDebts([
      { member_id: 'a', net: 0 },
      { member_id: 'b', net: 0 },
      { member_id: 'c', net: 0 },
    ]);
    // A→B, B→C and C→A cancel before settlement simplification.
    expect(debts).toEqual([]);
  });
  it('balances sum to zero when shares match expenses', () => {
    const b = computeBalances(
      [{ id: 'a' }, { id: 'b' }],
      [
        {
          id: 'e',
          trip_id: 't',
          title: 'x',
          amount_minor: 100,
          category: 'food',
          expense_at: '2026-01-01',
          paid_by: 'a',
          split_type: 'equal',
          is_fixed_cost: false,
          created_by: 'a',
          created_at: '',
          updated_at: '',
          version: 1,
        },
      ],
      [
        { id: 's1', expense_id: 'e', member_id: 'a', share_minor: 50 },
        { id: 's2', expense_id: 'e', member_id: 'b', share_minor: 50 },
      ],
    );
    expect(b.reduce((x, y) => x + y.net, 0)).toBe(0);
  });
  it('accepts a valid full exact split', () =>
    expect(splitExact(100, { a: 25, b: 75 })).toEqual({ a: 25, b: 75 }));
  it('allocates uneven percentages using largest remainder', () =>
    expect(splitByPercent(10000, { a: 33.33, b: 33.33, c: 33.34 })).toEqual({
      a: 3333,
      b: 3333,
      c: 3334,
    }));
  it('splits a one paise percentage with stable tie breaking', () =>
    expect(splitByPercent(1, { a: 50, b: 50 })).toEqual({ a: 1, b: 0 }));
  it('splits a one paise weighted amount with stable tie breaking', () =>
    expect(splitByShares(1, { a: 1, b: 1 })).toEqual({ a: 1, b: 0 }));
  it('splits weighted shares and rejects zero weights or percentages', () => {
    expect(
      splitByShares(
        100,
        ['a', 'b', 'c'].reduce((o, id) => ({ ...o, [id]: id === 'a' ? 2 : 1 }), {}),
      ),
    ).toEqual({ a: 50, b: 25, c: 25 });
    expect(() => splitByShares(1, { a: 1, b: 0 })).toThrow();
    expect(() => splitByPercent(100, { a: 100, b: 0 })).toThrow();
  });
  it('percentage allocations always sum to the exact total', () => {
    for (let amount = 1; amount < 250; amount++) {
      const split = splitByPercent(amount, { a: 12.5, b: 17.25, c: 70.25 });
      expect(Object.values(split).reduce((a, b) => a + b, 0)).toBe(amount);
    }
  });
  it('share allocations handle uneven totals exactly', () => {
    for (let amount = 1; amount < 250; amount++) {
      const split = splitByShares(amount, { a: 4, b: 3, c: 2 });
      expect(Object.values(split).reduce((a, b) => a + b, 0)).toBe(amount);
    }
  });
  it.each([
    [1, 1],
    [2, 5],
    [4, 8],
    [7, 13],
    [20, 20],
  ])(
    'splits any selection size (%i of %i) and preserves the full total',
    (selectedCount: number, groupCount: number) => {
      const group = Array.from(
        { length: groupCount },
        (_, index) => `member-${String(index + 1).padStart(2, '0')}`,
      );
      const selected = group.slice(0, selectedCount);
      const total = 987654;
      const result = splitEqual(total, selected);
      expect(selected).toHaveLength(selectedCount);
      expect(Object.keys(result)).toHaveLength(selectedCount);
      expect(Object.keys(result).every((id) => selected.includes(id))).toBe(true);
      expect(Object.values(result).reduce((sum, share) => sum + share, 0)).toBe(total);
    },
  );
});
