import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

process.env.RATTING_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'eve-ratting-calibration-'));

const { getCatalogFactor, resetCatalogFactor, setCatalogFactor } = await import(
  '../src/calibration.ts'
);

test('guarda, normaliza y resetea el factor de calibración', () => {
  assert.equal(getCatalogFactor(), 1);
  assert.equal(setCatalogFactor(0.6), 0.6);
  assert.equal(getCatalogFactor(), 0.6);
  assert.equal(setCatalogFactor(99), 3);
  assert.equal(resetCatalogFactor(), 1);
  assert.equal(getCatalogFactor(), 1);
});
