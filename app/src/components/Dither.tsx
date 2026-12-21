import { useEffect, useRef } from 'react';

const CELL = 4;
const DOT = 2;
// The dots fade out over this height, so tall frames keep a dotted top.
const FADE_HEIGHT = 520;

// An n x n Bayer matrix with values between 0 and 1. n is a power of two.
function bayer(n: number): number[][] {
  let m = [[0]];
  while (m.length < n) {
    const top = m.map((r) => [...r.map((v) => 4 * v), ...r.map((v) => 4 * v + 2)]);
    const bottom = m.map((r) => [...r.map((v) => 4 * v + 3), ...r.map((v) => 4 * v + 1)]);
    m = [...top, ...bottom];
  }
  return m.map((r) => r.map((v) => (v + 0.5) / (n * n)));
}

const LIMITS = bayer(8);

// The same small number between -0.5 and 0.5 for the same cell every time.
function jitter(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5;
  return s - Math.floor(s) - 0.5;
}

function draw(canvas: HTMLCanvasElement): void {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  const g = canvas.getContext('2d');
  if (!w || !h || !g) return;
  const css = getComputedStyle(canvas);
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = css.getPropertyValue('--dither-bg').trim();
  g.fillRect(0, 0, w, h);
  g.fillStyle = css.getPropertyValue('--dither-dot').trim();
  const top = parseFloat(css.getPropertyValue('--dither-top')) || 0.8;
  const cols = Math.ceil(w / CELL);
  const rows = Math.ceil(h / CELL);
  const span = Math.min(rows, Math.ceil(FADE_HEIGHT / CELL));
  for (let y = 0; y < rows; y++) {
    const t = Math.min(y / Math.max(span - 1, 1), 1);
    const fade = Math.max(top * (1 - t * t * (3 - 2 * t)), 0.06);
    for (let x = 0; x < cols; x++) {
      if (fade + jitter(x >> 3, y >> 3) * 0.08 > LIMITS[y & 7][x & 7]) g.fillRect(x * CELL, y * CELL, DOT, DOT);
    }
  }
}

export function Dither() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let frame = 0;
    const redraw = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => draw(canvas));
    };
    const size = new ResizeObserver(redraw);
    size.observe(canvas);
    const theme = new MutationObserver(redraw);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    redraw();
    return () => {
      cancelAnimationFrame(frame);
      size.disconnect();
      theme.disconnect();
    };
  }, []);

  return <canvas ref={ref} className="dither" aria-hidden="true" />;
}
