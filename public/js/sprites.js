// Converte os sprites em texto (shared/characters.js) em canvas, com cache.
(function () {
  const cache = new Map();

  function build(char, scale, flip) {
    const rows = char.sprite;
    const h = rows.length;
    const w = rows[0].length;
    const c = document.createElement('canvas');
    c.width = w * scale;
    c.height = h * scale;
    const g = c.getContext('2d');
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const ch = rows[y][flip ? w - 1 - x : x];
        if (ch === '.') continue;
        g.fillStyle = char.palette[ch] || '#ff00ff';
        g.fillRect(x * scale, y * scale, scale, scale);
      }
    }
    return c;
  }

  function get(char, scale = 3, flip = false) {
    const key = char.id + ':' + scale + ':' + flip;
    if (!cache.has(key)) cache.set(key, build(char, scale, flip));
    return cache.get(key);
  }

  // Canvas novo para usar no DOM (cards da sala).
  function element(char, scale = 4) {
    const src = get(char, scale);
    const c = document.createElement('canvas');
    c.width = src.width;
    c.height = src.height;
    c.className = 'sprite';
    c.getContext('2d').drawImage(src, 0, 0);
    return c;
  }

  window.Sprites = { get, element };
})();
