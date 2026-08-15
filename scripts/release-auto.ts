#!/usr/bin/env bun

export {};

type BumpType = "patch" | "minor" | "major";

interface Options {
	bump: BumpType;
	tagOverride?: string;
	releaseName?: string;
	releaseNotes?: string;
	releaseNotesFile?: string;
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
	let tagOverride: string | undefined;
	let releaseName: string | undefined;
	let releaseNotes: string | undefined;
	let releaseNotesFile: string | undefined;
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

		if (arg === "--tag" && argv[i + 1]) {
			tagOverride = argv[i + 1];
			i++;
			continue;
		}

		if (arg === "--name" && argv[i + 1]) {
			releaseName = argv[i + 1];
			i++;
			continue;
		}

		if (arg === "--notes" && argv[i + 1]) {
			releaseNotes = argv[i + 1];
			i++;
			continue;
		}

		if (arg === "--notes-file" && argv[i + 1]) {
			releaseNotesFile = argv[i + 1];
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
  --name "Release title"     Custom GitHub release title
  --notes "Text"             Custom GitHub release notes/description
  --notes-file path.md        Read release notes from file
  --dry-run                  Compute and print actions without creating/pushing tag
  --help                     Show this help
`);
			process.exit(0);
		}

		throw new Error(`Unknown argument: ${arg}`);
	}

	if (releaseNotes && releaseNotesFile) {
		throw new Error("Use either --notes or --notes-file, not both.");
	}

	return { bump, tagOverride, releaseName, releaseNotes, releaseNotesFile, dryRun };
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

function applyTagTemplate(input: string | undefined, tag: string): string | undefined {
	if (!input) return undefined;
	return input.split("{tag}").join(tag);
}

async function writePackageVersion(version: string): Promise<boolean> {
	const packagePath = new URL("../package.json", import.meta.url);
	const packageJson = await Bun.file(packagePath).json() as Record<string, unknown>;
	if (packageJson.version === version) return false;
	packageJson.version = version;
	await Bun.write(packagePath, `${JSON.stringify(packageJson, null, 2)}\n`);
	return true;
}

async function main(): Promise<void> {
	const options = parseArgs(process.argv.slice(2));

	const branch = runCommand(["git", "branch", "--show-current"]);
	const dirty = runCommand(["git", "status", "--porcelain"]);

	if (dirty && !options.dryRun) {
		throw new Error("Working tree is not clean. Commit or stash changes before releasing.");
	}

	if (branch !== "main") {
		console.warn(`[warn] Current branch is '${branch}', not 'main'.`);
	}

	if (!options.dryRun) runCommand(["git", "fetch", "--tags", "origin"]);

	const tag = options.tagOverride
		? normalizeTag(options.tagOverride)
		: (() => {
			const latest = runCommand(["git", "tag", "-l", "v*", "--sort=-v:refname"]).split("\n").find(Boolean);
			if (!latest) return "v0.1.0";
			return bumpSemver(latest, options.bump);
		})();

	if (!options.dryRun) {
		const remoteTag = runCommand(["git", "ls-remote", "--tags", "origin", `refs/tags/${tag}`], true);
		if (remoteTag) throw new Error(`Tag already exists on origin: ${tag}`);
	}

	const version = tag.slice(1);
	console.log(`\n[release] next tag: ${tag}`);
	console.log(`[release] package version: ${version}`);

	const releaseName = applyTagTemplate(options.releaseName, tag);
	let releaseNotes = applyTagTemplate(options.releaseNotes, tag);

	if (options.releaseNotesFile) {
		releaseNotes = await Bun.file(options.releaseNotesFile).text();
		releaseNotes = applyTagTemplate(releaseNotes, tag);
	}

	if (releaseName) {
		console.log(`[release] release name: ${releaseName}`);
	}

	if (releaseNotes) {
		console.log("[release] release notes: custom text provided");
	}

	if (options.dryRun) {
		console.log("[dry-run] Would run:");
		console.log(`  update package.json version to ${version}`);
		console.log("  git add package.json");
		console.log(`  git commit -m "chore(release): ${tag}"`);
		console.log(`  git push origin ${branch}`);
		console.log(`  git tag -a ${tag} -m \"AeroTUI ${tag}\"`);
		console.log(`  git push origin ${tag}   # triggers the Release workflow`);
		if (releaseName || releaseNotes) {
			let dispatch = `  gh workflow run Release --ref ${tag}`;
			if (releaseName) {
				dispatch += ` -f release_name=\"${releaseName}\"`;
			}
			if (releaseNotes) {
				dispatch += " -f release_notes=\"<custom notes>\"";
			}
			console.log(dispatch);
		}
		return;
	}

	if (await writePackageVersion(version)) {
		runCommand(["git", "add", "package.json"]);
		runCommand(["git", "commit", "-m", `chore(release): ${tag}`]);
		runCommand(["git", "push", "origin", branch]);
	}
	runCommand(["git", "tag", "-a", tag, "-m", `AeroTUI ${tag}`]);
	runCommand(["git", "push", "origin", tag]);

	// Pushing the tag already triggers the Release workflow (on: push tags).
	// A workflow_dispatch only adds a custom release title/notes on top of that,
	// so dispatch solely when those were supplied — otherwise it starts a
	// second, redundant run for the same tag (the workflow's concurrency guard
	// would then serialize two builds of identical output).
	if (!releaseName && !releaseNotes) {
		console.log(`\n[release] tag ${tag} pushed; Release workflow triggered by the tag push.`);
		console.log("[release] monitor with: gh run list --workflow Release --limit 5");
		return;
	}

	const ghVersion = runCommand(["gh", "--version"], true);
	if (!ghVersion) {
		console.log("\n[release] tag pushed, but GitHub CLI not found for custom release_name/release_notes.");
		console.log("[release] The tag-push run will use default title/notes. To override, run:");
		console.log(`[release]   gh workflow run Release --ref ${tag} -f release_name=... -f release_notes=...`);
		return;
	}

	const workflowArgs = ["gh", "workflow", "run", "Release", "--ref", tag];

	if (releaseName) {
		workflowArgs.push("-f", `release_name=${releaseName}`);
	}

	if (releaseNotes) {
		workflowArgs.push("-f", `release_notes=${releaseNotes}`);
	}

	runCommand(workflowArgs);

	console.log(`\n[release] dispatched Release workflow for ${tag} with custom release_name/release_notes`);
	console.log("[release] monitor with: gh run list --workflow Release --limit 5");
}

await main().catch((error) => {
	const msg = error instanceof Error ? error.message : String(error);
	console.error(`[release] ${msg}`);
	process.exit(1);
});
