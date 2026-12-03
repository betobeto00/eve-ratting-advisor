// Anomalías de combate y compatibilidad con tu nave.
// Los datos son estimaciones mantenidas a mano: ESI no expone las anomalías que
// hay en un sistema ni calcula DPS/EHP del fit. El objetivo es orientar, no
// sustituir al probe scanner ni a una simulación de fitting.
//
// Fuentes de los rangos: EVE University Wiki (bounties por sitio) y las tablas
// de ratting de la comunidad. El ISK real depende del modificador de bounty del
// sistema, del ESS y de los drops raros, que aquí no se contabilizan.

export type PirateFaction =
  | 'Angel Cartel'
  | 'Blood Raiders'
  | 'Guristas'
  | "Sansha's Nation"
  | 'Serpentis'
  | 'Rogue Drones';

export type SpaceClass = 'high' | 'low' | 'null';

export interface FitModule {
  name: string;
  /** high/mid/low/rig/drone en el fit actual; module/drones/cargo en un fit guardado. */
  slot?: string;
}

export interface AnomalySite {
  id: string;
  name: string;
  faction: PirateFaction;
  templateKey: string;
  templateLabel: string;
  tier: number;
  space: SpaceClass[];
  /** Poder mínimo estimado: casco + calidad del fit. */
  minPower: number;
  bounty: [number, number];
  loot: [number, number];
  minutes: [number, number];
  /** Daño que pega el NPC. */
  damage: string;
  /** Daño que conviene resistir. */
  tank: string;
  notes: string;
}

export interface FitInfo {
  modules: number;
  t2: number;
  tankModules: number;
  hasProp: boolean;
  tank: 'escudo' | 'armadura' | 'mixto';
  weapons: string;
  bonus: number;
  summary: string;
}

export interface ShipPower {
  power: number;
  groupPower: number;
  shipBonus: number;
  fit: FitInfo;
}

export type FitVerdict = 'yes' | 'tight' | 'no';

export interface AnomalyRecommendation {
  id: string;
  name: string;
  faction: PirateFaction | null;
  tier: number;
  space: SpaceClass[];
  minPower: number;
  totalIsk: [number, number];
  iskPerHour: [number, number];
  minutes: [number, number];
  fit: FitVerdict;
  reason: string;
  damage: string;
  tank: string;
  notes: string;
}

export interface RecommendationResult {
  faction: PirateFaction | null;
  space: SpaceClass | null;
  sites: AnomalyRecommendation[];
  note: string;
  /** Factor aplicado a las cifras de ISK (1 = catálogo sin calibrar). */
  iskFactor: number;
}

interface FactionInfo {
  name: PirateFaction;
  prefix: string;
  slug: string;
  mult: number;
  deal: string;
  resist: string;
}

const FACTIONS: Record<PirateFaction, FactionInfo> = {
  'Angel Cartel': {
    name: 'Angel Cartel',
    prefix: 'Angel',
    slug: 'angel',
    mult: 0.9,
    deal: 'Explosivo / Kinético',
    resist: 'Explosivo / Kinético',
  },
  'Blood Raiders': {
    name: 'Blood Raiders',
    prefix: 'Blood',
    slug: 'blood',
    mult: 1,
    deal: 'EM / Térmico',
    resist: 'EM / Térmico',
  },
  Guristas: {
    name: 'Guristas',
    prefix: 'Guristas',
    slug: 'guristas',
    mult: 1,
    deal: 'Kinético / Térmico',
    resist: 'Kinético / Térmico',
  },
  "Sansha's Nation": {
    name: "Sansha's Nation",
    prefix: 'Sansha',
    slug: 'sansha',
    mult: 1,
    deal: 'EM / Térmico',
    resist: 'EM / Térmico',
  },
  Serpentis: {
    name: 'Serpentis',
    prefix: 'Serpentis',
    slug: 'serpentis',
    mult: 0.95,
    deal: 'Térmico / Kinético',
    resist: 'Térmico / Kinético',
  },
  'Rogue Drones': {
    name: 'Rogue Drones',
    prefix: 'Drone',
    slug: 'drones',
    mult: 0.5,
    deal: 'Omni',
    resist: 'Omni',
  },
};

