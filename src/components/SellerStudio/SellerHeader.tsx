import React from 'react';
import { PackageCheck, Layers, PlusCircle } from 'lucide-react';

export type SellerTabId = 'sell' | 'listings' | 'orders';

interface SellerHeaderProps {
  activeTab: SellerTabId;
  setActiveTab: (tab: SellerTabId) => void;
  listingsCount?: number;
  pendingOrdersCount?: number;
}

export const SellerHeader: React.FC<SellerHeaderProps> = ({
  activeTab,
  setActiveTab,
  listingsCount,
  pendingOrdersCount = 0,
}) => {
  const tabs: Array<{
    id: SellerTabId;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: string;
  }> = [
    {
      id: 'sell',
      label: 'jual',
      icon: PlusCircle,
    },
    {
      id: 'listings',
      label: 'listing',
      icon: Layers,
      badge: typeof listingsCount === 'number' && listingsCount > 0 ? `${listingsCount}` : undefined,
    },
    {
      id: 'orders',
      label: 'pesanan',
      icon: PackageCheck,
      badge: pendingOrdersCount > 0 ? `${pendingOrdersCount}` : undefined,
    },
  ];

  return (
    <div className="bg-white border-b border-neutral-200">
      <div className="w-full max-w-[1840px] mx-auto px-3.5 sm:px-6 lg:px-8 xl:px-10 py-2">
        {/* Selling Workspace Navigation: 3 Columns Grid (No horizontal scrolling) */}
        <div className="grid grid-cols-3 gap-1.5 w-full">
          {tabs.map(tab => {
            const Icon = tab.icon;
            const isCurrent = activeTab === tab.id;

            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-2xl text-xs font-semibold transition-all duration-200 truncate active:scale-[0.96] cursor-pointer ${
                  isCurrent
                    ? 'bg-neutral-900 text-white shadow-2xs'
                    : 'text-neutral-600 hover:text-neutral-900 hover:bg-neutral-100 bg-neutral-50/70 border border-neutral-200/60'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{tab.label}</span>
                {tab.badge && (
                  <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-semibold shrink-0 ${
                    isCurrent ? 'bg-white/15 text-white' : 'bg-neutral-200 text-neutral-800'
                  }`}>
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
