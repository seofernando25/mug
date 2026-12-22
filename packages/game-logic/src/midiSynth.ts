/**
 * Pure-TypeScript Standard MIDI File (SMF) parser & lush polyphonic synthesizer.
 * Renders multi-track MIDI files (like Songsterr exports) into warm stereo 16-bit PCM WAV
 * so Guitar Mode charts without bundled MP3s have rich, musical backing audio.
 */

interface MidiNoteEvent {
	startSec: number;
	durationSec: number;
	midi: number;
	velocity: number;
	channel: number;
	program: number;
}

interface TempoEvent {
	tick: number;
	usPerQuarter: number;
}

function readVarLen(view: DataView, offset: { pos: number }): number {
	let value = 0;
	let byte = 0;
	do {
		if (offset.pos >= view.byteLength) return value;
		byte = view.getUint8(offset.pos++);
		value = (value << 7) | (byte & 0x7f);
	} while (byte & 0x80);
	return value;
}

export function parseMidiNotes(data: Uint8Array): { notes: MidiNoteEvent[]; durationSec: number } {
	const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
	if (view.byteLength < 14) return { notes: [], durationSec: 0 };

	const headerId =
		String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
	if (headerId !== 'MThd') return { notes: [], durationSec: 0 };

	const headerLen = view.getUint32(4);
	const numTracks = view.getUint16(10);
	const ticksPerQuarter = view.getUint16(12) & 0x7fff;

	let pos = 8 + headerLen;
	const tempoEvents: TempoEvent[] = [{ tick: 0, usPerQuarter: 500_000 }];

	interface RawNote {
		startTick: number;
		endTick: number;
		midi: number;
		velocity: number;
		channel: number;
		program: number;
	}
	const rawNotes: RawNote[] = [];

	for (let t = 0; t < numTracks && pos + 8 <= view.byteLength; t++) {
		const chunkId = String.fromCharCode(
			view.getUint8(pos),
			view.getUint8(pos + 1),
			view.getUint8(pos + 2),
			view.getUint8(pos + 3)
		);
		const chunkLen = view.getUint32(pos + 4);
		pos += 8;
		const trackEnd = Math.min(view.byteLength, pos + chunkLen);

		if (chunkId !== 'MTrk') {
			pos = trackEnd;
			continue;
		}

		const cursor = { pos };
		let tick = 0;
		let runningStatus = 0;
		const channelPrograms = new Uint8Array(16);
		const activeNotes = new Map<string, { startTick: number; velocity: number; program: number }>();

		while (cursor.pos < trackEnd) {
			tick += readVarLen(view, cursor);
			if (cursor.pos >= trackEnd) break;

			let status = view.getUint8(cursor.pos);
			if (status < 0x80) {
				status = runningStatus;
			} else {
				cursor.pos++;
				if (status < 0xf0) runningStatus = status;
			}

			if (status === 0xff) {
				// Meta event
				if (cursor.pos >= trackEnd) break;
				const metaType = view.getUint8(cursor.pos++);
				const len = readVarLen(view, cursor);
				if (metaType === 0x51 && len === 3 && cursor.pos + 3 <= trackEnd) {
					const usPerQuarter =
						(view.getUint8(cursor.pos) << 16) |
						(view.getUint8(cursor.pos + 1) << 8) |
						view.getUint8(cursor.pos + 2);
					tempoEvents.push({ tick, usPerQuarter });
				}
				cursor.pos += len;
			} else if (status === 0xf0 || status === 0xf7) {
				const len = readVarLen(view, cursor);
				cursor.pos += len;
			} else {
				const cmd = status & 0xf0;
				const ch = status & 0x0f;
				if (cmd === 0x90 || cmd === 0x80) {
					if (cursor.pos + 2 > trackEnd) break;
					const note = view.getUint8(cursor.pos++);
					const vel = view.getUint8(cursor.pos++);
					const key = `${ch}:${note}`;
					if (cmd === 0x90 && vel > 0) {
						activeNotes.set(key, {
							startTick: tick,
							velocity: vel / 127,
							program: channelPrograms[ch]
						});
					} else {
						const started = activeNotes.get(key);
						if (started) {
							rawNotes.push({
								startTick: started.startTick,
								endTick: Math.max(started.startTick + 1, tick),
								midi: note,
								velocity: started.velocity,
								channel: ch,
								program: started.program
							});
							activeNotes.delete(key);
						}
					}
				} else if (cmd === 0xc0) {
					if (cursor.pos + 1 > trackEnd) break;
					channelPrograms[ch] = view.getUint8(cursor.pos++);
				} else if (cmd === 0xd0) {
					cursor.pos += 1;
				} else if (cmd === 0xa0 || cmd === 0xb0 || cmd === 0xe0) {
					cursor.pos += 2;
				} else {
					break;
				}
			}
		}

		// Close any lingering notes
		for (const [key, started] of activeNotes) {
			const [chStr, noteStr] = key.split(':');
			rawNotes.push({
				startTick: started.startTick,
				endTick: Math.max(started.startTick + ticksPerQuarter, tick),
				midi: Number(noteStr),
				velocity: started.velocity,
				channel: Number(chStr),
				program: started.program
			});
		}

		pos = trackEnd;
	}

	// Build tick -> seconds converter from sorted tempo map
	tempoEvents.sort((a, b) => a.tick - b.tick);
	const tempoSegments: { tick: number; sec: number; secPerTick: number }[] = [];
	let accSec = 0;
	let prevTick = 0;
	let prevSecPerTick = 0.5 / ticksPerQuarter;

	for (const te of tempoEvents) {
		accSec += (te.tick - prevTick) * prevSecPerTick;
		prevTick = te.tick;
		prevSecPerTick = te.usPerQuarter / 1_000_000 / ticksPerQuarter;
		tempoSegments.push({ tick: te.tick, sec: accSec, secPerTick: prevSecPerTick });
	}

	const tickToSec = (tk: number): number => {
		let seg = tempoSegments[0];
		for (let i = 1; i < tempoSegments.length; i++) {
			if (tempoSegments[i].tick <= tk) seg = tempoSegments[i];
			else break;
		}
		return seg.sec + (tk - seg.tick) * seg.secPerTick;
	};

	let maxEndSec = 0;
	const notes: MidiNoteEvent[] = rawNotes.map((rn) => {
		const startSec = tickToSec(rn.startTick);
		const endSec = tickToSec(rn.endTick);
		if (endSec > maxEndSec) maxEndSec = endSec;
		return {
			startSec,
			durationSec: Math.max(0.04, Math.min(8.0, endSec - startSec)),
			midi: rn.midi,
			velocity: rn.velocity,
			channel: rn.channel,
			program: rn.program
		};
	});

	return { notes, durationSec: maxEndSec };
}

