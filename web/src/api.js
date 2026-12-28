// Talks to the hub. The admin unlock token is kept for this browser tab only.
const KEY = 'pulse-hub-admin';

export const adminToken = {
  get: () => sessionStorage.getItem(KEY),
  set: (t) => (t ? sessionStorage.setItem(KEY, t) : sessionStorage.removeItem(KEY)),
};

// Someone who opened their private link: {id, token}. Also for this browser tab only.
const ME = 'pulse-hub-me';
export const me = {
  get: () => JSON.parse(sessionStorage.getItem(ME) ?? 'null'),
  set: (v) => (v ? sessionStorage.setItem(ME, JSON.stringify(v)) : sessionStorage.removeItem(ME)),
};

export class ApiError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export async function api(path, { method = 'GET', body, token = adminToken.get() } = {}) {
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`/api/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && token && token === adminToken.get()) adminToken.set(null);
    if (res.status === 401 && token && token === me.get()?.token) me.set(null);
    throw new ApiError(res.status, data.error || `The hub answered ${res.status}.`, data.details);
  }
  return data;
}
