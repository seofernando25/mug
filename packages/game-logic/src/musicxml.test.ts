import { describe, expect, it } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import JSZip from 'jszip';
import { parseMusicXml, parseMxlArchive } from './musicxml';

const SAMPLE_MUSICXML = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <work><work-title>Test Riff</work-title></work>
  <identification>
    <creator type="composer">Test Band</creator>
  </identification>
  <part-list>
    <score-part id="P1">
      <part-name>Lead Guitar</part-name>
    </score-part>
  </part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>4</divisions>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <staff-details>
          <staff-lines>6</staff-lines>
          <staff-tuning line="1"><tuning-step>E</tuning-step><tuning-octave>2</tuning-octave></staff-tuning>
          <staff-tuning line="2"><tuning-step>A</tuning-step><tuning-octave>2</tuning-octave></staff-tuning>
          <staff-tuning line="3"><tuning-step>D</tuning-step><tuning-octave>3</tuning-octave></staff-tuning>
          <staff-tuning line="4"><tuning-step>G</tuning-step><tuning-octave>3</tuning-octave></staff-tuning>
          <staff-tuning line="5"><tuning-step>B</tuning-step><tuning-octave>3</tuning-octave></staff-tuning>
          <staff-tuning line="6"><tuning-step>E</tuning-step><tuning-octave>4</tuning-octave></staff-tuning>
        </staff-details>
      </attributes>
      <direction><sound tempo="120"/></direction>
      <!-- Quarter note E2 open string 6 at t=0ms, dur=500ms -->
      <note>
        <pitch><step>E</step><octave>2</octave></pitch>
        <duration>4</duration>
        <tie type="start"/>
        <notations>
          <technical><string>6</string><fret>0</fret></technical>
        </notations>
      </note>
      <!-- Chord member B2 on string 5 fret 2 at t=0ms -->
      <note>
        <chord/>
        <pitch><step>B</step><octave>2</octave></pitch>
        <duration>4</duration>
        <notations>
          <technical><string>5</string><fret>2</fret><hammer-on type="start"/></technical>
        </notations>
      </note>
      <!-- Tied quarter note E2 at t=500ms -> merges into t=0ms note with dur=1000ms -->
      <note>
        <pitch><step>E</step><octave>2</octave></pitch>
        <duration>4</duration>
        <tie type="stop"/>
        <notations>
          <technical><string>6</string><fret>0</fret></technical>
        </notations>
      </note>
      <!-- Rest for 1 beat (500ms) -->
      <note>
        <rest/>
        <duration>4</duration>
      </note>
      <!-- Eighth note at t=1500ms (250ms) -->
      <note>
        <pitch><step>A</step><octave>2</octave></pitch>
        <duration>2</duration>
        <notations>
          <technical><string>5</string><fret>0</fret></technical>
        </notations>
      </note>
    </measure>
  </part>
</score-partwise>`;

describe('MusicXML 4.0 Parser', () => {
	it('parses divisions, tempo, chords, ties, tunings, and techniques accurately', () => {
		const res = parseMusicXml(SAMPLE_MUSICXML);
		expect(res.metadata.title).toBe('Test Riff');
		expect(res.metadata.artist).toBe('Test Band');
		expect(res.metadata.bpm).toBe(120);
		expect(res.charts.length).toBe(1);

		const chart = res.charts[0];
		expect(chart.mode).toBe('guitar');
		expect(chart.difficultyName).toBe('Lead Guitar');
		expect(chart.lanes).toBe(6);
		expect(chart.tuningMidi).toEqual([40, 45, 50, 55, 59, 64]);

		// 3 notes total (E2 tied = 1000ms hold, B2 chord = 500ms hold, A2 = 250ms tap)
		expect(chart.notes.length).toBe(3);

		const e2 = chart.notes[0];
		expect(e2.timeMs).toBe(0);
		expect(e2.durationMs).toBe(1000);
		expect(e2.type).toBe('hold');
		expect(e2.lane).toBe(0); // string 6 -> lane 0 (low E)
		expect(e2.meta?.fret).toBe(0);
		expect(e2.meta?.midi).toBe(40);

		const b2 = chart.notes[1];
		expect(b2.timeMs).toBe(0);
		expect(b2.lane).toBe(1); // string 5 -> lane 1
		expect(b2.meta?.fret).toBe(2);
		expect(b2.meta?.isChordMember).toBe(true);
		expect(b2.meta?.technique).toBe('hammer_on');

		const a2 = chart.notes[2];
		expect(a2.timeMs).toBe(1500);
		expect(a2.durationMs).toBe(250);
		expect(a2.type).toBe('tap');
		expect(a2.lane).toBe(1);
	});

	it('parses compressed .mxl archives', async () => {
		const zip = new JSZip();
		zip.file(
			'META-INF/container.xml',
			`<?xml version="1.0"?><container><rootfiles><rootfile full-path="score.musicxml"/></rootfiles></container>`
		);
		zip.file('score.musicxml', SAMPLE_MUSICXML);
		const mxlBytes = await zip.generateAsync({ type: 'uint8array' });

		const res = await parseMxlArchive(mxlBytes);
		expect(res.metadata.title).toBe('Test Riff');
		expect(res.charts[0].notes.length).toBe(3);
	});

	it('parses real Everlong MusicXML fixture if present', () => {
		const fixturePath = '/tmp/strings/src/lib/assets/everlong.xml';
		if (!existsSync(fixturePath)) return;
		const xml = readFileSync(fixturePath, 'utf-8');
		const res = parseMusicXml(xml);
		expect(res.metadata.title).toBe('Everlong');
		expect(res.metadata.artist).toBe('Foo Fighters');
		expect(res.metadata.bpm).toBe(159);
		expect(res.charts.length).toBeGreaterThanOrEqual(2);
		expect(res.charts[0].notes.length).toBeGreaterThan(100);
	});
});
