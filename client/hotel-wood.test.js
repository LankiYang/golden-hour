import { test } from 'node:test';
import assert from 'node:assert/strict';
import { usesHighDetailHotelWood } from './maps/hotel-wood.js';

test('hotel wood follows the overall graphics preset instead of a separate setting', () => {
  assert.equal(usesHighDetailHotelWood('auto'), false);
  assert.equal(usesHighDetailHotelWood('low'), false);
  assert.equal(usesHighDetailHotelWood('medium'), false);
  assert.equal(usesHighDetailHotelWood('high'), true);
  assert.equal(usesHighDetailHotelWood('ultra'), true);
});
