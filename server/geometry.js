// Helpers de colisao e geometria 2D.
const C = require('../shared/config');
const { clamp, collideWalls } = require('../shared/physics');

const WALLS = C.MAP.walls;

// Diferenca absoluta entre dois angulos, em [0, PI].
function angleDiff(a, b) {
  let d = Math.abs(a - b) % (Math.PI * 2);
  return d > Math.PI ? Math.PI * 2 - d : d;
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
