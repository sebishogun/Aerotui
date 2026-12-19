/**
 * Tests for `aerotui --web` WebSocket PTY bridge (`src/web/server.ts` & `client-html.ts`):
 * - Auth token constant-time comparison and Origin CSWSH protection
 * - Offline bundled xterm.js / addon-fit / CSS serving (zero external CDNs)
 * - Security headers and stripped parent-terminal graphics env vars
 * - Live WebSocket <-> Bun.Terminal PTY input, resize, binary output, and clean teardown
 */

import { afterEach, describe, expect, test } from "bun:test";
import {
	buildWebPtyEnv,
	clampCols,
	clampRows,
	isAllowedOrigin,
	startWebServer,
	tokensEqual,
	type WebServerHandle,
} from "../../web/server";

let server: WebServerHandle | undefined;

afterEach(async () => {
	if (server) {
		await server.stop();
		server = undefined;
	}
});

describe("web terminal helpers & security guards", () => {
	test("clamps terminal dimensions safely", () => {
		expect(clampCols(120)).toBe(120);
		expect(clampCols(5)).toBe(20);
		expect(clampCols(9999)).toBe(500);
		expect(clampCols("bad")).toBe(120);
		expect(clampRows(36)).toBe(36);
		expect(clampRows(2)).toBe(8);
		expect(clampRows(999)).toBe(200);
		expect(clampRows(undefined)).toBe(36);
	});

	test("constant-time token validation rejects missing, short, and mismatched tokens", () => {
		const token = "a".repeat(48);
		expect(tokensEqual(token, token)).toBe(true);
		expect(tokensEqual(null, token)).toBe(false);
		expect(tokensEqual("short", token)).toBe(false);
		expect(tokensEqual(`${"a".repeat(47)}b`, token)).toBe(false);
	});

	test("Origin validation allows same-port loopback and blocks cross-site origins", () => {
		expect(isAllowedOrigin(null, "127.0.0.1", 4173)).toBe(true);
		expect(isAllowedOrigin("http://127.0.0.1:4173", "127.0.0.1", 4173)).toBe(true);
		expect(isAllowedOrigin("http://localhost:4173", "127.0.0.1", 4173)).toBe(true);
		expect(isAllowedOrigin("http://127.0.0.1:9999", "127.0.0.1", 4173)).toBe(false);
		expect(isAllowedOrigin("https://evil.example:4173", "127.0.0.1", 4173)).toBe(false);
		expect(isAllowedOrigin("not-a-url", "127.0.0.1", 4173)).toBe(false);
	});

	test("buildWebPtyEnv strips host graphics env vars and sets AEROTUI_WEB=1", () => {
		const env = buildWebPtyEnv({
			PATH: "/usr/bin",
			KITTY_WINDOW_ID: "42",
			WT_SESSION: "win-1",
			GHOSTTY_RESOURCES_DIR: "/opt/ghostty",
			TERM_PROGRAM: "ghostty",
		});
		expect(env.KITTY_WINDOW_ID).toBeUndefined();
		expect(env.WT_SESSION).toBeUndefined();
		expect(env.GHOSTTY_RESOURCES_DIR).toBeUndefined();
		expect(env.TERM).toBe("xterm-256color");
		expect(env.COLORTERM).toBe("truecolor");
		expect(env.TERM_PROGRAM).toBe("aerotui-web");
		expect(env.AEROTUI_WEB).toBe("1");
	});
});

