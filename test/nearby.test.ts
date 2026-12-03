import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

process.env.RATTING_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'eve-ratting-nearby-'));

const JITA = 30000142;
const PERIMETER = 30000144;

function response(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

globalThis.fetch = (async (input: unknown) => {
  const url = String(input);
  if (url.includes(`/universe/systems/${JITA}/`)) {
    return response({
      name: 'Jita',
      security_status: 0.95,
      constellation_id: 20000020,
      stargates: [50000001],
    });
  }
  if (url.includes(`/universe/systems/${PERIMETER}/`)) {
    return response({
      name: 'Perimeter',
      security_status: 0.9,
      constellation_id: 20000020,
      stargates: [],
    });
  }
  if (url.includes('/universe/stargates/50000001/')) {
    return response({ destination: { system_id: PERIMETER } });
  }
  if (url.includes('/universe/constellations/20000020/')) {
    return response({ region_id: 10000002 });
  }
  if (url.includes('/universe/regions/10000002/')) {
    return response({ name: 'The Forge' });
  }
  return response({ error: 'not found' }, 404);
}) as unknown as typeof fetch;

const { nearbySystems } = await import('../src/nearby.ts');

test('nearbySystems recorre stargates y calcula la mejor anomalía por sistema', async () => {
  const systems = await nearbySystems({
    systemId: JITA,
    hops: 2,
    power: 5.4,
    shipName: 'Gila',
    shipTank: 'escudo',
  });

  assert.ok(systems.length >= 2);
  const jita = systems.find((s) => s.name === 'Jita');
  const perimeter = systems.find((s) => s.name === 'Perimeter');
  assert.ok(jita);
  assert.ok(perimeter);
  assert.equal(jita!.jumps, 0);
  assert.equal(perimeter!.jumps, 1);
  assert.equal(jita!.region, 'The Forge');
  assert.equal(jita!.faction, 'Guristas');
  assert.ok(jita!.best, 'Jita debe tener una anomalía recomendada');
  assert.ok((jita!.best?.iskPerHour ?? 0) > 0);
});

test('filtra sistemas cercanos por seguridad y facción', async () => {
  const high = await nearbySystems({
    systemId: JITA,
    hops: 4,
    power: 5.4,
    space: 'high',
    faction: 'Guristas',
  });
  assert.equal(high.length, 2);
  assert.ok(high.every((s) => s.security >= 0.5));
  assert.ok(high.every((s) => s.faction === 'Guristas'));

  const nullsec = await nearbySystems({ systemId: JITA, hops: 3, power: 5.4, space: 'null' });
  assert.equal(nullsec.length, 0);

  const sansha = await nearbySystems({
    systemId: JITA,
    hops: 3,
    power: 5.4,
    faction: "Sansha's Nation",
  });
  assert.equal(sansha.length, 0);
});
