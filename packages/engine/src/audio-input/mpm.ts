export interface MpmPitchResult {
	frequencyHz: number;
	midiFloat: number;
	clarity: number;
	rms: number;
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

export function frequencyToMidi(freqHz: number, referencePitchHz = 440): number {
	return 69 + 12 * Math.log2(freqHz / referencePitchHz);
}

export function midiToFrequency(midi: number, referencePitchHz = 440): number {
	return referencePitchHz * Math.pow(2, (midi - 69) / 12);
}

export function midiToNoteName(midi: number): string {
	const rounded = Math.round(midi);
	const octave = Math.floor(rounded / 12) - 1;
	const name = NOTE_NAMES[((rounded % 12) + 12) % 12];
	return `${name}${octave}`;
}

export function getTunerReadout(
	frequencyHz: number,
	referencePitchHz = 440
): {
	noteName: string;
	targetMidi: number;
	centsOff: number;
} {
	const midiFloat = frequencyToMidi(frequencyHz, referencePitchHz);
	const targetMidi = Math.round(midiFloat);
	const centsOff = (midiFloat - targetMidi) * 100;
	return {
		noteName: midiToNoteName(targetMidi),
		targetMidi,
		centsOff
	};
}

/**
 * Pure-TypeScript McLeod Pitch Method (MPM) detector using Normalized Square Difference Function (NSDF)
 * with DC removal, 2x anti-aliased decimated coarse search + full-rate local refinement,
 * harmonic/octave-error rejection, and parabolic peak interpolation.
 * Zero external dependencies, sub-cent accuracy, ideal for guitar/bass/voice in an AudioWorklet.
 */
export function detectPitchMpm(
	samples: Float32Array,
	sampleRate: number,
	opts?: {
		minFreqHz?: number;
		maxFreqHz?: number;
		cutoff?: number;
		rmsThreshold?: number;
		nsdfBuffer?: Float32Array;
	}
): MpmPitchResult {
	const n = samples.length;
	if (n < 64) {
		return { frequencyHz: 0, midiFloat: 0, clarity: 0, rms: 0 };
	}

	// Remove DC offset and compute RMS
	let mean = 0;
	for (let i = 0; i < n; i++) mean += samples[i];
	mean /= n;

	const centered = new Float32Array(n);
	let sumSq = 0;
	for (let i = 0; i < n; i++) {
		const s = samples[i] - mean;
		centered[i] = s;
		sumSq += s * s;
	}
	const rms = Math.sqrt(sumSq / n);
	const rmsThreshold = opts?.rmsThreshold ?? 0.008;
	if (rms < rmsThreshold) {
		return { frequencyHz: 0, midiFloat: 0, clarity: 0, rms };
	}

	const minFreqHz = opts?.minFreqHz ?? 38; // Covers down to D#1 / Drop tunings / bass E1
	const maxFreqHz = opts?.maxFreqHz ?? 1400; // Covers high guitar frets (~E6)
	const cutoff = opts?.cutoff ?? 0.88;

	// Use 2x decimated anti-aliased coarse search when buffer & sample rate allow,
	// then refine at full sample rate around the winning lag for sub-cent precision.
	const useDecimation = n >= 1024 && sampleRate >= 22050;
	let searchBuf: Float32Array;
	let searchRate: number;

	if (useDecimation) {
		const decLen = Math.floor(n / 2);
		searchBuf = new Float32Array(decLen);
		searchBuf[0] = centered[0];
		for (let i = 1; i < decLen - 1; i++) {
			const j = i * 2;
			searchBuf[i] = 0.25 * centered[j - 1] + 0.5 * centered[j] + 0.25 * centered[j + 1];
		}
		searchBuf[decLen - 1] = centered[(decLen - 1) * 2];
		searchRate = sampleRate / 2;
	} else {
		searchBuf = centered;
		searchRate = sampleRate;
	}

	const sn = searchBuf.length;
	const minLag = Math.max(2, Math.floor(searchRate / maxFreqHz));
	const maxLag = Math.min(Math.floor(sn / 2), Math.ceil(searchRate / minFreqHz));
	if (maxLag <= minLag) {
		return { frequencyHz: 0, midiFloat: 0, clarity: 0, rms };
	}

	const nsdf =
		opts?.nsdfBuffer && opts.nsdfBuffer.length > maxLag
			? opts.nsdfBuffer
			: new Float32Array(maxLag + 1);

	for (let tau = 0; tau <= maxLag; tau++) {
		let acf = 0;
		let divisorM = 0;
		const limit = sn - tau;
		for (let i = 0; i < limit; i++) {
			const a = searchBuf[i];
			const b = searchBuf[i + tau];
			acf += a * b;
			divisorM += a * a + b * b;
		}
		nsdf[tau] = divisorM > 0 ? (2 * acf) / divisorM : 0;
	}

	// Find key maxima (highest peak in each positive NSDF lobe after first zero-crossing)
	const peakLags: number[] = [];
	const peakValues: number[] = [];
	let i = 1;
	while (i <= maxLag && nsdf[i] > 0) i++;

	while (i < maxLag) {
		while (i < maxLag && nsdf[i] <= 0) i++;
		let bestLag = i;
		let bestVal = -1;
		while (i <= maxLag && nsdf[i] > 0) {
			if (nsdf[i] > bestVal) {
				bestVal = nsdf[i];
				bestLag = i;
			}
			i++;
		}
		if (bestVal > 0 && bestLag >= minLag && bestLag < maxLag) {
			peakLags.push(bestLag);
			peakValues.push(bestVal);
		}
	}

	if (peakLags.length === 0) {
		return { frequencyHz: 0, midiFloat: 0, clarity: 0, rms };
	}

	let highestPeak = 0;
	for (let k = 0; k < peakValues.length; k++) {
		if (peakValues[k] > highestPeak) highestPeak = peakValues[k];
	}

	const threshold = highestPeak * cutoff;
	let chosenIdx = -1;
	for (let k = 0; k < peakValues.length; k++) {
		if (peakValues[k] >= threshold) {
			chosenIdx = k;
			break;
		}
	}

	if (chosenIdx === -1) {
		return { frequencyHz: 0, midiFloat: 0, clarity: 0, rms };
	}

	let coarseLag = peakLags[chosenIdx];
	let clarity = peakValues[chosenIdx];

	// Octave-error guard: if the 2x period (sub-harmonic / true fundamental) has a
	// meaningfully stronger NSDF peak than the selected peak, prefer the true fundamental.
	const doubleLag = coarseLag * 2;
	if (doubleLag + 2 < maxLag) {
		let bestDoubleVal = -1;
		let bestDoubleLag = doubleLag;
		for (let d = doubleLag - 2; d <= doubleLag + 2; d++) {
			if (nsdf[d] > bestDoubleVal) {
				bestDoubleVal = nsdf[d];
				bestDoubleLag = d;
			}
		}
		if (bestDoubleVal > clarity + 0.08) {
			coarseLag = bestDoubleLag;
			clarity = bestDoubleVal;
		}
	}

	// Refine lag at full sample rate around coarseLag * 2 for sub-cent precision
	let refinedLag: number;
	if (useDecimation) {
		const centerLag = coarseLag * 2;
		const fullMin = Math.max(2, centerLag - 4);
		const fullMax = Math.min(n - 4, centerLag + 4);
		const span = fullMax - fullMin + 1;
		const localNsdf = new Float32Array(span);
		let bestLocalIdx = 0;
		let bestLocalVal = -2;

		for (let idx = 0; idx < span; idx++) {
			const tau = fullMin + idx;
			let acf = 0;
			let divisorM = 0;
			const limit = n - tau;
			for (let j = 0; j < limit; j++) {
				const a = centered[j];
				const b = centered[j + tau];
				acf += a * b;
				divisorM += a * a + b * b;
			}
			const val = divisorM > 0 ? (2 * acf) / divisorM : 0;
			localNsdf[idx] = val;
			if (val > bestLocalVal) {
				bestLocalVal = val;
				bestLocalIdx = idx;
			}
		}

		clarity = Math.max(clarity, bestLocalVal);
		const bestFullLag = fullMin + bestLocalIdx;
		if (bestLocalIdx > 0 && bestLocalIdx < span - 1) {
			const y0 = localNsdf[bestLocalIdx - 1];
			const y1 = localNsdf[bestLocalIdx];
			const y2 = localNsdf[bestLocalIdx + 1];
			const denom = 2 * (y0 - 2 * y1 + y2);
			const shift = denom !== 0 ? (y0 - y2) / denom : 0;
			refinedLag = bestFullLag + Math.max(-0.5, Math.min(0.5, shift));
		} else {
			refinedLag = bestFullLag;
		}
	} else {
		const y0 = nsdf[coarseLag - 1];
		const y1 = nsdf[coarseLag];
		const y2 = nsdf[coarseLag + 1];
		const denom = 2 * (y0 - 2 * y1 + y2);
		const shift = denom !== 0 ? (y0 - y2) / denom : 0;
		refinedLag = coarseLag + Math.max(-0.5, Math.min(0.5, shift));
	}

	const frequencyHz = sampleRate / refinedLag;
	if (frequencyHz < minFreqHz || frequencyHz > maxFreqHz) {
		return { frequencyHz: 0, midiFloat: 0, clarity: 0, rms };
	}

	return {
		frequencyHz,
		midiFloat: frequencyToMidi(frequencyHz),
		clarity,
		rms
	};
}
