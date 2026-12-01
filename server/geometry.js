// Helpers de colisao e geometria 2D.
const C = require('../shared/config');

const WALLS = C.MAP.walls;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// Diferenca absoluta entre dois angulos, em [0, PI].
function angleDiff(a, b) {
  let d = Math.abs(a - b) % (Math.PI * 2);
  return d > Math.PI ? Math.PI * 2 - d : d;
}

// Empurra um circulo (ent.x, ent.y, raio r) para fora das paredes e dos limites do mapa.
function collideWalls(ent, r) {
  for (const w of WALLS) {
    const cx = clamp(ent.x, w.x, w.x + w.w);
    const cy = clamp(ent.y, w.y, w.y + w.h);
    const dx = ent.x - cx;
    const dy = ent.y - cy;
    const d2 = dx * dx + dy * dy;
    if (d2 >= r * r) continue;
    if (d2 > 0.0001) {
      const d = Math.sqrt(d2);
      ent.x += (dx / d) * (r - d);
      ent.y += (dy / d) * (r - d);
    } else {
      // centro dentro do retangulo: sai pelo lado mais proximo
      const left = ent.x - w.x;
      const right = w.x + w.w - ent.x;
      const top = ent.y - w.y;
      const bottom = w.y + w.h - ent.y;
      const m = Math.min(left, right, top, bottom);
      if (m === left) ent.x = w.x - r;
      else if (m === right) ent.x = w.x + w.w + r;
      else if (m === top) ent.y = w.y - r;
      else ent.y = w.y + w.h + r;
    }
  }
  ent.x = clamp(ent.x, r, C.MAP.width - r);
  ent.y = clamp(ent.y, r, C.MAP.height - r);
}

function pointBlocked(x, y, pad = 0) {
  if (x < 0 || y < 0 || x > C.MAP.width || y > C.MAP.height) return true;
  for (const w of WALLS) {
    if (x > w.x - pad && x < w.x + w.w + pad && y > w.y - pad && y < w.y + w.h + pad) return true;
  }
  return false;
}

// Distancia livre a partir de (x,y) na direcao (dx,dy) normalizada, ate maxDist.
function raycast(x, y, dx, dy, maxDist, pad = 0) {
  const step = 4;
  for (let d = step; d <= maxDist; d += step) {
    if (pointBlocked(x + dx * d, y + dy * d, pad)) return d - step;
  }
  return maxDist;
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const vx = x2 - x1;
  const vy = y2 - y1;
  const len2 = vx * vx + vy * vy;
  let t = len2 > 0 ? ((px - x1) * vx + (py - y1) * vy) / len2 : 0;
  t = clamp(t, 0, 1);
  const qx = x1 + vx * t;
  const qy = y1 + vy * t;
  return Math.hypot(px - qx, py - qy);
}

module.exports = { clamp, angleDiff, collideWalls, pointBlocked, raycast, distToSegment };
