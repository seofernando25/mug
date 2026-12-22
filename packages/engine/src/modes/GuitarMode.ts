import { getJudgment } from '../rules';
import type { EngineNote, GameEvent, GameInput, IGameMode, ModeContext } from '../types';

const DEFAULT_PITCH_TOLERANCE_CENTS = 45;
const DEFAULT_MIN_CLARITY = 0.65;
const DEFAULT_MIN_RMS = 0.01;
const CHORD_WINDOW_MS = 30;

function matchesMidi(detectedMidi: number, targetMidi: number, toleranceCents: number): boolean {
	const toleranceSemitones = toleranceCents / 100;
	const directDiff = Math.abs(detectedMidi - targetMidi);
	if (directDiff <= toleranceSemitones) return true;
	// Allow octave harmonic match (+12 semitones) common on guitar pickups
	const octaveDiff = Math.abs(detectedMidi - (targetMidi + 12));
	return octaveDiff <= toleranceSemitones;
}

export class GuitarMode implements IGameMode {
	readonly id = 'guitar';

	handleInput(input: GameInput, ctx: ModeContext): GameEvent[] {
		// Keyboard / debug fallback: lane_press maps to string index 0..5
		if (input.kind === 'lane_press') {
			const missWindow = ctx.config.timingWindows.meh;
			for (let i = ctx.upcomingIndex; i < ctx.state.notes.length; i++) {
				const note = ctx.state.notes[i];
				if (note.lane !== input.lane) continue;
				if (note.isHit || note.isMissed) continue;
				if (note.time > input.timeMs + missWindow) break;

				const judgment = getJudgment(note.time - input.timeMs, ctx.config);
				if (judgment === 'IGNORE' || judgment === 'MISS') continue;

				return [ctx.applyHit(note, judgment)];
			}
			return [];
		}

		if (input.kind === 'lane_release') {
			const note = ctx.state.notes.find(
				(n) => n.lane === input.lane && n.note_type === 'hold' && n.isHolding && !n.holdSatisfied
			);
			if (!note) return [];
			note.isHolding = false;
			const endTime = note.time + (note.duration ?? 0);
			const judgment = getJudgment(endTime - input.timeMs, ctx.config);
			if (judgment === 'IGNORE' || judgment === 'MISS') {
				return [ctx.breakHold(note, [])];
			}
			return [ctx.applyHoldRelease(note, judgment)];
		}

		if (input.kind === 'pitch_frame') {
			const minClarity = ctx.config.minPitchClarity ?? DEFAULT_MIN_CLARITY;
			const minRms = ctx.config.minPitchRms ?? DEFAULT_MIN_RMS;
			const toleranceCents = ctx.config.pitchToleranceCents ?? DEFAULT_PITCH_TOLERANCE_CENTS;

			if (input.clarity < minClarity || input.rms < minRms || input.midiNotes.length === 0) {
				return [];
			}

			const events: GameEvent[] = [];
			const missWindow = ctx.config.timingWindows.meh;

			// 1. Check active holds: if pitch still matches near endTime, satisfy hold
			for (const note of ctx.state.notes) {
				if (note.note_type !== 'hold' || !note.isHolding || note.holdSatisfied) continue;
				const targetMidi = note.meta?.midi;
				if (targetMidi === undefined) continue;
				const isSustained = input.midiNotes.some((m) => matchesMidi(m, targetMidi, toleranceCents));
				const endTime = note.time + (note.duration ?? 0);
				if (isSustained && input.timeMs >= endTime - ctx.config.timingWindows.good) {
					note.isHolding = false;
					events.push(ctx.applyHoldRelease(note, 'PERFECT'));
				}
			}

			// 2. Match upcoming notes (and chord siblings at the same onset time)
			let matchedOnsetTime: number | null = null;
			const candidates: EngineNote[] = [];

			for (let i = ctx.upcomingIndex; i < ctx.state.notes.length; i++) {
				const note = ctx.state.notes[i];
				if (note.isHit || note.isMissed) continue;
				if (note.time > input.timeMs + missWindow) break;

				const judgment = getJudgment(note.time - input.timeMs, ctx.config);
				if (judgment === 'IGNORE' || judgment === 'MISS') continue;

				if (matchedOnsetTime !== null && Math.abs(note.time - matchedOnsetTime) > CHORD_WINDOW_MS) {
					break;
				}

				const targetMidi = note.meta?.midi;
				if (targetMidi === undefined) continue;

				const bendOffsetSemitones = (note.meta?.bendCents ?? 0) / 100;
				const hit = input.midiNotes.some((m) =>
					matchesMidi(m, targetMidi + bendOffsetSemitones, toleranceCents)
				);
				if (hit) {
					matchedOnsetTime = note.time;
					candidates.push(note);
				}
			}

			for (const note of candidates) {
				const judgment = getJudgment(note.time - input.timeMs, ctx.config);
				if (judgment !== 'IGNORE' && judgment !== 'MISS') {
					events.push(ctx.applyHit(note, judgment));
				}
			}

			return events;
		}

		return [];
	}
}
