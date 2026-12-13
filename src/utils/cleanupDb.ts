import { doc, deleteDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { safeRemoveStorageKey, safeWriteStorageJson } from './safeStorage';

const CLEANUP_FLAG_KEY = 'aroos_db_cleaned_production_v2';

export async function runProductionCleanup(): Promise<void> {
  try {
    // 0. Always purge legacy sensitive or admin keys from localStorage
    const sensitiveLegacyKeys = [
      'aroos_client_admin_password',
      'aroos_login_logs_v1',
      'aroos_user_reports_v1',
    ];
    sensitiveLegacyKeys.forEach((key) => safeRemoveStorageKey(key));

    // 1. Clean localStorage caches of demo users, accounts, orders, and chats
    const keysToRemove = [
      'nura_current_user_account',
      'nura_users_database',
      'shared_orders_v1',
      'shared_notifications_v1',
      'local_chat_convs_v1',
      'local_chat_msgs_v1',
    ];

    keysToRemove.forEach((key) => {
      let val: string | null = null;
      try {
        if (typeof localStorage === 'undefined') return;
        val = localStorage.getItem(key);
      } catch {
        return;
      }
      if (val) {
        try {
          const parsed = JSON.parse(val);
          if (Array.isArray(parsed)) {
            const filtered = parsed.filter(
              (item: any) =>
                item?.id !== 'usr-buyer-001' &&
                item?.id !== 'usr-seller-001' &&
                !String(item?.name || '').toLowerCase().includes('dicky') &&
                !String(item?.email || '').toLowerCase().includes('dicky') &&
                !String(item?.id || '').startsWith('ord-88')
            );
            safeWriteStorageJson(key, filtered);
          } else if (typeof parsed === 'object' && parsed !== null) {
            if (
              parsed?.id === 'usr-buyer-001' ||
              parsed?.id === 'usr-seller-001' ||
              String(parsed?.name || '').toLowerCase().includes('dicky') ||
              String(parsed?.email || '').toLowerCase().includes('dicky')
            ) {
              safeRemoveStorageKey(key);
            } else if (key === 'nura_current_user_account' && parsed?.password) {
              safeWriteStorageJson(key, { ...parsed, password: '' });
            }
          }
        } catch {
          if (val.includes('dicky') || val.includes('usr-buyer-001')) {
            safeRemoveStorageKey(key);
          }
        }
      }
    });

    // Clean wishlist keys for demo users
    try {
      if (typeof localStorage !== 'undefined') {
        for (let i = localStorage.length - 1; i >= 0; i--) {
          const k = localStorage.key(i);
          if (k && (k.includes('usr-buyer-001') || k.includes('usr-seller-001') || k.includes('dicky'))) {
            safeRemoveStorageKey(k);
          }
        }
      }
    } catch {}

    // 2. One-time Firestore demo record purge
    let alreadyCleaned: string | null = null;
    try {
      alreadyCleaned = typeof localStorage !== 'undefined' ? localStorage.getItem(CLEANUP_FLAG_KEY) : 'true';
    } catch {
      alreadyCleaned = 'true';
    }
    if (!alreadyCleaned) {
      const demoUserIds = ['usr-buyer-001', 'usr-seller-001'];
      for (const uid of demoUserIds) {
        try {
          await deleteDoc(doc(db, 'users', uid));
        } catch {}
      }

      const demoOrderIds = ['ord-8801', 'ord-8802', 'ord-8803'];
      for (const oid of demoOrderIds) {
        try {
          await deleteDoc(doc(db, 'orders', oid));
        } catch {}
      }

      try {
        localStorage.setItem(CLEANUP_FLAG_KEY, 'true');
      } catch {}
    }
  } catch (err) {
    console.warn('Production cleanup routine warning:', err);
  }
}
