// Offline authoring extension of the original MIT SUBLEVEL 07 assets.
// Units are metres. Gameplay, apertures and structural collision share this
// layout; none of this construction code is shipped to the browser.
export const sublevelTdm = {
  version: '3',
  bounds: { minX: -20.65, maxX: 20.65, minZ: -12.65, maxZ: 12.65 },
  shellOpenings: { x: [[-8.5, -5.7], [5.7, 8.5]], z: [[-10, -7], [7, 10]] },
  cabinetStartZ: -4.6,
  regions: [
    { name: 'west-access', rect: [-21, -13, -9, 9], label: 'A / ACCESS', color: 'pBlue' },
    { name: 'east-pump-room', rect: [13, 21, -9, 9], label: 'B / PUMP ROOM', color: 'pOrange' },
    { name: 'north-cable-gallery', rect: [-17, 17, -13, -9], label: '01 / CABLE GALLERY', color: 'pBlue' },
    { name: 'south-switchgear', rect: [-17, 17, 9, 13], label: '02 / SWITCHGEAR', color: 'pOrange' },
  ],
  anchors: { 'north-lane': [[0, 0, -11]], 'central-hall': [[0, 0, 2.5]], 'south-lane': [[0, 0, 11]] },
};

export function sublevelTdmGameplay() {
  // Each team has three slots facing each portal. Keep two more behind
  // the equipment island for safe respawns if both lanes are occupied.
  const rear = [[19.3, -6], [19.3, -2], [19.3, 2], [19.3, 6], [18.4, -7.6], [20.25, -7.95], [20.25, 7.95], [18.4, 7.6]];
  return {
    spawns: [-1, 1].flatMap(side => rear.map(([x, z]) => {
      // Aim through the middle of the opening. From cover, first follow
      // the edge of the cabinet to the turn, clear of the player's capsule.
      const reserve = Math.abs(z) < 5.1;
      const yaw = Math.atan2(side * (x - (reserve ? 18.1 : 13)), z - Math.sign(z) * 7.1);
      return { pos: [side * x, 0, z], yaw, team: side < 0 ? 0 : 1, ...(reserve && { role: 'reserve' }) };
    })),
    anchors: sublevelTdm.anchors,
  };
}

