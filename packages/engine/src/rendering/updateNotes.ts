import type { EngineNote } from '../types';
import type { RenderContext } from './contracts';
import { HoldNote } from './HoldNote';
import type { NotePool } from './NotePool';

export const Timing = {
	LOOKAHEAD_SECONDS: 3.0,
	NOTE_RENDER_GRACE_PERIOD_MS: 500
};

const processedIdsScratch = new Set<string | number>();

export function updateNotes(
	ctx: RenderContext,
	notePool: NotePool,
	visibleNotes: readonly EngineNote[]
): void {
	processedIdsScratch.clear();

	for (let i = 0; i < visibleNotes.length; i++) {
		const noteData = visibleNotes[i];
		const noteId = noteData.id;
		processedIdsScratch.add(noteId);

		let activeNote = notePool.getActiveNoteById(noteId);
		const isJudgedByGame = noteData.isHit || noteData.isMissed || noteData.holdBroken;

		if (isJudgedByGame) {
			if (!activeNote) continue;
			activeNote.isJudged = true;
			activeNote.isActivelyHeld = noteData.isHolding;
			activeNote.isBroken = noteData.holdBroken;
			activeNote.isSatisfied = noteData.holdSatisfied;

			if (activeNote.note_type === 'tap') {
				notePool.releaseNote(activeNote);
			} else if (activeNote instanceof HoldNote) {
				activeNote.reposition(ctx);
				if (activeNote.isOffscreen(ctx)) {
					notePool.releaseNote(activeNote);
				}
			}
			continue;
		}

		if (!activeNote) {
			activeNote = notePool.getNote(noteData);
		}
		activeNote.isActivelyHeld = noteData.isHolding;
		activeNote.isBroken = noteData.holdBroken;
		activeNote.isSatisfied = noteData.holdSatisfied;

		activeNote.reposition(ctx);
		if (!activeNote.isVisible) {
			activeNote.show();
		}
	}

	for (const activeNote of Array.from(notePool.getActiveNotes())) {
		if (processedIdsScratch.has(activeNote.id)) continue;

		if (activeNote.isJudged) {
			if (activeNote.note_type === 'tap') {
				notePool.releaseNote(activeNote);
				continue;
			}
			activeNote.reposition(ctx);
			if (activeNote.isOffscreen(ctx)) {
				notePool.releaseNote(activeNote);
			}
		} else {
			activeNote.isActivelyHeld = false;
			activeNote.reposition(ctx);
			if (activeNote.isOffscreen(ctx)) {
				notePool.releaseNote(activeNote);
			}
		}
	}
}
