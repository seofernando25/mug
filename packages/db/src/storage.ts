import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, normalize, resolve } from 'node:path';
import { S3Client } from 'bun';

export interface StorageDriver {
	write(key: string, data: Uint8Array | ArrayBuffer | Blob, contentType?: string): Promise<void>;
	read(key: string): Promise<Uint8Array | null>;
	delete(key: string): Promise<void>;
	getUrl(key: string): string;
}

function sanitizeKey(key: string): string {
	if (!key || key.includes('..') || key.includes('\\')) {
		throw new Error(`Invalid storage key: ${key}`);
	}
	const cleaned = normalize(key).replace(/^\/+/, '');
	if (!cleaned || cleaned.includes('..')) {
		throw new Error(`Invalid storage key: ${key}`);
	}
	return cleaned;
}

export class LocalStorageDriver implements StorageDriver {
	private baseDir: string;

	constructor(baseDir?: string) {
		this.baseDir = baseDir ?? process.env.UPLOAD_DIR ?? resolve(import.meta.dir, '../../../data/uploads');
	}

	private resolvePath(key: string): string {
		const safeKey = sanitizeKey(key);
		const fullPath = resolve(this.baseDir, safeKey);
		if (!fullPath.startsWith(resolve(this.baseDir))) {
			throw new Error(`Path traversal rejected for key: ${key}`);
		}
		return fullPath;
	}

	async write(key: string, data: Uint8Array | ArrayBuffer | Blob): Promise<void> {
		const fullPath = this.resolvePath(key);
		await mkdir(dirname(fullPath), { recursive: true });
		const bytes =
			data instanceof Blob
				? new Uint8Array(await data.arrayBuffer())
				: data instanceof ArrayBuffer
					? new Uint8Array(data)
					: data;
		await writeFile(fullPath, bytes);
	}

	async read(key: string): Promise<Uint8Array | null> {
		try {
			const fullPath = this.resolvePath(key);
			const buf = await readFile(fullPath);
			return new Uint8Array(buf);
		} catch (err) {
			if (err instanceof Error && err.message.startsWith('Invalid storage key')) {
				throw err;
			}
			return null;
		}
	}

	async delete(key: string): Promise<void> {
		try {
			const fullPath = this.resolvePath(key);
			await rm(fullPath, { force: true });
		} catch {
			// Ignore missing files on delete
		}
	}

	getUrl(key: string): string {
		const safeKey = sanitizeKey(key);
		const encoded = safeKey
			.split('/')
			.map((segment) => encodeURIComponent(segment))
			.join('/');
		return `/api/assets/${encoded}`;
	}
}

class S3StorageDriver implements StorageDriver {
	private client: S3Client;

	constructor() {
		const { S3_ENDPOINT, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_REGION, S3_BUCKET } =
			process.env;
		this.client = new S3Client({
			endpoint: S3_ENDPOINT,
			accessKeyId: S3_ACCESS_KEY_ID,
			secretAccessKey: S3_SECRET_ACCESS_KEY,
			region: S3_REGION,
			bucket: S3_BUCKET
		});
	}

	async write(
		key: string,
		data: Uint8Array | ArrayBuffer | Blob,
		contentType?: string
	): Promise<void> {
		await this.client.write(key, data, { type: contentType ?? 'application/octet-stream' });
	}

	async read(key: string): Promise<Uint8Array | null> {
		try {
			const buf = await this.client.file(key).arrayBuffer();
			return new Uint8Array(buf);
		} catch {
			return null;
		}
	}

	async delete(key: string): Promise<void> {
		await this.client.delete(key);
	}

	getUrl(key: string): string {
		return this.client.file(key).presign({
			expiresIn: 60 * 60 * 24,
			acl: 'public-read'
		});
	}
}

let _storage: StorageDriver | null = null;

export function getStorage(): StorageDriver {
	if (!_storage) {
		_storage =
			process.env.STORAGE_DRIVER === 's3' && process.env.S3_BUCKET
				? new S3StorageDriver()
				: new LocalStorageDriver();
	}
	return _storage;
}

export const storage: StorageDriver = new Proxy({} as StorageDriver, {
	get(_target, prop) {
		const instance = getStorage();
		const value = instance[prop as keyof StorageDriver];
		if (typeof value === 'function') {
			return value.bind(instance);
		}
		return value;
	}
});
