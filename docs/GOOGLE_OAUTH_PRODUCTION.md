# Gmail OAuth production setup

The frontend exposes a public homepage at `/` and a privacy page at `/privacy`. Use a verified HTTPS domain that you control, set `VITE_SUPPORT_EMAIL`, and review the privacy disclosures against the live deployment before publishing. Configure static hosting to serve the React entry point on direct visits to `/privacy`, `/login`, `/signup`, and `/dashboard`.

1. Set Supabase Auth's Site URL and allowed redirects to the hosted frontend. Set the Edge Functions' `FRONTEND_URL` to the same origin.
2. In Google Auth Platform, configure Branding with the public homepage, privacy page, and support email. Verify the authorized domain with Google.
3. Register the exact callback URI used by the web OAuth client and match it in `GOOGLE_REDIRECT_URI`. Set its client ID and secret in Supabase. If the callback is moved to a custom API hostname, deploy and verify that hostname before updating Google.
4. Use External audience and declare `gmail.send` and `userinfo.email` in Data Access. Submit the branding and sensitive scope review from Verification Center with a recording showing consent, connection, and a test send. Coordinate publishing with Google's review.
5. After approval, sign up with a Google account outside the test-user list, connect Gmail, and verify that an admin's approval enables the agent. Use test-owned recipient addresses.

See Google's [sensitive scope verification requirements](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification) and [audience settings](https://support.google.com/cloud/answer/15549945).
