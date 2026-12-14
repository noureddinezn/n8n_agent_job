# Admin dashboard specification

## Interface and authorization

| Route | Purpose |
| --- | --- |
| `/dashboard?tab=admin&admin=overview` | Workspace KPIs, seven-day UTC activity, LLM provider usage, and recent failed runs. |
| `/dashboard?tab=admin&admin=users` | Searchable, status-filtered user table with pagination, creation, profile edits, quota edits, suspension, activation and deletion. |
| `/dashboard?tab=admin&admin=pending` | Pending approvals and activation. |
| `/dashboard?tab=admin&admin=settings` | Campaign health, global pause, minimum send interval and campaign daily cap. |

The React navigation and page guard use the profile’s role and account state. `admin-users` validates the bearer access token through Supabase Auth and reads the caller’s `profiles` record with a server-only client. The normal gate is `role='admin' AND account_status='active'`. The bootstrap exception applies to an active user with a verified email listed in `ADMIN_EMAILS` while no admin profile exists. The bootstrap gate does not change the caller’s role by itself. Dashboard navigation and direct admin RPCs still require the normal admin role.

`admin_workspace_metrics` and `outreach_admin_dashboard` check the authenticated caller in PostgreSQL. Service-only RPCs supply private cross-user data to the authorized Edge Function. Ordinary user RLS enforces ownership, and write triggers protect privileged profile fields. See the [database reference](02-DATABASE-SCHEMA.md).

~~~mermaid
sequenceDiagram
  participant UI as AdminDashboard
  participant Edge as admin-users
  participant Auth as Supabase Auth
  participant DB as PostgreSQL
  UI->>Edge: User access token + request
  Edge->>Auth: Validate caller session
  Edge->>DB: Check caller admin role and account state
  alt Authorized request
    Edge->>DB: Execute filtered read or validated write
    Edge-->>UI: Return selected result fields
  else Missing session or permission
    Edge-->>UI: 401 or 403
  end
~~~

[Admin UI](../frontend/src/AdminDashboard.jsx) · [Admin Edge Function](../supabase/functions/admin-users/index.ts) · [Admin migrations](../database/20261213_admin_operations.sql)

## User management API

Base endpoint is `/functions/v1/admin-users` on the configured Supabase project. Browser requests carry the public API key and the administrator’s access token. Responses include `ok` and either selected data or a stable `error` code. The UI refreshes after mutations. Status values are `pending_approval`, `active`, `unpaid` and `suspended`. Stored roles are `user` and `admin`. Stored plans are `free`, `pro` and `enterprise`.

The endpoint returns `Cache-Control: no-store` and handles `OPTIONS` preflight. Configure `FRONTEND_URL` to the canonical app origin. The handler accepts the apex/www pair for ReachStack HTTPS and can alias loopback hosts during local development. CORS governs browser access to the response. Authentication and the admin gate govern access to the underlying data.

| Method | Request | Result |
| --- | --- | --- |
| `GET` list | `search` up to 200 chars, optional `status`, `limit` 1–100 (default 50), nonnegative `offset`, optional `stats=true` and `summary=true`. | `{ok,users,next_offset,summary?}`. Uses `admin_list_users`, optionally `admin_user_stats`, and exact status counts when requested. A null next offset ends paging. |
| `GET` detail | `user_id=<uuid>`. | `{ok,details}` via `admin_user_details`. Unknown users return 404. |
| `POST` create | `{email,full_name,password,verified_email?,admin_email_cap?,daily_search_limit?}`. Name up to 200 chars, email up to 254, password 12–72 chars. | Creates an Auth user and pending profile. Returns `201 {ok,user}`. Confirmation is set only if `verified_email:true`. This path does not send an invitation email. Failed profile setup attempts to roll back Auth creation. Duplicate email returns 422. |
| `PATCH` edit, approve, suspend | `id` or `user_id` plus one or more supported fields. Fields are `role`, `account_status`, `plan`, `full_name`, `phone`, `job_title`, `user_description`, `preferred_language`, `admin_email_cap` and `daily_search_limit`. | Returns `{ok,user}`. Rejects unknown fields, invalid values, self-demotion and restricting one’s own admin account. |
| `DELETE` account | `user_id` query argument or `id`/`user_id` in JSON. The dashboard requests `remove_uploads:true` after confirmation. | Removes `candidate-cvs/<uuid>/cv.pdf` and `profile-avatars/<uuid>/avatar` when requested, then hard-deletes the Auth identity and cascades through the user’s relational data. Rejects self-deletion. Returns `{ok,user_id}`. |

Suspension changes the application account status and pauses its running campaigns through `trg_pause_suspended_campaigns`. It preserves the account and its records. The app’s status check is separate from a Supabase Auth ban. Reactivation restores applicable eligibility, and a paused campaign can require a separate resume. An OAuth grant remains valid until separately revoked. Storage deletion and Auth deletion span different services. A partial delete needs reconciliation before retry because removed objects cannot be rolled back with the Auth transaction.

### User details

| Section | Returned data |
| --- | --- |
| Profile | Name, job title, target locations, top skills, AI search queries, GitHub, LinkedIn and portfolio URLs. |
| Gmail status | Latest five records with `status` and `token_expires_at`. No plaintext or encrypted token fields. |
| Offers and leads | Latest 25 with ID, company, title, recruiter email, region, status and successful send timestamp. |
| Campaigns | Latest 20 with ID, name, state, approved/queued count, sent/replied count and failed count. |
| Agent runs | Latest 15 with status, jobs scraped, emails sent and start time. |

