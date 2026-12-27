import type { ApiErrorBody, ApiErrorDetail, RefreshTokenResponse } from '@/types/api.types';

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryable: boolean;
  readonly details: ApiErrorDetail[];
  readonly requestId?: string;

  constructor(status: number, body: ApiErrorBody) {
    super(body.message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = body.code;
    this.retryable = body.retryable;
    this.details = body.details ?? [];
    this.requestId = body.requestId;
  }
}

let inMemoryAccessToken: string | null = null;
let pendingRefreshPromise: Promise<string | null> | null = null;
let onSessionExpiredCallback: (() => void) | null = null;

export function setAccessToken(token: string | null): void {
  inMemoryAccessToken = token;
}

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export function registerSessionExpiredHandler(callback: () => void): void {
  onSessionExpiredCallback = callback;
}

async function parseErrorResponse(response: Response): Promise<ApiClientError> {
  try {
    const parsedPayload = (await response.json()) as { error?: ApiErrorBody };
    if (parsedPayload?.error?.code && parsedPayload?.error?.message) {
      return new ApiClientError(response.status, parsedPayload.error);
    }
  } catch {
    // Fallback to generic error when body is not JSON
  }

  return new ApiClientError(response.status, {
    code: 'http_error',
    message: 'No fue posible completar la solicitud. Intenta nuevamente.',
    retryable: response.status >= 500,
  });
}

export async function refreshAccessTokenSilently(): Promise<string | null> {
  if (pendingRefreshPromise) {
    return pendingRefreshPromise;
  }

  pendingRefreshPromise = (async () => {
    try {
      const response = await fetch('/api/auth/refresh', {
        method: 'POST',
        credentials: 'include',
      });
      if (!response.ok) {
        inMemoryAccessToken = null;
        return null;
      }
      const refreshPayload = (await response.json()) as RefreshTokenResponse;
      inMemoryAccessToken = refreshPayload.accessToken;
      return refreshPayload.accessToken;
    } catch {
      inMemoryAccessToken = null;
      return null;
    } finally {
      pendingRefreshPromise = null;
    }
  })();

  return pendingRefreshPromise;
}

export interface RequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  skipAuth?: boolean;
  skipRefreshRetry?: boolean;
}

function buildHeaders(options: RequestOptions): Headers {
  const headers = new Headers(options.headers);
  const isFormData = options.body instanceof FormData;

  if (!isFormData && options.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (!options.skipAuth && inMemoryAccessToken) {
    headers.set('Authorization', `Bearer ${inMemoryAccessToken}`);
  }
  return headers;
}

export async function apiRequest<TResponse>(
  path: string,
  options: RequestOptions = {},
): Promise<TResponse> {
  const isFormData = options.body instanceof FormData;
  const serializedBody =
    options.body === undefined
      ? undefined
      : isFormData
        ? (options.body as FormData)
        : JSON.stringify(options.body);

  const response = await fetch(path, {
    ...options,
    credentials: 'include',
    headers: buildHeaders(options),
    body: serializedBody,
  });

  if (
    response.status === 401 &&
    !options.skipAuth &&
    !options.skipRefreshRetry
  ) {
    const refreshedToken = await refreshAccessTokenSilently();
    if (refreshedToken) {
      return apiRequest<TResponse>(path, { ...options, skipRefreshRetry: true });
    }
    onSessionExpiredCallback?.();
  }

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  if (response.status === 204) {
    return undefined as TResponse;
  }

  return (await response.json()) as TResponse;
}

export async function apiDownloadJson(
  path: string,
  fallbackFilename: string,
  skipRefreshRetry = false,
): Promise<void> {
  const response = await fetch(path, {
    method: 'GET',
    credentials: 'include',
    headers: buildHeaders({}),
  });

  if (response.status === 401 && !skipRefreshRetry) {
    const refreshedToken = await refreshAccessTokenSilently();
    if (refreshedToken) {
      return apiDownloadJson(path, fallbackFilename, true);
    }
    onSessionExpiredCallback?.();
  }

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  const blob = await response.blob();
  const disposition = response.headers.get('Content-Disposition') ?? '';
  const filenameMatch = disposition.match(/filename="?([^"]+)"?/i);
  const resolvedFilename = filenameMatch?.[1] ?? fallbackFilename;

  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = resolvedFilename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(objectUrl);
}

export async function apiFetchAuthenticatedBlobUrl(
  path: string,
  skipRefreshRetry = false,
): Promise<string> {
  const response = await fetch(path, {
    method: 'GET',
    credentials: 'include',
    headers: buildHeaders({}),
  });

  if (response.status === 401 && !skipRefreshRetry) {
    const refreshedToken = await refreshAccessTokenSilently();
    if (refreshedToken) {
      return apiFetchAuthenticatedBlobUrl(path, true);
    }
    onSessionExpiredCallback?.();
  }

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  const blob = await response.blob();
  return URL.createObjectURL(blob);
}
