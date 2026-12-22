import { DEFAULT_SKIN, type HighwayMetrics, type RenderSkin } from './contracts';

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

export function computeHighwayMetrics(
	numLanes: number,
	width: number,
	height: number,
	skin: RenderSkin = DEFAULT_SKIN
): HighwayMetrics {
	const safeLanes = Math.max(1, numLanes);
	const isNarrowViewport = width < 640;

	const highwayWidthProportion = isNarrowViewport
		? safeLanes <= 4
			? 0.9
			: 0.95
		: safeLanes <= 4
			? 0.5
			: safeLanes <= 6
				? 0.6
				: 0.75;

	const totalHighwayWidth = width * highwayWidthProportion;
	const laneWidth = totalHighwayWidth / safeLanes;
	const receptorYPosition = height * (1 - skin.receptorAreaHeightRatio);
	const noteWidth = laneWidth * skin.noteWidthRatio;
	const noteHeight = clamp(height * 0.03, 18, 34);

	return {
		x: (width - totalHighwayWidth) / 2,
		y: 0,
		width: totalHighwayWidth,
		height,
		numLanes: safeLanes,
		laneWidth,
		receptorYPosition,
		judgmentLineYPosition: receptorYPosition - height * 0.05,
		noteWidth,
		noteHeight
	};
}
