// Cryptographically Verified Backup, Multi-Class Export, Optional AES-GCM Encryption & Rolling Local Safety Snapshots
import { doc, getDoc, writeBatch } from 'firebase/firestore';
import { db } from '../firebase';
import { DriveFolderItem, SchoolClass, StageManagerConfig, UserProfile } from '../types';
import { getStaleCachedData, invalidateCache, recordWrite } from './quotaManager';
import {
  BACKUP_COLLECTIONS,
  createClassBackup,
  fetchAllUsersForAdmin,
  fetchAssessorWeights,
  fetchClassUsers,
  fetchDriveFolders,
  fetchTeacherContact,
  makeId,
} from './firestoreService';
import {
  applyPendingOpsToCollection,
  enqueueSyncOp,
  getPendingSyncOps,
  isQuotaOrTransientError,
  PendingSyncOp,
} from './syncQueueService';

export const OFFICIAL_APP_NAME = 'SP-PPT Samarinda — Sistem Penilaian Proyek Produksi Teater';
const LOCAL_SNAPSHOTS_KEY = 'spppt_local_snapshots_v1';
const LAST_SNAPSHOT_TS_KEY = 'spppt_last_auto_snapshot_ts_v1';

export interface BackupManifest {
  appName: string;
  schemaVersion: '3.0';
  scope: 'SINGLE_CLASS' | 'ALL_CLASSES';
  sourceMode: 'LIVE_FIRESTORE' | 'CACHE_AND_QUEUE_FALLBACK';
  exportedAt: string;
  exportedBy: string;
  exportedByRole: string;
  classIds: string[];
  classNames: string[];
  totalDocuments: number;
  pendingQueueCount: number;
  encrypted: boolean;
  checksumSha256: string;
}

export interface BackupPayloadBody {
  classes: SchoolClass[];
  classConfigs: Record<
    string,
    {
      stageManager?: StageManagerConfig | null;
      assessorWeights?: unknown;
      teacherContact?: unknown;
    }
  >;
  collectionsByClass: Record<string, Record<string, Record<string, unknown>[]>>;
  users: UserProfile[];
  driveFolders: DriveFolderItem[];
  pendingSyncQueue: PendingSyncOp[];
}

export interface EncryptedBlob {
  alg: 'AES-GCM-256';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  saltB64: string;
  ivB64: string;
  ciphertextB64: string;
}

export interface VerifiedBackupPackage {
  manifest: BackupManifest;
  data?: BackupPayloadBody;
  encryptedData?: EncryptedBlob;
}

export interface LocalSafetySnapshot {
  id: string;
  createdAt: string;
  classId: string;
  className: string;
  classCode: string;
  totalDocuments: number;
  pendingCount: number;
  checksumSha256: string;
  packageData: VerifiedBackupPackage;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function sha256Hex(text: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const encoded = new TextEncoder().encode(text);
    const digest = await crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback deterministic FNV-1a hex if crypto.subtle unavailable
  let h1 = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h1 ^= text.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
  }
  return `fnv_${(h1 >>> 0).toString(16).padStart(8, '0')}_${text.length}`;
}

async function deriveAesKey(password: string, salt: Uint8Array, iterations = 100000): Promise<CryptoKey> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptPayloadWithPassword(
  payload: BackupPayloadBody,
  password: string
): Promise<EncryptedBlob> {
  if (!crypto?.subtle) {
    throw new Error('Browser tidak mendukung Web Crypto API untuk enkripsi.');
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const iterations = 100000;
  const key = await deriveAesKey(password, salt, iterations);
  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const cipherBuffer = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);

  return {
    alg: 'AES-GCM-256',
    kdf: 'PBKDF2-SHA256',
    iterations,
    saltB64: bytesToBase64(salt),
    ivB64: bytesToBase64(iv),
    ciphertextB64: bytesToBase64(new Uint8Array(cipherBuffer)),
  };
}

export async function decryptPayloadWithPassword(
  blob: EncryptedBlob,
  password: string
): Promise<BackupPayloadBody> {
  if (!crypto?.subtle) {
    throw new Error('Browser tidak mendukung Web Crypto API untuk dekripsi.');
  }
  const salt = base64ToBytes(blob.saltB64);
  const iv = base64ToBytes(blob.ivB64);
  const cipher = base64ToBytes(blob.ciphertextB64);
  const key = await deriveAesKey(password, salt, blob.iterations || 100000);
  const plainBuffer = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    cipher as BufferSource
  );
  const decoded = new TextDecoder().decode(plainBuffer);
  return JSON.parse(decoded) as BackupPayloadBody;
}

