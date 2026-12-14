import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  getDocs,
  query,
  where,
  or,
  runTransaction,
  type QueryFieldFilterConstraint,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { NotificationItem, Order, Product, UserAccount, UserProfile } from '../types';
import { getAllUsersFromDb, saveUserToDb } from '../utils/userDb';
import {
  FIRESTORE_TX_TWO_ATTEMPTS,
  firestoreSetDoc,
  firestoreUpdateDoc,
  isFirestoreQuotaExhausted,
  handleFirestoreQuotaError,
  handleFirestoreWriteError,
  clearFirestoreQuotaBackoff,
} from '../utils/firestoreGuard';
import { safeReadStorageArray, safeWriteStorageJson } from '../utils/safeStorage';

const SHARED_ORDERS_KEY = 'aroos_shared_orders_v1';
const SHARED_NOTIFICATIONS_KEY = 'aroos_shared_notifications_v1';

function normalizeKey(value?: string | null): string {
  return (value || '').trim().toLowerCase();
}

function normalizePhoneDigits(phone?: string | null): string {
  const digits = (phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) return '62' + digits.slice(1);
  if (digits.startsWith('62')) return digits;
  return digits;
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(obj).filter(([, value]) => value !== undefined)
  ) as Partial<T>;
}

function formatOrderFirestoreError(err: unknown, contextLabel = 'pesanan'): Error {
  const raw = err instanceof Error ? err.message : String(err || '');
  const lower = raw.toLowerCase();
  if (lower.includes('sudah terjual atau stok habis')) {
    return err instanceof Error ? err : new Error(raw);
  }
  if (
    lower.includes('resource-exhausted') ||
    lower.includes('quota limit exceeded') ||
    lower.includes('too many requests')
  ) {
    return new Error(`Kuota tulis harian database penuh. Data ${contextLabel} belum dapat tersinkron ke perangkat lain.`);
  }
  if (
    lower.includes('unavailable') ||
    lower.includes('network') ||
    lower.includes('offline') ||
    lower.includes('failed to fetch')
  ) {
    return new Error(`Koneksi ke server terputus. Data ${contextLabel} belum tersimpan, silakan coba lagi.`);
  }
  if (lower.includes('permission-denied')) {
    return new Error(`Perubahan ${contextLabel} ditolak aturan server. Periksa status atau kelengkapan data.`);
  }
  if (lower.includes('not-found') || lower.includes('no document to update')) {
    return new Error(`Data ${contextLabel} tidak ditemukan di server.`);
  }
  return new Error(raw || `Gagal menyimpan ${contextLabel} ke server. Silakan coba lagi.`);
}

function sanitizeOrderForFirestore(order: Order): Record<string, unknown> {
  return stripUndefined({
    ...order,
    items: (order.items || []).map((item) => stripUndefined({ ...item })),
    createdAtIso: order.createdAtIso || new Date().toISOString(),
  });
}

function sanitizeNotificationForFirestore(notification: NotificationItem): Record<string, unknown> {
  return stripUndefined({
    ...notification,
    createdAtIso: notification.createdAtIso || new Date().toISOString(),
  });
}

export function getLocalSharedOrders(): Order[] {
  return safeReadStorageArray<Order>(
    SHARED_ORDERS_KEY,
    (item): item is Order => Boolean(item && typeof item === 'object' && typeof (item as Order).id === 'string')
  );
}

export function saveLocalSharedOrders(orders: Order[]): void {
  safeWriteStorageJson(SHARED_ORDERS_KEY, orders.slice(0, 200));
}

export function getLocalSharedNotifications(): NotificationItem[] {
  return safeReadStorageArray<NotificationItem>(
    SHARED_NOTIFICATIONS_KEY,
    (item): item is NotificationItem =>
      Boolean(item && typeof item === 'object' && typeof (item as NotificationItem).id === 'string')
  );
}

export function saveLocalSharedNotifications(notifications: NotificationItem[]): void {
  safeWriteStorageJson(SHARED_NOTIFICATIONS_KEY, notifications.slice(0, 200));
}

