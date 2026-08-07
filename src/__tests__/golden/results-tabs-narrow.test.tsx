/**
 * Results panel section tabs at NARROW width — regression net for the "workspace
 * is lower than context/history" bug: the old full labels ("[Context]
 * [Workspace] [History]", 31 chars) wrapped inside the ~24-col results panel,
 * pushing [Workspace] onto a second line. The compact [Ctx] [WS] [Hist] row
 * must stay on ONE line at the panel's real width (28-col harness box ≈ 20-col
 * panel interior).
 */
import { describe, test } from "bun:test";
import { ResultsPanel } from "../../tui/tabs/ChatTab";
import { expectGolden, resetChatStore } from "../../../tests/golden/renderFrame";
import { setActiveTab, setChatMessages } from "../../tui/stores/appStore";

const msg = (i: number) => ({
	role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
	content: `message ${i}`,
	timestamp: new Date(Date.UTC(2026, 7, 7, 9, i)),
	author: i % 2 === 0 ? "You" : "OpenCode",
});

describe("results panel narrow-width layout", () => {
	test("section tabs stay on one line at results-panel width", async () => {
		await expectGolden("results-tabs-narrow", () => (
			<box width={28} height={40} flexDirection="column" backgroundColor="#0a0a1a">
				<ResultsPanel
					messages={[msg(0), msg(1)]}
					selectedMsgIdx={1}
					onSelectMsgIdx={() => {}}
					storedSessions={[]}
					onLoadSession={() => {}}
					onDeleteSession={() => {}}
					onSaveSession={() => {}}
					selectedThumb={0}
					onSelectThumb={() => {}}
					onRunCommand={() => {}}
					onRefreshWorkspace={() => {}}
					onOpenVspGui={() => {}}
					onRestoreState={() => {}}
				/>
			</box>
		), {
			setup: () => {
				resetChatStore();
				setActiveTab("chat");
				setChatMessages([msg(0), msg(1)]);
			},
		});
	});
});
