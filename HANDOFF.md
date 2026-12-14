# ReachStack / JobAgent handoff

Snapshot as of 2026-12-14 in `Africa/Casablanca`. This records the last verified state. Confirm live status again before operating on the VPS, Supabase, or n8n.

## 1. Goal & Current State

ReachStack is a job-discovery and outreach SaaS. Each user has a separate CV, search preferences and dashboard. The agent discovers opportunities, scores them, drafts applications, and supports approved Gmail outreach and private campaigns. The intended beta is a public React app with an admin-controlled account lifecycle. Work is at **staging verification**. Public production readiness and capacity for 100–200 users remain unverified.

- The beta frontend responded HTTP 200 at [HTTPS health](https://www.reachstack.store/healthz). Apex routing was unverified. The beta uses Supabase `job-agent-staging`, project ref `ssfvemgucqsphyyzazpg`.
- **Only Workflow 01 was active in the last staging inspection.** Workflows 02–05 were inactive. Local workflow JSONs, GitHub release contents and live n8n configurations can differ.
- The latest completed task was the four technical guides. This handoff and those guides are documentation changes. No application or infrastructure changes were made in the documentation task.

## 2. Completed Work

- Documented all five workflow exports and their node execution, data contracts, credentials and failure paths. The workflow guide identifies differences between the repository and deployed staging.
- Captured the read-only staging schema catalog and documented 11 application tables, 3 views, 21 functions, triggers, policies, grants, and the Storage boundaries.
- Delivered a VPS/Compose/CI/Cloudflare/Supabase runbook and an admin specification covering user lifecycle, role checks, quotas, campaign pause and operational metrics.
- Verified the four guides’ local links, both env templates, workflow node names, schema coverage, three Mermaid diagrams, and Bash snippet syntax. These checks were for documentation. They do not establish a successful fresh restore or full user journey.
- Earlier tests reported account isolation and duplicate prevention on insert. The last reported live 200-profile AI trial returned **146 valid results out of 200**. A subsequent single local Gemini request succeeded. Neither result establishes sustained staging throughput.
- The checkout already contained substantial modified and untracked application, migration, workflow and deployment files. The technical guides and this handoff are present in the working tree.

## 3. Active Decisions & Constraints

- Keep tests in staging and use synthetic/test-owned accounts. The user’s latest test allowance was **no email**, including signup confirmation. Keep sender and follow-up inactive throughout no-send validation. Avoid costs, payment changes and card entry.
- Protect the unrelated **QrProfile** deployment on the shared VPS. Use JobAgent-specific files, containers and volumes. The public JobAgent hostname uses Cloudflare Tunnel. Keep n8n administration behind SSH forwarding.
- Use credentials only through their intended secret stores. The frontend gets the Supabase public key. Admin and internal worker credentials stay server-side. Keep API keys, OAuth secrets, SSH keys, tokens and passwords out of handoff text and logs.
- Search should support multiple industries through each user’s profile, with international coverage as sources permit. Initial discovery relevance of 30/100 was accepted. The **60 usable new contacts per user per day** target is a business goal and has not been achieved. The Workflow 02 limit of 60 selected jobs per profile per run is a different metric.
- Prefer feeds, authorized exports and official company career pages. The optional Python service uses Dreamjob RSS and requires authorized files for ReKrute and Indeed. Keep published email and form-only opportunities distinct during measurement.
- Keep the working tree intact. Review and stage only intended files. The documentation is in English. For casual chat, the user requested Darija in Latin script.

## 4. Open Issues / Blockers

| Item | Status and implication |
| --- | --- |
| Reproducible fresh deployment | The repo contains incremental Supabase SQL, which assumes a baseline. Restore a verified schema baseline and the app-specific Auth/Storage configuration first. The outer Nginx config and the CV verifier systemd unit and assets are host-managed. Verify backup availability before claiming clean-host recovery. |
| Staging onboarding to matching | A public health response and an active onboarding webhook were verified. A fresh two-account smoke test from CV upload through persisted Job Matches remains to be run or reconfirmed. Verify Workflow 02 URLs and credentials before a manual run. |
| Gmail OAuth | A prior `Connect Gmail` attempt failed at the Edge Function request. The user reported adding the Google client ID and secret. Successful callback, mailbox status and general external-user eligibility still need verification. Google OAuth Testing can restrict accounts to configured test users. |
| Load and AI reliability | Retest after verifying the live router’s primary/fallback and shared pacing configuration. Compare valid results, failures, `429`, completion time and token use against the earlier 146/200. |
| Follow-up and emergency pause | Workflow 05 uses a separate n8n Gmail mailbox credential and does not share Workflow 03’s daily quota. The admin global pause applies to private campaign dispatch. Keep 05 disabled for beta until mailbox ownership, quotas and consent are verified. |
| Contact volume and source coverage | Measure new, deduplicated, relevant and usable contacts by field and region. The current evidence does not establish 60 per user per day. |
| Admin operations | The repo provides restricted admin metrics and recent run categories. It does not include a durable admin-action audit log or a consolidated live log stream. |

## 5. Next Steps

1. Verify the Git branch and diff, the live Supabase project ref, n8n active flags and deployed versions. Use the architecture and deployment guides as the baseline.
2. Smoke-test two synthetic accounts in staging from PDF upload to Workflow 01 profile update, then run Workflow 02 manually after rebinding its URLs and credentials. Verify per-user visibility, populated run IDs, and duplicate prevention on rerun. Keep the send workflows off.
3. Test admin authentication, approval, suspension, quota changes and the campaign pause with disposable records. Verify Gmail connection and the callback using an approved beta test account without invoking Gmail send.
4. Verify the required provider keys exist in the secret store, validate primary and fallback responses, then run 20 → 100 → 200 staging users without email. Record per-user success, latency, token use, `429` and error causes before declaring capacity.
5. Benchmark source changes on a fixed, deduplicated sample across several occupations and target regions. Measure incremental opportunities and new published recruiting addresses per user, with form-only applications reported separately.
6. Verify fresh-restore artifacts and exercise backup recovery. Confirm OAuth readiness and acquire authorization for outbound verification before enabling schedules that deliver real messages.

## 6. Key References & Context

| Reference | Where to start |
| --- | --- |
| Workspace | `C:/Users/noureddine/job_agent_sass`. Windows/PowerShell locally, Ubuntu/ARM64 on the VPS. |
| Technical guides | [Architecture and workflows](docs/01-ARCHITECTURE-AND-WORKFLOWS.md) · [Database schema](docs/02-DATABASE-SCHEMA.md) · [Deployment and DevOps](docs/03-DEPLOYMENT-AND-DEVOPS.md) · [Admin dashboard](docs/04-ADMIN-DASHBOARD-SPEC.md) |
| Stack and release | React/Vite/Font Awesome, Nginx, hosted Supabase, n8n 3.4.3, Redis and n8n PostgreSQL. [Base Compose](compose.yaml) · [CI workflow](.github/workflows/ci.yml) · [VPS env template](docker/staging.env.example) · [Edge env template](.env.example) |
| Workflow exports | [01 onboarding](n8n-workflows/01_Onboarding_CV_Analyzer.json) · [02 matcher](n8n-workflows/02_Job_Scraper_And_Matcher.json) · [03 sender](n8n-workflows/03_Auto_Apply_Email_Sender.json) · [04 company discovery](n8n-workflows/04_Spontaneous_Company_Scraper.json) · [05 follow-up](n8n-workflows/05_Auto_Follow_Up.json). Use the primary exports. Rebind every target, including URLs in node expressions. |
| Backend | [Supabase functions](supabase/functions/) · [SQL patches](database/) · [Database tests](supabase/tests/) · [Google OAuth runbook](docs/GOOGLE_OAUTH_PRODUCTION.md) |
| Optional job sources | [Python readers](scrapers/README.md) · [Compose overlay](compose.scrapers.yaml). CI deploys the base stack. Hosted SQL, Edge Functions, n8n imports and the Python overlay are separate rollout steps. |
| Runtime endpoints | [Public beta](https://www.reachstack.store/) · [Frontend via SSH forwarding](http://127.0.0.1:8082) · [n8n editor via SSH forwarding](http://127.0.0.1:5679). Tunnel origin uses VPS `127.0.0.1:8443`. Releases are in `~/jobagent/releases/<commit>` and share `~/jobagent/.env`. |
