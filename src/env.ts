// Configuración local: .env.example < .env < variables de proceso.
// Sin dependencias: el .env se parsea a mano.
import fs from 'node:fs';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '..');
/** Los tests pueden apuntar a un directorio temporal. */
export const DATA_DIR = process.env.RATTING_DATA_DIR || path.join(ROOT, 'data');
export const PUBLIC_DIR = path.join(ROOT, 'public');

fs.mkdirSync(DATA_DIR, { recursive: true });

function parseEnvFile(file: string): Record<string, string> {
  if (!fs.existsSync(file)) return {};
  const out: Record<string, string> = {};
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    out[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
  }
  return out;
}

const fromFiles = {
  ...parseEnvFile(path.join(ROOT, '.env.example')),
  ...parseEnvFile(path.join(ROOT, '.env')),
};

export const env: Record<string, string> = { ...fromFiles, ...(process.env as Record<string, string>) };

export const PORT = Number(env.PORT || 8899);
export const BASE_URL = `http://localhost:${PORT}`;
export const REDIRECT_URI = env.EVE_REDIRECT_URI || `${BASE_URL}/callback`;

/**
 * Solo lectura. Sin wallet, sin industria y sin LLM: la app únicamente necesita
 * saber quién eres, dónde estás, qué nave llevas y qué fits tienes guardados.
 */
export const DEFAULT_SCOPES = [
  'esi-skills.read_skills.v1',
  'esi-location.read_location.v1',
  'esi-location.read_ship_type.v1',
  'esi-location.read_online.v1',
  'esi-assets.read_assets.v1',
  'esi-fittings.read_fittings.v1',
  'esi-wallet.read_character_wallet.v1',
];

export const SCOPES = (env.EVE_SCOPES ? env.EVE_SCOPES.split(/\s+/).filter(Boolean) : DEFAULT_SCOPES).join(' ');

/** Set mínimo si la app de CCP no tiene todos los scopes habilitados. */
export const CORE_SCOPES = [
  'esi-location.read_location.v1',
  'esi-location.read_ship_type.v1',
  'esi-assets.read_assets.v1',
].join(' ');
