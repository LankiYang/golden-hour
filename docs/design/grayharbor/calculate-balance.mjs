import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (name) => readFile(new URL(name, import.meta.url), 'utf8');
const rules = JSON.parse(await read('./balance.json'));
const layout = JSON.parse(await read('./layout.json'));
const source = await read('../../../internal/game/game.go');
const { team, timing, combat, stages, economy, model, difficulties } = rules;
const kinds = Object.keys(combat.enemies);
const step = 0.25;
assert(Object.hasOwn(difficulties, rules.defaultDifficulty));

// Read the current multiplayer table so a future weapon balance change appears in this calculation.
const weaponTable = source.match(/var Weapons = \[\]Weapon\{([\s\S]*?)\n\}/)?.[1];
assert(weaponTable, 'Missing multiplayer weapon table');
const weapons = Object.fromEntries([...weaponTable.matchAll(/\{"([^"]+)",\s*([^}]+)\}/g)].map((row) => {
  const [damage, head, range, interval, reload, magazine, reserve, pellets] = row[2].split(',').map((value) => {
    const parts = value.trim().split('/').map(Number);
    assert(parts.every(Number.isFinite), 'Unexpected expression in weapon table');
    return parts.length === 2 ? parts[0] / parts[1] : parts[0];
  });
  return [row[1], { damage, head, range, interval, reload, magazine, reserve, pellets }];
}));
assert.deepEqual(rules.targetMinutes, layout.targetMinutes);
assert(layout.objectives.every((objective) => objective.holdSeconds === (
  objective.id === 'P3' ? timing.exfilSeconds : timing.objectiveHoldSeconds
)));
assert.equal(stages.length, 9);
assert(stages.at(-1).releaseSeconds < timing.exfilSeconds);

const round = (value, digits = 0) => Number(value.toFixed(digits));
const weaponRate = (weapon) => weapon.magazine / (
  (weapon.magazine - 1) * weapon.interval + Math.max(weapon.interval, weapon.reload)
);

function waveCounts(stage, players, difficulty) {
  const scale = team.spawnScale[players - 1] * difficulty.rosterScale;
  const [walkers, runners, brutes] = stage.solo;
  const basicTotal = Math.round((walkers + runners) * scale);
  const fastTotal = Math.min(basicTotal, Math.round(runners * scale * difficulty.runnerShareScale));
  const extraBrute = stage.extraBruteFromPlayers && players >= stage.extraBruteFromPlayers ? 1 : 0;
  return [basicTotal - fastTotal, fastTotal, brutes + extraBrute + (difficulty.extraBrutes[stage.id] ?? 0)];
}

function targetHP(kind, stage) {
  return Math.round(combat.enemies[kind].hp * stage.hpScale);
}

function arrivalSeconds(kind, difficulty) {
  const enemy = combat.enemies[kind];
  const speed = enemy.speedMPS * (kind === 'runner' ? difficulty.runnerSpeedScale : 1);
  return Math.max(enemy.modelPathMeters / speed, combat.director.minArrivalSeconds);
}

function expectedRounds(weapon, kind, stage, profile) {
  const enemy = combat.enemies[kind];
  assert(weapon.pellets === 1 && enemy.modelShotMeters <= weapon.range);
  const scale = Math.max(0.5, Math.min(1, 1 - (enemy.modelShotMeters - 25) / 150));
  const bodyDamage = Math.round(weapon.damage * scale * 1000);
  const headDamage = Math.round(weapon.damage * scale * weapon.head * 1000);
  const memo = new Map();
  function hits(hp) {
    if (hp <= 0) return 0;
    if (!memo.has(hp)) {
      memo.set(hp, 1 + (1 - profile.headOfHits) * hits(hp - bodyDamage) +
        profile.headOfHits * hits(hp - headDamage));
    }
    return memo.get(hp);
  }
  return hits(targetHP(kind, stage) * 1000) / profile.hit * (1 + model.overfireFraction);
}

