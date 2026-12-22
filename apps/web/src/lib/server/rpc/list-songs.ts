import { db, storage } from '@mug/db';
import { type } from 'arktype';
import { routerBaseContext } from './context';

export const ListSongsInput = type({});

export const listSongsProcedure = routerBaseContext
	.input(ListSongsInput)
	.handler(async ({ input: _input }) => {
		try {
			const songsWithCharts = await db.query.song.findMany({
				with: {
					charts: {
						columns: {
							difficultyName: true
						}
					}
				}
			});

			const items = songsWithCharts.map((s) => {
				const difficultyNames = s.charts.map((c) => c.difficultyName);
				const uniqueDifficulties = [...new Set(difficultyNames)].sort();

				return {
					...s,
					difficulties: uniqueDifficulties,
					imageUrl: s.imageS3Key ? storage.getUrl(s.imageS3Key) : null,
					audioUrl: s.audioS3Key ? storage.getUrl(s.audioS3Key) : null
				};
			});

			return { items };
		} catch (e: unknown) {
			console.error('Error listing songs:', e);
			throw new Error(e instanceof Error ? e.message : 'An error occurred while listing songs.');
		}
	});
