# ShopStock ERP

Multi-shop inventory and trading management with a bilingual (English / Urdu / Roman Urdu) voice assistant.
Each shop is its own business: its users, masters, transactions and reports are fully isolated by Postgres Row Level Security.

**Status:** Phases 1–6 done: username login, shops, users, roles and permission matrix, RLS, app shell; masters (items with per-godown thresholds and images, categories, UoM, suppliers, customers, godowns, sub-locations), Excel import/export, settings; GRN and purchase return with posting, stock ledger, moving average cost, supplier ledger, current stock report; sales invoices (cash, credit, walk-in) and sales returns with stock checks, credit-limit warnings, customer ledger, A4 and 80 mm thermal printing; stock transfers (direct or two-step dispatch/receive), stock adjustments (count, damage, expiry, opening) approved by posting, supplier payments and customer receipts (cash, bank, cheque) with allocation and refunds, supplier/customer ledger reports and payables/receivables aging; dashboard, live alerts (low stock, overdue parties, cheques due, approvals, transfers in transit) and all stock, purchase and sales reports with Excel/PDF/print.
The full setup and deployment guide is written in Phase 8.

## Stack

React 18 + TypeScript + Vite, Tailwind CSS, shadcn-style components, React Router, TanStack Query, React Hook Form + Zod.
Supabase (Postgres, Auth, RLS, Storage, Edge Functions). Tests: Vitest + Testing Library, pgTAP, Playwright.

## Run locally

```bash
npm install
npx supabase start                 # needs Docker
cp .env.example .env.local         # then paste the anon key printed by `npx supabase status`
npx supabase functions serve       # Edge Functions (auth-login, admin-users)
npm run dev                        # http://127.0.0.1:5173
```

### Create the first Super Admin

```bash
SUPABASE_URL=http://127.0.0.1:54321 \
SUPABASE_SERVICE_ROLE_KEY=<service_role key from `npx supabase status`> \
node scripts/create-super-admin.mjs owner 'YourPass123' "System Owner"
```

Sign in as `owner`, open a shop under **Shops**, and create its first Shop Admin there.

## Tests

```bash
npx supabase test db   # pgTAP: cross-shop isolation, RLS, permission and admin functions
npm test               # Vitest: UI and permission logic
scripts/test-concurrency.sh 30   # parallel posting: no duplicate numbers, no overselling, balances add up
```

Shop Admins can call `select * from check_balances('<shop id>')` to compare stock balances,
average cost and supplier postings with the ledgers, and `select rebuild_stock('<shop id>')` to
rebuild balances from the stock ledger.

## Environment variables

| Name | Where | Purpose |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | frontend | Supabase API URL |
| `VITE_SUPABASE_ANON_KEY` | frontend | Public anon key |
| `OPENROUTER_API_KEY` | Edge Function secret | Voice assistant (Phase 7). Never in the frontend |
| `OPENROUTER_MODEL` | Edge Function secret | Primary free model with tool calling |
| `OPENROUTER_FALLBACK_MODEL` | Edge Function secret | Defaults to `openrouter/free` |

## Security model

* Usernames map to internal emails (`username@shopstock.local`); users never need a real email.
* Login goes through the `auth-login` Edge Function: 5 failed attempts lock the account (an admin unlocks it), suspended shops cannot sign in, and every attempt is written to `login_audit`.
* Every table has RLS. `has_perm(interface, action)` applies the user's role plus per-user overrides; Shop Admins have all rights in their own shop only.
* Documents are edited as drafts under RLS. Posting (`post_grn`, `post_purchase_return`) runs in one transaction, checks Post rights, shop and godown access, and is the only way stock, cost and ledgers change. Posted and cancelled documents are read-only, enforced by triggers as well as RLS; documents are never deleted.
* Database changes only through `supabase/migrations/`.
