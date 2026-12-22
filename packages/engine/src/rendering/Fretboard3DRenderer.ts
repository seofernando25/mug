import * as THREE from 'three';
import type { EngineNote, GameState } from '../types';
import {
	createGameplayProjection,
	DEFAULT_SKIN,
	type HighwayMetrics,
	type IRenderer,
	type RenderSkin,
	type TimeProjection
} from './contracts';
import { computeHighwayMetrics } from './metrics';
import { collectVisibleNotes } from './visibility';

export interface Fretboard3DOptions {
	container: HTMLElement;
	lanes?: number;
	scrollSpeed?: number;
	skin?: RenderSkin;
	handedness?: 'right' | 'left';
}

// Rocksmith 6-string palette (Low E Red on top -> High e Purple on bottom)
export const GUITAR_STRING_COLORS = [
	0xef4444, // Low E (Red)
	0xfacc15, // A (Yellow)
	0x3b82f6, // D (Blue)
	0xf97316, // G (Orange)
	0x22c55e, // B (Green)
	0xa855f7 // High e (Purple)
] as const;

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

const NUM_FRETS = 24;
const NECK_LENGTH = 64;
const STRING_SPACING = 0.56;
const INLAY_FRETS = new Set([3, 5, 7, 9, 12, 15, 17, 19, 21, 24]);
const LOOKAHEAD_MS = 3400;
const GRACE_PAST_MS = 450;
const HIGHWAY_DEPTH = 120;
const CHORD_TIME_WINDOW_MS = 24;
const REPEAT_CHORD_MAX_GAP_MS = 1800;

/** Exact 12-TET logarithmic fret position along X in [0, NECK_LENGTH] */
export function fretToX(fret: number, neckLength = NECK_LENGTH): number {
	if (fret <= 0) return 0;
	return (1 - Math.pow(2, -fret / 12)) * neckLength;
}

/** Center X between fret (n-1) and fret n */
export function fretCenterX(fret: number, neckLength = NECK_LENGTH): number {
	if (fret <= 0) return neckLength / 2;
	return (fretToX(fret - 1, neckLength) + fretToX(fret, neckLength)) / 2;
}

/** Identifies a concise Rocksmith-style chord label (e.g. "E5", "Am", "C", "G7") from MIDI notes. */
export function detectChordName(midis: number[]): string {
	if (midis.length < 2) return '';
	const sorted = [...midis].sort((a, b) => a - b);
	const bassPc = ((sorted[0] % 12) + 12) % 12;
	const pcs = Array.from(new Set(sorted.map((m) => ((m % 12) + 12) % 12)));
	if (pcs.length === 1) return NOTE_NAMES[bassPc];

	const intervals = new Set(pcs.map((pc) => (pc - bassPc + 12) % 12));
	const root = NOTE_NAMES[bassPc];

	if (pcs.length === 2 && intervals.has(7)) return `${root}5`;
	if (intervals.has(4) && intervals.has(7) && intervals.has(10)) return `${root}7`;
	if (intervals.has(4) && intervals.has(7) && intervals.has(11)) return `${root}maj7`;
	if (intervals.has(3) && intervals.has(7) && intervals.has(10)) return `${root}m7`;
	if (intervals.has(4) && intervals.has(7)) return root;
	if (intervals.has(3) && intervals.has(7)) return `${root}m`;
	if (intervals.has(2) && intervals.has(7)) return `${root}sus2`;
	if (intervals.has(5) && intervals.has(7)) return `${root}sus4`;
	if (intervals.has(3) && intervals.has(6)) return `${root}dim`;
	return root;
}

/** Smoothly rounded 3D extruded notehead geometry (Rocksmith+ pill/squircle silhouette). */
function createRoundedNoteGeometry(): THREE.ExtrudeGeometry {
	const w = 1.0;
	const h = 0.54;
	const r = 0.14;
	const x = -w / 2;
	const y = -h / 2;

	const shape = new THREE.Shape();
	shape.moveTo(x + r, y);
	shape.lineTo(x + w - r, y);
	shape.quadraticCurveTo(x + w, y, x + w, y + r);
	shape.lineTo(x + w, y + h - r);
	shape.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
	shape.lineTo(x + r, y + h);
	shape.quadraticCurveTo(x, y + h, x, y + h - r);
	shape.lineTo(x, y + r);
	shape.quadraticCurveTo(x, y, x + r, y);
	shape.closePath();

	const geo = new THREE.ExtrudeGeometry(shape, {
		depth: 0.22,
		bevelEnabled: true,
		bevelThickness: 0.045,
		bevelSize: 0.04,
		bevelSegments: 3,
		curveSegments: 10
	});
	geo.center();
	return geo;
}

/**
 * Generates a crisp high-DPI front-face neon perimeter highlight + Rocksmith+ technique glyph
 * texture for a rounded notehead.
 */
