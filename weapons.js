// 손뼈에 붙이는 절차적 무기 (Tripo T포즈 리깅에서 사라진 무기 복원)
import * as THREE from 'three';

const M = {
  steel: () => new THREE.MeshStandardMaterial({ color: 0x8a8088, metalness: .9, roughness: .3 }),
  blood: () => new THREE.MeshStandardMaterial({ color: 0x5a0610, metalness: .7, roughness: .25, emissive: 0xff1030, emissiveIntensity: 1.6 }),
  dark: () => new THREE.MeshStandardMaterial({ color: 0x1a1214, metalness: .6, roughness: .5 }),
  gold: () => new THREE.MeshStandardMaterial({ color: 0x8a6a30, metalness: 1, roughness: .35 }),
  wood: () => new THREE.MeshStandardMaterial({ color: 0x2a1a12, metalness: .1, roughness: .7 }),
  orb: () => new THREE.MeshStandardMaterial({ color: 0x40107a, emissive: 0xa050ff, emissiveIntensity: 3, roughness: .2 }),
};

// 모든 무기는 +Y 방향으로 뻗고, 원점이 손잡이(쥐는 곳)
function greatsword() {
  const g = new THREE.Group();
  const blade = new THREE.Mesh(new THREE.BoxGeometry(.075, .78, .016), M.blood()); blade.position.y = .5; g.add(blade);
  const tip = new THREE.Mesh(new THREE.ConeGeometry(.053, .12, 4), M.blood()); tip.position.y = .95; tip.rotation.y = Math.PI / 4; tip.scale.z = .3; g.add(tip);
  const fuller = new THREE.Mesh(new THREE.BoxGeometry(.02, .7, .02), M.dark()); fuller.position.y = .48; g.add(fuller);
  const guard = new THREE.Mesh(new THREE.BoxGeometry(.24, .035, .05), M.dark()); guard.position.y = .1; g.add(guard);
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(.018, .018, .2, 8), M.wood()); grip.position.y = 0; g.add(grip);
  const pom = new THREE.Mesh(new THREE.SphereGeometry(.03, 8, 6), M.dark()); pom.position.y = -.11; g.add(pom);
  return g;
}
function curvedBlade() {
  const g = new THREE.Group();
  const shape = new THREE.Shape(); shape.moveTo(0, 0); shape.quadraticCurveTo(.09, .2, .02, .42); shape.lineTo(-.01, .40); shape.quadraticCurveTo(.05, .2, -.025, .02); shape.lineTo(0, 0);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: .01, bevelEnabled: false }); geo.translate(0, .05, -.005);
  g.add(new THREE.Mesh(geo, M.blood()));
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(.015, .015, .12, 8), M.dark()); g.add(grip);
  return g;
}
function rifle() {
  const g = new THREE.Group();
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(.013, .013, .62, 8), M.dark()); barrel.position.y = .42; g.add(barrel);
  const body = new THREE.Mesh(new THREE.BoxGeometry(.045, .3, .07), M.dark()); body.position.y = .08; g.add(body);
  const stock = new THREE.Mesh(new THREE.BoxGeometry(.04, .24, .09), M.wood()); stock.position.set(0, -.18, -.02); stock.rotation.x = .15; g.add(stock);
  const glow = new THREE.Mesh(new THREE.BoxGeometry(.012, .2, .012), M.blood()); glow.position.set(0, .2, .04); g.add(glow);
  const muzzle = new THREE.Object3D(); muzzle.position.y = .74; muzzle.name = 'muzzle'; g.add(muzzle);
  return g;
}
function orb() {
  const g = new THREE.Group();
  const o = new THREE.Mesh(new THREE.IcosahedronGeometry(.06, 2), M.orb()); o.position.y = .08; o.name = 'orb'; g.add(o);
  return g;
}

// Tripo 무기 GLB (있으면 절차적 무기 대신 사용). gs: 캐릭터 키 대비 크기, gr: 손뼈 기준 회전
const WGLB = {};
export const GLB_CFG = { blood: { gs: .66 }, akasha: { gs: .64 }, carnage: { gs: .67, pivot: .27, gr: [0, 0, 0] }, viper: { gs: .8, only: 'left' } };
export function setWeaponModel(wkey, scene) { scene.traverse(o => { if (o.isMesh) { o.castShadow = true; o.material.userData.weapon = true; } }); WGLB[wkey] = scene; }
export const WEAPONS = {
  blood: [{ bone: 'right', make: greatsword, scale: .62 }],
  akasha: [{ bone: 'right', make: curvedBlade, scale: .75 }, { bone: 'left', make: curvedBlade, scale: .75, mirror: true }],
  carnage: [{ bone: 'right', make: rifle, scale: .6, grip: [-Math.PI / 2, 0, 0] }],
  viper: [{ bone: 'left', make: orb, scale: 1.2 }, { bone: 'right', make: orb, scale: .8 }],
};

const BONE_RX = { right: /right_?hand$|hand_?r$|hand\.r$|righthand$/i, left: /left_?hand$|hand_?l$|hand\.l$|lefthand$/i };
export function findBone(root, side) { let b = null; root.traverse(o => { if (!b && o.isBone && BONE_RX[side].test(o.name.replace(/^mixamorig[:_]?/i, ''))) b = o; }); return b; }

// cfg.grip: 무기 축(+Y)을 손뼈 로컬의 어느 방향으로 둘지 (회전 오일러)
export function attachWeapons(root, cls, tplH, grip, wkey) {
  const list = WEAPONS[cls]; if (!list) return [];
  root.updateMatrixWorld(true);
  const out = [];
  const G = WGLB[wkey || cls] || WGLB[cls], GC = GLB_CFG[wkey] || GLB_CFG[cls] || {};
  for (const w of list) {
    if (G && GC.only && w.bone !== GC.only) continue;
    const bone = findBone(root, w.bone); if (!bone) continue;
    const ws = new THREE.Vector3(); bone.getWorldScale(ws); const rs = new THREE.Vector3(); root.getWorldScale(rs);
    const k = tplH / (ws.x / rs.x); // 모델 키(≈1) 기준 크기를 뼈 로컬 단위로
    const obj = G ? G.clone(true) : w.make(); obj.scale.setScalar(k * (G ? (GC.gs || .66) : (w.scale || 1)));
    if (w.mirror) obj.scale.x *= -1;
    const r = (G && GC.gr) || w.grip || (grip && grip[w.bone]) || [Math.PI / 2, 0, 0];
    obj.rotation.set(r[0], r[1], r[2]);
    obj.position.set(0, (grip && grip.off) || .07 * tplH / (ws.x / rs.x), 0);
    if (G && GC.pivot) { const pv = new THREE.Vector3(0, -GC.pivot * k * GC.gs, 0).applyEuler(obj.rotation); obj.position.add(pv); }
    obj.traverse(o => { if (o.isMesh) { o.castShadow = true; o.material.userData.weapon = true; } });
    bone.add(obj); out.push(obj);
  }
  return out;
}
