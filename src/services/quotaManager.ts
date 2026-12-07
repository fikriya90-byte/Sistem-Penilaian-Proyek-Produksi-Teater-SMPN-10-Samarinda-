// Smart Firestore Quota Manager for ~400 concurrent school users on Spark (Free) Tier
// Spark Free Tier: 50,000 reads/day, 20,000 writes/day, 20,000 deletes/day.
// Budget target per user/day: <= 95 reads/day, <= 35 writes/day (400 * 95 = 38,000 reads/day < 50k limit).

const CACHE_PREFIX = 'spppt_cache_v2_';
const QUOTA_STATS_KEY = 'spppt_quota_stats_v2';

export interface QuotaStats {
  date: string;
  reads: number;
  writes: number;
  deletes: number;
  cacheHits: number;
  batchedOps: number;
}

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
  updatedAt: number;
}

const memoryCache = new Map<string, CacheEntry<unknown>>();
const listeners = new Set<() => void>();

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export function getQuotaStats(): QuotaStats {
  try {
    const raw = localStorage.getItem(QUOTA_STATS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<QuotaStats>;
      if (parsed && parsed.date === todayKey()) {
        return {
          date: parsed.date,
          reads: Number.isFinite(Number(parsed.reads)) ? Math.max(0, Number(parsed.reads)) : 0,
          writes: Number.isFinite(Number(parsed.writes)) ? Math.max(0, Number(parsed.writes)) : 0,
          deletes: Number.isFinite(Number(parsed.deletes)) ? Math.max(0, Number(parsed.deletes)) : 0,
          cacheHits: Number.isFinite(Number(parsed.cacheHits)) ? Math.max(0, Number(parsed.cacheHits)) : 0,
          batchedOps: Number.isFinite(Number(parsed.batchedOps)) ? Math.max(0, Number(parsed.batchedOps)) : 0,
        };
      }
    }
  } catch {
    // ignore storage errors
  }
  return { date: todayKey(), reads: 0, writes: 0, deletes: 0, cacheHits: 0, batchedOps: 0 };
}

function saveQuotaStats(stats: QuotaStats) {
  try {
    localStorage.setItem(QUOTA_STATS_KEY, JSON.stringify(stats));
  } catch {
    // ignore storage quota
  }
  listeners.forEach((cb) => cb());
}

export function subscribeQuotaStats(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function recordRead(count = 1) {
  const stats = getQuotaStats();
  stats.reads += Math.max(1, count);
  saveQuotaStats(stats);
}

export function recordWrite(count = 1, isBatched = false) {
  const stats = getQuotaStats();
  stats.writes += Math.max(1, count);
  if (isBatched) stats.batchedOps += count;
  saveQuotaStats(stats);
}

export function recordDelete(count = 1) {
  const stats = getQuotaStats();
  stats.deletes += Math.max(1, count);
  saveQuotaStats(stats);
}

export function recordCacheHit(savedDocs = 1) {
  const stats = getQuotaStats();
  stats.cacheHits += Math.max(1, savedDocs);
  saveQuotaStats(stats);
}

export function getCachedData<T>(key: string): T | null {
  const now = Date.now();
  const mem = memoryCache.get(key);
  if (mem && mem.expiresAt > now) {
    return mem.data as T;
  }

  try {
    const raw = localStorage.getItem(CACHE_PREFIX + key);
    if (raw) {
      const parsed = JSON.parse(raw) as CacheEntry<T>;
      if (parsed.expiresAt > now) {
        memoryCache.set(key, parsed);
        return parsed.data;
      }
      localStorage.removeItem(CACHE_PREFIX + key);
    }
  } catch {
    // ignore
  }
  return null;
}

export function setCachedData<T>(key: string, data: T, ttlMs = 5 * 60 * 1000) {
  const safeTtl = Number.isFinite(ttlMs) ? Math.max(0, ttlMs) : 5 * 60 * 1000;
  const entry: CacheEntry<T> = {
    data,
    expiresAt: Date.now() + safeTtl,
    updatedAt: Date.now(),
  };
  memoryCache.set(key, entry);
  try {
    // Only persist reasonably sized JSON to localStorage to avoid exceeding 5MB WebStorage limit
    const serialized = JSON.stringify(entry);
    if (serialized.length < 450000) {
      localStorage.setItem(CACHE_PREFIX + key, serialized);
    }
  } catch {
    // Clear older cache keys if localStorage is full
    clearOldCacheEntries();
  }
}

export function invalidateCache(keyPrefix?: string) {
  for (const k of Array.from(memoryCache.keys())) {
    if (!keyPrefix || k.startsWith(keyPrefix)) {
      memoryCache.delete(k);
    }
  }
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const fullKey = localStorage.key(i);
      if (!fullKey || !fullKey.startsWith(CACHE_PREFIX)) continue;
      const shortKey = fullKey.slice(CACHE_PREFIX.length);
      if (!keyPrefix || shortKey.startsWith(keyPrefix)) {
        localStorage.removeItem(fullKey);
      }
    }
  } catch {
    // ignore
  }
}

function clearOldCacheEntries() {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const fullKey = localStorage.key(i);
      if (fullKey && fullKey.startsWith(CACHE_PREFIX)) {
        localStorage.removeItem(fullKey);
      }
    }
  } catch {
    // ignore
  }
}

export function getStaleCachedData<T>(key: string): T | null {
  const mem = memoryCache.get(key);
  if (mem) return mem.data as T;
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + key);
    if (raw) {
      const parsed = JSON.parse(raw) as CacheEntry<T>;
      return parsed.data;
    }
  } catch {
    // ignore
  }
  return null;
}

export function listCachedKeysByPrefix(prefix: string): string[] {
  const keys = new Set<string>();
  for (const k of memoryCache.keys()) {
    if (k.startsWith(prefix)) keys.add(k);
  }
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const fullKey = localStorage.key(i);
      if (fullKey && fullKey.startsWith(CACHE_PREFIX)) {
        const shortKey = fullKey.slice(CACHE_PREFIX.length);
        if (shortKey.startsWith(prefix)) keys.add(shortKey);
      }
    }
  } catch {
    // ignore
  }
  return Array.from(keys);
}

// Adaptive quota guard: extends TTLs and suppresses optional background writes when daily usage rises
export function isQuotaSaverMode(): boolean {
  const stats = getQuotaStats();
  return stats.reads >= 180 || stats.writes >= 70;
}

// Safely updates an existing cached array in-place (never creates a partial cache if key wasn't cached yet)
export function patchCachedCollection<T>(
  key: string,
  updater: (prev: T[]) => T[],
  ttlMs = 12 * 60 * 1000
): boolean {
  const existing = getStaleCachedData<T[]>(key);
  if (!Array.isArray(existing)) return false;
  const next = updater(existing);
  setCachedData(key, next, ttlMs);
  return true;
}

export function upsertCachedCollectionItem<T extends { id: string; createdAt?: string }>(
  key: string,
  item: T,
  ttlMs = 12 * 60 * 1000
): boolean {
  return patchCachedCollection<T>(
    key,
    (prev) => {
      const idx = prev.findIndex((x) => x.id === item.id);
      const next =
        idx >= 0
          ? prev.map((x, i) => (i === idx ? { ...x, ...item } : x))
          : [item, ...prev];
      next.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      return next;
    },
    ttlMs
  );
}

export function removeCachedCollectionItem<T extends { id: string }>(
  key: string,
  docId: string,
  ttlMs = 12 * 60 * 1000
): boolean {
  return patchCachedCollection<T>(key, (prev) => prev.filter((x) => x.id !== docId), ttlMs);
}