function makeNoteFaceTexture(technique: string): THREE.CanvasTexture {
	const w = 256;
	const h = 144;
	const c = document.createElement('canvas');
	c.width = w;
	c.height = h;
	const ctx = c.getContext('2d')!;
	ctx.clearRect(0, 0, w, h);

	const pad = 16;
	const rw = w - pad * 2;
	const rh = h - pad * 2;
	const rad = 26;

	const roundedPath = () => {
		ctx.beginPath();
		ctx.moveTo(pad + rad, pad);
		ctx.lineTo(pad + rw - rad, pad);
		ctx.quadraticCurveTo(pad + rw, pad, pad + rw, pad + rad);
		ctx.lineTo(pad + rw, pad + rh - rad);
		ctx.quadraticCurveTo(pad + rw, pad + rh, pad + rw - rad, pad + rh);
		ctx.lineTo(pad + rad, pad + rh);
		ctx.quadraticCurveTo(pad, pad + rh, pad, pad + rh - rad);
		ctx.lineTo(pad, pad + rad);
		ctx.quadraticCurveTo(pad, pad, pad + rad, pad);
		ctx.closePath();
	};

	// Neon glowing perimeter edge highlight (Rocksmith+ signature look!)
	ctx.save();
	roundedPath();
	ctx.shadowColor = 'rgba(255, 255, 255, 0.95)';
	ctx.shadowBlur = 16;
	ctx.strokeStyle = 'rgba(255, 255, 255, 0.96)';
	ctx.lineWidth = 10;
	ctx.stroke();

	// Subtle glossy top inner sheen
	ctx.shadowBlur = 0;
	const sheen = ctx.createLinearGradient(0, pad, 0, pad + rh * 0.55);
	sheen.addColorStop(0, 'rgba(255, 255, 255, 0.28)');
	sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
	roundedPath();
	ctx.fillStyle = sheen;
	ctx.fill();
	ctx.restore();

	// Crisp technique symbols matching the Rocksmith+ Notehead Guide
	const cx = w / 2;
	const cy = h / 2;
	ctx.save();
	ctx.lineCap = 'round';
	ctx.lineJoin = 'round';
	ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
	ctx.shadowBlur = 8;

	if (technique === 'palm_mute') {
		// Hollow outlined X across the notehead
		ctx.strokeStyle = '#ffffff';
		ctx.lineWidth = 14;
		ctx.beginPath();
		ctx.moveTo(cx - 52, cy - 32);
		ctx.lineTo(cx + 52, cy + 32);
		ctx.moveTo(cx + 52, cy - 32);
		ctx.lineTo(cx - 52, cy + 32);
		ctx.stroke();
		ctx.strokeStyle = '#0b0e14';
		ctx.lineWidth = 6;
		ctx.stroke();
	} else if (technique === 'hammer_on') {
		// Downward-pointing bright white triangle
		ctx.fillStyle = '#ffffff';
		ctx.beginPath();
		ctx.moveTo(cx - 32, cy - 22);
		ctx.lineTo(cx + 32, cy - 22);
		ctx.lineTo(cx, cy + 28);
		ctx.closePath();
		ctx.fill();
	} else if (technique === 'pull_off') {
		// Upward-pointing bright white triangle
		ctx.fillStyle = '#ffffff';
		ctx.beginPath();
		ctx.moveTo(cx, cy - 28);
		ctx.lineTo(cx + 32, cy + 22);
		ctx.lineTo(cx - 32, cy + 22);
		ctx.closePath();
		ctx.fill();
	} else if (technique === 'harmonic') {
		// Concentric glowing white ring
		ctx.strokeStyle = '#ffffff';
		ctx.lineWidth = 12;
		ctx.beginPath();
		ctx.arc(cx, cy, 28, 0, Math.PI * 2);
		ctx.stroke();
		ctx.fillStyle = '#ffffff';
		ctx.beginPath();
		ctx.arc(cx, cy, 8, 0, Math.PI * 2);
		ctx.fill();
	} else if (technique === 'tap') {
		// Crisp glowing checkmark (matching the Rocksmith+ Tap notehead!)
		ctx.strokeStyle = '#ffffff';
		ctx.lineWidth = 16;
		ctx.beginPath();
		ctx.moveTo(cx - 46, cy - 4);
		ctx.lineTo(cx - 10, cy + 28);
		ctx.lineTo(cx + 52, cy - 30);
		ctx.stroke();
	} else if (technique === 'bend') {
		// Upward bend arrow chevron
		ctx.strokeStyle = '#ffffff';
		ctx.lineWidth = 12;
		ctx.beginPath();
		ctx.moveTo(cx - 28, cy + 12);
		ctx.lineTo(cx, cy - 22);
		ctx.lineTo(cx + 28, cy + 12);
		ctx.stroke();
	} else if (technique === 'slide') {
		// Diagonal slide slash
		ctx.strokeStyle = '#ffffff';
		ctx.lineWidth = 12;
		ctx.beginPath();
		ctx.moveTo(cx - 38, cy + 22);
		ctx.lineTo(cx + 38, cy - 22);
		ctx.stroke();
	}
	ctx.restore();

	const tex = new THREE.CanvasTexture(c);
	tex.colorSpace = THREE.SRGBColorSpace;
	return tex;
}

function makeFretNumberTexture(fret: number, isInlay: boolean): THREE.CanvasTexture {
	const c = document.createElement('canvas');
	c.width = 128;
	c.height = 128;
	const ctx = c.getContext('2d')!;
	ctx.clearRect(0, 0, 128, 128);
	ctx.font = `${isInlay ? '900' : '700'} ${isInlay ? 74 : 58}px "Barlow Condensed", "Inter", sans-serif`;
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.shadowColor = isInlay ? 'rgba(251, 191, 36, 0.85)' : 'rgba(0, 0, 0, 0.95)';
	ctx.shadowBlur = isInlay ? 16 : 6;
	ctx.fillStyle = isInlay ? '#fbbf24' : '#64748b';
	ctx.fillText(String(fret), 64, 66);
	const tex = new THREE.CanvasTexture(c);
	tex.colorSpace = THREE.SRGBColorSpace;
	return tex;
}

function makeChordLabelTexture(label: string): THREE.CanvasTexture {
	const c = document.createElement('canvas');
	c.width = 256;
	c.height = 128;
	const ctx = c.getContext('2d')!;
	ctx.clearRect(0, 0, 256, 128);
	ctx.font = '900 84px "Barlow Condensed", "Inter", sans-serif';
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.shadowColor = 'rgba(0, 0, 0, 0.92)';
	ctx.shadowBlur = 16;
	ctx.shadowOffsetY = 4;
	ctx.fillStyle = '#f8fafc';
	ctx.fillText(label, 128, 68);
	const tex = new THREE.CanvasTexture(c);
	tex.colorSpace = THREE.SRGBColorSpace;
	return tex;
}

