// Persistent Offline & Quota-Hold Sync Queue + Hybrid Cross-Tab / Cross-Device Sync Engine
import { doc, deleteDoc, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { getDivisionForRole } from '../constants';
import {
  AssessmentHistoryItem,
  AssessmentItem,
  AssessorWeightsConfig,
  DriveFolderItem,
  SchoolClass,
  StageManagerConfig,
  TeacherContactConfig,
  UserProfile,
  UserRole,
} from '../types';
import {
  invalidateCache,
  recordDelete,
  recordWrite,
  removeCachedCollectionItem,
  upsertCachedCollectionItem,
} from './quotaManager';

const QUEUE_STORAGE_KEY = 'spppt_pending_sync_queue_v1';
const HOLD_STATE_KEY = 'spppt_quota_hold_state_v1';
const SYNC_CHANNEL_NAME = 'spppt_sync_v1';

export type PendingSyncOpType =
  | 'SET_CLASS_DOC'
  | 'DELETE_CLASS_DOC'
  | 'SAVE_ASSESSMENT'
  | 'DELETE_ASSESSMENT'
  | 'SAVE_STAGE_CONFIG'
  | 'SAVE_ASSESSOR_WEIGHTS'
  | 'SAVE_TEACHER_CONTACT'
  | 'SAVE_BOOKING_SETTINGS'
  | 'SAVE_CLASS'
  | 'UPDATE_OWN_PROFILE'
  | 'SAVE_DRIVE_FOLDERS'
  | 'MARK_NOTIF_READ';

export interface PendingSyncOp {
  id: string;
  opType: PendingSyncOpType;
  collectionName: string;
  docId: string;
  classId: string;
  payload?: Record<string, unknown>;
  meta?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  retryCount: number;
  status: 'HELD_QUOTA' | 'PENDING_OFFLINE' | 'SYNCING';
  lastError?: string;
}

export interface QuotaHoldState {
  isHeld: boolean;
  reason: 'QUOTA_EXHAUSTED' | 'OFFLINE' | null;
  heldSince: string | null;
  nextResetAt: string | null;
  lastSyncAt: string | null;
  lastFlushError: string | null;
  isSyncing: boolean;
  pendingCount: number;
}

type SyncDataListener = (collectionName: string, classId: string) => void;

const holdListeners = new Set<() => void>();
const dataSyncListeners = new Set<{
  collections: Set<string>;
  classId: string;
  cb: SyncDataListener;
}>();

let flushInFlight = false;
let schedulerInitialized = false;
let broadcastChannel: BroadcastChannel | null = null;

function getChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null;
  if (!broadcastChannel) {
    try {
      broadcastChannel = new BroadcastChannel(SYNC_CHANNEL_NAME);
    } catch {
      return null;
    }
  }
  return broadcastChannel;
}

export function isQuotaOrTransientError(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '').toLowerCase()
      : '';
  const msg = (error instanceof Error ? error.message : String(error || '')).toLowerCase();

  return (
    code.includes('resource-exhausted') ||
    code.includes('unavailable') ||
    code.includes('deadline-exceeded') ||
    code.includes('aborted') ||
    msg.includes('resource-exhausted') ||
    msg.includes('quota exceeded') ||
    msg.includes('free daily') ||
    msg.includes('the client is offline') ||
    msg.includes('network-request-failed') ||
    msg.includes('failed to fetch') ||
    msg.includes('unavailable')
  );
}

export function isQuotaExhaustedError(error: unknown): boolean {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '').toLowerCase()
      : '';
  const msg = (error instanceof Error ? error.message : String(error || '')).toLowerCase();
  return (
    code.includes('resource-exhausted') ||
    msg.includes('resource-exhausted') ||
    msg.includes('quota exceeded') ||
    msg.includes('free daily')
  );
}

