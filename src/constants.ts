import {
  AssessorCategory,
  AssessorWeightsConfig,
  DriveFolderItem,
  ProductionStage,
  SchoolClass,
  StageManagerConfig,
  UserRole,
} from './types';

export const BOOTSTRAP_SUPER_ADMINS = [
  'fikri.yassaar15@guru.smp.belajar.id',
];

export const BOOTSTRAP_TEACHER_CLASS_IDS = [
  'cls-9a',
  'cls-9b',
  'cls-9c',
  'cls-9d',
  'cls-9e',
  'cls-9f',
];

export const BOOTSTRAP_TEACHER_SECTIONS = ['a', 'b', 'c', 'd', 'e', 'f'] as const;

export const BOOTSTRAP_TEACHERS: Record<
  string,
  { name: string; defaultClassId: string; classIds: string[]; sections: readonly string[] }
> = {
  'fikriya90@gmail.com': {
    name: 'Guru Pengampu Seni Teater (9A–9F)',
    defaultClassId: 'cls-9a',
    classIds: BOOTSTRAP_TEACHER_CLASS_IDS,
    sections: BOOTSTRAP_TEACHER_SECTIONS,
  },
};

export function isLegacyAdminDisplayName(name?: string | null): boolean {
  const s = (name || '').trim();
  if (!s) return true;
  return /^admin(istrator)?(\b|\s|$)/i.test(s) || /^super\s*admin\b/i.test(s);
}


export function extractGrade9Section(cls: {
  id?: string;
  name?: string;
  code?: string;
  troupeName?: string;
}): string | null {
  const candidates = [cls.id, cls.code, cls.name, cls.troupeName].filter(
    (v): v is string => typeof v === 'string' && v.trim().length > 0
  );
  for (const raw of candidates) {
    const normalized = raw.trim().toLowerCase();
    const match = normalized.match(
      /(?:^|[^a-z0-9])(?:[a-z]+[\-_]?)?(?:ix|9)[\s\-_.]*([a-l])(?:$|[^a-z0-9])/i
    );
    if (match && match[1]) {
      return match[1].toLowerCase();
    }
  }
  return null;
}

export function isClassAssignedToSections(
  cls: { id?: string; name?: string; code?: string; troupeName?: string },
  sections: readonly string[]
): boolean {
  const sec = extractGrade9Section(cls);
  return Boolean(sec && sections.includes(sec));
}

export const STUDENT_ROLES: UserRole[] = [
  'Pimpinan Produksi',
  'Sekretaris',
  'Bendahara',
  'Sutradara',
  'Asisten Sutradara',
  'Koordinator Perlengkapan',
  'Koordinator Publikasi',
  'Koordinator Tata Panggung',
  'Koordinator Tata Rias',
  'Koordinator Tata Busana',
  'Koordinator Tata Musik',
  'Anggota Perlengkapan',
  'Anggota Publikasi',
  'Anggota Tata Panggung',
  'Anggota Tata Rias',
  'Anggota Tata Busana',
  'Anggota Tata Musik',
  'Pemeran',
];

export const ALL_ROLES: UserRole[] = [
  'Super Admin',
  'Admin',
  'Guru Pengampu',
  ...STUDENT_ROLES,
];

export type AuthPortal = 'Siswa' | 'Guru' | 'Admin';
export const PORTAL_STORAGE_KEY = 'spppt-login-portal';

export function getPortalForRole(role: string): AuthPortal {
  if (role === 'Super Admin' || role === 'Admin') return 'Admin';
  if (role === 'Guru Pengampu' || role === 'Guru Pembina') return 'Guru';
  return 'Siswa';
}

export function isRoleAllowedInPortal(role: string, portal: AuthPortal): boolean {
  return getPortalForRole(role) === portal;
}

export function getDivisionForRole(role: string): { divisionId: string; divisionName: string } {
  if (['Super Admin', 'Admin', 'Guru Pengampu'].includes(role)) {
    return { divisionId: 'div-pembina', divisionName: 'Pembina & Manajemen' };
  }
  if (['Pimpinan Produksi', 'Sekretaris', 'Bendahara'].includes(role)) {
    return { divisionId: 'div-inti', divisionName: 'Pengurus Inti' };
  }
  if (['Sutradara', 'Asisten Sutradara', 'Pemeran'].includes(role)) {
    return { divisionId: 'div-pemeran', divisionName: 'Penyutradaraan & Pemeran' };
  }
  if (role.includes('Perlengkapan')) return { divisionId: 'div-perlengkapan', divisionName: 'Perlengkapan' };
  if (role.includes('Publikasi')) return { divisionId: 'div-publikasi', divisionName: 'Publikasi & Dokumentasi' };
  if (role.includes('Tata Panggung')) return { divisionId: 'div-panggung', divisionName: 'Tata Panggung' };
  if (role.includes('Tata Rias')) return { divisionId: 'div-rias', divisionName: 'Tata Rias' };
  if (role.includes('Tata Busana')) return { divisionId: 'div-busana', divisionName: 'Tata Busana' };
  if (role.includes('Tata Musik')) return { divisionId: 'div-musik', divisionName: 'Tata Musik & Suara' };
  return { divisionId: 'div-umum', divisionName: 'Produksi Umum' };
}

export const STAGES: { key: ProductionStage; label: string; weight: number; desc: string }[] = [
  { key: 'PERSIAPAN', label: 'Persiapan', weight: 20, desc: 'Timeline, RAB final, konsep, audisi, sketsa & desain awal' },
  { key: 'PELAKSANAAN', label: 'Pelaksanaan', weight: 35, desc: 'Latihan rutin, konstruksi set, properti, jahit kostum, cue sheet' },
  { key: 'PERTUNJUKAN', label: 'Pertunjukan', weight: 30, desc: 'Run-through, technical rehearsal, gladi resik, pementasan Hari-H' },
  { key: 'PASCA', label: 'Pasca Produksi', weight: 15, desc: 'LPJ produksi & keuangan, inventaris pengembalian, arsip & refleksi' },
];

export const SCORE_SCALE: Record<number, { label: string; value: number }> = {
  1: { label: 'Kurang', value: 40 },
  2: { label: 'Cukup', value: 60 },
  3: { label: 'Baik', value: 80 },
  4: { label: 'Sangat Baik', value: 100 },
};

export interface CriterionDef {
  key: string;
  label: string;
  weight: number;
  source: 'MANUAL' | 'AUTO_TASK' | 'AUTO_ATTENDANCE' | 'AUTO_DISCIPLINE';
}

export const PEMERAN_CRITERIA: CriterionDef[] = [
  { key: 'hafalan_dialog', label: 'Hafalan Dialog', weight: 20, source: 'MANUAL' },
  { key: 'penjiwaan_karakter', label: 'Penjiwaan Karakter', weight: 25, source: 'MANUAL' },
  { key: 'proyeksi_suara', label: 'Proyeksi Suara', weight: 15, source: 'MANUAL' },
  { key: 'blocking_movement', label: 'Blocking & Movement', weight: 15, source: 'MANUAL' },
  { key: 'interaksi_panggung', label: 'Interaksi Panggung', weight: 15, source: 'MANUAL' },
  { key: 'kedisiplinan', label: 'Kedisiplinan', weight: 10, source: 'AUTO_DISCIPLINE' },
];

export const NON_PEMERAN_CRITERIA: CriterionDef[] = [
  { key: 'kerja_sama', label: 'Kerja Sama Tim', weight: 25, source: 'MANUAL' },
  { key: 'tanggung_jawab', label: 'Tanggung Jawab', weight: 25, source: 'AUTO_TASK' },
  { key: 'kehadiran', label: 'Kehadiran & Disiplin', weight: 20, source: 'AUTO_ATTENDANCE' },
  { key: 'kreativitas', label: 'Kreativitas', weight: 15, source: 'MANUAL' },
  { key: 'keahlian_teknis', label: 'Keahlian Teknis', weight: 15, source: 'MANUAL' },
];

export function getCriteriaForRole(role: string): CriterionDef[] {
  return role === 'Pemeran' ? PEMERAN_CRITERIA : NON_PEMERAN_CRITERIA;
}

