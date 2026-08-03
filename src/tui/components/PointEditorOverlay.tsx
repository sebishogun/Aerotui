/**
 * Airfoil Point Editor — a spreadsheet-style coordinate table.
 *
 * View every (x, y) coordinate of the selected airfoil, edit cells in place, add
 * points (a relevant interpolated point between two existing ones — non-destructive
 * densification) or delete them, with a live airfoil preview alongside. Saving
 * writes a NEW named airfoil into the library (the original is untouched) so it
 * shows up in the Airfoils browser.
 */

import { For, Show, createMemo, createSignal } from "solid-js";
import { useKeyboard } from "@opentui/solid";
import { ensureKulfan, kulfanToCoordinates } from "../../core/airfoil";
import { renderAirfoil } from "../../visualization/airfoil-renderer";
import {
	closePointEditor,
	saveAirfoilWithCoordinates,
	setStatusMessage,
	state,
} from "../stores/appStore";

interface Pt {
	x: number;
	y: number;
}

function initialPoints(): Pt[] {
	const af = state.selectedAirfoil;
	if (!af) return [];
	let coords = af.coordinates;
	if (!coords && af.kulfan) coords = kulfanToCoordinates(af.kulfan, 120);
	if (!coords) {
		const k = ensureKulfan(af).kulfan;
		if (k) coords = kulfanToCoordinates(k, 120);
	}
	if (!coords) return [];
	return coords.x.map((x, i) => ({ x, y: coords.y[i] }));
}

const VISIBLE = 16;

