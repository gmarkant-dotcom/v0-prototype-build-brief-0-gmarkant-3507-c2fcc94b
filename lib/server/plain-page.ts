import { escapeHtml } from "../email"

/**
 * The one page the server writes by hand (app/api/admin/grant-access). It opens in an administrator's
 * session and names a company, and a company chooses its own name: the title and the heading are always
 * escaped here. `bodyHtml` is markup, so its caller escapes what it puts in.
 *
 * The policy is the second fence: no script runs on this page whatever is in it, and no other site can
 * put its button in a frame.
 */
export function plainPage(title: string, heading: string, bodyHtml = "", status = 200): Response {
  return new Response(
    `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(title)}</title>
  </head>
  <body style="font-family: Arial, sans-serif; padding: 40px; color: #111827;">
    <h1 style="font-size: 24px; margin-bottom: 12px;">${escapeHtml(heading)}</h1>
    ${bodyHtml}
  </body>
</html>`,
    {
      status,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      },
    }
  )
}
