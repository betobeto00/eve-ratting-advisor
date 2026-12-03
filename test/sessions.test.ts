import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

process.env.RATTING_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'eve-ratting-sessions-'));

const {
  SessionError,
  activeSession,
  addTick,
  sessionPayload,
  startSession,
  stopSession,
} = await import('../src/sessions.ts');

test('inicia, marca ticks y termina una sesión con ingreso del journal', async () => {
  const started = startSession({
    ship: 'Myrmidon',
    system: '67Y-NR',
    anomaly: 'Angel Forsaken Hub',
    expectedIskPerHour: 117_000_000,
  });

  assert.equal(started.ship, 'Myrmidon');
  assert.equal(activeSession()?.id, started.id);

  addTick();
  addTick(started.id);
  await new Promise((resolve) => setTimeout(resolve, 10));
  const stopped = stopSession(started.id, {
    income: 30_000_000,
    bounty: 30_000_000,
    ess: 0,
    entries: 2,
  });

  assert.equal(stopped.ticks.length, 2);
  assert.ok(stopped.endedAt);
  assert.equal(stopped.journalIncome, 30_000_000);
  assert.ok((stopped.journalIskPerHour ?? 0) > 0);
  assert.ok((stopped.estimatedIsk ?? 0) > 0);

  const payload = sessionPayload();
  assert.equal(payload.active, null);
  assert.equal(payload.sessions[0]?.id, stopped.id);
  assert.equal(payload.byShip[0]?.ship, 'Myrmidon');
  assert.equal(payload.byShip[0]?.journalIncome, 30_000_000);
});

test('no permite dos sesiones activas a la vez', () => {
  startSession({
    ship: 'Gila',
    system: 'Jita',
    anomaly: 'Guristas Haven',
    expectedIskPerHour: 50_000_000,
  });
  assert.throws(
    () =>
      startSession({
        ship: 'Ishtar',
        system: 'Jita',
        anomaly: 'Guristas Haven',
        expectedIskPerHour: 50_000_000,
      }),
    SessionError,
  );
});
