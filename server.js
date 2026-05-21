const http = require('http');
const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname);
const WORLD_SIZE = 4000;

const FOOD_COUNT = 1200;
const BOT_COUNT = 15;
const VIRUS_COUNT = 35;
const TICK_RATE = 1000 / 60; // 60 FPS

const MAX_CELLS = 16;
const MIN_SPLIT_MASS = 36;
const EJECT_COST = 18;
const EJECT_MASS = 14;
const MERGE_TIME = 420;

const clients = new Map();
const food = [];
const bots = [];
const ejected = [];
const viruses = [];

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

function randomColor() {
  const hue = Math.floor(Math.random() * 340);
  return `hsl(${hue}, 75%, 55%)`;
}

function generateId() {
  return Math.random().toString(36).slice(2, 10);
}

function randomBotName() {
  const names = ['Shadow', 'Titan', 'Ghost', 'Viper', 'Kraken', 'Blaze', 'Phoenix', 'Ranger', 'Nexus', 'Hunter', 'Storm', 'Fury', 'Wolf', 'Eagle', 'Demon'];
  return names[Math.floor(Math.random() * names.length)];
}

function massToRadius(mass) {
  return Math.sqrt(mass / Math.PI) * 4;
}

function radiusToMass(radius) {
  return Math.PI * (radius / 4) ** 2;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function distance(x1, y1, x2, y2) {
  const dx = x1 - x2;
  const dy = y1 - y2;
  return Math.sqrt(dx * dx + dy * dy);
}

function createCell(x, y, mass, color) {
  return {
    id: generateId(),
    x,
    y,
    mass,
    color,
    vx: 0,
    vy: 0,
    mergeTimer: 0,
  };
}

function totalCellMass(cells) {
  return cells.reduce((sum, cell) => sum + cell.mass, 0);
}

function centerOfCells(cells) {
  let sx = 0;
  let sy = 0;
  let sm = 0;

  cells.forEach(cell => {
    sx += cell.x * cell.mass;
    sy += cell.y * cell.mass;
    sm += cell.mass;
  });

  if (sm <= 0) {
    return { x: WORLD_SIZE / 2, y: WORLD_SIZE / 2, mass: 0 };
  }

  return {
    x: sx / sm,
    y: sy / sm,
    mass: sm,
  };
}

function updateClientCenter(client) {
  const center = centerOfCells(client.cells);

  client.x = center.x;
  client.y = center.y;
  client.mass = center.mass;
}

function keepCellInside(cell) {
  const r = massToRadius(cell.mass);

  cell.x = clamp(cell.x, r, WORLD_SIZE - r);
  cell.y = clamp(cell.y, r, WORLD_SIZE - r);
}

function spawnFood() {
  for (let i = 0; i < FOOD_COUNT; i++) {
    food.push({
      id: generateId(),
      x: Math.random() * (WORLD_SIZE - 100) + 50,
      y: Math.random() * (WORLD_SIZE - 100) + 50,
      mass: Math.random() < 0.8 ? 1 : Math.random() < 0.95 ? 3 : 5,
      color: randomColor(),
    });
  }
}

function spawnOneVirus() {
  return {
    id: generateId(),
    x: Math.random() * (WORLD_SIZE - 200) + 100,
    y: Math.random() * (WORLD_SIZE - 200) + 100,

    // Različite veličine virusa
    mass: Math.random() * 110 + 80,

    color: '#21d65b',
  };
}

function spawnViruses() {
  viruses.length = 0;

  for (let i = 0; i < VIRUS_COUNT; i++) {
    viruses.push(spawnOneVirus());
  }
}

function spawnBots() {
  bots.length = 0;

  for (let i = 0; i < BOT_COUNT; i++) {
    bots.push({
      id: generateId(),

      // Random delovi mape
      x: Math.random() * (WORLD_SIZE - 200) + 100,
      y: Math.random() * (WORLD_SIZE - 200) + 100,

      // Neki botovi imaju veću masu
      mass: (() => {
        const r = Math.random();

        // 60% mali botovi: 25–80
        if (r < 0.60) {
          return Math.random() * 55 + 25;
        }

        // 30% srednji botovi: 90–220
        if (r < 0.90) {
          return Math.random() * 130 + 90;
        }

        // 10% veliki botovi: 260–520
        return Math.random() * 260 + 260;
      })(),

      color: randomColor(),
      name: randomBotName(),
      vx: 0,
      vy: 0,

      targetX: Math.random() * WORLD_SIZE,
      targetY: Math.random() * WORLD_SIZE,
      lastThink: Date.now(),
    });
  }
}

function updateBots() {
  const now = Date.now();

  bots.forEach(bot => {
    // Bot razmišlja na svakih 300-700ms
    if (now - bot.lastThink > Math.random() * 400 + 300) {
      bot.lastThink = now;

      let nearestFood = null;
      let nearestDistance = Infinity;

      // Bot traži najbližu hranu
      for (const f of food) {
        const d = distance(bot.x, bot.y, f.x, f.y);

        if (d < nearestDistance) {
          nearestDistance = d;
          nearestFood = f;
        }
      }

      if (nearestFood) {
        bot.targetX = nearestFood.x;
        bot.targetY = nearestFood.y;
      } else {
        bot.targetX = Math.random() * WORLD_SIZE;
        bot.targetY = Math.random() * WORLD_SIZE;
      }
    }

    const dx = bot.targetX - bot.x;
    const dy = bot.targetY - bot.y;
    const d = Math.sqrt(dx * dx + dy * dy);

    if (d > 1) {
      const radius = massToRadius(bot.mass);
      const speed = Math.max(1.1, Math.min(3.5, 5.6 - radius * 0.042));

      bot.vx += (dx / d) * speed * 0.25;
      bot.vy += (dy / d) * speed * 0.25;
    }

    bot.vx *= 0.9;
    bot.vy *= 0.9;

    bot.x = clamp(bot.x + bot.vx, 0, WORLD_SIZE);
    bot.y = clamp(bot.y + bot.vy, 0, WORLD_SIZE);

    if (bot.mass > 200) {
      bot.mass -= bot.mass * 0.00008;
    }
  });
}

function updateClients() {
  clients.forEach(client => {
    if (client.targetX === undefined || client.targetY === undefined) {
      return;
    }

    client.cells.forEach(cell => {
      const dx = client.targetX - cell.x;
      const dy = client.targetY - cell.y;
      const dist = Math.sqrt(dx * dx + dy * dy);

      if (dist > 8) {
        const nx = dx / dist;
        const ny = dy / dist;

        const radius = massToRadius(cell.mass);

        // Malo sporija igra:
        // manji igrači brži, veći igrači sporiji
        const maxSpeed = Math.max(
          1.4,
          Math.min(5.2, 7.1 - radius * 0.052)
        );

        // Smooth ubrzanje prema pravcu miša
        cell.vx += nx * maxSpeed * 0.18;
        cell.vy += ny * maxSpeed * 0.18;

        // Ograniči maksimalnu brzinu
        const currentSpeed = Math.sqrt(cell.vx * cell.vx + cell.vy * cell.vy);

        if (currentSpeed > maxSpeed) {
          cell.vx = (cell.vx / currentSpeed) * maxSpeed;
          cell.vy = (cell.vy / currentSpeed) * maxSpeed;
        }
      } else {
        // Ako je miš baš na centru, lagano usporava
        cell.vx *= 0.92;
        cell.vy *= 0.92;
      }

      // Smooth kretanje, blago kočenje
      cell.vx *= 0.94;
      cell.vy *= 0.94;

      cell.x += cell.vx;
      cell.y += cell.vy;

      if (cell.mergeTimer > 0) {
        cell.mergeTimer--;
      }

      if (cell.mass > 200) {
        cell.mass -= cell.mass * 0.00008;
      }

      keepCellInside(cell);
    });

    resolveClientCells(client);
    updateClientCenter(client);
  });
}

function splitClient(client) {
  if (!client || client.cells.length >= MAX_CELLS) {
    return;
  }

  if (client.targetX === undefined || client.targetY === undefined) {
    return;
  }

  const center = centerOfCells(client.cells);
  const angle = Math.atan2(client.targetY - center.y, client.targetX - center.x);

  const newCells = [];

  for (const cell of client.cells) {
    if (client.cells.length + newCells.length >= MAX_CELLS) {
      break;
    }

    if (cell.mass < MIN_SPLIT_MASS) {
      continue;
    }

    const half = cell.mass / 2;
    cell.mass = half;
    cell.mergeTimer = MERGE_TIME;

    const r = massToRadius(half);

    const newCell = createCell(
      cell.x + Math.cos(angle) * r * 2.4,
      cell.y + Math.sin(angle) * r * 2.4,
      half,
      cell.color
    );

    newCell.vx = Math.cos(angle) * 28;
    newCell.vy = Math.sin(angle) * 28;
    newCell.mergeTimer = MERGE_TIME;

    newCells.push(newCell);
  }

  client.cells.push(...newCells);
  updateClientCenter(client);
}

function ejectMass(client) {
  if (!client) {
    return;
  }

  if (client.targetX === undefined || client.targetY === undefined) {
    return;
  }

  const center = centerOfCells(client.cells);
  const angle = Math.atan2(client.targetY - center.y, client.targetX - center.x);

  client.cells.forEach(cell => {
    if (cell.mass <= EJECT_COST + 22) {
      return;
    }

    cell.mass -= EJECT_COST;

    const r = massToRadius(cell.mass);

    ejected.push({
      id: generateId(),
      x: cell.x + Math.cos(angle) * (r + 20),
      y: cell.y + Math.sin(angle) * (r + 20),
      mass: EJECT_MASS,
      color: cell.color,
      vx: Math.cos(angle) * 18,
      vy: Math.sin(angle) * 18,
      life: 360,
    });
  });

  updateClientCenter(client);
}

function virusSplitClient(client, cell, virus) {
  if (!client || client.cells.length >= MAX_CELLS) {
    return;
  }

  const currentMass = cell.mass;
  const availableSlots = MAX_CELLS - client.cells.length + 1;

  let pieces = Math.floor(currentMass / 35);

  pieces = clamp(pieces, 4, 12);
  pieces = Math.min(pieces, availableSlots);

  if (pieces < 2) {
    return;
  }

  const pieceMass = currentMass / pieces;
  const baseAngle = Math.atan2(cell.y - virus.y, cell.x - virus.x);

  cell.mass = pieceMass;
  cell.mergeTimer = MERGE_TIME;

  const newCells = [];

  for (let i = 1; i < pieces; i++) {
    const angle = baseAngle + (Math.PI * 2 * i) / pieces + (Math.random() - 0.5) * 0.45;
    const r = massToRadius(pieceMass);

    const newCell = createCell(
      cell.x + Math.cos(angle) * r * 2.2,
      cell.y + Math.sin(angle) * r * 2.2,
      pieceMass,
      cell.color
    );

    newCell.vx = Math.cos(angle) * (18 + Math.random() * 8);
    newCell.vy = Math.sin(angle) * (18 + Math.random() * 8);
    newCell.mergeTimer = MERGE_TIME;

    newCells.push(newCell);
  }

  client.cells.push(...newCells);
  updateClientCenter(client);
}

function virusSplitBot(bot, virus) {
  // Botovi u tvom serveru su još jedna kugla, ne više cells,
  // pa ćemo ih razbiti tako što ih resetujemo kao da su pukli.
  // Ako želiš kasnije pravi bot split, botovi moraju isto imati cells kao playeri.

  bot.mass = Math.max(25, bot.mass * 0.45);

  const angle = Math.atan2(bot.y - virus.y, bot.x - virus.x);

  bot.vx = Math.cos(angle) * 18;
  bot.vy = Math.sin(angle) * 18;

  bot.x = clamp(bot.x + Math.cos(angle) * 120, 100, WORLD_SIZE - 100);
  bot.y = clamp(bot.y + Math.sin(angle) * 120, 100, WORLD_SIZE - 100);
}

function checkVirusCollisions() {
  clients.forEach(client => {
    for (const cell of client.cells) {
      const cellRadius = massToRadius(cell.mass);

      for (let i = viruses.length - 1; i >= 0; i--) {
        const virus = viruses[i];
        const virusRadius = massToRadius(virus.mass);

        const d = distance(cell.x, cell.y, virus.x, virus.y);

        if (cellRadius > virusRadius * 1.08 && d < cellRadius) {
          virusSplitClient(client, cell, virus);

          viruses.splice(i, 1);
          viruses.push(spawnOneVirus());

          return;
        }
      }
    }
  });

  bots.forEach(bot => {
    const botRadius = massToRadius(bot.mass);

    for (let i = viruses.length - 1; i >= 0; i--) {
      const virus = viruses[i];
      const virusRadius = massToRadius(virus.mass);

      const d = distance(bot.x, bot.y, virus.x, virus.y);

      if (botRadius > virusRadius * 1.08 && d < botRadius) {
        virusSplitBot(bot, virus);

        viruses.splice(i, 1);
        viruses.push(spawnOneVirus());

        return;
      }
    }
  });
}

function updateEjected() {
  for (let i = ejected.length - 1; i >= 0; i--) {
    const pellet = ejected[i];

    pellet.x += pellet.vx;
    pellet.y += pellet.vy;

    pellet.vx *= 0.94;
    pellet.vy *= 0.94;

    pellet.x = clamp(pellet.x, 5, WORLD_SIZE - 5);
    pellet.y = clamp(pellet.y, 5, WORLD_SIZE - 5);

    pellet.life--;

    if (pellet.life <= 0) {
      ejected.splice(i, 1);
    }
  }
}

function resolveClientCells(client) {
  for (let i = 0; i < client.cells.length; i++) {
    for (let j = i + 1; j < client.cells.length; j++) {
      const a = client.cells[i];
      const b = client.cells[j];

      const ar = massToRadius(a.mass);
      const br = massToRadius(b.mass);

      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;

      if (a.mergeTimer <= 0 && b.mergeTimer <= 0 && d < Math.max(ar, br)) {
        if (a.mass >= b.mass) {
          a.mass += b.mass;
          client.cells.splice(j, 1);
        } else {
          b.mass += a.mass;
          client.cells.splice(i, 1);
        }

        return resolveClientCells(client);
      }

      const minDist = (ar + br) * 0.82;

      if (d < minDist && (a.mergeTimer > 0 || b.mergeTimer > 0)) {
        const push = (minDist - d) / 2;

        a.x -= (dx / d) * push;
        a.y -= (dy / d) * push;

        b.x += (dx / d) * push;
        b.y += (dy / d) * push;

        keepCellInside(a);
        keepCellInside(b);
      }
    }
  }
}

function checkCollisions() {
  // Players eat food and ejected mass
  clients.forEach(client => {
    client.cells.forEach(cell => {
      const cellRadius = massToRadius(cell.mass);

      food.forEach(f => {
        const d = distance(cell.x, cell.y, f.x, f.y);

        if (d < cellRadius) {
          cell.mass += f.mass;
          f.x = Math.random() * (WORLD_SIZE - 100) + 50;
          f.y = Math.random() * (WORLD_SIZE - 100) + 50;
          f.color = randomColor();
        }
      });

      for (let i = ejected.length - 1; i >= 0; i--) {
        const pellet = ejected[i];
        const d = distance(cell.x, cell.y, pellet.x, pellet.y);

        if (d < cellRadius) {
          cell.mass += pellet.mass;
          ejected.splice(i, 1);
        }
      }
    });

    updateClientCenter(client);
  });

  // Bots eat food and ejected mass
  bots.forEach(bot => {
    const botRadius = massToRadius(bot.mass);

    food.forEach(f => {
      const d = distance(bot.x, bot.y, f.x, f.y);

      if (d < botRadius) {
        bot.mass += f.mass;
        f.x = Math.random() * (WORLD_SIZE - 100) + 50;
        f.y = Math.random() * (WORLD_SIZE - 100) + 50;
        f.color = randomColor();
      }
    });

    for (let i = ejected.length - 1; i >= 0; i--) {
      const pellet = ejected[i];
      const d = distance(bot.x, bot.y, pellet.x, pellet.y);

      if (d < botRadius) {
        bot.mass += pellet.mass;
        ejected.splice(i, 1);
      }
    }
  });

  // Players eat bots
  clients.forEach(client => {
    client.cells.forEach(cell => {
      bots.forEach(bot => {
        if (cell.mass > bot.mass * 1.2) {
          const d = distance(cell.x, cell.y, bot.x, bot.y);

          if (d < massToRadius(cell.mass)) {
            cell.mass += bot.mass;

            bot.x = Math.random() * (WORLD_SIZE - 200) + 100;
            bot.y = Math.random() * (WORLD_SIZE - 200) + 100;
            bot.mass = Math.random() * 50 + 20;
          }
        }
      });
    });

    updateClientCenter(client);
  });

  // Bots eat player cells
  bots.forEach(bot => {
    clients.forEach(client => {
      for (let i = client.cells.length - 1; i >= 0; i--) {
        const cell = client.cells[i];

        if (bot.mass > cell.mass * 1.2) {
          const d = distance(bot.x, bot.y, cell.x, cell.y);

          if (d < massToRadius(bot.mass)) {
            bot.mass += cell.mass;
            client.cells.splice(i, 1);
          }
        }
      }

      if (client.cells.length === 0) {
        send(client.ws, { type: 'death' });

        const color = randomColor();

        client.color = color;
        client.cells = [
          createCell(
            Math.random() * (WORLD_SIZE - 200) + 100,
            Math.random() * (WORLD_SIZE - 200) + 100,
            50,
            color
          )
        ];

        updateClientCenter(client);
      } else {
        updateClientCenter(client);
      }
    });
  });
  checkPlayerVsPlayerCollisions();
  checkVirusCollisions();
}

function respawnClient(client) {
  send(client.ws, { type: 'death' });

  const spawnX = Math.random() * (WORLD_SIZE - 200) + 100;
  const spawnY = Math.random() * (WORLD_SIZE - 200) + 100;
  const color = randomColor();

  client.x = spawnX;
  client.y = spawnY;
  client.mass = 50;
  client.color = color;
  client.cells = [
    createCell(spawnX, spawnY, 50, color)
  ];

  updateClientCenter(client);
}

function checkPlayerVsPlayerCollisions() {
  const allClients = Array.from(clients.values());

  for (let i = 0; i < allClients.length; i++) {
    const predatorClient = allClients[i];

    for (let j = 0; j < allClients.length; j++) {
      if (i === j) continue;

      const preyClient = allClients[j];

      for (const predatorCell of predatorClient.cells) {
        const predatorRadius = massToRadius(predatorCell.mass);

        for (let k = preyClient.cells.length - 1; k >= 0; k--) {
          const preyCell = preyClient.cells[k];
          const preyRadius = massToRadius(preyCell.mass);

          if (predatorCell.mass > preyCell.mass * 1.2) {
            const d = distance(
              predatorCell.x,
              predatorCell.y,
              preyCell.x,
              preyCell.y
            );

            if (d < predatorRadius - preyRadius * 0.25) {
              predatorCell.mass += preyCell.mass;
              preyClient.cells.splice(k, 1);
            }
          }
        }
      }

      if (preyClient.cells.length === 0) {
        respawnClient(preyClient);
      } else {
        updateClientCenter(preyClient);
      }

      updateClientCenter(predatorClient);
    }
  }
}

function send(ws, payload) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcast() {
  const allPlayers = Array.from(clients.values()).map(client => ({
  id: client.id,
  x: client.x,
  y: client.y,
  mass: client.mass,
  color: client.color,
  name: client.name,
  cells: client.cells.map(cell => ({
    id: cell.id,
    x: cell.x,
    y: cell.y,
    mass: cell.mass,
    color: cell.color,
  })),
}));

  const allBots = bots.map(bot => ({
    id: bot.id,
    x: bot.x,
    y: bot.y,
    mass: bot.mass,
    color: bot.color,
    name: bot.name,
  }));

  const leaderboard = [...allPlayers, ...allBots]
    .sort((a, b) => b.mass - a.mass)
    .slice(0, 10);

  const payload = {
    type: 'state',
    players: allPlayers,
    bots: allBots,
    food: food,
    ejected: ejected,
    viruses: viruses,
    leaderboard: leaderboard,
    worldSize: WORLD_SIZE,
  };

  for (const client of clients.values()) {
    send(client.ws, payload);
  }
}

const server = http.createServer((req, res) => {
  let filePath = path.join(PUBLIC_DIR, req.url === '/' ? 'index.html' : decodeURIComponent(req.url));

  if (filePath.endsWith(path.sep)) {
    filePath = path.join(filePath, 'index.html');
  }

  const ext = path.extname(filePath).toLowerCase();
  const type = MIME_TYPES[ext] || 'application/octet-stream';

  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }

    res.writeHead(200, { 'Content-Type': type });
    res.end(content);
  });
});

