import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';

const serverDirectory = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(serverDirectory, '..');
const port = Number.parseInt(process.env.PORT || '8080', 10);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535.');
}
const maxPlayers = 16;
const maxMessagesPerSecond = 40;
const maxSocketBacklog = 256 * 1024;
const maxStateBacklog = 64 * 1024;
const clients = new Set();
const chatHistory = [];
const allowedOrigins = new Set(
  (process.env.SALTWAKE_ALLOWED_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
);

const mimeTypes = {
  '.css': 'text/css; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.html': 'text/html; charset=utf-8',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webm': 'video/webm',
  '.webp': 'image/webp',
  '.wgsl': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

function randomId() {
  return randomBytes(12).toString('hex');
}

function cleanAppearance(value) {
  const appearance = {
    body: 'masculine',
    hair: 'short',
    accessory: 'none',
    skin: '#f1c27d',
    coat: '#1e3a5f',
    hairColor: '#38251a',
  };
  if (!value || typeof value !== 'object') return appearance;
  if (['masculine', 'feminine'].includes(value.body)) appearance.body = value.body;
  if (['short', 'long', 'curly', 'bald'].includes(value.hair)) appearance.hair = value.hair;
  if (['none', 'cap', 'glasses', 'scarf'].includes(value.accessory)) appearance.accessory = value.accessory;
  for (const key of ['skin', 'coat', 'hairColor']) {
    if (typeof value[key] === 'string' && /^#[0-9a-f]{6}$/i.test(value[key])) appearance[key] = value[key];
  }
  return appearance;
}

function cleanState(value) {
  const state = {};
  if (!value || typeof value !== 'object') return state;
  for (const key of ['x', 'y', 'z', 'heading', 'pitch', 'roll', 'speed', 'waterline', 'health']) {
    const number = value[key];
    if (typeof number === 'number' && Number.isFinite(number)) {
      state[key] = Math.max(-1000000, Math.min(1000000, number));
    }
  }
  if (['boat', 'car', 'tank', 'plane', 'foot'].includes(value.vehicle)) state.vehicle = value.vehicle;
  state.appearance = cleanAppearance(value.appearance);
  return state;
}

function cleanProfile(client, packet) {
  if (typeof packet.name === 'string') client.name = packet.name.trim().slice(0, 22) || 'Captain';
  if (typeof packet.color === 'string' && /^#[0-9a-f]{6}$/i.test(packet.color)) client.color = packet.color;
  if (packet.appearance && typeof packet.appearance === 'object') {
    client.player.appearance = cleanAppearance(packet.appearance);
  }
}

function playerSnapshot(client) {
  return {
    id: client.id,
    ...client.player,
    name: client.name,
    color: client.color,
  };
}

function send(client, packet, onError) {
  if (client.socket.readyState !== WebSocket.OPEN) return false;
  if (client.socket.bufferedAmount > maxSocketBacklog) {
    client.socket.close(1013, 'Connection is too slow');
    return false;
  }
  if (packet.type === 'peer_state' && client.socket.bufferedAmount > maxStateBacklog) return false;
  client.socket.send(JSON.stringify(packet), (error) => {
    if (error) {
      console.warn('Could not send a main-room message:', error.message);
      if (onError) onError();
    }
  });
  return true;
}

function broadcast(packet, excludedClient) {
  for (const client of clients) {
    if (client !== excludedClient && client.joined) send(client, packet);
  }
}

function reject(client, message) {
  send(client, { type: 'error', message }, () => client.socket.terminate());
  if (client.socket.readyState === WebSocket.OPEN) {
    setTimeout(() => {
      if (client.socket.readyState === WebSocket.OPEN) client.socket.close(1008, 'Invalid room request');
    }, 100);
  }
}

function isAllowedOrigin(request) {
  const origin = request.headers.origin;
  if (!origin) return false;
  if (allowedOrigins.has(origin)) return true;
  const forwardedProto = request.headers['x-forwarded-proto'];
  const protocol = forwardedProto
    ? forwardedProto.split(',')[0].trim()
    : (request.socket.encrypted ? 'https' : 'http');
  return origin === `${protocol}://${request.headers.host}`;
}

function acceptSequence(client, sequence) {
  if (Number.isSafeInteger(sequence) && sequence >= 0) {
    if (sequence <= client.sequence) return null;
    client.sequence = sequence;
  } else {
    client.sequence += 1;
  }
  return client.sequence;
}

function handleJoin(client, packet) {
  if (client.joined) {
    reject(client, 'This connection has already joined the main room.');
    return;
  }
  const joinedCount = Array.from(clients).filter((peer) => peer.joined).length;
  if (joinedCount >= maxPlayers) {
    reject(client, 'The main room is full. Try again later.');
    return;
  }
  client.name = typeof packet.name === 'string' ? packet.name.trim().slice(0, 22) || 'Captain' : 'Captain';
  client.color = /^#[0-9a-f]{6}$/i.test(packet.color || '') ? packet.color : '#38bdf8';
  client.player = {
    ...cleanState(packet.state),
    appearance: cleanAppearance(packet.appearance),
  };
  const peers = Array.from(clients)
    .filter((peer) => peer.joined)
    .map(playerSnapshot);
  client.joined = true;
  send(client, {
    type: 'welcome',
    selfId: client.id,
    peers,
    messages: chatHistory,
  });
  broadcast({ type: 'peer_joined', player: playerSnapshot(client) }, client);
}

function handleMessage(client, packet) {
  if (!packet || typeof packet.type !== 'string') {
    reject(client, 'Invalid main-room message.');
    return;
  }
  if (!client.joined) {
    if (packet.type !== 'join') {
      reject(client, 'Join the main room before sending messages.');
      return;
    }
    handleJoin(client, packet);
    return;
  }

  if (packet.type === 'state') {
    const sequence = acceptSequence(client, packet.sequence);
    if (sequence === null) return;
    client.player = { ...client.player, ...cleanState(packet.state) };
    broadcast({ type: 'peer_state', player: playerSnapshot(client), sequence }, client);
  } else if (packet.type === 'profile') {
    const sequence = acceptSequence(client, packet.sequence);
    if (sequence === null) return;
    cleanProfile(client, packet);
    broadcast({ type: 'peer_state', player: playerSnapshot(client), sequence }, client);
  } else if (packet.type === 'action') {
    if (!['swing', 'salute'].includes(packet.action) &&
        !(packet.action === 'relay' && ['tide', 'gale', 'ember'].includes(packet.relay))) return;
    broadcast({
      type: 'peer_action',
      player: {
        ...playerSnapshot(client),
        action: packet.action,
        relay: packet.action === 'relay' ? packet.relay : undefined,
      },
    }, client);
  } else if (packet.type === 'chat') {
    const text = typeof packet.text === 'string' ? packet.text.trim().slice(0, 140) : '';
    if (!text) return;
    const message = {
      id: client.id,
      name: client.name,
      color: client.color,
      text,
    };
    chatHistory.push(message);
    if (chatHistory.length > 30) chatHistory.shift();
    broadcast({ type: 'chat', message }, null);
  }
}

function serveStaticFile(request, response) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
  } catch (error) {
    response.writeHead(400).end('Bad request');
    return;
  }
  if (pathname === '/health') {
    response.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    response.end(JSON.stringify({ status: 'ok', players: Array.from(clients).filter((client) => client.joined).length }));
    return;
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { allow: 'GET, HEAD' }).end('Method not allowed');
    return;
  }

  const relativePath = pathname === '/' ? 'index.html' : pathname.replace(/^[/\\]+/, '');
  const parts = relativePath.split(/[\\/]/);
  if (parts.some((part) => part.startsWith('.') || part === 'server' || part === 'node_modules')) {
    response.writeHead(404).end('Not found');
    return;
  }
  const filePath = path.resolve(webRoot, relativePath);
  const relativeToRoot = path.relative(webRoot, filePath);
  if (relativeToRoot.startsWith('..') || path.isAbsolute(relativeToRoot)) {
    response.writeHead(404).end('Not found');
    return;
  }
  const contentType = mimeTypes[path.extname(filePath).toLowerCase()];
  if (!contentType) {
    response.writeHead(404).end('Not found');
    return;
  }

  stat(filePath).then((fileInfo) => {
    if (!fileInfo.isFile()) {
      response.writeHead(404).end('Not found');
      return;
    }
    response.writeHead(200, {
      'content-type': contentType,
      'content-length': fileInfo.size,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    if (request.method === 'HEAD') {
      response.end();
      return;
    }
    const stream = createReadStream(filePath);
    stream.on('error', (error) => {
      console.error('Static file read failed:', error.message);
      if (!response.headersSent) response.writeHead(500);
      response.end('Could not read the requested file.');
    });
    stream.pipe(response);
  }).catch((error) => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
      response.writeHead(404).end('Not found');
      return;
    }
    console.error('Static file lookup failed:', error.message);
    response.writeHead(500).end('Could not read the requested file.');
  });
}

const httpServer = createServer(serveStaticFile);
const webSocketServer = new WebSocketServer({
  noServer: true,
  maxPayload: 16 * 1024,
});

httpServer.on('upgrade', (request, socket, head) => {
  let pathname;
  try {
    pathname = new URL(request.url, 'http://localhost').pathname;
  } catch (error) {
    socket.destroy();
    return;
  }
  if (pathname !== '/room') {
    socket.destroy();
    return;
  }
  if (!isAllowedOrigin(request)) {
    socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return;
  }
  webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
    webSocketServer.emit('connection', webSocket, request);
  });
});

