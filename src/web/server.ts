/**
 * Local WebSocket PTY server (`aerotui --web`).
 *
 * Serves an offline xterm.js terminal UI over localhost and bridges each
 * authenticated WebSocket connection to a dedicated AeroTUI PTY child process
 * using Bun's built-in `Bun.Terminal` / `Bun.spawn({ terminal })` API.
 *
 * Security model:
 * - Binds to `127.0.0.1` by default (loopback only).
 * - Requires a per-server random 192-bit token on `/ws?token=...` compared in
 *   constant time (`timingSafeEqual`).
 * - Enforces same-origin `Origin` checks on WebSocket upgrades to block
 *   cross-site WebSocket hijacking from other browser tabs.
 * - Zero external CDN dependencies — `@xterm/xterm`, `@xterm/addon-fit`, and
 *   `@xterm/addon-image` are bundled as static assets via `with { type: "file" }`.
 */

import { randomBytes, timingSafeEqual } from "node:crypto";
import { resolve } from "node:path";
import xtermFitJsPath from "@xterm/addon-fit/lib/addon-fit.js" with { type: "file" };
import xtermImageJsPath from "@xterm/addon-image/lib/addon-image.js" with { type: "file" };
import xtermCssPath from "@xterm/xterm/css/xterm.css" with { type: "file" };
import xtermJsPath from "@xterm/xterm/lib/xterm.js" with { type: "file" };
import { AEROTUI_VERSION_LABEL } from "../version";
import { renderWebClientHtml } from "./client-html";

declare const __AEROTUI_COMPILED__: boolean | undefined;

export interface WebServerOptions {
	/** Bind hostname (default: "127.0.0.1" — loopback only) */
	readonly host?: string;
	/** TCP port (default: 4173; pass 0 for ephemeral port) */
	readonly port?: number;
	/** Maximum simultaneous PTY sessions (default: 8) */
	readonly maxSessions?: number;
	/** Optional command override (primarily for tests) */
	readonly spawnCommand?: readonly string[];
	/** Optional working directory for spawned TUI sessions */
	readonly cwd?: string;
}

export interface WebServerHandle {
	readonly url: string;
	readonly host: string;
	readonly port: number;
	readonly token: string;
	readonly activeSessions: () => number;
	stop: () => Promise<void>;
}

interface WsSessionData {
	readonly cols: number;
	readonly rows: number;
}

interface ActivePtySession {
	proc: Bun.Subprocess;
	killTimer?: ReturnType<typeof setTimeout>;
	closing: boolean;
}

const DEFAULT_COLS = 120;
const DEFAULT_ROWS = 36;
const MIN_COLS = 20;
const MAX_COLS = 500;
const MIN_ROWS = 8;
const MAX_ROWS = 200;

const SECURITY_HEADERS: Record<string, string> = {
	"X-Content-Type-Options": "nosniff",
	"X-Frame-Options": "SAMEORIGIN",
	"Referrer-Policy": "no-referrer",
	"Content-Security-Policy":
		"default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws: wss:; img-src 'self' data: blob:; font-src 'self' data:;",
};

const STRIPPED_TERMINAL_ENV_KEYS = [
	"KITTY_WINDOW_ID",
	"WT_SESSION",
	"ITERM_SESSION_ID",
	"KONSOLE_VERSION",
	"GHOSTTY_RESOURCES_DIR",
	"GHOSTTY_BIN_DIR",
	"VSCODE_IPC_HOOK_CLI",
	"TERMINOLOGY",
] as const;

export function clampCols(value: unknown): number {
	const n = typeof value === "number" ? value : Number(value);
	if (!Number.isFinite(n)) return DEFAULT_COLS;
	return Math.max(MIN_COLS, Math.min(MAX_COLS, Math.trunc(n)));
}

export function clampRows(value: unknown): number {
	const n = typeof value === "number" ? value : Number(value);
	if (!Number.isFinite(n)) return DEFAULT_ROWS;
	return Math.max(MIN_ROWS, Math.min(MAX_ROWS, Math.trunc(n)));
}

export function tokensEqual(provided: string | null, expected: string): boolean {
	if (!provided || provided.length !== expected.length) return false;
	const a = Buffer.from(provided, "utf8");
	const b = Buffer.from(expected, "utf8");
	if (a.length !== b.length) return false;
	return timingSafeEqual(a, b);
}

/**
 * Validate WebSocket upgrade Origin header against the server's bound host/port.
 * Allows omitting `Origin` (non-browser WebSocket clients like tests) and
 * accepts matching loopback origins (`127.0.0.1`, `localhost`, `[::1]`, or the
 * configured `host`) on the exact bound port.
 */
