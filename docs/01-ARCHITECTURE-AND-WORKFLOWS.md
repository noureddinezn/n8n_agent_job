# ReachStack architecture and workflows

ReachStack turns a user’s CV and preferences into job application drafts. It also supports private outreach campaigns. React provides the user and admin interfaces, Supabase owns application state, and n8n orchestrates asynchronous work.

~~~mermaid
flowchart LR
  U["User or admin browser"] -->|"HTTPS"| CF["www.reachstack.store<br/>Cloudflare Tunnel"]
  CF -->|"TLS :8443"| P["VPS Nginx"]
  P -->|"loopback :8082"| SPA["React 19 + Vite + Nginx"]
  U -->|"User JWT + public key"| SB["Hosted Supabase<br/>Auth, PostgREST, Storage, PostgreSQL"]
  U -->|"Admin, Gmail OAuth, discovery"| EF["Supabase Edge Functions"]
  SPA -->|"POST /api/onboarding"| N["n8n main :5678"]
  N --> R["Redis :6379"]
  R --> W["n8n worker"]
  W <-->|"broker :5679"| T["External runners"]
  N --> DB["n8n PostgreSQL :5432"]
  W --> DB
  W --> SB
  W --> EF
  W -.-> PY["Optional Python readers :8090"]
  EF --> AI["Gemini / OpenRouter / NVIDIA / OpenAI"]
  EF --> JOB["Job feeds, ATS APIs, Serper Search / Maps"]
  EF --> G["Google OAuth / Gmail API"]
  W -.->|"Workflow 05 mailbox credential"| G
~~~

The [primary JSON exports](../n8n-workflows/) define the execution contracts below. The observed staging runtime had only Workflow 01 active. An export’s active flag is independent of runtime publishing. Rebind all URLs and credential references before publishing to another environment. See the [deployment runbook](03-DEPLOYMENT-AND-DEVOPS.md).

## Shared integrations

- **LLM.** Workflows call the service-authenticated `llm-generate` Edge Function. The default eligible provider order is Gemini, OpenRouter, NVIDIA, then OpenAI. `LLM_PRIMARY_PROVIDER` can change the order. OpenAI defaults to `gpt-4o-mini` when selected. Responses include `ok` and `content`. The router validates structured `job_match` responses, falls back on provider errors, and can enforce shared pacing via PostgreSQL claims and cooldowns. It can return `429` with `Retry-After` when pacing blocks all candidates, `503` when the pacing backend is unavailable, or `502` when providers are exhausted.
- **Search.** Source adapters include Dreamjob RSS, the Stagiaires.ma sitemap and structured listings, We Work Remotely RSS, Remote OK, Arbeitnow, Remotive, selected Greenhouse and Lever boards, and optional Adzuna and Serper. The Python path reads Dreamjob and configured, authorized Rekrute and Indeed exports. Indexed search results are discovery-only. Workflow 04 uses Serper Maps via an Edge Function and can fall back to Apify.
- **Job listing shape.** The source layer normalizes `external_id`, `source`, `title`, `company`, `location`, `url`, `description`, nullable `posted_at`, `remote` and `tags`. It can flag `discovery_only:true`. Query generation is profile-driven across industries. Geographic and occupational coverage depend on the selected source inventory.
- **Gmail.** `gmail-oauth-start`, `gmail-oauth-callback`, and `gmail-oauth-disconnect` manage the user’s connection. Default OAuth scopes are `gmail.send` and `userinfo.email`. `gmail-send` uses and refreshes the user’s encrypted account. Workflow 05 authenticates separately to Gmail.
- **Supabase.** Internal workflow calls use server-side credentials. The onboarding profile write forwards the uploader’s Supabase access token with the public API key. Keep service credentials out of the Vite build.
- **Interactive outreach.** The user-facing `outreach-discovery` Edge Function uses the caller’s session, applies the discovery allowance, and can read company career sites or resolve a public company LinkedIn page. `companies-import` handles the privileged shared-company import. Private outreach queue creation and pause use PostgreSQL RPCs. Workflow 03 consumes eligible campaign rows through its campaign dispatch branch.

## Workflow 01 — Onboarding CV Analyzer

[01_Onboarding_CV_Analyzer.json](../n8n-workflows/01_Onboarding_CV_Analyzer.json)

**Trigger and input.** `POST /webhook/onboarding` in n8n, proxied by the frontend at `POST /api/onboarding`. Multipart fields are `cv` (PDF), `user_id` (profile UUID), and `user_description` (preferences). The request forwards `Authorization: Bearer …`. The standard dashboard flow uploads first to `candidate-cvs/<user_uuid>/cv.pdf`. The browser enforces a 6 MiB PDF cap, and Nginx permits 8 MiB with multipart overhead.

