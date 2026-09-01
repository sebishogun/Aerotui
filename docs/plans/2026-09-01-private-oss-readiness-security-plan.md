# Private OSS Readiness Security Gate Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Complete the private-readiness gate by auditing every shipped surface, fixing every reachable confirmed security defect, adding student-facing documentation and metadata, and leaving repository visibility private.

**Architecture:** Treat the repository as a local application with powerful filesystem, subprocess, solver, MCP, installer, and CI boundaries. Build a file-complete audit ledger, prove candidate findings with bounded tests, remediate them test-first in small batches, and require scanner, independent-review, and full-suite evidence before closing the gate. Public CI migration and repository visibility remain a separate owner-authorized gate.

**Tech Stack:** Bun 1.3.14, TypeScript, Bun test, Python 3, shellcheck, GitHub Actions, Docker, GitHub CLI, NeuralFoil, XFOIL, OpenVSP, OpenFOAM, MCP, Markdown.

---

## Execution Rules

- Work only in `/home/sebishogun/Work/Development/Aerotui/.worktrees/audit-remediation` on `fix/audit-remediation`.
- Invoke `superpowers:test-driven-development` before each defect-remediation task.
- Invoke `superpowers:systematic-debugging` for any unexpected behavior or failing test.
- Invoke `superpowers:requesting-code-review` before the final gate.
- Invoke `superpowers:verification-before-completion` before reporting completion.
- Keep `https://github.com/sebishogun/Aerotui` private. Never pass a visibility flag to `gh`, publish a package, create a release, or change a version.
- Preserve the current private self-hosted CI runtime contract until the owner separately authorizes the OSS publication gate.
- Do not access real AeroTUI, VSP, CFD, vault, or user workspace state. Tests use `AEROTUI_HOME` and temporary fixtures only.
- Every test, build, scanner, Docker, and CI-watch command has an explicit outer timeout. Run it once, inspect the result, and never use watch or retry loops.
- A candidate becomes a finding only after a reachable input-to-impact path is demonstrated. Record disproved and unreachable candidates with their evidence.
- No reachable confirmed finding may remain open. An accepted risk requires explicit owner approval and a ledger entry.
- Commit only the files for the current task. Do not push until the user explicitly authorizes it.
- Before every commit, inspect `git status --short`, the complete task diff, and `git log --oneline -10`; stage only the exact intended files.

The initial `bun audit` baseline on 2026-09-01 reports 60 advisories: 1 critical, 19 high, 34 moderate, and 6 low. These include direct `xlsx` advisories and transitive advisories under MCP, OpenTUI, and SolidJS. The counts establish work to triage; they do not establish reachability.

## Finding Protocol

Use IDs `SEC-2026-NNN`. Every ledger entry must contain:

```markdown
### SEC-2026-NNN: Short title

- Severity: critical | high | moderate | low
- Status: confirmed | fixed | disproved | unreachable | accepted
- Boundary: exact trust boundary
- Affected files: `path:line`
- Prerequisites: attacker capabilities and required state
- Impact: concrete local or CI impact
- Evidence: test, fixture, trace, or disproof
- Remediation: smallest complete fix
- Regression: exact test name and command
- Commit: SHA after remediation
```

For every new confirmed code defect, insert this five-step loop before continuing the audit batch:

1. Add a minimal failing regression test.
2. Run only that test with an outer timeout and confirm the expected failure.
3. Implement the smallest complete fix.
4. Run the targeted test with an outer timeout and confirm it passes.
5. Update the ledger and commit the test, fix, and ledger entry together.

### Task 1: Create The Audit Contract And Durable Security Documents

**Files:**
- Create: `src/__tests__/docs/security-audit.test.ts`
- Create: `SECURITY.md`
- Create: `docs/security/threat-model.md`
- Create: `docs/security/audit-2026-09.md`
- Create: `docs/security/audit-2026-09-inventory.tsv`
- Create: `docs/security/oss-publication-checklist.md`
- Reference: `docs/plans/2026-09-01-private-oss-readiness-security-design.md`

**Step 1: Write the failing documentation and inventory test**

```ts
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "../../..");
const read = (path: string): string => readFileSync(resolve(root, path), "utf8");

const requiredDocs = [
	"SECURITY.md",
	"docs/security/threat-model.md",
	"docs/security/audit-2026-09.md",
	"docs/security/audit-2026-09-inventory.tsv",
	"docs/security/oss-publication-checklist.md",
];

function inAuditScope(path: string): boolean {
	if (/^src\/.*\.(ts|tsx|py|sh)$/.test(path)) return true;
	if (/^tests\/.*\.(ts|tsx|py|sh)$/.test(path)) return true;
	if (/^scripts\/.*\.(ts|py|sh)$/.test(path)) return true;
	if (/^examples\/.*\.(c|cc|cpp|h|hpp|rs|go|java|r|R|py|ts)$/.test(path)) return true;
	if (/^\.github\/workflows\/.*\.ya?ml$/.test(path)) return true;
	if (/^docker\//.test(path)) return true;
	return [
		"package.json",
		"bun.lock",
		"bunfig.toml",
		".tool-versions",
		"tsconfig.json",
		"biome.json",
		"aerotui.json",
		".gitignore",
		".gitattributes",
	].includes(path);
}

describe("private readiness security audit", () => {
	test("durable security documents exist", () => {
		for (const path of requiredDocs) expect(existsSync(resolve(root, path)), path).toBe(true);
	});

	test("inventory covers every current shipped source and workflow", () => {
		const git = Bun.spawnSync(["git", "ls-files"], { cwd: root, stdout: "pipe" });
		expect(git.exitCode).toBe(0);
		const tracked = new TextDecoder()
			.decode(git.stdout)
			.trim()
			.split("\n")
			.filter(inAuditScope)
			.sort();
		const rows = read("docs/security/audit-2026-09-inventory.tsv")
			.trim()
			.split("\n")
			.slice(1)
			.map((line) => line.split("\t")[0])
			.sort();
		expect(rows).toEqual(tracked);
	});

	test("a complete gate contains no pending inventory rows", () => {
		const audit = read("docs/security/audit-2026-09.md");
		if (!audit.includes("Gate status: complete")) return;
		const pending = read("docs/security/audit-2026-09-inventory.tsv")
			.split("\n")
			.filter((line) => line.endsWith("\tpending"));
		expect(pending).toEqual([]);
	});
});
```

