// Cliente da partida: entrada (WASD + mouse + Q/E) e renderizacao no canvas.
// O servidor e autoritativo; aqui so desenhamos o ultimo estado recebido (com suavizacao).
(function () {
  const CFG = window.GameConfig;
  const { CHARACTERS_BY_ID } = window.GameCharacters;
  const { POWERS_BY_ID } = window.GamePowers;
  const Combat = window.GameCombat;
  const Physics = window.GamePhysics;

  const canvas = document.getElementById('game-canvas');
  const g = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;
  const R = CFG.PLAYER_RADIUS;
  const SPRITE_SCALE = 3;

  let socket = null;
  let myId = null;
  let meta = null; // { map, players: [{id,name,charId,light,heavy}] }
  let info = {}; // id -> meta do jogador (+ char, light, heavy)
  let snap = null;
  let smooth = {}; // id -> {x,y} posicao suavizada
  let fx = [];
  let feed = [];
  let running = false;
  let ended = false;
  let rafId = 0;
  let inputTimer = 0;
  let lastFrame = 0;
  let cam = { x: 0, y: 0 };

  const keys = { u: false, d: false, l: false, r: false };
  const mouse = { x: W / 2, y: H / 2, down: false };

  // ---------- entrada ----------

  const KEYMAP = { KeyW: 'u', KeyS: 'd', KeyA: 'l', KeyD: 'r' };

  function onKeyDown(e) {
    if (!running) return;
    if (KEYMAP[e.code]) {
      keys[KEYMAP[e.code]] = true;
      e.preventDefault();
    } else if (!e.repeat && (e.code === 'KeyQ' || e.code === 'Digit1')) {
      action('light');
    } else if (!e.repeat && (e.code === 'KeyE' || e.code === 'Digit2')) {
      action('heavy');
    }
  }
  function onKeyUp(e) {
    if (KEYMAP[e.code]) keys[KEYMAP[e.code]] = false;
  }
  function onBlur() {
    keys.u = keys.d = keys.l = keys.r = false;
    mouse.down = false;
  }
  function onMouseMove(e) {
    const rect = canvas.getBoundingClientRect();
    mouse.x = ((e.clientX - rect.left) * W) / rect.width;
    mouse.y = ((e.clientY - rect.top) * H) / rect.height;
  }
  function onMouseDown(e) {
    onMouseMove(e);
    if (e.button === 0) {
      mouse.down = true;
    } else if (e.button === 2) {
      action('heavy'); // botao direito tambem solta o poder forte
    }
  }
  function onMouseUp(e) {
    if (e.button === 0) {
      mouse.down = false;
    }
  }

  // ---------- equipes (modo contra bots) ----------

  const ALLY_COLOR = '#7ee0a0';
  const ENEMY_COLOR = '#ff8a8a';
  const isPve = () => !!meta && meta.mode === 'pve';
  // id e aliado do jogador local? (no PvP ninguem e aliado)
  function isAlly(id) {
    if (!isPve() || !info[id] || !info[myId]) return false;
    return info[id].team === info[myId].team;
  }
  function nameColor(id) {
    if (id === myId) return '#f5a623';
    if (!isPve()) return '#e6e6ef';
    return isAlly(id) ? ALLY_COLOR : ENEMY_COLOR;
  }

  function aimWorld() {
    return { ax: Math.round(mouse.x + cam.x), ay: Math.round(mouse.y + cam.y) };
  }

  // ---------- rede (com atraso simulado opcional para testes: ?lag=150) ----------

  const params = new URLSearchParams(location.search);
  const FAKE_LAG = Math.max(0, Number(params.get('lag')) || 0); // ms de ida e volta
  const PREDICT = params.get('pred') !== '0'; // ?pred=0 desliga a previsao (para comparar)
  let ping = 0;
  let pingTimer = 0;

  function send(ev, data, ack) {
    const go = () => socket && socket.emit(ev, data, ack);
    if (FAKE_LAG) setTimeout(go, FAKE_LAG / 2);
    else go();
  }

  function measurePing() {
    const t0 = performance.now();
    send('latency', {}, () => {
      const finish = () => (ping = Math.round(performance.now() - t0));
      if (FAKE_LAG) setTimeout(finish, FAKE_LAG / 2);
      else finish();
    });
  }

  // ---------- previsao de movimento ----------
  //
  // O cliente aplica o proprio movimento na hora (mesma funcao do servidor, shared/physics.js)
  // e guarda os comandos ainda nao confirmados. A cada snapshot, parte da posicao oficial do
  // servidor e reaplica os comandos pendentes. Diferencas viram um "offset" que some aos poucos,
  // entao correcoes pequenas nao dao tranco. Dano, vida e acertos continuam so no servidor.

  const STEP = Physics.MOVE_STEP;
  const SNAP_DISTANCE = 120; // acima disso (respawn, teleporte) a correcao e instantanea
  const pred = {
    active: false,
    seq: 0,
    pending: [],
    prev: { x: 0, y: 0 },
    cur: { x: 0, y: 0 },
    off: { x: 0, y: 0 },
    stepAt: 0,
    state: {},
  };

  function resetPrediction() {
    pred.active = false;
    pred.pending = [];
    pred.off.x = pred.off.y = 0;
  }

  function predictStep(pos, cmd) {
    const speed = Physics.moveSpeed(info[myId].char, pred.state);
    if (speed > 0) Physics.applyMove(pos, cmd, speed, STEP);
  }

  function inputStep() {
    if (!running || !socket) return;
    const a = aimWorld();
    const move = !ended;
    const cmd = { s: ++pred.seq, u: move && keys.u, d: move && keys.d, l: move && keys.l, r: move && keys.r };
    if (PREDICT && pred.active) {
      pred.prev.x = pred.cur.x;
      pred.prev.y = pred.cur.y;
      predictStep(pred.cur, cmd);
      pred.stepAt = performance.now();
      pred.pending.push(cmd);
      if (pred.pending.length > 90) pred.pending.shift();
    }
    send('input', { s: cmd.s, u: cmd.u, d: cmd.d, l: cmd.l, r: cmd.r, atk: mouse.down && !ended, ax: a.ax, ay: a.ay });
  }

  // chamado a cada snapshot do servidor
  function reconcile(me) {
    const heavy = info[myId].heavyP;
    pred.state = {
      stunned: !!me.st,
      rooted: !!me.ro,
      dashing: !!me.da,
      slowMult: me.sm || 1,
      channelMult: me.ch ? heavy.moveMult || 1 : 1,
    };
    pred.pending = pred.pending.filter((c) => c.s > me.sq);
    if (!me.al || !PREDICT) {
      resetPrediction();
      pred.cur.x = pred.prev.x = me.x;
      pred.cur.y = pred.prev.y = me.y;
      return;
    }
    const pos = { x: me.x, y: me.y };
    for (const c of pred.pending) predictStep(pos, c);
    if (!pred.active) {
      pred.active = true;
      pred.cur = pos;
      pred.prev = { x: pos.x, y: pos.y };
      pred.off.x = pred.off.y = 0;
      return;
    }
    const dx = pos.x - pred.cur.x;
    const dy = pos.y - pred.cur.y;
    if (Math.hypot(dx, dy) > SNAP_DISTANCE) {
      pred.off.x = pred.off.y = 0;
      pred.prev = { x: pos.x, y: pos.y };
    } else {
      // mantem o que esta na tela e deixa o offset levar ate a posicao certa aos poucos
      pred.off.x -= dx;
      pred.off.y -= dy;
      pred.prev.x += dx;
      pred.prev.y += dy;
    }
    pred.cur = pos;
  }

  // posicao do proprio jogador para desenhar (interpolada entre passos + correcao suave)
  function myDrawPos(now) {
    const t = Math.min(1, (now - pred.stepAt) / (STEP * 1000));
    return {
      x: pred.prev.x + (pred.cur.x - pred.prev.x) * t + pred.off.x,
      y: pred.prev.y + (pred.cur.y - pred.prev.y) * t + pred.off.y,
    };
  }

  function action(type) {
    if (!running || !socket || ended) return;
    const a = aimWorld();
    send('action', { type, ax: a.ax, ay: a.ay });
  }

  // ---------- ciclo ----------

  function start(sock, m, id) {
    socket = sock;
    myId = id;
    meta = m;
    info = {};
    for (const p of m.players) {
      info[p.id] = Object.assign({}, p, {
        char: CHARACTERS_BY_ID[p.charId],
        lightP: POWERS_BY_ID[p.light],
        heavyP: POWERS_BY_ID[p.heavy],
      });
    }
    snap = null;
    smooth = {};
    resetPrediction();
    pred.seq = 0;
    ping = 0;
    fx = [];
    feed = [];
    ended = false;
    running = true;
    document.getElementById('end-overlay').classList.add('hidden');

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    canvas.addEventListener('mousemove', onMouseMove);
    canvas.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', onMouseUp);
    canvas.oncontextmenu = (e) => e.preventDefault();

    inputTimer = setInterval(inputStep, STEP * 1000);
    pingTimer = setInterval(measurePing, 2000);
    measurePing();
    lastFrame = performance.now();
    rafId = requestAnimationFrame(frame);
  }

  function stop() {
    if (!running) return;
    running = false;
    clearInterval(inputTimer);
    clearInterval(pingTimer);
    cancelAnimationFrame(rafId);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onBlur);
    canvas.removeEventListener('mousemove', onMouseMove);
    canvas.removeEventListener('mousedown', onMouseDown);
    window.removeEventListener('mouseup', onMouseUp);
    onBlur();
    document.getElementById('end-overlay').classList.add('hidden');
  }

  function onState(s) {
    if (!running) return;
    if (FAKE_LAG) setTimeout(() => applyState(s), FAKE_LAG / 2);
    else applyState(s);
  }

  function applyState(s) {
    if (!running) return;
    snap = s;
    const me = s.p.find((p) => p.id === myId);
    if (me && info[myId]) reconcile(me);
    for (const f of s.fx) addFx(f);
  }

  // posicao para desenhar: previsao para si mesmo, suavizacao para os outros
  function drawPos(p) {
    if (p.id === myId && pred.active) return myDrawPos(performance.now());
    return smooth[p.id] || p;
  }

  function onEnd(data) {
    ended = true;
    mouse.down = false;
    const reasons = { kills: 'Limite de abates atingido', time: 'Tempo esgotado', abandon: 'Jogadores sairam' };
    const winner = data.scores[0];
    let title = (winner ? winner.name + ' venceu! ' : 'Fim de partida ');
    if (data.mode === 'pve') {
      const tk = data.teamKills || { players: 0, bots: 0 };
      title =
        (data.winnerTeam === 'players' ? 'Os jogadores venceram! ' : data.winnerTeam === 'bots' ? 'Os bots venceram! ' : 'Empate! ') +
        tk.players + ' x ' + tk.bots + ' ';
    }
    document.getElementById('end-title').textContent = title + '(' + (reasons[data.reason] || data.reason) + ')';
    const rows = data.scores
      .map((s, i) => {
        const ch = CHARACTERS_BY_ID[s.charId];
        const win = data.mode === 'pve' ? s.team === data.winnerTeam : i === 0;
        const style = data.mode === 'pve' && !win ? ` style="color:${s.bot ? ENEMY_COLOR : ALLY_COLOR}"` : '';
        return `<tr class="${win ? 'winner' : ''}"${style}><td>${i + 1}</td><td>${escapeHtml(s.name)}</td><td>${ch ? ch.name : ''}</td><td>${s.kills}</td><td>${s.deaths}</td><td>${s.damage}</td></tr>`;
      })
      .join('');
    document.getElementById('end-table').innerHTML =
      '<tr><th>#</th><th>Jogador</th><th>Personagem</th><th>Abates</th><th>Mortes</th><th>Dano</th></tr>' + rows;
    document.getElementById('end-overlay').classList.remove('hidden');
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }

  // ---------- efeitos ----------

  const FX_TTL = { swing: 0.12, cone: 0.2, boom: 0.35, ring: 0.3, beam: 0.2, dmg: 0.8, heal: 0.8 };

  function addFx(f) {
    if (f.k === 'kill') {
      const killer = info[f.killer];
      const victim = info[f.victim];
      feed.push({ text: (killer ? killer.name : '???') + '  >>  ' + (victim ? victim.name : '???'), t: 4, mine: f.killer === myId || f.victim === myId });
      if (feed.length > 5) feed.shift();
      return;
    }
    f.t = 0;
    f.ttl = FX_TTL[f.k] || 0.3;
    fx.push(f);
  }

  // ---------- render ----------

  function frame(now) {
    if (!running) return;
    const dt = Math.min((now - lastFrame) / 1000, 0.1);
    lastFrame = now;
    update(dt);
    draw();
    rafId = requestAnimationFrame(frame);
  }

  function update(dt) {
    if (snap) {
      for (const p of snap.p) {
        const s = smooth[p.id];
        if (!s || Math.hypot(s.x - p.x, s.y - p.y) > 100) smooth[p.id] = { x: p.x, y: p.y };
        else {
          const k = Math.min(1, dt * 18);
          s.x += (p.x - s.x) * k;
          s.y += (p.y - s.y) * k;
        }
      }
    }
    // a correcao da previsao some em ~0,15s
    const decay = Math.exp(-dt * 15);
    pred.off.x *= decay;
    pred.off.y *= decay;

    for (const f of fx) f.t += dt;
    fx = fx.filter((f) => f.t < f.ttl);
    for (const f of feed) f.t -= dt;
    feed = feed.filter((f) => f.t > 0);

    const meSnap = snap && snap.p.find((p) => p.id === myId);
    const meS = meSnap ? drawPos(meSnap) : null;
    if (meS) {
      cam.x = clamp(meS.x - W / 2, 0, meta.map.width - W);
      cam.y = clamp(meS.y - H / 2, 0, meta.map.height - H);
    }
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function draw() {
    g.imageSmoothingEnabled = false;
    g.fillStyle = '#0d0d12';
    g.fillRect(0, 0, W, H);
    if (!snap) return;

    g.save();
    g.translate(-Math.round(cam.x), -Math.round(cam.y));
    drawMap();
    drawZones();
    drawProjectiles();
    drawPlayers();
    drawFx();
    g.restore();

    drawHud();
  }

  function drawMap() {
    const m = meta.map;
    g.fillStyle = '#23232e';
    g.fillRect(0, 0, m.width, m.height);
    g.strokeStyle = '#2b2b38';
    g.lineWidth = 1;
    g.beginPath();
    for (let x = 0; x <= m.width; x += 40) {
      g.moveTo(x + 0.5, 0);
      g.lineTo(x + 0.5, m.height);
    }
    for (let y = 0; y <= m.height; y += 40) {
      g.moveTo(0, y + 0.5);
      g.lineTo(m.width, y + 0.5);
    }
    g.stroke();
    g.strokeStyle = '#555570';
    g.lineWidth = 4;
    g.strokeRect(0, 0, m.width, m.height);
    for (const w of m.walls) {
      g.fillStyle = '#4b4b62';
      g.fillRect(w.x, w.y, w.w, w.h);
      g.fillStyle = '#62627d';
      g.fillRect(w.x, w.y, w.w, 6);
      g.strokeStyle = '#1b1b24';
      g.lineWidth = 2;
      g.strokeRect(w.x, w.y, w.w, w.h);
    }
  }

  function drawZones() {
    for (const z of snap.z) {
      if (z.k === 'meteor') {
        g.globalAlpha = 0.25;
        g.fillStyle = z.c;
        g.beginPath();
        g.arc(z.x, z.y, z.r * z.f, 0, Math.PI * 2);
        g.fill();
        g.globalAlpha = 0.9;
        g.strokeStyle = z.c;
        g.lineWidth = 2;
        g.beginPath();
        g.arc(z.x, z.y, z.r, 0, Math.PI * 2);
        g.stroke();
      } else if (z.k === 'mine') {
        const mine = z.o === myId || isAlly(z.o);
        g.globalAlpha = mine ? 0.9 : 0.25; // minas inimigas sao quase invisiveis
        g.fillStyle = z.f ? z.c : '#777';
        g.fillRect(z.x - 6, z.y - 6, 12, 12);
        g.fillStyle = z.f ? '#ff3b3b' : '#333';
        g.fillRect(z.x - 2, z.y - 2, 4, 4);
        if (mine) {
          g.globalAlpha = 0.15;
          g.strokeStyle = z.c;
          g.beginPath();
          g.arc(z.x, z.y, z.r, 0, Math.PI * 2);
          g.stroke();
        }
      }
      g.globalAlpha = 1;
    }
  }

  function drawProjectiles() {
    for (const pr of snap.pr) {
      g.fillStyle = pr.c;
      g.fillRect(Math.round(pr.x - pr.r), Math.round(pr.y - pr.r), pr.r * 2, pr.r * 2);
      g.fillStyle = 'rgba(255,255,255,0.6)';
      g.fillRect(Math.round(pr.x - pr.r / 2), Math.round(pr.y - pr.r / 2), pr.r, pr.r);
    }
  }

  function drawPlayers() {
    const list = snap.p.slice().sort((a, b) => a.y - b.y);
    for (const p of list) {
      const inf = info[p.id];
      if (!inf || !p.al) continue;
      const s = drawPos(p);
      const x = Math.round(s.x);
      const y = Math.round(s.y);
      // a propria mira e calculada na hora (nao espera o servidor)
      const aim = p.id === myId ? Math.atan2(mouse.y + cam.y - s.y, mouse.x + cam.x - s.x) : p.a;
      const flip = Math.cos(aim) < 0;
      const spr = Sprites.get(inf.char, SPRITE_SCALE, flip);

      // sombra (no modo contra bots, colorida pela equipe)
      g.fillStyle = isPve() && p.id !== myId ? (isAlly(p.id) ? 'rgba(126,224,160,0.45)' : 'rgba(255,94,94,0.45)') : 'rgba(0,0,0,0.35)';
      g.fillRect(x - 12, y + spr.height / 2 - 4, 24, 5);

      // indicador de mira (so do proprio jogador, e alcance do golpe)
      if (p.id === myId) {
        const reach = inf.char.melee.range + R;
        g.strokeStyle = 'rgba(255,255,255,0.12)';
        g.lineWidth = 1;
        g.beginPath();
        const half = (CFG.MELEE_ARC_DEG / 2) * (Math.PI / 180);
        g.arc(x, y, reach, aim - half, aim + half);
        g.stroke();
        g.fillStyle = '#f5a623';
        g.fillRect(Math.round(x + Math.cos(aim) * (R + 10)) - 2, Math.round(y + Math.sin(aim) * (R + 10)) - 2, 4, 4);
      }

      // invulnerabilidade = piscando
      g.globalAlpha = p.inv && Math.floor(performance.now() / 100) % 2 ? 0.4 : 1;
      g.drawImage(spr, x - spr.width / 2, y - spr.height / 2);
      g.globalAlpha = 1;

      // status
      if (p.sh > 0) ring(x, y, R + 6, '#74b9ff', 2);
      if (p.ro) ring(x, y, R + 3, '#48dbfb', 3);
      if (p.ch) {
        const t = performance.now() / 80;
        ring(x, y, 80, 'rgba(199,236,238,0.5)', 2, t, t + 4);
      }
      let tag = '';
      if (p.st) tag += '* ';
      if (p.sl) tag += 'lento ';
      if (p.po) tag += 'veneno';
      if (tag) {
        g.font = '10px Consolas, monospace';
        g.textAlign = 'center';
        g.fillStyle = p.po ? '#6ab04c' : '#ffd23f';
        g.fillText(tag.trim(), x, y + spr.height / 2 + 12);
      }

      // nome e barra de vida
      const top = y - spr.height / 2 - 14;
      g.font = '11px Consolas, monospace';
      g.textAlign = 'center';
      g.fillStyle = nameColor(p.id);
      g.fillText(inf.name, x, top - 4);
      const bw = 36;
      g.fillStyle = '#000';
      g.fillRect(x - bw / 2 - 1, top - 1, bw + 2, 6);
      g.fillStyle = p.hp / p.mhp > 0.35 ? '#4cd964' : '#ff5e5e';
      g.fillRect(x - bw / 2, top, Math.max(0, (bw * p.hp) / p.mhp), 4);
      if (p.sh > 0) {
        g.fillStyle = '#74b9ff';
        g.fillRect(x - bw / 2, top + 4, Math.min(bw, (bw * p.sh) / p.mhp), 2);
      }
    }
  }

  function ring(x, y, r, color, w, a0 = 0, a1 = Math.PI * 2) {
    g.strokeStyle = color;
    g.lineWidth = w;
    g.beginPath();
    g.arc(x, y, r, a0, a1);
    g.stroke();
  }

  function drawFx() {
    for (const f of fx) {
      const k = f.t / f.ttl;
      g.globalAlpha = 1 - k;
      if (f.k === 'swing' || f.k === 'cone') {
        const half = (f.w / 2) * (Math.PI / 180);
        g.fillStyle = f.c;
        g.globalAlpha = (1 - k) * (f.k === 'swing' ? 0.35 : 0.45);
        g.beginPath();
        g.moveTo(f.x, f.y);
        g.arc(f.x, f.y, f.r, f.a - half, f.a + half);
        g.closePath();
        g.fill();
      } else if (f.k === 'boom') {
        g.fillStyle = f.c;
        g.globalAlpha = (1 - k) * 0.5;
        g.beginPath();
        g.arc(f.x, f.y, f.r * (0.5 + 0.5 * k), 0, Math.PI * 2);
        g.fill();
      } else if (f.k === 'ring') {
        ring(f.x, f.y, f.r * (0.6 + 0.6 * k), f.c, 3);
      } else if (f.k === 'beam') {
        g.strokeStyle = f.c;
        g.lineWidth = f.w * (1 - k * 0.5);
        g.beginPath();
        g.moveTo(f.x, f.y);
        g.lineTo(f.x2, f.y2);
        g.stroke();
      } else if (f.k === 'dmg' || f.k === 'heal') {
        g.font = (f.crit ? 'bold 15px' : '12px') + ' Consolas, monospace';
        g.textAlign = 'center';
        g.fillStyle = f.k === 'heal' ? '#55efc4' : f.crit ? '#ffd23f' : '#ffffff';
        const v = f.k === 'heal' ? '+' + f.v : String(Math.round(f.v));
        g.fillText(v, f.x, f.y - k * 24);
      }
      g.globalAlpha = 1;
    }
  }

  // ---------- HUD ----------

  function drawHud() {
    const me = snap.p.find((p) => p.id === myId);
    const inf = info[myId];
    g.textAlign = 'left';

    // tempo
    g.font = 'bold 18px Consolas, monospace';
    g.textAlign = 'center';
    g.fillStyle = '#fff';
    const mm = Math.floor(snap.t / 60);
    const ss = String(snap.t % 60).padStart(2, '0');
    g.fillText(mm + ':' + ss, W / 2, 24);
    g.font = '11px Consolas, monospace';
    g.fillStyle = '#9a9ab0';
    if (isPve() && snap.ts) {
      g.fillText('primeira equipe a ' + meta.teamKillLimit + ' abates', W / 2, 38);
      g.font = 'bold 14px Consolas, monospace';
      g.textAlign = 'right';
      g.fillStyle = ALLY_COLOR;
      g.fillText('JOGADORES ' + snap.ts[0], W / 2 - 50, 22);
      g.textAlign = 'left';
      g.fillStyle = ENEMY_COLOR;
      g.fillText(snap.ts[1] + ' BOTS', W / 2 + 50, 22);
      g.textAlign = 'center';
      g.font = '11px Consolas, monospace';
    } else {
      g.fillText('primeiro a ' + CFG.MATCH.killLimit + ' abates', W / 2, 38);
    }
    g.fillStyle = ping > 150 ? '#ff5e5e' : ping > 80 ? '#ffd23f' : '#4cd964';
    g.fillText('ping ' + ping + ' ms' + (FAKE_LAG ? ' (simulado)' : '') + (PREDICT ? '' : ' - sem previsao'), W / 2, 52);

    // placar
    const teamRank = (p) => (isPve() && info[p.id] && info[p.id].team === 'bots' ? 1 : 0);
    const board = snap.p.slice().sort((a, b) => teamRank(a) - teamRank(b) || b.k - a.k || a.d - b.d);
    g.textAlign = 'left';
    g.fillStyle = 'rgba(0,0,0,0.5)';
    g.fillRect(W - 190, 8, 182, 18 + board.length * 16);
    g.font = '11px Consolas, monospace';
    g.fillStyle = '#9a9ab0';
    g.fillText('JOGADOR', W - 182, 21);
    g.fillText('A / M', W - 52, 21);
    board.forEach((p, i) => {
      const pi = info[p.id];
      g.fillStyle = nameColor(p.id);
      g.fillText((pi ? pi.name : '?').slice(0, 14), W - 182, 37 + i * 16);
      g.fillText(p.k + ' / ' + p.d, W - 52, 37 + i * 16);
    });

    // feed de abates
    g.font = '12px Consolas, monospace';
    feed.forEach((f, i) => {
      g.fillStyle = 'rgba(0,0,0,0.5)';
      g.fillRect(8, 8 + i * 20, g.measureText(f.text).width + 12, 18);
      g.fillStyle = f.mine ? '#f5a623' : '#e6e6ef';
      g.fillText(f.text, 14, 21 + i * 20);
    });

    if (!me || !inf) return;

    // vida
    const bx = 16;
    const by = H - 70;
    g.fillStyle = 'rgba(0,0,0,0.6)';
    g.fillRect(bx - 6, by - 22, 248, 82);
    g.font = 'bold 12px Consolas, monospace';
    g.fillStyle = '#fff';
    g.fillText(inf.name + ' - ' + inf.char.name, bx, by - 8);
    g.fillStyle = '#000';
    g.fillRect(bx, by, 236, 14);
    g.fillStyle = me.hp / me.mhp > 0.35 ? '#4cd964' : '#ff5e5e';
    g.fillRect(bx + 1, by + 1, (234 * Math.max(0, me.hp)) / me.mhp, 12);
    if (me.sh > 0) {
      g.fillStyle = '#74b9ff';
      g.fillRect(bx + 1, by + 10, Math.min(234, (234 * me.sh) / me.mhp), 3);
    }
    g.fillStyle = '#fff';
    g.font = '11px Consolas, monospace';
    g.fillText(Math.ceil(Math.max(0, me.hp)) + ' / ' + me.mhp, bx + 4, by + 11);

    // habilidades
    const slots = [
      { key: 'Clique', name: 'Golpe', cd: me.cd[0], max: inf.char.melee.cd, color: '#ffffff' },
      { key: 'Q', name: inf.lightP.name, cd: me.cd[1], max: Combat.powerCooldown(inf.char, inf.lightP), color: inf.lightP.color },
      { key: 'E', name: inf.heavyP.name, cd: me.cd[2], max: Combat.powerCooldown(inf.char, inf.heavyP), color: inf.heavyP.color },
    ];
    slots.forEach((s, i) => {
      const sx = bx + i * 80;
      const sy = by + 20;
      g.fillStyle = '#282838';
      g.fillRect(sx, sy, 76, 34);
      g.fillStyle = s.color;
      g.fillRect(sx, sy, 4, 34);
      if (s.cd > 0) {
        g.fillStyle = 'rgba(0,0,0,0.6)';
        g.fillRect(sx, sy, 76 * Math.min(1, s.cd / s.max), 34);
      }
      g.fillStyle = '#9a9ab0';
      g.font = '10px Consolas, monospace';
      g.fillText(s.key, sx + 8, sy + 12);
      g.fillStyle = '#fff';
      g.fillText(s.name.slice(0, 11), sx + 8, sy + 26);
      if (s.cd > 0.05) {
        g.font = 'bold 12px Consolas, monospace';
        g.textAlign = 'right';
        g.fillText(s.cd.toFixed(1), sx + 72, sy + 12);
        g.textAlign = 'left';
      }
    });

    // morto
    if (!me.al && !ended) {
      g.fillStyle = 'rgba(0,0,0,0.5)';
      g.fillRect(0, H / 2 - 30, W, 60);
      g.textAlign = 'center';
      g.font = 'bold 20px Consolas, monospace';
      g.fillStyle = '#ff5e5e';
      g.fillText('Voce morreu - renascendo em ' + Math.ceil(me.rt) + 's', W / 2, H / 2 + 7);
      g.textAlign = 'left';
    }
  }

  // debug: GameClient.debug() no console mostra previsao x servidor
  function debug() {
    const me = snap && snap.p.find((p) => p.id === myId);
    return { ping, pending: pred.pending.length, predicted: myDrawPos(performance.now()), server: me && { x: me.x, y: me.y, seq: me.sq }, seq: pred.seq };
  }

  window.GameClient = { start, stop, onState, onEnd, debug };
})();