1. `Webhook` receives the request after the deployed outer proxy’s session check. `Extract from File` joins PDF pages into text. An image-only PDF needs OCR before upload.
2. `AI API Placeholder` sends the extracted text and preferences to `llm-generate`. `Parse AI Profile` validates JSON with string arrays `search_queries`, `locations` and `top_skills` plus `preferred_language`.
3. `Update Supabase Profile` patches the matching `profiles.id` using the caller’s session and RLS. It saves CV text, description, AI queries, locations, skills and language. `Respond to Webhook` returns the saved projection.

**Output and errors.** HTTP 200 with `{success:true,message,user_id,profile:{…selectedFields,search_queries,locations}}`. Zero matching rows produce HTTP 404 with `{success:false,message}`. Invalid text or model output, upstream HTTP failure, and database errors can fail the execution. The prior Storage upload can remain after failure. A retry uses the same object key.

## Workflow 02 — Job Scraper and Matcher

[02_Job_Scraper_And_Matcher.json](../n8n-workflows/02_Job_Scraper_And_Matcher.json)

**Trigger and input.** Manual or every six hours in `Africa/Casablanca`. The stored eligible profiles supply CVs, preferences, score thresholds and auto-approval options.

1. `Fetch Active Profiles` paginates profiles. `Prepare Search Queries` groups duplicate query/location combinations across users and retains the profile mapping. `Has Search Queries` sends an empty run to summaries.
2. `Fetch Multi-Source Jobs` posts `{keywords:[query],location,coverage:"global",limit_per_source:10}` to `job-sources-fetch`. The Edge Function returns `{ok:true,total,jobs,source_stats}` with per-source status. `Fetch Python Job Sources` posts keywords, location and limit to `http://job-scrapers:8090/jobs` with a bearer credential. `Combine Python and Existing Job Sources` merges envelopes and deduplicates URLs. The optional Python request can fail without discarding the Edge results.
3. `Normalize Listings` standardizes listings and fans them out to eligible profiles. `Has Listings` routes empty results to summaries. `Fetch Existing Job URLs` → `Find Unsaved Jobs` → `Has Unsaved Jobs` removes saved URLs and selects at most 60 new jobs per profile per run, round-robin across sources. This is a matching input cap.
4. `Score and Draft with Gemini` calls the shared router. `Parse and Classify Matches` validates `{match_score,match_reason,recruiter_email,cover_letter}` and checks the model’s email against allowed published addresses. Discovery-only results cannot supply an auto-send address. An eligible address and enabled auto-approval setting with its threshold can produce `approved`. Below-threshold results are `skipped_low_score`. Others are `pending_approval`. Invalid model responses are counted and excluded.
5. `Has Parsed Matches` routes valid items to `Hash Application Identity` → `Build Application Batch` → `Insert Job Applications`. A stable user-specific identity and conflict handling prevent duplicate rows on replay. `Build Run Summaries` → `Log Agent Runs` → `Return Run Counts` closes the run.

**Output and errors.** Drafts in `job_applications` and run rows in `agent_runs`. The terminal node returns n8n items of the form `{json:{id,user_id,jobs_scraped,status,jobs_matched,jobs_scored,jobs_scoring_failed}}`. It fails if the number of returned inserted run rows differs from the expected per-user count. This workflow does not send messages.

## Workflow 03 — Auto Apply Email Sender

[03_Auto_Apply_Email_Sender.json](../n8n-workflows/03_Auto_Apply_Email_Sender.json)

**Trigger and input.** Manual or `Approved Applications (2 min)` for standalone applications. `Campaign Schedule (2 min)` sets `campaign_dispatch:true` in `Set Campaign Dispatch Mode`. Both use `Africa/Casablanca`. Source records are approved rows, eligible profiles and Gmail connection state.

1. `Fetch Active Profiles` uses `ready_application_profiles` or `outreach_dispatch_profiles`. `Fetch Signature Fields` enriches profiles. `Prepare Profile Quotas` → `Count Sent Today` → `Build Quota Plan` → `Expand Eligible Profiles` calculates remaining quota against the UTC day. `Has Remaining Quota` skips ineligible profiles.
2. `Fetch Approved Applications` selects at most one eligible row per profile per execution. Campaign mode reads `outreach_dispatch_jobs`. `Build Application Plan` → `Has Applications` → `Expand Applications` → `Loop One Application` emits candidates individually.
3. `Prepare Email` renders the message. `Has Storage CV` optionally invokes `Download CV PDF`. Both paths enter `Restore Email Context`.
4. `Reserve Approved Application` conditionally sets `sent_at` on an unclaimed approved row. `Interpret Application Claim` → `Reservation Acquired` checks the write. A winning claim goes through `Count Reserved Slots` → `Assess Reserved Quota` → `Ready to Send`. Campaign claims also pass database gates.
5. `Send via User Gmail` calls `gmail-send` with `{user_id,to,subject,text,html}`. Success returns `{ok:true,id,threadId,from}`. The export does not pass an attachment in that request even when the earlier node downloaded a CV. `Build Send Outcome` → `Finalize Application Status` persists a confirmed send or delivery failure. Missing Gmail authorization releases the claim and reports a run error. `Message ID Column Missing` can route into `Finalize Before Phase 2 Migration` for a legacy schema.
6. `Collect Delivery Outcome` and `Collect Unclaimed Outcome` enter `Wait 45–120 Seconds` before returning to the loop. Campaign mode waits one second in n8n and relies on PostgreSQL campaign pacing. `Aggregate Delivery Outcomes` → `Build Run Summaries` → `Insert Run Summaries` closes the execution.