export function isAllowedOrigin(
	originHeader: string | null,
	boundHost: string,
	boundPort: number,
): boolean {
	if (!originHeader) return true;
	let parsed: URL;
	try {
		parsed = new URL(originHeader);
	} catch {
		return false;
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
	const originPort = parsed.port
		? Number(parsed.port)
		: parsed.protocol === "https:"
			? 443
			: 80;
	if (originPort !== boundPort) return false;

	const host = parsed.hostname.toLowerCase();
	const target = boundHost.toLowerCase();
	if (host === target) return true;
	const loopback = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
	if (loopback.has(target) && loopback.has(host)) return true;
	return false;
}

export function resolveDefaultTuiCommand(): string[] {
	const compiled =
		typeof __AEROTUI_COMPILED__ !== "undefined" && __AEROTUI_COMPILED__ === true;
	if (compiled) {
		// Re-exec the compiled AeroTUI binary with no args -> launches the TUI directly
		return [process.execPath];
	}
	const entry = resolve(import.meta.dir, "../index.tsx");
	return [process.execPath, "run", entry];
}

export function buildWebPtyEnv(baseEnv: NodeJS.ProcessEnv = process.env): Record<string, string> {
	const env: Record<string, string> = {};
	for (const [key, value] of Object.entries(baseEnv)) {
		if (value !== undefined) env[key] = value;
	}
	for (const key of STRIPPED_TERMINAL_ENV_KEYS) {
		delete env[key];
	}
	env.TERM = "xterm-256color";
	env.COLORTERM = "truecolor";
	env.TERM_PROGRAM = "aerotui-web";
	env.AEROTUI_WEB = "1";
	return env;
}

export function startWebServer(options: WebServerOptions = {}): WebServerHandle {
	const host = options.host ?? "127.0.0.1";
	const requestedPort = options.port ?? 4173;
	const maxSessions = options.maxSessions ?? 8;
	const token = randomBytes(24).toString("hex");
	const htmlBody = renderWebClientHtml({
		version: AEROTUI_VERSION_LABEL,
		token,
	});
	const spawnCmd = options.spawnCommand ? [...options.spawnCommand] : resolveDefaultTuiCommand();
	const cwd = options.cwd ?? process.cwd();

	const sessions = new Map<Bun.ServerWebSocket<WsSessionData>, ActivePtySession>();

	function terminateSession(
		ws: Bun.ServerWebSocket<WsSessionData>,
		session: ActivePtySession | undefined,
	): void {
		if (!session || session.closing) return;
		session.closing = true;
		if (session.killTimer) {
			clearTimeout(session.killTimer);
			session.killTimer = undefined;
		}
		try {
			session.proc.kill("SIGTERM");
		} catch {
			/* process already exited */
		}
		session.killTimer = setTimeout(() => {
			try {
				session.proc.kill("SIGKILL");
			} catch {
				/* already exited */
			}
			try {
				session.proc.terminal?.close();
			} catch {
				/* ignore */
			}
		}, 1500);
		session.proc.exited
			.finally(() => {
				if (session.killTimer) {
					clearTimeout(session.killTimer);
					session.killTimer = undefined;
				}
				try {
					session.proc.terminal?.close();
				} catch {
					/* ignore */
				}
				if (sessions.get(ws) === session) {
					sessions.delete(ws);
				}
			})
			.catch(() => {});
	}

	function spawnPtyForSocket(
		ws: Bun.ServerWebSocket<WsSessionData>,
		cols: number,
		rows: number,
	): void {
		const previous = sessions.get(ws);
		if (previous) {
			terminateSession(ws, previous);
		}

		const proc = Bun.spawn(spawnCmd, {
			cwd,
			env: buildWebPtyEnv(),
			terminal: {
				cols,
				rows,
				name: "xterm-256color",
				data(_term, chunk) {
					if (ws.readyState === 1) {
						ws.sendBinary(chunk);
					}
				},
			},
		});

		const session: ActivePtySession = { proc, closing: false };
		sessions.set(ws, session);

		proc.exited
			.then((code) => {
				if (sessions.get(ws) === session) {
					sessions.delete(ws);
				}
				if (!session.closing && ws.readyState === 1) {
					ws.sendText(JSON.stringify({ type: "exit", code }));
				}
			})
			.catch(() => {});
	}

	let boundPort = requestedPort;

	const server = Bun.serve<WsSessionData>({
		hostname: host,
		port: requestedPort,
		fetch(req, srv) {
			const url = new URL(req.url);

			if (url.pathname === "/ws") {
				const providedToken = url.searchParams.get("token");
				if (!tokensEqual(providedToken, token)) {
					return new Response("Unauthorized", { status: 401, headers: SECURITY_HEADERS });
				}
				if (!isAllowedOrigin(req.headers.get("origin"), host, boundPort)) {
					return new Response("Forbidden origin", { status: 403, headers: SECURITY_HEADERS });
				}
				if (sessions.size >= maxSessions) {
					return new Response("Too many active terminal sessions", {
						status: 429,
						headers: SECURITY_HEADERS,
					});
				}
				const cols = clampCols(url.searchParams.get("cols"));
				const rows = clampRows(url.searchParams.get("rows"));
				if (srv.upgrade(req, { data: { cols, rows } })) {
					return undefined;
				}
				return new Response("WebSocket upgrade failed", {
					status: 400,
					headers: SECURITY_HEADERS,
				});
			}

			if (url.pathname === "/health") {
				return Response.json(
					{
						ok: true,
						version: AEROTUI_VERSION_LABEL,
						activeSessions: sessions.size,
					},
					{ headers: SECURITY_HEADERS },
				);
			}

			if (url.pathname === "/assets/xterm.js") {
				return new Response(Bun.file(xtermJsPath), {
					headers: {
						...SECURITY_HEADERS,
						"Content-Type": "application/javascript; charset=utf-8",
						"Cache-Control": "public, max-age=3600",
					},
				});
			}

			if (url.pathname === "/assets/addon-fit.js") {
				return new Response(Bun.file(xtermFitJsPath), {
					headers: {
						...SECURITY_HEADERS,
						"Content-Type": "application/javascript; charset=utf-8",
						"Cache-Control": "public, max-age=3600",
					},
				});
			}

			if (url.pathname === "/assets/addon-image.js") {
				return new Response(Bun.file(xtermImageJsPath), {
					headers: {
						...SECURITY_HEADERS,
						"Content-Type": "application/javascript; charset=utf-8",
						"Cache-Control": "public, max-age=3600",
					},
				});
			}

			if (url.pathname === "/assets/xterm.css") {
				return new Response(Bun.file(xtermCssPath), {
					headers: {
						...SECURITY_HEADERS,
						"Content-Type": "text/css; charset=utf-8",
						"Cache-Control": "public, max-age=3600",
					},
				});
			}

			if (url.pathname === "/" || url.pathname === "/index.html") {
				return new Response(htmlBody, {
					headers: {
						...SECURITY_HEADERS,
						"Content-Type": "text/html; charset=utf-8",
						"Cache-Control": "no-store",
					},
				});
			}

			return new Response("Not Found", { status: 404, headers: SECURITY_HEADERS });
		},
		websocket: {
			open(ws) {
				spawnPtyForSocket(ws, ws.data.cols, ws.data.rows);
			},
			message(ws, raw) {
				const session = sessions.get(ws);
				const text = typeof raw === "string" ? raw : new TextDecoder().decode(raw);
				let parsed: { type?: string; data?: unknown; cols?: unknown; rows?: unknown };
				try {
					parsed = JSON.parse(text);
				} catch {
					return;
				}
				if (parsed.type === "input" && typeof parsed.data === "string") {
					session?.proc.terminal?.write(parsed.data);
				} else if (parsed.type === "resize") {
					const cols = clampCols(parsed.cols);
					const rows = clampRows(parsed.rows);
					session?.proc.terminal?.resize(cols, rows);
				} else if (parsed.type === "restart") {
					spawnPtyForSocket(ws, ws.data.cols, ws.data.rows);
				}
			},
			close(ws) {
				terminateSession(ws, sessions.get(ws));
			},
		},
	});

	boundPort = server.port ?? requestedPort;
	const displayHost = host === "0.0.0.0" ? "127.0.0.1" : host;
	const url = `http://${displayHost}:${boundPort}`;

	return {
		url,
		host,
		port: boundPort,
		token,
		activeSessions: () => sessions.size,
		async stop() {
			const pending: Promise<unknown>[] = [];
			for (const [ws, session] of [...sessions.entries()]) {
				terminateSession(ws, session);
				pending.push(session.proc.exited.catch(() => {}));
				try {
					ws.close(1001, "Server shutting down");
				} catch {
					/* already closed */
				}
			}
			server.stop(true);
			await Promise.allSettled(pending);
		},
	};
}
