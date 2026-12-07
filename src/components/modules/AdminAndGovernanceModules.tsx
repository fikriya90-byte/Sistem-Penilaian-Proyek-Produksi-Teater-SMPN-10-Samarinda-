import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Archive,
  Building2,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Database,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  FolderOpen,
  GitFork,
  HelpCircle,
  KeyRound,
  Lock,
  Mail,
  MessageSquare,
  Phone,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Send,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  UserCheck,
  UserCog,
  Users,
  X,
} from 'lucide-react';
import { sendPasswordResetEmail } from 'firebase/auth';
import { auth } from '../../firebase';
import {
  ALL_ROLES,
  BOOTSTRAP_TEACHERS,
  DEFAULT_DRIVE_FOLDERS,
  GENERAL_FAQS,
  STAGES,
  containsForbiddenWords,
} from '../../constants';
import {
  AssessorCategory,
  AssessorWeightsConfig,
  AuditLogItem,
  BookingItem,
  ComplaintItem,
  DeadlineItem,
  DocumentItem,
  DriveFolderItem,
  NotulensiItem,
  ProductionStage,
  ScheduleItem,
  SchoolClass,
  TeacherContactConfig,
  UserProfile,
  UserRole,
} from '../../types';
import {
  MemberPrivateDetail,
  adminUpdateMemberProfile,
  adminUpdateUserRoleAndClass,
  deleteClassDocument,
  fetchAllUsersForAdmin,
  fetchAssessorWeights,
  fetchAuditLogs,
  fetchClassCollection,
  fetchDriveFolders,
  fetchMemberPrivateDetail,
  fetchStudentComplaints,
  fetchTeacherContact,
  makeId,
  notifyUsers,
  reconcileTeacherClasses,
  recordAuditLog,
  saveAssessorWeights,
  saveClassDocument,
  saveDriveFolders,
  saveSchoolClass,
  saveTeacherContact,
  seedInitialClassesIfNeeded,
  syncTeacherClassLinks,
  updateOwnUserProfile,
} from '../../services/firestoreService';
import {
  getQuotaStats,
  invalidateCache,
  QuotaStats,
  subscribeQuotaStats,
} from '../../services/quotaManager';
import { subscribeDataSync } from '../../services/syncQueueService';
import {
  InspectedBackupResult,
  LocalSafetySnapshot,
  captureLocalSafetySnapshot,
  createVerifiedBackupPackage,
  deleteLocalSafetySnapshot,
  executeVerifiedRestore,
  inspectAndVerifyBackup,
  listLocalSafetySnapshots,
} from '../../services/backupService';
import {
  buildTeacherComplaintWaUrl,
  buildWhatsAppUrl,
  compressImageFile,
  exportJSON,
  openExternalLinkSafely,
  triggerDownload,
} from '../../utils/exportUtils';
import { useToast } from '../Toast';
import {
  EmptyState,
  FilterBar,
  MetricCard,
  SectionHeader,
  SegmentedTabs,
} from '../ui/WorkspacePrimitives';

interface AdminGovProps {
  user: UserProfile;
  activeClass: SchoolClass;
  classUsers: UserProfile[];
  allClasses: SchoolClass[];
  onRefreshClasses: () => Promise<void>;
  onRefreshClassUsers: () => Promise<void>;
  onSelectClass: (classId: string) => void;
  onUserUpdated: (patch: Partial<UserProfile>) => void;
}

const isTeacherOrAdmin = (role: string) => ['Super Admin', 'Admin', 'Guru Pengampu'].includes(role);
const isLeaderOrTeacher = (role: string) =>
  ['Super Admin', 'Admin', 'Guru Pengampu', 'Pimpinan Produksi', 'Sekretaris', 'Sutradara'].includes(role);

// ==========================================
// 1. KERABAT KERJA & STRUKTUR PRODUKSI
// ==========================================
const TECHNICAL_DIVISIONS: {
  id: string;
  title: string;
  coordinatorRole: UserRole;
  memberRole: UserRole;
}[] = [
  {
    id: 'div-perlengkapan',
    title: 'Divisi Perlengkapan',
    coordinatorRole: 'Koordinator Perlengkapan',
    memberRole: 'Anggota Perlengkapan',
  },
  {
    id: 'div-publikasi',
    title: 'Divisi Publikasi & Dokumentasi',
    coordinatorRole: 'Koordinator Publikasi',
    memberRole: 'Anggota Publikasi',
  },
  {
    id: 'div-panggung',
    title: 'Divisi Tata Panggung',
    coordinatorRole: 'Koordinator Tata Panggung',
    memberRole: 'Anggota Tata Panggung',
  },
  {
    id: 'div-rias',
    title: 'Divisi Tata Rias',
    coordinatorRole: 'Koordinator Tata Rias',
    memberRole: 'Anggota Tata Rias',
  },
  {
    id: 'div-busana',
    title: 'Divisi Tata Busana',
    coordinatorRole: 'Koordinator Tata Busana',
    memberRole: 'Anggota Tata Busana',
  },
  {
    id: 'div-musik',
    title: 'Divisi Tata Musik & Suara',
    coordinatorRole: 'Koordinator Tata Musik',
    memberRole: 'Anggota Tata Musik',
  },
];

