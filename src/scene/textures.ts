import { CanvasTexture, RepeatWrapping, SRGBColorSpace } from 'three';

type Draw = (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
const TAU = Math.PI * 2;

function canvasTexture(w: number, h: number, draw: Draw, opts: { repeat?: [number, number]; srgb?: boolean } = {}) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!, w, h);
  const t = new CanvasTexture(c);
  t.wrapS = t.wrapT = RepeatWrapping;
  if (opts.repeat) t.repeat.set(...opts.repeat);
  if (opts.srgb) t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Black hexagonal heat-shield tiles, each a shade apart, the odd replacement a little greyer (never bright: a bright tile, a pixel or two across, twinkles as the camera moves). */
export const tileTexture = () =>
  canvasTexture(1024, 1024, (x, w, h) => {
    x.fillStyle = '#08080a';
    x.fillRect(0, 0, w, h);
    const s = w / 48, hh = s * Math.sqrt(3);
    for (let c = -1; c <= w / (1.5 * s) + 1; c++) {
      for (let r = -1; r <= h / hh + 1; r++) {
        const cx = c * 1.5 * s, cy = r * hh + (c & 1 ? hh / 2 : 0);
        let v = 20 + Math.random() * 13;
        if (Math.random() < 0.02) v = 38 + Math.random() * 12;
        x.fillStyle = `rgb(${v | 0},${v | 0},${(v + 3) | 0})`;
        x.beginPath();
        for (let k = 0; k < 6; k++) {
          const a = (k * Math.PI) / 3;
          x.lineTo(cx + (s - 1.3) * Math.cos(a), cy + (s - 1.3) * Math.sin(a));
        }
        x.fill();
      }
    }
  }, { repeat: [1.7, 4.6], srgb: true });

/**
 * The Ship's stainless side after flight: welded rings, streaks running aft, a heat tint along the tile line and
 * soot from the engines, heaviest at the skirt (v = 0 is the aft end).
 */
export const sootTexture = () =>
  canvasTexture(512, 1024, (x, w, h) => {
    x.fillStyle = '#9b9d9f';
    x.fillRect(0, 0, w, h);
    for (let i = 0; i < 700; i++) {
      const v = Math.random() < 0.7 ? 40 + Math.random() * 50 : 170 + Math.random() * 60, px = Math.random() * w, py = Math.random() * h;
      x.strokeStyle = `rgba(${v},${v},${v + 4},${0.05 + Math.random() * 0.12})`;
      x.lineWidth = 0.5 + Math.random() * 2.5;
      x.beginPath(); x.moveTo(px, py); x.lineTo(px + (Math.random() - 0.5) * 4, py + 40 + Math.random() * 260); x.stroke();
    }
    for (let i = 0; i < 60; i++) {
      const r = 10 + Math.random() * 50, px = Math.random() * w, py = Math.random() * h;
      const g = x.createRadialGradient(px, py, 0, px, py, r);
      g.addColorStop(0, `rgba(30,28,26,${0.1 + Math.random() * 0.2})`); g.addColorStop(1, 'rgba(30,28,26,0)');
      x.fillStyle = g; x.fillRect(px - r, py - r, 2 * r, 2 * r);
    }
    for (let y = 0; y < h; y += h / 22) { x.fillStyle = 'rgba(40,40,42,.55)'; x.fillRect(0, y, w, 2); x.fillStyle = 'rgba(200,200,200,.25)'; x.fillRect(0, y + 2, w, 1); }
    const heat = (x0: number, x1: number) => { const g = x.createLinearGradient(x0, 0, x1, 0); g.addColorStop(0, 'rgba(60,48,70,.65)'); g.addColorStop(1, 'rgba(120,90,60,0)'); x.fillStyle = g; x.fillRect(Math.min(x0, x1), 0, Math.abs(x1 - x0), h); };
    heat(0, w * 0.12); heat(w, w * 0.88);
    const soot = x.createLinearGradient(0, h, 0, h * 0.55);
    soot.addColorStop(0, 'rgba(16,14,12,.92)'); soot.addColorStop(0.35, 'rgba(24,21,18,.55)'); soot.addColorStop(1, 'rgba(24,21,18,0)');
    x.fillStyle = soot; x.fillRect(0, 0, w, h);
  }, { srgb: true });

/** Tileable multi-octave value noise, for ground detail close to the camera. */
export const detailNoise = () =>
  canvasTexture(512, 512, (x, w, h) => {
    const img = x.createImageData(w, h);
    const grid = (n: number) => Array.from({ length: n * n }, () => Math.random());
    const octs = [8, 16, 32, 64, 128].map((n) => ({ n, g: grid(n) }));
    const smooth = (t: number) => t * t * (3 - 2 * t);
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        let v = 0, a = 0.5, tot = 0;
        for (const { n, g } of octs) {
          const fx = (i / w) * n, fy = (j / h) * n, x0 = Math.floor(fx), y0 = Math.floor(fy);
          const tx = smooth(fx - x0), ty = smooth(fy - y0);
          const at = (cx: number, cy: number) => g[((cy % n) * n) + (cx % n)];
          const top = at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx, bot = at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx;
          v += (top * (1 - ty) + bot * ty) * a; tot += a; a *= 0.6;
        }
        const c = (v / tot) * 255, o = (j * w + i) * 4;
        img.data[o] = img.data[o + 1] = img.data[o + 2] = c;
        img.data[o + 3] = 255;
      }
    }
    x.putImageData(img, 0, 0);
  });

