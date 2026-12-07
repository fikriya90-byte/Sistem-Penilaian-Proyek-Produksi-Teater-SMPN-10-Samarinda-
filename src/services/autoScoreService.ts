import {
  ASSESSMENT_MATRIX,
  DEFAULT_ASSESSOR_WEIGHTS,
  DeadlineTemplate,
  SCORE_SCALE,
  STAGES,
  STUDENT_ROLES,
  getCriteriaForRole,
  getDivisionForRole,
} from '../constants';
import {
  AnomalyFlag,
  AssessmentItem,
  AssessorCategory,
  AssessorWeightsConfig,
  AttendanceRecord,
  AttendanceSession,
  DeadlineItem,
  DeadlineSubmission,
  ProductionStage,
  StageDeadlineEntry,
  UserProfile,
  UserRole,
} from '../types';

export function isTaskRelevantToStudent(task: DeadlineItem, student: UserProfile): boolean {
  if (task.status === 'CANCELLED') return false;
  if (task.targetScope === 'SEMUA') return true;
  if (task.targetScope === 'PERAN') {
    if (task.targetRole && task.targetRole === student.role) return true;
    if (task.targetRoles && task.targetRoles.includes(student.role)) return true;
    return false;
  }
  if (task.targetScope === 'DIVISI') {
    const resolvedDivision = student.divisionName || getDivisionForRole(student.role).divisionName;
    return Boolean(task.targetDivision && resolvedDivision === task.targetDivision);
  }
  if (task.targetScope === 'CUSTOM') {
    return Boolean(task.targetUserIds?.includes(student.uid));
  }
  return true;
}

export function isTemplateMatchingRoleFilter(tpl: DeadlineTemplate, roleFilter: string): boolean {
  if (roleFilter === 'ALL') return true;
  if (roleFilter === 'SEMUA_KOORDINATOR') {
    return Boolean(
      tpl.targetRoles?.some((r) => r.startsWith('Koordinator ')) ||
        tpl.targetRole?.startsWith('Koordinator ')
    );
  }
  if (tpl.targetScope === 'SEMUA') return true;
  if (tpl.targetRole === roleFilter) return true;
  if (tpl.targetRoles?.includes(roleFilter)) return true;
  if (tpl.targetDivision === roleFilter) return true;
  if (STUDENT_ROLES.includes(roleFilter as UserRole) && tpl.targetScope === 'DIVISI' && tpl.targetDivision) {
    return getDivisionForRole(roleFilter).divisionName === tpl.targetDivision;
  }
  return false;
}

export function isSessionRelevantToStudent(session: AttendanceSession, student: UserProfile): boolean {
  if (session.targetScope === 'SEMUA') return true;
  if (session.targetScope === 'PENGURUS_INTI') {
    return ['Pimpinan Produksi', 'Sekretaris', 'Bendahara'].includes(student.role);
  }
  if (session.targetScope === 'PEMAIN_MUSIK') {
    return student.role === 'Pemeran' || student.role.includes('Tata Musik');
  }
  if (session.targetScope === 'DIVISI') {
    const resolvedDivision = student.divisionName || getDivisionForRole(student.role).divisionName;
    return Boolean(session.targetDivision && resolvedDivision === session.targetDivision);
  }
  if (session.targetScope === 'PERAN') {
    return Boolean(session.targetRole && student.role === session.targetRole);
  }
  if (session.targetScope === 'CUSTOM') {
    return Boolean(session.targetUserIds?.includes(student.uid));
  }
  return true;
}

