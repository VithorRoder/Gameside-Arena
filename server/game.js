// Simulacao autoritativa de uma partida.
// Modo 'pvp': todos contra todos. Modo 'pve': equipe de jogadores contra equipe de bots
// (server/bots.js); aliados nao causam dano entre si.
const C = require('../shared/config');
const { CHARACTERS_BY_ID } = require('../shared/characters');
const { POWERS_BY_ID } = require('../shared/powers');
const Combat = require('../shared/combat');
const Physics = require('../shared/physics');
const { castPower } = require('./powers');
const geo = require('./geometry');
const Bots = require('./bots');

const R = C.PLAYER_RADIUS;
const KNOCKBACK_DECAY = 8; // quanto maior, mais rapido o empurrao para
const DOT_INTERVAL = 0.5; // veneno aplica dano a cada 0,5s

// Comandos de movimento: o cliente manda 1 por MOVE_STEP. O servidor so aplica um
// comando se o jogador tiver "credito" de tempo real suficiente (evita speed hack
// mandando comandos a mais). O credito acumula no maximo MAX_MOVE_CREDIT, o que
// permite recuperar comandos que chegaram atrasados juntos por oscilacao da rede.
const MAX_MOVE_CREDIT = 0.25;
const MAX_INPUT_QUEUE = 10; // se a fila passar disso, os comandos mais velhos sao descartados

class Game {
  constructor(room, io, onEnd) {
    this.room = room;
    this.io = io;
    this.onEnd = onEnd;
    this.channel = 'room:' + room.id;
    this.players = new Map();
    this.projectiles = [];
    this.zones = [];
    this.fx = [];
    this.nextId = 1;
    this.time = 0;
    this.timeLeft = C.MATCH.timeLimit;
    this.over = false;
    this.mode = room.mode === 'pve' ? 'pve' : 'pvp';

    if (this.mode === 'pvp') {
      let i = 0;
      for (const rp of room.players.values()) {
        const sp = C.MAP.spawns[i++ % C.MAP.spawns.length];
        this.players.set(rp.id, this.makePlayer(rp, sp, null));
      }
    } else {
      // jogadores nascem na esquerda, bots na direita
      const humans = [...room.players.values()];
      const used = new Set(humans.map((h) => h.charId));
      const bots = Bots.makeBots(room.bots, used);
      this.teamKills = { players: 0, bots: 0 };
      this.teamKillLimit = C.PVE.teamKillBase + C.PVE.teamKillPerMember * (Math.max(humans.length, bots.length) - 1);
      humans.forEach((rp, i) => this.players.set(rp.id, this.makePlayer(rp, this.teamSpawn(120, i, humans.length), 'players')));
      bots.forEach((bp, i) => {
        const p = this.makePlayer(bp, this.teamSpawn(C.MAP.width - 120, i, bots.length), 'bots');
        p.bot = Bots.createBrain(p, room.difficulty);
        this.players.set(p.id, p);
      });
    }
  }

  teamSpawn(x, i, n) {
    const top = 120;
    const bottom = C.MAP.height - 120;
    return { x, y: n <= 1 ? C.MAP.height / 2 : top + ((bottom - top) * i) / (n - 1) };
  }

  makePlayer(rp, sp, team) {
    const char = CHARACTERS_BY_ID[rp.charId];
    return {
      id: rp.id,
      name: rp.name,
      team, // null no PvP (todos contra todos) | 'players' | 'bots'
      bot: null, // cerebro do bot (so no PvE)
      char,
      light: POWERS_BY_ID[rp.light],
      heavy: POWERS_BY_ID[rp.heavy],
      x: sp.x,
      y: sp.y,
      aim: 0,
      hp: char.hp,
      maxHp: char.hp,
      alive: true,
      respawnT: 0,
      invulnT: C.SPAWN_INVULN,
      kills: 0,
      deaths: 0,
      damageDealt: 0,
      input: { atk: false, ax: sp.x, ay: sp.y },
      moveQueue: [], // comandos de movimento ainda nao aplicados
      moveCredit: 0,
      lastSeq: 0, // ultimo comando aplicado (o cliente usa para reconciliar a previsao)
      cd: { melee: 0, light: 0, heavy: 0 },
      shield: 0,
      shieldT: 0,
      slowT: 0,
      slowMult: 1,
      stunT: 0,
      rootT: 0,
      dots: [],
      kvx: 0,
      kvy: 0,
      dash: null,
      channel: null,
    };
  }

