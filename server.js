// EPIC FIGHT BATTLE — Multiplayer server

const express = require('express');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(__dirname));
app.use(express.json());

const PORT = process.env.PORT || 3000;
const rooms = new Map();

const characters = ['Theo', 'Connie', 'Isak', 'Nova', 'Santa'];

const ASSET_DIRS = [
  '',
  'assets',
  'images',
  'videos',
  'media',
  'sounds',
  'assets/images',
  'assets/videos',
  'assets/media',
  'assets/sounds'
];

// Find an asset in the project folders.
// Returns its relative URL path, or null if it does not exist.
function findAssetPath(filename) {
  if (!filename) return null;

  for (const dir of ASSET_DIRS) {
    const relative = dir
      ? `${dir}/${filename}`
      : filename;

    const fullPath = path.join(__dirname, relative);

    if (fs.existsSync(fullPath)) {
      return relative.replace(/\\/g, '/');
    }
  }

  return null;
}

const maps = [
  "Zenita and Jan-Åke's House",
  'Fröjered',
  'Planet Plant',
  'London Eye',
  'Tired Isak'
];

const MAP_BACKGROUNDS = {
  "Zenita and Jan-Åke's House": 'zenita.jpg',
  'Fröjered': 'frojered.png',
  'Planet Plant': 'planet.jpg',
  'London Eye': 'london.jpg',
  'Tired Isak': 'tiredisak.jpg'
};

// Files required for each character to be playable.
const CHARACTER_ASSETS = {
  Theo: [
    'theo.jpeg',
    'slag.mp4',
    'block.mp4',
    'skalla.mp4',
    'pepsi.png',
    'meditate.jpg'
  ],

  Connie: [
    'connie.png',
    'connieslag.mp4',
    'connieblock.mp4',
    'conniespider.mp4',
    'meditate.jpg'
  ],

  Isak: [
    'isak.png',
    'isakslag.mp4',
    'isakblock.mp4',
    'isakskalla.mp4',
    'lostkey.jpg',
    'scream.m4a',
    'meditate.jpg'
  ],

  Nova: [
    'nova.png',
    'novaslag.mp4',
    'novablock.mp4',
    'superslap.mp4',
    'cry.mp4',
    'meditate.jpg'
  ],

  Santa: [
    'santa.png',
    'santaslag.mp4',
    'santablock.mp4',
    'rocket.mp4',
    'santaevadeslap.mp4',
    'meditate.jpg'
  ]
};

function assetStatus() {
  const result = {};

  for (const [name, files] of Object.entries(CHARACTER_ASSETS)) {
    const missing = files.filter(file => !findAssetPath(file));

    result[name] = {
      playable: missing.length === 0,
      missing
    };
  }

  return result;
}

function clampHp(value) {
  return Math.max(0, Math.min(10, value));
}

function makeCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;

  do {
    code = Array.from(
      { length: 4 },
      () => chars[Math.floor(Math.random() * chars.length)]
    ).join('');
  } while (rooms.has(code));

  return code;
}

function freshFighter(socketId = null) {
  return {
    socketId,
    name: '',
    character: null,
    hp: 10,
    mana: 0,
    usedPowers: {},
    stunned: false,
    attackLocked: false
  };
}

function publicState(room) {
  const selectedMap =
    room.mapPicks[1] || room.mapPicks[2] || null;

  const backgroundFilename = selectedMap
    ? MAP_BACKGROUNDS[selectedMap]
    : null;

  return {
    stage: room.stage,
    picks: room.picks,
    ready: room.ready,
    mapPicks: room.mapPicks,

    players: Object.keys(room.players).length,
    started: room.started,

    availability: assetStatus(),

    fighters: room.fighters,
    round: room.round,

    submitted: {
      1: !!room.actions[1],
      2: !!room.actions[2]
    },

    canEvade: {
      1: ['punch', 'special', 'power'].includes(
        room.actions[2]?.type
      ),

      2: ['punch', 'special', 'power'].includes(
        room.actions[1]?.type
      )
    },

    animation: room.animation,
    lastResult: room.lastResult,
    winner: room.winner,

    map: selectedMap,

    mapBackground: backgroundFilename
      ? findAssetPath(backgroundFilename) || backgroundFilename
      : null
  };
}

