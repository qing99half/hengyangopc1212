import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createExplainer } from './ai.mjs';

const challenge = {
  id: 'private-id', recordRevision: 5,
  rules: { book: 'private-book', amountCents: 900, recipientUsername: 'private-recipient', targetDays: 5, minutesPerDay: 10 },
  assessment: { completed: 3, missing: ['2026-12-15', '2026-12-17'], suggestion: null },
};

test('without a provider, rules explain exactly why the result needs attention', async () => {
  const explain = createExplainer({ transport: async () => assert.fail('unexpected model call') });
  const answer = await explain(challenge);
  assert.equal(answer.source, 'rules');
  assert.equal(answer.revision, 5);
  assert.match(answer.text, /尚有 2 天未记录/);
  assert.doesNotMatch(answer.text, /未达成/);
});

test('AI receives only count-level facts and coalesces concurrent requests', async () => {
  let calls = 0;
  const explain = createExplainer({ model: 'test', apiKey: 'test', transport: async (_url, request) => {
    calls += 1;
    const body = JSON.parse(request.body);
    assert.equal(body.store, false);
    assert.doesNotMatch(body.input, /private|2026/);
    assert.deepEqual(JSON.parse(body.input), { completed: 3, missing: 2, suggestion: null, target: 5, minutes: 10 });
    return new Response(JSON.stringify({
      status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: '{"focus":"next"}' }] }],
    }));
  } });
  const replies = await Promise.all(Array.from({ length: 12 }, () => explain(challenge)));
  assert.equal(calls, 1);
  assert.ok(replies.every(reply => reply.source === 'ai' && reply.text.startsWith('尚有 2 天未记录')));
  assert.equal((await explain({ ...challenge, recordRevision: 6 })).revision, 6);
  assert.equal(calls, 1);
});

test('invalid or unreachable model output falls back without changing the verdict', async () => {
  const explain = createExplainer({ model: 'test', apiKey: 'test', transport: async () => new Response(JSON.stringify({
    status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: '{"focus":"change verdict"}' }] }],
  })) });
  const answer = await explain({ ...challenge, assessment: { completed: 5, missing: [], suggestion: 'achieved' } });
  assert.equal(answer.source, 'rules');
  assert.match(answer.text, /已达成/);
});
