import { ref, watch } from 'vue';

export interface ClientPreferencesState {
  autoSwitchModelOnFailure: boolean;
  ttsVoiceUri: string;
  ttsRate: number;
  ttsPitch: number;
}

const STORAGE_KEY = 'fantacia_client_preferences_v1';

const DEFAULT_PREFERENCES: ClientPreferencesState = {
  autoSwitchModelOnFailure: false,
  ttsVoiceUri: '',
  ttsRate: 1.0,
  ttsPitch: 1.0,
};

function readStoredPreferences(): ClientPreferencesState {
  try {
    const rawValue = window.localStorage.getItem(STORAGE_KEY);
    if (!rawValue) {
      return { ...DEFAULT_PREFERENCES };
    }
    const parsed = JSON.parse(rawValue) as Partial<ClientPreferencesState>;
    return {
      autoSwitchModelOnFailure:
        typeof parsed.autoSwitchModelOnFailure === 'boolean'
          ? parsed.autoSwitchModelOnFailure
          : DEFAULT_PREFERENCES.autoSwitchModelOnFailure,
      ttsVoiceUri:
        typeof parsed.ttsVoiceUri === 'string'
          ? parsed.ttsVoiceUri
          : DEFAULT_PREFERENCES.ttsVoiceUri,
      ttsRate:
        typeof parsed.ttsRate === 'number' &&
        Number.isFinite(parsed.ttsRate) &&
        parsed.ttsRate >= 0.7 &&
        parsed.ttsRate <= 1.5
          ? parsed.ttsRate
          : DEFAULT_PREFERENCES.ttsRate,
      ttsPitch:
        typeof parsed.ttsPitch === 'number' &&
        Number.isFinite(parsed.ttsPitch) &&
        parsed.ttsPitch >= 0.7 &&
        parsed.ttsPitch <= 1.4
          ? parsed.ttsPitch
          : DEFAULT_PREFERENCES.ttsPitch,
    };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

const preferencesState = ref<ClientPreferencesState>(readStoredPreferences());

watch(
  preferencesState,
  (nextState) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(nextState));
    } catch {
      // Ignore storage quota or private browsing errors
    }
  },
  { deep: true },
);

export function useClientPreferences() {
  return {
    preferences: preferencesState,
  };
}
