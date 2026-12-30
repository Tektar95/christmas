
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(__dirname));

const rooms = new Map();

const characters = ["Theo", "Connie", "Isak", "Nova", "Santa"];

const maps = [
  "Zenita and Jan-Åke's House",
  "Fröjered",
  "Planet Plant",
  "London Eye",
  "Tired Isak"
];

function makeCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code;

  do {
    code = Array.from({length: 4}, () =>
      chars[Math.floor(Math.random() * chars.length)]
    ).join("");
  } while (rooms.has(code));

  return code;
}

function publicState(room) {
  return {
    picks: room.picks,
    ready: room.ready,
    mapPicks: room.mapPicks,
    stage: room.stage,
    players: Object.keys(room.players).length,
    started: room.started
  };
}

function updateRoom(code) {
  const room = rooms.get(code);
  if (!room) return;

  io.to(code).emit("gameState", publicState(room));
}

function resetRoom(room) {
  room.picks = {1: null, 2: null};
  room.ready = {1: false, 2: false};
  room.mapPicks = {1: null, 2: null};
  room.stage = "characters";
  room.started = false;
}

io.on("connection", socket => {

  socket.on("createRoom", callback => {
    const code = makeCode();

    const room = {
      players: {[1]: socket.id},
      picks: {1: null, 2: null},
      ready: {1: false, 2: false},
      mapPicks: {1: null, 2: null},
      stage: "characters",
      started: false
    };

    rooms.set(code, room);
    socket.join(code);
    socket.data.room = code;
    socket.data.player = 1;

    callback({
      success: true,
      code,
      player: 1,
      state: publicState(room)
    });
  });

  socket.on("joinRoom", ({code}, callback) => {
    code = String(code || "").trim().toUpperCase();
    const room = rooms.get(code);

    if (!room) {
      return callback({success: false, error: "ROOM NOT FOUND"});
    }

    if (room.players[2]) {
      return callback({success: false, error: "ROOM IS FULL"});
    }

    room.players[2] = socket.id;

    socket.join(code);
    socket.data.room = code;
    socket.data.player = 2;

    callback({
      success: true,
      code,
      player: 2,
      state: publicState(room)
    });

    updateRoom(code);
  });

  socket.on("chooseCharacter", name => {
    const room = rooms.get(socket.data.room);
    const player = socket.data.player;

    if (!room || room.stage !== "characters" ||
        room.ready[player] || !characters.includes(name)) return;

    if (room.picks[3-player] === name) return;

    room.picks[player] = name;
    updateRoom(socket.data.room);
  });

  socket.on("ready", () => {
    const room = rooms.get(socket.data.room);
    const player = socket.data.player;

    if (!room || room.stage !== "characters" ||
        !room.picks[player]) return;

    room.ready[player] = true;

    if (room.ready[1] && room.ready[2]) {
      room.stage = "maps";
    }

    updateRoom(socket.data.room);
  });

  socket.on("chooseMap", name => {
    const room = rooms.get(socket.data.room);
    const player = socket.data.player;

    if (!room || room.stage !== "maps" ||
        !maps.includes(name)) return;

    room.mapPicks[player] = name;

    if (room.mapPicks[1] && room.mapPicks[1] === room.mapPicks[2]) {
      room.stage = "battle";
      room.started = true;
    }

    updateRoom(socket.data.room);
  });

  socket.on("resetGame", () => {
    const room = rooms.get(socket.data.room);
    if (!room) return;

    resetRoom(room);
    updateRoom(socket.data.room);
  });

  socket.on("disconnect", () => {
    const code = socket.data.room;
    const player = socket.data.player;
    const room = rooms.get(code);

    if (!room) return;

    delete room.players[player];

    if (Object.keys(room.players).length === 0) {
      rooms.delete(code);
    } else {
      resetRoom(room);
      io.to(code).emit("playerDisconnected", player);
      updateRoom(code);
    }
  });

});

server.listen(3000, "0.0.0.0", () => {
  console.log("FIGHT SIMULATOR running on port 3000");
});
