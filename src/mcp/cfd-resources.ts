import { type McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ErrorCode, McpError, ReadResourceRequestSchema, type ReadResourceResult } from "@modelcontextprotocol/sdk/types.js";
import { createCfdResultStore, type CfdResultStore, type StoredCfdResult } from "../integrations/cfd/result-store";

export const CFD_MCP_RESPONSE_BYTES = 64 * 1024;
export const CFD_HISTORY_PAGE_SAMPLES = 128;
type ResourceContent = { uri: string; mimeType: string; text: string };

function content(uri: string, mimeType: string, text: string): ResourceContent {
	const result = { uri, mimeType, text };
	if (Buffer.byteLength(JSON.stringify({ contents: [result] })) > CFD_MCP_RESPONSE_BYTES) throw new Error("CFD resource exceeds the response byte limit");
	return result;
}
function integer(raw: string | null, fallback: number, minimum: number, maximum: number): number {
	if (raw === null) return fallback;
	if (!/^\d+$/.test(raw)) throw new Error("CFD history offset and limit must be integers");
	const value = Number(raw);
	if (!Number.isSafeInteger(value) || value < minimum || value > maximum) throw new Error("CFD history offset or limit is outside its allowed range");
	return value;
}
function page(history: StoredCfdResult["history"]["coefficient"], offset: number, limit: number) {
	const start = Math.min(offset, history.rows.length), rows = history.rows.slice(start, start + limit);
	return { columns: history.columns, totalSamples: history.totalSamples, retainedSamples: history.rows.length,
		retainedOffset: history.offset, offset: start, rows, nextOffset: start + rows.length < history.rows.length ? start + rows.length : null };
}

/** Strictly parse the raw URI before URL normalization can erase traversal. */
export async function readCfdResource(uri: string, store: CfdResultStore = createCfdResultStore(), signal?: AbortSignal): Promise<ResourceContent> {
	const match = /^cfd-result:\/\/([a-f0-9]{32})\/(summary|history|artifacts)(?:\?([^#]*))?$/.exec(uri);
	if (!match) throw new Error("Invalid CFD result resource URI");
	const [, id, part, query] = match, params = new URLSearchParams(query);
	const allowed = part === "history" ? ["offset", "limit", "format", "series"] : [];
	for (const key of params.keys()) if (!allowed.includes(key) || params.getAll(key).length !== 1) throw new Error("Unsupported or repeated CFD resource parameter");
	const format = params.get("format") ?? "json", series = params.get("series");
	if (!["json", "csv"].includes(format) || (series !== null && !["coefficient", "residual"].includes(series))) throw new Error("Unsupported CFD history format or series");
	if (format === "csv" && !series) throw new Error("CSV history requires series=coefficient or series=residual");
	const offset = integer(params.get("offset"), 0, 0, Number.MAX_SAFE_INTEGER);
	let limit = integer(params.get("limit"), CFD_HISTORY_PAGE_SAMPLES, 1, CFD_HISTORY_PAGE_SAMPLES);
	const record = await store.read(id, signal);
	if (part === "summary") return content(uri, "application/json", JSON.stringify({ id, createdAt: record.createdAt, ...record.summary }));
	if (part === "artifacts") return content(uri, "application/json", JSON.stringify({ id, artifacts: record.summary.artifacts, note: "Export paths are metadata only; files may expire with case retention. Volume fields are never inlined." }));
	for (;;) {
		const coefficient = page(record.history.coefficient, offset, limit), residual = page(record.history.residual, offset, limit);
		let text: string;
		if (format === "csv") {
			const selected = series === "coefficient" ? coefficient : residual;
			text = [selected.columns.join(","), ...selected.rows.map(row => row.join(","))].join("\n");
		} else text = JSON.stringify({ id, ...(series !== "residual" ? { coefficient } : {}), ...(series !== "coefficient" ? { residual } : {}) });
		try { return content(uri, format === "csv" ? "text/csv" : "application/json", text); }
		catch (error) { if (limit === 1) throw error; limit = Math.max(1, Math.floor(limit / 2)); }
	}
}

export function registerCfdResources(server: McpServer, store?: CfdResultStore, readOtherResource?: (uri: string) => Promise<ReadResourceResult>): void {
	for (const part of ["summary", "history", "artifacts"] as const) {
		const template = `cfd-result://{id}/${part}${part === "history" ? "{?offset,limit,format,series}" : ""}`;
		server.registerResource(`cfd-${part}`, new ResourceTemplate(template, { list: undefined }), {
			description: `Bounded CFD ${part}; IDs are returned by CFD runs and explicit coefficient analysis. History accepts offset, limit (1–128), format (json/csv), and series (coefficient/residual).`,
		}, async (uri, _variables, extra) => ({ contents: [await readCfdResource(uri.href, store, extra.signal)] }));
	}
	// SDK 1.30 normalizes dot segments BEFORE matching resources, and requires
	// all optional query variables in declaration order. Own the read dispatcher
	// so validation sees the original URI. Keep the SDK's advertised templates,
	// capabilities and listing, and explicitly delegate other registered readers.
	server.server.setRequestHandler(ReadResourceRequestSchema, async (request, extra) => {
		if (request.params.uri.startsWith("cfd-result:")) {
			try { return { contents: [await readCfdResource(request.params.uri, store, extra.signal)] }; }
			catch (error) {
				// Invalid stored arrays can yield many schema issues. Error replies
				// obey the same bound as successful resources and never dump a record.
				const message = error instanceof Error ? error.message : String(error);
				throw new McpError(ErrorCode.InvalidParams, message.slice(0, 4000));
			}
		}
		if (readOtherResource) return readOtherResource(request.params.uri);
		throw new McpError(ErrorCode.InvalidParams, "Unknown resource URI");
	});
}