export function buildSublevelTdm(source) {
  const { scene, colliders, authoring: { Kit, materials: M, floorMaterial, sign } } = source;
  const roots = [];
  const add = (name, build) => {
    const kit = new Kit();
    const box = (min, max, material = M.wall, solid = true) => {
      kit.box(max[0] - min[0], max[1] - min[1], max[2] - min[2], (min[0] + max[0]) / 2,
        (min[1] + max[1]) / 2, (min[2] + max[2]) / 2, material, { r: 0 });
      if (solid) colliders.push([...min, ...max]);
    };
    build(kit, box);
    const root = kit.build(); root.name = name; scene.add(root); roots.push(root);
    return root;
  };
  const wall = (box, x0, z0, x1, z1) => box([x0, 0, z0], [x1, 4.8, z1]);
  // The union of the original hall, two bases and two galleries has a stepped
  // perimeter. Solid corners prevent the rectangular world bounds opening voids.
  add('tdm-perimeter', (_kit, box) => {
    wall(box, -17.4, -13.4, 17.4, -13);
    wall(box, -17.4, 13, 17.4, 13.4);
    for (const side of [-1, 1]) {
      const lo = side < 0 ? -21.4 : 21, hi = side < 0 ? -21 : 21.4;
      wall(box, lo, -9.4, hi, 9.4);
      for (const zSide of [-1, 1]) {
        // Corner fill is collision-only; its two exposed faces are the walls.
        const x0 = side < 0 ? -21.4 : 17, x1 = side < 0 ? -17 : 21.4;
        const cz0 = zSide < 0 ? -13.4 : 9, cz1 = zSide < 0 ? -9 : 13.4;
        colliders.push([x0, -1, cz0, x1, 6, cz1]);
        wall(box, x0, zSide < 0 ? -9.4 : 9, x1, zSide < 0 ? -9 : 9.4);
        wall(box, side < 0 ? -17.4 : 17, cz0, side < 0 ? -17 : 17.4, cz1);
      }
    }
  });

  for (const region of sublevelTdm.regions) {
    const [x0, x1, z0, z1] = region.rect, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const base = region.name.includes('room') || region.name.includes('access');
    add(region.name, (kit, box) => {
      box([x0, -.18, z0], [x1, 0, z1], floorMaterial);
      box([x0, 4.8, z0], [x1, 5.1, z1]);
      const accent = M[region.color];
      if (base) {
        // High, long equipment island: spawns are behind it, with two exits.
        const x = cx + (cx < 0 ? -.3 : .3);
        box([x - .6, 0, -5.1], [x + .6, 2.6, 5.1], M.pCab);
        for (let z = -4.5; z <= 4.5; z += 1.5) {
          for (const side of [-1, 1]) {
            kit.box(.035, 2.25, 1.35, x + side * .62, 1.3, z, accent, { r: 0 });
            kit.box(.04, .06, .35, x + side * .645, 1.7, z, M.ledG, { r: 0 });
          }
        }
        for (const z of [-7, 7]) {
          kit.box(3.5, .1, .32, cx, 4.5, z, M.pDark, { r: 0 });
          kit.box(3.2, .025, .25, cx, 4.43, z, M.tube, { r: 0 });
          kit.box(3.4, .015, .08, cx, .009, z, accent, { r: 0 });
        }
        // Back-wall colour bands give both bases a distinct landmark.
        kit.box(.025, .45, 16, cx < 0 ? x0 + .015 : x1 - .015, 1.1, 0, accent, { r: 0 });
      } else {
        const north = cz < 0;
        // Staggered 2.35 m cabinets provide cover along the gallery.
        // The gap beside every cabinet remains at least 2.45 m before capsule.
        for (const x of [-5, 5]) {
          const outer = (x < 0) === north;
          const z = outer ? (north ? z0 + .6 : z1 - .6) : (north ? z1 - .95 : z0 + .95);
          box([x - 1.1, 0, z - .5], [x + 1.1, 2.35, z + .5], M.pCab);
          kit.box(2.12, 2.14, .025, x, 1.2, z + (north ? .515 : -.515), accent, { r: 0 });
          kit.box(1.4, .04, .03, x, 1.7, z + (north ? .535 : -.535), M.ledA, { r: 0 });
        }
        for (const x of [-13, -7, 0, 7, 13]) {
          kit.box(2, .1, .3, x, 4.5, cz, M.pDark, { r: 0 });
          kit.box(1.8, .025, .23, x, 4.43, cz, M.tube, { r: 0 });
        }
        // Original red/blue pipe and cable materials, repeated at metre scale.
        kit.cyl(.1, .1, 33, 0, 3.9, north ? z0 + .4 : z1 - .4, north ? M.pPipe : M.pBlue,
          { rz: Math.PI / 2, seg: 10 });
        kit.box(33, .035, .4, 0, 4.3, north ? z0 + .5 : z1 - .5, M.steel, { r: 0 });
      }
    });
    const label = sign(3.5, .6, 768, 132, (ctx, w, h) => {
      ctx.fillStyle = '#cad5d2'; ctx.font = '700 66px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(region.label, w / 2, h / 2, w - 30);
    }, base ? (cx < 0 ? x0 + .008 : x1 - .008) : 0, 3, base ? 0 : (cz < 0 ? z0 + .008 : z1 - .008),
    base ? (cx < 0 ? Math.PI / 2 : -Math.PI / 2) : (cz < 0 ? 0 : Math.PI), { emissive: .6 });
    label.mesh.name = `${region.name}-sign`;
  }
  add('tdm-hall-cover', (kit, box) => {
    // Two opposed screens stop both base portals shooting across the hall.
    for (const z of [-6.5, 6.5]) box([-.65, 0, z - 1.6], [.65, 2.4, z + 1.6], M.pCab);
    // Central coolant equipment forces a choice around the original light shaft.
    box([-1.6, 0, -1.6], [1.6, 2.2, 1.6], M.pOlive);
    for (const side of [-1, 1]) {
      for (const x of [-.8, .8]) {
        kit.box(1.48, 1.8, .035, x, 1.18, side * 1.62, M.pOlive, { r: 0 });
        for (const y of [1.4, 1.55, 1.7, 1.85]) kit.box(1.1, .055, .04, x, y, side * 1.645, M.black, { r: 0 });
      }
      kit.box(3.18, .18, .035, 0, .16, side * 1.625, M.hazard, { r: 0 });
      kit.box(.04, .3, .04, side * 1.625, 1.2, 0, M.steel, { r: 0 });
    }
  });
  // Soft ambient support for actors in the extensions, no additional shadow
  // maps or point lights. The generic GLB adapter restores this scene metadata.
  scene.userData.ghHemisphere = { sky: [.35, .43, .53], ground: [.11, .09, .07], intensity: .65 };
  return roots;
}
