import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Check,
  Clock,
  Edit3,
  ExternalLink,
  Film,
  Layers,
  MapPin,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { STAGES, containsForbiddenWords } from '../../constants';
import {
  ContentScheduleItem,
  CrossClassMessageItem,
  DirectorTimelineItem,
  DivisionScheduleItem,
  ProductionStage,
  SchoolClass,
  TimelineConfigItem,
  TimelineWeekItem,
  UserProfile,
} from '../../types';
import {
  deleteClassDocument,
  fetchClassCollection,
  fetchClassUsers,
  fetchCrossClassMessages,
  makeId,
  notifyUsers,
  recordAuditLog,
  saveClassDocument,
  saveCrossClassMessage,
} from '../../services/firestoreService';
import { subscribeDataSync } from '../../services/syncQueueService';
import { buildWhatsAppUrl } from '../../utils/exportUtils';
import { useToast } from '../Toast';
import {
  EmptyState,
  ModalFrame,
  SectionHeader,
  SegmentedTabs,
} from '../ui/WorkspacePrimitives';

interface ProductionScheduleProps {
  user: UserProfile;
  activeClass: SchoolClass;
  classUsers: UserProfile[];
  currentStage: ProductionStage;
  allClasses?: SchoolClass[];
}

const isLeaderOrTeacher = (role: string) =>
  ['Super Admin', 'Admin', 'Guru Pengampu', 'Pimpinan Produksi', 'Sekretaris', 'Sutradara'].includes(role);

const isDirectorOrTeacher = (role: string) =>
  ['Super Admin', 'Admin', 'Guru Pengampu', 'Sutradara', 'Asisten Sutradara', 'Pimpinan Produksi'].includes(role);