**Step 2: Run the test and confirm the missing-document failure**

Run: `timeout 60s bun test --timeout 30000 src/__tests__/docs/security-audit.test.ts`

Expected: FAIL because `docs/security/*` does not exist.

**Step 3: Create the security document scaffolds**

`SECURITY.md` starts with the approved private reporting route, current `0.7.x` and default-branch support, report contents, and the deferred GitHub private-reporting route. Task 14 edits it together with the final reader-facing copy. `docs/security/threat-model.md` copies the approved assets, actors, trust boundaries, and exclusions from the design document. `docs/security/audit-2026-09.md` starts with `Gate status: in progress`, the baseline commit, scanner versions, finding template, and one section for each of the eight audit batches. `docs/security/oss-publication-checklist.md` starts with this warning:

```markdown
> This checklist does not authorize publication. Keep the repository private
> until the owner explicitly instructs otherwise.
```

Generate `docs/security/audit-2026-09-inventory.tsv` from `git ls-files` using the same `inAuditScope` rule. Its tab-separated header is:

```text
path	batch	status
```

Assign each path to batches `1` through `8` and start every status as `pending`. Valid closing statuses are `reviewed-clean`, `fixed`, `disproved`, `unreachable`, and `accepted`.

**Step 4: Run the test and confirm the scaffold passes**

Run: `timeout 60s bun test --timeout 30000 src/__tests__/docs/security-audit.test.ts`

Expected: PASS with `Gate status: in progress`; inventory coverage must match exactly.

**Step 5: Commit**

```bash
git add src/__tests__/docs/security-audit.test.ts SECURITY.md docs/security/threat-model.md docs/security/audit-2026-09.md docs/security/audit-2026-09-inventory.tsv docs/security/oss-publication-checklist.md
git commit -m "docs: establish private security audit ledger"
```

### Task 2: Capture Reproducible Scanner Baselines

**Files:**
- Modify: `docs/security/audit-2026-09.md`
- Modify: `docs/security/audit-2026-09-inventory.tsv`
- Inspect: `package.json`
- Inspect: `bun.lock`
- Inspect: `.gitignore`

**Step 1: Record exact tool and repository state**

Run once:

```bash
timeout 30s bun --version
timeout 30s git rev-parse HEAD
timeout 30s gh repo view sebishogun/Aerotui --json visibility
```

Expected: Bun `1.3.14`; a baseline SHA; GitHub visibility `PRIVATE`.

**Step 2: Run the dependency baseline**

Run: `timeout 180s bun audit`

Expected initial result: nonzero, currently 60 advisories. Copy package paths, advisory IDs, and counts into the ledger. Do not call a transitive advisory reachable until its vulnerable API has a production input path.

**Step 3: Run the pinned secret scanner**

Run:

```bash
timeout 300s docker run --rm -v "$PWD:/repo:ro" ghcr.io/gitleaks/gitleaks@sha256:cdbb7c955abce02001a9f6c9f602fb195b7fadc1e812065883f695d1eeaba854 detect --source=/repo --no-banner --redact
```

Expected: exit 0. If it reports a candidate, do not paste secret material into the ledger; record only the rule ID, path, commit, and remediation status.

**Step 4: Inspect lifecycle-script trust**

Run: `timeout 60s bun pm untrusted`

Expected: a bounded list. Record every lifecycle script and whether it is required. Do not add a package to `trustedDependencies` without tracing its script.

**Step 5: Update inventory dispositions for manifests and scanner config**

Mark only the inspected manifest/config rows. Keep dependency findings open for Task 3.

**Step 6: Commit the baseline evidence**

```bash
git add docs/security/audit-2026-09.md docs/security/audit-2026-09-inventory.tsv
git commit -m "docs: record security scanner baselines"
```

### Task 3: Remediate Dependency Advisories And Pin The Toolchain

**Files:**
- Modify: `package.json`
- Modify: `bun.lock`
- Modify: `.tool-versions`
- Test: `src/__tests__/visualization/dataset-export.test.ts`
- Test: `src/__tests__/mcp/lazy-router.test.ts`
- Test: `src/__tests__/docs/security-audit.test.ts`
- Modify: `docs/security/audit-2026-09.md`

**Step 1: Preserve behavior with targeted tests**

Run:

```bash
timeout 120s bun test --timeout 60000 src/__tests__/visualization/dataset-export.test.ts
timeout 180s bun test --timeout 60000 src/__tests__/mcp/
timeout 180s bun test --timeout 60000 src/__tests__/ai/
```

Expected: PASS before dependency changes.

**Step 2: Pin Bun and update direct dependencies through their supported ranges**

Set `packageManager` to `bun@1.3.14`, set `.tool-versions` to `bun 1.3.14`, then run `timeout 180s bun update` once. Prefer parent-package updates over transitive overrides.

**Step 3: Remove the known vulnerable SheetJS package source**

If npm still resolves `xlsx@0.18.5`, replace it with the fixed official SheetJS tarball, pinned to a concrete version and lockfile integrity:

Run: `timeout 180s bun add 'xlsx@https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz'`

Keep the existing synchronous `polarToXlsx` API and round-trip test. Record the tarball URL and resulting integrity in the ledger.

**Step 4: Re-run the audit and triage residual advisories**

Run: `timeout 180s bun audit`

Expected: zero advisories, or a smaller set where every residual advisory has a ledger ID and a demonstrated unreachable code path. The gate remains open for any reachable advisory. Use `overrides` only when the parent cannot update and the targeted test proves compatibility.

**Step 5: Re-run targeted tests and typecheck**

Run:

```bash
timeout 180s bun test --timeout 60000 src/__tests__/visualization/dataset-export.test.ts src/__tests__/mcp/ src/__tests__/ai/
timeout 180s bun run typecheck
```

Expected: PASS.

**Step 6: Update the ledger and commit**

```bash
git add package.json bun.lock .tool-versions docs/security/audit-2026-09.md docs/security/audit-2026-09-inventory.tsv
git commit -m "fix: remediate dependency audit findings"
```

### Task 4: Harden Private Workflows Without Changing The Runner Contract

