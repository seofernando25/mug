import JSZip from 'jszip';
import type { GameModeId, GuitarNoteMeta } from './ir';
import { synthesizeMidiToWav } from './midiSynth';
import { parseMusicXml, parseMxlArchive } from './musicxml';

export interface ParsedOsuData {
	metadata: Record<string, string>;
	timingPoints: {
		time: number;
		beatLength: number;
		meter: number;
		sampleSet: number;
		sampleIndex: number;
		volume: number;
		uninherited: number;
		effects: number;
	}[];
	hitObjects: {
		x: number;
		y: number;
		time: number;
		type: number;
		hitSound: number;
		objectParams?: string;
		hitSample?: string;
	}[];
	sections: Record<string, string[]>;
}

export interface ConvertedHitObject {
	time: number;
	lane: number;
	type: 'tap' | 'hold';
	duration?: number | null;
	meta?: GuitarNoteMeta | null;
}

export interface ConvertedChartData {
	mode?: GameModeId;
	difficultyName: string;
	lanes: number;
	noteScrollSpeed: number;
	tuningMidi?: number[] | null;
	lyrics?: { time: number; text: string }[] | null;
}

export interface ProcessedSongData {
	metadata: {
		title: string;
		artist: string;
		audioFilename: string;
		bpm: number;
		previewStartTime: number;
		imageFilename?: string | null;
	};
	charts: ConvertedChartData[];
	hitObjects: ConvertedHitObject[][];
	audioContent: Uint8Array;
	imageContent?: Uint8Array | null;
}

function parseOsuFileContent(content: string): ParsedOsuData {
	const sections: Record<string, string[]> = {};
	let currentSection = '';

	content.split('\n').forEach((line) => {
		line = line.trim();
		if (line.startsWith('[') && line.endsWith(']')) {
			currentSection = line.slice(1, -1);
			sections[currentSection] = [];
		} else if (line && currentSection) {
			sections[currentSection].push(line);
		}
	});

	const metadata: Record<string, string> = {};
	sections.Metadata?.forEach((line) => {
		const [key, value] = line.split(':').map((s) => s.trim());
		if (key && value) metadata[key] = value;
	});

	sections.General?.forEach((line) => {
		const [key, value] = line.split(':').map((s) => s.trim());
		if (key && value && key === 'AudioFilename') {
			metadata.AudioFilename = value;
		}
		if (key && value && key === 'PreviewTime') {
			metadata.PreviewTime = value;
		}
	});

	const timingPoints: ParsedOsuData['timingPoints'] = [];
	sections.TimingPoints?.forEach((line) => {
		const [time, beatLength, meter, sampleSet, sampleIndex, volume, uninherited, effects] = line
			.split(',')
			.map(Number);
		timingPoints.push({
			time,
			beatLength,
			meter,
			sampleSet,
			sampleIndex,
			volume,
			uninherited,
			effects
		});
	});

	const hitObjects: ParsedOsuData['hitObjects'] = [];
	sections.HitObjects?.forEach((line) => {
		const [x, y, time, type, hitSound, ...rest] = line.split(',');
		const obj: ParsedOsuData['hitObjects'][number] = {
			x: Number(x),
			y: Number(y),
			time: Number(time),
			type: Number(type),
			hitSound: Number(hitSound)
		};
		if (rest.length > 0) obj.objectParams = rest.join(',');
		hitObjects.push(obj);
	});

	return { metadata, timingPoints, hitObjects, sections };
}

