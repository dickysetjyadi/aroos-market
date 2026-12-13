import React, { useEffect, useRef, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  SlidersHorizontal, MapPin, Check, X, Search,
  Users, UserCheck, ChevronLeft, ChevronRight, Bookmark, BookmarkCheck
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Product,
  ProductCategory,
  ProductGender,
  CatalogConditionFilter,
  CatalogSortByOption,
  SavedSearchPreset,
} from '../types';
import { CATEGORY_LIST, GENDER_OPTIONS, PRICE_PRESETS, getCategorySpec } from '../data/categorySpecs';
import { useBodyScrollLock } from '../utils/useBodyScrollLock';
import { useBottomSheetSwipe } from '../utils/useBottomSheetSwipe';
import { sanitizeSingleLineInput } from '../utils/sanitizeInput';
import {
  AROOS_BACKDROP_TRANSITION,
  AROOS_COLLAPSE_TRANSITION,
  AROOS_COLLAPSE_VARIANTS,
  AROOS_MODAL_TRANSITION,
  AROOS_MODAL_VARIANTS,
  AROOS_EASE,
} from '../utils/motionPresets';

export type CatalogCondition = CatalogConditionFilter;
export type CatalogSortBy = CatalogSortByOption;
export type { SavedSearchPreset };

interface CatalogFilterBarProps {
  resultCount: number;
  searchQuery: string;
  onChangeSearch: (query: string) => void;
  selectedCategory: 'Semua' | ProductCategory;
  onChangeCategory: (category: 'Semua' | ProductCategory) => void;
  selectedSubCategory?: string;
  onChangeSubCategory?: (subCategory: string) => void;
  selectedSizes: string[];
  availableSizes: string[];
  onToggleSize: (size: string) => void;
  onClearSizes: () => void;
  selectedGender: 'Semua' | ProductGender;
  onChangeGender: (gender: 'Semua' | ProductGender) => void;
  minPrice: string;
  maxPrice: string;
  onChangePriceRange: (min: string, max: string) => void;
  selectedCondition: CatalogCondition;
  onChangeCondition: (condition: CatalogCondition) => void;
  selectedCity: string;
  availableCities: string[];
  onChangeCity: (city: string) => void;
  sortBy: CatalogSortBy;
  onChangeSort: (sort: CatalogSortBy) => void;
  isWishlistOnly: boolean;
  onClearWishlistOnly: () => void;
  isFollowingOnly?: boolean;
  onToggleFollowingOnly?: () => void;
  followingCount?: number;
  onOpenSellerDirectory?: () => void;
  onlyAvailable?: boolean;
  onToggleOnlyAvailable?: () => void;
  onResetFilters: () => void;
  searchInputContainerRef?: React.RefObject<HTMLDivElement | null>;
  onFocusSearch?: () => void;
  onEscapeSearch?: () => void;
  onSubmitSearch?: () => void;
  isRegistered?: boolean;
  activeSavedSearchId?: string | null;
  hasSaveableCriteria?: boolean;
  savedSearchesCount?: number;
  onToggleSaveSearch?: () => void;
  onOpenBookmarksModal?: () => void;
}

