import type { InpModel, NodeResult } from "./fea-solve";

/** The ASCII FRD emitted by the owned static solve, including its final step. */
export function readCalculixResults(text: string): { model: InpModel; results: Map<number, NodeResult> } {
	const invalid = (reason: string): never => { throw new Error(`CalculiX result is incomplete or invalid: ${reason}`); };
	const number = (field: string): number => {
		const token = field.trim().replace(/[dD]/g, "E");
		if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(token) || !Number.isFinite(Number(token))) return invalid("nonfinite or malformed number");
		return Number(token);
	};
	const integer = (field: string): number => {
		const value = number(field);
		if (!Number.isSafeInteger(value) || value <= 0) return invalid("invalid node, element or count");
		return value;
	};
	const fields = (line: string, width: number, count: number): number[] => {
		const start = 3 + width;
		if (line.slice(start + 12 * count).trim()) return invalid("unexpected numeric columns");
		return Array.from({ length: count }, (_, i) => number(line.slice(start + i * 12, start + (i + 1) * 12)));
	};
	const nodes = new Map<number, [number, number, number]>();
	const quads: number[][] = [];
	const elementIds = new Set<number>();
	const arities: Record<number, number> = { 1: 8, 2: 6, 3: 4, 4: 20, 5: 15, 6: 10, 7: 3, 8: 6, 9: 4, 10: 8, 11: 2, 12: 3 };
	let block: "nodes" | "elements" | "results" | null = null;
	let width = 10, expected = 0, count = 0;
	let element: { type: number; ids: number[] } | null = null;
	let geometrySeen = false, elementsSeen = false, ended = false;
	let time = 0, step = 0, name = "", componentCount = 0;
	let components: { name: string; provided: boolean }[] = [];
	let values = new Map<number, number[]>();
	let displacement: Map<number, number[]> | null = null;
	let stress: Map<number, number[]> | null = null;
	const finishElement = (): void => {
		if (!element) return;
		if (element.ids.length !== arities[element.type] || new Set(element.ids).size !== element.ids.length || element.ids.some(id => !nodes.has(id))) invalid("incomplete element connectivity");
		const ids = element.ids;
		if ([1, 4, 9, 10].includes(element.type)) quads.push(ids.slice(0, 4));
		else if (element.type <= 10) quads.push([ids[0], ids[1], ids[2], ids[2]]);
		element = null;
	};
	for (const line of text.split(/\r?\n/)) {
		if (!line.trim()) continue;
		if (ended) invalid("data after end marker");
		if (/^\s*9999\s*$/.test(line)) {
			if (block) invalid("unterminated data block");
			ended = true;
			continue;
		}
		if (/^\s+(?:2C|3C|100C)/.test(line)) {
			if (block) invalid("unterminated data block");
			const format = number(line.slice(73).trim());
			if (format !== 0 && format !== 1) invalid("expected ASCII output");
			width = format === 0 ? 5 : 10;
			expected = integer(line.slice(24, 36));
			count = 0;
			if (/^\s+2C/.test(line)) {
				if (geometrySeen || elementsSeen) invalid("duplicate or reordered geometry");
				geometrySeen = true;
				block = "nodes";
			} else if (/^\s+3C/.test(line)) {
				if (!geometrySeen || elementsSeen) invalid("duplicate or missing geometry");
				elementsSeen = true;
				block = "elements";
			} else {
				if (!elementsSeen) invalid("results before geometry");
				time = number(line.slice(12, 24));
				step = integer(line.slice(58, 63));
				if (number(line.slice(56, 58)) !== 0 || step !== 1 || time <= 0 || time > 1) invalid("unexpected static step or time");
				block = "results";
				name = "";
				components = [];
				values = new Map();
			}
			continue;
		}
		if (/^\s*-3\s*$/.test(line)) {
			if (!block) invalid("unexpected block terminator");
			if (block === "elements") finishElement();
			if (count !== expected) invalid("declared node/element count does not match output");
			if (block === "results") {
				if (!name || components.length !== componentCount || values.size !== nodes.size) invalid("incomplete result dataset");
				const provided = components.filter(c => c.provided).map(c => c.name);
				if (time === 1 && name === "DISP") {
					if (displacement || provided.join(",") !== "D1,D2,D3") invalid("duplicate or malformed final displacement");
					displacement = values;
				} else if (time === 1 && name === "STRESS") {
					if (stress || provided.join(",") !== "SXX,SYY,SZZ,SXY,SYZ,SZX") invalid("duplicate or malformed final stress");
					stress = values;
				}
			}
			block = null;
			continue;
		}
		if (block === "nodes" && line.startsWith(" -1")) {
			const id = integer(line.slice(3, 3 + width));
			if (nodes.has(id)) invalid("duplicate coordinate node");
			nodes.set(id, fields(line, width, 3) as [number, number, number]);
			count++;
		} else if (block === "elements" && line.startsWith(" -1")) {
			finishElement();
			const id = integer(line.slice(3, 3 + width));
			const type = integer(line.slice(3 + width, 8 + width));
			if (elementIds.has(id) || !arities[type]) invalid("duplicate or unsupported element");
			elementIds.add(id);
			element = { type, ids: [] };
			count++;
		} else if (block === "elements" && line.startsWith(" -2")) {
			if (!element) invalid("connectivity without an element");
			for (let i = 3; i < line.trimEnd().length; i += width) element!.ids.push(integer(line.slice(i, i + width)));
		} else if (block === "results" && line.startsWith(" -4")) {
			if (name) invalid("duplicate dataset header");
			name = line.slice(5, 13).trim();
			componentCount = integer(line.slice(13, 18));
			if (integer(line.slice(18, 23)) !== 1) invalid("unsupported result encoding");
		} else if (block === "results" && line.startsWith(" -5")) {
			if (!name || count || components.length >= componentCount) invalid("misplaced component definition");
			const flag = number(line.slice(33, 38).trim() || "0");
			if (![0, 1, 2].includes(flag)) invalid("unknown component definition");
			const component = line.slice(5, 13).trim();
			if (components.some(c => c.name === component)) invalid("duplicate component");
			components.push({ name: component, provided: flag !== 1 });
		} else if (block === "results" && line.startsWith(" -1")) {
			if (!name || components.length !== componentCount) invalid("missing component definitions");
			const id = integer(line.slice(3, 3 + width));
			if (!nodes.has(id) || values.has(id)) invalid("unknown or duplicate result node");
			values.set(id, fields(line, width, components.filter(c => c.provided).length));
			count++;
		} else if (block || !/^\s+1[CUP]/.test(line)) invalid("unexpected record");
	}
	if (!ended || block || !displacement || !stress || !quads.length) invalid("missing final displacement, stress or mesh");
	const results = new Map<number, NodeResult>();
	let minY = Infinity, maxY = -Infinity;
	for (const [id, [, y]] of nodes) {
		const d = displacement!.get(id)!;
		const [xx, yy, zz, xy, yz, zx] = stress!.get(id)!;
		const dispMag = Math.hypot(...d);
		const vonMises = Math.sqrt(0.5 * ((xx - yy) ** 2 + (yy - zz) ** 2 + (zz - xx) ** 2) + 3 * (xy ** 2 + yz ** 2 + zx ** 2));
		if (!Number.isFinite(dispMag) || !Number.isFinite(vonMises)) invalid("nonfinite derived result");
		results.set(id, { disp: d as [number, number, number], dispMag, vonMises });
		minY = Math.min(minY, y); maxY = Math.max(maxY, y);
	}
	return { model: { nodes, quads, bounds: { minY, maxY } }, results };
}
