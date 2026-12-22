import { cloneTonePreset } from './ToneChain';
import {
	TONE_NODE_DEFINITIONS,
	type ToneLayout,
	type ToneNodeConfig,
	type ToneNodeType,
	type TonePreset,
	type ToneStage
} from './types';

let nodeCounter = 1;

export function createDefaultNodeConfig(
	type: ToneNodeType,
	stage?: ToneStage,
	channel?: 'A' | 'B'
): ToneNodeConfig {
	const def = TONE_NODE_DEFINITIONS[type];
	const params: Record<string, number | string> = {};
	for (const p of def.params) {
		params[p.key] = p.defaultValue;
	}
	return {
		id: `${type}_${Date.now().toString(36)}_${nodeCounter++}`,
		type,
		stage: stage ?? def.stage,
		label: def.name,
		bypassed: false,
		...(channel ? { channel } : {}),
		params
	};
}

export const FACTORY_TONE_PRESETS: TonePreset[] = [
	{
		id: 'crystal_twin_clean',
		name: 'Crystal Twin Clean',
		description: 'Sparkling American clean headroom with subtle compression and hall shimmer.',
		category: 'Clean',
		layout: 'series',
		isFactory: true,
		nodes: [
			{
				id: 'clean_comp',
				type: 'compressor',
				stage: 'pre',
				label: 'Studio Comp',
				bypassed: false,
				params: { threshold: -24, ratio: 3.5, attack: 0.012, makeup: 1.25 }
			},
			{
				id: 'clean_amp',
				type: 'amp_head',
				stage: 'amp',
				label: 'Twin Clean Head',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'clean',
					gain: 0.22,
					bass: 1.5,
					mid: -1,
					treble: 3,
					presence: 2,
					master: 0.95
				}
			},
			{
				id: 'clean_chorus',
				type: 'chorus',
				stage: 'loop',
				label: 'Dimension Chorus',
				bypassed: false,
				params: { rate: 0.7, depth: 0.0025, mix: 0.28 }
			},
			{
				id: 'clean_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '1×12 Open-Back',
				bypassed: false,
				channel: 'A',
				params: { irType: '1x12_open', warmth: 6800, level: 1.0 }
			},
			{
				id: 'clean_verb',
				type: 'reverb',
				stage: 'rack',
				label: 'Spring Tank',
				bypassed: false,
				params: { irType: 'spring', mix: 0.24 }
			},
			{
				id: 'clean_lim',
				type: 'limiter',
				stage: 'rack',
				label: 'Output Limiter',
				bypassed: false,
				params: { ceiling: -1.5 }
			}
		]
	},
	{
		id: 'bluesy_tube_screamer',
		name: 'Bluesy Tube Screamer',
		description: 'Warm mid-humped overdrive pushing a responsive edge-of-breakup British amp.',
		category: 'Blues',
		layout: 'series',
		isFactory: true,
		nodes: [
			{
				id: 'blues_od',
				type: 'overdrive',
				stage: 'pre',
				label: 'Tube Screamer',
				bypassed: false,
				params: { drive: 0.42, tone: 3100, level: 1.15 }
			},
			{
				id: 'blues_amp',
				type: 'amp_head',
				stage: 'amp',
				label: 'British Crunch',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'crunch',
					gain: 0.48,
					bass: 1,
					mid: 2.5,
					treble: 2,
					presence: 1.5,
					master: 0.9
				}
			},
			{
				id: 'blues_delay',
				type: 'delay',
				stage: 'loop',
				label: 'Slapback Delay',
				bypassed: false,
				params: { time: 0.16, feedback: 0.22, damping: 2800, mix: 0.18 }
			},
			{
				id: 'blues_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '2×12 British',
				bypassed: false,
				channel: 'A',
				params: { irType: '2x12_british', warmth: 5600, level: 1.0 }
			},
			{
				id: 'blues_verb',
				type: 'reverb',
				stage: 'rack',
				label: 'Spring Reverb',
				bypassed: false,
				params: { irType: 'spring', mix: 0.22 }
			}
		]
	},
	{
		id: '90s_grunge_overdrive',
		name: '90s Grunge Overdrive',
		description: 'Thick Seattle fuzz-driven crunch with dual-amp stereo width.',
		category: 'Rock',
		layout: 'dual_amp',
		isFactory: true,
		nodes: [
			{
				id: 'grunge_gate',
				type: 'noise_gate',
				stage: 'pre',
				label: 'Noise Gate',
				bypassed: false,
				params: { threshold: -46, release: 0.08 }
			},
			{
				id: 'grunge_fuzz',
				type: 'fuzz',
				stage: 'pre',
				label: 'Muff Fuzz',
				bypassed: false,
				params: { drive: 0.62, tone: 2500, level: 0.95 }
			},
			{
				id: 'grunge_amp_a',
				type: 'amp_head',
				stage: 'amp',
				label: 'Amp A (Crunch)',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'crunch',
					gain: 0.68,
					bass: 2.5,
					mid: 1,
					treble: 2.5,
					presence: 2,
					master: 0.85
				}
			},
			{
				id: 'grunge_amp_b',
				type: 'amp_head',
				stage: 'amp',
				label: 'Amp B (Clean Grit)',
				bypassed: false,
				channel: 'B',
				params: {
					voicing: 'clean',
					gain: 0.45,
					bass: 3,
					mid: 2,
					treble: 1.5,
					presence: 1,
					master: 0.85
				}
			},
			{
				id: 'grunge_chorus',
				type: 'chorus',
				stage: 'loop',
				label: 'Small Clone Chorus',
				bypassed: false,
				params: { rate: 1.1, depth: 0.004, mix: 0.32 }
			},
			{
				id: 'grunge_cab_a',
				type: 'cabinet',
				stage: 'cab',
				label: 'Cab A (4×12 V30)',
				bypassed: false,
				channel: 'A',
				params: { irType: '4x12_v30', warmth: 5200, level: 1.0 }
			},
			{
				id: 'grunge_cab_b',
				type: 'cabinet',
				stage: 'cab',
				label: 'Cab B (2×12 Brit)',
				bypassed: false,
				channel: 'B',
				params: { irType: '2x12_british', warmth: 5800, level: 0.95 }
			},
			{
				id: 'grunge_lim',
				type: 'limiter',
				stage: 'rack',
				label: 'Output Limiter',
				bypassed: false,
				params: { ceiling: -1.5 }
			}
		]
	},
	{
		id: 'modern_high_gain_metal',
		name: 'Modern High-Gain Metal',
		description: 'Tight noise-gated boost into a scooped high-gain head and 4×12 V30 cabinet.',
		category: 'Metal',
		layout: 'series',
		isFactory: true,
		nodes: [
			{
				id: 'metal_gate',
				type: 'noise_gate',
				stage: 'pre',
				label: 'Tight Gate',
				bypassed: false,
				params: { threshold: -40, release: 0.04 }
			},
			{
				id: 'metal_od',
				type: 'overdrive',
				stage: 'pre',
				label: 'Tight Boost',
				bypassed: false,
				params: { drive: 0.18, tone: 4200, level: 1.35 }
			},
			{
				id: 'metal_amp',
				type: 'amp_head',
				stage: 'amp',
				label: 'Modern High-Gain',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'high_gain',
					gain: 0.82,
					bass: 3,
					mid: -3,
					treble: 4,
					presence: 3.5,
					master: 0.8
				}
			},
			{
				id: 'metal_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '4×12 Metal V30',
				bypassed: false,
				channel: 'A',
				params: { irType: '4x12_v30', warmth: 5400, level: 1.0 }
			},
			{
				id: 'metal_eq',
				type: 'graphic_eq',
				stage: 'rack',
				label: '5-Band Scoop EQ',
				bypassed: false,
				params: { b100: 2.5, b320: -1.5, b800: -2.5, b2400: 2.0, b6000: 1.5 }
			},
			{
				id: 'metal_lim',
				type: 'limiter',
				stage: 'rack',
				label: 'Output Limiter',
				bypassed: false,
				params: { ceiling: -1.0 }
			}
		]
	},
	{
		id: 'ambient_shoegaze_shimmer',
		name: 'Ambient Shoegaze Shimmer',
		description: 'Lush parallel wet/dry wash with stereo chorus, dotted-eighth delay, and shimmer reverb.',
		category: 'Ambient',
		layout: 'parallel_wet_dry',
		wetDryMix: 0.62,
		isFactory: true,
		nodes: [
			{
				id: 'amb_comp',
				type: 'compressor',
				stage: 'pre',
				label: 'Sustain Comp',
				bypassed: false,
				params: { threshold: -28, ratio: 5, attack: 0.008, makeup: 1.35 }
			},
			{
				id: 'amb_amp',
				type: 'amp_head',
				stage: 'amp',
				label: 'Clean Twin',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'clean',
					gain: 0.28,
					bass: 1,
					mid: 0.5,
					treble: 3,
					presence: 2.5,
					master: 0.9
				}
			},
			{
				id: 'amb_chorus',
				type: 'chorus',
				stage: 'loop',
				label: 'Stereo Chorus',
				bypassed: false,
				params: { rate: 0.55, depth: 0.0045, mix: 0.45 }
			},
			{
				id: 'amb_delay',
				type: 'delay',
				stage: 'loop',
				label: 'Ambient Delay',
				bypassed: false,
				params: { time: 0.42, feedback: 0.52, damping: 3600, mix: 0.45 }
			},
			{
				id: 'amb_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '1×12 Open-Back',
				bypassed: false,
				channel: 'A',
				params: { irType: '1x12_open', warmth: 7200, level: 1.0 }
			},
			{
				id: 'amb_verb',
				type: 'reverb',
				stage: 'rack',
				label: 'Shimmer Space',
				bypassed: false,
				params: { irType: 'shimmer', mix: 0.58 }
			}
		]
	},
	{
		id: 'punchy_bass',
		name: 'Punchy Bass',
		description: 'Focused low-end compression into an SVT bass head and 4×10 cabinet.',
		category: 'Bass',
		layout: 'series',
		isFactory: true,
		nodes: [
			{
				id: 'bass_comp',
				type: 'compressor',
				stage: 'pre',
				label: 'Bass Opto Comp',
				bypassed: false,
				params: { threshold: -26, ratio: 6, attack: 0.015, makeup: 1.4 }
			},
			{
				id: 'bass_amp',
				type: 'amp_head',
				stage: 'amp',
				label: 'SVT Bass Head',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'bass',
					gain: 0.36,
					bass: 4,
					mid: 1.5,
					treble: 1,
					presence: 0.5,
					master: 0.95
				}
			},
			{
				id: 'bass_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '4×10 Bass Cab',
				bypassed: false,
				channel: 'A',
				params: { irType: '4x10_bass', warmth: 4200, level: 1.05 }
			},
			{
				id: 'bass_lim',
				type: 'limiter',
				stage: 'rack',
				label: 'Output Limiter',
				bypassed: false,
				params: { ceiling: -1.0 }
			}
		]
	},
	{
		id: 'boutique_edge_breakup',
		name: 'Boutique Edge of Breakup',
		description: 'Touch-sensitive chimey clean that blooms into warm tube grit when you dig in.',
		category: 'Clean',
		layout: 'series',
		isFactory: true,
		nodes: [
			{
				id: 'edge_gate',
				type: 'noise_gate',
				stage: 'pre',
				label: 'Studio Noise Gate',
				bypassed: false,
				params: { threshold: -56, attack: 0.004, hold: 0.08, release: 0.14 }
			},
			{
				id: 'edge_comp',
				type: 'compressor',
				stage: 'pre',
				label: 'Dynamic Comp',
				bypassed: false,
				params: { threshold: -26, ratio: 2.5, attack: 0.018, makeup: 1.15 }
			},
			{
				id: 'edge_amp',
				type: 'amp_head',
				stage: 'amp',
				label: 'Boutique Clean',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'clean',
					gain: 0.56,
					bass: 1.5,
					mid: 1.5,
					treble: 2.5,
					presence: 2,
					master: 0.92
				}
			},
			{
				id: 'edge_trem',
				type: 'tremolo',
				stage: 'loop',
				label: 'Opto Tremolo',
				bypassed: true,
				params: { rate: 4.2, depth: 0.42 }
			},
			{
				id: 'edge_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '2×12 British',
				bypassed: false,
				channel: 'A',
				params: { irType: '2x12_british', warmth: 6200, level: 1.0 }
			},
			{
				id: 'edge_verb',
				type: 'reverb',
				stage: 'rack',
				label: 'Spring Tank',
				bypassed: false,
				params: { irType: 'spring', mix: 0.2 }
			}
		]
	},
	{
		id: 'texas_srv_lead',
		name: 'Texas Blues Lead',
		description: 'Fat pushed Tube Screamer into a cranked open-back combo with vocal midrange punch.',
		category: 'Blues',
		layout: 'series',
		isFactory: true,
		nodes: [
			{
				id: 'srv_gate',
				type: 'noise_gate',
				stage: 'pre',
				label: 'Studio Noise Gate',
				bypassed: false,
				params: { threshold: -52, attack: 0.003, hold: 0.07, release: 0.12 }
			},
			{
				id: 'srv_od',
				type: 'overdrive',
				stage: 'pre',
				label: 'Tube Screamer',
				bypassed: false,
				params: { drive: 0.54, tone: 3400, level: 1.3 }
			},
			{
				id: 'srv_amp',
				type: 'amp_head',
				stage: 'amp',
				label: 'Hot Twin Crunch',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'crunch',
					gain: 0.55,
					bass: 2.0,
					mid: 3.5,
					treble: 2.5,
					presence: 2.0,
					master: 0.9
				}
			},
			{
				id: 'srv_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '1×12 Open-Back',
				bypassed: false,
				channel: 'A',
				params: { irType: '1x12_open', warmth: 5900, level: 1.0 }
			},
			{
				id: 'srv_verb',
				type: 'reverb',
				stage: 'rack',
				label: 'Concert Hall',
				bypassed: false,
				params: { irType: 'hall', mix: 0.22 }
			},
			{
				id: 'srv_lim',
				type: 'limiter',
				stage: 'rack',
				label: 'Output Limiter',
				bypassed: false,
				params: { ceiling: -1.5 }
			}
		]
	},
	{
		id: 'classic_british_rock',
		name: 'Classic British Rock',
		description: 'Iconic 70s/80s cranked British stack with woody crunch and stadium room air.',
		category: 'Rock',
		layout: 'series',
		isFactory: true,
		nodes: [
			{
				id: 'brit_gate',
				type: 'noise_gate',
				stage: 'pre',
				label: 'Studio Noise Gate',
				bypassed: false,
				params: { threshold: -48, attack: 0.003, hold: 0.06, release: 0.1 }
			},
			{
				id: 'brit_od',
				type: 'overdrive',
				stage: 'pre',
				label: 'Clean Boost',
				bypassed: false,
				params: { drive: 0.24, tone: 3800, level: 1.25 }
			},
			{
				id: 'brit_amp',
				type: 'amp_head',
				stage: 'amp',
				label: 'British Crunch Stack',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'crunch',
					gain: 0.72,
					bass: 2.5,
					mid: 3.0,
					treble: 3.0,
					presence: 2.5,
					master: 0.88
				}
			},
			{
				id: 'brit_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '4×12 Metal V30',
				bypassed: false,
				channel: 'A',
				params: { irType: '4x12_v30', warmth: 5500, level: 1.0 }
			},
			{
				id: 'brit_verb',
				type: 'reverb',
				stage: 'rack',
				label: 'Studio Room',
				bypassed: false,
				params: { irType: 'hall', mix: 0.16 }
			},
			{
				id: 'brit_lim',
				type: 'limiter',
				stage: 'rack',
				label: 'Output Limiter',
				bypassed: false,
				params: { ceiling: -1.2 }
			}
		]
	},
	{
		id: 'pop_punk_power',
		name: 'Pop Punk Power Chords',
		description: 'Bright, punchy, aggressive rhythm crunch that slices cleanly through dense drums.',
		category: 'Rock',
		layout: 'series',
		isFactory: true,
		nodes: [
			{
				id: 'punk_gate',
				type: 'noise_gate',
				stage: 'pre',
				label: 'Tight Gate',
				bypassed: false,
				params: { threshold: -44, attack: 0.002, hold: 0.04, release: 0.08 }
			},
			{
				id: 'punk_od',
				type: 'overdrive',
				stage: 'pre',
				label: 'Crunch Drive',
				bypassed: false,
				params: { drive: 0.34, tone: 4300, level: 1.2 }
			},
			{
				id: 'punk_amp',
				type: 'amp_head',
				stage: 'amp',
				label: 'Modern Crunch',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'high_gain',
					gain: 0.62,
					bass: 1.5,
					mid: 2.0,
					treble: 3.5,
					presence: 3.0,
					master: 0.85
				}
			},
			{
				id: 'punk_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '4×12 V30',
				bypassed: false,
				channel: 'A',
				params: { irType: '4x12_v30', warmth: 6000, level: 1.0 }
			},
			{
				id: 'punk_lim',
				type: 'limiter',
				stage: 'rack',
				label: 'Output Limiter',
				bypassed: false,
				params: { ceiling: -1.0 }
			}
		]
	},
	{
		id: 'djent_tight_chug',
		name: 'Djent / Tight Chug',
		description: 'Surgical studio noise gate, razor-tight low-end boost, and sculpted modern metal EQ.',
		category: 'Metal',
		layout: 'series',
		isFactory: true,
		nodes: [
			{
				id: 'djent_gate',
				type: 'noise_gate',
				stage: 'pre',
				label: 'Surgical Gate',
				bypassed: false,
				params: { threshold: -38, attack: 0.001, hold: 0.025, release: 0.045 }
			},
			{
				id: 'djent_od',
				type: 'overdrive',
				stage: 'pre',
				label: 'Precision Boost',
				bypassed: false,
				params: { drive: 0.12, tone: 4800, level: 1.45 }
			},
			{
				id: 'djent_amp',
				type: 'amp_head',
				stage: 'amp',
				label: 'Modern High-Gain',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'high_gain',
					gain: 0.76,
					bass: 1.0,
					mid: 2.5,
					treble: 4.0,
					presence: 4.5,
					master: 0.82
				}
			},
			{
				id: 'djent_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '4×12 Metal V30',
				bypassed: false,
				channel: 'A',
				params: { irType: '4x12_v30', warmth: 5600, level: 1.0 }
			},
			{
				id: 'djent_eq',
				type: 'graphic_eq',
				stage: 'rack',
				label: 'Surgical 5-Band EQ',
				bypassed: false,
				params: { b100: -1.5, b320: -2.0, b800: 1.5, b2400: 2.5, b6000: 1.0 }
			},
			{
				id: 'djent_lim',
				type: 'limiter',
				stage: 'rack',
				label: 'Output Limiter',
				bypassed: false,
				params: { ceiling: -1.0 }
			}
		]
	},
	{
		id: 'liquid_shred_lead',
		name: 'Liquid Shred Lead',
		description: 'Singing high-gain sustain with lush analog delay and wide concert hall depth.',
		category: 'Lead',
		layout: 'series',
		isFactory: true,
		nodes: [
			{
				id: 'lead_gate',
				type: 'noise_gate',
				stage: 'pre',
				label: 'Studio Noise Gate',
				bypassed: false,
				params: { threshold: -44, attack: 0.002, hold: 0.05, release: 0.09 }
			},
			{
				id: 'lead_od',
				type: 'overdrive',
				stage: 'pre',
				label: 'Sustain Drive',
				bypassed: false,
				params: { drive: 0.36, tone: 3600, level: 1.3 }
			},
			{
				id: 'lead_amp',
				type: 'amp_head',
				stage: 'amp',
				label: 'Lead High-Gain',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'high_gain',
					gain: 0.84,
					bass: 1.5,
					mid: 3.5,
					treble: 2.5,
					presence: 2.5,
					master: 0.84
				}
			},
			{
				id: 'lead_delay',
				type: 'delay',
				stage: 'loop',
				label: 'Analog Delay',
				bypassed: false,
				params: { time: 0.36, feedback: 0.34, damping: 2800, mix: 0.26 }
			},
			{
				id: 'lead_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '4×12 Metal V30',
				bypassed: false,
				channel: 'A',
				params: { irType: '4x12_v30', warmth: 5100, level: 1.0 }
			},
			{
				id: 'lead_verb',
				type: 'reverb',
				stage: 'rack',
				label: 'Concert Hall',
				bypassed: false,
				params: { irType: 'hall', mix: 0.28 }
			},
			{
				id: 'lead_lim',
				type: 'limiter',
				stage: 'rack',
				label: 'Output Limiter',
				bypassed: false,
				params: { ceiling: -1.2 }
			}
		]
	},
	{
		id: 'grace_cathedral_tele',
		name: 'Grace Cathedral Tele',
		description: 'Glassy Jeff Buckley-inspired clean shimmer with deep cathedral hall decay.',
		category: 'Clean',
		layout: 'series',
		isFactory: true,
		nodes: [
			{
				id: 'grace_comp',
				type: 'compressor',
				stage: 'pre',
				label: 'Studio Comp',
				bypassed: false,
				params: { threshold: -26, ratio: 3.0, attack: 0.014, makeup: 1.2 }
			},
			{
				id: 'grace_amp',
				type: 'amp_head',
				stage: 'amp',
				label: 'Glassy Twin Clean',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'clean',
					gain: 0.2,
					bass: 1.0,
					mid: -0.5,
					treble: 4.0,
					presence: 3.0,
					master: 0.95
				}
			},
			{
				id: 'grace_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '1×12 Open-Back',
				bypassed: false,
				channel: 'A',
				params: { irType: '1x12_open', warmth: 7400, level: 1.0 }
			},
			{
				id: 'grace_verb',
				type: 'reverb',
				stage: 'rack',
				label: 'Cathedral Hall',
				bypassed: false,
				params: { irType: 'hall', mix: 0.44 }
			},
			{
				id: 'grace_lim',
				type: 'limiter',
				stage: 'rack',
				label: 'Output Limiter',
				bypassed: false,
				params: { ceiling: -1.5 }
			}
		]
	},
	{
		id: 'loop_pedal_acoustic',
		name: 'Loop Pedal Acoustic',
		description: 'Crisp Ed Sheeran-style percussive clean with sculpted acoustic air and studio sheen.',
		category: 'Clean',
		layout: 'series',
		isFactory: true,
		nodes: [
			{
				id: 'ed_comp',
				type: 'compressor',
				stage: 'pre',
				label: 'Percussive Comp',
				bypassed: false,
				params: { threshold: -22, ratio: 4.5, attack: 0.008, makeup: 1.3 }
			},
			{
				id: 'ed_amp',
				type: 'amp_head',
				stage: 'amp',
				label: 'Acoustic Preamp',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'clean',
					gain: 0.14,
					bass: 1.5,
					mid: -1.5,
					treble: 3.5,
					presence: 3.0,
					master: 0.95
				}
			},
			{
				id: 'ed_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '1×12 Open-Back',
				bypassed: false,
				channel: 'A',
				params: { irType: '1x12_open', warmth: 8400, level: 1.0 }
			},
			{
				id: 'ed_eq',
				type: 'graphic_eq',
				stage: 'rack',
				label: 'Acoustic Air EQ',
				bypassed: false,
				params: { b100: 1.5, b320: -2.0, b800: -1.0, b2400: 2.0, b6000: 3.5 }
			},
			{
				id: 'ed_verb',
				type: 'reverb',
				stage: 'rack',
				label: 'Intimate Hall',
				bypassed: false,
				params: { irType: 'hall', mix: 0.2 }
			}
		]
	},
	{
		id: 'loveless_fuzz_wall',
		name: 'Loveless Fuzz Wall',
		description: 'Massive My Bloody Valentine shoegaze wall of fuzz, chorus smear, and shimmer wash.',
		category: 'Ambient',
		layout: 'parallel_wet_dry',
		wetDryMix: 0.68,
		isFactory: true,
		nodes: [
			{
				id: 'mbv_gate',
				type: 'noise_gate',
				stage: 'pre',
				label: 'Studio Noise Gate',
				bypassed: false,
				params: { threshold: -50, attack: 0.004, hold: 0.08, release: 0.14 }
			},
			{
				id: 'mbv_fuzz',
				type: 'fuzz',
				stage: 'pre',
				label: 'Wall of Fuzz',
				bypassed: false,
				params: { drive: 0.78, tone: 2900, level: 0.92 }
			},
			{
				id: 'mbv_amp',
				type: 'amp_head',
				stage: 'amp',
				label: 'British Wall',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'crunch',
					gain: 0.52,
					bass: 2.5,
					mid: 2.0,
					treble: 2.5,
					presence: 1.5,
					master: 0.85
				}
			},
			{
				id: 'mbv_chorus',
				type: 'chorus',
				stage: 'loop',
				label: 'Glide Chorus',
				bypassed: false,
				params: { rate: 0.45, depth: 0.0055, mix: 0.52 }
			},
			{
				id: 'mbv_delay',
				type: 'delay',
				stage: 'loop',
				label: 'Smeared Delay',
				bypassed: false,
				params: { time: 0.28, feedback: 0.55, damping: 2400, mix: 0.4 }
			},
			{
				id: 'mbv_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '2×12 British',
				bypassed: false,
				channel: 'A',
				params: { irType: '2x12_british', warmth: 5200, level: 1.0 }
			},
			{
				id: 'mbv_verb',
				type: 'reverb',
				stage: 'rack',
				label: 'Shimmer Wash',
				bypassed: false,
				params: { irType: 'shimmer', mix: 0.62 }
			},
			{
				id: 'mbv_lim',
				type: 'limiter',
				stage: 'rack',
				label: 'Output Limiter',
				bypassed: false,
				params: { ceiling: -1.5 }
			}
		]
	},
	{
		id: 'comfortably_soaring',
		name: 'Comfortably Soaring',
		description: 'Singing Pink Floyd Gilmour lead — creamy Muff sustain, stereo chorus, and stadium delay.',
		category: 'Lead',
		layout: 'series',
		isFactory: true,
		nodes: [
			{
				id: 'gilm_comp',
				type: 'compressor',
				stage: 'pre',
				label: 'Sustain Comp',
				bypassed: false,
				params: { threshold: -28, ratio: 4.5, attack: 0.01, makeup: 1.3 }
			},
			{
				id: 'gilm_fuzz',
				type: 'fuzz',
				stage: 'pre',
				label: 'Rams Head Fuzz',
				bypassed: false,
				params: { drive: 0.66, tone: 2700, level: 0.95 }
			},
			{
				id: 'gilm_amp',
				type: 'amp_head',
				stage: 'amp',
				label: 'High-Headroom Clean',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'clean',
					gain: 0.34,
					bass: 2.0,
					mid: 2.5,
					treble: 2.0,
					presence: 2.0,
					master: 0.9
				}
			},
			{
				id: 'gilm_chorus',
				type: 'chorus',
				stage: 'loop',
				label: 'Mistress Chorus',
				bypassed: false,
				params: { rate: 0.65, depth: 0.0032, mix: 0.32 }
			},
			{
				id: 'gilm_delay',
				type: 'delay',
				stage: 'loop',
				label: 'Binson Tape Delay',
				bypassed: false,
				params: { time: 0.44, feedback: 0.42, damping: 2900, mix: 0.34 }
			},
			{
				id: 'gilm_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '4×12 Vintage',
				bypassed: false,
				channel: 'A',
				params: { irType: '4x12_v30', warmth: 5300, level: 1.0 }
			},
			{
				id: 'gilm_verb',
				type: 'reverb',
				stage: 'rack',
				label: 'Arena Hall',
				bypassed: false,
				params: { irType: 'hall', mix: 0.32 }
			},
			{
				id: 'gilm_lim',
				type: 'limiter',
				stage: 'rack',
				label: 'Output Limiter',
				bypassed: false,
				params: { ceiling: -1.2 }
			}
		]
	},
	{
		id: 'dark_side_echoes',
		name: 'Dark Side Echoes',
		description: 'Liquid Pink Floyd clean arpeggios with dotted-eighth echoes and lush glassy depth.',
		category: 'Ambient',
		layout: 'series',
		isFactory: true,
		nodes: [
			{
				id: 'dsotm_comp',
				type: 'compressor',
				stage: 'pre',
				label: 'Studio Comp',
				bypassed: false,
				params: { threshold: -26, ratio: 3.5, attack: 0.012, makeup: 1.25 }
			},
			{
				id: 'dsotm_amp',
				type: 'amp_head',
				stage: 'amp',
				label: 'Clean Headroom',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'clean',
					gain: 0.24,
					bass: 1.5,
					mid: 0.5,
					treble: 3.0,
					presence: 2.5,
					master: 0.92
				}
			},
			{
				id: 'dsotm_chorus',
				type: 'chorus',
				stage: 'loop',
				label: 'Liquid Chorus',
				bypassed: false,
				params: { rate: 0.5, depth: 0.0035, mix: 0.36 }
			},
			{
				id: 'dsotm_delay',
				type: 'delay',
				stage: 'loop',
				label: 'Dotted-8th Echo',
				bypassed: false,
				params: { time: 0.38, feedback: 0.54, damping: 3200, mix: 0.42 }
			},
			{
				id: 'dsotm_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '2×12 British',
				bypassed: false,
				channel: 'A',
				params: { irType: '2x12_british', warmth: 6400, level: 1.0 }
			},
			{
				id: 'dsotm_verb',
				type: 'reverb',
				stage: 'rack',
				label: 'Concert Hall',
				bypassed: false,
				params: { irType: 'hall', mix: 0.35 }
			}
		]
	},
	{
		id: 'whole_lotta_crunch',
		name: 'Whole Lotta Crunch',
		description: 'Raw 70s Led Zeppelin woody overdrive with vintage slapback and open-back bite.',
		category: 'Rock',
		layout: 'series',
		isFactory: true,
		nodes: [
			{
				id: 'zep_gate',
				type: 'noise_gate',
				stage: 'pre',
				label: 'Studio Noise Gate',
				bypassed: false,
				params: { threshold: -50, attack: 0.003, hold: 0.06, release: 0.1 }
			},
			{
				id: 'zep_od',
				type: 'overdrive',
				stage: 'pre',
				label: 'Vintage Boost',
				bypassed: false,
				params: { drive: 0.44, tone: 3500, level: 1.25 }
			},
			{
				id: 'zep_amp',
				type: 'amp_head',
				stage: 'amp',
				label: '70s British Crunch',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'crunch',
					gain: 0.66,
					bass: 2.0,
					mid: 3.5,
					treble: 3.0,
					presence: 2.5,
					master: 0.9
				}
			},
			{
				id: 'zep_delay',
				type: 'delay',
				stage: 'loop',
				label: 'Echoplex Slap',
				bypassed: false,
				params: { time: 0.13, feedback: 0.18, damping: 2400, mix: 0.18 }
			},
			{
				id: 'zep_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '1×12 Open-Back',
				bypassed: false,
				channel: 'A',
				params: { irType: '1x12_open', warmth: 5400, level: 1.0 }
			},
			{
				id: 'zep_verb',
				type: 'reverb',
				stage: 'rack',
				label: 'Headley Room',
				bypassed: false,
				params: { irType: 'hall', mix: 0.24 }
			}
		]
	},
	{
		id: 'stairway_studio_clean',
		name: 'Stairway Studio Clean',
		description: 'Warm classic-rock arpeggio clean with subtle tremolo shimmer and vintage spring tank.',
		category: 'Clean',
		layout: 'series',
		isFactory: true,
		nodes: [
			{
				id: 'stair_comp',
				type: 'compressor',
				stage: 'pre',
				label: 'Warm Comp',
				bypassed: false,
				params: { threshold: -25, ratio: 3.0, attack: 0.015, makeup: 1.2 }
			},
			{
				id: 'stair_amp',
				type: 'amp_head',
				stage: 'amp',
				label: 'Vintage Clean',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'clean',
					gain: 0.3,
					bass: 2.0,
					mid: 1.5,
					treble: 2.5,
					presence: 1.5,
					master: 0.94
				}
			},
			{
				id: 'stair_trem',
				type: 'tremolo',
				stage: 'loop',
				label: 'Subtle Tremolo',
				bypassed: false,
				params: { rate: 3.2, depth: 0.22 }
			},
			{
				id: 'stair_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '1×12 Open-Back',
				bypassed: false,
				channel: 'A',
				params: { irType: '1x12_open', warmth: 6200, level: 1.0 }
			},
			{
				id: 'stair_verb',
				type: 'reverb',
				stage: 'rack',
				label: 'Spring Tank',
				bypassed: false,
				params: { irType: 'spring', mix: 0.26 }
			}
		]
	},
	{
		id: 'cosmic_nebula_drift',
		name: 'Cosmic Nebula Drift',
		description: 'Weightless deep-space guitar pad — wide chorus, slow tremolo pulse, and endless shimmer.',
		category: 'Cosmic',
		layout: 'parallel_wet_dry',
		wetDryMix: 0.72,
		isFactory: true,
		nodes: [
			{
				id: 'neb_comp',
				type: 'compressor',
				stage: 'pre',
				label: 'Swell Comp',
				bypassed: false,
				params: { threshold: -30, ratio: 5.5, attack: 0.025, makeup: 1.4 }
			},
			{
				id: 'neb_amp',
				type: 'amp_head',
				stage: 'amp',
				label: 'Celestial Clean',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'clean',
					gain: 0.2,
					bass: 2.0,
					mid: 0,
					treble: 3.0,
					presence: 3.0,
					master: 0.92
				}
			},
			{
				id: 'neb_chorus',
				type: 'chorus',
				stage: 'loop',
				label: 'Orbital Chorus',
				bypassed: false,
				params: { rate: 0.35, depth: 0.005, mix: 0.55 }
			},
			{
				id: 'neb_trem',
				type: 'tremolo',
				stage: 'loop',
				label: 'Nebula Pulse',
				bypassed: false,
				params: { rate: 1.8, depth: 0.38 }
			},
			{
				id: 'neb_delay',
				type: 'delay',
				stage: 'loop',
				label: 'Deep Space Echo',
				bypassed: false,
				params: { time: 0.58, feedback: 0.62, damping: 3800, mix: 0.5 }
			},
			{
				id: 'neb_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '1×12 Open-Back',
				bypassed: false,
				channel: 'A',
				params: { irType: '1x12_open', warmth: 7600, level: 1.0 }
			},
			{
				id: 'neb_verb',
				type: 'reverb',
				stage: 'rack',
				label: 'Cosmic Shimmer',
				bypassed: false,
				params: { irType: 'shimmer', mix: 0.68 }
			}
		]
	},
	{
		id: 'event_horizon_pulse',
		name: 'Event Horizon Pulse',
		description: 'Hypnotic cosmic auto-wah sweep with cascading delay echoes and vast space reverb.',
		category: 'Cosmic',
		layout: 'series',
		isFactory: true,
		nodes: [
			{
				id: 'eh_wah',
				type: 'auto_wah',
				stage: 'pre',
				label: 'Cosmic Filter',
				bypassed: false,
				params: { rate: 0.9, depth: 720, q: 5.5 }
			},
			{
				id: 'eh_amp',
				type: 'amp_head',
				stage: 'amp',
				label: 'Warm Clean',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'clean',
					gain: 0.36,
					bass: 2.0,
					mid: 1.0,
					treble: 2.5,
					presence: 2.0,
					master: 0.9
				}
			},
			{
				id: 'eh_delay',
				type: 'delay',
				stage: 'loop',
				label: 'Gravity Echo',
				bypassed: false,
				params: { time: 0.46, feedback: 0.58, damping: 3000, mix: 0.44 }
			},
			{
				id: 'eh_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '2×12 British',
				bypassed: false,
				channel: 'A',
				params: { irType: '2x12_british', warmth: 6500, level: 1.0 }
			},
			{
				id: 'eh_verb',
				type: 'reverb',
				stage: 'rack',
				label: 'Void Shimmer',
				bypassed: false,
				params: { irType: 'shimmer', mix: 0.52 }
			}
		]
	},
	{
		id: 'interstellar_fuzz_odyssey',
		name: 'Interstellar Fuzz Odyssey',
		description: 'Psychedelic space-rock fuzz with dark tape echoes and monolithic hall sustain.',
		category: 'Cosmic',
		layout: 'series',
		isFactory: true,
		nodes: [
			{
				id: 'iso_gate',
				type: 'noise_gate',
				stage: 'pre',
				label: 'Studio Noise Gate',
				bypassed: false,
				params: { threshold: -48, attack: 0.004, hold: 0.08, release: 0.14 }
			},
			{
				id: 'iso_fuzz',
				type: 'fuzz',
				stage: 'pre',
				label: 'Psychedelic Fuzz',
				bypassed: false,
				params: { drive: 0.74, tone: 2100, level: 0.94 }
			},
			{
				id: 'iso_amp',
				type: 'amp_head',
				stage: 'amp',
				label: 'Space Stack',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'crunch',
					gain: 0.56,
					bass: 3.5,
					mid: 1.5,
					treble: 1.5,
					presence: 1.0,
					master: 0.86
				}
			},
			{
				id: 'iso_delay',
				type: 'delay',
				stage: 'loop',
				label: 'Dark Tape Delay',
				bypassed: false,
				params: { time: 0.52, feedback: 0.56, damping: 1900, mix: 0.38 }
			},
			{
				id: 'iso_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '4×12 V30',
				bypassed: false,
				channel: 'A',
				params: { irType: '4x12_v30', warmth: 4800, level: 1.0 }
			},
			{
				id: 'iso_verb',
				type: 'reverb',
				stage: 'rack',
				label: 'Deep Hall',
				bypassed: false,
				params: { irType: 'hall', mix: 0.42 }
			}
		]
	},
	{
		id: 'get_lucky_chic_funk',
		name: 'Get Lucky Chic Funk',
		description: 'Razor-snappy Daft Punk / Nile Rodgers disco-funk clean with tight studio compression.',
		category: 'Funk',
		layout: 'series',
		isFactory: true,
		nodes: [
			{
				id: 'chic_comp',
				type: 'compressor',
				stage: 'pre',
				label: 'Funk Squash Comp',
				bypassed: false,
				params: { threshold: -24, ratio: 6.0, attack: 0.004, makeup: 1.4 }
			},
			{
				id: 'chic_amp',
				type: 'amp_head',
				stage: 'amp',
				label: 'Sparkle Funk Clean',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'clean',
					gain: 0.16,
					bass: 0.5,
					mid: -2.0,
					treble: 4.5,
					presence: 3.5,
					master: 0.96
				}
			},
			{
				id: 'chic_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '1×12 Open-Back',
				bypassed: false,
				channel: 'A',
				params: { irType: '1x12_open', warmth: 7800, level: 1.0 }
			},
			{
				id: 'chic_eq',
				type: 'graphic_eq',
				stage: 'rack',
				label: 'Disco Sparkle EQ',
				bypassed: false,
				params: { b100: -1.5, b320: -2.0, b800: 1.0, b2400: 2.5, b6000: 3.0 }
			},
			{
				id: 'chic_lim',
				type: 'limiter',
				stage: 'rack',
				label: 'Output Limiter',
				bypassed: false,
				params: { ceiling: -1.0 }
			}
		]
	},
	{
		id: 'robot_rock_electro',
		name: 'Robot Rock Electro',
		description: 'Daft Punk synth-guitar fuzz riff machine with resonant filter bite and tight gate.',
		category: 'Rock',
		layout: 'series',
		isFactory: true,
		nodes: [
			{
				id: 'robo_gate',
				type: 'noise_gate',
				stage: 'pre',
				label: 'Tight Electro Gate',
				bypassed: false,
				params: { threshold: -42, attack: 0.002, hold: 0.03, release: 0.06 }
			},
			{
				id: 'robo_fuzz',
				type: 'fuzz',
				stage: 'pre',
				label: 'Synth Fuzz',
				bypassed: false,
				params: { drive: 0.82, tone: 3600, level: 1.0 }
			},
			{
				id: 'robo_wah',
				type: 'auto_wah',
				stage: 'pre',
				label: 'Filter Bite',
				bypassed: false,
				params: { rate: 2.4, depth: 420, q: 3.5 }
			},
			{
				id: 'robo_amp',
				type: 'amp_head',
				stage: 'amp',
				label: 'Electro Crunch',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'high_gain',
					gain: 0.6,
					bass: 2.5,
					mid: 2.0,
					treble: 3.0,
					presence: 3.0,
					master: 0.84
				}
			},
			{
				id: 'robo_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '4×12 V30',
				bypassed: false,
				channel: 'A',
				params: { irType: '4x12_v30', warmth: 5800, level: 1.0 }
			},
			{
				id: 'robo_lim',
				type: 'limiter',
				stage: 'rack',
				label: 'Output Limiter',
				bypassed: false,
				params: { ceiling: -1.0 }
			}
		]
	},
	{
		id: 'motown_soul_pocket',
		name: 'Motown Soul Pocket',
		description: 'Velvety Marvin Gaye soul rhythm clean with warm low-mid bloom and vintage spring.',
		category: 'Funk',
		layout: 'series',
		isFactory: true,
		nodes: [
			{
				id: 'mot_comp',
				type: 'compressor',
				stage: 'pre',
				label: 'Motown Opto Comp',
				bypassed: false,
				params: { threshold: -25, ratio: 4.0, attack: 0.012, makeup: 1.3 }
			},
			{
				id: 'mot_amp',
				type: 'amp_head',
				stage: 'amp',
				label: 'Warm Soul Clean',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'clean',
					gain: 0.25,
					bass: 2.5,
					mid: 2.0,
					treble: 1.0,
					presence: 0.5,
					master: 0.94
				}
			},
			{
				id: 'mot_chorus',
				type: 'chorus',
				stage: 'loop',
				label: 'Silky Chorus',
				bypassed: false,
				params: { rate: 0.6, depth: 0.002, mix: 0.22 }
			},
			{
				id: 'mot_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '1×12 Open-Back',
				bypassed: false,
				channel: 'A',
				params: { irType: '1x12_open', warmth: 5200, level: 1.0 }
			},
			{
				id: 'mot_verb',
				type: 'reverb',
				stage: 'rack',
				label: 'Hitsville Spring',
				bypassed: false,
				params: { irType: 'spring', mix: 0.24 }
			}
		]
	},
	{
		id: 'soul_wah_groove',
		name: 'Soul Wah Groove',
		description: 'Silky Marvin Gaye / 70s R&B envelope auto-wah pocket with warm vintage tone.',
		category: 'Funk',
		layout: 'series',
		isFactory: true,
		nodes: [
			{
				id: 'sw_comp',
				type: 'compressor',
				stage: 'pre',
				label: 'Pocket Comp',
				bypassed: false,
				params: { threshold: -24, ratio: 4.0, attack: 0.01, makeup: 1.25 }
			},
			{
				id: 'sw_wah',
				type: 'auto_wah',
				stage: 'pre',
				label: '70s Soul Wah',
				bypassed: false,
				params: { rate: 2.1, depth: 620, q: 4.5 }
			},
			{
				id: 'sw_amp',
				type: 'amp_head',
				stage: 'amp',
				label: 'Warm Twin Clean',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'clean',
					gain: 0.28,
					bass: 2.0,
					mid: 1.5,
					treble: 2.0,
					presence: 1.0,
					master: 0.94
				}
			},
			{
				id: 'sw_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '1×12 Open-Back',
				bypassed: false,
				channel: 'A',
				params: { irType: '1x12_open', warmth: 5600, level: 1.0 }
			},
			{
				id: 'sw_verb',
				type: 'reverb',
				stage: 'rack',
				label: 'Spring Tank',
				bypassed: false,
				params: { irType: 'spring', mix: 0.22 }
			}
		]
	},
	{
		id: 'beat_it_arena_solo',
		name: 'Beat It Arena Solo',
		description: 'Searing 80s Michael Jackson / EVH hot-rodded solo tone with chorus wideness and arena echo.',
		category: 'Lead',
		layout: 'series',
		isFactory: true,
		nodes: [
			{
				id: 'mj_gate',
				type: 'noise_gate',
				stage: 'pre',
				label: 'Studio Noise Gate',
				bypassed: false,
				params: { threshold: -44, attack: 0.002, hold: 0.05, release: 0.08 }
			},
			{
				id: 'mj_od',
				type: 'overdrive',
				stage: 'pre',
				label: 'Hot Rod Boost',
				bypassed: false,
				params: { drive: 0.42, tone: 4100, level: 1.32 }
			},
			{
				id: 'mj_amp',
				type: 'amp_head',
				stage: 'amp',
				label: '80s Hot-Rod Stack',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'high_gain',
					gain: 0.8,
					bass: 2.0,
					mid: 3.5,
					treble: 3.5,
					presence: 3.5,
					master: 0.86
				}
			},
			{
				id: 'mj_chorus',
				type: 'chorus',
				stage: 'loop',
				label: '80s Rack Chorus',
				bypassed: false,
				params: { rate: 0.9, depth: 0.0028, mix: 0.26 }
			},
			{
				id: 'mj_delay',
				type: 'delay',
				stage: 'loop',
				label: 'Arena Delay',
				bypassed: false,
				params: { time: 0.32, feedback: 0.3, damping: 3200, mix: 0.24 }
			},
			{
				id: 'mj_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '4×12 Metal V30',
				bypassed: false,
				channel: 'A',
				params: { irType: '4x12_v30', warmth: 5800, level: 1.0 }
			},
			{
				id: 'mj_verb',
				type: 'reverb',
				stage: 'rack',
				label: 'Stadium Hall',
				bypassed: false,
				params: { irType: 'hall', mix: 0.26 }
			},
			{
				id: 'mj_lim',
				type: 'limiter',
				stage: 'rack',
				label: 'Output Limiter',
				bypassed: false,
				params: { ceiling: -1.0 }
			}
		]
	},
	{
		id: 'thriller_studio_funk',
		name: 'Thriller Studio Funk',
		description: 'Glossy 80s Michael Jackson LA session rhythm — snappy comp, Dimension Chorus, and crisp sheen.',
		category: 'Funk',
		layout: 'series',
		isFactory: true,
		nodes: [
			{
				id: 'thril_comp',
				type: 'compressor',
				stage: 'pre',
				label: 'LA Session Comp',
				bypassed: false,
				params: { threshold: -24, ratio: 5.0, attack: 0.006, makeup: 1.35 }
			},
			{
				id: 'thril_amp',
				type: 'amp_head',
				stage: 'amp',
				label: 'Studio Clean',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'clean',
					gain: 0.26,
					bass: 1.0,
					mid: 0.5,
					treble: 3.5,
					presence: 3.0,
					master: 0.94
				}
			},
			{
				id: 'thril_chorus',
				type: 'chorus',
				stage: 'loop',
				label: '80s Dimension Chorus',
				bypassed: false,
				params: { rate: 0.85, depth: 0.0032, mix: 0.42 }
			},
			{
				id: 'thril_delay',
				type: 'delay',
				stage: 'loop',
				label: 'Studio Slap',
				bypassed: false,
				params: { time: 0.11, feedback: 0.15, damping: 4200, mix: 0.16 }
			},
			{
				id: 'thril_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '1×12 Open-Back',
				bypassed: false,
				channel: 'A',
				params: { irType: '1x12_open', warmth: 7200, level: 1.0 }
			},
			{
				id: 'thril_verb',
				type: 'reverb',
				stage: 'rack',
				label: 'Studio Plate',
				bypassed: false,
				params: { irType: 'hall', mix: 0.18 }
			}
		]
	},
	{
		id: 'black_or_white_riff',
		name: 'Black or White Riff',
		description: 'Bright, biting 90s pop-rock crunch riff tone with snappy attack and British 2×12 chime.',
		category: 'Rock',
		layout: 'series',
		isFactory: true,
		nodes: [
			{
				id: 'bow_gate',
				type: 'noise_gate',
				stage: 'pre',
				label: 'Studio Noise Gate',
				bypassed: false,
				params: { threshold: -46, attack: 0.003, hold: 0.05, release: 0.09 }
			},
			{
				id: 'bow_comp',
				type: 'compressor',
				stage: 'pre',
				label: 'Riff Snap Comp',
				bypassed: false,
				params: { threshold: -22, ratio: 3.5, attack: 0.008, makeup: 1.2 }
			},
			{
				id: 'bow_amp',
				type: 'amp_head',
				stage: 'amp',
				label: 'Pop-Rock Crunch',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'crunch',
					gain: 0.58,
					bass: 1.5,
					mid: 2.0,
					treble: 3.5,
					presence: 3.0,
					master: 0.9
				}
			},
			{
				id: 'bow_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '2×12 British',
				bypassed: false,
				channel: 'A',
				params: { irType: '2x12_british', warmth: 6200, level: 1.0 }
			},
			{
				id: 'bow_lim',
				type: 'limiter',
				stage: 'rack',
				label: 'Output Limiter',
				bypassed: false,
				params: { ceiling: -1.2 }
			}
		]
	},
	{
		id: 'dream_pop_jangle',
		name: 'Dream Pop Jangle',
		description: 'Sparkling indie-rock jangle with lush stereo chorus and airy shimmer clouds.',
		category: 'Ambient',
		layout: 'series',
		isFactory: true,
		nodes: [
			{
				id: 'dp_comp',
				type: 'compressor',
				stage: 'pre',
				label: 'Jangle Comp',
				bypassed: false,
				params: { threshold: -26, ratio: 4.0, attack: 0.01, makeup: 1.3 }
			},
			{
				id: 'dp_amp',
				type: 'amp_head',
				stage: 'amp',
				label: 'Chime Clean',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'clean',
					gain: 0.22,
					bass: 0.5,
					mid: 0.5,
					treble: 4.0,
					presence: 3.5,
					master: 0.94
				}
			},
			{
				id: 'dp_chorus',
				type: 'chorus',
				stage: 'loop',
				label: 'Dream Chorus',
				bypassed: false,
				params: { rate: 0.75, depth: 0.0042, mix: 0.48 }
			},
			{
				id: 'dp_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '1×12 Open-Back',
				bypassed: false,
				channel: 'A',
				params: { irType: '1x12_open', warmth: 7600, level: 1.0 }
			},
			{
				id: 'dp_verb',
				type: 'reverb',
				stage: 'rack',
				label: 'Cloud Shimmer',
				bypassed: false,
				params: { irType: 'shimmer', mix: 0.46 }
			}
		]
	},
	{
		id: 'neo_soul_butter',
		name: 'Neo-Soul Butter',
		description: 'Silky modern R&B chord tone with warm compression, soft tremolo, and velvet hall.',
		category: 'Clean',
		layout: 'series',
		isFactory: true,
		nodes: [
			{
				id: 'ns_comp',
				type: 'compressor',
				stage: 'pre',
				label: 'Velvet Comp',
				bypassed: false,
				params: { threshold: -26, ratio: 3.5, attack: 0.016, makeup: 1.28 }
			},
			{
				id: 'ns_amp',
				type: 'amp_head',
				stage: 'amp',
				label: 'Butter Clean',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'clean',
					gain: 0.2,
					bass: 2.5,
					mid: 1.5,
					treble: 0.5,
					presence: 0,
					master: 0.95
				}
			},
			{
				id: 'ns_trem',
				type: 'tremolo',
				stage: 'loop',
				label: 'Warm Opto Trem',
				bypassed: false,
				params: { rate: 3.6, depth: 0.25 }
			},
			{
				id: 'ns_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '1×12 Open-Back',
				bypassed: false,
				channel: 'A',
				params: { irType: '1x12_open', warmth: 4900, level: 1.0 }
			},
			{
				id: 'ns_verb',
				type: 'reverb',
				stage: 'rack',
				label: 'Velvet Hall',
				bypassed: false,
				params: { irType: 'hall', mix: 0.3 }
			}
		]
	},
	{
		id: 'midnight_surf_twang',
		name: 'Midnight Surf Twang',
		description: 'Drippy vintage spring tank reverb, deep hypnotic tremolo, and bright Twin twang.',
		category: 'Clean',
		layout: 'series',
		isFactory: true,
		nodes: [
			{
				id: 'surf_amp',
				type: 'amp_head',
				stage: 'amp',
				label: 'Surf Twin Clean',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'clean',
					gain: 0.26,
					bass: 1.5,
					mid: -1.5,
					treble: 4.5,
					presence: 3.5,
					master: 0.95
				}
			},
			{
				id: 'surf_trem',
				type: 'tremolo',
				stage: 'loop',
				label: 'Hypnotic Tremolo',
				bypassed: false,
				params: { rate: 5.4, depth: 0.58 }
			},
			{
				id: 'surf_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '1×12 Open-Back',
				bypassed: false,
				channel: 'A',
				params: { irType: '1x12_open', warmth: 7500, level: 1.0 }
			},
			{
				id: 'surf_verb',
				type: 'reverb',
				stage: 'rack',
				label: 'Drip Spring Tank',
				bypassed: false,
				params: { irType: 'spring', mix: 0.52 }
			}
		]
	},
	{
		id: 'cyberpunk_bit_shred',
		name: 'Cyberpunk Bit-Shred',
		description: 'Aggressive FL-style lo-fi bitcrusher into high-gain amp, jet flanger, and stereo widener.',
		category: 'Metal',
		layout: 'series',
		isFactory: true,
		nodes: [
			{
				id: 'cyb_gate',
				type: 'noise_gate',
				stage: 'pre',
				label: 'Surgical Gate',
				bypassed: false,
				params: { threshold: -40, attack: 0.001, hold: 0.03, release: 0.06 }
			},
			{
				id: 'cyb_crush',
				type: 'bitcrusher',
				stage: 'pre',
				label: 'Lo-Fi Bitcrusher',
				bypassed: false,
				params: { bits: 4.5, tone: 4200, mix: 0.62 }
			},
			{
				id: 'cyb_amp',
				type: 'amp_head',
				stage: 'amp',
				label: 'Cyber High-Gain',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'high_gain',
					gain: 0.72,
					bass: 2.0,
					mid: 1.5,
					treble: 3.5,
					presence: 3.5,
					master: 0.84
				}
			},
			{
				id: 'cyb_flang',
				type: 'flanger',
				stage: 'loop',
				label: 'Jet Flanger',
				bypassed: false,
				params: { rate: 0.45, depth: 0.0024, feedback: 0.55, mix: 0.36 }
			},
			{
				id: 'cyb_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '4×12 Metal V30',
				bypassed: false,
				channel: 'A',
				params: { irType: '4x12_v30', warmth: 5800, level: 1.0 }
			},
			{
				id: 'cyb_wide',
				type: 'stereo_widener',
				stage: 'rack',
				label: 'Haas Widener',
				bypassed: false,
				params: { width: 0.011, air: 2.0 }
			},
			{
				id: 'cyb_lim',
				type: 'limiter',
				stage: 'rack',
				label: 'Output Limiter',
				bypassed: false,
				params: { ceiling: -1.0 }
			}
		]
	},
	{
		id: 'scifi_ring_bell',
		name: 'Sci-Fi Ring Bell',
		description: 'Futuristic cosmic ring modulator + stereo ping-pong delay + shimmering wide soundstage.',
		category: 'Cosmic',
		layout: 'series',
		isFactory: true,
		nodes: [
			{
				id: 'ring_comp',
				type: 'compressor',
				stage: 'pre',
				label: 'Studio Comp',
				bypassed: false,
				params: { threshold: -26, ratio: 4.0, attack: 0.01, makeup: 1.3 }
			},
			{
				id: 'ring_amp',
				type: 'amp_head',
				stage: 'amp',
				label: 'Clean Carrier',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'clean',
					gain: 0.22,
					bass: 1.5,
					mid: 1.0,
					treble: 3.0,
					presence: 2.5,
					master: 0.94
				}
			},
			{
				id: 'ring_mod',
				type: 'ring_mod',
				stage: 'loop',
				label: 'Cosmic Ring Mod',
				bypassed: false,
				params: { freq: 330, mix: 0.42 }
			},
			{
				id: 'ring_pp',
				type: 'ping_pong_delay',
				stage: 'loop',
				label: 'Stereo Ping-Pong',
				bypassed: false,
				params: { time: 0.38, feedback: 0.52, damping: 3600, mix: 0.44 }
			},
			{
				id: 'ring_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '1×12 Open-Back',
				bypassed: false,
				channel: 'A',
				params: { irType: '1x12_open', warmth: 7400, level: 1.0 }
			},
			{
				id: 'ring_verb',
				type: 'reverb',
				stage: 'rack',
				label: 'Shimmer Space',
				bypassed: false,
				params: { irType: 'shimmer', mix: 0.55 }
			}
		]
	},
	{
		id: 'liquid_jet_flanger',
		name: 'Liquid Jet Flanger',
		description: 'Swirling 4-stage analog phaser + metallic jet flanger + stereo ping-pong echoes.',
		category: 'Cosmic',
		layout: 'series',
		isFactory: true,
		nodes: [
			{
				id: 'jet_comp',
				type: 'compressor',
				stage: 'pre',
				label: 'Studio Comp',
				bypassed: false,
				params: { threshold: -24, ratio: 3.5, attack: 0.012, makeup: 1.25 }
			},
			{
				id: 'jet_amp',
				type: 'amp_head',
				stage: 'amp',
				label: 'Edge Crunch',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'crunch',
					gain: 0.42,
					bass: 1.5,
					mid: 1.5,
					treble: 2.5,
					presence: 2.0,
					master: 0.92
				}
			},
			{
				id: 'jet_phase',
				type: 'phaser',
				stage: 'loop',
				label: 'Analog Phaser',
				bypassed: false,
				params: { rate: 0.55, depth: 900, feedback: 0.52, mix: 0.48 }
			},
			{
				id: 'jet_flang',
				type: 'flanger',
				stage: 'loop',
				label: 'Jet Flanger',
				bypassed: false,
				params: { rate: 0.28, depth: 0.0032, feedback: 0.58, mix: 0.42 }
			},
			{
				id: 'jet_pp',
				type: 'ping_pong_delay',
				stage: 'loop',
				label: 'Stereo Ping-Pong',
				bypassed: false,
				params: { time: 0.34, feedback: 0.44, damping: 3400, mix: 0.32 }
			},
			{
				id: 'jet_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '2×12 British',
				bypassed: false,
				channel: 'A',
				params: { irType: '2x12_british', warmth: 6200, level: 1.0 }
			},
			{
				id: 'jet_wide',
				type: 'stereo_widener',
				stage: 'rack',
				label: 'Haas Widener',
				bypassed: false,
				params: { width: 0.014, air: 2.0 }
			}
		]
	},
	{
		id: 'widescreen_stereo_clean',
		name: 'Widescreen Stereo Clean',
		description: 'Ultra-wide studio clean with Haas stereo imaging, subtle phaser movement, and ping-pong depth.',
		category: 'Clean',
		layout: 'series',
		isFactory: true,
		nodes: [
			{
				id: 'ws_comp',
				type: 'compressor',
				stage: 'pre',
				label: 'Studio Comp',
				bypassed: false,
				params: { threshold: -24, ratio: 3.5, attack: 0.01, makeup: 1.25 }
			},
			{
				id: 'ws_amp',
				type: 'amp_head',
				stage: 'amp',
				label: 'Hi-Fi Clean',
				bypassed: false,
				channel: 'A',
				params: {
					voicing: 'clean',
					gain: 0.18,
					bass: 1.5,
					mid: 0,
					treble: 3.5,
					presence: 2.5,
					master: 0.95
				}
			},
			{
				id: 'ws_phase',
				type: 'phaser',
				stage: 'loop',
				label: 'Gentle Phaser',
				bypassed: false,
				params: { rate: 0.35, depth: 600, feedback: 0.32, mix: 0.3 }
			},
			{
				id: 'ws_pp',
				type: 'ping_pong_delay',
				stage: 'loop',
				label: 'Stereo Ping-Pong',
				bypassed: false,
				params: { time: 0.36, feedback: 0.36, damping: 4200, mix: 0.28 }
			},
			{
				id: 'ws_cab',
				type: 'cabinet',
				stage: 'cab',
				label: '1×12 Open-Back',
				bypassed: false,
				channel: 'A',
				params: { irType: '1x12_open', warmth: 7600, level: 1.0 }
			},
			{
				id: 'ws_wide',
				type: 'stereo_widener',
				stage: 'rack',
				label: 'Haas Widener',
				bypassed: false,
				params: { width: 0.015, air: 2.5 }
			},
			{
				id: 'ws_verb',
				type: 'reverb',
				stage: 'rack',
				label: 'Concert Hall',
				bypassed: false,
				params: { irType: 'hall', mix: 0.28 }
			}
		]
	}
];

