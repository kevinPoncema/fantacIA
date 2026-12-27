import type { AiModelCatalogEntry } from '../catalogs/ai-provider.types';

export interface OpenRouterRawModelPricing {
  prompt?: string | number | null;
  completion?: string | number | null;
}

export interface OpenRouterRawModelArchitecture {
  modality?: string | null;
  input_modalities?: string[] | null;
  output_modalities?: string[] | null;
}

export interface OpenRouterRawModelEntry {
  id?: string;
  name?: string;
  context_length?: number | null;
  created?: number | null;
  pricing?: OpenRouterRawModelPricing | null;
  architecture?: OpenRouterRawModelArchitecture | null;
  supported_parameters?: string[] | null;
}

export const OPENROUTER_FREE_ROUTER_ID = 'openrouter/free';
export const DEFAULT_MAX_FREE_OPENROUTER_MODELS = 10;

const DEFAULT_CONTEXT_WINDOW_TOKENS = 32_000;

const EXCLUDED_KEYWORDS: readonly string[] = [
  'lyria',
  'whisper',
  'tts',
  'audio',
  'embed',
  'rerank',
  'moderation',
  'guard',
  'toolcall',
  'ocr',
  'flux',
  'image-gen',
  'reasoning',
];

const EXCLUDED_OUTPUT_MODALITIES: readonly string[] = ['audio', 'image', 'video'];

const FAMILY_SCORE_RULES: ReadonlyArray<{ pattern: RegExp; bonus: number }> = [
  { pattern: /\bglm\b/i, bonus: 20 },
  { pattern: /\bgemma-?4\b/i, bonus: 19 },
  { pattern: /\bgemma\b/i, bonus: 17 },
  { pattern: /\bdeepseek\b/i, bonus: 18 },
  { pattern: /\bqwen\b/i, bonus: 16 },
  { pattern: /\bllama\b/i, bonus: 15 },
  { pattern: /\bmistral\b/i, bonus: 14 },
  { pattern: /\bnemotron\b/i, bonus: 12 },
  { pattern: /\b(intellect|particle|flint)\b/i, bonus: 10 },
];

const MODEL_TIER_MODIFIER_REGEX = /\b(ultra|super)\b/i;

