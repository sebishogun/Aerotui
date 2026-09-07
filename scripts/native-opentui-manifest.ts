/** Reviewed upstream inputs. Update the patches and acceptance evidence before changing these pins. */
export const OPENTUI_VERSION = "0.5.9";
export const SOURCE = {
	url: "https://codeload.github.com/anomalyco/opentui/tar.gz/df2fc1594bb7a1274fc490155305e3d9f61f1b01",
	sha256: "6bf9488d0e2837ee2c2e9a04979cf288ed3e348c4c1d509051c416893a431799",
	size: 29865527,
};
export const PATCHES = [
	{ file: "0.5.9-terminal-negotiation.patch", sha256: "c6ba9f4011790506ced6cfd51b36916bc9c45c987201aea469e10680bcde6a70" },
	{ file: "0.5.9-combining-input.patch", sha256: "930ea651ce2ca9920e51fdf6278126d6635781dd4b91e0dd8566cc3dff9eb51e" },
	{ file: "0.5.9-release-strip.patch", sha256: "fdb1e7dd92a60c97037498809f13e5374a0f1a8e08ad5332bddff281029233f6" },
] as const;
export const ZIG_VERSION = "0.16.0";
// https://ziglang.org/download/index.json, stable 0.16.0 distribution checksums.
export const ZIG_HOSTS = {
	"linux-x64": { name: "x86_64-linux", sha256: "70e49664a74374b48b51e6f3fdfbf437f6395d42509050588bd49abe52ba3d00", size: 55478392 },
	"linux-arm64": { name: "aarch64-linux", sha256: "ea4b09bfb22ec6f6c6ceac57ab63efb6b46e17ab08d21f69f3a48b38e1534f17", size: 51211944 },
	"darwin-x64": { name: "x86_64-macos", sha256: "0387557ed1877bc6a2e1802c8391953baddba76081876301c522f52977b52ba7", size: 57396836 },
	"darwin-arm64": { name: "aarch64-macos", sha256: "b23d70deaa879b5c2d486ed3316f7eaa53e84acf6fc9cc747de152450d401489", size: 52238004 },
	"win32-x64": { name: "x86_64-windows", sha256: "68659eb5f1e4eb1437a722f1dd889c5a322c9954607f5edcf337bc3684a75a7e", size: 97217739 },
} as const;
export const NATIVE_TARGETS = {
	"core-linux-x64": { zig: "x86_64-linux-gnu.2.17", output: "x86_64-linux", file: "libopentui.so" },
	"core-linux-x64-musl": { zig: "x86_64-linux-musl", output: "x86_64-linux-musl", file: "libopentui.so" },
	"core-linux-arm64": { zig: "aarch64-linux-gnu.2.17", output: "aarch64-linux", file: "libopentui.so" },
	"core-linux-arm64-musl": { zig: "aarch64-linux-musl", output: "aarch64-linux-musl", file: "libopentui.so" },
	"core-win32-x64": { zig: "x86_64-windows-gnu", output: "x86_64-windows", file: "opentui.dll" },
	"core-darwin-x64": { zig: "x86_64-macos.13.0", output: "x86_64-macos", file: "libopentui.dylib" },
	"core-darwin-arm64": { zig: "aarch64-macos.13.0", output: "aarch64-macos", file: "libopentui.dylib" },
} as const;
export type NativeTarget = keyof typeof NATIVE_TARGETS;
export const RELEASE_TARGETS = {
	"bun-linux-x64": ["core-linux-x64", "core-linux-x64-musl"],
	"bun-linux-arm64": ["core-linux-arm64", "core-linux-arm64-musl"],
	"bun-windows-x64": ["core-win32-x64"],
	"bun-darwin-x64": ["core-darwin-x64"],
	"bun-darwin-arm64": ["core-darwin-arm64"],
} as const satisfies Record<string, readonly NativeTarget[]>;
export type ReleaseTarget = keyof typeof RELEASE_TARGETS;
