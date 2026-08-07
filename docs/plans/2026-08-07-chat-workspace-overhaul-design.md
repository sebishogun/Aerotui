# Chat & Workspace Overhaul — Design

**Date:** 2026-08-07
**Status:** Approved for planning
**Scope:** The Chat tab (center conversation, right Workspace panel) + an artifact pipeline shared with the VSP tab. Inspired by opencode's composer/conversation UI, adapted to AeroTUI's aero domain.

## Goals

1. Conversation area that looks and behaves like opencode: clean message blocks, embedded artifacts, streaming state.
2. The agent's *design work* becomes visible history: every VSP-model state the agent (or the user) creates is captured, rendered, and restorable from the chat.
3. A right-hand Workspace panel: live 3D model, evolution filmstrip, shortcut buttons, GUI escape hatch.
4. Long sessions stay cheap: compressed scrollback, lazy decompression, full-history search.
5. Timestamps on all messages, toggleable.

## Non-goals

- Changing the agent backends, prompts, or the MCP wiring.
- A new chat DB schema (chat.db stays text-only).
- Overhauling the Airfoils/Analysis/Design tab UIs (only the VSP integration points listed below).

## Architecture

### 1. Artifact capture pipeline (`src/chat/artifacts.ts`, new)

Shared by the stream, the filmstrip, and restore.

```
snapshotWorkspace() → WorkspaceSnapshot
  - git: changed-file list + `git diff` text (via existing getGitDiff/colorizeDiff)
  - vsp: fingerprint (VSP_TEMP_MODEL_PATH mtime + triangle count)
  - vsp render: small PNG (~420×160) of the current modelTris via the existing
    kitty/mesh renderers (the path KittySceneImage already uses)

captureArtifacts(snapshot) → ChatArtifact[]
  - model changed  → { kind: "model", before?: Png, after: Png, label }
  - files changed  → { kind: "diff", title, diff: DiffLine[] }
```

- `ChatMessage` gains `artifacts?: ChatArtifact[]` (in-memory + persisted as a JSON sidecar reference; never inline in chat.db).
- Every captured state also stores:
  - `parametric?: WingDefinition | AircraftPreset` (when the state was built through a designer),
  - `vsp3?: gzipped copy of the session .vsp3` (uniform restore path; XML gzips ~10×).

### 2. Conversation stream (opencode-style)

- Message bubbles: assistant = bordered block with soft background + meta row (author · model · time); user = plain, aligned differently.
- **Model artifacts**: when a turn changed the VSP model, the assistant message embeds `◀ before / after ▶` side by side (labels + time), rendered inline via a small `ArtifactImage` component (reuses KittyPlotImage buffer path). First render = single "initial" image.
- **Diff artifacts**: bordered `+/-` block (colorizeDiff palette) with an "N files changed" header.
- Streaming: subtle "working" state on the active turn; tool-call names stay as status text.

### 3. Right-panel Workspace view

Results panel tabs become `Context · Workspace · History`.

- **Live model image**: the current VSP model, re-rendered on tab/panel visits (mirrors `setModelTris` into the store so the chat can render it without the VSP tab mounted).
- **Evolution filmstrip**: horizontal, scrollable strip of every captured model state (thumbs in order). Click:
  - parametric state → VSP tab + Wing/Aircraft Designer preloaded with that definition (edit menu),
  - file-only state → VSP tab Model view with the `.vsp3` restored as the session model.
- **Shortcut buttons** (clickable, send the matching `:command`): `analyze` · `polar` · `vsp status` · `refresh` · `open in OpenVSP GUI` (launches the GUI with the current/selected state's `.vsp3` — reuses the existing `o`/GUI-launch path).

### 4. Compressed scrollback & search

- **At rest**: the in-memory session keeps a visible window (~last 100 messages) decompressed; older messages are zlib-compressed per message (`deflateSync`, same zlib the kitty encoder uses).
- **On scroll**: the previous batch decompresses on demand (async, brief `…` marker), keeping the window around the viewport.
- **Search**: debounced per keystroke, cached per session; on first query the full history is decompressed (deliberate full cost) to build the index; results jump/scroll to matches with the surrounding window.
- chat.db remains plain text (SQLite rows are cheap; memory pressure is the in-session history, which is what we compress).

### 5. Timestamps toggle

- `showTimestamps` store setting: `:set timestamps on|off` + SettingsOverlay checkbox + a key in the chat header.
- Applies to every message meta row and the artifact labels. Default off (clean opencode look).

### 6. Cost & storage

| Item | At rest | Cap |
|---|---|---|
| Message text (old) | zlib in memory | session window + compressed tail |
| Thumb PNGs | already compressed | ~100/session in `~/.aerotui/chat-artifacts/<session>/` |
| `.vsp3` state copies | gzipped in artifacts dir | ~100/session (bounded) |
| Parametric definitions | plain JSON (small) | on the artifact |
| chat.db | plain text | unchanged |

Artifacts survive restarts (sidecar dir); chat.db stays the source of truth for text.

## Integration points (existing code to reuse)

- `getGitDiff` / `colorizeDiff` (`src/core/git-diff.ts`) — diff capture + coloring.
- KittySceneImage/KittyPlotImage + the mesh/kitty renderers — model rendering + inline images.
- `setModelTris` / VSP session (`VSP_TEMP_MODEL_PATH`) — model state; mirror triangles into the store for the Workspace panel.
- Wing/Aircraft Designer + `vspService` GUI launch — restore + "open in GUI".
- `deflateSync`/`inflateSync` (node:zlib) — compression (same lib as the kitty encoder).
- `:set` command infrastructure + SettingsOverlay — timestamps toggle.

## Testing

- Unit: artifact capture (git snapshot/diff delta, model fingerprint), compression round-trip, filmstrip ordering/restore mapping, timestamps toggle state, search index over compressed history.
- Manual: headless agent turn that builds/alters a wing → before/after pair + diff appear in the stream; filmstrip shows the sequence; clicking a state reopens the designer/GUI; long session scroll stays smooth; `:chatsearch` finds old messages.

## Open questions (resolved during implementation if needed)

- Filmstrip horizontal vs vertical — horizontal per approval; revisit if the panel is narrow.
- The Workspace live image refresh cadence (on-visit vs live during agent turns) — on-visit + on artifact capture.
