import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  where,
  orderBy,
  limit,
  setDoc,
  updateDoc,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  ChatConversation,
  ChatMessage,
  OfferStatus,
  UserProfile,
} from '../types';
import { isStoreOwnedByUser } from '../utils/ownership';
import {
  safeReadStorageArray,
  safeReadStorageJson,
  safeWriteStorageJson,
} from '../utils/safeStorage';

const LOCAL_CONVS_KEY = 'aroos_chat_conversations_v4';
const LOCAL_MSGS_KEY = 'aroos_chat_messages_v4';

let inMemoryChatToken: string | null = null;
let chatAuthRequiredState = false;
let backendMode: 'unknown' | 'cloudsql' | 'firestore' = 'unknown';
const authRequiredListeners = new Set<(required: boolean) => void>();

function setChatAuthRequired(required: boolean) {
  chatAuthRequiredState = required;
  authRequiredListeners.forEach((cb) => {
    try {
      cb(required);
    } catch {}
  });
}

export function isChatAuthRequired(): boolean {
  return chatAuthRequiredState;
}

export function onChatAuthRequired(cb: (required: boolean) => void): () => void {
  authRequiredListeners.add(cb);
  cb(chatAuthRequiredState);
  return () => {
    authRequiredListeners.delete(cb);
  };
}

export async function getChatAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  if (inMemoryChatToken) {
    headers['Authorization'] = `Bearer ${inMemoryChatToken}`;
    return headers;
  }
  try {
    const { getFirebaseIdToken } = await import('../lib/firebaseAuth');
    const idToken = await getFirebaseIdToken();
    if (idToken) {
      headers['Authorization'] = `Bearer ${idToken}`;
    }
  } catch {}
  return headers;
}

export async function checkChatSessionStatus(): Promise<boolean> {
  try {
    const headers = await getChatAuthHeaders();
    const res = await fetch('/api/chat/session', {
      method: 'GET',
      headers,
      credentials: 'include',
    });
    const contentType = res.headers.get('content-type') || '';
    if (res.ok && contentType.includes('application/json')) {
      const data = (await res.json()) as { backend?: string };
      if (data?.backend === 'firestore') {
        backendMode = 'firestore';
      } else {
        backendMode = 'cloudsql';
      }
      setChatAuthRequired(false);
      return true;
    }
    // If response is HTML (static hosting 404 page) or non-JSON, fallback to Firestore mode
    backendMode = 'firestore';
    return true;
  } catch {
    backendMode = 'firestore';
    return true;
  }
}

export async function establishFirebaseChatSession(hints?: {
  name?: string;
  brandName?: string;
}): Promise<boolean> {
  try {
    const { getFirebaseIdToken } = await import('../lib/firebaseAuth');
    const idToken = await getFirebaseIdToken();
    if (!idToken) return false;
    const res = await fetch('/api/chat/session/firebase', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      credentials: 'include',
      body: JSON.stringify({
        idToken,
        name: hints?.name,
        brandName: hints?.brandName,
      }),
    });
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || !contentType.includes('application/json')) {
      backendMode = 'firestore';
      setChatAuthRequired(false);
      return true;
    }
    const data = (await res.json()) as { token?: string };
    if (data?.token) {
      inMemoryChatToken = data.token;
    }
    backendMode = 'cloudsql';
    setChatAuthRequired(false);
    restartChatWebSocketIfNeeded();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('aroos:chat-session-ready'));
    }
    return true;
  } catch {
    backendMode = 'firestore';
    setChatAuthRequired(false);
    return true;
  }
}

export async function establishPasswordChatSession(
  identifier: string,
  password: string
): Promise<boolean> {
  try {
    const res = await fetch('/api/chat/session/password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ identifier, password }),
    });
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || !contentType.includes('application/json')) {
      backendMode = 'firestore';
      setChatAuthRequired(false);
      return true;
    }
    const data = (await res.json()) as { token?: string };
    if (data?.token) {
      inMemoryChatToken = data.token;
    }
    backendMode = 'cloudsql';
    setChatAuthRequired(false);
    restartChatWebSocketIfNeeded();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('aroos:chat-session-ready'));
    }
    return true;
  } catch {
    backendMode = 'firestore';
    setChatAuthRequired(false);
    return true;
  }
}