export function StructureModule({
  user,
  activeClass,
  classUsers,
  allClasses,
  onRefreshClasses,
  onRefreshClassUsers,
  onSelectClass,
  onUserUpdated,
}: AdminGovProps) {
  const { showToast } = useToast();
  const [viewMode, setViewMode] = useState<'cards' | 'hierarchy'>('cards');
  const [search, setSearch] = useState('');
  const [divisionFilter, setDivisionFilter] = useState('ALL');
  const [editingTroupe, setEditingTroupe] = useState(false);
  const [troupeName, setTroupeName] = useState(activeClass.troupeName || '');
  const [uploadingPhotoUid, setUploadingPhotoUid] = useState<string | null>(null);
  const [uploadingLogo, setUploadingLogo] = useState(false);

  // Detail modal + anti-screenshot state
  const [selectedMember, setSelectedMember] = useState<UserProfile | null>(null);
  const [memberDetail, setMemberDetail] = useState<MemberPrivateDetail>({
    email: '',
    phone: '',
    nis: '',
    tempPassword: '',
    restricted: false,
  });
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [isShieldBlurred, setIsShieldBlurred] = useState(false);
  const [showTempPassword, setShowTempPassword] = useState(false);

  // Guru/Admin management form state inside detail modal
  const [editName, setEditName] = useState('');
  const [editRole, setEditRole] = useState<UserRole>('Pemeran');
  const [editPhone, setEditPhone] = useState('');
  const [editNis, setEditNis] = useState('');
  const [savingMember, setSavingMember] = useState(false);
  const [sendingReset, setSendingReset] = useState(false);

  const isGuruAdmin = isTeacherOrAdmin(user.role);
  const canEditIdentity = isGuruAdmin || user.role === 'Pimpinan Produksi';

  useEffect(() => {
    setTroupeName(activeClass.troupeName || '');
    setDivisionFilter('ALL');
  }, [activeClass.id, activeClass.troupeName]);

  const divisions = useMemo(
    () => Array.from(new Set(classUsers.map((u) => u.divisionName || 'Produksi Umum'))),
    [classUsers]
  );

  const photoFilledCount = useMemo(
    () => classUsers.filter((u) => Boolean(u.photoUrl)).length,
    [classUsers]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return classUsers.filter((u) => {
      const matchSearch =
        !q ||
        `${u.name} ${u.role} ${u.divisionName || ''}`.toLowerCase().includes(q);
      const matchDiv =
        divisionFilter === 'ALL' || (u.divisionName || 'Produksi Umum') === divisionFilter;
      return matchSearch && matchDiv;
    });
  }, [classUsers, search, divisionFilter]);

  // Hierarchy groupings
  const hierarchyGroups = useMemo(() => {
    const pembina = filtered.filter((u) =>
      ['Super Admin', 'Admin', 'Guru Pengampu'].includes(u.role)
    );
    const inti = filtered.filter((u) =>
      ['Pimpinan Produksi', 'Sekretaris', 'Bendahara'].includes(u.role)
    );
    const sutradara = filtered.filter((u) =>
      ['Sutradara', 'Asisten Sutradara'].includes(u.role)
    );
    const pemeran = filtered.filter((u) => u.role === 'Pemeran');
    const assignedUids = new Set([
      ...pembina.map((u) => u.uid),
      ...inti.map((u) => u.uid),
      ...sutradara.map((u) => u.uid),
      ...pemeran.map((u) => u.uid),
    ]);
    const divGroups = TECHNICAL_DIVISIONS.map((div) => {
      const coordinators = filtered.filter((u) => u.role === div.coordinatorRole);
      const crew = filtered.filter((u) => u.role === div.memberRole);
      coordinators.forEach((u) => assignedUids.add(u.uid));
      crew.forEach((u) => assignedUids.add(u.uid));
      return { ...div, coordinators, crew };
    });
    const others = filtered.filter((u) => !assignedUids.has(u.uid));
    return { pembina, inti, sutradara, divGroups, pemeran, others };
  }, [filtered]);

  // Anti-screenshot listeners while Detail Modal is open
  useEffect(() => {
    if (!selectedMember) {
      setIsShieldBlurred(false);
      return;
    }

    const triggerShield = (reason?: string) => {
      setIsShieldBlurred(true);
      if (reason) {
        showToast(reason, 'warning');
      }
    };

    const handleBlur = () => setIsShieldBlurred(true);
    const handleVisibility = () => {
      if (document.hidden) setIsShieldBlurred(true);
    };
    const handleKey = (e: KeyboardEvent) => {
      const key = e.key || '';
      if (
        key === 'PrintScreen' ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && ['3', '4', '5', 's', 'S'].includes(key))
      ) {
        e.preventDefault();
        triggerShield('Tangkapan layar diblokir demi menjaga privasi foto anggota.');
      }
    };

    window.addEventListener('blur', handleBlur);
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('keyup', handleKey);
    window.addEventListener('keydown', handleKey);

    return () => {
      window.removeEventListener('blur', handleBlur);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('keyup', handleKey);
      window.removeEventListener('keydown', handleKey);
    };
  }, [selectedMember, showToast]);

  // Open Detail Modal & fetch on-demand PII for self or Guru/Admin
  const openMemberDetail = async (member: UserProfile) => {
    setSelectedMember(member);
    setIsShieldBlurred(false);
    setShowTempPassword(false);
    setEditName(member.name);
    setEditRole(member.role);
    setEditPhone(member.phone || '');
    setEditNis(member.nis || '');

    const isSelf = member.uid === user.uid;
    if (!isGuruAdmin && !isSelf) {
      setMemberDetail({ email: '', phone: '', nis: '', tempPassword: '', restricted: true });
      return;
    }

    setLoadingDetail(true);
    try {
      const detail = await fetchMemberPrivateDetail(member.uid, isGuruAdmin, isSelf);
      setMemberDetail(detail);
      setEditPhone(detail.phone || member.phone || '');
      setEditNis(detail.nis || member.nis || '');
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleSaveTroupe = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!troupeName.trim()) return;
    await saveSchoolClass({ ...activeClass, troupeName: troupeName.trim() });
    await recordAuditLog({
      user,
      action: 'UPDATE',
      targetType: 'classes',
      targetId: activeClass.id,
      details: `Memperbarui nama sanggar menjadi ${troupeName.trim()}`,
    });
    showToast('Nama sanggar / kelompok teater kelas diperbarui.', 'success');
    setEditingTroupe(false);
    await onRefreshClasses();
  };

  const handleTroupeLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingLogo(true);
    try {
      const compressed = await compressImageFile(file, 200000);
      await saveSchoolClass({ ...activeClass, troupeLogo: compressed });
      await recordAuditLog({
        user,
        action: 'UPDATE',
        targetType: 'classes',
        targetId: activeClass.id,
        details: 'Memperbarui logo sanggar teater',
      });
      showToast('Logo kelompok teater berhasil diperbarui.', 'success');
      await onRefreshClasses();
    } catch {
      showToast('Gagal mengunggah logo kelompok teater.', 'error');
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleDownloadLogo = async () => {
    if (!activeClass.troupeLogo) return;
    try {
      const res = await fetch(activeClass.troupeLogo);
      const blob = await res.blob();
      const safeName = (activeClass.troupeName || activeClass.name || 'logo-kerabat-kerja')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-');
      triggerDownload(blob, `${safeName}-logo.jpg`);
      showToast('Logo kelompok teater diunduh.', 'success');
    } catch {
      showToast('Gagal mengunduh logo kelompok.', 'error');
    }
  };

  const handleUploadMemberPhoto = async (
    target: UserProfile,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const isSelf = target.uid === user.uid;
    if (!isSelf && !isGuruAdmin) {
      showToast('Anda hanya dapat mengunggah foto profil milik sendiri.', 'warning');
      return;
    }

    setUploadingPhotoUid(target.uid);
    try {
      const compressed = await compressImageFile(file, 210000);
      if (isSelf) {
        await updateOwnUserProfile(user.uid, user.classId, { photoUrl: compressed });
        onUserUpdated({ photoUrl: compressed });
      } else {
        await adminUpdateMemberProfile(target, { photoUrl: compressed });
      }
      invalidateCache(`class_users_${activeClass.id}`);
      if (selectedMember?.uid === target.uid) {
        setSelectedMember((prev) => (prev ? { ...prev, photoUrl: compressed } : prev));
      }
      await recordAuditLog({
        user,
        action: 'UPDATE',
        targetType: 'users',
        targetId: target.uid,
        details: isSelf ? 'Mengunggah foto profil kerabat kerja' : `Memperbarui foto profil ${target.name}`,
      });
      showToast(
        isSelf ? 'Foto profil Anda berhasil diperbarui.' : `Foto ${target.name} berhasil diperbarui.`,
        'success'
      );
      await onRefreshClassUsers();
    } catch {
      showToast('Gagal mengunggah foto. Pastikan file berupa gambar JPG/PNG.', 'error');
    } finally {
      setUploadingPhotoUid(null);
    }
  };

  const handleSaveMemberChanges = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMember || !isGuruAdmin) return;
    if (!editName.trim()) {
      showToast('Nama lengkap tidak boleh kosong.', 'warning');
      return;
    }

    setSavingMember(true);
    try {
      const updated = await adminUpdateMemberProfile(selectedMember, {
        name: editName.trim(),
        role: editRole,
        phone: editPhone.trim(),
        nis: editNis.trim(),
        email: memberDetail.email || selectedMember.email,
      });
      setSelectedMember(updated);
      setMemberDetail((prev) => ({
        ...prev,
        phone: editPhone.trim(),
        nis: editNis.trim(),
      }));
      if (selectedMember.uid === user.uid) {
        onUserUpdated({
          name: updated.name,
          role: updated.role,
          divisionId: updated.divisionId,
          divisionName: updated.divisionName,
          phone: editPhone.trim(),
          nis: editNis.trim(),
        });
      }
      if (isTeacherOrAdmin(updated.role) && editPhone.trim()) {
        await saveTeacherContact(activeClass.id, {
          teacherId: updated.uid,
          teacherName: updated.name,
          teacherWhatsapp: editPhone.trim(),
        });
      }
      await recordAuditLog({
        user,
        action: 'UPDATE',
        targetType: 'users',
        targetId: selectedMember.uid,
        details: `Guru menyunting data ${updated.name} (${updated.role})`,
      });
      showToast(`Data ${updated.name} berhasil disimpan.`, 'success');
      await onRefreshClassUsers();
    } catch {
      showToast('Gagal menyimpan perubahan data anggota.', 'error');
    } finally {
      setSavingMember(false);
    }
  };

  const handleSendResetEmail = async () => {
    const targetEmail = memberDetail.email || selectedMember?.email || '';
    if (!targetEmail) {
      showToast('Email anggota tidak tersedia untuk reset kata sandi.', 'warning');
      return;
    }
    setSendingReset(true);
    try {
      await sendPasswordResetEmail(auth, targetEmail);
      await recordAuditLog({
        user,
        action: 'UPDATE',
        targetType: 'auth',
        targetId: selectedMember?.uid,
        details: `Mengirim email reset password ke ${targetEmail}`,
      });
      showToast(`Tautan reset kata sandi dikirim ke ${targetEmail}.`, 'success');
    } catch {
      showToast('Gagal mengirim tautan reset kata sandi. Coba lagi nanti.', 'error');
    } finally {
      setSendingReset(false);
    }
  };

  const handleCopyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`${label} disalin.`, 'success');
    } catch {
      showToast(`Gagal menyalin ${label.toLowerCase()}.`, 'warning');
    }
  };

  const handleManualRefresh = async () => {
    invalidateCache(`class_users_${activeClass.id}`);
    await onRefreshClassUsers();
    showToast('Daftar kerabat kerja disinkronkan.', 'info');
  };

  const renderHierarchyNode = (m: UserProfile) => {
    const isSelf = m.uid === user.uid;
    return (
      <button
        key={m.uid}
        type="button"
        onClick={() => openMemberDetail(m)}
        className="w-full text-left flex items-center gap-3 p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/90 hover:border-amber-500/70 transition min-h-[56px]"
      >
        <div
          className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 overflow-hidden shrink-0 flex items-center justify-center font-bold text-xs text-amber-600 dark:text-amber-400"
          onContextMenu={(e) => e.preventDefault()}
        >
          {m.photoUrl ? (
            <img
              src={m.photoUrl}
              alt={m.name}
              draggable={false}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover select-none pointer-events-none"
            />
          ) : (
            m.name.slice(0, 2).toUpperCase()
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
            {m.name}
            {isSelf && (
              <span className="ml-1.5 text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                · Anda
              </span>
            )}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {m.role} · {m.photoUrl ? 'Foto siap' : 'Belum ada foto'}
          </p>
        </div>
      </button>
    );
  };

  const selectedIsSelf = selectedMember?.uid === user.uid;
  const selectedCanUploadPhoto = Boolean(selectedMember && (selectedIsSelf || isGuruAdmin));

  return (
    <div className="space-y-5">
      {/* Multi-class horizontal switcher for Teachers/Admins */}
      {isGuruAdmin && allClasses.length > 1 && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {allClasses.map((cls) => {
            const active = cls.id === activeClass.id;
            return (
              <button
                key={cls.id}
                type="button"
                onClick={() => onSelectClass(cls.id)}
                className={`px-3 py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition border min-h-[40px] ${
                  active
                    ? 'bg-amber-500 text-slate-950 border-amber-500'
                    : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-amber-500/50'
                }`}
              >
                {cls.name}
              </button>
            );
          })}
        </div>
      )}

      {/* Troupe Identity & Quick Self-Photo Header */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          {activeClass.troupeLogo ? (
            <img
              src={activeClass.troupeLogo}
              alt={activeClass.troupeName || activeClass.name}
              referrerPolicy="no-referrer"
              className="w-16 h-16 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
            />
          ) : (
            <div className="w-16 h-16 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-600 dark:text-amber-400 font-bold text-lg shrink-0">
              {activeClass.name.replace('Kelas ', '')}
            </div>
          )}
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white truncate">
              {activeClass.troupeName || activeClass.name}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              {activeClass.name} · Kode{' '}
              <span className="font-mono font-bold text-amber-600 dark:text-amber-400">
                {activeClass.code}
              </span>{' '}
              · {classUsers.length} Kerabat Kerja · {photoFilledCount}/{classUsers.length} Foto Terisi
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <label className="cursor-pointer px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 min-h-[40px] transition">
            <Camera className="w-4 h-4" />
            <span>
              {uploadingPhotoUid === user.uid
                ? 'Mengompresi...'
                : user.photoUrl
                ? 'Ganti Foto Saya'
                : 'Unggah Foto Saya'}
            </span>
            <input
              type="file"
              accept="image/*"
              disabled={uploadingPhotoUid === user.uid}
              onChange={(e) => handleUploadMemberPhoto(user, e)}
              className="hidden"
            />
          </label>

          {activeClass.troupeLogo && (
            <button
              type="button"
              onClick={handleDownloadLogo}
              className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 min-h-[40px] transition"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Unduh Logo</span>
            </button>
          )}

          {canEditIdentity && (
            <>
              <label className="cursor-pointer px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 min-h-[40px] transition">
                <Upload className="w-3.5 h-3.5" />
                <span>{uploadingLogo ? 'Mengunggah...' : 'Ubah Logo'}</span>
                <input
                  type="file"
                  accept="image/*"
                  disabled={uploadingLogo}
                  onChange={handleTroupeLogo}
                  className="hidden"
                />
              </label>
              <button
                type="button"
                onClick={() => {
                  setTroupeName(activeClass.troupeName || '');
                  setEditingTroupe((v) => !v);
                }}
                className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 min-h-[40px] transition"
              >
                Ubah Nama Sanggar
              </button>
            </>
          )}
        </div>
      </div>

      {editingTroupe && (
        <form
          onSubmit={handleSaveTroupe}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-wrap gap-3"
        >
          <input
            value={troupeName}
            onChange={(e) => setTroupeName(e.target.value)}
            placeholder="Nama sanggar / kelompok produksi teater kelas"
            required
            className="flex-1 min-w-[220px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
          />
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold whitespace-nowrap shrink-0 min-h-[40px]"
          >
            Simpan
          </button>
        </form>
      )}

      {/* Search, Filter & View Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[260px]">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama, jabatan, atau divisi..."
              className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white min-h-[40px]"
            />
          </div>
          <select
            value={divisionFilter}
            onChange={(e) => setDivisionFilter(e.target.value)}
            className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white min-h-[40px]"
          >
            <option value="ALL">Semua Divisi</option>
            {divisions.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={handleManualRefresh}
            title="Sinkronkan daftar anggota"
            className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 min-h-[40px]"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Segarkan</span>
          </button>
        </div>

        {/* Segmented Mode Control */}
        <SegmentedTabs
          items={[
            { id: 'cards', label: 'Kartu Anggota' },
            { id: 'hierarchy', label: 'Bagan Hierarki' },
          ]}
          value={viewMode}
          onChange={setViewMode}
          fullWidthOnMobile={false}
        />
      </div>

      {/* Empty State */}
      {filtered.length === 0 ? (
        <EmptyState
          icon={Users}
          title="Tidak ada kerabat kerja yang cocok"
          description="Coba ubah kata kunci pencarian, filter divisi, atau pilih kelas lain."
        />
      ) : viewMode === 'cards' ? (
        /* VIEW 1: MEMBER CARDS GRID */
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((m) => {
            const isSelf = m.uid === user.uid;
            const canQuickUpload = isSelf || isGuruAdmin;
            const isUploading = uploadingPhotoUid === m.uid;

            return (
              <div
                key={m.uid}
                role="button"
                tabIndex={0}
                onClick={() => openMemberDetail(m)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    openMemberDetail(m);
                  }
                }}
                onContextMenu={(e) => e.preventDefault()}
                className="group rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 hover:border-amber-500/60 p-4 flex items-center gap-3.5 cursor-pointer transition text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
              >
                <div className="relative w-14 h-14 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 overflow-hidden shrink-0 flex items-center justify-center font-bold text-sm text-amber-600 dark:text-amber-400">
                  {m.photoUrl ? (
                    <img
                      src={m.photoUrl}
                      alt={m.name}
                      draggable={false}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover select-none pointer-events-none"
                    />
                  ) : (
                    m.name.slice(0, 2).toUpperCase()
                  )}
                </div>

                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="font-bold text-sm text-slate-900 dark:text-white truncate group-hover:text-amber-600 dark:group-hover:text-amber-400 transition">
                    {m.name}
                  </p>
                  <p className="text-xs font-semibold text-amber-600 dark:text-amber-400 truncate">
                    {m.role}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {m.divisionName || 'Produksi Umum'} ·{' '}
                    {m.photoUrl ? 'Foto terproteksi' : 'Belum ada foto'}
                    {isSelf ? ' · Profil Anda' : ''}
                  </p>
                </div>

                {canQuickUpload && (
                  <label
                    onClick={(e) => e.stopPropagation()}
                    title={isSelf ? 'Unggah foto profil Anda' : `Unggah foto ${m.name}`}
                    className="cursor-pointer p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-amber-500 hover:bg-amber-500/10 text-slate-500 dark:text-slate-300 hover:text-amber-600 dark:hover:text-amber-400 shrink-0 transition"
                  >
                    <Camera className="w-4 h-4" />
                    <input
                      type="file"
                      accept="image/*"
                      disabled={isUploading}
                      onChange={(e) => handleUploadMemberPhoto(m, e)}
                      className="hidden"
                    />
                  </label>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        /* VIEW 2: DIVISION HIERARCHY CHART */
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-5 sm:p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Bagan Hierarki Produksi Teater · {activeClass.name}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Klik nama anggota pada bagan untuk melihat rincian kontak, foto terproteksi, dan aksi pengelolaan
              </p>
            </div>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              {filtered.length} Anggota Ditampilkan
            </span>
          </div>

          {/* Tier 1: Pembina & Manajemen */}
          {hierarchyGroups.pembina.length > 0 && (
            <div>
              <div className="text-center mb-3">
                <p className="text-xs font-bold text-amber-600 dark:text-amber-400">
                  01. Pembina &amp; Pengampu Mata Pelajaran
                </p>
              </div>
              <div className="max-w-2xl mx-auto grid grid-cols-1 sm:grid-cols-2 gap-3">
                {hierarchyGroups.pembina.map(renderHierarchyNode)}
              </div>
              <div className="w-px h-6 bg-slate-300 dark:bg-slate-700 mx-auto mt-3" />
            </div>
          )}

          {/* Tier 2: Pengurus Inti */}
          {hierarchyGroups.inti.length > 0 && (
            <div>
              <div className="text-center mb-3">
                <p className="text-xs font-bold text-slate-800 dark:text-slate-200">
                  02. Pengurus Inti Produksi
                </p>
              </div>
              <div className="max-w-4xl mx-auto grid grid-cols-1 sm:grid-cols-3 gap-3">
                {hierarchyGroups.inti.map(renderHierarchyNode)}
              </div>
              <div className="w-px h-6 bg-slate-300 dark:bg-slate-700 mx-auto mt-3" />
            </div>
          )}

          {/* Tier 3: Penyutradaraan */}
          {hierarchyGroups.sutradara.length > 0 && (
            <div>
              <div className="text-center mb-3">
                <p className="text-xs font-bold text-slate-800 dark:text-slate-200">
                  03. Tim Penyutradaraan
                </p>
              </div>
              <div className="max-w-2xl mx-auto grid grid-cols-1 sm:grid-cols-2 gap-3">
                {hierarchyGroups.sutradara.map(renderHierarchyNode)}
              </div>
              <div className="w-px h-6 bg-slate-300 dark:bg-slate-700 mx-auto mt-3" />
            </div>
          )}

          {/* Tier 4: 6 Divisi Teknis */}
          <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
            <div className="text-center mb-4">
              <p className="text-xs font-bold text-slate-800 dark:text-slate-200">
                04. Koordinator &amp; Anggota Divisi Teknis
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
              {hierarchyGroups.divGroups
                .filter(
                  (d) =>
                    d.coordinators.length > 0 ||
                    d.crew.length > 0 ||
                    (!search.trim() && divisionFilter === 'ALL')
                )
                .map((div) => (
                  <div
                    key={div.id}
                    className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
                      <h4 className="text-xs font-bold text-slate-900 dark:text-white truncate">
                        {div.title}
                      </h4>
                      <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                        {div.coordinators.length + div.crew.length} org
                      </span>
                    </div>

                    {div.coordinators.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                          Koordinator
                        </p>
                        {div.coordinators.map(renderHierarchyNode)}
                      </div>
                    )}

                    {div.crew.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          Anggota Divisi
                        </p>
                        <div className="space-y-1.5">{div.crew.map(renderHierarchyNode)}</div>
                      </div>
                    )}

                    {div.coordinators.length === 0 && div.crew.length === 0 && (
                      <p className="text-xs text-slate-400 dark:text-slate-500 py-2">
                        Belum ada anggota terdaftar di divisi ini.
                      </p>
                    )}
                  </div>
                ))}
            </div>
          </div>

          {/* Tier 5: Pemeran */}
          {hierarchyGroups.pemeran.length > 0 && (
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold text-slate-800 dark:text-slate-200">
                  05. Pemeran &amp; Aktor Panggung
                </p>
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                  {hierarchyGroups.pemeran.length} Pemeran
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {hierarchyGroups.pemeran.map(renderHierarchyNode)}
              </div>
            </div>
          )}

          {/* Unassigned fallback */}
          {hierarchyGroups.others.length > 0 && (
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                Anggota Lainnya
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {hierarchyGroups.others.map(renderHierarchyNode)}
              </div>
            </div>
          )}
        </div>
      )}

      {/* DETAIL MODAL WITH ANTI-SCREENSHOT SHIELD & GURU ACTIONS */}
      {selectedMember && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => setSelectedMember(null)}
          onContextMenu={(e) => e.preventDefault()}
        >
          <div
            className="max-w-3xl w-full rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden shadow-2xl my-auto"
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
          >
            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-slate-900 dark:text-white truncate">
                  {selectedMember.name}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  {selectedMember.role} · {selectedMember.divisionName || 'Produksi Umum'} ·{' '}
                  {activeClass.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedMember(null)}
                aria-label="Tutup modal detail"
                className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
              {/* Left Column: Anti-Screenshot Protected Photo Frame + Upload */}
              <div className="md:col-span-5 space-y-3">
                <div
                  className="relative aspect-[4/5] w-full rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 flex items-center justify-center select-none"
                  onContextMenu={(e) => e.preventDefault()}
                >
                  {selectedMember.photoUrl ? (
                    <>
                      <img
                        src={selectedMember.photoUrl}
                        alt={selectedMember.name}
                        draggable={false}
                        referrerPolicy="no-referrer"
                        className={`w-full h-full object-cover select-none pointer-events-none transition duration-150 ${
                          isShieldBlurred ? 'blur-2xl scale-105' : ''
                        }`}
                      />
                      {/* Transparent protective interaction shield */}
                      <div
                        className="absolute inset-0 z-10 select-none"
                        onContextMenu={(e) => e.preventDefault()}
                        onDragStart={(e) => e.preventDefault()}
                      />
                      {/* Non-destructive diagonal privacy watermark */}
                      <div className="absolute inset-0 z-10 pointer-events-none flex flex-col justify-between p-3 opacity-25 overflow-hidden">
                        <p className="text-[10px] font-mono text-white drop-shadow -rotate-12 truncate">
                          {user.name} · SP-PPT SMPN 10
                        </p>
                        <p className="text-[10px] font-mono text-white drop-shadow -rotate-12 text-center truncate">
                          DOKUMEN INTERNAL · DILARANG UNDUH
                        </p>
                        <p className="text-[10px] font-mono text-white drop-shadow -rotate-12 text-right truncate">
                          {new Date().toLocaleDateString('id-ID')}
                        </p>
                      </div>
                    </>
                  ) : (
                    <div className="text-center p-6 space-y-2">
                      <div className="w-20 h-20 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-2xl font-bold text-amber-600 dark:text-amber-400 mx-auto">
                        {selectedMember.name.slice(0, 2).toUpperCase()}
                      </div>
                      <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Belum ada foto profil
                      </p>
                    </div>
                  )}

                  {/* Blur shield when window loses focus or PrintScreen intercepted */}
                  {isShieldBlurred && selectedMember.photoUrl && (
                    <div className="absolute inset-0 z-20 bg-slate-950/85 backdrop-blur-xl flex flex-col items-center justify-center p-5 text-center space-y-3">
                      <ShieldAlert className="w-8 h-8 text-amber-400" />
                      <p className="text-xs font-bold text-white">
                        Proteksi Anti-Screenshot Aktif
                      </p>
                      <p className="text-[11px] text-slate-300">
                        Foto dikaburkan otomatis saat jendela tidak aktif atau tangkapan layar terdeteksi.
                      </p>
                      <button
                        type="button"
                        onClick={() => setIsShieldBlurred(false)}
                        className="px-3.5 py-2 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold"
                      >
                        Lanjutkan Melihat
                      </button>
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1">
                    <Lock className="w-3.5 h-3.5 text-amber-500" />
                    Proteksi anti-screenshot &amp; non-unduh
                  </span>
                </div>

                {selectedCanUploadPhoto && (
                  <label className="w-full cursor-pointer px-4 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold flex items-center justify-center gap-2 min-h-[40px] transition">
                    <Camera className="w-4 h-4" />
                    <span>
                      {uploadingPhotoUid === selectedMember.uid
                        ? 'Mengompresi & Menyimpan...'
                        : selectedMember.photoUrl
                        ? 'Ganti Foto Anggota'
                        : 'Unggah Foto Anggota'}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      disabled={uploadingPhotoUid === selectedMember.uid}
                      onChange={(e) => handleUploadMemberPhoto(selectedMember, e)}
                      className="hidden"
                    />
                  </label>
                )}
              </div>

              {/* Right Column: Contact Info, NIS, Email & Guru Actions */}
              <div className="md:col-span-7 space-y-4">
                <div className="divide-y divide-slate-200 dark:divide-slate-800 border-y border-slate-200 dark:border-slate-800 text-xs">
                  <div className="py-2.5 flex items-center justify-between gap-3">
                    <span className="text-slate-500 dark:text-slate-400">ID Anggota</span>
                    <span className="font-mono text-slate-800 dark:text-slate-200 truncate max-w-[220px] tabular-nums">
                      {selectedMember.uid}
                    </span>
                  </div>

                  <div className="py-2.5 flex items-center justify-between gap-3">
                    <span className="text-slate-500 dark:text-slate-400">NIS / NIP</span>
                    {loadingDetail ? (
                      <span className="h-4 w-28 rounded bg-slate-200 dark:bg-slate-800 inline-block" />
                    ) : memberDetail.restricted ? (
                      <span className="text-slate-400 italic">Terbatas untuk pemilik &amp; guru</span>
                    ) : (
                      <span className="font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
                        {memberDetail.nis || '-'}
                      </span>
                    )}
                  </div>

                  <div className="py-2.5 flex items-center justify-between gap-3">
                    <span className="text-slate-500 dark:text-slate-400 inline-flex items-center gap-1.5">
                      <Mail className="w-3.5 h-3.5" /> Email Akun
                    </span>
                    {loadingDetail ? (
                      <span className="h-4 w-40 rounded bg-slate-200 dark:bg-slate-800 inline-block" />
                    ) : memberDetail.restricted ? (
                      <span className="text-slate-400 italic">Terbatas untuk pemilik &amp; guru</span>
                    ) : (
                      <span className="font-medium text-slate-900 dark:text-white truncate max-w-[240px]">
                        {memberDetail.email || '-'}
                      </span>
                    )}
                  </div>

                  <div className="py-2.5 flex items-center justify-between gap-3">
                    <span className="text-slate-500 dark:text-slate-400 inline-flex items-center gap-1.5">
                      <Phone className="w-3.5 h-3.5" /> Kontak WhatsApp
                    </span>
                    {loadingDetail ? (
                      <span className="h-4 w-32 rounded bg-slate-200 dark:bg-slate-800 inline-block" />
                    ) : memberDetail.restricted ? (
                      <span className="text-slate-400 italic">Terbatas untuk pemilik &amp; guru</span>
                    ) : memberDetail.phone ? (
                      <a
                        href={buildWhatsAppUrl(
                          memberDetail.phone,
                          `Halo ${selectedMember.name}, terkait produksi teater ${activeClass.troupeName || activeClass.name}.`
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 font-semibold text-emerald-600 dark:text-emerald-400 hover:underline tabular-nums"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        <span>{memberDetail.phone}</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    ) : (
                      <span className="text-slate-400">Belum dicantumkan</span>
                    )}
                  </div>
                </div>

                {/* Guru / Admin Management Panel */}
                {isGuruAdmin && (
                  <form onSubmit={handleSaveMemberChanges} className="space-y-3 pt-1">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-bold text-slate-900 dark:text-white inline-flex items-center gap-1.5">
                        <UserCheck className="w-4 h-4 text-amber-500" />
                        Aksi Guru &amp; Admin
                      </h4>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                          Nama Lengkap
                        </label>
                        <input
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          required
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                          Jabatan / Peran
                        </label>
                        <select
                          value={editRole}
                          onChange={(e) => setEditRole(e.target.value as UserRole)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                        >
                          {ALL_ROLES.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                          Nomor WhatsApp
                        </label>
                        <input
                          value={editPhone}
                          onChange={(e) => setEditPhone(e.target.value)}
                          placeholder="0812xxxxxxxx"
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white tabular-nums"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                          NIS / NIP
                        </label>
                        <input
                          value={editNis}
                          onChange={(e) => setEditNis(e.target.value)}
                          placeholder="Nomor Induk"
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white tabular-nums"
                        />
                      </div>
                    </div>

                    {memberDetail.tempPassword && (
                      <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Kata Sandi Sementara Tersimpan
                          </p>
                          <p className="font-mono font-bold text-slate-900 dark:text-white mt-0.5">
                            {showTempPassword ? memberDetail.tempPassword : '••••••••••••'}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setShowTempPassword((v) => !v)}
                            className="p-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                            title={showTempPassword ? 'Sembunyikan' : 'Tampilkan'}
                          >
                            {showTempPassword ? (
                              <EyeOff className="w-3.5 h-3.5" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleCopyText(memberDetail.tempPassword, 'Kata sandi sementara')
                            }
                            className="p-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                            title="Salin kata sandi"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="submit"
                        disabled={savingMember}
                        className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 min-h-[40px] transition disabled:opacity-60"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>{savingMember ? 'Menyimpan...' : 'Simpan Perubahan'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={sendingReset || !memberDetail.email}
                        onClick={handleSendResetEmail}
                        className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 min-h-[40px] transition disabled:opacity-50"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        <span>{sendingReset ? 'Mengirim...' : 'Kirim Reset Password'}</span>
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ==========================================
// 2. NOTULENSI RAPAT PRODUKSI
// ==========================================
export function NotulensiModule({ user, activeClass, classUsers }: AdminGovProps) {
  const { showToast } = useToast();
  const [items, setItems] = useState<NotulensiItem[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [startTime, setStartTime] = useState('14:00');
  const [endTime, setEndTime] = useState('15:30');
  const [location, setLocation] = useState('Ruang Kelas / Aula');
  const [agenda, setAgenda] = useState('');
  const [discussion, setDiscussion] = useState('');
  const [decisions, setDecisions] = useState('');
  const [attendees, setAttendees] = useState<string[]>([]);

  const canCreate = isLeaderOrTeacher(user.role);
  const load = async (force = false) =>
    setItems(await fetchClassCollection<NotulensiItem>('notulensi', activeClass.id, { forceRefresh: force }));

  useEffect(() => {
    load(false);
    return subscribeDataSync(['notulensi'], activeClass.id, () => {
      load(false);
    });
  }, [activeClass.id]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const id = makeId('not');
    const item: NotulensiItem = {
      id,
      classId: activeClass.id,
      title: title.trim(),
      date,
      startTime,
      endTime,
      location: location.trim(),
      agenda: agenda.trim(),
      discussion: discussion.trim(),
      decisions: decisions.trim(),
      attendees,
      createdBy: user.uid,
      creatorName: user.name,
      creatorRole: user.role,
      createdAt: new Date().toISOString(),
    };
    await saveClassDocument('notulensi', id, activeClass.id, item as unknown as Record<string, unknown>);
    await notifyUsers(
      classUsers.filter((u) => u.uid !== user.uid).map((u) => u.uid),
      activeClass.id,
      {
        title: `Notulen Baru: ${item.title}`,
        message: `Ringkasan rapat tanggal ${date} telah diterbitkan oleh ${user.name}.`,
        category: 'Pengumuman',
        link: 'notulensi',
      }
    );
    showToast('Notulen rapat disimpan.', 'success');
    setTitle('');
    setAgenda('');
    setDiscussion('');
    setDecisions('');
    setAttendees([]);
    setShowForm(false);
    load(true);
  };

  return (
    <div className="space-y-5">
      <SectionHeader
        eyebrow="Tata Kelola Rapat"
        title="Notulensi Rapat Produksi"
        subtitle="Catatan resmi agenda, pembahasan, daftar hadir & keputusan rapat"
        actions={
          <>
            <button
              type="button"
              onClick={() => window.print()}
              className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition"
            >
              <Printer className="w-3.5 h-3.5" /> Cetak PDF
            </button>
            {canCreate && (
              <button
                type="button"
                onClick={() => setShowForm((v) => !v)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition"
              >
                <Plus className="w-4 h-4" /> Buat Notulen
              </button>
            )}
          </>
        }
      />

      {showForm && (
        <form onSubmit={handleSubmit} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-5 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Judul Rapat"
              required
              className="lg:col-span-2 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
            <input
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Lokasi"
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
          </div>
          <textarea
            rows={2}
            value={agenda}
            onChange={(e) => setAgenda(e.target.value)}
            placeholder="Agenda rapat..."
            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
          />
          <textarea
            rows={3}
            value={discussion}
            onChange={(e) => setDiscussion(e.target.value)}
            placeholder="Isi pembahasan..."
            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
          />
          <textarea
            rows={2}
            value={decisions}
            onChange={(e) => setDecisions(e.target.value)}
            placeholder="Keputusan & tindak lanjut..."
            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
          />
          <div className="space-y-1">
            <p className="text-xs font-semibold">Peserta Hadir ({attendees.length} dipilih)</p>
            <div className="max-h-32 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 gap-1.5 p-2 rounded-lg border border-slate-200 dark:border-slate-800">
              {classUsers.map((u) => (
                <label key={u.uid} className="flex items-center gap-1.5 text-[11px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={attendees.includes(u.name)}
                    onChange={(e) =>
                      setAttendees((prev) =>
                        e.target.checked ? [...prev, u.name] : prev.filter((x) => x !== u.name)
                      )
                    }
                  />
                  <span className="truncate">{u.name}</span>
                </label>
              ))}
            </div>
          </div>
          <button type="submit" className="px-4 py-2 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold">
            Simpan Notulen
          </button>
        </form>
      )}

      <div className="space-y-4">
        {items.length === 0 ? (
          <EmptyState
            icon={FileText}
            title="Belum ada notulensi rapat"
            description="Mulai dokumentasikan agenda, pembahasan, dan keputusan rapat produksi kelas."
          />
        ) : (
          items.map((n) => (
            <div key={n.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-5 space-y-2">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-bold text-base text-slate-900 dark:text-white">{n.title}</h3>
                  <p className="text-xs text-slate-500 tabular-nums">
                    {n.date} ({n.startTime} - {n.endTime}) · {n.location} · Notulis: {n.creatorName}
                  </p>
                </div>
              {canCreate && (
                <button
                  onClick={async () => {
                    await deleteClassDocument('notulensi', n.id, activeClass.id);
                    setItems((prev) => prev.filter((x) => x.id !== n.id));
                  }}
                  className="text-rose-500 p-1"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
            {n.agenda && <p className="text-xs"><span className="font-semibold">Agenda:</span> {n.agenda}</p>}
            {n.discussion && <p className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-line">{n.discussion}</p>}
            {n.decisions && (
              <p className="text-xs text-emerald-600 dark:text-emerald-400 font-medium">
                Keputusan: {n.decisions}
              </p>
            )}
              <p className="text-[11px] text-slate-400 tabular-nums">Hadir ({n.attendees?.length || 0}): {n.attendees?.join(', ') || '-'}</p>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

// ==========================================
// 3. ARSIP DOKUMEN & GOOGLE DRIVE PRODUKSI
// ==========================================
export function DocumentModule({ user, activeClass }: AdminGovProps) {
  const { showToast } = useToast();
  const [docs, setDocs] = useState<DocumentItem[]>([]);
  const [driveSubs, setDriveSubs] = useState<Array<Record<string, unknown>>>([]);
  const [folders, setFolders] = useState<DriveFolderItem[]>(DEFAULT_DRIVE_FOLDERS);
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [category, setCategory] = useState<DocumentItem['category']>('Proposal');

  const canManage = isLeaderOrTeacher(user.role);

  const load = async (force = false) => {
    try {
      const [dList, sList, fList] = await Promise.all([
        fetchClassCollection<DocumentItem>('documents', activeClass.id, { forceRefresh: force }).catch(() => [] as DocumentItem[]),
        fetchClassCollection<Record<string, unknown> & { id: string; createdAt?: string }>('driveSubmissions', activeClass.id, { forceRefresh: force }).catch(() => []),
        fetchDriveFolders().catch(() => DEFAULT_DRIVE_FOLDERS),
      ]);
      setDocs(
        dList.map((d) => ({
          ...d,
          url: d.url || d.fileUrl || '',
          title: d.title || 'Dokumen Produksi',
          category: d.category || 'Lainnya',
          uploaderName: d.uploaderName || 'Anggota Tim',
        }))
      );
      setDriveSubs(sList);
      setFolders(fList);
    } catch {
      // handled per collection
    }
  };

  useEffect(() => {
    load(false);
    return subscribeDataSync(['documents', 'driveSubmissions'], activeClass.id, () => {
      load(false);
    });
  }, [activeClass.id]);

  return (
    <div className="space-y-6">
      <SectionHeader
        eyebrow="Arsip & Drive"
        title="Arsip Dokumen & Folder Google Drive"
        subtitle="Repositori link dokumen produksi tanpa membebani kuota penyimpanan"
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {folders.map((f) => (
          <div key={f.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="font-bold text-xs text-slate-900 dark:text-white truncate">{f.name}</p>
              <p className="text-[11px] text-slate-500 truncate">
                {f.division} · PIC: {f.picRole}
              </p>
            </div>
            {f.url ? (
              <a
                href={f.url}
                target="_blank"
                rel="noopener noreferrer"
                className="px-2.5 py-1.5 rounded-lg bg-amber-500 text-slate-950 text-[11px] font-bold shrink-0"
              >
                Buka
              </a>
            ) : (
              <span className="text-[11px] text-slate-400 shrink-0">Belum ditautkan</span>
            )}
          </div>
        ))}
      </div>

      {canManage && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!title.trim() || !url.trim()) return;
            const id = makeId('doc');
            await saveClassDocument('documents', id, activeClass.id, {
              id,
              classId: activeClass.id,
              title: title.trim(),
              url: url.trim(),
              category,
              uploadedBy: user.uid,
              uploaderName: user.name,
              createdAt: new Date().toISOString(),
            });
            setTitle('');
            setUrl('');
            showToast('Dokumen ditambahkan ke arsip.', 'success');
            load(true);
          }}
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4 grid grid-cols-1 sm:grid-cols-4 gap-3"
        >
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Judul Dokumen"
            required
            className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
          />
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as DocumentItem['category'])}
            className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
          >
            {[
              'Proposal',
              'Surat Izin',
              'Naskah Drama',
              'Naskah',
              'RAB',
              'LPJ',
              'Notulen Rapat',
              'Notulen',
              'Dokumentasi',
              'Foto/Video',
              'Laporan Keuangan',
              'Laporan Divisi',
              'Lainnya',
            ].map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="URL Google Drive / PDF"
            required
            className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
          />
          <button type="submit" className="px-4 py-2 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold">
            Tambah Dokumen
          </button>
        </form>
      )}

      <div className="space-y-2">
        {docs.length === 0 ? (
          <EmptyState
            icon={FolderOpen}
            title="Belum ada arsip dokumen"
            description={`Belum ada arsip dokumen untuk ${activeClass.name}.`}
          />
        ) : (
          docs.map((d) => {
            const href = d.url || d.fileUrl || '';
            return (
              <div key={d.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 flex items-center justify-between gap-3">
                <div>
                  <span className="text-[11px] font-bold text-amber-500">{d.category}</span>
                  <h4 className="font-semibold text-sm">{d.title}</h4>
                  <p className="text-[11px] text-slate-500">Oleh: {d.uploaderName}</p>
                </div>
                <div className="flex items-center gap-2">
                  {href && (
                    <a
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1"
                    >
                      Buka File <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                  {canManage && (
                    <button
                      onClick={async () => {
                        await deleteClassDocument('documents', d.id, activeClass.id);
                        setDocs((prev) => prev.filter((x) => x.id !== d.id));
                      }}
                      className="text-rose-500 p-1"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {driveSubs.length > 0 && (
        <div className="space-y-2 pt-2">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Setoran Link Google Drive ({driveSubs.length})
          </h3>
          {driveSubs.map((sub) => {
            const id = String(sub.id || '');
            const subTitle = String(sub.title || sub.taskTitle || sub.folderName || 'Setoran Drive');
            const subUrl = String(sub.fileUrl || sub.url || sub.link || '');
            const uploader = String(sub.uploaderName || sub.studentName || 'Siswa');
            const division = String(sub.division || sub.category || 'Drive');
            return (
              <div key={id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 flex items-center justify-between gap-3">
                <div>
                  <span className="text-[11px] font-bold text-emerald-500">{division}</span>
                  <h4 className="font-semibold text-sm">{subTitle}</h4>
                  <p className="text-[11px] text-slate-500">Oleh: {uploader}</p>
                </div>
                {subUrl && (
                  <a
                    href={subUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1 shrink-0"
                  >
                    Buka Drive <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ==========================================
// 4. ADUAN & ASPIRASI SISWA
// ==========================================
export function ComplaintModule({ user, activeClass, classUsers }: AdminGovProps) {
  const { showToast } = useToast();
  const [items, setItems] = useState<ComplaintItem[]>([]);
  const [teacherContact, setTeacherContact] = useState<TeacherContactConfig | null>(null);
  const [guruWaName, setGuruWaName] = useState(user.name);
  const [guruWaPhone, setGuruWaPhone] = useState(user.phone || '');
  const [savingGuruContact, setSavingGuruContact] = useState(false);

  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [lastSubmittedWaUrl, setLastSubmittedWaUrl] = useState('');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});

  const isTeacher = isTeacherOrAdmin(user.role);

  const load = async (force = false) => {
    try {
      const [list, contact] = await Promise.all([
        (isTeacher
          ? fetchClassCollection<ComplaintItem>('complaints', activeClass.id, { forceRefresh: force })
          : fetchStudentComplaints(user.uid, force)
        ).catch(() => [] as ComplaintItem[]),
        fetchTeacherContact(activeClass.id, force).catch(() => null),
      ]);
      setItems(
        list.map((c) => ({
          ...c,
          subject: c.subject || c.title || 'Laporan',
          message: c.message || c.description || '',
        }))
      );
      setTeacherContact(contact);
      if (contact) {
        setGuruWaName(contact.teacherName || user.name);
        setGuruWaPhone(contact.teacherWhatsapp || user.phone || '');
      } else if (isTeacher) {
        setGuruWaName(user.name);
        setGuruWaPhone(user.phone || '');
      }
    } catch {
      // handled per collection
    }
  };

  useEffect(() => {
    setLastSubmittedWaUrl('');
    load(false);
    return subscribeDataSync(['complaints', 'teacherContact'], activeClass.id, () => {
      load(false);
    });
  }, [activeClass.id, user.uid]);

  const handleSaveTeacherContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isTeacher || !guruWaPhone.trim()) {
      showToast('Masukkan nomor WhatsApp Guru Pengampu terlebih dahulu.', 'warning');
      return;
    }
    setSavingGuruContact(true);
    try {
      const saved = await saveTeacherContact(activeClass.id, {
        teacherId: user.uid,
        teacherName: guruWaName.trim() || user.name,
        teacherWhatsapp: guruWaPhone.trim(),
      });
      setTeacherContact(saved);
      showToast(`Kontak WhatsApp layanan ${activeClass.name} tersimpan & siap digunakan siswa.`, 'success');
    } catch {
      showToast('Gagal menyimpan kontak WhatsApp guru.', 'error');
    } finally {
      setSavingGuruContact(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject.trim() || !message.trim()) return;
    if (containsForbiddenWords(subject) || containsForbiddenWords(message)) {
      showToast('Gunakan bahasa yang santun dan konstruktif.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const id = makeId('cmp');
      const now = new Date().toISOString();
      const cleanSubject = subject.trim();
      const cleanMessage = message.trim();
      const item: ComplaintItem = {
        id,
        classId: activeClass.id,
        studentId: user.uid,
        studentName: isAnonymous ? 'Anonim' : user.name,
        subject: cleanSubject,
        message: cleanMessage,
        isAnonymous,
        status: 'OPEN',
        createdAt: now,
        updatedAt: now,
      };
      await saveClassDocument('complaints', id, activeClass.id, item as unknown as Record<string, unknown>);
      const teachers = classUsers.filter((u) => isTeacherOrAdmin(u.role));
      if (teachers.length > 0) {
        await notifyUsers(
          teachers.map((t) => t.uid),
          activeClass.id,
          {
            title: `Aduan Baru: ${item.subject}`,
            message: `${item.studentName} mengirim aspirasi/kendala produksi.`,
            category: 'Urgent',
            link: 'aduan',
          }
        );
      }

      const waUrl = buildTeacherComplaintWaUrl({
        teacherWhatsapp: teacherContact?.teacherWhatsapp,
        teacherName: teacherContact?.teacherName,
        className: activeClass.name,
        troupeName: activeClass.troupeName,
        reporterName: user.name,
        isAnonymous,
        subject: cleanSubject,
        message: cleanMessage,
      });

      setLastSubmittedWaUrl(waUrl);
      openExternalLinkSafely(waUrl);
      showToast(
        teacherContact?.teacherWhatsapp
          ? `Aduan tersimpan! Mengarahkan ke WhatsApp ${teacherContact.teacherName || 'Guru Pengampu'}...`
          : 'Aduan tersimpan! Membuka WhatsApp untuk menghubungi Guru Pengampu...',
        'success'
      );
      setSubject('');
      setMessage('');
      await load(true);
    } catch {
      showToast('Gagal menyimpan aduan. Coba beberapa saat lagi.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReply = async (item: ComplaintItem, nextStatus: ComplaintItem['status']) => {
    const reply = (replyDrafts[item.id] ?? item.teacherResponse ?? '').trim();
    const updated: ComplaintItem = {
      ...item,
      status: nextStatus,
      teacherResponse: reply,
      respondedBy: user.name,
      respondedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await saveClassDocument('complaints', item.id, activeClass.id, updated as unknown as Record<string, unknown>);
    await notifyUsers([item.studentId], activeClass.id, {
      title: `Tanggapan Guru: ${item.subject}`,
      message: reply || `Status laporan Anda diperbarui menjadi ${nextStatus}.`,
      category: 'Feedback',
      link: 'aduan',
    });
    showToast('Tanggapan dikirim.', 'success');
    load(true);
  };

  const directChatUrl = buildWhatsAppUrl(
    teacherContact?.teacherWhatsapp,
    `Halo ${teacherContact?.teacherName ? `Bapak/Ibu ${teacherContact.teacherName}` : 'Bapak/Ibu Guru Pengampu'}, saya ${user.name} dari ${activeClass.name} ingin berkonsultasi terkait produksi teater.`
  );

  return (
    <div className="space-y-5">
      <SectionHeader
        eyebrow="Layanan Bimbingan"
        title="Aduan, Aspirasi & Hubungi Guru"
        subtitle={`Laporan disimpan aman lalu langsung diarahkan ke WhatsApp resmi Guru Pengampu ${activeClass.name}`}
        actions={
          !isTeacher ? (
            <a
              href={directChatUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3.5 py-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 min-h-[40px] transition"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>Chat Langsung WhatsApp Guru</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          ) : undefined
        }
      />

      {/* Teacher Service Contact Strip / Config */}
      {isTeacher ? (
        <form
          onSubmit={handleSaveTeacherContact}
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                Kontak WhatsApp Resmi Guru Layanan ({activeClass.name})
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Nomor ini disinkronkan agar setiap aduan siswa di kelas aktif langsung mengarah ke WhatsApp Anda
              </p>
            </div>
            {user.phone && guruWaPhone !== user.phone && (
              <button
                type="button"
                onClick={() => {
                  setGuruWaName(user.name);
                  setGuruWaPhone(user.phone || '');
                }}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0"
              >
                Pakai Nomor Profil Saya ({user.phone})
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              value={guruWaName}
              onChange={(e) => setGuruWaName(e.target.value)}
              placeholder="Nama Guru Pengampu"
              required
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
            />
            <input
              value={guruWaPhone}
              onChange={(e) => setGuruWaPhone(e.target.value)}
              placeholder="Nomor WhatsApp Guru (08...)"
              required
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white tabular-nums"
            />
            <button
              type="submit"
              disabled={savingGuruContact}
              className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold whitespace-nowrap shrink-0 min-h-[40px] transition disabled:opacity-60"
            >
              {savingGuruContact ? 'Menyimpan...' : 'Simpan Kontak Layanan WA'}
            </button>
          </div>
        </form>
      ) : (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
              <Phone className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                {teacherContact?.teacherName || 'Guru Pengampu'} · {activeClass.name}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                {teacherContact?.teacherWhatsapp
                  ? `WhatsApp Layanan Resmi: ${teacherContact.teacherWhatsapp}`
                  : 'Nomor WA khusus kelas belum disetel guru (tetap dapat diarahkan lewat WhatsApp)'}
              </p>
            </div>
          </div>
          <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold">
            {teacherContact?.teacherWhatsapp ? 'Siap terhubung otomatis' : 'Mode pilih kontak WA'}
          </span>
        </div>
      )}

      {!isTeacher && (
        <form onSubmit={handleSubmit} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-5 space-y-3">
          <input
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Subjek / Topik Kendala"
            required
            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
          />
          <textarea
            rows={3}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Ceritakan kendala tim, pembagian tugas, atau masukan dengan jelas..."
            required
            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
              <input type="checkbox" checked={isAnonymous} onChange={(e) => setIsAnonymous(e.target.checked)} />
              <span>Kirim sebagai Anonim (Identitas disembunyikan)</span>
            </label>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 min-h-[40px] transition disabled:opacity-60"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{submitting ? 'Menyimpan & Membuka WA...' : 'Kirim & Hubungi Guru via WhatsApp'}</span>
            </button>
          </div>

          {lastSubmittedWaUrl && (
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                Laporan tersimpan. Jika WhatsApp belum terbuka otomatis, klik tombol di kanan:
              </span>
              <a
                href={lastSubmittedWaUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Lanjutkan ke WhatsApp Guru</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          )}
        </form>
      )}

      <div className="space-y-3">
        {items.length === 0 ? (
          <EmptyState
            icon={MessageSquare}
            title="Belum ada aduan atau aspirasi"
            description="Catatan aspirasi dan konsultasi produksi siswa akan tampil di sini."
          />
        ) : (
          items.map((item) => (
          <div key={item.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-5 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  {item.category && (
                    <span className="text-[10px] font-bold uppercase text-amber-600 dark:text-amber-400">
                      {item.category}
                    </span>
                  )}
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                    {item.subject || item.title || 'Laporan'}
                  </h3>
                </div>
                <p className="text-[11px] text-slate-500">
                  Pelapor: {item.studentName || 'Siswa'} · Status: <span className="font-bold text-amber-500">{item.status}</span>
                </p>
              </div>
            </div>
            <p className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-line">
              {item.message || item.description || ''}
            </p>
            {item.evidenceUrl && (
              <a
                href={item.evidenceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline"
              >
                Lihat Lampiran Bukti <ExternalLink className="w-3 h-3" />
              </a>
            )}
            {item.teacherResponse && (
              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-xs">
                <p className="font-bold text-emerald-600 dark:text-emerald-400">Respon {item.respondedBy || 'Guru'}:</p>
                <p className="mt-1">{item.teacherResponse}</p>
              </div>
            )}
            {isTeacher && (
              <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <input
                  value={replyDrafts[item.id] ?? ''}
                  onChange={(e) => setReplyDrafts((p) => ({ ...p, [item.id]: e.target.value }))}
                  placeholder="Tulis tanggapan resmi guru..."
                  className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
                <button
                  onClick={() => handleReply(item, 'IN_PROGRESS')}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold"
                >
                  Proses
                </button>
                <button
                  onClick={() => handleReply(item, 'RESOLVED')}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold"
                >
                  Selesai
                </button>
              </div>
            )}
          </div>
          ))
        )}
      </div>
    </div>
  );
}

// ==========================================
// 5. KALENDER AKTIVITAS TERPADU
// ==========================================
export function ActivityCalendarModule({ activeClass }: AdminGovProps) {
  const [events, setEvents] = useState<Array<{ date: string; type: string; title: string; detail: string }>>([]);

  useEffect(() => {
    const loadEvents = async () => {
      try {
        const [sch, dl, bk] = await Promise.all([
          fetchClassCollection<ScheduleItem>('schedules', activeClass.id).catch(() => [] as ScheduleItem[]),
          fetchClassCollection<DeadlineItem>('deadlines', activeClass.id).catch(() => [] as DeadlineItem[]),
          fetchClassCollection<BookingItem>('bookings', activeClass.id).catch(() => [] as BookingItem[]),
        ]);
        const merged = [
          ...sch.map((s) => ({ date: (s.startAt || '').slice(0, 10), type: 'Agenda', title: s.title, detail: `${s.type} · ${s.location}` })),
          ...dl.map((d) => ({ date: (d.dueDate || '').slice(0, 10), type: 'Deadline', title: d.title, detail: `Tahap ${d.stage} · ${d.priority}` })),
          ...bk.map((b) => ({ date: b.date || '', type: 'Booking', title: b.equipmentName, detail: `${b.bookerName} · ${b.startTime}-${b.endTime}` })),
        ].sort((a, b) => a.date.localeCompare(b.date));
        setEvents(merged);
      } catch {
        // handled per collection
      }
    };
    loadEvents();
    return subscribeDataSync(['schedules', 'deadlines', 'bookings'], activeClass.id, loadEvents);
  }, [activeClass.id]);

  return (
    <div className="space-y-5">
      <SectionHeader
        eyebrow="Jadwal Terpadu"
        title="Kalender Aktivitas Terpadu"
        subtitle={`Gabungan jadwal latihan, deadline tugas, dan peminjaman alat ${activeClass.name}`}
      />
      <div className="space-y-2.5">
        {events.length === 0 ? (
          <EmptyState
            icon={Calendar}
            title="Belum ada agenda terjadwal"
            description="Jadwal latihan, deadline tugas, dan peminjaman alat produksi akan otomatis tergabung di sini."
          />
        ) : (
          events.map((ev, i) => (
            <div key={i} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 flex items-center justify-between gap-4">
              <div>
                <p className="text-[11px] font-bold text-amber-500 tabular-nums">
                  {ev.date} · {ev.type}
                </p>
                <p className="font-bold text-sm text-slate-900 dark:text-white">{ev.title}</p>
                <p className="text-xs text-slate-500">{ev.detail}</p>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

// ==========================================
// 6. LOG AKTIVITAS (AUDIT TRAIL)
// ==========================================
export function ActivityLogModule({ user }: AdminGovProps) {
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [filter, setFilter] = useState('ALL');

  const load = async (force = false) => setLogs(await fetchAuditLogs(user, force));
  useEffect(() => {
    load(false);
    return subscribeDataSync(['auditLogs'], user.classId, () => {
      load(false);
    });
  }, [user.uid, user.classId]);

  const visible = logs.filter((l) => filter === 'ALL' || l.action === filter);

  return (
    <div className="space-y-5">
      <SectionHeader
        eyebrow="Audit Keamanan"
        title="Log Aktivitas & Audit Trail"
        subtitle="Rekam jejak operasi penting untuk akuntabilitas penilaian dan keuangan"
        actions={
          <>
            <select
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
            >
              <option value="ALL">Semua Aksi</option>
              {['LOGIN', 'CREATE', 'UPDATE', 'DELETE', 'ASSESS', 'SUBMIT'].map((a) => (
                <option key={a}>{a}</option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => load(true)}
              className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Refresh
            </button>
          </>
        }
      />

      {visible.length === 0 ? (
        <EmptyState
          icon={Activity}
          title="Belum ada log aktivitas"
          description="Operasi penting sistem seperti pengumpulan tugas dan penilaian 360° akan tercatat di sini."
        />
      ) : (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 divide-y divide-slate-100 dark:divide-slate-800">
          {visible.map((l) => (
            <div key={l.id} className="p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <span className="font-bold text-amber-500 mr-2">[{l.action}]</span>
                <span className="font-semibold text-slate-900 dark:text-white">{l.userName}</span>
                <span className="text-slate-500"> ({l.role}) · {l.targetType} — {l.details}</span>
              </div>
              <span className="text-[11px] text-slate-400 tabular-nums">{l.timestamp.replace('T', ' ').slice(0, 19)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ==========================================
// 7. BACKUP & RESTORE TERVERIFIKASI (SHA-256, AES-GCM & AUTO-SNAPSHOT LOKAL)
// ==========================================
export function BackupModule({ user, activeClass, allClasses, classUsers }: AdminGovProps) {
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);
  const [scope, setScope] = useState<'SINGLE_CLASS' | 'ALL_CLASSES'>('ALL_CLASSES');
  const [exportPassword, setExportPassword] = useState('');
  const [snapshots, setSnapshots] = useState<LocalSafetySnapshot[]>(() => listLocalSafetySnapshots());

  // Restore verification states
  const [pendingRawFileText, setPendingRawFileText] = useState<string>('');
  const [pendingFileName, setPendingFileName] = useState<string>('');
  const [restorePassword, setRestorePassword] = useState('');
  const [inspected, setInspected] = useState<InspectedBackupResult | null>(null);

  const isAdmin = ['Super Admin', 'Admin'].includes(user.role);

  const handleExport = async () => {
    setBusy(true);
    try {
      const effectiveScope = isAdmin ? scope : 'SINGLE_CLASS';
      const pkg = await createVerifiedBackupPackage({
        user,
        scope: effectiveScope,
        activeClass,
        allClasses,
        classUsers,
        encryptionPassword: exportPassword,
      });
      const label = effectiveScope === 'ALL_CLASSES' ? 'SEMUA_KELAS' : activeClass.code;
      const encTag = pkg.manifest.encrypted ? '_ENC' : '';
      exportJSON(
        `Backup_SPPPT_${label}${encTag}_${new Date().toISOString().slice(0, 10)}`,
        pkg
      );
      if (pkg.manifest.sourceMode === 'CACHE_AND_QUEUE_FALLBACK') {
        showToast(
          `Kuota Firestore penuh — backup darurat (${pkg.manifest.totalDocuments} dok dari cache & antrean) berhasil diunduh!`,
          'warning'
        );
      } else {
        showToast(
          `Backup terverifikasi SHA-256 (${pkg.manifest.totalDocuments} dok, ${pkg.manifest.classNames.length} kelas) berhasil diunduh.`,
          'success'
        );
      }
      setExportPassword('');
    } catch (err) {
      showToast(`Gagal membuat backup: ${err instanceof Error ? err.message : 'Coba lagi'}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSnapshotNow = async () => {
    setBusy(true);
    try {
      const snap = await captureLocalSafetySnapshot({
        user,
        activeClass,
        classUsers,
        force: true,
      });
      setSnapshots(listLocalSafetySnapshots());
      if (snap) {
        showToast(`Snapshot lokal aman (${snap.totalDocuments} dokumen) disimpan.`, 'success');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSelectRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const text = await file.text();
      setPendingRawFileText(text);
      setPendingFileName(file.name);
      setRestorePassword('');
      const res = await inspectAndVerifyBackup(text);
      setInspected(res);
      if (!res.valid && !res.needsPassword) {
        showToast(res.errorMessage || 'File backup tidak valid atau korup.', 'error');
      }
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  };

  const handleVerifyEncryptedRestore = async () => {
    if (!pendingRawFileText) return;
    setBusy(true);
    try {
      const res = await inspectAndVerifyBackup(pendingRawFileText, restorePassword);
      setInspected(res);
      if (!res.valid) {
        showToast(res.errorMessage || 'Kata sandi salah atau checksum tidak cocok.', 'error');
      } else {
        showToast('Dekripsi & verifikasi integritas SHA-256 berhasil!', 'success');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleExecuteRestore = async () => {
    if (!inspected || !inspected.valid) return;
    setBusy(true);
    try {
      const res = await executeVerifiedRestore(inspected, activeClass.id);
      if (res.queuedDueToQuota > 0) {
        showToast(
          `${res.restoredDocs} dokumen dipulihkan, ${res.queuedDueToQuota} dokumen ditahan di antrean kuota sampai reset.`,
          'warning'
        );
      } else {
        showToast(`Berhasil memulihkan ${res.restoredDocs} dokumen secara terverifikasi.`, 'success');
      }
      setInspected(null);
      setPendingRawFileText('');
      setPendingFileName('');
      setRestorePassword('');
    } catch (err) {
      showToast(`Gagal memulihkan data: ${err instanceof Error ? err.message : 'Coba lagi'}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreSnapshot = async (snap: LocalSafetySnapshot) => {
    setBusy(true);
    try {
      const check = await inspectAndVerifyBackup(JSON.stringify(snap.packageData));
      if (!check.valid) {
        showToast('Snapshot lokal rusak.', 'error');
        return;
      }
      const res = await executeVerifiedRestore(check, snap.classId);
      showToast(
        res.queuedDueToQuota > 0
          ? `Snapshot dipulihkan (${res.restoredDocs} langsung, ${res.queuedDueToQuota} masuk antrean tahan kuota).`
          : `Snapshot lokal berhasil dipulihkan (${res.restoredDocs} dokumen).`,
        res.queuedDueToQuota > 0 ? 'warning' : 'success'
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <SectionHeader
        eyebrow="Keamanan Data"
        title="Backup & Restore Data Proyek Terjamin Keamanannya"
        subtitle="Sistem Penilaian Proyek Produksi Teater (SP-PPT) · Dilengkapi checksum SHA-256, enkripsi AES-256-GCM opsional, & snapshot lokal otomatis"
      />

      {/* Export Verified Backup */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-500" />
              <span>Ekspor Cadangan Terverifikasi</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Mengamankan seluruh koleksi operasional, konfigurasi penilaian, direktori pengguna, dan antrean sinkronisasi yang sedang ditahan.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
              Cakupan Data Cadangan
            </label>
            <select
              value={isAdmin ? scope : 'SINGLE_CLASS'}
              disabled={!isAdmin}
              onChange={(e) => setScope(e.target.value as 'SINGLE_CLASS' | 'ALL_CLASSES')}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            >
              {isAdmin && (
                <option value="ALL_CLASSES">
                  Seluruh Proyek ({allClasses.length} Kelas + Direktori + Konfigurasi)
                </option>
              )}
              <option value="SINGLE_CLASS">Kelas Aktif Saja ({activeClass.name})</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
              Kata Sandi Enkripsi AES-256 (Opsional)
            </label>
            <div className="relative">
              <Lock className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                value={exportPassword}
                onChange={(e) => setExportPassword(e.target.value)}
                placeholder="Kosongkan jika tanpa password"
                className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            disabled={busy}
            onClick={handleExport}
            className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 text-xs font-bold inline-flex items-center gap-2 transition"
          >
            <Download className="w-4 h-4" />
            <span>{busy ? 'Menyiapkan Cadangan...' : 'Unduh Backup Terverifikasi'}</span>
          </button>

          <label className="cursor-pointer px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-2">
            <Upload className="w-4 h-4" />
            <span>Pilih File Restore (.json)</span>
            <input type="file" accept="application/json,.json" onChange={handleSelectRestoreFile} className="hidden" />
          </label>
        </div>

        {/* Restore Inspection & Integrity Verification Panel */}
        {inspected && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/70 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs">
                <p className="font-bold text-slate-900 dark:text-white">
                  Pratinjau Restore: {pendingFileName}
                </p>
                {inspected.manifest && (
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {inspected.manifest.appName} · {inspected.manifest.totalDocuments} dokumen · Diekspor{' '}
                    {inspected.manifest.exportedAt.replace('T', ' ').slice(0, 19)} oleh {inspected.manifest.exportedBy}
                  </p>
                )}
              </div>
              <span
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                  inspected.integrityStatus === 'VERIFIED'
                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                    : inspected.integrityStatus === 'LEGACY_NO_CHECKSUM'
                    ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                    : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                }`}
              >
                {inspected.integrityStatus === 'VERIFIED'
                  ? 'Checksum SHA-256 Valid'
                  : inspected.integrityStatus === 'LEGACY_NO_CHECKSUM'
                  ? 'Format Backup Lama'
                  : 'Integritas Gagal'}
              </span>
            </div>

            {inspected.needsPassword && (
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="password"
                  value={restorePassword}
                  onChange={(e) => setRestorePassword(e.target.value)}
                  placeholder="Masukkan kata sandi enkripsi backup..."
                  className="flex-1 min-w-[200px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
                <button
                  type="button"
                  disabled={busy || !restorePassword.trim()}
                  onClick={handleVerifyEncryptedRestore}
                  className="px-3.5 py-2 rounded-lg bg-blue-600 text-white text-xs font-bold disabled:opacity-50"
                >
                  Dekripsi &amp; Verifikasi
                </button>
              </div>
            )}

            {inspected.errorMessage && (
              <p className="text-xs text-rose-600 dark:text-rose-400 font-medium">{inspected.errorMessage}</p>
            )}

            <div className="flex items-center gap-2">
              {inspected.valid && !inspected.needsPassword && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleExecuteRestore}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Pulihkan Data Sekarang</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setInspected(null);
                  setPendingRawFileText('');
                  setPendingFileName('');
                  setRestorePassword('');
                }}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold"
              >
                Batal
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Automatic Rolling Local Safety Snapshots */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
              <Database className="w-4 h-4 text-amber-500" />
              <span>Auto-Snapshot Keamanan Lokal ({snapshots.length}/4)</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Tersimpan otomatis setiap 15 menit &amp; saat kuota penuh tanpa memakai kuota baca Firestore.
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={handleSnapshotNow}
            className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
            <span>Buat Snapshot Sekarang</span>
          </button>
        </div>

        {snapshots.length === 0 ? (
          <p className="text-xs text-slate-500 py-4 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
            Belum ada snapshot lokal. Klik Buat Snapshot Sekarang untuk menyimpan cadangan instan di peramban ini.
          </p>
        ) : (
          <div className="space-y-2.5">
            {snapshots.map((snap) => (
              <div
                key={snap.id}
                className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-bold text-slate-900 dark:text-white">
                    {snap.className} · {snap.totalDocuments} Dokumen
                    {snap.pendingCount > 0 ? ` (+${snap.pendingCount} Antrean)` : ''}
                  </p>
                  <p className="text-[11px] text-slate-500 font-mono truncate">
                    {snap.createdAt.replace('T', ' ').slice(0, 19)} · SHA256: {snap.checksumSha256.slice(0, 14)}...
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      exportJSON(`Snapshot_${snap.classCode}_${snap.createdAt.slice(0, 10)}`, snap.packageData);
                      showToast('Snapshot lokal diunduh sebagai JSON.', 'success');
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-semibold"
                  >
                    Unduh
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleRestoreSnapshot(snap)}
                    className="px-2.5 py-1.5 rounded-lg bg-amber-500 text-slate-950 text-[11px] font-bold"
                  >
                    Pulihkan
                  </button>
                  <button
                    type="button"
                    onClick={() => setSnapshots(deleteLocalSafetySnapshot(snap.id))}
                    className="p-1.5 text-rose-500 hover:bg-rose-500/10 rounded-lg"
                    title="Hapus snapshot"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ==========================================
// 8. KELOLA 12 KELAS (IX-A s/d IX-L)
// ==========================================
export function ManageClassModule({ user, activeClass, allClasses, onRefreshClasses, onSelectClass, onUserUpdated }: AdminGovProps) {
  const { showToast } = useToast();
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [troupeName, setTroupeName] = useState('');
  const [seeding, setSeeding] = useState(false);

  const isBootstrapTeacher = Boolean(BOOTSTRAP_TEACHERS[(user.email || '').toLowerCase()]);

  const handleSeedOrSync = async () => {
    setSeeding(true);
    try {
      if (isBootstrapTeacher || user.role === 'Guru Pengampu') {
        const res = await reconcileTeacherClasses(
          user.uid,
          user.email || '',
          user.classId,
          user.classIds
        );
        await syncTeacherClassLinks(user.uid, res.classIds);
        onUserUpdated({ classId: res.classId, classIds: res.classIds });
        await onRefreshClasses();
        showToast(
          `${res.classIds.length} kelas binaan (9A–9F) yang sudah ada berhasil disinkronkan!`,
          'success'
        );
      } else {
        const added = await seedInitialClassesIfNeeded(user.uid);
        await onRefreshClasses();
        showToast(added > 0 ? `${added} kelas berhasil diinisialisasi ke Firestore!` : 'Seluruh 12 kelas sudah tersedia.', 'success');
      }
    } finally {
      setSeeding(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !code.trim()) return;
    const id = `cls-${code.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
    const now = new Date().toISOString();
    await saveSchoolClass({
      id,
      name: name.trim(),
      code: code.trim().toUpperCase(),
      troupeName: troupeName.trim() || name.trim(),
      teacherId: user.uid,
      academicYear: '2025/2026',
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    if (user.role === 'Guru Pengampu') {
      const nextIds = Array.from(new Set([...(user.classIds || []), id]));
      await syncTeacherClassLinks(user.uid, nextIds);
      onUserUpdated({ classIds: nextIds });
    }
    setName('');
    setCode('');
    setTroupeName('');
    await onRefreshClasses();
    showToast('Kelas baru berhasil ditambahkan dan diintegrasikan.', 'success');
  };

  return (
    <div className="space-y-5">
      <SectionHeader
        eyebrow="Struktur Sekolah"
        title="Manajemen Kelas IX (SMPN 10 Samarinda)"
        subtitle={
          isBootstrapTeacher
            ? 'Terintegrasi dengan kelas 9A–9F yang sudah ada di Firestore beserta kode registrasi siswa'
            : 'Kelola hingga 12 kelas paralel (~400 siswa) dengan kode registrasi unik'
        }
        actions={
          <button
            type="button"
            disabled={seeding}
            onClick={handleSeedOrSync}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold whitespace-nowrap shrink-0 transition disabled:opacity-60"
          >
            {seeding
              ? 'Menyinkronkan...'
              : isBootstrapTeacher || user.role === 'Guru Pengampu'
              ? 'Sinkronkan Kelas Binaan (9A–9F)'
              : 'Inisialisasi 12 Kelas (IX-A s/d IX-L)'}
          </button>
        }
      />

      <form onSubmit={handleCreate} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4 grid grid-cols-1 sm:grid-cols-4 gap-3">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Nama Kelas (cth: Kelas IX-M)"
          required
          className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
        />
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="Kode Registrasi (cth: TEATER9M)"
          required
          className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs uppercase font-mono"
        />
        <input
          value={troupeName}
          onChange={(e) => setTroupeName(e.target.value)}
          placeholder="Nama Sanggar Kelas"
          className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
        />
        <button type="submit" className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 text-xs font-bold">
          Tambah Kelas
        </button>
      </form>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {allClasses.map((cls) => (
          <div
            key={cls.id}
            className={`rounded-2xl border p-4 flex items-center justify-between gap-3 ${
              cls.id === activeClass.id
                ? 'border-amber-500 bg-amber-500/10'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75'
            }`}
          >
            <div>
              <h3 className="font-bold text-sm">{cls.name}</h3>
              <p className="text-xs text-slate-500">{cls.troupeName}</p>
              <p className="text-[11px] font-mono font-bold text-amber-500 mt-1">Kode: {cls.code}</p>
            </div>
            <button
              onClick={() => onSelectClass(cls.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
                cls.id === activeClass.id
                  ? 'bg-amber-500 text-slate-950'
                  : 'border border-slate-300 dark:border-slate-700'
              }`}
            >
              {cls.id === activeClass.id ? 'Aktif' : 'Pilih'}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

// ==========================================
// 9. KELOLA SISWA & ADMIN PANEL (18 ROLES & 400 USERS)
// ==========================================
export function ManageUsersModule({
  user,
  activeClass,
  classUsers,
  allClasses,
  onRefreshClassUsers,
  mode = 'students',
}: AdminGovProps & { mode?: 'students' | 'admin' | 'debug' }) {
  const { showToast } = useToast();
  const [users, setUsers] = useState<UserProfile[]>(classUsers);
  const [scopeAll, setScopeAll] = useState(mode === 'admin');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);

  const isSuperOrAdmin = ['Super Admin', 'Admin'].includes(user.role);

  const load = async (force = false) => {
    setLoading(true);
    try {
      if (scopeAll && isSuperOrAdmin) {
        setUsers(await fetchAllUsersForAdmin(force));
      } else {
        await onRefreshClassUsers();
        setUsers(classUsers);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!scopeAll) setUsers(classUsers);
  }, [classUsers, scopeAll]);

  const handleChangeRole = async (target: UserProfile, newRole: UserRole) => {
    await adminUpdateUserRoleAndClass(target, newRole, target.classId);
    setUsers((prev) => prev.map((u) => (u.uid === target.uid ? { ...u, role: newRole } : u)));
    showToast(`Peran ${target.name} diubah ke ${newRole}.`, 'success');
    await onRefreshClassUsers();
  };

  const handleChangeClass = async (target: UserProfile, newClassId: string) => {
    await adminUpdateUserRoleAndClass(target, target.role, newClassId);
    setUsers((prev) => prev.map((u) => (u.uid === target.uid ? { ...u, classId: newClassId } : u)));
    showToast(`${target.name} dipindahkan ke ${newClassId}.`, 'success');
    await onRefreshClassUsers();
  };

  const handleResetPass = async (target: UserProfile) => {
    if (!target.email) {
      showToast('Email pengguna tidak tercatat di profil publik (gunakan akun login email).', 'warning');
      return;
    }
    try {
      await sendPasswordResetEmail(auth, target.email);
      showToast(`Email reset kata sandi dikirim ke ${target.email}`, 'success');
    } catch {
      showToast('Gagal mengirim reset email.', 'error');
    }
  };

  const filtered = users.filter((u) =>
    `${u.name} ${u.role} ${u.divisionName || ''} ${u.classId}`.toLowerCase().includes(search.toLowerCase())
  );

  const debugStats = useMemo(() => {
    const classSet = new Set(allClasses.map((c) => c.id));
    const orphanClass = users.filter((u) => !classSet.has(u.classId));
    const legacyRole = users.filter((u) => (u.role as string) === 'Guru Pembina');
    return { orphanClass, legacyRole };
  }, [users, allClasses]);

  return (
    <div className="space-y-5">
      <SectionHeader
        eyebrow="Administrasi Pengguna"
        title={
          mode === 'debug'
            ? 'Debug & Audit Integritas Pengguna'
            : mode === 'admin'
            ? 'Panel Admin & Kontrol RBAC'
            : `Kelola Siswa (${activeClass.name})`
        }
        subtitle={`Total ditampilkan: ${filtered.length} pengguna · Mendukung 18 peran produksi & 12 kelas`}
        actions={
          <>
            {isSuperOrAdmin && (
              <button
                type="button"
                onClick={() => setScopeAll((v) => !v)}
                className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold border whitespace-nowrap shrink-0 transition ${
                  scopeAll
                    ? 'bg-amber-500 text-slate-950 border-amber-500'
                    : 'border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {scopeAll ? 'Mode: Semua Kelas (~400)' : 'Mode: Kelas Aktif'}
              </button>
            )}
            <button
              type="button"
              onClick={() => load(true)}
              className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Segarkan
            </button>
          </>
        }
      />

      {mode === 'debug' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <MetricCard
            label="Pengguna Tanpa Kelas Valid"
            value={debugStats.orphanClass.length}
            tone={debugStats.orphanClass.length > 0 ? 'accent' : 'positive'}
          />
          <MetricCard
            label="Role Legacy (Guru Pembina)"
            value={debugStats.legacyRole.length}
            tone="default"
          />
        </div>
      )}

      <FilterBar
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Cari nama, peran, atau ID kelas..."
      />

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 uppercase text-[11px]">
            <tr>
              <th className="text-left px-4 py-3">Nama & UID</th>
              <th className="text-left px-4 py-3">Kelas</th>
              <th className="text-left px-4 py-3">Peran Produksi</th>
              <th className="text-right px-4 py-3">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
            {filtered.map((u) => (
              <tr key={u.uid}>
                <td className="px-4 py-2.5">
                  <p className="font-semibold text-slate-900 dark:text-white">{u.name}</p>
                  <p className="text-[10px] font-mono text-slate-400">{u.uid.slice(0, 14)}...</p>
                </td>
                <td className="px-4 py-2.5">
                  <select
                    value={u.classId}
                    onChange={(e) => handleChangeClass(u, e.target.value)}
                    className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                  >
                    {allClasses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="px-4 py-2.5">
                  <select
                    value={u.role}
                    onChange={(e) => handleChangeRole(u, e.target.value as UserRole)}
                    className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                  >
                    {ALL_ROLES.filter((r) => isSuperOrAdmin || (r !== 'Super Admin' && r !== 'Admin')).map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="px-4 py-2.5 text-right">
                  <button
                    onClick={() => handleResetPass(u)}
                    className="text-[11px] text-blue-500 hover:underline font-semibold"
                  >
                    Reset Password
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ==========================================
// 10. PENGATURAN AKUN, BOBOT NILAI, DRIVE & KUOTA MONITOR
// ==========================================
export function SettingsModule({ user, activeClass, onUserUpdated }: AdminGovProps) {
  const { showToast } = useToast();
  const [name, setName] = useState(user.name);
  const [phone, setPhone] = useState(user.phone || '');
  const [nis, setNis] = useState(user.nis || '');
  const [photoUrl, setPhotoUrl] = useState(user.photoUrl || '');
  const [weights, setWeights] = useState<AssessorWeightsConfig | null>(null);
  const [folders, setFolders] = useState<DriveFolderItem[]>([]);
  const [quota, setQuota] = useState<QuotaStats>(getQuotaStats());

  const canAdminConfig = isTeacherOrAdmin(user.role);

  useEffect(() => {
    setName(user.name);
    setPhone(user.phone || '');
    setNis(user.nis || '');
    setPhotoUrl(user.photoUrl || '');
  }, [user.name, user.phone, user.nis, user.photoUrl]);

  useEffect(() => {
    const unsub = subscribeQuotaStats(() => setQuota(getQuotaStats()));
    if (canAdminConfig) {
      fetchAssessorWeights(activeClass.id).then(setWeights);
      fetchDriveFolders().then(setFolders);
    }
    return () => {
      unsub();
    };
  }, [activeClass.id, canAdminConfig]);

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const compressed = await compressImageFile(file, 220000);
    setPhotoUrl(compressed);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      showToast('Nama lengkap tidak boleh kosong.', 'warning');
      return;
    }
    try {
      await updateOwnUserProfile(user.uid, user.classId, { name: cleanName, phone: phone.trim(), nis: nis.trim(), photoUrl });
      if (canAdminConfig && phone.trim()) {
        const targetClassIds =
          user.role === 'Guru Pengampu' && Array.isArray(user.classIds) && user.classIds.length > 0
            ? user.classIds
            : [activeClass.id];
        await Promise.all(
          targetClassIds.map((cid) =>
            saveTeacherContact(cid, {
              teacherId: user.uid,
              teacherName: cleanName,
              teacherWhatsapp: phone.trim(),
            }).catch(() => undefined)
          )
        );
      }
      onUserUpdated({ name: cleanName, phone: phone.trim(), nis: nis.trim(), photoUrl });
      showToast('Profil akun & kontak WA kelas binaan berhasil disimpan ke Firestore.', 'success');
    } catch {
      showToast('Gagal menyimpan perubahan profil. Periksa koneksi atau coba lagi.', 'error');
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <SectionHeader
        eyebrow="Konfigurasi"
        title="Pengaturan Akun & Sistem"
        subtitle="Profil pribadi, kalibrasi bobot penilaian 360°, tautan Drive & monitor efisiensi kuota Firebase"
      />

      {/* Live Quota Monitor */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-bold text-sm text-slate-900 dark:text-white">Manajemen Kuota Baca & Tulis Firebase (Spark Free Tier)</h3>
            <p className="text-xs text-slate-500">Cache lokal + IndexedDB multi-tab menjaga penggunaan kuota harian ~400 siswa tetap di bawah batas gratis</p>
          </div>
          <button
            type="button"
            onClick={() => {
              invalidateCache();
              showToast('Cache lokal dibersihkan. Data terbaru akan dimuat ulang saat modul dibuka.', 'info');
            }}
            className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold whitespace-nowrap shrink-0 transition"
          >
            Bersihkan Cache Lokal
          </button>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <MetricCard label="Firestore Reads (Hari Ini)" value={quota.reads} tone="default" />
          <MetricCard label="Firestore Writes (Hari Ini)" value={quota.writes} tone="accent" />
          <MetricCard label="Bacaan Dihemat Cache" value={quota.cacheHits} tone="positive" />
          <MetricCard label="Batch Writes Efisien" value={quota.batchedOps} tone="default" />
        </div>
      </div>

      {/* Personal Profile */}
      <form onSubmit={handleSaveProfile} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-5 space-y-4">
        <h3 className="font-bold text-sm">Profil Saya ({user.role})</h3>
        <div className="flex items-center gap-4">
          <div className="w-16 h-16 rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 flex items-center justify-center font-bold text-amber-500">
            {photoUrl ? <img src={photoUrl} alt={name} className="w-full h-full object-cover" /> : name.slice(0, 2).toUpperCase()}
          </div>
          <label className="cursor-pointer px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold">
            Unggah Foto Profil (Otomatis Kompres)
            <input type="file" accept="image/*" onChange={handlePhotoUpload} className="hidden" />
          </label>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Nama Lengkap"
            required
            className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
          />
          <input
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="Nomor WhatsApp (08...)"
            className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
          />
          <input
            value={nis}
            onChange={(e) => setNis(e.target.value)}
            placeholder="NIS / NIP"
            className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
          />
        </div>
        <button type="submit" className="px-4 py-2 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold">
          Simpan Perubahan Profil
        </button>
      </form>

      {/* Teacher Weights & Drive Config */}
      {canAdminConfig && weights && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-5 space-y-4">
          <h3 className="font-bold text-sm">Bobot Nilai 4 Tahap & 4 Penilai ({activeClass.name})</h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {STAGES.map((st) => (
              <div key={st.key}>
                <label className="text-[11px] text-slate-500 block mb-1">{st.label} (%)</label>
                <input
                  type="number"
                  value={weights.stageWeights[st.key]}
                  onChange={(e) =>
                    setWeights({
                      ...weights,
                      stageWeights: { ...weights.stageWeights, [st.key]: Number(e.target.value) },
                    })
                  }
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs tabular-nums"
                />
              </div>
            ))}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {(['GURU', 'ATASAN', 'REKAN', 'BAWAHAN'] as AssessorCategory[]).map((cat) => (
              <div key={cat}>
                <label className="text-[11px] text-slate-500 block mb-1">Penilai {cat} (%)</label>
                <input
                  type="number"
                  value={weights.roleWeights.DEFAULT[cat]}
                  onChange={(e) =>
                    setWeights({
                      ...weights,
                      roleWeights: {
                        ...weights.roleWeights,
                        DEFAULT: { ...weights.roleWeights.DEFAULT, [cat]: Number(e.target.value) },
                      },
                    })
                  }
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs tabular-nums"
                />
              </div>
            ))}
          </div>
          <button
            onClick={async () => {
              await saveAssessorWeights(activeClass.id, weights);
              showToast('Konfigurasi bobot penilaian disimpan.', 'success');
            }}
            className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 text-xs font-bold"
          >
            Simpan Bobot Penilaian
          </button>
        </div>
      )}

      {canAdminConfig && folders.length > 0 && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-5 space-y-3">
          <h3 className="font-bold text-sm">Konfigurasi 12 Tautan Folder Google Drive</h3>
          <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
            {folders.map((f, idx) => (
              <div key={f.id} className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-center">
                <span className="text-xs font-medium">{f.name} ({f.picRole})</span>
                <input
                  value={f.url}
                  onChange={(e) => {
                    const copy = [...folders];
                    copy[idx] = { ...f, url: e.target.value };
                    setFolders(copy);
                  }}
                  placeholder="https://drive.google.com/drive/folders/..."
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
              </div>
            ))}
          </div>
          <button
            onClick={async () => {
              await saveDriveFolders(folders);
              showToast('Tautan 12 folder Google Drive berhasil disimpan.', 'success');
            }}
            className="px-4 py-2 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold"
          >
            Simpan Tautan Drive
          </button>
        </div>
      )}
    </div>
  );
}

// ==========================================
// 11. PANDUAN & FAQ
// ==========================================
export function GuideModule() {
  const [search, setSearch] = useState('');
  const faqs = GENERAL_FAQS.filter((f) =>
    `${f.category} ${f.q} ${f.a}`.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-5 max-w-3xl">
      <SectionHeader
        eyebrow="Pusat Bantuan"
        title="Panduan Penggunaan & FAQ"
        subtitle="Petunjuk ringkas alur kerja proyek produksi teater SMP Negeri 10 Samarinda"
      />
      <FilterBar
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Cari pertanyaan panduan..."
      />
      <div className="space-y-3">
        {faqs.length === 0 ? (
          <EmptyState
            icon={HelpCircle}
            title="Pertanyaan tidak ditemukan"
            description="Coba kata kunci lain untuk mencari panduan produksi teater."
          />
        ) : (
          faqs.map((f, i) => (
            <div key={i} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 space-y-1.5">
              <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">{f.category}</p>
              <h3 className="font-bold text-sm text-amber-600 dark:text-amber-400">{f.q}</h3>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{f.a}</p>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
