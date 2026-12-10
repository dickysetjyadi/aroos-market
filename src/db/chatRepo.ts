import { and, asc, desc, eq, ilike, inArray, or } from 'drizzle-orm';
import { db, pool } from './index.ts';
import { chatConversations, chatMessages, users } from './schema.ts';
import type {
  ChatConversation,
  ChatMessage,
  ChatProductContext,
  OfferStatus,
} from '../types/index.ts';

export interface ChatUserIdentity {
  uid: string;
  email: string;
  name: string;
  brandName?: string;
}

let chatSchemaReadyPromise: Promise<boolean> | null = null;
let lastChatSchemaReady = false;

export function isSqlConfigured(): boolean {
  return Boolean(
    process.env.SQL_HOST?.trim() &&
      process.env.SQL_DB_NAME?.trim() &&
      process.env.SQL_USER?.trim()
  );
}

export function isChatSqlAvailable(): boolean {
  return isSqlConfigured() && lastChatSchemaReady;
}

export function isSqlUnavailableError(err: unknown): boolean {
  const errObj = err as { code?: string; message?: string; cause?: unknown } | null;
  const causeObj = (errObj?.cause as { code?: string; message?: string } | null) || null;
  const code = String(errObj?.code || causeObj?.code || '').toUpperCase();
  const msg = String(errObj?.message || causeObj?.message || err || '').toLowerCase();
  if (!isSqlConfigured()) return true;
  if (
    code === 'ECONNREFUSED' ||
    code === 'ENOTFOUND' ||
    code === 'ETIMEDOUT' ||
    code === 'EHOSTUNREACH' ||
    code === 'ENOENT' ||
    code === '57P01' ||
    code === '57P02' ||
    code === '57P03' ||
    code === '08001' ||
    code === '08006' ||
    code === '3D000' ||
    code === '42P01'
  ) {
    return true;
  }
  return (
    msg.includes('econnrefused') ||
    msg.includes('connection terminated') ||
    msg.includes('timeout expired') ||
    msg.includes('does not exist') ||
    msg.includes('no pg_hba.conf')
  );
}

