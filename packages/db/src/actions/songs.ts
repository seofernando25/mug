import { processFileAndExtractData } from '@mug/game-logic';
import { randomUUIDv7 } from 'bun';
import { chart, chartHitObject, db, song, storage } from '../index';

const HIT_OBJECT_BATCH_SIZE = 500;

export async function installSong(
	file: File,
	uploaderId: string
): Promise<{
	success: true;
	message: string;
	title: string;
	songId: string;
}> {
	let processedData: Awaited<ReturnType<typeof processFileAndExtractData>> | null = null;
	try {
		processedData = await processFileAndExtractData(file);
	} catch (err) {
		const errorMessage = err instanceof Error ? err.message : String(err);
		throw new Error(`Failed to process file: ${errorMessage}`);
	}

	if (!processedData) {
		throw new Error('Failed to process file');
	}

	const songUUID = randomUUIDv7();

	const audioFilename = processedData.metadata.audioFilename;
	const audioContent = processedData.audioContent;
	const audioKey = `songs/${songUUID}/audio/${audioFilename}`;
	let audioContentType = 'application/octet-stream';
	if (audioFilename.toLowerCase().endsWith('.mp3')) audioContentType = 'audio/mpeg';
	else if (audioFilename.toLowerCase().endsWith('.wav')) audioContentType = 'audio/wav';
	else if (audioFilename.toLowerCase().endsWith('.ogg')) audioContentType = 'audio/ogg';

	let imageKey: string | null = null;
	if (processedData.imageContent && processedData.metadata.imageFilename) {
		const imageFilename = processedData.metadata.imageFilename;
		imageKey = `songs/${songUUID}/image/${imageFilename}`;
		let imageContentType = 'application/octet-stream';
		if (
			imageFilename.toLowerCase().endsWith('.jpg') ||
			imageFilename.toLowerCase().endsWith('.jpeg')
		)
			imageContentType = 'image/jpeg';
		else if (imageFilename.toLowerCase().endsWith('.png')) imageContentType = 'image/png';
		else if (imageFilename.toLowerCase().endsWith('.gif')) imageContentType = 'image/gif';

		try {
			await storage.write(imageKey, processedData.imageContent, imageContentType);
		} catch (err: unknown) {
			console.warn(
				`Warning: Failed to store image ${imageKey}:`,
				err instanceof Error ? err.message : String(err)
			);
			imageKey = null;
		}
	}

	try {
		await storage.write(audioKey, audioContent, audioContentType);
	} catch (err: unknown) {
		const errorMessage = err instanceof Error ? err.message : String(err);
		throw new Error(`Failed to store audio file: ${errorMessage}`);
	}

	const validatedSongData = {
		id: songUUID,
		title: processedData.metadata.title,
		artist: processedData.metadata.artist,
		bpm: processedData.metadata.bpm,
		audioFilename: audioFilename,
		audioS3Key: audioKey,
		imageS3Key: imageKey,
		uploaderId: uploaderId,
		previewStartTime: processedData.metadata.previewStartTime ?? 0
	};

	try {
		await db.transaction(async (tx) => {
			const newSong = await tx.insert(song).values(validatedSongData).returning({ id: song.id });
			const newSongId = newSong[0].id;

			for (let i = 0; i < processedData.charts.length; i++) {
				const chartData = processedData.charts[i];
				const hitObjectsForChart = processedData.hitObjects[i];

				const validatedChartData = {
					songId: newSongId,
					mode: chartData.mode ?? ('vsrg' as const),
					difficultyName: chartData.difficultyName || 'Unknown Difficulty',
					lanes: chartData.lanes || 4,
					noteScrollSpeed: chartData.noteScrollSpeed ?? 1.0,
					tuning: chartData.tuningMidi ?? null,
					lyrics: chartData.lyrics
						? typeof chartData.lyrics === 'string'
							? JSON.parse(chartData.lyrics)
							: chartData.lyrics
						: null
				};

				const newChart = await tx
					.insert(chart)
					.values(validatedChartData)
					.returning({ id: chart.id });
				const newChartId = newChart[0].id;

				if (hitObjectsForChart && Array.isArray(hitObjectsForChart) && hitObjectsForChart.length > 0) {
					const hitObjectInserts = hitObjectsForChart.map((ho) => ({
						chartId: newChartId,
						time: ho.time,
						lane: ho.lane,
						note_type: ho.type,
						duration: ho.duration ?? null,
						meta: ho.meta ?? null
					}));

					for (let offset = 0; offset < hitObjectInserts.length; offset += HIT_OBJECT_BATCH_SIZE) {
						await tx
							.insert(chartHitObject)
							.values(hitObjectInserts.slice(offset, offset + HIT_OBJECT_BATCH_SIZE));
					}
				}
			}
		});

		return {
			success: true,
			message: `Song "${processedData.metadata.title}" installed successfully!`,
			title: processedData.metadata.title,
			songId: songUUID
		};
	} catch (err) {
		const errorMessage =
			err instanceof Error ? err.message : 'Failed to install song due to an internal error.';
		throw new Error(errorMessage);
	}
}
