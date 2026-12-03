// Cliente ESI: caché en disco con ETag/304, reintentos y token opcional.
import { dataFile, log, readJson, sleep, writeJson } from './util.ts';

const BASE = 'https://esi.evetech.net/latest';
const UA = 'eve-ratting/0.1 (personal anomaly advisor)';

export class EsiAuthError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export class EsiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

interface CacheEntry {
  etag?: string;
  at: number;
  body: string;
}

const CACHE_FILE = dataFile('esi-cache.json');
const cache = readJson<Record<string, CacheEntry>>(CACHE_FILE, {});
let flushTimer: NodeJS.Timeout | null = null;

function scheduleFlush(): void {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    try {
      writeJson(CACHE_FILE, cache);
    } catch {
      /* caché es descartable */
    }
  }, 1500);
}

export type TokenProvider = () => Promise<string | null>;
let tokenProvider: TokenProvider | null = null;
export function setTokenProvider(fn: TokenProvider): void {
  tokenProvider = fn;
}

export interface GetOpts {
  auth?: boolean;
  ttl?: number;
  query?: Record<string, string | number | boolean | undefined>;
}

function buildUrl(endpoint: string, query?: GetOpts['query']): string {
  const url = new URL(BASE + endpoint);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined) url.searchParams.set(k, String(v));
    }
  }
  return url.toString();
}

async function request(
  method: 'GET' | 'POST',
  endpoint: string,
  { auth = false, ttl = 300, query }: GetOpts,
  body?: unknown,
): Promise<{ status: number; text: string }> {
  const url = buildUrl(endpoint, query);
  const key = `${method} ${url}${auth ? ' (auth)' : ''}`;
  const cached = cache[key];
  const fresh = cached && Date.now() - cached.at < ttl * 1000 && (method === 'GET' || cached.body !== '');

  if (method === 'GET' && fresh && cached) return { status: 200, text: cached.body };

  let token: string | null = null;
  if (auth) {
    token = tokenProvider ? await tokenProvider() : null;
    if (!token) throw new EsiAuthError(401, 'Sin token: hace falta iniciar sesión con EVE');
  }

  let attempt = 0;
  for (;;) {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': UA,
      'X-Compatibility-Date': '2025-08-26',
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (method === 'POST') headers['Content-Type'] = 'application/json';
    if (method === 'GET' && cached?.etag) headers['If-None-Match'] = cached.etag;

    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        // Socket colgado: sin techo, /api/status se quedaría pegado para siempre.
        signal: AbortSignal.timeout(30_000),
      });
    } catch (err) {
      attempt += 1;
      if (attempt > 3) throw new EsiError(0, `ESI red: ${String(err)}`);
      await sleep(600 * attempt);
      continue;
    }

    if (res.status === 304 && cached) {
      cached.at = Date.now();
      scheduleFlush();
      return { status: 200, text: cached.body };
    }

    if (res.status === 420 || res.status === 429 || res.status >= 500) {
      attempt += 1;
      if (attempt > 3) throw new EsiError(res.status, `ESI ${res.status} en ${endpoint}`);
      await sleep(Math.min(1000 * 2 ** attempt, 12000));
      continue;
    }

    if (res.status === 401 || res.status === 403) {
      throw new EsiAuthError(res.status, `Sin permiso (${res.status}) en ${endpoint}`);
    }

    if (!res.ok) {
      throw new EsiError(res.status, `ESI ${res.status} en ${endpoint}: ${(await res.text()).slice(0, 200)}`);
    }

    const text = await res.text();
    if (method === 'GET') {
      cache[key] = { etag: res.headers.get('etag') ?? undefined, at: Date.now(), body: text };
      scheduleFlush();
    }
    return { status: res.status, text };
  }
}

export async function getJson<T>(endpoint: string, opts: GetOpts = {}): Promise<T> {
  const { text } = await request('GET', endpoint, opts);
  return JSON.parse(text) as T;
}

export async function postJson<T>(endpoint: string, body: unknown, opts: GetOpts = {}): Promise<T> {
  const { text } = await request('POST', endpoint, opts, body);
  return JSON.parse(text) as T;
}

/**
 * Una sola página de un endpoint paginado, con el total de páginas que declara
 * ESI (`x-pages`). Sirve para recorrer un journal hacia delante o hacia atrás
 * sin descargar entero un historial de años.
 */
