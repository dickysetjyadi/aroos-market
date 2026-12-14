import React, { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  User, Store, Package, Star, MapPin, Camera,
  Check, Save, Loader2, Search, Eye, EyeOff,
  Users, UserPlus, UserCheck, MessageSquare,
  Layers, X, Flag, ShieldAlert
} from 'lucide-react';
import { BuyerReview, UserAccount, UserProfile, Product, Review } from '../types';
import { ReportTarget } from './ReportModal';
import { setCurrentUserAccount, getCurrentUserAccount } from '../utils/userDb';
import { saveUserToFirestore } from '../services/phoneAuthService';
import { subscribeToBuyerReviewsForBuyer } from '../services/buyerReviewService';
import { isStoreOwnedByUser } from '../utils/ownership';
import { SellerDirectoryEntry } from '../utils/marketplaceSocial';
import { useConfirm } from './ConfirmDialogContext';
import { compressImageForUpload } from '../utils/imageCompression';
import { hashPassword } from '../utils/passwordHash';
import { ProductCard } from './ProductCard';
import { StoreTestimonialsModal } from './StoreTestimonialsModal';
import { AROOS_TAB_TRANSITION, AROOS_TAB_VARIANTS } from '../utils/motionPresets';
import { sanitizeMultiLineInput, sanitizeSingleLineInput } from '../utils/sanitizeInput';
import {
  formatEmailAuthError,
  getCurrentFirebaseUser,
  updateFirebaseUserPassword,
} from '../lib/firebaseAuth';

interface StoreTarget {
  brandName: string;
  sellerId?: string;
}

