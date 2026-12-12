// All parts of one CORDON rig have the same bind space. Keep the original
// vertex paint and masks, and pack finish parameters into one vertex stream.
const surfaces = {
  skin: [0.58, 1],
  skinD: [0.54, 1],
  eye: [0.19, 2],
  hair: [0.8, 3],
  pants: [0.91, 4],
  shirt: [0.81, 4],
  jacket: [0.87, 4],
  leather: [0.47, 5],
  rubber: [0.73, 5],
  metal: [0.32, 5],
  bone: [0.51, 6],
  gore: [0.29, 7],
};

function surface(THREE, detailed) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 1 });
  mat.name = detailed ? 'cordon-near' : 'cordon-crowd';
  mat.customProgramCacheKey = () => mat.name;
  mat.onBeforeCompile = (shader) => {
    const vary = 'varying vec4 vFinish; varying vec3 vRest;\n';
    shader.vertexShader =
      vary +
      'attribute vec4 finish;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvFinish=finish; vRest=position;',
      );
    shader.fragmentShader =
      vary +
      `
      float hashCell(vec3 v){
        v=fract(v*vec3(.1031,.1030,.0973));
        v+=dot(v,v.yxz+33.33);
        return fract((v.x+v.y)*v.z);
      }
      float mottling(vec3 p){
        vec3 base=floor(p), f=fract(p);
        f=f*f*(3.-2.*f);
        vec3 e=vec3(1.,0.,0.);
        return mix(mix(mix(hashCell(base),hashCell(base+e.xyy),f.x),
                       mix(hashCell(base+e.yxy),hashCell(base+e.xxy),f.x),f.y),
                   mix(mix(hashCell(base+e.yyx),hashCell(base+e.xyx),f.x),
                       mix(hashCell(base+e.yxx),hashCell(base+1.),f.x),f.y),f.z);
      }
    ` +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          `
        #include <color_fragment>
        float part=floor(vFinish.y+.5);
        float stain=part==1.||part==4.?vFinish.z:0.;
        float relief=0.;
        diffuseColor.rgb*=1.-.28*vFinish.w;
        if(part==1.) diffuseColor.rgb*=vec3(.91,1.01,.94);
        if(part==3.) diffuseColor.rgb*=vec3(.052,.041,.034);
        if(part==7.) diffuseColor.rgb*=vec3(.58,.36,.34);
        if(part==2.) diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.55,.62,.56),.48);
        ${
          detailed
            ? `
        float coarse=mottling(vRest*32.);
        float grain=mottling(vRest*155.);
        float nearK=1.-smoothstep(.002,.009,length(fwidth(vRest)));
        relief=(coarse-.5)*.00063+(grain-.5)*.00105*nearK;
        if(part==1.){
          float speck=smoothstep(.67,.88,grain)*nearK;
          diffuseColor.rgb*=mix(vec3(.58,.50,.52),vec3(1.18,1.19,1.12),coarse);
          diffuseColor.rgb*=1.+(grain-.5)*.56*nearK-speck*.43;
        } else if(part==4.){
          vec2 weave=sin(vRest.xy*1550.+vRest.z*600.);
          float thread=weave.x*weave.y*(1.-smoothstep(.001,.003,length(fwidth(vRest))));
          diffuseColor.rgb*=.74+.44*coarse+.13*thread;
          relief+=.00038*thread;
        } else if(part==7.) {
          diffuseColor.rgb*=.46+grain*.95;
          relief*=2.;
        }
        stain=smoothstep(.18,.64,stain+(coarse-.5)*.32+(grain-.5)*.2);
        `
            : ''
        }
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.20,.011,.008),stain*.86);
      `,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `
        #include <roughnessmap_fragment>
        roughnessFactor=mix(vFinish.x,.34,stain);
      `,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `
        #include <normal_fragment_maps>
        ${
          detailed
            ? `
        vec3 dp1=dFdx(-vViewPosition), dp2=dFdy(-vViewPosition);
        vec3 r1=cross(dp2,normal), r2=cross(normal,dp1);
        float det=dot(dp1,r1);
        vec3 grad=(r1*dFdx(relief)+r2*dFdy(relief))*sign(det);
        normal=normalize(normal-grad/max(abs(det),.000001));`
            : ''
        }
      `,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `
        #include <emissivemap_fragment>
        if(part==2.) totalEmissiveRadiance+=vec3(.07,.095,.085);
      `,
        );
  };
  return mat;
}

export function batchInfected(THREE, root, lod) {
  const parts = [];
  root.traverse((n) => {
    if (n.isSkinnedMesh) parts.push(n);
  });
  const first = parts[0];
  if (
    !first ||
    !parts.every(
      (n) =>
        n.parent === first.parent &&
        n.skeleton === first.skeleton &&
        n.geometry.index &&
        n.bindMatrix.equals(first.bindMatrix),
    )
  )
    return;
  const geo = new THREE.BufferGeometry();
  const count = parts.reduce((n, p) => n + p.geometry.attributes.position.count, 0);
  const index = new (count > 65535 ? Uint32Array : Uint16Array)(
    parts.reduce((n, p) => n + p.geometry.index.count, 0),
  );
  const finish = new Float32Array(count * 4);
  for (const key of ['position', 'normal', 'color', 'skinIndex', 'skinWeight']) {
    const a = first.geometry.attributes[key];
    const data = new a.array.constructor(count * a.itemSize);
    let offset = 0;
    for (const part of parts) {
      const attr = part.geometry.attributes[key];
      if (
        attr.itemSize !== a.itemSize ||
        attr.array.constructor !== a.array.constructor ||
        attr.normalized !== a.normalized
      )
        return;
      if (attr.isInterleavedBufferAttribute) {
        for (let i = 0; i < attr.count; i++)
          for (let k = 0; k < attr.itemSize; k++)
            data[offset++] = attr.array[i * attr.data.stride + attr.offset + k];
      } else {
        data.set(attr.array, offset);
        offset += attr.array.length;
      }
    }
    geo.setAttribute(key, new THREE.BufferAttribute(data, a.itemSize, a.normalized));
  }
  let start = 0,
    at = 0;
  for (const part of parts) {
    const { attributes, index: indices } = part.geometry;
    const [rough, kind] = surfaces[part.userData.materialBinding || part.name] || [0.72, 0];
    for (let i = 0; i < indices.count; i++) index[at++] = start + indices.getX(i);
    for (let i = 0; i < attributes.position.count; i++) {
      const k = (start + i) * 4;
      finish[k] = rough;
      finish[k + 1] = kind;
      finish[k + 2] = attributes._mask?.getX(i) || 0;
      finish[k + 3] = attributes._mask?.getY(i) || 0;
    }
    start += attributes.position.count;
  }
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  geo.setAttribute('finish', new THREE.BufferAttribute(finish, 4));
  geo.computeBoundingSphere();
  for (const part of parts) {
    if (part !== first) part.removeFromParent();
    part.geometry.dispose();
    part.material.dispose();
  }
  first.geometry = geo;
  first.material = surface(THREE, lod < 3);
  first.name = 'infected-lod' + lod;
}
