# TripSplit

## Overview

TripSplit helps a group plan a trip route, record shared costs, and see who owes whom. Money calculations are deterministic TypeScript code using integer minor units (paise/cents); no LLM touches money.

## Live URL

https://tripsplit-fawn-beta.vercel.app

## GitHub link

https://github.com/Megh1009/tripsplit

## Features mapped to requirements 4.1–4.7

| Requirement | TripSplit capability | Current implementation |
|---|---|---|
| 4.1 Trip setup and membership | Create trips, invite by code, join, and keep member identity on the device | Implemented; there is no account login |
| 4.2 Route planning | Ordered stops, travel legs, insert-position planning, and travel modes | Route editor and insert helper are present |
| 4.3 Shared expenses | Record who paid, category, date, and fixed/variable cost | Expense entry uses integer minor units |
| 4.4 Eligibility | Expense participants depend on joined/left timestamps | Late joiners and early leavers are covered by money helper tests |
| 4.5 Flexible splits | Equal, exact, percentage, and weighted shares | Deterministic allocation and sum checks are tested |
| 4.6 Balances and settlement | Net balances and simplified suggested transfers | Pure deterministic money helpers |
| 4.7 Trip analysis | Review trip spending and print-friendly analysis | Analysis view is available; the full original Rajasthan demonstration flow is not included |

## Extra features

- Local-only member identity, multiple trips per device, trip cancellation and restoration.
- Optional payment QR and UPI profile information.
- Supabase Realtime updates with periodic refresh fallback.
- Responsive trip screens and installable web app metadata.

## Tech stack

Next.js 14 App Router, React, TypeScript (`strict`), Tailwind CSS, `@supabase/supabase-js`, Zod, lucide-react, and Vitest. TripSplit does not use `@supabase/ssr` or middleware. Recharts and dnd-kit are not dependencies in the current implementation.

## Architecture

```mermaid
flowchart TD
  UI[Next.js pages and components] --> DB[lib/db Supabase JS client]
  UI --> MONEY[lib/money deterministic minor-unit calculations]
  DB --> PG[(Supabase Postgres and RPCs)]
  PG --> RT[Supabase Realtime]
  RT --> UI
  DEVICE[localStorage device membership map] --> UI
```

## Setup

1. Create a Supabase project.
2. In its SQL Editor, run [`supabase/schema.sql`](supabase/schema.sql) for a fresh install. For an existing project, apply [`supabase/migration_002.sql`](supabase/migration_002.sql), then [`supabase/migration_003.sql`](supabase/migration_003.sql) if the project needs the cancellation and deletion changes.
3. Copy `.env.example` to `.env.local`. Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. The legacy `NEXT_PUBLIC_SUPABASE_ANON_KEY` is used only when the publishable key is absent. `GEMINI_API_KEY` is optional and must remain server-only.
4. Run `npm install`, then `npm run dev` and open http://localhost:3000.
5. Deploy to Vercel and add the same public Supabase URL/key environment variables in the project settings.

## How the late-joiner rule works

A member is eligible for an expense when `joined_at` is no later than the expense time and `left_at` is null or later than that time. The check compares timestamps; invalid or empty expense dates are treated as now. Recently joined timestamps receive a small tolerance because the expense form uses minute-precision local date/time values.

| Rajasthan trip day | Expense | Eligible members | Example allocation |
|---|---|---|---|
| Day 1 | 1,000 paise shared cost | Aman, who joined on Day 1 | Aman: 1,000 |
| Day 4 | 1,000 paise shared cost | Aman and Neha, who joined on Day 4 | Aman: 500; Neha: 500 |
| Day 4 | Same cost | A Day-5 joiner and a member who left on Day 3 are excluded | No shares |

The example describes the tested rule; the app does not currently ship a Rajasthan scenario seeder.

## How settlement and debt simplification work

For each member, net balance is amount paid minus their allocated shares. Net balances must sum to zero. Settlement simplification matches the largest debtor with the largest creditor, emits the smaller outstanding amount as a transfer, and continues until all balances are settled. All values remain integer minor units.

## Edge cases

| Edge case | Handling | Test coverage |
|---|---|---|
| Late joiner | Excluded before `joined_at` | `excludes late joiners and early leavers`; Rajasthan-style test |
| Day-4 joiner | Included from their join timestamp | Rajasthan-style test |
| Early leaver | Excluded at and after `left_at` | `excludes late joiners and early leavers`; Rajasthan-style test |
| Admin force-include | Explicit admin force inclusion is accepted | `allows admin force-inclusion...` |
| Circular A → B → C → A debts | A zero-net cycle needs no transfer | circular debt simplification test |
| Equal 100 among 3 | Allocates 34, 33, 33 deterministically | `splits 100 minor units equally among three people` |
| One-paisa split | Stable ID order determines the recipient | one-paisa tests |
| Percentage split | Largest remainder keeps exact total | percentage allocation tests |
| Weighted share split | Largest remainder keeps exact total | weighted allocation tests |

Additional tests cover 1-of-1, 2-of-5, 4-of-8, 7-of-13, and 20-of-20, randomized-range-style totals for percentage and weighted splits, insert-stop positions, and zero-sum balances.

## Security notes

The Supabase publishable/legacy anon key is designed to be exposed in browser code; it identifies the project and is not a service-role secret. Database access is governed by the configured Row Level Security policies and RPC checks. This no-login model has important limits: a user can create arbitrary device identities, localStorage is not trusted authentication, and permissive demo policies cannot establish who a real person is. Do not store sensitive data in this deployment without authenticated identity and stricter policies. Never put a service-role key in a `NEXT_PUBLIC_` variable. User text is rendered as React text, not injected HTML. Payment QR upload validation is enforced by the client and the Supabase storage bucket policy.

## Testing

- `npm run lint` checks ESLint.
- `npm run typecheck` runs TypeScript without emitting files.
- `npm run test` runs the Vitest suite: **28 tests currently pass**.
- `npm run build` creates the production build.
- Coverage command: `npm run test:coverage` (Vitest V8). Latest report: **4.86% statements overall**, **85.79% for `lib/money/index.ts`**, and **100% for `lib/route-insert.ts`**. The overall percentage is low because the React pages and Supabase adapter are not exercised by this unit suite.

## Screenshots

_Add desktop and mobile screenshots here._