describe("web terminal HTTP & WebSocket PTY bridge", () => {
	test("serves offline HTML shell, bundled xterm assets, healthcheck, and enforces WS auth/origin", async () => {
		server = startWebServer({ port: 0, spawnCommand: ["/bin/sh", "-c", "cat"] });

		// Index HTML is offline (zero CDN URLs) and carries CSP + embedded token
		const indexRes = await fetch(server.url);
		expect(indexRes.status).toBe(200);
		expect(indexRes.headers.get("x-content-type-options")).toBe("nosniff");
		const csp = indexRes.headers.get("content-security-policy") ?? "";
		expect(csp).toContain("default-src 'self'");
		expect(csp).toContain("'wasm-unsafe-eval'");
		expect(csp).not.toContain("'unsafe-eval'");
		expect(csp).toContain("img-src 'self' data: blob:");
		const html = await indexRes.text();
		expect(html).toContain("/assets/xterm.js");
		expect(html).toContain("/assets/addon-fit.js");
		expect(html).toContain("/assets/addon-image.js");
		expect(html).toContain("/assets/xterm.css");
		expect(html).toContain("ImageAddon");
		expect(html).toContain(server.token);
		expect(html).not.toMatch(/https?:\/\/cdn\./i);

		// Bundled local assets all return HTTP 200
		for (const asset of [
			"/assets/xterm.js",
			"/assets/addon-fit.js",
			"/assets/addon-image.js",
			"/assets/xterm.css",
		]) {
			const res = await fetch(`${server.url}${asset}`);
			expect(res.status).toBe(200);
			expect((await res.text()).length).toBeGreaterThan(500);
		}

		// Health endpoint reports zero sessions cleanly
		const healthRes = await fetch(`${server.url}/health`);
		expect(healthRes.status).toBe(200);
		const health = (await healthRes.json()) as { ok: boolean; activeSessions: number };
		expect(health.ok).toBe(true);
		expect(health.activeSessions).toBe(0);

		// WebSocket upgrade rejects missing/wrong token and cross-site Origin
		const unauth = await fetch(`${server.url}/ws`);
		expect(unauth.status).toBe(401);
		const wrongToken = await fetch(`${server.url}/ws?token=deadbeef`);
		expect(wrongToken.status).toBe(401);
		const badOrigin = await fetch(`${server.url}/ws?token=${server.token}`, {
			headers: { Origin: "https://evil.example" },
		});
		expect(badOrigin.status).toBe(403);
	});

	test("bridges WebSocket input, resize, binary PTY output, and exit cleanly", async () => {
		server = startWebServer({
			port: 0,
			spawnCommand: [
				"/bin/sh",
				"-c",
				'stty -echo; read line; echo "ECHO:$line"; stty size; exit 0',
			],
		});

		const wsUrl = `ws://127.0.0.1:${server.port}/ws?token=${server.token}&cols=100&rows=30`;
		const decoder = new TextDecoder();
		let output = "";

		const exitCode = await new Promise<number | null>((resolveDone, rejectDone) => {
			const timeout = setTimeout(
				() => rejectDone(new Error(`Timed out waiting for PTY output; got: ${JSON.stringify(output)}`)),
				8000,
			);
			const ws = new WebSocket(wsUrl);
			ws.binaryType = "arraybuffer";

			ws.addEventListener("open", () => {
				ws.send(JSON.stringify({ type: "resize", cols: 112, rows: 34 }));
				ws.send(JSON.stringify({ type: "input", data: "hello-aerotui\r" }));
			});

			ws.addEventListener("message", (event) => {
				if (event.data instanceof ArrayBuffer) {
					output += decoder.decode(new Uint8Array(event.data), { stream: true });
				} else if (typeof event.data === "string") {
					const msg = JSON.parse(event.data) as { type?: string; code?: number };
					if (msg.type === "exit") {
						clearTimeout(timeout);
						ws.close();
						resolveDone(msg.code ?? null);
					}
				}
			});

			ws.addEventListener("error", (err) => {
				clearTimeout(timeout);
				rejectDone(err);
			});
		});

		expect(output).toContain("ECHO:hello-aerotui");
		expect(output).toContain("34 112");
		expect(exitCode).toBe(0);

		// Give exit cleanup a tick and confirm activeSessions returns to 0
		await new Promise((r) => setTimeout(r, 80));
		expect(server.activeSessions()).toBe(0);
	}, 15_000);

	test("boots real AeroTUI TUI inside WebSocket PTY and streams live UI + inline pixel graphics", async () => {
		server = startWebServer({ port: 0 });
		const wsUrl = `ws://127.0.0.1:${server.port}/ws?token=${server.token}&cols=120&rows=36`;
		const decoder = new TextDecoder();
		let output = "";

		await new Promise<void>((resolveDone, rejectDone) => {
			let sentNav = false;
			const timeout = setTimeout(
				() => rejectDone(new Error(`Timed out waiting for AeroTUI render + pixel graphics; received ${output.length} chars`)),
				15_000,
			);
			const ws = new WebSocket(wsUrl);
			ws.binaryType = "arraybuffer";

			ws.addEventListener("message", (event) => {
				if (event.data instanceof ArrayBuffer) {
					output += decoder.decode(new Uint8Array(event.data), { stream: true });
					// Once the shell renders, send Escape + "1" so both fresh-HOME runs
					// (first-run Welcome overlay) and developer machines (restored non-Airfoils tab)
					// land on [1] Airfoils and emit an OSC 1337 inline PNG airfoil preview.
					if (!sentNav && output.includes("Airfoils") && output.includes("Analysis")) {
						sentNav = true;
						setTimeout(() => {
							if (ws.readyState === WebSocket.OPEN) {
								ws.send(JSON.stringify({ type: "input", data: "\x1b" }));
								setTimeout(() => {
									if (ws.readyState === WebSocket.OPEN) {
										ws.send(JSON.stringify({ type: "input", data: "1" }));
									}
								}, 150);
							}
						}, 150);
					}
					if (
						output.includes("Airfoils") &&
						output.includes("Analysis") &&
						output.includes("\x1b]1337;File=inline=1;size=")
					) {
						clearTimeout(timeout);
						ws.close();
						resolveDone();
					}
				}
			});

			ws.addEventListener("error", (err) => {
				clearTimeout(timeout);
				rejectDone(err);
			});
		});

		expect(output).toContain("Airfoils");
		expect(output).toContain("Analysis");
		expect(output).toContain("\x1b]1337;File=inline=1;size=");

		// Ensure closing WS terminates the spawned TUI session cleanly
		for (let i = 0; i < 30 && server.activeSessions() > 0; i++) {
			await new Promise((r) => setTimeout(r, 100));
		}
		expect(server.activeSessions()).toBe(0);
	}, 20_000);
});
