import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  Unsubscribe,
} from 'firebase/firestore';
import { User, updateProfile } from 'firebase/auth';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import {
  BOOTSTRAP_SUPER_ADMINS,
  BOOTSTRAP_TEACHERS,
  DEFAULT_ASSESSOR_WEIGHTS,
  DEFAULT_DRIVE_FOLDERS,
  SEED_CLASSES,
  createDefaultStageConfig,
  extractGrade9Section,
  getDivisionForRole,
  isClassAssignedToSections,
  isLegacyAdminDisplayName,
} from '../constants';
import {
  AssessmentHistoryItem,
  AssessmentItem,
  AssessorWeightsConfig,
  AttendanceRecord,
  AttendanceSession,
  AuditLogItem,
  BookingItem,
  ComplaintItem,
  CrossClassMessageItem,
  DeadlineItem,
  DriveFolderItem,
  EquipmentItem,
  NotificationItem,
  ProductionStage,
  ScheduleItem,
  SchoolClass,
  ScriptItem,
  StageManagerConfig,
  TeacherContactConfig,
  UserProfile,
  UserRole,
} from '../types';
import {
  getCachedData,
  getStaleCachedData,
  invalidateCache,
  isQuotaSaverMode,
  patchCachedCollection,
  recordCacheHit,
  recordDelete,
  recordRead,
  recordWrite,
  removeCachedCollectionItem,
  setCachedData,
  upsertCachedCollectionItem,
} from './quotaManager';
import {
  applyPendingClassOverlay,
  applyPendingOpsToCollection,
  applyPendingProfileOverlay,
  applyPendingTeacherContactOverlay,
  enqueueSyncOp,
  isQuotaOrTransientError,
  notifyDataSyncListeners,
} from './syncQueueService';
import { isSessionRelevantToStudent } from './autoScoreService';

// Deduplicates identical concurrent Firestore reads (e.g. Dashboard + Reminder requesting deadlines together)
const inflightReads = new Map<string, Promise<unknown>>();

function withInflightDedupe<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = inflightReads.get(key);
  if (existing) return existing as Promise<T>;
  const promise = fn().finally(() => {
    inflightReads.delete(key);
  });
  inflightReads.set(key, promise);
  return promise;
}

