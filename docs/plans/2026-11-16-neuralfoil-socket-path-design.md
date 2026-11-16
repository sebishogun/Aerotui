# NeuralFoil long socket paths — approved design

**Approval:** owner selected “Approve fallback (Recommended)” on 2026-11-16.
This authorizes this optional-socket repair only, not the PTY supervisor or
six-cut mesh diagnostic. Full R0–R12 scope and scientific gates remain.

## Contract

Preserve the existing uid-suffixed TMPDIR socket pathname whenever it fits.
For a default pathname exceeding the portable POSIX AF_UNIX ceiling of
103 UTF-8 bytes, derive a stable short pathname beneath
`/tmp/aerotui-sockets-<uid>/`. The filename is the first32 hexadecimal
characters of SHA-256 of the canonical original temporary directory, plus
`.sock`. TypeScript and Python must produce identical names, including for
Unicode, trailing separators and symlink aliases of the same directory.

The short directory must be a real directory, owned by the current UID, with
mode0700. Create it atomically with that mode if absent. Refuse symlinks,
wrong ownership, regular files or other permissions; never repair or remove
an existing unsafe directory. Leave the verified directory in place because
other socket namespaces may share it. Missing numeric UID or unavailable
POSIX `/tmp` yields an actionable optional-socket error, not a global fallback
named “user”.

Explicit custom paths are never relocated. Validate their byte length/NUL
before connect or stale-file handling and reject unsafe values early.
Keep live-server refusal, socket permissions and inode-owned cleanup intact.

## Integration and failure isolation

- TypeScript: derive/verify default paths only when the optional socket client
  or exported path helper is invoked. Remove eager module-level derivation:
  default subprocess-bridge imports must not touch the fallback directory.
- Python: derive the default only after argument parsing, when no explicit
  `--socket` was supplied. A valid explicit path must not depend on a blocked
  unused default directory. Validate paths before probing/unlinking/binding.
- The default `getNeuralFoil()` remains the subprocess bridge. No model,
  solver, public transport, mandatory dependency or scientific algorithm changes.
- Directory validation is per socket startup, not per analysis point. Hashing
  occurs only for overlong defaults. No per-point allocation/performance claim.

## Alternatives considered

1. **Approved private short-directory fallback:** portable POSIX behavior;
   maintains per-user ownership and original-temp namespace isolation.
2. **Require a shorter TMPDIR:** smaller change but makes long paths an
   unsupported user setup instead of repairing the optional workflow.
3. **Linux directory-FD aliases:** retain the original physical location but
   require Linux-specific transport handling and another non-Linux design.

## Regression and acceptance

Use bounded stdlib/fake-protocol tests, not ML imports:

- Existing short paths unchanged; TS/Python parity for long ASCII/Unicode,
  trailing separators and directory aliases.
- Byte—not character—limit at103/104, plus embedded-NUL rejection.
- New directory0700; symlink/file/bad-mode/wrong-owner rejection without
  modifying those objects or following symlinks.
- Actual long-TMPDIR helper bind and optional client request/reply;
  per-user/namespace separation, live-server refusal and owned cleanup.
- Explicit paths are unchanged; oversized custom paths fail before unlink.
- Import/default subprocess remains usable with an unsafe unused socket
  fallback; Python explicit-path selection is likewise lazy.
- Socket self-tests use isolated short fixture directories with bounded
  cleanup rather than assuming arbitrarily long TMPDIR paths fit AF_UNIX.
- Retain the previous failed full-source shard; run fresh affected/full-source
  evidence after repair. Shortening TMPDIR alone is not a production fix.

Linux controls establish Linux behavior only. Other native-platform,
real-window, signing, soak, student and numerical acceptance remain open.
