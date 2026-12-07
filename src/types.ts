export type UserRole =
  | 'Super Admin'
  | 'Admin'
  | 'Guru Pengampu'
  | 'Pimpinan Produksi'
  | 'Sekretaris'
  | 'Bendahara'
  | 'Sutradara'
  | 'Asisten Sutradara'
  | 'Koordinator Perlengkapan'
  | 'Koordinator Publikasi'
  | 'Koordinator Tata Panggung'
  | 'Koordinator Tata Rias'
  | 'Koordinator Tata Busana'
  | 'Koordinator Tata Musik'
  | 'Anggota Perlengkapan'
  | 'Anggota Publikasi'
  | 'Anggota Tata Panggung'
  | 'Anggota Tata Rias'
  | 'Anggota Tata Busana'
  | 'Anggota Tata Musik'
  | 'Pemeran';

export type ProductionStage = 'PERSIAPAN' | 'PELAKSANAAN' | 'PERTUNJUKAN' | 'PASCA';
export type AssessorCategory = 'GURU' | 'ATASAN' | 'REKAN' | 'BAWAHAN';

export interface UserProfile {
  uid: string;
  name: string;
  displayName?: string;
  email: string;
  role: UserRole;
  divisionId?: string;
  divisionName?: string;
  classId: string;
  classIds?: string[];
  className?: string;
  photoUrl?: string;
  photoURL?: string;
  phone?: string;
  nis?: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SchoolClass {
  id: string;
  name: string;
  code: string;
  troupeName: string;
  troupeLogo?: string;
  kerabatKerja?: string;
  kerabatLogo?: string;
  teacherId: string;
  teacherName?: string;
  academicYear: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface StageDeadlineEntry {
  enabled: boolean;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  notes?: string;
  assessmentEnabled: boolean;
  assessmentStartDate: string;
  assessmentStartTime: string;
  assessmentEndDate: string;
  assessmentEndTime: string;
}

export interface StageManagerConfig {
  id?: string;
  currentStage: ProductionStage;
  stageDeadlines: Record<ProductionStage, StageDeadlineEntry>;
  updatedAt: string;
  updatedBy?: string;
  updatedByName?: string;
}

export interface AssessorWeightsConfig {
  id?: string;
  stageWeights: Record<ProductionStage, number>;
  roleWeights: Record<string, Record<AssessorCategory, number>>;
  weights?: Record<string, Record<AssessorCategory, number>>;
  updatedAt: string;
}

export interface BroadcastItem {
  id: string;
  classId: string;
  title: string;
  message: string;
  content?: string;
  category?: 'PENGUMUMAN' | 'INFO' | 'URGENT' | 'JADWAL' | 'KEUANGAN' | string;
  isPinned?: boolean;
  photoUrl?: string;
  photoUrls?: string[];
  linkUrl?: string;
  linkLabel?: string;
  senderId?: string;
  senderName?: string;
  senderRole?: string;
  authorId?: string;
  authorName?: string;
  authorRole?: string;
  priority: 'LOW' | 'MEDIUM' | 'NORMAL' | 'HIGH' | 'PENTING' | 'URGENT';
  createdAt: string;
}

export interface NotificationItem {
  id: string;
  userId: string;
  classId: string;
  title: string;
  message: string;
  category: 'Tugas' | 'Feedback' | 'Reminder' | 'Pengumuman' | 'Nilai' | 'Urgent' | 'Sistem' | 'Keuangan';
  read: boolean;
  link?: string;
  createdAt: string;
}

export interface AttendanceSession {
  id: string;
  classId: string;
  stage: ProductionStage;
  date: string;
  title: string;
  activityType: 'Rapat' | 'Latihan' | 'Gladi' | 'Pementasan' | 'Lainnya';
  targetScope: 'SEMUA' | 'PENGURUS_INTI' | 'PEMAIN_MUSIK' | 'DIVISI' | 'PERAN' | 'CUSTOM';
  targetDivision?: string;
  targetRole?: string;
  targetUserIds?: string[];
  isOpen: boolean;
  createdBy: string;
  creatorName: string;
  creatorRole: string;
  createdAt: string;
  closedAt?: string;
  autoMarkedCount?: number;
  expectedCount?: number;
}

export interface AttendanceRecord {
  id: string;
  sessionId: string;
  studentId: string;
  studentName: string;
  classId: string;
  status: 'Hadir' | 'Izin' | 'Sakit' | 'Alpa';
  timestamp: string;
  isOnBehalf?: boolean;
  filledByName?: string;
  autoMarked?: boolean;
}

export interface ScheduleItem {
  id: string;
  classId: string;
  title: string;
  startAt: string;
  endAt: string;
  location: string;
  type: 'Rapat' | 'Latihan' | 'Gladi' | 'Pementasan' | 'Lainnya';
  createdBy: string;
  createdAt: string;
}

export interface ScheduleConfirmation {
  id: string;
  scheduleId: string;
  userId: string;
  userName: string;
  classId: string;
  status: 'HADIR' | 'BERHALANGAN' | 'TIDAK_HADIR';
  createdAt: string;
  confirmedAt?: string;
}

export interface PhotoEvidence {
  dataUrl: string;
  caption: string;
  fileName: string;
  sizeBytes: number;
}

export interface DeadlineItem {
  id: string;
  classId: string;
  stage: ProductionStage;
  title: string;
  description: string;
  dueDate: string;
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  targetScope: 'SEMUA' | 'PERAN' | 'DIVISI' | 'CUSTOM';
  targetDivision?: string;
  targetRole?: string;
  targetRoles?: string[];
  targetUserIds?: string[];
  isCritical?: boolean;
  status: 'PENDING' | 'CANCELLED';
  carriedOverFrom?: ProductionStage;
  createdBy: string;
  createdAt: string;
}

export interface DeadlineSubmission {
  id: string;
  deadlineId: string;
  studentId: string;
  studentName: string;
  classId: string;
  status: 'BELUM' | 'SELESAI' | 'TERLAMBAT';
  submittedAt: string;
  feedback?: string;
  feedbackBy?: string;
  photos?: PhotoEvidence[];
  evidencePhotos?: PhotoEvidence[];
  note?: string;
  proofNote?: string;
  link?: string;
  proofUrl?: string;
}

export interface KasSetting {
  id: string;
  classId: string;
  title: string;
  amount: number;
  period: string;
  periodType?: 'WEEKLY' | 'BIWEEKLY' | 'TEN_DAYS' | 'MANUAL';
  description?: string;
  active: boolean;
  deadline: string;
  createdBy: string;
  creatorName?: string;
  createdAt: string;
}

export interface KasPeriod {
  id: string;
  kasId: string;
  classId: string;
  periodNumber: number;
  label: string;
  startDate: string;
  endDate: string;
  deadline: string;
  createdAt: string;
}

export interface KasPayment {
  id: string;
  kasId: string;
  periodId?: string;
  studentId: string;
  studentName: string;
  classId: string;
  paid: boolean;
  paidAt?: string;
  amount?: number;
  notes?: string;
  recordedBy?: string;
  verifiedBy?: string;
  createdAt: string;
}

export interface CashEntry {
  id: string;
  classId: string;
  type: 'INCOME' | 'EXPENSE';
  category: 'DIVISI' | 'PERAN' | 'UMUM' | string;
  targetName: string;
  itemName: string;
  qty: number;
  unit: string;
  amount: number;
  notes?: string;
  date: string;
  createdBy: string;
  creatorName: string;
  createdAt: string;
}

export interface AssessmentItem {
  id: string;
  classId: string;
  productionId: string;
  studentId: string;
  studentName: string;
  studentRole: string;
  studentDivision: string;
  assessorId: string;
  assessorName: string;
  assessorRole: string;
  assessorCategory: AssessorCategory;
  stage: ProductionStage;
  scores: Record<string, number>;
  autoScores?: {
    tanggung_jawab?: number;
    kehadiran?: number;
    kedisiplinan?: number;
  };
  totalScore: number;
  comment: string;
  isFinal: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface AssessmentHistoryItem {
  id: string;
  classId: string;
  assessmentId: string;
  studentId: string;
  studentName?: string;
  editedBy: string;
  editedByName?: string;
  action: 'UPDATE' | 'DELETE' | 'VALIDATE';
  previousScore?: number;
  newScore?: number;
  reason?: string;
  createdAt: string;
}

export interface AnomalyFlag {
  assessment: AssessmentItem;
  reasons: string[];
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
}

export interface PropertyItem {
  id: string;
  classId: string;
  name: string;
  scene: string;
  description: string;
  status: 'BELUM' | 'PROSES' | 'SELESAI';
  assignedTo?: string;
  notes?: string;
  photoUrl?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface MusicCueItem {
  id: string;
  classId: string;
  scene: string;
  cueType: string;
  title: string;
  audioUrl: string;
  volume: number;
  duration: string;
  notes: string;
  createdAt: string;
}

export interface FaceChartItem {
  id: string;
  classId: string;
  characterName: string;
  actorName: string;
  moodboard: string[];
  designNotes: string;
  products: string;
  status: 'DRAFT' | 'APPROVED' | 'APPLIED';
  createdAt: string;
  updatedAt?: string;
}

export interface CostumeItem {
  id: string;
  classId: string;
  actorName: string;
  characterName: string;
  design?: string[];
  measurements: Record<string, string>;
  status: 'BELUM' | 'DESAIN' | 'POTONG' | 'JAHIT' | 'FITTING' | 'SELESAI';
  notes: string;
  createdAt: string;
  updatedAt?: string;
}

export interface RabItem {
  id: string;
  classId: string;
  division: string;
  targetName?: string;
  category: string;
  itemName: string;
  quantity: number;
  qty?: number;
  unit?: string;
  unitPrice: number;
  totalPrice: number;
  status: 'ESTIMASI' | 'DISETUJUI' | 'DIBAYAR' | 'REALISASI';
  notes?: string;
  createdAt: string;
  updatedAt?: string;
  createdBy?: string;
  creatorName?: string;
}

export interface RabDocumentItem {
  id: string;
  classId: string;
  title: string;
  fileUrl: string;
  fileName: string;
  version: number;
  signedByPimpro?: boolean;
  pimproSignature?: string;
  signedAtPimpro?: string;
  signedByBendahara?: boolean;
  bendaharaSignature?: string;
  signedAtBendahara?: string;
  uploadedAt?: string;
  createdAt: string;
  uploadedBy: string;
  uploaderName: string;
}

export interface EquipmentItem {
  id: string;
  classId: string;
  name: string;
  category: string;
  quantity: number;
  condition: 'BAIK' | 'RUSAK_RINGAN' | 'RUSAK_BERAT';
  notes?: string;
  isSchoolWide?: boolean;
  isCustom?: boolean;
  createdAt?: string;
}

export interface BookingItem {
  id: string;
  classId: string;
  className?: string;
  sessionId?: string;
  equipmentId?: string;
  equipmentName: string;
  equipmentCategory?: string;
  purpose: string;
  bookerName: string;
  bookerId: string;
  bookedBy?: string;
  bookerRole?: string;
  bookerDivision?: string;
  bookerPhone?: string;
  date: string;
  startTime: string;
  endTime: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED' | 'CHECKED_OUT' | 'RETURNED' | 'OVERDUE';
  approvedBy?: string;
  approvedAt?: string;
  rejectionReason?: string;
  photoOut?: string;
  photoIn?: string;
  checkoutPhotoUrl?: string;
  returnPhotoUrl?: string;
  returnCondition?: 'BAIK' | 'RUSAK_RINGAN' | 'RUSAK_BERAT';
  notes?: string;
  createdAt: string;
}

export interface NotulensiItem {
  id: string;
  classId: string;
  title: string;
  date: string;
  startTime: string;
  endTime: string;
  location: string;
  agenda: string;
  discussion: string;
  decisions: string;
  attendees: string[];
  attachmentUrl?: string;
  attachmentName?: string;
  createdBy: string;
  creatorName: string;
  creatorRole?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface DocumentItem {
  id: string;
  classId: string;
  title: string;
  url: string;
  fileUrl?: string;
  category: 'Naskah' | 'Proposal' | 'RAB' | 'LPJ' | 'Notulen' | 'Foto/Video' | 'Lainnya' | string;
  uploadedBy: string;
  uploaderName: string;
  createdAt: string;
}

export interface ScriptItem {
  id: string;
  classId: string;
  title: string;
  url: string;
  fileUrl?: string;
  notes: string;
  uploadedBy: string;
  createdAt: string;
}

export interface MusicReferenceItem {
  id: string;
  classId: string;
  title: string;
  url: string;
  audioUrl?: string;
  category: 'PEMBUKA' | 'PENUTUP' | 'ILUSTRASI' | 'TRANSISI' | 'TARI' | 'LAINNYA' | string;
  source: 'SANDIMA' | 'TRADISIONAL' | 'MODERN' | 'EKSTERNAL' | 'LAINNYA' | string;
  notes?: string;
  createdAt: string;
}

export interface PromptBookItem {
  id: string;
  classId: string;
  sceneNumber: string;
  sceneTitle: string;
  blocking: string;
  cues: string;
  notes?: string;
  createdAt: string;
}

export interface ComplaintItem {
  id: string;
  classId: string;
  studentId: string;
  studentName: string;
  category?: string;
  subject: string;
  message: string;
  title?: string;
  description?: string;
  evidenceUrl?: string;
  isAnonymous: boolean;
  status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED';
  teacherResponse?: string;
  respondedBy?: string;
  respondedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface TimelineConfigItem {
  id: string;
  classId: string;
  title: string;
  description: string;
  startDate: string;
  endDate: string;
  createdBy: string;
  creatorName: string;
  createdAt: string;
  updatedAt?: string;
}

export interface TimelineWeekItem {
  id: string;
  classId: string;
  timelineId: string;
  weekNumber: number;
  startDate: string;
  endDate: string;
  label: string;
  title: string;
  description: string;
  phase: ProductionStage;
  status: 'PLANNED' | 'ONGOING' | 'DONE';
  createdBy: string;
  creatorName: string;
  createdAt: string;
  updatedAt?: string;
}

export interface DivisionScheduleItem {
  id: string;
  classId: string;
  divisionName: string;
  title: string;
  description?: string;
  date: string;
  time?: string;
  location?: string;
  createdBy: string;
  creatorName: string;
  createdAt: string;
}

export interface ContentScheduleItem {
  id: string;
  classId: string;
  category: string;
  title: string;
  platform: string;
  date: string;
  status: 'DRAFT' | 'APPROVED' | 'POSTED';
  pic: string;
  notes?: string;
  authorName: string;
  authorId: string;
  createdAt: string;
  updatedAt?: string;
}

export interface DirectorTimelineItem {
  id: string;
  classId: string;
  title: string;
  date: string;
  phase: string;
  notes?: string;
  authorName: string;
  authorRole?: string;
  createdAt: string;
}

export interface CrossClassMessageItem {
  id: string;
  classId?: string;
  senderId: string;
  senderName: string;
  senderRole: string;
  senderClassId: string;
  senderClassName: string;
  title: string;
  content: string;
  priority: 'NORMAL' | 'PENTING' | 'URGENT';
  targetClassIds: string[];
  targetRoles?: string[];
  recipientIds?: string[];
  createdAt: string;
}

export interface TemplateSubmissionItem {
  id: string;
  classId: string;
  templateId: string;
  templateTitle: string;
  templateCategory: string;
  fileUrl: string;
  fileName: string;
  notes?: string;
  uploaderId: string;
  uploaderName: string;
  uploaderRole?: string;
  createdAt: string;
}

export interface AuditLogItem {
  id: string;
  userId: string;
  userName: string;
  role: string;
  action: 'LOGIN' | 'LOGOUT' | 'CREATE' | 'UPDATE' | 'DELETE' | 'ASSESS' | 'SUBMIT';
  targetType: string;
  targetId?: string;
  details: string;
  timestamp: string;
}

export interface DriveFolderItem {
  id: string;
  name: string;
  division: string;
  picRole: string;
  access: 'EDITOR' | 'VIEWER';
  url: string;
}

export interface TeacherContactConfig {
  teacherId: string;
  teacherName: string;
  teacherWhatsapp: string;
  updatedAt: string;
}

