import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  X, ArrowRight, LogIn, ArrowLeft,
  Eye, EyeOff, Check, Loader2, ShieldCheck, KeyRound, ExternalLink,
} from 'lucide-react';
import { UserAccount } from '../types';
import {
  setCurrentUserAccount,
  normalizeEmail,
  isValidEmailFormat,
} from '../utils/userDb';
import {
  completeGoogleUserSignIn,
  findUserInDatabase,
  isEmailRegistered,
  registerUserWithEmail,
  resetUserPasswordByIdentity,
  saveUserToFirestore,
} from '../services/phoneAuthService';
import {
  establishFirebaseChatSession,
  establishPasswordChatSession,
} from '../services/chatService';
import {
  hashPassword,
  isHashedPassword,
  verifyPassword,
} from '../utils/passwordHash';
import {
  claimSuperadminPassword,
  getSuperadminStatus,
  loginSuperadmin,
} from '../services/adminService';
import { recordAuthTelemetryLog } from '../services/telemetryService';
import { useConfirm } from './ConfirmDialogContext';
import {
  AROOS_EASE,
  AROOS_MODAL_TRANSITION,
  AROOS_MODAL_VARIANTS,
} from '../utils/motionPresets';
import { useBodyScrollLock } from '../utils/useBodyScrollLock';

interface UserAuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (account: UserAccount) => void;
  onAdminSuccess?: (session: { token: string; expiresAt: number; name: string }) => void;
  initialMode?: 'login' | 'register';
  onGoHome?: () => void;
}