export const PIRATE_FACTIONS = Object.keys(FACTIONS) as PirateFaction[];

export function isPirateFaction(value: unknown): value is PirateFaction {
  return typeof value === 'string' && (PIRATE_FACTIONS as string[]).includes(value);
}

interface SiteTemplate {
  key: string;
  label: string;
  droneLabel?: string;
  tier: number;
  space: SpaceClass[];
  minPower: number;
  /** Bounty base de la facción de referencia, antes del multiplicador. */
  bounty: number;
  minutes: number;
  notes: string;
}

const SITE_TEMPLATES: SiteTemplate[] = [
  {
    key: 'burrow',
    label: 'Burrow',
    droneLabel: 'Drone Collection',
    tier: 1,
    space: ['high', 'low'],
    minPower: 0.5,
    bounty: 150_000,
    minutes: 3,
    notes: 'Bounty miserable. Solo merece la pena por salvage o por barrer el sistema.',
  },
  {
    key: 'hideaway',
    label: 'Hideaway',
    droneLabel: 'Drone Cluster',
    tier: 1,
    space: ['high', 'low'],
    minPower: 0.8,
    bounty: 350_000,
    minutes: 5,
    notes: 'Sitio de entrada. Bueno para frigate/ destroyer con fit barato.',
  },
  {
    key: 'refuge',
    label: 'Refuge',
    droneLabel: 'Drone Gathering',
    tier: 3,
    space: ['high', 'low'],
    minPower: 1.4,
    bounty: 1_100_000,
    minutes: 9,
    notes: 'Puede escalar a un DED; el valor está más en la escalación que en el bounty.',
  },
  {
    key: 'den',
    label: 'Den',
    droneLabel: 'Drone Assembly',
    tier: 4,
    space: ['high', 'low'],
    minPower: 2,
    bounty: 3_200_000,
    minutes: 13,
    notes: 'Crucero con buen tanque o destroyer con fit completo. Vigila el EWAR.',
  },
  {
    key: 'yard',
    label: 'Yard',
    droneLabel: 'Drone Surveillance',
    tier: 5,
    space: ['low', 'null'],
    minPower: 2.8,
    bounty: 5_500_000,
    minutes: 16,
    notes: 'Ya pide crucero serio. En lowsec, revisa quién hay en el sistema antes de entrar.',
  },
  {
    key: 'rally',
    label: 'Rally Point',
    droneLabel: 'Drone Menagerie',
    tier: 6,
    space: ['low', 'null'],
    minPower: 3.4,
    bounty: 8_000_000,
    minutes: 18,
    notes: 'Buen equilibrio bounty/tiempo para cruceros de combate y HACs.',
  },
  {
    key: 'port',
    label: 'Port',
    droneLabel: 'Drone Herd',
    tier: 7,
    space: ['low', 'null'],
    minPower: 4,
    bounty: 11_000_000,
    minutes: 21,
    notes: 'Empieza a necesitar tanque sostenido y buena aplicación a battleships.',
  },
  {
    key: 'hub',
    label: 'Hub',
    droneLabel: 'Drone Squad',
    tier: 8,
    space: ['low', 'null'],
    minPower: 4.2,
    bounty: 14_000_000,
    minutes: 24,
    notes: 'El clásico de nullsec. Un Ishtar/Gila bien fit lo hace sin sudar.',
  },
  {
    key: 'forsakenhub',
    label: 'Forsaken Hub',
    droneLabel: 'Drone Patrol (Forsaken)',
    tier: 8,
    space: ['null'],
    minPower: 4.8,
    bounty: 26_000_000,
    minutes: 27,
    notes: 'Más battleships y elite cruisers. Puede escalar a DED 9/10.',
  },
  {
    key: 'forlornhub',
    label: 'Forlorn Hub',
    droneLabel: 'Drone Patrol (Forlorn)',
    tier: 8,
    space: ['null'],
    minPower: 5,
    bounty: 30_000_000,
    minutes: 30,
    notes: 'Variante dura del Hub. Buen bounty si el tanque aguanta los elite.',
  },
  {
    key: 'haven',
    label: 'Haven',
    droneLabel: 'Drone Patrol',
    tier: 9,
    space: ['null'],
    minPower: 5.2,
    bounty: 31_000_000,
    minutes: 32,
    notes: 'Objetivo habitual de ratting. Puede escalar a The Maze (10/10).',
  },
  {
    key: 'sanctum',
    label: 'Sanctum',
    droneLabel: 'Drone Horde',
    tier: 10,
    space: ['null'],
    minPower: 6,
    bounty: 35_000_000,
    minutes: 38,
    notes: 'El sitio gordo. Exige marauder/battleship bien fit o un HAC con mucho bling.',
  },
];

