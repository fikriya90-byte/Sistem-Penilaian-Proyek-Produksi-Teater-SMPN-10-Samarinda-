import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, sendEmailVerification, signInWithPopup, signOut } from 'firebase/auth';
import {
  Activity,
  AlertTriangle,
  Award,
  Bell,
  BookOpen,
  Briefcase,
  Building2,
  Calendar,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Clock,
  Cloud,
  CloudOff,
  Copy,
  Database,
  DollarSign,
  ExternalLink,
  FileText,
  FolderOpen,
  HelpCircle,
  Layers,
  LogOut,
  Menu,
  MessageSquare,
  Monitor,
  Moon,
  Music,
  Palette,
  Radio,
  RefreshCw,
  Scissors,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  Sliders,
  Sparkles,
  Sun,
  UploadCloud,
  UserCog,
  Users,
  Video,
  X,
} from 'lucide-react';
import { auth, googleProvider } from './firebase';
import firestoreRulesText from '../firestore.rules?raw';
import {
  AuthPortal,
  BOOTSTRAP_SUPER_ADMINS,
  BOOTSTRAP_TEACHERS,
  MAPEL_LOGO_URL,
  PORTAL_STORAGE_KEY,
  SCHOOL_LOGO_URL,
  SEED_CLASSES,
  STAGES,
  createDefaultStageConfig,
  getPortalForRole,
  isClassAssignedToSections,
  isRoleAllowedInPortal,
} from './constants';
import { NotificationItem, SchoolClass, StageManagerConfig, UserProfile } from './types';
import {
  fetchClassUsers,
  fetchClasses,
  fetchSingleClass,
  loadUserProfile,
  reconcileTeacherClasses,
  recordAuditLog,
  subscribeClassSyncPulse,
  subscribeMyNotifications,
  subscribeStageConfig,
} from './services/firestoreService';
import {
  flushPendingSyncQueue,
  getPendingSyncOps,
  getSyncHoldState,
  isQuotaOrTransientError,
  PendingSyncOp,
  QuotaHoldState,
  startAutoSyncScheduler,
  subscribeDataSync,
  subscribeSyncHoldState,
} from './services/syncQueueService';
import { captureLocalSafetySnapshot } from './services/backupService';
import { runSmartRemindersIfDue } from './utils/reminder';
import {
  clearPersistedNavigation,
  getInitialActiveClassId,
  getInitialModule,
  hasSavedActiveClassId,
  parseModuleFromHash,
  persistActiveClassId,
  persistActiveModule,
} from './utils/navPersistence';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ToastProvider, useToast } from './components/Toast';
import { AuthScreen } from './components/AuthScreen';
import { FloatingQuickDock } from './components/FloatingQuickDock';
import { DashboardModule } from './components/modules/DashboardModule';
import {
  AttendanceModule,
  AttendanceStatsModule,
  DeadlineModule,
  InformationModule,
  NotificationPage,
  ScheduleModule,
  TemplateHubModule,
} from './components/modules/OperationsModules';
import {
  AssessmentModule,
  GradeRecapModule,
  ModerationModule,
  MyGradeModule,
  StageManagerModule,
} from './components/modules/AssessmentSystemModules';
import {
  BookingModule,
  CostumeModule,
  FaceChartModule,
  KasModule,
  MusicCueModule,
  PropertyModule,
  RABModule,
  StudioModule,
} from './components/modules/FinanceAndResourcesModules';
import {
  ActivityCalendarModule,
  ActivityLogModule,
  BackupModule,
  ComplaintModule,
  DocumentModule,
  GuideModule,
  ManageClassModule,
  ManageUsersModule,
  NotulensiModule,
  SettingsModule,
  StructureModule,
} from './components/modules/AdminAndGovernanceModules';
import {
  ContentScheduleModule,
  DirectorTimelineModule,
  DivisionScheduleModule,
  InterClassCoordModule,
  MasterTimelineModule,
} from './components/modules/ProductionScheduleModules';

interface NavGroup {
  group: string;
  items: {
    id: string;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    roles?: string[];
  }[];
}

const TEACHER_ADMIN = ['Super Admin', 'Admin', 'Guru Pengampu'];
const SUPER_OR_ADMIN = ['Super Admin', 'Admin'];
const LEADERS = ['Super Admin', 'Admin', 'Guru Pengampu', 'Pimpinan Produksi', 'Sekretaris', 'Sutradara'];

const NAV_GROUPS: NavGroup[] = [
  {
    group: 'Utama & Koordinasi',
    items: [
      { id: 'dashboard', label: 'Dashboard', icon: Layers },
      { id: 'informasi', label: 'Papan Informasi', icon: FileText },
      { id: 'notifikasi', label: 'Notifikasi', icon: Bell },
      { id: 'broadcast', label: 'Broadcast Kelas', icon: Radio, roles: LEADERS },
      { id: 'struktur', label: 'Kerabat Kerja', icon: Users },
      { id: 'koordinasi-lintas', label: 'Koordinasi Lintas Kelas', icon: MessageSquare, roles: LEADERS },
      { id: 'notulensi', label: 'Notulensi Rapat', icon: FileText },
      { id: 'aduan', label: 'Aduan & Aspirasi', icon: MessageSquare },
    ],
  },
  {
    group: 'Jadwal, Tugas & Presensi',
    items: [
      { id: 'tugas', label: 'Tugas & Deadline', icon: CheckSquare },
      { id: 'template-hub', label: 'Template Tugas', icon: Sparkles, roles: LEADERS },
      { id: 'absensi', label: 'Presensi Kehadiran', icon: Calendar },
      { id: 'statistik-absen', label: 'Statistik Presensi', icon: Activity, roles: [...LEADERS, 'Bendahara'] },
      { id: 'jadwal', label: 'Jadwal & Agenda', icon: Calendar },
      { id: 'timeline-produksi', label: 'Master Timeline', icon: Calendar },
      { id: 'jadwal-divisi', label: 'Jadwal Divisi', icon: Calendar },
      { id: 'kalender', label: 'Kalender Terpadu', icon: Calendar, roles: TEACHER_ADMIN },
    ],
  },
  {
    group: 'Penilaian 360° & Artistik',
    items: [
      { id: 'penilaian', label: 'Penilaian Rekan & Tim', icon: Award },
      { id: 'nilai-saya', label: 'Rapor Nilai Saya', icon: Award },
      { id: 'moderasi', label: 'Moderasi Anomali', icon: ShieldAlert, roles: TEACHER_ADMIN },
      { id: 'rekap', label: 'Rekap Nilai Kelas', icon: FileText, roles: TEACHER_ADMIN },
      { id: 'stages', label: 'Manajemen Tahapan', icon: Sliders, roles: TEACHER_ADMIN },
      { id: 'jadwal-penilaian', label: 'Jadwal Penilaian', icon: Calendar, roles: TEACHER_ADMIN },
      { id: 'properti', label: 'Properti Panggung', icon: Briefcase },
      { id: 'musik', label: 'Musik Cue Sheet', icon: Music },
      { id: 'facechart', label: 'Face Chart Rias', icon: Palette },
      { id: 'kostum', label: 'Kostum & Fitting', icon: Scissors },
      { id: 'studio', label: 'Studio, Naskah & Dialog', icon: Video },
      { id: 'jadwal-konten', label: 'Jadwal Konten', icon: Video },
      { id: 'timeline-sutradara', label: 'Timeline Sutradara', icon: Clock },
    ],
  },
  {
    group: 'Arsip & Tata Kelola Sistem',
    items: [
      { id: 'kas', label: 'Kas & Iuran', icon: DollarSign },
      { id: 'rab', label: 'Rencana Anggaran (RAB)', icon: FileText },
      { id: 'booking', label: 'Booking Alat & Ruang', icon: Briefcase },
      { id: 'dokumen', label: 'Arsip & Drive', icon: FolderOpen },
      { id: 'kelola-kelas', label: 'Kelola 12 Kelas', icon: Building2, roles: TEACHER_ADMIN },
      { id: 'kelola-siswa', label: 'Kelola Siswa', icon: UserCog, roles: TEACHER_ADMIN },
      { id: 'admin', label: 'Panel Admin RBAC', icon: Shield, roles: SUPER_OR_ADMIN },
      { id: 'log', label: 'Log Aktivitas', icon: Activity, roles: LEADERS },
      { id: 'backup', label: 'Backup & Restore', icon: Database, roles: TEACHER_ADMIN },
      { id: 'debug-users', label: 'Debug Pengguna', icon: ShieldAlert, roles: SUPER_OR_ADMIN },
      { id: 'panduan', label: 'Panduan & FAQ', icon: HelpCircle },
      { id: 'settings', label: 'Pengaturan & Kuota', icon: Settings },
    ],
  },
];

