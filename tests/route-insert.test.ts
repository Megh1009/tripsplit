import { describe, expect, it } from 'vitest';
import { defaultInsertAfterId, insertStopId, planStopInsert } from '../lib/route-insert';

const route = (ids: string[]) => ids.map((id, index) => ({ id, position: (index + 1) * 100 }));

describe('route stop insertion', () => {
  it('inserts after the selected middle stop', () => {
    const plan = planStopInsert(route(['origin', 'Delhi', 'Jaipur', 'destination']), 'Delhi');
    expect(plan.position).toBe(250);
    expect(insertStopId(plan, 'new')).toEqual(['origin', 'Delhi', 'new', 'Jaipur', 'destination']);
  });

  it('defaults and inserts just before the destination', () => {
    const stops = route(['origin', 'Delhi', 'Jaipur', 'destination']);
    const plan = planStopInsert(stops, defaultInsertAfterId(stops));
    expect(defaultInsertAfterId(stops)).toBe('Jaipur');
    expect(plan.position).toBe(350);
    expect(insertStopId(plan, 'new')).toEqual(['origin', 'Delhi', 'Jaipur', 'new', 'destination']);
  });

  it('inserts between origin and destination when there are no middle stops', () => {
    const stops = route(['origin', 'destination']);
    const plan = planStopInsert(stops, defaultInsertAfterId(stops));
    expect(plan.position).toBe(150);
    expect(insertStopId(plan, 'new')).toEqual(['origin', 'new', 'destination']);
  });

  it('rejects inserting after the destination', () => {
    expect(() => planStopInsert(route(['origin', 'destination']), 'destination')).toThrow();
  });
});
