import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { decodeOperators } from '../client/startup-geometry.js';
import { parseStartupPackHeader } from '../client/startup-pack.js';

export const marker = '/* golden-hour-weapon-balance-v1 */';

// Unified 10-weapon balance pass (client Training/Gunsmith === Go authoritative server).
// Every weapon owns a clear range & handling niche:
//   0–9m:   M12 Breacher (1-shot pump)
//   0–12m:  KRISS Vector .45 (211ms 5-shot @1140 RPM, steep dropoff past 14m, 25-rd mag)
//   0–18m:  Vesper 9 (231ms 4-shot @780 RPM, 32-rd mag, fastest SMG mobility & reload)
//   12–35m: KR-7 Carbine (257ms 4-shot @700 RPM, 1HS+2Body 171ms close-mid snap)
//   15–33m: FN SCAR-H (231ms 3-shot @520 RPM, heavy kick, 20-rd mag, 270ms ADS)
//   20–50m: ACR 6.8 (265ms 4-shot laser out to 42m @680 RPM, lowest rifle recoil)
//   20–55m: RPK LMG (300ms 4-shot out to 45m @600 RPM, 40/75-rd sustained suppression)
//   25–80m: Mk 14 EBR (353ms 3-body / 176ms 1HS+1Body across all ranges @340 RPM, never 1-taps full HP)
//   Long:   M200 Intervention (0ms 1-shot chest/head at any distance, 420ms ADS, 38 RPM)
//   Backup: Strix 9 (316ms 3-shot @380 RPM, 130ms ADS, 90ms sprintOut, 1.3s reload)
export const BALANCED_WEAPONS = {
  ar: 'ar:{id:"ar",name:"KR-7 CARBINE",cls:"ASSAULT RIFLE",auto:!0,rpm:700,dmg:[30,22],range:[22,48],head:1.68,mag:30,reserve:150,adsTime:.22,zoom:1.34,sprintOut:.18,hip:[1.5,5.2],ads:.05,pellets:1,recoil:{v:.98,h:.36,rec:6.7,climb:.5,first:1.25,punch:.52},kick:1.3,mobility:.98,adsMove:.95,casing:0,flash:1,shake:.11,impulse:7}',
  smg: 'smg:{id:"smg",name:"VESPER 9",cls:"SUBMACHINE GUN",auto:!0,rpm:780,dmg:[27,16],range:[13,34],head:1.45,mag:32,reserve:160,adsTime:.17,zoom:1.22,sprintOut:.12,hip:[1.1,4],ads:.09,pellets:1,recoil:{v:.76,h:.5,rec:8,climb:.46,first:1.15,punch:.42},kick:1,mobility:1.06,adsMove:1.12,casing:1,flash:.8,shake:.085,impulse:5}',
  shotgun: 'shotgun:{id:"shotgun",name:"M12 BREACHER",cls:"SHOTGUN",auto:!1,rpm:75,dmg:[22,7],range:[7,19],head:1.2,mag:6,reserve:30,adsTime:.24,zoom:1.14,sprintOut:.19,hip:[2.7,3.6],ads:2.1,pellets:8,recoil:{v:5.4,h:1.5,rec:4.5,climb:.35,first:1,punch:2.4},kick:3,mobility:.98,adsMove:1,casing:2,flash:1.5,shake:.42,impulse:6,pump:!0}',
  pistol: 'pistol:{id:"pistol",name:"STRIX 9",cls:"PISTOL",auto:!1,rpm:380,dmg:[36,22],range:[12,32],head:1.6,mag:15,reserve:75,adsTime:.13,zoom:1.16,sprintOut:.09,hip:[1.3,3.6],ads:.12,pellets:1,recoil:{v:2.1,h:.56,rec:8.2,climb:.28,first:1,punch:1},kick:1.8,mobility:1.08,adsMove:1.2,casing:1,flash:.8,shake:.13,impulse:6}',
  m200: 'Ya.m200={id:"m200",name:"M200 INTERVENTION",cls:"SNIPER RIFLE",auto:!1,rpm:38,dmg:[110,100],range:[70,180],head:2.25,mag:5,reserve:25,adsTime:.42,zoom:3,sprintOut:.28,hip:[3.2,6.5],ads:.1,pellets:1,recoil:{v:5.8,h:1.4,rec:3.5,climb:.65,first:1.8,punch:3},kick:5.2,mobility:.78,adsMove:.62,casing:0,flash:1.1,shake:.5,impulse:9};',
  rpk: 'Ya.rpk={id:"rpk",name:"RPK LIGHT MACHINE GUN",cls:"LIGHT MACHINE GUN",auto:!0,rpm:600,dmg:[30,24],range:[26,54],head:1.5,mag:40,reserve:120,adsTime:.31,zoom:1.2,sprintOut:.25,hip:[2,5],ads:.1,pellets:1,recoil:{v:1.02,h:.4,rec:7,climb:.44,first:1.12,punch:.58},kick:1.32,mobility:.8,adsMove:.66,casing:1,flash:.8,shake:.13,impulse:6};',
  acr: 'Ya.acr={id:"acr",name:"ACR 6.8",cls:"ASSAULT RIFLE",auto:!0,rpm:680,dmg:[27,23],range:[28,56],head:1.55,mag:30,reserve:150,adsTime:.24,zoom:1.34,sprintOut:.19,hip:[1.4,4.8],ads:.04,pellets:1,recoil:{v:.68,h:.24,rec:8,climb:.32,first:1.06,punch:.38},kick:1,mobility:.93,adsMove:.85,casing:0,flash:.85,shake:.085,impulse:7};',
  vector: 'Ya.vector={id:"vector",name:"KRISS VECTOR .45",cls:"SUBMACHINE GUN",auto:!0,rpm:1140,dmg:[21,12],range:[10,28],head:1.4,mag:25,reserve:150,adsTime:.16,zoom:1.22,sprintOut:.12,hip:[1,3.6],ads:.08,pellets:1,recoil:{v:.62,h:.56,rec:8.6,climb:.28,first:1.06,punch:.38},kick:.88,mobility:1.03,adsMove:.96,casing:0,flash:.75,shake:.075,impulse:5};',
  scar: 'Ya.scar={id:"scar",name:"FN SCAR-H",cls:"BATTLE RIFLE",auto:!0,rpm:520,dmg:[36,27],range:[24,52],head:1.55,mag:20,reserve:100,adsTime:.27,zoom:1.36,sprintOut:.22,hip:[1.8,5.4],ads:.045,pellets:1,recoil:{v:1.45,h:.48,rec:6,climb:.6,first:1.28,punch:.82},kick:1.7,mobility:.86,adsMove:.74,casing:0,flash:1.05,shake:.155,impulse:8};',
  mk14: 'Ya.mk14={id:"mk14",name:"MK 14 EBR",cls:"MARKSMAN RIFLE",auto:!1,rpm:340,dmg:[46,37],range:[36,68],head:1.8,mag:20,reserve:100,adsTime:.29,zoom:1.42,sprintOut:.23,hip:[2.2,5.8],ads:.025,pellets:1,recoil:{v:1.65,h:.32,rec:7.8,climb:.4,first:1.12,punch:.84},kick:1.8,mobility:.83,adsMove:.7,casing:0,flash:1,shake:.17,impulse:8};',
};