export async function getPage<T>(
  endpoint: string,
  page: number,
  opts: GetOpts = {},
): Promise<{ items: T[]; pages: number }> {
  const url = buildUrl(endpoint, { ...opts.query, page });
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': UA,
    'X-Compatibility-Date': '2025-08-26',
  };
  if (opts.auth) {
    const token = tokenProvider ? await tokenProvider() : null;
    if (!token) throw new EsiAuthError(401, 'Sin token: hace falta iniciar sesión con EVE');
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
  if (res.status === 401 || res.status === 403) {
    throw new EsiAuthError(res.status, `Sin permiso (${res.status}) en ${endpoint}`);
  }
  if (!res.ok) throw new EsiError(res.status, `ESI ${res.status} en ${endpoint}`);
  return { items: (await res.json()) as T[], pages: Math.max(1, Number(res.headers.get('x-pages') ?? 1)) };
}

export async function getAllPages<T>(endpoint: string, opts: GetOpts = {}): Promise<T[]> {
  const url = buildUrl(endpoint, { ...opts.query, page: 1 });
  const first = await fetch(url, {
    headers: {
      Accept: 'application/json',
      'User-Agent': UA,
      'X-Compatibility-Date': '2025-08-26',
      ...(opts.auth && tokenProvider ? { Authorization: `Bearer ${await tokenProvider()}` } : {}),
    },
    signal: AbortSignal.timeout(30_000),
  });
  if (first.status === 401 || first.status === 403) {
    throw new EsiAuthError(first.status, `Sin permiso (${first.status}) en ${endpoint}`);
  }
  if (!first.ok) throw new EsiError(first.status, `ESI ${first.status} en ${endpoint}`);
  const pages = Number(first.headers.get('x-pages') ?? 1);
  const all = (await first.json()) as T[];
  for (let p = 2; p <= pages; p += 1) {
    await sleep(60);
    all.push(...(await getJson<T[]>(endpoint, { ...opts, query: { ...opts.query, page: p } })));
  }
  return all;
}

/** Resuelve IDs → nombres en tandas de 1000 (necesita token o no, según ids). */
export async function resolveNames(ids: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  const unique = [...new Set(ids.filter((id) => Number.isFinite(id)))];
  for (let i = 0; i < unique.length; i += 1000) {
    const batch = unique.slice(i, i + 1000);
    if (!batch.length) continue;
    try {
      const res = await postJson<Array<{ id: number; name: string }>>('/universe/names/', batch, {
        auth: true,
        ttl: 0,
      });
      for (const r of res) out.set(r.id, r.name);
    } catch {
      // /universe/names exige POST autenticado; si falla seguimos con nombres genéricos
    }
  }
  return out;
}

export interface UniverseStatus {
  /** Jugadores conectados ahora mismo. */
  players: number | null;
  server_version: string | null;
  server_down: boolean;
  downtime_start: string | null;
  downtime_end: string | null;
}

/** Último fallo de /status: evita repetir los reintentos de ESI en cada poll. */
let universeFailedAt = 0;

/**
 * Estado del universo (jugadores online y horario de mantenimiento).
 * Cacheado 5 min; si falla, se reintenta como mucho cada 30 s — `/api/status`
 * se consulta cada 3 s mientras corre un análisis y no puede heredar los
 * reintentos de ESI (hasta 14 s por llamada).
 * Devuelve null si ESI no contesta; el front no pinta nada en ese caso.
 */
export async function universeStatus(): Promise<UniverseStatus | null> {
  if (Date.now() - universeFailedAt < 30_000) return null;
  try {
    const raw = (await getJson<Record<string, unknown>>('/status/', { ttl: 300 })) ?? {};
    if (typeof raw !== 'object') return null;
    const num = (v: unknown): number | null => (Number.isFinite(Number(v)) ? Number(v) : null);
    const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
    return {
      players: num(raw.players),
      server_version: str(raw.server_version),
      server_down: Boolean(raw.server_down),
      downtime_start: str(raw.downtime_start),
      downtime_end: str(raw.downtime_end),
    };
  } catch (err) {
    universeFailedAt = Date.now();
    log(`universo: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

export async function flushCache(): Promise<void> {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
  writeJson(CACHE_FILE, cache);
}
