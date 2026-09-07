# CFD runtime identity and qualification

The original and corrected SU2 source builds both report `8.5.0`. A version,
platform and preset match therefore cannot identify the build whose numerical
results were reviewed. Issue [#390](https://github.com/sebishogun/Aerotui/issues/390)
tracks the complete runtime verification path.

## Implemented contract

`qualification/runtime-identity.ts` defines a versioned content identity. Its
SHA-256 covers a normalized execution-profile digest and a sorted, unique set
of logical artifact names, roles and content hashes. Roles distinguish the
solver executable, launchers, activation inputs, loader and libraries. Logical
names contain no installation paths. The execution-profile digest is reserved
for normalized loader semantics, including namespaces and load order; an
unordered file set cannot describe all runtime behavior.

Identity parsing recomputes the digest and rejects ambiguous names, duplicate
entries, unsorted entries and identities without exactly one solver executable.
This validates a data structure. It does not prove that those files executed.

Evidence schema v1 retains backward readability. Its evaluator now requires
runtime identity and a separate, checksummed capture artifact for each of the
14 positive study runs: three mesh levels, three clean repeats and both sides
of four perturbations. Each capture names its method, format version and
collector hash. Every observation must match the declared runtime identity.
Synthetic negative-path exercises do not claim to have launched the solver.
Reference accuracy, convergence, wall resolution, review and other scientific
gates remain required.

The runner snapshots observed identities and bounded capture bytes as each
call settles. Failed studies still publish their diagnostics, observed hashes
and available traces. It never substitutes the declared identity for a missing
observation. Traces are limited to 16 MiB per run and are linked in the normal
artifact checksum inventory.

Support manifest v2 includes the runtime digest in each tuple ID. Multiple
builds with the same version can coexist. A failure or revocation affects its
named build; a later legacy record without build identity conservatively blocks
all older builds of that version. Version-only manifest v1 is rejected and must
be regenerated. Missing, malformed or unmatched installation identity produces
diagnostic-only support. Selection changes while evidence loads are rejected.
The bundled manifest has no qualified entries.

## Required native work

An opt-in Linux x64 [diagnostic notification transport](../../scripts/cfd/runtime-capture/README.md)
now captures actual glibc callbacks without giving the observer any application
file descriptors. A parent supervisor owns trace writing and process termination.
Its default mode supplies notifications; optional `--runtime-files` now retains
and hashes the original userspace mmap backing files in the parent. Successful
mapping results, subsequent range changes and every file-backed ELF load segment
are checked before binding a loader callback to its file. This includes actual
heap shrinkage and anonymous address reuse; unsupported mapping routes fail
explicitly. Native tests cover source descriptor reuse, unchanged file offsets,
late loads, changed files and stale-map rejection on this Btrfs host.

An optional held launch now prepares a copy changing only PT_INTERP to a reserved
close-on-exec descriptor path. The kernel executes the held prepared object and
opens the held interpreter before closing launch handles. At the initial EXEC
stop, the parent checks the actual executable and complete expected load ranges
using the held files, auxv and mapping offsets, then binds both initial callbacks
through the normal ledger. Source/prepared/interpreter hashes and the exact
transformation are retained. Native PIE/non-PIE/unusual-base fixtures, malformed
ELF inputs, source mutation, mismatched execution and supervisor death are tested.
The profile relocates executable-relative resource lookup and is not an installed
or qualified managed layout.

The optional `--threads` profile now supervises one shared-memory thread group
through actual clone/newborn events and complete thread exit records. It stops
peers around mutable notifications and mapping operations and retains backing
files through the stopped owner's descriptor table. Native coverage includes
leader-first exit, interrupted reads, concurrent loading, descriptor reuse,
worker-pool shutdown and supervisor death. Normal group shutdown can invalidate
an earlier syscall stop; the collector requires fresh exit evidence rather than
silently accepting ptrace ESRCH or missing syscall classification. A mapping
owner that exits without its syscall result still invalidates capture.

All bounded parsers always return `executionVerified: false`. Without held
launch, initial executable/interpreter objects remain explicitly unverified.
Default mode rejects thread creation; the threaded profile requires shared VM,
files and signal handlers. Both reject process creation, re-exec and job-control
stops, alongside the documented unsupported mapping routes. Native mechanics
tests and one-iteration SU2 output-preservation comparisons pass with the held
launch at one and two threads. These checks accept neither CFD accuracy nor the
full collector.

No production native collector supplies this contract yet. The capture format
name `linux-glibc-audit` is reserved for the planned collector; passing that name
or a content digest to an internal function is not proof of collection. Native
probes remain diagnostic-only. Test fixtures are synthetic and are never
bundled as release qualification evidence.

The collector must observe the actual solve after activation, including loaded
solver/model modules, and validate its complete retained trace. It must establish
which file contents were loaded, preserve process ownership/cancellation, reject
missing or truncated observation, and normalize runtime semantics reproducibly.
Its launcher/observer must be packaged and accepted for each supported target.
Executable hashing, static library discovery and sampled process mappings alone
are insufficient to claim the full runtime was observed.

Hash caching must use current file identity and setup/environment generations.
Installing or activating another setup must invalidate eligibility. A prior
successful observation cannot certify a later solve: every solve must check its
actual loaded runtime, including newly selected libraries. Unsupported capture
must remain unverified while diagnostic execution remains available.

This work concerns reproducibility of trusted local solver installations; it
does not provide isolation from a malicious process running as the same user.