function mergeOrders(firestoreOrders: Order[], localOrders: Order[]): Order[] {
  const map = new Map<string, Order>();
  localOrders.forEach((o) => {
    if (o && o.id) map.set(o.id, o);
  });
  firestoreOrders.forEach((o) => {
    if (o && o.id) map.set(o.id, o);
  });

  return Array.from(map.values()).sort((a, b) => {
    const ta = a.createdAtIso || a.id;
    const tb = b.createdAtIso || b.id;
    return tb.localeCompare(ta);
  });
}

function mergeNotifications(
  firestoreNotifs: NotificationItem[],
  localNotifs: NotificationItem[]
): NotificationItem[] {
  const map = new Map<string, NotificationItem>();
  localNotifs.forEach((n) => {
    if (n && n.id) map.set(n.id, n);
  });
  firestoreNotifs.forEach((n) => {
    if (n && n.id) map.set(n.id, n);
  });

  return Array.from(map.values()).sort((a, b) => {
    const ta = a.createdAtIso || a.id;
    const tb = b.createdAtIso || b.id;
    return tb.localeCompare(ta);
  });
}

/**
 * Resolve sellerId for a product from product.sellerId, local user DB, or Firestore users
 */
export async function resolveSellerIdentity(
  product: Product
): Promise<{ sellerId?: string; sellerBrandName: string }> {
  const brandName = (product.sellerBrandName || product.brand || 'Penjual AROOS').trim();
  if (product.sellerId) {
    return { sellerId: product.sellerId, sellerBrandName: brandName };
  }

  const normalizedBrand = normalizeKey(brandName);
  const localUsers = getAllUsersFromDb();
  const matchedLocals = localUsers.filter((u) => {
    const uBrand = normalizeKey(u.sellerProfile?.brandName);
    const uName = normalizeKey(u.name);
    return (uBrand && uBrand === normalizedBrand) || (uName && uName === normalizedBrand);
  });
  if (matchedLocals.length === 1) {
    return { sellerId: matchedLocals[0].id, sellerBrandName: brandName };
  }

  // Fallback: check Firestore public_profiles by name if user registered on another device (only if unambiguous)
  try {
    const q = query(collection(db, 'public_profiles'), where('name', '==', brandName), limit(2));
    const snap = await getDocs(q);
    if (snap.size === 1) {
      const userData = snap.docs[0].data() as UserAccount;
      const resolvedId = userData?.id || snap.docs[0].id;
      if (resolvedId) {
        saveUserToDb({ ...userData, id: resolvedId });
        return { sellerId: resolvedId, sellerBrandName: brandName };
      }
    }
  } catch {
    // ignore fallback lookup failure
  }

  return { sellerBrandName: brandName };
}

/**
 * Resolve buyerId & buyerEmail when seller initiates/records a deal from chat
 */
export async function resolveBuyerIdentity(params: {
  buyerId?: string;
  buyerName?: string;
  buyerPhone?: string;
  convId?: string;
}): Promise<{ buyerId?: string; buyerEmail?: string }> {
  let resolvedId = params.buyerId?.trim() || undefined;
  let resolvedEmail: string | undefined;

  // 1. Recover buyerId from Firestore conversation doc if missing
  if (!resolvedId && params.convId) {
    try {
      const convSnap = await getDoc(doc(db, 'chat_conversations', params.convId));
      if (convSnap.exists()) {
        const convData = convSnap.data() as { buyerId?: string };
        if (convData?.buyerId) {
          resolvedId = convData.buyerId;
        }
      }
    } catch {
      // ignore lookup failure
    }
  }

  // 2. Check local DB by id, normalized phone, or normalized name
  const localUsers = getAllUsersFromDb();
  const cleanPhone = normalizePhoneDigits(params.buyerPhone);
  const cleanName = normalizeKey(params.buyerName);

  const matchedPhone = cleanPhone
    ? localUsers.filter((u) => normalizePhoneDigits(u.phone) === cleanPhone)
    : [];
  const matchedName = cleanName
    ? localUsers.filter((u) => normalizeKey(u.name) === cleanName)
    : [];

  const matchedLocal =
    (resolvedId ? localUsers.find((u) => u.id === resolvedId) : undefined) ||
    (matchedPhone.length === 1 ? matchedPhone[0] : undefined) ||
    (matchedName.length === 1 ? matchedName[0] : undefined);

  if (matchedLocal) {
    resolvedId = resolvedId || matchedLocal.id;
    resolvedEmail = matchedLocal.email || undefined;
  }

  // 3. Look up user document directly in Firestore if we have resolvedId but no email yet
  if (resolvedId && !resolvedEmail) {
    try {
      const userSnap = await getDoc(doc(db, 'users', resolvedId));
      if (userSnap.exists()) {
        const userData = userSnap.data() as UserAccount;
        if (userData?.email) {
          resolvedEmail = userData.email;
        }
      }
    } catch {
      // ignore lookup failure
    }
  }

  return { buyerId: resolvedId, buyerEmail: resolvedEmail };
}