function encodeStereoWav(left: Float32Array, right: Float32Array, sampleRate: number): Uint8Array {
	const numSamples = left.length;
	const dataSize = numSamples * 4; // 16-bit stereo
	const buffer = new ArrayBuffer(44 + dataSize);
	const view = new DataView(buffer);

	const writeStr = (offset: number, str: string) => {
		for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
	};

	writeStr(0, 'RIFF');
	view.setUint32(4, 36 + dataSize, true);
	writeStr(8, 'WAVE');
	writeStr(12, 'fmt ');
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true); // PCM
	view.setUint16(22, 2, true); // stereo
	view.setUint32(24, sampleRate, true);
	view.setUint32(28, sampleRate * 4, true);
	view.setUint16(32, 4, true);
	view.setUint16(34, 16, true);
	writeStr(36, 'data');
	view.setUint32(40, dataSize, true);

	let offset = 44;
	for (let i = 0; i < numSamples; i++) {
		const l = Math.max(-1, Math.min(1, Math.tanh(left[i] * 1.15)));
		const r = Math.max(-1, Math.min(1, Math.tanh(right[i] * 1.15)));
		view.setInt16(offset, Math.round(l * 32767), true);
		view.setInt16(offset + 2, Math.round(r * 32767), true);
		offset += 4;
	}

	return new Uint8Array(buffer);
}

/**
 * Synthesizes a warm, balanced stereo WAV backing track directly from a Standard MIDI File.
 * Tailors timbres by GM program (Bass, Rhodes/Piano, Organ, Strings/Choir, Synth, Percussion).
 */
