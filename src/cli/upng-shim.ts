/**
 * UPNG global shim (build-config fix, pass-9 #3).
 *
 * The `sixel` package's bundled UPNG.js (node_modules/sixel/upng.js) uses an
 * implicit-global assignment:  `module.exports = UPNG = {}`  — a bare `UPNG = {}`
 * with no var/let/const. In a plain CJS dev runtime that quietly creates a global,
 * so `bun run` works. But `bun build --compile --minify` bundles the module in a
 * strict context where an assignment to an undeclared identifier is a ReferenceError
 * ("UPNG is not defined") — so the render command crashes ONLY in the compiled
 * binary (aerotui-bin), invisibly to the source-run test suite.
 *
 * Predefining the global makes the identifier resolve, so upng.js's assignment
 * targets a defined global instead of throwing. Import this FIRST, before anything
 * that can transitively load `sixel`. No-op (and harmless) when run from source.
 */
(globalThis as unknown as { UPNG?: unknown }).UPNG ??= {};