// Assessor matrix defining who each role must assess (for 360° & Peer Gate)
export const ASSESSMENT_MATRIX: Record<string, {
  ATASAN?: string[];
  REKAN?: string[];
  BAWAHAN?: string[];
}> = {
  'Pimpinan Produksi': {
    REKAN: ['Sutradara'],
    BAWAHAN: ['Sekretaris', 'Bendahara', 'Koordinator Perlengkapan', 'Koordinator Publikasi', 'Koordinator Tata Panggung', 'Koordinator Tata Rias', 'Koordinator Tata Busana', 'Koordinator Tata Musik'],
  },
  'Sekretaris': {
    ATASAN: ['Pimpinan Produksi'],
    REKAN: ['Bendahara'],
  },
  'Bendahara': {
    ATASAN: ['Pimpinan Produksi'],
    REKAN: ['Sekretaris'],
  },
  'Sutradara': {
    REKAN: ['Pimpinan Produksi'],
    BAWAHAN: ['Asisten Sutradara', 'Pemeran', 'Koordinator Tata Panggung', 'Koordinator Tata Rias', 'Koordinator Tata Busana', 'Koordinator Tata Musik'],
  },
  'Asisten Sutradara': {
    ATASAN: ['Sutradara'],
    BAWAHAN: ['Pemeran'],
  },
  'Koordinator Perlengkapan': {
    ATASAN: ['Pimpinan Produksi'],
    REKAN: ['Koordinator Tata Panggung', 'Koordinator Publikasi'],
    BAWAHAN: ['Anggota Perlengkapan'],
  },
  'Koordinator Publikasi': {
    ATASAN: ['Pimpinan Produksi'],
    REKAN: ['Koordinator Perlengkapan'],
    BAWAHAN: ['Anggota Publikasi'],
  },
  'Koordinator Tata Panggung': {
    ATASAN: ['Pimpinan Produksi', 'Sutradara'],
    REKAN: ['Koordinator Perlengkapan', 'Koordinator Tata Musik'],
    BAWAHAN: ['Anggota Tata Panggung'],
  },
  'Koordinator Tata Rias': {
    ATASAN: ['Pimpinan Produksi', 'Sutradara'],
    REKAN: ['Koordinator Tata Busana'],
    BAWAHAN: ['Anggota Tata Rias'],
  },
  'Koordinator Tata Busana': {
    ATASAN: ['Pimpinan Produksi', 'Sutradara'],
    REKAN: ['Koordinator Tata Rias'],
    BAWAHAN: ['Anggota Tata Busana'],
  },
  'Koordinator Tata Musik': {
    ATASAN: ['Pimpinan Produksi', 'Sutradara'],
    REKAN: ['Koordinator Tata Panggung'],
    BAWAHAN: ['Anggota Tata Musik'],
  },
  'Anggota Perlengkapan': { ATASAN: ['Koordinator Perlengkapan'], REKAN: ['Anggota Perlengkapan'] },
  'Anggota Publikasi': { ATASAN: ['Koordinator Publikasi'], REKAN: ['Anggota Publikasi'] },
  'Anggota Tata Panggung': { ATASAN: ['Koordinator Tata Panggung'], REKAN: ['Anggota Tata Panggung'] },
  'Anggota Tata Rias': { ATASAN: ['Koordinator Tata Rias'], REKAN: ['Anggota Tata Rias'] },
  'Anggota Tata Busana': { ATASAN: ['Koordinator Tata Busana'], REKAN: ['Anggota Tata Busana'] },
  'Anggota Tata Musik': { ATASAN: ['Koordinator Tata Musik'], REKAN: ['Anggota Tata Musik'] },
  'Pemeran': { ATASAN: ['Sutradara', 'Asisten Sutradara'], REKAN: ['Pemeran'] },
};

export const DEFAULT_ASSESSOR_WEIGHTS: AssessorWeightsConfig = {
  stageWeights: {
    PERSIAPAN: 20,
    PELAKSANAAN: 35,
    PERTUNJUKAN: 30,
    PASCA: 15,
  },
  roleWeights: {
    DEFAULT: { GURU: 40, ATASAN: 25, REKAN: 20, BAWAHAN: 15 },
    Pemeran: { GURU: 40, ATASAN: 35, REKAN: 25, BAWAHAN: 0 },
  },
  updatedAt: new Date().toISOString(),
};

export function createDefaultStageConfig(): StageManagerConfig {
  const emptyEntry = {
    enabled: true,
    startDate: '',
    startTime: '07:00',
    endDate: '',
    endTime: '23:59',
    notes: '',
    assessmentEnabled: true,
    assessmentStartDate: '',
    assessmentStartTime: '07:00',
    assessmentEndDate: '',
    assessmentEndTime: '23:59',
  };
  return {
    currentStage: 'PELAKSANAAN',
    stageDeadlines: {
      PERSIAPAN: { ...emptyEntry },
      PELAKSANAAN: { ...emptyEntry },
      PERTUNJUKAN: { ...emptyEntry },
      PASCA: { ...emptyEntry },
    },
    updatedAt: new Date().toISOString(),
  };
}

export const MUSIC_CUE_TYPES = [
  'Musik Pembuka (Overture)',
  'Musik Penutup',
  'Musik Pergantian Babak',
  'Musik Ilustrasi',
  'Musik Sound Track',
  'Musik Theme Song',
  'Musik Penokohan',
  'Musik Aksentuasi',
  'Musik Setting',
  'Musik Pelebur Emosi',
];

export const DIALOG_PRACTICE_STEPS = [
  '1. Olah Napas Diafragma (4-4-8 detik)',
  '2. Pemanasan Artikulasi Vokal (A-I-U-E-O penuh)',
  '3. Senam Bibir & Lidah (Lip Trill & Tongue Twister)',
  '4. Proyeksi Suara ke Dinding Belakang Panggung',
  '5. Eksplorasi Tempo & Jeda Dramatik',
  '6. Penekanan Kata Kunci (Word Stressing)',
  '7. Pewarnaan Emosi & Intonasi Karakter',
  '8. Sinkronisasi Dialog dengan Blocking Panggung',
  '9. Latihan Reaksi & Cue Pickup Antar Pemeran',
  '10. Evaluasi Rekaman Suara Mandiri',
];

export const DEFAULT_DRIVE_FOLDERS: DriveFolderItem[] = [
  { id: 'drv-utama', name: 'Folder Utama Produksi', division: 'Umum', picRole: 'Pimpinan Produksi', access: 'EDITOR', url: '' },
  { id: 'drv-naskah', name: 'Naskah & Prompt Book', division: 'Penyutradaraan', picRole: 'Sutradara', access: 'EDITOR', url: '' },
  { id: 'drv-notulen', name: 'Notulensi & Surat Menyurat', division: 'Sekretariat', picRole: 'Sekretaris', access: 'EDITOR', url: '' },
  { id: 'drv-keuangan', name: 'RAB, Nota & LPJ Keuangan', division: 'Keuangan', picRole: 'Bendahara', access: 'EDITOR', url: '' },
  { id: 'drv-nota', name: 'Nota & Kwitansi Pembelian', division: 'Keuangan', picRole: 'Bendahara', access: 'EDITOR', url: '' },
  { id: 'drv-perlengkapan', name: 'Inventaris Properti', division: 'Perlengkapan', picRole: 'Koordinator Perlengkapan', access: 'EDITOR', url: '' },
  { id: 'drv-publikasi', name: 'Poster, Teaser & Dokumentasi', division: 'Publikasi & Dokumentasi', picRole: 'Koordinator Publikasi', access: 'EDITOR', url: '' },
  { id: 'drv-panggung', name: 'Sketsa & Tata Panggung', division: 'Tata Panggung', picRole: 'Koordinator Tata Panggung', access: 'EDITOR', url: '' },
  { id: 'drv-rias', name: 'Face Chart & Uji Rias', division: 'Tata Rias', picRole: 'Koordinator Tata Rias', access: 'EDITOR', url: '' },
  { id: 'drv-busana', name: 'Desain & Ukuran Kostum', division: 'Tata Busana', picRole: 'Koordinator Tata Busana', access: 'EDITOR', url: '' },
  { id: 'drv-musik', name: 'Audio Cue & Referensi Musik', division: 'Tata Musik & Suara', picRole: 'Koordinator Tata Musik', access: 'EDITOR', url: '' },
  { id: 'drv-galeri', name: 'Galeri Foto Pementasan', division: 'Publikasi & Dokumentasi', picRole: 'Koordinator Publikasi', access: 'VIEWER', url: '' },
  { id: 'drv-lpj', name: 'Arsip LPJ Akhir Kelas IX', division: 'Manajemen', picRole: 'Guru Pengampu', access: 'VIEWER', url: '' },
];

export const ALL_COORDINATOR_ROLES: UserRole[] = [
  'Koordinator Perlengkapan',
  'Koordinator Publikasi',
  'Koordinator Tata Panggung',
  'Koordinator Tata Rias',
  'Koordinator Tata Busana',
  'Koordinator Tata Musik',
];

export const CORE_OFFICER_ROLES: UserRole[] = [
  'Pimpinan Produksi',
  'Sekretaris',
  'Bendahara',
];

export interface DeadlineTemplate {
  id: string;
  stage: ProductionStage;
  title: string;
  description: string;
  daysFromNow: number;
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  targetScope: 'SEMUA' | 'PERAN' | 'DIVISI';
  targetRole?: string;
  targetRoles?: string[];
  targetDivision?: string;
  isCritical: boolean;
  photoHint?: string;
  photoSearchQuery?: string;
  isLegacy?: boolean;
}

