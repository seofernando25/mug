import { type Container, Text, TextStyle } from 'pixi.js';
import { DEFAULT_SKIN, type HighwayMetrics, type RenderSkin } from './contracts';

const ANIMATION_DURATION_MS = 500;

export class JudgmentPool {
	private parentContainer: Container;
	private skin: RenderSkin;
	private pooledByType = new Map<string, Text>();
	private activeText: Text | null = null;
	private activeBaseY = 0;
	private elapsedMs = 0;

	constructor(parentContainer: Container, skin: RenderSkin = DEFAULT_SKIN) {
		this.parentContainer = parentContainer;
		this.skin = skin;
		this.prepopulate();
	}

	private prepopulate(): void {
		for (const key of Object.keys(this.skin.judgments)) {
			this.getOrCreateText(key);
		}
	}

	private getOrCreateText(upperText: string): Text {
		const existing = this.pooledByType.get(upperText);
		if (existing) return existing;

		const glowColor = this.skin.judgments[upperText] ?? this.skin.defaultJudgmentColor;
		const style = new TextStyle({
			fontFamily: ['Inter', 'Helvetica', 'Arial', 'sans-serif'],
			fontSize: 64,
			fontWeight: '900',
			fontStyle: 'italic',
			fill: '#ffffff',
			align: 'center',
			letterSpacing: -3,
			dropShadow: {
				color: glowColor,
				blur: 15,
				alpha: 0.8,
				angle: 0,
				distance: 0
			}
		});

		const textObj = new Text({ text: upperText, style });
		textObj.anchor.set(0.5, 0.5);
		textObj.visible = false;
		this.parentContainer.addChild(textObj);
		this.pooledByType.set(upperText, textObj);
		return textObj;
	}

	show(judgment: string, centerX: number, yPosition: number, metrics: HighwayMetrics): void {
		const upperText = judgment.toUpperCase();

		if (this.activeText) {
			this.activeText.visible = false;
		}

		const textObj = this.getOrCreateText(upperText);
		const fontSize = Math.round(Math.max(28, Math.min(64, metrics.width * 0.1)));
		if (textObj.style.fontSize !== fontSize) {
			textObj.style.fontSize = fontSize;
		}

		textObj.x = centerX;
		textObj.y = yPosition;
		textObj.alpha = 1;
		textObj.scale.set(0.8);
		textObj.visible = true;

		this.activeText = textObj;
		this.activeBaseY = yPosition;
		this.elapsedMs = 0;
	}

	update(deltaMs: number): void {
		if (!this.activeText || !this.activeText.visible) return;

		this.elapsedMs += deltaMs;
		const progress = Math.min(1, this.elapsedMs / ANIMATION_DURATION_MS);

		if (progress < 0.1) {
			const popProgress = progress / 0.1;
			this.activeText.scale.set(0.8 + 0.3 * popProgress);
		} else if (progress < 0.2) {
			const settleProgress = (progress - 0.1) / 0.1;
			this.activeText.scale.set(1.1 - 0.1 * settleProgress);
		} else {
			this.activeText.scale.set(1);
		}

		if (progress > 0.4) {
			const fadeProgress = (progress - 0.4) / 0.6;
			this.activeText.alpha = 1 - fadeProgress;
			this.activeText.y = this.activeBaseY - fadeProgress * 30;
		}

		if (progress >= 1 || this.activeText.alpha <= 0.01) {
			this.activeText.visible = false;
			this.activeText = null;
		}
	}

	destroy(): void {
		for (const textObj of this.pooledByType.values()) {
			textObj.parent?.removeChild(textObj);
			textObj.destroy({ children: true });
		}
		this.pooledByType.clear();
		this.activeText = null;
	}
}
