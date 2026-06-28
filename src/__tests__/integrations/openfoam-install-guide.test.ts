import { describe, expect, it } from "bun:test";
import { getOpenFoamInstallGuide } from "../../integrations/openfoam/install-guide";

describe("openfoam install guide", () => {
	it("macOS routes to Docker", () => {
		const g = getOpenFoamInstallGuide("darwin");
		expect(g.platform).toBe("macOS");
		expect(g.url).toContain("openfoam.org");
		expect(JSON.stringify(g.steps).toLowerCase()).toContain("docker");
	});

	it("Windows routes to WSL2", () => {
		const g = getOpenFoamInstallGuide("win32");
		expect(g.platform).toBe("Windows");
		expect(JSON.stringify(g.steps).toLowerCase()).toContain("wsl");
	});

	it("Arch uses the AUR and notes the source build", () => {
		const g = getOpenFoamInstallGuide("linux", "arch");
		expect(g.platform).toBe("Arch Linux");
		expect(JSON.stringify(g.steps)).toContain("yay");
		expect((g.note ?? "").toLowerCase()).toContain("source");
	});

	it("Arch derivatives (manjaro) map to the Arch guide", () => {
		expect(getOpenFoamInstallGuide("linux", "manjaro").platform).toBe("Arch Linux");
	});

	it("Ubuntu uses apt", () => {
		const g = getOpenFoamInstallGuide("linux", "ubuntu");
		expect(g.platform).toBe("Ubuntu / Debian");
		expect(JSON.stringify(g.steps)).toContain("apt");
	});

	it("Fedora falls back to Docker", () => {
		const g = getOpenFoamInstallGuide("linux", "fedora");
		expect(g.platform).toBe("Fedora / RHEL");
		expect(JSON.stringify(g.steps).toLowerCase()).toContain("docker");
	});

	it("unknown linux gets the portable Docker guide", () => {
		const g = getOpenFoamInstallGuide("linux", "weirddistro");
		expect(g.platform).toBe("Linux");
		expect(JSON.stringify(g.steps).toLowerCase()).toContain("docker");
	});

	it("every guide has steps + a url", () => {
		for (const [plat, id] of [
			["darwin", undefined],
			["win32", undefined],
			["linux", "arch"],
			["linux", "ubuntu"],
			["linux", "fedora"],
			["linux", ""],
		] as const) {
			const g = getOpenFoamInstallGuide(plat, id);
			expect(g.steps.length).toBeGreaterThan(0);
			expect(g.url).toMatch(/^https:\/\//);
		}
	});
});
