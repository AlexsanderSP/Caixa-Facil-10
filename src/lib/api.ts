import type {ProfileType} from '../types';

let inMemoryToken: string | null = null;
let currentProfile: ProfileType = 'business';

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export function setActiveProfileHeader(profile: ProfileType): void {
  currentProfile = profile;
}

export class ApiError extends Error {
  status: number;
  data?: unknown;
  constructor(message: string, status: number, data?: unknown) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export async function apiFetch<T = unknown>(
  url: string,
  options: RequestInit & {skipJson?: boolean} = {},
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  headers.set('X-Profile-Type', currentProfile);
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const resp = await fetch(url, {
    ...options,
    headers,
  });

  if (!resp.ok) {
    let errBody: Record<string, unknown> = {};
    try {
      errBody = (await resp.json()) as Record<string, unknown>;
    } catch {
      // ignore non-json
    }
    throw new ApiError(
      String(errBody.error || `Erro HTTP ${resp.status}`),
      resp.status,
      errBody,
    );
  }

  if (options.skipJson) {
    return (await resp.blob()) as unknown as T;
  }
  return (await resp.json()) as T;
}

export async function apiDownload(url: string, filename: string, init: RequestInit = {}): Promise<void> {
  const blob = await apiFetch<Blob>(url, {...init, skipJson: true});
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(objUrl);
}

export function formatBRL(val: number | null | undefined): string {
  const n = Number(val || 0);
  return n.toLocaleString('pt-BR', {style: 'currency', currency: 'BRL'});
}

export function formatDateBR(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = iso.slice(0, 10);
  const m = d.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}