function roundIsk(n: number): number {
  return Math.max(0, Math.round(n));
}

export const ANOMALIES: AnomalySite[] = (Object.keys(FACTIONS) as PirateFaction[]).flatMap((faction) => {
  const info = FACTIONS[faction];
  return SITE_TEMPLATES.map((t) => {
    const bounty = t.bounty * info.mult;
    const loot = bounty * 0.25;
    const name =
      faction === 'Rogue Drones' ? (t.droneLabel ?? t.label) : `${info.prefix} ${t.label}`;
    return {
      id: `${info.slug}-${t.key}`,
      name,
      faction,
      templateKey: t.key,
      templateLabel: t.label,
      tier: t.tier,
      space: [...t.space],
      minPower: t.minPower,
      bounty: [roundIsk(bounty * 0.85), roundIsk(bounty * 1.15)],
      loot: [roundIsk(loot * 0.6), roundIsk(loot * 1.4)],
      minutes: [Math.round(t.minutes * 0.85), Math.round(t.minutes * 1.25)],
      damage: info.deal,
      tank: info.resist,
      notes: t.notes,
    };
  });
});

/** Regiones de EVE con su facción pirata habitual (para inferir qué rats hay). */
const REGION_FACTIONS: Record<string, PirateFaction> = {
  // Angel Cartel
  Cache: 'Angel Cartel',
  Curse: 'Angel Cartel',
  Detorid: 'Angel Cartel',
  Feythabolis: 'Angel Cartel',
  'Great Wildlands': 'Angel Cartel',
  Heimatar: 'Angel Cartel',
  Immensea: 'Angel Cartel',
  Impass: 'Angel Cartel',
  Insmother: 'Angel Cartel',
  Metropolis: 'Angel Cartel',
  'Molden Heath': 'Angel Cartel',
  Omist: 'Angel Cartel',
  'Scalding Pass': 'Angel Cartel',
  Tenerifis: 'Angel Cartel',
  'Wicked Creek': 'Angel Cartel',
  // Blood Raiders
  Aridia: 'Blood Raiders',
  'The Bleak Lands': 'Blood Raiders',
  Delve: 'Blood Raiders',
  Genesis: 'Blood Raiders',
  Kador: 'Blood Raiders',
  Khanid: 'Blood Raiders',
  'Kor-Azor': 'Blood Raiders',
  'Period Basis': 'Blood Raiders',
  Querious: 'Blood Raiders',
  // Guristas
  'Black Rise': 'Guristas',
  Branch: 'Guristas',
  Deklein: 'Guristas',
  'The Citadel': 'Guristas',
  'The Forge': 'Guristas',
  Geminate: 'Guristas',
  Lonetrek: 'Guristas',
  'Pure Blind': 'Guristas',
  Tenal: 'Guristas',
  Tribute: 'Guristas',
  'Vale of the Silent': 'Guristas',
  Venal: 'Guristas',
  // Sansha's Nation
  Catch: 'Sansha\'s Nation',
  Derelik: 'Sansha\'s Nation',
  Devoid: 'Sansha\'s Nation',
  Domain: 'Sansha\'s Nation',
  Esoteria: 'Sansha\'s Nation',
  'Paragon Soul': 'Sansha\'s Nation',
  Providence: 'Sansha\'s Nation',
  Stain: 'Sansha\'s Nation',
  'Tash-Murkon': 'Sansha\'s Nation',
  // Serpentis
  'Cloud Ring': 'Serpentis',
  Essence: 'Serpentis',
  Everyshore: 'Serpentis',
  Fade: 'Serpentis',
  Fountain: 'Serpentis',
  'Outer Ring': 'Serpentis',
  Placid: 'Serpentis',
  'Sinq Laison': 'Serpentis',
  Solitude: 'Serpentis',
  Syndicate: 'Serpentis',
  'Verge Vendor': 'Serpentis',
  // Rogue Drones
  'Cobalt Edge': 'Rogue Drones',
  'Etherium Reach': 'Rogue Drones',
  Malpais: 'Rogue Drones',
  Oasa: 'Rogue Drones',
  'Outer Passage': 'Rogue Drones',
  'Perrigen Falls': 'Rogue Drones',
  'The Kalevala Expanse': 'Rogue Drones',
  'The Spire': 'Rogue Drones',
};

