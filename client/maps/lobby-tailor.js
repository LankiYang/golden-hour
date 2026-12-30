// Tailor the lobby copy of the bind mesh. All distances below are in metres.
// Compression ridges straddle a softer trough. Offset their axes independently
// so that folds converge at the inside elbow, kneecap or boot instead of
// repeating regularly around the limb.
const bell = (d, w) => Math.exp(-((d / w) ** 2));
const fold = (d, width) => bell(d, width) - .84 * bell(d - 1.3 * width, .78 * width);
function ramp(a, b, v) {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t*t*(3-2*t);
}

// Rebuild smooth normals on cloth alone. Keep the authored bevel normals on
// the plate carrier, gloves, facial features and hardware, even on a seam.
function recutNormals(geo, cut, T) {
  const {position, normal} = geo.attributes;
  const index = geo.index.array;
  const a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3();
  for (let i = 0; i < cut.length; i++) if (cut[i]) normal.setXYZ(i, 0, 0, 0);
  for (let i = 0; i < index.length; i += 3) {
    const u = index[i], v = index[i+1], w = index[i+2];
    if (!cut[u] && !cut[v] && !cut[w]) continue;
    a.fromBufferAttribute(position, u);
    b.fromBufferAttribute(position, v).sub(a);
    c.fromBufferAttribute(position, w).sub(a);
    b.cross(c);
    for (let j = i; j < i+3; ++j) {
      const k = index[j];
      if (cut[k]) normal.setXYZ(k, normal.getX(k)+b.x, normal.getY(k)+b.y, normal.getZ(k)+b.z);
    }
  }
  for (let i = 0; i < cut.length; i++) if (cut[i]) {
    a.fromBufferAttribute(normal, i).normalize();
    normal.setXYZ(i, a.x, a.y, a.z);
  }
}

// The field gloves split vertices at every panel edge. On the display
// gloves the same suede continues over the bent fingers. Keep the edge
// binding and tiny folds at the wrist where the elastic actually gathers.
function suede(a, i, frame, local, left) {
  const {color, aux, aux2, uv, skinWeight, position, normal} = a;
  // Glove UVs carry the original palm-axis coordinate at 2 repeats/metre.
  const across = uv.getX(i)*.5, along = uv.getY(i)*.5;
  const cuff = 1-skinWeight.getY(i);
  const ridge = Math.sin(across*107 + along*167) + .42*Math.sin(across*162 - along*282);
  const wrist = (1 - ramp(-.068,-.012,along))*ridge;
  const shade = 1 + .048*ridge + .077*wrist;
  const trim = bell(along+.1,.0024);
  const elastic = 1.38*bell(along+.078,.006) + bell(along+.11,.006);
  let base = (.114 - .039*cuff - .035*elastic + .066*trim)*shade;
  if (frame) {
    local.fromBufferAttribute(position, i).applyMatrix4(frame);
    // The support palm rolls inward in the native glove loft. Follow that
    // roll along the local Z-axis to lower the protruding knuckle pads.
    const roll = left ? .73*.78 : 0;
    const dy = -Math.sin(roll), dz = Math.cos(roll);
    const depth = (local.z-.022)*dz + (local.y-.027)*dy + .022;
    const back = ramp(-.012,-.022,depth) * ramp(-.044,-.006,along);
    if (back > 0) {
      // Dampen abrupt changes of slope across the stitched finger pads.
      const nx = frame.elements[1]*dy + frame.elements[2]*dz;
      const ny = frame.elements[5]*dy + frame.elements[6]*dz;
      const nz = frame.elements[9]*dy + frame.elements[10]*dz;
      const press = .0078 * back * ramp(-.01,.026,along);
      local.fromBufferAttribute(position,i);
      position.setXYZ(i,local.x+press*nx,local.y+press*ny,local.z+press*nz);
      local.fromBufferAttribute(normal,i);
      const soften = .8*back;
      local.set(local.x-soften*nx,local.y-soften*ny,local.z-soften*nz).normalize();
      normal.setXYZ(i,local.x,local.y,local.z);
      base *= 1 + .10 * back;
    }
  }
  color.setXYZ(i,base,base*.738,base*.424);
  aux.setXYZW(i,0,.85,.018,.86 - .18*cuff + .039*ridge);
  aux2.setXYZ(i,.36,.11,.17);
  uv.setXY(i, across*6.4,along*6.4);
}

