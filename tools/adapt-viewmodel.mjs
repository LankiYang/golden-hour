// Keep sprint poses below the aiming area in the shared training/PvP viewmodel.
// Guard each replacement so upstream bundle changes fail before writing output.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export const marker = '/* golden-hour-viewmodel-v1 */';
export function adaptViewmodel(source) {
  if (source.includes(marker)) return source;
  const patches = [
    [
      'a.root.visible=!1,a.root.traverse(r=>{r.isMesh&&(r.frustumCulled=!1,r.castShadow=!1,r.receiveShadow=!1)}),this.clip.add(a.root)',
      // Three traverses invisible descendants for matrix updates. Only dormant
      // gun roots are skipped; show() marks the selected gun visible before any
      // IK, muzzle, ejection or render work. updateWorldMatrix remains untouched.
      'let ghUpdate=a.root.updateMatrixWorld;a.root.updateMatrixWorld=function(ghForce){if(this.visible)ghUpdate.call(this,ghForce)};a.root.visible=!1,a.root.traverse(r=>{r.isMesh&&(r.frustumCulled=!1,r.castShadow=!1,r.receiveShadow=!1)}),this.clip.add(a.root)',
    ],
    [
      'let r=s.footStr,l=s.footSide;',
      'let r=s.footStr*(t.sprinting?.7:1),l=s.footSide;',
    ],
    [
      'n.sprint!==s.sprint&&(n.sprint=s.sprint,i.rx.hit(.9),i.py.hit(.12),i.rz.hit(.5)),n.sprintEnd!==s.sprintEnd&&(n.sprintEnd=s.sprintEnd,i.rx.hit(-.7),i.rz.hit(-.4),i.py.hit(-.1))',
      'n.sprint!==s.sprint&&(n.sprint=s.sprint,i.rx.hit(.25),i.py.hit(-.08),i.rz.hit(.18)),n.sprintEnd!==s.sprintEnd&&(n.sprintEnd=s.sprintEnd,i.rx.hit(-.2),i.rz.hit(-.15),i.py.hit(-.04))',
    ],
    [
      'v+=E*(-.035*this.sprintF+.012*this.sprintS),y+=E*(-.02*this.sprintF-.012*this.sprintB+.012),M+=E*.03,w+=E*(.2*this.sprintF+.5*this.sprintB+.3*Math.abs(this.sprintS)),T+=E*(.5*this.sprintF+.18*this.sprintB-.25*this.sprintS),S+=E*(.24*this.sprintF-.3*this.sprintS);let _=h.tac*E;w+=_*.3,T-=_*.16,y+=_*.03,v-=_*.02,S+=_*.1;',
      'v+=E*(.035*this.sprintF+.012*this.sprintS),y-=E*(.025*this.sprintF+.025*this.sprintB+.02),M+=E*.015,w+=E*(-.035*this.sprintF+.03*this.sprintB+.04*Math.abs(this.sprintS)),T+=E*(.12*this.sprintF+.08*this.sprintB-.1*this.sprintS),S+=E*(.1*this.sprintF-.14*this.sprintS);let _=h.tac*E;w-=_*.015,T-=_*.03,y-=_*.005,v+=_*.008,S+=_*.025;',
    ],
    [
      'F0=e.bobAmt*Ht(1,.2,c)*(1-.2*h.crouch),m0=h.sprint',
      'F0=e.bobAmt*Ht(1,.2,c)*(1-.2*h.crouch)*(1-.4*h.sprint),m0=h.sprint',
    ],
  ];
  for (const [before, after] of patches) {
    const count = source.split(before).length - 1;
    if (count !== 1) throw Error('Expected one viewmodel adaptation match (' + count + '): ' + before);
    source = source.replace(before, after);
  }
  return marker + '\n' + source;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = new URL('../dist/game.js', import.meta.url);
  const source = fs.readFileSync(file, 'utf8');
  const adapted = adaptViewmodel(source);
  if (source !== adapted) fs.writeFileSync(file, adapted);
  console.log(source === adapted ? 'Viewmodel adaptation already applied.' : 'Applied guarded sprint visibility and dormant weapon transforms.');
}