export const UserAuthModal: React.FC<UserAuthModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  onAdminSuccess,
  initialMode = 'login',
  onGoHome,
}) => {
  const confirm = useConfirm();
  useBodyScrollLock(isOpen);
  const [mode, setMode] = useState<'login' | 'register' | 'forgot' | 'adminClaim'>(initialMode);
  const [successState, setSuccessState] = useState<'idle' | 'processing' | 'success'>('idle');

  // Login form state
  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [isCheckingLogin, setIsCheckingLogin] = useState(false);

  // Forgot password state
  const [forgotIdentifier, setForgotIdentifier] = useState('');
  const [forgotPhone, setForgotPhone] = useState('');
  const [forgotNewPassword, setForgotNewPassword] = useState('');
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [forgotError, setForgotError] = useState('');
  const [forgotSuccess, setForgotSuccess] = useState('');
  const [isResettingPassword, setIsResettingPassword] = useState(false);

  // First-run Superadmin claim state
  const [claimPassword, setClaimPassword] = useState('');
  const [claimConfirmPassword, setClaimConfirmPassword] = useState('');
  const [claimError, setClaimError] = useState('');
  const [isClaimingAdmin, setIsClaimingAdmin] = useState(false);

  // Register form state
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [registerPassword, setRegisterPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showRegisterPassword, setShowRegisterPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [registerError, setRegisterError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [googleOpenInNewTab, setGoogleOpenInNewTab] = useState(false);

  const transitionTimersRef = useRef<number[]>([]);

  const clearTransitionTimers = () => {
    transitionTimersRef.current.forEach((id) => window.clearTimeout(id));
    transitionTimersRef.current = [];
  };

  useEffect(() => {
    return () => clearTransitionTimers();
  }, []);

  // Sync mode when modal opens
  useEffect(() => {
    if (isOpen) {
      clearTransitionTimers();
      setMode(initialMode);
      setSuccessState('idle');
      setLoginError('');
      setRegisterError('');
      setForgotError('');
      setForgotSuccess('');
      setClaimError('');
      setGoogleOpenInNewTab(false);
      setForgotIdentifier('');
      setForgotPhone('');
      setForgotNewPassword('');
      setClaimPassword('');
      setClaimConfirmPassword('');
      setName('');
      setEmail('');
      setPhone('');
      setRegisterPassword('');
      setConfirmPassword('');
    } else {
      clearTransitionTimers();
      setSuccessState('idle');
    }
  }, [isOpen, initialMode]);

  const startSuccessTransition = (account: UserAccount) => {
    clearTransitionTimers();
    setSuccessState('processing');

    const t1 = window.setTimeout(() => {
      setSuccessState('success');

      const t2 = window.setTimeout(() => {
        onSuccess(account);
        setSuccessState('idle');
        onClose();
      }, 800);
      transitionTimersRef.current.push(t2);
    }, 2200);
    transitionTimersRef.current.push(t1);
  };

  const handleGoogleAuth = async () => {
    setLoginError('');
    setRegisterError('');
    setGoogleOpenInNewTab(false);
    setIsGoogleLoading(true);
    try {
      const { signInWithGoogle } = await import('../lib/firebaseAuth');
      const cred = await signInWithGoogle();
      const result = await completeGoogleUserSignIn(cred.user);
      if (result.status === 'blocked') {
        const msg = `Akun Anda diblokir oleh admin${
          result.reason ? `: ${result.reason}` : '.'
        }`;
        setLoginError(msg);
        setRegisterError(msg);
        return;
      }
      if (result.status === 'banned') {
        const msg = `Akun Anda dibanned permanen${
          result.reason ? `: ${result.reason}` : '.'
        }`;
        setLoginError(msg);
        setRegisterError(msg);
        return;
      }

      startSuccessTransition(result.account);
    } catch (err: unknown) {
      const { formatGoogleAuthError } = await import('../lib/firebaseAuth');
      const formatted = formatGoogleAuthError(err);
      if (formatted.isCancelled) {
        return;
      }
      setGoogleOpenInNewTab(Boolean(formatted.offerOpenInNewTab));
      if (mode === 'register') setRegisterError(formatted.message);
      else setLoginError(formatted.message);
    } finally {
      setIsGoogleLoading(false);
    }
  };

  // Handle Login with Email or Full Name
  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');

    const trimmedInput = loginIdentifier.trim();
    if (!trimmedInput) {
      setLoginError('Silakan masukkan email Anda.');
      return;
    }

    if (!loginPassword.trim()) {
      setLoginError('Silakan masukkan kata sandi Anda.');
      return;
    }

    setIsCheckingLogin(true);
    try {
      // Server-side verified Superadmin login (never stores secret in client)
      if (trimmedInput.toLowerCase() === 'admin' && onAdminSuccess) {
        const status = await getSuperadminStatus();
        if (!status.configured) {
          setIsCheckingLogin(false);
          setClaimPassword(loginPassword);
          setClaimConfirmPassword('');
          setClaimError('');
          setMode('adminClaim');
          return;
        }
        const okAdmin = await confirm({
          title: 'Masuk Superadmin',
          message: 'Masuk ke Panel Superadmin sekarang?',
          confirmLabel: 'Masuk',
        });
        if (!okAdmin) {
          setIsCheckingLogin(false);
          return;
        }
        const session = await loginSuperadmin(trimmedInput, loginPassword);
        setIsCheckingLogin(false);
        onAdminSuccess({
          token: session.token,
          expiresAt: session.expiresAt,
          name: session.admin?.name || 'Superadmin AROOS',
        });
        onClose();
        return;
      }

      const existingUser = await findUserInDatabase(trimmedInput, loginPassword);

      if (existingUser) {
        if (!existingUser.password) {
          setLoginError('Akun belum memiliki kata sandi. Gunakan Lupa Kata Sandi untuk mengatur ulang.');
          setIsCheckingLogin(false);
          return;
        }
        const passwordMatches = await verifyPassword(loginPassword, existingUser.password);
        if (!passwordMatches) {
          setLoginError('Kata sandi yang Anda masukkan salah.');
          setIsCheckingLogin(false);
          return;
        }
        if (existingUser.accountStatus === 'blocked') {
          setLoginError(
            `Akun Anda diblokir oleh admin${
              existingUser.statusReason ? `: ${existingUser.statusReason}` : '.'
            }`
          );
          setIsCheckingLogin(false);
          return;
        }
        if (existingUser.accountStatus === 'banned') {
          setLoginError(
            `Akun Anda dibanned permanen${
              existingUser.statusReason ? `: ${existingUser.statusReason}` : '.'
            }`
          );
          setIsCheckingLogin(false);
          return;
        }

        const okLogin = await confirm({
          title: 'Masuk ke Akun',
          message: `Lanjut masuk sebagai ${existingUser.name}?`,
          confirmLabel: 'Masuk',
        });
        if (!okLogin) {
          setIsCheckingLogin(false);
          return;
        }

        let loggedInAccount = existingUser;
        if (!isHashedPassword(existingUser.password)) {
          const hashed = await hashPassword(loginPassword);
          loggedInAccount = { ...existingUser, password: hashed };
          void saveUserToFirestore(loggedInAccount).catch(() => {});
        }
        setCurrentUserAccount(loggedInAccount);
        await establishPasswordChatSession(
          loggedInAccount.email || trimmedInput,
          loginPassword
        );
        void recordAuthTelemetryLog({
          userId: loggedInAccount.id,
          userName: loggedInAccount.name,
          userEmail: loggedInAccount.email,
          action: 'login',
          fallbackCity:
            loggedInAccount.buyerProfile?.city ||
            loggedInAccount.sellerProfile?.brandCity ||
            'Indonesia',
        });
        startSuccessTransition(loggedInAccount);
      } else {
        setLoginError(
          `Akun "${trimmedInput}" tidak ditemukan. Periksa kembali email/nama atau pilih Daftar Sekarang.`
        );
      }
    } catch (err: unknown) {
      const rawMsg = err instanceof Error ? err.message : String(err || '');
      let cleanMsg = rawMsg;
      if (cleanMsg === '[object Object]' || cleanMsg === '[object, object]' || cleanMsg.startsWith('{')) {
        try {
          const parsed = JSON.parse(cleanMsg);
          cleanMsg = parsed.error || parsed.message || cleanMsg;
        } catch {}
      }
      setLoginError(cleanMsg || 'Terjadi kesalahan saat memeriksa akun. Silakan coba lagi.');
    } finally {
      setIsCheckingLogin(false);
    }
  };

  const handleAdminClaimSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setClaimError('');

    if (claimPassword.trim().length < 8) {
      setClaimError('Kata sandi Superadmin minimal 8 karakter.');
      return;
    }
    if (claimPassword !== claimConfirmPassword) {
      setClaimError('Konfirmasi kata sandi tidak cocok.');
      return;
    }

    const ok = await confirm({
      title: 'Aktifkan Kata Sandi Superadmin',
      message: 'Tetapkan kata sandi Superadmin baru dan masuk ke Panel Superadmin?',
      confirmLabel: 'Tetapkan & Masuk',
    });
    if (!ok) return;

    setIsClaimingAdmin(true);
    try {
      const session = await claimSuperadminPassword(claimPassword);
      onAdminSuccess?.({
        token: session.token,
        expiresAt: session.expiresAt,
        name: session.admin?.name || 'Superadmin AROOS',
      });
      onClose();
    } catch (err: unknown) {
      const rawMsg = err instanceof Error ? err.message : String(err || '');
      let cleanMsg = rawMsg;
      if (cleanMsg === '[object Object]' || cleanMsg === '[object, object]' || cleanMsg.startsWith('{')) {
        try {
          const parsed = JSON.parse(cleanMsg);
          cleanMsg = parsed.error || parsed.message || cleanMsg;
        } catch {}
      }
      setClaimError(cleanMsg || 'Gagal mengatur kata sandi Superadmin.');
    } finally {
      setIsClaimingAdmin(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setForgotError('');
    setForgotSuccess('');

    if (!forgotIdentifier.trim()) {
      setForgotError('Masukkan email atau nama lengkap akun Anda.');
      return;
    }
    if (forgotPhone.replace(/\D/g, '').length < 8) {
      setForgotError('Masukkan nomor HP terdaftar dengan benar.');
      return;
    }
    if (forgotNewPassword.trim().length < 6) {
      setForgotError('Kata sandi baru minimal 6 karakter.');
      return;
    }

    const ok = await confirm({
      title: 'Atur Ulang Kata Sandi',
      message: `Perbarui kata sandi untuk akun ${forgotIdentifier.trim()}?`,
      confirmLabel: 'Perbarui',
      tone: 'warning',
    });
    if (!ok) return;

    setIsResettingPassword(true);
    try {
      const updated = await resetUserPasswordByIdentity(
        forgotIdentifier,
        forgotPhone,
        forgotNewPassword
      );
      setForgotSuccess('Kata sandi berhasil diperbarui. Silakan masuk dengan sandi baru.');
      setLoginIdentifier(updated.email || forgotIdentifier.trim());
      setLoginPassword('');
      setTimeout(() => {
        setForgotSuccess('');
        setMode('login');
      }, 1100);
    } catch (err: unknown) {
      setForgotError(
        err instanceof Error && err.message
          ? err.message
          : 'Gagal mengatur ulang kata sandi.'
      );
    } finally {
      setIsResettingPassword(false);
    }
  };

  // Handle Registration with Required Fields
  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setRegisterError('');

    const effectiveName = name.trim();
    const normalizedEmail = normalizeEmail(email);
    const effectivePhone = phone.trim();

    if (!effectiveName) {
      setRegisterError('Nama lengkap wajib diisi.');
      return;
    }

    if (!normalizedEmail) {
      setRegisterError('Alamat email wajib diisi.');
      return;
    }

    if (!isValidEmailFormat(normalizedEmail)) {
      setRegisterError('Format email tidak valid. Contoh: nama@domain.com');
      return;
    }

    if (!effectivePhone) {
      setRegisterError('Nomor HP / WhatsApp wajib diisi.');
      return;
    }

    if (!registerPassword || registerPassword.length < 4) {
      setRegisterError('Kata sandi wajib diisi (minimal 4 karakter).');
      return;
    }

    if (registerPassword !== confirmPassword) {
      setRegisterError('Konfirmasi kata sandi tidak cocok.');
      return;
    }

    setIsSubmitting(true);
    try {
      const emailTaken = await isEmailRegistered(normalizedEmail);
      if (emailTaken) {
        setRegisterError(
          `Email "${normalizedEmail}" sudah terdaftar. Gunakan alamat email lain.`
        );
        setIsSubmitting(false);
        return;
      }

      const ok = await confirm({
        title: 'Daftar Akun Baru',
        message: `Buat akun untuk ${effectiveName} (${normalizedEmail})?`,
        confirmLabel: 'Daftar',
      });
      if (!ok) {
        setIsSubmitting(false);
        return;
      }

      const userId = `usr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const today = new Date().toISOString().split('T')[0];

      const hashedPassword = await hashPassword(registerPassword);

      const accountDraft: UserAccount = {
        id: userId,
        name: effectiveName.slice(0, 80),
        email: normalizedEmail.slice(0, 120),
        phone: effectivePhone.slice(0, 30),
        password: hashedPassword,
        roles: ['buyer', 'seller'],
        activeRole: 'buyer',
        buyerProfile: {
          city: 'Jakarta Selatan',
          address: '',
          postalCode: '',
          totalOrdersCount: 0,
        },
        sellerProfile: {
          brandName: effectiveName,
          brandCity: 'Jakarta Selatan',
          planId: 'starter',
          registeredAt: today,
          verifiedBrand: true,
        },
        createdAt: today,
      };

      const registeredAccount = await registerUserWithEmail(accountDraft, {
        skipEmailCheck: true,
      });
      setCurrentUserAccount(registeredAccount);
      await establishPasswordChatSession(normalizedEmail, registerPassword);
      void recordAuthTelemetryLog({
        userId: registeredAccount.id,
        userName: registeredAccount.name,
        userEmail: registeredAccount.email,
        action: 'register',
        fallbackCity: 'Jakarta Selatan',
      });

      setName('');
      setEmail('');
      setPhone('');
      setRegisterPassword('');
      setConfirmPassword('');

      startSuccessTransition(registeredAccount);
    } catch (err: unknown) {
      console.error('Registration error:', err);
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Gagal mendaftar. Silakan coba lagi.';
      setRegisterError(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="auth-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.28, ease: AROOS_EASE }}
          className="fixed inset-0 z-50 bg-neutral-900/28 backdrop-blur-[5px] will-change-[opacity] transform-gpu pointer-events-none"
        >
          <AnimatePresence>
            {successState !== 'idle' && (
              <motion.div
                key="auth-verify-veil"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.28, ease: AROOS_EASE }}
                className="absolute inset-0 bg-neutral-50/88 backdrop-blur-md will-change-[opacity]"
              />
            )}
          </AnimatePresence>
        </motion.div>
      )}
      {isOpen && (
        <motion.div
          key="auth-modal-root"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.24, ease: AROOS_EASE }}
          className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center p-2.5 sm:p-6"
          onClick={successState === 'idle' ? onClose : undefined}
        >

          <AnimatePresence mode="wait">
            {successState !== 'idle' ? (
              <motion.div
                key="success-screen"
                role="status"
                aria-label="Memverifikasi masuk"
                initial={{ opacity: 0, scale: 0.94 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.96 }}
                transition={{ duration: 0.25, ease: AROOS_EASE }}
                className="relative w-24 h-24 bg-white rounded-3xl border border-neutral-200/80 shadow-[0_18px_45px_-12px_rgba(0,0,0,0.08)] flex items-center justify-center select-none"
                onClick={(e) => e.stopPropagation()}
              >
                <AnimatePresence mode="wait">
                  {successState === 'processing' ? (
                    <motion.div
                      key="proc-box"
                      initial={{ opacity: 0, scale: 0.88 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.88 }}
                      transition={{ duration: 0.22, ease: AROOS_EASE }}
                      className="w-12 h-12 rounded-full bg-neutral-100 border border-neutral-200/80 flex items-center justify-center text-neutral-700"
                    >
                      <Loader2 className="w-5 h-5 animate-spin" />
                    </motion.div>
                  ) : (
                    <motion.div
                      key="succ-box"
                      initial={{ opacity: 0, scale: 0.85 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.9 }}
                      transition={{ duration: 0.25, ease: AROOS_EASE }}
                      className="w-12 h-12 rounded-full bg-emerald-50 border border-emerald-200/80 flex items-center justify-center text-emerald-600"
                    >
                      <Check className="w-5 h-5 stroke-[2.5]" />
                    </motion.div>
                  )}
                </AnimatePresence>
              </motion.div>
            ) : (
              /* MAIN AUTH CARD */
              <motion.div
                key="auth-dialog-card"
                variants={AROOS_MODAL_VARIANTS}
                initial="initial"
                animate="animate"
                exit="exit"
                transition={AROOS_MODAL_TRANSITION}
                className="relative w-full max-w-md bg-white rounded-3xl shadow-2xl border border-neutral-200/80 max-h-[92dvh] flex flex-col overflow-hidden select-none"
                onClick={(e) => e.stopPropagation()}
              >
                {/* Header Wordmark & Close Button */}
                <div className="flex items-center justify-between px-4 sm:px-7 pt-4 sm:pt-7 pb-4 border-b border-neutral-100 shrink-0">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (onGoHome) onGoHome();
                        else onClose();
                      }}
                      className="font-extrabold tracking-tighter text-lg text-neutral-900 hover:opacity-75 transition-opacity cursor-pointer"
                      aria-label="AROOS Homepage"
                    >
                      AROOS
                    </button>
                  </div>
                  <button
                    onClick={onClose}
                    className="hidden sm:inline-flex p-1.5 text-neutral-400 hover:text-neutral-700 hover:bg-neutral-200/40 rounded-full transition-colors cursor-pointer"
                    aria-label="Tutup"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                {/* Scrollable Body */}
                <div className="flex-1 overflow-y-auto px-4 sm:px-7 pb-4 sm:pb-7">
                {/* LOGIN VIEW */}
                {mode === 'login' ? (
                  <div className="space-y-4 pt-4">
                    <div>
                      <h3 className="text-base font-bold text-neutral-900 tracking-tight">
                        Masuk ke Akun
                      </h3>
                    </div>

                    {loginError && (
                      <div className="p-2.5 bg-red-50 border border-red-200 rounded-2xl text-xs text-red-600 space-y-2">
                        <p>{loginError}</p>
                        {googleOpenInNewTab && typeof window !== 'undefined' && (
                          <a
                            href={window.location.href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-neutral-900 text-white rounded-xl text-[11px] font-semibold hover:bg-black transition-colors"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>Buka AROOS di Tab Browser</span>
                          </a>
                        )}
                      </div>
                    )}

                    <form onSubmit={handleLoginSubmit} className="space-y-3.5 text-xs">
                      <div>
                        <label className="font-semibold text-neutral-700 block mb-1">
                          Email
                        </label>
                        <input
                          type="text"
                          required
                          maxLength={120}
                          autoComplete="username"
                          placeholder="john.doe@gmail.com"
                          value={loginIdentifier}
                          onChange={(e) => setLoginIdentifier(e.target.value)}
                          className="w-full px-3.5 py-2.5 bg-neutral-50 border border-neutral-200 rounded-2xl text-neutral-900 placeholder:text-neutral-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-400/40 transition-all"
                          autoFocus
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="font-semibold text-neutral-700">
                            Kata Sandi
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              setLoginError('');
                              setForgotError('');
                              setForgotSuccess('');
                              setForgotIdentifier(loginIdentifier);
                              setMode('forgot');
                            }}
                            className="text-[11px] font-semibold text-neutral-600 hover:text-neutral-950 hover:underline cursor-pointer"
                          >
                            Lupa Kata Sandi?
                          </button>
                        </div>
                        <div className="relative">
                          <input
                            type={showLoginPassword ? 'text' : 'password'}
                            required
                            maxLength={128}
                            autoComplete="current-password"
                            placeholder="••••••••"
                            value={loginPassword}
                            onChange={(e) => setLoginPassword(e.target.value)}
                            className="w-full pl-3.5 pr-10 py-2.5 bg-neutral-50 border border-neutral-200 rounded-2xl text-neutral-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-400/40 transition-all"
                          />
                          <button
                            type="button"
                            onClick={() => setShowLoginPassword(!showLoginPassword)}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-600 p-1 cursor-pointer"
                            aria-label="Tampilkan atau sembunyikan kata sandi"
                          >
                            {showLoginPassword ? (
                              <EyeOff className="w-4 h-4" />
                            ) : (
                              <Eye className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                      </div>

                      <div className="pt-1">
                        <button
                          type="submit"
                          disabled={isCheckingLogin || isGoogleLoading}
                          className="w-full py-3 bg-neutral-900 hover:bg-black text-white font-semibold text-xs rounded-2xl shadow-xs transition-all active:scale-[0.98] flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                        >
                          {isCheckingLogin ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <LogIn className="w-4 h-4" />
                          )}
                          <span>{isCheckingLogin ? 'Memverifikasi...' : 'Masuk Langsung'}</span>
                        </button>
                      </div>
                    </form>

                    <div className="relative flex items-center py-0.5">
                      <div className="flex-grow border-t border-neutral-200" />
                      <span className="shrink mx-3 text-[11px] font-medium text-neutral-400">atau</span>
                      <div className="flex-grow border-t border-neutral-200" />
                    </div>

                    <button
                      type="button"
                      disabled={isGoogleLoading || isCheckingLogin}
                      onClick={handleGoogleAuth}
                      className="w-full py-2.5 px-4 bg-white hover:bg-neutral-50 border border-neutral-200 text-neutral-800 font-semibold text-xs rounded-2xl shadow-2xs transition-all active:scale-[0.98] flex items-center justify-center gap-2.5 disabled:opacity-50 cursor-pointer"
                    >
                      {isGoogleLoading ? (
                        <Loader2 className="w-4 h-4 animate-spin text-neutral-500" />
                      ) : (
                        <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                          <path
                            fill="#4285F4"
                            d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                          />
                          <path
                            fill="#34A853"
                            d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                          />
                          <path
                            fill="#FBBC05"
                            d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                          />
                          <path
                            fill="#EA4335"
                            d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                          />
                        </svg>
                      )}
                      <span>{isGoogleLoading ? 'Menghubungkan...' : 'Lanjutkan dengan Google'}</span>
                    </button>

                    {/* Switch to Register */}
                    <div className="text-center pt-1 text-xs text-neutral-600">
                      <span>Belum memiliki akun AROOS? </span>
                      <button
                        type="button"
                        onClick={() => {
                          setLoginError('');
                          setRegisterError('');
                          setMode('register');
                        }}
                        className="font-bold text-neutral-900 hover:underline inline-block cursor-pointer"
                      >
                        Daftar Sekarang
                      </button>
                    </div>
                  </div>
                ) : mode === 'forgot' ? (
                  <div className="space-y-4 pt-4">
                    <div className="flex items-start gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          setForgotError('');
                          setMode('login');
                        }}
                        className="p-1.5 text-neutral-500 hover:text-neutral-900 hover:bg-neutral-100 rounded-full transition-colors cursor-pointer shrink-0 mt-0.5"
                        aria-label="Kembali ke masuk"
                      >
                        <ArrowLeft className="w-4 h-4" />
                      </button>
                      <div>
                        <h3 className="text-base font-bold text-neutral-900 tracking-tight">
                          Atur Ulang Kata Sandi
                        </h3>
                        <p className="text-xs text-neutral-500 mt-0.5">
                          Cocokkan email/nama lengkap dengan nomor HP terdaftar Anda.
                        </p>
                      </div>
                    </div>

                    {forgotError && (
                      <div className="p-2.5 bg-red-50 border border-red-200 rounded-2xl text-xs text-red-600">
                        {forgotError}
                      </div>
                    )}
                    {forgotSuccess && (
                      <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-2xl text-xs text-emerald-700 flex items-center gap-1.5">
                        <Check className="w-3.5 h-3.5 shrink-0" />
                        <span>{forgotSuccess}</span>
                      </div>
                    )}

                    <form onSubmit={handleForgotSubmit} className="space-y-3 text-xs">
                      <div>
                        <label className="font-semibold text-neutral-700 block mb-1">
                          Email atau Nama Lengkap
                        </label>
                        <input
                          type="text"
                          required
                          maxLength={120}
                          placeholder="Contoh: anindya@gmail.com"
                          value={forgotIdentifier}
                          onChange={(e) => setForgotIdentifier(e.target.value)}
                          className="w-full px-3.5 py-2.5 bg-neutral-50 border border-neutral-200 rounded-2xl text-neutral-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-400/40"
                        />
                      </div>

                      <div>
                        <label className="font-semibold text-neutral-700 block mb-1">
                          Nomor HP / WhatsApp Terdaftar
                        </label>
                        <input
                          type="tel"
                          required
                          maxLength={30}
                          placeholder="Contoh: 081298765432"
                          value={forgotPhone}
                          onChange={(e) => setForgotPhone(e.target.value)}
                          className="w-full px-3.5 py-2.5 bg-neutral-50 border border-neutral-200 rounded-2xl text-neutral-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-400/40"
                        />
                      </div>

                      <div>
                        <label className="font-semibold text-neutral-700 block mb-1">
                          Kata Sandi Baru
                        </label>
                        <div className="relative">
                          <input
                            type={showForgotPassword ? 'text' : 'password'}
                            required
                            maxLength={128}
                            placeholder="Minimal 6 karakter"
                            value={forgotNewPassword}
                            onChange={(e) => setForgotNewPassword(e.target.value)}
                            className="w-full pl-3.5 pr-10 py-2.5 bg-neutral-50 border border-neutral-200 rounded-2xl text-neutral-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-400/40"
                          />
                          <button
                            type="button"
                            onClick={() => setShowForgotPassword((p) => !p)}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-600 p-1 cursor-pointer"
                            aria-label="Tampilkan sandi baru"
                          >
                            {showForgotPassword ? (
                              <EyeOff className="w-4 h-4" />
                            ) : (
                              <Eye className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                      </div>

                      <button
                        type="submit"
                        disabled={isResettingPassword}
                        className="w-full py-3 bg-neutral-900 hover:bg-black text-white font-semibold text-xs rounded-2xl shadow-xs transition-all active:scale-[0.98] flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                      >
                        {isResettingPassword ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <KeyRound className="w-4 h-4" />
                        )}
                        <span>{isResettingPassword ? 'Memperbarui...' : 'Simpan Sandi Baru'}</span>
                      </button>
                    </form>
                  </div>
                ) : mode === 'adminClaim' ? (
                  <div className="space-y-4 pt-4">
                    <div className="flex items-start gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          setClaimError('');
                          setMode('login');
                        }}
                        className="p-1.5 text-neutral-500 hover:text-neutral-900 hover:bg-neutral-100 rounded-full transition-colors cursor-pointer shrink-0 mt-0.5"
                        aria-label="Kembali ke masuk"
                      >
                        <ArrowLeft className="w-4 h-4" />
                      </button>
                      <div>
                        <h3 className="text-base font-bold text-neutral-900 tracking-tight flex items-center gap-1.5">
                          <ShieldCheck className="w-4 h-4 text-neutral-900" />
                          <span>Atur Sandi Superadmin</span>
                        </h3>
                        <p className="text-xs text-neutral-500 mt-0.5">
                          Sandi admin belum ditetapkan di server. Buat kata sandi minimal 8 karakter untuk aktivasi pertama kali.
                        </p>
                      </div>
                    </div>

                    {claimError && (
                      <div className="p-2.5 bg-red-50 border border-red-200 rounded-2xl text-xs text-red-600">
                        {claimError}
                      </div>
                    )}

                    <form onSubmit={handleAdminClaimSubmit} className="space-y-3 text-xs">
                      <div>
                        <label className="font-semibold text-neutral-700 block mb-1">
                          Kata Sandi Superadmin Baru
                        </label>
                        <input
                          type="password"
                          required
                          minLength={8}
                          maxLength={128}
                          placeholder="Minimal 8 karakter"
                          value={claimPassword}
                          onChange={(e) => setClaimPassword(e.target.value)}
                          className="w-full px-3.5 py-2.5 bg-neutral-50 border border-neutral-200 rounded-2xl text-neutral-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-400/40"
                        />
                      </div>

                      <div>
                        <label className="font-semibold text-neutral-700 block mb-1">
                          Konfirmasi Kata Sandi
                        </label>
                        <input
                          type="password"
                          required
                          minLength={8}
                          maxLength={128}
                          placeholder="Ulangi kata sandi admin"
                          value={claimConfirmPassword}
                          onChange={(e) => setClaimConfirmPassword(e.target.value)}
                          className="w-full px-3.5 py-2.5 bg-neutral-50 border border-neutral-200 rounded-2xl text-neutral-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-400/40"
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={isClaimingAdmin}
                        className="w-full py-3 bg-neutral-900 hover:bg-black text-white font-semibold text-xs rounded-2xl shadow-xs transition-all active:scale-[0.98] flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                      >
                        {isClaimingAdmin ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <ShieldCheck className="w-4 h-4" />
                        )}
                        <span>{isClaimingAdmin ? 'Mengaktifkan...' : 'Aktifkan & Masuk'}</span>
                      </button>
                    </form>
                  </div>
                ) : (
                  /* REGISTRATION VIEW (NAME + REQUIRED UNIQUE EMAIL + CITY + PASSWORD + CONFIRM) */
                  <div className="space-y-4 pt-4">
                    <div>
                      <h3 className="text-base font-bold text-neutral-900 tracking-tight">
                        Pendaftaran Akun Baru
                      </h3>
                      <p className="text-xs text-neutral-500 mt-0.5">
                        Lengkapi nama, email aktif, dan kata sandi Anda.
                      </p>
                    </div>

                    {registerError && (
                      <div className="p-2.5 bg-red-50 border border-red-200 rounded-2xl text-xs text-red-600 space-y-2">
                        <p>{registerError}</p>
                        {googleOpenInNewTab && typeof window !== 'undefined' && (
                          <a
                            href={window.location.href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-neutral-900 text-white rounded-xl text-[11px] font-semibold hover:bg-black transition-colors"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>Buka AROOS di Tab Browser</span>
                          </a>
                        )}
                      </div>
                    )}

                    {/* Registration Input Form */}
                    <form onSubmit={handleRegisterSubmit} className="space-y-3 text-xs">
                      <div>
                        <label className="font-semibold text-neutral-700 block mb-1">
                          Nama Lengkap
                        </label>
                        <input
                          type="text"
                          required
                          maxLength={80}
                          autoComplete="name"
                          placeholder="Contoh: Anindya Putri"
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          className="w-full px-3.5 py-2.5 bg-neutral-50 border border-neutral-200 rounded-2xl text-neutral-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-400/40 transition-all font-medium"
                          autoFocus
                        />
                      </div>

                      <div>
                        <label className="font-semibold text-neutral-700 block mb-1">
                          Email
                        </label>
                        <input
                          type="email"
                          required
                          maxLength={120}
                          autoComplete="email"
                          placeholder="Contoh: anindya@gmail.com"
                          value={email}
                          onChange={(e) => {
                            setEmail(e.target.value);
                            if (registerError) setRegisterError('');
                          }}
                          className="w-full px-3.5 py-2.5 bg-neutral-50 border border-neutral-200 rounded-2xl text-neutral-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-400/40 transition-all font-medium"
                        />
                      </div>

                      <div>
                        <label className="font-semibold text-neutral-700 block mb-1">
                          Nomor HP / WhatsApp <span className="text-red-500">*</span>
                        </label>
                        <input
                          type="tel"
                          required
                          maxLength={30}
                          autoComplete="tel"
                          placeholder="Contoh: 081298765432"
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          className="w-full px-3.5 py-2.5 bg-neutral-50 border border-neutral-200 rounded-2xl text-neutral-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-400/40 transition-all font-medium"
                        />
                      </div>



                      <div>
                        <label className="font-semibold text-neutral-700 block mb-1">
                          Kata Sandi
                        </label>
                        <div className="relative">
                          <input
                            type={showRegisterPassword ? 'text' : 'password'}
                            required
                            maxLength={128}
                            autoComplete="new-password"
                            placeholder="Minimal 4 karakter"
                            value={registerPassword}
                            onChange={(e) => setRegisterPassword(e.target.value)}
                            className="w-full pl-3.5 pr-10 py-2.5 bg-neutral-50 border border-neutral-200 rounded-2xl text-neutral-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-400/40 transition-all"
                          />
                          <button
                            type="button"
                            onClick={() => setShowRegisterPassword(!showRegisterPassword)}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-600 p-1 cursor-pointer"
                            aria-label="Tampilkan atau sembunyikan kata sandi"
                          >
                            {showRegisterPassword ? (
                              <EyeOff className="w-4 h-4" />
                            ) : (
                              <Eye className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                      </div>

                      <div>
                        <label className="font-semibold text-neutral-700 block mb-1">
                          Konfirmasi Kata Sandi
                        </label>
                        <div className="relative">
                          <input
                            type={showConfirmPassword ? 'text' : 'password'}
                            required
                            maxLength={128}
                            autoComplete="new-password"
                            placeholder="Ulangi kata sandi"
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                            className="w-full pl-3.5 pr-10 py-2.5 bg-neutral-50 border border-neutral-200 rounded-2xl text-neutral-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-400/40 transition-all"
                          />
                          <button
                            type="button"
                            onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-600 p-1 cursor-pointer"
                            aria-label="Tampilkan atau sembunyikan konfirmasi kata sandi"
                          >
                            {showConfirmPassword ? (
                              <EyeOff className="w-4 h-4" />
                            ) : (
                              <Eye className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                      </div>

                      <div className="pt-2">
                        <button
                          type="submit"
                          disabled={isSubmitting || isGoogleLoading}
                          className="w-full py-3 bg-neutral-900 hover:bg-black text-white font-semibold text-xs rounded-2xl shadow-xs transition-all active:scale-[0.98] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                        >
                          {isSubmitting ? (
                            <>
                              <Loader2 className="w-4 h-4 animate-spin" />
                              <span>Mendaftar...</span>
                            </>
                          ) : (
                            <>
                              <span>Daftar Sekarang</span>
                              <ArrowRight className="w-4 h-4" />
                            </>
                          )}
                        </button>
                      </div>
                    </form>

                    <div className="relative flex items-center py-0.5">
                      <div className="flex-grow border-t border-neutral-200" />
                      <span className="shrink mx-3 text-[11px] font-medium text-neutral-400">atau</span>
                      <div className="flex-grow border-t border-neutral-200" />
                    </div>

                    <button
                      type="button"
                      disabled={isGoogleLoading || isSubmitting}
                      onClick={handleGoogleAuth}
                      className="w-full py-2.5 px-4 bg-white hover:bg-neutral-50 border border-neutral-200 text-neutral-800 font-semibold text-xs rounded-2xl shadow-2xs transition-all active:scale-[0.98] flex items-center justify-center gap-2.5 disabled:opacity-50 cursor-pointer"
                    >
                      {isGoogleLoading ? (
                        <Loader2 className="w-4 h-4 animate-spin text-neutral-500" />
                      ) : (
                        <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                          <path
                            fill="#4285F4"
                            d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                          />
                          <path
                            fill="#34A853"
                            d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                          />
                          <path
                            fill="#FBBC05"
                            d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                          />
                          <path
                            fill="#EA4335"
                            d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                          />
                        </svg>
                      )}
                      <span>{isGoogleLoading ? 'Menghubungkan...' : 'Daftar dengan Google'}</span>
                    </button>

                    {/* Switch to Login */}
                    <div className="text-center pt-1 text-xs text-neutral-600">
                      <span>Sudah memiliki akun? </span>
                      <button
                        type="button"
                        onClick={() => {
                          setLoginError('');
                          setRegisterError('');
                          setMode('login');
                        }}
                        className="font-bold text-neutral-900 hover:underline inline-block cursor-pointer"
                      >
                        Masuk di Sini
                      </button>
                    </div>
                  </div>
                )}
                </div>

                {/* Mobile-only Bottom Close Bar */}
                <div className="sm:hidden shrink-0 px-4 py-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-neutral-100 bg-white flex items-center justify-center">
                  <button
                    type="button"
                    onClick={onClose}
                    className="w-11 h-11 rounded-full bg-neutral-100 hover:bg-neutral-200 active:scale-95 text-neutral-700 flex items-center justify-center transition-all cursor-pointer"
                    aria-label="Tutup"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
