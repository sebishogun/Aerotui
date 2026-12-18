# Chat & Workspace API

> The Chat tab is an opencode-style conversation: an LLM agent wired to AeroTUI's
> tools via MCP. Every agent turn captures the *workspace state* it touched
> (VSP model + working-tree changes) and attaches it to the assistant message as
> **artifacts** — rendered inline in the stream and collected into an evolution
> **filmstrip** in the right-hand **Workspace** panel. Long sessions stay cheap:
> old messages are zlib-compressed and searched from a lazily-built full-history
> index.

## Key files

| File | Purpose |
|------|---------|
| `src/ai/tools.ts` | Shared native tool-calling types (`ToolSafetyTier`, `ToolApprovalPolicy`, `ChatToolRuntime`) |
| `src/chat/tool-runtime.ts` | Built-in bounded in-process AeroTUI tools (`list_airfoils`, `analyze_airfoil`, `generate_polar`, `compare_airfoils`, `screen_airfoils`, `analyze_wing_llt`, `analyze_mission_performance`, `analyze_longitudinal_stability`, `vault_list_polars`, `vault_save_polar`) and approval policy helpers |
| `src/chat/llm-commands.ts` | Direct LLM slash commands (`/context`, `/model`, `/tools`, `/export`, `/clear`, `/help`) and Markdown transcript export |
| `src/chat/artifacts.ts` | Artifact types, capture pipeline, compression, restore helpers |
| `src/chat/artifact-render.ts` | Pure helpers: pair labels, diff-block headers, stage grouping |
| `src/chat/search.ts` | Full-history search index (per-session, cached, debounced) |
| `src/tui/components/ArtifactImage.tsx` | Inline model-image bubble (before/after pair) |
| `src/tui/components/ArtifactDiffBlock.tsx` | Bordered `+/-` diff bubble |
| `src/tui/components/ChatSearchOverlay.tsx` | `/`-prefixed search box with jump-to-match |
| `src/tui/stores/appStore.ts` | Chat state: `chatMessages`, `chatCompressedOld`, `chatShowTimestamps`, `chatLastModelTriangles`, `chatSessionId`, `chatProvider` |

## Artifact pipeline (`src/chat/artifacts.ts`)

Types:

```ts
interface ChatArtifactModelState {
	kind: "model";
	png: string;              // base64 small PNG (~420×160) of the model AT THIS STATE
	stage: "initial" | "before" | "after";
	at: number;               // epoch ms of the capture
	parametric?: unknown;     // WingDefinition when built through a designer (restore path)
	vsp3?: string;            // gzipped session .vsp3 copy (base64) — uniform restore
	label?: string;
}
interface ChatArtifactDiff {
	kind: "diff";
	title: string;            // e.g. "3 files changed"
	lines: Array<{ text: string; fg: string }>;  // colorizeDiff palette
	at: number;
}
type ChatArtifact = ChatArtifactModelState | ChatArtifactDiff;
```

`ChatMessage.artifacts?: ChatArtifact[]` — attached to the assistant message
*before* it is pushed to the store (the store proxy is identity-replacing, so
mutating a message after push is a no-op).

### Capture flow

```ts
snapshotWorkspace(workspacePath?) → WorkspaceSnapshot
  // { gitChanged, changedFiles, vspFingerprint (mtime:size of the session .vsp3),
  //   vsp3 (gzipped session copy), capturedAt }

collectTurnArtifacts(before, after, modelTrisBefore, modelTrisAfter, parametricAfter?) → ArtifactCapture
  // { diff, modelAfter, modelBefore } — pure-ish, store-free, unit-testable
captureArtifacts(before, turn: TurnResult, modelTrisBefore, sessionPath) → ArtifactCapture
  // lower level: turn.vspChanged must be computed by the caller
renderModelPreview(triangles, width=420, height=160) → Promise<string>  // base64 PNG
```

Caller contract (documented on `captureArtifacts`):

- `turn.vspChanged` is the **caller's** comparison (`before.vspFingerprint !== after.vspFingerprint`) — `captureArtifacts` never compares.
- `changedFiles`/`diffLines` are the **post-turn working tree** — cumulative across turns in an agentic session, not a per-turn delta (deliberate opencode-style choice).
- A model deleted during the turn renders no after artifact (empty `modelTrisAfter` skips the pair).
- `collectTurnArtifacts` only runs `getGitDiff` when files changed — `git diff --no-index` spawns up to 100 processes for untracked files, and running it unconditionally froze the UI after every turn.

Render helpers (`src/chat/artifact-render.ts`): `artifactPairLabels(pair) → ["◀ before", "after ▶"]`, `diffBlockHeader(title, lines) → "N files changed"`, `groupModelArtifacts(artifacts) → ModelArtifactRender[]` (side-by-side pairs), `chatTimeLabel(ms)` (HH:MM).

## Workspace panel & restore

- The VSP tab mirrors `setModelTris` into the store (`publishModelTriangles`) so the chat renders the live model without the VSP tab mounted.
- `listArtifactStates(artifacts)` / `mergeArtifactStates(...)` — filmstrip ordering (capture time, deduped).
- Restore, per artifact type:

```ts
restoreParametric(def: unknown): WingDefinition   // designer preload (editable path)
restoreVsp3(gzPayload: string): Uint8Array        // inflate session .vsp3 copy (file-only path)
```

