import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MapPicker } from './maps/map-picker.js';

test('long map lists reveal selection and direct menu focus without stealing focus on mode changes', t => {
  const previous = globalThis.document;
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  const classes = new Set();
  let shown, focusin;
  const root = {
    children: [],
    classList: {
      toggle: (key, on) => on ? classes.add(key) : classes.delete(key),
      contains: key => classes.has(key),
    },
    addEventListener(type, listener) { if (type === 'focusin') focusin = listener; },
    contains(node) { return this.children.includes(node); },
    replaceChildren(...children) { this.children = children; },
  };
  globalThis.document = {
    activeElement: null,
    createElement: () => ({
      dataset: {}, append() {}, setAttribute(k, v) { this[k] = v; },
      focus() { document.activeElement = this; focusin({ target: this }); },
      scrollIntoView(options) { shown = this; assert.equal(options.block, 'nearest'); },
    }),
  };
  const maps = ['hotel', 'sublevel-07', 'shipment', 'terminal', 'nuketown', 'killhouse', 'rust', 'crash', 'favela', 'cordon-field']
    .map(id => ({ id, name: id }));
  const picker = new MapPicker(root, 'training-map');
  picker.setMaps(maps, 'hotel');
  picker.focus();
  picker.move(document.activeElement, -1);
  assert.equal(shown.dataset.map, 'cordon-field');
  assert.equal(shown['aria-checked'], 'true');
  assert.equal(document.activeElement, shown);
  picker.move(document.activeElement, 1);
  assert.equal(shown.dataset.map, 'hotel');
  root.children[8].focus({ preventScroll: true });
  assert.equal(shown.dataset.map, 'favela');
  assert.equal(picker.value, 'hotel');
  picker.select('rust');
  assert.equal(shown.dataset.map, 'rust');
  assert.equal(document.activeElement.dataset.map, 'favela');
  picker.setMaps(maps.slice(0, -1), 'hotel');
  assert.equal(document.activeElement, root.children[6]);
  assert.equal(shown, document.activeElement);
  shown = null;
  picker.setMaps(maps.slice(0, 5), 'hotel');
  assert.equal(picker.value, 'hotel');
  assert.equal(shown, null);
});
