import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

/**
 * Renders the Rocksmith-inspired 3D back-side Strat headstock:
 * - Authentic 6-in-line contoured headstock in satin dark wood that dissolves smoothly into the neck
 * - 6 detailed die-cast tuning machines (housing, screw lug, gear cap, tapered stem, ergonomic kidney button)
 *   whose buttons turn with pitch error and glow in the active string's color
 * - Angled crisp note labels (e B G D A E) aligned to the headstock slope
 * - 6 horizontal colored strings that all fade smoothly at the exact same X position,
 *   with realistic gauge thickness and live pluck vibration shimmer
 *
 * Strings are indexed low to high (0 = low E, 5 = high e), matching GUITAR_TUNINGS.
 */

export interface TunerSceneLayout {
	/** Letter drawn above each machine head, low to high. */
	labels: readonly string[];
	/** Hex color per string, low to high. */
	stringColors: readonly number[];
	handedness: 'right' | 'left';
}

export interface TunerSceneState {
	activeIndex: number;
	/** Signed cents of the active string. Positive is sharp. Drives the button turn. */
	cents: number;
	locked: readonly boolean[];
	inTune: boolean;
	listening: boolean;
	/** Normalized input signal strength (0..1) for string vibration shimmer. */
	signalLevel?: number;
}

const CAMERA_X = 1.65;
const CAMERA_Y = -0.15;
const CAMERA_Z = 24.5;

const HEADSTOCK_X_MIN = -6.8;
const HEADSTOCK_X_MAX = 4.6;
const HEADSTOCK_FADE_START_X = 1.25;
const HEADSTOCK_FADE_END_X = 4.2;

const BODY_DEPTH = 0.44;
const FACE_Z = BODY_DEPTH + 0.09; // front face after bevel

// All 6 horizontal strings fade in/out at the EXACT same X span
const STRING_START_X = 1.3;
const STRING_FADE_END_X = 3.5;
const STRING_END_X = 28.0;
const STRING_Z = FACE_Z + 0.04;

// Vertical positions for the 6 horizontal strings (index 0 = Low E top, 5 = High e bottom)
const STRING_Y_TOP = 0.94;
const STRING_Y_STEP = 0.36;
const STRING_Y = (i: number) => STRING_Y_TOP - i * STRING_Y_STEP;

// Realistic relative gauges from Low E (0) to High e (5)
const STRING_GAUGES = [0.054, 0.046, 0.039, 0.033, 0.028, 0.024] as const;

// 6-in-line tuning machine slope along the upper edge of the headstock
const PEG_ANGLE_RAD = 0.325; // ~18.6 degrees upward left-to-right
const PEG_START_X = -4.85; // High e (index 5) on right-handed
const PEG_START_Y = -0.78;
const PEG_STEP_X = 1.12;
const PEG_STEP_Y = Math.tan(PEG_ANGLE_RAD) * PEG_STEP_X;

const TURN_RAD_PER_CENT = 0.032;

/** Back-view 6-in-line Fender/Strat-inspired headstock silhouette. */
function headstockShape(): THREE.Shape {
	const s = new THREE.Shape();
	// Start at top neck heel (right)
	s.moveTo(4.5, 1.06);
	// Sweep up into the upper treble shoulder above the E tuner
	s.bezierCurveTo(3.1, 1.06, 2.35, 1.32, 1.62, 1.92);
	// Rounded upper crest
	s.bezierCurveTo(1.3, 2.18, 0.88, 2.18, 0.35, 1.98);
	// Long angled upper edge sloping down-left past all 6 tuners
	s.bezierCurveTo(-1.35, 1.36, -3.55, 0.56, -5.45, -0.14);
	// Rounded nose / tip of headstock
	s.bezierCurveTo(-6.32, -0.46, -6.72, -1.16, -6.42, -1.86);
	s.bezierCurveTo(-6.12, -2.52, -5.25, -2.58, -4.35, -2.18);
	// Iconic concave lower tuck
	s.bezierCurveTo(-3.55, -1.82, -2.85, -1.84, -1.85, -2.18);
	// Classic lower rounded belly swell
	s.bezierCurveTo(-0.85, -2.52, 0.15, -2.56, 1.15, -1.88);
	// Sweep smoothly up into the lower neck heel (right)
	s.bezierCurveTo(2.05, -1.26, 3.05, -1.04, 4.5, -1.02);
	s.closePath();
	return s;
}

