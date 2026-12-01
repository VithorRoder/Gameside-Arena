// Relatorio de balanceamento: `npm run balance`
//
// 1. Tabela de personagens (DPS do golpe, vida efetiva)
// 2. Tempo para matar so no golpe (matriz atacante x defensor)
// 3. Tabela dos poderes por categoria, com alerta de quem foge da media
// 4. Simulacao Monte Carlo de duelos 1v1 com builds aleatorias -> taxa de vitoria
//    de cada personagem, de cada poder e matriz personagem x personagem.
//
// Usa as MESMAS formulas do jogo (shared/combat.js) e os mesmos dados
// (shared/characters.js, shared/powers.js). Mude os numeros la e rode de novo.
//
// Opcoes: node tools/balance.js [--duels=40000] [--seed=42]

const { CHARACTERS } = require('../shared/characters');
const { LIGHT, HEAVY, nominalDamage } = require('../shared/powers');
const Combat = require('../shared/combat');

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v];
  })
);
const DUELS = parseInt(args.duels, 10) || 40000;
const SEED = parseInt(args.seed, 10) || 42;

// Parametros do modelo de duelo (simplificacao de uma luta real)
const SIM = {
  dt: 0.05,
  maxTime: 90,
  meleeHit: 0.8, // chance base de um golpe corpo a corpo acertar
  // quem e mais rapido consegue esquivar/kitar: cada 100 de velocidade a mais do alvo
  // tira `speedDodge` da chance de acerto do golpe (minimo `minMeleeFactor` da chance base)
  speedDodge: 0.5,
  minMeleeFactor: 0.6,
  dotInterval: 0.5,
};

function meleeHitChance(att, def) {
  const diff = def.char.speed - att.char.speed;
  const factor = Math.max(SIM.minMeleeFactor, Math.min(1, 1 - (diff / 100) * SIM.speedDodge));
  return SIM.meleeHit * factor;
}
const FLAG_WR = 0.06; // alerta se a taxa de vitoria fugir mais de 6 pontos de 50%
const FLAG_DEV = 0.3; // alerta se o "dano/s" de um poder fugir 30% da media da categoria

// ---------- rng com semente (resultados reproduziveis) ----------
function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(SEED);
const pick = (arr) => arr[Math.floor(rng() * arr.length)];

// ---------- formatacao ----------
const pad = (s, n) => String(s).padEnd(n);
const lpad = (s, n) => String(s).padStart(n);
const pct = (v) => (v * 100).toFixed(1) + '%';
function table(headers, rows) {
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => String(r[i]).length)));
  const line = (r) => r.map((c, i) => (i === 0 ? pad(c, widths[i]) : lpad(c, widths[i]))).join('  ');
  console.log(line(headers));
  console.log(widths.map((w) => '-'.repeat(w)).join('  '));
  for (const r of rows) console.log(line(r));
  console.log();
}
function title(t) {
  console.log('\n=== ' + t + ' ' + '='.repeat(Math.max(0, 70 - t.length)));
}

// ---------- 1. personagens ----------
function expectedMeleeDps(c) {
  let mult = 1;
  if (c.passive.type === 'crit') mult = 1 + c.passive.chance * (c.passive.mult - 1);
  if (c.passive.type === 'rage') mult = 1 + c.passive.maxBonus * 0.5; // media ao longo da luta
  return (c.melee.dmg / c.melee.cd) * mult;
}
function effectiveHp(c) {
  return c.hp / Combat.incomingMult({ char: c });
}

title('PERSONAGENS');
table(
  ['Personagem', 'Vida', 'Vel', 'Golpe', 'CD', 'Alcance', 'DPS golpe', 'Vida efetiva', 'Passiva'],
  CHARACTERS.map((c) => [
    c.name,
    c.hp,
    c.speed,
    c.melee.dmg,
    c.melee.cd + 's',
    c.melee.range,
    expectedMeleeDps(c).toFixed(1),
    effectiveHp(c).toFixed(0),
    c.passive.type,
  ])
);

// ---------- 2. TTK so no golpe ----------
title('SEGUNDOS PARA MATAR SO COM GOLPE (linha ataca coluna, 100% de acerto, sem passivas de cura)');
table(
  ['Atacante \\ Alvo', ...CHARACTERS.map((c) => c.name.slice(0, 9))],
  CHARACTERS.map((a) => [
    a.name,
    ...CHARACTERS.map((d) => (effectiveHp(d) / expectedMeleeDps(a)).toFixed(1)),
  ])
);

