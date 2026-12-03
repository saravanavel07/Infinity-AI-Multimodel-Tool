import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  hashPassword,
  verifyPassword,
  signSessionToken,
  verifySessionToken,
  resolveSafePath,
  runSandboxedJavaScript,
} from '../server/core/security.ts';
import { computeCsvAnalytics } from '../server/ai/tools/workspaceTools.ts';

test('scrypt password hashing and verification', () => {
  const hash = hashPassword('Enterprise-Pass-2026');
  assert.equal(verifyPassword('Enterprise-Pass-2026', hash), true);
  assert.equal(verifyPassword('WrongPassword', hash), false);
});

test('HMAC session token signing and verification', () => {
  const token = signSessionToken({
    userId: 'usr_test123',
    email: 'analyst@infinity.local',
    name: 'Analyst',
    role: 'member',
  });
  const decoded = verifySessionToken(token);
  assert.ok(decoded);
  assert.equal(decoded.userId, 'usr_test123');
  assert.equal(verifySessionToken(`${token}tampered`), null);
});

test('path traversal confinement stays inside base directory', () => {
  const base = path.resolve(process.cwd(), 'data', 'uploads');
  const safe = resolveSafePath(base, '../../etc/passwd');
  assert.equal(safe.startsWith(base + path.sep), true);
  assert.equal(path.basename(safe), 'passwd');
});

test('sandboxed VM blocks forbidden Node/network globals and evaluates pure JS', () => {
  const blocked = runSandboxedJavaScript('process.exit(1)');
  assert.equal(blocked.success, false);
  assert.ok(blocked.error?.includes('Blocked identifier'));

  const ok = runSandboxedJavaScript('const x = [2, 4, 6]; console.log("ok"); x.reduce((a, b) => a + b, 0);');
  assert.equal(ok.success, true);
  assert.equal(ok.output, '12');
  assert.deepEqual(ok.logs, ['ok']);
});

test('CSV statistical analyzer computes numeric summaries and chart suggestions', () => {
  const csv = 'month,revenue,region\nJan,100,North\nFeb,150,South\nMar,200,North\n';
  const stats = computeCsvAnalytics(csv, 'sales.csv');
  assert.ok(stats);
  assert.equal(stats.rowCount, 3);
  assert.equal(stats.columnCount, 3);
  const rev = stats.columns.find((c) => c.name === 'revenue');
  assert.equal(rev?.type, 'numeric');
  assert.equal(rev?.mean, 150);
  assert.equal(stats.chartSuggestion?.values.length, 3);
});