/** Wispy high cirrus: streaks of stretched noise with soft alpha. */
export const cirrusTexture = () =>
  canvasTexture(1024, 1024, (x, w, h) => {
    x.clearRect(0, 0, w, h); // white wisps, the strength is in alpha
    for (let k = 0; k < 45; k++) {
      const cx = Math.random() * w, cy = Math.random() * h, len = 120 + Math.random() * 380, ang = -0.5 + Math.random() * 0.35;
      for (let s = 0; s < 40; s++) {
        const t = s / 40, px = cx + Math.cos(ang) * len * t + Math.sin(t * 9 + k) * 8, py = cy + Math.sin(ang) * len * t + Math.cos(t * 7) * 5;
        const r = 6 + 22 * Math.sin(t * Math.PI) * Math.random();
        for (const [ox, oy] of [[0, 0], [-w, 0], [w, 0], [0, -h], [0, h]]) {
          const g = x.createRadialGradient(px + ox, py + oy, 0, px + ox, py + oy, r);
          g.addColorStop(0, `rgba(255,255,255,${0.05 + Math.random() * 0.07})`);
          g.addColorStop(1, 'rgba(255,255,255,0)');
          x.fillStyle = g;
          x.fillRect(px + ox - r, py + oy - r, r * 2, r * 2);
        }
      }
    }
  });

/** A wisp of smoke: overlapping soft blobs, thinning to nothing at the edge (alpha only matters). */
export const smokeTexture = () =>
  canvasTexture(128, 128, (x, w) => {
    x.clearRect(0, 0, w, w);
    for (let i = 0; i < 26; i++) {
      const a = Math.random() * TAU, d = Math.random() ** 0.7 * w * 0.3, r = w * (0.08 + Math.random() * 0.17);
      const cx = w / 2 + Math.cos(a) * d, cy = w / 2 + Math.sin(a) * d;
      const g = x.createRadialGradient(cx, cy, 0, cx, cy, r);
      g.addColorStop(0, `rgba(255,255,255,${0.10 + Math.random() * 0.14})`); g.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = g; x.fillRect(cx - r, cy - r, 2 * r, 2 * r);
    }
  });

