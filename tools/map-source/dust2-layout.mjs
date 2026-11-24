// Original, authored Dust II-style competitive layout. Coordinates are our
// project space and are not derived from the earlier imported nav export.
// North is -Z; attackers enter from the south.
export const dust2Layout = {
  bounds: { minX: -58, maxX: 58, minZ: -58, maxZ: 58 },
  tile: 1,
  rooms: [
    { id:'t_spawn', label:'T SPAWN', rect:[-12,37,24,16], y:0, wall:4.2, style:'spawn',
      gates:[['north',0,9],['west',45,8],['east',45,8]] },
    { id:'t_ramp', label:'T RAMP', rect:[-7,23,14,14], y:0, wall:3.9, style:'plaster', gates:[['south',0,9],['north',0,9]] },
    { id:'top_mid', label:'TOP MID', rect:[-10,12,20,11], y:0, wall:3.7, style:'plaster', gates:[['south',0,9],['north',0,9]] },
    { id:'mid', label:'MID', rect:[-10,-14,20,26], y:0, wall:4.5, style:'plaster', gates:[['south',0,9],['north',0,7],['west',-5,6],['east',-2,6]] },
    { id:'mid_doors', label:'MID DOORS', rect:[-9,-20,18,6], y:0, wall:4.4, style:'gate', gates:[['south',0,7],['north',0,7]] },
    { id:'ct_mid', label:'CT MID', rect:[-13,-36,26,16], y:-3.5, wall:4.2, style:'plaster', gates:[['south',0,7],['north',0,9],['east',-28,8],['west',-33.5,5]], stair:{axis:'z',from:-3.5,to:0,count:16} },
    { id:'ct_spawn', label:'CT SPAWN', rect:[-17,-53,34,17], y:-3.5, wall:4.6, style:'spawn', gates:[['south',0,9],['west',-44,8]] },

    { id:'outside_long', label:'OUTSIDE LONG', rect:[-38,16,26,34], y:0, wall:3.3, style:'yard', gates:[['east',44,8],['west',29,10]] },
    { id:'long_yard', label:'LONG YARD', rect:[-52,16,14,24], y:0, wall:4.0, style:'yard', gates:[['east',29,10],['north',-45,8]] },
    { id:'long_doors', label:'LONG DOORS', rect:[-52,7,14,9], y:0, wall:4.5, style:'gate', gates:[['south',-45,8],['north',-45,8]] },
    { id:'long', label:'LONG A', rect:[-52,-2,14,9], y:0, wall:4.1, style:'plaster', gates:[['south',-45,8],['north',-45,8]] },
    { id:'long_corner', label:'LONG CORNER', rect:[-49,-9,10,7], y:0, wall:3.8, style:'plaster', gates:[['south',-44,8],['north',-46,6]], stair:{axis:'z',from:-2.4,to:0,count:7} },
    { id:'pit', label:'PIT', rect:[-50,-16,6,7], y:-2.4, wall:3.5, style:'yard', gates:[['south',-47,6],['north',-47,6]] },
    { id:'a_ramp', label:'A RAMP', rect:[-50,-22,6,6], y:0, wall:3.4, style:'stairs', gates:[['south',-47,6],['north',-47,6]], stair:{axis:'z',from:0,to:-2.4,count:6} },
    { id:'a_site', label:'A SITE', rect:[-57,-45,15,23], y:0, wall:4.0, style:'site_a', gates:[['south',-47,6],['east',-26,7],['east',-33.5,5]] },
    { id:'ct_a', label:'CT A CONNECTOR', rect:[-42,-36,29,5], y:0, wall:3.5, style:'plaster', gates:[['west',-33.5,5],['east',-33.5,5]], stair:{axis:'x',from:0,to:-3.5,count:29} },

    { id:'cat_transition', label:'CATWALK RISE', rect:[-16,-9,6,9], y:0, wall:3.2, style:'stairs', gates:[['east',-5,6],['west',-5,6]], stair:{axis:'x',from:2.5,to:0,count:6} },
    { id:'catwalk', label:'CATWALK', rect:[-24,-9,8,9], y:2.5, wall:3.2, style:'plaster', gates:[['east',-5,6],['west',-7,6]] },
    { id:'cat_stairs', label:'SHORT STAIRS', rect:[-30,-15,6,12], y:2.5, wall:3.0, style:'stairs', gates:[['east',-7,6],['west',-9,6]], stair:{axis:'x',from:2.5,to:2.5,count:6} },
    { id:'short_ledge', label:'A SHORT', rect:[-36,-15,6,12], y:2.5, wall:3.5, style:'plaster', gates:[['east',-9,6],['west',-12,6]] },
    { id:'short_ramp', label:'SHORT DESCENT', rect:[-42,-30,6,21], y:0, wall:3.0, style:'stairs', gates:[['east',-12,7],['west',-26,7]], stair:{axis:'x',from:0,to:2.5,count:6} },

    { id:'outside_tunnels', label:'OUTSIDE TUNNELS', rect:[12,38,16,12], y:0, wall:3.2, style:'yard', gates:[['west',44,8],['north',20,6]] },
    { id:'upper_tunnel', label:'UPPER TUNNEL', rect:[18,14,10,24], y:0, wall:3.8, ceiling:3.25, style:'tunnel', gates:[['south',23,6],['north',25.5,5]] },
    { id:'b_entry', label:'B TUNNEL EXIT', rect:[23,-6,15,20], y:0, wall:4.1, ceiling:3.45, style:'tunnel', gates:[['south',25.5,5],['north',35.5,6]] },
    { id:'b_site', label:'B SITE', rect:[34,-29,22,23], y:0, wall:4.2, style:'site_b', gates:[['south',36,6],['west',-17,6]] },
    { id:'b_doors', label:'B DOORS', rect:[28,-23,6,12], y:0, wall:4.2, style:'gate', gates:[['west',-18,8],['east',-17,6]] },
    { id:'ct_b', label:'CT B CONNECTOR', rect:[13,-30,15,17], y:0, wall:3.8, style:'plaster', gates:[['west',-28,8],['east',-18,8]] },

    { id:'lower_stairs', label:'LOWER TUNNEL STAIRS', rect:[10,-5,6,6], y:0, wall:3.1, ceiling:3.0, style:'stairs', gates:[['west',-2,6],['east',-2,6]],
      stair:{axis:'x',from:0,to:-1.5,count:5} },
    { id:'lower_tunnel', label:'LOWER TUNNEL', rect:[16,-5,6,13], y:-1.5, wall:3.35, ceiling:3.0, style:'tunnel', gates:[['west',-2,6],['south',19,5]] },
    { id:'lower_rise', label:'LOWER TUNNEL RISE', rect:[17,8,5,6], y:-1.5, wall:3.1, ceiling:3.0, style:'stairs', gates:[['north',19.5,5],['south',20.5,5]], stair:{axis:'z',from:-1.5,to:0,count:6} },
  ],
  spawns: {
    T: [[-4,0,45],[-2,0,45],[0,0,45],[2,0,45],[4,0,45],[-3,0,48],[3,0,48]],
    CT: [[-5,-3.5,-45],[-3,-3.5,-45],[-1,-3.5,-45],[1,-3.5,-45],[3,-3.5,-45],[5,-3.5,-45],[-3,-3.5,-48],[3,-3.5,-48]],
  },
  sites: {
    A: { center:[-49.5,0,-33.5], bounds:{min:[-56,0,-42],max:[-44,2,-23]} },
    B: { center:[44,0,-18], bounds:{min:[36,0,-26],max:[52,2,-9]} },
  },
};

export const dust2Reference = {
  title: 'Dust II top-down callout layout',
  url: 'https://bloodycase.com/blog/cs2-dust-2-callouts-full-guide/',
  image: 'https://bloodycase.com/wp-content/uploads/2025/01/1.png',
  use: 'Independent spatial reference for the three lanes, bombsites, spawns and connectors; all dimensions and geometry in this project are newly authored.',
};

export const dust2ElevationReference = {
  title: 'Counter-Strike in the browser — authored Dust II A-site model',
  url: 'https://github.com/StarKnightt/counter-strike-in-browser',
  source: 'tools/build_map.py',
  license: 'MIT for project code and original geometry; third-party textures retain their own licenses',
  use: 'Elevation targets only: A site 0 m, A Short +2.5 m, Pit -2.4 m, CT area -3.5 m. Geometry and materials here remain independently authored.',
};