interface ProfilePageProps {
  userProfile: UserProfile;
  currentUserAccount: UserAccount | null;
  onProfileUpdated: (updatedAccount: UserAccount) => void;
  onGoHome: () => void;
  products: Product[];
  onSelectProduct: (product: Product) => void;
  wishlistIds?: string[];
  onToggleWishlist?: (product: Product, e: React.MouseEvent) => void;
  reviews: Review[];
  storeTarget?: StoreTarget | null;
  sellerEntry?: SellerDirectoryEntry | null;
  isFollowed?: boolean;
  followerCount?: number;
  followingCount?: number;
  onToggleFollow?: (brandName: string, sellerId?: string) => void;
  onOpenChat?: (brandName: string, sellerId?: string) => void;
  onShareStore?: (brandName: string, url: string) => void;
  onOpenFollowers?: (brandName: string, tab?: 'followers' | 'following', sellerId?: string) => void;
  onManageListings?: () => void;
  onAddReview?: (review: Omit<Review, 'id' | 'date' | 'helpfulCount'>) => Promise<void> | void;
  onRequireAuthForReview?: () => void;
  onReportStore?: (target: ReportTarget) => void;
  purchasedProductIds?: string[];
  onToggleHelpful?: (reviewId: string) => void;
  helpfulVotedIds?: string[];
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'AR';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export const ProfilePage: React.FC<ProfilePageProps> = ({
  userProfile,
  currentUserAccount,
  onProfileUpdated,
  onGoHome,
  products,
  onSelectProduct,
  wishlistIds = [],
  onToggleWishlist,
  reviews,
  storeTarget = null,
  sellerEntry = null,
  isFollowed = false,
  followerCount = 0,
  followingCount = 0,
  onToggleFollow,
  onOpenChat,
  onShareStore,
  onOpenFollowers,
  onManageListings,
  onAddReview,
  onRequireAuthForReview,
  onReportStore,
  purchasedProductIds = [],
  onToggleHelpful,
  helpfulVotedIds = [],
}) => {
  const confirm = useConfirm();

  const isOwnStore =
    !storeTarget ||
    isStoreOwnedByUser(storeTarget.brandName, storeTarget.sellerId, userProfile);

  const [activeTab, setActiveTab] = useState<'listings' | 'buyer_reviews' | 'edit'>('listings');
  const [listingSearch, setListingSearch] = useState('');
  const [isTestimonialsModalOpen, setIsTestimonialsModalOpen] = useState(false);
  const [buyerReviews, setBuyerReviews] = useState<BuyerReview[]>([]);

  // Edit profile states (own store only)
  const [name, setName] = useState(userProfile.name || '');
  const [brandName, setBrandName] = useState(userProfile.brandName || userProfile.name || '');
  const [brandDescription, setBrandDescription] = useState(
    currentUserAccount?.sellerProfile?.brandDescription ||
      userProfile.sellerProfile?.brandDescription ||
      ''
  );
  const [phone, setPhone] = useState(currentUserAccount?.phone || userProfile.phone || '');
  const [city, setCity] = useState(
    currentUserAccount?.buyerProfile?.city ||
      userProfile.buyerProfile?.city ||
      userProfile.brandCity ||
      'Jakarta Selatan'
  );
  const [address, setAddress] = useState(
    currentUserAccount?.buyerProfile?.address || userProfile.buyerProfile?.address || ''
  );
  const [postalCode, setPostalCode] = useState(
    currentUserAccount?.buyerProfile?.postalCode || userProfile.buyerProfile?.postalCode || ''
  );
  const [avatarUrl, setAvatarUrl] = useState(currentUserAccount?.avatarUrl || userProfile.avatarUrl || '');
  const [newPassword, setNewPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [currentPasswordForChange, setCurrentPasswordForChange] = useState('');
  const [needsCurrentPasswordForChange, setNeedsCurrentPasswordForChange] = useState(false);

  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [avatarError, setAvatarError] = useState(false);

  useEffect(() => {
    setAvatarError(false);
    setListingSearch('');
    if (!isOwnStore && activeTab === 'edit') {
      setActiveTab('listings');
    }
  }, [isOwnStore, storeTarget?.brandName, storeTarget?.sellerId]);

  useEffect(() => {
    setName(userProfile.name || '');
    setBrandName(userProfile.brandName || userProfile.name || '');
    setBrandDescription(
      currentUserAccount?.sellerProfile?.brandDescription ||
        userProfile.sellerProfile?.brandDescription ||
        ''
    );
    setPhone(currentUserAccount?.phone || userProfile.phone || '');
    setCity(
      currentUserAccount?.buyerProfile?.city ||
        userProfile.buyerProfile?.city ||
        userProfile.brandCity ||
        'Jakarta Selatan'
    );
    setAddress(
      currentUserAccount?.buyerProfile?.address || userProfile.buyerProfile?.address || ''
    );
    setPostalCode(
      currentUserAccount?.buyerProfile?.postalCode || userProfile.buyerProfile?.postalCode || ''
    );
    setAvatarUrl(currentUserAccount?.avatarUrl || userProfile.avatarUrl || '');
  }, [userProfile, currentUserAccount]);

  const targetSellerId = isOwnStore
    ? userProfile.id
    : storeTarget?.sellerId || sellerEntry?.sellerId;

  const targetBrandName = isOwnStore
    ? userProfile.brandName || userProfile.name || 'Lapak Saya'
    : storeTarget?.brandName || sellerEntry?.brandName || 'Toko AROOS';

  const displayOwnerName = isOwnStore
    ? userProfile.name
    : sellerEntry?.ownerName;

  const displayCity = isOwnStore
    ? city || userProfile.brandCity || 'Indonesia'
    : sellerEntry?.city ||
      products.find(
        (p) =>
          p.isActive !== false &&
          ((targetSellerId && p.sellerId === targetSellerId) ||
            (p.sellerBrandName || p.brand || '').toLowerCase().trim() ===
              targetBrandName.toLowerCase().trim())
      )?.brandCity ||
      'Indonesia';

  const displayAvatarUrl = isOwnStore ? avatarUrl : sellerEntry?.avatarUrl || '';

  const storeListings = useMemo(() => {
    const normalizedTarget = targetBrandName.toLowerCase().trim();
    return products.filter((p) => {
      if (p.isActive === false) return false;
      if (targetSellerId && p.sellerId) {
        return p.sellerId === targetSellerId;
      }
      if (!targetSellerId) {
        const bName = (p.sellerBrandName || p.brand || '').toLowerCase().trim();
        return Boolean(normalizedTarget) && bName === normalizedTarget;
      }
      // If targetSellerId is known but product lacks sellerId, match by brand name only for legacy compatibility
      const bName = (p.sellerBrandName || p.brand || '').toLowerCase().trim();
      return Boolean(normalizedTarget) && bName === normalizedTarget;
    });
  }, [products, targetSellerId, targetBrandName]);

  const filteredListings = useMemo(() => {
    const q = listingSearch.trim().toLowerCase();
    if (!q) return storeListings;
    return storeListings.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        (p.subCategory || '').toLowerCase().includes(q) ||
        (p.material || '').toLowerCase().includes(q)
    );
  }, [storeListings, listingSearch]);

  const storeProductById = useMemo(() => {
    const map = new Map<string, Product>();
    storeListings.forEach((p) => map.set(p.id, p));
    return map;
  }, [storeListings]);

  const storeTestimonials = useMemo(() => {
    return reviews.filter((r) => storeProductById.has(r.productId));
  }, [reviews, storeProductById]);

  const averageRating = useMemo(() => {
    if (storeTestimonials.length > 0) {
      const avg =
        storeTestimonials.reduce((acc, r) => acc + r.rating, 0) / storeTestimonials.length;
      return avg.toFixed(1);
    }
    const ratedListings = storeListings.filter((p) => (p.reviewsCount || 0) > 0 && p.rating > 0);
    if (ratedListings.length > 0) {
      const avg =
        ratedListings.reduce((acc, p) => acc + p.rating, 0) / ratedListings.length;
      return avg.toFixed(1);
    }
    return '0';
  }, [storeTestimonials, storeListings]);

  // Scoped real-time listener for public seller-to-buyer testimonials
  useEffect(() => {
    if (!targetSellerId) {
      setBuyerReviews([]);
      return;
    }
    const unsubscribe = subscribeToBuyerReviewsForBuyer(targetSellerId, setBuyerReviews);
    return () => {
      unsubscribe();
    };
  }, [targetSellerId]);

  // If viewing another user's profile who has no active listings yet but has buyer reviews, focus buyer reviews tab
  useEffect(() => {
    if (!isOwnStore && storeListings.length === 0 && buyerReviews.length > 0 && activeTab === 'listings') {
      setActiveTab('buyer_reviews');
    }
  }, [isOwnStore, storeListings.length, buyerReviews.length, activeTab]);

  const totalReviewsCount = storeTestimonials.length + buyerReviews.length;

  const combinedAverageRating = useMemo(() => {
    if (totalReviewsCount > 0) {
      const sum =
        storeTestimonials.reduce((acc, r) => acc + r.rating, 0) +
        buyerReviews.reduce((acc, r) => acc + r.rating, 0);
      return (sum / totalReviewsCount).toFixed(1);
    }
    return '0';
  }, [totalReviewsCount, storeTestimonials, buyerReviews]);

  const hitAndRunCount = useMemo(
    () => buyerReviews.filter((r) => r.outcomeTag === 'No-Show / Hit & Run').length,
    [buyerReviews]
  );

  const handleAvatarFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) {
      setErrorMessage('Ukuran foto maksimal 25MB.');
      return;
    }
    try {
      const compressed = await compressImageForUpload(file, {
        maxDimension: 360,
        quality: 0.72,
        maxDataUrlLength: 195_000,
      });
      setAvatarUrl(compressed);
      setAvatarError(false);
      setErrorMessage('');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal memproses foto profil.');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');
    setSuccessMessage('');

