// Fits de ida y vuelta con EVE: EFT (portapapeles) y XML (archivo).
// Formatos oficiales: https://developers.eveonline.com/docs/guides/fitting/
// Nada de aquí toca la red ni el LLM: parsear, generar y comparar es determinista.
import { dataFile, readJson, writeJson } from './util.ts';

/**
 * Ranura de una pieza del fit importado. Las seis secciones de módulos del EFT
 * se funden en `module` a propósito: al exportar el juego omite las secciones
 * vacías (desplazando el orden) y el importador coloca cada módulo en su ranura
 * por tipo, así que etiquetar por posición sería adivinar.
 */
export type FitSlot = 'module' | 'drones' | 'cargo';

export interface FitItem {
  name: string;
  qty: number;
  slot: FitSlot;
}

/** Un fit tal como viene del juego (portapapeles o archivo). */
export interface EveFit {
  name: string;
  ship: string;
  items: FitItem[];
  source: 'eft' | 'xml';
}

/** Módulos del advisor, con las ranuras tal como las recomienda el plan. */
export interface FitSlots {
  high: string[];
  mid: string[];
  low: string[];
  rigs: string[];
  drones: string[];
  ammo: string[];
}

/** Un fit listo para exportar: lo que el plan recomienda para una actividad. */
export interface ExportableFit {
  ship: string;
  name: string;
  slots: FitSlots;
}

export interface FitGap {
  name: string;
  /** Cuántas unidades pide el fit recomendado. */
  need: number;
  /** Cuántas trae el fit importado. */
  have: number;
}

export interface FitComparison {
  /** Piezas distintas que pide el fit recomendado. */
  need: number;
  covered: FitGap[];
  missing: FitGap[];
  /** Lo que el fit importado trae de más (no cuenta para el plan). */
  extra: string[];
}

/** Un fit guardado y para qué actividades del plan sirve. */
export interface StoredFit extends EveFit {
  importedAt: string;
  matches: FitMatch[];
}

export interface FitMatch {
  activityId: string;
  activityName: string;
  need: number;
  covered: number;
  missing: FitGap[];
}

const FITS_FILE = 'fits.json';

/**
 * "Warrior II x2" → Warrior II ×2. Acepta también "x 2", "×2" y el prefijo que
 * usa el LLM en los fits ("1x Small Shield Extender II", "2 x Warrior I").
 */
export function parseFitQty(raw: string): { name: string; qty: number } {
  const text = raw.trim();
  const trailing = text.match(/^(.*?)\s*[x×]\s*(\d+)$/i);
  if (trailing) return { name: trailing[1]!.trim(), qty: Math.max(1, Math.round(Number(trailing[2]))) };
  const leading = text.match(/^(\d+)\s*[x×]\s*(.+)$/i);
  if (leading) return { name: leading[2]!.trim(), qty: Math.max(1, Math.round(Number(leading[1]))) };
  return { name: text, qty: 1 };
}

const EMPTY_SLOT = /^\[empty\s+\w+\s+slot\]$/i;

function cleanLine(line: string): string {
  return line
    .replace(/\s*\/offline\s*$/i, '')
    .replace(/^\*+|\*+$/g, '')
    .trim();
}

/** Bloque de líneas separado por líneas en blanco; recuerda cuántas lo precedían. */
interface Block {
  lines: string[];
  blanksBefore: number;
}

function blocksOf(text: string): Block[] {
  const out: Block[] = [];
  let lines: string[] = [];
  let pending = 0;
  let blanksBefore = 0;
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim()) {
      if (lines.length) {
        out.push({ lines, blanksBefore });
        lines = [];
      }
      pending += 1;
      continue;
    }
    if (!lines.length) {
      blanksBefore = pending;
      pending = 0;
    }
    lines.push(raw.trim());
  }
  if (lines.length) out.push({ lines, blanksBefore });
  return out;
}

