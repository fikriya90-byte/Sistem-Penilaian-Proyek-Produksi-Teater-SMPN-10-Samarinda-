import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_COORDINATOR_ROLES,
  DEADLINE_TEMPLATES,
  STAGES,
  STUDENT_ROLES,
} from '../src/constants.ts';
import {
  calculateStudentFinalGrade,
  computeAssessmentTotal,
  computeAttendanceScore,
  computePemeranDiscipline,
  computeTaskResponsibility,
  detectAnomalies,
  getPeerTargets,
  isAssessmentWindowOpen,
  isTemplateMatchingRoleFilter,
  recomputeAssessmentsWithLiveTasks,
} from '../src/services/autoScoreService.ts';
import {
  AssessmentItem,
  AttendanceRecord,
  AttendanceSession,
  DeadlineItem,
  DeadlineSubmission,
  UserProfile,
} from '../src/types.ts';

function makeUser(overrides: Partial<UserProfile>): UserProfile {
  return {
    uid: 'u1',
    name: 'Siswa Uji',
    email: 'siswa@smpn10samarinda.sch.id',
    role: 'Pemeran',
    divisionId: 'div-pemeran',
    divisionName: 'Pemeran',
    classId: 'cls-9a',
    isActive: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

test('getPeerTargets memetakan penilai 360 untuk Guru, Sutradara, dan Pemeran', () => {
  const guru = makeUser({ uid: 'g1', name: 'Pak Fikri', role: 'Guru Pengampu', divisionName: 'Pembina' });
  const sutradara = makeUser({ uid: 's1', name: 'Sinta', role: 'Sutradara', divisionName: 'Penyutradaraan' });
  const pemeran1 = makeUser({ uid: 'p1', name: 'Budi', role: 'Pemeran' });
  const pemeran2 = makeUser({ uid: 'p2', name: 'Ani', role: 'Pemeran' });
  const tataPanggung = makeUser({ uid: 'k1', name: 'Dodi', role: 'Koordinator Tata Panggung' });
  const members = [guru, sutradara, pemeran1, pemeran2, tataPanggung];

  const guruTargets = getPeerTargets(guru, members);
  assert.equal(guruTargets.length, 4);
  assert.ok(guruTargets.every((t) => t.category === 'GURU'));

  const sutradaraTargets = getPeerTargets(sutradara, members);
  const sMap = new Map(sutradaraTargets.map((t) => [t.student.uid, t.category]));
  assert.equal(sMap.get('p1'), 'ATASAN');
  assert.equal(sMap.get('k1'), 'ATASAN');
  assert.equal(sMap.has('g1'), false);

  const pemeranTargets = getPeerTargets(pemeran1, members);
  const pMap = new Map(pemeranTargets.map((t) => [t.student.uid, t.category]));
  assert.equal(pMap.get('p2'), 'REKAN');
  assert.equal(pMap.get('s1'), 'BAWAHAN');
  assert.equal(pMap.has('p1'), false);
});

test('computeTaskResponsibility memberi nilai tepat untuk tepat waktu dan critical miss', () => {
  const student = makeUser({ uid: 'p1', role: 'Pemeran' });
  const tasks: DeadlineItem[] = [
    {
      id: 'dl1',
      classId: 'cls-9a',
      stage: 'PERSIAPAN',
      title: 'Hafal Dialog Babak 1',
      description: 'Wajib',
      dueDate: '2026-12-10T10:00:00.000Z',
      priority: 'HIGH',
      targetScope: 'SEMUA',
      status: 'PENDING',
      createdBy: 'g1',
      createdAt: '2026-12-01T00:00:00.000Z',
    },
    {
      id: 'dl2',
      classId: 'cls-9a',
      stage: 'PERSIAPAN',
      title: 'Upload Video Latihan',
      description: 'Wajib kritis',
      dueDate: '2026-12-12T10:00:00.000Z',
      priority: 'CRITICAL',
      isCritical: true,
      targetScope: 'PERAN',
      targetRole: 'Pemeran',
      status: 'PENDING',
      createdBy: 'g1',
      createdAt: '2026-12-01T00:00:00.000Z',
    },
  ];

  // Empty stage returns neutral score 3
  const emptyRes = computeTaskResponsibility(student, tasks, [], 'PASCA');
  assert.equal(emptyRes.score, 3);
  assert.equal(emptyRes.total, 0);

  // Missing critical deadline drops score to 1
  const missingCriticalSubs: DeadlineSubmission[] = [
    {
      id: 'sub1',
      deadlineId: 'dl1',
      studentId: 'p1',
      studentName: 'Budi',
      classId: 'cls-9a',
      status: 'SELESAI',
      submittedAt: '2026-12-10T09:00:00.000Z',
    },
  ];
  const missedRes = computeTaskResponsibility(student, tasks, missingCriticalSubs, 'PERSIAPAN');
  assert.equal(missedRes.score, 1);
  assert.equal(missedRes.missedCritical, 1);

  // All submitted on time -> score 4
  const fullSubs: DeadlineSubmission[] = [
    ...missingCriticalSubs,
    {
      id: 'sub2',
      deadlineId: 'dl2',
      studentId: 'p1',
      studentName: 'Budi',
      classId: 'cls-9a',
      status: 'SELESAI',
      submittedAt: '2026-12-12T08:00:00.000Z',
    },
  ];
  const perfectRes = computeTaskResponsibility(student, tasks, fullSubs, 'PERSIAPAN');
  assert.equal(perfectRes.score, 4);
  assert.equal(perfectRes.pctOnTime, 100);
});

test('computeAttendanceScore menahan nilai maksimal 2 jika Alpa pada Gladi atau Pementasan', () => {
  const student = makeUser({ uid: 'p1', role: 'Pemeran' });
  const sessions: AttendanceSession[] = Array.from({ length: 10 }, (_, idx) => ({
    id: `ses${idx}`,
    classId: 'cls-9a',
    stage: 'PELAKSANAAN',
    date: `2026-12-0${(idx % 9) + 1}`,
    title: `Sesi ${idx}`,
    activityType: idx === 9 ? 'Gladi' : 'Latihan',
    targetScope: 'SEMUA',
    isOpen: false,
    createdBy: 'g1',
    creatorName: 'Guru',
    creatorRole: 'Guru Pengampu',
    createdAt: '2026-12-01T00:00:00.000Z',
  }));

  const records: AttendanceRecord[] = sessions.slice(0, 9).map((s) => ({
    id: `${s.id}_p1`,
    sessionId: s.id,
    studentId: 'p1',
    studentName: 'Budi',
    classId: 'cls-9a',
    status: 'Hadir',
    timestamp: '2026-12-05T10:00:00.000Z',
  }));
  // ses9 (Gladi) is closed without record -> fatalAlpa! Even with 90% present, score capped <= 2
  const res = computeAttendanceScore(student, sessions, records, 'PELAKSANAAN');
  assert.equal(res.fatalAlpa, true);
  assert.equal(res.alpaCount, 1);
  assert.equal(res.score, 2);
});

test('computeAssessmentTotal menerapkan safety net dan menjepit skor out-of-range/NaN', () => {
  // Non-Pemeran dengan tanggung_jawab === 1 dibatasi maksimal 70
  const cappedNonPemeran = computeAssessmentTotal(
    'Koordinator Perlengkapan',
    { pengadaan: 4, inventaris: 4, kesiapan: 4, komunikasi: 4 },
    { tanggung_jawab: 1, kehadiran: 4 }
  );
  assert.ok(cappedNonPemeran <= 70);

  // Pemeran dengan kedisiplinan <= 2 dibatasi maksimal 75
  const disc = computePemeranDiscipline(2, 2);
  assert.equal(disc, 2);
  const cappedPemeran = computeAssessmentTotal(
    'Pemeran',
    { ekspresi: 4, vokal_artikulasi: 4, blocking: 4, kerjasama: 4 },
    { kedisiplinan: disc }
  );
  assert.ok(cappedPemeran <= 75);

  // NaN / extreme values tidak menghasilkan NaN
  const clamped = computeAssessmentTotal(
    'Pemeran',
    { ekspresi: Number.NaN, vokal_artikulasi: 99, blocking: -5, kerjasama: 4 },
    { kedisiplinan: 4 }
  );
  assert.ok(Number.isFinite(clamped) && clamped >= 0 && clamped <= 100);
});

test('calculateStudentFinalGrade menghitung bobot kategori & tahap dan mengabaikan skor rusak', () => {
  const student = makeUser({ uid: 'p1', role: 'Pemeran' });
  const base: Omit<AssessmentItem, 'id' | 'assessorId' | 'assessorName' | 'assessorCategory' | 'totalScore'> = {
    classId: 'cls-9a',
    productionId: 'prod-1',
    studentId: 'p1',
    studentName: 'Budi',
    studentRole: 'Pemeran',
    studentDivision: 'Pemeran',
    assessorRole: 'Guru Pengampu',
    stage: 'PERSIAPAN',
    scores: { ekspresi: 4 },
    autoScores: { kedisiplinan: 4 },
    comment: 'Sangat baik dalam latihan',
    isFinal: true,
    version: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };

  const assessments: AssessmentItem[] = [
    { ...base, id: 'a1', assessorId: 'g1', assessorName: 'Guru', assessorCategory: 'GURU', totalScore: 95 },
    { ...base, id: 'a2', assessorId: 'p2', assessorName: 'Ani', assessorCategory: 'REKAN', totalScore: 85 },
    { ...base, id: 'a3', assessorId: 'p3', assessorName: 'Rusak', assessorCategory: 'REKAN', totalScore: Number.NaN },
  ];

  const result = calculateStudentFinalGrade(student, assessments);
  assert.ok(Number.isFinite(result.finalScore));
  assert.ok(result.finalScore > 85 && result.finalScore <= 95);
  assert.equal(result.categoryCounts.GURU, 1);
  assert.equal(result.categoryCounts.REKAN, 2);
});

test('detectAnomalies mendeteksi skor seragam rendah tanpa komentar dan outlier antarpenilai', () => {
  const mk = (id: string, assessorId: string, totalScore: number, scores: Record<string, number>, comment: string): AssessmentItem => ({
    id,
    classId: 'cls-9a',
    productionId: 'prod-1',
    studentId: 'p1',
    studentName: 'Budi',
    studentRole: 'Pemeran',
    studentDivision: 'Pemeran',
    assessorId,
    assessorName: assessorId,
    assessorRole: 'Pemeran',
    assessorCategory: 'REKAN',
    stage: 'PELAKSANAAN',
    scores,
    autoScores: { kedisiplinan: 4 },
    totalScore,
    comment,
    isFinal: true,
    version: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  });

  const flags = detectAnomalies([
    mk('a1', 'u2', 55, { ekspresi: 1, vokal_artikulasi: 1, blocking: 1 }, 'kurang'),
    mk('a2', 'u3', 92, { ekspresi: 4, vokal_artikulasi: 3, blocking: 4 }, 'Bagus dan konsisten saat latihan'),
    mk('a3', 'u4', 94, { ekspresi: 4, vokal_artikulasi: 4, blocking: 3 }, 'Sangat siap untuk gladi bersih'),
  ]);

  const flagA1 = flags.find((f) => f.assessment.id === 'a1');
  assert.ok(flagA1);
  assert.equal(flagA1.severity, 'HIGH');
  assert.ok(flagA1.reasons.length >= 2);
});

const baseStageEntry = {
  enabled: true,
  startDate: '2026-12-01',
  startTime: '00:00',
  endDate: '2026-12-30',
  endTime: '23:59',
  assessmentEnabled: true,
  assessmentStartDate: '',
  assessmentStartTime: '00:00',
  assessmentEndDate: '',
  assessmentEndTime: '23:59',
};

test('isAssessmentWindowOpen memvalidasi toggle aktif, belum mulai, dan sudah tutup', () => {
  assert.equal(
    isAssessmentWindowOpen({ ...baseStageEntry, assessmentEnabled: false }).status,
    'disabled'
  );
  assert.equal(
    isAssessmentWindowOpen({
      ...baseStageEntry,
      assessmentStartDate: '2099-01-01',
      assessmentStartTime: '08:00',
    }).status,
    'not-started'
  );
  assert.equal(
    isAssessmentWindowOpen({
      ...baseStageEntry,
      assessmentEndDate: '2020-01-01',
      assessmentEndTime: '23:59',
    }).status,
    'ended'
  );
  assert.equal(
    isAssessmentWindowOpen({
      ...baseStageEntry,
      assessmentStartDate: '2020-01-01',
      assessmentEndDate: '2099-01-01',
    }).open,
    true
  );
});

test('DEADLINE_TEMPLATES mencakup seluruh peran siswa di 4 tahap, bebas Produksi Umum, dan PERTUNJUKAN kronologis', () => {
  const activeTemplates = DEADLINE_TEMPLATES.filter((t) => !t.isLegacy);
  const legacyTemplates = DEADLINE_TEMPLATES.filter((t) => t.isLegacy);
  assert.equal(legacyTemplates.length, 12);

  // Zero references to obsolete 'Produksi Umum' division
  assert.equal(
    DEADLINE_TEMPLATES.some((t) => t.targetDivision === 'Produksi Umum'),
    false
  );

  // Every student role has at least 1 active task in every stage
  for (const role of STUDENT_ROLES) {
    for (const st of STAGES) {
      const hasMatch = activeTemplates.some(
        (tpl) => tpl.stage === st.key && isTemplateMatchingRoleFilter(tpl, role)
      );
      assert.ok(hasMatch, `Peran ${role} belum memiliki template di tahap ${st.key}`);
    }
  }

  // Chronological order of PERTUNJUKAN: Run-Through <= Technical Rehearsal <= Gladi Resik <= Pementasan
  const pertunjukan = activeTemplates.filter((t) => t.stage === 'PERTUNJUKAN');
  const runThrough = pertunjukan.find((t) => /Run-Through/i.test(t.title));
  const techRehearsal = pertunjukan.find((t) => /Technical Rehearsal/i.test(t.title));
  const gladiResik = pertunjukan.find((t) => /Gladi Resik/i.test(t.title));
  const pementasan = pertunjukan.find((t) => /Pementasan Utama/i.test(t.title));
  assert.ok(runThrough && techRehearsal && gladiResik && pementasan);
  assert.ok(runThrough.daysFromNow <= techRehearsal.daysFromNow);
  assert.ok(techRehearsal.daysFromNow <= gladiResik.daysFromNow);
  assert.ok(gladiResik.daysFromNow <= pementasan.daysFromNow);
});

test('isTemplateMatchingRoleFilter membedakan Koordinator, Anggota, dan filter Semua Koordinator', () => {
  const koordinatorOnly = DEADLINE_TEMPLATES.find((t) =>
    t.targetRoles?.length === ALL_COORDINATOR_ROLES.length && t.targetRoles.includes('Koordinator Perlengkapan')
  );
  assert.ok(koordinatorOnly);
  assert.equal(isTemplateMatchingRoleFilter(koordinatorOnly, 'SEMUA_KOORDINATOR'), true);
  assert.equal(isTemplateMatchingRoleFilter(koordinatorOnly, 'Koordinator Perlengkapan'), true);
  assert.equal(isTemplateMatchingRoleFilter(koordinatorOnly, 'Anggota Perlengkapan'), false);
});

test('recomputeAssessmentsWithLiveTasks hanya menghitung penuh pengumpulan SELESAI tepat waktu', () => {
  const member = makeUser({ uid: 'k1', name: 'Dodi', role: 'Koordinator Perlengkapan', divisionName: 'Perlengkapan' });
  const dl: DeadlineItem = {
    id: 'dl-k1',
    classId: 'cls-9a',
    stage: 'PERSIAPAN',
    title: 'Daftar Inventaris Properti',
    description: 'Wajib',
    dueDate: '2026-12-10',
    priority: 'CRITICAL',
    isCritical: true,
    targetScope: 'PERAN',
    targetRole: 'Koordinator Perlengkapan',
    status: 'PENDING',
    createdBy: 'g1',
    createdAt: '2026-12-01T00:00:00.000Z',
  };

  const baseAssessment: AssessmentItem = {
    id: 'g1_k1_PERSIAPAN',
    classId: 'cls-9a',
    productionId: 'prod-1',
    studentId: 'k1',
    studentName: 'Dodi',
    studentRole: 'Koordinator Perlengkapan',
    studentDivision: 'Perlengkapan',
    assessorId: 'g1',
    assessorName: 'Guru',
    assessorRole: 'Guru Pengampu',
    assessorCategory: 'GURU',
    stage: 'PERSIAPAN',
    scores: { kerja_sama: 4, kreativitas: 4, keahlian_teknis: 4 },
    autoScores: { tanggung_jawab: 1, kehadiran: 4 },
    totalScore: 70,
    comment: 'Awal belum mengumpulkan',
    isFinal: true,
    version: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };

  // Late submission -> tanggung_jawab stays 1 (not full credit) and totalScore capped <= 70
  const lateSub: DeadlineSubmission = {
    id: 'sub-late',
    deadlineId: 'dl-k1',
    studentId: 'k1',
    studentName: 'Dodi',
    classId: 'cls-9a',
    status: 'TERLAMBAT',
    submittedAt: '2026-12-11T10:00:00.000Z',
  };
  const [afterLate] = recomputeAssessmentsWithLiveTasks([baseAssessment], [member], [dl], [lateSub], [], []);
  assert.equal(afterLate.autoScores?.tanggung_jawab, 1);
  assert.ok(afterLate.totalScore <= 70);

  // On-time SELESAI submission -> tanggung_jawab becomes 4 and totalScore unlocks to 100
  const onTimeSub: DeadlineSubmission = {
    ...lateSub,
    status: 'SELESAI',
    submittedAt: '2026-12-10T10:00:00.000Z',
  };
  const [afterOnTime] = recomputeAssessmentsWithLiveTasks([baseAssessment], [member], [dl], [onTimeSub], [], []);
  assert.equal(afterOnTime.autoScores?.tanggung_jawab, 4);
  assert.equal(afterOnTime.totalScore, 100);
});
