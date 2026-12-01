// Formulas de dano compartilhadas entre o servidor e o simulador de balanceamento.
// Qualquer mudanca aqui afeta o jogo real E o relatorio de `npm run balance`.
//
// "fighter" = { char, hp, maxHp }   (char = objeto de shared/characters.js)
(function (root, factory) {
  const mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else root.GameCombat = mod;
})(typeof self !== 'undefined' ? self : this, function () {
  // Multiplicador de dano de quem ataca. source: 'melee' | 'power'
  function outgoingMult(attacker, source) {
    const p = attacker.char.passive;
    let m = 1;
    if (p.type === 'rage') {
      const missing = 1 - attacker.hp / attacker.maxHp;
      m *= 1 + p.maxBonus * Math.max(0, Math.min(1, missing));
    }
    if (p.type === 'arcane' && source === 'power') m *= 1 + p.powerBonus;
    return m;
  }

  // Multiplicador de dano recebido por quem defende.
  function incomingMult(target) {
    const p = target.char.passive;
    if (p.type === 'armor') return 1 - p.reduction;
    return 1;
  }

  // Calcula um acerto. rng = funcao () => [0,1). Dano por tempo (veneno) nao critica.
  function computeHit(attacker, target, base, source, rng, canCrit = true) {
    let dmg = base * outgoingMult(attacker, source) * incomingMult(target);
    let crit = false;
    const p = attacker.char.passive;
    if (canCrit && p.type === 'crit' && rng() < p.chance) {
      dmg *= p.mult;
      crit = true;
    }
    return { damage: Math.max(0, dmg), crit };
  }

  // Recarga efetiva de um poder para um personagem.
  function powerCooldown(char, power) {
    const p = char.passive;
    if (p.type === 'arcane') return power.cd * (1 - p.cdr);
    return power.cd;
  }

  // Fracao do dano causado que vira cura (passiva do Vampiro).
  function lifestealRatio(char) {
    return char.passive.type === 'lifesteal' ? char.passive.ratio : 0;
  }

  // Vida regenerada por segundo (passiva do Druida).
  function regenPerSecond(char) {
    return char.passive.type === 'regen' ? char.passive.hps : 0;
  }

  return { outgoingMult, incomingMult, computeHit, powerCooldown, lifestealRatio, regenPerSecond };
});
