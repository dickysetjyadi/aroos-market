import React, { useState } from 'react';
import { Download, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallFooterButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleButtonClick = async () => {
    if (isInstallable) {
      const success = await install();
      if (!success) {
        setShowGuideModal(true);
      }
    } else {
      setShowGuideModal(true);
    }
  };

  const userAgent = typeof window !== 'undefined' ? window.navigator.userAgent.toLowerCase() : '';
  const isAndroid = /android/.test(userAgent);

  return (
    <>
      <button
        type="button"
        onClick={handleButtonClick}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium text-neutral-600 hover:text-neutral-900 hover:bg-neutral-100 transition-colors cursor-pointer"
        aria-label="Panduan Pasang Aplikasi AROOS"
      >
        <Smartphone className="w-3.5 h-3.5 shrink-0 text-neutral-500" />
        <span>Install App</span>
      </button>

      {showGuideModal && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-[4px] p-0 sm:p-4"
          onClick={() => setShowGuideModal(false)}
        >
          <div
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-2xl border border-neutral-200 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-neutral-900 text-white flex items-center justify-center shrink-0">
                  <Download className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-neutral-900">
                    Pasang AROOS di Layar Utama
                  </h3>
                  <p className="text-[11px] text-neutral-500">
                    Akses lebih cepat seperti aplikasi native
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuideModal(false)}
                aria-label="Tutup panduan"
                className="p-1.5 rounded-full hover:bg-neutral-100 text-neutral-400 hover:text-neutral-700 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <div className="space-y-3 text-xs text-neutral-600">
                <div className="p-3 bg-neutral-50 rounded-2xl border border-neutral-200/80 space-y-2">
                  <p className="font-semibold text-neutral-900">Petunjuk untuk iPhone / iPad (Safari):</p>
                  <ol className="space-y-2 pl-4 list-decimal leading-relaxed">
                    <li>
                      Ketuk ikon <span className="inline-flex items-center gap-1 font-semibold text-neutral-900 bg-white px-2 py-0.5 rounded border border-neutral-200"><Share className="w-3 h-3" /> Bagikan (Share)</span> di bilah bawah browser Safari.
                    </li>
                    <li>
                      Gulir daftar menu ke bawah lalu pilih <span className="font-semibold text-neutral-900">Tambahkan ke Layar Utama (Add to Home Screen)</span>.
                    </li>
                    <li>
                      Ketuk <span className="font-semibold text-neutral-900">Tambah (Add)</span> di pojok kanan atas untuk menyelesaikan.
                    </li>
                  </ol>
                </div>
              </div>
            ) : isAndroid ? (
              <div className="space-y-3 text-xs text-neutral-600">
                <div className="p-3 bg-neutral-50 rounded-2xl border border-neutral-200/80 space-y-2">
                  <p className="font-semibold text-neutral-900">Petunjuk untuk Android (Chrome):</p>
                  <ol className="space-y-2 pl-4 list-decimal leading-relaxed">
                    <li>
                      Ketuk ikon menu titik tiga <span className="font-bold text-neutral-900">(&vellip;)</span> di pojok kanan atas browser Chrome.
                    </li>
                    <li>
                      Pilih <span className="font-semibold text-neutral-900">Tambahkan ke Layar Utama</span> atau <span className="font-semibold text-neutral-900">Install Aplikasi</span>.
                    </li>
                    <li>
                      Ketuk <span className="font-semibold text-neutral-900">Install</span> pada jendela konfirmasi yang muncul.
                    </li>
                  </ol>
                </div>
              </div>
            ) : (
              <div className="space-y-3 text-xs text-neutral-600">
                <div className="p-3 bg-neutral-50 rounded-2xl border border-neutral-200/80 space-y-2">
                  <p className="font-semibold text-neutral-900">Petunjuk Pemasangan:</p>
                  <p className="leading-relaxed">
                    Buka website AROOS, lalu klik 'share' lalu 'add to home screen' dan aktifkan 'open as web app'.
                  </p>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowGuideModal(false)}
              className="w-full min-h-[42px] rounded-xl bg-neutral-900 hover:bg-black text-white text-xs font-semibold cursor-pointer transition-colors"
            >
              Mengerti
            </button>
          </div>
        </div>
      )}
    </>
  );
};
