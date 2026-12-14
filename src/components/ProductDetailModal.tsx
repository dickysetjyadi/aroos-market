import React, { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  X, Star, Check,
  Plus, ChevronDown, ChevronLeft, ChevronRight,
  MessageSquare, Camera, Maximize2, Sparkles, Search,
  Share2, UserPlus, UserCheck, Heart, Flag, ExternalLink, Tag,
  ZoomIn, ZoomOut, RotateCcw
} from 'lucide-react';
import { Product, Review, ChatProductContext } from '../types';
import { ReportTarget } from './ReportModal';
import { getCategorySpec } from '../data/categorySpecs';
import { buildProductShareUrl, copyTextToClipboard } from '../utils/marketplaceSocial';
import { sanitizeExternalUrl } from '../utils/safeExternalUrl';
import { useConfirm } from './ConfirmDialogContext';
import { compressImageForUpload } from '../utils/imageCompression';
import { PRODUCT_ASSETS } from '../assets/productAssets';
import {
  AROOS_BACKDROP_TRANSITION,
  AROOS_COLLAPSE_TRANSITION,
  AROOS_COLLAPSE_VARIANTS,
  AROOS_MODAL_TRANSITION,
  AROOS_MODAL_VARIANTS,
} from '../utils/motionPresets';
import { useBodyScrollLock } from '../utils/useBodyScrollLock';
import { HelpfulReviewButton } from './HelpfulReviewButton';
import { getProductHdGallery } from '../services/productService';

interface ProductDetailModalProps {
  product: Product | null;
  onClose: () => void;
  reviews: Review[];
  onAddReview: (review: Omit<Review, 'id' | 'date' | 'helpfulCount'>) => Promise<void> | void;
  onOpenStore?: (brandName: string, sellerId?: string) => void;
  onOpenChat?: (brandName: string, productContext?: ChatProductContext, options?: { openOffer?: boolean }) => void;
  isRegistered?: boolean;
  isOwnProduct?: boolean;
  canWriteReview?: boolean;
  alreadyReviewed?: boolean;
  hasPendingPurchase?: boolean;
  helpfulVotedIds?: string[];
  onToggleHelpfulReview?: (reviewId: string) => void;
  currentUserId?: string;
  currentUserName?: string;
  currentUserCity?: string;
  onRequireAuthForReview?: () => void;
  onFindSimilar?: (product: Product) => void;
  isSellerFollowed?: boolean;
  sellerFollowerCount?: number;
  onToggleFollowSeller?: (brandName: string, sellerId?: string) => void;
  onShareProduct?: (product: Product, shareUrl: string) => void;
  onOpenFollowers?: (brandName: string, sellerId?: string) => void;
  onReport?: (target: ReportTarget) => void;
  isWishlisted?: boolean;
  onToggleWishlist?: (e: React.MouseEvent) => void;
}