function itemsFromLines(lines: string[], slot: FitSlot): FitItem[] {
  const out: FitItem[] = [];
  for (const line of lines) {
    if (EMPTY_SLOT.test(line)) continue;
    const clean = cleanLine(line);
    if (!clean) continue;
    // Una línea puede llevar módulo y carga: "125mm Railgun I, Antimatter Charge S".
    for (const part of clean.split(',')) {
      const { name, qty } = parseFitQty(part);
      if (name) out.push({ name, qty, slot });
    }
  }
  return out;
}

/** Junta duplicados (mismo nombre y misma ranura) sumando cantidades. */
function mergeItems(items: FitItem[]): FitItem[] {
  const map = new Map<string, FitItem>();
  for (const it of items) {
    const key = `${it.slot}:${it.name.toLowerCase()}`;
    const prev = map.get(key);
    if (prev) prev.qty += it.qty;
    else map.set(key, { ...it });
  }
  return [...map.values()];
}

/**
 * Portapapeles del juego (EFT): primera línea `[Nave, Nombre]`, luego las
 * secciones low, med, high, rigs, subsystems y services separadas por UNA línea
 * en blanco, y después drones y carga separadas por DOS.
 */
export function parseEft(text: string): EveFit | null {
  const all = text.split(/\r?\n/);
  // La cabecera es su propia línea y la primera sección de módulos va pegada
  // debajo: los bloques empiezan después del título, no en él.
  const start = all.findIndex((l) => l.trim());
  if (start < 0) return null;
  const header = all[start]!.trim().replace(/^\[/, '').replace(/\]$/, '');
  const comma = header.indexOf(',');
  if (comma < 0) return null;
  const ship = header.slice(0, comma).trim();
  if (!ship) return null;
  const name = header.slice(comma + 1).trim() || ship;

  const rest = blocksOf(all.slice(start + 1).join('\n'));
  const split = rest.findIndex((b) => b.blanksBefore >= 2);
  const modules = split === -1 ? rest : rest.slice(0, split);
  const tail = split === -1 ? [] : rest.slice(split);
  const drones = tail[0];
  const cargo = tail[1];

  return {
    name,
    ship,
    source: 'eft',
    items: mergeItems([
      ...modules.flatMap((b) => itemsFromLines(b.lines, 'module')),
      ...(drones ? itemsFromLines(drones.lines, 'drones') : []),
      ...(cargo ? itemsFromLines(cargo.lines, 'cargo') : []),
    ]),
  };
}

function attrsOf(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of raw.matchAll(/([:\w-]+)\s*=\s*"([^"]*)"/g)) out[m[1]!.toLowerCase()] = m[2]!;
  return out;
}

function unescapeXml(raw: string): string {
  return raw
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

/**
 * Un cliente localizado exporta `<localized hint="Heron">Heron*</localized>`
 * (el nombre traducido fuera y el inglés en el hint): nos quedamos con el inglés.
 */
function plainTypeName(raw: string): string {
  const value = unescapeXml(raw).trim();
  const localized = value.match(/<localized\s+hint="([^"]*)"/i);
  if (localized) return cleanLine(unescapeXml(localized[1]!));
  return cleanLine(value.replace(/<[^>]*>/g, ''));
}

function slotFromXml(raw: string): FitSlot {
  const s = raw.toLowerCase();
  if (s.includes('drone') || s.includes('fighter')) return 'drones';
  if (s.includes('cargo')) return 'cargo';
  return 'module';
}

/** Archivo XML de fits del juego (`Exportar como archivo` / `Importar desde archivo`). */
export function parseFittingXml(text: string): EveFit[] {
  const out: EveFit[] = [];
  for (const block of text.matchAll(/<fitting\b([^>]*)>([\s\S]*?)<\/fitting>/gi)) {
    const body = block[2]!;
    const ship = plainTypeName(attrsOf(/<shipType\b([^>]*)/i.exec(body)?.[1] ?? '')['value'] ?? '');
    if (!ship) continue;
    const nameAttr = attrsOf(block[1]!)['name'];
    const items: FitItem[] = [];
    for (const hw of body.matchAll(/<hardware\b([^>]*?)\/?>/gi)) {
      const attrs = attrsOf(hw[1]!);
      const type = plainTypeName(attrs['type'] ?? '');
      if (!type) continue;
      const qty = Math.max(1, Math.round(Number(attrs['qty'] ?? 1)) || 1);
      items.push({ name: type, qty, slot: slotFromXml(attrs['slot'] ?? '') });
    }
    out.push({
      name: nameAttr ? cleanLine(unescapeXml(nameAttr)) || ship : ship,
      ship,
      items: mergeItems(items),
      source: 'xml',
    });
  }
  return out;
}

