# ShopStock ERP

Multi-shop inventory and trading management for any kind of shop (computers, auto parts, garments, groceries and more), with a bilingual (English / Urdu / Roman Urdu) voice assistant.
Each shop is its own business: its users, masters, transactions and reports are fully isolated by Postgres Row Level Security.

## What it does

* **Access:** username + password login, 5-strike lockout, login audit, Super Admin → Shop Admin → users, roles with a permission matrix (View, Create, Edit, Delete, Post, Print, Export, Voice per screen) and per-user overrides, optional godown limits per user.
* **Masters:** items (per-godown min/max/reorder levels, images, barcodes, part numbers and alternate OEM/cross-reference codes that every item search understands), categories, units, suppliers, customers, godowns and racks, Excel import/export.
* **Purchase and stock:** GRNs, purchase returns, stock transfers (direct or two-step dispatch/receive), stock adjustments (count, damage, expiry, opening) approved by posting, moving average cost.
* **Sales:** cash, credit and walk-in invoices, sales returns, stock checks per rack, credit-limit warnings, A4 and 80 mm thermal printing.
* **Money:** supplier payments and customer receipts (cash, bank, cheque), allocation to documents, refunds, ledgers and aging.
* **Dashboard, alerts and reports:** today's figures, a period picker (today, week, month, last month, 12 months or custom), a 30-day sales trend, top items, a 12-month sales vs purchases chart, stock value by godown and category, an all-shops view for the Super Admin, a daily low-stock email, live alerts, and every stock, purchase and sales report with Excel, PDF and print.
* **Assistant:** the Ask button answers questions about stock, prices, balances, sales, purchases and documents, and saves draft GRNs, invoices and transfers. Users can speak (push-to-talk in English or Urdu) or type, and replies can be spoken. It never posts, deletes or changes master data or permissions.

Documents are edited as drafts and change stock, cost and ledgers only when a user with the Post right posts them. Documents are never deleted; drafts are cancelled.

## Stack

React 18 + TypeScript + Vite, Tailwind CSS, shadcn-style components, React Router, TanStack Query, React Hook Form + Zod, SheetJS, jsPDF.
Supabase: Postgres with RLS, Auth, Storage and Edge Functions (Deno). The assistant uses OpenRouter's free models.
Tests: pgTAP, Vitest + Testing Library, Deno test and Playwright.

```
src/                     React app (features/<area>, components, lib)
supabase/migrations/     the database, in order; the only way the schema changes
supabase/functions/      Edge Functions: auth-login, admin-users, assistant
supabase/tests/database/ pgTAP tests
e2e/                     Playwright end-to-end tests
scripts/                 Super Admin creation, demo data, mock model, smoke and concurrency checks
```

## Run locally

Needs Node 20+, Docker, and the Supabase CLI (`npx supabase`). The Deno CLI is needed only for the Edge Function unit tests.

```bash
npm install
npx supabase start                 # starts Postgres, Auth, Storage and more; applies supabase/migrations
npx supabase status                # prints API URL, anon key and service_role key
cp .env.example .env.local         # paste VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY
```

Edge Functions read their secrets from `supabase/functions/.env` locally (never commit it):

```bash
# supabase/functions/.env
OPENROUTER_API_KEY=sk-or-...                     # from https://openrouter.ai/keys
OPENROUTER_MODEL=<a free model with tool calling, ending in :free>
OPENROUTER_FALLBACK_MODEL=openrouter/free
```

```bash
npx supabase functions serve --env-file supabase/functions/.env
npm run dev                        # http://127.0.0.1:5173
```

### Demo data

```bash
SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_ANON_KEY=<anon> SUPABASE_SERVICE_ROLE_KEY=<service_role> \
  node scripts/seed-demo.mjs
```

