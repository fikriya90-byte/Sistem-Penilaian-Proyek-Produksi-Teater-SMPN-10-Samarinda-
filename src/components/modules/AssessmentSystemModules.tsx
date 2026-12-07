import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Check,
  Download,
  Lock,
  MessageCircle,
  Printer,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  PolarAngleAxis,
  PolarGrid,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
} from 'recharts';
import {
  MAPEL_LOGO_URL,
  SCHOOL_LOGO_URL,
  SCORE_SCALE,
  STAGES,
  getCriteriaForRole,
  getPredicate,
} from '../../constants';
import {
  AssessmentHistoryItem,
  AssessmentItem,
  AssessorCategory,
  AssessorWeightsConfig,
  AttendanceRecord,
  AttendanceSession,
  DeadlineItem,
  DeadlineSubmission,
  ProductionStage,
  SchoolClass,
  StageManagerConfig,
  UserProfile,
} from '../../types';
import {
  calculateStudentFinalGrade,
  computeAssessmentTotal,
  computeAttendanceScore,
  computePemeranDiscipline,
  computeTaskResponsibility,
  detectAnomalies,
  getPeerTargets,
  isAssessmentWindowOpen,
  recomputeAssessmentsWithLiveTasks,
} from '../../services/autoScoreService';
import {
  carryOverDeadlines,
  deleteAssessmentWithHistory,
  fetchAssessorWeights,
  fetchClassCollection,
  saveAssessmentWithHistory,
  saveStageConfig,
} from '../../services/firestoreService';
import { subscribeDataSync } from '../../services/syncQueueService';
import { buildWhatsAppUrl, exportToExcelXML } from '../../utils/exportUtils';
import { useToast } from '../Toast';
import {
  CardSkeleton,
  EmptyState,
  FilterBar,
  SectionHeader,
  SegmentedTabs,
  StageStepper,
  TableSkeleton,
} from '../ui/WorkspacePrimitives';

interface AssessProps {
  user: UserProfile;
  activeClass: SchoolClass;
  classUsers: UserProfile[];
  stageConfig: StageManagerConfig;
  onNavigate?: (moduleId: string) => void;
}

const isTeacherOrAdmin = (role: string) => ['Super Admin', 'Admin', 'Guru Pengampu'].includes(role);

