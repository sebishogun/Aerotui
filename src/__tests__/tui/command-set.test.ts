/**
 * `:set timestamps` parsing — the command behind the Chat tab's timestamp
 * display. Runs the real "set" command action against the real store (no
 * mocks): on/off (and the true/false/1/0 spellings) flip
 * state.chatShowTimestamps; garbage is rejected and leaves the flag alone.
 */

import { describe, expect, test } from "bun:test";
import { findCommand } from "../../tui/components/CommandMode";
import { setChatShowThinking, setChatShowTimestamps, state } from "../../tui/stores/appStore";

const noop = (): void => {};

function runSet(...args: string[]): void {
	const cmd = findCommand("set");
	expect(cmd).toBeDefined();
	cmd!.action(args, noop, noop);
}

describe(":set timestamps", () => {
	test("'on' enables the chat timestamp toggle", () => {
		setChatShowTimestamps(false);
		runSet("timestamps", "on");
		expect(state.chatShowTimestamps).toBe(true);
	});

	test("'off' disables it", () => {
		setChatShowTimestamps(true);
		runSet("timestamps", "off");
		expect(state.chatShowTimestamps).toBe(false);
	});

	test("accepts true/false/1/0 like the viscous toggle", () => {
		setChatShowTimestamps(false);
		runSet("timestamps", "1");
		expect(state.chatShowTimestamps).toBe(true);
		runSet("timestamps", "false");
		expect(state.chatShowTimestamps).toBe(false);
	});

	test("garbage value is rejected and leaves the flag unchanged", () => {
		setChatShowTimestamps(false);
		runSet("timestamps", "banana");
		expect(state.chatShowTimestamps).toBe(false);
	});
});

describe(":set thinking", () => {
	test("'on'/'off' flip the chat thinking toggle (default off)", () => {
		setChatShowThinking(false);
		runSet("thinking", "on");
		expect(state.chatShowThinking).toBe(true);
		runSet("thinking", "off");
		expect(state.chatShowThinking).toBe(false);
	});

	test("garbage value is rejected and leaves the flag unchanged", () => {
		setChatShowThinking(false);
		runSet("thinking", "banana");
		expect(state.chatShowThinking).toBe(false);
	});
});
