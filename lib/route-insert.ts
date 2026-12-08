import type { Stop } from '@/types';

export type StopInsertPlan = { orderedIds: string[]; insertIndex: number; position: number };

/** Places a stop after a selectable non-destination stop, preserving route endpoints. */
export function planStopInsert(
  stops: Pick<Stop, 'id' | 'position'>[],
  afterStopId: string,
): StopInsertPlan {
  const ordered = [...stops].sort((a, b) => a.position - b.position);
  if (ordered.length < 2)
    throw new Error('A route needs an origin and destination before inserting a stop.');
  const afterIndex = ordered.findIndex((stop) => stop.id === afterStopId);
  if (afterIndex < 0 || afterIndex >= ordered.length - 1)
    throw new Error('Choose a stop before the destination.');
  const insertIndex = afterIndex + 1;
  const before = ordered[afterIndex];
  const after = ordered[insertIndex];
  return {
    orderedIds: ordered.map((stop) => stop.id),
    insertIndex,
    position: before.position + (after.position - before.position) / 2,
  };
}

export function insertStopId(plan: StopInsertPlan, newStopId: string): string[] {
  const ids = [...plan.orderedIds];
  ids.splice(plan.insertIndex, 0, newStopId);
  return ids;
}

export function defaultInsertAfterId(stops: Pick<Stop, 'id' | 'position'>[]): string {
  const ordered = [...stops].sort((a, b) => a.position - b.position);
  if (ordered.length < 2)
    throw new Error('A route needs an origin and destination before inserting a stop.');
  return ordered[Math.max(0, ordered.length - 2)].id;
}
