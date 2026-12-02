# Teltaq chat widget

[![CI](https://github.com/teltaq/teltaq-chat-widget/actions/workflows/ci.yml/badge.svg)](https://github.com/teltaq/teltaq-chat-widget/actions/workflows/ci.yml)

Put a [Teltaq](https://teltaq.com) agent on your website: a chat bubble in the corner of any page,
answering with streamed replies and, when it uses your documents, their sources.

```html
<script src="https://chat.example.com/widget.js" data-title="Ask us" data-greeting="Hi! How can I help?" defer></script>
```

Two small parts:

| Part | What it does |
|---|---|
| [`public/widget.js`](public/widget.js) + [`widget.css`](public/widget.css) | The bubble and chat panel. Plain JavaScript, no framework, no build step; light and dark |
| [`server.mjs`](server.mjs) | Serves the widget and relays each question to Teltaq's OpenAI-compatible `/v1/chat/completions` with the OpenAI Node SDK, streaming the answer back |

**Your API key never reaches the browser.** The page talks only to this server, and the server holds
the key. It also limits what a visitor can do:

- only `user` / `assistant` turns are accepted (no system prompts from the page), at most 20 turns of
  4,000 characters each;
- a number of messages per minute per visitor (`MESSAGES_PER_MINUTE`, default 20);
- only your own pages and the sites in `ALLOWED_ORIGINS` may call it;
- Teltaq's error details (ids, plan names) are logged on the server, and the visitor sees a general message.

## What you need

- A Teltaq account on the **Pro** or **Team** plan (API access) and an API key (**Settings → API keys**).
  A key with only the scopes the chat needs is best.
- What should answer: an **agent** (`agent:<id>`), a **workflow** (`workflow:<id>`) or a chat model
  (its id). `GET /v1/agents` lists your agents and their ids; the
  [API console](https://github.com/teltaq/teltaq-api-node) shows them too.
- Node 22 or later, or Docker.

## Run it

```bash
git clone https://github.com/teltaq/teltaq-chat-widget
cd teltaq-chat-widget
npm install
cp .env.example .env              # then set TELTAQ_API_KEY and TELTAQ_MODEL
npm start                         # http://localhost:3000 shows a demo page with the widget
```

With Docker: `docker build -t teltaq-chat-widget . && docker run -p 3000:3000 --env-file .env teltaq-chat-widget`

| Variable | Purpose |
|---|---|
| `TELTAQ_API_KEY` | Required. Your `tq_sk_...` key |
| `TELTAQ_MODEL` | Required. `agent:<id>`, `workflow:<id>` or a chat model id |
| `TELTAQ_BASE_URL` | Default `https://api.teltaq.com/v1` |
| `TELTAQ_DOCUMENTS` | `on`: answer from the workspace's documents and show sources |
| `SYSTEM_PROMPT` | Instructions for a chat model. Agents and workflows use their own |
| `ALLOWED_ORIGINS` | Other sites that may embed the widget, e.g. `https://www.example.com` |
| `MESSAGES_PER_MINUTE` | Per visitor (default 20) |
| `PORT` | Default 3000 |

## Put it on your site

1. Deploy the server somewhere public with HTTPS (any host that runs Node or Docker), say `https://chat.example.com`.
2. Add your site to `ALLOWED_ORIGINS`, e.g. `https://www.example.com`.
3. Add the `<script>` line above to your pages. Change `data-title` and `data-greeting` as you like, and the
   colours at the top of `widget.css` (`--tq-accent`).

Behind a proxy or load balancer, make sure it passes `X-Forwarded-For`, so the per-visitor limit counts
visitors rather than the proxy.

## Good agents for a website

- Give the agent a narrow job and say what it must not do (*"Only answer questions about our products and
  orders. Never promise refunds."*).
- Attach a [document collection](https://teltaq.com/docs/documents) with your help pages and set
  `TELTAQ_DOCUMENTS=on` (chat models), or give the agent the collection, so answers cite them.
- Add [guardrails](https://teltaq.com/docs/guardrails) to the agent or the API key: they apply to every
  answer the widget shows.
- Tools that change something are refused in API calls unless you allow them, so a visitor can't make
  the agent act on your systems.

## How it works

```text
browser ── POST /api/chat {messages} ──▶ server.mjs ── chat.completions.create({model, messages, stream}) ──▶ Teltaq
        ◀── data: {"delta": "..."} ───────────────── ◀── streamed chunks (+ teltaq.rag_sources) ───────────
```

The server keeps no conversation: the widget sends the turns so far with each question. A visitor who
closes the page stops the generation.

## Tests

```bash
npm test     # the server against a fake Teltaq: streaming, sources, limits, origins, errors
```

## Learn more

- [API documentation](https://teltaq.com/docs/api), [agents](https://teltaq.com/docs/agents)
- More samples: [github.com/teltaq](https://github.com/teltaq)

## Licence

MIT. See [LICENSE](LICENSE).
