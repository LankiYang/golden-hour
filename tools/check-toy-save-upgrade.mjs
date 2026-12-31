import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const load = (dir, name) =>
  import(pathToFileURL(resolve(dir, "client", name + ".js")));

// Run only with trusted local builds. Load the actual reader and combat rules
// from the candidate package, and use each previous package as the writer.
export async function loadRuntime(dir) {
  const { ToyAccount } = await load(dir, "toy-account");
  const { OnlineKills } = await load(dir, "online-kills");
  const { installNativeProgress } = await load(dir, "native-progress");
  const { emptyProfile, WEAPON_IDS } = await load(dir, "progress-ledger");
  const { legacyCamoUnlocked } = await load(dir, "camo-catalog");
  const { weaponCamoUnlocked } = await load(dir, "weapon-challenges");
  return { ToyAccount, OnlineKills, installNativeProgress, emptyProfile,
    WEAPON_IDS, legacyCamoUnlocked, weaponCamoUnlocked };
}

function disk() {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
}

// Keep expectations independent of both versions' serializers. The wire
// format can omit zeros and empty builds, or encode counters as tuples.
function fixture(ids, uid, online, training, profile, primary, builds) {
  const perWeapon = (entry) => Object.fromEntries(ids.map(id => [id, entry(id)]));
  return {
    uid, online, training,
    progress: {
      allAttachmentsUnlocked: false,
      ...profile,
      weapons: perWeapon(id => ({
        kills: 0, headshots: 0, adsKills: 0, hipfireKills: 0, longshots: 0,
        multikills: 0, ...profile.weapons[id],
      })),
    },
    loadout: { primary, builds: perWeapon(id => builds[id] ?? {}) },
  };
}

function verify(state, expected, sync = "synced", progressSync = sync) {
  const { uid, online, training, progress, loadout } = expected;
  assert.equal(state.status, "ready");
  assert.equal(state.authenticated, true);
  assert.equal(state.uid, uid);
  assert.equal(state.sync, sync);
  assert.equal(state.progressSync, progressSync);
  assert.deepEqual([state.online, state.training, state.total],
    [online, training, online + training]);
  assert.deepEqual(state.progress, progress);
  assert.deepEqual(state.loadout, loadout);
}

export async function checkUpgrade(runtime, Previous) {
  // Native guest preferences use global localStorage independently of the SDK.
  const saved = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { value: disk(), configurable: true });
  try {
    return await runUpgrade(runtime, Previous);
  } finally {
    if (saved) Object.defineProperty(globalThis, "localStorage", saved);
    else delete globalThis.localStorage;
  }
}

