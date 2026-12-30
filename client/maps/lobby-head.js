// The field kit's rigid head includes a balaclava and folded optics. The lobby
// uses its own face and fitted shell, on the same head joint as the field rig.
const rubber = 0x212221, carbon = 0x343433, steel = 0x515351;
const tan = 0x807260, webbing = 0x5c5548;
const bell = t => Math.exp(-t * t);
const saturate = t => Math.min(1, Math.max(0, t));

// Millimetres in the operator bind pose. Each profile runs from the underside
// upwards and wraps from the back around the face, with a shared seam.
export function addHead({ T, pad, cord, add, streams, surface }) {
  // Each cross-section specifies the jaw/cheek width, facial plane and back
  // of skull. The front is sampled more densely for lip and nose contours.
  const sections = [
    [1579, 6, -88, -68], [1582, 32, -106, -21], [1588, 46, -113, 8],
    [1595, 55, -116, 29], [1602, 61, -114, 46], [1607, 65, -112, 53],
    [1611, 66, -114, 57], [1614, 67, -116, 60], [1617, 68, -115, 63],
    [1619, 68, -113, 65], [1621, 68, -116, 66], [1624, 68, -117, 67],
    [1628, 69, -116, 70], [1635, 70, -116, 75], [1640, 71, -116, 78],
    [1643, 72, -117, 80], [1647, 73, -118, 82], [1652, 74, -118, 84],
    [1657, 75, -119, 86], [1666, 76, -119, 88], [1673, 77, -117, 90],
    [1685, 78, -113, 92], [1699, 80, -120, 93], [1721, 82, -116, 92],
    [1750, 77, -105, 84],
  ];
  const start = streams.color.length;
  const tint = [];
  surface(sections, 60, true, ([y, width, front, back], u) => {
    const t = 2 * u - 1, a = Math.PI * (.39 * t + .61 * t ** 3);
    const x = width * Math.sin(a), d = Math.abs(x);
    const facing = Math.cos(a);
    let z = (front + back) * .5 - (back - front) * .5 * Math.sign(facing) * Math.abs(facing) ** .61;
    const mouth = 1619 - .65 * (d / 25) ** 2 + x * .045;
    const lips = bell((y - mouth) / (6.6 - 1.3 * bell(x / 4))) * bell((x / 26) ** 2);
    const crease = bell((y - mouth) / 1.7) * bell((x / 27) ** 3);
    const nostril = bell((d-10)/4.4) * bell((y-1643)/2.7);
    const cheek = bell((d-42)/19) * bell((y-1660)/18);
    if (facing > 0) {
      // Blend the lip profile into the uninterrupted side of the cheek.
      z -= (front + 116) * facing * (1-bell(x/17)) * bell(((y-1618)/17)**4);
      const bridge = 13 * bell((y-1673)/27) * bell(x/9);
      const tip = 20 * bell((y-1651)/10) * bell(x/12);
      const ala = 9 * bell((d-12)/6) * bell((y-1648)/6);
      const chin = 5 * bell(x/24) * bell((y-1596)/10);
      z -= bridge + tip + ala + 6*cheek + chin + 4*lips - 2*crease;
      z += 1.75 * bell((d-23+(y-1636)*.45)/6) * bell((y-1635)/19);
      z += 1.6 * bell(x/3) * bell((y-1634)/7);
      z += 3 * bell((d-47)/18) * bell((y-1622)/17);
    }
    const beard = saturate((1623 + d*.61 - y) / 22 + .64*bell((y-1630)/7));
    const stubble = beard * (.73 + .036*Math.sin(13*x + 7*y));
    const occlusion = (1 - .63 * bell((y-1679)/18)) * (1 - .29 * bell((y-1641)/4)*bell(x/15));
    const shade = .07 + .93 * saturate((facing-.08)/.49);
    const tone = shade * occlusion * (1 - .80*crease - .92*nostril) * (1 - stubble*(1-.43*lips));
    tint.push(tone, tone*(1-.34*lips-.08*cheek+.12*stubble), tone*(1-.11*lips+.32*stubble));
    return [x, y, z];
  }, 0xc08e76, 0, {roughness: .72, metalness: 0, normalScale:.15},
  {bottom: true, center: [0,1578,-78]});
  tint.push(.13,.13,.13);
  for (let i=0; i<tint.length; i++) streams.color[start+i] *= tint[i];

  // Wraparound amber shooting glasses. The bridge follows the
  // nose, the temples return sharply toward the retention straps.
  function shield(rim) {
    const w = rim ? 83 : 78;
    const first = streams.aux.length / 4;
    const transmission = [];
    const rows = rim ? [0,.5,1] : [0,.16,.39,.49,.57,.67,.83,1];
    surface(rows, 36, false, (v, u) => {
      const t = u*2-1, k = Math.abs(t);
      const base = 1669 + 16*bell(t/.15) + 15*k**4;
      const top = 1704 - 2*k**2;
      const y = base + (top-base)*v + (rim ? 4*(2*v-1) : 0);
      if (!rim) {
        // The recessed brow darkens the upper glass. Keep a visible glint
        // over the eye line, without a transparent draw for the lens.
        const eye = bell((k-.45)/.24) * bell((y-1685)/5);
        const iris = bell((k-.45)/.094) * bell((y-1685)/6);
        const brow = bell((k-.46)/.31) * bell((y-1693-6*k)/4);
        const lid = bell((k-.45)/.24) * bell((y-1687)/2.2);
        transmission.push(saturate(.70 + .08*Math.sin(t*9) + .17*eye - .55*iris - .44*brow - .31*lid));
      }
      return [w*t, y, -138 + 53*(w*t/83)**2 - 12*v*(1-v) + (rim ? 1 : -3)];
    }, rim ? rubber : 0x943411, 0,
    rim ? {roughness:.58} : {roughness:.23, metalness:.27, lens:true, normalScale:0});
    transmission.forEach((value, i) => {
      const n = first + i;
      streams.aux[4*n] = 1.04 + .94*value;
      for (let c = 0; c < 3; ++c) streams.color[3*n+c] *= value;
    });
  }
  shield(true);
  shield(false);

  // Fabric-covered high-cut helmet. Lift the shell over the earpieces
  // while keeping a low brim at the brow and a longer skirt at the back.
  function dome([height, rx, rz], u) {
    const a = (u-.5) * 2 * Math.PI;
    const x = Math.sin(a), front = Math.cos(a);
    const skirt = 16*x**4 - 24*Math.max(0,-front);
    return [rx*x, height + skirt*saturate((1790-height)/62), -9 - rz*front];
  }
  // Padded liner remains visible under the rim and over the earpieces.
  surface([[1685,77,104],[1702,87,123],[1710,96,128],[1726,102,135]], 20, true, dome, rubber);
  surface([[1704,86,115],[1708,109,141],[1714,111,142],[1719,110,141]], 32, true, dome, carbon);
  surface([[1718,110,141],[1723,110,141],[1728,109,139],[1750,104,132],
    [1776,94,120],[1799,77,99],[1815,52,68],[1825,26,34]],
  32, true, dome, tan, .74, undefined, {center: [0,1828,-9]});
  surface([[1717,111,142],[1720,111,142],[1724,110,141]], 32, true, dome, webbing, .33);

  // NV mount, raised lip, latch and fasteners.
  pad(0,1750,-143,56,60,14,webbing,6,0,0,.36);
  pad(0,1752,-150,43,46,12,carbon,5,0,0,.36);
  add(new T.BoxGeometry(28,27,4).rotateX(.36).translate(0,1754,-156),rubber);
  add(new T.BoxGeometry(24,6,5).rotateX(.36).translate(0,1751,-159),steel);
  pad(0,1732,-163,46,8,6,steel,2,0,0,.36);

  for (const s of [-1,1]) {
    for (const y of [1733,1771])
      add(new T.CylinderGeometry(3.3,3.3,4,7).rotateX(1.57)
        .translate(23*s,y,y===1733?-156:-143),steel);
    cord([[25*s,1739,-149],[58*s,1739,-128],[90*s,1734,-84],[110*s,1746,-30]],2.5,rubber);
    cord([[34*s,1725,-142],[37*s,1771,-122],[42*s,1806,-78],[44*s,1819,-10],[38*s,1799,80]],2.4,webbing);
    pad(70*s,1769,-96,46,31,9,webbing,4,-s*.21,-s*.81,.48,.38);
    pad(74*s,1772,-99,36,17,6,carbon,2,-s*.21,-s*.81,.48);
    add(new T.BoxGeometry(25,6,5).rotateX(.48).rotateY(-s*.81).rotateZ(-s*.21)
      .translate(75*s,1773,-101),tan);
    pad(105*s,1744,-4,14,21,119,carbon,6);
    for (const y of [1759,1778]) {
      const x = y === 1759 ? 91 : 84;
      add(new T.CylinderGeometry(5,5,4,7).rotateX(Math.PI/2).rotateY(-s*.99)
        .translate(x*s,y,-71),carbon);
    }
    pad(111*s,1744,-4,9,12,92,tan,4);

    // Temple, retaining webbing, chin strap and boom headset.
    pad(81*s,1687,-55,9,17,89,rubber,4,0,-s*.08);
    add(new T.BoxGeometry(7,9,46).rotateY(-s*.08).translate(84*s,1688,-67),steel);
    add(new T.BoxGeometry(8,12,18).rotateY(-s*.18).translate(89*s,1687,-84),carbon);
    add(new T.CylinderGeometry(3.4,3.4,3.5,7).rotateZ(Math.PI/2).translate(92*s,1688,-85),steel);
    cord([[87*s,1722,-57],[77*s,1654,-61],[63*s,1606,-66],[36*s,1587,-74],[0,1582,-83]],6,carbon);
    cord([[79*s,1681,-6],[73*s,1642,-26],[63*s,1609,-60]],5,webbing);
    pad(68*s,1618,-64,13,21,18,steel,3,-s*.29,0,-.2);
    for (const [x,r,w,paint] of [[84,44,19,rubber],[100,41,21,webbing],[113,34,11,carbon]]) {
      add(new T.CylinderGeometry(r,r,w,12).rotateZ(Math.PI/2)
        .scale(1,1.13,.91).translate(x*s,1663,-5),paint);
    }
    pad(120*s,1663,-7,11,43,36,webbing,5);
    for (const y of [1646,1678])
      add(new T.CylinderGeometry(4,4,5,8).rotateZ(Math.PI/2).translate(126*s,y,-16),carbon);
    for (const z of [-25,15])
      add(new T.CylinderGeometry(5,5,6,8).rotateZ(Math.PI/2).translate(119*s,1665,z),steel);
    cord([[106*s,1746,21],[121*s,1713,26],[125*s,1684,14],[122*s,1658,9]],3,steel);
  }
  cord([[102,1657,-33],[108,1628,-81],[86,1611,-120],[42,1616,-143]],3.5,rubber);
  pad(40,1616,-143,34,18,19,carbon,9,-.12,-.23);
  pad(44,1617,-142,5,20,20,rubber,2,-.12,-.23);
}
