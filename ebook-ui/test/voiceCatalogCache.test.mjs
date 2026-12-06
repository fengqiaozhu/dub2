import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createInitialVoiceCatalogState,
  createVoiceCatalogCoordinator,
  resolveActiveProviderVoiceTargets,
} from '../src/stores/voiceCatalogCache.ts';

const srcDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src');

function createHarness({ ttlMs = 300_000, usageTtlMs = 60_000 } = {}) {
  let currentTime = 10_000;
  const counts = {
    providers: 0,
    providerStatuses: 0,
    profiles: 0,
    voices: 0,
    favorites: 0,
    usage: 0,
  };
  const voiceCalls = [];
  const providerRefreshFlags = [];
  const state = createInitialVoiceCatalogState();

  const providersPayload = [
    {
      provider: 'mosi',
      displayName: 'Mosi',
      voiceKinds: ['system', 'clone'],
      active_config: { id: 1, is_active: true },
      status: { provider: 'mosi', synthesis_available: true, reason: null },
    },
    {
      provider: 'fish_audio',
      displayName: 'Fish Audio',
      voiceKinds: ['system', 'clone'],
      active_config: null,
      status: { provider: 'fish_audio', synthesis_available: false, reason: 'unconfigured' },
    },
    {
      provider: 'fish_audio_self_hosted',
      displayName: 'Fish Self-Hosted',
      voiceKinds: ['clone'],
      active_config: { id: 2, is_active: true },
      status: { provider: 'fish_audio_self_hosted', synthesis_available: true, reason: null },
    },
  ];

  const coordinator = createVoiceCatalogCoordinator(
    () => state,
    {
      fetchProviders: async (refresh) => {
        counts.providers += 1;
        providerRefreshFlags.push(refresh);
        return providersPayload;
      },
      fetchProviderStatuses: async () => {
        counts.providerStatuses += 1;
        return [];
      },
      fetchVoiceProfilePage: async ({ offset }) => {
        counts.profiles += 1;
        if (offset === 0) {
          return {
            profiles: [{ id: 1, name: '旁白资产' }, { id: 2, name: '少女资产' }],
            hasMore: true,
            nextOffset: 2,
          };
        }
        return {
          profiles: [{ id: 2, name: '少女资产' }, { id: 3, name: '老者资产' }],
          hasMore: false,
          nextOffset: 3,
        };
      },
      fetchTtsVoicePage: async ({ provider, kind, offset, refresh }) => {
        counts.voices += 1;
        voiceCalls.push({ provider, kind, offset, refresh: Boolean(refresh) });
        if (offset === 0) {
          return {
            voices: [{ id: `${provider}-${kind}-1`, name: `${provider} ${kind} 1` }],
            hasMore: provider === 'mosi' && kind === 'system',
            nextOffset: 1,
          };
        }
        return {
          voices: [{ id: `${provider}-${kind}-2`, name: `${provider} ${kind} 2` }],
          hasMore: false,
          nextOffset: 2,
        };
      },
      fetchFavorites: async () => {
        counts.favorites += 1;
        return [{ favorite_key: 'profile:1', voice_source: 'clone', voice_profile_id: 1 }];
      },
      fetchVoiceUsage: async (bookId) => {
        counts.usage += 1;
        return [{ voice_profile_id: 1, role_count: 1, dialogue_count: Number(bookId) * 5, chapter_count: 1 }];
      },
    },
    {
      ttlMs,
      usageTtlMs,
      now: () => currentTime,
    },
  );

  return {
    state,
    counts,
    voiceCalls,
    providerRefreshFlags,
    coordinator,
    advanceTime: (ms) => { currentTime += ms; },
  };
}

test('resolveActiveProviderVoiceTargets skips inactive providers and unsupported voice kinds', () => {
  const targets = resolveActiveProviderVoiceTargets([
    { provider: 'mosi', voiceKinds: ['system', 'clone'], active_config: { id: 1 } },
    { provider: 'fish_audio', voiceKinds: ['system', 'clone'], active_config: null },
    { provider: 'fish_audio_self_hosted', voiceKinds: ['clone'], active_config: { id: 2 } },
  ]);

  assert.deepEqual(targets, [
    { provider: 'mosi', kind: 'system' },
    { provider: 'mosi', kind: 'clone' },
    { provider: 'fish_audio_self_hosted', kind: 'clone' },
  ]);
});

