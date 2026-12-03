import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

process.env.RATTING_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'eve-ratting-journal-'));

const { JOURNAL_WINDOW_DAYS, journalIncomeBetween, summarizeJournal } = await import('../src/profile.ts');
const cutoff = () => Date.now() - JOURNAL_WINDOW_DAYS * 86_400_000;
const day = (offset: number) => new Date(Date.now() - offset * 86_400_000).toISOString();

test('summarizeJournal separa bounties, ESS y el resto del ingreso', () => {
  const j = summarizeJournal(
    [
      { date: day(1), amount: 1_000, ref_type: 'bounty_prizes' },
      { date: day(1), amount: 2_000, ref_type: 'bounty_prizes' },
      { date: day(2), amount: 500, ref_type: 'ess_escrow_transfer' },
      { date: day(2), amount: 300, ref_type: 'market_transaction' },
      { date: day(2), amount: -100, ref_type: 'brokers_fee' },
      { date: day(60), amount: 99_999, ref_type: 'bounty_prizes' },
    ],
    cutoff(),
  );

  assert.equal(j.entries, 5, 'la fila de hace 60 días queda fuera');
  assert.equal(j.income, 3_800);
  assert.equal(j.expense, 100);
  assert.equal(j.net, 3_700);
  assert.equal(j.daysWithIncome, 2);
  assert.equal(j.ratting.bountyIncome, 3_000);
  assert.equal(j.ratting.essIncome, 500);
  assert.equal(j.ratting.income, 3_500);
  assert.equal(j.ratting.entries, 2, 'solo los dos ticks de bounty');
  assert.equal(j.ratting.hours, 0.7, '2 ticks × 20 min');
  assert.equal(j.ratting.iskPerHour, 5_250);
  assert.ok(j.top.some((t) => t.ref === 'bounty_prizes'));
});

test('sin movimientos de ratting el ISK/h queda sin dato', () => {
  const j = summarizeJournal([{ date: day(1), amount: 500, ref_type: 'market_transaction' }], cutoff());
  assert.equal(j.ratting.income, 0);
  assert.equal(j.ratting.iskPerHour, null);
  assert.equal(j.top.length, 1);
});

test('journalIncomeBetween suma solo bounty/ESS dentro de la sesión', () => {
  const from = Date.parse(day(1));
  const to = from + 60 * 60_000;
  const income = journalIncomeBetween(
    [
      { date: new Date(from + 10 * 60_000).toISOString(), amount: 1_000, ref_type: 'bounty_prizes' },
      { date: new Date(from + 20 * 60_000).toISOString(), amount: 400, ref_type: 'ess_escrow_transfer' },
      { date: new Date(from + 30 * 60_000).toISOString(), amount: 9_000, ref_type: 'market_transaction' },
      { date: new Date(from - 10 * 60_000).toISOString(), amount: 8_000, ref_type: 'bounty_prizes' },
      { date: new Date(to + 10 * 60_000).toISOString(), amount: 7_000, ref_type: 'bounty_prizes' },
    ],
    from,
    to,
  );
  assert.equal(income.income, 1_400);
  assert.equal(income.bounty, 1_000);
  assert.equal(income.ess, 400);
  assert.equal(income.entries, 2);
});

test('journal vacío devuelve ceros', () => {
  const j = summarizeJournal([], cutoff());
  assert.equal(j.entries, 0);
  assert.equal(j.avgPerDay, 0);
  assert.equal(j.ratting.iskPerHour, null);
  assert.deepEqual(j.top, []);
});
