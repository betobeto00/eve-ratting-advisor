// Sesiones de ratting: inicio/fin, ticks de 20 minutos e ISK/h real por nave.
// El ingreso real sale del wallet journal entre startedAt y endedAt; si no hay
// datos (scope, retraso de ESI o sesión sin terminar), se muestra solo el estimado.
import { spaceClass, type SpaceClass } from './anomalies.ts';
import { dataFile, readJson, writeJson } from './util.ts';

export interface RattingSession {
  id: string;
  ship: string;
  system: string;
  systemId?: number | null;
  /** Seguridad del sistema al empezar; sirve para calibrar por seguridad. */
  security?: number | null;
  anomaly: string;
  expectedIskPerHour: number | null;
  startedAt: string;
  endedAt: string | null;
  /** Instantes en los que el jugador marca un tick de bounty (20 min). */
  ticks: string[];
  /** Ingreso de ratting del journal dentro de la ventana; null si no se pudo leer. */
  journalIncome: number | null;
  journalBounty: number;
  journalEss: number;
  journalEntries: number;
}

export interface SessionView extends RattingSession {
  durationHours: number;
  tickHours: number;
  journalIskPerHour: number | null;
  estimatedIsk: number | null;
}

export interface ShipSessionStats {
  ship: string;
  sessions: number;
  hours: number;
  ticks: number;
  journalIncome: number;
  journalIskPerHour: number | null;
  estimatedIskPerHour: number | null;
  bestIskPerHour: number | null;
}

export interface AnomalyCalibration {
  anomaly: string;
  sessions: number;
  hours: number;
  realIsk: number;
  expectedIsk: number;
  realIskPerHour: number | null;
  expectedIskPerHour: number | null;
  /** real / estimado. <1 significa que el catálogo estima de más. */
  factor: number | null;
}

export interface SystemCalibration {
  system: string;
  security: number | null;
  space: SpaceClass | 'unknown';
  sessions: number;
  hours: number;
  realIsk: number;
  expectedIsk: number;
  realIskPerHour: number | null;
  expectedIskPerHour: number | null;
  factor: number | null;
}

export interface SecurityCalibration {
  space: SpaceClass | 'unknown';
  sessions: number;
  hours: number;
  realIsk: number;
  expectedIsk: number;
  realIskPerHour: number | null;
  expectedIskPerHour: number | null;
  factor: number | null;
}

export interface CalibrationPoint {
  id: string;
  startedAt: string;
  ship: string;
  system: string;
  anomaly: string;
  realIskPerHour: number | null;
  expectedIskPerHour: number | null;
  factor: number | null;
  /** Factor acumulado desde la primera sesión usable. */
  cumulativeFactor: number | null;
}

export interface SessionCalibration {
  samples: number;
  hours: number;
  realIsk: number;
  expectedIsk: number;
  realIskPerHour: number | null;
  expectedIskPerHour: number | null;
  factor: number | null;
  byAnomaly: AnomalyCalibration[];
  bySystem: SystemCalibration[];
  bySecurity: SecurityCalibration[];
  evolution: CalibrationPoint[];
}

export interface SessionPayload {
  active: SessionView | null;
  sessions: SessionView[];
  byShip: ShipSessionStats[];
  calibration: SessionCalibration;
}

const FILE = 'sessions.json';

export class SessionError extends Error {
  status = 400;
}

const hoursBetween = (from: string, to: string): number => {
  const ms = Date.parse(to) - Date.parse(from);
  return Number.isFinite(ms) && ms > 0 ? ms / 3_600_000 : 0;
};

