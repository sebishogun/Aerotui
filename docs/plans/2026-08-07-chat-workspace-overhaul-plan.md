# Chat & Workspace Overhaul Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Overhaul the Chat tab into an opencode-style conversation with embedded VSP model before/after pairs and diff artifacts, a right-hand Workspace panel (live model, evolution filmstrip, shortcut buttons, GUI escape hatch), restorable design history, toggleable timestamps, and compressed scrollback with full-history search.

> **Status (2026-08-07):** Tasks 1-12 **shipped** on `feat/chat-workspace` (gate green: typecheck clean, 1395 tests pass, biome clean; docs in `docs/api/chat-api.md`). Tasks 13 (golden tests) and 14 (toolchain audit) **pending**. Shipped commit shas are listed per task below.

**Architecture:** A shared artifact pipeline (`src/chat/artifacts.ts`) captures a workspace snapshot before each agent turn (git diff + VSP model render) and after (rendered before/after pair + diff block). Artifacts attach to assistant messages, render inline in the stream, and are collected into an evolution filmstrip + live Workspace panel in the chat's right column. Older messages are zlib-compressed in the session store and decompressed lazily on scroll/search. Design doc: `docs/plans/2026-08-07-chat-workspace-overhaul-design.md`.

**Tech Stack:** TypeScript, SolidJS, OpenTUI (@opentui/solid), Bun, node:zlib, the existing kitty/mesh renderers, `git` via spawnSync.

**Conventions:** Follow existing patterns (stores via `createStore` in `src/tui/stores/appStore.ts`, panels as functions in `src/tui/tabs/*.tsx`, `useGuardedKeyboard`). Gate: `bun run typecheck`, `bun test`, `bunx biome check`. Commit after every task.

---

### Task 1: Artifact types + capture pipeline core — ✅ shipped

**Commits:** `d4d4581a` (feat) · `d16d5d52` (fix: field wording, reuse DiffLine)

**Files:**
- Create: `src/chat/artifacts.ts`
- Create: `src/__tests__/chat/artifacts.test.ts`

**Step 1: Write the failing test**

```ts
// src/__tests__/chat/artifacts.test.ts
import { describe, expect, test } from "bun:test";
import { compressText, decompressText, type ChatArtifact } from "../../chat/artifacts";

describe("artifact text compression", () => {
	test("round-trips", () => {
		const text = "alpha beta ".repeat(200);
		const c = compressText(text);
		expect(c.length).toBeLessThan(text.length); // actually compresses
		expect(decompressText(c)).toBe(text);
	});
	test("handles empty", () => {
		expect(decompressText(compressText(""))).toBe("");
	});
});
```

**Step 2: Run it to verify it fails**

Run: `bun test src/__tests__/chat/artifacts.test.ts`
Expected: FAIL — module not found.

**Step 3: Implement**

```ts
// src/chat/artifacts.ts
import { deflateSync, inflateSync } from "node:zlib";

export interface ChatArtifactModelState {
	kind: "model";
	/** Base64 zlib-compressed small PNG (~420×160) of the model AT THIS STATE. */
	png: string;
	/** Captured at: pre-turn (before) or post-turn (after). */
	stage: "initial" | "before" | "after";
	/** Epoch ms of the capture. */
	at: number;
	/** Parametric definition when the state was built through a designer. */
	parametric?: unknown;
	/** Gzipped session .vsp3 copy (base64) — uniform restore path. */
	vsp3?: string;
	label?: string;
}
export interface ChatArtifactDiff {
	kind: "diff";
	title: string;
	lines: Array<{ text: string; fg: string }>;
	at: number;
}
export type ChatArtifact = ChatArtifactModelState | ChatArtifactDiff;

/** zlib-compress a string to base64 (memory scrollback + .vsp3 copies). */
export function compressText(text: string): string {
	return deflateSync(Buffer.from(text, "utf8"), { level: 6 }).toString("base64");
}
/** Inflate a compressText() payload. */
export function decompressText(payload: string): string {
	return inflateSync(Buffer.from(payload, "base64")).toString("utf8");
}
```

