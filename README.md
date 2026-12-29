# CPGS Results Repository (CRR)

The official digital repository of final postgraduate results for the College of Postgraduate Studies, Nnamdi Azikiwe University, Awka. It implements `doc/CPGS RESULTS DIGITALIZATION PORTAL - IMPLEMENTATION GUIDE.md` (response to memo NAU/CPGS/004).

| Module | What it does |
| --- | --- |
| Legacy digitization | Boxes (batches) with QR labels, indexer/QA assignment, scan upload with SHA-256, side-by-side indexing, maker-checker QA, Records lock |
| Online submission | Department uploads the CRR Excel template (validated per cell) plus signed scan; HOD → Faculty PG → Records → Provost → Senate date; returns keep history; resubmission diff |
| Search, documents, verification | Scoped search, record page with scan and history, statement/transcript PDF with QR, public `/verify`, revocation, amendments with versioning |
| Governance | 10 roles with department/faculty scoping, TOTP MFA, account lockout, hash-chained append-only audit log, nightly chain check, reminders, backup integrity job |

Stack: Next.js 16 (App Router, Cache Components, Server Actions), TypeScript, Tailwind CSS 4, MongoDB/Mongoose, Cloudinary (authenticated assets), Brevo, Upstash rate limiting, pdf-lib, SheetJS.

## Run locally

```bash
npm install
cp .env.example .env.local      # then fill the four secrets: openssl rand -base64 32
npm run db:local                # terminal 1: local MongoDB replica set, data in ./.data
npm run seed:demo               # one-off: structure, admin, demo users and sample results
npm run dev                     # terminal 2: http://localhost:3000
```

Without Cloudinary, Brevo or Upstash keys the app still runs: scans are stored in `./storage`, emails are printed to the console and rate limiting is in memory. Set `REQUIRE_MFA=false` locally to skip authenticator enrolment.

Demo accounts (password `Demo-Password-2026`): `provost@`, `records@`, `taskforce@`, `indexer@`, `qa@`, `pgc.csc@`, `hod.csc@`, `subdean.phs@`, `audit@`, `officer@`, `admin@demo.unizik.edu.ng`. Demo verification code: `DEMO-2345`.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` / `build` / `start` | Next.js |
| `npm run typecheck` / `lint` | Type and lint checks |
| `npm run db:local` | Local MongoDB (single-node replica set so transactions work) |
| `npm run seed` | Faculties, departments, programmes, sessions and the first SUPER_ADMIN (prints a temporary password) |
| `npm run seed:demo` | Adds demo users and sample data (refuses to run in production) |

## Where things live

```text
src/app/(auth)        login, password setup, MFA enrolment
src/app/(portal)      dashboard, records, sheets/[id] (the shared sheet workspace), digitization,
                      submissions, approvals, amendments, transcripts, admin, audit, account
src/app/verify        public verification
src/app/api           uploads, files (signed URLs), templates, export, documents, verify, cron, health
src/lib               auth (data access layer), rbac, workflow, audit (hash chain), storage, sheets,
                      template (xlsx), pdf, verify, search, mail, ratelimit
src/models            Mongoose models
src/proxy.ts          optimistic session gate (Next 16 replacement for middleware)
scripts/              local-db and seed
```

Every server action and route handler re-checks the session, role and department scope through `src/lib/auth.ts`; hiding a button is never the only guard.

## Student document requests

Students request and pay for a statement of result or transcript on a separate public site (the `unizik-student-result-request` app). That site holds no data or gateway keys: it calls `/api/v1/student-requests` here.

1. The student enters a matric number, chooses a document, says where to send it, and pays. **An unpaid request is not shown to staff.**
2. Once the gateway confirms the exact amount, the request appears under **Document requests** (`/requests`).
3. Staff confirm the payment (the gateway is asked again), then issue and send the document.
4. **Payments** (`/payments`) lists everyone who has paid, with filters, the full history of attempts, and Excel/CSV export for any dates.

**No document can be generated without a paid, confirmed request.** `issueDocument` enforces this for the portal and the REST API (`POST /records/{id}/documents` needs a `requestId`). One payment produces one document; it can be reissued only after the document is revoked.

Roles: Head of Records and **Exams & Records Officer** process requests; Provost and Auditor can view them; only the System Administrator can change gateway keys.

Setup:

1. Users → add an account with the role **Student request site (API only)**, then API & integrations → create a key that acts as it. Put the key in the request site's `CPGS_API_KEY`. This role can only submit requests.
2. Set `REQUEST_SITE_URL` here, and `SETTINGS_ENCRYPTION_KEY` before saving gateway keys.
3. Fees and gateways → enter the fees and keys, and set the webhook URL shown there in the gateway's dashboard. A Paystack account has one webhook URL: if it already points to the payment portal, payments here are still confirmed when the student returns and by the re-check below.
4. Call `/api/cron/requery-payments` every 15 minutes from an external scheduler with `Authorization: Bearer <CRON_SECRET>` (Vercel runs it once a day).

Gateway code follows the payment portal's; its `docs/GATEWAYS.md` lists what to test before going live with Credo or Remita. For local trials set `PAYMENT_TEST_MODE=1`.

## Deploy (Vercel + Atlas)

1. Create an Atlas M10+ cluster (continuous backup), a database user without delete rights on `auditlogs`, and set `MONGODB_URI`.
2. Create a Cloudinary account, enable backups and strict transformations, set the three `CLOUDINARY_*` variables.
3. Set every variable from `.env.example` in Vercel for Production and Preview (separate database and Cloudinary folder for Preview). Set `REQUIRE_MFA=true` and `APP_URL` to the public domain.
4. Deploy, then run `npm run seed` once against production and sign in as the SUPER_ADMIN to change the password and enrol MFA.
5. `vercel.json` schedules `verify-audit` (01:00 WAT), `backup-files` (02:00 WAT) `reminders` (08:00 WAT) and `requery-payments` (06:00 WAT). Vercel sends `CRON_SECRET` automatically.
6. Add an uptime check on `/api/health`.

## Open items for the Records Unit

- **Grading bands are provisional.** `src/lib/grading.ts` holds the default class-of-degree bands; confirm the official CPGS table per session. Mismatches are shown as warnings, never auto-corrected.
- **Second backup store.** `backup-files` verifies every file's checksum nightly but only copies when `BACKUP_DIR` points at the university server.
- **Document fees** start unset: enter them under Student requests → Fees and gateways before opening the request site.
- Number of boxes and sessions, scanner availability, and the breach procedure sign-off (see the guide).
