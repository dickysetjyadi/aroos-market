import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  reauthenticateWithCredential,
  RecaptchaVerifier,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInAnonymously,
  signInWithEmailAndPassword,
  signInWithPhoneNumber,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updatePassword,
  updateProfile,
  type Auth,
  type ConfirmationResult,
  type User,
  type UserCredential,
} from 'firebase/auth';
import { app, GOOGLE_REDIRECT_PENDING_KEY, setAuthDebugSnapshot } from './firebase';

let authInstance: Auth | null = null;
let googleProviderInstance: GoogleAuthProvider | null = null;
let authSnapshotUnsubscribed = false;

export function getFirebaseAuth(): Auth {
  if (!authInstance) {
    authInstance = getAuth(app);
    authInstance.useDeviceLanguage();
    if (!authSnapshotUnsubscribed) {
      authSnapshotUnsubscribed = true;
      onAuthStateChanged(authInstance, (user) => {
        setAuthDebugSnapshot(
          user
            ? {
                userId: user.uid,
                email: user.email,
                emailVerified: user.emailVerified,
                isAnonymous: user.isAnonymous,
                tenantId: user.tenantId,
                providerInfo:
                  user.providerData?.map((provider) => ({
                    providerId: provider.providerId,
                    email: provider.email,
                  })) || [],
              }
            : {}
        );
      });
    }
  }
  return authInstance;
}

function getGoogleProvider(): GoogleAuthProvider {
  if (!googleProviderInstance) {
    googleProviderInstance = new GoogleAuthProvider();
    googleProviderInstance.setCustomParameters({ prompt: 'select_account' });
  }
  return googleProviderInstance;
}

export function getCurrentFirebaseUser(): User | null {
  return getFirebaseAuth().currentUser;
}

export async function waitForFirebaseAuthUser(): Promise<User | null> {
  const auth = getFirebaseAuth();
  try {
    await auth.authStateReady();
  } catch {
    // ignore
  }
  return auth.currentUser;
}

export async function getFirebaseIdToken(): Promise<string | null> {
  const user = getCurrentFirebaseUser();
  if (!user) return null;
  try {
    return await user.getIdToken();
  } catch {
    return null;
  }
}

/**
 * Ensures an authenticated Firebase Auth session exists before accessing
 * Firebase Storage or owner-protected Firestore resources.
 * For custom Email/Password users without a Google session, silently signs into
 * Firebase Anonymous Auth so every upload is bound to a real request.auth.uid.
 */
export async function ensureFirebaseStorageAuthSession(): Promise<User> {
  const auth = getFirebaseAuth();
  try {
    await auth.authStateReady();
  } catch {
    // ignore
  }

  if (auth.currentUser) {
    return auth.currentUser;
  }

  try {
    const cred = await signInAnonymously(auth);
    return cred.user;
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code || '';
    if (
      code === 'auth/operation-not-allowed' ||
      code === 'auth/admin-restricted-operation'
    ) {
      throw new Error(
        'Upload foto Storage membutuhkan Anonymous Auth diaktifkan di Firebase Console, atau silakan masuk menggunakan Google.'
      );
    }
    throw new Error(
      'Gagal mengautentikasi sesi upload foto ke Storage. Periksa koneksi internet Anda lalu coba lagi.'
    );
  }
}

function isStandaloneTopWindow(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self === window.top;
  } catch {
    return false;
  }
}

export function isEmbeddedIframe(): boolean {
  return !isStandaloneTopWindow();
}

function isMobileBrowserStandalone(): boolean {
  if (!isStandaloneTopWindow() || typeof navigator === 'undefined') return false;
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobi/i.test(
    navigator.userAgent || ''
  );
}

function isInAppBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /FBAN|FBAV|Instagram|Line\/|MicroMessenger|BytedanceWebview|TikTok|Musical_ly|Snapchat/i.test(
    ua
  );
}

export async function signInWithGoogle(): Promise<UserCredential> {
  if (isInAppBrowser()) {
    const err = new Error('auth/in-app-browser') as Error & { code?: string };
    err.code = 'auth/in-app-browser';
    throw err;
  }

  const auth = getFirebaseAuth();
  const provider = getGoogleProvider();

  try {
    return await signInWithPopup(auth, provider);
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code || '';
    const rawMsg = err instanceof Error ? err.message : String(err || '');

    const isUnauthorizedDomain =
      code === 'auth/unauthorized-domain' || rawMsg.includes('unauthorized-domain');
    const shouldFallbackToRedirect =
      !isUnauthorizedDomain &&
      isStandaloneTopWindow() &&
      (code === 'auth/popup-blocked' ||
        code === 'auth/operation-not-supported-in-this-environment' ||
        code === 'auth/web-storage-unsupported' ||
        code === 'auth/cancelled-popup-request' ||
        (isMobileBrowserStandalone() &&
          (code === 'auth/internal-error' ||
            rawMsg.includes('missing initial state') ||
            rawMsg.includes('Unable to process request'))));

    if (shouldFallbackToRedirect) {
      try {
        sessionStorage.setItem(GOOGLE_REDIRECT_PENDING_KEY, '1');
      } catch {}
      await signInWithRedirect(auth, provider);
      return new Promise<UserCredential>(() => {});
    }

    throw err;
  }
}

