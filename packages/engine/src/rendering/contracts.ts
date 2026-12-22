import type { GameState } from '../types';

export interface HighwayMetrics {
	x: number;
	y: number;
	width: number;
	height: number;
	numLanes: number;
	laneWidth: number;
	receptorYPosition: number;
	judgmentLineYPosition: number;
	noteWidth: number;
	noteHeight: number;
}

export type TimeProjection = (
	timeMs: number,
	currentTimeMs: number,
	metrics: HighwayMetrics
) => number;

export function createGameplayProjection(scrollSpeed: number): TimeProjection {
	return (timeMs: number, currentTimeMs: number, metrics: HighwayMetrics): number => {
		const pixelsPerSecondBase = metrics.height * 0.6;
		const timeDifferenceSeconds = (timeMs - currentTimeMs) / 1000;
		const effectiveScrollSpeed = pixelsPerSecondBase * scrollSpeed;
		return metrics.receptorYPosition - timeDifferenceSeconds * effectiveScrollSpeed;
	};
}

export function createEditorProjection(pixelsPerSecond: number): TimeProjection {
	return (timeMs: number, currentTimeMs: number, metrics: HighwayMetrics): number => {
		const centerScreenY = metrics.height / 2;
		const timeDifferenceMs = timeMs - currentTimeMs;
		const pixelDifference = timeDifferenceMs * (pixelsPerSecond / 1000);
		return centerScreenY + pixelDifference;
	};
}

export interface RenderSkin {
	highwayLineColor: number;
	highwayLineThickness: number;
	laneBackgrounds: readonly number[];
	laneBackgroundAlpha: number;
	laneColors: readonly number[];
	noteWidthRatio: number;
	holdBodyWidthRatio: number;
	receptorAreaHeightRatio: number;
	desaturatedColor: number;
	desaturatedAlpha: number;
	holdBodyAlpha: number;
	judgments: Readonly<Record<string, number>>;
	defaultJudgmentColor: number;
}

export const DEFAULT_SKIN: RenderSkin = {
	highwayLineColor: 0x808080,
	highwayLineThickness: 0.6,
	laneBackgrounds: [0x9f7b19, 0x9d4401, 0x851638, 0x7f2593],
	laneBackgroundAlpha: 0.8,
	laneColors: [0xffd22b, 0xfe7601, 0xe52661, 0xd940f9],
	noteWidthRatio: 0.9,
	holdBodyWidthRatio: 0.8,
	receptorAreaHeightRatio: 0.15,
	desaturatedColor: 0x666666,
	desaturatedAlpha: 0.4,
	holdBodyAlpha: 0.8,
	judgments: {
		PERFECT: 0xffd700,
		EXCELLENT: 0xa855f7,
		GOOD: 0x22d3ee,
		MEH: 0xeab308,
		MISS: 0xec4899
	},
	defaultJudgmentColor: 0xffd700
};

export interface RenderContext {
	currentTimeMs: number;
	deltaMs: number;
	metrics: HighwayMetrics;
	projectY: TimeProjection;
	isEditorMode: boolean;
	skin: RenderSkin;
}

export interface IRenderer {
	init(): Promise<void>;
	render(state: GameState, timeMs: number): void;
	resize(width: number, height: number, songTimeMs?: number): void;
	getMetrics(): HighwayMetrics;
	onMetricsChange?(cb: (metrics: HighwayMetrics) => void): () => void;
	flashLane(lane: number): void;
	setLanePressed(lane: number, pressed: boolean): void;
	showJudgment(lane: number, judgment: string): void;
	setTimeProjection(projection: TimeProjection, isEditorMode?: boolean): void;
	destroy(): void;
}