/** Acepta tanto el pegado del portapapeles (EFT) como un archivo XML del juego. */
export function parseFitText(text: string): EveFit[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (/^(<\?xml|<fittings\b|<fitting\b)/i.test(trimmed)) return parseFittingXml(trimmed);
  const one = parseEft(trimmed);
  return one ? [one] : [];
}

function eftBlock(name: 'low' | 'med' | 'high' | 'rig', items: string[]): string[] {
  const out: string[] = [];
  for (const raw of items) {
    const { name: item, qty } = parseFitQty(raw);
    if (!item) continue;
    // Una línea por ranura: "3x Cargohold II" son tres módulos montados, no un
    // módulo con cantidad, y el juego solo entiende nombres en las líneas.
    for (let i = 0; i < qty; i += 1) out.push(cleanLine(item));
  }
  // El marcador de ranura vacía es válido al importar y mantiene el orden fijo.
  return out.length ? out : [`[Empty ${name} slot]`];
}

const withQty = (raw: string): string => {
  const { name, qty } = parseFitQty(raw);
  return name ? `${name} x${qty}` : '';
};

/**
 * Genera el texto del portapapeles: `[Nave, Fit]`, low, med, high y rigs
 * separados por una línea en blanco, drones y carga tras dos.
 */
export function toEft(fit: ExportableFit): string {
  const s = fit.slots;
  const drones = s.drones.map(withQty).filter(Boolean);
  const cargo = s.ammo.map(withQty).filter(Boolean);
  return (
    [
      `[${fit.ship}, ${fit.name}]`,
      ...eftBlock('low', s.low),
      '',
      ...eftBlock('med', s.mid),
      '',
      ...eftBlock('high', s.high),
      '',
      ...eftBlock('rig', s.rigs),
      '',
      '',
      ...drones,
      '',
      ...cargo,
    ].join('\n') + '\n'
  );
}

function escapeXml(s: string): string {
  return s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]!),
  );
}

/** Archivo XML multi-fit, con los nombres de ranura que espera el juego. */
export function toFittingXml(fits: ExportableFit[], description = 'Recomendado por EVE Advisor'): string {
  const lines = ['<?xml version="1.0" ?>', '<fittings>'];
  for (const fit of fits) {
    const s = fit.slots;
    lines.push(`\t<fitting name="${escapeXml(fit.name)}">`);
    lines.push(`\t\t<description value="${escapeXml(description)}"/>`);
    lines.push(`\t\t<shipType value="${escapeXml(fit.ship)}"/>`);
    const groups: Array<[string[] | undefined, string]> = [
      [s.low, 'low slot'],
      [s.mid, 'med slot'],
      [s.high, 'hi slot'],
      [s.rigs, 'rig slot'],
    ];
    for (const [items, prefix] of groups) {
      // Igual que en el EFT: cada unidad ocupa su ranura (slot 0, slot 1…).
      let slot = 0;
      for (const raw of items ?? []) {
        const { name, qty } = parseFitQty(raw);
        if (!name) continue;
        for (let i = 0; i < qty; i += 1) {
          lines.push(`\t\t<hardware slot="${prefix} ${slot}" type="${escapeXml(name)}"/>`);
          slot += 1;
        }
      }
    }
    for (const raw of s.drones) {
      const { name, qty } = parseFitQty(raw);
      if (name) lines.push(`\t\t<hardware qty="${qty}" slot="drone bay" type="${escapeXml(name)}"/>`);
    }
    for (const raw of s.ammo) {
      const { name, qty } = parseFitQty(raw);
      if (name) lines.push(`\t\t<hardware qty="${qty}" slot="cargo" type="${escapeXml(name)}"/>`);
    }
    lines.push('\t</fitting>');
  }
  lines.push('</fittings>');
  return lines.join('\n') + '\n';
}

