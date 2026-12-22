import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { LocalStorageDriver } from './storage';

describe('LocalStorageDriver', () => {
	let tempDir: string;
	let driver: LocalStorageDriver;

	beforeAll(() => {
		tempDir = mkdtempSync(join(tmpdir(), 'mug-storage-test-'));
		driver = new LocalStorageDriver(tempDir);
	});

	afterAll(() => {
		rmSync(tempDir, { recursive: true, force: true });
	});

	it('writes, reads, formats URLs, and deletes files', async () => {
		const payload = new Uint8Array([1, 2, 3, 4, 5]);
		await driver.write('songs/123/audio/test song.mp3', payload);

		const readBack = await driver.read('songs/123/audio/test song.mp3');
		expect(readBack).toEqual(payload);
		expect(driver.getUrl('songs/123/audio/test song.mp3')).toBe(
			'/api/assets/songs/123/audio/test%20song.mp3'
		);

		await driver.delete('songs/123/audio/test song.mp3');
		expect(await driver.read('songs/123/audio/test song.mp3')).toBeNull();
	});

	it('rejects path traversal keys', async () => {
		expect(() => driver.getUrl('../../etc/passwd')).toThrow();
		await expect(driver.read('../../etc/passwd')).rejects.toThrow();
	});
});

describe('SQLite installSong integration', () => {
	let tempDir: string;

	beforeAll(() => {
		tempDir = mkdtempSync(join(tmpdir(), 'mug-db-test-'));
		process.env.DATABASE_URL = join(tempDir, 'test.db');
		process.env.UPLOAD_DIR = join(tempDir, 'uploads');
	});

	afterAll(() => {
		rmSync(tempDir, { recursive: true, force: true });
	});

	it('creates schema and installs a real .osz archive into SQLite + local storage', async () => {
		const { getDb, installSong, storage, user, song, chart, chartHitObject } = await import(
			'./index'
		);
		const db = getDb();

		// Create minimal tables in test SQLite DB
		const { Database } = await import('bun:sqlite');
		const rawDb = (db as unknown as { session: { client: InstanceType<typeof Database> } }).session
			.client;
		rawDb.exec(`
			CREATE TABLE IF NOT EXISTS user (
				id TEXT PRIMARY KEY,
				name TEXT NOT NULL,
				email TEXT NOT NULL UNIQUE,
				email_verified INTEGER NOT NULL DEFAULT 0,
				image TEXT,
				created_at INTEGER NOT NULL,
				updated_at INTEGER NOT NULL,
				username TEXT UNIQUE,
				display_username TEXT,
				is_anonymous INTEGER
			);
			CREATE TABLE IF NOT EXISTS song (
				id TEXT PRIMARY KEY,
				title TEXT NOT NULL,
				artist TEXT NOT NULL,
				bpm REAL NOT NULL,
				preview_start_time INTEGER NOT NULL DEFAULT 0,
				audio_filename TEXT NOT NULL,
				audio_s3_key TEXT NOT NULL,
				image_s3_key TEXT,
				uploader_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
				upload_date INTEGER NOT NULL
			);
			CREATE TABLE IF NOT EXISTS chart (
				id TEXT PRIMARY KEY,
				song_id TEXT NOT NULL REFERENCES song(id) ON DELETE CASCADE,
				mode TEXT NOT NULL DEFAULT 'vsrg',
				difficulty_name TEXT NOT NULL,
				lanes INTEGER NOT NULL,
				note_scroll_speed REAL NOT NULL DEFAULT 1.0,
				tuning TEXT,
				lyrics TEXT
			);
			CREATE TABLE IF NOT EXISTS chart_hit_object (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				chart_id TEXT NOT NULL REFERENCES chart(id) ON DELETE CASCADE,
				time INTEGER NOT NULL,
				lane INTEGER NOT NULL,
				note_type TEXT NOT NULL,
				duration INTEGER,
				meta TEXT
			);
		`);

		const now = new Date();
		await db.insert(user).values({
			id: 'test-user-1',
			name: 'Tester',
			email: 'tester@example.com',
			emailVerified: false,
			createdAt: now,
			updatedAt: now
		});

		const oszPath = resolve(import.meta.dir, '../../game-logic/test-song.osz');
		const oszBytes = readFileSync(oszPath);
		const file = new File([oszBytes], 'test-song.osz', { type: 'application/octet-stream' });

		const res = await installSong(file, 'test-user-1');
		expect(res.success).toBe(true);
		expect(res.songId).toBeTruthy();

		const songs = await db.select().from(song);
		expect(songs.length).toBe(1);
		expect(await storage.read(songs[0].audioS3Key)).not.toBeNull();

		const charts = await db.select().from(chart);
		expect(charts.length).toBeGreaterThan(0);

		const hitObjects = await db.select().from(chartHitObject);
		expect(hitObjects.length).toBeGreaterThan(0);
	});
});
