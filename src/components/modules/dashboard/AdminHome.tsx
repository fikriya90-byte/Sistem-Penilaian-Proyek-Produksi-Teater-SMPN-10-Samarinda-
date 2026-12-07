import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Cloud,
  CloudOff,
  Database,
  HardDriveDownload,
  RefreshCw,
  Shield,
  ShieldAlert,
  UserCog,
  Users,
} from 'lucide-react';
import { STAGES } from '../../../constants';
import {
  AssessmentItem,
  DeadlineItem,
  DeadlineSubmission,
  ProductionStage,
  SchoolClass,
  StageManagerConfig,
  UserProfile,
} from '../../../types';
import { QuotaStats } from '../../../services/quotaManager';
import {
  getSyncHoldState,
  QuotaHoldState,
  subscribeSyncHoldState,
} from '../../../services/syncQueueService';
import {
  captureLocalSafetySnapshot,
  listLocalSafetySnapshots,
  LocalSafetySnapshot,
} from '../../../services/backupService';
import { useToast } from '../../Toast';
import { EmptyState, StageStepper } from '../../ui/WorkspacePrimitives';

interface AdminHomeProps {
  user: UserProfile;
  activeClass: SchoolClass;
  classUsers: UserProfile[];
  stageConfig: StageManagerConfig;
  allClasses: SchoolClass[];
  assessments: AssessmentItem[];
  deadlines: DeadlineItem[];
  submissions: DeadlineSubmission[];
  quota: QuotaStats;
  loading: boolean;
  onRefresh: () => void;
  onNavigate: (moduleId: string) => void;
  onSelectClass: (classId: string) => void;
}