// ---------- 3. poderes ----------
function powerRows(list) {
  const dps = list.map((p) => nominalDamage(p) / p.cd);
  const dmgPowers = dps.filter((v) => v > 0);
  const avg = dmgPowers.reduce((a, b) => a + b, 0) / dmgPowers.length;
  return {
    avg,
    rows: list.map((p, i) => {
      const dmg = nominalDamage(p);
      const util = [];
      if (p.slow) util.push('lento');
      if (p.stun) util.push('atordoa');
      if (p.root) util.push('prende');
      if (p.knockback) util.push('empurra');
      if (p.heal) util.push('cura ' + p.heal);
      if (p.shield) util.push('escudo ' + p.shield);
      if (p.drain) util.push('dreno');
      if (p.kind === 'blink' || p.kind === 'dash') util.push('mobilidade');
      const dev = dmg ? dps[i] / avg - 1 : 0;
      const flag = dmg && Math.abs(dev) > FLAG_DEV ? (dev > 0 ? '  << ACIMA' : '  << ABAIXO') : '';
      return [p.name, p.cd + 's', dmg || '-', dmg ? dps[i].toFixed(2) : '-', dmg ? (dev >= 0 ? '+' : '') + pct(dev) : '-', p.sim.hit != null ? pct(p.sim.hit) : '-', util.join(', ') + flag];
    }),
  };
}
for (const [name, list] of [['PODERES LEVES (Q)', LIGHT], ['PODERES FORTES (E)', HEAVY]]) {
  const { avg, rows } = powerRows(list);
  title(name + ` - media ${avg.toFixed(2)} dano/s nominal`);
  table(['Poder', 'CD', 'Dano', 'Dano/s', 'vs media', 'Acerto(sim)', 'Utilidade'], rows);
}

// ---------- 4. simulacao de duelos ----------
function makeFighter(char, light, heavy) {
  return {
    char,
    light,
    heavy,
    hp: char.hp,
    maxHp: char.hp,
    shield: 0,
    shieldT: 0,
    cd: { melee: rng() * char.melee.cd, light: 0, heavy: 0 },
    stunT: 0,
    disruptT: 0,
    dots: [],
    channel: null,
    dealt: 0,
  };
}

function hit(att, def, base, source, canCrit = true) {
  if (def.hp <= 0) return 0;
  const { damage } = Combat.computeHit(att, def, base, source, rng, canCrit);
  let dmg = damage;
  if (def.shield > 0) {
    const abs = Math.min(def.shield, dmg);
    def.shield -= abs;
    dmg -= abs;
  }
  def.hp -= dmg;
  const total = damage;
  att.dealt += total;
  const ls = Combat.lifestealRatio(att.char);
  if (ls) att.hp = Math.min(att.maxHp, att.hp + total * ls);
  return total;
}

function usePower(att, def, pw) {
  const s = pw.sim || {};
  if (pw.kind === 'heal') {
    att.hp = Math.min(att.maxHp, att.hp + pw.heal);
    return;
  }
  if (pw.kind === 'shield') {
    att.shield = pw.shield;
    att.shieldT = pw.duration;
    return;
  }
  const disrupt = (s.disrupt || 0) + (s.evade || 0);
  if (pw.kind === 'blink') {
    def.disruptT = Math.max(def.disruptT, disrupt);
    return;
  }
  if (pw.kind === 'channel_aoe') {
    att.channel = { pw, t: pw.duration, tickT: pw.duration / pw.ticks, interval: pw.duration / pw.ticks };
    return;
  }
  if (s.evade) def.disruptT = Math.max(def.disruptT, s.evade);

  const n = pw.count || 1;
  let landed = false;
  for (let i = 0; i < n; i++) {
    if (rng() >= (s.hit != null ? s.hit : 1)) continue;
    landed = true;
    let base = pw.dmg || 0;
    if (pw.executeRatio) base += pw.executeRatio * (def.maxHp - def.hp);
    if (pw.explode) base += pw.explode.dmg;
    if (base > 0) {
      const dealt = hit(att, def, base, 'power');
      if (pw.drain) att.hp = Math.min(att.maxHp, att.hp + dealt * pw.drain);
    }
    if (pw.poison) def.dots.push({ att, dps: pw.poison.dps, t: pw.poison.dur, acc: 0 });
  }
  if (landed) {
    if (pw.stun) def.stunT = Math.max(def.stunT, pw.stun);
    if (s.disrupt) def.disruptT = Math.max(def.disruptT, s.disrupt);
  }
}

function wantsPower(f, pw) {
  if (pw.kind === 'heal') return f.maxHp - f.hp >= pw.heal * 0.8;
  if (pw.kind === 'shield') return f.shield <= 0 && f.hp < f.maxHp * 0.95;
  return true;
}

function tickFighter(f, o, dt) {
  f.cd.melee -= dt;
  f.cd.light -= dt;
  f.cd.heavy -= dt;
  f.stunT -= dt;
  f.disruptT -= dt;
  if (f.shieldT > 0) {
    f.shieldT -= dt;
    if (f.shieldT <= 0) f.shield = 0;
  }
  // veneno recebido
  for (const d of f.dots) {
    d.t -= dt;
    d.acc += dt;
    while (d.acc >= SIM.dotInterval) {
      d.acc -= SIM.dotInterval;
      hit(d.att, f, d.dps * SIM.dotInterval, 'power', false);
    }
  }
  f.dots = f.dots.filter((d) => d.t > 0);
  f.hp = Math.min(f.maxHp, f.hp + Combat.regenPerSecond(f.char) * dt);

  if (f.stunT > 0) {
    f.channel = null;
    return;
  }
  if (f.channel) {
    const ch = f.channel;
    ch.t -= dt;
    ch.tickT -= dt;
    if (ch.tickT <= 0) {
      ch.tickT += ch.interval;
      if (rng() < ch.pw.sim.hit) hit(f, o, ch.pw.dmgPerTick, 'power');
    }
    if (ch.t <= 0) f.channel = null;
  }
  for (const slot of ['heavy', 'light']) {
    const pw = f[slot];
    if (f.cd[slot] <= 0 && !f.channel && wantsPower(f, pw)) {
      f.cd[slot] = Combat.powerCooldown(f.char, pw);
      usePower(f, o, pw);
    }
  }
  if (f.cd.melee <= 0 && f.disruptT <= 0) {
    f.cd.melee = f.char.melee.cd;
    if (rng() < meleeHitChance(f, o)) hit(f, o, f.char.melee.dmg, 'melee');
  }
}

