# Gameside Arena

Arena multiplayer em pixel art, todos contra todos, ate 6 jogadores por sala.
Servidor autoritativo em Node.js + Socket.IO, cliente em Canvas HTML5.

## Rodar

```
npm install
npm start          # http://localhost:3000  (abra em varias abas/PCs para testar)
npm test           # teste de ponta a ponta (salas, build, partida, dano, saida)
npm run balance    # relatorio de balanceamento + simulacao de duelos
```

## Controles

| Acao | Tecla |
|---|---|
| Mover | W A S D |
| Golpe corpo a corpo (segure) | Clique esquerdo |
| Poder leve | Q (ou 1) |
| Poder forte | E (ou 2, ou clique direito) |

Os poderes miram no cursor do mouse.

## Fluxo

1. **Lobby**: escolha seu nome, crie uma sala (2 a 6 jogadores) ou entre numa sala aberta.
   O painel mostra as salas **abertas** (aguardando jogadores) e **fechadas** (em jogo).
2. **Sala**: escolha um personagem (cada personagem so pode ser usado por um jogador na sala)
   e monte a build com **1 poder leve + 1 poder forte**. Clique em "Estou pronto".
3. O dono da sala inicia quando todos estiverem prontos.
4. **Partida**: vence quem fizer 10 abates primeiro, ou quem tiver mais abates em 3 minutos.
   Renascimento em 3s com 1,5s de invulnerabilidade. No fim, todos voltam para a sala.

### Modo contra bots (PvE)

No lobby, o painel **Contra bots** cria uma sala onde os jogadores (1 a 6) jogam juntos contra
uma equipe de bots. Da para jogar sozinho: o minimo e 1 jogador. A sala aparece na lista como
qualquer outra (marcada como CONTRA BOTS) e os amigos podem entrar enquanto ela estiver aberta.

- O dono escolhe a quantidade de bots (1 a 6) e a dificuldade (Facil, Normal, Dificil) na sala.
- Os bots recebem personagem e build aleatorios e seguem as mesmas regras dos jogadores.
- Sem fogo amigo: aliados nao se ferem. Vence a primeira equipe a chegar no limite de abates
  (10 + 5 por membro extra da maior equipe) ou quem tiver mais abates em 3 minutos.
- Ajustes da IA e do placar ficam em `shared/config.js` (`PVE`); a IA esta em `server/bots.js`.

## Colocar online (jogar com amigos)

O jogo tem duas partes:

- **Servidor** (`server/`): processo Node que fica sempre ligado, com WebSocket. **Nao roda na Vercel**
  (la so existem funcoes serverless). Hospede no **Render** ou **Railway**.
- **Pagina** (`public/` + `shared/`): o proprio servidor ja entrega. Opcionalmente pode ficar na **Vercel**.

Primeiro suba o projeto para um repositorio no GitHub (o `.gitignore` ja ignora `node_modules/` e `dist/`).

### Passo 1: servidor no Render (gratis, mas dorme sem uso)

1. Em render.com: **New > Blueprint** e escolha o repositorio. O `render.yaml` ja configura tudo.
2. Quando terminar, abra `https://<nome>.onrender.com/health`. Deve mostrar `{"ok":true,...}`.
3. Pronto: `https://<nome>.onrender.com` ja e o jogo completo. Mande o link para os amigos.

No plano gratis o servidor dorme depois de ~15 min sem ninguem. O primeiro acesso depois disso
leva ~1 min (a pagina mostra "Acordando o servidor...").

### Passo 1 (alternativa): servidor no Railway (pago por uso, nao dorme)

1. Em railway.com: **New Project > Deploy from GitHub repo**. O `railway.json` define o start e o health check.
2. Em **Settings > Networking > Generate Domain** para ganhar uma URL publica.

### Passo 2 (opcional): pagina na Vercel

So faca isso se quiser o jogo no seu dominio da Vercel. O servidor continua no Render/Railway.

