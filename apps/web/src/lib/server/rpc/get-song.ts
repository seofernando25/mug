import { ORPCError } from '@orpc/client';
import { db, song, storage } from '@mug/db';
import { type } from 'arktype';
import { eq } from 'drizzle-orm';
import { routerBaseContext } from './context';

export const GetSongInput = type({
	id: 'string'
});

export const getSongProcedure = routerBaseContext.input(GetSongInput).handler(async ({ input }) => {
	try {
		const songResult = await db.query.song.findFirst({
			where: eq(song.id, input.id),
			with: {
				charts: {
					with: {
						hitObjects: true
					}
				}
			}
		});

		if (!songResult) {
			throw new ORPCError('NOT_FOUND');
		}

		const audioUrl = storage.getUrl(songResult.audioS3Key);
		const imageUrl = songResult.imageS3Key ? storage.getUrl(songResult.imageS3Key) : undefined;

		return {
			...songResult,
			audioUrl,
			imageUrl
		};
	} catch (e: unknown) {
		console.error(`Error getting song ${input.id}:`, e);
		throw new Error(
			e instanceof Error ? e.message : 'An error occurred while fetching song details.'
		);
	}
});
