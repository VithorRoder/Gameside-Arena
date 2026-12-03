// Constantes globais do jogo. Compartilhado entre servidor (require) e cliente (window.GameConfig).
(function (root, factory) {
  const mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else root.GameConfig = mod;
})(typeof self !== 'undefined' ? self : this, function () {
  return {
    TICK_RATE: 30, // simulacoes por segundo no servidor
    MAX_PLAYERS: 6,
    MIN_PLAYERS_TO_START: 2,

    PLAYER_RADIUS: 14,
    MELEE_ARC_DEG: 100, // abertura do golpe corpo a corpo (clique do mouse)

    RESPAWN_TIME: 3, // segundos
    SPAWN_INVULN: 1.5, // segundos de invulnerabilidade ao renascer

    // Modo "Contra Bots" (PvE): jogadores (1 a 6) em equipe contra uma equipe de bots.
    PVE: {
      minPlayers: 1,
      maxBots: 6,
      defaultBots: 3,
      // abates da equipe para vencer = base + porEquipe * (tamanho da maior equipe - 1)
      teamKillBase: 10,
      teamKillPerMember: 5,
      difficulties: {
        easy: { name: 'Facil', aimError: 0.35, think: 0.45, powerChance: 0.35, dmgMult: 0.7, lead: 0 },
        normal: { name: 'Normal', aimError: 0.16, think: 0.25, powerChance: 0.7, dmgMult: 0.9, lead: 0.6 },
        hard: { name: 'Dificil', aimError: 0.06, think: 0.12, powerChance: 1, dmgMult: 1.1, lead: 1 },
      },
      defaultDifficulty: 'normal',
    },

    MATCH: {
      killLimit: 10, // primeiro a 10 abates vence
      timeLimit: 180, // ou quem tiver mais abates em 3 min
      endScreenTime: 8, // segundos mostrando o placar antes de voltar para a sala
    },

    MAP: {
      width: 1600,
      height: 1000,
      // obstaculos retangulares (bloqueiam movimento e projeteis)
      walls: [
        { x: 350, y: 220, w: 160, h: 40 },
        { x: 1090, y: 220, w: 160, h: 40 },
        { x: 350, y: 740, w: 160, h: 40 },
        { x: 1090, y: 740, w: 160, h: 40 },
        { x: 760, y: 420, w: 80, h: 160 },
        { x: 560, y: 470, w: 40, h: 60 },
        { x: 1000, y: 470, w: 40, h: 60 },
        { x: 200, y: 450, w: 40, h: 100 },
        { x: 1360, y: 450, w: 40, h: 100 },
      ],
      spawns: [
        { x: 120, y: 120 },
        { x: 1480, y: 880 },
        { x: 1480, y: 120 },
        { x: 120, y: 880 },
        { x: 800, y: 110 },
        { x: 800, y: 890 },
      ],
    },
  };
});
