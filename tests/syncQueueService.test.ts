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

const syncQueue = await import('../src/services/syncQueueService.ts');

test('isQuotaOrTransientError dan isQuotaExhaustedError mengenali jenis error dengan akurat', () => {
  assert.equal(syncQueue.isQuotaExhaustedError({ code: 'resource-exhausted' }), true);
  assert.equal(
    syncQueue.isQuotaExhaustedError(new Error("Quota exceeded for quota metric 'Free daily write units'")),
    true
  );
  assert.equal(syncQueue.isQuotaExhaustedError({ code: 'unavailable' }), false);
  assert.equal(syncQueue.isQuotaOrTransientError({ code: 'unavailable' }), true);
  assert.equal(syncQueue.isQuotaOrTransientError(new Error('Failed to fetch')), true);
  assert.equal(syncQueue.isQuotaOrTransientError({ code: 'permission-denied', message: 'Missing permissions' }), false);
});

test('computeNextQuotaResetIso menghasilkan ISO timestamp valid di masa depan', () => {
  const now = new Date('2026-12-06T12:00:00.000Z');
  const nextIso = syncQueue.computeNextQuotaResetIso(now);
  const parsed = Date.parse(nextIso);
  assert.ok(!Number.isNaN(parsed));
  assert.ok(parsed > now.getTime());
});

test('enqueueSyncOp menggabungkan edit duplikat (coalescing) dan menyusun overlay UI optimistik', () => {
  memStorage.clear();

  syncQueue.enqueueSyncOp({
    opType: 'SET_CLASS_DOC',
    collectionName: 'deadlines',
    docId: 'dl_1',
    classId: 'cls-9a',
    payload: { id: 'dl_1', title: 'Versi Awal', createdAt: '2026-12-06T08:00:00.000Z' },
    error: { code: 'resource-exhausted', message: 'Quota exceeded' },
  });

  // Same collectionName + docId replaces prior pending op
  syncQueue.enqueueSyncOp({
    opType: 'SET_CLASS_DOC',
    collectionName: 'deadlines',
    docId: 'dl_1',
    classId: 'cls-9a',
    payload: { id: 'dl_1', title: 'Versi Revisi', createdAt: '2026-12-06T09:00:00.000Z' },
    error: { code: 'resource-exhausted', message: 'Quota exceeded' },
  });

  syncQueue.enqueueSyncOp({
    opType: 'DELETE_CLASS_DOC',
    collectionName: 'deadlines',
    docId: 'dl_old',
    classId: 'cls-9a',
    error: new Error('network-request-failed'),
  });

  const ops = syncQueue.getPendingSyncOps();
  assert.equal(ops.length, 2);

  const holdState = syncQueue.getSyncHoldState();
  assert.equal(holdState.isHeld, true);
  assert.equal(holdState.pendingCount, 2);

  const merged = syncQueue.applyPendingOpsToCollection<{ id: string; title: string; createdAt?: string }>(
    'deadlines',
    'cls-9a',
    [
      { id: 'dl_old', title: 'Lama', createdAt: '2026-12-01T00:00:00.000Z' },
      { id: 'dl_1', title: 'Stale Server', createdAt: '2026-12-05T00:00:00.000Z' },
    ]
  );

  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, 'dl_1');
  assert.equal(merged[0].title, 'Versi Revisi');
});

test('overlay profil, kelas, dan kontak guru merefleksikan operasi antrean terbaru', () => {
  memStorage.clear();

  syncQueue.enqueueSyncOp({
    opType: 'UPDATE_OWN_PROFILE',
    collectionName: 'users',
    docId: 'u_siswa',
    classId: 'cls-9a',
    payload: { name: 'Nama Baru', phone: '08123456789' },
    error: { code: 'unavailable' },
  });

  syncQueue.enqueueSyncOp({
    opType: 'SAVE_CLASS',
    collectionName: 'classes',
    docId: 'cls-9a',
    classId: 'cls-9a',
    payload: { troupeName: 'Teater Senja 9A' },
    error: { code: 'unavailable' },
  });

  syncQueue.enqueueSyncOp({
    opType: 'SAVE_TEACHER_CONTACT',
    collectionName: 'teacherContact',
    docId: 'teacherContact_cls-9a',
    classId: 'cls-9a',
    payload: {
      teacherId: 'g1',
      teacherName: 'Bapak Fikri',
      teacherWhatsapp: '628111222333',
      updatedAt: '2026-12-06T10:00:00.000Z',
    },
    error: { code: 'unavailable' },
  });

  const overlaidUsers = syncQueue.applyPendingProfileOverlay([
    {
      uid: 'u_siswa',
      name: 'Nama Lama',
      email: 'siswa@smpn10samarinda.sch.id',
      role: 'Pemeran',
      divisionId: 'div-pemeran',
      divisionName: 'Pemeran',
      classId: 'cls-9a',
      isActive: true,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    },
  ]);
  assert.equal(overlaidUsers[0].name, 'Nama Baru');
  assert.equal(overlaidUsers[0].phone, '08123456789');

  const overlaidClasses = syncQueue.applyPendingClassOverlay([
    {
      id: 'cls-9a',
      name: 'Kelas 9A',
      code: '9A',
      troupeName: 'Teater 9A',
      teacherId: 'g1',
      academicYear: '2026/2027',
      isActive: true,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    },
  ]);
  assert.equal(overlaidClasses[0].troupeName, 'Teater Senja 9A');

  const overlaidContact = syncQueue.applyPendingTeacherContactOverlay('cls-9a', null);
  assert.equal(overlaidContact?.teacherWhatsapp, '628111222333');
});
