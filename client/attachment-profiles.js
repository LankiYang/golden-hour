// Public names are kept apart from the wire IDs. Only the selected IDs go
// to the simulation. The UI derives capacities and preview timings below.
export const slotLabels = Object.freeze({
  optic: '瞄具', muzzle: '枪口', underbarrel: '下挂', magazine: '弹匣', stock: '枪托',
});

const names = {
  irons: '机械瞄具', reflex: '反射红点', holo: '全息镜', prism: '棱镜',
  acrreflex: '微光红点', acrholo: '宽窗全息', acrprism: '战术棱镜',
  vecreflex: '微型红点', vecholo: '紧凑全息', scarholo: '沙色全息', scarprism: '战地棱镜',
  scarscope: '战术瞄准镜', mk14prism: '中距棱镜', mk14scope: '远距瞄准镜',
  rpkprism: '林隙棱镜', rpkscope: '远线瞄准镜', m200scope: '原厂狙击镜',
  m200prism: '轻型棱镜', m200long: '远望狙击镜',
  none: '无', suppressor: '消音器', comp: '补偿器', brake: '制退器', choke: '收束器',
  acrbrake: '双腔制退器', acrquiet: '战术消音器', veccomp: '方口补偿器', vecquiet: '方筒消音器',
  scarbrake: '重型制退器', scarquiet: '重型消音器', mk14brake: '精密制退器', mk14quiet: '长筒消音器',
  m200quiet: '暮影消音器', m200brake: '三槽制退器', rpkbrake: '枪口制退器', rpkquiet: '短筒消音器',
  angled: '斜握把', vgrip: '垂直握把', laser: '战术激光',
  acrvgrip: '垂直握把', acrangled: '斜握把', vecvgrip: '原厂握把', vecangled: '斜握把', veclaser: '战术激光',
  scarvgrip: '垂直握把', scarbipod: '两脚架', mk14bipod: '两脚架', mk14vgrip: '垂直握把',
  mk14light: '轻型护木', m200bipod: '两脚架', m200fold: '折叠脚架', m200light: '轻型护木',
  rpkbipod: '两脚架', rpkfold: '轻型挡块',
  std: '原厂', light: '轻型枪托', heavy: '重型枪托', acrstd: '原厂枪托', acrlight: '轻型枪托',
  vecfold: '折叠枪托', vecstock: '轻型枪托', scarboot: '原厂枪托', scarlight: '轻型枪托',
  mk14ebr: '原厂枪托', mk14compact: '紧凑枪托', rpkwood: '木质枪托', rpkfoldstock: '折叠枪托',
  m200stocklight: '镂空枪托', m200padded: '缓冲枪托',
};

export function partLabel(slot, choice) {
  const id = choice.build[slot];
  if (slot !== 'magazine') return names[id] ?? '—';
  const kind = choice.fast ? '快换' : choice.drum ? '弹鼓' : choice.extended ? '扩容' : '原厂';
  return kind + ' ' + choice.capacity + ' 发';
}

// Visual effects not present in the generated simulation balance. A single
// scalar represents the vertical and horizontal kick in the standalone rig.
export const presentation = {
  reflex: { reticle: 'dot' }, holo: { reticle: 'ring', zoom: 1.05, adsTime: 1.04 },
  prism: { reticle: 'prism', zoom: 1.7, adsTime: 1.15 },
  acrreflex: { zoom: 1.04 }, acrholo: { zoom: 1.12 }, acrprism: { zoom: 1.38 },
  vecreflex: { zoom: 1.04 }, vecholo: { zoom: 1.1 }, scarholo: { zoom: 1.12 },
  scarprism: { zoom: 1.42 }, scarscope: { zoom: 1.65 }, mk14prism: { zoom: 1.25 }, mk14scope: { zoom: 1.72 },
  rpkprism: { zoom: 1.08 }, rpkscope: { zoom: 1.35 },
  comp: { kick: .8 }, brake: { kick: .7 }, acrbrake: { kick: .8 }, m200brake: { kick: .73 },
  veccomp: { kick: .86 }, scarbrake: { kick: .85 }, mk14brake: { kick: .845 }, rpkbrake: { kick: .82 },
  suppressor: { flash: .22, adsTime: 1.05 }, m200quiet: { flash: .22 }, rpkquiet: { flash: .30 },
  acrquiet: { flash: .25 }, vecquiet: { flash: .22 }, scarquiet: { flash: .25 }, mk14quiet: { flash: .24 },
  angled: { adsTime: .91 }, vgrip: { kick: .87 }, acrvgrip: { kick: .89 }, scarvgrip: { kick: .88 },
  scarbipod: { kick: .865 }, mk14vgrip: { kick: .88 }, mk14light: { kick: 1.08 }, m200light: { kick: 1.12 },
  light: { kick: 1.08 }, heavy: { kick: .885, adsTime: 1.06 }, vecstock: { kick: 1.14 },
  acrlight: { kick: 1.08 }, scarlight: { kick: 1.1 }, mk14compact: { kick: 1.08 },
  m200stocklight: { kick: 1.1 }, m200padded: { kick: .855 },
};

// For weapons predating generated attachment effects, mirror the host's
// arsenal.go, m200.go and rpk.go. Go's welcome still owns actual ammo/timing.
export const legacyModifiers = {
  ext: { magScale: 1.5, reload: 1.1, adsTime: 1.04 }, fast: { reload: .8 },
  light: { mobility: 1.03, adsMove: 1.12 },
  rpkprism: { adsTime: .88 }, rpkscope: { adsTime: 1.18, adsMove: .85 },
  rpk75: { mag: 75, reloadAdd: 1, adsTime: 1.08 }, rpkfast: { reload: .8 },
  rpkfold: { mobility: 1.04 }, rpkfoldstock: { mobility: 1.04, adsMove: 1.04, adsTime: .93 },
  m200ext: { mag: 8, reload: 1.13, adsTime: 1.04 }, m200fast: { reload: .83 },
  m200fold: { adsTime: .94 }, m200light: { mobility: 1.06, adsMove: 1.05 },
  m200quiet: { adsTime: 1.05 }, m200brake: { adsTime: 1.03 },
  m200stocklight: { mobility: 1.05 }, m200padded: { adsTime: 1.08 },
};
