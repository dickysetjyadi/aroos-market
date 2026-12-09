import React, { useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Package, Truck, CheckCircle2, Clock, MapPin, Phone,
  MessageSquare, FilePlus2, ListOrdered, AlertCircle, XCircle
} from 'lucide-react';
import {
  ChatConversation,
  Order,
  OrderStatus,
  Product,
} from '../../types';
import { CourierSearchSelect } from '../CourierSearchSelect';
import { useConfirm } from '../ConfirmDialogContext';
import {
  AROOS_COLLAPSE_TRANSITION,
  AROOS_COLLAPSE_VARIANTS,
  AROOS_TAB_TRANSITION,
  AROOS_TAB_VARIANTS,
} from '../../utils/motionPresets';

interface SellerOrdersPanelProps {
  orders: Order[];
  products?: Product[];
  conversations?: ChatConversation[];
  sellerBrandName?: string;
  sellerBrandCity?: string;
  sellerId?: string;
  onUpdateOrder: (
    orderId: string,
    newStatus: OrderStatus,
    trackingNumber?: string,
    courier?: string
  ) => Promise<void> | void;
  onCancelOrder?: (orderId: string, reason?: string) => Promise<void> | void;
  onCreateManualOrder?: any;
  triggerToast: (
    title: string,
    message: string,
    type: 'order' | 'low_stock' | 'social_sync' | 'system'
  ) => void;
}

const formatPaymentMethod = (method: string): string => {
  switch (method) {
    case 'cod':
      return 'COD / Ketemuan';
    case 'transfer_langsung':
      return 'Transfer Langsung';
    case 'chat_direct':
      return 'Deal via Chat';
    case 'qris':
      return 'QRIS';
    case 'bca_va':
      return 'BCA Virtual Account';
    case 'mandiri_va':
      return 'Mandiri Virtual Account';
    case 'bri_va':
      return 'BRI Virtual Account';
    case 'bni_va':
      return 'BNI Virtual Account';
    case 'gopay':
      return 'GoPay';
    case 'ovo':
      return 'OVO';
    case 'dana':
      return 'DANA';
    case 'shopeepay':
      return 'ShopeePay';
    default:
      return String(method).replace('_', ' ').toUpperCase();
  }
};