Clicking a filmstrip thumb: parametric state → VSP tab + Wing/Aircraft Designer preloaded; file-only state → session `.vsp3` restored, VSP tab Model view. The right-panel tabs are `Context · Workspace · History`, with shortcut buttons that send the matching `:command` (`analyze` · `polar` · `vsp status` · `refresh` · `open in OpenVSP GUI`).

## Compressed scrollback & search

- The session keeps a visible window (last ~100 messages) decompressed; older messages are stored per-message in `chatCompressedOld: Record<string, string>` (id → zlib payload).
- Scrolling to the top inflates the previous batch on demand (async, brief `…` marker); `compressText`/`decompressText` are the zlib↔base64 primitives.
- Search (`src/chat/search.ts`): `buildIndex(searchable)` → per-session index cached in memory; `searchIndex(idx, query)` returns matching message ids; `planJump(...)` resolves the match to `visible | jump | cap-hit | not-found` (auto-scrolls and inflates history as needed). The first query deliberately inflates the full history once, then the index is reused.
- Entry points: `/` in the Chat tab, or `:chatsearch <q>` from anywhere (prefills the overlay).

## Timestamps

- `:set timestamps on|off` (store: `chatShowTimestamps`) + a checkbox in the Settings overlay. Default **off** (clean opencode look).
- Applies to every message meta row (`author · model · time`) and the artifact pair labels.

## Request cancellation

Each turn gets one store-owned `AbortController`, shared by direct providers and
headless agents. `Esc` in Chat, the first `Ctrl+C`, or the clickable `Stop`
control interrupts that request. Non-empty partial output is persisted and
rendered as an `Interrupted` assistant reply; an empty partial produces only a
status update. Clearing Chat, loading or replacing a session, leaving Chat, and
shutdown remain lifecycle cancellations that discard incomplete output.
When no request or CFD run is active, `Ctrl+C` in the engaged Vim composer acts
like `Esc` and returns insert or visual mode to normal mode instead of quitting.

Provider fetches, SDK streams, placeholder loops, and spawned agent processes all
receive the signal. Completion and error callbacks check that their controller
is still active before changing messages, artifacts, or stream state, so a late
callback cannot publish into a newer session.

## Vim prompt editor

`Alt+V` or the clickable `VIM` chip enables a supported Vim subset in the
prompt composer. Motions, cursor rendering, selections, and operators share the
same grapheme-safe terminal-cell layout. Visually wrapped rows are therefore the
editor's lines for `0`, `$`, `I`, `A`, `V`, `j`/`k`, `dd`, `cc`, `yy`, `gg`,
and `G`. Bare `gg`/`G` target the first/last rendered row; an explicit count is
a one-based rendered-row target. The jumps extend visual selections and compose
with `d`/`c`/`y` operators.

The subset includes word and WORD motions (`w W b B e E ge`), row-local
character finds (`f F t T ; ,`), count prefixes, `d/c/y` operators and text
objects, shifted edits (`A I V X P S C D`), put (`p/P`), replace/case (`r/~`),
undo/redo (`u`/`Ctrl+R`), and dot-repeat. It uses one unnamed register and does
not claim full Vim emulation. Counts saturate at `2_147_483_647`. Explicit
counted puts above 4 MiB of UTF-16 text are rejected atomically, while an
uncounted register put retains its existing unrestricted behavior. See
`docs/reference/keybindings.md` for the command matrix.

## Native LLM Tool Calling & Interactive Approval

Direct LLM providers (Anthropic Claude, OpenAI, Google Gemini, and OpenAI-compatible local servers) receive seven bounded in-process AeroTUI tools tagged by safety tier:

- `read-only`: `list_airfoils`, `vault_list_polars`
- `compute`: `analyze_airfoil`, `generate_polar`, `compare_airfoils`, `screen_airfoils`, `analyze_wing_llt`, `analyze_mission_performance`, `analyze_longitudinal_stability`
- `mutating`: `vault_save_polar`

Approval policy is controlled via `/tools [ask|auto|off]` (default: `ask`):

- `ask`: prompts interactively before every tool call (`[y/Enter] Allow`, `[a] Auto read/analysis`, `[n/Esc] Deny`).
- `auto-read`: auto-approves `read-only` and `compute` calls while **always** prompting for `mutating` vault writes.
- `off`: disables tool definitions on LLM requests.

Tool outputs and denials are recorded as provenance lines (`⚙` / `⊘` / `✗`) on the persisted assistant message, and local OpenAI-compatible servers that reject the `tools` parameter with HTTP 400/422 fall back automatically to plain streaming chat.

## Storage and Lifecycle

| Item | In Memory / At Rest | Retention |
|------|---------------------|-----------|
| Active message text | Plain in `chatMessages` | Active session window (~100 messages) |
| Older message text | `chatCompressedOld` (zlib base64) | Active session in memory |
| Thumbnail PNGs | Inline base64 on `ChatMessage.artifacts` | Active session; rendered in stream & filmstrip |
| `.vsp3` state copies | Inline gzipped base64 on `ChatMessage.artifacts` | Active session; restored on thumbnail click |
| Parametric definitions | Plain JSON on `ChatMessage.artifacts` | Active session |
| SQLite database | `chat.db` in `AEROTUI_HOME` | Source of truth for session message text |

Artifacts (thumbnails, VSP payloads, diffs) ride inline on `ChatMessage.artifacts` in memory during the active session. When chat history is cleared (`:chatclear` or `Ctrl+L`) or a new session is started, in-memory artifacts are reset. Sidecar persistence is not used.
