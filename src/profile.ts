// Perfil mínimo para el asesor de anomalías: personaje, sistema, nave actual,
// módulos montados, naves del hangar, fits guardados y SP totales.
// Cada endpoint es tolerante: si falta un scope, la app sigue con lo que haya.
import { EsiAuthError, getAllPages, getJson, getPage } from './esi.ts';
import { log, mapLimit } from './util.ts';

export interface FitModule {
  name: string;
  slot: string;
}

export interface Profile {
  fetchedAt: string;
  character: { id: number; name: string };
  location: {
    systemId: number | null;
    system: string | null;
    security: number | null;
    region: string | null;
  };
  ship: { name: string; group: string; typeId: number } | null;
  /** Módulos montados en la nave actual, leídos de los assets. */
  currentFit: FitModule[];
  hangar: {
    ships: Array<{ name: string; group: string; qty: number }>;
  };
  fittings: Array<{ name: string; ship: string; items: FitModule[] }>;
  skills: { totalSP: number | null; count: number };
  /** Flujo real del wallet de los últimos 30 días; null si falta el scope. */
  journal: {
    windowDays: number;
    entries: number;
    income: number;
    expense: number;
    net: number;
    daysWithIncome: number;
    avgPerDay: number;
    ratting: {
      income: number;
      bountyIncome: number;
      essIncome: number;
      entries: number;
      /** Ticks de bounty: cada entrada se cobra cada 20 min. */
      hours: number;
      iskPerHour: number | null;
      avgPerDay: number;
    };
    top: Array<{ ref: string; total: number; count: number }>;
  } | null;
  missingScopes: string[];
}

const SLOT_FLAGS: Record<string, string> = {
  HiSlot: 'high',
  MedSlot: 'mid',
  LoSlot: 'low',
  RigSlot: 'rig',
  DroneBay: 'drone',
  FighterBay: 'fighter',
  SubSystemSlot: 'subsystem',
  Cargo: 'cargo',
};

export function slotOf(flag: string): string {
  for (const [prefix, slot] of Object.entries(SLOT_FLAGS)) if (flag.startsWith(prefix)) return slot;
  return flag || '?';
}

function isMountedFlag(flag: string): boolean {
  return /^(HiSlot|MedSlot|LoSlot|RigSlot|DroneBay|FighterBay|SubSystemSlot)/.test(flag);
}

interface TypeInfo {
  name: string;
  groupId: number;
}

interface GroupInfo {
  name: string;
  categoryId: number;
}

interface TypeResolver {
  typeIds: number[];
  nameOf: (id: number) => string;
  groupOf: (id: number) => GroupInfo;
}

/** Resuelve nombres y grupos de los type_id que de verdad hacen falta. */
async function resolveTypes(ids: number[]): Promise<TypeResolver> {
  const unique = [...new Set(ids.filter((id) => Number.isFinite(id) && id > 0))];
  const typeInfo = new Map<number, TypeInfo>();
  await mapLimit(unique, 12, async (id) => {
    try {
      const t = await getJson<{ name: string; group_id: number }>(`/universe/types/${id}/`, {
        ttl: 2_592_000,
      });
      typeInfo.set(id, { name: t.name, groupId: t.group_id });
    } catch {
      typeInfo.set(id, { name: `type:${id}`, groupId: 0 });
    }
  });

  const groupIds = [...new Set([...typeInfo.values()].map((t) => t.groupId).filter(Boolean))];
  const groups = new Map<number, GroupInfo>();
  await mapLimit(groupIds, 10, async (id) => {
    try {
      const g = await getJson<{ name: string; category_id: number }>(`/universe/groups/${id}/`, {
        ttl: 2_592_000,
      });
      groups.set(id, { name: g.name, categoryId: g.category_id });
    } catch {
      groups.set(id, { name: '?', categoryId: 0 });
    }
  });

  return {
    typeIds: unique,
    nameOf: (id) => typeInfo.get(id)?.name ?? `type:${id}`,
    groupOf: (id) => {
      const info = typeInfo.get(id);
      if (!info) return { name: '?', categoryId: 0 };
      return groups.get(info.groupId) ?? { name: '?', categoryId: 0 };
    },
  };
}

