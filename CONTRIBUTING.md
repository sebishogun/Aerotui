# Contributing to AeroTUI

## Why this exists — a note from the maintainer

I had to use XFOIL extensively at university, and I didn't like it one bit at the
time — almost entirely because of the interface. All that genuinely powerful
capability sat behind something clunky and unpleasant to drive. So I imagined
what it would feel like as a proper terminal application: fast, keyboard-driven,
lazygit-style — and built for the modern world, where an AI agent can also drive
it for you and automate the tedious parts.

That's AeroTUI: XFOIL / NeuralFoil / OpenVSP power, in a TUI you actually *want*
to use, with first-class agent and automation support.

## Who this guide is for

This is written for **students and people learning to build real software**.
AeroTUI is a real project — real domain logic, real terminal rendering, real CI,
real edge cases — which makes it a much better place to learn how things actually
fit together than a toy tutorial. If that's you: welcome, and please read this
whole page before you start.

## If you're here to *learn*: don't let the AI do it for you

Here's the honest part. This project is deliberately built to be developed *with*
AI agents — there's an MCP server, agent instructions in `AGENTS.md`, the whole
thing is automation-friendly. That is a feature, and I'm proud of it.

But there's a real difference between using AI to ship faster and using AI to
*avoid learning*. If your goal is to learn how to develop, please:

- **Read the code first.** Trace a feature end to end before you touch it.
- **Let yourself get stuck.** Working your way out of a problem is where the
  learning actually happens. An AI hands you the answer and quietly robs you of
  that.
- **Use the docs and the source** to understand *why* something is the way it is —
  not autocomplete.
- Treat AI as a pair you double-check, not a teacher you trust. It's a great
  collaborator once you know enough to catch its mistakes, and a poor guide when
  you don't.

Ship with AI later, as much as you like. Learn without it first.

## Learn the tools — they'll outlast this project

You don't strictly need these to contribute, but they're the foundation of
working like this for real:

**The terminal & the editor** (the whole point of a TUI is that you live here):
- **Vim** — run `vimtutor` in your terminal. ~30 minutes, the best time investment
  you'll make all year.
- **[Neovim](https://neovim.io/)** — the modern successor and a big inspiration
  for how AeroTUI feels. See the [docs](https://neovim.io/doc/) and a starter
  config like [kickstart.nvim](https://github.com/nvim-lua/kickstart.nvim).
- Prefer something interactive? [Vim Adventures](https://vim-adventures.com/) and
  [openvim](https://www.openvim.com/).

**Git** (version control is non-negotiable):
- [Pro Git](https://git-scm.com/book) — free, and the canonical reference.
- [Learn Git Branching](https://learngitbranching.js.org/) — interactive.
- [Oh My Git!](https://ohmygit.org/) — a game.

**The stack** (what AeroTUI is built on):
- [Bun](https://bun.sh/docs) — runtime, bundler, and test runner
- [TypeScript](https://www.typescriptlang.org/docs/)
- [SolidJS](https://www.solidjs.com/tutorial) — fine-grained reactivity
- [OpenTUI](https://github.com/sst/opentui) — the TUI framework

## Getting set up

```bash
git clone https://github.com/sebishogun/Aerotui.git
cd Aerotui
bun install --frozen-lockfile
bun run dev            # launch the TUI
```

Development uses the pinned Bun 1.3.14 and TypeScript 7.0.2. Run
`bun install --frozen-lockfile` and `bun run typecheck` before submitting changes.
Install optional dependencies: TypeScript 7 needs its native package for your
host. Bun still builds the application; TypeScript checks it with `--noEmit`.

For VS Code, Microsoft's [TypeScript 7 extension](https://marketplace.visualstudio.com/items?itemName=TypeScriptTeam.native-preview)
provides the native language service. Enable it with **TypeScript: Enable
TypeScript 7** and select the local package with
`"js/ts.tsdk.path": "./node_modules/typescript"`. Other editors need a TypeScript
7 LSP integration. Existing `tsserver` integrations or plugins do not switch just
because the CLI compiler was upgraded. This repository configures no legacy
`tsserver` plugin; keep any editor-specific migration separate from your CLI check.

Tools importing the old TypeScript compiler API need an explicit compatibility
dependency before adoption; TypeScript 7.0 does not provide that API. The
[compiler investigation](docs/plans/2026-09-08-typescript-7-investigation.md)
records the checked configuration, FFI compatibility patch and remaining native
platform acceptance. Do not disable strict checking to work around migration errors.

Check your environment any time:

```bash
bun run cli -- doctor  # what's installed vs missing (XFOIL, Python, OpenVSP, ...)
```

The app runs with **zero external dependencies** — analysis falls back to a
pure-TypeScript estimator. The optional engines just make it better:

| Engine | Install | Gives you |
|--------|---------|-----------|
| XFOIL | AUR `xfoil` / `apt install xfoil` | High-fidelity panel method + boundary layer |
| NeuralFoil (Python) | `pip install neuralfoil` | The real ML model (else pure-TS estimate) |
| OpenVSP | [guide](docs/guides/openvsp-integration-guide.md) | 3D geometry + VSPAERO |

## The development loop

```bash
bun run typecheck      # tsc --noEmit  — must be clean
bun test               # the suite     — must be green
bun run lint           # biome         — must be clean
```

All three must pass before you open a PR; CI runs them too.

Before changing UI code, read **`CLAUDE.md`** (architecture, the 3-panel layout,
and — most importantly — the *overlay keyboard-guard pattern*). The single most
common newcomer mistake is forgetting that **every `useKeyboard` handler must
bail out when an overlay/modal is open**, or keystrokes leak through to the view
underneath.

## How to contribute

1. **Start small.** Good first changes: a missing keybinding, a CLI flag, a
   rendering polish, or a test for something that lacks one.
2. **Branch** — `git checkout -b feat/short-name`. Never commit straight to `main`.
3. **Keep it focused** and match the surrounding style (the code should read like
   the code around it).
4. **Run the loop** above until everything is green.
5. **Open a PR** that explains *what* changed and *why*.

## Releases

Releases are cut by the **maintainer only** — versioning, tagging, and the
cross-platform binary builds are handled as part of maintenance. Please don't
bump the version or create tags in your PRs; just land your change on `main` and
it will go out in the next release.

The release helpers update and commit `package.json` before creating the
annotated `vX.Y.Z` tag. The release workflow stops before uploading assets unless
the package version, tag version, and compiled binary `--version` all match. The
source version is read from `package.json`.

## Be decent

Be kind, be patient, assume good faith. Everyone here is learning something —
including the maintainer.
