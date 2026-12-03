// Lobby e salas: criacao, entrada/saida, escolha de personagem e build, prontidao e inicio.
const C = require('../shared/config');
const { CHARACTERS_BY_ID } = require('../shared/characters');
const { POWERS_BY_ID } = require('../shared/powers');
const Game = require('./game');

const LOBBY = 'lobby';

const clampInt = (v, lo, hi, def) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : def;
};
const validDifficulty = (d) => (C.PVE.difficulties[d] ? d : C.PVE.defaultDifficulty);

// Minimo de jogadores humanos para iniciar: PvP precisa de 2; contra bots basta 1.
const minPlayers = (room) => (room.mode === 'pve' ? C.PVE.minPlayers : C.MIN_PLAYERS_TO_START);

function cleanText(s, max, fallback) {
  const t = String(s == null ? '' : s)
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
  return t || fallback;
}

class RoomManager {
  constructor(io) {
    this.io = io;
    this.rooms = new Map(); // id -> room
    this.clients = new Map(); // socket.id -> { id, name, roomId }
    this.nextRoom = 1;
  }

  // ---------- visoes publicas ----------

  listRooms() {
    return [...this.rooms.values()].map((r) => ({
      id: r.id,
      name: r.name,
      status: r.status, // 'waiting' = aberta | 'playing' = fechada
      mode: r.mode, // 'pvp' | 'pve' (contra bots)
      bots: r.bots,
      difficulty: r.difficulty,
      count: r.players.size,
      max: r.maxPlayers,
      host: (r.players.get(r.hostId) || {}).name || '?',
    }));
  }

  roomView(r) {
    return {
      id: r.id,
      name: r.name,
      hostId: r.hostId,
      maxPlayers: r.maxPlayers,
      status: r.status,
      mode: r.mode,
      bots: r.bots,
      difficulty: r.difficulty,
      minPlayers: minPlayers(r),
      players: [...r.players.values()].map((p) => ({
        id: p.id,
        name: p.name,
        charId: p.charId,
        light: p.light,
        heavy: p.heavy,
        ready: p.ready,
      })),
    };
  }

  pushLobby() {
    this.io.to(LOBBY).emit('roomList', this.listRooms());
  }

  pushRoom(r) {
    this.io.to('room:' + r.id).emit('roomState', this.roomView(r));
  }

  // ---------- conexao ----------

