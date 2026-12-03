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
  sessionCalibration,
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

test('calibra el catálogo comparando ISK real y estimado por anomalía', () => {
  const cal = sessionCalibration([
    {
      id: 's1',
      ship: 'Myrmidon',
      system: '67Y-NR',
      systemId: 30000791,
      security: -0.2,
      anomaly: 'Angel Forsaken Hub',
      expectedIskPerHour: 100_000_000,
      startedAt: '2026-01-01T00:00:00.000Z',
      endedAt: '2026-01-01T01:00:00.000Z',
      ticks: ['2026-01-01T00:20:00.000Z'],
      journalIncome: 60_000_000,
      journalBounty: 60_000_000,
      journalEss: 0,
      journalEntries: 3,
      durationHours: 1,
      tickHours: 0.33,
      journalIskPerHour: 60_000_000,
      estimatedIsk: 100_000_000,
    },
  ]);

  assert.equal(cal.samples, 1);
  assert.equal(cal.factor, 0.6);
  assert.equal(cal.realIskPerHour, 60_000_000);
  assert.equal(cal.expectedIskPerHour, 100_000_000);
  assert.equal(cal.byAnomaly[0]?.anomaly, 'Angel Forsaken Hub');
  assert.equal(cal.byAnomaly[0]?.factor, 0.6);
  assert.equal(cal.bySystem[0]?.system, '67Y-NR');
  assert.equal(cal.bySystem[0]?.security, -0.2);
  assert.equal(cal.bySystem[0]?.factor, 0.6);
  assert.equal(cal.bySecurity[0]?.space, 'null');
  assert.equal(cal.bySecurity[0]?.factor, 0.6);
  assert.equal(cal.evolution.length, 1);
  assert.equal(cal.evolution[0]?.cumulativeFactor, 0.6);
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
