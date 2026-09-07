/** One regular executable per archive; no general-purpose extraction to disk.
 * Formats: POSIX USTAR, RFC 1952, PKWARE APPNOTE 6.3.10 (ZIP method 8).
 * Archive verification requires our canonical metadata and rejects all extras.
 */
import { deflateRawSync, gunzipSync, gzipSync, inflateRawSync } from "node:zlib";
import { epochSchema, MAX_ARCHIVE_BYTES, MAX_EXECUTABLE_BYTES, TARGETS, type Target } from "./manifest";

function octal(value: number, width: number): string { return `${value.toString(8).padStart(width - 1, "0")}\0`; }
function tarHeader(size: number, name: string, epoch: number): Buffer {
	const header = Buffer.alloc(512);
	header.write(name); header.write(octal(0o755, 8), 100);
	header.write(octal(0, 8), 108); header.write(octal(0, 8), 116);
	header.write(octal(size, 12), 124); header.write(octal(epoch, 12), 136);
	header.fill(32, 148, 156); header[156] = 48;
	header.write("ustar\0", 257); header.write("00", 263);
	header.write(octal(0, 8), 329); header.write(octal(0, 8), 337);
	const checksum = header.reduce((sum, byte) => sum + byte, 0);
	header.write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148);
	return header;
}

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
	for (let bit = 0; bit < 8; bit++) value = (value & 1) ? (0xedb88320 ^ (value >>> 1)) : value >>> 1;
	return value >>> 0;
});
function crc32(bytes: Buffer): number {
	let crc = 0xffffffff;
	for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
	return (crc ^ 0xffffffff) >>> 0;
}
function zipMetadata(size: number, compressedSize: number, checksum: number, name: Buffer, epoch: number): { local: Buffer; central: Buffer; end: Buffer } {
	const date = new Date(epoch * 1000);
	const dosTime = (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | Math.floor(date.getUTCSeconds() / 2);
	const dosDate = ((date.getUTCFullYear() - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate();
	const local = Buffer.alloc(30 + name.length);
	local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4);
	local.writeUInt16LE(8, 8); local.writeUInt16LE(dosTime, 10); local.writeUInt16LE(dosDate, 12);
	local.writeUInt32LE(checksum, 14); local.writeUInt32LE(compressedSize, 18); local.writeUInt32LE(size, 22);
	local.writeUInt16LE(name.length, 26); name.copy(local, 30);
	const central = Buffer.alloc(46 + name.length);
	central.writeUInt32LE(0x02014b50); central.writeUInt16LE(0x0314, 4);
	local.copy(central, 6, 4, 30);
	central.writeUInt32LE((0o100755 << 16) >>> 0, 38); name.copy(central, 46);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
	end.writeUInt32LE(central.length, 12); end.writeUInt32LE(local.length + compressedSize, 16);
	return { local, central, end };
}

export function createArchive(executable: Buffer, target: Target, epoch: number): Buffer {
	epochSchema.parse(epoch);
	if (!executable.length || executable.length > MAX_EXECUTABLE_BYTES) throw new Error("Executable exceeds archive size bounds");
	const name = TARGETS[target].executable;
	if (TARGETS[target].extension === ".zip") {
		const compressed = deflateRawSync(executable, { level: 9 });
		const { local, central, end } = zipMetadata(executable.length, compressed.length, crc32(executable), Buffer.from(name), epoch);
		return Buffer.concat([local, compressed, central, end]);
	}
	const tar = Buffer.concat([tarHeader(executable.length, name, epoch), executable, Buffer.alloc((512 - executable.length % 512) % 512 + 1024)]);
	const gzip = gzipSync(tar, { level: 9 });
	// No filename, wall-clock time or host OS in the gzip envelope.
	gzip.fill(0, 4, 8); gzip[9] = 255;
	return gzip;
}

/** Validates bounded contents without writing untrusted archive paths. */
export function readArchive(archive: Buffer, target: Target, epoch: number): Buffer {
	epochSchema.parse(epoch);
	if (!archive.length || archive.length > MAX_ARCHIVE_BYTES) throw new Error("Archive size exceeds limit");
	const name = TARGETS[target].executable;
	if (TARGETS[target].extension === ".zip") {
		if (archive.length < 98 || archive.readUInt32LE(0) !== 0x04034b50) throw new Error("Invalid ZIP header");
		const compressedSize = archive.readUInt32LE(18), size = archive.readUInt32LE(22);
		if (!size || size > MAX_EXECUTABLE_BYTES) throw new Error("ZIP executable size exceeds limit");
		const nameBytes = Buffer.from(name), localSize = 30 + nameBytes.length;
		const metadata = zipMetadata(size, compressedSize, archive.readUInt32LE(14), nameBytes, epoch);
		const centralOffset = localSize + compressedSize;
		if (!archive.subarray(0, localSize).equals(metadata.local) || archive.length !== centralOffset + metadata.central.length + metadata.end.length || !archive.subarray(centralOffset, centralOffset + metadata.central.length).equals(metadata.central) || !archive.subarray(centralOffset + metadata.central.length).equals(metadata.end)) throw new Error("Noncanonical or unsafe ZIP members/metadata");
		const compressed = archive.subarray(localSize, centralOffset);
		const executable = inflateRawSync(compressed, { maxOutputLength: size });
		if (executable.length !== size || crc32(executable) !== archive.readUInt32LE(14)) throw new Error("ZIP size/CRC mismatch");
		// Refuse hidden bytes after the deflate stream as well as extra members.
		if (!deflateRawSync(executable, { level: 9 }).equals(compressed)) throw new Error("Noncanonical ZIP deflate stream");
		return executable;
	}
	if (archive.length < 18 || !archive.subarray(0, 10).equals(Buffer.from([31, 139, 8, 0, 0, 0, 0, 0, 2, 255]))) throw new Error("Noncanonical gzip metadata");
	const tar = gunzipSync(archive, { maxOutputLength: MAX_EXECUTABLE_BYTES + 2048 });
	if (tar.length < 1536) throw new Error("Truncated tar archive");
	const sizeField = tar.toString("ascii", 124, 136);
	if (!/^[0-7]{11}\0$/.test(sizeField)) throw new Error("Invalid tar executable size");
	const size = Number.parseInt(sizeField, 8);
	const expectedLength = 512 + size + (512 - size % 512) % 512 + 1024;
	if (!size || size > MAX_EXECUTABLE_BYTES || tar.length !== expectedLength || !tar.subarray(0, 512).equals(tarHeader(size, name, epoch)) || tar.subarray(512 + size).some(byte => byte !== 0)) throw new Error("Noncanonical or unsafe tar members/metadata");
	const executable = tar.subarray(512, 512 + size);
	if (!createArchive(executable, target, epoch).equals(archive)) throw new Error("Noncanonical gzip stream or trailing data");
	return executable;
}