function convertOsuDataToChart(osuData: ParsedOsuData): {
	chartData: ConvertedChartData;
	hitObjects: ConvertedHitObject[];
} {
	const bpm = osuData.timingPoints.find((tp) => tp.uninherited !== 0)?.beatLength;
	const _calculatedBpm = bpm ? Math.round(60000 / bpm) : 120;

	const hitObjects: ConvertedHitObject[] = osuData.hitObjects.map((obj) => {
		const lane = Math.min(3, Math.max(0, Math.floor((obj.x / 512) * 4)));
		const isHold = (obj.type & 128) !== 0;
		let duration: number | null = null;
		let finalType: 'tap' | 'hold' = isHold ? 'hold' : 'tap';

		if (isHold && obj.objectParams) {
			const params = obj.objectParams.split(':');
			const endTimeString = params[0];
			const endTime = Number(endTimeString);

			if (!Number.isNaN(endTime) && endTime > obj.time) {
				duration = endTime - obj.time;
			} else {
				finalType = 'tap';
				duration = null;
			}
		} else if (isHold && !obj.objectParams) {
			finalType = 'tap';
			duration = null;
		}

		return {
			time: obj.time,
			lane,
			type: finalType,
			duration: duration
		};
	});

	return {
		chartData: {
			difficultyName: osuData.metadata.Version || 'Normal',
			lanes: 4,
			noteScrollSpeed: osuData.metadata.ApproachRate ? Number(osuData.metadata.ApproachRate) : 1.0,
			lyrics: null
		},
		hitObjects: hitObjects
	};
}

function createSilentWav(durationSeconds: number, sampleRate = 22050): Uint8Array {
	const numSamples = Math.max(sampleRate, Math.ceil(durationSeconds * sampleRate));
	const dataSize = numSamples * 2; // 16-bit mono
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
	view.setUint16(22, 1, true); // mono
	view.setUint32(24, sampleRate, true);
	view.setUint32(28, sampleRate * 2, true);
	view.setUint16(32, 2, true);
	view.setUint16(34, 16, true);
	writeStr(36, 'data');
	view.setUint32(40, dataSize, true);
	return new Uint8Array(buffer);
}

