import React, { Suspense, useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { 
  motion, 
  AnimatePresence 
} from 'motion/react';
import { 
  ShoppingBag, ShieldCheck, 
  CheckCircle2, AlertTriangle, X,
  RefreshCw, MessageSquare, Clock, Users, UserPlus, UserCheck, MapPin, Search
} from 'lucide-react';

import { 
  Product, ProductGender, Review, Order, OrderStatus, 
  NotificationItem, UserProfile, UserAccount,
  ChatConversation, ChatMessage, ChatProductContext, PaymentMethod,
  LoginLogEntry, UserPresence, UserReport,
} from './types';
import { 
  INITIAL_ORDERS, 
  INITIAL_NOTIFICATIONS, INITIAL_CHAT_CONVERSATIONS
} from './data/mockData';
import { 
  getCategorySpec, 
  getFilterSizeOptions, 
  doesProductMatchSizeFilter 
} from './data/categorySpecs';
import { getAllUsersFromDb, getCurrentUserAccount, setCurrentUserAccount, userAccountToProfile } from './utils/userDb';
import { completeGoogleUserSignIn, saveUserToFirestore, subscribeToCurrentUserAccount } from './services/phoneAuthService';
import { isProductOwnedByUser, isStoreOwnedByUser } from './utils/ownership';
import { safeReadStorageArray, safeWriteStorageJson } from './utils/safeStorage';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallFooterButton } from './components/PWAInstallFooterButton';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import {
  buildSellerDirectory,
  getStoreFollowerCount,
  getStoreFollowersList,
  getStoreFollowingList,
  getStoreUniqueKey,
  isStoreFollowed,
  loadFollowingStores,
  loadRecentlyViewedIds,
  normalizeStoreKey,
  pushRecentlyViewedId,
  saveFollowingStores,
  saveRecentlyViewedIds,
} from './utils/marketplaceSocial';
import { resolveBundledAssetList, resolveBundledAssetUrl } from './assets/productAssets';
import {
  buildProductPath,
  extractProductSlugFromPath,
  findProductByPathSlug,
} from './utils/slug';
import {
  AROOS_COLLAPSE_TRANSITION,
  AROOS_COLLAPSE_VARIANTS,
  AROOS_PAGE_TRANSITION,
  AROOS_PAGE_VARIANTS,
  AROOS_TAB_TRANSITION,
  AROOS_TAB_VARIANTS,
} from './utils/motionPresets';
import {
  initChatSoundUnlock,
  playGlassyBubblePopSound,
  getRandomChatToastCopy,
} from './utils/chatSound';

type PendingAuthIntent =
  | { type: 'sell' }
  | { type: 'wishlist'; product: Product }
  | { type: 'chat'; storeName: string; productContext?: ChatProductContext; sellerId?: string; openOffer?: boolean }
  | { type: 'review'; product: Product }
  | { type: 'store_review'; storeTarget: { brandName: string; sellerId?: string } | null }
  | { type: 'follow'; brandName: string; sellerId?: string };

const DEMO_USER_IDS = new Set(['usr-buyer-001', 'usr-seller-001']);
const CATALOG_PAGE_SIZE = 24;

const getWishlistStorageKey = (accountId?: string | null) =>
  accountId ? `nura_wishlist_${accountId}` : null;

function loadAccountWishlist(accountId?: string | null): string[] {
  const key = getWishlistStorageKey(accountId);
  if (!key) return [];
  return safeReadStorageArray<string>(
    key,
    (id): id is string => typeof id === 'string' && id.trim().length > 0
  );
}

const getHelpfulStorageKey = (accountId?: string | null) =>
  `aroos_helpful_v1_${accountId || 'guest'}`;

function loadHelpfulVotedIds(accountId?: string | null): string[] {
  return safeReadStorageArray<string>(
    getHelpfulStorageKey(accountId),
    (id): id is string => typeof id === 'string' && id.trim().length > 0
  );
}

const getRecentSearchStorageKey = (accountId?: string | null) =>
  `aroos_recent_searches_v1_${accountId || 'guest'}`;

function loadRecentSearches(accountId?: string | null): string[] {
  return safeReadStorageArray<string>(
    getRecentSearchStorageKey(accountId),
    (q): q is string => typeof q === 'string' && q.trim().length > 0
  ).slice(0, 5);
}

function saveRecentSearches(accountId: string | null | undefined, list: string[]): void {
  safeWriteStorageJson(getRecentSearchStorageKey(accountId), list.slice(0, 5));
}

const getSavedSearchStorageKey = (accountId?: string | null) =>
  accountId ? `aroos_saved_searches_v1_${accountId}` : null;

function loadSavedSearchPresets(accountId?: string | null): SavedSearchPreset[] {
  const key = getSavedSearchStorageKey(accountId);
  if (!key) return [];
  return safeReadStorageArray<SavedSearchPreset>(
    key,
    (item): item is SavedSearchPreset =>
      Boolean(
        item &&
          typeof item === 'object' &&
          typeof (item as SavedSearchPreset).id === 'string' &&
          typeof (item as SavedSearchPreset).label === 'string'
      )
  ).slice(0, 8);
}

function saveSavedSearchPresets(accountId: string | null | undefined, list: SavedSearchPreset[]): void {
  const key = getSavedSearchStorageKey(accountId);
  if (!key) return;
  safeWriteStorageJson(key, list.slice(0, 8));
}

function formatCompactPriceLabel(raw: string): string {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return raw;
  if (num >= 1_000_000) {
    const jt = num / 1_000_000;
    return `${Number.isInteger(jt) ? jt : jt.toFixed(1)}jt`;
  }
  if (num >= 1_000) {
    return `${Math.round(num / 1_000)}rb`;
  }
  return `Rp${num}`;
}

function getSearchPresetSignature(input: {
  query: string;
  category: 'Semua' | Product['category'];
  subCategory: string;
  sizes: string[];
  gender: 'Semua' | ProductGender;
  minPrice: string;
  maxPrice: string;
  condition: CatalogCondition;
  city: string;
  onlyAvailable: boolean;
  isFollowingOnly: boolean;
  sortBy: CatalogSortBy;
}): string {
  return JSON.stringify({
    q: input.query.trim().toLowerCase(),
    cat: input.category,
    sub: input.subCategory || 'Semua',
    sizes: [...input.sizes].sort(),
    gen: input.gender,
    min: input.minPrice.trim(),
    max: input.maxPrice.trim(),
    cond: input.condition,
    city: input.city,
    avail: input.onlyAvailable,
    follow: input.isFollowingOnly,
    sort: input.sortBy,
  });
}

function buildSavedSearchLabel(input: {
  query: string;
  category: 'Semua' | Product['category'];
  subCategory: string;
  sizes: string[];
  gender: 'Semua' | ProductGender;
  minPrice: string;
  maxPrice: string;
  condition: CatalogCondition;
  city: string;
  onlyAvailable: boolean;
  isFollowingOnly: boolean;
  sortBy: CatalogSortBy;
}): string {
  const parts: string[] = [];
  if (input.query.trim()) {
    parts.push(`"${input.query.trim()}"`);
  }
  if (input.category !== 'Semua') {
    parts.push(
      input.subCategory && input.subCategory !== 'Semua'
        ? input.subCategory
        : getCategorySpec(input.category).label
    );
  }
  if (input.sizes.length > 0) {
    parts.push(`Uk. ${input.sizes.slice(0, 3).join('/')}${input.sizes.length > 3 ? '+' : ''}`);
  }
  if (input.gender !== 'Semua') {
    parts.push(input.gender);
  }
  if (input.minPrice.trim() && input.maxPrice.trim()) {
    parts.push(`${formatCompactPriceLabel(input.minPrice)}–${formatCompactPriceLabel(input.maxPrice)}`);
  } else if (input.maxPrice.trim()) {
    parts.push(`<${formatCompactPriceLabel(input.maxPrice)}`);
  } else if (input.minPrice.trim()) {
    parts.push(`>${formatCompactPriceLabel(input.minPrice)}`);
  }
  if (input.condition !== 'Semua') {
    parts.push(input.condition);
  }
  if (input.city !== 'Semua Kota') {
    parts.push(input.city);
  }
  if (input.onlyAvailable) {
    parts.push('Tersedia');
  }
  if (input.isFollowingOnly) {
    parts.push('Diikuti');
  }
  if (input.sortBy !== 'baru') {
    parts.push(
      input.sortBy === 'murah'
        ? 'Termurah'
        : input.sortBy === 'mahal'
        ? 'Termahal'
        : 'Terlama'
    );
  }
  return parts.join(' · ') || 'Semua Produk';
}

import { 
  subscribeToLiveProducts, 
  refreshLiveProducts,
  saveProductToFirestore, 
  toggleProductActiveStatus, 
  deleteProductFromFirestore, 
  updateProductListingInFirestore,
  toggleProductLikesTransaction,
  syncSellerProfileToProductsInFirestore,
  getDeletedProductIds,
  getLocalProducts,
} from './services/productService';
import {
  createOrderAndDecrementStockTransaction,
  cancelOrderAndRestoreStockTransaction,
  updateOrderInFirestore,
  subscribeToLiveOrders,
  createNotificationInFirestore,
  markNotificationReadInFirestore,
  subscribeToLiveNotifications,
  resolveSellerIdentity,
  resolveBuyerIdentity,
  isOrderForBuyer,
  isOrderForSeller,
  isNotificationForUser,
  getLocalSharedOrders,
  getLocalSharedNotifications,
} from './services/orderService';

import {
  subscribeToLiveConversations,
  getUnreadCountForUser,
  getRoleInConversation,
  getLocalMessagesMap,
  buildConversationId,
  saveConversationInFirestore,
  updateConversationInFirestore,
  sendChatMessageInFirestore,
  clearChatSession,
  checkChatSessionStatus,
  establishFirebaseChatSession,
} from './services/chatService';
import { GOOGLE_REDIRECT_PENDING_KEY } from './lib/firebase';
import {
  createReviewInFirestore,
  getLocalReviews,
  incrementReviewHelpfulTransaction,
  subscribeToLiveReviews,
} from './services/reviewService';
import { subscribeToAllUsers } from './services/adminService';
import { subscribeToAllPresences, updateUserPresence } from './services/presenceService';
import { subscribeToLoginLogs } from './services/telemetryService';
import { subscribeToUserReports } from './services/reportService';
import type { ReportTarget } from './components/ReportModal';

import { Navbar } from './components/Navbar';
import {
  CatalogFilterBar,
  CatalogCondition,
  CatalogSortBy,
  SavedSearchPreset,
} from './components/CatalogFilterBar';
import { ProductCard } from './components/ProductCard';
import { MobileNav } from './components/MobileNav';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ProfilePage } from './components/ProfilePage';
import { useConfirm } from './components/ConfirmDialogContext';
import type { SellerTabId } from './components/SellerStudio/SellerHeader';
import { lazyWithRetry } from './utils/lazyWithRetry';
import { isFirestoreQuotaExhausted } from './utils/firestoreGuard';
const UserAuthModal = lazyWithRetry(() =>
  import('./components/UserAuthModal').then((m) => ({ default: m.UserAuthModal }))
);

const ProductDetailModal = lazyWithRetry(() =>
  import('./components/ProductDetailModal').then((m) => ({ default: m.ProductDetailModal }))
);
const OrdersModal = lazyWithRetry(() =>
  import('./components/OrdersModal').then((m) => ({ default: m.OrdersModal }))
);
const ChatModal = lazyWithRetry(() =>
  import('./components/ChatModal').then((m) => ({ default: m.ChatModal }))
);
const SellerDirectoryModal = lazyWithRetry(() =>
  import('./components/SellerDirectoryModal').then((m) => ({ default: m.SellerDirectoryModal }))
);
const FollowersModal = lazyWithRetry(() =>
  import('./components/FollowersModal').then((m) => ({ default: m.FollowersModal }))
);
const SellerHeader = lazyWithRetry(() =>
  import('./components/SellerStudio/SellerHeader').then((m) => ({ default: m.SellerHeader }))
);
const InventoryManager = lazyWithRetry(() =>
  import('./components/SellerStudio/InventoryManager').then((m) => ({ default: m.InventoryManager }))
);
const SellerOrdersPanel = lazyWithRetry(() =>
  import('./components/SellerStudio/SellerOrdersPanel').then((m) => ({ default: m.SellerOrdersPanel }))
);

const PostOrderReviewModal = lazyWithRetry(() =>
  import('./components/PostOrderReviewModal').then((m) => ({ default: m.PostOrderReviewModal }))
);
const ReportModal = lazyWithRetry(() =>
  import('./components/ReportModal').then((m) => ({ default: m.ReportModal }))
);
const ProfileSettingsModal = lazyWithRetry(() =>
  import('./components/ProfileSettingsModal').then((m) => ({ default: m.ProfileSettingsModal }))
);
const SuperadminPanel = lazyWithRetry(() =>
  import('./components/Admin/SuperadminPanel').then((m) => ({ default: m.SuperadminPanel }))
);
const SavedBookmarksModal = lazyWithRetry(() =>
  import('./components/SavedBookmarksModal').then((m) => ({ default: m.SavedBookmarksModal }))
);