export function viewSession(s: RattingSession, now = Date.now()): SessionView {
  const end = s.endedAt ?? new Date(now).toISOString();
  const durationHours = hoursBetween(s.startedAt, end);
  const journalIskPerHour =
    s.journalIncome !== null && durationHours > 0 ? s.journalIncome / durationHours : null;
  return {
    ...s,
    durationHours: Math.round(durationHours * 100) / 100,
    tickHours: Math.round((s.ticks.length / 3) * 100) / 100,
    journalIskPerHour:
      journalIskPerHour === null ? null : Math.round(journalIskPerHour),
    estimatedIsk:
      s.expectedIskPerHour === null ? null : Math.round(s.expectedIskPerHour * durationHours),
  };
}

function load(): RattingSession[] {
  const raw = readJson<RattingSession[]>(dataFile(FILE), []);
  return Array.isArray(raw)
    ? raw.filter((s) => s && typeof s.id === 'string' && typeof s.startedAt === 'string')
    : [];
}

function save(sessions: RattingSession[]): void {
  writeJson(dataFile(FILE), sessions);
}

export function listSessions(): SessionView[] {
  const now = Date.now();
  return load()
    .slice()
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
    .slice(0, 100)
    .map((s) => viewSession(s, now));
}

export function getSession(id: string): SessionView | null {
  const found = load().find((s) => s.id === id);
  return found ? viewSession(found) : null;
}

export function activeSession(): SessionView | null {
  const found = load().find((s) => !s.endedAt);
  return found ? viewSession(found) : null;
}

export function startSession(input: {
  ship: string;
  system: string;
  systemId?: number | null;
  security?: number | null;
  anomaly: string;
  expectedIskPerHour?: number | null;
}): SessionView {
  const sessions = load();
  if (sessions.some((s) => !s.endedAt)) {
    throw new SessionError('Ya hay una sesión activa. Termínala antes de empezar otra.');
  }
  const expected = Number(input.expectedIskPerHour);
  const session: RattingSession = {
    id: crypto.randomUUID(),
    ship: input.ship.trim(),
    system: input.system.trim(),
    systemId: typeof input.systemId === 'number' ? input.systemId : null,
    security: typeof input.security === 'number' ? input.security : null,
    anomaly: input.anomaly.trim(),
    expectedIskPerHour: Number.isFinite(expected) && expected > 0 ? expected : null,
    startedAt: new Date().toISOString(),
    endedAt: null,
    ticks: [],
    journalIncome: null,
    journalBounty: 0,
    journalEss: 0,
    journalEntries: 0,
  };
  if (!session.ship || !session.anomaly) throw new SessionError('Falta la nave o la anomalía.');
  sessions.push(session);
  save(sessions);
  return viewSession(session);
}

export function addTick(id?: string | null): SessionView {
  const sessions = load();
  const target = id
    ? sessions.find((s) => s.id === id)
    : sessions.find((s) => !s.endedAt);
  if (!target) throw new SessionError('No hay una sesión activa para marcar el tick.');
  if (target.endedAt) throw new SessionError('Esa sesión ya está terminada.');
  target.ticks.push(new Date().toISOString());
  save(sessions);
  return viewSession(target);
}

export function stopSession(
  id: string | null | undefined,
  journal?: { income: number; bounty: number; ess: number; entries: number } | null,
): SessionView {
  const sessions = load();
  const target = id
    ? sessions.find((s) => s.id === id)
    : sessions.find((s) => !s.endedAt);
  if (!target) throw new SessionError('No hay una sesión activa que terminar.');
  if (target.endedAt) throw new SessionError('Esa sesión ya estaba terminada.');
  target.endedAt = new Date().toISOString();
  if (journal) {
    target.journalIncome = Math.round(journal.income);
    target.journalBounty = Math.round(journal.bounty);
    target.journalEss = Math.round(journal.ess);
    target.journalEntries = journal.entries;
  }
  save(sessions);
  return viewSession(target);
}

