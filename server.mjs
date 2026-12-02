// A chat widget for a Teltaq agent: this server keeps the API key and streams answers to the page.
//
//   TELTAQ_API_KEY=tq_sk_... TELTAQ_MODEL=agent:<id> npm start      # http://localhost:3000
//
// The browser never sees the key: it talks to POST /api/chat here, and this server calls Teltaq's
// OpenAI-compatible /v1/chat/completions with the OpenAI Node SDK, then relays the stream.
import { existsSync, readFileSync } from "node:fs"
import { createServer } from "node:http"
import { extname, join, normalize } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import OpenAI from "openai"

const PUBLIC = join(fileURLToPath(new URL(".", import.meta.url)), "public")
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" }
export const LIMITS = { messages: 20, chars: 4000, body: 64 * 1024 }

/** Keep only what a visitor may send: user / assistant turns, short, and not too many. */
export function cleanMessages(raw) {
  if (!Array.isArray(raw) || raw.length === 0) throw new Error("messages must be a non-empty list")
  const messages = raw.slice(-LIMITS.messages).map((m) => {
    if (!m || !["user", "assistant"].includes(m.role) || typeof m.content !== "string") throw new Error("each message needs a role and text")
    return { role: m.role, content: m.content.slice(0, LIMITS.chars) }
  })
  if (messages.at(-1).role !== "user") throw new Error("the last message must be the visitor's")
  return messages
}

/** A fixed-window limit per visitor (IP): enough to stop a script from spending your quota. */
export function rateLimiter(perMinute, now = () => Date.now()) {
  const windows = new Map()
  return (key) => {
    const minute = Math.floor(now() / 60_000)
    const entry = windows.get(key)
    if (!entry || entry.minute !== minute) {
      windows.set(key, { minute, count: 1 })
      if (windows.size > 10_000) windows.delete(windows.keys().next().value)
      return true
    }
    entry.count += 1
    return entry.count <= perMinute
  }
}

/**
 * The HTTP server. `client` is an OpenAI client pointed at Teltaq; `model` a chat connection id,
 * `agent:<id>` or `workflow:<id>`.
 */
export function createApp({ client, model, systemPrompt = "", documents = false, allowedOrigins = [], perMinute = 20 }) {
  const allow = rateLimiter(perMinute)

  async function chat(req, res, body) {
    let messages
    try {
      messages = cleanMessages(JSON.parse(body).messages)
    } catch (err) {
      return json(res, 400, { error: err.message })
    }
    if (systemPrompt && !model.startsWith("agent:") && !model.startsWith("workflow:")) {
      messages = [{ role: "system", content: systemPrompt }, ...messages]
    }
    const abort = new AbortController()
    res.on("close", () => abort.abort()) // the visitor closed the page: stop generating
    let stream
    try {
      stream = await client.chat.completions.create(
        { model, messages, stream: true, ...(documents ? { teltaq: { documents: "on" } } : {}) },
        { signal: abort.signal },
      )
    } catch (err) {
      return json(res, err.status === 429 ? 429 : 502, { error: publicError(err) })
    }
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" })
    const send = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`)
    try {
      for await (const chunk of stream) {
        const text = chunk.choices?.[0]?.delta?.content
        if (text) send({ delta: text })
        const sources = chunk.teltaq?.rag_sources
        if (sources?.length) send({ sources: sources.map((s) => ({ n: s.n, title: s.filename })) })
      }
      res.end("data: [DONE]\n\n")
    } catch (err) {
      if (!abort.signal.aborted) send({ error: publicError(err) })
      res.end()
    }
  }

  return createServer((req, res) => {
    const origin = req.headers.origin
    if (origin && allowedOrigins.includes(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin)
      res.setHeader("Vary", "Origin")
    }
    const path = (req.url ?? "/").split("?")[0]
    if (req.method === "OPTIONS") {
      res.setHeader("Access-Control-Allow-Methods", "POST")
      res.setHeader("Access-Control-Allow-Headers", "Content-Type")
      return res.writeHead(204).end()
    }
    if (req.method === "POST" && path === "/api/chat") {
      if (origin && !allowedOrigins.includes(origin) && origin !== `http://${req.headers.host}` && origin !== `https://${req.headers.host}`) {
        return json(res, 403, { error: "This site may not use the chat." })
      }
      const visitor = String(req.headers["x-forwarded-for"] ?? req.socket.remoteAddress ?? "").split(",")[0].trim()
      if (!allow(visitor)) return json(res, 429, { error: "Too many messages. Try again in a minute." })
      let body = ""
      req.on("data", (chunk) => {
        body += chunk
        if (body.length > LIMITS.body) req.destroy()
      })
      req.on("end", () => chat(req, res, body))
      return undefined
    }
    if (req.method === "GET") return serveStatic(res, path === "/" ? "/index.html" : path)
    return json(res, 404, { error: "not found" })
  })
}

function json(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body))
}

/** Never pass Teltaq's error details (ids, plan names) to a visitor: log them, show something general. */
function publicError(err) {
  console.error("Teltaq request failed:", err.status ?? "", err.message, err.headers?.get?.("x-request-id") ?? "")
  if (err.status === 429) return "The assistant is busy. Try again in a minute."
  return "The assistant can't answer right now."
}

function serveStatic(res, path) {
  const file = normalize(join(PUBLIC, path))
  if (!file.startsWith(PUBLIC) || !existsSync(file) || !TYPES[extname(file)]) return json(res, 404, { error: "not found" })
  res.writeHead(200, { "Content-Type": TYPES[extname(file)] }).end(readFileSync(file))
  return undefined
}

function loadDotenv(path = ".env") {
  if (!existsSync(path)) return
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (match && match[2] && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^["']|["']$/g, "")
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  loadDotenv()
  const { TELTAQ_API_KEY: apiKey, TELTAQ_MODEL: model } = process.env
  if (!apiKey || !model) {
    console.error("Set TELTAQ_API_KEY and TELTAQ_MODEL (agent:<id>, workflow:<id> or a chat model id). See .env.example.")
    process.exit(1)
  }
  const client = new OpenAI({ apiKey, baseURL: process.env.TELTAQ_BASE_URL || "https://api.teltaq.com/v1", maxRetries: 1 })
  const port = Number(process.env.PORT || 3000)
  createApp({
    client,
    model,
    systemPrompt: process.env.SYSTEM_PROMPT ?? "",
    documents: process.env.TELTAQ_DOCUMENTS === "on",
    allowedOrigins: (process.env.ALLOWED_ORIGINS ?? "").split(",").map((o) => o.trim()).filter(Boolean),
    perMinute: Number(process.env.MESSAGES_PER_MINUTE || 20),
  }).listen(port, () => console.log(`Chat widget on http://localhost:${port}  (model ${model})`))
}
