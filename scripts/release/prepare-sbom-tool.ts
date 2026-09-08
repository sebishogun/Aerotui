/** Acquire reviewed tool bytes; archive member names are never extracted to disk. */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gunzipSync, inflateRawSync } from "node:zlib";
import { readRegularFile } from "./files";
import { sha256 } from "./manifest";
import { SYFT_HOSTS, syftPin, type SyftHost } from "./syft-pins";

/** Only called after authenticating the complete archive against a reviewed pin.
 * Return the one fixed executable member, without extracting archive paths.
 */
export function extractSyft(archive: Buffer, host: SyftHost): Buffer {
	const pin = SYFT_HOSTS[host];
	if (archive.length !== pin.archiveSize || sha256(archive) !== pin.archiveSha256) throw new Error("Syft archive checksum/size mismatch");
	let executable: Buffer | undefined;
	if (pin.executable === "syft.exe") {
		// These pinned ZIPs use ordinary central-directory entries, not ZIP64.
		const end = archive.length - 22;
		if (archive.readUInt32LE(end) !== 0x06054b50 || archive.readUInt16LE(end + 20) !== 0) throw new Error("Unexpected pinned Syft ZIP directory");
		const count = archive.readUInt16LE(end + 10);
		let offset = archive.readUInt32LE(end + 16);
		if (count > 100 || offset + archive.readUInt32LE(end + 12) !== end) throw new Error("Invalid pinned Syft ZIP bounds");
		for (let index = 0; index < count; index++) {
			if (offset + 46 > end || archive.readUInt32LE(offset) !== 0x02014b50) throw new Error("Invalid pinned Syft ZIP entry");
			const nameSize = archive.readUInt16LE(offset + 28), extraSize = archive.readUInt16LE(offset + 30), commentSize = archive.readUInt16LE(offset + 32);
			const next = offset + 46 + nameSize + extraSize + commentSize;
			if (next > end) throw new Error("Invalid pinned Syft ZIP entry bounds");
			if (archive.toString("utf8", offset + 46, offset + 46 + nameSize) === pin.executable) {
				if (executable || archive.readUInt16LE(offset + 10) !== 8 || archive.readUInt32LE(offset + 24) !== pin.size) throw new Error("Unexpected pinned Syft executable entry");
				const local = archive.readUInt32LE(offset + 42), size = archive.readUInt32LE(offset + 20);
				if (local + 30 > offset || archive.readUInt32LE(local) !== 0x04034b50) throw new Error("Invalid Syft ZIP local entry");
				const start = local + 30 + archive.readUInt16LE(local + 26) + archive.readUInt16LE(local + 28);
				if (start + size > offset) throw new Error("Invalid Syft ZIP payload bounds");
				executable = inflateRawSync(archive.subarray(start, start + size), { maxOutputLength: pin.size });
			}
			offset = next;
		}
	} else {
		const tar = gunzipSync(archive, { maxOutputLength: pin.size + 1024 * 1024 });
		for (let offset = 0; offset + 512 <= tar.length;) {
			const header = tar.subarray(offset, offset + 512);
			if (header.every(byte => byte === 0)) break;
			const name = header.toString("utf8", 0, 100).split("\0")[0];
			const text = header.toString("ascii", 124, 136).replace(/\0.*$/, "").trim();
			if (!/^[0-7]+$/.test(text)) throw new Error("Invalid pinned Syft TAR size");
			const size = Number.parseInt(text, 8), start = offset + 512;
			if (!Number.isSafeInteger(size) || start + size > tar.length) throw new Error("Invalid pinned Syft TAR bounds");
			if (name === pin.executable) {
				if (executable || ![0, 48].includes(header[156]) || size !== pin.size || header[345] !== 0) throw new Error("Unexpected pinned Syft TAR executable");
				executable = tar.subarray(start, start + size);
			}
			offset = start + Math.ceil(size / 512) * 512;
		}
	}
	if (!executable || executable.length !== pin.size || sha256(executable) !== pin.sha256) throw new Error("Extracted Syft executable checksum/size mismatch");
	return executable;
}

export async function prepareSyft(directory: string, options: { archivePath?: string; signal?: AbortSignal } = {}): Promise<string> {
	const pin = syftPin();
	const signal = AbortSignal.any([AbortSignal.timeout(120000), ...(options.signal ? [options.signal] : [])]);
	signal.throwIfAborted();
	let archive: Buffer;
	if (options.archivePath) archive = await readRegularFile(options.archivePath, pin.archiveSize, pin.archiveSize);
	else {
		let url = pin.archiveUrl;
		let response: Response | undefined;
		for (let redirects = 0; redirects <= 5; redirects++) {
			const parsed = new URL(url);
			if (parsed.protocol !== "https:" || parsed.username || parsed.password || (parsed.port && parsed.port !== "443") || !["github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"].includes(parsed.hostname)) throw new Error("Untrusted Syft download redirect");
			response = await fetch(url, { redirect: "manual", signal });
			if (![301, 302, 303, 307, 308].includes(response.status)) break;
			const location = response.headers.get("location");
			await response.body?.cancel();
			if (!location || redirects === 5) throw new Error("Syft download redirect limit exceeded");
			url = new URL(location, url).href as typeof url;
		}
		if (!response?.ok || !response.body) throw new Error(`Syft download failed: HTTP ${response?.status}`);
		const parts: Uint8Array[] = []; let size = 0;
		for await (const part of response.body) {
			size += part.length;
			if (size > pin.archiveSize) throw new Error("Syft download exceeds pinned size");
			parts.push(part);
		}
		archive = Buffer.concat(parts);
	}
	const bytes = extractSyft(archive, pin.host);
	signal.throwIfAborted();
	const path = join(directory, pin.executable);
	await writeFile(path, bytes, { flag: "wx", mode: 0o700 });
	return path;
}
