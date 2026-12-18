/**
 * AI Client Module
 * Provides streaming chat interface with Anthropic Claude
 */

import Anthropic from "@anthropic-ai/sdk";
import type { Airfoil, AeroResult, Polar, AnalysisSettings } from "../core/types";

// =============================================================================
// Types
// =============================================================================

export interface ChatMessage {
	role: "user" | "assistant" | "system";
	content: string;
	timestamp: Date;
	interrupted?: boolean;
}

export interface ChatCfdContext {
	airfoilName: string;
	backend: string;
	preset: string;
	support: string;
	converged: boolean;
	alpha: number;
	Re: number;
	Mach: number;
	CL: number;
	CD: number;
	CM: number;
	maxYPlus?: number;
	cells?: number;
}

export interface ChatFeaContext {
	material?: string;
	nodes?: number;
	elements?: number;
	maxVonMisesMPa?: number;
	maxDispMm?: number;
	safetyFactor?: number | null;
	spanTopology?: string;
	rootY?: number;
	appliedFreeLoadN?: number;
	rootBendingMomentNm?: number;
}

export interface ChatVspContext {
	name: string;
	componentCount: number;
	componentNames: string[];
}

export interface ChatContext {
	selectedAirfoil?: Airfoil;
	currentResult?: AeroResult;
	currentPolar?: Polar;
	analysisSettings?: AnalysisSettings;
	cfdResult?: ChatCfdContext;
	feaResult?: ChatFeaContext;
	vspModel?: ChatVspContext;
}

export interface StreamCallbacks {
	onToken?: (token: string) => void;
	onComplete?: (fullResponse: string) => void;
	onError?: (error: Error) => void;
}

// =============================================================================
// System Prompt
// =============================================================================

export const SYSTEM_PROMPT = `You are an expert aerodynamics assistant integrated into AeroTUI, a terminal-based airfoil analysis application. You help users understand airfoil characteristics, interpret analysis results, and make design decisions.

Your capabilities:
- Explain aerodynamic concepts (lift, drag, stall, boundary layers, etc.)
- Interpret polar data and analysis results
- Suggest airfoils for specific applications (RC aircraft, gliders, UAVs, etc.)
- Compare airfoil characteristics
- Explain NACA designations and Kulfan/CST parameterization
- Provide design recommendations based on requirements

When the user provides context about their current airfoil or analysis:
- Reference specific values from the data
- Provide insights about the airfoil's characteristics
- Suggest improvements or alternatives when relevant

Keep responses concise but informative. Use markdown formatting for clarity.
When discussing numerical values, be precise and reference the actual data provided.
When AeroTUI tools are available, invoke them to compute exact aerodynamic coefficients, polars, comparisons, or vault queries instead of guessing numbers; if a user denies a tool call, explain what you would have run and continue helpfully.`;

// =============================================================================
// Context Formatting
// =============================================================================

function liftToDrag(CL: number, CD: number): number | null {
	if (!Number.isFinite(CL) || !Number.isFinite(CD) || CD <= 1e-9) return null;
	const ratio = CL / CD;
	return Number.isFinite(ratio) ? ratio : null;
}

function fixedOrNA(value: number, digits: number): string {
	return Number.isFinite(value) ? value.toFixed(digits) : "N/A";
}

function exponentialOrNA(value: number, digits: number): string {
	return Number.isFinite(value) ? value.toExponential(digits) : "N/A";
}

function numberOrNA(value: number): string {
	return Number.isFinite(value) ? String(value) : "N/A";
}

