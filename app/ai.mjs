const focuses = ['evidence', 'rule', 'next'];

function factsFor(challenge) {
  const { completed, missing, suggestion } = challenge.assessment;
  return { completed, missing: missing.length, suggestion,
    target: challenge.rules.targetDays, minutes: challenge.rules.minutesPerDay };
}

function explain(facts, focus) {
  const evidence = `目前有 ${facts.completed} 天达到每日 ${facts.minutes} 分钟的标准。`;
  const rule = `这轮目标是 ${facts.target} 天，单日最多计一次。`;
  let next;
  if (facts.suggestion === 'achieved') next = '按已有记录，建议标记为已达成。核对后可确认结果。';
  else if (facts.suggestion === 'missed') {
    const limit = facts.missing ? `即使余下 ${facts.missing} 天全部达标，仍达不到目标。` : '';
    next = `${limit}按已有记录，建议标记为未达成。核对后可确认结果。`;
  } else next = `尚有 ${facts.missing} 天未记录，可能改变结果。请核对下方列出的日期。`;
  const parts = { evidence, rule, next };
  return [focus, ...focuses.filter(value => value !== focus)].map(value => parts[value]).join('');
}

export function createExplainer({ apiKey, model, transport = fetch } = {}) {
  const cache = new Map();
  const inflight = new Map();
  const maxPending = 8;
  const maxCache = 128;

  async function chooseFocus(facts) {
    const response = await transport('https://api.openai.com/v1/responses', {
      method: 'POST',
      signal: AbortSignal.timeout(5000),
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model, store: false, max_output_tokens: 160,
        instructions: 'Choose which fact category to lead with in a brief explanation of a Chinese reading challenge. Use only the given anonymized counts and status. When missing days can change the result, favor the next step. Never decide the result. Return the focus only.',
        input: JSON.stringify(facts),
        text: { format: { type: 'json_schema', name: 'reading_explanation',
          strict: true,
          schema: { type: 'object', properties: { focus: { type: 'string', enum: focuses } },
            required: ['focus'], additionalProperties: false } } },
      }),
    });
    if (!response.ok) return null;
    const body = await response.json();
    if (body.status !== 'completed' || !Array.isArray(body.output)) return null;
    const text = body.output.filter(item => item.type === 'message').flatMap(item => item.content ?? [])
      .find(item => item.type === 'output_text')?.text;
    const result = JSON.parse(text);
    return focuses.includes(result.focus) ? result.focus : null;
  }

  return async function summarize(challenge) {
    const facts = factsFor(challenge);
    const key = JSON.stringify(facts);
    const revision = challenge.recordRevision;
    let focus = cache.get(key);
    if (!focus && model && apiKey) {
      let request = inflight.get(key);
      if (!request && inflight.size < maxPending) {
        request = chooseFocus(facts).catch(() => null).then(result => {
          if (result) {
            if (cache.size >= maxCache) cache.delete(cache.keys().next().value);
            cache.set(key, result);
          }
          return result;
        }).finally(() => inflight.delete(key));
        inflight.set(key, request);
      }
      if (request) focus = await request;
    }
    return { source: focus ? 'ai' : 'rules', text: explain(facts, focus ?? 'evidence'), revision };
  };
}