const SAFE_DYNAMIC_FREE_MODEL_ID_REGEX =
  /^(?:openrouter\/free|[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+:free)$/;

const TINY_PARAMETER_COUNT_REGEX = /(?:^|[-_/])([0-3](?:\.\d+)?)b(?:$|[-_:])/i;
const PARAMETER_COUNT_REGEX = /(?:^|[-_/])(\d+(?:\.\d+)?)b(?:$|[-_:])/i;

export function isOpenRouterFreeModelId(rawId: string): boolean {
  return rawId === OPENROUTER_FREE_ROUTER_ID || rawId.endsWith(':free');
}

export function isSafeDynamicOpenRouterFreeModelId(rawId: string): boolean {
  const trimmedId = rawId.trim();
  return (
    trimmedId.length > 0 &&
    trimmedId.length <= 160 &&
    SAFE_DYNAMIC_FREE_MODEL_ID_REGEX.test(trimmedId)
  );
}

export function isStaticFreeOpenRouterEntry(entry: AiModelCatalogEntry): boolean {
  return (
    entry.modality === 'chat' &&
    (isOpenRouterFreeModelId(entry.providerModelId) ||
      entry.modelKey.endsWith('-free'))
  );
}

export function buildDynamicOpenRouterFreeEntry(
  providerModelId: string,
): AiModelCatalogEntry {
  const isAutoRouter = providerModelId === OPENROUTER_FREE_ROUTER_ID;
  return {
    modelKey: isAutoRouter
      ? 'openrouter-free'
      : deriveFreeOpenRouterModelKey(providerModelId, false),
    displayName: isAutoRouter
      ? 'OpenRouter Free (Auto)'
      : formatFreeDisplayName(providerModelId, providerModelId),
    providerModelId,
    modality: 'chat',
    requiresApiKey: true,
    supportsStructuredJson: false,
    contextWindowTokens: isAutoRouter ? 200_000 : DEFAULT_CONTEXT_WINDOW_TOKENS,
    isActive: true,
  };
}

export function buildFreeOpenRouterCatalogEntries(
  rawModels: readonly OpenRouterRawModelEntry[],
  staticCatalog: Readonly<Record<string, AiModelCatalogEntry>>,
  maxModels: number = DEFAULT_MAX_FREE_OPENROUTER_MODELS,
): AiModelCatalogEntry[] {
  const staticByProviderId = buildStaticByProviderIdMap(staticCatalog);
  const eligibleModels = rawModels.filter((candidate) =>
    isEligibleFreeChatModel(candidate),
  );

  const autoRouterEntry = resolveAutoRouterEntry(
    eligibleModels,
    staticByProviderId,
  );
  const nonRouterCandidates = eligibleModels.filter(
    (candidate) => candidate.id !== OPENROUTER_FREE_ROUTER_ID,
  );
  const rankedCandidates = [...nonRouterCandidates].sort(compareModelCandidates);
  const concreteLimit = autoRouterEntry ? Math.max(0, maxModels - 1) : maxModels;
  const selectedCandidates = rankedCandidates.slice(0, concreteLimit);

  const slugCounts = countDerivedSlugs(selectedCandidates, staticByProviderId);
  const entries = selectedCandidates.map((candidate) => {
    const providerModelId = candidate.id!.trim();
    const knownStatic = staticByProviderId.get(providerModelId);
    const derivedBaseSlug = extractNormalizedSlug(providerModelId);
    const shouldIncludeVendor = (slugCounts.get(derivedBaseSlug) ?? 0) > 1;
    return mapCandidateToCatalogEntry(
      candidate,
      knownStatic,
      shouldIncludeVendor,
    );
  });

  if (autoRouterEntry) {
    entries.push(autoRouterEntry);
  }

  return deduplicateByModelKey(entries);
}

export function deriveFreeOpenRouterModelKey(
  providerModelId: string,
  includeVendorPrefix: boolean,
): string {
  const cleanedId = providerModelId.trim().replace(/^~/, '').replace(/:free$/, '');
  const segments = cleanedId.split('/');
  const vendorSlug = normalizeSlugSegment(segments[0] ?? '');
  const modelSlug = normalizeSlugSegment(
    segments.length > 1 ? segments.slice(1).join('-') : (segments[0] ?? ''),
  );
  const combinedSlug =
    includeVendorPrefix && vendorSlug && vendorSlug !== modelSlug
      ? `${vendorSlug}-${modelSlug}`
      : modelSlug || vendorSlug || 'openrouter-model';
  return `${combinedSlug}-free`;
}

function buildStaticByProviderIdMap(
  staticCatalog: Readonly<Record<string, AiModelCatalogEntry>>,
): Map<string, AiModelCatalogEntry> {
  const byProviderId = new Map<string, AiModelCatalogEntry>();
  for (const entry of Object.values(staticCatalog)) {
    if (entry.modality !== 'chat') continue;
    byProviderId.set(entry.providerModelId, entry);
  }
  return byProviderId;
}

function isZeroPrice(rawPrice: string | number | null | undefined): boolean {
  if (rawPrice === 0 || rawPrice === '0') return true;
  if (typeof rawPrice === 'string') {
    const trimmed = rawPrice.trim();
    if (trimmed.length === 0) return false;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) && parsed === 0;
  }
  if (typeof rawPrice === 'number') {
    return Number.isFinite(rawPrice) && rawPrice === 0;
  }
  return false;
}

function isEligibleFreeChatModel(candidate: OpenRouterRawModelEntry): boolean {
  const modelId = candidate.id?.trim() ?? '';
  if (!modelId || modelId.startsWith('~')) return false;
  if (!isOpenRouterFreeModelId(modelId)) return false;
  if (!isZeroPrice(candidate.pricing?.prompt)) return false;
  if (!isZeroPrice(candidate.pricing?.completion)) return false;
  if (modelId === OPENROUTER_FREE_ROUTER_ID) return true;
  if (!hasTextOnlyOutputModality(candidate.architecture)) return false;
  if (!supportsBasicChatParameters(candidate.supported_parameters)) return false;
  if (matchesExcludedKeyword(modelId, candidate.name)) return false;
  if (isTinyModel(modelId)) return false;
  return true;
}

