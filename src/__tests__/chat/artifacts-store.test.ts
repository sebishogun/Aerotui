import { describe, expect, test } from "bun:test";
import {
	attachArtifactsToMessage,
	type ChatArtifact,
} from "../../chat/artifacts";
import type { ChatMessage } from "../../core/types";

function baseAssistantMessage(): ChatMessage {
	return {
		role: "assistant",
		content: "built a wing",
		timestamp: new Date(1750000000000),
		author: "opencode",
	};
}

const diffArtifact: ChatArtifact = {
	kind: "diff",
	title: "1 file changed",
	lines: [{ text: "+new wing", fg: "#22dd77" }],
	at: 1750000001000,
};

const modelArtifact: ChatArtifact = {
	kind: "model",
	png: "iVBORw0KGgo=",
	stage: "after",
	at: 1750000001000,
};

describe("attachArtifactsToMessage", () => {
	test("attaches artifacts and keeps prior fields", () => {
		const m = attachArtifactsToMessage(baseAssistantMessage(), [diffArtifact]);
		expect(m.artifacts?.[0]?.kind).toBe("diff");
		expect(m.role).toBe("assistant");
		expect(m.content).toBe("built a wing");
		expect(m.author).toBe("opencode");
		expect(m.timestamp.getTime()).toBe(1750000000000);
	});

	test("does not mutate the original message", () => {
		const original = baseAssistantMessage();
		const m = attachArtifactsToMessage(original, [diffArtifact]);
		expect(original.artifacts).toBeUndefined();
		expect(m).not.toBe(original);
	});

	test("appends to existing artifacts instead of replacing", () => {
		const withOne = attachArtifactsToMessage(baseAssistantMessage(), [diffArtifact]);
		const withTwo = attachArtifactsToMessage(withOne, [modelArtifact]);
		expect(withTwo.artifacts).toHaveLength(2);
		expect(withTwo.artifacts?.[0]?.kind).toBe("diff");
		expect(withTwo.artifacts?.[1]?.kind).toBe("model");
		// the intermediate message keeps only its own artifact
		expect(withOne.artifacts).toHaveLength(1);
	});
});