export function isOrderForBuyer(order: Order, profile: UserProfile): boolean {
  if (!profile.isRegistered) return false;
  if (order.buyerId && profile.id && order.buyerId === profile.id) {
    return true;
  }
  if (order.buyerEmail && profile.email && normalizeKey(order.buyerEmail) === normalizeKey(profile.email)) {
    return true;
  }
  // Fallback for deals recorded by seller without buyerId/buyerEmail attached
  if (!order.buyerId && !order.buyerEmail && !isOrderForSeller(order, profile)) {
    const orderPhone = normalizePhoneDigits(order.customerPhone);
    const profilePhone = normalizePhoneDigits(profile.phone);
    if (orderPhone && profilePhone && orderPhone === profilePhone) {
      return true;
    }
    const orderBuyerName = normalizeKey(order.buyerName || order.customerName);
    const profileName = normalizeKey(profile.name);
    if (orderBuyerName && profileName && orderBuyerName === profileName) {
      return true;
    }
  }
  return false;
}

export function isOrderForSeller(order: Order, profile: UserProfile): boolean {
  if (!profile.isRegistered) return false;
  if (order.sellerId && profile.id) {
    return order.sellerId === profile.id;
  }

  const userBrandKeys = new Set(
    [
      normalizeKey(profile.brandName),
      normalizeKey(profile.sellerProfile?.brandName),
      normalizeKey(profile.name),
    ].filter(Boolean)
  );
  if (userBrandKeys.size === 0) return false;

  const orderBrand = normalizeKey(order.sellerBrandName);
  if (orderBrand && userBrandKeys.has(orderBrand)) return true;

  return (order.items || []).some((item) => {
    if (item.sellerId && profile.id) {
      return item.sellerId === profile.id;
    }
    const itemBrand = normalizeKey(item.sellerBrandName || item.brand);
    return Boolean(itemBrand && userBrandKeys.has(itemBrand));
  });
}

export function isNotificationForUser(
  notification: NotificationItem,
  profile: UserProfile
): boolean {
  if (!profile.isRegistered) return false;
  if (notification.recipientUserId && profile.id) {
    return notification.recipientUserId === profile.id;
  }
  if (notification.recipientBrandName) {
    const targetBrand = normalizeKey(notification.recipientBrandName);
    const userBrandKeys = new Set(
      [
        normalizeKey(profile.brandName),
        normalizeKey(profile.sellerProfile?.brandName),
        normalizeKey(profile.name),
      ].filter(Boolean)
    );
    return userBrandKeys.has(targetBrand);
  }
  return false;
}

export async function createOrderInFirestore(order: Order): Promise<void> {
  const payload = sanitizeOrderForFirestore(order);
  const nextOrder = payload as unknown as Order;

  if (!isFirestoreQuotaExhausted()) {
    try {
      await firestoreSetDoc(doc(db, 'orders', order.id), payload);
    } catch (error) {
      if (!handleFirestoreWriteError(error)) {
        try {
          handleFirestoreError(error, OperationType.CREATE, `orders/${order.id}`);
        } catch {}
        throw formatOrderFirestoreError(error, 'pesanan');
      }
    }
  }

  const local = getLocalSharedOrders();
  saveLocalSharedOrders(mergeOrders([nextOrder], local));
}

