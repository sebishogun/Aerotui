/**
 * Offline Ghostty-inspired HTML shell for `aerotui --web`.
 *
 * Loads bundled `@xterm/xterm` + `@xterm/addon-fit` from same-origin `/assets/*`
 * (zero CDN fetches), connects to `/ws` with the per-session auth token, streams
 * raw PTY bytes as binary frames, and forwards keyboard + SGR mouse clicks,
 * wheel scrolling, and scrollbar dragging straight to AeroTUI.
 */

function escapeHtml(input: string): string {
	return input
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;");
}

export interface WebClientOptions {
	readonly version: string;
	readonly token: string;
}

export function renderWebClientHtml(options: WebClientOptions): string {
	const safeVersion = escapeHtml(options.version);
	// Token is strict lowercase hex from crypto.randomBytes; serialize via JSON
	const tokenJson = JSON.stringify(options.token);

	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>AeroTUI ${safeVersion} — Web Terminal</title>
<link rel="stylesheet" href="/assets/xterm.css" />
<style>
  :root {
    --bg: #0a0a1a;
    --bar-bg: #111326;
    --border: #252947;
    --text: #e2e8f0;
    --muted: #8b95b3;
    --accent: #00ff88;
    --cyan: #00aaff;
    --warn: #ffaa44;
    --err: #ff5566;
    --btn-bg: #191d36;
    --btn-hover: #252b4f;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: var(--bg);
    color: var(--text);
    font-family: ui-monospace, "JetBrains Mono", "Fira Code", "Cascadia Code", SFMono-Regular, Menlo, Consolas, monospace;
    -webkit-font-smoothing: antialiased;
  }
  .shell {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
  }
  .topbar {
    height: 36px;
    flex: 0 0 36px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 12px;
    background: var(--bar-bg);
    border-bottom: 1px solid var(--border);
    user-select: none;
    gap: 10px;
    font-size: 12px;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .logo {
    color: var(--accent);
    font-weight: 700;
    letter-spacing: 0.03em;
  }
  .ver {
    color: var(--muted);
    font-size: 11px;
  }
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--btn-bg);
    border: 1px solid var(--border);
    color: var(--muted);
    font-size: 11px;
  }
  .dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--warn);
  }
  .dot.ok { background: var(--accent); box-shadow: 0 0 6px rgba(0, 255, 136, 0.55); }
  .dot.err { background: var(--err); }
  .actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }
  .btn {
    appearance: none;
    background: var(--btn-bg);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 5px;
    padding: 3px 9px;
    font: inherit;
    font-size: 11px;
    cursor: pointer;
    transition: background 120ms ease, border-color 120ms ease;
  }
  .btn:hover {
    background: var(--btn-hover);
    border-color: var(--cyan);
  }
  .btn kbd {
    color: var(--cyan);
    font: inherit;
    margin-right: 4px;
  }
  .stage {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
    width: 100%;
    padding: 4px 6px 6px 6px;
    background: var(--bg);
    overflow: hidden;
  }
  #terminal {
    width: 100%;
    height: 100%;
  }
  .xterm {
    height: 100%;
  }
  .xterm-viewport {
    overflow-y: hidden !important;
  }
  .xterm .xterm-image-layer {
    pointer-events: none;
  }
  .overlay-banner {
    position: absolute;
    inset: 0;
    display: none;
    align-items: center;
    justify-content: center;
    background: rgba(10, 10, 26, 0.82);
    z-index: 10;
  }
  .overlay-banner.visible {
    display: flex;
  }
  .overlay-card {
    background: var(--bar-bg);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 18px 24px;
    text-align: center;
    max-width: 380px;
  }
  .overlay-card h2 {
    margin: 0 0 8px 0;
    font-size: 14px;
    color: var(--text);
  }
  .overlay-card p {
    margin: 0 0 14px 0;
    font-size: 12px;
    color: var(--muted);
  }
  .btn-primary {
    background: var(--accent);
    color: #061310;
    border-color: var(--accent);
    font-weight: 700;
    padding: 6px 14px;
  }
  .btn-primary:hover {
    background: #33ff9f;
    border-color: #33ff9f;
  }