export default function App() {
  const confirm = useConfirm();
  // Current user account & profile state from Database
  const [currentUserAccount, setCurrentUserAccountState] = useState<UserAccount | null>(() => {
    return getCurrentUserAccount();
  });

  const [userProfile, setUserProfile] = useState<UserProfile>(() => {
    return userAccountToProfile(currentUserAccount);
  });

  // App View State: 'shopper', 'seller', or 'profile'
  const [activeMode, setActiveMode] = useState<'shopper' | 'seller' | 'profile'>('shopper');
  const [activeSellerTab, setActiveSellerTab] = useState<SellerTabId>('sell');
  const [pendingEditProductId, setPendingEditProductId] = useState<string | null>(null);
  const [pendingAuthIntent, setPendingAuthIntent] = useState<PendingAuthIntent | null>(null);

  // Core Data Stores
  const [products, setProducts] = useState<Product[]>(() => getLocalProducts());

  const [reviews, setReviews] = useState<Review[]>(() => getLocalReviews());

  // Superadmin session is strictly memory-only (no persistent token in localStorage)
  const [adminSession, setAdminSession] = useState<{
    token: string;
    expiresAt: number;
    name: string;
  } | null>(null);

  const [isInitialProductsLoading, setIsInitialProductsLoading] = useState<boolean>(() => {
    return getLocalProducts().length === 0;
  });

  useEffect(() => {
    try {
      localStorage.removeItem('nura_admin_session');
    } catch {}
  }, []);

  const handleSetAdminSession = (sess: { token: string; expiresAt: number; name: string; } | null) => {
    setAdminSession(sess);
    try {
      localStorage.removeItem('nura_admin_session');
    } catch {}
  };
  const [allUsersList, setAllUsersList] = useState<UserAccount[]>(() => getAllUsersFromDb());
  const [loginLogs, setLoginLogs] = useState<LoginLogEntry[]>([]);
  const [userReports, setUserReports] = useState<UserReport[]>([]);
  const [presenceMap, setPresenceMap] = useState<Record<string, UserPresence>>({});
  const [postOrderReviewTarget, setPostOrderReviewTarget] = useState<Order | null>(null);
  const [postOrderReviewInitialProductId, setPostOrderReviewInitialProductId] = useState<string | null>(null);
  const [lastPostOrderReview, setLastPostOrderReview] = useState<{
    order: Order;
    initialProductId: string | null;
  } | null>(null);
  const [reportTarget, setReportTarget] = useState<ReportTarget | null>(null);
  const [lastReportTarget, setLastReportTarget] = useState<ReportTarget | null>(null);
  useEffect(() => {
    if (postOrderReviewTarget) {
      setLastPostOrderReview({
        order: postOrderReviewTarget,
        initialProductId: postOrderReviewInitialProductId,
      });
    }
  }, [postOrderReviewTarget, postOrderReviewInitialProductId]);
  useEffect(() => {
    if (reportTarget) {
      setLastReportTarget(reportTarget);
    }
  }, [reportTarget]);

  const [allLiveOrders, setAllLiveOrders] = useState<Order[]>(() => getLocalSharedOrders());
  const [allLiveNotifications, setAllLiveNotifications] = useState<NotificationItem[]>(() =>
    getLocalSharedNotifications()
  );
  const [sessionNotifications, setSessionNotifications] = useState<NotificationItem[]>([]);
  const isOnline = useOnlineStatus();
  const [readNotificationIds, setReadNotificationIds] = useState<string[]>(() =>
    safeReadStorageArray<string>(
      'aroos_read_notifications_v1',
      (id): id is string => typeof id === 'string'
    )
  );

  const buyerOrders = useMemo(() => {
    if (!userProfile.isRegistered) return [];
    const matched = allLiveOrders.filter((o) => isOrderForBuyer(o, userProfile));
    if (userProfile.id === 'usr-buyer-001') {
      const existingIds = new Set(matched.map((o) => o.id));
      const demo = INITIAL_ORDERS.filter((o) => !existingIds.has(o.id));
      return [...matched, ...demo];
    }
    return matched;
  }, [allLiveOrders, userProfile]);

  const { purchasedProductIds, pendingPurchaseProductIds } = useMemo(() => {
    const completed = new Set<string>();
    const pending = new Set<string>();
    if (!userProfile.isRegistered) {
      return { purchasedProductIds: completed, pendingPurchaseProductIds: pending };
    }
    buyerOrders.forEach((order) => {
      const itemIds = (order.items || []).map((item) => item.productId).filter(Boolean);
      if (order.orderStatus === 'selesai') {
        itemIds.forEach((id) => completed.add(id));
      } else if (order.orderStatus !== 'dibatalkan') {
        itemIds.forEach((id) => pending.add(id));
      }
    });
    completed.forEach((id) => pending.delete(id));
    return { purchasedProductIds: completed, pendingPurchaseProductIds: pending };
  }, [buyerOrders, userProfile.isRegistered]);

  const sellerIncomingOrders = useMemo(() => {
    if (!userProfile.isRegistered) return [];
    const matched = allLiveOrders.filter((o) => isOrderForSeller(o, userProfile));
    if (userProfile.id === 'usr-seller-001') {
      const existingIds = new Set(matched.map((o) => o.id));
      const demo = INITIAL_ORDERS.filter((o) => !existingIds.has(o.id));
      return [...matched, ...demo];
    }
    return matched;
  }, [allLiveOrders, userProfile]);

  const notifications = useMemo(() => {
    if (!userProfile.isRegistered) return [];
    const targetedLive = allLiveNotifications.filter((n) =>
      isNotificationForUser(n, userProfile)
    );
    const demoNotifs = DEMO_USER_IDS.has(userProfile.id || '') ? INITIAL_NOTIFICATIONS : [];
    const readIdSet = new Set(readNotificationIds);
    const combinedMap = new Map<string, NotificationItem>();

    [...sessionNotifications, ...targetedLive, ...demoNotifs].forEach((item) => {
      if (item && item.id && !combinedMap.has(item.id)) {
        combinedMap.set(item.id, {
          ...item,
          read: Boolean(item.read) || readIdSet.has(item.id),
        });
      }
    });

    return Array.from(combinedMap.values()).sort((a, b) => {
      const ta = a.createdAtIso || a.id;
      const tb = b.createdAtIso || b.id;
      return tb.localeCompare(ta);
    });
  }, [allLiveNotifications, sessionNotifications, readNotificationIds, userProfile]);

  // Shopper Interaction States
  const [selectedCategory, setSelectedCategory] = useState<'Semua' | Product['category']>('Semua');
  const [selectedSubCategory, setSelectedSubCategory] = useState<string>('Semua');
  const [selectedSizes, setSelectedSizes] = useState<string[]>([]);
  const [selectedGender, setSelectedGender] = useState<'Semua' | ProductGender>('Semua');
  const [minPrice, setMinPrice] = useState<string>('');
  const [maxPrice, setMaxPrice] = useState<string>('');
  const [selectedCondition, setSelectedCondition] = useState<CatalogCondition>('Semua');
  const [selectedCity, setSelectedCity] = useState<string>('Semua Kota');
  const [catalogSearch, setCatalogSearch] = useState<string>('');
  const [onlyAvailable, setOnlyAvailable] = useState<boolean>(false);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [sortBy, setSortBy] = useState<'baru' | 'murah' | 'mahal' | 'lama'>('baru');
  const [visibleCatalogLimit, setVisibleCatalogLimit] = useState<number>(CATALOG_PAGE_SIZE);
  const [recentSearches, setRecentSearches] = useState<string[]>(() =>
    loadRecentSearches(currentUserAccount?.id)
  );
  const [savedSearches, setSavedSearches] = useState<SavedSearchPreset[]>(() => {
    if (!currentUserAccount?.id) return [];
    const remote = currentUserAccount.buyerProfile?.savedSearches;
    return Array.isArray(remote) ? remote : loadSavedSearchPresets(currentUserAccount.id);
  });
  const [remindedOrderIds, setRemindedOrderIds] = useState<string[]>([]);

  // Helpful Votes State
  const [helpfulVotedIds, setHelpfulVotedIds] = useState<string[]>(() =>
    loadHelpfulVotedIds(currentUserAccount?.id)
  );

  // Wishlist State with per-account LocalStorage + Firestore Persistence
  const [wishlistIds, setWishlistIds] = useState<string[]>(() => {
    const remote = currentUserAccount?.buyerProfile?.wishlistIds;
    return Array.isArray(remote) ? remote : loadAccountWishlist(currentUserAccount?.id);
  });
  const [isWishlistOnly, setIsWishlistOnly] = useState<boolean>(false);

  // Social Follow & Recently Viewed States
  const [followingStores, setFollowingStores] = useState<string[]>(() => {
    const remote = currentUserAccount?.buyerProfile?.followingStores;
    const raw = Array.isArray(remote) ? remote : loadFollowingStores(currentUserAccount?.id);
    return raw.filter((k) => typeof k === 'string' && !k.toLowerCase().includes('lapakterdaftar'));
  });
  const [isFollowingOnly, setIsFollowingOnly] = useState<boolean>(false);
  const [recentlyViewedIds, setRecentlyViewedIds] = useState<string[]>(() => {
    const remote = currentUserAccount?.buyerProfile?.recentlyViewedIds;
    return Array.isArray(remote) ? remote : loadRecentlyViewedIds(currentUserAccount?.id);
  });
  const currentUserAccountRef = useRef<UserAccount | null>(currentUserAccount);
  useEffect(() => {
    currentUserAccountRef.current = currentUserAccount;
  }, [currentUserAccount]);
  const [isCatalogSearchFocused, setIsCatalogSearchFocused] = useState<boolean>(false);
  const [isBookmarksModalOpen, setIsBookmarksModalOpen] = useState<boolean>(false);
  const [hasMountedBookmarks, setHasMountedBookmarks] = useState<boolean>(false);
  useEffect(() => {
    if (isBookmarksModalOpen) setHasMountedBookmarks(true);
  }, [isBookmarksModalOpen]);
  const catalogSearchBoxRef = useRef<HTMLDivElement | null>(null);
  const recentlyViewedSectionRef = useRef<HTMLDivElement | null>(null);
  const handledDeepLinkRef = useRef<boolean>(false);

  const pushRecentSearch = (rawTerm: string) => {
    const clean = rawTerm.trim();
    if (clean.length < 2) return;
    setRecentSearches((prev) => {
      const next = [
        clean,
        ...prev.filter((item) => item.toLowerCase() !== clean.toLowerCase()),
      ].slice(0, 5);
      saveRecentSearches(currentUserAccountRef.current?.id, next);
      return next;
    });
  };

  const removeRecentSearch = (term: string) => {
    setRecentSearches((prev) => {
      const next = prev.filter((item) => item.toLowerCase() !== term.toLowerCase());
      saveRecentSearches(currentUserAccountRef.current?.id, next);
      return next;
    });
  };

  const clearRecentSearches = () => {
    setRecentSearches([]);
    saveRecentSearches(currentUserAccountRef.current?.id, []);
  };

  const currentSearchSignature = useMemo(
    () =>
      getSearchPresetSignature({
        query: catalogSearch,
        category: selectedCategory,
        subCategory: selectedSubCategory,
        sizes: selectedSizes,
        gender: selectedGender,
        minPrice,
        maxPrice,
        condition: selectedCondition,
        city: selectedCity,
        onlyAvailable,
        isFollowingOnly,
        sortBy,
      }),
    [
      catalogSearch,
      selectedCategory,
      selectedSubCategory,
      selectedSizes,
      selectedGender,
      minPrice,
      maxPrice,
      selectedCondition,
      selectedCity,
      onlyAvailable,
      isFollowingOnly,
      sortBy,
    ]
  );

  const activeSavedSearchPreset = useMemo(
    () =>
      userProfile.isRegistered
        ? savedSearches.find(
            (preset) => getSearchPresetSignature(preset) === currentSearchSignature
          ) || null
        : null,
    [userProfile.isRegistered, savedSearches, currentSearchSignature]
  );

  const hasSaveableCriteria = Boolean(
    catalogSearch.trim() ||
      selectedCategory !== 'Semua' ||
      (selectedSubCategory && selectedSubCategory !== 'Semua') ||
      selectedSizes.length > 0 ||
      selectedGender !== 'Semua' ||
      minPrice.trim() ||
      maxPrice.trim() ||
      selectedCondition !== 'Semua' ||
      selectedCity !== 'Semua Kota' ||
      onlyAvailable ||
      isFollowingOnly ||
      sortBy !== 'baru'
  );

  const currentSearchLabel = useMemo(
    () =>
      buildSavedSearchLabel({
        query: catalogSearch,
        category: selectedCategory,
        subCategory: selectedSubCategory,
        sizes: selectedSizes,
        gender: selectedGender,
        minPrice,
        maxPrice,
        condition: selectedCondition,
        city: selectedCity,
        onlyAvailable,
        isFollowingOnly,
        sortBy,
      }),
    [
      catalogSearch,
      selectedCategory,
      selectedSubCategory,
      selectedSizes,
      selectedGender,
      minPrice,
      maxPrice,
      selectedCondition,
      selectedCity,
      onlyAvailable,
      isFollowingOnly,
      sortBy,
    ]
  );

  const handleToggleSaveSearch = async () => {
    const accountId = currentUserAccountRef.current?.id;
    if (!userProfile.isRegistered || !accountId) {
      openAuthModal('login');
      triggerToast(
        'Masuk untuk Menyimpan',
        'Silakan masuk akun terlebih dahulu untuk menyimpan kata kunci & filter pencarian.',
        'system'
      );
      return;
    }

    if (!hasSaveableCriteria) {
      setIsBookmarksModalOpen(true);
      return;
    }

    if (activeSavedSearchPreset) {
      setIsBookmarksModalOpen(true);
      return;
    }

    const label = currentSearchLabel.slice(0, 200);

    const ok = await confirm({
      title: 'Simpan Bookmark Pencarian',
      message: `Simpan pencarian "${label}" beserta filternya ke bookmark?`,
      confirmLabel: 'Simpan',
    });
    if (!ok) return;

    const newPreset: SavedSearchPreset = {
      id: `saved-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      label,
      query: catalogSearch.trim().slice(0, 120),
      category: selectedCategory,
      subCategory: selectedSubCategory || 'Semua',
      sizes: [...selectedSizes],
      gender: selectedGender,
      minPrice: minPrice.trim().slice(0, 30),
      maxPrice: maxPrice.trim().slice(0, 30),
      condition: selectedCondition,
      city: selectedCity || 'Semua Kota',
      onlyAvailable,
      isFollowingOnly,
      sortBy,
      savedAt: new Date().toISOString(),
    };

    const prevSaved = savedSearches;
    const next = [
      newPreset,
      ...prevSaved.filter((item) => getSearchPresetSignature(item) !== currentSearchSignature),
    ].slice(0, 8);
    setSavedSearches(next);
    saveSavedSearchPresets(accountId, next);

    try {
      await persistBuyerSocialFields({ savedSearches: next });
      triggerToast('Bookmark Disimpan', `"${label}" tersimpan dan siap dipakai kapan saja.`, 'system');
    } catch (err) {
      setSavedSearches(prevSaved);
      saveSavedSearchPresets(accountId, prevSaved);
      triggerToast(
        'Gagal Menyimpan Bookmark',
        err instanceof Error ? err.message : 'Gagal menyinkronkan bookmark ke server.',
        'system',
        false
      );
    }
  };

  const handleApplySavedSearch = (preset: SavedSearchPreset) => {
    const cleanQuery = (preset.query || '').trim();
    setCatalogSearch(cleanQuery);
    setSelectedCategory(preset.category || 'Semua');
    setSelectedSubCategory(preset.subCategory || 'Semua');
    setSelectedSizes(Array.isArray(preset.sizes) ? preset.sizes : []);
    setSelectedGender(preset.gender || 'Semua');
    setMinPrice(preset.minPrice || '');
    setMaxPrice(preset.maxPrice || '');
    setSelectedCondition(preset.condition || 'Semua');
    setSelectedCity(preset.city || 'Semua Kota');
    setOnlyAvailable(Boolean(preset.onlyAvailable));
    setIsFollowingOnly(Boolean(preset.isFollowingOnly && userProfile.isRegistered));
    setSortBy(preset.sortBy || 'baru');
    setIsWishlistOnly(false);
    setVisibleCatalogLimit(CATALOG_PAGE_SIZE);
    setIsCatalogSearchFocused(false);
    setIsBookmarksModalOpen(false);
    if (cleanQuery.length >= 2) {
      pushRecentSearch(cleanQuery);
    }
    triggerToast(
      'Pencarian Diterapkan',
      `Menampilkan hasil untuk "${preset.label}".`,
      'system',
      false
    );
  };

  const handleDeleteSavedSearch = async (preset: SavedSearchPreset) => {
    const accountId = currentUserAccountRef.current?.id;
    if (!userProfile.isRegistered || !accountId) return;
    const ok = await confirm({
      title: 'Hapus Bookmark',
      message: `Hapus "${preset.label}" dari daftar bookmark pencarian?`,
      confirmLabel: 'Hapus',
      tone: 'danger',
    });
    if (!ok) return;

    const prevSaved = savedSearches;
    const next = prevSaved.filter((item) => item.id !== preset.id);
    setSavedSearches(next);
    saveSavedSearchPresets(accountId, next);

    try {
      await persistBuyerSocialFields({ savedSearches: next });
      triggerToast('Bookmark Dihapus', 'Bookmark pencarian berhasil dihapus.', 'system');
    } catch (err) {
      setSavedSearches(prevSaved);
      saveSavedSearchPresets(accountId, prevSaved);
      triggerToast(
        'Gagal Menghapus Bookmark',
        err instanceof Error ? err.message : 'Gagal menyinkronkan bookmark ke server.',
        'system',
        false
      );
    }
  };

  useEffect(() => {
    if (!isCatalogSearchFocused) return;
    const handlePointerDownOutside = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (
        catalogSearchBoxRef.current?.contains(target) ||
        recentlyViewedSectionRef.current?.contains(target)
      ) {
        return;
      }
      setIsCatalogSearchFocused(false);
    };
    document.addEventListener('pointerdown', handlePointerDownOutside);
    return () => document.removeEventListener('pointerdown', handlePointerDownOutside);
  }, [isCatalogSearchFocused]);

  useEffect(() => {
    const key = getWishlistStorageKey(currentUserAccount?.id);
    if (!key) return;
    safeWriteStorageJson(key, wishlistIds);
  }, [wishlistIds, currentUserAccount?.id]);

  useEffect(() => {
    safeWriteStorageJson(getHelpfulStorageKey(currentUserAccount?.id), helpfulVotedIds);
  }, [helpfulVotedIds, currentUserAccount?.id]);

  useEffect(() => {
    if (!currentUserAccount?.id) return;
    saveFollowingStores(currentUserAccount.id, followingStores);
  }, [followingStores, currentUserAccount?.id]);

  useEffect(() => {
    saveRecentlyViewedIds(currentUserAccount?.id, recentlyViewedIds);
  }, [recentlyViewedIds, currentUserAccount?.id]);

  // Reset pagination whenever filters or search criteria change
  useEffect(() => {
    setVisibleCatalogLimit(CATALOG_PAGE_SIZE);
  }, [
    selectedCategory,
    selectedSubCategory,
    selectedSizes,
    selectedGender,
    minPrice,
    maxPrice,
    selectedCondition,
    selectedCity,
    catalogSearch,
    onlyAvailable,
    sortBy,
    isWishlistOnly,
    isFollowingOnly,
  ]);

  // Modals & Full-Page Storefront Target
  const [isOrdersOpen, setIsOrdersOpen] = useState<boolean>(false);
  const [hasMountedOrders, setHasMountedOrders] = useState<boolean>(false);
  const [isUserAuthOpen, setIsUserAuthOpen] = useState<boolean>(false);
  const [hasMountedUserAuth, setHasMountedUserAuth] = useState<boolean>(false);
  const [isProfileSettingsOpen, setIsProfileSettingsOpen] = useState<boolean>(false);
  const [hasMountedProfileSettings, setHasMountedProfileSettings] = useState<boolean>(false);
  const [isSellerDirectoryOpen, setIsSellerDirectoryOpen] = useState<boolean>(false);
  const [hasMountedSellerDirectory, setHasMountedSellerDirectory] = useState<boolean>(false);
  const [selectedStoreTarget, setSelectedStoreTarget] = useState<{
    brandName: string;
    sellerId?: string;
  } | null>(null);
  const [followersModal, setFollowersModal] = useState<{
    brandName: string;
    sellerId?: string;
    tab: 'followers' | 'following';
  } | null>(null);
  const [lastFollowersModal, setLastFollowersModal] = useState<{
    brandName: string;
    sellerId?: string;
    tab: 'followers' | 'following';
  } | null>(null);
  useEffect(() => {
    if (isOrdersOpen) setHasMountedOrders(true);
  }, [isOrdersOpen]);
  useEffect(() => {
    if (isUserAuthOpen) setHasMountedUserAuth(true);
  }, [isUserAuthOpen]);
  useEffect(() => {
    if (isProfileSettingsOpen) setHasMountedProfileSettings(true);
  }, [isProfileSettingsOpen]);
  useEffect(() => {
    if (isSellerDirectoryOpen) setHasMountedSellerDirectory(true);
  }, [isSellerDirectoryOpen]);
  useEffect(() => {
    if (followersModal) setLastFollowersModal(followersModal);
  }, [followersModal]);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');

  // Live Chat States
  const [isChatOpen, setIsChatOpen] = useState<boolean>(false);
  const isChatOpenRef = useRef<boolean>(false);
  useEffect(() => {
    isChatOpenRef.current = isChatOpen;
  }, [isChatOpen]);
  useEffect(() => {
    return initChatSoundUnlock();
  }, []);

  const [chatConvId, setChatConvId] = useState<string | null>(null);
  const [chatStoreName, setChatStoreName] = useState<string>('');
  const [chatSellerId, setChatSellerId] = useState<string>('');
  const [chatProductContext, setChatProductContext] = useState<ChatProductContext | null>(null);
  const [unreadChatCount, setUnreadChatCount] = useState<number>(0);
  const [liveConversations, setLiveConversations] = useState<ChatConversation[]>([]);

  const requireAuth = (intent: PendingAuthIntent): boolean => {
    if (userProfile.isRegistered) return true;
    setPendingAuthIntent(intent);
    openAuthModal('login');
    return false;
  };

  const [chatOpenOffer, setChatOpenOffer] = useState(false);

  const handleOpenChatWithStore = (
    storeName?: string,
    productContext?: ChatProductContext,
    targetSellerId?: string,
    options?: { openOffer?: boolean }
  ) => {
    if (
      !requireAuth({
        type: 'chat',
        storeName: storeName || '',
        productContext,
        sellerId: targetSellerId,
        openOffer: options?.openOffer,
      })
    ) {
      return;
    }

    if (productContext) {
      const targetProd = products.find(p => p.id === productContext.id);
      if (
        (targetProd && isProductOwnedByUser(targetProd, userProfile)) ||
        isStoreOwnedByUser(productContext.brand, productContext.sellerId, userProfile)
      ) {
        triggerToast('Listing Milik Anda', 'Anda tidak dapat mengirim pesan ke listing milik Anda sendiri.', 'system');
        return;
      }
    } else if ((storeName || targetSellerId) && isStoreOwnedByUser(storeName, targetSellerId, userProfile)) {
      triggerToast('Toko Milik Anda', 'Anda sedang melihat etalase toko Anda sendiri.', 'system');
      return;
    }

    setSelectedProduct(null);
    setIsOrdersOpen(false);
    setIsSellerDirectoryOpen(false);
    setFollowersModal(null);
    syncUrlParams({ item: null });
    setChatConvId(null);
    setChatStoreName(storeName || '');
    setChatSellerId(targetSellerId || productContext?.sellerId || '');
    setChatProductContext(productContext || null);
    setChatOpenOffer(Boolean(options?.openOffer));
    setIsChatOpen(true);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  // Real-time Toast State
  const [activeToast, setActiveToast] = useState<{
    id: string;
    title: string;
    message: string;
    type: 'order' | 'low_stock' | 'social_sync' | 'system' | 'chat';
    onClick?: () => void;
  } | null>(null);

  // Sync products to localStorage (debounced to keep typing/transitions smooth on mobile)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      safeWriteStorageJson('nura_products', products);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [products]);

  // Sync reviews to localStorage (debounced)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      safeWriteStorageJson('nura_reviews', reviews);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [reviews]);

  const isAdminActive = Boolean(adminSession);

  // Real-time Cloud Firestore subscription for active seller catalogs & reviews
  useEffect(() => {
    const unsubProducts = subscribeToLiveProducts(
      (liveList) => {
        setIsInitialProductsLoading(false);
        setProducts((prev) => {
          const prevKeys = prev
            .map(
              (p) =>
                `${p.id}:${p.price}:${p.listingStatus}:${p.isActive !== false}:${p.images?.length || 0}:${p.image?.length || 0}:${p.updatedAt || ''}`
            )
            .join('|');
          const nextKeys = liveList
            .map(
              (p) =>
                `${p.id}:${p.price}:${p.listingStatus}:${p.isActive !== false}:${p.images?.length || 0}:${p.image?.length || 0}:${p.updatedAt || ''}`
            )
            .join('|');
          if (prevKeys === nextKeys) {
            return prev;
          }
          return liveList;
        });
      },
      () => {
        setIsInitialProductsLoading(false);
      }
    );
    const unsubReviews = subscribeToLiveReviews((liveReviews) => {
      setReviews(liveReviews);
    });
    return () => {
      unsubProducts();
      unsubReviews();
    };
  }, []);

  // Subscribe to public storefront profiles for shoppers, or full user records only for active Superadmin
  useEffect(() => {
    const unsubUsers = subscribeToAllUsers(
      (liveUsers) => {
        setAllUsersList(liveUsers);
      },
      { includePrivatePii: isAdminActive }
    );
    return () => unsubUsers();
  }, [isAdminActive]);

  const handleAuthSuccessRef = useRef<(account: UserAccount) => void>(() => {});

  // Enforce blocked/banned/deleted user restriction in real time
  useEffect(() => {
    if (!currentUserAccount?.id) return;
    const unsubscribe = subscribeToCurrentUserAccount(
      currentUserAccount.id,
      (remoteAccount, meta) => {
        if (!remoteAccount) {
          if (!isFirestoreQuotaExhausted() && meta && !meta.exists && !meta.fromCache) {
            handleLogout();
            triggerToast(
              'Sesi Akun Tidak Ditemukan',
              'Akun Anda belum tersinkron atau telah dihapus di server. Silakan masuk atau daftar ulang.',
              'system',
              false
            );
          }
          return;
        }
        if (remoteAccount.accountStatus === 'blocked' || remoteAccount.accountStatus === 'banned') {
          const prefix =
            remoteAccount.accountStatus === 'banned'
              ? 'Akun Anda telah dibanned permanen oleh admin.'
              : 'Akun Anda diblokir oleh admin.';
          const reason = remoteAccount.statusReason ? ` (${remoteAccount.statusReason})` : '';
          handleLogout();
          triggerToast('Akses Akun Dibatasi', `${prefix}${reason}`, 'system', false);
          return;
        }
        currentUserAccountRef.current = remoteAccount;
        setCurrentUserAccountState(remoteAccount);
        setCurrentUserAccount(remoteAccount);
        setUserProfile(userAccountToProfile(remoteAccount));

        if (Array.isArray(remoteAccount.buyerProfile?.wishlistIds)) {
          const remoteW = remoteAccount.buyerProfile.wishlistIds;
          setWishlistIds((prev) =>
            prev.length === remoteW.length && prev.every((v, i) => v === remoteW[i]) ? prev : remoteW
          );
        }
        if (Array.isArray(remoteAccount.buyerProfile?.followingStores)) {
          const remoteF = remoteAccount.buyerProfile.followingStores;
          setFollowingStores((prev) =>
            prev.length === remoteF.length && prev.every((v, i) => v === remoteF[i]) ? prev : remoteF
          );
        }
        if (Array.isArray(remoteAccount.buyerProfile?.recentlyViewedIds)) {
          const remoteR = remoteAccount.buyerProfile.recentlyViewedIds;
          setRecentlyViewedIds((prev) =>
            prev.length === remoteR.length && prev.every((v, i) => v === remoteR[i]) ? prev : remoteR
          );
        }
        if (Array.isArray(remoteAccount.buyerProfile?.savedSearches)) {
          const remoteS = remoteAccount.buyerProfile.savedSearches;
          saveSavedSearchPresets(remoteAccount.id, remoteS);
          setSavedSearches((prev) =>
            prev.length === remoteS.length &&
            prev.every((v, i) => v.id === remoteS[i]?.id && v.savedAt === remoteS[i]?.savedAt)
              ? prev
              : remoteS
          );
        }
      }
    );
    return () => unsubscribe();
  }, [currentUserAccount?.id]);

  // Live User Presence heartbeat (throttled & delayed so reloads don't spike writes)
  useEffect(() => {
    const uid = userProfile.isRegistered ? userProfile.id : undefined;
    if (!uid) return;

    const initialTimerId = window.setTimeout(() => {
      if (document.visibilityState === 'visible') {
        void updateUserPresence(uid, true).catch(() => {});
      }
    }, 3000);

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void updateUserPresence(uid, true).catch(() => {});
      }
    }, 600_000);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void updateUserPresence(uid, true).catch(() => {});
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.clearTimeout(initialTimerId);
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [userProfile.isRegistered, userProfile.id]);

  // Subscribe to Superadmin logs, reports & live presences only when admin session is active
  useEffect(() => {
    if (!adminSession) return;
    const unsubLogs = subscribeToLoginLogs(setLoginLogs);
    const unsubReports = subscribeToUserReports(setUserReports);
    const unsubPres = subscribeToAllPresences(setPresenceMap);
    return () => {
      unsubLogs();
      unsubReports();
      unsubPres();
    };
  }, [adminSession]);

  const userProfileRef = useRef(userProfile);
  useEffect(() => {
    userProfileRef.current = userProfile;
  }, [userProfile]);

  // Real-time conversation & unread chat count listener (stable primitive deps prevent re-subscribing)
  useEffect(() => {
    const activeProfile = userProfileRef.current;
    if (!activeProfile.isRegistered) {
      setUnreadChatCount(0);
      setLiveConversations([]);
      return;
    }

    void checkChatSessionStatus().then(async (ok) => {
      if (!ok) {
        const { getCurrentFirebaseUser } = await import('./lib/firebaseAuth');
        if (getCurrentFirebaseUser()) {
          void establishFirebaseChatSession({
            name: activeProfile.name,
            brandName: activeProfile.brandName,
          });
        }
      }
    });

    const computeTotalUnread = (convs: typeof INITIAL_CHAT_CONVERSATIONS, profileSnap: UserProfile) => {
      const localMsgs = getLocalMessagesMap();
      return convs.reduce((sum, conv) => {
        const baseUnread = getUnreadCountForUser(conv, profileSnap);
        const role = getRoleInConversation(conv, profileSnap);
        const msgs = localMsgs[conv.id];
        if (!msgs || msgs.length === 0) return sum + baseUnread;
        const unreadIncoming = msgs.filter((m) => {
          const isOwn =
            m.senderId && profileSnap.id
              ? m.senderId === profileSnap.id
              : role === 'seller'
                ? m.sender === 'store'
                : m.sender === 'user';
          return !isOwn && m.isRead !== true;
        }).length;
        return sum + Math.max(baseUnread, unreadIncoming);
      }, 0);
    };

    let hasInitialSnapshot = false;
    let prevConvSnapshots: Record<
      string,
      { unread: number; updatedAt: string; lastMessage: string }
    > = {};

    const unsubscribe = subscribeToLiveConversations(activeProfile, (convs) => {
      const latestProfile = userProfileRef.current;
      let merged = convs;
      if (latestProfile.id === 'usr-buyer-001') {
        const existingIds = new Set(convs.map((c) => c.id));
        const hiddenIds = new Set<string>();
        convs.forEach((c) => {
          if (Array.isArray(c.hiddenBy) && c.hiddenBy.includes('usr-buyer-001')) {
            hiddenIds.add(c.id);
          }
        });
        const demoSeed = INITIAL_CHAT_CONVERSATIONS.map((c) => ({
          ...c,
          buyerId: 'usr-buyer-001',
          buyerName: 'Anindya Putri',
          buyerUnreadCount: c.unreadCount,
          sellerUnreadCount: 0,
        }));
        merged = [
          ...convs,
          ...demoSeed.filter((c) => !existingIds.has(c.id) && !hiddenIds.has(c.id)),
        ];
      }

      const nextSnapshots: Record<
        string,
        { unread: number; updatedAt: string; lastMessage: string }
      > = {};
      let newlyIncomingConv: ChatConversation | null = null;

      merged.forEach((conv) => {
        const unread = getUnreadCountForUser(conv, latestProfile);
        const updatedAt = conv.updatedAtIso || conv.lastTimestamp || '';
        const lastMessage = conv.lastMessage || '';
        nextSnapshots[conv.id] = { unread, updatedAt, lastMessage };

        if (hasInitialSnapshot && unread > 0) {
          const prev = prevConvSnapshots[conv.id];
          const isNewMessage =
            !prev ||
            unread > prev.unread ||
            (updatedAt !== prev.updatedAt && lastMessage !== prev.lastMessage);
          if (isNewMessage && !newlyIncomingConv) {
            newlyIncomingConv = conv;
          }
        }
      });

      hasInitialSnapshot = true;
      prevConvSnapshots = nextSnapshots;

      setLiveConversations(merged);
      if (!isChatOpenRef.current) {
        setUnreadChatCount(computeTotalUnread(merged, latestProfile));
      }
    });

    return () => unsubscribe();
  }, [
    userProfile.isRegistered,
    userProfile.id,
    userProfile.brandName,
    userProfile.sellerProfile?.brandName,
    userProfile.name,
  ]);

  // Real-time Cloud Firestore subscriptions for orders & notifications (scoped to current user unless admin)
  useEffect(() => {
    if (!userProfile.isRegistered && !isAdminActive) {
      setAllLiveOrders([]);
      setAllLiveNotifications([]);
      return;
    }
    const brandNames = Array.from(
      new Set(
        [userProfile.brandName, userProfile.sellerProfile?.brandName, userProfile.name]
          .map((v) => (v || '').trim())
          .filter(Boolean)
      )
    );
    const scope = {
      isAdmin: isAdminActive,
      userId: userProfile.id,
      userEmail: userProfile.email,
      brandNames,
    };
    const unsubOrders = subscribeToLiveOrders((liveOrders) => {
      setAllLiveOrders(liveOrders);
    }, scope);

    let hasInitialNotifSnapshot = false;
    const seenNotifIds = new Set<string>();
    const unsubNotifs = subscribeToLiveNotifications((liveNotifs) => {
      setAllLiveNotifications(liveNotifs);
      const latestProfile = userProfileRef.current;
      const relevant = liveNotifs.filter((n) => isNotificationForUser(n, latestProfile));

      if (!hasInitialNotifSnapshot) {
        hasInitialNotifSnapshot = true;
        relevant.forEach((n) => seenNotifIds.add(n.id));
        return;
      }

      const freshUnread = relevant.find((n) => !n.read && !seenNotifIds.has(n.id));
      relevant.forEach((n) => seenNotifIds.add(n.id));

      if (freshUnread && (freshUnread.type === 'order' || (freshUnread.type === 'chat' && isChatOpenRef.current))) {
        void playGlassyBubblePopSound();
        triggerToast(freshUnread.title, freshUnread.message, freshUnread.type, false, () => {
          handleNavigateNotification(freshUnread);
        });
      }
    }, scope);
    return () => {
      unsubOrders();
      unsubNotifs();
    };
  }, [
    userProfile.isRegistered,
    userProfile.id,
    userProfile.email,
    userProfile.brandName,
    userProfile.sellerProfile?.brandName,
    userProfile.name,
    isAdminActive,
  ]);

  const persistBuyerSocialFields = async (patch: {
    wishlistIds?: string[];
    followingStores?: string[];
    recentlyViewedIds?: string[];
    savedSearches?: SavedSearchPreset[];
  }): Promise<UserAccount | null> => {
    const baseAccount = currentUserAccountRef.current;
    if (!baseAccount) return null;
    const nextAccount: UserAccount = {
      ...baseAccount,
      buyerProfile: {
        city: baseAccount.buyerProfile?.city || 'Jakarta',
        ...baseAccount.buyerProfile,
        ...patch,
      },
    };
    const saved = await saveUserToFirestore(nextAccount, {
      skipPublicProfileSync: !('followingStores' in patch),
    });
    currentUserAccountRef.current = saved;
    setCurrentUserAccountState(saved);
    setCurrentUserAccount(saved);
    setUserProfile(userAccountToProfile(saved));
    return saved;
  };

  // Handle successful unified account auth/registration
  const handleAuthSuccess = (account: UserAccount) => {
    const profile = userAccountToProfile(account);
    setSessionNotifications([]);

    const hasRemoteWishlist = Array.isArray(account.buyerProfile?.wishlistIds);
    const localWishlist = loadAccountWishlist(account.id);
    let nextWishlist = hasRemoteWishlist
      ? (account.buyerProfile?.wishlistIds || [])
      : localWishlist;
    let shouldSyncSocialToFirestore =
      (!hasRemoteWishlist && localWishlist.length > 0);
    let skippedOwnWishlist = false;
    if (pendingAuthIntent?.type === 'wishlist') {
      if (isProductOwnedByUser(pendingAuthIntent.product, profile)) {
        skippedOwnWishlist = true;
      } else {
        const pid = pendingAuthIntent.product.id;
        if (!nextWishlist.includes(pid)) {
          nextWishlist = [...nextWishlist, pid];
          shouldSyncSocialToFirestore = true;
          const currentLikes = Math.max(0, Number(pendingAuthIntent.product.likesCount) || 0);
          const nextLikes = currentLikes + 1;
          setProducts(prev =>
            prev.map(p => (p.id === pid ? { ...p, likesCount: nextLikes } : p))
          );
          void toggleProductLikesTransaction(pid, 1, currentLikes).then((serverLikes) => {
            setProducts(prev =>
              prev.map(p => (p.id === pid ? { ...p, likesCount: serverLikes } : p))
            );
          }).catch(() => {});
        }
      }
    }
    setWishlistIds(nextWishlist);

    const hasRemoteFollowing = Array.isArray(account.buyerProfile?.followingStores);
    const localFollowing = loadFollowingStores(account.id);
    let nextFollowing = hasRemoteFollowing
      ? (account.buyerProfile?.followingStores || [])
      : localFollowing;
    if (!hasRemoteFollowing && localFollowing.length > 0) {
      shouldSyncSocialToFirestore = true;
    }
    const intent = pendingAuthIntent;
    if (intent?.type === 'follow') {
      const targetKey = getStoreUniqueKey(intent.brandName, intent.sellerId);
      const isSelf = isStoreOwnedByUser(intent.brandName, intent.sellerId, profile);
      if (targetKey && !isSelf && !isStoreFollowed(nextFollowing, intent.brandName, intent.sellerId)) {
        nextFollowing = [...nextFollowing, targetKey];
        shouldSyncSocialToFirestore = true;
      }
    }
    setFollowingStores(nextFollowing);

    const remoteRecent = Array.isArray(account.buyerProfile?.recentlyViewedIds)
      ? account.buyerProfile.recentlyViewedIds
      : [];
    const accountRecent = remoteRecent.length > 0 ? remoteRecent : loadRecentlyViewedIds(account.id);
    const mergedRecent = Array.from(new Set([...recentlyViewedIds, ...accountRecent])).slice(0, 12);
    if (
      mergedRecent.length !== remoteRecent.length ||
      mergedRecent.some((v, idx) => v !== remoteRecent[idx])
    ) {
      shouldSyncSocialToFirestore = true;
    }
    setRecentlyViewedIds(mergedRecent);

    const hasRemoteSavedSearches = Array.isArray(account.buyerProfile?.savedSearches);
    const localSavedSearches = loadSavedSearchPresets(account.id);
    const nextSavedSearches = hasRemoteSavedSearches
      ? (account.buyerProfile?.savedSearches || [])
      : localSavedSearches;
    if (!hasRemoteSavedSearches && localSavedSearches.length > 0) {
      shouldSyncSocialToFirestore = true;
    }

    const syncedAccount: UserAccount = {
      ...account,
      buyerProfile: {
        city: account.buyerProfile?.city || 'Jakarta',
        ...account.buyerProfile,
        wishlistIds: nextWishlist,
        followingStores: nextFollowing,
        recentlyViewedIds: mergedRecent,
        savedSearches: nextSavedSearches,
      },
    };
    currentUserAccountRef.current = syncedAccount;
    setCurrentUserAccountState(syncedAccount);
    setCurrentUserAccount(syncedAccount);
    setUserProfile(userAccountToProfile(syncedAccount));

    if (shouldSyncSocialToFirestore && !isFirestoreQuotaExhausted()) {
      void saveUserToFirestore(syncedAccount)
        .then((saved) => {
          currentUserAccountRef.current = saved;
          setCurrentUserAccountState(saved);
          setCurrentUserAccount(saved);
          setUserProfile(userAccountToProfile(saved));
        })
        .catch((err) => {
          console.warn('Gagal menyinkronkan data sosial saat login:', err);
        });
    }

    setIsUserAuthOpen(false);
    setPendingAuthIntent(null);
    setHelpfulVotedIds(loadHelpfulVotedIds(account.id));
    setRecentSearches(loadRecentSearches(account.id));
    saveSavedSearchPresets(account.id, nextSavedSearches);
    setSavedSearches(nextSavedSearches);

    if (intent?.type === 'sell') {
      setSelectedStoreTarget(null);
      setActiveMode('seller');
      setActiveSellerTab('sell');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      triggerToast(
        'Siap Berjualan di AROOS',
        `Halo ${account.name}, Anda kini dapat langsung menambah dan mengelola listing.`,
        'system'
      );
    } else if (intent?.type === 'wishlist') {
      if (skippedOwnWishlist) {
        triggerToast('Listing Milik Anda', 'Anda tidak dapat menyimpan listing milik Anda sendiri ke Wishlist.', 'system');
      } else {
        triggerToast(
          'Disimpan ke Wishlist',
          `${intent.product.name} berhasil ditambahkan ke Wishlist Anda.`,
          'system'
        );
      }
    } else if (intent?.type === 'follow') {
      if (isStoreOwnedByUser(intent.brandName, intent.sellerId, profile)) {
        triggerToast('Lapak Milik Anda', 'Anda tidak dapat mengikuti lapak milik Anda sendiri.', 'system');
      } else {
        triggerToast('Berhasil Mengikuti', `Anda kini mengikuti ${intent.brandName}.`, 'system');
      }
    } else if (intent?.type === 'chat') {
      const targetProd = intent.productContext
        ? products.find(p => p.id === intent.productContext?.id)
        : null;
      const isOwn =
        (targetProd && isProductOwnedByUser(targetProd, profile)) ||
        isStoreOwnedByUser(
          intent.storeName,
          intent.productContext?.sellerId || intent.sellerId,
          profile
        );
      if (isOwn) {
        triggerToast('Listing Milik Anda', 'Anda tidak dapat mengirim pesan ke listing milik Anda sendiri.', 'system');
      } else {
        setSelectedProduct(null);
        setIsOrdersOpen(false);
        setIsSellerDirectoryOpen(false);
        setFollowersModal(null);
        syncUrlParams({ item: null });
        setChatConvId(null);
        setChatStoreName(intent.storeName);
        setChatSellerId(intent.productContext?.sellerId || intent.sellerId || '');
        setChatProductContext(intent.productContext || null);
        setChatOpenOffer(Boolean(intent.openOffer));
        setIsChatOpen(true);
        window.scrollTo({ top: 0, behavior: 'auto' });
      }
    } else if (intent?.type === 'review') {
      if (isProductOwnedByUser(intent.product, profile)) {
        triggerToast('Listing Milik Anda', 'Anda tidak dapat menulis ulasan pada produk Anda sendiri.', 'system');
      } else {
        handleSelectProduct(intent.product);
        triggerToast('Akun Aktif', `Selamat datang, ${account.name}.`, 'system');
      }
    } else if (intent?.type === 'store_review') {
      if (intent.storeTarget) {
        setSelectedStoreTarget(intent.storeTarget);
        setActiveMode('profile');
      }
      triggerToast('Akun Aktif', `Selamat datang, ${account.name}.`, 'system');
    } else {
      triggerToast(
        'Selamat Datang di AROOS',
        `Akun ${account.name} aktif untuk belanja dan berjualan.`,
        'system'
      );
    }
  };

  handleAuthSuccessRef.current = handleAuthSuccess;

  const handleLogout = () => {
    if (currentUserAccount?.id) {
      void updateUserPresence(currentUserAccount.id, false);
    }
    void clearChatSession();
    void import('./lib/firebaseAuth')
      .then(({ logOut }) => logOut())
      .catch(() => {});
    currentUserAccountRef.current = null;
    setCurrentUserAccountState(null);
    setCurrentUserAccount(null);
    const profile = userAccountToProfile(null);
    setUserProfile(profile);
    setSelectedStoreTarget(null);
    setActiveMode('shopper');
    setPendingAuthIntent(null);
    setIsWishlistOnly(false);
    setIsFollowingOnly(false);
    setWishlistIds([]);
    setFollowingStores([]);
    setRecentlyViewedIds(loadRecentlyViewedIds(null));
    setHelpfulVotedIds(loadHelpfulVotedIds(null));
    setRecentSearches(loadRecentSearches(null));
    setSavedSearches([]);
    setRemindedOrderIds([]);
    setSessionNotifications([]);
    setLiveConversations([]);
    setUnreadChatCount(0);
    setIsOrdersOpen(false);
    setIsChatOpen(false);
    setIsProfileSettingsOpen(false);
    setIsSellerDirectoryOpen(false);
    setIsBookmarksModalOpen(false);
    setFollowersModal(null);
    setPostOrderReviewTarget(null);
    setPostOrderReviewInitialProductId(null);
    setReportTarget(null);
    syncUrlParams({ toko: null, sid: null });
    triggerToast('Sudah Keluar', 'Anda telah keluar dari akun.', 'system', false);
  };

  const handleLogoutRef = useRef(handleLogout);
  handleLogoutRef.current = handleLogout;

  // Toast Dispatcher Helper
  const triggerToast = (
    title: string, 
    message: string, 
    type: 'order' | 'low_stock' | 'social_sync' | 'system' | 'chat' = 'system',
    persistInBell: boolean = false,
    onClick?: () => void
  ) => {
    if ((type === 'low_stock' || type === 'social_sync') && !userProfile.isRegistered) {
      return;
    }

    const nowIso = new Date().toISOString();
    const newNotif: NotificationItem = {
      id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title,
      message,
      type,
      time: 'Baru saja',
      read: false,
      createdAtIso: nowIso,
    };
    if (persistInBell && userProfile.isRegistered) {
      setSessionNotifications(prev => [newNotif, ...prev]);
    }
    setActiveToast({ id: newNotif.id, title, message, type, onClick });

    setTimeout(() => {
      setActiveToast(current => current?.id === newNotif.id ? null : current);
    }, 4500);
  };

  const markNotificationAsRead = (id: string) => {
    setReadNotificationIds((prev) => {
      if (prev.includes(id)) return prev;
      const next = [id, ...prev].slice(0, 250);
      try {
        localStorage.setItem('aroos_read_notifications_v1', JSON.stringify(next));
      } catch {}
      return next;
    });
    setSessionNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
    setAllLiveNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
    if (allLiveNotifications.some((n) => n.id === id)) {
      void markNotificationReadInFirestore(id).catch(() => {});
    }
  };

  const markAllNotificationsAsRead = () => {
    const unreadIds = notifications.filter((n) => !n.read).map((n) => n.id);
    if (unreadIds.length === 0) return;

    const unreadSet = new Set(unreadIds);
    setReadNotificationIds((prev) => {
      const next = Array.from(new Set([...unreadIds, ...prev])).slice(0, 250);
      try {
        localStorage.setItem('aroos_read_notifications_v1', JSON.stringify(next));
      } catch {}
      return next;
    });
    setSessionNotifications((prev) =>
      prev.map((n) => (unreadSet.has(n.id) ? { ...n, read: true } : n))
    );
    setAllLiveNotifications((prev) =>
      prev.map((n) => (unreadSet.has(n.id) ? { ...n, read: true } : n))
    );
    allLiveNotifications.forEach((n) => {
      if (unreadSet.has(n.id)) {
        void markNotificationReadInFirestore(n.id).catch(() => {});
      }
    });
  };

  const handleNavigateNotification = (notification: NotificationItem) => {
    markNotificationAsRead(notification.id);

    if (notification.type === 'chat') {
      setIsOrdersOpen(false);
      setSelectedProduct(null);
      setIsSellerDirectoryOpen(false);
      setFollowersModal(null);
      syncUrlParams({ item: null });
      if (notification.actionUrl) {
        setChatStoreName('');
        setChatSellerId('');
        setChatProductContext(null);
        setChatOpenOffer(false);
        setChatConvId(notification.actionUrl);
      }
      setIsChatOpen(true);
      window.scrollTo({ top: 0, behavior: 'auto' });
      return;
    }

    setIsChatOpen(false);
    setChatOpenOffer(false);

    if (notification.targetRole === 'buyer') {
      setActiveMode('shopper');
      setIsOrdersOpen(true);
      return;
    }

    setActiveMode('seller');

    const titleLower = notification.title.toLowerCase();
    if (notification.type === 'low_stock' || titleLower.includes('stok')) {
      setActiveSellerTab('listings');
    } else if (notification.type === 'order' || titleLower.includes('pesanan') || titleLower.includes('deal')) {
      setActiveSellerTab('orders');
    } else if (titleLower.includes('profil')) {
      setIsProfileSettingsOpen(true);
    } else {
      setActiveSellerTab('listings');
    }

    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const wishlistIdsRef = useRef(wishlistIds);
  wishlistIdsRef.current = wishlistIds;
  userProfileRef.current = userProfile;
  const requireAuthRef = useRef(requireAuth);
  requireAuthRef.current = requireAuth;
  const triggerToastRef = useRef(triggerToast);
  triggerToastRef.current = triggerToast;
  const persistBuyerSocialFieldsRef = useRef(persistBuyerSocialFields);
  persistBuyerSocialFieldsRef.current = persistBuyerSocialFields;

  // Complete standalone mobile Google signInWithRedirect return on app load without loading Auth SDK for normal browsing
  useEffect(() => {
    const hadRedirectFlag = (() => {
      try {
        return sessionStorage.getItem(GOOGLE_REDIRECT_PENDING_KEY) === '1';
      } catch {
        return false;
      }
    })();

    if (!hadRedirectFlag) {
      return;
    }

    let active = true;

    void import('./lib/firebaseAuth')
      .then(async ({ formatGoogleAuthError, getFirebaseAuth, getGoogleRedirectResult }) => {
        try {
          const cred = await getGoogleRedirectResult();
          try {
            sessionStorage.removeItem(GOOGLE_REDIRECT_PENDING_KEY);
          } catch {}
          if (!active) return;

          let fbUser = cred?.user || null;
          if (!fbUser) {
            try {
              const authInstance = getFirebaseAuth();
              await authInstance.authStateReady();
              if (
                authInstance.currentUser &&
                !authInstance.currentUser.isAnonymous &&
                authInstance.currentUser.email
              ) {
                fbUser = authInstance.currentUser;
              }
            } catch {}
          }

          if (!active) return;
          if (!fbUser) {
            triggerToastRef.current(
              'Sesi Google Terblokir Browser',
              'Browser memblokir penyimpanan sesi redirect Google. Aktifkan cookie untuk login atau masuk dengan Email & Kata Sandi.',
              'system',
              false
            );
            return;
          }

          const result = await completeGoogleUserSignIn(fbUser);
          if (!active) return;
          if (result.status === 'blocked') {
            triggerToastRef.current(
              'Akun Diblokir',
              `Akun Anda diblokir oleh admin${result.reason ? `: ${result.reason}` : '.'}`,
              'system',
              false
            );
            return;
          }
          if (result.status === 'banned') {
            triggerToastRef.current(
              'Akun Dibanned',
              `Akun Anda dibanned permanen${result.reason ? `: ${result.reason}` : '.'}`,
              'system',
              false
            );
            return;
          }
          handleAuthSuccessRef.current(result.account);
        } catch (err) {
          try {
            sessionStorage.removeItem(GOOGLE_REDIRECT_PENDING_KEY);
          } catch {}
          if (!active) return;
          const formatted = formatGoogleAuthError(err);
          if (!formatted.isCancelled) {
            triggerToastRef.current('Gagal Masuk dengan Google', formatted.message, 'system', false);
          }
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, []);

  // Guard restored sessions: never keep an unverified Firebase Auth email/password session active
  useEffect(() => {
    if (!currentUserAccount?.id) return;
    let active = true;

    void import('./lib/firebaseAuth')
      .then(async ({ waitForFirebaseAuthUser, logOut }) => {
        const fbUser = await waitForFirebaseAuthUser();
        if (!active || !fbUser) return;
        if (!fbUser.isAnonymous && fbUser.email && !fbUser.emailVerified) {
          await logOut().catch(() => {});
          if (!active) return;
          handleLogoutRef.current();
          triggerToastRef.current(
            'Verifikasi Email Diperlukan',
            'Silakan buka kotak masuk email Anda dan klik tautan verifikasi sebelum masuk.',
            'system',
            false
          );
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [currentUserAccount?.id]);

  const handleToggleWishlist = useCallback(async (product: Product, e: React.MouseEvent) => {
    e.stopPropagation();
    const activeUser = userProfileRef.current;
    if (isProductOwnedByUser(product, activeUser)) {
      triggerToastRef.current('Listing Milik Anda', 'Anda tidak dapat menyimpan listing milik Anda sendiri ke Wishlist.', 'system');
      return;
    }
    if (!requireAuthRef.current({ type: 'wishlist', product })) {
      return;
    }

    const prevWishlist = wishlistIdsRef.current;
    const isSaved = prevWishlist.includes(product.id);
    const delta: 1 | -1 = isSaved ? -1 : 1;
    const currentLikes = Math.max(0, Number(product.likesCount) || 0);
    const optimisticLikes = Math.max(0, currentLikes + delta);
    const nextWishlist = isSaved
      ? prevWishlist.filter((id) => id !== product.id)
      : Array.from(new Set([...prevWishlist, product.id]));

    setWishlistIds(nextWishlist);
    setProducts((prev) =>
      prev.map((p) => (p.id === product.id ? { ...p, likesCount: optimisticLikes } : p))
    );

    try {
      const [serverLikes] = await Promise.all([
        toggleProductLikesTransaction(product.id, delta, currentLikes),
        persistBuyerSocialFieldsRef.current({ wishlistIds: nextWishlist }),
      ]);
      setProducts((prev) =>
        prev.map((p) => (p.id === product.id ? { ...p, likesCount: serverLikes } : p))
      );
    } catch (err) {
      setWishlistIds(prevWishlist);
      setProducts((prev) =>
        prev.map((p) => (p.id === product.id ? { ...p, likesCount: currentLikes } : p))
      );
      triggerToastRef.current(
        'Gagal Menyimpan Wishlist',
        err instanceof Error ? err.message : 'Gagal menyinkronkan wishlist ke server.',
        'system',
        false
      );
    }
  }, []);

  // Save/update user shipping address from Profile or Chat "Alamat Saya"
  const handleUpdateUserAddress = async (payload: {
    name: string;
    phone: string;
    city: string;
    address: string;
    postalCode?: string;
  }) => {
    if (!currentUserAccount) return;
    const updatedAccount: UserAccount = {
      ...currentUserAccount,
      name: payload.name || currentUserAccount.name,
      phone: payload.phone || currentUserAccount.phone,
      buyerProfile: {
        ...(currentUserAccount.buyerProfile || {}),
        city: payload.city,
        address: payload.address,
        postalCode: payload.postalCode || '',
      },
    };
    try {
      const savedAccount = await saveUserToFirestore(updatedAccount);
      currentUserAccountRef.current = savedAccount;
      setCurrentUserAccountState(savedAccount);
      setCurrentUserAccount(savedAccount);
      setUserProfile(userAccountToProfile(savedAccount));
      triggerToast('Alamat Tersimpan', 'Alamat lengkap Anda telah disimpan ke profil.', 'system', false);
      return savedAccount;
    } catch (err) {
      triggerToast(
        'Gagal Menyimpan Alamat',
        err instanceof Error ? err.message : 'Gagal menyinkronkan alamat ke server.',
        'system',
        false
      );
      throw err;
    }
  };

  // Direct Chat Deal Recording (No Payment Gateway, No Escrow)
  const handleCreateChatDeal = async (deal: {
    productId: string;
    sellerId?: string;
    buyerId?: string;
    buyerEmail?: string;
    storeName: string;
    price: number;
    paymentMethod: 'cod' | 'transfer_langsung';
    courier: string;
    buyerName: string;
    buyerPhone: string;
    buyerCity: string;
    buyerAddress: string;
    convId: string;
  }): Promise<string | void> => {
    const prod = products.find(p => p.id === deal.productId);
    if (!prod || prod.listingStatus === 'sold' || prod.stock <= 0) {
      triggerToast('Item Tidak Tersedia', 'Produk ini sudah terjual atau stok kosong.', 'system');
      return;
    }

    const sellerInfo = await resolveSellerIdentity(prod);
    const resolvedSellerId = deal.sellerId || sellerInfo.sellerId;
    const resolvedBrand = (prod.sellerBrandName || prod.brand || deal.storeName).slice(0, 100);
    const isSellerInitiating = isProductOwnedByUser(prod, userProfile);

    let resolvedBuyerId = isSellerInitiating ? deal.buyerId : userProfile.id;
    let resolvedBuyerEmail = isSellerInitiating ? deal.buyerEmail : userProfile.email;

    if (isSellerInitiating) {
      const buyerInfo = await resolveBuyerIdentity({
        buyerId: deal.buyerId,
        buyerName: deal.buyerName,
        buyerPhone: deal.buyerPhone,
        convId: deal.convId,
      });
      resolvedBuyerId = resolvedBuyerId || buyerInfo.buyerId;
      resolvedBuyerEmail = resolvedBuyerEmail || buyerInfo.buyerEmail;
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const orderNumber = `ARS-${now.toISOString().slice(2, 10).replace(/-/g, '')}-${Math.floor(100 + Math.random() * 900)}`;
    const orderId = `ord-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    const safeBuyerName = deal.buyerName.trim().slice(0, 100);
    const safeBuyerPhone = deal.buyerPhone.trim().slice(0, 30);
    const safeBuyerCity = deal.buyerCity.trim().slice(0, 80);
    const safeBuyerAddress = deal.buyerAddress.trim().slice(0, 400);

    const newOrder: Order = {
      id: orderId,
      orderNumber,
      buyerId: resolvedBuyerId ? resolvedBuyerId.slice(0, 128) : undefined,
      buyerName: safeBuyerName,
      buyerEmail: resolvedBuyerEmail ? resolvedBuyerEmail.slice(0, 120) : undefined,
      sellerId: resolvedSellerId ? resolvedSellerId.slice(0, 128) : undefined,
      sellerBrandName: resolvedBrand,
      customerName: safeBuyerName,
      customerPhone: safeBuyerPhone,
      customerCity: safeBuyerCity,
      customerAddress: safeBuyerAddress,
      items: [
        {
          productId: prod.id,
          productName: prod.name,
          brand: resolvedBrand,
          sellerId: resolvedSellerId,
          sellerBrandName: resolvedBrand,
          price: deal.price,
          quantity: 1,
          size: prod.sizes[0] || 'Standar',
          color: prod.colors[0] || 'Default',
          image: prod.image,
        },
      ],
      totalAmount: deal.price,
      shippingFee: 0,
      courier: deal.courier.slice(0, 100),
      paymentMethod: deal.paymentMethod,
      paymentStatus: deal.paymentMethod === 'transfer_langsung' ? 'paid' : 'pending',
      orderStatus: 'diproses',
      negotiatedFromOffer: deal.price !== prod.price,
      trackingNumber: '',
      createdAt: `${now.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })}, ${now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })} WIB`,
      createdAtIso: nowIso,
    };

    try {
      const txResult = await createOrderAndDecrementStockTransaction(newOrder, prod.id, 1);
      setAllLiveOrders(getLocalSharedOrders());

      const nextStock = txResult.nextStock ?? Math.max(0, prod.stock - 1);
      const nextStatus: 'available' | 'reserved' | 'sold' =
        txResult.nextStatus ?? (nextStock === 0 ? 'sold' : prod.listingStatus || 'available');
      setProducts(prev =>
        prev.map(p =>
          p.id === prod.id
            ? {
                ...p,
                stock: nextStock,
                listingStatus: nextStatus,
                ...(nextStock === 0 ? { reservedByUserId: '', reservedByUserName: '' } : {}),
              }
            : p
        )
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal mencatat deal transaksi.';
      triggerToast('Deal Gagal Dicatat', msg, 'system');
      return;
    }

    if (resolvedSellerId || resolvedBrand) {
      await createNotificationInFirestore({
        id: `notif-deal-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: 'order',
        title: `Deal Baru Tercatat (#${orderNumber})`,
        message: `${safeBuyerName} sepakat membeli ${prod.name} seharga Rp ${deal.price.toLocaleString('id-ID')} (${deal.paymentMethod === 'cod' ? 'COD / Ketemuan' : 'Transfer Langsung'}).`,
        time: 'Baru saja',
        read: false,
        recipientUserId: resolvedSellerId,
        recipientBrandName: resolvedBrand,
        orderId: newOrder.id,
        targetRole: 'seller',
        createdAtIso: nowIso,
      }).catch((err) => console.warn('Notifikasi seller gagal dikirim:', err));
    }

    if (resolvedBuyerId) {
      await createNotificationInFirestore({
        id: `notif-dealb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: 'order',
        title: `Deal Tercatat (#${orderNumber})`,
        message: `Kesepakatan dengan ${resolvedBrand} untuk ${prod.name} telah dicatat. Pantau resi pengiriman di Pesanan Saya.`,
        time: 'Baru saja',
        read: false,
        recipientUserId: resolvedBuyerId,
        orderId: newOrder.id,
        targetRole: 'buyer',
        createdAtIso: nowIso,
      }).catch((err) => console.warn('Notifikasi buyer gagal dikirim:', err));
    }

    triggerToast(
      'Deal Berhasil Dicatat',
      `Transaksi #${orderNumber} (Rp ${deal.price.toLocaleString('id-ID')}) telah disimpan tanpa biaya payment gateway.`,
      'order',
      false
    );

    return orderNumber;
  };

  const handleNotifyFromChat = (notif: Omit<NotificationItem, 'id' | 'time' | 'read'>) => {
    void createNotificationInFirestore({
      ...notif,
      id: `notif-chat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      time: 'Baru saja',
      read: false,
      createdAtIso: notif.createdAtIso || new Date().toISOString(),
    }).catch(() => {});
  };

  // Buyer Confirm Received (Direct Deal Completion) -> Trigger Post-Order Review Popup
  const handleConfirmOrderReceived = async (orderId: string) => {
    const target = buyerOrders.find(o => o.id === orderId) || allLiveOrders.find(o => o.id === orderId);
    try {
      await updateOrderInFirestore(orderId, {
        orderStatus: 'selesai',
        paymentStatus: 'paid',
        buyerConfirmedAt: 'Baru saja',
      });
      const localUpdated = getLocalSharedOrders();
      if (target && !localUpdated.some((o) => o.id === orderId)) {
        setAllLiveOrders([
          { ...target, orderStatus: 'selesai', paymentStatus: 'paid', buyerConfirmedAt: 'Baru saja' },
          ...localUpdated,
        ]);
      } else {
        setAllLiveOrders(localUpdated);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memperbarui status pesanan ke server.';
      triggerToast('Konfirmasi Pesanan Gagal', msg, 'system', false);
      throw err;
    }

    if (target && (target.sellerId || target.sellerBrandName)) {
      await createNotificationInFirestore({
        id: `notif-done-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: 'order',
        title: `Transaksi Selesai (#${target.orderNumber})`,
        message: `${target.customerName} mengonfirmasi barang telah diterima dengan baik.`,
        time: 'Baru saja',
        read: false,
        recipientUserId: target.sellerId,
        recipientBrandName: target.sellerBrandName,
        orderId: target.id,
        targetRole: 'seller',
        createdAtIso: new Date().toISOString(),
      }).catch((err) => console.warn('Notifikasi selesai gagal dikirim:', err));
    }

    triggerToast(
      'Barang Diterima · Selesai',
      `Transaksi #${target?.orderNumber || orderId} telah ditandai selesai.`,
      'order',
      false
    );

    if (target && target.items && target.items.length > 0) {
      setIsOrdersOpen(false);
      setPostOrderReviewTarget({
        ...target,
        orderStatus: 'selesai',
        paymentStatus: 'paid',
      });
    }
  };

  // Buyer Remind Seller for Order Tracking Number (Chat message + Seller Notification)
  const handleRemindSellerForOrder = async (order: Order) => {
    const firstItem = order.items[0];
    const storeBrand = order.sellerBrandName || firstItem?.brand || 'Penjual';
    const buyerId = userProfile.id || 'buyer';
    const productId = firstItem?.productId || `order-${order.id}`;
    const targetProd = products.find((p) => p.id === firstItem?.productId);
    const resolvedSellerId = order.sellerId || targetProd?.sellerId;

    const existingConv = liveConversations.find(
      (c) =>
        (firstItem?.productId &&
          c.product.id === firstItem.productId &&
          getRoleInConversation(c, userProfile) === 'buyer') ||
        (resolvedSellerId && c.sellerId === resolvedSellerId && c.buyerId === buyerId)
    );

    const convId = existingConv?.id || buildConversationId(productId, buyerId);
    const nowIso = new Date().toISOString();
    const itemName = firstItem?.productName || 'pesanan saya';
    const reminderText = `Halo Kak, izin mengingatkan untuk update nomor resi pesanan #${order.orderNumber} (${itemName}). Terima kasih!`;

    const msg: ChatMessage = {
      id: `msg-remind-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      conversationId: convId,
      sender: 'user',
      senderId: buyerId,
      senderName: userProfile.name || order.customerName || 'Pembeli',
      storeId: storeBrand,
      storeName: storeBrand,
      text: reminderText,
      timestamp: 'Baru saja',
      isRead: false,
      messageType: 'text',
      createdAtIso: nowIso,
    };

    const baseConv: ChatConversation = existingConv || {
      id: convId,
      storeId: storeBrand,
      storeName: storeBrand,
      storeAvatar: storeBrand.slice(0, 2).toUpperCase(),
      buyerId,
      buyerName: userProfile.name || order.customerName || 'Pembeli',
      sellerId: resolvedSellerId,
      onlineStatus: 'Aktif di AROOS',
      product: {
        id: productId,
        name: itemName,
        price: firstItem?.price ?? order.totalAmount,
        image: firstItem?.image || '',
        brand: storeBrand,
        sellerId: resolvedSellerId,
        status: 'Tersedia',
      },
      offerStatus: null,
      itemStatus: 'Tersedia',
      dealOrderId: order.id,
      lastMessage: reminderText,
      lastTimestamp: 'Baru saja',
      unreadCount: 1,
      buyerUnreadCount: 0,
      sellerUnreadCount: 1,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };

    if (existingConv) {
      await updateConversationInFirestore(
        convId,
        {
          lastMessage: reminderText,
          lastTimestamp: 'Baru saja',
          unreadCount: (existingConv.sellerUnreadCount ?? existingConv.unreadCount ?? 0) + 1,
          sellerUnreadCount: (existingConv.sellerUnreadCount ?? existingConv.unreadCount ?? 0) + 1,
          updatedAtIso: nowIso,
        },
        baseConv
      );
    } else {
      await saveConversationInFirestore(baseConv);
    }

    await sendChatMessageInFirestore(convId, msg);

    if (resolvedSellerId || storeBrand) {
      await createNotificationInFirestore({
        id: `notif-remind-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: 'order',
        title: `Pengingat Resi #${order.orderNumber}`,
        message: `${userProfile.name || order.customerName} mengingatkan untuk input nomor resi pesanan (${itemName}).`,
        time: 'Baru saja',
        read: false,
        recipientUserId: resolvedSellerId,
        recipientBrandName: storeBrand,
        orderId: order.id,
        targetRole: 'seller',
        createdAtIso: nowIso,
      }).catch((err) => console.warn('Notifikasi pengingat gagal dikirim:', err));
    }

    setRemindedOrderIds((prev) => (prev.includes(order.id) ? prev : [...prev, order.id]));
    triggerToast(
      'Pengingat Terkirim',
      `Pengingat update resi untuk #${order.orderNumber} telah dikirim ke ${storeBrand}.`,
      'order'
    );
  };

  // Seller Order Fulfillment (Input Resi, Courier, Mark Shipped & Notify Buyer)
  const handleSellerUpdateOrder = async (
    orderId: string,
    newStatus: OrderStatus,
    trackingNumber?: string,
    courier?: string
  ) => {
    const target = sellerIncomingOrders.find(o => o.id === orderId) || allLiveOrders.find(o => o.id === orderId);
    const nextTracking = trackingNumber ?? target?.trackingNumber;
    const nextCourier = courier !== undefined ? courier : target?.courier;

    try {
      await updateOrderInFirestore(orderId, {
        orderStatus: newStatus,
        trackingNumber: nextTracking,
        courier: nextCourier,
      });
      setAllLiveOrders(getLocalSharedOrders());
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memperbarui status pengiriman ke server.';
      triggerToast('Gagal Memperbarui Pengiriman', msg, 'system', false);
      throw err;
    }

    if (target?.buyerId) {
      await createNotificationInFirestore({
        id: `notif-ship-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: 'order',
        title: `Pesanan Dikirim (#${target.orderNumber})`,
        message: `${target.sellerBrandName || 'Penjual'} telah mengirim paket Anda${nextCourier ? ` via ${nextCourier}` : ''}${nextTracking ? ` (Resi: ${nextTracking})` : ''}.`,
        time: 'Baru saja',
        read: false,
        recipientUserId: target.buyerId,
        orderId: target.id,
        targetRole: 'buyer',
        createdAtIso: new Date().toISOString(),
      }).catch((err) => console.warn('Notifikasi pengiriman gagal dikirim:', err));
    }

    triggerToast(
      'Status Pengiriman Diperbarui',
      `Pesanan #${target?.orderNumber || orderId} kini berstatus Dikirim${nextCourier ? ` via ${nextCourier}` : ''}${nextTracking ? ` (Resi: ${nextTracking})` : ''}.`,
      'order',
      false
    );
  };

  // Manual Non-COD Seller Order + Resi Input
  const handleCreateManualSellerOrder = async (payload: {
    productId: string;
    productName: string;
    productImage: string;
    productPrice: number;
    quantity: number;
    size: string;
    color: string;
    buyerId?: string;
    buyerName: string;
    buyerPhone: string;
    buyerCity: string;
    buyerAddress: string;
    courier: string;
    trackingNumber: string;
    shippingFee: number;
    paymentMethod: Exclude<PaymentMethod, 'cod' | 'chat_direct'>;
    paymentStatus: 'paid' | 'pending';
  }): Promise<string | void> => {
    if ((payload.paymentMethod as string) === 'cod') {
      triggerToast('Metode Tidak Diizinkan', 'Input pesanan manual hanya mendukung metode non-COD.', 'system');
      return;
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const orderNumber = `ARS-${now.toISOString().slice(2, 10).replace(/-/g, '')}-${Math.floor(100 + Math.random() * 900)}`;
    const orderId = `ord-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const resolvedBrand = (userProfile.brandName || userProfile.name || 'Lapak AROOS').trim().slice(0, 100);
    const resolvedSellerId = userProfile.id ? userProfile.id.slice(0, 128) : undefined;

    const buyerInfo = await resolveBuyerIdentity({
      buyerId: payload.buyerId,
      buyerName: payload.buyerName,
      buyerPhone: payload.buyerPhone,
    });

    const resolvedBuyerId = payload.buyerId || buyerInfo.buyerId;
    const safeBuyerName = payload.buyerName.trim().slice(0, 100);
    const safeBuyerPhone = payload.buyerPhone.trim().slice(0, 30);
    const safeBuyerCity = payload.buyerCity.trim().slice(0, 80);
    const safeBuyerAddress = payload.buyerAddress.trim().slice(0, 400);
    const safeCourier = payload.courier.trim().slice(0, 100);
    const safeTracking = payload.trackingNumber.trim().slice(0, 100);
    const qty = Math.max(1, Number(payload.quantity) || 1);
    const unitPrice = Math.max(0, Number(payload.productPrice) || 0);
    const fee = Math.max(0, Number(payload.shippingFee) || 0);

    const newOrder: Order = {
      id: orderId,
      orderNumber,
      buyerId: resolvedBuyerId ? resolvedBuyerId.slice(0, 128) : undefined,
      buyerName: safeBuyerName,
      buyerEmail: buyerInfo.buyerEmail ? buyerInfo.buyerEmail.slice(0, 120) : undefined,
      sellerId: resolvedSellerId,
      sellerBrandName: resolvedBrand,
      customerName: safeBuyerName,
      customerPhone: safeBuyerPhone,
      customerCity: safeBuyerCity,
      customerAddress: safeBuyerAddress,
      items: [
        {
          productId: payload.productId || `manual-${Date.now()}`,
          productName: payload.productName.trim().slice(0, 140),
          brand: resolvedBrand,
          sellerId: resolvedSellerId,
          sellerBrandName: resolvedBrand,
          price: unitPrice,
          quantity: qty,
          size: payload.size || 'Standar',
          color: payload.color || 'Default',
          image: payload.productImage || '',
        },
      ],
      totalAmount: unitPrice * qty + fee,
      shippingFee: fee,
      courier: safeCourier,
      paymentMethod: payload.paymentMethod,
      paymentStatus: payload.paymentStatus,
      orderStatus: safeTracking ? 'dikirim' : 'diproses',
      trackingNumber: safeTracking,
      createdAt: `${now.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })}, ${now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })} WIB`,
      createdAtIso: nowIso,
    };

    const prod = payload.productId ? products.find(p => p.id === payload.productId) : undefined;
    try {
      const txResult = await createOrderAndDecrementStockTransaction(newOrder, prod?.id, qty);
      setAllLiveOrders(getLocalSharedOrders());

      if (prod) {
        const nextStock = txResult.nextStock ?? Math.max(0, prod.stock - qty);
        const nextStatus: 'available' | 'reserved' | 'sold' =
          txResult.nextStatus ?? (nextStock === 0 ? 'sold' : prod.listingStatus || 'available');
        const stockUpdates: Partial<Product> =
          nextStock === 0
            ? { stock: 0, listingStatus: 'sold', reservedByUserId: '', reservedByUserName: '' }
            : { stock: nextStock, listingStatus: nextStatus };
        setProducts(prev => prev.map(p => (p.id === prod.id ? { ...p, ...stockUpdates } : p)));
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan pesanan.';
      triggerToast('Pesanan Gagal Disimpan', msg, 'system');
      return;
    }

    if (resolvedBuyerId) {
      await createNotificationInFirestore({
        id: `notif-manual-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: 'order',
        title: `Pesanan Baru (#${orderNumber})`,
        message: `${resolvedBrand} mencatat pesanan ${payload.productName} via ${safeCourier}${safeTracking ? ` (Resi: ${safeTracking})` : ''}.`,
        time: 'Baru saja',
        read: false,
        recipientUserId: resolvedBuyerId,
        orderId: newOrder.id,
        targetRole: 'buyer',
        createdAtIso: nowIso,
      }).catch((err) => console.warn('Notifikasi pesanan manual gagal dikirim:', err));
    }

    triggerToast(
      'Pesanan Manual Disimpan',
      `Pesanan #${orderNumber} (${safeCourier}${safeTracking ? ` · ${safeTracking}` : ''}) berhasil ditambahkan.`,
      'order',
      false
    );

    return orderNumber;
  };

  // Atomic Order Cancellation & Stock Restore (Buyer & Seller)
  const handleCancelOrder = async (
    orderId: string,
    reason?: string,
    actor: 'buyer' | 'seller' = 'buyer'
  ) => {
    const res = await cancelOrderAndRestoreStockTransaction(orderId, actor, reason);
    setAllLiveOrders(getLocalSharedOrders());

    if (res.restoredProducts.length > 0) {
      const restoreMap = new Map(res.restoredProducts.map((p) => [p.productId, p]));
      setProducts((prev) =>
        prev.map((p) => {
          const restored = restoreMap.get(p.id);
          if (!restored) return p;
          return {
            ...p,
            stock: restored.nextStock,
            listingStatus: restored.nextStatus,
          };
        })
      );
    }

    const cancelledOrder = res.order;
    const nowIso = new Date().toISOString();
    if (actor === 'buyer' && (cancelledOrder.sellerId || cancelledOrder.sellerBrandName)) {
      void createNotificationInFirestore({
        id: `notif-cancel-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: 'order',
        title: `Pesanan Dibatalkan Pembeli (#${cancelledOrder.orderNumber})`,
        message: `${cancelledOrder.customerName} membatalkan pesanan. Stok produk telah dikembalikan.`,
        time: 'Baru saja',
        read: false,
        recipientUserId: cancelledOrder.sellerId,
        recipientBrandName: cancelledOrder.sellerBrandName,
        orderId: cancelledOrder.id,
        targetRole: 'seller',
        createdAtIso: nowIso,
      }).catch(() => {});
    } else if (actor === 'seller' && cancelledOrder.buyerId) {
      void createNotificationInFirestore({
        id: `notif-cancels-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: 'order',
        title: `Pesanan Dibatalkan Penjual (#${cancelledOrder.orderNumber})`,
        message: `${cancelledOrder.sellerBrandName || 'Penjual'} membatalkan pesanan sebelum pengiriman.`,
        time: 'Baru saja',
        read: false,
        recipientUserId: cancelledOrder.buyerId,
        orderId: cancelledOrder.id,
        targetRole: 'buyer',
        createdAtIso: nowIso,
      }).catch(() => {});
    }

    triggerToast(
      'Pesanan Dibatalkan',
      `Pesanan #${cancelledOrder.orderNumber} dibatalkan dan stok produk telah dipulihkan.`,
      'order',
      false
    );
  };

  // Listing Controls (Synced to Cloud Firestore & Local)
  const handleUpdateProductListing = async (productId: string, updates: Partial<Product>) => {
    await updateProductListingInFirestore(productId, updates);
    setProducts(prev => prev.map(p => p.id === productId ? { ...p, ...updates } : p));
  };

  const handleReserveProduct = async (
    productId: string,
    buyer?: { id?: string; name: string }
  ) => {
    const reservedName = (buyer?.name || '').trim().slice(0, 100);
    const reservedId = (buyer?.id || '').trim().slice(0, 128);
    try {
      await handleUpdateProductListing(productId, {
        listingStatus: 'reserved',
        reservedByUserId: reservedId,
        reservedByUserName: reservedName,
      });

      if (reservedId && reservedId !== userProfile.id) {
        const targetProd = products.find((p) => p.id === productId);
        void createNotificationInFirestore({
          id: `notif-rsv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          type: 'order',
          title: 'Produk Di-reserve Untuk Anda',
          message: `${userProfile.brandName || userProfile.name || 'Penjual'} menandai "${targetProd?.name || 'Produk'}" sebagai Reserved untuk Anda.`,
          time: 'Baru saja',
          read: false,
          recipientUserId: reservedId,
          targetRole: 'buyer',
          createdAtIso: new Date().toISOString(),
        }).catch(() => {});
      }

      triggerToast(
        'Item Ditandai Reserved',
        reservedName
          ? `Produk diperbarui menjadi Reserved khusus untuk ${reservedName}.`
          : 'Status produk diperbarui menjadi Reserved.',
        'system',
        true
      );
    } catch (err) {
      triggerToast(
        'Gagal Memperbarui Status',
        err instanceof Error ? err.message : 'Gagal menyinkronkan status ke server.',
        'system'
      );
    }
  };

  const handleUnreserveProduct = async (productId: string) => {
    try {
      await handleUpdateProductListing(productId, {
        listingStatus: 'available',
        reservedByUserId: '',
        reservedByUserName: '',
      });
      triggerToast(
        'Status Reserved Dilepas',
        'Produk kini kembali berstatus Tersedia (Available) di katalog.',
        'system',
        true
      );
    } catch (err) {
      triggerToast(
        'Gagal Melepas Reservasi',
        err instanceof Error ? err.message : 'Gagal menyinkronkan status ke server.',
        'system'
      );
    }
  };

  const syncUrlParams = useCallback((updates: {
    pathname?: string | null;
    item?: string | null;
    slug?: string | null;
    toko?: string | null;
    sid?: string | null;
  }) => {
    try {
      const url = new URL(window.location.href);
      if ('pathname' in updates) {
        url.pathname = updates.pathname || '/';
      }
      if ('item' in updates) {
        if (updates.item) url.searchParams.set('item', updates.item);
        else url.searchParams.delete('item');
      }
      if ('slug' in updates) {
        if (updates.slug) url.searchParams.set('slug', updates.slug);
        else url.searchParams.delete('slug');
      }
      if ('toko' in updates) {
        if (updates.toko) url.searchParams.set('toko', updates.toko);
        else url.searchParams.delete('toko');
      }
      if ('sid' in updates) {
        if (updates.sid) url.searchParams.set('sid', updates.sid);
        else url.searchParams.delete('sid');
      }
      window.history.replaceState({}, '', url.toString());
    } catch {}
  }, []);

  const productsRef = useRef(products);
  productsRef.current = products;
  const catalogSearchRef = useRef(catalogSearch);
  catalogSearchRef.current = catalogSearch;
  const recentlyViewedIdsRef = useRef(recentlyViewedIds);
  recentlyViewedIdsRef.current = recentlyViewedIds;
  const pushRecentSearchRef = useRef(pushRecentSearch);
  pushRecentSearchRef.current = pushRecentSearch;

  const handleSelectProduct = useCallback((product: Product) => {
    if (catalogSearchRef.current.trim().length >= 2) {
      pushRecentSearchRef.current(catalogSearchRef.current);
    }
    setSelectedProduct(product);
    const nextRecent = pushRecentlyViewedId(recentlyViewedIdsRef.current, product.id);
    setRecentlyViewedIds(nextRecent);
    const productPath = buildProductPath(product, productsRef.current);
    syncUrlParams({ pathname: productPath, item: null, slug: null, toko: null, sid: null });
  }, [syncUrlParams]);

  const handleCloseProductDetail = useCallback(() => {
    setSelectedProduct(null);
    syncUrlParams({ pathname: '/', item: null, slug: null });
  }, [syncUrlParams]);

  const handleOpenStorefront = useCallback((brandName: string, sellerId?: string) => {
    let resolvedSellerId = (sellerId || '').trim() || undefined;
    if (!resolvedSellerId) {
      const targetKey = normalizeStoreKey(brandName);
      const matches = sellerDirectoryRef.current.filter(
        (s) =>
          normalizeStoreKey(s.brandName) === targetKey ||
          (s.ownerName ? normalizeStoreKey(s.ownerName) === targetKey : false)
      );
      if (matches.length === 1 && matches[0].sellerId) {
        resolvedSellerId = matches[0].sellerId;
      }
    }

    setSelectedProduct(null);
    setIsSellerDirectoryOpen(false);
    setFollowersModal(null);
    setIsOrdersOpen(false);
    setIsChatOpen(false);
    setSelectedStoreTarget({ brandName, sellerId: resolvedSellerId });
    setActiveMode('profile');
    syncUrlParams({ pathname: '/', toko: brandName, sid: resolvedSellerId || null, item: null, slug: null });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [syncUrlParams]);

  const handleToggleFollowStore = async (brandName: string, sellerId?: string) => {
    if (!requireAuth({ type: 'follow', brandName, sellerId })) {
      return;
    }

    if (isStoreOwnedByUser(brandName, sellerId, userProfile)) {
      triggerToast('Lapak Milik Anda', 'Anda tidak dapat mengikuti lapak milik Anda sendiri.', 'system');
      return;
    }

    const storeKey = getStoreUniqueKey(brandName, sellerId);
    const prevFollowing = followingStores;
    const isFollowed = isStoreFollowed(prevFollowing, brandName, sellerId);
    const nameKey = normalizeStoreKey(brandName);
    const nextFollowing = isFollowed
      ? prevFollowing.filter((k) => k !== storeKey && (sellerId ? true : k !== nameKey))
      : Array.from(new Set([...prevFollowing, storeKey]));

    setFollowingStores(nextFollowing);

    try {
      await persistBuyerSocialFields({ followingStores: nextFollowing });
      if (isFollowed) {
        triggerToast('Berhenti Mengikuti', `Anda berhenti mengikuti ${brandName}.`, 'system');
      } else {
        triggerToast('Berhasil Mengikuti', `Anda kini mengikuti ${brandName}.`, 'system');
      }
    } catch (err) {
      setFollowingStores(prevFollowing);
      triggerToast(
        'Gagal Memperbarui Status Ikuti',
        err instanceof Error ? err.message : 'Gagal menyinkronkan ke server.',
        'system',
        false
      );
    }
  };

  useEffect(() => {
    if (handledDeepLinkRef.current || products.length === 0) return;
    try {
      const pathSlug = extractProductSlugFromPath(window.location.pathname);
      const params = new URLSearchParams(window.location.search);
      const itemId = params.get('item');
      const tokoParam = params.get('toko');
      const sidParam = params.get('sid') || undefined;

      const availableProducts = products.filter(
        (p) => p.isActive !== false || isProductOwnedByUser(p, userProfile)
      );

      if (pathSlug) {
        const foundByPath = findProductByPathSlug(pathSlug, availableProducts);
        if (foundByPath) {
          handledDeepLinkRef.current = true;
          setActiveMode('shopper');
          setSelectedProduct(foundByPath);
          setRecentlyViewedIds((prev) => pushRecentlyViewedId(prev, foundByPath.id));
          return;
        }
      }

      if (itemId) {
        const found = availableProducts.find((p) => p.id === itemId);
        if (found) {
          handledDeepLinkRef.current = true;
          setActiveMode('shopper');
          setSelectedProduct(found);
          setRecentlyViewedIds((prev) => pushRecentlyViewedId(prev, found.id));
          syncUrlParams({
            pathname: buildProductPath(found, products),
            item: null,
            slug: null,
          });
        }
      } else if (tokoParam) {
        handledDeepLinkRef.current = true;
        setSelectedStoreTarget({ brandName: tokoParam, sellerId: sidParam });
        setActiveMode('profile');
      }
    } catch {}
  }, [products, syncUrlParams]);

  const handleAddProduct = async (newProduct: Product) => {
    const savedProduct = await saveProductToFirestore(newProduct);
    setProducts((prev) =>
      prev.some((p) => p.id === savedProduct.id)
        ? prev.map((p) => (p.id === savedProduct.id ? savedProduct : p))
        : [savedProduct, ...prev]
    );

    if (savedProduct.isActive !== false) {
      setCatalogSearch('');
      handleResetCatalogFilters();
      setIsWishlistOnly(false);
      setIsFollowingOnly(false);
      setSelectedStoreTarget(null);
      setActiveMode('shopper');
      handleSelectProduct(savedProduct);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleToggleProductActive = async (productId: string, newActiveState: boolean) => {
    try {
      await toggleProductActiveStatus(productId, newActiveState);
      setProducts(prev => prev.map(p => p.id === productId ? { ...p, isActive: newActiveState } : p));
    } catch (err) {
      triggerToast(
        'Gagal Mengubah Visibilitas',
        err instanceof Error ? err.message : 'Gagal menyinkronkan status ke server.',
        'system'
      );
      throw err;
    }
  };

  const handleDeleteProduct = async (productId: string) => {
    try {
      await deleteProductFromFirestore(productId);
      setProducts(prev => prev.filter(p => p.id !== productId));
    } catch (err) {
      triggerToast(
        'Gagal Menghapus Produk',
        err instanceof Error ? err.message : 'Gagal menghapus produk di server.',
        'system'
      );
      throw err;
    }
  };

  // Review System (Verified Completed Purchase Only -> Persisted to Cloud Firestore First, Then Local Cache)
  const handleAddReview = async (newReviewData: Omit<Review, 'id' | 'date' | 'helpfulCount'>) => {
    const targetProduct = products.find((p) => p.id === newReviewData.productId);
    const matchingCompletedOrder =
      (postOrderReviewTarget &&
      postOrderReviewTarget.orderStatus === 'selesai' &&
      (postOrderReviewTarget.items || []).some((item) => item.productId === newReviewData.productId)
        ? postOrderReviewTarget
        : undefined) ||
      buyerOrders.find(
        (o) =>
          o.orderStatus === 'selesai' &&
          (o.items || []).some((item) => item.productId === newReviewData.productId)
      );

    if (
      !userProfile.isRegistered ||
      !userProfile.id ||
      (targetProduct && isProductOwnedByUser(targetProduct, userProfile)) ||
      !matchingCompletedOrder
    ) {
      const denyMsg =
        'Hanya pembeli yang telah berhasil menyelesaikan pembelian barang ini yang dapat mengirim ulasan.';
      triggerToast('Ulasan Tidak Diizinkan', denyMsg, 'system', false);
      throw new Error(denyMsg);
    }

    const fullReview: Review = {
      ...newReviewData,
      id: `rev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      date: 'Hari ini',
      helpfulCount: 0,
      helpfulVoterIds: [],
      helpfulVoterNames: [],
      verifiedPurchase: true,
      buyerId: userProfile.id,
      authorAvatar: userProfile.avatarUrl,
      orderId: matchingCompletedOrder.id,
      createdAtIso: new Date().toISOString(),
    };
    try {
      const savedReview = await createReviewInFirestore(fullReview);
      setReviews((prev) =>
        prev.some((r) => r.id === savedReview.id) ? prev : [savedReview, ...prev]
      );
      triggerToast('Ulasan Terpublikasi', 'Terima kasih atas ulasan terverifikasi Anda untuk brand lokal.', 'system', true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mempublikasikan ulasan ke server.';
      triggerToast('Ulasan Gagal Dikirim', msg, 'system', false);
      throw err;
    }
  };

  const handleToggleHelpfulReview = async (reviewId: string) => {
    if (!userProfile.isRegistered || !userProfile.id) return;
    const voterId = userProfile.id;
    const voterName = (userProfile.name || 'Pengguna AROOS').trim().slice(0, 100) || 'Pengguna AROOS';
    const targetReview = reviews.find((r) => r.id === reviewId);
    const alreadyVoted =
      helpfulVotedIds.includes(reviewId) ||
      Boolean(targetReview?.helpfulVoterIds?.includes(voterId));
    const delta: 1 | -1 = alreadyVoted ? -1 : 1;
    const prevVotes = helpfulVotedIds;
    const prevReviews = reviews;

    const nextVotes = alreadyVoted
      ? prevVotes.filter((id) => id !== reviewId)
      : Array.from(new Set([...prevVotes, reviewId]));
    setHelpfulVotedIds(nextVotes);
    setReviews((prev) =>
      prev.map((r) => {
        if (r.id !== reviewId) return r;
        const currIds = Array.isArray(r.helpfulVoterIds) ? r.helpfulVoterIds : [];
        const currNames = Array.isArray(r.helpfulVoterNames) ? r.helpfulVoterNames : [];
        const existingIdx = currIds.indexOf(voterId);
        let nextIds = currIds;
        let nextNames = currNames;
        if (alreadyVoted) {
          if (existingIdx > -1) {
            nextIds = currIds.filter((_, i) => i !== existingIdx);
            nextNames = currNames.filter((_, i) => i !== existingIdx);
          }
        } else if (existingIdx === -1) {
          nextIds = [...currIds, voterId].slice(-200);
          nextNames = [...currNames, voterName].slice(-200);
        }
        return {
          ...r,
          helpfulCount: Math.max(nextIds.length, Math.max(0, (Number(r.helpfulCount) || 0) + delta)),
          helpfulVoterIds: nextIds,
          helpfulVoterNames: nextNames,
        };
      })
    );

    try {
      const serverResult = await incrementReviewHelpfulTransaction(reviewId, delta, {
        userId: voterId,
        userName: voterName,
      });
      setReviews((prev) =>
        prev.map((r) =>
          r.id === reviewId
            ? {
                ...r,
                helpfulCount: serverResult.helpfulCount,
                helpfulVoterIds: serverResult.helpfulVoterIds,
                helpfulVoterNames: serverResult.helpfulVoterNames,
              }
            : r
        )
      );
    } catch {
      setHelpfulVotedIds(prevVotes);
      setReviews(prevReviews);
      triggerToast('Gagal Memperbarui', 'Gagal memperbarui suara membantu ulasan.', 'system', false);
    }
  };

  const AVAILABLE_CITIES = useMemo(() => {
    const cities = Array.from(new Set(products.map(p => p.brandCity).filter(Boolean)));
    return ['Semua Kota', ...cities];
  }, [products]);

  const availableFilterSizes = useMemo(
    () => getFilterSizeOptions(selectedCategory, products),
    [selectedCategory, products]
  );

  const handleChangeCategory = (nextCat: 'Semua' | Product['category']) => {
    setSelectedCategory(nextCat);
    setSelectedSubCategory('Semua');
    if (nextCat !== 'Semua') {
      const spec = getCategorySpec(nextCat);
      if (!spec.supportsSize) {
        setSelectedSizes([]);
      } else {
        const allowed = new Set(spec.sizePresets.map(s => s.toLowerCase()));
        setSelectedSizes(prev => prev.filter(s => allowed.has(s.toLowerCase())));
      }
      if (!spec.supportsGender) {
        setSelectedGender('Semua');
      }
    }
  };

  const handleToggleSize = (size: string) => {
    setSelectedSizes(prev =>
      prev.includes(size) ? prev.filter(s => s !== size) : [...prev, size]
    );
  };

  const handleResetCatalogFilters = () => {
    setSelectedCategory('Semua');
    setSelectedSubCategory('Semua');
    setSelectedSizes([]);
    setSelectedGender('Semua');
    setMinPrice('');
    setMaxPrice('');
    setSelectedCondition('Semua');
    setSelectedCity('Semua Kota');
    setOnlyAvailable(false);
    setIsFollowingOnly(false);
    setSortBy('baru');
  };

  const handleFindSimilar = (sourceProduct: Product) => {
    setSelectedProduct(null);
    setSelectedStoreTarget(null);
    syncUrlParams({ item: null, toko: null, sid: null });
    setActiveMode('shopper');
    setCatalogSearch('');
    setSelectedCategory(sourceProduct.category);
    setSelectedSubCategory(sourceProduct.subCategory || 'Semua');
    setSelectedSizes([]);
    setSelectedGender('Semua');
    setMinPrice('');
    setMaxPrice('');
    setSelectedCondition('Semua');
    setSelectedCity('Semua Kota');
    setOnlyAvailable(true);
    setIsWishlistOnly(false);
    setIsFollowingOnly(false);
    setSortBy('baru');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    triggerToast(
      'Menampilkan Produk Serupa',
      `Menampilkan item tersedia di kategori ${sourceProduct.subCategory || getCategorySpec(sourceProduct.category).label}.`,
      'system',
      false
    );
  };

  const bannedSellerIds = useMemo(() => {
    return new Set(
      allUsersList.filter((u) => u.accountStatus === 'banned').map((u) => u.id)
    );
  }, [allUsersList]);

  const productsWithLiveSeller = useMemo(() => {
    const avatarBySellerId = new Map<string, string>();
    const accountsByBrandKey = new Map<string, UserAccount[]>();

    allUsersList.forEach((u) => {
      if (u.id && u.avatarUrl) {
        avatarBySellerId.set(u.id, u.avatarUrl);
      }
      const bKey = normalizeStoreKey(u.sellerProfile?.brandName || u.name || '');
      if (bKey) {
        const list = accountsByBrandKey.get(bKey) || [];
        list.push(u);
        accountsByBrandKey.set(bKey, list);
      }
    });

    if (userProfile.isRegistered && userProfile.id) {
      if (userProfile.avatarUrl) {
        avatarBySellerId.set(userProfile.id, userProfile.avatarUrl);
      } else {
        avatarBySellerId.delete(userProfile.id);
      }
    }

    return products.map((p) => {
      let liveAvatar: string | undefined;
      if (isProductOwnedByUser(p, userProfile)) {
        liveAvatar = userProfile.avatarUrl || undefined;
      } else if (p.sellerId && avatarBySellerId.has(p.sellerId)) {
        liveAvatar = avatarBySellerId.get(p.sellerId);
      } else if (!p.sellerId) {
        const bKey = normalizeStoreKey(p.sellerBrandName || p.brand || '');
        const matches = bKey ? accountsByBrandKey.get(bKey) || [] : [];
        if (matches.length === 1 && matches[0].avatarUrl) {
          liveAvatar = matches[0].avatarUrl;
        }
      }

      if (!liveAvatar || liveAvatar === p.sellerAvatar) {
        return p;
      }
      return {
        ...p,
        sellerAvatar: liveAvatar,
      };
    });
  }, [products, allUsersList, userProfile]);

  const filteredCatalog = useMemo(() => {

    const minPriceNum = minPrice.trim() ? Number(minPrice) : null;
    const maxPriceNum = maxPrice.trim() ? Number(maxPrice) : null;

    const result = productsWithLiveSeller.filter(p => {
      // Automatic hide: inactive catalog items or banned sellers are excluded
      if (p.isActive === false) return false;
      if (p.sellerId && bannedSellerIds.has(p.sellerId)) return false;
      if (onlyAvailable && (p.listingStatus === 'sold' || p.stock <= 0)) return false;

      // Filter by wishlist items if wishlist view is active
      if (isWishlistOnly && !wishlistIds.includes(p.id)) return false;

      // Filter by followed sellers if active
      if (isFollowingOnly) {
        if (!isStoreFollowed(followingStores, p.sellerBrandName || p.brand || '', p.sellerId)) {
          return false;
        }
      }

      if (selectedCategory !== 'Semua' && p.category !== selectedCategory) return false;
      if (selectedSubCategory !== 'Semua' && p.subCategory !== selectedSubCategory) return false;
      if (!doesProductMatchSizeFilter(p.sizes || [], selectedSizes)) return false;
      const categorySupportsGender =
        selectedCategory === 'Semua' || getCategorySpec(selectedCategory).supportsGender;
      if (categorySupportsGender && selectedGender !== 'Semua' && (p.gender || 'Unisex') !== selectedGender) {
        return false;
      }
      if (minPriceNum !== null && !Number.isNaN(minPriceNum) && p.price < minPriceNum) return false;
      if (maxPriceNum !== null && !Number.isNaN(maxPriceNum) && p.price > maxPriceNum) return false;

      if (selectedCondition !== 'Semua' && (p.condition || 'Baru') !== selectedCondition) return false;
      if (selectedCity !== 'Semua Kota' && p.brandCity !== selectedCity) return false;

      const q = catalogSearch.trim().toLowerCase();
      if (q) {
        const haystack = [
          p.name,
          p.brand,
          p.sellerBrandName || '',
          p.itemBrand || '',
          p.category,
          p.subCategory || '',
          p.gender || '',
          p.fit || '',
          p.brandCity,
          p.condition || 'Baru',
          p.material || '',
          ...(p.sizes || []),
          ...(p.colors || []),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      return true;
    });

    const getProductTimestamp = (p: Product): number => {
      const parsed = p.createdAt ? Date.parse(p.createdAt) : NaN;
      return Number.isFinite(parsed) ? parsed : 0;
    };

    const sorted = [...result];
    if (sortBy === 'murah') sorted.sort((a, b) => a.price - b.price);
    else if (sortBy === 'mahal') sorted.sort((a, b) => b.price - a.price);
    else if (sortBy === 'baru') {
      sorted.sort((a, b) => getProductTimestamp(b) - getProductTimestamp(a) || b.id.localeCompare(a.id));
    } else if (sortBy === 'lama') {
      sorted.sort((a, b) => getProductTimestamp(a) - getProductTimestamp(b) || a.id.localeCompare(b.id));
    }
    return sorted;
  }, [
    productsWithLiveSeller,
    bannedSellerIds,
    selectedCategory,
    selectedSubCategory,
    selectedSizes,
    selectedGender,
    minPrice,
    maxPrice,
    selectedCondition,
    selectedCity,
    catalogSearch,
    onlyAvailable,
    sortBy,
    isWishlistOnly,
    wishlistIds,
    isFollowingOnly,
    followingStores,
  ]);

  const sellerDirectory = useMemo(
    () =>
      buildSellerDirectory(productsWithLiveSeller, allUsersList, userProfile).filter(
        (s) => !s.sellerId || !bannedSellerIds.has(s.sellerId)
      ),
    [productsWithLiveSeller, allUsersList, bannedSellerIds, userProfile, currentUserAccount]
  );
  const sellerDirectoryRef = useRef(sellerDirectory);
  sellerDirectoryRef.current = sellerDirectory;

  const matchingSellers = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    if (!q) return [];
    return sellerDirectory
      .filter((s) => {
        const text = `${s.brandName} ${s.ownerName || ''} ${s.city}`.toLowerCase();
        return text.includes(q);
      })
      .slice(0, 6);
  }, [sellerDirectory, catalogSearch]);

  const recentlyViewedProducts = useMemo(() => {
    const prodMap = new Map(
      productsWithLiveSeller.filter((p) => p.isActive !== false).map((p) => [p.id, p])
    );
    return recentlyViewedIds
      .map((id) => prodMap.get(id))
      .filter((p): p is Product => Boolean(p));
  }, [productsWithLiveSeller, recentlyViewedIds]);

  const activeSelectedProduct = useMemo(() => {
    if (!selectedProduct) return null;
    return productsWithLiveSeller.find((p) => p.id === selectedProduct.id) || selectedProduct;
  }, [selectedProduct, productsWithLiveSeller]);

  useEffect(() => {
    const defaultTitle = 'AROOS';
    const defaultDesc =
      'Temukan koleksi fashion dan item pre-loved pilihan di AROOS (aroos.web.id). Jelajahi katalog kurasi dan terhubung langsung dengan penjual.';
    const origin =
      typeof window !== 'undefined' ? window.location.origin : 'https://aroos.web.id';

    const setMetaTag = (attr: 'name' | 'property', key: string, value: string | null) => {
      const selector = `meta[${attr}="${key}"]`;
      let el = document.head.querySelector(selector) as HTMLMetaElement | null;
      if (value === null) {
        el?.remove();
        return;
      }
      if (!el) {
        el = document.createElement('meta');
        el.setAttribute(attr, key);
        document.head.appendChild(el);
      }
      el.setAttribute('content', value);
    };

    const setCanonicalLink = (href: string) => {
      let el = document.head.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
      if (!el) {
        el = document.createElement('link');
        el.setAttribute('rel', 'canonical');
        document.head.appendChild(el);
      }
      el.setAttribute('href', href);
    };

    const existingProductLd = document.getElementById('aroos-product-jsonld');

    if (activeSelectedProduct) {
      const productPath = buildProductPath(activeSelectedProduct, products);
      const canonicalUrl = `${origin}${productPath}`;
      const priceText = `Rp ${activeSelectedProduct.price.toLocaleString('id-ID')}`;
      const titleText = `${activeSelectedProduct.name} | AROOS`;
      const brandLabel = activeSelectedProduct.sellerBrandName || activeSelectedProduct.brand;
      const descBase = `${activeSelectedProduct.name} oleh ${brandLabel} · ${priceText}. ${activeSelectedProduct.description || ''}`;
      const descText = descBase.trim().slice(0, 158);
      const primaryImage = resolveBundledAssetUrl(activeSelectedProduct.image);

      document.title = titleText;
      setMetaTag('name', 'description', descText);
      setMetaTag('property', 'og:type', 'product');
      setMetaTag('property', 'og:title', titleText);
      setMetaTag('property', 'og:description', descText);
      setMetaTag('property', 'og:url', canonicalUrl);
      setMetaTag('property', 'og:image', primaryImage || null);
      setMetaTag('name', 'twitter:title', titleText);
      setMetaTag('name', 'twitter:description', descText);
      setCanonicalLink(canonicalUrl);

      const isOutOfStock =
        activeSelectedProduct.listingStatus === 'reserved' ||
        activeSelectedProduct.listingStatus === 'sold' ||
        activeSelectedProduct.isActive === false ||
        activeSelectedProduct.stock <= 0;

      const ldScript =
        existingProductLd instanceof HTMLScriptElement
          ? existingProductLd
          : document.createElement('script');
      ldScript.id = 'aroos-product-jsonld';
      ldScript.type = 'application/ld+json';
      ldScript.textContent = JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'Product',
        name: activeSelectedProduct.name,
        image: primaryImage ? [primaryImage] : undefined,
        description: descText,
        brand: {
          '@type': 'Brand',
          name: brandLabel,
        },
        offers: {
          '@type': 'Offer',
          url: canonicalUrl,
          priceCurrency: 'IDR',
          price: activeSelectedProduct.price,
          availability: isOutOfStock
            ? 'https://schema.org/OutOfStock'
            : 'https://schema.org/InStock',
        },
      });
      if (!existingProductLd) {
        document.head.appendChild(ldScript);
      }
    } else {
      document.title = defaultTitle;
      setMetaTag('name', 'description', defaultDesc);
      setMetaTag('property', 'og:type', 'website');
      setMetaTag('property', 'og:title', defaultTitle);
      setMetaTag('property', 'og:description', 'Temukan koleksi fashion dan item pre-loved pilihan di AROOS (aroos.web.id).');
      setMetaTag('property', 'og:url', origin);
      setMetaTag('property', 'og:image', null);
      setMetaTag('name', 'twitter:title', defaultTitle);
      setMetaTag('name', 'twitter:description', 'Temukan koleksi fashion dan item pre-loved pilihan di AROOS (aroos.web.id).');
      setCanonicalLink(origin);
      existingProductLd?.remove();
    }
  }, [activeSelectedProduct, products]);

  const activeProfileIsOwn = useMemo(() => {
    if (!selectedStoreTarget) return true;
    return (
      userProfile.isRegistered &&
      isStoreOwnedByUser(selectedStoreTarget.brandName, selectedStoreTarget.sellerId, userProfile)
    );
  }, [selectedStoreTarget, userProfile]);

  const activeProfileSellerEntry = useMemo(() => {
    if (!selectedStoreTarget) {
      return userProfile.isRegistered
        ? sellerDirectory.find((s) => s.isCurrentUser) || null
        : null;
    }
    if (selectedStoreTarget.sellerId) {
      const byId = sellerDirectory.find((s) => s.sellerId === selectedStoreTarget.sellerId);
      if (byId) return byId;
    }
    const targetNameKey = normalizeStoreKey(selectedStoreTarget.brandName);
    const byName = sellerDirectory.filter(
      (s) =>
        normalizeStoreKey(s.brandName) === targetNameKey ||
        (s.ownerName ? normalizeStoreKey(s.ownerName) === targetNameKey : false)
    );
    return byName.length === 1 ? byName[0] : byName[0] || null;
  }, [selectedStoreTarget, sellerDirectory, userProfile.isRegistered]);

  const activeProfileBrandName = activeProfileIsOwn
    ? userProfile.brandName || userProfile.name || 'Lapak Saya'
    : selectedStoreTarget?.brandName || activeProfileSellerEntry?.brandName || 'Toko AROOS';

  const activeProfileSellerId = activeProfileIsOwn
    ? userProfile.id
    : selectedStoreTarget?.sellerId || activeProfileSellerEntry?.sellerId;

  const activeFollowersModal = followersModal || lastFollowersModal;

  const followersModalTargetIsOwn = useMemo(() => {
    if (!activeFollowersModal || !userProfile.isRegistered) return false;
    return isStoreOwnedByUser(activeFollowersModal.brandName, activeFollowersModal.sellerId, userProfile);
  }, [activeFollowersModal, userProfile]);

  const followersModalList = useMemo(() => {
    if (!activeFollowersModal) return [];
    return getStoreFollowersList({
      brandName: activeFollowersModal.brandName,
      sellerId: activeFollowersModal.sellerId,
      users: allUsersList,
      currentProfile: userProfile,
      followingStores: userProfile.isRegistered ? followingStores : [],
    });
  }, [
    activeFollowersModal,
    followingStores,
    allUsersList,
    userProfile,
  ]);

  const followersModalFollowingList = useMemo(() => {
    if (!activeFollowersModal) return [];
    return getStoreFollowingList({
      brandName: activeFollowersModal.brandName,
      sellerId: activeFollowersModal.sellerId,
      ownFollowingStores: userProfile.isRegistered ? followingStores : [],
      sellers: sellerDirectory,
      users: allUsersList,
      isOwnStore: followersModalTargetIsOwn,
    });
  }, [activeFollowersModal, followersModalTargetIsOwn, followingStores, sellerDirectory, allUsersList, userProfile.isRegistered]);

  const handleOpenFollowersModal = (
    brandName: string,
    tab: 'followers' | 'following' = 'followers',
    sellerId?: string
  ) => {
    setFollowersModal({ brandName, sellerId, tab });
  };

  const activeOrdersCount = buyerOrders.filter(
    (o) => o.orderStatus !== 'selesai' && o.orderStatus !== 'dibatalkan'
  ).length;
  const pendingSellerOrdersCount = sellerIncomingOrders.filter(o => o.orderStatus === 'diproses').length;

  const reviewedOrderItemKeys = useMemo(() => {
    if (!userProfile.isRegistered) return [];
    const keys = new Set<string>();
    reviews.forEach((r) => {
      if (
        r.orderId &&
        r.productId &&
        (r.buyerId === userProfile.id ||
          (!r.buyerId && r.author.toLowerCase() === userProfile.name.toLowerCase()))
      ) {
        keys.add(`${r.orderId}__${r.productId}`);
      }
    });
    return Array.from(keys);
  }, [reviews, userProfile.isRegistered, userProfile.id, userProfile.name]);

  const alreadyReviewedSelectedProduct = useMemo(() => {
    if (!activeSelectedProduct || !userProfile.isRegistered) return false;
    return reviews.some(
      (r) =>
        r.productId === activeSelectedProduct.id &&
        (r.buyerId === userProfile.id ||
          (!r.buyerId && r.author.toLowerCase() === userProfile.name.toLowerCase()))
    );
  }, [activeSelectedProduct, reviews, userProfile.isRegistered, userProfile.id, userProfile.name]);

  // Browser / Mobile Back Button Layer Handling
  const prevNavDepthRef = useRef<number>(0);
  const currentNavDepth = useMemo(() => {
    let depth = activeMode !== 'shopper' ? 1 : 0;
    if (selectedProduct) depth += 1;
    if (isChatOpen) depth += 1;
    if (isOrdersOpen) depth += 1;
    if (isSellerDirectoryOpen) depth += 1;
    if (isUserAuthOpen) depth += 1;
    if (isProfileSettingsOpen) depth += 1;
    if (isBookmarksModalOpen) depth += 1;
    if (followersModal) depth += 1;
    if (postOrderReviewTarget) depth += 1;
    if (reportTarget) depth += 1;
    return depth;
  }, [
    activeMode,
    selectedProduct,
    isChatOpen,
    isOrdersOpen,
    isSellerDirectoryOpen,
    isUserAuthOpen,
    isProfileSettingsOpen,
    isBookmarksModalOpen,
    followersModal,
    postOrderReviewTarget,
    reportTarget,
  ]);

  useEffect(() => {
    if (currentNavDepth > prevNavDepthRef.current) {
      try {
        window.history.pushState({ aroosNavDepth: currentNavDepth }, '', window.location.href);
      } catch {}
    }
    prevNavDepthRef.current = currentNavDepth;
  }, [currentNavDepth]);

  useEffect(() => {
    const handlePopState = () => {
      if (reportTarget) {
        setReportTarget(null);
      } else if (postOrderReviewTarget) {
        setPostOrderReviewTarget(null);
        setPostOrderReviewInitialProductId(null);
      } else if (followersModal) {
        setFollowersModal(null);
      } else if (isBookmarksModalOpen) {
        setIsBookmarksModalOpen(false);
      } else if (isProfileSettingsOpen) {
        setIsProfileSettingsOpen(false);
      } else if (isUserAuthOpen) {
        setIsUserAuthOpen(false);
        setPendingAuthIntent(null);
      } else if (isSellerDirectoryOpen) {
        setIsSellerDirectoryOpen(false);
      } else if (isOrdersOpen) {
        setIsOrdersOpen(false);
      } else if (isChatOpen) {
        setIsChatOpen(false);
        setChatOpenOffer(false);
      } else if (selectedProduct) {
        setSelectedProduct(null);
        syncUrlParams({ pathname: '/', item: null, slug: null });
      } else if (activeMode !== 'shopper') {
        setActiveMode('shopper');
        setSelectedStoreTarget(null);
        syncUrlParams({ pathname: '/', toko: null, sid: null });
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [
    reportTarget,
    postOrderReviewTarget,
    followersModal,
    isBookmarksModalOpen,
    isProfileSettingsOpen,
    isUserAuthOpen,
    isSellerDirectoryOpen,
    isOrdersOpen,
    isChatOpen,
    selectedProduct,
    activeMode,
    syncUrlParams,
  ]);

  const openAuthModal = (mode: 'login' | 'register' = 'login') => {
    setAuthMode(mode);
    setIsUserAuthOpen(true);
  };

  const handleChangeMode = (mode: 'shopper' | 'seller' | 'profile') => {
    setIsChatOpen(false);
    setChatOpenOffer(false);
    setActiveMode(mode);
    if (mode !== 'profile') {
      setSelectedStoreTarget(null);
      syncUrlParams({ toko: null, sid: null });
    }
  };

  const handleOpenSellFlow = () => {
    if (!requireAuth({ type: 'sell' })) return;
    setIsChatOpen(false);
    setChatOpenOffer(false);
    setSelectedStoreTarget(null);
    syncUrlParams({ toko: null, sid: null, item: null });
    setActiveMode('seller');
    setActiveSellerTab('sell');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenOwnProfile = () => {
    if (!userProfile.isRegistered) {
      openAuthModal('login');
      return;
    }
    setIsChatOpen(false);
    setChatOpenOffer(false);
    setSelectedStoreTarget(null);
    syncUrlParams({ toko: null, sid: null, item: null });
    setActiveMode('profile');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleGoHome = () => {
    setActiveMode('shopper');
    setSelectedProduct(null);
    setSelectedStoreTarget(null);
    setIsOrdersOpen(false);
    setIsUserAuthOpen(false);
    setIsProfileSettingsOpen(false);
    setIsSellerDirectoryOpen(false);
    setFollowersModal(null);
    setIsChatOpen(false);
    setIsWishlistOnly(false);
    setIsFollowingOnly(false);
    setCatalogSearch('');
    handleResetCatalogFilters();
    syncUrlParams({ item: null, toko: null, sid: null });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenReportModal = (target: ReportTarget) => {
    if (!userProfile.isRegistered) {
      openAuthModal('login');
      triggerToast('Masuk untuk Melaporkan', 'Silakan masuk akun terlebih dahulu untuk mengirim laporan.', 'system');
      return;
    }
    setReportTarget(target);
  };

  if (adminSession) {
    return (
      <ErrorBoundary onReset={() => handleSetAdminSession(null)}>
        <AnimatePresence>
          {activeToast && (
            <motion.div
              initial={{ opacity: 0, y: -16, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -16, scale: 0.96 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
              className="fixed top-[max(1rem,env(safe-area-inset-top))] left-4 right-4 sm:left-auto sm:right-4 z-[80] max-w-sm w-[calc(100%-2rem)] sm:w-full mx-auto sm:mx-0 bg-white/95 backdrop-blur-md rounded-2xl shadow-2xl border border-neutral-200 p-3.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h4 className="text-xs font-bold text-neutral-900">{activeToast.title}</h4>
                  <p className="text-xs text-neutral-600 mt-0.5">{activeToast.message}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveToast(null)}
                  className="text-neutral-400 hover:text-neutral-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        <Suspense
          fallback={
            <div className="min-h-screen flex items-center justify-center bg-[#fafafa] text-xs text-neutral-500">
              Memuat panel Superadmin...
            </div>
          }
        >
          <SuperadminPanel
            onLogout={() => {
              handleSetAdminSession(null);
              triggerToast('Keluar Superadmin', 'Sesi Superadmin telah diakhiri.', 'system', false);
            }}
            users={allUsersList}
            loginLogs={loginLogs}
            reports={userReports}
            products={products}
            orders={allLiveOrders}
            presences={presenceMap}
            onToggleProductActive={handleToggleProductActive}
            onDeleteProduct={handleDeleteProduct}
            onUserDeleted={(deletedUserId, deletedProductIds) => {
              const delIdSet = new Set(deletedProductIds);
              setAllUsersList((prev) => prev.filter((u) => u.id !== deletedUserId));
              setProducts((prev) => {
                const next = prev.filter(
                  (p) => p.sellerId !== deletedUserId && !delIdSet.has(p.id)
                );
                try {
                  localStorage.setItem('nura_products', JSON.stringify(next));
                } catch {}
                return next;
              });
              if (currentUserAccountRef.current?.id === deletedUserId) {
                handleLogout();
              }
            }}
            onTriggerToast={(title, message, type = 'system') =>
              triggerToast(title, message, type, false)
            }
          />
        </Suspense>
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary onReset={handleGoHome}>
    <div
      className={`${
        isChatOpen ? 'h-[100dvh] overflow-hidden' : 'min-h-screen'
      } flex flex-col bg-[#fafafa] text-neutral-900 antialiased selection:bg-neutral-800 selection:text-white relative`}
    >
      {/* Universal Top Navigation */}
      <Navbar
        activeMode={activeMode}
        setActiveMode={handleChangeMode}
        notifications={notifications}
        markNotificationAsRead={markNotificationAsRead}
        onMarkAllNotificationsAsRead={markAllNotificationsAsRead}
        userProfile={userProfile}
        onOpenAuthModal={openAuthModal}
        onOpenSell={handleOpenSellFlow}
        onOpenProfile={handleOpenOwnProfile}
        onOpenSettings={() => setIsProfileSettingsOpen(true)}
        onOpenOrders={() => setIsOrdersOpen(true)}
        activeOrdersCount={userProfile.isRegistered ? activeOrdersCount : 0}
        onOpenWishlist={() => {
          if (!userProfile.isRegistered) {
            openAuthModal('login');
            return;
          }
          setIsChatOpen(false);
          setChatOpenOffer(false);
          setActiveMode('shopper');
          setIsWishlistOnly(prev => !prev);
          setTimeout(() => {
            document.getElementById('catalog-grid')?.scrollIntoView({ behavior: 'smooth' });
          }, 50);
        }}
        wishlistCount={userProfile.isRegistered ? wishlistIds.length : 0}
        onLogout={handleLogout}
        onNavigateNotification={handleNavigateNotification}
        onGoHome={handleGoHome}
      />

      {/* Floating Push Notification Toast */}
      <AnimatePresence>
        {activeToast && (
          <motion.div
            initial={{ opacity: 0, y: -16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -16, scale: 0.96 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            onClick={() => {
              if (activeToast.onClick) {
                activeToast.onClick();
                setActiveToast(null);
              }
            }}
            className={`fixed bottom-[max(4.75rem,calc(env(safe-area-inset-bottom)+3.75rem))] sm:bottom-auto sm:top-[max(5rem,calc(env(safe-area-inset-top)+4rem))] left-4 right-4 sm:left-auto sm:right-6 w-[calc(100%-2rem)] sm:w-full max-w-sm mx-auto sm:mx-0 z-50 bg-white/95 backdrop-blur-md rounded-2xl shadow-2xl border border-neutral-200/90 p-3.5 sm:p-4 overflow-hidden ${
              activeToast.onClick ? 'cursor-pointer hover:border-neutral-300 transition-colors' : ''
            }`}
          >
            <div className="flex items-start gap-3">
              {activeToast.type === 'order' && (
                <div className="p-2 bg-emerald-50 text-emerald-600 rounded-full shrink-0">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
              )}
              {activeToast.type === 'low_stock' && (
                <div className="p-2 bg-amber-50 text-amber-600 rounded-full shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
              )}
              {activeToast.type === 'social_sync' && (
                <div className="p-2 bg-purple-50 text-[#522D60] rounded-full shrink-0">
                  <RefreshCw className="w-5 h-5" />
                </div>
              )}
              {activeToast.type === 'chat' && (
                <div className="p-2 bg-neutral-900 text-white rounded-full shrink-0">
                  <MessageSquare className="w-5 h-5" />
                </div>
              )}
              {activeToast.type === 'system' && (
                <div className="p-2 bg-neutral-100 text-neutral-700 rounded-full shrink-0">
                  <ShieldCheck className="w-5 h-5" />
                </div>
              )}

              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold text-neutral-900 truncate">
                    {activeToast.title}
                  </h4>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveToast(null);
                    }}
                    className="text-neutral-400 hover:text-neutral-600 ml-2 cursor-pointer"
                    aria-label="Tutup notifikasi"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <p className="text-xs text-neutral-600 mt-0.5 leading-snug">
                  {activeToast.message}
                </p>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Main View Router */}
      <main className={isChatOpen ? 'flex-1 min-h-0 flex flex-col overflow-hidden' : 'flex-1'}>
        <AnimatePresence mode="wait">
          {/* CHAT PAGE (Integrated view keeping top & mobile navbars visible) */}
          {isChatOpen ? (
            <motion.div
              key="view-chat"
              variants={AROOS_PAGE_VARIANTS}
              initial="initial"
              animate="animate"
              exit="exit"
              transition={AROOS_PAGE_TRANSITION}
              className="flex-1 min-h-0 flex flex-col overflow-hidden"
            >
              <Suspense
                fallback={
                  <div className="flex-1 flex items-center justify-center text-xs text-neutral-400">
                    Memuat percakapan...
                  </div>
                }
              >
                <ChatModal
                  isOpen={isChatOpen}
                  onClose={() => {
                    setIsChatOpen(false);
                    setChatOpenOffer(false);
                    setChatConvId(null);
                    setChatStoreName('');
                    setChatSellerId('');
                  }}
                  initialConversationId={chatConvId}
                  initialStoreName={chatStoreName}
                  initialSellerId={chatSellerId}
                  initialProductContext={chatProductContext}
                  initialOpenOffer={chatOpenOffer}
                  userProfile={userProfile}
                  currentUserAccount={currentUserAccount}
                  products={products}
                  users={allUsersList}
                  onSelectProduct={(productId) => {
                    setIsChatOpen(false);
                    const found = products.find(p => p.id === productId);
                    if (found) handleSelectProduct(found);
                  }}
                  onUpdateUnreadCount={setUnreadChatCount}
                  onReserveProduct={handleReserveProduct}
                  onUnreserveProduct={handleUnreserveProduct}
                  onOpenStore={handleOpenStorefront}
                  onUpdateUserAddress={handleUpdateUserAddress}
                  onCreateChatDeal={handleCreateChatDeal}
                  onNotifyUser={handleNotifyFromChat}
                  onReportUser={handleOpenReportModal}
                  sharedConversations={liveConversations}
                />
              </Suspense>
            </motion.div>
          ) : activeMode === 'profile' ? (
            <motion.div
              key={`view-profile-${activeProfileSellerId || activeProfileBrandName}`}
              variants={AROOS_PAGE_VARIANTS}
              initial="initial"
              animate="animate"
              exit="exit"
              transition={AROOS_PAGE_TRANSITION}
            >
              <Suspense fallback={null}>
                <ProfilePage
                  userProfile={userProfile}
                  currentUserAccount={currentUserAccount}
                  onProfileUpdated={(updatedAccount) => {
                    setCurrentUserAccountState(updatedAccount);
                    const nextProfile = userAccountToProfile(updatedAccount);
                    setUserProfile(nextProfile);
                    const nextBrand =
                      updatedAccount.sellerProfile?.brandName || updatedAccount.name;
                    const nextCity =
                      updatedAccount.sellerProfile?.brandCity ||
                      updatedAccount.buyerProfile?.city;
                    setProducts((prev) =>
                      prev.map((p) =>
                        isProductOwnedByUser(p, nextProfile)
                          ? {
                              ...p,
                              ...(nextBrand
                                ? { brand: nextBrand, sellerBrandName: nextBrand }
                                : {}),
                              ...(nextCity ? { brandCity: nextCity } : {}),
                              sellerAvatar: updatedAccount.avatarUrl || undefined,
                            }
                          : p
                      )
                    );
                    void syncSellerProfileToProductsInFirestore(updatedAccount.id, {
                      brandName: nextBrand,
                      brandCity: nextCity,
                      avatarUrl: updatedAccount.avatarUrl || '',
                    });
                    triggerToast('Profil Diperbarui', 'Data profil & alamat Anda telah berhasil disimpan.', 'system');
                  }}
                  onGoHome={handleGoHome}
                  products={productsWithLiveSeller}
                  onSelectProduct={handleSelectProduct}
                  wishlistIds={userProfile.isRegistered ? wishlistIds : []}
                  onToggleWishlist={handleToggleWishlist}
                  reviews={reviews}
                  storeTarget={activeProfileIsOwn ? null : selectedStoreTarget}
                  sellerEntry={activeProfileSellerEntry}
                  isFollowed={
                    userProfile.isRegistered &&
                    isStoreFollowed(followingStores, activeProfileBrandName, activeProfileSellerId)
                  }
                  followerCount={getStoreFollowerCount({
                    brandName: activeProfileBrandName,
                    sellerId: activeProfileSellerId,
                    users: allUsersList,
                    currentProfile: userProfile,
                    followingStores: userProfile.isRegistered ? followingStores : [],
                  })}
                  followingCount={
                    getStoreFollowingList({
                      brandName: activeProfileBrandName,
                      sellerId: activeProfileSellerId,
                      ownFollowingStores: userProfile.isRegistered ? followingStores : [],
                      sellers: sellerDirectory,
                      users: allUsersList,
                      isOwnStore: activeProfileIsOwn,
                    }).length
                  }
                  onToggleFollow={handleToggleFollowStore}
                  onOpenChat={(brand, sellerId) => handleOpenChatWithStore(brand, undefined, sellerId)}
                  onShareStore={(storeName) => {
                    triggerToast(
                      'Link Lapak Disalin',
                      `Tautan etalase "${storeName}" siap dibagikan.`,
                      'system'
                    );
                  }}
                  onOpenFollowers={(brand, tab = 'followers', sId) =>
                    handleOpenFollowersModal(brand, tab, sId)
                  }
                  onManageListings={() => {
                    setSelectedStoreTarget(null);
                    syncUrlParams({ toko: null, sid: null });
                    setActiveMode('seller');
                    setActiveSellerTab('listings');
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  onAddReview={handleAddReview}
                  purchasedProductIds={Array.from(purchasedProductIds)}
                  onRequireAuthForReview={() => {
                    requireAuth({ type: 'store_review', storeTarget: selectedStoreTarget });
                  }}
                  onReportStore={handleOpenReportModal}
                  onToggleHelpful={handleToggleHelpfulReview}
                  helpfulVotedIds={helpfulVotedIds}
                />
              </Suspense>
            </motion.div>
          ) : activeMode === 'shopper' ? (
            <motion.div
              key="view-shopper"
              variants={AROOS_PAGE_VARIANTS}
              initial="initial"
              animate="animate"
              exit="exit"
              transition={AROOS_PAGE_TRANSITION}
              className="space-y-2 pb-8 sm:pb-12"
            >
              {/* Product Catalog Grid (Mobile 2-Column Responsive, Full Desktop Width) */}
              <div id="catalog-grid" className="w-full max-w-[1840px] mx-auto px-3.5 sm:px-6 lg:px-8 xl:px-10 pt-1 sm:pt-2 space-y-5">
                {/* Carousell-aligned Category, Dynamic Size, Price, Condition & City Filter Bar */}
                <CatalogFilterBar
                  resultCount={filteredCatalog.length}
                  searchQuery={catalogSearch}
                  onChangeSearch={setCatalogSearch}
                  selectedCategory={selectedCategory}
                  onChangeCategory={handleChangeCategory}
                  selectedSubCategory={selectedSubCategory}
                  onChangeSubCategory={setSelectedSubCategory}
                  selectedSizes={selectedSizes}
                  availableSizes={availableFilterSizes}
                  onToggleSize={handleToggleSize}
                  onClearSizes={() => setSelectedSizes([])}
                  selectedGender={selectedGender}
                  onChangeGender={setSelectedGender}
                  minPrice={minPrice}
                  maxPrice={maxPrice}
                  onChangePriceRange={(min, max) => {
                    setMinPrice(min);
                    setMaxPrice(max);
                  }}
                  selectedCondition={selectedCondition}
                  onChangeCondition={setSelectedCondition}
                  selectedCity={selectedCity}
                  availableCities={AVAILABLE_CITIES}
                  onChangeCity={setSelectedCity}
                  sortBy={sortBy}
                  onChangeSort={setSortBy}
                  isWishlistOnly={isWishlistOnly}
                  onClearWishlistOnly={() => setIsWishlistOnly(false)}
                  isFollowingOnly={isFollowingOnly}
                  onToggleFollowingOnly={() => {
                    if (!userProfile.isRegistered) {
                      openAuthModal('login');
                      return;
                    }
                    setIsFollowingOnly((prev) => !prev);
                  }}
                  followingCount={userProfile.isRegistered ? followingStores.length : 0}
                  onOpenSellerDirectory={() => setIsSellerDirectoryOpen(true)}
                  onlyAvailable={onlyAvailable}
                  onToggleOnlyAvailable={() => setOnlyAvailable((prev) => !prev)}
                  onResetFilters={handleResetCatalogFilters}
                  searchInputContainerRef={catalogSearchBoxRef}
                  onFocusSearch={() => setIsCatalogSearchFocused(true)}
                  onEscapeSearch={() => setIsCatalogSearchFocused(false)}
                  onSubmitSearch={() => {
                    if (catalogSearch.trim().length >= 2) {
                      pushRecentSearch(catalogSearch);
                    }
                    setIsCatalogSearchFocused(false);
                  }}
                  isRegistered={userProfile.isRegistered}
                  activeSavedSearchId={userProfile.isRegistered ? activeSavedSearchPreset?.id || null : null}
                  hasSaveableCriteria={hasSaveableCriteria}
                  savedSearchesCount={userProfile.isRegistered ? savedSearches.length : 0}
                  onToggleSaveSearch={
                    userProfile.isRegistered
                      ? () => {
                          void handleToggleSaveSearch();
                        }
                      : undefined
                  }
                  onOpenBookmarksModal={
                    userProfile.isRegistered
                      ? () => {
                          setIsCatalogSearchFocused(false);
                          setIsBookmarksModalOpen(true);
                        }
                      : undefined
                  }
                />

                {/* Inline Matching Stores / Users Strip when searching */}
                <AnimatePresence initial={false}>
                  {matchingSellers.length > 0 && (
                    <motion.div
                      key="catalog-matching-sellers"
                      variants={AROOS_COLLAPSE_VARIANTS}
                      initial="initial"
                      animate="animate"
                      exit="exit"
                      className="!my-0 overflow-hidden"
                    >
                      <div className="pb-5">
                        <div className="bg-white border border-neutral-200/80 rounded-2xl p-3.5 sm:p-4 space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <Users className="w-4 h-4 text-neutral-700 shrink-0" />
                              <span className="text-xs font-bold text-neutral-900">
                                Toko &amp; Pengguna Ditemukan ({matchingSellers.length})
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => setIsSellerDirectoryOpen(true)}
                              className="text-[11px] font-semibold text-neutral-600 hover:text-neutral-900 underline underline-offset-2 cursor-pointer"
                            >
                              Lihat Semua
                            </button>
                          </div>
                          <div className="flex items-stretch gap-2.5 overflow-x-auto pb-1 no-scrollbar">
                            {matchingSellers.map((seller) => {
                              const isFollowed =
                                userProfile.isRegistered &&
                                isStoreFollowed(followingStores, seller.brandName, seller.sellerId);
                              const count = getStoreFollowerCount({
                                brandName: seller.brandName,
                                sellerId: seller.sellerId,
                                users: allUsersList,
                                currentProfile: userProfile,
                                followingStores: userProfile.isRegistered ? followingStores : [],
                              });
                              return (
                                <div
                                  key={seller.key}
                                  onClick={() => handleOpenStorefront(seller.brandName, seller.sellerId)}
                                  className="min-w-[235px] max-w-[260px] shrink-0 p-3 rounded-xl border border-neutral-200/80 hover:border-neutral-400 bg-neutral-50/60 hover:bg-white flex items-center justify-between gap-2.5 transition-all cursor-pointer"
                                >
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    {seller.avatarUrl ? (
                                      <img
                                        src={seller.avatarUrl}
                                        alt={seller.brandName}
                                        loading="lazy"
                                        decoding="async"
                                        className="w-9 h-9 rounded-xl object-cover border border-neutral-200 shrink-0"
                                        referrerPolicy="no-referrer"
                                      />
                                    ) : (
                                      <div className="w-9 h-9 rounded-xl bg-neutral-900 text-white flex items-center justify-center font-mono font-bold text-xs uppercase shrink-0">
                                        {seller.brandName.slice(0, 2).toUpperCase()}
                                      </div>
                                    )}
                                    <div className="min-w-0">
                                      <p className="text-xs font-bold text-neutral-900 truncate">
                                        {seller.brandName}
                                      </p>
                                      <p className="text-[10px] text-neutral-500 truncate flex items-center gap-1 tabular-nums">
                                        <MapPin className="w-2.5 h-2.5 shrink-0" />
                                        <span>{seller.city}</span>
                                        <span>·</span>
                                        <span>{count} pengikut</span>
                                      </p>
                                    </div>
                                  </div>
                                  {!seller.isCurrentUser && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleToggleFollowStore(seller.brandName, seller.sellerId);
                                      }}
                                      className={`px-2.5 py-1 rounded-full text-[10px] font-semibold whitespace-nowrap shrink-0 transition-all cursor-pointer inline-flex items-center gap-1 ${
                                        isFollowed
                                          ? 'bg-white border border-neutral-300 text-neutral-800'
                                          : 'bg-red-600 text-white hover:bg-red-700'
                                      }`}
                                    >
                                      {isFollowed ? (
                                        <>
                                          <UserCheck className="w-3 h-3 text-emerald-600" />
                                          <span>Diikuti</span>
                                        </>
                                      ) : (
                                        <>
                                          <UserPlus className="w-3 h-3" />
                                          <span>Ikuti</span>
                                        </>
                                      )}
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Recent Searches & Recently Viewed Strip — Revealed ONLY when Search Field is clicked/focused */}
                {(() => {
                  const showRecentSection = !catalogSearch.trim() && recentSearches.length > 0;
                  const showViewedSection = !catalogSearch.trim() && recentlyViewedProducts.length > 0;
                  const shouldRenderFocusPanel =
                    isCatalogSearchFocused &&
                    !isWishlistOnly &&
                    !isFollowingOnly &&
                    (showRecentSection || showViewedSection);

                  return (
                    <AnimatePresence initial={false}>
                      {shouldRenderFocusPanel && (
                        <motion.div
                          key="catalog-search-focus-panel"
                          variants={AROOS_COLLAPSE_VARIANTS}
                          initial="initial"
                          animate="animate"
                          exit="exit"
                          className="!my-0 overflow-hidden"
                        >
                          <div className="pb-5">
                            <div
                              ref={recentlyViewedSectionRef}
                              className="bg-white border border-neutral-200/80 rounded-2xl p-3 sm:p-3.5 shadow-sm"
                            >
                              <AnimatePresence initial={false}>
                                {showRecentSection && (
                                  <motion.div
                                    key="recent-searches-section"
                                    variants={AROOS_COLLAPSE_VARIANTS}
                                    initial="initial"
                                    animate="animate"
                                    exit="exit"
                                    className="overflow-hidden"
                                  >
                                    <div className={`space-y-2 ${showViewedSection ? 'pb-3' : ''}`}>
                                      <div className="flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-1.5">
                                          <Search className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
                                          <h2 className="text-xs font-bold text-neutral-800 tracking-tight">
                                            Pencarian Terakhir
                                          </h2>
                                        </div>
                                        <div className="flex items-center gap-3">
                                          <button
                                            type="button"
                                            onClick={clearRecentSearches}
                                            className="text-[11px] text-neutral-600 hover:text-neutral-900 underline underline-offset-2 cursor-pointer"
                                          >
                                            Hapus
                                          </button>
                                          {!showViewedSection && (
                                            <button
                                              type="button"
                                              onClick={() => setIsCatalogSearchFocused(false)}
                                              className="p-1 text-neutral-500 hover:text-neutral-900 rounded-lg hover:bg-neutral-100 transition-colors cursor-pointer"
                                              aria-label="Tutup Pencarian Terakhir"
                                            >
                                              <X className="w-3.5 h-3.5" />
                                            </button>
                                          )}
                                        </div>
                                      </div>
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        {recentSearches.map((term) => (
                                          <div
                                            key={`cat-recent-${term}`}
                                            className="inline-flex items-center bg-neutral-50 border border-neutral-200/90 hover:border-neutral-400 rounded-full text-xs text-neutral-700 overflow-hidden"
                                          >
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setCatalogSearch(term);
                                                setIsCatalogSearchFocused(false);
                                              }}
                                              className="px-3 py-1 hover:text-neutral-950 font-medium cursor-pointer truncate max-w-[200px]"
                                            >
                                              {term}
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => removeRecentSearch(term)}
                                              aria-label={`Hapus riwayat ${term}`}
                                              className="pr-2 pl-0.5 py-1 text-neutral-500 hover:text-neutral-900 cursor-pointer"
                                            >
                                              <X className="w-3 h-3" />
                                            </button>
                                          </div>
                                        ))}
                                      </div>
                                    </div>
                                  </motion.div>
                                )}
                              </AnimatePresence>

                              <AnimatePresence initial={false}>
                                {showViewedSection && (
                                  <motion.div
                                    key="recently-viewed-section"
                                    variants={AROOS_COLLAPSE_VARIANTS}
                                    initial="initial"
                                    animate="animate"
                                    exit="exit"
                                    className="overflow-hidden"
                                  >
                                    <div className={`space-y-2 ${showRecentSection ? 'pt-2.5 border-t border-neutral-100' : ''}`}>
                                      <div className="flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-1.5">
                                          <Clock className="w-3.5 h-3.5 text-neutral-600 shrink-0" />
                                          <h2 className="text-xs font-bold text-neutral-800 tracking-tight">
                                            Terakhir Dilihat
                                          </h2>
                                          <span className="text-[11px] text-neutral-600 tabular-nums">
                                            ({recentlyViewedProducts.length})
                                          </span>
                                        </div>
                                        <div className="flex items-center gap-3">
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setRecentlyViewedIds([]);
                                              setIsCatalogSearchFocused(false);
                                            }}
                                            className="text-[11px] text-neutral-600 hover:text-neutral-900 underline underline-offset-2 cursor-pointer"
                                          >
                                            Hapus riwayat
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setIsCatalogSearchFocused(false)}
                                            className="p-1 text-neutral-500 hover:text-neutral-900 rounded-lg hover:bg-neutral-100 transition-colors cursor-pointer"
                                            aria-label="Tutup Terakhir Dilihat"
                                          >
                                            <X className="w-3.5 h-3.5" />
                                          </button>
                                        </div>
                                      </div>
                                      <div className="flex items-center gap-2 overflow-x-auto pb-0.5 no-scrollbar">
                                        {recentlyViewedProducts.map((item) => {
                                          const sold = item.listingStatus === 'sold' || item.stock <= 0;
                                          return (
                                            <button
                                              key={`recent-${item.id}`}
                                              type="button"
                                              onClick={() => {
                                                setIsCatalogSearchFocused(false);
                                                handleSelectProduct(item);
                                              }}
                                              className="group w-44 sm:w-48 shrink-0 text-left bg-neutral-50/70 hover:bg-white border border-neutral-200/80 hover:border-neutral-400 rounded-xl p-1.5 flex items-center gap-2 transition-all cursor-pointer active:scale-[0.98]"
                                            >
                                              <div className="relative w-10 h-10 rounded-lg overflow-hidden bg-neutral-100 shrink-0">
                                                <img
                                                  src={item.image}
                                                  alt={item.name}
                                                  className={`w-full h-full object-cover group-hover:scale-105 transition-transform duration-300 ${
                                                    sold ? 'opacity-55 grayscale-[30%]' : ''
                                                  }`}
                                                  referrerPolicy="no-referrer"
                                                  loading="lazy"
                                                />
                                              </div>
                                              <div className="min-w-0 flex-1">
                                                <p className="text-[11px] font-medium text-neutral-800 truncate leading-tight">
                                                  {item.name}
                                                </p>
                                                <p className="text-[10px] font-bold text-neutral-900 tabular-nums mt-0.5 leading-tight">
                                                  {sold ? 'Terjual' : `Rp ${item.price.toLocaleString('id-ID')}`}
                                                </p>
                                              </div>
                                            </button>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  </motion.div>
                                )}
                              </AnimatePresence>
                            </div>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  );
                })()}

                {isInitialProductsLoading && products.length === 0 ? (
                  <div
                    aria-busy="true"
                    aria-label="Memuat katalog produk"
                    className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-x-3 sm:gap-x-5 lg:gap-x-6 gap-y-6 sm:gap-y-8 lg:gap-y-10"
                  >
                    {Array.from({ length: 12 }).map((_, idx) => (
                      <div key={`catalog-skeleton-${idx}`} className="flex flex-col w-full animate-pulse">
                        <div className="flex items-center gap-2 sm:gap-2.5 mb-1.5 sm:mb-2 py-0.5">
                          <div className="w-6 h-6 sm:w-8 sm:h-8 rounded-full bg-neutral-200 shrink-0" />
                          <div className="flex-1 min-w-0 space-y-1">
                            <div className="h-3 w-24 bg-neutral-200 rounded" />
                            <div className="h-2.5 w-14 bg-neutral-100 rounded" />
                          </div>
                        </div>
                        <div className="aspect-[4/5] w-full bg-neutral-200/80 rounded-xl sm:rounded-2xl mb-2 sm:mb-2.5" />
                        <div className="space-y-1.5 px-0.5">
                          <div className="h-3.5 w-11/12 bg-neutral-200 rounded" />
                          <div className="h-3.5 w-3/5 bg-neutral-200 rounded" />
                          <div className="h-4 w-24 bg-neutral-200 rounded mt-1" />
                          <div className="h-3 w-28 bg-neutral-100 rounded" />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : filteredCatalog.length === 0 ? (
                  (() => {
                    const isOfflineEmpty = !isOnline && products.length === 0;
                    const isCatalogTrulyEmpty =
                      !isWishlistOnly &&
                      !isFollowingOnly &&
                      products.every((p) => p.isActive === false);
                    return (
                      <div className="p-10 sm:p-12 text-center bg-white rounded-3xl border border-neutral-200/80 space-y-3">
                        <ShoppingBag className="w-10 h-10 text-neutral-300 mx-auto" />
                        <p className="text-sm font-semibold text-neutral-800">
                          {isOfflineEmpty
                            ? 'Koneksi Terputus'
                            : isWishlistOnly
                              ? 'Belum ada pakaian di daftar impian (Wishlist) Anda'
                              : isFollowingOnly
                                ? 'Belum ada listing dari lapak yang Anda ikuti'
                                : isCatalogTrulyEmpty
                                  ? 'Belum ada barang di katalog'
                                  : 'Tidak ada produk yang cocok dengan pencarian Anda'}
                        </p>
                        <p className="text-xs text-neutral-500 max-w-sm mx-auto">
                          {isOfflineEmpty
                            ? 'Periksa koneksi internet Anda lalu muat ulang katalog AROOS.'
                            : isWishlistOnly
                              ? 'Ketuk ikon hati pada produk apa pun untuk menyimpannya ke wishlist Anda.'
                              : isFollowingOnly
                                ? 'Jelajahi toko & pengguna lain dan ikuti lapak favorit Anda untuk melihat koleksinya di sini.'
                                : isCatalogTrulyEmpty
                                  ? 'Mulai jual pakaian atau item kurasi Anda sekarang agar tampil di katalog AROOS.'
                                  : 'Coba ubah kata kunci pencarian atau atur ulang filter kategori, ukuran, harga, kondisi, dan kota.'}
                        </p>
                        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                          {isCatalogTrulyEmpty && (
                            <button
                              type="button"
                              onClick={() => {
                                setIsInitialProductsLoading(true);
                                void refreshLiveProducts(true)
                                  .then((list) => setProducts(list))
                                  .catch(() => {})
                                  .finally(() => setIsInitialProductsLoading(false));
                              }}
                              className="px-5 py-2.5 bg-white hover:bg-neutral-50 text-neutral-800 border border-neutral-300 text-xs font-semibold rounded-full transition-all duration-200 active:scale-[0.96] cursor-pointer"
                            >
                              Segarkan Katalog
                            </button>
                          )}
                          <button
                            onClick={() => {
                              if (isOfflineEmpty) {
                                window.location.reload();
                              } else if (isWishlistOnly) {
                                setIsWishlistOnly(false);
                              } else if (isFollowingOnly) {
                                setIsFollowingOnly(false);
                              } else if (isCatalogTrulyEmpty) {
                                handleOpenSellFlow();
                              } else {
                                setCatalogSearch('');
                                handleResetCatalogFilters();
                              }
                            }}
                            className="px-5 py-2.5 bg-neutral-900 text-white text-xs font-semibold rounded-full hover:bg-black transition-all duration-200 active:scale-[0.96] cursor-pointer"
                          >
                            {isOfflineEmpty
                              ? 'Muat Ulang'
                              : isWishlistOnly || isFollowingOnly
                                ? 'Lihat Semua Katalog'
                                : isCatalogTrulyEmpty
                                  ? '+ Jual Barang'
                                  : 'Reset Pencarian & Filter'}
                          </button>
                        </div>
                      </div>
                    );
                  })()
                ) : (
                  <div className="space-y-6">
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-x-3 sm:gap-x-5 lg:gap-x-6 gap-y-6 sm:gap-y-8 lg:gap-y-10">
                      {filteredCatalog.slice(0, visibleCatalogLimit).map(prod => (
                        <ProductCard
                          key={prod.id}
                          product={prod}
                          onSelect={handleSelectProduct}
                          isWishlisted={userProfile.isRegistered && wishlistIds.includes(prod.id)}
                          isOwnProduct={isProductOwnedByUser(prod, userProfile)}
                          onToggleWishlist={handleToggleWishlist}
                          onOpenStore={handleOpenStorefront}
                        />
                      ))}
                    </div>

                    {filteredCatalog.length > visibleCatalogLimit && (
                      <div className="flex flex-col items-center gap-2 pt-2">
                        <p className="text-[11px] text-neutral-500 tabular-nums">
                          Menampilkan {Math.min(visibleCatalogLimit, filteredCatalog.length)} dari{' '}
                          {filteredCatalog.length} produk
                        </p>
                        <button
                          type="button"
                          onClick={() => setVisibleCatalogLimit((prev) => prev + CATALOG_PAGE_SIZE)}
                          className="px-6 py-2.5 bg-white hover:bg-neutral-50 text-neutral-900 border border-neutral-300 rounded-full text-xs font-semibold shadow-xs transition-all active:scale-[0.98] cursor-pointer"
                        >
                          Muat Lebih Banyak
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </motion.div>
          ) : (
            /* HALAMAN JUAL (Jual Barang, Listing Saya, Pesanan Masuk, Laporan) */
            <motion.div
              key="view-seller"
              variants={AROOS_PAGE_VARIANTS}
              initial="initial"
              animate="animate"
              exit="exit"
              transition={AROOS_PAGE_TRANSITION}
              className="pb-24 md:pb-20 space-y-1.5"
            >
              <Suspense
                fallback={
                  <div className="max-w-[1840px] mx-auto px-4 py-12 text-center text-xs text-neutral-600">
                    Memuat studio lapak...
                  </div>
                }
              >
                <SellerHeader
                  activeTab={activeSellerTab}
                  setActiveTab={setActiveSellerTab}
                  listingsCount={products.filter((p) => isProductOwnedByUser(p, userProfile)).length}
                  pendingOrdersCount={sellerIncomingOrders.filter(o => o.orderStatus !== 'selesai' && o.orderStatus !== 'dibatalkan').length}
                />

                <div className="w-full max-w-[1840px] mx-auto px-3.5 sm:px-6 lg:px-8 xl:px-10 space-y-4">
                  <AnimatePresence mode="wait">
                    {(activeSellerTab === 'sell' || activeSellerTab === 'listings') && (
                      <motion.div
                        key={`seller-tab-${activeSellerTab}`}
                        variants={AROOS_TAB_VARIANTS}
                        initial="initial"
                        animate="animate"
                        exit="exit"
                        transition={AROOS_TAB_TRANSITION}
                      >
                        <InventoryManager
                          activeSection={activeSellerTab === 'listings' ? 'listings' : 'sell'}
                          onSwitchSection={(sec) => setActiveSellerTab(sec)}
                          products={products}
                          conversations={liveConversations}
                          ownerProfile={userProfile}
                          sellerBrandName={userProfile.brandName || userProfile.name || 'Lapak Saya'}
                          sellerBrandCity={userProfile.brandCity || 'Indonesia'}
                          sellerId={userProfile.id}
                          sellerAvatar={userProfile.avatarUrl}
                          pendingEditProductId={pendingEditProductId}
                          onClearPendingEdit={() => setPendingEditProductId(null)}
                          onUpdateProduct={handleUpdateProductListing}
                          onAddProduct={handleAddProduct}
                          onToggleActive={handleToggleProductActive}
                          onDeleteProduct={handleDeleteProduct}
                          triggerToast={triggerToast}
                        />
                      </motion.div>
                    )}

                    {activeSellerTab === 'orders' && (
                      <motion.div
                        key="seller-tab-orders"
                        variants={AROOS_TAB_VARIANTS}
                        initial="initial"
                        animate="animate"
                        exit="exit"
                        transition={AROOS_TAB_TRANSITION}
                      >
                        <SellerOrdersPanel
                          orders={sellerIncomingOrders}
                          products={products.filter((p) => isProductOwnedByUser(p, userProfile))}
                          conversations={liveConversations}
                          sellerBrandName={userProfile.brandName || userProfile.name || 'Lapak Saya'}
                          sellerBrandCity={userProfile.brandCity || 'Indonesia'}
                          sellerId={userProfile.id}
                          onUpdateOrder={handleSellerUpdateOrder}
                          onCancelOrder={(orderId, reason) =>
                            handleCancelOrder(orderId, reason, 'seller')
                          }
                          onCreateManualOrder={handleCreateManualSellerOrder}
                          triggerToast={triggerToast}
                        />
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </Suspense>
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      {/* Product Detail Modal */}
      <Suspense fallback={null}>
        <AnimatePresence>
          {activeSelectedProduct && (
            <ProductDetailModal
              key={activeSelectedProduct.id}
              product={activeSelectedProduct}
              onClose={handleCloseProductDetail}
              reviews={reviews}
              onAddReview={handleAddReview}
              onOpenStore={handleOpenStorefront}
              onOpenChat={(brand, ctx, opts) =>
                handleOpenChatWithStore(brand, ctx, activeSelectedProduct.sellerId, opts)
              }
              isRegistered={userProfile.isRegistered}
              isOwnProduct={isProductOwnedByUser(activeSelectedProduct, userProfile)}
              canWriteReview={Boolean(
                userProfile.isRegistered &&
                  !isProductOwnedByUser(activeSelectedProduct, userProfile) &&
                  purchasedProductIds.has(activeSelectedProduct.id)
              )}
              alreadyReviewed={alreadyReviewedSelectedProduct}
              hasPendingPurchase={Boolean(
                userProfile.isRegistered &&
                  !isProductOwnedByUser(activeSelectedProduct, userProfile) &&
                  pendingPurchaseProductIds.has(activeSelectedProduct.id)
              )}
              helpfulVotedIds={helpfulVotedIds}
              onToggleHelpfulReview={handleToggleHelpfulReview}
              currentUserId={userProfile.id}
              currentUserName={userProfile.name}
              currentUserCity={userProfile.buyerProfile?.city || userProfile.brandCity || 'Jakarta'}
              onRequireAuthForReview={() => {
                const target = activeSelectedProduct;
                handleCloseProductDetail();
                requireAuth({ type: 'review', product: target });
              }}
              onFindSimilar={handleFindSimilar}
              isSellerFollowed={
                userProfile.isRegistered &&
                isStoreFollowed(
                  followingStores,
                  activeSelectedProduct.sellerBrandName || activeSelectedProduct.brand,
                  activeSelectedProduct.sellerId
                )
              }
              sellerFollowerCount={getStoreFollowerCount({
                brandName: activeSelectedProduct.sellerBrandName || activeSelectedProduct.brand,
                sellerId: activeSelectedProduct.sellerId,
                users: allUsersList,
                currentProfile: userProfile,
                followingStores: userProfile.isRegistered ? followingStores : [],
              })}
              onToggleFollowSeller={handleToggleFollowStore}
              onOpenFollowers={(brand, sId) => handleOpenFollowersModal(brand, 'followers', sId)}
              onShareProduct={(prod) => {
                triggerToast(
                  'Link Produk Disalin',
                  `Tautan langsung ke "${prod.name}" siap dibagikan.`,
                  'system'
                );
              }}
              onReport={handleOpenReportModal}
              isWishlisted={userProfile.isRegistered && wishlistIds.includes(activeSelectedProduct.id)}
              onToggleWishlist={(e) => handleToggleWishlist(activeSelectedProduct, e)}
            />
          )}
        </AnimatePresence>
      </Suspense>

      {/* Unified User Auth Modal (Single Login & Register, code-split on demand) */}
      {hasMountedUserAuth && (
        <Suspense fallback={null}>
          <UserAuthModal
            isOpen={isUserAuthOpen}
            onClose={() => {
              setIsUserAuthOpen(false);
              setPendingAuthIntent(null);
            }}
            initialMode={authMode}
            onSuccess={handleAuthSuccess}
            onAdminSuccess={(sess) => {
              setIsUserAuthOpen(false);
              setPendingAuthIntent(null);
              handleSetAdminSession({
                token: sess.token,
                expiresAt: sess.expiresAt,
                name: 'Superadmin',
              });
              triggerToast('Superadmin Aktif', 'Selamat datang di panel Superadmin AROOS.', 'system', false);
            }}
            onGoHome={handleGoHome}
          />
        </Suspense>
      )}

      {/* Search & Browse Other Users / Stores Directory Modal */}
      {hasMountedSellerDirectory && (
        <Suspense fallback={null}>
          <SellerDirectoryModal
            isOpen={isSellerDirectoryOpen}
            onClose={() => setIsSellerDirectoryOpen(false)}
            sellers={sellerDirectory}
            initialQuery={catalogSearch}
            followingStores={userProfile.isRegistered ? followingStores : []}
            users={allUsersList}
            currentProfile={userProfile}
            onToggleFollow={handleToggleFollowStore}
            onSelectStore={handleOpenStorefront}
          />
        </Suspense>
      )}

      {/* Store Followers & Following Modal */}
      {activeFollowersModal && (
        <Suspense fallback={null}>
          <FollowersModal
            isOpen={!!followersModal}
            onClose={() => setFollowersModal(null)}
            brandName={activeFollowersModal.brandName}
            initialTab={activeFollowersModal.tab}
            followers={followersModalList}
            followingList={followersModalFollowingList}
            isOwnStore={followersModalTargetIsOwn}
            followingStores={userProfile.isRegistered ? followingStores : []}
            onToggleFollow={handleToggleFollowStore}
            onSelectStore={handleOpenStorefront}
          />
        </Suspense>
      )}

      {/* Buyer Pesanan Saya Modal */}
      {hasMountedOrders && (
        <Suspense fallback={null}>
          <OrdersModal
            isOpen={isOrdersOpen}
            onClose={() => setIsOrdersOpen(false)}
            orders={buyerOrders}
            onConfirmReceived={handleConfirmOrderReceived}
            onCancelOrder={(orderId, reason) =>
              handleCancelOrder(orderId, reason, 'buyer')
            }
            onOpenChat={(brand, ctx) => handleOpenChatWithStore(brand, ctx)}
            onRemindSeller={handleRemindSellerForOrder}
            remindedOrderIds={remindedOrderIds}
            reviewedOrderItemKeys={reviewedOrderItemKeys}
            onBuyAgain={(productName, productId) => {
              setIsOrdersOpen(false);
              const liveProd = productsWithLiveSeller.find((p) => p.id === productId);
              if (
                liveProd &&
                liveProd.isActive !== false &&
                liveProd.stock > 0 &&
                liveProd.listingStatus !== 'sold' &&
                !(liveProd.sellerId && bannedSellerIds.has(liveProd.sellerId))
              ) {
                handleSelectProduct(liveProd);
                return;
              }
              const query = productName.trim();
              if (!query) return;
              setSelectedProduct(null);
              setSelectedStoreTarget(null);
              syncUrlParams({ item: null, toko: null, sid: null });
              setActiveMode('shopper');
              handleResetCatalogFilters();
              setIsWishlistOnly(false);
              setIsFollowingOnly(false);
              setOnlyAvailable(true);
              if (liveProd) {
                setCatalogSearch('');
                setSelectedCategory(liveProd.category);
                setSelectedSubCategory(liveProd.subCategory || 'Semua');
                triggerToast(
                  'Stok Habis',
                  `Stok "${query}" sedang habis. Menampilkan item serupa yang masih tersedia.`,
                  'system',
                  false
                );
              } else {
                setCatalogSearch(query);
              }
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onReviewProduct={(order, productId) => {
              setIsOrdersOpen(false);
              setPostOrderReviewTarget(order);
              setPostOrderReviewInitialProductId(productId);
            }}
          />
        </Suspense>
      )}

      {/* Floating Mobile Bottom Navigation (hidden on Chat page so chat fills the viewport) */}
      {!isChatOpen && (
        <MobileNav
          activeMode={activeMode}
          setActiveMode={handleChangeMode}
          isRegistered={userProfile.isRegistered}
          isChatOpen={isChatOpen}
          onOpenChat={() => handleOpenChatWithStore()}
          onCloseChat={() => {
            setIsChatOpen(false);
            setChatOpenOffer(false);
          }}
          unreadChatCount={userProfile.isRegistered ? unreadChatCount : 0}
          onResetShopperView={() => {
            if (isWishlistOnly) setIsWishlistOnly(false);
          }}
        />
      )}

      {/* Floating Live Chat Launcher (Desktop only; mobile uses MobileNav Chat tab) */}
      {!isChatOpen && (
        <div className="hidden md:block fixed bottom-6 right-6 z-40">
          {(() => {
            const hasUnreadAlert = Boolean(userProfile.isRegistered && unreadChatCount > 0);
            return (
              <button
                onClick={() => handleOpenChatWithStore()}
                className={`group relative flex items-center gap-2 px-4.5 py-3 rounded-full transition-all duration-200 active:scale-95 cursor-pointer ${
                  hasUnreadAlert
                    ? 'bg-red-500/90 hover:bg-red-600/95 text-white shadow-[0_8px_32px_rgba(239,68,68,0.35)] backdrop-blur-xl border border-red-300/50 ring-2 ring-red-400/30 aroos-chat-shake'
                    : 'bg-white/75 hover:bg-white/90 text-neutral-900 shadow-[0_8px_32px_rgba(0,0,0,0.12)] backdrop-blur-2xl border border-white/60 dark:border-white/20'
                }`}
                aria-label="Buka Chat"
              >
                <div className="relative flex items-center">
                  <MessageSquare className={`w-4 h-4 ${hasUnreadAlert ? 'text-white' : 'text-neutral-800'}`} />
                  {hasUnreadAlert && (
                    <span className="absolute -top-1.5 -right-2 bg-white text-red-600 text-[9px] font-bold tabular-nums min-w-[16px] h-4 px-1 rounded-full flex items-center justify-center ring-2 ring-red-600">
                      {unreadChatCount > 99 ? '99+' : unreadChatCount}
                    </span>
                  )}
                </div>
                <span className="text-xs font-semibold tracking-tight">
                  Chat
                </span>
              </button>
            );
          })()}
        </div>
      )}

      {/* Post-Completion Review Prompt Modal */}
      {(postOrderReviewTarget || lastPostOrderReview) && (
        <Suspense fallback={null}>
          <PostOrderReviewModal
            isOpen={Boolean(postOrderReviewTarget)}
            order={(postOrderReviewTarget || lastPostOrderReview) ? (postOrderReviewTarget ?? lastPostOrderReview!.order) : null}
            initialProductId={postOrderReviewTarget ? postOrderReviewInitialProductId : lastPostOrderReview?.initialProductId ?? null}
            reviewedOrderItemKeys={reviewedOrderItemKeys}
            onClose={() => {
              setPostOrderReviewTarget(null);
              setPostOrderReviewInitialProductId(null);
            }}
            reviewerName={userProfile.name || 'Pembeli AROOS'}
            reviewerCity={userProfile.buyerProfile?.city || 'Indonesia'}
            onSubmitReview={async (rev) => {
              await handleAddReview(rev);
            }}
          />
        </Suspense>
      )}

      {/* User / Storefront / Product Report Modal */}
      {(reportTarget || lastReportTarget) && (
        <Suspense fallback={null}>
          <ReportModal
            isOpen={Boolean(reportTarget)}
            onClose={() => setReportTarget(null)}
            target={reportTarget ?? lastReportTarget}
            reporterUserId={userProfile.id || 'guest'}
            reporterUserName={userProfile.name || 'Pengguna AROOS'}
            onSubmitted={() => {
              triggerToast(
                'Laporan Terkirim',
                'Laporan Anda akan ditinjau oleh tim Superadmin.',
                'system',
                true
              );
            }}
          />
        </Suspense>
      )}

      {/* Account & Profile Settings Modal */}
      {hasMountedProfileSettings && (
        <Suspense fallback={null}>
          <ProfileSettingsModal
            isOpen={isProfileSettingsOpen}
            onClose={() => setIsProfileSettingsOpen(false)}
            userProfile={userProfile}
            currentUserAccount={currentUserAccount}
            onProfileUpdated={(updatedAccount) => {
              setCurrentUserAccountState(updatedAccount);
              setCurrentUserAccount(updatedAccount);
              setUserProfile(userAccountToProfile(updatedAccount));
              setAllUsersList((prev) =>
                prev.map((u) => (u.id === updatedAccount.id ? updatedAccount : u))
              );
              triggerToast('Profil Diperbarui', 'Data profil & alamat Anda telah berhasil disimpan.', 'system');
            }}
            onAccountDeleted={() => {
              handleLogout();
              triggerToast(
                'Akun Dihapus',
                'Akun Anda telah dihapus secara permanen dari AROOS.',
                'system',
                false
              );
            }}
          />
        </Suspense>
      )}

      {/* Saved Search Bookmarks Modal (registered users only) */}
      {userProfile.isRegistered && hasMountedBookmarks && (
        <Suspense fallback={null}>
          <SavedBookmarksModal
            isOpen={isBookmarksModalOpen}
            onClose={() => setIsBookmarksModalOpen(false)}
            isRegistered={userProfile.isRegistered}
            savedSearches={savedSearches}
            activeSavedSearchId={activeSavedSearchPreset?.id || null}
            hasSaveableCriteria={hasSaveableCriteria}
            currentSearchLabel={currentSearchLabel}
            onSaveCurrent={handleToggleSaveSearch}
            onSelectBookmark={handleApplySavedSearch}
            onDeleteBookmark={handleDeleteSavedSearch}
            onRequireAuth={() => openAuthModal('login')}
          />
        </Suspense>
      )}

      {/* Clean & Minimalist Footer (hidden on Chat page for clean full-viewport messaging) */}
      {!isChatOpen && (
        <footer className="bg-white border-t border-neutral-200 mt-auto py-2.5 pb-16 md:py-4 md:pb-5">
          <div className="w-full max-w-[1840px] mx-auto px-3.5 sm:px-6 lg:px-8 xl:px-10 flex items-center justify-between gap-3 text-xs text-neutral-500">
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={handleGoHome}
                className="font-black text-[#6e6e6e] hover:text-neutral-900 transition-colors tracking-[-0.05em] text-sm sm:text-base uppercase font-sans cursor-pointer active:scale-95"
                aria-label="AROOS Homepage"
              >
                AROOS
              </button>
              <PWAInstallFooterButton />
            </div>
            <span className="text-neutral-600 text-[11px] font-medium">
              © 2026 AROOS Indonesia.
            </span>
          </div>
        </footer>
      )}

      {/* Offline Fallback Banner */}
      <OfflineIndicator />

    </div>
    </ErrorBoundary>
  );
}
