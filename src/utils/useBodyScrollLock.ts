import { useEffect } from 'react';

let activeLockCount = 0;
let savedScrollY = 0;
let savedStyles: {
  htmlOverflow: string;
  htmlOverscrollBehavior: string;
  htmlScrollBehavior: string;
  bodyOverflow: string;
  bodyOverscrollBehavior: string;
  bodyPosition: string;
  bodyTop: string;
  bodyLeft: string;
  bodyRight: string;
  bodyWidth: string;
} | null = null;

function acquireScrollLock(): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;

  activeLockCount += 1;
  if (activeLockCount > 1) return;

  const html = document.documentElement;
  const body = document.body;

  savedScrollY = window.scrollY || window.pageYOffset || html.scrollTop || 0;
  savedStyles = {
    htmlOverflow: html.style.overflow,
    htmlOverscrollBehavior: html.style.overscrollBehavior,
    htmlScrollBehavior: html.style.scrollBehavior,
    bodyOverflow: body.style.overflow,
    bodyOverscrollBehavior: body.style.overscrollBehavior,
    bodyPosition: body.style.position,
    bodyTop: body.style.top,
    bodyLeft: body.style.left,
    bodyRight: body.style.right,
    bodyWidth: body.style.width,
  };

  html.style.overflow = 'hidden';
  html.style.overscrollBehavior = 'none';

  body.style.overflow = 'hidden';
  body.style.overscrollBehavior = 'none';
  body.style.position = 'fixed';
  body.style.top = `-${savedScrollY}px`;
  body.style.left = '0';
  body.style.right = '0';
  body.style.width = '100%';
}

function releaseScrollLock(): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  if (activeLockCount <= 0) return;

  activeLockCount -= 1;
  if (activeLockCount > 0) return;

  const html = document.documentElement;
  const body = document.body;
  const stylesToRestore = savedStyles;
  const scrollToRestore = savedScrollY;
  savedStyles = null;

  if (stylesToRestore) {
    html.style.overflow = stylesToRestore.htmlOverflow;
    html.style.overscrollBehavior = stylesToRestore.htmlOverscrollBehavior;
    body.style.overflow = stylesToRestore.bodyOverflow;
    body.style.overscrollBehavior = stylesToRestore.bodyOverscrollBehavior;
    body.style.position = stylesToRestore.bodyPosition;
    body.style.top = stylesToRestore.bodyTop;
    body.style.left = stylesToRestore.bodyLeft;
    body.style.right = stylesToRestore.bodyRight;
    body.style.width = stylesToRestore.bodyWidth;

    html.style.scrollBehavior = 'auto';
    window.scrollTo(0, scrollToRestore);
    html.style.scrollBehavior = stylesToRestore.htmlScrollBehavior;
  }
}

/**
 * Reference-counted scroll lock that prevents background page scrolling
 * across desktop & mobile (including iOS Safari and nested/stacked modals).
 */
export function useBodyScrollLock(isLocked: boolean): void {
  useEffect(() => {
    if (!isLocked) return;
    acquireScrollLock();
    return () => {
      releaseScrollLock();
    };
  }, [isLocked]);
}
