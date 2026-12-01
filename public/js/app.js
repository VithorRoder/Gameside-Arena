// UI do lobby, da sala (personagem + build) e ponte com o jogo.
(function () {
  const { CHARACTERS, CHARACTERS_BY_ID } = window.GameCharacters;
  const { LIGHT, HEAVY, POWERS_BY_ID, nominalDamage } = window.GamePowers;
  const CFG = window.GameConfig;

  const socket = io(window.GAME_SERVER_URL || undefined);

  // status da conexao (servidores gratis podem levar ~1 min para acordar)
  function setNet(text, ok) {
    const el = document.getElementById('net-status');
    el.textContent = text;
    el.classList.toggle('ok', ok);
    document.body.classList.toggle('offline', !ok);
  }
  setNet('Conectando ao servidor...', false);
  let slowTimer = setTimeout(() => setNet('Acordando o servidor, pode levar ate 1 minuto...', false), 4000);
  socket.on('connect', () => {
    clearTimeout(slowTimer);
    setNet('Online', true);
  });
  socket.io.on('reconnect_attempt', () => setNet('Reconectando...', false));
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  const S = { myId: null, rooms: [], room: null };

  // ---------- utilitarios ----------

  let toastTimer;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add('hidden'), 2500);
  }

  function emit(ev, data) {
    return new Promise((resolve) => {
      socket.emit(ev, data, (res) => {
        if (res && res.ok === false) toast(res.error || 'Erro');
        resolve(res || {});
      });
    });
  }

  function show(screen) {
    for (const s of document.querySelectorAll('.screen')) s.classList.remove('active');
    $('screen-' + screen).classList.add('active');
  }

  // ---------- lobby ----------

  let savedName = '';
  try { savedName = localStorage.getItem('gs-name') || ''; } catch (e) {}
  $('name-input').value = savedName;

  async function saveName() {
    const res = await emit('setName', { name: $('name-input').value });
    if (res.ok) {
      $('name-input').value = res.name;
      try { localStorage.setItem('gs-name', res.name); } catch (e) {}
    }
  }
  $('name-save').onclick = saveName;
  $('name-input').addEventListener('keydown', (e) => e.key === 'Enter' && saveName());

  $('room-create').onclick = async () => {
    await saveName();
    const res = await emit('createRoom', { name: $('room-name').value, maxPlayers: $('room-max').value });
    if (res.ok) enterRoom(res.room);
  };

  function renderRoomList() {
    const open = S.rooms.filter((r) => r.status === 'waiting');
    const closed = S.rooms.filter((r) => r.status !== 'waiting');
    const item = (r, canJoin) => `
      <li>
        <div>
          <b>${esc(r.name)}</b> <span class="badge ${canJoin ? 'open' : 'closed'}">${canJoin ? 'ABERTA' : 'EM JOGO'}</span>
          <div class="meta">Dono: ${esc(r.host)} &middot; ${r.count}/${r.max} jogadores</div>
        </div>
        ${canJoin ? `<button data-join="${r.id}" ${r.count >= r.max ? 'disabled' : ''}>${r.count >= r.max ? 'Cheia' : 'Entrar'}</button>` : ''}
      </li>`;
    $('rooms-open').innerHTML = open.length ? open.map((r) => item(r, true)).join('') : '<li class="empty">Nenhuma sala aguardando. Crie uma!</li>';
    $('rooms-closed').innerHTML = closed.length ? closed.map((r) => item(r, false)).join('') : '<li class="empty">Nenhuma partida em andamento.</li>';
  }

  $('rooms-open').addEventListener('click', async (e) => {
    const id = e.target.getAttribute('data-join');
    if (!id) return;
    await saveName();
    const res = await emit('joinRoom', { roomId: id });
    if (res.ok) enterRoom(res.room);
  });

  // ---------- sala ----------

  function enterRoom(room) {
    S.room = room;
    renderRoom();
    show('room');
  }

  $('room-leave').onclick = async () => {
    await emit('leaveRoom');
    S.room = null;
    show('lobby');
  };

  function me() {
    return S.room && S.room.players.find((p) => p.id === S.myId);
  }

  function renderRoom() {
    const room = S.room;
    if (!room) return;
    const mine = me() || {};
    const isHost = room.hostId === S.myId;

    $('room-title').textContent = room.name;
    $('room-count').textContent = `(${room.players.length}/${room.maxPlayers})`;

    // lista de jogadores
    const ul = $('room-players');
    ul.innerHTML = '';
    for (const p of room.players) {
      const li = document.createElement('li');
      if (p.id === S.myId) li.className = 'me';
      const ch = CHARACTERS_BY_ID[p.charId];
      const spr = ch ? Sprites.element(ch, 3) : document.createElement('span');
      if (!ch) { spr.style.width = '30px'; spr.style.display = 'inline-block'; }
      li.appendChild(spr);
      const info = document.createElement('div');
      info.className = 'info';
      info.innerHTML = `
        <b>${esc(p.name)}</b>${p.id === room.hostId ? ' <span title="Dono">[dono]</span>' : ''}<br>
        ${ch ? esc(ch.name) : '<i>sem personagem</i>'}<br>
        Q: ${p.light ? esc(POWERS_BY_ID[p.light].name) : '-'} &middot; E: ${p.heavy ? esc(POWERS_BY_ID[p.heavy].name) : '-'}`;
      li.appendChild(info);
      const st = document.createElement('span');
      st.className = p.ready ? 'ready' : 'notready';
      st.textContent = p.ready ? 'PRONTO' : '...';
      li.appendChild(st);
      ul.appendChild(li);
    }
    for (let i = room.players.length; i < room.maxPlayers; i++) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'Vaga livre';
      ul.appendChild(li);
    }

    // botoes
    const canReady = mine.charId && mine.light && mine.heavy;
    const btnReady = $('btn-ready');
    btnReady.textContent = mine.ready ? 'Cancelar pronto' : 'Estou pronto';
    btnReady.classList.toggle('on', !!mine.ready);
    btnReady.disabled = !canReady;

    const allReady = room.players.every((p) => p.ready);
    const enough = room.players.length >= CFG.MIN_PLAYERS_TO_START;
    const btnStart = $('btn-start');
    btnStart.style.display = isHost ? '' : 'none';
    btnStart.disabled = !(allReady && enough);

    let hint = '';
    if (!canReady) hint = 'Escolha personagem, poder leve e poder forte para ficar pronto.';
    else if (!enough) hint = `Precisa de pelo menos ${CFG.MIN_PLAYERS_TO_START} jogadores.`;
    else if (!allReady) hint = 'Aguardando todos ficarem prontos.';
    else hint = isHost ? 'Todos prontos! Inicie a partida.' : 'Aguardando o dono iniciar.';
    $('room-hint').textContent = hint;

    renderChars(mine);
    renderPowers(mine);
  }

  function renderChars(mine) {
    const takenBy = {};
    for (const p of S.room.players) if (p.charId && p.id !== S.myId) takenBy[p.charId] = p.name;
    const grid = $('char-grid');
    grid.innerHTML = '';
    for (const c of CHARACTERS) {
      const card = document.createElement('div');
      card.className = 'char-card' + (mine.charId === c.id ? ' selected' : '') + (takenBy[c.id] ? ' taken' : '');
      card.appendChild(Sprites.element(c, 4));
      const meleeDps = (c.melee.dmg / c.melee.cd).toFixed(1);
      const st = document.createElement('div');
      st.className = 'stats';
      st.innerHTML = `
        <b>${esc(c.name)}</b> <small>${esc(c.role)}</small>
        <div>Vida ${c.hp} &middot; Vel ${c.speed}</div>
        <div>Golpe ${c.melee.dmg} dano / ${c.melee.cd}s (${meleeDps} dps) &middot; alcance ${c.melee.range}</div>
        <div class="passive">${esc(c.passive.text)}</div>
        ${takenBy[c.id] ? `<div>Escolhido por ${esc(takenBy[c.id])}</div>` : ''}`;
      card.appendChild(st);
      card.title = c.desc;
      if (!takenBy[c.id]) card.onclick = () => emit('selectCharacter', { charId: c.id });
      grid.appendChild(card);
    }
  }

  function powerCard(p, selected, char) {
    const cd = char ? GameCombat.powerCooldown(char, p) : p.cd;
    const dmg = nominalDamage(p);
    const extra = [];
    if (p.slow) extra.push(`lentidao ${Math.round((1 - p.slow.mult) * 100)}% ${p.slow.dur}s`);
    if (p.stun) extra.push(`atordoa ${p.stun}s`);
    if (p.root) extra.push(`prende ${p.root}s`);
    if (p.knockback) extra.push('empurra');
    if (p.heal) extra.push(`cura ${p.heal}`);
    if (p.shield) extra.push(`escudo ${p.shield} por ${p.duration}s`);
    if (p.drain) extra.push('cura pelo dano');
    if (p.pierce) extra.push('atravessa');
    if (p.executeRatio) extra.push(`+${p.executeRatio * 100}% vida perdida`);
    return `
      <div class="power${selected ? ' selected' : ''}" data-power="${p.id}" style="border-left-color:${p.color}">
        <div class="head"><span>${esc(p.name)}</span><span>${dmg ? dmg + ' dano' : '-'}</span></div>
        <div class="nums">Recarga ${cd.toFixed(1)}s${dmg ? ' &middot; ' + (dmg / cd).toFixed(1) + ' dano/s' : ''}${extra.length ? ' &middot; ' + extra.join(', ') : ''}</div>
        <div class="desc">${esc(p.desc)}</div>
      </div>`;
  }

  function renderPowers(mine) {
    const char = CHARACTERS_BY_ID[mine.charId];
    $('light-list').innerHTML = LIGHT.map((p) => powerCard(p, mine.light === p.id, char)).join('');
    $('heavy-list').innerHTML = HEAVY.map((p) => powerCard(p, mine.heavy === p.id, char)).join('');
  }

  $('light-list').addEventListener('click', (e) => {
    const el = e.target.closest('[data-power]');
    if (el) emit('selectBuild', { light: el.getAttribute('data-power') });
  });
  $('heavy-list').addEventListener('click', (e) => {
    const el = e.target.closest('[data-power]');
    if (el) emit('selectBuild', { heavy: el.getAttribute('data-power') });
  });

  $('btn-ready').onclick = () => {
    const m = me();
    emit('setReady', { ready: !(m && m.ready) });
  };
  $('btn-start').onclick = () => emit('startGame');

  // ---------- eventos do servidor ----------

  socket.on('hello', (d) => {
    S.myId = d.id;
    if (savedName) emit('setName', { name: savedName });
  });

  socket.on('roomList', (rooms) => {
    S.rooms = rooms;
    renderRoomList();
  });

  socket.on('roomState', (room) => {
    const wasPlaying = S.room && S.room.status === 'playing';
    S.room = room;
    if (room.status === 'waiting') {
      if (wasPlaying) {
        GameClient.stop();
        show('room');
      }
      renderRoom();
    }
  });

  socket.on('gameStart', (meta) => {
    show('game');
    GameClient.start(socket, meta, S.myId);
  });

  socket.on('state', (snap) => GameClient.onState(snap));

  socket.on('gameEnd', (data) => GameClient.onEnd(data));

  socket.on('disconnect', () => {
    toast('Conexao perdida. Tentando reconectar...');
    setNet('Reconectando...', false);
    GameClient.stop();
    S.room = null;
    show('lobby');
  });
})();
