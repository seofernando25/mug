import { installSong } from '@mug/db';
import { ORPCError } from '@orpc/server';
import { type } from 'arktype';
import { routerBaseContext } from './context';
import { requireAuth } from './middleware/auth';

const InstallSongInput = type({
	file: 'File'
});

export const installSongProcedure = routerBaseContext
	.use(requireAuth)
	.input(InstallSongInput)
	.handler(async ({ input, context }) => {
		const uploaderId = context.auth.user.id;
		const uploadedFile = input.file;

		try {
			return await installSong(uploadedFile, uploaderId);
		} catch (err) {
			console.error('Song installation failed:', err);
			const message = err instanceof Error ? err.message : 'Unknown error occurred';

			if (message.includes('Failed to process file')) {
				throw new ORPCError('BAD_REQUEST', { message });
			}
			throw new ORPCError('INTERNAL_SERVER_ERROR', { message });
		}
	});
