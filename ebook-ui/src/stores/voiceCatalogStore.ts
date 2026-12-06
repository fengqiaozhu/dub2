import { defineStore } from 'pinia';
import request from '@/api/request';
import { fetchTtsVoicePage, fetchVoiceProfilePage } from '@/api/voices';
import {
  createInitialVoiceCatalogState,
  createVoiceCatalogCoordinator,
  type ProviderInfo,
  type ProviderStatus,
  type VoiceFavorite,
  type VoiceUsage,
} from './voiceCatalogCache';

type Coordinator = ReturnType<typeof createVoiceCatalogCoordinator>;
const coordinators = new WeakMap<object, Coordinator>();

function getCoordinator(store: any): Coordinator {
  let coordinator = coordinators.get(store);
  if (!coordinator) {
    coordinator = createVoiceCatalogCoordinator(
      () => store.$state,
      {
        fetchProviders: async (refresh) => {
          const res: any = await request.get('/tts/providers', {
            params: refresh ? { refresh: 'true' } : undefined,
          });
          return (res.data || []) as ProviderInfo[];
        },
        fetchProviderStatuses: async (refresh) => {
          const res: any = await request.get('/tts/providers/status', {
            params: refresh ? { refresh: 'true' } : undefined,
          });
          return (res.data || []) as ProviderStatus[];
        },
        fetchVoiceProfilePage: (params) => fetchVoiceProfilePage(params),
        fetchTtsVoicePage: (params) => fetchTtsVoicePage(params),
        fetchFavorites: async () => {
          const res: any = await request.get('/tts/voice-favorites');
          return (res.data || []) as VoiceFavorite[];
        },
        fetchVoiceUsage: async (bookId) => {
          const res: any = await request.get(`/books/${bookId}/voice-usage`);
          return (res.data || []) as VoiceUsage[];
        },
      },
    );
    coordinators.set(store, coordinator);
  }
  return coordinator;
}

export const useVoiceCatalogStore = defineStore('voiceCatalog', {
  state: () => createInitialVoiceCatalogState(),

  getters: {
    systemVoices(state): any[] {
      return state.platformVoices.filter((voice) => voice.kind === 'system');
    },

    customVoices(state): any[] {
      return state.platformVoices.filter((voice) => voice.kind !== 'system');
    },

    getVoiceUsageForBook(state) {
      return (bookId?: string | number | null): VoiceUsage[] => {
        if (bookId === undefined || bookId === null || bookId === '') return [];
        return state.voiceUsageByBook[String(bookId)] || [];
      };
    },
  },

  actions: {
    ensureProviders(options?: { force?: boolean }) {
      return getCoordinator(this).ensureProviders(options);
    },

    ensureAssets(options?: { force?: boolean }) {
      return getCoordinator(this).ensureAssets(options);
    },

    loadMoreAssets() {
      return getCoordinator(this).loadMoreAssets();
    },

    ensurePlatformVoices(options?: { force?: boolean }) {
      return getCoordinator(this).ensurePlatformVoices(options);
    },

    loadMorePlatformVoices() {
      return getCoordinator(this).loadMorePlatformVoices();
    },

    ensureFavorites(options?: { force?: boolean }) {
      return getCoordinator(this).ensureFavorites(options);
    },

    ensureVoiceUsage(bookId?: string | number | null, options?: { force?: boolean }) {
      return getCoordinator(this).ensureVoiceUsage(bookId, options);
    },

    async ensurePickerData(bookId?: string | number | null, options: { force?: boolean } = {}) {
      const force = Boolean(options.force);
      await this.ensureProviders({ force }).catch(() => []);
      await Promise.allSettled([
        this.ensureFavorites({ force }),
        this.ensureVoiceUsage(bookId, { force }),
        this.ensureAssets({ force }),
        this.ensurePlatformVoices({ force }),
      ]);
    },

    setFavorites(favorites: VoiceFavorite[]) {
      this.favorites = favorites;
      this.favoritesLoaded = true;
      this.favoritesFetchedAt = Date.now();
    },

    invalidateProviders() {
      getCoordinator(this).invalidateProviders();
    },

    invalidateVoices() {
      getCoordinator(this).invalidateVoices();
    },

    invalidateFavorites() {
      getCoordinator(this).invalidateFavorites();
    },

    invalidateVoiceUsage(bookId?: string | number | null) {
      getCoordinator(this).invalidateVoiceUsage(bookId);
    },

    invalidateAll() {
      getCoordinator(this).invalidateAll();
    },
  },
});