const REGION_LOOKUP = new Map(
  Object.entries(REGION_FACTIONS).map(([region, faction]) => [region.toLowerCase(), faction]),
);

export function pirateFactionForRegion(region: string | null | undefined): PirateFaction | null {
  if (!region) return null;
  return REGION_LOOKUP.get(region.trim().toLowerCase()) ?? null;
}

const GROUP_POWER: Array<{ re: RegExp; power: number }> = [
  { re: /^assault frigate$/i, power: 2 },
  { re: /^heavy assault cruiser$/i, power: 3.8 },
  { re: /^strategic cruiser$/i, power: 3.8 },
  { re: /^recon ship$/i, power: 3 },
  { re: /^force recon ship$/i, power: 3.2 },
  { re: /^combat recon ship$/i, power: 3.2 },
  { re: /^logistics$/i, power: 2 },
  { re: /^logistics frigate$/i, power: 1 },
  { re: /^marauder$/i, power: 6 },
  { re: /^black ops$/i, power: 5.4 },
  { re: /^command ship$/i, power: 4.5 },
  { re: /^attack battlecruiser$/i, power: 4.5 },
  { re: /^combat battlecruiser$/i, power: 4 },
  { re: /^battlecruiser$/i, power: 4 },
  { re: /^battleship$/i, power: 5 },
  { re: /^dreadnought$/i, power: 7 },
  { re: /^carrier$/i, power: 7 },
  { re: /^supercarrier$/i, power: 8 },
  { re: /^titan$/i, power: 9 },
  { re: /^destroyer$/i, power: 2 },
  { re: /^interdictor$/i, power: 2.2 },
  { re: /^command destroyer$/i, power: 2.2 },
  { re: /^tactical destroyer$/i, power: 2.5 },
  { re: /^cruiser$/i, power: 3 },
  { re: /^frigate$/i, power: 1 },
  { re: /^corvette$/i, power: 0.5 },
  { re: /^shuttle$/i, power: 0.2 },
  { re: /^mining barge$/i, power: 0.6 },
  { re: /^exhumer$/i, power: 0.8 },
  { re: /^industrial$/i, power: 0.8 },
  { re: /^hauler$/i, power: 0.5 },
];

/** Poder base del casco, sin contar módulos. */
export function shipGroupPower(group: string | null | undefined): number {
  if (!group) return 1.5;
  for (const row of GROUP_POWER) if (row.re.test(group.trim())) return row.power;
  return 1.5;
}

/** Naves que rinden por encima de su grupo cuando van bien fitadas. */
const SHIP_POWER_BONUS: Record<string, number> = {
  gila: 0.8,
  ishtar: 0.8,
  rattlesnake: 0.4,
  'vexor navy issue': 0.5,
  dominix: 0.3,
  praxis: 0.3,
  myrmidon: 0.2,
  tengu: 0.6,
  loki: 0.6,
  machariel: 0.5,
  cerberus: 0.4,
  eagle: 0.4,
  muninn: 0.4,
  vagabond: 0.4,
  barghest: 0.4,
};

const TANK_RE =
  /shield (extender|hardener|booster|recharger|amplifier)|armor (plate|hardener|repairer)|energized .*membrane|damage control|ancillary .*(repairer|shield booster)|reactive armor hardener|nanofiber|inertial stabilizer/i;
const PROP_RE = /microwarpdrive|afterburner|100mn|50mn|10mn|5mn|500mn/i;
const WEAPON_AMP_RE =
  /ballistic control|magnetic field stabilizer|heat sink|gyrostabilizer|drone damage amplifier|entropic radiation sink|tracking enhancer|missile guidance|omnidirectional tracking|weapon upgrade/i;
