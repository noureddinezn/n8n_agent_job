# Supabase PostgreSQL schema

This reference covers all 11 application tables and three views in the `public` schema of `job-agent-staging`, inspected on 2026-12-14 and reconciled against [the SQL patches](../database/) and [database tests](../supabase/tests/). Supabase-managed `auth` and `storage` are documented at the application boundary. The PostgreSQL container used by n8n has its own database and is outside this schema.

## Entity relationships

~~~mermaid
erDiagram
  AUTH_USERS ||--o| PROFILES : "id, cascade"
  AUTH_USERS ||--o{ USER_EMAIL_ACCOUNTS : "user_id, cascade"
  PROFILES ||--o{ AGENT_RUNS : "user_id, cascade"
  PROFILES ||--o{ JOB_APPLICATIONS : "user_id, cascade"
  PROFILES ||--o{ OUTREACH_CAMPAIGNS : "user_id, cascade"
  PROFILES ||--o{ OUTREACH_DISCOVERY_USAGE : "user_id, cascade"
  PROFILES ||--o| OUTREACH_SENDER_PACING : "user_id, cascade"
  COMPANIES o|--o{ JOB_APPLICATIONS : "company_id, set null"
  OUTREACH_CAMPAIGNS o|--o{ JOB_APPLICATIONS : "user_id plus outreach_campaign_id, cascade"
  ADMIN_LLM_USAGE_DAILY
  LLM_PROVIDER_PACING
  OUTREACH_PLATFORM_SETTINGS
~~~

The composite campaign FK rejects assignments across profiles. `auth.users` owns authentication identities. A new identity is projected into `profiles` by the signup trigger. Supabase Storage objects use policy-enforced UUID paths. They do not cascade with an Auth database delete.

## Tables and views

All types, nullability, default expressions, checks and indexes below use the catalog representation. “—” denotes an absent default or expression. Column order is physical for tables and projection order for views. Nullability shown for views is the catalog flag, which does not propagate source column `NOT NULL` constraints.

### `admin_llm_usage_daily`

Daily aggregate telemetry by provider.

RLS enabled. Forced RLS disabled.

| Column | PostgreSQL type | Required | Default |
| --- | --- | --- | --- |
| `day` | `date` | Yes | — |
| `provider` | `text` | Yes | — |
| `attempts` | `bigint` | Yes | — |
| `failures` | `bigint` | Yes | — |
| `rate_limits` | `bigint` | Yes | — |
| `metered_attempts` | `bigint` | Yes | — |
| `tokens` | `bigint` | Yes | — |

**Constraints**

- `admin_llm_usage_daily_provider_check` — `CHECK ((provider = ANY (ARRAY['gemini'::text, 'openrouter'::text, 'nvidia'::text, 'openai'::text])))`
- `admin_llm_usage_daily_pkey` — `PRIMARY KEY (day, provider)`

**Indexes**

- `CREATE UNIQUE INDEX admin_llm_usage_daily_pkey ON public.admin_llm_usage_daily USING btree (day, provider)`

No row policies are defined for this relation.

| Role | Table-level CRUD grants and explicit column SELECT |
| --- | --- |
| `anon` | — |
| `authenticated` | — |
| `service_role` | — |

### `agent_runs`

Per-profile matching and dispatch summaries.

RLS enabled. Forced RLS disabled.

| Column | PostgreSQL type | Required | Default |
| --- | --- | --- | --- |
| `id` | `uuid` | Yes | `gen_random_uuid()` |
| `user_id` | `uuid` | Yes | — |
| `jobs_scraped` | `integer` | Yes | `0` |
| `emails_sent` | `integer` | Yes | `0` |
| `status` | `text` | Yes | `'running'::text` |
| `error_message` | `text` | No | — |
| `started_at` | `timestamp with time zone` | Yes | `now()` |
| `finished_at` | `timestamp with time zone` | No | — |

**Constraints**

- `agent_runs_status_check` — `CHECK ((status = ANY (ARRAY['running'::text, 'completed'::text, 'failed'::text])))`
- `agent_runs_user_id_fkey` — `FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE`
- `agent_runs_pkey` — `PRIMARY KEY (id)`

**Indexes**

- `CREATE UNIQUE INDEX agent_runs_pkey ON public.agent_runs USING btree (id)`

| Policy | Mode | Command | Roles | USING | WITH CHECK |
| --- | --- | --- | --- | --- | --- |
| `Users can view own agent runs` | permissive | SELECT | `public` | `(auth.uid() = user_id)` | — |

| Role | Table-level CRUD grants and explicit column SELECT |
| --- | --- |
| `anon` | SELECT, INSERT, UPDATE, DELETE |
| `authenticated` | SELECT, INSERT, UPDATE, DELETE |
| `service_role` | SELECT, INSERT, UPDATE, DELETE |

### `companies`

Shared reusable company/contact cache.

RLS enabled. Forced RLS disabled.

| Column | PostgreSQL type | Required | Default |
| --- | --- | --- | --- |
| `id` | `uuid` | Yes | `gen_random_uuid()` |
| `name` | `text` | Yes | — |
| `email` | `text` | Yes | — |
| `website` | `text` | No | — |
| `industry` | `text` | No | — |
| `city` | `text` | No | — |
| `region` | `text` | No | `'Global'::text` |
| `location` | `text` | No | — |
| `source` | `text` | No | `'google_maps'::text` |
| `external_place_id` | `text` | No | — |
| `created_at` | `timestamp with time zone` | No | `now()` |
| `updated_at` | `timestamp with time zone` | No | `now()` |

**Constraints**

- `companies_pkey` — `PRIMARY KEY (id)`

**Indexes**

- `CREATE INDEX companies_city_idx ON public.companies USING btree (city)`
- `CREATE UNIQUE INDEX companies_email_unique ON public.companies USING btree (lower(TRIM(BOTH FROM email)))`
- `CREATE UNIQUE INDEX companies_pkey ON public.companies USING btree (id)`
- `CREATE INDEX companies_region_industry_idx ON public.companies USING btree (region, industry)`

| Policy | Mode | Command | Roles | USING | WITH CHECK |
| --- | --- | --- | --- | --- | --- |
| `companies_authenticated_read` | permissive | SELECT | `authenticated` | `true` | — |
| `companies_service_role_all` | permissive | ALL | `service_role` | `true` | `true` |

| Role | Table-level CRUD grants and explicit column SELECT |
| --- | --- |
| `anon` | SELECT |
| `authenticated` | SELECT |
| `service_role` | SELECT, INSERT, UPDATE, DELETE |

### `job_applications`

Job opportunities, drafts, outreach deliveries and follow-up state.

RLS enabled. Forced RLS disabled.

| Column | PostgreSQL type | Required | Default |
| --- | --- | --- | --- |
| `id` | `uuid` | Yes | `gen_random_uuid()` |
| `user_id` | `uuid` | Yes | — |
| `external_job_id` | `text` | Yes | — |
| `company_name` | `text` | Yes | — |
| `job_title` | `text` | Yes | — |
| `job_url` | `text` | No | — |
| `job_description` | `text` | No | — |
| `source` | `text` | Yes | — |
| `recruiter_email` | `text` | No | — |
| `match_score` | `integer` | No | — |
| `match_reasoning` | `text` | No | — |
| `email_subject` | `text` | No | — |
| `email_body` | `text` | No | — |
| `cover_letter_pdf_url` | `text` | No | — |
| `status` | `text` | Yes | `'pending_approval'::text` |
| `gmail_thread_id` | `text` | No | — |
| `sent_at` | `timestamp with time zone` | No | — |
| `followup_count` | `integer` | Yes | `0` |
| `last_followup_at` | `timestamp with time zone` | No | — |
| `replied_at` | `timestamp with time zone` | No | — |
| `created_at` | `timestamp with time zone` | Yes | `now()` |
| `updated_at` | `timestamp with time zone` | Yes | `now()` |
| `gmail_message_id` | `text` | No | — |
| `follow_up_claimed_at` | `timestamp with time zone` | No | — |
| `follow_up_count` | `integer` | Yes | `0` |
| `last_follow_up_at` | `timestamp with time zone` | No | — |
| `region` | `text` | No | — |
| `company_website` | `text` | No | — |
| `company_id` | `uuid` | No | — |
| `outreach_campaign_id` | `uuid` | No | — |

**Constraints**

- `job_applications_match_score_check` — `CHECK (((match_score >= 0) AND (match_score <= 100)))`
- `job_applications_source_check` — `CHECK (((source = ANY (ARRAY['linkedin'::text, 'indeed'::text, 'external'::text, 'remotive'::text, 'arbeitnow'::text, 'glassdoor'::text, 'jsearch'::text, 'adzuna'::text, 'wellfound'::text, 'manual'::text, 'other'::text])) OR (source = 'google_maps'::text) OR (source = ANY (ARRAY['google_maps'::text, 'csv_import'::text])) OR (source = ANY (ARRAY['greenhouse'::text, 'lever'::text, 'rekrute'::text, 'emploi_ma'::text, 'stagiaires_ma'::text, 'anapec'::text, 'linkedin'::text, 'indeed'::text])) OR (source = ANY (ARRAY['dreamjob'::text, 'wuzzuf'::text, 'keejob'::text, 'emploitic'::text, 'bayt'::text, 'gulftalent'::text, 'free_work'::text, 'hellowork'::text, 'wellfound'::text, 'careers24'::text, 'weworkremotely'::text])))) NOT VALID` (`NOT VALID`, enforced on new writes)
- `job_applications_status_check` — `CHECK ((status = ANY (ARRAY['skipped_low_score'::text, 'pending_approval'::text, 'approved'::text, 'sent'::text, 'replied'::text, 'failed'::text])))`
- `job_applications_company_id_fkey` — `FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE SET NULL`
- `job_applications_outreach_campaign_fkey` — `FOREIGN KEY (user_id, outreach_campaign_id) REFERENCES outreach_campaigns(user_id, id) ON DELETE CASCADE`
- `job_applications_user_id_fkey` — `FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE`
- `job_applications_pkey` — `PRIMARY KEY (id)`
- `unique_user_job` — `UNIQUE (user_id, external_job_id)`

**Indexes**

- `CREATE INDEX idx_job_apps_followup ON public.job_applications USING btree (status, sent_at, followup_count)`
- `CREATE INDEX idx_job_apps_user_status ON public.job_applications USING btree (user_id, status)`
- `CREATE UNIQUE INDEX job_applications_pkey ON public.job_applications USING btree (id)`
- `CREATE INDEX job_applications_ready_ordinary_idx ON public.job_applications USING btree (user_id, match_score DESC NULLS LAST, created_at, id) WHERE ((status = 'approved'::text) AND (sent_at IS NULL) AND (outreach_campaign_id IS NULL))`
- `CREATE INDEX job_applications_user_company_idx ON public.job_applications USING btree (user_id, company_id)`
- `CREATE UNIQUE INDEX job_applications_user_email_unique ON public.job_applications USING btree (user_id, lower(TRIM(BOTH FROM recruiter_email))) WHERE ((recruiter_email IS NOT NULL) AND (TRIM(BOTH FROM recruiter_email) <> ''::text))`
- `CREATE INDEX job_apps_outreach_campaign_idx ON public.job_applications USING btree (outreach_campaign_id, status, created_at, id) WHERE (outreach_campaign_id IS NOT NULL)`
- `CREATE UNIQUE INDEX unique_user_job ON public.job_applications USING btree (user_id, external_job_id)`

| Policy | Mode | Command | Roles | USING | WITH CHECK |
| --- | --- | --- | --- | --- | --- |
| `Users can review and update own unsent applications` | permissive | UPDATE | `authenticated` | `((auth.uid() = user_id) AND (status = ANY (ARRAY['pending_approval'::text, 'skipped_low_score'::text, 'approved'::text])))` | `((auth.uid() = user_id) AND (status = ANY (ARRAY['pending_approval'::text, 'skipped_low_score'::text, 'approved'::text])))` |
| `Users can view own job applications` | permissive | SELECT | `public` | `(auth.uid() = user_id)` | — |
| `job_applications_owner_all` | permissive | ALL | `authenticated` | `(auth.uid() = user_id)` | `(auth.uid() = user_id)` |

| Role | Table-level CRUD grants and explicit column SELECT |
| --- | --- |
| `anon` | SELECT, INSERT, UPDATE, DELETE |
| `authenticated` | SELECT, INSERT, UPDATE, DELETE |
| `service_role` | SELECT, INSERT, UPDATE, DELETE |

### `llm_provider_pacing`

Shared claims and provider cooldowns.

RLS enabled. Forced RLS disabled.

| Column | PostgreSQL type | Required | Default |
| --- | --- | --- | --- |
| `provider` | `text` | Yes | — |
| `next_request_at` | `timestamp with time zone` | Yes | `'-infinity'::timestamp with time zone` |
| `blocked_until` | `timestamp with time zone` | Yes | `'-infinity'::timestamp with time zone` |

**Constraints**

- `llm_provider_pacing_provider_check` — `CHECK ((provider = ANY (ARRAY['gemini'::text, 'openrouter'::text, 'nvidia'::text, 'openai'::text])))`
- `llm_provider_pacing_pkey` — `PRIMARY KEY (provider)`

**Indexes**

- `CREATE UNIQUE INDEX llm_provider_pacing_pkey ON public.llm_provider_pacing USING btree (provider)`

No row policies are defined for this relation.

| Role | Table-level CRUD grants and explicit column SELECT |
| --- | --- |
| `anon` | — |
| `authenticated` | — |
| `service_role` | SELECT, INSERT, UPDATE |

### `outreach_campaigns`

User-owned outbound campaign headers and pause state.

RLS enabled. Forced RLS disabled.

| Column | PostgreSQL type | Required | Default |
| --- | --- | --- | --- |
| `id` | `uuid` | Yes | `gen_random_uuid()` |
| `user_id` | `uuid` | Yes | — |
| `name` | `text` | Yes | — |
| `status` | `text` | Yes | `'running'::text` |
| `interval_minutes` | `integer` | Yes | — |
| `created_at` | `timestamp with time zone` | Yes | `now()` |

**Constraints**

- `outreach_campaigns_interval_minutes_check` — `CHECK (((interval_minutes >= 2) AND (interval_minutes <= 120)))`
- `outreach_campaigns_status_check` — `CHECK ((status = ANY (ARRAY['running'::text, 'paused'::text])))`
- `outreach_campaigns_user_id_fkey` — `FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE`
- `outreach_campaigns_pkey` — `PRIMARY KEY (id)`
- `outreach_campaigns_user_id_id_key` — `UNIQUE (user_id, id)`

**Indexes**

- `CREATE UNIQUE INDEX outreach_campaigns_pkey ON public.outreach_campaigns USING btree (id)`
- `CREATE UNIQUE INDEX outreach_campaigns_user_id_id_key ON public.outreach_campaigns USING btree (user_id, id)`

| Policy | Mode | Command | Roles | USING | WITH CHECK |
| --- | --- | --- | --- | --- | --- |
| `outreach_campaigns_own` | permissive | SELECT | `authenticated` | `(user_id = auth.uid())` | — |

| Role | Table-level CRUD grants and explicit column SELECT |
| --- | --- |
| `anon` | — |
| `authenticated` | SELECT |
| `service_role` | SELECT, INSERT, UPDATE, DELETE |

### `outreach_discovery_usage`

Per-profile daily contact discovery consumption.

RLS enabled. Forced RLS disabled.

| Column | PostgreSQL type | Required | Default |
| --- | --- | --- | --- |
| `user_id` | `uuid` | Yes | — |
| `usage_day` | `date` | Yes | — |
| `searches` | `integer` | Yes | — |

**Constraints**

- `outreach_discovery_usage_searches_check` — `CHECK (((searches >= 1) AND (searches <= 50)))`
- `outreach_discovery_usage_user_id_fkey` — `FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE`
- `outreach_discovery_usage_pkey` — `PRIMARY KEY (user_id, usage_day)`

**Indexes**

- `CREATE UNIQUE INDEX outreach_discovery_usage_pkey ON public.outreach_discovery_usage USING btree (user_id, usage_day)`

No row policies are defined for this relation.

| Role | Table-level CRUD grants and explicit column SELECT |
| --- | --- |
| `anon` | — |
| `authenticated` | — |
| `service_role` | SELECT, INSERT, UPDATE, DELETE |

### `outreach_dispatch_jobs`

Campaign applications eligible at the view’s selection boundary.

View options `security_invoker=true`.

| Column | PostgreSQL type | Required | Default |
| --- | --- | --- | --- |
| `id` | `uuid` | No | — |
| `user_id` | `uuid` | No | — |
| `external_job_id` | `text` | No | — |
| `company_name` | `text` | No | — |
| `job_title` | `text` | No | — |
| `job_url` | `text` | No | — |
| `job_description` | `text` | No | — |
| `source` | `text` | No | — |
| `recruiter_email` | `text` | No | — |
| `match_score` | `integer` | No | — |
| `match_reasoning` | `text` | No | — |
| `email_subject` | `text` | No | — |
| `email_body` | `text` | No | — |
| `cover_letter_pdf_url` | `text` | No | — |
| `status` | `text` | No | — |
| `gmail_thread_id` | `text` | No | — |
| `sent_at` | `timestamp with time zone` | No | — |
| `followup_count` | `integer` | No | — |
| `last_followup_at` | `timestamp with time zone` | No | — |
| `replied_at` | `timestamp with time zone` | No | — |
| `created_at` | `timestamp with time zone` | No | — |
| `updated_at` | `timestamp with time zone` | No | — |
| `gmail_message_id` | `text` | No | — |
| `follow_up_claimed_at` | `timestamp with time zone` | No | — |
| `follow_up_count` | `integer` | No | — |
| `last_follow_up_at` | `timestamp with time zone` | No | — |
| `region` | `text` | No | — |
| `company_website` | `text` | No | — |
| `company_id` | `uuid` | No | — |
| `outreach_campaign_id` | `uuid` | No | — |

**View definition**

~~~sql
SELECT DISTINCT ON (j.user_id) j.id,
    j.user_id,
    j.external_job_id,
    j.company_name,
    j.job_title,
    j.job_url,
    j.job_description,
    j.source,
    j.recruiter_email,
    j.match_score,
    j.match_reasoning,
    j.email_subject,
    j.email_body,
    j.cover_letter_pdf_url,
    j.status,
    j.gmail_thread_id,
    j.sent_at,
    j.followup_count,
    j.last_followup_at,
    j.replied_at,
    j.created_at,
    j.updated_at,
    j.gmail_message_id,
    j.follow_up_claimed_at,
    j.follow_up_count,
    j.last_follow_up_at,
    j.region,
    j.company_website,
    j.company_id,
    j.outreach_campaign_id
   FROM job_applications j
     JOIN outreach_campaigns c ON c.id = j.outreach_campaign_id AND c.user_id = j.user_id
     JOIN profiles p ON p.id = j.user_id AND p.is_active AND p.account_status = 'active'::text
     CROSS JOIN outreach_platform_settings s
     LEFT JOIN outreach_sender_pacing t ON t.user_id = j.user_id
  WHERE NOT s.paused AND c.status = 'running'::text AND j.status = 'approved'::text AND j.sent_at IS NULL AND COALESCE(t.next_send_at, '-infinity'::timestamp with time zone) <= now() AND (EXISTS ( SELECT 1
           FROM user_email_accounts a
          WHERE a.user_id = j.user_id AND a.provider = 'gmail'::text AND a.status = 'connected'::text))
  ORDER BY j.user_id, j.created_at, j.id;
~~~

| Role | Table-level CRUD grants and explicit column SELECT |
| --- | --- |
| `anon` | — |
| `authenticated` | — |
| `service_role` | SELECT, INSERT, UPDATE, DELETE |

### `outreach_dispatch_profiles`

Profiles eligible for campaign dispatch.

View options `security_invoker=true`.

| Column | PostgreSQL type | Required | Default |
| --- | --- | --- | --- |
| `id` | `uuid` | No | — |
| `full_name` | `text` | No | — |
| `email` | `text` | No | — |
| `phone` | `text` | No | — |
| `is_active` | `boolean` | No | — |
| `activated_at` | `timestamp with time zone` | No | — |
| `expires_at` | `timestamp with time zone` | No | — |
| `cv_file_url` | `text` | No | — |
| `cv_extracted_text` | `text` | No | — |
| `user_description` | `text` | No | — |
| `ai_search_queries` | `text[]` | No | — |
| `target_locations` | `text[]` | No | — |
| `top_skills` | `text[]` | No | — |
| `preferred_language` | `text` | No | — |
| `approval_mode` | `text` | No | — |
| `min_match_score` | `integer` | No | — |
| `daily_email_limit` | `integer` | No | — |
| `gmail_address` | `text` | No | — |
| `gmail_app_password_encrypted` | `text` | No | — |
| `telegram_chat_id` | `text` | No | — |
| `excel_file_url` | `text` | No | — |
| `excel_updated_at` | `timestamp with time zone` | No | — |
| `created_at` | `timestamp with time zone` | No | — |
| `updated_at` | `timestamp with time zone` | No | — |
| `github_url` | `text` | No | — |
| `linkedin_url` | `text` | No | — |
| `portfolio_url` | `text` | No | — |
| `auto_apply_enabled` | `boolean` | No | — |
| `auto_apply_min_score` | `integer` | No | — |
| `avatar_url` | `text` | No | — |
| `job_title` | `text` | No | — |
| `whatsapp_number` | `text` | No | — |
| `instagram_url` | `text` | No | — |
| `spontaneous_search_queries` | `text[]` | No | — |
| `follow_up_enabled` | `boolean` | No | — |
| `follow_up_delay_days` | `integer` | No | — |
| `max_follow_ups` | `integer` | No | — |
| `role` | `text` | No | — |
| `account_status` | `text` | No | — |
| `plan` | `text` | No | — |
| `auto_send` | `boolean` | No | — |
| `agent_activation_pending` | `boolean` | No | — |
| `campaign_dispatch` | `boolean` | No | — |

**View definition**

~~~sql
SELECT id,
    full_name,
    email,
    phone,
    is_active,
    activated_at,
    expires_at,
    cv_file_url,
    cv_extracted_text,
    user_description,
    ai_search_queries,
    target_locations,
    top_skills,
    preferred_language,
    approval_mode,
    min_match_score,
    daily_email_limit,
    gmail_address,
    gmail_app_password_encrypted,
    telegram_chat_id,
    excel_file_url,
    excel_updated_at,
    created_at,
    updated_at,
    github_url,
    linkedin_url,
    portfolio_url,
    auto_apply_enabled,
    auto_apply_min_score,
    avatar_url,
    job_title,
    whatsapp_number,
    instagram_url,
    spontaneous_search_queries,
    follow_up_enabled,
    follow_up_delay_days,
    max_follow_ups,
    role,
    account_status,
    plan,
    auto_send,
    agent_activation_pending,
    true AS campaign_dispatch
   FROM profiles p
  WHERE (EXISTS ( SELECT 1
           FROM outreach_dispatch_jobs j
          WHERE j.user_id = p.id));
~~~

| Role | Table-level CRUD grants and explicit column SELECT |
| --- | --- |
| `anon` | — |
| `authenticated` | — |
| `service_role` | SELECT, INSERT, UPDATE, DELETE |

### `outreach_platform_settings`

Global campaign dispatch and pacing configuration.

RLS enabled. Forced RLS disabled.

| Column | PostgreSQL type | Required | Default |
| --- | --- | --- | --- |
| `id` | `boolean` | Yes | `true` |
| `paused` | `boolean` | Yes | `false` |
| `minimum_interval_minutes` | `integer` | Yes | `2` |
| `daily_cap` | `integer` | Yes | `50` |

**Constraints**

- `outreach_platform_settings_daily_cap_check` — `CHECK (((daily_cap >= 1) AND (daily_cap <= 50)))`
- `outreach_platform_settings_id_check` — `CHECK (id)`
- `outreach_platform_settings_minimum_interval_minutes_check` — `CHECK (((minimum_interval_minutes >= 2) AND (minimum_interval_minutes <= 120)))`
- `outreach_platform_settings_pkey` — `PRIMARY KEY (id)`

**Indexes**

- `CREATE UNIQUE INDEX outreach_platform_settings_pkey ON public.outreach_platform_settings USING btree (id)`

No row policies are defined for this relation.

| Role | Table-level CRUD grants and explicit column SELECT |
| --- | --- |
| `anon` | — |
| `authenticated` | — |
| `service_role` | SELECT, INSERT, UPDATE, DELETE |

### `outreach_sender_pacing`

Next send eligibility for a profile.

RLS enabled. Forced RLS disabled.

| Column | PostgreSQL type | Required | Default |
| --- | --- | --- | --- |
| `user_id` | `uuid` | Yes | — |
| `next_send_at` | `timestamp with time zone` | Yes | — |

**Constraints**

- `outreach_sender_pacing_user_id_fkey` — `FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE`
- `outreach_sender_pacing_pkey` — `PRIMARY KEY (user_id)`

**Indexes**

- `CREATE UNIQUE INDEX outreach_sender_pacing_pkey ON public.outreach_sender_pacing USING btree (user_id)`

No row policies are defined for this relation.

| Role | Table-level CRUD grants and explicit column SELECT |
| --- | --- |
| `anon` | — |
| `authenticated` | — |
| `service_role` | SELECT, INSERT, UPDATE, DELETE |

### `profiles`

Application identity, preferences, CV pointers, account state and quotas.

RLS enabled. Forced RLS disabled.

| Column | PostgreSQL type | Required | Default |
| --- | --- | --- | --- |
| `id` | `uuid` | Yes | — |
| `full_name` | `text` | Yes | — |
| `email` | `text` | Yes | — |
| `phone` | `text` | No | — |
| `is_active` | `boolean` | Yes | `false` |
| `activated_at` | `timestamp with time zone` | No | — |
| `expires_at` | `timestamp with time zone` | No | — |
| `cv_file_url` | `text` | No | — |
| `cv_extracted_text` | `text` | No | — |
| `user_description` | `text` | No | — |
| `ai_search_queries` | `text[]` | No | `'{}'::text[]` |
| `target_locations` | `text[]` | No | `'{}'::text[]` |
| `top_skills` | `text[]` | No | `'{}'::text[]` |
| `preferred_language` | `text` | Yes | `'French'::text` |
| `approval_mode` | `text` | Yes | `'manual'::text` |
| `min_match_score` | `integer` | Yes | `30` |
| `daily_email_limit` | `integer` | Yes | `50` |
| `gmail_address` | `text` | No | — |
| `gmail_app_password_encrypted` | `text` | No | — |
| `telegram_chat_id` | `text` | No | — |
| `excel_file_url` | `text` | No | — |
| `excel_updated_at` | `timestamp with time zone` | No | — |
| `created_at` | `timestamp with time zone` | Yes | `now()` |
| `updated_at` | `timestamp with time zone` | Yes | `now()` |
| `github_url` | `text` | No | — |
| `linkedin_url` | `text` | No | — |
| `portfolio_url` | `text` | No | — |
| `auto_apply_enabled` | `boolean` | Yes | `false` |
| `auto_apply_min_score` | `integer` | Yes | `75` |
| `avatar_url` | `text` | No | — |
| `job_title` | `text` | No | — |
| `whatsapp_number` | `text` | No | — |
| `instagram_url` | `text` | No | — |
| `spontaneous_search_queries` | `text[]` | Yes | `'{}'::text[]` |
| `follow_up_enabled` | `boolean` | Yes | `true` |
| `follow_up_delay_days` | `integer` | Yes | `4` |
| `max_follow_ups` | `integer` | Yes | `1` |
| `role` | `text` | Yes | `'user'::text` |
| `account_status` | `text` | Yes | `'pending_approval'::text` |
| `plan` | `text` | Yes | `'free'::text` |
| `auto_send` | `boolean` | Yes | `false` |
| `agent_activation_pending` | `boolean` | Yes | `false` |
| `admin_email_cap` | `integer` | Yes | `50` |
| `daily_search_limit` | `integer` | Yes | `50` |

**Constraints**

- `profiles_account_status_check` — `CHECK ((account_status = ANY (ARRAY['pending_approval'::text, 'active'::text, 'unpaid'::text, 'suspended'::text])))`
- `profiles_admin_email_cap_check` — `CHECK (((admin_email_cap >= 0) AND (admin_email_cap <= 50)))`
- `profiles_admin_role_check` — `CHECK (((role IS NOT NULL) AND (role = ANY (ARRAY['user'::text, 'admin'::text]))))`
- `profiles_approval_mode_check` — `CHECK ((approval_mode = ANY (ARRAY['auto'::text, 'manual'::text])))`
- `profiles_auto_apply_min_score_range_check` — `CHECK (((auto_apply_min_score >= 0) AND (auto_apply_min_score <= 100))) NOT VALID` (`NOT VALID`, enforced on new writes)
- `profiles_billing_plan_check` — `CHECK (((plan IS NOT NULL) AND (plan = ANY (ARRAY['free'::text, 'pro'::text, 'enterprise'::text]))))`
- `profiles_daily_email_limit_check` — `CHECK (((daily_email_limit >= 1) AND (daily_email_limit <= 50) AND ((daily_email_limit >= 0) AND (daily_email_limit <= 50)))) NOT VALID` (`NOT VALID`, enforced on new writes)
- `profiles_daily_search_limit_check` — `CHECK (((daily_search_limit >= 0) AND (daily_search_limit <= 50)))`
- `profiles_min_match_score_check` — `CHECK (((min_match_score >= 0) AND (min_match_score <= 100)))`
- `profiles_id_fkey` — `FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE`
- `profiles_pkey` — `PRIMARY KEY (id)`
- `profiles_email_key` — `UNIQUE (email)`

**Indexes**

- `CREATE INDEX idx_profiles_active_users ON public.profiles USING btree (is_active, expires_at)`
- `CREATE UNIQUE INDEX profiles_email_key ON public.profiles USING btree (email)`
- `CREATE UNIQUE INDEX profiles_pkey ON public.profiles USING btree (id)`

| Policy | Mode | Command | Roles | USING | WITH CHECK |
| --- | --- | --- | --- | --- | --- |
| `Users can update own safe settings` | permissive | UPDATE | `public` | `(auth.uid() = id)` | `((auth.uid() = id) AND (is_active = ( SELECT profiles_1.is_active FROM profiles profiles_1 WHERE (profiles_1.id = auth.uid()))) AND (NOT (expires_at IS DISTINCT FROM ( SELECT profiles_1.expires_at FROM profiles profiles_1 WHERE (profiles_1.id = auth.uid())))))` |
| `Users can view own profile` | permissive | SELECT | `public` | `(auth.uid() = id)` | — |
| `profiles_owner_all` | permissive | ALL | `authenticated` | `(auth.uid() = id)` | `(auth.uid() = id)` |

| Role | Table-level CRUD grants and explicit column SELECT |
| --- | --- |
| `anon` | SELECT, INSERT, UPDATE, DELETE |
| `authenticated` | SELECT, INSERT, UPDATE, DELETE |
| `service_role` | SELECT, INSERT, UPDATE, DELETE |

### `ready_application_profiles`

Profiles eligible for standalone application dispatch.

View options `security_invoker=true`.

| Column | PostgreSQL type | Required | Default |
| --- | --- | --- | --- |
| `id` | `uuid` | No | — |
| `full_name` | `text` | No | — |
| `email` | `text` | No | — |
| `phone` | `text` | No | — |
| `is_active` | `boolean` | No | — |
| `activated_at` | `timestamp with time zone` | No | — |
| `expires_at` | `timestamp with time zone` | No | — |
| `cv_file_url` | `text` | No | — |
| `cv_extracted_text` | `text` | No | — |
| `user_description` | `text` | No | — |
| `ai_search_queries` | `text[]` | No | — |
| `target_locations` | `text[]` | No | — |
| `top_skills` | `text[]` | No | — |
| `preferred_language` | `text` | No | — |
| `approval_mode` | `text` | No | — |
| `min_match_score` | `integer` | No | — |
| `daily_email_limit` | `integer` | No | — |
| `gmail_address` | `text` | No | — |
| `gmail_app_password_encrypted` | `text` | No | — |
| `telegram_chat_id` | `text` | No | — |
| `excel_file_url` | `text` | No | — |
| `excel_updated_at` | `timestamp with time zone` | No | — |
| `created_at` | `timestamp with time zone` | No | — |
| `updated_at` | `timestamp with time zone` | No | — |
| `github_url` | `text` | No | — |
| `linkedin_url` | `text` | No | — |
| `portfolio_url` | `text` | No | — |
| `auto_apply_enabled` | `boolean` | No | — |
| `auto_apply_min_score` | `integer` | No | — |
| `avatar_url` | `text` | No | — |
| `job_title` | `text` | No | — |
| `whatsapp_number` | `text` | No | — |
| `instagram_url` | `text` | No | — |
| `spontaneous_search_queries` | `text[]` | No | — |
| `follow_up_enabled` | `boolean` | No | — |
| `follow_up_delay_days` | `integer` | No | — |
| `max_follow_ups` | `integer` | No | — |
| `role` | `text` | No | — |
| `account_status` | `text` | No | — |
| `plan` | `text` | No | — |
| `auto_send` | `boolean` | No | — |
| `agent_activation_pending` | `boolean` | No | — |

**View definition**

~~~sql
SELECT id,
    full_name,
    email,
    phone,
    is_active,
    activated_at,
    expires_at,
    cv_file_url,
    cv_extracted_text,
    user_description,
    ai_search_queries,
    target_locations,
    top_skills,
    preferred_language,
    approval_mode,
    min_match_score,
    daily_email_limit,
    gmail_address,
    gmail_app_password_encrypted,
    telegram_chat_id,
    excel_file_url,
    excel_updated_at,
    created_at,
    updated_at,
    github_url,
    linkedin_url,
    portfolio_url,
    auto_apply_enabled,
    auto_apply_min_score,
    avatar_url,
    job_title,
    whatsapp_number,
    instagram_url,
    spontaneous_search_queries,
    follow_up_enabled,
    follow_up_delay_days,
    max_follow_ups,
    role,
    account_status,
    plan,
    auto_send,
    agent_activation_pending
   FROM profiles p
  WHERE is_active AND account_status = 'active'::text AND daily_email_limit > 0 AND (EXISTS ( SELECT 1
           FROM user_email_accounts a
          WHERE a.user_id = p.id AND a.provider = 'gmail'::text AND a.status = 'connected'::text)) AND (EXISTS ( SELECT 1
           FROM job_applications j
          WHERE j.user_id = p.id AND j.status = 'approved'::text AND j.sent_at IS NULL AND j.outreach_campaign_id IS NULL AND NULLIF(btrim(j.recruiter_email), ''::text) IS NOT NULL AND NULLIF(btrim(j.email_body), ''::text) IS NOT NULL));
~~~

| Role | Table-level CRUD grants and explicit column SELECT |
| --- | --- |
| `anon` | — |
| `authenticated` | — |
| `service_role` | SELECT, INSERT, UPDATE, DELETE |

### `user_email_accounts`

Connected mailbox metadata and encrypted OAuth credentials.

RLS enabled. Forced RLS disabled.

| Column | PostgreSQL type | Required | Default |
| --- | --- | --- | --- |
| `id` | `uuid` | Yes | `gen_random_uuid()` |
| `user_id` | `uuid` | Yes | — |
| `provider` | `text` | Yes | `'gmail'::text` |
| `email_address` | `text` | Yes | — |
| `status` | `text` | Yes | `'connected'::text` |
| `scopes` | `text[]` | Yes | `'{}'::text[]` |
| `access_token_enc` | `text` | Yes | — |
| `refresh_token_enc` | `text` | Yes | — |
| `token_expires_at` | `timestamp with time zone` | No | — |
| `key_version` | `integer` | Yes | `1` |
| `last_error` | `text` | No | — |
| `created_at` | `timestamp with time zone` | Yes | `now()` |
| `updated_at` | `timestamp with time zone` | Yes | `now()` |

**Constraints**

- `user_email_accounts_provider_check` — `CHECK ((provider = 'gmail'::text))`
- `user_email_accounts_status_check` — `CHECK ((status = ANY (ARRAY['connected'::text, 'expired'::text, 'revoked'::text, 'error'::text])))`
- `user_email_accounts_user_id_fkey` — `FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE`
- `user_email_accounts_pkey` — `PRIMARY KEY (id)`
- `user_email_accounts_user_provider_email_key` — `UNIQUE (user_id, provider, email_address)`

**Indexes**

- `CREATE UNIQUE INDEX user_email_accounts_pkey ON public.user_email_accounts USING btree (id)`
- `CREATE INDEX user_email_accounts_user_id_idx ON public.user_email_accounts USING btree (user_id)`
- `CREATE UNIQUE INDEX user_email_accounts_user_provider_email_key ON public.user_email_accounts USING btree (user_id, provider, email_address)`

| Policy | Mode | Command | Roles | USING | WITH CHECK |
| --- | --- | --- | --- | --- | --- |
| `user_email_accounts_owner_delete` | permissive | DELETE | `authenticated` | `(auth.uid() = user_id)` | — |
| `user_email_accounts_owner_select` | permissive | SELECT | `authenticated` | `(auth.uid() = user_id)` | — |
| `user_email_accounts_service_role_all` | permissive | ALL | `service_role` | `true` | `true` |

| Role | Table-level CRUD grants and explicit column SELECT |
| --- | --- |
| `anon` | — |
| `authenticated` | DELETE, SELECT columns `id`, `user_id`, `provider`, `email_address`, `status`, `scopes`, `token_expires_at`, `key_version`, `last_error`, `created_at`, `updated_at` |
| `service_role` | SELECT, INSERT, UPDATE, DELETE |

## Access and lifecycle

- SQL grants control operations and exposed columns. RLS further filters rows for roles subject to it. The `service_role` can bypass RLS where PostgreSQL grants the underlying access. Service-only security-definer RPCs can write tables through their owner privileges.
- Permissive policies combine with OR. The owner `ALL` policies on `profiles` and `job_applications` therefore coexist with the narrower policies. The profile-admin trigger and other write triggers remain part of the authorization boundary. Admin operations go through constrained RPCs and `admin-users` rather than a blanket cross-user RLS policy.

### Storage policies

| Bucket | Visibility | Max bytes | MIME types | Object path |
| --- | --- | --- | --- | --- |
| `candidate-cvs` | Private | 6291456 | `application/pdf` | `<user_uuid>/cv.pdf` |
| `profile-avatars` | Public reads | 2097152 | `image/jpeg`, `image/png` | `<user_uuid>/avatar` |

These policies apply to `storage.objects`. The restrictive policies constrain access in the corresponding bucket even when another permissive rule matches. Public avatar download is served by the public bucket endpoint.

| Policy | Mode | Command | Roles | USING | WITH CHECK |
| --- | --- | --- | --- | --- | --- |
| `phase1_cv_insert_own` | permissive | INSERT | `authenticated` | — | `((bucket_id = 'candidate-cvs'::text) AND (name = ((( SELECT auth.uid() AS uid))::text \|\| '/cv.pdf'::text)))` |
| `phase1_cv_owner_boundary` | restrictive | ALL | `public` | `((bucket_id <> 'candidate-cvs'::text) OR (name = ((( SELECT auth.uid() AS uid))::text \|\| '/cv.pdf'::text)))` | `((bucket_id <> 'candidate-cvs'::text) OR (name = ((( SELECT auth.uid() AS uid))::text \|\| '/cv.pdf'::text)))` |
| `phase1_cv_read_own` | permissive | SELECT | `authenticated` | `((bucket_id = 'candidate-cvs'::text) AND (name = ((( SELECT auth.uid() AS uid))::text \|\| '/cv.pdf'::text)))` | — |
| `phase1_cv_replace_own` | permissive | UPDATE | `authenticated` | `((bucket_id = 'candidate-cvs'::text) AND (name = ((( SELECT auth.uid() AS uid))::text \|\| '/cv.pdf'::text)))` | `((bucket_id = 'candidate-cvs'::text) AND (name = ((( SELECT auth.uid() AS uid))::text \|\| '/cv.pdf'::text)))` |
| `signature_avatar_insert_own` | permissive | INSERT | `authenticated` | — | `((bucket_id = 'profile-avatars'::text) AND (name = ((( SELECT auth.uid() AS uid))::text \|\| '/avatar'::text)))` |
| `signature_avatar_owner_boundary` | restrictive | ALL | `public` | `((bucket_id <> 'profile-avatars'::text) OR (name = ((( SELECT auth.uid() AS uid))::text \|\| '/avatar'::text)))` | `((bucket_id <> 'profile-avatars'::text) OR (name = ((( SELECT auth.uid() AS uid))::text \|\| '/avatar'::text)))` |
| `signature_avatar_read_own` | permissive | SELECT | `authenticated` | `((bucket_id = 'profile-avatars'::text) AND (name = ((( SELECT auth.uid() AS uid))::text \|\| '/avatar'::text)))` | — |
| `signature_avatar_replace_own` | permissive | UPDATE | `authenticated` | `((bucket_id = 'profile-avatars'::text) AND (name = ((( SELECT auth.uid() AS uid))::text \|\| '/avatar'::text)))` | `((bucket_id = 'profile-avatars'::text) AND (name = ((( SELECT auth.uid() AS uid))::text \|\| '/avatar'::text)))` |

### Triggers

| Relation | Name | Definition |
| --- | --- | --- |
| `auth.users` | `on_auth_user_created` | `CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION handle_new_user()` |
| `public.job_applications` | `trg_guard_outreach_reservation` | `CREATE TRIGGER trg_guard_outreach_reservation BEFORE INSERT OR UPDATE ON job_applications FOR EACH ROW EXECUTE FUNCTION guard_outreach_reservation()` |
| `public.job_applications` | `trg_job_apps_updated_at` | `CREATE TRIGGER trg_job_apps_updated_at BEFORE UPDATE ON job_applications FOR EACH ROW EXECUTE FUNCTION set_updated_at()` |
| `public.profiles` | `trg_enforce_admin_quotas` | `CREATE TRIGGER trg_enforce_admin_quotas BEFORE INSERT OR UPDATE ON profiles FOR EACH ROW EXECUTE FUNCTION enforce_admin_quotas()` |
| `public.profiles` | `trg_guard_profile_admin_fields` | `CREATE TRIGGER trg_guard_profile_admin_fields BEFORE INSERT OR DELETE OR UPDATE ON profiles FOR EACH ROW EXECUTE FUNCTION guard_profile_admin_fields()` |
| `public.profiles` | `trg_pause_suspended_campaigns` | `CREATE TRIGGER trg_pause_suspended_campaigns AFTER UPDATE OF account_status ON profiles FOR EACH ROW WHEN (new.account_status = 'suspended'::text AND old.account_status IS DISTINCT FROM new.account_status) EXECUTE FUNCTION pause_suspended_campaigns()` |
| `public.profiles` | `trg_profiles_updated_at` | `CREATE TRIGGER trg_profiles_updated_at BEFORE UPDATE ON profiles FOR EACH ROW EXECUTE FUNCTION set_updated_at()` |
| `public.user_email_accounts` | `trg_sync_agent_gmail_activation` | `CREATE TRIGGER trg_sync_agent_gmail_activation AFTER INSERT OR DELETE OR UPDATE OF status ON user_email_accounts FOR EACH ROW EXECUTE FUNCTION sync_agent_gmail_activation()` |
| `storage.objects` | `protect_objects_delete` | `CREATE TRIGGER protect_objects_delete BEFORE DELETE ON storage.objects FOR EACH STATEMENT EXECUTE FUNCTION storage.protect_delete()` |
| `storage.objects` | `update_objects_updated_at` | `CREATE TRIGGER update_objects_updated_at BEFORE UPDATE ON storage.objects FOR EACH ROW EXECUTE FUNCTION storage.update_updated_at_column()` |

### Functions and RPCs

Execute grants are effective privileges for the requested roles. `PUBLIC` means any database role. Trigger-returning and event-trigger-returning routines are database hooks, even when the function catalog grants `EXECUTE`. An exposed authenticated RPC can also enforce a role check or caller ownership in its body.

| Function and arguments | Returns | Execution mode | Execute grants | Purpose |
| --- | --- | --- | --- | --- |
| `admin_list_users(p_search text DEFAULT ''::text, p_status text DEFAULT NULL::text, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)` | `TABLE(id uuid, email text, full_name text, role text, account_status text, plan text, created_at timestamp with time zone, gmail_connected boolean, applications_count bigint)` | Invoker / `sql` | `service_role` | Lists users with filters, pagination and basic counts. |
| `admin_user_details(p_id uuid)` | `jsonb` | Definer / `sql` | `service_role` | Returns a bounded operational snapshot for one user. |
| `admin_user_stats(p_ids uuid[])` | `jsonb` | Definer / `sql` | `service_role` | Returns per-user email and campaign counts and quota settings for a batch of IDs. |
| `admin_workspace_metrics()` | `jsonb` | Definer / `plpgsql` | `authenticated` | Checks the active admin and rolls up dashboard metrics and activity. |
| `claim_llm_provider(p_provider text, p_interval_ms integer)` | `integer` | Invoker / `plpgsql` | `service_role` | Atomically reserves the next provider slot or returns wait seconds. |
| `claim_outreach_discovery(p_user_id uuid)` | `integer` | Invoker / `plpgsql` | `service_role` | Charges one discovery unit against the daily user allowance. |
| `cooldown_llm_provider(p_provider text, p_seconds integer)` | `void` | Invoker / `plpgsql` | `service_role` | Advances a shared provider cooldown. |
| `enforce_admin_quotas()` | `trigger` | Invoker / `plpgsql` | `PUBLIC`, `anon`, `authenticated`, `service_role` | Enforces administrative quota bounds on profile writes. |
| `guard_outreach_reservation()` | `trigger` | Invoker / `plpgsql` | `PUBLIC`, `anon`, `authenticated`, `service_role` | Validates campaign reservation and applies shared sender pacing. |
| `guard_profile_admin_fields()` | `trigger` | Invoker / `plpgsql` | `PUBLIC`, `anon`, `authenticated`, `service_role` | Protects administrative profile fields from ordinary user writes. |
| `handle_new_user()` | `trigger` | Definer / `plpgsql` | `PUBLIC`, `anon`, `authenticated`, `service_role` | Creates the application profile on Auth signup. |
| `import_companies(p_rows jsonb)` | `integer` | Invoker / `sql` | `service_role` | Normalizes and imports shared company rows. |
| `my_outreach_campaigns()` | `TABLE(id uuid, name text, status text, interval_minutes integer, created_at timestamp with time zone, queued bigint, sent bigint, failed bigint)` | Invoker / `sql` | `authenticated`, `service_role` | Returns the caller’s campaign counts and state. |
| `outreach_admin_dashboard(p_settings jsonb DEFAULT NULL::jsonb)` | `jsonb` | Definer / `plpgsql` | `authenticated`, `service_role` | Reads and optionally updates authenticated admin outreach settings. |
| `pause_suspended_campaigns()` | `trigger` | Invoker / `plpgsql` | `PUBLIC`, `anon`, `authenticated`, `service_role` | Pauses campaigns on account suspension. |
| `record_admin_llm_usage(p_attempts jsonb)` | `void` | Definer / `sql` | `service_role` | Increments daily provider usage counters. |
| `rls_auto_enable()` | `event_trigger` | Definer / `plpgsql` | `PUBLIC`, `anon`, `authenticated`, `service_role` | Event-trigger helper that enables RLS on eligible new tables. |
| `set_outreach_campaign_paused(p_id uuid, p_paused boolean)` | `boolean` | Definer / `sql` | `authenticated`, `service_role` | Changes pause state for the caller’s campaign. |
| `set_updated_at()` | `trigger` | Invoker / `plpgsql` | `PUBLIC`, `anon`, `authenticated`, `service_role` | Sets the row update timestamp. |
| `start_outreach_campaign(p_name text, p_subject text, p_message text, p_interval integer, p_rows jsonb, p_confirmed boolean)` | `jsonb` | Definer / `plpgsql` | `authenticated`, `service_role` | Creates the campaign and its deduplicated queued application rows. |
| `sync_agent_gmail_activation()` | `trigger` | Definer / `plpgsql` | `service_role` | Reconciles effective agent activation when mailbox state changes. |

## Updating the schema

The repository contains incremental patches. Some depend on core tables created before those patches and on earlier deployment ordering. Restore a verified baseline when provisioning a blank Supabase project, then apply the outstanding patches in dependency order. Compare policies, grants, view options and triggers to this reference after each release. See the [deployment runbook](03-DEPLOYMENT-AND-DEVOPS.md#4-provision-the-hosted-supabase-project) and [Supabase RLS documentation](https://supabase.com/docs/guides/database/postgres/row-level-security).
