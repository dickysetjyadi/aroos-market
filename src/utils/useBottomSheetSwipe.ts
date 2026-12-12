import React, { useCallback, useEffect, useRef, useState } from 'react';
import { animate, useMotionValue } from 'motion/react';
import { AROOS_EASE } from './motionPresets';

interface UseBottomSheetSwipeOptions {
  isOpen: boolean;
  onClose: () => void;
  /** Breakpoint width (px) below which the modal renders as a bottom sheet. Default 640 (Tailwind `sm`). */
  mobileMaxWidth?: number;
  /** Downward drag distance (px) required to dismiss. Default 84. */
  dismissThreshold?: number;
  /** Downward flick velocity (px/ms) required to dismiss. Default 0.42. */
  velocityThreshold?: number;
}

function isInteractiveControl(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest('button, a, input, textarea, select, option, [role="button"], [data-no-sheet-drag]')
  );
}

export function useBottomSheetSwipe({
  isOpen,
  onClose,
  mobileMaxWidth = 640,
  dismissThreshold = 84,
  velocityThreshold = 0.42,
}: UseBottomSheetSwipeOptions) {
  const y = useMotionValue(0);
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);
  const [sheetNode, setSheetNode] = useState<HTMLDivElement | null>(null);
  const [isMobileSheet, setIsMobileSheet] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < mobileMaxWidth : false
  );

  const sheetRef = useCallback((node: HTMLDivElement | null) => {
    setSheetNode(node);
  }, []);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const dragStateRef = useRef<{
    active: boolean;
    lockedAxis: 'y' | 'scroll' | null;
    fromHeader: boolean;
    startX: number;
    startY: number;
    lastY: number;
    lastTime: number;
    velocityY: number;
    pointerId: number | null;
  }>({
    active: false,
    lockedAxis: null,
    fromHeader: false,
    startX: 0,
    startY: 0,
    lastY: 0,
    lastTime: 0,
    velocityY: 0,
    pointerId: null,
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const update = () => setIsMobileSheet(window.innerWidth < mobileMaxWidth);
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [mobileMaxWidth]);

  useEffect(() => {
    if (isOpen) {
      y.stop();
      y.set(0);
    }
  }, [isOpen, y]);

  const finishDrag = useCallback(
    (currentOffset: number, velocityY: number) => {
      const state = dragStateRef.current;
      state.active = false;
      state.lockedAxis = null;
      state.fromHeader = false;
      state.pointerId = null;

      if (currentOffset <= 0) {
        y.set(0);
        return;
      }

      if (currentOffset >= dismissThreshold || (currentOffset > 28 && velocityY >= velocityThreshold)) {
        animate(y, Math.max(currentOffset + 90, 180), {
          duration: 0.18,
          ease: AROOS_EASE,
        });
        onCloseRef.current();
      } else {
        animate(y, 0, {
          type: 'spring',
          stiffness: 480,
          damping: 36,
          mass: 0.7,
        });
      }
    },
    [dismissThreshold, velocityThreshold, y]
  );

  // Native non-passive touch listeners so Android Chrome & iOS Safari never pull-to-refresh while swiping down
  useEffect(() => {
    if (!sheetNode || !isOpen || !isMobileSheet) return;

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      if (isInteractiveControl(e.target)) return;

      const touch = e.touches[0];
      const targetEl = e.target instanceof Element ? e.target : null;
      const fromHeader = Boolean(targetEl?.closest('[data-sheet-handle]'));
      const scrollEl = scrollBodyRef.current;
      const atTop = !scrollEl || scrollEl.scrollTop <= 1;

      if (!fromHeader && !atTop) return;

      y.stop();
      dragStateRef.current = {
        active: true,
        lockedAxis: null,
        fromHeader,
        startX: touch.clientX,
        startY: touch.clientY,
        lastY: 0,
        lastTime: performance.now(),
        velocityY: 0,
        pointerId: null,
      };
    };

    const handleTouchMove = (e: TouchEvent) => {
      const state = dragStateRef.current;
      if (!state.active || e.touches.length !== 1) return;

      const touch = e.touches[0];
      const dy = touch.clientY - state.startY;
      const dx = touch.clientX - state.startX;

      if (!state.lockedAxis) {
        if (Math.abs(dy) < 6 && Math.abs(dx) < 6) return;

        if (Math.abs(dx) > Math.abs(dy) || dy < 0) {
          state.active = false;
          state.lockedAxis = 'scroll';
          return;
        }

        const scrollEl = scrollBodyRef.current;
        if (!state.fromHeader && scrollEl && scrollEl.scrollTop > 1) {
          state.active = false;
          state.lockedAxis = 'scroll';
          return;
        }

        state.lockedAxis = 'y';
      }

      if (state.lockedAxis === 'y') {
        if (e.cancelable) e.preventDefault();
        const clamped = Math.max(0, dy);
        const now = performance.now();
        const dt = Math.max(1, now - state.lastTime);
        state.velocityY = (clamped - state.lastY) / dt;
        state.lastY = clamped;
        state.lastTime = now;
        y.set(clamped);
      }
    };

    const handleTouchEnd = () => {
      const state = dragStateRef.current;
      if (!state.active) return;
      if (state.lockedAxis === 'y') {
        finishDrag(y.get(), state.velocityY);
      } else {
        state.active = false;
        state.lockedAxis = null;
      }
    };

    const handleTouchCancel = () => {
      const state = dragStateRef.current;
      if (!state.active) return;
      finishDrag(0, 0);
    };

    sheetNode.addEventListener('touchstart', handleTouchStart, { passive: true });
    sheetNode.addEventListener('touchmove', handleTouchMove, { passive: false });
    sheetNode.addEventListener('touchend', handleTouchEnd, { passive: true });
    sheetNode.addEventListener('touchcancel', handleTouchCancel, { passive: true });

    return () => {
      sheetNode.removeEventListener('touchstart', handleTouchStart);
      sheetNode.removeEventListener('touchmove', handleTouchMove);
      sheetNode.removeEventListener('touchend', handleTouchEnd);
      sheetNode.removeEventListener('touchcancel', handleTouchCancel);
    };
  }, [sheetNode, isOpen, isMobileSheet, finishDrag, y]);

  // Mouse/Pen pointer drag on header/handle (useful on desktop responsive testing & touch laptops)
  useEffect(() => {
    if (!isOpen || !isMobileSheet) return;

    const handleWindowPointerMove = (e: PointerEvent) => {
      const state = dragStateRef.current;
      if (!state.active || state.pointerId === null || e.pointerId !== state.pointerId) return;

      const dy = e.clientY - state.startY;
      const dx = e.clientX - state.startX;

      if (!state.lockedAxis) {
        if (Math.abs(dy) < 5 && Math.abs(dx) < 5) return;
        if (Math.abs(dx) > Math.abs(dy) || dy < 0) {
          state.active = false;
          state.pointerId = null;
          return;
        }
        state.lockedAxis = 'y';
      }

      if (state.lockedAxis === 'y') {
        const clamped = Math.max(0, dy);
        const now = performance.now();
        const dt = Math.max(1, now - state.lastTime);
        state.velocityY = (clamped - state.lastY) / dt;
        state.lastY = clamped;
        state.lastTime = now;
        y.set(clamped);
      }
    };

    const handleWindowPointerUp = (e: PointerEvent) => {
      const state = dragStateRef.current;
      if (!state.active || state.pointerId === null || e.pointerId !== state.pointerId) return;
      if (state.lockedAxis === 'y') {
        finishDrag(y.get(), state.velocityY);
      } else {
        state.active = false;
        state.lockedAxis = null;
        state.pointerId = null;
      }
    };

    window.addEventListener('pointermove', handleWindowPointerMove);
    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerUp);
    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerUp);
    };
  }, [isOpen, isMobileSheet, finishDrag, y]);

  const handlePointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (!isMobileSheet || e.pointerType === 'touch') return;
    if (e.button !== 0 || isInteractiveControl(e.target)) return;

    y.stop();
    dragStateRef.current = {
      active: true,
      lockedAxis: null,
      fromHeader: true,
      startX: e.clientX,
      startY: e.clientY,
      lastY: 0,
      lastTime: performance.now(),
      velocityY: 0,
      pointerId: e.pointerId,
    };
  };

  return {
    y,
    isMobileSheet,
    sheetRef,
    scrollBodyRef,
    handlePointerDown,
  };
}
