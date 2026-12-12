import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Check, ChevronDown, MapPin, Search, X } from 'lucide-react';
import { INDONESIAN_CITIES, INDONESIAN_PROVINCE_ORDER } from '../data/indonesianCities';
import { AROOS_DROPDOWN_TRANSITION, AROOS_DROPDOWN_VARIANTS } from '../utils/motionPresets';

interface CitySearchSelectProps {
  value: string;
  onChange: (cityName: string) => void;
  placeholder?: string;
  compact?: boolean;
}

export const CitySearchSelect: React.FC<CitySearchSelectProps> = ({
  value,
  onChange,
  placeholder = 'Pilih kota / kabupaten di Indonesia...',
  compact = false,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, []);

  useEffect(() => {
    if (isOpen) {
      setTimeout(() => searchInputRef.current?.focus(), 40);
    } else {
      setQuery('');
    }
  }, [isOpen]);

  const filteredCities = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return INDONESIAN_CITIES;
    return INDONESIAN_CITIES.filter((c) => {
      const hay = `${c.name} ${c.province} ${(c.aliases || []).join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [query]);

  const groupedCities = useMemo(() => {
    const byProvince = new Map<string, typeof filteredCities>();
    filteredCities.forEach((city) => {
      const list = byProvince.get(city.province) || [];
      list.push(city);
      byProvince.set(city.province, list);
    });
    return INDONESIAN_PROVINCE_ORDER.map((province) => ({
      province,
      items: byProvince.get(province) || [],
    })).filter((g) => g.items.length > 0);
  }, [filteredCities]);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className={`w-full ${compact ? 'min-h-[38px] px-3 py-2' : 'min-h-[42px] px-3.5 py-2.5'} rounded-xl border text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
          isOpen
            ? 'bg-white border-neutral-900 ring-2 ring-neutral-900/10'
            : 'bg-neutral-50 border-neutral-200 hover:bg-white'
        }`}
        aria-expanded={isOpen}
        aria-haspopup="listbox"
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <MapPin className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
          <span className={`truncate ${value ? 'font-medium text-neutral-900' : 'text-neutral-400'}`}>
            {value || placeholder}
          </span>
        </div>
        <ChevronDown
          className={`w-4 h-4 text-neutral-400 shrink-0 transition-transform ${
            isOpen ? 'rotate-180' : ''
          }`}
        />
      </button>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            key="city-dropdown"
            variants={AROOS_DROPDOWN_VARIANTS}
            initial="initial"
            animate="animate"
            exit="exit"
            transition={AROOS_DROPDOWN_TRANSITION}
            className="absolute left-0 right-0 mt-1.5 z-50 bg-white rounded-2xl border border-neutral-200 shadow-xl overflow-hidden origin-top"
            role="listbox"
          >
            <div className="p-2.5 border-b border-neutral-100 bg-neutral-50/70">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Cari kota atau kabupaten (mis. Bandung, Jaksel, Denpasar...)"
                  className="w-full pl-8 pr-7 py-1.5 bg-white border border-neutral-200 rounded-xl text-xs text-neutral-900 placeholder:text-neutral-400 focus:outline-none focus:border-neutral-900"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 cursor-pointer"
                    aria-label="Hapus pencarian kota"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="max-h-64 overflow-y-auto divide-y divide-neutral-100">
              {groupedCities.map((group) => (
                <div key={group.province} className="py-1.5">
                  <p className="px-3 py-1 text-[10px] font-bold text-neutral-400 tracking-wide">
                    {group.province}
                  </p>
                  {group.items.map((city) => {
                    const isSelected = value.toLowerCase() === city.name.toLowerCase();
                    return (
                      <button
                        key={city.id}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onClick={() => {
                          onChange(city.name);
                          setIsOpen(false);
                        }}
                        className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-neutral-900 text-white font-semibold'
                            : 'text-neutral-800 hover:bg-neutral-100'
                        }`}
                      >
                        <span className="truncate">{city.name}</span>
                        {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              ))}

              {groupedCities.length === 0 && (
                <div className="p-4 text-center text-xs text-neutral-500">
                  Kota atau kabupaten &ldquo;{query.trim()}&rdquo; tidak ditemukan.
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