const wss = new WebSocket.Server({ noServer: true });

wss.on('connection', (ws) => {
  const id = generateId();
  const spawnX = Math.random() * (WORLD_SIZE - 200) + 100;
  const spawnY = Math.random() * (WORLD_SIZE - 200) + 100;
  const color = randomColor();

  const client = {
    id,
    x: spawnX,
    y: spawnY,
    mass: 50,
    color,
    name: `Player-${id}`,
    cells: [
      createCell(spawnX, spawnY, 50, color)
    ],
    targetX: undefined,
    targetY: undefined,
    ws,
  };

  clients.set(id, client);
  send(ws, {
    type: 'welcome',
    id,
    worldSize: WORLD_SIZE,
    players: Array.from(clients.values()).map(c => ({
    id: c.id,
    x: c.x,
    y: c.y,
    mass: c.mass,
    color: c.color,
    name: c.name,
    cells: c.cells.map(cell => ({
      id: cell.id,
      x: cell.x,
      y: cell.y,
      mass: cell.mass,
      color: cell.color,
    })),
  })),
    bots: bots.map(b => ({
      id: b.id,
      x: b.x,
      y: b.y,
      mass: b.mass,
      color: b.color,
      name: b.name,
    })),
    food: food,
    ejected: ejected,
    viruses: viruses,
  });
  broadcast();

  ws.on('message', (message) => {
    let data;
    try {
      data = JSON.parse(message.toString());
    } catch (error) {
      return;
    }

    if (data.type === 'join') {
      client.name = String(data.name || client.name).slice(0, 16) || client.name;
      broadcast();
      return;
    }

    if (data.type === 'move') {
      const x = Number(data.x);
      const y = Number(data.y);

      if (Number.isFinite(x) && Number.isFinite(y)) {
        client.targetX = clamp(x, 0, WORLD_SIZE);
        client.targetY = clamp(y, 0, WORLD_SIZE);
      }

      return;
    }

    if (data.type === 'split') {
      splitClient(client);
      return;
    }

    if (data.type === 'feed') {
      ejectMass(client);
      return;
    }
  });

  ws.on('close', () => {
    clients.delete(id);
    broadcast();
  });
});

server.on('upgrade', (req, socket, head) => {
  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit('connection', ws, req);
  });
});

// Initialize game
spawnFood();
spawnBots();
spawnViruses();

// Game loop
setInterval(() => {
  updateBots();
  updateClients();
  updateEjected();
  checkCollisions();
  broadcast();
}, TICK_RATE);

server.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