**Files:**
- Create: `src/__tests__/integration/workflow-security.test.ts`
- Modify: `.github/workflows/ci.yml`
- Modify: `.github/workflows/nightly-integration.yml`
- Modify: `.github/workflows/release.yml`
- Modify: `.github/workflows/release-full.yml`
- Modify: `.github/workflows/update-release-badge.yml`
- Modify: `docs/security/audit-2026-09.md`
- Modify: `docs/security/oss-publication-checklist.md`

**Step 1: Write the failing workflow contract**

```ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const names = ["ci.yml", "nightly-integration.yml", "release.yml", "release-full.yml", "update-release-badge.yml"];
const workflows = names.map((name) => ({ name, text: readFileSync(`.github/workflows/${name}`, "utf8") }));

describe("workflow security contract", () => {
	test("never executes contributor code through pull_request_target", () => {
		for (const { name, text } of workflows) expect(text, name).not.toContain("pull_request_target");
	});

	test("pins every external action to an immutable commit", () => {
		for (const { name, text } of workflows) {
			for (const match of text.matchAll(/uses:\s+([^@\s]+)@([^\s#]+)/g)) {
				expect(match[2], `${name}: ${match[1]}`).toMatch(/^[0-9a-f]{40}$/);
			}
		}
	});

	test("read-only workflows declare least privilege and discard checkout credentials", () => {
		for (const name of ["ci.yml", "nightly-integration.yml"]) {
			const text = workflows.find((workflow) => workflow.name === name)!.text;
			expect(text).toMatch(/permissions:\s*\n\s+contents:\s+read/);
			expect(text).toMatch(/persist-credentials:\s+false/);
		}
	});
});
```

**Step 2: Run the test and confirm it fails on floating action tags**

Run: `timeout 60s bun test --timeout 30000 src/__tests__/integration/workflow-security.test.ts`

Expected: FAIL on `@v5`, `@v7`, and `@v2`, and on missing read-only workflow permissions.

**Step 3: Apply immutable action pins and least privilege**

Use these resolved official tag commits, retaining a version comment beside each SHA:

- `actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09` (`v5`)
- `actions/github-script@f28e40c7f34bde8b3046d885e986cb6290c5673b` (`v7`)
- `softprops/action-gh-release@3bb12739c298aeb8a4eeaf626c5b8d85266b0e65` (`v2`)

Add a top-level block containing `permissions:` and `contents: read`, plus `persist-credentials: false`, to read-only CI/nightly checkouts. Scope release permissions by job: only tag/release/badge jobs that push receive `contents: write`; only the dispatch job receives `actions: write`. Preserve credential persistence only where a documented trusted release push requires it.

Do not remove `pull_request`, change `[self-hosted, linux]`, change the Bun 1.3.14 container, or remove the private cache volume in this task. Those changes remain in the owner-authorized OSS checklist.

**Step 4: Run workflow and release contracts**

Run:

```bash
timeout 120s bun test --timeout 60000 src/__tests__/integration/workflow-security.test.ts src/__tests__/integration/cli-build-safety.test.ts src/__tests__/integration/release-contract.test.ts
```

Expected: PASS.

**Step 5: Record dispositions and commit**

```bash
git add .github/workflows/ci.yml .github/workflows/nightly-integration.yml .github/workflows/release.yml .github/workflows/release-full.yml .github/workflows/update-release-badge.yml src/__tests__/integration/workflow-security.test.ts docs/security/audit-2026-09.md docs/security/audit-2026-09-inventory.tsv docs/security/oss-publication-checklist.md
git commit -m "ci: harden trusted workflow boundaries"
```

### Task 5: Prove And Fix OpenVSP Download And Archive Integrity

**Files:**
- Modify: `src/__tests__/integrations/openvsp/vsp-install-download.test.ts`
- Modify: `src/integrations/openvsp/installer.ts`
- Modify: `scripts/install-openvsp-linux.sh`
- Modify: `docs/security/audit-2026-09.md`

**Step 1: Add failing checksum and archive-path tests**

Add fixtures that prove:

- a downloaded file with the wrong SHA-256 is rejected before `unzip` runs;
- absolute archive members are rejected;
- `../` archive members are rejected;
- a valid nested `OpenVSP-<version>-Linux/...` archive proceeds; and
- cleanup preserves a prior install on every rejection.

Inject a `DownloadInfo` test value into `VSPInstaller` rather than weakening production hashes. Use the SHA-256 of the test fixture bytes as the passing value and a 64-zero-character hash as the mismatch.

**Step 2: Run the tests and confirm the integrity case fails**

Run: `timeout 180s bun test --timeout 60000 src/__tests__/integrations/openvsp/vsp-install-download.test.ts`

Expected: FAIL because `DownloadInfo.sha256` is currently unused and archive members are not preflighted.

**Step 3: Implement download verification and extraction preflight**

- Require `sha256` for every reachable `DOWNLOAD_URLS` entry.
- Download with `curl --fail --location --proto =https --tlsv1.2` in argv form.
- Calculate SHA-256 before extraction and compare with `timingSafeEqual` over decoded bytes.
- List ZIP members before extraction and reject an absolute path, drive-prefixed path, NUL, or any normalized `..` escape.
- Extract only after both checks pass.
- Keep the existing same-filesystem staging, rollback, and cleanup transaction.
- Resolve and record the official OpenVSP asset hash once; do not fetch an unpinned replacement at runtime.
- Recheck the shell installer hashes and archive paths without changing its no-sudo model.

Delete `getSudoAskpass` if its call count remains zero. Do not retain a dormant predictable `/tmp/aerotui-askpass.sh` writer.

**Step 4: Run installer security tests**

Run:

```bash
timeout 240s bun test --timeout 60000 src/__tests__/integrations/openvsp/vsp-install-download.test.ts src/__tests__/integrations/openvsp/temp-security.test.ts
timeout 60s shellcheck -S error scripts/install-openvsp-linux.sh
```

Expected: PASS.

**Step 5: Record findings and commit**

```bash
git add src/integrations/openvsp/installer.ts src/__tests__/integrations/openvsp/vsp-install-download.test.ts scripts/install-openvsp-linux.sh docs/security/audit-2026-09.md docs/security/audit-2026-09-inventory.tsv
git commit -m "fix(openvsp): verify downloaded installer payloads"
```

