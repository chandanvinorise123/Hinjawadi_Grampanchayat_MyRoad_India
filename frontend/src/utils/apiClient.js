export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL.trim().replace(/\/+$/, "");

const REQUEST_TIMEOUT_MS = 30_000;
const UPLOAD_TIMEOUT_MS = 120_000;

export function apiFetch(path, options = {}) {
  const headers = new Headers(options.headers);
  if (!headers.has("Accept")) headers.set("Accept", "application/json");

  const timeout = AbortSignal.timeout(
    options.body instanceof FormData ? UPLOAD_TIMEOUT_MS : REQUEST_TIMEOUT_MS
  );
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;

  return fetch(`${API_BASE_URL}${path}`, { ...options, headers, signal });
}
