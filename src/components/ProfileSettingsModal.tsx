import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  X, Camera, Check, Eye, EyeOff, Loader2, MapPin, Mail, Trash2
} from 'lucide-react';
import { UserAccount, UserProfile } from '../types';
import { setCurrentUserAccount, getCurrentUserAccount } from '../utils/userDb';
import {
  deleteOwnUserAccount,
  saveUserToFirestore,
  sendFirebasePhoneOtp,
  updateUserEmailWithRegistry,
  verifyPhoneOtpCode,
} from '../services/phoneAuthService';
import { syncSellerProfileToConversationsInFirestore } from '../services/chatService';
import type { ConfirmationResult } from 'firebase/auth';
import { hashPassword } from '../utils/passwordHash';
import { compressImageForUpload } from '../utils/imageCompression';
import { useConfirm } from './ConfirmDialogContext';
import {
  AROOS_BACKDROP_TRANSITION,
  AROOS_MODAL_TRANSITION,
  AROOS_MODAL_VARIANTS,
} from '../utils/motionPresets';
import { useBodyScrollLock } from '../utils/useBodyScrollLock';
import { sanitizeMultiLineInput, sanitizeSingleLineInput } from '../utils/sanitizeInput';
import {
  formatEmailAuthError,
  getCurrentFirebaseUser,
  updateFirebaseUserPassword,
} from '../lib/firebaseAuth';

interface ProfileSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  userProfile: UserProfile;
  currentUserAccount: UserAccount | null;
  onProfileUpdated: (updatedAccount: UserAccount) => void;
  onOpenSellerUpgrade?: () => void;
  onAccountDeleted?: () => void;
}

