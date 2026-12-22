import {
	cloneTonePreset,
	FACTORY_TONE_PRESETS,
	getPresetById,
	type TonePreset,
	validateTonePreset
} from '@mug/engine';

const STORAGE_KEY = 'mug_custom_tone_presets_v1';

export function loadCustomTonePresets(): TonePreset[] {
	if (typeof localStorage === 'undefined') return [];
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (!raw) return [];
		const parsed = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		const valid: TonePreset[] = [];
		for (const item of parsed) {
			const v = validateTonePreset(item);
			if (v) {
				v.isFactory = false;
				valid.push(v);
			}
		}
		return valid;
	} catch {
		return [];
	}
}

export function saveCustomTonePresets(presets: TonePreset[]): void {
	if (typeof localStorage === 'undefined') return;
	try {
		const customOnly = presets.filter((p) => !p.isFactory);
		localStorage.setItem(STORAGE_KEY, JSON.stringify(customOnly));
	} catch (e) {
		console.error('[MUG] Failed to save custom tone presets:', e);
	}
}

export function upsertCustomTonePreset(preset: TonePreset): TonePreset[] {
	const existing = loadCustomTonePresets();
	const copy: TonePreset = { ...cloneTonePreset(preset), isFactory: false };
	const idx = existing.findIndex((p) => p.id === copy.id);
	if (idx >= 0) {
		existing[idx] = copy;
	} else {
		existing.push(copy);
	}
	saveCustomTonePresets(existing);
	return existing;
}

export function deleteCustomTonePreset(id: string): TonePreset[] {
	const next = loadCustomTonePresets().filter((p) => p.id !== id);
	saveCustomTonePresets(next);
	return next;
}

export function getAllTonePresets(): TonePreset[] {
	return [...FACTORY_TONE_PRESETS.map((p) => cloneTonePreset(p)), ...loadCustomTonePresets()];
}

export function resolveTonePreset(id: string): TonePreset {
	return getPresetById(id, loadCustomTonePresets());
}

export function exportTonePresetJson(preset: TonePreset): string {
	return JSON.stringify(preset, null, 2);
}

export function importTonePresetJson(jsonText: string): TonePreset | null {
	try {
		const parsed = JSON.parse(jsonText);
		const validated = validateTonePreset(parsed);
		if (!validated) return null;
		return {
			...validated,
			id: `custom_${Date.now().toString(36)}`,
			isFactory: false
		};
	} catch {
		return null;
	}
}
