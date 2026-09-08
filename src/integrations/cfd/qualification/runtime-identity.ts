import { createHash } from "node:crypto";
import { z } from "zod";

const sha256 = z.string().regex(/^[a-f0-9]{64}$/);

const runtimeArtifactSchema = z.object({
	role: z.enum(["executable", "launcher", "activation", "loader", "library"]),
	// Stable logical names, never installation paths or environment values.
	id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.+-]{0,127}$/),
	sha256,
}).strict().readonly();

const runtimeIdentityPayloadSchema = z.object({
	schemaVersion: z.literal(1),
	// Versioned, normalized loader settings, namespaces and load order. A file
	// set alone cannot distinguish changes to symbol interposition.
	executionProfileSha256: sha256,
	artifacts: z.array(runtimeArtifactSchema).min(1).max(4096).readonly(),
}).strict();

export type CfdRuntimeIdentityPayload = z.infer<typeof runtimeIdentityPayloadSchema>;

export function computeCfdRuntimeIdentityDigest(value: CfdRuntimeIdentityPayload): string {
	return createHash("sha256").update(JSON.stringify({
		schemaVersion: value.schemaVersion,
		executionProfileSha256: value.executionProfileSha256,
		artifacts: value.artifacts.map(({ role, id, sha256 }) => ({ role, id, sha256 })),
	})).digest("hex");
}

export const cfdRuntimeIdentitySchema = runtimeIdentityPayloadSchema.extend({ sha256 }).superRefine((value, context) => {
	const ids = value.artifacts.map(({ role, id }) => `${role}:${id}`);
	if (ids.some((id, index) => index > 0 && ids[index - 1] >= id)) {
		context.addIssue({ code: "custom", message: "runtime artifacts must have unique, sorted role and logical IDs" });
	}
	if (value.artifacts.filter(({ role }) => role === "executable").length !== 1) {
		context.addIssue({ code: "custom", message: "runtime identity must name exactly one solver executable" });
	}
	if (value.sha256 !== computeCfdRuntimeIdentityDigest(value)) {
		context.addIssue({ code: "custom", message: "runtime identity checksum differs from its content" });
	}
}).readonly();

export type CfdRuntimeIdentity = z.infer<typeof cfdRuntimeIdentitySchema>;

/** Structural matching only. Native collectors must separately establish currentness. */
export function sameCfdRuntimeIdentity(left: unknown, right: unknown): boolean {
	const parsedLeft = cfdRuntimeIdentitySchema.safeParse(left);
	const parsedRight = cfdRuntimeIdentitySchema.safeParse(right);
	return parsedLeft.success && parsedRight.success && parsedLeft.data.sha256 === parsedRight.data.sha256;
}

// This identifies the capture format, not proof that collection happened.
// Production callers must obtain it from a supported, validated native collector.
export const cfdRuntimeCaptureProvenanceSchema = z.object({
	method: z.literal("linux-glibc-audit"),
	schemaVersion: z.literal(1),
	collectorSha256: sha256,
}).strict().readonly();

export type CfdRuntimeCaptureProvenance = z.infer<typeof cfdRuntimeCaptureProvenanceSchema>;

export const CFD_RUNTIME_TRACE_BYTE_LIMIT = 16 * 1024 * 1024;

export function qualificationRuntimeRunIds(): readonly string[] {
	return [
		"mesh-coarse", "mesh-medium", "mesh-fine",
		"repeat-medium-1", "repeat-medium-2", "repeat-medium-3",
		...(["geometry", "alpha", "reynolds", "mach"] as const).flatMap((axis) => [
			`perturb-${axis}-lower`, `perturb-${axis}-upper`,
		]),
	];
}
