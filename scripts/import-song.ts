#!/usr/bin/env bun
/**
 * Reusable one-command Songsterr / MusicXML / .osz / .mug importer for MUG.
 * Usage:
 *   bun run scripts/import-song.ts "/path/to/Artist - Song.zip" [more.zip ...]
 *
 * Automatically extracts MusicXML charts (with capo & lyrics), synthesizes a
 * warm stereo 192kbps MP3 backing track from the bundled .mid via midiSynth + ffmpeg
 * when no audio file is present, and installs directly into the MUG database.
 */
import { execSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import JSZip from 'jszip';
import { db, installSong, user } from '../packages/db/src/index';
import { synthesizeMidiToWav } from '../packages/game-logic/src/midiSynth';

const inputs = process.argv.slice(2);
if (inputs.length === 0) {
	console.error('Usage: bun run scripts/import-song.ts <path-to-song.zip> [...]');
	process.exit(1);
}

const users = await db.select({ id: user.id }).from(user).limit(1);
if (users.length === 0) {
	console.error('No user found in database. Log in or create a guest account first.');
	process.exit(1);
}
const uploaderId = users[0].id;

for (const filePath of inputs) {
	console.log(`\n→ Importing: ${filePath}`);
	const rawBytes = readFileSync(filePath);
	const name = basename(filePath);

	let fileToInstall: File;

	if (name.toLowerCase().endsWith('.zip')) {
		const zip = await JSZip.loadAsync(rawBytes);
		const hasAudio = Object.keys(zip.files).some((k) => /\.(mp3|wav|ogg)$/i.test(k));
		const midiEntry = Object.entries(zip.files).find(
			([k, f]) => !f.dir && !k.startsWith('__MACOSX') && k.toLowerCase().endsWith('.mid')
		);

		if (!hasAudio && midiEntry) {
			console.log('  Synthesizing stereo backing track from MIDI...');
			const midiBytes = await midiEntry[1].async('uint8array');
			const wav = synthesizeMidiToWav(midiBytes, 44100);
			const tmp = mkdtempSync(join(tmpdir(), 'mug-import-'));
			try {
				const wavPath = join(tmp, 'backing.wav');
				const mp3Path = join(tmp, 'backing.mp3');
				writeFileSync(wavPath, wav);
				execSync(`ffmpeg -y -i "${wavPath}" -b:a 192k "${mp3Path}"`, { stdio: 'pipe' });
				const mp3 = readFileSync(mp3Path);
				zip.file('backing-track.mp3', mp3);
				console.log(`  Encoded backing-track.mp3 (${(mp3.length / 1024 / 1024).toFixed(2)} MB)`);
			} catch {
				zip.file('backing-track.wav', wav);
			} finally {
				rmSync(tmp, { recursive: true, force: true });
			}
			const repackaged = await zip.generateAsync({ type: 'uint8array' });
			fileToInstall = new File([repackaged], name, { type: 'application/zip' });
		} else {
			fileToInstall = new File([rawBytes], name, { type: 'application/zip' });
		}
	} else {
		fileToInstall = new File([rawBytes], name);
	}

	const res = await installSong(fileToInstall, uploaderId);
	console.log(`  ✓ ${res.message} (songId: ${res.songId})`);
}

process.exit(0);
