let sharedAudioCtx: AudioContext | null = null;
let unlockListenersAttached = false;

function getAudioContextConstructor(): (new () => AudioContext) | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    AudioContext?: new () => AudioContext;
    webkitAudioContext?: new () => AudioContext;
  };
  return win.AudioContext || win.webkitAudioContext || null;
}

function getOrCreateAudioContext(): AudioContext | null {
  const Ctor = getAudioContextConstructor();
  if (!Ctor) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new Ctor();
  }
  return sharedAudioCtx;
}

export function initChatSoundUnlock(): () => void {
  if (typeof window === 'undefined' || unlockListenersAttached) {
    return () => {};
  }
  unlockListenersAttached = true;

  const unlock = () => {
    try {
      const ctx = getOrCreateAudioContext();
      if (ctx && ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      if (ctx && ctx.state === 'running') {
        cleanup();
      }
    } catch {
      // Ignore autoplay errors before user gesture
    }
  };

  const cleanup = () => {
    window.removeEventListener('pointerdown', unlock, true);
    window.removeEventListener('touchstart', unlock, true);
    window.removeEventListener('keydown', unlock, true);
    unlockListenersAttached = false;
  };

  window.addEventListener('pointerdown', unlock, { capture: true, passive: true });
  window.addEventListener('touchstart', unlock, { capture: true, passive: true });
  window.addEventListener('keydown', unlock, { capture: true, passive: true });

  return cleanup;
}

/**
 * Plays a soft, crisp "glassy bubble pop" chime:
 * - Warm upward sine sweep (bubble pop)
 * - Subtle high crystal harmonics (slight glass tap)
 */
export async function playGlassyBubblePopSound(): Promise<void> {
  try {
    const ctx = getOrCreateAudioContext();
    if (!ctx) return;

    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    if (ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.85, now);
    master.connect(ctx.destination);

    // 1. Bubble pop body (smooth upward pitch sweep)
    const popOsc = ctx.createOscillator();
    const popGain = ctx.createGain();
    popOsc.type = 'sine';
    popOsc.frequency.setValueAtTime(440, now);
    popOsc.frequency.exponentialRampToValueAtTime(960, now + 0.068);

    popGain.gain.setValueAtTime(0.0001, now);
    popGain.gain.linearRampToValueAtTime(0.15, now + 0.006);
    popGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);

    popOsc.connect(popGain);
    popGain.connect(master);
    popOsc.start(now);
    popOsc.stop(now + 0.11);

    // 2. Slight glass tap primary resonance
    const tapOsc = ctx.createOscillator();
    const tapGain = ctx.createGain();
    const tapStart = now + 0.012;
    tapOsc.type = 'sine';
    tapOsc.frequency.setValueAtTime(1720, tapStart);

    tapGain.gain.setValueAtTime(0.0001, tapStart);
    tapGain.gain.linearRampToValueAtTime(0.075, tapStart + 0.004);
    tapGain.gain.exponentialRampToValueAtTime(0.0001, tapStart + 0.185);

    tapOsc.connect(tapGain);
    tapGain.connect(master);
    tapOsc.start(tapStart);
    tapOsc.stop(tapStart + 0.2);

    // 3. Subtle glass overtone shimmer
    const shimmerOsc = ctx.createOscillator();
    const shimmerGain = ctx.createGain();
    const shimmerStart = now + 0.014;
    shimmerOsc.type = 'sine';
    shimmerOsc.frequency.setValueAtTime(2750, shimmerStart);

    shimmerGain.gain.setValueAtTime(0.0001, shimmerStart);
    shimmerGain.gain.linearRampToValueAtTime(0.025, shimmerStart + 0.003);
    shimmerGain.gain.exponentialRampToValueAtTime(0.0001, shimmerStart + 0.115);

    shimmerOsc.connect(shimmerGain);
    shimmerGain.connect(master);
    shimmerOsc.start(shimmerStart);
    shimmerOsc.stop(shimmerStart + 0.13);
  } catch {
    // Gracefully ignore if browser blocks audio before first interaction
  }
}

