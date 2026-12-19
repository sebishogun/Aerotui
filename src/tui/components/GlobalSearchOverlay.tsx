import { useKeyboard } from "@opentui/solid";
import { For, type JSX, Show, createMemo, createSignal } from "solid-js";
import { getPalette } from "../../config/theme";
import type { Airfoil, TabId } from "../../core/types";
import { selectAirfoil, setActiveTab } from "../stores/appStore";
import { getLoadedAirfoils } from "./AirfoilBrowser";

interface SearchResult {
	type: "airfoil" | "tab";
	label: string;
	sublabel: string;
	airfoil?: Airfoil;
	tab?: TabId;
}

const TABS: { tab: TabId; label: string }[] = [
	{ tab: "airfoils", label: "Airfoils" },
	{ tab: "analysis", label: "Analysis" },
	{ tab: "design", label: "Design" },
	{ tab: "vsp", label: "VSP" },
	{ tab: "cfd", label: "CFD" },
	{ tab: "vault", label: "Vault" },
	{ tab: "chat", label: "Chat" },
	{ tab: "git", label: "Git" },
];

const MAX_AIRFOILS = 12;

/**
 * Telescope-style global finder (Ctrl+F). Fuzzy-searches the airfoil database
 * and the tabs from anywhere in the app; Enter jumps to the result. Mounted
 * only while `state.globalSearchOpen` is true, so it needs no internal overlay
 * guard (other handlers bail via isAnyOverlayOpen()).
 */
export function GlobalSearchOverlay(props: { onClose: () => void }): JSX.Element {
	const [query, setQuery] = createSignal("");
	const [selected, setSelected] = createSignal(0);

	const results = createMemo<SearchResult[]>(() => {
		const q = query().trim().toLowerCase();
		const out: SearchResult[] = [];

		// Tabs first (cheap, always useful as quick navigation).
		for (const t of TABS) {
			if (!q || t.label.toLowerCase().includes(q)) {
				out.push({ type: "tab", label: t.label, sublabel: "tab", tab: t.tab });
			}
		}

		// Airfoils, ranked: prefix match > substring match.
		const scored: { a: Airfoil; score: number }[] = [];
		for (const a of getLoadedAirfoils()) {
			const name = a.name.toLowerCase();
			if (!q) scored.push({ a, score: 2 });
			else if (name.startsWith(q)) scored.push({ a, score: 0 });
			else if (name.includes(q)) scored.push({ a, score: 1 });
		}
		scored.sort((x, y) => x.score - y.score);
		for (const { a } of scored.slice(0, MAX_AIRFOILS)) {
			out.push({
				type: "airfoil",
				label: a.name,
				sublabel: a.source ?? "airfoil",
				airfoil: a,
			});
		}
		return out;
	});

	const activate = (r: SearchResult | undefined): void => {
		if (!r) return;
		if (r.type === "tab" && r.tab) {
			setActiveTab(r.tab);
		} else if (r.type === "airfoil" && r.airfoil) {
			selectAirfoil(r.airfoil);
			setActiveTab("airfoils");
		}
		props.onClose();
	};

	useKeyboard((key) => {
		const n = results().length;
		if (key.name === "escape") {
			props.onClose();
		} else if (key.name === "return") {
			activate(results()[selected()]);
		} else if (key.name === "up" || (key.ctrl && key.name === "k")) {
			setSelected((s) => (s <= 0 ? Math.max(0, n - 1) : s - 1));
		} else if (key.name === "down" || (key.ctrl && key.name === "j")) {
			setSelected((s) => (s >= n - 1 ? 0 : s + 1));
		}
	});

	const palette = () => getPalette();
	return (
		<box
			position="absolute"
			top="14%"
			left="20%"
			width="60%"
			zIndex={250}
			border
			borderColor={palette().borderFocused}
			backgroundColor={palette().bg ?? palette().surface}
			flexDirection="column"
			padding={1}
			title=" Search — airfoils & tabs "
			titleAlignment="center"
		>
			<box height={1} flexDirection="row">
				<text fg={palette().secondary}>{"❯ "}</text>
				<input
					focused
					placeholder="type to search..."
					value={query()}
					onInput={(value: string) => {
						setQuery(value);
						setSelected(0);
					}}
					cursorColor={palette().primary}
				/>
			</box>

			<box height={1} />

			<box flexDirection="column">
				<For each={results()}>
					{(r, i) => (
						<box
							height={1}
							paddingLeft={1}
							backgroundColor={i() === selected() ? palette().highlight : "transparent"}
							flexDirection="row"
							justifyContent="space-between"
						>
							<text fg={i() === selected() ? palette().text : palette().muted}>
								{r.label}
							</text>
							<text fg={palette().dim}>{r.sublabel}</text>
						</box>
					)}
				</For>
				<Show when={results().length === 0}>
					<box paddingLeft={1}>
						<text fg={palette().dim}>no matches</text>
					</box>
				</Show>
			</box>

			<box height={1} />
			<box paddingLeft={1}>
				<text fg={palette().dim}>↑/↓ or Ctrl+j/k · Enter to jump · Esc to close</text>
			</box>
		</box>
	);
}