async function safe<T>(label: string, fn: () => Promise<T>, missing: string[]): Promise<T | null> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof EsiAuthError) {
      missing.push(label);
      log(`sin scope/permiso: ${label}`);
      return null;
    }
    log(`error en ${label}: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

async function systemContext(systemId: number): Promise<{ name: string; security: number; region: string | null }> {
  const sys = await getJson<{ name: string; security_status: number; constellation_id: number }>(
    `/universe/systems/${systemId}/`,
    { ttl: 2_592_000 },
  );
  let region: string | null = null;
  try {
    const con = await getJson<{ region_id: number }>(`/universe/constellations/${sys.constellation_id}/`, {
      ttl: 2_592_000,
    });
    const reg = await getJson<{ name: string }>(`/universe/regions/${con.region_id}/`, { ttl: 2_592_000 });
    region = reg.name;
  } catch {
    region = null;
  }
  return { name: sys.name, security: sys.security_status, region };
}

export async function collectProfile(characterId: number): Promise<Profile> {
  const missing: string[] = [];
  const GI = { auth: true, ttl: 120, query: {} as Record<string, string | number> };

  const [pub, loc, ship, assets, fittings, skills, journal] = await Promise.all([
    safe('character público', () => getJson<{ name: string }>(`/characters/${characterId}/`, { ttl: 3600 }), missing),
    safe('location', () => getJson<{ solar_system_id: number }>(`/characters/${characterId}/location/`, GI), missing),
    safe(
      'ship',
      () =>
        getJson<{ ship_item_id: number; ship_type_id: number }>(`/characters/${characterId}/ship/`, GI),
      missing,
    ),
    safe('assets', () => getAllPages<any>(`/characters/${characterId}/assets/`, { ...GI, ttl: 600 }), missing),
    safe('fittings', () => getJson<any[]>(`/characters/${characterId}/fittings/`, { ...GI, ttl: 3600 }), missing),
    safe('skills', () => getJson<any>(`/characters/${characterId}/skills/`, { ...GI, ttl: 600 }), missing),
    safe('wallet journal', () => fetchJournal(characterId), missing),
  ]);

  const assetList: any[] = Array.isArray(assets) ? assets : [];
  const fitList: any[] = Array.isArray(fittings) ? fittings : [];

  // Tipos que necesitamos: assets, nave actual y todo lo que aparece en fittings.
  const needed = new Set<number>();
  for (const a of assetList) needed.add(Number(a.type_id));
  if (ship?.ship_type_id) needed.add(Number(ship.ship_type_id));
  for (const f of fitList) {
    needed.add(Number(f.ship_type_id));
    for (const item of f.items ?? []) needed.add(Number(item.type_id));
  }
  const types = await resolveTypes([...needed]);

  let shipInfo: Profile['ship'] = null;
  let currentFit: FitModule[] = [];
  if (ship?.ship_type_id) {
    shipInfo = {
      name: types.nameOf(ship.ship_type_id),
      group: types.groupOf(ship.ship_type_id).name,
      typeId: ship.ship_type_id,
    };
    currentFit = assetList
      .filter(
        (a) =>
          Number(a.location_id) === Number(ship.ship_item_id) &&
          isMountedFlag(String(a.location_flag ?? '')),
      )
      .map((a) => ({
        name: types.nameOf(a.type_id),
        slot: slotOf(String(a.location_flag ?? '')),
      }));
  }

  const shipMap = new Map<string, { name: string; group: string; qty: number }>();
  for (const a of assetList) {
    const group = types.groupOf(a.type_id);
    if (group.categoryId !== 6) continue;
    const name = types.nameOf(a.type_id);
    const qty = Number(a.quantity ?? 1) || 1;
    const prev = shipMap.get(name);
    if (prev) prev.qty += qty;
    else shipMap.set(name, { name, group: group.name, qty });
  }

  let location: Profile['location'] = { systemId: null, system: null, security: null, region: null };
  if (loc?.solar_system_id) {
    const ctx = await safe('sistema', () => systemContext(loc.solar_system_id), missing);
    if (ctx) location = { systemId: loc.solar_system_id, system: ctx.name, security: ctx.security, region: ctx.region };
  }

  const profileFittings = fitList.slice(0, 50).map((f) => ({
    name: String(f.name ?? 'fit'),
    ship: types.nameOf(f.ship_type_id),
    items: (f.items ?? []).map((i: any) => ({
      name: types.nameOf(i.type_id),
      slot: slotOf(String(i.flag ?? '')),
    })),
  }));

  return {
    fetchedAt: new Date().toISOString(),
    character: { id: characterId, name: pub?.name ?? `character:${characterId}` },
    location,
    ship: shipInfo,
    currentFit,
    hangar: {
      ships: [...shipMap.values()].sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name)),
    },
    fittings: profileFittings,
    skills: {
      totalSP: typeof skills?.total_sp === 'number' ? skills.total_sp : null,
      count: Array.isArray(skills?.skills) ? skills.skills.length : 0,
    },
    journal,
    missingScopes: missing,
  };
}

/** Días de historial del wallet que entran en la calibración. */
export const JOURNAL_WINDOW_DAYS = 30;
const JOURNAL_MAX_PAGES = 5;

const journalTs = (e: { date?: unknown }): number => Date.parse(String(e?.date ?? '')) || 0;

/**
 * Últimos 30 días del wallet journal. ESI no garantiza el orden de las páginas:
 * se mira la primera para saber si va de nuevo a viejo o al revés.
 */
export async function fetchJournalRows(characterId: number): Promise<any[]> {
  const endpoint = `/characters/${characterId}/wallet/journal/`;
  const cutoff = Date.now() - JOURNAL_WINDOW_DAYS * 86_400_000;
  const first = await getPage<any>(endpoint, 1, { auth: true });
  const rows: any[] = [];
  const hasOld = (items: any[]): boolean => items.some((e) => journalTs(e) > 0 && journalTs(e) < cutoff);
  const lastPage = Math.min(first.pages, JOURNAL_MAX_PAGES);

  if (first.items.length > 1 && journalTs(first.items[0]) >= journalTs(first.items[first.items.length - 1])) {
    let page = 1;
    let items = first.items;
    for (;;) {
      rows.push(...items);
      if (hasOld(items) || page >= lastPage || !items.length) break;
      page += 1;
      items = (await getPage<any>(endpoint, page, { auth: true })).items;
    }
  } else {
    let page = first.pages;
    let items = page === 1 ? first.items : (await getPage<any>(endpoint, page, { auth: true })).items;
    let taken = 0;
    for (;;) {
      rows.unshift(...items);
      taken += 1;
      if (hasOld(items) || page <= 1 || taken >= lastPage || !items.length) break;
      page -= 1;
      items = (await getPage<any>(endpoint, page, { auth: true })).items;
    }
  }

  return rows;
}

/** Resumen del journal de los últimos 30 días (el que usa el perfil). */
export async function fetchJournal(characterId: number): Promise<Profile['journal']> {
  const rows = await fetchJournalRows(characterId);
  const cutoff = Date.now() - JOURNAL_WINDOW_DAYS * 86_400_000;
  return summarizeJournal(rows, cutoff);
}

const RATTING_REF = /bounty|ess/i;

/** Ingreso de ratting (bounty + ESS) dentro de una ventana de una sesión. */
export function journalIncomeBetween(
  rows: any[],
  fromMs: number,
  toMs: number,
): { income: number; bounty: number; ess: number; entries: number } {
  let bounty = 0;
  let ess = 0;
  let entries = 0;
  for (const r of rows) {
    const ts = journalTs(r);
    if (!ts || ts < fromMs || ts > toMs) continue;
    const amount = Number(r.amount);
    if (!Number.isFinite(amount) || amount <= 0) continue;
    const ref = String(r.ref_type ?? '');
    if (!RATTING_REF.test(ref)) continue;
    entries += 1;
    if (/bounty/i.test(ref)) bounty += amount;
    else ess += amount;
  }
  return { income: bounty + ess, bounty, ess, entries };
}

/** Agrega el journal y separa el ingreso de ratting (bounties + ESS). */
export function summarizeJournal(rows: any[], cutoff: number): NonNullable<Profile['journal']> {
  const empty: NonNullable<Profile['journal']> = {
    windowDays: JOURNAL_WINDOW_DAYS,
    entries: 0,
    income: 0,
    expense: 0,
    net: 0,
    daysWithIncome: 0,
    avgPerDay: 0,
    ratting: {
      income: 0,
      bountyIncome: 0,
      essIncome: 0,
      entries: 0,
      hours: 0,
      iskPerHour: null,
      avgPerDay: 0,
    },
    top: [],
  };

  const inWindow = rows.filter((r) => {
    const ts = journalTs(r);
    return ts > 0 && ts >= cutoff;
  });
  if (!inWindow.length) return empty;

  let income = 0;
  let expense = 0;
  let bountyIncome = 0;
  let essIncome = 0;
  let bountyEntries = 0;
  const days = new Set<string>();
  const byRef = new Map<string, { total: number; count: number }>();
  for (const r of inWindow) {
    const amount = Number(r.amount);
    if (!Number.isFinite(amount) || amount === 0) continue;
    if (amount > 0) {
      income += amount;
      days.add(String(r.date).slice(0, 10));
      const ref = String(r.ref_type ?? 'otro');
      const cur = byRef.get(ref) ?? { total: 0, count: 0 };
      cur.total += amount;
      cur.count += 1;
      byRef.set(ref, cur);
      if (RATTING_REF.test(ref)) {
        if (/bounty/i.test(ref)) {
          bountyIncome += amount;
          bountyEntries += 1;
        } else {
          essIncome += amount;
        }
      }
    } else {
      expense += -amount;
    }
  }

  const rattingIncome = bountyIncome + essIncome;
  const hours = bountyEntries / 3;
  return {
    windowDays: JOURNAL_WINDOW_DAYS,
    entries: inWindow.length,
    income: Math.round(income),
    expense: Math.round(expense),
    net: Math.round(income - expense),
    daysWithIncome: days.size,
    avgPerDay: Math.round(income / JOURNAL_WINDOW_DAYS),
    ratting: {
      income: Math.round(rattingIncome),
      bountyIncome: Math.round(bountyIncome),
      essIncome: Math.round(essIncome),
      entries: bountyEntries,
      hours: Math.round(hours * 10) / 10,
      iskPerHour: hours > 0 ? Math.round(rattingIncome / hours) : null,
      avgPerDay: Math.round(rattingIncome / JOURNAL_WINDOW_DAYS),
    },
    top: [...byRef.entries()]
      .map(([ref, v]) => ({ ref, total: Math.round(v.total), count: v.count }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 8),
  };
}