## Metrics and refresh

| Metric | Definition |
| --- | --- |
| Users | Profile rows grouped by account status. `total` is the sum of the four exact status counts. |
| Offers and leads | Saved `job_applications` rows, including outreach applications. The user table counts by user. |
| Emails sent | Application rows in `sent` or `replied`. “Today” additionally filters `sent_at` to the current UTC day. |
| Emails failed | Application rows in `failed`. The displayed sent percentage is `sent / (sent + failed)` when the denominator is positive, rounded to a whole percent. |
| Active agents | Active accounts whose profiles have `is_active=true`. |
| Active campaigns | Campaigns in `running` with an active profile/agent and a queued approved row. Global pause is shown separately. |
| AI usage | Daily UTC aggregates by provider, including attempts, failures, rate limits, token totals and metered attempt count. The workspace view sums daily rows. Token totals can be unavailable for providers that do not report usage. |
| Daily activity | Counts of `agent_runs` by UTC start day for the last seven days, with zero-filled gaps. |

Overview metrics refresh every 30 seconds while the overview is visible. The user list uses debounced search, status filtering, pagination and a manual refresh. The current model records provider acceptances and application state. Bounce, inbox delivery, open rates, per-user LLM spend and currency cost are outside the metric contract. A Gmail accept response establishes provider acceptance, and later database state determines how the dashboard counts it.

## Daily quotas and pause

| Control | Enforcement |
| --- | --- |
| `admin_email_cap` | Administrator-configured integer 0–50. `trg_enforce_admin_quotas` guards administrative fields and clamps `profiles.daily_email_limit` to the cap. A zero effective limit prevents new Workflow 03 sends. |
| `daily_email_limit` | The user’s effective standalone/campaign email limit. Workflow 03 counts UTC-day sends and claims, conditionally reserves approved rows, and rechecks headroom. |
| `daily_search_limit` | Administrator-configured discovery allowance, 0–50. `claim_outreach_discovery` atomically increments `outreach_discovery_usage` by user and UTC day for the discovery path. It returns remaining units or sentinel values for exhaustion/inactive accounts. Workflow 02 scheduled matching has separate source and AI controls. |
| Campaign daily cap | Admin setting from 1–50 in `outreach_platform_settings`. The campaign reservation checks the lower of the profile email limit and the platform cap. |
| Campaign pacing | Per-sender next-send timestamp in `outreach_sender_pacing`, honoring the campaign interval and the global 2–120 minute minimum. Individual campaign pause is supported. |
| Global pause | `outreach_admin_dashboard(p_settings)` updates `outreach_platform_settings.paused`. The dispatch views and reservation trigger enforce it for campaign sends. A send already handed to Gmail can complete. Standalone automatic sends and Workflow 05 are controlled separately. |

Keep sender and follow-up schedules inactive for a no-send staging test. Workflow 05 enforces per-application delay and count. Its independent mailbox and dispatch path do not share Workflow 03’s daily email reservation. A universal emergency stop and universal message quota would require changes to every send path.

## Logs and operational acceptance

The overview exposes up to 15 recent finished, non-completed agent runs, categorized from error text as Gmail authorization/sending, rate limit, AI matching, job discovery, or general agent run. It also displays aggregate provider failures and rate limits. Per-user run history and campaign counters help identify the affected account. Deep troubleshooting uses n8n executions, Supabase Edge Function logs and the VPS service logs. Check the assigned user, execution ID, UTC timestamps and provider response before replaying an ambiguous external send.

The repository does not provide a durable admin mutation audit trail or a live cross-service log stream. If required before public release, record the actor, target, action, timestamp, outcome and correlation ID for admin writes, with restricted access and redaction. Exclude passwords, OAuth tokens, CV content and email bodies.

| Acceptance check | Expected result |
| --- | --- |
| Call the dashboard endpoints as anonymous, normal, unpaid and suspended accounts | Unauthorized calls fail. Cross-user profile and application queries return no other account’s data. |
| Create a test account, approve it and enable its agent with an eligible Gmail connection | The account begins pending and later becomes eligible under its own identity. |
| Suspend a test account with a running campaign | Profile becomes suspended and its running campaign is paused. No new claim is eligible for it. |
| Lower an email cap below the user limit and race two campaign claims | The effective limit is clamped. The dispatcher and DB reservation respect quota and pacing. |
| Exhaust discovery allowances concurrently | The counter stops at the daily limit and recovers on the next UTC day. |
| Change global campaign pause | New campaign claims stop. Standalone and follow-up behavior remains governed by their own controls. |
| Delete a disposable user with known uploads | Both object keys are removed before Auth deletion. The profile and user-owned relational rows cascade. Self-deletion is refused. |
| Trigger controlled AI/Gmail failures in staging | Operators see available failure counts and categories without leaked credentials or message bodies. |

[Admin Edge tests](../supabase/functions/admin-users/index.test.ts) · [Account approval SQL tests](../supabase/tests/account_approval.sql) · [Private campaign SQL tests](../supabase/tests/private_outreach_campaigns.sql) · [Operations runbook](03-DEPLOYMENT-AND-DEVOPS.md)
