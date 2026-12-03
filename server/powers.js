// Execucao dos poderes no servidor, por "kind" (ver shared/powers.js).
const C = require('../shared/config');
const geo = require('./geometry');

const R = C.PLAYER_RADIUS;

const KINDS = {
  projectile(game, p, pw, aim) {
    const n = pw.count || 1;
    const spread = pw.spread || 0;
    for (let i = 0; i < n; i++) {
      const a = aim.angle + (i - (n - 1) / 2) * spread;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      game.projectiles.push({
        id: game.nextId++,
        owner: p.id,
        team: p.team,
        power: pw,
        x: p.x + cos * (R + 2),
        y: p.y + sin * (R + 2),
        vx: cos * pw.speed,
        vy: sin * pw.speed,
        r: pw.radius,
        life: pw.range / pw.speed,
        hit: new Set(),
      });
    }
  },

  dash(game, p, pw, aim) {
    const speed = pw.distance / pw.duration;
    p.dash = {
      vx: Math.cos(aim.angle) * speed,
      vy: Math.sin(aim.angle) * speed,
      t: pw.duration,
      power: pw,
      hit: new Set(),
    };
    p.channel = null;
  },

  aoe_self(game, p, pw) {
    game.areaDamage(p, p.x, p.y, pw.radius, pw.dmg, pw);
    game.fx.push({ k: 'boom', x: p.x, y: p.y, r: pw.radius, c: pw.color });
  },

  cone(game, p, pw, aim) {
    const half = (pw.angle / 2) * (Math.PI / 180);
    for (const e of game.enemiesOf(p)) {
      const dx = e.x - p.x;
      const dy = e.y - p.y;
      const d = Math.hypot(dx, dy);
      if (d > pw.range + R) continue;
      if (d > 1 && geo.angleDiff(Math.atan2(dy, dx), aim.angle) > half) continue;
      let base = pw.dmg;
      if (pw.executeRatio) base += pw.executeRatio * (e.maxHp - e.hp);
      game.dealDamage(p, e, base, 'power');
      game.applyStatus(p, e, pw);
      if (pw.knockback && d > 0.01) {
        e.kvx += (dx / d) * pw.knockback;
        e.kvy += (dy / d) * pw.knockback;
      }
    }
    game.fx.push({ k: 'cone', x: p.x, y: p.y, a: aim.angle, r: pw.range + R, w: pw.angle, c: pw.color });
  },

  heal(game, p, pw) {
    game.heal(p, pw.heal);
    game.fx.push({ k: 'ring', x: p.x, y: p.y, r: 26, c: pw.color });
  },

  shield(game, p, pw) {
    p.shield = pw.shield;
    p.shieldT = pw.duration;
    game.fx.push({ k: 'ring', x: p.x, y: p.y, r: 24, c: pw.color });
  },

  blink(game, p, pw, aim) {
    const dist = Math.min(pw.distance, Math.max(aim.dist, 20));
    const dx = Math.cos(aim.angle);
    const dy = Math.sin(aim.angle);
    const free = geo.raycast(p.x, p.y, dx, dy, dist, R);
    game.fx.push({ k: 'ring', x: p.x, y: p.y, r: 18, c: pw.color });
    p.x += dx * free;
    p.y += dy * free;
    geo.collideWalls(p, R);
    game.fx.push({ k: 'ring', x: p.x, y: p.y, r: 18, c: pw.color });
  },

  delayed_aoe(game, p, pw, aim) {
    const dist = Math.min(pw.castRange, aim.dist);
    game.zones.push({
      id: game.nextId++,
      type: 'meteor',
      owner: p.id,
      team: p.team,
      power: pw,
      x: geo.clamp(p.x + Math.cos(aim.angle) * dist, 0, C.MAP.width),
      y: geo.clamp(p.y + Math.sin(aim.angle) * dist, 0, C.MAP.height),
      r: pw.radius,
      t: pw.delay,
      total: pw.delay,
    });
  },

  beam(game, p, pw, aim) {
    const dx = Math.cos(aim.angle);
    const dy = Math.sin(aim.angle);
    const len = geo.raycast(p.x, p.y, dx, dy, pw.range);
    const x2 = p.x + dx * len;
    const y2 = p.y + dy * len;
    for (const e of game.enemiesOf(p)) {
      if (geo.distToSegment(e.x, e.y, p.x, p.y, x2, y2) <= pw.width / 2 + R) {
        game.dealDamage(p, e, pw.dmg, 'power');
        game.applyStatus(p, e, pw);
      }
    }
    game.fx.push({ k: 'beam', x: p.x, y: p.y, x2, y2, w: pw.width, c: pw.color });
  },

  channel_aoe(game, p, pw) {
    const interval = pw.duration / pw.ticks;
    p.channel = { power: pw, t: pw.duration, tickT: interval, interval };
  },

  mine(game, p, pw) {
    const mine = game.zones.filter((z) => z.type === 'mine' && z.owner === p.id);
    if (mine.length >= pw.maxActive) {
      const oldest = mine[0];
      game.zones.splice(game.zones.indexOf(oldest), 1);
    }
    game.zones.push({
      id: game.nextId++,
      type: 'mine',
      owner: p.id,
      team: p.team,
      power: pw,
      x: p.x,
      y: p.y,
      r: pw.radius,
      armT: pw.armTime,
      life: pw.life,
    });
  },
};

// aim = { angle, dist } (direcao e distancia ate o cursor)
function castPower(game, p, pw, aim) {
  const fn = KINDS[pw.kind];
  if (!fn) throw new Error('Poder sem implementacao: ' + pw.kind);
  fn(game, p, pw, aim);
}

module.exports = { castPower, KINDS };
