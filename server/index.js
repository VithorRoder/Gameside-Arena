// Servidor HTTP + Socket.IO.
//
// Variaveis de ambiente:
//   PORT             porta (Render/Railway definem sozinhos)
//   ALLOWED_ORIGINS  sites que podem conectar, separados por virgula
//                    ex: https://meujogo.vercel.app,https://meusite.com
//                    vazio = qualquer site pode conectar
const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const RoomManager = require('./rooms');

const PORT = process.env.PORT || 3000;
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((s) => s.trim().replace(/\/$/, ''))
  .filter(Boolean);

const app = express();
app.use(express.static(path.join(__dirname, '..', 'public')));
app.use('/shared', express.static(path.join(__dirname, '..', 'shared')));

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: ALLOWED_ORIGINS.length ? ALLOWED_ORIGINS : true },
});
const rooms = new RoomManager(io);

// usado pelo Render/Railway para saber se o servidor esta de pe
app.get('/health', (req, res) => {
  res.json({ ok: true, rooms: rooms.rooms.size, players: rooms.clients.size });
});

io.on('connection', (socket) => rooms.attach(socket));

server.listen(PORT, () => {
  console.log('Servidor rodando em http://localhost:' + server.address().port);
  console.log('Origens permitidas: ' + (ALLOWED_ORIGINS.length ? ALLOWED_ORIGINS.join(', ') : 'todas'));
});

module.exports = { app, server, io, rooms };