function countByName(items: Array<{ name: string; qty: number }>): Map<string, { name: string; qty: number }> {
  const map = new Map<string, { name: string; qty: number }>();
  for (const it of items) {
    const key = it.name.toLowerCase();
    const prev = map.get(key);
    if (prev) prev.qty += it.qty;
    else map.set(key, { name: it.name, qty: it.qty });
  }
  return map;
}

/** Cuánto del fit recomendado trae ya un fit importado (se compara por nombre). */
export function compareFit(slots: FitSlots, imported: EveFit): FitComparison {
  const wanted = countByName(
    [...slots.high, ...slots.mid, ...slots.low, ...slots.rigs, ...slots.drones, ...slots.ammo]
      .map(parseFitQty)
      .filter((i) => i.name),
  );
  const have = countByName(imported.items);
  const covered: FitGap[] = [];
  const missing: FitGap[] = [];
  for (const [key, want] of wanted) {
    const gap: FitGap = { name: want.name, need: want.qty, have: have.get(key)?.qty ?? 0 };
    if (gap.have >= gap.need) covered.push(gap);
    else missing.push(gap);
  }
  const extra = [...have.entries()].filter(([key]) => !wanted.has(key)).map(([, v]) => v.name);
  return { need: wanted.size, covered, missing, extra };
}

/** Recomendación de una actividad: la nave y las ranuras, con su id para cruzarlos. */
export interface FitSource {
  activityId: string;
  activityName: string;
  ship: string;
  slots: FitSlots;
}

export function storedFits(): StoredFit[] {
  return readJson<StoredFit[]>(dataFile(FITS_FILE), []);
}

function writeFits(fits: StoredFit[]): void {
  writeJson(dataFile(FITS_FILE), fits);
}

const sameFit = (a: { ship: string; name: string }, b: { ship: string; name: string }): boolean =>
  a.ship.toLowerCase() === b.ship.toLowerCase() && a.name.toLowerCase() === b.name.toLowerCase();

/** Guarda lo que se pegó (uno o varios fits); si ya existía el mismo, lo reemplaza. */
export function importFitText(text: string): { added: StoredFit[]; fits: StoredFit[] } {
  const parsed = parseFitText(text);
  const store = storedFits();
  const added: StoredFit[] = [];
  for (const fit of parsed) {
    const entry: StoredFit = { ...fit, importedAt: new Date().toISOString(), matches: [] };
    const idx = store.findIndex((s) => sameFit(s, fit));
    if (idx >= 0) store[idx] = entry;
    else store.push(entry);
    added.push(entry);
  }
  if (added.length) writeFits(store);
  return { added, fits: store };
}

/** Borra un fit guardado por nave y nombre. */
export function forgetFit(ship: string, name: string): StoredFit[] {
  const rest = storedFits().filter((f) => !sameFit(f, { ship, name }));
  writeFits(rest);
  return rest;
}

/**
 * Los fits guardados, cada uno con lo que aporta al plan actual: para qué
 * actividades sirve (misma nave) y cuánto le queda por cubrir del recomendado.
 */
export function fitsWithMatches(sources: FitSource[]): StoredFit[] {
  return storedFits().map((fit) => {
    const matches: FitMatch[] = [];
    for (const src of sources) {
      if (!src.ship || src.ship.toLowerCase() !== fit.ship.toLowerCase()) continue;
      const cmp = compareFit(src.slots, fit);
      if (!cmp.need) continue;
      matches.push({
        activityId: src.activityId,
        activityName: src.activityName,
        need: cmp.need,
        covered: cmp.covered.length,
        missing: cmp.missing,
      });
    }
    return { ...fit, matches };
  });
}
