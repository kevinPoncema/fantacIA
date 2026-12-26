import type { AuthResponse, SessionRecord, UserProfile } from '@/types/api.types';
import { apiRequest } from './http-client';

export interface RegisterPayload {
  username: string;
  email: string;
  password: string;
}

export interface LoginPayload {
  email: string;
  password: string;
}

export interface UpdateProfilePayload {
  username?: string;
  avatarUrl?: string | null;
}

export const authApi = {
  register(payload: RegisterPayload): Promise<AuthResponse> {
    return apiRequest<AuthResponse>('/api/auth/register', {
      method: 'POST',
      body: payload,
      skipAuth: true,
    });
  },
  login(payload: LoginPayload): Promise<AuthResponse> {
    return apiRequest<AuthResponse>('/api/auth/login', {
      method: 'POST',
      body: payload,
      skipAuth: true,
    });
  },
  logout(): Promise<void> {
    return apiRequest<void>('/api/auth/logout', { method: 'POST' });
  },
  getMe(): Promise<UserProfile> {
    return apiRequest<UserProfile>('/api/auth/me');
  },
  updateMe(payload: UpdateProfilePayload): Promise<UserProfile> {
    return apiRequest<UserProfile>('/api/auth/me', {
      method: 'PATCH',
      body: payload,
    });
  },
  listSessions(): Promise<{ items: SessionRecord[] }> {
    return apiRequest<{ items: SessionRecord[] }>('/api/auth/sessions');
  },
  revokeSession(sessionId: string): Promise<void> {
    return apiRequest<void>(`/api/auth/sessions/${sessionId}`, {
      method: 'DELETE',
    });
  },
};
