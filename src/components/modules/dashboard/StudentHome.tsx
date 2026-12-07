import React, { useMemo } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Award,
  Calendar,
  CheckCircle2,
  CheckSquare,
  Clock,
  RefreshCw,
  Users,
} from 'lucide-react';
import { STAGES } from '../../../constants';
import {
  AssessmentItem,
  AttendanceRecord,
  AttendanceSession,
  DeadlineItem,
  DeadlineSubmission,
  ProductionStage,
  SchoolClass,
  StageManagerConfig,
  UserProfile,
} from '../../../types';
import {
  calculateStudentFinalGrade,
  getPeerTargets,
  isAssessmentWindowOpen,
  isTaskRelevantToStudent,
} from '../../../services/autoScoreService';
import { EmptyState, StageStepper } from '../../ui/WorkspacePrimitives';

interface StudentHomeProps {
  user: UserProfile;
  activeClass: SchoolClass;
  classUsers: UserProfile[];
  stageConfig: StageManagerConfig;
  assessments: AssessmentItem[];
  deadlines: DeadlineItem[];
  submissions: DeadlineSubmission[];
  sessions: AttendanceSession[];
  records: AttendanceRecord[];
  loading: boolean;
  onRefresh: () => void;
  onNavigate: (moduleId: string) => void;
}

function getDueMeta(dueDateStr: string): { label: string; urgent: boolean; overdue: boolean } {
  if (!dueDateStr) return { label: 'Tanpa tanggal', urgent: false, overdue: false };
  const todayStr = new Date().toISOString().slice(0, 10);
  const dueMs = new Date(`${dueDateStr}T23:59:59`).getTime();
  const todayMs = new Date(`${todayStr}T00:00:00`).getTime();
  if (Number.isNaN(dueMs) || Number.isNaN(todayMs)) {
    return { label: dueDateStr, urgent: false, overdue: false };
  }
  const diffDays = Math.floor((dueMs - todayMs) / (1000 * 60 * 60 * 24));

  if (dueDateStr < todayStr) {
    return { label: `Terlewat ${Math.abs(diffDays)} hr`, urgent: true, overdue: true };
  }
  if (dueDateStr === todayStr) {
    return { label: 'Hari ini', urgent: true, overdue: false };
  }
  if (diffDays <= 3) {
    return { label: `${diffDays} hari lagi`, urgent: true, overdue: false };
  }
  return { label: `${diffDays} hari lagi`, urgent: false, overdue: false };
}

const CATEGORY_LABEL: Record<string, string> = {
  GURU: 'Guru',
  ATASAN: 'Pimpinan / Koord',
  REKAN: 'Rekan Sejajar',
  BAWAHAN: 'Anggota Tim',
};

