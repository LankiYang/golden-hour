import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
const load = (dir, name) =>
  import(pathToFileURL(resolve(dir, "client", name + ".js")));
// Run only with trusted local builds. No host SDK, real identities or network writes.
// Import the shipped account and progression modules from each package, using
// a synthetic native profile bridge and an isolated, in-memory SDK per run.
if (process.argv.length < 4)
  throw Error(
    "Usage: node tools/check-toy-save-upgrade.mjs <new-package> <previous-package> [...]",
  );
const current = process.argv[2];
const { ToyAccount } = await load(current, "toy-account");
const { OnlineKills } = await load(current, "online-kills");
const { installNativeProgress } = await load(current, "native-progress");
const { emptyProfile } = await load(current, "progress-ledger");
const disk = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
};
for (const dir of process.argv.slice(3)) {
  const { ToyAccount: Previous } = await load(dir, "toy-account");
  let cloud = {},
    score = 0,
    failed = false;
  const sdk = {
    isSupport: async () => true,
    getUserProfile: async () => ({ toyOpenId: "qa-account", nickname: "测试" }),
    getMyRank: async () => ({ ranked: score > 0, score }),
    submitScore: async (v) => {
      score = v.score;
    },
    getCloudStorage: async () => structuredClone(cloud),
    setCloudStorage: async (data) => {
      if (failed) throw Error("offline");
      Object.assign(cloud, data);
    },
  };
  const storage = disk(),
    old = new Previous({ sdk, storage });
  await old.authorize();
  const p = emptyProfile();
  Object.assign(p, { xp: 23125, matches: 57, wins: 28, kills: 356 });
  Object.assign(p.weapons.ar, {
    kills: 156,
    headshots: 37,
    adsKills: 67,
    longshots: 35,
  });
  Object.assign(p.weapons.rpk, {
    kills: 200,
    headshots: 68,
    adsKills: 112,
    hipfireKills: 88,
    longshots: 29,
    multikills: 12,
  });
  await old.recordProgress(p);
  await old.record("training", 100);
  await old.record("online", 256);
  await old.recordUnlocks({
    unlockedWeapons: ["rpk"],
    unlockedAttachments: { ar: ["holo"] },
  });
  await old.saveLoadout({
    primary: "rpk",
    builds: { ar: { optic: "holo", camo: "gold" } },
  });
  await old.flush();
  assert.equal(score, 356);
  // Upgrade the same device with the previous version's data intact.
  const base = structuredClone(cloud);
  const a = new ToyAccount({ sdk, storage });
  let native = emptyProfile(),
    kit = { primary: "ar", builds: {} };
  const bridge = {
    profileKey: "profile",
    buildKey: "loadout",
    readProfile: () => structuredClone(native),
    writeProfile: (v) => {
      native = structuredClone(v);
    },
    readLoadout: () => structuredClone(kit),
    writeLoadout: (v) => {
      kit = v;
    },
    recordKill(w, h) {
      native.kills++;
      native.weapons[w].kills++;
      native.weapons[w].headshots += +h;
      bridge.persist("profile", native);
      return [];
    },
    awardMatch(pts, win) {
      native.xp += pts + (win ? 600 : 250);
      native.matches++;
      native.wins += +win;
      bridge.persist("profile", native);
    },
  };
  const tracker = new OnlineKills(a);
  tracker.progression = installNativeProgress({
    gh: {
      debug: { ctx: { hud: { menus: { page: "main", _refreshMain() {} } } } },
    },
    bridge,
    account: a,
  });
  await a.authorize();
  assert.deepEqual(native, old.state.progress);
  assert.deepEqual(kit, old.state.loadout);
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
  assert.equal(a.state.sync, "error");
  assert.deepEqual(cloud, base);
  failed = false;
  const reload = new ToyAccount({ sdk, storage });
  await reload.authorize();
  await reload.flush();
  assert.equal(score, 358);
  const other = new ToyAccount({ sdk, storage: disk() });
  await other.authorize();
  const q = other.state.progress;
  assert.deepEqual(
    [
      q.xp,
      q.matches,
      q.wins,
      q.kills,
      q.weapons.rpk.kills,
      q.weapons.rpk.adsKills,
      q.weapons.rpk.headshots,
      q.weapons.rpk.longshots,
    ],
    [23925, 58, 29, 358, 202, 114, 70, 31],
  );
  assert.deepEqual(q.weapons.ar, p.weapons.ar);
  assert.deepEqual(
    q.unlockedAttachments,
    old.state.progress.unlockedAttachments,
  );
  assert.deepEqual(q.unlockedWeapons, old.state.progress.unlockedWeapons);
  assert.deepEqual(other.state.loadout, old.state.loadout);
  console.log(
    dir,
    "PASS",
    q.xp,
    q.matches,
    q.wins,
    q.kills,
    other.state.loadout.primary,
  );
}
