export type ToneStage = 'pre' | 'amp' | 'loop' | 'cab' | 'rack';

export type ToneLayout = 'series' | 'dual_amp' | 'parallel_wet_dry';

export type ToneNodeType =
	| 'noise_gate'
	| 'compressor'
	| 'overdrive'
	| 'fuzz'
	| 'auto_wah'
	| 'bitcrusher'
	| 'amp_head'
	| 'chorus'
	| 'phaser'
	| 'flanger'
	| 'ring_mod'
	| 'delay'
	| 'ping_pong_delay'
	| 'tremolo'
	| 'cabinet'
	| 'reverb'
	| 'graphic_eq'
	| 'stereo_widener'
	| 'limiter';

export type AmpVoicing = 'clean' | 'crunch' | 'high_gain' | 'bass';
export type CabinetIrType = '1x12_open' | '2x12_british' | '4x12_v30' | '4x10_bass' | 'custom';
export type ReverbIrType = 'spring' | 'hall' | 'shimmer';

export interface ToneNodeConfig {
	id: string;
	type: ToneNodeType;
	stage: ToneStage;
	label?: string;
	bypassed: boolean;
	/** Used in dual_amp layout for amp/cab split ('A' = Left, 'B' = Right) */
	channel?: 'A' | 'B';
	params: Record<string, number | string>;
}

export interface TonePreset {
	id: string;
	name: string;
	description?: string;
	category?: string;
	layout: ToneLayout;
	/** Dry/Wet balance used in parallel_wet_dry layout (0 = dry, 1 = wet) */
	wetDryMix?: number;
	nodes: ToneNodeConfig[];
	isFactory?: boolean;
}

export interface IToneNode {
	readonly config: ToneNodeConfig;
	readonly input: AudioNode;
	readonly output: AudioNode;
	setParam(key: string, value: number | string): void;
	setBypassed(bypassed: boolean): void;
	dispose(): void;
}

export interface ToneParamDescriptor {
	key: string;
	label: string;
	kind: 'range' | 'select';
	min?: number;
	max?: number;
	step?: number;
	unit?: string;
	options?: { value: string; label: string }[];
	defaultValue: number | string;
}

export interface ToneNodeDefinition {
	type: ToneNodeType;
	stage: ToneStage;
	name: string;
	shortName: string;
	accent: string;
	params: ToneParamDescriptor[];
}

export const TONE_STAGES: { id: ToneStage; label: string; subtitle: string }[] = [
	{ id: 'pre', label: 'PRE', subtitle: 'Dynamics & Drive' },
	{ id: 'amp', label: 'AMP', subtitle: 'Preamp & Tone Stack' },
	{ id: 'loop', label: 'LOOP', subtitle: 'Modulation & Delay' },
	{ id: 'cab', label: 'CAB', subtitle: 'Speaker IR & Mic' },
	{ id: 'rack', label: 'RACK', subtitle: 'Reverb, EQ & Limiter' }
];

