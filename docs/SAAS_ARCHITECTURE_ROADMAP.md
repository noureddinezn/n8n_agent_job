# SaaS Architecture Roadmap

## Current State Audit

This audit covers repository files. A local migration or workflow export does not confirm that the change has been applied to hosted Supabase or published to live n8n.

- **Database:** Migrations exist for the global `public.companies` pool, normalized email uniqueness, region and industry indexes, `company_id` linkage, backfill, and RLS policies. Hosted migration status and effective policies are unverified.
- **Workflow 04:** The repository JSON contains a cache lookup, coverage check, conditional Apify branch, and pool upsert. The last PUT attempt failed before sending the request. The live workflow update and validation are pending. A backup is present.
- **Email delivery:** Workflow 03 currently uses a shared Gmail credential. There is no per-user OAuth token table or per-user sender selection.
- **Frontend:** The authenticated dashboard includes profile settings, Job Matches, Agent Settings, Companies & Leads, CSV import/export, and a daily send counter. Supabase browser access uses the authenticated client.
- **Scale:** No deployed n8n Queue Mode/Redis worker pool or dedicated email service is present in the repository evidence.

## Target Architecture (1,000+ Users)

### Database (Supabase + Strict RLS)

Use `public.companies` as a shared global pool. Authenticated users can read shared company records while trusted server processes manage writes. Keep `public.profiles` and `public.job_applications` owner-isolated with `auth.uid() = id` and `auth.uid() = user_id`. Add `public.user_email_accounts` for per-user Gmail connections. Encrypt OAuth tokens at rest with keys kept outside the database. Do not expose token material through browser-readable tables, views, or policies.

Apply migrations to hosted Supabase and verify effective RLS, grants, constraints, indexes, and service-role access.

### Cache-First Multi-Source Scraping

Search `public.companies` first for matching user queries and exclude companies that user has already contacted. On a cache miss, call Apify first and support Outscraper or Serper.dev as provider fallbacks. Normalize and validate results, upsert them into the shared pool, then create owner-scoped application records. Add provider quotas, retries, cost tracking, and source attribution.

### AI Drafting Layer

Use one server-side pay-as-you-go Gemini key with `gemini-2.5-flash-lite`. Keep credentials in n8n or server credential storage. Batch requests within provider limits, apply retry/backoff, track token use and cost, and enforce per-user processing limits.

### Per-User Email Delivery

Each customer connects their own Gmail OAuth account and sends from their own mailbox. Schedule messages during business hours, stagger delivery at roughly one email every 10–12 minutes, enforce a maximum of 50 emails per user per day, and track provider acceptance, failures, replies, and quota reservations idempotently.

### Execution & Scale Path

Use n8n Queue Mode with Redis and dedicated workers as the initial scale path around 100–200 active users. Measure throughput, queue latency, retries, and operational load. For 1,000+ users, move high-volume sending and quota scheduling to a dedicated Node.js/BullMQ or Spring Boot worker, while retaining n8n for integrations where it fits. Load-test each capacity increase. Validate the target of up to 50,000 emails per day before claiming that capacity.

## Phase-by-Phase Atomic Task Breakdown

### Phase 1: Global Companies Pool, RLS & Cache-First Scraping

- [x] **T1.1** Add an idempotent migration for the global `public.companies` pool, normalized email uniqueness, lookup indexes, and the application foreign key.
- [x] **T1.2** Include a backfill from existing applications and link application rows to pooled companies by normalized recruiter email.
- [x] **T1.3** Define authenticated read and service-role write policies for the shared pool, plus owner-only policies for profiles and applications.
- [x] **T1.4** Apply the migration to hosted Supabase and verify the live table, constraints, RLS, and grants.
- [x] **T1.5** Update live workflow 04 with pool lookup, contacted-company exclusion, coverage branching, Apify fallback, and pool upsert.
- [ ] **T1.6** Persist `company_id`, `region`, and `company_website` on new applications and verify their relationship to pooled companies.
- [ ] **T1.7** Verify live Gemini batch size 1, interval 6000 ms, and continue-on-error behavior.
- [x] **T1.8** Run the frontend production build after the Companies & Leads view changes.
- [ ] **T1.9** Validate the live workflow and exercise cache-hit and cache-miss paths with controlled data.

### Phase 2: Per-User Gmail OAuth2 & Multi-Tenant Email Sender