function updateRoom(code) {
  const room = rooms.get(code);

  if (room) {
    io.to(code).emit('gameState', publicState(room));
  }
}

function clearAnimationTimer(room) {
  if (room.animationTimer) {
    clearTimeout(room.animationTimer);
    room.animationTimer = null;
  }
}

function resetBattle(room) {
  clearAnimationTimer(room);

  room.fighters = {
    1: freshFighter(room.players[1]),
    2: freshFighter(room.players[2])
  };

  room.fighters[1].character = room.picks[1];
  room.fighters[2].character = room.picks[2];

  room.round = 1;
  room.actions = { 1: null, 2: null };
  room.animation = null;
  room.animationAcks = new Set();
  room.lastResult = null;
  room.winner = null;
  room.stage = 'battle';
  room.started = true;
}

function resetRoom(room) {
  clearAnimationTimer(room);

  room.picks = { 1: null, 2: null };
  room.ready = { 1: false, 2: false };
  room.mapPicks = { 1: null, 2: null };

  room.stage = 'characters';
  room.started = false;

  room.fighters = {
    1: freshFighter(room.players[1]),
    2: freshFighter(room.players[2])
  };

  room.round = 0;
  room.actions = { 1: null, 2: null };
  room.animation = null;
  room.animationAcks = new Set();
  room.lastResult = null;
  room.winner = null;
}

function sendError(socket, message) {
  socket.emit('gameError', message);
}

function roomFor(socket) {
  const room = rooms.get(socket.data.room);

  if (
    !room ||
    !socket.data.player ||
    room.players[socket.data.player] !== socket.id
  ) {
    return null;
  }

  return room;
}