**Step 4: Run tests to verify they pass**

Run: `bun test src/__tests__/chat/artifacts.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/chat/artifacts.ts src/__tests__/chat/artifacts.test.ts
git commit -m "feat(chat): artifact types + text compression primitives"
```

---

### Task 2: Workspace snapshot + capture (git diff + model fingerprint) — ✅ shipped

**Commits:** `9a0fbbd6` (feat) · `8d5c1962` (fix: porcelain `-z` parsing, portable snapshot test) · `b86e20b3` (capture contract: gzipped `.vsp3` session copies for restore)

**Files:**
- Modify: `src/chat/artifacts.ts`
- Modify: `src/__tests__/chat/artifacts.test.ts`

**Step 1: Write the failing test**

```ts
test("workspace snapshot fingerprint is stable for identical state", async () => {
	const a = await snapshotWorkspace("/tmp/opencode/gitsnap-test");
	const b = await snapshotWorkspace("/tmp/opencode/gitsnap-test");
	expect(a.gitChanged).toBe(false);
	expect(JSON.stringify(a)).toBe(JSON.stringify(b));
});
```

(Setup: create a temp git repo in the test's beforeAll with one committed file; leave the tree clean.)

**Step 2: Run to verify it fails** — `bun test src/__tests__/chat/artifacts.test.ts` → FAIL (no snapshotWorkspace).

**Step 3: Implement** — append to `src/chat/artifacts.ts`:

```ts
import { spawnSync } from "node:child_process";

export interface WorkspaceSnapshot {
	gitChanged: boolean;
	/** Paths changed since HEAD (from git status --porcelain). */
	changedFiles: string[];
	/** VSP session model fingerprint (mtime + size) or null. */
	vspFingerprint: string | null;
}

export function snapshotWorkspace(workspacePath = process.cwd()): WorkspaceSnapshot {
	let changedFiles: string[] = [];
	try {
		const r = spawnSync("git", ["status", "--porcelain"], { cwd: workspacePath, encoding: "utf8" });
		if (r.status === 0) {
			changedFiles = r.stdout.split("\n").filter(Boolean).map((l) => l.slice(3));
		}
	} catch { /* not a repo */ }
	let vspFingerprint: string | null = null;
	try {
		const { existsSync, statSync } = await import("node:fs"); // no — sync below
	} catch { /* ignore */ }
	return { gitChanged: changedFiles.length > 0, changedFiles, vspFingerprint };
}
```

(Use `existsSync`/`statSync` from `node:fs` imported at top of the file; fingerprint = `${mtimeMs}:${size}` of `~/.aerotui/aerotui-vsp-session.vsp3` via `getDataDir()`.)

**Step 4: Run tests** — PASS.

**Step 5: Commit**

```bash
git add src/chat/artifacts.ts src/__tests__/chat/artifacts.test.ts
git commit -m "feat(chat): workspace snapshot (git changed files + VSP fingerprint)"
```

---

### Task 3: Model render-to-PNG for artifacts — ✅ shipped

**Commits:** `e4ceba08` (feat) · `9c990f6e` (docs: plain base64 PNG, not zlib-wrapped)

**Files:**
- Modify: `src/chat/artifacts.ts`
- Modify: `src/__tests__/chat/artifacts.test.ts`

**Step 1: failing test**

```ts
test("renderModelPreview produces a small non-empty PNG", () => {
	const buf = renderModelPreview([{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }] as Triangle[]);
	expect(buf.length).toBeGreaterThan(100);
	expect(Buffer.from(buf, "base64").subarray(1, 4).toString()).toBe("PNG");
});
```

**Step 2: fail** — no `renderModelPreview`.

**Step 3: implement** — reuse the existing mesh raster path. Inspect `src/visualization/mesh-raster.ts` and `src/visualization/gpu-renderer.ts` for the function KittySceneImage uses to turn `Triangle[]` (or positions) into a pixel buffer; add:

```ts
import type { Triangle } from "../visualization/stl-wireframe";
import { renderMeshGPU } from "../visualization/gpu-renderer";

/** Render model triangles to a small PNG (base64) for chat artifacts. */
export async function renderModelPreview(triangles: Triangle[], width = 420, height = 160): Promise<string> {
	const { renderMeshGPU } = await import("../visualization/gpu-renderer");
	// Follow the KittySceneImage path: positions → GpuMesh → renderMeshGPU → PNG buffer.
	// Encode via png-encoder or the renderer's own buffer → base64.
}
```

(Read `src/tui/components/KittySceneImage.tsx` to mirror exactly how it renders triangles to a buffer; the goal is the same pixels, smaller.)

**Step 4: run — PASS.** If the renderer requires a WebGPU/kitty context, fall back to `src/visualization/mesh-raster.ts`'s pure rasterizer (`renderMeshToRGBA` if it exists) and PNG-encode with `src/visualization/png-encoder.ts`.

**Step 5: commit.**

---

### Task 4: Capture before/after artifacts around a turn — ✅ shipped

**Commits:** `01baccf3`

**Files:**
- Modify: `src/chat/artifacts.ts`
- Modify: `src/__tests__/chat/artifacts.test.ts`

**Step 1: failing test**

```ts
test("captureArtifacts marks the model state as before/after", async () => {
	const before = await snapshotWorkspace(testDir);
	const arts = await captureArtifacts(before, {
		changedFiles: ["a.txt"],
		diffLines: [{ text: "+new", fg: "#22dd77" }],
		modelAfter: [/* triangles */],
		vspChanged: true,
	});
	expect(arts.some((a) => a.kind === "diff")).toBe(true);
	expect(arts.some((a) => a.kind === "model" && a.stage === "after")).toBe(true);
});
```

**Step 2: fail.**
**Step 3: implement** — `captureArtifacts(before: WorkspaceSnapshot, turn: { changedFiles, diffLines, modelTrisAfter, vspChanged })` returns `ChatArtifact[]`: a `diff` artifact when files changed; a `model` artifact when vspChanged (stage "after"; if `before` had a model render, the caller attaches the before as a sibling with stage "before" — the pipeline API returns `{ after, before? }` for the model pair).
**Step 4: run — PASS.**
**Step 5: commit.**

---

### Task 5: ChatMessage.artifacts + session store integration — ✅ shipped

**Commits:** `bdf7c4d9` (feat, incl. VSP triangle mirror) · `db3d046e` (fix: attach artifacts before push — store-proxy-safe; gate git diff; drop dead action)

**Files:**
- Modify: `src/core/types.ts` (ChatMessage gains `artifacts?: ChatArtifact[]`)
- Modify: `src/tui/stores/appStore.ts` (chat state: `chatArtifactsDir`, `chatShowTimestamps`, `chatLastModelTriangles`)
- Modify: `src/tui/tabs/ChatTab.tsx` (handleSend: snapshot before, capture after, attach to the assistant message)

**Step 1: failing test**

```ts
// src/__tests__/tui/chat-artifacts-store.test.ts
test("assistant message carries artifacts after a turn", () => {
	// drive the store helper attachArtifacts(message, artifacts)
	const m = attachArtifacts(baseAssistantMessage(), [diffArtifact]);
	expect(m.artifacts?.[0].kind).toBe("diff");
});
```

**Step 2: fail.**
**Step 3: implement**: `attachArtifacts` helper in artifacts.ts; `handleSend` wraps the agent/LLM call: `const before = snapshotWorkspace(); const beforeModel = state.chatLastModelTriangles;` … onComplete: capture after, `setChatLastModelTriangles(modelTris)`, attach. VSP triangles mirroring: `src/tui/tabs/VSPTab.tsx` `setModelTris` call sites also call a new `publishModelTriangles(tris)` store action so the chat can render without the VSP tab.
**Step 4: run — PASS.**
**Step 5: commit.**

---

### Task 6: Bubble overhaul + artifact rendering in the stream — ✅ shipped

**Commits:** `f721ecc7` (feat) · `b9fb8ad3` (fix: clamp scaleRGBA on upscale, shrink artifact pair to fit narrow panels)

**Files:**
- Modify: `src/tui/tabs/ChatTab.tsx` (MessageBubble, MarkdownText area, streaming state)
- Create: `src/tui/components/ArtifactImage.tsx` (KittyPlotImage-backed inline image)
- Create: `src/tui/components/ArtifactDiffBlock.tsx` (bordered +/- block)

**Step 1: failing test** — component tests via `@opentui/solid`'s `testRender` if feasible; otherwise assert the pure helpers:
`artifactPairLabels(pair)` → `["◀ before", "after ▶"]`; diff block header `N files changed`.
**Step 2: fail.**
**Step 3: implement**: MessageBubble renders: meta row (author · model · time when `showTimestamps`), assistant block styling, `For` over `message.artifacts` → ArtifactImage (side-by-side box for before+after with labels) / ArtifactDiffBlock. Streaming indicator: keep "Thinking…" but styled to the new block.
**Step 4: run — PASS.**
**Step 5: commit.**

---

### Task 7: Workspace panel (live model, filmstrip, shortcuts) — ✅ shipped

**Commits:** `96b492bb` (feat) · `ba4c0fdf` (fix: thumbnails above paint floor, no temp leak on restore, payload-rich dedup ties)

**Files:**
- Modify: `src/tui/tabs/ChatTab.tsx` (ResultsPanel: add `Workspace` section/tab)
- Modify: `src/chat/artifacts.ts` (filmstrip query helpers: `listArtifactStates()`)

**Step 1: failing test**

```ts
test("listArtifactStates orders by capture time and dedupes identical fingerprints", () => {
	const states = listArtifactStates(fixtureDir);
	expect(states.map((s) => s.at)).toEqual([...states.map((s) => s.at)].sort((a, b) => a - b));
});
```

**Step 2: fail.**
**Step 3: implement**: Workspace section = live KittySceneImage of `state.chatLastModelTriangles` + filmstrip row (clickable thumbs → restore per design section 3) + shortcut buttons (`analyze`/`polar`/`vsp status`/`refresh`/`open in VSP GUI` — the buttons run the equivalent store actions or `:command`s). Restore: parametric → open the designer preloaded; file-only → publish `.vsp3` copy back + `setActiveTab("vsp")` + Model view.
**Step 4: run — PASS.**
**Step 5: commit.**

---

### Task 8: Timestamps toggle — ✅ shipped

**Commits:** `950addcd`

**Files:**
- Modify: `src/tui/stores/appStore.ts` (`chatShowTimestamps`)
- Modify: `src/tui/tabs/ChatTab.tsx` (meta row shows time when enabled)
- Modify: `src/tui/components/CommandMode.tsx` (`:set timestamps on|off`)
- Modify: `src/tui/components/SettingsOverlay.tsx` (checkbox under chat)

**Step 1: failing test** — store toggle + `:set timestamps` parse.
**Step 2: fail.**
**Step 3: implement.**
**Step 4: run — PASS.**
**Step 5: commit.**

---

### Task 9: Compressed scrollback + lazy decompression — ✅ shipped

**Commits:** `d9287d4c` (feat) · `56631825` (test: real model artifact round-trip through scrollback compression)

**Files:**
- Modify: `src/tui/stores/appStore.ts` (chatMessages windowing: `chatCompressedOld: Record<string, string>` map id→zlib payload)
- Modify: `src/tui/tabs/ChatTab.tsx` (message list renders the decompressed window; scrolling near the top loads+inflates the previous batch)
- Modify: `src/chat/artifacts.ts` (export `compressText`/`decompressText` — already there)

**Step 1: failing test**

```ts
test("messages beyond the window are compressed and inflate back", () => {
	const { compressWindow, windowForView } = await import("../../chat/artifacts");
	const msgs = Array.from({ length: 150 }, (_, i) => ({ id: String(i), content: `msg ${i} `.repeat(20) }));
	const { visible, compressed } = compressWindow(msgs, 100);
	expect(visible.length).toBe(100);
	expect(Object.keys(compressed).length).toBe(50);
	expect(windowForView(visible, compressed, 0, 50).length).toBe(50);
});
```

**Step 2: fail.**
**Step 3: implement**: store keeps `chatMessages` (window) + `chatCompressedOld` (id → payload) + `chatOldestVisible`. Scroll-up handler in the message list inflates the previous batch into the window. Render a `…` marker while inflating (async `setTimeout(0)`).
**Step 4: run — PASS.**
**Step 5: commit.**

---

### Task 10: Full-history chat search — ✅ shipped

**Commits:** `06a1311a` (feat) · `588300d6` (fix: auto-select guard, scroll-to-match, cache eviction, window-shrink clamp)

**Files:**
- Modify: `src/tui/tabs/ChatTab.tsx` (`/` or `:chatsearch <q>` opens a small search overlay/box)
- Create: `src/chat/search.ts` (index over the decompressed history; debounced per keystroke; cached per session)

**Step 1: failing test**

```ts
test("search index finds a match deep in compressed history", () => {
	const { buildIndex, searchIndex } = await import("../../chat/search");
	const idx = buildIndex(longHistory());
	expect(searchIndex(idx, "needle")).toContain(120); // message id
});
```

**Step 2: fail.**
**Step 3: implement**: on first query, inflate the full history once (cached), build a per-session index (message id → text), debounce per keystroke, jump/scroll to matches.
**Step 4: run — PASS.**
**Step 5: commit.**

---

### Task 11: VSP triangles mirror + restore wiring — ✅ shipped

**Commits:** `9a6b0b4a` (feat) · `557d4f07` (test: parametric provenance pairing at the store level)

**Files:**
- Modify: `src/tui/stores/appStore.ts` (`publishModelTriangles`)
- Modify: `src/tui/tabs/VSPTab.tsx` (call `publishModelTriangles` from the `setModelTris` sites + GUI reload)
- Modify: `src/chat/artifacts.ts` (restore helpers: `restoreParametric`, `restoreVsp3`)

**Step 1: failing test** — `restoreParametric(def)` returns the correct `WingDefinition`; `restoreVsp3(gzPayload)` inflates to the original bytes.
**Step 2: fail.**
**Step 3: implement** (mirroring + restore glue; the designers' load-from-definition entry points already exist — reuse `handleBuildWing`/`handleBuildAircraft` shapes).
**Step 4: run — PASS.**
**Step 5: commit.**

---

### Task 12: Full-suite gate + docs — ✅ shipped

**Commits:** see the docs commit on `feat/chat-workspace` (gate: typecheck clean · 1395 tests pass · biome clean; docs: `docs/api/chat-api.md` + shipped markers on the plan/design docs + keybindings/commands/PANELS_GUIDE updates)

**Files:**
- Modify: `docs/api/` chat notes if present
- Modify: `docs/plans/2026-08-07-chat-workspace-overhaul-design.md` (mark shipped sections)

**Steps:**
1. `bun run typecheck` — expect clean.
2. `bun test` — expect all pass.
3. `bunx biome check .` — expect clean.
4. Manual smoke: launch `bun run src/index.tsx`, chat tab — new bubble styling, filmstrip renders after a VSP build, timestamps toggle works, `:chatsearch` finds an old message.
5. Commit: `git commit -m "feat(chat): workspace overhaul — artifacts, filmstrip, compressed scrollback, search"`

---

### Task 13: Golden tests — visual regression net over the overhauled surfaces — ⏳ pending

**Goal:** Lock in how the overhauled chat/workspace *looks* BEFORE the toolchain upgrade (Task 14), so a regression after upgrading fails with a precise frame-level diff ("which surface, which row").

**Approach:** The OpenTUI core renderer can render frames headless (its test harness isolates from the host terminal — see the 0.4.3 changelog "renderer: isolate tests"). Golden tests drive the app's real store + components through `@opentui/solid` `testRender` (or the core renderer directly), capture the resulting frame (text + attributes) at fixed size (e.g. 120×40), and compare against stored golden files (`tests/golden/*.golden`, plain text with attribute markers). Pure/deterministic: force ASCII fallback for images (deterministic), fixed terminal size, fixed test content fixtures.

**Files:**
- Create: `tests/golden/` fixtures + `.golden` snapshots (committed)
- Create: `tests/golden/renderFrame.ts` harness (size, content fixtures, capture, compare, `GOLDEN_UPDATE=1` to regenerate)
- Create: `src/__tests__/golden/chat-workspace.golden.test.ts` (or `tests/golden/` per repo convention — follow existing test layout)

**States to lock (minimum):**
1. Chat tab: message list with a user + assistant message, assistant carrying a model before/after artifact pair + a diff artifact — full bubble styling, meta row WITHOUT timestamps.
2. Same, WITH timestamps on (meta row shape).
3. Streaming state ("Thinking…" block) if renderable headless; otherwise skip with a note.
4. Workspace panel (Task 7): live model area + filmstrip + shortcut buttons, with an empty-model placeholder state.
5. Search overlay open with a match highlighted (Task 10), if renderable headless.
6. One non-chat tab (e.g. Airfoil tab baseline) — guards against harness-wide breakage being misread as chat regression.

**Step 1:** failing golden tests (no golden files yet → FAIL with the captured frame in the output).
**Step 2:** `GOLDEN_UPDATE=1` to bless the current frames as the baseline.
**Step 3:** commit goldens. Thereafter any frame change fails with the diff location.
**Step 4:** run the full suite — everything green.

---

### Task 14: Toolchain version audit — Bun + OpenTUI upgrade evaluation (RUNS AFTER GOLDEN TESTS) — ⏳ pending

**Context:** Installed: Bun 1.3.5 (latest 1.3.14), @opentui/core+solid 0.4.1 (latest 0.4.x = 0.4.5; newest release 0.5.1). The 0.5.1 release contains PNG fixes (trailing-whitespace tolerance, ICC profiles) that are directly relevant to the kitty/PNG artifact rendering in this overhaul. Task 13's goldens are the regression net: any visual breakage after the bump fails with a frame-level location.

**Steps:**
1. **Bun 1.3.5 → 1.3.14:** check `bun upgrade`, run the full suite + golden tests + `bun run typecheck`; expect zero code changes (patch releases). If green, commit the lockfile/version.
2. **OpenTUI 0.4.5 → 0.5.1 (evaluation, in this worktree):** read the 0.5.0 changelog for BREAKING changes; bump both packages, run `bun install`, full suite INCLUDING the Task 13 goldens, and a pty smoke drive of the TUI (tab cycling, chat input + vim mode + the new wrapping input, kitty image rendering in the VSP/airfoil views, mouse drag on 3D views). Specifically verify:
   - the proxied-store behavior (the Task 5 identity-replace lesson — any store semantics change),
   - `useKeyboard`/`usePaste`/`KeyEvent` semantics (vim input, paste),
   - PNG/kitty rendering (the 0.5.1 PNG fixes),
   - mouse props (`onMouseDown` on the VIM toggle).
3. **Decision gate:** if the suite + goldens + smoke pass, commit the bump (`chore(deps): bump @opentui to 0.5.1 + bun 1.3.14`). If 0.5.1 breaks something, the golden diff shows exactly where; revert to 0.4.5 and document the blocker (with the failing golden) in the commit message / plan — do NOT hold the overhaul on the upgrade.