/** Ergonomic kidney-bean tuning key button silhouette. */
function tunerButtonShape(): THREE.Shape {
	const s = new THREE.Shape();
	s.moveTo(-0.42, -0.05);
	s.bezierCurveTo(-0.46, 0.24, -0.22, 0.34, 0.0, 0.32);
	s.bezierCurveTo(0.22, 0.34, 0.46, 0.24, 0.42, -0.05);
	s.bezierCurveTo(0.39, -0.26, 0.18, -0.32, 0.0, -0.28);
	s.bezierCurveTo(-0.18, -0.32, -0.39, -0.26, -0.42, -0.05);
	s.closePath();
	return s;
}

/** Rounded square die-cast machine head housing shape. */
function housingShape(w: number, h: number, r: number): THREE.Shape {
	const x = -w / 2;
	const y = -h / 2;
	const s = new THREE.Shape();
	s.moveTo(x + r, y);
	s.lineTo(x + w - r, y);
	s.quadraticCurveTo(x + w, y, x + w, y + r);
	s.lineTo(x + w, y + h - r);
	s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
	s.lineTo(x + r, y + h);
	s.quadraticCurveTo(x, y + h, x, y + h - r);
	s.lineTo(x, y + r);
	s.quadraticCurveTo(x, y, x + r, y);
	s.closePath();
	return s;
}

/** Procedural satin walnut/charcoal wood diffuse texture with subtle grain & stamp. */
function makeWoodTexture(): THREE.CanvasTexture {
	const c = document.createElement('canvas');
	c.width = 1024;
	c.height = 512;
	const ctx = c.getContext('2d')!;

	// Warm satin charcoal-taupe wood base matching the Rocksmith headstock
	const baseGrad = ctx.createLinearGradient(0, 0, 0, c.height);
	baseGrad.addColorStop(0, '#5a4e42');
	baseGrad.addColorStop(0.45, '#4c4238');
	baseGrad.addColorStop(1, '#393129');
	ctx.fillStyle = baseGrad;
	ctx.fillRect(0, 0, c.width, c.height);

	// Subtle horizontal wood grain streaks
	for (let i = 0; i < 160; i++) {
		const y = (i / 160) * c.height + (Math.sin(i * 1.7) * 3);
		const alpha = 0.025 + (i % 5) * 0.01;
		ctx.strokeStyle = i % 2 === 0 ? `rgba(22, 16, 12, ${alpha})` : `rgba(115, 98, 82, ${alpha * 0.8})`;
		ctx.lineWidth = 1 + (i % 3);
		ctx.beginPath();
		ctx.moveTo(0, y);
		ctx.bezierCurveTo(
			c.width * 0.33,
			y + Math.sin(i * 0.4) * 6,
			c.width * 0.66,
			y - Math.cos(i * 0.35) * 5,
			c.width,
			y + Math.sin(i * 0.8) * 3
		);
		ctx.stroke();
	}

	// Subtle serial stamp on the lower belly
	ctx.save();
	ctx.font = '600 16px "Barlow Condensed", "Inter", sans-serif';
	ctx.fillStyle = 'rgba(20, 16, 12, 0.28)';
	ctx.fillText('MUG-440 · CUSTOM', 520, 412);
	ctx.restore();

	const tex = new THREE.CanvasTexture(c);
	tex.colorSpace = THREE.SRGBColorSpace;
	tex.wrapS = THREE.ClampToEdgeWrapping;
	tex.wrapT = THREE.ClampToEdgeWrapping;
	const spanX = HEADSTOCK_X_MAX - HEADSTOCK_X_MIN;
	const spanY = 5.2;
	tex.repeat.set(1 / spanX, 1 / spanY);
	tex.offset.set(-HEADSTOCK_X_MIN / spanX, 2.7 / spanY);
	return tex;
}

