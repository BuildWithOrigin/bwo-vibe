// Particle simulation for .vfx.json previews. No DOM, no three.js: tested in test/vfx.test.js.
const RAD = Math.PI / 180;

/** Value at time t (0..1) of a number or of [[time, value], …], like Roblox sequences. */
export function sample(keys, t, fallback) {
  if (typeof keys === 'number') return keys;
  if (!Array.isArray(keys) || !keys.length) return fallback;
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [t0, a] = keys[i - 1], [t1, b] = keys[i];
    if (t <= t1) {
      const k = t1 > t0 ? (t - t0) / (t1 - t0) : 1;
      return Array.isArray(a) ? a.map((v, j) => v + (b[j] - v) * k) : a + (b - a) * k;
    }
  }
  return keys.at(-1)[1];
}

function random(seed) { // mulberry32
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const FACE = { Top: (x, y, z) => [x, y, z], Bottom: (x, y, z) => [x, -y, z], Right: (x, y, z) => [y, x, z], Left: (x, y, z) => [-y, x, z], Back: (x, y, z) => [x, z, y], Front: (x, y, z) => [x, z, -y] };
const STEP = 1 / 60;
const MAX = 2000; // per emitter

export class Simulation {
  constructor(effect) {
    this.effect = effect;
    this.emitters = Array.isArray(effect.emitters) ? effect.emitters : [];
    this.duration = Number(effect.duration) || 1;
    /** Until the last particle is gone. */
    this.length = Math.max(this.duration, ...this.emitters.map((e) => (e.Delay ?? 0) + (e.Rate ? e.Duration ?? this.duration : 0) + this.#max(e.Lifetime, 1)));
    this.reset();
  }
  #max(v, d) { return Array.isArray(v) ? Math.max(...v) : v ?? d; }
  #pick(v, d) { return Array.isArray(v) ? v[0] + ((v[1] ?? v[0]) - v[0]) * this.rand() : v ?? d; }

  reset() {
    this.time = 0; this.rand = random(7);
    this.particles = this.emitters.map(() => []);
    this.debt = this.emitters.map(() => 0);
  }
  #emit(i, count) {
    const e = this.emitters[i], list = this.particles[i], [sx, sy] = e.SpreadAngle ?? [0, 0], [ox, oy, oz] = e.Offset ?? [0, 0, 0];
    for (let n = 0; n < count && list.length < MAX; n++) {
      const a = (this.rand() * 2 - 1) * sx * RAD, b = (this.rand() * 2 - 1) * sy * RAD, speed = this.#pick(e.Speed, 5);
      const [vx, vy, vz] = (FACE[e.EmissionDirection] ?? FACE.Top)(Math.sin(b) * Math.cos(a), Math.cos(a) * Math.cos(b), Math.sin(a)).map((v) => v * speed);
      list.push({ x: ox, y: oy, z: oz, vx, vy, vz, age: 0, life: Math.max(0.01, this.#pick(e.Lifetime, 1)), rot: this.#pick(e.Rotation, 0), spin: this.#pick(e.RotSpeed, 0) });
    }
  }
  step(dt = STEP) {
    const loop = this.effect.loop === true, before = this.time;
    this.time += dt;
    this.emitters.forEach((e, i) => {
      const [ax, ay, az] = e.Acceleration ?? [0, 0, 0], keep = 2 ** (-(e.Drag ?? 0) * dt);
      const list = this.particles[i] = this.particles[i].filter((p) => (p.age += dt) < p.life);
      for (const p of list) {
        p.vx = (p.vx + ax * dt) * keep; p.vy = (p.vy + ay * dt) * keep; p.vz = (p.vz + az * dt) * keep;
        p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.rot += p.spin * dt;
      }
      const delay = e.Delay ?? 0;
      const local = loop ? before % this.duration : before; // moment inside the current cycle
      const bursts = (t) => (t < delay ? -1 : loop ? Math.floor((t - delay) / this.duration) : 0);
      if (e.Burst && bursts(this.time) > (before === 0 ? -1 : bursts(before))) this.#emit(i, e.Burst);
      if (e.Rate && local >= delay && local < delay + (e.Duration ?? this.duration)) {
        this.debt[i] += e.Rate * dt;
        const n = Math.floor(this.debt[i]);
        this.debt[i] -= n;
        this.#emit(i, n);
      }
    });
  }
  /** Same seed, same steps: a given time always shows the same picture. */
  seek(t) { this.reset(); while (this.time < t - STEP / 2) this.step(); }
}
