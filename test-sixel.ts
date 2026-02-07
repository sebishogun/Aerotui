#!/usr/bin/env bun
/**
 * Test Sixel output directly (without TUI)
 * Run: bun test-sixel.ts
 */

import { renderSixel } from "./src/visualization/sixel-airfoil-renderer";

// Simple NACA 0012 coordinates
const naca0012 = {
	x: [
		1.0, 0.95, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.25, 0.2, 0.15, 0.1, 0.075, 0.05, 0.025, 0.0125, 0.0,
		0.0125, 0.025, 0.05, 0.075, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.95, 1.0
	],
	y: [
		0.00126, 0.01509, 0.02208, 0.03524, 0.04580, 0.05401, 0.06002, 0.06381, 0.06520, 0.06464,
		0.06312, 0.06040, 0.05607, 0.05294, 0.04866, 0.04196, 0.03396, 0.0,
		-0.03396, -0.04196, -0.04866, -0.05294, -0.05607, -0.06040, -0.06312, -0.06464, -0.06520,
		-0.06381, -0.06002, -0.05401, -0.04580, -0.03524, -0.02208, -0.01509, -0.00126
	]
};

console.log("Testing Sixel output...\n");
console.log(`WT_SESSION: ${process.env.WT_SESSION ?? "(not set)"}`);
console.log(`TERM: ${process.env.TERM ?? "(not set)"}`);
console.log(`TERM_PROGRAM: ${process.env.TERM_PROGRAM ?? "(not set)"}\n`);

// Generate Sixel
const sixel = renderSixel(naca0012, {
	width: 400,
	height: 120,
	showChord: true,
	lineColor: "#00ff88",
	backgroundColor: "#0a0a1a",
	lineWidth: 2,
});

console.log(`Sixel data length: ${sixel.length} bytes`);
console.log(`First 100 chars: ${sixel.substring(0, 100)}`);
console.log("\n--- Sixel image below ---\n");

// Output the Sixel directly
process.stdout.write(sixel);

console.log("\n\n--- End of Sixel test ---");
console.log("If you see a green airfoil shape above, Sixel is working!");
console.log("If you see garbage characters, your terminal doesn't support Sixel.");
