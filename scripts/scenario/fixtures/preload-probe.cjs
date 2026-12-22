/**
 * Probe for email-policy.test.ts. Runs in a child process with server-preload.cjs loaded through
 * NODE_OPTIONS and SCENARIO_PRELOAD_OFFLINE=1. Makes the calls the app would make (Resend's
 * /emails endpoint, Anthropic's /v1/messages) and one to another host, and prints what came back.
 * With the preload missing, every call here would throw in offline mode or fail on a placeholder
 * key; nothing in this file holds a real key.
 */
"use strict"

async function send(payload) {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer re_placeholder" },
    body: JSON.stringify(payload),
  })
  return res.status
}

async function main() {
  const out = {}
  out.allowed = await send({ from: "a@b.c", to: "qa+scn1-vendor1@example.com", subject: "New RFP", html: "<p>x</p>" })
  out.withCc = await send({ from: "a@b.c", to: ["qa+scn1-agencyadmin@example.com"], cc: "hello@withligament.com", subject: "Bid", html: "<p>y</p>" })
  out.blocked = await send({ from: "a@b.c", to: "person@real.test", subject: "Oops", html: "<p>z</p>" })

  const ai = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": "sk-ant-placeholder" },
    body: JSON.stringify({ model: "claude-test", max_tokens: 10, messages: [{ role: "user", content: "hi" }] }),
  })
  out.aiText = (await ai.json()).content[0].text

  const stream = await fetch(new Request("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "claude-test", stream: true, messages: [] }),
  }))
  out.aiStream = await stream.text()

  try {
    await fetch("https://example.com/")
    out.otherHost = "reached"
  } catch {
    out.otherHost = "refused"
  }
  console.log(JSON.stringify(out))
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