export async function ensureChatSchema(): Promise<boolean> {
  if (!isSqlConfigured()) {
    lastChatSchemaReady = false;
    return false;
  }
  if (lastChatSchemaReady) return true;
  if (chatSchemaReadyPromise) return chatSchemaReadyPromise;

  chatSchemaReadyPromise = (async () => {
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS users (
          id SERIAL PRIMARY KEY,
          uid TEXT NOT NULL UNIQUE,
          email TEXT NOT NULL,
          name TEXT NOT NULL DEFAULT '',
          brand_name TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMP DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS chat_conversations (
          id TEXT PRIMARY KEY,
          store_id TEXT NOT NULL,
          store_name TEXT NOT NULL,
          store_avatar TEXT,
          buyer_id TEXT,
          buyer_name TEXT,
          buyer_phone TEXT,
          buyer_city TEXT,
          buyer_address TEXT,
          seller_id TEXT,
          is_verified BOOLEAN DEFAULT FALSE,
          online_status TEXT,
          buyer_typing_at BIGINT DEFAULT 0,
          seller_typing_at BIGINT DEFAULT 0,
          product JSONB NOT NULL,
          offer_status TEXT,
          offered_price INTEGER,
          counter_price INTEGER,
          offer_updated_by TEXT,
          item_status TEXT,
          deal_order_id TEXT,
          last_message TEXT NOT NULL DEFAULT '',
          last_timestamp TEXT NOT NULL DEFAULT 'Baru saja',
          unread_count INTEGER NOT NULL DEFAULT 0,
          buyer_unread_count INTEGER NOT NULL DEFAULT 0,
          seller_unread_count INTEGER NOT NULL DEFAULT 0,
          is_pinned BOOLEAN DEFAULT FALSE,
          pinned_at BIGINT,
          hidden_by JSONB DEFAULT '[]'::jsonb,
          created_at_iso TEXT NOT NULL,
          updated_at_iso TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS chat_conversations_buyer_id_idx ON chat_conversations (buyer_id);
        CREATE INDEX IF NOT EXISTS chat_conversations_seller_id_idx ON chat_conversations (seller_id);
        CREATE INDEX IF NOT EXISTS chat_conversations_store_name_idx ON chat_conversations (store_name);
        CREATE INDEX IF NOT EXISTS chat_conversations_updated_at_idx ON chat_conversations (updated_at_iso);

        CREATE TABLE IF NOT EXISTS chat_messages (
          id TEXT PRIMARY KEY,
          conversation_id TEXT NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
          sender TEXT NOT NULL,
          sender_id TEXT,
          sender_name TEXT,
          store_id TEXT NOT NULL,
          store_name TEXT NOT NULL,
          text TEXT NOT NULL DEFAULT '',
          timestamp TEXT NOT NULL,
          image TEXT,
          is_read BOOLEAN NOT NULL DEFAULT FALSE,
          message_type TEXT,
          offer_amount INTEGER,
          counter_amount INTEGER,
          offer_status TEXT,
          product_context JSONB,
          created_at_iso TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS chat_messages_conv_created_idx ON chat_messages (conversation_id, created_at_iso);
      `);
      lastChatSchemaReady = true;
      return true;
    } catch (err) {
      const msg = String((err as { message?: string })?.message || err).toLowerCase();
      if (!msg.includes('permission denied')) {
        console.warn('[ChatRepo] ensureChatSchema warning (falling back to Firestore mode):', err);
      }
      lastChatSchemaReady = false;
      return false;
    } finally {
      chatSchemaReadyPromise = null;
    }
  })();

  return chatSchemaReadyPromise;
}

function wrapDbError(context: string, error: unknown): Error {
  console.error(`[ChatRepo] ${context}:`, error);
  return new Error('Database query failed.', { cause: error });
}

function normalizeKey(value?: string | null): string {
  return (value || '').trim().toLowerCase();
}

function rowToConversation(row: typeof chatConversations.$inferSelect): ChatConversation {
  return {
    id: row.id,
    storeId: row.storeId,
    storeName: row.storeName,
    storeAvatar: row.storeAvatar ?? undefined,
    buyerId: row.buyerId ?? undefined,
    buyerName: row.buyerName ?? undefined,
    buyerPhone: row.buyerPhone ?? undefined,
    buyerCity: row.buyerCity ?? undefined,
    buyerAddress: row.buyerAddress ?? undefined,
    sellerId: row.sellerId ?? undefined,
    isVerified: Boolean(row.isVerified),
    onlineStatus: row.onlineStatus ?? undefined,
    buyerTypingAt: row.buyerTypingAt ?? 0,
    sellerTypingAt: row.sellerTypingAt ?? 0,
    product: row.product,
    offerStatus: (row.offerStatus as OfferStatus | null) ?? null,
    offeredPrice: row.offeredPrice ?? undefined,
    counterPrice: row.counterPrice ?? undefined,
    offerUpdatedBy: (row.offerUpdatedBy as 'buyer' | 'seller' | undefined) ?? undefined,
    itemStatus: (row.itemStatus as ChatConversation['itemStatus']) ?? undefined,
    dealOrderId: row.dealOrderId ?? undefined,
    lastMessage: row.lastMessage,
    lastTimestamp: row.lastTimestamp,
    unreadCount: row.unreadCount,
    buyerUnreadCount: row.buyerUnreadCount,
    sellerUnreadCount: row.sellerUnreadCount,
    isPinned: Boolean(row.isPinned),
    pinnedAt: row.pinnedAt ?? undefined,
    hiddenBy: Array.isArray(row.hiddenBy) ? row.hiddenBy : [],
    createdAtIso: row.createdAtIso,
    updatedAtIso: row.updatedAtIso,
  };
}

function rowToMessage(row: typeof chatMessages.$inferSelect): ChatMessage {
  return {
    id: row.id,
    conversationId: row.conversationId,
    sender: row.sender as ChatMessage['sender'],
    senderId: row.senderId ?? undefined,
    senderName: row.senderName ?? undefined,
    storeId: row.storeId,
    storeName: row.storeName,
    text: row.text,
    timestamp: row.timestamp,
    image: row.image ?? undefined,
    isRead: Boolean(row.isRead),
    messageType: (row.messageType as ChatMessage['messageType']) ?? undefined,
    offerAmount: row.offerAmount ?? undefined,
    counterAmount: row.counterAmount ?? undefined,
    offerStatus: (row.offerStatus as OfferStatus | undefined) ?? undefined,
    productContext: row.productContext ?? undefined,
    createdAtIso: row.createdAtIso,
  };
}

function sanitizeProductContext(p: ChatProductContext, maxImgLen = 500000): ChatProductContext {
  const img = typeof p.image === 'string' && p.image.length <= maxImgLen ? p.image : '';
  return {
    id: String(p.id || '').slice(0, 128),
    name: String(p.name || '').slice(0, 200),
    price: Math.max(0, Number(p.price) || 0),
    image: img,
    brand: String(p.brand || '').slice(0, 100),
    sellerId: p.sellerId ? String(p.sellerId).slice(0, 128) : undefined,
    status: p.status,
  };
}

function sanitizeConversationValues(conv: ChatConversation) {
  const nowIso = new Date().toISOString();
  const safeStoreAvatar =
    typeof conv.storeAvatar === 'string' && conv.storeAvatar.length <= 200000
      ? conv.storeAvatar
      : null;

  return {
    id: String(conv.id).slice(0, 128),
    storeId: String(conv.storeId || conv.storeName || 'store').slice(0, 128),
    storeName: String(conv.storeName || 'Penjual').slice(0, 100),
    storeAvatar: safeStoreAvatar,
    buyerId: conv.buyerId ? String(conv.buyerId).slice(0, 128) : null,
    buyerName: conv.buyerName ? String(conv.buyerName).slice(0, 100) : null,
    buyerPhone: conv.buyerPhone ? String(conv.buyerPhone).slice(0, 30) : null,
    buyerCity: conv.buyerCity ? String(conv.buyerCity).slice(0, 80) : null,
    buyerAddress: conv.buyerAddress ? String(conv.buyerAddress).slice(0, 400) : null,
    sellerId: conv.sellerId ? String(conv.sellerId).slice(0, 128) : null,
    isVerified: Boolean(conv.isVerified),
    onlineStatus: conv.onlineStatus ? String(conv.onlineStatus).slice(0, 80) : null,
    buyerTypingAt: Math.max(0, Number(conv.buyerTypingAt) || 0),
    sellerTypingAt: Math.max(0, Number(conv.sellerTypingAt) || 0),
    product: sanitizeProductContext(conv.product, 500000),
    offerStatus: conv.offerStatus ?? null,
    offeredPrice: conv.offeredPrice !== undefined ? Math.max(0, Number(conv.offeredPrice) || 0) : null,
    counterPrice: conv.counterPrice !== undefined ? Math.max(0, Number(conv.counterPrice) || 0) : null,
    offerUpdatedBy: conv.offerUpdatedBy ?? null,
    itemStatus: conv.itemStatus ?? null,
    dealOrderId: conv.dealOrderId ? String(conv.dealOrderId).slice(0, 128) : null,
    lastMessage: String(conv.lastMessage || '').slice(0, 1000),
    lastTimestamp: String(conv.lastTimestamp || 'Baru saja').slice(0, 64),
    unreadCount: Math.max(0, Number(conv.unreadCount) || 0),
    buyerUnreadCount: Math.max(0, Number(conv.buyerUnreadCount) || 0),
    sellerUnreadCount: Math.max(0, Number(conv.sellerUnreadCount) || 0),
    isPinned: Boolean(conv.isPinned),
    pinnedAt: conv.pinnedAt !== undefined ? Math.max(0, Number(conv.pinnedAt) || 0) : null,
    hiddenBy: Array.isArray(conv.hiddenBy) ? conv.hiddenBy.slice(0, 20).map(String) : [],
    createdAtIso: conv.createdAtIso || nowIso,
    updatedAtIso: conv.updatedAtIso || nowIso,
  };
}

function buildConversationPatchFields(updates: Partial<ChatConversation>) {
  const patch: Partial<typeof chatConversations.$inferInsert> = {};
  if (updates.storeName !== undefined) patch.storeName = String(updates.storeName).slice(0, 100);
  if (updates.storeAvatar !== undefined) {
    patch.storeAvatar =
      typeof updates.storeAvatar === 'string' && updates.storeAvatar.length <= 200000
        ? updates.storeAvatar
        : null;
  }
  if (updates.buyerPhone !== undefined) patch.buyerPhone = updates.buyerPhone ? String(updates.buyerPhone).slice(0, 30) : null;
  if (updates.buyerCity !== undefined) patch.buyerCity = updates.buyerCity ? String(updates.buyerCity).slice(0, 80) : null;
  if (updates.buyerAddress !== undefined) patch.buyerAddress = updates.buyerAddress ? String(updates.buyerAddress).slice(0, 400) : null;
  if (updates.buyerTypingAt !== undefined) patch.buyerTypingAt = Math.max(0, Number(updates.buyerTypingAt) || 0);
  if (updates.sellerTypingAt !== undefined) patch.sellerTypingAt = Math.max(0, Number(updates.sellerTypingAt) || 0);
  if (updates.offerStatus !== undefined) patch.offerStatus = updates.offerStatus ?? null;
  if (updates.offeredPrice !== undefined) patch.offeredPrice = Math.max(0, Number(updates.offeredPrice) || 0);
  if (updates.counterPrice !== undefined) patch.counterPrice = Math.max(0, Number(updates.counterPrice) || 0);
  if (updates.offerUpdatedBy !== undefined) patch.offerUpdatedBy = updates.offerUpdatedBy ?? null;
  if (updates.itemStatus !== undefined) patch.itemStatus = updates.itemStatus ?? null;
  if (updates.dealOrderId !== undefined) patch.dealOrderId = updates.dealOrderId ? String(updates.dealOrderId).slice(0, 128) : null;
  if (updates.lastMessage !== undefined) patch.lastMessage = String(updates.lastMessage || '').slice(0, 1000);
  if (updates.lastTimestamp !== undefined) patch.lastTimestamp = String(updates.lastTimestamp || 'Baru saja').slice(0, 64);
  if (updates.unreadCount !== undefined) patch.unreadCount = Math.max(0, Number(updates.unreadCount) || 0);
  if (updates.buyerUnreadCount !== undefined) patch.buyerUnreadCount = Math.max(0, Number(updates.buyerUnreadCount) || 0);
  if (updates.sellerUnreadCount !== undefined) patch.sellerUnreadCount = Math.max(0, Number(updates.sellerUnreadCount) || 0);
  if (updates.isPinned !== undefined) patch.isPinned = Boolean(updates.isPinned);
  if (updates.pinnedAt !== undefined) patch.pinnedAt = Math.max(0, Number(updates.pinnedAt) || 0);
  if (updates.hiddenBy !== undefined) {
    patch.hiddenBy = Array.isArray(updates.hiddenBy) ? updates.hiddenBy.slice(0, 20).map(String) : [];
  }
  patch.updatedAtIso = updates.updatedAtIso || new Date().toISOString();
  return patch;
}

function sanitizeMessageValues(convId: string, msg: ChatMessage) {
  if (msg.image && msg.image.length > 740000) {
    throw new Error('Ukuran foto terlalu besar untuk dikirim. Silakan pilih foto yang lebih kecil.');
  }
  const safeImage =
    typeof msg.image === 'string' && msg.image.length <= 740000 ? msg.image : null;
  const maxCtxImg = safeImage ? Math.max(0, 820000 - safeImage.length) : 500000;

  return {
    id: String(msg.id).slice(0, 128),
    conversationId: String(convId).slice(0, 128),
    sender: String(msg.sender || 'user').slice(0, 24),
    senderId: msg.senderId ? String(msg.senderId).slice(0, 128) : null,
    senderName: msg.senderName ? String(msg.senderName).slice(0, 100) : null,
    storeId: String(msg.storeId || msg.storeName || 'store').slice(0, 128),
    storeName: String(msg.storeName || 'Penjual').slice(0, 100),
    text: String(msg.text || '').slice(0, 2000),
    timestamp: String(msg.timestamp || 'Baru saja').slice(0, 64),
    image: safeImage,
    isRead: Boolean(msg.isRead),
    messageType: msg.messageType ? String(msg.messageType).slice(0, 32) : 'text',
    offerAmount: msg.offerAmount !== undefined ? Math.max(0, Number(msg.offerAmount) || 0) : null,
    counterAmount: msg.counterAmount !== undefined ? Math.max(0, Number(msg.counterAmount) || 0) : null,
    offerStatus: msg.offerStatus ?? null,
    productContext: msg.productContext
      ? sanitizeProductContext(msg.productContext, maxCtxImg)
      : null,
    createdAtIso: msg.createdAtIso || new Date().toISOString(),
  };
}

export function canUserAccessConversation(
  conv: Pick<ChatConversation, 'buyerId' | 'sellerId' | 'storeName' | 'product'>,
  user: ChatUserIdentity
): boolean {
  const uid = (user.uid || '').trim();
  if (!uid) return false;
  if (conv.buyerId === uid) return true;
  if (conv.sellerId === uid) return true;
  if (conv.product?.sellerId === uid) return true;

  const storeKey = normalizeKey(conv.storeName);
  if (!storeKey) return false;
  const userBrandKeys = new Set(
    [normalizeKey(user.brandName), normalizeKey(user.name)].filter(Boolean)
  );
  return userBrandKeys.has(storeKey);
}

export async function upsertSqlUser(user: ChatUserIdentity): Promise<void> {
  try {
    await db
      .insert(users)
      .values({
        uid: user.uid.slice(0, 128),
        email: (user.email || '').slice(0, 160),
        name: (user.name || '').slice(0, 120),
        brandName: (user.brandName || '').slice(0, 120),
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: (user.email || '').slice(0, 160),
          name: (user.name || '').slice(0, 120),
          brandName: (user.brandName || '').slice(0, 120),
        },
      });
  } catch (err) {
    throw wrapDbError('upsertSqlUser', err);
  }
}

export async function listConversationsForUser(
  user: ChatUserIdentity
): Promise<ChatConversation[]> {
  try {
    const conditions = [
      eq(chatConversations.buyerId, user.uid),
      eq(chatConversations.sellerId, user.uid),
    ];
    const brandCandidates = Array.from(
      new Set([(user.brandName || '').trim(), (user.name || '').trim()].filter(Boolean))
    );
    for (const candidate of brandCandidates) {
      conditions.push(ilike(chatConversations.storeName, candidate));
    }

    const rows = await db
      .select()
      .from(chatConversations)
      .where(or(...conditions))
      .orderBy(desc(chatConversations.updatedAtIso))
      .limit(200);

    return rows
      .map(rowToConversation)
      .filter((c) => !Array.isArray(c.hiddenBy) || !c.hiddenBy.includes(user.uid));
  } catch (err) {
    throw wrapDbError('listConversationsForUser', err);
  }
}

export async function getConversationById(
  convId: string
): Promise<ChatConversation | null> {
  try {
    const rows = await db
      .select()
      .from(chatConversations)
      .where(eq(chatConversations.id, convId))
      .limit(1);
    return rows[0] ? rowToConversation(rows[0]) : null;
  } catch (err) {
    throw wrapDbError('getConversationById', err);
  }
}

export async function upsertConversation(
  conv: ChatConversation
): Promise<ChatConversation> {
  try {
    const values = sanitizeConversationValues(conv);
    const [saved] = await db
      .insert(chatConversations)
      .values(values)
      .onConflictDoUpdate({
        target: chatConversations.id,
        set: {
          ...values,
          createdAtIso: undefined,
        },
      })
      .returning();
    return rowToConversation(saved);
  } catch (err) {
    throw wrapDbError('upsertConversation', err);
  }
}

export async function patchConversation(
  convId: string,
  updates: Partial<ChatConversation>,
  fallbackConv?: ChatConversation
): Promise<ChatConversation | null> {
  try {
    const patch = buildConversationPatchFields(updates);
    const updatedRows = await db
      .update(chatConversations)
      .set(patch)
      .where(eq(chatConversations.id, convId))
      .returning();

    if (updatedRows[0]) {
      return rowToConversation(updatedRows[0]);
    }

    if (fallbackConv) {
      const merged = sanitizeConversationValues({
        ...fallbackConv,
        ...updates,
        id: convId,
        updatedAtIso: patch.updatedAtIso || new Date().toISOString(),
      });
      const [inserted] = await db
        .insert(chatConversations)
        .values(merged)
        .onConflictDoUpdate({
          target: chatConversations.id,
          set: patch,
        })
        .returning();
      return rowToConversation(inserted);
    }

    return null;
  } catch (err) {
    throw wrapDbError('patchConversation', err);
  }
}

export async function updateTypingStatus(
  convId: string,
  role: 'buyer' | 'seller',
  typingAt: number
): Promise<ChatConversation | null> {
  try {
    const safeTs = Math.max(0, Number(typingAt) || 0);
    const patch =
      role === 'buyer' ? { buyerTypingAt: safeTs } : { sellerTypingAt: safeTs };
    const [updated] = await db
      .update(chatConversations)
      .set(patch)
      .where(eq(chatConversations.id, convId))
      .returning();
    return updated ? rowToConversation(updated) : null;
  } catch (err) {
    throw wrapDbError('updateTypingStatus', err);
  }
}

export async function listMessagesForConversation(
  convId: string
): Promise<ChatMessage[]> {
  try {
    const rows = await db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.conversationId, convId))
      .orderBy(asc(chatMessages.createdAtIso));
    return rows.map(rowToMessage);
  } catch (err) {
    throw wrapDbError('listMessagesForConversation', err);
  }
}

export async function sendConversationMessageBatch(
  convId: string,
  convUpdates: Partial<ChatConversation>,
  message: ChatMessage,
  fullConversation?: ChatConversation
): Promise<{ conversation: ChatConversation; message: ChatMessage }> {
  try {
    const msgValues = sanitizeMessageValues(convId, message);
    const patch = buildConversationPatchFields({
      ...convUpdates,
      updatedAtIso: convUpdates.updatedAtIso || msgValues.createdAtIso,
    });

    return await db.transaction(async (tx) => {
      let savedConvRow: typeof chatConversations.$inferSelect | undefined;

      const existingRows = await tx
        .select()
        .from(chatConversations)
        .where(eq(chatConversations.id, convId))
        .limit(1);

      if (existingRows[0]) {
        const [updated] = await tx
          .update(chatConversations)
          .set(patch)
          .where(eq(chatConversations.id, convId))
          .returning();
        savedConvRow = updated;
      } else {
        if (!fullConversation) {
          throw new Error('Percakapan belum tersedia.');
        }
        const fullValues = sanitizeConversationValues({
          ...fullConversation,
          ...convUpdates,
          id: convId,
          updatedAtIso: patch.updatedAtIso || msgValues.createdAtIso,
        });
        const [inserted] = await tx
          .insert(chatConversations)
          .values(fullValues)
          .onConflictDoUpdate({
            target: chatConversations.id,
            set: patch,
          })
          .returning();
        savedConvRow = inserted;
      }

      const [savedMsgRow] = await tx
        .insert(chatMessages)
        .values(msgValues)
        .onConflictDoUpdate({
          target: chatMessages.id,
          set: {
            text: msgValues.text,
            offerStatus: msgValues.offerStatus,
          },
        })
        .returning();

      return {
        conversation: rowToConversation(savedConvRow),
        message: rowToMessage(savedMsgRow),
      };
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes('Ukuran foto terlalu besar')) {
      throw err;
    }
    throw wrapDbError('sendConversationMessageBatch', err);
  }
}

export async function updateMessageOfferStatus(
  convId: string,
  messageId: string,
  offerStatus: OfferStatus
): Promise<ChatMessage | null> {
  try {
    const [updated] = await db
      .update(chatMessages)
      .set({ offerStatus })
      .where(
        and(
          eq(chatMessages.conversationId, convId),
          eq(chatMessages.id, messageId)
        )
      )
      .returning();
    return updated ? rowToMessage(updated) : null;
  } catch (err) {
    throw wrapDbError('updateMessageOfferStatus', err);
  }
}

export async function markMessagesAsRead(
  convId: string,
  messageIds: string[]
): Promise<string[]> {
  try {
    const cleanIds = Array.from(new Set(messageIds.map(String).filter(Boolean))).slice(0, 100);
    if (cleanIds.length === 0) return [];
    const updated = await db
      .update(chatMessages)
      .set({ isRead: true })
      .where(
        and(
          eq(chatMessages.conversationId, convId),
          inArray(chatMessages.id, cleanIds)
        )
      )
      .returning({ id: chatMessages.id });
    return updated.map((r) => r.id);
  } catch (err) {
    throw wrapDbError('markMessagesAsRead', err);
  }
}

export async function syncSellerProfileToConversations(
  sellerId: string,
  updates: { brandName: string; avatarUrl?: string }
): Promise<ChatConversation[]> {
  try {
    const safeBrand = updates.brandName.trim().slice(0, 100);
    const safeAvatar =
      updates.avatarUrl !== undefined && updates.avatarUrl.length <= 200000
        ? updates.avatarUrl
        : undefined;
    const nowIso = new Date().toISOString();

    const setValues: Partial<typeof chatConversations.$inferInsert> = {
      updatedAtIso: nowIso,
    };
    if (safeBrand) setValues.storeName = safeBrand;
    if (safeAvatar !== undefined) setValues.storeAvatar = safeAvatar;

    const updatedRows = await db
      .update(chatConversations)
      .set(setValues)
      .where(eq(chatConversations.sellerId, sellerId))
      .returning();

    return updatedRows.map(rowToConversation);
  } catch (err) {
    throw wrapDbError('syncSellerProfileToConversations', err);
  }
}