interface ChatToastTemplate {
  title: string;
  message: string;
}

const CHAT_NOTIFICATION_TEMPLATES: ChatToastTemplate[] = [
  {
    title: 'Ada chat masuk',
    message: 'Siapa tahu ini awal dari deal manis hari ini.',
  },
  {
    title: 'Pesan baru mendarat',
    message: '{pengirim} baru saja mengirim pesan. Jangan biarkan menunggu terlalu lama.',
  },
  {
    title: 'Ada yang menyapa di chat',
    message: 'Intip sebentar, siapa tahu cocok dan langsung lanjut.',
  },
  {
    title: 'Obrolan baru',
    message: '{pengirim} meninggalkan pesan. Mungkin barang yang dicari berjodoh di sini.',
  },
  {
    title: 'Balasan baru masuk',
    message: 'Cek dulu sebelum obrolannya keburu tenggelam.',
  },
  {
    title: 'Pesan belum terbaca',
    message: 'Balas santai saja dulu, biar tidak saling tunggu.',
  },
  {
    title: 'Ada yang bertanya di chat',
    message: 'Kadang dari sekadar tanya kondisi, ujungnya langsung deal.',
  },
  {
    title: 'Halo, ada pesan baru',
    message: 'Tenang, bukan tagihan—ini pesan dari {pengirim}.',
  },
  {
    title: 'Chat baru mampir',
    message: 'Barangkali mau diskusi harga atau sudah siap kirim alamat.',
  },
  {
    title: 'Satu pesan baru menunggu',
    message: 'Mumpung masih hangat, balas sekarang biar obrolannya lancar.',
  },
  {
    title: 'Tok-tok, ada pesan',
    message: '{pengirim} baru saja menulis sesuatu di ruang chat.',
  },
  {
    title: 'Ada kabar di kotak masuk',
    message: 'Transaksi yang bagus biasanya dimulai dari satu balasan cepat.',
  },
  {
    title: 'Pesan masuk dari {pengirim}',
    message: 'Semoga obrolannya mulus sampai sepakat.',
  },
  {
    title: 'Obrolan berlanjut',
    message: '{pengirim} membalas pesanmu. Tinggal selangkah lagi menuju deal?',
  },
  {
    title: 'Jangan sampai terlewat',
    message: 'Ada pesan baru di chat. Respons cepat sering kali jadi penentu.',
  },
  {
    title: 'Sapaan baru di chat',
    message: '{pengirim} baru mengirim kabar. Luangkan waktu sebentar untuk cek.',
  },
  {
    title: 'Pesan baru diterima',
    message: 'Balas selagi sempat, biar sama-sama enak dan jelas.',
  },
  {
    title: 'Ada pembaruan di chat',
    message: 'Pesan baru dari {pengirim}. Siapa tahu penawarannya pas.',
  },
  {
    title: 'Kotak masuk memanggil',
    message: '{pengirim} mengirim pesan baru. Klik di sini untuk langsung membaca.',
  },
  {
    title: 'Chat baru, peluang baru',
    message: 'Entah tanya detail atau siap transaksi, {pengirim} sedang menunggu balasanmu.',
  },
];

let lastTemplateIdx = -1;

export function getRandomChatToastCopy(senderName?: string): ChatToastTemplate {
  const cleanSender = (senderName || '').trim() || 'Pengguna AROOS';
  let idx = Math.floor(Math.random() * CHAT_NOTIFICATION_TEMPLATES.length);
  if (CHAT_NOTIFICATION_TEMPLATES.length > 1 && idx === lastTemplateIdx) {
    idx = (idx + 1 + Math.floor(Math.random() * (CHAT_NOTIFICATION_TEMPLATES.length - 1))) % CHAT_NOTIFICATION_TEMPLATES.length;
  }
  lastTemplateIdx = idx;
  const tpl = CHAT_NOTIFICATION_TEMPLATES[idx];
  return {
    title: tpl.title.replace(/\{pengirim\}/g, cleanSender),
    message: tpl.message.replace(/\{pengirim\}/g, cleanSender),
  };
}