export function PointEditorOverlay() {
	const [points, setPoints] = createSignal<Pt[]>(initialPoints());
	const [row, setRow] = createSignal(0);
	const [col, setCol] = createSignal<"x" | "y">("x");
	const [editing, setEditing] = createSignal(false);
	const [buf, setBuf] = createSignal("");
	const [name, setName] = createSignal(
		`${state.selectedAirfoil?.name ?? "airfoil"} (edited)`,
	);
	const [namingMode, setNaming] = createSignal(false);

	const scroll = createMemo(() => {
		const r = row();
		const n = points().length;
		if (r < VISIBLE) return 0;
		if (r > n - 1 - VISIBLE / 2) return Math.max(0, n - VISIBLE);
		return r - Math.floor(VISIBLE / 2);
	});

	// Live braille airfoil preview from the working points (pure text — always
	// renders, no graphics-box measurement needed inside the overlay).
	const previewLines = createMemo(() => {
		const p = points();
		if (p.length < 3) return ["(too few points)"];
		return renderAirfoil(
			{ x: p.map((q) => q.x), y: p.map((q) => q.y) },
			{ mode: "braille", width: 64, height: 22 },
		);
	});

	const commitEdit = (): void => {
		const v = Number.parseFloat(buf());
		if (Number.isFinite(v)) {
			setPoints((ps) => ps.map((p, i) => (i === row() ? { ...p, [col()]: v } : p)));
		}
		setEditing(false);
	};

	const addPoint = (): void => {
		const ps = points();
		if (ps.length < 2) return;
		const i = row();
		if (i >= ps.length - 1) {
			// Last row has no "next" to interpolate toward — densify the LAST segment
			// (previous↔last) and insert the midpoint between them. `Math.min(i+1,…)`
			// clamped b to the selected point itself, so the midpoint equalled it and
			// added a zero-length duplicate.
			const prev = ps[ps.length - 2];
			const last = ps[ps.length - 1];
			const mid = { x: (prev.x + last.x) / 2, y: (prev.y + last.y) / 2 };
			setPoints([...ps.slice(0, ps.length - 1), mid, last]);
			setRow(ps.length - 1); // select the inserted midpoint
			return;
		}
		const a = ps[i];
		const b = ps[i + 1];
		// Insert the midpoint between the selected row and the next — a relevant
		// in-between point that densifies without moving the existing geometry.
		const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
		setPoints([...ps.slice(0, i + 1), mid, ...ps.slice(i + 1)]);
		setRow(i + 1);
	};

	const deletePoint = (): void => {
		setPoints((ps) => (ps.length <= 4 ? ps : ps.filter((_, i) => i !== row())));
		setRow((r) => Math.max(0, Math.min(r, points().length - 1)));
	};

	const save = async (): Promise<void> => {
		const p = points();
		await saveAirfoilWithCoordinates(
			{ x: p.map((q) => q.x), y: p.map((q) => q.y) },
			name().trim() || "edited airfoil",
		);
		closePointEditor();
	};

	useKeyboard((key) => {
		if (!state.pointEditorOpen) return;

		// Name-edit mode.
		if (namingMode()) {
			if (key.name === "escape") return setNaming(false);
			if (key.name === "return") return setNaming(false);
			if (key.name === "backspace") return setName((s) => s.slice(0, -1));
			if (key.sequence && key.sequence.length === 1 && !key.ctrl)
				setName((s) => s + key.sequence);
			return;
		}

		// Cell-edit mode.
		if (editing()) {
			if (key.name === "escape") return setEditing(false);
			if (key.name === "return") return commitEdit();
			if (key.name === "backspace") return setBuf((s) => s.slice(0, -1));
			if (key.sequence && /^[\d.eE\-+]$/.test(key.sequence)) setBuf((s) => s + key.sequence);
			return;
		}

		switch (key.name) {
			case "escape":
				return closePointEditor();
			case "j":
			case "down":
				return setRow((r) => Math.min(r + 1, points().length - 1));
			case "k":
			case "up":
				return setRow((r) => Math.max(r - 1, 0));
			case "h":
			case "left":
				return setCol("x");
			case "l":
			case "right":
				return setCol("y");
			case "tab":
				return setCol((c) => (c === "x" ? "y" : "x"));
			case "return":
				setBuf(String(points()[row()]?.[col()] ?? 0));
				return setEditing(true);
			case "a":
				return addPoint();
			case "d":
				return deletePoint();
			case "n":
				return setNaming(true);
			case "s":
				void save();
				return;
		}
	});

	if (!state.pointEditorOpen) return null;

	return (
		<box
			position="absolute"
			top={1}
			left={2}
			right={2}
			bottom={1}
			border
			borderColor="#00d0ff"
			backgroundColor="#0a0a1a"
			flexDirection="column"
			padding={1}
			zIndex={1000}
			title=" Airfoil Point Editor "
		>
			<text fg="#888888">
				j/k row · h/l or Tab column · Enter edit cell · a add point · d delete · n name · s save
				· Esc close
			</text>
			<box height={1} />

			<box flexDirection="row" flexGrow={1}>
				{/* Coordinate table */}
				<box flexDirection="column" width={36}>
					<text fg="#666666">{`  #      ${"x".padStart(10)}   ${"y".padStart(10)}`}</text>
					<text fg="#333333">{"──────────────────────────────────"}</text>
					<For each={Array.from({ length: Math.min(VISIBLE, points().length) }, (_, i) => i)}>
						{(slot) => {
							const idx = () => scroll() + slot;
							const p = () => points()[idx()];
							const selRow = () => idx() === row();
							const cell = (c: "x" | "y") => {
								const editingThis = () => editing() && selRow() && col() === c;
								const sel = () => selRow() && col() === c;
								const text = () =>
									editingThis() ? `${buf()}▏` : (p()?.[c] ?? 0).toFixed(5);
								return (
									<text fg={sel() ? "#0a0a1a" : "#dddddd"} bg={sel() ? "#00d0ff" : undefined}>
										{` ${text().padStart(10)} `}
									</text>
								);
							};
							return (
								<Show when={p()}>
									<box flexDirection="row">
										<text fg={selRow() ? "#00d0ff" : "#555555"}>
											{`${selRow() ? "›" : " "}${String(idx()).padStart(4)} `}
										</text>
										{cell("x")}
										{cell("y")}
									</box>
								</Show>
							);
						}}
					</For>
					<box height={1} />
					<text fg="#555555">{`${points().length} points · row ${row() + 1}`}</text>
				</box>

				{/* Live airfoil preview + name */}
				<box flexDirection="column" flexGrow={1} marginLeft={2}>
					<box flexDirection="row" gap={1}>
						<text fg="#888888">Save as:</text>
						<text fg={namingMode() ? "#0a0a1a" : "#00d0ff"} bg={namingMode() ? "#00d0ff" : undefined}>
							{` ${name()}${namingMode() ? "▏" : ""} `}
						</text>
						<text fg="#555555">(n to rename)</text>
					</box>
					<box height={1} />
					<box
						flexDirection="column"
						flexGrow={1}
						border
						borderColor="#333333"
						title="preview"
						paddingLeft={1}
					>
						<For each={previewLines()}>
							{(line) => <text fg="#22dd77">{line}</text>}
						</For>
					</box>
				</box>
			</box>

			<box height={1} />
			<text fg="#444444">
				's' saves a NEW airfoil to the library (original untouched) · 'a' inserts a midpoint after the
				selected row
			</text>
		</box>
	);
}
