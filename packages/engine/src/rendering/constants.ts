import { DEFAULT_SKIN } from './contracts';

export const Colors = {
	HIGHWAY_LINE: DEFAULT_SKIN.highwayLineColor,
	LANE_BACKGROUNDS: [...DEFAULT_SKIN.laneBackgrounds],
	HIT_ZONE_CENTER: 0x444444,

	JUDGMENTS: {
		PERFECT: DEFAULT_SKIN.judgments.PERFECT,
		EXCELLENT: DEFAULT_SKIN.judgments.EXCELLENT,
		GOOD: DEFAULT_SKIN.judgments.GOOD,
		MEH: DEFAULT_SKIN.judgments.MEH,
		MISS: DEFAULT_SKIN.judgments.MISS
	},

	JUDGMENT_HIT: 0x00ff00,
	JUDGMENT_MISS: 0xff0000,

	LANE_COLORS: [...DEFAULT_SKIN.laneColors],

	LANE_BACKGROUND_ALPHA: DEFAULT_SKIN.laneBackgroundAlpha
};

export const GameplaySizingConstants = {
	NOTE_WIDTH_RATIO: DEFAULT_SKIN.noteWidthRatio,
	HIT_ZONE_Y_RATIO: 1 - DEFAULT_SKIN.receptorAreaHeightRatio,
	HIGHWAY_LINE_THICKNESS: DEFAULT_SKIN.highwayLineThickness
};
