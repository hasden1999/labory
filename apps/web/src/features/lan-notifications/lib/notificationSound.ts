export type ChimeKind = 'normal' | 'success' | 'urgent' | 'chat';

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = (window as any).AudioContext || (window as any).webkitAudioContext;
  if (!Ctor) return null;
  try {
    if (!sharedAudioCtx) {
      sharedAudioCtx = new Ctor();
    }
    if (sharedAudioCtx && sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

/**
 * Generates a gentle, offline Web Audio API chime with zero external audio files.
 */
export function playNotificationChime(kind: ChimeKind = 'normal'): void {
  const ctx = getAudioContext();
  if (!ctx || ctx.state === 'suspended') return;

  try {
    const now = ctx.currentTime;
    const notes: Array<{ freq: number; start: number; dur: number; gain: number }> =
      kind === 'urgent'
        ? [
            { freq: 880, start: 0, dur: 0.14, gain: 0.13 },
            { freq: 1175, start: 0.15, dur: 0.14, gain: 0.14 },
            { freq: 880, start: 0.31, dur: 0.18, gain: 0.12 },
          ]
        : kind === 'success'
          ? [
              { freq: 587.33, start: 0, dur: 0.11, gain: 0.09 },
              { freq: 880, start: 0.11, dur: 0.18, gain: 0.1 },
            ]
          : kind === 'chat'
            ? [
                { freq: 659.25, start: 0, dur: 0.09, gain: 0.08 },
                { freq: 783.99, start: 0.09, dur: 0.13, gain: 0.08 },
              ]
            : [
                { freq: 523.25, start: 0, dur: 0.1, gain: 0.08 },
                { freq: 659.25, start: 0.1, dur: 0.14, gain: 0.08 },
              ];

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = kind === 'urgent' ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(note.freq, now + note.start);
      gain.gain.setValueAtTime(0.0001, now + note.start);
      gain.gain.exponentialRampToValueAtTime(note.gain, now + note.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + note.start + note.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + note.start);
      osc.stop(now + note.start + note.dur + 0.02);
    }
  } catch {}
}