</style>
</head>
<body>
<div class="shell">
  <header class="topbar">
    <div class="brand">
      <span class="logo">◆ AeroTUI</span>
      <span class="ver">${safeVersion}</span>
      <span class="pill" id="status-pill"><span class="dot" id="status-dot"></span><span id="status-text">Connecting…</span></span>
      <span class="pill" id="dims-pill">--×--</span>
    </div>
    <div class="actions">
      <button class="btn" id="btn-theme" title="Cycle theme (Ctrl+T)"><kbd>^T</kbd>Theme</button>
      <button class="btn" id="btn-zen" title="Toggle Zen maximize (z)"><kbd>z</kbd>Zen</button>
      <button class="btn" id="btn-cmd" title="Command palette (:)"><kbd>:</kbd>Cmd</button>
      <button class="btn" id="btn-help" title="Help overlay (?)"><kbd>?</kbd>Help</button>
      <button class="btn" id="btn-restart" title="Restart AeroTUI session">Restart</button>
    </div>
  </header>
  <main class="stage">
    <div id="terminal"></div>
    <div class="overlay-banner" id="exit-banner">
      <div class="overlay-card">
        <h2 id="exit-title">Session ended</h2>
        <p id="exit-detail">AeroTUI exited cleanly. Start a fresh session anytime.</p>
        <button class="btn btn-primary" id="btn-reconnect">Start New Session</button>
      </div>
    </div>
  </main>
</div>