ShopStock works for any kind of shop (computers, auto parts, garments, groceries and so on): items, categories, units and brands are all your own.
The demo shows two different trades. It loads 1 Super Admin and 2 shops: Saddar Computers, Karachi (laptops, SSDs, RAM, monitors, printers, accessories) and Gulberg Auto Parts, Lahore (brake pads, filters, spark plugs, engine oil, batteries). Together they have 3 godowns with racks, 20 items, 5 suppliers and 5 customers.
Each shop also gets a Shop Admin plus 3 users. The sample transactions cover:
* posted and draft GRNs, invoices and adjustments
* a purchase return and a sales return
* a transfer, and a second one still in transit
* payments, including a cheque due in three days
* receipts
* a voice draft

Dates are relative to today, so the dashboard and aging look current. Run it on an empty database (`npx supabase db reset` first).

| Username | Password | Role |
| --- | --- | --- |
| `owner` | `Owner1234` | Super Admin |
| `sadar.admin` / `gul.admin` | `Sadar1234` / `Gul12345` | Shop Admin |
| `sadar.store` / `gul.store` | `Store1234` | Store Keeper (`sadar.store` may only use the BACK godown) |
| `sadar.sales` / `gul.sales` | `Sales1234` | Sales User |
| `sadar.accounts` / `gul.accounts` | `Accounts1234` | Accountant |

These are demo passwords. Never load demo data into a production project.

### Without demo data: the first Super Admin

```bash
SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/create-super-admin.mjs owner 'YourPass123' "System Owner"
```

Sign in as `owner`, create a shop under **Shops**, and create its first Shop Admin there. The Shop Admin then adds users, roles, masters and settings.

## Deploy (hosted Supabase)

1. **Create a project** at supabase.com. Note the project ref, the API URL, the anon key and the service_role key (Project Settings → API).
2. **Database:**
   ```bash
   npx supabase login
   npx supabase link --project-ref <ref>
   npx supabase db push               # applies supabase/migrations, including the private `shop-files` storage bucket
   ```
   New Supabase projects no longer give the API roles access to tables by default; migration 015 grants it explicitly. Any new table in a later migration must include its own `grant ... to authenticated, service_role`.
3. **Edge Functions and secrets:**
   ```bash
   npx supabase secrets set OPENROUTER_API_KEY=sk-or-... OPENROUTER_MODEL=<free model> \
     OPENROUTER_FALLBACK_MODEL=openrouter/free APP_URL=https://<your app domain>
   npx supabase functions deploy auth-login
   npx supabase functions deploy admin-users
   npx supabase functions deploy assistant
   npx supabase functions deploy low-stock-email
   ```
   `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are provided to functions automatically.
4. **Auth settings** (Authentication → Providers → Email): leave email sign-in on, and turn off "Confirm email". Users are created by admins with internal emails `username@shopstock.local`. Turn off public sign-ups. Set the Site URL to your app's URL.
5. **First Super Admin:** run `scripts/create-super-admin.mjs` with the hosted URL and service_role key (see above).
6. **Frontend:** `npm run build` makes a static site in `dist/`. Host it on any static host (Netlify, Vercel, Cloudflare Pages, Nginx) with `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` set at build time. Route every path to `index.html` (single-page app). For Vercel, see [Host the frontend on Vercel](#host-the-frontend-on-vercel).
7. **Daily low-stock email (optional):**
   * Make a free account at [resend.com](https://resend.com), verify your sending domain and create an API key. Then:
     `npx supabase secrets set RESEND_API_KEY=re_... EMAIL_FROM="ShopStock <stock@your-domain.com>"`.
     Without a verified domain Resend only delivers to your own address from `onboarding@resend.dev`.
   * In the SQL editor, give the scheduler the project URL and service_role key (kept encrypted in Vault):
     ```sql
     select vault.create_secret('https://<ref>.supabase.co', 'project_url');
     select vault.create_secret('<service_role key>', 'service_role_key');
     ```
   * The job `low-stock-email` (pg_cron, `0 3 * * *` = 8:00 AM Pakistan time) then calls the function each day. Each shop switches the email on and sets the address under **Settings → Alerts and security**, where **Send now** sends it at once and the last five emails are listed. Without `RESEND_API_KEY` nothing is sent and the list says so.
8. **Check:** sign in as the Super Admin, create a shop and its admin, sign in as that admin, and open **Settings → Voice assistant**. The model list loads only if the OpenRouter key works.

The service_role key and the OpenRouter key belong only in Edge Function secrets and your own shell. Never put them in the frontend or in `.env.local`.

## Host the frontend on Vercel

The repo includes `vercel.json` (Vite preset, `npm run build`, output `dist`, and a rewrite so refreshing any page loads the app instead of a 404).

1. Do the hosted Supabase steps above first (project, `db push`, functions, secrets).
2. At [vercel.com](https://vercel.com) sign in with GitHub → **Add New… → Project** → import `rehannhussain/Oxide` (allow Vercel access to the repo if asked).
3. Leave **Root Directory** as `./`. Vercel reads the framework, build command and output folder from `vercel.json`.
4. Under **Environment Variables** add only these two (Project Settings → API in Supabase):
   * `VITE_SUPABASE_URL` = `https://<ref>.supabase.co`
   * `VITE_SUPABASE_ANON_KEY` = the anon / publishable key
   * optional `VITE_APP_NAME` = `ShopStock ERP`

   Never add the service_role, OpenRouter or Resend keys here: anything starting with `VITE_` is built into the browser code.