export function computeTaskResponsibility(
  student: UserProfile,
  tasks: DeadlineItem[],
  submissions: DeadlineSubmission[],
  stage: ProductionStage
): { score: number; pctOnTime: number; total: number; completed: number; missedCritical: number } {
  const relevant = tasks.filter((t) => t.stage === stage && isTaskRelevantToStudent(t, student));
  if (relevant.length === 0) {
    return { score: 3, pctOnTime: 100, total: 0, completed: 0, missedCritical: 0 };
  }

  let onTimeCount = 0;
  let completed = 0;
  let missedCritical = 0;
  let lateCritical = 0;

  for (const t of relevant) {
    const sub = submissions.find((s) => s.deadlineId === t.id && s.studentId === student.uid);
    if (!sub || sub.status === 'BELUM') {
      if (t.isCritical || t.priority === 'CRITICAL') missedCritical++;
      continue;
    }
    completed++;
    if (sub.status === 'SELESAI') {
      const dueMs = new Date(`${t.dueDate.slice(0, 10)}T23:59:59`).getTime();
      const subMs = new Date(sub.submittedAt).getTime();
      const diffMs = subMs - dueMs;
      if (diffMs <= 0 || isNaN(diffMs)) {
        onTimeCount++;
      } else if (t.isCritical || t.priority === 'CRITICAL') {
        lateCritical++;
      }
    } else if (sub.status === 'TERLAMBAT' && (t.isCritical || t.priority === 'CRITICAL')) {
      lateCritical++;
    }
  }

  const pctOnTime = (onTimeCount / relevant.length) * 100;
  if (missedCritical > 0) {
    return { score: 1, pctOnTime, total: relevant.length, completed, missedCritical };
  }

  let score = 1;
  if (pctOnTime >= 90 && lateCritical === 0) score = 4;
  else if (pctOnTime >= 75 && lateCritical === 0) score = 3;
  else if (pctOnTime >= 50) score = 2;
  else score = 1;

  return { score, pctOnTime, total: relevant.length, completed, missedCritical };
}

export function computeAttendanceScore(
  student: UserProfile,
  sessions: AttendanceSession[],
  records: AttendanceRecord[],
  stage: ProductionStage
): { score: number; pctPresent: number; total: number; alpaCount: number; fatalAlpa: boolean } {
  const relevant = sessions.filter((s) => s.stage === stage && isSessionRelevantToStudent(s, student));
  if (relevant.length === 0) {
    return { score: 3, pctPresent: 100, total: 0, alpaCount: 0, fatalAlpa: false };
  }

  let validCount = 0;
  let alpaCount = 0;
  let fatalAlpa = false;

  for (const s of relevant) {
    const rec = records.find((r) => r.sessionId === s.id && r.studentId === student.uid);
    if (!rec) {
      if (!s.isOpen) {
        alpaCount++;
        if (s.activityType === 'Gladi' || s.activityType === 'Pementasan') fatalAlpa = true;
      }
      continue;
    }
    if (rec.status === 'Hadir' || rec.status === 'Izin' || rec.status === 'Sakit') {
      validCount++;
    } else if (rec.status === 'Alpa') {
      alpaCount++;
      if (s.activityType === 'Gladi' || s.activityType === 'Pementasan') fatalAlpa = true;
    }
  }

  const pctPresent = (validCount / relevant.length) * 100;
  let score = 1;
  if (pctPresent >= 95) score = 4;
  else if (pctPresent >= 85) score = 3;
  else if (pctPresent >= 70) score = 2;
  else score = 1;

  if ((alpaCount >= 3 || fatalAlpa) && score > 2) {
    score = 2;
  }

  return { score, pctPresent, total: relevant.length, alpaCount, fatalAlpa };
}

export function computePemeranDiscipline(taskScore: number, attendScore: number): number {
  return Math.max(1, Math.min(4, Math.floor((taskScore + attendScore) / 2)));
}

