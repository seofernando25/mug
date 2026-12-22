import { XMLParser } from 'fast-xml-parser';
import JSZip from 'jszip';
import {
	type GuitarNoteMeta,
	type GuitarTechnique,
	type ParsedMusicXmlResult,
	pitchToMidi,
	STANDARD_GUITAR_TUNING_MIDI,
	type UnifiedChart,
	type UnifiedNote
} from './ir';

interface OrderedXmlNode {
	[tagName: string]: OrderedXmlNode[] | Record<string, unknown> | string | number | undefined;
	':@'?: Record<string, string | number | boolean>;
}

const xmlParser = new XMLParser({
	preserveOrder: true,
	ignoreAttributes: false,
	attributeNamePrefix: '',
	parseTagValue: false,
	trimValues: true
});

function getTagName(node: OrderedXmlNode): string | null {
	for (const key of Object.keys(node)) {
		if (key !== ':@' && key !== '#text') return key;
	}
	return null;
}

function getChildren(node: OrderedXmlNode, tagName?: string): OrderedXmlNode[] {
	const key = tagName ?? getTagName(node);
	if (!key) return [];
	const val = node[key];
	return Array.isArray(val) ? val : [];
}

function findChild(children: OrderedXmlNode[], tag: string): OrderedXmlNode | undefined {
	return children.find((c) => tag in c);
}

function findChildren(children: OrderedXmlNode[], tag: string): OrderedXmlNode[] {
	return children.filter((c) => tag in c);
}

function getText(node: OrderedXmlNode | undefined): string | undefined {
	if (!node) return undefined;
	const children = getChildren(node);
	for (const child of children) {
		if ('#text' in child && child['#text'] !== undefined) {
			return String(child['#text']).trim();
		}
	}
	return undefined;
}

function getChildText(children: OrderedXmlNode[], tag: string): string | undefined {
	return getText(findChild(children, tag));
}

function getAttr(node: OrderedXmlNode | undefined, attr: string): string | undefined {
	const attrs = node?.[':@'];
	if (!attrs || attrs[attr] === undefined) return undefined;
	return String(attrs[attr]);
}

function inferStringAndFret(
	midi: number,
	tuningMidi: readonly number[]
): { string: number; fret: number } {
	const numStrings = tuningMidi.length;
	let bestStringIdx = 0;
	let bestFret = 0;
	let bestScore = Number.POSITIVE_INFINITY;

	for (let i = 0; i < numStrings; i++) {
		const fret = midi - tuningMidi[i];
		if (fret >= 0 && fret <= 24) {
			const score = fret;
			if (score < bestScore) {
				bestScore = score;
				bestStringIdx = i;
				bestFret = fret;
			}
		}
	}

	// MusicXML string numbering is 1 = highest string, numStrings = lowest string
	const musicXmlString = numStrings - bestStringIdx;
	return { string: musicXmlString, fret: bestFret };
}

function extractTechnique(notationsChildren: OrderedXmlNode[]): {
	technique: GuitarTechnique;
	bendCents?: number;
} {
	const technicalNode = findChild(notationsChildren, 'technical');
	const techChildren = technicalNode ? getChildren(technicalNode, 'technical') : [];

	if (findChild(techChildren, 'hammer-on')) return { technique: 'hammer_on' };
	if (findChild(techChildren, 'pull-off')) return { technique: 'pull_off' };
	if (findChild(techChildren, 'harmonic')) return { technique: 'harmonic' };
	if (findChild(techChildren, 'tap')) return { technique: 'tap' };

	const bendNode = findChild(techChildren, 'bend');
	if (bendNode) {
		const alterText = getChildText(getChildren(bendNode, 'bend'), 'bend-alter');
		const bendSemitones = alterText ? Number.parseFloat(alterText) : 1;
		return { technique: 'bend', bendCents: Math.round(bendSemitones * 100) };
	}

	if (findChild(notationsChildren, 'slide') || findChild(notationsChildren, 'glissando')) {
		return { technique: 'slide' };
	}

	const articulations = findChild(notationsChildren, 'articulations');
	if (articulations) {
		const artChildren = getChildren(articulations, 'articulations');
		if (findChild(artChildren, 'staccato') || findChild(artChildren, 'muted')) {
			return { technique: 'palm_mute' };
		}
	}

	return { technique: 'normal' };
}

/**
 * Parses a MusicXML 4.0 (`score-partwise`) XML string into MUG's UnifiedChart IR.
 * Spec-compliant with `<divisions>`, `<sound tempo>`, `<backup>`, `<forward>`,
 * `<chord/>`, `<tie>`, `<staff-tuning>`, and `<technical>` guitar articulations.
 */