5. Click **Deploy**. Every push to `main` deploys again automatically.
6. In Supabase **Authentication → URL Configuration**, set **Site URL** to your Vercel address (for example `https://oxide.vercel.app`) and add it under **Redirect URLs**. Set the same address as the function secret `APP_URL` (`npx supabase secrets set APP_URL=https://oxide.vercel.app`).
7. If you change an environment variable later, redeploy (Deployments → ⋯ → Redeploy), because `VITE_` values are fixed at build time.

## Roles and default rights

Every new shop gets four predefined roles. A Shop Admin can change them, add new roles, and grant or revoke single rights per user.

| Role | Default rights |
| --- | --- |
| Shop Admin (user level) | Everything in their own shop, including users, roles, settings and the assistant log |
| Store Keeper | Masters (view; create/edit items, godowns, racks); GRN, purchase return and transfer (all but delete); adjustments (create/edit, no post, so a supervisor approves them); stock reports; Voice on these screens |
| Sales User | Items and customers (view, Voice), customers (create/edit); invoices, sales returns and receipts (all but delete); current stock, low stock and sales reports with Voice |
| Accountant | All masters and transactions (view, print, export, Voice); suppliers and customers (create/edit); payments and receipts (all but delete); all reports |
| Viewer | View, print and export everything outside Administration; no Voice |

The Super Admin manages shops and Shop Admins and can switch into any shop. Rights are enforced in the database (RLS and `has_perm`), not only in the UI.

## Voice assistant

* The OpenRouter key lives only in the `assistant` Edge Function. The browser sends the question there with the user's session.
* The function asks the model, using tool calling. The model can call only the tools the user has rights for:
  * read stock, low stock, prices, balances, sales and purchase summaries, documents and ledgers
  * open a screen
  * save a draft GRN, invoice or transfer
* Each tool is a SQL function (`ai_*`) that runs with the user's own JWT. It checks that the shop has the assistant on, and that the user has the Voice right plus the screen's own right. RLS applies as usual, and the model never sees SQL.
* Names are matched loosely with pg_trgm. When a name matches several records or none, or a quantity or price is missing, the assistant asks instead of guessing.
* Only free models are ever called (`:free` or `openrouter/free`). A database check also stops a paid model from being saved in Settings. If the model is busy (429 or 5xx), the request is retried once with the fallback model; if that also fails, the user sees "Assistant is busy, please try again".
* Every request is written to `assistant_log`: user, what was said, tools used, result, time taken and model. Shop Admins see it under **Administration → Assistant Log**.
* Speech uses the browser's Web Speech API, behind the `SpeechInput` / `SpeechOutput` interfaces in `src/features/assistant/speech.ts`. Voice input works in Chrome and Edge. Elsewhere the mic is hidden and typing still works.

