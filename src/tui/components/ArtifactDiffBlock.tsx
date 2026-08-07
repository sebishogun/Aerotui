/**
 * Bordered +/- diff block for chat artifacts: an "N files changed" header over
 * the colourised diff lines (the colorizeDiff palette the git-diff panel uses).
 */
import { TextAttributes } from "@opentui/core";
import { type JSX, For } from "solid-js";
import { diffBlockHeader } from "../../chat/artifact-render";
import type { ChatArtifactDiff } from "../../chat/artifacts";

interface ArtifactDiffBlockProps {
	artifact: ChatArtifactDiff;
}

export function ArtifactDiffBlock(props: ArtifactDiffBlockProps): JSX.Element {
	return (
		<box
			border
			borderColor="#333333"
			paddingLeft={1}
			paddingRight={1}
			flexDirection="column"
			width="100%"
		>
			<text fg="#f5d76e" attributes={TextAttributes.BOLD}>
				{diffBlockHeader(props.artifact.title, props.artifact.lines)}
			</text>
			<For each={props.artifact.lines}>
				{(line) => (
					<text fg={line.fg} truncate>
						{line.text}
					</text>
				)}
			</For>
		</box>
	);
}