/** Alpha gradient across world X: opaque on the headstock tip, smoothly dissolving into the neck. */
function makeHeadstockFadeTexture(): THREE.CanvasTexture {
	const c = document.createElement('canvas');
	c.width = 512;
	c.height = 4;
	const ctx = c.getContext('2d')!;
	const span = HEADSTOCK_X_MAX - HEADSTOCK_X_MIN;
	const u = (x: number) => Math.max(0, Math.min(1, (x - HEADSTOCK_X_MIN) / span));

	const grad = ctx.createLinearGradient(0, 0, c.width, 0);
	grad.addColorStop(0, '#ffffff');
	grad.addColorStop(u(HEADSTOCK_FADE_START_X), '#ffffff');
	grad.addColorStop(u((HEADSTOCK_FADE_START_X + HEADSTOCK_FADE_END_X) * 0.55), '#999999');
	grad.addColorStop(u(HEADSTOCK_FADE_END_X), '#000000');
	grad.addColorStop(1, '#000000');
	ctx.fillStyle = grad;
	ctx.fillRect(0, 0, c.width, c.height);

	const tex = new THREE.CanvasTexture(c);
	tex.wrapS = THREE.ClampToEdgeWrapping;
	tex.wrapT = THREE.ClampToEdgeWrapping;
	tex.repeat.set(1 / span, 1);
	tex.offset.set(-HEADSTOCK_X_MIN / span, 0);
	return tex;
}

/** Horizontal fade-in alpha texture shared by ALL 6 strings so they fade at the exact same X. */
function makeStringFadeTexture(): THREE.CanvasTexture {
	const c = document.createElement('canvas');
	c.width = 512;
	c.height = 8;
	const ctx = c.getContext('2d')!;
	const totalLen = STRING_END_X - STRING_START_X;
	const fadeFrac = (STRING_FADE_END_X - STRING_START_X) / totalLen;

	const grad = ctx.createLinearGradient(0, 0, c.width, 0);
	grad.addColorStop(0, '#000000');
	grad.addColorStop(fadeFrac * 0.35, '#2b2b2b');
	grad.addColorStop(fadeFrac, '#ffffff');
	grad.addColorStop(1, '#ffffff');
	ctx.fillStyle = grad;
	ctx.fillRect(0, 0, c.width, c.height);

	const tex = new THREE.CanvasTexture(c);
	tex.wrapS = THREE.ClampToEdgeWrapping;
	tex.wrapT = THREE.ClampToEdgeWrapping;
	return tex;
}

function makeRadialGlowTexture(): THREE.CanvasTexture {
	const c = document.createElement('canvas');
	c.width = c.height = 256;
	const ctx = c.getContext('2d')!;
	const g = ctx.createRadialGradient(128, 128, 8, 128, 128, 124);
	g.addColorStop(0, 'rgba(255,255,255,1)');
	g.addColorStop(0.28, 'rgba(255,255,255,0.65)');
	g.addColorStop(0.62, 'rgba(255,255,255,0.16)');
	g.addColorStop(1, 'rgba(255,255,255,0)');
	ctx.fillStyle = g;
	ctx.fillRect(0, 0, 256, 256);
	return new THREE.CanvasTexture(c);
}

/** Soft dark drop-shadow plane texture behind the headstock. */
function makeDropShadowTexture(): THREE.CanvasTexture {
	const c = document.createElement('canvas');
	c.width = 512;
	c.height = 256;
	const ctx = c.getContext('2d')!;
	const g = ctx.createRadialGradient(220, 132, 30, 220, 132, 210);
	g.addColorStop(0, 'rgba(0,0,0,0.52)');
	g.addColorStop(0.6, 'rgba(0,0,0,0.22)');
	g.addColorStop(1, 'rgba(0,0,0,0)');
	ctx.fillStyle = g;
	ctx.fillRect(0, 0, 512, 256);
	return new THREE.CanvasTexture(c);
}

