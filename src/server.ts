// Servidor local: login EVE SSO, perfil y recomendador de anomalías.
// Solo escucha en 127.0.0.1 y no escribe nada en el juego.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  estimateShipPower,
  isPirateFaction,
  pirateFactionForRegion,
  recommendAnomalies,
  type AnomalyRecommendation,
  type FitModule,
  type FitVerdict,
  type PirateFaction,
  type ShipPower,
  type SpaceClass,
} from './anomalies.ts';
import {
  authUrl,
  consumeState,
  exchangeCode,
  getAccessToken,
  isSessionExpired,
  loadAuth,
  logout,
} from './auth.ts';
import { getCatalogFactor, resetCatalogFactor, setCatalogFactor } from './calibration.ts';
import { CORE_SCOPES, PORT, PUBLIC_DIR, REDIRECT_URI, SCOPES, env } from './env.ts';
import { flushCache, setTokenProvider, universeStatus } from './esi.ts';
import { forgetFit, importFitText, storedFits } from './fits.ts';
import { nearbySystems } from './nearby.ts';
import {
  collectProfile,
  fetchJournalRows,
  journalIncomeBetween,
  type Profile,
} from './profile.ts';
import {
  SessionError,
  activeSession,
  addTick,
  getSession,
  sessionPayload,
  startSession,
  stopSession,
} from './sessions.ts';
import { log } from './util.ts';

setTokenProvider(getAccessToken);

const PUBLIC = path.resolve(PUBLIC_DIR);
let profileCache: { at: number; profile: Profile } | null = null;

interface ShipOption {
  name: string;
  group: string;
  source: 'actual' | 'hangar';
  power: number;
  fitSource: string;
  fitSummary: string;
  tank: string;
  weapons: string;
  items: FitModule[];
}

function json(res: http.ServerResponse, status: number, body: unknown): void {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(data);
}

function html(res: http.ServerResponse, status: number, body: string): void {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(body);
}

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function harden(res: http.ServerResponse): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
}

/** El servidor es de esta máquina: Host/Origin locales y nada más. */
function guardLocal(req: http.IncomingMessage): void {
  const host = (req.headers.host ?? '').toLowerCase();
  const allowedHosts = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`, `[::1]:${PORT}`]);
  if (!allowedHosts.has(host)) throw new HttpError(403, `Host no permitido: ${host || '(ninguno)'}`);

  const mutating = req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH' || req.method === 'DELETE';
  const origin = req.headers.origin;
  if (mutating && origin) {
    const allowed = new Set([`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`, `http://[::1]:${PORT}`]);
    if (!allowed.has(origin.toLowerCase())) throw new HttpError(403, `Origin no permitido: ${origin}`);
  }
}

const MAX_BODY = 8 * 1024 * 1024;

async function readBody(req: http.IncomingMessage, limit = MAX_BODY): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    size += buf.length;
    if (size > limit) throw new HttpError(413, `Cuerpo demasiado grande (máx. ${Math.round(limit / 1024)} KB)`);
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

async function getProfile(force = false): Promise<Profile | null> {
  const auth = loadAuth();
  if (!auth?.characterId) return null;
  if (!force && profileCache && Date.now() - profileCache.at < 5 * 60_000) return profileCache.profile;
  const profile = await collectProfile(auth.characterId);
  profileCache = { at: Date.now(), profile };
  await flushCache();
  return profile;
}

/**
 * Mejor fit conocido para una nave:
 * - la nave actual usa los módulos montados que traen los assets;
 * - una nave del hangar usa el mejor fitting guardado en el juego;
 * - sin fit, se estima solo con el casco.
 */