/** Soft radial glow for engine bloom and explosions. */
export const glowTexture = () =>
  canvasTexture(128, 128, (x, w) => {
    const g = x.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
    g.addColorStop(0, 'rgba(255,240,215,1)');
    g.addColorStop(0.25, 'rgba(255,170,80,.6)');
    g.addColorStop(1, 'rgba(255,120,40,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, w, w);
  });

/**
 * Concrete for the tower and mount footing (`w`×`h` metres, 20 px/m): weathered slabs with sawn joints every 6 m,
 * sand blown across it, tyre and rust stains, and soot from engine plumes, heaviest around the mount at (`mx`, `mz`)
 * in metres from the slab's corner.
 */
export const concreteTexture = (wm: number, hm: number, mx: number, mz: number) =>
  canvasTexture(Math.round(wm * 20), Math.round(hm * 20), (x, w, h) => {
    const k = w / wm;
    x.fillStyle = '#bdb8ad';
    x.fillRect(0, 0, w, h);
    // slab-to-slab tone, then mottling at several scales
    for (let i = 0; i * 6 < wm; i++) for (let j = 0; j * 6 < hm; j++) {
      const v = (Math.random() - 0.5) * 16;
      x.fillStyle = `rgba(${v > 0 ? '255,250,240' : '60,55,50'},${Math.abs(v) / 120})`;
      x.fillRect(i * 6 * k, j * 6 * k, 6 * k, 6 * k);
    }
    for (const [n, r0, r1, a] of [[900, 4, 30, 0.05], [5000, 1, 5, 0.06], [30000, 0.5, 1.5, 0.08]] as const) {
      for (let i = 0; i < n; i++) {
        const v = Math.random() < 0.5 ? '70,64,56' : '235,230,220';
        x.fillStyle = `rgba(${v},${Math.random() * a})`;
        x.beginPath();
        x.arc(Math.random() * w, Math.random() * h, r0 + Math.random() * (r1 - r0), 0, TAU);
        x.fill();
      }
    }
    // sand drifted in from the dunes, thicker at the edges
    for (let i = 0; i < 400; i++) {
      const edge = Math.random() < 0.5 ? Math.random() * 3 * k : h - Math.random() * 3 * k;
      x.fillStyle = `rgba(200,180,145,${Math.random() * 0.25})`;
      x.beginPath();
      x.ellipse(Math.random() * w, Math.random() < 0.7 ? edge : Math.random() * h, 8 + Math.random() * 40, 3 + Math.random() * 12, Math.random(), 0, TAU);
      x.fill();
    }
    // rust and fluid stains, tyre tracks
    for (let i = 0; i < 60; i++) {
      x.fillStyle = `rgba(${Math.random() < 0.4 ? '120,80,50' : '50,48,45'},${0.05 + Math.random() * 0.12})`;
      x.beginPath();
      x.ellipse(Math.random() * w, Math.random() * h, 4 + Math.random() * 30, 3 + Math.random() * 20, Math.random() * TAU, 0, TAU);
      x.fill();
    }
    x.lineWidth = 0.35 * k;
    for (let i = 0; i < 8; i++) {
      x.strokeStyle = `rgba(40,38,35,${0.05 + Math.random() * 0.06})`;
      x.beginPath();
      const y0 = Math.random() * h;
      x.moveTo(0, y0);
      x.bezierCurveTo(w * 0.3, y0 + (Math.random() - 0.5) * h, w * 0.6, y0 + (Math.random() - 0.5) * h, w, y0 + (Math.random() - 0.5) * h * 0.5);
      x.stroke();
    }
    // soot: plume scorching radiating from the mount
    const g = x.createRadialGradient(mx * k, mz * k, 2 * k, mx * k, mz * k, 20 * k);
    g.addColorStop(0, 'rgba(25,22,20,0.75)');
    g.addColorStop(0.45, 'rgba(35,30,28,0.45)');
    g.addColorStop(1, 'rgba(40,36,32,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, w, h);
    for (let i = 0; i < 260; i++) {
      const a = Math.random() * TAU, r = (6 + Math.random() * 16) * k;
      x.strokeStyle = `rgba(20,18,16,${Math.random() * 0.12})`;
      x.lineWidth = (0.3 + Math.random() * 1.2) * k;
      x.beginPath();
      x.moveTo(mx * k + Math.cos(a) * 4 * k, mz * k + Math.sin(a) * 4 * k);
      x.lineTo(mx * k + Math.cos(a) * r, mz * k + Math.sin(a) * r);
      x.stroke();
    }
    // sawn joints
    x.strokeStyle = 'rgba(55,50,45,0.55)';
    x.lineWidth = Math.max(1, 0.03 * k);
    for (let i = 6; i < wm; i += 6) { x.beginPath(); x.moveTo(i * k, 0); x.lineTo(i * k, h); x.stroke(); }
    for (let j = 6; j < hm; j += 6) { x.beginPath(); x.moveTo(0, j * k); x.lineTo(w, j * k); x.stroke(); }
  }, { srgb: true });

/** A regeneratively cooled nozzle: fine coolant tubes down the bell, heat tint (straw to blue-violet) near the throat,
 * soot toward the exit; the canvas's bottom is the throat. `ext` (0..1): from there on a smooth, uncooled extension. */
export const nozzleTexture = (ext = 1) =>
  canvasTexture(512, 256, (x, w, h) => {
    const g = x.createLinearGradient(0, h, 0, 0);
    g.addColorStop(0, '#3d3a3c'); g.addColorStop(0.08, '#6a5a44'); g.addColorStop(0.2, '#4a4560');
    g.addColorStop(0.45, '#5b5550'); g.addColorStop(1, '#3a3532');
    x.fillStyle = g;
    x.fillRect(0, 0, w, h);
    const top = h * (1 - ext);
    for (let i = 0; i < 160; i++) {
      const u = (i / 160) * w;
      x.fillStyle = 'rgba(0,0,0,0.35)';
      x.fillRect(u, top, 1.2, h - top);
      x.fillStyle = 'rgba(255,240,220,0.07)';
      x.fillRect(u + 1.4, top, 0.8, h - top);
    }
    if (ext < 1) { x.fillStyle = '#2b2a2c'; x.fillRect(0, 0, w, top); x.fillStyle = 'rgba(0,0,0,0.6)'; x.fillRect(0, top - 3, w, 4); }
    for (let i = 0; i < 40; i++) { // soot streaks from the exit
      x.fillStyle = `rgba(10,8,8,${0.08 + Math.random() * 0.12})`;
      x.fillRect(Math.random() * w, 0, 2 + Math.random() * 10, h * (0.2 + Math.random() * 0.5));
    }
  }, { srgb: true });

/** The inside of the skirt: stringers and ring frames over grey insulation blanket. */
export const bayTexture = () =>
  canvasTexture(512, 128, (x, w, h) => {
    x.fillStyle = '#56585b';
    x.fillRect(0, 0, w, h);
    for (let i = 0; i < 300; i++) { x.fillStyle = `rgba(${Math.random() < 0.5 ? '0,0,0' : '255,255,255'},0.05)`; x.fillRect(Math.random() * w, Math.random() * h, 8 + Math.random() * 30, 4 + Math.random() * 14); }
    for (let i = 0; i < 48; i++) { x.fillStyle = '#2c2d30'; x.fillRect((i / 48) * w, 0, 3, h); x.fillStyle = 'rgba(255,255,255,0.12)'; x.fillRect((i / 48) * w + 3, 0, 1, h); }
    for (const y of [0.18, 0.62]) { x.fillStyle = '#26272a'; x.fillRect(0, y * h, w, 6); }
  }, { srgb: true });
