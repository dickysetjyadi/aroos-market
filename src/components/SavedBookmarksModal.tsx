import React, { useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Bookmark,
  BookmarkCheck,
  BookmarkPlus,
  Search,
  Trash2,
  X,
  ArrowUpRight,
  LogIn,
} from 'lucide-react';
import { SavedSearchPreset } from '../types';
import { useBodyScrollLock } from '../utils/useBodyScrollLock';
import { useBottomSheetSwipe } from '../utils/useBottomSheetSwipe';
import {
  AROOS_BACKDROP_TRANSITION,
  AROOS_EASE,
  AROOS_MODAL_TRANSITION,
  AROOS_MODAL_VARIANTS,
} from '../utils/motionPresets';
import { getCategorySpec } from '../data/categorySpecs';

interface SavedBookmarksModalProps {
  isOpen: boolean;
  onClose: () => void;
  isRegistered: boolean;
  savedSearches: SavedSearchPreset[];
  activeSavedSearchId: string | null;
  hasSaveableCriteria: boolean;
  currentSearchLabel?: string;
  onSaveCurrent: () => void | Promise<void>;
  onSelectBookmark: (preset: SavedSearchPreset) => void;
  onDeleteBookmark: (preset: SavedSearchPreset) => void | Promise<void>;
  onRequireAuth: () => void;
}

function getPresetChips(preset: SavedSearchPreset): string[] {
  const chips: string[] = [];
  if (preset.query.trim()) {
    chips.push(`"${preset.query.trim()}"`);
  }
  if (preset.category && preset.category !== 'Semua') {
    chips.push(
      preset.subCategory && preset.subCategory !== 'Semua'
        ? preset.subCategory
        : getCategorySpec(preset.category).label
    );
  }
  if (Array.isArray(preset.sizes) && preset.sizes.length > 0) {
    chips.push(`Ukuran ${preset.sizes.slice(0, 3).join(', ')}${preset.sizes.length > 3 ? '+' : ''}`);
  }
  if (preset.gender && preset.gender !== 'Semua') {
    chips.push(preset.gender);
  }
  if (preset.minPrice.trim() || preset.maxPrice.trim()) {
    const minTxt = preset.minPrice.trim()
      ? `Rp${Number(preset.minPrice).toLocaleString('id-ID')}`
      : 'Min';
    const maxTxt = preset.maxPrice.trim()
      ? `Rp${Number(preset.maxPrice).toLocaleString('id-ID')}`
      : 'Maks';
    chips.push(`${minTxt} - ${maxTxt}`);
  }
  if (preset.condition && preset.condition !== 'Semua') {
    chips.push(preset.condition);
  }
  if (preset.city && preset.city !== 'Semua Kota') {
    chips.push(preset.city);
  }
  if (preset.onlyAvailable) {
    chips.push('Tersedia saja');
  }
  if (preset.isFollowingOnly) {
    chips.push('Toko diikuti');
  }
  if (preset.sortBy && preset.sortBy !== 'baru') {
    const sortMap: Record<string, string> = {
      murah: 'Termurah',
      mahal: 'Termahal',
      lama: 'Terlama',
    };
    if (sortMap[preset.sortBy]) chips.push(sortMap[preset.sortBy]);
  }
  return chips;
}

