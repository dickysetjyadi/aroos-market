import type { Transition } from 'motion/react';

export const AROOS_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export const AROOS_BACKDROP_TRANSITION: Transition = {
  duration: 0.22,
  ease: AROOS_EASE,
};

export const AROOS_MODAL_TRANSITION: Transition = {
  duration: 0.22,
  ease: AROOS_EASE,
};

export const AROOS_PAGE_TRANSITION: Transition = {
  duration: 0.18,
  ease: AROOS_EASE,
};

export const AROOS_TAB_TRANSITION: Transition = {
  duration: 0.16,
  ease: AROOS_EASE,
};

export const AROOS_COLLAPSE_TRANSITION: Transition = {
  height: { duration: 0.28, ease: AROOS_EASE },
  opacity: { duration: 0.2, ease: AROOS_EASE },
};

export const AROOS_DROPDOWN_TRANSITION: Transition = {
  duration: 0.2,
  ease: AROOS_EASE,
};

export const AROOS_PAGE_VARIANTS = {
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -8 },
};

export const AROOS_TAB_VARIANTS = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -6 },
};

export const AROOS_COLLAPSE_VARIANTS = {
  initial: { opacity: 0, height: 0 },
  animate: {
    opacity: 1,
    height: 'auto',
    transition: {
      height: { duration: 0.28, ease: AROOS_EASE },
      opacity: { duration: 0.22, ease: AROOS_EASE },
    },
  },
  exit: {
    opacity: 0,
    height: 0,
    transition: {
      height: { duration: 0.26, ease: AROOS_EASE },
      opacity: { duration: 0.15, ease: 'easeOut' as const },
    },
  },
};

export const AROOS_DROPDOWN_VARIANTS = {
  initial: { opacity: 0, scale: 0.97, y: -8 },
  animate: { opacity: 1, scale: 1, y: 0 },
  exit: { opacity: 0, scale: 0.97, y: -8 },
};

export const AROOS_MODAL_VARIANTS = {
  initial: { opacity: 0, scale: 0.98, y: 10 },
  animate: { opacity: 1, scale: 1, y: 0 },
  exit: { opacity: 0, scale: 0.985, y: 8 },
};