/** Agrega las sesiones por nave para comparar el ISK/h real de cada una. */
export function statsByShip(sessions: SessionView[]): ShipSessionStats[] {
  const map = new Map<
    string,
    {
      ship: string;
      sessions: number;
      hours: number;
      ticks: number;
      journalIncome: number;
      journalHours: number;
      estimatedIsk: number;
      estimatedHours: number;
      bestIskPerHour: number | null;
    }
  >();

  for (const s of sessions) {
    if (!s.endedAt) continue;
    const key = s.ship.toLowerCase();
    const cur =
      map.get(key) ??
      {
        ship: s.ship,
        sessions: 0,
        hours: 0,
        ticks: 0,
        journalIncome: 0,
        journalHours: 0,
        estimatedIsk: 0,
        estimatedHours: 0,
        bestIskPerHour: null,
      };
    cur.sessions += 1;
    cur.hours += s.durationHours;
    cur.ticks += s.ticks.length;
    if (s.journalIncome !== null) {
      cur.journalIncome += s.journalIncome;
      cur.journalHours += s.durationHours;
      if (s.journalIskPerHour !== null) {
        cur.bestIskPerHour =
          cur.bestIskPerHour === null ? s.journalIskPerHour : Math.max(cur.bestIskPerHour, s.journalIskPerHour);
      }
    }
    if (s.estimatedIsk !== null) {
      cur.estimatedIsk += s.estimatedIsk;
      cur.estimatedHours += s.durationHours;
    }
    map.set(key, cur);
  }

  return [...map.values()]
    .map((s) => ({
      ship: s.ship,
      sessions: s.sessions,
      hours: Math.round(s.hours * 100) / 100,
      ticks: s.ticks,
      journalIncome: Math.round(s.journalIncome),
      journalIskPerHour:
        s.journalHours > 0 ? Math.round(s.journalIncome / s.journalHours) : null,
      estimatedIskPerHour:
        s.estimatedHours > 0 ? Math.round(s.estimatedIsk / s.estimatedHours) : null,
      bestIskPerHour: s.bestIskPerHour,
    }))
    .sort(
      (a, b) =>
        (b.journalIskPerHour ?? -1) - (a.journalIskPerHour ?? -1) ||
        (b.estimatedIskPerHour ?? -1) - (a.estimatedIskPerHour ?? -1) ||
        b.hours - a.hours,
    );
}

/**
 * Compara el ISK real de las sesiones con lo que estimaba el catálogo para su
 * anomalía. Solo entran sesiones cerradas, con horas y al menos un movimiento
 * de bounty/ESS en el journal: así no se calibra con ventanas vacías o con retraso.
 */
