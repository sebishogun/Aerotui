# Audit Fixes Design

**Date:** 2026-08-09

## Goal

Correct the user-facing workflow, state-integrity, command, lifecycle, configuration,
installer, and release defects found in the manual audit. Changes will be delivered as
small subsystem batches, with a focused regression test before each behavioral fix.

Generated project artifacts such as `polars/*`, `aerotui.json`, and
`polar_figures.png` remain tracked and are outside this work.

## Architecture

State-changing UI and command paths must call the same store or service actions. Results
from asynchronous work carry immutable provenance and a request generation. A result is
published only while its provenance still matches current application state. Changing an
input immediately invalidates every dependent result.

One overlay registry defines whether base keyboard handlers are blocked. Active
cancellable work receives interrupt keys before global application exit handling.
Application shutdown flushes persistence, cancels active work, destroys the renderer,
and exits only after cleanup finishes.

External user configuration is changed only by an explicit setup action. Writes are
atomic and preserve a backup. Release metadata has one source of truth and release jobs
fail before uploading artifacts when package, tag, and binary versions disagree.

## Implementation Batches

### 1. Result Ownership And Invalidation

- Clear stale airfoil polar state and reject late analysis results after selection or
  condition changes.
- Store solved provenance with CFD results and invalidate it when conditions change.
- Invalidate VSPAERO results when the model or geometry changes.
- Invalidate FEA mesh and solve output when structure, material, load, or safety-factor
  inputs change; retain active FEA workflow state outside the mounted view.
- Key design lineage heads by airfoil.
- Make Design save persist a real snapshot and route comparisons through configured
  analysis settings.

### 2. Keyboard, Navigation, And Lifecycle

- Register Global Search, Model Palette, and Tutorial List as blocking overlays.
- Give active CFD cancellation precedence over global Ctrl-C exit.
- Route every tab transition through the same cleanup action.
- Flush pending session state and destroy the renderer during shutdown.
- Repair unreachable or incorrectly reported Settings controls.

### 3. Commands And Chat

- Publish geometry returned by `:tfac`, `:cfac`, `:tset`, and `:flap`.
- Route `:vspload` through the shared VSP store action.
- Load and delete Chat sessions atomically across database and reactive state.
- Add provider-level cancellation and abort work on clear, tab change, or session change.
- Reject malformed numeric command arguments.
- Remove the duplicate `curriculum` alias and enforce alias uniqueness.

### 4. Persistence, Configuration, And Installation

- Initialize Vault on demand before automatic polar saves.
- Remove system-wide MCP writes from normal TUI startup.
- Add explicit, atomic MCP setup with backups and injectable paths for safe tests.
- Replace unverified or non-interactive dependency installation paths with explicit,
  verifiable operations.

### 5. Release Integrity

- Align current source metadata to version `0.6.0`.
- Remove the unsupported `include_macos` dispatch argument and undefined `includeMac`
  workflow reference.
- Validate package, tag, and compiled binary version parity before release upload.

## Data Flow And Failure Behavior

Each asynchronous operation captures the selected object identity, relevant input
conditions, and a monotonically increasing request generation. Store actions compare
that context before publishing. Results include the context that produced them so views
and persistence paths never infer ownership from mutable current settings.

Changing inputs clears dependent output immediately. A failed operation records an error
for the attempted context but does not leave an older successful result presented as
current. Commands return actionable validation or persistence errors instead of silently
discarding work.

## Testing

- Use deferred promises in store tests to reproduce late asynchronous completion.
- Assert provenance and invalidation for CFD, VSPAERO, and FEA results.
- Add rendered keyboard tests proving modal keys do not reach base handlers and Ctrl-C
  cancels active work before exit.
- Add command tests for geometry publication, VSP loading, Chat synchronization, strict
  numeric parsing, and alias uniqueness.
- Test MCP setup only with injected temporary paths.
- Add release contract tests for workflow inputs and package/tag/binary parity.
- Run focused tests and typecheck after every batch.
- Finish with the complete test suite, lint, typecheck, compiled build, and diff review.

## Delivery Constraints

- Keep fixes minimal and avoid broad store or component rewrites.
- Preserve existing public command names except the conflicting alias.
- Do not remove or rewrite tracked generated project artifacts as cleanup.
- Do not create commits unless explicitly requested.
