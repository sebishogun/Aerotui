# Open-Source Publication Checklist (Gate 2)

> Owner explicitly authorized public repository cutover, GitHub Pages site
> deployment, and `v1.0.0` publication on 2026-12-18.

Gate 2 is **ACTIVE**.

---

## 1. CI and Runner Security Hardening

- [x] Migrate untrusted `pull_request` CI workflows to GitHub-hosted runners (`ubuntu-latest`).
- [x] Remove persistent shared cache volumes from workflows handling untrusted pull requests (replaced by per-branch `actions/cache@v4.2.3`).
- [x] Eliminate all `self-hosted` runner usage across every workflow (enforced by `workflow-security.test.ts`).
- [x] Explicitly configure workflow token permissions to least privilege (`permissions: contents: read`; write scopes only on `release`, `create-tag`, `dispatch-release`, `update-badge`, and `pages.yml` `deploy`).
- [x] Disable checkout credential persistence (`with: persist-credentials: false`) in all public-facing workflows.
- [x] Pin all third-party GitHub Actions to immutable full-length 40-char commit SHAs (`actions/cache`, `actions/checkout`, `actions/configure-pages`, `actions/upload-pages-artifact`, `actions/deploy-pages`, `actions/upload-artifact`, `actions/download-artifact`, `actions/github-script`, `oven-sh/setup-bun`, `softprops/action-gh-release`).
- [x] Ensure untrusted contributor code is never executed via `pull_request_target` workflows.

## 2. GitHub Repository Security Settings

- [x] Enable GitHub Private Vulnerability Reporting under repository Security settings.
- [x] Enable Dependabot alerts, Dependabot security updates, and `.github/dependabot.yml` (`bun` + `github-actions`).
- [x] Enable GitHub Secret Scanning and push protection (historical upstream `bun-types` docs example triaged as false positive; 0 open alerts).
- [ ] Set default branch protection rules (require passing CI, linear history, signed commits where applicable).

## 3. Public Packaging and Distribution Verification

- [ ] Verify clean anonymous clone and setup instructions on a fresh environment.
- [ ] Verify that `SECURITY.md`, `LICENSE`, `CONTRIBUTING.md`, and `README.md` render correctly without internal links.
- [ ] Verify that no proprietary credentials, internal hostnames, or unreleased assets exist in git history.
- [ ] Confirm repository description and topics are populated.

## 4. Final Security and Verification Gate

- [ ] Re-run dependency audit (`bun audit`) and resolve any newly discovered high/critical advisories.
- [ ] Re-run secret scanner (`gitleaks`) across all branches and tags.
- [ ] Execute the full test suite (`bun test`) and confirm 100% pass rate.
- [ ] Execute `git diff --check` and verify zero whitespace/formatting defects.
- [ ] Verify all rows in `docs/security/audit-2026-09-inventory.tsv` have reached terminal non-pending status.
- [ ] Obtain final explicit sign-off from repository owner to change repository visibility to public.

---

## Gate 1 Workflow Hardening Status (Private Repository Baseline)

The following baseline workflow hardening controls were implemented in Gate 1 (`fix/audit-remediation`):
- **Immutable Action Pins:** All external GitHub Actions (`actions/checkout`, `actions/github-script`, `softprops/action-gh-release`) pinned to full 40-character commit SHAs with version comments.
- **Least Privilege Permissions:** Default top-level `permissions: contents: read` enforced across all workflows; write permissions scoped to specific trusted jobs only.
- **Checkout Credential Policy:** Read-only checkouts explicitly set `persist-credentials: false`. Persisted credentials (`persist-credentials: true`) restricted to trusted push steps (`release-full.yml`, `update-release-badge.yml`).
- **No `pull_request_target`:** Verified no `pull_request_target` triggers exist across workflows.
- **Toolchain Alignment:** All workflow container images aligned to `oven/bun:1.3.14`.
- **CI Dependency Audit:** Added bounded `timeout 180s bun audit` step in CI workflow.

*Note:* These controls harden private workflow execution but do not authorize open-source publication. All Gate 2 items (including runner migration from self-hosted to GitHub-hosted and ephemeral cache isolation) must be revalidated after explicit owner authorization.