export function makeId(prefix = 'id'): string {
  const rand = Math.random().toString(36).slice(2, 9);
  return `${prefix}_${Date.now().toString(36)}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 120);
}

export function enrichUser(
  raw: Partial<UserProfile> & { displayName?: string; photoURL?: string; className?: string }
): UserProfile {
  const rawRole = String(raw.role || 'Pemeran');
  const roleStr =
    rawRole === 'Guru Pembina'
      ? 'Guru Pengampu'
      : rawRole === 'Pemain'
      ? 'Pemeran'
      : rawRole;
  const div = getDivisionForRole(roleStr);
  const resolvedClassId = raw.classId || 'cls-9a';
  const rawName = (raw.name || '').trim();
  const rawDisplay = (raw.displayName || '').trim();
  const emailLower = (raw.email || '').trim().toLowerCase();
  const bootstrapTeacher = emailLower ? BOOTSTRAP_TEACHERS[emailLower] : undefined;
  const isTeacherRole = roleStr === 'Guru Pengampu' || Boolean(bootstrapTeacher);

  let resolvedName = rawName || rawDisplay || 'Pengguna SP-PPT';
  if (isTeacherRole) {
    if (rawName && !isLegacyAdminDisplayName(rawName)) {
      resolvedName = rawName;
    } else if (rawDisplay && !isLegacyAdminDisplayName(rawDisplay)) {
      resolvedName = rawDisplay;
    } else if (bootstrapTeacher) {
      resolvedName = bootstrapTeacher.name;
    } else if (isLegacyAdminDisplayName(resolvedName)) {
      resolvedName = 'Guru Pengampu Seni Teater';
    }
  }

  return {
    uid: raw.uid || '',
    name: resolvedName,
    displayName: rawDisplay && !(isTeacherRole && isLegacyAdminDisplayName(rawDisplay)) ? rawDisplay : resolvedName,
    email: raw.email || '',
    role: roleStr as UserRole,
    divisionId: raw.divisionId || div.divisionId,
    divisionName: raw.divisionName || div.divisionName,
    classId: resolvedClassId,
    classIds: raw.classIds && raw.classIds.length > 0 ? raw.classIds : [resolvedClassId],
    className: raw.className,
    photoUrl: raw.photoUrl || raw.photoURL || '',
    photoURL: raw.photoURL || raw.photoUrl || '',
    phone: raw.phone || '',
    nis: raw.nis || '',
    isActive: raw.isActive ?? true,
    createdAt: raw.createdAt || new Date().toISOString(),
    updatedAt: raw.updatedAt || new Date().toISOString(),
  };
}

// --- Hybrid Class Sync Pulse (1 read/write per remote mutation, debounced 3s) ---
const pendingPulseTimers = new Map<string, number>();
const SKIP_REMOTE_PULSE_COLS = new Set([
  'templateDrafts',
  'rabDocuments',
  'promptBooks',
  'musicReferences',
  'driveSubmissions',
  'crossClassBroadcasts',
]);

export function emitClassSyncPulse(classId: string, collectionName: string): void {
  if (!classId || typeof window === 'undefined') return;
  notifyDataSyncListeners(collectionName, classId);

  if (SKIP_REMOTE_PULSE_COLS.has(collectionName) || isQuotaSaverMode()) return;

  const uid = auth.currentUser?.uid || '';
  if (!uid) return;

  const timerKey = `${classId}:${collectionName}`;
  const existingTimer = pendingPulseTimers.get(timerKey);
  if (existingTimer) {
    window.clearTimeout(existingTimer);
  }

  const timer = window.setTimeout(async () => {
    pendingPulseTimers.delete(timerKey);
    const now = new Date().toISOString();
    const revision = Date.now();
    try {
      await setDoc(doc(db, 'classes', classId, 'config', 'syncPulse'), {
        id: 'syncPulse',
        classId,
        collectionChanged: collectionName.slice(0, 64),
        revision,
        updatedAt: now,
        updatedBy: uid,
      });
      recordWrite(1);
    } catch (err) {
      if (isQuotaOrTransientError(err)) return;
      // Fallback only if rules deny classes/*/config write
      try {
        await setDoc(doc(db, 'reminderLog', `sync_${classId}`), {
          id: `sync_${classId}`,
          classId,
          type: 'SYNC_PULSE',
          collectionChanged: collectionName.slice(0, 64),
          revision,
          createdAt: now,
          updatedAt: now,
          updatedBy: uid,
        });
        recordWrite(1);
      } catch {
        // Non-blocking pulse
      }
    }
  }, 3000);

  pendingPulseTimers.set(timerKey, timer);
}

export function subscribeClassSyncPulse(
  classId: string,
  currentUserId: string
): Unsubscribe {
  if (!classId) return () => {};
  let lastRevision = 0;

  const handlePulse = (data: {
    collectionChanged?: string;
    revision?: number;
    updatedBy?: string;
  }) => {
    const rev = Number(data.revision || 0);
    if (!rev || rev <= lastRevision) return;
    const isInitialLoad = lastRevision === 0;
    lastRevision = rev;
    if (isInitialLoad) return;
    if (data.updatedBy && data.updatedBy === currentUserId) return;

    const col = data.collectionChanged || '*';
    if (col === 'users') {
      invalidateCache(`class_users_${classId}`);
    } else if (col === 'classes') {
      invalidateCache('classes_all');
      invalidateCache(`class_single_${classId}`);
    } else if (col === 'teacherContact') {
      invalidateCache(`teacher_contact_${classId}`);
    } else if (col !== '*') {
      invalidateCache(`col_${col}_${classId}`);
    }
    notifyDataSyncListeners(col, classId, false);
  };

  let unsubFallback: Unsubscribe | null = null;
  let disposed = false;

  const attachFallback = () => {
    if (disposed || unsubFallback) return;
    unsubFallback = onSnapshot(
      doc(db, 'reminderLog', `sync_${classId}`),
      (snap) => {
        if (snap.exists()) {
          if (!snap.metadata.fromCache) recordRead(1);
          const d = snap.data() as {
            type?: string;
            collectionChanged?: string;
            revision?: number;
            updatedBy?: string;
          };
          if (d.type === 'SYNC_PULSE') {
            handlePulse(d);
          }
        }
      },
      () => {
        // Non-fatal
      }
    );
  };

  const unsubConfig = onSnapshot(
    doc(db, 'classes', classId, 'config', 'syncPulse'),
    (snap) => {
      if (snap.exists()) {
        if (!snap.metadata.fromCache) recordRead(1);
        handlePulse(snap.data() as { collectionChanged?: string; revision?: number; updatedBy?: string });
      }
    },
    () => {
      attachFallback();
    }
  );

  return () => {
    disposed = true;
    unsubConfig();
    if (unsubFallback) unsubFallback();
  };
}

// --- Classes ---
function normalizeClassDoc(id: string, raw: Partial<SchoolClass> & { kerabatKerja?: string; kerabatLogo?: string; teacherName?: string }): SchoolClass {
  const now = new Date().toISOString();
  const troupeName = raw.troupeName || raw.kerabatKerja || raw.name || id;
  const troupeLogo = raw.troupeLogo || raw.kerabatLogo || '';
  return {
    id,
    name: raw.name || id,
    code: raw.code || id.toUpperCase(),
    troupeName,
    troupeLogo,
    kerabatKerja: raw.kerabatKerja || troupeName,
    kerabatLogo: raw.kerabatLogo || troupeLogo,
    teacherId: raw.teacherId || '',
    teacherName: raw.teacherName || '',
    academicYear: raw.academicYear || '2025/2026',
    isActive: raw.isActive !== false,
    createdAt: raw.createdAt || now,
    updatedAt: raw.updatedAt || now,
  };
}

export async function fetchClasses(forceRefresh = false): Promise<SchoolClass[]> {
  const cacheKey = 'classes_all';
  if (!forceRefresh) {
    const cached = getCachedData<SchoolClass[]>(cacheKey);
    if (cached) {
      recordCacheHit(cached.length || 1);
      return applyPendingClassOverlay(cached);
    }
  }
  return withInflightDedupe(cacheKey, async () => {
    try {
      let docs;
      if (auth.currentUser) {
        try {
          const snapAll = await getDocs(query(collection(db, 'classes'), limit(60)));
          docs = snapAll.docs;
        } catch {
          const snapActive = await getDocs(
            query(collection(db, 'classes'), where('isActive', '==', true), limit(60))
          );
          docs = snapActive.docs;
        }
      } else {
        const snapActive = await getDocs(
          query(collection(db, 'classes'), where('isActive', '==', true), limit(60))
        );
        docs = snapActive.docs;
      }

      recordRead(Math.max(1, docs.length));
      const list: SchoolClass[] = docs
        .map((d) => normalizeClassDoc(d.id, d.data() as Partial<SchoolClass>))
        .filter((c) => c.isActive !== false);

      list.sort((a, b) => a.name.localeCompare(b.name));
      setCachedData(cacheKey, list, isQuotaSaverMode() ? 25 * 60 * 1000 : 15 * 60 * 1000);
      return applyPendingClassOverlay(list);
    } catch (error) {
      if (isQuotaOrTransientError(error)) {
        const stale = getStaleCachedData<SchoolClass[]>(cacheKey);
        if (stale) return applyPendingClassOverlay(stale);
        return applyPendingClassOverlay([]);
      }
      handleFirestoreError(error, OperationType.LIST, 'classes');
    }
  });
}

export async function fetchSingleClass(classId: string): Promise<SchoolClass | null> {
  if (!classId) return null;
  const cacheKey = `class_single_${classId}`;
  const cached = getCachedData<SchoolClass>(cacheKey);
  if (cached) {
    recordCacheHit(1);
    return applyPendingClassOverlay([cached])[0] || cached;
  }
  try {
    const snap = await getDoc(doc(db, 'classes', classId));
    recordRead(1);
    if (!snap.exists()) return null;
    const cls = normalizeClassDoc(snap.id, snap.data() as Partial<SchoolClass>);
    setCachedData(cacheKey, cls, 15 * 60 * 1000);
    return applyPendingClassOverlay([cls])[0] || cls;
  } catch (error) {
    if (isQuotaOrTransientError(error)) {
      const stale = getStaleCachedData<SchoolClass>(cacheKey);
      if (stale) return applyPendingClassOverlay([stale])[0] || stale;
    }
    handleFirestoreError(error, OperationType.GET, `classes/${classId}`);
  }
}

export async function verifyClassCode(code: string): Promise<SchoolClass | null> {
  const normalized = code.trim().toUpperCase();
  if (!normalized) return null;
  try {
    const q = query(
      collection(db, 'classes'),
      where('code', '==', normalized),
      limit(3)
    );
    const snap = await getDocs(q);
    recordRead(Math.max(1, snap.size));
    if (!snap.empty) {
      const activeDoc = snap.docs.find((d) => (d.data() as Partial<SchoolClass>).isActive !== false) || snap.docs[0];
      const cls = normalizeClassDoc(activeDoc.id, activeDoc.data() as Partial<SchoolClass>);
      if (cls.isActive !== false) return cls;
    }
    // Check default seed class codes if DB has not been seeded yet
    const seedMatch = SEED_CLASSES.find((c) => c.code === normalized);
    if (seedMatch) {
      const now = new Date().toISOString();
      return { ...seedMatch, createdAt: now, updatedAt: now };
    }
    return null;
  } catch {
    const seedMatch = SEED_CLASSES.find((c) => c.code === normalized);
    if (seedMatch) {
      const now = new Date().toISOString();
      return { ...seedMatch, createdAt: now, updatedAt: now };
    }
    return null;
  }
}

export async function saveSchoolClass(cls: SchoolClass): Promise<void> {
  const troupe = (cls.troupeName || cls.kerabatKerja || '').slice(0, 120);
  const logo = (cls.troupeLogo || cls.kerabatLogo || '').slice(0, 390000);
  const payload = {
    id: cls.id,
    name: cls.name.slice(0, 120),
    code: cls.code.toUpperCase().slice(0, 32),
    troupeName: troupe,
    kerabatKerja: troupe,
    troupeLogo: logo,
    kerabatLogo: logo,
    teacherId: cls.teacherId || '',
    academicYear: cls.academicYear || '2025/2026',
    isActive: cls.isActive,
    createdAt: cls.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  try {
    await setDoc(doc(db, 'classes', cls.id), payload, { merge: true });
    recordWrite(1);
    patchCachedCollection<SchoolClass>('classes_all', (prev) => {
      const normalized = normalizeClassDoc(cls.id, payload);
      const exists = prev.some((c) => c.id === cls.id);
      const next = exists ? prev.map((c) => (c.id === cls.id ? normalized : c)) : [...prev, normalized];
      return next.sort((a, b) => a.name.localeCompare(b.name));
    });
    setCachedData(`class_single_${cls.id}`, normalizeClassDoc(cls.id, payload), 15 * 60 * 1000);
    emitClassSyncPulse(cls.id, 'classes');
  } catch (error) {
    if (isQuotaOrTransientError(error)) {
      enqueueSyncOp({
        opType: 'SAVE_CLASS',
        collectionName: 'classes',
        docId: cls.id,
        classId: cls.id,
        payload,
        error,
      });
      return;
    }
    handleFirestoreError(error, OperationType.WRITE, `classes/${cls.id}`);
  }
}

// --- User Auth & Profile ---
export async function reconcileTeacherClasses(
  uid: string,
  email: string,
  currentClassId?: string,
  currentClassIds?: string[],
  forceRefresh = false
): Promise<{ classId: string; classIds: string[]; classes: SchoolClass[] }> {
  const bootstrapTeacher = BOOTSTRAP_TEACHERS[email.toLowerCase()];
  if (!bootstrapTeacher) {
    const fallbackIds =
      currentClassIds && currentClassIds.length > 0
        ? currentClassIds
        : currentClassId
        ? [currentClassId]
        : ['cls-9a'];
    return {
      classId: currentClassId || fallbackIds[0],
      classIds: fallbackIds,
      classes: [],
    };
  }

  const reconcileCacheKey = `teacher_reconciled_${uid}`;
  if (!forceRefresh) {
    const cachedRes = getCachedData<{ classId: string; classIds: string[]; classes: SchoolClass[] }>(
      reconcileCacheKey
    );
    if (cachedRes) {
      recordCacheHit(1);
      return cachedRes;
    }
  }

  let existingClasses: SchoolClass[] = [];
  try {
    existingClasses = await fetchClasses(forceRefresh);
  } catch {
    existingClasses = [];
  }

  const matchedExisting = existingClasses.filter(
    (c) =>
      c.teacherId === uid ||
      isClassAssignedToSections(c, bootstrapTeacher.sections)
  );

  // Track which sections (a..f) already exist in Firestore so we NEVER duplicate existing classes
  const coveredSections = new Set<string>();
  matchedExisting.forEach((c) => {
    const sec = extractGrade9Section(c);
    if (sec) coveredSections.add(sec);
  });

  const missingSeeds = SEED_CLASSES.filter((seed) => {
    const sec = extractGrade9Section(seed);
    return sec && bootstrapTeacher.sections.includes(sec) && !coveredSections.has(sec);
  });

  const now = new Date().toISOString();
  const seededNow: SchoolClass[] = [];

  if (missingSeeds.length > 0) {
    try {
      const seedBatch = writeBatch(db);
      const pendingSeeds: SchoolClass[] = [];
      missingSeeds.forEach((seed) => {
        const docPayload: SchoolClass = {
          ...seed,
          teacherId: uid,
          createdAt: now,
          updatedAt: now,
        };
        seedBatch.set(doc(db, 'classes', seed.id), docPayload);
        pendingSeeds.push(docPayload);
      });
      await seedBatch.commit();
      seededNow.push(...pendingSeeds);
      recordWrite(pendingSeeds.length, pendingSeeds.length > 1);
      invalidateCache('classes_all');
    } catch {
      // Non-fatal if rules/quota temporarily block class doc write
    }
  }

  const classesToLink = matchedExisting.filter((c) => !c.teacherId);
  if (classesToLink.length > 0) {
    let linkedCount = 0;
    for (const cls of classesToLink) {
      const troupe = (cls.troupeName || cls.kerabatKerja || cls.name || cls.id).slice(0, 120);
      const cleanPayload = {
        id: cls.id,
        name: (cls.name || cls.id).slice(0, 120),
        code: (cls.code || cls.id).toUpperCase().slice(0, 32),
        troupeName: troupe,
        kerabatKerja: troupe,
        ...(cls.troupeLogo ? { troupeLogo: cls.troupeLogo.slice(0, 390000) } : {}),
        ...(cls.kerabatLogo ? { kerabatLogo: cls.kerabatLogo.slice(0, 390000) } : {}),
        academicYear: cls.academicYear || '2025/2026',
        isActive: cls.isActive !== false,
        createdAt: cls.createdAt || now,
        teacherId: uid,
        updatedAt: now,
      };
      try {
        await updateDoc(doc(db, 'classes', cls.id), {
          teacherId: uid,
          updatedAt: now,
        });
        linkedCount++;
      } catch {
        try {
          await setDoc(doc(db, 'classes', cls.id), cleanPayload);
          linkedCount++;
        } catch {
          // Non-fatal if rules/quota temporarily block class doc write
        }
      }
    }
    if (linkedCount > 0) {
      recordWrite(linkedCount, linkedCount > 1);
      invalidateCache('classes_all');
    }
  }

  const combinedMatched = [
    ...matchedExisting.map((c) => (!c.teacherId ? { ...c, teacherId: uid } : c)),
    ...seededNow,
  ];
  combinedMatched.sort((a, b) => {
    const secA = extractGrade9Section(a) || 'z';
    const secB = extractGrade9Section(b) || 'z';
    if (secA !== secB) return secA.localeCompare(secB);
    const seedA = a.id.startsWith('cls-') ? 1 : 0;
    const seedB = b.id.startsWith('cls-') ? 1 : 0;
    if (seedA !== seedB) return seedA - seedB;
    return a.name.localeCompare(b.name);
  });

  // Preserve any explicitly assigned existing class IDs too
  const existingIdSet = new Set(existingClasses.map((c) => c.id));
  const resolvedIdSet = new Set<string>(combinedMatched.map((c) => c.id));
  (currentClassIds || []).forEach((id) => {
    if (existingIdSet.has(id)) resolvedIdSet.add(id);
  });

  const resolvedClassIds =
    resolvedIdSet.size > 0
      ? Array.from(resolvedIdSet)
      : bootstrapTeacher.classIds;

  let resolvedClassId =
    currentClassId && resolvedClassIds.includes(currentClassId)
      ? currentClassId
      : resolvedClassIds[0] || bootstrapTeacher.defaultClassId;

  // Prefer an existing custom/legacy class over a cls-* seed if both exist for the same section
  if (resolvedClassId.startsWith('cls-')) {
    const activeObj = combinedMatched.find((c) => c.id === resolvedClassId);
    const activeSec = activeObj ? extractGrade9Section(activeObj) : extractGrade9Section({ id: resolvedClassId });
    const nonSeedMatch = combinedMatched.find(
      (c) => !c.id.startsWith('cls-') && (!activeSec || extractGrade9Section(c) === activeSec)
    );
    if (nonSeedMatch) {
      resolvedClassId = nonSeedMatch.id;
    }
  }

  const result = {
    classId: resolvedClassId,
    classIds: resolvedClassIds,
    classes: combinedMatched,
  };
  setCachedData(reconcileCacheKey, result, 15 * 60 * 1000);
  return result;
}

export async function syncTeacherClassLinks(uid: string, classIds: string[]): Promise<void> {
  if (!uid || classIds.length === 0) return;
  try {
    const uniqueIds = Array.from(new Set(classIds)).slice(0, 24);
    await updateDoc(doc(db, 'users', uid), {
      classIds: uniqueIds,
      classId: uniqueIds[0],
      updatedAt: new Date().toISOString(),
    });
    recordWrite(1);
  } catch {
    // Non-fatal
  }
}

export async function loadUserProfile(
  firebaseUser: User,
  forceRefresh = false
): Promise<UserProfile | null> {
  const uid = firebaseUser.uid;
  const profileCacheKey = `user_profile_${uid}`;
  if (!forceRefresh) {
    const cachedProfile = getCachedData<UserProfile>(profileCacheKey);
    if (cachedProfile) {
      recordCacheHit(1);
      return cachedProfile;
    }
  }

  return withInflightDedupe(profileCacheKey, async () => {
    try {
      const userRef = doc(db, 'users', uid);
      const userSnap = await getDoc(userRef);
      recordRead(1);

      const emailLower = (firebaseUser.email || '').toLowerCase();
      const isBootstrapAdmin = Boolean(
        firebaseUser.emailVerified && BOOTSTRAP_SUPER_ADMINS.includes(emailLower)
      );
      const bootstrapTeacher = BOOTSTRAP_TEACHERS[emailLower];

      if (userSnap.exists()) {
        const data = userSnap.data() as Partial<UserProfile>;
        let privData: Partial<UserProfile> = {};
        try {
          const privSnap = await getDoc(doc(db, 'userPrivate', uid));
          recordRead(1);
          if (privSnap.exists()) {
            privData = privSnap.data() as Partial<UserProfile>;
          }
        } catch {
          // Ignore if userPrivate not present yet
        }
        const merged = enrichUser({
          uid,
          ...data,
          email: privData.email || data.email || firebaseUser.email || '',
          phone: privData.phone || data.phone || '',
          nis: privData.nis || data.nis || '',
        });

        if (isBootstrapAdmin && merged.role !== 'Super Admin') {
          const now = new Date().toISOString();
          await setDoc(
            doc(db, 'admins', uid),
            { uid, email: firebaseUser.email || '', role: 'Super Admin', createdAt: now },
            { merge: true }
          );
          await updateDoc(userRef, { role: 'Super Admin', updatedAt: now });
          recordWrite(2);
          merged.role = 'Super Admin';
        } else if (bootstrapTeacher) {
          const reconciled = await reconcileTeacherClasses(
            uid,
            emailLower,
            merged.classId,
            merged.classIds,
            false
          );
        const expectedClassIds = reconciled.classIds;
        const currentClassIds = Array.isArray(merged.classIds) ? merged.classIds : [];
        const sameClassIds =
          currentClassIds.length === expectedClassIds.length &&
          expectedClassIds.every((id) => currentClassIds.includes(id));

        const rawDocName = typeof data.name === 'string' ? data.name.trim() : '';
        const rawDocDisplay = typeof data.displayName === 'string' ? data.displayName.trim() : '';
        const fbCleanName =
          firebaseUser.displayName && !isLegacyAdminDisplayName(firebaseUser.displayName)
            ? firebaseUser.displayName.trim().slice(0, 120)
            : '';

        const resolvedTeacherName =
          (rawDocName && !isLegacyAdminDisplayName(rawDocName) ? rawDocName : '') ||
          (rawDocDisplay && !isLegacyAdminDisplayName(rawDocDisplay) ? rawDocDisplay : '') ||
          fbCleanName ||
          bootstrapTeacher.name;

        const hasLegacyAdminName =
          isLegacyAdminDisplayName(rawDocName) ||
          (rawDocDisplay.length > 0 && isLegacyAdminDisplayName(rawDocDisplay)) ||
          isLegacyAdminDisplayName(merged.name);

        if (
          merged.role !== 'Guru Pengampu' ||
          !sameClassIds ||
          merged.classId !== reconciled.classId ||
          hasLegacyAdminName
        ) {
          const now = new Date().toISOString();
          const div = getDivisionForRole('Guru Pengampu');
          const safeClassIds = expectedClassIds.slice(0, 24);
          try {
            await updateDoc(userRef, {
              name: resolvedTeacherName,
              displayName: resolvedTeacherName,
              role: 'Guru Pengampu',
              divisionId: div.divisionId,
              divisionName: div.divisionName,
              classId: reconciled.classId,
              classIds: safeClassIds,
              updatedAt: now,
            });
            recordWrite(1);
          } catch {
            // Legacy doc may contain extra fields blocked by Firestore rules hasOnly(); rewrite with clean schema
            try {
              await setDoc(userRef, {
                uid,
                name: resolvedTeacherName,
                displayName: resolvedTeacherName,
                email: merged.email || firebaseUser.email || emailLower,
                role: 'Guru Pengampu',
                divisionId: div.divisionId,
                divisionName: div.divisionName,
                classId: reconciled.classId,
                classIds: safeClassIds,
                photoUrl: merged.photoUrl || '',
                isActive: data.isActive !== false,
                createdAt: data.createdAt || now,
                updatedAt: now,
              });
              recordWrite(1);
            } catch {
              // Non-fatal fallback
            }
          }
          if (isLegacyAdminDisplayName(firebaseUser.displayName)) {
            updateProfile(firebaseUser, { displayName: resolvedTeacherName }).catch(() => {});
          }
          try {
            await deleteDoc(doc(db, 'admins', uid));
          } catch {
            // Non-fatal if admins doc didn't exist or rules forbid client delete
          }
          invalidateCache(`class_users_${reconciled.classId}`);
          invalidateCache(`member_detail_${uid}_guru`);
          invalidateCache(`member_detail_${uid}_self`);
          invalidateCache('admin_all_users');

          merged.name = resolvedTeacherName;
          merged.displayName = resolvedTeacherName;
          merged.role = 'Guru Pengampu';
          merged.divisionId = div.divisionId;
          merged.divisionName = div.divisionName;
          merged.classId = reconciled.classId;
          merged.classIds = expectedClassIds;
        }
      }
      setCachedData(profileCacheKey, merged, isQuotaSaverMode() ? 20 * 60 * 1000 : 10 * 60 * 1000);
      return merged;
    }

    // Auto-provision bootstrap Super Admin if logging in for first time
    if (isBootstrapAdmin) {
      const now = new Date().toISOString();
      const div = getDivisionForRole('Super Admin');
      const profile: UserProfile = {
        uid,
        name: firebaseUser.displayName || 'Super Admin SMPN 10',
        email: firebaseUser.email || '',
        role: 'Super Admin',
        divisionId: div.divisionId,
        divisionName: div.divisionName,
        classId: 'cls-9a',
        classIds: SEED_CLASSES.map((c) => c.id),
        photoUrl: firebaseUser.photoURL || '',
        phone: '',
        nis: '',
        isActive: true,
        createdAt: now,
        updatedAt: now,
      };
      const batch = writeBatch(db);
      batch.set(doc(db, 'admins', uid), { uid, email: profile.email, role: 'Super Admin', createdAt: now });
      batch.set(doc(db, 'users', uid), {
        uid: profile.uid,
        name: profile.name,
        role: profile.role,
        divisionId: profile.divisionId,
        divisionName: profile.divisionName,
        classId: profile.classId,
        classIds: profile.classIds,
        photoUrl: profile.photoUrl,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      batch.set(doc(db, 'userPrivate', uid), {
        uid,
        email: profile.email,
        phone: '',
        nis: '',
        classId: profile.classId,
        updatedAt: now,
      });
      await batch.commit();
      recordWrite(3, true);
      await seedInitialClassesIfNeeded(uid);
      setCachedData(profileCacheKey, profile, 10 * 60 * 1000);
      return profile;
    }

    // Auto-provision bootstrap Guru Pengampu (e.g. fikriya90@gmail.com integrated with existing 9A–9F)
    if (bootstrapTeacher) {
      const reconciled = await reconcileTeacherClasses(uid, emailLower);
      const now = new Date().toISOString();
      const div = getDivisionForRole('Guru Pengampu');
      const safeTeacherName =
        firebaseUser.displayName && !isLegacyAdminDisplayName(firebaseUser.displayName)
          ? firebaseUser.displayName.trim().slice(0, 120)
          : bootstrapTeacher.name;
      const profile: UserProfile = {
        uid,
        name: safeTeacherName,
        displayName: safeTeacherName,
        email: firebaseUser.email || emailLower,
        role: 'Guru Pengampu',
        divisionId: div.divisionId,
        divisionName: div.divisionName,
        classId: reconciled.classId,
        classIds: reconciled.classIds,
        photoUrl: firebaseUser.photoURL || '',
        phone: '',
        nis: '',
        isActive: true,
        createdAt: now,
        updatedAt: now,
      };
      const batch = writeBatch(db);
      batch.set(doc(db, 'users', uid), {
        uid: profile.uid,
        name: profile.name,
        displayName: profile.name,
        role: profile.role,
        divisionId: profile.divisionId,
        divisionName: profile.divisionName,
        classId: profile.classId,
        classIds: profile.classIds,
        photoUrl: profile.photoUrl,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      batch.set(doc(db, 'userPrivate', uid), {
        uid,
        email: profile.email,
        phone: '',
        nis: '',
        classId: profile.classId,
        updatedAt: now,
      });
      await batch.commit();
      recordWrite(2, true);
      setCachedData(profileCacheKey, profile, 10 * 60 * 1000);
      return profile;
    }

    return null;
  } catch (error) {
    if (isQuotaOrTransientError(error)) {
      const staleProfile = getStaleCachedData<UserProfile>(profileCacheKey);
      if (staleProfile) return staleProfile;
    }
    handleFirestoreError(error, OperationType.GET, `users/${uid}`);
  }
  });
}

export async function registerStudentProfile(params: {
  firebaseUser: User;
  name: string;
  phone: string;
  role: UserRole;
  classId: string;
  nis?: string;
  tempPassword?: string;
}): Promise<UserProfile> {
  const { firebaseUser, name, phone, role, classId, nis, tempPassword } = params;
  const uid = firebaseUser.uid;
  const now = new Date().toISOString();
  const div = getDivisionForRole(role);

  const profile: UserProfile = {
    uid,
    name: name.trim().slice(0, 120),
    email: firebaseUser.email || '',
    role,
    divisionId: div.divisionId,
    divisionName: div.divisionName,
    classId,
    classIds: [classId],
    photoUrl: firebaseUser.photoURL || '',
    phone: phone.trim().slice(0, 32),
    nis: (nis || '').trim().slice(0, 40),
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };

  try {
    // Ensure class exists in Firestore if created from seed fallback
    const clsSnap = await getDoc(doc(db, 'classes', classId));
    recordRead(1);
    const batch = writeBatch(db);

    if (!clsSnap.exists()) {
      const seedCls = SEED_CLASSES.find((c) => c.id === classId);
      if (seedCls) {
        batch.set(doc(db, 'classes', classId), { ...seedCls, createdAt: now, updatedAt: now });
      }
    }

    batch.set(doc(db, 'users', uid), {
      uid,
      name: profile.name,
      role: profile.role,
      divisionId: profile.divisionId,
      divisionName: profile.divisionName,
      classId: profile.classId,
      classIds: profile.classIds,
      photoUrl: profile.photoUrl,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });

    batch.set(doc(db, 'userPrivate', uid), {
      uid,
      email: profile.email,
      phone: profile.phone,
      nis: profile.nis,
      classId: profile.classId,
      updatedAt: now,
    });

    if (tempPassword) {
      batch.set(doc(db, 'userCredentials', uid), {
        uid,
        email: profile.email,
        tempPassword: tempPassword.slice(0, 100),
        classId: profile.classId,
        createdBy: uid,
        updatedAt: now,
      });
    }

    await batch.commit();
    recordWrite(tempPassword ? 3 : 2, true);
    invalidateCache(`class_users_${classId}`);
    return profile;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
  }
}

export async function updateOwnUserProfile(
  uid: string,
  classId: string,
  updates: { name?: string; phone?: string; nis?: string; photoUrl?: string }
): Promise<void> {
  const now = new Date().toISOString();
  const hasPub = updates.name !== undefined || updates.photoUrl !== undefined;
  const hasPriv = updates.phone !== undefined || updates.nis !== undefined;

  if (!hasPub && !hasPriv) return;

  try {
    const batch = writeBatch(db);
    let writeOps = 0;

    if (hasPub) {
      const pubPatch: Record<string, unknown> = { updatedAt: now };
      if (updates.name !== undefined) {
        const cleanName = updates.name.trim().slice(0, 120);
        pubPatch.name = cleanName;
        pubPatch.displayName = cleanName;
      }
      if (updates.photoUrl !== undefined) pubPatch.photoUrl = updates.photoUrl.slice(0, 390000);
      batch.update(doc(db, 'users', uid), pubPatch);
      writeOps += 1;
    }

    if (hasPriv) {
      const privPatch: Record<string, unknown> = {
        uid,
        classId,
        email: (auth.currentUser?.email || '').slice(0, 200),
        updatedAt: now,
      };
      if (updates.phone !== undefined) privPatch.phone = updates.phone.trim().slice(0, 32);
      if (updates.nis !== undefined) privPatch.nis = updates.nis.trim().slice(0, 40);
      batch.set(doc(db, 'userPrivate', uid), privPatch, { merge: true });
      writeOps += 1;
    }

    await batch.commit();
    recordWrite(writeOps, writeOps > 1);
    patchCachedCollection<UserProfile>(`class_users_${classId}`, (prev) =>
      prev.map((u) =>
        u.uid === uid
          ? {
              ...u,
              ...(updates.name !== undefined ? { name: updates.name.trim().slice(0, 120) } : {}),
              ...(updates.photoUrl !== undefined ? { photoUrl: updates.photoUrl.slice(0, 390000) } : {}),
              ...(updates.phone !== undefined ? { phone: updates.phone.trim().slice(0, 32) } : {}),
              ...(updates.nis !== undefined ? { nis: updates.nis.trim().slice(0, 40) } : {}),
              updatedAt: now,
            }
          : u
      )
    );
    const cachedSelf = getStaleCachedData<UserProfile>(`user_profile_${uid}`);
    if (cachedSelf) {
      setCachedData(
        `user_profile_${uid}`,
        {
          ...cachedSelf,
          ...(updates.name !== undefined ? { name: updates.name.trim().slice(0, 120) } : {}),
          ...(updates.photoUrl !== undefined ? { photoUrl: updates.photoUrl.slice(0, 390000) } : {}),
          ...(updates.phone !== undefined ? { phone: updates.phone.trim().slice(0, 32) } : {}),
          ...(updates.nis !== undefined ? { nis: updates.nis.trim().slice(0, 40) } : {}),
          updatedAt: now,
        },
        10 * 60 * 1000
      );
    }
    invalidateCache(`member_detail_${uid}_guru`);
    invalidateCache(`member_detail_${uid}_self`);
    invalidateCache('admin_all_users');
    emitClassSyncPulse(classId, 'users');
  } catch (error) {
    if (isQuotaOrTransientError(error)) {
      enqueueSyncOp({
        opType: 'UPDATE_OWN_PROFILE',
        collectionName: 'users',
        docId: uid,
        classId,
        payload: {
          email: (auth.currentUser?.email || '').slice(0, 200),
          ...(updates.name !== undefined ? { name: updates.name.trim().slice(0, 120) } : {}),
          ...(updates.photoUrl !== undefined ? { photoUrl: updates.photoUrl.slice(0, 390000) } : {}),
          ...(updates.phone !== undefined ? { phone: updates.phone.trim().slice(0, 32) } : {}),
          ...(updates.nis !== undefined ? { nis: updates.nis.trim().slice(0, 40) } : {}),
        },
        error,
      });
      return;
    }
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export interface MemberPrivateDetail {
  email: string;
  phone: string;
  nis: string;
  tempPassword: string;
  restricted: boolean;
}

export async function fetchMemberPrivateDetail(
  uid: string,
  isTeacherOrAdminViewer: boolean,
  isSelf: boolean,
  forceRefresh = false
): Promise<MemberPrivateDetail> {
  if (!isTeacherOrAdminViewer && !isSelf) {
    return { email: '', phone: '', nis: '', tempPassword: '', restricted: true };
  }

  const cacheKey = `member_detail_${uid}_${isTeacherOrAdminViewer ? 'guru' : 'self'}`;
  if (!forceRefresh) {
    const cached = getCachedData<MemberPrivateDetail>(cacheKey);
    if (cached) {
      recordCacheHit(1);
      return cached;
    }
  }

  let email = '';
  let phone = '';
  let nis = '';
  let tempPassword = '';

  try {
    const privSnap = await getDoc(doc(db, 'userPrivate', uid));
    recordRead(1);
    if (privSnap.exists()) {
      const d = privSnap.data() as Partial<UserProfile>;
      email = d.email || '';
      phone = d.phone || '';
      nis = d.nis || '';
    }
  } catch (err) {
    console.warn('userPrivate read skipped:', err);
  }

  if (isTeacherOrAdminViewer) {
    try {
      const credSnap = await getDoc(doc(db, 'userCredentials', uid));
      recordRead(1);
      if (credSnap.exists()) {
        const c = credSnap.data() as { email?: string; tempPassword?: string; password?: string };
        if (!email && c.email) email = c.email;
        tempPassword = c.tempPassword || c.password || '';
      }
    } catch {
      // Optional credential record may not exist
    }
  }

  // Fallback to legacy PII fields stored directly on users/{uid} if userPrivate does not exist yet
  if (!email || !phone || !nis) {
    try {
      const uSnap = await getDoc(doc(db, 'users', uid));
      recordRead(1);
      if (uSnap.exists()) {
        const u = uSnap.data() as Partial<UserProfile>;
        if (!email && u.email) email = u.email;
        if (!phone && u.phone) phone = u.phone;
        if (!nis && u.nis) nis = u.nis;
      }
    } catch {
      // Non-fatal fallback
    }
  }

  const detail: MemberPrivateDetail = { email, phone, nis, tempPassword, restricted: false };
  setCachedData(cacheKey, detail, 10 * 60 * 1000);
  return detail;
}

export async function adminUpdateMemberProfile(
  targetUser: UserProfile,
  updates: {
    name?: string;
    role?: UserRole;
    photoUrl?: string;
    phone?: string;
    nis?: string;
    email?: string;
  }
): Promise<UserProfile> {
  const now = new Date().toISOString();
  const nextRole = updates.role ?? targetUser.role;
  const div = getDivisionForRole(nextRole);
  const nextName = updates.name !== undefined ? updates.name.trim().slice(0, 120) : targetUser.name;
  const nextPhoto = updates.photoUrl !== undefined ? updates.photoUrl.slice(0, 390000) : targetUser.photoUrl;

  try {
    const batch = writeBatch(db);
    const pubPatch: Record<string, unknown> = {
      name: nextName,
      displayName: nextName,
      role: nextRole,
      divisionId: div.divisionId,
      divisionName: div.divisionName,
      updatedAt: now,
    };
    if (updates.photoUrl !== undefined) {
      pubPatch.photoUrl = nextPhoto;
    }
    batch.update(doc(db, 'users', targetUser.uid), pubPatch);

    let writeOps = 1;
    if (updates.phone !== undefined || updates.nis !== undefined) {
      batch.set(
        doc(db, 'userPrivate', targetUser.uid),
        {
          uid: targetUser.uid,
          email: (updates.email ?? targetUser.email ?? '').slice(0, 200),
          classId: targetUser.classId,
          phone: (updates.phone ?? targetUser.phone ?? '').trim().slice(0, 32),
          nis: (updates.nis ?? targetUser.nis ?? '').trim().slice(0, 40),
          updatedAt: now,
        },
        { merge: true }
      );
      writeOps += 1;
    }

    if (nextRole === 'Admin' || nextRole === 'Super Admin') {
      batch.set(
        doc(db, 'admins', targetUser.uid),
        {
          uid: targetUser.uid,
          email: updates.email || targetUser.email || 'admin@smp10.sch.id',
          role: nextRole,
          createdAt: now,
        },
        { merge: true }
      );
      writeOps += 1;
    }

    await batch.commit();
    recordWrite(writeOps, writeOps > 1);
    const updatedUser = enrichUser({
      ...targetUser,
      name: nextName,
      role: nextRole,
      divisionId: div.divisionId,
      divisionName: div.divisionName,
      photoUrl: nextPhoto,
      phone: updates.phone !== undefined ? updates.phone.trim() : targetUser.phone,
      nis: updates.nis !== undefined ? updates.nis.trim() : targetUser.nis,
      updatedAt: now,
    });
    patchCachedCollection<UserProfile>(`class_users_${targetUser.classId}`, (prev) =>
      prev.map((u) => (u.uid === targetUser.uid ? updatedUser : u))
    );
    if (getStaleCachedData(`user_profile_${targetUser.uid}`)) {
      setCachedData(`user_profile_${targetUser.uid}`, updatedUser, 10 * 60 * 1000);
    }
    invalidateCache(`member_detail_${targetUser.uid}_guru`);
    invalidateCache(`member_detail_${targetUser.uid}_self`);
    invalidateCache('admin_all_users');

    return updatedUser;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${targetUser.uid}`);
  }
}

