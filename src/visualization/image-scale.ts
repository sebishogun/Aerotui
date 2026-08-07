/**
 * RGBA image scaling for inline previews — kitty rescales a buffer to the host
 * box, but sixel prints 1:1, so buffers must be sized to the target box exactly.
 * Bilinear sampling; pure + unit-tested.
 */

/** Bilinear-resize an RGBA buffer (Uint8ClampedArray, w*h*4) to a new size. */
export function scaleRGBA(
	src: Uint8ClampedArray,
	srcW: number,
	srcH: number,
	dstW: number,
	dstH: number,
): Uint8ClampedArray {
	if (srcW === dstW && srcH === dstH) return src;
	const dst = new Uint8ClampedArray(dstW * dstH * 4);
	for (let y = 0; y < dstH; y++) {
		const sy = Math.min(Math.max(((y + 0.5) * srcH) / dstH - 0.5, 0), srcH - 1);
		const y0 = Math.max(0, Math.floor(sy));
		const y1 = Math.min(srcH - 1, y0 + 1);
		const fy = sy - y0;
		for (let x = 0; x < dstW; x++) {
			const sx = Math.min(Math.max(((x + 0.5) * srcW) / dstW - 0.5, 0), srcW - 1);
			const x0 = Math.max(0, Math.floor(sx));
			const x1 = Math.min(srcW - 1, x0 + 1);
			const fx = sx - x0;
			const i00 = (y0 * srcW + x0) * 4;
			const i01 = (y0 * srcW + x1) * 4;
			const i10 = (y1 * srcW + x0) * 4;
			const i11 = (y1 * srcW + x1) * 4;
			const o = (y * dstW + x) * 4;
			for (let c = 0; c < 4; c++) {
				const top = src[i00 + c] * (1 - fx) + src[i01 + c] * fx;
				const bottom = src[i10 + c] * (1 - fx) + src[i11 + c] * fx;
				dst[o + c] = top * (1 - fy) + bottom * fy;
			}
		}
	}
	return dst;
}
