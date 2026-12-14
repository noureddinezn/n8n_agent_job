# Deployment and operations

## 1. Infrastructure inventory

| Layer | Repository configuration and observed beta runtime |
| --- | --- |
| VPS | Oracle Cloud Ampere A1 in Frankfurt, Ubuntu 26.04.1 LTS on ARM64, 2 vCPU, 12 GB provisioned RAM (about 11 GiB visible), and about 48 GiB root filesystem. This VPS also hosts other applications. |
| Public site | `https://www.reachstack.store` returned HTTP 200 at `/healthz`. Apex routing was not verified. |
| Public ingress | Namecheap registration, Cloudflare DNS and Tunnel, host-networked `jobagent-cloudflared` and `jobagent-https`. The tunnel uses outbound connections. Its HTTPS origin is `127.0.0.1:8443` with SNI `www.reachstack.store`. |
| VPS HTTPS proxy | `/home/ubuntu/jobagent/https/default.conf` is mounted into the separate Nginx container. The proxy forwards to `127.0.0.1:8082`. `/api/onboarding` uses an Nginx `auth_request` subrequest to `127.0.0.1:20246/verify`. The verifier runs as `jobagent-cv-auth.service`. These host assets live outside Git and the Compose rollout. |
| Hosted backend | Supabase project `job-agent-staging`, ref `ssfvemgucqsphyyzazpg`, supplies Auth, Storage, PostgreSQL and Edge Functions for the beta. The bare repository workflow exports contain another project endpoint. |
| Release directory | `~/jobagent/releases/<commit>` with shared environment file `~/jobagent/.env`. CI builds each selected commit on the VPS. Compose’s fixed project name `jobagent-staging` keeps volumes stable across releases. |

### Compose service map

| Service | Image and listeners | State and settings |
| --- | --- | --- |
| `frontend` | Multistage Node 24 Alpine build, Nginx Alpine runtime, `127.0.0.1:8082 → 80` | Vite keys baked into bundle. `/healthz` is a static health response. SPA fallback covers `/dashboard` and `/privacy`. |
| `n8n` | `jobagent-n8n:3.4.3` from `n8nio/n8n`, `127.0.0.1:5679 → 5678` | Editor, webhook and scheduling. `n8n_data` mounts at `/home/node/.n8n`. |
| `worker` | Same n8n image, no host port | `worker --concurrency=2`, queue mode, external runner broker `worker:5679`, manual runs offloaded. |
| `runners` | `n8nio/runners:3.4.3`, no host port | Broker URI `http://worker:5679` and the shared runner auth token. |
| `postgres` | `postgres:17-alpine`, internal `5432` | DB and user `n8n`. `postgres_data` persists n8n state. |
| `redis` | `redis:7-alpine`, internal `6379` | Bull queue with append-only persistence in `redis_data`. |
| `job-scrapers` | Optional `compose.scrapers.yaml`, internal `8090` | Docker-only worker and scraper network plus scraper egress. Non-root, read-only container and feed mount. Requires bearer token. |

The n8n runtime uses `Africa/Casablanca` and prunes execution history after 168 hours. PostgreSQL and Redis health checks gate startup. The host proxy, tunnel and local CV verifier are separate from Compose. [Docker configuration](../compose.yaml) · [Optional source overlay](../compose.scrapers.yaml)

## 2. Prepare the VPS and GitHub environment

Provision an ARM64 Ubuntu VPS with Docker Engine, the Compose plugin and SSH. The existing deployment uses `ubuntu`. Verify its Docker access and loopback ports before starting the stack. Keep the existing shared `443` listener and proxy configuration intact.

~~~bash
docker version
docker compose version
uname -m
free -h
df -h /
sudo ss -lntp '( sport = :8082 or sport = :5679 or sport = :8443 or sport = :20246 )'
install -d -m 700 "$HOME/jobagent" "$HOME/jobagent/releases"
~~~

