import React, { useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { X, Star, ShieldAlert, CheckCircle2, Clock, Zap } from 'lucide-react';
import { BuyerReview, BuyerReviewOutcome } from '../types';
import {
  AROOS_BACKDROP_TRANSITION,
  AROOS_MODAL_TRANSITION,
  AROOS_MODAL_VARIANTS,
} from '../utils/motionPresets';
import { useBodyScrollLock } from '../utils/useBodyScrollLock';

interface BuyerTestimonialsModalProps {
  isOpen: boolean;
  onClose: () => void;
  buyerName: string;
  buyerCity: string;
  reviews: BuyerReview[];
  averageRating: string;
}

export function getOutcomeBadgeClasses(outcome: BuyerReviewOutcome): string {
  switch (outcome) {
    case 'Deal Lancar':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'Fast Response':
      return 'bg-blue-50 text-blue-700 border-blue-200';
    case 'Slow Response':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'No-Show / Hit & Run':
      return 'bg-red-50 text-red-700 border-red-200';
    default:
      return 'bg-neutral-100 text-neutral-700 border-neutral-200';
  }
}

export function getOutcomeIcon(outcome: BuyerReviewOutcome) {
  switch (outcome) {
    case 'Deal Lancar':
      return <CheckCircle2 className="w-3 h-3 shrink-0" />;
    case 'Fast Response':
      return <Zap className="w-3 h-3 shrink-0" />;
    case 'Slow Response':
      return <Clock className="w-3 h-3 shrink-0" />;
    case 'No-Show / Hit & Run':
      return <ShieldAlert className="w-3 h-3 shrink-0" />;
  }
}

export const BuyerTestimonialsModal: React.FC<BuyerTestimonialsModalProps> = ({
  isOpen,
  onClose,
  buyerName,
  buyerCity,
  reviews,
  averageRating,
}) => {
  const [filter, setFilter] = useState<'all' | BuyerReviewOutcome>('all');
  useBodyScrollLock(isOpen);

  const counts = useMemo(() => {
    return {
      'Deal Lancar': reviews.filter((r) => r.outcomeTag === 'Deal Lancar').length,
      'Fast Response': reviews.filter((r) => r.outcomeTag === 'Fast Response').length,
      'Slow Response': reviews.filter((r) => r.outcomeTag === 'Slow Response').length,
      'No-Show / Hit & Run': reviews.filter((r) => r.outcomeTag === 'No-Show / Hit & Run').length,
    };
  }, [reviews]);

  const starCounts = useMemo(
    () => ({
      5: reviews.filter((r) => r.rating === 5).length,
      4: reviews.filter((r) => r.rating === 4).length,
      3: reviews.filter((r) => r.rating === 3).length,
      2: reviews.filter((r) => r.rating === 2).length,
      1: reviews.filter((r) => r.rating === 1).length,
    }),
    [reviews]
  );

  const filtered = useMemo(() => {
    if (filter === 'all') return reviews;
    return reviews.filter((r) => r.outcomeTag === filter);
  }, [reviews, filter]);

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="buyer-testimonials-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={AROOS_BACKDROP_TRANSITION}
          className="fixed inset-0 z-[70] bg-neutral-950/60 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-6 select-none"
          onClick={onClose}
        >
          <motion.div
            key="buyer-testimonials-card"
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
                  Testimoni Pembeli · {buyerName}
                </h3>
                <p className="text-[11px] text-neutral-500 mt-0.5 truncate">
                  {buyerCity} · {reviews.length} Penilaian dari Penjual
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="w-9 h-9 flex items-center justify-center text-neutral-400 hover:text-neutral-800 hover:bg-neutral-100 rounded-full transition-colors cursor-pointer shrink-0"
                aria-label="Tutup"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 bg-[#fafafa]">
              {/* Overview Card */}
              <div className="bg-white rounded-2xl border border-neutral-200/90 p-4 sm:p-5 flex flex-col sm:flex-row items-center gap-5 shadow-2xs">
                <div className="text-center sm:text-left shrink-0">
                  <div className="flex items-center justify-center sm:justify-start gap-1.5">
                    <Star
                      className={`w-6 h-6 sm:w-7 sm:h-7 ${
                        reviews.length > 0
                          ? 'text-amber-500 fill-amber-400'
                          : 'text-neutral-300 fill-neutral-200'
                      }`}
                    />
                    <span className="text-2xl sm:text-3xl font-extrabold text-neutral-900 tabular-nums">
                      {reviews.length > 0 ? averageRating : '0'}
                    </span>
                    <span className="text-sm text-neutral-400 font-medium">/ 5.0</span>
                  </div>
                  <p className="text-xs text-neutral-500 mt-1">
                    {reviews.length > 0
                      ? `Berdasarkan ${reviews.length} ulasan penjual setelah tawaran diterima`
                      : 'Belum ada penilaian dari penjual'}
                  </p>
                </div>

                <div className="flex-1 w-full space-y-1.5 border-t sm:border-t-0 sm:border-l border-neutral-100 sm:pl-6 pt-4 sm:pt-0">
                  {[5, 4, 3, 2, 1].map((star) => {
                    const count = starCounts[star as keyof typeof starCounts];
                    const pct = reviews.length > 0 ? (count / reviews.length) * 100 : 0;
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

              {/* Filter Chips */}
              {reviews.length > 0 && (
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                  <button
                    type="button"
                    onClick={() => setFilter('all')}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                      filter === 'all'
                        ? 'bg-neutral-900 text-white shadow-2xs'
                        : 'bg-white text-neutral-600 hover:text-neutral-900 border border-neutral-200/80'
                    }`}
                  >
                    Semua ({reviews.length})
                  </button>
                  {(
                    [
                      'Deal Lancar',
                      'Fast Response',
                      'Slow Response',
                      'No-Show / Hit & Run',
                    ] as BuyerReviewOutcome[]
                  ).map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setFilter(tag)}
                      className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                        filter === tag
                          ? tag === 'No-Show / Hit & Run'
                            ? 'bg-red-600 text-white shadow-2xs'
                            : 'bg-neutral-900 text-white shadow-2xs'
                          : 'bg-white text-neutral-600 hover:text-neutral-900 border border-neutral-200/80'
                      }`}
                    >
                      {tag} ({counts[tag]})
                    </button>
                  ))}
                </div>
              )}

              {/* Reviews List */}
              <div className="bg-white rounded-2xl border border-neutral-200/90 p-4 sm:p-5 space-y-4 divide-y divide-neutral-100 shadow-2xs">
                {filtered.length === 0 ? (
                  <div className="py-10 text-center text-xs text-neutral-400">
                    {reviews.length === 0
                      ? 'Belum ada testimoni pembeli dari penjual.'
                      : 'Belum ada testimoni untuk kategori ini.'}
                  </div>
                ) : (
                  filtered.map((rev) => (
                    <div key={rev.id} className="pt-4 first:pt-0 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-neutral-900">
                            Penjual: {rev.sellerName}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 text-[11px] px-2.5 py-0.5 rounded-full font-semibold border ${getOutcomeBadgeClasses(
                              rev.outcomeTag
                            )}`}
                          >
                            {getOutcomeIcon(rev.outcomeTag)}
                            <span>{rev.outcomeTag}</span>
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
                  ))
                )}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
