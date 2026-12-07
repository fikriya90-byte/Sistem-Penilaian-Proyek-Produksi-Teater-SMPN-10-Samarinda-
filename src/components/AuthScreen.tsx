import React, { useState } from 'react';
import {
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import {
  AlertTriangle,
  ArrowLeft,
  Award,
  CheckCircle2,
  Eye,
  EyeOff,
  Layers,
  Lock,
  LogIn,
  Mail,
  Monitor,
  Moon,
  Phone,
  ShieldCheck,
  Sun,
  UserPlus,
} from 'lucide-react';
import { auth, googleProvider } from '../firebase';
import {
  AuthPortal,
  MAPEL_LOGO_URL,
  PORTAL_STORAGE_KEY,
  SCHOOL_LOGO_URL,
  STUDENT_ROLES,
  getPortalForRole,
  isRoleAllowedInPortal,
} from '../constants';
import { UserProfile, UserRole } from '../types';
import { loadUserProfile, registerStudentProfile, verifyClassCode } from '../services/firestoreService';
import { useToast } from './Toast';

export type ThemePreference = 'system' | 'light' | 'dark';

interface AuthScreenProps {
  onAuthenticated: (profile: UserProfile, portal: AuthPortal) => void;
  onAuthAttemptChange?: (inProgress: boolean) => void;
  themePreference?: ThemePreference;
  onCycleTheme?: () => void;
}

export function AuthScreen({
  onAuthenticated,
  onAuthAttemptChange,
  themePreference = 'system',
  onCycleTheme,
}: AuthScreenProps) {
  const { showToast } = useToast();
  const [portalTab, setPortalTab] = useState<AuthPortal>('Siswa');
  const [mode, setMode] = useState<'login' | 'register' | 'complete-google'>('login');
  const [portalError, setPortalError] = useState<string | null>(null);

  // Login fields
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [loading, setLoading] = useState(false);

  // Registration fields
  const [classCode, setClassCode] = useState('');
  const [fullName, setFullName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [nis, setNis] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regPasswordConfirm, setRegPasswordConfirm] = useState('');
  const [selectedRole, setSelectedRole] = useState<UserRole>('Pemeran');
  const [pendingGoogleUser, setPendingGoogleUser] = useState<User | null>(null);

  const validateAndCompletePortalLogin = async (firebaseUser: User, targetPortal: AuthPortal) => {
    const profile = await loadUserProfile(firebaseUser);
    if (!profile) {
      if (targetPortal !== 'Siswa') {
        await signOut(auth);
        try {
          localStorage.removeItem(PORTAL_STORAGE_KEY);
        } catch {
          // ignore
        }
        const msg = `Akun ${firebaseUser.email || ''} belum terdaftar sebagai ${targetPortal}. Akun Guru & Admin hanya dapat disinkronkan oleh Administrator. Jika Anda siswa, silakan pindah ke tab Siswa.`;
        setPortalError(msg);
        showToast(msg, 'error');
        return;
      }

      setPendingGoogleUser(firebaseUser);
      setFullName(firebaseUser.displayName || '');
      setRegEmail(firebaseUser.email || '');
      setMode('complete-google');
      showToast('Lengkapi Kode Kelas dan Peran Produksi Anda untuk menyelesaikan pendaftaran Siswa.', 'info');
      return;
    }

    if (!profile.isActive) {
      await signOut(auth);
      try {
        localStorage.removeItem(PORTAL_STORAGE_KEY);
      } catch {
        // ignore
      }
      const msg = 'Akun Anda berstatus nonaktif. Hubungi Guru Pengampu atau Administrator.';
      setPortalError(msg);
      showToast(msg, 'error');
      return;
    }

    if (!isRoleAllowedInPortal(profile.role, targetPortal)) {
      const expectedPortal = getPortalForRole(profile.role);
      await signOut(auth);
      try {
        localStorage.removeItem(PORTAL_STORAGE_KEY);
      } catch {
        // ignore
      }
      const msg = `Akses ditolak di Dashboard ${targetPortal}. Akun Anda terdaftar sebagai ${profile.role} dan hanya dapat login melalui tab ${expectedPortal}.`;
      setPortalError(msg);
      showToast(msg, 'error');
      return;
    }

    try {
      localStorage.setItem(PORTAL_STORAGE_KEY, targetPortal);
    } catch {
      // ignore
    }
    setPortalError(null);
    showToast(`Selamat datang di Dashboard ${targetPortal}, ${profile.name}!`, 'success');
    onAuthenticated(profile, targetPortal);
  };

  const handleGoogleLogin = async () => {
    setLoading(true);
    setPortalError(null);
    onAuthAttemptChange?.(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      await validateAndCompletePortalLogin(cred.user, portalTab);
    } catch (err: any) {
      const code = err?.code || '';
      if (code === 'auth/popup-closed-by-user') {
        showToast('Login Google dibatalkan.', 'warning');
      } else {
        showToast(`Gagal login Google: ${err?.message || 'Periksa izin domain Firebase'}`, 'error');
      }
    } finally {
      onAuthAttemptChange?.(false);
      setLoading(false);
    }
  };

  const handleEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) return;
    setLoading(true);
    setPortalError(null);
    onAuthAttemptChange?.(true);
    try {
      const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
      await validateAndCompletePortalLogin(cred.user, portalTab);
    } catch (err: any) {
      const code = err?.code || '';
      if (code === 'auth/operation-not-allowed') {
        showToast('Metode Email/Password belum diaktifkan di Firebase Console. Gunakan tombol Masuk dengan Google.', 'warning');
      } else if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
        showToast('Email atau kata sandi tidak cocok.', 'error');
      } else {
        showToast(`Gagal masuk: ${err?.message || 'Coba lagi'}`, 'error');
      }
    } finally {
      onAuthAttemptChange?.(false);
      setLoading(false);
    }
  };

  const handleForgotPassword = async () => {
    if (!email.trim()) {
      showToast('Ketik alamat email Anda terlebih dahulu untuk mengirim tautan reset kata sandi.', 'warning');
      return;
    }
    try {
      await sendPasswordResetEmail(auth, email.trim());
      showToast(`Email reset kata sandi dikirim ke ${email.trim()}.`, 'success');
    } catch (err: any) {
      showToast(`Gagal mengirim reset password: ${err?.message || 'Coba lagi'}`, 'error');
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (portalTab !== 'Siswa') {
      showToast('Pendaftaran mandiri hanya tersedia untuk akun Siswa.', 'warning');
      setMode('login');
      return;
    }
    if (!classCode.trim()) {
      showToast('Kode Kelas Resmi wajib diisi (contoh: TEATER9A).', 'warning');
      return;
    }
    if (!fullName.trim()) {
      showToast('Nama lengkap wajib diisi.', 'warning');
      return;
    }
    if (!phone.trim()) {
      showToast('Nomor WhatsApp wajib diisi untuk koordinasi produksi.', 'warning');
      return;
    }

    setLoading(true);
    setPortalError(null);
    onAuthAttemptChange?.(true);
    try {
      const cls = await verifyClassCode(classCode);
      if (!cls) {
        showToast(`Kode kelas "${classCode.toUpperCase()}" tidak ditemukan. Minta kode resmi dari Guru Seni Teater (contoh: TEATER9A - TEATER9L).`, 'error');
        return;
      }

      let firebaseUser = pendingGoogleUser;
      let tempPwd: string | undefined;

      if (!firebaseUser) {
        if (regPassword.length < 6) {
          showToast('Kata sandi minimal 6 karakter.', 'warning');
          return;
        }
        if (regPassword !== regPasswordConfirm) {
          showToast('Ulangi kata sandi tidak cocok.', 'error');
          return;
        }
        const cred = await createUserWithEmailAndPassword(auth, regEmail.trim(), regPassword);
        firebaseUser = cred.user;
        tempPwd = regPassword;
      }

      const profile = await registerStudentProfile({
        firebaseUser,
        name: fullName,
        phone,
        role: selectedRole,
        classId: cls.id,
        nis,
        tempPassword: tempPwd,
      });

      try {
        localStorage.setItem(PORTAL_STORAGE_KEY, 'Siswa');
      } catch {
        // ignore
      }
      showToast(`Pendaftaran berhasil! Selamat datang di ${cls.name}.`, 'success');
      onAuthenticated(profile, 'Siswa');
    } catch (err: any) {
      const code = err?.code || '';
      if (code === 'auth/operation-not-allowed') {
        showToast('Registrasi Email/Password belum aktif di Firebase Console. Silakan klik "Masuk dengan Google" lalu lengkapi Kode Kelas.', 'warning');
      } else if (code === 'auth/email-already-in-use') {
        showToast('Email ini sudah terdaftar. Silakan kembali ke halaman Login.', 'error');
      } else {
        showToast(`Gagal mendaftar: ${err?.message || 'Periksa kembali data Anda'}`, 'error');
      }
    } finally {
      onAuthAttemptChange?.(false);
      setLoading(false);
    }
  };

  const themeLabel =
    themePreference === 'system' ? 'Otomatis' : themePreference === 'dark' ? 'Gelap' : 'Terang';

  return (
    <div className="min-h-screen bg-theater-weave flex flex-col justify-center px-4 py-6 sm:px-6 lg:px-8 relative">
      {onCycleTheme && (
        <div className="max-w-5xl w-full mx-auto flex justify-end mb-3">
          <button
            type="button"
            onClick={onCycleTheme}
            title={`Tema saat ini: ${themeLabel}. Klik untuk mengganti.`}
            className="min-h-[40px] px-3 py-1.5 rounded-xl bg-white/90 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-2 hover:border-amber-500/50 transition-colors shadow-sm whitespace-nowrap shrink-0"
          >
            {themePreference === 'system' ? (
              <Monitor className="w-4 h-4 text-amber-500 shrink-0" />
            ) : themePreference === 'dark' ? (
              <Moon className="w-4 h-4 text-amber-400 shrink-0" />
            ) : (
              <Sun className="w-4 h-4 text-amber-500 shrink-0" />
            )}
            <span>Tema: {themeLabel}</span>
          </button>
        </div>
      )}

      <div className="max-w-5xl w-full mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-stretch">
        {/* Left Editorial Institutional Panel (Desktop) */}
        <section className="hidden lg:flex lg:col-span-5 flex-col justify-between bg-white/96 dark:bg-slate-900/96 backdrop-blur-md border border-slate-200 dark:border-slate-800 rounded-2xl p-7 shadow-sm">
          <div className="space-y-6">
            <div className="flex items-center gap-3">
              <img
                src={SCHOOL_LOGO_URL}
                alt="Logo SMP Negeri 10 Samarinda"
                className="w-12 h-12 object-contain rounded-xl bg-white p-1 border border-slate-200 shrink-0"
                referrerPolicy="no-referrer"
              />
              <img
                src={MAPEL_LOGO_URL}
                alt="Logo Mapel Seni Budaya SMP Negeri 10 Samarinda"
                className="w-12 h-12 object-contain rounded-xl bg-white p-1 border border-slate-200 shrink-0"
                referrerPolicy="no-referrer"
              />
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                  SMP Negeri 10 Samarinda
                </p>
                <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 truncate">
                  Seni Budaya · Kelas IX · T.A. 2025/2026
                </p>
              </div>
            </div>

            <div className="space-y-2.5 pt-2 border-t border-slate-200/80 dark:border-slate-800">
              <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white font-display text-balance">
                SP-PPT SAMARINDA
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                Sistem Penilaian Proyek Produksi Teater terpadu untuk dokumentasi latihan, tata kelola produksi, dan evaluasi 360° yang transparan.
              </p>
            </div>

            <div className="space-y-4 pt-2 border-t border-slate-200/80 dark:border-slate-800">
              <div className="flex items-start gap-3">
                <Layers className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-bold text-slate-900 dark:text-white">
                    4 Tahap Produksi Terbobot
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Persiapan 20% · Pelaksanaan 35% · Pertunjukan 30% · Pasca 15%
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <Award className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-bold text-slate-900 dark:text-white">
                    Penilaian 360° &amp; Rapor Resmi
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Integrasi nilai Guru, Atasan Divisi, Rekan sejawat, dan kehadiran otomatis.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-bold text-slate-900 dark:text-white">
                    Akses Aman Per Rombel Kelas
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Terisolasi per kelas (9A–9L) dengan antrean sinkronisasi lokal hemat kuota.
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200/80 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
            Gunakan portal sesuai peran akun Anda: <span className="font-semibold text-slate-700 dark:text-slate-200">Siswa</span>, <span className="font-semibold text-slate-700 dark:text-slate-200">Guru</span>, atau <span className="font-semibold text-slate-700 dark:text-slate-200">Admin</span>.
          </div>
        </section>

        {/* Right Auth Form Card */}
        <section className="lg:col-span-7 flex items-center justify-center">
          <div className="w-full max-w-md bg-white/96 dark:bg-slate-900/96 backdrop-blur-md border border-slate-200 dark:border-slate-800 rounded-2xl shadow-lg overflow-hidden">
            {/* Compact Mobile Header + Desktop Card Title */}
            <div className="px-6 pt-6 pb-4 border-b border-slate-200/70 dark:border-slate-800/80 text-center lg:text-left">
              <div className="flex lg:hidden items-center justify-center gap-3 mb-3">
                <img
                  src={SCHOOL_LOGO_URL}
                  alt="Logo SMP Negeri 10 Samarinda"
                  className="w-10 h-10 object-contain rounded-xl bg-white p-0.5 border border-slate-200"
                  referrerPolicy="no-referrer"
                />
                <img
                  src={MAPEL_LOGO_URL}
                  alt="Logo Mapel Seni Budaya SMP Negeri 10 Samarinda"
                  className="w-10 h-10 object-contain rounded-xl bg-white p-0.5 border border-slate-200"
                  referrerPolicy="no-referrer"
                />
              </div>
              <h2 className="text-lg sm:text-xl font-extrabold tracking-tight text-slate-900 dark:text-white font-display">
                {mode === 'login'
                  ? 'Masuk ke Workspace Produksi'
                  : mode === 'complete-google'
                  ? 'Lengkapi Profil Siswa'
                  : 'Registrasi Akun Siswa'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 lg:hidden">
                SP-PPT · SMP Negeri 10 Samarinda · T.A. 2025/2026
              </p>
              <p className="hidden lg:block text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Pilih portal akses lalu masukkan kredensial akun Anda.
              </p>
            </div>

            <div className="p-6">
              {mode === 'login' ? (
                <>
                  {/* Role Portal Segmented Control */}
                  <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 dark:bg-slate-950 rounded-xl border border-slate-200 dark:border-slate-800 mb-3">
                    {(['Siswa', 'Guru', 'Admin'] as const).map((tab) => (
                      <button
                        key={tab}
                        type="button"
                        onClick={() => {
                          setPortalTab(tab);
                          setPortalError(null);
                        }}
                        className={`min-h-[40px] py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                          portalTab === tab
                            ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white border border-amber-500/40 shadow-sm'
                            : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                        }`}
                      >
                        {tab}
                      </button>
                    ))}
                  </div>

                  <p className="text-[11px] text-center lg:text-left text-slate-500 dark:text-slate-400 mb-4">
                    {portalTab === 'Siswa'
                      ? 'Portal khusus akun Siswa kelas IX (18 peran produksi).'
                      : portalTab === 'Guru'
                      ? 'Portal khusus akun Guru Pengampu. Guru hanya bisa login di sini.'
                      : 'Portal khusus Admin & Super Admin pengelola sistem.'}
                  </p>

                  {portalError && (
                    <div className="mb-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-start gap-2.5 text-xs text-rose-700 dark:text-rose-300">
                      <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                      <span>{portalError}</span>
                    </div>
                  )}

                  <form onSubmit={handleEmailLogin} className="space-y-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                        Email {portalTab}
                      </label>
                      <div className="relative">
                        <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="email"
                          value={email}
                          onChange={(e) => {
                            setEmail(e.target.value);
                            if (portalError) setPortalError(null);
                          }}
                          placeholder="Ketik email Anda"
                          className="w-full min-h-[44px] pl-9 pr-3 py-2.5 text-sm rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                          required
                        />
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Kata Sandi
                        </label>
                        <button
                          type="button"
                          onClick={handleForgotPassword}
                          className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 hover:underline py-1"
                        >
                          Lupa Password?
                        </button>
                      </div>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type={showPassword ? 'text' : 'password'}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Ketik kata sandi Anda"
                          className="w-full min-h-[44px] pl-9 pr-11 py-2.5 text-sm rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                          required
                        />
                        <button
                          type="button"
                          aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'}
                          onClick={() => setShowPassword(!showPassword)}
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>

                    <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={rememberMe}
                        onChange={(e) => setRememberMe(e.target.checked)}
                        className="w-4 h-4 rounded border-slate-300 text-amber-500 focus:ring-amber-500"
                      />
                      <span>Ingat saya di perangkat ini</span>
                    </label>

                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full min-h-[44px] py-2.5 px-4 bg-amber-400 hover:bg-amber-300 disabled:opacity-60 text-slate-950 font-bold text-sm rounded-xl shadow-sm flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                    >
                      <LogIn className="w-4 h-4 shrink-0" />
                      <span>{loading ? 'Memproses...' : `Masuk Sebagai ${portalTab}`}</span>
                    </button>
                  </form>

                  {/* Divider + Google Sign-In */}
                  <div className="my-4 flex items-center gap-3">
                    <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                    <span className="text-[11px] text-slate-400 font-medium">atau gunakan akun Google</span>
                    <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                  </div>

                  <button
                    type="button"
                    disabled={loading}
                    onClick={handleGoogleLogin}
                    className="w-full min-h-[44px] py-2.5 px-4 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700 font-semibold text-xs rounded-xl flex items-center justify-center gap-2.5 transition-colors whitespace-nowrap"
                  >
                    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
                      <path fill="#EA4335" d="M12 5c1.6 0 3 .6 4.1 1.6l3.1-3.1C17.3 1.7 14.8 1 12 1 7.4 1 3.5 3.6 1.6 7.4l3.7 2.8C6.2 7.2 8.9 5 12 5z" />
                      <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5c-.3 1.5-1.1 2.8-2.4 3.6l3.7 2.9c2.2-2 3.7-5 3.7-8.7z" />
                      <path fill="#FBBC05" d="M5.3 14.8c-.2-.8-.4-1.6-.4-2.8s.2-2 .4-2.8L1.6 6.4C.6 8.1 0 10 0 12s.6 3.9 1.6 5.6l3.7-2.8z" />
                      <path fill="#34A853" d="M12 23c3.2 0 6-1.1 8-3l-3.7-2.9c-1.1.7-2.5 1.2-4.3 1.2-3.1 0-5.8-2.1-6.7-5l-3.7 2.8C3.5 20.4 7.4 23 12 23z" />
                    </svg>
                    <span>Masuk dengan Google ({portalTab})</span>
                  </button>

                  <div className="mt-5 pt-4 border-t border-slate-200 dark:border-slate-800 text-center space-y-1.5">
                    {portalTab === 'Siswa' ? (
                      <p className="text-xs text-slate-600 dark:text-slate-300">
                        Belum memiliki akun Siswa?{' '}
                        <button
                          type="button"
                          onClick={() => {
                            setPortalError(null);
                            setMode('register');
                          }}
                          className="font-bold text-amber-600 dark:text-amber-400 hover:underline py-1"
                        >
                          Daftar Siswa Baru
                        </button>
                      </p>
                    ) : (
                      <p className="text-[11px] text-slate-400">
                        Akun Guru &amp; Admin disinkronkan oleh Administrator melalui Panel Admin RBAC.
                      </p>
                    )}
                  </div>
                </>
              ) : (
                <form onSubmit={handleRegisterSubmit} className="space-y-3.5">
                  <div className="flex items-center justify-between mb-1">
                    <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                      <UserPlus className="w-4 h-4 text-amber-500" />
                      <span>
                        {mode === 'complete-google' ? 'Lengkapi Profil Produksi' : 'Registrasi Siswa Baru'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setMode('login');
                        setPendingGoogleUser(null);
                      }}
                      className="min-h-[36px] px-2 text-xs font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white flex items-center gap-1 whitespace-nowrap"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>Kembali</span>
                    </button>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Kode Kelas Resmi <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      value={classCode}
                      onChange={(e) => setClassCode(e.target.value.toUpperCase())}
                      placeholder="CONTOH: TEATER9A (HINGGA TEATER9L)"
                      className="w-full min-h-[42px] px-3 py-2 text-xs font-mono uppercase rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                      required
                    />
                    <p className="text-[11px] text-slate-400 mt-1">Dapatkan kode dari guru seni teater Anda.</p>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Nama Lengkap <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Ketik nama lengkap Anda"
                      className="w-full min-h-[42px] px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                      required
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Email <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="email"
                        value={regEmail}
                        disabled={mode === 'complete-google'}
                        onChange={(e) => setRegEmail(e.target.value)}
                        placeholder="Ketik email Anda"
                        className="w-full min-h-[42px] px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                        required
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        No. WhatsApp <span className="text-rose-500">*</span>
                      </label>
                      <div className="relative">
                        <Phone className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="tel"
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="0812xxxxxxx"
                          className="w-full min-h-[42px] pl-8 pr-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                          required
                        />
                      </div>
                    </div>
                  </div>

                  {mode === 'register' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          Kata Sandi <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="password"
                          value={regPassword}
                          onChange={(e) => setRegPassword(e.target.value)}
                          placeholder="Min 6 karakter"
                          className="w-full min-h-[42px] px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                          required
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          Ulangi Sandi <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="password"
                          value={regPasswordConfirm}
                          onChange={(e) => setRegPasswordConfirm(e.target.value)}
                          placeholder="Ketik ulang sandi"
                          className="w-full min-h-[42px] px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                          required
                        />
                      </div>
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      NIS (Opsional)
                    </label>
                    <input
                      type="text"
                      value={nis}
                      onChange={(e) => setNis(e.target.value)}
                      placeholder="Nomor Induk Siswa"
                      className="w-full min-h-[42px] px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Pilih Peran / Jabatan dalam Produksi <span className="text-rose-500">*</span>
                    </label>
                    <select
                      value={selectedRole}
                      onChange={(e) => setSelectedRole(e.target.value as UserRole)}
                      className="w-full min-h-[42px] px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                    >
                      {STUDENT_ROLES.map((r) => (
                        <option key={r} value={r}>
                          {r === 'Pemeran' ? 'Pemeran (Aktor / Aktris)' : r}
                        </option>
                      ))}
                    </select>
                    <p className="text-[11px] text-slate-400 mt-1">
                      Guru/koordinator dapat menyesuaikan peran Anda setelah verifikasi.
                    </p>
                  </div>

                  <div className="p-3 rounded-xl bg-blue-500/10 border border-blue-500/20 flex items-start gap-2.5 text-[11px] text-blue-700 dark:text-blue-300">
                    <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-blue-500" />
                    <span>
                      Data pribadi (email, WA, NIS) terisolasi aman sesuai aturan keamanan Firestore SMP Negeri 10 Samarinda.
                    </span>
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full min-h-[44px] py-2.5 px-4 bg-amber-400 hover:bg-amber-300 disabled:opacity-60 text-slate-950 font-bold text-sm rounded-xl shadow-sm flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                  >
                    <UserPlus className="w-4 h-4 shrink-0" />
                    <span>{loading ? 'Mendaftarkan...' : 'Daftarkan Akun Siswa'}</span>
                  </button>
                </form>
              )}
            </div>

            <div className="px-6 py-3 bg-slate-50 dark:bg-slate-950/60 border-t border-slate-200 dark:border-slate-800 text-center text-[11px] text-slate-500">
              Sistem Penilaian Proyek Produksi Teater (SP-PPT) · SMP Negeri 10 Samarinda
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