function releaseFraction(progress, points) {
  for (let index = 1; index < points.length; index++) {
    const [fromTime, fromCount] = points[index - 1];
    const [toTime, toCount] = points[index];
    if (progress <= toCount) {
      return fromTime + (toTime - fromTime) * (progress - fromCount) / (toCount - fromCount);
    }
  }
  return 1;
}

function queueFor(stage, counts, difficulty) {
  const { cueSeconds, spawnProfile } = difficulty;
  return counts.flatMap((count, index) =>
    Array.from({ length: count }, (_, i) => ({
      kind: kinds[index],
      order: kinds[index] === 'brute' ? 0.38 + 0.5 * (i + 0.5) / count : (i + 0.5) / count,
    }))
  ).sort((a, b) => a.order - b.order).map((enemy, index, queue) => ({
    kind: enemy.kind,
    releaseAt: cueSeconds + (stage.releaseSeconds - cueSeconds) *
      releaseFraction(index / Math.max(1, queue.length - 1), spawnProfile),
    remaining: 1,
  }));
}

function modelWave(stage, counts, players, difficulty, profile, primary, sidearm, inventory) {
  const queue = queueFor(stage, counts, difficulty);
  const expected = Object.fromEntries(kinds.map((kind) => [kind, {
    primary: expectedRounds(primary, kind, stage, profile),
    sidearm: expectedRounds(sidearm, kind, stage, profile),
  }]));
  const purePrimaryRounds = queue.reduce((sum, enemy) => sum + expected[enemy.kind].primary, 0);
  const alive = [];
  const rateScale = players * team.offensiveEfficiency[players - 1] * model.fireDutyCycle;
  const rates = { primary: weaponRate(primary) * rateScale, sidearm: weaponRate(sidearm) * rateScale };
  const deadline = stage.id === 'exfil' ? timing.exfilSeconds : stage.releaseSeconds + timing.waveDeadlineExtraSeconds;
  const lastReleaseAt = stage.id === 'exfil' ? stage.releaseSeconds + step : stage.releaseSeconds + timing.waveSpawnGraceSeconds;
  const holdSeconds = stage.objective ? timing.objectiveHoldSeconds / timing.modelObjectiveOccupancy : 0;
  let nextEmergencyAt = Infinity;
  let primaryDrySince = null;
  let primaryDrySeconds = 0;
  let nextSpawn = 0;
  let reclaimed = 0;
  let peak = 0;
  let killed = 0;
  let time = 0;
  const used = { primary: 0, sidearm: 0, emergency: 0 };

  for (; time < deadline; time += step) {
    // Expire unreleased tickets when spawn restrictions keep them blocked.
    if (time >= lastReleaseAt && nextSpawn < queue.length) {
      reclaimed = queue.length - nextSpawn;
      nextSpawn = queue.length;
    }
    const liveByKind = Object.fromEntries(kinds.map((kind) => [kind, alive.filter((enemy) => enemy.kind === kind).length]));
    for (let i = nextSpawn; i < queue.length && alive.length < team.aliveCap[players - 1]; i++) {
      const enemy = queue[i];
      if (enemy.releaseAt > time) break;
      if (enemy.kind === 'brute' && liveByKind.brute >= team.bruteCap) continue;
      if (enemy.kind === 'runner' && liveByKind.runner >= team.runnerCap[players - 1]) continue;
      // Keep overdue special enemies queued without blocking ordinary enemies behind them.
      [queue[nextSpawn], queue[i]] = [enemy, queue[nextSpawn]];
      nextSpawn++;
      liveByKind[enemy.kind]++;
      const arrivesAt = time + arrivalSeconds(enemy.kind, difficulty);
      alive.push({ ...enemy, arrivesAt, shootableAt: arrivesAt - combat.enemies[enemy.kind].modelThreatTimeSeconds });
    }
    peak = Math.max(peak, alive.length);
    if (inventory.primary <= 1e-8) {
      primaryDrySince ??= time;
      if (inventory.sidearm < economy.sidearmEmergencyRoundCap && nextEmergencyAt === Infinity) {
        nextEmergencyAt = time + economy.sidearmEmergencyIntervalSeconds;
      }
      if (time >= nextEmergencyAt) {
        const amount = Math.min(1, economy.sidearmEmergencyRoundCap - inventory.sidearm);
        inventory.sidearm += amount;
        used.emergency += amount;
        nextEmergencyAt += economy.sidearmEmergencyIntervalSeconds;
      }
      primaryDrySeconds += step;
    }
    let shootingSeconds = step;
    const targets = alive.filter((enemy) => enemy.shootableAt <= time).sort((a, b) => a.arrivesAt - b.arrivesAt);
    for (const enemy of targets) {
      for (const slot of ['primary', 'sidearm']) {
        if (shootingSeconds < 1e-8) break;
        const needed = expected[enemy.kind][slot] * enemy.remaining;
        const spent = Math.min(needed, shootingSeconds * rates[slot], inventory[slot] * players);
        inventory[slot] -= spent / players;
        used[slot] += spent / players;
        enemy.remaining -= spent / expected[enemy.kind][slot];
        shootingSeconds -= spent / rates[slot];
      }
      if (enemy.remaining > 1e-8) continue;
      alive.splice(alive.indexOf(enemy), 1);
      killed++;
    }
    if (stage.id !== 'exfil' && time + step >= holdSeconds && nextSpawn === queue.length && !alive.length) {
      time += step;
      break;
    }
  }

  const left = queue.length - killed - reclaimed;
  return {
    seconds: round(time, 2), counts, killed, left, reclaimed, peak,
    primaryOnlyPerPlayer: round(purePrimaryRounds / players, 1),
    primaryPerPlayer: round(used.primary, 1), sidearmPerPlayer: round(used.sidearm, 1),
    emergencyPerPlayer: round(used.emergency, 1), primaryLeftPerPlayer: round(inventory.primary, 1),
    primaryDryFrom: primaryDrySince, primaryDrySeconds: round(primaryDrySeconds, 1),
  };
}

