import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { $ } from 'bun';

const dataDir = resolve(import.meta.dir, '../data');
const dbFile = resolve(dataDir, 'mug.db');

mkdirSync(resolve(dataDir, 'uploads'), { recursive: true });

if (!existsSync(dbFile)) {
	console.log('📦 Initializing local SQLite database...');
	await $`bun run --cwd packages/db push`;
}

await $`bun run --env-file=.env --filter '*' dev`;
