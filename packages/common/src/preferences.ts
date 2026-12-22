interface GameplayPreferences {
	speedMultiplier: number;
	keybindings: string[];
	receptorYPosition?: number;
	judgmentLineYOffset?: number;
	perfectWindowMs?: number;
	excellentWindowMs?: number;
	goodWindowMs?: number;
	mehWindowMs?: number;
}

interface VisualPreferences {
	noteSkin: string;
	showBackgroundVideo: boolean;
}

interface AudioPreferences {
	masterVolume: number;
	musicVolume: number;
	keySoundVolume: number;
}

export interface GuitarPreferences {
	handedness: 'right' | 'left';
	inputDeviceId: string | null;
	inputGain: number; // Calibrated multiplier (default 1.0)
	noiseGateThreshold: number; // Calibrated RMS floor (default 0.012)
	referencePitchHz: number; // Default 440
	activeTonePresetId: string;
	monitorEnabled: boolean;
}

export interface UserPreferences {
	gameplay: GameplayPreferences;
	visuals: VisualPreferences;
	audio: AudioPreferences;
	guitar: GuitarPreferences;
}

const defaultPreferences: UserPreferences = {
	gameplay: {
		speedMultiplier: 1.0,
		keybindings: ['d', 'f', 'j', 'k'],
		perfectWindowMs: 20,
		excellentWindowMs: 40,
		goodWindowMs: 80,
		mehWindowMs: 250
	},
	visuals: {
		noteSkin: 'default',
		showBackgroundVideo: true
	},
	audio: {
		masterVolume: 0.8,
		musicVolume: 1.0,
		keySoundVolume: 0.7
	},
	guitar: {
		handedness: 'right',
		inputDeviceId: null,
		inputGain: 1.0,
		noiseGateThreshold: 0.012,
		referencePitchHz: 440,
		activeTonePresetId: 'crystal_twin_clean',
		monitorEnabled: false
	}
};

export const Preferences = {
	prefs: structuredClone(defaultPreferences),

	load(): void {
		if (typeof localStorage === 'undefined') {
			Preferences.prefs = structuredClone(defaultPreferences);
			return;
		}
		const savedPrefs = localStorage.getItem('rhythmGamePreferences');
		if (savedPrefs) {
			try {
				const parsedPrefs = JSON.parse(savedPrefs);
				Preferences.prefs = {
					...defaultPreferences,
					...parsedPrefs,
					gameplay: {
						...defaultPreferences.gameplay,
						...(parsedPrefs.gameplay || {})
					},
					visuals: {
						...defaultPreferences.visuals,
						...(parsedPrefs.visuals || {})
					},
					audio: { ...defaultPreferences.audio, ...(parsedPrefs.audio || {}) },
					guitar: { ...defaultPreferences.guitar, ...(parsedPrefs.guitar || {}) }
				};
			} catch (e) {
				console.error('Error loading preferences:', e);
				Preferences.prefs = structuredClone(defaultPreferences);
			}
		} else {
			Preferences.prefs = structuredClone(defaultPreferences);
		}
	},

	save(): void {
		if (typeof localStorage === 'undefined') return;
		try {
			localStorage.setItem('rhythmGamePreferences', JSON.stringify(Preferences.prefs));
		} catch (e) {
			console.error('Error saving preferences:', e);
			return;
		}
		// Lets same-page UI (for example, the Guitar Studio rig pill) re-read saved values.
		if (typeof window !== 'undefined') {
			window.dispatchEvent(new Event('mug:prefs-saved'));
		}
	}
};
