export type VoiceKind = 'system' | 'clone';

export interface ProviderStatus {
  provider: string;
  synthesis_available: boolean;
  reason?: string | null;
  configured?: boolean;
  status?: string;
  [key: string]: any;
}

export interface ProviderInfo {
  provider: string;
  displayName?: string;
  voiceKinds?: string[];
  active_config?: any | null;
  status?: ProviderStatus | null;
  [key: string]: any;
}

export interface VoiceFavorite {
  favorite_key: string;
  provider?: string | null;
  provider_voice_id?: string | null;
  voice_source: 'system' | 'clone';
  voice_profile_id?: number | null;
}

export interface VoiceUsage {
  provider?: string | null;
  provider_voice_id?: string | null;
  voice_id?: string | null;
  voice_source?: 'system' | 'clone' | null;
  voice_profile_id?: number | null;
  role_count: number;
  dialogue_count: number;
  chapter_count: number;
}

export interface PageState {
  offset: number;
  hasMore: boolean;
  loading: boolean;
}

export interface PlatformVoiceTarget {
  provider: string;
  kind: VoiceKind;
}

export interface VoiceCatalogState {
  providers: ProviderInfo[];
  providerStatuses: Record<string, ProviderStatus>;
  providersLoaded: boolean;
  providersFetchedAt: number;
  loadingProviders: boolean;

  assetVoices: any[];
  assetPageState: PageState;
  assetsLoaded: boolean;
  assetsFetchedAt: number;
  loadingAssets: boolean;
  loadingMoreAssets: boolean;

  platformVoices: any[];
  platformPageStates: Record<string, PageState>;
  platformLoaded: boolean;
  platformFetchedAt: number;
  loadingPlatform: boolean;
  loadingMorePlatform: boolean;

  favorites: VoiceFavorite[];
  favoritesLoaded: boolean;
  favoritesFetchedAt: number;

  voiceUsageByBook: Record<string, VoiceUsage[]>;
  voiceUsageFetchedAt: Record<string, number>;
}

export interface VoiceCatalogDeps {
  fetchProviders: (refresh: boolean) => Promise<ProviderInfo[]>;
  fetchProviderStatuses: (refresh: boolean) => Promise<ProviderStatus[]>;
  fetchVoiceProfilePage: (params: { limit: number; offset: number }) => Promise<{
    profiles: any[];
    hasMore: boolean;
    nextOffset: number;
  }>;
  fetchTtsVoicePage: (params: {
    provider: string;
    kind: VoiceKind;
    limit: number;
    offset: number;
    refresh?: boolean;
  }) => Promise<{
    voices: any[];
    hasMore: boolean;
    nextOffset: number;
  }>;
  fetchFavorites: () => Promise<VoiceFavorite[]>;
  fetchVoiceUsage: (bookId: string) => Promise<VoiceUsage[]>;
}

export interface VoiceCatalogOptions {
  ttlMs?: number;
  usageTtlMs?: number;
  pageLimit?: number;
  now?: () => number;
}

export const DEFAULT_CATALOG_TTL_MS = 5 * 60 * 1000;
export const DEFAULT_USAGE_TTL_MS = 60 * 1000;
export const DEFAULT_VOICE_PAGE_LIMIT = 60;

export function providerKindKey(provider: string, kind: VoiceKind): string {
  return `${provider}:${kind}`;
}

export function mapPlatformVoice(voice: any, provider: string, kind: VoiceKind) {
  const resolvedProvider = voice.provider || provider || 'mosi';
  const resolvedVoiceId = voice.provider_voice_id || voice.voice_id || voice.voiceId || voice.id;
  return {
    ...voice,
    provider: resolvedProvider,
    provider_voice_id: resolvedVoiceId,
    name: voice.name || voice.voiceName || '未命名',
    kind,
    source: kind,
    status: voice.status || (kind === 'system' ? 'ACTIVE' : 'UNKNOWN'),
  };
}

