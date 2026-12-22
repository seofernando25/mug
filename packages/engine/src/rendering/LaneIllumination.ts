import { BlurFilter, Color, FillGradient, Graphics } from 'pixi.js';

export class LaneIllumination extends Graphics {
	private gradient: FillGradient;
	private illuminationColor: number;

	constructor(laneWidth: number, highwayHeight: number, illuminationColor: number = 0xffffff) {
		super();
		this.illuminationColor = illuminationColor;
		this.gradient = LaneIllumination.createGradient(illuminationColor);
		this.draw(laneWidth, highwayHeight);
		this.alpha = 0;

		const blurFilter = new BlurFilter();
		blurFilter.blur = 8;
		this.filters = [blurFilter];
	}

	private static createGradient(color: number): FillGradient {
		return new FillGradient({
			type: 'linear',
			start: { x: 0, y: 1 },
			end: { x: 0, y: 0 },
			colorStops: [
				{ offset: 0, color: new Color(color).setAlpha(0.7) },
				{ offset: 0.8, color: new Color(color).setAlpha(0.2) },
				{ offset: 1, color: new Color(color).setAlpha(0) }
			],
			textureSpace: 'local'
		});
	}

	private draw(laneWidth: number, highwayHeight: number): void {
		const w = Math.max(1, laneWidth);
		const h = Math.max(1, highwayHeight);
		this.clear();
		this.rect(0, 0, w, h).fill(this.gradient);
	}

	public resize(laneWidth: number, highwayHeight: number): void {
		this.draw(laneWidth, highwayHeight);
	}

	public show(): void {
		this.alpha = 1;
	}

	public hide(): void {
		this.alpha = 0;
	}

	public updatePosition(x: number, y: number): void {
		this.position.set(x, y);
	}

	public updateIlluminationColor(newColor: number, laneWidth: number, highwayHeight: number): void {
		this.illuminationColor = newColor;
		this.gradient.destroy();
		this.gradient = LaneIllumination.createGradient(this.illuminationColor);
		this.draw(laneWidth, highwayHeight);
	}

	public override destroy(options?: Parameters<Graphics['destroy']>[0]): void {
		this.gradient.destroy();
		super.destroy(options);
	}
}
