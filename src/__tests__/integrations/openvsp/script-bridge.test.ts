import { describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import {
	VSPScriptBridge,
	escapeAngelScriptString,
	parseVspscriptMetaRecord,
	vspscriptWingModel,
} from "../../../integrations/openvsp/script-bridge";

describe("escapeAngelScriptString", () => {
	test("escapes quote, backslash and control chars into a JSON-safe literal", () => {
		expect(escapeAngelScriptString('a"b\\c\nd\te\x01f')).toBe('a\\"b\\\\c\\nd\\tef');
		expect(escapeAngelScriptString("plain name")).toBe("plain name");
	});
});

describe("generateWingScript metadata record", () => {
	const bridge = new VSPScriptBridge();

	test("emits the reserved record line only when an output path is given", () => {
		const withSave = bridge.generateWingScript(
			{ name: "Test Wing", span: 12, rootChord: 1.5 },
			"/tmp/out.vsp3",
		);
		const withoutSave = bridge.generateWingScript({
			name: "Test Wing",
			span: 12,
			rootChord: 1.5,
		});

		expect(withSave).toContain(
			'    Print( "AEROTUI_META:{\\"geomId\\":\\"" + wid + "\\",\\"name\\":\\"Test Wing\\",\\"type\\":\\"WING\\"}" );',
		);
		expect(withSave).toContain('WriteVSPFile( "/tmp/out.vsp3", SET_ALL );');
		expect(withoutSave).not.toContain("AEROTUI_META");
	});

	test("escapes user names and output paths so they cannot break the AngelScript literal", () => {
		const name = 'Wing "A"\\B\nC';
		const outPath = '/tmp/out "x"\\dir.vsp3';
		const script = bridge.generateWingScript(
			{ name, span: 12, rootChord: 1.5, tipChord: 1.0, sweep: 2, dihedral: 3 },
			outPath,
		);

		// The output path literal is escaped (quotes/backslashes are not raw).
		expect(script).toContain('WriteVSPFile( "/tmp/out \\"x\\"\\\\dir.vsp3", SET_ALL );');
		// The name inside the SetGeomName literal is escaped too.
		expect(script).toContain('SetGeomName( wid, "Wing \\"A\\"\\\\B\\nC" );');
	});

	test("record line round-trips through AngelScript string semantics as valid JSON", () => {
		const name = 'Wing "A"\\B\nC';
		const script = bridge.generateWingScript(
			{ name, span: 12, rootChord: 1.5 },
			"/tmp/out.vsp3",
		);
		const metaLine = script.split("\n").find((l) => l.includes("AEROTUI_META"));
		expect(metaLine).toBeDefined();

		// Decode the two literals exactly as AngelScript would (\" \\\\ \n \r \t),
		// splice in the runtime geom id, and require the result to be valid JSON
		// carrying the ORIGINAL name — proving the escapes survive the literal.
		const asUnescape = (s: string): string =>
			s.replace(/\\(.)/g, (_m, c: string) =>
				c === "n" ? "\n" : c === "r" ? "\r" : c === "t" ? "\t" : c,
			);
		const match = metaLine!.match(/Print\( "((?:[^"\\]|\\.)*)" \+ wid \+ "((?:[^"\\]|\\.)*)" \);/);
		expect(match).not.toBeNull();
		const runtimeRecord = asUnescape(match![1]) + "Geom_FakeID_42" + asUnescape(match![2]);
		expect(parseVspscriptMetaRecord(runtimeRecord)).toEqual({
			geomId: "Geom_FakeID_42",
			name,
			type: "WING",
		});
	});
});

describe("parseVspscriptMetaRecord", () => {
	test("parses the record from script output", () => {
		expect(
			parseVspscriptMetaRecord(
				"Wing created: X (span=12m)\n" +
					'AEROTUI_META:{"geomId":"Geom_1","name":"X","type":"WING"}\n',
			),
		).toEqual({ geomId: "Geom_1", name: "X", type: "WING" });
	});

	test("returns null when the marker is absent", () => {
		expect(parseVspscriptMetaRecord("Wing created: X (span=12m)")).toBeNull();
		expect(parseVspscriptMetaRecord("")).toBeNull();
	});

	test("returns null for malformed records", () => {
		expect(parseVspscriptMetaRecord("AEROTUI_META:not-json")).toBeNull();
		expect(parseVspscriptMetaRecord('AEROTUI_META:{"geomId":123,"name":"X","type":"WING"}')).toBeNull();
		expect(parseVspscriptMetaRecord('AEROTUI_META:{"geomId":"","name":"X","type":"WING"}')).toBeNull();
		expect(parseVspscriptMetaRecord('AEROTUI_META:{"geomId":"a","name":7,"type":"WING"}')).toBeNull();
	});

	test("takes the LAST record line when more than one is present", () => {
		expect(
			parseVspscriptMetaRecord(
				'AEROTUI_META:{"geomId":"a","name":"x","type":"WING"}\n' +
					'AEROTUI_META:{"geomId":"b","name":"y","type":"WING"}',
			),
		).toEqual({ geomId: "b", name: "y", type: "WING" });
	});
});

describe("vspscriptWingModel", () => {
	test("builds the real model from the returned record and output path", () => {
		const model = vspscriptWingModel(
			{ geomId: "Geom_9", name: "My Wing", type: "WING" },
			"/data/models/wing_123.vsp3",
		);
		expect(model).toEqual({
			name: "wing_123",
			filePath: "/data/models/wing_123.vsp3",
			geometries: [{ id: "Geom_9", name: "My Wing", type: "WING", children: [] }],
			modified: false,
		});
	});
});

// Optional isolated smoke: if a REAL vspscript binary exists locally, run the
// generated script through it (temp dir only, explicit timeout) to validate the
// AngelScript syntax + marker format against the actual parser. Not required —
// skipped when no binary is found.
const smokeCandidates = [
	join(homedir(), ".local/bin/vspscript"),
	"/usr/bin/vspscript",
	"/usr/local/bin/vspscript",
	"/opt/openvsp/vspscript",
];
const smokeVspscript = smokeCandidates.find((p) => existsSync(p));

function runVspscript(
	bin: string,
	scriptPath: string,
	timeoutMs: number,
): Promise<{ code: number | null; stdout: string; stderr: string }> {
	const localLib = join(homedir(), ".local", "lib");
	return new Promise((resolve) => {
		const proc = spawn(bin, ["-script", scriptPath], {
			timeout: timeoutMs,
			stdio: ["pipe", "pipe", "pipe"],
			env: {
				...process.env,
				LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH
					? `${localLib}:${process.env.LD_LIBRARY_PATH}`
					: localLib,
			},
		});
		let stdout = "";
		let stderr = "";
		proc.stdout?.on("data", (d) => (stdout += d.toString()));
		proc.stderr?.on("data", (d) => (stderr += d.toString()));
		proc.on("close", (code) => resolve({ code, stdout, stderr }));
		proc.on("error", (err) => resolve({ code: null, stdout, stderr: err.message }));
	});
}

const smokeRunner = smokeVspscript ? test : test.skip;
smokeRunner(
	"real vspscript parses the generated script and writes the record",
	async () => {
		const dir = mkdtempSync(join(tmpdir(), "aerotui-vsp-smoke-"));
		try {
			const outPath = join(dir, "smoke.vsp3");
			const bridge = new VSPScriptBridge();
			const name = 'Smoke "Q"\\Back\nTab\tWing';
			const script = bridge.generateWingScript(
				{ name, span: 4, rootChord: 1, tipChord: 0.7, sweep: 2, dihedral: 3 },
				outPath,
			);
			const scriptPath = join(dir, "smoke.vspscript");
			writeFileSync(scriptPath, script);

			const result = await runVspscript(smokeVspscript!, scriptPath, 30000);

			expect(result.code).toBe(0);
			const record = parseVspscriptMetaRecord(result.stdout);
			expect(record?.type).toBe("WING");
			expect(record?.name).toBe(name);
			expect(record?.geomId.length).toBeGreaterThan(0);
			expect(existsSync(outPath)).toBe(true);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	},
	30000,
);