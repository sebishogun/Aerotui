import { afterEach, describe, expect, test } from "bun:test";
import { chmod, mkdtemp, readFile, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { createArchive, readArchive } from "../../../scripts/release/archives";
import { assembleArtifact } from "../../../scripts/release/build-artifacts";
import { inspectBinary, sha256, TARGETS, type Target } from "../../../scripts/release/manifest";
import { verifyArtifacts, verifyNativeVersion } from "../../../scripts/release/verify-artifacts";

const directories: string[] = [];
const epoch = 1788307200;
const metadata = { version: "0.7.2", sourceCommit: "a".repeat(40), sourceDateEpoch: epoch };
async function temporary(): Promise<string> {
	const directory = await mkdtemp(join(tmpdir(), "aerotui-release-test-"));
	directories.push(directory);
	return directory;
}
afterEach(async () => { await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

function executable(target: Target): Buffer {
	const bytes = Buffer.alloc(256, 0);
	const { platform, architecture } = TARGETS[target];
	if (platform === "linux") {
		bytes.set([0x7f, 69, 76, 70, 2, 1, 1]);
		bytes.writeUInt16LE(2, 16);
		bytes.writeUInt16LE(architecture === "x64" ? 62 : 183, 18);
	} else if (platform === "win32") {
		bytes.write("MZ"); bytes.writeUInt32LE(64, 60); bytes.write("PE\0\0", 64);
		bytes.writeUInt16LE(0x8664, 68); bytes.writeUInt16LE(0x20b, 88);
	} else {
		bytes.writeUInt32LE(0xfeedfacf); bytes.writeUInt32LE(architecture === "x64" ? 0x1000007 : 0x100000c, 4);
		bytes.writeUInt32LE(2, 12);
	}
	return bytes;
}

describe("deterministic executable archives", () => {
	test.each(Object.keys(TARGETS) as Target[])("%s round trips with fixed metadata", target => {
		const bytes = executable(target);
		const archive = createArchive(bytes, target, epoch);
		expect(createArchive(bytes, target, epoch)).toEqual(archive);
		expect(readArchive(archive, target, epoch)).toEqual(bytes);
		expect(() => inspectBinary(bytes, target)).not.toThrow();
		expect(() => readArchive(archive, target, epoch + 2)).toThrow();
		expect(() => readArchive(Buffer.concat([archive, Buffer.from("extra")]), target, epoch)).toThrow();
	});

	test("same executable in different directories, modes and mtimes produces identical outputs", async () => {
		const rows = [];
		for (const mode of [0o700, 0o755]) {
			const directory = await temporary();
			const input = join(directory, "arbitrary input name");
			await writeFile(input, executable("bun-linux-x64"));
			await chmod(input, mode); await utimes(input, mode, mode);
			rows.push({ directory, artifact: await assembleArtifact({ ...metadata, target: "bun-linux-x64", executablePath: input, output: directory }) });
		}
		expect(rows[0].artifact).toEqual(rows[1].artifact);
		for (const key of ["archive", "provenance"] as const) {
			const asset = rows[0].artifact[key]!;
			expect(await readFile(join(rows[0].directory, asset.name))).toEqual(await readFile(join(rows[1].directory, asset.name)));
		}
		const manifest = { schemaVersion: 1, kind: "candidate", ...metadata, artifacts: [rows[0].artifact] };
		expect((await verifyArtifacts(manifest, rows[0].directory)).artifacts).toBe(1);
		const original = await readFile(join(rows[0].directory, rows[0].artifact.archive.name));
		const changed = Buffer.from(original); changed[changed.length - 1] ^= 1;
		await writeFile(join(rows[0].directory, rows[0].artifact.archive.name), changed);
		await expect(verifyArtifacts(manifest, rows[0].directory)).rejects.toThrow("SHA-256");
		await writeFile(join(rows[0].directory, rows[0].artifact.archive.name), original);
		const wrongBinary = structuredClone(manifest); wrongBinary.artifacts[0].executable.sha256 = "f".repeat(64);
		await expect(verifyArtifacts(wrongBinary, rows[0].directory)).rejects.toThrow("executable size/SHA-256");
		const wrongTarget = structuredClone(manifest);
		const wrongArchive = createArchive(executable("bun-linux-arm64"), "bun-linux-x64", epoch);
		wrongTarget.artifacts[0].archive.sha256 = sha256(wrongArchive);
		wrongTarget.artifacts[0].archive.size = wrongArchive.length;
		wrongTarget.artifacts[0].executable.sha256 = sha256(executable("bun-linux-arm64"));
		await writeFile(join(rows[0].directory, rows[0].artifact.archive.name), wrongArchive);
		await expect(verifyArtifacts(wrongTarget, rows[0].directory)).rejects.toThrow("target");
		await writeFile(join(rows[0].directory, rows[0].artifact.archive.name), "corrupt");
		await expect(verifyArtifacts(manifest, rows[0].directory)).rejects.toThrow("size");
	});

	test("refuses native execution for another platform before launching a process", async () => {
		const target = process.platform === "win32" ? "bun-linux-x64" : "bun-windows-x64";
		await expect(verifyNativeVersion(executable(target), target, "0.7.2")).rejects.toThrow("matching host");
	});

	test("verification refuses missing files and symlinks", async () => {
		const directory = await temporary();
		const input = join(directory, "input");
		await writeFile(input, executable("bun-linux-x64"));
		const artifact = await assembleArtifact({ ...metadata, target: "bun-linux-x64", executablePath: input, output: directory });
		const manifest = { schemaVersion: 1, kind: "candidate", ...metadata, artifacts: [artifact] };
		const path = join(directory, artifact.archive.name);
		await writeFile(join(directory, ".incomplete"), "interrupted after writing metadata");
		await expect(verifyArtifacts(manifest, directory)).rejects.toThrow("incomplete");
		await rm(join(directory, ".incomplete"));
		await rm(path);
		await expect(verifyArtifacts(manifest, directory)).rejects.toThrow();
		await symlink(input, path);
		await expect(verifyArtifacts(manifest, directory)).rejects.toThrow("regular file");
	});

	test.each(["../evil", "/evil", "nested/evil"])("rejects tar member %s before extraction", name => {
		const tar = gunzipSync(createArchive(executable("bun-linux-x64"), "bun-linux-x64", epoch));
		tar.fill(0, 0, 100); tar.write(name); tar.fill(32, 148, 156);
		const sum = tar.subarray(0, 512).reduce((total, byte) => total + byte, 0);
		tar.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
		expect(() => readArchive(gzipSync(tar), "bun-linux-x64", epoch)).toThrow();
	});

	test("rejects tar links, ZIP corruption, wrong machines and invalid epochs", () => {
		const tar = gunzipSync(createArchive(executable("bun-linux-x64"), "bun-linux-x64", epoch));
		tar[156] = 50;
		expect(() => readArchive(gzipSync(tar), "bun-linux-x64", epoch)).toThrow();
		const zip = createArchive(executable("bun-windows-x64"), "bun-windows-x64", epoch);
		zip[14] ^= 255;
		expect(() => readArchive(zip, "bun-windows-x64", epoch)).toThrow();
		expect(() => inspectBinary(executable("bun-linux-x64"), "bun-linux-arm64")).toThrow("target");
		for (const value of [NaN, Infinity, 0, -1, epoch + 0.5]) expect(() => createArchive(Buffer.from("x"), "bun-linux-x64", value)).toThrow();
	});
});
