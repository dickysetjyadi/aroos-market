import React, { useEffect, useRef, useState } from 'react';
import { motion, useMotionValue, AnimatePresence } from 'motion/react';
import { RefreshCw } from 'lucide-react';
import { AROOS_EASE } from '../utils/motionPresets';

interface PullToRefreshProps {
  onRefresh: () => Promise<void> | void;
  children: React.ReactNode;
}

export const PullToRefresh: React.FC<PullToRefreshProps> = ({ onRefresh, children }) => {
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [pullDistance, setPullDistance] = useState(0);
  const pullY = useMotionValue(0);
  const startYRef = useRef(0);
  const isPullingRef = useRef(false);
  const threshold = 78;

  useEffect(() => {
    const handleTouchStart = (e: TouchEvent) => {
      if (isRefreshing || window.scrollY > 2) return;
      if (e.touches.length !== 1) return;
      startYRef.current = e.touches[0].clientY;
      isPullingRef.current = true;
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (!isPullingRef.current || isRefreshing) return;
      if (window.scrollY > 2) {
        isPullingRef.current = false;
        setPullDistance(0);
        pullY.set(0);
        return;
      }
      const currentY = e.touches[0].clientY;
      const dy = currentY - startYRef.current;
      if (dy > 0) {
        // Apply resistance curve
        const resisted = Math.min(130, Math.pow(dy, 0.78) * 5.2);
        setPullDistance(resisted);
        pullY.set(resisted);
        if (resisted > 15 && e.cancelable) {
          // Prevent default overscroll bounce where possible
        }
      } else {
        setPullDistance(0);
        pullY.set(0);
      }
    };

    const handleTouchEnd = async () => {
      if (!isPullingRef.current) return;
      isPullingRef.current = false;

      if (pullDistance >= threshold && !isRefreshing) {
        setIsRefreshing(true);
        setPullDistance(threshold);
        pullY.set(threshold);
        try {
          await onRefresh();
        } finally {
          setIsRefreshing(false);
          setPullDistance(0);
          pullY.set(0);
        }
      } else {
        setPullDistance(0);
        pullY.set(0);
      }
    };

    window.addEventListener('touchstart', handleTouchStart, { passive: true });
    window.addEventListener('touchmove', handleTouchMove, { passive: true });
    window.addEventListener('touchend', handleTouchEnd, { passive: true });

    return () => {
      window.removeEventListener('touchstart', handleTouchStart);
      window.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('touchend', handleTouchEnd);
    };
  }, [isRefreshing, pullDistance, pullY]);

  const progress = Math.min(1, pullDistance / threshold);
  const showIndicator = pullDistance > 12 || isRefreshing;

  return (
    <div className="relative min-h-screen flex flex-col">
      <AnimatePresence>
        {showIndicator && (
          <motion.div
            initial={{ opacity: 0, scale: 0.8, y: -20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.8, y: -20 }}
            transition={{ duration: 0.2, ease: AROOS_EASE }}
            className="fixed top-3 left-1/2 -translate-x-1/2 z-[100] pointer-events-none flex items-center justify-center"
          >
            <div className="w-10 h-10 rounded-full bg-white border border-neutral-200/90 shadow-[0_8px_24px_rgba(0,0,0,0.12)] flex items-center justify-center text-neutral-800">
              <RefreshCw
                className={`w-4 h-4 ${isRefreshing ? 'animate-spin text-neutral-900' : 'text-neutral-600'}`}
                style={
                  !isRefreshing
                    ? { transform: `rotate(${progress * 280}deg)` }
                    : undefined
                }
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <motion.div style={{ y: pullY }} className="flex-1 flex flex-col min-h-screen">
        {children}
      </motion.div>
    </div>
  );
};
