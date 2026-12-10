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
const DECK_SPRING = { type: 'spring', stiffness: 165, damping: 25, mass: 0.95 } as const;
const ZOOM_EASE = [0.22, 1, 0.36, 1] as const;

function getSignedCircularOffset(idx: number, active: number, total: number): number {
  if (total <= 1) return 0;
  let diff = (idx - active) % total;
  if (diff < 0) diff += total;
  if (diff > total / 2) diff -= total;
  return diff;
}

function getCardRestPose(signedOffset: number, total: number, isMobileViewport: boolean) {
  if (signedOffset === 0) {
    return { x: 0, y: 0, rotate: 0, scale: 1, zIndex: 40, opacity: 1 };
  }
  const peekX = isMobileViewport ? 28 : 44;
  if (total === 2) {
    return { x: peekX, y: 8, rotate: 3.5, scale: 0.92, zIndex: 25, opacity: 1 };
  }
  if (signedOffset === 1) {
    return { x: peekX, y: 8, rotate: 3.5, scale: 0.92, zIndex: 28, opacity: 1 };
  }
  if (signedOffset === -1) {
    return { x: -peekX, y: 8, rotate: -3.5, scale: 0.92, zIndex: 28, opacity: 1 };
  }
  return { x: 0, y: 12, rotate: 0, scale: 0.85, zIndex: 10, opacity: 0.8 };
}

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
  const [swipeDragX, setSwipeDragX] = useState(0);
  const [isInteracting, setIsInteracting] = useState(false);
  const [hoverTilt, setHoverTilt] = useState({ rotateX: 0, rotateY: 0, isHovered: false });
  const [isMobileViewport, setIsMobileViewport] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const activePointersRef = useRef<Map<number, { x: number; y: number; pointerType: string }>>(new Map());
  const dragStartRef = useRef<{ pointerId: number; x: number; y: number; origX: number; origY: number } | null>(null);
  const pinchStartRef = useRef<{ dist: number; scale: number } | null>(null);
  const swipeStartRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
    startTime: number;
    lockedAxis: 'x' | 'y' | null;
  } | null>(null);
  const hadPinchRef = useRef(false);
  const suppressClickRef = useRef(false);
  const lastTapRef = useRef<number>(0);

  const total = images.length;
  const safeIndex = total > 0 ? Math.max(0, Math.min(activeIndex, total - 1)) : 0;

  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  const offsetRef = useRef(offset);
  offsetRef.current = offset;
  const safeIndexRef = useRef(safeIndex);
  safeIndexRef.current = safeIndex;
  const totalRef = useRef(total);
  totalRef.current = total;

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(max-width: 639px)');
    const syncViewport = () => setIsMobileViewport(mq.matches);
    syncViewport();
    mq.addEventListener('change', syncViewport);
    return () => mq.removeEventListener('change', syncViewport);
  }, []);

  const clampScale = (next: number) =>
    Math.min(MAX_SCALE, Math.max(MIN_SCALE, Number(next.toFixed(2))));

  const clampOffset = (x: number, y: number, currentScale: number) => {
    if (currentScale <= 1.01) return { x: 0, y: 0 };
    const rect = cardRef.current?.getBoundingClientRect() || stageRef.current?.getBoundingClientRect();
    const maxX = rect ? (rect.width * (currentScale - 1)) / 2 : 280;
    const maxY = rect ? (rect.height * (currentScale - 1)) / 2 : 340;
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
    if (clamped <= 1.01) {
      setOffset({ x: 0, y: 0 });
    } else {
      setHoverTilt({ rotateX: 0, rotateY: 0, isHovered: false });
      setSwipeDragX(0);
      setOffset((prev) => clampOffset(prev.x, prev.y, clamped));
    }
  };

  const handleToggleDoubleZoom = () => {
    if (scaleRef.current > 1.05) {
      resetZoom();
    } else {
      applyScale(2.35);
    }
  };

  const goPrev = () => {
    const count = totalRef.current;
    if (count <= 1) return;
    onChangeIndex((safeIndexRef.current - 1 + count) % count);
  };

  const goNext = () => {
    const count = totalRef.current;
    if (count <= 1) return;
    onChangeIndex((safeIndexRef.current + 1) % count);
  };

  useEffect(() => {
    resetZoom();
    setSwipeDragX(0);
    setHoverTilt({ rotateX: 0, rotateY: 0, isHovered: false });
  }, [safeIndex, isOpen]);

  useEffect(() => {
    if (!isOpen) {
      activePointersRef.current.clear();
      dragStartRef.current = null;
      pinchStartRef.current = null;
      swipeStartRef.current = null;
      suppressClickRef.current = false;
      return;
    }

    const handlePointerMove = (e: PointerEvent) => {
      if (!activePointersRef.current.has(e.pointerId)) return;
      activePointersRef.current.set(e.pointerId, {
        x: e.clientX,
        y: e.clientY,
        pointerType: e.pointerType,
      });

      const pointers = Array.from(activePointersRef.current.values());
      if (pointers.length === 2 && pinchStartRef.current) {
        suppressClickRef.current = true;
        const dist = Math.hypot(pointers[0].x - pointers[1].x, pointers[0].y - pointers[1].y);
        const ratio = dist / Math.max(1, pinchStartRef.current.dist);
        applyScale(pinchStartRef.current.scale * ratio);
        return;
      }

      if (dragStartRef.current && dragStartRef.current.pointerId === e.pointerId && scaleRef.current > 1.01) {
        const dx = e.clientX - dragStartRef.current.x;
        const dy = e.clientY - dragStartRef.current.y;
        if (Math.abs(dx) > 6 || Math.abs(dy) > 6) {
          suppressClickRef.current = true;
        }
        setOffset(
          clampOffset(
            dragStartRef.current.origX + dx,
            dragStartRef.current.origY + dy,
            scaleRef.current
          )
        );
        return;
      }

      if (
        swipeStartRef.current &&
        swipeStartRef.current.pointerId === e.pointerId &&
        scaleRef.current <= 1.01 &&
        totalRef.current > 1
      ) {
        const dx = e.clientX - swipeStartRef.current.x;
        const dy = e.clientY - swipeStartRef.current.y;
        if (!swipeStartRef.current.lockedAxis && (Math.abs(dx) > 5 || Math.abs(dy) > 5)) {
          swipeStartRef.current.lockedAxis = Math.abs(dx) >= Math.abs(dy) * 0.85 ? 'x' : 'y';
        }
        if (swipeStartRef.current.lockedAxis === 'x') {
          suppressClickRef.current = true;
          setIsInteracting(true);
          setHoverTilt({ rotateX: 0, rotateY: 0, isHovered: false });
          setSwipeDragX(Math.max(-220, Math.min(220, dx)));
        }
      }
    };

    const handlePointerEnd = (e: PointerEvent) => {
      if (!activePointersRef.current.has(e.pointerId)) return;
      activePointersRef.current.delete(e.pointerId);

      if (activePointersRef.current.size < 2) {
        pinchStartRef.current = null;
      }

      if (activePointersRef.current.size === 0) {
        if (
          !hadPinchRef.current &&
          scaleRef.current <= 1.01 &&
          swipeStartRef.current &&
          swipeStartRef.current.pointerId === e.pointerId &&
          totalRef.current > 1
        ) {
          const dx = e.clientX - swipeStartRef.current.x;
          const dy = e.clientY - swipeStartRef.current.y;
          const elapsed = Math.max(1, Date.now() - swipeStartRef.current.startTime);
          const velocityX = Math.abs(dx) / elapsed;
          const shouldSlide =
            (Math.abs(dx) > 32 || (Math.abs(dx) > 16 && velocityX > 0.28)) &&
            Math.abs(dx) > Math.abs(dy);

          if (shouldSlide) {
            suppressClickRef.current = true;
            if (dx < 0) goNext();
            else goPrev();
          }
        }

        setSwipeDragX(0);
        setIsInteracting(false);
        dragStartRef.current = null;
        swipeStartRef.current = null;

        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 50);
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerEnd);
    window.addEventListener('pointercancel', handlePointerEnd);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerEnd);
      window.removeEventListener('pointercancel', handlePointerEnd);
    };
  }, [isOpen]);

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
  }, [isOpen, safeIndex, total, scale]);

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    suppressClickRef.current = false;
    activePointersRef.current.set(e.pointerId, {
      x: e.clientX,
      y: e.clientY,
      pointerType: e.pointerType,
    });

    const pointers = Array.from(activePointersRef.current.values());
    if (pointers.length === 2) {
      hadPinchRef.current = true;
      setIsInteracting(true);
      setSwipeDragX(0);
      const dist = Math.hypot(pointers[0].x - pointers[1].x, pointers[0].y - pointers[1].y);
      pinchStartRef.current = { dist, scale: scaleRef.current };
      dragStartRef.current = null;
      swipeStartRef.current = null;
      return;
    }

    if (pointers.length === 1) {
      hadPinchRef.current = false;
      const targetEl = e.target as HTMLElement | null;
      const hitFrontCard = Boolean(cardRef.current && targetEl && cardRef.current.contains(targetEl));

      if (e.pointerType !== 'mouse' && hitFrontCard) {
        const now = Date.now();
        if (now - lastTapRef.current < 260) {
          lastTapRef.current = 0;
          handleToggleDoubleZoom();
          return;
        }
        lastTapRef.current = now;
      }

      if (scaleRef.current > 1.01) {
        setIsInteracting(true);
        dragStartRef.current = {
          pointerId: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          origX: offsetRef.current.x,
          origY: offsetRef.current.y,
        };
        swipeStartRef.current = null;
      } else if (total > 1) {
        swipeStartRef.current = {
          pointerId: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          startTime: Date.now(),
          lockedAxis: null,
        };
        dragStartRef.current = null;
      }
    }
  };

  const handleCardPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse' || isInteracting || scale > 1.02 || !cardRef.current) return;
    const rect = cardRef.current.getBoundingClientRect();
    const px = (e.clientX - rect.left) / Math.max(1, rect.width) - 0.5;
    const py = (e.clientY - rect.top) / Math.max(1, rect.height) - 0.5;
    setHoverTilt({
      rotateX: Number((-py * 4.5).toFixed(2)),
      rotateY: Number((px * 4.5).toFixed(2)),
      isHovered: true,
    });
  };

  return (
    <AnimatePresence>
      {isOpen && total > 0 && (
        <motion.div
          key="product-photo-zoom-modal"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ ...AROOS_BACKDROP_TRANSITION, duration: 0.36 }}
          className="fixed inset-0 z-80 bg-[#f7f7f5]/90 backdrop-blur-3xl backdrop-saturate-150 flex flex-col select-none overflow-hidden"
          onClick={onClose}
        >
          {/* Clean Unboxed Top Header Bar */}
          <motion.header
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.42, ease: ZOOM_EASE }}
            className="flex items-center justify-between gap-3 px-4 sm:px-8 py-3 pt-[max(0.75rem,env(safe-area-inset-top))] shrink-0 z-40"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="min-w-0 flex items-center gap-2">
              <h2 className="text-[13px] sm:text-sm font-medium tracking-tight truncate text-neutral-900">
                {productName}
              </h2>
              {total > 1 && (
                <>
                  <span aria-hidden="true" className="text-neutral-400 text-xs shrink-0">
                    ·
                  </span>
                  <span className="text-xs font-medium tabular-nums shrink-0 text-neutral-500">
                    {safeIndex + 1}/{total}
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-0.5 sm:gap-1 shrink-0 text-neutral-800">
              <button
                type="button"
                onClick={() => applyScale(scale - 0.5)}
                disabled={scale <= MIN_SCALE}
                aria-label="Perkecil"
                title="Perkecil"
                className="w-10 h-10 sm:w-9 sm:h-9 rounded-lg hover:bg-black/5 active:bg-black/10 disabled:opacity-30 text-neutral-800 flex items-center justify-center transition-colors duration-150 cursor-pointer disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-900"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="w-10 text-center text-xs font-medium tabular-nums text-neutral-700 whitespace-nowrap shrink-0">
                {Math.round(scale * 100)}%
              </span>
              <button
                type="button"
                onClick={() => applyScale(scale + 0.5)}
                disabled={scale >= MAX_SCALE}
                aria-label="Perbesar"
                title="Perbesar"
                className="w-10 h-10 sm:w-9 sm:h-9 rounded-lg hover:bg-black/5 active:bg-black/10 disabled:opacity-30 text-neutral-800 flex items-center justify-center transition-colors duration-150 cursor-pointer disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-900"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              {scale > 1.02 && (
                <button
                  type="button"
                  onClick={resetZoom}
                  aria-label="Reset zoom"
                  title="Reset zoom"
                  className="w-10 h-10 sm:w-9 sm:h-9 rounded-lg hover:bg-black/5 active:bg-black/10 text-neutral-700 hover:text-neutral-950 flex items-center justify-center transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-900"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              )}
              <span aria-hidden="true" className="w-px h-4 bg-black/12 mx-1 shrink-0" />
              <button
                type="button"
                onClick={onClose}
                aria-label="Tutup pratinjau foto"
                title="Tutup"
                className="w-11 h-11 sm:w-9 sm:h-9 rounded-lg hover:bg-black/5 active:bg-black/10 text-neutral-900 flex items-center justify-center transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-900"
              >
                <X className="w-[18px] h-[18px]" />
              </button>
            </div>
          </motion.header>

          {/* Interactive Card-Stack Stage */}
          <div
            ref={stageRef}
            className="relative flex-1 flex items-center justify-center px-9 sm:px-24 py-3 sm:py-5 overflow-visible touch-none"
            onPointerDown={handleStagePointerDown}
            onClick={(e) => {
              if (suppressClickRef.current) {
                e.stopPropagation();
                suppressClickRef.current = false;
                return;
              }
              onClose();
            }}
            onWheel={(e) => {
              e.stopPropagation();
              const delta = e.deltaY < 0 ? 0.35 : -0.35;
              applyScale(scale + delta);
            }}
          >
            {/* Hovering Card-Stack Container */}
            <motion.div
              initial={{ opacity: 0, scale: 0.92, y: 22 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94, y: 14 }}
              transition={{ duration: 0.55, ease: ZOOM_EASE }}
              className="relative flex items-center justify-center w-full max-w-[min(76vw,380px)] sm:max-w-[min(56vw,450px)] aspect-[3/4] max-h-[68dvh] [perspective:1200px] touch-none"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Subtle Frosted Depth Cards when Single Photo */}
              {total === 1 && (
                <>
                  <motion.div
                    initial={{ rotate: 0, x: 0, y: 0, scale: 0.96 }}
                    animate={{ rotate: -3.5, x: isMobileViewport ? -14 : -20, y: 10, scale: 0.92 }}
                    transition={DECK_SPRING}
                    className="pointer-events-none absolute inset-0 rounded-2xl sm:rounded-3xl bg-white/70 backdrop-blur-md shadow-[0_18px_40px_rgba(0,0,0,0.06)]"
                  />
                  <motion.div
                    initial={{ rotate: 0, x: 0, y: 0, scale: 0.98 }}
                    animate={{ rotate: 3, x: isMobileViewport ? 14 : 20, y: 6, scale: 0.95 }}
                    transition={DECK_SPRING}
                    className="pointer-events-none absolute inset-0 rounded-2xl sm:rounded-3xl bg-white/85 backdrop-blur-md shadow-[0_20px_45px_rgba(0,0,0,0.08)]"
                  />
                </>
              )}

              {/* Persistent Uniform <motion.div> Deck — Uninterrupted Continuous Spring Slide */}
              {images.map((url, idx) => {
                const signedOffset = getSignedCircularOffset(idx, safeIndex, total);
                const isFront = signedOffset === 0;
                const pose = getCardRestPose(signedOffset, total, isMobileViewport);
                const isSidePeek = Math.abs(signedOffset) === 1;
                const isZoomed = scale > 1.02;

                const targetX = isFront
                  ? isZoomed
                    ? 0
                    : swipeDragX
                  : isZoomed
                    ? pose.x * 0.5
                    : pose.x + (isSidePeek ? swipeDragX * 0.14 : 0);

                const targetY = isFront
                  ? isZoomed
                    ? 0
                    : hoverTilt.isHovered
                      ? -4
                      : 0
                  : pose.y;

                const targetRotate = isFront
                  ? isZoomed
                    ? 0
                    : swipeDragX * 0.04
                  : pose.rotate;

                const targetScale = isFront
                  ? isZoomed
                    ? 1
                    : hoverTilt.isHovered
                      ? 1.012
                      : 1
                  : pose.scale;

                return (
                  <motion.div
                    key={`deck-card-${idx}`}
                    ref={isFront ? cardRef : undefined}
                    role={isFront ? undefined : 'button'}
                    tabIndex={isFront ? -1 : 0}
                    aria-label={isFront ? undefined : `Lihat foto ${idx + 1}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (suppressClickRef.current) {
                        suppressClickRef.current = false;
                        return;
                      }
                      if (!isFront) {
                        onChangeIndex(idx);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (!isFront && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault();
                        onChangeIndex(idx);
                      }
                    }}
                    animate={{
                      x: targetX,
                      y: targetY,
                      rotate: targetRotate,
                      rotateX: isFront && !isZoomed ? hoverTilt.rotateX : 0,
                      rotateY: isFront && !isZoomed ? hoverTilt.rotateY : 0,
                      scale: targetScale,
                      opacity: !isFront && isZoomed ? 0.14 : pose.opacity,
                    }}
                    whileHover={
                      !isFront && isSidePeek && !isZoomed
                        ? { y: pose.y - 4, scale: pose.scale + 0.015 }
                        : undefined
                    }
                    transition={
                      isFront && swipeDragX !== 0
                        ? { duration: 0 }
                        : DECK_SPRING
                    }
                    onPointerMove={isFront ? handleCardPointerMove : undefined}
                    onPointerLeave={
                      isFront
                        ? () => {
                            setHoverTilt({ rotateX: 0, rotateY: 0, isHovered: false });
                          }
                        : undefined
                    }
                    onDoubleClick={isFront ? handleToggleDoubleZoom : undefined}
                    className={`absolute inset-0 rounded-2xl sm:rounded-3xl overflow-hidden bg-neutral-200 touch-none ${
                      isFront
                        ? `z-40 shadow-[0_24px_56px_rgba(0,0,0,0.16)] ${
                            isZoomed ? 'cursor-grab active:cursor-grabbing' : 'cursor-grab active:cursor-grabbing sm:cursor-zoom-in'
                          }`
                        : isSidePeek
                          ? 'z-30 shadow-[0_14px_34px_rgba(0,0,0,0.11)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-900'
                          : 'z-10 shadow-[0_14px_34px_rgba(0,0,0,0.1)] cursor-pointer focus-visible:outline-none'
                    }`}
                  >
                    <motion.div
                      animate={
                        isFront
                          ? { x: offset.x, y: offset.y, scale }
                          : { x: 0, y: 0, scale: 1 }
                      }
                      transition={
                        isFront && isInteracting
                          ? { duration: 0 }
                          : { duration: 0.45, ease: ZOOM_EASE }
                      }
                      className="w-full h-full flex items-center justify-center touch-none"
                    >
                      <img
                        src={url}
                        alt={isFront ? `${productName} - foto ${idx + 1}` : ''}
                        draggable={false}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover select-none pointer-events-none"
                      />
                    </motion.div>
                  </motion.div>
                );
              })}
            </motion.div>

            {/* Desktop-Only Minimal Unboxed Side Arrows (Hidden on Mobile) */}
            {total > 1 && (
              <>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    goPrev();
                  }}
                  aria-label="Foto sebelumnya"
                  className="hidden sm:flex absolute left-6 lg:left-10 top-1/2 -translate-y-1/2 z-50 w-11 h-11 rounded-xl text-neutral-700 hover:text-neutral-950 hover:bg-black/5 active:scale-95 items-center justify-center transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-900"
                >
                  <ChevronLeft className="w-6 h-6 stroke-[1.75]" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    goNext();
                  }}
                  aria-label="Foto berikutnya"
                  className="hidden sm:flex absolute right-6 lg:right-10 top-1/2 -translate-y-1/2 z-50 w-11 h-11 rounded-xl text-neutral-700 hover:text-neutral-950 hover:bg-black/5 active:scale-95 items-center justify-center transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-900"
                >
                  <ChevronRight className="w-6 h-6 stroke-[1.75]" />
                </button>
              </>
            )}
          </div>

          {/* Unboxed Bottom Thumbnail Strip */}
          {total > 1 ? (
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              transition={{ duration: 0.42, ease: ZOOM_EASE }}
              className="px-4 py-3 pb-[max(1rem,env(safe-area-inset-bottom))] flex items-center justify-center shrink-0 z-40"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center gap-2.5 overflow-x-auto no-scrollbar max-w-full py-1 px-2">
                {images.map((url, idx) => {
                  const isActive = safeIndex === idx;
                  return (
                    <button
                      key={`thumb-${url}-${idx}`}
                      type="button"
                      onClick={() => onChangeIndex(idx)}
                      aria-label={`Pilih foto ${idx + 1}`}
                      aria-current={isActive ? 'true' : undefined}
                      className="group flex flex-col items-center gap-1.5 shrink-0 cursor-pointer focus-visible:outline-none"
                    >
                      <div
                        className={`w-10 h-10 sm:w-11 sm:h-11 rounded-lg overflow-hidden transition-all duration-200 ${
                          isActive
                            ? 'opacity-100 scale-100 shadow-sm'
                            : 'opacity-45 scale-95 group-hover:opacity-80'
                        }`}
                      >
                        <img
                          src={url}
                          alt=""
                          className="w-full h-full object-cover"
                          referrerPolicy="no-referrer"
                        />
                      </div>
                      <span
                        className={`h-[2px] rounded-full transition-all duration-200 ${
                          isActive ? 'w-5 bg-neutral-900' : 'w-0 bg-transparent'
                        }`}
                      />
                    </button>
                  );
                })}
              </div>
            </motion.div>
          ) : (
            <div className="h-[max(1rem,env(safe-area-inset-bottom))] shrink-0" />
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
};