export async function adminUpdateUserRoleAndClass(
  targetUser: UserProfile,
  newRole: UserRole,
  newClassId: string,
  newClassIds?: string[]
): Promise<void> {
  const now = new Date().toISOString();
  const div = getDivisionForRole(newRole);
  const resolvedIds = newClassIds && newClassIds.length > 0 ? newClassIds : [newClassId];
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', targetUser.uid), {
      role: newRole,
      divisionId: div.divisionId,
      divisionName: div.divisionName,
      classId: newClassId,
      classIds: resolvedIds,
      updatedAt: now,
    });
    if (newRole === 'Admin' || newRole === 'Super Admin') {
      batch.set(doc(db, 'admins', targetUser.uid), {
        uid: targetUser.uid,
        email: targetUser.email || 'admin@smp10.sch.id',
        role: newRole,
        createdAt: now,
      });
    }
    await batch.commit();
    recordWrite(2, true);
    const updatedUser: UserProfile = {
      ...targetUser,
      role: newRole,
      divisionId: div.divisionId,
      divisionName: div.divisionName,
      classId: newClassId,
      classIds: resolvedIds,
      updatedAt: now,
    };
    if (targetUser.classId === newClassId) {
      patchCachedCollection<UserProfile>(`class_users_${newClassId}`, (prev) =>
        prev.map((u) => (u.uid === targetUser.uid ? updatedUser : u))
      );
    } else {
      patchCachedCollection<UserProfile>(`class_users_${targetUser.classId}`, (prev) =>
        prev.filter((u) => u.uid !== targetUser.uid)
      );
      patchCachedCollection<UserProfile>(`class_users_${newClassId}`, (prev) =>
        [...prev.filter((u) => u.uid !== targetUser.uid), updatedUser].sort((a, b) =>
          a.name.localeCompare(b.name)
        )
      );
    }
    invalidateCache(`user_profile_${targetUser.uid}`);
    invalidateCache('admin_all_users');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${targetUser.uid}`);
  }
}

// --- Class Directory (Quota-Safe: Scoped to active classId, max 65 per class, 12-20 min cache) ---
export async function fetchClassUsers(classId: string, forceRefresh = false): Promise<UserProfile[]> {
  const cacheKey = `class_users_${classId}`;
  if (!forceRefresh) {
    const cached = getCachedData<UserProfile[]>(cacheKey);
    if (cached) {
      recordCacheHit(cached.length || 1);
      return applyPendingProfileOverlay(cached);
    }
  }
  return withInflightDedupe(cacheKey, async () => {
    try {
      let snap;
      try {
        const q = query(
          collection(db, 'users'),
          where('classId', '==', classId),
          limit(65)
        );
        snap = await getDocs(q);
      } catch (innerErr) {
        if (isQuotaOrTransientError(innerErr)) throw innerErr;
        const qActive = query(
          collection(db, 'users'),
          where('classId', '==', classId),
          where('isActive', '==', true),
          limit(65)
        );
        snap = await getDocs(qActive);
      }
      recordRead(Math.max(1, snap.size));
      const users = snap.docs
        .map((d) => enrichUser({ uid: d.id, ...(d.data() as Partial<UserProfile>) }))
        .filter((u) => u.isActive !== false);
      users.sort((a, b) => a.name.localeCompare(b.name));
      setCachedData(cacheKey, users, isQuotaSaverMode() ? 20 * 60 * 1000 : 12 * 60 * 1000);
      return applyPendingProfileOverlay(users);
    } catch (error) {
      if (isQuotaOrTransientError(error)) {
        const stale = getStaleCachedData<UserProfile[]>(cacheKey);
        if (stale) return applyPendingProfileOverlay(stale);
        return [];
      }
      handleFirestoreError(error, OperationType.LIST, `users?classId=${classId}`);
    }
  });
}

export async function fetchAllUsersForAdmin(forceRefresh = false): Promise<UserProfile[]> {
  const cacheKey = 'admin_all_users';
  if (!forceRefresh) {
    const cached = getCachedData<UserProfile[]>(cacheKey);
    if (cached) {
      recordCacheHit(cached.length || 1);
      return cached;
    }
  }
  return withInflightDedupe(cacheKey, async () => {
    try {
      const q = query(collection(db, 'users'), limit(450));
      const snap = await getDocs(q);
      recordRead(Math.max(1, snap.size));
      const users = snap.docs.map((d) => enrichUser({ uid: d.id, ...(d.data() as Partial<UserProfile>) }));
      users.sort((a, b) => a.name.localeCompare(b.name));
      setCachedData(cacheKey, users, 10 * 60 * 1000);
      return users;
    } catch (error) {
      if (isQuotaOrTransientError(error)) {
        return getStaleCachedData<UserProfile[]>(cacheKey) || [];
      }
      handleFirestoreError(error, OperationType.LIST, 'users');
    }
  });
}

// --- Generic Class-Scoped Collection Fetch + Write (Quota-Controlled!) ---
export async function fetchClassCollection<T extends { id: string; createdAt?: string }>(
  collectionName: string,
  classId: string,
  options?: { forceRefresh?: boolean; ttlMs?: number; maxDocs?: number }
): Promise<T[]> {
  const ttlMs = options?.ttlMs ?? (isQuotaSaverMode() ? 20 * 60 * 1000 : 12 * 60 * 1000);
  const maxDocs = options?.maxDocs ?? 150;
  const cacheKey = `col_${collectionName}_${classId}`;

  if (!options?.forceRefresh) {
    const cached = getCachedData<T[]>(cacheKey);
    if (cached) {
      recordCacheHit(cached.length || 1);
      return applyPendingOpsToCollection(collectionName, classId, cached);
    }
  }

  return withInflightDedupe(cacheKey, async () => {
    try {
      const q = query(collection(db, collectionName), where('classId', '==', classId), limit(maxDocs));
      const snap = await getDocs(q);
      recordRead(Math.max(1, snap.size));
      const items = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<T, 'id'>) })) as T[];
      items.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      setCachedData(cacheKey, items, ttlMs);
      return applyPendingOpsToCollection(collectionName, classId, items);
    } catch (error) {
      if (isQuotaOrTransientError(error)) {
        const stale = getStaleCachedData<T[]>(cacheKey) || [];
        return applyPendingOpsToCollection(collectionName, classId, stale);
      }
      handleFirestoreError(error, OperationType.LIST, `${collectionName}?classId=${classId}`);
    }
  });
}

function stripUndefinedFields<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      out[key] = value;
    }
  }
  return out;
}

export async function saveClassDocument<T extends Record<string, unknown>>(
  collectionName: string,
  id: string,
  classId: string,
  data: T
): Promise<void> {
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  const payload = stripUndefinedFields({ ...data, id: safeId, classId }) as {
    id: string;
    createdAt?: string;
    [k: string]: unknown;
  };
  try {
    await setDoc(doc(db, collectionName, safeId), payload, { merge: true });
    recordWrite(1);
    upsertCachedCollectionItem(`col_${collectionName}_${classId}`, payload);
    if (collectionName === 'complaints' && typeof data.studentId === 'string' && data.studentId) {
      upsertCachedCollectionItem(`col_student_complaints_${data.studentId}`, payload);
    }
    emitClassSyncPulse(classId, collectionName);
  } catch (error) {
    if (isQuotaOrTransientError(error)) {
      enqueueSyncOp({
        opType: 'SET_CLASS_DOC',
        collectionName,
        docId: safeId,
        classId,
        payload,
        error,
      });
      return;
    }
    handleFirestoreError(error, OperationType.WRITE, `${collectionName}/${id}`);
  }
}

export async function saveClassDocumentsBatch<T extends Record<string, unknown> & { id: string }>(
  collectionName: string,
  classId: string,
  items: T[]
): Promise<number> {
  if (items.length === 0) return 0;
  const normalized = items.map((item) => {
    const safeId = item.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
    return stripUndefinedFields({ ...item, id: safeId, classId }) as {
      id: string;
      createdAt?: string;
      [k: string]: unknown;
    };
  });

  try {
    for (let i = 0; i < normalized.length; i += 400) {
      const chunk = normalized.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const payload of chunk) {
        batch.set(doc(db, collectionName, payload.id), payload, { merge: true });
      }
      await batch.commit();
      recordWrite(chunk.length, chunk.length > 1);
    }
    normalized.forEach((payload) => {
      upsertCachedCollectionItem(`col_${collectionName}_${classId}`, payload);
    });
    emitClassSyncPulse(classId, collectionName);
    return normalized.length;
  } catch (error) {
    if (isQuotaOrTransientError(error)) {
      normalized.forEach((payload) => {
        enqueueSyncOp({
          opType: 'SET_CLASS_DOC',
          collectionName,
          docId: payload.id,
          classId,
          payload,
          error,
        });
      });
      return normalized.length;
    }
    handleFirestoreError(error, OperationType.WRITE, `${collectionName}/batch`);
  }
}

export async function fetchStudentComplaints(
  studentId: string,
  forceRefresh = false
): Promise<ComplaintItem[]> {
  const cacheKey = `col_student_complaints_${studentId}`;
  if (!forceRefresh) {
    const cached = getCachedData<ComplaintItem[]>(cacheKey);
    if (cached) {
      recordCacheHit(cached.length || 1);
      return applyPendingOpsToCollection('complaints', '', cached).filter(
        (c) => c.studentId === studentId
      );
    }
  }
  return withInflightDedupe(cacheKey, async () => {
    try {
      const q = query(
        collection(db, 'complaints'),
        where('studentId', '==', studentId),
        limit(50)
      );
      const snap = await getDocs(q);
      recordRead(Math.max(1, snap.size));
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<ComplaintItem, 'id'>) }))
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      setCachedData(cacheKey, list, 10 * 60 * 1000);
      return applyPendingOpsToCollection('complaints', '', list).filter(
        (c) => c.studentId === studentId
      );
    } catch (error) {
      if (isQuotaOrTransientError(error)) {
        const stale = getStaleCachedData<ComplaintItem[]>(cacheKey) || [];
        return applyPendingOpsToCollection('complaints', '', stale).filter(
          (c) => c.studentId === studentId
        );
      }
      handleFirestoreError(error, OperationType.LIST, `complaints?studentId=${studentId}`);
    }
  });
}

export async function deleteClassDocument(collectionName: string, id: string, classId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, collectionName, id));
    recordDelete(1);
    removeCachedCollectionItem(`col_${collectionName}_${classId}`, id);
    emitClassSyncPulse(classId, collectionName);
  } catch (error) {
    if (isQuotaOrTransientError(error)) {
      enqueueSyncOp({
        opType: 'DELETE_CLASS_DOC',
        collectionName,
        docId: id,
        classId,
        error,
      });
      return;
    }
    handleFirestoreError(error, OperationType.DELETE, `${collectionName}/${id}`);
  }
}

// --- Stage Manager & Assessor Weights Config ---
function normalizeStageConfig(raw: Partial<StageManagerConfig> | undefined): StageManagerConfig {
  const def = createDefaultStageConfig();
  if (!raw) return def;
  const rawDeadlines = (raw.stageDeadlines || {}) as Record<string, Record<string, unknown>>;
  const normalizedDeadlines = { ...def.stageDeadlines };
  (['PERSIAPAN', 'PELAKSANAAN', 'PERTUNJUKAN', 'PASCA'] as ProductionStage[]).forEach((st) => {
    const src = rawDeadlines[st];
    if (src) {
      const rawAssessmentEnabled = src.assessmentEnabled;
      const assessmentEnabled =
        rawAssessmentEnabled === false || rawAssessmentEnabled === 'false' ? false : true;
      const rawEnabled = src.enabled;
      const enabled = rawEnabled === false || rawEnabled === 'false' ? false : true;
      normalizedDeadlines[st] = {
        ...def.stageDeadlines[st],
        ...(src as Partial<StageManagerConfig['stageDeadlines'][ProductionStage]>),
        enabled,
        assessmentEnabled,
      };
    }
  });
  return {
    id: raw.id,
    currentStage: raw.currentStage || def.currentStage,
    stageDeadlines: normalizedDeadlines,
    updatedAt: raw.updatedAt || def.updatedAt,
    updatedBy: raw.updatedBy,
    updatedByName: raw.updatedByName,
  };
}

export function subscribeStageConfig(
  classId: string,
  onUpdate: (cfg: StageManagerConfig) => void
): Unsubscribe {
  const cacheKey = `stage_cfg_${classId}`;
  const cached = getStaleCachedData<StageManagerConfig>(cacheKey);
  if (cached) {
    onUpdate(cached);
  }
  const ref = doc(db, 'classes', classId, 'config', 'stageManager');
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.metadata.fromCache) recordRead(1);
      if (snap.exists()) {
        const normalized = normalizeStageConfig(snap.data() as Partial<StageManagerConfig>);
        setCachedData(cacheKey, normalized, 30 * 60 * 1000);
        onUpdate(normalized);
      } else {
        const def = createDefaultStageConfig();
        setCachedData(cacheKey, def, 30 * 60 * 1000);
        onUpdate(def);
      }
    },
    (error) => {
      console.warn('Stage config fallback:', error.message);
      onUpdate(getStaleCachedData<StageManagerConfig>(cacheKey) || createDefaultStageConfig());
    }
  );
}

export async function saveStageConfig(classId: string, config: StageManagerConfig): Promise<void> {
  const payload = {
    ...config,
    updatedAt: new Date().toISOString(),
  };
  try {
    await setDoc(doc(db, 'classes', classId, 'config', 'stageManager'), payload, { merge: true });
    recordWrite(1);
    emitClassSyncPulse(classId, 'stageManager');
  } catch (error) {
    if (isQuotaOrTransientError(error)) {
      enqueueSyncOp({
        opType: 'SAVE_STAGE_CONFIG',
        collectionName: 'stageManager',
        docId: `stageManager_${classId}`,
        classId,
        payload: payload as unknown as Record<string, unknown>,
        error,
      });
      return;
    }
    handleFirestoreError(error, OperationType.WRITE, `classes/${classId}/config/stageManager`);
  }
}

export async function fetchAssessorWeights(classId: string): Promise<AssessorWeightsConfig> {
  const cacheKey = `weights_${classId}`;
  const cached = getCachedData<AssessorWeightsConfig>(cacheKey);
  if (cached) {
    recordCacheHit(1);
    return cached;
  }
  try {
    const snap = await getDoc(doc(db, 'classes', classId, 'config', 'assessorWeights'));
    recordRead(1);
    if (!snap.exists()) {
      setCachedData(cacheKey, DEFAULT_ASSESSOR_WEIGHTS, 15 * 60 * 1000);
      return DEFAULT_ASSESSOR_WEIGHTS;
    }
    const raw = snap.data() as Partial<AssessorWeightsConfig> & {
      weights?: AssessorWeightsConfig['roleWeights'];
    };
    const resolvedRoles = raw.roleWeights || raw.weights || DEFAULT_ASSESSOR_WEIGHTS.roleWeights;
    const val: AssessorWeightsConfig = {
      id: raw.id,
      stageWeights: raw.stageWeights || DEFAULT_ASSESSOR_WEIGHTS.stageWeights,
      roleWeights: resolvedRoles,
      weights: resolvedRoles,
      updatedAt: raw.updatedAt || new Date().toISOString(),
    };
    setCachedData(cacheKey, val, 15 * 60 * 1000);
    return val;
  } catch {
    return getStaleCachedData<AssessorWeightsConfig>(cacheKey) || DEFAULT_ASSESSOR_WEIGHTS;
  }
}

export async function fetchTeacherContact(
  classId: string,
  forceRefresh = false
): Promise<TeacherContactConfig | null> {
  if (!classId) return null;
  const cacheKey = `teacher_contact_${classId}`;
  if (!forceRefresh) {
    const cached = getCachedData<{ contact: TeacherContactConfig | null }>(cacheKey);
    if (cached) {
      recordCacheHit(1);
      return applyPendingTeacherContactOverlay(classId, cached.contact);
    }
  }
  try {
    const snap = await getDoc(doc(db, 'classes', classId, 'config', 'teacherContact'));
    recordRead(1);
    const contact = snap.exists() ? (snap.data() as TeacherContactConfig) : null;
    setCachedData(cacheKey, { contact }, 15 * 60 * 1000);
    return applyPendingTeacherContactOverlay(classId, contact);
  } catch {
    const stale = getStaleCachedData<{ contact: TeacherContactConfig | null }>(cacheKey);
    return applyPendingTeacherContactOverlay(classId, stale?.contact || null);
  }
}

export async function saveTeacherContact(
  classId: string,
  contact: { teacherId: string; teacherName: string; teacherWhatsapp: string }
): Promise<TeacherContactConfig> {
  const payload: TeacherContactConfig = {
    teacherId: contact.teacherId.slice(0, 128),
    teacherName: contact.teacherName.trim().slice(0, 120),
    teacherWhatsapp: contact.teacherWhatsapp.trim().slice(0, 32),
    updatedAt: new Date().toISOString(),
  };
  try {
    await setDoc(doc(db, 'classes', classId, 'config', 'teacherContact'), payload, { merge: true });
    recordWrite(1);
    setCachedData(`teacher_contact_${classId}`, { contact: payload }, 15 * 60 * 1000);
    emitClassSyncPulse(classId, 'teacherContact');
    return payload;
  } catch (error) {
    if (isQuotaOrTransientError(error)) {
      enqueueSyncOp({
        opType: 'SAVE_TEACHER_CONTACT',
        collectionName: 'teacherContact',
        docId: `teacherContact_${classId}`,
        classId,
        payload: payload as unknown as Record<string, unknown>,
        error,
      });
      setCachedData(`teacher_contact_${classId}`, { contact: payload }, 15 * 60 * 1000);
      return payload;
    }
    handleFirestoreError(error, OperationType.WRITE, `classes/${classId}/config/teacherContact`);
  }
}

export async function saveAssessorWeights(classId: string, weights: AssessorWeightsConfig): Promise<void> {
  const payload = {
    ...weights,
    weights: weights.roleWeights,
    updatedAt: new Date().toISOString(),
  };
  try {
    await setDoc(doc(db, 'classes', classId, 'config', 'assessorWeights'), payload, { merge: true });
    recordWrite(1);
    setCachedData(`weights_${classId}`, payload, 15 * 60 * 1000);
    emitClassSyncPulse(classId, 'assessorWeights');
  } catch (error) {
    if (isQuotaOrTransientError(error)) {
      enqueueSyncOp({
        opType: 'SAVE_ASSESSOR_WEIGHTS',
        collectionName: 'assessorWeights',
        docId: `assessorWeights_${classId}`,
        classId,
        payload: payload as unknown as Record<string, unknown>,
        error,
      });
      setCachedData(`weights_${classId}`, payload, 15 * 60 * 1000);
      return;
    }
    handleFirestoreError(error, OperationType.WRITE, `classes/${classId}/config/assessorWeights`);
  }
}

const LEGACY_DRIVE_KEY_MAP: Record<string, string> = {
  utama: 'drv-utama',
  naskah: 'drv-naskah',
  notulen: 'drv-notulen',
  keuangan: 'drv-keuangan',
  nota: 'drv-nota',
  properti: 'drv-perlengkapan',
  publikasi: 'drv-publikasi',
  panggung: 'drv-panggung',
  rias: 'drv-rias',
  busana: 'drv-busana',
  musik: 'drv-musik',
  dokumentasi: 'drv-galeri',
  lpj: 'drv-lpj',
};

const FOLDER_ID_TO_LEGACY_KEY: Record<string, string> = Object.fromEntries(
  Object.entries(LEGACY_DRIVE_KEY_MAP).map(([k, v]) => [v, k])
);

export async function fetchDriveFolders(): Promise<DriveFolderItem[]> {
  const cacheKey = 'sys_drive_folders';
  const cached = getCachedData<DriveFolderItem[]>(cacheKey);
  if (cached) {
    recordCacheHit(1);
    return cached;
  }
  try {
    const snap = await getDoc(doc(db, 'systemConfig', 'driveFolders'));
    recordRead(1);
    if (!snap.exists()) {
      setCachedData(cacheKey, DEFAULT_DRIVE_FOLDERS, 15 * 60 * 1000);
      return DEFAULT_DRIVE_FOLDERS;
    }
    const raw = snap.data() as Record<string, unknown>;
    const arrayList = Array.isArray(raw.folders) ? (raw.folders as DriveFolderItem[]) : [];
    const byId = new Map<string, DriveFolderItem>(arrayList.map((f) => [f.id, f]));

    const merged: DriveFolderItem[] = DEFAULT_DRIVE_FOLDERS.map((def) => {
      const fromArray = byId.get(def.id);
      const legacyKey = FOLDER_ID_TO_LEGACY_KEY[def.id];
      const fromLegacy = legacyKey && typeof raw[legacyKey] === 'string' ? (raw[legacyKey] as string).trim() : '';
      return {
        ...def,
        ...(fromArray || {}),
        url: (fromArray?.url || fromLegacy || '').trim(),
      };
    });

    // Preserve any extra custom folders from folders[]
    arrayList.forEach((f) => {
      if (!DEFAULT_DRIVE_FOLDERS.some((d) => d.id === f.id)) {
        merged.push(f);
      }
    });

    setCachedData(cacheKey, merged, 15 * 60 * 1000);
    return merged;
  } catch {
    return getStaleCachedData<DriveFolderItem[]>(cacheKey) || DEFAULT_DRIVE_FOLDERS;
  }
}

export async function saveDriveFolders(folders: DriveFolderItem[]): Promise<void> {
  const flatLegacy: Record<string, string> = {};
  folders.forEach((f) => {
    const legacyKey = FOLDER_ID_TO_LEGACY_KEY[f.id];
    if (legacyKey) {
      flatLegacy[legacyKey] = (f.url || '').trim();
    }
  });
  const payload = {
    id: 'driveFolders',
    folders,
    ...flatLegacy,
    updatedAt: new Date().toISOString(),
  };
  try {
    await setDoc(doc(db, 'systemConfig', 'driveFolders'), payload, { merge: true });
    recordWrite(1);
    setCachedData('sys_drive_folders', folders, 15 * 60 * 1000);
  } catch (error) {
    if (isQuotaOrTransientError(error)) {
      enqueueSyncOp({
        opType: 'SAVE_DRIVE_FOLDERS',
        collectionName: 'systemConfig',
        docId: 'driveFolders',
        classId: '',
        payload,
        error,
      });
      setCachedData('sys_drive_folders', folders, 15 * 60 * 1000);
      return;
    }
    handleFirestoreError(error, OperationType.WRITE, 'systemConfig/driveFolders');
  }
}

// --- Real-time Notifications (Strictly User-Scoped & Capped at 30!) ---
export function subscribeMyNotifications(
  userId: string,
  onData: (items: NotificationItem[]) => void
): Unsubscribe {
  const cacheKey = `notifs_${userId}`;
  const cached = getStaleCachedData<NotificationItem[]>(cacheKey);
  if (cached) {
    onData(cached);
  }
  const q = query(collection(db, 'notifications'), where('userId', '==', userId), limit(30));
  return onSnapshot(
    q,
    (snap) => {
      if (!snap.metadata.fromCache) {
        recordRead(Math.max(1, snap.docChanges().length || 1));
      }
      const list = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<NotificationItem, 'id'>),
      }));
      list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      setCachedData(cacheKey, list, 10 * 60 * 1000);
      onData(list);
    },
    (error) => {
      console.warn('Notifications listener error:', error.message);
    }
  );
}

export async function notifyUsers(
  userIds: string[],
  classId: string,
  payload: Omit<NotificationItem, 'id' | 'userId' | 'classId' | 'read' | 'createdAt'>
): Promise<void> {
  const uniqueIds = Array.from(new Set(userIds)).filter(Boolean);
  if (uniqueIds.length === 0) return;

  const now = new Date().toISOString();
  try {
    for (let i = 0; i < uniqueIds.length; i += 400) {
      const chunk = uniqueIds.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const uid of chunk) {
        const id = makeId('notif');
        batch.set(doc(db, 'notifications', id), {
          id,
          userId: uid,
          classId,
          title: payload.title.slice(0, 180),
          message: payload.message.slice(0, 1800),
          category: payload.category,
          read: false,
          link: payload.link || 'notifikasi',
          createdAt: now,
        });
      }
      await batch.commit();
      recordWrite(chunk.length, true);
    }
  } catch (error) {
    console.warn('notifyUsers warning:', error);
  }
}

export async function markNotificationRead(id: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'notifications', id), { read: true });
    recordWrite(1);
  } catch (error) {
    if (isQuotaOrTransientError(error)) {
      enqueueSyncOp({
        opType: 'MARK_NOTIF_READ',
        collectionName: 'notifications',
        docId: id,
        classId: '',
        error,
      });
      return;
    }
    handleFirestoreError(error, OperationType.UPDATE, `notifications/${id}`);
  }
}

export async function markAllNotificationsRead(items: NotificationItem[]): Promise<void> {
  const unread = items.filter((n) => !n.read);
  if (unread.length === 0) return;
  try {
    const batch = writeBatch(db);
    unread.slice(0, 400).forEach((n) => {
      batch.update(doc(db, 'notifications', n.id), { read: true });
    });
    await batch.commit();
    recordWrite(unread.length, true);
  } catch (error) {
    if (isQuotaOrTransientError(error)) {
      unread.slice(0, 50).forEach((n) => {
        enqueueSyncOp({
          opType: 'MARK_NOTIF_READ',
          collectionName: 'notifications',
          docId: n.id,
          classId: '',
          error,
        });
      });
      return;
    }
    handleFirestoreError(error, OperationType.UPDATE, 'notifications');
  }
}

export async function deleteNotification(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'notifications', id));
    recordDelete(1);
  } catch (error) {
    if (isQuotaOrTransientError(error)) return;
    handleFirestoreError(error, OperationType.DELETE, `notifications/${id}`);
  }
}

// --- Audit Logging ---
export async function recordAuditLog(params: {
  user: UserProfile;
  action: AuditLogItem['action'];
  targetType: string;
  targetId?: string;
  details: string;
}): Promise<void> {
  const id = makeId('log');
  try {
    await setDoc(doc(db, 'auditLogs', id), {
      id,
      userId: params.user.uid,
      userName: params.user.name.slice(0, 120),
      role: params.user.role,
      action: params.action,
      targetType: params.targetType.slice(0, 60),
      targetId: (params.targetId || '').slice(0, 120),
      details: params.details.slice(0, 950),
      timestamp: new Date().toISOString(),
    });
    recordWrite(1);
  } catch {
    // Non-blocking audit log
  }
}

export async function fetchAuditLogs(user: UserProfile, forceRefresh = false): Promise<AuditLogItem[]> {
  const isPrivileged = ['Super Admin', 'Admin', 'Guru Pengampu', 'Pimpinan Produksi', 'Sutradara', 'Sekretaris'].includes(user.role);
  const cacheKey = `audit_${isPrivileged ? 'all' : user.uid}`;
  if (!forceRefresh) {
    const cached = getCachedData<AuditLogItem[]>(cacheKey);
    if (cached) {
      recordCacheHit(cached.length || 1);
      return cached;
    }
  }
  return withInflightDedupe(cacheKey, async () => {
    try {
      const q = isPrivileged
        ? query(collection(db, 'auditLogs'), limit(120))
        : query(collection(db, 'auditLogs'), where('userId', '==', user.uid), limit(80));
      const snap = await getDocs(q);
      recordRead(Math.max(1, snap.size));
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLogItem, 'id'>) }));
      list.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
      setCachedData(cacheKey, list, 6 * 60 * 1000);
      return list;
    } catch (error) {
      if (isQuotaOrTransientError(error)) {
        return getStaleCachedData<AuditLogItem[]>(cacheKey) || [];
      }
      handleFirestoreError(error, OperationType.LIST, 'auditLogs');
    }
  });
}

// --- Attendance Auto-Alpa Close ---
export async function closeAttendanceSessionWithAutoAlpa(
  session: AttendanceSession,
  classUsers: UserProfile[],
  existingRecords: AttendanceRecord[]
): Promise<number> {
  const students = classUsers.filter((u) => !['Super Admin', 'Admin', 'Guru Pengampu'].includes(u.role));
  const expected = students.filter((s) => isSessionRelevantToStudent(session, s));
  const recordedIds = new Set(existingRecords.filter((r) => r.sessionId === session.id).map((r) => r.studentId));
  const missing = expected.filter((s) => !recordedIds.has(s.uid));

  const now = new Date().toISOString();
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'attendanceSessions', session.id), {
      isOpen: false,
      closedAt: now,
      autoMarkedCount: missing.length,
      expectedCount: expected.length,
    });

    for (const s of missing) {
      const recId = `${session.id}_${s.uid}`;
      batch.set(doc(db, 'attendanceRecords', recId), {
        id: recId,
        sessionId: session.id,
        studentId: s.uid,
        studentName: s.name,
        classId: session.classId,
        status: 'Alpa',
        timestamp: now,
        autoMarked: true,
      });
    }

    await batch.commit();
    recordWrite(1 + missing.length, true);
    const updatedSession: AttendanceSession = {
      ...session,
      isOpen: false,
      closedAt: now,
      autoMarkedCount: missing.length,
      expectedCount: expected.length,
    };
    upsertCachedCollectionItem(`col_attendanceSessions_${session.classId}`, updatedSession);
    missing.forEach((s) => {
      const recId = `${session.id}_${s.uid}`;
      upsertCachedCollectionItem(`col_attendanceRecords_${session.classId}`, {
        id: recId,
        sessionId: session.id,
        studentId: s.uid,
        studentName: s.name,
        classId: session.classId,
        status: 'Alpa',
        timestamp: now,
        autoMarked: true,
      });
    });
    notifyDataSyncListeners('attendanceRecords', session.classId);
    emitClassSyncPulse(session.classId, 'attendanceSessions');
    return missing.length;
  } catch (error) {
    if (isQuotaOrTransientError(error)) {
      enqueueSyncOp({
        opType: 'SET_CLASS_DOC',
        collectionName: 'attendanceSessions',
        docId: session.id,
        classId: session.classId,
        payload: {
          ...session,
          isOpen: false,
          closedAt: now,
          autoMarkedCount: missing.length,
          expectedCount: expected.length,
        },
        error,
      });
      for (const s of missing) {
        const recId = `${session.id}_${s.uid}`;
        enqueueSyncOp({
          opType: 'SET_CLASS_DOC',
          collectionName: 'attendanceRecords',
          docId: recId,
          classId: session.classId,
          payload: {
            id: recId,
            sessionId: session.id,
            studentId: s.uid,
            studentName: s.name,
            classId: session.classId,
            status: 'Alpa',
            timestamp: now,
            autoMarked: true,
          },
          error,
        });
      }
      return missing.length;
    }
    handleFirestoreError(error, OperationType.UPDATE, `attendanceSessions/${session.id}`);
  }
}

// --- Assessment History & Carry Over ---
export async function saveAssessmentWithHistory(
  assessment: AssessmentItem,
  editor?: UserProfile,
  previousScore?: number,
  reason?: string
): Promise<void> {
  const hist: AssessmentHistoryItem | undefined =
    editor && previousScore !== undefined
      ? {
          id: makeId('hist'),
          classId: assessment.classId,
          assessmentId: assessment.id,
          studentId: assessment.studentId,
          studentName: assessment.studentName,
          editedBy: editor.uid,
          editedByName: editor.name,
          action: 'UPDATE',
          previousScore,
          newScore: assessment.totalScore,
          reason: reason || 'Moderasi / edit nilai',
          createdAt: new Date().toISOString(),
        }
      : undefined;

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'assessments', assessment.id), assessment, { merge: true });
    if (hist) {
      batch.set(doc(db, 'assessmentHistory', hist.id), hist);
    }
    await batch.commit();
    recordWrite(hist ? 2 : 1, true);
    upsertCachedCollectionItem(`col_assessments_${assessment.classId}`, assessment);
    if (hist) upsertCachedCollectionItem(`col_assessmentHistory_${assessment.classId}`, hist);
    emitClassSyncPulse(assessment.classId, 'assessments');
  } catch (error) {
    if (isQuotaOrTransientError(error)) {
      enqueueSyncOp({
        opType: 'SAVE_ASSESSMENT',
        collectionName: 'assessments',
        docId: assessment.id,
        classId: assessment.classId,
        payload: assessment as unknown as Record<string, unknown>,
        meta: hist ? { history: hist } : undefined,
        error,
      });
      return;
    }
    handleFirestoreError(error, OperationType.WRITE, `assessments/${assessment.id}`);
  }
}

export async function deleteAssessmentWithHistory(
  assessment: AssessmentItem,
  editor: UserProfile,
  reason = 'Dihapus saat moderasi'
): Promise<void> {
  const histId = makeId('hist');
  const hist: AssessmentHistoryItem = {
    id: histId,
    classId: assessment.classId,
    assessmentId: assessment.id,
    studentId: assessment.studentId,
    studentName: assessment.studentName,
    editedBy: editor.uid,
    editedByName: editor.name,
    action: 'DELETE',
    previousScore: assessment.totalScore,
    reason,
    createdAt: new Date().toISOString(),
  };

  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'assessments', assessment.id));
    batch.set(doc(db, 'assessmentHistory', histId), hist);
    await batch.commit();
    recordDelete(1);
    recordWrite(1, true);
    removeCachedCollectionItem(`col_assessments_${assessment.classId}`, assessment.id);
    upsertCachedCollectionItem(`col_assessmentHistory_${assessment.classId}`, hist);
    emitClassSyncPulse(assessment.classId, 'assessments');
  } catch (error) {
    if (isQuotaOrTransientError(error)) {
      enqueueSyncOp({
        opType: 'DELETE_ASSESSMENT',
        collectionName: 'assessments',
        docId: assessment.id,
        classId: assessment.classId,
        meta: { history: hist },
        error,
      });
      return;
    }
    handleFirestoreError(error, OperationType.DELETE, `assessments/${assessment.id}`);
  }
}

export async function carryOverDeadlines(
  classId: string,
  items: DeadlineItem[],
  toStage: ProductionStage
): Promise<number> {
  if (items.length === 0) return 0;
  try {
    const batch = writeBatch(db);
    items.forEach((d) => {
      batch.update(doc(db, 'deadlines', d.id), {
        stage: toStage,
        carriedOverFrom: d.stage,
      });
    });
    await batch.commit();
    recordWrite(items.length, true);
    const idSet = new Set(items.map((d) => d.id));
    patchCachedCollection<DeadlineItem>(`col_deadlines_${classId}`, (prev) =>
      prev.map((d) => (idSet.has(d.id) ? { ...d, stage: toStage, carriedOverFrom: d.stage } : d))
    );
    emitClassSyncPulse(classId, 'deadlines');
    return items.length;
  } catch (error) {
    if (isQuotaOrTransientError(error)) {
      items.forEach((d) => {
        enqueueSyncOp({
          opType: 'SET_CLASS_DOC',
          collectionName: 'deadlines',
          docId: d.id,
          classId,
          payload: { ...d, stage: toStage, carriedOverFrom: d.stage } as unknown as Record<string, unknown>,
          error,
        });
      });
      return items.length;
    }
    handleFirestoreError(error, OperationType.UPDATE, 'deadlines');
  }
}

// --- Seed Initial 12 Classes (for ~400 students) ---
export async function seedInitialClassesIfNeeded(teacherId = ''): Promise<number> {
  try {
    const existing = await fetchClasses(true);
    const existingIds = new Set(existing.map((c) => c.id));
    const coveredSections = new Set<string>();
    existing.forEach((c) => {
      const sec = extractGrade9Section(c);
      if (sec) coveredSections.add(sec);
    });
    const missing = SEED_CLASSES.filter((c) => {
      if (existingIds.has(c.id)) return false;
      const sec = extractGrade9Section(c);
      return !(sec && coveredSections.has(sec));
    });
    if (missing.length === 0) return 0;

    const now = new Date().toISOString();
    const batch = writeBatch(db);
    missing.forEach((cls) => {
      batch.set(doc(db, 'classes', cls.id), {
        ...cls,
        teacherId: teacherId || cls.teacherId,
        createdAt: now,
        updatedAt: now,
      });
    });
    await batch.commit();
    recordWrite(missing.length, true);
    invalidateCache('classes_all');
    return missing.length;
  } catch (error) {
    console.warn('seedInitialClasses warning:', error);
    return 0;
  }
}

// --- Quota-Cached Helpers for Cross-Class / Shared / Legacy Collections ---
export async function fetchEquipmentCatalog(classId: string, forceRefresh = false): Promise<EquipmentItem[]> {
  const cacheKey = `col_equipment_catalog_${classId}`;
  if (!forceRefresh) {
    const cached = getCachedData<EquipmentItem[]>(cacheKey);
    if (cached) {
      recordCacheHit(cached.length || 1);
      return cached;
    }
  }
  const results = new Map<string, EquipmentItem>();
  try {
    const snapWide = await getDocs(
      query(collection(db, 'equipment'), where('classId', '==', 'SCHOOL_WIDE'), limit(80))
    );
    recordRead(Math.max(1, snapWide.size));
    snapWide.docs.forEach((d) => {
      results.set(d.id, { id: d.id, ...(d.data() as Omit<EquipmentItem, 'id'>) });
    });
  } catch {
    // Non-fatal if SCHOOL_WIDE catalog empty or rule restricted
  }
  try {
    const snapClass = await getDocs(
      query(collection(db, 'equipment'), where('classId', '==', classId), limit(80))
    );
    recordRead(Math.max(1, snapClass.size));
    snapClass.docs.forEach((d) => {
      results.set(d.id, { id: d.id, ...(d.data() as Omit<EquipmentItem, 'id'>) });
    });
  } catch {
    // Non-fatal
  }
  const list = Array.from(results.values()).sort((a, b) => a.name.localeCompare(b.name));
  setCachedData(cacheKey, list, 10 * 60 * 1000);
  return list;
}

export async function fetchAllBookingsForConflict(forceRefresh = false): Promise<BookingItem[]> {
  const cacheKey = 'col_bookings_all_conflict';
  if (!forceRefresh) {
    const cached = getCachedData<BookingItem[]>(cacheKey);
    if (cached) {
      recordCacheHit(cached.length || 1);
      return cached;
    }
  }
  try {
    const snap = await getDocs(query(collection(db, 'bookings'), limit(300)));
    recordRead(Math.max(1, snap.size));
    const list = snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<BookingItem, 'id'>) }))
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    setCachedData(cacheKey, list, 3 * 60 * 1000);
    return list;
  } catch {
    return getStaleCachedData<BookingItem[]>(cacheKey) || [];
  }
}

export async function fetchScriptsForClass(classId: string, forceRefresh = false): Promise<ScriptItem[]> {
  const queried = await fetchClassCollection<ScriptItem>('scripts', classId, { forceRefresh });
  const map = new Map<string, ScriptItem>();
  queried.forEach((s) => {
    map.set(s.id, { ...s, url: s.url || s.fileUrl || '' });
  });
  const legacyMissingKey = `spppt_scripts_legacy_missing_${classId}`;
  const skipLegacyCheck =
    !forceRefresh &&
    typeof window !== 'undefined' &&
    sessionStorage.getItem(legacyMissingKey) === '1';

  if (!skipLegacyCheck) {
    try {
      const directSnap = await getDoc(doc(db, 'scripts', classId));
      recordRead(1);
      if (directSnap.exists()) {
        const d = directSnap.data() as Partial<ScriptItem>;
        map.set(directSnap.id, {
          id: directSnap.id,
          classId: d.classId || classId,
          title: d.title || 'Naskah Utama Produksi',
          url: d.url || d.fileUrl || '',
          fileUrl: d.fileUrl || d.url || '',
          notes: d.notes || '',
          uploadedBy: d.uploadedBy || '',
          createdAt: d.createdAt || new Date().toISOString(),
        });
      } else if (typeof window !== 'undefined') {
        sessionStorage.setItem(legacyMissingKey, '1');
      }
    } catch {
      // Non-fatal if doc scripts/{classId} does not exist
    }
  }
  return Array.from(map.values()).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
}

export async function fetchCrossClassMessages(classId: string, forceRefresh = false): Promise<CrossClassMessageItem[]> {
  const cacheKey = `col_crossClassMessages_${classId}`;
  if (!forceRefresh) {
    const cached = getCachedData<CrossClassMessageItem[]>(cacheKey);
    if (cached) {
      recordCacheHit(cached.length || 1);
      return applyPendingOpsToCollection('crossClassMessages', classId, cached);
    }
  }
  try {
    const q = query(
      collection(db, 'crossClassMessages'),
      where('targetClassIds', 'array-contains', classId),
      limit(100)
    );
    const snap = await getDocs(q);
    recordRead(Math.max(1, snap.size));
    const list = snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<CrossClassMessageItem, 'id'>) }))
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    setCachedData(cacheKey, list, 4 * 60 * 1000);
    return applyPendingOpsToCollection('crossClassMessages', classId, list);
  } catch {
    const stale = getStaleCachedData<CrossClassMessageItem[]>(cacheKey) || [];
    return applyPendingOpsToCollection('crossClassMessages', classId, stale);
  }
}

export async function fetchCrossClassBroadcasts(forceRefresh = false): Promise<Record<string, unknown>[]> {
  const cacheKey = 'col_crossClassBroadcasts_all';
  if (!forceRefresh) {
    const cached = getCachedData<Record<string, unknown>[]>(cacheKey);
    if (cached) {
      recordCacheHit(cached.length || 1);
      return cached;
    }
  }
  try {
    const snap = await getDocs(query(collection(db, 'crossClassBroadcasts'), limit(80)));
    recordRead(Math.max(1, snap.size));
    const list: Record<string, unknown>[] = snap.docs
      .map((d): Record<string, unknown> => ({ id: d.id, ...(d.data() as Record<string, unknown>) }))
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    setCachedData(cacheKey, list, 4 * 60 * 1000);
    return list;
  } catch {
    return getStaleCachedData<Record<string, unknown>[]>(cacheKey) || [];
  }
}

export async function fetchTeacherAllSchedules(classIds: string[], forceRefresh = false): Promise<ScheduleItem[]> {
  const uniqueIds = Array.from(new Set(classIds)).slice(0, 14);
  if (uniqueIds.length === 0) return [];
  const results = await Promise.all(
    uniqueIds.map((cid) =>
      fetchClassCollection<ScheduleItem>('schedules', cid, { forceRefresh, ttlMs: 5 * 60 * 1000 }).catch(
        () => [] as ScheduleItem[]
      )
    )
  );
  return results.flat().sort((a, b) => (a.startAt || '').localeCompare(b.startAt || ''));
}

export async function fetchBookingSettings(
  classId: string,
  forceRefresh = false
): Promise<{ minLeadDays: number; maxPerUser: number; updatedAt?: string }> {
  const cacheKey = `booking_cfg_${classId}`;
  if (!forceRefresh) {
    const cached = getCachedData<{ minLeadDays: number; maxPerUser: number; updatedAt?: string }>(cacheKey);
    if (cached) {
      recordCacheHit(1);
      return cached;
    }
  }
  const fallback = { minLeadDays: 0, maxPerUser: 5 };
  try {
    const snap = await getDoc(doc(db, 'classes', classId, 'config', 'booking'));
    recordRead(1);
    const data = snap.exists() ? (snap.data() as Record<string, unknown>) : {};
    const minLead = Number(data.minLeadDays ?? 0);
    const maxUser = Number(data.maxPerUser ?? 5);
    const val = {
      minLeadDays: Number.isFinite(minLead) ? Math.max(0, minLead) : 0,
      maxPerUser: Number.isFinite(maxUser) ? Math.max(1, maxUser) : 5,
      updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : undefined,
    };
    setCachedData(cacheKey, val, 15 * 60 * 1000);
    return val;
  } catch {
    return getStaleCachedData<{ minLeadDays: number; maxPerUser: number; updatedAt?: string }>(cacheKey) || fallback;
  }
}

export async function saveBookingSettings(
  classId: string,
  settings: { minLeadDays: number; maxPerUser?: number }
): Promise<void> {
  const minLead = Number(settings.minLeadDays ?? 0);
  const maxUser = Number(settings.maxPerUser ?? 5);
  const payload = {
    minLeadDays: Number.isFinite(minLead) ? Math.max(0, Math.min(30, minLead)) : 0,
    maxPerUser: Number.isFinite(maxUser) ? Math.max(1, maxUser) : 5,
    updatedAt: new Date().toISOString(),
  };
  try {
    await setDoc(doc(db, 'classes', classId, 'config', 'booking'), payload, { merge: true });
    recordWrite(1);
    setCachedData(`booking_cfg_${classId}`, payload, 15 * 60 * 1000);
    emitClassSyncPulse(classId, 'bookings');
  } catch (error) {
    if (isQuotaOrTransientError(error)) {
      enqueueSyncOp({
        opType: 'SAVE_BOOKING_SETTINGS',
        collectionName: 'bookingConfig',
        docId: `booking_${classId}`,
        classId,
        payload,
        error,
      });
      setCachedData(`booking_cfg_${classId}`, payload, 15 * 60 * 1000);
      return;
    }
    handleFirestoreError(error, OperationType.WRITE, `classes/${classId}/config/booking`);
  }
}

export async function saveCrossClassMessage(msg: CrossClassMessageItem): Promise<void> {
  const payload = {
    ...msg,
    classId: msg.senderClassId,
  };
  await saveClassDocument('crossClassMessages', msg.id, msg.senderClassId, payload as unknown as Record<string, unknown>);
  (msg.targetClassIds || []).forEach((cid) => {
    if (cid !== msg.senderClassId) {
      upsertCachedCollectionItem(`col_crossClassMessages_${cid}`, payload);
      notifyDataSyncListeners('crossClassMessages', cid);
    }
  });
}

export async function saveCrossClassBroadcast(
  payload: Record<string, unknown> & { id: string; classId: string }
): Promise<void> {
  await saveClassDocument('crossClassBroadcasts', payload.id, payload.classId, payload);
  invalidateCache('col_crossClassBroadcasts_all');
}

// --- Backup & Restore ---
export const BACKUP_COLLECTIONS = [
  'broadcasts',
  'information',
  'attendanceSessions',
  'attendanceRecords',
  'schedules',
  'scheduleConfirmations',
  'divisionSchedules',
  'timelineConfigs',
  'timelineWeeks',
  'contentSchedule',
  'contentSchedules',
  'directorTimeline',
  'directorTimelines',
  'deadlines',
  'deadlineSubmissions',
  'kasSettings',
  'kasPeriods',
  'kasPayments',
  'cashEntries',
  'assessments',
  'assessmentHistory',
  'properties',
  'musicCues',
  'faceCharts',
  'costumes',
  'rabItems',
  'rabDocuments',
  'equipment',
  'bookings',
  'notulensi',
  'documents',
  'driveSubmissions',
  'templateSubmissions',
  'templateDrafts',
  'scripts',
  'musicReferences',
  'promptBooks',
  'complaints',
];

export async function createClassBackup(classId: string): Promise<Record<string, unknown[]>> {
  const result: Record<string, unknown[]> = {};
  for (const col of BACKUP_COLLECTIONS) {
    try {
      const items = await fetchClassCollection<any>(col, classId, { forceRefresh: true, maxDocs: 400 });
      result[col] = items;
    } catch {
      result[col] = [];
    }
  }
  return result;
}

export async function restoreClassBackup(
  classId: string,
  collectionsData: Record<string, Record<string, unknown>[]>
): Promise<number> {
  let totalRestored = 0;
  for (const col of Object.keys(collectionsData)) {
    if (!BACKUP_COLLECTIONS.includes(col) || col === 'assessmentHistory') continue;
    const rows = collectionsData[col];
    if (!Array.isArray(rows)) continue;

    for (let i = 0; i < rows.length; i += 400) {
      const chunk = rows.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const row of chunk) {
        const docId = String(row.id || makeId('rst')).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
        batch.set(doc(db, col, docId), stripUndefinedFields({ ...row, id: docId, classId }), { merge: true });
        totalRestored++;
      }
      await batch.commit();
      recordWrite(chunk.length, true);
    }
    invalidateCache(`col_${col}_${classId}`);
  }
  return totalRestored;
}
