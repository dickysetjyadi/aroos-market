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

function getCardRestPose(signedOffset: number, total: number) {
  if (signedOffset === 0) {
    return { x: 0, y: 0, rotate: 0, scale: 1, zIndex: 40, opacity: 1 };
  }
  if (total === 2) {
    return { x: 42, y: 8, rotate: 3.5, scale: 0.92, zIndex: 25, opacity: 1 };
  }
  if (signedOffset === 1) {
    return { x: 44, y: 8, rotate: 3.5, scale: 0.92, zIndex: 28, opacity: 1 };
  }
  if (signedOffset === -1) {
    return { x: -44, y: 8, rotate: -3.5, scale: 0.92, zIndex: 28, opacity: 1 };
  }
  return { x: 0, y: 14, rotate: 0, scale: 0.85, zIndex: 10, opacity: 0.85 };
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

  const stageRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const dragStartRef = useRef<{ x: number; y: number; origX: number; origY: number } | null>(null);
  const pinchStartRef = useRef<{ dist: number; scale: number } | null>(null);
  const swipeStartRef = useRef<{ x: number; y: number; lockedAxis: 'x' | 'y' | null } | null>(null);
  const hadPinchRef = useRef(false);
  const lastTapRef = useRef<number>(0);

  const total = images.length;
  const safeIndex = total > 0 ? Math.max(0, Math.min(activeIndex, total - 1)) : 0;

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
    if (scale > 1.05) {
      resetZoom();
    } else {
      applyScale(2.35);
    }
  };

  const goPrev = () => {
    if (total <= 1) return;
    onChangeIndex((safeIndex - 1 + total) % total);
  };

  const goNext = () => {
    if (total <= 1) return;
    onChangeIndex((safeIndex + 1) % total);
  };

  useEffect(() => {
    resetZoom();
    setSwipeDragX(0);
    setHoverTilt({ rotateX: 0, rotateY: 0, isHovered: false });
  }, [safeIndex, isOpen]);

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

  const handleCardPointerMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (scale > 1.02 || !cardRef.current) return;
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
          transition={{ ...AROOS_BACKDROP_TRANSITION, duration: 0.42 }}
          className="fixed inset-0 z-80 bg-white/55 backdrop-blur-3xl backdrop-saturate-150 flex flex-col select-none overflow-hidden"
          onClick={onClose}
        >
          {/* Floating Frosted Top Bar */}
          <motion.div
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.5, ease: ZOOM_EASE }}
            className="flex items-center justify-between gap-2 px-3.5 sm:px-6 py-2.5 pt-[max(0.7rem,env(safe-area-inset-top))] shrink-0 z-40"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="min-w-0 h-9 flex items-center gap-2 px-3 rounded-full bg-white/65 border border-black/10 backdrop-blur-xl shadow-xs">
              <span className="text-xs font-semibold truncate text-neutral-900 max-w-[155px] sm:max-w-xs">
                {productName}
              </span>
              {total > 1 && (
                <span className="text-[11px] font-medium tabular-nums shrink-0 text-neutral-500 border-l border-black/10 pl-2">
                  {safeIndex + 1}/{total}
                </span>
              )}
            </div>

            <div className="h-9 flex items-center gap-0.5 px-1.5 rounded-full bg-white/65 border border-black/10 backdrop-blur-xl shadow-xs shrink-0 text-neutral-800">
              <button
                type="button"
                onClick={() => applyScale(scale - 0.5)}
                disabled={scale <= MIN_SCALE}
                aria-label="Perkecil"
                title="Perkecil"
                className="w-7 h-7 rounded-full hover:bg-neutral-900/10 disabled:opacity-35 text-neutral-800 flex items-center justify-center transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="w-9 text-center text-[11px] font-semibold tabular-nums text-neutral-900">
                {Math.round(scale * 100)}%
              </span>
              <button
                type="button"
                onClick={() => applyScale(scale + 0.5)}
                disabled={scale >= MAX_SCALE}
                aria-label="Perbesar"
                title="Perbesar"
                className="w-7 h-7 rounded-full hover:bg-neutral-900/10 disabled:opacity-35 text-neutral-800 flex items-center justify-center transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              {scale > 1.02 && (
                <button
                  type="button"
                  onClick={resetZoom}
                  aria-label="Reset zoom"
                  title="Reset zoom"
                  className="w-7 h-7 rounded-full hover:bg-neutral-900/10 text-neutral-800 flex items-center justify-center transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Tutup pratinjau foto"
                title="Tutup"
                className="hidden sm:flex ml-0.5 w-7 h-7 rounded-full bg-neutral-900/8 hover:bg-neutral-900/15 text-neutral-900 items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </motion.div>

          {/* Interactive Card-Stack Stage */}
          <div
            ref={stageRef}
            className="relative flex-1 flex items-center justify-center px-6 sm:px-16 py-4 overflow-visible touch-none"
            onClick={onClose}
            onWheel={(e) => {
              e.stopPropagation();
              const delta = e.deltaY < 0 ? 0.35 : -0.35;
              applyScale(scale + delta);
            }}
          >
            {/* Hovering Card-Stack Container */}
            <motion.div
              initial={{ opacity: 0, scale: 0.9, y: 26 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.92, y: 18 }}
              transition={{ duration: 0.65, ease: ZOOM_EASE }}
              className="relative flex items-center justify-center w-full max-w-[min(82vw,400px)] sm:max-w-[min(62vw,460px)] aspect-[3/4] max-h-[68dvh] [perspective:1200px]"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Subtle Frosted Depth Cards when Single Photo */}
              {total === 1 && (
                <>
                  <motion.div
                    initial={{ rotate: 0, x: 0, y: 0, scale: 0.96 }}
                    animate={{ rotate: -4, x: -20, y: 10, scale: 0.92 }}
                    transition={DECK_SPRING}
                    className="pointer-events-none absolute inset-0 rounded-3xl bg-white/45 backdrop-blur-md shadow-[0_18px_45px_rgba(0,0,0,0.09)]"
                  />
                  <motion.div
                    initial={{ rotate: 0, x: 0, y: 0, scale: 0.98 }}
                    animate={{ rotate: 3.5, x: 20, y: 6, scale: 0.95 }}
                    transition={DECK_SPRING}
                    className="pointer-events-none absolute inset-0 rounded-3xl bg-white/60 backdrop-blur-md shadow-[0_20px_50px_rgba(0,0,0,0.11)]"
                  />
                </>
              )}

              {/* Persistent Uniform <motion.div> Deck — Uninterrupted Continuous Spring Slide */}
              {images.map((url, idx) => {
                const signedOffset = getSignedCircularOffset(idx, safeIndex, total);
                const isFront = signedOffset === 0;
                const pose = getCardRestPose(signedOffset, total);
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
                      ? -5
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
                      ? 1.015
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
                      opacity: !isFront && isZoomed ? 0.16 : pose.opacity,
                    }}
                    whileHover={
                      !isFront && isSidePeek && !isZoomed
                        ? { y: pose.y - 5, scale: pose.scale + 0.02 }
                        : undefined
                    }
                    transition={
                      isFront && swipeDragX !== 0
                        ? { duration: 0 }
                        : DECK_SPRING
                    }
                    onMouseMove={isFront ? handleCardPointerMove : undefined}
                    onMouseEnter={
                      isFront
                        ? () => {
                            if (scale <= 1.01) {
                              setHoverTilt((prev) => ({ ...prev, isHovered: true }));
                            }
                          }
                        : undefined
                    }
                    onMouseLeave={
                      isFront
                        ? () => {
                            setHoverTilt({ rotateX: 0, rotateY: 0, isHovered: false });
                            setIsInteracting(false);
                            dragStartRef.current = null;
                          }
                        : undefined
                    }
                    onDoubleClick={isFront ? handleToggleDoubleZoom : undefined}
                    onMouseDown={
                      isFront
                        ? (e) => {
                            if (scale <= 1.01) return;
                            e.preventDefault();
                            setIsInteracting(true);
                            dragStartRef.current = {
                              x: e.clientX,
                              y: e.clientY,
                              origX: offset.x,
                              origY: offset.y,
                            };
                          }
                        : undefined
                    }
                    onMouseMoveCapture={
                      isFront
                        ? (e) => {
                            if (!isInteracting || !dragStartRef.current || scale <= 1.01) return;
                            const dx = e.clientX - dragStartRef.current.x;
                            const dy = e.clientY - dragStartRef.current.y;
                            setOffset(
                              clampOffset(
                                dragStartRef.current.origX + dx,
                                dragStartRef.current.origY + dy,
                                scale
                              )
                            );
                          }
                        : undefined
                    }
                    onMouseUp={
                      isFront
                        ? () => {
                            setIsInteracting(false);
                            dragStartRef.current = null;
                          }
                        : undefined
                    }
                    onTouchStart={
                      isFront
                        ? (e) => {
                            if (e.touches.length === 2) {
                              hadPinchRef.current = true;
                              setIsInteracting(true);
                              setSwipeDragX(0);
                              const dist = Math.hypot(
                                e.touches[0].clientX - e.touches[1].clientX,
                                e.touches[0].clientY - e.touches[1].clientY
                              );
                              pinchStartRef.current = { dist, scale };
                              dragStartRef.current = null;
                              swipeStartRef.current = null;
                            } else if (e.touches.length === 1) {
                              hadPinchRef.current = false;
                              const now = Date.now();
                              if (now - lastTapRef.current < 260) {
                                lastTapRef.current = 0;
                                handleToggleDoubleZoom();
                                return;
                              }
                              lastTapRef.current = now;

                              if (scale > 1.01) {
                                setIsInteracting(true);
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
                                  lockedAxis: null,
                                };
                                dragStartRef.current = null;
                              }
                            }
                          }
                        : undefined
                    }
                    onTouchMove={
                      isFront
                        ? (e) => {
                            if (e.touches.length === 2 && pinchStartRef.current) {
                              const dist = Math.hypot(
                                e.touches[0].clientX - e.touches[1].clientX,
                                e.touches[0].clientY - e.touches[1].clientY
                              );
                              const ratio = dist / Math.max(1, pinchStartRef.current.dist);
                              applyScale(pinchStartRef.current.scale * ratio);
                            } else if (e.touches.length === 1 && scale > 1.01 && dragStartRef.current) {
                              const dx = e.touches[0].clientX - dragStartRef.current.x;
                              const dy = e.touches[0].clientY - dragStartRef.current.y;
                              setOffset(
                                clampOffset(
                                  dragStartRef.current.origX + dx,
                                  dragStartRef.current.origY + dy,
                                  scale
                                )
                              );
                            } else if (
                              e.touches.length === 1 &&
                              scale <= 1.01 &&
                              swipeStartRef.current &&
                              total > 1
                            ) {
                              const dx = e.touches[0].clientX - swipeStartRef.current.x;
                              const dy = e.touches[0].clientY - swipeStartRef.current.y;
                              if (!swipeStartRef.current.lockedAxis && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
                                swipeStartRef.current.lockedAxis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
                              }
                              if (swipeStartRef.current.lockedAxis === 'x') {
                                setSwipeDragX(Math.max(-180, Math.min(180, dx)));
                              }
                            }
                          }
                        : undefined
                    }
                    onTouchEnd={
                      isFront
                        ? (e) => {
                            if (e.touches.length < 2) {
                              pinchStartRef.current = null;
                            }
                            if (e.touches.length === 0) {
                              setIsInteracting(false);
                            }
                            dragStartRef.current = null;

                            const finalSwipeX = swipeDragX;
                            setSwipeDragX(0);

                            if (
                              !hadPinchRef.current &&
                              scale <= 1.01 &&
                              swipeStartRef.current &&
                              e.changedTouches.length > 0 &&
                              total > 1
                            ) {
                              const dx = e.changedTouches[0].clientX - swipeStartRef.current.x;
                              const dy = e.changedTouches[0].clientY - swipeStartRef.current.y;
                              const travel = Math.abs(finalSwipeX) > 42 ? finalSwipeX : dx;
                              if (Math.abs(travel) > 42 && Math.abs(dx) > Math.abs(dy)) {
                                if (travel < 0) goNext();
                                else goPrev();
                              }
                            }
                            swipeStartRef.current = null;
                          }
                        : undefined
                    }
                    className={`absolute inset-0 rounded-3xl overflow-hidden bg-neutral-200 ${
                      isFront
                        ? `z-40 shadow-[0_28px_65px_rgba(0,0,0,0.22)] ${
                            isZoomed ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'
                          }`
                        : isSidePeek
                          ? 'z-30 shadow-[0_18px_45px_rgba(0,0,0,0.16)] cursor-pointer focus:outline-none'
                          : 'z-10 shadow-[0_18px_45px_rgba(0,0,0,0.16)] cursor-pointer focus:outline-none'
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
                      className="w-full h-full flex items-center justify-center"
                    >
                      <img
                        src={url}
                        alt={isFront ? `${productName} - foto ${idx + 1}` : ''}
                        draggable={false}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover select-none"
                      />
                    </motion.div>
                  </motion.div>
                );
              })}
            </motion.div>

            {/* Left / Right Floating Frosted Arrows */}
            {total > 1 && (
              <>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    goPrev();
                  }}
                  aria-label="Foto sebelumnya"
                  className="absolute left-3 sm:left-6 top-1/2 -translate-y-1/2 z-50 w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-white/85 hover:bg-white text-neutral-900 border border-black/10 backdrop-blur-xl shadow-md flex items-center justify-center transition-all duration-300 active:scale-90 cursor-pointer"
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
                  className="absolute right-3 sm:right-6 top-1/2 -translate-y-1/2 z-50 w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-white/85 hover:bg-white text-neutral-900 border border-black/10 backdrop-blur-xl shadow-md flex items-center justify-center transition-all duration-300 active:scale-90 cursor-pointer"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              </>
            )}
          </div>

          {/* Floating Frosted Thumbnail Dock (Desktop) */}
          {total > 1 && (
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              transition={{ duration: 0.5, ease: ZOOM_EASE }}
              className="hidden sm:flex px-4 py-2.5 items-center justify-center shrink-0 z-40"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center gap-1.5 p-1.5 rounded-xl bg-white/65 border border-black/10 backdrop-blur-xl shadow-xs">
                {images.map((url, idx) => (
                  <button
                    key={`thumb-${url}-${idx}`}
                    type="button"
                    onClick={() => onChangeIndex(idx)}
                    className={`w-9 h-9 rounded-lg overflow-hidden shrink-0 transition-all duration-300 cursor-pointer ${
                      safeIndex === idx
                        ? 'opacity-100 ring-1 ring-neutral-900/85'
                        : 'opacity-45 hover:opacity-85'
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
            </motion.div>
          )}

          {/* Mobile Bottom Controls */}
          <div
            className="sm:hidden px-4 py-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex flex-col items-center gap-2 shrink-0 z-40"
            onClick={(e) => e.stopPropagation()}
          >
            {total > 1 && (
              <div className="flex items-center justify-center gap-1.5 p-1.5 rounded-xl bg-white/65 border border-black/10 backdrop-blur-xl shadow-xs overflow-x-auto no-scrollbar max-w-full">
                {images.map((url, idx) => (
                  <button
                    key={`mobile-thumb-${url}-${idx}`}
                    type="button"
                    onClick={() => onChangeIndex(idx)}
                    className={`w-8 h-8 rounded-lg overflow-hidden shrink-0 transition-all duration-300 cursor-pointer ${
                      safeIndex === idx
                        ? 'opacity-100 ring-1 ring-neutral-900/85'
                        : 'opacity-45 hover:opacity-85'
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
              className="w-9 h-9 rounded-full bg-white/75 hover:bg-white active:scale-95 text-neutral-900 border border-black/10 backdrop-blur-xl shadow-sm flex items-center justify-center transition-all cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
