export const WORKSTATION_CHAT_LABEL_KEY = 'labryo_workstation_chat_label_v1';
export const LAN_CHAT_LAST_SEEN_KEY = 'labryo_lan_chat_last_seen_ts_v1';

export interface QuickLabPing {
  id: string;
  label: string;
  text: string;
  urgent?: boolean;
}

export const QUICK_LAB_PINGS: QuickLabPing[] = [
  {
    id: 'patient_waiting',
    label: '⚡ المريض ينتظر',
    text: 'المريض ينتظر النتيجة في الاستقبال — يرجى الاستعجال',
    urgent: true,
  },
  {
    id: 'recollect_sample',
    label: '🧪 إعادة سحب',
    text: 'يرجى طلب إعادة سحب العينة من المريض',
    urgent: true,
  },
  {
    id: 'remaining_payment',
    label: '💰 متبقٍّ مالي',
    text: 'تنبيه للاستقبال: يوجد مبلغ متبقٍّ يرجى استيفاؤه قبل التسليم',
  },
  {
    id: 'call_reception',
    label: '📞 تواصل للاستقبال',
    text: 'يرجى التواصل مع الاستقبال أو الحضور للحظة',
  },
];

export function loadWorkstationChatLabel(): string {
  if (typeof window === 'undefined') return '';
  try {
    return (window.localStorage.getItem(WORKSTATION_CHAT_LABEL_KEY) || '').trim().slice(0, 48);
  } catch {
    return '';
  }
}

export function saveWorkstationChatLabel(label: string): void {
  if (typeof window === 'undefined') return;
  try {
    const clean = label.trim().slice(0, 48);
    if (clean) {
      window.localStorage.setItem(WORKSTATION_CHAT_LABEL_KEY, clean);
    } else {
      window.localStorage.removeItem(WORKSTATION_CHAT_LABEL_KEY);
    }
  } catch {}
}

export function loadChatLastSeenTs(): number {
  if (typeof window === 'undefined') return 0;
  try {
    const v = Number(window.localStorage.getItem(LAN_CHAT_LAST_SEEN_KEY) || 0);
    return Number.isFinite(v) && v > 0 ? v : 0;
  } catch {
    return 0;
  }
}

export function saveChatLastSeenTs(ts: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LAN_CHAT_LAST_SEEN_KEY, String(Math.trunc(ts)));
  } catch {}
}

export function playSoftChatPing(urgent = false): void {
  if (typeof window === 'undefined') return;
  const Ctor = (window as any).AudioContext || (window as any).webkitAudioContext;
  if (!Ctor) return;
  try {
    const ctx = new Ctor();
    if (ctx.state === 'suspended') {
      void ctx.close().catch(() => {});
      return;
    }
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = urgent ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(urgent ? 784 : 659.25, now);
    osc.frequency.setValueAtTime(urgent ? 1046.5 : 880, now + 0.08);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.08, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.24);
    setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 320);
  } catch {}
}