export async function getGoogleRedirectResult(): Promise<UserCredential | null> {
  return getRedirectResult(getFirebaseAuth());
}

export function formatGoogleAuthError(err: unknown): {
  isCancelled: boolean;
  code: string;
  message: string;
  offerOpenInNewTab?: boolean;
} {
  const code = (err as { code?: string })?.code || '';
  const rawMsg = err instanceof Error ? err.message : String(err || '');
  const embedded = isEmbeddedIframe();

  if (
    code === 'auth/popup-closed-by-user' ||
    code === 'auth/user-cancelled' ||
    rawMsg.includes('auth/user-cancelled') ||
    rawMsg.includes('auth/popup-closed-by-user') ||
    rawMsg.includes('IdP denied access') ||
    (code === 'auth/cancelled-popup-request' && !embedded)
  ) {
    return { isCancelled: true, code, message: '' };
  }

  if (code === 'auth/cancelled-popup-request' && embedded) {
    return {
      isCancelled: false,
      code,
      offerOpenInNewTab: true,
      message:
        'Login Google terhalang oleh pratinjau halaman di browser HP. Buka AROOS di tab browser baru agar login Google berjalan normal.',
    };
  }

  if (code === 'auth/in-app-browser' || rawMsg.includes('disallowed_useragent')) {
    return {
      isCancelled: false,
      code,
      offerOpenInNewTab: true,
      message:
        'Browser dalam aplikasi membatasi login Google. Buka AROOS di Safari/Chrome atau masuk menggunakan Email & Kata Sandi.',
    };
  }

  if (code === 'auth/unauthorized-domain' || rawMsg.includes('unauthorized-domain')) {
    const host =
      typeof window !== 'undefined' && window.location?.hostname
        ? window.location.hostname
        : 'domain ini';
    return {
      isCancelled: false,
      code,
      message: `Domain "${host}" belum terdaftar di Firebase Authentication (Authorized Domains). Tambahkan "${host}" di Firebase Console atau masuk menggunakan Email & Kata Sandi.`,
    };
  }

  if (
    code === 'auth/popup-blocked' ||
    code === 'auth/operation-not-supported-in-this-environment'
  ) {
    return {
      isCancelled: false,
      code,
      offerOpenInNewTab: embedded,
      message: embedded
        ? 'Popup login Google diblokir di mode pratinjau. Buka AROOS di tab browser baru lalu coba masuk dengan Google lagi.'
        : 'Popup login diblokir oleh browser. Izinkan popup di pengaturan browser lalu coba lagi.',
    };
  }

  if (code === 'auth/operation-not-allowed') {
    return {
      isCancelled: false,
      code,
      message: 'Metode login Google belum diaktifkan di Firebase Console.',
    };
  }

  if (
    code === 'auth/web-storage-unsupported' ||
    rawMsg.includes('missing initial state') ||
    (code === 'auth/internal-error' && embedded)
  ) {
    return {
      isCancelled: false,
      code,
      offerOpenInNewTab: embedded,
      message: embedded
        ? 'Safari/browser memblokir sesi popup Google di dalam pratinjau. Buka AROOS di tab browser baru untuk melanjutkan.'
        : 'Penyimpanan sesi browser diblokir (cookie pihak ketiga atau mode privat). Gunakan browser Chrome/Safari reguler atau masuk menggunakan Email.',
    };
  }

  if (code === 'auth/network-request-failed') {
    return {
      isCancelled: false,
      code,
      message: 'Koneksi internet bermasalah saat menghubungi Google. Periksa jaringan Anda lalu coba lagi.',
    };
  }

  if (code === 'auth/account-exists-with-different-credential') {
    return {
      isCancelled: false,
      code,
      message:
        'Email Google ini sudah terdaftar dengan metode lain. Silakan masuk menggunakan Email & Kata Sandi.',
    };
  }

  const suffix = code ? ` (${code})` : '';
  return {
    isCancelled: false,
    code,
    offerOpenInNewTab: embedded,
    message: embedded
      ? `Login Google gagal di dalam pratinjau${suffix}. Coba buka AROOS di tab browser baru atau masuk menggunakan Email & Kata Sandi.`
      : `Gagal masuk dengan Google${suffix}. Silakan coba lagi atau gunakan Email & Kata Sandi.`,
  };
}

