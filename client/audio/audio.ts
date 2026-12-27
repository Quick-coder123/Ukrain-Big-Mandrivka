import { useSettings } from '@client/game/settings';

export type Sound = 'dice' | 'step' | 'land' | 'buy' | 'gain' | 'pay' | 'card' | 'auction' | 'bid' | 'deal' | 'build' | 'jail' | 'bankrupt' | 'win' | 'turn' | 'click';
type Track = 'music-menu' | 'music-game';
const ALL: Sound[] = ['dice', 'step', 'land', 'buy', 'gain', 'pay', 'card', 'auction', 'bid', 'deal', 'build', 'jail', 'bankrupt', 'win', 'turn', 'click'];

/** Дві незалежні шини гучності: музика та ефекти. Звук вмикається після першого дотику. */
class AudioEngine {
  private ctx: AudioContext | null = null;
  private music!: GainNode; private fx!: GainNode;
  private buffers = new Map<string, Promise<AudioBuffer | null>>();
  private wanted: Track | null = null; private playing: { track: Track; src: AudioBufferSourceNode; gain: GainNode } | null = null;
  private last = new Map<string, number>();

  unlock = (): void => {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.music = this.ctx.createGain(); this.fx = this.ctx.createGain();
      this.music.connect(this.ctx.destination); this.fx.connect(this.ctx.destination);
      this.volumes();
      useSettings.subscribe(() => this.volumes());
      document.addEventListener('visibilitychange', () => { if (document.hidden) void this.ctx?.suspend(); else void this.ctx?.resume(); });
      ALL.forEach(s => void this.load(s));
    }
    if (this.ctx.state === 'suspended' && !document.hidden) void this.ctx.resume();
    if (this.wanted) void this.track(this.wanted);
  };
  private volumes(): void {
    const s = useSettings.getState(), t = this.ctx!.currentTime;
    this.music.gain.setTargetAtTime(s.muted ? 0 : s.music ** 2 * 0.7, t, 0.05);
    this.fx.gain.setTargetAtTime(s.muted ? 0 : s.effects ** 2, t, 0.02);
  }
  private load(name: string): Promise<AudioBuffer | null> {
    let p = this.buffers.get(name);
    if (!p) { p = fetch(`./audio/${name}.mp3`).then(r => r.arrayBuffer()).then(b => this.ctx!.decodeAudioData(b)).catch(() => null); this.buffers.set(name, p); }
    return p;
  }
  play(name: Sound, rate = 1): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const now = performance.now();
    if (now - (this.last.get(name) ?? 0) < 45) return; // не накладати однакові звуки
    this.last.set(name, now);
    void this.load(name).then(b => {
      if (!b) return;
      const s = this.ctx!.createBufferSource();
      s.buffer = b; s.playbackRate.value = rate; s.connect(this.fx); s.start();
    });
  }
  async track(t: Track | null): Promise<void> {
    this.wanted = t;
    if (!this.ctx || this.playing?.track === t) return;
    const old = this.playing;
    if (old) { old.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.4); old.src.stop(this.ctx.currentTime + 2); this.playing = null; }
    if (!t) return;
    const b = await this.load(t);
    if (!b || this.wanted !== t || (this.playing as { track: Track } | null)?.track === t) return;
    const src = this.ctx.createBufferSource(), gain = this.ctx.createGain();
    src.buffer = b; src.loop = true; gain.gain.value = 0; gain.gain.setTargetAtTime(1, this.ctx.currentTime, 0.8);
    src.connect(gain).connect(this.music); src.start();
    this.playing = { track: t, src, gain };
  }
}
export const audio = new AudioEngine();
