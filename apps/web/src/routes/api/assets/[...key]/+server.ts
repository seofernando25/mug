import { storage } from '@mug/db';
import type { RequestHandler } from './$types';

const MIME_TYPES: Record<string, string> = {
	'.mp3': 'audio/mpeg',
	'.wav': 'audio/wav',
	'.ogg': 'audio/ogg',
	'.flac': 'audio/flac',
	'.m4a': 'audio/mp4',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.png': 'image/png',
	'.gif': 'image/gif',
	'.webp': 'image/webp'
};

function getContentType(key: string): string {
	const dot = key.lastIndexOf('.');
	if (dot === -1) return 'application/octet-stream';
	const ext = key.slice(dot).toLowerCase();
	return MIME_TYPES[ext] ?? 'application/octet-stream';
}

export const GET: RequestHandler = async ({ params }) => {
	const rawKey = params.key;
	if (!rawKey || rawKey.includes('..')) {
		return new Response('Invalid asset key', { status: 400 });
	}

	const key = rawKey
		.split('/')
		.map((segment) => decodeURIComponent(segment))
		.join('/');

	const bytes = await storage.read(key);
	if (!bytes) {
		return new Response('Asset not found', { status: 404 });
	}

	return new Response(Buffer.from(bytes), {
		status: 200,
		headers: {
			'Content-Type': getContentType(key),
			'Cache-Control': 'public, max-age=31536000, immutable'
		}
	});
};