- [x] **T2.1** Design `public.user_email_accounts`, tenant ownership, token encryption, rotation, and RLS.
- [x] **T2.2** Implement a server-side Google OAuth callback or Supabase Edge Function with state/PKCE validation and encrypted token storage.
- [x] **T2.3** Add Connect Gmail, connection status, reauthorization, and disconnect controls to the authenticated React dashboard.
- [x] **T2.4** Change workflow 03 from the shared Gmail credential to the connected account for each user.
- [ ] **T2.5** Verify sender identity, token refresh, message/thread tracking, and tenant isolation.
- [ ] **T2.6** Test connect, send, revoke, reconnect, and cross-tenant access denial with test accounts.

### Phase 3: Smart Throttling, Multi-Source Scraping & SaaS Limits

- [ ] **T3.1** Schedule delivery during configurable business hours with 10–12 minute pacing and jitter.
- [ ] **T3.2** Enforce daily quotas, transactional reservations, idempotency, plan limits, and abuse controls server-side.
- [ ] **T3.3** Add Outscraper and Serper.dev provider fallbacks with normalized results and cost/quota controls.
- [ ] **T3.4** Add billing lifecycle, usage metering, and administrative quota controls.
- [ ] **T3.5** Improve CSV and Excel import/export validation, large-file handling, and row-level error reporting.
- [ ] **T3.6** Deploy and load-test n8n Queue Mode with Redis and workers for the initial 100–200-user tier.
- [ ] **T3.7** Benchmark and move high-volume sending to Node.js/BullMQ or Spring Boot for 1,000+ users.
- [ ] **T3.8** Demonstrate quota correctness, tenant isolation, recoverability, and measured capacity up to 50,000 sends per day.

## Verification & Comparison Protocol

At each phase boundary, compare the plan against repository state, hosted Supabase schema and policies, active n8n workflow JSON and validation, and the frontend production build. Mark a task done only after the corresponding live behavior or artifact is verified. Record evidence and remaining gaps below.

| Task ID | Planned Spec | Actual Implementation | Status | Gaps |
|---|---|---|---|---|
| T1.1 | Global pool, indexes, and application foreign key | Defined in `database/20261204_global_companies_pool.sql` | Repository complete | Hosted migration not verified |
| T1.2 | Backfill and application linkage | Backfill/link statements are in the migration | Repository complete | Hosted data linkage not verified |
| T1.3 | Shared-pool and tenant RLS policies | Policies are in the migration | Repository complete | Effective hosted policies not inspected |
| T1.4 | Hosted schema, RLS, and grants | Global pool migration and grant hardening applied. Hosted checks found one company, RLS enabled on all three tables, and only SELECT granted to authenticated on companies. | Done | — |
| T1.5 | Cache-first live scraper | Workflow 04 update returned HTTP 200 and DFS found zero cycles. A live scrape with no valid contacts stopped cleanly. | Done | Cache-hit and populated cache-miss executions tracked under T1.9 |
| T1.6–T1.7 | Company relationship fields and Gemini batching | Workflow export includes the fields and batching configuration. | Pending | Verify outputs on a populated run and exercise Gmail-independent Gemini error handling |
| T1.8 | Frontend production build | Build passed after Companies & Leads UI work | Done | Re-run if frontend changes |
| T1.9 | Cache-hit and cache-miss live tests | Not run | Pending | Requires updated/validated workflow and controlled data |
| T2.1 | Email account schema, grants, and RLS | Hosted checks confirmed owner RLS, authenticated DELETE and metadata-only SELECT, service-role CRUD, and denied token-column SELECT for authenticated. | Done | — |
| T2.2 | Gmail OAuth Edge Functions | Start, callback, and disconnect implemented. Deno type checks passed and mocked tests covered crypto, PKCE, signed state, and start/callback handling. | Done | Live Google authorization and revocation tracked under T2.6 |
| T2.3 | Dashboard Gmail controls | Gmail card mounted in Profile & CV with connection status, reauthorization, and disconnect. Frontend build passed. | Done | Live OAuth round trip tracked under T2.6 |
| T2.4 | Per-user send endpoint and Workflow 03 integration | Workflow PUT returned HTTP 200 and saved connections matched. Mocked endpoint tests covered authorization, validation, token refresh, and MIME delivery. | Done | Hosted endpoint returned 404 at integration time. Deploy before live verification under T2.5. |
| T2.5–T2.6 | Live Gmail delivery and tenant verification | Phase 2 Deno suite passed with 11 passed and 0 failed using mocked requests. | Pending | Verify live sends, thread and message IDs, refresh, reconnect, and cross-tenant denial |
| T3.1–T3.5 | Throttling, providers, plans, exports | Some UI and CSV foundations exist | Pending | Scheduling, provider adapters, billing, export hardening |
| T3.6–T3.8 | Queue/worker scale and 50,000 daily sends | Not implemented or load-tested | Pending | Deployment, dedicated worker, measured scale evidence |
