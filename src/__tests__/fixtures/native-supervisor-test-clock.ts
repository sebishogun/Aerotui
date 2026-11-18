/** Linux x64 fixture clock only. Never imported by production runtime code. */
import { dlopen, FFIType, ptr } from "bun:ffi";

const timespec = new Int32Array(4);
const address = ptr(timespec);
const clock = process.platform === "linux" && process.arch === "x64" ? dlopen("libc.so.6", {
	clock_gettime: { args: [FFIType.i32, FFIType.ptr], returns: FFIType.i32 },
}) : null;

/** Same CLOCK_MONOTONIC origin as the independent static C fixture. */
export function nativeFixtureMonotonicMs(): number {
	if (!clock) throw new Error("Native fixture clock requires Linux x64");
	if (clock.symbols.clock_gettime(1, address) !== 0) throw new Error("Native fixture clock_gettime failed");
	if (timespec[1] < 0 || timespec[2] < 0 || timespec[2] >= 1_000_000_000 || timespec[3] !== 0) {
		throw new Error("Invalid native fixture timespec");
	}
	const milliseconds = timespec[1] * 4294967296000 + (timespec[0] >>> 0) * 1000 + Math.floor(timespec[2] / 1_000_000);
	if (!Number.isSafeInteger(milliseconds)) throw new Error("Native fixture clock exceeds safe milliseconds");
	return milliseconds;
}
