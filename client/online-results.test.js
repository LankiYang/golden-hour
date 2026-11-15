import { test } from "node:test";
import assert from "node:assert/strict";
import { MatchReportGate } from "./online-results.js";

test("claims each completed round once and permits later rounds and rooms", () => {
  const gate = new MatchReportGate();
  const result = { room: "ABCD1234", round: 1, phase: "over" };

  assert.equal(gate.claim({ ...result, phase: "live" }), false);
  assert.equal(gate.claim(result), true);
  assert.equal(gate.claim(result), false);
  assert.equal(gate.claim({ ...result, round: 0 }), false);
  assert.equal(gate.claim({ ...result, round: 2 }), true);
  assert.equal(gate.claim({ ...result, room: "EFGH5678" }), true);
});