const VALID_LAYOUTS = new Set<ToneLayout>(['series', 'dual_amp', 'parallel_wet_dry']);

export function validateTonePreset(input: unknown): TonePreset | null {
	if (!input || typeof input !== 'object') return null;
	const obj = input as Record<string, unknown>;
	if (typeof obj.id !== 'string' || typeof obj.name !== 'string') return null;
	if (typeof obj.layout !== 'string' || !VALID_LAYOUTS.has(obj.layout as ToneLayout)) return null;
	if (!Array.isArray(obj.nodes)) return null;

	const nodes: ToneNodeConfig[] = [];
	for (const raw of obj.nodes) {
		if (!raw || typeof raw !== 'object') return null;
		const n = raw as Record<string, unknown>;
		if (typeof n.id !== 'string' || typeof n.type !== 'string') return null;
		if (!(n.type in TONE_NODE_DEFINITIONS)) return null;
		const def = TONE_NODE_DEFINITIONS[n.type as ToneNodeType];
		nodes.push({
			id: n.id,
			type: n.type as ToneNodeType,
			stage: (typeof n.stage === 'string' ? n.stage : def.stage) as ToneStage,
			label: typeof n.label === 'string' ? n.label : def.name,
			bypassed: Boolean(n.bypassed),
			...(n.channel === 'A' || n.channel === 'B' ? { channel: n.channel } : {}),
			params:
				n.params && typeof n.params === 'object'
					? { ...(n.params as Record<string, number | string>) }
					: {}
		});
	}

	return {
		id: obj.id,
		name: obj.name,
		description: typeof obj.description === 'string' ? obj.description : undefined,
		category: typeof obj.category === 'string' ? obj.category : 'Custom',
		layout: obj.layout as ToneLayout,
		wetDryMix: typeof obj.wetDryMix === 'number' ? obj.wetDryMix : 0.5,
		nodes,
		isFactory: Boolean(obj.isFactory)
	};
}

export function getPresetById(id: string, customPresets: TonePreset[] = []): TonePreset {
	const found =
		customPresets.find((p) => p.id === id) ??
		FACTORY_TONE_PRESETS.find((p) => p.id === id) ??
		FACTORY_TONE_PRESETS[0];
	return cloneTonePreset(found);
}