/** Procedural GLSL bioluminescent dot-wave background shader (Rocksmith+ inspired). */
function createParticleWaveField(): {
	points: THREE.Points;
	uniforms: { uTime: { value: number }; uPulse: { value: number } };
} {
	const cols = 120;
	const rows = 44;
	const count = cols * rows;
	const positions = new Float32Array(count * 3);
	const seeds = new Float32Array(count);

	let idx = 0;
	for (let r = 0; r < rows; r++) {
		for (let c = 0; c < cols; c++) {
			const u = c / (cols - 1) - 0.5;
			const v = r / (rows - 1);
			positions[idx * 3] = u * 110;
			positions[idx * 3 + 1] = 3.5 + v * 28;
			positions[idx * 3 + 2] = -38 - v * 62;
			seeds[idx] = u * 12.0 + v * 7.0;
			idx++;
		}
	}

	const geo = new THREE.BufferGeometry();
	geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
	geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));

	const uniforms = {
		uTime: { value: 0 },
		uPulse: { value: 0 }
	};

	const mat = new THREE.ShaderMaterial({
		uniforms,
		transparent: true,
		depthWrite: false,
		blending: THREE.AdditiveBlending,
		vertexShader: `
			attribute float aSeed;
			uniform float uTime;
			uniform float uPulse;
			varying float vAlpha;
			varying float vColorMix;

			void main() {
				vec3 p = position;
				float wave1 = sin(p.x * 0.14 + uTime * 0.9 + p.z * 0.08) * 2.6;
				float wave2 = cos(p.x * 0.07 - uTime * 0.65 + aSeed * 0.4) * 1.9;
				float wave3 = sin(length(p.xz * 0.08) - uTime * 1.1) * 1.5;
				p.y += wave1 + wave2 + wave3;

				float sideMask = smoothstep(5.0, 24.0, abs(p.x));
				float heightFade = smoothstep(2.0, 9.0, p.y) * (1.0 - smoothstep(24.0, 34.0, p.y));
				vAlpha = (0.14 + 0.52 * sideMask) * heightFade * (0.85 + uPulse * 0.35);
				vColorMix = clamp(0.5 + 0.5 * sin(p.x * 0.09 + uTime * 0.45), 0.0, 1.0);

				vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
				gl_Position = projectionMatrix * mvPos;
				gl_PointSize = clamp((170.0 / -mvPos.z) * (0.85 + uPulse * 0.25), 1.5, 5.5);
			}
		`,
		fragmentShader: `
			varying float vAlpha;
			varying float vColorMix;

			void main() {
				vec2 d = gl_PointCoord - vec2(0.5);
				float r = length(d);
				if (r > 0.5) discard;
				float soft = smoothstep(0.5, 0.08, r);
				vec3 cyan = vec3(0.06, 0.78, 0.92);
				vec3 teal = vec3(0.0, 0.94, 0.64);
				vec3 col = mix(cyan, teal, vColorMix);
				gl_FragColor = vec4(col, soft * vAlpha);
			}
		`
	});

	const points = new THREE.Points(geo, mat);
	return { points, uniforms };
}

/** Seamless distance-faded shader material for the highway runway & rails. */
function createDistanceFadeMaterial(colorHex: number, maxOpacity: number): THREE.ShaderMaterial {
	return new THREE.ShaderMaterial({
		transparent: true,
		depthWrite: false,
		blending: THREE.AdditiveBlending,
		side: THREE.DoubleSide,
		uniforms: {
			uColor: { value: new THREE.Color(colorHex) },
			uOpacity: { value: maxOpacity }
		},
		vertexShader: `
			varying vec2 vUv;
			void main() {
				vUv = uv;
				gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
			}
		`,
		fragmentShader: `
			uniform vec3 uColor;
			uniform float uOpacity;
			varying vec2 vUv;
			void main() {
				float distFade = pow(1.0 - smoothstep(0.02, 0.96, vUv.y), 1.75);
				float edgeFade = smoothstep(0.0, 0.06, vUv.x) * (1.0 - smoothstep(0.94, 1.0, vUv.x));
				gl_FragColor = vec4(uColor, uOpacity * distFade * edgeFade);
			}
		`
	});
}

interface PooledNoteVisual {
	group: THREE.Group;
	headMesh: THREE.Mesh;
	headMat: THREE.MeshStandardMaterial;
	faceMesh: THREE.Mesh;
	faceMat: THREE.MeshBasicMaterial;
	stemMesh: THREE.Mesh;
	stemMat: THREE.MeshBasicMaterial;
	tailMesh: THREE.Mesh;
	tailMat: THREE.MeshBasicMaterial;
	openBarMesh: THREE.Mesh;
	openBarMat: THREE.MeshStandardMaterial;
	active: boolean;
}

interface PooledChordGate {
	group: THREE.Group;
	paneMesh: THREE.Mesh;
	paneMat: THREE.MeshBasicMaterial;
	topRail: THREE.Mesh;
	bottomRail: THREE.Mesh;
	railMat: THREE.MeshBasicMaterial;
	labelSprite: THREE.Sprite;
	labelMat: THREE.SpriteMaterial;
}

export class Fretboard3DRenderer implements IRenderer {
	private opts: Fretboard3DOptions;
	private numStrings: number;
	private scrollSpeed: number;
	private handedness: 'right' | 'left';
	private skin: RenderSkin;
	private metrics: HighwayMetrics;
	private metricsListeners = new Set<(m: HighwayMetrics) => void>();

	private scene!: THREE.Scene;
	private camera!: THREE.PerspectiveCamera;
	private renderer!: THREE.WebGLRenderer;
	private stringMeshes: THREE.Mesh[] = [];
	private stringMaterials: THREE.MeshStandardMaterial[] = [];
	private stringFlashRemainingMs: number[] = [];
	private stringPressed: boolean[] = [];
	private fretNumberTextures: THREE.CanvasTexture[] = [];
	private faceTextures = new Map<string, THREE.CanvasTexture>();
	private chordLabelTextures = new Map<string, THREE.CanvasTexture>();

	private particleField!: THREE.Points;
	private particleUniforms!: { uTime: { value: number }; uPulse: { value: number } };
	private handZoneHighlight!: THREE.Mesh;
	private handLeftTick!: THREE.Mesh;
	private handRightTick!: THREE.Mesh;
	private beatBars: THREE.Mesh[] = [];
	private shaderMaterials: THREE.ShaderMaterial[] = [];

