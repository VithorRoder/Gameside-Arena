// Teste do modo "Contra Bots" (PvE): `node tools/pve-test.js` (tambem roda em `npm test`)
// Sobe o servidor numa porta livre e verifica: sala PvE com 1 jogador, ajustes de bots e
// dificuldade, inicio sem precisar de 2 jogadores, bots andando/lutando, equipes sem fogo
// amigo, placar por equipe e que a sala PvP continua exigindo 2 jogadores.
process.env.PORT = '0';
const { io: ioClient } = require('socket.io-client');
const { server, rooms } = require('../server/index');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
function check(cond, msg) {
  console.log((cond ? '  ok   ' : '  FALHA ') + msg);
  if (!cond) failures++;
}

function client(url) {
  const s = ioClient(url, { transports: ['websocket'], forceNew: true });
  s.rooms = [];
  s.room = null;
  s.last = null;
  s.on('roomList', (r) => (s.rooms = r));
  s.on('roomState', (r) => (s.room = r));
  s.on('state', (st) => (s.last = st));
  s.call = (ev, data) => new Promise((res) => s.emit(ev, data, res));
  return new Promise((res) => s.on('hello', (d) => ((s.myId = d.id), res(s))));
}

async function ready(s, charId, light, heavy) {
  await s.call('selectCharacter', { charId });
  await s.call('selectBuild', { light, heavy });
  await s.call('setReady', { ready: true });
}

async function main() {
  await new Promise((r) => (server.listening ? r() : server.once('listening', r)));
  const url = 'http://localhost:' + server.address().port;
  console.log('Servidor de teste em ' + url);

  const a = await client(url);
  const b = await client(url);
  const c = await client(url);
  await a.call('setName', { name: 'Alice' });
  await b.call('setName', { name: 'Bob' });
  await c.call('setName', { name: 'Carol' });

  console.log('\nPvP continua igual');
  const pvp = await c.call('createRoom', { name: 'PvP', maxPlayers: 2 });
  check(pvp.ok && pvp.room.mode === 'pvp', 'Sala comum e PvP');
  await ready(c, 'knight', 'magic_bolt', 'fireball');
  const alone = await c.call('startGame');
  check(!alone.ok && /2 jogadores/.test(alone.error), 'PvP sozinho nao inicia (minimo 2)');
  await c.call('leaveRoom');

  console.log('\nSala contra bots');
  const created = await a.call('createRoom', { name: 'Bots', mode: 'pve', maxPlayers: 6, bots: 2, difficulty: 'hard' });
  check(created.ok && created.room.mode === 'pve', 'Alice cria sala contra bots');
  check(created.room.bots === 2 && created.room.difficulty === 'hard', 'Bots e dificuldade salvos');
  check(created.room.minPlayers === 1, 'Minimo de 1 jogador');
  await wait(50);
  const listed = c.rooms.find((r) => r.id === created.room.id);
  check(listed && listed.mode === 'pve' && listed.status === 'waiting', 'Carol ve a sala PvE aberta no lobby');
  const roomId = created.room.id;
  check((await b.call('joinRoom', { roomId })).ok, 'Bob entra na sala PvE');
  check(!(await b.call('roomSettings', { bots: 5 })).ok, 'So o dono muda os bots');
  check((await a.call('roomSettings', { bots: 3, difficulty: 'normal' })).ok, 'Dono muda para 3 bots normal');
  check((await a.call('roomSettings', { bots: 99 })).ok && rooms.rooms.get(roomId).bots === 6, 'Quantidade de bots limitada a 6');
  await a.call('roomSettings', { bots: 3, difficulty: 'hard' });
  await b.call('leaveRoom');

  await ready(a, 'knight', 'stomp', 'earthquake');
  const started = new Promise((r) => a.once('gameStart', r));
  check((await a.call('startGame')).ok, 'Alice inicia sozinha contra os bots');
  const meta = await started;
  const bots = meta.players.filter((p) => p.bot);
  check(meta.mode === 'pve' && meta.players.length === 4 && bots.length === 3, 'Partida com 1 jogador + 3 bots');
  check(bots.every((p) => p.team === 'bots') && meta.players.find((p) => p.id === a.myId).team === 'players', 'Equipes definidas');
  check(meta.teamKillLimit > 0, 'Limite de abates da equipe: ' + meta.teamKillLimit);
  await wait(200);
  check(c.rooms.find((r) => r.id === roomId).status === 'playing', 'Sala PvE aparece como em jogo');
  check(!(await c.call('joinRoom', { roomId })).ok, 'Ninguem entra no meio da partida');

  const first = {};
  for (const p of a.last.p) first[p.id] = { x: p.x, y: p.y };
  // Alice fica parada batendo no bot mais proximo; os bots devem vir lutar
  const game = rooms.rooms.get(roomId).game;
  let botFriendlyFire = false;
  const end = Date.now() + 22000;
  while (Date.now() < end) {
    const me = a.last.p.find((p) => p.id === a.myId);
    const near = a.last.p.filter((p) => p.id !== a.myId && p.al).sort((p, q) => Math.hypot(p.x - me.x, p.y - me.y) - Math.hypot(q.x - me.x, q.y - me.y))[0];
    a.emit('input', { atk: !!near, ax: near ? near.x : me.x, ay: near ? near.y : me.y });
    // fogo amigo entre bots nao pode acontecer
    const [b1, b2] = [...game.players.values()].filter((p) => p.bot);
    if (game.dealDamage(b1, b2, 50, 'melee') > 0) botFriendlyFire = true;
    if (a.last.ts && a.last.ts[0] + a.last.ts[1] > 0) break;
    await wait(33);
  }
  const moved = bots.filter((bp) => {
    const now = a.last.p.find((p) => p.id === bp.id);
    return now && Math.hypot(now.x - first[bp.id].x, now.y - first[bp.id].y) > 30;
  });
  check(moved.length === bots.length, `Bots se moveram (${moved.length}/${bots.length})`);
  const me = a.last.p.find((p) => p.id === a.myId);
  check(me.hp < me.mhp || me.d > 0, `Bots causaram dano na Alice (${me.hp}/${me.mhp}, mortes ${me.d})`);
  check(!botFriendlyFire, 'Bots nao causam dano entre si');
  check(Array.isArray(a.last.ts), 'Snapshot traz placar das equipes: ' + JSON.stringify(a.last.ts));
  check(a.last.ts[0] + a.last.ts[1] > 0, 'Houve abates por equipe');

  console.log('\nSaida no meio da partida');
  const ended = new Promise((r) => a.once('gameEnd', r));
  game.removePlayer(a.myId);
  const result = await ended;
  check(result.reason === 'abandon' && result.mode === 'pve' && result.winnerTeam === 'bots', 'Sem jogadores, a partida acaba e os bots vencem');
  check(result.teamKills && typeof result.teamKills.players === 'number', 'Fim traz abates por equipe');
  a.disconnect();
  await wait(100);
  check(!rooms.rooms.has(roomId), 'Sala vazia e removida');

  b.disconnect();
  c.disconnect();
  server.close();
  console.log(failures ? `\n${failures} verificacao(oes) falharam` : '\nTudo certo!');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
setTimeout(() => {
  console.error('Tempo esgotado');
  process.exit(1);
}, 45000).unref();
