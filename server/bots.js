// IA dos bots do modo "Contra Bots" (PvE).
// Os bots seguem as mesmas regras dos jogadores: mesma velocidade, mesma colisao,
// mesmas recargas e os poderes passam pelo mesmo game.handleAction. A dificuldade
// (shared/config.js -> PVE.difficulties) muda so a mira, o tempo de reacao, a
// frequencia de uso de poderes e um multiplicador de dano.
const C = require('../shared/config');
const { CHARACTERS } = require('../shared/characters');
const { LIGHT, HEAVY } = require('../shared/powers');
const Physics = require('../shared/physics');
const geo = require('./geometry');

const R = C.PLAYER_RADIUS;
const RANGED_KINDS = { projectile: 1, beam: 1, delayed_aoe: 1 };

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const rand = (a, b) => a + Math.random() * (b - a);

// Linha de visao livre entre dois pontos (paredes bloqueiam).
function hasLOS(x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const d = Math.hypot(dx, dy);
  if (d < 1) return true;
  return geo.raycast(x1, y1, dx / d, dy / d, d) >= d - 0.001;
}

// Monta os bots da partida: personagem (de preferencia nao usado pelos jogadores) e build aleatoria.
function makeBots(count, usedChars) {
  const free = CHARACTERS.filter((c) => !usedChars.has(c.id));
  const pool = free.length ? free : CHARACTERS;
  const bots = [];
  for (let i = 0; i < count; i++) {
    const char = pool[i % pool.length];
    const n = Math.floor(i / pool.length);
    bots.push({
      id: 'bot-' + (i + 1),
      name: 'Bot ' + char.name + (n ? ' ' + (n + 1) : ''),
      charId: char.id,
      light: pick(LIGHT).id,
      heavy: pick(HEAVY).id,
    });
  }
  return bots;
}

function createBrain(p, difficulty) {
  const diff = C.PVE.difficulties[difficulty] || C.PVE.difficulties[C.PVE.defaultDifficulty];
  const ranged = !!(RANGED_KINDS[p.light.kind] || RANGED_KINDS[p.heavy.kind]);
  return {
    diff,
    dmgMult: diff.dmgMult,
    ranged,
    // distancia que o bot tenta manter do alvo
    prefer: ranged ? rand(200, 260) : p.char.melee.range + R - 6,
    thinkT: rand(0, diff.think),
    targetId: null,
    tvx: 0,
    tvy: 0,
    lastTX: 0,
    lastTY: 0,
    dir: { x: 0, y: 0 },
    strafe: Math.random() < 0.5 ? 1 : -1,
    strafeT: rand(0.8, 2),
    retreatT: 0,
    stuckT: 0,
    unstickT: 0,
    unstick: { x: 0, y: 0 },
    checkX: p.x,
    checkY: p.y,
  };
}

// Escolhe o alvo: inimigo mais proximo, preferindo quem esta visivel e sem invulnerabilidade.
function chooseTarget(game, p, b) {
  let best = null;
  let bestScore = Infinity;
  for (const e of game.enemiesOf(p)) {
    const d = Math.hypot(e.x - p.x, e.y - p.y);
    let score = d;
    if (!hasLOS(p.x, p.y, e.x, e.y)) score += 200;
    if (e.invulnT > 0) score += 300;
    score -= (1 - e.hp / e.maxHp) * 120; // gosta de finalizar quem esta fraco
    if (e.id === b.targetId) score -= 80; // nao fica trocando de alvo a toda hora
    if (score < bestScore) {
      bestScore = score;
      best = e;
    }
  }
  return best;
}

// Ponto de mira com antecipacao (lead) do movimento do alvo + erro conforme a dificuldade.
function aimPoint(p, b, t, leadTime) {
  const lead = b.diff.lead * leadTime;
  const tx = t.x + b.tvx * lead;
  const ty = t.y + b.tvy * lead;
  const ang = Math.atan2(ty - p.y, tx - p.x) + (Math.random() - 0.5) * 2 * b.diff.aimError;
  const dist = Math.hypot(tx - p.x, ty - p.y);
  return { ax: p.x + Math.cos(ang) * dist, ay: p.y + Math.sin(ang) * dist };
}

function awayPoint(p, t, dist) {
  const dx = p.x - t.x;
  const dy = p.y - t.y;
  const d = Math.hypot(dx, dy) || 1;
  return { ax: p.x + (dx / d) * dist, ay: p.y + (dy / d) * dist };
}

// Decide se vale usar o poder agora. Retorna o ponto de mira ou null.
function powerAim(p, b, pw, t, ctx) {
  const { dist, los, hpRatio } = ctx;
  switch (pw.kind) {
    case 'projectile':
      if (!los || dist > pw.range * 0.85) return null;
      return aimPoint(p, b, t, dist / pw.speed);
    case 'beam':
      if (!los || dist > pw.range * 0.9) return null;
      return aimPoint(p, b, t, 0);
    case 'delayed_aoe':
      if (dist > pw.castRange) return null;
      return aimPoint(p, b, t, pw.delay);
    case 'dash':
      if (hpRatio < 0.3 && dist < 160) return awayPoint(p, t, 200);
      if (!los || dist < 40 || dist > pw.distance + 30) return null;
      return aimPoint(p, b, t, 0);
    case 'cone':
      if (!los || dist > pw.range + R) return null;
      return aimPoint(p, b, t, 0);
    case 'aoe_self':
    case 'channel_aoe':
      return dist <= pw.radius + R - 6 ? { ax: t.x, ay: t.y } : null;
    case 'heal':
      return p.hp <= p.maxHp - pw.heal ? { ax: t.x, ay: t.y } : null;
    case 'shield':
      return hpRatio < 0.85 && dist < 260 ? { ax: t.x, ay: t.y } : null;
    case 'blink':
      if (hpRatio < 0.3 && dist < 200) return awayPoint(p, t, pw.distance);
      if (!b.ranged && los && dist > 260) return aimPoint(p, b, t, 0);
      return null;
    case 'mine':
      return dist < 170 || (hpRatio < 0.4 && dist < 300) ? { ax: t.x, ay: t.y } : null;
    default:
      return null;
  }
}

