import { Product, Review, SubscriptionPlan, SocialSyncConfig, Order, NotificationItem, ChatMessage, ChatConversation } from '../types';
import { PRODUCT_ASSETS } from '../assets/productAssets';

export const INITIAL_PRODUCTS: Product[] = [];

export const MOCK_REVIEWS: Review[] = [];

export const INITIAL_CHAT_CONVERSATIONS: ChatConversation[] = [];

export const INITIAL_CHAT_MESSAGES: Record<string, ChatMessage[]> = {};

export const SUBSCRIPTION_PLANS: SubscriptionPlan[] = [
  {
    id: 'starter',
    name: 'Starter UMKM',
    subtitle: 'Untuk brand perintis yang baru meluncurkan katalog pertama',
    priceMonthly: 0,
    adminFee: 0,
    productLimitText: 'Hingga 5 Produk Aktif',
    maxProducts: 5,
    features: [
      'Transaksi Langsung via Chat & Nego Harga',
      'Katalog Toko Online Responsif',
      'Pencatatan Deal COD & Transfer Langsung',
      'Sistem Ulasan Pembeli Terverifikasi',
      'Notifikasi Chat & Deal Real-Time',
      'Laporan Penjualan Mingguan'
    ]
  },
  {
    id: 'pro',
    name: 'Brand Pro',
    subtitle: 'Paling populer untuk brand independen yang sedang bertumbuh cepat',
    priceMonthly: 99000,
    adminFee: 0,
    productLimitText: 'Hingga 200 Produk & Varian',
    maxProducts: 200,
    features: [
      'Transaksi Langsung via Chat Tanpa Biaya Platform',
      'Integrasi Stok Otomatis Instagram & TikTok Shop',
      'Sinkronisasi Katalog WhatsApp Bisnis',
      'Pemindai Barcode Cepat & Cetak Label SKU',
      'Peringatan Stok Menipis Real-Time',
      'Analitik Demografi Kota & Tren Ukuran',
      'Ekspor Laporan Pendapatan (Excel & PDF)'
    ],
    isPopular: true
  },
  {
    id: 'atelier',
    name: 'Atelier Studio',
    subtitle: 'Untuk brand fashion mapan dengan volume transaksi besar dan multi-gudang',
    priceMonthly: 249000,
    adminFee: 0,
    productLimitText: 'Produk & SKU Tanpa Batas',
    maxProducts: 99999,
    features: [
      'Prioritas Listing di Feed Direct Chat',
      'Pencatatan Deal & Resi Multi-Gudang',
      'Sinkronisasi Multi-Channel Real-Time (Instant API)',
      'Manajemen Barcode Gudang Massal',
      'Analitik Tren Fashion & Rekomendasi Restock',
      'Laporan Keuangan Bulanan Terstruktur',
      'Dedicated Account Manager & Bantuan Integrasi 24/7'
    ]
  }
];

export const INITIAL_SOCIAL_SYNCS: SocialSyncConfig[] = [
  {
    id: 'instagram',
    platformName: 'Instagram Shopping',
    accountHandle: '@nura.collective',
    connected: true,
    autoSync: true,
    lastSyncedAt: '12 menit lalu',
    syncedProductsCount: 6,
    status: 'synced'
  },
  {
    id: 'tiktok',
    platformName: 'TikTok Shop Indonesia',
    accountHandle: '@nura_studio_id',
    connected: true,
    autoSync: true,
    lastSyncedAt: '35 menit lalu',
    syncedProductsCount: 6,
    status: 'synced'
  },
  {
    id: 'whatsapp',
    platformName: 'WhatsApp Business Catalog',
    accountHandle: '+62 812-9988-7711',
    connected: false,
    autoSync: false,
    lastSyncedAt: 'Belum terhubung',
    syncedProductsCount: 0,
    status: 'paused'
  }
];

export const INITIAL_ORDERS: Order[] = [];

export const INITIAL_NOTIFICATIONS: NotificationItem[] = [];

export const DEMOGRAPHIC_DATA = [
  { city: 'Jakarta Selatan & Pusat', percentage: 38, revenue: 14850000, orderCount: 42 },
  { city: 'Bandung', percentage: 26, revenue: 10140000, orderCount: 29 },
  { city: 'Surabaya', percentage: 16, revenue: 6240000, orderCount: 18 },
  { city: 'Denpasar & Badung', percentage: 11, revenue: 4290000, orderCount: 12 },
  { city: 'Yogyakarta & Solo', percentage: 9, revenue: 3510000, orderCount: 10 },
];

export const SIZE_TRENDS = [
  { size: 'M (Medium)', percentage: 38, count: 42 },
  { size: 'L (Large)', percentage: 32, count: 35 },
  { size: 'All Size / Relaxed', percentage: 18, count: 20 },
  { size: 'S (Small)', percentage: 8, count: 9 },
  { size: 'XL / XXL', percentage: 4, count: 5 },
];

export const HOURLY_SALES_TREND = [
  { time: '08:00', sales: 489000, orders: 1 },
  { time: '10:00', sales: 978000, orders: 2 },
  { time: '12:00', sales: 1640000, orders: 4 },
  { time: '14:00', sales: 1250000, orders: 3 },
  { time: '16:00', sales: 2100000, orders: 5 },
  { time: '19:00', sales: 3450000, orders: 8 },
  { time: '21:00', sales: 2890000, orders: 6 },
];