// ==========================================
// 1. PENILAIAN 360 MODULE
// ==========================================
export function AssessmentModule({ user, activeClass, classUsers, stageConfig }: AssessProps) {
  const { showToast } = useToast();
  const [stage, setStage] = useState<ProductionStage>(stageConfig.currentStage);
  const [assessments, setAssessments] = useState<AssessmentItem[]>([]);
  const [deadlines, setDeadlines] = useState<DeadlineItem[]>([]);
  const [submissions, setSubmissions] = useState<DeadlineSubmission[]>([]);
  const [sessions, setSessions] = useState<AttendanceSession[]>([]);
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PENDING' | 'DONE'>('ALL');

  const [selectedTarget, setSelectedTarget] = useState<{ student: UserProfile; category: AssessorCategory } | null>(null);
  const [manualScores, setManualScores] = useState<Record<string, number>>({});
  const [comment, setComment] = useState('');
  const [savingScore, setSavingScore] = useState(false);

  const isTeacher = isTeacherOrAdmin(user.role);
  const windowState = isAssessmentWindowOpen(stageConfig.stageDeadlines[stage]);
  const isLocked = !windowState.open && !isTeacher;

  const load = async (force = false) => {
    setLoading(true);
    try {
      const [aList, dList, sList, sesList, recList] = await Promise.all([
        fetchClassCollection<AssessmentItem>('assessments', activeClass.id, { forceRefresh: force }).catch(() => [] as AssessmentItem[]),
        fetchClassCollection<DeadlineItem>('deadlines', activeClass.id, { forceRefresh: force }).catch(() => [] as DeadlineItem[]),
        fetchClassCollection<DeadlineSubmission>('deadlineSubmissions', activeClass.id, { forceRefresh: force }).catch(() => [] as DeadlineSubmission[]),
        fetchClassCollection<AttendanceSession>('attendanceSessions', activeClass.id, { forceRefresh: force }).catch(() => [] as AttendanceSession[]),
        fetchClassCollection<AttendanceRecord>('attendanceRecords', activeClass.id, { forceRefresh: force }).catch(() => [] as AttendanceRecord[]),
      ]);
      setAssessments(aList);
      setDeadlines(dList);
      setSubmissions(sList);
      setSessions(sesList);
      setRecords(recList);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(false);
    return subscribeDataSync(
      ['assessments', 'deadlines', 'deadlineSubmissions', 'attendanceSessions', 'attendanceRecords'],
      activeClass.id,
      () => {
        load(false);
      }
    );
  }, [activeClass.id]);

  const liveAssessments = useMemo(
    () => recomputeAssessmentsWithLiveTasks(assessments, classUsers, deadlines, submissions, sessions, records),
    [assessments, classUsers, deadlines, submissions, sessions, records]
  );

  const targets = useMemo(() => getPeerTargets(user, classUsers), [user, classUsers]);

  const completedMap = useMemo(() => {
    const map = new Map<string, AssessmentItem>();
    liveAssessments
      .filter((a) => a.assessorId === user.uid && a.stage === stage)
      .forEach((a) => map.set(a.studentId, a));
    return map;
  }, [liveAssessments, user.uid, stage]);

  const completedCount = useMemo(
    () => targets.filter((t) => completedMap.has(t.student.uid)).length,
    [targets, completedMap]
  );

  const filteredTargets = useMemo(() => {
    const q = search.trim().toLowerCase();
    return targets.filter(({ student, category }) => {
      const mine = completedMap.get(student.uid);
      if (statusFilter === 'PENDING' && mine) return false;
      if (statusFilter === 'DONE' && !mine) return false;
      if (q && !`${student.name} ${student.role} ${student.divisionName || ''} ${category}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [targets, completedMap, statusFilter, search]);

  const getAutoForStudent = (student: UserProfile) => {
    const taskRes = computeTaskResponsibility(student, deadlines, submissions, stage);
    const attRes = computeAttendanceScore(student, sessions, records, stage);
    if (student.role === 'Pemeran') {
      return {
        kedisiplinan: computePemeranDiscipline(taskRes.score, attRes.score),
        taskRes,
        attRes,
      };
    }
    return {
      tanggung_jawab: taskRes.score,
      kehadiran: attRes.score,
      taskRes,
      attRes,
    };
  };

  const openForm = (target: { student: UserProfile; category: AssessorCategory }) => {
    const existing = completedMap.get(target.student.uid);
    const criteria = getCriteriaForRole(target.student.role);
    const initial: Record<string, number> = {};
    criteria.forEach((c) => {
      if (c.source === 'MANUAL') {
        initial[c.key] = existing?.scores?.[c.key] ?? 3;
      }
    });
    setManualScores(initial);
    setComment(existing?.comment ?? '');
    setSelectedTarget(target);
  };

  const handleSaveAssessment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTarget) return;
    const hasLow = Object.values(manualScores).some((v) => v <= 2);
    if (hasLow && comment.trim().length < 15) {
      showToast('Komentar wajib diisi (minimal 15 karakter) jika ada nilai ≤ 2.', 'warning');
      return;
    }

    setSavingScore(true);
    try {
      const { student, category } = selectedTarget;
      const autoData = getAutoForStudent(student);
      const autoScores =
        student.role === 'Pemeran'
          ? { kedisiplinan: autoData.kedisiplinan }
          : { tanggung_jawab: autoData.tanggung_jawab, kehadiran: autoData.kehadiran };

      const totalScore = computeAssessmentTotal(student.role, manualScores, autoScores);
      const docId = `${user.uid}_${student.uid}_${stage}`.replace(/[^a-zA-Z0-9_-]/g, '_');
      const prev = assessments.find((a) => a.id === docId);
      const now = new Date().toISOString();

      const item: AssessmentItem = {
        id: docId,
        classId: activeClass.id,
        productionId: `prod_${activeClass.id}`,
        studentId: student.uid,
        studentName: student.name,
        studentRole: student.role,
        studentDivision: student.divisionName || '',
        assessorId: user.uid,
        assessorName: user.name,
        assessorRole: user.role,
        assessorCategory: category,
        stage,
        scores: manualScores,
        autoScores,
        totalScore,
        comment: comment.trim(),
        isFinal: true,
        version: (prev?.version || 0) + 1,
        createdAt: prev?.createdAt || now,
        updatedAt: now,
      };

      await saveAssessmentWithHistory(
        item,
        prev && isTeacher ? user : undefined,
        Number(prev?.totalScore ?? (prev as any)?.finalScore ?? 0),
        'Update nilai 360'
      );
      setAssessments((prevList) => [item, ...prevList.filter((a) => a.id !== docId)]);
      setSelectedTarget(null);
      showToast(`Nilai untuk ${student.name} (${totalScore}) tersimpan!`, 'success');
    } finally {
      setSavingScore(false);
    }
  };

  const progressPct = targets.length > 0 ? Math.round((completedCount / targets.length) * 100) : 100;

  return (
    <div className="space-y-5">
      <SectionHeader
        eyebrow="Evaluasi Berjenjang 360°"
        title={`Penilaian Rekan & Tim (${stage})`}
        subtitle="Nilai anggota sesuai hubungan peran secara objektif. Komponen tugas dan kehadiran terhitung otomatis oleh sistem."
        actions={
          <>
            <select
              aria-label="Pilih tahapan penilaian"
              value={stage}
              onChange={(e) => setStage(e.target.value as ProductionStage)}
              className="min-h-[40px] px-3 py-2 text-xs font-semibold rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
            >
              {STAGES.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label} ({s.weight}%)
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => load(true)}
              className="min-h-[40px] px-3.5 py-2 text-xs font-semibold rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-amber-500/50 flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Segarkan</span>
            </button>
          </>
        }
      />

      {/* Progress Strip */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-bold text-slate-900 dark:text-white">
            Progres Penilaian Tahap {stage} ({activeClass.name})
          </span>
          <span className="font-mono font-bold text-amber-600 dark:text-amber-400 tabular-nums">
            {completedCount} / {targets.length} Target ({progressPct}%)
          </span>
        </div>
        <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
          <div
            className="h-full bg-amber-400 transition-all duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      {!windowState.open && (
        <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/35 flex items-center gap-3 text-xs text-slate-800 dark:text-slate-200">
          <Lock className="w-4 h-4 text-amber-500 shrink-0" />
          <span>
            {windowState.message} {isTeacher && '(Guru Pengampu tetap dapat menilai dengan akses bypass.)'}
          </span>
        </div>
      )}

      {/* Search & Filter Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nama siswa, peran, atau kategori penilai..."
            className="w-full min-h-[42px] pl-10 pr-4 py-2 text-xs sm:text-sm rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-amber-500"
          />
        </div>
        <div className="grid grid-cols-3 sm:inline-flex gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shrink-0">
          {[
            { id: 'ALL', label: `Semua (${targets.length})` },
            { id: 'PENDING', label: `Belum (${targets.length - completedCount})` },
            { id: 'DONE', label: `Sudah (${completedCount})` },
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setStatusFilter(f.id as any)}
              className={`min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                statusFilter === f.id
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <TableSkeleton rows={6} />
      ) : filteredTargets.length === 0 ? (
        <EmptyState
          icon={Users}
          title="Tidak Ada Target Penilaian"
          description={
            targets.length === 0
              ? `Belum ada anggota target penilaian di kelas ${activeClass.name}.`
              : 'Tidak ada anggota yang cocok dengan pencarian atau filter status ini.'
          }
          actionLabel={search || statusFilter !== 'ALL' ? 'Reset Filter' : undefined}
          onAction={
            search || statusFilter !== 'ALL'
              ? () => {
                  setSearch('');
                  setStatusFilter('ALL');
                }
              : undefined
          }
        />
      ) : (
        <>
          {/* Mobile Card List (< md) */}
          <div className="md:hidden space-y-2.5">
            {filteredTargets.map(({ student, category }) => {
              const mine = completedMap.get(student.uid);
              const scoreVal = Number(mine?.totalScore ?? (mine as any)?.finalScore ?? 0);
              return (
                <div
                  key={student.uid}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <p className="text-sm font-bold text-slate-900 dark:text-white truncate">{student.name}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {student.role} · {student.divisionName || 'Produksi'}
                    </p>
                    <div className="flex items-center gap-2 text-[11px]">
                      <span className="font-semibold text-amber-600 dark:text-amber-400">{category}</span>
                      <span aria-hidden="true">·</span>
                      {mine ? (
                        <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                          Skor: {scoreVal}
                        </span>
                      ) : (
                        <span className="text-slate-400">Belum dinilai</span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={isLocked}
                    onClick={() => openForm({ student, category })}
                    className="min-h-[44px] px-4 py-2 bg-amber-400 hover:bg-amber-300 disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-400 text-slate-950 font-bold text-xs rounded-xl whitespace-nowrap shrink-0"
                  >
                    {isLocked ? 'Terkunci' : mine ? 'Edit' : 'Nilai'}
                  </button>
                </div>
              );
            })}
          </div>

          {/* Desktop High-Density Table (md+) */}
          <div className="hidden md:block bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="px-4 py-3 font-semibold">Nama Anggota</th>
                  <th className="px-4 py-3 font-semibold">Peran &amp; Divisi</th>
                  <th className="px-4 py-3 font-semibold">Kategori Penilai</th>
                  <th className="px-4 py-3 font-semibold text-right">Status Skor</th>
                  <th className="px-4 py-3 font-semibold text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredTargets.map(({ student, category }) => {
                  const mine = completedMap.get(student.uid);
                  const scoreVal = Number(mine?.totalScore ?? (mine as any)?.finalScore ?? 0);
                  return (
                    <tr key={student.uid} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors">
                      <td className="px-4 py-3 font-bold text-slate-900 dark:text-white">{student.name}</td>
                      <td className="px-4 py-3 text-slate-500 dark:text-slate-400">
                        {student.role} · {student.divisionName || 'Produksi'}
                      </td>
                      <td className="px-4 py-3 font-semibold text-amber-600 dark:text-amber-400">{category}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-bold">
                        {mine ? (
                          <span className="text-emerald-600 dark:text-emerald-400">{scoreVal}</span>
                        ) : (
                          <span className="text-slate-400">Belum</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          disabled={isLocked}
                          onClick={() => openForm({ student, category })}
                          className="min-h-[36px] px-3.5 py-1.5 bg-amber-400 hover:bg-amber-300 disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-400 text-slate-950 font-bold rounded-lg whitespace-nowrap"
                        >
                          {isLocked ? 'Terkunci' : mine ? 'Edit Nilai' : 'Nilai'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Assessment Modal */}
      {selectedTarget && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveAssessment}
            className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5 my-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <p className="text-xs font-bold text-amber-600 dark:text-amber-400">
                  {selectedTarget.category} · Tahap {stage}
                </p>
                <h3 className="text-lg font-extrabold text-slate-900 dark:text-white font-display">
                  {selectedTarget.student.name}
                </h3>
                <p className="text-xs text-slate-500">
                  {selectedTarget.student.role} · {selectedTarget.student.divisionName || 'Produksi'}
                </p>
              </div>
              <button
                type="button"
                aria-label="Tutup formulir nilai"
                onClick={() => setSelectedTarget(null)}
                className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {(() => {
              const autoData = getAutoForStudent(selectedTarget.student);
              const autoScores =
                selectedTarget.student.role === 'Pemeran'
                  ? { kedisiplinan: autoData.kedisiplinan }
                  : { tanggung_jawab: autoData.tanggung_jawab, kehadiran: autoData.kehadiran };
              const previewTotal = computeAssessmentTotal(selectedTarget.student.role, manualScores, autoScores);
              const criteria = getCriteriaForRole(selectedTarget.student.role);

              return (
                <>
                  <div className="space-y-3 max-h-[48vh] overflow-y-auto pr-1">
                    {criteria.map((c) => {
                      if (c.source !== 'MANUAL') {
                        const autoVal =
                          c.source === 'AUTO_TASK'
                            ? autoData.tanggung_jawab
                            : c.source === 'AUTO_ATTENDANCE'
                            ? autoData.kehadiran
                            : autoData.kedisiplinan;
                        return (
                          <div
                            key={c.key}
                            className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/60 flex items-center justify-between gap-2 text-xs"
                          >
                            <div>
                              <span className="font-semibold text-slate-900 dark:text-white">{c.label}</span>
                              <span className="ml-2 text-slate-500">({c.weight}% · Otomatis)</span>
                            </div>
                            <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 tabular-nums shrink-0">
                              {autoVal}/4 ({SCORE_SCALE[autoVal || 3]?.label})
                            </span>
                          </div>
                        );
                      }

                      const curVal = manualScores[c.key] ?? 3;
                      return (
                        <div key={c.key} className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2.5">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-slate-900 dark:text-white">
                              {c.label} ({c.weight}%)
                            </span>
                            <span className="font-bold text-amber-600 dark:text-amber-400 shrink-0">
                              {curVal} — {SCORE_SCALE[curVal]?.label}
                            </span>
                          </div>
                          <div className="grid grid-cols-4 gap-2">
                            {[1, 2, 3, 4].map((v) => (
                              <button
                                key={v}
                                type="button"
                                onClick={() => setManualScores((prev) => ({ ...prev, [c.key]: v }))}
                                className={`min-h-[40px] py-1.5 text-xs font-bold rounded-xl border transition-colors ${
                                  curVal === v
                                    ? 'bg-amber-400 text-slate-950 border-amber-400 shadow-sm'
                                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-amber-500/50'
                                }`}
                              >
                                {v} · {SCORE_SCALE[v]?.label.split(' ')[0]}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="flex items-center justify-between p-4 rounded-xl bg-amber-500/10 border border-amber-500/35">
                    <span className="text-xs font-bold text-slate-900 dark:text-white">Estimasi Total Nilai</span>
                    <span className="text-2xl font-extrabold font-mono tabular-nums text-amber-600 dark:text-amber-400">
                      {previewTotal}
                    </span>
                  </div>
                </>
              );
            })()}

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Catatan Evaluasi (Wajib min. 15 karakter jika ada skor &le; 2)
              </label>
              <textarea
                rows={3}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="Tuliskan apresiasi atau saran perbaikan yang membangun..."
                className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none focus:border-amber-500"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSelectedTarget(null)}
                className="min-h-[42px] px-4 py-2 text-xs font-semibold rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 whitespace-nowrap"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingScore}
                className="min-h-[42px] px-5 py-2 text-xs font-bold rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-60 text-slate-950 whitespace-nowrap"
              >
                {savingScore ? 'Menyimpan...' : 'Simpan Penilaian'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

// ==========================================
// 2. RAPOR SAYA (2-GATE LOCK + RADAR CHART + PRINT PDF RESMI)
// ==========================================
export function MyGradeModule({ user, activeClass, classUsers, stageConfig, onNavigate }: AssessProps) {
  const [assessments, setAssessments] = useState<AssessmentItem[]>([]);
  const [deadlines, setDeadlines] = useState<DeadlineItem[]>([]);
  const [submissions, setSubmissions] = useState<DeadlineSubmission[]>([]);
  const [sessions, setSessions] = useState<AttendanceSession[]>([]);
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [weights, setWeights] = useState<AssessorWeightsConfig | undefined>(undefined);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const loadMyGrades = async () => {
      setLoading(true);
      try {
        const [a, d, sub, ses, rec, w] = await Promise.all([
          fetchClassCollection<AssessmentItem>('assessments', activeClass.id).catch(() => [] as AssessmentItem[]),
          fetchClassCollection<DeadlineItem>('deadlines', activeClass.id).catch(() => [] as DeadlineItem[]),
          fetchClassCollection<DeadlineSubmission>('deadlineSubmissions', activeClass.id).catch(() => [] as DeadlineSubmission[]),
          fetchClassCollection<AttendanceSession>('attendanceSessions', activeClass.id).catch(() => [] as AttendanceSession[]),
          fetchClassCollection<AttendanceRecord>('attendanceRecords', activeClass.id).catch(() => [] as AttendanceRecord[]),
          fetchAssessorWeights(activeClass.id).catch(() => undefined),
        ]);
        setAssessments(a);
        setDeadlines(d);
        setSubmissions(sub);
        setSessions(ses);
        setRecords(rec);
        setWeights(w);
      } finally {
        setLoading(false);
      }
    };
    loadMyGrades();
    return subscribeDataSync(
      ['assessments', 'assessorWeights', 'deadlines', 'deadlineSubmissions', 'attendanceSessions', 'attendanceRecords'],
      activeClass.id,
      loadMyGrades
    );
  }, [activeClass.id]);

  const liveAssessments = useMemo(
    () => recomputeAssessmentsWithLiveTasks(assessments, classUsers, deadlines, submissions, sessions, records),
    [assessments, classUsers, deadlines, submissions, sessions, records]
  );

  const isTeacher = isTeacherOrAdmin(user.role);
  const peerTargets = useMemo(() => getPeerTargets(user, classUsers), [user, classUsers]);
  const completedIds = useMemo(
    () =>
      new Set(
        liveAssessments.filter((a) => a.assessorId === user.uid && a.stage === stageConfig.currentStage).map((a) => a.studentId)
      ),
    [liveAssessments, user.uid, stageConfig.currentStage]
  );
  const incompleteTargets = peerTargets.filter((t) => !completedIds.has(t.student.uid));

  const windowState = isAssessmentWindowOpen(stageConfig.stageDeadlines[stageConfig.currentStage]);
  const gate1Blocked = !isTeacher && peerTargets.length > 0 && incompleteTargets.length > 0;
  const gate2Blocked = !isTeacher && !windowState.open;

  const gradeSummary = useMemo(
    () => calculateStudentFinalGrade(user, liveAssessments, weights),
    [user, liveAssessments, weights]
  );
  const myAssessments = useMemo(() => liveAssessments.filter((a) => a.studentId === user.uid), [liveAssessments, user.uid]);
  const predicate = getPredicate(gradeSummary.finalScore);

  const radarData = STAGES.map((s) => ({
    stage: s.label,
    nilai: gradeSummary.stageScores[s.key] ?? 0,
  }));

  if (loading) {
    return <CardSkeleton count={3} />;
  }

  if (gate1Blocked) {
    const done = peerTargets.length - incompleteTargets.length;
    const pct = Math.round((done / Math.max(1, peerTargets.length)) * 100);
    return (
      <div className="max-w-xl mx-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center mx-auto">
          <Lock className="w-6 h-6 text-amber-500" />
        </div>
        <div className="space-y-1.5">
          <h2 className="text-lg font-extrabold text-slate-900 dark:text-white font-display">
            Rapor Terkunci — Gate Penilaian 360°
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            Anda telah menyelesaikan <strong className="tabular-nums">{done} dari {peerTargets.length}</strong> target pada tahap{' '}
            <strong>{stageConfig.currentStage}</strong>. Lengkapi daftar berikut untuk membuka Rapor Nilai Anda.
          </p>
        </div>

        <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
          <div className="h-full bg-amber-400" style={{ width: `${pct}%` }} />
        </div>

        <div className="text-left divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 max-h-48 overflow-y-auto">
          {incompleteTargets.map((t) => (
            <div key={t.student.uid} className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">{t.student.name}</span>
              <span className="text-[11px] text-slate-500 shrink-0">{t.student.role}</span>
            </div>
          ))}
        </div>

        <button
          type="button"
          onClick={() => onNavigate?.('penilaian')}
          className="min-h-[44px] px-5 py-2.5 bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs rounded-xl whitespace-nowrap"
        >
          Isi {incompleteTargets.length} Penilaian Rekan Sekarang
        </button>
      </div>
    );
  }

  if (gate2Blocked) {
    return (
      <div className="max-w-xl mx-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 text-center space-y-3">
        <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center mx-auto">
          <Lock className="w-6 h-6 text-slate-400" />
        </div>
        <h2 className="text-lg font-extrabold text-slate-900 dark:text-white font-display">
          Jendela Penilaian Belum Terbuka / Ditutup
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">{windowState.message}</p>
      </div>
    );
  }

  const handleExportRapor = () => {
    exportToExcelXML(`Rapor_${user.name}`, [
      {
        name: 'Ringkasan Tahap',
        headers: ['Tahap', 'Bobot (%)', 'Skor'],
        rows: STAGES.map((s) => [s.label, s.weight, gradeSummary.stageScores[s.key] ?? 0]),
      },
      {
        name: 'Nilai Akhir',
        headers: ['Nama', 'Peran', 'Kelas', 'Nilai Akhir', 'Predikat'],
        rows: [[user.name, user.role, activeClass.name, gradeSummary.finalScore, predicate.letter]],
      },
      {
        name: 'Komentar Penilai',
        headers: ['Tahap', 'Kategori', 'Penilai', 'Skor', 'Komentar'],
        rows: myAssessments.map((a) => [
          a.stage,
          a.assessorCategory,
          a.assessorCategory === 'GURU' || a.assessorCategory === 'ATASAN' ? a.assessorName : 'Anonim',
          Number(a.totalScore ?? (a as any).finalScore ?? 0),
          a.comment || '-',
        ]),
      },
    ]);
  };

  const teacherName =
    classUsers.find((u) => u.role === 'Guru Pengampu')?.name || 'Guru Seni Budaya';
  const printDate = new Date().toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  return (
    <div className="space-y-6">
      {/* Official A4 Print-Only School Letterhead */}
      <div className="print-only border-b-2 border-slate-900 pb-4 mb-4">
        <div className="flex items-center justify-between gap-4">
          <img src={SCHOOL_LOGO_URL} alt="Logo SMPN 10" className="w-14 h-14 object-contain" />
          <div className="text-center flex-1">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
              Pemerintah Kota Samarinda · Dinas Pendidikan dan Kebudayaan
            </p>
            <h1 className="text-lg font-extrabold text-slate-900 uppercase">
              SMP Negeri 10 Samarinda
            </h1>
            <p className="text-xs font-semibold text-slate-700">
              Rapor Evaluasi Proyek Produksi Teater 360° · T.A. {activeClass.academicYear || '2025/2026'}
            </p>
          </div>
          <img src={MAPEL_LOGO_URL} alt="Logo Seni Budaya" className="w-14 h-14 object-contain rounded-xl" />
        </div>
      </div>

      {/* Screen Header */}
      <div className="print-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {activeClass.name} · {activeClass.troupeName} · {user.role} ({user.divisionName})
          </p>
          <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white mt-0.5 font-display">
            {user.name}
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Rapor Penilaian 360° Proyek Produksi Teater · {user.nis ? `NIS: ${user.nis}` : 'SMP Negeri 10 Samarinda'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 no-print shrink-0">
          <button
            type="button"
            onClick={handleExportRapor}
            className="min-h-[40px] px-4 py-2 text-xs font-bold rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Unduh Excel</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="min-h-[40px] px-4 py-2 text-xs font-semibold rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-900 dark:text-white flex items-center gap-1.5 whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Cetak PDF</span>
          </button>
        </div>
      </div>

      {/* Summary + Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="print-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 flex flex-col justify-center items-center text-center">
          <p className="text-xs text-slate-500 dark:text-slate-400">Nilai Akhir Kumulatif</p>
          <p className="text-5xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white my-3">
            {gradeSummary.finalScore}
          </p>
          <p className={`text-sm font-bold ${predicate.colorClass}`}>
            Predikat {predicate.letter} · {predicate.label}
          </p>
          <div className="grid grid-cols-2 gap-2 w-full mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 text-xs tabular-nums">
            <div>
              Guru: <span className="font-bold">{gradeSummary.categoryCounts.GURU}</span>
            </div>
            <div>
              Atasan: <span className="font-bold">{gradeSummary.categoryCounts.ATASAN}</span>
            </div>
            <div>
              Rekan: <span className="font-bold">{gradeSummary.categoryCounts.REKAN}</span>
            </div>
            <div>
              Anggota: <span className="font-bold">{gradeSummary.categoryCounts.BAWAHAN}</span>
            </div>
          </div>
        </div>

        <div className="lg:col-span-2 print-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-3 font-display">
            Capaian Per Tahap Produksi
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mb-4">
            {STAGES.map((st) => (
              <div
                key={st.key}
                className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800"
              >
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {st.label} ({st.weight}%)
                </p>
                <p className="text-lg font-extrabold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                  {gradeSummary.stageScores[st.key] ?? '—'}
                </p>
              </div>
            ))}
          </div>
          <div className="h-52 w-full no-print">
            <ResponsiveContainer width="100%" height="100%">
              <RadarChart data={radarData}>
                <PolarGrid stroke="#64748b" opacity={0.35} />
                <PolarAngleAxis dataKey="stage" tick={{ fontSize: 11, fill: '#64748b' }} />
                <Radar name="Nilai" dataKey="nilai" stroke="#f59e0b" fill="#f59e0b" fillOpacity={0.35} />
                <Tooltip />
              </RadarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Feedback List */}
      <div className="print-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-3">
        <h3 className="text-sm font-bold text-slate-900 dark:text-white font-display">
          Catatan &amp; Umpan Balik Penilai ({myAssessments.length})
        </h3>
        {myAssessments.length === 0 ? (
          <EmptyState
            icon={Award}
            title="Belum Ada Penilaian Masuk"
            description="Catatan evaluasi dari guru, pimpinan divisi, dan rekan akan tampil di sini setelah penilaian disimpan."
          />
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {myAssessments.map((a) => {
              const showName = a.assessorCategory === 'GURU' || a.assessorCategory === 'ATASAN';
              return (
                <div key={a.id} className="py-3.5 text-xs flex items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-slate-500 dark:text-slate-400">
                      <span className="font-bold text-amber-600 dark:text-amber-400">{a.assessorCategory}</span>
                      <span aria-hidden="true">·</span>
                      <span>{showName ? a.assessorName : 'Anonim'}</span>
                      <span aria-hidden="true">·</span>
                      <span>{a.stage}</span>
                    </div>
                    <p className="text-slate-800 dark:text-slate-200 mt-1 leading-relaxed">
                      {a.comment || 'Tidak ada catatan tertulis.'}
                    </p>
                  </div>
                  <span className="font-mono font-bold text-sm text-slate-900 dark:text-white tabular-nums shrink-0">
                    {Number(a.totalScore ?? (a as any).finalScore ?? 0)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Formal Print-Only Signature Footer */}
      <div className="print-only pt-8">
        <div className="grid grid-cols-2 gap-8 text-xs text-slate-900">
          <div>
            <p>Mengetahui,</p>
            <p className="font-bold">Guru Pengampu Seni Teater</p>
            <div className="h-16" />
            <p className="font-bold underline">{teacherName}</p>
          </div>
          <div className="text-right">
            <p>Samarinda, {printDate}</p>
            <p className="font-bold">Siswa Peserta Produksi</p>
            <div className="h-16" />
            <p className="font-bold underline">{user.name}</p>
          </div>
        </div>
      </div>
    </div>
  );
}

// ==========================================
// 3. MODERASI ANOMALI
// ==========================================
export function ModerationModule({ user, activeClass, classUsers }: AssessProps) {
  const { showToast } = useToast();
  const [tab, setTab] = useState<'anomalies' | 'all' | 'history'>('anomalies');
  const [assessments, setAssessments] = useState<AssessmentItem[]>([]);
  const [deadlines, setDeadlines] = useState<DeadlineItem[]>([]);
  const [submissions, setSubmissions] = useState<DeadlineSubmission[]>([]);
  const [sessions, setSessions] = useState<AttendanceSession[]>([]);
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [history, setHistory] = useState<AssessmentHistoryItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const loadModeration = async () => {
      setLoading(true);
      try {
        const [a, h, d, sub, ses, rec] = await Promise.all([
          fetchClassCollection<AssessmentItem>('assessments', activeClass.id).catch(() => [] as AssessmentItem[]),
          fetchClassCollection<AssessmentHistoryItem>('assessmentHistory', activeClass.id).catch(() => [] as AssessmentHistoryItem[]),
          fetchClassCollection<DeadlineItem>('deadlines', activeClass.id).catch(() => [] as DeadlineItem[]),
          fetchClassCollection<DeadlineSubmission>('deadlineSubmissions', activeClass.id).catch(() => [] as DeadlineSubmission[]),
          fetchClassCollection<AttendanceSession>('attendanceSessions', activeClass.id).catch(() => [] as AttendanceSession[]),
          fetchClassCollection<AttendanceRecord>('attendanceRecords', activeClass.id).catch(() => [] as AttendanceRecord[]),
        ]);
        setAssessments(a);
        setHistory(h);
        setDeadlines(d);
        setSubmissions(sub);
        setSessions(ses);
        setRecords(rec);
      } finally {
        setLoading(false);
      }
    };
    loadModeration();
    return subscribeDataSync(
      ['assessments', 'assessmentHistory', 'deadlines', 'deadlineSubmissions', 'attendanceSessions', 'attendanceRecords'],
      activeClass.id,
      loadModeration
    );
  }, [activeClass.id]);

  const liveAssessments = useMemo(
    () => recomputeAssessmentsWithLiveTasks(assessments, classUsers, deadlines, submissions, sessions, records),
    [assessments, classUsers, deadlines, submissions, sessions, records]
  );

  const anomalies = useMemo(() => detectAnomalies(liveAssessments), [liveAssessments]);

  const handleDelete = async (item: AssessmentItem) => {
    try {
      await deleteAssessmentWithHistory(item, user, 'Dihapus oleh Guru pada modul Moderasi');
      setAssessments((prev) => prev.filter((a) => a.id !== item.id));
      showToast('Penilaian anomali dihapus dan dicatat ke riwayat.', 'info');
    } catch {
      showToast('Gagal menghapus penilaian anomali.', 'error');
    }
  };

  return (
    <div className="space-y-5">
      <SectionHeader
        eyebrow="Kontrol Kualitas Penilaian"
        title="Moderasi Penilaian & Deteksi Anomali"
        subtitle="Tinjau penilaian ekstrem, pola seragam, atau selisih signifikan terhadap skor sistem."
      />

      <SegmentedTabs
        value={tab}
        onChange={setTab}
        items={[
          { id: 'anomalies', label: `Anomali (${anomalies.length})` },
          { id: 'all', label: `Semua (${liveAssessments.length})` },
          { id: 'history', label: `Riwayat (${history.length})` },
        ]}
      />

      {loading ? (
        <TableSkeleton rows={5} />
      ) : tab === 'anomalies' ? (
        <div className="space-y-3">
          {anomalies.length === 0 ? (
            <EmptyState
              icon={ShieldAlert}
              title="Tidak Ada Penilaian Anomali"
              description="Seluruh penilaian yang masuk berada dalam batas kewajaran."
            />
          ) : (
            anomalies.map(({ assessment, reasons, severity }) => {
              const assessorUser = classUsers.find((u) => u.uid === assessment.assessorId);
              return (
                <div
                  key={assessment.id}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span
                        className={`font-bold ${
                          severity === 'HIGH'
                            ? 'text-rose-500'
                            : severity === 'MEDIUM'
                            ? 'text-amber-500'
                            : 'text-blue-500'
                        }`}
                      >
                        {severity}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {assessment.assessorName} &rarr; {assessment.studentName}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono font-bold tabular-nums">
                        Skor: {Number(assessment.totalScore ?? (assessment as any).finalScore ?? 0)}
                      </span>
                    </div>
                    {reasons.map((r, idx) => (
                      <p key={idx} className="text-xs text-slate-600 dark:text-slate-300">
                        • {r}
                      </p>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <a
                      href={buildWhatsAppUrl(
                        assessorUser?.phone,
                        `Halo ${assessment.assessorName}, mohon klarifikasi penilaian untuk ${assessment.studentName} pada tahap ${assessment.stage}.`
                      )}
                      target="_blank"
                      rel="noreferrer"
                      className="min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-xl bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>WA Klarifikasi</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => handleDelete(assessment)}
                      className="min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-xl bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Hapus</span>
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : tab === 'all' ? (
        liveAssessments.length === 0 ? (
          <EmptyState
            icon={Award}
            title="Belum Ada Data Penilaian"
            description="Belum ada skor 360° yang tersimpan di kelas ini."
          />
        ) : (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="px-4 py-3 font-semibold">Penilai</th>
                  <th className="px-4 py-3 font-semibold">Dinilai</th>
                  <th className="px-4 py-3 font-semibold">Tahap</th>
                  <th className="px-4 py-3 font-semibold text-right">Nilai</th>
                  <th className="px-4 py-3 font-semibold text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {liveAssessments.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3">
                      {a.assessorName} ({a.assessorCategory})
                    </td>
                    <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white">{a.studentName}</td>
                    <td className="px-4 py-3">{a.stage}</td>
                    <td className="px-4 py-3 text-right font-mono font-bold tabular-nums">
                      {Number(a.totalScore ?? (a as any).finalScore ?? 0)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => handleDelete(a)}
                        className="text-rose-500 hover:underline font-semibold"
                      >
                        Hapus
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : history.length === 0 ? (
        <EmptyState
          icon={ShieldAlert}
          title="Riwayat Moderasi Kosong"
          description="Perubahan atau penghapusan nilai oleh guru akan tercatat di sini."
        />
      ) : (
        <div className="space-y-2.5">
          {history.map((h) => (
            <div
              key={h.id}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2"
            >
              <div>
                <span className="font-bold text-amber-600 dark:text-amber-400">{h.action}</span> ·{' '}
                <span className="font-semibold text-slate-900 dark:text-white">
                  {h.studentName || h.studentId}
                </span>{' '}
                oleh {h.editedByName || h.editedBy}
                <p className="text-slate-500 mt-0.5">{h.reason}</p>
              </div>
              <span className="font-mono text-slate-400 tabular-nums shrink-0">
                {new Date(h.createdAt).toLocaleString('id-ID')}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ==========================================
// 4. REKAP NILAI KELAS
// ==========================================
export function GradeRecapModule({ user, activeClass, classUsers }: AssessProps) {
  const { showToast } = useToast();
  const [assessments, setAssessments] = useState<AssessmentItem[]>([]);
  const [deadlines, setDeadlines] = useState<DeadlineItem[]>([]);
  const [submissions, setSubmissions] = useState<DeadlineSubmission[]>([]);
  const [sessions, setSessions] = useState<AttendanceSession[]>([]);
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [weights, setWeights] = useState<AssessorWeightsConfig | undefined>(undefined);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [syncingAuto, setSyncingAuto] = useState(false);

  const loadRecap = async (forceRefresh = false) => {
    setLoading(true);
    try {
      const [a, d, sub, ses, rec, w] = await Promise.all([
        fetchClassCollection<AssessmentItem>('assessments', activeClass.id, { forceRefresh }).catch(() => [] as AssessmentItem[]),
        fetchClassCollection<DeadlineItem>('deadlines', activeClass.id, { forceRefresh }).catch(() => [] as DeadlineItem[]),
        fetchClassCollection<DeadlineSubmission>('deadlineSubmissions', activeClass.id, { forceRefresh }).catch(() => [] as DeadlineSubmission[]),
        fetchClassCollection<AttendanceSession>('attendanceSessions', activeClass.id, { forceRefresh }).catch(() => [] as AttendanceSession[]),
        fetchClassCollection<AttendanceRecord>('attendanceRecords', activeClass.id, { forceRefresh }).catch(() => [] as AttendanceRecord[]),
        fetchAssessorWeights(activeClass.id).catch(() => undefined),
      ]);
      setAssessments(a);
      setDeadlines(d);
      setSubmissions(sub);
      setSessions(ses);
      setRecords(rec);
      setWeights(w);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadRecap(false);
    return subscribeDataSync(
      ['assessments', 'assessorWeights', 'deadlines', 'deadlineSubmissions', 'attendanceSessions', 'attendanceRecords'],
      activeClass.id,
      () => loadRecap(false)
    );
  }, [activeClass.id]);

  const liveAssessments = useMemo(
    () => recomputeAssessmentsWithLiveTasks(assessments, classUsers, deadlines, submissions, sessions, records),
    [assessments, classUsers, deadlines, submissions, sessions, records]
  );

  const changedAssessments = useMemo(() => {
    const rawMap = new Map(assessments.map((a) => [a.id, a]));
    return liveAssessments.filter((live) => {
      const raw = rawMap.get(live.id);
      if (!raw) return false;
      return (
        Number(raw.totalScore ?? 0) !== Number(live.totalScore ?? 0) ||
        JSON.stringify(raw.autoScores || {}) !== JSON.stringify(live.autoScores || {})
      );
    });
  }, [assessments, liveAssessments]);

  const isTeacher = isTeacherOrAdmin(user.role);

  const handlePersistAutoRecalc = async () => {
    if (!isTeacher || changedAssessments.length === 0) return;
    setSyncingAuto(true);
    try {
      const rawMap = new Map(assessments.map((a) => [a.id, a]));
      const now = new Date().toISOString();
      for (const updated of changedAssessments) {
        const raw = rawMap.get(updated.id);
        await saveAssessmentWithHistory(
          { ...updated, version: (raw?.version || 1) + 1, updatedAt: now },
          user,
          Number(raw?.totalScore ?? 0),
          'Sinkronisasi otomatis Tanggung Jawab / Kedisiplinan dari pengumpulan tugas tepat waktu'
        );
      }
      setAssessments(liveAssessments);
      showToast(`${changedAssessments.length} form 360° berhasil diperbarui di database.`, 'success');
    } catch {
      showToast('Gagal menyimpan pembaruan nilai otomatis.', 'error');
    } finally {
      setSyncingAuto(false);
    }
  };

  const students = classUsers.filter((u) => !['Super Admin', 'Admin', 'Guru Pengampu'].includes(u.role));
  const anomaliesByStudent = useMemo(() => {
    const map = new Set<string>();
    detectAnomalies(liveAssessments).forEach((f) => map.add(f.assessment.studentId));
    return map;
  }, [liveAssessments]);

  const recapRows = useMemo(() => {
    return students
      .filter(
        (s) =>
          s.name.toLowerCase().includes(search.toLowerCase()) ||
          s.role.toLowerCase().includes(search.toLowerCase())
      )
      .map((student) => {
        const res = calculateStudentFinalGrade(student, liveAssessments, weights);
        return { student, ...res, hasAnomaly: anomaliesByStudent.has(student.uid) };
      });
  }, [students, liveAssessments, weights, search, anomaliesByStudent]);

  const handleExport = () => {
    exportToExcelXML(`Rekap_Nilai_${activeClass.name}`, [
      {
        name: 'Rekap Nilai',
        headers: ['Nama Siswa', 'Peran', 'Divisi', 'Persiapan', 'Pelaksanaan', 'Pertunjukan', 'Pasca', 'Nilai Akhir', 'Predikat'],
        rows: recapRows.map((r) => [
          r.student.name,
          r.student.role,
          r.student.divisionName || '',
          r.stageScores.PERSIAPAN ?? 0,
          r.stageScores.PELAKSANAAN ?? 0,
          r.stageScores.PERTUNJUKAN ?? 0,
          r.stageScores.PASCA ?? 0,
          r.finalScore,
          getPredicate(r.finalScore).letter,
        ]),
      },
      {
        name: 'Komentar',
        headers: ['Siswa', 'Penilai', 'Kategori', 'Tahap', 'Nilai', 'Komentar'],
        rows: liveAssessments.map((a) => [
          a.studentName,
          a.assessorName,
          a.assessorCategory,
          a.stage,
          Number(a.totalScore ?? (a as any).finalScore ?? 0),
          a.comment || '',
        ]),
      },
    ]);
  };

  return (
    <div className="space-y-5">
      <SectionHeader
        eyebrow="Laporan Nilai Kelas"
        title={`Rekap Nilai 360° (${activeClass.name})`}
        subtitle="Nilai akhir terbobot 4 tahap produksi dan 4 kategori penilai dengan Tanggung Jawab/Kedisiplinan otomatis."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isTeacher && changedAssessments.length > 0 && (
              <button
                type="button"
                onClick={handlePersistAutoRecalc}
                disabled={syncingAuto}
                className="min-h-[40px] px-3.5 py-2 bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white font-semibold text-xs rounded-xl border border-slate-700 flex items-center gap-1.5 whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-amber-400 ${syncingAuto ? 'animate-spin' : ''}`} />
                <span>Simpan {changedAssessments.length} Koreksi Otomatis</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleExport}
              className="min-h-[40px] px-4 py-2 bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs rounded-xl flex items-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Excel (2 Sheet)</span>
            </button>
          </div>
        }
      />

      <FilterBar
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Cari nama siswa atau peran..."
      />

      {loading ? (
        <TableSkeleton rows={6} />
      ) : recapRows.length === 0 ? (
        <EmptyState
          icon={Users}
          title="Tidak Ada Data Siswa"
          description="Belum ada siswa yang sesuai dengan pencarian di kelas ini."
          actionLabel={search ? 'Hapus Pencarian' : undefined}
          onAction={search ? () => setSearch('') : undefined}
        />
      ) : (
        <>
          {/* Mobile Stacked Cards (< md) */}
          <div className="md:hidden space-y-2.5">
            {recapRows.map((r) => (
              <div
                key={r.student.uid}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                      {r.student.name}
                      {r.hasAnomaly && <AlertTriangle className="w-3.5 h-3.5 text-amber-500 inline ml-1" />}
                    </p>
                    <p className="text-xs text-slate-500 truncate">{r.student.role}</p>
                  </div>
                  <span className="text-lg font-extrabold font-mono tabular-nums text-amber-600 dark:text-amber-400 shrink-0">
                    {r.finalScore}
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800 text-center text-[11px] tabular-nums">
                  <div>
                    <p className="text-slate-400">Prs</p>
                    <p className="font-mono font-bold">{r.stageScores.PERSIAPAN ?? '—'}</p>
                  </div>
                  <div>
                    <p className="text-slate-400">Plk</p>
                    <p className="font-mono font-bold">{r.stageScores.PELAKSANAAN ?? '—'}</p>
                  </div>
                  <div>
                    <p className="text-slate-400">Prt</p>
                    <p className="font-mono font-bold">{r.stageScores.PERTUNJUKAN ?? '—'}</p>
                  </div>
                  <div>
                    <p className="text-slate-400">Psc</p>
                    <p className="font-mono font-bold">{r.stageScores.PASCA ?? '—'}</p>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop Table (md+) */}
          <div className="hidden md:block bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="px-4 py-3 font-semibold">Nama Siswa</th>
                  <th className="px-4 py-3 font-semibold">Peran</th>
                  <th className="px-4 py-3 font-semibold text-right">Persiapan</th>
                  <th className="px-4 py-3 font-semibold text-right">Pelaksanaan</th>
                  <th className="px-4 py-3 font-semibold text-right">Pertunjukan</th>
                  <th className="px-4 py-3 font-semibold text-right">Pasca</th>
                  <th className="px-4 py-3 font-semibold text-right">Nilai Akhir</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {recapRows.map((r) => (
                  <tr key={r.student.uid} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3 font-bold text-slate-900 dark:text-white">
                      {r.student.name}
                      {r.hasAnomaly && <AlertTriangle className="w-3.5 h-3.5 text-amber-500 inline ml-1.5" />}
                    </td>
                    <td className="px-4 py-3 text-slate-500 dark:text-slate-400">{r.student.role}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{r.stageScores.PERSIAPAN ?? '—'}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{r.stageScores.PELAKSANAAN ?? '—'}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{r.stageScores.PERTUNJUKAN ?? '—'}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{r.stageScores.PASCA ?? '—'}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-extrabold text-amber-600 dark:text-amber-400">
                      {r.finalScore}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

// ==========================================
// 5. KELOLA TAHAPAN & JADWAL PENILAIAN
// ==========================================
export function StageManagerModule({
  user,
  activeClass,
  stageConfig,
  mode = 'stages',
}: AssessProps & { mode?: 'stages' | 'assessment-schedule' }) {
  const { showToast } = useToast();
  const [draft, setDraft] = useState<StageManagerConfig>(stageConfig);
  const [deadlines, setDeadlines] = useState<DeadlineItem[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(stageConfig);
  }, [stageConfig]);

  useEffect(() => {
    if (mode !== 'stages') return;
    fetchClassCollection<DeadlineItem>('deadlines', activeClass.id).then(setDeadlines);
    return subscribeDataSync(['deadlines'], activeClass.id, () => {
      fetchClassCollection<DeadlineItem>('deadlines', activeClass.id).then(setDeadlines);
    });
  }, [activeClass.id, mode]);

  const handleSave = async () => {
    setSaving(true);
    try {
      await saveStageConfig(activeClass.id, { ...draft, updatedBy: user.uid, updatedByName: user.name });
      showToast('Konfigurasi tahapan & jadwal penilaian disimpan ke Firestore.', 'success');
    } finally {
      setSaving(false);
    }
  };

  const pendingPrevious = deadlines.filter((d) => d.status === 'PENDING' && d.stage !== draft.currentStage);

  const handleCarryOver = async () => {
    const count = await carryOverDeadlines(activeClass.id, pendingPrevious, draft.currentStage);
    showToast(`${count} tugas belum selesai dipindahkan ke tahap ${draft.currentStage}.`, 'success');
  };

  return (
    <div className="space-y-5">
      <SectionHeader
        eyebrow="Manajemen Jadwal Produksi"
        title={mode === 'stages' ? 'Kelola Tahapan Produksi' : 'Jadwal Jendela Penilaian 360°'}
        subtitle={
          mode === 'stages'
            ? 'Atur tahap produksi aktif dan carry-over tugas tertunda.'
            : 'Atur tanggal buka dan tutup pengisian nilai 360° per tahapan.'
        }
        actions={
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="min-h-[40px] px-5 py-2 bg-amber-400 hover:bg-amber-300 disabled:opacity-60 text-slate-950 font-bold text-xs rounded-xl whitespace-nowrap"
          >
            {saving ? 'Menyimpan...' : 'Simpan Pengaturan'}
          </button>
        }
      />

      <StageStepper currentStage={draft.currentStage} />

      {mode === 'stages' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white font-display">
            Pilih Tahap Aktif Kelas {activeClass.name}
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {STAGES.map((st) => {
              const active = draft.currentStage === st.key;
              return (
                <button
                  key={st.key}
                  type="button"
                  onClick={() => setDraft((prev) => ({ ...prev, currentStage: st.key }))}
                  className={`p-4 rounded-xl border text-left transition-colors ${
                    active
                      ? 'bg-amber-400/15 border-amber-400 text-slate-900 dark:text-white'
                      : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-amber-500/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold">
                      {st.label} ({st.weight}%)
                    </p>
                    {active && <Check className="w-3.5 h-3.5 text-amber-500 shrink-0" />}
                  </div>
                  <p className="text-[11px] opacity-80 mt-1">{st.desc}</p>
                </button>
              );
            })}
          </div>
          {pendingPrevious.length > 0 && (
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <span>Ditemukan {pendingPrevious.length} tugas tahap lain yang masih berstatus PENDING.</span>
              <button
                type="button"
                onClick={handleCarryOver}
                className="min-h-[38px] px-3.5 py-1.5 bg-slate-900 dark:bg-slate-800 text-white rounded-lg font-semibold whitespace-nowrap self-start sm:self-center"
              >
                Carry-Over ke {draft.currentStage}
              </button>
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {STAGES.map((st) => {
          const entry = draft.stageDeadlines[st.key];
          return (
            <div
              key={st.key}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3"
            >
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">{st.label}</h4>
                <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={mode === 'stages' ? entry.enabled : entry.assessmentEnabled}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        stageDeadlines: {
                          ...prev.stageDeadlines,
                          [st.key]: {
                            ...entry,
                            [mode === 'stages' ? 'enabled' : 'assessmentEnabled']: e.target.checked,
                          },
                        },
                      }))
                    }
                    className="w-4 h-4 rounded"
                  />
                  <span>Aktif</span>
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Tanggal Mulai</label>
                  <input
                    type="date"
                    value={mode === 'stages' ? entry.startDate : entry.assessmentStartDate}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        stageDeadlines: {
                          ...prev.stageDeadlines,
                          [st.key]: {
                            ...entry,
                            [mode === 'stages' ? 'startDate' : 'assessmentStartDate']: e.target.value,
                          },
                        },
                      }))
                    }
                    className="w-full min-h-[40px] px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Tanggal Selesai</label>
                  <input
                    type="date"
                    value={mode === 'stages' ? entry.endDate : entry.assessmentEndDate}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        stageDeadlines: {
                          ...prev.stageDeadlines,
                          [st.key]: {
                            ...entry,
                            [mode === 'stages' ? 'endDate' : 'assessmentEndDate']: e.target.value,
                          },
                        },
                      }))
                    }
                    className="w-full min-h-[40px] px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