### Task 6: Harden Remaining Installer, Native-Addon, And Container Supply Chains

**Files:**
- Create: `src/__tests__/integration/native-addon-fetch-security.test.ts`
- Modify: `scripts/ci/fetch-native-opentui.ts`
- Modify: `scripts/install.sh`
- Modify: `src/integrations/neuralfoil/installer.ts`
- Modify: `src/integrations/ai-cli/agents.ts`
- Modify: `src/integrations/deps/docker.ts`
- Modify: `docker/Dockerfile`
- Modify: `docker/compose.yml`
- Modify: `src/__tests__/integration/install-script-safety.test.ts`
- Modify: `src/__tests__/integrations/docker-async.test.ts`
- Modify: `docs/security/audit-2026-09.md`

**Step 1: Write failing native-addon integrity tests**

Refactor `scripts/ci/fetch-native-opentui.ts` so pure helpers can be imported without running `main`. Test that:

- registry metadata must include both `dist.tarball` and `dist.integrity`;
- a mismatched SHA-512 SRI value rejects the bytes;
- tar members with absolute or parent-traversal paths are rejected; and
- a temporary download directory is unique and removed on success and failure.

**Step 2: Run targeted tests and confirm failure**

Run: `timeout 120s bun test --timeout 60000 src/__tests__/integration/native-addon-fetch-security.test.ts src/__tests__/integration/install-script-safety.test.ts`

Expected: FAIL because the fetcher currently ignores `dist.integrity` and writes a predictable tarball path.

**Step 3: Implement the smallest supply-chain fixes**

- Verify npm SRI before writing or extracting each OpenTUI tarball.
- Preflight tar members and extract from an owner-private `mkdtemp` directory removed in `finally`.
- Change source installation to `bun install --frozen-lockfile`.
- Pin direct NeuralFoil to the audited version (`neuralfoil==0.3.3`) and record compatible NumPy bounds instead of an unconstrained upgrade.
- Verify every AI CLI install command names a real official package, then pin the selected version in the agent descriptor. A missing package is a failed audit disposition, not a fallback to an unofficial package.
- Replace executable container `:latest` references with a digest, or fail closed and require an explicit image override until an audited digest exists.
- Pin the Docker base image digest, OpenVSP download checksum, source commit, and Python dependency versions. Remove `make ... || true`.
- Reduce `docker/compose.yml` mounts and networking to the files and sockets each workflow requires. Do not mount the whole host `/tmp` or use host networking without a documented, tested requirement.

**Step 4: Run targeted verification**

Run:

```bash
timeout 180s bun test --timeout 60000 src/__tests__/integration/native-addon-fetch-security.test.ts src/__tests__/integration/install-script-safety.test.ts src/__tests__/integrations/docker-async.test.ts
timeout 60s shellcheck -S error scripts/install.sh scripts/install-openvsp-linux.sh scripts/build-binary.sh
timeout 1200s docker build -t aerotui-security-audit:local docker/
```

Expected: PASS; the Docker image is local only and is not pushed.

**Step 5: Re-run dependency and secret scans**

Run:

```bash
timeout 180s bun audit
timeout 300s docker run --rm -v "$PWD:/repo:ro" ghcr.io/gitleaks/gitleaks@sha256:cdbb7c955abce02001a9f6c9f602fb195b7fadc1e812065883f695d1eeaba854 detect --source=/repo --no-banner --redact
```

Expected: no untriaged result.

**Step 6: Commit**

```bash
git add scripts/ci/fetch-native-opentui.ts scripts/install.sh src/integrations/neuralfoil/installer.ts src/integrations/ai-cli/agents.ts src/integrations/deps/docker.ts docker/Dockerfile docker/compose.yml src/__tests__/integration/native-addon-fetch-security.test.ts src/__tests__/integration/install-script-safety.test.ts src/__tests__/integrations/docker-async.test.ts docs/security/audit-2026-09.md docs/security/audit-2026-09-inventory.tsv
git commit -m "fix: pin installer and container supply chains"
```

### Task 7: Close Generated-Script Injection Boundaries

**Files:**
- Modify: `src/__tests__/integrations/openvsp/script-bridge.test.ts`
- Modify: `src/integrations/openvsp/script-bridge.ts`
- Modify: `src/__tests__/visualization/dataset-export.test.ts`
- Modify: `src/visualization/dataset-export.ts`
- Modify: `src/__tests__/integrations/openvsp/display-fix.test.ts`
- Modify: `src/integrations/openvsp/display-fix.ts`
- Modify: `src/__tests__/integrations/foam-vtk.test.ts`
- Inspect: `src/integrations/openfoam/service.ts`
- Modify: `docs/security/audit-2026-09.md`

**Step 1: Add failing AngelScript regressions**

Use a payload containing quotes, backslashes, a newline, and a second statement. Cover `generateFuselageScript`, `generateGliderScript`, `generateGAScript`, `generateUAVScript`, and `generateExportScript`. Assert that every name, input path, output path, and printed path appears only through `escapeAngelScriptString`.

**Step 2: Run and confirm the raw interpolation failure**

Run: `timeout 120s bun test --timeout 60000 src/__tests__/integrations/openvsp/script-bridge.test.ts`

Expected: FAIL for the generators that currently interpolate raw strings.

**Step 3: Route every AngelScript literal through the existing escaper**

Do not create a second escaping implementation. Reuse `escapeAngelScriptString` for `SetGeomName`, `ReadVSPFile`, `WriteVSPFile`, `ExportFile`, and `Print` values.

**Step 4: Add and fix the generated-Matplotlib regression**

Add a `settings.color` payload such as `red"); __import__("pathlib").Path("pwned").touch(); #`. Assert the payload is represented as one Python string literal and never closes the `color=` argument. Use `JSON.stringify` for Python-compatible string literals rather than hand-built quotes.

Run: `timeout 120s bun test --timeout 60000 src/__tests__/visualization/dataset-export.test.ts`

Expected before fix: FAIL. Expected after fix: PASS.

**Step 5: Prove shell quoting for generated launch and OpenFOAM scripts**

Add quote, command-substitution, newline, and whitespace fixtures for every environment or path interpolated by `generateLaunchScript` and `runAirfoilCFD`. Use a single shell-quote helper per file, numeric finiteness checks for numeric fields, and argv-form execution wherever shell syntax is not required.

