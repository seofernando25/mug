import { type InferInsertModel, type InferSelectModel, relations } from 'drizzle-orm';
import { integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { GuitarNoteMeta } from '@mug/game-logic';
import { user } from './auth';

export const song = sqliteTable('song', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	title: text('title').notNull(),
	artist: text('artist').notNull(),
	bpm: real('bpm').notNull(),
	previewStartTime: integer('preview_start_time').default(0).notNull(),
	audioFilename: text('audio_filename').notNull(),
	audioS3Key: text('audio_s3_key').notNull(),
	imageS3Key: text('image_s3_key'),
	uploaderId: text('uploader_id')
		.notNull()
		.references(() => user.id, { onDelete: 'cascade' }),
	uploadDate: integer('upload_date', { mode: 'timestamp_ms' })
		.$defaultFn(() => new Date())
		.notNull()
});

export type Song = InferSelectModel<typeof song>;
export type NewSong = InferInsertModel<typeof song>;

export const chart = sqliteTable('chart', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	songId: text('song_id')
		.notNull()
		.references(() => song.id, { onDelete: 'cascade' }),
	mode: text('mode', { enum: ['vsrg', 'guitar'] })
		.default('vsrg')
		.notNull(),
	difficultyName: text('difficulty_name').notNull(),
	lanes: integer('lanes').notNull(),
	noteScrollSpeed: real('note_scroll_speed').default(1.0).notNull(),
	tuning: text('tuning', { mode: 'json' }).$type<number[] | null>(),
	lyrics: text('lyrics', { mode: 'json' })
});

export type Chart = InferSelectModel<typeof chart>;
export type NewChart = InferInsertModel<typeof chart>;

export const chartHitObject = sqliteTable('chart_hit_object', {
	id: integer('id').primaryKey({ autoIncrement: true }),
	chartId: text('chart_id')
		.notNull()
		.references(() => chart.id, { onDelete: 'cascade' }),
	time: integer('time').notNull(),
	lane: integer('lane').notNull(),
	note_type: text('note_type', { enum: ['tap', 'hold'] }).notNull(),
	duration: integer('duration'),
	meta: text('meta', { mode: 'json' }).$type<GuitarNoteMeta | null>()
});

export type ChartHitObject = InferSelectModel<typeof chartHitObject>;
export type NewChartHitObject = InferInsertModel<typeof chartHitObject>;

export const score = sqliteTable('score', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	chartId: text('chart_id')
		.notNull()
		.references(() => chart.id, { onDelete: 'cascade' }),
	userId: text('user_id')
		.notNull()
		.references(() => user.id, { onDelete: 'cascade' }),
	score: integer('score').notNull(),
	accuracy: real('accuracy').notNull(),
	maxCombo: integer('max_combo').notNull(),
	playDate: integer('play_date', { mode: 'timestamp_ms' })
		.$defaultFn(() => new Date())
		.notNull()
});

export type Score = InferSelectModel<typeof score>;
export type NewScore = InferInsertModel<typeof score>;

export const songRelations = relations(song, (helpers) => ({
	charts: helpers.many(chart)
}));

export const chartRelations = relations(chart, (helpers) => ({
	song: helpers.one(song, {
		fields: [chart.songId],
		references: [song.id]
	}),
	hitObjects: helpers.many(chartHitObject)
}));

export const chartHitObjectRelations = relations(chartHitObject, (helpers) => ({
	chart: helpers.one(chart, {
		fields: [chartHitObject.chartId],
		references: [chart.id]
	})
}));