**Output and errors.** Application statuses, timestamps and Gmail IDs where available, plus per-user `agent_runs` containing `user_id,status,jobs_scraped,emails_sent,started_at,finished_at`. Reservations and quota checks reduce concurrent duplicate sends. Gmail delivery and the database update are separate operations. Reconcile ambiguous send/finalize failures against Gmail before clearing claims or replaying.

## Workflow 04 — Spontaneous Company Scraper

[04_Spontaneous_Company_Scraper.json](../n8n-workflows/04_Spontaneous_Company_Scraper.json)

**Trigger and input.** Manual or daily at 09:00 in `Africa/Casablanca`. Active profiles supply spontaneous search queries and contact history.

1. `Fetch Outreach Profiles` → `Expand Searches` prepares targets. `Fetch Previously Contacted Companies` → `Fetch Cached Companies` loads contact history and up to 50 shared companies. `Check Pool Coverage` → `Has Enough Cached Companies?` takes the cached-draft path when it selects five distinct profile/address pairs across the batch.
2. `Collect Company Searches` → `Search Google Maps with Serper` calls `company-sources-fetch` with `{query,limit:20}` for shortfalls. `Has Serper Contacts?` chooses usable results or invokes `Scrape Google Maps with Apify`. The actor requests up to five places per search with contact extraction and zero additional lead enrichment records.
3. `Prepare Contacted Companies` → `Skip Existing Company Leads` filters prior contacts and duplicates. `Prepare Companies Pool Rows` → `Upsert Companies Pool` updates reusable `companies` records.
4. `Prepare Draft Candidates` → `Draft Spontaneous Application` → `Build Outreach Applications` → `Hash Company Identity` → `Batch Outreach Inserts` → `Insert Google Maps Applications` drafts and persists candidates.

**Output and errors.** Cache updates in `companies` and deduplicated drafts in `job_applications` with source `google_maps`. The model supplies `{subject,body}` and the job draft supplies `user_id`, company identity and contact. Empty or malformed drafts are skipped. Search and cache upsert have local failure paths. No messages are sent. Apify uses a separate credential subject to account limits and billing.

## Workflow 05 — Auto Follow-Up

[05_Auto_Follow_Up.json](../n8n-workflows/05_Auto_Follow_Up.json)

**Trigger and input.** Manual or daily at 11:00 in `Africa/Casablanca`. Eligible profiles are active with follow-up enabled and a positive maximum. Eligible rows are standalone sent applications with a thread ID, no reply or in-flight claim, and remaining follow-ups.

1. `Fetch Follow-Up Profiles` → `Fetch Due Sent Applications` → `Queue Eligible Follow-Ups` validates the recipient, thread ID and due date from `last_follow_up_at` or `sent_at`. `Loop One Follow-Up` emits one item at a time.
2. `Read Gmail Thread Metadata` requests `From`, `To`, `Message-ID` and `Auto-Submitted` headers from `users/me/threads/{id}`. `Inspect Thread for Replies` → `Recipient Has Replied` routes into `Mark Recipient Replied` → `Record Reply Detection`, or `Needs a Reminder`.
3. `Draft HR Reminder` uses the router. `Prepare Reminder HTML` → `Has a Reminder Draft` rejects unusable drafts. `Reserve Follow-Up` conditionally sets `follow_up_claimed_at`. `Confirm Follow-Up Reservation` → `Follow-Up Reserved` checks the claim.
4. `Recheck Gmail Thread Before Reply` → `Decide Whether to Send Reply` → `Send a Verified Thread Reply` handles replies that arrive before dispatch. `Reply to Original Gmail Recipients` and `Record Gmail Reply Outcome` send and interpret the threaded result.
5. `Has a Follow-Up Update` → `Commit Follow-Up Outcome` → `Record Committed Outcome` saves the patch. `Record Held Follow-Up` and `Record Reply Detection` also enter `Wait 45–120 Seconds` before looping back. `Follow-Up Results` aggregates the outcomes.

**Output and errors.** `{outcomes:[…]}` in n8n, with application updates such as `replied_at`, `follow_up_count`, `last_follow_up_at` and claim state. Metadata failures and unsafe replies can hold an item. The n8n mailbox credential requires thread metadata and reply permissions. The app’s per-user Gmail connection does not wire that credential. Keep 05 disabled for a multi-user launch until mailbox ownership, consent and quota interactions are verified.