Run:

```bash
timeout 180s bun test --timeout 60000 src/__tests__/integrations/openvsp/display-fix.test.ts src/__tests__/integrations/foam-vtk.test.ts
```

Expected: malicious fixture values remain literal and create no marker file.

**Step 6: Update the ledger and commit**

```bash
git add src/integrations/openvsp/script-bridge.ts src/integrations/openvsp/display-fix.ts src/integrations/openfoam/service.ts src/visualization/dataset-export.ts src/__tests__/integrations/openvsp/script-bridge.test.ts src/__tests__/integrations/openvsp/display-fix.test.ts src/__tests__/integrations/foam-vtk.test.ts src/__tests__/visualization/dataset-export.test.ts docs/security/audit-2026-09.md docs/security/audit-2026-09-inventory.tsv
git commit -m "fix: escape generated solver scripts"
```

### Task 8: Harden Temporary Files, Process Trees, And OS Launchers

**Files:**
- Create: `src/analysis/xfoil/temp.ts`
- Modify: `src/analysis/xfoil/wrapper.ts`
- Modify: `src/analysis/xfoil/persistent-wrapper.ts`
- Modify: `src/visualization/xfoil-graphics.ts`
- Modify: `src/integrations/openfoam/service.ts`
- Modify: `src/integrations/openvsp/fea-solve.ts`
- Modify: `src/core/paths.ts`
- Modify: `src/mcp/server.ts`
- Modify tests under: `src/__tests__/analysis/`, `src/__tests__/integrations/`, `src/__tests__/core/`, `src/__tests__/mcp/`
- Modify: `docs/security/audit-2026-09.md`

**Step 1: Add failing symlink-preplant and cleanup tests**

Prove or disprove these candidates with temporary fixtures:

- XFOIL input/output names under a world-writable temp directory;
- persistent XFOIL session cleanup currently using a shell command;
- OpenFOAM's temporary airfoil OBJ directory on success, solver failure, abort, and timeout;
- CalculiX grandchildren after timeout or abort;
- MCP `export_figures` defaulting to a shared predictable directory; and
- Windows `openCommand` handling a target containing `&`, `|`, `^`, quotes, and spaces.

**Step 2: Run focused tests and confirm only demonstrated failures**

Run:

```bash
timeout 180s bun test --timeout 60000 src/__tests__/analysis/xfoil-cleanup.test.ts src/__tests__/analysis/xfoil-persistent-session.test.ts
timeout 180s bun test --timeout 60000 src/__tests__/integrations/cfd-abort.test.ts src/__tests__/integrations/cfd-vtk-timeout.test.ts src/__tests__/integrations/openvsp/fea-solve.test.ts
timeout 120s bun test --timeout 60000 src/__tests__/core/paths.test.ts src/__tests__/mcp/
```

Expected: candidate-specific failures only. Record disproofs rather than changing safe code.

**Step 3: Implement owner-private temporary storage and bounded process cleanup**

- Put all XFOIL temporary files under one owner-private per-user directory with unique per-operation names and `finally` cleanup.
- Replace shell-based `rm` with filesystem unlink/removal APIs.
- Remove OpenFOAM temporary geometry directories in `finally`.
- Route CalculiX through the shared detached process-tree runner and reap on timeout/abort.
- Put default MCP figure exports under an ensured AeroTUI export directory.
- Use a Windows launcher form that does not pass a user-controlled target through `cmd.exe` metacharacter parsing; preserve argv-only launch on POSIX.

Do not modify user-selected explicit export paths. The security property is literal path handling, not confinement of an explicitly requested destination.

**Step 4: Run the focused tests**

Repeat the commands from Step 2.

Expected: PASS.

**Step 5: Commit**

After inspecting the diff, stage only the Task 8 source files, the focused tests changed in Steps 1-4, and the two audit ledger files.

```bash
git commit -m "fix: secure temporary process boundaries"
```

### Task 9: Enforce Private Local Persistence

**Files:**
- Modify: `src/core/paths.ts`
- Modify: `src/core/atomic-write.ts`
- Modify: `src/data/sqlite/connection.ts`
- Modify: `src/data/chat-history-db.ts`
- Modify: `src/tui/logger.ts`
- Modify: `src/tui/session.ts`
- Modify: `src/integrations/ai-cli/context.ts`
- Modify tests under: `src/__tests__/core/`, `src/__tests__/data/`, `src/__tests__/tui/`, `src/__tests__/integrations/`
- Modify: `docs/security/audit-2026-09.md`

**Step 1: Write file-mode and symlink tests using isolated homes**

With `AEROTUI_HOME` set to a fresh temp directory, create each database, session, log, context file, MCP configuration backup, and atomic write. On POSIX assert private directories are no broader than `0700` and sensitive files no broader than `0600`. Test a pre-planted symlink at each security-sensitive atomic-write destination.

Do not inspect or change the real home directory.

**Step 2: Run and confirm the current mode failures**

Run:

```bash
timeout 180s bun test --timeout 60000 src/__tests__/core/paths.test.ts src/__tests__/core/atomic-write.test.ts src/__tests__/data/ src/__tests__/tui/session.test.ts src/__tests__/integrations/mcp-setup.test.ts
```

Expected: new POSIX mode assertions fail where default umask currently creates broader files.

**Step 3: Centralize private creation without adding hot-path I/O**

- Add an explicit owner-private directory creation helper; call it at storage initialization, not per record or render.
- Create new sensitive files as `0600` and directories as `0700` on POSIX.
- Tighten existing default AeroTUI data directories only when owned by the current user. Do not chmod an arbitrary user-selected export directory.
- Use exclusive temporary creation for atomic writes and reject a symlink destination where overwriting through it would cross a trust boundary.
- Preserve Windows behavior without fake POSIX mode assertions.
- Remove stale `.aerotui.bak` files after a successful MCP configuration transaction, or retain them at `0600` only when rollback still needs them.

**Step 4: Run targeted tests**

Repeat Step 2. Expected: PASS.

**Step 5: Commit**

After inspecting the diff, stage only the Task 9 storage files, their focused tests, and the two audit ledger files.

