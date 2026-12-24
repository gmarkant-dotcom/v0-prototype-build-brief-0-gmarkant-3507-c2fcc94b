/**
 * SCENARIO SERVER PRELOAD. Loaded into the Next.js app server by `pnpm scenario:serve` through
 * NODE_OPTIONS=--require. It changes no application file: it wraps the process-wide fetch so
 * that the two outbound services a scenario must not reach by accident are intercepted.
 *
 *   api.resend.com     Every email is recorded to <capture dir>/emails.jsonl with each
 *                      recipient's policy decision. Default mode "capture": nothing is sent
 *                      and the app is told the send succeeded. Mode "send": only when every
 *                      recipient is allow-listed, and capture-only recipients are removed first.
 *                      Any recipient that is neither allow-listed nor capture-only writes
 *                      <capture dir>/STOP, the email is NOT sent, and the tool stops the run at
 *                      its next step.
 *   api.anthropic.com  Stubbed unless SCENARIO_WITH_AI=1: recorded to ai.jsonl and answered
 *                      with a fixed message (plain or streamed), so no AI call is made.
 *
 * SCENARIO_PRELOAD_OFFLINE=1 (tests only) makes every other fetch throw, so a test of this file
 * cannot reach the network even if the interception were broken.
 */
"use strict"

const fs = require("node:fs")
const path = require("node:path")
const policy = require("./email-policy.cjs")

const CAPTURE_DIR = process.env.SCENARIO_CAPTURE_DIR || path.resolve(process.cwd(), ".scenario", "capture")
const MODE = process.env.SCENARIO_EMAIL_MODE === "send" ? "send" : "capture"
const ALLOW = list(process.env.SCENARIO_EMAIL_ALLOW)
const CAPTURE_ONLY = list(process.env.SCENARIO_EMAIL_CAPTURE_ONLY)
const WITH_AI = process.env.SCENARIO_WITH_AI === "1"
const OFFLINE = process.env.SCENARIO_PRELOAD_OFFLINE === "1"

function list(v) {
  return String(v || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
}

function append(file, record) {
  try {
    fs.mkdirSync(CAPTURE_DIR, { recursive: true })
    fs.appendFileSync(path.join(CAPTURE_DIR, file), JSON.stringify(record) + "\n")
  } catch (e) {
    // A capture that cannot be written must not let the email through.
    process.stderr.write(`[scenario-preload] capture write failed: ${e && e.message}\n`)
  }
}

function stop(reason) {
  try {
    fs.mkdirSync(CAPTURE_DIR, { recursive: true })
    fs.writeFileSync(path.join(CAPTURE_DIR, "STOP"), JSON.stringify({ at: new Date().toISOString(), reason }) + "\n")
  } catch {
    /* the tool also checks emails.jsonl for decision "stop" */
  }
  process.stderr.write(`[scenario-preload] STOP: ${reason}\n`)
}

function hostOf(input) {
  try {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input && input.url
    return new URL(href).hostname.toLowerCase()
  } catch {
    return ""
  }
}

async function bodyText(input, init) {
  if (init && typeof init.body === "string") return init.body
  if (init && init.body && typeof init.body !== "string") {
    try {
      return await new Response(init.body).text()
    } catch {
      return ""
    }
  }
  if (input && typeof input === "object" && typeof input.clone === "function") {
    try {
      return await input.clone().text()
    } catch {
      return ""
    }
  }
  return ""
}

function json(status, value) {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } })
}

let emailCount = 0

