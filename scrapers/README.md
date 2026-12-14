# Python sources for Workflow 02

Workflow 02 combines the Python results with the existing job sources before job matching. The Python service has no host port and requires the `ReachStack Python Job Sources` n8n Header Auth credential. Its header name is `Authorization` and its value is `Bearer <JOB_SCRAPER_TOKEN>`.

Use a randomly generated token in the deployment environment. Start the stack with `docker compose -f compose.yaml -f compose.scrapers.yaml up -d --build`. The overlay connects only the n8n worker to the private scraper network. Keep the existing Docker environment file when applying the overlay on the VPS.

Dreamjob reads its public RSS automatically. ReKrute and Indeed require an authorized JSON export placed in the scraper's read-only feed directory. Set `REKRUTE_FEED_FILE=/feeds/rekrute.json` or `INDEED_FEED_FILE=/feeds/indeed.json` in the deployment environment once the corresponding file is available. Allow the scraper container's user (UID 65534) to read those files. An absent setting leaves that provider skipped.

Each export is a JSON array. Records use `external_id`, `title`, `company`, `location`, `url`, `description`, `posted_at` and an optional `valid_through`. Dates use ISO 8601. The provider's public listing URL is preserved and every Python result is treated as discovery-only.

Run the checks with `python -B -m unittest scrapers.test_scrapers`.
