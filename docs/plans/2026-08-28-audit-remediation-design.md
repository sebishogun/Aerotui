# Audit Remediation Design

## Scope

Repair the eleven reachable defects and one dormant defect confirmed by the
August 28 audit, then remove the obsolete `getTabIndex` selector. The two
disproved claims (`Bun.$` portability and Vault row-allocation churn) receive
no code changes.

## Repair Batches

### Analysis and Optimization

- Give every XFOIL temporary input/output file an explicit owner and remove it
  in `finally`, including failure paths.
- Detect the DUMP upper/lower surface boundary at the global leading-edge
  minimum after upper-surface descent rather than an arbitrary threshold or
  the first local reversal.
- Remove the inert `camberLocation` variable from the default headless search.
- Remove naturally or directly closed graphics instances from the registry.

### CLI, MCP, and Data

- Rewrite negative CLI positionals only when the preceding option accepts a
  value.
- Run lazy MCP arguments through the registered Zod schema before invoking a
  handler, preserving defaults and validation.
- Route CLI Vault commands through `getDefaultVaultDir`.
- Make a zero-sized scrollback batch a no-op.
- Format aerodynamic AI context with finite drag-ratio values only.

### TUI State and Errors

- Keep the selected airfoil and current polar synchronized when batch analysis
  publishes its first result.
- Persist both alpha and chord distribution drafts when applying the editor.
- Handle asynchronous plot-save failures and report them through TUI status.
- Delete the unused six-tab `getTabIndex` selector.

## Error Handling

Filesystem cleanup is best-effort without masking the original solver error.
Rejected asynchronous operations surface a concise status message. Invalid MCP
arguments fail at the schema boundary. Non-finite aerodynamic values are
rendered as unavailable instead of entering model context.

## Verification

Each repair receives a regression test. Tests may use injected dependencies or
small exported helpers where external processes, filesystem failures, or TUI
renderers would otherwise make them nondeterministic. After each subsystem
batch, run its targeted tests with an explicit timeout. Then run typecheck,
lint, the complete test suite, and the production build, each once with an
explicit timeout.

Finally, request an in-depth whole-diff review from an independent agent three
times. Any substantive finding is repaired, covered by a regression test, and
resets the consecutive clean-review count to zero.
