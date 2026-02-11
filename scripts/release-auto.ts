#!/usr/bin/env bun

type BumpType = "patch" | "minor" | "major";

interface Options {
	bump: BumpType;
	includeMacOS: boolean;
	tagOverride?: string;
	dryRun: boolean;
}

function decode(bytes: Uint8Array | null): string {
	if (!bytes) return "";
	return new TextDecoder().decode(bytes).trim();
}

function runCommand(command: string[], allowFailure = false): string {
	const proc = Bun.spawnSync({
		cmd: command,
		stdout: "pipe",
		stderr: "pipe",
	});

	const stdout = decode(proc.stdout);
	const stderr = decode(proc.stderr);

	if (proc.exitCode !== 0 && !allowFailure) {
		if (stdout) console.error(stdout);
		if (stderr) console.error(stderr);
		throw new Error(`Command failed (${proc.exitCode}): ${command.join(" ")}`);
	}

	if (proc.exitCode !== 0 && allowFailure) {
		return "";
	}

	return stdout;
}

function parseArgs(argv: string[]): Options {
	let bump: BumpType = "patch";
	let includeMacOS = true;
	let tagOverride: string | undefined;
	let dryRun = false;

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--bump" && argv[i + 1]) {
			const value = argv[i + 1] as BumpType;
			if (value === "patch" || value === "minor" || value === "major") {
				bump = value;
				i++;
				continue;
			}
			throw new Error(`Invalid --bump value: ${value} (use patch|minor|major)`);
		}

		if (arg === "--minor") {
			bump = "minor";
			continue;
		}

		if (arg === "--major") {
			bump = "major";
			continue;
		}

		if (arg === "--patch") {
			bump = "patch";
			continue;
		}

		if (arg === "--no-macos") {
			includeMacOS = false;
			continue;
		}

		if (arg === "--tag" && argv[i + 1]) {
			tagOverride = argv[i + 1];
			i++;
			continue;
		}

		if (arg === "--dry-run") {
			dryRun = true;
			continue;
		}

		if (arg === "--help" || arg === "-h") {
			console.log(`
Auto release helper

Usage:
  bun run release:auto [options]

Options:
  --bump patch|minor|major   Version bump type (default: patch)
  --minor                    Shortcut for --bump minor
  --major                    Shortcut for --bump major
  --patch                    Shortcut for --bump patch
  --tag vX.Y.Z               Explicit tag override
  --no-macos                 Do not include macOS builds in dispatched Release workflow
  --dry-run                  Compute and print actions without creating/pushing tag
  --help                     Show this help
`);
			process.exit(0);
		}

		throw new Error(`Unknown argument: ${arg}`);
	}

	return { bump, includeMacOS, tagOverride, dryRun };
}

function normalizeTag(tag: string): string {
	const normalized = tag.startsWith("v") ? tag : `v${tag}`;
	if (!/^v\d+\.\d+\.\d+$/.test(normalized)) {
		throw new Error(`Invalid tag '${tag}'. Expected format vX.Y.Z`);
	}
	return normalized;
}

function bumpSemver(tag: string, bump: BumpType): string {
	const match = tag.match(/^v(\d+)\.(\d+)\.(\d+)$/);
	if (!match) {
		throw new Error(`Cannot parse semver tag: ${tag}`);
	}

	let major = Number(match[1]);
	let minor = Number(match[2]);
	let patch = Number(match[3]);

	switch (bump) {
		case "major":
			major += 1;
			minor = 0;
			patch = 0;
			break;
		case "minor":
			minor += 1;
			patch = 0;
			break;
		case "patch":
		default:
			patch += 1;
			break;
	}

	return `v${major}.${minor}.${patch}`;
}

function main(): void {
	const options = parseArgs(process.argv.slice(2));

	const branch = runCommand(["git", "branch", "--show-current"]);
	const dirty = runCommand(["git", "status", "--porcelain"]);

	if (dirty) {
		throw new Error("Working tree is not clean. Commit or stash changes before releasing.");
	}

	if (branch !== "main") {
		console.warn(`[warn] Current branch is '${branch}', not 'main'.`);
	}

	runCommand(["git", "fetch", "--tags", "origin"]);

	const tag = options.tagOverride
		? normalizeTag(options.tagOverride)
		: (() => {
			const latest = runCommand(["git", "tag", "-l", "v*", "--sort=-v:refname"]).split("\n").find(Boolean);
			if (!latest) return "v0.1.0";
			return bumpSemver(latest, options.bump);
		})();

	const remoteTag = runCommand(["git", "ls-remote", "--tags", "origin", `refs/tags/${tag}`], true);
	if (remoteTag) {
		throw new Error(`Tag already exists on origin: ${tag}`);
	}

	console.log(`\n[release] next tag: ${tag}`);
	console.log(`[release] include macOS builds: ${options.includeMacOS ? "yes" : "no"}`);

	if (options.dryRun) {
		console.log("[dry-run] Would run:");
		console.log(`  git tag -a ${tag} -m \"AeroTUI ${tag}\"`);
		console.log(`  git push origin ${tag}`);
		console.log(`  gh workflow run Release --ref ${tag} -f include_macos=${options.includeMacOS ? "true" : "false"}`);
		return;
	}

	runCommand(["git", "tag", "-a", tag, "-m", `AeroTUI ${tag}`]);
	runCommand(["git", "push", "origin", tag]);

	const ghVersion = runCommand(["gh", "--version"], true);
	if (!ghVersion) {
		console.log("\n[release] tag pushed, but GitHub CLI not found.");
		console.log(`[release] Manually run: gh workflow run Release --ref ${tag} -f include_macos=${options.includeMacOS ? "true" : "false"}`);
		return;
	}

	runCommand([
		"gh",
		"workflow",
		"run",
		"Release",
		"--ref",
		tag,
		"-f",
		`include_macos=${options.includeMacOS ? "true" : "false"}`,
	]);

	console.log(`\n[release] dispatched Release workflow for ${tag}`);
	console.log("[release] monitor with: gh run list --workflow Release --limit 5");
}

try {
	main();
} catch (error) {
	const msg = error instanceof Error ? error.message : String(error);
	console.error(`[release] ${msg}`);
	process.exit(1);
}