function bestFit(profile: Profile, shipName: string, group: string, isCurrent: boolean): ShipOption {
  const candidates: Array<{ source: string; items: FitModule[] }> = [];
  if (isCurrent && profile.currentFit.length) {
    candidates.push({ source: 'montado ahora', items: profile.currentFit });
  }
  for (const fit of storedFits()) {
    if (fit.ship.toLowerCase() === shipName.toLowerCase() && fit.items.length) {
      candidates.push({ source: `fit importado «${fit.name}»`, items: fit.items });
    }
  }
  for (const fit of profile.fittings) {
    if (fit.ship.toLowerCase() === shipName.toLowerCase() && fit.items.length) {
      candidates.push({ source: `fitting «${fit.name}»`, items: fit.items });
    }
  }

  let best: { source: string; items: FitModule[]; power: ShipPower } | null = null;
  for (const c of candidates) {
    const power = estimateShipPower({ name: shipName, group, items: c.items });
    if (!best || power.power > best.power.power) best = { ...c, power };
  }
  if (!best) {
    const power = estimateShipPower({ name: shipName, group, items: [] });
    best = { source: 'sin fit guardado (solo casco)', items: [], power };
  }

  return {
    name: shipName,
    group,
    source: isCurrent ? 'actual' : 'hangar',
    power: best.power.power,
    fitSource: best.source,
    fitSummary: best.power.fit.summary,
    tank: best.power.fit.tank,
    weapons: best.power.fit.weapons,
    items: best.items,
  };
}

function shipOptions(profile: Profile): ShipOption[] {
  const out: ShipOption[] = [];
  const current = profile.ship?.name ?? null;
  if (current) {
    out.push(bestFit(profile, current, profile.ship?.group ?? '?', true));
  }
  for (const ship of profile.hangar.ships) {
    if (out.some((o) => o.name.toLowerCase() === ship.name.toLowerCase())) continue;
    out.push(bestFit(profile, ship.name, ship.group, false));
  }
  return out;
}

/** Elige la nave pedida; si estás en cápsula, la mejor nave del hangar. */
function selectShip(options: ShipOption[], currentName: string, requested: string | null): ShipOption {
  const wanted = (requested ?? '').trim().toLowerCase();
  const current = currentName.trim().toLowerCase();
  const notCapsule = options.filter((o) => !/^capsule$/i.test(o.name));
  const fallback =
    options.find((o) => o.name.toLowerCase() === current && !/^capsule$/i.test(o.name)) ??
    [...notCapsule].sort((a, b) => b.power - a.power)[0] ??
    options[0]!;
  return (wanted && options.find((o) => o.name.toLowerCase() === wanted)) || fallback;
}

interface ShipComparison {
  name: string;
  group: string;
  source: 'actual' | 'hangar';
  power: number;
  fitSource: string;
  best: AnomalyRecommendation | null;
}

/** Compara todas las naves del hangar con la mejor anomalía de cada una. */
function compareShips(options: ShipOption[], profile: Profile, iskFactor = 1): ShipComparison[] {
  const rank: Record<FitVerdict, number> = { yes: 2, tight: 1, no: 0 };
  return options
    .map((option) => {
      const reco = recommendAnomalies({
        security: profile.location.security,
        region: profile.location.region,
        power: option.power,
        shipName: option.name,
        shipTank: option.items.length ? option.tank : null,
        limit: 1,
        iskFactor,
      });
      return {
        name: option.name,
        group: option.group,
        source: option.source,
        power: option.power,
        fitSource: option.fitSource,
        best: reco.sites[0] ?? null,
      };
    })
    .sort(
      (a, b) =>
        rank[b.best?.fit ?? 'no'] - rank[a.best?.fit ?? 'no'] ||
        (b.best?.iskPerHour[1] ?? 0) - (a.best?.iskPerHour[1] ?? 0) ||
        b.power - a.power,
    );
}