export async function logOut(): Promise<void> {
  if (!authInstance) {
    authInstance = getAuth(app);
  }
  return signOut(authInstance);
}

export function createFirebaseRecaptchaVerifier(containerEl: HTMLElement): RecaptchaVerifier {
  return new RecaptchaVerifier(getFirebaseAuth(), containerEl, {
    size: 'invisible',
    callback: () => {},
    'expired-callback': () => {
      console.warn('reCAPTCHA expired');
    },
  });
}

export async function sendPhoneOtpWithFirebase(
  e164Phone: string,
  verifier: RecaptchaVerifier
): Promise<ConfirmationResult> {
  return signInWithPhoneNumber(getFirebaseAuth(), e164Phone, verifier);
}

export async function registerWithEmailPassword(
  email: string,
  password: string,
  displayName?: string
): Promise<UserCredential> {
  const auth = getFirebaseAuth();
  const cred = await createUserWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
  if (displayName && displayName.trim()) {
    await updateProfile(cred.user, { displayName: displayName.trim().slice(0, 80) }).catch(() => {});
  }
  await sendEmailVerification(cred.user);
  return cred;
}

export async function signInWithEmailPassword(
  email: string,
  password: string
): Promise<UserCredential> {
  const auth = getFirebaseAuth();
  return signInWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
}

export async function sendVerificationEmailToCurrentUser(): Promise<void> {
  const user = getCurrentFirebaseUser();
  if (!user) {
    throw new Error('Sesi autentikasi tidak ditemukan. Silakan masuk ulang.');
  }
  await sendEmailVerification(user);
}

export async function reloadCurrentFirebaseUser(): Promise<User | null> {
  const auth = getFirebaseAuth();
  if (!auth.currentUser) return null;
  await reload(auth.currentUser);
  return auth.currentUser;
}

export async function sendPasswordResetViaFirebaseClient(email: string): Promise<void> {
  const auth = getFirebaseAuth();
  await sendPasswordResetEmail(auth, email.trim().toLowerCase());
}

export async function reauthenticateWithPassword(currentPassword: string): Promise<void> {
  const user = getCurrentFirebaseUser();
  if (!user || !user.email) {
    throw new Error('Sesi autentikasi email tidak ditemukan.');
  }
  const cred = EmailAuthProvider.credential(user.email, currentPassword);
  await reauthenticateWithCredential(user, cred);
}

export async function updateFirebaseUserPassword(
  newPassword: string,
  currentPasswordForReauth?: string
): Promise<void> {
  const user = getCurrentFirebaseUser();
  if (!user || user.isAnonymous) {
    throw new Error('Sesi akun tidak ditemukan. Silakan masuk ulang.');
  }
  if (currentPasswordForReauth && user.email) {
    const cred = EmailAuthProvider.credential(user.email, currentPasswordForReauth);
    await reauthenticateWithCredential(user, cred);
  }
  await updatePassword(user, newPassword);
}

export function formatEmailAuthError(err: unknown): {
  code: string;
  message: string;
  requiresRecentLogin?: boolean;
} {
  const code = (err as { code?: string })?.code || '';
  if (code === 'auth/operation-not-allowed') {
    return {
      code,
      message:
        'Login Email/Password belum diaktifkan di Firebase Console (Authentication > Sign-in method).',
    };
  }
  if (code === 'auth/invalid-email') {
    return { code, message: 'Format alamat email tidak valid.' };
  }
  if (code === 'auth/email-already-in-use') {
    return {
      code,
      message:
        'Email ini sudah terdaftar. Silakan masuk, gunakan Google, atau klik Lupa Kata Sandi.',
    };
  }
  if (code === 'auth/weak-password') {
    return { code, message: 'Kata sandi terlalu lemah. Gunakan minimal 8 karakter.' };
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found'
  ) {
    return {
      code,
      message:
        'Email atau kata sandi salah. Jika akun terdaftar lewat Google, gunakan Lanjutkan dengan Google.',
    };
  }
  if (code === 'auth/too-many-requests') {
    return {
      code,
      message: 'Terlalu banyak percobaan. Silakan tunggu beberapa menit lalu coba lagi.',
    };
  }
  if (code === 'auth/network-request-failed') {
    return {
      code,
      message: 'Koneksi internet bermasalah. Periksa jaringan Anda lalu coba lagi.',
    };
  }
  if (code === 'auth/requires-recent-login') {
    return {
      code,
      requiresRecentLogin: true,
      message: 'Masukkan kata sandi saat ini untuk mengonfirmasi perubahan keamanan.',
    };
  }
  if (code === 'auth/user-disabled') {
    return { code, message: 'Akun ini telah dinonaktifkan.' };
  }
  const raw = err instanceof Error ? err.message : '';
  return {
    code,
    message: raw || 'Terjadi kesalahan autentikasi. Silakan coba lagi.',
  };
}
