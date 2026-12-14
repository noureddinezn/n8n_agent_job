# 03_Auto_Apply_Email_Sender

[Open the workflow in local n8n](http://127.0.0.1:5678/workflow/YBEt1t7t9BjyomQJ)

The workflow has a Manual Trigger and separate two-minute schedules for approved applications and spreadsheet campaigns in `Africa/Casablanca`. Campaign delivery also honors the campaign interval, the platform minimum, and the daily quota in Supabase. The [pacing migration](../database/20261206_outreach_two_minute_pacing.sql) allows a minimum of two minutes. **Send via User Gmail** passes the application owner's ID to the `gmail-send` Edge Function, which sends from that user's connected Gmail.

## Inputs and database contract

- **01_Onboarding_CV_Analyzer** saves candidate profile data. The dashboard saves the PDF separately and stores `candidate-cvs/<user_id>/cv.pdf` in `profiles.cv_file_url`. The [Phase 1 migration](../database/20261204_phase1_autopilot.sql) creates the private bucket and owner-only read, upload and replace policies.
- **02_Job_Scraper_And_Matcher** produces application drafts and directly approves qualifying Autopilot matches. The sender reads `job_applications.email_body`, `recruiter_email` and `match_score`, and selects only `approved` rows.
- The workflow reuses the domain-restricted **Job Matcher Supabase Service Key** credential. The configured `sb_secret_` key goes in the `apikey` header for REST and Storage requests. [Supabase API key migration guide](https://supabase.com/docs/guides/getting-started/migrating-to-new-api-keys)
- The live database accepted `sent` and `failed` for `job_applications.status` and `completed` and `failed` for `agent_runs.status`. The application timestamp column is `sent_at`. Constraint probes were rejected atomically and left no rows.

## Pipeline

| Step | Behavior |
| --- | --- |
| Fetch active profiles | Read the service-only dispatch view for the current schedule. The view skips profiles without connected Gmail and ends the run when nobody has ready work. |
| Apply the UTC quota | Use an exact Supabase count of previously sent applications within the current UTC day. Compute `max(0, daily_email_limit - sent_today)` and skip candidates for users at zero quota. |
| Fetch candidates | Select one approved row per profile per run, within the user's remaining quota, with a recipient email, a message and no existing reservation. Ordinary applications are ordered by match score. Campaign results come from a separate view with campaign pacing and pause checks. |
| Prepare the message | Use the leading `Objet :` or `Subject:` line when present. Otherwise use `Application for <job title> - <company>`. Download the candidate's own PDF from private Storage and attach binary field `cv` to Gmail. When no path is saved, send without an attachment. If a saved PDF is unavailable or the path is outside the candidate's own folder, keep the application approved for retry and record the error. |
| Reserve and send | Process one row at a time. A conditional update reserves the approved row in `sent_at`. Recheck the user's quota including outstanding reservations, release the reservation if the quota is full, then send through Gmail. Wait a randomly selected 45–120 seconds before advancing the loop. |
| Finalize | After Gmail accepts a message, update the reserved row to `sent` with the send-attempt timestamp and save the Gmail thread and message IDs. Until the [Phase 2 migration](../database/20261204_phase2_outreach.sql) is applied, the sender saves the thread ID and status through a compatibility update. A failed attempt becomes `failed` so later runs skip that row. Definitive pre-send validation failures clear the reservation. If n8n reports that it cannot sign without a Gmail OAuth access token, clear the reservation, keep the row approved and record the credential error in the run summary. A provider error retains the quota reservation for that UTC day because delivery may be uncertain. |
| Audit | Insert one `agent_runs` row per active user with `jobs_scraped = 0`, the count of Gmail-accepted messages, timestamps and `completed` or `failed`. Per-application failures are recorded in the run summary. Quota, read or persistence errors mark that user's run failed. The insert uses `Prefer: return=representation`. |

If Gmail accepts a message and the final database update fails, the application reservation remains in place. Check the sender mailbox before clearing a reservation on an approved row.

**05_Auto_Follow_Up** uses these Gmail IDs to look up the original message and verify the recipient. Its Gmail credential must use the same mailbox and include permission to read threads.

## Email signature

Apply the [email signature migration](../database/20261204_email_signature.sql) to enable the photo, job title, WhatsApp and Instagram fields. It creates a public `profile-avatars` bucket with owner-only upload and replacement. The dashboard's **Profile Settings** form saves the photo URL and professional links. The CV bucket remains private.

**Prepare Email** escapes and formats the draft as HTML, then appends the same table signature used by **Email Signature Preview**. **Send Application Email** sends that HTML and keeps the existing PDF attachment mapping. The signature includes only configured links and uses [hosted PNG social icons](https://github.com/dmhendricks/signature-social-icons). When optional signature columns are unavailable, the sender still uses the existing name, email and professional links.

## Retesting Gmail authorization

Connect or reauthorize Gmail in the dashboard under **Profile & CV**. In **Job Matches**, open a test listing, enter a recipient you control and a non-empty draft, then click **Approve**. The two-minute schedule picks up the application automatically when the account is active and within quota.

## Validation

n8n-mcp validated the saved workflow with zero errors and zero warnings. Read-only Supabase requests confirmed the quota and eligibility filter syntax. Synthetic checks covered UTC quotas, reservation conflicts and release, subject parsing, optional attachments, all outcome statuses and per-user audit counts. No live email was sent.
