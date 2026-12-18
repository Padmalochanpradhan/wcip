const chromium = require('@sparticuz/chromium');
const puppeteer = require('puppeteer-core');
const { wrapHandlerNoDb } = require('wcip-common');

/*
  Lambda: WCGeneratePdf-dev / -prod

  Renders a caller-supplied, already-fully-rendered HTML document to a PDF
  using a Lambda-hosted headless Chromium, and returns it as base64.

  This exists specifically for the Case Manager Community Intelligence Brief
  page (admin/cm-brief), whose browser-side window.print() + CSS
  table-header-group repeating-header technique — proven working on the
  sibling Community Intelligence Brief page with identical code — could not
  be made to repeat the header reliably in the user's own Chrome (confirmed
  via DevTools computed styles and native Print Preview, not just PDF
  export). Puppeteer's page.pdf() respects @media print CSS the same way a
  real browser's print dialog does, so all of that page's existing print
  CSS (the repeating header, the grid-pagination fixes, etc.) is reused
  as-is — this function does no HTML/CSS work of its own, it only converts
  whatever fully-rendered document the client sends.

  Input:  { html: string }
    The client is expected to send document.documentElement.outerHTML
    AFTER Angular has finished loading data and rendering, with a
    <base href="{origin}/"> tag injected into <head> so the page's
    relative asset URLs (styles.css, icon fonts) resolve from inside
    Puppeteer's isolated page.
  Output: { pdfBase64: string }

  This function has no DB access, so it uses `wrapHandlerNoDb` from the
  shared `wcip-common` Lambda Layer for CORS/OPTIONS/body-parsing/response
  shaping, same as WCCreateCognitoUser.

  Requires its own node_modules (puppeteer-core + @sparticuz/chromium are
  NOT part of the shared wcip-common Layer — every other function in this
  app is a lightweight DB/Cognito call and doesn't need a ~50MB+ browser
  binary pulled in). See functions/WCGeneratePdf/package.json and the
  deployment notes there.

  Memory/timeout: Chromium needs real headroom to render and rasterize a
  multi-page document — configure this function with at least 1536MB
  memory (Lambda scales CPU with memory, which also speeds this up) and a
  60s timeout. No VPC attachment — the function needs open internet
  egress to fetch the Google Fonts / Material Icons stylesheets the page
  references.
*/

exports.handler = wrapHandlerNoDb(async (body) => {
  const { html } = body;

  if (!html || typeof html !== 'string') {
    const e = new Error('html (string) is required');
    e.statusCode = 400;
    throw e;
  }

  let browser;
  try {
    browser = await puppeteer.launch({
      args: chromium.args,
      defaultViewport: chromium.defaultViewport,
      executablePath: await chromium.executablePath(),
      headless: chromium.headless,
    });

    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'networkidle0' });
    await page.emulateMediaType('print');

    const pdfBuffer = await page.pdf({
      format: 'letter',
      printBackground: true,
    });

    return { pdfBase64: pdfBuffer.toString('base64') };
  } finally {
    if (browser) await browser.close();
  }
});