export async function processFileAndExtractData(
	fileBlob: Blob,
	optionalAudioFile?: File
): Promise<ProcessedSongData> {
	const filename = fileBlob instanceof File ? fileBlob.name : '';
	const fileExtension = filename.split('.').pop()?.toLowerCase();

	const supportedExts = new Set(['osz', 'mug', 'xml', 'musicxml', 'mxl', 'zip']);
	if (!fileExtension || !supportedExts.has(fileExtension)) {
		throw new Error(
			'Invalid file type. Only .osz, .mug, .xml, .musicxml, .mxl, and Songsterr .zip files are accepted.'
		);
	}

	if (fileExtension === 'zip') {
		const zip = await JSZip.loadAsync(await fileBlob.arrayBuffer());
		const xmlEntry = Object.entries(zip.files).find(
			([name, f]) =>
				!f.dir &&
				!name.startsWith('__MACOSX') &&
				(name.toLowerCase().endsWith('.musicxml') || name.toLowerCase().endsWith('.xml'))
		);
		if (!xmlEntry) {
			throw new Error('No .musicxml or .xml score file found inside .zip archive.');
		}

		const parsed = parseMusicXml(await xmlEntry[1].async('text'));
		// Filter out tiny non-musical SFX tracks (e.g. 2-note Applause) when fuller tracks exist
		const playableCharts = parsed.charts.filter((c) => c.notes.length >= 10);
		const chartsToUse = playableCharts.length > 0 ? playableCharts : parsed.charts;

		// Extract synced lyrics from Songsterr .raw.json if present
		let extractedLyrics: { time: number; text: string }[] | null = null;
		const rawJsonEntry = Object.entries(zip.files).find(
			([name, f]) => !f.dir && !name.startsWith('__MACOSX') && name.toLowerCase().endsWith('.raw.json')
		);
		if (rawJsonEntry) {
			try {
				const rawObj = JSON.parse(await rawJsonEntry[1].async('text')) as {
					tracks?: Array<{
						lyrics?: Array<{ line?: number; offset?: number; text?: string }>;
						newLyrics?: Array<{ offset?: number; text?: string }>;
					}>;
				};
				const msPerMeasure = (60000 / Math.max(40, parsed.metadata.bpm)) * 4;
				for (const tr of rawObj.tracks ?? []) {
					const lyricBlock = tr.newLyrics?.[0] ?? tr.lyrics?.[0];
					if (lyricBlock?.text && lyricBlock.text.trim().length > 10) {
						const startMeasure = lyricBlock.offset ?? 0;
						const lines = lyricBlock.text
							.replace(/- /g, '')
							.replace(/-/g, '')
							.split(/\n+|\s{2,}/)
							.map((l) => l.trim())
							.filter((l) => l.length > 0);
						if (lines.length > 0) {
							extractedLyrics = lines.map((text, idx) => ({
								time: Math.round((startMeasure + idx * 2) * msPerMeasure),
								text
							}));
							break;
						}
					}
				}
			} catch {
				// Ignore malformed raw.json lyrics
			}
		}

		// Prefer bundled audio file inside the zip, else optionalAudioFile, else synthesize from bundled .mid!
		const bundledAudioEntry = Object.entries(zip.files).find(
			([name, f]) =>
				!f.dir &&
				!name.startsWith('__MACOSX') &&
				/\.(mp3|wav|ogg)$/i.test(name)
		);
		const bundledMidiEntry = Object.entries(zip.files).find(
			([name, f]) => !f.dir && !name.startsWith('__MACOSX') && /\.mid$/i.test(name)
		);

		let zipAudioContent: Uint8Array;
		let zipAudioFilename: string;

		if (optionalAudioFile) {
			zipAudioContent = new Uint8Array(await optionalAudioFile.arrayBuffer());
			zipAudioFilename = optionalAudioFile.name;
		} else if (bundledAudioEntry) {
			zipAudioContent = await bundledAudioEntry[1].async('uint8array');
			zipAudioFilename = bundledAudioEntry[0].split('/').pop() ?? 'backing-track.mp3';
		} else if (bundledMidiEntry) {
			const midiBytes = await bundledMidiEntry[1].async('uint8array');
			zipAudioContent = synthesizeMidiToWav(midiBytes, 22050);
			zipAudioFilename = 'backing-track.wav';
		} else {
			const lastNoteEndMs = chartsToUse.reduce((max, c) => {
				const chartMax = c.notes.reduce((m, n) => Math.max(m, n.timeMs + n.durationMs), 0);
				return Math.max(max, chartMax);
			}, 10_000);
			zipAudioContent = createSilentWav(Math.min(600, lastNoteEndMs / 1000 + 3));
			zipAudioFilename = 'backing-track.wav';
		}

		return {
			metadata: {
				title: parsed.metadata.title,
				artist: parsed.metadata.artist,
				audioFilename: zipAudioFilename,
				bpm: parsed.metadata.bpm,
				previewStartTime: 0
			},
			charts: chartsToUse.map((c) => ({
				mode: c.mode,
				difficultyName: c.difficultyName,
				lanes: c.lanes,
				noteScrollSpeed: c.noteScrollSpeed,
				tuningMidi: c.tuningMidi ?? null,
				lyrics: c.lyrics ?? extractedLyrics ?? null
			})),
			hitObjects: chartsToUse.map((c) =>
				c.notes.map((n) => ({
					time: n.timeMs,
					lane: n.lane,
					type: n.type,
					duration: n.type === 'hold' ? n.durationMs : null,
					meta: n.meta ?? null
				}))
			),
			audioContent: zipAudioContent
		};
	}

	if (fileExtension === 'xml' || fileExtension === 'musicxml' || fileExtension === 'mxl') {
		const parsed =
			fileExtension === 'mxl'
				? await parseMxlArchive(await fileBlob.arrayBuffer())
				: parseMusicXml(await fileBlob.text());

		const lastNoteEndMs = parsed.charts.reduce((max, c) => {
			const chartMax = c.notes.reduce((m, n) => Math.max(m, n.timeMs + n.durationMs), 0);
			return Math.max(max, chartMax);
		}, 10_000);

		const audioContent = optionalAudioFile
			? new Uint8Array(await optionalAudioFile.arrayBuffer())
			: createSilentWav(Math.min(600, lastNoteEndMs / 1000 + 3));
		const audioFilename = optionalAudioFile?.name ?? 'backing-track.wav';

		return {
			metadata: {
				title: parsed.metadata.title,
				artist: parsed.metadata.artist,
				audioFilename,
				bpm: parsed.metadata.bpm,
				previewStartTime: 0
			},
			charts: parsed.charts.map((c) => ({
				mode: c.mode,
				difficultyName: c.difficultyName,
				lanes: c.lanes,
				noteScrollSpeed: c.noteScrollSpeed,
				tuningMidi: c.tuningMidi ?? null,
				lyrics: c.lyrics ?? null
			})),
			hitObjects: parsed.charts.map((c) =>
				c.notes.map((n) => ({
					time: n.timeMs,
					lane: n.lane,
					type: n.type,
					duration: n.type === 'hold' ? n.durationMs : null,
					meta: n.meta ?? null
				}))
			),
			audioContent
		};
	}

	let mugData: ProcessedSongData;
	let audioContent: Uint8Array | null = null;
	let audioFilename: string | null = null;
	let imageContent: Uint8Array | null = null;
	let imageFilename: string | null = null;

	const fileBuffer = await fileBlob.arrayBuffer();
	const jszip = await JSZip.loadAsync(fileBuffer);

	if (fileExtension === 'osz') {
		const osuFiles = Object.entries(jszip.files).filter(
			([name]) => name.endsWith('.osu') && !name.startsWith('__MACOSX')
		);
		if (osuFiles.length === 0) throw new Error('No .osu files found in the .osz file.');

		const allParsedOsuData = await Promise.all(
			osuFiles.map(async ([, osuFile]) => {
				const content = await osuFile.async('text');
				return parseOsuFileContent(content);
			})
		);

		const foundAudioFilename = allParsedOsuData.find((p) => p.metadata?.AudioFilename)?.metadata
			?.AudioFilename;
		if (!foundAudioFilename) throw new Error('Could not find AudioFilename in .osu files.');
		audioFilename = foundAudioFilename;

		const primaryOsuData = allParsedOsuData.find((p) => p.metadata?.Title && p.metadata?.Artist);
		if (!primaryOsuData)
			throw new Error('Could not extract base song metadata (Title, Artist) from .osu files.');

		const initialTimingPoint = primaryOsuData.timingPoints.find(
			(tp: ParsedOsuData['timingPoints'][number]) => tp.uninherited !== 0
		);
		const bpm = initialTimingPoint ? Math.round(60000 / initialTimingPoint.beatLength) : 120;

		const convertedChartsWithHitObjects = allParsedOsuData.map((osuData) =>
			convertOsuDataToChart(osuData)
		);

		const audioFileEntry = Object.entries(jszip.files).find(
			([name]) => name === audioFilename || name.endsWith(`/${audioFilename}`)
		);
		if (!audioFileEntry) throw new Error(`Audio file "${audioFilename}" not found in .osz.`);
		audioContent = await audioFileEntry[1].async('uint8array');

		const osuDataWithEvents = allParsedOsuData.find((p) => p.sections.Events?.length > 0);
		if (osuDataWithEvents) {
			const eventSection = osuDataWithEvents.sections.Events;
			const bgEvent = eventSection.find((line) => line.startsWith('0,0,'));
			if (bgEvent) {
				const parts = bgEvent.split(',');
				if (parts.length > 2) {
					const bgFilename = parts[2].replace(/"/g, '');
					const imageFileEntry = Object.entries(jszip.files).find(
						([name]) => name === bgFilename || name.endsWith(`/${bgFilename}`)
					);
					if (imageFileEntry) {
						imageFilename = imageFileEntry[0];
						imageContent = await imageFileEntry[1].async('uint8array');
					}
				}
			}
		}

		const previewTime = primaryOsuData.metadata.PreviewTime
			? Number(primaryOsuData.metadata.PreviewTime)
			: 0;

		mugData = {
			metadata: {
				title: primaryOsuData.metadata.Title || 'Unknown Title',
				artist: primaryOsuData.metadata.Artist || 'Unknown Artist',
				audioFilename: audioFilename,
				imageFilename: imageFilename,
				bpm: bpm,
				previewStartTime: previewTime
			},
			charts: convertedChartsWithHitObjects.map((cd) => cd.chartData),
			hitObjects: convertedChartsWithHitObjects.map((cd) => cd.hitObjects),
			audioContent: audioContent,
			imageContent: imageContent
		};
	} else if (fileExtension === 'mug') {
		const songJsonFile = jszip.file('song.json');
		if (!songJsonFile) throw new Error('song.json not found in .mug file.');

		const songJsonContent = await songJsonFile.async('text');
		const mugFileData = JSON.parse(songJsonContent);

		if (
			!mugFileData.metadata?.title ||
			!mugFileData.metadata?.artist ||
			!mugFileData.metadata?.audioFilename ||
			!mugFileData.metadata?.bpm
		) {
			throw new Error('Invalid .mug song.json structure: Missing metadata.');
		}
		if (!Array.isArray(mugFileData.charts) || mugFileData.charts.length === 0) {
			throw new Error('Invalid .mug song.json structure: Missing or empty charts array.');
		}
		if (
			!Array.isArray(mugFileData.hitObjects) ||
			mugFileData.hitObjects.length !== mugFileData.charts.length ||
			!mugFileData.hitObjects.every(Array.isArray)
		) {
			throw new Error('Invalid .mug song.json structure: Invalid hitObjects array.');
		}

		audioFilename = mugFileData.metadata.audioFilename;
		if (!audioFilename) {
			throw new Error('Invalid .mug song.json structure: Missing audioFilename.');
		}
		const audioFileEntry = Object.entries(jszip.files).find(
			([name]) => name === audioFilename || name.endsWith(`/${audioFilename}`)
		);
		if (!audioFileEntry) throw new Error(`Audio file "${audioFilename}" not found in .mug.`);
		audioContent = await audioFileEntry[1].async('uint8array');

		imageFilename = mugFileData.metadata.imageFilename;
		if (imageFilename) {
			const imageFileEntry = Object.entries(jszip.files).find(
				([name]) => name === imageFilename || name.endsWith(`/${imageFilename}`)
			);
			if (imageFileEntry) {
				imageContent = await imageFileEntry[1].async('uint8array');
			}
		}

		mugData = {
			metadata: {
				title: mugFileData.metadata.title,
				artist: mugFileData.metadata.artist,
				audioFilename: audioFilename,
				imageFilename: imageFilename ?? undefined,
				bpm: mugFileData.metadata.bpm,
				previewStartTime: mugFileData.metadata.previewStartTime ?? 0
			},
			charts: mugFileData.charts,
			hitObjects: mugFileData.hitObjects,
			audioContent: audioContent,
			imageContent: imageContent ?? undefined
		};
	} else {
		throw new Error('Unsupported file extension.');
	}

	if (
		!mugData ||
		!mugData.metadata ||
		!mugData.charts ||
		!Array.isArray(mugData.charts) ||
		mugData.charts.length === 0 ||
		!mugData.hitObjects ||
		!Array.isArray(mugData.hitObjects) ||
		mugData.hitObjects.length !== mugData.charts.length ||
		!audioContent ||
		!mugData.metadata.audioFilename
	) {
		throw new Error('Failed to process file into a valid and complete song data structure.');
	}

	return mugData;
}
