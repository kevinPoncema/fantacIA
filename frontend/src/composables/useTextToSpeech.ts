import { computed, onUnmounted, ref } from 'vue';
import { useClientPreferences } from './useClientPreferences';

export type VoiceGender = 'female' | 'male' | 'unknown';

export interface CuratedVoiceOption {
  voiceUri: string;
  name: string;
  lang: string;
  gender: VoiceGender;
  displayLabel: string;
  isNatural: boolean;
  rateOverride?: number;
  pitchOverride?: number;
}

const FEMALE_NAME_HINTS = [
  'helena',
  'sabina',
  'dalia',
  'elvira',
  'salome',
  'paloma',
  'paulina',
  'monica',
  'mónica',
  'lucia',
  'lucía',
  'laura',
  'conchita',
  'mia',
  'ximena',
  'sofia',
  'sofía',
  'maria',
  'maría',
  'elena',
  'catalina',
  'camila',
  'valentina',
  'female',
  'mujer',
  'femenin',
  'esperanza',
  'marisol',
];

const MALE_NAME_HINTS = [
  'alvaro',
  'álvaro',
  'jorge',
  'alonso',
  'pablo',
  'diego',
  'raul',
  'raúl',
  'enrique',
  'carlos',
  'miguel',
  'tomas',
  'tomás',
  'emilio',
  'gerardo',
  'male',
  'hombre',
  'masculin',
  'sergio',
  'david',
  'antonio',
  'mateo',
  'andres',
  'andrés',
];

const NATURAL_NAME_HINTS = ['natural', 'neural', 'online', 'google', 'wavenet', 'enhanced', 'premium'];

const availableVoices = ref<SpeechSynthesisVoice[]>([]);
const isSpeaking = ref(false);
const speakingMessageId = ref<string | null>(null);
let hasRegisteredListener = false;

function isSpeechSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

function loadSystemVoices(): void {
  if (!isSpeechSupported()) return;
  const voices = window.speechSynthesis.getVoices();
  if (voices.length > 0) {
    availableVoices.value = voices;
  }
}

function ensureVoiceListener(): void {
  if (!isSpeechSupported() || hasRegisteredListener) return;
  hasRegisteredListener = true;
  loadSystemVoices();
  window.speechSynthesis.addEventListener('voiceschanged', loadSystemVoices);
}

function detectVoiceGender(voiceName: string): VoiceGender {
  const lower = voiceName.toLowerCase();
  if (FEMALE_NAME_HINTS.some((hint) => lower.includes(hint))) {
    return 'female';
  }
  if (MALE_NAME_HINTS.some((hint) => lower.includes(hint))) {
    return 'male';
  }
  return 'unknown';
}

function scoreNaturalness(voice: SpeechSynthesisVoice): number {
  const lowerName = voice.name.toLowerCase();
  let score = 0;
  if (NATURAL_NAME_HINTS.some((hint) => lowerName.includes(hint))) score += 10;
  if (voice.lang.toLowerCase().startsWith('es-mx')) score += 4;
  else if (voice.lang.toLowerCase().startsWith('es-es')) score += 3;
  else if (voice.lang.toLowerCase().startsWith('es-us')) score += 3;
  else if (voice.lang.toLowerCase().startsWith('es')) score += 2;
  if (!voice.localService) score += 1;
  return score;
}

function buildVoiceOption(voice: SpeechSynthesisVoice): CuratedVoiceOption {
  const lowerName = voice.name.toLowerCase();
  const isNatural = NATURAL_NAME_HINTS.some((hint) => lowerName.includes(hint));
  return {
    voiceUri: voice.voiceURI,
    name: voice.name,
    lang: voice.lang,
    gender: detectVoiceGender(voice.name),
    displayLabel: `${voice.name} (${voice.lang})${isNatural ? ' · Natural' : ''}`,
    isNatural,
  };
}

function buildFallbackVoicesForGender(
  baseVoices: SpeechSynthesisVoice[],
  targetGender: 'female' | 'male',
  existingCount: number,
): CuratedVoiceOption[] {
  const needed = Math.max(0, 3 - existingCount);
  if (needed === 0 || baseVoices.length === 0) return [];
  const primary = baseVoices[0]!;
  const presets =
    targetGender === 'female'
      ? [
          { label: 'Femenina cálida', pitch: 1.08, rate: 0.96 },
          { label: 'Femenina narrativa', pitch: 1.02, rate: 0.92 },
          { label: 'Femenina ágil', pitch: 1.12, rate: 1.04 },
        ]
      : [
          { label: 'Masculina grave', pitch: 0.82, rate: 0.93 },
          { label: 'Masculina narrativa', pitch: 0.88, rate: 0.96 },
          { label: 'Masculina serena', pitch: 0.78, rate: 0.89 },
        ];

  return presets.slice(0, needed).map((preset, index) => ({
    voiceUri: `${primary.voiceURI}::preset-${targetGender}-${index}`,
    name: primary.name,
    lang: primary.lang,
    gender: targetGender,
    displayLabel: `${preset.label} (${primary.lang})`,
    isNatural: scoreNaturalness(primary) >= 10,
    rateOverride: preset.rate,
    pitchOverride: preset.pitch,
  }));
}