function hasTextOnlyOutputModality(
  architecture: OpenRouterRawModelArchitecture | null | undefined,
): boolean {
  const outputModalities = architecture?.output_modalities;
  if (!Array.isArray(outputModalities) || outputModalities.length === 0) {
    return true;
  }
  const normalized = outputModalities.map((value) => value.toLowerCase());
  if (!normalized.includes('text')) return false;
  return !normalized.some((value) =>
    EXCLUDED_OUTPUT_MODALITIES.includes(value),
  );
}

function supportsBasicChatParameters(
  supportedParameters: string[] | null | undefined,
): boolean {
  if (!Array.isArray(supportedParameters) || supportedParameters.length === 0) {
    return true;
  }
  const parameterSet = new Set(
    supportedParameters.map((value) => value.toLowerCase()),
  );
  return parameterSet.has('temperature') || parameterSet.has('max_tokens');
}

function matchesExcludedKeyword(
  modelId: string,
  modelName: string | undefined,
): boolean {
  const haystack = `${modelId} ${modelName ?? ''}`.toLowerCase();
  return EXCLUDED_KEYWORDS.some((keyword) => haystack.includes(keyword));
}

function isTinyModel(modelId: string): boolean {
  const match = TINY_PARAMETER_COUNT_REGEX.exec(modelId);
  if (!match) return false;
  const parsedBillions = Number(match[1]);
  return Number.isFinite(parsedBillions) && parsedBillions < 4;
}

function supportsStructuredJson(
  supportedParameters: string[] | null | undefined,
): boolean {
  if (!Array.isArray(supportedParameters)) return false;
  return supportedParameters.some(
    (param) => param === 'response_format' || param === 'structured_outputs',
  );
}

function computeContextScore(contextLength: number): number {
  if (contextLength >= 900_000) return 35;
  if (contextLength >= 200_000) return 25;
  if (contextLength >= 100_000) return 15;
  if (contextLength >= 32_000) return 8;
  return 0;
}

function computeFamilyBonus(modelId: string): number {
  const matchedFamily = FAMILY_SCORE_RULES.find((rule) =>
    rule.pattern.test(modelId),
  );
  const tierBonus = MODEL_TIER_MODIFIER_REGEX.test(modelId) ? 3 : 0;
  return (matchedFamily?.bonus ?? 0) + tierBonus;
}

function computeParameterScaleBonus(modelId: string): number {
  const match = PARAMETER_COUNT_REGEX.exec(modelId);
  if (!match) return 0;
  const billions = Number(match[1]);
  if (!Number.isFinite(billions)) return 0;
  if (billions >= 100) return 6;
  if (billions >= 25) return 4;
  if (billions >= 12) return 2;
  return 0;
}

function scoreFreeChatModel(candidate: OpenRouterRawModelEntry): number {
  const modelId = candidate.id ?? '';
  const contextLength = candidate.context_length ?? DEFAULT_CONTEXT_WINDOW_TOKENS;
  const jsonBonus = supportsStructuredJson(candidate.supported_parameters)
    ? 25
    : 0;
  return (
    computeContextScore(contextLength) +
    jsonBonus +
    computeFamilyBonus(modelId) +
    computeParameterScaleBonus(modelId)
  );
}

function compareModelCandidates(
  first: OpenRouterRawModelEntry,
  second: OpenRouterRawModelEntry,
): number {
  const scoreDiff = scoreFreeChatModel(second) - scoreFreeChatModel(first);
  if (scoreDiff !== 0) return scoreDiff;
  const createdDiff = (second.created ?? 0) - (first.created ?? 0);
  if (createdDiff !== 0) return createdDiff;
  return (first.id ?? '').localeCompare(second.id ?? '');
}

