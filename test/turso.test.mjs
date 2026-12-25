// The full end-to-end suite again, with the server talking to a (fake) Turso instead of a local file.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { fakeTurso } from './fake-turso.mjs';

const turso = await fakeTurso('test-token');
process.env.TURSO_DATABASE_URL = turso.url;
process.env.TURSO_AUTH_TOKEN = 'test-token';
process.env.E2E_PORT = '3986';
after(() => {
  turso.close();
});

await import('./e2e.test.mjs');

test('everything went through Turso', () => {
  assert.ok(turso.seen.requests > 200, `${turso.seen.requests} requests`);
  assert.equal(turso.seen.refused, 0);
});
