import type { ChartHitObject } from '@mug/engine';
export { Colors, GameplaySizingConstants } from '@mug/engine';

export interface GameChart {
	id: string;
	songId: string;
	mode?: 'vsrg' | 'guitar';
	difficultyName: string;
	lanes: number;
	noteScrollSpeed: number;
	tuning?: number[] | null;
	hitObjects: ChartHitObject[];
}