function resolveAutoRouterEntry(
  eligibleModels: readonly OpenRouterRawModelEntry[],
  staticByProviderId: ReadonlyMap<string, AiModelCatalogEntry>,
): AiModelCatalogEntry | null {
  const rawRouter = eligibleModels.find(
    (candidate) => candidate.id === OPENROUTER_FREE_ROUTER_ID,
  );
  if (!rawRouter) return null;
  const staticRouter = staticByProviderId.get(OPENROUTER_FREE_ROUTER_ID);
  if (staticRouter) {
    return {
      ...staticRouter,
      isActive: true,
      contextWindowTokens:
        normalizeContextLength(rawRouter.context_length) ||
        staticRouter.contextWindowTokens,
    };
  }
  return {
    modelKey: 'openrouter-free',
    displayName: 'OpenRouter Free (Auto)',
    providerModelId: OPENROUTER_FREE_ROUTER_ID,
    modality: 'chat',
    requiresApiKey: true,
    supportsStructuredJson: false,
    contextWindowTokens:
      normalizeContextLength(rawRouter.context_length) || 200_000,
    isActive: true,
  };
}

function countDerivedSlugs(
  candidates: readonly OpenRouterRawModelEntry[],
  staticByProviderId: ReadonlyMap<string, AiModelCatalogEntry>,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const candidate of candidates) {
    const providerModelId = candidate.id?.trim() ?? '';
    if (staticByProviderId.has(providerModelId)) continue;
    const slug = extractNormalizedSlug(providerModelId);
    counts.set(slug, (counts.get(slug) ?? 0) + 1);
  }
  return counts;
}

function mapCandidateToCatalogEntry(
  candidate: OpenRouterRawModelEntry,
  knownStatic: AiModelCatalogEntry | undefined,
  includeVendorPrefix: boolean,
): AiModelCatalogEntry {
  const providerModelId = candidate.id!.trim();
  const contextWindowTokens = normalizeContextLength(candidate.context_length);
  const structuredJson = supportsStructuredJson(candidate.supported_parameters);

  if (knownStatic) {
    return {
      ...knownStatic,
      isActive: true,
      supportsStructuredJson: structuredJson,
      contextWindowTokens:
        contextWindowTokens || knownStatic.contextWindowTokens,
    };
  }

  return {
    modelKey: deriveFreeOpenRouterModelKey(providerModelId, includeVendorPrefix),
    displayName: formatFreeDisplayName(providerModelId, candidate.name),
    providerModelId,
    modality: 'chat',
    requiresApiKey: true,
    supportsStructuredJson: structuredJson,
    contextWindowTokens: contextWindowTokens || DEFAULT_CONTEXT_WINDOW_TOKENS,
    isActive: true,
  };
}

function extractNormalizedSlug(providerModelId: string): string {
  const cleanedId = providerModelId.trim().replace(/^~/, '').replace(/:free$/, '');
  const segments = cleanedId.split('/');
  const modelPart =
    segments.length > 1 ? segments.slice(1).join('-') : (segments[0] ?? '');
  return normalizeSlugSegment(modelPart);
}

function normalizeSlugSegment(rawSegment: string): string {
  return rawSegment
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function normalizeContextLength(rawContextLength: number | null | undefined): number {
  if (
    typeof rawContextLength === 'number' &&
    Number.isFinite(rawContextLength) &&
    rawContextLength > 0
  ) {
    return Math.round(rawContextLength);
  }
  return 0;
}

function formatFreeDisplayName(
  providerModelId: string,
  rawName: string | undefined,
): string {
  const baseName = (rawName?.trim() || providerModelId)
    .replace(/\s*\(free\)\s*$/i, '')
    .replace(/:\s+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return `${baseName} (Gratis)`;
}

function deduplicateByModelKey(
  entries: readonly AiModelCatalogEntry[],
): AiModelCatalogEntry[] {
  const seenKeys = new Set<string>();
  const uniqueEntries: AiModelCatalogEntry[] = [];
  for (const entry of entries) {
    if (seenKeys.has(entry.modelKey)) continue;
    seenKeys.add(entry.modelKey);
    uniqueEntries.push(entry);
  }
  return uniqueEntries;
}
