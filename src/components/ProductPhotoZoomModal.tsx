import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ChevronLeft, ChevronRight, RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react';
import { AROOS_BACKDROP_TRANSITION } from '../utils/motionPresets';

interface ProductPhotoZoomModalProps {
  isOpen: boolean;
  images: string[];
  activeIndex: number;
  productName: string;
  onChangeIndex: (index: number) => void;
  onClose: () => void;
}

const MIN_SCALE = 1;
const MAX_SCALE = 4;

export const ProductPhotoZoomModal: React.FC<ProductPhotoZoomModalProps> = ({
  isOpen,
  images,
  activeIndex,
  productName,
  onChangeIndex,
  onClose,
}) => {
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const dragStartRef = useRef<{ x: number; y: number; origX: number; origY: number } | null>(null);
  const pinchStartRef = useRef<{ dist: number; scale: number } | null>(null);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const lastTapRef = useRef<number>(0);

  const clampScale = (next: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, Number(next.toFixed(2))));

  const clampOffset = (x: number, y: number, currentScale: number) => {
    if (currentScale <= 1) return { x: 0, y: 0 };
    const rect = stageRef.current?.getBoundingClientRect();
    const maxX = rect ? (rect.width * (currentScale - 1)) / 2 : 300;
    const maxY = rect ? (rect.height * (currentScale - 1)) / 2 : 300;
    return {
      x: Math.max(-maxX, Math.min(maxX, x)),
      y: Math.max(-maxY, Math.min(maxY, y)),
    };
  };

  const resetZoom = () => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  };

  const applyScale = (nextScale: number) => {
    const clamped = clampScale(nextScale);
    setScale(clamped);
    if (clamped <= 1) {
      setOffset({ x: 0, y: 0 });
    } else {
      setOffset((prev) => clampOffset(prev.x, prev.y, clamped));
    }
  };

  const handleToggleDoubleZoom = () => {
    if (scale > 1.05) {
      resetZoom();
    } else {
      applyScale(2.4);
    }
  };

  const goPrev = () => {
    if (images.length <= 1) return;
    onChangeIndex((activeIndex - 1 + images.length) % images.length);
  };

  const goNext = () => {
    if (images.length <= 1) return;
    onChangeIndex((activeIndex + 1) % images.length);
  };

  useEffect(() => {
    resetZoom();
  }, [activeIndex, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goPrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goNext();
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        applyScale(scale + 0.5);
      } else if (e.key === '-') {
        e.preventDefault();
        applyScale(scale - 0.5);
      } else if (e.key === '0') {
        e.preventDefault();
        resetZoom();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, activeIndex, images.length, scale]);

  const safeIndex = images.length > 0 ? Math.max(0, Math.min(activeIndex, images.length - 1)) : 0;
  const currentUrl = images[safeIndex] || '';

  return (
    <AnimatePresence>
      {isOpen && images.length > 0 && (
        <motion.div
          key="product-photo-zoom-modal"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={AROOS_BACKDROP_TRANSITION}
          className="fixed inset-0 z-80 bg-black/95 backdrop-blur-md flex flex-col select-none"
          onClick={onClose}
        >
          {/* Top Controls Bar */}
          <div
            className="flex items-center justify-between gap-3 px-3.5 sm:px-6 py-3 pt-[max(0.75rem,env(safe-area-inset-top))] border-b border-white/10 bg-black/60 text-white shrink-0 z-20"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="min-w-0 flex items-center gap-2.5">
              <span className="text-xs sm:text-sm font-semibold truncate text-white">
                {productName}
              </span>
              {images.length > 1 && (
                <span className="px-2 py-0.5 rounded-full bg-white/15 text-[11px] font-medium tabular-nums shrink-0">
                  {safeIndex + 1}/{images.length}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => applyScale(scale - 0.5)}
                disabled={scale <= MIN_SCALE}
                aria-label="Perkecil"
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 disabled:opacity-35 text-white flex items-center justify-center transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="min-w-11 text-center text-[11px] font-semibold tabular-nums text-white/90">
                {Math.round(scale * 100)}%
              </span>
              <button
                type="button"
                onClick={() => applyScale(scale + 0.5)}
                disabled={scale >= MAX_SCALE}
                aria-label="Perbesar"
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 disabled:opacity-35 text-white flex items-center justify-center transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              {scale > 1.01 && (
                <button
                  type="button"
                  onClick={resetZoom}
                  aria-label="Reset zoom"
                  title="Reset zoom"
                  className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Tutup pratinjau foto"
                className="hidden sm:flex ml-1 w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Interactive Zoom Stage */}
          <div
            ref={stageRef}
            className="relative flex-1 overflow-hidden flex items-center justify-center touch-none"
            onClick={(e) => e.stopPropagation()}
            onWheel={(e) => {
              e.preventDefault();
              const delta = e.deltaY < 0 ? 0.35 : -0.35;
              applyScale(scale + delta);
            }}
            onMouseDown={(e) => {
              if (scale <= 1) return;
              e.preventDefault();
              setIsDragging(true);
              dragStartRef.current = {
                x: e.clientX,
                y: e.clientY,
                origX: offset.x,
                origY: offset.y,
              };
            }}
            onMouseMove={(e) => {
              if (!isDragging || !dragStartRef.current || scale <= 1) return;
              const dx = e.clientX - dragStartRef.current.x;
              const dy = e.clientY - dragStartRef.current.y;
              setOffset(clampOffset(dragStartRef.current.origX + dx, dragStartRef.current.origY + dy, scale));
            }}
            onMouseUp={() => {
              setIsDragging(false);
              dragStartRef.current = null;
            }}
            onMouseLeave={() => {
              setIsDragging(false);
              dragStartRef.current = null;
            }}
            onDoubleClick={handleToggleDoubleZoom}
            onTouchStart={(e) => {
              if (e.touches.length === 2) {
                const dist = Math.hypot(
                  e.touches[0].clientX - e.touches[1].clientX,
                  e.touches[0].clientY - e.touches[1].clientY
                );
                pinchStartRef.current = { dist, scale };
                dragStartRef.current = null;
                swipeStartRef.current = null;
              } else if (e.touches.length === 1) {
                const now = Date.now();
                if (now - lastTapRef.current < 260) {
                  lastTapRef.current = 0;
                  handleToggleDoubleZoom();
                  return;
                }
                lastTapRef.current = now;

                if (scale > 1) {
                  dragStartRef.current = {
                    x: e.touches[0].clientX,
                    y: e.touches[0].clientY,
                    origX: offset.x,
                    origY: offset.y,
                  };
                  swipeStartRef.current = null;
                } else {
                  swipeStartRef.current = {
                    x: e.touches[0].clientX,
                    y: e.touches[0].clientY,
                  };
                  dragStartRef.current = null;
                }
              }
            }}
            onTouchMove={(e) => {
              if (e.touches.length === 2 && pinchStartRef.current) {
                const dist = Math.hypot(
                  e.touches[0].clientX - e.touches[1].clientX,
                  e.touches[0].clientY - e.touches[1].clientY
                );
                const ratio = dist / Math.max(1, pinchStartRef.current.dist);
                applyScale(pinchStartRef.current.scale * ratio);
              } else if (e.touches.length === 1 && scale > 1 && dragStartRef.current) {
                const dx = e.touches[0].clientX - dragStartRef.current.x;
                const dy = e.touches[0].clientY - dragStartRef.current.y;
                setOffset(
                  clampOffset(dragStartRef.current.origX + dx, dragStartRef.current.origY + dy, scale)
                );
              }
            }}
            onTouchEnd={(e) => {
              if (e.touches.length < 2) {
                pinchStartRef.current = null;
              }
              dragStartRef.current = null;
              if (scale <= 1 && swipeStartRef.current && e.changedTouches.length > 0 && images.length > 1) {
                const dx = e.changedTouches[0].clientX - swipeStartRef.current.x;
                const dy = e.changedTouches[0].clientY - swipeStartRef.current.y;
                if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy)) {
                  if (dx < 0) goNext();
                  else goPrev();
                }
              }
              swipeStartRef.current = null;
            }}
          >
            <img
              src={currentUrl}
              alt={`${productName} - foto ${safeIndex + 1}`}
              draggable={false}
              referrerPolicy="no-referrer"
              style={{
                transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
              }}
              className={`max-h-[82dvh] max-w-[94vw] object-contain select-none ${
                isDragging ? '' : 'transition-transform duration-150 ease-out'
              } ${scale > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'}`}
            />

            {/* Left / Right Slide Arrows */}
            {images.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    goPrev();
                  }}
                  aria-label="Foto sebelumnya"
                  className="absolute left-3 sm:left-5 top-1/2 -translate-y-1/2 z-20 w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-black/55 hover:bg-black/80 text-white border border-white/20 backdrop-blur-md flex items-center justify-center transition-all active:scale-90 cursor-pointer"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    goNext();
                  }}
                  aria-label="Foto berikutnya"
                  className="absolute right-3 sm:right-5 top-1/2 -translate-y-1/2 z-20 w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-black/55 hover:bg-black/80 text-white border border-white/20 backdrop-blur-md flex items-center justify-center transition-all active:scale-90 cursor-pointer"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              </>
            )}

            {/* Subtle Helper Hint */}
            <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-black/55 text-white/80 text-[10px] sm:text-[11px] backdrop-blur-xs whitespace-nowrap">
              {scale > 1
                ? 'Geser untuk melihat detail · Ketuk 2x untuk reset'
                : 'Ketuk 2x, cubit, atau gulir untuk zoom'}
            </div>
          </div>

          {/* Bottom Thumbnail Strip & Mobile Close Bar */}
          {(images.length > 1) && (
            <div
              className="hidden sm:flex px-4 py-2.5 bg-black/70 border-t border-white/10 items-center justify-center gap-2 overflow-x-auto no-scrollbar shrink-0"
              onClick={(e) => e.stopPropagation()}
            >
              {images.map((url, idx) => (
                <button
                  key={`${url}-${idx}`}
                  type="button"
                  onClick={() => onChangeIndex(idx)}
                  className={`w-12 h-12 sm:w-14 sm:h-14 rounded-xl overflow-hidden border-2 shrink-0 transition-all cursor-pointer ${
                    safeIndex === idx
                      ? 'border-white opacity-100 scale-105'
                      : 'border-white/25 opacity-55 hover:opacity-90'
                  }`}
                >
                  <img
                    src={url}
                    alt=""
                    className="w-full h-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                </button>
              ))}
            </div>
          )}

          <div
            className="sm:hidden px-4 py-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-black/75 border-t border-white/10 flex flex-col items-center gap-2.5 shrink-0"
            onClick={(e) => e.stopPropagation()}
          >
            {images.length > 1 && (
              <div className="flex items-center justify-center gap-2 overflow-x-auto no-scrollbar w-full">
                {images.map((url, idx) => (
                  <button
                    key={`mobile-${url}-${idx}`}
                    type="button"
                    onClick={() => onChangeIndex(idx)}
                    className={`w-11 h-11 rounded-xl overflow-hidden border-2 shrink-0 transition-all cursor-pointer ${
                      safeIndex === idx
                        ? 'border-white opacity-100 scale-105'
                        : 'border-white/25 opacity-55 hover:opacity-90'
                    }`}
                  >
                    <img
                      src={url}
                      alt=""
                      className="w-full h-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup pratinjau foto"
              className="w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 active:scale-95 text-white flex items-center justify-center transition-all cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