export async function createOrderAndDecrementStockTransaction(
  order: Order,
  productId?: string,
  qty: number = 1
): Promise<{
  nextStock?: number;
  nextStatus?: 'available' | 'reserved' | 'sold';
  updatedProducts?: { productId: string; nextStock: number; nextStatus: 'available' | 'reserved' | 'sold' }[];
}> {
  const payload = sanitizeOrderForFirestore(order);
  const nextOrder = payload as unknown as Order;
  const safeQty = Math.max(1, Number(qty) || 1);

  const itemQtyMap = new Map<string, number>();
  for (const item of order.items || []) {
    if (!item.productId || item.productId.startsWith('manual-')) continue;
    itemQtyMap.set(
      item.productId,
      (itemQtyMap.get(item.productId) || 0) + Math.max(1, Number(item.quantity) || 1)
    );
  }
  if (productId && !productId.startsWith('manual-') && !itemQtyMap.has(productId)) {
    itemQtyMap.set(productId, safeQty);
  }

  try {
    const result = await runTransaction(db, async (tx) => {
      const orderRef = doc(db, 'orders', order.id);
      const updatedProducts: {
        productId: string;
        nextStock: number;
        nextStatus: 'available' | 'reserved' | 'sold';
      }[] = [];

      const entries = await Promise.all(
        Array.from(itemQtyMap.entries()).map(async ([pid, requestedQty]) => {
          const ref = doc(db, 'products', pid);
          const snap = await tx.get(ref);
          return { pid, requestedQty, ref, snap };
        })
      );

      for (const { pid, requestedQty, ref, snap } of entries) {
        if (!snap.exists()) continue;
        const prodData = snap.data() as Product;
        const currentStock = Math.max(0, Number(prodData.stock) || 0);
        if (prodData.listingStatus === 'sold' || currentStock < requestedQty) {
          throw new Error(
            currentStock <= 0
              ? `Produk "${prodData.name || pid}" sudah terjual atau stok habis.`
              : `Stok "${prodData.name || pid}" hanya tersisa ${currentStock}.`
          );
        }
        const nextStock = Math.max(0, currentStock - requestedQty);
        const nextStatus: 'available' | 'reserved' | 'sold' =
          nextStock === 0 ? 'sold' : prodData.listingStatus || 'available';
        const stockUpdates: Record<string, unknown> = {
          stock: nextStock,
          listingStatus: nextStatus,
          updatedAt: new Date().toISOString(),
        };
        if (nextStock === 0) {
          stockUpdates.reservedByUserId = '';
          stockUpdates.reservedByUserName = '';
        }
        tx.update(ref, stockUpdates);
        updatedProducts.push({ productId: pid, nextStock, nextStatus });
      }

      tx.set(orderRef, payload);
      const primary = productId
        ? updatedProducts.find((p) => p.productId === productId)
        : updatedProducts[0];
      return {
        nextStock: primary?.nextStock,
        nextStatus: primary?.nextStatus,
        updatedProducts,
      };
    }, FIRESTORE_TX_TWO_ATTEMPTS);

    clearFirestoreQuotaBackoff();
    saveLocalSharedOrders(mergeOrders([nextOrder], getLocalSharedOrders()));
    return result;
  } catch (err: unknown) {
    handleFirestoreWriteError(err);
    throw formatOrderFirestoreError(err, 'transaksi pesanan');
  }
}

export async function updateOrderInFirestore(
  orderId: string,
  updates: Partial<Order>
): Promise<void> {
  const payload = stripUndefined({ ...updates });

  if (!isFirestoreQuotaExhausted()) {
    try {
      await firestoreUpdateDoc(doc(db, 'orders', orderId), payload);
    } catch (error) {
      if (!handleFirestoreWriteError(error)) {
        try {
          handleFirestoreError(error, OperationType.UPDATE, `orders/${orderId}`);
        } catch {}
        throw formatOrderFirestoreError(error, 'status pesanan');
      }
    }
  }

  const local = getLocalSharedOrders().map((o) =>
    o.id === orderId ? { ...o, ...payload } : o
  );
  saveLocalSharedOrders(local);
}