function routeSeconds(name, interaction) {
  const route = layout.routes[name];
  const meters = route.slice(1).reduce((sum, [x, z], index) => sum +
    Math.hypot(x - route[index][0], z - route[index][1]), 0);
  return meters / timing.modelTransitMPS + timing.modelTransitAllowanceSeconds + interaction;
}

function simulate(players, weaponId, profileId, difficultyId, takeCaches) {
  const primary = weapons[weaponId];
  const sidearm = weapons[economy.sidearmWeaponId];
  const profile = model.profiles[profileId];
  const difficulty = difficulties[difficultyId];
  const intermission = difficulty.intermissionSeconds;
  const aidScale = economy.primaryAidScaleByWeapon[weaponId];
  const carryCap = economy.primaryCarryCap[weaponId];
  const start = Math.round((primary.magazine + primary.reserve) * difficulty.startingAmmoScale);
  const inventory = { primary: start, sidearm: economy.sidearmStartingRounds };
  const perWave = [];
  let elapsed = timing.setupSeconds;
  let aidTotal = 0;
  let optionalTotal = 0;
  for (const baseStage of stages) {
    const stage = {
      ...baseStage,
      hpScale: Math.min(baseStage.hpScale, difficulty.enemyHPScaleCap),
      releaseSeconds: baseStage.releaseSeconds * difficulty.releaseWindowScale,
    };
    if (stage.objective === 'P1') elapsed += Math.max(intermission, routeSeconds('power', timing.objectiveInteractSeconds));
    else if (stage.objective === 'P2') elapsed += Math.max(intermission, routeSeconds('radio', timing.objectiveInteractSeconds));
    else if (stage.id === 'exfil') elapsed += routeSeconds('exfil', timing.exfilCallSeconds);
    else if (stage.id !== 'w1') elapsed += intermission;

    const aid = Math.round(stage.aidRounds * team.spawnScale[players - 1] * difficulty.aidScale * aidScale / players);
    const beforeAid = inventory.primary;
    inventory.primary = Math.min(carryCap, inventory.primary + aid);
    const acceptedAid = inventory.primary - beforeAid;
    aidTotal += acceptedAid;
    if (stage.id !== 'w1') inventory.sidearm = Math.max(inventory.sidearm, difficulty.sidearmAidFloor);
    let optionalRounds = 0;
    if (takeCaches && (stage.id === 'w3' || stage.id === 'w8')) {
      const baseRounds = stage.id === 'w3' ? economy.optionalA2Rounds : economy.optionalA3Rounds;
      optionalRounds = Math.min(Math.round(baseRounds * aidScale), carryCap - inventory.primary);
      optionalTotal += optionalRounds;
      inventory.primary += optionalRounds;
      if (optionalRounds > 0) {
        const detour = economy.optionalAmmoInteractSeconds + (stage.id === 'w3'
          ? 2 * routeSeconds('ammo-flank', 0) - timing.modelTransitAllowanceSeconds
          : timing.modelTransitAllowanceSeconds + model.modelA3DetourMeters / timing.modelTransitMPS);
        // A2 lengthens the P1 transfer. For A3, part of the detour fits in the W8 intermission.
        elapsed += stage.id === 'w3' ? detour : Math.max(0, detour - intermission);
      }
    }
    const counts = waveCounts(stage, players, difficulty);
    const wave = modelWave(stage, counts, players, difficulty, profile, primary, sidearm, inventory);
    perWave.push({ id: stage.id, aidPerPlayer: round(acceptedAid, 1), optionalRounds, ...wave });
    elapsed += wave.seconds;
    if (stage.objective && wave.left === 0) {
      const beforeBonus = inventory.primary;
      inventory.primary = Math.min(carryCap, inventory.primary + Math.round(economy.objectiveBonusRounds * aidScale));
      aidTotal += inventory.primary - beforeBonus;
    }
    if (stage.id !== 'exfil' && wave.left > 0) break;
  }
  const totals = (key) => round(perWave.reduce((sum, wave) => sum + wave[key], 0), 1);
  return {
    players, weapon: weaponId, profile: profileId, difficulty: difficultyId, takeCaches, minutes: round(elapsed / 60, 2),
    clearedEightWaves: perWave.length === stages.length,
    quota: perWave.reduce((sum, wave) => sum + wave.counts.reduce((n, count) => n + count, 0), 0),
    killed: totals('killed'), expiredBeforeSpawn: totals('reclaimed'), peak: Math.max(...perWave.map((wave) => wave.peak)),
    startingPrimary: start, aidPerPlayer: round(aidTotal, 1), optionalPerPlayer: round(optionalTotal, 1),
    primaryOnlyPerPlayer: totals('primaryOnlyPerPlayer'), primaryPerPlayer: totals('primaryPerPlayer'),
    sidearmPerPlayer: totals('sidearmPerPlayer'), emergencyPerPlayer: totals('emergencyPerPlayer'),
    firstPrimaryDryWave: perWave.find((wave) => wave.primaryDryFrom !== null)?.id ?? null,
    exfilEnemiesLeft: perWave.at(-1).id === 'exfil' ? perWave.at(-1).left : null,
    waves: perWave,
  };
}

