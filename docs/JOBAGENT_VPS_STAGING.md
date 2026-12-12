# JobAgent VPS staging

The Compose project is named `jobagent-staging`. The frontend and n8n editor bind to the VPS loopback on ports 8082 and 5679. PostgreSQL, Redis and the task broker use the Compose network. The frontend forwards `/api/onboarding` to the n8n webhook named by `N8N_ONBOARDING_PATH`.

## VPS preparation

1. Create `~/jobagent` under the SSH deployment account. Verify that the account can run `docker compose` and that neither staging port is already in use.
2. Copy [docker/staging.env.example](../docker/staging.env.example) to `~/jobagent/.env` on the VPS and restrict its permissions with `chmod 600 ~/jobagent/.env`.
3. Set the staging Supabase URL and its **public** publishable or anon key. Generate independent values for the database password, n8n encryption key and runner token, for example with `openssl rand -hex 32`. Keep the encryption key and database password stable across deploys.
4. In the repository's **Settings → Environments**, create an environment named `staging`. Add environment variables `VPS_HOST` and `VPS_USER`, plus secrets `VPS_SSH_KEY` and `VPS_KNOWN_HOSTS`. Use a dedicated deploy key and pin the VPS host key after confirming its fingerprint through the VPS console.

## CI and deployment

Pull requests run the React build, Edge Function tests and an ARM64 Compose smoke test. From the **Actions → CI** page, run the workflow manually on `main` to deploy. The VPS builds the exact checked commit under `~/jobagent/releases/<commit>` and reuses the same named volumes. The deployment reads `~/jobagent/.env` on the VPS.

For the first test, open the app and editor through SSH from your computer:

```sh
ssh -NT -L 8082:127.0.0.1:8082 -L 5679:127.0.0.1:5679 ubuntu@YOUR_VPS
```

Open [the frontend](http://127.0.0.1:8082) and [the n8n editor](http://127.0.0.1:5679). If another local app uses either port, change the first port in the corresponding `-L` argument.

Create the staging n8n owner, then import the onboarding and matching workflows from the private exports. Configure their server-side credentials for staging Supabase and publish onboarding. Keep the sender and follow-up workflows inactive for the CV-to-dashboard smoke test. Hosted Supabase migrations and Edge Function deployments are separate from this VPS workflow.