export function StudentHome({
  user,
  activeClass,
  classUsers,
  stageConfig,
  assessments,
  deadlines,
  submissions,
  sessions,
  records,
  loading,
  onRefresh,
  onNavigate,
}: StudentHomeProps) {
  const currentStageMeta = STAGES.find((s) => s.key === stageConfig.currentStage) || STAGES[1];
  const windowState = isAssessmentWindowOpen(stageConfig.stageDeadlines[stageConfig.currentStage]);

  const peerTargets = useMemo(() => getPeerTargets(user, classUsers), [user, classUsers]);

  const doneTargetIds = useMemo(
    () =>
      new Set(
        assessments
          .filter((a) => a.assessorId === user.uid && a.stage === stageConfig.currentStage)
          .map((a) => a.studentId)
      ),
    [assessments, user.uid, stageConfig.currentStage]
  );

  const remainingPeerTargets = useMemo(
    () => peerTargets.filter((t) => !doneTargetIds.has(t.student.uid)),
    [peerTargets, doneTargetIds]
  );

  const completedPeerCount = peerTargets.length - remainingPeerTargets.length;
  const remainingPeerCount = remainingPeerTargets.length;
  const peerProgressPct =
    peerTargets.length > 0 ? Math.round((completedPeerCount / peerTargets.length) * 100) : 100;

  const urgentPendingTasks = useMemo(() => {
    const myDoneIds = new Set(
      submissions
        .filter((s) => s.studentId === user.uid && s.status === 'SELESAI')
        .map((s) => s.deadlineId)
    );
    return deadlines
      .filter((d) => d.status === 'PENDING' && isTaskRelevantToStudent(d, user) && !myDoneIds.has(d.id))
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  }, [deadlines, submissions, user]);

  const myCompletedTaskCount = useMemo(
    () => submissions.filter((s) => s.studentId === user.uid && s.status === 'SELESAI').length,
    [submissions, user.uid]
  );

  const stageAssessmentCounts = useMemo(() => {
    const counts: Partial<Record<ProductionStage, number>> = {};
    STAGES.forEach((st) => {
      counts[st.key] = assessments.filter((a) => a.stage === st.key && a.studentId === user.uid).length;
    });
    return counts;
  }, [assessments, user.uid]);

  const myGrade = useMemo(() => calculateStudentFinalGrade(user, assessments), [user, assessments]);

  const myAttendancePct = useMemo(() => {
    const myRecs = records.filter((r) => r.studentId === user.uid);
    if (sessions.length === 0 || myRecs.length === 0) return 100;
    const valid = myRecs.filter((r) => r.status !== 'Alpa').length;
    return Math.round((valid / Math.max(1, myRecs.length)) * 100);
  }, [records, sessions.length, user.uid]);

  const primaryCta =
    remainingPeerCount > 0
      ? { target: 'penilaian', label: `Lengkapi Nilai 360° (${remainingPeerCount})` }
      : urgentPendingTasks.length > 0
      ? { target: 'tugas', label: `Kerjakan Tugas (${urgentPendingTasks.length})` }
      : { target: 'nilai-saya', label: 'Buka Rapor Saya' };

  return (
    <div className="space-y-5">
      {/* Compact Student Hero */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-bold text-slate-900 dark:text-white">Beranda Siswa</span>
              <span aria-hidden="true">·</span>
              <span className="font-semibold text-amber-600 dark:text-amber-400">{activeClass.name}</span>
              <span aria-hidden="true">·</span>
              <span>{activeClass.troupeName || 'Produksi Teater'}</span>
            </div>
            <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight font-display text-balance">
              Halo, {user.name}
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
              {user.role} · {user.divisionName || 'Produksi'} · Jendela 360°:{' '}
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
              onClick={() => onNavigate(primaryCta.target)}
              className="min-h-[44px] px-4 py-2 text-xs font-bold rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 transition-colors whitespace-nowrap shrink-0"
            >
              {primaryCta.label}
            </button>
          </div>
        </div>
      </section>

      {/* Priority 1: Tugas Mendesak Saya + Sisa Target Nilai 360° */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Card A: Tugas Mendesak Saya */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 flex flex-col justify-between gap-4">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                  Prioritas Harian
                </p>
                <h3 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white font-display mt-0.5">
                  Tugas Mendesak Saya
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Tugas peran &amp; divisi yang belum diselesaikan
                </p>
              </div>
              <span className="text-xs font-mono font-bold text-slate-700 dark:text-slate-200 tabular-nums shrink-0">
                {urgentPendingTasks.length} belum selesai
              </span>
            </div>

            {loading ? (
              <div className="space-y-2.5">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="h-14 rounded-xl bg-slate-100 dark:bg-slate-800 animate-pulse" />
                ))}
              </div>
            ) : urgentPendingTasks.length === 0 ? (
              <EmptyState
                icon={CheckCircle2}
                title="Tidak Ada Tugas Tertunda"
                description="Seluruh tugas aktif untuk peran dan divisi Anda sudah terkirim atau terkendali."
                actionLabel="Lihat Riwayat Tugas"
                onAction={() => onNavigate('tugas')}
              />
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200/80 dark:border-slate-800 rounded-xl overflow-hidden">
                {urgentPendingTasks.slice(0, 5).map((task) => {
                  const due = getDueMeta(task.dueDate);
                  return (
                    <button
                      key={task.id}
                      type="button"
                      onClick={() => onNavigate('tugas')}
                      className="w-full min-h-[56px] px-3.5 py-3 bg-slate-50/70 dark:bg-slate-950/50 hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors flex items-center justify-between gap-3 text-left"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                          {task.title}
                        </p>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                          <span className="font-mono">{task.dueDate}</span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={`font-semibold ${
                              due.overdue
                                ? 'text-rose-600 dark:text-rose-400'
                                : due.urgent
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {due.label}
                          </span>
                          {(task.isCritical || task.priority === 'CRITICAL') && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-semibold text-rose-600 dark:text-rose-400">Kritis</span>
                            </>
                          )}
                        </div>
                      </div>
                      <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-600 dark:text-amber-400 whitespace-nowrap shrink-0">
                        <span>Kumpulkan</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
            <span className="text-slate-500 dark:text-slate-400 tabular-nums">
              {myCompletedTaskCount} tugas telah selesai
            </span>
            <button
              type="button"
              onClick={() => onNavigate('tugas')}
              className="font-bold text-amber-600 dark:text-amber-400 hover:underline whitespace-nowrap"
            >
              Semua Tugas &amp; Deadline →
            </button>
          </div>
        </section>

        {/* Card B: Sisa Target Nilai 360° */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 flex flex-col justify-between gap-4">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                  Syarat Buka Rapor
                </p>
                <h3 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white font-display mt-0.5">
                  Sisa Target Nilai 360°
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Tahap {currentStageMeta.label} · {completedPeerCount} dari {peerTargets.length} rekan dinilai
                </p>
              </div>
              <span className="text-sm font-extrabold font-mono text-amber-600 dark:text-amber-400 tabular-nums shrink-0">
                {peerProgressPct}%
              </span>
            </div>

            {/* Progress Bar */}
            <div className="w-full h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  remainingPeerCount === 0 ? 'bg-emerald-500' : 'bg-amber-400'
                }`}
                style={{ width: `${peerProgressPct}%` }}
              />
            </div>

            {loading ? (
              <div className="space-y-2.5">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="h-14 rounded-xl bg-slate-100 dark:bg-slate-800 animate-pulse" />
                ))}
              </div>
            ) : peerTargets.length === 0 ? (
              <EmptyState
                icon={Users}
                title="Belum Ada Target Rekan"
                description="Daftar rekan penilaian akan muncul otomatis setelah anggota kelas terdata."
                actionLabel="Buka Penilaian 360°"
                onAction={() => onNavigate('penilaian')}
              />
            ) : remainingPeerCount === 0 ? (
              <EmptyState
                icon={Award}
                title="Target Penilaian 360° Lengkap"
                description={`Seluruh ${peerTargets.length} rekan tahap ${currentStageMeta.label} sudah Anda nilai. Akses Rapor 360° Anda kini terbuka.`}
                actionLabel="Buka Rapor Nilai Saya"
                onAction={() => onNavigate('nilai-saya')}
              />
            ) : (
              <div className="space-y-2.5">
                {!windowState.open && (
                  <div className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-slate-700 dark:text-slate-200">
                    <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                    <span>{windowState.message}</span>
                  </div>
                )}

                <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200/80 dark:border-slate-800 rounded-xl overflow-hidden">
                  {remainingPeerTargets.slice(0, 5).map(({ student, category }) => (
                    <button
                      key={student.uid}
                      type="button"
                      onClick={() => onNavigate('penilaian')}
                      className="w-full min-h-[54px] px-3.5 py-2.5 bg-slate-50/70 dark:bg-slate-950/50 hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors flex items-center justify-between gap-3 text-left"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-[11px] font-bold text-amber-600 dark:text-amber-400 shrink-0 overflow-hidden">
                          {student.photoUrl ? (
                            <img src={student.photoUrl} alt={student.name || 'Siswa'} className="w-full h-full object-cover" />
                          ) : (
                            (student.name || 'SW').slice(0, 2).toUpperCase()
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                            {student.name}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {student.role} · {CATEGORY_LABEL[category] || category}
                          </p>
                        </div>
                      </div>
                      <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-600 dark:text-amber-400 whitespace-nowrap shrink-0">
                        <span>Nilai</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </span>
                    </button>
                  ))}
                </div>
                {remainingPeerCount > 5 && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 text-right tabular-nums">
                    +{remainingPeerCount - 5} target rekan lainnya
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
            <span className="text-slate-500 dark:text-slate-400 tabular-nums">
              {remainingPeerCount === 0 ? 'Siap cetak rapor PDF' : `Sisa ${remainingPeerCount} penilaian`}
            </span>
            <button
              type="button"
              onClick={() => onNavigate('penilaian')}
              className="font-bold text-amber-600 dark:text-amber-400 hover:underline whitespace-nowrap"
            >
              Mulai Penilaian 360° →
            </button>
          </div>
        </section>
      </div>

      {/* 4-Stage Production Stepper */}
      <StageStepper currentStage={stageConfig.currentStage} stageAssessmentCounts={stageAssessmentCounts} />

      {/* Compact Student Summary Strip + 3 Essential Shortcuts */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 sm:gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Kehadiran Latihan</p>
            <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-0.5 tabular-nums">
              {myAttendancePct}%
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              {sessions.length} sesi kelas tercatat
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('absensi')}
            className="min-h-[40px] px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
          >
            Presensi
          </button>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Skor Sementara 360°</p>
            <p className="text-2xl font-extrabold text-amber-600 dark:text-amber-400 mt-0.5 tabular-nums">
              {myGrade?.finalScore ? myGrade.finalScore : '—'}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              {remainingPeerCount === 0 ? 'Rapor siap dibuka' : 'Lengkapi target 360° dulu'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('nilai-saya')}
            className="min-h-[40px] px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
          >
            Rapor Saya
          </button>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-2.5">
          <p className="text-xs font-bold text-slate-900 dark:text-white">Akses Cepat Siswa</p>
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => onNavigate('jadwal')}
              className="min-h-[40px] px-2 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/70 hover:border-amber-500/50 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-800 dark:text-slate-200 flex items-center justify-center gap-1"
            >
              <Calendar className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span className="truncate">Jadwal</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('struktur')}
              className="min-h-[40px] px-2 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/70 hover:border-amber-500/50 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-800 dark:text-slate-200 flex items-center justify-center gap-1"
            >
              <Users className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span className="truncate">Kerabat</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('tugas')}
              className="min-h-[40px] px-2 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/70 hover:border-amber-500/50 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-800 dark:text-slate-200 flex items-center justify-center gap-1"
            >
              <CheckSquare className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span className="truncate">Tugas</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
