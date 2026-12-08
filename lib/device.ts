const MEMBERSHIPS_KEY = 'tripsplit:memberships';
const DISPLAY_NAME_KEY = 'tripsplit:display-name';
export type TripMemberships = Record<string, string>;

export function getMemberships(): TripMemberships {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(MEMBERSHIPS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
        return parsed as TripMemberships;
    }
  } catch {}
  const migrated: TripMemberships = {};
  const oldTrip = localStorage.getItem('tripsplit:last');
  if (oldTrip) {
    const oldMember = localStorage.getItem(`tripsplit:member:${oldTrip}`);
    if (oldMember) migrated[oldTrip] = oldMember;
  }
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key?.startsWith('tripsplit:member:')) {
      const tripId = key.slice('tripsplit:member:'.length),
        memberId = localStorage.getItem(key);
      if (memberId) migrated[tripId] = memberId;
    }
  }
  saveMemberships(migrated);
  const legacyName = localStorage.getItem('tripsplit:name');
  if (legacyName && !localStorage.getItem(DISPLAY_NAME_KEY))
    localStorage.setItem(DISPLAY_NAME_KEY, legacyName);
  return migrated;
}
export function saveMemberships(value: TripMemberships) {
  if (typeof window !== 'undefined') localStorage.setItem(MEMBERSHIPS_KEY, JSON.stringify(value));
}
export function addMembership(tripId: string, memberId: string, name?: string) {
  const all = getMemberships();
  all[tripId] = memberId;
  saveMemberships(all);
  if (name?.trim()) localStorage.setItem(DISPLAY_NAME_KEY, name.trim());
  localStorage.setItem('tripsplit:last', tripId);
  localStorage.setItem(`tripsplit:member:${tripId}`, memberId);
}
export function removeMembership(tripId: string) {
  const all = getMemberships();
  delete all[tripId];
  saveMemberships(all);
  localStorage.removeItem(`tripsplit:member:${tripId}`);
  if (localStorage.getItem('tripsplit:last') === tripId) {
    const next = Object.keys(all)[0];
    if (next) localStorage.setItem('tripsplit:last', next);
    else localStorage.removeItem('tripsplit:last');
  }
}
export function savedDisplayName() {
  return typeof window === 'undefined'
    ? ''
    : localStorage.getItem(DISPLAY_NAME_KEY) || localStorage.getItem('tripsplit:name') || '';
}
export function saveDisplayName(name: string) {
  if (typeof window !== 'undefined') {
    localStorage.setItem(DISPLAY_NAME_KEY, name.trim());
    localStorage.setItem('tripsplit:name', name.trim());
  }
}