async function runUpgrade(runtime, Previous) {
  const { ToyAccount, OnlineKills, installNativeProgress, emptyProfile,
    WEAPON_IDS, legacyCamoUnlocked, weaponCamoUnlocked } = runtime;
  const first = fixture(WEAPON_IDS, "qa-account", 256, 100, {
    xp: 23125, matches: 57, wins: 28, kills: 356,
    unlockedWeapons: ["rpk"],
    unlockedAttachments: { ar: ["holo"] },
    weapons: {
      ar: { kills: 156, headshots: 37, adsKills: 67, longshots: 35 },
      rpk: { kills: 200, headshots: 68, adsKills: 112, hipfireKills: 88,
        longshots: 29, multikills: 12 },
    },
  }, "rpk", { ar: { optic: "holo", camo: "gold" }, rpk: { camo: "carbon" } });
  // Only this weapon meets its own gold requirements. Applying the rifle's
  // requirements or borrowing another gun's counters would change the result.
  const second = fixture(WEAPON_IDS, "qa-second", 0, 120, {
    xp: 8700, matches: 12, wins: 3, kills: 120,
    unlockedWeapons: ["rpk"],
    unlockedAttachments: { rpk: ["rpkprism"] },
    weapons: { rpk: { kills: 120, headshots: 25, adsKills: 30, hipfireKills: 90 } },
  }, "ar", { rpk: { optic: "rpkprism", camo: "gold" } });
  const settled = structuredClone(first);
  settled.online = 258;
  Object.assign(settled.progress, { xp: 23925, matches: 58, wins: 29, kills: 358 });
  Object.assign(settled.progress.weapons.rpk,
    { kills: 202, headshots: 70, adsKills: 114, longshots: 31 });

  // The two users share a nickname and disk, but the host stores independent
  // cloud records and absolute leaderboard submissions by OpenID.
  const host = uid => ({ uid, cloud: {}, scores: [] });
  const main = host(first.uid), alt = host(second.uid);
  let user = main, failed = false;
  const sdk = {
    isSupport: async () => true,
    getUserProfile: async () => ({ toyOpenId: user.uid, nickname: "测试" }),
    getMyRank: async () => ({ ranked: user.scores.length > 0, score: user.scores.at(-1) ?? 0 }),
    submitScore: async ({ board, score }) => {
      assert.equal(board, 1);
      user.scores.push(score);
    },
    getCloudStorage: async () => structuredClone(user.cloud),
    setCloudStorage: async (data) => {
      if (failed) throw Error("offline");
      Object.assign(user.cloud, data);
    },
  };
  const storage = disk();
  async function seed(expected, flush) {
    const old = new Previous({ sdk, storage });
    await old.authorize();
    const { unlockedWeapons, unlockedAttachments, ...counters } =
      structuredClone(expected.progress);
    await old.recordProgress(counters);
    if (expected.training) await old.record("training", expected.training);
    if (expected.online) await old.record("online", expected.online);
    await old.recordUnlocks({ unlockedWeapons, unlockedAttachments });
    await old.saveLoadout(structuredClone(expected.loadout));
    if (flush) await old.flush();
    verify(old.state, expected, flush ? "synced" : "pending");
  }
  async function fresh(expected) {
    const other = new ToyAccount({ sdk, storage: disk() });
    await other.authorize();
    verify(other.state, expected);
    return other.state;
  }
  await seed(first, true);
  assert.deepEqual(main.scores, [356]);
  // Read the old cloud before this browser's pending copy can mask omissions.
  await fresh(first);
  const base = structuredClone(main.cloud);
  user = alt;
  await seed(second, false);
  assert.deepEqual(alt.cloud, {});
  assert.deepEqual(alt.scores, []);

  user = main;
  const a = new ToyAccount({ sdk, storage });
  let native = emptyProfile(), kit = { primary: "ar", builds: {} };
  const bridge = {
    profileKey: "profile",
    buildKey: "loadout",
    readProfile: () => structuredClone(native),
    writeProfile: (v) => { native = structuredClone(v); },
    readLoadout: () => structuredClone(kit),
    writeLoadout: (v) => { kit = structuredClone(v); },
  };
  const tracker = new OnlineKills(a);
  tracker.progression = installNativeProgress({
    runtime: {
      ctx: { hud: { menus: { page: "main", _refreshMain() {} } } },
      progressBridge: bridge,
    },
    account: a,
  });
  await a.authorize();
  verify(a.state, first);
  assert.deepEqual(native, first.progress);
  assert.deepEqual(kit, first.loadout);
  assert.equal(legacyCamoUnlocked(native, "ar", "gold"), true);
  assert.equal(weaponCamoUnlocked(native, "rpk", "carbon"), true);
  const send = (event) => tracker.event({ room: "qa", round: 1, ...event }, 7);
  send({ type: "welcome" });
  send({ type: "room", players: [{ id: 7, kills: 0 }] });
  // Duplicate events and a failed write must survive reload without doubling.
  failed = true;
  for (const kills of [1, 1, 2])
    send({
      type: "kill",
      killer: 7,
      kills,
      weapon: "rpk",
      head: true,
      ads: true,
      range: 41,
    });
  send({ type: "round-end", winner: 0 });
  for (let i = 0; i < 2; i++)
    send({
      type: "room",
      players: [{ id: 7, kills: 2, team: 0 }],
      phase: "over",
    });
  await a.flush();
  verify(a.state, settled, "error", "pending");
  assert.deepEqual(native, settled.progress);
  assert.deepEqual(kit, settled.loadout);
  assert.deepEqual(main.cloud, base);
  assert.deepEqual(main.scores, [356]);
  failed = false;

  // Switch without discarding the first user's failed settlement. Recover
  // only the second user's unflushed old-version save, including the camo
  // on an unequipped weapon. The original match may no longer grant credit.
  user = alt;
  await a.authorize();
  verify(a.state, second, "pending");
  assert.deepEqual(native, second.progress);
  assert.deepEqual(kit, second.loadout);
  assert.equal(weaponCamoUnlocked(native, "rpk", "gold"), true);
  assert.equal(legacyCamoUnlocked(native, "ar", "gold"), false);
  assert.equal(weaponCamoUnlocked(native, "acr", "gold"), false);
  send({ type: "round-start", round: 2 });
  send({ type: "kill", round: 2, killer: 7, kills: 1, weapon: "ar" });
  await a.flush();
  verify(a.state, second);
  await fresh(second);
  assert.deepEqual(alt.scores, [120]);
  assert.deepEqual(main.cloud, base);
  assert.deepEqual(main.scores, [356]);
  const altCloud = structuredClone(alt.cloud);

  user = main;
  const reload = new ToyAccount({ sdk, storage });
  await reload.authorize();
  verify(reload.state, settled, "pending");
  await reload.flush();
  verify(reload.state, settled);
  const restored = await fresh(settled);
  assert.deepEqual(main.scores, [356, 358]);
  assert.deepEqual(alt.scores, [120]);
  assert.deepEqual(alt.cloud, altCloud);
  return restored;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length < 4)
    throw Error(
      "Usage: node tools/check-toy-save-upgrade.mjs <new-package> <previous-package> [...]",
    );
  const runtime = await loadRuntime(process.argv[2]);
  for (const dir of process.argv.slice(3)) {
    const { ToyAccount: Previous } = await load(dir, "toy-account");
    const { progress: q, loadout } = await checkUpgrade(runtime, Previous);
    console.log(dir, "PASS", q.xp, q.matches, q.wins, q.kills, loadout.primary);
  }
}
