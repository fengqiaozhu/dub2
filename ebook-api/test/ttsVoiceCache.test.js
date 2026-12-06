const test = require('node:test');
const assert = require('node:assert/strict');
const { TtsVoiceCache } = require('../src/services/tts/ttsVoiceCache');

test('TtsVoiceCache serves fresh entries within TTL and reloads after expiry', async () => {
  let currentTime = 1_000;
  let calls = 0;
  const cache = new TtsVoiceCache({
    voiceTtlMs: 5_000,
    now: () => currentTime
  });

  const first = await cache.getOrLoad('clone:mosi', { ttlMs: 5_000 }, async () => {
    calls += 1;
    return { voices: ['v1'] };
  });
  assert.equal(first.cached, false);
  assert.deepEqual(first.value, { voices: ['v1'] });
  assert.equal(calls, 1);

  currentTime += 4_000;
  const second = await cache.getOrLoad('clone:mosi', { ttlMs: 5_000 }, async () => {
    calls += 1;
    return { voices: ['v2'] };
  });
  assert.equal(second.cached, true);
  assert.deepEqual(second.value, { voices: ['v1'] });
  assert.equal(calls, 1);

  currentTime += 2_000;
  const third = await cache.getOrLoad('clone:mosi', { ttlMs: 5_000 }, async () => {
    calls += 1;
    return { voices: ['v2'] };
  });
  assert.equal(third.cached, false);
  assert.deepEqual(third.value, { voices: ['v2'] });
  assert.equal(calls, 2);
});

test('TtsVoiceCache deduplicates concurrent in-flight loads', async () => {
  let calls = 0;
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const cache = new TtsVoiceCache({ voiceTtlMs: 10_000 });

  const loader = async () => {
    calls += 1;
    await gate;
    return ['voice-a'];
  };

  const p1 = cache.getOrLoad('voices:mosi:system:60:0:', { ttlMs: 10_000 }, loader);
  const p2 = cache.getOrLoad('voices:mosi:system:60:0:', { ttlMs: 10_000 }, loader);
  const p3 = cache.getOrLoad('voices:mosi:system:60:0:', { ttlMs: 10_000 }, loader);
  release();

  const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
  assert.equal(calls, 1);
  assert.deepEqual(r1.value, ['voice-a']);
  assert.deepEqual(r2.value, ['voice-a']);
  assert.deepEqual(r3.value, ['voice-a']);
  assert.equal(r2.deduplicated, true);
});

test('TtsVoiceCache refresh bypasses fresh entry and updates cache', async () => {
  let version = 0;
  const cache = new TtsVoiceCache({ voiceTtlMs: 60_000 });

  const initial = await cache.getOrLoad('clone:mosi', { ttlMs: 60_000 }, async () => ({ v: ++version }));
  assert.equal(initial.value.v, 1);

  const refreshed = await cache.getOrLoad('clone:mosi', { ttlMs: 60_000, refresh: true }, async () => ({ v: ++version }));
  assert.equal(refreshed.cached, false);
  assert.equal(refreshed.value.v, 2);

  const after = await cache.getOrLoad('clone:mosi', { ttlMs: 60_000 }, async () => ({ v: ++version }));
  assert.equal(after.cached, true);
  assert.equal(after.value.v, 2);
});

test('TtsVoiceCache scoped invalidation clears only matching keys and drops stale in-flight writes', async () => {
  const cache = new TtsVoiceCache({ voiceTtlMs: 60_000, statusTtlMs: 60_000 });

  await cache.getOrLoad('provider_statuses', { ttlMs: 60_000 }, async () => [{ provider: 'mosi' }]);
  await cache.getOrLoad('clone:mosi', { ttlMs: 60_000 }, async () => ['m1']);
  await cache.getOrLoad('voices:mosi:system:60:0:', { ttlMs: 60_000 }, async () => ['ms1']);
  await cache.getOrLoad('clone:fish_audio', { ttlMs: 60_000 }, async () => ['f1']);

  cache.invalidate({ provider: 'mosi', scope: 'voices' });

  assert.ok(cache.getFresh('provider_statuses'), 'provider statuses should remain cached');
  assert.ok(cache.getFresh('clone:fish_audio'), 'other providers should remain cached');
  assert.equal(cache.getFresh('clone:mosi'), null, 'mosi clone cache should be cleared');
  assert.equal(cache.getFresh('voices:mosi:system:60:0:'), null, 'mosi system cache should be cleared');

  let releaseStale;
  const staleGate = new Promise((resolve) => {
    releaseStale = resolve;
  });
  const stalePromise = cache.getOrLoad('clone:mosi', { ttlMs: 60_000 }, async () => {
    await staleGate;
    return ['stale-value'];
  });
  cache.invalidate({ provider: 'mosi', scope: 'voices' });
  releaseStale();
  await stalePromise;

  assert.equal(cache.getFresh('clone:mosi'), null, 'invalidated in-flight load must not repopulate cache');
});