function readCachedClassBody(
  targetClasses: SchoolClass[],
  fallbackUsers: UserProfile[],
  stageConfig?: StageManagerConfig
): { body: BackupPayloadBody; totalDocs: number } {
  const collectionsByClass: Record<string, Record<string, Record<string, unknown>[]>> = {};
  const classConfigs: BackupPayloadBody['classConfigs'] = {};
  let totalDocs = 0;

  for (const cls of targetClasses) {
    const cols: Record<string, Record<string, unknown>[]> = {};
    for (const col of BACKUP_COLLECTIONS) {
      const stale = getStaleCachedData<Record<string, unknown>[]>(`col_${col}_${cls.id}`) || [];
      const merged = applyPendingOpsToCollection(
        col,
        cls.id,
        stale as ({ id: string; createdAt?: string } & Record<string, unknown>)[]
      );
      cols[col] = merged;
      totalDocs += merged.length;
    }
    collectionsByClass[cls.id] = cols;

    const weights = getStaleCachedData(`weights_${cls.id}`) || null;
    const contactWrap = getStaleCachedData<{ contact: unknown }>(`teacher_contact_${cls.id}`);
    classConfigs[cls.id] = {
      stageManager: stageConfig || null,
      assessorWeights: weights,
      teacherContact: contactWrap?.contact || null,
    };
  }

  const cachedAdminUsers = getStaleCachedData<UserProfile[]>('admin_all_users');
  const cachedClassUsers =
    targetClasses.length === 1
      ? getStaleCachedData<UserProfile[]>(`class_users_${targetClasses[0].id}`)
      : null;

  const users = cachedAdminUsers || cachedClassUsers || fallbackUsers;
  const driveFolders = getStaleCachedData<DriveFolderItem[]>('sys_drive_folders') || [];
  const pendingSyncQueue = getPendingSyncOps();

  return {
    body: {
      classes: targetClasses,
      classConfigs,
      collectionsByClass,
      users,
      driveFolders,
      pendingSyncQueue,
    },
    totalDocs,
  };
}

export async function createVerifiedBackupPackage(params: {
  user: UserProfile;
  scope: 'SINGLE_CLASS' | 'ALL_CLASSES';
  activeClass: SchoolClass;
  allClasses: SchoolClass[];
  classUsers: UserProfile[];
  encryptionPassword?: string;
}): Promise<VerifiedBackupPackage> {
  const { user, scope, activeClass, allClasses, classUsers, encryptionPassword } = params;
  const targetClasses = scope === 'ALL_CLASSES' && allClasses.length > 0 ? allClasses : [activeClass];
  const pendingSyncQueue = getPendingSyncOps();

  let sourceMode: BackupManifest['sourceMode'] = 'LIVE_FIRESTORE';
  let body: BackupPayloadBody;
  let totalDocuments = 0;

  try {
    const collectionsByClass: Record<string, Record<string, Record<string, unknown>[]>> = {};
    const classConfigs: BackupPayloadBody['classConfigs'] = {};

    for (const cls of targetClasses) {
      const cols = await createClassBackup(cls.id);
      collectionsByClass[cls.id] = cols as Record<string, Record<string, unknown>[]>;
      Object.values(cols).forEach((arr) => {
        totalDocuments += arr.length;
      });

      let stageManager: StageManagerConfig | null = null;
      try {
        const smSnap = await getDoc(doc(db, 'classes', cls.id, 'config', 'stageManager'));
        if (smSnap.exists()) stageManager = smSnap.data() as StageManagerConfig;
      } catch {
        // ignore optional config read
      }
      const assessorWeights = await fetchAssessorWeights(cls.id);
      const teacherContact = await fetchTeacherContact(cls.id);
      classConfigs[cls.id] = { stageManager, assessorWeights, teacherContact };
    }

    let users: UserProfile[] = classUsers;
    if (scope === 'ALL_CLASSES' && ['Super Admin', 'Admin'].includes(user.role)) {
      users = await fetchAllUsersForAdmin(true);
    } else if (scope === 'SINGLE_CLASS') {
      users = await fetchClassUsers(activeClass.id, true);
    }

    const driveFolders = await fetchDriveFolders();

    body = {
      classes: targetClasses,
      classConfigs,
      collectionsByClass,
      users,
      driveFolders,
      pendingSyncQueue,
    };
  } catch (err) {
    if (isQuotaOrTransientError(err)) {
      sourceMode = 'CACHE_AND_QUEUE_FALLBACK';
      const fallback = readCachedClassBody(targetClasses, classUsers);
      body = fallback.body;
      totalDocuments = fallback.totalDocs;
    } else {
      throw err;
    }
  }

  const bodyJson = JSON.stringify(body);
  const checksumSha256 = await sha256Hex(bodyJson);
  const passwordClean = (encryptionPassword || '').trim();

  const manifest: BackupManifest = {
    appName: OFFICIAL_APP_NAME,
    schemaVersion: '3.0',
    scope,
    sourceMode,
    exportedAt: new Date().toISOString(),
    exportedBy: user.name,
    exportedByRole: user.role,
    classIds: targetClasses.map((c) => c.id),
    classNames: targetClasses.map((c) => c.name),
    totalDocuments,
    pendingQueueCount: pendingSyncQueue.length,
    encrypted: Boolean(passwordClean),
    checksumSha256,
  };

  if (passwordClean) {
    const encryptedData = await encryptPayloadWithPassword(body, passwordClean);
    return { manifest, encryptedData };
  }

  return { manifest, data: body };
}