export const ProfileSettingsModal: React.FC<ProfileSettingsModalProps> = ({
  isOpen,
  onClose,
  userProfile,
  currentUserAccount,
  onProfileUpdated,
  onAccountDeleted,
}) => {
  const confirm = useConfirm();
  useBodyScrollLock(isOpen);
  const [name, setName] = useState(userProfile.name || '');
  const [brandName, setBrandName] = useState(userProfile.brandName || userProfile.name || '');
  const [brandDescription, setBrandDescription] = useState(
    currentUserAccount?.sellerProfile?.brandDescription ||
      userProfile.sellerProfile?.brandDescription ||
      ''
  );
  const [phone, setPhone] = useState(currentUserAccount?.phone || userProfile.phone || '');
  const [city, setCity] = useState(
    currentUserAccount?.buyerProfile?.city ||
      userProfile.buyerProfile?.city ||
      userProfile.brandCity ||
      ''
  );
  const [address, setAddress] = useState(
    currentUserAccount?.buyerProfile?.address || userProfile.buyerProfile?.address || ''
  );
  const [postalCode, setPostalCode] = useState(
    currentUserAccount?.buyerProfile?.postalCode || userProfile.buyerProfile?.postalCode || ''
  );
  const [avatarUrl, setAvatarUrl] = useState(currentUserAccount?.avatarUrl || userProfile.avatarUrl || '');
  const [newPassword, setNewPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [currentPasswordForChange, setCurrentPasswordForChange] = useState('');
  const [needsCurrentPasswordForChange, setNeedsCurrentPasswordForChange] = useState(false);

  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [avatarError, setAvatarError] = useState(false);

  // Phone OTP verification
  const [showOtpBox, setShowOtpBox] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [otpSending, setOtpSending] = useState(false);
  const [otpVerifying, setOtpVerifying] = useState(false);
  const [otpConfirmation, setOtpConfirmation] = useState<ConfirmationResult | undefined>(undefined);
  const [otpSessionHint, setOtpSessionHint] = useState('');

  // Email change collapsible
  const [showEmailChange, setShowEmailChange] = useState(false);
  const [nextEmail, setNextEmail] = useState('');
  const [emailPassword, setEmailPassword] = useState('');
  const [isUpdatingEmail, setIsUpdatingEmail] = useState(false);

  // Account deletion collapsible
  const [showDeleteAccount, setShowDeleteAccount] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);

  const storedPhone = currentUserAccount?.phone || userProfile.phone || '';
  const isPhoneVerified =
    Boolean(currentUserAccount?.phoneVerified ?? userProfile.phoneVerified) &&
    phone.replace(/\D/g, '') === storedPhone.replace(/\D/g, '') &&
    phone.trim().length > 0;

  useEffect(() => {
    if (!isOpen) return;
    setName(userProfile.name || '');
    setBrandName(userProfile.brandName || userProfile.name || '');
    setBrandDescription(
      currentUserAccount?.sellerProfile?.brandDescription ||
        userProfile.sellerProfile?.brandDescription ||
        ''
    );
    setPhone(currentUserAccount?.phone || userProfile.phone || '');
    setCity(
      currentUserAccount?.buyerProfile?.city ||
        userProfile.buyerProfile?.city ||
        userProfile.brandCity ||
        ''
    );
    setAddress(
      currentUserAccount?.buyerProfile?.address || userProfile.buyerProfile?.address || ''
    );
    setPostalCode(
      currentUserAccount?.buyerProfile?.postalCode || userProfile.buyerProfile?.postalCode || ''
    );
    setAvatarUrl(currentUserAccount?.avatarUrl || userProfile.avatarUrl || '');
    setAvatarError(false);
    setNewPassword('');
    setCurrentPasswordForChange('');
    setNeedsCurrentPasswordForChange(false);
    setErrorMessage('');
    setSuccessMessage('');
    setShowOtpBox(false);
    setOtpCode('');
    setOtpConfirmation(undefined);
    setOtpSessionHint('');
    setShowEmailChange(false);
    setNextEmail('');
    setEmailPassword('');
    setShowDeleteAccount(false);
    setDeletePassword('');
  }, [isOpen, userProfile, currentUserAccount]);

  const handleAvatarFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (file.size > 25 * 1024 * 1024) {
      setErrorMessage('Ukuran foto maksimal 25MB.');
      return;
    }

    try {
      const compressed = await compressImageForUpload(file, {
        maxDimension: 360,
        quality: 0.72,
        maxDataUrlLength: 195_000,
      });
      setAvatarUrl(compressed);
      setAvatarError(false);
      setErrorMessage('');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal memproses foto profil.');
    }
  };

  const handleSendPhoneOtp = async () => {
    setErrorMessage('');
    setSuccessMessage('');
    if (phone.replace(/\D/g, '').length < 8) {
      setErrorMessage('Masukkan nomor HP yang valid terlebih dahulu.');
      return;
    }
    setOtpSending(true);
    try {
      const res = await sendFirebasePhoneOtp(phone);
      if (!res.success) {
        setShowOtpBox(false);
        setErrorMessage(
          res.infoMessage ||
            'Verifikasi OTP SMS sedang tidak tersedia. Anda tetap bisa menyimpan nomor HP di profil.'
        );
        return;
      }
      setOtpConfirmation(res.confirmationResult);
      setShowOtpBox(true);
      setOtpSessionHint(`Kode OTP dikirim ke ${res.e164Phone}`);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal mengirim OTP.');
    } finally {
      setOtpSending(false);
    }
  };

  const handleVerifyPhoneOtp = async () => {
    setErrorMessage('');
    setSuccessMessage('');
    if (!otpCode.trim()) {
      setErrorMessage('Masukkan 6 digit kode OTP.');
      return;
    }
    setOtpVerifying(true);
    try {
      const result = await verifyPhoneOtpCode(otpCode, otpConfirmation);
      if (!result.success) {
        setErrorMessage(result.error || 'Kode OTP tidak cocok.');
        return;
      }
      const currentAcc = currentUserAccount || getCurrentUserAccount();
      if (!currentAcc) {
        throw new Error('Akun pengguna tidak ditemukan.');
      }
      const saved = await saveUserToFirestore({
        ...currentAcc,
        phone: phone.trim().slice(0, 30),
        phoneVerified: true,
      });
      setCurrentUserAccount(saved);
      onProfileUpdated(saved);
      setShowOtpBox(false);
      setOtpCode('');
      setOtpSessionHint('');
      setSuccessMessage('Nomor HP berhasil diverifikasi.');
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Verifikasi OTP gagal.');
    } finally {
      setOtpVerifying(false);
    }
  };

  const handleEmailUpdate = async () => {
    setErrorMessage('');
    setSuccessMessage('');
    const currentAcc = currentUserAccount || getCurrentUserAccount();
    if (!currentAcc) {
      setErrorMessage('Akun tidak ditemukan.');
      return;
    }
    const ok = await confirm({
      title: 'Ubah Alamat Email',
      message: `Ubah email akun menjadi ${nextEmail.trim()}?`,
      confirmLabel: 'Ubah Email',
      tone: 'warning',
    });
    if (!ok) return;

    setIsUpdatingEmail(true);
    try {
      const updated = await updateUserEmailWithRegistry(
        currentAcc,
        nextEmail,
        emailPassword
      );
      setCurrentUserAccount(updated);
      onProfileUpdated(updated);
      setShowEmailChange(false);
      setNextEmail('');
      setEmailPassword('');
      setSuccessMessage('Alamat email berhasil diperbarui.');
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal mengubah email.');
    } finally {
      setIsUpdatingEmail(false);
    }
  };

  const handleDeleteAccount = async () => {
    setErrorMessage('');
    const currentAcc = currentUserAccount || getCurrentUserAccount();
    if (!currentAcc) {
      setErrorMessage('Akun tidak ditemukan.');
      return;
    }
    if (!deletePassword) {
      setErrorMessage('Masukkan kata sandi saat ini untuk menghapus akun.');
      return;
    }
    const ok = await confirm({
      title: 'Hapus Akun Permanen',
      message: 'Semua data profil dan listing aktif toko Anda akan dinonaktifkan permanen. Lanjutkan?',
      confirmLabel: 'Hapus Akun',
      tone: 'danger',
    });
    if (!ok) return;

    setIsDeletingAccount(true);
    try {
      await deleteOwnUserAccount(currentAcc, deletePassword);
      onClose();
      onAccountDeleted?.();
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal menghapus akun.');
    } finally {
      setIsDeletingAccount(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');
    setSuccessMessage('');

    if (!name.trim()) {
      setErrorMessage('Nama tidak boleh kosong.');
      return;
    }

    if (newPassword && newPassword.length < 8) {
      setErrorMessage('Kata sandi baru minimal 8 karakter.');
      return;
    }
    if (newPassword && needsCurrentPasswordForChange && !currentPasswordForChange) {
      setErrorMessage('Masukkan kata sandi saat ini untuk mengonfirmasi perubahan kata sandi.');
      return;
    }

    const ok = await confirm({
      title: 'Simpan Profil',
      message: `Simpan perubahan profil dan alamat untuk ${name.trim()}?`,
      confirmLabel: 'Simpan',
    });
    if (!ok) return;

    setIsSaving(true);
    try {
      const currentAcc = currentUserAccount || getCurrentUserAccount();
      if (!currentAcc) {
        throw new Error('Akun pengguna tidak ditemukan.');
      }

      const fbUser = getCurrentFirebaseUser();
      const hasFirebaseEmailSession = Boolean(fbUser && !fbUser.isAnonymous && fbUser.email);
      let clearLegacyPassword = false;

      if (newPassword && hasFirebaseEmailSession) {
        try {
          await updateFirebaseUserPassword(
            newPassword,
            currentPasswordForChange || undefined
          );
          clearLegacyPassword = true;
        } catch (pwErr) {
          const formatted = formatEmailAuthError(pwErr);
          if (formatted.requiresRecentLogin) {
            setNeedsCurrentPasswordForChange(true);
            setErrorMessage(formatted.message);
            setIsSaving(false);
            return;
          }
          throw new Error(formatted.message);
        }
      }

      const trimmedCity = sanitizeSingleLineInput(
        city.trim() || currentAcc.sellerProfile?.brandCity || 'Jakarta',
        80
      ).trim() || 'Jakarta';
      const trimmedAddress = sanitizeMultiLineInput(address, 400).trim();
      const trimmedPostal = sanitizeSingleLineInput(postalCode, 20).trim();
      const cleanName = sanitizeSingleLineInput(name, 80).trim();
      const cleanBrandName = sanitizeSingleLineInput(brandName, 80).trim() || cleanName;
      const cleanBrandDesc = sanitizeMultiLineInput(brandDescription, 300).trim();
      const cleanPhone = sanitizeSingleLineInput(phone.trim() || currentAcc.phone || '', 30).trim();
      const existingSavedAddresses = currentAcc.buyerProfile?.savedAddresses || [];
      const nextSavedAddresses =
        trimmedAddress && !existingSavedAddresses.includes(trimmedAddress)
          ? [trimmedAddress, ...existingSavedAddresses].slice(0, 5)
          : existingSavedAddresses;

      const nextPassword =
        newPassword && !hasFirebaseEmailSession
          ? (await hashPassword(newPassword)).slice(0, 200)
          : '';

      const phoneChanged =
        phone.trim().replace(/\D/g, '') !== (currentAcc.phone || '').replace(/\D/g, '');

      const updatedAccount: UserAccount = {
        ...currentAcc,
        name: cleanName,
        phone: cleanPhone,
        phoneVerified: phoneChanged ? false : Boolean(currentAcc.phoneVerified),
        avatarUrl: avatarUrl.trim(),
        password: nextPassword,
        roles: Array.from(new Set([...(currentAcc.roles || ['buyer']), 'seller'])),
        buyerProfile: {
          ...currentAcc.buyerProfile,
          address: trimmedAddress,
          city: trimmedCity,
          postalCode: trimmedPostal,
          savedAddresses: nextSavedAddresses,
        },
        sellerProfile: {
          brandName: cleanBrandName,
          brandCity: sanitizeSingleLineInput(trimmedCity || currentAcc.sellerProfile?.brandCity || 'Bandung', 80).trim() || 'Bandung',
          brandDescription: cleanBrandDesc,
          planId: currentAcc.sellerProfile?.planId || 'starter',
          registeredAt: currentAcc.sellerProfile?.registeredAt || new Date().toISOString().split('T')[0],
          verifiedBrand: true,
        },
      };

      const savedAccount = await saveUserToFirestore(updatedAccount, {
        clearLegacyPassword,
      });
      setCurrentUserAccount(savedAccount);
      onProfileUpdated(savedAccount);
      void syncSellerProfileToConversationsInFirestore(savedAccount.id, {
        brandName: savedAccount.sellerProfile?.brandName || savedAccount.name,
        avatarUrl: savedAccount.avatarUrl,
      }).catch(() => {});

      setSuccessMessage('Profil & alamat berhasil disimpan.');
      setNewPassword('');
      setCurrentPasswordForChange('');
      setNeedsCurrentPasswordForChange(false);
      setTimeout(() => {
        setSuccessMessage('');
        onClose();
      }, 900);
    } catch (err: any) {
      console.error('Update profile error:', err);
      setErrorMessage(err?.message || 'Gagal menyimpan profil.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="profile-root"
          initial={{ opacity: 1 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 1, transition: { duration: 0.24 } }}
          className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center p-2.5 sm:p-4 select-none"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={AROOS_BACKDROP_TRANSITION}
            className="fixed inset-0 bg-black/50 backdrop-blur-[5px] -z-10 will-change-[opacity] transform-gpu pointer-events-none"
          />
          <motion.div
            key="profile-dialog"
            variants={AROOS_MODAL_VARIANTS}
            initial="initial"
            animate="animate"
            exit="exit"
            transition={AROOS_MODAL_TRANSITION}
            className="relative w-full max-w-md max-h-[92dvh] bg-white rounded-3xl shadow-2xl border border-neutral-200/80 flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
          {/* Header */}
          <div className="flex items-center justify-between px-5 sm:px-6 pt-5 sm:pt-6 pb-4 border-b border-neutral-100 shrink-0">
            <h2 className="text-sm font-bold tracking-tight text-neutral-900 uppercase font-mono">
              Profil Akun
            </h2>
            <button
              onClick={onClose}
              className="hidden sm:inline-flex p-1.5 text-neutral-400 hover:text-neutral-700 hover:bg-neutral-100 rounded-full transition-colors cursor-pointer"
              aria-label="Tutup"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Scrollable Body */}
          <div className="flex-1 overflow-y-auto px-5 sm:px-6 pb-5 sm:pb-6">
          {/* Feedback alerts */}
          {errorMessage && (
            <div className="mt-3 p-2.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-600">
              {errorMessage}
            </div>
          )}
          {successMessage && (
            <div className="mt-3 p-2.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-700 flex items-center gap-1.5">
              <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>{successMessage}</span>
            </div>
          )}

          {/* Single Unified Clean Form */}
          <form onSubmit={handleSave} className="space-y-4 pt-4 text-xs">
            {/* Center Editorial Avatar */}
            <div className="flex flex-col items-center justify-center space-y-2 pb-1">
              <div className="relative group cursor-pointer">
                <div className="w-18 h-18 rounded-full overflow-hidden bg-neutral-900 text-white flex items-center justify-center text-xl font-bold border-2 border-neutral-100 shadow-sm">
                  {avatarUrl && !avatarError ? (
                    <img 
                      src={avatarUrl} 
                      alt={name} 
                      onError={() => setAvatarError(true)}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover" 
                    />
                  ) : (
                    <span>{name ? name[0].toUpperCase() : 'U'}</span>
                  )}
                </div>

                <label 
                  htmlFor="avatar-upload" 
                  className="absolute inset-0 rounded-full bg-black/40 text-white opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center cursor-pointer backdrop-blur-[1px]"
                >
                  <Camera className="w-4 h-4" />
                </label>
                <input 
                  id="avatar-upload" 
                  type="file" 
                  accept="image/*" 
                  onChange={handleAvatarFile} 
                  className="hidden" 
                />
              </div>

              <div className="flex items-center gap-2">
                <label 
                  htmlFor="avatar-upload" 
                  className="text-[11px] font-semibold text-neutral-900 hover:underline cursor-pointer"
                >
                  Ubah Foto
                </label>
                {avatarUrl && (
                  <>
                    <span className="text-neutral-300">·</span>
                    <button
                      type="button"
                      onClick={async () => {
                        const ok = await confirm({
                          title: 'Hapus Foto Profil',
                          message: 'Hapus foto profil saat ini?',
                          confirmLabel: 'Hapus',
                          tone: 'danger',
                        });
                        if (ok) setAvatarUrl('');
                      }}
                      className="text-[11px] text-neutral-400 hover:text-red-600 cursor-pointer transition-colors"
                    >
                      Hapus
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Email Field + Ubah Email */}
            {userProfile.email && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="font-semibold text-neutral-700">
                    Email Terdaftar
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowEmailChange((p) => !p)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-neutral-700 hover:text-neutral-950 hover:underline cursor-pointer"
                  >
                    <Mail className="w-3 h-3" />
                    <span>{showEmailChange ? 'Tutup' : 'Ubah Email'}</span>
                  </button>
                </div>
                <input
                  type="email"
                  value={userProfile.email}
                  readOnly
                  disabled
                  className="w-full px-3.5 py-2.5 bg-neutral-100 border border-neutral-200/80 rounded-2xl text-neutral-500 cursor-not-allowed font-medium"
                />
                {showEmailChange && (
                  <div className="p-3 bg-neutral-50 border border-neutral-200 rounded-2xl space-y-2">
                    <input
                      type="email"
                      maxLength={120}
                      value={nextEmail}
                      onChange={(e) => setNextEmail(e.target.value)}
                      placeholder="Alamat email baru"
                      className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-xl text-neutral-900 font-medium focus:outline-none"
                    />
                    <input
                      type="password"
                      maxLength={128}
                      value={emailPassword}
                      onChange={(e) => setEmailPassword(e.target.value)}
                      placeholder="Masukkan kata sandi saat ini"
                      className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-xl text-neutral-900 font-medium focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={isUpdatingEmail}
                      onClick={handleEmailUpdate}
                      className="w-full py-2 bg-neutral-900 hover:bg-black text-white rounded-xl font-semibold text-[11px] transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {isUpdatingEmail ? 'Memperbarui Email...' : 'Simpan Email Baru'}
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Name Field */}
            <div>
              <label className="font-semibold text-neutral-700 block mb-1">
                Nama Lengkap
              </label>
              <input
                type="text"
                required
                maxLength={80}
                value={name}
                onChange={(e) => setName(sanitizeSingleLineInput(e.target.value, 80))}
                placeholder="Nama Anda"
                className="w-full px-3.5 py-2.5 bg-neutral-50 border border-neutral-200 rounded-2xl text-neutral-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-400/40 transition-all font-medium"
              />
            </div>

            {/* Brand Name & Description */}
            <div className="space-y-3">
              <div>
                <label className="font-semibold text-neutral-700 block mb-1">
                  Nama Brand / Toko Anda
                </label>
                <input
                  type="text"
                  maxLength={80}
                  value={brandName}
                  onChange={(e) => setBrandName(sanitizeSingleLineInput(e.target.value, 80))}
                  placeholder="Contoh: KALA Studio"
                  className="w-full px-3.5 py-2.5 bg-neutral-50 border border-neutral-200 rounded-2xl text-neutral-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-400/40 transition-all font-medium"
                />
              </div>
              <div>
                <label className="font-semibold text-neutral-700 block mb-1">
                  Deskripsi Singkat Toko (Opsional)
                </label>
                <textarea
                  rows={2}
                  maxLength={300}
                  value={brandDescription}
                  onChange={(e) => setBrandDescription(e.target.value)}
                  placeholder="Ceritakan koleksi, gaya busana, atau catatan pengiriman toko Anda..."
                  className="w-full px-3.5 py-2 bg-neutral-50 border border-neutral-200 rounded-2xl text-neutral-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-400/40 transition-all font-medium resize-none"
                />
              </div>
            </div>

            {/* Saved Address Section for One-Click Chat Sharing */}
            <div className="pt-3 border-t border-neutral-100 space-y-3">
              <div className="flex items-start gap-2">
                <MapPin className="w-4 h-4 text-neutral-500 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <h3 className="text-xs font-bold text-neutral-900 leading-snug">
                    Alamat Pengiriman
                  </h3>
                  <p className="text-[11px] text-neutral-500 leading-snug mt-0.5">
                    Digunakan untuk tombol Alamat Saya di chat
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-semibold text-neutral-700">
                      Nomor HP / WhatsApp
                    </label>
                    {isPhoneVerified ? (
                      <span className="text-[10px] font-semibold text-emerald-700">
                        Terverifikasi
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={otpSending}
                        onClick={handleSendPhoneOtp}
                        className="text-[10px] font-semibold text-neutral-700 hover:text-neutral-950 hover:underline cursor-pointer disabled:opacity-50"
                      >
                        {otpSending ? 'Mengirim...' : 'Verifikasi OTP'}
                      </button>
                    )}
                  </div>
                  <input
                    type="tel"
                    maxLength={30}
                    value={phone}
                    onChange={(e) => setPhone(sanitizeSingleLineInput(e.target.value, 30))}
                    placeholder="0812xxxxxxxx"
                    className="w-full px-3.5 py-2.5 bg-neutral-50 border border-neutral-200 rounded-2xl text-neutral-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-400/40 transition-all font-medium"
                  />
                </div>
                <div>
                  <label className="font-semibold text-neutral-700 block mb-1">
                    Kota / Kabupaten
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    value={city}
                    onChange={(e) => setCity(sanitizeSingleLineInput(e.target.value, 80))}
                    placeholder="Contoh: Jakarta Selatan"
                    className="w-full px-3.5 py-2.5 bg-neutral-50 border border-neutral-200 rounded-2xl text-neutral-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-400/40 transition-all font-medium"
                  />
                </div>
              </div>

              {showOtpBox && !isPhoneVerified && (
                <div className="p-3 bg-neutral-50 border border-neutral-200 rounded-2xl space-y-2">
                  {otpSessionHint && (
                    <p className="text-[11px] text-neutral-600 font-medium">{otpSessionHint}</p>
                  )}
                  <div className="flex gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value)}
                      placeholder="6 digit OTP"
                      className="flex-1 px-3 py-2 bg-white border border-neutral-200 rounded-xl text-neutral-900 font-mono text-xs focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={otpVerifying}
                      onClick={handleVerifyPhoneOtp}
                      className="px-4 py-2 bg-neutral-900 hover:bg-black text-white rounded-xl text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {otpVerifying ? 'Cek...' : 'Verifikasi'}
                    </button>
                  </div>
                </div>
              )}

              <div>
                <label className="font-semibold text-neutral-700 block mb-1">
                  Alamat Lengkap (Jalan, No. Rumah, Kecamatan)
                </label>
                <textarea
                  rows={2}
                  maxLength={400}
                  value={address}
                  onChange={(e) => setAddress(sanitizeMultiLineInput(e.target.value, 400))}
                  placeholder="Jl. Senopati No. 42, RT 02/RW 04, Kebayoran Baru"
                  className="w-full px-3.5 py-2.5 bg-neutral-50 border border-neutral-200 rounded-2xl text-neutral-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-400/40 transition-all font-medium resize-none"
                />
              </div>

              <div>
                <label className="font-semibold text-neutral-700 block mb-1">
                  Kode Pos (Opsional)
                </label>
                <input
                  type="text"
                  maxLength={20}
                  value={postalCode}
                  onChange={(e) => setPostalCode(sanitizeSingleLineInput(e.target.value, 20))}
                  placeholder="Contoh: 12190"
                  className="w-full px-3.5 py-2.5 bg-neutral-50 border border-neutral-200 rounded-2xl text-neutral-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-400/40 transition-all font-medium"
                />
              </div>
            </div>

            {/* New Password (Optional) */}
            <div className="space-y-2.5">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-semibold text-neutral-700">
                    Kata Sandi Baru
                  </label>
                  <span className="text-[10px] text-neutral-400">Minimal 8 karakter</span>
                </div>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    maxLength={128}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Kosongkan jika tidak diubah"
                    className="w-full pl-3.5 pr-10 py-2.5 bg-neutral-50 border border-neutral-200 rounded-2xl text-neutral-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-400/40 transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-600 p-1 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              {newPassword && needsCurrentPasswordForChange && (
                <div>
                  <label className="font-semibold text-neutral-700 block mb-1">
                    Kata Sandi Saat Ini
                  </label>
                  <input
                    type="password"
                    maxLength={128}
                    value={currentPasswordForChange}
                    onChange={(e) => setCurrentPasswordForChange(e.target.value)}
                    placeholder="Masukkan kata sandi saat ini"
                    className="w-full px-3.5 py-2.5 bg-neutral-50 border border-neutral-200 rounded-2xl text-neutral-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-400/40 transition-all"
                  />
                </div>
              )}
            </div>

            {/* Save Button */}
            <div className="pt-2">
              <button
                type="submit"
                disabled={isSaving}
                className="w-full py-3 bg-neutral-900 hover:bg-black text-white font-semibold text-xs rounded-2xl shadow-xs transition-all active:scale-[0.98] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {isSaving ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Menyimpan...</span>
                  </>
                ) : (
                  <span>Simpan Perubahan</span>
                )}
              </button>
            </div>
          </form>

          {/* Permanent Account Deletion */}
          {onAccountDeleted && (
            <div className="mt-4 pt-3 border-t border-neutral-100 text-xs">
              <button
                type="button"
                onClick={() => setShowDeleteAccount((p) => !p)}
                className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-red-600 hover:text-red-700 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{showDeleteAccount ? 'Batal Hapus Akun' : 'Hapus Akun Permanen'}</span>
              </button>

              {showDeleteAccount && (
                <div className="mt-2.5 p-3 bg-red-50/70 border border-red-200 rounded-2xl space-y-2">
                  <p className="text-[11px] text-red-700 leading-snug">
                    Penghapusan bersifat permanen dan menonaktifkan semua listing aktif toko Anda.
                  </p>
                  <input
                    type="password"
                    maxLength={128}
                    value={deletePassword}
                    onChange={(e) => setDeletePassword(e.target.value)}
                    placeholder="Konfirmasi kata sandi saat ini"
                    className="w-full px-3 py-2 bg-white border border-red-200 rounded-xl text-neutral-900 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={isDeletingAccount}
                    onClick={handleDeleteAccount}
                    className="w-full py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl font-semibold text-[11px] transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {isDeletingAccount ? 'Menghapus Akun...' : 'Hapus Akun Sekarang'}
                  </button>
                </div>
              )}
            </div>
          )}
          </div>

          {/* Mobile-only Bottom Close Bar */}
          <div className="sm:hidden shrink-0 px-4 py-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-neutral-100 bg-white flex items-center justify-center">
            <button
              type="button"
              onClick={onClose}
              className="w-11 h-11 rounded-full bg-neutral-100 hover:bg-neutral-200 active:scale-95 text-neutral-700 flex items-center justify-center transition-all cursor-pointer"
              aria-label="Tutup"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