```bash
git commit -m "fix: keep local application data private"
```

### Task 10: Validate MCP Paths, Normalization, Logging, And Work Bounds

**Files:**
- Modify: `src/mcp/catalog.ts`
- Modify: `src/mcp/server.ts`
- Modify: `src/tui/design-snapshots.ts`
- Modify: `src/core/vault.ts`
- Modify: `src/optimization/headless.ts`
- Modify tests under: `src/__tests__/mcp/`, `src/__tests__/tui/design-snapshots.test.ts`, `src/__tests__/core/vault.test.ts`
- Modify: `docs/security/audit-2026-09.md`

**Step 1: Add failing adversarial boundary tests**

Cover:

- snapshot IDs containing `../`, absolute paths, separators, NUL, and overlong strings;
- vault IDs through every save/delete path to prove whether attacker-chosen IDs are reachable;
- `execute_tool` arguments nested beyond 32 object/array levels;
- arrays large enough to make normalization itself expensive before Zod runs;
- optimizer `population` and `generations` values that are negative, fractional, non-finite, or above documented maxima; and
- sensitive/raw argument values appearing on MCP stderr.

**Step 2: Run targeted tests and separate findings from disproofs**

Run:

```bash
timeout 180s bun test --timeout 60000 src/__tests__/mcp/ src/__tests__/tui/design-snapshots.test.ts src/__tests__/core/vault.test.ts
```

Expected: snapshot traversal, normalization-depth, resource-bound, and raw-log tests expose any reachable gaps. The vault traversal candidate may be disproved if IDs are generated exclusively; record that trace.

**Step 3: Implement boundary validation once**

- Add one snapshot-ID validator and use it in restore, compare, note, and delete operations.
- Apply finite integer min/max constraints in the Zod catalog before expensive work.
- Cap normalization depth and aggregate array/object entries before recursive descent.
- Log tool names and bounded diagnostics, never raw argument objects by default.
- Keep explicit user-selected model/export paths literal and documented; do not silently rewrite them.

**Step 4: Audit all 59 MCP handlers against the catalog**

For every handler, record schema, read/write/delete/spawn sink, resource bound, and disposition. Run catalog parity tests after each schema change.

Run:

```bash
timeout 180s bun test --timeout 60000 src/__tests__/mcp/tools-registry.parity.test.ts src/__tests__/mcp/catalog-derivation.test.ts src/__tests__/mcp/lazy-router.test.ts
```

Expected: PASS.

**Step 5: Commit**

After inspecting the diff, stage only the Task 10 boundary files, their focused tests, and the two audit ledger files.

```bash
git commit -m "fix(mcp): bound privileged tool inputs"
```

### Task 11: Secure Local IPC And Imported Data Bounds

**Files:**
- Modify: `src/analysis/neuralfoil/python-bridge.ts`
- Modify: `scripts/neuralfoil_socket_utils.py`
- Modify: `scripts/neuralfoil_server.py`
- Modify: `scripts/test_neuralfoil_socket_utils.py`
- Modify: `src/core/airfoil.ts`
- Modify: `src/data/uiuc/parser.ts`
- Modify tests under: `src/__tests__/analysis/`, `src/__tests__/core/`, `src/__tests__/data/`
- Modify: `docs/security/audit-2026-09.md`

**Step 1: Prove the socket-impersonation candidate**

Create a fake live socket at the current predictable per-UID path before the real server starts. Prove whether the TypeScript client connects to it and accepts a forged response. Keep the fixture inside a temp directory and never bind the user's real default socket.

**Step 2: Run the IPC tests**

Run:

```bash
timeout 180s bun test --timeout 60000 src/__tests__/analysis/neuralfoil-server.test.ts src/__tests__/analysis/neuralfoil-bridge.test.ts src/__tests__/analysis/neuralfoil-start-race.test.ts
timeout 60s python3 scripts/test_neuralfoil_socket_utils.py
```

Expected: either a demonstrated impersonation failure or a recorded disproof based on ownership checks.

**Step 3: Move the socket into an owner-private runtime directory if confirmed**

Mirror one path algorithm in TypeScript and Python: an `AEROTUI_HOME`-scoped `run` directory created as `0700`, with the socket as `0600` or `0700`. Verify directory ownership before unlinking stale entries. Preserve the explicit `--socket` test/operations override.

Do not add an authentication handshake if filesystem ownership already closes the boundary.

**Step 4: Add imported-data size and finiteness tests**

Set explicit limits for DAT file bytes, coordinate count, line length, and finite coordinates. Cover Selig and Lednicer formats, UIUC imports, vault imports, and MCP airfoil use. Reject over-limit data before allocating per-point structures where the caller has file-size metadata.

**Step 5: Add NeuralFoil request-shape bounds**

Test frame size, array lengths, finite alpha/Re/Mach values, connection count, and subprocess-stdin framing. Keep vectorized analysis bulk-oriented and reject pathological shapes before model invocation.

**Step 6: Run targeted tests and commit**

Run:

```bash
timeout 240s bun test --timeout 60000 src/__tests__/analysis/neuralfoil-*.test.ts src/__tests__/core/airfoil.test.ts src/__tests__/data/
timeout 60s python3 scripts/test_neuralfoil_socket_utils.py
```

Expected: PASS.

After inspecting the diff, stage only the Task 11 IPC/parser files, their focused tests, and the two audit ledger files.

```bash
git commit -m "fix: secure local analysis input boundaries"
```

### Task 12: Sanitize Terminal Output And Protect Provider Data

**Files:**
- Create: `src/tui/terminal-text.ts`
- Create: `src/__tests__/tui/terminal-text.test.ts`
- Modify: `src/tui/tabs/AirfoilsTab.tsx`
- Modify: `src/tui/tabs/CfdTab.tsx`
- Modify: `src/tui/logger.ts`
- Modify: `src/ai/providers/openai-compat.ts`
- Modify: `src/integrations/ai-cli/context.ts`
- Inspect: `src/learn/clipboard.ts`
- Inspect: `src/tui/components/mcp/`
- Modify: `docs/security/audit-2026-09.md`

**Step 1: Write raw-terminal control-sequence regressions**

Use imported names and solver/model output containing CSI screen control, OSC-52 clipboard control, BEL, C0 controls, and bidi override characters. Assert raw fullscreen/log output cannot emit those controls while normal Unicode aerodynamic text remains intact.

