import { MapId, ZoneId } from '../types/game';

export type SfxKind =
  | 'swing'
  | 'arrow'
  | 'magic'
  | 'hit'
  | 'crit'
  | 'thunder'
  | 'meteor'
  | 'heal'
  | 'coin'
  | 'mine'
  | 'craft'
  | 'levelUp'
  | 'levelUpRemote'
  | 'bossWarn'
  | 'portal'
  | 'dropLegendary'
  | 'dropMythic';

/**
 * 零外部音檔的 Web Audio 奇幻音效與多地圖 BGM 合成引擎：
 * - 自動於玩家首次點擊／按鍵解鎖 AudioContext
 * - 支援 4 套情境配樂：晨光鎮溫暖旋律、微風荒野輕快旋律、霜風雪原冰雪水晶旋律、熔岩深淵緊張史詩旋律
 */
export class AudioSystem {
  private ctx: AudioContext | null = null;
  private muted = false;
  private currentZone: ZoneId = 'town';
  private currentMapId: MapId = 'dawn_town';
  private bgmTimer: number | null = null;
  private bgmStep = 0;

  isMuted(): boolean {
    return this.muted;
  }

  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    this.ctx = new Ctor();
    this.startBgmLoop();
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (!this.muted) {
      this.unlock();
    }
    return this.muted;
  }

  setZone(zone: ZoneId): void {
    if (this.currentZone !== zone) {
      this.currentZone = zone;
      this.bgmStep = 0;
    }
  }

  setMap(mapId: MapId): void {
    if (this.currentMapId !== mapId) {
      this.currentMapId = mapId;
      this.bgmStep = 0;
    }
  }

  private playTone(
    freq: number,
    durationSec: number,
    type: OscillatorType,
    volume: number,
    endFreq?: number,
    delaySec = 0,
  ): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime + delaySec;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + durationSec);
    }

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + Math.min(0.02, durationSec * 0.25));
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }

  private playNoise(durationSec: number, volume: number, highpassHz = 600): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const len = Math.floor(this.ctx.sampleRate * durationSec);
    const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = highpassHz;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(volume, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, this.ctx.currentTime + durationSec);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.start();
  }

  playSfx(kind: SfxKind): void {
    this.unlock();
    if (this.muted || !this.ctx) return;

    switch (kind) {
      case 'swing':
        this.playNoise(0.09, 0.08, 1200);
        this.playTone(320, 0.09, 'triangle', 0.08, 140);
        break;
      case 'arrow':
        this.playNoise(0.07, 0.07, 1800);
        this.playTone(680, 0.08, 'sine', 0.06, 260);
        break;
      case 'magic':
        this.playTone(520, 0.16, 'sine', 0.09, 880);
        this.playTone(780, 0.14, 'triangle', 0.05, 1180, 0.04);
        break;
      case 'hit':
        this.playTone(170, 0.08, 'square', 0.07, 72);
        this.playNoise(0.05, 0.05, 500);
        break;
      case 'crit':
        this.playTone(260, 0.12, 'sawtooth', 0.1, 95);
        this.playTone(660, 0.14, 'triangle', 0.09, 990, 0.02);
        break;
      case 'thunder':
        this.playNoise(0.22, 0.12, 900);
        this.playTone(460, 0.18, 'sawtooth', 0.08, 110);
        break;
      case 'meteor':
        this.playNoise(0.38, 0.16, 180);
        this.playTone(130, 0.36, 'sawtooth', 0.13, 45);
        break;
      case 'heal':
        this.playTone(523.25, 0.14, 'sine', 0.08, undefined, 0);
        this.playTone(659.25, 0.16, 'sine', 0.08, undefined, 0.08);
        this.playTone(783.99, 0.22, 'sine', 0.09, undefined, 0.16);
        break;
      case 'coin':
        this.playTone(987.77, 0.09, 'sine', 0.07, undefined, 0);
        this.playTone(1318.5, 0.14, 'sine', 0.07, undefined, 0.06);
        break;
      case 'mine':
        this.playTone(740, 0.08, 'triangle', 0.09, 440);
        this.playNoise(0.06, 0.06, 1600);
        break;
      case 'craft':
        this.playTone(440, 0.12, 'triangle', 0.1, 220, 0);
        this.playTone(880, 0.2, 'sine', 0.09, 660, 0.1);
        break;
      case 'levelUp':
        // 壯闊聖光大調琶音＋高音鐘聲餘韻
        this.playTone(261.63, 0.55, 'triangle', 0.08, undefined, 0);
        this.playTone(523.25, 0.18, 'triangle', 0.11, undefined, 0);
        this.playTone(659.25, 0.18, 'triangle', 0.11, undefined, 0.08);
        this.playTone(783.99, 0.2, 'triangle', 0.12, undefined, 0.16);
        this.playTone(1046.5, 0.42, 'sine', 0.13, undefined, 0.24);
        this.playTone(1318.5, 0.48, 'sine', 0.1, undefined, 0.3);
        this.playTone(1567.98, 0.65, 'sine', 0.09, 1567.98, 0.36);
        break;
      case 'levelUpRemote':
        // 同圖朋友升級：柔和低音量聖光鐘聲提示
        this.playTone(659.25, 0.16, 'sine', 0.045, undefined, 0);
        this.playTone(1046.5, 0.28, 'sine', 0.05, undefined, 0.09);
        this.playTone(1318.5, 0.36, 'sine', 0.04, undefined, 0.18);
        break;
      case 'bossWarn':
        this.playTone(165, 0.25, 'sawtooth', 0.11, 110, 0);
        this.playTone(146, 0.3, 'sawtooth', 0.11, 92, 0.2);
        break;
      case 'portal':
        this.playTone(392, 0.24, 'sine', 0.09, 987.77, 0);
        this.playTone(587.33, 0.28, 'triangle', 0.08, 1318.5, 0.07);
        break;
      case 'dropLegendary':
        this.playTone(1046.5, 0.14, 'sine', 0.1, undefined, 0);
        this.playTone(1318.5, 0.16, 'sine', 0.1, undefined, 0.07);
        this.playTone(1567.98, 0.28, 'triangle', 0.11, undefined, 0.14);
        break;
      case 'dropMythic':
        this.playTone(220.0, 0.45, 'sawtooth', 0.09, 440, 0);
        this.playTone(523.25, 0.22, 'triangle', 0.11, undefined, 0.06);
        this.playTone(659.25, 0.24, 'triangle', 0.11, undefined, 0.14);
        this.playTone(1046.5, 0.36, 'sine', 0.13, undefined, 0.22);
        this.playTone(1318.5, 0.42, 'sine', 0.12, undefined, 0.32);
        break;
    }
  }

  private startBgmLoop(): void {
    if (this.bgmTimer !== null) return;
    // 晨光鎮：悠揚溫暖五聲音階
    const townMelody = [523.25, 659.25, 783.99, 659.25, 587.33, 659.25, 523.25, 392.0];
    const townBass = [261.63, 196.0, 220.0, 174.61];

    // 微風荒野：輕快冒險旋律
    const wildMelody = [440.0, 523.25, 587.33, 659.25, 587.33, 523.25, 493.88, 392.0];
    const wildBass = [220.0, 174.61, 196.0, 164.81];

    // 霜風雪原：空靈清澈冰雪水晶旋律（D 小調高音鐘琴感）
    const frostMelody = [587.33, 880.0, 783.99, 698.46, 659.25, 880.0, 698.46, 523.25];
    const frostBass = [293.66, 220.0, 233.08, 261.63];

    // 熔岩深淵：低沉緊張史詩戰鼓旋律（E 弗里吉亞音階）
    const abyssMelody = [329.63, 349.23, 392.0, 493.88, 440.0, 392.0, 349.23, 329.63];
    const abyssBass = [164.81, 146.83, 130.81, 123.47];

    // 無盡魔塔：緊湊神祕試煉戰曲（A 和聲小調）
    const towerMelody = [440.0, 523.25, 659.25, 830.61, 659.25, 587.33, 523.25, 415.3];
    const towerBass = [220.0, 207.65, 196.0, 174.61];

    this.bgmTimer = window.setInterval(() => {
      if (this.muted || !this.ctx || this.ctx.state !== 'running') return;

      if (this.currentMapId === 'endless_tower') {
        const note = towerMelody[this.bgmStep % towerMelody.length];
        this.playTone(note, 0.24, 'triangle', 0.028);
        const b = towerBass[this.bgmStep % towerBass.length];
        this.playTone(b, 0.28, 'sawtooth', 0.02);
      } else if (this.currentMapId === 'frost_plains') {
        const note = frostMelody[this.bgmStep % frostMelody.length];
        this.playTone(note, 0.45, 'sine', 0.026);
        if (this.bgmStep % 2 === 0) {
          const b = frostBass[Math.floor(this.bgmStep / 2) % frostBass.length];
          this.playTone(b, 0.58, 'triangle', 0.02);
        }
      } else if (this.currentMapId === 'molten_abyss') {
        const note = abyssMelody[this.bgmStep % abyssMelody.length];
        this.playTone(note, 0.25, 'sawtooth', 0.022);
        const b = abyssBass[this.bgmStep % abyssBass.length];
        this.playTone(b, 0.32, 'triangle', 0.028);
      } else {
        const isTown = this.currentZone === 'town';
        const mel = isTown ? townMelody : wildMelody;
        const bass = isTown ? townBass : wildBass;
        const note = mel[this.bgmStep % mel.length];
        this.playTone(note, isTown ? 0.42 : 0.28, 'triangle', isTown ? 0.032 : 0.028);
        if (this.bgmStep % 2 === 0) {
          const b = bass[Math.floor(this.bgmStep / 2) % bass.length];
          this.playTone(b, 0.55, 'sine', 0.024);
        }
      }

      this.bgmStep += 1;
    }, 440);
  }

  dispose(): void {
    if (this.bgmTimer !== null) {
      window.clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
    void this.ctx?.close();
    this.ctx = null;
  }
}