// ==========================================
// 1. MASTER TIMELINE PRODUKSI (MINGGUAN)
// ==========================================
export function MasterTimelineModule({ user, activeClass }: ProductionScheduleProps) {
  const { showToast } = useToast();
  const [configs, setConfigs] = useState<TimelineConfigItem[]>([]);
  const [weeks, setWeeks] = useState<TimelineWeekItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards');
  const [phaseFilter, setPhaseFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  const [showCreateConfig, setShowCreateConfig] = useState(false);
  const [cfgTitle, setCfgTitle] = useState(`Master Timeline Produksi ${activeClass.name}`);
  const [cfgDesc, setCfgDesc] = useState('Rencana kerja mingguan menuju hari pementasan.');
  const [cfgStart, setCfgStart] = useState(new Date().toISOString().slice(0, 10));
  const [cfgEnd, setCfgEnd] = useState(new Date(Date.now() + 42 * 86400000).toISOString().slice(0, 10));

  const [editingWeek, setEditingWeek] = useState<TimelineWeekItem | null>(null);

  const canManage = isLeaderOrTeacher(user.role);

  const load = async (force = false) => {
    setLoading(true);
    try {
      const [cList, wList] = await Promise.all([
        fetchClassCollection<TimelineConfigItem>('timelineConfigs', activeClass.id, { forceRefresh: force }).catch(() => [] as TimelineConfigItem[]),
        fetchClassCollection<TimelineWeekItem>('timelineWeeks', activeClass.id, {
          forceRefresh: force,
          maxDocs: 200,
        }).catch(() => [] as TimelineWeekItem[]),
      ]);
      setConfigs(cList);
      setWeeks(
        [...wList].sort((a, b) => (a.weekNumber || 0) - (b.weekNumber || 0) || (a.startDate || '').localeCompare(b.startDate || ''))
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(false);
    return subscribeDataSync(['timelineConfigs', 'timelineWeeks'], activeClass.id, () => {
      load(false);
    });
  }, [activeClass.id]);

  const activeConfig = configs[0];

  const handleGenerateTimeline = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cfgTitle.trim() || !cfgStart || !cfgEnd || cfgEnd < cfgStart) {
      showToast('Pastikan judul serta tanggal mulai & selesai valid.', 'warning');
      return;
    }
    const cfgId = activeConfig?.id || makeId('tlc');
    const now = new Date().toISOString();
    const cfgPayload: TimelineConfigItem = {
      id: cfgId,
      classId: activeClass.id,
      title: cfgTitle.trim(),
      description: cfgDesc.trim(),
      startDate: cfgStart,
      endDate: cfgEnd,
      createdBy: user.uid,
      creatorName: user.name,
      createdAt: activeConfig?.createdAt || now,
      updatedAt: now,
    };
    await saveClassDocument('timelineConfigs', cfgId, activeClass.id, cfgPayload as unknown as Record<string, unknown>);

    const startMs = new Date(cfgStart).getTime();
    const endMs = new Date(cfgEnd).getTime();
    const totalWeeks = Math.min(16, Math.max(1, Math.ceil((endMs - startMs + 86400000) / (7 * 86400000))));
    const stageList: ProductionStage[] = ['PERSIAPAN', 'PELAKSANAAN', 'PERTUNJUKAN', 'PASCA'];

    const generated: TimelineWeekItem[] = [];
    for (let i = 0; i < totalWeeks; i++) {
      const wStart = new Date(startMs + i * 7 * 86400000);
      const wEnd = new Date(Math.min(endMs, startMs + (i + 1) * 7 * 86400000 - 86400000));
      const stageIdx = Math.min(stageList.length - 1, Math.floor((i / totalWeeks) * stageList.length));
      const wId = makeId('tlw');
      const weekDoc: TimelineWeekItem = {
        id: wId,
        classId: activeClass.id,
        timelineId: cfgId,
        weekNumber: i + 1,
        startDate: wStart.toISOString().slice(0, 10),
        endDate: wEnd.toISOString().slice(0, 10),
        label: `Minggu ${i + 1}`,
        title: `Target Minggu ${i + 1} (${STAGES[stageIdx]?.label || stageList[stageIdx]})`,
        description: 'Latihan rutin, pemantauan properti, dan evaluasi progres divisi.',
        phase: stageList[stageIdx],
        status: i === 0 ? 'ONGOING' : 'PLANNED',
        createdBy: user.uid,
        creatorName: user.name,
        createdAt: now,
        updatedAt: now,
      };
      await saveClassDocument('timelineWeeks', wId, activeClass.id, weekDoc as unknown as Record<string, unknown>);
      generated.push(weekDoc);
    }

    await recordAuditLog({
      user,
      action: 'CREATE',
      targetType: 'timelineConfigs',
      targetId: cfgId,
      details: `Membuat master timeline ${totalWeeks} minggu`,
    });
    setShowCreateConfig(false);
    showToast(`Master timeline ${totalWeeks} minggu berhasil dibuat.`, 'success');
    await load(true);
  };

  const handleSaveWeek = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingWeek) return;
    const payload: TimelineWeekItem = {
      ...editingWeek,
      updatedAt: new Date().toISOString(),
    };
    await saveClassDocument('timelineWeeks', payload.id, activeClass.id, payload as unknown as Record<string, unknown>);
    setWeeks((prev) => {
      const exists = prev.some((w) => w.id === payload.id);
      const next = exists ? prev.map((w) => (w.id === payload.id ? payload : w)) : [...prev, payload];
      return next.sort((a, b) => (a.weekNumber || 0) - (b.weekNumber || 0));
    });
    setEditingWeek(null);
    showToast('Target minggu timeline diperbarui.', 'success');
  };

  const toggleWeekStatus = async (week: TimelineWeekItem, status: TimelineWeekItem['status']) => {
    const updated: TimelineWeekItem = { ...week, status, updatedAt: new Date().toISOString() };
    await saveClassDocument('timelineWeeks', week.id, activeClass.id, updated as unknown as Record<string, unknown>);
    setWeeks((prev) => prev.map((w) => (w.id === week.id ? updated : w)));
    showToast(`Status ${week.label} diubah ke ${status}.`, 'info');
  };

  const handleDeleteWeek = async (id: string) => {
    await deleteClassDocument('timelineWeeks', id, activeClass.id);
    setWeeks((prev) => prev.filter((w) => w.id !== id));
    showToast('Item minggu dihapus.', 'info');
  };

  const filteredWeeks = useMemo(
    () =>
      weeks.filter((w) => {
        if (phaseFilter !== 'ALL' && w.phase !== phaseFilter) return false;
        if (statusFilter !== 'ALL' && w.status !== statusFilter) return false;
        return true;
      }),
    [weeks, phaseFilter, statusFilter]
  );

  return (
    <div className="space-y-5">
      <SectionHeader
        eyebrow="Perencanaan Produksi"
        title="Master Timeline Produksi"
        subtitle={`Peta jalan mingguan produksi teater ${activeClass.name} dari tahap persiapan hingga pasca pementasan.`}
        actions={
          <>
            <button
              type="button"
              onClick={() => load(true)}
              className="min-h-[40px] px-3.5 py-2 text-xs font-semibold rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center gap-1.5 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Segarkan</span>
            </button>
            {canManage && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    setEditingWeek({
                      id: makeId('tlw'),
                      classId: activeClass.id,
                      timelineId: activeConfig?.id || 'manual',
                      weekNumber: weeks.length + 1,
                      startDate: new Date().toISOString().slice(0, 10),
                      endDate: new Date(Date.now() + 6 * 86400000).toISOString().slice(0, 10),
                      label: `Minggu ${weeks.length + 1}`,
                      title: '',
                      description: '',
                      phase: 'PERSIAPAN',
                      status: 'PLANNED',
                      createdBy: user.uid,
                      creatorName: user.name,
                      createdAt: new Date().toISOString(),
                    })
                  }
                  className="min-h-[40px] px-3.5 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Tambah Minggu</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowCreateConfig((v) => !v)}
                  className="min-h-[40px] px-4 py-2 text-xs font-bold rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>{showCreateConfig ? 'Tutup Generator' : 'Generate Timeline'}</span>
                </button>
              </>
            )}
          </>
        }
      />

      {activeConfig && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-bold text-slate-900 dark:text-white">{activeConfig.title}</p>
            <p className="text-xs text-slate-500 mt-0.5">{activeConfig.description}</p>
          </div>
          <div className="text-xs font-mono text-amber-500 font-semibold">
            {activeConfig.startDate} &rarr; {activeConfig.endDate} ({weeks.length} minggu)
          </div>
        </div>
      )}

      {showCreateConfig && canManage && (
        <form
          onSubmit={handleGenerateTimeline}
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3"
        >
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <input
              value={cfgTitle}
              onChange={(e) => setCfgTitle(e.target.value)}
              placeholder="Judul Master Timeline"
              required
              className="md:col-span-2 px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
            />
            <input
              type="date"
              value={cfgStart}
              onChange={(e) => setCfgStart(e.target.value)}
              required
              className="px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
            />
            <input
              type="date"
              value={cfgEnd}
              onChange={(e) => setCfgEnd(e.target.value)}
              required
              className="px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <input
              value={cfgDesc}
              onChange={(e) => setCfgDesc(e.target.value)}
              placeholder="Deskripsi target pementasan..."
              className="flex-1 min-w-[220px] px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
            />
            <button type="submit" className="px-5 py-2 rounded-xl bg-amber-400 text-slate-950 text-xs font-bold">
              Generate Minggu Otomatis
            </button>
          </div>
        </form>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          <select
            value={phaseFilter}
            onChange={(e) => setPhaseFilter(e.target.value)}
            className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs"
          >
            <option value="ALL">Semua Tahap</option>
            {STAGES.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs"
          >
            <option value="ALL">Semua Status</option>
            <option value="PLANNED">PLANNED</option>
            <option value="ONGOING">ONGOING</option>
            <option value="DONE">DONE</option>
          </select>
        </div>
        <SegmentedTabs
          value={viewMode}
          onChange={setViewMode}
          fullWidthOnMobile={false}
          items={[
            { id: 'cards', label: 'Kartu' },
            { id: 'table', label: 'Tabel' },
          ]}
        />
      </div>

      {filteredWeeks.length === 0 ? (
        <EmptyState
          icon={Layers}
          title="Belum Ada Minggu Timeline"
          description="Belum ada data minggu pada Master Timeline kelas ini atau sesuai filter saat ini."
          actionLabel={canManage && !showCreateConfig ? 'Generate Timeline' : undefined}
          onAction={canManage ? () => setShowCreateConfig(true) : undefined}
        />
      ) : viewMode === 'cards' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredWeeks.map((w) => (
            <div key={w.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 text-[11px]">
                    <span className="font-bold text-amber-500">{w.label}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold text-slate-500">{w.phase}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-slate-400">
                      {w.startDate} - {w.endDate}
                    </span>
                  </div>
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white mt-1">{w.title}</h3>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-md text-[10px] font-bold shrink-0 ${
                    w.status === 'DONE'
                      ? 'bg-emerald-500/15 text-emerald-500'
                      : w.status === 'ONGOING'
                      ? 'bg-amber-500/15 text-amber-500'
                      : 'bg-slate-500/15 text-slate-400'
                  }`}
                >
                  {w.status}
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-line">{w.description}</p>
              {canManage && (
                <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
                  <div className="flex items-center gap-1.5">
                    {(['PLANNED', 'ONGOING', 'DONE'] as const).map((st) => (
                      <button
                        key={st}
                        onClick={() => toggleWeekStatus(w, st)}
                        className={`px-2 py-1 rounded text-[10px] font-bold border ${
                          w.status === st
                            ? 'bg-amber-400 text-slate-950 border-amber-400'
                            : 'border-slate-200 dark:border-slate-700 text-slate-500'
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1">
                    <button onClick={() => setEditingWeek(w)} className="p-1.5 text-slate-400 hover:text-amber-500">
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button onClick={() => handleDeleteWeek(w.id)} className="p-1.5 text-slate-400 hover:text-rose-500">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="p-3.5">Minggu</th>
                <th className="p-3.5">Rentang Tanggal</th>
                <th className="p-3.5">Tahap</th>
                <th className="p-3.5">Target &amp; Agenda</th>
                <th className="p-3.5">Status</th>
                {canManage && <th className="p-3.5 text-right">Aksi</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredWeeks.map((w) => (
                <tr key={w.id}>
                  <td className="p-3.5 font-bold text-amber-500 whitespace-nowrap">{w.label}</td>
                  <td className="p-3.5 font-mono text-slate-500 whitespace-nowrap">
                    {w.startDate} &ndash; {w.endDate}
                  </td>
                  <td className="p-3.5 font-semibold">{w.phase}</td>
                  <td className="p-3.5">
                    <p className="font-bold text-slate-900 dark:text-white">{w.title}</p>
                    <p className="text-[11px] text-slate-500">{w.description}</p>
                  </td>
                  <td className="p-3.5 font-bold">{w.status}</td>
                  {canManage && (
                    <td className="p-3.5 text-right space-x-1 whitespace-nowrap">
                      <button onClick={() => setEditingWeek(w)} className="p-1 text-amber-500">
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button onClick={() => handleDeleteWeek(w.id)} className="p-1 text-rose-500">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editingWeek && (
        <ModalFrame
          eyebrow="Master Timeline"
          title="Edit Target Timeline"
          subtitle="Sesuaikan label minggu, tahap produksi, rentang tanggal, dan deskripsi kegiatan."
          onClose={() => setEditingWeek(null)}
          maxWidthClass="max-w-md"
        >
          <form onSubmit={handleSaveWeek} className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <input
                value={editingWeek.label}
                onChange={(e) => setEditingWeek({ ...editingWeek, label: e.target.value })}
                placeholder="Label (Minggu 1)"
                required
                className="px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
              />
              <select
                value={editingWeek.phase}
                onChange={(e) => setEditingWeek({ ...editingWeek, phase: e.target.value as ProductionStage })}
                className="px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
              >
                {STAGES.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
            <input
              value={editingWeek.title}
              onChange={(e) => setEditingWeek({ ...editingWeek, title: e.target.value })}
              placeholder="Judul target mingguan"
              required
              className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="date"
                value={editingWeek.startDate}
                onChange={(e) => setEditingWeek({ ...editingWeek, startDate: e.target.value })}
                className="px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 tabular-nums"
              />
              <input
                type="date"
                value={editingWeek.endDate}
                onChange={(e) => setEditingWeek({ ...editingWeek, endDate: e.target.value })}
                className="px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 tabular-nums"
              />
            </div>
            <textarea
              rows={3}
              value={editingWeek.description}
              onChange={(e) => setEditingWeek({ ...editingWeek, description: e.target.value })}
              placeholder="Rincian target dan kegiatan..."
              className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
            />
            <button type="submit" className="w-full min-h-[40px] py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs">
              Simpan Perubahan
            </button>
          </form>
        </ModalFrame>
      )}
    </div>
  );
}

// ==========================================
// 2. JADWAL INTERNAL DIVISI
// ==========================================
const DIVISION_OPTIONS = [
  'Pengurus Inti',
  'Keaktoran',
  'Tata Panggung',
  'Tata Busana',
  'Tata Rias',
  'Tata Musik & Suara',
  'Perlengkapan',
  'Publikasi & Dokumentasi',
];

export function DivisionScheduleModule({ user, activeClass }: ProductionScheduleProps) {
  const { showToast } = useToast();
  const [items, setItems] = useState<DivisionScheduleItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);

  const isAllAccess = isLeaderOrTeacher(user.role);
  const [activeDiv, setActiveDiv] = useState<string>(isAllAccess ? 'ALL' : user.divisionName || 'Pengurus Inti');

  const [divName, setDivName] = useState(user.divisionName || DIVISION_OPTIONS[0]);
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [time, setTime] = useState('15:00');
  const [location, setLocation] = useState('Ruang Kelas / Aula');
  const [description, setDescription] = useState('');

  const canCreate = isAllAccess || user.role.startsWith('Koordinator');

  const load = async (force = false) => {
    setLoading(true);
    try {
      const list = await fetchClassCollection<DivisionScheduleItem>('divisionSchedules', activeClass.id, {
        forceRefresh: force,
      });
      setItems([...list].sort((a, b) => (a.date || '').localeCompare(b.date || '')));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(false);
    return subscribeDataSync(['divisionSchedules'], activeClass.id, () => {
      load(false);
    });
  }, [activeClass.id]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    if (containsForbiddenWords(title) || containsForbiddenWords(description)) {
      showToast('Teks mengandung kata terlarang.', 'error');
      return;
    }
    const id = makeId('divsch');
    const item: DivisionScheduleItem = {
      id,
      classId: activeClass.id,
      divisionName: divName,
      title: title.trim(),
      description: description.trim(),
      date,
      time,
      location: location.trim(),
      createdBy: user.uid,
      creatorName: user.name,
      createdAt: new Date().toISOString(),
    };
    await saveClassDocument('divisionSchedules', id, activeClass.id, item as unknown as Record<string, unknown>);
    setItems((prev) => [...prev, item].sort((a, b) => (a.date || '').localeCompare(b.date || '')));
    setTitle('');
    setDescription('');
    setShowForm(false);
    showToast('Jadwal internal divisi disimpan.', 'success');
  };

  const visible = items.filter((i) => activeDiv === 'ALL' || i.divisionName === activeDiv);

  return (
    <div className="space-y-5">
      <SectionHeader
        eyebrow="Koordinasi Divisi"
        title="Jadwal Internal Divisi"
        subtitle={`Agenda latihan & kerja mandiri khusus tiap divisi ${activeClass.name}.`}
        actions={
          <>
            <button
              type="button"
              onClick={() => load(true)}
              className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Segarkan</span>
            </button>
            {canCreate && (
              <button
                type="button"
                onClick={() => setShowForm((v) => !v)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{showForm ? 'Tutup Form' : 'Tambah Jadwal Divisi'}</span>
              </button>
            )}
          </>
        }
      />

      <SegmentedTabs
        value={activeDiv}
        onChange={setActiveDiv}
        fullWidthOnMobile={false}
        items={['ALL', ...DIVISION_OPTIONS].map((d) => ({
          id: d,
          label: d === 'ALL' ? 'Semua Divisi' : d,
        }))}
      />

      {showForm && canCreate && (
        <form
          onSubmit={handleCreate}
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <select
              value={divName}
              onChange={(e) => setDivName(e.target.value)}
              className="px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
            >
              {DIVISION_OPTIONS.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Kegiatan divisi (cth: Fitting kostum babak 1)"
              required
              className="lg:col-span-2 px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
            />
            <div className="flex gap-2">
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
                className="flex-1 px-2.5 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
              />
              <input
                type="time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                className="px-2.5 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Lokasi"
              className="px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
            />
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Catatan perlengkapan atau persiapan anggota..."
              className="sm:col-span-2 px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
            />
          </div>
          <div className="flex justify-end">
            <button type="submit" className="px-5 py-2 rounded-xl bg-amber-400 text-slate-950 text-xs font-bold">
              Simpan Jadwal Divisi
            </button>
          </div>
        </form>
      )}

      {visible.length === 0 ? (
        <EmptyState
          icon={Calendar}
          title="Belum Ada Jadwal Internal"
          description="Jadwal latihan atau rapat kerja mandiri divisi akan muncul di sini."
          actionLabel={canCreate && !showForm ? 'Tambah Jadwal Divisi' : undefined}
          onAction={canCreate ? () => setShowForm(true) : undefined}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {visible.map((item) => (
            <div key={item.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <span className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-600 dark:text-amber-400 text-[10px] font-bold">
                  {item.divisionName}
                </span>
                {(isAllAccess || item.createdBy === user.uid) && (
                  <button
                    onClick={async () => {
                      await deleteClassDocument('divisionSchedules', item.id, activeClass.id);
                      setItems((prev) => prev.filter((x) => x.id !== item.id));
                    }}
                    className="text-slate-400 hover:text-rose-500 p-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <h3 className="font-bold text-sm text-slate-900 dark:text-white">{item.title}</h3>
              {item.description && <p className="text-xs text-slate-600 dark:text-slate-300">{item.description}</p>}
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                <span className="inline-flex items-center gap-1 font-mono">
                  <Calendar className="w-3 h-3" /> {item.date} {item.time || ''}
                </span>
                {item.location && (
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="w-3 h-3" /> {item.location}
                  </span>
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
// 3. KALENDER KONTEN PUBLIKASI & DOKUMENTASI
// ==========================================
export function ContentScheduleModule({ user, activeClass }: ProductionScheduleProps) {
  const { showToast } = useToast();
  const [items, setItems] = useState<ContentScheduleItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [showForm, setShowForm] = useState(false);

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Poster & Teaser');
  const [platform, setPlatform] = useState('Instagram');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [pic, setPic] = useState(user.name);
  const [notes, setNotes] = useState('');

  const canManage = isLeaderOrTeacher(user.role) || user.role.includes('Publikasi');

  const load = async (force = false) => {
    setLoading(true);
    try {
      const pluralEmptyKey = `spppt_empty_col_contentSchedules_${activeClass.id}`;
      const skipPlural =
        !force && typeof window !== 'undefined' && sessionStorage.getItem(pluralEmptyKey) === '1';
      const [singular, plural] = await Promise.all([
        fetchClassCollection<ContentScheduleItem>('contentSchedule', activeClass.id, { forceRefresh: force }).catch(() => [] as ContentScheduleItem[]),
        skipPlural
          ? Promise.resolve([] as ContentScheduleItem[])
          : fetchClassCollection<ContentScheduleItem>('contentSchedules', activeClass.id, { forceRefresh: force }).catch(
              () => [] as ContentScheduleItem[]
            ),
      ]);
      if (!skipPlural && typeof window !== 'undefined') {
        if (plural.length === 0) sessionStorage.setItem(pluralEmptyKey, '1');
        else sessionStorage.removeItem(pluralEmptyKey);
      }
      const map = new Map<string, ContentScheduleItem>();
      [...plural, ...singular].forEach((it) => map.set(it.id, it));
      setItems(Array.from(map.values()).sort((a, b) => (a.date || '').localeCompare(b.date || '')));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(false);
    return subscribeDataSync(['contentSchedule', 'contentSchedules'], activeClass.id, () => {
      load(false);
    });
  }, [activeClass.id]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const id = makeId('cnt');
    const item: ContentScheduleItem = {
      id,
      classId: activeClass.id,
      category,
      title: title.trim(),
      platform,
      date,
      status: 'DRAFT',
      pic: pic.trim() || user.name,
      notes: notes.trim(),
      authorName: user.name,
      authorId: user.uid,
      createdAt: new Date().toISOString(),
    };
    await saveClassDocument('contentSchedule', id, activeClass.id, item as unknown as Record<string, unknown>);
    setItems((prev) => [...prev, item].sort((a, b) => (a.date || '').localeCompare(b.date || '')));
    setTitle('');
    setNotes('');
    setShowForm(false);
    showToast('Jadwal konten publikasi ditambahkan.', 'success');
  };

  const advanceStatus = async (item: ContentScheduleItem, nextStatus: ContentScheduleItem['status']) => {
    const updated = { ...item, status: nextStatus, updatedAt: new Date().toISOString() };
    await saveClassDocument('contentSchedule', item.id, activeClass.id, updated as unknown as Record<string, unknown>);
    setItems((prev) => prev.map((x) => (x.id === item.id ? updated : x)));
    showToast(`Konten "${item.title}" -> ${nextStatus}`, 'info');
  };

  const filtered = items.filter((i) => statusFilter === 'ALL' || i.status === statusFilter);

  return (
    <div className="space-y-5">
      <SectionHeader
        eyebrow="Publikasi & Dokumentasi"
        title="Kalender Konten & Publikasi"
        subtitle={`Perencanaan konten promosi, dokumentasi latihan, dan publikasi pentas ${activeClass.name}.`}
        actions={
          <>
            <button
              type="button"
              onClick={() => load(true)}
              className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Segarkan</span>
            </button>
            {canManage && (
              <button
                type="button"
                onClick={() => setShowForm((v) => !v)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{showForm ? 'Tutup Form' : 'Tambah Konten'}</span>
              </button>
            )}
          </>
        }
      />

      <SegmentedTabs
        value={statusFilter}
        onChange={setStatusFilter}
        items={['ALL', 'DRAFT', 'APPROVED', 'POSTED'].map((st) => ({
          id: st,
          label: st === 'ALL' ? `Semua (${items.length})` : st,
        }))}
      />

      {showForm && canManage && (
        <form
          onSubmit={handleCreate}
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3"
        >
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Judul Konten (cth: Reels Behind The Scene Latihan)"
            required
            className="sm:col-span-2 px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
          />
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            required
            className="px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
          />
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
          >
            {['Poster & Teaser', 'Behind The Scene', 'Profil Pemeran', 'Countdown Pentas', 'Dokumentasi Akhir'].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          <select
            value={platform}
            onChange={(e) => setPlatform(e.target.value)}
            className="px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
          >
            {['Instagram', 'TikTok', 'YouTube', 'Mading Sekolah', 'WhatsApp'].map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
          <input
            value={pic}
            onChange={(e) => setPic(e.target.value)}
            placeholder="PIC Konten"
            className="px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
          />
          <input
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Catatan caption / link konsep..."
            className="sm:col-span-2 px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
          />
          <button type="submit" className="px-4 py-2 rounded-xl bg-amber-400 text-slate-950 text-xs font-bold">
            Simpan Konten
          </button>
        </form>
      )}

      {filtered.length === 0 ? (
        <EmptyState
          icon={Film}
          title="Belum Ada Rencana Konten"
          description="Jadwal posting poster, teaser, dokumentasi latihan, dan publikasi pentas akan tampil di sini."
          actionLabel={canManage && !showForm ? 'Tambah Konten' : undefined}
          onAction={canManage ? () => setShowForm(true) : undefined}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((item) => (
            <div key={item.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-[11px] font-bold text-amber-500">
                    {item.category} · {item.platform} · <span className="font-mono">{item.date}</span>
                  </p>
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white mt-0.5">{item.title}</h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">PIC: {item.pic || item.authorName}</p>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                    item.status === 'POSTED'
                      ? 'bg-emerald-500/15 text-emerald-500'
                      : item.status === 'APPROVED'
                      ? 'bg-blue-500/15 text-blue-500'
                      : 'bg-slate-500/15 text-slate-400'
                  }`}
                >
                  {item.status}
                </span>
              </div>
              {item.notes && <p className="text-xs text-slate-600 dark:text-slate-300">{item.notes}</p>}
              {canManage && (
                <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
                  <div className="flex gap-1.5">
                    {(['DRAFT', 'APPROVED', 'POSTED'] as const).map((st) => (
                      <button
                        key={st}
                        onClick={() => advanceStatus(item, st)}
                        className={`px-2 py-1 rounded text-[10px] font-bold border ${
                          item.status === st
                            ? 'bg-amber-400 text-slate-950 border-amber-400'
                            : 'border-slate-200 dark:border-slate-700 text-slate-500'
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                  <button
                    onClick={async () => {
                      await deleteClassDocument('contentSchedule', item.id, activeClass.id);
                      setItems((prev) => prev.filter((x) => x.id !== item.id));
                    }}
                    className="text-slate-400 hover:text-rose-500 p-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ==========================================
// 4. TIMELINE SUTRADARA & PENYUTRADARAAN
// ==========================================
export function DirectorTimelineModule({ user, activeClass }: ProductionScheduleProps) {
  const { showToast } = useToast();
  const [items, setItems] = useState<DirectorTimelineItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);

  const [title, setTitle] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [phase, setPhase] = useState('Bedah Naskah & Reading');
  const [notes, setNotes] = useState('');

  const canManage = isDirectorOrTeacher(user.role);

  const load = async (force = false) => {
    setLoading(true);
    try {
      const pluralEmptyKey = `spppt_empty_col_directorTimelines_${activeClass.id}`;
      const skipPlural =
        !force && typeof window !== 'undefined' && sessionStorage.getItem(pluralEmptyKey) === '1';
      const [singular, plural] = await Promise.all([
        fetchClassCollection<DirectorTimelineItem>('directorTimeline', activeClass.id, { forceRefresh: force }).catch(() => [] as DirectorTimelineItem[]),
        skipPlural
          ? Promise.resolve([] as DirectorTimelineItem[])
          : fetchClassCollection<DirectorTimelineItem>('directorTimelines', activeClass.id, { forceRefresh: force }).catch(
              () => [] as DirectorTimelineItem[]
            ),
      ]);
      if (!skipPlural && typeof window !== 'undefined') {
        if (plural.length === 0) sessionStorage.setItem(pluralEmptyKey, '1');
        else sessionStorage.removeItem(pluralEmptyKey);
      }
      const map = new Map<string, DirectorTimelineItem>();
      [...plural, ...singular].forEach((it) => map.set(it.id, it));
      setItems(Array.from(map.values()).sort((a, b) => (a.date || '').localeCompare(b.date || '')));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(false);
    return subscribeDataSync(['directorTimeline', 'directorTimelines'], activeClass.id, () => {
      load(false);
    });
  }, [activeClass.id]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const id = makeId('dir');
    const item: DirectorTimelineItem = {
      id,
      classId: activeClass.id,
      title: title.trim(),
      date,
      phase,
      notes: notes.trim(),
      authorName: user.name,
      authorRole: user.role,
      createdAt: new Date().toISOString(),
    };
    await saveClassDocument('directorTimeline', id, activeClass.id, item as unknown as Record<string, unknown>);
    setItems((prev) => [...prev, item].sort((a, b) => (a.date || '').localeCompare(b.date || '')));
    setTitle('');
    setNotes('');
    setShowForm(false);
    showToast('Milestone sutradara ditambahkan.', 'success');
  };

  return (
    <div className="space-y-5">
      <SectionHeader
        eyebrow="Penyutradaraan"
        title="Timeline Sutradara & Keaktoran"
        subtitle={`Tahapan artistik dari bedah naskah, reading, blocking, run-through, hingga gladi resik ${activeClass.name}.`}
        actions={
          <>
            <button
              type="button"
              onClick={() => load(true)}
              className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Segarkan</span>
            </button>
            {canManage && (
              <button
                type="button"
                onClick={() => setShowForm((v) => !v)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{showForm ? 'Tutup Form' : 'Tambah Milestone'}</span>
              </button>
            )}
          </>
        }
      />

      {showForm && canManage && (
        <form
          onSubmit={handleCreate}
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Milestone Latihan (cth: Blocking Penuh Babak 1-3)"
              required
              className="px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
            />
            <select
              value={phase}
              onChange={(e) => setPhase(e.target.value)}
              className="px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
            >
              {[
                'Bedah Naskah & Reading',
                'Pendalaman Karakter',
                'Blocking Panggung',
                'Latihan Gabungan Musik & Lampu',
                'Run-Through Tanpa Naskah',
                'Gladi Kotor & Gladi Resik',
              ].map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              required
              className="px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
            />
          </div>
          <div className="flex flex-wrap gap-3">
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Catatan penyutradaraan untuk pemeran dan kru panggung..."
              className="flex-1 min-w-[220px] px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
            />
            <button type="submit" className="px-5 py-2 rounded-xl bg-amber-400 text-slate-950 text-xs font-bold">
              Simpan Milestone
            </button>
          </div>
        </form>
      )}

      {items.length === 0 ? (
        <EmptyState
          icon={Clock}
          title="Belum Ada Milestone Penyutradaraan"
          description="Catatan target latihan artistik dari bedah naskah hingga gladi resik akan tampil di sini."
          actionLabel={canManage && !showForm ? 'Tambah Milestone' : undefined}
          onAction={canManage ? () => setShowForm(true) : undefined}
        />
      ) : (
        <div className="space-y-3">
          {items.map((item, idx) => (
            <div key={item.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="w-8 h-8 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-600 dark:text-amber-400 font-mono font-bold text-xs flex items-center justify-center shrink-0 tabular-nums">
                  {idx + 1}
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                    <span className="font-bold text-amber-500">{item.phase}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{item.date}</span>
                    <span aria-hidden="true">·</span>
                    <span>Oleh {item.authorName}</span>
                  </div>
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white mt-0.5">{item.title}</h3>
                  {item.notes && <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">{item.notes}</p>}
                </div>
              </div>
              {canManage && (
                <button
                  onClick={async () => {
                    await deleteClassDocument('directorTimeline', item.id, activeClass.id);
                    setItems((prev) => prev.filter((x) => x.id !== item.id));
                  }}
                  className="text-slate-400 hover:text-rose-500 p-1"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ==========================================
// 5. KOORDINASI LINTAS KELAS
// ==========================================
export function InterClassCoordModule({ user, activeClass, allClasses = [] }: ProductionScheduleProps) {
  const { showToast } = useToast();
  const [messages, setMessages] = useState<CrossClassMessageItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);

  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [priority, setPriority] = useState<'NORMAL' | 'PENTING' | 'URGENT'>('NORMAL');
  const [selectedClassIds, setSelectedClassIds] = useState<string[]>([]);
  const [selectedRoleTarget, setSelectedRoleTarget] = useState<string>('SEMUA_PENGURUS');

  const canSend = isLeaderOrTeacher(user.role);

  const load = async (force = false) => {
    setLoading(true);
    try {
      const [incoming, sent] = await Promise.all([
        fetchCrossClassMessages(activeClass.id, force).catch(() => [] as CrossClassMessageItem[]),
        fetchClassCollection<CrossClassMessageItem>('crossClassMessages', activeClass.id, { forceRefresh: force }).catch(
          () => [] as CrossClassMessageItem[]
        ),
      ]);
      const map = new Map<string, CrossClassMessageItem>();
      [...incoming, ...sent].forEach((m) => map.set(m.id, m));
      setMessages(Array.from(map.values()).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(false);
    return subscribeDataSync(['crossClassMessages'], activeClass.id, () => {
      load(false);
    });
  }, [activeClass.id]);

  const targetClassOptions = allClasses.filter((c) => c.id !== activeClass.id);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim()) return;
    const targets = selectedClassIds.length > 0 ? selectedClassIds : targetClassOptions.map((c) => c.id);
    if (targets.length === 0) {
      showToast('Pilih minimal 1 kelas tujuan koordinasi.', 'warning');
      return;
    }

    const id = makeId('ccm');
    const recipientIds: string[] = [];
    for (const cid of targets.slice(0, 6)) {
      try {
        const usersInTarget = await fetchClassUsers(cid);
        usersInTarget.forEach((u) => {
          const match =
            selectedRoleTarget === 'SEMUA_PENGURUS'
              ? ['Pimpinan Produksi', 'Sekretaris', 'Bendahara', 'Sutradara', 'Guru Pengampu'].includes(u.role) ||
                u.role.startsWith('Koordinator')
              : u.role === selectedRoleTarget;
          if (match) recipientIds.push(u.uid);
        });
      } catch {
        // continue
      }
    }

    const msg: CrossClassMessageItem = {
      id,
      classId: activeClass.id,
      senderId: user.uid,
      senderName: user.name,
      senderRole: user.role,
      senderClassId: activeClass.id,
      senderClassName: activeClass.name,
      title: title.trim(),
      content: content.trim(),
      priority,
      targetClassIds: Array.from(new Set([activeClass.id, ...targets])),
      targetRoles: [selectedRoleTarget],
      recipientIds: Array.from(new Set(recipientIds)),
      createdAt: new Date().toISOString(),
    };
    await saveCrossClassMessage(msg);

    for (const cid of targets.slice(0, 6)) {
      const ids = recipientIds.filter(Boolean);
      if (ids.length > 0) {
        await notifyUsers(ids, cid, {
          title: `Koordinasi Lintas Kelas (${activeClass.name}): ${msg.title}`,
          message: msg.content,
          category: priority === 'URGENT' ? 'Urgent' : 'Pengumuman',
          link: 'koordinasi-lintas',
        });
      }
    }

    setMessages((prev) => [msg, ...prev]);
    setTitle('');
    setContent('');
    setShowForm(false);
    showToast(`Pesan koordinasi dikirim ke ${targets.length} kelas.`, 'success');
  };

  return (
    <div className="space-y-5">
      <SectionHeader
        eyebrow="Komunikasi Antar Kelas"
        title="Koordinasi Lintas Kelas"
        subtitle="Sinkronisasi jadwal aula, peminjaman inventaris bersama, dan komunikasi antar pengurus kelas 7–9."
        actions={
          <>
            <button
              type="button"
              onClick={() => load(true)}
              className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Segarkan</span>
            </button>
            {canSend && (
              <button
                type="button"
                onClick={() => setShowForm((v) => !v)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{showForm ? 'Tutup Form' : 'Kirim Koordinasi'}</span>
              </button>
            )}
          </>
        }
      />

      {showForm && canSend && (
        <form
          onSubmit={handleSend}
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3"
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Subjek koordinasi (cth: Tukar Jadwal Aula Rabu Sore)"
              required
              className="md:col-span-2 px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
            />
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as any)}
              className="px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
            >
              <option value="NORMAL">Normal</option>
              <option value="PENTING">Penting</option>
              <option value="URGENT">Mendesak (Urgent)</option>
            </select>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <select
              value={selectedRoleTarget}
              onChange={(e) => setSelectedRoleTarget(e.target.value)}
              className="px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
            >
              <option value="SEMUA_PENGURUS">Semua Pengurus &amp; Koordinator</option>
              <option value="Pimpinan Produksi">Pimpinan Produksi</option>
              <option value="Sutradara">Sutradara</option>
              <option value="Sekretaris">Sekretaris</option>
              <option value="Koordinator Perlengkapan">Koordinator Perlengkapan</option>
              <option value="Guru Pengampu">Guru Pengampu</option>
            </select>
            <div className="flex flex-wrap gap-1.5 items-center text-[11px]">
              {targetClassOptions.map((c) => {
                const picked = selectedClassIds.includes(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() =>
                      setSelectedClassIds((prev) =>
                        picked ? prev.filter((x) => x !== c.id) : [...prev, c.id]
                      )
                    }
                    className={`px-2.5 py-1 rounded-lg border font-semibold ${
                      picked
                        ? 'bg-amber-400 text-slate-950 border-amber-400'
                        : 'border-slate-300 dark:border-slate-700 text-slate-500'
                    }`}
                  >
                    {c.name}
                  </button>
                );
              })}
            </div>
          </div>
          <textarea
            rows={3}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="Tuliskan pesan koordinasi antar kelas secara jelas..."
            required
            className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
          />
          <div className="flex justify-end">
            <button type="submit" className="px-5 py-2 rounded-xl bg-amber-400 text-slate-950 text-xs font-bold">
              Kirim Pesan Lintas Kelas
            </button>
          </div>
        </form>
      )}

      {messages.length === 0 ? (
        <EmptyState
          icon={MessageSquare}
          title="Belum Ada Pesan Koordinasi"
          description={`Belum ada pesan koordinasi lintas kelas untuk ${activeClass.name}.`}
          actionLabel={canSend && !showForm ? 'Kirim Koordinasi' : undefined}
          onAction={canSend ? () => setShowForm(true) : undefined}
        />
      ) : (
        <div className="space-y-3">
          {messages.map((m) => (
            <div key={m.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                  <span
                    className={`font-bold ${
                      m.priority === 'URGENT'
                        ? 'text-rose-500'
                        : m.priority === 'PENTING'
                        ? 'text-amber-500'
                        : 'text-emerald-500'
                    }`}
                  >
                    {m.priority}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold text-slate-700 dark:text-slate-300">
                    Dari {m.senderClassName} ({m.senderName} - {m.senderRole})
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{new Date(m.createdAt).toLocaleString('id-ID')}</span>
                </div>
                <a
                  href={buildWhatsAppUrl(
                    '',
                    `[Koordinasi ${m.senderClassName}] ${m.title}\n${m.content}`
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1 hover:underline"
                >
                  Bagikan WA <ExternalLink className="w-3 h-3" />
                </a>
              </div>
              <h3 className="font-bold text-sm text-slate-900 dark:text-white">{m.title}</h3>
              <p className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-line">{m.content}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
