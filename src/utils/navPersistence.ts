// Persistence helpers for active sidebar module, selected class, and module sub-tabs across browser refreshes

const ACTIVE_MODULE_KEY = 'spppt-active-module-v1';
const ACTIVE_CLASS_KEY = 'spppt-active-class-v1';
const SUBTAB_PREFIX = 'spppt_subtab_v1_';

export const ALL_MODULE_IDS = new Set<string>([
  'dashboard',
  'informasi',
  'notifikasi',
  'broadcast',
  'struktur',
  'koordinasi-lintas',
  'notulensi',
  'aduan',
  'tugas',
  'template-hub',
  'absensi',
  'statistik-absen',
  'jadwal',
  'timeline-produksi',
  'jadwal-divisi',
  'kalender',
  'penilaian',
  'nilai-saya',
  'moderasi',
  'rekap',
  'stages',
  'jadwal-penilaian',
  'properti',
  'musik',
  'facechart',
  'kostum',
  'studio',
  'jadwal-konten',
  'timeline-sutradara',
  'kas',
  'rab',
  'booking',
  'dokumen',
  'kelola-kelas',
  'kelola-siswa',
  'admin',
  'log',
  'backup',
  'debug-users',
  'panduan',
  'settings',
]);

export function parseModuleFromHash(hashValue?: string): string | null {
  try {
    const raw =
      hashValue !== undefined
        ? hashValue
        : typeof window !== 'undefined'
        ? window.location.hash
        : '';
    if (!raw) return null;
    const cleaned = raw.replace(/^#\/?/, '').split('?')[0].trim();
    if (cleaned && ALL_MODULE_IDS.has(cleaned)) {
      return cleaned;
    }
  } catch {
    // ignore
  }
  return null;
}

export function getInitialModule(fallback = 'dashboard'): string {
  if (typeof window === 'undefined') return fallback;
  const fromHash = parseModuleFromHash();
  if (fromHash) return fromHash;
  try {
    const saved = localStorage.getItem(ACTIVE_MODULE_KEY);
    if (saved && ALL_MODULE_IDS.has(saved)) {
      return saved;
    }
  } catch {
    // ignore
  }
  return fallback;
}

export function persistActiveModule(moduleId: string): void {
  if (typeof window === 'undefined' || !ALL_MODULE_IDS.has(moduleId)) return;
  try {
    localStorage.setItem(ACTIVE_MODULE_KEY, moduleId);
  } catch {
    // ignore
  }
  try {
    const targetHash = `#/${moduleId}`;
    if (window.location.hash !== targetHash) {
      window.history.replaceState(null, '', targetHash);
    }
  } catch {
    // ignore
  }
}

export function getInitialActiveClassId(fallback = 'cls-9a'): string {
  if (typeof window === 'undefined') return fallback;
  try {
    const saved = localStorage.getItem(ACTIVE_CLASS_KEY);
    if (saved && saved.trim()) return saved.trim();
  } catch {
    // ignore
  }
  return fallback;
}

export function hasSavedActiveClassId(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return Boolean(localStorage.getItem(ACTIVE_CLASS_KEY)?.trim());
  } catch {
    return false;
  }
}

export function persistActiveClassId(classId: string): void {
  if (typeof window === 'undefined' || !classId) return;
  try {
    localStorage.setItem(ACTIVE_CLASS_KEY, classId);
  } catch {
    // ignore
  }
}

export function clearPersistedNavigation(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(ACTIVE_MODULE_KEY);
    localStorage.removeItem(ACTIVE_CLASS_KEY);
  } catch {
    // ignore
  }
  try {
    if (window.location.hash) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  } catch {
    // ignore
  }
}

export function getSessionTab<T extends string>(
  key: string,
  allowed: readonly T[],
  fallback: T
): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const saved = sessionStorage.getItem(SUBTAB_PREFIX + key);
    if (saved && (allowed as readonly string[]).includes(saved)) {
      return saved as T;
    }
  } catch {
    // ignore
  }
  return fallback;
}

export function setSessionTab<T extends string>(key: string, value: T): void {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(SUBTAB_PREFIX + key, value);
  } catch {
    // ignore
  }
}
