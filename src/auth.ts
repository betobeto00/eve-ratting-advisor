// Login EVE SSO (Authorization Code) + refresh token guardado cifrado en disco.
import crypto from 'node:crypto';
import { CORE_SCOPES, REDIRECT_URI, SCOPES, env } from './env.ts';
import { dataFile, log, readJson, writeJson } from './util.ts';

const AUTHORIZE_URL = 'https://login.eveonline.com/v2/oauth/authorize';
const TOKEN_URL = 'https://login.eveonline.com/v2/oauth/token';
const VERIFY_URL = 'https://login.eveonline.com/oauth/verify';

export interface AuthStore {
  characterId: number;
  characterName: string;
  scopes: string;
  token: string;
  updatedAt: number;
  scopeSet: string;
}

const AUTH_FILE = dataFile('auth.json');

let cachedAccess: { token: string; expiresAt: number } | null = null;
const pendingStates = new Map<string, number>();

/**
 * Sesión caducada: el refresh token ya no lo acepta CCP (o está corrupto).
 * Activo, `getAccessToken` deja de llamar a la red y el front puede avisar
 * de que hay que volver a entrar. Se apaga al hacer login o logout.
 */
let sessionExpired = false;

/** Un solo refresh en vuelo: 22 llamadas ESI en paralelo comparten el mismo. */
let refreshInFlight: Promise<string | null> | null = null;
/** Evita repetir el aviso de fallo de refresh en cada petición. */
let refreshWarnedAt = 0;

/** true si la sesión SSO ya no sirve y hace falta volver a entrar. */
export function isSessionExpired(): boolean {
  return sessionExpired;
}

function warnRefresh(msg: string): void {
  if (Date.now() - refreshWarnedAt < 30_000) return;
  refreshWarnedAt = Date.now();
  log(msg);
}

function key(): Buffer {
  const raw = env.RATTING_KEY || env.EVE_CLIENT_SECRET || 'eve-ratting';
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, 'hex');
  return crypto.createHash('sha256').update(raw).digest();
}

function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return `${iv.toString('base64')}.${c.getAuthTag().toString('base64')}.${data.toString('base64')}`;
}

function decrypt(payload: string): string {
  const [iv, tag, data] = payload.split('.');
  if (!iv || !tag || !data) throw new Error('token local corrupto');
  const d = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
}

export function loadAuth(): AuthStore | null {
  return readJson<AuthStore | null>(AUTH_FILE, null);
}

export function saveAuth(store: AuthStore): void {
  writeJson(AUTH_FILE, store);
}

export function logout(): void {
  cachedAccess = null;
  sessionExpired = false;
  saveAuth({ characterId: 0, characterName: '', scopes: '', token: '', updatedAt: 0, scopeSet: '' });
}

function state(): string {
  const s = crypto.randomBytes(16).toString('hex');
  pendingStates.set(s, Date.now());
  for (const [k, v] of pendingStates) if (Date.now() - v > 600_000) pendingStates.delete(k);
  return s;
}

export function consumeState(s: string | null): boolean {
  if (!s || !pendingStates.has(s)) return false;
  pendingStates.delete(s);
  return true;
}

export function authUrl(scopeSet = SCOPES): string {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: env.EVE_CLIENT_ID ?? '',
    redirect_uri: REDIRECT_URI,
    scope: scopeSet,
    state: state(),
  });
  return `${AUTHORIZE_URL}?${params.toString()}`;
}

interface TokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}

/** Error del endpoint de token: `invalidGrant` marca refresh token muerto. */
class SsoTokenError extends Error {
  status: number;
  invalidGrant: boolean;
  constructor(status: number, body: string) {
    super(`SSO ${status}: ${body.slice(0, 300)}`);
    this.status = status;
    this.invalidGrant = status === 400 && body.includes('invalid_grant');
  }
}

interface VerifyResponse {
  CharacterID: number;
  CharacterName: string;
  Scopes: string;
}

function basic(): string {
  return Buffer.from(`${env.EVE_CLIENT_ID ?? ''}:${env.EVE_CLIENT_SECRET ?? ''}`).toString('base64');
}

async function tokenRequest(body: URLSearchParams): Promise<TokenResponse> {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basic()}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': 'eve-ratting/0.1',
    },
    body,
  });
  if (!res.ok) throw new SsoTokenError(res.status, await res.text());
  return (await res.json()) as TokenResponse;
}

async function verify(accessToken: string): Promise<VerifyResponse> {
  const res = await fetch(VERIFY_URL, {
    headers: { Authorization: `Bearer ${accessToken}`, 'User-Agent': 'eve-ratting/0.1' },
  });
  if (!res.ok) throw new Error(`SSO verify ${res.status}`);
  return (await res.json()) as VerifyResponse;
}

export async function exchangeCode(code: string, scopeSet: string): Promise<AuthStore> {
  const tokens = await tokenRequest(new URLSearchParams({ grant_type: 'authorization_code', code }));
  const info = await verify(tokens.access_token);
  const store: AuthStore = {
    characterId: info.CharacterID,
    characterName: info.CharacterName,
    scopes: info.Scopes,
    scopeSet,
    token: encrypt(tokens.refresh_token),
    updatedAt: Date.now(),
  };
  saveAuth(store);
  cachedAccess = { token: tokens.access_token, expiresAt: Date.now() + (tokens.expires_in - 60) * 1000 };
  sessionExpired = false;
  return store;
}

/** Hacia dentro: un solo refresh compartido por todas las llamadas en paralelo. */
async function refreshAccessToken(): Promise<string | null> {
  const store = loadAuth();
  if (!store || !store.token) return null;

  let refreshToken: string;
  try {
    refreshToken = decrypt(store.token);
  } catch {
    sessionExpired = true;
    warnRefresh('Sesión EVE: token local ilegible. Entra de nuevo en /auth/login');
    return null;
  }

  try {
    const tokens = await tokenRequest(
      new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }),
    );
    saveAuth({ ...store, token: encrypt(tokens.refresh_token), updatedAt: Date.now() });
    cachedAccess = { token: tokens.access_token, expiresAt: Date.now() + (tokens.expires_in - 60) * 1000 };
    return tokens.access_token;
  } catch (err) {
    if (err instanceof SsoTokenError && err.invalidGrant) {
      sessionExpired = true;
      warnRefresh('Sesión EVE caducada (refresh token inválido). Entra de nuevo en /auth/login');
      return null;
    }
    warnRefresh(`Sesión EVE: no se pudo refrescar el token (${err instanceof Error ? err.message : err})`);
    return null;
  }
}

/** Devuelve un access token válido, refrescando si hace falta. */
export async function getAccessToken(): Promise<string | null> {
  if (cachedAccess && cachedAccess.expiresAt > Date.now()) return cachedAccess.token;
  // Sesión muerta: sin salidas a red; el front la remarca vía /api/status.
  if (sessionExpired) return null;
  // Todas las llamadas en paralelo esperan el MISMO refresh.
  if (!refreshInFlight) {
    refreshInFlight = refreshAccessToken().finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

export function fallbackScopes(): string {
  return CORE_SCOPES;
}
