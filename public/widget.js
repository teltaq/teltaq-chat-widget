// Teltaq chat widget: a chat bubble for any page. No framework, no build step.
//
//   <script src="https://your-chat-server/widget.js" data-title="Ask us" data-greeting="Hi! How can I help?" defer></script>
//
// It talks only to the server it was loaded from (POST /api/chat), never to Teltaq directly.
;(() => {
  const script = document.currentScript
  const server = new URL(script.src).origin
  const title = script.dataset.title || "Ask us"
  const greeting = script.dataset.greeting || "Hi! How can I help?"
  const messages = [] // the conversation so far, sent with every question (the server keeps no state)

  const style = document.createElement("link")
  style.rel = "stylesheet"
  style.href = `${server}/widget.css`
  document.head.append(style)

  const root = document.createElement("div")
  root.className = "tq-chat"
  root.innerHTML = `
    <button class="tq-chat__bubble" type="button" aria-expanded="false" aria-controls="tq-chat-panel">
      <span aria-hidden="true">💬</span><span class="tq-chat__sr">Open chat</span>
    </button>
    <section class="tq-chat__panel" id="tq-chat-panel" role="dialog" hidden>
      <header class="tq-chat__header"><span></span><button type="button" class="tq-chat__close" aria-label="Close chat">×</button></header>
      <ol class="tq-chat__log" aria-live="polite"></ol>
      <form class="tq-chat__form">
        <label class="tq-chat__sr" for="tq-chat-input">Your message</label>
        <textarea id="tq-chat-input" rows="1" maxlength="4000" placeholder="Type a message" required></textarea>
        <button type="submit">Send</button>
      </form>
    </section>`
  document.body.append(root)

  const bubble = root.querySelector(".tq-chat__bubble")
  const panel = root.querySelector(".tq-chat__panel")
  const log = root.querySelector(".tq-chat__log")
  const form = root.querySelector("form")
  const input = root.querySelector("textarea")
  const send = form.querySelector("button")
  root.querySelector(".tq-chat__header span").textContent = title
  panel.setAttribute("aria-label", title)

  function add(role, text) {
    const item = document.createElement("li")
    item.className = `tq-chat__msg tq-chat__msg--${role}`
    item.textContent = text
    log.append(item)
    log.scrollTop = log.scrollHeight
    return item
  }

  function toggle(open) {
    panel.hidden = !open
    bubble.setAttribute("aria-expanded", String(open))
    if (open) {
      if (!log.children.length) add("assistant", greeting)
      input.focus()
    }
  }
  bubble.addEventListener("click", () => toggle(panel.hidden))
  root.querySelector(".tq-chat__close").addEventListener("click", () => toggle(false))
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault()
      form.requestSubmit()
    }
  })

  form.addEventListener("submit", async (e) => {
    e.preventDefault()
    const text = input.value.trim()
    if (!text) return
    input.value = ""
    send.disabled = true
    add("user", text)
    messages.push({ role: "user", content: text })
    const reply = add("assistant", "")
    reply.classList.add("tq-chat__msg--typing")
    let answer = ""
    try {
      const response = await fetch(`${server}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages }),
      })
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || "Something went wrong.")
      // Read the server's stream: `data: {"delta": ...}` lines, then `data: [DONE]`.
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
      let buffer = ""
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += value
        const events = buffer.split("\n\n")
        buffer = events.pop()
        for (const event of events) {
          const data = event.replace(/^data: /, "")
          if (data === "[DONE]") continue
          const frame = JSON.parse(data)
          if (frame.delta) {
            answer += frame.delta
            reply.textContent = answer
            log.scrollTop = log.scrollHeight
          } else if (frame.sources) {
            const note = document.createElement("small")
            note.className = "tq-chat__sources"
            note.textContent = "Sources: " + frame.sources.map((s) => `[${s.n}] ${s.title}`).join(", ")
            reply.append(note)
          } else if (frame.error) {
            throw new Error(frame.error)
          }
        }
      }
      messages.push({ role: "assistant", content: answer })
    } catch (err) {
      reply.classList.add("tq-chat__msg--error")
      reply.textContent = err.message
      messages.pop() // let the visitor ask again
    } finally {
      reply.classList.remove("tq-chat__msg--typing")
      send.disabled = false
      input.focus()
    }
  })
})()
