import test from 'node:test';
import assert from 'node:assert/strict';

class MemoryStorage {
  private store = new Map<string, string>();
  get length() {
    return this.store.size;
  }
  clear() {
    this.store.clear();
  }
  getItem(key: string) {
    return this.store.has(key) ? this.store.get(key)! : null;
  }
  key(index: number) {
    return Array.from(this.store.keys())[index] ?? null;
  }
  removeItem(key: string) {
    this.store.delete(key);
  }
  setItem(key: string, value: string) {
    this.store.set(key, String(value));
  }
}

const memStorage = new MemoryStorage();
Object.defineProperty(globalThis, 'localStorage', {
  value: memStorage,
  configurable: true,
  writable: true,
});

const quotaManager = await import('../src/services/quotaManager.ts');

test('quotaManager mencatat read, write, delete, cacheHit, serta memicu listener', () => {
  memStorage.clear();
  quotaManager.invalidateCache();

  let notifications = 0;
  const unsub = quotaManager.subscribeQuotaStats(() => {
    notifications++;
  });

  quotaManager.recordRead(3);
  quotaManager.recordWrite(2, true);
  quotaManager.recordDelete(1);
  quotaManager.recordCacheHit(5);

  const stats = quotaManager.getQuotaStats();
  assert.equal(stats.reads, 3);
  assert.equal(stats.writes, 2);
  assert.equal(stats.batchedOps, 2);
  assert.equal(stats.deletes, 1);
  assert.equal(stats.cacheHits, 5);
  assert.equal(notifications, 4);
  unsub();
});

test('quotaManager pulih dengan aman dari nilai localStorage korup/non-numerik', () => {
  memStorage.clear();
  const today = new Date().toISOString().slice(0, 10);
  memStorage.setItem(
    'spppt_quota_stats_v2',
    JSON.stringify({ date: today, reads: 'abc', writes: -10, deletes: null, cacheHits: 'NaN', batchedOps: undefined })
  );

  const stats = quotaManager.getQuotaStats();
  assert.equal(stats.reads, 0);
  assert.equal(stats.writes, 0);
  assert.equal(stats.deletes, 0);
  assert.equal(stats.cacheHits, 0);
  assert.equal(stats.batchedOps, 0);
});

test('quotaManager mengelola TTL cache, stale fallback, dan invalidasi prefix', () => {
  memStorage.clear();
  quotaManager.invalidateCache();

  quotaManager.setCachedData('col_assessments_9a', [{ id: 'a1', score: 90 }], 60_000);
  quotaManager.setCachedData('col_deadlines_9a', [{ id: 'd1' }], 60_000);

  assert.deepEqual(quotaManager.getCachedData('col_assessments_9a'), [{ id: 'a1', score: 90 }]);
  assert.deepEqual(quotaManager.listCachedKeysByPrefix('col_').sort(), [
    'col_assessments_9a',
    'col_deadlines_9a',
  ]);

  // Simulate expired cache directly in localStorage while preserving stale data
  const expiredPayload = JSON.stringify({
    data: [{ id: 'stale_1' }],
    expiresAt: Date.now() - 10_000,
    updatedAt: Date.now() - 20_000,
  });
  memStorage.setItem('spppt_cache_v2_only_local', expiredPayload);
  assert.deepEqual(quotaManager.getStaleCachedData('only_local'), [{ id: 'stale_1' }]);
  assert.equal(quotaManager.getCachedData('only_local'), null);

  quotaManager.invalidateCache('col_assessments_');
  assert.equal(quotaManager.getCachedData('col_assessments_9a'), null);
  assert.deepEqual(quotaManager.getCachedData('col_deadlines_9a'), [{ id: 'd1' }]);
});

test('upsertCachedCollectionItem dan removeCachedCollectionItem memperbarui cache secara aman tanpa membuat cache parsial', () => {
  memStorage.clear();
  quotaManager.invalidateCache();

  // Key not cached yet -> must return false and leave uncached
  const uncachedRes = quotaManager.upsertCachedCollectionItem('col_deadlines_9b', {
    id: 'dl1',
    createdAt: '2026-03-01T10:00:00Z',
  });
  assert.equal(uncachedRes, false);
  assert.equal(quotaManager.getCachedData('col_deadlines_9b'), null);

  // Key already cached -> updates existing item or prepends new one in-place
  quotaManager.setCachedData(
    'col_deadlines_9a',
    [{ id: 'dl1', title: 'Lama', createdAt: '2026-03-01T08:00:00Z' }],
    60_000
  );
  const updatedRes = quotaManager.upsertCachedCollectionItem('col_deadlines_9a', {
    id: 'dl2',
    title: 'Baru',
    createdAt: '2026-03-01T10:00:00Z',
  });
  assert.equal(updatedRes, true);
  const afterUpsert = quotaManager.getCachedData<Array<{ id: string; title: string }>>('col_deadlines_9a');
  assert.deepEqual(afterUpsert?.map((x) => x.id), ['dl2', 'dl1']);

  quotaManager.removeCachedCollectionItem('col_deadlines_9a', 'dl1');
  const afterRemove = quotaManager.getCachedData<Array<{ id: string; title: string }>>('col_deadlines_9a');
  assert.deepEqual(afterRemove?.map((x) => x.id), ['dl2']);
});

test('isQuotaSaverMode aktif saat pemakaian harian mendekati batas hemat kuota', () => {
  memStorage.clear();
  quotaManager.invalidateCache();
  assert.equal(quotaManager.isQuotaSaverMode(), false);

  quotaManager.recordRead(185);
  assert.equal(quotaManager.isQuotaSaverMode(), true);
});