test('reopening voice picker reuses cached providers, assets, platform voices, favorites, and usage with zero extra requests', async () => {
  const { state, counts, voiceCalls, coordinator } = createHarness();

  // First modal open
  await coordinator.ensureProviders();
  await Promise.all([
    coordinator.ensureFavorites(),
    coordinator.ensureVoiceUsage('12'),
    coordinator.ensureAssets(),
    coordinator.ensurePlatformVoices(),
  ]);

  assert.equal(counts.providers, 1);
  assert.equal(counts.providerStatuses, 0, 'embedded provider.status must avoid redundant /tts/providers/status request');
  assert.equal(counts.profiles, 1);
  assert.equal(counts.favorites, 1);
  assert.equal(counts.usage, 1);
  assert.equal(counts.voices, 3, 'only mosi(system+clone) and fish_audio_self_hosted(clone) should be queried');
  assert.equal(state.platformVoices.length, 3);
  assert.equal(state.providerStatuses.mosi.synthesis_available, true);
  assert.equal(state.providerStatuses.fish_audio.synthesis_available, false);

  // Simulate opening modal 4 more times for other characters in the same book
  for (let i = 0; i < 4; i += 1) {
    await coordinator.ensureProviders();
    await Promise.all([
      coordinator.ensureFavorites(),
      coordinator.ensureVoiceUsage('12'),
      coordinator.ensureAssets(),
      coordinator.ensurePlatformVoices(),
    ]);
  }

  assert.equal(counts.providers, 1);
  assert.equal(counts.profiles, 1);
  assert.equal(counts.favorites, 1);
  assert.equal(counts.usage, 1);
  assert.equal(counts.voices, 3);
  assert.equal(voiceCalls.length, 3);
});

test('concurrent workspace fetches deduplicate into one single network wave', async () => {
  const { counts, coordinator } = createHarness();

  await Promise.all([
    coordinator.ensurePlatformVoices(),
    coordinator.ensurePlatformVoices(),
    coordinator.ensurePlatformVoices(),
  ]);

  assert.equal(counts.providers, 1);
  assert.equal(counts.voices, 3);
});

test('force refresh bypasses cache and preserves existing items during reload', async () => {
  const { state, counts, voiceCalls, providerRefreshFlags, coordinator } = createHarness();

  await coordinator.ensurePlatformVoices();
  await coordinator.ensureAssets();
  assert.equal(state.platformVoices.length, 3);

  await Promise.all([
    coordinator.ensureAssets({ force: true }),
    coordinator.ensurePlatformVoices({ force: true }),
  ]);

  assert.equal(counts.providers, 2);
  assert.deepEqual(providerRefreshFlags, [false, true]);
  assert.equal(counts.profiles, 2);
  assert.equal(counts.voices, 6);
  assert.equal(voiceCalls.slice(-3).every((call) => call.refresh === true), true);
  assert.equal(state.loadingAssets, false);
  assert.equal(state.loadingPlatform, false);
});

test('invalidation scopes only refresh affected slices and pagination deduplicates items', async () => {
  const { state, counts, coordinator } = createHarness();

  await coordinator.ensureAssets();
  await coordinator.ensurePlatformVoices();
  await coordinator.ensureVoiceUsage('7');

  // Binding a role only invalidates usage for that book
  coordinator.invalidateVoiceUsage('7');
  await Promise.all([
    coordinator.ensureAssets(),
    coordinator.ensurePlatformVoices(),
    coordinator.ensureVoiceUsage('7'),
  ]);
  assert.equal(counts.profiles, 1);
  assert.equal(counts.voices, 3);
  assert.equal(counts.usage, 2);

  // Pagination appends and deduplicates
  await coordinator.loadMoreAssets();
  assert.deepEqual(state.assetVoices.map((p) => p.id), [1, 2, 3]);

  await coordinator.loadMorePlatformVoices();
  assert.equal(state.platformVoices.length, 4);
  assert.equal(state.platformVoices.some((v) => v.provider_voice_id === 'mosi-system-2'), true);
});

test('UI components and stores wire into shared voiceCatalogStore', () => {
  const picker = readFileSync(path.join(srcDir, 'components/workspace/VoicePickerModal.vue'), 'utf8');
  assert.match(picker, /useVoiceCatalogStore/, 'VoicePickerModal must read from shared voiceCatalogStore');
  assert.match(picker, /ensurePickerData\(props\.bookId\)/, 'opening modal must use cached ensurePickerData');
  assert.match(picker, /ensurePickerData\(props\.bookId,\s*\{\s*force:\s*true\s*\}\)/, 'manual refresh button must force-refresh');
  assert.doesNotMatch(picker, /\/tts\/providers\/status/, 'VoicePickerModal must not issue redundant /tts/providers/status calls');

  const workspace = readFileSync(path.join(srcDir, 'stores/workspaceStore.ts'), 'utf8');
  assert.match(workspace, /useVoiceCatalogStore/, 'workspaceStore must share voiceCatalogStore');
  assert.match(workspace, /invalidateVoiceUsage/, 'saving/deleting a binding must invalidate book voice usage');

  const voiceMgmt = readFileSync(path.join(srcDir, 'views/VoiceManagement.vue'), 'utf8');
  assert.match(voiceMgmt, /useVoiceCatalogStore/, 'VoiceManagement must invalidate shared catalog on mutations');

  const settings = readFileSync(path.join(srcDir, 'views/Settings.vue'), 'utf8');
  assert.match(settings, /useVoiceCatalogStore/, 'Settings must invalidate shared catalog on TTS config changes');
});