export const SavedBookmarksModal: React.FC<SavedBookmarksModalProps> = ({
  isOpen,
  onClose,
  isRegistered,
  savedSearches,
  activeSavedSearchId,
  hasSaveableCriteria,
  currentSearchLabel,
  onSaveCurrent,
  onSelectBookmark,
  onDeleteBookmark,
  onRequireAuth,
}) => {
  useBodyScrollLock(isOpen);
  const {
    y: sheetY,
    isMobileSheet,
    sheetRef,
    scrollBodyRef,
    handlePointerDown,
  } = useBottomSheetSwipe({
    isOpen,
    onClose,
    mobileMaxWidth: 640,
  });

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="saved-bookmarks-root"
          initial={{ opacity: 1 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 1, transition: { duration: 0.24 } }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={AROOS_BACKDROP_TRANSITION}
            className="fixed inset-0 bg-black/50 backdrop-blur-[5px] -z-10 will-change-[opacity] transform-gpu pointer-events-none"
          />
          <motion.div
            key="saved-bookmarks-dialog"
            variants={
              isMobileSheet
                ? {
                    initial: { opacity: 0, y: 28 },
                    animate: { opacity: 1, y: 0 },
                    exit: { opacity: 0, y: 28 },
                  }
                : AROOS_MODAL_VARIANTS
            }
            initial="initial"
            animate="animate"
            exit="exit"
            transition={isMobileSheet ? { duration: 0.22, ease: AROOS_EASE } : AROOS_MODAL_TRANSITION}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="saved-bookmarks-title"
            className="w-full sm:max-w-md flex justify-center"
          >
            <motion.div
              ref={sheetRef}
              style={{ y: sheetY }}
              className="w-full bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl border border-neutral-200/80 overflow-hidden flex flex-col max-h-[85dvh]"
            >
            {/* Header */}
            <div
              data-sheet-handle
              onPointerDown={handlePointerDown}
              className="px-5 pt-2.5 pb-4 sm:py-4 border-b border-neutral-100 touch-none sm:touch-auto shrink-0"
            >
              <div className="w-9 h-1 rounded-full bg-neutral-300/80 mx-auto mb-2.5 sm:hidden" />
              <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-neutral-100 text-neutral-800 flex items-center justify-center shrink-0">
                  <Bookmark className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <h2
                      id="saved-bookmarks-title"
                      className="text-sm font-bold text-neutral-900 tracking-tight truncate"
                    >
                      Bookmark Pencarian
                    </h2>
                    {isRegistered && savedSearches.length > 0 && (
                      <span className="text-[11px] font-medium text-neutral-400 tabular-nums">
                        ({savedSearches.length}/8)
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-neutral-500 truncate">
                    Klik bookmark untuk langsung mencari
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Tutup modal bookmark"
                className="hidden sm:inline-flex p-1.5 rounded-full text-neutral-400 hover:text-neutral-700 hover:bg-neutral-100 transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
              </div>
            </div>

            {/* Body */}
            <div ref={scrollBodyRef} className="p-4 sm:p-5 overflow-y-auto overscroll-contain space-y-3">
              {!isRegistered ? (
                <div className="text-center py-6 px-3 space-y-3">
                  <div className="w-11 h-11 rounded-2xl bg-neutral-100 text-neutral-500 flex items-center justify-center mx-auto">
                    <Bookmark className="w-5 h-5" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-neutral-900">
                      Masuk untuk Simpan &amp; Lihat Bookmark
                    </p>
                    <p className="text-xs text-neutral-500 max-w-xs mx-auto leading-relaxed">
                      Daftar kata kunci dan filter pencarian tersimpan khusus per akun Anda.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onRequireAuth();
                    }}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-neutral-900 hover:bg-neutral-800 text-white text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    <span>Masuk Akun</span>
                  </button>
                </div>
              ) : (
                <>
                  {/* Quick save bar if current search/filter has unsaved criteria */}
                  {hasSaveableCriteria && !activeSavedSearchId && (
                    <div className="flex items-center justify-between gap-2.5 p-3 rounded-2xl bg-neutral-50 border border-neutral-200/80">
                      <div className="min-w-0">
                        <p className="text-[11px] font-medium text-neutral-500">
                          Pencarian saat ini
                        </p>
                        <p className="text-xs font-semibold text-neutral-900 truncate">
                          {currentSearchLabel || 'Filter aktif'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          void onSaveCurrent();
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-neutral-900 hover:bg-neutral-800 text-white text-xs font-semibold shrink-0 transition-colors cursor-pointer"
                      >
                        <BookmarkPlus className="w-3.5 h-3.5" />
                        <span>Simpan</span>
                      </button>
                    </div>
                  )}

                  {savedSearches.length === 0 ? (
                    <div className="text-center py-8 px-3 space-y-2.5">
                      <div className="w-11 h-11 rounded-2xl bg-neutral-100 text-neutral-400 flex items-center justify-center mx-auto">
                        <Search className="w-5 h-5" />
                      </div>
                      <div className="space-y-1">
                        <p className="text-sm font-semibold text-neutral-800">
                          Belum ada bookmark tersimpan
                        </p>
                        <p className="text-xs text-neutral-500 max-w-xs mx-auto leading-relaxed">
                          Cari barang atau pilih filter terlebih dahulu, lalu tekan ikon bookmark di ujung kanan kolom pencarian untuk menyimpannya.
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {savedSearches.map((preset) => {
                        const isActive = activeSavedSearchId === preset.id;
                        const chips = getPresetChips(preset);
                        return (
                          <div
                            key={preset.id}
                            className={`group flex items-center gap-2 rounded-2xl border transition-all ${
                              isActive
                                ? 'bg-neutral-900 text-white border-neutral-900 shadow-xs'
                                : 'bg-white hover:bg-neutral-50 text-neutral-900 border-neutral-200/90 hover:border-neutral-400'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => onSelectBookmark(preset)}
                              className="flex-1 min-w-0 text-left px-3.5 py-3 cursor-pointer flex items-start gap-2.5"
                            >
                              <div
                                className={`mt-0.5 shrink-0 ${
                                  isActive ? 'text-white' : 'text-neutral-400 group-hover:text-neutral-700'
                                }`}
                              >
                                {isActive ? (
                                  <BookmarkCheck className="w-4 h-4" />
                                ) : (
                                  <Search className="w-4 h-4" />
                                )}
                              </div>
                              <div className="min-w-0 flex-1 space-y-1.5">
                                <div className="flex items-center justify-between gap-2">
                                  <p className="text-xs sm:text-sm font-semibold truncate">
                                    {preset.label}
                                  </p>
                                  <ArrowUpRight
                                    className={`w-3.5 h-3.5 shrink-0 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 ${
                                      isActive ? 'text-white/75' : 'text-neutral-400'
                                    }`}
                                  />
                                </div>
                                {chips.length > 0 && (
                                  <div className="flex flex-wrap items-center gap-1">
                                    {chips.map((chip, idx) => (
                                      <span
                                        key={`${preset.id}-chip-${idx}`}
                                        className={`px-2 py-0.5 rounded-md text-[10px] font-medium ${
                                          isActive
                                            ? 'bg-white/15 text-white/90'
                                            : 'bg-neutral-100 text-neutral-600'
                                        }`}
                                      >
                                        {chip}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                void onDeleteBookmark(preset);
                              }}
                              aria-label={`Hapus bookmark ${preset.label}`}
                              title="Hapus bookmark"
                              className={`mr-2 p-2 rounded-xl transition-colors cursor-pointer shrink-0 ${
                                isActive
                                  ? 'text-white/70 hover:text-white hover:bg-white/15'
                                  : 'text-neutral-400 hover:text-red-600 hover:bg-red-50'
                              }`}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Mobile-only Bottom Close Bar */}
            <div className="sm:hidden shrink-0 px-4 py-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-neutral-100 bg-white flex items-center justify-center">
              <button
                type="button"
                onClick={onClose}
                aria-label="Tutup modal bookmark"
                className="w-11 h-11 rounded-full bg-neutral-100 hover:bg-neutral-200 active:scale-95 text-neutral-700 flex items-center justify-center transition-all cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            </motion.div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