## Tests

```bash
npx supabase test db                      # pgTAP, 536 tests: RLS and cross-shop isolation, permissions, posting,
                                          # stock/cost/ledgers, reports, and the assistant's functions
npm test                                  # Vitest: UI, permissions, money, reports, speech and the assistant panel
deno test supabase/functions/assistant/core_test.ts   # prompt, tools, fallback, busy message, refusals, free models only
deno test supabase/functions/low-stock-email/core_test.ts   # email content, recipients, no key = not sent, Resend errors
scripts/test-concurrency.sh 30            # parallel posting: no duplicate numbers, no overselling
```

### End-to-end tests

The Playwright tests run against a local stack loaded with the demo data. They use the mock model, so no OpenRouter key is needed.

```bash
npx supabase db reset
SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_ANON_KEY=<anon> SUPABASE_SERVICE_ROLE_KEY=<service_role> node scripts/seed-demo.mjs
node scripts/mock-openrouter.mjs 8790 &
# supabase/functions/.env for the tests:
#   OPENROUTER_API_KEY=test  OPENROUTER_MODEL=mock/tools:free  OPENROUTER_BASE_URL=http://host.docker.internal:8790/api/v1
npx supabase functions serve --env-file supabase/functions/.env &
npm run dev &
SUPABASE_ANON_KEY=<anon> SUPABASE_SERVICE_ROLE_KEY=<service_role> npx playwright test
```

The suite covers:
* login, wrong password and lockout
* the GRN → invoice → receipt flows through the UI
* each role's screens, and Access Denied on typed-in URLs
* Shop B reaching Shop A data through the UI and the API
* the assistant (answers, a voice draft, refusals and cross-shop isolation)
* the dashboard period, charts, the all-shops view and the low-stock email log
* a phone layout

`node scripts/assistant-smoke.mjs` runs 25 assistant checks straight against the Edge Function.

Shop Admins can run `select * from check_balances('<shop id>')` to compare stock balances, average cost and ledgers with their source documents. `select rebuild_stock('<shop id>')` rebuilds the balances from the stock ledger.

## Environment variables

| Name | Where | Purpose |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | frontend (`.env.local`, build) | Supabase API URL |
| `VITE_SUPABASE_ANON_KEY` | frontend (`.env.local`, build) | Public anon key |
| `OPENROUTER_API_KEY` | Edge Function secret | Assistant. Never in the frontend |
| `OPENROUTER_MODEL` | Edge Function secret | Main free model with tool calling (a Shop Admin can override it in Settings) |
| `OPENROUTER_FALLBACK_MODEL` | Edge Function secret | Defaults to `openrouter/free` |
| `APP_URL` | Edge Function secret | Optional. Sent to OpenRouter as `HTTP-Referer` |
| `OPENROUTER_BASE_URL` | Edge Function secret | Local tests only, to point at `scripts/mock-openrouter.mjs` |
| `RESEND_API_KEY` | Edge Function secret | Daily low-stock email. Without it nothing is sent |
| `EMAIL_FROM` | Edge Function secret | Sender, e.g. `ShopStock <stock@your-domain.com>`. Defaults to Resend's test sender |

## Security model

* Usernames map to internal emails (`username@shopstock.local`), so users never need a real email address.
* Login goes through the `auth-login` Edge Function:
  * 5 failed attempts lock the account until an admin unlocks it.
  * Users of a suspended shop cannot sign in.
  * Every attempt is written to `login_audit`.
* Every table has RLS. `has_perm(interface, action)` applies the user's role and per-user overrides. Shop Admins have every right, but only in their own shop.
* Posting functions run in one transaction and check:
  * the Post right
  * the shop and godown access
  * stock and document state

  Posting is the only way stock, cost and ledgers change. Posted and cancelled documents are read-only, enforced by triggers as well as RLS.
* The assistant goes through the same rights as the screens. It cannot post, delete, or change masters or permissions.
* Database changes go only through `supabase/migrations/`.
