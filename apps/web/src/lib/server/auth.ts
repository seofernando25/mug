import { db, schema } from '@mug/db';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { anonymous, username } from 'better-auth/plugins';

const generateRandomString = (length: number): string => {
	const characters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
	let result = '';
	for (let i = 0; i < length; i++) {
		result += characters.charAt(Math.floor(Math.random() * characters.length));
	}
	return result;
};

export const auth = betterAuth({
	secret: process.env.BETTER_AUTH_SECRET || 'dev-insecure-secret-change-in-prod',
	trustedOrigins: [
		process.env.BETTER_AUTH_URL || 'http://localhost:5173',
		'https://mug.seofernando.com',
		'http://localhost:5173',
		'http://127.0.0.1:5173',
		'http://localhost:3000'
	],
	database: drizzleAdapter(db, {
		provider: 'sqlite',
		schema: {
			...schema
		}
	}),
	session: {
		cookieCache: {
			enabled: true,
			maxAge: 5 * 60
		}
	},
	plugins: [
		username(),
		anonymous({
			generateName: () => `GUEST-${generateRandomString(5)}`
		})
	],
	emailAndPassword: {
		enabled: true
	}
});