export async function clearChatSession(): Promise<void> {
  inMemoryChatToken = null;
  setChatAuthRequired(false);
  closeChatWebSocket();
  try {
    await fetch('/api/chat/logout', {
      method: 'POST',
      credentials: 'include',
    });
  } catch {}
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(obj).filter(([, value]) => value !== undefined)
  ) as Partial<T>;
}

export function sanitizeFirestoreId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
}

export function buildConversationId(productId: string, buyerId: string): string {
  const safeProd = sanitizeFirestoreId(productId).slice(0, 56);
  const safeBuyer = sanitizeFirestoreId(buyerId).slice(0, 56);
  return `conv-${safeProd}-${safeBuyer}`.slice(0, 128);
}

export function getLocalConversations(): ChatConversation[] {
  return safeReadStorageArray<ChatConversation>(
    LOCAL_CONVS_KEY,
    (c): c is ChatConversation =>
      Boolean(c && typeof c === 'object' && typeof (c as ChatConversation).id === 'string')
  );
}

export function saveLocalConversations(convs: ChatConversation[]): void {
  safeWriteStorageJson(LOCAL_CONVS_KEY, convs.slice(0, 150));
}

export function getLocalMessagesMap(): Record<string, ChatMessage[]> {
  return safeReadStorageJson<Record<string, ChatMessage[]>>(
    LOCAL_MSGS_KEY,
    (parsed): parsed is Record<string, ChatMessage[]> =>
      Boolean(parsed && typeof parsed === 'object' && !Array.isArray(parsed)),
    {}
  );
}

export function saveLocalMessagesMap(map: Record<string, ChatMessage[]>): void {
  safeWriteStorageJson(LOCAL_MSGS_KEY, map);
}

export function isConversationVisibleToUser(
  conv: ChatConversation,
  profile: UserProfile
): boolean {
  if (!profile.isRegistered) return false;
  if (profile.id && Array.isArray(conv.hiddenBy) && conv.hiddenBy.includes(profile.id)) {
    return false;
  }
  const isSeller = isStoreOwnedByUser(conv.storeName, conv.sellerId, profile);
  if (isSeller) return true;
  if (conv.buyerId && profile.id) {
    return conv.buyerId === profile.id;
  }
  return false;
}

export function getRoleInConversation(
  conv: ChatConversation,
  profile: UserProfile
): 'seller' | 'buyer' {
  return isStoreOwnedByUser(conv.storeName, conv.sellerId, profile) ? 'seller' : 'buyer';
}

export function getUnreadCountForUser(
  conv: ChatConversation,
  profile: UserProfile
): number {
  const role = getRoleInConversation(conv, profile);
  if (role === 'seller') {
    return conv.sellerUnreadCount ?? conv.unreadCount ?? 0;
  }
  return conv.buyerUnreadCount ?? conv.unreadCount ?? 0;
}

async function apiChatFetch<T>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  if (backendMode === 'firestore') {
    throw new Error('CHAT_BACKEND_FIRESTORE');
  }

  let headers = {
    'Content-Type': 'application/json',
    ...(await getChatAuthHeaders()),
    ...(options.headers as Record<string, string> | undefined),
  };

  let res: Response;
  try {
    res = await fetch(url, {
      ...options,
      headers,
      credentials: 'include',
    });
  } catch {
    backendMode = 'firestore';
    throw new Error('CHAT_BACKEND_FIRESTORE');
  }

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    backendMode = 'firestore';
    throw new Error('CHAT_BACKEND_FIRESTORE');
  }

  if (res.status === 401) {
    const refreshed = await establishFirebaseChatSession();
    if (refreshed && backendMode === 'cloudsql') {
      headers = {
        'Content-Type': 'application/json',
        ...(await getChatAuthHeaders()),
        ...(options.headers as Record<string, string> | undefined),
      };
      try {
        res = await fetch(url, {
          ...options,
          headers,
          credentials: 'include',
        });
      } catch {
        backendMode = 'firestore';
        throw new Error('CHAT_BACKEND_FIRESTORE');
      }
    }
  }

  if (res.status === 503) {
    try {
      const data = (await res.json()) as { code?: string };
      if (data?.code === 'CHAT_BACKEND_UNAVAILABLE') {
        backendMode = 'firestore';
        throw new Error('CHAT_BACKEND_FIRESTORE');
      }
    } catch {}
  }

  if (res.status === 401) {
    setChatAuthRequired(true);
    let errMsg = 'Sesi chat perlu verifikasi ulang. Silakan masuk ulang untuk mengirim atau menerima pesan.';
    try {
      const payload = (await res.json()) as { error?: string };
      if (payload?.error) errMsg = payload.error;
    } catch {}
    throw new Error(errMsg);
  }

  if (!res.ok) {
    let errMsg = 'Koneksi ke server chat gagal. Silakan coba lagi.';
    try {
      const payload = (await res.json()) as { error?: string };
      if (payload?.error) errMsg = payload.error;
    } catch {}
    throw new Error(errMsg);
  }

  setChatAuthRequired(false);
  return (await res.json()) as T;
}