// Optional persistent global scoreboard.
async function getScores() {
  const url = process.env.SUPABASE_URL;

  const key =
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    return {
      enabled: false,
      rows: []
    };
  }

  try {
    const response = await fetch(
      `${url}/rest/v1/fighter_scores?select=name,wins,losses,current_streak&order=wins.desc,current_streak.desc&limit=10`,
      {
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`
        }
      }
    );

    if (!response.ok) {
      throw new Error(await response.text());
    }

    return {
      enabled: true,
      rows: await response.json()
    };
  } catch (error) {
    console.error('Scoreboard read failed:', error.message);

    return {
      enabled: true,
      rows: [],
      error: 'Scoreboard temporarily unavailable.'
    };
  }
}

async function recordMatch(winnerName, loserName) {
  const url = process.env.SUPABASE_URL;

  const key =
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    return {
      saved: false,
      reason: 'Supabase is not configured yet.'
    };
  }

  try {
    const response = await fetch(
      `${url}/rest/v1/rpc/record_fight_result`,
      {
        method: 'POST',

        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json'
        },

        body: JSON.stringify({
          winner_name: winnerName,
          loser_name: loserName
        })
      }
    );

    if (!response.ok) {
      throw new Error(await response.text());
    }

    return { saved: true };
  } catch (error) {
    console.error('Scoreboard write failed:', error.message);

    return {
      saved: false,
      reason: 'Could not save this result.'
    };
  }
}

// --------------------------------------------------
// ACTION MEDIA MAPPING
// --------------------------------------------------

// IMPORTANT FIX:
// This function receives the complete action object,
// not just action.type.

function actionAsset(character, action, powerId) {
  const table = {
    Theo: {
      punch: 'slag.mp4',
      block: 'block.mp4',
      special: 'skalla.mp4',
      theoPower: 'pepsi.png'
    },

    Connie: {
      punch: 'connieslag.mp4',
      block: 'connieblock.mp4',
      special: 'conniespider.mp4'
    },

    Isak: {
      punch: 'isakslag.mp4',
      block: 'isakblock.mp4',
      special: 'isakskalla.mp4',
      lostKey: 'lostkey.jpg',
      tobbeScream: 'scream.m4a'
    },

    Nova: {
      punch: 'novaslag.mp4',
      block: 'novablock.mp4',
      special: 'superslap.mp4',
      novaCry: 'cry.mp4'
    },

    Santa: {
      punch: 'santaslag.mp4',
      block: 'santablock.mp4',
      special: 'rocket.mp4',
      santaEvade: 'santaevadeslap.mp4'
    }
  };

  if (!action) return null;

  let filename;

  if (action.type === 'power') {
    filename = table[character]?.[powerId];
  } else {
    filename = table[character]?.[action.type];
  }

  if (!filename) return null;

  // Return the actual relative path, including any asset folder.
  return findAssetPath(filename);
}

// --------------------------------------------------
// ACTION SOUND MAPPING
// --------------------------------------------------

function actionSound(character, action, powerId) {
  const sounds = {
    Theo: {
      punch: 'theopunch.m4a',
      block: 'theoblock.m4a',
      meditate: 'theomedi.m4a',
      special: 'theospecial.m4a',
      theoPower: 'theosuper.m4a'
    },

    Connie: {
      punch: 'Connie punch.m4a',
      block: 'connieblock.m4a',
      meditate: 'Conniemedi.m4a',
      special: 'conniespecial.m4a'
    },

    Isak: {
      punch: 'isakpunch.m4a',
      block: 'isakblock.m4a',
      meditate: 'isakmedi.m4a',
      special: 'isakspecial.m4a'
    },

    Nova: {
      punch: 'novapunch.m4a',
      block: 'novablock.m4a',
      meditate: 'novamedi.m4a',
      special: 'novaspecial.m4a',
      novaCry: 'novasuper.m4a'
    },

    Santa: {
      punch: 'santapunch.m4a',
      block: 'santablock.m4a',
      meditate: 'santamedi.m4a',
      special: 'santaspecial.m4a',
      santaEvade: 'santasuper.m4a'
    }
  };

  if (!action) return null;

  if (action.type === 'power') {
    // Isak's two superpowers have no separate mapped sound.
    if (character === 'Isak') return null;

    return sounds[character]?.[powerId] || null;
  }

  return sounds[character]?.[action.type] || null;
}

function actionLabel(action) {
  if (!action) return 'Waiting';

  if (action.type === 'power') {
    return ({
      lostKey: 'Lost Car-key',
      tobbeScream: 'Tobbe Scream',
      theoPower: 'Superpower',
      novaCry: 'Cry',
      santaEvade: 'Evade and slap'
    })[action.powerId] || 'Superpower';
  }

  return ({
    punch: 'Punch',
    block: 'Block',
    meditate: 'Meditate',
    special: 'Special attack',
    skip: 'Stunned — turn skipped'
  })[action.type] || action.type;
}

function mediaTypeFor(filename) {
  if (!filename) return null;

  const extension = path.extname(filename).toLowerCase();

  if (['.png', '.jpg', '.jpeg', '.gif', '.webp'].includes(extension)) {
    return 'image';
  }

  if (['.mp4', '.webm', '.mov'].includes(extension)) {
    return 'video';
  }

  if (['.m4a', '.mp3', '.wav', '.ogg'].includes(extension)) {
    return 'audio';
  }

  return null;
}

function canUseAction(room, p, action) {
  const fighter = room.fighters[p];

  if (!action || typeof action !== 'object') {
    return 'Choose an action.';
  }

  if (fighter.stunned) {
    return 'You are stunned and must skip this turn.';
  }

  if (!['punch', 'block', 'meditate', 'special', 'power'].includes(action.type)) {
    return 'Invalid action.';
  }

  if (
    fighter.attackLocked &&
    ['punch', 'special'].includes(action.type)
  ) {
    return 'Your attacks are disabled for this turn.';
  }

  if (action.type === 'special') {
    const cost = fighter.character === 'Nova' ? 5 : 4;

    if (fighter.mana < cost) {
      return `You need ${cost} Mana for your special attack.`;
    }
  }

  if (action.type === 'power') {
    const id = action.powerId;

    const allowed = {
      Theo: ['theoPower'],
      Connie: [],
      Isak: ['lostKey', 'tobbeScream'],
      Nova: ['novaCry'],
      Santa: ['santaEvade']
    }[fighter.character] || [];

    if (!allowed.includes(id)) {
      return 'That superpower is not available to this character.';
    }

    if (fighter.usedPowers[id]) {
      return 'That superpower has already been used.';
    }

    if (fighter.hp > 5) {
      return 'Superpowers unlock when your HP is 5 or lower.';
    }

    if (
      id === 'santaEvade' &&
      !['punch', 'special', 'power'].includes(
        room.actions[3 - p]?.type
      )
    ) {
      return 'Evade and slap is only available against Punch, Special attack, or a Superpower.';
    }
  }

  return null;
}

// --------------------------------------------------
// START ANIMATION ROUND
// --------------------------------------------------

function beginAnimation(code) {
  const room = rooms.get(code);

  if (
    !room ||
    room.stage !== 'battle' ||
    room.animation ||
    !room.actions[1] ||
    !room.actions[2]
  ) {
    return;
  }

  const actions = {};

  for (const p of [1, 2]) {
    const fighter = room.fighters[p];
    const action = room.actions[p];

    // Meditation always displays meditate.jpg.
    const asset = action.type === 'meditate'
      ? findAssetPath('meditate.jpg')
      : actionAsset(
          fighter.character,
          action,
          action.powerId
        );

    const mediaType = mediaTypeFor(asset);

    const sound = actionSound(
      fighter.character,
      action,
      action.powerId
    );

    actions[p] = {
      character: fighter.character,
      label: actionLabel(action),
      type: action.type,
      powerId: action.powerId || null,

      asset: asset || null,
      mediaType: mediaType || null,

      sound: sound || null
    };

    // Log missing media to the Render logs.
    if (action.type !== 'skip' && !asset) {
      console.error(
        `[Epic Fight Battle] Missing animation asset:`,
        fighter.character,
        action.type,
        action.powerId || '',
        'Round:',
        room.round
      );
    }
  }

  room.animation = {
    actions
  };

  room.animationAcks = new Set();

  io.to(code).emit('roundAnimation', {
    round: room.round,
    actions
  });

  updateRoom(code);

  // Fallback in case a browser fails to finish its animation.
  room.animationTimer = setTimeout(() => {
    resolveRound(code);
  }, 20000);
}

function addMana(fighter, amount) {
  fighter.mana = Math.max(0, fighter.mana + amount);
}

function damage(fighter, amount) {
  fighter.hp = clampHp(fighter.hp - amount);
}

// --------------------------------------------------
// RESOLVE ROUND
// --------------------------------------------------

function resolveRound(code) {
  const room = rooms.get(code);

  if (
    !room ||
    room.stage !== 'battle' ||
    !room.animation
  ) {
    return;
  }

  clearAnimationTimer(room);

  const a1 = room.actions[1];
  const a2 = room.actions[2];

  const f1 = room.fighters[1];
  const f2 = room.fighters[2];

  const before = {
    1: { hp: f1.hp, mana: f1.mana },
    2: { hp: f2.hp, mana: f2.mana }
  };

  const notes = [];

  const isBlock = p => room.actions[p].type === 'block';

  const hit = (attacker, defender, amount, fromPower = false) => {
    const target = room.fighters[defender];

    if (room.actions[defender]?.powerId === 'santaEvade') {
      notes.push(`Player ${defender} evaded the incoming hit.`);
      return 0;
    }

    if (isBlock(defender)) {
      addMana(target, 1);

      notes.push(
        `Player ${defender} blocked the hit and gained 1 Mana.`
      );

      return 0;
    }

    let actual = amount;

    // Connie reflects one point of incoming superpower damage.
    if (
      fromPower &&
      target.character === 'Connie' &&
      actual > 0
    ) {
      actual -= 1;

      damage(room.fighters[attacker], 1);

      notes.push(
        'Connie reflected 1 superpower damage back to the attacker.'
      );
    }

    damage(target, actual);

    return actual;
  };

  const applySpecial = p => {
    const action = room.actions[p];

    if (action.type !== 'special') return;

    const fighter = room.fighters[p];
    const target = room.fighters[3 - p];

    const cost = fighter.character === 'Nova' ? 5 : 4;

    addMana(fighter, -cost);

    const amount = fighter.character === 'Nova' ? 3 : 2;

    const dealt = hit(p, 3 - p, amount, false);

    if (dealt > 0) {
      if (['Isak', 'Theo', 'Connie'].includes(fighter.character)) {
        target.stunned = true;
      }

      if (fighter.character === 'Santa') {
        target.attackLocked = true;
      }
    }

    notes.push(
      `${fighter.character}'s special attack dealt ${dealt} damage.`
    );
  };

  const applyPower = p => {
    const action = room.actions[p];

    if (action.type !== 'power') return;

    const fighter = room.fighters[p];
    const target = room.fighters[3 - p];

    fighter.usedPowers[action.powerId] = true;

    if (action.powerId === 'santaEvade') {
      notes.push(
        'Santa evaded the opponent’s attack and took no damage.'
      );

      const dealt = hit(p, 3 - p, 2, false);

      notes.push(
        `Evade and slap dealt ${dealt} damage.`
      );

      return;
    }

    const dealt = hit(p, 3 - p, 2, true);

    let effect = '';

    if (dealt > 0) {
      if (
        action.powerId === 'theoPower' &&
        target.character === 'Nova'
      ) {
        fighter.hp = clampHp(fighter.hp + 1);
        effect = ' Theo healed 1 HP.';
      } else if (
        action.powerId === 'lostKey' &&
        target.character === 'Theo'
      ) {
        fighter.hp = clampHp(fighter.hp + 1);
        effect = ' Isak healed 1 HP.';
      } else if (
        action.powerId === 'tobbeScream' &&
        target.character === 'Nova'
      ) {
        target.mana = Math.max(0, target.mana - 1);
        effect = ' Nova also lost 1 Mana.';
      } else if (
        action.powerId === 'novaCry' &&
        target.character === 'Isak'
      ) {
        target.mana = Math.max(0, target.mana - 1);
        target.stunned = true;

        effect = ' Isak also lost 1 Mana and was stunned.';
      }
    }

    notes.push(
      `${fighter.character}'s ${actionLabel(action)} dealt ${dealt} damage.${effect}`
    );
  };

  const t1 = a1.type;
  const t2 = a2.type;

  // Basic action matchups.
  if (t1 === 'punch' && t2 === 'punch') {
    damage(f1, 1);
    damage(f2, 1);

    notes.push(
      'Both punches landed: each player lost 1 HP.'
    );
  } else if (t1 === 'punch' && t2 === 'block') {
    addMana(f2, 1);
    notes.push('Player 2 blocked and gained 1 Mana.');
  } else if (t2 === 'punch' && t1 === 'block') {
    addMana(f1, 1);
    notes.push('Player 1 blocked and gained 1 Mana.');
  } else if (t1 === 'punch' && t2 === 'meditate') {
    damage(f2, 1);

    notes.push(
      'Player 2 was interrupted while meditating and lost 1 HP.'
    );
  } else if (t2 === 'punch' && t1 === 'meditate') {
    damage(f1, 1);

    notes.push(
      'Player 1 was interrupted while meditating and lost 1 HP.'
    );
  } else if (t1 === 'block' && t2 === 'block') {
    addMana(f1, 1);
    addMana(f2, 1);

    notes.push(
      'Both players blocked and gained 1 Mana.'
    );
  } else if (t1 === 'block' && t2 === 'meditate') {
    addMana(f1, 1);
    addMana(f2, 2);

    notes.push(
      'Player 1 gained 1 Mana; Player 2 gained 2 Mana.'
    );
  } else if (t2 === 'block' && t1 === 'meditate') {
    addMana(f2, 1);
    addMana(f1, 2);

    notes.push(
      'Player 2 gained 1 Mana; Player 1 gained 2 Mana.'
    );
  } else if (t1 === 'meditate' && t2 === 'meditate') {
    addMana(f1, 2);
    addMana(f2, 2);

    notes.push(
      'Both players meditated and gained 2 Mana.'
    );
  } else {
    if (
      t1 === 'meditate' &&
      ['block', 'skip'].includes(t2)
    ) {
      addMana(f1, 2);
    }

    if (
      t2 === 'meditate' &&
      ['block', 'skip'].includes(t1)
    ) {
      addMana(f2, 2);
    }

    if (t1 === 'skip' || t2 === 'skip') {
      notes.push('A stunned player skipped their turn.');
    }
  }

  // Punch paired with a Special attack or Superpower still lands
  // unless the defender selected Block.
  const basicPair =
    ['punch', 'block', 'meditate', 'skip'].includes(t1) &&
    ['punch', 'block', 'meditate', 'skip'].includes(t2);

  if (!basicPair) {
    if (t1 === 'punch' && t2 !== 'punch') {
      hit(1, 2, 1, false);
    }

    if (t2 === 'punch' && t1 !== 'punch') {
      hit(2, 1, 1, false);
    }
  }

  // Special attacks and superpowers.
  applySpecial(1);
  applySpecial(2);

  applyPower(1);
  applyPower(2);

  // Clear old one-turn attack restrictions.
  for (const p of [1, 2]) {
    if (room.fighters[p]._hadAttackLock) {
      room.fighters[p].attackLocked = false;
    }

    delete room.fighters[p]._hadAttackLock;
  }

  const dead1 = f1.hp <= 0;
  const dead2 = f2.hp <= 0;

  room.lastResult = {
    round: room.round,

    actions: {
      1: actionLabel(a1),
      2: actionLabel(a2)
    },

    before,

    after: {
      1: { hp: f1.hp, mana: f1.mana },
      2: { hp: f2.hp, mana: f2.mana }
    },

    notes
  };

  room.animation = null;
  room.actions = { 1: null, 2: null };

  if (dead1 || dead2) {
    room.stage = 'gameover';
    room.winner = dead1 && dead2 ? 0 : dead1 ? 2 : 1;

    io.to(code).emit('gameOver', {
      winner: room.winner,
      fighters: room.fighters,
      result: room.lastResult
    });

    if (room.winner) {
      const winnerName =
        room.fighters[room.winner].name.trim();

      const loserName =
        room.fighters[3 - room.winner].name.trim();

      if (winnerName && loserName) {
        recordMatch(winnerName, loserName).then(result => {
          io.to(code).emit('scoreSaved', result);
        });
      }
    }
  } else {
    room.round += 1;

    for (const p of [1, 2]) {
      if (room.fighters[p].attackLocked) {
        room.fighters[p]._hadAttackLock = true;
      }
    }

    // Stunned players automatically skip the next round.
    for (const p of [1, 2]) {
      if (room.fighters[p].stunned) {
        room.fighters[p].stunned = false;
        room.actions[p] = { type: 'skip' };
      }
    }
  }

  updateRoom(code);

  // If both players are automatically skipping, resolve that round.
  if (
    room.stage === 'battle' &&
    room.actions[1] &&
    room.actions[2]
  ) {
    setTimeout(() => {
      const currentRoom = rooms.get(code);

      if (
        !currentRoom ||
        currentRoom.stage !== 'battle' ||
        currentRoom.animation
      ) {
        return;
      }

      currentRoom.animation = {
        actions: {
          1: {
            character: currentRoom.fighters[1].character,
            label: 'Turn skipped',
            type: 'skip',
            asset: null,
            mediaType: null,
            sound: null
          },

          2: {
            character: currentRoom.fighters[2].character,
            label: 'Turn skipped',
            type: 'skip',
            asset: null,
            mediaType: null,
            sound: null
          }
        }
      };

      resolveRound(code);
    }, 300);
  }
}