export interface InspectedBackupResult {
  valid: boolean;
  needsPassword: boolean;
  integrityStatus: 'VERIFIED' | 'TAMPERED' | 'LEGACY_NO_CHECKSUM';
  manifest?: BackupManifest;
  payload?: BackupPayloadBody;
  legacyCollections?: Record<string, Record<string, unknown>[]>;
  errorMessage?: string;
}

export async function inspectAndVerifyBackup(
  rawText: string,
  password?: string
): Promise<InspectedBackupResult> {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    return {
      valid: false,
      needsPassword: false,
      integrityStatus: 'TAMPERED',
      errorMessage: 'Format JSON tidak valid.',
    };
  }

  // Verified v3.0 package
  if (parsed.manifest && typeof parsed.manifest === 'object') {
    const pkg = parsed as unknown as VerifiedBackupPackage;
    const manifest = pkg.manifest;

    if (manifest.encrypted) {
      if (!pkg.encryptedData) {
        return {
          valid: false,
          needsPassword: false,
          integrityStatus: 'TAMPERED',
          manifest,
          errorMessage: 'Data terenkripsi tidak ditemukan di dalam berkas backup.',
        };
      }
      if (!password || !password.trim()) {
        return {
          valid: false,
          needsPassword: true,
          integrityStatus: 'VERIFIED',
          manifest,
        };
      }
      try {
        const decrypted = await decryptPayloadWithPassword(pkg.encryptedData, password.trim());
        const computed = await sha256Hex(JSON.stringify(decrypted));
        const ok = computed === manifest.checksumSha256;
        return {
          valid: ok,
          needsPassword: false,
          integrityStatus: ok ? 'VERIFIED' : 'TAMPERED',
          manifest,
          payload: ok ? decrypted : undefined,
          errorMessage: ok ? undefined : 'Checksum SHA-256 tidak cocok. Berkas mungkin rusak atau dimodifikasi.',
        };
      } catch {
        return {
          valid: false,
          needsPassword: true,
          integrityStatus: 'TAMPERED',
          manifest,
          errorMessage: 'Kata sandi dekripsi salah atau berkas rusak.',
        };
      }
    }

    if (!pkg.data) {
      return {
        valid: false,
        needsPassword: false,
        integrityStatus: 'TAMPERED',
        manifest,
        errorMessage: 'Payload data backup kosong.',
      };
    }

    const computed = await sha256Hex(JSON.stringify(pkg.data));
    const ok = !manifest.checksumSha256 || computed === manifest.checksumSha256;
    return {
      valid: ok,
      needsPassword: false,
      integrityStatus: ok ? 'VERIFIED' : 'TAMPERED',
      manifest,
      payload: ok ? pkg.data : undefined,
      errorMessage: ok ? undefined : 'Checksum SHA-256 tidak cocok! Data cadangan terdeteksi korup atau diubah.',
    };
  }

  // Legacy v2.x package
  const cols = (parsed.collections || parsed) as Record<string, Record<string, unknown>[]>;
  if (cols && typeof cols === 'object') {
    return {
      valid: true,
      needsPassword: false,
      integrityStatus: 'LEGACY_NO_CHECKSUM',
      legacyCollections: cols,
    };
  }

  return {
    valid: false,
    needsPassword: false,
    integrityStatus: 'TAMPERED',
    errorMessage: 'Struktur berkas cadangan tidak dikenali.',
  };
}