// Firestore Spark Free Tier daily quota resets at 00:00 America/Los_Angeles (Pacific Time)
export function computeNextQuotaResetIso(fromDate = new Date()): string {
  try {
    const laFormatter = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    const parts = Object.fromEntries(
      laFormatter.formatToParts(fromDate).map((p) => [p.type, p.value])
    );
    const hour = Number(parts.hour || '0');
    const minute = Number(parts.minute || '0');
    const second = Number(parts.second || '0');
    const elapsedSecondsLa = hour * 3600 + minute * 60 + second;
    const remainingSeconds = Math.max(60, 24 * 3600 - elapsedSecondsLa + 120);
    return new Date(fromDate.getTime() + remainingSeconds * 1000).toISOString();
  } catch {
    return new Date(fromDate.getTime() + 12 * 3600 * 1000).toISOString();
  }
}

export function getPendingSyncOps(): PendingSyncOp[] {
  try {
    const raw = localStorage.getItem(QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PendingSyncOp[]) : [];
  } catch {
    return [];
  }
}

function savePendingSyncOps(ops: PendingSyncOp[]) {
  try {
    localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(ops));
  } catch {
    // keep latest items if WebStorage is tight
    try {
      localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(ops.slice(-50)));
    } catch {
      // ignore
    }
  }
}

export function getSyncHoldState(): QuotaHoldState {
  const ops = getPendingSyncOps();
  try {
    const raw = localStorage.getItem(HOLD_STATE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<QuotaHoldState>;
      return {
        isHeld: Boolean(parsed.isHeld && ops.length > 0),
        reason: ops.length > 0 ? parsed.reason || 'QUOTA_EXHAUSTED' : null,
        heldSince: ops.length > 0 ? parsed.heldSince || null : null,
        nextResetAt: ops.length > 0 ? parsed.nextResetAt || null : null,
        lastSyncAt: parsed.lastSyncAt || null,
        lastFlushError: parsed.lastFlushError || null,
        isSyncing: flushInFlight,
        pendingCount: ops.length,
      };
    }
  } catch {
    // ignore
  }
  return {
    isHeld: ops.length > 0,
    reason: ops.length > 0 ? 'QUOTA_EXHAUSTED' : null,
    heldSince: null,
    nextResetAt: null,
    lastSyncAt: null,
    lastFlushError: null,
    isSyncing: flushInFlight,
    pendingCount: ops.length,
  };
}

function saveSyncHoldState(state: QuotaHoldState) {
  try {
    localStorage.setItem(HOLD_STATE_KEY, JSON.stringify(state));
  } catch {
    // ignore
  }
  holdListeners.forEach((cb) => cb());
  getChannel()?.postMessage({ type: 'HOLD_STATE_UPDATED' });
}

export function subscribeSyncHoldState(cb: () => void): () => void {
  holdListeners.add(cb);
  return () => holdListeners.delete(cb);
}

export function subscribeDataSync(
  collections: string[],
  classId: string,
  cb: SyncDataListener
): () => void {
  const entry = {
    collections: new Set(collections),
    classId,
    cb,
  };
  dataSyncListeners.add(entry);
  return () => {
    dataSyncListeners.delete(entry);
  };
}

export function notifyDataSyncListeners(
  collectionName: string,
  classId: string,
  broadcastToOtherTabs = true
) {
  dataSyncListeners.forEach((entry) => {
    const classMatches = !classId || !entry.classId || entry.classId === classId || collectionName === '*';
    const colMatches =
      collectionName === '*' || entry.collections.has('*') || entry.collections.has(collectionName);
    if (classMatches && colMatches) {
      entry.cb(collectionName, classId);
    }
  });
  if (broadcastToOtherTabs) {
    getChannel()?.postMessage({ type: 'DATA_SYNC', collectionName, classId });
  }
}

