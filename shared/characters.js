// Os 6 personagens. Todo o balanceamento de personagem fica aqui.
//
// stats:
//   hp      - vida maxima
//   speed   - pixels/segundo
//   melee   - golpe do clique: dmg (dano), range (alcance em px), cd (segundos entre golpes)
// passive  - tratado em shared/combat.js (dano) e server/game.js (regen)
//
// sprite: grade de pixels (cada letra = cor da paleta, '.' = transparente).
(function (root, factory) {
  const mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else root.GameCharacters = mod;
})(typeof self !== 'undefined' ? self : this, function () {
  // corpo base 10x12 reutilizado; cada personagem troca as 4 primeiras linhas (cabeca/chapeu)
  const BODY = [
    '..oSSSSo..',
    '..oSeSeo..',
    '..oSSSSo..',
    '.oBBBBBBo.',
    'oSoBAABoSo',
    'oSoBBBBoSo',
    '..oBBBBo..',
    '..oLo.oLo.',
  ];
  const sprite = (head) => head.concat(BODY);

  const CHARACTERS = [
    {
      id: 'knight',
      name: 'Cavaleiro',
      role: 'Tanque',
      desc: 'Muita vida e armadura. Lento, mas dificil de derrubar.',
      hp: 150,
      speed: 150,
      melee: { dmg: 10, range: 46, cd: 0.65 },
      passive: { type: 'armor', reduction: 0.1, text: 'Armadura: recebe 10% menos dano.' },
      palette: { o: '#1b1b24', S: '#e8c39e', e: '#1b1b24', B: '#8a95a8', A: '#d4af37', L: '#4a4f5c', H: '#b8c2d1', P: '#c0392b' },
      sprite: sprite(['...oPPo...', '..oHHHHo..', '.oHHHHHHo.', '.oHHHHHHo.']),
    },
    {
      id: 'berserker',
      name: 'Berserker',
      role: 'Lutador',
      desc: 'Bate forte e fica mais perigoso quanto menos vida tem.',
      hp: 120,
      speed: 160,
      melee: { dmg: 11, range: 44, cd: 0.7 },
      passive: { type: 'rage', maxBonus: 0.4, text: 'Furia: ate +40% de dano conforme perde vida.' },
      palette: { o: '#1b1b24', S: '#d9a066', e: '#1b1b24', B: '#8b3a2a', A: '#e0e0e0', L: '#3d2a1e', H: '#e0e0e0', R: '#c84b31' },
      sprite: sprite(['.H......H.', '.HoRRRRoH.', '..oRRRRo..', '..oRRRRo..']),
    },
    {
      id: 'rogue',
      name: 'Ladina',
      role: 'Assassina',
      desc: 'Muito rapida, golpes velozes e criticos. Pouca vida.',
      hp: 95,
      speed: 195,
      melee: { dmg: 7, range: 38, cd: 0.35 },
      passive: { type: 'crit', chance: 0.25, mult: 1.8, text: 'Critico: 25% de chance de causar 180% de dano.' },
      palette: { o: '#1b1b24', S: '#e8c39e', e: '#7cfc00', B: '#2e3b2e', A: '#7a7a7a', L: '#1f261f', H: '#3b4a3b' },
      sprite: sprite(['...oHHo...', '..oHHHHo..', '.oHHHHHHo.', '.oHHHHHHo.']),
    },
    {
      id: 'mage',
      name: 'Mago',
      role: 'Conjurador',
      desc: 'Fragil no corpo a corpo, mas os poderes recarregam mais rapido e batem mais.',
      hp: 110,
      speed: 165,
      melee: { dmg: 7, range: 40, cd: 0.5 },
      passive: { type: 'arcane', cdr: 0.4, powerBonus: 0.4, text: 'Arcano: poderes recarregam 40% mais rapido e causam +40% de dano.' },
      palette: { o: '#1b1b24', S: '#e8c39e', e: '#1b1b24', B: '#3b4cc0', A: '#f1c40f', L: '#2a2f6b', H: '#5a3fc0', Y: '#f1c40f' },
      sprite: sprite(['....oHo...', '...oHYHo..', '..oHHHHHo.', '.oHHHHHHHo']),
    },
    {
      id: 'druid',
      name: 'Druida',
      role: 'Sustentacao',
      desc: 'Equilibrado e regenera vida constantemente.',
      hp: 120,
      speed: 160,
      melee: { dmg: 8, range: 42, cd: 0.5 },
      passive: { type: 'regen', hps: 4.5, text: 'Regeneracao: recupera 4,5 de vida por segundo.' },
      palette: { o: '#1b1b24', S: '#c99a6b', e: '#1b1b24', B: '#4e7d3a', A: '#a0522d', L: '#3a2a1a', H: '#6b8e23', G: '#9acd32' },
      sprite: sprite(['.G.oHHo.G.', '..GHHHHG..', '..oHHHHo..', '..oHHHHo..']),
    },
    {
      id: 'vampire',
      name: 'Vampiro',
      role: 'Duelista',
      desc: 'Rapido e se cura com todo dano que causa.',
      hp: 105,
      speed: 175,
      melee: { dmg: 8, range: 42, cd: 0.45 },
      passive: { type: 'lifesteal', ratio: 0.25, text: 'Roubo de vida: cura 25% de todo dano causado.' },
      palette: { o: '#1b1b24', S: '#d8d8e0', e: '#e01e37', B: '#1b1b24', A: '#e01e37', L: '#2a1a2a', H: '#2b2b3a', C: '#7b1e2a' },
      sprite: sprite(['..........', '..oHHHHo..', '.CoHHHHoC.', 'CC.oHHo.CC']),
    },
  ];

  const CHARACTERS_BY_ID = {};
  for (const c of CHARACTERS) CHARACTERS_BY_ID[c.id] = c;

  return { CHARACTERS, CHARACTERS_BY_ID };
});
