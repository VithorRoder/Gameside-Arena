// Os 20 poderes (10 leves + 10 fortes). Todo o balanceamento de poder fica aqui.
//
// Campos comuns:
//   tier   - 'light' (baixo dano, recarga curta, tecla Q) | 'heavy' (alto dano, recarga longa, tecla E)
//   cd     - recarga em segundos (o Mago reduz isso pela passiva)
//   kind   - como o servidor executa o poder (ver server/powers.js)
//   sim    - SO para o simulador de balanceamento (tools/balance.js):
//            hit     = chance estimada de acertar num duelo
//            disrupt = segundos que o inimigo fica sem conseguir bater (empurrao, raiz...)
//            evade   = segundos que voce fica fora do alcance do inimigo
(function (root, factory) {
  const mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else root.GamePowers = mod;
})(typeof self !== 'undefined' ? self : this, function () {
  const LIGHT = [
    {
      id: 'magic_bolt', name: 'Dardo Magico', color: '#9b59ff',
      desc: 'Projetil rapido de dano baixo.',
      cd: 1.5, kind: 'projectile',
      dmg: 8, speed: 620, radius: 6, range: 560,
      sim: { hit: 0.7 },
    },
    {
      id: 'triple_spark', name: 'Faisca Tripla', color: '#ffd23f',
      desc: '3 faiscas em leque, alcance curto.',
      cd: 2.6, kind: 'projectile',
      dmg: 5, count: 3, spread: 0.28, speed: 560, radius: 5, range: 320,
      sim: { hit: 0.6 },
    },
    {
      id: 'dash_strike', name: 'Investida', color: '#ff8c42',
      desc: 'Avanca rapido e fere quem estiver no caminho.',
      cd: 3.0, kind: 'dash',
      dmg: 10, distance: 170, duration: 0.15,
      sim: { hit: 0.75, evade: 0.3 },
    },
    {
      id: 'stomp', name: 'Pisao', color: '#c49a6c',
      desc: 'Dano em area ao redor e deixa lento.',
      cd: 3.5, kind: 'aoe_self',
      dmg: 11, radius: 75, slow: { mult: 0.65, dur: 1.5 },
      sim: { hit: 0.8, disrupt: 0.2 },
    },
    {
      id: 'poison_knife', name: 'Faca Venenosa', color: '#6ab04c',
      desc: 'Faca que envenena (dano ao longo do tempo).',
      cd: 3.0, kind: 'projectile',
      dmg: 4, poison: { dps: 3, dur: 3 }, speed: 650, radius: 5, range: 520,
      sim: { hit: 0.7 },
    },
    {
      id: 'frost_shard', name: 'Estilhaco de Gelo', color: '#7ed6df',
      desc: 'Projetil que deixa o alvo lento.',
      cd: 2.4, kind: 'projectile',
      dmg: 8, slow: { mult: 0.6, dur: 1.8 }, speed: 580, radius: 6, range: 520,
      sim: { hit: 0.7, disrupt: 0.25 },
    },
    {
      id: 'gust', name: 'Rajada', color: '#dff9fb',
      desc: 'Cone curto que empurra os inimigos para longe.',
      cd: 3.0, kind: 'cone',
      dmg: 7, range: 110, angle: 90, knockback: 520,
      sim: { hit: 0.85, disrupt: 0.6 },
    },
    {
      id: 'quick_heal', name: 'Cura Rapida', color: '#55efc4',
      desc: 'Recupera vida instantaneamente.',
      cd: 6.0, kind: 'heal',
      heal: 16,
      sim: {},
    },
    {
      id: 'barrier', name: 'Barreira', color: '#74b9ff',
      desc: 'Escudo temporario que absorve dano.',
      cd: 7.0, kind: 'shield',
      shield: 22, duration: 3,
      sim: {},
    },
    {
      id: 'blink', name: 'Piscar', color: '#a29bfe',
      desc: 'Teleporta uma curta distancia na direcao do mouse.',
      cd: 4.0, kind: 'blink',
      distance: 150,
      sim: { evade: 1.2 },
    },
  ];

  const HEAVY = [
    {
      id: 'fireball', name: 'Bola de Fogo', color: '#ff5e3a',
      desc: 'Projetil lento que explode em area.',
      cd: 10, kind: 'projectile',
      dmg: 0, speed: 380, radius: 10, range: 600, explode: { radius: 80, dmg: 34 },
      sim: { hit: 0.65 },
    },
    {
      id: 'meteor', name: 'Meteoro', color: '#e84118',
      desc: 'Cai no cursor apos 1s. Dano enorme em area.',
      cd: 13, kind: 'delayed_aoe',
      dmg: 46, radius: 95, delay: 1.0, castRange: 420,
      sim: { hit: 0.5 },
    },
    {
      id: 'lightning', name: 'Raio', color: '#f9ca24',
      desc: 'Raio instantaneo em linha reta.',
      cd: 10, kind: 'beam',
      dmg: 32, range: 460, width: 18,
      sim: { hit: 0.75 },
    },
    {
      id: 'whirlwind', name: 'Furacao', color: '#c7ecee',
      desc: 'Gira por 1,6s causando dano ao redor. Pode andar devagar.',
      cd: 12, kind: 'channel_aoe',
      dmgPerTick: 5, ticks: 8, duration: 1.6, radius: 80, moveMult: 0.7,
      sim: { hit: 0.8 },
    },
    {
      id: 'earthquake', name: 'Terremoto', color: '#a0522d',
      desc: 'Grande area ao seu redor que atordoa por 1s.',
      cd: 15, kind: 'aoe_self',
      dmg: 22, radius: 150, stun: 0.9,
      sim: { hit: 0.9, disrupt: 1.0 },
    },
    {
      id: 'piercing_spear', name: 'Lanca Perfurante', color: '#dcdde1',
      desc: 'Lanca muito rapida que atravessa inimigos.',
      cd: 10, kind: 'projectile',
      dmg: 32, speed: 950, radius: 7, range: 720, pierce: true,
      sim: { hit: 0.7 },
    },
    {
      id: 'execute', name: 'Executar', color: '#b33939',
      desc: 'Golpe curto. +40% da vida que falta ao alvo.',
      cd: 10, kind: 'cone',
      dmg: 24, range: 85, angle: 70, executeRatio: 0.4,
      sim: { hit: 0.75 },
    },
    {
      id: 'frost_nova', name: 'Nova de Gelo', color: '#48dbfb',
      desc: 'Congela (prende) quem estiver perto por 1,6s.',
      cd: 12, kind: 'aoe_self',
      dmg: 20, radius: 125, root: 1.6,
      sim: { hit: 0.85, disrupt: 1.0 },
    },
    {
      id: 'life_drain', name: 'Drenar Vida', color: '#8e44ad',
      desc: 'Projetil que cura voce em 100% do dano causado.',
      cd: 11, kind: 'projectile',
      dmg: 28, drain: 1.0, speed: 520, radius: 8, range: 560,
      sim: { hit: 0.7 },
    },
    {
      id: 'mine', name: 'Mina', color: '#e1b12c',
      desc: 'Planta uma mina (max 2). Arma em 0,8s e explode ao toque.',
      cd: 10, kind: 'mine',
      dmg: 42, radius: 80, trigger: 40, armTime: 0.8, life: 25, maxActive: 2,
      sim: { hit: 0.45 },
    },
  ];

  for (const p of LIGHT) p.tier = 'light';
  for (const p of HEAVY) p.tier = 'heavy';

  const ALL = LIGHT.concat(HEAVY);
  const POWERS_BY_ID = {};
  for (const p of ALL) POWERS_BY_ID[p.id] = p;

  // Dano total de um uso do poder (antes de passivas), usado na UI e no balanceamento.
  function nominalDamage(p) {
    let d = p.dmg || 0;
    if (p.count) d *= p.count;
    if (p.poison) d += p.poison.dps * p.poison.dur;
    if (p.explode) d += p.explode.dmg;
    if (p.dmgPerTick) d += p.dmgPerTick * p.ticks;
    return d;
  }

  return { LIGHT, HEAVY, ALL, POWERS_BY_ID, nominalDamage };
});
