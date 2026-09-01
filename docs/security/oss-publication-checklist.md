# Open-Source Publication Checklist (Gate 2)

> This checklist does not authorize publication. Keep the repository private
> until the owner explicitly instructs otherwise.

Gate 2 is currently **INACTIVE**. All items below are deferred until the repository owner explicitly authorizes the open-source publication process.

---

## 1. CI and Runner Security Hardening

- [ ] Migrate untrusted `pull_request` CI workflows to GitHub-hosted runners (`ubuntu-latest`).
- [ ] Remove persistent shared cache volumes from workflows handling untrusted pull requests.
- [ ] Restrict self-hosted runner workflows to manual execution on protected branches with authorized maintainers.
- [ ] Explicitly configure workflow token permissions to least privilege (`permissions: contents: read`).
- [ ] Disable checkout credential persistence (`with: persist-credentials: false`) in all public-facing workflows.
- [ ] Pin all third-party GitHub Actions to immutable full-length commit SHAs.
- [ ] Ensure untrusted contributor code is never executed via `pull_request_target` workflows.

## 2. GitHub Repository Security Settings

- [ ] Enable GitHub Private Vulnerability Reporting under repository Security settings.
- [ ] Enable Dependabot alerts and Dependabot security updates.
- [ ] Enable GitHub Secret Scanning and push protection.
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
