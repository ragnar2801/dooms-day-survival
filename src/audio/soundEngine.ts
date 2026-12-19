import type { ISoundEngine, KitId, WeaponId } from '../types.ts';

type AudioContextCtor = typeof AudioContext;

interface AmbienceNodes {
  droneOscLow: OscillatorNode;
  droneOscSub: OscillatorNode;
  droneFilter: BiquadFilterNode;
  droneGain: GainNode;
  windSource: AudioBufferSourceNode;
  windFilter: BiquadFilterNode;
  windGain: GainNode;
}

/**
 * Pure Web Audio API procedural sound synthesizer for Doomsday Survival.
 * Requires zero external audio assets and degrades gracefully when AudioContext is unavailable.
 */
export class SoundEngine implements ISoundEngine {
  public muted = false;

  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private ambience: AmbienceNodes | null = null;
  private lastPlayed: Record<string, number> = {};

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    if (typeof window === 'undefined') return null;

    const win = window as Window & { webkitAudioContext?: AudioContextCtor };
    const Ctor = window.AudioContext || win.webkitAudioContext;
    if (!Ctor) return null;

    try {
      const ctx = new Ctor();
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -14;
      compressor.knee.value = 18;
      compressor.ratio.value = 6;
      compressor.attack.value = 0.004;
      compressor.release.value = 0.14;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.72;
      master.connect(compressor);
      compressor.connect(ctx.destination);

      this.ctx = ctx;
      this.masterGain = master;
      this.noiseBuffer = this.createNoiseBuffer(ctx, 2.0);
      this.initAmbience(ctx, master);
      return ctx;
    } catch {
      return null;
    }
  }

  private createNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private initAmbience(ctx: AudioContext, destination: AudioNode): void {
    const droneOscLow = ctx.createOscillator();
    droneOscLow.type = 'sawtooth';
    droneOscLow.frequency.value = 55; // A1 moody urban drone

    const droneOscSub = ctx.createOscillator();
    droneOscSub.type = 'triangle';
    droneOscSub.frequency.value = 41.2; // E1 subtle fifth tension

    const droneFilter = ctx.createBiquadFilter();
    droneFilter.type = 'lowpass';
    droneFilter.frequency.value = 110;
    droneFilter.Q.value = 1.6;

    const droneGain = ctx.createGain();
    droneGain.gain.value = 0.0;

    droneOscLow.connect(droneFilter);
    droneOscSub.connect(droneFilter);
    droneFilter.connect(droneGain);
    droneGain.connect(destination);

    droneOscLow.start();
    droneOscSub.start();

    const windSource = ctx.createBufferSource();
    windSource.buffer = this.noiseBuffer;
    windSource.loop = true;

    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 320;
    windFilter.Q.value = 0.9;

    const windGain = ctx.createGain();
    windGain.gain.value = 0.0;

    windSource.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(destination);
    windSource.start();

    this.ambience = {
      droneOscLow,
      droneOscSub,
      droneFilter,
      droneGain,
      windSource,
      windFilter,
      windGain,
    };
  }

  private canPlay(): AudioContext | null {
    if (this.muted) return null;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || ctx.state !== 'running') return null;
    return ctx;
  }

  private throttled(key: string, minGapMs: number): boolean {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const prev = this.lastPlayed[key] ?? 0;
    if (now - prev < minGapMs) return false;
    this.lastPlayed[key] = now;
    return true;
  }

  private spawnNoise(
    ctx: AudioContext,
    startTime: number,
    duration: number,
    filterType: BiquadFilterType,
    freqStart: number,
    freqEnd: number,
    q: number,
    gainPeak: number
  ): void {
    if (!this.noiseBuffer || !this.masterGain) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.Q.value = q;
    filter.frequency.setValueAtTime(Math.max(30, freqStart), startTime);
    filter.frequency.exponentialRampToValueAtTime(Math.max(30, freqEnd), startTime + duration);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(gainPeak, startTime + Math.min(0.008, duration * 0.2));
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    src.start(startTime, Math.random() * 0.6, duration + 0.02);
    src.stop(startTime + duration + 0.03);
  }

  private spawnTone(
    ctx: AudioContext,
    type: OscillatorType,
    startTime: number,
    duration: number,
    freqStart: number,
    freqEnd: number,
    gainPeak: number,
    attack = 0.005
  ): void {
    if (!this.masterGain) return;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freqStart), startTime);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), startTime + duration);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(gainPeak, startTime + Math.min(attack, duration * 0.4));
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(gain);
    gain.connect(this.masterGain);

    osc.start(startTime);
    osc.stop(startTime + duration + 0.03);
  }

  public unlock(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {
        // Browser may still block until next direct gesture.
      });
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (!this.ctx || !this.masterGain) return;
    this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.72, this.ctx.currentTime, 0.03);
  }

  public playGunshot(weapon: WeaponId): void {
    const ctx = this.canPlay();
    if (!ctx) return;
    const t = ctx.currentTime;

    if (weapon === 'bullpup') {
      // Suppressed tactical bullpup punch + tight gas crack + bolt snap
      this.spawnTone(ctx, 'triangle', t, 0.095, 220, 56, 0.42, 0.003);
      this.spawnNoise(ctx, t, 0.075, 'bandpass', 1800, 460, 1.3, 0.36);
      this.spawnNoise(ctx, t + 0.022, 0.035, 'highpass', 3200, 2100, 1.1, 0.14);
      return;
    }

    if (weapon === 'sawlauncher') {
      // Pneumatic launch burst + metallic circular saw ring
      this.spawnNoise(ctx, t, 0.14, 'bandpass', 2600, 720, 1.6, 0.32);
      this.spawnTone(ctx, 'sine', t, 0.24, 1480, 920, 0.19, 0.004);
      this.spawnTone(ctx, 'sawtooth', t, 0.18, 340, 610, 0.12, 0.006);
      this.spawnTone(ctx, 'triangle', t, 0.09, 175, 62, 0.28, 0.003);
      return;
    }

    // Thunderous 12G drum shotgun blast
    this.spawnTone(ctx, 'sine', t, 0.24, 155, 34, 0.62, 0.004);
    this.spawnNoise(ctx, t, 0.28, 'lowpass', 3800, 260, 0.7, 0.56);
    this.spawnNoise(ctx, t, 0.11, 'bandpass', 1200, 320, 0.8, 0.35);
    this.spawnTone(ctx, 'square', t + 0.09, 0.045, 280, 160, 0.07, 0.004);
  }

  public playSawTrapHit(): void {
    const ctx = this.canPlay();
    if (!ctx || !this.throttled('sawTrapHit', 65)) return;
    const t = ctx.currentTime;
    const jitter = 0.88 + Math.random() * 0.24;

    // Grinding metallic buzz + flying spark hiss
    this.spawnTone(ctx, 'sawtooth', t, 0.13, 210 * jitter, 145 * jitter, 0.19, 0.005);
    this.spawnTone(ctx, 'square', t, 0.1, 640 * jitter, 420 * jitter, 0.075, 0.004);
    this.spawnNoise(ctx, t, 0.12, 'highpass', 2400 * jitter, 1400, 1.8, 0.19);
  }

  public playPrintComplete(): void {
    const ctx = this.canPlay();
    if (!ctx) return;
    const t = ctx.currentTime;

    // Futuristic 3D-printer dual-step completion chime + stepper-motor lock
    this.spawnTone(ctx, 'sine', t, 0.14, 523.25, 523.25, 0.19, 0.008); // C5
    this.spawnTone(ctx, 'triangle', t + 0.075, 0.18, 659.25, 659.25, 0.18, 0.008); // E5
    this.spawnTone(ctx, 'sine', t + 0.15, 0.34, 1046.5, 1046.5, 0.21, 0.01); // C6
    this.spawnTone(ctx, 'sine', t + 0.15, 0.28, 783.99, 783.99, 0.12, 0.01); // G5
  }

  public playDeployKit(kit: KitId): void {
    const ctx = this.canPlay();
    if (!ctx) return;
    const t = ctx.currentTime;

    if (kit === 'barricade') {
      // Hydraulic steel clamp slam
      this.spawnTone(ctx, 'triangle', t, 0.16, 130, 42, 0.44, 0.003);
      this.spawnNoise(ctx, t, 0.11, 'bandpass', 780, 260, 1.2, 0.32);
      this.spawnTone(ctx, 'square', t + 0.06, 0.07, 460, 220, 0.14, 0.004);
      return;
    }

    if (kit === 'sawtrap') {
      // Bolted steel plate drop + brief saw spin-up
      this.spawnTone(ctx, 'triangle', t, 0.12, 160, 58, 0.34, 0.003);
      this.spawnTone(ctx, 'sawtooth', t + 0.04, 0.22, 190, 520, 0.13, 0.02);
      this.spawnNoise(ctx, t + 0.04, 0.18, 'bandpass', 1500, 3200, 2.0, 0.12);
      return;
    }

    // Spider-clamp turret servo chirp + leg snap + optical sensor ping
    this.spawnTone(ctx, 'sawtooth', t, 0.08, 420, 760, 0.12, 0.008);
    this.spawnTone(ctx, 'triangle', t + 0.065, 0.09, 240, 88, 0.28, 0.003);
    this.spawnTone(ctx, 'sine', t + 0.13, 0.16, 880, 1174.66, 0.16, 0.008);
  }

  public playWinchZip(): void {
    const ctx = this.canPlay();
    if (!ctx) return;
    const t = ctx.currentTime;

    // Electric winch motor whine + cable zip hiss
    this.spawnTone(ctx, 'sawtooth', t, 0.42, 260, 740, 0.13, 0.03);
    this.spawnTone(ctx, 'triangle', t, 0.42, 130, 370, 0.14, 0.03);
    this.spawnNoise(ctx, t, 0.4, 'bandpass', 900, 2400, 2.4, 0.13);
    this.spawnTone(ctx, 'triangle', t + 0.4, 0.075, 190, 72, 0.22, 0.004);
  }

  public playTurretFire(): void {
    const ctx = this.canPlay();
    if (!ctx || !this.throttled('turretFire', 55)) return;
    const t = ctx.currentTime;
    const jitter = 0.94 + Math.random() * 0.12;

    // Compact SMG burst pop + subtle servo micro-whir
    this.spawnTone(ctx, 'triangle', t, 0.06, 260 * jitter, 78 * jitter, 0.21, 0.002);
    this.spawnNoise(ctx, t, 0.055, 'bandpass', 1750 * jitter, 620, 1.5, 0.21);
    this.spawnTone(ctx, 'sine', t, 0.03, 980 * jitter, 820 * jitter, 0.045, 0.002);
  }

  public playBreachAlarm(): void {
    const ctx = this.canPlay();
    if (!ctx || !this.throttled('breachAlarm', 900)) return;
    const t = ctx.currentTime;

    // Double-pulse industrial breach klaxon
    this.spawnTone(ctx, 'sawtooth', t, 0.18, 620, 440, 0.22, 0.012);
    this.spawnTone(ctx, 'square', t, 0.18, 310, 220, 0.12, 0.012);
    this.spawnTone(ctx, 'sawtooth', t + 0.24, 0.2, 620, 420, 0.24, 0.012);
    this.spawnTone(ctx, 'square', t + 0.24, 0.2, 310, 210, 0.13, 0.012);
  }

  public playZombieHit(): void {
    const ctx = this.canPlay();
    if (!ctx || !this.throttled('zombieHit', 40)) return;
    const t = ctx.currentTime;
    const jitter = 0.85 + Math.random() * 0.3;

    // Wet impact thud
    this.spawnTone(ctx, 'sine', t, 0.09, 145 * jitter, 46, 0.26, 0.003);
    this.spawnNoise(ctx, t, 0.075, 'lowpass', 950 * jitter, 240, 1.1, 0.2);
  }

  public playPlayerHurt(): void {
    const ctx = this.canPlay();
    if (!ctx || !this.throttled('playerHurt', 160)) return;
    const t = ctx.currentTime;

    // Heavy low chest thump + gritty jolt
    this.spawnTone(ctx, 'sine', t, 0.22, 128, 36, 0.52, 0.004);
    this.spawnNoise(ctx, t, 0.16, 'lowpass', 620, 140, 0.9, 0.26);
  }

  public playWaveHorn(isSiege: boolean): void {
    const ctx = this.canPlay();
    if (!ctx) return;
    const t = ctx.currentTime;

    if (isSiege) {
      // Ominous low brassy war horn (minor fifth)
      const dur = 1.45;
      this.spawnTone(ctx, 'sawtooth', t, dur, 73.42, 69.3, 0.24, 0.14); // D2 bend
      this.spawnTone(ctx, 'sawtooth', t, dur, 110.0, 103.83, 0.18, 0.16); // A2 bend
      this.spawnTone(ctx, 'triangle', t, dur, 146.83, 138.59, 0.11, 0.18);
      this.spawnNoise(ctx, t, dur * 0.7, 'bandpass', 420, 260, 2.2, 0.08);
      return;
    }

    // Resolute prep-phase all-clear horn chord
    const dur = 0.95;
    this.spawnTone(ctx, 'triangle', t, dur, 146.83, 146.83, 0.18, 0.06); // D3
    this.spawnTone(ctx, 'triangle', t + 0.08, dur - 0.08, 220.0, 220.0, 0.16, 0.08); // A3
    this.spawnTone(ctx, 'sine', t + 0.16, dur - 0.16, 293.66, 293.66, 0.15, 0.08); // D4
  }

  public updateAmbience(isSiege: boolean, intensity: number): void {
    if (!this.ambience || !this.ctx) return;
    const clamped = Math.max(0, Math.min(1, intensity));
    const t = this.ctx.currentTime;

    if (this.muted || this.ctx.state !== 'running') {
      this.ambience.droneGain.gain.setTargetAtTime(0, t, 0.12);
      this.ambience.windGain.gain.setTargetAtTime(0, t, 0.12);
      return;
    }

    const targetDrone = isSiege ? 0.065 + clamped * 0.065 : 0.024 + clamped * 0.015;
    const targetCutoff = isSiege ? 135 + clamped * 165 : 88 + clamped * 35;
    const targetFreq = isSiege ? 55 + clamped * 4.5 : 49;
    const targetWind = isSiege ? 0.032 + clamped * 0.024 : 0.018;

    this.ambience.droneGain.gain.setTargetAtTime(targetDrone, t, 0.25);
    this.ambience.droneFilter.frequency.setTargetAtTime(targetCutoff, t, 0.25);
    this.ambience.droneOscLow.frequency.setTargetAtTime(targetFreq, t, 0.35);
    this.ambience.windGain.gain.setTargetAtTime(targetWind, t, 0.3);
  }
}