export async function cancelOrderAndRestoreStockTransaction(
  orderId: string,
  cancelledBy: 'buyer' | 'seller',
  reason?: string
): Promise<{
  order: Order;
  restoredProducts: { productId: string; nextStock: number; nextStatus: 'available' | 'reserved' | 'sold' }[];
}> {
  const nowIso = new Date().toISOString();
  const safeReason = (reason || 'Dibatalkan sebelum pengiriman').trim().slice(0, 300);

  try {
    const result = await runTransaction(db, async (tx) => {
      const orderRef = doc(db, 'orders', orderId);
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists()) {
        throw new Error('Data pesanan tidak ditemukan di server.');
      }

      const orderData = { ...(orderSnap.data() as Order), id: orderSnap.id };
      if (orderData.orderStatus === 'selesai' || orderData.orderStatus === 'dibatalkan') {
        throw new Error('Pesanan yang sudah selesai atau dibatalkan tidak dapat diubah lagi.');
      }
      if (orderData.orderStatus === 'dikirim') {
        throw new Error('Pesanan yang sudah dikirim tidak dapat dibatalkan.');
      }

      const itemQtyMap = new Map<string, number>();
      for (const item of orderData.items || []) {
        if (!item.productId || item.productId.startsWith('manual-')) continue;
        itemQtyMap.set(
          item.productId,
          (itemQtyMap.get(item.productId) || 0) + Math.max(1, Number(item.quantity) || 1)
        );
      }

      const restoredProducts: {
        productId: string;
        nextStock: number;
        nextStatus: 'available' | 'reserved' | 'sold';
      }[] = [];

      const productSnaps = await Promise.all(
        Array.from(itemQtyMap.entries()).map(async ([productId, qty]) => ({
          productId,
          qty,
          ref: doc(db, 'products', productId),
          snap: await tx.get(doc(db, 'products', productId)),
        }))
      );

      for (const entry of productSnaps) {
        if (!entry.snap.exists()) continue;
        const prodData = entry.snap.data() as Product;
        const currentStock = Math.max(0, Number(prodData.stock) || 0);
        const nextStock = currentStock + entry.qty;
        const nextStatus: 'available' | 'reserved' | 'sold' =
          prodData.listingStatus === 'sold' ? 'available' : prodData.listingStatus || 'available';
        tx.update(entry.ref, {
          stock: nextStock,
          listingStatus: nextStatus,
          updatedAt: nowIso,
        });
        restoredProducts.push({ productId: entry.productId, nextStock, nextStatus });
      }

      const cancelUpdates = {
        orderStatus: 'dibatalkan' as const,
        cancelledBy,
        cancelledReason: safeReason,
        cancelledAt: nowIso,
      };
      tx.update(orderRef, cancelUpdates);

      return {
        order: { ...orderData, ...cancelUpdates },
        restoredProducts,
      };
    }, FIRESTORE_TX_TWO_ATTEMPTS);

    clearFirestoreQuotaBackoff();
    const local = getLocalSharedOrders().map((o) =>
      o.id === orderId ? result.order : o
    );
    saveLocalSharedOrders(local);
    return result;
  } catch (error) {
    handleFirestoreWriteError(error);
    throw formatOrderFirestoreError(error, 'pembatalan pesanan');
  }
}

export interface LiveOrderSubscriptionScope {
  isAdmin?: boolean;
  userId?: string;
  userEmail?: string;
  brandNames?: string[];
}

export function subscribeToLiveOrders(
  onUpdate: (orders: Order[]) => void,
  scope?: LiveOrderSubscriptionScope
): () => void {
  try {
    const ordersCol = collection(db, 'orders');
    let targetQuery: ReturnType<typeof query> = query(ordersCol, limit(80));

    if (!scope?.isAdmin) {
      const filters: QueryFieldFilterConstraint[] = [];
      if (scope?.userId) {
        filters.push(where('buyerId', '==', scope.userId));
        filters.push(where('sellerId', '==', scope.userId));
      }
      if (scope?.userEmail) {
        filters.push(where('buyerEmail', '==', scope.userEmail.trim().toLowerCase()));
      }
      const uniqueBrands = Array.from(
        new Set((scope?.brandNames || []).map((b) => b.trim()).filter(Boolean))
      ).slice(0, 3);
      uniqueBrands.forEach((b) => {
        filters.push(where('sellerBrandName', '==', b));
      });

      if (filters.length === 0) {
        onUpdate(getLocalSharedOrders());
        return () => {};
      }

      targetQuery =
        filters.length === 1
          ? query(ordersCol, filters[0], limit(80))
          : query(ordersCol, or(...filters), limit(80));
    }

    return onSnapshot(
      targetQuery,
      (snapshot) => {
        const firestoreList: Order[] = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data() as Order;
          firestoreList.push({
            ...data,
            id: docSnap.id,
          });
        });

        const sorted = [...firestoreList].sort((a, b) => {
          const ta = a.createdAtIso || a.id;
          const tb = b.createdAtIso || b.id;
          return tb.localeCompare(ta);
        });
        saveLocalSharedOrders(sorted);
        onUpdate(sorted);
      },
      (error) => {
        handleFirestoreQuotaError(error);
        try {
          handleFirestoreError(error, OperationType.LIST, 'orders');
        } catch (wrappedErr) {
          console.warn('Orders live subscription fallback to local:', wrappedErr);
        }
        onUpdate(getLocalSharedOrders());
      }
    );
  } catch (err) {
    console.warn('Could not initialize orders listener:', err);
    onUpdate(getLocalSharedOrders());
    return () => {};
  }
}

