import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Camera,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  HelpCircle,
  MessageSquare,
  Phone,
  Search,
  Send,
  Users,
  X,
} from 'lucide-react';
import { GENERAL_FAQS, containsForbiddenWords } from '../constants';
import { ComplaintItem, SchoolClass, TeacherContactConfig, UserProfile } from '../types';
import {
  fetchClassCollection,
  fetchStudentComplaints,
  fetchTeacherContact,
  makeId,
  notifyUsers,
  recordAuditLog,
  saveClassDocument,
  saveTeacherContact,
  updateOwnUserProfile,
} from '../services/firestoreService';
import { subscribeDataSync } from '../services/syncQueueService';
import { getSessionTab, setSessionTab } from '../utils/navPersistence';
import {
  buildTeacherComplaintWaUrl,
  buildWhatsAppUrl,
  compressImageFile,
  openExternalLinkSafely,
} from '../utils/exportUtils';
import { useToast } from './Toast';

interface FloatingQuickDockProps {
  user: UserProfile;
  activeClass: SchoolClass;
  classUsers: UserProfile[];
  onNavigate: (moduleId: string) => void;
  onRefreshClassUsers: () => Promise<void>;
  onUserUpdated: (patch: Partial<UserProfile>) => void;
}

type DockTab = 'kerabat' | 'aduan' | 'panduan';

const isTeacherOrAdmin = (role: string) =>
  ['Super Admin', 'Admin', 'Guru Pengampu'].includes(role);

