import { getJudgment } from '../rules';
import type { GameEvent, GameInput, IGameMode, ModeContext } from '../types';

export class VsrgMode implements IGameMode {
	readonly id = 'vsrg';

	handleInput(input: GameInput, ctx: ModeContext): GameEvent[] {
		if (input.kind === 'lane_press') {
			const missWindow = ctx.config.timingWindows.meh;
			for (let i = ctx.upcomingIndex; i < ctx.state.notes.length; i++) {
				const note = ctx.state.notes[i];
				if (note.lane !== input.lane) continue;
				if (note.isHit || note.isMissed) continue;
				if (note.time > input.timeMs + missWindow) break;

				const diff = note.time - input.timeMs;
				const judgment = getJudgment(diff, ctx.config);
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
			const diff = endTime - input.timeMs;
			const judgment = getJudgment(diff, ctx.config);

			if (judgment === 'IGNORE' || judgment === 'MISS') {
				return [ctx.breakHold(note, [])];
			}

			return [ctx.applyHoldRelease(note, judgment)];
		}

		return [];
	}
}
