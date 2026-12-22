import { type Container, Graphics } from 'pixi.js';
import type { EngineNote } from '../types';
import { DEFAULT_SKIN, type HighwayMetrics, type RenderContext, type RenderSkin } from './contracts';
import { GameNote } from './GameNote';

export class HoldNote extends GameNote {
	bodyGraphics: Graphics;
	tailGraphics: Graphics;
	duration: number;

	constructor(noteData: EngineNote, metrics: HighwayMetrics, skin: RenderSkin = DEFAULT_SKIN) {
		super(noteData, metrics, skin);
		if (
			noteData.note_type !== 'hold' ||
			typeof noteData.duration !== 'number' ||
			noteData.duration <= 0
		) {
			this.duration = 0;
		} else {
			this.duration = noteData.duration;
		}

		this.bodyGraphics = new Graphics();
		this.tailGraphics = new Graphics();
		this._buildHoldPartsGraphics();
		this._applyHoldTint(false);
		this.bodyGraphics.visible = false;
		this.tailGraphics.visible = false;
	}

	protected _buildHoldPartsGraphics(): void {
		const noteWidth = this.metrics.noteWidth;
		const noteHeight = this.metrics.noteHeight;
		const bodyWidth = noteWidth * this.skin.holdBodyWidthRatio;

		// Unit 1px height rect scaled via .height in reposition() — zero per-frame geometry rebuilds
		this.bodyGraphics.clear();
		this.bodyGraphics.rect(-bodyWidth / 2, 0, bodyWidth, 1).fill({ color: 0xffffff });

		this.tailGraphics.clear();
		this.tailGraphics
			.rect(-noteWidth / 2, -noteHeight / 2, noteWidth, noteHeight)
			.fill({ color: 0xffffff });
	}

	protected _applyHoldTint(desaturated: boolean): void {
		const laneColor = this.skin.laneColors[this.lane % this.skin.laneColors.length];
		const color = desaturated ? this.skin.desaturatedColor : laneColor;

		this.headGraphics.tint = color;
		this.headGraphics.alpha = desaturated ? this.skin.desaturatedAlpha : 1.0;

		this.tailGraphics.tint = color;
		this.tailGraphics.alpha = desaturated ? this.skin.desaturatedAlpha : 1.0;

		this.bodyGraphics.tint = color;
		this.bodyGraphics.alpha = desaturated ? this.skin.desaturatedAlpha : this.skin.holdBodyAlpha;
	}

	addToStage(stage: Container): void {
		if (!this.bodyGraphics.parent) stage.addChild(this.bodyGraphics);
		if (!this.tailGraphics.parent) stage.addChild(this.tailGraphics);
		super.addToStage(stage);
	}

	removeFromStage(): void {
		super.removeFromStage();
		if (this.bodyGraphics.parent) this.bodyGraphics.parent.removeChild(this.bodyGraphics);
		if (this.tailGraphics.parent) this.tailGraphics.parent.removeChild(this.tailGraphics);
	}

	show(): void {
		super.show();
		this.bodyGraphics.visible = true;
		this.tailGraphics.visible = true;
	}

	hide(): void {
		super.hide();
		this.bodyGraphics.visible = false;
		this.tailGraphics.visible = false;
	}

	reset(newNoteData: EngineNote, metrics: HighwayMetrics, skin: RenderSkin = DEFAULT_SKIN): void {
		const dimensionsChanged =
			this.metrics.noteWidth !== metrics.noteWidth ||
			this.metrics.noteHeight !== metrics.noteHeight;

		super.reset(newNoteData, metrics, skin);
		if (
			newNoteData.note_type !== 'hold' ||
			typeof newNoteData.duration !== 'number' ||
			newNoteData.duration <= 0
		) {
			this.duration = 0;
		} else {
			this.duration = newNoteData.duration;
		}

		if (dimensionsChanged) {
			this._buildHoldPartsGraphics();
		}
		this._applyHoldTint(false);
		this.bodyGraphics.visible = false;
		this.tailGraphics.visible = false;
	}

	reposition(ctx: RenderContext): void {
		if (this.isSatisfied && !ctx.isEditorMode) {
			this.hide();
			return;
		}

		super.reposition(ctx);

		const { metrics, currentTimeMs, projectY, isEditorMode } = ctx;
		const laneCenterX = metrics.x + this.lane * metrics.laneWidth + metrics.laneWidth / 2;
		const noteEndTime = this.originalTime + this.duration;

		let currentHeadY = this.headGraphics.y;
		const currentTailY = projectY(noteEndTime, currentTimeMs, metrics);

		// Visually clamp head to not go past the tail if actively held (gameplay only)
		if (!isEditorMode && this.isActivelyHeld && currentHeadY < currentTailY) {
			currentHeadY = currentTailY;
			this.headGraphics.y = currentHeadY;
		}

		this._applyHoldTint(this.isBroken);

		this.tailGraphics.x = laneCenterX;
		this.tailGraphics.y = currentTailY;

		const topY = Math.min(currentHeadY, currentTailY);
		const bottomY = Math.max(currentHeadY, currentTailY);
		const visualBodyHeight = bottomY - topY;

		this.bodyGraphics.x = laneCenterX;
		this.bodyGraphics.y = topY;
		this.bodyGraphics.height = Math.max(0, visualBodyHeight);
		this.bodyGraphics.visible = this.isVisible && visualBodyHeight > 0 && this.duration > 0;
	}

	onResize(ctx: RenderContext): void {
		this.metrics = ctx.metrics;
		this.skin = ctx.skin;
		this._buildHeadGraphics();
		this._buildHoldPartsGraphics();
		this.reposition(ctx);
	}

	updateMetrics(metrics: HighwayMetrics, skin: RenderSkin): void {
		const dimensionsChanged =
			this.metrics.noteWidth !== metrics.noteWidth ||
			this.metrics.noteHeight !== metrics.noteHeight;
		super.updateMetrics(metrics, skin);
		if (dimensionsChanged) {
			this._buildHoldPartsGraphics();
		}
		this._applyHoldTint(this.isBroken);
	}

	isOffscreen(ctx: RenderContext): boolean {
		if (this.duration <= 0) {
			return super.isOffscreen(ctx);
		}
		const noteEndTime = this.originalTime + this.duration;
		const tailY = ctx.projectY(noteEndTime, ctx.currentTimeMs, ctx.metrics);

		if (ctx.isEditorMode) {
			const headY = ctx.projectY(this.originalTime, ctx.currentTimeMs, ctx.metrics);
			return (
				(headY < -100 && tailY < -100) ||
				(headY > ctx.metrics.height + 100 && tailY > ctx.metrics.height + 100)
			);
		}
		return tailY > ctx.metrics.height;
	}
}
