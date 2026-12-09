/**
 * One-off asset generator: renders real ChronoMaze frames to PNG files in
 * docs/screenshots/ using the production renderer (packages/web/src/renderer.ts)
 * and a minimal pure-JS PNG encoder. Not part of the build pipeline; run with:
 *
 *   npx tsx packages/web/scripts/make-screenshots.ts
 *
 * The frames are produced by driving the real simulation (createGame + tick),
 * so the screenshots are genuine game states, not mockups.
 */

import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ACTION_DOWN,
  ACTION_LEFT,
  ACTION_RIGHT,
  ACTION_UP,
  buildHandTunedLevels,
  createGame,
  tick,
  solveLevel,
  bundledLevelSeed,
} from '../../core/src/index.js';
import type { SimState } from '../../core/src/index.js';
import { DEFAULT_PALETTE, renderFrame } from '../src/index.js';
import type { DrawContext } from '../src/index.js';

// ---------------------------------------------------------------------------
// Minimal software rasterizer implementing the DrawContext surface.
// ---------------------------------------------------------------------------

interface Rgb {
  r: number;
  g: number;
  b: number;
}

function parseColor(text: string): Rgb {
  const m = /^#([0-9a-f]{6})$/i.exec(text.trim());
  if (!m) return { r: 0, g: 0, b: 0 };
  const v = parseInt(m[1]!, 16);
  return { r: (v >> 16) & 255, g: (v >> 8) & 255, b: v & 255 };
}

/** 5x7 bitmap font for the HUD text the renderer draws. */
const FONT: Record<string, readonly string[]> = {
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11100', '10010', '10001', '10001', '10001', '10010', '11100'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '00010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
  ':': ['00000', '00100', '00100', '00000', '00100', '00100', '00000'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '/': ['00001', '00010', '00010', '00100', '01000', '01000', '10000'],
  '.': ['00000', '00000', '00000', '00000', '00000', '00100', '00100'],
};

class RasterContext implements DrawContext {
  readonly data: Uint8Array;
  readonly width: number;
  readonly height: number;
  fillStyle = '#000000';
  strokeStyle = '#000000';
  lineWidth = 1;
  font = '';
  textAlign = 'left';
  textBaseline = 'alphabetic';
  globalAlpha = 1;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.data = new Uint8Array(width * height * 3);
  }

  private blend(x: number, y: number, c: Rgb, alpha: number): void {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const i = (y * this.width + x) * 3;
    const a = Math.max(0, Math.min(1, alpha * this.globalAlpha));
    this.data[i] = Math.round(this.data[i]! * (1 - a) + c.r * a);
    this.data[i + 1] = Math.round(this.data[i + 1]! * (1 - a) + c.g * a);
    this.data[i + 2] = Math.round(this.data[i + 2]! * (1 - a) + c.b * a);
  }

  fillRect(x: number, y: number, w: number, h: number): void {
    const c = parseColor(this.fillStyle);
    const x0 = Math.round(x);
    const y0 = Math.round(y);
    for (let py = y0; py < y0 + Math.round(h); py++) {
      for (let px = x0; px < x0 + Math.round(w); px++) this.blend(px, py, c, 1);
    }
  }

  strokeRect(x: number, y: number, w: number, h: number): void {
    const c = parseColor(this.strokeStyle);
    const lw = Math.max(1, Math.round(this.lineWidth));
    const x0 = Math.round(x);
    const y0 = Math.round(y);
    const x1 = Math.round(x + w) - 1;
    const y1 = Math.round(y + h) - 1;
    for (let t = 0; t < lw; t++) {
      for (let px = x0; px <= x1; px++) {
        this.blend(px, y0 + t, c, 1);
        this.blend(px, y1 - t, c, 1);
      }
      for (let py = y0; py <= y1; py++) {
        this.blend(x0 + t, py, c, 1);
        this.blend(x1 - t, py, c, 1);
      }
    }
  }

  private segments: Array<[number, number, number, number]> = [];
  private pendingArc: { cx: number; cy: number; r: number } | null = null;

  beginPath(): void {
    this.segments = [];
    this.pendingArc = null;
  }

  moveTo(x: number, y: number): void {
    this.segments.push([x, y, x, y]);
  }

  lineTo(x: number, y: number): void {
    if (this.segments.length === 0) this.segments.push([x, y, x, y]);
    else this.segments[this.segments.length - 1] = [this.segments[this.segments.length - 1]![0]!, this.segments[this.segments.length - 1]![1]!, x, y];
  }

  stroke(): void {
    const c = parseColor(this.strokeStyle);
    const lw = Math.max(1, Math.round(this.lineWidth));
    for (const [x0, y0, x1, y1] of this.segments) {
      const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
      for (let t = 0; t <= steps; t++) {
        const px = x0 + ((x1 - x0) * t) / steps;
        const py = y0 + ((y1 - y0) * t) / steps;
        for (let ox = 0; ox < lw; ox++) {
          for (let oy = 0; oy < lw; oy++) this.blend(Math.round(px) + ox, Math.round(py) + oy, c, 1);
        }
      }
    }
  }

  arc(cx: number, cy: number, r: number, _start: number, _end: number): void {
    this.pendingArc = { cx, cy, r };
  }

  fill(): void {
    if (!this.pendingArc) return;
    const { cx, cy, r } = this.pendingArc;
    const c = parseColor(this.fillStyle);
    const rr = r * r;
    for (let py = Math.floor(cy - r); py <= Math.ceil(cy + r); py++) {
      for (let px = Math.floor(cx - r); px <= Math.ceil(cx + r); px++) {
        const dx = px + 0.5 - cx;
        const dy = py + 0.5 - cy;
        if (dx * dx + dy * dy <= rr) this.blend(px, py, c, 1);
      }
    }
  }

  fillText(text: string, x: number, y: number): void {
    const c = parseColor(this.fillStyle);
    const scale = 2;
    let px = Math.round(x);
    const py = this.textBaseline === 'top' ? Math.round(y) : Math.round(y) - 14;
    for (const ch of text.toUpperCase()) {
      const glyph = FONT[ch];
      if (!glyph) {
        px += 6 * scale;
        continue;
      }
      for (let gy = 0; gy < 7; gy++) {
        const row = glyph[gy]!;
        for (let gx = 0; gx < 5; gx++) {
          if (row[gx] === '1') {
            for (let sy = 0; sy < scale; sy++) {
              for (let sx = 0; sx < scale; sx++) this.blend(px + gx * scale + sx, py + gy * scale + sy, c, 1);
            }
          }
        }
      }
      px += 6 * scale;
    }
  }
}