/** Crisp Rocksmith-style bold letter texture for each tuning peg. */
function makeLetterTexture(text: string): THREE.CanvasTexture {
	const c = document.createElement('canvas');
	c.width = c.height = 256;
	const ctx = c.getContext('2d')!;
	ctx.clearRect(0, 0, 256, 256);
	ctx.font = '800 176px "Barlow Condensed", "Inter", "Arial Narrow", sans-serif';
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';

	// Crisp dark drop shadow for legibility against bright window bokeh
	ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
	ctx.shadowBlur = 16;
	ctx.shadowOffsetX = 0;
	ctx.shadowOffsetY = 7;

	// Subtle vertical metallic-white gradient fill
	const grad = ctx.createLinearGradient(0, 40, 0, 216);
	grad.addColorStop(0, '#ffffff');
	grad.addColorStop(0.65, '#e8ebef');
	grad.addColorStop(1, '#bcc2cc');
	ctx.fillStyle = grad;
	ctx.fillText(text, 128, 136);

	// Crisp thin dark outline for separation
	ctx.shadowColor = 'transparent';
	ctx.lineWidth = 3;
	ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
	ctx.strokeText(text, 128, 136);

	const tex = new THREE.CanvasTexture(c);
	tex.colorSpace = THREE.SRGBColorSpace;
	tex.anisotropy = 8;
	return tex;
}

interface MachineRig {
	stringIndex: number;
	group: THREE.Group;
	turnPivot: THREE.Group;
	buttonMat: THREE.MeshPhysicalMaterial;
	stemMat: THREE.MeshStandardMaterial;
	capRingMat: THREE.MeshStandardMaterial;
	letterMesh: THREE.Mesh;
	letterMat: THREE.MeshBasicMaterial;
	letterTex: THREE.CanvasTexture;
	glowWorldPos: THREE.Vector3;
}

interface StringRig {
	coreMesh: THREE.Mesh;
	coreMat: THREE.MeshBasicMaterial;
	glowMesh: THREE.Mesh;
	glowMat: THREE.MeshBasicMaterial;
	baseY: number;
}

export class TunerHeadstockScene {
	private readonly renderer: THREE.WebGLRenderer;
	private readonly scene = new THREE.Scene();
	private readonly camera: THREE.PerspectiveCamera;
	private readonly root = new THREE.Group();
	private readonly rig = new THREE.Group();
	private readonly headstockMat: THREE.MeshPhysicalMaterial;
	private readonly woodTex: THREE.CanvasTexture;
	private readonly fadeTex: THREE.CanvasTexture;
	private readonly stringFadeTex: THREE.CanvasTexture;
	private readonly glowTex: THREE.CanvasTexture;
	private readonly shadowTex: THREE.CanvasTexture;
	private readonly activeGlowSprite: THREE.Sprite;
	private readonly machines: MachineRig[] = [];
	private readonly strings: StringRig[] = [];
	private layout: TunerSceneLayout;
	private width = 1;
	private height = 1;
	private smoothedTurnRad = 0;

	constructor(canvas: HTMLCanvasElement, layout: TunerSceneLayout) {
		this.layout = layout;
		this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
		this.renderer.setClearColor(0x000000, 0);
		this.renderer.outputColorSpace = THREE.SRGBColorSpace;
		this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
		this.renderer.toneMappingExposure = 1.08;

		const pmrem = new THREE.PMREMGenerator(this.renderer);
		this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
		pmrem.dispose();

		this.camera = new THREE.PerspectiveCamera(25, 16 / 9, 0.1, 200);
		this.camera.position.set(CAMERA_X, CAMERA_Y, CAMERA_Z);
		this.camera.lookAt(CAMERA_X, CAMERA_Y, 0);

		// Studio lighting: warm window key from top-left, cool studio fill, crisp top rim
		this.scene.environmentIntensity = 0.48;
		const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.0);
		keyLight.position.set(-9, 8, 12);
		const rimLight = new THREE.DirectionalLight(0xdbeafe, 1.05);
		rimLight.position.set(5, 11, -5);
		const fillLight = new THREE.DirectionalLight(0x9ca3af, 0.55);
		fillLight.position.set(8, -6, 10);
		this.scene.add(keyLight, rimLight, fillLight, new THREE.AmbientLight(0x3a3734, 0.72));

