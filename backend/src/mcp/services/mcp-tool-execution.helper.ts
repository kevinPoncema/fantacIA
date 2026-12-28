import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { DomainException } from '../../common/exceptions/domain.exception';

function buildJsonTextResult(
  payload: unknown,
  isError: boolean,
): CallToolResult {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(payload, null, 2),
      },
    ],
    ...(isError ? { isError: true } : {}),
  };
}

function buildErrorPayload(caughtError: unknown): Record<string, unknown> {
  if (caughtError instanceof DomainException) {
    return {
      code: caughtError.code,
      message: caughtError.userMessage,
      ...(caughtError.details ? { details: caughtError.details } : {}),
      retryable: caughtError.retryable,
    };
  }

  return {
    code: 'internal_server_error',
    message: 'Ocurrió un error interno al ejecutar la herramienta MCP.',
    retryable: false,
  };
}

export function toMcpErrorResult(caughtError: unknown): CallToolResult {
  return buildJsonTextResult(buildErrorPayload(caughtError), true);
}

export async function runMcpTool(
  operation: () => Promise<unknown> | unknown,
): Promise<CallToolResult> {
  try {
    const result = await operation();
    return buildJsonTextResult(result ?? { ok: true }, false);
  } catch (caughtError: unknown) {
    return toMcpErrorResult(caughtError);
  }
}

export function buildMcpImageToolResult(
  metadata: Record<string, unknown>,
  base64Data: string,
  mimeType: string,
): CallToolResult {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(metadata, null, 2),
      },
      {
        type: 'image',
        data: base64Data,
        mimeType,
      },
    ],
  };
}