export function formatContext(context: ChatContext): string {
	const parts: string[] = [];

	if (context.selectedAirfoil) {
		const a = context.selectedAirfoil;
		parts.push(`## Current Airfoil: ${a.name}`);
		if (a.metadata) {
			if (a.metadata.maxThickness && Number.isFinite(a.metadata.maxThickness)) {
				parts.push(`- Max thickness: ${(a.metadata.maxThickness * 100).toFixed(1)}%`);
			}
			if (a.metadata.maxCamber && Number.isFinite(a.metadata.maxCamber)) {
				parts.push(`- Max camber: ${(a.metadata.maxCamber * 100).toFixed(1)}%`);
			}
		}
	}

	if (context.currentResult) {
		const r = context.currentResult;
		const ld = liftToDrag(r.CL, r.CD);
		parts.push(`\n## Latest Analysis Result`);
		parts.push(`- Alpha: ${Number.isFinite(r.alpha) ? r.alpha : "N/A"}°`);
		parts.push(`- CL: ${fixedOrNA(r.CL, 4)}`);
		parts.push(`- CD: ${fixedOrNA(r.CD, 5)}`);
		parts.push(`- L/D: ${ld === null ? "N/A" : ld.toFixed(1)}`);
		parts.push(`- CM: ${fixedOrNA(r.CM, 4)}`);
	}

	if (context.currentPolar && context.currentPolar.points.length > 0) {
		const p = context.currentPolar;
		let maxLD: number | null = null;
		let maxCL: number | null = null;
		for (const point of p.points) {
			const ld = liftToDrag(point.CL, point.CD);
			if (ld !== null && (maxLD === null || ld > maxLD)) maxLD = ld;
			if (Number.isFinite(point.CL) && (maxCL === null || point.CL > maxCL)) {
				maxCL = point.CL;
			}
		}
		parts.push(`\n## Current Polar`);
		parts.push(`- Re: ${exponentialOrNA(p.Re, 2)}`);
		parts.push(`- Points: ${p.points.length}`);
		parts.push(`- Max L/D: ${maxLD === null ? "N/A" : maxLD.toFixed(1)}`);
		parts.push(`- Max CL: ${maxCL === null ? "N/A" : maxCL.toFixed(3)}`);
	}

	if (context.analysisSettings) {
		const s = context.analysisSettings;
		parts.push(`\n## Analysis Settings`);
		parts.push(`- Re: ${exponentialOrNA(s.Re, 2)}`);
		parts.push(`- Mach: ${numberOrNA(s.Mach)}`);
		parts.push(`- Engine: ${s.engine}`);
	}

	if (context.cfdResult) {
		const c = context.cfdResult;
		const ld = liftToDrag(c.CL, c.CD);
		parts.push(`\n## Latest CFD Result (${c.backend} · ${c.preset})`);
		parts.push(`- Airfoil: ${c.airfoilName}`);
		parts.push(`- Status: ${c.support} · ${c.converged ? "converged" : "unconverged"}`);
		parts.push(
			`- Conditions: alpha=${fixedOrNA(c.alpha, 2)}°, Re=${exponentialOrNA(c.Re, 2)}, Mach=${fixedOrNA(c.Mach, 3)}`,
		);
		parts.push(
			`- Coefficients: CL=${fixedOrNA(c.CL, 4)}, CD=${fixedOrNA(c.CD, 5)}, CM=${fixedOrNA(c.CM, 4)}, L/D=${ld === null ? "N/A" : ld.toFixed(1)}`,
		);
		if (c.maxYPlus !== undefined && Number.isFinite(c.maxYPlus)) {
			parts.push(`- Max wall y+: ${c.maxYPlus.toFixed(2)}`);
		}
		if (c.cells !== undefined && Number.isFinite(c.cells)) {
			parts.push(`- Mesh cells: ${c.cells}`);
		}
	}

	if (context.feaResult) {
		const f = context.feaResult;
		parts.push(`\n## Latest FEA Structural Solve`);
		if (f.material) parts.push(`- Material: ${f.material}`);
		if (f.maxVonMisesMPa !== undefined && Number.isFinite(f.maxVonMisesMPa)) {
			parts.push(`- Peak von Mises stress: ${f.maxVonMisesMPa.toFixed(2)} MPa`);
		}
		if (f.maxDispMm !== undefined && Number.isFinite(f.maxDispMm)) {
			parts.push(`- Peak deflection: ${f.maxDispMm.toFixed(2)} mm`);
		}
		if (f.safetyFactor !== undefined) {
			parts.push(
				`- Yield safety factor: ${f.safetyFactor !== null && Number.isFinite(f.safetyFactor) ? f.safetyFactor.toFixed(2) : "N/A"}`,
			);
		}
		if (f.spanTopology) {
			const rootStr = f.rootY !== undefined && Number.isFinite(f.rootY) ? `root @ y=${f.rootY.toFixed(2)} m` : "";
			const loadStr =
				f.appliedFreeLoadN !== undefined && Number.isFinite(f.appliedFreeLoadN)
					? `${f.appliedFreeLoadN.toFixed(0)} N free`
					: "";
			const momStr =
				f.rootBendingMomentNm !== undefined && Number.isFinite(f.rootBendingMomentNm)
					? `M_root=${f.rootBendingMomentNm.toFixed(1)} N·m`
					: "";
			const details = [f.spanTopology, rootStr, loadStr, momStr].filter(Boolean).join(", ");
			parts.push(`- Load transfer: ${details}`);
		}
		if (f.nodes !== undefined && f.elements !== undefined) {
			parts.push(`- Mesh: ${f.nodes} nodes, ${f.elements} elements`);
		}
	}

	if (context.vspModel) {
		const v = context.vspModel;
		parts.push(`\n## Active OpenVSP Model: ${v.name}`);
		parts.push(`- Components (${v.componentCount}): ${v.componentNames.join(", ") || "none"}`);
	}

	return parts.length > 0 ? `\n---\n**Current Context:**\n${parts.join("\n")}` : "";
}