export function computeAssessmentTotal(
  role: string,
  manualScores: Record<string, number>,
  autoScores: { tanggung_jawab?: number; kehadiran?: number; kedisiplinan?: number }
): number {
  const criteria = getCriteriaForRole(role);
  let weightedSum = 0;
  let totalWeight = 0;

  for (const c of criteria) {
    let raw = 3;
    if (c.source === 'MANUAL') {
      raw = manualScores[c.key] ?? 3;
    } else if (c.source === 'AUTO_TASK') {
      raw = autoScores.tanggung_jawab ?? 3;
    } else if (c.source === 'AUTO_ATTENDANCE') {
      raw = autoScores.kehadiran ?? 3;
    } else if (c.source === 'AUTO_DISCIPLINE') {
      raw = autoScores.kedisiplinan ?? 3;
    }
    const safeRaw = Number.isFinite(raw) ? Math.max(1, Math.min(4, Math.round(raw))) : 3;
    const converted = SCORE_SCALE[safeRaw]?.value ?? 80;
    weightedSum += converted * c.weight;
    totalWeight += c.weight;
  }

  let total = totalWeight > 0 ? Math.round(weightedSum / totalWeight) : 0;

  // Safety nets from Blueprint 2.9
  if (role !== 'Pemeran' && autoScores.tanggung_jawab === 1) {
    total = Math.min(total, 70);
  }
  if (role === 'Pemeran' && (autoScores.kedisiplinan ?? 3) <= 2) {
    total = Math.min(total, 75);
  }

  return total;
}

export function recomputeAssessmentsWithLiveTasks(
  assessments: AssessmentItem[],
  classUsers: UserProfile[],
  deadlines: DeadlineItem[],
  submissions: DeadlineSubmission[],
  sessions: AttendanceSession[],
  records: AttendanceRecord[]
): AssessmentItem[] {
  const userMap = new Map(classUsers.map((u) => [u.uid, u]));
  const autoCache = new Map<string, { tanggung_jawab?: number; kehadiran?: number; kedisiplinan?: number }>();

  return assessments.map((a) => {
    const cacheKey = `${a.studentId}:${a.stage}`;
    let freshAuto = autoCache.get(cacheKey);
    const matchedStudent = userMap.get(a.studentId) || {
      uid: a.studentId,
      name: a.studentName,
      email: '',
      role: (a.studentRole as UserRole) || 'Pemeran',
      divisionName: a.studentDivision || getDivisionForRole(a.studentRole).divisionName,
      classId: a.classId,
      isActive: true,
      createdAt: a.createdAt,
      updatedAt: a.updatedAt,
    };

    if (!freshAuto) {
      const hasRelevantTasks = deadlines.some(
        (d) => d.stage === a.stage && isTaskRelevantToStudent(d, matchedStudent)
      );
      const hasRelevantSessions = sessions.some(
        (s) => s.stage === a.stage && isSessionRelevantToStudent(s, matchedStudent)
      );
      const taskScore = hasRelevantTasks
        ? computeTaskResponsibility(matchedStudent, deadlines, submissions, a.stage).score
        : (a.autoScores?.tanggung_jawab ?? a.autoScores?.kedisiplinan ?? 3);
      const attendScore = hasRelevantSessions
        ? computeAttendanceScore(matchedStudent, sessions, records, a.stage).score
        : (a.autoScores?.kehadiran ?? 3);

      freshAuto =
        matchedStudent.role === 'Pemeran'
          ? {
              kedisiplinan:
                hasRelevantTasks || hasRelevantSessions
                  ? computePemeranDiscipline(taskScore, attendScore)
                  : (a.autoScores?.kedisiplinan ?? 3),
            }
          : {
              tanggung_jawab: taskScore,
              kehadiran: attendScore,
            };
      autoCache.set(cacheKey, freshAuto);
    }

    const totalScore = computeAssessmentTotal(matchedStudent.role, a.scores || {}, freshAuto);
    return {
      ...a,
      autoScores: freshAuto,
      totalScore,
    };
  });
}