// ── Shared WebSocket Real-Time Client ────────────────────────────────────
type WsEventPayload =
  | { type: 'auth:ok'; uid: string }
  | { type: 'conversation:upsert'; conversation: ChatConversation }
  | { type: 'message:created'; convId: string; message: ChatMessage }
  | { type: 'message:updated'; convId: string; message: ChatMessage }
  | { type: 'messages:read'; convId: string; messageIds: string[] }
  | { type: 'typing:updated'; convId: string; role: 'buyer' | 'seller'; typingAt: number };

type ConvSubscriber = {
  profile: UserProfile;
  onUpdate: (convs: ChatConversation[]) => void;
};

type MsgSubscriber = {
  convId: string;
  onUpdate: (msgs: ChatMessage[]) => void;
};

const convSubscribers = new Set<ConvSubscriber>();
const msgSubscribers = new Set<MsgSubscriber>();
let sharedWs: WebSocket | null = null;
let wsReconnectTimer: number | null = null;
let wsShouldStayConnected = false;
let liveConversationsCache: ChatConversation[] = [];
let liveMessagesCache: Record<string, ChatMessage[]> = {};

function notifyConvSubscribers() {
  for (const sub of convSubscribers) {
    const visible = liveConversationsCache
      .filter((c) => isConversationVisibleToUser(c, sub.profile))
      .sort((a, b) => {
        const ta = a.updatedAtIso || a.createdAtIso || a.id;
        const tb = b.updatedAtIso || b.createdAtIso || b.id;
        return tb.localeCompare(ta);
      });
    sub.onUpdate(visible);
  }
}

function notifyMsgSubscribers(convId: string) {
  const list = liveMessagesCache[convId] || [];
  for (const sub of msgSubscribers) {
    if (sub.convId === convId) {
      sub.onUpdate(list);
    }
  }
}

function mergeConversationIntoCache(conv: ChatConversation) {
  const idx = liveConversationsCache.findIndex((c) => c.id === conv.id);
  if (idx > -1) {
    liveConversationsCache = liveConversationsCache.map((c, i) => (i === idx ? conv : c));
  } else {
    liveConversationsCache = [conv, ...liveConversationsCache];
  }
  saveLocalConversations(liveConversationsCache);
  notifyConvSubscribers();
}

function mergeMessageIntoCache(convId: string, msg: ChatMessage) {
  const current = liveMessagesCache[convId] || getLocalMessagesMap()[convId] || [];
  const exists = current.some((m) => m.id === msg.id);
  const next = exists
    ? current.map((m) => (m.id === msg.id ? msg : m))
    : [...current, msg].sort((a, b) => (a.createdAtIso || a.id).localeCompare(b.createdAtIso || b.id));
  liveMessagesCache[convId] = next;
  const map = getLocalMessagesMap();
  saveLocalMessagesMap({ ...map, [convId]: next });
  notifyMsgSubscribers(convId);
}

function closeChatWebSocket() {
  wsShouldStayConnected = false;
  if (wsReconnectTimer !== null) {
    window.clearTimeout(wsReconnectTimer);
    wsReconnectTimer = null;
  }
  if (sharedWs) {
    try {
      sharedWs.close();
    } catch {}
    sharedWs = null;
  }
}

function restartChatWebSocketIfNeeded() {
  if (convSubscribers.size === 0 && msgSubscribers.size === 0) return;
  if (sharedWs) {
    try {
      sharedWs.close();
    } catch {}
    sharedWs = null;
  }
  ensureChatWebSocket();
}