  // ---------- ciclo de vida ----------

  start() {
    this.io.to(this.channel).emit('gameStart', this.meta());
    this.lastT = Date.now();
    this.interval = setInterval(() => this.step(), 1000 / C.TICK_RATE);
  }

  stop() {
    clearInterval(this.interval);
    clearTimeout(this.endTimeout);
  }

  meta() {
    return {
      map: C.MAP,
      mode: this.mode,
      teamKillLimit: this.teamKillLimit || null,
      players: [...this.players.values()].map((p) => ({
        id: p.id,
        name: p.name,
        team: p.team,
        bot: !!p.bot,
        charId: p.char.id,
        light: p.light.id,
        heavy: p.heavy.id,
      })),
    };
  }

  step() {
    const now = Date.now();
    const dt = Math.min((now - this.lastT) / 1000, 0.1);
    this.lastT = now;
    if (!this.over) this.update(dt);
    this.broadcast();
  }

  finish(reason) {
    if (this.over) return;
    this.over = true;
    const scores = [...this.players.values()]
      .map((p) => ({
        id: p.id,
        name: p.name,
        team: p.team,
        bot: !!p.bot,
        charId: p.char.id,
        kills: p.kills,
        deaths: p.deaths,
        damage: Math.round(p.damageDealt),
      }))
      .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || b.damage - a.damage);
    const end = { reason, scores, winnerId: scores[0] && scores[0].id, mode: this.mode };
    if (this.mode === 'pve') {
      const tk = this.teamKills;
      end.teamKills = tk;
      end.winnerTeam = tk.players > tk.bots ? 'players' : tk.bots > tk.players ? 'bots' : null;
      if (reason === 'abandon') end.winnerTeam = 'bots';
    }
    this.io.to(this.channel).emit('gameEnd', end);
    this.endTimeout = setTimeout(() => {
      this.stop();
      this.onEnd();
    }, C.MATCH.endScreenTime * 1000);
  }

  removePlayer(id) {
    this.players.delete(id);
    this.zones = this.zones.filter((z) => z.owner !== id);
    if (this.mode === 'pve') {
      if (![...this.players.values()].some((p) => !p.bot)) this.finish('abandon');
    } else if (this.players.size < C.MIN_PLAYERS_TO_START) this.finish('abandon');
  }

  // ---------- entrada ----------

  handleInput(id, inp) {
    const p = this.players.get(id);
    if (!p || !inp || p.bot) return;
    // ataque e mira: vale sempre o ultimo recebido
    p.input.atk = !!inp.atk;
    if (Number.isFinite(inp.ax) && Number.isFinite(inp.ay)) {
      p.input.ax = inp.ax;
      p.input.ay = inp.ay;
    }
    // movimento: cada mensagem e um comando de MOVE_STEP segundos
    p.moveQueue.push({ s: Number.isFinite(inp.s) ? inp.s : null, u: !!inp.u, d: !!inp.d, l: !!inp.l, r: !!inp.r });
    if (p.moveQueue.length > MAX_INPUT_QUEUE) {
      const dropped = p.moveQueue.splice(0, p.moveQueue.length - MAX_INPUT_QUEUE);
      const last = dropped[dropped.length - 1];
      if (last.s != null) p.lastSeq = last.s;
    }
  }

  // Aplica os comandos de movimento da fila que couberem no credito de tempo.
  // Comandos sao consumidos (e confirmados) mesmo quando o jogador nao pode andar
  // (atordoado, preso, em investida, morto), senao o cliente ficaria esperando.
  processMoves(p, dt) {
    p.moveCredit = Math.min(MAX_MOVE_CREDIT, p.moveCredit + dt);
    const step = Physics.MOVE_STEP;
    while (p.moveQueue.length && p.moveCredit >= step - 1e-6) {
      const cmd = p.moveQueue.shift();
      p.moveCredit -= step;
      if (cmd.s != null) p.lastSeq = cmd.s;
      const speed = p.alive ? Physics.moveSpeed(p.char, this.moveState(p)) : 0;
      if (speed > 0) Physics.applyMove(p, cmd, speed, step);
    }
  }

  moveState(p) {
    return {
      stunned: p.stunT > 0,
      rooted: p.rootT > 0,
      dashing: !!p.dash,
      slowMult: p.slowT > 0 ? p.slowMult : 1,
      channelMult: p.channel ? p.channel.power.moveMult : 1,
    };
  }

  handleAction(id, act) {
    const p = this.players.get(id);
    if (!p || !act || this.over || !p.alive) return;
    if (act.type !== 'light' && act.type !== 'heavy') return;
    if (Number.isFinite(act.ax) && Number.isFinite(act.ay)) {
      p.input.ax = act.ax;
      p.input.ay = act.ay;
    }
    if (p.stunT > 0 || p.channel || p.dash) return;
    if (p.cd[act.type] > 0) return;
    const pw = p[act.type];
    const dx = p.input.ax - p.x;
    const dy = p.input.ay - p.y;
    const aim = { angle: Math.atan2(dy, dx), dist: Math.hypot(dx, dy) };
    p.aim = aim.angle;
    castPower(this, p, pw, aim);
    p.cd[act.type] = Combat.powerCooldown(p.char, pw);
  }

  // ---------- simulacao ----------

  update(dt) {
    this.time += dt;
    this.timeLeft -= dt;
    for (const p of this.players.values()) this.updatePlayer(p, dt);
    this.updateProjectiles(dt);
    this.updateZones(dt);
    if (this.timeLeft <= 0) this.finish('time');
  }

  updatePlayer(p, dt) {
    if (!p.alive) {
      if (!p.bot) this.processMoves(p, dt); // so confirma os comandos
      p.respawnT -= dt;
      if (p.respawnT <= 0) this.respawn(p);
      return;
    }

    p.cd.melee = Math.max(0, p.cd.melee - dt);
    p.cd.light = Math.max(0, p.cd.light - dt);
    p.cd.heavy = Math.max(0, p.cd.heavy - dt);
    p.invulnT = Math.max(0, p.invulnT - dt);
    p.stunT = Math.max(0, p.stunT - dt);
    p.rootT = Math.max(0, p.rootT - dt);
    if (p.shieldT > 0) {
      p.shieldT -= dt;
      if (p.shieldT <= 0) p.shield = 0;
    }
    if (p.slowT > 0) {
      p.slowT -= dt;
      if (p.slowT <= 0) p.slowMult = 1;
    }

    // IA dos bots (mira, golpe, poderes e direcao de movimento)
    if (p.bot) Bots.update(this, p, dt);

    // veneno
    for (const d of p.dots) {
      d.t -= dt;
      d.acc += dt;
      while (d.acc >= DOT_INTERVAL && p.alive) {
        d.acc -= DOT_INTERVAL;
        this.dealDamage(this.players.get(d.owner) || null, p, d.dps * DOT_INTERVAL, 'power', false);
      }
    }
    if (!p.alive) return;
    p.dots = p.dots.filter((d) => d.t > 0);

    // regeneracao (Druida)
    const regen = Combat.regenPerSecond(p.char);
    if (regen > 0) p.hp = Math.min(p.maxHp, p.hp + regen * dt);

    // canalizacao (Furacao)
    if (p.channel) {
      const ch = p.channel;
      ch.t -= dt;
      ch.tickT -= dt;
      if (ch.tickT <= 0) {
        ch.tickT += ch.interval;
        this.areaDamage(p, p.x, p.y, ch.power.radius, ch.power.dmgPerTick, ch.power);
        this.fx.push({ k: 'ring', x: p.x, y: p.y, r: ch.power.radius, c: ch.power.color });
      }
      if (ch.t <= 0) p.channel = null;
    }

    // movimento
    if (p.dash) {
      const ds = p.dash;
      p.x += ds.vx * dt;
      p.y += ds.vy * dt;
      for (const e of this.enemiesOf(p)) {
        if (ds.hit.has(e.id)) continue;
        if (Math.hypot(e.x - p.x, e.y - p.y) <= R * 2 + 4) {
          ds.hit.add(e.id);
          this.dealDamage(p, e, ds.power.dmg, 'power');
        }
      }
      ds.t -= dt;
      if (ds.t <= 0) p.dash = null;
    }
    if (p.bot) Bots.move(this, p, dt);
    else this.processMoves(p, dt);
    if (p.kvx || p.kvy) {
      p.x += p.kvx * dt;
      p.y += p.kvy * dt;
      const decay = Math.exp(-KNOCKBACK_DECAY * dt);
      p.kvx *= decay;
      p.kvy *= decay;
      if (Math.abs(p.kvx) < 5) p.kvx = 0;
      if (Math.abs(p.kvy) < 5) p.kvy = 0;
    }
    geo.collideWalls(p, R);

    p.aim = Math.atan2(p.input.ay - p.y, p.input.ax - p.x);

    // golpe corpo a corpo (segurar o botao esquerdo)
    if (p.input.atk && p.cd.melee <= 0 && p.stunT <= 0 && !p.dash) this.melee(p);
  }

  melee(p) {
    const m = p.char.melee;
    p.cd.melee = m.cd;
    const reach = m.range + R;
    const half = (C.MELEE_ARC_DEG / 2) * (Math.PI / 180);
    for (const e of this.enemiesOf(p)) {
      const dx = e.x - p.x;
      const dy = e.y - p.y;
      const d = Math.hypot(dx, dy);
      if (d > reach) continue;
      if (d > 1 && geo.angleDiff(Math.atan2(dy, dx), p.aim) > half) continue;
      this.dealDamage(p, e, m.dmg, 'melee');
    }
    this.fx.push({ k: 'swing', x: p.x, y: p.y, a: p.aim, r: reach, w: C.MELEE_ARC_DEG, c: '#ffffff' });
  }

  updateProjectiles(dt) {
    const keep = [];
    for (const pr of this.projectiles) {
      pr.x += pr.vx * dt;
      pr.y += pr.vy * dt;
      pr.life -= dt;
      let dead = false;

      if (geo.pointBlocked(pr.x, pr.y)) {
        dead = true;
      } else {
        const owner = this.players.get(pr.owner) || null;
        for (const e of this.players.values()) {
          if (!e.alive || pr.hit.has(e.id) || !this.hostile(pr.owner, pr.team, e)) continue;
          if (Math.hypot(e.x - pr.x, e.y - pr.y) > R + pr.r) continue;
          pr.hit.add(e.id);
          const pw = pr.power;
          if (pw.dmg > 0) {
            const dealt = this.dealDamage(owner, e, pw.dmg, 'power');
            if (pw.drain && owner && owner.alive) this.heal(owner, dealt * pw.drain);
          }
          this.applyStatus(owner, e, pw);
          if (!pw.pierce) {
            dead = true;
            break;
          }
        }
      }
      if (pr.life <= 0) dead = true;

      if (dead) {
        if (pr.power.explode) {
          const owner = this.players.get(pr.owner) || null;
          this.areaDamage(owner, pr.x, pr.y, pr.power.explode.radius, pr.power.explode.dmg, null, pr.owner, pr.team);
          this.fx.push({ k: 'boom', x: pr.x, y: pr.y, r: pr.power.explode.radius, c: pr.power.color });
        }
      } else {
        keep.push(pr);
      }
    }
    this.projectiles = keep;
  }

  updateZones(dt) {
    const keep = [];
    for (const z of this.zones) {
      const owner = this.players.get(z.owner) || null;
      let done = false;
      if (z.type === 'meteor') {
        z.t -= dt;
        if (z.t <= 0) {
          this.areaDamage(owner, z.x, z.y, z.r, z.power.dmg, z.power, z.owner, z.team);
          this.fx.push({ k: 'boom', x: z.x, y: z.y, r: z.r, c: z.power.color });
          done = true;
        }
      } else if (z.type === 'mine') {
        z.armT -= dt;
        z.life -= dt;
        if (z.armT <= 0) {
          for (const e of this.players.values()) {
            if (!e.alive || !this.hostile(z.owner, z.team, e)) continue;
            if (Math.hypot(e.x - z.x, e.y - z.y) <= z.power.trigger + R) {
              this.areaDamage(owner, z.x, z.y, z.r, z.power.dmg, z.power, z.owner, z.team);
              this.fx.push({ k: 'boom', x: z.x, y: z.y, r: z.r, c: z.power.color });
              done = true;
              break;
            }
          }
        }
        if (z.life <= 0) done = true;
      }
      if (!done) keep.push(z);
    }
    this.zones = keep;
  }

  // ---------- combate ----------

  // e pode ser atingido por algo do dono ownerId / equipe ownerTeam? (team null = todos contra todos)
  hostile(ownerId, ownerTeam, e) {
    if (e.id === ownerId) return false;
    return !ownerTeam || e.team !== ownerTeam;
  }

  enemiesOf(p) {
    const out = [];
    for (const e of this.players.values()) if (e.alive && this.hostile(p.id, p.team, e)) out.push(e);
    return out;
  }

  // Dano em area. ownerId/ownerTeam permitem excluir o dono (e aliados) mesmo que ele ja tenha saido.
  areaDamage(src, x, y, radius, dmg, power, ownerId, ownerTeam) {
    const exId = src ? src.id : ownerId;
    const exTeam = src ? src.team : ownerTeam;
    for (const e of this.players.values()) {
      if (!e.alive || !this.hostile(exId, exTeam, e)) continue;
      const dx = e.x - x;
      const dy = e.y - y;
      if (Math.hypot(dx, dy) > radius + R) continue;
      this.dealDamage(src, e, dmg, 'power');
      if (power) {
        this.applyStatus(src, e, power);
        if (power.knockback) {
          const d = Math.hypot(dx, dy) || 1;
          e.kvx += (dx / d) * power.knockback;
          e.kvy += (dy / d) * power.knockback;
        }
      }
    }
  }

  applyStatus(src, e, pw) {
    if (!e.alive || e.invulnT > 0) return;
    if (pw.slow) {
      // mantem a lentidao mais forte
      if (pw.slow.mult <= e.slowMult || e.slowT <= 0) e.slowMult = pw.slow.mult;
      e.slowT = Math.max(e.slowT, pw.slow.dur);
    }
    if (pw.stun) {
      e.stunT = Math.max(e.stunT, pw.stun);
      e.channel = null;
      e.dash = null;
    }
    if (pw.root) e.rootT = Math.max(e.rootT, pw.root);
    if (pw.poison && src) {
      e.dots.push({ owner: src.id, dps: pw.poison.dps, t: pw.poison.dur, acc: 0 });
    }
  }

  // Aplica dano passando pelas formulas de shared/combat.js. Retorna o dano efetivo.
  dealDamage(src, target, base, source, canCrit = true) {
    if (!target.alive || target.invulnT > 0) return 0;
    if (src && !this.hostile(src.id, src.team, target)) return 0;
    const res = src
      ? Combat.computeHit(src, target, base, source, Math.random, canCrit)
      : { damage: base * Combat.incomingMult(target), crit: false };
    let dmg = res.damage;
    if (src && src.bot) dmg *= src.bot.dmgMult; // dificuldade dos bots
    let absorbed = 0;
    if (target.shield > 0) {
      absorbed = Math.min(target.shield, dmg);
      target.shield -= absorbed;
      dmg -= absorbed;
    }
    target.hp -= dmg;
    const total = dmg + absorbed;

    this.fx.push({ k: 'dmg', x: target.x, y: target.y - 20, v: Math.round(total * 10) / 10, crit: res.crit });

    if (src) {
      src.damageDealt += total;
      const ls = Combat.lifestealRatio(src.char);
      if (ls > 0 && src.alive) this.heal(src, total * ls, true);
    }
    if (target.hp <= 0) this.kill(target, src);
    return total;
  }

  heal(p, amount, quiet = false) {
    if (!p.alive || amount <= 0) return;
    const before = p.hp;
    p.hp = Math.min(p.maxHp, p.hp + amount);
    const healed = p.hp - before;
    if (!quiet || healed >= 2) this.fx.push({ k: 'heal', x: p.x, y: p.y - 30, v: Math.round(healed) });
  }

  kill(target, src) {
    target.hp = 0;
    target.alive = false;
    target.respawnT = C.RESPAWN_TIME;
    target.deaths++;
    target.dash = null;
    target.channel = null;
    target.dots = [];
    target.shield = 0;
    target.kvx = target.kvy = 0;
    this.fx.push({ k: 'kill', killer: src ? src.id : null, victim: target.id });
    this.fx.push({ k: 'boom', x: target.x, y: target.y, r: 30, c: '#ffffff' });
    if (src && src.id !== target.id) {
      src.kills++;
      if (this.mode === 'pve') {
        if (src.team) this.teamKills[src.team]++;
        if (this.teamKills[src.team] >= this.teamKillLimit) this.finish('kills');
      } else if (src.kills >= C.MATCH.killLimit) this.finish('kills');
    }
  }

  respawn(p) {
    // escolhe o ponto de nascimento mais longe dos inimigos vivos
    let best = C.MAP.spawns[0];
    let bestScore = -1;
    for (const sp of C.MAP.spawns) {
      let nearest = Infinity;
      for (const e of this.players.values()) {
        if (!e.alive || !this.hostile(p.id, p.team, e)) continue;
        nearest = Math.min(nearest, Math.hypot(e.x - sp.x, e.y - sp.y));
      }
      if (nearest > bestScore) {
        bestScore = nearest;
        best = sp;
      }
    }
    Object.assign(p, {
      x: best.x,
      y: best.y,
      hp: p.maxHp,
      alive: true,
      invulnT: C.SPAWN_INVULN,
      shield: 0,
      shieldT: 0,
      slowT: 0,
      slowMult: 1,
      stunT: 0,
      rootT: 0,
      dots: [],
      kvx: 0,
      kvy: 0,
      dash: null,
      channel: null,
    });
    p.cd.melee = 0;
  }

  // ---------- rede ----------

  broadcast() {
    const r1 = (v) => Math.round(v * 10) / 10;
    const snap = {
      t: Math.max(0, Math.ceil(this.timeLeft)),
      ts: this.teamKills ? [this.teamKills.players, this.teamKills.bots] : undefined,
      p: [...this.players.values()].map((p) => ({
        id: p.id,
        x: r1(p.x),
        y: r1(p.y),
        sq: p.lastSeq,
        a: r1(p.aim),
        hp: r1(p.hp),
        mhp: p.maxHp,
        sh: Math.round(p.shield),
        al: p.alive ? 1 : 0,
        rt: p.alive ? 0 : r1(p.respawnT),
        inv: p.invulnT > 0 ? 1 : 0,
        st: p.stunT > 0 ? 1 : 0,
        ro: p.rootT > 0 ? 1 : 0,
        sl: p.slowT > 0 ? 1 : 0,
        sm: p.slowT > 0 ? p.slowMult : 1,
        da: p.dash ? 1 : 0,
        po: p.dots.length > 0 ? 1 : 0,
        ch: p.channel ? 1 : 0,
        cd: [r1(p.cd.melee), r1(p.cd.light), r1(p.cd.heavy)],
        k: p.kills,
        d: p.deaths,
      })),
      pr: this.projectiles.map((pr) => ({ x: Math.round(pr.x), y: Math.round(pr.y), r: pr.r, c: pr.power.color })),
      z: this.zones.map((z) => ({
        x: Math.round(z.x),
        y: Math.round(z.y),
        r: z.r,
        k: z.type,
        c: z.power.color,
        o: z.owner,
        f: z.type === 'meteor' ? r1(1 - z.t / z.total) : z.armT <= 0 ? 1 : 0,
      })),
      fx: this.fx,
    };
    this.fx = [];
    this.io.to(this.channel).emit('state', snap);
  }
}

module.exports = Game;
