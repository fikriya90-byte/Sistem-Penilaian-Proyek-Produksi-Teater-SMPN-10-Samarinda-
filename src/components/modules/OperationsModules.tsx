import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Calendar,
  Check,
  CheckCheck,
  CheckCircle2,
  CheckSquare,
  Clock,
  Copy,
  FileText,
  Image as ImageIcon,
  Layers,
  Plus,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  ALL_COORDINATOR_ROLES,
  DEADLINE_TEMPLATES,
  DeadlineTemplate,
  SEED_CLASSES,
  STAGES,
  STUDENT_ROLES,
  containsForbiddenWords,
} from '../../constants';
import {
  AttendanceRecord,
  AttendanceSession,
  BroadcastItem,
  DeadlineItem,
  DeadlineSubmission,
  NotificationItem,
  PhotoEvidence,
  ProductionStage,
  ScheduleConfirmation,
  ScheduleItem,
  SchoolClass,
  TemplateSubmissionItem,
  UserProfile,
  UserRole,
} from '../../types';
import {
  closeAttendanceSessionWithAutoAlpa,
  deleteClassDocument,
  deleteNotification,
  fetchClassCollection,
  fetchCrossClassBroadcasts,
  fetchTeacherAllSchedules,
  makeId,
  markAllNotificationsRead,
  markNotificationRead,
  notifyUsers,
  recordAuditLog,
  saveClassDocument,
  saveClassDocumentsBatch,
  saveCrossClassBroadcast,
} from '../../services/firestoreService';
import {
  isSessionRelevantToStudent,
  isTaskRelevantToStudent,
  isTemplateMatchingRoleFilter,
} from '../../services/autoScoreService';
import { subscribeDataSync } from '../../services/syncQueueService';
import { compressImageFile, exportToExcelXML } from '../../utils/exportUtils';
import { getSessionTab, setSessionTab } from '../../utils/navPersistence';
import { useToast } from '../Toast';
import {
  CardSkeleton,
  EmptyState,
  FilterBar,
  MetricCard,
  ModalFrame,
  SectionHeader,
  SegmentedTabs,
  StatusIndicator,
  TableSkeleton,
} from '../ui/WorkspacePrimitives';

interface BaseProps {
  user: UserProfile;
  classId: string;
  classUsers: UserProfile[];
  currentStage: ProductionStage;
  allClasses?: SchoolClass[];
  onNavigate?: (moduleId: string) => void;
}

const isLeaderOrTeacher = (role: string) =>
  ['Super Admin', 'Admin', 'Guru Pengampu', 'Pimpinan Produksi', 'Sekretaris', 'Sutradara'].includes(role);
const isTeacherOrAdmin = (role: string) => ['Super Admin', 'Admin', 'Guru Pengampu'].includes(role);

// ==========================================
// 1. PAPAN INFORMASI & BROADCAST MODULE
// ==========================================
type UnifiedInfoItem = BroadcastItem & {
  _sourceCol: 'broadcasts' | 'information' | 'crossClassBroadcasts';
};

