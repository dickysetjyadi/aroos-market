import { auth } from '../lib/firebase';
import {
  ChatConversation,
  ChatMessage,
  OfferStatus,
  UserProfile,
} from '../types';
import { isStoreOwnedByUser } from '../utils/ownership';

const LOCAL_CONVS_KEY = 'aroos_chat_conversations_v4';
const LOCAL_MSGS_KEY = 'aroos_chat_messages_v4';

// Memory-only server chat session token (cookie is HttpOnly; token never written to localStorage/sessionStorage)
let inMemoryChatToken: string | null = null;
let chatAuthRequiredState = false;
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
  const currentUser = auth.currentUser;
  if (currentUser) {
    try {
      const idToken = await currentUser.getIdToken();
      if (idToken) {
        headers['Authorization'] = `Bearer ${idToken}`;
      }
    } catch {}
  }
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
    if (res.ok) {
      setChatAuthRequired(false);
      return true;
    }
  } catch {}
  return false;
}

export async function establishFirebaseChatSession(hints?: {
  name?: string;
  brandName?: string;
}): Promise<boolean> {
  const currentUser = auth.currentUser;
  if (!currentUser) return false;
  try {
    const idToken = await currentUser.getIdToken();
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
    if (!res.ok) return false;
    const data = (await res.json()) as { token?: string };
    if (data?.token) {
      inMemoryChatToken = data.token;
    }
    setChatAuthRequired(false);
    restartChatWebSocketIfNeeded();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('aroos:chat-session-ready'));
    }
    return true;
  } catch {
    return false;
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
    if (!res.ok) return false;
    const data = (await res.json()) as { token?: string };
    if (data?.token) {
      inMemoryChatToken = data.token;
    }
    setChatAuthRequired(false);
    restartChatWebSocketIfNeeded();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('aroos:chat-session-ready'));
    }
    return true;
  } catch {
    return false;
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
  try {
    const raw = localStorage.getItem(LOCAL_CONVS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLocalConversations(convs: ChatConversation[]): void {
  try {
    localStorage.setItem(LOCAL_CONVS_KEY, JSON.stringify(convs.slice(0, 150)));
  } catch {}
}

export function getLocalMessagesMap(): Record<string, ChatMessage[]> {
  try {
    const raw = localStorage.getItem(LOCAL_MSGS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveLocalMessagesMap(map: Record<string, ChatMessage[]>): void {
  try {
    localStorage.setItem(LOCAL_MSGS_KEY, JSON.stringify(map));
  } catch {}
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
  let headers = {
    'Content-Type': 'application/json',
    ...(await getChatAuthHeaders()),
    ...(options.headers as Record<string, string> | undefined),
  };

  let res = await fetch(url, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (res.status === 401 && auth.currentUser) {
    const refreshed = await establishFirebaseChatSession();
    if (refreshed) {
      headers = {
        'Content-Type': 'application/json',
        ...(await getChatAuthHeaders()),
        ...(options.headers as Record<string, string> | undefined),
      };
      res = await fetch(url, {
        ...options,
        headers,
        credentials: 'include',
      });
    }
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
const liveMessagesCache: Record<string, ChatMessage[]> = {};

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
  if (typeof window === 'undefined') return;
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

export async function saveConversationInFirestore(
  conv: ChatConversation
): Promise<void> {
  const res = await apiChatFetch<{ conversation: ChatConversation }>('/api/chat/conversations', {
    method: 'POST',
    body: JSON.stringify({ conversation: conv }),
  });
  if (res.conversation) {
    mergeConversationIntoCache(res.conversation);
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
  } catch {}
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
  } catch {}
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
  const fetchConversations = async () => {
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
      if (!cancelled) {
        notifyConvSubscribers();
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
  const fetchMessages = async () => {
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
      if (!cancelled) {
        notifyMsgSubscribers(convId);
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