export const ProductDetailModal: React.FC<ProductDetailModalProps> = ({
  product,
  onClose,
  reviews,
  onAddReview,
  onOpenStore,
  onOpenChat,
  isRegistered = false,
  isOwnProduct = false,
  canWriteReview = false,
  alreadyReviewed = false,
  hasPendingPurchase = false,
  helpfulVotedIds = [],
  onToggleHelpfulReview,
  currentUserId,
  currentUserName = '',
  currentUserCity = 'Jakarta',
  onRequireAuthForReview,
  onFindSimilar,
  isSellerFollowed = false,
  onToggleFollowSeller,
  onShareProduct,
  onReport,
  isWishlisted = false,
  onToggleWishlist,
}) => {
  const confirm = useConfirm();
  useBodyScrollLock(Boolean(product));

  const [hdGalleryState, setHdGalleryState] = useState<{
    productId: string;
    images: string[];
  } | null>(null);

  const activeHdGallery =
    product && hdGalleryState?.productId === product.id && hdGalleryState.images.length > 0
      ? hdGalleryState.images
      : null;

  const rawGalleryImages = product
    ? activeHdGallery || (product.images && product.images.length > 0 ? product.images : [product.image])
    : [];
  const galleryImages = Array.from(new Set(rawGalleryImages.filter(Boolean)));
  const categorySpec = getCategorySpec(product?.category || 'Atasan');
  const hasSizes = Boolean(product && categorySpec.supportsSize && product.sizes && product.sizes.length > 0);
  const safeShopeeUrl = sanitizeExternalUrl(product?.shopeeLink);
  const safeTokopediaUrl = sanitizeExternalUrl(product?.tokopediaLink);

  const [activeImageIndex, setActiveImageIndex] = useState<number>(0);
  const [selectedSize, setSelectedSize] = useState<string>(hasSizes && product ? product.sizes[0] : 'Standar');
  const [selectedColor, setSelectedColor] = useState<string>(product?.colors[0] || 'Default');
  const [showReviewForm, setShowReviewForm] = useState<boolean>(false);
  const [isDescriptionExpanded, setIsDescriptionExpanded] = useState<boolean>(false);
  const [failedImageIndices, setFailedImageIndices] = useState<Record<number, boolean>>({});
  const [sellerAvatarError, setSellerAvatarError] = useState<boolean>(false);

  // Review form states with Photo Attachment support
  const [newRating, setNewRating] = useState<number>(5);
  const [newAuthor, setNewAuthor] = useState<string>(currentUserName || '');
  const [newCity, setNewCity] = useState<string>(currentUserCity || 'Jakarta');
  const [newComment, setNewComment] = useState<string>('');
  const [newUserStats, setNewUserStats] = useState<string>('');
  const [newFitFeedback, setNewFitFeedback] = useState<'Pas' | 'Agak Kecil' | 'Agak Longgar'>('Pas');
  const [attachedPhotos, setAttachedPhotos] = useState<string[]>([]);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [isSubmittingReview, setIsSubmittingReview] = useState<boolean>(false);
  const [reviewSubmitError, setReviewSubmitError] = useState<string | null>(null);
  
  // Review filter & Lightbox states
  const [reviewFilter, setReviewFilter] = useState<'all' | 'with_photo' | '5_star' | '4_star'>('all');
  const [activeLightbox, setActiveLightbox] = useState<{
    imageUrl: string;
    author: string;
    comment: string;
    rating: number;
    userStats?: string;
  } | null>(null);

  const [zoomScale, setZoomScale] = useState<number>(1);
  const [panOffset, setPanOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [copiedShareLink, setCopiedShareLink] = useState(false);
  const reviewFileInputRef = useRef<HTMLInputElement>(null);
  const galleryViewportRef = useRef<HTMLDivElement>(null);
  const touchStartXRef = useRef<number | null>(null);
  const touchStartYRef = useRef<number | null>(null);
  const touchSwipedRef = useRef<boolean>(false);
  const pinchStartDistanceRef = useRef<number | null>(null);
  const pinchStartScaleRef = useRef<number>(1);
  const panDragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);

  const clampPan = (x: number, y: number, scale: number) => {
    if (scale <= 1) return { x: 0, y: 0 };
    const rect = galleryViewportRef.current?.getBoundingClientRect();
    const maxX = rect ? ((scale - 1) * rect.width) / 2 : 160 * (scale - 1);
    const maxY = rect ? ((scale - 1) * rect.height) / 2 : 160 * (scale - 1);
    return {
      x: Math.max(-maxX, Math.min(maxX, x)),
      y: Math.max(-maxY, Math.min(maxY, y)),
    };
  };

  const resetInlineZoom = () => {
    setZoomScale(1);
    setPanOffset({ x: 0, y: 0 });
  };

  const applyZoomScale = (nextScale: number) => {
    const clamped = Math.max(1, Math.min(3.5, Math.round(nextScale * 100) / 100));
    setZoomScale(clamped);
    if (clamped <= 1.01) {
      setZoomScale(1);
      setPanOffset({ x: 0, y: 0 });
    } else {
      setPanOffset((prev) => clampPan(prev.x, prev.y, clamped));
    }
  };

  useEffect(() => {
    setSellerAvatarError(false);
  }, [product?.sellerAvatar]);

  useEffect(() => {
    setActiveImageIndex(0);
    resetInlineZoom();
    setFailedImageIndices({});
    setSellerAvatarError(false);
    setShowReviewForm(false);
    setIsDescriptionExpanded(false);
    if (product) {
      const spec = getCategorySpec(product.category);
      const supportsSize = spec.supportsSize && product.sizes && product.sizes.length > 0;
      setSelectedSize(supportsSize ? product.sizes[0] : 'Standar');
      setSelectedColor(product.colors[0] || 'Default');
    }
  }, [product?.id]);

  useEffect(() => {
    resetInlineZoom();
  }, [activeImageIndex]);

  useEffect(() => {
    const targetId = product?.id;
    if (!targetId) {
      setHdGalleryState(null);
      return;
    }
    let cancelled = false;
    void getProductHdGallery(targetId).then((hdImages) => {
      if (cancelled) return;
      if (hdImages && hdImages.length > 0) {
        setHdGalleryState({ productId: targetId, images: hdImages });
        setFailedImageIndices({});
      } else {
        setHdGalleryState(null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [product?.id]);

  useEffect(() => {
    if (galleryImages.length > 0 && activeImageIndex >= galleryImages.length) {
      setActiveImageIndex(0);
    }
  }, [galleryImages.length, activeImageIndex]);

  useEffect(() => {
    if (!canWriteReview || isOwnProduct) {
      setShowReviewForm(false);
    }
  }, [canWriteReview, isOwnProduct]);

  useEffect(() => {
    if (!product || activeLightbox || galleryImages.length <= 1 || zoomScale > 1) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setActiveImageIndex((prev) => (prev - 1 + galleryImages.length) % galleryImages.length);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setActiveImageIndex((prev) => (prev + 1) % galleryImages.length);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [product?.id, activeLightbox, galleryImages.length, zoomScale]);

  if (!product) return null;

  const isSoldOut = product.listingStatus === 'sold' || product.stock <= 0;
  const isReserved = !isSoldOut && product.listingStatus === 'reserved';

  const goToPrevImage = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (galleryImages.length <= 1) return;
    setActiveImageIndex((prev) => (prev - 1 + galleryImages.length) % galleryImages.length);
  };

  const goToNextImage = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (galleryImages.length <= 1) return;
    setActiveImageIndex((prev) => (prev + 1) % galleryImages.length);
  };

  const handleCopyProductLink = async () => {
    const shareUrl = buildProductShareUrl(product);
    const copied = await copyTextToClipboard(shareUrl);
    if (copied) {
      setCopiedShareLink(true);
      window.setTimeout(() => setCopiedShareLink(false), 2200);
    }
  };

  const productReviews = reviews.filter(r => r.productId === product.id);

  // Filtered reviews
  const filteredReviews = productReviews.filter(r => {
    if (reviewFilter === 'with_photo') return r.images && r.images.length > 0;
    if (reviewFilter === '5_star') return r.rating === 5;
    if (reviewFilter === '4_star') return r.rating === 4;
    return true;
  });


  // Handle Photo Attachment by User
  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    e.target.value = '';
    if (!files || files.length === 0) return;

    const remainingSlots = Math.max(0, 4 - attachedPhotos.length);
    if (remainingSlots <= 0 || files.length > remainingSlots) {
      setPhotoError('Maksimal 4 foto per ulasan.');
      if (remainingSlots <= 0) return;
    }

    setPhotoError(null);
    for (const file of Array.from(files).slice(0, remainingSlots)) {
      if (file.size > 25 * 1024 * 1024) {
        setPhotoError('Ukuran setiap foto maksimal 25MB.');
        continue;
      }
      try {
        const compressed = await compressImageForUpload(file, {
          maxDimension: 760,
          quality: 0.72,
          maxDataUrlLength: 200_000,
        });
        setAttachedPhotos((prev) => [...prev, compressed].slice(0, 4));
      } catch (err) {
        setPhotoError(
          err instanceof Error ? err.message : 'Gagal memproses foto ulasan.'
        );
      }
    }
  };

  const handleRemovePhoto = async (index: number) => {
    const ok = await confirm({
      title: 'Hapus Foto',
      message: 'Hapus foto ulasan ini?',
      confirmLabel: 'Hapus',
      tone: 'danger',
    });
    if (ok) {
      setAttachedPhotos(prev => prev.filter((_, i) => i !== index));
    }
  };

  // Quick preset photos for easy testing
  const handleAddPresetPhoto = () => {
    const presets = [
      product.image,
      PRODUCT_ASSETS.heroLocalFashion,
      PRODUCT_ASSETS.productDenimJacket,
    ];
    const nextPhoto = presets[attachedPhotos.length % presets.length];
    if (attachedPhotos.length < 4) {
      setAttachedPhotos(prev => [...prev, nextPhoto]);
    }
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWriteReview || isOwnProduct) return;
    if (!newAuthor.trim() || !newComment.trim() || isSubmittingReview) return;
    setReviewSubmitError(null);

    const ok = await confirm({
      title: 'Kirim Ulasan',
      message: `Kirim ulasan ${newRating}/5 untuk "${product.name}"?`,
      confirmLabel: 'Kirim',
    });
    if (!ok) return;

    setIsSubmittingReview(true);
    try {
      await onAddReview({
        productId: product.id,
        author: newAuthor.trim(),
        city: newCity,
        rating: newRating,
        comment: newComment.trim(),
        sizePurchased: selectedSize,
        fitFeedback: newFitFeedback,
        verifiedPurchase: true,
        images: attachedPhotos.length > 0 ? attachedPhotos : undefined,
        userStats: newUserStats.trim() || undefined,
      });

      setNewAuthor('');
      setNewComment('');
      setNewUserStats('');
      setAttachedPhotos([]);
      setShowReviewForm(false);
    } catch (err) {
      setReviewSubmitError(
        err instanceof Error ? err.message : 'Gagal menyimpan ulasan ke server. Silakan coba lagi.'
      );
    } finally {
      setIsSubmittingReview(false);
    }
  };


  return (
    <motion.div
      key="product-detail-root"
      initial={{ opacity: 1 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 1, transition: { duration: 0.24 } }}
      className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center p-2 sm:p-6"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={AROOS_BACKDROP_TRANSITION}
        className="fixed inset-0 bg-black/60 backdrop-blur-[5px] -z-10 will-change-[opacity] transform-gpu pointer-events-none"
      />
      <motion.div
        key="product-detail-modal"
        variants={AROOS_MODAL_VARIANTS}
        initial="initial"
        animate="animate"
        exit="exit"
        transition={AROOS_MODAL_TRANSITION}
        className="relative bg-white rounded-3xl max-w-5xl w-full shadow-2xl overflow-hidden border border-neutral-200 max-h-[94dvh] sm:max-h-[90vh] flex flex-col my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header Bar — Unified Seller Identity & Clean Icon Actions */}
        <div className="px-3.5 py-2.5 sm:px-6 sm:py-3.5 border-b border-neutral-100 bg-white sticky top-0 z-10 shrink-0">
          <div className="flex items-center justify-between gap-2.5 sm:gap-4">
            {/* Seller Avatar, Name & City */}
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              {product.sellerAvatar && !sellerAvatarError ? (
                <img
                  src={product.sellerAvatar}
                  alt={product.sellerBrandName || product.brand}
                  onError={() => setSellerAvatarError(true)}
                  className="w-9 h-9 rounded-xl object-cover border border-neutral-200 shrink-0"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="w-9 h-9 rounded-xl bg-neutral-900 text-white flex items-center justify-center font-mono font-bold text-xs uppercase overflow-hidden shrink-0">
                  {(product.sellerBrandName || product.brand).slice(0, 2).toUpperCase()}
                </div>
              )}
              <div className="min-w-0 flex-1">
                {onOpenStore ? (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenStore(product.sellerBrandName || product.brand, product.sellerId);
                    }}
                    className="text-xs sm:text-sm font-bold text-neutral-900 hover:underline underline-offset-2 truncate leading-tight block text-left cursor-pointer"
                  >
                    {product.sellerBrandName || product.brand}
                  </button>
                ) : (
                  <p className="text-xs sm:text-sm font-bold text-neutral-900 truncate leading-tight">
                    {product.sellerBrandName || product.brand}
                  </p>
                )}
                <p className="text-[11px] text-neutral-500 truncate mt-0.5">
                  {product.brandCity || 'Indonesia'}
                </p>
              </div>
            </div>

            {/* Right Action Cluster: Follow (icon-only), Share (icon-only), Report, & Desktop Close */}
            <div className="flex items-center gap-1.5 shrink-0">
              {onToggleFollowSeller && !isOwnProduct && (
                <button
                  type="button"
                  onClick={() =>
                    onToggleFollowSeller(product.sellerBrandName || product.brand, product.sellerId)
                  }
                  aria-label={isSellerFollowed ? 'Mengikuti penjual (ketuk untuk berhenti mengikuti)' : 'Ikuti penjual'}
                  title={isSellerFollowed ? 'Mengikuti' : 'Ikuti'}
                  className={`w-8 h-8 rounded-full inline-flex items-center justify-center border transition-all active:scale-95 cursor-pointer shrink-0 ${
                    isSellerFollowed
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                      : 'bg-red-600 hover:bg-red-700 text-white border-red-600 shadow-2xs'
                  }`}
                >
                  {isSellerFollowed ? (
                    <UserCheck className="w-4 h-4 shrink-0" />
                  ) : (
                    <UserPlus className="w-4 h-4 shrink-0" />
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={handleCopyProductLink}
                className={`w-8 h-8 rounded-full inline-flex items-center justify-center border transition-all active:scale-95 cursor-pointer shrink-0 ${
                  copiedShareLink
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-neutral-50 hover:bg-neutral-100 text-neutral-700 border-neutral-200/80'
                }`}
                aria-label={copiedShareLink ? 'Link produk disalin' : 'Bagikan link produk'}
                title={copiedShareLink ? 'Link disalin' : 'Bagikan'}
              >
                {copiedShareLink ? (
                  <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <Share2 className="w-4 h-4 shrink-0" />
                )}
              </button>

              {!isOwnProduct && onReport && (
                <button
                  type="button"
                  onClick={() => {
                    onReport({
                      reportedUserId: product.sellerId || product.sellerBrandName || product.brand,
                      reportedUserName: product.sellerBrandName || product.brand,
                      source: 'product',
                      targetProductId: product.id,
                      targetProductName: product.name,
                    });
                  }}
                  className="w-8 h-8 rounded-full inline-flex items-center justify-center border border-neutral-200/80 bg-neutral-50 hover:bg-red-50 text-neutral-600 hover:text-red-600 hover:border-red-200 transition-all active:scale-95 cursor-pointer shrink-0"
                  aria-label="Laporkan produk atau penjual"
                  title="Laporkan"
                >
                  <Flag className="w-4 h-4 shrink-0" />
                </button>
              )}

              <button
                type="button"
                onClick={onClose}
                className="hidden md:inline-flex w-8 h-8 items-center justify-center text-neutral-400 hover:text-neutral-800 hover:bg-neutral-100 rounded-full transition-colors shrink-0 cursor-pointer ml-0.5"
                aria-label="Tutup"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>
        </div>

        {/* Modal Scrollable Body */}
        <div className="overflow-y-auto p-3.5 sm:p-7 space-y-5 sm:space-y-8 flex-1 touch-pan-y">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 sm:gap-10 items-start">
            
            {/* Left: Product Media Gallery - Seamless Multi-Photo Carousel */}
            <div className="md:col-span-7 space-y-2.5 sm:space-y-4">
              <div
                ref={galleryViewportRef}
                className={`relative aspect-[4/3] sm:aspect-[4/5] w-full rounded-2xl sm:rounded-3xl overflow-hidden bg-[#f0f0f0] border border-neutral-200/90 shadow-sm group ${
                  zoomScale > 1 ? 'touch-none select-none' : ''
                }`}
                onWheel={(e) => {
                  if (failedImageIndices[activeImageIndex]) return;
                  if (e.ctrlKey || zoomScale > 1) {
                    e.preventDefault();
                    const delta = e.deltaY < 0 ? 0.25 : -0.25;
                    applyZoomScale(zoomScale + delta);
                  }
                }}
                onMouseDown={(e) => {
                  if (zoomScale <= 1 || e.button !== 0) return;
                  e.preventDefault();
                  panDragRef.current = {
                    active: true,
                    startX: e.clientX,
                    startY: e.clientY,
                    originX: panOffset.x,
                    originY: panOffset.y,
                    moved: false,
                  };
                }}
                onMouseMove={(e) => {
                  const drag = panDragRef.current;
                  if (!drag?.active || zoomScale <= 1) return;
                  const dx = e.clientX - drag.startX;
                  const dy = e.clientY - drag.startY;
                  if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
                    drag.moved = true;
                  }
                  setPanOffset(clampPan(drag.originX + dx, drag.originY + dy, zoomScale));
                }}
                onMouseUp={() => {
                  if (panDragRef.current) {
                    panDragRef.current.active = false;
                  }
                }}
                onMouseLeave={() => {
                  if (panDragRef.current) {
                    panDragRef.current.active = false;
                  }
                }}
                onTouchStart={(e) => {
                  touchSwipedRef.current = false;
                  if (e.touches.length === 2) {
                    const dx = e.touches[0].clientX - e.touches[1].clientX;
                    const dy = e.touches[0].clientY - e.touches[1].clientY;
                    pinchStartDistanceRef.current = Math.hypot(dx, dy);
                    pinchStartScaleRef.current = zoomScale;
                    touchStartXRef.current = null;
                    touchStartYRef.current = null;
                    panDragRef.current = null;
                    return;
                  }
                  if (e.touches.length === 1 && zoomScale > 1) {
                    panDragRef.current = {
                      active: true,
                      startX: e.touches[0].clientX,
                      startY: e.touches[0].clientY,
                      originX: panOffset.x,
                      originY: panOffset.y,
                      moved: false,
                    };
                    return;
                  }
                  if (galleryImages.length <= 1) return;
                  touchStartXRef.current = e.touches[0].clientX;
                  touchStartYRef.current = e.touches[0].clientY;
                }}
                onTouchMove={(e) => {
                  if (e.touches.length === 2 && pinchStartDistanceRef.current) {
                    const dx = e.touches[0].clientX - e.touches[1].clientX;
                    const dy = e.touches[0].clientY - e.touches[1].clientY;
                    const dist = Math.hypot(dx, dy);
                    if (pinchStartDistanceRef.current > 0) {
                      const ratio = dist / pinchStartDistanceRef.current;
                      touchSwipedRef.current = true;
                      applyZoomScale(pinchStartScaleRef.current * ratio);
                    }
                    return;
                  }
                  const drag = panDragRef.current;
                  if (e.touches.length === 1 && drag?.active && zoomScale > 1) {
                    const dx = e.touches[0].clientX - drag.startX;
                    const dy = e.touches[0].clientY - drag.startY;
                    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
                      drag.moved = true;
                      touchSwipedRef.current = true;
                    }
                    setPanOffset(clampPan(drag.originX + dx, drag.originY + dy, zoomScale));
                  }
                }}
                onTouchEnd={(e) => {
                  if (e.touches.length < 2) {
                    pinchStartDistanceRef.current = null;
                  }
                  if (panDragRef.current) {
                    panDragRef.current.active = false;
                  }
                  if (zoomScale > 1 || galleryImages.length <= 1 || touchStartXRef.current === null || touchStartYRef.current === null) {
                    touchStartXRef.current = null;
                    touchStartYRef.current = null;
                    return;
                  }
                  const dx = e.changedTouches[0].clientX - touchStartXRef.current;
                  const dy = e.changedTouches[0].clientY - touchStartYRef.current;
                  touchStartXRef.current = null;
                  touchStartYRef.current = null;
                  if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
                    touchSwipedRef.current = true;
                    if (dx < 0) goToNextImage();
                    else goToPrevImage();
                  }
                }}
              >
                <motion.div
                  className="flex w-full h-full"
                  animate={{ x: `-${activeImageIndex * 100}%` }}
                  transition={{ type: 'spring', stiffness: 360, damping: 36, mass: 0.85 }}
                >
                  {galleryImages.map((imgUrl, idx) => {
                    const isActive = idx === activeImageIndex;
                    return (
                      <div key={`slide-${idx}`} className="w-full h-full shrink-0 relative overflow-hidden">
                        {!failedImageIndices[idx] ? (
                          <div
                            role="button"
                            tabIndex={0}
                            onClick={() => {
                              if (touchSwipedRef.current) {
                                touchSwipedRef.current = false;
                                return;
                              }
                              if (panDragRef.current?.moved) {
                                panDragRef.current.moved = false;
                                return;
                              }
                              if (zoomScale > 1.05) {
                                resetInlineZoom();
                              } else {
                                applyZoomScale(2);
                              }
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                if (zoomScale > 1.05) resetInlineZoom();
                                else applyZoomScale(2);
                              }
                            }}
                            aria-label={zoomScale > 1 ? `Perkecil foto ${idx + 1}` : `Perbesar foto ${idx + 1}`}
                            className={`w-full h-full block focus:outline-none ${
                              zoomScale > 1
                                ? 'cursor-grab active:cursor-grabbing'
                                : 'cursor-zoom-in'
                            }`}
                          >
                            <img
                              src={imgUrl}
                              alt={`${product.name} - foto ${idx + 1}`}
                              onError={() => setFailedImageIndices((prev) => ({ ...prev, [idx]: true }))}
                              draggable={false}
                              decoding="async"
                              style={
                                isActive && zoomScale > 1
                                  ? {
                                      transform: `translate3d(${panOffset.x}px, ${panOffset.y}px, 0) scale(${zoomScale})`,
                                      transition: panDragRef.current?.active ? 'none' : 'transform 180ms ease-out',
                                    }
                                  : undefined
                              }
                              className={`w-full h-full object-cover object-center select-none ${
                                isActive && zoomScale > 1
                                  ? ''
                                  : 'group-hover:scale-[1.015] transition-transform duration-500 ease-out'
                              } ${isSoldOut ? 'opacity-60 grayscale-[35%]' : ''}`}
                              referrerPolicy="no-referrer"
                            />
                          </div>
                        ) : (
                          <div className="w-full h-full flex flex-col items-center justify-center p-6 bg-gradient-to-b from-[#f5f5f5] to-[#ebebeb] text-neutral-400 font-mono text-center">
                            <span className="text-2xl font-bold tracking-widest uppercase text-neutral-500 mb-1">
                              {product.brand}
                            </span>
                            <span className="text-xs uppercase tracking-wider text-neutral-400">
                              {product.category}
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </motion.div>

                {!failedImageIndices[activeImageIndex] && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute bottom-3 right-3 z-10 flex items-center gap-0.5 px-1.5 h-8 rounded-full bg-black/55 backdrop-blur-md text-white shadow-sm"
                  >
                    <button
                      type="button"
                      disabled={zoomScale <= 1}
                      onClick={() => applyZoomScale(zoomScale - 0.5)}
                      aria-label="Perkecil foto"
                      title="Perkecil"
                      className="w-6 h-6 rounded-full flex items-center justify-center hover:bg-white/15 disabled:opacity-35 transition-colors cursor-pointer disabled:cursor-default"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (zoomScale > 1) resetInlineZoom();
                        else applyZoomScale(2);
                      }}
                      aria-label={zoomScale > 1 ? 'Reset zoom foto' : 'Perbesar 2x'}
                      title={zoomScale > 1 ? 'Reset zoom' : 'Perbesar 2x'}
                      className="px-1.5 text-[10px] font-semibold tabular-nums hover:bg-white/15 rounded-full h-6 flex items-center justify-center transition-colors cursor-pointer"
                    >
                      {Math.round(zoomScale * 100)}%
                    </button>
                    <button
                      type="button"
                      disabled={zoomScale >= 3.5}
                      onClick={() => applyZoomScale(zoomScale + 0.5)}
                      aria-label="Perbesar foto"
                      title="Perbesar"
                      className="w-6 h-6 rounded-full flex items-center justify-center hover:bg-white/15 disabled:opacity-35 transition-colors cursor-pointer disabled:cursor-default"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                    {zoomScale > 1 && (
                      <button
                        type="button"
                        onClick={resetInlineZoom}
                        aria-label="Kembalikan ukuran normal"
                        title="Reset"
                        className="w-6 h-6 rounded-full flex items-center justify-center hover:bg-white/15 transition-colors cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                )}

                {isSoldOut && (
                  <div className="absolute top-3 left-3 z-10 px-3 py-1 bg-neutral-900/90 text-white rounded-full font-mono text-[11px] font-semibold uppercase tracking-wider">
                    TERJUAL / HABIS
                  </div>
                )}
                {isReserved && (
                  <div className="absolute top-3 left-3 z-10 px-3 py-1 bg-amber-500/95 text-white rounded-full font-mono text-[11px] font-semibold tracking-wide">
                    RESERVED
                  </div>
                )}

                {onToggleWishlist && (
                  <button
                    type="button"
                    onClick={onToggleWishlist}
                    aria-label={isWishlisted ? 'Hapus dari wishlist' : 'Simpan ke wishlist'}
                    title={isWishlisted ? 'Tersimpan di wishlist' : 'Simpan ke wishlist'}
                    className={`absolute top-3 right-3 z-10 w-9 h-9 rounded-full backdrop-blur-md flex items-center justify-center transition-all duration-200 active:scale-90 cursor-pointer shadow-md ${
                      isWishlisted
                        ? 'bg-rose-500 text-white'
                        : 'bg-white/90 hover:bg-white text-neutral-800 border border-black/10'
                    }`}
                  >
                    <Heart className={`w-4 h-4 ${isWishlisted ? 'fill-white text-white' : 'text-neutral-700'}`} />
                  </button>
                )}

                {/* Seamless Left / Right Slide Buttons & Pagination Indicator (hidden while zoomed in to keep view unobstructed) */}
                {galleryImages.length > 1 && zoomScale <= 1 && (
                  <>
                    <button
                      type="button"
                      onClick={goToPrevImage}
                      aria-label="Foto sebelumnya"
                      className="absolute left-2.5 sm:left-3.5 top-1/2 -translate-y-1/2 z-10 w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-white/90 hover:bg-white text-neutral-900 shadow-md border border-black/10 backdrop-blur-md flex items-center justify-center transition-all duration-150 active:scale-90 cursor-pointer"
                    >
                      <ChevronLeft className="w-5 h-5" />
                    </button>
                    <button
                      type="button"
                      onClick={goToNextImage}
                      aria-label="Foto berikutnya"
                      className="absolute right-2.5 sm:right-3.5 top-1/2 -translate-y-1/2 z-10 w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-white/90 hover:bg-white text-neutral-900 shadow-md border border-black/10 backdrop-blur-md flex items-center justify-center transition-all duration-150 active:scale-90 cursor-pointer"
                    >
                      <ChevronRight className="w-5 h-5" />
                    </button>

                    <div className="absolute bottom-3 left-3 z-10 flex items-center gap-2 px-2.5 h-8 rounded-full bg-black/50 backdrop-blur-md text-white">
                      <div className="hidden sm:flex items-center gap-1.5">
                        {galleryImages.map((_, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setActiveImageIndex(idx);
                            }}
                            aria-label={`Lihat foto ${idx + 1}`}
                            className={`h-1.5 rounded-full transition-all duration-200 cursor-pointer ${
                              activeImageIndex === idx
                                ? 'w-4 bg-white'
                                : 'w-1.5 bg-white/50 hover:bg-white/80'
                            }`}
                          />
                        ))}
                      </div>
                      <span className="text-[10px] font-medium tabular-nums text-white/90 sm:pl-1 sm:border-l sm:border-white/25">
                        {activeImageIndex + 1}/{galleryImages.length}
                      </span>
                    </div>
                  </>
                )}
              </div>

              {galleryImages.length > 1 && (
                <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
                  {galleryImages.map((imgUrl, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setActiveImageIndex(idx)}
                      className={`w-16 h-16 sm:w-20 sm:h-20 rounded-xl overflow-hidden border-2 shrink-0 transition-all cursor-pointer ${
                        activeImageIndex === idx
                          ? 'border-neutral-900 opacity-100'
                          : 'border-neutral-200 opacity-65 hover:opacity-100'
                      }`}
                    >
                      <img src={imgUrl} alt="" className="w-full h-full object-cover" loading="lazy" decoding="async" referrerPolicy="no-referrer" />
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Right: Product Specification & Purchase Controls */}
            <div className="md:col-span-5 space-y-3.5 sm:space-y-4">
              {/* Title & Price */}
              <div className="space-y-1.5">
                <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-neutral-900 leading-snug break-words">
                  {product.name}
                </h1>
                <div className="flex items-baseline justify-between gap-2.5 flex-wrap">
                  <div className="flex items-baseline gap-2.5">
                    <span className="text-xl sm:text-2xl font-extrabold text-neutral-900 tabular-nums">
                      Rp {product.price.toLocaleString('id-ID')}
                    </span>
                    {product.originalPrice && (
                      <span className="text-xs sm:text-sm text-neutral-400 line-through tabular-nums">
                        Rp {product.originalPrice.toLocaleString('id-ID')}
                      </span>
                    )}
                  </div>
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-500 tabular-nums">
                    <Heart className="w-3.5 h-3.5 text-rose-500 fill-rose-500/20 shrink-0" />
                    <span>{Math.max(0, product.likesCount ?? 0)} disukai</span>
                  </span>
                </div>
              </div>

              {/* Collapsible Product Description Section */}
              {product.description && (() => {
                const isLongDescription =
                  product.description.length > 100 || product.description.split('\n').length > 4;
                return (
                  <div className="space-y-1.5">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-neutral-400 font-mono block">
                      Deskripsi Produk
                    </span>
                    <div className="relative">
                      <p
                        className={`text-xs sm:text-sm text-neutral-600 leading-relaxed whitespace-pre-wrap break-words transition-all duration-300 ${
                          !isDescriptionExpanded && isLongDescription ? 'line-clamp-3 sm:line-clamp-4' : ''
                        }`}
                      >
                        {product.description}
                      </p>

                      {/* Subtle fade-out gradient when collapsed */}
                      {!isDescriptionExpanded && isLongDescription && (
                        <div className="absolute inset-x-0 bottom-0 h-6 bg-gradient-to-t from-white to-transparent pointer-events-none" />
                      )}
                    </div>

                    {/* 'Read More' / 'Read Less' Toggle */}
                    {isLongDescription && (
                      <button
                        type="button"
                        onClick={() => setIsDescriptionExpanded(!isDescriptionExpanded)}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-neutral-900 hover:text-black underline underline-offset-4 decoration-neutral-300 hover:decoration-neutral-900 transition-colors cursor-pointer pt-0.5"
                        aria-expanded={isDescriptionExpanded}
                      >
                        <span>{isDescriptionExpanded ? 'Read Less' : 'Read More'}</span>
                        <ChevronDown
                          className={`w-3.5 h-3.5 transition-transform duration-200 ${
                            isDescriptionExpanded ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                    )}
                  </div>
                );
              })()}

              {/* Inline Structured Specifications (Moved directly into Product Detail Modal) */}
              <div className="p-3.5 bg-neutral-50/90 rounded-2xl border border-neutral-200/80 space-y-2 text-xs">
                <div className="flex items-start justify-between gap-3">
                  <span className="text-neutral-500 shrink-0">Kategori</span>
                  <span className="font-semibold text-neutral-900 text-right">
                    {categorySpec.label}
                    {product.subCategory ? ` · ${product.subCategory}` : ''}
                  </span>
                </div>
                <div className="flex items-start justify-between gap-3">
                  <span className="text-neutral-500 shrink-0">Kondisi</span>
                  <span className="font-semibold text-neutral-900 text-right">
                    {product.condition || 'Baru'}
                  </span>
                </div>
                {categorySpec.supportsGender && product.gender && (
                  <div className="flex items-start justify-between gap-3">
                    <span className="text-neutral-500 shrink-0">Gender</span>
                    <span className="font-semibold text-neutral-900 text-right">
                      {product.gender}
                    </span>
                  </div>
                )}
                {categorySpec.supportsFit && product.fit && (
                  <div className="flex items-start justify-between gap-3">
                    <span className="text-neutral-500 shrink-0">Potongan / Fit</span>
                    <span className="font-semibold text-neutral-900 text-right">
                      {product.fit}
                    </span>
                  </div>
                )}
                {product.itemBrand && (
                  <div className="flex items-start justify-between gap-3">
                    <span className="text-neutral-500 shrink-0">Merek Item</span>
                    <span className="font-semibold text-neutral-900 text-right">
                      {product.itemBrand}
                    </span>
                  </div>
                )}
                {product.material && product.material.trim() !== '-' && (
                  <div className="flex items-start justify-between gap-3">
                    <span className="text-neutral-500 shrink-0">Material</span>
                    <span className="font-semibold text-neutral-900 text-right">
                      {product.material}
                    </span>
                  </div>
                )}

              </div>

              {/* Color Selector */}
              {product.colors && product.colors.length > 0 && (
                <div className="space-y-2 pt-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-neutral-500">Pilihan Warna:</span>
                    <span className="font-semibold text-neutral-900">{selectedColor}</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {product.colors.map(color => (
                      <button
                        key={color}
                        onClick={() => setSelectedColor(color)}
                        className={`px-3.5 py-1.5 text-xs font-medium rounded-full transition-all duration-150 active:scale-95 ${
                          selectedColor === color
                            ? 'bg-neutral-900 text-white shadow-xs'
                            : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200/80'
                        }`}
                      >
                        {color}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Size Selector & Find Similar (Adaptive: hidden for non-fashion items) */}
              {hasSizes ? (
                <div className="space-y-2 pt-1">
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-1.5">
                      <span className="font-medium text-neutral-500">Pilihan Ukuran:</span>
                      <span className="font-semibold text-neutral-900">{selectedSize}</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {product.sizes.map(size => (
                      <button
                        key={size}
                        onClick={() => setSelectedSize(size)}
                        className={`min-w-10 h-9 px-3 text-xs font-semibold rounded-xl transition-all duration-150 active:scale-95 flex items-center justify-center ${
                          selectedSize === size
                            ? 'bg-neutral-900 text-white shadow-xs'
                            : 'bg-neutral-100 text-neutral-800 hover:bg-neutral-200/80'
                        }`}
                      >
                        {size}
                      </button>
                    ))}
                  </div>
                  {onFindSimilar && !isOwnProduct && (
                    <div className="pt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-neutral-500">
                      <span>
                        {isSoldOut
                          ? 'Stok item ini habis.'
                          : 'Ingin ukuran atau opsi lain?'}
                      </span>
                      <button
                        type="button"
                        onClick={() => onFindSimilar(product)}
                        className="inline-flex items-center gap-1 font-semibold text-neutral-900 hover:text-black underline underline-offset-4 decoration-neutral-300 hover:decoration-neutral-900 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Search className="w-3 h-3 shrink-0" />
                        <span>Cari yang Serupa</span>
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                onFindSimilar && !isOwnProduct && (
                  <div className="pt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-neutral-500">
                    <span>
                      {isSoldOut
                        ? 'Stok item ini habis.'
                        : 'Ingin lihat alternatif serupa?'}
                    </span>
                    <button
                      type="button"
                      onClick={() => onFindSimilar(product)}
                      className="inline-flex items-center gap-1 font-semibold text-neutral-900 hover:text-black underline underline-offset-4 decoration-neutral-300 hover:decoration-neutral-900 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Search className="w-3 h-3 shrink-0" />
                      <span>Cari yang Serupa</span>
                    </button>
                  </div>
                )
              )}

              {/* Minimalist Garment Measurements */}
              {(() => {
                const m = product.measurements;
                if (!m) return null;
                const measurementItems = [
                  { label: 'Panjang Baju', value: m.panjangBaju },
                  { label: 'Lebar Dada', value: m.lebarDada },
                  { label: 'Lebar Bahu', value: m.lebarBahu },
                  { label: 'Panjang Celana', value: m.panjangCelana },
                  { label: 'Lebar Pinggang', value: m.lebarPinggang },
                  { label: 'Open Leg', value: m.openLeg },
                ].filter(
                  (item): item is { label: string; value: number } =>
                    typeof item.value === 'number' && item.value > 0
                );
                if (measurementItems.length === 0) return null;
                return (
                  <div className="pt-2.5 border-t border-neutral-100 space-y-2">
                    <span className="text-xs font-medium text-neutral-500 block">
                      Detail Ukuran
                    </span>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-5 gap-y-2 text-xs">
                      {measurementItems.map((item) => (
                        <div
                          key={item.label}
                          className="flex items-baseline justify-between gap-2 border-b border-neutral-100 pb-1.5"
                        >
                          <span className="text-neutral-500 truncate">{item.label}</span>
                          <span className="font-semibold text-neutral-900 tabular-nums shrink-0">
                            {item.value} cm
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {(safeShopeeUrl || safeTokopediaUrl) && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="text-xs font-medium text-neutral-500">
                    Marketplace :
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {safeShopeeUrl && (
                      <a
                        href={safeShopeeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-neutral-200 bg-white hover:border-[#EE4D2D]/50 hover:bg-orange-50/40 text-neutral-800 hover:text-[#EE4D2D] text-xs font-medium transition-colors active:scale-[0.98] cursor-pointer"
                      >
                        <span className="w-1.5 h-1.5 rounded-full bg-[#EE4D2D] shrink-0" />
                        <span>Shopee</span>
                        <ExternalLink className="w-3 h-3 text-neutral-400 shrink-0" />
                      </a>
                    )}
                    {safeTokopediaUrl && (
                      <a
                        href={safeTokopediaUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-neutral-200 bg-white hover:border-[#03AC0E]/50 hover:bg-emerald-50/40 text-neutral-800 hover:text-[#03AC0E] text-xs font-medium transition-colors active:scale-[0.98] cursor-pointer"
                      >
                        <span className="w-1.5 h-1.5 rounded-full bg-[#03AC0E] shrink-0" />
                        <span>Tokopedia</span>
                        <ExternalLink className="w-3 h-3 text-neutral-400 shrink-0" />
                      </a>
                    )}
                  </div>
                </div>
              )}

            </div>
          </div>

          {/* Verified Review System Section with Photo Reviews */}
          <div className="pt-8 border-t border-neutral-200 space-y-6">
            
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="text-lg font-bold text-neutral-900 flex items-center gap-2">
                  <span>Ulasan & Penilaian Pembeli</span>
                  <span className="text-xs font-normal text-neutral-500">({productReviews.length} Ulasan)</span>
                </h3>
              </div>

              {isOwnProduct ? (
                <span className="text-xs font-medium text-neutral-500 self-start sm:self-auto">
                  Anda pemilik listing ini
                </span>
              ) : canWriteReview ? (
                <button
                  type="button"
                  onClick={() => {
                    if (!isRegistered) {
                      onRequireAuthForReview?.();
                      return;
                    }
                    if (!newAuthor && currentUserName) setNewAuthor(currentUserName);
                    if (currentUserCity) setNewCity(currentUserCity);
                    setShowReviewForm(!showReviewForm);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-neutral-900 hover:bg-black text-white text-xs font-semibold rounded-full transition-all duration-200 active:scale-[0.96] shadow-xs cursor-pointer self-start sm:self-auto"
                >
                  <Plus className="w-4 h-4" />
                  <span>{showReviewForm ? 'Tutup Form' : 'Tulis Ulasan & Foto'}</span>
                </button>
              ) : alreadyReviewed ? (
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-50 border border-emerald-200/70 text-xs font-semibold text-emerald-700 self-start sm:self-auto">
                  <Check className="w-3.5 h-3.5" />
                  <span>Ulasan Anda sudah terkirim</span>
                </span>
              ) : hasPendingPurchase ? (
                <span className="text-xs font-medium text-neutral-500 self-start sm:self-auto">
                  Selesaikan pesanan Anda di Pesanan Saya untuk menulis ulasan
                </span>
              ) : null}
            </div>

            {/* Review Filter Pills */}
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pt-1">
              <button
                onClick={() => setReviewFilter('all')}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                  reviewFilter === 'all'
                    ? 'bg-neutral-900 text-white shadow-2xs'
                    : 'bg-neutral-100 hover:bg-neutral-200 text-neutral-700'
                }`}
              >
                Semua ({productReviews.length})
              </button>
              <button
                onClick={() => setReviewFilter('with_photo')}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-all cursor-pointer flex items-center gap-1.5 ${
                  reviewFilter === 'with_photo'
                    ? 'bg-neutral-900 text-white shadow-2xs'
                    : 'bg-neutral-100 hover:bg-neutral-200 text-neutral-700'
                }`}
              >
                <Camera className="w-3.5 h-3.5" />
                <span>Dengan Foto ({productReviews.filter(r => r.images && r.images.length > 0).length})</span>
              </button>
              <button
                onClick={() => setReviewFilter('5_star')}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-all cursor-pointer flex items-center gap-1 ${
                  reviewFilter === '5_star'
                    ? 'bg-neutral-900 text-white shadow-2xs'
                    : 'bg-neutral-100 hover:bg-neutral-200 text-neutral-700'
                }`}
              >
                <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                <span>5 Bintang ({productReviews.filter(r => r.rating === 5).length})</span>
              </button>
              <button
                onClick={() => setReviewFilter('4_star')}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-all cursor-pointer flex items-center gap-1 ${
                  reviewFilter === '4_star'
                    ? 'bg-neutral-900 text-white shadow-2xs'
                    : 'bg-neutral-100 hover:bg-neutral-200 text-neutral-700'
                }`}
              >
                <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                <span>4 Bintang ({productReviews.filter(r => r.rating === 4).length})</span>
              </button>
            </div>

            {/* Interactive Write Review Form with Photo Attachment */}
            <AnimatePresence initial={false}>
              {showReviewForm && canWriteReview && !isOwnProduct && (
                <motion.div
                  key="product-review-form"
                  variants={AROOS_COLLAPSE_VARIANTS}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  className="!my-0 overflow-hidden"
                >
                  <div className="pb-6">
                  <form onSubmit={handleSubmitReview} className="p-5 sm:p-6 bg-neutral-50 rounded-2xl border border-neutral-200 space-y-4">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-800 flex items-center gap-2">
                    <Sparkles className="w-3.5 h-3.5 text-neutral-700" />
                    <span>Tulis Ulasan & Unggah Foto Pembeli</span>
                  </h4>
                  <span className="text-[11px] text-emerald-700 font-semibold bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200/60">
                    Verified Buyer
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs font-semibold text-neutral-700 block mb-1">Nama Pembeli:</label>
                    <input
                      type="text"
                      required
                      placeholder="Contoh: Raden Satria"
                      value={newAuthor}
                      onChange={(e) => setNewAuthor(e.target.value)}
                      className="w-full px-3.5 py-2.5 bg-white border border-neutral-300 rounded-xl text-xs text-neutral-900 focus:ring-1 focus:ring-neutral-900 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-neutral-700 block mb-1">Kota Asal:</label>
                    <input
                      type="text"
                      required
                      placeholder="Contoh: Bandung"
                      value={newCity}
                      onChange={(e) => setNewCity(e.target.value)}
                      className="w-full px-3.5 py-2.5 bg-white border border-neutral-300 rounded-xl text-xs text-neutral-900 focus:ring-1 focus:ring-neutral-900 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="text-xs font-semibold text-neutral-700 block mb-1">Rating Produk:</label>
                    <div className="flex items-center gap-1 pt-1">
                      {[1, 2, 3, 4, 5].map((star) => (
                        <button
                          type="button"
                          key={star}
                          onClick={() => setNewRating(star)}
                          className="p-1 focus:outline-none cursor-pointer"
                        >
                          <Star className={`w-5 h-5 ${star <= newRating ? 'text-amber-400 fill-amber-400' : 'text-neutral-300'}`} />
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-neutral-700 block mb-1">Postur Tubuh (Opsional):</label>
                    <input
                      type="text"
                      placeholder="Contoh: TB 175cm · BB 68kg"
                      value={newUserStats}
                      onChange={(e) => setNewUserStats(e.target.value)}
                      className="w-full px-3.5 py-2 bg-white border border-neutral-300 rounded-xl text-xs text-neutral-900 focus:ring-1 focus:ring-neutral-900 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-neutral-700 block mb-1">Kesesuaian Ukuran (Fit):</label>
                    <div className="grid grid-cols-3 gap-1 p-1 bg-neutral-100 rounded-xl border border-neutral-200/80">
                      {([
                        { value: 'Pas', label: 'Pas' },
                        { value: 'Agak Kecil', label: 'Agak Kecil' },
                        { value: 'Agak Longgar', label: 'Agak Longgar' },
                      ] as const).map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setNewFitFeedback(opt.value)}
                          className={`py-1.5 px-1 sm:px-2 rounded-lg text-[11px] sm:text-xs font-semibold transition-all cursor-pointer whitespace-nowrap truncate ${
                            newFitFeedback === opt.value
                              ? 'bg-white text-neutral-900 shadow-2xs'
                              : 'text-neutral-600 hover:text-neutral-900'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div>
                  <label className="text-xs font-semibold text-neutral-700 block mb-1">Ulasan & Kualitas Bahan:</label>
                  <textarea
                    rows={3}
                    required
                    placeholder="Ceritakan pengalaman memakai pakaian ini, kualitas bahan, kenyamanan, dan tampilan fitting di badan..."
                    value={newComment}
                    onChange={(e) => setNewComment(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-white border border-neutral-300 rounded-xl text-xs text-neutral-900 focus:ring-1 focus:ring-neutral-900 focus:outline-none"
                  />
                </div>

                {/* Photo Attachment Section */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-neutral-700 flex items-center gap-1.5">
                      <Camera className="w-3.5 h-3.5 text-neutral-800" />
                      <span>Lampirkan Foto Pembeli (Maksimal 4 Foto):</span>
                    </label>
                    <button
                      type="button"
                      onClick={handleAddPresetPhoto}
                      className="text-[11px] text-neutral-600 hover:text-neutral-900 font-medium underline cursor-pointer"
                    >
                      Gunakan Foto Demo OOTD
                    </button>
                  </div>

                  <input
                    type="file"
                    ref={reviewFileInputRef}
                    onChange={handlePhotoUpload}
                    accept="image/*"
                    multiple
                    className="hidden"
                  />

                  {/* Thumbnail Previews & Upload Button */}
                  <div className="flex flex-wrap items-center gap-3">
                    {attachedPhotos.map((photo, i) => (
                      <div key={i} className="relative w-16 h-16 sm:w-20 sm:h-20 rounded-xl overflow-hidden border border-neutral-300 group shadow-2xs">
                        <img src={photo} alt="" className="w-full h-full object-cover" />
                        <button
                          type="button"
                          onClick={() => handleRemovePhoto(i)}
                          className="absolute top-1 right-1 p-1 bg-black/70 hover:bg-rose-600 text-white rounded-full transition-colors cursor-pointer"
                          aria-label="Hapus Foto"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}

                    {attachedPhotos.length < 4 && (
                      <button
                        type="button"
                        onClick={() => reviewFileInputRef.current?.click()}
                        className="w-16 h-16 sm:w-20 sm:h-20 rounded-xl border-2 border-dashed border-neutral-300 hover:border-neutral-900 bg-white hover:bg-neutral-50 flex flex-col items-center justify-center gap-1 text-neutral-500 hover:text-neutral-900 transition-colors cursor-pointer"
                      >
                        <Camera className="w-5 h-5" />
                        <span className="text-[10px] font-semibold">+ Foto</span>
                      </button>
                    )}
                  </div>

                  {photoError && (
                    <p className="text-[11px] text-rose-600 font-medium">{photoError}</p>
                  )}
                </div>

                  {reviewSubmitError && (
                    <p className="text-[11px] text-rose-600 font-medium bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
                      {reviewSubmitError}
                    </p>
                  )}

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    disabled={isSubmittingReview}
                    onClick={() => setShowReviewForm(false)}
                    className="px-4 py-2 text-xs font-medium text-neutral-600 hover:text-neutral-900 cursor-pointer disabled:opacity-50"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmittingReview}
                    className="px-5 py-2 bg-neutral-900 hover:bg-black disabled:opacity-50 text-white text-xs font-semibold rounded-xl shadow-xs transition-all active:scale-95 cursor-pointer"
                  >
                    {isSubmittingReview ? 'Mengirim...' : 'Publikasikan Ulasan'}
                  </button>
                </div>
                </form>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* List of Verified Reviews */}
            <div className="space-y-4 divide-y divide-neutral-100">
              {filteredReviews.length === 0 ? (
                <div className="p-8 text-center text-xs text-neutral-400 bg-neutral-50 rounded-2xl border border-neutral-200/60">
                  {reviewFilter === 'with_photo' 
                    ? 'Belum ada ulasan dengan foto pada filter ini. Jadilah yang pertama melampirkan foto!'
                    : 'Belum ada ulasan untuk filter ini.'}
                </div>
              ) : (
                filteredReviews.map(review => (
                  <div key={review.id} className="pt-5 first:pt-0 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-neutral-900">{review.author}</span>
                        <span className="text-neutral-500 text-[11px]">({review.city})</span>
                        <span className="inline-flex items-center gap-1 text-[10px] text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full font-medium border border-emerald-200/60">
                          <Check className="w-2.5 h-2.5" /> Pembeli Terverifikasi
                        </span>
                      </div>
                      <span className="text-neutral-400 text-[11px] shrink-0">{review.date}</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <div className="flex items-center">
                        {[...Array(5)].map((_, i) => (
                          <Star
                            key={i}
                            className={`w-3.5 h-3.5 ${
                              i < review.rating ? 'text-amber-400 fill-amber-400' : 'text-neutral-200'
                            }`}
                          />
                        ))}
                      </div>
                      <span className="text-neutral-300">·</span>
                      <span className="text-neutral-600 font-medium text-[11px]">
                        Ukuran: {review.sizePurchased}
                      </span>
                      <span className="text-neutral-300">·</span>
                      <span className="text-neutral-700 bg-neutral-100 px-2 py-0.5 rounded-full text-[11px] font-medium">
                        Fit: {review.fitFeedback}
                      </span>
                      {review.userStats && (
                        <>
                          <span className="text-neutral-300">·</span>
                          <span className="text-neutral-500 text-[11px]">
                            {review.userStats}
                          </span>
                        </>
                      )}
                    </div>

                    <p className="text-xs sm:text-sm text-neutral-700 leading-relaxed">
                      "{review.comment}"
                    </p>

                    {/* Attached Customer Photos Grid */}
                    {review.images && review.images.length > 0 && (
                      <div className="flex flex-wrap gap-2.5 pt-1">
                        {review.images.map((img, imgIdx) => (
                          <button
                            key={imgIdx}
                            type="button"
                            onClick={() => setActiveLightbox({
                              imageUrl: img,
                              author: review.author,
                              comment: review.comment,
                              rating: review.rating,
                              userStats: review.userStats,
                            })}
                            className="group relative w-20 h-20 sm:w-24 sm:h-24 rounded-2xl overflow-hidden border border-neutral-200 shadow-2xs hover:ring-2 hover:ring-neutral-900 transition-all cursor-pointer"
                          >
                            <img src={img} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" className="w-full h-full object-cover group-hover:scale-108 transition-transform duration-300" />
                            <div className="absolute inset-0 bg-black/20 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
                              <Maximize2 className="w-4 h-4" />
                            </div>
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="flex items-center gap-1 pt-1">
                      <HelpfulReviewButton
                        review={review}
                        isRegistered={isRegistered}
                        currentUserId={currentUserId}
                        helpfulVotedIds={helpfulVotedIds}
                        onToggleHelpful={onToggleHelpfulReview}
                      />
                    </div>
                  </div>
                ))
              )}
            </div>

          </div>

        </div>

        {/* Sticky Modal Bottom Action Bar (Hidden cleanly for own product; Tawar + Chat Penjual for buyers) */}
        {!isOwnProduct && (
          <div className="bg-white/95 backdrop-blur-md border-t border-neutral-200/80 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:p-4 z-20 shrink-0 shadow-lg flex items-center gap-2">
            {isSoldOut && onFindSimilar ? (
              <button
                type="button"
                onClick={() => onFindSimilar(product)}
                className="flex-1 h-11 sm:h-12 px-4 bg-neutral-900 hover:bg-black text-white font-semibold text-xs sm:text-sm rounded-2xl shadow-sm transition-all duration-200 active:scale-[0.98] flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap min-w-0"
              >
                <Search className="w-4 h-4 shrink-0" />
                <span className="truncate">Stok Habis · Cari yang Serupa</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={isSoldOut || !onOpenChat}
                  onClick={() => {
                    if (!onOpenChat || isSoldOut) return;
                    onClose();
                    onOpenChat(
                      product.sellerBrandName || product.brand,
                      {
                        id: product.id,
                        name: product.name,
                        price: product.price,
                        image: product.image,
                        brand: product.sellerBrandName || product.brand,
                        sellerId: product.sellerId,
                        status: isSoldOut ? 'Sold Out' : 'Tersedia',
                      },
                      { openOffer: true }
                    );
                  }}
                  className="h-11 sm:h-12 px-3.5 sm:px-5 bg-white hover:bg-neutral-50 disabled:bg-neutral-100 disabled:text-neutral-400 text-neutral-900 border border-neutral-300 font-semibold text-xs sm:text-sm rounded-2xl transition-all duration-200 active:scale-[0.98] flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                >
                  <Tag className="w-4 h-4 shrink-0" />
                  <span>Tawar</span>
                </button>
                <button
                  type="button"
                  disabled={isSoldOut || !onOpenChat}
                  onClick={() => {
                    if (!onOpenChat || isSoldOut) return;
                    onClose();
                    onOpenChat(product.sellerBrandName || product.brand, {
                      id: product.id,
                      name: product.name,
                      price: product.price,
                      image: product.image,
                      brand: product.sellerBrandName || product.brand,
                      sellerId: product.sellerId,
                      status: isSoldOut ? 'Sold Out' : 'Tersedia',
                    });
                  }}
                  className="flex-1 h-11 sm:h-12 px-3 sm:px-4 bg-neutral-900 hover:bg-black disabled:bg-neutral-300 disabled:text-neutral-500 text-white font-semibold text-xs sm:text-sm rounded-2xl shadow-sm transition-all duration-200 active:scale-[0.98] flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed whitespace-nowrap min-w-0"
                >
                  <MessageSquare className="w-4 h-4 shrink-0" />
                  <span className="truncate tabular-nums">
                    {isSoldOut
                      ? 'Item Sudah Terjual'
                      : `Chat · Rp ${product.price.toLocaleString('id-ID')}`}
                  </span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="md:hidden w-11 h-11 rounded-2xl bg-neutral-100 hover:bg-neutral-200 active:scale-95 text-neutral-700 flex items-center justify-center shrink-0 transition-all cursor-pointer"
              aria-label="Tutup"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        )}

        {/* Mobile-only Sticky Bottom Close Bar for own product */}
        {isOwnProduct && (
          <div className="md:hidden bg-white/95 backdrop-blur-md border-t border-neutral-200/80 px-4 py-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] z-20 shrink-0 flex items-center justify-center">
            <button
              type="button"
              onClick={onClose}
              className="w-11 h-11 rounded-full bg-neutral-100 hover:bg-neutral-200 active:scale-95 text-neutral-700 flex items-center justify-center transition-all cursor-pointer"
              aria-label="Tutup"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        )}

        {/* Customer Photo Lightbox Viewer Modal */}
        <AnimatePresence>
          {activeLightbox && (
            <motion.div
              key="customer-photo-lightbox-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={AROOS_BACKDROP_TRANSITION}
              className="fixed inset-0 z-70 bg-black/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-6"
              onClick={() => setActiveLightbox(null)}
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.94 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.94 }}
                transition={AROOS_MODAL_TRANSITION}
                className="relative max-w-2xl w-full bg-neutral-950 text-white rounded-3xl overflow-hidden shadow-2xl border border-white/10 flex flex-col max-h-[90vh]"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="p-3 sm:p-4 bg-black/60 flex items-center justify-between border-b border-white/10">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold">{activeLightbox.author}</span>
                  </div>
                  <button
                    onClick={() => setActiveLightbox(null)}
                    aria-label="Tutup foto ulasan"
                    className="hidden sm:inline-flex p-1.5 text-white/70 hover:text-white rounded-full hover:bg-white/10 transition-colors cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="flex-1 overflow-hidden bg-black flex items-center justify-center max-h-[60vh]">
                  <img 
                    src={activeLightbox.imageUrl} 
                    alt="" 
                    className="w-full h-full object-contain" 
                  />
                </div>

                <div className="p-4 bg-neutral-900 border-t border-white/10 space-y-1.5 text-xs">
                  <div className="flex items-center gap-1.5">
                    {[...Array(5)].map((_, i) => (
                      <Star
                        key={i}
                        className={`w-3.5 h-3.5 ${
                          i < activeLightbox.rating ? 'text-amber-400 fill-amber-400' : 'text-neutral-600'
                        }`}
                      />
                    ))}
                    {activeLightbox.userStats && (
                      <span className="text-neutral-400 text-[11px] ml-2">
                        {activeLightbox.userStats}
                      </span>
                    )}
                  </div>
                  <p className="text-neutral-200 leading-relaxed text-xs">
                    "{activeLightbox.comment}"
                  </p>
                </div>

                <div className="sm:hidden shrink-0 px-4 py-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-white/10 bg-neutral-950 flex items-center justify-center">
                  <button
                    type="button"
                    onClick={() => setActiveLightbox(null)}
                    aria-label="Tutup foto ulasan"
                    className="w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 active:scale-95 text-white inline-flex items-center justify-center transition-all cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

      </motion.div>
    </motion.div>
  );
};