function ensureChatWebSocket() {
  if (typeof window === 'undefined' || backendMode === 'firestore') return;
  wsShouldStayConnected = true;
  if (sharedWs && (sharedWs.readyState === WebSocket.OPEN || sharedWs.readyState === WebSocket.CONNECTING)) {
    return;
  }

  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${proto}//${window.location.host}/ws/chat`;

  try {
    const ws = new WebSocket(wsUrl);
    sharedWs = ws;

    ws.onopen = async () => {
      const headers = await getChatAuthHeaders();
      const authVal = headers['Authorization'];
      if (authVal && authVal.startsWith('Bearer ')) {
        try {
          ws.send(JSON.stringify({ type: 'auth', token: authVal.slice(7).trim() }));
        } catch {}
      }
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(String(event.data || '{}')) as WsEventPayload;
        if (!data || typeof data.type !== 'string') return;
        if (data.type === 'conversation:upsert' && data.conversation) {
          mergeConversationIntoCache(data.conversation);
        } else if (data.type === 'message:created' && data.convId && data.message) {
          mergeMessageIntoCache(data.convId, data.message);
        } else if (data.type === 'message:updated' && data.convId && data.message) {
          mergeMessageIntoCache(data.convId, data.message);
        } else if (data.type === 'messages:read' && data.convId && Array.isArray(data.messageIds)) {
          const idSet = new Set(data.messageIds);
          const cur = liveMessagesCache[data.convId] || getLocalMessagesMap()[data.convId] || [];
          const next = cur.map((m) => (idSet.has(m.id) ? { ...m, isRead: true } : m));
          liveMessagesCache[data.convId] = next;
          const map = getLocalMessagesMap();
          saveLocalMessagesMap({ ...map, [data.convId]: next });
          notifyMsgSubscribers(data.convId);
        } else if (data.type === 'typing:updated' && data.convId) {
          const field = data.role === 'buyer' ? 'buyerTypingAt' : 'sellerTypingAt';
          liveConversationsCache = liveConversationsCache.map((c) =>
            c.id === data.convId ? { ...c, [field]: data.typingAt } : c
          );
          notifyConvSubscribers();
        }
      } catch {}
    };

    ws.onclose = () => {
      if (sharedWs === ws) sharedWs = null;
      if (wsShouldStayConnected && (convSubscribers.size > 0 || msgSubscribers.size > 0)) {
        if (wsReconnectTimer !== null) window.clearTimeout(wsReconnectTimer);
        wsReconnectTimer = window.setTimeout(() => {
          ensureChatWebSocket();
        }, 3000);
      }
    };

    ws.onerror = () => {
      try {
        ws.close();
      } catch {}
    };
  } catch {}
}

