import { ref, watch } from 'vue';

export interface ClientPreferencesState {
  autoSwitchModelOnFailure: boolean;
  maxAutoModelSwitches: number;
  fallbackModelRotationList: string[];
  ttsVoiceUri: string;
  ttsRate: number;
  ttsPitch: number;
}

const STORAGE_KEY = 'fantacia_client_preferences_v1';

export const DEFAULT_FALLBACK_ROTATION_MODELS: readonly string[] = [
  'nemotron-3-5-lightning-free',
  'glm-5-3-free',
  'deepseek-flash-latest',
  'gemma-4-26b-a4b',
  'deepseek-v4-flash-latest',
];

const DEFAULT_PREFERENCES: ClientPreferencesState = {
  autoSwitchModelOnFailure: false,
  maxAutoModelSwitches: 3,
  fallbackModelRotationList: [...DEFAULT_FALLBACK_ROTATION_MODELS],
  ttsVoiceUri: '',
  ttsRate: 1.0,
  ttsPitch: 1.0,
};

function sanitizeRotationList(rawList: unknown): string[] {
  if (!Array.isArray(rawList)) {
    return [...DEFAULT_FALLBACK_ROTATION_MODELS];
  }
  const seenKeys = new Set<string>();
  const cleanedKeys: string[] = [];
  for (const candidate of rawList) {
    if (typeof candidate !== 'string') continue;
    const trimmed = candidate.trim();
    if (!trimmed || seenKeys.has(trimmed)) continue;
    seenKeys.add(trimmed);
    cleanedKeys.push(trimmed);
  }
  return cleanedKeys;
}

function readStoredPreferences(): ClientPreferencesState {
  try {
    const rawValue = window.localStorage.getItem(STORAGE_KEY);
    if (!rawValue) {
      return {
        ...DEFAULT_PREFERENCES,
        fallbackModelRotationList: [...DEFAULT_FALLBACK_ROTATION_MODELS],
      };
    }
    const parsed = JSON.parse(rawValue) as Partial<ClientPreferencesState>;
    return {
      autoSwitchModelOnFailure:
        typeof parsed.autoSwitchModelOnFailure === 'boolean'
          ? parsed.autoSwitchModelOnFailure
          : DEFAULT_PREFERENCES.autoSwitchModelOnFailure,
      maxAutoModelSwitches:
        typeof parsed.maxAutoModelSwitches === 'number' &&
        Number.isInteger(parsed.maxAutoModelSwitches) &&
        parsed.maxAutoModelSwitches >= 1 &&
        parsed.maxAutoModelSwitches <= 20
          ? parsed.maxAutoModelSwitches
          : DEFAULT_PREFERENCES.maxAutoModelSwitches,
      fallbackModelRotationList: sanitizeRotationList(
        parsed.fallbackModelRotationList,
      ),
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
