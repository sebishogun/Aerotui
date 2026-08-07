/**
 * Inline model-preview image for chat artifacts: displays the artifact's small
 * PNG (~420×160) through the same kitty/sixel path KittyPlotImage uses, with a
 * pure-text fallback inside the host box (kitty paints OVER the box when
 * graphics are available — the fallback is what headless/golden runs see).
 *
 * The PNG is bilinear-rescaled to the host box's pixel size so kitty AND sixel
 * both render at the box exactly (sixel prints 1:1 — an unscaled buffer would
 * spill out of the box).
 */
import { type JSX, Show, createMemo } from "solid-js";
import type { ChatArtifactModelState } from "../../chat/artifacts";
import { scaleRGBA } from "../../visualization/image-scale";
import { decodePNG } from "../../visualization/png-decoder";
import { KittyPlotImage } from "./KittyPlotImage";

/**
 * Host-box size (cells): the 420×160 px artifact downscaled to fit the chat
 * column (~300×120 px at 10×20 px per cell) so a before/after pair fits
 * side-by-side. Fixed size = deterministic layout.
 */
export const ARTIFACT_IMAGE_COLS = 22;
export const ARTIFACT_IMAGE_ROWS = 6;

interface ArtifactImageProps {
	/** The model-state artifact to display. */
	artifact: ChatArtifactModelState;
	/** Unique host-box id (one per image instance — kitty redraws replace by it). */
	boxId: string;
	/** Stable kitty image id. */
	imageId: number;
	/** Only paint while true (e.g. the chat tab is active). */
	active: () => boolean;
	layoutTick?: () => number;
	/** Host-box size in cells; defaults to the bubble pair size. The filmstrip
	 *  passes a compact size so several thumbs fit the narrow Results panel. */
	cols?: number;
	rows?: number;
}

export function ArtifactImage(props: ArtifactImageProps): JSX.Element {
	// Decode once per artifact. Corrupt/unsupported PNGs fall back to text.
	const decoded = createMemo(() => {
		try {
			return decodePNG(Buffer.from(props.artifact.png, "base64"));
		} catch {
			return null;
		}
	});

	return (
		<box
			id={props.boxId}
			width={props.cols ?? ARTIFACT_IMAGE_COLS}
			height={props.rows ?? ARTIFACT_IMAGE_ROWS}
			flexShrink={0}
			flexDirection="column"
		>
			{/* Deterministic text fallback — the kitty/sixel image covers it when painted. */}
			<Show when={decoded()} fallback={<text fg="#555555">image unavailable</text>}>
				<text fg="#555555">model preview</text>
			</Show>
			<KittyPlotImage
				spec={() => null}
				boxId={props.boxId}
				imageId={props.imageId}
				active={props.active}
				layoutTick={props.layoutTick}
				supersample={() => 1}
				renderBuffer={(width, height) => {
					const img = decoded();
					if (!img) return { data: new Uint8ClampedArray(4), width: 1, height: 1 };
					return {
						data: scaleRGBA(img.data, img.width, img.height, width, height),
						width,
						height,
					};
				}}
			/>
		</box>
	);
}
