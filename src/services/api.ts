export const API_BASE_URL = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');
export const SOCKET_BASE_URL = (import.meta.env.VITE_SOCKET_URL || API_BASE_URL || '').replace(/\/+$/, '');

// Auth token is kept strictly in JS memory (never localStorage/sessionStorage).
// Persistent sessions across page reloads use the server's HttpOnly; Secure; SameSite=None; Partitioned cookie.
let inMemoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

interface RequestOptions extends RequestInit {
  isFormData?: boolean;
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { isFormData, headers: customHeaders, ...rest } = options;
  const headers = new Headers(customHeaders);

  headers.set('X-Requested-With', 'CLICKSY');
  if (!isFormData && rest.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...rest,
    headers,
    credentials: 'include',
  });

  let data: unknown = null;
  const text = await response.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }

  if (!response.ok) {
    const errObj = (data && typeof data === 'object' ? data : {}) as { error?: string; code?: string };
    throw new ApiError(errObj.error || `Request failed (${response.status})`, response.status, errObj.code);
  }

  return data as T;
}

export function getPublicPostUrl(shareSlug: string): string {
  return `${window.location.origin}/post/${shareSlug}`;
}

export function isSafeMediaUrl(url: string | undefined): boolean {
  if (!url) return false;
  if (url.startsWith('/')) return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}
