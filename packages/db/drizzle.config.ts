import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { defineConfig } from 'drizzle-kit';

const rawUrl = process.env.DATABASE_URL;
const dbPath =
	!rawUrl || rawUrl.startsWith('postgres://') || rawUrl.startsWith('postgresql://')
		? resolve(__dirname, '../../data/mug.db')
		: rawUrl.startsWith('file:')
			? rawUrl.slice(5)
			: rawUrl;

mkdirSync(dirname(dbPath), { recursive: true });

export default defineConfig({
	schema: './src/schema/index.ts',
	dbCredentials: { url: dbPath },
	verbose: true,
	strict: true,
	dialect: 'sqlite'
});