io.on('connection', socket => {

  // ------------------------------------------------
  // CREATE ROOM
  // ------------------------------------------------

  socket.on('createRoom', callback => {
    const code = makeCode();

    const room = {
      players: {
        1: socket.id
      },

      picks: {
        1: null,
        2: null
      },

      ready: {
        1: false,
        2: false
      },

      mapPicks: {
        1: null,
        2: null
      },

      stage: 'characters',
      started: false,

      fighters: {
        1: freshFighter(socket.id),
        2: freshFighter(null)
      },

      round: 0,

      actions: {
        1: null,
        2: null
      },

      animation: null,
      animationAcks: new Set(),
      animationTimer: null,

      lastResult: null,
      winner: null
    };

    rooms.set(code, room);

    socket.join(code);

    socket.data.room = code;
    socket.data.player = 1;

    if (typeof callback === 'function') {
      callback({
        success: true,
        code,
        player: 1,
        state: publicState(room)
      });
    }
  });


  // ------------------------------------------------
  // JOIN ROOM
  // ------------------------------------------------

  socket.on('joinRoom', ({ code } = {}, callback) => {
    code = String(code || '')
      .trim()
      .toUpperCase();

    const room = rooms.get(code);

    if (!room) {
      return callback?.({
        success: false,
        error: 'ROOM NOT FOUND'
      });
    }

    if (room.players[2]) {
      return callback?.({
        success: false,
        error: 'ROOM IS FULL'
      });
    }

    room.players[2] = socket.id;
    room.fighters[2].socketId = socket.id;

    socket.join(code);

    socket.data.room = code;
    socket.data.player = 2;

    callback?.({
      success: true,
      code,
      player: 2,
      state: publicState(room)
    });

    updateRoom(code);
  });


  // ------------------------------------------------
  // CHARACTER SELECTION
  // ------------------------------------------------

  socket.on('chooseCharacter', name => {
    const room = roomFor(socket);
    const p = socket.data.player;

    if (
      !room ||
      room.stage !== 'characters' ||
      room.ready[p] ||
      !characters.includes(name)
    ) {
      return;
    }

    const status = assetStatus()[name];

    if (!status.playable) {
      return sendError(
        socket,
        `${name} is UNDER MAINTENANCE. Missing: ${status.missing.join(', ')}`
      );
    }

    if (room.picks[3 - p] === name) {
      return sendError(
        socket,
        'That character has already been selected by the other player.'
      );
    }

    room.picks[p] = name;

    updateRoom(socket.data.room);
  });


  // ------------------------------------------------
  // READY
  // ------------------------------------------------

  socket.on('ready', () => {
    const room = roomFor(socket);
    const p = socket.data.player;

    if (
      !room ||
      room.stage !== 'characters' ||
      !room.picks[p]
    ) {
      return;
    }

    room.ready[p] = true;

    if (room.ready[1] && room.ready[2]) {
      room.stage = 'maps';
    }

    updateRoom(socket.data.room);
  });


  // ------------------------------------------------
  // MAP SELECTION
  // ------------------------------------------------

  socket.on('chooseMap', name => {
    const room = roomFor(socket);
    const p = socket.data.player;

    if (
      !room ||
      room.stage !== 'maps' ||
      !maps.includes(name)
    ) {
      return;
    }

    room.mapPicks[p] = name;

    if (
      room.mapPicks[1] &&
      room.mapPicks[1] === room.mapPicks[2]
    ) {
      resetBattle(room);
    }

    updateRoom(socket.data.room);
  });


  // ------------------------------------------------
  // PLAYER NAME
  // ------------------------------------------------

  socket.on('setPlayerName', name => {
    const room = roomFor(socket);
    const p = socket.data.player;

    if (
      !room ||
      !['battle', 'gameover'].includes(room.stage)
    ) {
      return;
    }

    const clean = String(name || '')
      .trim()
      .replace(/[<>]/g, '')
      .slice(0, 18);

    if (!clean) {
      return sendError(
        socket,
        'Please enter a name for the scoreboard.'
      );
    }

    const opponentName =
      room.fighters[3 - p].name;

    if (
      opponentName &&
      opponentName.toLowerCase() === clean.toLowerCase()
    ) {
      return sendError(
        socket,
        'Players must use different scoreboard names.'
      );
    }

    room.fighters[p].name = clean;

    updateRoom(socket.data.room);
  });


  // ------------------------------------------------
  // CHOOSE ACTION
  // ------------------------------------------------

  socket.on('chooseAction', action => {
    const room = roomFor(socket);
    const p = socket.data.player;

    if (
      !room ||
      room.stage !== 'battle' ||
      room.animation ||
      room.actions[p]
    ) {
      return;
    }

    if (
      !room.fighters[1].name ||
      !room.fighters[2].name
    ) {
      return sendError(
        socket,
        'Both players must save their scoreboard names before the first turn.'
      );
    }

    if (room.actions[p]?.type === 'skip') {
      return sendError(
        socket,
        'Your turn is skipped because you are stunned.'
      );
    }

    const error = canUseAction(room, p, action);

    if (error) {
      return sendError(socket, error);
    }

    room.actions[p] = {
      type: action.type,
      powerId: action.powerId || null
    };

    updateRoom(socket.data.room);

    // When both players have selected, beginAnimation sends
    // both animation files and sound filenames to both browsers.
    beginAnimation(socket.data.room);
  });


  // ------------------------------------------------
  // ANIMATION FINISHED
  // ------------------------------------------------

  socket.on('animationDone', () => {
    const room = roomFor(socket);

    if (!room || !room.animation) {
      return;
    }

    // Prevent duplicate acknowledgements from one player.
    room.animationAcks.add(socket.data.player);

    if (room.animationAcks.size >= 2) {
      resolveRound(socket.data.room);
    }
  });


  // ------------------------------------------------
  // SCOREBOARD
  // ------------------------------------------------

  socket.on('getScores', async callback => {
    const result = await getScores();

    if (typeof callback === 'function') {
      callback(result);
    }
  });


  // ------------------------------------------------
  // RESET GAME
  // ------------------------------------------------

  socket.on('resetGame', () => {
    const room = roomFor(socket);

    if (
      !room ||
      ![1, 2].includes(socket.data.player)
    ) {
      return;
    }

    resetRoom(room);

    updateRoom(socket.data.room);
  });


  // ------------------------------------------------
  // DISCONNECT
  // ------------------------------------------------

  socket.on('disconnect', () => {
    const code = socket.data.room;
    const p = socket.data.player;

    const room = rooms.get(code);

    if (!room || !p) {
      return;
    }

    delete room.players[p];

    if (!Object.keys(room.players).length) {
      clearAnimationTimer(room);
      rooms.delete(code);
      return;
    }

    resetRoom(room);

    io.to(code).emit('playerDisconnected', p);

    updateRoom(code);
  });

});


// --------------------------------------------------
// HEALTH CHECK
// --------------------------------------------------

app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'epic-fight-battle'
  });
});


// --------------------------------------------------
// START SERVER
// --------------------------------------------------

server.listen(PORT, '0.0.0.0', () => {
  console.log(`EPIC FIGHT BATTLE running on port ${PORT}`);
});