export function stripMarkdownForSpeech(rawText: string): string {
  return rawText
    .replace(/\[[^\]\n]{1,60}\]\s*:\s*/g, '')
    .replace(/\*{1,3}([^*]+)\*{1,3}/g, '$1')
    .replace(/[`#>_~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function useTextToSpeech(options?: { stopOnUnmount?: boolean }) {
  ensureVoiceListener();
  const { preferences } = useClientPreferences();
  const isSupported = computed(() => isSpeechSupported());

  const sortedSpanishVoices = computed(() => {
    const spanishOnly = availableVoices.value.filter((voice) =>
      voice.lang.toLowerCase().startsWith('es'),
    );
    const pool = spanishOnly.length > 0 ? spanishOnly : availableVoices.value;
    return [...pool].sort((first, second) => scoreNaturalness(second) - scoreNaturalness(first));
  });

  const curatedFemaleVoices = computed<CuratedVoiceOption[]>(() => {
    const nativeFemale = sortedSpanishVoices.value
      .map(buildVoiceOption)
      .filter((option) => option.gender === 'female')
      .slice(0, 5);
    return [
      ...nativeFemale,
      ...buildFallbackVoicesForGender(sortedSpanishVoices.value, 'female', nativeFemale.length),
    ];
  });

  const curatedMaleVoices = computed<CuratedVoiceOption[]>(() => {
    const nativeMale = sortedSpanishVoices.value
      .map(buildVoiceOption)
      .filter((option) => option.gender === 'male')
      .slice(0, 5);
    return [
      ...nativeMale,
      ...buildFallbackVoicesForGender(sortedSpanishVoices.value, 'male', nativeMale.length),
    ];
  });

  const allCuratedVoices = computed<CuratedVoiceOption[]>(() => [
    ...curatedFemaleVoices.value,
    ...curatedMaleVoices.value,
  ]);

  function resolveVoiceAndTuning(voiceUri: string): {
    voice: SpeechSynthesisVoice | null;
    pitch: number;
    rate: number;
  } {
    const matchingCurated = allCuratedVoices.value.find(
      (option) => option.voiceUri === voiceUri,
    );
    const baseVoiceUri = voiceUri.split('::')[0] ?? voiceUri;
    const matchedNativeVoice =
      availableVoices.value.find((voice) => voice.voiceURI === baseVoiceUri) ??
      sortedSpanishVoices.value[0] ??
      null;

    return {
      voice: matchedNativeVoice,
      pitch: matchingCurated?.pitchOverride ?? preferences.value.ttsPitch,
      rate: matchingCurated?.rateOverride ?? preferences.value.ttsRate,
    };
  }

  function stop(): void {
    if (!isSpeechSupported()) return;
    window.speechSynthesis.cancel();
    isSpeaking.value = false;
    speakingMessageId.value = null;
  }

  function speakText(text: string, messageId: string | null, voiceUriOverride?: string): void {
    if (!isSpeechSupported()) return;
    const cleanText = stripMarkdownForSpeech(text);
    if (!cleanText) return;

    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(cleanText);
    const { voice, pitch, rate } = resolveVoiceAndTuning(
      voiceUriOverride ?? preferences.value.ttsVoiceUri,
    );
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang;
    } else {
      utterance.lang = 'es-MX';
    }
    utterance.pitch = pitch;
    utterance.rate = rate;

    utterance.onstart = () => {
      isSpeaking.value = true;
      speakingMessageId.value = messageId;
    };
    utterance.onend = () => {
      if (speakingMessageId.value === messageId) {
        isSpeaking.value = false;
        speakingMessageId.value = null;
      }
    };
    utterance.onerror = () => {
      if (speakingMessageId.value === messageId) {
        isSpeaking.value = false;
        speakingMessageId.value = null;
      }
    };

    isSpeaking.value = true;
    speakingMessageId.value = messageId;
    window.speechSynthesis.speak(utterance);
  }

  function toggleSpeakMessage(messageId: string, rawText: string): void {
    if (isSpeaking.value && speakingMessageId.value === messageId) {
      stop();
      return;
    }
    speakText(rawText, messageId);
  }

  function previewVoice(voiceUri: string): void {
    speakText(
      'Las llamas danzan en silencio mientras la bruma helada cubre el sendero. ¿Estás listo para continuar?',
      '__preview__',
      voiceUri,
    );
  }

  if (options?.stopOnUnmount) {
    onUnmounted(() => {
      stop();
    });
  }

  return {
    isSupported,
    isSpeaking,
    speakingMessageId,
    curatedFemaleVoices,
    curatedMaleVoices,
    allCuratedVoices,
    toggleSpeakMessage,
    previewVoice,
    stop,
  };
}
