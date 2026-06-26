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
			const list = await listAgentModels(props.tool);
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
		if (!q || "default".includes(q)) {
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
		<box
			position="absolute"
			top="10%"
			left="20%"
			width="60%"
			height="78%"
			zIndex={250}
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
				<For each={rows()}>
					{(r, i) => (
						<box
							height={1}
							paddingLeft={1}
							backgroundColor={i() === selected() ? "#3730a3" : "transparent"}
							flexDirection="row"
							justifyContent="space-between"
						>
							<text fg={i() === selected() ? "#ffffff" : "#cccccc"}>
								{i() === selected() ? "> " : r.id === props.current ? "* " : "  "}
								{r.label}
							</text>
							<text fg="#666666">{r.provider}</text>
						</box>
					)}
				</For>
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
	);
}
