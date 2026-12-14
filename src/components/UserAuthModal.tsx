import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  X, ArrowRight, LogIn, ArrowLeft,
  Eye, EyeOff, Check, Loader2, ShieldCheck, KeyRound, ExternalLink, Mail, RefreshCw,
} from 'lucide-react';
import { UserAccount } from '../types';
import {
  setCurrentUserAccount,
  normalizeEmail,
  isValidEmailFormat,
} from '../utils/userDb';
import {
  completeGoogleUserSignIn,
  isEmailRegistered,
  linkAuthUidToUserDoc,
  registerUserWithEmail,
  requestOfficialPasswordResetEmail,
  resolveUserAccountForFirebaseUser,
  saveUserToFirestore,
  verifyLegacyLoginOnServer,
} from '../services/phoneAuthService';
import { establishFirebaseChatSession } from '../services/chatService';
import {
  claimSuperadminPassword,
  getSuperadminStatus,
  loginSuperadmin,
} from '../services/adminService';
import {
  formatEmailAuthError,
  logOut,
  registerWithEmailPassword,
  reloadCurrentFirebaseUser,
  sendVerificationEmailToCurrentUser,
  signInWithEmailPassword,
} from '../lib/firebaseAuth';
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
  const [mode, setMode] = useState<
    'login' | 'register' | 'forgot' | 'verifyEmail' | 'legacyUpgrade' | 'adminClaim'
  >(initialMode);
  const [successState, setSuccessState] = useState<'idle' | 'processing' | 'success'>('idle');

  // Login form state
  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [isCheckingLogin, setIsCheckingLogin] = useState(false);

  // Forgot password state (Official Firebase Auth Reset Link)
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotError, setForgotError] = useState('');
  const [forgotSuccess, setForgotSuccess] = useState('');
  const [forgotCooldown, setForgotCooldown] = useState(0);
  const [isResettingPassword, setIsResettingPassword] = useState(false);

  // Mandatory Email Verification gate state
  const [verifyEmailTarget, setVerifyEmailTarget] = useState('');
  const [verifyError, setVerifyError] = useState('');
  const [verifyNotice, setVerifyNotice] = useState('');
  const [verifyResendCooldown, setVerifyResendCooldown] = useState(0);
  const [isCheckingVerify, setIsCheckingVerify] = useState(false);
  const [isResendingVerify, setIsResendingVerify] = useState(false);
  const [pendingActionAfterVerify, setPendingActionAfterVerify] = useState<'login' | 'register'>('login');

  // Legacy password upgrade state (< 8 chars -> >= 8 chars before Firebase Auth migration)
  const [legacyUpgradeContext, setLegacyUpgradeContext] = useState<{
    userId: string;
    email: string;
    name: string;
  } | null>(null);
  const [upgradePassword, setUpgradePassword] = useState('');
  const [upgradeConfirmPassword, setUpgradeConfirmPassword] = useState('');
  const [showUpgradePassword, setShowUpgradePassword] = useState(false);
  const [upgradeError, setUpgradeError] = useState('');
  const [isUpgradingLegacy, setIsUpgradingLegacy] = useState(false);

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

  useEffect(() => {
    if (forgotCooldown <= 0) return;
    const id = window.setInterval(() => {
      setForgotCooldown((s) => (s > 1 ? s - 1 : 0));
    }, 1000);
    return () => window.clearInterval(id);
  }, [forgotCooldown]);

  useEffect(() => {
    if (verifyResendCooldown <= 0) return;
    const id = window.setInterval(() => {
      setVerifyResendCooldown((s) => (s > 1 ? s - 1 : 0));
    }, 1000);
    return () => window.clearInterval(id);
  }, [verifyResendCooldown]);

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
      setVerifyError('');
      setVerifyNotice('');
      setUpgradeError('');
      setClaimError('');
      setGoogleOpenInNewTab(false);
      setForgotEmail('');
      setVerifyEmailTarget('');
      setLegacyUpgradeContext(null);
      setUpgradePassword('');
      setUpgradeConfirmPassword('');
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

  const finalizeAuthenticatedFirebaseUser = async (
    fbUser: import('firebase/auth').User,
    action: 'login' | 'register',
    options?: { skipLoginConfirm?: boolean }
  ): Promise<boolean> => {
    let resolvedAccount = await resolveUserAccountForFirebaseUser(fbUser);

    if (!resolvedAccount) {
      const cleanEmail = normalizeEmail(fbUser.email || '').slice(0, 120);
      const fallbackName = (
        fbUser.displayName ||
        (cleanEmail ? cleanEmail.split('@')[0] : '') ||
        'Pengguna AROOS'
      )
        .trim()
        .slice(0, 80);
      const today = new Date().toISOString().split('T')[0];
      const draft: UserAccount = {
        id: fbUser.uid,
        authUid: fbUser.uid,
        name: fallbackName,
        email: cleanEmail,
        phone: (fbUser.phoneNumber || '').slice(0, 30),
        password: '',
        roles: ['buyer', 'seller'],
        activeRole: 'buyer',
        buyerProfile: {
          city: 'Jakarta Selatan',
          address: '',
          postalCode: '',
          totalOrdersCount: 0,
        },
        sellerProfile: {
          brandName: fallbackName,
          brandCity: 'Jakarta Selatan',
          planId: 'starter',
          registeredAt: today,
          verifiedBrand: true,
        },
        createdAt: today,
      };
      resolvedAccount = await saveUserToFirestore(draft, { clearLegacyPassword: true });
    }

    if (resolvedAccount.accountStatus === 'blocked') {
      const msg = `Akun Anda diblokir oleh admin${
        resolvedAccount.statusReason ? `: ${resolvedAccount.statusReason}` : '.'
      }`;
      setLoginError(msg);
      setVerifyError(msg);
      await logOut().catch(() => {});
      return false;
    }

    if (resolvedAccount.accountStatus === 'banned') {
      const msg = `Akun Anda dibanned permanen${
        resolvedAccount.statusReason ? `: ${resolvedAccount.statusReason}` : '.'
      }`;
      setLoginError(msg);
      setVerifyError(msg);
      await logOut().catch(() => {});
      return false;
    }

    if (!options?.skipLoginConfirm && action === 'login') {
      const okLogin = await confirm({
        title: 'Masuk ke Akun',
        message: `Lanjut masuk sebagai ${resolvedAccount.name}?`,
        confirmLabel: 'Masuk',
      });
      if (!okLogin) {
        await logOut().catch(() => {});
        return false;
      }
    }

    setCurrentUserAccount(resolvedAccount);
    try {
      await establishFirebaseChatSession({
        name: resolvedAccount.name,
        brandName: resolvedAccount.sellerProfile?.brandName,
      });
    } catch {}

    void recordAuthTelemetryLog({
      userId: resolvedAccount.id,
      userName: resolvedAccount.name,
      userEmail: resolvedAccount.email,
      action,
      fallbackCity:
        resolvedAccount.buyerProfile?.city ||
        resolvedAccount.sellerProfile?.brandCity ||
        'Indonesia',
    });

    startSuccessTransition(resolvedAccount);
    return true;
  };

  const enterEmailVerificationGate = (targetEmail: string, action: 'login' | 'register', notice?: string) => {
    setVerifyEmailTarget(targetEmail);
    setPendingActionAfterVerify(action);
    setVerifyError('');
    setVerifyNotice(notice || '');
    setVerifyResendCooldown(60);
    setMode('verifyEmail');
  };

  // Handle Login with Firebase Auth + seamless legacy account migration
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

      const normalizedEmailInput = normalizeEmail(trimmedInput);
      let resolvedEmailForLegacy = normalizedEmailInput.includes('@') ? normalizedEmailInput : '';

      // 1. Primary path: Official Firebase Auth Email/Password login
      if (resolvedEmailForLegacy) {
        try {
          const cred = await signInWithEmailPassword(resolvedEmailForLegacy, loginPassword);
          if (!cred.user.emailVerified) {
            try {
              await sendVerificationEmailToCurrentUser();
            } catch {}
            enterEmailVerificationGate(
              cred.user.email || resolvedEmailForLegacy,
              'login',
              'Email Anda belum terverifikasi. Kami telah mengirim link verifikasi ke kotak masuk Anda.'
            );
            return;
          }
          await finalizeAuthenticatedFirebaseUser(cred.user, 'login');
          return;
        } catch (fbErr: unknown) {
          const formatted = formatEmailAuthError(fbErr);
          const isCredentialMiss =
            formatted.code === 'auth/invalid-credential' ||
            formatted.code === 'auth/user-not-found' ||
            formatted.code === 'auth/wrong-password';
          if (!isCredentialMiss) {
            setLoginError(formatted.message);
            return;
          }
        }
      }

      // 2. Legacy bridge path: Verify legacy Firestore credentials safely on the server
      const legacyCheck = await verifyLegacyLoginOnServer(trimmedInput, loginPassword);
      if (!legacyCheck.ok || !legacyCheck.userId) {
        setLoginError(
          legacyCheck.error ||
            'Email atau kata sandi salah. Jika akun terdaftar lewat Google, gunakan Lanjutkan dengan Google.'
        );
        return;
      }

      const legacyEmail = normalizeEmail(legacyCheck.email || resolvedEmailForLegacy || '');
      if (!legacyEmail || !isValidEmailFormat(legacyEmail)) {
        setLoginError('Akun ini belum memiliki alamat email valid. Hubungi admin atau daftar akun baru.');
        return;
      }

      // If account already migrated to Firebase Auth, try signing into Firebase Auth using resolved email
      if (legacyCheck.alreadyAuthLinked) {
        try {
          const cred = await signInWithEmailPassword(legacyEmail, loginPassword);
          if (!cred.user.emailVerified) {
            try {
              await sendVerificationEmailToCurrentUser();
            } catch {}
            enterEmailVerificationGate(
              cred.user.email || legacyEmail,
              'login',
              'Email Anda belum terverifikasi. Silakan cek link verifikasi di email Anda.'
            );
            return;
          }
          await finalizeAuthenticatedFirebaseUser(cred.user, 'login');
          return;
        } catch (fbErr: unknown) {
          setLoginError(formatEmailAuthError(fbErr).message);
          return;
        }
      }

      // Legacy user with old password shorter than 8 characters -> prompt password upgrade first
      if (loginPassword.length < 8) {
        setLegacyUpgradeContext({
          userId: legacyCheck.userId,
          email: legacyEmail,
          name: legacyCheck.name || 'Pengguna AROOS',
        });
        setUpgradePassword('');
        setUpgradeConfirmPassword('');
        setUpgradeError('');
        setMode('legacyUpgrade');
        return;
      }

      const okMigrate = await confirm({
        title: 'Masuk & Verifikasi Email',
        message: `Lanjut masuk sebagai ${legacyCheck.name || legacyEmail} dan kirim verifikasi email?`,
        confirmLabel: 'Lanjutkan',
      });
      if (!okMigrate) return;

      try {
        const cred = await registerWithEmailPassword(legacyEmail, loginPassword, legacyCheck.name);
        await linkAuthUidToUserDoc(legacyCheck.userId, cred.user.uid, {
          clearLegacyPassword: true,
        });
        if (cred.user.emailVerified) {
          await finalizeAuthenticatedFirebaseUser(cred.user, 'login', { skipLoginConfirm: true });
        } else {
          enterEmailVerificationGate(
            legacyEmail,
            'login',
            'Untuk keamanan akun, verifikasi alamat email Anda satu kali lewat link yang baru dikirim.'
          );
        }
      } catch (migErr: unknown) {
        const formatted = formatEmailAuthError(migErr);
        if (formatted.code === 'auth/email-already-in-use') {
          setLoginError(
            'Email ini sudah terhubung dengan akun Google atau sandi terbaru. Coba Lanjutkan dengan Google atau klik Lupa Kata Sandi.'
          );
        } else {
          setLoginError(formatted.message);
        }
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

  const handleLegacyUpgradeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!legacyUpgradeContext) return;
    setUpgradeError('');

    if (upgradePassword.length < 8) {
      setUpgradeError('Kata sandi baru minimal 8 karakter.');
      return;
    }
    if (upgradePassword !== upgradeConfirmPassword) {
      setUpgradeError('Konfirmasi kata sandi tidak cocok.');
      return;
    }

    const ok = await confirm({
      title: 'Perbarui Kata Sandi',
      message: `Simpan kata sandi baru untuk ${legacyUpgradeContext.email} dan kirim link verifikasi email?`,
      confirmLabel: 'Lanjutkan',
    });
    if (!ok) return;

    setIsUpgradingLegacy(true);
    try {
      const cred = await registerWithEmailPassword(
        legacyUpgradeContext.email,
        upgradePassword,
        legacyUpgradeContext.name
      );
      await linkAuthUidToUserDoc(legacyUpgradeContext.userId, cred.user.uid, {
        clearLegacyPassword: true,
      });
      setUpgradePassword('');
      setUpgradeConfirmPassword('');
      if (cred.user.emailVerified) {
        await finalizeAuthenticatedFirebaseUser(cred.user, 'login', { skipLoginConfirm: true });
      } else {
        enterEmailVerificationGate(
          legacyUpgradeContext.email,
          'login',
          'Kata sandi diperbarui. Klik link verifikasi yang kami kirim ke email Anda untuk masuk.'
        );
      }
    } catch (err: unknown) {
      const formatted = formatEmailAuthError(err);
      setUpgradeError(formatted.message);
    } finally {
      setIsUpgradingLegacy(false);
    }
  };

  const handleCheckEmailVerified = async () => {
    setVerifyError('');
    setIsCheckingVerify(true);
    try {
      const refreshedUser = await reloadCurrentFirebaseUser();
      if (!refreshedUser) {
        setVerifyError('Sesi verifikasi berakhir. Silakan masuk ulang.');
        return;
      }
      if (!refreshedUser.emailVerified) {
        setVerifyError('Email belum terverifikasi. Klik link di email Anda lalu coba lagi.');
        return;
      }
      await finalizeAuthenticatedFirebaseUser(refreshedUser, pendingActionAfterVerify, {
        skipLoginConfirm: true,
      });
    } catch (err: unknown) {
      setVerifyError(formatEmailAuthError(err).message);
    } finally {
      setIsCheckingVerify(false);
    }
  };

  const handleResendVerificationEmail = async () => {
    if (verifyResendCooldown > 0) return;
    setVerifyError('');

    const ok = await confirm({
      title: 'Kirim Ulang Verifikasi',
      message: `Kirim ulang link verifikasi ke ${verifyEmailTarget}?`,
      confirmLabel: 'Kirim',
    });
    if (!ok) return;

    setIsResendingVerify(true);
    try {
      await sendVerificationEmailToCurrentUser();
      setVerifyResendCooldown(60);
      setVerifyNotice('Link verifikasi baru telah dikirim. Periksa kotak masuk atau folder spam Anda.');
    } catch (err: unknown) {
      setVerifyError(formatEmailAuthError(err).message);
    } finally {
      setIsResendingVerify(false);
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

    if (forgotCooldown > 0) {
      setForgotError(`Tunggu ${forgotCooldown} detik sebelum mengirim ulang link reset.`);
      return;
    }

    const cleanEmail = normalizeEmail(forgotEmail);
    if (!cleanEmail || !isValidEmailFormat(cleanEmail)) {
      setForgotError('Masukkan alamat email yang valid. Contoh: nama@domain.com');
      return;
    }

    const ok = await confirm({
      title: 'Kirim Link Reset Sandi',
      message: `Kirim tautan atur ulang kata sandi resmi ke ${cleanEmail}?`,
      confirmLabel: 'Kirim Link',
      tone: 'warning',
    });
    if (!ok) return;

    setIsResettingPassword(true);
    try {
      const result = await requestOfficialPasswordResetEmail(cleanEmail);
      setForgotSuccess(result.message);
      setForgotCooldown(result.cooldownSeconds || 60);
      setLoginIdentifier(cleanEmail);
      setLoginPassword('');
    } catch (err: unknown) {
      setForgotError(
        err instanceof Error && err.message
          ? err.message
          : 'Gagal mengirim link atur ulang kata sandi.'
      );
    } finally {
      setIsResettingPassword(false);
    }
  };

  // Handle Registration with Firebase Auth Email Verification & 8-char Password Minimum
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

    if (!registerPassword || registerPassword.length < 8) {
      setRegisterError('Kata sandi wajib diisi (minimal 8 karakter).');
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

      const cred = await registerWithEmailPassword(
        normalizedEmail,
        registerPassword,
        effectiveName
      );
      const today = new Date().toISOString().split('T')[0];

      const accountDraft: UserAccount = {
        id: cred.user.uid,
        authUid: cred.user.uid,
        name: effectiveName.slice(0, 80),
        email: normalizedEmail.slice(0, 120),
        phone: effectivePhone.slice(0, 30),
        password: '',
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

      try {
        await registerUserWithEmail(accountDraft, { skipEmailCheck: true });
      } catch (regErr) {
        await cred.user.delete().catch(() => {});
        throw regErr;
      }

      setName('');
      setEmail('');
      setPhone('');
      setRegisterPassword('');
      setConfirmPassword('');

      if (cred.user.emailVerified) {
        await finalizeAuthenticatedFirebaseUser(cred.user, 'register', { skipLoginConfirm: true });
      } else {
        enterEmailVerificationGate(
          normalizedEmail,
          'register',
          'Akun dibuat. Klik link verifikasi yang kami kirim ke email Anda untuk mulai menggunakan akun.'
        );
      }
    } catch (err: unknown) {
      console.error('Registration error:', err);
      const formatted = formatEmailAuthError(err);
      setRegisterError(
        formatted.message ||
          (err instanceof Error && err.message ? err.message : 'Gagal mendaftar. Silakan coba lagi.')
      );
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
                              const maybeEmail = normalizeEmail(loginIdentifier);
                              setForgotEmail(maybeEmail.includes('@') ? maybeEmail : '');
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
                          setForgotSuccess('');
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
                          Masukkan alamat email terdaftar untuk menerima tautan reset kata sandi resmi.
                        </p>
                      </div>
                    </div>

                    {forgotError && (
                      <div className="p-2.5 bg-red-50 border border-red-200 rounded-2xl text-xs text-red-600">
                        {forgotError}
                      </div>
                    )}
                    {forgotSuccess && (
                      <div className="px-3.5 py-3 bg-neutral-50 border border-neutral-200/80 rounded-xl space-y-2">
                        <div className="flex items-start gap-2 text-xs text-neutral-600 leading-relaxed">
                          <Check className="w-3.5 h-3.5 shrink-0 mt-0.5 text-neutral-900" />
                          <span>{forgotSuccess}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setForgotSuccess('');
                            setMode('login');
                          }}
                          className="pl-5.5 text-xs font-semibold text-neutral-900 underline underline-offset-4 decoration-neutral-300 hover:decoration-neutral-900 transition-colors cursor-pointer"
                        >
                          Kembali ke Halaman Masuk
                        </button>
                      </div>
                    )}

                    <form onSubmit={handleForgotSubmit} className="space-y-3 text-xs">
                      <div>
                        <label className="font-semibold text-neutral-700 block mb-1">
                          Email Terdaftar
                        </label>
                        <input
                          type="email"
                          required
                          maxLength={120}
                          autoComplete="email"
                          placeholder="Contoh: anindya@gmail.com"
                          value={forgotEmail}
                          onChange={(e) => {
                            setForgotEmail(e.target.value);
                            if (forgotError) setForgotError('');
                          }}
                          className="w-full px-3.5 py-2.5 bg-neutral-50 border border-neutral-200 rounded-2xl text-neutral-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-400/40"
                          autoFocus
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={isResettingPassword || forgotCooldown > 0}
                        className="w-full py-3 bg-neutral-900 hover:bg-black text-white font-semibold text-xs rounded-2xl shadow-xs transition-all active:scale-[0.98] flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                      >
                        {isResettingPassword ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <KeyRound className="w-4 h-4" />
                        )}
                        <span>
                          {isResettingPassword
                            ? 'Mengirim Link...'
                            : forgotCooldown > 0
                              ? `Kirim Ulang (${forgotCooldown}d)`
                              : 'Kirim Link Reset ke Email'}
                        </span>
                      </button>
                    </form>
                  </div>
                ) : mode === 'verifyEmail' ? (
                  <div className="space-y-4 pt-4">
                    <div className="flex items-start gap-2.5">
                      <button
                        type="button"
                        onClick={async () => {
                          await logOut().catch(() => {});
                          setVerifyError('');
                          setVerifyNotice('');
                          setMode('login');
                        }}
                        className="p-1.5 text-neutral-500 hover:text-neutral-900 hover:bg-neutral-100 rounded-full transition-colors cursor-pointer shrink-0 mt-0.5"
                        aria-label="Kembali ke masuk"
                      >
                        <ArrowLeft className="w-4 h-4" />
                      </button>
                      <div>
                        <h3 className="text-base font-bold text-neutral-900 tracking-tight">
                          Verifikasi Email Anda
                        </h3>
                        <p className="text-xs text-neutral-500 mt-0.5 leading-relaxed">
                          Buka kotak masuk atau folder spam{' '}
                          <span className="font-semibold text-neutral-800">{verifyEmailTarget}</span>{' '}
                          lalu klik link verifikasi sebelum melanjutkan.
                        </p>
                      </div>
                    </div>

                    {verifyError && (
                      <div className="p-2.5 bg-red-50 border border-red-200 rounded-2xl text-xs text-red-600">
                        {verifyError}
                      </div>
                    )}
                    {verifyNotice && (
                      <div className="p-2.5 bg-neutral-50 border border-neutral-200 rounded-2xl text-xs text-neutral-700 flex items-start gap-1.5">
                        <Mail className="w-3.5 h-3.5 shrink-0 mt-0.5 text-neutral-600" />
                        <span>{verifyNotice}</span>
                      </div>
                    )}

                    <div className="space-y-2.5 pt-1 text-xs">
                      <button
                        type="button"
                        disabled={isCheckingVerify}
                        onClick={handleCheckEmailVerified}
                        className="w-full py-3 bg-neutral-900 hover:bg-black text-white font-semibold text-xs rounded-2xl shadow-xs transition-all active:scale-[0.98] flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                      >
                        {isCheckingVerify ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Check className="w-4 h-4" />
                        )}
                        <span>{isCheckingVerify ? 'Memeriksa...' : 'Saya Sudah Verifikasi'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={isResendingVerify || verifyResendCooldown > 0}
                        onClick={handleResendVerificationEmail}
                        className="w-full py-2.5 px-4 bg-white hover:bg-neutral-50 border border-neutral-200 text-neutral-800 font-semibold text-xs rounded-2xl transition-all flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                      >
                        {isResendingVerify ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {verifyResendCooldown > 0
                            ? `Kirim Ulang (${verifyResendCooldown}d)`
                            : 'Kirim Ulang Email Verifikasi'}
                        </span>
                      </button>
                    </div>
                  </div>
                ) : mode === 'legacyUpgrade' && legacyUpgradeContext ? (
                  <div className="space-y-4 pt-4">
                    <div className="flex items-start gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          setUpgradeError('');
                          setMode('login');
                        }}
                        className="p-1.5 text-neutral-500 hover:text-neutral-900 hover:bg-neutral-100 rounded-full transition-colors cursor-pointer shrink-0 mt-0.5"
                        aria-label="Kembali ke masuk"
                      >
                        <ArrowLeft className="w-4 h-4" />
                      </button>
                      <div>
                        <h3 className="text-base font-bold text-neutral-900 tracking-tight">
                          Perbarui Kata Sandi Akun
                        </h3>
                        <p className="text-xs text-neutral-500 mt-0.5">
                          Untuk keamanan akun <span className="font-semibold text-neutral-800">{legacyUpgradeContext.email}</span>, buat kata sandi baru minimal 8 karakter.
                        </p>
                      </div>
                    </div>

                    {upgradeError && (
                      <div className="p-2.5 bg-red-50 border border-red-200 rounded-2xl text-xs text-red-600">
                        {upgradeError}
                      </div>
                    )}

                    <form onSubmit={handleLegacyUpgradeSubmit} className="space-y-3 text-xs">
                      <div>
                        <label className="font-semibold text-neutral-700 block mb-1">
                          Kata Sandi Baru
                        </label>
                        <div className="relative">
                          <input
                            type={showUpgradePassword ? 'text' : 'password'}
                            required
                            minLength={8}
                            maxLength={128}
                            autoComplete="new-password"
                            placeholder="Minimal 8 karakter"
                            value={upgradePassword}
                            onChange={(e) => setUpgradePassword(e.target.value)}
                            className="w-full pl-3.5 pr-10 py-2.5 bg-neutral-50 border border-neutral-200 rounded-2xl text-neutral-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-400/40"
                            autoFocus
                          />
                          <button
                            type="button"
                            onClick={() => setShowUpgradePassword((p) => !p)}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-600 p-1 cursor-pointer"
                            aria-label="Tampilkan sandi"
                          >
                            {showUpgradePassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>

                      <div>
                        <label className="font-semibold text-neutral-700 block mb-1">
                          Konfirmasi Kata Sandi Baru
                        </label>
                        <input
                          type={showUpgradePassword ? 'text' : 'password'}
                          required
                          minLength={8}
                          maxLength={128}
                          autoComplete="new-password"
                          placeholder="Ulangi kata sandi baru"
                          value={upgradeConfirmPassword}
                          onChange={(e) => setUpgradeConfirmPassword(e.target.value)}
                          className="w-full px-3.5 py-2.5 bg-neutral-50 border border-neutral-200 rounded-2xl text-neutral-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-400/40"
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={isUpgradingLegacy}
                        className="w-full py-3 bg-neutral-900 hover:bg-black text-white font-semibold text-xs rounded-2xl shadow-xs transition-all active:scale-[0.98] flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                      >
                        {isUpgradingLegacy ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <KeyRound className="w-4 h-4" />
                        )}
                        <span>{isUpgradingLegacy ? 'Menyimpan...' : 'Simpan & Verifikasi Email'}</span>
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
                            placeholder="Minimal 8 karakter"
                            minLength={8}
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
