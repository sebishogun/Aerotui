import { describe, expect, test } from "bun:test";
import type {
	PackageManager,
	PlatformInfo,
} from "../../integrations/deps/package-manager";

describe("dependency package-manager commands", () => {
	test("native installers retain their own confirmation prompts", async () => {
		const module = (await import("../../integrations/deps/package-manager")) as typeof import("../../integrations/deps/package-manager") & {
			detectPackageManager: (os: string, distro?: string) => PackageManager;
		};
		expect(module.detectPackageManager).toBeFunction();

		for (const distro of ["arch", "debian", "fedora"] as const) {
			const packageManager = module.detectPackageManager("linux", distro);
			const platform: PlatformInfo = {
				os: "linux",
				arch: "x64",
				distro,
				packageManager,
			};
			const command = module.getInstallCommand(platform, ["cmake", "git"]);
			expect(command).not.toBeNull();
			expect(command).not.toMatch(/(?:^|\s)(?:-y|--noconfirm)(?=\s|$)/);
		}
	});
});