    if (!name.trim()) {
      setErrorMessage('Nama lengkap wajib diisi.');
      return;
    }
    if (!phone.trim()) {
      setErrorMessage('Nomor HP / WhatsApp wajib diisi.');
      return;
    }
    if (!city.trim()) {
      setErrorMessage('Kota / Kabupaten wajib dipilih.');
      return;
    }
    if (!address.trim()) {
      setErrorMessage('Alamat lengkap wajib diisi.');
      return;
    }
    if (newPassword && newPassword.length < 8) {
      setErrorMessage('Kata sandi baru minimal 8 karakter.');
      return;
    }
    if (newPassword && needsCurrentPasswordForChange && !currentPasswordForChange) {
      setErrorMessage('Masukkan kata sandi saat ini untuk mengonfirmasi perubahan kata sandi.');
      return;
    }

    const ok = await confirm({
      title: 'Simpan Profil & Alamat',
      message: `Simpan perubahan profil untuk ${name.trim()}?`,
      confirmLabel: 'Simpan',
    });
    if (!ok) return;

    setIsSaving(true);
    try {
      const currentAcc = currentUserAccount || getCurrentUserAccount();
      if (!currentAcc) {
        throw new Error('Akun pengguna tidak ditemukan.');
      }

      const fbUser = getCurrentFirebaseUser();
      const hasFirebaseEmailSession = Boolean(fbUser && !fbUser.isAnonymous && fbUser.email);
      let clearLegacyPassword = false;

      if (newPassword && hasFirebaseEmailSession) {
        try {
          await updateFirebaseUserPassword(
            newPassword,
            currentPasswordForChange || undefined
          );
          clearLegacyPassword = true;
        } catch (pwErr) {
          const formatted = formatEmailAuthError(pwErr);
          if (formatted.requiresRecentLogin) {
            setNeedsCurrentPasswordForChange(true);
            setErrorMessage(formatted.message);
            setIsSaving(false);
            return;
          }
          throw new Error(formatted.message);
        }
      }

      const trimmedCity = sanitizeSingleLineInput(
        city.trim() || currentAcc.sellerProfile?.brandCity || 'Jakarta',
        80
      ).trim() || 'Jakarta';
      const trimmedAddress = sanitizeMultiLineInput(address, 400).trim();
      const trimmedPostal = sanitizeSingleLineInput(postalCode, 20).trim();
      const cleanName = sanitizeSingleLineInput(name, 80).trim();
      const cleanBrandName = sanitizeSingleLineInput(brandName, 80).trim() || cleanName;
      const cleanBrandDesc = sanitizeMultiLineInput(brandDescription, 300).trim();
      const cleanPhone = sanitizeSingleLineInput(phone.trim() || currentAcc.phone || '', 30).trim();
      const existingSavedAddresses = currentAcc.buyerProfile?.savedAddresses || [];
      const nextSavedAddresses =
        trimmedAddress && !existingSavedAddresses.includes(trimmedAddress)
          ? [trimmedAddress, ...existingSavedAddresses].slice(0, 5)
          : existingSavedAddresses;

      const nextPassword =
        newPassword && !hasFirebaseEmailSession
          ? (await hashPassword(newPassword)).slice(0, 200)
          : '';

      const phoneChanged =
        phone.trim().replace(/\D/g, '') !== (currentAcc.phone || '').replace(/\D/g, '');

      const updatedAccount: UserAccount = {
        ...currentAcc,
        name: cleanName,
        phone: cleanPhone,
        phoneVerified: phoneChanged ? false : Boolean(currentAcc.phoneVerified),
        avatarUrl: avatarUrl.trim(),
        password: nextPassword,
        roles: Array.from(new Set([...(currentAcc.roles || ['buyer']), 'seller'])),
        buyerProfile: {
          ...currentAcc.buyerProfile,
          address: trimmedAddress,
          city: trimmedCity,
          postalCode: trimmedPostal,
          savedAddresses: nextSavedAddresses,
        },
        sellerProfile: {
          brandName: cleanBrandName,
          brandCity: sanitizeSingleLineInput(trimmedCity || currentAcc.sellerProfile?.brandCity || 'Bandung', 80).trim() || 'Bandung',
          brandDescription: cleanBrandDesc,
          planId: currentAcc.sellerProfile?.planId || 'starter',
          registeredAt: currentAcc.sellerProfile?.registeredAt || new Date().toISOString().split('T')[0],
          verifiedBrand: true,
        },
      };

      const savedAccount = await saveUserToFirestore(updatedAccount, {
        clearLegacyPassword,
      });
      setCurrentUserAccount(savedAccount);
      onProfileUpdated(savedAccount);

      setSuccessMessage('Profil & Alamat berhasil diperbarui.');
      setNewPassword('');
      setCurrentPasswordForChange('');
      setNeedsCurrentPasswordForChange(false);
      setTimeout(() => setSuccessMessage(''), 3000);
    } catch (err: unknown) {
      console.error('Update profile error:', err);
      const msg = err instanceof Error ? err.message : '';
      setErrorMessage(msg || 'Gagal menyimpan profil.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#fafafa] pb-24 pt-0">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 space-y-6">
        {/* Profile / Storefront Header Card */}
        <div className="bg-white rounded-3xl border border-neutral-200/90 shadow-sm p-5 sm:p-7 flex flex-col sm:flex-row items-center gap-4 sm:gap-6">
          <div className="relative w-24 h-24 sm:w-28 sm:h-28 rounded-full overflow-hidden bg-neutral-900 text-white flex items-center justify-center text-3xl font-extrabold uppercase shrink-0 shadow-md border-4 border-white">
            {displayAvatarUrl && !avatarError ? (
              <img
                src={displayAvatarUrl}
                alt={targetBrandName}
                onError={() => setAvatarError(true)}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            ) : (
              <span>{targetBrandName ? targetBrandName.slice(0, 2).toUpperCase() : 'U'}</span>
            )}
          </div>

          <div className="flex-1 min-w-0 text-center sm:text-left space-y-2 w-full">
            <div className="flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
              <div className="min-w-0">
                <h1 className="text-xl sm:text-2xl font-extrabold text-neutral-900 tracking-tight leading-tight truncate">
                  {targetBrandName}
                </h1>
                {displayOwnerName &&
                  displayOwnerName.toLowerCase().trim() !== targetBrandName.toLowerCase().trim() && (
                    <p className="text-xs text-neutral-500 mt-0.5 truncate">
                      @{displayOwnerName}
                    </p>
                  )}
              </div>

              {/* Action Cluster */}
              {isOwnStore ? (
                <div className="flex flex-wrap items-center justify-center sm:justify-end gap-2 shrink-0">
                  {onManageListings && (
                    <button
                      type="button"
                      onClick={onManageListings}
                      className="inline-flex items-center justify-center gap-1.5 h-9 px-4 bg-neutral-900 hover:bg-black text-white rounded-full text-xs font-semibold transition-all cursor-pointer whitespace-nowrap"
                    >
                      <Layers className="w-3.5 h-3.5 shrink-0" />
                      <span>Kelola Lapak</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-center sm:justify-end gap-2 shrink-0">
                  {onToggleFollow && (
                    <button
                      type="button"
                      onClick={() => onToggleFollow(targetBrandName, targetSellerId)}
                      className={`inline-flex items-center justify-center gap-1.5 h-9 px-3.5 sm:px-4 rounded-full text-xs font-semibold transition-all active:scale-95 cursor-pointer whitespace-nowrap border ${
                        isFollowed
                          ? 'bg-neutral-100 text-neutral-900 border-neutral-300 hover:bg-neutral-200/70'
                          : 'bg-red-600 hover:bg-red-700 text-white border-red-600 shadow-2xs'
                      }`}
                    >
                      {isFollowed ? (
                        <>
                          <UserCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          <span>Mengikuti</span>
                        </>
                      ) : (
                        <>
                          <UserPlus className="w-3.5 h-3.5 shrink-0" />
                          <span>Ikuti</span>
                        </>
                      )}
                    </button>
                  )}
                  {onOpenChat && (
                    <button
                      type="button"
                      onClick={() => onOpenChat(targetBrandName, targetSellerId)}
                      className="inline-flex items-center justify-center gap-1.5 h-9 px-3.5 sm:px-4 bg-white hover:bg-neutral-50 text-neutral-900 border border-neutral-200 hover:border-neutral-300 shadow-2xs rounded-full text-xs font-semibold transition-all active:scale-95 cursor-pointer whitespace-nowrap"
                    >
                      <MessageSquare className="w-3.5 h-3.5 shrink-0 text-neutral-800" />
                      <span>Chat</span>
                    </button>
                  )}
                  {onReportStore && (
                    <button
                      type="button"
                      onClick={() =>
                        onReportStore({
                          reportedUserId: targetSellerId || targetBrandName,
                          reportedUserName: targetBrandName,
                          source: 'storefront',
                        })
                      }
                      className="inline-flex items-center justify-center gap-1.5 h-9 px-3.5 bg-neutral-100 hover:bg-red-50 text-neutral-700 hover:text-red-600 border border-neutral-200 hover:border-red-200 rounded-full text-xs font-semibold transition-all active:scale-95 cursor-pointer whitespace-nowrap"
                      title="Laporkan Toko"
                    >
                      <Flag className="w-3.5 h-3.5 shrink-0" />
                      <span>Laporkan</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {(isOwnStore ? brandDescription : sellerEntry?.description) && (
              <p className="text-xs text-neutral-600 max-w-2xl leading-relaxed whitespace-pre-wrap break-words">
                {isOwnStore ? brandDescription : sellerEntry?.description}
              </p>
            )}

            <div className="flex flex-col sm:flex-row sm:flex-wrap items-center justify-center sm:justify-start gap-x-5 gap-y-1.5 pt-0.5 text-[11px] sm:text-xs text-neutral-600 font-medium">
              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-3.5 gap-y-1">
                <span className="inline-flex items-center gap-1 text-neutral-500">
                  <MapPin className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                  <span>{displayCity}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setIsTestimonialsModalOpen(true)}
                  className="inline-flex items-center gap-1 tabular-nums hover:text-neutral-950 hover:underline cursor-pointer"
                  title="Lihat semua ulasan"
                >
                  <Star
                    className={`w-3.5 h-3.5 shrink-0 ${
                      totalReviewsCount > 0
                        ? 'text-amber-500 fill-amber-500'
                        : 'text-neutral-300 fill-neutral-200'
                    }`}
                  />
                  <span className="font-semibold text-neutral-900">
                    {totalReviewsCount > 0 ? combinedAverageRating : '0'}
                  </span>
                  <span className="text-neutral-500">({totalReviewsCount} Ulasan)</span>
                </button>
                {hitAndRunCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setIsTestimonialsModalOpen(true)}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-50 hover:bg-red-100 text-red-700 font-semibold cursor-pointer tabular-nums text-[10px]"
                    title="Lihat detail laporan Hit & Run dari penjual"
                  >
                    <ShieldAlert className="w-3 h-3 shrink-0" />
                    <span>{hitAndRunCount}x Hit &amp; Run</span>
                  </button>
                )}
              </div>

              <div className="flex items-center justify-center sm:justify-start gap-x-3.5">
                {onOpenFollowers ? (
                  <button
                    type="button"
                    onClick={() => onOpenFollowers(targetBrandName, 'followers', targetSellerId)}
                    className="inline-flex items-center gap-1 hover:text-neutral-950 hover:underline cursor-pointer tabular-nums text-neutral-700"
                  >
                    <Users className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                    <span>
                      <strong className="text-neutral-900 font-semibold">{followerCount}</strong> Pengikut
                    </span>
                  </button>
                ) : (
                  <span className="inline-flex items-center gap-1 tabular-nums text-neutral-700">
                    <Users className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                    <span>
                      <strong className="text-neutral-900 font-semibold">{followerCount}</strong> Pengikut
                    </span>
                  </span>
                )}
                {onOpenFollowers ? (
                  <button
                    type="button"
                    onClick={() => onOpenFollowers(targetBrandName, 'following', targetSellerId)}
                    className="inline-flex items-center hover:text-neutral-950 hover:underline cursor-pointer tabular-nums text-neutral-700"
                  >
                    <span>
                      <strong className="text-neutral-900 font-semibold">{followingCount}</strong> Mengikuti
                    </span>
                  </button>
                ) : (
                  <span className="inline-flex items-center tabular-nums text-neutral-700">
                    <span>
                      <strong className="text-neutral-900 font-semibold">{followingCount}</strong> Mengikuti
                    </span>
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center gap-2 border-b border-neutral-200 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setActiveTab('listings')}
            className={`px-5 py-3 text-xs font-bold transition-all border-b-2 cursor-pointer whitespace-nowrap flex items-center gap-2 tabular-nums ${
              activeTab === 'listings'
                ? 'border-neutral-900 text-neutral-950'
                : 'border-transparent text-neutral-400 hover:text-neutral-700'
            }`}
          >
            <Package className="w-4 h-4" />
            <span>{isOwnStore ? `Listing Saya (${storeListings.length})` : `Listing (${storeListings.length})`}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('buyer_reviews')}
            className={`px-5 py-3 text-xs font-bold transition-all border-b-2 cursor-pointer whitespace-nowrap flex items-center gap-2 tabular-nums ${
              activeTab === 'buyer_reviews'
                ? 'border-neutral-900 text-neutral-950'
                : 'border-transparent text-neutral-400 hover:text-neutral-700'
            }`}
          >
            <Star className="w-4 h-4" />
            <span>Ulasan ({totalReviewsCount})</span>
          </button>

          {isOwnStore && (
            <button
              type="button"
              onClick={() => setActiveTab('edit')}
              className={`px-5 py-3 text-xs font-bold transition-all border-b-2 cursor-pointer whitespace-nowrap flex items-center gap-2 ${
                activeTab === 'edit'
                  ? 'border-neutral-900 text-neutral-950'
                  : 'border-transparent text-neutral-400 hover:text-neutral-700'
              }`}
            >
              <User className="w-4 h-4" />
              <span>Edit Profil &amp; Alamat Wajib</span>
            </button>
          )}
        </div>

        <AnimatePresence mode="wait" initial={false}>
        {/* Tab 1: Listings */}
        {activeTab === 'listings' && (
          <motion.div
            key="profile-tab-listings"
            variants={AROOS_TAB_VARIANTS}
            initial="initial"
            animate="animate"
            exit="exit"
            transition={AROOS_TAB_TRANSITION}
            className="space-y-4"
          >
            {storeListings.length > 0 && (
              <div className="relative max-w-md">
                <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  maxLength={100}
                  value={listingSearch}
                  onChange={(e) => setListingSearch(sanitizeSingleLineInput(e.target.value, 100))}
                  placeholder={`Cari produk di ${isOwnStore ? 'lapak saya' : targetBrandName}...`}
                  className="w-full pl-10 pr-8 py-2 bg-white border border-neutral-200 rounded-full text-xs font-medium text-neutral-900 focus:outline-none focus:border-neutral-900 transition-colors"
                />
                {listingSearch && (
                  <button
                    type="button"
                    onClick={() => setListingSearch('')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 cursor-pointer"
                    aria-label="Hapus pencarian listing"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            {filteredListings.length === 0 ? (
              <div className="bg-white rounded-3xl border border-neutral-200/90 p-12 text-center space-y-3">
                <Store className="w-10 h-10 text-neutral-300 mx-auto" />
                <h3 className="text-sm font-bold text-neutral-950">
                  {listingSearch ? 'Produk Tidak Ditemukan' : 'Belum Ada Listing'}
                </h3>
                <p className="text-xs text-neutral-500 max-w-sm mx-auto">
                  {listingSearch
                    ? 'Coba ubah kata kunci pencarian Anda.'
                    : isOwnStore
                      ? 'Anda belum menambahkan produk ke lapak Anda. Mulai jual koleksi pre-loved atau baru Anda sekarang.'
                      : 'Toko ini belum memiliki produk aktif yang ditayangkan.'}
                </p>
                {listingSearch && (
                  <button
                    type="button"
                    onClick={() => setListingSearch('')}
                    className="px-4 py-2 bg-neutral-900 text-white text-xs font-semibold rounded-full hover:bg-black cursor-pointer"
                  >
                    Reset Pencarian
                  </button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                {filteredListings.map((p) => (
                  <ProductCard
                    key={p.id}
                    product={p}
                    onSelect={onSelectProduct}
                    isOwnProduct={isOwnStore}
                    isWishlisted={wishlistIds.includes(p.id)}
                    onToggleWishlist={isOwnStore ? undefined : onToggleWishlist}
                  />
                ))}
              </div>
            )}
          </motion.div>
        )}

        {/* Tab 2: Edit Profil & Alamat Wajib (Owner Only) */}
        {isOwnStore && activeTab === 'edit' && (
          <motion.div
            key="profile-tab-edit"
            variants={AROOS_TAB_VARIANTS}
            initial="initial"
            animate="animate"
            exit="exit"
            transition={AROOS_TAB_TRANSITION}
            className="bg-white rounded-3xl border border-neutral-200/90 shadow-sm p-6 sm:p-8"
          >
            <form onSubmit={handleSave} className="space-y-5 max-w-2xl">
              <div>
                <h3 className="text-sm font-bold text-neutral-900 font-mono">
                  Pengaturan Profil &amp; Alamat Pengiriman Wajib
                </h3>
              </div>

              {errorMessage && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-2xl text-xs text-red-600 font-medium">
                  {errorMessage}
                </div>
              )}
              {successMessage && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-2xl text-xs text-emerald-700 font-medium flex items-center gap-2">
                  <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{successMessage}</span>
                </div>
              )}

              <div className="flex items-center gap-4 py-2">
                <div className="w-16 h-16 rounded-full overflow-hidden bg-neutral-900 text-white flex items-center justify-center font-bold text-xl uppercase shrink-0 border border-neutral-200">
                  {avatarUrl && !avatarError ? (
                    <img src={avatarUrl} alt="" onError={() => setAvatarError(true)} referrerPolicy="no-referrer" className="w-full h-full object-cover" />
                  ) : (
                    <span>{name ? name[0] : 'U'}</span>
                  )}
                </div>
                <div>
                  <label htmlFor="profile-avatar-upload" className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-neutral-100 hover:bg-neutral-200 rounded-xl text-xs font-bold text-neutral-800 transition-colors cursor-pointer">
                    <Camera className="w-3.5 h-3.5" />
                    <span>Ubah Foto Profil</span>
                  </label>
                  <input id="profile-avatar-upload" type="file" accept="image/*" onChange={handleAvatarFile} className="hidden" />
                  <p className="text-[11px] text-neutral-400 mt-1">Maksimal ukuran file 2MB.</p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="font-semibold text-neutral-700 block mb-1">
                    Nama Lengkap <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={name}
                    onChange={(e) => setName(sanitizeSingleLineInput(e.target.value, 80))}
                    placeholder="Nama Lengkap"
                    className="w-full px-3.5 py-2.5 bg-neutral-50 border border-neutral-200 rounded-2xl text-neutral-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-400/40 font-medium"
                  />
                </div>

                <div>
                  <label className="font-semibold text-neutral-700 block mb-1">
                    Email Akun
                  </label>
                  <input
                    type="email"
                    value={userProfile.email}
                    readOnly
                    disabled
                    className="w-full px-3.5 py-2.5 bg-neutral-100 border border-neutral-200 rounded-2xl text-neutral-500 font-medium cursor-not-allowed"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="font-semibold text-neutral-700 block mb-1">
                    Nomor HP / WhatsApp <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="tel"
                    required
                    maxLength={30}
                    value={phone}
                    onChange={(e) => setPhone(sanitizeSingleLineInput(e.target.value, 30))}
                    placeholder="Contoh: 081298765432"
                    className="w-full px-3.5 py-2.5 bg-neutral-50 border border-neutral-200 rounded-2xl text-neutral-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-400/40 font-medium"
                  />
                </div>

                <div>
                  <label className="font-semibold text-neutral-700 block mb-1">
                    Kota / Kabupaten <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={city}
                    onChange={(e) => setCity(sanitizeSingleLineInput(e.target.value, 80))}
                    placeholder="Contoh: Jakarta Selatan"
                    className="w-full px-3.5 py-2.5 bg-neutral-50 border border-neutral-200 rounded-2xl text-neutral-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-400/40 font-medium"
                  />
                </div>
              </div>

              <div className="text-xs">
                <label className="font-semibold text-neutral-700 block mb-1">
                  Alamat Lengkap <span className="text-red-500">*</span>
                </label>
                <textarea
                  required
                  rows={3}
                  maxLength={400}
                  value={address}
                  onChange={(e) => setAddress(sanitizeMultiLineInput(e.target.value, 400))}
                  placeholder="Contoh: Jl. Senopati No. 42, RT 01/RW 03, Kebayoran Baru"
                  className="w-full px-3.5 py-2.5 bg-neutral-50 border border-neutral-200 rounded-2xl text-neutral-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-400/40 font-medium resize-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="font-semibold text-neutral-700 block mb-1">
                    Kode Pos (Opsional)
                  </label>
                  <input
                    type="text"
                    maxLength={20}
                    value={postalCode}
                    onChange={(e) => setPostalCode(sanitizeSingleLineInput(e.target.value, 20))}
                    placeholder="Contoh: 12110"
                    className="w-full px-3.5 py-2.5 bg-neutral-50 border border-neutral-200 rounded-2xl text-neutral-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-400/40 font-medium"
                  />
                </div>

                <div>
                  <label className="font-semibold text-neutral-700 block mb-1">
                    Nama Brand / Toko
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    value={brandName}
                    onChange={(e) => setBrandName(sanitizeSingleLineInput(e.target.value, 80))}
                    placeholder="Nama Toko"
                    className="w-full px-3.5 py-2.5 bg-neutral-50 border border-neutral-200 rounded-2xl text-neutral-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-400/40 font-medium"
                  />
                </div>
              </div>

              <div className="text-xs">
                <label className="font-semibold text-neutral-700 block mb-1">
                  Deskripsi Singkat Toko (Opsional)
                </label>
                <textarea
                  rows={2}
                  maxLength={300}
                  value={brandDescription}
                  onChange={(e) => setBrandDescription(sanitizeMultiLineInput(e.target.value, 300))}
                  placeholder="Ceritakan koleksi atau catatan pengiriman toko Anda..."
                  className="w-full px-3.5 py-2.5 bg-neutral-50 border border-neutral-200 rounded-2xl text-neutral-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-400/40 font-medium resize-none"
                />
              </div>

              <div className="text-xs space-y-2.5 max-w-sm">
                <div>
                  <label className="font-semibold text-neutral-700 block mb-1">
                    Kata Sandi Baru (Opsional · Min. 8 karakter)
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      maxLength={128}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Kosongkan jika tidak diubah"
                      className="w-full pl-3.5 pr-10 py-2.5 bg-neutral-50 border border-neutral-200 rounded-2xl text-neutral-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-400/40"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-600 p-1 cursor-pointer"
                      aria-label="Tampilkan atau sembunyikan kata sandi"
                    >
                      {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                {newPassword && needsCurrentPasswordForChange && (
                  <div>
                    <label className="font-semibold text-neutral-700 block mb-1">
                      Kata Sandi Saat Ini
                    </label>
                    <input
                      type="password"
                      maxLength={128}
                      value={currentPasswordForChange}
                      onChange={(e) => setCurrentPasswordForChange(e.target.value)}
                      placeholder="Masukkan kata sandi saat ini"
                      className="w-full px-3.5 py-2.5 bg-neutral-50 border border-neutral-200 rounded-2xl text-neutral-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-400/40"
                    />
                  </div>
                )}
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-6 py-3 bg-neutral-900 hover:bg-black text-white font-semibold text-xs rounded-2xl shadow-sm transition-all active:scale-[0.98] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {isSaving ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Menyimpan Perubahan...</span>
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4" />
                      <span>Simpan Profil Wajib</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </motion.div>
        )}

        {/* Tab: Ulasan (Unified Buyer & Seller Reviews) */}
        {activeTab === 'buyer_reviews' && (
          <motion.div
            key="profile-tab-reviews"
            variants={AROOS_TAB_VARIANTS}
            initial="initial"
            animate="animate"
            exit="exit"
            transition={AROOS_TAB_TRANSITION}
            className="space-y-4"
          >
            <div className="bg-white rounded-3xl border border-neutral-200/90 p-5 sm:p-6 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200/70 flex items-center justify-center shrink-0">
                  <Star
                    className={`w-6 h-6 ${
                      totalReviewsCount > 0
                        ? 'text-amber-500 fill-amber-400'
                        : 'text-neutral-300 fill-neutral-200'
                    }`}
                  />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xl font-extrabold text-neutral-900 tabular-nums">
                      {totalReviewsCount > 0 ? combinedAverageRating : '0'}
                    </span>
                    <span className="text-xs text-neutral-500 font-medium">
                      dari {totalReviewsCount} ulasan
                    </span>
                    {hitAndRunCount > 0 && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200 text-[11px] font-semibold">
                        <ShieldAlert className="w-3 h-3" />
                        <span>{hitAndRunCount}x No-Show / Hit &amp; Run</span>
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-neutral-500 mt-0.5">
                    Semua ulasan transaksi pengguna dari penjual maupun pembeli.
                  </p>
                </div>
              </div>

              {totalReviewsCount > 0 && (
                <button
                  type="button"
                  onClick={() => setIsTestimonialsModalOpen(true)}
                  className="px-4 py-2 bg-neutral-100 hover:bg-neutral-200 text-neutral-900 rounded-full text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap self-start sm:self-auto"
                >
                  Lihat Ringkasan &amp; Filter
                </button>
              )}
            </div>

            {totalReviewsCount === 0 ? (
              <div className="bg-white rounded-3xl border border-neutral-200/90 p-10 sm:p-12 text-center space-y-2.5">
                <Star className="w-9 h-9 text-neutral-300 mx-auto" />
                <h3 className="text-sm font-bold text-neutral-900">
                  Belum Ada Ulasan
                </h3>
                <p className="text-xs text-neutral-500 max-w-sm mx-auto">
                  Ulasan transaksi dari penjual maupun pembeli akan muncul di sini.
                </p>
              </div>
            ) : (
              <div className="bg-white rounded-3xl border border-neutral-200/90 p-5 sm:p-6 divide-y divide-neutral-100 shadow-2xs space-y-4">
                {buyerReviews.map((rev) => (
                  <div key={`buyer-${rev.id}`} className="pt-4 first:pt-0 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2.5 flex-wrap">
                        {rev.sellerAvatar ? (
                          <img
                            src={rev.sellerAvatar}
                            alt={rev.sellerName}
                            referrerPolicy="no-referrer"
                            className="w-7 h-7 rounded-full object-cover border border-neutral-200 shrink-0"
                          />
                        ) : (
                          <div className="w-7 h-7 rounded-full bg-neutral-100 border border-neutral-200 flex items-center justify-center text-[10px] font-semibold text-neutral-700 shrink-0">
                            {getInitials(rev.sellerName)}
                          </div>
                        )}
                        <span className="font-bold text-neutral-900">{rev.sellerName}</span>
                      </div>
                      <span className="text-neutral-400 text-[11px] shrink-0">{rev.date}</span>
                    </div>

                    <div className="flex items-center gap-2 text-xs flex-wrap">
                      <div className="flex items-center">
                        {[...Array(5)].map((_, i) => (
                          <Star
                            key={i}
                            className={`w-3.5 h-3.5 ${
                              i < rev.rating
                                ? 'text-amber-400 fill-amber-400'
                                : 'text-neutral-200'
                            }`}
                          />
                        ))}
                      </div>
                      <span className="text-neutral-300">·</span>
                      <span className="text-neutral-600 text-[11px] truncate max-w-[260px]">
                        {rev.productName}
                      </span>
                      {typeof rev.agreedPrice === 'number' && rev.agreedPrice > 0 && (
                        <>
                          <span className="text-neutral-300">·</span>
                          <span className="text-neutral-700 font-semibold text-[11px] tabular-nums">
                            Deal Rp {rev.agreedPrice.toLocaleString('id-ID')}
                          </span>
                        </>
                      )}
                    </div>

                    <p className="text-xs sm:text-sm text-neutral-700 leading-relaxed">
                      &ldquo;{rev.comment}&rdquo;
                    </p>
                  </div>
                ))}

                {storeTestimonials.map((rev) => (
                  <div key={`seller-${rev.id}`} className="pt-4 first:pt-0 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2.5 flex-wrap">
                        {rev.authorAvatar ? (
                          <img
                            src={rev.authorAvatar}
                            alt={rev.author}
                            referrerPolicy="no-referrer"
                            className="w-7 h-7 rounded-full object-cover border border-neutral-200 shrink-0"
                          />
                        ) : (
                          <div className="w-7 h-7 rounded-full bg-neutral-100 border border-neutral-200 flex items-center justify-center text-[10px] font-semibold text-neutral-700 shrink-0">
                            {getInitials(rev.author)}
                          </div>
                        )}
                        <span className="font-bold text-neutral-900">{rev.author}</span>
                        <span className="text-neutral-400 text-[11px]">({rev.city})</span>
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/60">
                          Sebagai Penjual
                        </span>
                      </div>
                      <span className="text-neutral-400 text-[11px] shrink-0">{rev.date}</span>
                    </div>

                    <div className="flex items-center gap-2 text-xs flex-wrap">
                      <div className="flex items-center">
                        {[...Array(5)].map((_, i) => (
                          <Star
                            key={i}
                            className={`w-3.5 h-3.5 ${
                              i < rev.rating
                                ? 'text-amber-400 fill-amber-400'
                                : 'text-neutral-200'
                            }`}
                          />
                        ))}
                      </div>
                      <span className="text-neutral-300">·</span>
                      <span className="text-neutral-600 text-[11px]">
                        Ukuran: {rev.sizePurchased}
                      </span>
                    </div>

                    <p className="text-xs sm:text-sm text-neutral-700 leading-relaxed">
                      &ldquo;{rev.comment}&rdquo;
                    </p>
                  </div>
                ))}
              </div>
            )}
          </motion.div>
        )}
        </AnimatePresence>
      </div>

      {/* Unified Ulasan Dedicated Modal */}
      <StoreTestimonialsModal
        isOpen={isTestimonialsModalOpen}
        onClose={() => setIsTestimonialsModalOpen(false)}
        storeName={targetBrandName}
        storeCity={displayCity}
        testimonials={storeTestimonials}
        buyerReviews={buyerReviews}
        averageRating={combinedAverageRating}
        onToggleHelpful={onToggleHelpful}
        helpfulVotedIds={helpfulVotedIds}
        isRegistered={userProfile.isRegistered}
        currentUserId={userProfile.id}
      />
    </div>
  );
};