**Step 2: Probe OpenTUI text behavior**

Render a `<text>` node containing ESC through the existing headless renderer and inspect the captured bytes. If OpenTUI neutralizes it, record the disproof and sanitize only manual raw-terminal sinks. If it emits the control byte, apply the same sanitizer at the shared untrusted text boundary.

**Step 3: Run and confirm the raw-sink failure**

Run: `timeout 120s bun test --timeout 60000 src/__tests__/tui/terminal-text.test.ts`

Expected: FAIL for direct ANSI string interpolation in fullscreen airfoil/CFD paths.

**Step 4: Implement one sanitizer for untrusted terminal text**

Strip terminal control bytes and bidi overrides at raw output sinks. Preserve newlines only for multiline solver logs. Do not pass Kitty, Sixel, OSC-52 clipboard payloads, or static application control sequences through this sanitizer; those are trusted encoders with separate tests.

**Step 5: Audit secrets, logs, provider requests, and diagnostics**

- Confirm API keys remain environment-only and never enter model context, chat history, status messages, MCP output, or logs.
- Redact recognized credential values from error stacks before writing logs.
- Confirm log files use the Task 9 private mode.
- Record that optional cloud providers receive prompts/content sent to them.
- Confirm MCP stdio has no network listener and document its same-user privilege boundary.
- Keep OSC-52 clipboard data base64-encoded and bounded by existing tests.

**Step 6: Run targeted tests and commit**

Run:

```bash
timeout 180s bun test --timeout 60000 src/__tests__/tui/terminal-text.test.ts src/__tests__/learn/clipboard.test.ts src/__tests__/ai/ src/__tests__/data/chat-history-db.test.ts
```

Expected: PASS.

After inspecting the diff, stage only the Task 12 terminal/provider files, their focused tests, and the two audit ledger files.

```bash
git commit -m "fix: sanitize untrusted terminal and provider data"
```

### Task 13: Complete The File-By-File Audit And Close Every Candidate

**Files:**
- Modify: `docs/security/audit-2026-09.md`
- Modify: `docs/security/audit-2026-09-inventory.tsv`
- Modify: any source and test file required by a newly confirmed finding

**Step 1: Review every pending row, in order, without bulk-closing**

Use these non-overlapping groups:

1. `src/analysis/`, `src/optimization/`, and solver adapters.
2. `src/core/`, `src/data/`, `src/config/`, and persistence.
3. `src/integrations/` and every process/download boundary.
4. `src/mcp/`, `src/cli/`, `src/ai/`, and `src/chat/`.
5. `src/tui/`, `src/visualization/`, `src/learn/`, and `src/tutorials/`.
6. `src/__tests__/`, `tests/`, and all executable fixtures, checking isolation and bounded cleanup.
7. `scripts/`, `examples/`, `.github/workflows/`, `docker/`, and manifests.

For each file, inspect input origins, expensive loops, allocations from untrusted sizes, process/file/network sinks, cleanup paths, errors/logs, and cross-module assumptions. Mark the row only after recording its disposition.

**Step 2: Apply the finding protocol to every new candidate**

Do not defer a reachable issue to a future roadmap. Add the failing test, prove impact, fix, verify, update the ledger, and commit before resuming the inventory.

**Step 3: Re-run inventory coverage**

Run: `timeout 60s bun test --timeout 30000 src/__tests__/docs/security-audit.test.ts`

Expected: PASS and exact path parity. `Gate status` remains `in progress` until independent review and final verification.

**Step 4: Commit each completed review group**

Use concise messages such as:

```bash
git commit -m "docs(security): close core and data audit batch"
git commit -m "docs(security): close TUI and rendering audit batch"
```

Each commit stages only that group's ledger, inventory, tests, and fixes.

### Task 14: Add The Student README, Security Policy, And Package Metadata

**Required skills:** Invoke `copy-editing` and `human-copywrite` before editing reader-facing copy.

**Files:**
- Modify: `README.md`
- Modify: `CONTRIBUTING.md`
- Modify: `package.json`
- Modify: `SECURITY.md`
- Modify: `src/__tests__/docs/security-audit.test.ts`
- Modify: `src/__tests__/docs/current-state-docs.test.ts`
- Modify: `docs/security/audit-2026-09.md`

**Step 1: Extend the failing docs contract**

Require:

- `SECURITY.md` exists and links to private reporting without a public issue route;
- README identifies AeroTUI as an educational engineering beta for aerospace students;
- README states the validation and non-safety-critical boundary;
- README distinguishes local operation from optional cloud AI data flow;
- README states that repository access is currently private;
- README links `SECURITY.md`, the threat model, learning guides, and `CONTRIBUTING.md`;
- package description exactly matches the approved design; and
- package keywords contain the approved topic concepts.

Run: `timeout 60s bun test --timeout 30000 src/__tests__/docs/security-audit.test.ts src/__tests__/docs/current-state-docs.test.ts`

Expected: FAIL on missing policy and copy.

**Step 2: Restructure the README without deleting technical evidence**

Keep screenshots, architecture, detailed features, installation detail, and status tables. Add, near the top:

- a one-paragraph educational engineering beta position;
- "What students learn" outcomes;
- "Educational use and validation" limits;
- "Local data and optional AI" boundaries; and
- a private-access note before clone commands.

Do not describe anonymous availability, package publication, certification, or complete security. Update `CONTRIBUTING.md` so its clone step says access is currently required.

**Step 3: Finalize the security policy**

`SECURITY.md` supports current `0.7.x` and the default branch. While private, authorized collaborators report directly to the owner through an existing private channel. It records the future GitHub "Report a vulnerability" route as inactive until explicit OSS authorization. Include report contents and coordinated-disclosure expectations without an unsupported response SLA.

**Step 4: Align package metadata**

Set:

```json
"description": "An educational terminal workspace for learning aerodynamics through airfoil, aircraft, CFD, and structural analysis."
```

Preserve existing keywords and add `aerospace-engineering`, `engineering-education`, `students`, `openfoam`, `fea`, `typescript`, and `bun`. Do not change `version`, publish configuration, exports, or release scripts.

**Step 5: Run documentation tests**

Run:

