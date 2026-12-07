import React, { useMemo } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Award,
  Building2,
  Calendar,
  CheckCircle2,
  CheckSquare,
  Clock,
  RefreshCw,
  ShieldAlert,
  Sliders,
  Users,
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { STAGES } from '../../../constants';
import {
  AssessmentItem,
  AttendanceSession,
  DeadlineItem,
  DeadlineSubmission,
  ProductionStage,
  SchoolClass,
  StageManagerConfig,
  UserProfile,
} from '../../../types';
import { isAssessmentWindowOpen } from '../../../services/autoScoreService';
import { QuotaStats } from '../../../services/quotaManager';
import { EmptyState, StageStepper } from '../../ui/WorkspacePrimitives';

interface TeacherHomeProps {
  user: UserProfile;
  activeClass: SchoolClass;
  classUsers: UserProfile[];
  stageConfig: StageManagerConfig;
  allClasses: SchoolClass[];
  assessments: AssessmentItem[];
  deadlines: DeadlineItem[];
  submissions: DeadlineSubmission[];
  sessions: AttendanceSession[];
  quota: QuotaStats;
  loading: boolean;
  onRefresh: () => void;
  onNavigate: (moduleId: string) => void;
  onSelectClass: (classId: string) => void;
}

export function TeacherHome({
  user,
  activeClass,
  classUsers,
  stageConfig,
  allClasses,
  assessments,
  deadlines,
  submissions,
  sessions,
  quota,
  loading,
  onRefresh,
  onNavigate,
  onSelectClass,
}: TeacherHomeProps) {
  const currentStageMeta = STAGES.find((s) => s.key === stageConfig.currentStage) || STAGES[1];
  const windowState = isAssessmentWindowOpen(stageConfig.stageDeadlines[stageConfig.currentStage]);

  const students = useMemo(
    () => classUsers.filter((u) => !['Super Admin', 'Admin', 'Guru Pengampu'].includes(u.role)),
    [classUsers]
  );

  const teachersWithoutWa = useMemo(
    () => classUsers.filter((u) => u.role === 'Guru Pengampu' && !u.phone),
    [classUsers]
  );

  const stageAssessmentCounts = useMemo(() => {
    const counts: Partial<Record<ProductionStage, number>> = {};
    STAGES.forEach((st) => {
      counts[st.key] = assessments.filter((a) => a.stage === st.key).length;
    });
    return counts;
  }, [assessments]);

  const stageChartData = useMemo(() => {
    return STAGES.map((st) => {
      const stageItems = assessments.filter((a) => a.stage === st.key);
      const avg =
        stageItems.length > 0
          ? Math.round(
              stageItems.reduce((sum, item) => sum + Number(item.totalScore ?? 0), 0) /
                stageItems.length
            )
          : 0;
      return {
        name: st.label,
        rataRata: avg,
        jumlah: stageItems.length,
      };
    });
  }, [assessments]);

  const upcomingDeadlines = useMemo(() => {
    const now = Date.now();
    return deadlines
      .filter((d) => d.status === 'PENDING')
      .filter((d) => {
        const diffDays = (new Date(d.dueDate).getTime() - now) / (1000 * 60 * 60 * 24);
        return diffDays >= -2 && diffDays <= 7;
      })
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
      .slice(0, 4);
  }, [deadlines]);

  const completedSubmissions = useMemo(
    () => submissions.filter((s) => s.status === 'SELESAI').length,
    [submissions]
  );

  const currentStageAssessmentCount = stageAssessmentCounts[stageConfig.currentStage] ?? 0;

  return (
    <div className="space-y-5">
      {/* Executive Teacher Header */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-bold text-slate-900 dark:text-white">Beranda Guru Pengampu</span>
              <span aria-hidden="true">·</span>
              <span className="font-semibold text-amber-600 dark:text-amber-400">{activeClass.name}</span>
              <span aria-hidden="true">·</span>
              <span>{activeClass.troupeName || 'Produksi Teater'}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">Kode: {activeClass.code}</span>
            </div>
            <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight font-display text-balance">
              Selamat datang, {user.name}
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
              Mengampu {allClasses.length} kelas · Tahap aktif: {currentStageMeta.label} ({currentStageMeta.weight}%) · Jendela 360°:{' '}
              <span
                className={`font-semibold ${
                  windowState.open
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                {windowState.open ? 'Terbuka' : 'Tertutup'}
              </span>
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
              onClick={() => onNavigate('penilaian')}
              className="min-h-[44px] px-4 py-2 text-xs font-bold rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 transition-colors whitespace-nowrap shrink-0"
            >
              Kelola Penilaian 360°
            </button>
          </div>
        </div>
      </section>

      {/* Priority 1: Daftar Kelas Ampu (0 extra Firestore reads — reads from already-cached allClasses) */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
              Navigasi Rombel Ampu
            </p>
            <h3 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white font-display mt-0.5">
              Daftar Kelas Ampu ({allClasses.length} Kelas)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Pilih kelas untuk memuat data siswa, nilai 360°, presensi, dan tugas kelas tersebut secara hemat kuota.
            </p>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('kelola-kelas')}
            className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-amber-500/60 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 self-start sm:self-center"
          >
            <Building2 className="w-3.5 h-3.5 text-amber-500 shrink-0" />
            <span>Kelola Kelas</span>
          </button>
        </div>

        {allClasses.length === 0 ? (
          <EmptyState
            icon={Building2}
            title="Belum Ada Kelas Ampu"
            description="Daftar kelas ampu Anda belum tertaut. Periksa penugasan kelas di menu Kelola Kelas."
            actionLabel="Buka Kelola Kelas"
            onAction={() => onNavigate('kelola-kelas')}
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {allClasses.map((cls) => {
              const isSelected = cls.id === activeClass.id;
              return (
                <button
                  key={cls.id}
                  type="button"
                  onClick={() => onSelectClass(cls.id)}
                  className={`min-h-[84px] p-4 rounded-xl border text-left transition-colors flex flex-col justify-between gap-2.5 ${
                    isSelected
                      ? 'bg-amber-500/10 border-amber-500 dark:border-amber-400'
                      : 'bg-slate-50/70 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800 hover:border-amber-500/50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 w-full">
                    <div className="min-w-0">
                      <p className="text-sm font-extrabold text-slate-900 dark:text-white truncate font-display">
                        {cls.name}
                      </p>
                      <p className="text-xs text-slate-600 dark:text-slate-300 truncate mt-0.5">
                        {cls.troupeName || 'Produksi Teater'}
                      </p>
                    </div>
                    {isSelected ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-700 dark:text-amber-400 whitespace-nowrap shrink-0">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span>Aktif</span>
                      </span>
                    ) : (
                      <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
                        {cls.code}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 w-full pt-2 border-t border-slate-200/70 dark:border-slate-800/80">
                    <span className="font-mono truncate">
                      {isSelected ? `${students.length} siswa · ${cls.code}` : `TA ${cls.academicYear || '2025/2026'}`}
                    </span>
                    <span
                      className={`font-semibold inline-flex items-center gap-1 shrink-0 ${
                        isSelected
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <span>{isSelected ? 'Kelas Dipilih' : 'Pilih Kelas'}</span>
                      {!isSelected && <ArrowRight className="w-3 h-3" />}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* Active Class Direct Operational Actions */}
        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Aksi langsung untuk <strong className="text-slate-900 dark:text-white">{activeClass.name}</strong>:
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('rekap')}
              className="min-h-[38px] px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Award className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span>Rekap Nilai</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('absensi')}
              className="min-h-[38px] px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Calendar className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span>Presensi ({sessions.length})</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('tugas')}
              className="min-h-[38px] px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <CheckSquare className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span>Tugas ({deadlines.length})</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('kelola-siswa')}
              className="min-h-[38px] px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Users className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span>Siswa ({students.length})</span>
            </button>
          </div>
        </div>
      </section>

      {teachersWithoutWa.length > 0 && (
        <div className="bg-amber-500/10 border border-amber-500/35 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 text-xs text-slate-800 dark:text-slate-200">
            <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
            <span>
              Terdapat {teachersWithoutWa.length} akun Guru Pengampu tanpa nomor WhatsApp (dibutuhkan untuk notifikasi booking alat &amp; aduan).
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="min-h-[36px] text-xs font-bold text-amber-600 dark:text-amber-400 hover:underline whitespace-nowrap shrink-0 self-start sm:self-center"
          >
            Lengkapi di Pengaturan
          </button>
        </div>
      )}

      {/* Active Class Metrics + Stage Stepper */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Siswa Kelas Aktif</p>
          <p className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white mt-1 tabular-nums">
            {students.length} Siswa
          </p>
          <p className="text-[11px] sm:text-xs text-slate-500 mt-1 truncate">{activeClass.name}</p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Penilaian Tahap Ini</p>
          <p className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white mt-1 tabular-nums">
            {currentStageAssessmentCount} Nilai
          </p>
          <p className="text-[11px] sm:text-xs text-slate-500 mt-1 truncate">{currentStageMeta.label}</p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Progres Tugas Kelas</p>
          <p className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white mt-1 tabular-nums">
            {completedSubmissions} / {deadlines.length}
          </p>
          <p className="text-[11px] sm:text-xs text-slate-500 mt-1 tabular-nums">
            {upcomingDeadlines.length} tenggat mendekat
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Efisiensi Kuota Cache</p>
          <p className="text-xl sm:text-2xl font-extrabold text-amber-600 dark:text-amber-400 mt-1 tabular-nums">
            {quota.cacheHits} Hemat
          </p>
          <p className="text-[11px] sm:text-xs text-slate-500 mt-1 tabular-nums truncate">
            Read: {quota.reads} · Write: {quota.writes}
          </p>
        </div>
      </div>

      <StageStepper
        currentStage={stageConfig.currentStage}
        stageAssessmentCounts={stageAssessmentCounts}
        onSelectStage={() => onNavigate('stages')}
      />

      {/* Chart + Nearest Deadlines */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 min-w-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6">
          <div className="flex items-center justify-between mb-4 gap-2">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white font-display">
                Distribusi Nilai {activeClass.name}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Rata-rata skor 360° per tahap produksi
              </p>
            </div>
            <span className="text-xs font-mono text-slate-500 tabular-nums shrink-0">
              {assessments.length} penilaian
            </span>
          </div>
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stageChartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#64748b" opacity={0.22} />
                <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#64748b' }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 12, fill: '#64748b' }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#334155',
                    borderRadius: '12px',
                    color: '#f8fafc',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="rataRata" name="Rata-rata Nilai" fill="#f59e0b" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-slate-900 dark:text-white font-display">
                Tenggat Terdekat
              </h3>
              <button
                type="button"
                onClick={() => onNavigate('tugas')}
                className="text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline whitespace-nowrap shrink-0"
              >
                Kelola Tugas
              </button>
            </div>

            {loading ? (
              <div className="space-y-2.5">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="h-14 rounded-xl bg-slate-100 dark:bg-slate-800 animate-pulse" />
                ))}
              </div>
            ) : upcomingDeadlines.length === 0 ? (
              <EmptyState
                icon={Clock}
                title="Tidak Ada Tenggat Mendesak"
                description="Semua tugas 7 hari ke depan pada kelas ini terkendali."
                actionLabel="Buka Tugas Kelas"
                onAction={() => onNavigate('tugas')}
              />
            ) : (
              <div className="space-y-2">
                {upcomingDeadlines.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => onNavigate('tugas')}
                    className="w-full min-h-[44px] text-left p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200/80 dark:border-slate-700/60 transition-colors"
                  >
                    <p className="text-xs font-bold text-slate-900 dark:text-white line-clamp-1">{d.title}</p>
                    <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                      <span className="font-mono">{d.dueDate}</span>
                      <span aria-hidden="true">·</span>
                      <span>{d.priority}</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onNavigate('moderasi')}
              className="min-h-[40px] px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center justify-center gap-1.5"
            >
              <ShieldAlert className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span className="truncate">Moderasi</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('stages')}
              className="min-h-[40px] px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center justify-center gap-1.5"
            >
              <Sliders className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span className="truncate">Tahapan</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