export const CatalogFilterBar: React.FC<CatalogFilterBarProps> = ({
  resultCount,
  searchQuery,
  onChangeSearch,
  selectedCategory,
  onChangeCategory,
  selectedSubCategory = 'Semua',
  onChangeSubCategory,
  selectedSizes,
  availableSizes,
  onToggleSize,
  onClearSizes,
  selectedGender,
  onChangeGender,
  minPrice,
  maxPrice,
  onChangePriceRange,
  selectedCondition,
  onChangeCondition,
  selectedCity,
  availableCities,
  onChangeCity,
  sortBy,
  onChangeSort,
  isWishlistOnly,
  onClearWishlistOnly,
  isFollowingOnly = false,
  onToggleFollowingOnly,
  followingCount = 0,
  onOpenSellerDirectory,
  onlyAvailable = false,
  onToggleOnlyAvailable,
  onResetFilters,
  searchInputContainerRef,
  onFocusSearch,
  onEscapeSearch,
  onSubmitSearch,
  isRegistered = false,
  activeSavedSearchId = null,
  hasSaveableCriteria = false,
  savedSearchesCount = 0,
  onToggleSaveSearch,
  onOpenBookmarksModal,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)');
    const syncViewport = () => setIsMobileViewport(mq.matches);
    syncViewport();
    mq.addEventListener('change', syncViewport);
    return () => mq.removeEventListener('change', syncViewport);
  }, []);

  useBodyScrollLock(isOpen);
  const {
    y: filterSheetY,
    sheetRef: filterSheetRef,
    scrollBodyRef: filterScrollRef,
    handlePointerDown: handleFilterHeaderPointerDown,
  } = useBottomSheetSwipe({
    isOpen,
    onClose: () => setIsOpen(false),
    mobileMaxWidth: 768,
  });

  const categoryScrollRef = useRef<HTMLDivElement>(null);
  const categoryItemRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateCategoryScrollState = useCallback(() => {
    const el = categoryScrollRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    updateCategoryScrollState();
    window.addEventListener('resize', updateCategoryScrollState);
    return () => window.removeEventListener('resize', updateCategoryScrollState);
  }, [updateCategoryScrollState]);

  useEffect(() => {
    const container = categoryScrollRef.current;
    const activeBtn = categoryItemRefs.current[selectedCategory];
    if (!container || !activeBtn) return;
    const containerRect = container.getBoundingClientRect();
    const btnRect = activeBtn.getBoundingClientRect();
    if (btnRect.left < containerRect.left + 24 || btnRect.right > containerRect.right - 24) {
      const targetLeft =
        activeBtn.offsetLeft - container.clientWidth / 2 + activeBtn.clientWidth / 2;
      container.scrollTo({ left: Math.max(0, targetLeft), behavior: 'smooth' });
    }
  }, [selectedCategory]);

  const scrollCategoriesBy = (delta: number) => {
    const el = categoryScrollRef.current;
    if (!el) return;
    el.scrollBy({ left: delta, behavior: 'smooth' });
  };

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  const sortOptions: Array<{ value: CatalogSortBy; label: string }> = [
    { value: 'baru', label: 'Paling Baru' },
    { value: 'murah', label: 'Harga Terendah' },
    { value: 'mahal', label: 'Harga Tertinggi' },
    { value: 'lama', label: 'Paling Lama' },
  ];

  const hasPriceFilter = Boolean(minPrice.trim() || maxPrice.trim());
  const selectedCategorySpec = selectedCategory !== 'Semua' ? getCategorySpec(selectedCategory) : null;
  const supportsSizeFilter = selectedCategory === 'Semua' || Boolean(selectedCategorySpec?.supportsSize);
  const supportsGenderFilter = selectedCategory === 'Semua' || Boolean(selectedCategorySpec?.supportsGender);

  const activeFilterCount =
    (selectedCategory !== 'Semua' ? 1 : 0) +
    (selectedSubCategory && selectedSubCategory !== 'Semua' ? 1 : 0) +
    (supportsSizeFilter && selectedSizes.length > 0 ? 1 : 0) +
    (hasPriceFilter ? 1 : 0) +
    (selectedCondition !== 'Semua' ? 1 : 0) +
    (supportsGenderFilter && selectedGender !== 'Semua' ? 1 : 0) +
    (selectedCity !== 'Semua Kota' ? 1 : 0) +
    (isFollowingOnly ? 1 : 0) +
    (onlyAvailable ? 1 : 0) +
    (sortBy !== 'baru' ? 1 : 0);

  const activeSizeLabel = selectedCategorySpec ? selectedCategorySpec.sizeLabel : 'Ukuran';

  const showQuickSizeBar =
    supportsSizeFilter &&
    availableSizes.length > 0 &&
    (selectedCategory !== 'Semua' || selectedSizes.length > 0);

  const fashionCategories = CATEGORY_LIST.filter((c) => getCategorySpec(c).group === 'Fashion');
  const generalCategories = CATEGORY_LIST.filter((c) => getCategorySpec(c).group !== 'Fashion');

  const canUseBookmarks = Boolean(isRegistered && (onOpenBookmarksModal || onToggleSaveSearch));

  return (
    <div className="space-y-1.5 sm:space-y-2">
      {/* Row 1: Full-width Search Bar with icon-only Bookmark trigger at far right (registered users only) */}
      <div
        ref={searchInputContainerRef}
        className="w-full"
      >
        <div className="relative w-full flex items-center">
          <Search className="w-4 h-4 text-neutral-500 absolute left-3 sm:left-3.5 pointer-events-none" />
          <input
            type="text"
            maxLength={100}
            value={searchQuery}
            onChange={(e) => onChangeSearch(sanitizeSingleLineInput(e.target.value, 100))}
            onFocus={() => onFocusSearch?.()}
            onClick={() => onFocusSearch?.()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                onSubmitSearch?.();
              } else if (e.key === 'Escape') {
                (e.currentTarget as HTMLInputElement).blur();
                onEscapeSearch?.();
              }
            }}
            placeholder="Cari produk, toko, user, kota..."
            aria-label="Cari produk atau toko di katalog"
            className={`w-full min-h-[40px] sm:min-h-[44px] bg-white border border-neutral-200/90 hover:border-neutral-300 focus:border-neutral-900 rounded-xl pl-9 sm:pl-10 ${
              searchQuery && canUseBookmarks
                ? 'pr-16 sm:pr-20'
                : searchQuery || canUseBookmarks
                ? 'pr-10 sm:pr-11'
                : 'pr-3.5 sm:pr-4'
            } py-1.5 sm:py-2 text-xs sm:text-sm text-neutral-900 placeholder:text-neutral-500 focus:outline-none transition-colors shadow-2xs`}
          />
          {(searchQuery || canUseBookmarks) && (
            <div className="absolute right-1 sm:right-1.5 flex items-center gap-0.5">
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onChangeSearch('')}
                  aria-label="Hapus pencarian katalog"
                  className="w-7 h-7 sm:w-8 sm:h-8 flex items-center justify-center text-neutral-500 hover:text-neutral-800 rounded-lg hover:bg-neutral-100 transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                </button>
              )}
              {canUseBookmarks && (
                <button
                  type="button"
                  onClick={() => {
                    if (onOpenBookmarksModal) {
                      onOpenBookmarksModal();
                    } else if (onToggleSaveSearch) {
                      onToggleSaveSearch();
                    }
                  }}
                  aria-label={
                    activeSavedSearchId
                      ? 'Pencarian tersimpan di bookmark (klik untuk lihat daftar)'
                      : hasSaveableCriteria
                      ? 'Simpan atau buka bookmark pencarian'
                      : 'Buka daftar bookmark pencarian'
                  }
                  title={
                    activeSavedSearchId
                      ? 'Tersimpan di bookmark'
                      : hasSaveableCriteria
                      ? 'Simpan / Buka bookmark'
                      : 'Bookmark pencarian'
                  }
                  className={`relative w-7 h-7 sm:w-8 sm:h-8 flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
                    activeSavedSearchId
                      ? 'text-neutral-900 bg-neutral-100 hover:bg-neutral-200'
                      : 'text-neutral-500 hover:text-neutral-900 hover:bg-neutral-100'
                  }`}
                >
                  {activeSavedSearchId ? (
                    <BookmarkCheck className="w-4 h-4 shrink-0" />
                  ) : (
                    <Bookmark className="w-4 h-4 shrink-0" />
                  )}
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Row 2: Single-line Primary Parent Category Strip (below search field) */}
      <div className="relative group/cats">
        {canScrollLeft && (
          <div className="hidden md:flex items-center absolute left-0 top-0 bottom-0 z-10 pr-6 bg-gradient-to-r from-[#fafafa] via-[#fafafa]/90 to-transparent pointer-events-none">
            <button
              type="button"
              onClick={() => scrollCategoriesBy(-280)}
              aria-label="Geser kategori ke kiri"
              className="pointer-events-auto w-7 h-7 rounded-full bg-white border border-neutral-200/90 shadow-sm hover:border-neutral-400 text-neutral-700 hover:text-neutral-900 flex items-center justify-center transition-all active:scale-90 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
          </div>
        )}

        <div
          ref={categoryScrollRef}
          onScroll={updateCategoryScrollState}
          className="flex items-center gap-1 sm:gap-1.5 overflow-x-auto no-scrollbar scroll-smooth"
          role="tablist"
          aria-label="Filter kategori produk"
        >
          <button
            ref={(el) => {
              categoryItemRefs.current['Semua'] = el;
            }}
            type="button"
            role="tab"
            aria-selected={selectedCategory === 'Semua'}
            onClick={() => onChangeCategory('Semua')}
            className={`inline-flex items-center h-7 sm:h-8 px-2.5 sm:px-3.5 rounded-full text-[11px] sm:text-xs font-semibold whitespace-nowrap transition-all cursor-pointer shrink-0 border ${
              selectedCategory === 'Semua'
                ? 'bg-neutral-900 text-white border-neutral-900 shadow-2xs'
                : 'bg-white text-neutral-600 border-neutral-200/90 hover:border-neutral-400 hover:text-neutral-900'
            }`}
          >
            <span className="sm:hidden">Semua</span>
            <span className="hidden sm:inline">Semua Kategori</span>
          </button>
          {CATEGORY_LIST.map((cat) => {
            const isActive = selectedCategory === cat;
            return (
              <button
                key={cat}
                ref={(el) => {
                  categoryItemRefs.current[cat] = el;
                }}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => onChangeCategory(cat)}
                className={`inline-flex items-center h-7 sm:h-8 px-2.5 sm:px-3.5 rounded-full text-[11px] sm:text-xs font-semibold whitespace-nowrap transition-all cursor-pointer shrink-0 border ${
                  isActive
                    ? 'bg-neutral-900 text-white border-neutral-900 shadow-2xs'
                    : 'bg-white text-neutral-600 border-neutral-200/90 hover:border-neutral-400 hover:text-neutral-900'
                }`}
              >
                {getCategorySpec(cat).label}
              </button>
            );
          })}
        </div>

        {canScrollRight && (
          <div className="hidden md:flex items-center justify-end absolute right-0 top-0 bottom-0 z-10 pl-8 bg-gradient-to-l from-[#fafafa] via-[#fafafa]/90 to-transparent pointer-events-none">
            <button
              type="button"
              onClick={() => scrollCategoriesBy(280)}
              aria-label="Geser kategori ke kanan"
              className="pointer-events-auto w-7 h-7 rounded-full bg-white border border-neutral-200/90 shadow-sm hover:border-neutral-400 text-neutral-700 hover:text-neutral-900 flex items-center justify-center transition-all active:scale-90 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>

      {/* Contextual Sub-Category Strip (lightweight inline chips, no cramped outer box) */}
      <AnimatePresence initial={false}>
        {selectedCategorySpec && onChangeSubCategory && selectedCategorySpec.subCategories.length > 0 && (
          <motion.div
            key="subcategory-tray"
            variants={AROOS_COLLAPSE_VARIANTS}
            initial="initial"
            animate="animate"
            exit="exit"
            className="!my-0 overflow-hidden"
          >
            <div className="pb-1.5 sm:pb-2">
              <div className="flex items-center gap-1 sm:gap-1.5 overflow-x-auto sm:overflow-visible sm:flex-wrap no-scrollbar">
                <button
                  type="button"
                  onClick={() => onChangeSubCategory('Semua')}
                  className={`inline-flex items-center h-6 sm:h-7 px-2 sm:px-2.5 rounded-md sm:rounded-lg text-[11px] whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                    selectedSubCategory === 'Semua'
                      ? 'bg-neutral-900/10 text-neutral-950 font-semibold ring-1 ring-neutral-900/15'
                      : 'bg-neutral-100/90 text-neutral-600 font-medium hover:text-neutral-900 hover:bg-neutral-200/70'
                  }`}
                >
                  Semua
                </button>
                {selectedCategorySpec.subCategories.map((sub) => {
                  const isSubActive = selectedSubCategory === sub;
                  return (
                    <button
                      key={sub}
                      type="button"
                      onClick={() => onChangeSubCategory(isSubActive ? 'Semua' : sub)}
                      className={`inline-flex items-center h-6 sm:h-7 px-2 sm:px-2.5 rounded-md sm:rounded-lg text-[11px] whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                        isSubActive
                          ? 'bg-neutral-900/10 text-neutral-950 font-semibold ring-1 ring-neutral-900/15'
                          : 'bg-neutral-100/90 text-neutral-600 font-medium hover:text-neutral-900 hover:bg-neutral-200/70'
                      }`}
                    >
                      {sub}
                    </button>
                  );
                })}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Contextual Quick Size Strip */}
      <AnimatePresence initial={false}>
        {showQuickSizeBar && (
          <motion.div
            key="quick-size-strip"
            variants={AROOS_COLLAPSE_VARIANTS}
            initial="initial"
            animate="animate"
            exit="exit"
            className="!my-0 overflow-hidden"
          >
            <div className="pb-1.5 sm:pb-2 flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar">
              <span className="text-[11px] font-medium text-neutral-600 whitespace-nowrap shrink-0">
                <span className="sm:hidden">Size:</span>
                <span className="hidden sm:inline">{activeSizeLabel}:</span>
              </span>
              <div className="flex items-center gap-1 sm:gap-1.5">
                {availableSizes.map((size) => {
                  const isSelected = selectedSizes.includes(size);
                  return (
                    <button
                      key={size}
                      type="button"
                      onClick={() => onToggleSize(size)}
                      className={`inline-flex items-center justify-center min-w-[28px] sm:min-w-[32px] h-6 sm:h-7 px-1.5 sm:px-2 rounded-md text-[11px] font-medium whitespace-nowrap transition-all cursor-pointer shrink-0 border tabular-nums ${
                        isSelected
                          ? 'bg-neutral-900 text-white border-neutral-900'
                          : 'bg-white text-neutral-700 border-neutral-200/90 hover:border-neutral-400 hover:text-neutral-900'
                      }`}
                    >
                      {size}
                    </button>
                  );
                })}
              </div>
              {selectedSizes.length > 0 && (
                <button
                  type="button"
                  onClick={onClearSizes}
                  className="text-[11px] font-medium text-neutral-500 hover:text-neutral-900 underline underline-offset-2 whitespace-nowrap cursor-pointer shrink-0 ml-0.5 sm:ml-1"
                >
                  <span className="sm:hidden">Reset</span>
                  <span className="hidden sm:inline">Hapus ukuran</span>
                </button>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Row 3: Status & Filter Trigger */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2 min-w-0">
          {/* Left: Clean product count + active summary */}
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 text-xs text-neutral-500 min-w-0">
            <span className="font-medium text-neutral-700 tabular-nums whitespace-nowrap">
              {resultCount} produk
            </span>
            {activeFilterCount > 0 && (
              <>
                <span aria-hidden="true" className="text-neutral-300">
                  ·
                </span>
                <button
                  type="button"
                  onClick={onResetFilters}
                  className="text-[11px] sm:text-xs text-neutral-600 hover:text-neutral-900 underline underline-offset-2 cursor-pointer whitespace-nowrap"
                >
                  Reset filter
                </button>
              </>
            )}
            {isWishlistOnly && (
              <>
                <span aria-hidden="true" className="text-neutral-300">
                  ·
                </span>
                <button
                  type="button"
                  onClick={onClearWishlistOnly}
                  className="text-[11px] sm:text-xs text-neutral-600 hover:text-neutral-900 underline underline-offset-2 cursor-pointer whitespace-nowrap"
                >
                  Wishlist (Semua)
                </button>
              </>
            )}
            {isFollowingOnly && onToggleFollowingOnly && (
              <>
                <span aria-hidden="true" className="text-neutral-300">
                  ·
                </span>
                <button
                  type="button"
                  onClick={onToggleFollowingOnly}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                >
                  <UserCheck className="w-3 h-3 shrink-0" />
                  <span>Diikuti</span>
                  <X className="w-3 h-3 ml-0.5" />
                </button>
              </>
            )}
            {onlyAvailable && onToggleOnlyAvailable && (
              <>
                <span aria-hidden="true" className="text-neutral-300">
                  ·
                </span>
                <button
                  type="button"
                  onClick={onToggleOnlyAvailable}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                >
                  <Check className="w-3 h-3 shrink-0" />
                  <span>Tersedia saja</span>
                  <X className="w-3 h-3 ml-0.5" />
                </button>
              </>
            )}
          </div>

          {/* Right: Filter & Urutkan trigger */}
          <div className="relative flex items-center gap-1.5 sm:gap-2 shrink-0">

            <button
              type="button"
              onClick={() => setIsOpen((prev) => !prev)}
              aria-expanded={isOpen}
              aria-haspopup="dialog"
              className={`inline-flex items-center gap-1.5 min-h-[32px] sm:min-h-[36px] px-2.5 sm:px-3 py-1 rounded-lg sm:rounded-xl border text-[11px] sm:text-xs font-medium transition-all cursor-pointer whitespace-nowrap shrink-0 active:scale-[0.98] ${
                isOpen
                  ? 'bg-neutral-900 text-white border-neutral-900'
                  : activeFilterCount > 0
                    ? 'bg-white text-neutral-900 border-neutral-900/70'
                    : 'bg-white text-neutral-700 border-neutral-200/90 hover:border-neutral-400 hover:text-neutral-900'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden xs:inline sm:inline">Filter &amp; Urutkan</span>
              <span className="xs:hidden sm:hidden">Filter</span>
              {activeFilterCount > 0 && (
                <span
                  className={`tabular-nums text-[11px] font-semibold ${
                    isOpen ? 'text-white/80' : 'text-neutral-500'
                  }`}
                >
                  ({activeFilterCount})
                </span>
              )}
            </button>

          {typeof document !== 'undefined' &&
            createPortal(
              <AnimatePresence>
                {isOpen && (
                  <>
                    {/* Backdrop */}
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={AROOS_BACKDROP_TRANSITION}
                      onClick={() => setIsOpen(false)}
                      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px]"
                    />

                    {/* Centered 1-page Modal Wrapper */}
                    <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center md:p-6 pointer-events-none">
                      <motion.div
                        role="dialog"
                        aria-modal="true"
                        aria-label="Filter dan Urutkan Katalog"
                        variants={
                          isMobileViewport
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
                        transition={isMobileViewport ? { duration: 0.22, ease: AROOS_EASE } : AROOS_MODAL_TRANSITION}
                        className="pointer-events-auto w-full md:w-[760px] max-w-full flex justify-center"
                      >
                        <motion.div
                          ref={filterSheetRef}
                          style={{ y: filterSheetY }}
                          className="w-full max-h-[92dvh] md:max-h-[88vh] flex flex-col overflow-hidden bg-white rounded-t-3xl md:rounded-2xl border-t md:border border-neutral-200 shadow-2xl"
                        >
                        {/* Panel Header */}
                        <div
                          data-sheet-handle
                          onPointerDown={handleFilterHeaderPointerDown}
                          className="shrink-0 px-4 sm:px-6 pt-2.5 pb-3 md:pt-4 border-b border-neutral-100 bg-white touch-none md:touch-auto"
                        >
                          <div className="w-9 h-1 rounded-full bg-neutral-300/80 mx-auto mb-2.5 md:hidden" />
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="text-sm sm:text-base font-bold tracking-tight text-neutral-900">
                                Filter &amp; Urutkan
                              </span>
                              {activeFilterCount > 0 && (
                                <span className="text-xs font-medium text-neutral-600 tabular-nums">
                                  · {activeFilterCount} aktif
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-3">
                              {activeFilterCount > 0 && (
                                <button
                                  type="button"
                                  onClick={onResetFilters}
                                  className="text-xs font-medium text-neutral-600 hover:text-neutral-900 underline underline-offset-2 cursor-pointer"
                                >
                                  Reset semua
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setIsOpen(false)}
                                className="hidden md:inline-flex p-1.5 -mr-1 text-neutral-500 hover:text-neutral-800 rounded-lg hover:bg-neutral-100 transition-colors cursor-pointer"
                                aria-label="Tutup panel filter"
                              >
                                <X className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        </div>

                        {/* 1-Page Balanced Body (2 columns on desktop, single compact flow on mobile) */}
                        <div
                          ref={filterScrollRef}
                          className="flex-1 overflow-y-auto overscroll-contain px-4 sm:px-6 py-4"
                        >
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-6 items-start">
                            {/* Left Column: Urutkan, Tampilkan, Kategori & Kota */}
                            <div className="space-y-3.5">
                              {/* 1. Sort (Compact 2x2 Grid) */}
                              <div className="space-y-1.5">
                                <span className="block text-[11px] font-semibold text-neutral-500">
                                  Urutkan
                                </span>
                                <div className="grid grid-cols-2 gap-1.5">
                                  {sortOptions.map((option) => {
                                    const isSelected = sortBy === option.value;
                                    return (
                                      <button
                                        key={option.value}
                                        type="button"
                                        onClick={() => onChangeSort(option.value)}
                                        className={`h-9 px-3 rounded-lg text-xs font-medium flex items-center justify-between gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                                          isSelected
                                            ? 'bg-neutral-900 text-white font-semibold'
                                            : 'bg-neutral-50 text-neutral-700 border border-neutral-200/80 hover:border-neutral-300 hover:bg-neutral-100/70'
                                        }`}
                                      >
                                        <span className="truncate">{option.label}</span>
                                        {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>

                              {/* 2. Quick Toggles & Store Directory */}
                              {(onToggleOnlyAvailable || onToggleFollowingOnly || onOpenSellerDirectory) && (
                                <div className="pt-3 border-t border-neutral-100 space-y-1.5">
                                  <span className="block text-[11px] font-semibold text-neutral-500">
                                    Tampilkan
                                  </span>
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {onToggleOnlyAvailable && (
                                      <button
                                        type="button"
                                        onClick={onToggleOnlyAvailable}
                                        aria-pressed={onlyAvailable}
                                        className={`h-8 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                                          onlyAvailable
                                            ? 'bg-emerald-50 border-emerald-300 text-emerald-800 font-semibold'
                                            : 'bg-white border-neutral-200 text-neutral-700 hover:border-neutral-400'
                                        }`}
                                      >
                                        <Check className={`w-3.5 h-3.5 shrink-0 ${onlyAvailable ? 'text-emerald-600' : 'text-neutral-400'}`} />
                                        <span>Tersedia saja</span>
                                      </button>
                                    )}

                                    {onToggleFollowingOnly && (
                                      <button
                                        type="button"
                                        onClick={onToggleFollowingOnly}
                                        aria-pressed={isFollowingOnly}
                                        className={`h-8 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                                          isFollowingOnly
                                            ? 'bg-red-50 border-red-300 text-red-700 font-semibold'
                                            : 'bg-white border-neutral-200 text-neutral-700 hover:border-neutral-400'
                                        }`}
                                      >
                                        <UserCheck className={`w-3.5 h-3.5 shrink-0 ${isFollowingOnly ? 'text-red-600' : 'text-neutral-400'}`} />
                                        <span>Diikuti ({followingCount})</span>
                                      </button>
                                    )}

                                    {onOpenSellerDirectory && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setIsOpen(false);
                                          onOpenSellerDirectory();
                                        }}
                                        className="h-8 px-2.5 rounded-lg border border-neutral-200 bg-white hover:border-neutral-400 text-xs font-medium text-neutral-700 hover:text-neutral-900 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                                      >
                                        <Users className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
                                        <span>Toko &amp; User</span>
                                        <ChevronRight className="w-3 h-3 text-neutral-400 shrink-0" />
                                      </button>
                                    )}
                                  </div>
                                </div>
                              )}

                              {/* 3. Category & City */}
                              <div className="pt-3 border-t border-neutral-100 space-y-2.5">
                                <div className="grid grid-cols-2 gap-2">
                                  <div>
                                    <label
                                      htmlFor="catalog-category-filter"
                                      className="block text-[11px] font-semibold text-neutral-500 mb-1"
                                    >
                                      Kategori
                                    </label>
                                    <select
                                      id="catalog-category-filter"
                                      value={selectedCategory}
                                      onChange={(e) => onChangeCategory(e.target.value as 'Semua' | ProductCategory)}
                                      className="w-full h-9 bg-white border border-neutral-200 rounded-lg px-2.5 text-xs font-medium text-neutral-800 focus:outline-none focus:border-neutral-900 cursor-pointer truncate"
                                    >
                                      <option value="Semua">Semua Kategori</option>
                                      <optgroup label="Fashion">
                                        {fashionCategories.map((cat) => (
                                          <option key={cat} value={cat}>
                                            {getCategorySpec(cat).label}
                                          </option>
                                        ))}
                                      </optgroup>
                                      <optgroup label="Elektronik, Hobi &amp; Umum">
                                        {generalCategories.map((cat) => (
                                          <option key={cat} value={cat}>
                                            {getCategorySpec(cat).label}
                                          </option>
                                        ))}
                                      </optgroup>
                                    </select>
                                  </div>

                                  <div>
                                    <label
                                      htmlFor="catalog-city-filter"
                                      className="block text-[11px] font-semibold text-neutral-500 mb-1"
                                    >
                                      Kota Asal
                                    </label>
                                    <div className="relative flex items-center">
                                      <MapPin className="w-3.5 h-3.5 text-neutral-500 absolute left-2.5 pointer-events-none" />
                                      <select
                                        id="catalog-city-filter"
                                        value={selectedCity}
                                        onChange={(e) => onChangeCity(e.target.value)}
                                        className="w-full h-9 bg-white border border-neutral-200 rounded-lg pl-7 pr-6 text-xs font-medium text-neutral-800 focus:outline-none focus:border-neutral-900 cursor-pointer appearance-none truncate bg-[url('data:image/svg+xml;charset=US-ASCII,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%22292.4%22%20height%3D%22292.4%22%3E%3Cpath%20fill%3D%22%23666666%22%20d%3D%22M287%2069.4a17.6%2017.6%200%200%200-13-5.4H18.4c-5%200-9.3%201.8-12.9%205.4A17.6%2017.6%200%200%200%200%2082.2c0%205%201.8%209.3%205.4%2012.9l128%20127.9c3.6%203.6%207.8%205.4%2012.8%205.4s9.2-1.8%2012.8-5.4L287%2095c3.5-3.5%205.4-7.8%205.4-12.8%200-5-1.9-9.2-5.5-12.8z%22%2F%3E%3C%2Fsvg%3E')] bg-[length:8px_8px] bg-[right_10px_center] bg-no-repeat"
                                      >
                                        {availableCities.map((city) => (
                                          <option key={city} value={city}>
                                            {city}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                  </div>
                                </div>

                                {selectedCategorySpec && onChangeSubCategory && (
                                  <div>
                                    <label
                                      htmlFor="catalog-subcategory-filter"
                                      className="block text-[11px] font-semibold text-neutral-500 mb-1"
                                    >
                                      Sub-Kategori
                                    </label>
                                    <select
                                      id="catalog-subcategory-filter"
                                      value={selectedSubCategory}
                                      onChange={(e) => onChangeSubCategory(e.target.value)}
                                      className="w-full h-9 bg-white border border-neutral-200 rounded-lg px-2.5 text-xs font-medium text-neutral-800 focus:outline-none focus:border-neutral-900 cursor-pointer"
                                    >
                                      <option value="Semua">Semua {selectedCategorySpec.label}</option>
                                      {selectedCategorySpec.subCategories.map((sub) => (
                                        <option key={sub} value={sub}>
                                          {sub}
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                )}
                              </div>
                            </div>

                            {/* Right Column: Kondisi, Gender, Rentang Harga, Ukuran */}
                            <div className="space-y-3.5 pt-3 border-t border-neutral-100 md:pt-0 md:border-t-0 md:border-l md:pl-6">
                              {/* 4. Condition & Gender */}
                              <div className="space-y-2.5">
                                <div className="space-y-1">
                                  <span className="block text-[11px] font-semibold text-neutral-500">
                                    Kondisi
                                  </span>
                                   <select
                                     value={selectedCondition}
                                     onChange={(e) => onChangeCondition(e.target.value)}
                                     className="w-full h-9 px-3 bg-neutral-100 border border-neutral-200/80 rounded-xl text-xs font-semibold text-neutral-900 focus:bg-white focus:outline-none cursor-pointer"
                                   >
                                     <option value="Semua">Semua Kondisi</option>
                                     <option value="Brand New">Brand New</option>
                                     <option value="Like New">Like New</option>
                                     <option value="Lighty Used">Lighty Used</option>
                                     <option value="Well Used">Well Used</option>
                                     <option value="Heavly Used">Heavly Used</option>
                                   </select>
                                 </div>

                                {supportsGenderFilter && (
                                  <div className="space-y-1">
                                    <span className="block text-[11px] font-semibold text-neutral-500">
                                      Gender
                                    </span>
                                    <div className="grid grid-cols-4 gap-1 p-1 bg-neutral-100 rounded-lg border border-neutral-200/60">
                                      {(['Semua', ...GENDER_OPTIONS] as const).map((g) => {
                                        const isSelected = selectedGender === g;
                                        return (
                                          <button
                                            key={g}
                                            type="button"
                                            onClick={() => onChangeGender(g)}
                                            className={`relative z-10 h-7 px-1.5 rounded-md text-[11px] transition-colors duration-200 cursor-pointer whitespace-nowrap select-none ${
                                              isSelected
                                                ? 'text-neutral-900 font-semibold'
                                                : 'text-neutral-600 hover:text-neutral-900 font-medium'
                                            }`}
                                          >
                                            {isSelected && (
                                              <motion.div
                                                layoutId="catalog-gender-liquid-pill"
                                                transition={{
                                                  type: 'spring',
                                                  stiffness: 480,
                                                  damping: 34,
                                                  mass: 0.65,
                                                }}
                                                className="absolute inset-0 rounded-md bg-white shadow-2xs ring-1 ring-black/[0.04] -z-10"
                                              />
                                            )}
                                            {g}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>
                                )}
                              </div>

                              {/* 5. Price Range */}
                              <div className="pt-3 border-t border-neutral-100 space-y-2">
                                <div className="flex items-center justify-between">
                                  <span className="text-[11px] font-semibold text-neutral-500">
                                    Rentang Harga (Rp)
                                  </span>
                                  {hasPriceFilter && (
                                    <button
                                      type="button"
                                      onClick={() => onChangePriceRange('', '')}
                                      className="text-[11px] font-medium text-neutral-500 hover:text-neutral-900 underline cursor-pointer"
                                    >
                                      Hapus
                                    </button>
                                  )}
                                </div>
                                <div className="grid grid-cols-2 gap-2">
                                  <input
                                    type="number"
                                    min={0}
                                    maxLength={12}
                                    inputMode="numeric"
                                    placeholder="Min Rp"
                                    value={minPrice}
                                    onChange={(e) =>
                                      onChangePriceRange(
                                        e.target.value.replace(/\D/g, '').slice(0, 12),
                                        maxPrice
                                      )
                                    }
                                    className="w-full h-9 px-2.5 bg-white border border-neutral-200 rounded-lg text-xs text-neutral-900 tabular-nums placeholder:text-neutral-500 focus:outline-none focus:border-neutral-900"
                                  />
                                  <input
                                    type="number"
                                    min={0}
                                    maxLength={12}
                                    inputMode="numeric"
                                    placeholder="Max Rp"
                                    value={maxPrice}
                                    onChange={(e) =>
                                      onChangePriceRange(
                                        minPrice,
                                        e.target.value.replace(/\D/g, '').slice(0, 12)
                                      )
                                    }
                                    className="w-full h-9 px-2.5 bg-white border border-neutral-200 rounded-lg text-xs text-neutral-900 tabular-nums placeholder:text-neutral-500 focus:outline-none focus:border-neutral-900"
                                  />
                                </div>
                                <div className="flex flex-wrap gap-1.5">
                                  {PRICE_PRESETS.map((preset) => {
                                    const presetMin = preset.min ? String(preset.min) : '';
                                    const presetMax = preset.max ? String(preset.max) : '';
                                    const isPresetActive = minPrice === presetMin && maxPrice === presetMax;
                                    return (
                                      <button
                                        key={preset.id}
                                        type="button"
                                        onClick={() =>
                                          isPresetActive
                                            ? onChangePriceRange('', '')
                                            : onChangePriceRange(presetMin, presetMax)
                                        }
                                        className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer tabular-nums ${
                                          isPresetActive
                                            ? 'bg-neutral-900 text-white border-neutral-900'
                                            : 'bg-neutral-50 text-neutral-600 border-neutral-200/80 hover:border-neutral-400'
                                        }`}
                                      >
                                        {preset.label}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>

                              {/* 6. Dynamic Sizes */}
                              {supportsSizeFilter && availableSizes.length > 0 && (
                                <div className="pt-3 border-t border-neutral-100 space-y-1.5">
                                  <div className="flex items-center justify-between">
                                    <span className="text-[11px] font-semibold text-neutral-500">
                                      {activeSizeLabel} {selectedSizes.length > 0 ? `(${selectedSizes.length})` : ''}
                                    </span>
                                    {selectedSizes.length > 0 && (
                                      <button
                                        type="button"
                                        onClick={onClearSizes}
                                        className="text-[11px] font-medium text-neutral-500 hover:text-neutral-900 underline cursor-pointer"
                                      >
                                        Hapus ukuran
                                      </button>
                                    )}
                                  </div>
                                  <div className="flex flex-wrap gap-1.5">
                                    {availableSizes.map((size) => {
                                      const isSelected = selectedSizes.includes(size);
                                      return (
                                        <button
                                          key={size}
                                          type="button"
                                          onClick={() => onToggleSize(size)}
                                          className={`min-w-[34px] h-8 px-2.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer tabular-nums ${
                                            isSelected
                                              ? 'bg-neutral-900 text-white border-neutral-900'
                                              : 'bg-white text-neutral-700 border-neutral-200 hover:border-neutral-400'
                                          }`}
                                        >
                                          {size}
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Anchored Footer Action */}
                        <div className="shrink-0 px-4 sm:px-6 pt-2.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] md:pb-4 border-t border-neutral-100 bg-white flex items-center gap-2.5">
                          {activeFilterCount > 0 && (
                            <button
                              type="button"
                              onClick={onResetFilters}
                              className="hidden md:inline-flex h-10 px-4 rounded-xl border border-neutral-200 hover:border-neutral-400 text-xs sm:text-sm font-medium text-neutral-700 hover:text-neutral-900 items-center justify-center transition-colors cursor-pointer"
                            >
                              Reset
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setIsOpen(false)}
                            className="flex-1 h-10 px-4 bg-neutral-900 hover:bg-black text-white text-xs sm:text-sm font-semibold rounded-xl transition-colors cursor-pointer tabular-nums"
                          >
                            Tampilkan {resultCount} produk
                          </button>
                          <button
                            type="button"
                            onClick={() => setIsOpen(false)}
                            className="md:hidden w-10 h-10 shrink-0 rounded-xl bg-neutral-100 hover:bg-neutral-200 active:scale-95 text-neutral-700 flex items-center justify-center transition-all cursor-pointer"
                            aria-label="Tutup panel filter"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                        </motion.div>
                      </motion.div>
                    </div>
                  </>
                )}
              </AnimatePresence>,
              document.body
            )}
        </div>
        </div>
      </div>
    </div>
  );
};