export async function executeVerifiedRestore(
  inspection: InspectedBackupResult,
  fallbackClassId: string
): Promise<{ restoredDocs: number; queuedDueToQuota: number }> {
  let restoredDocs = 0;
  let queuedDueToQuota = 0;

  const restoreClassCols = async (
    classId: string,
    collectionsData: Record<string, Record<string, unknown>[]>
  ) => {
    for (const col of Object.keys(collectionsData)) {
      if (!BACKUP_COLLECTIONS.includes(col)) continue;
      const rows = collectionsData[col];
      if (!Array.isArray(rows) || rows.length === 0) continue;

      for (let i = 0; i < rows.length; i += 400) {
        const chunk = rows.slice(i, i + 400);
        try {
          const batch = writeBatch(db);
          for (const row of chunk) {
            const docId = String(row.id || makeId('rst')).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
            batch.set(doc(db, col, docId), { ...row, id: docId, classId }, { merge: true });
          }
          await batch.commit();
          recordWrite(chunk.length, true);
          restoredDocs += chunk.length;
        } catch (err) {
          if (isQuotaOrTransientError(err)) {
            for (const row of chunk) {
              const docId = String(row.id || makeId('rst')).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
              enqueueSyncOp({
                opType: 'SET_CLASS_DOC',
                collectionName: col,
                docId,
                classId,
                payload: { ...row, id: docId, classId },
                error: err,
              });
              queuedDueToQuota++;
            }
          } else {
            throw err;
          }
        }
      }
      invalidateCache(`col_${col}_${classId}`);
    }
  };

  if (inspection.payload) {
    const { collectionsByClass, classConfigs } = inspection.payload;
    for (const classId of Object.keys(collectionsByClass || {})) {
      await restoreClassCols(classId, collectionsByClass[classId]);

      const cfg = classConfigs?.[classId];
      if (cfg?.stageManager) {
        try {
          const batch = writeBatch(db);
          batch.set(doc(db, 'classes', classId, 'config', 'stageManager'), cfg.stageManager, { merge: true });
          if (cfg.assessorWeights) {
            batch.set(doc(db, 'classes', classId, 'config', 'assessorWeights'), cfg.assessorWeights, { merge: true });
          }
          if (cfg.teacherContact) {
            batch.set(doc(db, 'classes', classId, 'config', 'teacherContact'), cfg.teacherContact, { merge: true });
          }
          await batch.commit();
          recordWrite(3, true);
        } catch {
          // non-blocking config restore
        }
      }
    }
  } else if (inspection.legacyCollections) {
    await restoreClassCols(fallbackClassId, inspection.legacyCollections);
  }

  return { restoredDocs, queuedDueToQuota };
}

// --- Rolling Local Safety Snapshots (0 Firestore reads!) ---
export function listLocalSafetySnapshots(): LocalSafetySnapshot[] {
  try {
    const raw = localStorage.getItem(LOCAL_SNAPSHOTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LocalSafetySnapshot[]) : [];
  } catch {
    return [];
  }
}

export function deleteLocalSafetySnapshot(snapshotId: string): LocalSafetySnapshot[] {
  const next = listLocalSafetySnapshots().filter((s) => s.id !== snapshotId);
  try {
    localStorage.setItem(LOCAL_SNAPSHOTS_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export async function captureLocalSafetySnapshot(params: {
  user: UserProfile;
  activeClass: SchoolClass;
  classUsers: UserProfile[];
  stageConfig?: StageManagerConfig;
  force?: boolean;
}): Promise<LocalSafetySnapshot | null> {
  const { user, activeClass, classUsers, stageConfig, force = false } = params;
  const nowMs = Date.now();

  if (!force) {
    try {
      const lastTs = Number(localStorage.getItem(LAST_SNAPSHOT_TS_KEY) || '0');
      if (lastTs && nowMs - lastTs < 15 * 60 * 1000) {
        return null;
      }
    } catch {
      // ignore
    }
  }

  const { body, totalDocs } = readCachedClassBody([activeClass], classUsers, stageConfig);
  const checksumSha256 = await sha256Hex(JSON.stringify(body));
  const nowIso = new Date(nowMs).toISOString();

  const packageData: VerifiedBackupPackage = {
    manifest: {
      appName: OFFICIAL_APP_NAME,
      schemaVersion: '3.0',
      scope: 'SINGLE_CLASS',
      sourceMode: 'CACHE_AND_QUEUE_FALLBACK',
      exportedAt: nowIso,
      exportedBy: user.name,
      exportedByRole: user.role,
      classIds: [activeClass.id],
      classNames: [activeClass.name],
      totalDocuments: totalDocs,
      pendingQueueCount: body.pendingSyncQueue.length,
      encrypted: false,
      checksumSha256,
    },
    data: body,
  };

  const snapshot: LocalSafetySnapshot = {
    id: `snap_${nowMs.toString(36)}`,
    createdAt: nowIso,
    classId: activeClass.id,
    className: activeClass.name,
    classCode: activeClass.code,
    totalDocuments: totalDocs,
    pendingCount: body.pendingSyncQueue.length,
    checksumSha256,
    packageData,
  };

  const existing = listLocalSafetySnapshots();
  const next = [snapshot, ...existing].slice(0, 4);

  for (let limit = next.length; limit >= 1; limit--) {
    try {
      const sliced = next.slice(0, limit);
      const serialized = JSON.stringify(sliced);
      if (serialized.length < 1800000) {
        localStorage.setItem(LOCAL_SNAPSHOTS_KEY, serialized);
        localStorage.setItem(LAST_SNAPSHOT_TS_KEY, String(nowMs));
        return snapshot;
      }
    } catch {
      // shrink snapshot count if WebStorage space is constrained
    }
  }

  return snapshot;
}
