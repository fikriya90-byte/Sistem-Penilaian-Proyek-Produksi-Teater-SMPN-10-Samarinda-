import React, { useEffect, useMemo, useState } from 'react';
import { getPortalForRole } from '../../constants';
import {
  AssessmentItem,
  AttendanceRecord,
  AttendanceSession,
  DeadlineItem,
  DeadlineSubmission,
  SchoolClass,
  StageManagerConfig,
  UserProfile,
} from '../../types';
import { recomputeAssessmentsWithLiveTasks } from '../../services/autoScoreService';
import { fetchClassCollection } from '../../services/firestoreService';
import { getQuotaStats, QuotaStats, subscribeQuotaStats } from '../../services/quotaManager';
import { subscribeDataSync } from '../../services/syncQueueService';
import { AdminHome } from './dashboard/AdminHome';
import { StudentHome } from './dashboard/StudentHome';
import { TeacherHome } from './dashboard/TeacherHome';

interface DashboardModuleProps {
  user: UserProfile;
  activeClass: SchoolClass;
  classUsers: UserProfile[];
  stageConfig: StageManagerConfig;
  allClasses: SchoolClass[];
  onNavigate: (moduleId: string) => void;
  onSelectClass: (classId: string) => void;
}

export function DashboardModule({
  user,
  activeClass,
  classUsers,
  stageConfig,
  allClasses,
  onNavigate,
  onSelectClass,
}: DashboardModuleProps) {
  const [loading, setLoading] = useState(true);
  const [assessments, setAssessments] = useState<AssessmentItem[]>([]);
  const [deadlines, setDeadlines] = useState<DeadlineItem[]>([]);
  const [submissions, setSubmissions] = useState<DeadlineSubmission[]>([]);
  const [sessions, setSessions] = useState<AttendanceSession[]>([]);
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [quota, setQuota] = useState<QuotaStats>(() => getQuotaStats());

  const portalMode = getPortalForRole(user.role);

  const loadData = async (forceRefresh = false) => {
    setLoading(true);
    try {
      const safeFetch = async <T extends { id: string; createdAt?: string }>(
        col: string
      ): Promise<T[]> => {
        try {
          return await fetchClassCollection<T>(col, activeClass.id, { forceRefresh });
        } catch {
          return [];
        }
      };

      const [assList, dlList, subList, sesList, recList] = await Promise.all([
        safeFetch<AssessmentItem>('assessments'),
        safeFetch<DeadlineItem>('deadlines'),
        safeFetch<DeadlineSubmission>('deadlineSubmissions'),
        safeFetch<AttendanceSession>('attendanceSessions'),
        safeFetch<AttendanceRecord>('attendanceRecords'),
      ]);
      setAssessments(assList);
      setDeadlines(dlList);
      setSubmissions(subList);
      setSessions(sesList);
      setRecords(recList);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData(false);
    return subscribeDataSync(
      ['assessments', 'deadlines', 'deadlineSubmissions', 'attendanceSessions', 'attendanceRecords'],
      activeClass.id,
      () => {
        loadData(false);
      }
    );
  }, [activeClass.id]);

  useEffect(() => {
    return subscribeQuotaStats(() => setQuota(getQuotaStats()));
  }, []);

  const liveAssessments = useMemo(
    () => recomputeAssessmentsWithLiveTasks(assessments, classUsers, deadlines, submissions, sessions, records),
    [assessments, classUsers, deadlines, submissions, sessions, records]
  );

  if (portalMode === 'Admin') {
    return (
      <AdminHome
        user={user}
        activeClass={activeClass}
        classUsers={classUsers}
        stageConfig={stageConfig}
        allClasses={allClasses}
        assessments={liveAssessments}
        deadlines={deadlines}
        submissions={submissions}
        quota={quota}
        loading={loading}
        onRefresh={() => loadData(true)}
        onNavigate={onNavigate}
        onSelectClass={onSelectClass}
      />
    );
  }

  if (portalMode === 'Guru') {
    return (
      <TeacherHome
        user={user}
        activeClass={activeClass}
        classUsers={classUsers}
        stageConfig={stageConfig}
        allClasses={allClasses}
        assessments={liveAssessments}
        deadlines={deadlines}
        submissions={submissions}
        sessions={sessions}
        quota={quota}
        loading={loading}
        onRefresh={() => loadData(true)}
        onNavigate={onNavigate}
        onSelectClass={onSelectClass}
      />
    );
  }

  return (
    <StudentHome
      user={user}
      activeClass={activeClass}
      classUsers={classUsers}
      stageConfig={stageConfig}
      assessments={liveAssessments}
      deadlines={deadlines}
      submissions={submissions}
      sessions={sessions}
      records={records}
      loading={loading}
      onRefresh={() => loadData(true)}
      onNavigate={onNavigate}
    />
  );
}
