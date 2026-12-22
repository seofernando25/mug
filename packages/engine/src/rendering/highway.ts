import { Container, Graphics } from 'pixi.js';
import { DEFAULT_SKIN, type HighwayMetrics, type RenderSkin } from './contracts';
import { LaneIllumination } from './LaneIllumination';

export interface HighwayLayer {
	container: Container;
	mainRects: Graphics;
	lines: Graphics;
	laneIlluminations: LaneIllumination[];
	redraw: (metrics: HighwayMetrics, skin?: RenderSkin) => void;
	triggerLaneIllumination: (laneIndex: number, show: boolean) => void;
	destroy: () => void;
}

export function createHighway(
	parentContainer: Container,
	initialMetrics: HighwayMetrics,
	initialSkin: RenderSkin = DEFAULT_SKIN
): HighwayLayer {
	const highwayContainer = new Container();
	parentContainer.addChild(highwayContainer);

	const mainRectsGraphics = new Graphics();
	highwayContainer.addChild(mainRectsGraphics);

	const laneIlluminations: LaneIllumination[] = [];
	for (let i = 0; i < initialMetrics.numLanes; i++) {
		const illumination = new LaneIllumination(
			initialMetrics.laneWidth,
			initialMetrics.height,
			initialSkin.laneColors[i % initialSkin.laneColors.length]
		);
		illumination.updatePosition(i * initialMetrics.laneWidth, 0);
		highwayContainer.addChildAt(illumination, 0);
		laneIlluminations.push(illumination);
	}

	const lineGraphics = new Graphics();
	highwayContainer.addChild(lineGraphics);

	let currentSkin = initialSkin;

	function draw(metrics: HighwayMetrics, skin: RenderSkin): void {
		highwayContainer.x = metrics.x;
		highwayContainer.y = metrics.y;

		mainRectsGraphics.clear();
		for (let i = 0; i < metrics.numLanes; i++) {
			mainRectsGraphics.rect(i * metrics.laneWidth, 0, metrics.laneWidth, metrics.height).fill({
				color: skin.laneBackgrounds[i % skin.laneBackgrounds.length],
				alpha: skin.laneBackgroundAlpha
			});
		}

		lineGraphics.clear();
		for (let i = 0; i < metrics.numLanes + 1; i++) {
			const xPos = i * metrics.laneWidth;
			lineGraphics
				.rect(
					xPos - skin.highwayLineThickness / 2,
					0,
					skin.highwayLineThickness,
					metrics.height
				)
				.fill({ color: skin.highwayLineColor });
		}

		for (let i = 0; i < laneIlluminations.length; i++) {
			const illumination = laneIlluminations[i];
			illumination.resize(metrics.laneWidth, metrics.height);
			illumination.updatePosition(i * metrics.laneWidth, 0);
		}
	}

	draw(initialMetrics, currentSkin);

	function triggerLaneIllumination(laneIndex: number, show: boolean): void {
		if (laneIndex >= 0 && laneIndex < laneIlluminations.length) {
			const illumination = laneIlluminations[laneIndex];
			if (show) {
				illumination.show();
			} else {
				illumination.hide();
			}
		}
	}

	return {
		container: highwayContainer,
		mainRects: mainRectsGraphics,
		lines: lineGraphics,
		laneIlluminations,
		redraw: (metrics: HighwayMetrics, skin?: RenderSkin) => {
			if (skin) currentSkin = skin;
			draw(metrics, currentSkin);
		},
		triggerLaneIllumination,
		destroy: () => {
			parentContainer.removeChild(highwayContainer);
			highwayContainer.destroy({ children: true, texture: true });
		}
	};
}
