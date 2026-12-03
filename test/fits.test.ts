import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

process.env.RATTING_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'eve-ratting-fits-'));

const { forgetFit, importFitText, parseEft, parseFitText, storedFits } = await import('../src/fits.ts');
const { estimateShipPower } = await import('../src/anomalies.ts');

const EFT = `[Gila, Ratting Angel]
Damage Control II
Drone Damage Amplifier II

10MN Afterburner II
Large Shield Extender II
Large Shield Extender II
Multispectrum Shield Hardener II

Rapid Light Missile Launcher II
Rapid Light Missile Launcher II

Medium Core Defense Field Extender II


Vespa II x4
`;

test('parseEft entiende el portapapeles del juego', () => {
  const fit = parseEft(EFT);
  assert.ok(fit);
  assert.equal(fit!.ship, 'Gila');
  assert.equal(fit!.name, 'Ratting Angel');
  assert.ok(fit!.items.some((i) => i.name === 'Large Shield Extender II' && i.slot === 'module'));
  assert.ok(fit!.items.some((i) => i.name === 'Vespa II' && i.slot === 'drones' && i.qty === 4));
});

test('parseFitText acepta EFT y XML del juego', () => {
  const eft = parseFitText(EFT);
  assert.equal(eft.length, 1);

  const xml = `<?xml version="1.0" ?><fittings><fitting name="X"><shipType value="Gila"/><hardware slot="hi slot 0" type="Rapid Light Missile Launcher II"/></fitting></fittings>`;
  const parsed = parseFitText(xml);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0]?.ship, 'Gila');
});

test('importa, lista y olvida un fit local', () => {
  const first = importFitText(EFT);
  assert.equal(first.added.length, 1);
  assert.equal(storedFits().length, 1);

  const second = importFitText(EFT.replace('Ratting Angel', 'Ratting Angel 2'));
  assert.equal(second.fits.length, 2, 'otro nombre es otro fit');

  const gila = estimateShipPower({
    name: 'Gila',
    group: 'Cruiser',
    items: first.added[0]!.items,
  });
  assert.ok(gila.power >= 5.2, `el fit importado debe alimentar la estimación (${gila.power})`);

  const rest = forgetFit('Gila', 'Ratting Angel 2');
  assert.equal(rest.length, 1);
  assert.equal(rest[0]?.name, 'Ratting Angel');
});
