// Factor local para corregir las estimaciones del catálogo con sesiones reales.
// No toca el juego ni el catálogo fuente: solo multiplica el ISK mostrado.
import { dataFile, readJson, writeJson } from './util.ts';

const FILE = 'calibration.json';
export const MIN_FACTOR = 0.25;
export const MAX_FACTOR = 3;

interface CalibrationFile {
  /** Factor real / estimado; 1 = catálogo sin ajustar. */
  factor: number;
  updatedAt: string | null;
}

function normalize(factor: number): number {
  if (!Number.isFinite(factor) || factor <= 0) return 1;
  return Math.round(Math.min(MAX_FACTOR, Math.max(MIN_FACTOR, factor)) * 100) / 100;
}

function read(): CalibrationFile {
  const raw = readJson<Partial<CalibrationFile>>(dataFile(FILE), {});
  return {
    factor: normalize(Number(raw.factor ?? 1)),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
  };
}

export function getCatalogFactor(): number {
  return read().factor;
}

export function getCalibrationInfo(): { factor: number; updatedAt: string | null } {
  return read();
}

/** Guarda el factor y devuelve el valor ya normalizado. */
export function setCatalogFactor(factor: number): number {
  const value = normalize(factor);
  writeJson(dataFile(FILE), { factor: value, updatedAt: new Date().toISOString() });
  return value;
}

export function resetCatalogFactor(): number {
  writeJson(dataFile(FILE), { factor: 1, updatedAt: null });
  return 1;
}
