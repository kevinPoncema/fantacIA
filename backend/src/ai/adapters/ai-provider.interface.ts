import type { AiProvider } from '../catalogs/ai-provider.types';

export interface AiChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AiCompletionRequest {
  provider: AiProvider;
  providerModelId: string;
  messages: AiChatMessage[];
  maxOutputTokens: number;
  decryptedApiKey?: string;
  temperature?: number;
  responseFormatJson?: boolean;
  abortSignal?: AbortSignal;
}

export interface AiUsageMetrics {
  providerModelId: string;
  promptTokens: number | null;
  completionTokens: number | null;
  estimatedCostUsd: string | null;
}

export type AiStreamChunk =
  | { type: 'token'; content: string }
  | { type: 'usage'; usage: AiUsageMetrics }
  | { type: 'done'; finishReason: 'stop' | 'length' | 'aborted' };

export interface AiCompletionResult {
  content: string;
  usage: AiUsageMetrics;
  finishReason: 'stop' | 'length';
}

export interface AiImageGenerationRequest {
  providerModelId: string;
  prompt: string;
  decryptedApiKey: string;
  referenceImageBase64?: string;
  abortSignal?: AbortSignal;
}

export interface AiGeneratedImageResult {
  imageBytes: Buffer;
  mimeType: string;
  providerModelId: string;
  estimatedCostUsd: string | null;
}

export interface AiHealthStatus {
  provider: AiProvider;
  isReachable: boolean;
  installedModelIds: string[];
  checkedAt: string;
}

export interface AiProviderAdapter {
  readonly provider: AiProvider;
  streamChat(request: AiCompletionRequest): AsyncGenerator<AiStreamChunk>;
  completeText(request: AiCompletionRequest): Promise<AiCompletionResult>;
  generateImage?(request: AiImageGenerationRequest): Promise<AiGeneratedImageResult>;
  checkHealth?(): Promise<AiHealthStatus>;
}