export const DEADLINE_TEMPLATES: DeadlineTemplate[] = [
  // --- TAHAP 1: PERSIAPAN (Calibrated per Peran & Koordinator/Anggota) ---
  // Pimpinan Produksi
  { id: 'tpl-1', stage: 'PERSIAPAN', title: 'Master Timeline Produksi', description: 'Menetapkan jadwal produksi lengkap dari persiapan hingga pasca pementasan.', daysFromNow: 3, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Pimpinan Produksi', isCritical: true },
  { id: 'tpl-2', stage: 'PERSIAPAN', title: 'Penetapan Koordinator & Pembagian Tugas', description: 'Menunjuk ketua divisi dan mendistribusikan penugasan awal.', daysFromNow: 3, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Pimpinan Produksi', isCritical: true },
  { id: 'tpl-3', stage: 'PERSIAPAN', title: 'Rapat Pleno Perdana', description: 'Koordinasi besar seluruh kerabat kerja teater kelas.', daysFromNow: 5, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Pimpinan Produksi', isCritical: false },
  { id: 'tpl-4', stage: 'PERSIAPAN', title: 'Perizinan Lokasi & Keramaian', description: 'Mengurus surat izin penggunaan aula/panggung sekolah.', daysFromNow: 21, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Pimpinan Produksi', isCritical: true },

  // Sekretaris
  { id: 'tpl-5', stage: 'PERSIAPAN', title: 'Surat Izin & Proposal Produksi', description: 'Menyusun dokumen proposal resmi dan surat izin kegiatan kepada pihak sekolah.', daysFromNow: 5, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Sekretaris', isCritical: true },
  { id: 'tpl-6', stage: 'PERSIAPAN', title: 'Jadwal Master di Menu Jadwal & Agenda', description: 'Memasukkan seluruh agenda utama latihan dan produksi ke aplikasi.', daysFromNow: 5, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Sekretaris', isCritical: true },
  { id: 'tpl-7', stage: 'PERSIAPAN', title: 'Arsip Naskah Drama', description: 'Mengunggah file naskah final yang akan dipentaskan.', daysFromNow: 14, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Sekretaris', isCritical: false },
  { id: 'tpl-8', stage: 'PERSIAPAN', title: 'Notulen Rapat Pleno Perdana', description: 'Mencatat hasil keputusan dan daftar hadir rapat pleno.', daysFromNow: 6, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Sekretaris', isCritical: false },

  // Bendahara
  { id: 'tpl-9', stage: 'PERSIAPAN', title: 'Aktivasi Kas & Periode Pertama', description: 'Menyiapkan modul kas dan iuran produksi kelas.', daysFromNow: 7, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Bendahara', isCritical: false },
  { id: 'tpl-10', stage: 'PERSIAPAN', title: 'RAB Final Bertanda Tangan', description: 'Menyusun Rencana Anggaran Biaya (RAB) lengkap yang disetujui guru.', daysFromNow: 21, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Bendahara', isCritical: true },

  // Sutradara
  { id: 'tpl-11', stage: 'PERSIAPAN', title: 'Konsep Penyutradaraan', description: 'Menyusun visi artistik, penafsiran naskah, dan arahan pementasan.', daysFromNow: 5, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Sutradara', isCritical: true },
  { id: 'tpl-12', stage: 'PERSIAPAN', title: 'Rapat Artistik Perdana', description: 'Sinkronisasi konsep dengan seluruh koordinator divisi artistik.', daysFromNow: 10, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Sutradara', isCritical: false },
  { id: 'tpl-13', stage: 'PERSIAPAN', title: 'Audisi & Pengumuman Casting', description: 'Melaksanakan audisi pemeran dan mengumumkan pembagian peran.', daysFromNow: 14, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Sutradara', isCritical: true },
  { id: 'tpl-14', stage: 'PERSIAPAN', title: 'Jadwal Latihan Awal', description: 'Menyusun jadwal latihan rutin mingguan.', daysFromNow: 21, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Sutradara', isCritical: false },

  // Asisten Sutradara
  { id: 'tpl-15', stage: 'PERSIAPAN', title: 'Jadwal Latihan (Call Sheet)', description: 'Membuat panggilan latihan per sesi untuk pemeran.', daysFromNow: 21, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Asisten Sutradara', isCritical: false },
  { id: 'tpl-16', stage: 'PERSIAPAN', title: 'Penyiapan Prompt Book', description: 'Mempersiapkan buku panduan catatan sutradara dan dialog.', daysFromNow: 21, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Asisten Sutradara', isCritical: true },

  // Pemeran
  { id: 'tpl-17', stage: 'PERSIAPAN', title: 'Audisi & Cold Reading', description: 'Membaca penggalan naskah saat seleksi pemeran.', daysFromNow: 10, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Pemeran', isCritical: false },
  { id: 'tpl-18', stage: 'PERSIAPAN', title: 'Analisis Karakter', description: 'Menuliskan latar belakang, watak, dan motivasi tokoh yang diperankan.', daysFromNow: 21, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Pemeran', isCritical: true },
  { id: 'tpl-19', stage: 'PERSIAPAN', title: 'Table Reading Awal', description: 'Latihan membaca naskah bersama satu babak penuh.', daysFromNow: 21, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Pemeran', isCritical: false },

  // Semua Koordinator Divisi (Target eksplisit ke 6 peran koordinator)
  { id: 'tpl-20', stage: 'PERSIAPAN', title: 'Jadwal Divisi & Pembagian Kerja Anggota', description: 'Menetapkan jadwal kerja operasional serta pembagian tugas anggota masing-masing divisi.', daysFromNow: 5, priority: 'HIGH', targetScope: 'PERAN', targetRoles: ALL_COORDINATOR_ROLES, isCritical: false },

  // Perlengkapan (Koordinator vs Anggota)
  { id: 'tpl-21', stage: 'PERSIAPAN', title: 'Daftar Properti per Adegan & Estimasi RAB', description: 'Koordinator menyusun inventaris seluruh properti per babak beserta estimasi biaya untuk Bendahara.', daysFromNow: 14, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Koordinator Perlengkapan', isCritical: true },
  { id: 'tpl-21b', stage: 'PERSIAPAN', title: 'Survei Barang & Bahan Properti Awal', description: 'Mendata ketersediaan properti pinjaman sekolah dan bahan pembuatan properti.', daysFromNow: 17, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Anggota Perlengkapan', isCritical: false },

  // Publikasi & Dokumentasi (Koordinator vs Anggota)
  { id: 'tpl-22', stage: 'PERSIAPAN', title: 'Rancangan Kalender Konten & Strategi Publikasi', description: 'Koordinator menyusun jadwal publikasi teaser, poster, tiket, dan pembagian liputan.', daysFromNow: 18, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Koordinator Publikasi', isCritical: true },
  { id: 'tpl-22b', stage: 'PERSIAPAN', title: 'Riset Referensi Visual Poster & Template Konten', description: 'Mengumpulkan referensi desain poster, caption promosi, dan kesiapan perangkat dokumentasi.', daysFromNow: 21, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Anggota Publikasi', isCritical: false },

  // Tata Panggung (Koordinator vs Anggota)
  { id: 'tpl-23', stage: 'PERSIAPAN', title: 'Denah Panggung (Floorplan) & Sketsa Konsep', description: 'Koordinator menggambar floorplan tata letak set dekorasi dan kebutuhan tata cahaya.', daysFromNow: 18, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Koordinator Tata Panggung', isCritical: true },
  { id: 'tpl-23b', stage: 'PERSIAPAN', title: 'Daftar Material & Alat Konstruksi Set', description: 'Menginventarisasi papan, cat, rangka, dan peralatan pertukangan panggung.', daysFromNow: 21, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Anggota Tata Panggung', isCritical: false },

  // Tata Rias (Koordinator vs Anggota)
  { id: 'tpl-24', stage: 'PERSIAPAN', title: 'Moodboard Referensi Gaya Rias Karakter', description: 'Mengumpulkan referensi gaya riasan tiap tokoh sesuai era dan watak naskah.', daysFromNow: 14, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Anggota Tata Rias', isCritical: false },
  { id: 'tpl-25', stage: 'PERSIAPAN', title: 'Face Chart Final Seluruh Pemeran', description: 'Koordinator menetapkan peta rias wajah resmi beserta daftar kebutuhan kosmetik.', daysFromNow: 21, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Koordinator Tata Rias', isCritical: true },

  // Tata Busana (Koordinator vs Anggota)
  { id: 'tpl-26', stage: 'PERSIAPAN', title: 'Costume Chart & Penetapan Swatch Bahan', description: 'Koordinator menyusun desain kostum per karakter dan menyetujui sampel bahan.', daysFromNow: 21, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Koordinator Tata Busana', isCritical: true },
  { id: 'tpl-26b', stage: 'PERSIAPAN', title: 'Pendataan Ukuran Badan Seluruh Pemeran', description: 'Mengukur lingkar badan, panjang baju/celana, dan ukuran sepatu seluruh pemeran.', daysFromNow: 14, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Anggota Tata Busana', isCritical: false },

  // Tata Musik & Suara (Koordinator vs Anggota)
  { id: 'tpl-27', stage: 'PERSIAPAN', title: 'Cue Sheet Awal & Konsep Tata Suara', description: 'Koordinator menyusun daftar rencana masuknya musik pembuka, ilustrasi, transisi, dan efek suara.', daysFromNow: 21, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Koordinator Tata Musik', isCritical: false },
  { id: 'tpl-27b', stage: 'PERSIAPAN', title: 'Kurasi Referensi Audio & Efek Suara', description: 'Mengumpulkan bank file musik ilustrasi, overture, dan efek suara sesuai suasana naskah.', daysFromNow: 17, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Anggota Tata Musik', isCritical: false },


  // --- TAHAP 2: PELAKSANAAN (Wajib Foto Bukti Pengerjaan) ---
  // Pimpinan Produksi
  { id: 'tpl-28', stage: 'PELAKSANAAN', title: 'Rapat Pleno Berkala', description: 'Evaluasi mingguan progres antar divisi.', daysFromNow: 7, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Pimpinan Produksi', isCritical: false, photoHint: 'Foto suasana rapat pleno', photoSearchQuery: 'rapat pleno' },
  { id: 'tpl-29', stage: 'PELAKSANAAN', title: 'Pemantauan Progres Divisi', description: 'Inspeksi langsung ke tempat kerja divisi.', daysFromNow: 10, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Pimpinan Produksi', isCritical: false, photoHint: 'Foto inspeksi lapangan', photoSearchQuery: 'inspeksi' },
  { id: 'tpl-30', stage: 'PELAKSANAAN', title: 'Laporan Progres ke Guru', description: 'Menyerahkan rekap kemajuan produksi kepada guru pengampu.', daysFromNow: 14, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Pimpinan Produksi', isCritical: true, photoHint: 'Foto penyerahan laporan', photoSearchQuery: 'laporan' },
  { id: 'tpl-31', stage: 'PELAKSANAAN', title: 'Tindak Lanjut Hambatan Lintas Divisi', description: 'Menyelesaikan kendala koordinasi antar divisi.', daysFromNow: 5, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Pimpinan Produksi', isCritical: false, photoHint: 'Foto koordinasi pemecahan masalah', photoSearchQuery: 'koordinasi' },

  // Sekretaris
  { id: 'tpl-32', stage: 'PELAKSANAAN', title: 'Notulen Tiap Rapat Pleno', description: 'Dokumentasi hasil keputusan rapat berkala.', daysFromNow: 3, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Sekretaris', isCritical: true, photoHint: 'Foto lembar notulen', photoSearchQuery: 'notulen' },
  { id: 'tpl-33', stage: 'PELAKSANAAN', title: 'Membuka Sesi Presensi', description: 'Mengaktifkan absensi latihan harian.', daysFromNow: 2, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Sekretaris', isCritical: false, photoHint: 'Foto rekap presensi latihan', photoSearchQuery: 'presensi' },
  { id: 'tpl-34', stage: 'PELAKSANAAN', title: 'Broadcast Jadwal Kegiatan', description: 'Menyebarkan informasi agenda harian kelas.', daysFromNow: 2, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Sekretaris', isCritical: false, photoHint: 'Screenshot pengumuman jadwal', photoSearchQuery: 'broadcast' },
  { id: 'tpl-35', stage: 'PELAKSANAAN', title: 'Arsip Dokumen Mingguan', description: 'Menyimpan surat dan rekaman administrasi.', daysFromNow: 7, priority: 'MEDIUM', targetScope: 'PERAN', targetRole: 'Sekretaris', isCritical: false, photoHint: 'Foto map arsip dokumen', photoSearchQuery: 'arsip' },

  // Bendahara
  { id: 'tpl-36', stage: 'PELAKSANAAN', title: 'Pengelolaan Periode Kas & Reminder', description: 'Menagih iuran kas rutin mingguan.', daysFromNow: 7, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Bendahara', isCritical: false, photoHint: 'Foto catatan buku kas', photoSearchQuery: 'kas' },
  { id: 'tpl-37', stage: 'PELAKSANAAN', title: 'Pencatatan Buku Kas', description: 'Mencatat pemasukan dan pengeluaran harian.', daysFromNow: 3, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Bendahara', isCritical: false, photoHint: 'Foto catatan keuangan', photoSearchQuery: 'buku kas' },
  { id: 'tpl-38', stage: 'PELAKSANAAN', title: 'Bukti Nota Diunggah', description: 'Mengunggah foto nota/kwitansi belanja.', daysFromNow: 5, priority: 'MEDIUM', targetScope: 'PERAN', targetRole: 'Bendahara', isCritical: false, photoHint: 'Foto nota belanja asli', photoSearchQuery: 'nota' },
  { id: 'tpl-39', stage: 'PELAKSANAAN', title: 'Pembayaran Pengadaan Sesuai RAB', description: 'Mencairkan dana untuk keperluan divisi.', daysFromNow: 10, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Bendahara', isCritical: true, photoHint: 'Foto bukti transaksi pembayaran', photoSearchQuery: 'pembayaran' },

  // Sutradara
  { id: 'tpl-40', stage: 'PELAKSANAAN', title: 'Latihan Rutin', description: 'Memimpin latihan reading, hafalan, dan blocking.', daysFromNow: 3, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Sutradara', isCritical: false, photoHint: 'Foto proses latihan rutin', photoSearchQuery: 'latihan' },
  { id: 'tpl-41', stage: 'PELAKSANAAN', title: 'Membuka Sesi Presensi Pemeran', description: 'Mencatat kehadiran khusus pemain.', daysFromNow: 3, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Sutradara', isCritical: false, photoHint: 'Foto daftar hadir pemeran', photoSearchQuery: 'presensi pemain' },
  { id: 'tpl-42', stage: 'PELAKSANAAN', title: 'Rapat Artistik Berkala', description: 'Evaluasi perkembangan artistik dengan tim.', daysFromNow: 10, priority: 'MEDIUM', targetScope: 'PERAN', targetRole: 'Sutradara', isCritical: false, photoHint: 'Foto diskusi artistik', photoSearchQuery: 'artistic' },
  { id: 'tpl-43', stage: 'PELAKSANAAN', title: 'Blocking Final', description: 'Menetapkan perpindahan posisi pemain di panggung.', daysFromNow: 28, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Sutradara', isCritical: true, photoHint: 'Foto blocking panggung penuh', photoSearchQuery: 'blocking' },

  // Asisten Sutradara
  { id: 'tpl-44', stage: 'PELAKSANAAN', title: 'Prompt Book Diperbarui', description: 'Mencatat catatan sutradara terbaru.', daysFromNow: 5, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Asisten Sutradara', isCritical: true, photoHint: 'Foto halaman prompt book', photoSearchQuery: 'prompt book' },
  { id: 'tpl-45', stage: 'PELAKSANAAN', title: 'Catatan Latihan', description: 'Mencatat catatan evaluasi latihan hari ini.', daysFromNow: 3, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Asisten Sutradara', isCritical: false, photoHint: 'Foto catatan latihan', photoSearchQuery: 'catatan' },
  { id: 'tpl-46', stage: 'PELAKSANAAN', title: 'Komunikasi Jadwal ke Pemeran', description: 'Memastikan seluruh pemeran hadir tepat waktu.', daysFromNow: 2, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Asisten Sutradara', isCritical: false, photoHint: 'Screenshot grup koordinasi pemeran', photoSearchQuery: 'chat' },

  // Pemeran
  { id: 'tpl-47', stage: 'PELAKSANAAN', title: 'Latihan Rutin', description: 'Mengikuti latihan akting dengan disiplin.', daysFromNow: 3, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Pemeran', isCritical: false, photoHint: 'Foto latihan akting pemeran', photoSearchQuery: 'akting' },
  { id: 'tpl-48', stage: 'PELAKSANAAN', title: 'Uji Hafalan Tiap Babak', description: 'Menyetorkan uji hafalan dialog tanpa teks.', daysFromNow: 14, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Pemeran', isCritical: true, photoHint: 'Foto saat uji hafalan dialog', photoSearchQuery: 'hafalan' },
  { id: 'tpl-49', stage: 'PELAKSANAAN', title: 'Penguasaan Blocking', description: 'Menghafal perpindahan posisi di panggung.', daysFromNow: 28, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Pemeran', isCritical: false, photoHint: 'Foto blocking pemeran', photoSearchQuery: 'posisi panggung' },
  { id: 'tpl-50', stage: 'PELAKSANAAN', title: 'Fitting & Rias', description: 'Uji coba kostum dan tata rias.', daysFromNow: 21, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Pemeran', isCritical: false, photoHint: 'Foto fitting kostum pemeran', photoSearchQuery: 'fitting' },

  // Semua Koordinator Divisi
  { id: 'tpl-51', stage: 'PELAKSANAAN', title: 'Laporan Progres Mingguan ke Atasan', description: 'Koordinator menyampaikan laporan kemajuan kerja divisi dan absensi anggota kepada Pimpinan Produksi.', daysFromNow: 7, priority: 'CRITICAL', targetScope: 'PERAN', targetRoles: ALL_COORDINATOR_ROLES, isCritical: true, photoHint: 'Foto laporan divisi', photoSearchQuery: 'laporan divisi' },

  // Perlengkapan (Koordinator vs Anggota)
  { id: 'tpl-52', stage: 'PELAKSANAAN', title: 'Pengadaan & Fabrikasi Properti', description: 'Membuat, merakit, dan mengecat properti panggung sesuai desain.', daysFromNow: 14, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Anggota Perlengkapan', isCritical: false, photoHint: 'Foto proses pembuatan properti', photoSearchQuery: 'properti' },
  { id: 'tpl-53', stage: 'PELAKSANAAN', title: 'Uji Fungsi & Keamanan Properti', description: 'Koordinator memastikan kekuatan dan keamanan properti saat digunakan di panggung.', daysFromNow: 25, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Koordinator Perlengkapan', isCritical: false, photoHint: 'Foto uji coba properti', photoSearchQuery: 'uji properti' },
  { id: 'tpl-54', stage: 'PELAKSANAAN', title: 'Verifikasi Properti Utama SELESAI 100%', description: 'Koordinator memverifikasi seluruh properti inti tuntas dan siap digunakan latihan blocking.', daysFromNow: 28, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Koordinator Perlengkapan', isCritical: true, photoHint: 'Foto koleksi properti selesai', photoSearchQuery: 'properti selesai' },

  // Publikasi & Dokumentasi (Koordinator vs Anggota)
  { id: 'tpl-55', stage: 'PELAKSANAAN', title: 'Finalisasi & Rilis Poster Utama', description: 'Koordinator memvalidasi konten poster resmi dan menyebarkannya di kanal sekolah.', daysFromNow: 14, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Koordinator Publikasi', isCritical: true, photoHint: 'Foto poster terpasang / digital', photoSearchQuery: 'poster' },
  { id: 'tpl-56', stage: 'PELAKSANAAN', title: 'Produksi Video Teaser Promosi', description: 'Merekam dan menyunting video pendek promosi pementasan kelas.', daysFromNow: 21, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Anggota Publikasi', isCritical: false, photoHint: 'Screenshot teaser video', photoSearchQuery: 'teaser' },
  { id: 'tpl-57', stage: 'PELAKSANAAN', title: 'Pengelolaan & Distribusi Tiket Penonton', description: 'Koordinator membuka pemesanan dan mendata alokasi kursi penonton/undangan.', daysFromNow: 21, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Koordinator Publikasi', isCritical: true, photoHint: 'Foto tiket fisik / digital', photoSearchQuery: 'tiket' },
  { id: 'tpl-58', stage: 'PELAKSANAAN', title: 'Dokumentasi Foto & Video Latihan', description: 'Mengambil foto dan video proses latihan serta pekerjaan belakang layar.', daysFromNow: 7, priority: 'MEDIUM', targetScope: 'PERAN', targetRole: 'Anggota Publikasi', isCritical: false, photoHint: 'Foto dokumentasi latihan', photoSearchQuery: 'dokumentasi latihan' },

  // Tata Panggung (Koordinator vs Anggota)
  { id: 'tpl-59', stage: 'PELAKSANAAN', title: 'Konstruksi & Pengecatan Set Panggung', description: 'Membangun dan mengecat panel dekorasi panggung utama sesuai floorplan.', daysFromNow: 14, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Anggota Tata Panggung', isCritical: false, photoHint: 'Foto proses konstruksi set panggung', photoSearchQuery: 'konstruksi set' },
  { id: 'tpl-60', stage: 'PELAKSANAAN', title: 'Rancangan & Uji Tata Cahaya Panggung', description: 'Koordinator merancang titik lampu sorot, warna pencahayaan, dan menguji kelistrikan panggung.', daysFromNow: 28, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Koordinator Tata Panggung', isCritical: false, photoHint: 'Foto tata lampu panggung', photoSearchQuery: 'lampu panggung' },

  // Tata Rias (Koordinator vs Anggota)
  { id: 'tpl-61', stage: 'PELAKSANAAN', title: 'Tes Alergi Kosmetik Pemeran', description: 'Koordinator memimpin uji keamanan produk kosmetik pada kulit setiap pemeran.', daysFromNow: 14, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Koordinator Tata Rias', isCritical: false, photoHint: 'Foto tes rias / alergi kosmetik', photoSearchQuery: 'tes rias' },
  { id: 'tpl-62', stage: 'PELAKSANAAN', title: 'Persiapan Ruang & Alat Rias', description: 'Menyiapkan meja rias, cermin, kuas, dan penataan kotak kosmetik.', daysFromNow: 14, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Anggota Tata Rias', isCritical: false, photoHint: 'Foto ruang dan perlengkapan rias', photoSearchQuery: 'alat rias' },
  { id: 'tpl-63', stage: 'PELAKSANAAN', title: 'Uji Rias Karakter Lengkap', description: 'Simulasi tata rias karakter lengkap bersama pencahayaan untuk evaluasi Sutradara.', daysFromNow: 21, priority: 'CRITICAL', targetScope: 'PERAN', targetRoles: ['Koordinator Tata Rias', 'Anggota Tata Rias'], isCritical: true, photoHint: 'Foto hasil uji rias pemeran', photoSearchQuery: 'uji rias' },

  // Tata Busana (Koordinator vs Anggota)
  { id: 'tpl-64', stage: 'PELAKSANAAN', title: 'Pemotongan & Penjahitan Kostum', description: 'Melaksanakan pemotongan pola, penjahitan, dan penyesuaian aksesoris kostum pentas.', daysFromNow: 14, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Anggota Tata Busana', isCritical: false, photoHint: 'Foto proses penjahitan kostum', photoSearchQuery: 'jahit kostum' },
  { id: 'tpl-65', stage: 'PELAKSANAAN', title: 'Supervisi Fitting & Persetujuan Kostum', description: 'Koordinator memeriksa hasil fitting seluruh pemeran dan menyetujui kelayakan kostum.', daysFromNow: 28, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Koordinator Tata Busana', isCritical: true, photoHint: 'Foto fitting kostum lengkap', photoSearchQuery: 'fitting kostum' },

  // Tata Musik & Suara (Koordinator vs Anggota)
  { id: 'tpl-66', stage: 'PELAKSANAAN', title: 'Komposisi & Penyuntingan Audio', description: 'Memotong, memadukan, dan menormalisasi volume file musik latar serta efek suara.', daysFromNow: 14, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Anggota Tata Musik', isCritical: false, photoHint: 'Screenshot editor audio / file musik', photoSearchQuery: 'audio' },
  { id: 'tpl-67', stage: 'PELAKSANAAN', title: 'Sinkronisasi Musik dengan Blocking', description: 'Mengikuti latihan blocking untuk menandai durasi serta titik masuk musik.', daysFromNow: 25, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Anggota Tata Musik', isCritical: false, photoHint: 'Foto latihan musik panggung', photoSearchQuery: 'musik panggung' },
  { id: 'tpl-68', stage: 'PELAKSANAAN', title: 'Cue Sheet Final & Pengesahan Audio', description: 'Koordinator memfinalkan urutan pemutaran audio bersama Sutradara.', daysFromNow: 28, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Koordinator Tata Musik', isCritical: true, photoHint: 'Foto lembar cue sheet audio', photoSearchQuery: 'cue sheet' },


  // --- TAHAP 3: PERTUNJUKAN (Kronologis H+1 Run-Through -> H+3 Tech Rehearsal -> H+4 Gladi Resik -> H+5 Hari-H) ---
  // Pimpinan Produksi
  { id: 'tpl-70', stage: 'PERTUNJUKAN', title: 'Memimpin Technical Rehearsal', description: 'Mengawal jalannya gladi teknis cahaya, audio, dan transisi set bersama seluruh koordinator.', daysFromNow: 3, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Pimpinan Produksi', isCritical: false },
  { id: 'tpl-69', stage: 'PERTUNJUKAN', title: 'Keputusan Layak Lanjut & Gladi Resik', description: 'Menilai kesiapan penuh seluruh divisi pada gladi resik sebelum pementasan Hari-H.', daysFromNow: 4, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Pimpinan Produksi', isCritical: true },
  { id: 'tpl-71', stage: 'PERTUNJUKAN', title: 'Koordinasi Pementasan Hari-H', description: 'Pengendalian jalannya pertunjukan dari persiapan backstage hingga tirai tutup.', daysFromNow: 5, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Pimpinan Produksi', isCritical: true },

  // Sekretaris
  { id: 'tpl-74', stage: 'PERTUNJUKAN', title: 'Konfirmasi Tamu Undangan & Guru Penguji', description: 'Mengirim undangan resmi dan mengonfirmasi kehadiran tamu sebelum gladi resik.', daysFromNow: 3, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Sekretaris', isCritical: false },
  { id: 'tpl-73', stage: 'PERTUNJUKAN', title: 'Kelengkapan Dokumen Perizinan Pra-Pentas', description: 'Memastikan surat izin ruang, daftar tamu, dan lembar penilaian penguji siap H-1.', daysFromNow: 4, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Sekretaris', isCritical: true },
  { id: 'tpl-72', stage: 'PERTUNJUKAN', title: 'Presensi Gladi Resik & Pementasan Hari-H', description: 'Absensi ketat seluruh kerabat kerja saat gladi resik dan hari pertunjukan.', daysFromNow: 5, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Sekretaris', isCritical: false },

  // Bendahara
  { id: 'tpl-75', stage: 'PERTUNJUKAN', title: 'Penyelesaian Pembayaran Sewa & Perlengkapan', description: 'Pelunasan uang sewa kostum, peralatan, dan kebutuhan teknis sebelum Technical Rehearsal.', daysFromNow: 2, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Bendahara', isCritical: true },
  { id: 'tpl-76', stage: 'PERTUNJUKAN', title: 'Pajak, Konsumsi & Administrasi Berbiaya', description: 'Penyiapan dana tak terduga dan konsumsi kru untuk gladi resik dan Hari-H.', daysFromNow: 3, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Bendahara', isCritical: false },
  { id: 'tpl-77', stage: 'PERTUNJUKAN', title: 'Pencatatan Kas & Transaksi Hari-H', description: 'Rekap keuangan dan tiket langsung pada hari pertunjukan.', daysFromNow: 5, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Bendahara', isCritical: false },

  // Sutradara
  { id: 'tpl-78', stage: 'PERTUNJUKAN', title: 'Run-Through Penuh', description: 'Gladi kotor pementasan utuh dari awal hingga akhir tanpa terputus.', daysFromNow: 1, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Sutradara', isCritical: true },
  { id: 'tpl-79', stage: 'PERTUNJUKAN', title: 'Technical Rehearsal', description: 'Gladi teknis penyelarasan pencahayaan, suara, set, dan perpindahan properti.', daysFromNow: 3, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Sutradara', isCritical: true },
  { id: 'tpl-80', stage: 'PERTUNJUKAN', title: 'Gladi Resik Penuh', description: 'Simulasi pementasan lengkap dengan kostum, rias, audio, dan tata lampu.', daysFromNow: 4, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Sutradara', isCritical: true },
  { id: 'tpl-81', stage: 'PERTUNJUKAN', title: 'Pementasan Utama (Hari-H)', description: 'Pelaksanaan pementasan teater kelas di hadapan penonton dan dewan penguji.', daysFromNow: 5, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Sutradara', isCritical: true },

  // Asisten Sutradara
  { id: 'tpl-82', stage: 'PERTUNJUKAN', title: 'Cue List Final & Calling Script', description: 'Finalisasi catatan aba-aba masuk pemain, lampu, audio, dan kru panggung saat gladi resik.', daysFromNow: 4, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Asisten Sutradara', isCritical: false },
  { id: 'tpl-83', stage: 'PERTUNJUKAN', title: 'Standby Cue Backstage Hari-H', description: 'Siaga aba-aba panggung (stage manager cueing) di belakang layar selama pentas berlangsung.', daysFromNow: 5, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Asisten Sutradara', isCritical: true },

  // Pemeran
  { id: 'tpl-84', stage: 'PERTUNJUKAN', title: 'Run-Through Akting & Tempo', description: 'Gladi kotor akting menjaga tempo dialog dan transisi antar adegan.', daysFromNow: 1, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Pemeran', isCritical: true },
  { id: 'tpl-85', stage: 'PERTUNJUKAN', title: 'Gladi Resik Kostum & Rias', description: 'Pementasan uji coba penuh dengan kostum, rias karakter, dan mikrofon.', daysFromNow: 4, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Pemeran', isCritical: true },
  { id: 'tpl-86', stage: 'PERTUNJUKAN', title: 'Pementasan Utama (Hari-H)', description: 'Tampil membawakan peran di hadapan penonton dan penguji.', daysFromNow: 5, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Pemeran', isCritical: true },

  // Semua Koordinator Divisi (Tambahan Tahap Pertunjukan agar 4 tahap lengkap)
  { id: 'tpl-100b', stage: 'PERTUNJUKAN', title: 'Briefing Kesiapan Backstage & Ceklist Divisi', description: 'Koordinator memeriksa daftar periksa kesiapan anggota dan peralatan divisi sebelum gladi resik & Hari-H.', daysFromNow: 4, priority: 'CRITICAL', targetScope: 'PERAN', targetRoles: ALL_COORDINATOR_ROLES, isCritical: true },

  // Perlengkapan (Koordinator vs Anggota)
  { id: 'tpl-87', stage: 'PERTUNJUKAN', title: 'Inspeksi Kesiapan 100% Properti Backstage', description: 'Koordinator memverifikasi seluruh properti lengkap dan diberi label per adegan.', daysFromNow: 2, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Koordinator Perlengkapan', isCritical: true },
  { id: 'tpl-88', stage: 'PERTUNJUKAN', title: 'Latihan Pergantian Properti Antar-Adegan', description: 'Simulasi kecepatan kru memindahkan properti saat transisi babak.', daysFromNow: 3, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Anggota Perlengkapan', isCritical: false },
  { id: 'tpl-89', stage: 'PERTUNJUKAN', title: 'Penataan & Operasional Meja Properti Hari-H', description: 'Menata properti di prop table backstage dan menyerahkan ke pemeran sesuai cue.', daysFromNow: 5, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Anggota Perlengkapan', isCritical: false },

  // Publikasi & Dokumentasi (Koordinator vs Anggota)
  { id: 'tpl-90', stage: 'PERTUNJUKAN', title: 'Publikasi Konten Pengingat (H-1)', description: 'Koordinator merilis hitung mundur dan informasi pintu dibuka (open gate).', daysFromNow: 4, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Koordinator Publikasi', isCritical: false },
  { id: 'tpl-91', stage: 'PERTUNJUKAN', title: 'Liputan Foto & Perekaman Video Hari-H', description: 'Mengabadikan foto panggung dan merekam video penuh pementasan.', daysFromNow: 5, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Anggota Publikasi', isCritical: true },

  // Tata Panggung (Koordinator vs Anggota)
  { id: 'tpl-92', stage: 'PERTUNJUKAN', title: 'Uji Kekuatan & Keamanan Set Panggung', description: 'Koordinator melakukan inspeksi keselamatan konstruksi dekorasi panggung.', daysFromNow: 2, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Koordinator Tata Panggung', isCritical: false },
  { id: 'tpl-93', stage: 'PERTUNJUKAN', title: 'Penataan Set Siap Technical Rehearsal', description: 'Memasang dan mengunci seluruh panel set dekorasi sebelum gladi teknis.', daysFromNow: 3, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Anggota Tata Panggung', isCritical: true },
  { id: 'tpl-94', stage: 'PERTUNJUKAN', title: 'Kalibrasi & Operasi Cue Lampu', description: 'Koordinator menyetel fokus lampu sorot dan mengawal cue tata cahaya saat gladi resik & pentas.', daysFromNow: 4, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Koordinator Tata Panggung', isCritical: true },

  // Tata Rias (Koordinator vs Anggota)
  { id: 'tpl-95', stage: 'PERTUNJUKAN', title: 'Eksekusi Rias Pemeran Gladi Resik & Pentas', description: 'Merias seluruh pemeran sesuai face chart tepat waktu sebelum panggilan panggung.', daysFromNow: 4, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Anggota Tata Rias', isCritical: true },
  { id: 'tpl-96', stage: 'PERTUNJUKAN', title: 'Inspeksi Akhir & Touch-Up Riasan Hari-H', description: 'Koordinator memastikan konsistensi riasan di bawah lampu sorot dan melakukan touch-up.', daysFromNow: 5, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Koordinator Tata Rias', isCritical: false },

  // Tata Busana (Koordinator vs Anggota)
  { id: 'tpl-97', stage: 'PERTUNJUKAN', title: 'Latihan Pergantian Cepat Kostum (Quick-Change)', description: 'Simulasi ganti kostum cepat dan penataan urutan gantungan kostum antar babak.', daysFromNow: 3, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Anggota Tata Busana', isCritical: false },
  { id: 'tpl-98', stage: 'PERTUNJUKAN', title: 'Perawatan & Inspeksi Kerapian Kostum Hari-H', description: 'Koordinator mengecek penyetrikaan, kelengkapan peniti/aksesoris, dan kesiapan pakai kostum.', daysFromNow: 4, priority: 'MEDIUM', targetScope: 'PERAN', targetRole: 'Koordinator Tata Busana', isCritical: false },

  // Tata Musik & Suara (Koordinator vs Anggota)
  { id: 'tpl-99', stage: 'PERTUNJUKAN', title: 'Check Sound, Uji Mikrofon & Mixer', description: 'Koordinator menguji kejernihan mikrofon, keseimbangan volume, dan kesiapan pengeras suara.', daysFromNow: 3, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Koordinator Tata Musik', isCritical: true },
  { id: 'tpl-100', stage: 'PERTUNJUKAN', title: 'Operasional Pemutaran Cue Musik Hari-H', description: 'Menjalankan pemutaran musik latar dan efek suara secara presisi mengikuti aba-aba pementasan.', daysFromNow: 5, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Anggota Tata Musik', isCritical: false },


  // --- TAHAP 4: PASCA PRODUKSI ---
  // Pimpinan Produksi
  { id: 'tpl-101', stage: 'PASCA', title: 'Rapat Evaluasi', description: 'Evaluasi menyeluruh keberhasilan pentas.', daysFromNow: 3, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Pimpinan Produksi', isCritical: false },
  { id: 'tpl-102', stage: 'PASCA', title: 'Laporan Akhir Produksi', description: 'Menyerahkan dokumen portofolio produksi.', daysFromNow: 7, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Pimpinan Produksi', isCritical: true },
  { id: 'tpl-103', stage: 'PASCA', title: 'Penyelesaian Pengembalian Fasilitas', description: 'Mengembalikan kunci atau ruang pinjaman.', daysFromNow: 3, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Pimpinan Produksi', isCritical: false },

  // Sekretaris
  { id: 'tpl-104', stage: 'PASCA', title: 'Arsip Dokumentasi', description: 'Menyimpan seluruh berkas digital dan fisik.', daysFromNow: 5, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Sekretaris', isCritical: false },
  { id: 'tpl-105', stage: 'PASCA', title: 'Notulen Evaluasi', description: 'Mencatat hasil evaluasi akhir.', daysFromNow: 4, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Sekretaris', isCritical: false },
  { id: 'tpl-106', stage: 'PASCA', title: 'Laporan Administrasi', description: 'Rekap akhir surat-menyurat kelas.', daysFromNow: 7, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Sekretaris', isCritical: true },

  // Bendahara
  { id: 'tpl-107', stage: 'PASCA', title: 'Rekap Saldo Akhir', description: 'Menghitung sisa kas dan pembagian saldo.', daysFromNow: 3, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Bendahara', isCritical: false },
  { id: 'tpl-108', stage: 'PASCA', title: 'Laporan Keuangan', description: 'Rincian neraca pemasukan dan pengeluaran.', daysFromNow: 5, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Bendahara', isCritical: false },
  { id: 'tpl-109', stage: 'PASCA', title: 'LPJ Keuangan', description: 'Laporan Pertanggungjawaban Keuangan final.', daysFromNow: 7, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Bendahara', isCritical: true },

  // Sutradara
  { id: 'tpl-110', stage: 'PASCA', title: 'Evaluasi Penyutradaraan', description: 'Refleksi proses penciptaan artistik.', daysFromNow: 3, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Sutradara', isCritical: false },
  { id: 'tpl-111', stage: 'PASCA', title: 'Catatan Evaluasi Akhir', description: 'Laporan akhir bidang penyutradaraan.', daysFromNow: 7, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Sutradara', isCritical: true },

  // Asisten Sutradara
  { id: 'tpl-112', stage: 'PASCA', title: 'Catatan Evaluasi', description: 'Review catatan asisten sutradara.', daysFromNow: 3, priority: 'MEDIUM', targetScope: 'PERAN', targetRole: 'Asisten Sutradara', isCritical: false },
  { id: 'tpl-113', stage: 'PASCA', title: 'Arsip Prompt Book', description: 'Menyerahkan prompt book ke guru.', daysFromNow: 5, priority: 'MEDIUM', targetScope: 'PERAN', targetRole: 'Asisten Sutradara', isCritical: false },

  // Pemeran
  { id: 'tpl-114', stage: 'PASCA', title: 'Refleksi Diri', description: 'Menuliskan pengalaman dan pembelajaran peran.', daysFromNow: 3, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Pemeran', isCritical: false },
  { id: 'tpl-115', stage: 'PASCA', title: 'Evaluasi Akhir', description: 'Penilaian proses pementasan secara pribadi.', daysFromNow: 7, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Pemeran', isCritical: false },

  // Semua Koordinator Divisi
  { id: 'tpl-116', stage: 'PASCA', title: 'Laporan Akhir & Evaluasi Divisi', description: 'Koordinator menyusun laporan akhir kinerja divisi, kendala, dan serah terima inventaris.', daysFromNow: 7, priority: 'CRITICAL', targetScope: 'PERAN', targetRoles: ALL_COORDINATOR_ROLES, isCritical: true },

  // Anggota Divisi Teknis (Eksekusi Pasca & Pengembalian)
  { id: 'tpl-117', stage: 'PASCA', title: 'Inventaris & Pengembalian Properti', description: 'Mengumpulkan, mengecek kondisi, dan mengembalikan seluruh properti pinjaman.', daysFromNow: 5, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Anggota Perlengkapan', isCritical: false },
  { id: 'tpl-118', stage: 'PASCA', title: 'Unggah Galeri & Video Pertunjukan', description: 'Menyunting serta mengunggah video penuh pementasan dan foto galeri ke arsip Drive.', daysFromNow: 5, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Anggota Publikasi', isCritical: false },
  { id: 'tpl-119', stage: 'PASCA', title: 'Strike & Pembongkaran Set Panggung', description: 'Membongkar dekorasi, melepas kabel lampu, dan membersihkan area panggung.', daysFromNow: 2, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Anggota Tata Panggung', isCritical: false },
  { id: 'tpl-120', stage: 'PASCA', title: 'Pembersihan & Inventaris Alat Rias', description: 'Mencuci kuas rias, mensterilkan spons, dan merapikan kotak kosmetik.', daysFromNow: 5, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Anggota Tata Rias', isCritical: false },
  { id: 'tpl-121', stage: 'PASCA', title: 'Pencucian & Pengembalian Kostum', description: 'Mencuci, menyetrika, mendata ulang, dan mengembalikan kostum sewa.', daysFromNow: 5, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Anggota Tata Busana', isCritical: false },
  { id: 'tpl-122', stage: 'PASCA', title: 'Pengarsipan Master Audio & Peralatan Suara', description: 'Menyimpan master file musik pementasan dan mengembalikan mikrofon/kabel audio.', daysFromNow: 5, priority: 'MEDIUM', targetScope: 'PERAN', targetRole: 'Anggota Tata Musik', isCritical: false },

  // --- 12 Arsip Template Legacy ---
  { id: 'tpl-123', stage: 'PERSIAPAN', title: 'Penyusunan Master Timeline Produksi (Legacy)', description: 'Menetapkan jadwal produksi lengkap dari persiapan hingga pasca pementasan.', daysFromNow: 3, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Pimpinan Produksi', isCritical: true, isLegacy: true },
  { id: 'tpl-124', stage: 'PERSIAPAN', title: 'Pengajuan RAB Awal Seluruh Divisi (Legacy)', description: 'Mengumpulkan estimasi kebutuhan biaya dari seluruh koordinator divisi.', daysFromNow: 5, priority: 'CRITICAL', targetScope: 'PERAN', targetRole: 'Bendahara', isCritical: true, isLegacy: true },
  { id: 'tpl-125', stage: 'PERSIAPAN', title: 'Konsep Penyutradaraan & Casting Pemeran (Legacy)', description: 'Menentukan pembagian peran dan visi artistik naskah teater.', daysFromNow: 4, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Sutradara', isCritical: true, isLegacy: true },
  { id: 'tpl-126', stage: 'PERSIAPAN', title: 'Sketsa Awal Tata Panggung (Legacy)', description: 'Membuat denah floorplan dan desain visual panggung.', daysFromNow: 7, priority: 'MEDIUM', targetScope: 'DIVISI', targetDivision: 'Tata Panggung', isCritical: false, isLegacy: true },
  { id: 'tpl-127', stage: 'PERSIAPAN', title: 'Draft Face Chart Karakter (Legacy)', description: 'Merancang sketsa rias per karakter utama dan figuran.', daysFromNow: 7, priority: 'MEDIUM', targetScope: 'DIVISI', targetDivision: 'Tata Rias', isCritical: false, isLegacy: true },
  { id: 'tpl-128', stage: 'PERSIAPAN', title: 'Pengukuran & Desain Kostum Pemeran (Legacy)', description: 'Mencatat ukuran badan dan referensi model kostum setiap aktor.', daysFromNow: 7, priority: 'MEDIUM', targetScope: 'DIVISI', targetDivision: 'Tata Busana', isCritical: false, isLegacy: true },
  { id: 'tpl-129', stage: 'PELAKSANAAN', title: 'Bedah Naskah & Hafalan Dialog Babak 1-2 (Legacy)', description: 'Setor rekaman/foto latihan penguasaan dialog tanpa teks.', daysFromNow: 5, priority: 'HIGH', targetScope: 'PERAN', targetRole: 'Pemeran', isCritical: true, photoHint: 'Foto latihan bedah naskah', photoSearchQuery: 'bedah naskah', isLegacy: true },
  { id: 'tpl-130', stage: 'PELAKSANAAN', title: 'Produksi Properti Utama Panggung (Legacy)', description: 'Unggah foto progres pembuatan dan pengecatan properti adegan.', daysFromNow: 6, priority: 'HIGH', targetScope: 'DIVISI', targetDivision: 'Perlengkapan', isCritical: false, photoHint: 'Foto properti panggung', photoSearchQuery: 'properti', isLegacy: true },
  { id: 'tpl-131', stage: 'PELAKSANAAN', title: 'Rilis Poster Resmi & Teaser Publikasi (Legacy)', description: 'Publikasi materi promosi pementasan kelas di mading & media sosial sekolah.', daysFromNow: 7, priority: 'MEDIUM', targetScope: 'DIVISI', targetDivision: 'Publikasi & Dokumentasi', isCritical: false, photoHint: 'Foto poster rilis', photoSearchQuery: 'poster', isLegacy: true },
  { id: 'tpl-132', stage: 'PELAKSANAAN', title: 'Finalisasi Cue Sheet & File Audio (Legacy)', description: 'Melengkapi seluruh 10 jenis musik cue dengan volume dan durasi tepat.', daysFromNow: 6, priority: 'HIGH', targetScope: 'DIVISI', targetDivision: 'Tata Musik & Suara', isCritical: true, photoHint: 'Foto cue sheet audio', photoSearchQuery: 'audio', isLegacy: true },
  { id: 'tpl-133', stage: 'PERTUNJUKAN', title: 'Technical Rehearsal & Gladi Resik (Legacy)', description: 'Sinkronisasi pencahayaan, audio cue, pergantian properti, dan kostum penuh.', daysFromNow: 3, priority: 'CRITICAL', targetScope: 'SEMUA', isCritical: true, isLegacy: true },
  { id: 'tpl-134', stage: 'PASCA', title: 'Laporan Pertanggungjawaban (LPJ) Produksi & Keuangan (Legacy)', description: 'Menyerahkan rekap akhir kas, realisasi RAB, dan evaluasi pentas.', daysFromNow: 5, priority: 'CRITICAL', targetScope: 'PERAN', targetRoles: CORE_OFFICER_ROLES, isCritical: true, isLegacy: true },
];

// 12 Classes for SMP Negeri 10 Samarinda (~33-34 students/class = ~400 students)
export const SEED_CLASSES: Omit<SchoolClass, 'createdAt' | 'updatedAt'>[] = [
  { id: 'cls-9a', name: 'Kelas IX-A', code: 'TEATER9A', troupeName: 'Teater Mahakam 9A', teacherId: '', academicYear: '2025/2026', isActive: true },
  { id: 'cls-9b', name: 'Kelas IX-B', code: 'TEATER9B', troupeName: 'Teater Pesut Etam 9B', teacherId: '', academicYear: '2025/2026', isActive: true },
  { id: 'cls-9c', name: 'Kelas IX-C', code: 'TEATER9C', troupeName: 'Teater Tepian 9C', teacherId: '', academicYear: '2025/2026', isActive: true },
  { id: 'cls-9d', name: 'Kelas IX-D', code: 'TEATER9D', troupeName: 'Teater Samarinda 9D', teacherId: '', academicYear: '2025/2026', isActive: true },
  { id: 'cls-9e', name: 'Kelas IX-E', code: 'TEATER9E', troupeName: 'Teater Mandau 9E', teacherId: '', academicYear: '2025/2026', isActive: true },
  { id: 'cls-9f', name: 'Kelas IX-F', code: 'TEATER9F', troupeName: 'Teater Anggrek Hitam 9F', teacherId: '', academicYear: '2025/2026', isActive: true },
  { id: 'cls-9g', name: 'Kelas IX-G', code: 'TEATER9G', troupeName: 'Teater Lampion 9G', teacherId: '', academicYear: '2025/2026', isActive: true },
  { id: 'cls-9h', name: 'Kelas IX-H', code: 'TEATER9H', troupeName: 'Teater Ruhui Rahayu 9H', teacherId: '', academicYear: '2025/2026', isActive: true },
  { id: 'cls-9i', name: 'Kelas IX-I', code: 'TEATER9I', troupeName: 'Teater Enggang 9I', teacherId: '', academicYear: '2025/2026', isActive: true },
  { id: 'cls-9j', name: 'Kelas IX-J', code: 'TEATER9J', troupeName: 'Teater Belian 9J', teacherId: '', academicYear: '2025/2026', isActive: true },
  { id: 'cls-9k', name: 'Kelas IX-K', code: 'TEATER9K', troupeName: 'Teater Sarung 9K', teacherId: '', academicYear: '2025/2026', isActive: true },
  { id: 'cls-9l', name: 'Kelas IX-L', code: 'TEATER9L', troupeName: 'Teater Nusantara 9L', teacherId: '', academicYear: '2025/2026', isActive: true },
];

const FORBIDDEN_WORDS = ['anjing', 'babi', 'bangsat', 'kontol', 'memek', 'asu', 'tolol', 'goblok', 'bajingan'];

export function containsForbiddenWords(text: string): boolean {
  const lower = text.toLowerCase();
  return FORBIDDEN_WORDS.some((w) => new RegExp(`\\b${w}\\b`, 'i').test(lower));
}

export function getPredicate(score: number): { letter: string; label: string; colorClass: string } {
  if (score >= 90) return { letter: 'A', label: 'Sangat Baik', colorClass: 'text-emerald-500' };
  if (score >= 80) return { letter: 'B', label: 'Baik', colorClass: 'text-blue-500' };
  if (score >= 70) return { letter: 'C', label: 'Cukup', colorClass: 'text-amber-500' };
  if (score >= 60) return { letter: 'D', label: 'Perlu Bimbingan', colorClass: 'text-orange-500' };
  return { letter: 'E', label: 'Kurang', colorClass: 'text-rose-500' };
}

export const SCHOOL_LOGO_URL = '/assets/aistudio/1000626431_4832d60c_4832d60c.png';
export const MAPEL_LOGO_URL = '/assets/aistudio/1000626434_684c1e39_684c1e39.png';

export interface GuideFaqItem {
  q: string;
  a: string;
  category: string;
}

export const GENERAL_FAQS: GuideFaqItem[] = [
  {
    category: 'Penilaian 360°',
    q: 'Bagaimana cara membuka Rapor Nilai 360° saya?',
    a: 'Buka modul Penilaian Rekan & Tim, lalu lengkapi seluruh penilaian rekan, atasan, dan bawahan sesuai peran Anda. Setelah 100% tuntas, Rapor Saya otomatis terbuka.',
  },
  {
    category: 'Penilaian 360°',
    q: 'Bagaimana nilai Tanggung Jawab, Kehadiran, dan Kedisiplinan dihitung?',
    a: 'Ketiganya dihitung otomatis oleh sistem dari ketepatan pengumpulan tugas/deadline serta rekap presensi sesi latihan pada tahap aktif.',
  },
  {
    category: 'Kerabat Kerja',
    q: 'Bagaimana cara mengunggah dan melindungi foto profil Kerabat Kerja?',
    a: 'Siswa maupun guru dapat mengunggah foto langsung lewat tombol Unggah Foto Saya di Kerabat Kerja atau dock kanan bawah. Foto dikompresi otomatis agar hemat kuota dan dilindungi fitur anti-screenshot tanpa tombol unduh.',
  },
  {
    category: 'Kuota & Akses',
    q: 'Bagaimana cara menghemat kuota baca & tulis Firebase untuk 400 pengguna?',
    a: 'Sistem menggunakan cache lokal memori TTL 4–15 menit dan pembacaan on-demand. Hindari menekan muat ulang terus-menerus kecuali saat menyinkronkan data baru.',
  },
  {
    category: 'Pendaftaran',
    q: 'Apa fungsi Kode Kelas Resmi saat mendaftar?',
    a: 'Kode kelas (contoh: TEATER9A s/d TEATER9L) memastikan siswa masuk ke kelas yang tepat sehingga data kerabat kerja, jadwal, dan tugas terisolasi rapi per kelas.',
  },
  {
    category: 'Aduan',
    q: 'Apakah laporan di Aduan & Aspirasi bisa dikirim secara anonim?',
    a: 'Ya. Centang opsi Kirim sebagai Anonim saat mengisi form aduan agar identitas pelapor disembunyikan dan pesan langsung masuk ke Guru Pengampu.',
  },
];