const replaceOnce = (source, before, after) => {
  const matches = [...source.matchAll(before)];
  if (matches.length !== 1) throw Error(`Expected 1 match (${matches.length}) for ${before}`);
  return source.replace(before, after);
};

export function adaptWeaponBalance(source) {
  if (source.includes(marker)) return source;

  const baseBlock = `Ya={${BALANCED_WEAPONS.ar},${BALANCED_WEAPONS.smg},${BALANCED_WEAPONS.shotgun},${BALANCED_WEAPONS.pistol}};`;
  source = replaceOnce(
    source,
    /Ya=\{ar:\{id:"ar"[\s\S]*?pistol:\{id:"pistol"[\s\S]*?\}\};/g,
    baseBlock
  );
  for (const id of ['m200', 'rpk', 'acr', 'vector', 'scar', 'mk14']) {
    source = replaceOnce(
      source,
      new RegExp(`Ya\\.${id}=\\{id:"${id}"[\\s\\S]*?\\};`, 'g'),
      BALANCED_WEAPONS[id]
    );
  }

  // Slightly tighten RPK recoil feel & reinforce SCAR-H heavy 7.62 kick to match stat bars 1:1
  source = replaceOnce(
    source,
    /hR\.rpk=\{\.\.\.hR\.ar,pat:\[\[\.42,0\][\s\S]*?\};/g,
    'hR.rpk={...hR.ar,pat:[[.38,0],[.29,.03],[.26,.05],[.23,.06],[.2,.04],[.18,.01],[.17,-.03],[.16,-.05],[.15,-.04],[.14,0],[.14,.03],[.14,.05],[.13,.02],[.13,-.03],[.13,-.05],[.13,-.03],[.14,.02],[.14,.04]],loop:8,rec:[.11,12],idx:[.16,14.5],hip:1.06};'
  );
  source = replaceOnce(
    source,
    /hR\.scar=\{\.\.\.hR\.ar,pat:\[\[\.62,0\][\s\S]*?\};/g,
    'hR.scar={...hR.ar,pat:[[.66,0],[.54,.05],[.48,.09],[.44,.1],[.4,.07],[.38,-.03],[.36,-.09],[.34,-.1],[.32,-.04],[.3,.04],[.3,.09],[.29,.03],[.28,-.06],[.28,-.09]],loop:6,rec:[.135,10],idx:[.185,11.5],hip:1.16};'
  );

  const prefix = source.match(/^(?:\/\* golden-hour-[^*]+\*\/\n)+/);
  return prefix ? prefix[0] + marker + '\n' + source.slice(prefix[0].length) : marker + '\n' + source;
}

function rekeyBinaryHeader(buf, isGHSP, oldSource, newSource) {
  const hdrOffset = 8;
  const hdrLenOffset = isGHSP ? 4 : 0;
  const length = buf.readUInt32LE(hdrLenOffset);
  const header = JSON.parse(buf.subarray(hdrOffset, hdrOffset + length).toString('utf8'));
  if (header.source !== oldSource) throw Error('Binary header source mismatch');
  header.source = newSource;
  const encoded = Buffer.from(JSON.stringify(header), 'utf8');
  if (encoded.length !== length) throw Error('Binary header length changed during rekey');
  encoded.copy(buf, hdrOffset);
  return buf;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = new URL('../', import.meta.url);
  const file = new URL('dist/game.js', root);
  const source = fs.readFileSync(file, 'utf8');
  const adapted = adaptWeaponBalance(source);
  const hash = contents => createHash('sha256').update(contents).digest('hex');
  const previous = hash(source), next = hash(adapted);
  if (previous !== next) {
    const updates = [];
    for (const name of ['assets/armoury.json', 'assets/grips.json', 'internal/game/bot_profiles.json', 'internal/game/testdata/native-bot-aim.json']) {
      const url = new URL(name, root);
      const data = JSON.parse(fs.readFileSync(url, 'utf8'));
      if (data.source !== previous) throw Error('Startup asset is obsolete: ' + name);
      data.source = next;
      updates.push([url, JSON.stringify(data, null, name.endsWith('bot_profiles.json') ? 2 : 0) + (name.startsWith('internal/') ? '\n' : '')]);
    }
    const operatorsURL = new URL('assets/operators.bin', root);
    const operators = fs.readFileSync(operatorsURL);
    decodeOperators(operators.buffer.slice(operators.byteOffset, operators.byteOffset + operators.length), previous);
    rekeyBinaryHeader(operators, false, previous, next);
    decodeOperators(operators.buffer.slice(operators.byteOffset, operators.byteOffset + operators.length), next);
    updates.push([operatorsURL, operators]);

    const startupPackURL = new URL('assets/startup-pack.bin', root);
    if (fs.existsSync(startupPackURL)) {
      const startupPack = fs.readFileSync(startupPackURL);
      parseStartupPackHeader(startupPack.buffer.slice(startupPack.byteOffset, startupPack.byteOffset + startupPack.length), previous);
      rekeyBinaryHeader(startupPack, true, previous, next);
      parseStartupPackHeader(startupPack.buffer.slice(startupPack.byteOffset, startupPack.byteOffset + startupPack.length), next);
      updates.push([startupPackURL, startupPack]);
    }

    for (const [target, contents] of [...updates, [file, adapted]]) {
      fs.writeFileSync(target, contents);
    }
  }
  console.log(source === adapted ? 'Weapon balance v1 already applied.' : 'Applied weapon balance v1 and rekeyed all startup assets.');
}
