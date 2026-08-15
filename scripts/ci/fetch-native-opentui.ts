#!/usr/bin/env bun

// Put @opentui/core's per-platform native addons on disk for cross-compilation.
//
// @opentui/core loads its native library through a runtime dynamic import keyed
// on process.platform / process.arch / OPENTUI_LIBC, so each package is an
// os/cpu-gated optional dependency. `bun install` on the (linux-x64) release
// runner therefore only unpacks the linux-x64 variants; the arm64/darwin/win32
// packages are reported "installed" but never extracted.
//
// `bun build --compile --target=<t>` bundles every dynamic-import branch the
// target can reach, so building the arm64/darwin/win32 binaries needs those
// native packages present — otherwise the build dies with
// "Could not resolve: @opentui/core-<plat>". `bun add` won't place a
// foreign-platform package, so fetch the tarballs from the registry directly
// and unpack them into node_modules. Idempotent: skips any variant already
// unpacked, so a native run (linux-x64/musl already there) only pulls the five
// missing ones.

import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const repoRoot = process.cwd();
const opentuiDir = join(repoRoot, "node_modules", "@opentui");

// Every native variant reachable from the five release targets. Each linux
// target reaches both the glibc and musl branch (the OPENTUI_LIBC check is a
// runtime test bun can't fold away), so both must be on disk.
const NEEDED = [
	"@opentui/core-linux-x64",
	"@opentui/core-linux-x64-musl",
	"@opentui/core-linux-arm64",
	"@opentui/core-linux-arm64-musl",
	"@opentui/core-win32-x64",
	"@opentui/core-darwin-x64",
	"@opentui/core-darwin-arm64",
];

function hasNativeLib(dir: string): boolean {
	if (!existsSync(dir)) return false;
	return readdirSync(dir).some((f) => /libopentui\.(so|dylib)$|opentui\.dll$/.test(f));
}

async function tarballUrl(name: string, version: string): Promise<string> {
	const res = await fetch(`https://registry.npmjs.org/${name}/${version}`);
	if (!res.ok) throw new Error(`registry metadata ${name}@${version}: HTTP ${res.status}`);
	const meta = (await res.json()) as { dist?: { tarball?: string } };
	const url = meta.dist?.tarball;
	if (!url) throw new Error(`no dist.tarball for ${name}@${version}`);
	return url;
}

async function main(): Promise<void> {
	const corePkg = (await Bun.file(join(opentuiDir, "core", "package.json")).json()) as {
		optionalDependencies?: Record<string, string>;
	};
	const versions = corePkg.optionalDependencies ?? {};

	let fetched = 0;
	for (const name of NEEDED) {
		const short = name.slice("@opentui/".length);
		const dest = join(opentuiDir, short);
		if (hasNativeLib(dest)) continue;

		const version = versions[name];
		if (!version) throw new Error(`${name} is not an optionalDependency of @opentui/core`);

		const url = await tarballUrl(name, version);
		const res = await fetch(url);
		if (!res.ok) throw new Error(`download ${name}: HTTP ${res.status}`);

		const tgz = join(tmpdir(), `${short}-${version}.tgz`);
		await Bun.write(tgz, await res.arrayBuffer());

		mkdirSync(dest, { recursive: true });
		const proc = Bun.spawnSync(["tar", "xzf", tgz, "-C", dest, "--strip-components=1"]);
		if (proc.exitCode !== 0) {
			throw new Error(`tar ${name}: ${new TextDecoder().decode(proc.stderr).trim()}`);
		}
		if (!hasNativeLib(dest)) throw new Error(`native library missing after unpacking ${name}`);

		console.log(`fetched ${name}@${version}`);
		fetched++;
	}

	console.log(`native addons ready: ${fetched} fetched, ${NEEDED.length - fetched} already present`);
}

await main().catch((error) => {
	console.error(`[fetch-native-opentui] ${error instanceof Error ? error.message : String(error)}`);
	process.exit(1);
});