export function enqueueSyncOp(params: {
  opType: PendingSyncOpType;
  collectionName: string;
  docId: string;
  classId: string;
  payload?: Record<string, unknown>;
  meta?: Record<string, unknown>;
  error?: unknown;
}): PendingSyncOp {
  const now = new Date().toISOString();
  const ops = getPendingSyncOps();
  const quotaErr = isQuotaExhaustedError(params.error);
  const reason: 'QUOTA_EXHAUSTED' | 'OFFLINE' = quotaErr ? 'QUOTA_EXHAUSTED' : 'OFFLINE';

  // Coalesce duplicate edits to same docId in queue
  let nextOps = ops.filter(
    (item) => !(item.collectionName === params.collectionName && item.docId === params.docId)
  );

  const newOp: PendingSyncOp = {
    id: `q_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    opType: params.opType,
    collectionName: params.collectionName,
    docId: params.docId,
    classId: params.classId,
    payload: params.payload,
    meta: params.meta,
    createdAt: now,
    updatedAt: now,
    retryCount: 0,
    status: quotaErr ? 'HELD_QUOTA' : 'PENDING_OFFLINE',
    lastError: params.error instanceof Error ? params.error.message.slice(0, 200) : String(params.error || ''),
  };
  nextOps.push(newOp);
  savePendingSyncOps(nextOps);

  const prev = getSyncHoldState();
  saveSyncHoldState({
    isHeld: true,
    reason,
    heldSince: prev.heldSince || now,
    nextResetAt: quotaErr ? prev.nextResetAt || computeNextQuotaResetIso() : prev.nextResetAt,
    lastSyncAt: prev.lastSyncAt,
    lastFlushError: newOp.lastError || null,
    isSyncing: false,
    pendingCount: nextOps.length,
  });

  notifyDataSyncListeners(params.collectionName, params.classId);
  return newOp;
}

// --- Optimistic Cache Overlays so held items appear immediately in UI ---
export function applyPendingOpsToCollection<T extends { id: string; createdAt?: string }>(
  collectionName: string,
  classId: string,
  baseItems: T[]
): T[] {
  const ops = getPendingSyncOps().filter(
    (op) => op.collectionName === collectionName && (!classId || op.classId === classId)
  );
  if (ops.length === 0) return baseItems;

  const map = new Map<string, T>();
  baseItems.forEach((item) => map.set(item.id, item));

  for (const op of ops) {
    if (op.opType === 'DELETE_CLASS_DOC' || op.opType === 'DELETE_ASSESSMENT') {
      map.delete(op.docId);
    } else if (
      (op.opType === 'SET_CLASS_DOC' || op.opType === 'SAVE_ASSESSMENT') &&
      op.payload
    ) {
      const existing = map.get(op.docId) || ({} as T);
      map.set(op.docId, {
        ...existing,
        ...(op.payload as Partial<T>),
        id: op.docId,
      } as T);
    }
  }

  const merged = Array.from(map.values());
  merged.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  return merged;
}

export function applyPendingProfileOverlay(classUsers: UserProfile[]): UserProfile[] {
  const ops = getPendingSyncOps().filter((op) => op.opType === 'UPDATE_OWN_PROFILE');
  if (ops.length === 0) return classUsers;
  const byUid = new Map(ops.map((op) => [op.docId, op.payload || {}]));
  return classUsers.map((u) => {
    const patch = byUid.get(u.uid);
    if (!patch) return u;
    return {
      ...u,
      name: typeof patch.name === 'string' ? patch.name : u.name,
      photoUrl: typeof patch.photoUrl === 'string' ? patch.photoUrl : u.photoUrl,
      phone: typeof patch.phone === 'string' ? patch.phone : u.phone,
      nis: typeof patch.nis === 'string' ? patch.nis : u.nis,
    };
  });
}

export function applyPendingClassOverlay(classes: SchoolClass[]): SchoolClass[] {
  const ops = getPendingSyncOps().filter((op) => op.opType === 'SAVE_CLASS');
  if (ops.length === 0) return classes;
  const map = new Map(classes.map((c) => [c.id, c]));
  ops.forEach((op) => {
    if (op.payload) {
      const prev = map.get(op.docId);
      map.set(op.docId, { ...(prev || {}), ...(op.payload as unknown as SchoolClass), id: op.docId });
    }
  });
  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export function applyPendingTeacherContactOverlay(
  classId: string,
  current: TeacherContactConfig | null
): TeacherContactConfig | null {
  const op = getPendingSyncOps().find(
    (item) => item.opType === 'SAVE_TEACHER_CONTACT' && item.classId === classId
  );
  if (!op || !op.payload) return current;
  return op.payload as unknown as TeacherContactConfig;
}

async function executePendingOp(op: PendingSyncOp): Promise<void> {
  const safeId = op.docId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  switch (op.opType) {
    case 'SET_CLASS_DOC': {
      const merged = { ...(op.payload || {}), id: safeId, classId: op.classId };
      await setDoc(doc(db, op.collectionName, safeId), merged, { merge: true });
      recordWrite(1);
      upsertCachedCollectionItem(`col_${op.collectionName}_${op.classId}`, merged);
      break;
    }
    case 'DELETE_CLASS_DOC': {
      await deleteDoc(doc(db, op.collectionName, op.docId));
      recordDelete(1);
      removeCachedCollectionItem(`col_${op.collectionName}_${op.classId}`, op.docId);
      break;
    }
    case 'SAVE_ASSESSMENT': {
      const assessment = op.payload as unknown as AssessmentItem;
      const hist = op.meta?.history as AssessmentHistoryItem | undefined;
      const batch = writeBatch(db);
      batch.set(doc(db, 'assessments', assessment.id), assessment, { merge: true });
      if (hist) {
        batch.set(doc(db, 'assessmentHistory', hist.id), hist);
      }
      await batch.commit();
      recordWrite(hist ? 2 : 1, true);
      upsertCachedCollectionItem(`col_assessments_${op.classId}`, assessment);
      if (hist) upsertCachedCollectionItem(`col_assessmentHistory_${op.classId}`, hist);
      break;
    }
    case 'DELETE_ASSESSMENT': {
      const hist = op.meta?.history as AssessmentHistoryItem | undefined;
      const batch = writeBatch(db);
      batch.delete(doc(db, 'assessments', op.docId));
      if (hist) {
        batch.set(doc(db, 'assessmentHistory', hist.id), hist);
      }
      await batch.commit();
      recordDelete(1);
      recordWrite(hist ? 1 : 0, true);
      removeCachedCollectionItem(`col_assessments_${op.classId}`, op.docId);
      if (hist) upsertCachedCollectionItem(`col_assessmentHistory_${op.classId}`, hist);
      break;
    }
    case 'SAVE_STAGE_CONFIG': {
      await setDoc(
        doc(db, 'classes', op.classId, 'config', 'stageManager'),
        {
          ...((op.payload || {}) as unknown as StageManagerConfig),
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
      recordWrite(1);
      break;
    }
    case 'SAVE_ASSESSOR_WEIGHTS': {
      const payload = { ...((op.payload || {}) as unknown as AssessorWeightsConfig), updatedAt: new Date().toISOString() };
      await setDoc(doc(db, 'classes', op.classId, 'config', 'assessorWeights'), payload, { merge: true });
      recordWrite(1);
      invalidateCache(`weights_${op.classId}`);
      break;
    }
    case 'SAVE_TEACHER_CONTACT': {
      await setDoc(doc(db, 'classes', op.classId, 'config', 'teacherContact'), op.payload || {}, {
        merge: true,
      });
      recordWrite(1);
      invalidateCache(`teacher_contact_${op.classId}`);
      break;
    }
    case 'SAVE_BOOKING_SETTINGS': {
      const p = op.payload || {};
      await setDoc(
        doc(db, 'classes', op.classId, 'config', 'booking'),
        {
          minLeadDays: Number.isFinite(Number(p.minLeadDays)) ? Math.max(0, Number(p.minLeadDays)) : 0,
          maxPerUser: Number.isFinite(Number(p.maxPerUser)) ? Math.max(1, Number(p.maxPerUser)) : 5,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
      recordWrite(1);
      invalidateCache(`booking_cfg_${op.classId}`);
      break;
    }
    case 'SAVE_CLASS': {
      await setDoc(doc(db, 'classes', op.docId), op.payload || {}, { merge: true });
      recordWrite(1);
      invalidateCache('classes_all');
      invalidateCache(`class_single_${op.docId}`);
      break;
    }
    case 'UPDATE_OWN_PROFILE': {
      const uid = op.docId;
      const now = new Date().toISOString();
      const p = op.payload || {};
      const batch = writeBatch(db);
      let writeOps = 0;
      const publicPatch: Record<string, unknown> = { updatedAt: now };
      if (typeof p.name === 'string') {
        const cleanName = p.name.trim().slice(0, 120);
        if (cleanName) {
          publicPatch.name = cleanName;
          publicPatch.displayName = cleanName;
        }
      }
      if (typeof p.photoUrl === 'string') publicPatch.photoUrl = p.photoUrl.slice(0, 390000);
      if (typeof p.role === 'string') {
        const div = getDivisionForRole(p.role as UserRole);
        publicPatch.role = p.role;
        publicPatch.divisionId = div.divisionId;
        publicPatch.divisionName = div.divisionName;
      }
      if (Object.keys(publicPatch).length > 1) {
        batch.update(doc(db, 'users', uid), publicPatch);
        writeOps += 1;
      }
      if (p.phone !== undefined || p.nis !== undefined) {
        const fallbackEmail =
          typeof p.email === 'string' && p.email.trim()
            ? p.email.trim()
            : auth.currentUser?.email || '';
        const privPatch: Record<string, unknown> = {
          uid,
          email: fallbackEmail.slice(0, 200),
          classId: op.classId,
          updatedAt: now,
        };
        if (p.phone !== undefined) privPatch.phone = String(p.phone || '').slice(0, 32);
        if (p.nis !== undefined) privPatch.nis = String(p.nis || '').slice(0, 40);
        batch.set(doc(db, 'userPrivate', uid), privPatch, { merge: true });
        writeOps += 1;
      }
      if (writeOps > 0) {
        await batch.commit();
        recordWrite(writeOps, writeOps > 1);
      }
      invalidateCache(`class_users_${op.classId}`);
      break;
    }
    case 'SAVE_DRIVE_FOLDERS': {
      await setDoc(doc(db, 'systemConfig', 'driveFolders'), {
        id: 'driveFolders',
        folders: (op.payload?.folders as DriveFolderItem[]) || [],
        updatedAt: new Date().toISOString(),
      });
      recordWrite(1);
      invalidateCache('sys_drive_folders');
      break;
    }
    case 'MARK_NOTIF_READ': {
      await updateDoc(doc(db, 'notifications', op.docId), { read: true });
      recordWrite(1);
      break;
    }
  }
}

export async function flushPendingSyncQueue(manual = false): Promise<{
  flushed: number;
  remaining: number;
  heldByQuota: boolean;
}> {
  if (flushInFlight) {
    const ops = getPendingSyncOps();
    return { flushed: 0, remaining: ops.length, heldByQuota: getSyncHoldState().isHeld };
  }

  const queue = getPendingSyncOps();
  if (queue.length === 0) {
    saveSyncHoldState({
      ...getSyncHoldState(),
      isHeld: false,
      reason: null,
      heldSince: null,
      nextResetAt: null,
      isSyncing: false,
      pendingCount: 0,
    });
    return { flushed: 0, remaining: 0, heldByQuota: false };
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { flushed: 0, remaining: queue.length, heldByQuota: true };
  }

  const state = getSyncHoldState();
  if (
    !manual &&
    state.isHeld &&
    state.reason === 'QUOTA_EXHAUSTED' &&
    state.nextResetAt &&
    Date.now() < Date.parse(state.nextResetAt)
  ) {
    // Hold until quota reset time arrives
    return { flushed: 0, remaining: queue.length, heldByQuota: true };
  }

  flushInFlight = true;
  saveSyncHoldState({ ...state, isSyncing: true });

  let flushed = 0;
  let remaining = [...queue];
  let heldByQuota = false;

  try {
    for (const op of queue) {
      try {
        await executePendingOp(op);
        remaining = remaining.filter((item) => item.id !== op.id);
        savePendingSyncOps(remaining);
        flushed++;
        notifyDataSyncListeners(op.collectionName, op.classId);
      } catch (err) {
        if (isQuotaOrTransientError(err)) {
          heldByQuota = true;
          const quotaErr = isQuotaExhaustedError(err);
          const updatedRemaining = remaining.map((item) =>
            item.id === op.id
              ? {
                  ...item,
                  retryCount: item.retryCount + 1,
                  status: (quotaErr ? 'HELD_QUOTA' : 'PENDING_OFFLINE') as PendingSyncOp['status'],
                  lastError: err instanceof Error ? err.message.slice(0, 200) : String(err),
                }
              : item
          );
          savePendingSyncOps(updatedRemaining);
          saveSyncHoldState({
            isHeld: true,
            reason: quotaErr ? 'QUOTA_EXHAUSTED' : 'OFFLINE',
            heldSince: state.heldSince || new Date().toISOString(),
            nextResetAt: quotaErr ? computeNextQuotaResetIso() : state.nextResetAt,
            lastSyncAt: state.lastSyncAt,
            lastFlushError: err instanceof Error ? err.message.slice(0, 200) : String(err),
            isSyncing: false,
            pendingCount: updatedRemaining.length,
          });
          remaining = updatedRemaining;
          break;
        } else {
          // Drop permanently invalid item (e.g. permission denied) so it doesn't poison FIFO queue
          remaining = remaining.filter((item) => item.id !== op.id);
          savePendingSyncOps(remaining);
        }
      }
    }

    if (!heldByQuota) {
      const now = new Date().toISOString();
      saveSyncHoldState({
        isHeld: remaining.length > 0,
        reason: remaining.length > 0 ? state.reason : null,
        heldSince: remaining.length > 0 ? state.heldSince : null,
        nextResetAt: remaining.length > 0 ? state.nextResetAt : null,
        lastSyncAt: flushed > 0 ? now : state.lastSyncAt,
        lastFlushError: null,
        isSyncing: false,
        pendingCount: remaining.length,
      });
    }
  } finally {
    flushInFlight = false;
    holdListeners.forEach((cb) => cb());
  }

  return { flushed, remaining: remaining.length, heldByQuota };
}

export function startAutoSyncScheduler(onFlushed?: (count: number) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const ch = getChannel();

  const onChannelMsg = (evt: MessageEvent) => {
    const data = evt.data as { type?: string; collectionName?: string; classId?: string };
    if (data?.type === 'DATA_SYNC' && data.collectionName) {
      invalidateCache(
        data.collectionName === 'users'
          ? `class_users_${data.classId}`
          : data.collectionName === 'classes'
          ? 'classes_all'
          : `col_${data.collectionName}_${data.classId}`
      );
      notifyDataSyncListeners(data.collectionName, data.classId || '', false);
    } else if (data?.type === 'HOLD_STATE_UPDATED') {
      holdListeners.forEach((cb) => cb());
    }
  };

  ch?.addEventListener('message', onChannelMsg);

  const tryResume = async () => {
    const res = await flushPendingSyncQueue(false);
    if (res.flushed > 0) {
      onFlushed?.(res.flushed);
    }
  };

  const handleOnline = () => {
    tryResume();
  };
  const handleVisibility = () => {
    if (document.visibilityState === 'visible') {
      tryResume();
    }
  };
  const handleStorage = (e: StorageEvent) => {
    if (e.key === QUEUE_STORAGE_KEY || e.key === HOLD_STATE_KEY) {
      holdListeners.forEach((cb) => cb());
    }
  };

  window.addEventListener('online', handleOnline);
  document.addEventListener('visibilitychange', handleVisibility);
  window.addEventListener('storage', handleStorage);

  // Initial check on startup + 30s auto-resume check when quota reset time passes
  if (!schedulerInitialized) {
    schedulerInitialized = true;
    setTimeout(() => {
      tryResume();
    }, 2000);
  }
  const interval = window.setInterval(() => {
    const st = getSyncHoldState();
    if (st.pendingCount > 0) {
      tryResume();
    }
  }, 30 * 1000);

  return () => {
    ch?.removeEventListener('message', onChannelMsg);
    window.removeEventListener('online', handleOnline);
    document.removeEventListener('visibilitychange', handleVisibility);
    window.removeEventListener('storage', handleStorage);
    window.clearInterval(interval);
  };
}
