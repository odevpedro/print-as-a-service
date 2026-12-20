const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const axios = require('axios');
const Redis = require('ioredis');
const { Kafka } = require('kafkajs');

test('POST /greet publishes a complete greeting and handles a failed dependency', async t => {
  const send = t.mock.fn(async () => {});
  t.mock.method(Kafka.prototype, 'producer', () => ({ send }));
  const cache = t.mock.method(Redis.prototype, 'setex', async () => 'OK');
  let fail = false;
  t.mock.method(axios, 'post', async url => {
    if (url.endsWith('/provision')) {
      if (fail) throw new Error('spacing unavailable');
      return { data: { token: ', ' } };
    }
    if (url.endsWith('/decide')) return { data: { decision: true, confidence: 1 } };
    const token = { 'hello-service': 'Hello', 'world-service': 'World', 'exclamation-service': '!' }[new URL(url).hostname];
    return { data: { token } };
  });
  const server = require('../src/index').listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const greet = () => fetch('http://127.0.0.1:' + server.address().port + '/greet', { method: 'POST' });
  const ok = await greet();
  assert.equal(ok.status, 200);
  const { greeting, request_id } = await ok.json();
  assert.equal(greeting, 'Hello, World!');
  assert.equal(send.mock.calls[0].arguments[0].messages[0].key, request_id);
  assert.equal(cache.mock.calls[0].arguments[2], greeting);

  fail = true;
  const error = await greet();
  assert.equal(error.status, 502);
  assert.equal((await error.json()).error, 'greeting_orchestration_failed');
  assert.equal(send.mock.callCount(), 1);
  assert.equal(cache.mock.callCount(), 1);
});
