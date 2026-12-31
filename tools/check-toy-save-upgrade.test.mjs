import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkUpgrade, loadRuntime } from "./check-toy-save-upgrade.mjs";

test("offline save upgrades use the current runtime and isolate each previous save", () => {
  // Reuse this checkout as both local packages so the check runs without a release archive.
  const output = execFileSync(
    process.execPath,
    ["tools/check-toy-save-upgrade.mjs", ".", ".", "./"],
    { cwd: new URL("../", import.meta.url), encoding: "utf8" },
  );
  assert.deepEqual(output.trim().split(/\r?\n/), [
    ". PASS 23925 58 29 358 rpk",
    "./ PASS 23925 58 29 358 rpk",
  ]);
});

const runtime = await loadRuntime(fileURLToPath(new URL("../", import.meta.url)));

// Change only the reader's copy after the score has been committed. The
// original disk and SDK acknowledgments still contain the correct values.
async function withCloudRead(score, transform) {
  let reads = 0;
  class Reader extends runtime.ToyAccount {
    constructor({ sdk, ...options }) {
      super({
        ...options,
        sdk: {
          ...sdk,
          async getCloudStorage() {
            const data = await sdk.getCloudStorage();
            if ((await sdk.getMyRank()).score === score) {
              transform(data);
              reads++;
            }
            return data;
          },
        },
      });
    }
  }
  try {
    await checkUpgrade({ ...runtime, ToyAccount: Reader }, runtime.ToyAccount);
  } finally {
    if (!reads) throw Error("the intended cloud read was never exercised");
  }
}

const keyFor = (data, prefix) => Object.keys(data).find(k => k.startsWith(prefix));
const edit = (prefix, change) => data => {
  const key = keyFor(data, prefix);
  const item = JSON.parse(data[key]);
  change(item);
  data[key] = JSON.stringify(item);
};
const growth = change => edit("gh_growth_v1_", item => change(item.p));
const kit = change => edit("gh_loadout_v1_", item => change(item.value.builds));

test("equivalent compact historical counters and loadout rows remain valid", async () => {
  await withCloudRead(120, data => {
    growth(p => { p.weapons.rpk = [120, 25, 30, 90]; })(data);
    kit(builds => { builds.rpk = ["rpkprism", "", "", "", "", "gold"]; })(data);
  });
});

for (const [problem, score, corrupt] of [
  ["missing kill ledger", 358, data => { delete data[keyFor(data, "gh_kills_v1_")]; }],
  ["swapped kill channels", 358, edit("gh_kills_v1_", kills => {
    [kills.training, kills.online] = [kills.online, kills.training];
  })],
  ["lost hipfire kills", 358, growth(p => { delete p.weapons.rpk.hipfireKills; })],
  ["lost multikills", 358, growth(p => { delete p.weapons.rpk.multikills; })],
  ["unexpected veteran entitlement", 358, growth(p => { p.allAttachmentsUnlocked = true; })],
  ["lost rifle camo", 358, kit(builds => { delete builds.ar.camo; })],
  ["lost second account camo", 120, kit(builds => { delete builds.rpk.camo; })],
  ["first account build on second account", 120, kit(builds => {
    builds.ar = { optic: "holo", camo: "gold" };
  })],
]) {
  test(`offline upgrade rejects ${problem} even with the correct score`, async () => {
    await assert.rejects(withCloudRead(score, corrupt), { code: "ERR_ASSERTION" });
  });
}
