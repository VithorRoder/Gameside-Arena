// Teste de ponta a ponta: `npm test`
// Sobe o servidor numa porta livre, conecta 3 clientes falsos e verifica:
// criar sala, lista de salas abertas/fechadas, personagem unico, build, pronto,
// iniciar partida, movimento, golpe, poderes, dano e fim de partida por saida.
process.env.PORT = '0';
const { io: ioClient } = require('socket.io-client');
const { server } = require('../server/index');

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

  console.log('\nSalas');
  const created = await a.call('createRoom', { name: 'Teste', maxPlayers: 2 });
  check(created.ok && created.room.maxPlayers === 2, 'Alice cria sala para 2');
  await wait(50);
  check(b.rooms.length === 1 && b.rooms[0].status === 'waiting', 'Bob ve a sala como aberta');
  const roomId = created.room.id;
  check((await b.call('joinRoom', { roomId })).ok, 'Bob entra na sala');
  const full = await c.call('joinRoom', { roomId });
  check(!full.ok && /cheia/i.test(full.error), 'Carol nao entra (sala cheia)');

  console.log('\nPersonagem e build');
  check((await a.call('selectCharacter', { charId: 'knight' })).ok, 'Alice escolhe Cavaleiro');
  const dup = await b.call('selectCharacter', { charId: 'knight' });
  check(!dup.ok, 'Bob nao pode pegar o mesmo personagem');
  check((await b.call('selectCharacter', { charId: 'rogue' })).ok, 'Bob escolhe Ladina');
  const wrongTier = await a.call('selectBuild', { light: 'fireball' });
  check(!wrongTier.ok, 'Poder forte no slot leve e recusado');
  const notReady = await a.call('setReady', { ready: true });
  check(!notReady.ok, 'Nao pode ficar pronto sem build completa');
  check((await a.call('selectBuild', { light: 'magic_bolt', heavy: 'frost_nova' })).ok, 'Alice monta build');
  check((await b.call('selectBuild', { light: 'stomp', heavy: 'lightning' })).ok, 'Bob monta build');
  const early = await a.call('startGame');
  check(!early.ok, 'Nao inicia antes de todos prontos');
  await a.call('setReady', { ready: true });
  await b.call('setReady', { ready: true });
  const notHost = await b.call('startGame');
  check(!notHost.ok, 'So o dono pode iniciar');

  console.log('\nPartida');
  const started = new Promise((r) => b.once('gameStart', r));
  check((await a.call('startGame')).ok, 'Alice inicia a partida');
  const meta = await started;
  check(meta.players.length === 2, 'gameStart com 2 jogadores');
  await wait(100);
  check(c.rooms.find((r) => r.id === roomId).status === 'playing', 'Carol ve a sala como fechada (em jogo)');
  check(!(await c.call('joinRoom', { roomId })).ok, 'Carol nao entra em sala em jogo');

  // Os dois andam um na direcao do outro e lutam
  const startA = a.last.p.find((p) => p.id === a.myId);
  const startB = a.last.p.find((p) => p.id === b.myId);
  // Bob contorna pela borda do mapa (primeiro alinha o Y, depois anda no X); Alice espera e revida.
  const end = Date.now() + 16000;
  let usedPowers = false;
  while (Date.now() < end) {
    const st = a.last;
    const pa = st.p.find((p) => p.id === a.myId);
    const pb = st.p.find((p) => p.id === b.myId);
    const dist = Math.hypot(pb.x - pa.x, pb.y - pa.y);
    const vertical = Math.abs(pa.y - pb.y) > 10;
    b.emit('input', {
      u: vertical && pa.y < pb.y,
      d: vertical && pa.y > pb.y,
      l: !vertical && pa.x < pb.x - 30,
      r: !vertical && pa.x > pb.x + 30,
      atk: dist < 70,
      ax: pa.x,
      ay: pa.y,
    });
    a.emit('input', { atk: dist < 70, ax: pb.x, ay: pb.y });
    if (usedPowers) break;
    if (Math.hypot(pa.x - pb.x, pa.y - pb.y) < 100 && !usedPowers) {
      a.emit('action', { type: 'light', ax: pb.x, ay: pb.y });
      a.emit('action', { type: 'heavy', ax: pb.x, ay: pb.y });
      b.emit('action', { type: 'light', ax: pa.x, ay: pa.y });
      b.emit('action', { type: 'heavy', ax: pa.x, ay: pa.y });
      usedPowers = true;
    }
    await wait(33);
  }
  const moved = a.last.p.find((p) => p.id === b.myId);
  check(moved.x !== startB.x || moved.y !== startB.y, 'Bob se moveu');
  // deixa a luta rolar mais um pouco
  for (let i = 0; i < 60; i++) {
    const pa = a.last.p.find((p) => p.id === a.myId);
    const pb = a.last.p.find((p) => p.id === b.myId);
    a.emit('input', { atk: true, ax: pb.x, ay: pb.y });
    b.emit('input', { atk: true, ax: pa.x, ay: pa.y });
    await wait(33);
  }
  const fa = a.last.p.find((p) => p.id === a.myId);
  const fb = a.last.p.find((p) => p.id === b.myId);
  check(usedPowers, 'Jogadores chegaram perto e usaram poderes');
  const tookDamage = fa.hp < fa.mhp || fb.hp < fb.mhp || fa.d + fb.d > 0;
  check(tookDamage, `Houve dano (Alice ${fa.hp}/${fa.mhp} m${fa.d}, Bob ${fb.hp}/${fb.mhp} m${fb.d})`);

  console.log('\nSaida no meio da partida');
  const ended = new Promise((r) => a.once('gameEnd', r));
  b.disconnect();
  const result = await ended;
  check(result.reason === 'abandon', 'Partida termina quando sobra 1 jogador');
  check(result.scores.length === 1 && result.scores[0].id === a.myId, 'Placar final enviado');

  a.disconnect();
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
