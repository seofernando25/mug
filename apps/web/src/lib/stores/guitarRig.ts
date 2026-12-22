import { Preferences } from '@mug/common';

type GuitarPrefs = typeof Preferences.prefs.guitar;

/**
 * Merges a guitar preference patch into the stored preferences.
 * Reloads from localStorage first so writes from other pages are not lost.
 */
export function updateGuitarPrefs(patch: Partial<GuitarPrefs>): void {
	Preferences.load();
	Preferences.prefs.guitar = { ...Preferences.prefs.guitar, ...patch };
	Preferences.save();
}