		this.woodTex = makeWoodTexture();
		this.fadeTex = makeHeadstockFadeTexture();
		this.stringFadeTex = makeStringFadeTexture();
		this.glowTex = makeRadialGlowTexture();
		this.shadowTex = makeDropShadowTexture();

		// Soft ambient shadow behind headstock
		const shadowPlane = new THREE.Mesh(
			new THREE.PlaneGeometry(13.5, 6.2),
			new THREE.MeshBasicMaterial({
				map: this.shadowTex,
				transparent: true,
				depthWrite: false
			})
		);
		shadowPlane.position.set(-1.5, -0.55, -0.45);
		this.root.add(shadowPlane);

		this.headstockMat = new THREE.MeshPhysicalMaterial({
			map: this.woodTex,
			color: 0xffffff,
			roughness: 0.64,
			metalness: 0.06,
			clearcoat: 0.16,
			clearcoatRoughness: 0.52,
			transparent: true,
			alphaMap: this.fadeTex,
			depthWrite: true
		});

		const headstockGeo = new THREE.ExtrudeGeometry(headstockShape(), {
			depth: BODY_DEPTH,
			bevelEnabled: true,
			bevelThickness: 0.09,
			bevelSize: 0.075,
			bevelSegments: 5,
			curveSegments: 36
		});
		const body = new THREE.Mesh(headstockGeo, this.headstockMat);
		this.root.add(body);

		this.activeGlowSprite = new THREE.Sprite(
			new THREE.SpriteMaterial({
				map: this.glowTex,
				color: 0xfacc15,
				transparent: true,
				opacity: 0.7,
				blending: THREE.AdditiveBlending,
				depthWrite: false
			})
		);
		this.activeGlowSprite.scale.set(2.3, 2.3, 1);

		this.root.add(this.rig, this.activeGlowSprite);
		this.scene.add(this.root);

