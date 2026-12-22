import * as auth from './schema/auth';
import * as multiplayer from './schema/multiplayer';
import * as music from './schema/music';

export const schema = { ...music, ...multiplayer, ...auth };

export * from './auth';
export * from './client';
export * from './schema/auth';
export * from './schema/music';
export * from './schema/multiplayer';
export * from './storage';
export * from './actions/songs';
