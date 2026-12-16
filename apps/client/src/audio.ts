/**
 * Sound effects, synthesised with the Web Audio API (no audio files).
 * Everything goes through one master gain so sound can be muted at once.
 */
export class Sound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private roll: { src: AudioBufferSourceNode; gain: GainNode; filter: BiquadFilterNode } | null = null;
  private lastClack = 0;
  enabled = true;
  volume = 0.7;

  /** Must be called from a user gesture (browsers block audio until then). */
  unlock() {
    if (!this.ctx) {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      this.ctx = new Ctx();
      this.master = this.ctx.createGain();
      this.master.connect(this.ctx.destination);
      this.noise = this.makeNoise(2);
      this.applyVolume();
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  setEnabled(on: boolean, volume: number) {
    this.enabled = on;
    this.volume = volume;
    this.applyVolume();
  }

  private applyVolume() {
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(this.enabled ? this.volume : 0, this.ctx.currentTime, 0.02);
  }

  private makeNoise(seconds: number): AudioBuffer {
    const ctx = this.ctx!;
    const buf = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
    const data = buf.getChannelData(0);
    // Brown-ish noise: smoother and deeper than white noise.
    let last = 0;
    for (let i = 0; i < data.length; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.04 * white) / 1.04;
      data[i] = last * 3.5;
    }
    return buf;
  }

  private ready() {
    return this.ctx && this.master && this.noise && this.enabled;
  }

  /** Continuous rumble while the ball rolls; call every frame with the ball speed (m/s), or 0 to stop. */
  setRolling(speed: number, onLane: boolean) {
    if (!this.ready()) return;
    const ctx = this.ctx!;
    if (!this.roll && speed > 0.1) {
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 200;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(filter).connect(gain).connect(this.master!);
      src.start();
      this.roll = { src, gain, filter };
    }
    if (this.roll) {
      const level = onLane ? Math.min(1, speed / 7) * 0.9 : 0;
      this.roll.gain.gain.setTargetAtTime(level, ctx.currentTime, 0.05);
      this.roll.filter.frequency.setTargetAtTime(120 + speed * 40, ctx.currentTime, 0.05);
      if (speed <= 0.1) this.stopRolling();
    }
  }

  stopRolling() {
    if (!this.roll || !this.ctx) return;
    const r = this.roll;
    r.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
    r.src.stop(this.ctx.currentTime + 0.5);
    this.roll = null;
  }

  /** A pin hit. `strength` is a contact force; louder for harder hits. */
  clack(strength: number) {
    if (!this.ready()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    if (now - this.lastClack < 0.012) return;
    this.lastClack = now;
    const level = Math.min(1, Math.log10(1 + strength / 40) / 2.2);
    if (level < 0.04) return;
    // Wooden knock: a short noise burst through a resonant band-pass, plus a pitched body.
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 1400 + Math.random() * 1600;
    band.Q.value = 3;
    const g = ctx.createGain();
    g.gain.setValueAtTime(level * 2.2, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    src.connect(band).connect(g).connect(this.master!);
    src.start(now, Math.random());
    src.stop(now + 0.15);
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(520 + Math.random() * 300, now);
    osc.frequency.exponentialRampToValueAtTime(260, now + 0.08);
    const og = ctx.createGain();
    og.gain.setValueAtTime(level * 0.35, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    osc.connect(og).connect(this.master!);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  /** Crowd reaction: bigger for bigger moments. */
  cheer(intensity: number) {
    if (!this.ready()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const dur = 1.2 + intensity * 1.2;
    // Many tiny claps make applause.
    const claps = Math.round(60 * (0.5 + intensity) * dur);
    for (let i = 0; i < claps; i++) {
      const t = now + Math.random() * dur * (0.4 + 0.6 * Math.random());
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      const hp = ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.value = 1200 + Math.random() * 2200;
      hp.Q.value = 1.2;
      const g = ctx.createGain();
      const fade = 1 - (t - now) / dur;
      g.gain.setValueAtTime(0.25 * fade * (0.4 + intensity * 0.6), t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.03);
      src.connect(hp).connect(g).connect(this.master!);
      src.start(t, Math.random() * 1.5);
      src.stop(t + 0.04);
    }
  }

  /** A disappointed low tone (gutter ball). */
  groan() {
    if (!this.ready()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(180, now);
    osc.frequency.exponentialRampToValueAtTime(70, now + 0.7);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 500;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.18, now + 0.05);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.8);
    osc.connect(lp).connect(g).connect(this.master!);
    osc.start(now);
    osc.stop(now + 0.85);
  }

  /** Short UI tick. */
  tick(pitch = 1) {
    if (!this.ready()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.frequency.value = 880 * pitch;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.08, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(g).connect(this.master!);
    osc.start(now);
    osc.stop(now + 0.06);
  }
}

export const sound = new Sound();