function MainApp() {
  const { showToast } = useToast();
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [allClasses, setAllClasses] = useState<SchoolClass[]>([]);
  const [activeClassId, setActiveClassId] = useState<string>(() => getInitialActiveClassId('cls-9a'));
  const [classUsers, setClassUsers] = useState<UserProfile[]>([]);
  const [stageConfig, setStageConfig] = useState<StageManagerConfig>(createDefaultStageConfig());
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [currentModule, setCurrentModule] = useState<string>(() => getInitialModule('dashboard'));
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [firestorePermIssue, setFirestorePermIssue] = useState(false);
  const [showRulesPreview, setShowRulesPreview] = useState(false);
  const [emailVerifiedState, setEmailVerifiedState] = useState<boolean>(true);
  const [syncState, setSyncState] = useState<QuotaHoldState>(() => getSyncHoldState());
  const [pendingOps, setPendingOps] = useState<PendingSyncOp[]>(() => getPendingSyncOps());
  const [showSyncModal, setShowSyncModal] = useState(false);
  const [manualSyncing, setManualSyncing] = useState(false);
  const [countdownNow, setCountdownNow] = useState(() => Date.now());
  const [navSearch, setNavSearch] = useState('');
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem('spppt-nav-groups-v2');
      if (saved) return JSON.parse(saved);
    } catch {
      // ignore
    }
    return {
      'Utama & Koordinasi': true,
      'Jadwal, Tugas & Presensi': true,
      'Penilaian 360° & Artistik': true,
      'Arsip & Tata Kelola Sistem': false,
    };
  });
  const [themePref, setThemePref] = useState<'system' | 'light' | 'dark'>(() => {
    try {
      const saved = localStorage.getItem('spppt-theme-v4');
      if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
    } catch {
      // ignore
    }
    return 'system';
  });

  const authAttemptRef = useRef(false);
  const navSearchRef = useRef<HTMLInputElement>(null);

  // Sync Tailwind .dark class with system/light/dark preference
  useEffect(() => {
    const applyTheme = () => {
      const prefersDark =
        typeof window !== 'undefined' &&
        window.matchMedia &&
        window.matchMedia('(prefers-color-scheme: dark)').matches;
      const isDark = themePref === 'dark' || (themePref === 'system' && prefersDark);
      document.documentElement.classList.toggle('dark', isDark);
    };

    applyTheme();
    try {
      localStorage.setItem('spppt-theme-v4', themePref);
    } catch {
      // ignore
    }

    if (themePref !== 'system' || typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = () => applyTheme();
    if (mq.addEventListener) {
      mq.addEventListener('change', handler);
      return () => mq.removeEventListener('change', handler);
    }
    mq.addListener(handler);
    return () => mq.removeListener(handler);
  }, [themePref]);

  const cycleTheme = useCallback(() => {
    setThemePref((prev) => (prev === 'system' ? 'light' : prev === 'light' ? 'dark' : 'system'));
  }, []);

  // Persist expanded sidebar groups and auto-expand the group containing the active module
  useEffect(() => {
    const activeGroup = NAV_GROUPS.find((g) => g.items.some((i) => i.id === currentModule))?.group;
    if (activeGroup) {
      setExpandedGroups((prev) => {
        if (prev[activeGroup]) return prev;
        const next = { ...prev, [activeGroup]: true };
        try {
          localStorage.setItem('spppt-nav-groups-v2', JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    }
  }, [currentModule]);

  const toggleGroup = (groupName: string) => {
    setExpandedGroups((prev) => {
      const next = { ...prev, [groupName]: !prev[groupName] };
      try {
        localStorage.setItem('spppt-nav-groups-v2', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  // Listen to Firebase Auth state
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (authAttemptRef.current) {
        return;
      }
      if (!fbUser) {
        setUser(null);
        setEmailVerifiedState(true);
        setFirestorePermIssue(false);
        setAuthReady(true);
        return;
      }
      setEmailVerifiedState(Boolean(fbUser.emailVerified));
      try {
        const profile = await loadUserProfile(fbUser);
        if (profile && profile.isActive) {
          let savedPortal: AuthPortal | null = null;
          try {
            const raw = localStorage.getItem(PORTAL_STORAGE_KEY);
            if (raw === 'Siswa' || raw === 'Guru' || raw === 'Admin') {
              savedPortal = raw;
            }
          } catch {
            // ignore
          }
          if (savedPortal && !isRoleAllowedInPortal(profile.role, savedPortal)) {
            await signOut(auth);
            try {
              localStorage.removeItem(PORTAL_STORAGE_KEY);
            } catch {
              // ignore
            }
            setUser(null);
            showToast(
              `Akses ditolak: akun ${profile.role} hanya dapat masuk di Dashboard ${getPortalForRole(profile.role)}.`,
              'error'
            );
            return;
          }
          try {
            localStorage.setItem(PORTAL_STORAGE_KEY, getPortalForRole(profile.role));
          } catch {
            // ignore
          }
          setUser(profile);
          if (TEACHER_ADMIN.includes(profile.role) && hasSavedActiveClassId()) {
            setActiveClassId(getInitialActiveClassId(profile.classId || 'cls-9a'));
          } else {
            setActiveClassId(profile.classId || 'cls-9a');
          }
        } else {
          if (profile && !profile.isActive) {
            await signOut(auth);
          }
          try {
            localStorage.removeItem(PORTAL_STORAGE_KEY);
          } catch {
            // ignore
          }
          setUser(null);
        }
      } catch (err) {
        console.warn('Auth profile sync:', err);
      } finally {
        setAuthReady(true);
      }
    });
    return () => unsub();
  }, [showToast]);

  const refreshClasses = useCallback(async () => {
    const now = new Date().toISOString();
    const buildSeedWithUserClass = (single?: SchoolClass | null): SchoolClass[] => {
      const seeds = SEED_CLASSES.map((c) => ({ ...c, createdAt: now, updatedAt: now }));
      if (single && !seeds.some((c) => c.id === single.id)) {
        return [single, ...seeds];
      }
      if (user?.classId && !seeds.some((c) => c.id === user.classId)) {
        return [
          {
            id: user.classId,
            name: 'Kelas Aktif',
            code: 'TEATER',
            troupeName: 'Produksi Teater SMPN 10',
            teacherId: '',
            academicYear: '2025/2026',
            isActive: true,
            createdAt: now,
            updatedAt: now,
          },
          ...seeds,
        ];
      }
      return seeds;
    };

    try {
      const list = await fetchClasses();
      setFirestorePermIssue(false);
      if (list.length > 0) {
        setAllClasses(list);
      } else {
        setAllClasses(buildSeedWithUserClass());
      }
    } catch (err) {
      if (!isQuotaOrTransientError(err)) {
        setFirestorePermIssue(true);
      }
      let single: SchoolClass | null = null;
      if (user?.classId) {
        try {
          single = await fetchSingleClass(user.classId);
        } catch {
          single = null;
        }
      }
      setAllClasses(buildSeedWithUserClass(single));
    }
  }, [user?.classId]);

  const refreshClassUsers = useCallback(async () => {
    if (!activeClassId) return;
    try {
      const users = await fetchClassUsers(activeClassId);
      setClassUsers(users);
      setFirestorePermIssue(false);
    } catch (err) {
      if (!isQuotaOrTransientError(err)) {
        setFirestorePermIssue(true);
      }
      setClassUsers((prev) => (prev.length === 0 && user ? [user] : prev));
    }
  }, [activeClassId, user?.uid]);

  // Load class list & directory when authenticated
  useEffect(() => {
    if (!user?.uid) return;
    refreshClasses();
  }, [user?.uid, refreshClasses]);

  // Reconcile Guru Pengampu classIds against real existing Firestore classes (9A-9F)
  useEffect(() => {
    if (!user || user.role !== 'Guru Pengampu') return;
    const emailLower = (user.email || '').toLowerCase();
    if (!BOOTSTRAP_TEACHERS[emailLower]) return;
    let active = true;
    reconcileTeacherClasses(user.uid, emailLower, user.classId, user.classIds, false)
      .then((res) => {
        if (!active) return;
        const curIds = user.classIds || [];
        const changed =
          res.classId !== user.classId ||
          res.classIds.length !== curIds.length ||
          res.classIds.some((id, idx) => curIds[idx] !== id);
        if (changed) {
          setUser((prev) =>
            prev ? { ...prev, classId: res.classId, classIds: res.classIds } : prev
          );
          if (
            res.classId &&
            (!hasSavedActiveClassId() || activeClassId === user.classId) &&
            res.classId !== user.classId
          ) {
            setActiveClassId(res.classId);
          }
          refreshClasses();
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user?.uid, user?.role, user?.email, refreshClasses]);

  useEffect(() => {
    if (!user?.uid || !activeClassId) return;
    refreshClassUsers();
    const unsubStage = subscribeStageConfig(activeClassId, setStageConfig);
    const unsubPulse = subscribeClassSyncPulse(activeClassId, user.uid);
    const unsubData = subscribeDataSync(['users', 'classes'], activeClassId, (col) => {
      if (col === 'users' || col === '*') refreshClassUsers();
      if (col === 'classes' || col === '*') refreshClasses();
    });
    return () => {
      unsubStage();
      unsubPulse();
      unsubData();
    };
  }, [user?.uid, activeClassId, refreshClassUsers, refreshClasses]);

  // Persistent Quota-Hold Auto-Sync Scheduler & Cross-Tab Sync
  useEffect(() => {
    const refreshHold = () => {
      setSyncState(getSyncHoldState());
      setPendingOps(getPendingSyncOps());
    };
    refreshHold();
    const unsubHold = subscribeSyncHoldState(refreshHold);
    const unsubScheduler = startAutoSyncScheduler((flushedCount) => {
      refreshHold();
      showToast(
        `${flushedCount} perubahan tertahan berhasil disinkronkan otomatis ke Firestore.`,
        'success'
      );
    });
    return () => {
      unsubHold();
      unsubScheduler();
    };
  }, [showToast]);

  // Countdown tick when quota hold or sync modal is visible
  useEffect(() => {
    if (!showSyncModal && !syncState.isHeld) return;
    const id = window.setInterval(
      () => setCountdownNow(Date.now()),
      showSyncModal ? 1000 : 30000
    );
    return () => window.clearInterval(id);
  }, [showSyncModal, syncState.isHeld]);

  // Real-time notifications (capped at 30 docs per user) — depends only on user?.uid to avoid listener churn
  useEffect(() => {
    if (!user?.uid) return;
    const unsubNotif = subscribeMyNotifications(user.uid, setNotifications);
    return () => unsubNotif();
  }, [user?.uid]);

  // Smart reminder scheduler (60-min throttle, delayed 6s on boot so it hits warm caches)
  useEffect(() => {
    if (!user || !activeClassId || classUsers.length === 0) return;
    const startupTimer = window.setTimeout(() => {
      runSmartRemindersIfDue(activeClassId, user, classUsers);
    }, 6000);
    const timer = window.setInterval(() => {
      runSmartRemindersIfDue(activeClassId, user, classUsers);
    }, 60 * 60 * 1000);
    return () => {
      window.clearTimeout(startupTimer);
      window.clearInterval(timer);
    };
  }, [user?.uid, user?.role, activeClassId, classUsers.length]);

  const visibleClasses: SchoolClass[] = useMemo(() => {
    const now = new Date().toISOString();
    const base =
      allClasses.length > 0
        ? allClasses
        : SEED_CLASSES.map((c) => ({ ...c, createdAt: now, updatedAt: now }));
    if (user?.role === 'Guru Pengampu') {
      const emailLower = (user.email || '').toLowerCase();
      const bootstrapTeacher = BOOTSTRAP_TEACHERS[emailLower];
      const assigned = new Set(user.classIds || []);
      const filtered = base.filter(
        (c) =>
          assigned.has(c.id) ||
          c.teacherId === user.uid ||
          (bootstrapTeacher ? isClassAssignedToSections(c, bootstrapTeacher.sections) : false)
      );
      if (filtered.length > 0) return filtered;
      if (bootstrapTeacher) {
        return SEED_CLASSES.filter((c) => isClassAssignedToSections(c, bootstrapTeacher.sections)).map(
          (c) => ({
            ...c,
            createdAt: now,
            updatedAt: now,
          })
        );
      }
    }
    return base;
  }, [allClasses, user?.role, user?.classIds, user?.uid, user?.email]);

  useEffect(() => {
    if (!user || allClasses.length === 0 || visibleClasses.length === 0) return;
    if (!visibleClasses.some((c) => c.id === activeClassId)) {
      setActiveClassId(visibleClasses[0].id);
    }
  }, [user, allClasses.length, visibleClasses, activeClassId]);

  useEffect(() => {
    if (!user || !activeClassId) return;
    if (TEACHER_ADMIN.includes(user.role)) {
      persistActiveClassId(activeClassId);
    }
  }, [user, activeClassId]);

  const activeClass: SchoolClass = useMemo(() => {
    const found = visibleClasses.find((c) => c.id === activeClassId);
    if (found) return found;
    if (visibleClasses.length > 0) return visibleClasses[0];
    const seed = SEED_CLASSES.find((c) => c.id === activeClassId) || SEED_CLASSES[0];
    const now = new Date().toISOString();
    return { ...seed, createdAt: now, updatedAt: now };
  }, [visibleClasses, activeClassId]);

  // Rolling local safety snapshots every 15 minutes (0 Firestore reads)
  useEffect(() => {
    if (!user || classUsers.length === 0) return;
    captureLocalSafetySnapshot({
      user,
      activeClass,
      classUsers,
      stageConfig,
      force: false,
    }).catch(() => {});
    const timer = window.setInterval(() => {
      captureLocalSafetySnapshot({
        user,
        activeClass,
        classUsers,
        stageConfig,
        force: false,
      }).catch(() => {});
    }, 15 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [user, activeClass, classUsers, stageConfig, syncState.isHeld]);

  const unreadCount = useMemo(() => notifications.filter((n) => !n.read).length, [notifications]);
  const currentStageMeta = useMemo(
    () => STAGES.find((s) => s.key === stageConfig.currentStage) || STAGES[1],
    [stageConfig.currentStage]
  );

  const resetCountdownText = useMemo(() => {
    if (!syncState.nextResetAt) return 'Menunggu jendela sinkronisasi berikutnya';
    const diffMs = Date.parse(syncState.nextResetAt) - countdownNow;
    if (diffMs <= 0) return 'Siap dilanjutkan otomatis';
    const hrs = Math.floor(diffMs / 3600000);
    const mins = Math.floor((diffMs % 3600000) / 60000);
    const secs = Math.floor((diffMs % 60000) / 1000);
    return `${hrs}j ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}d`;
  }, [syncState.nextResetAt, countdownNow]);

  const handleManualFlush = async () => {
    setManualSyncing(true);
    try {
      const res = await flushPendingSyncQueue(true);
      setSyncState(getSyncHoldState());
      setPendingOps(getPendingSyncOps());
      if (res.flushed > 0 && res.remaining === 0) {
        showToast(`Semua ${res.flushed} antrean berhasil disinkronkan ke server!`, 'success');
      } else if (res.flushed > 0) {
        showToast(
          `${res.flushed} item terkirim, ${res.remaining} item masih ditahan menunggu reset kuota.`,
          'info'
        );
      } else if (res.heldByQuota) {
        showToast(
          'Kuota Firestore masih penuh atau perangkat offline. Data tetap aman di antrean lokal.',
          'warning'
        );
      } else {
        showToast('Semua data sudah tersinkron dengan server.', 'success');
      }
    } finally {
      setManualSyncing(false);
    }
  };

  const allowedModules = useMemo(() => {
    if (!user) return new Set<string>(['dashboard']);
    const allowed = new Set<string>();
    NAV_GROUPS.forEach((grp) => {
      grp.items.forEach((item) => {
        if (!item.roles || item.roles.includes(user.role)) {
          allowed.add(item.id);
        }
      });
    });
    return allowed;
  }, [user]);

  useEffect(() => {
    if (!user || !allowedModules.has(currentModule)) return;
    persistActiveModule(currentModule);
  }, [user, allowedModules, currentModule]);

  useEffect(() => {
    const onHashChange = () => {
      const mod = parseModuleFromHash();
      if (mod && allowedModules.has(mod)) {
        setCurrentModule(mod);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [allowedModules]);

  useEffect(() => {
    if (user && !allowedModules.has(currentModule)) {
      setCurrentModule('dashboard');
    }
  }, [user, allowedModules, currentModule]);

  const handleLogout = async () => {
    if (user) {
      await recordAuditLog({ user, action: 'LOGOUT', targetType: 'auth', details: 'Logout dari aplikasi' });
    }
    try {
      localStorage.removeItem(PORTAL_STORAGE_KEY);
    } catch {
      // ignore
    }
    clearPersistedNavigation();
    await signOut(auth);
    setUser(null);
    setCurrentModule('dashboard');
    showToast('Anda telah keluar dari sistem.', 'info');
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-theater-weave flex items-center justify-center p-6">
        <div className="text-center space-y-3 bg-slate-900/80 border border-slate-800 px-8 py-7 rounded-2xl backdrop-blur-md">
          <RefreshCw className="w-7 h-7 text-amber-400 animate-spin mx-auto" />
          <p className="text-sm font-semibold text-white">Menghubungkan ke SP-PPT Samarinda...</p>
          <p className="text-xs text-slate-400">Sinkronisasi akun & cache lokal Firebase</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        themePreference={themePref}
        onCycleTheme={cycleTheme}
        onAuthAttemptChange={(inProgress) => {
          authAttemptRef.current = inProgress;
        }}
        onAuthenticated={(profile, portal) => {
          setUser(profile);
          setActiveClassId(profile.classId || 'cls-9a');
          setCurrentModule('dashboard');
          recordAuditLog({
            user: profile,
            action: 'LOGIN',
            targetType: 'auth',
            details: `Login di Dashboard ${portal} sebagai ${profile.role}`,
          });
        }}
      />
    );
  }

  const activePortal = getPortalForRole(user.role);
  const canSwitchClass = TEACHER_ADMIN.includes(user.role);
  const normalizedNavQuery = navSearch.trim().toLowerCase();
  const themeLabel =
    themePref === 'system' ? 'Otomatis' : themePref === 'dark' ? 'Gelap' : 'Terang';

  return (
    <div className="min-h-screen bg-app-weave text-slate-900 dark:text-slate-100 flex">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[1px] lg:hidden no-print"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`no-print fixed lg:sticky top-0 inset-y-0 left-0 z-50 w-72 h-screen bg-white/95 dark:bg-slate-950/95 backdrop-blur-md border-r border-slate-200 dark:border-slate-800/80 flex flex-col transition-transform duration-200 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <img src={SCHOOL_LOGO_URL} alt="SMPN 10" className="w-8 h-8 object-contain shrink-0 rounded-lg bg-white p-0.5 border border-slate-200 dark:border-slate-700" />
            <img src={MAPEL_LOGO_URL} alt="Seni Budaya" className="w-8 h-8 object-contain shrink-0 rounded-lg bg-white p-0.5 border border-slate-200 dark:border-slate-700" />
            <div className="min-w-0">
              <h1 className="text-sm font-extrabold tracking-tight text-slate-900 dark:text-white truncate font-display">
                SP-PPT SAMARINDA
              </h1>
              <p className="text-[10px] text-amber-600 dark:text-amber-400 font-semibold truncate">
                Proyek Produksi Teater 360°
              </p>
              <p className="text-[9px] text-slate-500 dark:text-slate-400 truncate">
                SMP Negeri 10 Samarinda
              </p>
            </div>
          </div>
          <button onClick={() => setSidebarOpen(false)} aria-label="Tutup menu" className="lg:hidden min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-900">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Class Switcher for Teachers/Admins */}
        <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
          <div className="flex items-center justify-between text-[10px] text-slate-500 uppercase tracking-wider mb-1">
            <span>Kelas Aktif</span>
            <span className="font-mono text-amber-500">{activeClass.code}</span>
          </div>
          {canSwitchClass ? (
            <select
              value={activeClass.id}
              onChange={(e) => setActiveClassId(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold"
            >
              {visibleClasses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} · {c.troupeName}
                </option>
              ))}
            </select>
          ) : (
            <p className="text-xs font-bold text-slate-800 dark:text-slate-200 truncate">
              {activeClass.name} · {activeClass.troupeName}
            </p>
          )}
        </div>

        {/* Quick Menu Search */}
        <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={navSearchRef}
              type="text"
              value={navSearch}
              onChange={(e) => setNavSearch(e.target.value)}
              placeholder="Cari menu cepat..."
              aria-label="Cari menu navigasi"
              className="w-full min-h-[38px] pl-8 pr-8 py-1.5 rounded-xl bg-slate-100/80 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-amber-500"
            />
            {navSearch && (
              <button
                type="button"
                onClick={() => setNavSearch('')}
                aria-label="Hapus pencarian menu"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Collapsible Navigation Groups */}
        <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-2.5">
          {(() => {
            let totalVisibleMatches = 0;
            const groupNodes = NAV_GROUPS.map((grp) => {
              const roleAllowed = grp.items.filter((item) => !item.roles || item.roles.includes(user.role));
              const visibleItems = normalizedNavQuery
                ? roleAllowed.filter(
                    (item) =>
                      item.label.toLowerCase().includes(normalizedNavQuery) ||
                      grp.group.toLowerCase().includes(normalizedNavQuery)
                  )
                : roleAllowed;
              if (visibleItems.length === 0) return null;
              totalVisibleMatches += visibleItems.length;

              const hasActiveItem = visibleItems.some((i) => i.id === currentModule);
              const isExpanded = normalizedNavQuery ? true : Boolean(expandedGroups[grp.group] || hasActiveItem);

              return (
                <div key={grp.group} className="pb-1 border-b border-slate-100 dark:border-slate-800/60 last:border-b-0">
                  <button
                    type="button"
                    onClick={() => toggleGroup(grp.group)}
                    aria-expanded={isExpanded}
                    className="w-full px-2.5 py-2 flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-lg transition-colors"
                  >
                    <span className="truncate">{grp.group}</span>
                    <span className="flex items-center gap-1.5 shrink-0">
                      {!isExpanded && (
                        <span className="text-[10px] font-mono text-slate-400 tabular-nums">
                          {visibleItems.length}
                        </span>
                      )}
                      {isExpanded ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                    </span>
                  </button>

                  {isExpanded && (
                    <div className="space-y-0.5 mt-0.5 pb-1.5">
                      {visibleItems.map((item) => {
                        const Icon = item.icon;
                        const active = currentModule === item.id;
                        return (
                          <button
                            key={item.id}
                            onClick={() => {
                              setCurrentModule(item.id);
                              setSidebarOpen(false);
                            }}
                            className={`w-full min-h-[40px] flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl text-xs font-medium transition ${
                              active
                                ? 'bg-amber-400 text-slate-950 font-bold shadow-sm'
                                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-900'
                            }`}
                          >
                            <span className="flex items-center gap-2.5 min-w-0">
                              <Icon className="w-4 h-4 shrink-0" />
                              <span className="truncate">{item.label}</span>
                            </span>
                            {item.id === 'notifikasi' && unreadCount > 0 && (
                              <span
                                className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono font-bold tabular-nums ${
                                  active ? 'bg-slate-950 text-amber-400' : 'bg-rose-600 text-white'
                                }`}
                              >
                                {unreadCount}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            });

            if (totalVisibleMatches === 0) {
              return (
                <div className="py-8 px-3 text-center space-y-2">
                  <p className="text-xs text-slate-500">Menu &ldquo;{navSearch}&rdquo; tidak ditemukan.</p>
                  <button
                    type="button"
                    onClick={() => setNavSearch('')}
                    className="text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline"
                  >
                    Tampilkan semua menu
                  </button>
                </div>
              );
            }
            return groupNodes;
          })()}
        </nav>

        {/* User Footer */}
        <div className="p-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-xs font-bold text-amber-600 dark:text-amber-400 shrink-0 overflow-hidden">
              {user.photoUrl ? (
                <img src={user.photoUrl} alt={user.name} className="w-full h-full object-cover" />
              ) : (
                user.name.slice(0, 2).toUpperCase()
              )}
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-900 dark:text-white truncate">{user.name}</p>
              <p className="text-[10px] text-amber-600 dark:text-amber-400 font-semibold truncate">{user.role}</p>
            </div>
          </div>
          <button
            onClick={handleLogout}
            title="Keluar"
            className="p-2 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 transition"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="no-print sticky top-0 z-30 h-14 bg-white/90 dark:bg-slate-950/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-3 sm:px-6 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              onClick={() => setSidebarOpen(true)}
              aria-label="Buka menu navigasi"
              className="lg:hidden min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-900 shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                <span className="font-bold text-slate-900 dark:text-white">Dashboard {activePortal}</span>
                {' · '}
                <span className="font-bold text-amber-600 dark:text-amber-400">
                  {currentStageMeta.label} ({currentStageMeta.weight}%)
                </span>{' '}
                · {activeClass.name}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              onClick={() => setShowSyncModal(true)}
              title="Status Auto-Sync & Antrean Kuota"
              className={`min-h-[40px] inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-semibold transition whitespace-nowrap shrink-0 ${
                syncState.isHeld || syncState.pendingCount > 0
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  : syncState.isSyncing
                  ? 'border-blue-500/40 bg-blue-500/10 text-blue-600 dark:text-blue-300'
                  : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              }`}
            >
              {syncState.isSyncing ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : syncState.isHeld || syncState.pendingCount > 0 ? (
                <CloudOff className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Cloud className="w-3.5 h-3.5 shrink-0" />
              )}
              <span className="hidden md:inline">
                {syncState.isSyncing
                  ? 'Menyinkron...'
                  : syncState.pendingCount > 0
                  ? `Ditahan (${syncState.pendingCount})`
                  : 'Auto-Sync'}
              </span>
            </button>

            <button
              onClick={cycleTheme}
              title={`Tema: ${themeLabel} (klik untuk ubah: Otomatis → Terang → Gelap)`}
              aria-label={`Ubah tema tampilan, saat ini ${themeLabel}`}
              className="min-h-[40px] min-w-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-900 transition inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0"
            >
              {themePref === 'system' ? (
                <Monitor className="w-4 h-4 text-amber-500 shrink-0" />
              ) : themePref === 'dark' ? (
                <Moon className="w-4 h-4 text-amber-400 shrink-0" />
              ) : (
                <Sun className="w-4 h-4 text-amber-500 shrink-0" />
              )}
              <span className="hidden sm:inline">{themeLabel}</span>
            </button>

            <button
              onClick={() => setCurrentModule('notifikasi')}
              className="relative min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-900 transition shrink-0"
              title="Pusat Notifikasi"
              aria-label="Pusat Notifikasi"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-md bg-rose-600 text-white text-[10px] font-mono font-bold flex items-center justify-center tabular-nums">
                  {unreadCount}
                </span>
              )}
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 pb-24 lg:pb-8 max-w-7xl w-full mx-auto space-y-5">
          {(!emailVerifiedState && BOOTSTRAP_SUPER_ADMINS.includes((user.email || '').toLowerCase())) && (
            <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
                <div className="text-xs">
                  <p className="font-bold text-slate-900 dark:text-white">
                    Email Admin Belum Terverifikasi (emailVerified: false)
                  </p>
                  <p className="text-slate-600 dark:text-slate-300 mt-0.5">
                    Anda masuk menggunakan kata sandi dengan email belum terverifikasi. Untuk mengaktifkan hak penuh Super Admin & aturan Firestore, masuk dengan tombol Google atau verifikasi email Anda.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  onClick={async () => {
                    if (!auth.currentUser) return;
                    try {
                      await sendEmailVerification(auth.currentUser);
                      showToast('Link verifikasi dikirim ke inbox email Anda.', 'success');
                    } catch {
                      showToast('Gagal mengirim email verifikasi. Coba beberapa saat lagi.', 'error');
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg border border-amber-500/50 text-xs font-semibold hover:bg-amber-500/20"
                >
                  Kirim Verifikasi Email
                </button>
                <button
                  onClick={async () => {
                    try {
                      const cred = await signInWithPopup(auth, googleProvider);
                      setEmailVerifiedState(Boolean(cred.user.emailVerified));
                      const p = await loadUserProfile(cred.user);
                      if (p) setUser(p);
                      await refreshClasses();
                      await refreshClassUsers();
                      showToast('Berhasil sinkronisasi via Google Sign-In!', 'success');
                    } catch {
                      showToast('Login Google dibatalkan atau domain belum diizinkan di Firebase Console.', 'warning');
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold"
                >
                  Masuk dengan Google
                </button>
              </div>
            </div>
          )}

          {firestorePermIssue && (
            <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  <ShieldAlert className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
                  <div className="text-xs">
                    <p className="font-bold text-slate-900 dark:text-white">
                      Izin Query Firestore Tertahan di Proyek Eksternal
                    </p>
                    <p className="text-slate-600 dark:text-slate-300 mt-0.5">
                      Database <span className="font-mono">penilaian-proyek-teater-siswa</span> menolak pembacaan daftar kelas/siswa. Klik <strong>Salin Rules</strong>, lalu tempel &amp; <em>Publish</em> di database <span className="font-mono">ai-studio-1a83ebcc-13c3-408b-8307-8e6a22c3f501</span>.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(firestoreRulesText);
                        showToast('Isi firestore.rules berhasil disalin ke clipboard!', 'success');
                      } catch {
                        setShowRulesPreview(true);
                        showToast('Pilih & salin aturan dari kotak di bawah.', 'info');
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold inline-flex items-center gap-1"
                  >
                    <Copy className="w-3.5 h-3.5" /> Salin Rules
                  </button>
                  <button
                    onClick={() => setShowRulesPreview((v) => !v)}
                    className="px-3 py-1.5 rounded-lg border border-rose-500/40 text-xs font-semibold"
                  >
                    {showRulesPreview ? 'Tutup Rules' : 'Lihat Rules'}
                  </button>
                  <a
                    href="https://console.firebase.google.com/project/penilaian-proyek-teater-siswa/firestore/databases/ai-studio-1a83ebcc-13c3-408b-8307-8e6a22c3f501/rules"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold inline-flex items-center gap-1"
                  >
                    Buka Console <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                  <button
                    onClick={async () => {
                      await refreshClasses();
                      await refreshClassUsers();
                      showToast('Mencoba menyinkronkan ulang Firestore...', 'info');
                    }}
                    className="px-3 py-1.5 rounded-lg border border-rose-500/40 text-xs font-semibold"
                  >
                    Coba Lagi
                  </button>
                </div>
              </div>
              {showRulesPreview && (
                <textarea
                  readOnly
                  value={firestoreRulesText}
                  onFocus={(e) => e.target.select()}
                  rows={8}
                  className="w-full p-3 rounded-xl bg-slate-950 text-slate-200 font-mono text-[11px] border border-slate-800"
                />
              )}
            </div>
          )}

          {currentModule === 'dashboard' && (
            <DashboardModule
              user={user}
              activeClass={activeClass}
              classUsers={classUsers}
              stageConfig={stageConfig}
              allClasses={visibleClasses}
              onNavigate={setCurrentModule}
              onSelectClass={setActiveClassId}
            />
          )}

          {(currentModule === 'informasi' || currentModule === 'broadcast') && (
            <InformationModule
              user={user}
              classId={activeClass.id}
              classUsers={classUsers}
              currentStage={stageConfig.currentStage}
              allClasses={visibleClasses}
              mode={currentModule === 'broadcast' ? 'broadcast' : 'info'}
            />
          )}

          {currentModule === 'notifikasi' && (
            <NotificationPage notifications={notifications} onNavigate={setCurrentModule} />
          )}

          {currentModule === 'absensi' && (
            <AttendanceModule
              user={user}
              classId={activeClass.id}
              classUsers={classUsers}
              currentStage={stageConfig.currentStage}
            />
          )}

          {currentModule === 'statistik-absen' && (
            <AttendanceStatsModule
              user={user}
              classId={activeClass.id}
              classUsers={classUsers}
              currentStage={stageConfig.currentStage}
            />
          )}

          {currentModule === 'jadwal' && (
            <ScheduleModule
              user={user}
              classId={activeClass.id}
              classUsers={classUsers}
              currentStage={stageConfig.currentStage}
              allClasses={visibleClasses}
            />
          )}

          {currentModule === 'timeline-produksi' && (
            <MasterTimelineModule
              user={user}
              activeClass={activeClass}
              classUsers={classUsers}
              currentStage={stageConfig.currentStage}
              allClasses={visibleClasses}
            />
          )}

          {currentModule === 'jadwal-divisi' && (
            <DivisionScheduleModule
              user={user}
              activeClass={activeClass}
              classUsers={classUsers}
              currentStage={stageConfig.currentStage}
              allClasses={visibleClasses}
            />
          )}

          {currentModule === 'tugas' && (
            <DeadlineModule
              user={user}
              classId={activeClass.id}
              classUsers={classUsers}
              currentStage={stageConfig.currentStage}
              onNavigate={setCurrentModule}
            />
          )}

          {currentModule === 'template-hub' && (
            <TemplateHubModule
              user={user}
              classId={activeClass.id}
              classUsers={classUsers}
              currentStage={stageConfig.currentStage}
              allClasses={visibleClasses}
              onNavigate={setCurrentModule}
            />
          )}

          {currentModule === 'penilaian' && (
            <AssessmentModule
              user={user}
              activeClass={activeClass}
              classUsers={classUsers}
              stageConfig={stageConfig}
            />
          )}

          {currentModule === 'nilai-saya' && (
            <MyGradeModule
              user={user}
              activeClass={activeClass}
              classUsers={classUsers}
              stageConfig={stageConfig}
              onNavigate={setCurrentModule}
            />
          )}

          {currentModule === 'moderasi' && (
            <ModerationModule
              user={user}
              activeClass={activeClass}
              classUsers={classUsers}
              stageConfig={stageConfig}
            />
          )}

          {currentModule === 'rekap' && (
            <GradeRecapModule
              user={user}
              activeClass={activeClass}
              classUsers={classUsers}
              stageConfig={stageConfig}
            />
          )}

          {(currentModule === 'stages' || currentModule === 'jadwal-penilaian') && (
            <StageManagerModule
              user={user}
              activeClass={activeClass}
              classUsers={classUsers}
              stageConfig={stageConfig}
              mode={currentModule === 'jadwal-penilaian' ? 'assessment-schedule' : 'stages'}
            />
          )}

          {currentModule === 'kas' && (
            <KasModule user={user} classId={activeClass.id} classUsers={classUsers} classNameLabel={activeClass.name} />
          )}

          {currentModule === 'rab' && (
            <RABModule user={user} classId={activeClass.id} classUsers={classUsers} classNameLabel={activeClass.name} />
          )}

          {currentModule === 'properti' && (
            <PropertyModule user={user} classId={activeClass.id} classUsers={classUsers} />
          )}

          {currentModule === 'musik' && (
            <MusicCueModule user={user} classId={activeClass.id} classUsers={classUsers} />
          )}

          {currentModule === 'facechart' && (
            <FaceChartModule user={user} classId={activeClass.id} classUsers={classUsers} />
          )}

          {currentModule === 'kostum' && (
            <CostumeModule user={user} classId={activeClass.id} classUsers={classUsers} />
          )}

          {currentModule === 'booking' && (
            <BookingModule user={user} classId={activeClass.id} classUsers={classUsers} />
          )}

          {currentModule === 'studio' && (
            <StudioModule user={user} classId={activeClass.id} classUsers={classUsers} />
          )}

          {currentModule === 'jadwal-konten' && (
            <ContentScheduleModule
              user={user}
              activeClass={activeClass}
              classUsers={classUsers}
              currentStage={stageConfig.currentStage}
              allClasses={visibleClasses}
            />
          )}

          {currentModule === 'timeline-sutradara' && (
            <DirectorTimelineModule
              user={user}
              activeClass={activeClass}
              classUsers={classUsers}
              currentStage={stageConfig.currentStage}
              allClasses={visibleClasses}
            />
          )}

          {currentModule === 'koordinasi-lintas' && (
            <InterClassCoordModule
              user={user}
              activeClass={activeClass}
              classUsers={classUsers}
              currentStage={stageConfig.currentStage}
              allClasses={visibleClasses}
            />
          )}

          {currentModule === 'struktur' && (
            <StructureModule
              user={user}
              activeClass={activeClass}
              classUsers={classUsers}
              allClasses={visibleClasses}
              onRefreshClasses={refreshClasses}
              onRefreshClassUsers={refreshClassUsers}
              onSelectClass={setActiveClassId}
              onUserUpdated={(p) => setUser((prev) => (prev ? { ...prev, ...p } : prev))}
            />
          )}

          {currentModule === 'notulensi' && (
            <NotulensiModule
              user={user}
              activeClass={activeClass}
              classUsers={classUsers}
              allClasses={visibleClasses}
              onRefreshClasses={refreshClasses}
              onRefreshClassUsers={refreshClassUsers}
              onSelectClass={setActiveClassId}
              onUserUpdated={(p) => setUser((prev) => (prev ? { ...prev, ...p } : prev))}
            />
          )}

          {currentModule === 'dokumen' && (
            <DocumentModule
              user={user}
              activeClass={activeClass}
              classUsers={classUsers}
              allClasses={visibleClasses}
              onRefreshClasses={refreshClasses}
              onRefreshClassUsers={refreshClassUsers}
              onSelectClass={setActiveClassId}
              onUserUpdated={(p) => setUser((prev) => (prev ? { ...prev, ...p } : prev))}
            />
          )}

          {currentModule === 'aduan' && (
            <ComplaintModule
              user={user}
              activeClass={activeClass}
              classUsers={classUsers}
              allClasses={visibleClasses}
              onRefreshClasses={refreshClasses}
              onRefreshClassUsers={refreshClassUsers}
              onSelectClass={setActiveClassId}
              onUserUpdated={(p) => setUser((prev) => (prev ? { ...prev, ...p } : prev))}
            />
          )}

          {currentModule === 'kalender' && (
            <ActivityCalendarModule
              user={user}
              activeClass={activeClass}
              classUsers={classUsers}
              allClasses={visibleClasses}
              onRefreshClasses={refreshClasses}
              onRefreshClassUsers={refreshClassUsers}
              onSelectClass={setActiveClassId}
              onUserUpdated={(p) => setUser((prev) => (prev ? { ...prev, ...p } : prev))}
            />
          )}

          {currentModule === 'log' && (
            <ActivityLogModule
              user={user}
              activeClass={activeClass}
              classUsers={classUsers}
              allClasses={visibleClasses}
              onRefreshClasses={refreshClasses}
              onRefreshClassUsers={refreshClassUsers}
              onSelectClass={setActiveClassId}
              onUserUpdated={(p) => setUser((prev) => (prev ? { ...prev, ...p } : prev))}
            />
          )}

          {currentModule === 'backup' && (
            <BackupModule
              user={user}
              activeClass={activeClass}
              classUsers={classUsers}
              allClasses={visibleClasses}
              onRefreshClasses={refreshClasses}
              onRefreshClassUsers={refreshClassUsers}
              onSelectClass={setActiveClassId}
              onUserUpdated={(p) => setUser((prev) => (prev ? { ...prev, ...p } : prev))}
            />
          )}

          {currentModule === 'kelola-kelas' && (
            <ManageClassModule
              user={user}
              activeClass={activeClass}
              classUsers={classUsers}
              allClasses={visibleClasses}
              onRefreshClasses={refreshClasses}
              onRefreshClassUsers={refreshClassUsers}
              onSelectClass={setActiveClassId}
              onUserUpdated={(p) => setUser((prev) => (prev ? { ...prev, ...p } : prev))}
            />
          )}

          {(currentModule === 'kelola-siswa' || currentModule === 'admin' || currentModule === 'debug-users') && (
            <ManageUsersModule
              user={user}
              activeClass={activeClass}
              classUsers={classUsers}
              allClasses={visibleClasses}
              onRefreshClasses={refreshClasses}
              onRefreshClassUsers={refreshClassUsers}
              onSelectClass={setActiveClassId}
              onUserUpdated={(p) => setUser((prev) => (prev ? { ...prev, ...p } : prev))}
              mode={currentModule === 'admin' ? 'admin' : currentModule === 'debug-users' ? 'debug' : 'students'}
            />
          )}

          {currentModule === 'settings' && (
            <SettingsModule
              user={user}
              activeClass={activeClass}
              classUsers={classUsers}
              allClasses={visibleClasses}
              onRefreshClasses={refreshClasses}
              onRefreshClassUsers={refreshClassUsers}
              onSelectClass={setActiveClassId}
              onUserUpdated={(p) => setUser((prev) => (prev ? { ...prev, ...p } : prev))}
            />
          )}

          {currentModule === 'panduan' && <GuideModule />}
        </main>
      </div>

      {/* Mobile Bottom Quick-Nav Bar (<= 15% sticky height, >= 44px touch targets) */}
      <nav
        aria-label="Navigasi Cepat Seluler"
        className="no-print lg:hidden fixed bottom-0 inset-x-0 z-30 h-14 bg-white/95 dark:bg-slate-950/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 px-1.5 grid grid-cols-5 items-center"
      >
        {[
          { id: 'dashboard', label: 'Beranda', icon: Layers },
          { id: 'tugas', label: 'Tugas', icon: CheckSquare },
          { id: 'penilaian', label: 'Nilai 360°', icon: Award },
          {
            id: canSwitchClass ? 'rekap' : 'nilai-saya',
            label: canSwitchClass ? 'Rekap' : 'Rapor',
            icon: FileText,
          },
        ].map((item) => {
          const Icon = item.icon;
          const active = currentModule === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setCurrentModule(item.id)}
              className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 rounded-xl text-[10px] font-semibold transition-colors ${
                active
                  ? 'text-amber-600 dark:text-amber-400 font-bold'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate max-w-full">{item.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setSidebarOpen(true)}
          className="min-h-[44px] flex flex-col items-center justify-center gap-0.5 rounded-xl text-[10px] font-semibold text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
        >
          <Menu className="w-4 h-4 shrink-0" />
          <span>Menu</span>
        </button>
      </nav>

      <div className="no-print">
        <FloatingQuickDock
          user={user}
          activeClass={activeClass}
          classUsers={classUsers}
          onNavigate={setCurrentModule}
          onRefreshClassUsers={refreshClassUsers}
          onUserUpdated={(p) => setUser((prev) => (prev ? { ...prev, ...p } : prev))}
        />
      </div>

      {/* Sync & Quota-Hold Queue Modal */}
      {showSyncModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                {syncState.isHeld || pendingOps.length > 0 ? (
                  <CloudOff className="w-5 h-5 text-amber-500" />
                ) : (
                  <CheckCircle2 className="w-5 h-5 text-emerald-500" />
                )}
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                    Sinkronisasi Otomatis &amp; Antrean Kuota
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    SP-PPT · Sistem Penilaian Proyek Produksi Teater
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowSyncModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div
                className={`p-3.5 rounded-xl border ${
                  syncState.isHeld || pendingOps.length > 0
                    ? 'bg-amber-500/10 border-amber-500/35 text-amber-800 dark:text-amber-200'
                    : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2 font-bold">
                  <span>
                    {syncState.pendingCount > 0
                      ? syncState.reason === 'QUOTA_EXHAUSTED'
                        ? `Kuota Harian Penuh — ${syncState.pendingCount} Perubahan Ditahan Aman`
                        : `Koneksi Terputus / Tertunda — ${syncState.pendingCount} Perubahan Menunggu`
                      : 'Semua Perubahan Siswa & Guru Tersinkron'}
                  </span>
                  <span className="font-mono text-[11px]">{pendingOps.length} antrean</span>
                </div>
                <p className="mt-1 opacity-90 leading-relaxed">
                  {syncState.pendingCount > 0
                    ? 'Setiap nilai, presensi, aduan, dan catatan tetap tersimpan di perangkat Anda. Sistem akan mengirimkannya otomatis secara berurutan begitu kuota harian Firestore direset.'
                    : 'Aktivitas siswa dan guru di kelas aktif tersinkron otomatis lintas tab dan perangkat dengan mode hemat kuota.'}
                </p>
                {syncState.pendingCount > 0 && (
                  <div className="mt-2 pt-2 border-t border-amber-500/20 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="inline-flex items-center gap-1 font-semibold">
                      <Clock className="w-3.5 h-3.5" />
                      Estimasi Lanjut Otomatis: <span className="font-mono">{resetCountdownText}</span>
                    </span>
                    {syncState.nextResetAt && (
                      <span className="opacity-80">
                        Reset: {new Date(syncState.nextResetAt).toLocaleString('id-ID')}
                      </span>
                    )}
                  </div>
                )}
              </div>

              {pendingOps.length > 0 && (
                <div className="space-y-2">
                  <p className="font-bold text-slate-700 dark:text-slate-300">
                    Daftar Perubahan dalam Antrean Lokal ({pendingOps.length})
                  </p>
                  <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800">
                    {pendingOps.slice(0, 15).map((op) => (
                      <div key={op.id} className="px-3 py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 dark:text-white truncate">
                            {op.opType} · {op.collectionName}
                          </p>
                          <p className="text-[10px] text-slate-500 truncate">
                            ID: {op.docId} · {new Date(op.createdAt).toLocaleTimeString('id-ID')}
                          </p>
                        </div>
                        <span className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-600 dark:text-amber-300 text-[10px] font-bold shrink-0">
                          {op.status === 'HELD_QUOTA' ? 'Ditahan Kuota' : 'Menunggu'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={async () => {
                      await captureLocalSafetySnapshot({
                        user,
                        activeClass,
                        classUsers,
                        stageConfig,
                        force: true,
                      });
                      showToast('Snapshot cadangan lokal kelas aktif disimpan.', 'success');
                    }}
                    className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
                  >
                    <Database className="w-3.5 h-3.5 text-emerald-500" />
                    <span>Simpan Snapshot</span>
                  </button>
                  {canSwitchClass && (
                    <button
                      onClick={() => {
                        setShowSyncModal(false);
                        setCurrentModule('backup');
                      }}
                      className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      Buka Backup &amp; Restore
                    </button>
                  )}
                </div>

                <button
                  onClick={handleManualFlush}
                  disabled={manualSyncing}
                  className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-bold inline-flex items-center gap-1.5"
                >
                  <UploadCloud className="w-3.5 h-3.5" />
                  <span>{manualSyncing ? 'Menyinkronkan...' : 'Coba Sinkron Sekarang'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <MainApp />
      </ToastProvider>
    </ErrorBoundary>
  );
}
