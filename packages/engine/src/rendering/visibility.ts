import type { EngineNote } from '../types';

/**
 * Collects notes that overlap the time window [minTimeMs, maxTimeMs].
 * Assumes `notes` is sorted ascending by `time` (as guaranteed by RhythmEngine).
 * Includes earlier `hold` notes whose tail (`time + duration`) extends into `minTimeMs`.
 */
export function collectVisibleNotes(
	notes: readonly EngineNote[],
	minTimeMs: number,
	maxTimeMs: number
): EngineNote[] {
	const len = notes.length;
	if (len === 0 || maxTimeMs < minTimeMs) return [];

	// Binary search for the first note with time >= minTimeMs
	let low = 0;
	let high = len;
	while (low < high) {
		const mid = (low + high) >>> 1;
		if (notes[mid].time < minTimeMs) {
			low = mid + 1;
		} else {
			high = mid;
		}
	}

	const visible: EngineNote[] = [];

	// Include any earlier hold notes that still span into the visible window
	for (let i = 0; i < low; i++) {
		const note = notes[i];
		if (
			note.note_type === 'hold' &&
			typeof note.duration === 'number' &&
			note.duration > 0 &&
			note.time + note.duration >= minTimeMs
		) {
			visible.push(note);
		}
	}

	// Collect all notes starting within [minTimeMs, maxTimeMs]
	for (let i = low; i < len; i++) {
		const note = notes[i];
		if (note.time > maxTimeMs) break;
		visible.push(note);
	}

	return visible;
}