export function AdminHome({
  user,
  activeClass,
  classUsers,
  stageConfig,
  allClasses,
  assessments,
  deadlines,
  submissions,
  quota,
  loading,
  onRefresh,
  onNavigate,
  onSelectClass,
}: AdminHomeProps) {
  const { showToast } = useToast();
  const [holdState, setHoldState] = useState<QuotaHoldState>(() => getSyncHoldState());
  const [snapshots, setSnapshots] = useState<LocalSafetySnapshot[]>(() => listLocalSafetySnapshots());
  const [creatingSnap, setCreatingSnap] = useState(false);

  useEffect(() => {
    const sync = () => setHoldState(getSyncHoldState());
    sync();
    return subscribeSyncHoldState(sync);
  }, []);

  const currentStageMeta = STAGES.find((s) => s.key === stageConfig.currentStage) || STAGES[1];

  const rbacCounts = useMemo(() => {
    let siswa = 0;
    let guru = 0;
    let admin = 0;
    let missingWa = 0;
    let missingPhoto = 0;

    classUsers.forEach((u) => {
      if (['Super Admin', 'Admin'].includes(u.role)) admin++;
      else if (u.role === 'Guru Pengampu') guru++;
      else siswa++;

      if (u.role === 'Guru Pengampu' && !u.phone) missingWa++;
      if (!u.photoUrl) missingPhoto++;
    });

    return { siswa, guru, admin, missingWa, missingPhoto };
  }, [classUsers]);

  const activeClassesCount = useMemo(
    () => allClasses.filter((c) => c.isActive !== false).length,
    [allClasses]
  );

  const stageAssessmentCounts = useMemo(() => {
    const counts: Partial<Record<ProductionStage, number>> = {};
    STAGES.forEach((st) => {
      counts[st.key] = assessments.filter((a) => a.stage === st.key).length;
    });
    return counts;
  }, [assessments]);

  const latestSnapshot = snapshots[0] || null;

  const handleQuickLocalSnapshot = async () => {
    setCreatingSnap(true);
    try {
      const snap = await captureLocalSafetySnapshot({
        user,
        activeClass,
        classUsers,
        stageConfig,
        force: true,
      });
      setSnapshots(listLocalSafetySnapshots());
      if (snap) {
        showToast(
          `Snapshot lokal ${activeClass.name} (${snap.totalDocuments} dok) berhasil diamankan tanpa read Firestore.`,
          'success'
        );
      }
    } catch {
      showToast('Gagal menyimpan snapshot lokal.', 'error');
    } finally {
      setCreatingSnap(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Executive Admin Header */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-bold text-slate-900 dark:text-white">Beranda {user.role}</span>
              <span aria-hidden="true">·</span>
              <span className="font-semibold text-amber-600 dark:text-amber-400">
                {activeClassesCount} / {allClasses.length} Rombel Aktif
              </span>
              <span aria-hidden="true">·</span>
              <span>Inspeksi: {activeClass.name}</span>
            </div>
            <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight font-display text-balance">
              Pusat Kendali Sistem, {user.name}
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
              Pantau 12 kelas, manajemen akun RBAC, dan cadangan sistem dalam satu tampilan hemat kuota.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="min-h-[44px] px-3.5 py-2 text-xs font-semibold rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${loading ? 'animate-spin' : ''}`} />
              <span>Sinkronkan</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('admin')}
              className="min-h-[44px] px-4 py-2 text-xs font-bold rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 transition-colors whitespace-nowrap shrink-0"
            >
              Buka Panel Admin RBAC
            </button>
          </div>
        </div>
      </section>

      {/* Priority Pillar 1: Status 12 Kelas (0 extra Firestore reads — uses cached allClasses) */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
              Pilar 1 · Cakupan Sekolah
            </p>
            <h3 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white font-display mt-0.5">
              Status {allClasses.length} Kelas Produksi
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Klik salah satu kelas untuk mengalihkan inspeksi aktif tanpa menarik data seluruh 12 kelas sekaligus.
            </p>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('kelola-kelas')}
            className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-amber-500/60 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 self-start sm:self-center"
          >
            <Building2 className="w-3.5 h-3.5 text-amber-500 shrink-0" />
            <span>Kelola 12 Kelas</span>
          </button>
        </div>

        {allClasses.length === 0 ? (
          <EmptyState
            icon={Building2}
            title="Daftar Kelas Kosong"
            description="Belum ada data rombel yang dimuat dari cache maupun Firestore."
            actionLabel="Kelola Kelas"
            onAction={() => onNavigate('kelola-kelas')}
          />
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 sm:gap-3">
            {allClasses.map((cls) => {
              const isSelected = cls.id === activeClass.id;
              const isOpen = cls.isActive !== false;
              return (
                <button
                  key={cls.id}
                  type="button"
                  onClick={() => onSelectClass(cls.id)}
                  className={`min-h-[76px] p-3.5 rounded-xl border text-left transition-colors flex flex-col justify-between gap-2 ${
                    isSelected
                      ? 'bg-amber-500/10 border-amber-500 dark:border-amber-400'
                      : 'bg-slate-50/70 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800 hover:border-amber-500/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5 w-full">
                    <span className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white truncate font-display">
                      {cls.name}
                    </span>
                    <span
                      className={`text-[10px] font-bold shrink-0 ${
                        isSelected
                          ? 'text-amber-700 dark:text-amber-400'
                          : isOpen
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-slate-400'
                      }`}
                    >
                      {isSelected ? 'Diinspeksi' : isOpen ? 'Aktif' : 'Arsip'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {cls.troupeName || 'Produksi Teater'} · <span className="font-mono">{cls.code}</span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Priority Pillar 2 & 3: Manajemen Akun RBAC + Backup & Kuota Sistem */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Pillar 2: Manajemen Akun & RBAC */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 flex flex-col justify-between gap-4">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                  Pilar 2 · Otoritas &amp; Anggota
                </p>
                <h3 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white font-display mt-0.5">
                  Manajemen Akun &amp; RBAC
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Ringkasan peran anggota pada kelas inspeksi ({activeClass.name})
                </p>
              </div>
              <span className="text-xs font-mono font-bold text-slate-700 dark:text-slate-200 tabular-nums shrink-0">
                {classUsers.length} akun
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Siswa</p>
                <p className="text-lg font-extrabold text-slate-900 dark:text-white tabular-nums mt-0.5">
                  {rbacCounts.siswa}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Guru</p>
                <p className="text-lg font-extrabold text-slate-900 dark:text-white tabular-nums mt-0.5">
                  {rbacCounts.guru}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Admin</p>
                <p className="text-lg font-extrabold text-slate-900 dark:text-white tabular-nums mt-0.5">
                  {rbacCounts.admin}
                </p>
              </div>
            </div>

            {rbacCounts.missingWa > 0 && (
              <div className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-500/10 border border-amber-500/35 text-xs text-slate-800 dark:text-slate-200">
                <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                <span>
                  {rbacCounts.missingWa} akun Guru Pengampu di kelas ini belum melengkapi nomor WhatsApp.
                </span>
              </div>
            )}

            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              Kelengkapan foto kerabat kerja: {classUsers.length - rbacCounts.missingPhoto} dari {classUsers.length} akun terisi.
            </p>
          </div>

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => onNavigate('admin')}
              className="min-h-[42px] px-3 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold flex items-center justify-center gap-1.5"
            >
              <Shield className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Panel RBAC</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('kelola-siswa')}
              className="min-h-[42px] px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5"
            >
              <UserCog className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span className="truncate">Kelola Siswa</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('debug-users')}
              className="min-h-[42px] px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5"
            >
              <ShieldAlert className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span className="truncate">Debug User</span>
            </button>
          </div>
        </section>

        {/* Pillar 3: Backup, Kuota & Sinkronisasi Sistem */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 flex flex-col justify-between gap-4">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                  Pilar 3 · Keandalan &amp; Kuota
                </p>
                <h3 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white font-display mt-0.5">
                  Backup &amp; Kuota Sistem
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Telemetri kuota lokal hari ini dan snapshot pengaman cepat
                </p>
              </div>
              <span
                className={`inline-flex items-center gap-1 text-xs font-bold shrink-0 ${
                  holdState.pendingCount > 0 || holdState.isHeld
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {holdState.pendingCount > 0 || holdState.isHeld ? (
                  <>
                    <CloudOff className="w-3.5 h-3.5 shrink-0" />
                    <span>Antrean ({holdState.pendingCount})</span>
                  </>
                ) : (
                  <>
                    <Cloud className="w-3.5 h-3.5 shrink-0" />
                    <span>Sinkron Normal</span>
                  </>
                )}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Read Hari Ini</p>
                <p className="text-lg font-extrabold text-slate-900 dark:text-white tabular-nums mt-0.5">
                  {quota.reads}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Write Hari Ini</p>
                <p className="text-lg font-extrabold text-slate-900 dark:text-white tabular-nums mt-0.5">
                  {quota.writes}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Cache Hemat</p>
                <p className="text-lg font-extrabold text-emerald-600 dark:text-emerald-400 tabular-nums mt-0.5">
                  {quota.cacheHits}
                </p>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                  {latestSnapshot
                    ? `Snapshot Terakhir: ${latestSnapshot.className}`
                    : 'Belum Ada Snapshot Lokal Tersimpan'}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate mt-0.5">
                  {latestSnapshot
                    ? `${
                        Number.isNaN(Date.parse(latestSnapshot.createdAt))
                          ? latestSnapshot.createdAt
                          : new Date(latestSnapshot.createdAt).toLocaleString('id-ID')
                      } · ${latestSnapshot.totalDocuments} dok`
                    : 'Simpan cadangan cache lokal tanpa memakai kuota read'}
                </p>
              </div>
              <CheckCircle2
                className={`w-4 h-4 shrink-0 ${
                  latestSnapshot ? 'text-emerald-500' : 'text-slate-400'
                }`}
              />
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleQuickLocalSnapshot}
              disabled={creatingSnap}
              className="min-h-[42px] px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-white text-xs font-bold flex items-center justify-center gap-1.5"
            >
              <HardDriveDownload className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span className="truncate">
                {creatingSnap ? 'Menyimpan...' : 'Simpan Snapshot Lokal (0 Read)'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('backup')}
              className="min-h-[42px] px-3 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold flex items-center justify-center gap-1.5"
            >
              <Database className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Backup &amp; Restore Penuh</span>
            </button>
          </div>
        </section>
      </div>

      {/* Inspected Class Stage & Compact Summary */}
      <StageStepper
        currentStage={stageConfig.currentStage}
        stageAssessmentCounts={stageAssessmentCounts}
        onSelectStage={() => onNavigate('stages')}
      />

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Tahap Kelas Aktif</p>
          <p className="text-sm font-extrabold text-slate-900 dark:text-white mt-1 truncate">
            {currentStageMeta.label} ({currentStageMeta.weight}%)
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Penilaian Kelas Ini</p>
          <p className="text-sm font-extrabold text-slate-900 dark:text-white mt-1 tabular-nums">
            {assessments.length} data nilai
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Tugas Terkumpul</p>
          <p className="text-sm font-extrabold text-slate-900 dark:text-white mt-1 tabular-nums">
            {submissions.filter((s) => s.status === 'SELESAI').length} / {deadlines.length}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('log')}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-amber-500/60 rounded-2xl p-4 text-left transition-colors"
        >
          <p className="text-xs text-slate-500 dark:text-slate-400">Audit Sistem</p>
          <p className="text-sm font-extrabold text-amber-600 dark:text-amber-400 mt-1 flex items-center gap-1">
            <Users className="w-3.5 h-3.5 shrink-0" />
            <span>Log Aktivitas →</span>
          </p>
        </button>
      </div>
    </div>
  );
}