webSocketServer.on('connection', (socket) => {
  if (clients.size >= maxPlayers) {
    socket.send(JSON.stringify({ type: 'error', message: 'The main room is full. Try again later.' }), (error) => {
      if (error) socket.terminate();
      else socket.close(1013, 'Main room is full');
    });
    return;
  }
  const client = {
    id: randomId(),
    socket,
    joined: false,
    name: 'Captain',
    color: '#38bdf8',
    player: {},
    sequence: 0,
    rateWindowStart: Date.now(),
    messageCount: 0,
  };
  clients.add(client);
  socket.on('message', (raw) => {
    const now = Date.now();
    if (now - client.rateWindowStart >= 1000) {
      client.rateWindowStart = now;
      client.messageCount = 0;
    }
    client.messageCount += 1;
    if (client.messageCount > maxMessagesPerSecond) {
      reject(client, 'Too many messages. Slow down and reconnect.');
      return;
    }
    let packet;
    try {
      packet = JSON.parse(raw.toString());
    } catch (error) {
      reject(client, 'Invalid JSON in main-room message.');
      return;
    }
    handleMessage(client, packet);
  });
  socket.on('close', () => {
    clients.delete(client);
    if (client.joined) broadcast({ type: 'peer_left', id: client.id });
  });
  socket.on('error', (error) => {
    console.warn('Main-room WebSocket error:', error.message);
  });
});

httpServer.listen(port, '0.0.0.0', () => {
  console.log(`Saltwake Main Room server listening on port ${port}.`);
});

httpServer.on('error', (error) => {
  console.error('Main Room server failed:', error.message);
  process.exitCode = 1;
});