	private notePool: PooledNoteVisual[] = [];
	private chordGatePool: PooledChordGate[] = [];
	private activeNoteMap = new Map<string | number, PooledNoteVisual>();
	private sharedGemGeo!: THREE.ExtrudeGeometry;
	private sharedFaceGeo!: THREE.PlaneGeometry;
	private sharedStemGeo!: THREE.CylinderGeometry;
	private sharedOpenBarGeo!: THREE.BoxGeometry;
	private sharedTailGeo!: THREE.BoxGeometry;
	private sharedGatePaneGeo!: THREE.PlaneGeometry;
	private sharedGateRailGeo!: THREE.BoxGeometry;

	private cameraTargetX = fretCenterX(5);
	private cameraCurrentX = fretCenterX(5);
	private handAnchorFret = 3;
	private hitPulse = 0;
	private elapsedSec = 0;
	private lastRenderTimeMs: number | null = null;
	private initialized = false;

	constructor(opts: Fretboard3DOptions) {
		this.opts = opts;
		this.numStrings = opts.lanes ?? 6;
		this.scrollSpeed = opts.scrollSpeed ?? 1.0;
		this.handedness = opts.handedness ?? 'right';
		this.skin = opts.skin ?? DEFAULT_SKIN;
		this.cameraTargetX = this.mapX(fretCenterX(5));
		this.cameraCurrentX = this.cameraTargetX;
		this.metrics = computeHighwayMetrics(
			this.numStrings,
			opts.container.clientWidth || 800,
			opts.container.clientHeight || 600,
			this.skin
		);
	}

	private mapX(x: number): number {
		return this.handedness === 'left' ? NECK_LENGTH - x : x;
	}

	private getFaceTexture(technique: string): THREE.CanvasTexture | null {
		if (typeof document === 'undefined') return null;
		const key = technique || 'normal';
		let tex = this.faceTextures.get(key);
		if (!tex) {
			tex = makeNoteFaceTexture(key);
			this.faceTextures.set(key, tex);
		}
		return tex;
	}

	private getChordLabelTexture(label: string): THREE.CanvasTexture | null {
		if (typeof document === 'undefined' || !label) return null;
		let tex = this.chordLabelTextures.get(label);
		if (!tex) {
			tex = makeChordLabelTexture(label);
			this.chordLabelTextures.set(label, tex);
		}
		return tex;
	}