const T2_RE = /\bII\b|faction|navy issue|fleet issue|deadspace|officer/i;

function isMounted(item: FitModule): boolean {
  const slot = (item.slot ?? '').toLowerCase();
  if (!slot) return true;
  return !/cargo|hold/.test(slot);
}

function weaponFamily(items: FitModule[]): string {
  if (items.some((i) => /missile|launcher|rocket|torpedo/i.test(i.name))) return 'misiles';
  if (items.some((i) => /drone|fighter/i.test(i.name))) return 'drones';
  if (items.some((i) => /projectile|autocannon|artillery/i.test(i.name))) return 'proyectiles';
  if (items.some((i) => /hybrid|railgun|blaster/i.test(i.name))) return 'híbridos';
  if (items.some((i) => /laser|beam|pulse/i.test(i.name))) return 'láseres';
  return 'sin armas claras';
}

/** Resume el fit por nombre de módulo: tanque, armas y calidad (T2/faction). */
export function inferFit(items: FitModule[]): FitInfo {
  const mounted = items.filter((i) => i.name && isMounted(i));
  const t2 = mounted.filter((i) => T2_RE.test(i.name)).length;
  const tankModules = mounted.filter((i) => TANK_RE.test(i.name)).length;
  const shield = mounted.filter((i) => /shield/i.test(i.name)).length;
  const armor = mounted.filter((i) => /armor|membrane|plate/i.test(i.name)).length;
  const hasProp = mounted.some((i) => PROP_RE.test(i.name));

  let bonus = 0;
  if (t2 >= 1) bonus += 0.3;
  if (t2 >= 4) bonus += 0.3;
  if (tankModules >= 2) bonus += 0.3;
  if (tankModules >= 4) bonus += 0.3;
  if (hasProp) bonus += 0.2;
  if (mounted.some((i) => WEAPON_AMP_RE.test(i.name))) bonus += 0.2;
  if (mounted.some((i) => /rig/i.test(i.slot ?? ''))) bonus += 0.2;
  if (mounted.some((i) => /drone|fighter/i.test(i.name))) bonus += 0.2;
  bonus = Math.min(2, Math.round(bonus * 10) / 10);

  const tank = shield > armor ? 'escudo' : armor > shield ? 'armadura' : 'mixto';
  return {
    modules: mounted.length,
    t2,
    tankModules,
    hasProp,
    tank,
    weapons: weaponFamily(mounted),
    bonus,
    summary:
      mounted.length === 0
        ? 'sin fit: solo cuenta el casco'
        : `${mounted.length} módulos · ${t2} T2/faction · tanque ${tank} · ${tankModules} módulos de tanque · ${weaponFamily(mounted)}`,
  };
}

/** Poder estimado = casco + bonus de la nave + calidad del fit. */
export function estimateShipPower(opts: {
  name: string | null | undefined;
  group: string | null | undefined;
  items: FitModule[];
}): ShipPower {
  const groupPower = shipGroupPower(opts.group);
  const shipBonus = SHIP_POWER_BONUS[(opts.name ?? '').trim().toLowerCase()] ?? 0;
  const fit = inferFit(opts.items);
  const power = Math.round((groupPower + shipBonus + fit.bonus) * 10) / 10;
  return { power, groupPower, shipBonus, fit };
}

/** high >= 0.5, low >= 0.1, null < 0.1 (misma regla que EVE para anomalías). */
export function spaceClass(security: number | null): SpaceClass | null {
  if (security === null || !Number.isFinite(security)) return null;
  return security >= 0.5 ? 'high' : security >= 0.1 ? 'low' : 'null';
}

