// Testes do modelo de movimento (sem rede): `node tools/prediction-test.js`
// - o servidor aplica cada comando com o mesmo passo que o cliente preve
// - a previsao + reconciliacao chega na mesma posicao do servidor
// - mandar comandos a mais (speed hack) nao faz andar mais rapido
const Game = require('../server/game');
const Physics = require('../shared/physics');
const { CHARACTERS_BY_ID } = require('../shared/characters');

let failures = 0;
function check(cond, msg) {
  console.log((cond ? '  ok   ' : '  FALHA ') + msg);
  if (!cond) failures++;
}

function makeGame() {
  const io = { to: () => ({ emit() {} }) };
  const room = {
    id: 't',
    players: new Map([
      ['a', { id: 'a', name: 'A', charId: 'rogue', light: 'magic_bolt', heavy: 'whirlwind' }],
      ['b', { id: 'b', name: 'B', charId: 'knight', light: 'stomp', heavy: 'frost_nova' }],
    ]),
  };
  const g = new Game(room, io, () => {});
  for (const p of g.players.values()) p.invulnT = 0;
  return g;
}

const STEP = Physics.MOVE_STEP;
const rogue = CHARACTERS_BY_ID.rogue;

console.log('\nPrevisao igual ao servidor');
{
  const g = makeGame();
  const a = g.players.get('a');
  a.x = 600;
  a.y = 650;
  // cliente preve 60 comandos (2s) andando na diagonal e contra parede
  const client = { x: a.x, y: a.y };
  const cmds = [];
  for (let i = 1; i <= 60; i++) {
    const cmd = { s: i, u: i < 30, r: true, d: false, l: false };
    cmds.push(cmd);
    Physics.applyMove(client, cmd, rogue.speed, STEP);
  }
  for (const c of cmds) {
    g.handleInput('a', c);
    g.update(STEP); // um tick por comando
  }
  check(a.lastSeq === 60, 'servidor confirmou todos os comandos (lastSeq = ' + a.lastSeq + ')');
  const err = Math.hypot(a.x - client.x, a.y - client.y);
  check(err < 0.01, 'posicao prevista == posicao do servidor (erro ' + err.toFixed(4) + ' px)');
}

console.log('\nReconciliacao com comandos ainda nao confirmados');
{
  const g = makeGame();
  const a = g.players.get('a');
  a.x = 300;
  a.y = 300;
  const client = { x: a.x, y: a.y };
  const pending = [];
  for (let i = 1; i <= 20; i++) {
    const cmd = { s: i, r: true, d: i % 2 === 0, u: false, l: false };
    Physics.applyMove(client, cmd, rogue.speed, STEP);
    pending.push(cmd);
  }
  // servidor so recebeu os 12 primeiros (os outros "estao no caminho")
  for (const c of pending.slice(0, 12)) {
    g.handleInput('a', c);
    g.update(STEP);
  }
  const pos = { x: a.x, y: a.y };
  for (const c of pending.filter((c) => c.s > a.lastSeq)) Physics.applyMove(pos, c, rogue.speed, STEP);
  const err = Math.hypot(pos.x - client.x, pos.y - client.y);
  check(err < 0.01, 'snapshot + comandos pendentes reaplicados = previsao (erro ' + err.toFixed(4) + ' px)');
}

console.log('\nAnti speed hack');
{
  const g = makeGame();
  const a = g.players.get('a');
  a.x = 100;
  a.y = 950;
  const x0 = a.x;
  // em 1 segundo de jogo o cliente manda 300 comandos (10x o normal)
  for (let t = 0; t < 30; t++) {
    for (let k = 0; k < 10; k++) g.handleInput('a', { s: t * 10 + k + 1, r: true });
    g.update(STEP);
  }
  const moved = a.x - x0;
  const max = rogue.speed * (30 * STEP + 0.25) + 1;
  check(moved <= max, `andou ${moved.toFixed(0)} px em 1s (limite ${max.toFixed(0)}, velocidade ${rogue.speed})`);
  check(a.moveQueue.length <= 10, 'fila de comandos limitada (' + a.moveQueue.length + ')');
}

console.log('\nNao anda atordoado/preso, mas confirma o comando');
{
  const g = makeGame();
  const a = g.players.get('a');
  a.x = 300;
  a.y = 300;
  a.stunT = 1;
  g.handleInput('a', { s: 1, r: true });
  g.update(STEP);
  check(a.x === 300 && a.lastSeq === 1, 'atordoado: ficou parado e confirmou o comando 1');
  a.stunT = 0;
  a.rootT = 1;
  g.handleInput('a', { s: 2, r: true });
  g.update(STEP);
  check(a.x === 300 && a.lastSeq === 2, 'preso: ficou parado e confirmou o comando 2');
}

console.log(failures ? `\n${failures} verificacao(oes) falharam` : '\nTudo certo!');
process.exit(failures ? 1 : 0);