// ---------------------------------------------------------------------------
// Minimal PNG encoder (truecolor, no interlace).
// ---------------------------------------------------------------------------

function crc32(buf: Uint8Array): number {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length + 12);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(Buffer.from(type, 'ascii'), 4);
  data.forEach((b, i) => (out[8 + i] = b));
  view.setUint32(out.length - 4, crc32(out.subarray(4, out.length - 4)));
  return out;
}

function encodePng(width: number, height: number, rgb: Uint8Array): Uint8Array {
  const raw = new Uint8Array(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    raw[y * (1 + width * 3)] = 0; // filter: none
    rgb.subarray(y * width * 3, (y + 1) * width * 3).forEach((b, i) => (raw[y * (1 + width * 3) + 1 + i] = b));
  }
  const ihdr = new Uint8Array(13);
  const iv = new DataView(ihdr.buffer);
  iv.setUint32(0, width);
  iv.setUint32(4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: truecolor
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', new Uint8Array(deflateSync(Buffer.from(raw)))),
    chunk('IEND', new Uint8Array(0)),
  ]);
}

// ---------------------------------------------------------------------------
// Frame capture: drive the real simulation, render, save.
// ---------------------------------------------------------------------------

function drive(state: SimState, script: readonly number[]): SimState {
  let s = state;
  for (const action of script) s = tick(s, action);
  return s;
}

function save(name: string, state: SimState, outDir: string): void {
  const probe = new RasterContext(10, 10);
  const { width, height } = renderFrame(probe, state, { palette: DEFAULT_PALETTE });
  const ctx = new RasterContext(width, height);
  renderFrame(ctx, state, { palette: DEFAULT_PALETTE });
  writeFileSync(join(outDir, name), encodePng(width, height, ctx.data));
  console.log(`wrote ${name} (${width}x${height})`);
}

function main(): void {
  const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'docs', 'screenshots');
  mkdirSync(outDir, { recursive: true });

  const levels = buildHandTunedLevels();
  const level = levels.find((l) => l.id === 'hand-01') ?? levels[0]!;
  const seed = bundledLevelSeed(level.id) ?? 0;

  // 1. Fresh run: player at start, no echoes yet.
  const fresh = createGame(level, seed);
  save('gameplay.png', fresh, outDir);

  // 2. Mid-run: walk a few steps so the current-loop trail is visible.
  const mid = drive(fresh, [ACTION_RIGHT, ACTION_RIGHT, ACTION_DOWN, ACTION_DOWN, ACTION_RIGHT]);
  save('mid-run.png', mid, outDir);

  // 3. Solved run: replay the solver's proof script so echo trails show.
  const proof = solveLevel(level, { seed });
  if (!proof.solvable || !proof.solution) {
    throw new Error(`hand-01 unexpectedly unsolvable: ${proof.reason ?? 'no solution'}`);
  }
  let solved = fresh;
  for (const loop of proof.solution) solved = drive(solved, loop.script);
  save('solved.png', solved, outDir);
}

main();