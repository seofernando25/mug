import { Container, Graphics } from 'pixi.js';
import { DEFAULT_SKIN, type HighwayMetrics, type RenderSkin } from './contracts';

const FLASH_DURATION_MS = 100;

interface ReceptorSlot {
	graphics: Graphics;
	laneColor: number;
	isPressed: boolean;
	flashRemainingMs: number;
}

export interface ReceptorLayer {
	container: Container;
	updateMetrics: (metrics: HighwayMetrics, skin?: RenderSkin) => void;
	flash: (lane: number) => void;
	setPressed: (lane: number, pressed: boolean) => void;
	update: (deltaMs: number) => void;
	destroy: () => void;
}

export function createReceptors(
	parentContainer: Container,
	initialMetrics: HighwayMetrics,
	initialSkin: RenderSkin = DEFAULT_SKIN
): ReceptorLayer {
	const receptorContainer = new Container();
	parentContainer.addChild(receptorContainer);

	let metrics = initialMetrics;
	let skin = initialSkin;
	const slots: ReceptorSlot[] = [];

	function drawSlot(slot: ReceptorSlot): void {
		const width = metrics.noteWidth;
		const height = metrics.noteHeight;
		const g = slot.graphics;

		g.clear();
		if (slot.flashRemainingMs > 0) {
			g.rect(-width / 2, -height / 2, width, height)
				.stroke({ width: 4, color: slot.laneColor, alpha: 1 })
				.fill({ color: slot.laneColor, alpha: 0.6 });
		} else if (slot.isPressed) {
			g.rect(-width / 2, -height / 2, width * 0.95, height * 0.95)
				.stroke({ width: 4, color: slot.laneColor, alpha: 1 })
				.fill({ color: slot.laneColor, alpha: 0.4 });
		} else {
			g.rect(-width / 2, -height / 2, width, height)
				.stroke({ width: 4, color: slot.laneColor, alpha: 0.5 })
				.fill({ color: 0x000000, alpha: 0.3 });
		}
	}

	function layoutSlots(): void {
		for (let i = 0; i < slots.length; i++) {
			const slot = slots[i];
			slot.laneColor = skin.laneColors[i % skin.laneColors.length];
			slot.graphics.x = metrics.x + i * metrics.laneWidth + metrics.laneWidth / 2;
			slot.graphics.y = metrics.receptorYPosition;
			drawSlot(slot);
		}
	}

	for (let i = 0; i < metrics.numLanes; i++) {
		const graphics = new Graphics();
		graphics.zIndex = 1;
		receptorContainer.addChild(graphics);
		slots.push({
			graphics,
			laneColor: skin.laneColors[i % skin.laneColors.length],
			isPressed: false,
			flashRemainingMs: 0
		});
	}

	layoutSlots();

	return {
		container: receptorContainer,
		updateMetrics: (nextMetrics: HighwayMetrics, nextSkin?: RenderSkin) => {
			metrics = nextMetrics;
			if (nextSkin) skin = nextSkin;
			layoutSlots();
		},
		flash: (lane: number) => {
			const slot = slots[lane];
			if (!slot || slot.graphics.destroyed) return;
			slot.flashRemainingMs = FLASH_DURATION_MS;
			drawSlot(slot);
		},
		setPressed: (lane: number, pressed: boolean) => {
			const slot = slots[lane];
			if (!slot || slot.graphics.destroyed) return;
			if (slot.isPressed === pressed) return;
			slot.isPressed = pressed;
			drawSlot(slot);
		},
		update: (deltaMs: number) => {
			if (deltaMs <= 0) return;
			for (let i = 0; i < slots.length; i++) {
				const slot = slots[i];
				if (slot.flashRemainingMs > 0) {
					slot.flashRemainingMs = Math.max(0, slot.flashRemainingMs - deltaMs);
					if (slot.flashRemainingMs === 0 && !slot.graphics.destroyed) {
						drawSlot(slot);
					}
				}
			}
		},
		destroy: () => {
			parentContainer.removeChild(receptorContainer);
			receptorContainer.destroy({ children: true });
		}
	};
}
