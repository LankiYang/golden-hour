import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceReload, beginReload, reloadComplete } from './reload-sync.js';

test('reload clips follow authority for empty, partial and extended magazines', () => {
  for (const [clipDur, reload, reloadRate] of [[2.15,1.85,1], [1.9,2.1,1], [2.15,3.6,.85]]) {
    const slot = {ammo:0, reserve:90, def:{mag:25,reloadRate}};
    const arsenal = {slot, state:'reload', clipDur, clipT:0};
    const r = beginReload(arsenal, {reload}, 0, 1);
    for (let i=1; i<=100; i++) {
      arsenal.clipT += reload * reloadRate / 100;
      advanceReload(r, arsenal);
      assert.ok(Math.abs(arsenal.clipT - clipDur * i / 100) < .00001);
      assert.ok(arsenal.clipT < clipDur);
    }
    assert.equal(slot.ammo, 0);
    assert.equal(reloadComplete(r,slot,{reload:0, ammo:0, reserve:90},reload*1000),false);
    slot.ammo = 25;
    assert.equal(reloadComplete(r,slot,{reload:0, ammo:25, reserve:95},reload*1000),true);
  }
});

test('a pump reload finishes its presentation without looping on old ammo', () => {
  const slot = {ammo:4,reserve:10,def:{pump:true,mag:6}};
  const clips = {reloadShell:{duration:.5},reloadEnd:{duration:.5}};
  const a = {slot,state:'reload',ctx:{vm:{gun:{clips}}},clipDur:.5};
  const request = beginReload(a,{reload:2.4},0,1);
  for (const name of ['reloadStart','reloadShell','reloadShell','reloadEnd']) {
    a.clipName=name;
    a.clipT=.61;
    advanceReload(request,a);
    if (name !== 'reloadEnd') assert.ok(a.clipT>=.5);
    else assert.ok(a.clipT<.5);
  }
  assert.equal(a.wantStopReload,true);
  assert.equal(slot.ammo,4);
});
