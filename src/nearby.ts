// Sistemas cercanos: BFS por stargates de ESI (hasta 5 saltos) y, para cada
// uno, la mejor anomalía que podría hacerse con la nave seleccionada.
import {
  pirateFactionForRegion,
  recommendAnomalies,
  spaceClass,
  type FitVerdict,
  type PirateFaction,
  type SpaceClass,
} from './anomalies.ts';
import { getJson } from './esi.ts';
import { log, mapLimit } from './util.ts';

export interface NearbySystem {
  id: number;
  name: string;
  security: number;
  region: string | null;
  faction: PirateFaction | null;
  jumps: number;
  best: {
    name: string;
    iskPerHour: number;
    minutes: number;
    fit: FitVerdict;
    faction: PirateFaction | null;
  } | null;
}

interface BaseSystem {
  id: number;
  name: string;
  security: number;
  region: string | null;
}

interface CachedList {
  at: number;
  systems: Array<BaseSystem & { jumps: number }>;
}

const TTL = 30 * 60 * 1000;
const baseCache = new Map<number, { at: number; system: BaseSystem }>();
const listCache = new Map<string, CachedList>();

interface SystemInfo {
  name: string;
  security_status: number;
  constellation_id: number;
  stargates?: number[];
}

async function systemInfo(id: number): Promise<SystemInfo> {
  return getJson<SystemInfo>(`/universe/systems/${id}/`, { ttl: 2_592_000 });
}

async function systemBase(id: number): Promise<BaseSystem> {
  const cached = baseCache.get(id);
  if (cached && Date.now() - cached.at < TTL) return cached.system;

  const sys = await systemInfo(id);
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

  const system = { id, name: sys.name, security: sys.security_status, region };
  baseCache.set(id, { at: Date.now(), system });
  return system;
}

async function gateDestination(gateId: number): Promise<number | null> {
  try {
    const gate = await getJson<{ destination?: { system_id?: number } }>(`/universe/stargates/${gateId}/`, {
      ttl: 2_592_000,
    });
    return typeof gate.destination?.system_id === 'number' ? gate.destination.system_id : null;
  } catch {
    return null;
  }
}

/** IDs alcanzables por stargates, con el número de saltos. */
async function reachable(startId: number, hops: number, maxSystems: number): Promise<Array<{ id: number; jumps: number }>> {
  const dist = new Map<number, number>([[startId, 0]]);
  let frontier = [startId];

  for (let depth = 1; depth <= hops; depth += 1) {
    const next: number[] = [];
    await mapLimit(frontier, 6, async (id) => {
      let sys: SystemInfo;
      try {
        sys = await systemInfo(id);
      } catch {
        return;
      }
      const gates = Array.isArray(sys.stargates) ? sys.stargates : [];
      const destinations = await mapLimit(gates, 6, gateDestination);
      for (const dest of destinations) {
        if (!dest || dist.has(dest) || dist.size >= maxSystems) continue;
        dist.set(dest, depth);
        next.push(dest);
      }
    });
    frontier = next;
    if (!frontier.length || dist.size >= maxSystems) break;
  }

  return [...dist.entries()].map(([id, jumps]) => ({ id, jumps }));
}

/**
 * Sistemas a 1-5 saltos con su mejor anomalía para esta nave. La lista base se
 * cachea 30 min; las recomendaciones y los filtros se recalculan por nave.
 */
export async function nearbySystems(opts: {
  systemId: number;
  hops?: number;
  maxSystems?: number;
  space?: SpaceClass | null;
  faction?: PirateFaction | null;
  power: number;
  shipName?: string | null;
  shipTank?: string | null;
  iskFactor?: number;
}): Promise<NearbySystem[]> {
  const hops = Math.min(5, Math.max(1, opts.hops ?? 3));
  const maxSystems = Math.min(60, Math.max(1, opts.maxSystems ?? 36));
  const key = `${opts.systemId}:${hops}:${maxSystems}`;

  let cached = listCache.get(key);
  if (!cached || Date.now() - cached.at > TTL) {
    const reach = await reachable(opts.systemId, hops, maxSystems);
    const systems = await mapLimit(reach, 8, async (item) => {
      try {
        return { ...(await systemBase(item.id)), jumps: item.jumps };
      } catch (err) {
        log(`cercano ${item.id}: ${err instanceof Error ? err.message : String(err)}`);
        return null;
      }
    });
    const clean = systems.filter((s): s is BaseSystem & { jumps: number } => s !== null);
    cached = { at: Date.now(), systems: clean };
    listCache.set(key, cached);
  }

  const wantedSpace = opts.space ?? null;
  const wantedFaction = opts.faction ?? null;
  const candidates = cached.systems.filter((sys) => {
    if (wantedSpace && spaceClass(sys.security) !== wantedSpace) return false;
    if (wantedFaction && pirateFactionForRegion(sys.region) !== wantedFaction) return false;
    return true;
  });

  const out: NearbySystem[] = candidates.map((sys) => {
    const reco = recommendAnomalies({
      security: sys.security,
      region: sys.region,
      power: opts.power,
      shipName: opts.shipName,
      shipTank: opts.shipTank,
      limit: 12,
      iskFactor: opts.iskFactor,
    });
    const best = reco.sites[0] ?? null;
    return {
      id: sys.id,
      name: sys.name,
      security: sys.security,
      region: sys.region,
      faction: reco.faction,
      jumps: sys.jumps,
      best: best
        ? {
            name: best.name,
            iskPerHour: best.iskPerHour[1],
            minutes: best.minutes[0],
            fit: best.fit,
            faction: best.faction,
          }
        : null,
    };
  });

  const rank: Record<FitVerdict, number> = { yes: 2, tight: 1, no: 0 };
  out.sort(
    (a, b) =>
      rank[b.best?.fit ?? 'no'] - rank[a.best?.fit ?? 'no'] ||
      (b.best?.iskPerHour ?? 0) - (a.best?.iskPerHour ?? 0) ||
      a.jumps - b.jumps ||
      a.name.localeCompare(b.name),
  );
  return out;
}