async function recommendationPayload(profile: Profile, requestedShip: string | null) {
  const options = shipOptions(profile);
  const iskFactor = getCatalogFactor();
  if (!options.length) {
    return {
      system: {
        ...profile.location,
        faction: pirateFactionForRegion(profile.location.region),
      },
      ships: [],
      compare: [],
      ship: null,
      anomalies: [],
      calib: profile.journal,
      catalogFactor: iskFactor,
      note:
        'No encontré naves en tu hangar ni una nave activa. Necesitas el scope de assets y estar en una nave (no en una cápsula).',
      missingScopes: profile.missingScopes,
    };
  }

  const selected = selectShip(options, profile.ship?.name ?? '', requestedShip);
  const faction = pirateFactionForRegion(profile.location.region);
  const reco = recommendAnomalies({
    security: profile.location.security,
    region: profile.location.region,
    power: selected.power,
    shipName: selected.name,
    shipTank: selected.items.length ? selected.tank : null,
    iskFactor,
  });

  const notes = [reco.note];
  if (selected.fitSource.startsWith('sin fit guardado')) {
    notes.push('No encontré módulos para esta nave: la estimación usa solo el casco. Guarda un fit en el juego o importa un EFT.');
  }
  if (profile.missingScopes.length) {
    notes.push(`Faltan permisos: ${profile.missingScopes.join(', ')}.`);
  }

  return {
    system: {
      ...profile.location,
      faction,
      space: reco.space,
    },
    ships: options.map((o) => ({
      name: o.name,
      group: o.group,
      source: o.source,
      power: o.power,
      fitSource: o.fitSource,
    })),
    ship: {
      name: selected.name,
      group: selected.group,
      source: selected.source,
      power: selected.power,
      fitSource: selected.fitSource,
      fitSummary: selected.fitSummary,
      tank: selected.tank,
      weapons: selected.weapons,
      modules: selected.items.length,
    },
    anomalies: reco.sites,
    compare: compareShips(options, profile, iskFactor),
    calib: profile.journal,
    catalogFactor: iskFactor,
    note: notes.join(' '),
    missingScopes: profile.missingScopes,
  };
}

