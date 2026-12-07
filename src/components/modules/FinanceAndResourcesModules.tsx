import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  DollarSign,
  Download,
  ExternalLink,
  FileText,
  Mic,
  Music,
  Package,
  Palette,
  Play,
  Plus,
  Printer,
  RefreshCw,
  Scissors,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { DIALOG_PRACTICE_STEPS, MUSIC_CUE_TYPES } from '../../constants';
import {
  BookingItem,
  CashEntry,
  CostumeItem,
  EquipmentItem,
  FaceChartItem,
  KasPayment,
  KasPeriod,
  KasSetting,
  MusicCueItem,
  MusicReferenceItem,
  PromptBookItem,
  PropertyItem,
  RabDocumentItem,
  RabItem,
  ScriptItem,
  UserProfile,
} from '../../types';
import {
  deleteClassDocument,
  fetchAllBookingsForConflict,
  fetchBookingSettings,
  fetchClassCollection,
  fetchEquipmentCatalog,
  fetchScriptsForClass,
  makeId,
  notifyUsers,
  recordAuditLog,
  saveBookingSettings,
  saveClassDocument,
} from '../../services/firestoreService';
import { subscribeDataSync } from '../../services/syncQueueService';
import { buildWhatsAppUrl, compressImageFile, exportToExcelXML } from '../../utils/exportUtils';
import { getSessionTab, setSessionTab } from '../../utils/navPersistence';
import { useToast } from '../Toast';
import {
  EmptyState,
  FilterBar,
  MetricCard,
  SectionHeader,
  SegmentedTabs,
} from '../ui/WorkspacePrimitives';

interface FinanceResourceProps {
  user: UserProfile;
  classId: string;
  classUsers: UserProfile[];
  classNameLabel?: string;
}

const isTeacherOrAdmin = (role: string) => ['Super Admin', 'Admin', 'Guru Pengampu'].includes(role);
const isLeader = (role: string) =>
  ['Super Admin', 'Admin', 'Guru Pengampu', 'Pimpinan Produksi', 'Sekretaris', 'Bendahara'].includes(role);

