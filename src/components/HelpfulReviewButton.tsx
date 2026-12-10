import React, { useState, useRef, useEffect } from 'react';
import { ThumbsUp } from 'lucide-react';
import { Review } from '../types';

interface HelpfulReviewButtonProps {
  review: Review;
  isRegistered: boolean;
  currentUserId?: string;
  helpfulVotedIds?: string[];
  onToggleHelpful?: (reviewId: string) => void;
}

export const HelpfulReviewButton: React.FC<HelpfulReviewButtonProps> = ({
  review,
  isRegistered,
  currentUserId,
  helpfulVotedIds = [],
  onToggleHelpful,
}) => {
  const [isTooltipOpen, setIsTooltipOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isTooltipOpen) return;
    const handleOutside = (e: PointerEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setIsTooltipOpen(false);
      }
    };
    document.addEventListener('pointerdown', handleOutside);
    return () => document.removeEventListener('pointerdown', handleOutside);
  }, [isTooltipOpen]);

  const voterIds = Array.isArray(review.helpfulVoterIds) ? review.helpfulVoterIds : [];
  const voterNames = (Array.isArray(review.helpfulVoterNames) ? review.helpfulVoterNames : [])
    .map((n) => (typeof n === 'string' ? n.trim() : ''))
    .filter(Boolean);

  const isHelpfulVoted =
    isRegistered &&
    (Boolean(currentUserId && voterIds.includes(currentUserId)) ||
      helpfulVotedIds.includes(review.id));

  const visibleNames = voterNames.slice(0, 6);
  const extraNamedCount = Math.max(0, voterNames.length - visibleNames.length);
  const untrackedCount = Math.max(0, (review.helpfulCount || 0) - voterNames.length);
  const totalRemainder = extraNamedCount + untrackedCount;

  return (
    <div
      ref={wrapperRef}
      className={`relative inline-flex items-center ${!isRegistered ? 'cursor-not-allowed' : ''}`}
      onMouseEnter={() => setIsTooltipOpen(true)}
      onMouseLeave={() => setIsTooltipOpen(false)}
      onFocus={() => setIsTooltipOpen(true)}
      onBlur={() => setIsTooltipOpen(false)}
      onClick={() => {
        if (!isRegistered) {
          setIsTooltipOpen((prev) => !prev);
        }
      }}
    >
      <button
        type="button"
        disabled={!isRegistered}
        aria-disabled={!isRegistered}
        onClick={(e) => {
          if (!isRegistered) {
            e.preventDefault();
            return;
          }
          onToggleHelpful?.(review.id);
        }}
        className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors border ${
          !isRegistered
            ? 'pointer-events-none bg-neutral-100 text-neutral-400 border-neutral-200/80 opacity-80'
            : isHelpfulVoted
              ? 'cursor-pointer bg-neutral-900 text-white border-neutral-900'
              : 'cursor-pointer bg-white text-neutral-600 border-neutral-200/90 hover:text-neutral-900 hover:border-neutral-400 hover:bg-neutral-50'
        }`}
      >
        <ThumbsUp className={`w-3 h-3 shrink-0 ${isHelpfulVoted ? 'fill-white' : ''}`} />
        <span className="tabular-nums">Membantu ({review.helpfulCount})</span>
      </button>

      {isTooltipOpen && (
        <div
          role="tooltip"
          className="pointer-events-none absolute bottom-full left-0 mb-2 w-56 rounded-xl bg-white border border-neutral-200 shadow-xl p-2.5 z-40 text-left"
        >
          <p className="text-[11px] font-semibold text-neutral-900 mb-1 tabular-nums">
            Merasa terbantu ({review.helpfulCount})
          </p>

          {visibleNames.length > 0 ? (
            <ul className="space-y-1">
              {visibleNames.map((name, idx) => (
                <li
                  key={`${name}-${idx}`}
                  className="text-[11px] text-neutral-700 flex items-center gap-1.5 truncate"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                  <span className="truncate">{name}</span>
                </li>
              ))}
              {totalRemainder > 0 && (
                <li className="text-[10px] text-neutral-500 pl-3 tabular-nums">
                  +{totalRemainder} pengguna lainnya
                </li>
              )}
            </ul>
          ) : review.helpfulCount > 0 ? (
            <p className="text-[11px] text-neutral-500 tabular-nums">
              {review.helpfulCount} pengguna merasa ulasan ini membantu
            </p>
          ) : (
            <p className="text-[11px] text-neutral-500">
              Belum ada pengguna yang menekan Membantu.
            </p>
          )}

          {!isRegistered && (
            <p className="text-[10px] text-neutral-500 border-t border-neutral-100 pt-1.5 mt-1.5">
              Masuk akun terlebih dahulu untuk menekan tombol ini.
            </p>
          )}
        </div>
      )}
    </div>
  );
};