export const SellerOrdersPanel: React.FC<SellerOrdersPanelProps> = ({
  orders,
  onUpdateOrder,
  onCancelOrder,
  triggerToast,
}) => {
  const confirm = useConfirm();
  const [panelTab, setPanelTab] = useState<'list' | 'input'>('list');
  const [filterStatus, setFilterStatus] = useState<'all' | 'diproses' | 'dikirim' | 'selesai' | 'dibatalkan'>('all');
  const [trackingInputs, setTrackingInputs] = useState<Record<string, string>>({});

  // Input Manual Resi states
  const [selectedOrderId, setSelectedOrderId] = useState<string>('');
  const [selectedCourier, setSelectedCourier] = useState<string>('');
  const [manualResi, setManualResi] = useState<string>('');
  const [formError, setFormError] = useState<string>('');
  const [updatingOrderId, setUpdatingOrderId] = useState<string | null>(null);

  const activeDealsCount = orders.filter(
    (o) => o.orderStatus !== 'selesai' && o.orderStatus !== 'dibatalkan'
  ).length;
  const needActionCount = orders.filter((o) => o.orderStatus === 'diproses').length;
  const completedDealsCount = orders.filter((o) => o.orderStatus === 'selesai').length;

  const filteredOrders = orders.filter((o) => {
    if (filterStatus === 'all') return true;
    return o.orderStatus === filterStatus;
  });

  // Eligible orders for manual resi input (diproses)
  const eligibleOrders = useMemo(
    () =>
      orders.filter(
        (o) => o.orderStatus === 'diproses'
      ),
    [orders]
  );

  const handleShipOrder = async (order: Order) => {
    const resi = (trackingInputs[order.id] ?? order.trackingNumber).trim();
    if (!resi) {
      triggerToast('Resi Kosong', 'Masukkan nomor resi pengiriman terlebih dahulu.', 'system');
      return;
    }
    const ok = await confirm({
      title: 'Kirim Pesanan',
      message: `Input resi ${resi} untuk deal #${order.orderNumber}?`,
      confirmLabel: 'Kirim',
    });
    if (!ok) return;

    setUpdatingOrderId(order.id);
    try {
      await onUpdateOrder(order.id, 'dikirim', resi);
      triggerToast('Berhasil', 'Nomor resi berhasil disimpan dan pesanan dikirim.', 'order');
    } catch (err) {
      triggerToast(
        'Gagal Memperbarui Resi',
        err instanceof Error ? err.message : 'Perubahan gagal disinkronkan ke server.',
        'system'
      );
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const handleCancelOrderClick = async (order: Order) => {
    if (!onCancelOrder) return;
    const ok = await confirm({
      title: 'Batalkan Pesanan Pembeli',
      message: `Batalkan deal #${order.orderNumber} dari ${order.customerName}? Stok produk akan dikembalikan otomatis.`,
      confirmLabel: 'Ya, Batalkan',
      tone: 'danger',
    });
    if (!ok) return;

    setUpdatingOrderId(order.id);
    try {
      await onCancelOrder(order.id, 'Dibatalkan oleh penjual');
      triggerToast('Dibatalkan', `Pesanan #${order.orderNumber} berhasil dibatalkan.`, 'system');
    } catch (err) {
      triggerToast(
        'Gagal Membatalkan Pesanan',
        err instanceof Error ? err.message : 'Perubahan gagal disinkronkan ke server.',
        'system'
      );
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const handleAssignManualResiSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    const target = eligibleOrders.find((o) => o.id === selectedOrderId);
    if (!target) {
      setFormError('Pilih pesanan yang ingin diinput resinya.');
      return;
    }
    if (!selectedCourier.trim()) {
      setFormError('Pilih ekspedisi pengiriman terlebih dahulu.');
      return;
    }
    if (!manualResi.trim()) {
      setFormError('Nomor resi wajib diisi.');
      return;
    }

    const ok = await confirm({
      title: 'Simpan Resi & Kirim Pesanan',
      message: `Update ekspedisi ${selectedCourier} dengan resi ${manualResi.trim()} untuk pesanan #${target.orderNumber}?`,
      confirmLabel: 'Simpan & Kirim',
    });
    if (!ok) return;

    setUpdatingOrderId(target.id);
    try {
      await onUpdateOrder(target.id, 'dikirim', manualResi.trim(), selectedCourier.trim());
      setSelectedOrderId('');
      setSelectedCourier('');
      setManualResi('');
      setPanelTab('list');
      triggerToast('Berhasil', 'Resi berhasil disimpan dan pesanan dikirim.', 'order');
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Gagal menyimpan resi ke server. Silakan coba lagi.'
      );
    } finally {
      setUpdatingOrderId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Deal Summary */}
      <div className="grid grid-cols-3 gap-2 sm:gap-4">
        <div className="bg-white rounded-2xl border border-neutral-200/80 p-3 sm:p-5 space-y-1 sm:space-y-2">
          <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs text-neutral-500">
            <span className="font-medium truncate">Deal Aktif</span>
            <MessageSquare className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-neutral-400 shrink-0" />
          </div>
          <p className="text-base sm:text-2xl font-bold text-neutral-900 tabular-nums leading-tight">
            {activeDealsCount} <span className="text-[11px] sm:text-sm font-semibold text-neutral-500">Deal</span>
          </p>
          <p className="hidden sm:block text-[11px] text-neutral-400">
            Kesepakatan COD, transfer, dan resi manual
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-neutral-200/80 p-3 sm:p-5 space-y-1 sm:space-y-2">
          <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs text-neutral-500">
            <span className="font-medium truncate">Perlu Resi</span>
            <Package className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-amber-500 shrink-0" />
          </div>
          <p className="text-base sm:text-2xl font-bold text-neutral-900 tabular-nums leading-tight">
            {needActionCount} <span className="text-[11px] sm:text-sm font-semibold text-neutral-500">Order</span>
          </p>
          <p className="hidden sm:block text-[11px] text-neutral-400">
            Input nomor resi agar status terupdate ke pembeli
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-neutral-200/80 p-3 sm:p-5 space-y-1 sm:space-y-2">
          <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs text-neutral-500">
            <span className="font-medium truncate">Selesai</span>
            <CheckCircle2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-600 shrink-0" />
          </div>
          <p className="text-base sm:text-2xl font-bold text-emerald-700 tabular-nums leading-tight">
            {completedDealsCount} <span className="text-[11px] sm:text-sm font-semibold text-emerald-600">Deal</span>
          </p>
          <p className="hidden sm:block text-[11px] text-neutral-400">
            Transaksi yang telah dikonfirmasi diterima pembeli
          </p>
        </div>
      </div>

      {/* Main Switcher: Daftar Pesanan | Input Manual */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 bg-neutral-100 rounded-2xl border border-neutral-200/70">
          <button
            type="button"
            onClick={() => setPanelTab('list')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
              panelTab === 'list'
                ? 'bg-neutral-900 text-white shadow-2xs'
                : 'text-neutral-600 hover:text-neutral-900'
            }`}
          >
            <ListOrdered className="w-3.5 h-3.5 shrink-0" />
            <span className="tabular-nums">Daftar Pesanan ({orders.length})</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setPanelTab('input');
              setFormError('');
            }}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
              panelTab === 'input'
                ? 'bg-neutral-900 text-white shadow-2xs'
                : 'text-neutral-600 hover:text-neutral-900'
            }`}
          >
            <FilePlus2 className="w-3.5 h-3.5 shrink-0" />
            <span>Input Manual</span>
          </button>
        </div>

        <AnimatePresence initial={false}>
          {panelTab === 'list' && (
            <motion.div
              key="seller-orders-filter-bar"
              variants={AROOS_COLLAPSE_VARIANTS}
              initial="initial"
              animate="animate"
              exit="exit"
              transition={AROOS_COLLAPSE_TRANSITION}
              className="overflow-hidden max-w-full"
            >
              <div className="flex items-center gap-1.5 p-1 bg-neutral-100 rounded-2xl border border-neutral-200/60 overflow-x-auto max-w-full no-scrollbar">
                {[
                  { id: 'all', label: `Semua (${orders.length})` },
                  { id: 'diproses', label: `Perlu Diproses (${orders.filter((o) => o.orderStatus === 'diproses').length})` },
                  { id: 'dikirim', label: `Dikirim (${orders.filter((o) => o.orderStatus === 'dikirim').length})` },
                  { id: 'selesai', label: `Selesai (${orders.filter((o) => o.orderStatus === 'selesai').length})` },
                  { id: 'dibatalkan', label: `Dibatalkan (${orders.filter((o) => o.orderStatus === 'dibatalkan').length})` },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFilterStatus(tab.id as typeof filterStatus)}
                    className={`px-3 sm:px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                      filterStatus === tab.id
                        ? 'bg-white text-neutral-900 shadow-2xs'
                        : 'text-neutral-600 hover:text-neutral-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Tab 1 & 2 Smooth Transition */}
      <AnimatePresence mode="wait" initial={false}>
      {panelTab === 'list' && (
        <motion.div
          key={`seller-orders-tab-list-${filterStatus}`}
          variants={AROOS_TAB_VARIANTS}
          initial="initial"
          animate="animate"
          exit="exit"
          transition={AROOS_TAB_TRANSITION}
          className="space-y-4"
        >
          {filteredOrders.length === 0 ? (
            <div className="bg-white rounded-3xl border border-neutral-200/80 p-12 text-center space-y-2.5">
              <Package className="w-9 h-9 text-neutral-300 mx-auto" />
              <p className="text-sm font-semibold text-neutral-800">Tidak ada deal di tab ini</p>
              <p className="text-xs text-neutral-500 max-w-md mx-auto">
                Deal dari obrolan chat atau pesanan yang Anda catat akan muncul di sini.
              </p>
              <button
                type="button"
                onClick={() => setPanelTab('input')}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-neutral-900 hover:bg-black text-white text-xs font-semibold rounded-full cursor-pointer"
              >
                <FilePlus2 className="w-3.5 h-3.5" />
                <span>Input Manual</span>
              </button>
            </div>
          ) : (
            filteredOrders.map((order) => {
              const resiVal = trackingInputs[order.id] ?? order.trackingNumber;
              const isCompleted = order.orderStatus === 'selesai';
              const isCancelled = order.orderStatus === 'dibatalkan';

              return (
                <div
                  key={order.id}
                  className="bg-white rounded-2xl border border-neutral-200/80 p-4 sm:p-5 space-y-4 shadow-2xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-neutral-100">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-bold text-neutral-900">
                          #{order.orderNumber}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                            order.orderStatus === 'selesai'
                              ? 'text-emerald-700'
                              : order.orderStatus === 'dibatalkan'
                              ? 'text-rose-700'
                              : order.orderStatus === 'dikirim'
                              ? 'text-sky-700'
                              : 'text-amber-700'
                          }`}
                        >
                          <span aria-hidden="true">·</span>
                          {order.orderStatus === 'selesai' && <CheckCircle2 className="w-3 h-3" />}
                          {order.orderStatus === 'dibatalkan' && <XCircle className="w-3 h-3" />}
                          {order.orderStatus === 'dikirim' && <Truck className="w-3 h-3" />}
                          {(order.orderStatus === 'diproses' || order.orderStatus === 'menunggu_pembayaran') && (
                            <Clock className="w-3 h-3" />
                          )}
                          <span>
                            {order.orderStatus === 'selesai'
                              ? 'Selesai'
                              : order.orderStatus === 'dibatalkan'
                              ? 'Dibatalkan'
                              : order.orderStatus === 'dikirim'
                              ? 'Dalam Pengiriman'
                              : 'Perlu Diproses'}
                          </span>
                        </span>
                      </div>
                      <p className="text-[11px] text-neutral-400">
                        {order.createdAt} · {formatPaymentMethod(order.paymentMethod)}
                      </p>
                    </div>

                    <div className="text-right shrink-0 flex flex-col items-end">
                      <p className="text-sm font-bold text-neutral-900 tabular-nums">
                        Rp {order.totalAmount.toLocaleString('id-ID')}
                      </p>
                      <p
                        className={`text-[10px] font-semibold ${
                          isCompleted ? 'text-emerald-600' : isCancelled ? 'text-rose-600' : 'text-neutral-500'
                        }`}
                      >
                        {isCompleted
                          ? 'Barang telah diterima'
                          : isCancelled
                          ? 'Deal dibatalkan · Stok kembali'
                          : 'Transaksi langsung AROOS'}
                      </p>
                    </div>
                  </div>

                  {/* Buyer & Items */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                    <div className="lg:col-span-7 space-y-2.5">
                      {order.items.map((item, idx) => (
                        <div key={`${item.productId}-${idx}`} className="flex items-center gap-3">
                          {item.image ? (
                            <img
                              src={item.image}
                              alt={item.productName}
                              loading="lazy"
                              decoding="async"
                              referrerPolicy="no-referrer"
                              className="w-12 h-12 rounded-xl object-cover bg-neutral-100 border border-neutral-200/80 shrink-0"
                            />
                          ) : (
                            <div className="w-12 h-12 rounded-xl bg-neutral-100 border border-neutral-200/80 flex items-center justify-center shrink-0">
                              <Package className="w-5 h-5 text-neutral-400" />
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-semibold text-neutral-900 truncate">
                              {item.productName}
                            </p>
                            <p className="text-[11px] text-neutral-500 tabular-nums">
                              {item.quantity}x · {item.size} · {item.color}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="lg:col-span-5 p-3 bg-neutral-50 rounded-xl border border-neutral-200/70 space-y-1.5 text-[11px] min-w-0">
                      <p className="font-semibold text-neutral-900 truncate">{order.customerName}</p>
                      <p className="text-neutral-500 flex items-center gap-1.5">
                        <Phone className="w-3 h-3 shrink-0" />
                        <span className="break-all">{order.customerPhone}</span>
                      </p>
                      <p className="text-neutral-500 flex items-start gap-1.5 min-w-0">
                        <MapPin className="w-3 h-3 shrink-0 mt-0.5" />
                        <span className="break-words min-w-0">{order.customerAddress}, {order.customerCity}</span>
                      </p>
                      <p className="text-neutral-700 font-medium pt-0.5">
                        Kurir / Pengiriman: {order.courier}
                      </p>
                    </div>
                  </div>

                  {/* Fulfillment Control */}
                  <div className="pt-2 border-t border-neutral-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
                    {order.orderStatus === 'diproses' || order.orderStatus === 'menunggu_pembayaran' ? (
                      <>
                        <div className="flex-1 flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2 min-w-0">
                          <label className="text-[11px] font-semibold text-neutral-600 shrink-0">
                            No. Resi:
                          </label>
                          <input
                            type="text"
                            value={resiVal}
                            onChange={(e) =>
                              setTrackingInputs((prev) => ({ ...prev, [order.id]: e.target.value }))
                            }
                            placeholder="Masukkan nomor resi pengiriman..."
                            className="w-full sm:max-w-xs px-3 py-2 sm:py-1.5 bg-neutral-50 border border-neutral-200 rounded-xl text-xs font-mono text-neutral-900 focus:bg-white focus:outline-none focus:ring-1 focus:ring-neutral-900"
                          />
                        </div>
                        <div className="flex items-center gap-2 shrink-0 flex-wrap">
                          {onCancelOrder && (
                            <button
                              type="button"
                              disabled={updatingOrderId === order.id}
                              onClick={() => handleCancelOrderClick(order)}
                              className="px-3.5 py-2.5 sm:py-2 bg-rose-50 hover:bg-rose-100 disabled:opacity-50 text-rose-700 text-xs font-semibold rounded-xl transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              <span>Batalkan</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={updatingOrderId === order.id}
                            onClick={() => handleShipOrder(order)}
                            className="flex-1 sm:flex-none px-4 py-2.5 sm:py-2 bg-neutral-900 hover:bg-black disabled:opacity-50 text-white text-xs font-semibold rounded-xl transition-all active:scale-95 cursor-pointer inline-flex items-center justify-center gap-1.5"
                          >
                            <Truck className="w-3.5 h-3.5" />
                            <span>
                              {updatingOrderId === order.id
                                ? 'Menyimpan...'
                                : 'Input Resi & Kirim Paket'}
                            </span>
                          </button>
                        </div>
                      </>
                    ) : order.orderStatus === 'dibatalkan' ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 w-full text-xs">
                        <span className="text-rose-700 font-medium flex items-center gap-1.5">
                          <XCircle className="w-3.5 h-3.5" />
                          <span>
                            {order.cancelledReason ||
                              (order.cancelledBy === 'seller'
                                ? 'Dibatalkan oleh penjual'
                                : 'Dibatalkan oleh pembeli')}
                          </span>
                        </span>
                        <span className="text-[11px] text-neutral-400">Stok produk telah dikembalikan</span>
                      </div>
                    ) : order.orderStatus === 'dikirim' ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 w-full text-xs">
                        <span className="text-neutral-600">
                          Resi Pengiriman: <strong className="font-mono text-neutral-900">{order.trackingNumber}</strong>
                        </span>
                        <span className="text-[11px] text-neutral-500">
                          Menunggu konfirmasi diterima dari pembeli
                        </span>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-2 w-full text-xs">
                        <span className="text-neutral-600">
                          Resi: <strong className="font-mono text-neutral-900">{order.trackingNumber || '-'}</strong>
                        </span>
                        <span className="text-[11px] text-emerald-700 font-semibold flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Deal selesai · Barang telah diterima pembeli
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </motion.div>
      )}

      {/* Tab 2: Input Manual (Resi Entry Form) */}
      {panelTab === 'input' && (
        <motion.section
          key="seller-orders-tab-input"
          variants={AROOS_TAB_VARIANTS}
          initial="initial"
          animate="animate"
          exit="exit"
          transition={AROOS_TAB_TRANSITION}
          className="bg-white rounded-3xl border border-neutral-200/80 shadow-xs overflow-hidden max-w-2xl mx-auto"
        >
          <div className="px-5 sm:px-7 py-5 border-b border-neutral-100">
            <h3 className="text-sm sm:text-base font-bold text-neutral-900">
              Input Manual Resi Pengiriman
            </h3>
            <p className="text-xs text-neutral-500 mt-0.5">
              Pilih pesanan yang perlu dikirim, pilih ekspedisi, dan masukkan nomor resi pengiriman manual.
            </p>
          </div>

          <div className="p-5 sm:p-7 space-y-5">
            {formError && (
              <div className="p-3.5 bg-red-50 border border-red-200 rounded-2xl text-xs font-medium text-red-700 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{formError}</span>
              </div>
            )}

            {eligibleOrders.length === 0 ? (
              <div className="py-10 px-4 text-center rounded-2xl bg-neutral-50 border border-neutral-200/70 space-y-2.5">
                <Truck className="w-8 h-8 text-neutral-300 mx-auto" />
                <p className="text-xs font-semibold text-neutral-800">
                  Tidak ada pesanan yang menunggu input resi
                </p>
                <p className="text-[11px] text-neutral-500 max-w-md mx-auto">
                  Semua pesanan aktif telah dikirimkan atau belum ada pesanan baru yang perlu diproses.
                </p>
                <button
                  type="button"
                  onClick={() => setPanelTab('list')}
                  className="px-4 py-2 bg-neutral-900 text-white text-xs font-semibold rounded-full hover:bg-black cursor-pointer"
                >
                  Lihat Daftar Pesanan
                </button>
              </div>
            ) : (
              <form onSubmit={handleAssignManualResiSubmit} className="space-y-4 text-xs">
                <div>
                  <label className="font-semibold text-neutral-700 block mb-1.5">
                    Pilih Pesanan <span className="text-red-500">*</span>
                  </label>
                  <select
                    required
                    value={selectedOrderId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setSelectedOrderId(id);
                      const found = eligibleOrders.find((o) => o.id === id);
                      if (found) {
                        setSelectedCourier(found.courier || '');
                        setManualResi(found.trackingNumber || '');
                      }
                    }}
                    className="w-full px-3.5 py-2.5 bg-neutral-50 border border-neutral-200 rounded-xl text-neutral-900 font-medium focus:bg-white focus:outline-none"
                  >
                    <option value="">-- Pilih Pesanan --</option>
                    {eligibleOrders.map((ord) => (
                      <option key={ord.id} value={ord.id}>
                        #{ord.orderNumber} · {ord.customerName} · Rp {ord.totalAmount.toLocaleString('id-ID')} ({formatPaymentMethod(ord.paymentMethod)})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="font-semibold text-neutral-700 block mb-1.5">
                      Ekspedisi Pengiriman <span className="text-red-500">*</span>
                    </label>
                    <CourierSearchSelect
                      value={selectedCourier}
                      onChange={setSelectedCourier}
                    />
                  </div>

                  <div>
                    <label className="font-semibold text-neutral-700 block mb-1.5">
                      Nomor Resi Manual <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={manualResi}
                      onChange={(e) => setManualResi(e.target.value)}
                      placeholder="Contoh: JP8829104421"
                      className="w-full min-h-[40px] px-3.5 py-2 bg-neutral-50 border border-neutral-200 rounded-xl font-mono text-xs text-neutral-900 focus:bg-white focus:outline-none focus:border-neutral-900"
                    />
                  </div>
                </div>

                <div className="pt-4 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setPanelTab('list')}
                    className="px-4 py-2.5 bg-neutral-100 hover:bg-neutral-200 text-neutral-700 text-xs font-semibold rounded-xl cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={Boolean(updatingOrderId)}
                    className="inline-flex items-center gap-1.5 px-5 py-2.5 bg-neutral-900 hover:bg-black disabled:opacity-50 text-white text-xs font-semibold rounded-xl cursor-pointer transition-all active:scale-95"
                  >
                    <Truck className="w-3.5 h-3.5" />
                    <span>{updatingOrderId ? 'Menyimpan...' : 'Simpan Resi & Kirim'}</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </motion.section>
      )}
      </AnimatePresence>
    </div>
  );
};