interface CalibrationBucket {
  sessions: number;
  hours: number;
  realIsk: number;
  expectedIsk: number;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;
const factorOf = (real: number, expected: number): number | null =>
  expected > 0 ? round2(real / expected) : null;

function bucketRows<T extends CalibrationBucket>(b: T) {
  return {
    sessions: b.sessions,
    hours: round2(b.hours),
    realIsk: Math.round(b.realIsk),
    expectedIsk: Math.round(b.expectedIsk),
    realIskPerHour: b.hours > 0 ? Math.round(b.realIsk / b.hours) : null,
    expectedIskPerHour: b.hours > 0 ? Math.round(b.expectedIsk / b.hours) : null,
    factor: factorOf(b.realIsk, b.expectedIsk),
  };
}

export function sessionCalibration(sessions: SessionView[]): SessionCalibration {
  const usable = sessions.filter(
    (s) =>
      s.endedAt &&
      s.durationHours > 0 &&
      s.journalIncome !== null &&
      s.journalEntries > 0 &&
      s.expectedIskPerHour !== null &&
      s.expectedIskPerHour > 0,
  );

  const anomalyMap = new Map<string, CalibrationBucket & { anomaly: string }>();
  const systemMap = new Map<
    string,
    CalibrationBucket & { system: string; security: number | null; space: SpaceClass | 'unknown' }
  >();
  const securityMap = new Map<SpaceClass | 'unknown', CalibrationBucket>();

  let totalHours = 0;
  let totalReal = 0;
  let totalExpected = 0;
  for (const s of usable) {
    const expected = (s.expectedIskPerHour ?? 0) * s.durationHours;
    const real = s.journalIncome ?? 0;
    totalHours += s.durationHours;
    totalReal += real;
    totalExpected += expected;

    const anomalyKey = s.anomaly.toLowerCase();
    const anomaly =
      anomalyMap.get(anomalyKey) ??
      { anomaly: s.anomaly, sessions: 0, hours: 0, realIsk: 0, expectedIsk: 0 };
    anomaly.sessions += 1;
    anomaly.hours += s.durationHours;
    anomaly.realIsk += real;
    anomaly.expectedIsk += expected;
    anomalyMap.set(anomalyKey, anomaly);

    const security = typeof s.security === 'number' ? s.security : null;
    const space = spaceClass(security) ?? 'unknown';
    const systemKey = s.system.toLowerCase();
    const system =
      systemMap.get(systemKey) ??
      { system: s.system, security, space, sessions: 0, hours: 0, realIsk: 0, expectedIsk: 0 };
    system.sessions += 1;
    system.hours += s.durationHours;
    system.realIsk += real;
    system.expectedIsk += expected;
    systemMap.set(systemKey, system);

    const sec =
      securityMap.get(space) ?? { sessions: 0, hours: 0, realIsk: 0, expectedIsk: 0 };
    sec.sessions += 1;
    sec.hours += s.durationHours;
    sec.realIsk += real;
    sec.expectedIsk += expected;
    securityMap.set(space, sec);
  }

  const byAnomaly: AnomalyCalibration[] = [...anomalyMap.values()]
    .map((a) => ({ anomaly: a.anomaly, ...bucketRows(a) }))
    .sort((a, b) => b.sessions - a.sessions || b.hours - a.hours);

  const bySystem: SystemCalibration[] = [...systemMap.values()]
    .map((s) => ({ system: s.system, security: s.security, space: s.space, ...bucketRows(s) }))
    .sort((a, b) => b.sessions - a.sessions || b.hours - a.hours);

  const order: Array<SpaceClass | 'unknown'> = ['high', 'low', 'null', 'unknown'];
  const bySecurity: SecurityCalibration[] = [...securityMap.entries()]
    .map(([space, s]) => ({ space, ...bucketRows(s) }))
    .sort((a, b) => order.indexOf(a.space) - order.indexOf(b.space));

  let cumulativeReal = 0;
  let cumulativeExpected = 0;
  const evolution: CalibrationPoint[] = usable
    .slice()
    .sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt))
    .map((s) => {
      const expected = (s.expectedIskPerHour ?? 0) * s.durationHours;
      const real = s.journalIncome ?? 0;
      cumulativeReal += real;
      cumulativeExpected += expected;
      return {
        id: s.id,
        startedAt: s.startedAt,
        ship: s.ship,
        system: s.system,
        anomaly: s.anomaly,
        realIskPerHour: s.journalIskPerHour,
        expectedIskPerHour: s.expectedIskPerHour,
        factor: factorOf(real, expected),
        cumulativeFactor: factorOf(cumulativeReal, cumulativeExpected),
      };
    });

  return {
    samples: usable.length,
    hours: round2(totalHours),
    realIsk: Math.round(totalReal),
    expectedIsk: Math.round(totalExpected),
    realIskPerHour: totalHours > 0 ? Math.round(totalReal / totalHours) : null,
    expectedIskPerHour: totalHours > 0 ? Math.round(totalExpected / totalHours) : null,
    factor: factorOf(totalReal, totalExpected),
    byAnomaly,
    bySystem,
    bySecurity,
    evolution,
  };
}

export function sessionPayload(): SessionPayload {
  const sessions = listSessions();
  return {
    active: sessions.find((s) => !s.endedAt) ?? null,
    sessions,
    byShip: statsByShip(sessions),
    calibration: sessionCalibration(sessions),
  };
}
