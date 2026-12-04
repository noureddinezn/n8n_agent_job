# 01_Onboarding_CV_Analyzer

[Open the workflow in local n8n](http://localhost:5678/workflow/vYW0eEf8N1I2ZfHk)

The workflow is saved as inactive. The AI step uses Gemini's GenerateContent API over HTTP with `gemini-2.5-flash`. Google routes requests for this model ID to Gemini 3.5 Flash-Lite. [Gemini API release notes](https://aistudio.google.com/docs/changelog#12-01-2026)

## Workflow

| Node | Configuration |
| --- | --- |
| Webhook | Accepts `POST` at path `onboarding` and delegates the response to **Respond to Webhook**. |
| Extract from File | Extracts text from the PDF in binary field `cv` and joins the pages into one text value. |
| AI API Placeholder | Sends the extracted text and `user_description` to the configured Gemini API and requests the four profile fields. |
| Parse AI Profile | Reads the completed Gemini candidate's text parts, removes an outer Markdown code fence if present and validates the JSON field types. Combines the fields with `user_id` and `cv_extracted_text`. |
| Update Supabase Profile | Sends a `PATCH` to `/rest/v1/profiles` filtered by `id=eq.<user_id>`. Uses the **Onboarding Supabase Publishable Key** credential and forwards the caller's Supabase access token. Requests the saved columns with `Prefer: return=representation`. |
| Respond to Webhook | Returns HTTP 200 and the saved profile when exactly one row is returned. Returns HTTP 404 when Supabase returns no matching row. |

| Supabase column | Source |
| --- | --- |
| `cv_extracted_text` | Extracted PDF text from **Parse AI Profile** |
| `user_description` | Description from the webhook body |
| `ai_search_queries` | Parsed `search_queries` |
| `target_locations` | Parsed `locations` |
| `top_skills` | Parsed `top_skills` |
| `preferred_language` | Parsed `preferred_language` |

## Request and response

Send `multipart/form-data` with one PDF file in field `cv` and text fields named `user_id` and `user_description`. Use `POST /webhook-test/onboarding` while the editor is listening for a test event. The production route is `POST /webhook/onboarding` once the workflow is active.

Include `Authorization: Bearer <Supabase user access token>`. The signed-in user needs permission to select and update the requested row under the project's row-level security policies. [Supabase row-level security documentation](https://supabase.com/docs/guides/database/postgres/row-level-security)

```json
{
  "success": true,
  "message": "Profile analyzed and updated successfully.",
  "user_id": "example-user",
  "profile": {
    "id": "example-user",
    "cv_extracted_text": "Example CV text",
    "user_description": "Looking for a data analyst role",
    "ai_search_queries": ["data analyst"],
    "target_locations": ["Casablanca"],
    "top_skills": ["SQL"],
    "preferred_language": "fr",
    "search_queries": ["data analyst"],
    "locations": ["Casablanca"]
  }
}
```

n8n-mcp validated the saved workflow with zero errors or warnings. A read-only Supabase request confirmed the table and selected columns are reachable. Synthetic inputs verified Gemini parsing, the update mapping and the webhook response. The authenticated database write has yet to be tested end to end.