	async init(): Promise<void> {
		const { container } = this.opts;
		const width = Math.max(1, container.clientWidth || 800);
		const height = Math.max(1, container.clientHeight || 600);

		this.scene = new THREE.Scene();

		this.camera = new THREE.PerspectiveCamera(44, width / height, 0.1, 280);
		this.camera.position.set(this.cameraCurrentX, 7.2, 13.8);
		this.camera.lookAt(this.cameraCurrentX, 3.3, -28);

		this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
		this.renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 2));
		this.renderer.setSize(width, height);
		this.renderer.outputColorSpace = THREE.SRGBColorSpace;
		this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
		this.renderer.toneMappingExposure = 1.22;
		container.appendChild(this.renderer.domElement);

		this.setupLights();
		this.buildAtmosphere();
		this.buildFretboard();
		this.buildNotePool(96);
		this.buildChordGatePool(28);

		this.metrics = computeHighwayMetrics(this.numStrings, width, height, this.skin);
		this.initialized = true;
		this.notifyMetricsListeners();
		this.renderer.render(this.scene, this.camera);
	}

	private setupLights(): void {
		const ambient = new THREE.AmbientLight(0x94a3b8, 0.72);
		this.scene.add(ambient);

		const overhead = new THREE.DirectionalLight(0xe0f2fe, 1.5);
		overhead.position.set(10, 26, 16);
		this.scene.add(overhead);

		const cyanRim = new THREE.DirectionalLight(0x22d3ee, 1.1);
		cyanRim.position.set(-14, 14, -36);
		this.scene.add(cyanRim);
	}

	private buildAtmosphere(): void {
		const { points, uniforms } = createParticleWaveField();
		this.particleField = points;
		this.particleUniforms = uniforms;
		this.scene.add(this.particleField);
	}

	private stringY(laneIndex: number): number {
		const topY = 0.65 + (this.numStrings - 1) * STRING_SPACING;
		return topY - laneIndex * STRING_SPACING;
	}

	private buildFretboard(): void {
		const boardHeight = this.numStrings * STRING_SPACING + 0.4;
		const boardCenterY = 0.65 + ((this.numStrings - 1) * STRING_SPACING) / 2;

		const neckGeo = new THREE.PlaneGeometry(NECK_LENGTH + 6, boardHeight);
		const neckMat = new THREE.MeshBasicMaterial({
			color: 0x05080f,
			transparent: true,
			opacity: 0.34,
			depthWrite: false
		});
		const neckMesh = new THREE.Mesh(neckGeo, neckMat);
		neckMesh.position.set(NECK_LENGTH / 2, boardCenterY, -0.15);
		this.scene.add(neckMesh);

		const floorMat = createDistanceFadeMaterial(0x0c243d, 0.42);
		this.shaderMaterials.push(floorMat);
		const floorGeo = new THREE.PlaneGeometry(NECK_LENGTH + 4, HIGHWAY_DEPTH);
		const floorMesh = new THREE.Mesh(floorGeo, floorMat);
		floorMesh.rotation.x = -Math.PI / 2;
		floorMesh.position.set(NECK_LENGTH / 2, 0.06, -HIGHWAY_DEPTH / 2);
		this.scene.add(floorMesh);

		const zoneMat = createDistanceFadeMaterial(0x22d3ee, 0.28);
		this.shaderMaterials.push(zoneMat);
		const zoneGeo = new THREE.PlaneGeometry(1, HIGHWAY_DEPTH);
		this.handZoneHighlight = new THREE.Mesh(zoneGeo, zoneMat);
		this.handZoneHighlight.rotation.x = -Math.PI / 2;
		this.handZoneHighlight.position.set(fretCenterX(5), 0.1, -HIGHWAY_DEPTH / 2);
		this.scene.add(this.handZoneHighlight);

		const tickGeo = new THREE.BoxGeometry(0.12, 0.95, 0.12);
		const tickMat = new THREE.MeshBasicMaterial({
			color: 0x67e8f9,
			transparent: true,
			opacity: 0.92
		});
		this.handLeftTick = new THREE.Mesh(tickGeo, tickMat);
		this.handRightTick = new THREE.Mesh(tickGeo, tickMat);
		this.handLeftTick.position.set(0, 0.55, 0.08);
		this.handRightTick.position.set(0, 0.55, 0.08);
		this.scene.add(this.handLeftTick, this.handRightTick);

		const beatBarGeo = new THREE.PlaneGeometry(NECK_LENGTH + 2, 0.06);
		const beatBarMat = new THREE.MeshBasicMaterial({
			color: 0x38bdf8,
			transparent: true,
			opacity: 0.14,
			blending: THREE.AdditiveBlending,
			depthWrite: false
		});
		for (let i = 0; i < 12; i++) {
			const bar = new THREE.Mesh(beatBarGeo, beatBarMat);
			bar.rotation.x = -Math.PI / 2;
			bar.position.set(NECK_LENGTH / 2, 0.09, -i * 9);
			this.scene.add(bar);
			this.beatBars.push(bar);
		}

		const nutGeo = new THREE.BoxGeometry(0.24, boardHeight + 0.06, 0.28);
		const nutMat = new THREE.MeshStandardMaterial({ color: 0xf5f0e6, roughness: 0.35 });
		const nutMesh = new THREE.Mesh(nutGeo, nutMat);
		nutMesh.position.set(this.mapX(0), boardCenterY, -0.04);
		this.scene.add(nutMesh);

		const fretGeo = new THREE.CylinderGeometry(0.038, 0.038, boardHeight, 8);
		const fretMat = new THREE.MeshStandardMaterial({
			color: 0xcbd5e1,
			metalness: 0.85,
			roughness: 0.25
		});
		const railMat = createDistanceFadeMaterial(0x38bdf8, 0.42);
		this.shaderMaterials.push(railMat);
		const railGeo = new THREE.PlaneGeometry(0.05, HIGHWAY_DEPTH);

		for (let f = 1; f <= NUM_FRETS; f++) {
			const x = this.mapX(fretToX(f));
			const wire = new THREE.Mesh(fretGeo, fretMat);
			wire.position.set(x, boardCenterY, -0.05);
			this.scene.add(wire);

			const rail = new THREE.Mesh(railGeo, railMat);
			rail.rotation.x = -Math.PI / 2;
			rail.position.set(x, 0.09, -HIGHWAY_DEPTH / 2);
			this.scene.add(rail);

			if (typeof document !== 'undefined') {
				const tex = makeFretNumberTexture(f, INLAY_FRETS.has(f));
				this.fretNumberTextures.push(tex);
				const spriteMat = new THREE.SpriteMaterial({
					map: tex,
					transparent: true,
					depthWrite: false
				});
				const sprite = new THREE.Sprite(spriteMat);
				sprite.position.set(this.mapX(fretCenterX(f)), -0.18, 0.3);
				const scale = INLAY_FRETS.has(f) ? 1.0 : 0.72;
				sprite.scale.set(scale, scale, 1);
				this.scene.add(sprite);
			}
		}

		const inlayGeo = new THREE.RingGeometry(0.11, 0.17, 18);
		const inlayMat = new THREE.MeshBasicMaterial({
			color: 0xfde68a,
			transparent: true,
			opacity: 0.32,
			side: THREE.DoubleSide
		});
		for (const f of INLAY_FRETS) {
			const x = this.mapX(fretCenterX(f));
			if (f % 12 === 0) {
				const topDot = new THREE.Mesh(inlayGeo, inlayMat);
				topDot.position.set(x, boardCenterY + STRING_SPACING * 1.2, -0.09);
				this.scene.add(topDot);
				const botDot = new THREE.Mesh(inlayGeo, inlayMat);
				botDot.position.set(x, boardCenterY - STRING_SPACING * 1.2, -0.09);
				this.scene.add(botDot);
			} else {
				const dot = new THREE.Mesh(inlayGeo, inlayMat);
				dot.position.set(x, boardCenterY, -0.09);
				this.scene.add(dot);
			}
		}

		for (let i = 0; i < this.numStrings; i++) {
			const gauge = 0.048 - (i / Math.max(1, this.numStrings - 1)) * 0.024;
			const color = GUITAR_STRING_COLORS[i % GUITAR_STRING_COLORS.length];
			const geo = new THREE.CylinderGeometry(gauge, gauge, NECK_LENGTH + 6, 10);
			geo.rotateZ(Math.PI / 2);
			const mat = new THREE.MeshStandardMaterial({
				color,
				emissive: color,
				emissiveIntensity: 0.55,
				metalness: 0.5,
				roughness: 0.25
			});
			const mesh = new THREE.Mesh(geo, mat);
			mesh.position.set(NECK_LENGTH / 2, this.stringY(i), 0);
			this.scene.add(mesh);

			this.stringMeshes.push(mesh);
			this.stringMaterials.push(mat);
			this.stringFlashRemainingMs.push(0);
			this.stringPressed.push(false);
		}
	}

	private buildNotePool(size: number): void {
		this.sharedGemGeo = createRoundedNoteGeometry();
		this.sharedFaceGeo = new THREE.PlaneGeometry(1.06, 0.6);
		this.sharedStemGeo = new THREE.CylinderGeometry(0.032, 0.032, 1, 6);
		this.sharedOpenBarGeo = new THREE.BoxGeometry(NECK_LENGTH * 0.36, 0.16, 0.24);
		this.sharedTailGeo = new THREE.BoxGeometry(0.24, 0.12, 1);

		const defaultFaceTex = this.getFaceTexture('normal');

		for (let i = 0; i < size; i++) {
			const group = new THREE.Group();
			group.visible = false;

			const headMat = new THREE.MeshStandardMaterial({
				color: 0xffffff,
				emissive: 0x000000,
				roughness: 0.2,
				metalness: 0.18
			});
			const headMesh = new THREE.Mesh(this.sharedGemGeo, headMat);

			// Glowing neon perimeter edge + technique glyph plane on the front face
			const faceMat = new THREE.MeshBasicMaterial({
				map: defaultFaceTex,
				transparent: true,
				depthWrite: false
			});
			const faceMesh = new THREE.Mesh(this.sharedFaceGeo, faceMat);
			faceMesh.position.z = 0.165;
			headMesh.add(faceMesh);

			// Vertical fret drop stem connecting notehead cleanly to the highway floor
			const stemMat = new THREE.MeshBasicMaterial({
				color: 0xffffff,
				transparent: true,
				opacity: 0.72
			});
			const stemMesh = new THREE.Mesh(this.sharedStemGeo, stemMat);

			const openBarMat = new THREE.MeshStandardMaterial({
				color: 0xffffff,
				emissive: 0x000000,
				roughness: 0.2,
				metalness: 0.22
			});
			const openBarMesh = new THREE.Mesh(this.sharedOpenBarGeo, openBarMat);

			const tailMat = new THREE.MeshBasicMaterial({
				color: 0xffffff,
				transparent: true,
				opacity: 0.75,
				blending: THREE.AdditiveBlending,
				depthWrite: false
			});
			const tailMesh = new THREE.Mesh(this.sharedTailGeo, tailMat);

			group.add(headMesh, stemMesh, openBarMesh, tailMesh);
			this.scene.add(group);

			this.notePool.push({
				group,
				headMesh,
				headMat,
				faceMesh,
				faceMat,
				stemMesh,
				stemMat,
				tailMesh,
				tailMat,
				openBarMesh,
				openBarMat,
				active: false
			});
		}
	}

	private buildChordGatePool(size: number): void {
		this.sharedGatePaneGeo = new THREE.PlaneGeometry(1, 1);
		this.sharedGateRailGeo = new THREE.BoxGeometry(1, 0.08, 0.08);

		for (let i = 0; i < size; i++) {
			const group = new THREE.Group();
			group.visible = false;

			const paneMat = new THREE.MeshBasicMaterial({
				color: 0x38bdf8,
				transparent: true,
				opacity: 0.18,
				side: THREE.DoubleSide,
				blending: THREE.AdditiveBlending,
				depthWrite: false
			});
			const paneMesh = new THREE.Mesh(this.sharedGatePaneGeo, paneMat);

			const railMat = new THREE.MeshBasicMaterial({
				color: 0x67e8f9,
				transparent: true,
				opacity: 0.85
			});
			const topRail = new THREE.Mesh(this.sharedGateRailGeo, railMat);
			const bottomRail = new THREE.Mesh(this.sharedGateRailGeo, railMat);

			const labelMat = new THREE.SpriteMaterial({
				transparent: true,
				depthWrite: false
			});
			const labelSprite = new THREE.Sprite(labelMat);
			labelSprite.scale.set(2.4, 1.2, 1);

			group.add(paneMesh, topRail, bottomRail, labelSprite);
			this.scene.add(group);

			this.chordGatePool.push({
				group,
				paneMesh,
				paneMat,
				topRail,
				bottomRail,
				railMat,
				labelSprite,
				labelMat
			});
		}
	}

	private acquireVisual(noteId: string | number): PooledNoteVisual | null {
		const existing = this.activeNoteMap.get(noteId);
		if (existing) return existing;

		const free = this.notePool.find((v) => !v.active);
		if (!free) return null;
		free.active = true;
		free.group.visible = true;
		this.activeNoteMap.set(noteId, free);
		return free;
	}

	private releaseVisual(noteId: string | number): void {
		const visual = this.activeNoteMap.get(noteId);
		if (!visual) return;
		visual.active = false;
		visual.group.visible = false;
		this.activeNoteMap.delete(noteId);
	}

	render(state: GameState, timeMs: number): void {
		if (!this.initialized) return;

		const deltaMs =
			this.lastRenderTimeMs === null ? 16 : Math.max(0, timeMs - this.lastRenderTimeMs);
		this.lastRenderTimeMs = timeMs;
		this.elapsedSec += deltaMs / 1000;
		this.hitPulse = Math.max(0, this.hitPulse - deltaMs * 0.004);

		this.particleUniforms.uTime.value = this.elapsedSec;
		this.particleUniforms.uPulse.value = this.hitPulse;
		this.particleField.position.x = this.cameraCurrentX;

		for (let i = 0; i < this.stringFlashRemainingMs.length; i++) {
			if (this.stringFlashRemainingMs[i] > 0) {
				this.stringFlashRemainingMs[i] = Math.max(0, this.stringFlashRemainingMs[i] - deltaMs);
			}
			const mat = this.stringMaterials[i];
			mat.emissiveIntensity =
				this.stringFlashRemainingMs[i] > 0 ? 2.2 : this.stringPressed[i] ? 1.15 : 0.55;
		}

		const zSpeedPerMs = 0.026 * this.scrollSpeed;

		const gridSpacing = 9;
		const gridOffset = (Math.max(0, timeMs) * zSpeedPerMs) % gridSpacing;
		for (let i = 0; i < this.beatBars.length; i++) {
			const z = -i * gridSpacing + gridOffset;
			this.beatBars[i].position.z = z;
			const fade = Math.max(0, 1 + z / 95);
			(this.beatBars[i].material as THREE.MeshBasicMaterial).opacity = 0.14 * fade * fade;
		}

		const visibleNotes = collectVisibleNotes(
			state.notes,
			timeMs - GRACE_PAST_MS,
			timeMs + LOOKAHEAD_MS
		);

		// Group simultaneous notes into Chords & detect repeated consecutive chords for Rocksmith transparent gates!
		const chordGroups: {
			timeMs: number;
			notes: EngineNote[];
			signature: string;
			label: string;
			isRepeat: boolean;
		}[] = [];

		for (const note of visibleNotes) {
			if ((note.isHit && note.note_type === 'tap') || note.holdSatisfied) continue;
			const prev = chordGroups[chordGroups.length - 1];
			if (prev && Math.abs(note.time - prev.timeMs) <= CHORD_TIME_WINDOW_MS) {
				prev.notes.push(note);
			} else {
				chordGroups.push({
					timeMs: note.time,
					notes: [note],
					signature: '',
					label: '',
					isRepeat: false
				});
			}
		}

		const repeatSuppressedNoteIds = new Set<string | number>();
		let prevChordSig = '';
		let prevChordTime = -Infinity;
		let gatePoolIdx = 0;

		for (const g of this.chordGatePool) g.group.visible = false;

		for (const grp of chordGroups) {
			if (grp.notes.length < 2) {
				prevChordSig = '';
				continue;
			}
			const sigParts = grp.notes
				.map((n) => `${n.lane}:${n.meta?.fret ?? 0}`)
				.sort();
			grp.signature = sigParts.join('|');
			grp.isRepeat =
				grp.signature === prevChordSig && grp.timeMs - prevChordTime <= REPEAT_CHORD_MAX_GAP_MS;
			const midis = grp.notes
				.map((n) => n.meta?.midi)
				.filter((m): m is number => typeof m === 'number');
			grp.label = detectChordName(midis);

			prevChordSig = grp.signature;
			prevChordTime = grp.timeMs;

			if (grp.isRepeat) {
				for (const n of grp.notes) repeatSuppressedNoteIds.add(n.id);
			}

			// Render Rocksmith transparent chord gate & chord name label
			if (gatePoolIdx < this.chordGatePool.length) {
				const gate = this.chordGatePool[gatePoolIdx++];
				const fretted = grp.notes.map((n) => n.meta?.fret ?? 0).filter((f) => f > 0);
				const minFret = fretted.length > 0 ? Math.min(...fretted) : Math.max(1, this.handAnchorFret);
				const maxFret = fretted.length > 0 ? Math.max(...fretted) : minFret + 2;
				const xA = this.mapX(fretToX(Math.max(0, minFret - 1)));
				const xB = this.mapX(fretToX(Math.min(NUM_FRETS, Math.max(minFret, maxFret))));
				const gateW = Math.max(2.2, Math.abs(xB - xA));
				const gateCenterX = (xA + xB) * 0.5;
				const gateZ = -(grp.timeMs - timeMs) * zSpeedPerMs;
				const gateH = this.numStrings * STRING_SPACING + 0.3;
				const gateCenterY = 0.65 + ((this.numStrings - 1) * STRING_SPACING) / 2;

				gate.group.visible = true;
				gate.group.position.set(gateCenterX, gateCenterY, gateZ);

				const isMuted = grp.notes.every((n) => n.meta?.technique === 'palm_mute');
				gate.paneMesh.scale.set(gateW, gateH, 1);
				gate.paneMat.color.setHex(isMuted ? 0xf97316 : 0x38bdf8);
				gate.paneMat.opacity = grp.isRepeat ? 0.24 : 0.12;

				gate.topRail.scale.set(gateW, 1, 1);
				gate.bottomRail.scale.set(gateW, 1, 1);
				gate.topRail.position.set(0, gateH / 2, 0);
				gate.bottomRail.position.set(0, -gateH / 2, 0);
				gate.railMat.color.setHex(isMuted ? 0xfb923c : 0x67e8f9);
				gate.railMat.opacity = grp.isRepeat ? 0.92 : 0.65;

				// Show floating chord name label on the first strum of each chord!
				if (!grp.isRepeat && grp.label) {
					const tex = this.getChordLabelTexture(grp.label);
					if (tex) {
						gate.labelMat.map = tex;
						gate.labelMat.needsUpdate = true;
						gate.labelSprite.visible = true;
						gate.labelSprite.position.set(-gateW / 2 - 1.35, gateH * 0.15, 0.1);
					} else {
						gate.labelSprite.visible = false;
					}
				} else {
					gate.labelSprite.visible = false;
				}
			}
		}

		const seenIds = new Set<string | number>();
		let fretSumX = 0;
		let fretCount = 0;
		let minUpcomingFret = NUM_FRETS;

		for (let i = 0; i < visibleNotes.length; i++) {
			const note = visibleNotes[i];
			if (
				(note.isHit && note.note_type === 'tap') ||
				note.holdSatisfied ||
				repeatSuppressedNoteIds.has(note.id)
			) {
				this.releaseVisual(note.id);
				continue;
			}

			seenIds.add(note.id);
			const visual = this.acquireVisual(note.id);
			if (!visual) continue;

			const lane = Math.max(0, Math.min(this.numStrings - 1, note.lane));
			const color = note.holdBroken
				? 0x555555
				: GUITAR_STRING_COLORS[lane % GUITAR_STRING_COLORS.length];
			const fret = note.meta?.fret ?? 0;
			const isOpen = fret === 0;
			const technique = note.meta?.technique ?? 'normal';

			let headZ = -(note.time - timeMs) * zSpeedPerMs;
			if (note.isHolding && headZ > 0) headZ = 0;

			const y = this.stringY(lane);
			const x = isOpen ? this.cameraCurrentX : this.mapX(fretCenterX(fret));

			if (!isOpen && note.time >= timeMs - 100 && fretCount < 8) {
				fretSumX += x;
				fretCount++;
				if (fret < minUpcomingFret) minUpcomingFret = fret;
			}

			visual.group.position.set(x, y, headZ);

			if (isOpen) {
				visual.headMesh.visible = false;
				visual.stemMesh.visible = false;
				visual.openBarMesh.visible = true;
				visual.openBarMat.color.setHex(color);
				visual.openBarMat.emissive.setHex(color);
				visual.openBarMat.emissiveIntensity = 0.88;
			} else {
				visual.openBarMesh.visible = false;
				visual.headMesh.visible = true;
				visual.stemMesh.visible = true;

				const fretWidth = Math.max(0.75, (fretToX(fret) - fretToX(fret - 1)) * 0.72);
				const nearStrike = Math.max(0, 1 - Math.abs(headZ) / 7);
				const pop = 1 + nearStrike * 0.14;
				visual.headMesh.scale.set(fretWidth * pop, pop, pop);
				visual.headMat.color.setHex(color);
				visual.headMat.emissive.setHex(color);
				visual.headMat.emissiveIntensity = 0.65 + nearStrike * 0.35;

				// Apply glowing neon rim + technique glyph front-face texture
				const faceTex = this.getFaceTexture(technique);
				if (faceTex && visual.faceMat.map !== faceTex) {
					visual.faceMat.map = faceTex;
					visual.faceMat.needsUpdate = true;
				}

				// Vertical drop stem down to highway floor (y = 0.1)
				const stemLen = Math.max(0.1, y - 0.1);
				visual.stemMesh.scale.set(1, stemLen, 1);
				visual.stemMesh.position.set(0, -stemLen / 2, 0);
				visual.stemMat.color.setHex(color);
			}

			const duration = note.duration ?? 0;
			if (note.note_type === 'hold' && duration > 0) {
				const tailZ = -(note.time + duration - timeMs) * zSpeedPerMs;
				const length = Math.max(0, headZ - tailZ);
				if (length > 0.05) {
					visual.tailMesh.visible = true;
					visual.tailMesh.scale.set(1, 1, length);
					visual.tailMesh.position.set(0, 0, -length / 2);
					visual.tailMat.color.setHex(color);
					visual.tailMat.opacity = note.holdBroken ? 0.25 : 0.78;
				} else {
					visual.tailMesh.visible = false;
				}
			} else {
				visual.tailMesh.visible = false;
			}
		}

		for (const id of Array.from(this.activeNoteMap.keys())) {
			if (!seenIds.has(id)) {
				this.releaseVisual(id);
			}
		}

		if (fretCount > 0) {
			this.cameraTargetX = fretSumX / fretCount;
			this.handAnchorFret = Math.max(1, Math.min(NUM_FRETS - 3, minUpcomingFret));
		}

		const leftX = this.mapX(fretToX(this.handAnchorFret - 1));
		const rightX = this.mapX(fretToX(this.handAnchorFret + 3));
		const zoneCenter = (leftX + rightX) * 0.5;
		const zoneWidth = Math.max(1, Math.abs(rightX - leftX));

		this.handZoneHighlight.position.x += (zoneCenter - this.handZoneHighlight.position.x) * 0.14;
		this.handZoneHighlight.scale.x += (zoneWidth - this.handZoneHighlight.scale.x) * 0.14;
		this.handLeftTick.position.x += (leftX - this.handLeftTick.position.x) * 0.14;
		this.handRightTick.position.x += (rightX - this.handRightTick.position.x) * 0.14;

		const lerpFactor = Math.min(1, deltaMs * 0.006);
		this.cameraCurrentX += (this.cameraTargetX - this.cameraCurrentX) * lerpFactor;
		this.camera.position.x = this.cameraCurrentX;
		this.camera.lookAt(this.cameraCurrentX, 3.3, -28);

		this.renderer.render(this.scene, this.camera);
	}

	resize(width: number, height: number): void {
		if (!this.initialized) return;
		const w = Math.max(1, width);
		const h = Math.max(1, height);
		this.camera.aspect = w / h;
		this.camera.updateProjectionMatrix();
		this.renderer.setSize(w, h);
		this.metrics = computeHighwayMetrics(this.numStrings, w, h, this.skin);
		this.notifyMetricsListeners();
	}

	handleResize(): void {
		this.resize(this.opts.container.clientWidth, this.opts.container.clientHeight);
	}

	getMetrics(): HighwayMetrics {
		return this.metrics;
	}

	onMetricsChange(cb: (metrics: HighwayMetrics) => void): () => void {
		this.metricsListeners.add(cb);
		return () => this.metricsListeners.delete(cb);
	}

	private notifyMetricsListeners(): void {
		for (const cb of this.metricsListeners) cb(this.metrics);
	}

	flashLane(lane: number): void {
		if (lane >= 0 && lane < this.stringFlashRemainingMs.length) {
			this.stringFlashRemainingMs[lane] = 160;
		}
		this.hitPulse = 1.0;
	}

	setLanePressed(lane: number, pressed: boolean): void {
		if (lane >= 0 && lane < this.stringPressed.length) {
			this.stringPressed[lane] = pressed;
		}
	}

	showJudgment(_lane: number, _judgment: string): void {}

	setTimeProjection(_projection: TimeProjection, _isEditorMode?: boolean): void {
		void createGameplayProjection;
	}

	destroy(): void {
		if (!this.initialized) return;
		this.activeNoteMap.clear();
		this.metricsListeners.clear();
		this.sharedGemGeo?.dispose();
		this.sharedFaceGeo?.dispose();
		this.sharedStemGeo?.dispose();
		this.sharedOpenBarGeo?.dispose();
		this.sharedTailGeo?.dispose();
		this.sharedGatePaneGeo?.dispose();
		this.sharedGateRailGeo?.dispose();
		this.particleField?.geometry.dispose();
		(this.particleField?.material as THREE.Material | undefined)?.dispose();
		for (const sm of this.shaderMaterials) sm.dispose();
		this.shaderMaterials = [];
		for (const tex of this.fretNumberTextures) tex.dispose();
		this.fretNumberTextures = [];
		for (const tex of this.faceTextures.values()) tex.dispose();
		this.faceTextures.clear();
		for (const tex of this.chordLabelTextures.values()) tex.dispose();
		this.chordLabelTextures.clear();
		for (const v of this.notePool) {
			v.headMat.dispose();
			v.faceMat.dispose();
			v.stemMat.dispose();
			v.tailMat.dispose();
			v.openBarMat.dispose();
		}
		this.notePool = [];
		for (const g of this.chordGatePool) {
			g.paneMat.dispose();
			g.railMat.dispose();
			g.labelMat.dispose();
		}
		this.chordGatePool = [];
		for (const m of this.stringMeshes) m.geometry.dispose();
		for (const mat of this.stringMaterials) mat.dispose();
		this.renderer.domElement.parentElement?.removeChild(this.renderer.domElement);
		this.renderer.dispose();
		this.initialized = false;
	}
}