export function FloatingQuickDock({
  user,
  activeClass,
  classUsers,
  onNavigate,
  onRefreshClassUsers,
  onUserUpdated,
}: FloatingQuickDockProps) {
  const { showToast } = useToast();
  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTabState] = useState<DockTab>(() =>
    getSessionTab<DockTab>('quickdock_tab', ['kerabat', 'aduan', 'panduan'], 'kerabat')
  );
  const setActiveTab = (next: DockTab) => {
    setActiveTabState(next);
    setSessionTab('quickdock_tab', next);
  };

  // Kerabat Kerja tab state
  const [memberSearch, setMemberSearch] = useState('');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  // Aduan tab state (lazy loaded only when Aduan tab is opened)
  const [complaints, setComplaints] = useState<ComplaintItem[]>([]);
  const [teacherContact, setTeacherContact] = useState<TeacherContactConfig | null>(null);
  const [loadingComplaints, setLoadingComplaints] = useState(false);
  const [loadedScopeKey, setLoadedScopeKey] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [submittingComplaint, setSubmittingComplaint] = useState(false);
  const [lastSubmittedWaUrl, setLastSubmittedWaUrl] = useState('');
  const [syncingTeacherWa, setSyncingTeacherWa] = useState(false);

  // Panduan tab state
  const [guideSearch, setGuideSearch] = useState('');
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);

  const isTeacher = isTeacherOrAdmin(user.role);
  const scopeKey = `${isTeacher ? 't' : 's'}_${activeClass.id}_${user.uid}`;

  // Escape key closes dock
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen]);

  // Lazy load complaints + teacher WA contact when Aduan tab is active
  const loadComplaintsAndContact = async (forceRefresh = false) => {
    setLoadingComplaints(true);
    try {
      const [list, contact] = await Promise.all([
        (isTeacher
          ? fetchClassCollection<ComplaintItem>('complaints', activeClass.id, {
              forceRefresh,
            })
          : fetchStudentComplaints(user.uid, forceRefresh)
        ).catch(() => [] as ComplaintItem[]),
        fetchTeacherContact(activeClass.id, forceRefresh).catch(() => null),
      ]);
      setComplaints(list);
      setTeacherContact(contact);
      setLoadedScopeKey(scopeKey);
    } catch {
      // Errors surfaced gracefully via handleFirestoreError or toast
    } finally {
      setLoadingComplaints(false);
    }
  };

  useEffect(() => {
    setLastSubmittedWaUrl('');
  }, [activeClass.id]);

  useEffect(() => {
    if (isOpen && activeTab === 'aduan' && loadedScopeKey !== scopeKey) {
      loadComplaintsAndContact(false);
    }
  }, [isOpen, activeTab, scopeKey, loadedScopeKey]);

  useEffect(() => {
    return subscribeDataSync(['complaints', 'teacherContact'], activeClass.id, () => {
      if (isOpen && activeTab === 'aduan') {
        loadComplaintsAndContact(false);
      } else {
        setLoadedScopeKey('');
      }
    });
  }, [activeClass.id, isOpen, activeTab]);

  const photoFilledCount = useMemo(
    () => classUsers.filter((u) => Boolean(u.photoUrl)).length,
    [classUsers]
  );

  const filteredMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    return classUsers
      .filter(
        (m) =>
          !q ||
          `${m.name} ${m.role} ${m.divisionName || ''}`.toLowerCase().includes(q)
      )
      .slice(0, 24);
  }, [classUsers, memberSearch]);

  const filteredFaqs = useMemo(() => {
    const q = guideSearch.trim().toLowerCase();
    return GENERAL_FAQS.filter(
      (f) => !q || `${f.category} ${f.q} ${f.a}`.toLowerCase().includes(q)
    );
  }, [guideSearch]);

  const openModule = (moduleId: string) => {
    setIsOpen(false);
    onNavigate(moduleId);
  };

  const handleUploadMyPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingPhoto(true);
    try {
      const compressed = await compressImageFile(file, 210000);
      await updateOwnUserProfile(user.uid, user.classId, { photoUrl: compressed });
      onUserUpdated({ photoUrl: compressed });
      await recordAuditLog({
        user,
        action: 'UPDATE',
        targetType: 'users',
        targetId: user.uid,
        details: 'Mengunggah foto profil via dock cepat',
      });
      showToast('Foto profil Anda diperbarui.', 'success');
      await onRefreshClassUsers();
    } catch {
      showToast('Gagal mengunggah foto profil.', 'error');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleSyncMyWaToClass = async () => {
    if (!isTeacher || !user.phone) {
      openModule('aduan');
      return;
    }
    setSyncingTeacherWa(true);
    try {
      const saved = await saveTeacherContact(activeClass.id, {
        teacherId: user.uid,
        teacherName: user.name,
        teacherWhatsapp: user.phone,
      });
      setTeacherContact(saved);
      showToast(`Nomor WA Anda (${user.phone}) disinkronkan untuk ${activeClass.name}.`, 'success');
    } catch {
      showToast('Gagal menyinkronkan nomor WA layanan.', 'error');
    } finally {
      setSyncingTeacherWa(false);
    }
  };

  const handleSubmitComplaint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject.trim() || !message.trim()) return;
    if (containsForbiddenWords(subject) || containsForbiddenWords(message)) {
      showToast('Gunakan bahasa yang santun dan konstruktif.', 'error');
      return;
    }

    setSubmittingComplaint(true);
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
      await saveClassDocument(
        'complaints',
        id,
        activeClass.id,
        item as unknown as Record<string, unknown>
      );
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
          : 'Aduan tersimpan! Membuka WhatsApp Guru Pengampu...',
        'success'
      );
      setSubject('');
      setMessage('');
      await loadComplaintsAndContact(false);
    } catch {
      showToast('Gagal mengirim aduan. Coba beberapa saat lagi.', 'error');
    } finally {
      setSubmittingComplaint(false);
    }
  };

  const openComplaintCount = useMemo(
    () => complaints.filter((c) => c.status === 'OPEN' || c.status === 'IN_PROGRESS').length,
    [complaints]
  );

  const directChatUrl = buildWhatsAppUrl(
    teacherContact?.teacherWhatsapp,
    `Halo ${teacherContact?.teacherName ? `Bapak/Ibu ${teacherContact.teacherName}` : 'Bapak/Ibu Guru Pengampu'}, saya ${user.name} dari ${activeClass.name} ingin menghubungi terkait produksi teater.`
  );

  return (
    <div className="fixed bottom-16 right-3 sm:right-5 lg:bottom-5 z-40 flex flex-col items-end gap-2.5">
      {/* Pop-over 3-Tab Dock Panel */}
      {isOpen && (
        <section
          aria-label="Dock Cepat Kerabat Kerja, Aduan, dan Panduan"
          className="w-[calc(100vw-1.5rem)] sm:w-[410px] max-h-[70vh] lg:max-h-[76vh] rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl flex flex-col overflow-hidden"
        >
          {/* Dock Header */}
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                Akses Cepat Produksi
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                {activeClass.name} · {classUsers.length} Kerabat Kerja
              </p>
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              aria-label="Tutup dock cepat"
              className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* 3-Tab Segmented Bar */}
          <div className="p-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
            <div className="grid grid-cols-3 gap-1">
              <button
                type="button"
                onClick={() => setActiveTab('kerabat')}
                className={`px-2.5 py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition ${
                  activeTab === 'kerabat'
                    ? 'bg-amber-500 text-slate-950 shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-900'
                }`}
              >
                <Users className="w-3.5 h-3.5 shrink-0" />
                <span>Kerabat Kerja</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('aduan')}
                className={`px-2.5 py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition ${
                  activeTab === 'aduan'
                    ? 'bg-amber-500 text-slate-950 shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-900'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                <span>Aduan</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('panduan')}
                className={`px-2.5 py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition ${
                  activeTab === 'panduan'
                    ? 'bg-amber-500 text-slate-950 shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-900'
                }`}
              >
                <HelpCircle className="w-3.5 h-3.5 shrink-0" />
                <span>Panduan</span>
              </button>
            </div>
          </div>

          {/* Dock Tab Body */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {activeTab === 'kerabat' && (
              <>
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
                  <span className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                    Foto terisi: <strong>{photoFilledCount}/{classUsers.length}</strong>
                  </span>
                  <label className="cursor-pointer px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition">
                    <Camera className="w-3.5 h-3.5" />
                    <span>{uploadingPhoto ? 'Mengompresi...' : user.photoUrl ? 'Ganti Foto Saya' : 'Unggah Foto'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      disabled={uploadingPhoto}
                      onChange={handleUploadMyPhoto}
                      className="hidden"
                    />
                  </label>
                </div>

                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    value={memberSearch}
                    onChange={(e) => setMemberSearch(e.target.value)}
                    placeholder="Cari rekan atau jabatan..."
                    className="w-full pl-8 pr-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                  />
                </div>

                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {filteredMembers.length === 0 ? (
                    <p className="text-xs text-slate-500 py-6 text-center">
                      Tidak ada kerabat kerja yang cocok.
                    </p>
                  ) : (
                    filteredMembers.map((m) => (
                      <button
                        key={m.uid}
                        type="button"
                        onClick={() => openModule('struktur')}
                        onContextMenu={(e) => e.preventDefault()}
                        className="w-full py-2.5 flex items-center gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 rounded-lg px-1.5 transition"
                      >
                        <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 overflow-hidden shrink-0 flex items-center justify-center text-xs font-bold text-amber-600 dark:text-amber-400">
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
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {m.role} · {m.divisionName || 'Produksi Teater'}
                          </p>
                        </div>
                        <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      </button>
                    ))
                  )}
                </div>
              </>
            )}

            {activeTab === 'aduan' && (
              <>
                {/* Official Teacher WhatsApp Strip */}
                <div className="pb-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 dark:text-white truncate inline-flex items-center gap-1.5">
                      <Phone className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      <span>{teacherContact?.teacherName || 'Guru Pengampu'}</span>
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                      {teacherContact?.teacherWhatsapp
                        ? `WA Resmi: ${teacherContact.teacherWhatsapp}`
                        : 'Nomor WA kelas belum disetel'}
                    </p>
                  </div>

                  {isTeacher ? (
                    user.phone && teacherContact?.teacherWhatsapp !== user.phone ? (
                      <button
                        type="button"
                        disabled={syncingTeacherWa}
                        onClick={handleSyncMyWaToClass}
                        className="px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-[11px] font-bold whitespace-nowrap shrink-0"
                      >
                        {syncingTeacherWa ? 'Menyinkronkan...' : 'Pakai WA Saya'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => openModule('aduan')}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0"
                      >
                        Atur Kontak
                      </button>
                    )
                  ) : (
                    <a
                      href={directChatUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition"
                    >
                      <span>Chat WA</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>

                {!isTeacher && (
                  <form onSubmit={handleSubmitComplaint} className="space-y-2.5 pb-3 border-b border-slate-200 dark:border-slate-800">
                    <input
                      value={subject}
                      onChange={(e) => setSubject(e.target.value)}
                      placeholder="Topik kendala / aspirasi..."
                      required
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                    />
                    <textarea
                      rows={3}
                      value={message}
                      onChange={(e) => setMessage(e.target.value)}
                      placeholder="Sampaikan kendala tim, pembagian tugas, atau masukan..."
                      required
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                    />
                    <div className="flex items-center justify-between gap-2">
                      <label className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={isAnonymous}
                          onChange={(e) => setIsAnonymous(e.target.checked)}
                        />
                        <span>Kirim Anonim</span>
                      </label>
                      <button
                        type="submit"
                        disabled={submittingComplaint}
                        className="px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-60"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>{submittingComplaint ? 'Membuka WA...' : 'Kirim & Hubungi Guru'}</span>
                      </button>
                    </div>

                    {lastSubmittedWaUrl && (
                      <div className="pt-2 flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                          Aduan tersimpan.
                        </span>
                        <a
                          href={lastSubmittedWaUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                        >
                          <span>Lanjutkan ke WhatsApp Guru</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    )}
                  </form>
                )}

                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    {isTeacher ? `Aduan Kelas (${activeClass.name})` : 'Riwayat Aduan Anda'}
                  </span>
                  <span className="font-mono tabular-nums">
                    {openComplaintCount} aktif · {complaints.length} total
                  </span>
                </div>

                {loadingComplaints ? (
                  <div className="space-y-2 py-2">
                    {[1, 2].map((i) => (
                      <div key={i} className="h-14 rounded-xl bg-slate-100 dark:bg-slate-800" />
                    ))}
                  </div>
                ) : complaints.length === 0 ? (
                  <p className="text-xs text-slate-500 py-5 text-center">
                    {isTeacher
                      ? 'Belum ada aduan masuk pada kelas ini.'
                      : 'Anda belum mengirim laporan atau aspirasi.'}
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800">
                    {complaints.slice(0, 6).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => openModule('aduan')}
                        className="w-full py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 rounded-lg px-1.5 transition space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                            {item.subject}
                          </p>
                          <span className="text-[11px] font-mono text-amber-600 dark:text-amber-400 shrink-0">
                            {item.status}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {item.studentName} · {item.message}
                        </p>
                        {item.teacherResponse && (
                          <p className="text-[11px] text-emerald-600 dark:text-emerald-400 truncate">
                            Respon Guru: {item.teacherResponse}
                          </p>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}

            {activeTab === 'panduan' && (
              <>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    value={guideSearch}
                    onChange={(e) => setGuideSearch(e.target.value)}
                    placeholder="Cari panduan penggunaan & FAQ..."
                    className="w-full pl-8 pr-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                  />
                </div>

                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {filteredFaqs.length === 0 ? (
                    <p className="text-xs text-slate-500 py-6 text-center">
                      Tidak ada topik panduan yang cocok.
                    </p>
                  ) : (
                    filteredFaqs.map((faq, idx) => {
                      const expanded = openFaqIndex === idx;
                      return (
                        <div key={faq.q} className="py-2.5">
                          <button
                            type="button"
                            onClick={() => setOpenFaqIndex(expanded ? null : idx)}
                            className="w-full flex items-start justify-between gap-2 text-left"
                          >
                            <div className="min-w-0">
                              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                {faq.category}
                              </p>
                              <p className="text-xs font-bold text-slate-900 dark:text-white mt-0.5">
                                {faq.q}
                              </p>
                            </div>
                            {expanded ? (
                              <ChevronUp className="w-4 h-4 text-slate-400 shrink-0 mt-1" />
                            ) : (
                              <ChevronDown className="w-4 h-4 text-slate-400 shrink-0 mt-1" />
                            )}
                          </button>
                          {expanded && (
                            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed mt-2">
                              {faq.a}
                            </p>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </>
            )}
          </div>

          {/* Dock Footer -> Jump to Full Module */}
          <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex items-center justify-between gap-2">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              Terintegrasi dengan Dashboard &amp; Sidebar
            </span>
            <button
              type="button"
              onClick={() =>
                openModule(
                  activeTab === 'kerabat'
                    ? 'struktur'
                    : activeTab === 'aduan'
                    ? 'aduan'
                    : 'panduan'
                )
              }
              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-amber-500 text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition"
            >
              <span>Buka Modul Penuh</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </section>
      )}

      {/* Single Floating Trigger Button at Bottom-Right */}
      <button
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        aria-expanded={isOpen}
        aria-label="Buka akses cepat Kerabat Kerja, Aduan, dan Panduan Umum"
        className="min-h-[44px] px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs shadow-lg border border-amber-500/40 inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition active:scale-[0.98]"
      >
        {isOpen ? (
          <>
            <X className="w-4 h-4 shrink-0" />
            <span>Tutup Dock</span>
          </>
        ) : (
          <>
            <Users className="w-4 h-4 shrink-0" />
            <span>Kerabat · Aduan · Panduan</span>
          </>
        )}
      </button>
    </div>
  );
}
