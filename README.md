# TripSplit

TripSplit is a mobile-first group trip planner for routes, shared trip expenses, and simplified settlements. It uses Next.js 14, TypeScript, Tailwind, Supabase Postgres/Realtime, and pure integer minor-unit money calculations.

## Features

- Create a trip and join by short code; member identity is kept in local storage on the current device.
- Shared route timeline with editable travel modes and adding stops.
- Add expenses, divide them equally across active trip members, and see live balances and suggested transfers.
- Supabase Realtime subscriptions with focus and 20-second refresh fallback.
- Print-friendly trip analysis, installable-app manifest support, currency formatting, and accessible responsive layouts.
- Atomic expense/share save RPC with stale-version checking; route reorder RPC in the schema.
- Multiple trips per device, a My Trips home, trip switching, and local-only leave action.
- Equal, exact amount, percentage, and weighted-share splits with deterministic largest-remainder rounding.
- Optional member payment QR and UPI ID, with payment links from settlement rows.

## Stack

Next.js 14 App Router, TypeScript, Tailwind CSS, Supabase (`@supabase/supabase-js` only), Recharts, dnd-kit, lucide-react, Zod, and Vitest.

## Run locally

1. Create a Supabase project.
2. Paste and run [`supabase/schema.sql`](supabase/schema.sql) in the Supabase SQL editor.
   For an existing project, run [`supabase/migration_002.sql`](supabase/migration_002.sql) instead to add payment QR storage and new split types.
3. Copy `.env.example` to `.env.local`, set `NEXT_PUBLIC_SUPABASE_URL`, and set the new `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. `NEXT_PUBLIC_SUPABASE_ANON_KEY` is supported as a fallback for older projects.
4. Run `npm install`, `npm run dev`, then open http://localhost:3000.
5. Deploy the repository to Vercel and add the same public Supabase environment variables in Project Settings.

No Supabase SSR package or middleware is used. The client is anonymous because TripSplit has no login wall. The included permissive RLS policies are designed for this no-auth demo model; use stricter policies and trusted identity before using sensitive production data.

## How late-joiner and settlement logic works

For a given expense timestamp, a member is eligible if `joined_at <= expense_at` and `left_at` is null or later than the expense. Equal splits sort IDs first, assign the floor amount, then give one leftover minor unit to each earliest ID. Balances are paid minus consumed shares; the sum must be zero. Settlement simplification greedily matches the largest debtor to the largest creditor until the remainder is zero.

Worked example: a 1,000 paise expense split among three eligible members allocates 334, 333, and 333 paise in stable ID order. Anyone who joined after the expense receives no share by default. The current entry form selects active, already-joined members.

## Split types

- **Equal:** integer division with leftover paise assigned deterministically by member ID.
- **By amount:** enter each person's exact amount; the allocations must match the expense total.
- **By percentage:** percentages must total exactly 100. A 1,000 paise expense split 33.33%, 33.33%, and 33.34% allocates 333, 333, and 334 paise.
- **By shares:** enter positive whole-number weights. A 2:1:1 split of 1,000 paise allocates 500, 250, and 250 paise.

Percent and share calculations use integer weights and the largest-remainder rule, with member ID as the tie-breaker, so stored minor-unit shares always total the expense.

## Edge-case checklist

- [x] Uneven equal split (1000 / 3) and deterministic remainder.
- [x] One-paise split.
- [x] Exact split total validation.
- [x] Late joiner and early leaver eligibility helper.
- [x] Shares and net balance zero-sum checks.
- [x] Expense plus shares atomic save function and stale version rejection.
- [x] Settlement generation from net balances.
- [ ] Admin force-inclusion UI and end-to-end server authorization for ineligible shares.
- [ ] Full Rajasthan demo seeder, including Neha, fixed costs and historical eligibility.
- [ ] Drag-and-drop stop ordering, member management actions, trip close/reopen, charts and settlement paid-state controls.

The money helpers cover a compact set of unit cases in `tests/money.test.ts`; the remaining checklist items are not claimed as implemented. This is a functional starter app, not the full feature-complete brief yet.

## Demo

Manual flow: create a trip, copy the invite code, open the app on another device/browser to join, add route stops and expenses, then compare the Balances tab. The Rajasthan prefilled demo seeder is not implemented yet.

Screenshots: _add screenshots here._  
Live URL: _add deployment URL here._
