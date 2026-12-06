const DEFAULT_VOICE_CACHE_TTL_MS = Number(process.env.TTS_VOICE_CACHE_TTL_MS) || 5 * 60 * 1000;
const DEFAULT_SYSTEM_VOICE_CACHE_TTL_MS = Number(process.env.TTS_SYSTEM_VOICE_CACHE_TTL_MS) || 10 * 60 * 1000;
const DEFAULT_STATUS_CACHE_TTL_MS = Number(process.env.TTS_PROVIDER_STATUS_CACHE_TTL_MS) || 60 * 1000;

class TtsVoiceCache {
  constructor({
    voiceTtlMs = DEFAULT_VOICE_CACHE_TTL_MS,
    systemVoiceTtlMs = DEFAULT_SYSTEM_VOICE_CACHE_TTL_MS,
    statusTtlMs = DEFAULT_STATUS_CACHE_TTL_MS,
    now = () => Date.now()
  } = {}) {
    this.voiceTtlMs = voiceTtlMs;
    this.systemVoiceTtlMs = systemVoiceTtlMs;
    this.statusTtlMs = statusTtlMs;
    this.now = now;
    this.entries = new Map();
    this.inflight = new Map();
  }

  getFresh(key) {
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (this.now() >= entry.expiresAt) {
      this.entries.delete(key);
      return null;
    }
    return entry;
  }

  async getOrLoad(key, { ttlMs = this.voiceTtlMs, refresh = false } = {}, loader) {
    if (!refresh) {
      const fresh = this.getFresh(key);
      if (fresh) {
        return {
          value: fresh.value,
          cached: true,
          fetchedAt: fresh.fetchedAt
        };
      }

      const pending = this.inflight.get(key);
      if (pending) {
        const value = await pending;
        const latest = this.entries.get(key);
        return {
          value,
          cached: false,
          deduplicated: true,
          fetchedAt: latest?.fetchedAt ?? this.now()
        };
      }
    }

    const promise = Promise.resolve().then(() => loader());
    this.inflight.set(key, promise);

    try {
      const value = await promise;
      const fetchedAt = this.now();
      if (ttlMs > 0 && this.inflight.get(key) === promise) {
        this.entries.set(key, {
          value,
          fetchedAt,
          expiresAt: fetchedAt + ttlMs
        });
      }
      return {
        value,
        cached: false,
        fetchedAt
      };
    } finally {
      if (this.inflight.get(key) === promise) {
        this.inflight.delete(key);
      }
    }
  }

  invalidate({ provider, scope = 'all' } = {}) {
    if (scope === 'all' && !provider) {
      this.entries.clear();
      this.inflight.clear();
      return;
    }

    const shouldDelete = (key) => {
      if (scope === 'status') {
        return key === 'provider_statuses';
      }
      if (scope === 'voices') {
        if (!provider) {
          return key.startsWith('voices:') || key.startsWith('clone:');
        }
        return key.startsWith(`voices:${provider}:`) || key === `clone:${provider}`;
      }
      // scope === 'all' with specific provider
      return (
        key === 'provider_statuses'
        || key.startsWith(`voices:${provider}:`)
        || key === `clone:${provider}`
      );
    };

    for (const key of [...this.entries.keys()]) {
      if (shouldDelete(key)) this.entries.delete(key);
    }
    for (const key of [...this.inflight.keys()]) {
      if (shouldDelete(key)) this.inflight.delete(key);
    }
  }
}

const defaultCache = new TtsVoiceCache();
module.exports = defaultCache;
module.exports.TtsVoiceCache = TtsVoiceCache;