// =============================================================================
// AI Client
// =============================================================================

let _client: Anthropic | null = null;

/**
 * Get or create the Anthropic client
 */
export function getAIClient(): Anthropic | null {
	if (!_client) {
		const apiKey = process.env.ANTHROPIC_API_KEY;
		if (!apiKey) {
			return null;
		}
		_client = new Anthropic({ apiKey });
	}
	return _client;
}

/**
 * Check if AI is available (API key configured)
 */
export function isAIAvailable(): boolean {
	return !!process.env.ANTHROPIC_API_KEY;
}

/**
 * Stream a chat response
 */
export async function streamChat(
	messages: ChatMessage[],
	context: ChatContext,
	callbacks: StreamCallbacks,
): Promise<void> {
	const client = getAIClient();
	if (!client) {
		callbacks.onError?.(new Error("API key not configured. Set ANTHROPIC_API_KEY environment variable."));
		return;
	}

	// Build context string and add to system prompt
	const contextStr = formatContext(context);
	const systemPrompt = contextStr
		? `${SYSTEM_PROMPT}\n\n---\n\n${contextStr}`
		: SYSTEM_PROMPT;

	// Convert messages to API format
	const apiMessages = messages.map((m) => ({
		role: m.role as "user" | "assistant",
		content: m.content,
	}));

	try {
		const stream = await client.messages.stream({
			model: "claude-sonnet-4-20250514",
			max_tokens: 2048,
			system: systemPrompt,
			messages: apiMessages,
		});

		let fullResponse = "";

		for await (const event of stream) {
			if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
				const token = event.delta.text;
				fullResponse += token;
				callbacks.onToken?.(token);
			}
		}

		callbacks.onComplete?.(fullResponse);
	} catch (error) {
		callbacks.onError?.(error instanceof Error ? error : new Error(String(error)));
	}
}

/**
 * Non-streaming chat (for simple queries)
 */
export async function chat(
	messages: ChatMessage[],
	context: ChatContext,
): Promise<string> {
	const client = getAIClient();
	if (!client) {
		throw new Error("API key not configured. Set ANTHROPIC_API_KEY environment variable.");
	}

	// Build context string and add to system prompt
	const contextStr = formatContext(context);
	const systemPrompt = contextStr
		? `${SYSTEM_PROMPT}\n\n---\n\n${contextStr}`
		: SYSTEM_PROMPT;

	const apiMessages = messages.map((m) => ({
		role: m.role as "user" | "assistant",
		content: m.content,
	}));

	const response = await client.messages.create({
		model: "claude-sonnet-4-20250514",
		max_tokens: 2048,
		system: systemPrompt,
		messages: apiMessages,
	});

	const textBlock = response.content.find((block) => block.type === "text");
	return textBlock?.type === "text" ? textBlock.text : "";
}
