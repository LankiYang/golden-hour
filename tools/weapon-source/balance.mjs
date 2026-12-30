import { WEAPON_BY_ID } from "../../client/weapon-catalog.js";

// Shared input for the Go simulation and browser renderer. range is the
// damage falloff interval. reach, reload (seconds) and spread (radians)
// are authoritative simulation settings, never accepted from a client.
// Extended attachments are server-owned multipliers except for absolute mag
// and reserve counts. {} explicitly opts out of authoritative stat changes.
export const balance = {
  ar: {
    botDistance: 17, reach: 140, reload: 2.1, spread: 0,
    stats: {id:"ar",name:"KR-7 CARBINE",cls:"ASSAULT RIFLE",auto:true,rpm:700,dmg:[30,22],range:[22,48],head:1.68,mag:30,reserve:150,
      adsTime:.22,zoom:1.34,sprintOut:.18,hip:[1.5,5.2],ads:.05,pellets:1,
      recoil:{v:.98,h:.36,rec:6.7,climb:.5,first:1.25,punch:.52},
      kick:1.3,mobility:.98,adsMove:.95,casing:0,flash:1,shake:.11,impulse:7},
  },
  smg: {
    botDistance: 11, reach: 140, reload: 1.7, spread: 0,
    stats: {id:"smg",name:"VESPER 9",cls:"SUBMACHINE GUN",auto:true,rpm:780,dmg:[27,16],range:[13,34],head:1.45,mag:32,reserve:160,
      adsTime:.17,zoom:1.22,sprintOut:.12,hip:[1.1,4],ads:.09,pellets:1,
      recoil:{v:.76,h:.5,rec:8,climb:.46,first:1.15,punch:.42},
      kick:1,mobility:1.06,adsMove:1.12,casing:1,flash:.8,shake:.085,impulse:5},
  },
  shotgun: {
    botDistance: 6, reach: 45, reload: 2.4, spread: .045,
    stats: {id:"shotgun",name:"M12 BREACHER",cls:"SHOTGUN",auto:false,rpm:75,dmg:[22,7],range:[7,19],head:1.2,mag:6,reserve:30,
      adsTime:.24,zoom:1.14,sprintOut:.19,hip:[2.7,3.6],ads:2.1,pellets:8,
      recoil:{v:5.4,h:1.5,rec:4.5,climb:.35,first:1,punch:2.4},
      kick:3,mobility:.98,adsMove:1,casing:2,flash:1.5,shake:.42,impulse:6,pump:true},
  },
  pistol: {
    botDistance: 17, reach: 100, reload: 1.3, spread: 0,
    stats: {id:"pistol",name:"STRIX 9",cls:"PISTOL",auto:false,rpm:380,dmg:[36,22],range:[12,32],head:1.6,mag:15,reserve:75,
      adsTime:.13,zoom:1.16,sprintOut:.09,hip:[1.3,3.6],ads:.12,pellets:1,
      recoil:{v:2.1,h:.56,rec:8.2,climb:.28,first:1,punch:1},
      kick:1.8,mobility:1.08,adsMove:1.2,casing:1,flash:.8,shake:.13,impulse:6},
  },
  m200: {
    botDistance: 35, reach: 180, reload: 2.8, spread: 0,
    stats: {id:"m200",name:"M200 INTERVENTION",cls:"SNIPER RIFLE",auto:false,rpm:38,dmg:[110,100],range:[70,180],head:2.25,mag:5,reserve:25,
      adsTime:.42,zoom:3,sprintOut:.28,hip:[3.2,6.5],ads:.1,pellets:1,
      recoil:{v:5.8,h:1.4,rec:3.5,climb:.65,first:1.8,punch:3},
      kick:5.2,mobility:.78,adsMove:.62,casing:0,flash:1.1,shake:.5,impulse:9},
  },
  rpk: {
    botDistance: 18, reach: 140, reload: 3.2, spread: 0,
    stats: {id:"rpk",name:"RPK LIGHT MACHINE GUN",cls:"LIGHT MACHINE GUN",auto:true,rpm:600,dmg:[30,24],range:[26,54],head:1.5,mag:40,reserve:120,
      adsTime:.31,zoom:1.2,sprintOut:.25,hip:[2,5],ads:.1,pellets:1,
      recoil:{v:1.02,h:.4,rec:7,climb:.44,first:1.12,punch:.58},
      kick:1.32,mobility:.8,adsMove:.66,casing:1,flash:.8,shake:.13,impulse:6},
  },
  acr: {
    hipBloom: 2.1,
    attachments: {
      acrreflex: { adsTime: .96 }, acrholo: { adsTime: 1.03 }, acrprism: { adsTime: 1.12, adsMove: .92 },
      acrbrake: {}, acrquiet: { falloff: .92, adsTime: 1.04 },
      acrvgrip: { adsTime: 1.03 }, acrangled: { adsTime: .93 },
      acr45: { mag: 45, reserve: 180, reload: 1.15, adsTime: 1.05 }, acrfast: { reload: .78 },
      acrlight: { mobility: 1.05, adsMove: 1.06 },
    },
    botDistance: 22, reach: 145, reload: 2.2, spread: 0,
    stats: {id:"acr",name:"ACR 6.8",cls:"ASSAULT RIFLE",auto:true,rpm:680,dmg:[27,23],range:[28,56],head:1.55,mag:30,reserve:150,
      adsTime:.24,zoom:1.34,sprintOut:.19,hip:[1.4,4.8],ads:.04,pellets:1,
      recoil:{v:.68,h:.24,rec:8,climb:.32,first:1.06,punch:.38},
      kick:1,mobility:.93,adsMove:.85,casing:0,flash:.85,shake:.085,impulse:7},
  },
  vector: {
    hipBloom: 1.8,
    attachments: {
      vecreflex: { adsTime: .95 }, vecholo: { adsTime: 1.04 },
      veccomp: {}, vecquiet: { falloff: .90, adsTime: 1.04 },
      vecangled: { adsTime: .92 }, veclaser: { hip: .74 },
      vec40: { mag: 40, reserve: 200, reload: 1.18, adsTime: 1.06 }, vecfast: { reload: .76 },
      vecstock: { mobility: 1.06, adsMove: 1.08, adsTime: .90 },
    },
    botDistance: 9, reach: 140, reload: 1.85, spread: 0,
    stats: {id:"vector",name:"KRISS VECTOR .45",cls:"SUBMACHINE GUN",auto:true,rpm:1140,dmg:[21,12],range:[10,28],head:1.4,mag:25,reserve:150,
      adsTime:.16,zoom:1.22,sprintOut:.12,hip:[1,3.6],ads:.08,pellets:1,
      recoil:{v:.62,h:.56,rec:8.6,climb:.28,first:1.06,punch:.38},
      kick:.88,mobility:1.03,adsMove:.96,casing:0,flash:.75,shake:.075,impulse:5},
  },
  scar: {
    hipBloom: 2.6,
    attachments: {
      scarholo: { adsTime: 1.02 }, scarprism: { adsTime: 1.12, adsMove: .90 }, scarscope: { adsTime: 1.20, adsMove: .84 },
      scarbrake: { adsTime: 1.03 }, scarquiet: { falloff: .92, adsTime: 1.05 },
      scarvgrip: { adsTime: 1.04 }, scarbipod: { mobility: .97 },
      scar30: { mag: 30, reserve: 120, reload: 1.16, adsTime: 1.06 }, scarfast: { reload: .78 },
      scarlight: { mobility: 1.05, adsMove: 1.06, adsTime: .94 },
    },
    botDistance: 25, reach: 155, reload: 2.5, spread: 0,
    stats: {id:"scar",name:"FN SCAR-H",cls:"BATTLE RIFLE",auto:true,rpm:520,dmg:[36,27],range:[24,52],head:1.55,mag:20,reserve:100,
      adsTime:.27,zoom:1.36,sprintOut:.22,hip:[1.8,5.4],ads:.045,pellets:1,
      recoil:{v:1.45,h:.48,rec:6,climb:.6,first:1.28,punch:.82},
      kick:1.7,mobility:.86,adsMove:.74,casing:0,flash:1.05,shake:.155,impulse:8},
  },
  mk14: {
    hipBloom: 2.8,
    attachments: {
      mk14prism: { adsTime: .96, adsMove: .96 }, mk14scope: { adsTime: 1.16, adsMove: .84 },
      mk14brake: { adsTime: 1.03 }, mk14quiet: { falloff: .92, adsTime: 1.05 },
      mk14vgrip: { adsTime: .97 }, mk14light: { adsTime: .92, mobility: 1.06 },
      mk1430: { mag: 30, reserve: 120, reload: 1.16, adsTime: 1.06 }, mk14fast: { reload: .78 },
      mk14compact: { mobility: 1.05, adsMove: 1.07, adsTime: .93 },
    },
    botDistance: 30, reach: 175, reload: 2.6, spread: 0,
    stats: {id:"mk14",name:"MK 14 EBR",cls:"MARKSMAN RIFLE",auto:false,rpm:340,dmg:[46,37],range:[36,68],head:1.8,mag:20,reserve:100,
      adsTime:.29,zoom:1.42,sprintOut:.23,hip:[2.2,5.8],ads:.025,pellets:1,
      recoil:{v:1.65,h:.32,rec:7.8,climb:.4,first:1.12,punch:.84},
      kick:1.8,mobility:.83,adsMove:.7,casing:0,flash:1,shake:.17,impulse:8},
  },
};

// Preserve the original renderer's compact spelling and field order. A no-op
// rebuild must leave every baked geometry and AI fingerprint intact.
function literal(value) {
  if (typeof value === "number") return String(value).replace(/^0\./, ".");
  if (typeof value === "boolean") return value ? "!0" : "!1";
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(literal).join(",") + "]";
  return "{" + Object.entries(value).map(([key, v]) => key + ":" + literal(v)).join(",") + "}";
}

// The four native slots live inside the initial object. New slots are
// statements after it and must have an installer in the renderer.
export const rendererWeapons = Object.fromEntries(Object.entries(balance).map(([id, {stats}]) => [
  id, !WEAPON_BY_ID[id]?.model?.shell ? id + ":" + literal(stats) : "Ya." + id + "=" + literal(stats) + ";",
]));

// Bot profiles are exported from the running renderer, then checked against
// the authored weapon data. Both directions use the same simulation fields.
export function botWeaponStats(stats) {
  return Object.fromEntries(["id", "auto", "rpm", "dmg", "range", "head", "mag", "pellets", "hip"]
    .map(key => [key, stats[key]]));
}