export function InformationModule({
  user,
  classId,
  classUsers,
  allClasses = [],
  mode = 'info',
}: BaseProps & { mode?: 'info' | 'broadcast' }) {
  const { showToast } = useToast();
  const [items, setItems] = useState<UnifiedInfoItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(mode === 'broadcast');
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [category, setCategory] = useState('Umum');
  const [priority, setPriority] = useState<'NORMAL' | 'HIGH' | 'URGENT'>('NORMAL');
  const [isPinned, setIsPinned] = useState(false);
  const [sendNotif, setSendNotif] = useState(true);
  const [broadcastToAllClasses, setBroadcastToAllClasses] = useState(false);

  const canCreate = isLeaderOrTeacher(user.role);
  const isTeacher = isTeacherOrAdmin(user.role);

  const normalizeInfo = (
    raw: Record<string, unknown>,
    sourceCol: UnifiedInfoItem['_sourceCol']
  ): UnifiedInfoItem => {
    const rawPri = String(raw.priority || 'NORMAL').toUpperCase();
    const normPri: 'NORMAL' | 'HIGH' | 'URGENT' =
      rawPri === 'URGENT' ? 'URGENT' : rawPri === 'HIGH' || rawPri === 'PENTING' ? 'HIGH' : 'NORMAL';
    return {
      id: String(raw.id || ''),
      classId: String(raw.classId || classId),
      title: String(raw.title || 'Pengumuman Produksi'),
      message: String(raw.message || raw.content || ''),
      content: typeof raw.content === 'string' ? raw.content : undefined,
      category: typeof raw.category === 'string' ? raw.category : 'Umum',
      isPinned: Boolean(raw.isPinned),
      photoUrl: typeof raw.photoUrl === 'string' ? raw.photoUrl : undefined,
      photoUrls: Array.isArray(raw.photoUrls) ? (raw.photoUrls as string[]) : undefined,
      senderId: String(raw.senderId || raw.authorId || ''),
      senderName: String(raw.senderName || raw.authorName || 'Pengurus'),
      senderRole: String(raw.senderRole || raw.authorRole || ''),
      priority: normPri,
      createdAt: String(raw.createdAt || new Date().toISOString()),
      _sourceCol: sourceCol,
    };
  };

  const load = async (force = false) => {
    setLoading(true);
    try {
      const [bcList, infoList, crossList] = await Promise.all([
        fetchClassCollection<BroadcastItem>('broadcasts', classId, { forceRefresh: force }).catch(() => [] as BroadcastItem[]),
        fetchClassCollection<BroadcastItem>('information', classId, { forceRefresh: force }).catch(
          () => [] as BroadcastItem[]
        ),
        mode === 'broadcast' && isTeacher
          ? fetchCrossClassBroadcasts(force).catch(() => [] as Record<string, unknown>[])
          : Promise.resolve([]),
      ]);
      const mergedMap = new Map<string, UnifiedInfoItem>();
      infoList.forEach((d) =>
        mergedMap.set(d.id, normalizeInfo(d as unknown as Record<string, unknown>, 'information'))
      );
      bcList.forEach((d) =>
        mergedMap.set(d.id, normalizeInfo(d as unknown as Record<string, unknown>, 'broadcasts'))
      );
      crossList.forEach((d) => {
        const item = normalizeInfo(d, 'crossClassBroadcasts');
        if (item.id && !mergedMap.has(item.id)) mergedMap.set(item.id, item);
      });
      const sorted = Array.from(mergedMap.values()).sort((a, b) => {
        if (Boolean(a.isPinned) !== Boolean(b.isPinned)) return a.isPinned ? -1 : 1;
        return (b.createdAt || '').localeCompare(a.createdAt || '');
      });
      setItems(sorted);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(false);
    return subscribeDataSync(['broadcasts', 'information'], classId, () => {
      load(false);
    });
  }, [classId, mode]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !message.trim()) return;
    if (containsForbiddenWords(title) || containsForbiddenWords(message)) {
      showToast('Teks mengandung kata yang tidak pantas.', 'error');
      return;
    }
    const id = makeId('bc');
    const now = new Date().toISOString();
    const targetCol: UnifiedInfoItem['_sourceCol'] = mode === 'info' ? 'information' : 'broadcasts';
    const payload: UnifiedInfoItem = {
      id,
      classId,
      title: title.trim(),
      message: message.trim(),
      content: message.trim(),
      category,
      isPinned,
      senderId: user.uid,
      senderName: user.name,
      senderRole: user.role,
      priority,
      createdAt: now,
      _sourceCol: targetCol,
    };

    const dbPayload = {
      id,
      classId,
      title: payload.title,
      message: payload.message,
      content: payload.message,
      category: payload.category,
      isPinned: payload.isPinned,
      senderId: user.uid,
      senderName: user.name,
      senderRole: user.role,
      authorId: user.uid,
      authorName: user.name,
      authorRole: user.role,
      priority: payload.priority,
      createdAt: now,
    };

    await saveClassDocument(targetCol, id, classId, dbPayload);

    if (mode === 'broadcast' && isTeacher && broadcastToAllClasses && allClasses.length > 0) {
      await saveCrossClassBroadcast({
        ...dbPayload,
        targetClassIds: allClasses.map((c) => c.id),
      });
    }

    if (sendNotif) {
      await notifyUsers(
        classUsers.filter((u) => u.uid !== user.uid).map((u) => u.uid),
        classId,
        {
          title: `Pengumuman: ${payload.title}`,
          message: payload.message,
          category: priority === 'URGENT' ? 'Urgent' : 'Pengumuman',
          link: 'informasi',
        }
      );
    }
    await recordAuditLog({
      user,
      action: 'CREATE',
      targetType: targetCol,
      targetId: id,
      details: `Kirim pengumuman: ${payload.title}`,
    });
    setItems((prev) =>
      [payload, ...prev].sort((a, b) => {
        if (Boolean(a.isPinned) !== Boolean(b.isPinned)) return a.isPinned ? -1 : 1;
        return (b.createdAt || '').localeCompare(a.createdAt || '');
      })
    );
    setTitle('');
    setMessage('');
    setIsPinned(false);
    if (mode === 'info') setShowForm(false);
    showToast('Pengumuman berhasil dikirim ke kelas.', 'success');
  };

  const handleDelete = async (item: UnifiedInfoItem) => {
    await deleteClassDocument(item._sourceCol, item.id, item.classId || classId);
    setItems((prev) => prev.filter((i) => i.id !== item.id));
    showToast('Pengumuman dihapus.', 'info');
  };

  const filtered = items.filter(
    (i) => i.title.toLowerCase().includes(search.toLowerCase()) || i.message.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-5">
      <SectionHeader
        eyebrow={mode === 'broadcast' ? 'Siaran Informasi' : 'Informasi Produksi'}
        title={mode === 'broadcast' ? 'Kirim Broadcast Kelas' : 'Papan Informasi Produksi'}
        subtitle="Pengumuman resmi produksi teater kelas dari Guru, Pimpinan Produksi & Sekretaris."
        actions={
          <>
            <button
              type="button"
              onClick={() => load(true)}
              className="min-h-[40px] px-3.5 py-2 text-xs font-semibold rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 flex items-center gap-1.5 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Segarkan</span>
            </button>
            {canCreate && (
              <button
                type="button"
                onClick={() => setShowForm(!showForm)}
                className="min-h-[40px] px-4 py-2 text-xs font-bold rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 flex items-center gap-1.5 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{showForm ? 'Tutup Form' : 'Buat Pengumuman'}</span>
              </button>
            )}
          </>
        }
      />

      {showForm && canCreate && (
        <form onSubmit={handleSubmit} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-300">Judul Pengumuman</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Contoh: Jadwal Gladi Kotor Babak 1 & 2"
                className="w-full px-3 py-2 text-sm rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-300">Kategori</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              >
                {['Umum', 'Jadwal & Latihan', 'Keuangan & Kas', 'Artistik & Teknis', 'Penting'].map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-300">Prioritas</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as 'NORMAL' | 'HIGH' | 'URGENT')}
                className="w-full px-3 py-2 text-sm rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              >
                <option value="NORMAL">Normal</option>
                <option value="HIGH">Penting (High)</option>
                <option value="URGENT">Mendesak (Urgent)</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-300">Isi Pengumuman</label>
            <textarea
              rows={3}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Tuliskan instruksi lengkap beserta waktu dan tempat..."
              className="w-full px-3 py-2 text-sm rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              required
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                <input type="checkbox" checked={sendNotif} onChange={(e) => setSendNotif(e.target.checked)} className="rounded" />
                <span>Notifikasi in-app ({classUsers.length} pengguna)</span>
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                <input type="checkbox" checked={isPinned} onChange={(e) => setIsPinned(e.target.checked)} className="rounded" />
                <span>Sematkan (Pin) di atas</span>
              </label>
              {mode === 'broadcast' && isTeacher && allClasses.length > 1 && (
                <label className="flex items-center gap-2 text-xs text-amber-600 dark:text-amber-400 font-semibold">
                  <input
                    type="checkbox"
                    checked={broadcastToAllClasses}
                    onChange={(e) => setBroadcastToAllClasses(e.target.checked)}
                    className="rounded"
                  />
                  <span>Teruskan juga sebagai Broadcast Lintas Kelas</span>
                </label>
              )}
            </div>
            <button type="submit" className="px-5 py-2 bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold rounded-xl flex items-center gap-1.5">
              <Send className="w-3.5 h-3.5" />
              <span>Terbitkan Pengumuman</span>
            </button>
          </div>
        </form>
      )}

      <FilterBar
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Cari judul atau isi pengumuman..."
      />

      {loading ? (
        <CardSkeleton count={3} />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={FileText}
          title="Belum Ada Pengumuman"
          description={
            search
              ? 'Tidak ada pengumuman yang cocok dengan kata kunci pencarian Anda.'
              : 'Pengumuman penting dari Guru atau Pimpinan Produksi akan muncul di sini.'
          }
          actionLabel={search ? 'Hapus Pencarian' : canCreate && !showForm ? 'Buat Pengumuman' : undefined}
          onAction={search ? () => setSearch('') : canCreate ? () => setShowForm(true) : undefined}
        />
      ) : (
        <div className="space-y-3">
          {filtered.map((item) => (
            <div
              key={`${item._sourceCol}_${item.id}`}
              className={`bg-white dark:bg-slate-900 border rounded-2xl p-5 ${
                item.isPinned ? 'border-amber-400/60' : 'border-slate-200 dark:border-slate-800'
              }`}
            >
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mb-1">
                    {item.isPinned && <span className="font-bold text-amber-500">PINNED</span>}
                    <span
                      className={`font-bold ${
                        item.priority === 'URGENT'
                          ? 'text-rose-500'
                          : item.priority === 'HIGH'
                          ? 'text-amber-500'
                          : 'text-slate-500'
                      }`}
                    >
                      {item.priority}
                    </span>
                    {item.category && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{item.category}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>
                      {item.senderName}
                      {item.senderRole ? ` (${item.senderRole})` : ''}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{new Date(item.createdAt).toLocaleString('id-ID')}</span>
                  </div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">{item.title}</h3>
                  <p className="text-sm text-slate-600 dark:text-slate-300 mt-1.5 whitespace-pre-line leading-relaxed">
                    {item.message}
                  </p>
                  {item.photoUrl && (
                    <img src={item.photoUrl} alt={item.title} className="mt-3 max-h-60 rounded-xl object-cover" />
                  )}
                </div>
                {(canCreate || item.senderId === user.uid) && (
                  <button
                    onClick={() => handleDelete(item)}
                    className="p-2 text-slate-400 hover:text-rose-500 rounded-lg shrink-0"
                    title="Hapus pengumuman"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ==========================================
// 2. NOTIFICATION CENTER
// ==========================================
export function NotificationPage({
  notifications,
  onNavigate,
}: {
  notifications: NotificationItem[];
  onNavigate: (moduleId: string) => void;
}) {
  const { showToast } = useToast();
  const [filter, setFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');

  const resolveLink = (n: NotificationItem): string => {
    if (n.link && n.link !== 'notifikasi') return n.link;
    const t = n.title.toLowerCase();
    if (t.includes('deadline') || t.includes('tugas')) return 'tugas';
    if (t.includes('jadwal')) return 'jadwal';
    if (t.includes('presensi')) return 'absensi';
    if (t.includes('kas')) return 'kas';
    if (t.includes('nilai')) return 'nilai-saya';
    if (t.includes('pengumuman')) return 'informasi';
    return 'informasi';
  };

  const unreadTotal = notifications.filter((n) => !n.read).length;

  const filtered = notifications.filter((n) => {
    if (filter === 'UNREAD' && n.read) return false;
    if (filter !== 'ALL' && filter !== 'UNREAD' && n.category !== filter) return false;
    if (search && !n.title.toLowerCase().includes(search.toLowerCase()) && !n.message.toLowerCase().includes(search.toLowerCase())) {
      return false;
    }
    return true;
  });

  return (
    <div className="space-y-5">
      <SectionHeader
        eyebrow="Aktivitas & Peringatan"
        title="Pusat Notifikasi"
        subtitle="Pembaruan tugas, umpan balik guru, pengumuman, kas, dan evaluasi 360°."
        actions={
          <button
            type="button"
            disabled={unreadTotal === 0}
            onClick={async () => {
              await markAllNotificationsRead(notifications);
              showToast('Semua notifikasi ditandai sudah dibaca.', 'success');
            }}
            className="min-h-[40px] px-4 py-2 text-xs font-semibold rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-50 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-900 dark:text-white flex items-center gap-1.5 whitespace-nowrap"
          >
            <CheckCheck className="w-4 h-4 text-emerald-500 shrink-0" />
            <span>Tandai Semua Dibaca ({unreadTotal})</span>
          </button>
        }
      />

      <SegmentedTabs
        value={filter}
        onChange={setFilter}
        fullWidthOnMobile={false}
        items={['ALL', 'UNREAD', 'Tugas', 'Reminder', 'Pengumuman', 'Nilai', 'Urgent', 'Keuangan'].map((cat) => ({
          id: cat,
          label:
            cat === 'ALL'
              ? `Semua (${notifications.length})`
              : cat === 'UNREAD'
              ? `Belum Dibaca (${unreadTotal})`
              : cat,
        }))}
      />

      <FilterBar
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Cari judul atau isi notifikasi..."
      />

      {filtered.length === 0 ? (
        <EmptyState
          icon={Bell}
          title={notifications.length === 0 ? 'Belum Ada Notifikasi' : 'Notifikasi Tidak Ditemukan'}
          description={
            notifications.length === 0
              ? 'Notifikasi tugas, penilaian, dan pengumuman baru akan tampil di sini.'
              : 'Tidak ada notifikasi yang sesuai dengan filter atau kata kunci Anda.'
          }
          actionLabel={filter !== 'ALL' || search ? 'Tampilkan Semua Notifikasi' : undefined}
          onAction={
            filter !== 'ALL' || search
              ? () => {
                  setFilter('ALL');
                  setSearch('');
                }
              : undefined
          }
        />
      ) : (
        <div className="space-y-2.5">
          {filtered.map((n) => (
            <div
              key={n.id}
              className={`p-4 rounded-2xl border transition-colors flex items-start justify-between gap-3 ${
                n.read
                  ? 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 opacity-85'
                  : 'bg-amber-50/70 dark:bg-slate-900 border-amber-400/50'
              }`}
            >
              <button
                type="button"
                onClick={async () => {
                  if (!n.read) await markNotificationRead(n.id);
                  onNavigate(resolveLink(n));
                }}
                className="text-left flex-1 min-w-0"
              >
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="font-bold text-amber-600 dark:text-amber-400">{n.category}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{new Date(n.createdAt).toLocaleString('id-ID')}</span>
                  {!n.read && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-bold text-rose-500">Baru</span>
                    </>
                  )}
                </div>
                <p className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">{n.title}</p>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">{n.message}</p>
              </button>
              <div className="flex items-center gap-1 shrink-0">
                {!n.read && (
                  <button
                    type="button"
                    onClick={() => markNotificationRead(n.id)}
                    className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10"
                    title="Tandai sudah dibaca"
                    aria-label="Tandai sudah dibaca"
                  >
                    <Check className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => deleteNotification(n.id)}
                  className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-500/10"
                  title="Hapus notifikasi"
                  aria-label="Hapus notifikasi"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ==========================================
// 3. PRESENSI & STATISTIK ABSENSI
// ==========================================
export function AttendanceModule({ user, classId, classUsers, currentStage }: BaseProps) {
  const { showToast } = useToast();
  const [sessions, setSessions] = useState<AttendanceSession[]>([]);
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);

  const [title, setTitle] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [activityType, setActivityType] = useState<AttendanceSession['activityType']>('Latihan');
  const [targetScope, setTargetScope] = useState<AttendanceSession['targetScope']>('SEMUA');

  const canManage = isLeaderOrTeacher(user.role);

  const load = async (force = false) => {
    setLoading(true);
    try {
      const [sList, rList] = await Promise.all([
        fetchClassCollection<AttendanceSession>('attendanceSessions', classId, { forceRefresh: force }).catch(() => [] as AttendanceSession[]),
        fetchClassCollection<AttendanceRecord>('attendanceRecords', classId, { forceRefresh: force }).catch(() => [] as AttendanceRecord[]),
      ]);
      setSessions(sList);
      setRecords(rList);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(false);
    return subscribeDataSync(['attendanceSessions', 'attendanceRecords'], classId, () => {
      load(false);
    });
  }, [classId]);

  const handleCreateSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const id = makeId('ses');
    const session: AttendanceSession = {
      id,
      classId,
      stage: currentStage,
      date,
      title: title.trim(),
      activityType,
      targetScope,
      isOpen: true,
      createdBy: user.uid,
      creatorName: user.name,
      creatorRole: user.role,
      createdAt: new Date().toISOString(),
    };
    await saveClassDocument('attendanceSessions', id, classId, session as unknown as Record<string, unknown>);
    setSessions((prev) => [session, ...prev]);
    setTitle('');
    setShowCreate(false);
    showToast('Sesi presensi dibuka untuk kelas.', 'success');
  };

  const handleCheckIn = async (session: AttendanceSession, status: AttendanceRecord['status'], targetStudent?: UserProfile) => {
    const student = targetStudent || user;
    const recId = `${session.id}_${student.uid}`;
    const rec: AttendanceRecord = {
      id: recId,
      sessionId: session.id,
      studentId: student.uid,
      studentName: student.name,
      classId,
      status,
      timestamp: new Date().toISOString(),
      isOnBehalf: Boolean(targetStudent),
      ...(targetStudent ? { filledByName: user.name } : {}),
    };
    await saveClassDocument('attendanceRecords', recId, classId, rec as unknown as Record<string, unknown>);
    setRecords((prev) => [rec, ...prev.filter((r) => r.id !== recId)]);
    showToast(`Presensi ${student.name}: ${status} tercatat.`, 'success');
  };

  const handleCloseSession = async (session: AttendanceSession) => {
    const autoCount = await closeAttendanceSessionWithAutoAlpa(session, classUsers, records);
    await load(false);
    showToast(`Sesi ditutup. ${autoCount} siswa belum mengisi otomatis ditandai Alpa.`, 'info');
  };

  const visibleSessions = sessions.filter((s) => canManage || isSessionRelevantToStudent(s, user));

  const openSessionsCount = visibleSessions.filter((s) => s.isOpen).length;
  const totalPresentRecords = records.filter((r) => r.status === 'Hadir').length;

  return (
    <div className="space-y-5">
      <SectionHeader
        eyebrow="Presensi & Disiplin"
        title="Presensi Kehadiran Produksi"
        subtitle="Rekam kehadiran latihan, rapat, dan gladi resik. Menutup sesi otomatis menandai Alpa siswa yang belum mengisi."
        actions={
          <>
            <button
              type="button"
              onClick={() => load(true)}
              className="min-h-[40px] px-3.5 py-2 text-xs font-semibold rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 flex items-center gap-1.5 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Segarkan</span>
            </button>
            {canManage && (
              <button
                type="button"
                onClick={() => setShowCreate(!showCreate)}
                className="min-h-[40px] px-4 py-2 text-xs font-bold rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 flex items-center gap-1.5 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{showCreate ? 'Tutup Form' : 'Buka Sesi Presensi'}</span>
              </button>
            )}
          </>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <MetricCard
          label="Sesi Presensi Dibuka"
          value={openSessionsCount}
          helper={openSessionsCount > 0 ? 'Menunggu check-in anggota' : 'Semua sesi telah ditutup'}
          tone={openSessionsCount > 0 ? 'positive' : 'default'}
          icon={UserCheck}
        />
        <MetricCard
          label="Total Sesi Produksi"
          value={visibleSessions.length}
          helper="Latihan, rapat & gladi"
          icon={Calendar}
        />
        <MetricCard
          label="Total Kehadiran Tercatat"
          value={totalPresentRecords}
          helper={`Dari ${records.length} log presensi`}
          tone="accent"
          icon={CheckCircle2}
        />
      </div>

      {showCreate && canManage && (
        <form onSubmit={handleCreateSession} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold mb-1">Judul Sesi Kegiatan</label>
            <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Contoh: Latihan Blocking Babak 2" className="w-full px-3 py-2 text-sm rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700" required />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Tanggal</label>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-full px-3 py-2 text-sm rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700" required />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Jenis &amp; Target</label>
            <div className="flex gap-2">
              <select value={activityType} onChange={(e) => setActivityType(e.target.value as any)} className="w-1/2 px-2 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                <option value="Rapat">Rapat</option>
                <option value="Latihan">Latihan</option>
                <option value="Gladi">Gladi</option>
                <option value="Pementasan">Pementasan</option>
                <option value="Lainnya">Lainnya</option>
              </select>
              <select value={targetScope} onChange={(e) => setTargetScope(e.target.value as any)} className="w-1/2 px-2 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                <option value="SEMUA">Semua</option>
                <option value="PENGURUS_INTI">Pengurus Inti</option>
                <option value="PEMAIN_MUSIK">Pemeran &amp; Musik</option>
              </select>
            </div>
          </div>
          <div className="sm:col-span-2 lg:col-span-4 flex justify-end">
            <button type="submit" className="px-5 py-2 bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs rounded-xl">
              Buka Sesi Sekarang
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <CardSkeleton count={3} />
      ) : visibleSessions.length === 0 ? (
        <EmptyState
          icon={Calendar}
          title="Belum Ada Sesi Presensi"
          description="Sesi presensi latihan, rapat, atau gladi resik yang dibuka akan tampil di sini."
          actionLabel={canManage && !showCreate ? 'Buka Sesi Presensi' : undefined}
          onAction={canManage ? () => setShowCreate(true) : undefined}
        />
      ) : (
        <div className="space-y-4">
          {visibleSessions.map((ses) => {
            const sesRecords = records.filter((r) => r.sessionId === ses.id);
            const myRecord = sesRecords.find((r) => r.studentId === user.uid);
            const students = classUsers.filter((u) => !['Super Admin', 'Admin', 'Guru Pengampu'].includes(u.role));

            return (
              <div key={ses.id} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className={ses.isOpen ? 'text-emerald-500 font-bold' : 'text-slate-500 font-semibold'}>
                        {ses.isOpen ? 'Sesi Dibuka' : 'Sesi Ditutup'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{ses.date}</span>
                      <span aria-hidden="true">·</span>
                      <span>{ses.activityType}</span>
                      <span aria-hidden="true">·</span>
                      <span>{ses.stage}</span>
                    </div>
                    <h3 className="text-base font-bold text-slate-900 dark:text-white mt-0.5">{ses.title}</h3>
                  </div>

                  {canManage && ses.isOpen && (
                    <button
                      onClick={() => handleCloseSession(ses)}
                      className="px-3.5 py-2 bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold rounded-xl self-start sm:self-center"
                    >
                      Tutup Sesi &amp; Auto-Alpa
                    </button>
                  )}
                </div>

                {/* Student Check-in Buttons */}
                {!isTeacherOrAdmin(user.role) && (
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                    {myRecord ? (
                      <div className="flex items-center gap-2 text-xs">
                        <UserCheck className="w-4 h-4 text-emerald-500" />
                        <span className="font-semibold text-slate-900 dark:text-white">Status Anda: {myRecord.status}</span>
                        <span className="text-slate-500 font-mono">({new Date(myRecord.timestamp).toLocaleTimeString('id-ID')})</span>
                      </div>
                    ) : ses.isOpen ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs text-slate-500 mr-1">Isi kehadiran:</span>
                        {(['Hadir', 'Izin', 'Sakit'] as const).map((st) => (
                          <button
                            key={st}
                            type="button"
                            onClick={() => handleCheckIn(ses, st)}
                            className="min-h-[40px] px-4 py-2 text-xs font-bold rounded-xl bg-slate-100 hover:bg-amber-400 hover:text-slate-950 dark:bg-slate-800 dark:hover:bg-amber-400 text-slate-800 dark:text-slate-200 transition-colors whitespace-nowrap"
                          >
                            {st}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs font-semibold text-rose-500">Sesi telah ditutup dan Anda tidak mengisi kehadiran.</p>
                    )}
                  </div>
                )}

                {/* Teacher/Leader Roster View */}
                {canManage && (
                  <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
                    <p className="text-xs font-semibold text-slate-500 mb-2 tabular-nums">
                      Rekap tercatat: {sesRecords.length} dari {students.length} siswa
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-56 overflow-y-auto">
                      {students.map((st) => {
                        const rec = sesRecords.find((r) => r.studentId === st.uid);
                        return (
                          <div key={st.uid} className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/50 text-xs">
                            <span className="truncate font-medium text-slate-800 dark:text-slate-200">{st.name}</span>
                            {rec ? (
                              <span
                                className={`font-bold shrink-0 ${
                                  rec.status === 'Hadir'
                                    ? 'text-emerald-500'
                                    : rec.status === 'Alpa'
                                    ? 'text-rose-500'
                                    : 'text-amber-500'
                                }`}
                              >
                                {rec.status}
                              </span>
                            ) : ses.isOpen ? (
                              <div className="flex gap-1 shrink-0">
                                {(['Hadir', 'Izin', 'Sakit', 'Alpa'] as const).map((s) => (
                                  <button
                                    key={s}
                                    onClick={() => handleCheckIn(ses, s, st)}
                                    className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 hover:bg-amber-400 hover:text-slate-950 text-[10px] font-bold"
                                  >
                                    {s[0]}
                                  </button>
                                ))}
                              </div>
                            ) : (
                              <span className="text-slate-400">Belum</span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function AttendanceStatsModule({ classId, classUsers }: BaseProps) {
  const [sessions, setSessions] = useState<AttendanceSession[]>([]);
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [search, setSearch] = useState('');

  useEffect(() => {
    const loadStats = async () => {
      try {
        const [s, r] = await Promise.all([
          fetchClassCollection<AttendanceSession>('attendanceSessions', classId).catch(() => [] as AttendanceSession[]),
          fetchClassCollection<AttendanceRecord>('attendanceRecords', classId).catch(() => [] as AttendanceRecord[]),
        ]);
        setSessions(s);
        setRecords(r);
      } catch {
        // fallback handled per collection
      }
    };
    loadStats();
    return subscribeDataSync(['attendanceSessions', 'attendanceRecords'], classId, loadStats);
  }, [classId]);

  const students = classUsers.filter((u) => !['Super Admin', 'Admin', 'Guru Pengampu'].includes(u.role));

  const rows = useMemo(() => {
    return students.map((st) => {
      const myRecs = records.filter((r) => r.studentId === st.uid);
      const total = Math.max(1, sessions.length);
      const hadir = myRecs.filter((r) => r.status === 'Hadir').length;
      const izin = myRecs.filter((r) => r.status === 'Izin').length;
      const sakit = myRecs.filter((r) => r.status === 'Sakit').length;
      const alpa = myRecs.filter((r) => r.status === 'Alpa').length;
      return {
        student: st,
        hadirPct: Math.round((hadir / total) * 100),
        izin,
        sakit,
        alpa,
      };
    });
  }, [students, records, sessions.length]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      `${r.student.name} ${r.student.role} ${r.student.divisionName || ''}`.toLowerCase().includes(q)
    );
  }, [rows, search]);

  const divChart = useMemo(() => {
    const map = new Map<string, { sum: number; count: number }>();
    rows.forEach((r) => {
      const div = r.student.divisionName || 'Lainnya';
      const cur = map.get(div) || { sum: 0, count: 0 };
      cur.sum += r.hadirPct;
      cur.count += 1;
      map.set(div, cur);
    });
    return Array.from(map.entries()).map(([name, val]) => ({
      name,
      kehadiran: Math.round(val.sum / Math.max(1, val.count)),
    }));
  }, [rows]);

  return (
    <div className="space-y-5">
      <SectionHeader
        eyebrow="Analitik Kehadiran"
        title="Statistik Absensi Kelas"
        subtitle={`Rekap persentase kehadiran dari ${sessions.length} sesi produksi kelas.`}
        actions={
          <button
            type="button"
            onClick={() =>
              exportToExcelXML('Statistik_Absensi', [
                {
                  name: 'Absensi',
                  headers: ['Nama', 'Peran', 'Divisi', '% Hadir', 'Izin', 'Sakit', 'Alpa'],
                  rows: rows.map((r) => [r.student.name, r.student.role, r.student.divisionName || '', r.hadirPct, r.izin, r.sakit, r.alpa]),
                },
              ])
            }
            className="min-h-[40px] px-4 py-2 bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs rounded-xl whitespace-nowrap"
          >
            Export Excel
          </button>
        }
      />

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 h-64">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={divChart}>
            <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.25} />
            <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#94a3b8' }} />
            <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#94a3b8' }} />
            <Tooltip />
            <Bar dataKey="kehadiran" name="% Hadir Rata-rata" fill="#10b981" radius={[6, 6, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>

      <FilterBar
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Cari nama siswa, peran, atau divisi..."
      />

      {filteredRows.length === 0 ? (
        <EmptyState
          icon={UserCheck}
          title={rows.length === 0 ? 'Belum Ada Data Presensi Siswa' : 'Siswa Tidak Ditemukan'}
          description={
            rows.length === 0
              ? 'Statistik kehadiran akan terhitung otomatis setelah sesi presensi dibuka dan diisi.'
              : 'Tidak ada data siswa yang cocok dengan kata kunci pencarian Anda.'
          }
          actionLabel={search ? 'Hapus Pencarian' : undefined}
          onAction={search ? () => setSearch('') : undefined}
        />
      ) : (
        <>
          <div className="md:hidden space-y-2.5">
            {filteredRows.map((r) => (
              <div
                key={r.student.uid}
                className={`rounded-2xl border p-4 flex items-center justify-between gap-3 ${
                  r.alpa >= 3
                    ? 'bg-rose-500/10 border-rose-500/40'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-900 dark:text-white truncate">{r.student.name}</p>
                  <p className="text-xs text-slate-500 truncate">{r.student.role}</p>
                  <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
                    Izin: {r.izin} · Sakit: {r.sakit} · Alpa:{' '}
                    <span className={r.alpa >= 3 ? 'text-rose-500 font-bold' : ''}>{r.alpa}</span>
                  </p>
                </div>
                <span className="text-lg font-extrabold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 shrink-0">
                  {r.hadirPct}%
                </span>
              </div>
            ))}
          </div>

          <div className="hidden md:block bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="px-4 py-3 font-semibold">Nama Siswa</th>
                  <th className="px-4 py-3 font-semibold">Peran</th>
                  <th className="px-4 py-3 font-semibold text-right">% Hadir</th>
                  <th className="px-4 py-3 font-semibold text-right">Izin</th>
                  <th className="px-4 py-3 font-semibold text-right">Sakit</th>
                  <th className="px-4 py-3 font-semibold text-right">Alpa</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredRows.map((r) => (
                  <tr key={r.student.uid} className={r.alpa >= 3 ? 'bg-rose-500/10' : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'}>
                    <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white">{r.student.name}</td>
                    <td className="px-4 py-3 text-slate-500">{r.student.role}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-bold">{r.hadirPct}%</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{r.izin}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{r.sakit}</td>
                    <td className={`px-4 py-3 text-right font-mono tabular-nums font-bold ${r.alpa >= 3 ? 'text-rose-500' : ''}`}>
                      {r.alpa}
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
// 4. JADWAL AGENDA & RSVP
// ==========================================
export function ScheduleModule({ user, classId, allClasses = [] }: BaseProps) {
  const { showToast } = useToast();
  const [schedules, setSchedules] = useState<ScheduleItem[]>([]);
  const [confirmations, setConfirmations] = useState<ScheduleConfirmation[]>([]);
  const [showAllClasses, setShowAllClasses] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState('');
  const [startAt, setStartAt] = useState('');
  const [endAt, setEndAt] = useState('');
  const [location, setLocation] = useState('Aula SMPN 10 Samarinda');
  const [type, setType] = useState<ScheduleItem['type']>('Latihan');

  const canCreate = isLeaderOrTeacher(user.role);
  const isTeacher = isTeacherOrAdmin(user.role);

  const loadSchedules = async (force = false) => {
    const classIdsToFetch =
      showAllClasses && isTeacher && allClasses.length > 0 ? allClasses.map((c) => c.id) : [classId];
    try {
      const [s, c] = await Promise.all([
        (classIdsToFetch.length > 1
          ? fetchTeacherAllSchedules(classIdsToFetch, force)
          : fetchClassCollection<ScheduleItem>('schedules', classId, { forceRefresh: force })
        ).catch(() => [] as ScheduleItem[]),
        fetchClassCollection<ScheduleConfirmation>('scheduleConfirmations', classId, { forceRefresh: force }).catch(
          () => [] as ScheduleConfirmation[]
        ),
      ]);
      setSchedules(s);
      setConfirmations(c);
    } catch {
      // fallback handled per collection
    }
  };

  useEffect(() => {
    loadSchedules(false);
    return subscribeDataSync(['schedules', 'scheduleConfirmations'], classId, () => {
      loadSchedules(false);
    });
  }, [classId, showAllClasses]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = makeId('sch');
    const item: ScheduleItem = {
      id,
      classId,
      title: title.trim(),
      startAt,
      endAt: endAt || startAt,
      location: location.trim(),
      type,
      createdBy: user.uid,
      createdAt: new Date().toISOString(),
    };
    await saveClassDocument('schedules', id, classId, item as unknown as Record<string, unknown>);
    setSchedules((prev) => [item, ...prev]);
    setTitle('');
    setShowForm(false);
    showToast('Agenda jadwal ditambahkan.', 'success');
  };

  const handleRsvp = async (sch: ScheduleItem, status: 'HADIR' | 'BERHALANGAN') => {
    const id = `${sch.id}_${user.uid}`;
    const now = new Date().toISOString();
    const item: ScheduleConfirmation = {
      id,
      scheduleId: sch.id,
      userId: user.uid,
      userName: user.name,
      classId: sch.classId || classId,
      status,
      confirmedAt: now,
      createdAt: now,
    };
    await saveClassDocument('scheduleConfirmations', id, sch.classId || classId, item as unknown as Record<string, unknown>);
    setConfirmations((prev) => [item, ...prev.filter((c) => c.id !== id)]);
    showToast(`Konfirmasi RSVP: ${status}`, 'success');
  };

  const handleDelete = async (sch: ScheduleItem) => {
    await deleteClassDocument('schedules', sch.id, sch.classId || classId);
    setSchedules((prev) => prev.filter((x) => x.id !== sch.id));
    showToast('Agenda jadwal dihapus.', 'info');
  };

  return (
    <div className="space-y-5">
      <SectionHeader
        eyebrow="Agenda & RSVP"
        title="Jadwal & Agenda Produksi"
        subtitle="Kalender rapat pleno, latihan rutin, gladi resik, dan hari pementasan kelas."
        actions={
          <>
            {isTeacher && allClasses.length > 1 && (
              <button
                type="button"
                onClick={() => setShowAllClasses((v) => !v)}
                className={`min-h-[40px] px-3.5 py-2 text-xs font-semibold rounded-xl border whitespace-nowrap ${
                  showAllClasses
                    ? 'bg-amber-500/15 border-amber-500 text-amber-600 dark:text-amber-300'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {showAllClasses ? 'Semua Kelas Saya' : 'Hanya Kelas Aktif'}
              </button>
            )}
            {canCreate && (
              <button
                type="button"
                onClick={() => setShowForm(!showForm)}
                className="min-h-[40px] px-4 py-2 text-xs font-bold rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 flex items-center gap-1.5 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{showForm ? 'Tutup Form' : 'Tambah Agenda'}</span>
              </button>
            )}
          </>
        }
      />

      {showForm && canCreate && (
        <form onSubmit={handleAdd} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 grid grid-cols-1 md:grid-cols-3 gap-4">
          <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Judul agenda..." className="px-3 py-2 text-sm rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700" required />
          <input type="datetime-local" value={startAt} onChange={(e) => setStartAt(e.target.value)} className="px-3 py-2 text-sm rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700" required />
          <input type="text" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Lokasi..." className="px-3 py-2 text-sm rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700" required />
          <select value={type} onChange={(e) => setType(e.target.value as any)} className="px-3 py-2 text-sm rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
            <option value="Rapat">Rapat</option>
            <option value="Latihan">Latihan</option>
            <option value="Gladi">Gladi</option>
            <option value="Pementasan">Pementasan</option>
          </select>
          <button type="submit" className="px-4 py-2 bg-amber-400 text-slate-950 font-bold text-xs rounded-xl md:col-span-2">
            Simpan Agenda
          </button>
        </form>
      )}

      {schedules.length === 0 ? (
        <EmptyState
          icon={Calendar}
          title="Belum Ada Agenda Terjadwal"
          description="Agenda latihan, rapat pleno, dan gladi resik kelas akan tampil di sini."
          actionLabel={canCreate && !showForm ? 'Tambah Agenda' : undefined}
          onAction={canCreate ? () => setShowForm(true) : undefined}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {schedules.map((sch) => {
            const myRsvp = confirmations.find((c) => c.scheduleId === sch.id && c.userId === user.uid);
            const isDeclined = myRsvp?.status === 'BERHALANGAN' || myRsvp?.status === 'TIDAK_HADIR';
            const hadirCount = confirmations.filter((c) => c.scheduleId === sch.id && c.status === 'HADIR').length;
            const clsLabel = allClasses.find((c) => c.id === sch.classId)?.name;
            return (
              <div key={sch.id} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-amber-600 dark:text-amber-400">{sch.type}</span>
                    {showAllClasses && clsLabel && <span className="font-semibold text-slate-400">· {clsLabel}</span>}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono">{(sch.startAt || '').replace('T', ' ')}</span>
                    {canCreate && (
                      <button onClick={() => handleDelete(sch)} className="text-slate-400 hover:text-rose-500 p-0.5" title="Hapus agenda">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">{sch.title}</h3>
                <p className="text-xs text-slate-500">Lokasi: {sch.location} · {hadirCount} konfirmasi hadir</p>
                <div className="flex items-center gap-2 pt-2">
                  <button
                    onClick={() => handleRsvp(sch, 'HADIR')}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg border ${
                      myRsvp?.status === 'HADIR'
                        ? 'bg-emerald-500 text-white border-emerald-500'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    Hadir
                  </button>
                  <button
                    onClick={() => handleRsvp(sch, 'BERHALANGAN')}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg border ${
                      isDeclined
                        ? 'bg-rose-500 text-white border-rose-500'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    Berhalangan
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ==========================================
// 5. TUGAS & DEADLINE + PHOTO EVIDENCE + TEMPLATE HUB
// ==========================================
export function DeadlineModule({ user, classId, classUsers, currentStage, onNavigate }: BaseProps) {
  const { showToast } = useToast();
  const [deadlines, setDeadlines] = useState<DeadlineItem[]>([]);
  const [submissions, setSubmissions] = useState<DeadlineSubmission[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);

  // Filters
  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState<ProductionStage | 'ALL'>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PENDING' | 'DONE' | 'LATE'>('ALL');

  // Create form
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [dueDate, setDueDate] = useState(new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10));
  const [priority, setPriority] = useState<DeadlineItem['priority']>('HIGH');
  const [targetScope, setTargetScope] = useState<DeadlineItem['targetScope']>('SEMUA');
  const [targetRole, setTargetRole] = useState<string>('Pemeran');
  const [targetDivision, setTargetDivision] = useState<string>('Tata Panggung');

  // Submit modal
  const [activeDeadline, setActiveDeadline] = useState<DeadlineItem | null>(null);
  const [photos, setPhotos] = useState<PhotoEvidence[]>([]);
  const [caption, setCaption] = useState('');
  const [confirmedOriginal, setConfirmedOriginal] = useState(false);

  // Teacher feedback modal
  const [feedbackTarget, setFeedbackTarget] = useState<DeadlineSubmission | null>(null);
  const [feedbackText, setFeedbackText] = useState('');

  const canCreate = isLeaderOrTeacher(user.role) || user.role.startsWith('Koordinator');
  const isTeacher = isTeacherOrAdmin(user.role);

  const load = async (force = false) => {
    setLoading(true);
    try {
      const [dList, sList] = await Promise.all([
        fetchClassCollection<DeadlineItem>('deadlines', classId, { forceRefresh: force }).catch(() => [] as DeadlineItem[]),
        fetchClassCollection<DeadlineSubmission>('deadlineSubmissions', classId, { forceRefresh: force }).catch(() => [] as DeadlineSubmission[]),
      ]);
      setDeadlines(dList);
      setSubmissions(sList);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(false);
    return subscribeDataSync(['deadlines', 'deadlineSubmissions'], classId, () => {
      load(false);
    });
  }, [classId]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = makeId('dl');
    const item: DeadlineItem = {
      id,
      classId,
      stage: stageFilter === 'ALL' ? currentStage : stageFilter,
      title: title.trim(),
      description: description.trim(),
      dueDate,
      priority,
      targetScope,
      ...(targetScope === 'PERAN' ? { targetRole } : {}),
      ...(targetScope === 'DIVISI' ? { targetDivision } : {}),
      isCritical: priority === 'CRITICAL',
      status: 'PENDING',
      createdBy: user.uid,
      createdAt: new Date().toISOString(),
    };
    await saveClassDocument('deadlines', id, classId, item as unknown as Record<string, unknown>);
    setDeadlines((prev) => [item, ...prev]);
    setTitle('');
    setDescription('');
    setShowCreate(false);
    showToast('Tugas baru berhasil diterbitkan.', 'success');
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []).slice(0, 3 - photos.length);
    for (const file of files) {
      if (containsForbiddenWords(file.name)) {
        showToast('Nama file mengandung kata terlarang.', 'error');
        continue;
      }
      const dataUrl = await compressImageFile(file, 260000);
      setPhotos((prev) => [
        ...prev.slice(0, 2),
        { dataUrl, caption: caption || file.name, fileName: file.name, sizeBytes: dataUrl.length },
      ]);
    }
  };

  const handleSubmitProof = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDeadline) return;
    if (activeDeadline.stage === 'PELAKSANAAN' && photos.length === 0) {
      showToast('Pada tahap PELAKSANAAN wajib melampirkan minimal 1 foto bukti.', 'warning');
      return;
    }
    if (containsForbiddenWords(caption)) {
      showToast('Keterangan mengandung kata yang tidak diperbolehkan.', 'error');
      return;
    }
    if (!confirmedOriginal) {
      showToast('Centang pernyataan keaslian bukti pengerjaan.', 'warning');
      return;
    }

    const subId = `${activeDeadline.id}_${user.uid}`;
    const todayStr = new Date().toISOString().slice(0, 10);
    const isLate = todayStr > activeDeadline.dueDate;
    const sub: DeadlineSubmission = {
      id: subId,
      deadlineId: activeDeadline.id,
      studentId: user.uid,
      studentName: user.name,
      classId,
      status: isLate ? 'TERLAMBAT' : 'SELESAI',
      submittedAt: new Date().toISOString(),
      photos: photos.map((p) => ({ ...p, caption: caption || p.caption })),
    };

    await saveClassDocument('deadlineSubmissions', subId, classId, sub as unknown as Record<string, unknown>);
    setSubmissions((prev) => [sub, ...prev.filter((s) => s.id !== subId)]);
    await recordAuditLog({
      user,
      action: 'SUBMIT',
      targetType: 'deadline',
      targetId: activeDeadline.id,
      details: `Mengumpulkan tugas: ${activeDeadline.title} (${sub.status})`,
    });

    const teachers = classUsers.filter((u) => u.role === 'Guru Pengampu');
    if (teachers.length > 0) {
      await notifyUsers(
        teachers.map((t) => t.uid),
        classId,
        {
          title: `Pengumpulan Tugas: ${activeDeadline.title}`,
          message: `${user.name} mengumpulkan bukti untuk "${activeDeadline.title}" (${sub.status}).`,
          category: 'Tugas',
          link: 'tugas',
        }
      );
    }

    setActiveDeadline(null);
    setPhotos([]);
    setCaption('');
    setConfirmedOriginal(false);
    showToast(
      isLate
        ? 'Bukti tugas terkirim (TERLAMBAT). Pengumpulan terlambat tidak dihitung penuh pada skor Tanggung Jawab 360°.'
        : 'Bukti tugas tepat waktu (SELESAI)! Skor Tanggung Jawab 360° otomatis diperbarui.',
      isLate ? 'warning' : 'success'
    );
  };

  const openFeedbackModal = (sub: DeadlineSubmission) => {
    setFeedbackTarget(sub);
    setFeedbackText(sub.feedback || 'Bagus, pertahankan dan lanjutkan!');
  };

  const handleSaveFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!feedbackTarget) return;
    const text = feedbackText.trim();
    if (!text) return;
    const updated: DeadlineSubmission = { ...feedbackTarget, feedback: text, feedbackBy: user.name };
    await saveClassDocument('deadlineSubmissions', feedbackTarget.id, classId, updated as unknown as Record<string, unknown>);
    setSubmissions((prev) => prev.map((s) => (s.id === feedbackTarget.id ? updated : s)));
    await notifyUsers([feedbackTarget.studentId], classId, {
      title: 'Feedback Tugas Baru',
      message: `${user.name} memberi catatan pada tugas Anda: "${text}"`,
      category: 'Feedback',
      link: 'tugas',
    });
    setFeedbackTarget(null);
    setFeedbackText('');
    showToast('Feedback tersimpan dan dinotifikasikan ke siswa.', 'success');
  };

  const relevantDeadlines = useMemo(
    () =>
      deadlines
        .filter((d) => d.status !== 'CANCELLED' && (canCreate || isTaskRelevantToStudent(d, user)))
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    [deadlines, canCreate, user]
  );

  const todayStr = new Date().toISOString().slice(0, 10);

  const summaryStats = useMemo(() => {
    let onTime = 0;
    let lateOrOverdue = 0;
    let waiting = 0;
    relevantDeadlines.forEach((d) => {
      const mine = submissions.find((s) => s.deadlineId === d.id && s.studentId === user.uid);
      if (isTeacher) {
        const dlSubs = submissions.filter((s) => s.deadlineId === d.id);
        if (dlSubs.some((s) => s.status === 'SELESAI')) onTime++;
        else if (d.dueDate < todayStr) lateOrOverdue++;
        else waiting++;
      } else if (mine) {
        const subDate = (mine.submittedAt || '').slice(0, 10);
        if (mine.status === 'SELESAI' && (!subDate || subDate <= d.dueDate)) onTime++;
        else lateOrOverdue++;
      } else if (d.dueDate < todayStr) {
        lateOrOverdue++;
      } else {
        waiting++;
      }
    });
    return { total: relevantDeadlines.length, onTime, lateOrOverdue, waiting };
  }, [relevantDeadlines, submissions, user.uid, isTeacher, todayStr]);

  const visibleDeadlines = useMemo(() => {
    const q = search.trim().toLowerCase();
    return relevantDeadlines.filter((dl) => {
      if (stageFilter !== 'ALL' && dl.stage !== stageFilter) return false;
      const mySub = submissions.find((s) => s.deadlineId === dl.id && s.studentId === user.uid);
      const isOverdue = !mySub && dl.dueDate < todayStr;
      if (statusFilter === 'PENDING' && mySub) return false;
      if (statusFilter === 'DONE' && mySub?.status !== 'SELESAI') return false;
      if (statusFilter === 'LATE' && mySub?.status !== 'TERLAMBAT' && !isOverdue) return false;
      if (
        q &&
        !`${dl.title} ${dl.description} ${dl.targetRole || ''} ${(dl.targetRoles || []).join(' ')} ${dl.targetDivision || ''}`
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [relevantDeadlines, stageFilter, statusFilter, search, submissions, user.uid, todayStr]);

  return (
    <div className="space-y-5">
      <SectionHeader
        eyebrow="Operasional Tugas Produksi"
        title={`Tugas & Deadline (${currentStage})`}
        subtitle="Hanya pengumpulan berstatus SELESAI sebelum tenggat yang dihitung penuh ke nilai Tanggung Jawab / Kedisiplinan 360°."
        actions={
          <>
            {canCreate && onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('template-hub')}
                className="min-h-[40px] px-3.5 py-2 text-xs font-semibold rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-amber-500/50 text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span>Impor Template Hub</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => load(true)}
              className="min-h-[40px] px-3.5 py-2 text-xs font-semibold rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-amber-500/50 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Segarkan</span>
            </button>
            {canCreate && (
              <button
                type="button"
                onClick={() => setShowCreate(!showCreate)}
                className="min-h-[40px] px-4 py-2 text-xs font-bold rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Buat Tugas</span>
              </button>
            )}
          </>
        }
      />

      <div className="grid grid-cols-3 gap-3">
        <MetricCard
          label="Total Tugas"
          value={summaryStats.total}
          helper={stageFilter === 'ALL' ? 'Semua tahap' : `Tahap ${stageFilter}`}
          icon={CheckSquare}
        />
        <MetricCard
          label={isTeacher ? 'Ada Tepat Waktu' : 'Selesai Tepat Waktu'}
          value={summaryStats.onTime}
          helper="Dihitung penuh di 360°"
          tone="positive"
          icon={CheckCircle2}
        />
        <MetricCard
          label="Menunggu / Terlambat"
          value={`${summaryStats.waiting} / ${summaryStats.lateOrOverdue}`}
          helper="Belum selesai / Lewat"
          tone={summaryStats.lateOrOverdue > 0 ? 'danger' : 'accent'}
          icon={Clock}
        />
      </div>

      <FilterBar
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Cari judul tugas, peran target, atau deskripsi..."
      >
        <select
          aria-label="Filter tahap tugas"
          value={stageFilter}
          onChange={(e) => setStageFilter(e.target.value as ProductionStage | 'ALL')}
          className="min-h-[40px] px-3 py-2 text-xs font-semibold rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
        >
          <option value="ALL">Semua Tahap</option>
          {STAGES.map((st) => (
            <option key={st.key} value={st.key}>
              {st.label}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter status tugas"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'ALL' | 'PENDING' | 'DONE' | 'LATE')}
          className="min-h-[40px] px-3 py-2 text-xs font-semibold rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
        >
          <option value="ALL">Semua Status</option>
          <option value="PENDING">Belum Dikumpulkan</option>
          <option value="DONE">Tepat Waktu (SELESAI)</option>
          <option value="LATE">Terlambat / Terlewat</option>
        </select>
      </FilterBar>

      {showCreate && canCreate && (
        <form
          onSubmit={handleCreate}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white font-display">
              Terbitkan Tugas Manual ({stageFilter === 'ALL' ? currentStage : stageFilter})
            </h3>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="text-xs font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white"
            >
              Tutup
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold mb-1">Judul Tugas</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Contoh: Uji Blocking Adegan 2"
                className="w-full min-h-[40px] px-3 py-2 text-xs sm:text-sm rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Tenggat Waktu</label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full min-h-[40px] px-3 py-2 text-xs sm:text-sm rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 tabular-nums"
                required
              />
            </div>
          </div>
          <textarea
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Instruksi dan kriteria bukti pengerjaan..."
            className="w-full px-3 py-2 text-xs sm:text-sm rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
            required
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-2">
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as DeadlineItem['priority'])}
                className="min-h-[40px] px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              >
                <option value="LOW">LOW</option>
                <option value="MEDIUM">MEDIUM</option>
                <option value="HIGH">HIGH</option>
                <option value="CRITICAL">CRITICAL</option>
              </select>
              <select
                value={targetScope}
                onChange={(e) => setTargetScope(e.target.value as DeadlineItem['targetScope'])}
                className="min-h-[40px] px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              >
                <option value="SEMUA">Semua Siswa</option>
                <option value="DIVISI">Per Divisi</option>
                <option value="PERAN">Per Peran</option>
              </select>
              {targetScope === 'PERAN' && (
                <select
                  value={targetRole}
                  onChange={(e) => setTargetRole(e.target.value)}
                  className="min-h-[40px] px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                >
                  {STUDENT_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              )}
              {targetScope === 'DIVISI' && (
                <select
                  value={targetDivision}
                  onChange={(e) => setTargetDivision(e.target.value)}
                  className="min-h-[40px] px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                >
                  <option value="Tata Panggung">Divisi Tata Panggung</option>
                  <option value="Tata Rias">Divisi Tata Rias</option>
                  <option value="Tata Busana">Divisi Tata Busana</option>
                  <option value="Tata Musik & Suara">Divisi Tata Musik &amp; Suara</option>
                  <option value="Perlengkapan">Divisi Perlengkapan</option>
                  <option value="Publikasi & Dokumentasi">Divisi Publikasi &amp; Dokumentasi</option>
                </select>
              )}
            </div>
            <button
              type="submit"
              className="min-h-[40px] px-5 py-2 bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs rounded-xl whitespace-nowrap"
            >
              Terbitkan Tugas
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <CardSkeleton count={3} />
      ) : visibleDeadlines.length === 0 ? (
        <EmptyState
          icon={CheckSquare}
          title="Tidak Ada Tugas yang Sesuai"
          description={
            relevantDeadlines.length === 0
              ? 'Belum ada tugas diterbitkan. Impor dari Template Hub atau buat tugas manual baru.'
              : 'Tidak ada tugas yang cocok dengan filter atau pencarian saat ini.'
          }
          actionLabel={
            relevantDeadlines.length === 0 && canCreate && onNavigate
              ? 'Buka Template Hub'
              : search || stageFilter !== 'ALL' || statusFilter !== 'ALL'
              ? 'Reset Filter'
              : undefined
          }
          onAction={
            relevantDeadlines.length === 0 && canCreate && onNavigate
              ? () => onNavigate('template-hub')
              : () => {
                  setSearch('');
                  setStageFilter('ALL');
                  setStatusFilter('ALL');
                }
          }
        />
      ) : (
        <div className="space-y-3">
          {visibleDeadlines.map((dl) => {
            const dlSubs = submissions.filter((s) => s.deadlineId === dl.id);
            const mySub = dlSubs.find((s) => s.studentId === user.uid);
            const isOverdue = !mySub && dl.dueDate < todayStr;
            const targetSummary =
              dl.targetScope === 'SEMUA'
                ? 'Semua Siswa'
                : dl.targetRoles?.length
                ? `${dl.targetRoles.length} Peran (${dl.targetRoles[0]}${dl.targetRoles.length > 1 ? ', dll.' : ''})`
                : dl.targetRole || dl.targetDivision || 'Produksi';

            return (
              <div
                key={dl.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      <span
                        className={
                          dl.priority === 'CRITICAL'
                            ? 'text-rose-600 dark:text-rose-400 font-bold'
                            : 'text-amber-600 dark:text-amber-400 font-semibold'
                        }
                      >
                        {dl.priority}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>Tahap {dl.stage}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">Tenggat: {dl.dueDate}</span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">Target: {targetSummary}</span>
                      {isOverdue && !isTeacher && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-rose-600 dark:text-rose-400">Melewati Tenggat</span>
                        </>
                      )}
                      {canCreate && (
                        <button
                          type="button"
                          onClick={async () => {
                            await deleteClassDocument('deadlines', dl.id, classId);
                            setDeadlines((prev) => prev.filter((x) => x.id !== dl.id));
                            showToast('Tugas dihapus.', 'info');
                          }}
                          className="ml-1 text-slate-400 hover:text-rose-500"
                          title="Hapus tugas"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    <h3 className="text-base font-bold text-slate-900 dark:text-white font-display">{dl.title}</h3>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{dl.description}</p>
                  </div>

                  {!isTeacher &&
                    (mySub ? (
                      <div className="sm:text-right shrink-0 space-y-1">
                        <StatusIndicator
                          icon={mySub.status === 'SELESAI' ? CheckCircle2 : AlertTriangle}
                          label={mySub.status === 'SELESAI' ? 'SELESAI (Dihitung Penuh)' : 'TERLAMBAT'}
                          tone={mySub.status === 'SELESAI' ? 'positive' : 'danger'}
                        />
                        {mySub.feedback && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">Catatan: {mySub.feedback}</p>
                        )}
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setActiveDeadline(dl)}
                        className="min-h-[40px] px-4 py-2 bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs rounded-xl shrink-0 whitespace-nowrap"
                      >
                        Kumpulkan Bukti
                      </button>
                    ))}
                </div>

                {isTeacher && dlSubs.length > 0 && (
                  <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
                    <p className="text-xs font-semibold text-slate-500 tabular-nums">
                      Pengumpulan ({dlSubs.length}):
                    </p>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                      {dlSubs.map((sub) => {
                        const subPhotos = sub.photos || sub.evidencePhotos || [];
                        const subNote = sub.note || sub.proofNote;
                        const subLink = sub.link || sub.proofUrl;
                        return (
                          <div
                            key={sub.id}
                            className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 space-y-2 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <p className="font-bold text-slate-900 dark:text-white truncate">{sub.studentName}</p>
                                <p className="text-[11px] text-slate-500 tabular-nums">
                                  <span
                                    className={
                                      sub.status === 'SELESAI'
                                        ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                                        : 'font-semibold text-rose-600 dark:text-rose-400'
                                    }
                                  >
                                    {sub.status}
                                  </span>{' '}
                                  · {subPhotos.length} foto
                                </p>
                                {subNote && <p className="text-[11px] text-slate-500 mt-0.5">{subNote}</p>}
                                {subLink && (
                                  <a
                                    href={subLink}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-[11px] text-blue-500 hover:underline block truncate"
                                  >
                                    Link Bukti
                                  </a>
                                )}
                                {sub.feedback && (
                                  <p className="text-[11px] text-emerald-600 dark:text-emerald-400 mt-0.5">
                                    Feedback: {sub.feedback}
                                  </p>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => openFeedbackModal(sub)}
                                className="min-h-[36px] px-3 py-1 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-amber-500/60 font-semibold rounded-lg shrink-0 whitespace-nowrap"
                              >
                                Feedback
                              </button>
                            </div>
                            {subPhotos.length > 0 && (
                              <div className="flex gap-1.5 overflow-x-auto">
                                {subPhotos.map((p, idx) => (
                                  <img
                                    key={idx}
                                    src={p.dataUrl}
                                    alt={p.fileName || 'Bukti'}
                                    className="h-12 w-12 rounded-lg object-cover shrink-0 border border-slate-200 dark:border-slate-700"
                                  />
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Submit Proof Modal */}
      {activeDeadline && (
        <ModalFrame
          eyebrow={`Tahap ${activeDeadline.stage} · Tenggat ${activeDeadline.dueDate}`}
          title="Kumpulkan Bukti Tugas"
          subtitle={activeDeadline.title}
          onClose={() => setActiveDeadline(null)}
          maxWidthClass="max-w-md"
        >
          <form onSubmit={handleSubmitProof} className="space-y-4">
            {todayStr > activeDeadline.dueDate && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                <span>
                  Tenggat sudah terlewati. Status pengumpulan akan tercatat <strong>TERLAMBAT</strong> dan tidak dihitung penuh pada komponen Tanggung Jawab nilai 360°.
                </span>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold mb-1.5">
                Unggah Foto Bukti (Maks. 3 foto, otomatis dikompres &le;260KB)
              </label>
              <label className="flex items-center justify-center gap-2 p-4 border-2 border-dashed border-slate-300 dark:border-slate-700 rounded-xl cursor-pointer hover:border-amber-400 text-xs font-medium text-slate-500">
                <Upload className="w-4 h-4" />
                <span>Pilih Foto Bukti ({photos.length}/3)</span>
                <input type="file" accept="image/*" multiple onChange={handlePhotoUpload} className="hidden" />
              </label>
              {photos.length > 0 && (
                <div className="grid grid-cols-3 gap-2 mt-2">
                  {photos.map((p, idx) => (
                    <img key={idx} src={p.dataUrl} alt={p.fileName} className="h-20 w-full object-cover rounded-lg" />
                  ))}
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Keterangan Pengerjaan</label>
              <textarea
                rows={2}
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder="Jelaskan progres yang telah diselesaikan..."
                className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                required
              />
            </div>

            <label className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={confirmedOriginal}
                onChange={(e) => setConfirmedOriginal(e.target.checked)}
                className="mt-0.5 rounded"
              />
              <span>Saya menyatakan bukti ini asli hasil pengerjaan tim/pribadi.</span>
            </label>

            <button
              type="submit"
              className="w-full min-h-[44px] py-2.5 bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs rounded-xl"
            >
              Kirim Bukti Tugas
            </button>
          </form>
        </ModalFrame>
      )}

      {/* Teacher Feedback Modal */}
      {feedbackTarget && (
        <ModalFrame
          title="Beri Catatan Umpan Balik"
          subtitle={`Untuk: ${feedbackTarget.studentName}`}
          onClose={() => setFeedbackTarget(null)}
          maxWidthClass="max-w-md"
        >
          <form onSubmit={handleSaveFeedback} className="space-y-4">
            <textarea
              rows={3}
              value={feedbackText}
              onChange={(e) => setFeedbackText(e.target.value)}
              placeholder="Tuliskan catatan apresiasi atau perbaikan tugas..."
              className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none focus:border-amber-500"
              required
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setFeedbackTarget(null)}
                className="min-h-[40px] px-4 py-2 text-xs font-semibold rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
              >
                Batal
              </button>
              <button
                type="submit"
                className="min-h-[40px] px-5 py-2 text-xs font-bold rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950"
              >
                Simpan Feedback
              </button>
            </div>
          </form>
        </ModalFrame>
      )}
    </div>
  );
}

const DIVISION_NAMES = [
  'Tata Panggung',
  'Tata Rias',
  'Tata Busana',
  'Tata Musik & Suara',
  'Perlengkapan',
  'Publikasi & Dokumentasi',
];

function formatTemplateTarget(tpl: DeadlineTemplate): string {
  if (tpl.targetScope === 'SEMUA') return 'Semua Siswa';
  if (tpl.targetRoles && tpl.targetRoles.length > 0) {
    if (tpl.targetRoles.length === ALL_COORDINATOR_ROLES.length && tpl.targetRoles.every((r) => ALL_COORDINATOR_ROLES.includes(r as UserRole))) {
      return `Semua Koordinator (${tpl.targetRoles.length} Peran)`;
    }
    if (tpl.targetRoles.length <= 2) return tpl.targetRoles.join(', ');
    return `${tpl.targetRoles[0]} +${tpl.targetRoles.length - 1} peran`;
  }
  return tpl.targetRole || tpl.targetDivision || 'Semua Siswa';
}

export function TemplateHubModule({ user, classId, allClasses = [], onNavigate }: BaseProps) {
  const { showToast } = useToast();
  const [tab, setTabState] = useState<'templates' | 'legacy' | 'submissions'>(() =>
    getSessionTab<'templates' | 'legacy' | 'submissions'>(
      'templatehub_tab',
      ['templates', 'legacy', 'submissions'],
      'templates'
    )
  );
  const setTab = (next: 'templates' | 'legacy' | 'submissions') => {
    setTabState(next);
    setSessionTab('templatehub_tab', next);
  };
  const [stageFilter, setStageFilterState] = useState<ProductionStage>(() =>
    getSessionTab<ProductionStage>(
      'templatehub_stage',
      ['PERSIAPAN', 'PELAKSANAAN', 'PERTUNJUKAN', 'PASCA'],
      'PERSIAPAN'
    )
  );
  const setStageFilter = (next: ProductionStage) => {
    setStageFilterState(next);
    setSessionTab('templatehub_stage', next);
  };
  const [roleFilter, setRoleFilter] = useState<string>('ALL');
  const [tplSearch, setTplSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isDuplicateModalOpen, setIsDuplicateModalOpen] = useState(false);
  const [targetClassIds, setTargetClassIds] = useState<string[]>([classId]);
  const [cloningTpl, setCloningTpl] = useState<DeadlineTemplate | null>(null);
  const [submissions, setSubmissions] = useState<TemplateSubmissionItem[]>([]);
  const [templateTitle, setTemplateTitle] = useState(DEADLINE_TEMPLATES[0]?.title || 'Dokumen Produksi');
  const [fileName, setFileName] = useState('');
  const [fileUrl, setFileUrl] = useState('');
  const [notes, setNotes] = useState('');
  const [duplicating, setDuplicating] = useState(false);

  useEffect(() => {
    const loadSubs = () => {
      fetchClassCollection<TemplateSubmissionItem>('templateSubmissions', classId)
        .then(setSubmissions)
        .catch(() => {});
    };
    loadSubs();
    return subscribeDataSync(['templateSubmissions'], classId, loadSubs);
  }, [classId]);

  const activeTemplatesCount = useMemo(
    () => DEADLINE_TEMPLATES.filter((t) => !t.isLegacy).length,
    []
  );
  const legacyTemplatesCount = useMemo(
    () => DEADLINE_TEMPLATES.filter((t) => Boolean(t.isLegacy)).length,
    []
  );

  const list = useMemo(() => {
    const q = tplSearch.trim().toLowerCase();
    return DEADLINE_TEMPLATES.filter((t) => {
      if (tab === 'legacy' ? !t.isLegacy : Boolean(t.isLegacy)) return false;
      if (t.stage !== stageFilter) return false;
      if (!isTemplateMatchingRoleFilter(t, roleFilter)) return false;
      if (
        q &&
        !`${t.title} ${t.description} ${t.targetRole || ''} ${(t.targetRoles || []).join(' ')} ${t.targetDivision || ''}`
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    }).sort((a, b) => a.daysFromNow - b.daysFromNow);
  }, [tab, stageFilter, roleFilter, tplSearch]);

  const availableClasses = useMemo(
    () => (allClasses.length > 0 ? allClasses : SEED_CLASSES),
    [allClasses]
  );

  const handleToggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const allVisibleSelected = list.length > 0 && list.every((t) => selectedIds.includes(t.id));

  const handleSelectAll = () => {
    if (allVisibleSelected) {
      const visibleSet = new Set(list.map((t) => t.id));
      setSelectedIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...list.map((t) => t.id)])));
    }
  };

  const applyTemplatesToClass = async (
    templatesToApply: DeadlineTemplate[],
    targetCId: string,
    cacheMap = new Map<string, DeadlineItem[]>()
  ) => {
    let existing = cacheMap.get(targetCId);
    if (!existing) {
      existing = await fetchClassCollection<DeadlineItem>('deadlines', targetCId).catch(() => [] as DeadlineItem[]);
      cacheMap.set(targetCId, existing);
    }
    let count = 0;
    let skipped = 0;
    const toSave: (DeadlineItem & Record<string, unknown>)[] = [];

    for (const tpl of templatesToApply) {
      const isDup = existing.some(
        (d) => d.stage === tpl.stage && d.title.toLowerCase() === tpl.title.toLowerCase()
      );
      if (isDup) {
        skipped++;
        continue;
      }
      const id = makeId('dl');
      const due = new Date(Date.now() + tpl.daysFromNow * 86400000).toISOString().slice(0, 10);
      const dl: DeadlineItem = {
        id,
        classId: targetCId,
        stage: tpl.stage,
        title: tpl.title,
        description: tpl.description,
        dueDate: due,
        priority: tpl.priority,
        targetScope: tpl.targetScope,
        ...(tpl.targetRole ? { targetRole: tpl.targetRole } : {}),
        ...(tpl.targetRoles && tpl.targetRoles.length > 0 ? { targetRoles: tpl.targetRoles } : {}),
        ...(tpl.targetDivision ? { targetDivision: tpl.targetDivision } : {}),
        isCritical: tpl.isCritical,
        status: 'PENDING',
        createdBy: user.uid,
        createdAt: new Date().toISOString(),
      };
      toSave.push(dl as DeadlineItem & Record<string, unknown>);
      existing.push(dl);
      count++;
    }
    if (toSave.length > 0) {
      await saveClassDocumentsBatch('deadlines', targetCId, toSave);
    }
    return { count, skipped };
  };

  const handleSendSelectedToDeadline = async () => {
    if (selectedIds.length === 0) {
      showToast('Pilih setidaknya satu template terlebih dahulu.', 'info');
      return;
    }
    const templatesToApply = DEADLINE_TEMPLATES.filter((t) => selectedIds.includes(t.id));
    const res = await applyTemplatesToClass(templatesToApply, classId);
    showToast(
      `Berhasil mengirim ${res.count} tugas terpilih ke Deadline (${res.skipped} duplikat dilewati).`,
      'success'
    );
    setSelectedIds([]);
    onNavigate?.('tugas');
  };

  const handleDuplicateToClasses = async (mode: 'selected' | 'all-stage') => {
    const templatesToApply =
      mode === 'selected'
        ? DEADLINE_TEMPLATES.filter((t) => selectedIds.includes(t.id))
        : list;

    if (templatesToApply.length === 0) {
      showToast('Tidak ada template yang dipilih untuk diduplikasi.', 'info');
      return;
    }
    if (targetClassIds.length === 0) {
      showToast('Pilih setidaknya satu kelas tujuan.', 'info');
      return;
    }

    setDuplicating(true);
    try {
      const cacheMap = new Map<string, DeadlineItem[]>();
      let totalApplied = 0;
      let totalSkipped = 0;
      for (const cId of targetClassIds) {
        const res = await applyTemplatesToClass(templatesToApply, cId, cacheMap);
        totalApplied += res.count;
        totalSkipped += res.skipped;
      }

      showToast(
        `Berhasil menduplikasi ${templatesToApply.length} template ke ${targetClassIds.length} kelas (${totalApplied} baru, ${totalSkipped} sudah ada).`,
        'success'
      );
      setIsDuplicateModalOpen(false);
      setSelectedIds([]);
    } finally {
      setDuplicating(false);
    }
  };

  const handleSaveSubmission = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fileUrl.trim() || !fileName.trim()) return;
    const id = makeId('tsub');
    const item: TemplateSubmissionItem = {
      id,
      classId,
      templateId: 'manual',
      templateTitle,
      templateCategory: stageFilter,
      fileUrl: fileUrl.trim(),
      fileName: fileName.trim(),
      notes: notes.trim(),
      uploaderId: user.uid,
      uploaderName: user.name,
      uploaderRole: user.role,
      createdAt: new Date().toISOString(),
    };
    await saveClassDocument('templateSubmissions', id, classId, item as unknown as Record<string, unknown>);
    setSubmissions((prev) => [item, ...prev]);
    setFileName('');
    setFileUrl('');
    setNotes('');
    showToast('Unggahan dokumen template tersimpan.', 'success');
  };

  return (
    <div className="space-y-5">
      <SectionHeader
        eyebrow="Katalog Tugas Terstandar Teater"
        title="Template Hub Tugas Produksi"
        subtitle={`${activeTemplatesCount} template standar aktif merata di 4 tahap & seluruh peran (ditambah ${legacyTemplatesCount} arsip legacy), dengan optimasi kuota baca cache per kelas.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {selectedIds.length > 0 && (
              <button
                type="button"
                onClick={handleSendSelectedToDeadline}
                className="min-h-[40px] px-4 py-2 bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <CheckSquare className="w-4 h-4 shrink-0" />
                <span>Kirim Terpilih ({selectedIds.length}) ke Deadline</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setIsDuplicateModalOpen(true)}
              className="min-h-[40px] px-4 py-2 bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white font-bold text-xs rounded-xl border border-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Copy className="w-4 h-4 text-amber-400 shrink-0" />
              <span>Duplikat ke Kelas Tujuan</span>
            </button>
          </div>
        }
      />

      <SegmentedTabs
        value={tab}
        onChange={(nextTab) => {
          setTab(nextTab);
          setSelectedIds([]);
        }}
        items={[
          { id: 'templates', label: `Katalog Aktif (${activeTemplatesCount})` },
          { id: 'legacy', label: `Arsip Legacy (${legacyTemplatesCount})` },
          { id: 'submissions', label: `Riwayat Unggahan (${submissions.length})` },
        ]}
      />

      {tab === 'templates' || tab === 'legacy' ? (
        <>
          <div className="bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-800 rounded-2xl p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleSelectAll}
                  className="min-h-[38px] px-3 py-1.5 text-xs font-bold rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <CheckSquare className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  <span>{allVisibleSelected ? 'Batalkan Pilihan' : `Pilih Semua (${list.length})`}</span>
                </button>
                {STAGES.map((st) => (
                  <button
                    key={st.key}
                    type="button"
                    onClick={() => {
                      setStageFilter(st.key);
                      setSelectedIds([]);
                    }}
                    className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-xl transition-colors whitespace-nowrap ${
                      stageFilter === st.key
                        ? 'bg-amber-400 text-slate-950 font-bold'
                        : 'bg-slate-50 dark:bg-slate-950/70 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:border-amber-500/50'
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                {list.length} template tampil · {selectedIds.length} dipilih
              </span>
            </div>

            <div className="flex flex-col md:flex-row md:items-center gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={tplSearch}
                  onChange={(e) => setTplSearch(e.target.value)}
                  placeholder="Cari judul tugas, peran koordinator/anggota, atau H+..."
                  className="w-full min-h-[40px] pl-10 pr-8 py-2 text-xs sm:text-sm rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-amber-500"
                />
                {tplSearch && (
                  <button
                    type="button"
                    onClick={() => setTplSearch('')}
                    aria-label="Hapus pencarian template"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <select
                aria-label="Filter peran atau divisi"
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
                className="min-h-[40px] px-3 py-2 text-xs font-semibold rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
              >
                <option value="ALL">Semua Peran &amp; Divisi</option>
                <option value="SEMUA_KOORDINATOR">Semua Koordinator (8 Peran)</option>
                <optgroup label="Peran Siswa">
                  {STUDENT_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Per Divisi Teknis">
                  {DIVISION_NAMES.map((div) => (
                    <option key={div} value={div}>
                      Divisi {div}
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>
          </div>

          {list.length === 0 ? (
            <EmptyState
              icon={Layers}
              title="Tidak Ada Template pada Filter Ini"
              description="Coba ubah tahap produksi, filter peran, atau kata kunci pencarian Anda."
              actionLabel="Reset Filter"
              onAction={() => {
                setRoleFilter('ALL');
                setTplSearch('');
              }}
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {list.map((tpl) => {
                const isSelected = selectedIds.includes(tpl.id);
                return (
                  <div
                    key={tpl.id}
                    onClick={() => handleToggleSelect(tpl.id)}
                    className={`cursor-pointer transition-colors bg-white dark:bg-slate-900 border rounded-2xl p-5 flex flex-col justify-between gap-4 ${
                      isSelected
                        ? 'border-amber-500 ring-1 ring-amber-400/40 bg-amber-500/[0.03]'
                        : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          <span
                            className={
                              tpl.isCritical
                                ? 'text-rose-600 dark:text-rose-400 font-bold'
                                : 'text-amber-600 dark:text-amber-400 font-semibold'
                            }
                          >
                            {tpl.priority}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="truncate">{formatTemplateTarget(tpl)}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono font-bold text-amber-600 dark:text-amber-400">
                            H+{tpl.daysFromNow}
                          </span>
                          {tpl.photoHint && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-emerald-600 dark:text-emerald-400 font-medium">Wajib Foto</span>
                            </>
                          )}
                        </div>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white font-display">
                          {tpl.title}
                        </h3>
                        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                          {tpl.description}
                        </p>
                      </div>
                      <div className="pt-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          aria-label={`Pilih template ${tpl.title}`}
                          checked={isSelected}
                          onChange={() => handleToggleSelect(tpl.id)}
                          className="w-4 h-4 rounded text-amber-500 focus:ring-amber-400 cursor-pointer"
                        />
                      </div>
                    </div>

                    <div
                      className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100 dark:border-slate-800/80"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          applyTemplatesToClass([tpl], classId).then((res) => {
                            showToast(
                              `Template "${tpl.title}" dikirim ke deadline (${res.count > 0 ? 'Berhasil' : 'Sudah ada'}).`,
                              'success'
                            );
                            onNavigate?.('tugas');
                          })
                        }
                        className="min-h-[38px] px-3.5 py-1.5 bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs rounded-xl whitespace-nowrap"
                      >
                        Kirim ke Deadline
                      </button>
                      <button
                        type="button"
                        onClick={() => setCloningTpl({ ...tpl })}
                        className="min-h-[38px] px-3.5 py-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-semibold text-xs rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <Copy className="w-3.5 h-3.5 shrink-0" />
                        <span>Kloning &amp; Edit</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {cloningTpl && (
            <ModalFrame
              eyebrow="Kloning Template Tugas"
              title="Kloning & Edit Template"
              subtitle="Sesuaikan judul, tahap, target peran/divisi, atau jadwal H+ sebelum dikirim ke kelas aktif."
              onClose={() => setCloningTpl(null)}
              maxWidthClass="max-w-lg"
            >
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const res = await applyTemplatesToClass([cloningTpl], classId);
                  showToast(
                    res.count > 0
                      ? `Template klona "${cloningTpl.title}" berhasil dikirim ke deadline!`
                      : `Tugas "${cloningTpl.title}" sudah ada di tahap ${cloningTpl.stage}.`,
                    res.count > 0 ? 'success' : 'info'
                  );
                  setCloningTpl(null);
                  onNavigate?.('tugas');
                }}
                className="space-y-3.5 text-xs"
              >
                <div>
                  <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Judul Tugas</label>
                  <input
                    value={cloningTpl.title}
                    onChange={(e) => setCloningTpl({ ...cloningTpl, title: e.target.value })}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
                    required
                  />
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Tahap</label>
                    <select
                      value={cloningTpl.stage}
                      onChange={(e) => setCloningTpl({ ...cloningTpl, stage: e.target.value as ProductionStage })}
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
                    >
                      {STAGES.map((st) => (
                        <option key={st.key} value={st.key}>
                          {st.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">H+ (Hari)</label>
                    <input
                      type="number"
                      value={cloningTpl.daysFromNow}
                      onChange={(e) => setCloningTpl({ ...cloningTpl, daysFromNow: Math.max(1, Number(e.target.value) || 1) })}
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white tabular-nums"
                      min={1}
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Prioritas</label>
                    <select
                      value={cloningTpl.priority}
                      onChange={(e) => {
                        const pri = e.target.value as DeadlineItem['priority'];
                        setCloningTpl({ ...cloningTpl, priority: pri, isCritical: pri === 'CRITICAL' });
                      }}
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
                    >
                      <option value="LOW">LOW</option>
                      <option value="MEDIUM">MEDIUM</option>
                      <option value="HIGH">HIGH</option>
                      <option value="CRITICAL">CRITICAL</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Target Peran / Divisi</label>
                  <select
                    value={
                      cloningTpl.targetScope === 'SEMUA'
                        ? 'SEMUA'
                        : cloningTpl.targetRoles?.length === ALL_COORDINATOR_ROLES.length
                        ? 'SEMUA_KOORDINATOR'
                        : cloningTpl.targetRole || cloningTpl.targetDivision || 'SEMUA'
                    }
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === 'SEMUA') {
                        setCloningTpl({
                          ...cloningTpl,
                          targetScope: 'SEMUA',
                          targetRole: undefined,
                          targetRoles: undefined,
                          targetDivision: undefined,
                        });
                      } else if (val === 'SEMUA_KOORDINATOR') {
                        setCloningTpl({
                          ...cloningTpl,
                          targetScope: 'PERAN',
                          targetRoles: ALL_COORDINATOR_ROLES,
                          targetRole: undefined,
                          targetDivision: undefined,
                        });
                      } else if (STUDENT_ROLES.includes(val as UserRole)) {
                        setCloningTpl({
                          ...cloningTpl,
                          targetScope: 'PERAN',
                          targetRole: val,
                          targetRoles: undefined,
                          targetDivision: undefined,
                        });
                      } else {
                        setCloningTpl({
                          ...cloningTpl,
                          targetScope: 'DIVISI',
                          targetDivision: val,
                          targetRole: undefined,
                          targetRoles: undefined,
                        });
                      }
                    }}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
                  >
                    <option value="SEMUA">Semua Siswa</option>
                    <option value="SEMUA_KOORDINATOR">Semua Koordinator (8 Peran)</option>
                    <optgroup label="Peran Spesifik">
                      {STUDENT_ROLES.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Divisi Teknis">
                      {DIVISION_NAMES.map((div) => (
                        <option key={div} value={div}>
                          Divisi {div}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Deskripsi</label>
                  <textarea
                    value={cloningTpl.description}
                    onChange={(e) => setCloningTpl({ ...cloningTpl, description: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
                    rows={3}
                  />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setCloningTpl(null)}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    className="min-h-[40px] px-5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold"
                  >
                    Simpan &amp; Terapkan Klona
                  </button>
                </div>
              </form>
            </ModalFrame>
          )}

          {isDuplicateModalOpen && (
            <ModalFrame
              eyebrow="Distribusi Lintas Kelas (Hemat Kuota)"
              title="Duplikat ke Kelas Tujuan"
              subtitle="Setiap kelas tujuan hanya dibaca maksimal 1 kali dari cache sebelum tugas duplikat ditambahkan."
              onClose={() => setIsDuplicateModalOpen(false)}
              maxWidthClass="max-w-xl"
            >
              <div className="space-y-4 text-xs">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <label className="font-semibold text-slate-700 dark:text-slate-300">
                      Pilih Kelas Tujuan ({targetClassIds.length} dipilih):
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setTargetClassIds(availableClasses.map((c) => c.id))}
                        className="font-semibold text-amber-600 dark:text-amber-400 hover:underline"
                      >
                        Pilih Semua
                      </button>
                      <span aria-hidden="true">·</span>
                      <button
                        type="button"
                        onClick={() => setTargetClassIds([classId])}
                        className="font-semibold text-slate-500 hover:underline"
                      >
                        Reset
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-52 overflow-y-auto p-2.5 border border-slate-200 dark:border-slate-700 rounded-2xl bg-slate-50 dark:bg-slate-950">
                    {availableClasses.map((cls) => {
                      const isChecked = targetClassIds.includes(cls.id);
                      return (
                        <label
                          key={cls.id}
                          className={`flex items-center gap-2 p-2 rounded-xl border cursor-pointer transition-colors ${
                            isChecked
                              ? 'bg-amber-500/10 border-amber-500/50 text-slate-900 dark:text-white'
                              : 'border-transparent hover:bg-slate-200/50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => {
                              setTargetClassIds((prev) =>
                                isChecked ? prev.filter((id) => id !== cls.id) : [...prev, cls.id]
                              );
                            }}
                            className="rounded text-amber-500 focus:ring-amber-400"
                          />
                          <span className="font-medium truncate">{cls.name}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => handleDuplicateToClasses('selected')}
                    disabled={selectedIds.length === 0 || duplicating}
                    className={`flex-1 min-h-[42px] py-2.5 px-4 rounded-xl font-bold whitespace-nowrap ${
                      selectedIds.length > 0 && !duplicating
                        ? 'bg-amber-400 hover:bg-amber-300 text-slate-950'
                        : 'bg-slate-200 dark:bg-slate-800 text-slate-400 cursor-not-allowed'
                    }`}
                  >
                    {duplicating ? 'Menduplikasi...' : `Duplikat Terpilih (${selectedIds.length})`}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDuplicateToClasses('all-stage')}
                    disabled={list.length === 0 || duplicating}
                    className="flex-1 min-h-[42px] py-2.5 px-4 rounded-xl font-bold bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white border border-slate-700 disabled:opacity-50 whitespace-nowrap"
                  >
                    {duplicating ? 'Menduplikasi...' : `Duplikat Tampilan (${list.length})`}
                  </button>
                </div>
              </div>
            </ModalFrame>
          )}
        </>
      ) : (
        <div className="space-y-4">
          <form
            onSubmit={handleSaveSubmission}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 grid grid-cols-1 sm:grid-cols-4 gap-3"
          >
            <input
              value={templateTitle}
              onChange={(e) => setTemplateTitle(e.target.value)}
              placeholder="Jenis / Judul Template"
              required
              className="min-h-[40px] px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
            />
            <input
              value={fileName}
              onChange={(e) => setFileName(e.target.value)}
              placeholder="Nama File (cth: Proposal_9A.pdf)"
              required
              className="min-h-[40px] px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
            />
            <input
              value={fileUrl}
              onChange={(e) => setFileUrl(e.target.value)}
              placeholder="Link Google Drive / PDF"
              required
              className="min-h-[40px] px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
            />
            <button
              type="submit"
              className="min-h-[40px] px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold whitespace-nowrap"
            >
              Simpan Unggahan
            </button>
          </form>

          {submissions.length === 0 ? (
            <EmptyState
              icon={FileText}
              title="Belum Ada Riwayat Unggahan Template"
              description="Tautan dokumen proposal, naskah, atau RAB hasil template yang diunggah akan tersimpan di sini."
            />
          ) : (
            <div className="space-y-2.5">
              {submissions.map((sub) => (
                <div
                  key={sub.id}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-bold text-slate-900 dark:text-white truncate">
                      {sub.fileName || sub.templateTitle}
                    </p>
                    <p className="text-slate-500 truncate tabular-nums">
                      {sub.templateTitle} · Oleh {sub.uploaderName} · {new Date(sub.createdAt).toLocaleDateString('id-ID')}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <a
                      href={sub.fileUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[36px] px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold inline-flex items-center"
                    >
                      Buka File
                    </a>
                    {(isLeaderOrTeacher(user.role) || sub.uploaderId === user.uid) && (
                      <button
                        type="button"
                        onClick={async () => {
                          await deleteClassDocument('templateSubmissions', sub.id, classId);
                          setSubmissions((prev) => prev.filter((x) => x.id !== sub.id));
                        }}
                        className="text-rose-500 p-1.5 rounded-lg hover:bg-rose-500/10"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
