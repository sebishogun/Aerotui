/** Fixture-only filesystem operation. The PTY probe deliberately never opens a reader. */
import { closeSync, constants, openSync, writeSync } from "node:fs";

const fifo = process.env.AEROTUI_TEST_PERSISTENCE_FIFO;
if (!fifo) throw new Error("Persistence worker requires its private FIFO");
postMessage("issued");
const file = openSync(fifo, constants.O_WRONLY | constants.O_NOFOLLOW);
try {
	writeSync(file, "fixture identity\n");
} finally {
	closeSync(file);
}
postMessage("completed");