function duel(a, b) {
  let t = 0;
  while (t < SIM.maxTime) {
    // ordem alternada para nao favorecer ninguem
    if (rng() < 0.5) {
      tickFighter(a, b, SIM.dt);
      tickFighter(b, a, SIM.dt);
    } else {
      tickFighter(b, a, SIM.dt);
      tickFighter(a, b, SIM.dt);
    }
    const ad = a.hp <= 0;
    const bd = b.hp <= 0;
    if (ad && bd) return { winner: 0, t };
    if (ad) return { winner: 2, t };
    if (bd) return { winner: 1, t };
    t += SIM.dt;
  }
  return { winner: 0, t };
}

function stat() {
  return { w: 0, n: 0 };
}
const byChar = Object.fromEntries(CHARACTERS.map((c) => [c.id, stat()]));
const byPower = Object.fromEntries([...LIGHT, ...HEAVY].map((p) => [p.id, stat()]));
const matrix = {};
for (const a of CHARACTERS) {
  matrix[a.id] = {};
  for (const b of CHARACTERS) matrix[a.id][b.id] = stat();
}
let totalTime = 0;
let draws = 0;

const t0 = Date.now();
for (let i = 0; i < DUELS; i++) {
  const ca = pick(CHARACTERS);
  let cb = pick(CHARACTERS);
  while (cb === ca) cb = pick(CHARACTERS);
  const a = makeFighter(ca, pick(LIGHT), pick(HEAVY));
  const b = makeFighter(cb, pick(LIGHT), pick(HEAVY));
  const r = duel(a, b);
  totalTime += r.t;
  if (r.winner === 0) draws++;
  for (const [f, won] of [[a, r.winner === 1 ? 1 : r.winner === 0 ? 0.5 : 0], [b, r.winner === 2 ? 1 : r.winner === 0 ? 0.5 : 0]]) {
    byChar[f.char.id].w += won;
    byChar[f.char.id].n++;
    byPower[f.light.id].w += won;
    byPower[f.light.id].n++;
    byPower[f.heavy.id].w += won;
    byPower[f.heavy.id].n++;
  }
  const wa = r.winner === 1 ? 1 : r.winner === 0 ? 0.5 : 0;
  matrix[ca.id][cb.id].w += wa;
  matrix[ca.id][cb.id].n++;
  matrix[cb.id][ca.id].w += 1 - wa;
  matrix[cb.id][ca.id].n++;
}

const wr = (s) => (s.n ? s.w / s.n : 0);
const flag = (v) => (v > 0.5 + FLAG_WR ? '  << FORTE DEMAIS' : v < 0.5 - FLAG_WR ? '  << FRACO DEMAIS' : '');

title(`SIMULACAO: ${DUELS} duelos 1v1 com builds aleatorias (seed ${SEED}, ${((Date.now() - t0) / 1000).toFixed(1)}s)`);
console.log(`Duracao media do duelo: ${(totalTime / DUELS).toFixed(1)}s   Empates: ${pct(draws / DUELS)}\n`);

table(
  ['Personagem', 'Vitorias', 'Alerta'],
  CHARACTERS.map((c) => [c.name, pct(wr(byChar[c.id])), flag(wr(byChar[c.id])).trim()])
);

for (const [name, list] of [['Poder leve', LIGHT], ['Poder forte', HEAVY]]) {
  table(
    [name, 'Vitorias', 'Alerta'],
    list
      .slice()
      .sort((x, y) => wr(byPower[y.id]) - wr(byPower[x.id]))
      .map((p) => [p.name, pct(wr(byPower[p.id])), flag(wr(byPower[p.id])).trim()])
  );
}

title('MATRIZ DE CONFRONTO (vitorias da linha contra a coluna)');
table(
  ['', ...CHARACTERS.map((c) => c.name.slice(0, 9))],
  CHARACTERS.map((a) => [a.name, ...CHARACTERS.map((b) => (a === b ? '-' : pct(wr(matrix[a.id][b.id]))))])
);

console.log('Obs: o duelo e um modelo simplificado (ficam em alcance de golpe, poderes acertam');
console.log('com a chance "sim.hit" de shared/powers.js, velocidade vira esquiva do golpe).');
console.log('Use como guia, e confirme jogando.');
