# 02_Job_Scraper_And_Matcher

[Open the workflow in local n8n](http://localhost:5678/workflow/sZa395osSWA75MBR)

The workflow has a Manual Trigger and a Schedule Trigger configured for every six hours in `Africa/Casablanca`.

## Schema and credentials

- The local `database/` directory contains no SQL files. The live PostgREST OpenAPI document confirmed the columns and defaults for `public.profiles`, `public.job_applications` and `public.agent_runs`.
- The workflow uses `profiles.id`, `is_active`, `ai_search_queries`, `cv_extracted_text`, `user_description`, `preferred_language`, `min_match_score` and `approval_mode`. The database default for `min_match_score` is 70. The workflow uses 60 when the fetched value is null.
- PostgREST exposes the status and approval fields as text. The defaults are `manual` for `profiles.approval_mode`, `pending_approval` for `job_applications.status`, and `running` for `agent_runs.status`. The workflow writes `completed` for finished runs. PostgreSQL rejected `success` under the `agent_runs_status_check` constraint.
- The **Job Matcher Supabase Service Key** credential uses the root `.env` value from `SUPABASE_SERVICE_ROLE_KEY` and is restricted to the configured Supabase host. The value is an `sb_secret_` key, which bypasses RLS when sent as `apikey`. The Data API expects a JWT as a bearer token. [Supabase API key migration guide](https://supabase.com/docs/guides/getting-started/migrating-to-new-api-keys)
- Gemini reuses the existing **Google Gemini(PaLM) Api account** credential. Credential values are stored in n8n.

## Pipeline

| Step | Implementation |
| --- | --- |
| Load active profiles | Page through `GET /rest/v1/profiles` using `is_active=eq.true` and `select=*`. An empty result ends the run. |
| Prepare queries | Use up to three distinct, non-blank queries per profile. Fetch shared search terms once per run and associate the results with every profile that uses the term. |
| Fetch Remotive jobs | Request up to five listings per term and space requests 32 seconds apart within a run. Retain the Remotive URL and store `source = 'remotive'`. Remotive recommends up to four requests daily, which per-query runs can exceed. Remotive also requires attribution and a link to the original listing. [Remotive API terms and limits](https://github.com/remotive-com/remote-jobs-api#disclaimer) |
| Normalize and deduplicate | Strip HTML, decode common entities, trim descriptions to 3,000 characters, and extract email addresses from listing text and mail links. Deduplicate URLs per user and fetch matching URLs from `public.job_applications` to skip existing records. |
| Score and draft | Send the CV text, description, preferred language and supplied GitHub, LinkedIn and portfolio URLs along with the relevant job fields. Request each link in the draft and append links Gemini omits. Use a syntactically valid recruiter email only when it appeared in the listing. |
| Save applications | Insert both qualifying and below-threshold rows with `Prefer: return=representation`. A deterministic ID derived from user and job URL lets Supabase ignore duplicate inserts from overlapping runs. The workflow maps the Remotive ID to `external_job_id`, `match_reason` to `match_reasoning`, and `cover_letter` to `email_body`. Decimal scores are rounded down to match the database's integer column. |
| Log runs | Insert one `agent_runs` row per active user with `jobs_scraped`, `emails_sent = 0`, `status = 'completed'` and timestamps. This includes active users with zero jobs. |

## Match statuses and counts

- `approved` applies when Full Autopilot is enabled, the score meets `auto_apply_min_score` and a validated recruiter address exists.
- Otherwise, `pending_approval` applies when the score meets `min_match_score` and `skipped_low_score` applies below it. The legacy `approval_mode` field no longer controls direct approval.
- Apply the [Phase 1 migration](../database/20261204_phase1_autopilot.sql) to expose the professional links and Autopilot controls. Autopilot defaults to off and its default threshold is 75.
- `jobs_scraped` counts unique, normalized listings per user, including URLs already saved.
- `jobs_matched` counts newly inserted rows marked `pending_approval` or `approved`. The workflow returns it alongside the logged run. Persisting this count requires a dedicated column or another schema change because `agent_runs` currently has no matched-count field.

## Validation

n8n-mcp validated the active workflow with zero errors and zero warnings after the status fix. A synthetic check confirmed that the run summary serializes the same fields and counts with `status = 'completed'`. The failed database insert has yet to be retried.
