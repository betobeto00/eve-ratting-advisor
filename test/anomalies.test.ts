import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ANOMALIES,
  estimateShipPower,
  pirateFactionForRegion,
  recommendAnomalies,
  shipGroupPower,
} from '../src/anomalies.ts';

const GILA_FIT = [
  { name: 'Large Shield Extender II', slot: 'mid' },
  { name: 'Large Shield Extender II', slot: 'mid' },
  { name: 'Multispectrum Shield Hardener II', slot: 'mid' },
  { name: '10MN Afterburner II', slot: 'mid' },
  { name: 'Rapid Light Missile Launcher II', slot: 'high' },
  { name: 'Rapid Light Missile Launcher II', slot: 'high' },
  { name: 'Drone Damage Amplifier II', slot: 'low' },
  { name: 'Medium Core Defense Field Extender II', slot: 'rig' },
  { name: 'Vespa II', slot: 'drone' },
];

test('el catálogo tiene ids únicos y rangos coherentes', () => {
  assert.ok(ANOMALIES.length > 40, `solo ${ANOMALIES.length} anomalías`);
  assert.equal(new Set(ANOMALIES.map((a) => a.id)).size, ANOMALIES.length);
  for (const a of ANOMALIES) {
    assert.ok(a.bounty[0] > 0 && a.bounty[1] >= a.bounty[0], `${a.id}: bounty`);
    assert.ok(a.loot[0] >= 0 && a.loot[1] >= a.loot[0], `${a.id}: loot`);
    assert.ok(a.minutes[0] > 0 && a.minutes[1] >= a.minutes[0], `${a.id}: minutes`);
    assert.ok(a.minPower > 0, `${a.id}: minPower`);
    assert.ok(a.space.length > 0, `${a.id}: sin espacio`);
  }
});

test('cada facción tiene nombres de anomalía únicos', () => {
  const byFaction = new Map<string, string[]>();
  for (const a of ANOMALIES) {
    const list = byFaction.get(a.faction) ?? [];
    list.push(a.name);
    byFaction.set(a.faction, list);
  }
  for (const [faction, names] of byFaction) {
    assert.equal(new Set(names).size, names.length, `${faction} tiene nombres repetidos`);
  }
});

test('infiere la facción pirata por región', () => {
  assert.equal(pirateFactionForRegion('Insmother'), 'Angel Cartel');
  assert.equal(pirateFactionForRegion('The Forge'), 'Guristas');
  assert.equal(pirateFactionForRegion('Delve'), 'Blood Raiders');
  assert.equal(pirateFactionForRegion('Stain'), "Sansha's Nation");
  assert.equal(pirateFactionForRegion('Fountain'), 'Serpentis');
  assert.equal(pirateFactionForRegion('Cobalt Edge'), 'Rogue Drones');
  assert.equal(pirateFactionForRegion('Pochven'), null);
});

test('el poder del casco distingue clases y el fit suma', () => {
  assert.ok(shipGroupPower('Cruiser') > shipGroupPower('Frigate'));
  assert.ok(shipGroupPower('Battleship') > shipGroupPower('Cruiser'));

  const bare = estimateShipPower({ name: 'Gila', group: 'Cruiser', items: [] });
  const fitted = estimateShipPower({ name: 'Gila', group: 'Cruiser', items: GILA_FIT });
  assert.equal(bare.power, 3.8, 'Gila sin fit: crucero + bonus de casco');
  assert.ok(fitted.power > bare.power, 'el fit T2 debe subir el poder');
  assert.ok(fitted.power >= 5.2, `Gila fitada debería llegar a Haven (${fitted.power})`);
  assert.equal(fitted.fit.tank, 'escudo');
  assert.match(fitted.fit.weapons, /misiles/);
});

test('en highsec no recomienda Havens ni Sanctums', () => {
  const r = recommendAnomalies({ security: 0.9, region: 'The Forge', power: 5.4 });
  assert.equal(r.faction, 'Guristas');
  assert.equal(r.space, 'high');
  assert.ok(r.sites.length > 0);
  assert.ok(r.sites.every((s) => !/Haven|Sanctum/.test(s.name)), 'highsec no tiene Haven/Sanctum');
  assert.ok(r.sites.some((s) => s.name === 'Guristas Hideaway'));
});

test('en nullsec Angel ordena lo que puedes hacer y marca lo que no', () => {
  const r = recommendAnomalies({ security: -0.2, region: 'Insmother', power: 5.4, shipName: 'Gila' });
  assert.equal(r.faction, 'Angel Cartel');
  const haven = r.sites.find((s) => s.name === 'Angel Haven');
  const sanctum = r.sites.find((s) => s.name === 'Angel Sanctum');
  assert.ok(haven, 'debería aparecer Angel Haven');
  assert.equal(haven!.fit, 'yes');
  assert.ok(sanctum, 'debería aparecer Angel Sanctum como objetivo');
  assert.equal(sanctum!.fit, 'no');
  assert.ok(r.sites[0]!.fit === 'yes', 'lo compatible va primero');
});

test('sin facción inferida muestra tipos genéricos', () => {
  const r = recommendAnomalies({ security: 0.0, region: 'Región Inventada', power: 4 });
  assert.equal(r.faction, null);
  assert.ok(r.sites.length > 0);
  assert.ok(r.sites.every((s) => s.faction === null));
  assert.ok(r.sites.some((s) => s.name.includes('cualquier facción')));
});

test('el factor de calibración escala el ISK sin cambiar la compatibilidad', () => {
  const base = recommendAnomalies({ security: -0.2, region: 'Insmother', power: 5.4, shipName: 'Gila' });
  const half = recommendAnomalies({
    security: -0.2,
    region: 'Insmother',
    power: 5.4,
    shipName: 'Gila',
    iskFactor: 0.6,
  });
  const a = base.sites[0]!;
  const b = half.sites[0]!;
  assert.equal(b.fit, a.fit);
  assert.equal(b.iskPerHour[0], Math.round(a.iskPerHour[0] * 0.6));
  assert.equal(b.iskPerHour[1], Math.round(a.iskPerHour[1] * 0.6));
  assert.equal(half.iskFactor, 0.6);
  assert.match(half.note, /factor de calibración/);
});

test('una nave sin fit no llega a un Hub', () => {
  const r = recommendAnomalies({ security: -0.2, region: 'Insmother', power: 3.0 });
  const hub = r.sites.find((s) => s.name === 'Angel Hub');
  assert.ok(hub);
  assert.equal(hub!.fit, 'no');
});