// ==========================================
// 1. KAS & IURAN PRODUKSI
// ==========================================
export function KasModule({ user, classId, classUsers, classNameLabel }: FinanceResourceProps) {
  const { showToast } = useToast();
  const [tab, setTabState] = useState<'iuran' | 'buku-kas'>(() =>
    getSessionTab<'iuran' | 'buku-kas'>('kas_tab', ['iuran', 'buku-kas'], 'iuran')
  );
  const setTab = (next: 'iuran' | 'buku-kas') => {
    setTabState(next);
    setSessionTab('kas_tab', next);
  };
  const [settings, setSettings] = useState<KasSetting[]>([]);
  const [periods, setPeriods] = useState<KasPeriod[]>([]);
  const [payments, setPayments] = useState<KasPayment[]>([]);
  const [cashEntries, setCashEntries] = useState<CashEntry[]>([]);
  const [selectedKasId, setSelectedKasId] = useState<string>('');
  const [selectedPeriodId, setSelectedPeriodId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState(10000);
  const [period, setPeriod] = useState('Maret 2026');
  const [deadline, setDeadline] = useState('');
  const [search, setSearch] = useState('');

  // Buku Kas form state
  const [entryType, setEntryType] = useState<'INCOME' | 'EXPENSE'>('EXPENSE');
  const [entryCat, setEntryCat] = useState('DIVISI');
  const [entryTarget, setEntryTarget] = useState('Perlengkapan');
  const [entryItem, setEntryItem] = useState('');
  const [entryQty, setEntryQty] = useState(1);
  const [entryAmount, setEntryAmount] = useState(0);
  const [entryDate, setEntryDate] = useState(new Date().toISOString().slice(0, 10));

  const canManage = ['Super Admin', 'Admin', 'Guru Pengampu', 'Bendahara', 'Pimpinan Produksi'].includes(user.role);
  const students = useMemo(
    () => classUsers.filter((u) => !['Super Admin', 'Admin', 'Guru Pengampu'].includes(u.role)),
    [classUsers]
  );

  const load = async (force = false) => {
    setLoading(true);
    try {
      const [sList, perList, pList, cList] = await Promise.all([
        fetchClassCollection<KasSetting>('kasSettings', classId, { forceRefresh: force }).catch(() => [] as KasSetting[]),
        fetchClassCollection<KasPeriod>('kasPeriods', classId, { forceRefresh: force }).catch(() => [] as KasPeriod[]),
        fetchClassCollection<KasPayment>('kasPayments', classId, { forceRefresh: force, maxDocs: 400 }).catch(() => [] as KasPayment[]),
        fetchClassCollection<CashEntry>('cashEntries', classId, { forceRefresh: force, maxDocs: 300 }).catch(
          () => [] as CashEntry[]
        ),
      ]);
      setSettings(sList);
      setPeriods([...perList].sort((a, b) => (a.periodNumber || 0) - (b.periodNumber || 0)));
      setPayments(pList);
      setCashEntries(cList);
      if (sList.length > 0 && (!selectedKasId || !sList.some((x) => x.id === selectedKasId))) {
        setSelectedKasId(sList[0].id);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(false);
    return subscribeDataSync(['kasSettings', 'kasPeriods', 'kasPayments', 'cashEntries'], classId, () => {
      load(false);
    });
  }, [classId]);

  const activeKas = settings.find((k) => k.id === selectedKasId) || settings[0];
  const kasSpecificPeriods = useMemo(
    () => periods.filter((p) => !activeKas || p.kasId === activeKas.id),
    [periods, activeKas]
  );

  useEffect(() => {
    if (kasSpecificPeriods.length > 0) {
      if (!selectedPeriodId || !kasSpecificPeriods.some((p) => p.id === selectedPeriodId)) {
        setSelectedPeriodId(kasSpecificPeriods[0].id);
      }
    } else if (selectedPeriodId) {
      setSelectedPeriodId('');
    }
  }, [kasSpecificPeriods, selectedKasId]);

  const matchPayment = (p: KasPayment, studentId: string) => {
    if (!activeKas) return false;
    if (p.studentId !== studentId) return false;
    if (p.kasId !== activeKas.id && (!selectedPeriodId || p.periodId !== selectedPeriodId)) return false;
    if (selectedPeriodId && p.periodId && p.periodId !== selectedPeriodId) return false;
    return true;
  };

  const handleCreateKas = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || amount <= 0) return;
    const id = makeId('kas');
    const now = new Date().toISOString();
    const item: KasSetting = {
      id,
      classId,
      title: title.trim(),
      amount: Number(amount),
      period: period.trim(),
      active: true,
      deadline,
      createdBy: user.uid,
      creatorName: user.name,
      createdAt: now,
    };
    await saveClassDocument('kasSettings', id, classId, item as unknown as Record<string, unknown>);
    const periodId = makeId('kper');
    const firstPeriod: KasPeriod = {
      id: periodId,
      kasId: id,
      classId,
      periodNumber: 1,
      label: period.trim() || 'Periode 1',
      startDate: now.slice(0, 10),
      endDate: deadline || now.slice(0, 10),
      deadline: deadline || now.slice(0, 10),
      createdAt: now,
    };
    await saveClassDocument('kasPeriods', periodId, classId, firstPeriod as unknown as Record<string, unknown>);
    await notifyUsers(
      students.map((s) => s.uid),
      classId,
      {
        title: `Tagihan Kas Baru: ${item.title}`,
        message: `Iuran sebesar Rp${item.amount.toLocaleString('id-ID')} (${item.period}) jatuh tempo ${item.deadline || 'segera'}.`,
        category: 'Keuangan',
        link: 'kas',
      }
    );
    await recordAuditLog({ user, action: 'CREATE', targetType: 'kasSettings', targetId: id, details: item.title });
    showToast('Periode kas berhasil dibuat & notifikasi dikirim.', 'success');
    setTitle('');
    setShowForm(false);
    await load(true);
    setSelectedKasId(id);
  };

  const handleAddPeriod = async () => {
    if (!activeKas) return;
    const num = kasSpecificPeriods.length + 1;
    const id = makeId('kper');
    const now = new Date().toISOString().slice(0, 10);
    const nextPeriod: KasPeriod = {
      id,
      kasId: activeKas.id,
      classId,
      periodNumber: num,
      label: `Periode ${num}`,
      startDate: now,
      endDate: activeKas.deadline || now,
      deadline: activeKas.deadline || now,
      createdAt: new Date().toISOString(),
    };
    await saveClassDocument('kasPeriods', id, classId, nextPeriod as unknown as Record<string, unknown>);
    setPeriods((prev) => [...prev, nextPeriod]);
    setSelectedPeriodId(id);
    showToast(`${nextPeriod.label} ditambahkan.`, 'success');
  };

  const togglePayment = async (student: UserProfile) => {
    if (!canManage || !activeKas) return;
    const existing = payments.find((p) => matchPayment(p, student.uid));
    const id = existing?.id || `${activeKas.id}_${selectedPeriodId ? `${selectedPeriodId}_` : ''}${student.uid}`;
    const nextPaid = !(existing?.paid ?? false);
    const payload: KasPayment = {
      id,
      kasId: activeKas.id,
      ...(selectedPeriodId ? { periodId: selectedPeriodId } : {}),
      studentId: student.uid,
      studentName: student.name,
      classId,
      paid: nextPaid,
      paidAt: nextPaid ? new Date().toISOString() : '',
      amount: Number(activeKas.amount ?? 0),
      recordedBy: user.name,
      verifiedBy: user.uid,
      createdAt: existing?.createdAt || new Date().toISOString(),
    };
    await saveClassDocument('kasPayments', id, classId, payload as unknown as Record<string, unknown>);
    setPayments((prev) => {
      const idx = prev.findIndex((p) => p.id === id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = payload;
        return copy;
      }
      return [...prev, payload];
    });
    showToast(`${student.name}: ${nextPaid ? 'Lunas' : 'Belum Bayar'}`, 'info');
  };

  const handleAddCashEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!entryItem.trim() || entryAmount <= 0) return;
    const id = makeId('cash');
    const item: CashEntry = {
      id,
      classId,
      type: entryType,
      category: entryCat,
      targetName: entryTarget,
      itemName: entryItem.trim(),
      qty: Number(entryQty || 1),
      unit: 'unit',
      amount: Number(entryAmount),
      date: entryDate,
      createdBy: user.uid,
      creatorName: user.name,
      createdAt: new Date().toISOString(),
    };
    await saveClassDocument('cashEntries', id, classId, item as unknown as Record<string, unknown>);
    setCashEntries((prev) => [item, ...prev]);
    setEntryItem('');
    setEntryAmount(0);
    showToast('Transaksi buku kas dicatat.', 'success');
  };

  const sendUnpaidInAppReminder = async () => {
    if (!activeKas) return;
    const paidIds = new Set(
      students.filter((s) => payments.some((p) => matchPayment(p, s.uid) && p.paid)).map((s) => s.uid)
    );
    const unpaid = students.filter((s) => !paidIds.has(s.uid));
    if (unpaid.length === 0) {
      showToast('Seluruh siswa sudah melunasi kas ini!', 'success');
      return;
    }
    await notifyUsers(
      unpaid.map((u) => u.uid),
      classId,
      {
        title: `Pengingat Kas: ${activeKas.title}`,
        message: `Mohon segera menyelesaikan iuran kas ${activeKas.title} (Rp${Number(activeKas.amount ?? 0).toLocaleString('id-ID')}) kepada Bendahara.`,
        category: 'Keuangan',
        link: 'kas',
      }
    );
    showToast(`Pengingat dikirim ke ${unpaid.length} siswa yang belum lunas.`, 'success');
  };

  const exportKasXlsx = () => {
    if (!activeKas) return;
    const rows = students.map((s, idx) => {
      const p = payments.find((x) => matchPayment(x, s.uid));
      return [
        idx + 1,
        s.name,
        s.role,
        p?.paid ? 'LUNAS' : 'BELUM BAYAR',
        p?.paid ? Number(activeKas.amount ?? 0) : 0,
        p?.paidAt ? p.paidAt.slice(0, 10) : '-',
      ];
    });
    exportToExcelXML(`Rekap_Kas_${activeKas.title.replace(/\s+/g, '_')}`, [
      {
        name: 'Rekap Kas',
        headers: ['No', 'Nama Siswa', 'Peran', 'Status', 'Nominal (Rp)', 'Tanggal Bayar'],
        rows,
      },
    ]);
    showToast('Rekap Kas XLSX berhasil diunduh.', 'success');
  };

  const summary = useMemo(() => {
    if (!activeKas) return { paidCount: 0, totalCollected: 0, targetTotal: 0 };
    const amt = Number(activeKas.amount ?? 0);
    const paidCount = students.filter((s) =>
      payments.some((p) => matchPayment(p, s.uid) && p.paid)
    ).length;
    return {
      paidCount,
      totalCollected: paidCount * amt,
      targetTotal: students.length * amt,
    };
  }, [activeKas, students, payments, selectedPeriodId]);

  const cashSummary = useMemo(() => {
    const income = cashEntries.filter((c) => c.type === 'INCOME').reduce((a, b) => a + Number(b.amount ?? 0), 0);
    const expense = cashEntries.filter((c) => c.type === 'EXPENSE').reduce((a, b) => a + Number(b.amount ?? 0), 0);
    return { income, expense, balance: income - expense };
  }, [cashEntries]);

  const filteredStudents = students.filter((s) =>
    `${s.name} ${s.role} ${s.divisionName}`.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-5">
      <SectionHeader
        eyebrow="Keuangan Kelas"
        title="Kas & Iuran Produksi"
        subtitle={`Transparansi pembayaran iuran siswa & buku kas · ${classNameLabel || classId}`}
        actions={
          <>
            <button
              type="button"
              onClick={() => load(true)}
              className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-semibold flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Muat Ulang</span>
            </button>
            {tab === 'iuran' && activeKas && (
              <button
                type="button"
                onClick={exportKasXlsx}
                className="min-h-[40px] px-3.5 py-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Ekspor XLSX</span>
              </button>
            )}
            {tab === 'iuran' && canManage && (
              <button
                type="button"
                onClick={() => setShowForm((v) => !v)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>{showForm ? 'Tutup Form' : 'Buat Tagihan Kas'}</span>
              </button>
            )}
          </>
        }
      />

      <SegmentedTabs
        value={tab}
        onChange={setTab}
        items={[
          { id: 'iuran', label: 'Iuran Siswa' },
          { id: 'buku-kas', label: `Buku Kas (${cashEntries.length})` },
        ]}
      />

      {tab === 'buku-kas' ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <MetricCard
              label="Total Pemasukan Kas"
              value={`Rp${cashSummary.income.toLocaleString('id-ID')}`}
              tone="positive"
              icon={DollarSign}
            />
            <MetricCard
              label="Total Pengeluaran"
              value={`Rp${cashSummary.expense.toLocaleString('id-ID')}`}
              tone="danger"
              icon={DollarSign}
            />
            <MetricCard
              label="Saldo Buku Kas"
              value={`Rp${cashSummary.balance.toLocaleString('id-ID')}`}
              tone={cashSummary.balance >= 0 ? 'default' : 'danger'}
              icon={DollarSign}
            />
          </div>

          {canManage && (
            <form onSubmit={handleAddCashEntry} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
              <select value={entryType} onChange={(e) => setEntryType(e.target.value as any)} className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs">
                <option value="INCOME">Pemasukan</option>
                <option value="EXPENSE">Pengeluaran</option>
              </select>
              <select value={entryCat} onChange={(e) => setEntryCat(e.target.value)} className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs">
                <option value="DIVISI">DIVISI</option>
                <option value="PERAN">PERAN</option>
                <option value="UMUM">UMUM</option>
              </select>
              <input value={entryTarget} onChange={(e) => setEntryTarget(e.target.value)} placeholder="Divisi / Target" className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs" />
              <input value={entryItem} onChange={(e) => setEntryItem(e.target.value)} placeholder="Uraian Transaksi" required className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs" />
              <input type="number" min={500} value={entryAmount || ''} onChange={(e) => setEntryAmount(Number(e.target.value))} placeholder="Nominal (Rp)" required className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs tabular-nums" />
              <div className="flex gap-2">
                <input type="date" value={entryDate} onChange={(e) => setEntryDate(e.target.value)} className="flex-1 px-2 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs" />
                <button type="submit" className="px-3 py-2 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold">Catat</button>
              </div>
            </form>
          )}

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 uppercase text-[11px]">
                <tr>
                  <th className="text-left px-4 py-3">Tanggal</th>
                  <th className="text-left px-4 py-3">Uraian &amp; Kategori</th>
                  <th className="text-left px-4 py-3">Jenis</th>
                  <th className="text-right px-4 py-3">Nominal</th>
                  {canManage && <th className="text-right px-4 py-3">Hapus</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {cashEntries.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-400">Belum ada transaksi buku kas tercatat.</td>
                  </tr>
                ) : (
                  cashEntries.map((c) => (
                    <tr key={c.id}>
                      <td className="px-4 py-2.5 font-mono text-slate-500">{c.date || (c.createdAt || '').slice(0, 10)}</td>
                      <td className="px-4 py-2.5">
                        <p className="font-semibold text-slate-900 dark:text-white">{c.itemName}</p>
                        <p className="text-[11px] text-slate-500">{c.category} · {c.targetName}</p>
                      </td>
                      <td className="px-4 py-2.5">
                        <span className={`font-bold ${c.type === 'INCOME' ? 'text-emerald-500' : 'text-rose-500'}`}>
                          {c.type === 'INCOME' ? 'MASUK' : 'KELUAR'}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-bold tabular-nums">
                        Rp{Number(c.amount ?? 0).toLocaleString('id-ID')}
                      </td>
                      {canManage && (
                        <td className="px-4 py-2.5 text-right">
                          <button
                            onClick={async () => {
                              await deleteClassDocument('cashEntries', c.id, classId);
                              setCashEntries((prev) => prev.filter((x) => x.id !== c.id));
                            }}
                            className="text-rose-500 p-1"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <>
          {showForm && canManage && (
            <form
              onSubmit={handleCreateKas}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
            >
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Judul tagihan (cth: Kas Tahap Pelaksanaan)"
                required
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              />
              <input
                type="number"
                value={amount}
                onChange={(e) => setAmount(Number(e.target.value))}
                min={500}
                step={500}
                required
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs tabular-nums"
              />
              <input
                value={period}
                onChange={(e) => setPeriod(e.target.value)}
                placeholder="Periode (cth: Maret 2026)"
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              />
              <div className="flex gap-2">
                <input
                  type="date"
                  value={deadline}
                  onChange={(e) => setDeadline(e.target.value)}
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
                <button type="submit" className="px-4 py-2 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold">
                  Simpan
                </button>
              </div>
            </form>
          )}

          {settings.length === 0 ? (
            <EmptyState
              icon={DollarSign}
              title="Belum Ada Tagihan Kas"
              description="Tagihan kas produksi yang dibuat oleh Bendahara atau Guru Pengampu akan tampil di sini."
              actionLabel={canManage && !showForm ? 'Buat Tagihan Kas' : undefined}
              onAction={canManage ? () => setShowForm(true) : undefined}
            />
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4">
                <div className="flex flex-wrap items-center gap-3">
                  <select
                    value={activeKas?.id || ''}
                    onChange={(e) => setSelectedKasId(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-semibold"
                  >
                    {settings.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.title} · Rp{Number(s.amount ?? 0).toLocaleString('id-ID')} ({s.period || 'Periode'})
                      </option>
                    ))}
                  </select>
                  {kasSpecificPeriods.length > 0 && (
                    <select
                      value={selectedPeriodId}
                      onChange={(e) => setSelectedPeriodId(e.target.value)}
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-semibold"
                    >
                      {kasSpecificPeriods.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  )}
                  {canManage && activeKas && (
                    <button
                      onClick={handleAddPeriod}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-semibold"
                    >
                      + Periode
                    </button>
                  )}
                  {activeKas?.deadline && (
                    <span className="text-xs text-slate-500">Jatuh tempo: {activeKas.deadline}</span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-4 text-xs">
                  <div>
                    <span className="text-slate-500">Terkumpul: </span>
                    <span className="font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                      Rp{summary.totalCollected.toLocaleString('id-ID')}
                    </span>
                    <span className="text-slate-400"> / Rp{summary.targetTotal.toLocaleString('id-ID')}</span>
                  </div>
                  <div className="font-semibold tabular-nums">
                    {summary.paidCount}/{students.length} Lunas
                  </div>
                  {canManage && (
                    <button
                      onClick={sendUnpaidInAppReminder}
                      className="px-3 py-1.5 rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-300 border border-amber-500/30 font-semibold"
                    >
                      Ingatkan Belum Lunas
                    </button>
                  )}
                </div>
              </div>

              <FilterBar
                search={search}
                onSearchChange={setSearch}
                searchPlaceholder="Cari nama atau peran siswa..."
              >
                <span className="text-[11px] text-slate-500 dark:text-slate-400 px-1">
                  Klik status untuk mengubah (Bendahara/Guru)
                </span>
              </FilterBar>

              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 uppercase text-[11px]">
                      <tr>
                        <th className="text-left px-4 py-3">Siswa</th>
                        <th className="text-left px-4 py-3">Peran · Divisi</th>
                        <th className="text-left px-4 py-3">Status</th>
                        <th className="text-right px-4 py-3">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {filteredStudents.map((s) => {
                        const p = payments.find((x) => matchPayment(x, s.uid));
                        const paid = Boolean(p?.paid);
                        const waHref = buildWhatsAppUrl(
                          s.phone,
                          `Halo ${s.name}, pengingat iuran kas "${activeKas?.title}" sebesar Rp${Number(activeKas?.amount ?? 0).toLocaleString('id-ID')}. Terima kasih.`
                        );
                        return (
                          <tr key={s.uid} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                            <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">{s.name}</td>
                            <td className="px-4 py-2.5 text-slate-500">
                              {s.role} · {s.divisionName}
                            </td>
                            <td className="px-4 py-2.5">
                              <button
                                disabled={!canManage}
                                onClick={() => togglePayment(s)}
                                className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition ${
                                  paid
                                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                                    : 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30'
                                } ${canManage ? 'cursor-pointer hover:opacity-80' : 'cursor-default'}`}
                              >
                                {paid ? 'LUNAS' : 'BELUM BAYAR'}
                              </button>
                            </td>
                            <td className="px-4 py-2.5 text-right">
                              {!paid && (
                                <a
                                  href={waHref}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 hover:underline"
                                >
                                  Tagih WA <ExternalLink className="w-3 h-3" />
                                </a>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

// ==========================================
// 2. RENCANA ANGGARAN BIAYA (RAB)
// ==========================================
function normalizeRabItem(raw: Partial<RabItem>): RabItem {
  const quantity = Number(raw.quantity ?? raw.qty ?? 1);
  const unitPrice = Number(raw.unitPrice ?? 0);
  const totalPrice = Number(raw.totalPrice ?? quantity * unitPrice);
  return {
    id: String(raw.id || ''),
    classId: String(raw.classId || ''),
    division: String(raw.division || raw.targetName || raw.category || 'Umum'),
    targetName: raw.targetName,
    category: String(raw.category || 'DIVISI'),
    itemName: String(raw.itemName || 'Item Anggaran'),
    quantity,
    qty: quantity,
    unit: raw.unit || 'pcs',
    unitPrice,
    totalPrice,
    status: (raw.status as RabItem['status']) || 'ESTIMASI',
    notes: raw.notes || '',
    createdAt: raw.createdAt || new Date().toISOString(),
    updatedAt: raw.updatedAt,
    createdBy: raw.createdBy,
    creatorName: raw.creatorName,
  };
}

export function RABModule({ user, classId, classNameLabel }: FinanceResourceProps) {
  const { showToast } = useToast();
  const [tab, setTabState] = useState<'items' | 'dokumen'>(() =>
    getSessionTab<'items' | 'dokumen'>('rab_tab', ['items', 'dokumen'], 'items')
  );
  const setTab = (next: 'items' | 'dokumen') => {
    setTabState(next);
    setSessionTab('rab_tab', next);
  };
  const [items, setItems] = useState<RabItem[]>([]);
  const [rabDocs, setRabDocs] = useState<RabDocumentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [division, setDivision] = useState('Perlengkapan');
  const [category, setCategory] = useState('Properti Panggung');
  const [itemName, setItemName] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [unitPrice, setUnitPrice] = useState(25000);
  const [notes, setNotes] = useState('');

  // Dokumen RAB state
  const [docTitle, setDocTitle] = useState('');
  const [docUrl, setDocUrl] = useState('');

  const canManage = ['Super Admin', 'Admin', 'Guru Pengampu', 'Bendahara', 'Pimpinan Produksi'].includes(user.role);
  const canCreate = canManage || user.role.startsWith('Koordinator');

  const load = async (force = false) => {
    setLoading(true);
    try {
      const [rawItems, docsList] = await Promise.all([
        fetchClassCollection<RabItem>('rabItems', classId, { forceRefresh: force }).catch(() => [] as RabItem[]),
        fetchClassCollection<RabDocumentItem>('rabDocuments', classId, { forceRefresh: force }).catch(
          () => [] as RabDocumentItem[]
        ),
      ]);
      setItems(rawItems.map(normalizeRabItem));
      setRabDocs(docsList);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(false);
    return subscribeDataSync(['rabItems', 'rabDocuments'], classId, () => {
      load(false);
    });
  }, [classId]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!itemName.trim()) return;
    const id = makeId('rab');
    const qty = Number(quantity || 1);
    const price = Number(unitPrice || 0);
    const payload: RabItem = {
      id,
      classId,
      division,
      targetName: division,
      category,
      itemName: itemName.trim(),
      quantity: qty,
      qty,
      unit: 'pcs',
      unitPrice: price,
      totalPrice: qty * price,
      status: 'ESTIMASI',
      notes: notes.trim(),
      createdBy: user.uid,
      creatorName: user.name,
      createdAt: new Date().toISOString(),
    };
    await saveClassDocument('rabItems', id, classId, payload as unknown as Record<string, unknown>);
    await recordAuditLog({ user, action: 'CREATE', targetType: 'rabItems', targetId: id, details: itemName });
    showToast('Item RAB ditambahkan.', 'success');
    setItemName('');
    setNotes('');
    setShowForm(false);
    load(true);
  };

  const handleAddRabDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!docTitle.trim() || !docUrl.trim()) return;
    const id = makeId('rabdoc');
    const now = new Date().toISOString();
    const docItem: RabDocumentItem = {
      id,
      classId,
      title: docTitle.trim(),
      fileUrl: docUrl.trim(),
      fileName: docTitle.trim(),
      version: rabDocs.length + 1,
      uploadedAt: now,
      createdAt: now,
      uploadedBy: user.uid,
      uploaderName: user.name,
    };
    await saveClassDocument('rabDocuments', id, classId, docItem as unknown as Record<string, unknown>);
    setRabDocs((prev) => [docItem, ...prev]);
    setDocTitle('');
    setDocUrl('');
    showToast('Dokumen RAB disimpan.', 'success');
  };

  const handleSignRabDoc = async (docItem: RabDocumentItem, roleType: 'PIMPRO' | 'BENDAHARA') => {
    const now = new Date().toISOString();
    const patch: Partial<RabDocumentItem> =
      roleType === 'PIMPRO'
        ? { signedByPimpro: true, pimproSignature: user.name, signedAtPimpro: now }
        : { signedByBendahara: true, bendaharaSignature: user.name, signedAtBendahara: now };
    const updated = { ...docItem, ...patch };
    await saveClassDocument('rabDocuments', docItem.id, classId, updated as unknown as Record<string, unknown>);
    setRabDocs((prev) => prev.map((x) => (x.id === docItem.id ? updated : x)));
    showToast(`TTD ${roleType} pada dokumen RAB tercatat.`, 'success');
  };

  const updateStatus = async (item: RabItem, status: RabItem['status']) => {
    await saveClassDocument('rabItems', item.id, classId, { ...item, status, updatedAt: new Date().toISOString() });
    setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, status } : x)));
    showToast(`Status RAB diperbarui menjadi ${status}.`, 'info');
  };

  const removeItem = async (item: RabItem) => {
    await deleteClassDocument('rabItems', item.id, classId);
    setItems((prev) => prev.filter((x) => x.id !== item.id));
    showToast('Item RAB dihapus.', 'info');
  };

  const totals = useMemo(() => {
    return {
      estimasi: items.reduce((a, b) => a + Number(b.totalPrice ?? 0), 0),
      disetujui: items
        .filter((i) => ['DISETUJUI', 'DIBAYAR', 'REALISASI'].includes(i.status))
        .reduce((a, b) => a + Number(b.totalPrice ?? 0), 0),
      realisasi: items
        .filter((i) => i.status === 'REALISASI' || i.status === 'DIBAYAR')
        .reduce((a, b) => a + Number(b.totalPrice ?? 0), 0),
    };
  }, [items]);

  const exportRabXlsx = () => {
    exportToExcelXML(`RAB_${(classNameLabel || classId).replace(/\s+/g, '_')}`, [
      {
        name: 'RAB Produksi',
        headers: ['Divisi', 'Kategori', 'Nama Item', 'Qty', 'Harga Satuan', 'Total', 'Status', 'Catatan'],
        rows: items.map((i) => [
          i.division,
          i.category,
          i.itemName,
          i.quantity,
          i.unitPrice,
          i.totalPrice,
          i.status,
          i.notes || '',
        ]),
      },
    ]);
    showToast('RAB berhasil diekspor ke XLSX.', 'success');
  };

  return (
    <div className="space-y-5">
      <SectionHeader
        eyebrow="Anggaran Produksi"
        title="Rencana Anggaran Biaya (RAB)"
        subtitle="Pengajuan kebutuhan biaya per divisi, realisasi keuangan, dan pengesahan dokumen RAB."
        actions={
          <>
            <button
              type="button"
              onClick={() => window.print()}
              className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Cetak</span>
            </button>
            <button
              type="button"
              onClick={exportRabXlsx}
              className="min-h-[40px] px-3.5 py-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>XLSX</span>
            </button>
            {tab === 'items' && canCreate && (
              <button
                type="button"
                onClick={() => setShowForm((v) => !v)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>{showForm ? 'Tutup Form' : 'Ajukan Item RAB'}</span>
              </button>
            )}
          </>
        }
      />

      <SegmentedTabs
        value={tab}
        onChange={setTab}
        items={[
          { id: 'items', label: `Rincian Item (${items.length})` },
          { id: 'dokumen', label: `Dokumen & TTD (${rabDocs.length})` },
        ]}
      />

      {tab === 'dokumen' ? (
        <div className="space-y-4">
          {canCreate && (
            <form onSubmit={handleAddRabDoc} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                value={docTitle}
                onChange={(e) => setDocTitle(e.target.value)}
                placeholder="Judul Dokumen RAB (cth: RAB Final Revisi 1)"
                required
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              />
              <input
                value={docUrl}
                onChange={(e) => setDocUrl(e.target.value)}
                placeholder="Link Google Drive / PDF Dokumen RAB"
                required
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              />
              <button type="submit" className="px-4 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold">
                Unggah Link Dokumen RAB
              </button>
            </form>
          )}
          {rabDocs.length === 0 ? (
            <EmptyState
              icon={FileText}
              title="Belum Ada Dokumen RAB"
              description="Tautan dokumen pengesahan RAB yang diunggah Pimpinan Produksi atau Bendahara akan tampil di sini."
            />
          ) : (
            <div className="space-y-3">
              {rabDocs.map((d) => (
                <div key={d.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div>
                    <h4 className="font-bold text-sm text-slate-900 dark:text-white">
                      {d.title || d.fileName} (v{d.version || 1})
                    </h4>
                    <p className="text-slate-500 mt-0.5">Diunggah oleh {d.uploaderName}</p>
                    <div className="flex flex-wrap gap-3 mt-1.5 text-[11px]">
                      <span className={d.signedByPimpro ? 'text-emerald-500 font-semibold' : 'text-slate-400'}>
                        TTD Pimpro: {d.signedByPimpro ? d.pimproSignature || 'Sah' : 'Belum'}
                      </span>
                      <span className={d.signedByBendahara ? 'text-emerald-500 font-semibold' : 'text-slate-400'}>
                        TTD Bendahara: {d.signedByBendahara ? d.bendaharaSignature || 'Sah' : 'Belum'}
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <a href={d.fileUrl} target="_blank" rel="noopener noreferrer" className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold inline-flex items-center gap-1">
                      Buka <ExternalLink className="w-3 h-3" />
                    </a>
                    {(user.role === 'Pimpinan Produksi' || isTeacherOrAdmin(user.role)) && !d.signedByPimpro && (
                      <button onClick={() => handleSignRabDoc(d, 'PIMPRO')} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold">
                        Tanda Tangan Pimpro
                      </button>
                    )}
                    {(user.role === 'Bendahara' || isTeacherOrAdmin(user.role)) && !d.signedByBendahara && (
                      <button onClick={() => handleSignRabDoc(d, 'BENDAHARA')} className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-semibold">
                        Tanda Tangan Bendahara
                      </button>
                    )}
                    {canManage && (
                      <button
                        onClick={async () => {
                          await deleteClassDocument('rabDocuments', d.id, classId);
                          setRabDocs((prev) => prev.filter((x) => x.id !== d.id));
                        }}
                        className="text-rose-500 p-1"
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
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <MetricCard
              label="Total Pengajuan (Estimasi)"
              value={`Rp${totals.estimasi.toLocaleString('id-ID')}`}
              icon={FileText}
            />
            <MetricCard
              label="Anggaran Disetujui"
              value={`Rp${totals.disetujui.toLocaleString('id-ID')}`}
              tone="accent"
              icon={CheckCircle2}
            />
            <MetricCard
              label="Sudah Dibayar / Realisasi"
              value={`Rp${totals.realisasi.toLocaleString('id-ID')}`}
              tone="positive"
              icon={DollarSign}
            />
          </div>

          {showForm && (
            <form
              onSubmit={handleCreate}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3"
            >
              <select
                value={division}
                onChange={(e) => setDivision(e.target.value)}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              >
                {['Pengurus Inti', 'Perlengkapan', 'Publikasi & Dokumentasi', 'Tata Panggung', 'Tata Rias', 'Tata Busana', 'Tata Musik & Suara'].map((d) => (
                  <option key={d}>{d}</option>
                ))}
              </select>
              <input
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="Kategori"
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              />
              <input
                value={itemName}
                onChange={(e) => setItemName(e.target.value)}
                placeholder="Nama barang/jasa"
                required
                className="lg:col-span-2 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              />
              <input
                type="number"
                min={1}
                value={quantity}
                onChange={(e) => setQuantity(Number(e.target.value))}
                placeholder="Qty"
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs tabular-nums"
              />
              <div className="flex gap-2">
                <input
                  type="number"
                  min={0}
                  step={500}
                  value={unitPrice}
                  onChange={(e) => setUnitPrice(Number(e.target.value))}
                  placeholder="Harga"
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs tabular-nums"
                />
                <button type="submit" className="px-4 py-2 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold">
                  Tambah
                </button>
              </div>
            </form>
          )}

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 uppercase text-[11px]">
                <tr>
                  <th className="text-left px-4 py-3">Item &amp; Divisi</th>
                  <th className="text-right px-4 py-3">Qty</th>
                  <th className="text-right px-4 py-3">Harga Satuan</th>
                  <th className="text-right px-4 py-3">Subtotal</th>
                  <th className="text-left px-4 py-3">Status</th>
                  {canManage && <th className="text-right px-4 py-3">Hapus</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                      Memuat data RAB...
                    </td>
                  </tr>
                ) : items.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                      Belum ada pengajuan RAB.
                    </td>
                  </tr>
                ) : (
                  items.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-3">
                        <p className="font-semibold text-slate-900 dark:text-white">{item.itemName}</p>
                        <p className="text-[11px] text-slate-500">
                          {item.division} · {item.category}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {item.quantity} {item.unit || ''}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        Rp{Number(item.unitPrice ?? 0).toLocaleString('id-ID')}
                      </td>
                      <td className="px-4 py-3 text-right font-bold tabular-nums">
                        Rp{Number(item.totalPrice ?? 0).toLocaleString('id-ID')}
                      </td>
                      <td className="px-4 py-3">
                        {canManage ? (
                          <select
                            value={item.status}
                            onChange={(e) => updateStatus(item, e.target.value as RabItem['status'])}
                            className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-[11px] font-semibold"
                          >
                            <option value="ESTIMASI">ESTIMASI</option>
                            <option value="DISETUJUI">DISETUJUI</option>
                            <option value="DIBAYAR">DIBAYAR</option>
                            <option value="REALISASI">REALISASI</option>
                          </select>
                        ) : (
                          <span className="font-semibold">{item.status}</span>
                        )}
                      </td>
                      {canManage && (
                        <td className="px-4 py-3 text-right">
                          <button onClick={() => removeItem(item)} className="text-rose-500 hover:text-rose-400 p-1">
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

// ==========================================
// 3. PROPERTI & INVENTARIS PANGGUNG
// ==========================================
export function PropertyModule({ user, classId }: FinanceResourceProps) {
  const { showToast } = useToast();
  const [items, setItems] = useState<PropertyItem[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [scene, setScene] = useState('Babak 1');
  const [description, setDescription] = useState('');
  const [assignedTo, setAssignedTo] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [filterStatus, setFilterStatus] = useState('ALL');

  const canEdit =
    isLeader(user.role) || user.role.includes('Perlengkapan') || user.role.includes('Tata Panggung') || user.role === 'Sutradara';

  const load = async (force = false) => {
    setItems(await fetchClassCollection<PropertyItem>('properties', classId, { forceRefresh: force }));
  };
  useEffect(() => {
    load(false);
    return subscribeDataSync(['properties'], classId, () => {
      load(false);
    });
  }, [classId]);

  const handlePhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const compressed = await compressImageFile(file, 260000);
    setPhotoUrl(compressed);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const id = makeId('prop');
    const item: PropertyItem = {
      id,
      classId,
      name: name.trim(),
      scene: scene.trim(),
      description: description.trim(),
      status: 'BELUM',
      assignedTo: assignedTo.trim(),
      photoUrl,
      createdAt: new Date().toISOString(),
    };
    await saveClassDocument('properties', id, classId, item as unknown as Record<string, unknown>);
    showToast('Properti panggung ditambahkan.', 'success');
    setName('');
    setDescription('');
    setPhotoUrl('');
    setShowForm(false);
    load(true);
  };

  const changeStatus = async (item: PropertyItem, status: PropertyItem['status']) => {
    await saveClassDocument('properties', item.id, classId, { ...item, status, updatedAt: new Date().toISOString() });
    setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, status } : x)));
  };

  const visible = items.filter((i) => filterStatus === 'ALL' || i.status === filterStatus);

  return (
    <div className="space-y-5">
      <SectionHeader
        eyebrow="Tata Panggung & Perlengkapan"
        title="Properti & Setting Panggung"
        subtitle="Inventaris barang adegan per babak, penanggung jawab, dan status kesiapan."
        actions={
          <div className="flex items-center gap-2">
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-semibold"
            >
              <option value="ALL">Semua Status ({items.length})</option>
              <option value="BELUM">BELUM</option>
              <option value="PROSES">PROSES</option>
              <option value="SELESAI">SELESAI</option>
            </select>
            {canEdit && (
              <button
                type="button"
                onClick={() => setShowForm((v) => !v)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>{showForm ? 'Tutup Form' : 'Tambah Properti'}</span>
              </button>
            )}
          </div>
        }
      />

      {showForm && (
        <form onSubmit={handleSubmit} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-5 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Nama Properti (cth: Kursi Kayu Ukiran)"
              required
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
            <input
              value={scene}
              onChange={(e) => setScene(e.target.value)}
              placeholder="Babak / Adegan"
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
            <input
              value={assignedTo}
              onChange={(e) => setAssignedTo(e.target.value)}
              placeholder="Penanggung Jawab"
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
          </div>
          <textarea
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Spesifikasi ukuran, bahan, dan catatan teknis..."
            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="cursor-pointer inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 border border-slate-300 dark:border-slate-700 px-3 py-1.5 rounded-lg">
              <Camera className="w-4 h-4" />
              <span>{photoUrl ? 'Foto Tersimpan (Ganti)' : 'Unggah Foto Referensi'}</span>
              <input type="file" accept="image/*" onChange={handlePhoto} className="hidden" />
            </label>
            <button type="submit" className="px-4 py-2 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold">
              Simpan Properti
            </button>
          </div>
        </form>
      )}

      {visible.length === 0 ? (
        <EmptyState
          icon={Package}
          title="Belum Ada Properti Terdaftar"
          description="Inventaris properti panggung dan setting adegan yang ditambahkan akan tampil di sini."
          actionLabel={canEdit && !showForm ? 'Tambah Properti' : undefined}
          onAction={canEdit ? () => setShowForm(true) : undefined}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {visible.map((item) => (
            <div key={item.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col">
              {item.photoUrl && (
                <img src={item.photoUrl} alt={item.name} className="w-full h-40 object-cover bg-slate-950" />
              )}
              <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="font-bold text-sm text-slate-900 dark:text-white">{item.name}</h3>
                    <span className="text-[11px] font-semibold text-amber-500 shrink-0">{item.scene}</span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{item.description || 'Tidak ada catatan.'}</p>
                  {item.assignedTo && <p className="text-[11px] text-slate-400 mt-2">PIC: {item.assignedTo}</p>}
                </div>
                <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-800">
                  {canEdit ? (
                    <select
                      value={item.status}
                      onChange={(e) => changeStatus(item, e.target.value as PropertyItem['status'])}
                      className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-semibold"
                    >
                      <option value="BELUM">BELUM</option>
                      <option value="PROSES">PROSES</option>
                      <option value="SELESAI">SELESAI</option>
                    </select>
                  ) : (
                    <span className="text-xs font-bold">{item.status}</span>
                  )}
                  {canEdit && (
                    <button
                      onClick={async () => {
                        await deleteClassDocument('properties', item.id, classId);
                        setItems((prev) => prev.filter((x) => x.id !== item.id));
                      }}
                      className="text-rose-500 hover:text-rose-400 p-1"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ==========================================
// 4. MUSIK CUE SHEET (10 JENIS MUSIK)
// ==========================================
export function MusicCueModule({ user, classId }: FinanceResourceProps) {
  const { showToast } = useToast();
  const [items, setItems] = useState<MusicCueItem[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [scene, setScene] = useState('Babak 1 - Adegan 1');
  const [cueType, setCueType] = useState(MUSIC_CUE_TYPES[0]);
  const [title, setTitle] = useState('');
  const [audioUrl, setAudioUrl] = useState('');
  const [volume, setVolume] = useState(80);
  const [duration, setDuration] = useState('01:30');
  const [notes, setNotes] = useState('');

  const canEdit = isLeader(user.role) || user.role.includes('Tata Musik') || user.role === 'Sutradara';

  const load = async (force = false) => {
    setItems(await fetchClassCollection<MusicCueItem>('musicCues', classId, { forceRefresh: force }));
  };
  useEffect(() => {
    load(false);
    return subscribeDataSync(['musicCues'], classId, () => {
      load(false);
    });
  }, [classId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const id = makeId('cue');
    const item: MusicCueItem = {
      id,
      classId,
      scene: scene.trim(),
      cueType,
      title: title.trim(),
      audioUrl: audioUrl.trim(),
      volume: Number(volume),
      duration: duration.trim(),
      notes: notes.trim(),
      createdAt: new Date().toISOString(),
    };
    await saveClassDocument('musicCues', id, classId, item as unknown as Record<string, unknown>);
    showToast('Music cue ditambahkan ke cue sheet.', 'success');
    setTitle('');
    setAudioUrl('');
    setNotes('');
    setShowForm(false);
    load(true);
  };

  return (
    <div className="space-y-5">
      <SectionHeader
        eyebrow="Tata Musik & Suara"
        title="Musik Cue Sheet (10 Kategori)"
        subtitle="Urutan efek suara, ilustrasi adegan, volume, dan durasi pemutaran panggung."
        actions={
          canEdit ? (
            <button
              type="button"
              onClick={() => setShowForm((v) => !v)}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>{showForm ? 'Tutup Form' : 'Tambah Cue'}</span>
            </button>
          ) : undefined
        }
      />

      {showForm && (
        <form onSubmit={handleSubmit} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-5 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <select
              value={cueType}
              onChange={(e) => setCueType(e.target.value)}
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            >
              {MUSIC_CUE_TYPES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
            <input
              value={scene}
              onChange={(e) => setScene(e.target.value)}
              placeholder="Babak / Adegan"
              required
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Judul Musik / SFX"
              required
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
            <input
              value={audioUrl}
              onChange={(e) => setAudioUrl(e.target.value)}
              placeholder="Link Audio / Drive / YouTube"
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
            <input
              type="number"
              min={0}
              max={100}
              value={volume}
              onChange={(e) => setVolume(Number(e.target.value))}
              placeholder="Volume (%)"
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs tabular-nums"
            />
            <input
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
              placeholder="Durasi (cth: 01:45)"
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
          </div>
          <div className="flex gap-3">
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Isyarat masuk (cue in/out, fade out, dll)"
              className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
            <button type="submit" className="px-4 py-2 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold">
              Simpan Cue
            </button>
          </div>
        </form>
      )}

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 uppercase text-[11px]">
            <tr>
              <th className="text-left px-4 py-3">Babak · Jenis Cue</th>
              <th className="text-left px-4 py-3">Judul & Isyarat</th>
              <th className="text-center px-4 py-3">Vol · Durasi</th>
              <th className="text-right px-4 py-3">Audio</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
            {items.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-4 py-8 text-center text-slate-400">
                  Cue sheet musik masih kosong.
                </td>
              </tr>
            ) : (
              items.map((item) => (
                <tr key={item.id}>
                  <td className="px-4 py-3">
                    <p className="font-bold text-slate-900 dark:text-white">{item.scene}</p>
                    <p className="text-[11px] text-amber-500">{item.cueType}</p>
                  </td>
                  <td className="px-4 py-3">
                    <p className="font-semibold">{item.title}</p>
                    <p className="text-[11px] text-slate-500">{item.notes}</p>
                  </td>
                  <td className="px-4 py-3 text-center tabular-nums">
                    {item.volume}% · {item.duration}
                  </td>
                  <td className="px-4 py-3 text-right space-x-2">
                    {item.audioUrl && (
                      <a
                        href={item.audioUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-blue-500 hover:underline font-semibold"
                      >
                        Buka <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                    {canEdit && (
                      <button
                        onClick={async () => {
                          await deleteClassDocument('musicCues', item.id, classId);
                          setItems((prev) => prev.filter((x) => x.id !== item.id));
                        }}
                        className="text-rose-500 p-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ==========================================
// 5. FACE CHART TATA RIAS
// ==========================================
export function FaceChartModule({ user, classId }: FinanceResourceProps) {
  const { showToast } = useToast();
  const [items, setItems] = useState<FaceChartItem[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [characterName, setCharacterName] = useState('');
  const [actorName, setActorName] = useState('');
  const [designNotes, setDesignNotes] = useState('');
  const [products, setProducts] = useState('');
  const [moodboard, setMoodboard] = useState<string[]>([]);

  const canEdit = isLeader(user.role) || user.role.includes('Tata Rias') || user.role === 'Sutradara';
  const load = async (force = false) => setItems(await fetchClassCollection<FaceChartItem>('faceCharts', classId, { forceRefresh: force }));
  useEffect(() => {
    load(false);
    return subscribeDataSync(['faceCharts'], classId, () => {
      load(false);
    });
  }, [classId]);

  const handlePhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const compressed = await compressImageFile(file, 220000);
    setMoodboard((prev) => [...prev.slice(0, 2), compressed]);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!characterName.trim()) return;
    const id = makeId('fc');
    const item: FaceChartItem = {
      id,
      classId,
      characterName: characterName.trim(),
      actorName: actorName.trim(),
      moodboard,
      designNotes: designNotes.trim(),
      products: products.trim(),
      status: 'DRAFT',
      createdAt: new Date().toISOString(),
    };
    await saveClassDocument('faceCharts', id, classId, item as unknown as Record<string, unknown>);
    showToast('Face chart berhasil disimpan.', 'success');
    setCharacterName('');
    setActorName('');
    setDesignNotes('');
    setProducts('');
    setMoodboard([]);
    setShowForm(false);
    load(true);
  };

  return (
    <div className="space-y-5">
      <SectionHeader
        eyebrow="Tata Rias Karakter"
        title="Face Chart & Tata Rias"
        subtitle="Moodboard riasan karakter, daftar kosmetik, dan persetujuan uji rias."
        actions={
          canEdit ? (
            <button
              type="button"
              onClick={() => setShowForm((v) => !v)}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>{showForm ? 'Tutup Form' : 'Buat Face Chart'}</span>
            </button>
          ) : undefined
        }
      />

      {showForm && (
        <form onSubmit={handleCreate} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-5 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              value={characterName}
              onChange={(e) => setCharacterName(e.target.value)}
              placeholder="Nama Tokoh / Karakter"
              required
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
            <input
              value={actorName}
              onChange={(e) => setActorName(e.target.value)}
              placeholder="Nama Pemeran"
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
          </div>
          <textarea
            rows={2}
            value={designNotes}
            onChange={(e) => setDesignNotes(e.target.value)}
            placeholder="Catatan desain rias (karakteristik tua/luka/tradisional)..."
            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
          />
          <input
            value={products}
            onChange={(e) => setProducts(e.target.value)}
            placeholder="Daftar kosmetik & alat yang dibutuhkan"
            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="cursor-pointer inline-flex items-center gap-2 text-xs border border-slate-300 dark:border-slate-700 px-3 py-1.5 rounded-lg">
              <Palette className="w-4 h-4" />
              <span>Tambah Foto Referensi ({moodboard.length}/3)</span>
              <input type="file" accept="image/*" onChange={handlePhoto} className="hidden" />
            </label>
            <button type="submit" className="px-4 py-2 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold">
              Simpan Face Chart
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {items.map((item) => (
          <div key={item.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 space-y-3">
            {item.moodboard?.length > 0 && (
              <div className="grid grid-cols-2 gap-2">
                {item.moodboard.map((src, i) => (
                  <img key={i} src={src} alt={item.characterName} className="h-28 w-full object-cover rounded-lg bg-slate-950" />
                ))}
              </div>
            )}
            <div>
              <h3 className="font-bold text-sm text-slate-900 dark:text-white">{item.characterName}</h3>
              <p className="text-[11px] text-amber-500">Pemeran: {item.actorName || '-'}</p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{item.designNotes}</p>
              {item.products && <p className="text-[11px] text-slate-400 mt-1">Alat: {item.products}</p>}
            </div>
            <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
              {canEdit ? (
                <select
                  value={item.status}
                  onChange={async (e) => {
                    const status = e.target.value as FaceChartItem['status'];
                    await saveClassDocument('faceCharts', item.id, classId, { ...item, status });
                    setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, status } : x)));
                  }}
                  className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-semibold"
                >
                  <option value="DRAFT">DRAFT</option>
                  <option value="APPROVED">APPROVED</option>
                  <option value="APPLIED">APPLIED</option>
                </select>
              ) : (
                <span className="text-xs font-bold">{item.status}</span>
              )}
              {canEdit && (
                <button
                  onClick={async () => {
                    await deleteClassDocument('faceCharts', item.id, classId);
                    setItems((prev) => prev.filter((x) => x.id !== item.id));
                  }}
                  className="text-rose-500 p-1"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ==========================================
// 6. KOSTUM & PIPELINE FITTING
// ==========================================
export function CostumeModule({ user, classId }: FinanceResourceProps) {
  const { showToast } = useToast();
  const [items, setItems] = useState<CostumeItem[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [actorName, setActorName] = useState('');
  const [characterName, setCharacterName] = useState('');
  const [chest, setChest] = useState('');
  const [waist, setWaist] = useState('');
  const [height, setHeight] = useState('');
  const [notes, setNotes] = useState('');
  const [designUrl, setDesignUrl] = useState('');

  const canEdit = isLeader(user.role) || user.role.includes('Tata Busana') || user.role === 'Sutradara';
  const load = async (force = false) => setItems(await fetchClassCollection<CostumeItem>('costumes', classId, { forceRefresh: force }));
  useEffect(() => {
    load(false);
    return subscribeDataSync(['costumes'], classId, () => {
      load(false);
    });
  }, [classId]);

  const handlePhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setDesignUrl(await compressImageFile(file, 240000));
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actorName.trim() || !characterName.trim()) return;
    const id = makeId('cos');
    const item: CostumeItem = {
      id,
      classId,
      actorName: actorName.trim(),
      characterName: characterName.trim(),
      design: designUrl ? [designUrl] : [],
      measurements: { ld: chest, lp: waist, tb: height },
      status: 'BELUM',
      notes: notes.trim(),
      createdAt: new Date().toISOString(),
    };
    await saveClassDocument('costumes', id, classId, item as unknown as Record<string, unknown>);
    showToast('Data kostum ditambahkan.', 'success');
    setActorName('');
    setCharacterName('');
    setDesignUrl('');
    setNotes('');
    setShowForm(false);
    load(true);
  };

  return (
    <div className="space-y-5">
      <SectionHeader
        eyebrow="Tata Busana"
        title="Kostum & Pipeline Tata Busana"
        subtitle="Ukuran badan aktor, sketsa busana, dan progres 6 tahap penjahitan hingga fitting."
        actions={
          canEdit ? (
            <button
              type="button"
              onClick={() => setShowForm((v) => !v)}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>{showForm ? 'Tutup Form' : 'Tambah Kostum'}</span>
            </button>
          ) : undefined
        }
      />

      {showForm && (
        <form onSubmit={handleCreate} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-5 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <input
              value={actorName}
              onChange={(e) => setActorName(e.target.value)}
              placeholder="Nama Pemeran"
              required
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
            <input
              value={characterName}
              onChange={(e) => setCharacterName(e.target.value)}
              placeholder="Nama Tokoh"
              required
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
            <input
              value={chest}
              onChange={(e) => setChest(e.target.value)}
              placeholder="Lingkar Dada (cm)"
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
            <input
              value={waist}
              onChange={(e) => setWaist(e.target.value)}
              placeholder="Lingkar Pinggang (cm)"
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
            <input
              value={height}
              onChange={(e) => setHeight(e.target.value)}
              placeholder="Tinggi Badan (cm)"
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Detail kain, warna, aksesoris..."
              className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
            <label className="cursor-pointer inline-flex items-center gap-2 text-xs border border-slate-300 dark:border-slate-700 px-3 py-2 rounded-lg">
              <Scissors className="w-4 h-4" />
              <span>{designUrl ? 'Foto Desain OK' : 'Unggah Sketsa'}</span>
              <input type="file" accept="image/*" onChange={handlePhoto} className="hidden" />
            </label>
            <button type="submit" className="px-4 py-2 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold">
              Simpan
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {items.map((item) => (
          <div key={item.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 overflow-hidden">
            {item.design?.[0] && <img src={item.design[0]} alt={item.characterName} className="w-full h-36 object-cover bg-slate-950" />}
            <div className="p-4 space-y-2">
              <h3 className="font-bold text-sm text-slate-900 dark:text-white">{item.characterName}</h3>
              <p className="text-xs text-amber-500">{item.actorName}</p>
              <p className="text-[11px] text-slate-500 tabular-nums">
                LD: {item.measurements?.ld || '-'} · LP: {item.measurements?.lp || '-'} · TB: {item.measurements?.tb || '-'}
              </p>
              {item.notes && <p className="text-xs text-slate-400">{item.notes}</p>}
              <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
                {canEdit ? (
                  <select
                    value={item.status}
                    onChange={async (e) => {
                      const status = e.target.value as CostumeItem['status'];
                      await saveClassDocument('costumes', item.id, classId, { ...item, status });
                      setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, status } : x)));
                    }}
                    className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-semibold"
                  >
                    {['BELUM', 'DESAIN', 'POTONG', 'JAHIT', 'FITTING', 'SELESAI'].map((st) => (
                      <option key={st}>{st}</option>
                    ))}
                  </select>
                ) : (
                  <span className="text-xs font-bold">{item.status}</span>
                )}
                {canEdit && (
                  <button
                    onClick={async () => {
                      await deleteClassDocument('costumes', item.id, classId);
                      setItems((prev) => prev.filter((x) => x.id !== item.id));
                    }}
                    className="text-rose-500 p-1"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ==========================================
// 7. BOOKING ALAT & INVENTARIS SEKOLAH
// ==========================================
export function BookingModule({ user, classId, classUsers, classNameLabel }: FinanceResourceProps) {
  const { showToast } = useToast();
  const [items, setItems] = useState<BookingItem[]>([]);
  const [allConflictBookings, setAllConflictBookings] = useState<BookingItem[]>([]);
  const [catalog, setCatalog] = useState<EquipmentItem[]>([]);
  const [minLeadDays, setMinLeadDays] = useState(0);
  const [showForm, setShowForm] = useState(false);
  const [selectedEquipId, setSelectedEquipId] = useState('');
  const [equipmentName, setEquipmentName] = useState('');
  const [purpose, setPurpose] = useState('');
  const [date, setDate] = useState('');
  const [startTime, setStartTime] = useState('14:00');
  const [endTime, setEndTime] = useState('16:30');

  const canApprove =
    isTeacherOrAdmin(user.role) || user.role === 'Koordinator Perlengkapan' || user.role === 'Pimpinan Produksi';

  const normalizeBooking = (b: BookingItem): BookingItem => ({
    ...b,
    bookerId: b.bookerId || b.bookedBy || '',
    photoOut: b.photoOut || b.checkoutPhotoUrl || '',
    photoIn: b.photoIn || b.returnPhotoUrl || '',
  });

  const load = async (force = false) => {
    try {
      const [bList, eqList, allBk, cfg] = await Promise.all([
        fetchClassCollection<BookingItem>('bookings', classId, { forceRefresh: force }).catch(() => [] as BookingItem[]),
        fetchEquipmentCatalog(classId, force).catch(() => [] as EquipmentItem[]),
        fetchAllBookingsForConflict(force).catch(() => [] as BookingItem[]),
        fetchBookingSettings(classId, force).catch(() => ({ minLeadDays: 0, maxPerUser: 5 })),
      ]);
      setItems(bList.map(normalizeBooking));
      setCatalog(eqList);
      setAllConflictBookings(allBk.map(normalizeBooking));
      setMinLeadDays(cfg.minLeadDays || 0);
    } catch {
      // ignore fallback errors
    }
  };

  useEffect(() => {
    load(false);
    return subscribeDataSync(['bookings'], classId, () => {
      load(false);
    });
  }, [classId]);

  const handleSelectCatalog = (eqId: string) => {
    setSelectedEquipId(eqId);
    const found = catalog.find((c) => c.id === eqId);
    if (found) setEquipmentName(found.name);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!equipmentName.trim() || !date) return;
    if (endTime <= startTime) {
      showToast('Jam selesai harus lebih besar dari jam mulai.', 'warning');
      return;
    }

    if (minLeadDays > 0 && !isTeacherOrAdmin(user.role)) {
      const targetMs = new Date(`${date}T00:00:00`).getTime();
      const todayMs = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00').getTime();
      const diffDays = Math.round((targetMs - todayMs) / 86400000);
      if (diffDays < minLeadDays) {
        showToast(`Pengajuan wajib dilakukan minimal H-${minLeadDays} sebelum tanggal peminjaman.`, 'warning');
        return;
      }
    }

    const eqLower = equipmentName.trim().toLowerCase();
    const conflict = allConflictBookings.find(
      (b) =>
        ['PENDING', 'APPROVED', 'CHECKED_OUT'].includes(b.status) &&
        b.date === date &&
        b.equipmentName.trim().toLowerCase() === eqLower &&
        startTime < b.endTime &&
        endTime > b.startTime
    );
    if (conflict) {
      showToast(
        `Bentrok jadwal dengan ${conflict.className || conflict.classId} (${conflict.startTime}-${conflict.endTime}).`,
        'error'
      );
      return;
    }

    const id = makeId('book');
    const item: BookingItem = {
      id,
      classId,
      className: classNameLabel || classId,
      equipmentId: selectedEquipId || undefined,
      equipmentName: equipmentName.trim(),
      purpose: purpose.trim(),
      bookerName: user.name,
      bookerId: user.uid,
      bookedBy: user.uid,
      bookerRole: user.role,
      bookerDivision: user.divisionName,
      bookerPhone: user.phone || '',
      date,
      startTime,
      endTime,
      status: 'PENDING',
      createdAt: new Date().toISOString(),
    };
    await saveClassDocument('bookings', id, classId, item as unknown as Record<string, unknown>);
    const approvers = classUsers.filter((u) => ['Guru Pengampu', 'Koordinator Perlengkapan', 'Pimpinan Produksi'].includes(u.role));
    await notifyUsers(
      approvers.map((a) => a.uid),
      classId,
      {
        title: `Permohonan Booking Alat: ${item.equipmentName}`,
        message: `${user.name} mengajukan peminjaman ${item.equipmentName} untuk tanggal ${date} (${startTime}-${endTime}).`,
        category: 'Sistem',
        link: 'booking',
      }
    );
    showToast('Pengajuan booking alat dikirim.', 'success');
    setEquipmentName('');
    setSelectedEquipId('');
    setPurpose('');
    setShowForm(false);
    load(true);
  };

  const updateBooking = async (item: BookingItem, patch: Partial<BookingItem>) => {
    const updated: BookingItem = {
      ...item,
      ...patch,
      checkoutPhotoUrl: patch.photoOut || item.photoOut || item.checkoutPhotoUrl,
      returnPhotoUrl: patch.photoIn || item.photoIn || item.returnPhotoUrl,
    };
    await saveClassDocument('bookings', item.id, classId, updated as unknown as Record<string, unknown>);
    setItems((prev) => prev.map((x) => (x.id === item.id ? updated : x)));
    showToast(`Status booking: ${updated.status}`, 'info');
  };

  const handleProofPhoto = async (item: BookingItem, field: 'photoOut' | 'photoIn', file?: File) => {
    if (!file) return;
    const dataUrl = await compressImageFile(file, 220000);
    await updateBooking(item, {
      [field]: dataUrl,
      status: field === 'photoOut' ? 'CHECKED_OUT' : 'RETURNED',
    });
  };

  return (
    <div className="space-y-5">
      <SectionHeader
        eyebrow="Logistik & Sarana"
        title="Booking Alat & Ruang Pentas"
        subtitle="Peminjaman kamera, mic wireless, speaker, dan aula sekolah dengan cek bentrok lintas kelas."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canApprove && (
              <label className="min-h-[40px] inline-flex items-center gap-1.5 text-xs border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-1.5 bg-white dark:bg-slate-900">
                <span className="text-slate-500">Min H-:</span>
                <input
                  type="number"
                  min={0}
                  max={30}
                  value={minLeadDays}
                  onChange={async (e) => {
                    const raw = Number(e.target.value);
                    const val = Number.isFinite(raw) ? Math.max(0, Math.min(30, raw)) : 0;
                    setMinLeadDays(val);
                    try {
                      await saveBookingSettings(classId, { minLeadDays: val });
                      showToast(`Aturan H-${val} disimpan.`, 'info');
                    } catch {
                      showToast('Gagal menyimpan aturan peminjaman.', 'error');
                    }
                  }}
                  className="w-12 bg-transparent font-bold text-center tabular-nums"
                />
              </label>
            )}
            <button
              type="button"
              onClick={() => setShowForm((v) => !v)}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>{showForm ? 'Tutup Form' : 'Ajukan Peminjaman'}</span>
            </button>
          </div>
        }
      />

      {showForm && (
        <form onSubmit={handleSubmit} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {catalog.length > 0 && (
            <select
              value={selectedEquipId}
              onChange={(e) => handleSelectCatalog(e.target.value)}
              className="lg:col-span-2 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            >
              <option value="">— Pilih dari Inventaris Sekolah / Ketik Manual —</option>
              {catalog.map((eq) => (
                <option key={eq.id} value={eq.id}>
                  {eq.name} ({eq.category} · Stok {eq.quantity})
                </option>
              ))}
            </select>
          )}
          <input
            value={equipmentName}
            onChange={(e) => setEquipmentName(e.target.value)}
            placeholder="Nama Alat / Ruang (cth: Mic Wireless 2 unit)"
            required
            className={`${catalog.length > 0 ? 'lg:col-span-3' : 'lg:col-span-2'} px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs`}
          />
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            required
            className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
          />
          <div className="flex gap-2">
            <input
              type="time"
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
              className="flex-1 px-2 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
            <input
              type="time"
              value={endTime}
              onChange={(e) => setEndTime(e.target.value)}
              className="flex-1 px-2 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
          </div>
          <button type="submit" className="px-4 py-2 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold">
            Kirim Pengajuan
          </button>
          <input
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
            placeholder="Keperluan peminjaman..."
            className="sm:col-span-2 lg:col-span-2 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
          />
        </form>
      )}

      <div className="space-y-3">
        {items.map((item) => {
          const isOverdue = item.status === 'CHECKED_OUT' && item.date < new Date().toISOString().slice(0, 10);
          const photoOut = item.photoOut || item.checkoutPhotoUrl;
          const photoIn = item.photoIn || item.returnPhotoUrl;
          return (
            <div key={item.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white">{item.equipmentName}</h3>
                  <span className="text-[11px] font-bold text-amber-500">
                    {isOverdue ? 'OVERDUE (TERLAMBAT KEMBALI)' : item.status}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  Peminjam: {item.bookerName} · {item.date} ({item.startTime} - {item.endTime})
                </p>
                {item.purpose && <p className="text-xs text-slate-400 mt-1">{item.purpose}</p>}
                {(photoOut || photoIn) && (
                  <div className="flex gap-2 mt-2">
                    {photoOut && <img src={photoOut} alt="Serah terima ambil" className="h-12 w-12 rounded object-cover" />}
                    {photoIn && <img src={photoIn} alt="Serah terima kembali" className="h-12 w-12 rounded object-cover" />}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {canApprove && item.status === 'PENDING' && (
                  <>
                    <button
                      onClick={() => updateBooking(item, { status: 'APPROVED', approvedBy: user.name, approvedAt: new Date().toISOString() })}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold"
                    >
                      Setujui
                    </button>
                    <button
                      onClick={() => updateBooking(item, { status: 'REJECTED' })}
                      className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold"
                    >
                      Tolak
                    </button>
                  </>
                )}
                {(item.status === 'APPROVED' || item.status === 'CHECKED_OUT') && (
                  <>
                    <label className="cursor-pointer px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1">
                      <Camera className="w-3.5 h-3.5" /> Foto Ambil
                      <input type="file" accept="image/*" className="hidden" onChange={(e) => handleProofPhoto(item, 'photoOut', e.target.files?.[0])} />
                    </label>
                    <label className="cursor-pointer px-3 py-1.5 rounded-lg border border-emerald-500/40 text-emerald-600 dark:text-emerald-400 text-xs font-medium inline-flex items-center gap-1">
                      <Check className="w-3.5 h-3.5" /> Foto Kembali
                      <input type="file" accept="image/*" className="hidden" onChange={(e) => handleProofPhoto(item, 'photoIn', e.target.files?.[0])} />
                    </label>
                  </>
                )}
                {item.bookerPhone && (
                  <a
                    href={buildWhatsAppUrl(item.bookerPhone, `Terkait peminjaman alat ${item.equipmentName} tanggal ${item.date}.`)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
                  >
                    WA Peminjam
                  </a>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ==========================================
// 8. STUDIO, NASKAH, REFERENSI MUSIK & LATIHAN DIALOG
// ==========================================
export function StudioModule({ user, classId }: FinanceResourceProps) {
  const { showToast } = useToast();
  const [tab, setTabState] = useState<'naskah' | 'musik' | 'dialog'>(() =>
    getSessionTab<'naskah' | 'musik' | 'dialog'>('studio_tab', ['naskah', 'musik', 'dialog'], 'naskah')
  );
  const setTab = (next: 'naskah' | 'musik' | 'dialog') => {
    setTabState(next);
    setSessionTab('studio_tab', next);
  };
  const [scripts, setScripts] = useState<ScriptItem[]>([]);
  const [refs, setRefs] = useState<MusicReferenceItem[]>([]);
  const [prompts, setPrompts] = useState<PromptBookItem[]>([]);

  // Forms
  const [sTitle, setSTitle] = useState('');
  const [sUrl, setSUrl] = useState('');
  const [sNotes, setSNotes] = useState('');
  const [mTitle, setMTitle] = useState('');
  const [mUrl, setMUrl] = useState('');
  const [mCat, setMCat] = useState<MusicReferenceItem['category']>('ILUSTRASI');
  const [pbNum, setPbNum] = useState('Babak 1');
  const [pbTitle, setPbTitle] = useState('');
  const [pbBlock, setPbBlock] = useState('');
  const [pbCues, setPbCues] = useState('');

  // Voice practice MediaRecorder
  const [recording, setRecording] = useState(false);
  const [audioPreview, setAudioPreview] = useState<string>('');
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const canManage = isLeader(user.role) || user.role === 'Asisten Sutradara' || user.role.includes('Tata Musik');

  const load = async (force = false) => {
    try {
      const [sc, mr, pb] = await Promise.all([
        fetchScriptsForClass(classId, force).catch(() => [] as ScriptItem[]),
        fetchClassCollection<MusicReferenceItem>('musicReferences', classId, { forceRefresh: force }).catch(() => [] as MusicReferenceItem[]),
        fetchClassCollection<PromptBookItem>('promptBooks', classId, { forceRefresh: force }).catch(() => [] as PromptBookItem[]),
      ]);
      setScripts(sc);
      setRefs(mr.map((r) => ({ ...r, url: r.url || r.audioUrl || '' })));
      setPrompts(pb);
    } catch {
      // fallback already handled per collection
    }
  };

  useEffect(() => {
    load(false);
    return subscribeDataSync(['scripts', 'musicReferences', 'promptBooks'], classId, () => {
      load(false);
    });
  }, [classId]);

  const startVoiceRecord = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      rec.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: 'audio/webm' });
        setAudioPreview(URL.createObjectURL(blob));
        stream.getTracks().forEach((t) => t.stop());
      };
      rec.start();
      mediaRecRef.current = rec;
      setRecording(true);
    } catch {
      showToast('Izin mikrofon ditolak atau perangkat tidak mendukung rekaman.', 'warning');
    }
  };

  const stopVoiceRecord = () => {
    mediaRecRef.current?.stop();
    setRecording(false);
  };

  return (
    <div className="space-y-5">
      <SectionHeader
        eyebrow="Studio Keaktoran & Artistik"
        title="Studio & Naskah Produksi"
        subtitle="Naskah teater, referensi musik panggung, prompt book, dan latihan dialog mandiri."
      />
      <SegmentedTabs
        value={tab}
        onChange={setTab}
        items={[
          { id: 'naskah', label: `Naskah (${scripts.length})` },
          { id: 'musik', label: `Referensi Musik (${refs.length})` },
          { id: 'dialog', label: 'Latihan Dialog & Prompt Book' },
        ]}
      />

      {tab === 'naskah' && (
        <div className="space-y-4">
          {canManage && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!sTitle.trim()) return;
                const id = makeId('scr');
                await saveClassDocument('scripts', id, classId, {
                  id,
                  classId,
                  title: sTitle.trim(),
                  url: sUrl.trim(),
                  notes: sNotes.trim(),
                  uploadedBy: user.name,
                  createdAt: new Date().toISOString(),
                });
                setSTitle('');
                setSUrl('');
                setSNotes('');
                showToast('Naskah ditambahkan.', 'success');
                load(true);
              }}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4 grid grid-cols-1 sm:grid-cols-3 gap-3"
            >
              <input
                value={sTitle}
                onChange={(e) => setSTitle(e.target.value)}
                placeholder="Judul Naskah / Revisi"
                required
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              />
              <input
                value={sUrl}
                onChange={(e) => setSUrl(e.target.value)}
                placeholder="Link Google Docs / PDF Drive"
                required
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              />
              <div className="flex gap-2">
                <input
                  value={sNotes}
                  onChange={(e) => setSNotes(e.target.value)}
                  placeholder="Catatan revisi"
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
                <button type="submit" className="px-4 py-2 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold">
                  Simpan
                </button>
              </div>
            </form>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {scripts.map((sc) => (
              <div key={sc.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 flex items-center justify-between gap-3">
                <div>
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white">{sc.title}</h3>
                  <p className="text-xs text-slate-500 mt-0.5">{sc.notes || 'Naskah produksi resmi'} · {sc.uploadedBy}</p>
                </div>
                <div className="flex items-center gap-2">
                  <a
                    href={sc.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold inline-flex items-center gap-1"
                  >
                    Baca <ExternalLink className="w-3 h-3" />
                  </a>
                  {canManage && (
                    <button
                      onClick={async () => {
                        await deleteClassDocument('scripts', sc.id, classId);
                        setScripts((p) => p.filter((x) => x.id !== sc.id));
                      }}
                      className="text-rose-500 p-1"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'musik' && (
        <div className="space-y-4">
          {canManage && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!mTitle.trim() || !mUrl.trim()) return;
                const id = makeId('mref');
                await saveClassDocument('musicReferences', id, classId, {
                  id,
                  classId,
                  title: mTitle.trim(),
                  url: mUrl.trim(),
                  category: mCat,
                  source: 'EKSTERNAL',
                  createdAt: new Date().toISOString(),
                });
                setMTitle('');
                setMUrl('');
                showToast('Referensi musik ditambahkan.', 'success');
                load(true);
              }}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4 grid grid-cols-1 sm:grid-cols-3 gap-3"
            >
              <input
                value={mTitle}
                onChange={(e) => setMTitle(e.target.value)}
                placeholder="Judul Lagu / Instrumen Referensi"
                required
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              />
              <select
                value={mCat}
                onChange={(e) => setMCat(e.target.value as MusicReferenceItem['category'])}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              >
                {['PEMBUKA', 'PENUTUP', 'ILUSTRASI', 'TRANSISI', 'TARI', 'LAINNYA'].map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
              <div className="flex gap-2">
                <input
                  value={mUrl}
                  onChange={(e) => setMUrl(e.target.value)}
                  placeholder="Link YouTube / Drive Audio"
                  required
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
                <button type="submit" className="px-4 py-2 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold">
                  Simpan
                </button>
              </div>
            </form>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {refs.map((r) => (
              <div key={r.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 flex items-center justify-between gap-3">
                <div>
                  <span className="text-[11px] font-bold text-amber-500">{r.category}</span>
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white">{r.title}</h3>
                </div>
                <div className="flex items-center gap-2">
                  <a
                    href={r.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1"
                  >
                    Putar <Play className="w-3 h-3" />
                  </a>
                  {canManage && (
                    <button
                      onClick={async () => {
                        await deleteClassDocument('musicReferences', r.id, classId);
                        setRefs((p) => p.filter((x) => x.id !== r.id));
                      }}
                      className="text-rose-500 p-1"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'dialog' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-5 space-y-4">
            <h3 className="font-bold text-sm text-slate-900 dark:text-white">10 Tahap Latihan Olah Vokal & Dialog Mandiri</h3>
            <ol className="space-y-2 text-xs text-slate-600 dark:text-slate-300">
              {DIALOG_PRACTICE_STEPS.map((step) => (
                <li key={step} className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-100 dark:border-slate-800">
                  {step}
                </li>
              ))}
            </ol>
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <p className="text-xs font-semibold">Rekam & Evaluasi Suara Sendiri (Lokal, Hemat Kuota)</p>
              <div className="flex flex-wrap items-center gap-3">
                {!recording ? (
                  <button
                    onClick={startVoiceRecord}
                    className="px-3.5 py-2 rounded-lg bg-rose-600 text-white text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <Mic className="w-4 h-4" /> Mulai Rekam Suara
                  </button>
                ) : (
                  <button
                    onClick={stopVoiceRecord}
                    className="px-3.5 py-2 rounded-lg bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <Square className="w-4 h-4" /> Hentikan Rekaman
                  </button>
                )}
                {audioPreview && <audio controls src={audioPreview} className="h-8" />}
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-5 space-y-4">
            <h3 className="font-bold text-sm text-slate-900 dark:text-white">Prompt Book (Catatan Blocking & Cue Sutradara)</h3>
            {canManage && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!pbTitle.trim()) return;
                  const id = makeId('pb');
                  await saveClassDocument('promptBooks', id, classId, {
                    id,
                    classId,
                    sceneNumber: pbNum,
                    sceneTitle: pbTitle.trim(),
                    blocking: pbBlock.trim(),
                    cues: pbCues.trim(),
                    createdAt: new Date().toISOString(),
                  });
                  setPbTitle('');
                  setPbBlock('');
                  setPbCues('');
                  showToast('Prompt book disimpan.', 'success');
                  load(true);
                }}
                className="space-y-2"
              >
                <div className="grid grid-cols-3 gap-2">
                  <input
                    value={pbNum}
                    onChange={(e) => setPbNum(e.target.value)}
                    placeholder="Babak"
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                  />
                  <input
                    value={pbTitle}
                    onChange={(e) => setPbTitle(e.target.value)}
                    placeholder="Judul Adegan"
                    required
                    className="col-span-2 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                  />
                </div>
                <input
                  value={pbBlock}
                  onChange={(e) => setPbBlock(e.target.value)}
                  placeholder="Arah blocking (kiri panggung -> tengah -> ...) "
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
                <div className="flex gap-2">
                  <input
                    value={pbCues}
                    onChange={(e) => setPbCues(e.target.value)}
                    placeholder="Isyarat lampu / musik / keluar masuk"
                    className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                  />
                  <button type="submit" className="px-4 py-2 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold">
                    Tambah
                  </button>
                </div>
              </form>
            )}
            <div className="space-y-2 max-h-96 overflow-y-auto">
              {prompts.map((p) => (
                <div key={p.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-xs text-amber-500">
                      {p.sceneNumber} · {p.sceneTitle}
                    </span>
                    {canManage && (
                      <button
                        onClick={async () => {
                          await deleteClassDocument('promptBooks', p.id, classId);
                          setPrompts((prev) => prev.filter((x) => x.id !== p.id));
                        }}
                        className="text-rose-500 p-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <p className="text-xs mt-1 text-slate-700 dark:text-slate-300">Blocking: {p.blocking || '-'}</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">Cue: {p.cues || '-'}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