// ── Fallback Firestore Implementation ──────────────────────────────────────
export async function saveConversationInFirestore(
  conv: ChatConversation
): Promise<void> {
  try {
    const res = await apiChatFetch<{ conversation: ChatConversation }>('/api/chat/conversations', {
      method: 'POST',
      body: JSON.stringify({ conversation: conv }),
    });
    if (res.conversation) {
      mergeConversationIntoCache(res.conversation);
    }
  } catch {
    // Fallback to Firestore
    backendMode = 'firestore';
    const path = `chat_conversations/${conv.id}`;
    try {
      const clean = stripUndefined({
        ...conv,
        createdAtIso: conv.createdAtIso || new Date().toISOString(),
        updatedAtIso: conv.updatedAtIso || new Date().toISOString(),
      });
      await setDoc(doc(db, 'chat_conversations', conv.id), clean, { merge: true });
      mergeConversationIntoCache(conv);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  }
}

export async function updateConversationInFirestore(
  convId: string,
  updates: Partial<ChatConversation>,
  fallbackConv?: ChatConversation,
  _options?: { skipIfQuotaExhausted?: boolean }
): Promise<void> {
  const nextUpdates = stripUndefined({
    ...updates,
    updatedAtIso: updates.updatedAtIso || new Date().toISOString(),
  });

  try {
    const res = await apiChatFetch<{ conversation: ChatConversation }>(
      `/api/chat/conversations/${encodeURIComponent(convId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ updates: nextUpdates, fallbackConv }),
      }
    );
    if (res.conversation) {
      mergeConversationIntoCache(res.conversation);
    }
  } catch {
    backendMode = 'firestore';
    const path = `chat_conversations/${convId}`;
    try {
      const docRef = doc(db, 'chat_conversations', convId);
      if (fallbackConv) {
        const full = stripUndefined({
          ...fallbackConv,
          ...nextUpdates,
          id: convId,
          createdAtIso: fallbackConv.createdAtIso || new Date().toISOString(),
          updatedAtIso: nextUpdates.updatedAtIso || new Date().toISOString(),
        });
        await setDoc(docRef, full, { merge: true });
        const merged: ChatConversation = { ...fallbackConv, ...nextUpdates, id: convId } as ChatConversation;
        mergeConversationIntoCache(merged);
      } else {
        await updateDoc(docRef, nextUpdates);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }
}

const lastTypingWriteAt = new Map<string, number>();
const activeTypingKeys = new Set<string>();

export async function updateTypingStatusInFirestore(
  convId: string,
  role: 'buyer' | 'seller',
  typingAt: number
): Promise<void> {
  if (!convId) return;
  const key = `${convId}:${role}`;
  const now = Date.now();
  const last = lastTypingWriteAt.get(key) || 0;

  if (typingAt <= 0) {
    if (!activeTypingKeys.has(key)) {
      return;
    }
    activeTypingKeys.delete(key);
    lastTypingWriteAt.delete(key);
  } else {
    if (now - last < 5000) {
      return;
    }
    lastTypingWriteAt.set(key, now);
    activeTypingKeys.add(key);
  }

  try {
    await apiChatFetch<{ ok: boolean }>(
      `/api/chat/conversations/${encodeURIComponent(convId)}/typing`,
      {
        method: 'POST',
        body: JSON.stringify({ role, typingAt: Math.max(0, typingAt) }),
      }
    );
  } catch {
    backendMode = 'firestore';
    try {
      const docRef = doc(db, 'chat_conversations', convId);
      const field = role === 'buyer' ? 'buyerTypingAt' : 'sellerTypingAt';
      await updateDoc(docRef, { [field]: Math.max(0, typingAt), updatedAtIso: new Date().toISOString() });
    } catch {}
  }
}

export async function sendConversationMessageBatchInFirestore(
  convId: string,
  convUpdates: Partial<ChatConversation>,
  message: ChatMessage,
  options?: { isNewConversation?: boolean; fullConversation?: ChatConversation }
): Promise<void> {
  const nowIso = convUpdates.updatedAtIso || message.createdAtIso || new Date().toISOString();
  const withIso: ChatMessage = {
    ...message,
    conversationId: convId,
    createdAtIso: message.createdAtIso || nowIso,
  };
  const nextConvUpdates = stripUndefined({
    ...convUpdates,
    updatedAtIso: nowIso,
  });

  try {
    const res = await apiChatFetch<{
      conversation: ChatConversation;
      message: ChatMessage;
    }>(`/api/chat/conversations/${encodeURIComponent(convId)}/messages`, {
      method: 'POST',
      body: JSON.stringify({
        convUpdates: nextConvUpdates,
        message: withIso,
        fullConversation: options?.fullConversation,
      }),
    });

    if (res.conversation) {
      mergeConversationIntoCache(res.conversation);
    }
    if (res.message) {
      mergeMessageIntoCache(convId, res.message);
    }
  } catch {
    backendMode = 'firestore';
    const convPath = `chat_conversations/${convId}`;
    const msgPath = `chat_conversations/${convId}/messages/${message.id}`;
    try {
      const batch = writeBatch(db);
      const convRef = doc(db, 'chat_conversations', convId);
      const msgRef = doc(db, 'chat_conversations', convId, 'messages', message.id);

      if (options?.fullConversation) {
        const fullConvData = stripUndefined({
          ...options.fullConversation,
          ...nextConvUpdates,
          id: convId,
          createdAtIso: options.fullConversation.createdAtIso || nowIso,
          updatedAtIso: nowIso,
        });
        batch.set(convRef, fullConvData, { merge: true });
      } else {
        batch.set(convRef, nextConvUpdates, { merge: true });
      }

      const cleanMsg = stripUndefined({
        ...withIso,
        createdAtIso: withIso.createdAtIso || nowIso,
      });
      batch.set(msgRef, cleanMsg);

      await batch.commit();

      if (options?.fullConversation) {
        mergeConversationIntoCache({
          ...options.fullConversation,
          ...nextConvUpdates,
          id: convId,
          updatedAtIso: nowIso,
        });
      }
      mergeMessageIntoCache(convId, withIso);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, convPath);
    }
  }
}

export async function sendChatMessageInFirestore(
  convId: string,
  message: ChatMessage
): Promise<void> {
  await sendConversationMessageBatchInFirestore(convId, {}, message);
}

export async function updateChatMessageOfferStatusInFirestore(
  convId: string,
  messageId: string,
  offerStatus: OfferStatus
): Promise<void> {
  try {
    const res = await apiChatFetch<{ message: ChatMessage | null }>(
      `/api/chat/conversations/${encodeURIComponent(convId)}/messages/${encodeURIComponent(messageId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ offerStatus }),
      }
    );
    if (res.message) {
      mergeMessageIntoCache(convId, res.message);
    }
  } catch {
    backendMode = 'firestore';
    const path = `chat_conversations/${convId}/messages/${messageId}`;
    try {
      const msgRef = doc(db, 'chat_conversations', convId, 'messages', messageId);
      await updateDoc(msgRef, { offerStatus });
      const current = liveMessagesCache[convId] || [];
      const updated = current.map((m) => (m.id === messageId ? { ...m, offerStatus } : m));
      liveMessagesCache[convId] = updated;
      saveLocalMessagesMap({ ...getLocalMessagesMap(), [convId]: updated });
      notifyMsgSubscribers(convId);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }
}

export async function markChatMessagesAsReadInFirestore(
  convId: string,
  messageIds: string[]
): Promise<void> {
  if (!convId || messageIds.length === 0) return;

  const idSet = new Set(messageIds);
  const current = liveMessagesCache[convId] || getLocalMessagesMap()[convId] || [];
  if (current.length > 0) {
    const next = current.map((m) => (idSet.has(m.id) ? { ...m, isRead: true } : m));
    liveMessagesCache[convId] = next;
    saveLocalMessagesMap({ ...getLocalMessagesMap(), [convId]: next });
    notifyMsgSubscribers(convId);
  }

  try {
    await apiChatFetch<{ updatedIds: string[] }>(
      `/api/chat/conversations/${encodeURIComponent(convId)}/read`,
      {
        method: 'POST',
        body: JSON.stringify({ messageIds }),
      }
    );
  } catch {
    backendMode = 'firestore';
    try {
      const batch = writeBatch(db);
      for (const id of messageIds) {
        const ref = doc(db, 'chat_conversations', convId, 'messages', id);
        batch.update(ref, { isRead: true });
      }
      await batch.commit();
    } catch {}
  }
}

export function subscribeToLiveConversations(
  profile: UserProfile,
  onUpdate: (convs: ChatConversation[]) => void
): () => void {
  if (!profile.isRegistered) {
    onUpdate([]);
    return () => {};
  }

  const sub: ConvSubscriber = { profile, onUpdate };
  convSubscribers.add(sub);

  if (liveConversationsCache.length === 0) {
    liveConversationsCache = getLocalConversations();
  }
  notifyConvSubscribers();

  let cancelled = false;
  let fsUnsub: Unsubscribe | null = null;

  const fetchConversations = async () => {
    if (backendMode === 'firestore') {
      setupFirestoreSubscription();
      return;
    }
    try {
      const data = await apiChatFetch<{ conversations: ChatConversation[] }>(
        '/api/chat/conversations',
        { method: 'GET' }
      );
      if (cancelled) return;
      liveConversationsCache = Array.isArray(data.conversations) ? data.conversations : [];
      saveLocalConversations(liveConversationsCache);
      notifyConvSubscribers();
      ensureChatWebSocket();
    } catch {
      if (cancelled) return;
      backendMode = 'firestore';
      setupFirestoreSubscription();
    }
  };

  const setupFirestoreSubscription = () => {
    if (fsUnsub || cancelled) return;
    const path = 'chat_conversations';
    try {
      const q = query(collection(db, 'chat_conversations'), limit(150));
      fsUnsub = onSnapshot(
        q,
        (snapshot) => {
          if (cancelled) return;
          const list: ChatConversation[] = [];
          snapshot.forEach((d) => {
            const data = d.data() as ChatConversation;
            if (data && data.id) {
              list.push({ ...data, id: d.id });
            }
          });
          liveConversationsCache = list;
          saveLocalConversations(liveConversationsCache);
          notifyConvSubscribers();
        },
        (error) => {
          if (!cancelled) {
            handleFirestoreError(error, OperationType.LIST, path);
          }
        }
      );
    } catch (err) {
      if (!cancelled) {
        handleFirestoreError(err, OperationType.LIST, path);
      }
    }
  };

  const handleSessionReady = () => {
    void fetchConversations();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('aroos:chat-session-ready', handleSessionReady);
  }

  void fetchConversations();

  return () => {
    cancelled = true;
    if (fsUnsub) {
      try {
        fsUnsub();
      } catch {}
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('aroos:chat-session-ready', handleSessionReady);
    }
    convSubscribers.delete(sub);
    if (convSubscribers.size === 0 && msgSubscribers.size === 0) {
      closeChatWebSocket();
    }
  };
}

export function subscribeToConversationMessages(
  convId: string,
  onUpdate: (messages: ChatMessage[]) => void
): () => void {
  if (!convId) {
    onUpdate([]);
    return () => {};
  }

  const sub: MsgSubscriber = { convId, onUpdate };
  msgSubscribers.add(sub);

  if (!liveMessagesCache[convId]) {
    liveMessagesCache[convId] = getLocalMessagesMap()[convId] || [];
  }
  notifyMsgSubscribers(convId);

  let cancelled = false;
  let fsUnsub: Unsubscribe | null = null;

  const fetchMessages = async () => {
    if (backendMode === 'firestore') {
      setupFirestoreSubscription();
      return;
    }
    try {
      const data = await apiChatFetch<{ messages: ChatMessage[] }>(
        `/api/chat/conversations/${encodeURIComponent(convId)}/messages`,
        { method: 'GET' }
      );
      if (cancelled) return;
      const serverMsgs = Array.isArray(data.messages) ? data.messages : [];
      liveMessagesCache[convId] = serverMsgs;
      saveLocalMessagesMap({ ...getLocalMessagesMap(), [convId]: serverMsgs });
      notifyMsgSubscribers(convId);
      ensureChatWebSocket();
    } catch {
      if (cancelled) return;
      backendMode = 'firestore';
      setupFirestoreSubscription();
    }
  };

  const setupFirestoreSubscription = () => {
    if (fsUnsub || cancelled) return;
    const path = `chat_conversations/${convId}/messages`;
    try {
      const q = query(collection(db, 'chat_conversations', convId, 'messages'), limit(200));
      fsUnsub = onSnapshot(
        q,
        (snapshot) => {
          if (cancelled) return;
          const list: ChatMessage[] = [];
          snapshot.forEach((d) => {
            const data = d.data() as ChatMessage;
            if (data && data.id) {
              list.push({ ...data, id: d.id });
            }
          });
          list.sort((a, b) => (a.createdAtIso || a.id).localeCompare(b.createdAtIso || b.id));
          liveMessagesCache[convId] = list;
          const map = getLocalMessagesMap();
          saveLocalMessagesMap({ ...map, [convId]: list });
          notifyMsgSubscribers(convId);
        },
        (error) => {
          if (!cancelled) {
            handleFirestoreError(error, OperationType.LIST, path);
          }
        }
      );
    } catch (err) {
      if (!cancelled) {
        handleFirestoreError(err, OperationType.LIST, path);
      }
    }
  };

  const handleSessionReady = () => {
    void fetchMessages();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('aroos:chat-session-ready', handleSessionReady);
  }

  void fetchMessages();

  return () => {
    cancelled = true;
    if (fsUnsub) {
      try {
        fsUnsub();
      } catch {}
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('aroos:chat-session-ready', handleSessionReady);
    }
    msgSubscribers.delete(sub);
    if (convSubscribers.size === 0 && msgSubscribers.size === 0) {
      closeChatWebSocket();
    }
  };
}

export async function syncSellerProfileToConversationsInFirestore(
  sellerId: string,
  updates: { brandName: string; avatarUrl?: string }
): Promise<void> {
  if (!sellerId) return;
  try {
    await apiChatFetch<{ updatedCount: number }>('/api/chat/seller-sync', {
      method: 'POST',
      body: JSON.stringify(updates),
    });
  } catch (err) {
    console.warn('Could not sync seller profile to chat:', err);
  }
}
