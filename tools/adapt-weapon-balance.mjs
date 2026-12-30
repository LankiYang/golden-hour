import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { rendererWeapons as BALANCED_WEAPONS } from './weapon-source/balance.mjs';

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
export { BALANCED_WEAPONS };

const replaceOnce = (source, before, after) => {
  const matches = [...source.matchAll(before)];
  if (matches.length !== 1) throw Error(`Expected 1 match (${matches.length}) for ${before}`);
  return source.replace(before, after);
};

export function adaptWeaponBalance(source) {
  const applied = source.includes(marker);

  const baseBlock = `Ya={${BALANCED_WEAPONS.ar},${BALANCED_WEAPONS.smg},${BALANCED_WEAPONS.shotgun},${BALANCED_WEAPONS.pistol}};`;
  source = replaceOnce(
    source,
    /Ya=\{ar:\{id:"ar"[\s\S]*?pistol:\{id:"pistol"[\s\S]*?\}\};/g,
    baseBlock
  );
  for (const id of Object.keys(BALANCED_WEAPONS).filter(id => BALANCED_WEAPONS[id].startsWith('Ya.'))) {
    source = replaceOnce(
      source,
      new RegExp(`Ya\\.${id}=\\{id:"${id}"[\\s\\S]*?\\};`, 'g'),
      BALANCED_WEAPONS[id]
    );
  }

  if (applied) return source;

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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = new URL('../', import.meta.url);
  const file = new URL('dist/game.js', root);
  const source = fs.readFileSync(file, 'utf8');
  const adapted = adaptWeaponBalance(source);
  if (source !== adapted) {
    fs.writeFileSync(file, adapted);
    console.log('Updated weapon balance. Regenerate bot profiles and baked startup assets before packaging.');
  }
}