export function extractProviderStatuses(providers: ProviderInfo[]): Record<string, ProviderStatus> {
  const statuses: Record<string, ProviderStatus> = {};
  for (const item of providers) {
    if (item?.provider && item.status) {
      statuses[item.provider] = item.status;
    }
  }
  return statuses;
}

export function resolveActiveProviderVoiceTargets(providers: ProviderInfo[]): PlatformVoiceTarget[] {
  if (!Array.isArray(providers) || providers.length === 0) {
    return [
      { provider: 'mosi', kind: 'system' },
      { provider: 'mosi', kind: 'clone' },
    ];
  }

  const activeProviders = providers.filter((item) => (
    item?.provider && ('active_config' in item ? Boolean(item.active_config) : true)
  ));

  return activeProviders.flatMap((item) => {
    const kinds: VoiceKind[] = Array.isArray(item.voiceKinds) && item.voiceKinds.length > 0
      ? item.voiceKinds.filter((k): k is VoiceKind => k === 'system' || k === 'clone')
      : ['system', 'clone'];
    return kinds.map((kind) => ({ provider: item.provider, kind }));
  });
}

export function mergeUniqueVoices<T>(existing: T[], incoming: T[], getKey: (item: T) => string): T[] {
  const seen = new Set(existing.map(getKey));
  const merged = [...existing];
  for (const item of incoming) {
    const key = getKey(item);
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(item);
    }
  }
  return merged;
}

export function createInitialVoiceCatalogState(): VoiceCatalogState {
  return {
    providers: [],
    providerStatuses: {},
    providersLoaded: false,
    providersFetchedAt: 0,
    loadingProviders: false,

    assetVoices: [],
    assetPageState: { offset: 0, hasMore: true, loading: false },
    assetsLoaded: false,
    assetsFetchedAt: 0,
    loadingAssets: false,
    loadingMoreAssets: false,

    platformVoices: [],
    platformPageStates: {},
    platformLoaded: false,
    platformFetchedAt: 0,
    loadingPlatform: false,
    loadingMorePlatform: false,

    favorites: [],
    favoritesLoaded: false,
    favoritesFetchedAt: 0,

    voiceUsageByBook: {},
    voiceUsageFetchedAt: {},
  };
}

