// Presentation only. The server's filtered catalog owns map/mode compatibility.
// A profile never adds a map to a release or enables a mode.
const stadiumLight = { sky: [.73, .83, 1], ground: [.47, .42, .39], intensity: 2.1 };
const profiles = new Map([
  ['hotel', { title: '大堂与露台' }],
  ['sublevel-07', { title: '地下通道', new: true }],
  ['shipment', { title: '集装箱近战', new: true }],
  ['terminal', { title: '双层航站楼 · 客机', new: true, radarCell: 2.5 }],
  ['nuketown', { title: '两屋对向 · 回车场', new: true, trimBatches: true }],
  ['killhouse', { title: 'Killhouse · 室内训练场', new: true }],
  ['rust', { title: 'Rust · 沙地高塔', new: true }],
  ['crash', { title: 'Crash · 街巷与残骸', new: true, radarCell: 1 }],
  ['favela', {
    title: 'Favela · 山坡街巷与屋顶', new: true, radarCell: 1, featuredScene: true,
    entryCamera: [-43.146, 5.886, 38.575, -.5352285652578589, -.088414353887435, 64.845],
  }],
  ['dust2', { title: '爆破模式 · A / B', new: true, trimBatches: true }],
  ['cordon-field', {
    title: '球场看台 · 医疗营地', new: true, shortName: true, actorSet: 'cordon',
    hemisphere: stadiumLight, wetGround: true, trimBatches: true,
  }],
  ['cordon-halsey', {
    title: '检查站 · 狭窄街巷', new: true, shortName: true, actorSet: 'cordon',
    hemisphere: { ...stadiumLight, intensity: .85 }, wetGround: true, rain: true,
    sun: { color: 0x90b9ef, intensity: .66 },
    lights: [[-5, 13, 0xffaa55], [6, 3, 0x91caff], [-5, -9, 0xffbd70], [5, -19, 0x91caff]],
  }],
]);
const empty = Object.freeze({});
const revisions = new Map([
  // Mirror the first spawn so the viewer needs no stadium simulation data.
  ['cordon-field@1', { ...profiles.get('cordon-field'), entryCamera: [3, 1.65, 3, 2.6, 0, 70] }],
  ['dust2@17', { ...profiles.get('dust2'), tileYaw: Math.PI / 2, floorRevision: '2' }],
]);

export function mapProfile(id, version) {
  return revisions.get(id + '@' + version) ?? profiles.get(id) ?? empty;
}

export function previewFile(id) {
  return profiles.has(id) ? 'previews/' + id + '.webp' : null;
}
