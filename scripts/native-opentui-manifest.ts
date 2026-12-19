/** Reviewed upstream inputs. Update the patches and acceptance evidence before changing these pins. */
export const OPENTUI_VERSION = "0.9.19";
export const SOURCE = {
	url: "https://codeload.github.com/anomalyco/opentui/tar.gz/56d37916b2f37f72271c2b557e18b9221ef5dabd",
	sha256: "6adee6f3303ed61a967eef9e1774d6227c91fcbe9fe994c85f0236d4b5e16162",
	size: 37846588,
};
export const PATCHES = [
	{ file: "0.9.19-terminal-negotiation.patch", sha256: "713dd1170eb48ee982609d605d890f2ae7f35b37493e09ca15b41a9b88c5f843" },
	{ file: "0.9.19-release-strip.patch", sha256: "1e881c57d7d8e99bd6fd8cc272d5aa8a691cbe09d238ffbefbf54d452a605257" },
] as const;
export const ZIG_VERSION = "0.17.1";
// https://ziglang.org/download/index.json, stable 0.17.1 distribution checksums.
export const ZIG_HOSTS = {
	"linux-x64": { name: "x86_64-linux", sha256: "3581863e3cbcfd0fce0efc682ce7e9e93da96668a977791d356a26d2a7e9b17a", size: 57411036 },
	"linux-arm64": { name: "aarch64-linux", sha256: "a1546d5646eb184437918d6635ca6b762a0e889eac09cef720ee7a1ed3fe7795", size: 52977364 },
	"darwin-x64": { name: "x86_64-macos", sha256: "9af07b20319fbd0c92ee46ad23e81d6a782b1aaea2cfb8dcbff35f1d2c7ddbb7", size: 59496824 },
	"darwin-arm64": { name: "aarch64-macos", sha256: "75f1bc7a1e9852f17ec9a0c1895f767c4ec56d46bc8a834920eece1d0359dd8d", size: 54001240 },
	"win32-x64": { name: "x86_64-windows", sha256: "b03f477a1943673e02aca0f570e8030dffd536ce1f45cbc4d3326ec31159562e", size: 100343666 },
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