export function spaceLabel(space: SpaceClass | null): string {
  if (space === 'high') return 'highsec';
  if (space === 'low') return 'lowsec';
  if (space === 'null') return 'nullsec';
  return 'espacio desconocido';
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function one(n: number): string {
  return (Math.round(n * 10) / 10).toFixed(1);
}

/**
 * Recomienda tipos de anomalía para un sistema. No sabe cuáles han spawnado:
 * filtra por seguridad y facción, y ordena por compatibilidad con la nave.
 */
export function recommendAnomalies(opts: {
  security: number | null;
  region: string | null;
  faction?: PirateFaction | null;
  power: number;
  shipName?: string | null;
  shipTank?: string | null;
  limit?: number;
  /** Multiplica bounty/loot e ISK/h; se usa para calibrar con sesiones reales. */
  iskFactor?: number;
}): RecommendationResult {
  const faction = opts.faction ?? pirateFactionForRegion(opts.region);
  const space = spaceClass(opts.security);
  const iskFactor =
    Number.isFinite(opts.iskFactor) && (opts.iskFactor ?? 0) > 0 ? (opts.iskFactor as number) : 1;

  let pool = ANOMALIES.filter((site) => !space || site.space.includes(space));
  if (faction) {
    pool = pool.filter((site) => site.faction === faction);
  } else {
    // Sin facción inferida: una entrada por tipo, con cifras medias.
    const seen = new Set<string>();
    const generic: AnomalySite[] = [];
    for (const site of pool) {
      if (seen.has(site.templateKey)) continue;
      seen.add(site.templateKey);
      generic.push({
        ...site,
        id: `generic-${site.templateKey}`,
        name: `${site.templateLabel} (cualquier facción)`,
      });
    }
    pool = generic;
  }

  const shipName = opts.shipName ?? 'tu nave';
  const sites: AnomalyRecommendation[] = pool.map((site) => {
    const fit: FitVerdict =
      opts.power >= site.minPower
        ? 'yes'
        : opts.power >= site.minPower * 0.95
          ? 'tight'
          : 'no';
    const speed = clamp(site.minPower / Math.max(0.5, opts.power), 0.7, 1.25);
    const minutes: [number, number] = [
      Math.round(site.minutes[0] * speed),
      Math.round(site.minutes[1] * speed),
    ];
    const totalIsk: [number, number] = [
      Math.round((site.bounty[0] + site.loot[0]) * iskFactor),
      Math.round((site.bounty[1] + site.loot[1]) * iskFactor),
    ];
    const iskPerHour: [number, number] = [
      Math.round(totalIsk[0] / (Math.max(1, minutes[1]) / 60)),
      Math.round(totalIsk[1] / (Math.max(1, minutes[0]) / 60)),
    ];
    const tankNote = opts.shipTank ? ` Tu fit es de ${opts.shipTank}.` : '';
    const reason =
      fit === 'yes'
        ? `${shipName} encaja: ~${one(opts.power)} de poder frente a ${one(site.minPower)} mínimo.${tankNote} Resiste ${site.tank} y pega ${site.damage}.`
        : fit === 'tight'
          ? `${shipName} va justo: ~${one(opts.power)} frente a ${one(site.minPower)}.${tankNote} Se puede intentar, pero vigila tanque, cap y aplicación.`
          : `${shipName} no llega: ~${one(opts.power)} frente a ${one(site.minPower)} mínimo.${tankNote} Necesitas más DPS/tanque o una nave mayor.`;
    return {
      id: site.id,
      name: site.name,
      faction: faction ?? null,
      tier: site.tier,
      space: site.space,
      minPower: site.minPower,
      totalIsk,
      iskPerHour,
      minutes,
      fit,
      reason,
      damage: faction ? site.damage : 'según facción',
      tank: faction ? site.tank : 'según facción',
      notes: site.notes,
    };
  });

  const rank: Record<FitVerdict, number> = { yes: 2, tight: 1, no: 0 };
  sites.sort((a, b) => rank[b.fit] - rank[a.fit] || b.iskPerHour[1] - a.iskPerHour[1]);
  const limited = sites.slice(0, Math.max(1, opts.limit ?? 12));

  const parts: string[] = [];
  parts.push(
    faction
      ? `Facción inferida por la región: ${faction}.`
      : 'No pude inferir la facción pirata de la región: muestro tipos genéricos (media de facciones).',
  );
  if (space) parts.push(`Solo tipos que aparecen en ${spaceLabel(space)}.`);
  parts.push(
    'ISK estimado antes de ESS, impuestos y modificador de bounty del sistema; no incluye drops raros. Las cifras son orientativas.',
  );
  if (iskFactor !== 1) {
    parts.push(`Estimaciones ajustadas por tu factor de calibración: ${iskFactor}×.`);
  }

  return { faction, space, sites: limited, note: parts.join(' '), iskFactor };
}
