import { type InferInsertModel, type InferSelectModel, relations } from 'drizzle-orm';
import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { user } from './auth';
import { chart } from './music';

export const room = sqliteTable('room', {
	id: integer('id').primaryKey({ autoIncrement: true }),
	name: text('name').notNull().unique(),
	passwordHash: text('password_hash'),
	ownerId: text('owner_id').references(() => user.id, {
		onDelete: 'set null',
		onUpdate: 'cascade'
	}),
	createdAt: integer('created_at', { mode: 'timestamp_ms' })
		.$defaultFn(() => new Date())
		.notNull(),
	lastActivityAt: integer('last_activity_at', { mode: 'timestamp_ms' })
		.$defaultFn(() => new Date())
		.notNull(),
	currentChartId: text('current_chart_id').references(() => chart.id, {
		onDelete: 'set null'
	})
});

export type Room = InferSelectModel<typeof room>;
export type NewRoom = InferInsertModel<typeof room>;

export const roomPlayer = sqliteTable(
	'room_player',
	{
		roomId: integer('room_id')
			.notNull()
			.references(() => room.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
		joinedAt: integer('joined_at', { mode: 'timestamp_ms' })
			.$defaultFn(() => new Date())
			.notNull()
	},
	(table) => [primaryKey({ columns: [table.roomId, table.userId] })]
);

export type RoomPlayer = InferSelectModel<typeof roomPlayer>;
export type NewRoomPlayer = InferInsertModel<typeof roomPlayer>;

export const roomRelations = relations(room, (helpers) => ({
	currentChart: helpers.one(chart, {
		fields: [room.currentChartId],
		references: [chart.id]
	}),
	players: helpers.many(roomPlayer)
}));

export const roomPlayerRelations = relations(roomPlayer, (helpers) => ({
	room: helpers.one(room, {
		fields: [roomPlayer.roomId],
		references: [room.id]
	}),
	user: helpers.one(user, {
		fields: [roomPlayer.userId],
		references: [user.id]
	})
}));