  attach(socket) {
    const client = { id: socket.id, name: 'Jogador', roomId: null };
    this.clients.set(socket.id, client);
    socket.join(LOBBY);
    socket.emit('hello', { id: socket.id });
    socket.emit('roomList', this.listRooms());

    const on = (ev, fn) =>
      socket.on(ev, (data, ack) => {
        try {
          const res = fn(data || {});
          if (typeof ack === 'function') ack(res || { ok: true });
        } catch (err) {
          console.error('[' + ev + ']', err);
          if (typeof ack === 'function') ack({ ok: false, error: 'Erro interno' });
        }
      });

    on('setName', (d) => {
      client.name = cleanText(d.name, 16, 'Jogador');
      return { ok: true, name: client.name };
    });

    on('listRooms', () => ({ ok: true, rooms: this.listRooms() }));

    on('createRoom', (d) => {
      if (client.roomId) this.leave(socket, client);
      const mode = d.mode === 'pve' ? 'pve' : 'pvp';
      const min = mode === 'pve' ? C.PVE.minPlayers : C.MIN_PLAYERS_TO_START;
      const max = Math.max(min, Math.min(C.MAX_PLAYERS, parseInt(d.maxPlayers, 10) || C.MAX_PLAYERS));
      const room = {
        id: String(this.nextRoom++),
        name: cleanText(d.name, 24, (mode === 'pve' ? 'Bots de ' : 'Sala de ') + client.name),
        hostId: socket.id,
        maxPlayers: max,
        mode,
        bots: mode === 'pve' ? clampInt(d.bots, 1, C.PVE.maxBots, C.PVE.defaultBots) : 0,
        difficulty: mode === 'pve' ? validDifficulty(d.difficulty) : null,
        status: 'waiting',
        players: new Map(),
        game: null,
      };
      this.rooms.set(room.id, room);
      this.join(socket, client, room);
      return { ok: true, room: this.roomView(room) };
    });

    on('joinRoom', (d) => {
      const room = this.rooms.get(String(d.roomId));
      if (!room) return { ok: false, error: 'Sala nao existe mais' };
      if (room.status !== 'waiting') return { ok: false, error: 'Sala ja esta em jogo' };
      if (room.players.size >= room.maxPlayers) return { ok: false, error: 'Sala cheia' };
      if (client.roomId) this.leave(socket, client);
      this.join(socket, client, room);
      return { ok: true, room: this.roomView(room) };
    });

    on('leaveRoom', () => {
      this.leave(socket, client);
      return { ok: true };
    });

    on('selectCharacter', (d) => {
      const { room, rp, error } = this.editable(client);
      if (error) return { ok: false, error };
      if (!CHARACTERS_BY_ID[d.charId]) return { ok: false, error: 'Personagem invalido' };
      for (const other of room.players.values()) {
        if (other.id !== rp.id && other.charId === d.charId) return { ok: false, error: 'Personagem ja escolhido' };
      }
      rp.charId = d.charId;
      rp.ready = false;
      this.pushRoom(room);
      return { ok: true };
    });

    on('selectBuild', (d) => {
      const { room, rp, error } = this.editable(client);
      if (error) return { ok: false, error };
      const light = d.light == null ? rp.light : d.light;
      const heavy = d.heavy == null ? rp.heavy : d.heavy;
      if (light && (!POWERS_BY_ID[light] || POWERS_BY_ID[light].tier !== 'light')) return { ok: false, error: 'Poder leve invalido' };
      if (heavy && (!POWERS_BY_ID[heavy] || POWERS_BY_ID[heavy].tier !== 'heavy')) return { ok: false, error: 'Poder forte invalido' };
      rp.light = light;
      rp.heavy = heavy;
      rp.ready = false;
      this.pushRoom(room);
      return { ok: true };
    });

    // Contra bots: o dono ajusta quantidade de bots e dificuldade.
    on('roomSettings', (d) => {
      const { room, error } = this.editable(client);
      if (error) return { ok: false, error };
      if (room.mode !== 'pve') return { ok: false, error: 'So salas contra bots tem ajustes' };
      if (room.hostId !== socket.id) return { ok: false, error: 'Apenas o dono da sala pode mudar' };
      if (d.bots != null) room.bots = clampInt(d.bots, 1, C.PVE.maxBots, room.bots);
      if (d.difficulty != null) room.difficulty = validDifficulty(d.difficulty);
      this.pushRoom(room);
      this.pushLobby();
      return { ok: true };
    });

    on('setReady', (d) => {
      const { room, rp, error } = this.editable(client);
      if (error) return { ok: false, error };
      if (d.ready && !(rp.charId && rp.light && rp.heavy)) {
        return { ok: false, error: 'Escolha personagem, poder leve e poder forte' };
      }
      rp.ready = !!d.ready;
      this.pushRoom(room);
      return { ok: true };
    });

    on('startGame', () => {
      const room = this.rooms.get(client.roomId);
      if (!room) return { ok: false, error: 'Voce nao esta em uma sala' };
      if (room.hostId !== socket.id) return { ok: false, error: 'Apenas o dono da sala pode iniciar' };
      if (room.status !== 'waiting') return { ok: false, error: 'Partida ja em andamento' };
      if (room.players.size < minPlayers(room)) return { ok: false, error: 'Minimo de ' + minPlayers(room) + ' jogadores' };
      for (const p of room.players.values()) {
        if (!p.ready) return { ok: false, error: p.name + ' nao esta pronto' };
      }
      this.startGame(room);
      return { ok: true };
    });

    // medicao de ping (o cliente mede o tempo ate a resposta)
    socket.on('latency', (d, ack) => {
      if (typeof ack === 'function') ack();
    });

    socket.on('input', (d) => {
      const room = this.rooms.get(client.roomId);
      if (room && room.game) room.game.handleInput(socket.id, d);
    });

    socket.on('action', (d) => {
      const room = this.rooms.get(client.roomId);
      if (room && room.game) room.game.handleAction(socket.id, d);
    });

    socket.on('disconnect', () => {
      this.leave(socket, client);
      this.clients.delete(socket.id);
    });
  }

  // ---------- operacoes ----------

  editable(client) {
    const room = this.rooms.get(client.roomId);
    if (!room) return { error: 'Voce nao esta em uma sala' };
    if (room.status !== 'waiting') return { error: 'Partida em andamento' };
    return { room, rp: room.players.get(client.id) };
  }

  join(socket, client, room) {
    room.players.set(socket.id, {
      id: socket.id,
      name: client.name,
      charId: null,
      light: null,
      heavy: null,
      ready: false,
    });
    client.roomId = room.id;
    socket.leave(LOBBY);
    socket.join('room:' + room.id);
    this.pushRoom(room);
    this.pushLobby();
  }

  leave(socket, client) {
    const room = this.rooms.get(client.roomId);
    client.roomId = null;
    if (socket.connected) {
      if (room) socket.leave('room:' + room.id);
      socket.join(LOBBY);
      socket.emit('roomList', this.listRooms());
    }
    if (!room) return;

    room.players.delete(socket.id);
    if (room.game) room.game.removePlayer(socket.id);

    if (room.players.size === 0) {
      if (room.game) room.game.stop();
      this.rooms.delete(room.id);
    } else {
      if (room.hostId === socket.id) room.hostId = room.players.keys().next().value;
      this.pushRoom(room);
    }
    this.pushLobby();
  }

  startGame(room) {
    room.status = 'playing';
    room.game = new Game(room, this.io, () => this.endGame(room));
    room.game.start();
    this.pushRoom(room);
    this.pushLobby();
  }

  endGame(room) {
    room.game = null;
    if (!this.rooms.has(room.id)) return;
    room.status = 'waiting';
    for (const p of room.players.values()) p.ready = false;
    this.pushRoom(room);
    this.pushLobby();
  }
}

module.exports = RoomManager;