		this.buildRig();
	}

	setLayout(layout: TunerSceneLayout): void {
		this.layout = layout;
		this.buildRig();
	}

	resize(width: number, height: number): void {
		this.width = Math.max(1, width);
		this.height = Math.max(1, height);
		this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
		this.renderer.setSize(this.width, this.height, false);
		this.camera.aspect = this.width / this.height;
		// Keep headstock framing consistent on narrow/wide viewports
		const targetAspect = 16 / 9;
		const zoomFactor = this.camera.aspect < targetAspect ? targetAspect / this.camera.aspect : 1;
		this.camera.position.z = CAMERA_Z * Math.min(1.45, Math.max(0.95, zoomFactor));
		this.camera.updateProjectionMatrix();
	}

	/** Screen Y (CSS pixels) of each string's horizontal run, low E (0) to high e (5). */
	getStringScreenY(): number[] {
		return Array.from({ length: 6 }, (_, i) => {
			const p = new THREE.Vector3(6.0, STRING_Y(i), STRING_Z).project(this.camera);
			return ((1 - p.y) / 2) * this.height;
		});
	}

	/** Hit-test click/tap coordinates against pegs and strings; returns string index (0..5) or null. */
	hitTest(clientX: number, clientY: number, rect: DOMRect): number | null {
		const localX = clientX - rect.left;
		const localY = clientY - rect.top;

		// 1. Check tuning pegs first
		let bestIdx: number | null = null;
		let bestDist = 44; // px hit radius
		for (const m of this.machines) {
			const worldPos = m.glowWorldPos.clone();
			const proj = worldPos.project(this.camera);
			const sx = ((proj.x + 1) / 2) * this.width;
			const sy = ((1 - proj.y) / 2) * this.height;
			const d = Math.hypot(localX - sx, localY - sy);
			if (d < bestDist) {
				bestDist = d;
				bestIdx = m.stringIndex;
			}
		}
		if (bestIdx !== null) return bestIdx;

		// 2. Check horizontal strings (right of headstock fade)
		const stringStartProj = new THREE.Vector3(STRING_START_X + 0.8, 0, STRING_Z).project(this.camera);
		const stringStartScreenX = ((stringStartProj.x + 1) / 2) * this.width;
		if (localX >= stringStartScreenX) {
			const ys = this.getStringScreenY();
			let closest = -1;
			let minDy = 16;
			for (let i = 0; i < ys.length; i++) {
				const dy = Math.abs(localY - ys[i]);
				if (dy < minDy) {
					minDy = dy;
					closest = i;
				}
			}
			if (closest !== -1) return closest;
		}
		return null;
	}

	render(state: TunerSceneState, nowMs: number): void {
		const t = nowMs / 1000;
		const active = state.activeIndex;
		const pulse = 0.5 + 0.5 * Math.sin(t * 4.5);
		const signal = Math.max(0, Math.min(1, state.signalLevel ?? 0));

		const targetTurn = state.listening ? -state.cents * TURN_RAD_PER_CENT : 0;
		this.smoothedTurnRad += (targetTurn - this.smoothedTurnRad) * 0.22;

		for (const m of this.machines) {
			const i = m.stringIndex;
			const isActive = i === active;
			const isLocked = Boolean(state.locked[i]);
			const strColor = this.layout.stringColors[i] ?? 0xffffff;

			// Rotate the tuning key button smoothly around its stem axis
			m.turnPivot.rotation.y = isActive ? this.smoothedTurnRad : 0;

			if (isActive) {
				const highlightHex = state.inTune ? 0x34d399 : strColor;
				m.buttonMat.color.setHex(highlightHex);
				m.buttonMat.emissive.setHex(highlightHex);
				m.buttonMat.emissiveIntensity = 0.55 + 0.28 * pulse;
				m.stemMat.color.setHex(highlightHex);
				m.stemMat.emissive.setHex(highlightHex);
				m.stemMat.emissiveIntensity = 0.45 + 0.2 * pulse;
				m.capRingMat.emissive.setHex(highlightHex);
				m.capRingMat.emissiveIntensity = 0.22;
				m.letterMesh.scale.setScalar(1.16);
				m.letterMat.opacity = 1.0;

				this.activeGlowSprite.position.copy(m.glowWorldPos);
				this.activeGlowSprite.material.color.setHex(highlightHex);
				this.activeGlowSprite.material.opacity = 0.42 + 0.22 * pulse + signal * 0.2;
				this.activeGlowSprite.scale.setScalar(2.15 + 0.25 * pulse);
			} else if (isLocked) {
				m.buttonMat.color.setHex(0x20242a);
				m.buttonMat.emissive.setHex(strColor);
				m.buttonMat.emissiveIntensity = 0.14;
				m.stemMat.color.setHex(0x262a31);
				m.stemMat.emissive.setHex(0x000000);
				m.stemMat.emissiveIntensity = 0;
				m.capRingMat.emissive.setHex(strColor);
				m.capRingMat.emissiveIntensity = 0.35;
				m.letterMesh.scale.setScalar(0.98);
				m.letterMat.opacity = 0.88;
			} else {
				m.buttonMat.color.setHex(0x1b1e23);
				m.buttonMat.emissive.setHex(0x000000);
				m.buttonMat.emissiveIntensity = 0;
				m.stemMat.color.setHex(0x22262c);
				m.stemMat.emissive.setHex(0x000000);
				m.stemMat.emissiveIntensity = 0;
				m.capRingMat.emissive.setHex(0x000000);
				m.capRingMat.emissiveIntensity = 0;
				m.letterMesh.scale.setScalar(0.95);
				m.letterMat.opacity = 0.78;
			}
		}

		// Update 6 horizontal strings (all fade smoothly at the same X)
		for (let i = 0; i < this.strings.length; i++) {
			const s = this.strings[i];
			const isActive = i === active;
			const isLocked = Boolean(state.locked[i]);

			if (isActive) {
				s.coreMat.opacity = 0.98;
				s.glowMat.opacity = 0.34 + 0.14 * pulse + signal * 0.28;
				// Subtle realistic string vibration shimmer when plucked
				const vibAmp = signal > 0.04 ? Math.min(0.032, signal * 0.045) : 0;
				const vib = Math.sin(t * 95 + i * 2) * vibAmp;
				s.coreMesh.position.y = s.baseY + vib;
				s.glowMesh.position.y = s.baseY + vib * 0.6;
			} else {
				s.coreMat.opacity = isLocked ? 0.78 : 0.64;
				s.glowMat.opacity = isLocked ? 0.16 : 0.09;
				s.coreMesh.position.y = s.baseY;
				s.glowMesh.position.y = s.baseY;
			}
		}

		this.renderer.render(this.scene, this.camera);
	}

	dispose(): void {
		this.clearRig();
		this.headstockMat.dispose();
		this.woodTex.dispose();
		this.fadeTex.dispose();
		this.stringFadeTex.dispose();
		this.glowTex.dispose();
		this.shadowTex.dispose();
		this.activeGlowSprite.material.dispose();
		this.renderer.dispose();
	}

	private clearRig(): void {
		this.rig.traverse((obj) => {
			if (obj instanceof THREE.Mesh || obj instanceof THREE.Sprite) {
				obj.geometry?.dispose();
				const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
				mats.forEach((m) => m.dispose());
			}
		});
		this.rig.clear();
		this.machines.forEach((m) => m.letterTex.dispose());
		this.machines.length = 0;
		this.strings.length = 0;
	}

	private buildRig(): void {
		this.clearRig();

		// Shared reusable materials for die-cast hardware
		const housingMat = new THREE.MeshStandardMaterial({
			color: 0x26292f,
			metalness: 0.74,
			roughness: 0.34
		});
		const capMat = new THREE.MeshStandardMaterial({
			color: 0x343840,
			metalness: 0.8,
			roughness: 0.28
		});
		const screwMat = new THREE.MeshStandardMaterial({
			color: 0xcbd5e1,
			metalness: 0.92,
			roughness: 0.22
		});

		const housingGeo = new THREE.ExtrudeGeometry(housingShape(0.84, 0.84, 0.13), {
			depth: 0.22,
			bevelEnabled: true,
			bevelThickness: 0.04,
			bevelSize: 0.035,
			bevelSegments: 3
		});
		const buttonGeo = new THREE.ExtrudeGeometry(tunerButtonShape(), {
			depth: 0.18,
			bevelEnabled: true,
			bevelThickness: 0.065,
			bevelSize: 0.055,
			bevelSegments: 4,
			curveSegments: 20
		});
		buttonGeo.center();

		// Build 6 tuning machines along the angled upper edge of the headstock
		// Slot 0 = leftmost/lowest (high e in right-handed), Slot 5 = rightmost/highest (low E in right-handed)
		for (let slot = 0; slot < 6; slot++) {
			const stringIndex = this.layout.handedness === 'left' ? slot : 5 - slot;
			const px = PEG_START_X + slot * PEG_STEP_X;
			const py = PEG_START_Y + slot * PEG_STEP_Y;

			const machineGroup = new THREE.Group();
			machineGroup.position.set(px, py, FACE_Z);
			machineGroup.rotation.z = PEG_ANGLE_RAD;

			// 1. Die-cast square-rounded housing
			const housing = new THREE.Mesh(housingGeo.clone(), housingMat);
			housing.position.set(0, 0, 0.02);
			machineGroup.add(housing);

			// 2. Corner mounting screw lug + silver screw at bottom-right of housing
			const lug = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.14, 14), housingMat);
			lug.rotation.x = Math.PI / 2;
			lug.position.set(0.39, -0.35, 0.08);
			machineGroup.add(lug);

			const screw = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.06, 12), screwMat);
			screw.rotation.x = Math.PI / 2;
			screw.position.set(0.39, -0.35, 0.16);
			machineGroup.add(screw);

			// 3. Circular raised gear cap + chamfered accent ring
			const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.34, 0.12, 24), capMat);
			cap.rotation.x = Math.PI / 2;
			cap.position.set(0, 0, 0.26);
			machineGroup.add(cap);

			const capRingMat = new THREE.MeshStandardMaterial({
				color: 0x4b515c,
				metalness: 0.82,
				roughness: 0.25
			});
			const capRing = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.024, 10, 28), capRingMat);
			capRing.position.set(0, 0, 0.31);
			machineGroup.add(capRing);

			// 4. Tapered stem extending perpendicular to headstock top edge (+Y in machineGroup)
			const stemMat = new THREE.MeshStandardMaterial({
				color: 0x22262c,
				metalness: 0.65,
				roughness: 0.3
			});
			const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.13, 0.72, 16), stemMat);
			stem.position.set(0, 0.72, 0.14);
			machineGroup.add(stem);

			// 5. Rotating kidney-bean tuning key button at the tip of the stem
			const turnPivot = new THREE.Group();
			turnPivot.position.set(0, 1.18, 0.14);

			const buttonMat = new THREE.MeshPhysicalMaterial({
				color: 0x1b1e23,
				metalness: 0.52,
				roughness: 0.26,
				clearcoat: 0.45,
				clearcoatRoughness: 0.22
			});
			const button = new THREE.Mesh(buttonGeo.clone(), buttonMat);
			turnPivot.add(button);
			machineGroup.add(turnPivot);

			// 6. Angled crisp letter label sitting cleanly above the tuning button
			const letterTex = makeLetterTexture(this.layout.labels[stringIndex] ?? '');
			const letterMat = new THREE.MeshBasicMaterial({
				map: letterTex,
				transparent: true,
				depthTest: false,
				depthWrite: false
			});
			const letterMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.02, 1.02), letterMat);
			letterMesh.position.set(0, 1.66, 0.35);
			letterMesh.renderOrder = 10;
			machineGroup.add(letterMesh);

			this.rig.add(machineGroup);

			// Compute world position of the tuning key button for glow sprite & click hit-testing
			machineGroup.updateMatrixWorld(true);
			const glowWorldPos = new THREE.Vector3(0, 1.18, 0.02).applyMatrix4(machineGroup.matrixWorld);

			this.machines.push({
				stringIndex,
				group: machineGroup,
				turnPivot,
				buttonMat,
				stemMat,
				capRingMat,
				letterMesh,
				letterMat,
				letterTex,
				glowWorldPos
			});
		}

		housingGeo.dispose();
		buttonGeo.dispose();

		// Build 6 horizontal colored strings — ALL fading smoothly at the EXACT same X span
		const stringLen = STRING_END_X - STRING_START_X;
		const stringCenterX = (STRING_START_X + STRING_END_X) * 0.5;

		for (let i = 0; i < 6; i++) {
			const color = this.layout.stringColors[i] ?? 0xffffff;
			const y = STRING_Y(i);
			const gauge = STRING_GAUGES[i] ?? 0.035;

			const glowMat = new THREE.MeshBasicMaterial({
				color,
				transparent: true,
				opacity: 0.16,
				alphaMap: this.stringFadeTex,
				blending: THREE.AdditiveBlending,
				depthWrite: false
			});
			const glowMesh = new THREE.Mesh(new THREE.PlaneGeometry(stringLen, gauge * 4.4), glowMat);
			glowMesh.position.set(stringCenterX, y, STRING_Z - 0.01);
			this.rig.add(glowMesh);

			const coreMat = new THREE.MeshBasicMaterial({
				color,
				transparent: true,
				opacity: 0.85,
				alphaMap: this.stringFadeTex,
				depthWrite: false
			});
			const coreMesh = new THREE.Mesh(new THREE.PlaneGeometry(stringLen, gauge), coreMat);
			coreMesh.position.set(stringCenterX, y, STRING_Z);
			this.rig.add(coreMesh);

			this.strings.push({ coreMesh, coreMat, glowMesh, glowMat, baseY: y });
		}
	}
}