const playerCounts = [1, 2, 3, 4];
const scenarios = playerCounts.flatMap((players) => economy.primaryWeaponIds.flatMap((weapon) =>
  Object.keys(difficulties).flatMap((difficulty) =>
    Object.keys(model.profiles).flatMap((profile) => [false, true].map((takeCaches) =>
      simulate(players, weapon, profile, difficulty, takeCaches)
    ))
  )
));
const quota = Object.fromEntries(Object.entries(difficulties).map(([id, difficulty]) =>
  [id, playerCounts.map((players) => stages.map((stage) => waveCounts(stage, players, difficulty)))]
));
// Nominal queue rate, before wave caps or spawn safety can delay requests.
const releasePeaks = Object.fromEntries(Object.entries(difficulties).map(([id, difficulty]) => {
  const ratios = difficulty.spawnProfile.slice(1).map(([time, count], index) => {
    const [previousTime, previousCount] = difficulty.spawnProfile[index];
    return (count - previousCount) / (time - previousTime);
  });
  const stage = stages.find(({ id }) => id === 'w8');
  const seconds = stage.releaseSeconds * difficulty.releaseWindowScale - difficulty.cueSeconds;
  const rates = playerCounts.map((players) =>
    round(waveCounts(stage, players, difficulty).reduce((sum, count) => sum + count, 0) / seconds * Math.max(...ratios), 2)
  );
  return [id, rates];
}));
const shots = Object.fromEntries(economy.primaryWeaponIds.concat(economy.sidearmWeaponId).map((id) =>
  [id, ['w1', 'w8'].map((wave) => {
    const stage = stages.find((item) => item.id === wave);
    return Object.fromEntries(kinds.map((kind) => [kind, {
      hp: targetHP(kind, stage),
      landedRounds: Object.fromEntries(Object.entries({
        body: { hit: 1, headOfHits: 0 }, head: { hit: 1, headOfHits: 1 },
      }).map(([name, profile]) => [name, round(expectedRounds(weapons[id], kind, stage, profile) / (1 + model.overfireFraction))])),
      regularFiredRounds: round(expectedRounds(weapons[id], kind, stage, model.profiles.regular), 1),
    }]));
  })]
));