export function createVoiceCatalogCoordinator(
  getState: () => VoiceCatalogState,
  deps: VoiceCatalogDeps,
  options: VoiceCatalogOptions = {},
) {
  const ttlMs = options.ttlMs ?? DEFAULT_CATALOG_TTL_MS;
  const usageTtlMs = options.usageTtlMs ?? DEFAULT_USAGE_TTL_MS;
  const pageLimit = options.pageLimit ?? DEFAULT_VOICE_PAGE_LIMIT;
  const now = options.now ?? (() => Date.now());

  let providersInflight: Promise<ProviderInfo[]> | null = null;
  let assetsInflight: Promise<any[]> | null = null;
  let platformInflight: Promise<any[]> | null = null;
  let favoritesInflight: Promise<VoiceFavorite[]> | null = null;
  const usageInflight = new Map<string, Promise<VoiceUsage[]>>();

  let providersVersion = 0;
  let assetsVersion = 0;
  let platformVersion = 0;
  let favoritesVersion = 0;
  const usageVersions = new Map<string, number>();

  const isFresh = (loaded: boolean, fetchedAt: number, maxAge: number) => (
    loaded && fetchedAt > 0 && now() - fetchedAt < maxAge
  );

  const ensureProviders = async ({ force = false } = {}): Promise<ProviderInfo[]> => {
    const state = getState();
    if (!force && isFresh(state.providersLoaded, state.providersFetchedAt, ttlMs)) {
      return state.providers;
    }
    if (!force && providersInflight) {
      return providersInflight;
    }

    const version = ++providersVersion;
    const promise = (async () => {
      const current = getState();
      current.loadingProviders = true;
      try {
        const list = (await deps.fetchProviders(force)) || [];
        let statuses = extractProviderStatuses(list);
        if (list.length > 0 && Object.keys(statuses).length === 0) {
          const fallbackStatuses = await deps.fetchProviderStatuses(force).catch(() => []);
          statuses = Object.fromEntries(
            (fallbackStatuses || []).map((status) => [status.provider, status]),
          );
        }
        if (version === providersVersion) {
          const target = getState();
          target.providers = list;
          target.providerStatuses = statuses;
          target.providersLoaded = true;
          target.providersFetchedAt = now();
        }
        return getState().providers;
      } catch (error) {
        if (version === providersVersion && !getState().providersLoaded) {
          getState().providers = [];
          getState().providerStatuses = {};
        }
        throw error;
      } finally {
        if (providersInflight === promise) {
          providersInflight = null;
        }
        if (version === providersVersion) {
          getState().loadingProviders = false;
        }
      }
    })();

    providersInflight = promise;
    return promise;
  };

  const ensureAssets = async ({ force = false } = {}): Promise<any[]> => {
    const state = getState();
    if (!force && isFresh(state.assetsLoaded, state.assetsFetchedAt, ttlMs)) {
      return state.assetVoices;
    }
    if (!force && assetsInflight) {
      return assetsInflight;
    }

    const version = ++assetsVersion;
    const promise = (async () => {
      const current = getState();
      const showInitialLoading = !current.assetsLoaded || current.assetVoices.length === 0;
      if (showInitialLoading) current.loadingAssets = true;
      current.assetPageState = { offset: 0, hasMore: true, loading: true };
      try {
        const page = await deps.fetchVoiceProfilePage({ limit: pageLimit, offset: 0 });
        if (version === assetsVersion) {
          const target = getState();
          target.assetVoices = page.profiles || [];
          target.assetPageState = {
            offset: page.nextOffset,
            hasMore: page.hasMore,
            loading: false,
          };
          target.assetsLoaded = true;
          target.assetsFetchedAt = now();
        }
        return getState().assetVoices;
      } catch (error) {
        if (version === assetsVersion) {
          const target = getState();
          target.assetPageState = {
            ...target.assetPageState,
            loading: false,
            hasMore: false,
          };
          if (!target.assetsLoaded) {
            target.assetVoices = [];
          }
        }
        throw error;
      } finally {
        if (assetsInflight === promise) {
          assetsInflight = null;
        }
        if (version === assetsVersion) {
          getState().loadingAssets = false;
        }
      }
    })();

    assetsInflight = promise;
    return promise;
  };

  const loadMoreAssets = async (): Promise<void> => {
    const state = getState();
    const pageState = state.assetPageState;
    if (pageState.loading || !pageState.hasMore || state.loadingMoreAssets) return;
    const version = assetsVersion;
    pageState.loading = true;
    state.loadingMoreAssets = true;
    try {
      const page = await deps.fetchVoiceProfilePage({ limit: pageLimit, offset: pageState.offset });
      if (version !== assetsVersion) return;
      const target = getState();
      target.assetVoices = mergeUniqueVoices(
        target.assetVoices,
        page.profiles || [],
        (profile) => String(profile.id),
      );
      target.assetPageState = {
        offset: page.nextOffset,
        hasMore: page.hasMore,
        loading: false,
      };
    } finally {
      const target = getState();
      target.assetPageState.loading = false;
      target.loadingMoreAssets = false;
    }
  };

  const ensurePlatformVoices = async ({ force = false } = {}): Promise<any[]> => {
    const state = getState();
    if (!force && isFresh(state.platformLoaded, state.platformFetchedAt, ttlMs)) {
      return state.platformVoices;
    }
    if (!force && platformInflight) {
      return platformInflight;
    }

    const version = ++platformVersion;
    const promise = (async () => {
      const current = getState();
      const showInitialLoading = !current.platformLoaded || current.platformVoices.length === 0;
      if (showInitialLoading) current.loadingPlatform = true;
      try {
        const providers = await ensureProviders({ force }).catch(() => getState().providers);
        const targets = resolveActiveProviderVoiceTargets(providers);
        const nextStates: Record<string, PageState> = {};
        for (const target of targets) {
          nextStates[providerKindKey(target.provider, target.kind)] = {
            offset: 0,
            hasMore: true,
            loading: true,
          };
        }

        const pages = await Promise.all(targets.map(async ({ provider, kind }) => {
          try {
            const page = await deps.fetchTtsVoicePage({
              provider,
              kind,
              limit: pageLimit,
              offset: 0,
              refresh: force,
            });
            return {
              provider,
              kind,
              nextOffset: page.nextOffset,
              hasMore: page.hasMore,
              voices: (page.voices || []).map((voice) => mapPlatformVoice(voice, provider, kind)),
            };
          } catch {
            return {
              provider,
              kind,
              nextOffset: 0,
              hasMore: false,
              voices: [],
            };
          }
        }));

        if (version === platformVersion) {
          const target = getState();
          pages.forEach(({ provider, kind, nextOffset, hasMore }) => {
            nextStates[providerKindKey(provider, kind)] = {
              offset: nextOffset,
              hasMore,
              loading: false,
            };
          });
          target.platformPageStates = nextStates;
          target.platformVoices = mergeUniqueVoices(
            [],
            pages.flatMap((page) => page.voices),
            (voice) => `${voice.provider}:${voice.kind}:${voice.provider_voice_id}`,
          );
          target.platformLoaded = true;
          target.platformFetchedAt = now();
        }
        return getState().platformVoices;
      } finally {
        if (platformInflight === promise) {
          platformInflight = null;
        }
        if (version === platformVersion) {
          getState().loadingPlatform = false;
        }
      }
    })();

    platformInflight = promise;
    return promise;
  };

  const loadMorePlatformVoices = async (): Promise<void> => {
    const state = getState();
    if (state.loadingMorePlatform) return;
    const targets = resolveActiveProviderVoiceTargets(state.providers).filter(({ provider, kind }) => {
      const pageState = state.platformPageStates[providerKindKey(provider, kind)];
      return pageState?.hasMore && !pageState.loading;
    });
    if (targets.length === 0) return;

    const version = platformVersion;
    state.loadingMorePlatform = true;
    try {
      const pages = await Promise.all(targets.map(async ({ provider, kind }) => {
        const key = providerKindKey(provider, kind);
        const pageState = getState().platformPageStates[key];
        pageState.loading = true;
        try {
          const page = await deps.fetchTtsVoicePage({
            provider,
            kind,
            limit: pageLimit,
            offset: pageState.offset,
          });
          if (version === platformVersion) {
            pageState.offset = page.nextOffset;
            pageState.hasMore = page.hasMore;
          }
          return (page.voices || []).map((voice) => mapPlatformVoice(voice, provider, kind));
        } catch {
          if (version === platformVersion) {
            pageState.hasMore = false;
          }
          return [];
        } finally {
          pageState.loading = false;
        }
      }));
      if (version !== platformVersion) return;
      const target = getState();
      target.platformVoices = mergeUniqueVoices(
        target.platformVoices,
        pages.flat(),
        (voice) => `${voice.provider}:${voice.kind}:${voice.provider_voice_id}`,
      );
    } finally {
      getState().loadingMorePlatform = false;
    }
  };

  const ensureFavorites = async ({ force = false } = {}): Promise<VoiceFavorite[]> => {
    const state = getState();
    if (!force && isFresh(state.favoritesLoaded, state.favoritesFetchedAt, ttlMs)) {
      return state.favorites;
    }
    if (!force && favoritesInflight) {
      return favoritesInflight;
    }

    const version = ++favoritesVersion;
    const promise = (async () => {
      try {
        const list = (await deps.fetchFavorites()) || [];
        if (version === favoritesVersion) {
          const target = getState();
          target.favorites = list;
          target.favoritesLoaded = true;
          target.favoritesFetchedAt = now();
        }
        return getState().favorites;
      } catch (error) {
        if (version === favoritesVersion && !getState().favoritesLoaded) {
          getState().favorites = [];
        }
        throw error;
      } finally {
        if (favoritesInflight === promise) {
          favoritesInflight = null;
        }
      }
    })();

    favoritesInflight = promise;
    return promise;
  };

  const ensureVoiceUsage = async (bookId?: string | number | null, { force = false } = {}): Promise<VoiceUsage[]> => {
    if (bookId === undefined || bookId === null || bookId === '') {
      return [];
    }
    const id = String(bookId);
    const state = getState();
    const fetchedAt = state.voiceUsageFetchedAt[id] || 0;
    if (!force && id in state.voiceUsageByBook && fetchedAt > 0 && now() - fetchedAt < usageTtlMs) {
      return state.voiceUsageByBook[id];
    }
    if (!force && usageInflight.has(id)) {
      return usageInflight.get(id)!;
    }

    const version = (usageVersions.get(id) || 0) + 1;
    usageVersions.set(id, version);

    const promise = (async () => {
      try {
        const list = (await deps.fetchVoiceUsage(id)) || [];
        if (usageVersions.get(id) === version) {
          const target = getState();
          target.voiceUsageByBook[id] = list;
          target.voiceUsageFetchedAt[id] = now();
        }
        return getState().voiceUsageByBook[id] || [];
      } catch {
        if (usageVersions.get(id) === version && !(id in getState().voiceUsageByBook)) {
          getState().voiceUsageByBook[id] = [];
        }
        return getState().voiceUsageByBook[id] || [];
      } finally {
        if (usageInflight.get(id) === promise) {
          usageInflight.delete(id);
        }
      }
    })();

    usageInflight.set(id, promise);
    return promise;
  };

  const invalidateProviders = () => {
    providersVersion += 1;
    platformVersion += 1;
    providersInflight = null;
    platformInflight = null;
    const state = getState();
    state.providersFetchedAt = 0;
    state.platformFetchedAt = 0;
  };

  const invalidateVoices = () => {
    assetsVersion += 1;
    platformVersion += 1;
    assetsInflight = null;
    platformInflight = null;
    const state = getState();
    state.assetsFetchedAt = 0;
    state.platformFetchedAt = 0;
  };

  const invalidateFavorites = () => {
    favoritesVersion += 1;
    favoritesInflight = null;
    getState().favoritesFetchedAt = 0;
  };

  const invalidateVoiceUsage = (bookId?: string | number | null) => {
    const state = getState();
    if (bookId === undefined || bookId === null || bookId === '') {
      usageInflight.clear();
      for (const key of Object.keys(state.voiceUsageFetchedAt)) {
        usageVersions.set(key, (usageVersions.get(key) || 0) + 1);
        state.voiceUsageFetchedAt[key] = 0;
      }
      return;
    }
    const id = String(bookId);
    usageVersions.set(id, (usageVersions.get(id) || 0) + 1);
    usageInflight.delete(id);
    state.voiceUsageFetchedAt[id] = 0;
  };

  const invalidateAll = () => {
    invalidateProviders();
    invalidateVoices();
    invalidateFavorites();
    invalidateVoiceUsage();
  };

  return {
    ensureProviders,
    ensureAssets,
    loadMoreAssets,
    ensurePlatformVoices,
    loadMorePlatformVoices,
    ensureFavorites,
    ensureVoiceUsage,
    invalidateProviders,
    invalidateVoices,
    invalidateFavorites,
    invalidateVoiceUsage,
    invalidateAll,
  };
}
