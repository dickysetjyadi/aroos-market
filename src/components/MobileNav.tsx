import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Layers, MessageSquare, User } from 'lucide-react';

interface MobileNavProps {
  activeMode: 'shopper' | 'seller' | 'profile';
  setActiveMode: (mode: 'shopper' | 'seller' | 'profile') => void;
  isRegistered?: boolean;
  isChatOpen?: boolean;
  onOpenChat?: () => void;
  onCloseChat?: () => void;
  unreadChatCount?: number;
  onResetShopperView?: () => void;
}

export const MobileNav: React.FC<MobileNavProps> = ({
  activeMode,
  setActiveMode,
  isRegistered = false,
  isChatOpen = false,
  onOpenChat,
  onCloseChat,
  unreadChatCount = 0,
  onResetShopperView,
}) => {
  const handleHomeClick = () => {
    if (isChatOpen) {
      onCloseChat?.();
    }
    if (activeMode !== 'shopper') {
      setActiveMode('shopper');
    }
    onResetShopperView?.();
  };

  const handleAccountClick = () => {
    if (!isRegistered) return;
    if (isChatOpen) {
      onCloseChat?.();
    }
    onResetShopperView?.();
    setActiveMode('profile');
  };

  const isHomeActive = !isChatOpen && activeMode === 'shopper';
  const isChatActive = Boolean(isChatOpen);
  const isProfileTabActive = !isChatOpen && isRegistered && activeMode === 'profile';

  return (
    <div className="fixed bottom-[max(0.875rem,env(safe-area-inset-bottom))] left-0 right-0 flex justify-center z-40 md:hidden pointer-events-none px-2.5 select-none">
      <nav
        aria-label="Floating Mobile Navigation"
        className="pointer-events-auto relative flex items-center p-1 gap-0.5 rounded-full
          bg-white/90 backdrop-blur-xl
          border border-white/60 shadow-[0_8px_24px_rgba(0,0,0,0.08),0_2px_6px_rgba(0,0,0,0.04)]
          transition-all max-w-full overflow-x-auto no-scrollbar"
      >
        {/* Tab 1: Home */}
        <button
          type="button"
          onClick={handleHomeClick}
          className={`relative z-10 flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-full transition-colors duration-200 cursor-pointer whitespace-nowrap shrink-0 ${
            isHomeActive
              ? 'text-white font-semibold'
              : 'text-neutral-700 hover:text-neutral-900 active:scale-95 font-medium'
          }`}
        >
          {isHomeActive && (
            <motion.div
              layoutId="active-liquid-pill"
              transition={{
                type: 'spring',
                stiffness: 500,
                damping: 36,
                mass: 0.6,
              }}
              className="absolute inset-0 rounded-full bg-neutral-900 shadow-[0_2px_8px_rgba(0,0,0,0.2)] -z-10"
            />
          )}
          <Layers className="w-3.5 h-3.5 shrink-0 stroke-[2]" />
          <span className="text-[11px] tracking-tight leading-none">
            Home
          </span>
        </button>

        {/* Tab 2: Chat */}
        {onOpenChat && (() => {
          const hasUnreadAlert = Boolean(isRegistered && unreadChatCount > 0);
          return (
            <button
              type="button"
              onClick={onOpenChat}
              aria-label={
                hasUnreadAlert
                  ? `Chat (${unreadChatCount} pesan belum dibaca)`
                  : 'Chat'
              }
              className={`relative z-10 flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-full transition-colors duration-200 cursor-pointer active:scale-95 whitespace-nowrap shrink-0 ${
                isChatActive
                  ? 'text-white font-semibold'
                  : hasUnreadAlert
                    ? 'bg-red-600 hover:bg-red-700 text-white shadow-sm aroos-chat-shake font-semibold'
                    : 'text-neutral-700 hover:text-neutral-900 font-medium'
              }`}
            >
              {isChatActive && (
                <motion.div
                  layoutId="active-liquid-pill"
                  transition={{
                    type: 'spring',
                    stiffness: 500,
                    damping: 36,
                    mass: 0.6,
                  }}
                  className="absolute inset-0 rounded-full bg-neutral-900 shadow-[0_2px_8px_rgba(0,0,0,0.2)] -z-10"
                />
              )}
              <div className="relative flex items-center">
                <MessageSquare className="w-3.5 h-3.5 shrink-0 stroke-[2]" />
                <AnimatePresence>
                  {hasUnreadAlert && (
                    <motion.span
                      key="mobile-chat-unread-badge"
                      initial={{ scale: 0.5, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      exit={{ scale: 0.5, opacity: 0 }}
                      transition={{ type: 'spring', stiffness: 520, damping: 28 }}
                      className={`ml-1 text-[9px] font-bold tabular-nums min-w-[16px] h-4 px-1 rounded-full flex items-center justify-center shadow-2xs ${
                        isChatActive ? 'bg-red-600 text-white' : 'bg-white text-red-600'
                      }`}
                    >
                      {unreadChatCount > 99 ? '99+' : unreadChatCount}
                    </motion.span>
                  )}
                </AnimatePresence>
              </div>
              <span className="text-[11px] tracking-tight leading-none">
                Chat
              </span>
            </button>
          );
        })()}

        {/* Tab 3: Profil (Hanya tampil jika sudah login) */}
        {isRegistered && (
          <button
            type="button"
            onClick={handleAccountClick}
            className={`relative z-10 flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-full transition-colors duration-200 cursor-pointer whitespace-nowrap shrink-0 ${
              isProfileTabActive
                ? 'text-white font-semibold'
                : 'text-neutral-700 hover:text-neutral-900 active:scale-95 font-medium'
            }`}
          >
            {isProfileTabActive && (
              <motion.div
                layoutId="active-liquid-pill"
                transition={{
                  type: 'spring',
                  stiffness: 500,
                  damping: 36,
                  mass: 0.6,
                }}
                className="absolute inset-0 rounded-full bg-neutral-900 shadow-[0_2px_8px_rgba(0,0,0,0.2)] -z-10"
              />
            )}
            <User className="w-3.5 h-3.5 shrink-0 stroke-[2]" />
            <span className="text-[11px] tracking-tight leading-none">
              Profil
            </span>
          </button>
        )}
      </nav>
    </div>
  );
};
