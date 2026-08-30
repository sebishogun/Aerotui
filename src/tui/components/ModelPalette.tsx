import { useKeyboard } from "@opentui/solid";
import { For, type JSX, Show, createMemo, createSignal, onMount } from "solid-js";
import {
	getAgent,
	listAgentModels,
	type ModelInfo,
} from "../../integrations/ai-cli";
import type { AICliTool } from "../../integrations/ai-cli";

/**
 * Model picker palette — the crush/opencode-style "pick a model" panel. Lists the
 * models the chosen agent ACTUALLY supports (queried from the tool itself), grouped
 * loosely by provider, filterable. Selecting one sets it as that agent's model;
 * "Default" clears the override so the tool uses its own configured model.
 *
 * Mounted only while `state.modelPaletteOpen`, so it needs no internal overlay
 * guard (other handlers bail via isAnyOverlayOpen()).
 */
export function ModelPalette(props: {
	tool: AICliTool;
	current: string | undefined;
	onSelect: (model: string | undefined) => void;
	onClose: () => void;
}): JSX.Element {
	const [query, setQuery] = createSignal("");
	const [selected, setSelected] = createSignal(0);
	const [models, setModels] = createSignal<ModelInfo[]>([]);
	const [loading, setLoading] = createSignal(true);
	const [error, setError] = createSignal<string | null>(null);
	// Focus the filter input a tick AFTER mount so the keystroke that opened the
	// palette (e.g. `m`) doesn't get typed into it.
	const [ready, setReady] = createSignal(false);

	onMount(async () => {
		setTimeout(() => {
			setQuery("");
			setReady(true);
		}, 30);
		try {
			// Refresh on EVERY open so mid-session auth changes appear (the
			// models module guards against a stale earlier fetch overwriting).
			const list = await listAgentModels(props.tool, { refresh: true });
			setModels(list);
			if (list.length === 0) {
				setError(`No model list from ${getAgent(props.tool).displayName} (not signed in?).`);
			}
		} catch (e) {
			setError(String(e));
		} finally {
			setLoading(false);
		}
	});

	// A leading "Default" row (clears the override) + the filtered models.
	type Row = { id: string | undefined; label: string; provider: string };
	const rows = createMemo<Row[]>(() => {
		const q = query().trim().toLowerCase();
		const out: Row[] = [];
		// Show the Default row only when the query is empty or is a PREFIX of "default"
		// (d, de, def, …). `.includes` matched any letter that appears in "default"
		// (e, a, u, l, t), so filtering e.g. "e" ranked Default first and Enter cleared
		// the override unintentionally.
		if (!q || "default".startsWith(q)) {
			out.push({ id: undefined, label: "Default — use the tool's own model", provider: "" });
		}
		const scored: { m: ModelInfo; score: number }[] = [];
		for (const m of models()) {
			const hay = `${m.provider}/${m.id} ${m.label}`.toLowerCase();
			if (!q) scored.push({ m, score: 1 });
			else if (hay.startsWith(q)) scored.push({ m, score: 0 });
			else if (hay.includes(q)) scored.push({ m, score: 1 });
		}
		scored.sort((a, b) => a.score - b.score);
		for (const { m } of scored.slice(0, 200)) {
			out.push({ id: m.id, label: m.label, provider: m.provider });
		}
		return out;
	});

	// Show a fixed window of rows around the selection so a long list (60+ models)
	// stays inside the box instead of overflowing past it.
	const VISIBLE = 14;
	const view = createMemo(() => {
		const all = rows();
		const sel = selected();
		let start = Math.max(0, sel - Math.floor(VISIBLE / 2));
		start = Math.min(start, Math.max(0, all.length - VISIBLE));
		return { items: all.slice(start, start + VISIBLE), start, total: all.length };
	});

	const activate = (r: Row | undefined): void => {
		if (!r) return;
		props.onSelect(r.id);
		props.onClose();
	};

	useKeyboard((key) => {
		const n = rows().length;
		if (key.name === "escape") props.onClose();
		else if (key.name === "return") activate(rows()[selected()]);
		else if (key.name === "up" || (key.ctrl && key.name === "k"))
			setSelected((s) => (s <= 0 ? Math.max(0, n - 1) : s - 1));
		else if (key.name === "down" || (key.ctrl && key.name === "j"))
			setSelected((s) => (s >= n - 1 ? 0 : s + 1));
	});

	return (
		// Full-screen opaque backdrop so the panels underneath don't bleed through,
		// with the palette centred on top.
		<box
			position="absolute"
			top={0}
			left={0}
			width="100%"
			height="100%"
			zIndex={250}
			backgroundColor="#080810"
			alignItems="center"
			justifyContent="center"
		>
		<box
			width="80%"
			height="86%"
			border
			borderColor="#7c3aed"
			backgroundColor="#0f0f1f"
			flexDirection="column"
			padding={1}
			title={` ${getAgent(props.tool).displayName} — pick a model `}
			titleAlignment="center"
		>
			<box height={1} flexDirection="row">
				<text fg="#888888">current: </text>
				<text fg="#00ff88">{props.current ?? "default (tool's own)"}</text>
			</box>
			<box height={1} flexDirection="row">
				<text fg="#7c3aed">{"❯ "}</text>
				<input
					focused={ready()}
					placeholder="filter models..."
					value={query()}
					onInput={(value: string) => {
						setQuery(value);
						setSelected(0);
					}}
					cursorColor="#7c3aed"
				/>
			</box>

			<box height={1} />

			<Show when={loading()}>
				<text fg="#888888">loading models…</text>
			</Show>
			<Show when={error()}>
				<text fg="#ff8800">{error()}</text>
			</Show>

			<box flexDirection="column" flexGrow={1}>
				<box height={1} paddingLeft={1}>
					<text fg="#555555">{view().start > 0 ? `▲ ${view().start} more` : ""}</text>
				</box>
				<For each={view().items}>
					{(r, i) => {
						const idx = () => view().start + i();
						return (
							<box
								height={1}
								paddingLeft={1}
								backgroundColor={idx() === selected() ? "#3730a3" : "transparent"}
								flexDirection="row"
								justifyContent="space-between"
							>
								<text fg={idx() === selected() ? "#ffffff" : "#cccccc"}>
									{idx() === selected() ? "> " : r.id === props.current ? "* " : "  "}
									{r.label}
								</text>
								<text fg="#666666">{r.provider}</text>
							</box>
						);
					}}
				</For>
				<box height={1} paddingLeft={1}>
					<text fg="#555555">
						{view().start + VISIBLE < view().total
							? `▼ ${view().total - view().start - VISIBLE} more`
							: ""}
					</text>
				</box>
				<Show when={!loading() && rows().length === 0}>
					<box paddingLeft={1}>
						<text fg="#666666">no matches</text>
					</box>
				</Show>
			</box>

			<box height={1} />
			<box paddingLeft={1}>
				<text fg="#555555">↑/↓ or Ctrl+j/k · Enter to select · Esc to close</text>
			</box>
		</box>
		</box>
	);
}