export const TONE_NODE_DEFINITIONS: Record<ToneNodeType, ToneNodeDefinition> = {
	noise_gate: {
		type: 'noise_gate',
		stage: 'pre',
		name: 'Studio Noise Gate',
		shortName: 'GATE',
		accent: '#10b981',
		params: [
			{
				key: 'threshold',
				label: 'Threshold',
				kind: 'range',
				min: -80,
				max: -10,
				step: 1,
				unit: 'dB',
				defaultValue: -48
			},
			{
				key: 'attack',
				label: 'Attack',
				kind: 'range',
				min: 0.001,
				max: 0.03,
				step: 0.001,
				unit: 's',
				defaultValue: 0.003
			},
			{
				key: 'hold',
				label: 'Hold',
				kind: 'range',
				min: 0.01,
				max: 0.25,
				step: 0.01,
				unit: 's',
				defaultValue: 0.05
			},
			{
				key: 'release',
				label: 'Release',
				kind: 'range',
				min: 0.02,
				max: 0.5,
				step: 0.01,
				unit: 's',
				defaultValue: 0.1
			}
		]
	},
	compressor: {
		type: 'compressor',
		stage: 'pre',
		name: 'Studio Comp',
		shortName: 'COMP',
		accent: '#06b6d4',
		params: [
			{
				key: 'threshold',
				label: 'Threshold',
				kind: 'range',
				min: -50,
				max: 0,
				step: 1,
				unit: 'dB',
				defaultValue: -22
			},
			{
				key: 'ratio',
				label: 'Ratio',
				kind: 'range',
				min: 1,
				max: 16,
				step: 0.5,
				unit: ':1',
				defaultValue: 4
			},
			{
				key: 'attack',
				label: 'Attack',
				kind: 'range',
				min: 0.002,
				max: 0.1,
				step: 0.002,
				unit: 's',
				defaultValue: 0.01
			},
			{
				key: 'makeup',
				label: 'Makeup',
				kind: 'range',
				min: 0.5,
				max: 3.0,
				step: 0.05,
				unit: 'x',
				defaultValue: 1.25
			}
		]
	},
	overdrive: {
		type: 'overdrive',
		stage: 'pre',
		name: 'Tube Screamer',
		shortName: 'DRIVE',
		accent: '#22c55e',
		params: [
			{ key: 'drive', label: 'Drive', kind: 'range', min: 0, max: 1, step: 0.01, defaultValue: 0.45 },
			{
				key: 'tone',
				label: 'Tone',
				kind: 'range',
				min: 800,
				max: 6500,
				step: 50,
				unit: 'Hz',
				defaultValue: 3200
			},
			{ key: 'level', label: 'Level', kind: 'range', min: 0.1, max: 2.0, step: 0.05, defaultValue: 1.0 }
		]
	},
	fuzz: {
		type: 'fuzz',
		stage: 'pre',
		name: 'Muff Fuzz',
		shortName: 'FUZZ',
		accent: '#f97316',
		params: [
			{ key: 'drive', label: 'Sustain', kind: 'range', min: 0, max: 1, step: 0.01, defaultValue: 0.7 },
			{
				key: 'tone',
				label: 'Tone',
				kind: 'range',
				min: 600,
				max: 5500,
				step: 50,
				unit: 'Hz',
				defaultValue: 2400
			},
			{ key: 'level', label: 'Level', kind: 'range', min: 0.1, max: 2.0, step: 0.05, defaultValue: 0.9 }
		]
	},
	auto_wah: {
		type: 'auto_wah',
		stage: 'pre',
		name: 'Auto-Wah',
		shortName: 'WAH',
		accent: '#eab308',
		params: [
			{
				key: 'rate',
				label: 'Rate',
				kind: 'range',
				min: 0.2,
				max: 8,
				step: 0.1,
				unit: 'Hz',
				defaultValue: 1.8
			},
			{
				key: 'depth',
				label: 'Depth',
				kind: 'range',
				min: 100,
				max: 2400,
				step: 25,
				unit: 'Hz',
				defaultValue: 900
			},
			{ key: 'q', label: 'Resonance', kind: 'range', min: 1, max: 12, step: 0.5, defaultValue: 4.5 }
		]
	},
	bitcrusher: {
		type: 'bitcrusher',
		stage: 'pre',
		name: 'Lo-Fi Bitcrusher',
		shortName: 'CRUSH',
		accent: '#a3e635',
		params: [
			{ key: 'bits', label: 'Bit Depth', kind: 'range', min: 2, max: 12, step: 0.5, unit: 'b', defaultValue: 5.5 },
			{
				key: 'tone',
				label: 'Filter',
				kind: 'range',
				min: 900,
				max: 8500,
				step: 100,
				unit: 'Hz',
				defaultValue: 3800
			},
			{ key: 'mix', label: 'Mix', kind: 'range', min: 0, max: 1, step: 0.02, defaultValue: 0.65 }
		]
	},
	amp_head: {
		type: 'amp_head',
		stage: 'amp',
		name: 'Tube Amp Head',
		shortName: 'AMP',
		accent: '#ef4444',
		params: [
			{
				key: 'voicing',
				label: 'Voicing',
				kind: 'select',
				options: [
					{ value: 'clean', label: 'Clean Twin' },
					{ value: 'crunch', label: 'British Crunch' },
					{ value: 'high_gain', label: 'Modern High-Gain' },
					{ value: 'bass', label: 'SVT Bass' }
				],
				defaultValue: 'clean'
			},
			{ key: 'gain', label: 'Gain', kind: 'range', min: 0, max: 1, step: 0.01, defaultValue: 0.35 },
			{ key: 'bass', label: 'Bass', kind: 'range', min: -12, max: 12, step: 0.5, unit: 'dB', defaultValue: 1 },
			{ key: 'mid', label: 'Mid', kind: 'range', min: -12, max: 12, step: 0.5, unit: 'dB', defaultValue: 0 },
			{
				key: 'treble',
				label: 'Treble',
				kind: 'range',
				min: -12,
				max: 12,
				step: 0.5,
				unit: 'dB',
				defaultValue: 2
			},
			{
				key: 'presence',
				label: 'Presence',
				kind: 'range',
				min: -10,
				max: 10,
				step: 0.5,
				unit: 'dB',
				defaultValue: 1
			},
			{ key: 'master', label: 'Master', kind: 'range', min: 0.1, max: 2.0, step: 0.05, defaultValue: 0.9 }
		]
	},
	chorus: {
		type: 'chorus',
		stage: 'loop',
		name: 'Dimension Chorus',
		shortName: 'CHORUS',
		accent: '#3b82f6',
		params: [
			{
				key: 'rate',
				label: 'Rate',
				kind: 'range',
				min: 0.1,
				max: 5,
				step: 0.05,
				unit: 'Hz',
				defaultValue: 0.85
			},
			{
				key: 'depth',
				label: 'Depth',
				kind: 'range',
				min: 0.0005,
				max: 0.008,
				step: 0.0005,
				unit: 's',
				defaultValue: 0.003
			},
			{ key: 'mix', label: 'Mix', kind: 'range', min: 0, max: 1, step: 0.02, defaultValue: 0.38 }
		]
	},
	phaser: {
		type: 'phaser',
		stage: 'loop',
		name: 'Analog Phaser',
		shortName: 'PHASE',
		accent: '#f43f5e',
		params: [
			{ key: 'rate', label: 'Rate', kind: 'range', min: 0.1, max: 6, step: 0.05, unit: 'Hz', defaultValue: 0.65 },
			{ key: 'depth', label: 'Depth', kind: 'range', min: 100, max: 1600, step: 25, unit: 'Hz', defaultValue: 850 },
			{ key: 'feedback', label: 'Resonance', kind: 'range', min: 0, max: 0.78, step: 0.02, defaultValue: 0.45 },
			{ key: 'mix', label: 'Mix', kind: 'range', min: 0, max: 1, step: 0.02, defaultValue: 0.5 }
		]
	},
	flanger: {
		type: 'flanger',
		stage: 'loop',
		name: 'Jet Flanger',
		shortName: 'FLANG',
		accent: '#06b6d4',
		params: [
			{ key: 'rate', label: 'Rate', kind: 'range', min: 0.08, max: 4, step: 0.04, unit: 'Hz', defaultValue: 0.4 },
			{ key: 'depth', label: 'Sweep', kind: 'range', min: 0.0005, max: 0.005, step: 0.0002, unit: 's', defaultValue: 0.0028 },
			{ key: 'feedback', label: 'Jet', kind: 'range', min: -0.75, max: 0.78, step: 0.03, defaultValue: 0.52 },
			{ key: 'mix', label: 'Mix', kind: 'range', min: 0, max: 1, step: 0.02, defaultValue: 0.48 }
		]
	},
	ring_mod: {
		type: 'ring_mod',
		stage: 'loop',
		name: 'Cosmic Ring Mod',
		shortName: 'RING',
		accent: '#d946ef',
		params: [
			{ key: 'freq', label: 'Carrier', kind: 'range', min: 30, max: 1200, step: 5, unit: 'Hz', defaultValue: 220 },
			{ key: 'mix', label: 'Mix', kind: 'range', min: 0, max: 1, step: 0.02, defaultValue: 0.45 }
		]
	},
	ping_pong_delay: {
		type: 'ping_pong_delay',
		stage: 'loop',
		name: 'Stereo Ping-Pong',
		shortName: 'PPONG',
		accent: '#c084fc',
		params: [
			{ key: 'time', label: 'Time', kind: 'range', min: 0.08, max: 1.0, step: 0.01, unit: 's', defaultValue: 0.36 },
			{ key: 'feedback', label: 'Feedback', kind: 'range', min: 0, max: 0.82, step: 0.02, defaultValue: 0.45 },
			{ key: 'damping', label: 'Damping', kind: 'range', min: 800, max: 8000, step: 100, unit: 'Hz', defaultValue: 3400 },
			{ key: 'mix', label: 'Mix', kind: 'range', min: 0, max: 1, step: 0.02, defaultValue: 0.34 }
		]
	},
	delay: {
		type: 'delay',
		stage: 'loop',
		name: 'Analog Delay',
		shortName: 'DELAY',
		accent: '#8b5cf6',
		params: [
			{
				key: 'time',
				label: 'Time',
				kind: 'range',
				min: 0.06,
				max: 1.0,
				step: 0.01,
				unit: 's',
				defaultValue: 0.34
			},
			{
				key: 'feedback',
				label: 'Feedback',
				kind: 'range',
				min: 0,
				max: 0.85,
				step: 0.02,
				defaultValue: 0.35
			},
			{
				key: 'damping',
				label: 'Damping',
				kind: 'range',
				min: 800,
				max: 8000,
				step: 100,
				unit: 'Hz',
				defaultValue: 3000
			},
			{ key: 'mix', label: 'Mix', kind: 'range', min: 0, max: 1, step: 0.02, defaultValue: 0.28 }
		]
	},
	tremolo: {
		type: 'tremolo',
		stage: 'loop',
		name: 'Opto Tremolo',
		shortName: 'TREM',
		accent: '#ec4899',
		params: [
			{
				key: 'rate',
				label: 'Rate',
				kind: 'range',
				min: 0.5,
				max: 12,
				step: 0.1,
				unit: 'Hz',
				defaultValue: 4.5
			},
			{ key: 'depth', label: 'Depth', kind: 'range', min: 0, max: 1, step: 0.02, defaultValue: 0.5 }
		]
	},
	cabinet: {
		type: 'cabinet',
		stage: 'cab',
		name: 'Cabinet IR',
		shortName: 'CAB',
		accent: '#f59e0b',
		params: [
			{
				key: 'irType',
				label: 'Cabinet',
				kind: 'select',
				options: [
					{ value: '1x12_open', label: '1×12 Open-Back' },
					{ value: '2x12_british', label: '2×12 British' },
					{ value: '4x12_v30', label: '4×12 Metal V30' },
					{ value: '4x10_bass', label: '4×10 Bass' }
				],
				defaultValue: '2x12_british'
			},
			{
				key: 'warmth',
				label: 'Mic Warmth',
				kind: 'range',
				min: 2200,
				max: 10000,
				step: 100,
				unit: 'Hz',
				defaultValue: 5800
			},
			{ key: 'level', label: 'Output', kind: 'range', min: 0.2, max: 2.0, step: 0.05, defaultValue: 1.0 }
		]
	},
	reverb: {
		type: 'reverb',
		stage: 'rack',
		name: 'Convolution Reverb',
		shortName: 'VERB',
		accent: '#6366f1',
		params: [
			{
				key: 'irType',
				label: 'Space',
				kind: 'select',
				options: [
					{ value: 'spring', label: 'Spring Tank' },
					{ value: 'hall', label: 'Concert Hall' },
					{ value: 'shimmer', label: 'Ambient Shimmer' }
				],
				defaultValue: 'hall'
			},
			{ key: 'mix', label: 'Mix', kind: 'range', min: 0, max: 1, step: 0.02, defaultValue: 0.25 }
		]
	},
	graphic_eq: {
		type: 'graphic_eq',
		stage: 'rack',
		name: '5-Band Graphic EQ',
		shortName: 'EQ',
		accent: '#14b8a6',
		params: [
			{ key: 'b100', label: '100 Hz', kind: 'range', min: -12, max: 12, step: 0.5, unit: 'dB', defaultValue: 0 },
			{ key: 'b320', label: '320 Hz', kind: 'range', min: -12, max: 12, step: 0.5, unit: 'dB', defaultValue: 0 },
			{ key: 'b800', label: '800 Hz', kind: 'range', min: -12, max: 12, step: 0.5, unit: 'dB', defaultValue: 0 },
			{
				key: 'b2400',
				label: '2.4 kHz',
				kind: 'range',
				min: -12,
				max: 12,
				step: 0.5,
				unit: 'dB',
				defaultValue: 0
			},
			{ key: 'b6000', label: '6 kHz', kind: 'range', min: -12, max: 12, step: 0.5, unit: 'dB', defaultValue: 0 }
		]
	},
	stereo_widener: {
		type: 'stereo_widener',
		stage: 'rack',
		name: 'Haas Stereo Widener',
		shortName: 'WIDE',
		accent: '#38bdf8',
		params: [
			{ key: 'width', label: 'Width', kind: 'range', min: 0, max: 0.022, step: 0.001, unit: 's', defaultValue: 0.012 },
			{ key: 'air', label: 'Air', kind: 'range', min: -4, max: 6, step: 0.5, unit: 'dB', defaultValue: 1.5 }
		]
	},
	limiter: {
		type: 'limiter',
		stage: 'rack',
		name: 'Output Limiter',
		shortName: 'LIMIT',
		accent: '#10b981',
		params: [
			{
				key: 'ceiling',
				label: 'Ceiling',
				kind: 'range',
				min: -12,
				max: -0.5,
				step: 0.5,
				unit: 'dB',
				defaultValue: -1.5
			}
		]
	}
};
