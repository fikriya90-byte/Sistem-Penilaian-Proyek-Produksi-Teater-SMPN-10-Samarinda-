import { fetchClassCollection, makeId, notifyUsers } from '../services/firestoreService';
import { isQuotaSaverMode } from '../services/quotaManager';
import { DeadlineItem, KasPayment, KasSetting, ScheduleItem, UserProfile } from '../types';

const REMINDER_LS_KEY = 'spppt_reminder_last_run_v3';

// Client-side smart scheduler: runs at most once every 60 minutes per authorized leader to protect Firestore quota!
export async function runSmartRemindersIfDue(
  classId: string,
  user: UserProfile,
  classUsers: UserProfile[]
): Promise<number> {
  // Only primary leaders/teachers trigger class-wide reminders to prevent duplicate fanout writes
  const isLeader = ['Super Admin', 'Admin', 'Guru Pengampu', 'Pimpinan Produksi'].includes(user.role);
  if (!isLeader) return 0;

  // Pause non-essential background reminder scans when daily quota usage is elevated
  if (isQuotaSaverMode()) return 0;

  const now = Date.now();
  try {
    const lastRunRaw = localStorage.getItem(`${REMINDER_LS_KEY}_${classId}`);
    if (lastRunRaw && now - Number(lastRunRaw) < 60 * 60 * 1000) {
      return 0;
    }
    localStorage.setItem(`${REMINDER_LS_KEY}_${classId}`, String(now));
  } catch {
    // ignore storage errors
  }

  let sentCount = 0;
  const students = classUsers.filter((u) => !['Super Admin', 'Admin', 'Guru Pengampu'].includes(u.role));
  if (students.length === 0) return 0;

  try {
    const [deadlines, schedules, kasList] = await Promise.all([
      fetchClassCollection<DeadlineItem>('deadlines', classId).catch(() => [] as DeadlineItem[]),
      fetchClassCollection<ScheduleItem>('schedules', classId).catch(() => [] as ScheduleItem[]),
      fetchClassCollection<KasSetting>('kasSettings', classId).catch(() => [] as KasSetting[]),
    ]);

    const todayIso = new Date().toISOString().slice(0, 10);

    // 1. Deadline H-1 reminder (deduplicated locally per day)
    for (const d of deadlines) {
      if (d.status !== 'PENDING' || !d.dueDate) continue;
      const diffHrs = (new Date(d.dueDate).getTime() - now) / (1000 * 60 * 60);
      const dedupKey = `rem_dl_${d.id}_${todayIso}`;
      if (diffHrs > 0 && diffHrs <= 24 && !localStorage.getItem(dedupKey)) {
        localStorage.setItem(dedupKey, '1');
        await notifyUsers(
          students.map((s) => s.uid),
          classId,
          {
            title: `Pengingat Deadline: ${d.title}`,
            message: `Tugas "${d.title}" jatuh tempo kurang dari 24 jam (${d.dueDate}). Segera unggah bukti pengerjaan.`,
            category: 'Reminder',
            link: 'tugas',
          }
        );
        sentCount++;
      }
    }

    // 2. Schedule H-1 reminder
    for (const s of schedules) {
      if (!s.startAt) continue;
      const diffHrs = (new Date(s.startAt).getTime() - now) / (1000 * 60 * 60);
      const dedupKey = `rem_sch_${s.id}_${todayIso}`;
      if (diffHrs > 0 && diffHrs <= 24 && !localStorage.getItem(dedupKey)) {
        localStorage.setItem(dedupKey, '1');
        await notifyUsers(
          students.map((st) => st.uid),
          classId,
          {
            title: `Agenda Besok: ${s.title}`,
            message: `Jangan lupa agenda ${s.type} "${s.title}" di ${s.location || 'Sekolah'} (${(s.startAt || '').replace('T', ' ')}).`,
            category: 'Reminder',
            link: 'jadwal',
          }
        );
        sentCount++;
      }
    }

    // 3. Kas H-2 reminder for unpaid students — ONLY fetch kasPayments (up to 400 docs) if an active kas deadline is due soon!
    const dueSoonKas = kasList.filter((k) => {
      if (!k.active || !k.deadline) return false;
      const diffHrs = (new Date(k.deadline).getTime() - now) / (1000 * 60 * 60);
      const dedupKey = `rem_kas_${k.id}_${todayIso}`;
      return diffHrs > 0 && diffHrs <= 48 && !localStorage.getItem(dedupKey);
    });

    if (dueSoonKas.length > 0) {
      const kasPayments = await fetchClassCollection<KasPayment>('kasPayments', classId, { maxDocs: 400 }).catch(
        () => [] as KasPayment[]
      );
      for (const k of dueSoonKas) {
        const dedupKey = `rem_kas_${k.id}_${todayIso}`;
        localStorage.setItem(dedupKey, '1');
        const paidIds = new Set(kasPayments.filter((p) => p.kasId === k.id && p.paid).map((p) => p.studentId));
        const unpaid = students.filter((s) => !paidIds.has(s.uid));
        if (unpaid.length > 0) {
          await notifyUsers(
            unpaid.map((u) => u.uid),
            classId,
            {
              title: `Pengingat Kas: ${k.title}`,
              message: `Iuran ${k.title} (Rp${Number(k.amount || 0).toLocaleString('id-ID')}) jatuh tempo pada ${k.deadline}.`,
              category: 'Keuangan',
              link: 'kas',
            }
          );
          sentCount++;
        }
      }
    }
  } catch (err) {
    console.warn('Smart reminder check skipped:', err);
  }

  void makeId;
  return sentCount;
}
