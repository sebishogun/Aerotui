import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const script = readFileSync(join(process.cwd(), "scripts", "install.sh"), "utf8");

describe("install.sh safety contract", () => {
	test("does not suppress native package-manager confirmation", () => {
		expect(script).not.toMatch(/(?:^|\s)(?:-y|--noconfirm)(?=\s|$)/m);
	});

	test("does not pipe downloaded scripts into a shell", () => {
		expect(script).not.toMatch(/curl[^\n]*\|\s*(?:bash|sh)\b/);
	});

	test("does not fall back to unverified source archives", () => {
		expect(script).not.toContain("install_xfoil_from_source");
		expect(script).not.toContain("install_openvsp_from_source");
		expect(script).not.toContain("xfoil6.99.tgz");
		expect(script).not.toContain("OpenVSP/archive/refs/tags");
	});

	test("points manual-only dependencies to their official installation pages", () => {
		expect(script).toContain("https://bun.sh/docs/installation");
		expect(script).toContain("https://ollama.com/download");
		expect(script).toContain("https://web.mit.edu/drela/Public/web/xfoil/");
	});

	test("handles failure of both supported AUR package names", () => {
		expect(script).toMatch(/yay -S xfoil[^\n]*\|\| yay -S xfoil-bin[^\n]*\|\| \{/);
		expect(script).toMatch(/paru -S xfoil[^\n]*\|\| paru -S xfoil-bin[^\n]*\|\| \{/);
	});
});