```bash
timeout 120s bun test --timeout 60000 src/__tests__/docs/security-audit.test.ts src/__tests__/docs/current-state-docs.test.ts src/__tests__/integration/readme-shots-script.test.ts
```

Expected: PASS.

**Step 6: Commit**

```bash
git add README.md CONTRIBUTING.md package.json SECURITY.md src/__tests__/docs/security-audit.test.ts src/__tests__/docs/current-state-docs.test.ts docs/security/audit-2026-09.md
git commit -m "docs: prepare student-facing private readiness metadata"
```

### Task 15: Apply Private Repository Metadata And Verify Visibility

**Files:**
- Modify: `docs/security/audit-2026-09.md`
- External state: GitHub description and topics only

**Step 1: Capture the precondition**

Run: `timeout 30s gh repo view sebishogun/Aerotui --json visibility,description,homepageUrl,repositoryTopics`

Expected: `visibility` is `PRIVATE`. Stop and ask the owner if it is not.

**Step 2: Apply only approved private-safe metadata**

Run:

```bash
timeout 60s gh repo edit sebishogun/Aerotui --description "An educational terminal workspace for learning aerodynamics through airfoil, aircraft, CFD, and structural analysis." --add-topic aerodynamics,airfoil,aerospace-engineering,engineering-education,terminal-ui,neuralfoil,xfoil,openvsp,openfoam,cfd,fea,model-context-protocol,typescript,bun
```

Do not pass `--visibility`, `--homepage`, or any publication flag.

**Step 3: Verify postcondition**

Run: `timeout 30s gh repo view sebishogun/Aerotui --json visibility,description,homepageUrl,repositoryTopics`

Expected: visibility remains `PRIVATE`, homepage remains unset, description matches exactly, and all 14 topics exist.

**Step 4: Record evidence and commit**

Record the command date and postcondition without copying credentials or unrelated repository settings.

```bash
git add docs/security/audit-2026-09.md
git commit -m "docs: record private repository metadata state"
```

### Task 16: Run Independent Security Reviews And Reopen Findings

**Files:**
- Modify: `docs/security/audit-2026-09.md`
- Modify: `docs/security/audit-2026-09-inventory.tsv`
- Modify: any test/source files required by review findings

**Step 1: Request three independent read-only reviews**

Review 1 traces untrusted input to process and filesystem sinks. Review 2 covers CI, release, dependencies, installers, downloads, archives, and containers. Review 3 covers MCP, IPC, resource bounds, secrets, terminal output, and provider data. Each reviewer reads the whole diff and ledger, receives the repository performance tenets, runs no unbounded command, and edits nothing.

**Step 2: Triage every review claim**

For each claim, reproduce or disprove it. Any substantive confirmed issue reopens the gate and follows the test-first finding protocol. Do not close a claim by reviewer consensus alone.

**Step 3: Run targeted tests after each remediation**

Use the exact subsystem command already listed in the owning task, with an explicit outer timeout.

**Step 4: Record review evidence and commit**

After inspecting the diff, stage only the exact files changed to close the independent review findings and the two audit ledger files.

```bash
git commit -m "fix: close independent security review findings"
```

Skip the commit if all reviews are clean and only ledger evidence changed; then commit only the ledger as `docs(security): record independent review results`.

### Task 17: Close The Private Readiness Gate And Run Final Verification

**Files:**
- Modify: `docs/security/audit-2026-09.md`
- Modify: `docs/security/audit-2026-09-inventory.tsv`
- Verify: all changed files

**Step 1: Prove ledger closure before changing gate status**

Confirm every inventory row has one of `reviewed-clean`, `fixed`, `disproved`, `unreachable`, or owner-approved `accepted`. Confirm every confirmed finding is fixed and names a passing regression test and commit.

Change the ledger to `Gate status: complete`, then run:

Run: `timeout 60s bun test --timeout 30000 src/__tests__/docs/security-audit.test.ts`

Expected: PASS with no pending rows.

**Step 2: Run scanners once**

Run:

```bash
timeout 180s bun audit
timeout 300s docker run --rm -v "$PWD:/repo:ro" ghcr.io/gitleaks/gitleaks@sha256:cdbb7c955abce02001a9f6c9f602fb195b7fadc1e812065883f695d1eeaba854 detect --source=/repo --no-banner --redact
timeout 60s shellcheck -S error scripts/*.sh
```

Expected: no untriaged dependency or secret finding; shellcheck exits 0.

**Step 3: Run the complete local gate once**

Run:

```bash
timeout 180s bun run typecheck
timeout 180s bun run lint
timeout 900s bun test --isolate
timeout 300s bun run build
timeout 30s ./aerotui --version
timeout 30s git diff --check
```

Expected: typecheck, lint, all tests, build, binary smoke, and whitespace checks pass. Record exact counts and binary version in the ledger.

**Step 4: Verify GitHub remains private**

Run: `timeout 30s gh repo view sebishogun/Aerotui --json visibility`

Expected: `{"visibility":"PRIVATE"}`.

**Step 5: Commit final evidence**

```bash
git add docs/security/audit-2026-09.md docs/security/audit-2026-09-inventory.tsv
git commit -m "docs: close private security readiness gate"
```

**Step 6: Obtain push authorization and run authoritative CI**

If push authorization has not already been given for the implementation, ask once. After authorization:

```bash
timeout 120s git push origin fix/audit-remediation
```

Watch the single resulting workflow run with a bounded command, not a polling loop:

```bash
timeout 900s gh run watch <run-id> --exit-status
```

Expected: the authoritative private self-hosted CI passes typecheck, lint, isolated tests, compiled build, and binary verification. Record the run URL and conclusion in the ledger, commit that URL only if another authorized push will follow; otherwise report it in the final response.

## Deferred OSS Publication Gate

Do not execute these items under this plan. They require a new explicit owner instruction:

1. Move untrusted pull-request CI to GitHub-hosted runners.
2. Remove persistent cross-run caches from untrusted jobs.
3. Restrict self-hosted workflows to trusted manual revisions behind a protected environment.
4. Enable GitHub private vulnerability reporting, dependency alerts, and secret scanning.
5. Verify anonymous clone and student installation paths.
6. Change repository visibility.
7. Rerun the full security and CI gate after those changes.
