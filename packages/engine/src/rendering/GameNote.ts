import { type Container, Graphics } from 'pixi.js';
import type { EngineNote } from '../types';
import { DEFAULT_SKIN, type HighwayMetrics, type RenderContext, type RenderSkin } from './contracts';

export class GameNote {
	id: string | number;
	headGraphics: Graphics;
	lane: number;
	originalTime: number;
	effectiveScrollTime: number;
	note_type: 'tap' | 'hold';
	isVisible: boolean = false;
	isJudged: boolean = false;
	isActivelyHeld: boolean = false;
	isBroken: boolean = false;
	isSatisfied: boolean = false;
	private prevIsActivelyHeld: boolean = false;

	protected noteData: EngineNote;
	protected metrics: HighwayMetrics;
	protected skin: RenderSkin;

	constructor(noteData: EngineNote, metrics: HighwayMetrics, skin: RenderSkin = DEFAULT_SKIN) {
		this.id = noteData.id;
		this.noteData = noteData;
		this.lane = noteData.lane;
		this.originalTime = noteData.time;
		this.effectiveScrollTime = noteData.time;
		this.note_type = noteData.note_type;
		this.metrics = metrics;
		this.skin = skin;

		this.headGraphics = new Graphics();
		this._buildHeadGraphics();
		this._applyHeadTint();
		this.headGraphics.visible = false;
		this.isVisible = false;
		this.prevIsActivelyHeld = false;
	}

	protected _buildHeadGraphics(): void {
		const w = this.metrics.noteWidth;
		const h = this.metrics.noteHeight;
		this.headGraphics.clear();
		this.headGraphics.rect(-w / 2, -h / 2, w, h).fill({ color: 0xffffff });
	}

	protected _applyHeadTint(): void {
		const laneColor = this.skin.laneColors[this.lane % this.skin.laneColors.length];
		this.headGraphics.tint = laneColor;
		this.headGraphics.alpha = 1;
	}

	addToStage(stage: Container): void {
		if (!this.headGraphics.parent) {
			stage.addChild(this.headGraphics);
		}
	}

	removeFromStage(): void {
		if (this.headGraphics.parent) {
			this.headGraphics.parent.removeChild(this.headGraphics);
		}
	}

	show(): void {
		this.headGraphics.visible = true;
		this.isVisible = true;
	}

	hide(): void {
		this.headGraphics.visible = false;
		this.isVisible = false;
	}

	reset(newNoteData: EngineNote, metrics: HighwayMetrics, skin: RenderSkin = DEFAULT_SKIN): void {
		const dimensionsChanged =
			this.metrics.noteWidth !== metrics.noteWidth ||
			this.metrics.noteHeight !== metrics.noteHeight;

		this.noteData = newNoteData;
		this.id = newNoteData.id;
		this.lane = newNoteData.lane;
		this.originalTime = newNoteData.time;
		this.effectiveScrollTime = newNoteData.time;
		this.note_type = newNoteData.note_type;
		this.metrics = metrics;
		this.skin = skin;

		this.isJudged = false;
		this.isActivelyHeld = false;
		this.isBroken = false;
		this.isSatisfied = false;
		this.prevIsActivelyHeld = false;

		if (dimensionsChanged) {
			this._buildHeadGraphics();
		}
		this._applyHeadTint();
		this.hide();
	}

	reposition(ctx: RenderContext): void {
		const { metrics, currentTimeMs, projectY, isEditorMode } = ctx;
		const laneCenterX = metrics.x + this.lane * metrics.laneWidth + metrics.laneWidth / 2;
		let idealHeadY: number;

		if (isEditorMode) {
			idealHeadY = projectY(this.originalTime, currentTimeMs, metrics);
		} else if (this.note_type === 'hold') {
			if (this.isActivelyHeld) {
				idealHeadY = metrics.receptorYPosition;
			} else if (this.prevIsActivelyHeld) {
				this.effectiveScrollTime = currentTimeMs;
				idealHeadY = metrics.receptorYPosition;
			} else {
				idealHeadY = projectY(this.effectiveScrollTime, currentTimeMs, metrics);
			}
		} else {
			idealHeadY = projectY(this.effectiveScrollTime, currentTimeMs, metrics);
		}

		this.headGraphics.x = laneCenterX;
		this.headGraphics.y = idealHeadY;
		this.prevIsActivelyHeld = this.isActivelyHeld;
	}

	onResize(ctx: RenderContext): void {
		this.metrics = ctx.metrics;
		this.skin = ctx.skin;
		this._buildHeadGraphics();
		this._applyHeadTint();
		this.reposition(ctx);
	}

	updateMetrics(metrics: HighwayMetrics, skin: RenderSkin): void {
		const dimensionsChanged =
			this.metrics.noteWidth !== metrics.noteWidth ||
			this.metrics.noteHeight !== metrics.noteHeight;
		this.metrics = metrics;
		this.skin = skin;
		if (dimensionsChanged) {
			this._buildHeadGraphics();
		}
		this._applyHeadTint();
	}

	isOffscreen(ctx: RenderContext): boolean {
		const time = ctx.isEditorMode ? this.originalTime : this.effectiveScrollTime;
		const headY = ctx.projectY(time, ctx.currentTimeMs, ctx.metrics);

		if (ctx.isEditorMode) {
			return headY < -100 || headY > ctx.metrics.height + 100;
		}
		return headY > ctx.metrics.height;
	}

	getNoteData(): EngineNote {
		return this.noteData;
	}
}
