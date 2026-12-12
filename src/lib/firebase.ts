import { initializeApp } from 'firebase/app';
import {
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type UserCredential,
} from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  doc,
  getDocFromServer,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

let dbInstance: Firestore;
try {
  dbInstance = initializeFirestore(
    app,
    {
      localCache: memoryLocalCache(),
      experimentalAutoDetectLongPolling: true,
    },
    firebaseConfig.firestoreDatabaseId
  );
} catch {
  try {
    dbInstance = initializeFirestore(
      app,
      { experimentalAutoDetectLongPolling: true },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    dbInstance = getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

export const db = dbInstance; /* CRITICAL: The app will break without this line */
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.setCustomParameters({ prompt: 'select_account' });

export const GOOGLE_REDIRECT_PENDING_KEY = 'aroos_google_redirect_pending';

function isStandaloneTopWindow(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self === window.top;
  } catch {
    return false;
  }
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

  try {
    return await signInWithPopup(auth, googleAuthProvider);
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
      await signInWithRedirect(auth, googleAuthProvider);
      return new Promise<UserCredential>(() => {});
    }

    throw err;
  }
}

export async function getGoogleRedirectResult(): Promise<UserCredential | null> {
  return getRedirectResult(auth);
}

export function formatGoogleAuthError(err: unknown): {
  isCancelled: boolean;
  code: string;
  message: string;
} {
  const code = (err as { code?: string })?.code || '';
  const rawMsg = err instanceof Error ? err.message : String(err || '');

  if (
    code === 'auth/popup-closed-by-user' ||
    code === 'auth/cancelled-popup-request' ||
    code === 'auth/user-cancelled' ||
    rawMsg.includes('auth/user-cancelled') ||
    rawMsg.includes('auth/popup-closed-by-user') ||
    rawMsg.includes('IdP denied access')
  ) {
    return { isCancelled: true, code, message: '' };
  }

  if (code === 'auth/in-app-browser' || rawMsg.includes('disallowed_useragent')) {
    return {
      isCancelled: false,
      code,
      message:
        'Browser dalam aplikasi (seperti Instagram atau TikTok) membatasi login Google. Buka link ini di Chrome atau Safari, atau masuk menggunakan Email & Kata Sandi.',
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

  if (code === 'auth/popup-blocked') {
    return {
      isCancelled: false,
      code,
      message: 'Popup login diblokir oleh browser. Izinkan popup di pengaturan browser lalu coba lagi.',
    };
  }

  if (code === 'auth/operation-not-allowed') {
    return {
      isCancelled: false,
      code,
      message: 'Metode login Google belum diaktifkan di Firebase Console.',
    };
  }

  if (code === 'auth/web-storage-unsupported' || rawMsg.includes('missing initial state')) {
    return {
      isCancelled: false,
      code,
      message:
        'Penyimpanan sesi browser diblokir (cookie pihak ketiga atau mode privat). Gunakan browser Chrome/Safari reguler atau masuk menggunakan Email.',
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
    message: `Gagal masuk dengan Google${suffix}. Silakan coba lagi atau gunakan Email & Kata Sandi.`,
  };
}

export async function logOut() {
  return signOut(auth);
}

// Language config for SMS OTP (Indonesian)
auth.useDeviceLanguage();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errMsg = error instanceof Error ? error.message : String(error);
  if (errMsg.includes('Quota limit exceeded') || errMsg.includes('quota') || errMsg.includes('resource-exhausted')) {
    console.warn('Firestore Quota exceeded (falling back to local cache):', errMsg);
    return;
  }
  const errInfo: FirestoreErrorInfo = {
    error: errMsg,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData?.map(provider => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || []
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// MANDATORY connection test (once per browser session to avoid redundant server reads on reload)
async function testConnection() {
  try {
    if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('aroos_fs_conn_ok') === '1') {
      return;
    }
    await getDocFromServer(doc(db, 'test', 'connection'));
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem('aroos_fs_conn_ok', '1');
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error("Please check your Firebase configuration.");
    }
  }
}
testConnection();
