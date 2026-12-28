export type AiProvider = 'openrouter' | 'ollama';
export type ChatMode = 'standard_chat' | 'roleplay_game';
export type CharacterVisibility = 'public' | 'private';
export type CharacterStatus = 'active' | 'archived';
export type AvatarSource = 'external_url' | 's3_storage' | 'ai_generated';
export type SubjectPresentation = 'male' | 'female' | 'non_binary';
export type ChatCharacterRole = 'game_master' | 'primary' | 'companion';
export type MessageSenderRole = 'user' | 'assistant' | 'system';
export type MessageStatus = 'valid' | 'invalidated' | 'failed' | 'incomplete';
export type DiceBiasMode = 'fair' | 'favorable' | 'epic';
export type DiceOutcome = 'success' | 'partial_success' | 'failure';
export type SseStage =
  | 'preparing_scene'
  | 'building_context'
  | 'compacting_memory'
  | 'awaiting_model'
  | 'updating_game_state';
export type StreamFinishReason = 'stop' | 'length' | 'aborted';

export interface ApiErrorDetail {
  field: string;
  reason: string;
}

export interface ApiErrorBody {
  code: string;
  message: string;
  details?: ApiErrorDetail[];
  retryable: boolean;
  requestId?: string;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface PaginatedResponse<TItem> {
  items: TItem[];
  meta: PaginationMeta;
}

export interface UserProfile {
  id: string;
  username: string;
  email: string;
  avatarUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AuthResponse {
  accessToken: string;
  tokenType: 'Bearer';
  expiresInSeconds: number;
  user: UserProfile;
}

export interface RefreshTokenResponse {
  accessToken: string;
  tokenType: 'Bearer';
  expiresInSeconds: number;
}

export interface SessionRecord {
  id: string;
  isCurrent: boolean;
  deviceLabel: string | null;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
}

export interface AiCredentialRecord {
  id: string | null;
  provider: AiProvider;
  hasApiKey: boolean;
  keyMask: string | null;
  preferredModelKey: string | null;
  isActive: boolean;
  updatedAt: string | null;
}

export interface SettingsResponse {
  isS3StorageEnabled: boolean;
  credentials: AiCredentialRecord[];
}

export interface AiModelEntry {
  modelKey: string;
  displayName: string;
  providerModelId: string;
  supportsStructuredJson: boolean;
  contextWindowTokens: number;
  isActive: boolean;
}

export interface AiProviderCatalogEntry {
  provider: AiProvider;
  displayName: string;
  requiresApiKey: boolean;
  models: AiModelEntry[];
}

export interface ImageStyleEntry {
  styleKey: string;
  displayName: string;
}

export interface AiCatalogResponse {
  providers: AiProviderCatalogEntry[];
  imageStyles: ImageStyleEntry[];
}

export type DynamicOpenRouterFreeModelsSource = 'live' | 'fallback_catalog';

export interface DynamicOpenRouterFreeModelsResponse {
  provider: 'openrouter';
  source: DynamicOpenRouterFreeModelsSource;
  fetchedAt: string;
  expiresAt: string;
  models: AiModelEntry[];
}

export interface OllamaHealthResponse {
  provider: 'ollama';
  isReachable: boolean;
  installedModelIds: string[];
  checkedAt: string;
}

export interface OllamaInstalledModel {
  modelName: string;
  sizeBytes: number;
  parameterSize: string | null;
  quantizationLevel: string | null;
  family: string | null;
  modifiedAt: string | null;
  isLoaded: boolean;
  sizeVramBytes: number;
}

export interface OllamaInstalledModelsResponse {
  provider: 'ollama';
  isReachable: boolean;
  checkedAt: string;
  models: OllamaInstalledModel[];
}

export interface OllamaPullProgressEvent {
  status: string;
  digest: string | null;
  totalBytes: number | null;
  completedBytes: number | null;
  percent: number | null;
  isDone: boolean;
}

export interface PersonaRecord {
  id: string;
  name: string;
  pronouns: string | null;
  description: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TagRecord {
  id: string;
  name: string;
  slug: string;
}

export interface ImageGenerationMeta {
  subjectPresentation: SubjectPresentation;
  description: string | null;
  styleKey: string;
  referenceImageReference: string | null;
}

export interface CharacterRecord {
  id: string;
  creatorId: string;
  name: string;
  introduction: string;
  personality: string;
  welcomeMessage: string;
  suggestedMode: ChatMode;
  visibility: CharacterVisibility;
  allowDerivatives: boolean;
  status: CharacterStatus;
  avatarSource: AvatarSource;
  avatarReference: string;
  avatarUrl: string;
  imageGenerationMeta: ImageGenerationMeta | null;
  tags: TagRecord[];
  lorebookEntryCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface LorebookEntryRecord {
  id: string;
  characterId: string | null;
  title: string;
  content: string;
  keywords: string[];
  priority: number;
  isEnabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MediaUploadResponse {
  avatarSource: 's3_storage';
  objectPath: string;
  url: string;
  mimeType: string;
  sizeBytes: number;
}

export interface GenerateImageResponse {
  avatarSource: 'ai_generated';
  objectPath: string;
  url: string;
  providerModelId: string;
  estimatedCostUsd: string | null;
  imageGenerationMeta: ImageGenerationMeta;
}

export interface ChatCharacterSummary {
  id?: string;
  chatCharacterId?: string;
  characterId: string;
  name: string;
  avatarUrl: string | null;
  status?: CharacterStatus;
  roleInChat: ChatCharacterRole;
  isActiveInScene: boolean;
  localNotes?: string | null;
}

export interface ChatListItem {
  id: string;
  title: string | null;
  mode: ChatMode;
  activeProvider: AiProvider;
  activeModelKey: string;
  maxOutputTokens: number;
  diceBiasMode: DiceBiasMode;
  characters: ChatCharacterSummary[];
  lastActivityAt: string;
}

export interface ChatDetail {
  id: string;
  userId: string;
  personaId: string | null;
  personaSnapshot: string | null;
  title: string | null;
  mode: ChatMode;
  activeProvider: AiProvider;
  activeModelKey: string;
  maxOutputTokens: number;
  diceBiasMode: DiceBiasMode;
  lastActivityAt: string;
  createdAt: string;
  updatedAt: string;
  characters: ChatCharacterSummary[];
}

export interface DiceRollData {
  sides: number;
  rawRolls: number[];
  chosenRoll: number;
  modifier: number;
  total: number;
  difficulty: number | null;
  biasMode: DiceBiasMode;
  outcome: DiceOutcome;
  reason?: string | null;
}

export interface SignedDiceRollResponse {
  diceRoll: DiceRollData;
  rollToken: string;
  expiresAt: string;
}

export interface GameStateChange {
  target: string;
  key?: string;
  delta?: number;
  name?: string;
  description?: string;
}

export interface RpgEventPayload {
  diceRoll?: DiceRollData | null;
  stateChanges?: GameStateChange[];
}

export interface MessageRecord {
  id: string;
  chatId: string;
  chatCharacterId: string | null;
  sequence: number;
  senderRole: MessageSenderRole;
  content: string;
  status: MessageStatus;
  providerModelId: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  estimatedCostUsd: string | null;
  rpgEvent: RpgEventPayload | null;
  isSummarized: boolean;
  createdAt: string;
}

export interface MessagesPageResponse {
  items: MessageRecord[];
  meta: {
    hasMore: boolean;
    lastSequence: number | null;
  };
}

export interface MemorySummaryRecord {
  id: string;
  chatId: string;
  summaryText: string;
  startSequence: number;
  endSequence: number;
  tokenCount: number;
  createdAt: string;
}

export interface MemoryDigestResponse {
  summaryText: string;
  sourceSummaryCount: number;
  sourceMessageCount: number;
}

export interface ChatUsageByModel {
  providerModelId: string;
  messageCount: number;
  promptTokens: number;
  completionTokens: number;
  estimatedCostUsd: string | null;
}

export interface ChatUsageResponse {
  chatId: string;
  totalMessagesCount: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  totalEstimatedCostUsd: string | null;
  byModel: ChatUsageByModel[];
}

export interface GameAttribute {
  key: string;
  name: string;
  description: string | null;
  currentValue: number;
  maxValue: number | null;
}

export interface GameInventoryItem {
  name: string;
  quantity: number;
  description: string | null;
  numericProps?: Record<string, number> | null;
}

export interface GameNpcNote {
  name: string;
  note: string;
}

export interface GameStateRecord {
  chatId: string;
  location: string | null;
  currentObjective: string | null;
  initialScenario: string | null;
  attributes: GameAttribute[];
  inventory: GameInventoryItem[];
  npcNotes: GameNpcNote[];
  activeStatuses: string[];
  canRevertLastTurn?: boolean;
  updatedAt?: string;
}

export interface CreateStandardChatResponse extends ChatDetail {
  initialMessages: MessageRecord[];
}

export interface CreateRoleplayChatResponse extends ChatDetail {
  gameState: GameStateRecord;
  initialMessages: MessageRecord[];
}

export interface EditLastUserResponse {
  invalidatedMessageIds: string[];
  userMessage: MessageRecord;
  requiresResponseRetry: boolean;
  restoredGameState?: GameStateRecord;
}

export interface BackupImportResponse {
  exportType: string;
  schemaVersion: string;
  importedCounts: Record<string, number>;
}

export interface SseStatusEvent {
  stage: SseStage;
}

export interface SseTokenEvent {
  content: string;
}

export interface SseUsageEvent {
  providerModelId: string;
  promptTokens: number | null;
  completionTokens: number | null;
  estimatedCostUsd: string | null;
}

export interface SseGameStateUpdatedEvent {
  gameState: GameStateRecord;
  rpgEvent: RpgEventPayload | null;
}

export interface SseDoneEvent {
  messageId: string;
  status: 'valid' | 'incomplete';
  chatCharacterId: string | null;
  finishReason: StreamFinishReason;
}

export interface SseErrorEvent {
  code: string;
  retryable: boolean;
  message: string;
  failedMessageId?: string;
}