export async function createNotificationInFirestore(
  notification: NotificationItem
): Promise<void> {
  const payload = sanitizeNotificationForFirestore(notification);
  const nextNotif = payload as unknown as NotificationItem;

  if (!isFirestoreQuotaExhausted()) {
    try {
      await firestoreSetDoc(doc(db, 'notifications', notification.id), payload);
    } catch (error) {
      if (!handleFirestoreWriteError(error)) {
        try {
          handleFirestoreError(error, OperationType.CREATE, `notifications/${notification.id}`);
        } catch {}
        throw formatOrderFirestoreError(error, 'notifikasi');
      }
    }
  }

  const local = getLocalSharedNotifications();
  saveLocalSharedNotifications(mergeNotifications([nextNotif], local));
}

export async function markNotificationReadInFirestore(
  notificationId: string
): Promise<void> {
  const local = getLocalSharedNotifications().map((n) =>
    n.id === notificationId ? { ...n, read: true } : n
  );
  saveLocalSharedNotifications(local);

  if (!isFirestoreQuotaExhausted()) {
    try {
      await firestoreUpdateDoc(doc(db, 'notifications', notificationId), { read: true });
    } catch (error) {
      handleFirestoreWriteError(error);
    }
  }
}

export function subscribeToLiveNotifications(
  onUpdate: (notifications: NotificationItem[]) => void,
  scope?: LiveOrderSubscriptionScope
): () => void {
  try {
    const notifsCol = collection(db, 'notifications');
    let targetQuery: ReturnType<typeof query> = query(notifsCol, limit(80));

    if (!scope?.isAdmin) {
      const filters: QueryFieldFilterConstraint[] = [];
      if (scope?.userId) {
        filters.push(where('recipientUserId', '==', scope.userId));
      }
      const uniqueBrands = Array.from(
        new Set((scope?.brandNames || []).map((b) => b.trim()).filter(Boolean))
      ).slice(0, 3);
      uniqueBrands.forEach((b) => {
        filters.push(where('recipientBrandName', '==', b));
      });

      if (filters.length === 0) {
        onUpdate(getLocalSharedNotifications());
        return () => {};
      }

      targetQuery =
        filters.length === 1
          ? query(notifsCol, filters[0], limit(80))
          : query(notifsCol, or(...filters), limit(80));
    }

    return onSnapshot(
      targetQuery,
      (snapshot) => {
        const firestoreList: NotificationItem[] = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data() as NotificationItem;
          firestoreList.push({
            ...data,
            id: docSnap.id,
          });
        });

        const sorted = [...firestoreList].sort((a, b) => {
          const ta = a.createdAtIso || a.id;
          const tb = b.createdAtIso || b.id;
          return tb.localeCompare(ta);
        });
        saveLocalSharedNotifications(sorted);
        onUpdate(sorted);
      },
      (error) => {
        handleFirestoreQuotaError(error);
        try {
          handleFirestoreError(error, OperationType.LIST, 'notifications');
        } catch (wrappedErr) {
          console.warn('Notifications live subscription fallback to local:', wrappedErr);
        }
        onUpdate(getLocalSharedNotifications());
      }
    );
  } catch (err) {
    console.warn('Could not initialize notifications listener:', err);
    onUpdate(getLocalSharedNotifications());
    return () => {};
  }
}
