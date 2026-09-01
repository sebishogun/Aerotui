# Private OSS Readiness and Security Gate Design

## Goal

Prepare AeroTUI for a possible future open-source release to aerospace students
without changing the repository's current private visibility. The readiness
work combines student-facing repository metadata with a full security audit,
remediation, durable security documentation, and a separate publication gate.

The repository remains private until the owner explicitly authorizes an OSS
visibility change. Completing this design, its implementation plan, or the
security audit does not grant that authorization.

## Product Position

AeroTUI will be described as an educational engineering beta for aerospace
students. It gives students real airfoil, aircraft-geometry, CFD, structural,
and numerical-validation workflows without presenting the software as a
certified analysis system.

The public-facing use boundary will state that:

- analysis results require convergence checks and comparison with independent
  methods or experimental data;
- AeroTUI is not intended for flight-critical, certification, or operational
  decisions;
- core analysis and project data run locally;
- optional cloud AI providers receive content sent to those providers; and
- MCP tools can launch local solvers and write files with the user's operating
  system permissions.

## Staged Gates

### Gate 1: Private Readiness

While the repository remains private:

- complete the full security audit;
- fix every reachable confirmed security defect;
- add regression tests for every code defect;
- prepare the student-facing README and repository metadata;
- add the threat model, audit ledger, and security policy;
- retain accurate language that source access currently requires repository
  permission; and
- document, but do not perform, public-only GitHub and CI changes.

### Gate 2: OSS Publication

This gate may begin only after an explicit instruction from the repository
owner. It includes:

- migrating untrusted pull-request CI away from the self-hosted runner;
- enabling GitHub private vulnerability reporting, dependency alerts, and
  secret scanning where available;
- applying any final public-only metadata changes;
- verifying the public installation path; and
- changing repository visibility.

No package publication, release creation, version change, or visibility change
is part of private readiness.

## Security Release Gate

OSS publication is blocked while any reachable confirmed vulnerability remains
unresolved, regardless of severity. A candidate finding may be closed only when
it is fixed, disproved, shown to be unreachable, or explicitly accepted by the
repository owner with a documented rationale.

The audit records evidence and residual limits. It does not claim that source
review proves the absence of every defect.

## Threat Model

### Protected Assets

- the user's files, projects, home directory, and local account;
- API keys, provider configuration, chat content, and analysis data;
- vault, workspace, OpenVSP session, OpenFOAM case, and exported artifacts;
- subprocess integrity and solver inputs;
- repository contents, release artifacts, and dependency integrity; and
- the self-hosted CI machine, credentials, caches, and adjacent services.

### Adversarial Inputs

- code submitted through a fork or pull request;
- crafted airfoil, model, case, archive, configuration, and project files;
- hostile CLI arguments, command-mode input, environment variables, and paths;
- hostile MCP clients and model-generated tool arguments;
- compromised packages, binaries, downloads, registries, or GitHub Actions;
  and
- other local users interacting with files, sockets, or predictable temporary
  paths.

### Trust Boundaries

- terminal, CLI, command-mode, and MCP schema boundaries;
- imported and exported files;
- filesystem writes, deletes, renames, temporary files, and symlinks;
- Bun, Node, Python, shell, solver, viewer, and package-manager subprocesses;
- generated Python and shell source;
- local sockets and any HTTP listeners;
- cloud AI provider requests and logs;
- installers, downloads, checksums, and archive extraction; and
- GitHub Actions, workflow tokens, runner labels, containers, and caches.

Upstream operating systems and solver implementations are outside the source
audit, but AeroTUI's installation, invocation, input handling, cleanup, and
error handling around them remain in scope.

## Audit Coverage

Create a complete inventory of production TypeScript and TSX, Python bridges,
shell scripts, installers, release and CI scripts, GitHub workflows, container
configuration, dependency manifests, and security-relevant tests. Every
in-scope file receives a recorded review disposition. Earlier audits are useful
context but do not mark a file complete.

Review the inventory in these attack-surface batches:

1. Public CI, release automation, workflow permissions, actions, and caches.
2. Dependency resolution, lifecycle scripts, installers, downloads, checksums,
   and archive extraction.
3. Subprocess construction, shell execution, generated scripts, interpreters,
   solvers, viewers, and process cleanup.
4. MCP, AI, CLI, TUI command, environment-variable, and configuration inputs.
5. Imports, exports, path confinement, deletion, temporary files, symlinks,
   permissions, and persistence.
6. Local sockets, listeners, framing, authentication assumptions, concurrency,
   and resource bounds.
7. Secrets, provider data, logs, errors, terminal escape sequences, clipboard,
   and diagnostics.
8. Remaining production files, searched for missed boundaries and cross-cutting
   interactions.

