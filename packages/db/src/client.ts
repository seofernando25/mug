import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/bun-sqlite';
import * as schema from './schema';

const _tempSqlite = new Database(':memory:');
const _tempDb = drizzle(_tempSqlite, { schema });
export type DatabaseInstance = typeof _tempDb;

let _db: DatabaseInstance | null = null;
let _sqlite: Database | null = null;

export function resolveDbPath(): string {
	const raw = process.env.DATABASE_URL;
	if (!raw || raw.startsWith('postgres://') || raw.startsWith('postgresql://')) {
		return resolve(import.meta.dir, '../../../data/mug.db');
	}
	return raw.startsWith('file:') ? raw.slice(5) : raw;
}

function getDbInstance(): DatabaseInstance {
	if (!_db) {
		const dbPath = resolveDbPath();
		if (dbPath !== ':memory:') {
			mkdirSync(dirname(dbPath), { recursive: true });
		}
		_sqlite = new Database(dbPath, { create: true });
		_sqlite.exec('PRAGMA journal_mode = WAL;');
		_sqlite.exec('PRAGMA foreign_keys = ON;');
		_db = drizzle(_sqlite, { schema });
	}
	return _db;
}

export const db = new Proxy({} as DatabaseInstance, {
	get(_target, prop) {
		const instance = getDbInstance();
		const value = instance[prop as keyof typeof instance];
		if (typeof value === 'function') {
			return value.bind(instance);
		}
		return value;
	}
});

export function getDb(): DatabaseInstance {
	return getDbInstance();
}
