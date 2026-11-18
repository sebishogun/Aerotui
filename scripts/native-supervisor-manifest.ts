/** ABI1 source recipe. Delivery/embedding remains a separate release gate. */
export const SUPERVISOR_ABI = 1;
export const SUPERVISOR_TARGETS = {
	"bun-linux-x64": { zig: "x86_64-linux-musl", machine: 62 },
	"bun-linux-arm64": { zig: "aarch64-linux-musl", machine: 183 },
} as const;
export const SUPERVISOR_LIMITS = {
	commands: 1048576, output: 33554432, registry: 256, relay: 65536,
	frame: 1024, receipts: 4096, control: 64, termMs: 1000, reapMs: 2000,
} as const;
export const SUPERVISOR_FLAGS = [
	"-std=c11", "-D_GNU_SOURCE", "-O2", "-Wall", "-Wextra", "-Werror",
	"-fstack-protector-strong", "-fno-ident", "-ffile-prefix-map=.=.",
	"-fdebug-prefix-map=.=.", "-static", "-Wl,--build-id=none", "-s",
] as const;
