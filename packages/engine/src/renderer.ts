import { Application, Container } from 'pixi.js';
import {
	createEditorProjection,
	createGameplayProjection,
	DEFAULT_SKIN,
	type HighwayMetrics,
	type IRenderer,
	type RenderContext,
	type RenderSkin,
	type TimeProjection
} from './rendering/contracts';
import { createHighway, type HighwayLayer } from './rendering/highway';
import { JudgmentPool } from './rendering/JudgmentPool';
import { computeHighwayMetrics } from './rendering/metrics';
import { NotePool } from './rendering/NotePool';
import { createReceptors, type ReceptorLayer } from './rendering/receptor';
import { Timing, updateNotes } from './rendering/updateNotes';
import { collectVisibleNotes } from './rendering/visibility';
import type { GameState } from './types';

export interface PixiRendererOptions {
	container: HTMLElement;
	lanes: number;
	scrollSpeed?: number;
	skin?: RenderSkin;
}

export class GameRenderer implements IRenderer {
	private app: Application;
	private mainContainer: Container;
	private notePool: NotePool | null = null;
	private highway: HighwayLayer | null = null;
	private receptors: ReceptorLayer | null = null;
	private judgmentPool: JudgmentPool | null = null;

	private metrics: HighwayMetrics;
	private skin: RenderSkin;
	private scrollSpeed: number;
	private lanes: number;
	private projectY: TimeProjection;
	private isEditorMode = false;
	private editorPixelsPerSecond = 100;

	private initialized = false;
	private opts: PixiRendererOptions;
	private lastRenderTimeMs: number | null = null;
	private metricsListeners = new Set<(metrics: HighwayMetrics) => void>();

	constructor(opts: PixiRendererOptions) {
		this.opts = opts;
		this.scrollSpeed = opts.scrollSpeed ?? 1.0;
		this.lanes = opts.lanes;
		this.skin = opts.skin ?? DEFAULT_SKIN;
		this.projectY = createGameplayProjection(this.scrollSpeed);
		this.metrics = computeHighwayMetrics(
			this.lanes,
			opts.container.clientWidth || 800,
			opts.container.clientHeight || 600,
			this.skin
		);
		this.app = new Application();
		this.mainContainer = new Container();
	}

	async init(): Promise<void> {
		const { container } = this.opts;

		await this.app.init({
			resizeTo: container,
			width: container.clientWidth,
			height: container.clientHeight,
			antialias: true,
			resolution: globalThis.devicePixelRatio || 1,
			autoDensity: true,
			backgroundColor: 0x000000,
			backgroundAlpha: 0.0
		});

		container.appendChild(this.app.canvas);

		this.metrics = computeHighwayMetrics(
			this.lanes,
			this.app.screen.width,
			this.app.screen.height,
			this.skin
		);

		this.notePool = new NotePool(this.mainContainer, this.metrics, this.skin);
		this.app.stage.addChild(this.mainContainer);
		this.highway = createHighway(this.mainContainer, this.metrics, this.skin);
		this.receptors = createReceptors(this.mainContainer, this.metrics, this.skin);
		this.judgmentPool = new JudgmentPool(this.mainContainer, this.skin);

		this.initialized = true;
		this.notifyMetricsListeners();
	}

	getMetrics(): HighwayMetrics {
		return this.metrics;
	}

	onMetricsChange(cb: (metrics: HighwayMetrics) => void): () => void {
		this.metricsListeners.add(cb);
		return () => {
			this.metricsListeners.delete(cb);
		};
	}

	private notifyMetricsListeners(): void {
		for (const cb of this.metricsListeners) {
			cb(this.metrics);
		}
	}

	setTimeProjection(projection: TimeProjection, isEditorMode: boolean = false): void {
		this.projectY = projection;
		this.isEditorMode = isEditorMode;
	}

	setEditorMode(enabled: boolean): void {
		this.isEditorMode = enabled;
		if (enabled) {
			this.projectY = createEditorProjection(this.editorPixelsPerSecond);
		} else {
			this.projectY = createGameplayProjection(this.scrollSpeed);
		}
	}

	setEditorViewport(_centerTimeMs: number, pixelsPerSecond: number): void {
		this.editorPixelsPerSecond = pixelsPerSecond;
		if (this.isEditorMode) {
			this.projectY = createEditorProjection(pixelsPerSecond);
		}
	}

	private createContext(timeMs: number, deltaMs: number): RenderContext {
		return {
			currentTimeMs: timeMs,
			deltaMs,
			metrics: this.metrics,
			projectY: this.projectY,
			isEditorMode: this.isEditorMode,
			skin: this.skin
		};
	}

	render(state: GameState, timeMs: number): void {
		if (!this.initialized || !this.notePool) return;

		const deltaMs =
			this.lastRenderTimeMs === null ? 0 : Math.max(0, timeMs - this.lastRenderTimeMs);
		this.lastRenderTimeMs = timeMs;

		this.receptors?.update(deltaMs);
		this.judgmentPool?.update(deltaMs);

		let minVisibleTime: number;
		let maxVisibleTime: number;

		if (this.isEditorMode) {
			const pps = Math.max(1, this.editorPixelsPerSecond);
			const halfWindowMs = ((this.metrics.height / 2 + 200) * 1000) / pps;
			minVisibleTime = timeMs - halfWindowMs;
			maxVisibleTime = timeMs + halfWindowMs;
		} else {
			minVisibleTime = timeMs - Timing.NOTE_RENDER_GRACE_PERIOD_MS;
			maxVisibleTime = timeMs + Timing.LOOKAHEAD_SECONDS * 1000;
		}

		const visibleNotes = collectVisibleNotes(state.notes, minVisibleTime, maxVisibleTime);
		const ctx = this.createContext(timeMs, deltaMs);
		updateNotes(ctx, this.notePool, visibleNotes);
	}

	flashLane(lane: number): void {
		this.receptors?.flash(lane);
	}

	setLanePressed(lane: number, pressed: boolean): void {
		this.receptors?.setPressed(lane, pressed);
		this.highway?.triggerLaneIllumination(lane, pressed);
	}

	showJudgment(_lane: number, judgment: string): void {
		if (!this.judgmentPool) return;
		const centerX = this.metrics.x + this.metrics.width / 2;
		const yPos = this.metrics.receptorYPosition - this.metrics.height * 0.1;
		this.judgmentPool.show(judgment, centerX, yPos, this.metrics);
	}

	resize(width: number, height: number, songTimeMs: number = 0): void {
		if (!this.initialized) return;

		this.metrics = computeHighwayMetrics(this.lanes, width, height, this.skin);
		this.notifyMetricsListeners();

		if (this.notePool) {
			const ctx = this.createContext(songTimeMs, 0);
			this.notePool.resize(ctx);
		}

		this.highway?.redraw(this.metrics, this.skin);
		this.receptors?.updateMetrics(this.metrics, this.skin);
		this.app.renderer.resize(width, height);
	}

	handleResize(songTimeMs?: number): void {
		const container = this.opts.container;
		this.resize(container.clientWidth, container.clientHeight, songTimeMs);
	}

	destroy(): void {
		this.notePool?.destroy();
		this.judgmentPool?.destroy();
		this.highway?.destroy();
		this.receptors?.destroy();
		this.metricsListeners.clear();
		this.app.canvas?.parentElement?.removeChild(this.app.canvas);
		this.app.destroy({ removeView: true }, { children: true, texture: true });
	}
}
