import React, { useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { X, Star, Check, Camera, Maximize2, ThumbsUp } from 'lucide-react';
import { BuyerReview, Review } from '../types';
import {
  AROOS_BACKDROP_TRANSITION,
  AROOS_MODAL_TRANSITION,
  AROOS_MODAL_VARIANTS,
} from '../utils/motionPresets';
import { useBodyScrollLock } from '../utils/useBodyScrollLock';

interface StoreTestimonialsModalProps {
  isOpen: boolean;
  onClose: () => void;
  storeName: string;
  storeCity: string;
  testimonials: Review[];
  buyerReviews?: BuyerReview[];
  averageRating: string;
  onToggleHelpful?: (reviewId: string) => void;
  helpfulVotedIds?: string[];
}

export const StoreTestimonialsModal: React.FC<StoreTestimonialsModalProps> = ({
  isOpen,
  onClose,
  storeName,
  storeCity,
  testimonials,
  buyerReviews = [],
  averageRating,
  onToggleHelpful,
  helpfulVotedIds = [],
}) => {
  const [filter, setFilter] = useState<'all' | 'seller' | 'buyer' | 'hit_run' | 'with_photo'>('all');
  useBodyScrollLock(isOpen);
  const [activeLightbox, setActiveLightbox] = useState<{
    imageUrl: string;
    author: string;
    comment: string;
    rating: number;
    userStats?: string;
  } | null>(null);

  const totalCount = testimonials.length + buyerReviews.length;
  const displayAverageRating = useMemo(() => {
    if (totalCount === 0) return '0';
    const sum =
      testimonials.reduce((acc, r) => acc + r.rating, 0) +
      buyerReviews.reduce((acc, r) => acc + r.rating, 0);
    return (sum / totalCount).toFixed(1);
  }, [totalCount, testimonials, buyerReviews]);
  const hitAndRunCount = useMemo(
    () => buyerReviews.filter((r) => r.outcomeTag === 'No-Show / Hit & Run').length,
    [buyerReviews]
  );

  const allPhotos = testimonials.flatMap((r) =>
    (r.images || []).map((imgUrl) => ({
      imageUrl: imgUrl,
      author: r.author,
      comment: r.comment,
      rating: r.rating,
    }))
  );

  const starCounts = useMemo(() => {
    const counts = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
    testimonials.forEach((r) => {
      const k = Math.min(5, Math.max(1, Math.round(r.rating))) as 1 | 2 | 3 | 4 | 5;
      counts[k] += 1;
    });
    buyerReviews.forEach((r) => {
      const k = Math.min(5, Math.max(1, Math.round(r.rating))) as 1 | 2 | 3 | 4 | 5;
      counts[k] += 1;
    });
    return counts;
  }, [testimonials, buyerReviews]);

  type UnifiedEntry =
    | { kind: 'seller'; sortTime: number; data: Review }
    | { kind: 'buyer'; sortTime: number; data: BuyerReview };

  const unifiedList = useMemo(() => {
    const sellerItems: UnifiedEntry[] = testimonials.map((r) => ({
      kind: 'seller',
      sortTime: Date.parse(r.createdAtIso || '') || 0,
      data: r,
    }));
    const buyerItems: UnifiedEntry[] = buyerReviews.map((r) => ({
      kind: 'buyer',
      sortTime: Date.parse(r.updatedAtIso || r.createdAtIso || '') || 0,
      data: r,
    }));
    return [...buyerItems, ...sellerItems].sort((a, b) => b.sortTime - a.sortTime);
  }, [testimonials, buyerReviews]);

  const filtered = useMemo(() => {
    return unifiedList.filter((item) => {
      if (filter === 'seller') return item.kind === 'seller';
      if (filter === 'buyer') return item.kind === 'buyer';
      if (filter === 'hit_run') {
        return item.kind === 'buyer' && item.data.outcomeTag === 'No-Show / Hit & Run';
      }
      if (filter === 'with_photo') {
        return item.kind === 'seller' && Boolean(item.data.images && item.data.images.length > 0);
      }
      return true;
    });
  }, [unifiedList, filter]);

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="store-testimonials-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={AROOS_BACKDROP_TRANSITION}
          className="fixed inset-0 z-[70] bg-neutral-950/60 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-6 select-none"
          onClick={onClose}
        >
          <motion.div
            key="store-testimonials-card"
            variants={AROOS_MODAL_VARIANTS}
            initial="initial"
            animate="animate"
            exit="exit"
            transition={AROOS_MODAL_TRANSITION}
            className="w-full max-w-2xl bg-white rounded-3xl shadow-2xl border border-neutral-200 overflow-hidden max-h-[92dvh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-5 sm:px-6 py-4 border-b border-neutral-100 flex items-center justify-between gap-3 shrink-0 bg-white">
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-bold text-neutral-900 truncate">
                  Ulasan · {storeName}
                </h3>
                <p className="text-[11px] text-neutral-500 mt-0.5 truncate">
                  {storeCity} · {totalCount} Ulasan Terverifikasi
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="hidden sm:flex w-9 h-9 items-center justify-center text-neutral-400 hover:text-neutral-800 hover:bg-neutral-100 rounded-full transition-colors cursor-pointer shrink-0"
                aria-label="Tutup"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 bg-[#fafafa]">
              {/* Rating Overview Card */}
              <div className="bg-white rounded-2xl border border-neutral-200/90 p-4 sm:p-5 flex flex-col sm:flex-row items-center gap-6 shadow-2xs">
                <div className="text-center sm:text-left shrink-0">
                  <div className="flex items-center justify-center sm:justify-start gap-1.5">
                    <Star
                      className={`w-6 h-6 sm:w-7 sm:h-7 ${
                        totalCount > 0
                          ? 'text-amber-500 fill-amber-400'
                          : 'text-neutral-300 fill-neutral-200'
                      }`}
                    />
                    <span className="text-2xl sm:text-3xl font-extrabold text-neutral-900 tabular-nums">
                      {totalCount > 0 ? displayAverageRating || averageRating : '0'}
                    </span>
                    <span className="text-sm text-neutral-400 font-medium">/ 5.0</span>
                  </div>
                  <p className="text-xs text-neutral-500 mt-1">
                    Berdasarkan {totalCount} ulasan transaksi
                  </p>
                </div>

                <div className="flex-1 w-full space-y-1.5 border-t sm:border-t-0 sm:border-l border-neutral-100 sm:pl-6 pt-4 sm:pt-0">
                  {[5, 4, 3, 2, 1].map((star) => {
                    const count = starCounts[star as keyof typeof starCounts];
                    const pct = totalCount > 0 ? (count / totalCount) * 100 : 0;
                    return (
                      <div key={star} className="flex items-center gap-2 text-[11px]">
                        <span className="font-semibold text-neutral-700 w-7 shrink-0 flex items-center justify-between tabular-nums">
                          <span className="w-3 text-center leading-none">{star}</span>
                          <Star className="w-2.5 h-2.5 text-amber-500 fill-amber-400 shrink-0" />
                        </span>
                        <div className="flex-1 h-2 bg-neutral-100 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-amber-400 rounded-full transition-all duration-500"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <span className="w-8 text-right text-neutral-400 tabular-nums font-mono">
                          {count}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Photo Showcase Strip */}
              {allPhotos.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-800 flex items-center gap-1.5 font-mono">
                      <Camera className="w-3.5 h-3.5 text-neutral-700" />
                      <span>Galeri Foto Ulasan ({allPhotos.length})</span>
                    </h4>
                  </div>
                  <div className="flex gap-2.5 overflow-x-auto pb-1 no-scrollbar">
                    {allPhotos.map((item, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setActiveLightbox(item)}
                        className="group relative w-16 h-16 sm:w-20 sm:h-20 rounded-2xl overflow-hidden shrink-0 border border-neutral-200 shadow-2xs hover:ring-2 hover:ring-neutral-900 transition-all cursor-pointer"
                      >
                        <img
                          src={item.imageUrl}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover group-hover:scale-108 transition-transform duration-300"
                        />
                        <div className="absolute inset-0 bg-black/25 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
                          <Maximize2 className="w-3.5 h-3.5" />
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Filter Pills */}
              {totalCount > 0 && (
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                  {[
                    { id: 'all', label: `Semua (${totalCount})` },
                    ...(testimonials.length > 0
                      ? [{ id: 'seller', label: `Sebagai Penjual (${testimonials.length})` }]
                      : []),
                    { id: 'buyer', label: `Sebagai Pembeli (${buyerReviews.length})` },
                    ...(hitAndRunCount > 0
                      ? [{ id: 'hit_run', label: `Hit & Run (${hitAndRunCount})` }]
                      : []),
                    ...(allPhotos.length > 0
                      ? [{ id: 'with_photo', label: `Dengan Foto (${testimonials.filter((r) => r.images && r.images.length > 0).length})` }]
                      : []),
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setFilter(tab.id as typeof filter)}
                      className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                        filter === tab.id
                          ? tab.id === 'hit_run'
                            ? 'bg-red-600 text-white shadow-2xs'
                            : 'bg-neutral-900 text-white shadow-2xs'
                          : 'bg-white text-neutral-600 hover:text-neutral-900 border border-neutral-200/80'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              )}

              {/* Unified Testimonials List */}
              <div className="bg-white rounded-2xl border border-neutral-200/90 p-4 sm:p-5 space-y-4 divide-y divide-neutral-100 shadow-2xs">
                {filtered.length === 0 ? (
                  <div className="py-10 text-center text-xs text-neutral-400">
                    {totalCount === 0
                      ? 'Belum ada ulasan untuk pengguna ini.'
                      : 'Belum ada ulasan untuk filter ini.'}
                  </div>
                ) : (
                  filtered.map((entry) => {
                    if (entry.kind === 'buyer') {
                      const rev = entry.data;
                      return (
                        <div key={`buyer-${rev.id}`} className="pt-4 first:pt-0 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-2 flex-wrap">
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
                                    i < rev.rating ? 'text-amber-400 fill-amber-400' : 'text-neutral-200'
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
                      );
                    }

                    const rev = entry.data;
                    return (
                      <div key={`seller-${rev.id}`} className="pt-4 first:pt-0 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-neutral-900">{rev.author}</span>
                            <span className="text-neutral-400 text-[11px]">({rev.city})</span>
                            <span className="inline-flex items-center gap-1 text-[10px] text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full font-medium border border-emerald-200/60">
                              <Check className="w-2.5 h-2.5" /> Pembeli Terverifikasi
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
                                  i < rev.rating ? 'text-amber-400 fill-amber-400' : 'text-neutral-200'
                                }`}
                              />
                            ))}
                          </div>
                          <span className="text-neutral-300">·</span>
                          <span className="text-neutral-600 font-medium text-[11px]">
                            Ukuran: {rev.sizePurchased}
                          </span>
                          <span className="text-neutral-300">·</span>
                          <span className="text-neutral-700 bg-neutral-100 px-2 py-0.5 rounded-full text-[11px] font-medium">
                            Fit: {rev.fitFeedback}
                          </span>
                        </div>

                        <p className="text-xs sm:text-sm text-neutral-700 leading-relaxed">
                          &ldquo;{rev.comment}&rdquo;
                        </p>

                        {rev.images && rev.images.length > 0 && (
                          <div className="flex gap-2 pt-1">
                            {rev.images.map((imgSrc, imgIdx) => (
                              <button
                                key={imgIdx}
                                type="button"
                                onClick={() =>
                                  setActiveLightbox({
                                    imageUrl: imgSrc,
                                    author: rev.author,
                                    comment: rev.comment,
                                    rating: rev.rating,
                                    userStats: rev.userStats,
                                  })
                                }
                                className="relative w-16 h-16 rounded-xl overflow-hidden border border-neutral-200 shrink-0 group cursor-pointer"
                              >
                                <img
                                  src={imgSrc}
                                  alt=""
                                  className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                                  referrerPolicy="no-referrer"
                                />
                              </button>
                            ))}
                          </div>
                        )}

                        <div className="pt-1">
                          {(() => {
                            const isVoted = helpfulVotedIds.includes(rev.id);
                            return (
                              <button
                                type="button"
                                onClick={() => onToggleHelpful?.(rev.id)}
                                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                                  isVoted
                                    ? 'bg-neutral-900 text-white'
                                    : 'text-neutral-500 hover:text-neutral-900 hover:bg-neutral-100'
                                }`}
                              >
                                <ThumbsUp className={`w-3 h-3 ${isVoted ? 'fill-white' : ''}`} />
                                <span>Membantu ({rev.helpfulCount})</span>
                              </button>
                            );
                          })()}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Mobile-only Bottom Close Bar */}
            <div className="sm:hidden shrink-0 px-4 py-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-neutral-100 bg-white flex items-center justify-center">
              <button
                type="button"
                onClick={onClose}
                className="w-11 h-11 rounded-full bg-neutral-100 hover:bg-neutral-200 active:scale-95 text-neutral-700 flex items-center justify-center transition-all cursor-pointer"
                aria-label="Tutup"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </motion.div>

          {/* Lightbox Modal */}
          {activeLightbox && (
            <div
              className="fixed inset-0 z-[80] bg-black/90 backdrop-blur-md flex items-center justify-center p-4"
              onClick={() => setActiveLightbox(null)}
            >
              <div
                className="relative max-w-lg w-full bg-neutral-900 rounded-3xl overflow-hidden shadow-2xl border border-neutral-800 p-4 space-y-3 text-white"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold">{activeLightbox.author}</span>
                    <span className="text-[10px] text-neutral-400">({activeLightbox.rating} Bintang)</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveLightbox(null)}
                    className="hidden sm:inline-flex p-1.5 text-neutral-400 hover:text-white rounded-full bg-white/10"
                    aria-label="Tutup foto ulasan"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="rounded-2xl overflow-hidden bg-black max-h-[60vh] flex items-center justify-center">
                  <img
                    src={activeLightbox.imageUrl}
                    alt=""
                    className="max-h-[60vh] object-contain w-full"
                    referrerPolicy="no-referrer"
                  />
                </div>
                <p className="text-xs text-neutral-300 italic">&ldquo;{activeLightbox.comment}&rdquo;</p>
                <div className="sm:hidden pt-2 border-t border-white/10 flex items-center justify-center">
                  <button
                    type="button"
                    onClick={() => setActiveLightbox(null)}
                    className="w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
                    aria-label="Tutup foto ulasan"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
};