// "Pensa" a cada diff.think segundos: alvo, velocidade estimada do alvo, poderes.
function think(game, p, b) {
  const t = chooseTarget(game, p, b);
  if (!t) {
    b.targetId = null;
    return;
  }
  if (t.id !== b.targetId) {
    b.targetId = t.id;
    b.tvx = b.tvy = 0;
  } else {
    const k = 1 / Math.max(0.05, b.diff.think);
    b.tvx = (t.x - b.lastTX) * k;
    b.tvy = (t.y - b.lastTY) * k;
  }
  b.lastTX = t.x;
  b.lastTY = t.y;

  const hpRatio = p.hp / p.maxHp;
  const dist = Math.hypot(t.x - p.x, t.y - p.y);
  const los = hasLOS(p.x, p.y, t.x, t.y);
  if (hpRatio < 0.25 && t.hp / t.maxHp > hpRatio + 0.15 && dist < 220 && b.retreatT <= 0) b.retreatT = 1.5;

  for (const slot of ['heavy', 'light']) {
    if (p.cd[slot] > 0 || Math.random() > b.diff.powerChance) continue;
    const aim = powerAim(p, b, p[slot], t, { dist, los, hpRatio });
    if (aim) {
      game.handleAction(p.id, { type: slot, ax: aim.ax, ay: aim.ay });
      break; // um poder por decisao
    }
  }
}

// Direcao livre mais proxima da desejada (desvia das paredes).
function steer(p, dx, dy) {
  const len = Math.hypot(dx, dy);
  if (len < 0.001) return { x: 0, y: 0 };
  const base = Math.atan2(dy, dx);
  for (const off of [0, 0.5, -0.5, 1, -1, 1.5, -1.5, 2.1, -2.1]) {
    const a = base + off;
    const cx = Math.cos(a);
    const cy = Math.sin(a);
    if (geo.raycast(p.x, p.y, cx, cy, 44, R - 2) >= 40) return { x: cx, y: cy };
  }
  return { x: dx / len, y: dy / len };
}

// Chamado a cada tick para bots vivos: decide mira, golpe e para onde andar.
function update(game, p, dt) {
  const b = p.bot;
  b.thinkT -= dt;
  b.strafeT -= dt;
  b.retreatT = Math.max(0, b.retreatT - dt);
  if (b.strafeT <= 0) {
    b.strafe = -b.strafe;
    b.strafeT = rand(0.8, 2.2);
  }
  if (b.thinkT <= 0) {
    b.thinkT = b.diff.think * rand(0.8, 1.2);
    think(game, p, b);
  }

  const t = b.targetId && game.players.get(b.targetId);
  if (!t || !t.alive) {
    // sem alvo: vai para o centro do mapa
    p.input.atk = false;
    b.dir = steer(p, C.MAP.width / 2 - p.x, C.MAP.height / 2 - p.y);
    if (Math.hypot(C.MAP.width / 2 - p.x, C.MAP.height / 2 - p.y) < 120) b.dir = { x: 0, y: 0 };
    b.targetId = null;
    return;
  }

  const dx = t.x - p.x;
  const dy = t.y - p.y;
  const dist = Math.hypot(dx, dy) || 1;
  const ux = dx / dist;
  const uy = dy / dist;

  // mira do golpe (sem antecipacao) e golpe quando estiver no alcance
  p.input.ax = t.x;
  p.input.ay = t.y;
  p.input.atk = dist <= p.char.melee.range + R + 4;

  let mx;
  let my;
  if (b.retreatT > 0) {
    mx = -ux + -uy * b.strafe * 0.5;
    my = -uy + ux * b.strafe * 0.5;
  } else if (!hasLOS(p.x, p.y, t.x, t.y) || dist > b.prefer + 30) {
    mx = ux;
    my = uy;
  } else if (dist < b.prefer - 30) {
    mx = -ux + -uy * b.strafe;
    my = -uy + ux * b.strafe;
  } else {
    // na distancia certa: anda de lado (fica mais dificil de acertar)
    const radial = b.ranged ? 0 : 0.6;
    mx = -uy * b.strafe + ux * radial;
    my = ux * b.strafe + uy * radial;
  }

  // preso em parede/canto: anda numa direcao aleatoria por um instante
  b.stuckT += dt;
  if (b.stuckT >= 0.5) {
    const moved = Math.hypot(p.x - b.checkX, p.y - b.checkY);
    if (moved < 6 && (mx || my) && b.unstickT <= 0) {
      const a = Math.random() * Math.PI * 2;
      b.unstick = { x: Math.cos(a), y: Math.sin(a) };
      b.unstickT = 0.5;
    }
    b.stuckT = 0;
    b.checkX = p.x;
    b.checkY = p.y;
  }
  if (b.unstickT > 0) {
    b.unstickT -= dt;
    mx = b.unstick.x;
    my = b.unstick.y;
  }
  b.dir = steer(p, mx, my);
}

// Movimento do bot (no lugar da fila de comandos dos jogadores humanos).
function move(game, p, dt) {
  const speed = Physics.moveSpeed(p.char, game.moveState(p));
  if (speed <= 0) return;
  p.x += p.bot.dir.x * speed * dt;
  p.y += p.bot.dir.y * speed * dt;
  Physics.collideWalls(p, R);
}

module.exports = { makeBots, createBrain, update, move, hasLOS };