/** Resumen para la UI: no hace falta mandar todos los módulos al navegador. */
function fitSummary() {
  return storedFits().map((f) => ({
    ship: f.ship,
    name: f.name,
    modules: f.items.length,
    importedAt: f.importedAt,
  }));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
  const route = url.pathname;
  harden(res);

  try {
    guardLocal(req);

    if (route === '/' || route === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(fs.readFileSync(path.join(PUBLIC, 'index.html')));
      return;
    }

    if (route.startsWith('/assets/')) {
      const file = path.resolve(PUBLIC, `.${route}`);
      const rel = path.relative(PUBLIC, file);
      if (rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(file)) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream' });
      res.end(fs.readFileSync(file));
      return;
    }

    if (route === '/auth/login') {
      const scopeSet = url.searchParams.get('core') === '1' ? CORE_SCOPES : SCOPES;
      res.writeHead(302, { Location: authUrl(scopeSet) });
      res.end();
      return;
    }

    if (route === '/callback') {
      const error = url.searchParams.get('error');
      const code = url.searchParams.get('code');
      const state = url.searchParams.get('state');
      if (error) {
        html(
          res,
          400,
          `<!doctype html><meta charset="utf-8"><body style="font-family:system-ui;background:#0b0e14;color:#dfe7f3;padding:40px">
          <h1>EVE rechazó el login: ${error}</h1>
          <p>${url.searchParams.get('error_description') ?? ''}</p>
          <p>Si es <code>invalid_scope</code>, activa los scopes en
          <a style="color:#4b9cf0" href="https://developers.eveonline.com/applications">developers.eveonline.com</a>
          o entra con el set mínimo:</p><p><a style="color:#4b9cf0" href="/auth/login?core=1">Entrar con scopes básicos</a></p></body>`,
        );
        return;
      }
      if (!code || !consumeState(state)) {
        html(res, 400, '<p>Callback inválido. <a href="/auth/login">Reintentar</a></p>');
        return;
      }
      const store = await exchangeCode(code, SCOPES);
      profileCache = null;
      log(`login ok: ${store.characterName}`);
      res.writeHead(302, { Location: '/' });
      res.end();
      return;
    }

    if (route === '/api/status') {
      const auth = loadAuth();
      return json(res, 200, {
        configured: Boolean(env.EVE_CLIENT_ID && env.EVE_CLIENT_SECRET),
        loggedIn: Boolean(auth?.characterId),
        sessionExpired: isSessionExpired(),
        character: auth?.characterId ? { id: auth.characterId, name: auth.characterName } : null,
        scopes: auth?.scopes ? auth.scopes.split(' ') : [],
        porthint: `Añade ${REDIRECT_URI} como Callback URL en developers.eveonline.com`,
        catalogFactor: getCatalogFactor(),
        donate: {
          url: env.DONATE_URL || '',
          label: env.DONATE_LABEL || 'Invítame una cerveza',
        },
        universe: await universeStatus(),
      });
    }

    if (route === '/api/logout' && req.method === 'POST') {
      logout();
      profileCache = null;
      return json(res, 200, { ok: true });
    }

    if (route === '/api/profile') {
      const force = url.searchParams.get('force') === '1';
      const profile = await getProfile(force);
      if (!profile) return json(res, 401, { error: 'No hay sesión. Entra con EVE.' });
      return json(res, 200, profile);
    }

    if (route === '/api/anomalies') {
      const force = url.searchParams.get('force') === '1';
      const profile = await getProfile(force);
      if (!profile) return json(res, 401, { error: 'No hay sesión. Entra con EVE.' });
      const ship = url.searchParams.get('ship');
      return json(res, 200, await recommendationPayload(profile, ship));
    }

    if (route === '/api/nearby') {
      const force = url.searchParams.get('force') === '1';
      const profile = await getProfile(force);
      if (!profile) return json(res, 401, { error: 'No hay sesión. Entra con EVE.' });
      const options = shipOptions(profile);
      if (!options.length) return json(res, 200, { ship: null, nearby: [], filters: {} });

      const selected = selectShip(options, profile.ship?.name ?? '', url.searchParams.get('ship'));
      const rawHops = Number(url.searchParams.get('hops') ?? 3);
      const hops = Number.isFinite(rawHops) ? Math.min(5, Math.max(2, Math.round(rawHops))) : 3;
      const rawSpace = url.searchParams.get('space');
      const space: SpaceClass | null =
        rawSpace === 'high' || rawSpace === 'low' || rawSpace === 'null' ? rawSpace : null;
      const rawFaction = url.searchParams.get('faction');
      const faction: PirateFaction | null = isPirateFaction(rawFaction) ? rawFaction : null;
      const iskFactor = getCatalogFactor();

      let nearby: Awaited<ReturnType<typeof nearbySystems>> = [];
      if (profile.location.systemId) {
        try {
          nearby = await nearbySystems({
            systemId: profile.location.systemId,
            power: selected.power,
            shipName: selected.name,
            shipTank: selected.items.length ? selected.tank : null,
            hops,
            maxSystems: 60,
            space,
            faction,
            iskFactor,
          });
        } catch (err) {
          log(`sistemas cercanos: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      return json(res, 200, {
        ship: { name: selected.name, power: selected.power, group: selected.group },
        nearby,
        filters: { hops, space, faction },
        catalogFactor: iskFactor,
      });
    }

    if (route === '/api/sessions' && req.method === 'GET') {
      if (!loadAuth()?.characterId) return json(res, 401, { error: 'No hay sesión. Entra con EVE.' });
      return json(res, 200, { ...sessionPayload(), catalogFactor: getCatalogFactor() });
    }

    if (route === '/api/calibration/apply' && req.method === 'POST') {
      if (!loadAuth()?.characterId) return json(res, 401, { error: 'No hay sesión. Entra con EVE.' });
      const body = await readBody(req);
      const payload = sessionPayload();
      let factor = Number(body.factor);
      if (!Number.isFinite(factor) || factor <= 0) {
        if (!payload.calibration.samples || payload.calibration.factor === null) {
          return json(res, 400, { error: 'Todavía no hay sesiones con journal para calcular un factor.' });
        }
        factor = payload.calibration.factor;
      }
      const applied = setCatalogFactor(factor);
      return json(res, 200, { factor: applied, catalogFactor: applied, ...payload });
    }

    if (route === '/api/calibration/reset' && req.method === 'POST') {
      if (!loadAuth()?.characterId) return json(res, 401, { error: 'No hay sesión. Entra con EVE.' });
      const factor = resetCatalogFactor();
      return json(res, 200, { factor, catalogFactor: factor, ...sessionPayload() });
    }

    if (route === '/api/sessions/start' && req.method === 'POST') {
      const profile = await getProfile();
      if (!profile) return json(res, 401, { error: 'No hay sesión. Entra con EVE.' });
      const body = await readBody(req);
      const wantedShip = String(body.ship ?? '').trim();
      const anomalyId = String(body.anomalyId ?? '').trim();
      const anomalyName = String(body.anomaly ?? '').trim();
      const options = shipOptions(profile);
      if (!wantedShip) return json(res, 400, { error: 'Falta la nave de la sesión.' });
      const selected = options.find((o) => o.name.toLowerCase() === wantedShip.toLowerCase());
      if (!selected) return json(res, 400, { error: `La nave «${wantedShip}» no está en tu hangar.` });

      const reco = recommendAnomalies({
        security: profile.location.security,
        region: profile.location.region,
        power: selected.power,
        shipName: selected.name,
        shipTank: selected.items.length ? selected.tank : null,
      });
      const anomaly = reco.sites.find(
        (a) => (anomalyId && a.id === anomalyId) || (anomalyName && a.name === anomalyName),
      );
      if (!anomaly) {
        return json(res, 400, {
          error: 'Esa anomalía no está disponible para la nave y el sistema actuales.',
        });
      }

      const session = startSession({
        ship: selected.name,
        system: profile.location.system ?? '—',
        systemId: profile.location.systemId,
        security: profile.location.security,
        anomaly: anomaly.name,
        // Guardamos la estimación base (sin factor) para que la calibración no
        // se realimente con sus propias correcciones.
        expectedIskPerHour: anomaly.iskPerHour[1],
      });
      return json(res, 200, { session, catalogFactor: getCatalogFactor(), ...sessionPayload() });
    }

    if (route === '/api/sessions/tick' && req.method === 'POST') {
      if (!loadAuth()?.characterId) return json(res, 401, { error: 'No hay sesión. Entra con EVE.' });
      const body = await readBody(req);
      const id = typeof body.id === 'string' ? body.id : null;
      return json(res, 200, { session: addTick(id), catalogFactor: getCatalogFactor(), ...sessionPayload() });
    }

    if (route === '/api/sessions/stop' && req.method === 'POST') {
      if (!loadAuth()?.characterId) return json(res, 401, { error: 'No hay sesión. Entra con EVE.' });
      const body = await readBody(req);
      const id = typeof body.id === 'string' ? body.id : null;
      const target = id ? getSession(id) : activeSession();
      if (!target) return json(res, 400, { error: 'No hay una sesión activa que terminar.' });
      if (target.endedAt) return json(res, 400, { error: 'Esa sesión ya estaba terminada.' });

      let journal: { income: number; bounty: number; ess: number; entries: number } | null = null;
      const auth = loadAuth();
      if (auth?.characterId) {
        try {
          const rows = await fetchJournalRows(auth.characterId);
          journal = journalIncomeBetween(rows, Date.parse(target.startedAt), Date.now());
        } catch (err) {
          log(`journal de sesión: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      const session = stopSession(target.id, journal);
      return json(res, 200, { session, catalogFactor: getCatalogFactor(), ...sessionPayload() });
    }

    if (route === '/api/fits' && (req.method === 'GET' || req.method === 'POST')) {
      if (req.method === 'POST') {
        const body = await readBody(req);
        const { added } = importFitText(String(body.text ?? ''));
        if (!added.length) {
          return json(res, 400, {
            error:
              'No se reconoció ningún fit. Pega el texto copiado en el juego (empieza por «[Nave, Fit]») o el XML exportado.',
          });
        }
        log(`fits importados: ${added.map((f) => `${f.ship} «${f.name}»`).join(', ')}`);
        return json(res, 200, { added: added.length, fits: fitSummary() });
      }
      return json(res, 200, { fits: fitSummary() });
    }

    if (route === '/api/fits/delete' && req.method === 'POST') {
      const body = await readBody(req);
      const ship = String(body.ship ?? '');
      const name = String(body.name ?? '');
      if (!ship) return json(res, 400, { error: 'Falta la nave del fit que quieres olvidar.' });
      forgetFit(ship, name);
      return json(res, 200, { fits: fitSummary() });
    }

    json(res, 404, { error: 'ruta no encontrada' });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const status = err instanceof HttpError ? err.status : err instanceof SessionError ? err.status : 500;
    if (status >= 500) log(`ERROR ${route}: ${message}`);
    json(res, status, { error: message });
  }
});

const missing = ['EVE_CLIENT_ID', 'EVE_CLIENT_SECRET'].filter((k) => !env[k]);
if (missing.length) log(`faltan variables: ${missing.join(', ')}. Rellena .env (mira .env.example).`);

server.listen(PORT, '127.0.0.1', () => {
  log(`escuchando en http://localhost:${PORT} (solo esta máquina)`);
  log(`callback SSO esperado: ${REDIRECT_URI}`);
});

process.on('SIGINT', async () => {
  await flushCache();
  process.exit(0);
});
