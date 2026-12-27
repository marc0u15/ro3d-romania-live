/**
 * Procedural Action-Only Spatial Audio Synthesizer (Web Audio API, zero external MP3s).
 *
 * Design rules:
 *  - Unlocks cleanly on first user gesture (pointerdown / keydown).
 *  - ZERO hover sounds (prevents ear fatigue).
 *  - Subtle, warm editorial acoustic character (aerodynamic pink noise, muted wood/marimba tap,
 *    warm harmonic fifth swell on 3D city transitions, optional quiet ambient wind bed OFF by default).
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private pinkNoiseBuffer: AudioBuffer | null = null;

  private ambientGain: GainNode | null = null;
  private ambientNodes: AudioNode[] = [];
  private ambientRunning = false;

  private muted = false;
  private volume = 0.65;
  private sfxEnabled = true;
  private ambientEnabled = false;
  private disposed = false;

  private readonly onUnlockBound: () => void;

  constructor() {
    this.onUnlockBound = this.handleFirstGesture.bind(this);
    window.addEventListener('pointerdown', this.onUnlockBound, { passive: true });
    window.addEventListener('keydown', this.onUnlockBound, { passive: true });
  }

  private handleFirstGesture(): void {
    if (this.disposed) return;
    this.ensureContext();
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {
        // Ignore browser autoplay policy rejections
      });
    }
    if (this.ambientEnabled && !this.ambientRunning) {
      this.startAmbientBed();
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.disposed) return null;
    if (this.ctx) return this.ctx;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    try {
      const ctx = new AudioCtx();
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : this.volume;
      master.connect(ctx.destination);

      this.ctx = ctx;
      this.masterGain = master;
      this.pinkNoiseBuffer = this.createPinkNoiseBuffer(ctx, 3.0);
      return ctx;
    } catch {
      return null;
    }
  }

  private createPinkNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);

    // Paul Kellet pink-noise filter
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;

    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.045;
      b6 = white * 0.115926;
    }
    return buffer;
  }

  private canPlaySfx(): boolean {
    if (this.disposed || this.muted || !this.sfxEnabled || this.volume <= 0.001) {
      return false;
    }
    const ctx = this.ensureContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    return ctx.state === 'running';
  }

  private syncMasterGain(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const target = this.muted ? 0 : this.volume;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setTargetAtTime(target, now, 0.04);
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.syncMasterGain();
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setVolume(volume01: number): void {
    this.volume = Math.max(0, Math.min(1, volume01));
    this.syncMasterGain();
  }

  public setSfxEnabled(enabled: boolean): void {
    this.sfxEnabled = enabled;
  }

  public setAmbientEnabled(enabled: boolean): void {
    this.ambientEnabled = enabled;
    if (enabled) {
      this.ensureContext();
      if (this.ctx && this.ctx.state === 'running') {
        this.startAmbientBed();
      }
    } else {
      this.stopAmbientBed();
    }
  }

  /** Soft muted wood / marimba tap when clicking a city beacon or HUD control */
  public playSelectTap(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.masterGain) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const harm = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(340, now + 0.065);

    harm.type = 'sine';
    harm.frequency.setValueAtTime(1040, now);
    harm.frequency.exponentialRampToValueAtTime(680, now + 0.045);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1650, now);
    filter.frequency.exponentialRampToValueAtTime(620, now + 0.08);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.16, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);

    const harmGain = ctx.createGain();
    harmGain.gain.value = 0.28;

    osc.connect(filter);
    harm.connect(harmGain);
    harmGain.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    osc.start(now);
    harm.start(now);
    osc.stop(now + 0.11);
    harm.stop(now + 0.09);
  }

  /** Soft filtered pink-noise aerodynamic swoop when flying into a city */
  public playFlyInWhoosh(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.masterGain || !this.pinkNoiseBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.pinkNoiseBuffer;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.setValueAtTime(1.4, now);
    filter.frequency.setValueAtTime(160, now);
    filter.frequency.exponentialRampToValueAtTime(680, now + 0.34);
    filter.frequency.exponentialRampToValueAtTime(210, now + 0.78);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.22, now + 0.2);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.82);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    src.start(now);
    src.stop(now + 0.86);
  }

  /** Lighter reverse airy whoosh on ESC / Reset Overview / Back to România */
  public playZoomOutSwoop(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.masterGain || !this.pinkNoiseBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.pinkNoiseBuffer;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.setValueAtTime(1.2, now);
    filter.frequency.setValueAtTime(620, now);
    filter.frequency.exponentialRampToValueAtTime(185, now + 0.52);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.15, now + 0.12);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.56);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    src.start(now);
    src.stop(now + 0.6);
  }

  /** Warm harmonic low swell + delicate chime when entering 3D București / Sector 6 */
  public playCityEnterSwell(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.masterGain) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    // 1. Soft airy swoop underlay
    this.playFlyInWhoosh();

    // 2. Warm low harmonic fifth (D3 + A3)
    const padNotes = [146.83, 220.0];
    for (const freq of padNotes) {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(480, now);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.085, now + 0.36);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.35);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);

      osc.start(now);
      osc.stop(now + 1.4);
    }

    // 3. Delicate glass chime arrival (A4 -> D5)
    const chimeNotes = [
      { freq: 440.0, delay: 0.24 },
      { freq: 587.33, delay: 0.36 },
    ];
    for (const n of chimeNotes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.freq, now + n.delay);

      gain.gain.setValueAtTime(0.0001, now + n.delay);
      gain.gain.linearRampToValueAtTime(0.055, now + n.delay + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.delay + 0.72);

      osc.connect(gain);
      gain.connect(this.masterGain);

      osc.start(now + n.delay);
      osc.stop(now + n.delay + 0.78);
    }
  }

  /** Optional subtle mountain wind / nocturnal harmonic bed (OFF by default) */
  private startAmbientBed(): void {
    if (this.ambientRunning || !this.ctx || !this.masterGain || !this.pinkNoiseBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const ambGain = ctx.createGain();
    ambGain.gain.setValueAtTime(0.0001, now);
    ambGain.gain.linearRampToValueAtTime(0.09, now + 1.1);
    ambGain.connect(this.masterGain);

    // Gentle filtered mountain wind
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = this.pinkNoiseBuffer;
    windSrc.loop = true;

    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.setValueAtTime(240, now);
    windFilter.Q.setValueAtTime(0.9, now);

    // Slow LFO modulating wind sweep
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(0.09, now);
    lfoGain.gain.setValueAtTime(85, now);
    lfo.connect(lfoGain);
    lfoGain.connect(windFilter.frequency);

    windSrc.connect(windFilter);
    windFilter.connect(ambGain);

    // Subtle warm nocturnal harmonic hum (D2 = 73.42 Hz)
    const humOsc = ctx.createOscillator();
    const humGain = ctx.createGain();
    humOsc.type = 'sine';
    humOsc.frequency.setValueAtTime(73.42, now);
    humGain.gain.setValueAtTime(0.18, now);
    humOsc.connect(humGain);
    humGain.connect(ambGain);

    windSrc.start(now);
    lfo.start(now);
    humOsc.start(now);

    this.ambientGain = ambGain;
    this.ambientNodes = [windSrc, lfo, humOsc, windFilter, lfoGain, humGain, ambGain];
    this.ambientRunning = true;
  }

  private stopAmbientBed(): void {
    if (!this.ambientRunning || !this.ctx || !this.ambientGain) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const gain = this.ambientGain;
    const nodes = this.ambientNodes;

    this.ambientRunning = false;
    this.ambientGain = null;
    this.ambientNodes = [];

    gain.gain.cancelScheduledValues(now);
    gain.gain.setTargetAtTime(0.0001, now, 0.14);

    window.setTimeout(() => {
      for (const n of nodes) {
        try {
          if ('stop' in n && typeof (n as AudioScheduledSourceNode).stop === 'function') {
            (n as AudioScheduledSourceNode).stop();
          }
          n.disconnect();
        } catch {
          // Already stopped/disconnected
        }
      }
    }, 650);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    window.removeEventListener('pointerdown', this.onUnlockBound);
    window.removeEventListener('keydown', this.onUnlockBound);
    this.stopAmbientBed();
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
      this.masterGain = null;
    }
  }
}