Create the `staging` environment in the GitHub repository with `VPS_HOST` and `VPS_USER` as variables, plus `VPS_SSH_KEY` and `VPS_KNOWN_HOSTS` as secrets. Use a dedicated key and pin the host public key after comparing its fingerprint to the VPS console. Add the deployment public key to the VPS account’s `authorized_keys`. Keep the private key only in the deploy secret and controlled local storage.

For a blank VPS, copy the template from the repository and fill its public Supabase settings and three independent secrets. Preserve the environment file across deploys. Do this once instead of overwriting an existing file.

~~~bash
# From the repository on the deployment workstation
scp docker/staging.env.example ubuntu@YOUR_VPS:jobagent/staging.env.example

# In the VPS SSH session
cd "$HOME/jobagent"
test ! -e .env && install -m 600 staging.env.example .env
openssl rand -hex 32
openssl rand -hex 32
openssl rand -hex 32
nano .env
~~~

Use the staging project’s publishable or legacy anon key for `VITE_SUPABASE_ANON_KEY`. npm/Vite embeds this value in browser code. Use the server’s secure clipboard/session for private values and avoid putting secret literals in shell history.

## 3. Build and release

[CI](../.github/workflows/ci.yml) runs the frontend build, Edge tests, and ARM64 Compose smoke test on pushes and pull requests against `main`. A manual dispatch on `main` runs the same checks before staging deployment. It archives the exact checked commit, extracts it under `~/jobagent/releases/<commit>`, and builds the base stack with the shared VPS env file. CI does not install hosted Supabase SQL, deploy Edge Functions, import workflows or apply the Python overlay.

~~~bash
# From a workstation with GitHub CLI access
gh workflow run ci.yml --ref main
gh run list --workflow ci.yml --limit 5

# On the VPS, for manual start or recovery of an already uploaded release
cd "$HOME/jobagent/releases/<commit>"
docker compose --env-file "$HOME/jobagent/.env" up -d --build --wait --wait-timeout 240
docker compose --env-file "$HOME/jobagent/.env" ps
~~~

Use these repository commands for local checks with Node 24, Deno 2.9.3 and Python available.

~~~bash
(cd frontend && npm ci && npm run build)
deno test --allow-env supabase/functions
python -B -m unittest scrapers.test_scrapers
~~~

## 4. Provision the hosted Supabase project

1. Create or select an isolated Supabase project. Verify the project ref before every remote write.
2. For a blank project, obtain a verified schema-only baseline and application-specific Auth/Storage DDL from a known-good environment. The tracked `database/` patches assume pre-existing baseline tables. `20261204_companies_pool_grants.sql` depends on `20261204_global_companies_pool.sql` even though it sorts first. There is no checked-in, blank-project bootstrap or migration ledger. Review the target’s applied baseline and apply only missing patches in dependency order. Use the [schema reference](02-DATABASE-SCHEMA.md) to verify the result.
3. Provision `candidate-cvs` and `profile-avatars` with their documented Storage API visibility, size and MIME settings. Restore the application’s Auth trigger and Storage policies. Test RLS as a normal user as well as an administrator. Never copy beta identities or tokens into an unrelated environment.
4. Set Auth Site URL and allowed redirect URLs for the app hostname. Set Edge secrets and deploy the functions from the repository. Function-level gateway settings are outside the checked-in configuration. Match the target’s reviewed settings, with the Google OAuth callback publicly reachable and protected by its signed state. Keep internal functions locked to their server-side credential checks.

~~~bash
# Local repository root, authenticated Supabase CLI
supabase login
supabase projects list
supabase secrets set --project-ref "$PROJECT_REF" --env-file "$EDGE_ENV_FILE"

# One reviewed SQL patch at a time, using a protected PostgreSQL connection string
psql "$TARGET_DB_URL" -v ON_ERROR_STOP=1 -f "$REVIEWED_SQL_FILE"

for fn in admin-users companies-import company-sources-fetch gmail-oauth-start \
  gmail-oauth-callback gmail-oauth-disconnect gmail-send job-sources-fetch \
  llm-generate outreach-discovery; do
  if [ "$fn" = gmail-oauth-callback ]; then
    supabase functions deploy "$fn" --project-ref "$PROJECT_REF" --no-verify-jwt || break
  else
    supabase functions deploy "$fn" --project-ref "$PROJECT_REF" || break
  fi