const output = {
  weapons: Object.fromEntries(economy.primaryWeaponIds.concat(economy.sidearmWeaponId).map((id) => [id, weapons[id]])),
  stageIds: stages.map((stage) => stage.id), quota, releasePeaks, shots, scenarios,
};

if (process.argv.includes('--check')) {
  const baselines = scenarios.filter((scenario) => !scenario.takeCaches && (
    (scenario.difficulty === 'normal' && scenario.profile === 'regular') ||
    (scenario.difficulty === 'recruit' && scenario.profile === 'learning') ||
    (scenario.difficulty === 'veteran' && scenario.profile === 'experienced')
  ));
  assert.equal(baselines.length, 24);
  for (const scenario of scenarios) {
    const label = [scenario.difficulty, scenario.profile, scenario.players, scenario.weapon, scenario.takeCaches].join('/');
    assert(scenario.peak <= team.aliveCap[scenario.players - 1], label);
    assert(scenario.waves.every((wave) =>
      wave.killed + wave.left + wave.reclaimed === wave.counts.reduce((sum, count) => sum + count, 0)
    ), label);
  }
  for (const scenario of baselines) {
    const label = [scenario.difficulty, scenario.players, scenario.weapon].join('/');
    assert(scenario.clearedEightWaves && scenario.expiredBeforeSpawn === 0, label);
    assert(scenario.minutes >= rules.targetMinutes[0] && scenario.minutes <= rules.targetMinutes[1], label);
  }
  for (const [index, players] of playerCounts.entries()) {
    assert(releasePeaks.normal[index] > releasePeaks.recruit[index] * 1.5, 'Recruit and normal release pressure (' + players + ' players)');
    assert(releasePeaks.veteran[index] > releasePeaks.normal[index] * 1.6, 'Normal and veteran release pressure (' + players + ' players)');
  }
  console.log('Checked %s scenarios, including %s pacing and ammo baselines.', scenarios.length, baselines.length);
} else if (process.argv.includes('--json')) {
  console.log(JSON.stringify(output, null, 2));
} else {
  const rows = scenarios.map(({ waves, ...scenario }) => scenario);
  console.table(rows);
}