## Audit Method

For each candidate finding:

1. Trace the input to a reachable sink.
2. State exploit prerequisites and concrete impact.
3. Reproduce the behavior with a bounded test or fixture where feasible.
4. Assign severity and a stable finding ID.
5. Write a failing regression test before changing production code.
6. Make the smallest complete fix.
7. Run targeted verification with an explicit timeout.
8. Record the fix, test, commit, and final disposition in the audit ledger.

Each ledger entry includes the affected boundary, evidence, prerequisites,
impact, severity, remediation, regression coverage, and status. Disproved and
unreachable claims remain in the ledger so their reasoning can be reviewed.

Pinned, bounded dependency-vulnerability and secret-scanning tools supplement
the manual source review. Scanner output is triaged for reachability rather than
accepted or dismissed by count alone.

After remediation, independent cross-cutting reviews inspect the complete
security diff and findings ledger. A substantive new finding reopens the gate
and receives the same test-first remediation process.

## Public CI Boundary

The current workflow runs `pull_request` jobs on a persistent self-hosted Linux
runner. That is acceptable only while contributors and revisions are trusted;
it is incompatible with accepting untrusted public pull requests. The job
container and named package-cache volume are not a security boundary for
hostile contributor code.

Before OSS publication:

- run untrusted pull-request validation on GitHub-hosted runners;
- remove persistent cross-run volumes from untrusted jobs;
- set workflow token permissions explicitly to `contents: read`;
- disable checkout credential persistence;
- pin third-party actions to immutable commit SHAs;
- never execute contributor code through `pull_request_target`; and
- restrict any self-hosted integration workflow to manual execution of trusted
  revisions behind a protected environment.

The existing private authoritative CI contract remains in place during private
readiness unless the owner separately approves changing it.

## Student-Facing README

Restructure the opening of `README.md` around student outcomes before the
detailed feature inventory:

- understand aerodynamic methods and their assumptions;
- compare fast estimators, NeuralFoil, XFOIL, and higher-fidelity workflows;
- move from two-dimensional airfoils to three-dimensional aircraft models;
- inspect CFD and structural results; and
- learn convergence, cross-checking, and numerical validation.

Keep the current screenshots and technical detail. Add a short source-based
quick start that states private access is currently required. Link directly to
the learning guides, contribution guide, threat model, and security policy.

Add explicit sections for educational use limits, local and optional cloud data
flow, and security reporting. Do not describe anonymous cloning or public
availability until OSS publication is authorized.

## Repository Metadata

Use this GitHub and package description:

> An educational terminal workspace for learning aerodynamics through airfoil,
> aircraft, CFD, and structural analysis.

Use these GitHub topics:

`aerodynamics`, `airfoil`, `aerospace-engineering`,
`engineering-education`, `terminal-ui`, `neuralfoil`, `xfoil`, `openvsp`,
`openfoam`, `cfd`, `fea`, `model-context-protocol`, `typescript`, and `bun`.

Align `package.json` with that description and extend its keywords for aerospace
engineering, education, students, OpenFOAM, FEA, TypeScript, and Bun. Leave the
GitHub homepage unset until a real documentation site exists.

Changing description or topics while the repository is private does not alter
visibility. These metadata edits are allowed during private readiness.

## Security Policy

Add `SECURITY.md` with these rules:

- the current `0.7.x` line and current default branch receive security fixes;
- while private, authorized collaborators report suspected vulnerabilities
  directly to the repository owner through an existing private channel;
- after explicit OSS authorization, reports use GitHub's private "Report a
  vulnerability" path rather than public issues;
- reports should include affected versions, prerequisites, reproduction steps,
  impact, and any suggested remediation;
- disclosure is coordinated after a fix is available; and
- dependency and supply-chain reports follow the same private route.

The policy will not publish an unsupported response-time promise or claim
complete security.

## Durable Outputs

- `docs/security/threat-model.md`
- `docs/security/audit-2026-09.md`
- `SECURITY.md`
- student-facing `README.md` changes
- GitHub description and topics while still private
- aligned `package.json` description and keywords
- regression tests and fixes for every confirmed finding
- an OSS publication checklist for deferred CI and GitHub setting changes

## Verification

Each remediation batch receives targeted tests with explicit timeouts. The
final private-readiness gate runs, once each with explicit timeouts:

- dependency and secret checks;
- TypeScript typecheck;
- Biome lint;
- the complete Bun test suite with isolation;
- the production compiled build;
- compiled-binary version smoke testing;
- `git diff --check`; and
- the authoritative private self-hosted CI workflow.

Before any later OSS visibility change, rerun the gate after applying the
public-safe CI configuration and verify that the repository security settings
match the publication checklist.
