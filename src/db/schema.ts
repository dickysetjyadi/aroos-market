import { relations } from 'drizzle-orm';
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';
import type { ChatProductContext } from '../types/index.ts';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  name: text('name').notNull().default(''),
  brandName: text('brand_name').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow(),
});

export const chatConversations = pgTable(
  'chat_conversations',
  {
    id: text('id').primaryKey(),
    storeId: text('store_id').notNull(),
    storeName: text('store_name').notNull(),
    storeAvatar: text('store_avatar'),
    buyerId: text('buyer_id'),
    buyerName: text('buyer_name'),
    buyerPhone: text('buyer_phone'),
    buyerCity: text('buyer_city'),
    buyerAddress: text('buyer_address'),
    sellerId: text('seller_id'),
    isVerified: boolean('is_verified').default(false),
    onlineStatus: text('online_status'),
    buyerTypingAt: bigint('buyer_typing_at', { mode: 'number' }).default(0),
    sellerTypingAt: bigint('seller_typing_at', { mode: 'number' }).default(0),
    product: jsonb('product').$type<ChatProductContext>().notNull(),
    offerStatus: text('offer_status'),
    offeredPrice: integer('offered_price'),
    counterPrice: integer('counter_price'),
    offerUpdatedBy: text('offer_updated_by'),
    itemStatus: text('item_status'),
    dealOrderId: text('deal_order_id'),
    lastMessage: text('last_message').notNull().default(''),
    lastTimestamp: text('last_timestamp').notNull().default('Baru saja'),
    unreadCount: integer('unread_count').notNull().default(0),
    buyerUnreadCount: integer('buyer_unread_count').notNull().default(0),
    sellerUnreadCount: integer('seller_unread_count').notNull().default(0),
    isPinned: boolean('is_pinned').default(false),
    pinnedAt: bigint('pinned_at', { mode: 'number' }),
    hiddenBy: jsonb('hidden_by').$type<string[]>().default([]),
    createdAtIso: text('created_at_iso').notNull(),
    updatedAtIso: text('updated_at_iso').notNull(),
  },
  (table) => [
    index('chat_conversations_buyer_id_idx').on(table.buyerId),
    index('chat_conversations_seller_id_idx').on(table.sellerId),
    index('chat_conversations_store_name_idx').on(table.storeName),
    index('chat_conversations_updated_at_idx').on(table.updatedAtIso),
  ]
);

export const chatMessages = pgTable(
  'chat_messages',
  {
    id: text('id').primaryKey(),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => chatConversations.id, { onDelete: 'cascade' }),
    sender: text('sender').notNull(),
    senderId: text('sender_id'),
    senderName: text('sender_name'),
    storeId: text('store_id').notNull(),
    storeName: text('store_name').notNull(),
    text: text('text').notNull().default(''),
    timestamp: text('timestamp').notNull(),
    image: text('image'),
    isRead: boolean('is_read').notNull().default(false),
    messageType: text('message_type'),
    offerAmount: integer('offer_amount'),
    counterAmount: integer('counter_amount'),
    offerStatus: text('offer_status'),
    productContext: jsonb('product_context').$type<ChatProductContext | null>(),
    createdAtIso: text('created_at_iso').notNull(),
  },
  (table) => [
    index('chat_messages_conv_created_idx').on(table.conversationId, table.createdAtIso),
  ]
);

export const chatConversationsRelations = relations(chatConversations, ({ many }) => ({
  messages: many(chatMessages),
}));

export const chatMessagesRelations = relations(chatMessages, ({ one }) => ({
  conversation: one(chatConversations, {
    fields: [chatMessages.conversationId],
    references: [chatConversations.id],
  }),
}));