done
supabase functions list --project-ref "$PROJECT_REF"
~~~

Supply the project ref, an absolute path to a private Edge env file, and the reviewed SQL filename before use. For any other function whose API gateway policy differs from the CLI default, apply its reviewed policy explicitly and exercise unauthorized and authorized calls. Supabase Auth access tokens may use a newer signing-key configuration than the legacy gateway verifier expects. Confirm that browser functions’ in-handler session verification works for the actual signing-key setup. [Supabase CLI reference](https://supabase.com/docs/reference/cli/introduction)

### Gmail and OAuth

Configure a Google Web OAuth client for the appropriate beta or production project. The callback is `https://<project-ref>.supabase.co/functions/v1/gmail-oauth-callback` for the current Supabase-hosted pattern. Register the exact URI, including the path, in Google and use the same value for `GOOGLE_REDIRECT_URI`. Add beta addresses as Google test users while the external app is in Testing. For public Gmail access, complete the relevant Google branding and sensitive-scope review and validate an account outside the test list. Test Gmail connection separately from sending. [Repository OAuth runbook](GOOGLE_OAUTH_PRODUCTION.md)

## 5. Import and verify n8n

Open an SSH tunnel and keep the terminal open.

~~~bash
ssh -NT -L 8082:127.0.0.1:8082 -L 5679:127.0.0.1:5679 ubuntu@YOUR_VPS
~~~

1. Create the n8n owner at [the forwarded editor](http://127.0.0.1:5679/setup).
2. Import the five primary JSONs from `n8n-workflows/`. Ignore backup exports. Change hard-coded REST, Storage and function endpoints, including dynamic expression strings, to the target project. Preserve `onboarding` as the webhook path unless you set `N8N_ONBOARDING_PATH` to match.
3. Bind credentials to the actual nodes. `Onboarding Supabase Publishable Key` supplies the public `apikey` for the user-scoped profile patch. `Job Matcher Supabase Service Key` authorizes internal REST/Storage, while `Workflow 03 Supabase Gmail Sender` authorizes service-only Edge requests used by several workflows. `ReachStack Python Job Sources` supplies `Authorization: Bearer <JOB_SCRAPER_TOKEN>` if the overlay is installed. Workflow 04’s Apify header credential and Workflow 05’s Gmail OAuth credential are separate.
4. Publish 01. Test with an isolated user and PDF, then manually run 02 in staging and verify saved matches under that user. Leave 03 and 05 inactive for no-send verification. Leave 04 inactive until its source credentials and cost are reviewed. The staging snapshot had only 01 active.
5. Check that another test user cannot see the test CV, profile, job rows or Gmail account metadata. Check admin access and unauthorized denial separately. Treat outbound activation as its own release step.

For the optional Python readers, configure the feed directory on the VPS outside the release tree. UID 65534 needs read access to authorized input files. Set the n8n header credential, then apply both Compose files. Reapply the same overlay on later updates if needed because the base staging CI does not apply it.

~~~bash
cd "$HOME/jobagent/releases/<commit>"
docker compose --env-file "$HOME/jobagent/.env" \
  -f compose.yaml -f compose.scrapers.yaml up -d --build --wait --wait-timeout 240
~~~

## 6. Restore public HTTPS ingress

Namecheap delegates `reachstack.store` to the Cloudflare zone. The nameservers assigned in the existing setup were `melany.ns.cloudflare.com` and `tim.ns.cloudflare.com`. In Cloudflare, publish `www.reachstack.store` on the `jobagent` tunnel and point its service to `https://127.0.0.1:8443`. Set the origin server name to `www.reachstack.store` and keep TLS verification enabled. The DNS record must be a proxied `www` CNAME to `<TUNNEL_UUID>.cfargotunnel.com`. Replace any conflicting `www` A record in that zone. The apex can be configured separately once its HTTPS and redirect requirements are decided. [Cloudflare Tunnel origin TLS](https://developers.cloudflare.com/tunnel/troubleshooting/https-origins/)

The existing certificate was issued with a DNS-01 challenge and the following Certbot paths. Place each current challenge value in the authoritative Cloudflare zone at `_acme-challenge.www` and check the TXT response before proceeding.

~~~bash
sudo certbot certonly --manual --preferred-challenges dns \
  --config-dir "$HOME/jobagent/letsencrypt/config" \
  --work-dir "$HOME/jobagent/letsencrypt/work" \
  --logs-dir "$HOME/jobagent/letsencrypt/logs" \
  -d www.reachstack.store

dig +short NS reachstack.store
dig +short TXT _acme-challenge.www.reachstack.store
~~~

On a new VPS, restore the approved JobAgent-only proxy config and CV verifier assets and service definition from the host backup. The repository supplies the inner frontend Nginx template, while the public proxy and verifier are host-managed. Start the verifier and proxy before enabling the Cloudflare route. The certificate directories `archive/www.reachstack.store` and `live/www.reachstack.store` are mounted under matching paths inside `/etc/jobagent-tls`. Preserve both directories because the live entries contain relative symlinks. Match the observed inner origin `127.0.0.1:8082`, verifier `127.0.0.1:20246/verify`, body cap `8m` and outer onboarding proxy timeout of 125 seconds. Validate the per-user proxy limiter and JWT rejection before opening the site.

~~~bash
sudo systemctl daemon-reload
sudo systemctl enable --now jobagent-cv-auth.service
sudo systemctl status jobagent-cv-auth.service --no-pager

# On a fresh VPS, after restoring the configuration and TLS files.
jobagent="$HOME/jobagent"
tls="$jobagent/letsencrypt/config"
docker run -d --name jobagent-https --restart unless-stopped --network host \
  --mount "type=bind,source=$jobagent/https/default.conf,target=/etc/nginx/conf.d/default.conf,readonly" \
  --mount "type=bind,source=$tls/archive/www.reachstack.store,target=/etc/jobagent-tls/archive/www.reachstack.store,readonly" \
  --mount "type=bind,source=$tls/live/www.reachstack.store,target=/etc/jobagent-tls/live/www.reachstack.store,readonly" \
  nginx:alpine

docker exec jobagent-https nginx -t
curl --fail --silent --show-error \
  --resolve www.reachstack.store:8443:127.0.0.1 \
  https://www.reachstack.store:8443/healthz
~~~

For a new connector, prepare `$HOME/jobagent/.cloudflared.env` with mode `0600` and the Cloudflare-managed `TUNNEL_TOKEN`, then start the host-networked connector when the container name is free. Host networking lets the connector reach the HTTPS origin on loopback. [Cloudflare connector token settings](https://developers.cloudflare.com/tunnel/reference/run-parameters/)

~~~bash
docker run -d --name jobagent-cloudflared --restart unless-stopped --network host \
  --env-file "$HOME/jobagent/.cloudflared.env" \
  cloudflare/cloudflared:latest tunnel --no-autoupdate run
docker logs --tail=50 jobagent-cloudflared
~~~

The existing `8443` listener binds all IPv4 interfaces. Scope the VPS/OCI ingress rules so the origin is not publicly exposed and check the port from outside the VPS. The tunnel does not require public inbound `8443` or public editor access. Test `https://www.reachstack.store/healthz` externally. Renew the manual certificate before expiry and reload only the JobAgent proxy after validating the config.

~~~bash
docker exec jobagent-https nginx -t
docker exec jobagent-https nginx -s reload
~~~

**Recovery dependency.** The exact host provisioning scripts, unit and outer Nginx config, and canonical Supabase baseline are absent from Git. Recovery from an empty VPS/project requires the separate VPS and database backups. The repo can independently recreate the loopback Compose stack.

## 7. Environment reference

Place runtime secrets in their intended store. Keep n8n credentials and the Cloudflare Tunnel token in their respective secret stores. Do not upload either environment file to Git.

### VPS Compose template

| Variable | Requirement, default and use |
| --- | --- |
| `VITE_SUPABASE_URL` | Required HTTPS project URL embedded at build time. |
| `VITE_SUPABASE_ANON_KEY` | Required browser-safe publishable or legacy anon key embedded at build time. |
| `N8N_DB_PASSWORD` | Required n8n PostgreSQL password shared by Postgres, n8n and worker. Keep stable with the database volume or rotate in a coordinated change. |
| `N8N_ENCRYPTION_KEY` | Required static n8n credential encryption key. Generate independently and retain with backups. |
| `N8N_RUNNERS_AUTH_TOKEN` | Required shared auth token for worker and runners. |
| `N8N_VERSION` | Default `3.4.3`. Upgrade the n8n image and external runners together. |
| `N8N_ONBOARDING_PATH` | Default `onboarding`. Must match the published webhook. |
| `JOBAGENT_FRONTEND_PORT` | Loopback host port, default `8082`. Coordinate with the outer proxy and health checks. |
| `JOBAGENT_N8N_PORT` | Loopback editor host port, default `5679`. |
| `N8N_EDITOR_BASE_URL` | Default `http://127.0.0.1:5679`. |
| `N8N_WEBHOOK_URL` | Passed through by the current Compose file, default `http://127.0.0.1:5679/`. n8n documents `WEBHOOK_URL` for overriding advertised URLs. The app’s internal proxy route works independently of URL advertisement. [n8n reverse proxy setup](https://docs.n8n.io/hosting/configuration/configuration-examples/webhook-url/) |
| `N8N_SECURE_COOKIE` | Default `false` for the HTTP loopback editor used through SSH. |

### Root template and Edge runtime

| Variable | Requirement, default and use |
| --- | --- |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Required for the Gmail web OAuth integration. |
| `GOOGLE_REDIRECT_URI` | Required exact callback registered in Google. |
| `GMAIL_TOKEN_ENCRYPTION_KEY` | Required AES-GCM key encoding 32 bytes. `openssl rand -hex 32` generates a valid input. Preserve it with token data or coordinate reauthorization. |
| `GMAIL_OAUTH_STATE_SECRET` | Required independent signing secret for OAuth state. |
| `FRONTEND_URL` | Canonical HTTPS app origin. Drives OAuth return URLs and origin checks in Edge Functions. |
| `VITE_SUPPORT_EMAIL` | Optional public contact for the React site. The base Compose does not pass it as a build argument. Wire it into a reviewed build configuration if needed. |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Provider key and model. Root template model `gemini-2.5-flash`. |
| `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` | Provider key and model. Root template model `google/gemini-2.0-flash-001`. |
| `NVIDIA_API_KEY`, `NVIDIA_MODEL` | Provider key and model. Root template model `meta/llama-3.1-70b-instruct`. |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | Provider key and model. Default `gpt-4o-mini`. Configure at least one working provider. |
| `LLM_PROVIDER_TIMEOUT_MS` | Default `55000` per-provider timeout, subject to the overall request deadline. |
| `LLM_SHARED_LIMITS_ENABLED` | Default `false`. Set `true` with the pacing RPC migration deployed to share reservation/cooldown state. |
| `LLM_PRIMARY_PROVIDER` | Optional preferred provider. Use `gemini`, `openrouter`, `nvidia` or `openai`. |
| `GEMINI_REQUESTS_PER_MINUTE` | Default `12` when shared limits are enabled. `0` disables the configured interval. |
| `ADZUNA_APP_ID`, `ADZUNA_APP_KEY` | Optional pair for the Adzuna job source. |
| `SERPER_API_KEY` | Enables Serper job search and Maps/company discovery. |
| `ADMIN_EMAILS` | Optional comma-separated verified email allowlist for first-admin bootstrap. |

Hosted Edge instances also use platform-provided `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`. `JOB_SOURCES_INTERNAL_TOKEN` optionally authorizes `job-sources-fetch`. The shared LLM limiter accepts `OPENROUTER_REQUESTS_PER_MINUTE`, `NVIDIA_REQUESTS_PER_MINUTE` and `OPENAI_REQUESTS_PER_MINUTE` in addition to the Gemini limit, each defaulting to `0`. `VITE_N8N_ONBOARDING_WEBHOOK` defaults to `/api/onboarding` in the frontend Docker build. Optional scraper settings are `JOB_SCRAPER_TOKEN` (required when enabled), `JOB_SCRAPER_FEEDS_DIR` (default `./scrapers/feeds`), `REKRUTE_FEED_FILE` and `INDEED_FEED_FILE` (blank until authorized exports are available). The overlay sets `JOB_SCRAPER_HOST=0.0.0.0` inside the container.

## 8. Logs, backups, updates and rollback

~~~bash
cd "$HOME/jobagent/releases/<commit>"
docker compose --env-file "$HOME/jobagent/.env" ps
docker compose --env-file "$HOME/jobagent/.env" logs --tail=100 n8n worker runners postgres redis frontend
docker logs --tail=100 jobagent-cloudflared
docker logs --tail=100 jobagent-https
sudo journalctl -u jobagent-cv-auth.service --since '30 min ago'
curl --fail --silent --show-error http://127.0.0.1:8082/healthz
curl --fail --silent --show-error http://127.0.0.1:5679/healthz/readiness
curl --fail --silent --show-error https://www.reachstack.store/healthz
~~~

A healthy process and a reachable SPA do not establish workflow or OAuth health. Verify a real staging upload and inspect the matching run, and probe admin/Gmail endpoints without exposing access tokens in logs. Observe host memory, disk, container usage and stalled executions before increasing worker concurrency.

Back up n8n state and its encryption key as a recovery set. Use a protected backup directory and encrypt or otherwise restrict the off-host copy. Stop or drain active workflow changes when preparing a coordinated Redis/DB snapshot. Do not replay pending Redis jobs after a database restore without reconciling Gmail send claims.

~~~bash
cd "$HOME/jobagent/releases/<commit>"
umask 077
backup="$HOME/jobagent/backups/$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$backup"
docker compose --env-file "$HOME/jobagent/.env" exec -T postgres \
  pg_dump -U n8n -d n8n -Fc > "$backup/n8n.dump"
docker compose --env-file "$HOME/jobagent/.env" exec -T postgres \
  pg_restore --list < "$backup/n8n.dump" > "$backup/n8n.contents"
install -m 600 "$HOME/jobagent/.env" "$backup/compose.env"
docker run --rm \
  -v jobagent-staging_n8n_data:/source:ro -v "$backup:/backup" \
  alpine:3 tar -czf /backup/n8n-data.tgz -C /source .
sudo tar -czf - -C "$HOME/jobagent" https letsencrypt/config > "$backup/reachstack-https.tgz"
sudo systemctl cat jobagent-cv-auth.service > "$backup/jobagent-cv-auth.unit.txt"
sudo systemctl show jobagent-cv-auth.service -p FragmentPath -p DropInPaths -p ExecStart
~~~

Include the reported unit, drop-ins and verifier executable/config paths in the protected host backup. Keep a record of the Cloudflare routes and DNS settings. For hosted Supabase, maintain reviewed role/schema/data dumps and export Storage objects separately. Test restoring those backups to an isolated project. Use an encrypted connection to the chosen database and keep dump files private.

~~~bash
supabase db dump --db-url "$SOURCE_DB_URL" -f roles.sql --role-only
supabase db dump --db-url "$SOURCE_DB_URL" -f schema.sql
supabase db dump --db-url "$SOURCE_DB_URL" -f data.sql --data-only --use-copy
~~~

Follow Supabase’s restore procedure for managed schemas, custom triggers/policies and Storage data. Supabase database dumps do not include stored CV/avatar bytes. [Supabase backup and restore](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore)

To update, run CI for the reviewed commit and smoke-test the installed release. For a compatible application-only rollback, run the same Compose command from the previously known-good release directory with the same env file and overlay selection. Roll back database or n8n engine migrations separately with a reviewed restore plan. Keep the live project’s named volumes during ordinary deploy and rollback. CI’s `down -v` is limited to its disposable test stack.
