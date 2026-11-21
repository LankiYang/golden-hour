// Offline layout from the accepted MW2019 tactical-map reference.
// Metric scale is chosen using a 20 ft container (6.06 m), not a surveyed COD map.
export const shipmentScale = 6.06 / 147;
export const shipmentBounds = { minX: -797 * shipmentScale / 2 + .34, maxX: 797 * shipmentScale / 2 - .34,
  minZ: -752 * shipmentScale / 2 + .34, maxZ: 752 * shipmentScale / 2 - .34 };
export const referencePoint = (x, z) => [(x - 398.5) * shipmentScale, 0, (z - 376) * shipmentScale];
export function shipmentLayout(reference) {
  const colors = ['grey','red','blue','red','blue','red','blue','grey','blue','red','blue','green','red','blue','green','red'];
  return reference.boxes.map((box, index) => {
    const [x,z,w,d] = box.rect, vertical = d > w;
    // Source prefab doors face +X. -pi/2 maps that end north; +pi/2 south.
    const yaw = vertical ? -Math.PI / 2 : box.open?.[0] === 'west' ? Math.PI : 0;
    let state = box.type === 'through' ? 'through' : box.type === 'single' ? 'single' : 'closed';
    let evidence = box.evidence || 'Whitebox assumption; lower aperture still awaiting ground-view confirmation';
    // Ground playtest assumptions for the two central accessible groups. Keep
    // these explicit instead of claiming unknown openings have been verified.
    if (box.id === 'C-NE-1') {state='single';evidence='Central entry position inferred for local prototype; requires reference confirmation';}
    // User-confirmed: these three boxes have one usable door. Close the
    // camera-facing end and keep the opposite end as the entry.
    if (['W1','E1','C-SW-1'].includes(box.id)) {
      state='single';
      evidence='User-confirmed single-entry container; camera-facing door closed';
    }
    const pos = referencePoint(x + w/2, z + d/2);
    return { id: box.id, pos, yaw: box.id === 'C-NE-1' ? Math.PI : yaw, state, color: colors[index],
      layers: box.group && box.group !== 'SW' ? 2 : 1, damaged: box.id === 'C-SW-1',
      // The west-facing side of C-SW-1 is the user-marked closed side; its
      // usable door stays on the opposite end. W1 and E1 keep their prior
      // confirmed orientation.
      singleYawOffset: ['W1','E1'].includes(box.id) ? Math.PI : 0,
      evidence, confirmedOpening: !!box.open, sourceRect: box.rect };
  });
}

export function groundNavigation(colliders, bounds, World) {
  const world = new World(colliders, bounds), nodes = [], grid = new Map(), step = .5;
  const surface = (x,z) => {
    let y = world.groundAt(x,z,.3);
    // Nav clearance includes the capsule and one cell's approach to a low
    // step. Otherwise the 17 cm container sill erodes both sides of an open
    // doorway into disconnected islands, although World.move steps over it.
    // This is waypoint clearance height, not a change to ground collision.
    for(const c of colliders) if(!c.noMove && c.max[1]>y && c.max[1]<=.3 &&
      x>=c.min[0]-.85 && x<=c.max[0]+.85 && z>=c.min[2]-.85 && z<=c.max[2]+.85) y=c.max[1];
    return Number.isFinite(y) && !world.blockedAt(x,y+.015,z,1.8) ? y : null;
  };
  const clear = (from,to) => {
    // Sweep the capsule's rectangular footprint analytically. Sparse samples
    // miss narrow, diagonal intersections with the detailed door-leaf AABBs.
    // Low floors are handled by the shared simulation's step/surface checks.
    for (const c of colliders) {
      if (c.noMove || c.max[1] <= Math.max(from[1],to[1])+.02 || c.min[1] >= Math.min(from[1],to[1])+1.8) continue;
      let enter=0,exit=1;
      for(const axis of [0,2]) {
        const delta=to[axis]-from[axis],min=c.min[axis]-.321,max=c.max[axis]+.321;
        if(Math.abs(delta)<1e-9) {if(from[axis]<=min||from[axis]>=max){exit=-1;break;}}
        else {const a=(min-from[axis])/delta,b=(max-from[axis])/delta;enter=Math.max(enter,Math.min(a,b));exit=Math.min(exit,Math.max(a,b));}
      }
      if(enter<=exit) return false;
    }
    for(let i=0;i<=32;i++) {const t=i/32,x=from[0]+(to[0]-from[0])*t,z=from[2]+(to[2]-from[2])*t,y=surface(x,z);
      if(y===null || Math.abs(y-(from[1]+(to[1]-from[1])*t))>.3) return false;
    } return true;
  };
  for(let iz=Math.ceil(bounds.minZ/step);iz<=Math.floor(bounds.maxZ/step);iz++)
    for(let ix=Math.ceil(bounds.minX/step);ix<=Math.floor(bounds.maxX/step);ix++) {
      const x=ix*step,z=iz*step,y=surface(x,z);if(y===null)continue;
      grid.set(`${ix},${iz}`,nodes.length);nodes.push({pos:[x,y,z],links:[]});
    }
  for(const node of nodes) for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++) {
    if(!dx&&!dz)continue;const [x,,z]=node.pos,other=grid.get(`${Math.round(x/step)+dx},${Math.round(z/step)+dz}`);
    if(other!==undefined&&clear(node.pos,nodes[other].pos))node.links.push(other);
  }
  const visited=new Set(),groups=[];
  for(let i=0;i<nodes.length;i++) {if(visited.has(i))continue;const list=[i];visited.add(i);
    for(let at=0;at<list.length;at++)for(const j of nodes[list[at]].links)if(!visited.has(j)){visited.add(j);list.push(j);}
    groups.push(list);
  }
  groups.sort((a,b)=>b.length-a.length);const largest=groups[0]||[],remap=new Map(largest.map((j,i)=>[j,i]));
  return {nodes:largest.map(j=>({pos:nodes[j].pos,links:nodes[j].links.filter(k=>remap.has(k)).map(k=>remap.get(k))})),discarded:nodes.length-largest.length};
}
