import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { createDemoServer } from '../demo/server.mjs';

const cases = JSON.parse(readFileSync(new URL('../eval/cases.json', import.meta.url), 'utf8'));
const server = createDemoServer();
let endpoint;

before(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  endpoint = 'http://127.0.0.1:' + server.address().port + '/api/intent';
});

after(() => new Promise((resolve, reject) => {
  server.close((error) => error ? reject(error) : resolve());
}));

for (const { description, vars } of cases) {
  test(description, async () => {
    const { input, previous, expectedAction, event, time, next } = vars;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ input, previous }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { action: expectedAction, event, time, next });
  });
}

test('空输入返回可处理的错误', async () => {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ input: '   ' }),
  });
  assert.equal(response.status, 400);
  assert.equal(typeof (await response.json()).error, 'string');
});