export function synthesizeMidiToWav(midiBytes: Uint8Array, sampleRate = 22050): Uint8Array {
	const { notes, durationSec } = parseMidiNotes(midiBytes);
	const totalSec = Math.min(600, Math.max(5, durationSec + 2.5));
	const totalSamples = Math.ceil(totalSec * sampleRate);
	const left = new Float32Array(totalSamples);
	const right = new Float32Array(totalSamples);

	let noiseSeed = 1337;
	const nextNoise = () => {
		noiseSeed = (noiseSeed * 1664525 + 1013904223) >>> 0;
		return (noiseSeed / 4294967296) * 2 - 1;
	};

	for (const n of notes) {
		const startIdx = Math.floor(n.startSec * sampleRate);
		if (startIdx >= totalSamples) continue;

		// Channel 9 = GM Percussion
		if (n.channel === 9) {
			const isKick = n.midi === 35 || n.midi === 36;
			const isSnare = n.midi === 38 || n.midi === 40;
			const dur = isKick ? 0.22 : isSnare ? 0.16 : 0.06;
			const len = Math.min(totalSamples - startIdx, Math.floor(dur * sampleRate));
			const amp = n.velocity * (isKick ? 0.24 : isSnare ? 0.16 : 0.07);
			for (let i = 0; i < len; i++) {
				const t = i / sampleRate;
				let s = 0;
				if (isKick) {
					const freq = 44 + 105 * Math.exp(-t * 28);
					s = Math.sin(2 * Math.PI * freq * t) * Math.exp(-t * 14);
				} else if (isSnare) {
					s =
						(nextNoise() * 0.65 + Math.sin(2 * Math.PI * 190 * t) * 0.35) *
						Math.exp(-t * 20);
				} else {
					s = nextNoise() * Math.exp(-t * 55);
				}
				left[startIdx + i] += s * amp;
				right[startIdx + i] += s * amp;
			}
			continue;
		}

		// Skip SFX/Applause programs (120..127)
		if (n.program >= 120) continue;

		const freq = 440 * Math.pow(2, (n.midi - 69) / 12);
		const isBass = n.program >= 32 && n.program <= 39;
		const isStringsOrPad = n.program >= 48 && n.program <= 55;
		const isOrgan = n.program >= 16 && n.program <= 23;

		const releaseSec = isStringsOrPad ? 0.45 : isBass ? 0.12 : 0.24;
		const attackSec = isStringsOrPad ? 0.09 : 0.008;
		const dur = n.durationSec + releaseSec;
		const len = Math.min(totalSamples - startIdx, Math.floor(dur * sampleRate));

		// Subtle stereo panning by instrument group
		const pan = isBass ? 0 : isOrgan ? -0.35 : isStringsOrPad ? 0.28 : (n.channel % 2 === 0 ? -0.22 : 0.22);
		const gainBase = isBass ? 0.2 : isStringsOrPad ? 0.075 : isOrgan ? 0.095 : 0.11;
		const amp = n.velocity * gainBase;
		const gainL = amp * (1 - Math.max(0, pan) * 0.5);
		const gainR = amp * (1 + Math.min(0, pan) * 0.5);

		const w1 = 2 * Math.PI * freq;
		const w2 = w1 * 2;
		const w3 = w1 * 3;
		const detune = isStringsOrPad ? 1.0035 : 1.0;

		for (let i = 0; i < len; i++) {
			const t = i / sampleRate;
			let env = 1;
			if (t < attackSec) env = t / attackSec;
			else if (t > n.durationSec) {
				env = Math.max(0, 1 - (t - n.durationSec) / releaseSec);
			}
			if (!isStringsOrPad && !isOrgan) {
				env *= Math.exp(-t * (isBass ? 1.15 : 1.8));
			}

			let s: number;
			if (isBass) {
				// Warm Höfner-style fundamental + gentle 2nd harmonic pluck
				s = Math.sin(w1 * t) * 0.78 + Math.sin(w2 * t) * 0.22 * Math.exp(-t * 4);
			} else if (isStringsOrPad) {
				// Lush detuned Solina string ensemble
				s =
					Math.sin(w1 * t) * 0.55 +
					Math.sin(w1 * detune * t) * 0.3 +
					Math.sin(w2 * t) * 0.15;
			} else if (isOrgan) {
				// Warm Korg BX-3 drawbar harmonic blend
				s = Math.sin(w1 * t) * 0.6 + Math.sin(w2 * t) * 0.28 + Math.sin(w3 * t) * 0.12;
			} else {
				// Rhodes / Electric Piano bell-tine shimmer
				const tine = Math.exp(-t * 9);
				s = Math.sin(w1 * t) * 0.72 + Math.sin(w2 * t) * 0.2 * tine + Math.sin(w3 * t) * 0.08 * tine;
			}

			const sample = s * env;
			left[startIdx + i] += sample * gainL;
			right[startIdx + i] += sample * gainR;
		}
	}

	// Normalize gently so backing track sits comfortably around -3 dB peak
	let peak = 0;
	for (let i = 0; i < totalSamples; i++) {
		const a = Math.max(Math.abs(left[i]), Math.abs(right[i]));
		if (a > peak) peak = a;
	}
	if (peak > 0.01) {
		const scale = 0.78 / peak;
		for (let i = 0; i < totalSamples; i++) {
			left[i] *= scale;
			right[i] *= scale;
		}
	}

	return encodeStereoWav(left, right, sampleRate);
}
