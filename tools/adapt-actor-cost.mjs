// Character bounds depend on the shared geometry and bind pose. Only the
// initial sphere may be cached: each actor moves its own center every frame.
import fs from 'node:fs';
import { writeRenderer } from './write-renderer.mjs';
const file = new URL('../dist/game.js', import.meta.url);
const before = fs.readFileSync(file,'utf8');
if (!before.includes('ghBindBounds')) {
  let source = before;
  function replace(from, to) {
    if (source.split(from).length !== 2) throw Error('Renderer hook changed: '+from);
    source = source.replace(from, () => to);
  }
  replace('oC=class{constructor({team:t=0,gunFactory:', 'ghBindBounds=new WeakMap,oC=class{constructor({team:t=0,gunFactory:');
  replace('n.computeBoundingSphere(),n.boundingSphere&&(n.boundingSphere.radius=2.5),this.root.add(n)',
    'ghBindBounds.has(n.geometry)?n.boundingSphere=ghBindBounds.get(n.geometry).clone():(n.computeBoundingSphere(),n.boundingSphere&&(n.boundingSphere.radius=2.5,ghBindBounds.set(n.geometry,n.boundingSphere.clone()))),this.root.add(n)');
  // Keep large icon data URLs out of the per-kill HTML parser.
  replace('l;Ya[s]||s==="frag"?l=`<img class="s-${s}" src="${t&&t.isPlayer&&Ya[s]?this.sil(s,null):this.sil(s)}" alt="">`',
    'l,ghIcon;Ya[s]||s==="frag"?(ghIcon=t&&t.isPlayer&&Ya[s]?this.sil(s,null):this.sil(s),l=`<img class="s-${s}" alt="">`)');
  replace('for(i.feed.appendChild(c),c.animate(', 'if(ghIcon)c.querySelector("img").src=ghIcon;for(i.feed.appendChild(c),c.animate(');
  writeRenderer(file, before, source);
}