export function parseMusicXml(xmlContent: string): ParsedMusicXmlResult {
	const parsed = xmlParser.parse(xmlContent) as OrderedXmlNode[];
	const root = parsed.find((n) => 'score-partwise' in n);
	if (!root) {
		throw new Error('Invalid MusicXML: missing <score-partwise> root element.');
	}

	const rootChildren = getChildren(root, 'score-partwise');

	// Extract Work Title & Artist
	const workNode = findChild(rootChildren, 'work');
	const movementTitle = getChildText(rootChildren, 'movement-title');
	const workTitle = workNode ? getChildText(getChildren(workNode, 'work'), 'work-title') : undefined;
	const title = workTitle || movementTitle || 'Untitled Score';

	let artist = 'Unknown Artist';
	const identNode = findChild(rootChildren, 'identification');
	if (identNode) {
		const creators = findChildren(getChildren(identNode, 'identification'), 'creator');
		const composer =
			creators.find((c) => getAttr(c, 'type') === 'composer') ?? creators[0];
		const composerName = getText(composer);
		if (composerName) artist = composerName;
	}

	// Build part-id -> display name map
	const partNames = new Map<string, string>();
	const partListNode = findChild(rootChildren, 'part-list');
	if (partListNode) {
		for (const sp of findChildren(getChildren(partListNode, 'part-list'), 'score-part')) {
			const id = getAttr(sp, 'id');
			if (!id) continue;
			const spChildren = getChildren(sp, 'score-part');
			const partName = getChildText(spChildren, 'part-name');
			const instrumentNode = findChild(spChildren, 'score-instrument');
			const instrumentName = instrumentNode
				? getChildText(getChildren(instrumentNode, 'instrument-name'), 'instrument-name')
				: undefined;
			// Prefer descriptive part-name (e.g. "Don Felder | 12-String Acoustic") over generic GM instrument name
			partNames.set(id, partName || instrumentName || id);
		}
	}

	const partNodes = findChildren(rootChildren, 'part');
	const charts: UnifiedChart[] = [];
	let songInitialBpm = 120;
	let foundInitialBpm = false;

	for (const partNode of partNodes) {
		const partId = getAttr(partNode, 'id') ?? `P${charts.length + 1}`;
		const partName = partNames.get(partId) ?? partId;
		const measures = findChildren(getChildren(partNode, 'part'), 'measure');

		let divisions = 1;
		let bpm = 120;
		let numStrings = 6;
		let capoFret = 0;
		let tuningMidi: number[] = [...STANDARD_GUITAR_TUNING_MIDI];

		let measureStartMs = 0;
		const notes: UnifiedNote[] = [];
		// Track active ties by key `${string}:${fret}:${midi}` to merge tied note durations
		const activeTies = new Map<string, UnifiedNote>();

		for (const measureNode of measures) {
			const measureChildren = getChildren(measureNode, 'measure');
			let cursorDivisions = 0;
			let maxCursorDivisionsInMeasure = 0;
			// Track ms offset within the measure to handle mid-measure tempo changes cleanly
			let cursorMs = measureStartMs;
			let lastNonChordMs = measureStartMs;

			const divisionsToMs = (divs: number): number => {
				if (divisions <= 0 || bpm <= 0) return 0;
				return (divs / divisions) * (60000 / bpm);
			};

			for (const child of measureChildren) {
				const tag = getTagName(child);
				if (!tag) continue;

				if (tag === 'attributes') {
					const attrChildren = getChildren(child, 'attributes');
					const divText = getChildText(attrChildren, 'divisions');
					if (divText) {
						const parsedDiv = Number.parseInt(divText, 10);
						if (parsedDiv > 0) divisions = parsedDiv;
					}

					const staffDetails = findChild(attrChildren, 'staff-details');
					if (staffDetails) {
						const sdChildren = getChildren(staffDetails, 'staff-details');
						const staffLinesText = getChildText(sdChildren, 'staff-lines');
						if (staffLinesText) {
							const parsedLines = Number.parseInt(staffLinesText, 10);
							if (parsedLines >= 4 && parsedLines <= 8) {
								numStrings = parsedLines;
							}
						}
						const capoText = getChildText(sdChildren, 'capo');
						if (capoText) {
							const parsedCapo = Number.parseInt(capoText, 10);
							if (parsedCapo > 0 && parsedCapo <= 12) capoFret = parsedCapo;
						}
						const staffTunings = findChildren(sdChildren, 'staff-tuning');
						if (staffTunings.length > 0) {
							const parsedTuning = new Array<number>(staffTunings.length);
							for (const st of staffTunings) {
								const lineAttr = Number.parseInt(getAttr(st, 'line') ?? '1', 10);
								const stChildren = getChildren(st, 'staff-tuning');
								const step = getChildText(stChildren, 'tuning-step') ?? 'E';
								const octave = Number.parseInt(getChildText(stChildren, 'tuning-octave') ?? '2', 10);
								const alter = Number.parseInt(getChildText(stChildren, 'tuning-alter') ?? '0', 10);
								const idx = Math.max(0, Math.min(staffTunings.length - 1, lineAttr - 1));
								parsedTuning[idx] = pitchToMidi(step, octave, alter);
							}
							numStrings = parsedTuning.length;
							tuningMidi = parsedTuning;
						}
					}
				} else if (tag === 'direction') {
					const dirChildren = getChildren(child, 'direction');
					const soundNode = findChild(dirChildren, 'sound');
					const tempoAttr = getAttr(soundNode, 'tempo');
					if (tempoAttr) {
						const parsedTempo = Number.parseFloat(tempoAttr);
						if (parsedTempo > 0) {
							bpm = parsedTempo;
							if (!foundInitialBpm) {
								songInitialBpm = Math.round(parsedTempo);
								foundInitialBpm = true;
							}
						}
					} else {
						const dirType = findChild(dirChildren, 'direction-type');
						if (dirType) {
							const metronome = findChild(getChildren(dirType, 'direction-type'), 'metronome');
							if (metronome) {
								const perMinute = getChildText(getChildren(metronome, 'metronome'), 'per-minute');
								if (perMinute) {
									const parsedTempo = Number.parseFloat(perMinute);
									if (parsedTempo > 0) {
										bpm = parsedTempo;
										if (!foundInitialBpm) {
											songInitialBpm = Math.round(parsedTempo);
											foundInitialBpm = true;
										}
									}
								}
							}
						}
					}
				} else if (tag === 'sound') {
					const tempoAttr = getAttr(child, 'tempo');
					if (tempoAttr) {
						const parsedTempo = Number.parseFloat(tempoAttr);
						if (parsedTempo > 0) {
							bpm = parsedTempo;
							if (!foundInitialBpm) {
								songInitialBpm = Math.round(parsedTempo);
								foundInitialBpm = true;
							}
						}
					}
				} else if (tag === 'backup') {
					const durText = getChildText(getChildren(child, 'backup'), 'duration');
					const dur = durText ? Number.parseInt(durText, 10) : 0;
					cursorDivisions = Math.max(0, cursorDivisions - dur);
					cursorMs = Math.max(measureStartMs, cursorMs - divisionsToMs(dur));
					lastNonChordMs = cursorMs;
				} else if (tag === 'forward') {
					const durText = getChildText(getChildren(child, 'forward'), 'duration');
					const dur = durText ? Number.parseInt(durText, 10) : 0;
					cursorDivisions += dur;
					cursorMs += divisionsToMs(dur);
					lastNonChordMs = cursorMs;
					if (cursorDivisions > maxCursorDivisionsInMeasure) {
						maxCursorDivisionsInMeasure = cursorDivisions;
					}
				} else if (tag === 'note') {
					const noteChildren = getChildren(child, 'note');
					const isGrace = Boolean(findChild(noteChildren, 'grace'));
					if (isGrace) continue;

					const isChord = Boolean(findChild(noteChildren, 'chord'));
					const isRest = Boolean(findChild(noteChildren, 'rest'));
					const durText = getChildText(noteChildren, 'duration');
					const durDivs = durText ? Number.parseInt(durText, 10) : 0;
					const durMs = divisionsToMs(durDivs);

					const onsetMs = isChord ? lastNonChordMs : cursorMs;

					if (!isChord) {
						lastNonChordMs = cursorMs;
						cursorDivisions += durDivs;
						cursorMs += durMs;
						if (cursorDivisions > maxCursorDivisionsInMeasure) {
							maxCursorDivisionsInMeasure = cursorDivisions;
						}
					}

					if (isRest) continue;

					const pitchNode = findChild(noteChildren, 'pitch');
					if (!pitchNode) continue;

					const pitchChildren = getChildren(pitchNode, 'pitch');
					const step = getChildText(pitchChildren, 'step') ?? 'C';
					const octave = Number.parseInt(getChildText(pitchChildren, 'octave') ?? '4', 10);
					const alter = Number.parseInt(getChildText(pitchChildren, 'alter') ?? '0', 10);
					const midi = pitchToMidi(step, octave, alter);

					const notationsNode = findChild(noteChildren, 'notations');
					const notationsChildren = notationsNode ? getChildren(notationsNode, 'notations') : [];
					const technicalNode = findChild(notationsChildren, 'technical');
					const techChildren = technicalNode ? getChildren(technicalNode, 'technical') : [];

					const stringText = getChildText(techChildren, 'string');
					const fretText = getChildText(techChildren, 'fret');
					const fingerText = getChildText(techChildren, 'fingering');

					let stringNum: number;
					let fretNum: number;
					if (stringText && fretText !== undefined) {
						stringNum = Number.parseInt(stringText, 10);
						fretNum = Number.parseInt(fretText, 10);
					} else {
						const inferred = inferStringAndFret(midi, tuningMidi);
						stringNum = inferred.string;
						fretNum = inferred.fret;
					}

					// Convert 1-indexed MusicXML string (1 = high E, numStrings = low E)
					// to 0-indexed lane (0 = low E, numStrings-1 = high E)
					const lane = Math.max(0, Math.min(numStrings - 1, numStrings - stringNum));

					const { technique, bendCents } = extractTechnique(notationsChildren);

					// Handle ties: merge tied stop notes into the originating note's duration
					const tieNodes = findChildren(noteChildren, 'tie');
					const isTieStart = tieNodes.some((t) => getAttr(t, 'type') === 'start');
					const isTieStop = tieNodes.some((t) => getAttr(t, 'type') === 'stop');
					const tieKey = `${stringNum}:${fretNum}:${midi}`;

					const existingTie = activeTies.get(tieKey);
					if (isTieStop && existingTie) {
						existingTie.durationMs = Math.round(existingTie.durationMs + durMs);
						existingTie.type = existingTie.durationMs >= 250 ? 'hold' : 'tap';
						if (!isTieStart) {
							activeTies.delete(tieKey);
						}
						continue;
					}

					const meta: GuitarNoteMeta = {
						string: stringNum,
						fret: fretNum,
						midi,
						...(fingerText ? { finger: Number.parseInt(fingerText, 10) } : {}),
						...(technique !== 'normal' ? { technique } : {}),
						...(isChord ? { isChordMember: true } : {}),
						...(bendCents !== undefined ? { bendCents } : {})
					};

					const roundedDurMs = Math.round(durMs);
					const unifiedNote: UnifiedNote = {
						timeMs: Math.round(onsetMs),
						durationMs: roundedDurMs,
						lane,
						type: roundedDurMs >= 350 ? 'hold' : 'tap',
						meta
					};

					notes.push(unifiedNote);
					if (isTieStart) {
						activeTies.set(tieKey, unifiedNote);
					}
				}
			}

			// Advance measure start by the actual duration of the measure
			const measureDurMs = divisionsToMs(maxCursorDivisionsInMeasure);
			measureStartMs += measureDurMs;
		}

		if (notes.length > 0) {
			notes.sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane);
			const cleanName = partName.length > 52 ? `${partName.slice(0, 49)}…` : partName;
			const displayName =
				capoFret > 0 && !/capo\s*\d+/i.test(cleanName)
					? `${cleanName} (Capo ${capoFret})`
					: cleanName;
			charts.push({
				mode: 'guitar',
				difficultyName: displayName,
				lanes: numStrings,
				noteScrollSpeed: 1.0,
				tuningMidi,
				notes
			});
		}
	}

	if (charts.length === 0) {
		throw new Error('No playable pitched parts found in MusicXML score.');
	}

	return {
		metadata: {
			title,
			artist,
			bpm: songInitialBpm
		},
		charts
	};
}

/**
 * Extracts and parses a compressed `.mxl` MusicXML archive.
 */
export async function parseMxlArchive(data: ArrayBuffer | Uint8Array): Promise<ParsedMusicXmlResult> {
	const zip = await JSZip.loadAsync(data);
	let rootXmlPath: string | undefined;

	const containerEntry = zip.file('META-INF/container.xml');
	if (containerEntry) {
		const containerXml = await containerEntry.async('text');
		const match = containerXml.match(/full-path="([^"]+)"/);
		if (match?.[1]) {
			rootXmlPath = match[1];
		}
	}

	if (!rootXmlPath) {
		rootXmlPath = Object.keys(zip.files).find(
			(name) =>
				!name.startsWith('META-INF/') &&
				(name.toLowerCase().endsWith('.xml') || name.toLowerCase().endsWith('.musicxml'))
		);
	}

	if (!rootXmlPath) {
		throw new Error('No MusicXML score file found inside .mxl archive.');
	}

	const xmlEntry = zip.file(rootXmlPath);
	if (!xmlEntry) {
		throw new Error(`Referenced MusicXML file "${rootXmlPath}" not found in .mxl archive.`);
	}

	const xmlText = await xmlEntry.async('text');
	return parseMusicXml(xmlText);
}
