# Deploying WCGeneratePdf

This repo has no deploy automation — every Lambda function is set up by hand
in the AWS Console, same as `WCCreateCognitoUser` was earlier. Steps for
this one specifically:

1. **Install dependencies locally first**, from this folder:
   ```
   cd functions/WCGeneratePdf
   npm install
   ```
   This pulls in `puppeteer-core` (small — a browser driver, no bundled
   binary) and `@sparticuz/chromium` (large — do NOT zip this one up
   yourself, see step 3).

2. **Create the function** in the Lambda console: `WCGeneratePdf-dev` (and
   later `WCGeneratePdf-prod`), matching the `-dev`/`-prod` naming other
   functions use. Runtime: match whatever Node.js version your other
   functions show (check any existing function's Runtime field) — the
   `@sparticuz/chromium` version pinned in `package.json` needs to match
   that Node version per its own README; bump the pin if needed before
   deploying.

3. **Chromium binary — use the published Lambda Layer, don't bundle it**:
   `@sparticuz/chromium`'s GitHub releases publish a ready-to-attach Lambda
   Layer ARN per region/version (search "sparticuz chromium layer arn" for
   the current one). Attach that Layer to the function. This avoids the
   ~50-70MB binary blowing past Lambda's 50MB direct-upload zip limit and
   needing an S3 upload step.

4. **Zip and upload just the function code**: `index.js` + `node_modules`
   (with `@sparticuz/chromium`'s own JS wrapper still present — only its
   large binary comes from the Layer instead, which the package
   auto-detects) + `package.json`. This zip should stay well under the
   direct-upload limit.

5. **Attach the shared `wcip-common` Layer too** (same as every other
   function) alongside the Chromium Layer — Lambda supports multiple
   Layers per function.

6. **Configuration → General configuration**: set **Memory to 1536–2048 MB**
   and **Timeout to 60 seconds**. Chromium is memory-hungry, and Lambda
   scales CPU proportionally with memory, which speeds up rendering.

7. **Do not attach a VPC.** The function needs open internet egress to
   fetch the Google Fonts / Material Icons stylesheets the rendered page
   references — a VPC without a NAT gateway would silently break font
   rendering (text would fall back to a generic serif, or icons would
   render as empty boxes).

8. **API Gateway**: wire up the route the same way as every other function
   (same CORS setup — this function already returns `corsHeaders(event)`
   via `wrapHandlerNoDb`, matching the existing pattern). The response is
   plain JSON (`{ pdfBase64: "..." }`), not a binary response, so no
   Binary Media Types configuration is needed on the API.

9. **Set the environment variable** the frontend expects, if any naming
   convention is required (this function needs none of its own — no
   `DB_SECRET_ID`, no Cognito pool ID — it's stateless).

## Verifying it works

Test it directly in the Lambda console first with a small test event:

```json
{ "body": "{\"html\": \"<html><body><h1>Test</h1></body></html>\"}" }
```

Confirm the response is `{"pdfBase64": "JVBERi0xLjQK..."}` (a base64 string
starting with `JVBERi` — the base64 encoding of a PDF's `%PDF-1.4` magic
bytes). If it times out or errors on `chromium.executablePath()`, the
Chromium Layer likely isn't attached correctly or doesn't match the
function's architecture (x86_64 vs arm64) — check that first.

Once that works, test it for real from the app: see the "Verification"
section of the implementation plan for the full end-to-end check (the
repeating header is the actual thing being validated).