**Projeto novo so para o jogo:** importe o repositorio na Vercel. O `vercel.json` ja define o build.
Em **Settings > Environment Variables** crie `GAME_SERVER_URL` = URL do servidor (ex. `https://gameside.onrender.com`)
e faca o deploy de novo.

**Dentro de um projeto que voce ja tem:** gere a pagina e copie para a pasta publica do seu projeto:

```
GAME_SERVER_URL=https://gameside.onrender.com npm run build:web
```

Copie o conteudo de `dist/` para, por exemplo, `public/arena/` do seu projeto. O jogo fica em
`https://seusite.vercel.app/arena/` (todos os caminhos sao relativos, funciona em subpasta).

**Depois**, no servidor (Render/Railway), crie a variavel `ALLOWED_ORIGINS` com o endereco do seu site
(ex. `https://seusite.vercel.app`) para so a sua pagina poder conectar. Varios enderecos: separe por virgula.
Sem essa variavel, qualquer site pode conectar.

### Variaveis de ambiente

| Onde | Variavel | Para que |
|---|---|---|
| Servidor | `PORT` | porta (Render/Railway definem sozinhos) |
| Servidor | `ALLOWED_ORIGINS` | sites que podem conectar, separados por virgula |
| Vercel / build | `GAME_SERVER_URL` | endereco do servidor que a pagina usa |

### Latencia e previsao de movimento

O proprio movimento (WASD) e previsto no cliente: o personagem anda na hora e o servidor
confirma depois. Dano, vida, acertos e efeitos continuam decididos so pelo servidor.

- O cliente manda 1 comando a cada 1/30 s com numero de sequencia; o servidor aplica cada um
  com o mesmo passo (`shared/physics.js`) e devolve o ultimo que aplicou.
- A cada snapshot, o cliente parte da posicao oficial e reaplica os comandos ainda nao
  confirmados. Diferencas (ex.: levou lentidao/atordoamento) sao corrigidas suavemente.
- O servidor so aceita comandos dentro do tempo real (anti speed hack).

Para testar: `http://localhost:3000/?lag=150` simula 150 ms de ping, e `?pred=0` desliga a
previsao para comparar. O ping aparece no topo da tela durante a partida.
`GameClient.debug()` no console mostra a posicao prevista x a do servidor.

## Onde ficam os numeros

Todo o balanceamento esta em `shared/` e vale ao mesmo tempo para servidor, cliente e simulador:

| Arquivo | O que tem |
|---|---|
| `shared/characters.js` | vida, velocidade, golpe e passiva dos 6 personagens |
| `shared/powers.js` | os 20 poderes (dano, recarga, area, efeitos) + parametros do simulador (`sim`) |
| `shared/combat.js` | formulas de dano (armadura, furia, critico, arcano, roubo de vida, regeneracao) |
| `shared/config.js` | mapa, tempo de partida, limite de abates, respawn |

Fluxo para balancear: mude um numero, rode `npm run balance`, veja as taxas de vitoria e
os alertas (`<< FORTE DEMAIS` / `<< FRACO DEMAIS`), repita. Depois confirme jogando.

## Estrutura

```
server/index.js     HTTP + Socket.IO
server/rooms.js     lobby, salas, personagem/build, pronto, iniciar
server/game.js      simulacao da partida (30 ticks/s), dano, status, abates, respawn, equipes
server/bots.js      IA dos bots do modo contra bots
server/powers.js    implementacao de cada tipo de poder
server/geometry.js  colisao com paredes, raycast
public/js/app.js    telas de lobby e sala
public/js/game.js   entrada e renderizacao da partida
public/js/sprites.js  sprites em texto -> canvas
tools/balance.js    relatorio + simulacao Monte Carlo
tools/smoke-test.js teste de ponta a ponta com clientes falsos
tools/pve-test.js   teste do modo contra bots
```
