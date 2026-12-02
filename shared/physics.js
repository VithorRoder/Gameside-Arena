// Movimento e colisao com paredes. Compartilhado entre servidor e cliente para que a
// previsao de movimento do cliente calcule EXATAMENTE o mesmo passo que o servidor.
(function (root, factory) {
  const isNode = typeof module === 'object' && module.exports;
  const mod = factory(isNode ? require('./config') : root.GameConfig);
  if (isNode) module.exports = mod;
  else root.GamePhysics = mod;
})(typeof self !== 'undefined' ? self : this, function (C) {
  // Duracao de um comando de movimento. O cliente envia 1 comando a cada MOVE_STEP
  // e o servidor aplica cada comando com esse mesmo dt.
  const MOVE_STEP = 1 / 30;

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  // Empurra um circulo (ent.x, ent.y, raio r) para fora das paredes e dos limites do mapa.
  function collideWalls(ent, r) {
    for (const w of C.MAP.walls) {
      const cx = clamp(ent.x, w.x, w.x + w.w);
      const cy = clamp(ent.y, w.y, w.y + w.h);
      const dx = ent.x - cx;
      const dy = ent.y - cy;
      const d2 = dx * dx + dy * dy;
      if (d2 >= r * r) continue;
      if (d2 > 0.0001) {
        const d = Math.sqrt(d2);
        ent.x += (dx / d) * (r - d);
        ent.y += (dy / d) * (r - d);
      } else {
        // centro dentro do retangulo: sai pelo lado mais proximo
        const left = ent.x - w.x;
        const right = w.x + w.w - ent.x;
        const top = ent.y - w.y;
        const bottom = w.y + w.h - ent.y;
        const m = Math.min(left, right, top, bottom);
        if (m === left) ent.x = w.x - r;
        else if (m === right) ent.x = w.x + w.w + r;
        else if (m === top) ent.y = w.y - r;
        else ent.y = w.y + w.h + r;
      }
    }
    ent.x = clamp(ent.x, r, C.MAP.width - r);
    ent.y = clamp(ent.y, r, C.MAP.height - r);
  }

  // Aplica um comando de movimento (teclas u/d/l/r) por dt segundos.
  function applyMove(ent, keys, speed, dt) {
    const mx = (keys.r ? 1 : 0) - (keys.l ? 1 : 0);
    const my = (keys.d ? 1 : 0) - (keys.u ? 1 : 0);
    if (mx || my) {
      const len = Math.hypot(mx, my);
      ent.x += (mx / len) * speed * dt;
      ent.y += (my / len) * speed * dt;
    }
    collideWalls(ent, C.PLAYER_RADIUS);
  }

  // Velocidade efetiva de um jogador. state = { stunned, rooted, dashing, slowMult, channelMult }
  // Retorna 0 quando o jogador nao pode andar.
  function moveSpeed(char, state) {
    if (state.stunned || state.rooted || state.dashing) return 0;
    return char.speed * (state.slowMult || 1) * (state.channelMult || 1);
  }

  return { MOVE_STEP, clamp, collideWalls, applyMove, moveSpeed };
});