<script src="/assets/xterm.js"></script>
<script src="/assets/addon-fit.js"></script>
<script src="/assets/addon-image.js"></script>
<script>
(function () {
  const TOKEN = ${tokenJson};
  const statusDot = document.getElementById("status-dot");
  const statusText = document.getElementById("status-text");
  const dimsPill = document.getElementById("dims-pill");
  const exitBanner = document.getElementById("exit-banner");
  const exitTitle = document.getElementById("exit-title");
  const exitDetail = document.getElementById("exit-detail");
  const termHost = document.getElementById("terminal");

  const term = new window.Terminal({
    cursorBlink: true,
    scrollback: 0,
    fontSize: 14,
    lineHeight: 1.0,
    fontFamily: '"JetBrains Mono", "Fira Code", "Cascadia Code", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    allowProposedApi: true,
    theme: {
      background: "#0a0a1a",
      foreground: "#e6edf3",
      cursor: "#00ff88",
      selectionBackground: "rgba(0, 170, 255, 0.35)",
      black: "#0a0a1a",
      red: "#ff4444",
      green: "#00ff88",
      yellow: "#ffcc00",
      blue: "#00aaff",
      magenta: "#bb88ff",
      cyan: "#00d0ff",
      white: "#e6edf3",
      brightBlack: "#555566",
      brightRed: "#ff6666",
      brightGreen: "#33ffaa",
      brightYellow: "#ffdd55",
      brightBlue: "#55ccff",
      brightMagenta: "#d2a8ff",
      brightCyan: "#66e0ff",
      brightWhite: "#ffffff",
    },
  });

  const fitAddon = new window.FitAddon.FitAddon();
  term.loadAddon(fitAddon);
  const imageAddon = new window.ImageAddon.ImageAddon({
    enableSizeReports: true,
    sixelSupport: true,
    sixelScrolling: true,
    iipSupport: true,
    showPlaceholder: false,
    pixelLimit: 16777216,
    storageLimit: 64,
  });
  term.loadAddon(imageAddon);
  term.open(termHost);
  fitAddon.fit();

  // Expose minimal inspection hook on window for automated checks (read-only)
  window.__aerotuiWeb = {
    getSize: () => ({ cols: term.cols, rows: term.rows }),
    hasImageCanvas: () => Boolean(document.querySelector(".xterm-image-layer")),
    imageStorageUsage: () => imageAddon.storageUsage,
    readScreenText: () => {
      const buf = term.buffer.active;
      const lines = [];
      for (let i = 0; i < buf.length; i++) {
        const line = buf.getLine(i);
        if (line) lines.push(line.translateToString(true));
      }
      return lines.join("\\n");
    },
  };

  function updateDims() {
    dimsPill.textContent = term.cols + "×" + term.rows;
  }
  updateDims();

  function setStatus(state, label) {
    statusDot.className = "dot" + (state === "ok" ? " ok" : state === "err" ? " err" : "");
    statusText.textContent = label;
  }

  let ws = null;
  let resizeTimer = null;

  function sendJson(payload) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  function sendInput(seq) {
    sendJson({ type: "input", data: seq });
    term.focus();
  }

  function connect() {
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      ws.close();
    }
    exitBanner.classList.remove("visible");
    fitAddon.fit();
    updateDims();
    setStatus("connecting", "Connecting…");

    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const url =
      proto +
      "//" +
      location.host +
      "/ws?token=" +
      encodeURIComponent(TOKEN) +
      "&cols=" +
      term.cols +
      "&rows=" +
      term.rows;

    const socket = new WebSocket(url);
    socket.binaryType = "arraybuffer";
    ws = socket;

    socket.addEventListener("open", () => {
      setStatus("ok", "Live");
      sendJson({ type: "resize", cols: term.cols, rows: term.rows });
      term.focus();
    });

    socket.addEventListener("message", (event) => {
      if (event.data instanceof ArrayBuffer) {
        term.write(new Uint8Array(event.data));
        return;
      }
      if (typeof event.data === "string") {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === "exit") {
            setStatus("err", "Exited (" + msg.code + ")");
            exitTitle.textContent = "AeroTUI session ended";
            exitDetail.textContent = "Process exited with code " + msg.code + ".";
            exitBanner.classList.add("visible");
          }
        } catch {
          /* ignore malformed control message */
        }
      }
    });

    socket.addEventListener("close", () => {
      if (ws === socket) {
        if (!exitBanner.classList.contains("visible")) {
          setStatus("err", "Disconnected");
          exitTitle.textContent = "Disconnected";
          exitDetail.textContent = "WebSocket connection closed.";
          exitBanner.classList.add("visible");
        }
      }
    });

    socket.addEventListener("error", () => {
      setStatus("err", "Connection error");
    });
  }

  term.onData((data) => {
    sendJson({ type: "input", data });
  });

  // Sync terminal resize to the live PTY
  function handleResize() {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      fitAddon.fit();
      updateDims();
      sendJson({ type: "resize", cols: term.cols, rows: term.rows });
    }, 50);
  }
  window.addEventListener("resize", handleResize);
  if (typeof ResizeObserver !== "undefined") {
    new ResizeObserver(handleResize).observe(termHost);
  }

  // Toolbar quick actions
  document.getElementById("btn-theme").addEventListener("click", () => sendInput("\\x14"));
  document.getElementById("btn-zen").addEventListener("click", () => sendInput("z"));
  document.getElementById("btn-cmd").addEventListener("click", () => sendInput(":"));
  document.getElementById("btn-help").addEventListener("click", () => sendInput("?"));
  document.getElementById("btn-restart").addEventListener("click", () => {
    term.reset();
    sendJson({ type: "restart" });
    exitBanner.classList.remove("visible");
    setStatus("ok", "Live");
    term.focus();
  });
  document.getElementById("btn-reconnect").addEventListener("click", () => {
    term.reset();
    connect();
  });

  termHost.addEventListener("mousedown", () => term.focus());
  connect();
})();
</script>
</body>
</html>`;
}