export function getPeerTargets(
  assessor: UserProfile,
  classMembers: UserProfile[]
): { student: UserProfile; category: AssessorCategory }[] {
  const normRole = (r: string) =>
    r === 'Pemain' ? 'Pemeran' : r === 'Guru Pembina' ? 'Guru Pengampu' : r;
  const assessorRole = normRole(assessor.role);
  const isTeacher = ['Super Admin', 'Admin', 'Guru Pengampu'].includes(assessorRole);
  if (isTeacher) {
    return classMembers
      .filter((m) => m.uid !== assessor.uid && !['Super Admin', 'Admin', 'Guru Pengampu'].includes(normRole(m.role)))
      .map((student) => ({ student, category: 'GURU' as AssessorCategory }));
  }

  const matrix = ASSESSMENT_MATRIX[assessorRole];
  if (!matrix) return [];

  const targets: { student: UserProfile; category: AssessorCategory }[] = [];
  const seen = new Set<string>();

  for (const member of classMembers) {
    if (member.uid === assessor.uid) continue;
    const memberRole = normRole(member.role);
    if (['Super Admin', 'Admin', 'Guru Pengampu'].includes(memberRole)) continue;

    // If I am Sutradara, Pemeran is my BAWAHAN; if I am Pemeran, Sutradara is my ATASAN
    if (matrix.BAWAHAN?.includes(memberRole) && !seen.has(member.uid)) {
      seen.add(member.uid);
      targets.push({ student: member, category: 'ATASAN' }); // I assess them as their ATASAN
    } else if (matrix.REKAN?.includes(memberRole) && !seen.has(member.uid)) {
      seen.add(member.uid);
      targets.push({ student: member, category: 'REKAN' });
    } else if (matrix.ATASAN?.includes(memberRole) && !seen.has(member.uid)) {
      seen.add(member.uid);
      targets.push({ student: member, category: 'BAWAHAN' }); // I assess my leader as BAWAHAN
    }
  }

  return targets;
}

export function calculateStudentFinalGrade(
  student: UserProfile,
  assessments: AssessmentItem[],
  weightsConfig: AssessorWeightsConfig = DEFAULT_ASSESSOR_WEIGHTS
): {
  finalScore: number;
  stageScores: Record<ProductionStage, number | null>;
  categoryCounts: Record<AssessorCategory, number>;
} {
  const mine = assessments.filter((a) => a.studentId === student.uid);
  const roleWeights = weightsConfig.roleWeights[student.role] || weightsConfig.roleWeights.DEFAULT || {
    GURU: 40,
    ATASAN: 25,
    REKAN: 20,
    BAWAHAN: 15,
  };

  const categoryCounts: Record<AssessorCategory, number> = { GURU: 0, ATASAN: 0, REKAN: 0, BAWAHAN: 0 };
  mine.forEach((a) => {
    categoryCounts[a.assessorCategory] = (categoryCounts[a.assessorCategory] || 0) + 1;
  });

  const stageScores: Record<ProductionStage, number | null> = {
    PERSIAPAN: null,
    PELAKSANAAN: null,
    PERTUNJUKAN: null,
    PASCA: null,
  };

  let weightedStageSum = 0;
  let activeStageWeightSum = 0;

  for (const st of STAGES) {
    const stageList = mine.filter((a) => a.stage === st.key);
    if (stageList.length === 0) continue;

    let catWeightedSum = 0;
    let catWeightTotal = 0;

    (['GURU', 'ATASAN', 'REKAN', 'BAWAHAN'] as AssessorCategory[]).forEach((cat) => {
      const catItems = stageList.filter((a) => a.assessorCategory === cat);
      const validItems = catItems.filter((item) => typeof item.totalScore === 'number' && Number.isFinite(item.totalScore));
      if (validItems.length === 0) return;
      const avg = validItems.reduce((acc, item) => acc + item.totalScore, 0) / validItems.length;
      const w = roleWeights[cat] ?? 0;
      if (w > 0) {
        catWeightedSum += avg * w;
        catWeightTotal += w;
      }
    });

    if (catWeightTotal > 0) {
      const stageVal = Math.round((catWeightedSum / catWeightTotal) * 10) / 10;
      stageScores[st.key] = stageVal;
      const stWeight = weightsConfig.stageWeights[st.key] ?? st.weight;
      weightedStageSum += stageVal * stWeight;
      activeStageWeightSum += stWeight;
    }
  }

  const finalScore = activeStageWeightSum > 0 ? Math.round((weightedStageSum / activeStageWeightSum) * 10) / 10 : 0;
  return { finalScore, stageScores, categoryCounts };
}

