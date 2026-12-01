// Gera a versao estatica do jogo (so a pagina) em dist/, para hospedar na Vercel
// ou em qualquer hospedagem de arquivos. O servidor do jogo roda em outro lugar.
//
//   GAME_SERVER_URL=https://seu-servidor.onrender.com npm run build:web
//
// Tudo usa caminhos relativos, entao dist/ pode virar uma subpasta de outro site
// (ex: public/arena/ do seu projeto na Vercel -> https://seusite.com/arena/).
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'dist');
const url = (process.env.GAME_SERVER_URL || '').trim().replace(/\/$/, '');

if (!url) {
  console.error('Defina GAME_SERVER_URL com o endereco do servidor do jogo.');
  console.error('Ex: GAME_SERVER_URL=https://gameside.onrender.com npm run build:web');
  process.exit(1);
}
if (!/^https?:\/\//.test(url)) {
  console.error('GAME_SERVER_URL precisa comecar com https:// (ou http:// para testes locais).');
  process.exit(1);
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.cpSync(path.join(ROOT, 'public'), OUT, { recursive: true });
fs.cpSync(path.join(ROOT, 'shared'), path.join(OUT, 'shared'), { recursive: true });

// cliente do socket.io (no modo servidor ele e entregue pelo proprio socket.io)
const clientDir = path.join(path.dirname(require.resolve('socket.io/package.json')), 'client-dist');
fs.mkdirSync(path.join(OUT, 'socket.io'), { recursive: true });
fs.copyFileSync(path.join(clientDir, 'socket.io.min.js'), path.join(OUT, 'socket.io', 'socket.io.js'));

fs.writeFileSync(
  path.join(OUT, 'config.js'),
  '// Gerado por tools/build-web.js\nwindow.GAME_SERVER_URL = ' + JSON.stringify(url) + ';\n'
);

console.log('Pagina gerada em dist/ apontando para ' + url);
