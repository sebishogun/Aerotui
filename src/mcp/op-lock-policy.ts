/**
 * Per-lock queue-wait policies for the MCP shared-state chains (op-lock.ts).
 * A policy bounds only how long a QUEUED request waits for its turn — never
 * the running operation's own duration.
 */
export const OP_LOCK_DEFAULT_WAIT_MS = 30_000;
/** VSP ops can legitimately run for minutes (VSPAero, FEA solves) — wait generously. */
export const OP_LOCK_VSP_WAIT_MS = 5 * 60_000;
/** Vault ops are fast; a stuck vault op should not strand agents for long. */
export const OP_LOCK_VAULT_WAIT_MS = 30_000;