export function detectAnomalies(assessments: AssessmentItem[]): AnomalyFlag[] {
  const flags: AnomalyFlag[] = [];
  const byStudent = new Map<string, AssessmentItem[]>();
  assessments.forEach((a) => {
    const arr = byStudent.get(a.studentId) || [];
    arr.push(a);
    byStudent.set(a.studentId, arr);
  });

  for (const a of assessments) {
    const reasons: string[] = [];
    let severity: 'HIGH' | 'MEDIUM' | 'LOW' = 'LOW';

    const vals = Object.values(a.scores || {}).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    if (vals.length > 0) {
      const allOne = vals.every((v) => v === 1);
      const allFour = vals.every((v) => v === 4);
      const allSame = vals.every((v) => v === vals[0]);

      if (allOne) {
        reasons.push('Semua kriteria manual bernilai 1 (ekstrem rendah)');
        severity = 'HIGH';
      } else if (allFour) {
        reasons.push('Semua kriteria manual bernilai 4 (ekstrem tinggi)');
        severity = 'MEDIUM';
      } else if (allSame) {
        reasons.push('Pola seragam: semua skor manual bernilai sama');
      }

      if (vals.some((v) => v <= 2) && (!a.comment || a.comment.trim().length < 15)) {
        reasons.push('Skor rendah (<= 2) tanpa alasan/komentar memadai');
        severity = 'HIGH';
      }

      const avgManual = vals.reduce((s, v) => s + v, 0) / vals.length;
      const autoVals = Object.values(a.autoScores || {}).filter(
        (v): v is number => typeof v === 'number' && Number.isFinite(v)
      );
      if (autoVals.length > 0) {
        const avgAuto = autoVals.reduce((s, v) => s + v, 0) / autoVals.length;
        if (Math.abs(avgManual - avgAuto) >= 2) {
          reasons.push(`Selisih besar antara skor manual (${avgManual.toFixed(1)}) dan otomatis (${avgAuto.toFixed(1)})`);
          if (severity === 'LOW') severity = 'MEDIUM';
        }
      }
    }

    const peerGroup = (byStudent.get(a.studentId) || []).filter(
      (p) => typeof p.totalScore === 'number' && Number.isFinite(p.totalScore)
    );
    if (peerGroup.length >= 2 && Number.isFinite(a.totalScore)) {
      const classAvg = peerGroup.reduce((s, p) => s + p.totalScore, 0) / peerGroup.length;
      if (Math.abs(a.totalScore - classAvg) >= 25) {
        reasons.push(`Outlier >= 25 poin dibanding rata-rata penilai lain (${Math.round(classAvg)})`);
        if (severity === 'LOW') severity = 'MEDIUM';
      }
    }

    if (reasons.length > 0) {
      flags.push({ assessment: a, reasons, severity });
    }
  }

  return flags;
}

export function isAssessmentWindowOpen(entry?: StageDeadlineEntry): {
  open: boolean;
  status: 'open' | 'disabled' | 'not-started' | 'ended';
  message: string;
} {
  if (!entry) return { open: true, status: 'open', message: 'Jendela penilaian aktif' };
  const rawEnabled: unknown = entry.assessmentEnabled;
  if (rawEnabled === false || rawEnabled === 'false') {
    return { open: false, status: 'disabled', message: 'Penilaian dinonaktifkan oleh Guru Pengampu.' };
  }
  const now = Date.now();
  if (entry.assessmentStartDate) {
    const start = new Date(`${entry.assessmentStartDate}T${entry.assessmentStartTime || '00:00'}:00`).getTime();
    if (!isNaN(start) && now < start) {
      return {
        open: false,
        status: 'not-started',
        message: `Penilaian dibuka pada ${entry.assessmentStartDate} ${entry.assessmentStartTime || '00:00'}.`,
      };
    }
  }
  if (entry.assessmentEndDate) {
    const end = new Date(`${entry.assessmentEndDate}T${entry.assessmentEndTime || '23:59'}:00`).getTime();
    if (!isNaN(end) && now > end) {
      return {
        open: false,
        status: 'ended',
        message: `Penilaian telah ditutup pada ${entry.assessmentEndDate} ${entry.assessmentEndTime || '23:59'}.`,
      };
    }
  }
  return { open: true, status: 'open', message: 'Penilaian sedang berlangsung.' };
}
