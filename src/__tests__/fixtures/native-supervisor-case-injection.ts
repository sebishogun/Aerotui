import type { TerminalReceipt } from "../../integrations/native-supervisor-protocol";

export class LateNativeCaseInjectionError extends Error {
	readonly kind = "late-case-injection";
	constructor() { super("Fixed budget injection cannot follow a delivered native terminal receipt"); }
}

/** Check live raw-delivery state after every awaited arm, immediately before injection. */
export function requirePreTerminalCaseInjection(context: { readonly terminalDelivered?: TerminalReceipt }): void {
	if (context.terminalDelivered) throw new LateNativeCaseInjectionError();
}
