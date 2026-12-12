import { once } from 'node:events';
import autocannon from 'autocannon';
import { createDemoServer } from './demo/server.mjs';

const server = createDemoServer().listen(0, '127.0.0.1');
await once(server, 'listening');
const url = 'http://127.0.0.1:' + server.address().port + '/api/intent';
const body = JSON.stringify({ input: '把周五活动改到晚上' });
const settings = {
  url,
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body,
  connections: 8,
};

try {
  const probe = await fetch(url, { method: 'POST', headers: settings.headers, body });
  const intent = await probe.json();
  if (!probe.ok || intent.next !== 'confirm' || intent.action !== 'reschedule'
      || intent.event !== '周五活动' || intent.time !== '晚上') {
    throw new Error('性能基准开始前的结果校验失败。');
  }
  await autocannon({ ...settings, duration: 1 });
  const latencies = [];
  const result = await new Promise((resolve, reject) => {
    const run = autocannon({ ...settings, duration: 3 }, (error, summary) => {
      if (error) reject(error);
      else resolve(summary);
    });
    run.on('response', (_client, status, _bytes, time) => {
      if (status === 200) latencies.push(time);
    });
  });
  latencies.sort((left, right) => left - right);
  if (latencies.length === 0 || result.errors || result.non2xx || result.timeouts) {
    throw new Error('性能基准出现失败请求。');
  }
  console.log(JSON.stringify({
    connections: settings.connections,
    seconds: result.duration,
    successfulResponses: latencies.length,
    p95Ms: latencies[Math.ceil(latencies.length * 0.95) - 1],
    requestsPerSecond: result.requests.average,
    errors: result.errors + result.non2xx + result.timeouts,
  }, null, 2));
} finally {
  server.closeAllConnections();
  server.close();
}
