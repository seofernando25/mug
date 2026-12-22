import { redirect } from '@sveltejs/kit';

// Legacy deep link: Guitar Studio tabs live at /studio?tab=...
export function load() {
	redirect(308, '/studio?tab=session');
}
