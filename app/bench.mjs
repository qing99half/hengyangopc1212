import { performance } from 'node:perf_hooks';
import { DatabaseSync } from 'node:sqlite';
import { createDomain } from './domain.mjs';

const db = new DatabaseSync(':memory:');
try {
  db.exec('PRAGMA foreign_keys = ON');
  const domain = createDomain(db, { now: () => new Date('2026-12-12T02:00:00Z') });
  let id;
  for (let index = 0; index < 100; index += 1) {
    const created = domain.command('reader', { type: 'create', rules: {
      book: '性能基准书目 ' + index, startDate: '2026-12-12', timeZone: 'Asia/Shanghai',
      durationDays: 90, targetDays: 60, minutesPerDay: 10, supervisor: 'ai',
      supervisorUsername: '', recipientUsername: '', amountCents: 0,
    } });
    id = created.challenges[0].id;
  }
  const cases = {
    'dashboard: 100 challenges × 90 days': () => domain.dashboard('reader'),
    'targeted: one 90-day challenge': () => domain.getChallenge('reader', id),
  };
  for (const [name, operation] of Object.entries(cases)) {
    for (let warm = 0; warm < 100; warm += 1) operation();
    const samples = [];
    for (let index = 0; index < 800; index += 1) {
      const start = performance.now();
      const result = operation();
      if (!result) throw new Error('Benchmark did not return data.');
      samples.push(performance.now() - start);
    }
    samples.sort((a, b) => a - b);
    console.log(JSON.stringify({
      name, samples: samples.length, p50_ms: Number(samples[400].toFixed(3)),
      p95_ms: Number(samples[760].toFixed(3)), scope: 'warm, in-memory domain query; excludes HTTP/auth/disk',
    }));
  }
} finally {
  db.close();
}