export function tailorUniform(geo, sourceCount, T, skeleton) {
  const {position, color, aux, aux2, skinIndex, uv} = geo.attributes;
  const cut = new Uint8Array(sourceCount);
  const tan = new T.Color(0x98654e), lining = new T.Color(0x9a9489);
  const inv = Math.SQRT1_2;
  const local = new T.Vector3();
  for (let i = 0; i < sourceCount; ++i) {
    const bone = skinIndex.getX(i), next = skinIndex.getY(i);
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    const side = x < 0 ? -1 : 1, ax = Math.abs(x);
    const cloth = aux2.getY(i) > .90;
    let light = 1;
    if ((bone === 10 || bone === 17) && next === bone + 1) {
      suede(geo.attributes, i, skeleton?.boneInverses?.[next], local, next === 11);
    }
    if (bone === 18 || next === 18) {
      // Fold the firing fingers towards the grip, leaving the wrist and
      // cuff in their original frame. The packed mesh blends at the palm.
      const frame = skeleton?.boneInverses?.[18];
      if (!frame) continue;
      local.fromBufferAttribute(position,i).applyMatrix4(frame);
      const curl = ramp(.002,.065,local.y);
      const reach = -.021 * curl;
      const close = (.016-local.z) * .23 * curl;
      const e = frame.elements;
      local.fromBufferAttribute(position,i);
      position.setXYZ(i, local.x + e[1]*reach + e[2]*close,
        local.y + e[5]*reach + e[6]*close, local.z + e[9]*reach + e[10]*close);
    } else if ((bone >= 5 && bone <= 9 || bone >= 12 && bone <= 16) && next === bone + 1) {
      // Sleeve centre line in the source A-pose descends at 45 degrees.
      const along = (ax-y+1.373)*inv;
      const radial = (ax+y-1.673)*inv;
      const angle = Math.atan2(z, radial);
      const slant = .0028*Math.sin(2*angle+side) + .0018*Math.cos(3*angle);
      const cuff = along + slant;
      // Let the insignia and elbow guards ride over the fabric, carrying its
      // overall contour but none of the localized folds.
      // Main sleeve UVs run from the shoulder along the arm. Other panels
      // (pocket, badge) restart their own coordinates halfway down it.
      const patch = (bone === 6 || bone === 13) && along > uv.getY(i);
      if (!cloth && (bone === 7 || bone === 8 || bone === 14 || bone === 15)) {
        color.setXYZ(i,.081,.069,.046);
        aux2.setXYZ(i,.42,.48,0);
        position.setXYZ(i,x+side*radial*.09,y+radial*.09,z*1.09);
        continue;
      }
      let gain = 1.06 + .14*bell(along-.122,.088) + .057*bell(along-.32,.105);
      let offset = 0;
      if (along < .406) {
        const bend = along + .39*radial - .23*z + .008*side;
        const wrinkle = .006*fold(bend-.23,.02)
          + .009*fold(bend-.296,.016)
          + .006*fold(along-.343-.26*radial-.21*z,.014)
          + .006*fold(along-.167+.41*z,.023);
        gain += wrinkle/.071;
        light += wrinkle*25;
        if (patch) {
          gain = 1.135;
          light = .84;
        }
      } else if (along < .461) {
        // Turn the cuff back over the bunched sleeve. The lining catches
        // more light and shows very little of the outside camouflage.
        gain = 1.22 + .052*bell(cuff-.45,.016) - .075*bell(cuff-.43,.007);
        offset = slant - .004;
        color.setXYZ(i,lining.r,lining.g,lining.b);
        aux2.setXYZ(i,.44,.15,0);
        light = .91 - .55*bell(cuff-.415,.006) - .39*bell(cuff-.432,.007);
      } else {
        gain = .97 + .08*bell(along-.485,.045);
        // Tuck the first row back under the roll, keeping the outer lip crisp.
        offset = (-.015 + slant)*bell(along-.471,.018);
        color.setXYZ(i,tan.r,tan.g,tan.b);
        aux2.setXYZ(i,.085,0,0);
        aux.setY(i,.66);
        light = .45 + .46*ramp(.472,.489,along) - .28*ramp(.53,.575,along);
      }
      // Round the sleeve over the shoulder, flowing into the yoke.
      offset += .045 * (1-ramp(.015,.155,along));
      const spread = (gain-1)*radial;
      position.setXYZ(i,x+side*(spread+offset)*inv,y+(spread-offset)*inv,z*gain);
      if (!cloth || patch) continue; // rigid sleeve insignia travel with the wider cut
      cut[i] = 1;
    } else if (cloth && (bone >= 19 && bone <= 22 || bone >= 26 && bone <= 29 ||
                        bone === 0 && (next === 19 || next === 26))) {
      // The pant leg has continuous fabric coordinates measured down from
      // the waist, while the original side pouches have independent islands.
      if ((bone === 20 || bone === 27) && y + uv.getY(i) < 1) continue;
      const u = ax - .095;
      const a = Math.atan2(z, u);
      const front = ramp(.03, -.06, z);
      const thigh = bell(y-.726,.155);
      const calf = bell(y-.34,.094);
      const gather = y + .016*Math.sin(a*2+side) + .013*side;
      const wrinkle =
        .009*fold(y-.811+.55*u+.18*z,.026)
        + .012*fold(y-.72-.31*u+.13*z-.013*side,.019)
        + .012*fold(y-.65+.22*u-.25*z,.019)
        + .009*fold(gather-.601,.014)
        + .006*fold(y-.408-.31*u,.014)
        + .009*fold(y-.334+.58*u+.17*z,.021)
        + .010*fold(gather-.268,.017)
        + .008*fold(gather-.222,.013);
      const blousing = .081*bell(y-.211,.041);
      // Fold along the boot rim. Leave room at the knee for the hard shell.
      const freedom = 1 - ramp(.064,.095,u);
      const pocket = ramp(.64,.68,y) * ramp(.81,.77,y) * ramp(-.02,.04,u) * front;
      const gain = (.098*thigh + .045*calf + blousing + wrinkle*(.39+.61*freedom)/.096)*(1-pocket);
      const clearance = 1-front*bell(y-.512,.083);
      const rise = ramp(.167,.205,y)*ramp(.95,.855,y);
      // Add fullness along the inseam, then roll the cuff onto the instep.
      const inseam = ramp(.012,-.071,u)*bell(y-.806,.068);
      const hem = ramp(.37,.175,y)*(.061 + .009*Math.sin(a+side));
      const seat = (.055*ramp(.74,.91,y) - .18*ramp(.949,1.02,y))*ramp(.04,.09,u);
      // Carry the inseam up to the waistband, with a shallow overlapping
      // fly and tension folds fanning out across both legs.
      const fly = ramp(.046,-.070,u)*ramp(.78,.895,y);
      const crease = .005*fold(y-.942-.36*u,.016) + .005*fold(y-.891+.25*u,.018);
      const stretch = .23*inseam + .28*fly + .074*ramp(.944,1.03,y);
      const depth = z*(1+gain*rise*clearance*freedom-.052*pocket + stretch*front);
      position.setXYZ(i, x+side*(u*(gain*rise*freedom + .13*inseam + seat) - .047*fly), y-hem,
        depth - front*(crease + .016*fly*fly));
      light += 24*wrinkle + 19*crease - .21*pocket - .20*bell(y-.178,.018) - .1*bell(y-.45,.018);
      cut[i] = 1;
    } else if (cloth && bone === 0 && next === 1) {
      // Tuck the pelvis inside the legs so the two panels meet at the fly.
      position.setZ(i, z*(1-.54*ramp(1.044,.958,y)*ramp(0,-.045,z)));
      cut[i] = 1;
    } else if (bone === 1 && next === 2) {
      // Fill the upper chest just under the edge of the carrier and armholes.
      position.setX(i,x*(1+.068*ramp(1.16,1.44,y)));
      cut[i] = 1;
    }
    if (light !== 1) color.setXYZ(i,color.getX(i)*light,color.getY(i)*light,color.getZ(i)*light);
  }
  recutNormals(geo, cut, T);
}