async function handleResend(realFetch, input, init) {
  const raw = await bodyText(input, init)
  let payload = {}
  try {
    payload = JSON.parse(raw || "{}")
  } catch {
    payload = {}
  }
  const recipients = policy.recipientsOf(payload).map((r) => ({
    ...r,
    decision: policy.decide(r.address, ALLOW, CAPTURE_ONLY),
  }))
  const blocked = recipients.filter((r) => r.decision === "stop")
  emailCount += 1
  const record = {
    at: new Date().toISOString(),
    n: emailCount,
    mode: MODE,
    subject: payload.subject || null,
    from: payload.from || null,
    recipients,
    sent: false,
    reply_to: payload.reply_to || null,
    text: typeof payload.text === "string" ? payload.text.slice(0, 20000) : null,
    html_length: typeof payload.html === "string" ? payload.html.length : 0,
    html: typeof payload.html === "string" ? payload.html.slice(0, 20000) : null,
  }

  if (recipients.length === 0 || blocked.length > 0) {
    record.decision = "stop"
    append("emails.jsonl", record)
    stop(
      recipients.length === 0
        ? `email "${payload.subject}" has no recipient`
        : `email "${payload.subject}" names a recipient outside the allow-list: ${blocked.map((b) => `${b.field} ${b.address}`).join(", ")}`
    )
    return json(422, { name: "scenario_blocked", message: "Blocked by the scenario tool: recipient not on the test allow-list." })
  }

  // A test address ending in "-refused" plays an address the email service will not accept, so the
  // checks can see what the sender is told. Nothing is sent, in either mode.
  if (recipients.some((r) => /-refused@/.test(r.address))) {
    record.decision = "refused"
    append("emails.jsonl", record)
    return json(422, { name: "validation_error", message: "Refused by the scenario tool, as the email service would." })
  }

  if (MODE !== "send") {
    record.decision = "captured"
    append("emails.jsonl", record)
    return json(200, { id: `scenario-captured-${emailCount}` })
  }

  // Send mode: remove capture-only recipients, send to allow-listed ones only.
  const keep = (field) => {
    const v = payload[field]
    if (!v) return undefined
    const arr = (Array.isArray(v) ? v : [v]).filter((a) => policy.decide(a, ALLOW, CAPTURE_ONLY) === "allow")
    return arr.length ? arr : undefined
  }
  const sendPayload = { ...payload, to: keep("to"), cc: keep("cc"), bcc: keep("bcc") }
  if (!sendPayload.to) {
    record.decision = "captured"
    record.note = "no allow-listed primary recipient after removing capture-only addresses; not sent"
    append("emails.jsonl", record)
    return json(200, { id: `scenario-captured-${emailCount}` })
  }
  const headers = new Headers((init && init.headers) || (input && input.headers) || {})
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
  const res = await realFetch(url, { method: "POST", headers, body: JSON.stringify(sendPayload) })
  record.decision = "sent"
  record.sent = res.ok
  record.status = res.status
  append("emails.jsonl", record)
  return res
}

const STUB_TEXT = "[scenario stub] AI is turned off for this run. Start the server with --with-ai to call the real model."

async function handleAnthropic(realFetch, input, init) {
  const raw = await bodyText(input, init)
  let req = {}
  try {
    req = JSON.parse(raw || "{}")
  } catch {
    req = {}
  }
  if (WITH_AI) {
    append("ai.jsonl", { at: new Date().toISOString(), stubbed: false, model: req.model || null })
    return realFetch(input, init)
  }
  append("ai.jsonl", { at: new Date().toISOString(), stubbed: true, model: req.model || null, stream: req.stream === true })
  const model = req.model || "claude-stub"
  if (req.stream === true) {
    const events = [
      ["message_start", { type: "message_start", message: { id: "msg_scenario_stub", type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } }],
      ["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }],
      ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: STUB_TEXT } }],
      ["content_block_stop", { type: "content_block_stop", index: 0 }],
      ["message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } }],
      ["message_stop", { type: "message_stop" }],
    ]
    const text = events.map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`).join("")
    return new Response(text, { status: 200, headers: { "content-type": "text/event-stream" } })
  }
  return json(200, {
    id: "msg_scenario_stub",
    type: "message",
    role: "assistant",
    model,
    content: [{ type: "text", text: STUB_TEXT }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1 },
  })
}

function install() {
  const realFetch = globalThis.fetch
  if (typeof realFetch !== "function" || realFetch.__scenarioPreload) return
  const wrapped = async function scenarioFetch(input, init) {
    const host = hostOf(input)
    if (host === "api.resend.com") return handleResend(realFetch, input, init)
    if (host === "api.anthropic.com") return handleAnthropic(realFetch, input, init)
    if (OFFLINE) throw new Error(`[scenario-preload] offline test mode: refused fetch to ${host || "unknown host"}`)
    return realFetch(input, init)
  }
  wrapped.__scenarioPreload = true
  globalThis.fetch = wrapped
  process.stderr.write(`[scenario-preload] active: email ${MODE}, AI ${WITH_AI ? "on" : "stubbed"}, capture dir ${CAPTURE_DIR}\n`)
}

/** Stands in for the error collector: every error report is written to reports.jsonl as it was sent. */
function collect() {
  const port = Number(process.env.SCENARIO_COLLECTOR_PORT)
  if (!port) return
  const server = require("node:http").createServer((req, res) => {
    const parts = []
    req.on("data", (part) => parts.push(part))
    req.on("end", () => {
      const raw = Buffer.concat(parts)
      const text = (req.headers["content-encoding"] === "gzip" ? require("node:zlib").gunzipSync(raw) : raw).toString("utf8")
      const items = text.split("\n").filter(Boolean).slice(1).map((line) => JSON.parse(line))
      for (let i = 0; i + 1 < items.length; i += 2) {
        if (items[i].type === "event") append("reports.jsonl", { at: new Date().toISOString(), event: items[i + 1] })
        else if (items[i].type === "transaction") append("timings.jsonl", { at: new Date().toISOString(), event: items[i + 1] })
      }
      // The browser reports too, from the app's own address.
      res.setHeader("access-control-allow-origin", "*")
      res.end("{}")
    })
  })
  // Every Node process of the server loads this file; the first one listens for all of them.
  server.on("error", () => {})
  server.listen(port, "127.0.0.1")
  server.unref()
}

install()
collect()

module.exports = { install }
