/* 혈월의 사냥꾼 — 3D 레이어 (Three.js)
   게임 로직/2D 이펙트는 index.html 그대로, 이 모듈은 지형·소품·캐릭터를 3D로 그려 2D 캔버스 아래에 깐다.
   2D 월드 변환(가로 Zp, 세로 Zp*K)과 카메라 중심의 투영 야코비안이 같도록 카메라를 맞춘다. */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { attachWeapons, setWeaponModel } from './weapons.js?v=3d5';

const QS = new URLSearchParams(location.search);
const TILT = 52 * Math.PI / 180, FOV = 24, MSC = 1.0; // 카메라 기울기, 화각, 모델 크기 보정
const G3 = window.G3 = { ready: false, K: Math.sin(TILT), HF: 1 / (100 * Math.cos(TILT)), frame() { } };
const VER = '3d5';
const A = (n) => (window.__ASSET && window.__ASSET[n]) || ('m3d2/' + n + '.glb?v=' + VER);

function hasGL() { try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; } }
// 기본은 2D(원본 스프라이트·원본 배경). 3D는 주소 뒤에 ?3d=1 을 붙였을 때만
if (QS.get('3d') !== '1' || !hasGL()) { console.info('[3D] off (2D 모드)'); } else boot();

function boot() {
  const view = document.getElementById('view');
  const rd = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  rd.domElement.id = 'g3';
  Object.assign(rd.domElement.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', display: 'block', pointerEvents: 'none' });
  view.insertBefore(rd.domElement, view.firstChild);
  rd.outputColorSpace = THREE.SRGBColorSpace;
  rd.toneMapping = THREE.ACESFilmicToneMapping; rd.toneMappingExposure = 1.0;
  rd.shadowMap.enabled = true; rd.shadowMap.type = THREE.PCFShadowMap;

  // 실사풍 반사용 환경맵: 어두운 묘역 + 따뜻한 화롯불 + 붉은 달빛 (금속 갑옷이 실제처럼 반사)
  const ENV = (() => {
    const es = new THREE.Scene(); es.background = new THREE.Color(0x070304);
    const box = (c, i, x, y, z, sx, sy, sz) => { const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(i) })); m.position.set(x, y, z); es.add(m); };
    box(0x2a1418, 1, 0, -6, 0, 40, .5, 40);            // 바닥 반사
    box(0xff3a2a, 6, 0, 14, -10, 10, 3, 3);           // 붉은 달
    box(0xffa050, 9, 9, 2, 6, 1.5, 3, 1.5);           // 화로 1
    box(0xff8040, 7, -10, 2, 3, 1.5, 3, 1.5);         // 화로 2
    box(0xffd8c0, 2.2, -4, 12, 10, 8, 1, 8);          // 위쪽 은은한 채광
    box(0x401018, 1.5, 0, 4, -20, 40, 12, 1);         // 뒤쪽 붉은 벽
    const pm = new THREE.PMREMGenerator(rd); const t = pm.fromScene(es, .03).texture; pm.dispose(); return t;
  })();
  const scene = new THREE.Scene();
  const BG = new THREE.Color(0x0b0306), BGM = new THREE.Color(0x2a0207);
  scene.background = BG.clone();
  scene.fog = new THREE.Fog(0x0d0408, 30, 70);
  const camera = new THREE.PerspectiveCamera(FOV, 16 / 9, 1, 160);

  // ---------- 조명 ----------
  const hemi = new THREE.HemisphereLight(0xb48aa0, 0x2a1010, .8); scene.add(hemi);
  const amb = new THREE.AmbientLight(0x3a2228, .55); scene.add(amb);
  const moon = new THREE.DirectionalLight(0xffb0b0, 1.7);
  moon.castShadow = true; moon.shadow.mapSize.set(1024, 1024); moon.shadow.bias = -.0006; moon.shadow.normalBias = .02;
  Object.assign(moon.shadow.camera, { left: -15, right: 15, top: 15, bottom: -15, near: 1, far: 70 });
  scene.add(moon, moon.target);
  const heroL = new THREE.PointLight(0xff9a80, 12, 7, 1.6); scene.add(heroL);
  const bossL = new THREE.PointLight(0xff1030, 0, 12, 1.4); scene.add(bossL);
  // 화로 조명은 맵마다 개수가 달라 맵 전환 때 셰이더 전체 재컴파일(멈춤)을 일으켰다 → 카메라 근처 3개만 쓰는 고정 풀
  const bzL = [0, 1, 2].map(() => { const L = new THREE.PointLight(0xff6a24, 0, 9, 1.6); scene.add(L); return L; });

  // ---------- 불꽃 스프라이트 ----------
  const flameTex = (() => {
    const c = document.createElement('canvas'); c.width = 64; c.height = 128; const x = c.getContext('2d');
    const g = x.createRadialGradient(32, 92, 2, 32, 80, 60);
    g.addColorStop(0, 'rgba(255,240,200,1)'); g.addColorStop(.25, 'rgba(255,170,60,.95)'); g.addColorStop(.55, 'rgba(230,60,20,.55)'); g.addColorStop(1, 'rgba(120,0,0,0)');
    x.fillStyle = g; x.beginPath(); x.moveTo(32, 2); x.bezierCurveTo(60, 50, 64, 90, 32, 126); x.bezierCurveTo(0, 90, 4, 50, 32, 2); x.fill();
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  })();
  const glowTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d');
    const g = x.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(.4, 'rgba(255,255,255,.35)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.fillRect(0, 0, 64, 64); const t = new THREE.CanvasTexture(c); return t;
  })();
  const flames = [];
  function addBrazierFX(group, x, z) {
    const L = { pos: new THREE.Vector3(x, 2.3, z), intensity: 0 };
    const fs = [];
    for (let i = 0; i < 3; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: flameTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, color: 0xffffff }));
      s.position.set(x + (Math.random() - .5) * .25, 1.85 + i * .05, z + (Math.random() - .5) * .25); s.scale.set(.7, 1.2, 1); group.add(s); fs.push(s);
    }
    const gl = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, color: 0xff5a20, opacity: .5 }));
    gl.position.set(x, 1.9, z); gl.scale.set(3.2, 3.2, 1); group.add(gl);
    flames.push({ L, fs, gl, ph: Math.random() * 10, grp: group });
  }

  // ---------- 로더 ----------
  const draco = new DRACOLoader(); draco.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.6/');
  const loader = new GLTFLoader(); loader.setDRACOLoader(draco);
  const loadGLB = (url) => new Promise((res, rej) => loader.load(url, res, undefined, rej));

  // ---------- 셰이더/텍스처 예열: 처음 등장할 때의 멈춤 방지 ----------
  function initTex(root) { root.traverse(o => { const m = o.material; if (!m) return; for (const t of [m.map, m.normalMap, m.roughnessMap, m.metalnessMap, m.emissiveMap]) if (t) try { rd.initTexture(t); } catch { } }); }
  async function warmObj(obj) {
    const vis = obj.visible; obj.visible = true;
    try { initTex(obj); if (rd.compileAsync) { const p = rd.compileAsync(scene, camera); obj.visible = vis; await p; } else { rd.compile(scene, camera); obj.visible = vis; } } catch (e) { obj.visible = vis; }
  }

  // ---------- 맵 ----------
  const MAPF = ['map_pit', 'map_cath'], mapG = [], mapP = [];
  const MS = 2000 / 1024;
  function loadMap(i) {
    if (mapP[i]) return mapP[i];
    return mapP[i] = loadGLB(A(MAPF[i])).then(g => {
      const grp = new THREE.Group(); grp.add(g.scene); grp.visible = false; scene.add(grp);
      g.scene.traverse(o => {
        if (!o.isMesh) return;
        const gr = o.name.startsWith('ground');
        o.receiveShadow = true; o.castShadow = !gr;
        const m = o.material;
        if (m && m.emissive && (m.emissive.r + m.emissive.g + m.emissive.b) > 0) m.emissiveIntensity *= .35;
        if (gr && m.map) { m.map.anisotropy = 8; }
      });
      for (const [lx, ly] of LIGHTS[i]) addBrazierFX(grp, lx * MS / 100, ly * MS / 100);
      mapG[i] = grp; return grp;
    });
  }

  // ---------- 캐릭터 템플릿 ----------
  const MDEF = {
    blood: ['blood', 'm3d/knight.glb'], akasha: ['akasha', 'm3d/knight.glb'], carnage: ['carnage', 'm3d/knight.glb'], viper: ['viper', 'm3d/knight.glb'],
    ghoul: ['ghoul', 'm3d/skmin.glb'], gargoyle: ['gargoyle', 'm3d/skmin.glb'], brute: ['brute', 'm3d/skwar.glb'], boss: ['boss', 'm3d/skwar.glb'],
  };
  const TPL = {}, TPP = {};
  const ATK_PREF = { blood: ['ai_greatsword_slash', 'ai_greatsword_sweep'], akasha: ['ai_blade_combo'], carnage: ['ai_aim_shoot'], viper: ['ai_cast_spell'], brute: ['box_01'] };
  const IDLE_PREF = ['ai_combat_idle'];
  const RX = { idle: /^idle$|idle(?!_?combat)|stand|breath/i, combat: /idle_?combat|ready/i, run: /run|sprint/i, walk: /walk/i, attack: /attack|slash|chop|swing|strike|punch|melee|shoot|cast/i, hit: /hit|damage|hurt/i, die: /death|die|dead/i };
  function pickClips(anims) {
    const P = {};
    for (const k in RX) { const c = anims.filter(a => RX[k].test(a.name)); if (c.length) P[k] = c; }
    if (!P.run && P.walk) P.run = P.walk;
    if (!P.idle && P.combat) P.idle = P.combat;
    if (!P.idle && anims.length) P.idle = [anims[0]];
    return P;
  }

  // 긴 Tripo 공격 클립에서 손이 가장 빠른 순간을 찾아 짧은 타격 구간만 잘라낸다
  function strikeSegment(root, clip, pre = .42, post = .3) {
    let hand = null; root.traverse(o => { if (!hand && o.isBone && /righthand$/i.test(o.name.replace(/^mixamorig[:_]?/i, ''))) hand = o; });
    if (!hand || clip.duration < 1.6) return clip;
    const mx = new THREE.AnimationMixer(root), act = mx.clipAction(clip); act.play();
    const fps = 30, n = Math.floor(clip.duration * fps), p = new THREE.Vector3(), q = new THREE.Vector3(); let best = 0, bt = 0;
    for (let i = 0; i <= n; i++) { mx.setTime(i / fps); root.updateMatrixWorld(true); hand.getWorldPosition(p); if (i) { const v = p.distanceTo(q); if (v > best) { best = v; bt = i / fps; } } q.copy(p); }
    act.stop(); mx.uncacheRoot(root);
    const s = Math.max(0, bt - pre), e = Math.min(clip.duration, bt + post);
    const sc = THREE.AnimationUtils.subclip(clip, clip.name + '_hit', Math.floor(s * fps), Math.ceil(e * fps), fps);
    sc.userData = { hitAt: bt - s }; return sc;
  }
  function prepTemplate(g, name, fallback, cls, wkey) {
    cls = cls || name;
    const root = g.scene;
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root, true);
    root.traverse(o => {
      if (!o.isMesh) return; o.castShadow = true; o.receiveShadow = false; o.frustumCulled = false;
      const old = o.material;
      const pbr = !fallback && (old.metalnessMap || old.roughnessMap);
      const m = new THREE.MeshStandardMaterial({ map: old.map || null, normalMap: old.normalMap || null, roughnessMap: pbr ? old.roughnessMap : null, metalnessMap: pbr ? old.metalnessMap : null, roughness: pbr ? (old.roughness ?? 1) : Math.min(.85, old.roughness ?? .7), metalness: pbr ? (old.metalness ?? 1) : Math.min(.5, old.metalness ?? .1), envMap: ENV, envMapIntensity: pbr ? .9 : .45 });
      if (old.normalMap && old.normalScale) m.normalScale.copy(old.normalScale);
      if (old.color && !old.map) m.color.copy(old.color);
      if (fallback) { // 임시(KayKit) 모델은 톤을 어둡고 붉게
        m.color.setRGB(name === 'gargoyle' ? .55 : .8, name === 'gargoyle' ? .45 : .6, name === 'gargoyle' ? .5 : .62);
        if (/eye/i.test(o.name)) { m.emissive.set(0xff1020); m.emissiveIntensity = 5; m.color.set(0); }
      }
      o.material = m;
    });
    const clips = pickClips(g.animations || []);
    const pref = ATK_PREF[cls]; if (pref) { const c = (g.animations || []).filter(a => pref.includes(a.name)); if (c.length) clips.attack = c; }
    { const ci = (g.animations || []).filter(a => IDLE_PREF.includes(a.name)); if (ci.length) { clips.idle = ci; clips.combat = ci; } }
    if (!fallback && clips.attack) clips.attack = clips.attack.filter(a => a.name !== 'slash' || !pref).map(c => strikeSegment(root, c));
    if (!fallback && clips.die) clips.die = clips.die.map(c => c.duration > 3 ? THREE.AnimationUtils.subclip(c, c.name + '_s', 0, Math.ceil(2.4 * 30), 30) : c);
    const h = Math.max(.01, box.max.y - box.min.y);
    if (!fallback) attachWeapons(root, cls, h, null, wkey);
    return { scene: root, h, minY: box.min.y, clips, anims: g.animations || [], fallback, key: name, cls };
  }
  const WLOAD = {};
  function loadTpl(key) {
    if (TPP[key]) return TPP[key];
    const hk = isHeroKey(key), cls = key.split('-')[0];
    const [file, fb] = MDEF[key] || MDEF[cls];
    const wkey = hk ? (/-6$/.test(key) && AVAIL.has('w_' + cls + '-6') ? cls + '-6' : cls) : null;
    const wp = wkey ? (WLOAD[wkey] || (WLOAD[wkey] = loadGLB(A('w_' + wkey)).then(w => setWeaponModel(wkey, w.scene)).catch(() => { }))) : Promise.resolve();
    const first = MDEF[key] ? file : key; // 등급/성별 전용 모델 → 없으면 클래스 기본 모델
    return TPP[key] = wp.then(() => loadGLB(A(first))).then(g => prepTemplate(g, key, false, cls, wkey))
      .catch(() => first !== file ? loadGLB(A(file)).then(g => prepTemplate(g, key, false, cls, cls)) : Promise.reject())
      .catch(() => loadGLB(fb).then(g => prepTemplate(g, key, true, cls)))
      .then(async t => { TPL[key] = t; const a = new Actor(t, 1, 0x701410); a.root.visible = false; await warmObj(a.root); release(key, a); return t; });
  }

  // ---------- 액터 ----------
  function addRim(m, col, pow = 2.4) {
    m.userData.rim = { value: new THREE.Color(col) };
    m.onBeforeCompile = (sh) => { sh.uniforms.uRim = m.userData.rim; sh.fragmentShader = 'uniform vec3 uRim;\n' + sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += uRim * pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), ' + pow.toFixed(2) + ');'); };
    m.customProgramCacheKey = () => 'rim' + pow;
  }
  // ---------- 주인공 외형: 등급 색(원본 팔레트), 림라이트, 외곽선, 무기 발광 ----------
  // 원본 2D: 1 회색, 2 녹색, 3 파랑, 4 보라, 5 금색, 6 진홍(날개+붉은 달)
  const GRADE_COL = [0x9aa0a8, 0x9aa0a8, 0x46e07a, 0x3f8cff, 0xa25bff, 0xffb02e, 0xff2a3c];
  const GRADE_HUE = [-1, -1, .38, .6, .76, .115, .985];
  const GRADE_GLOW = [0, .15, .45, .6, .85, 1.1, 1.35];
  const AVAIL = new Set(["viper-m-6","viper-m-3","viper-f-6","viper-f-3","blood-m-6","blood-m-3","blood-f-6","blood-f-3","akasha-m-6","akasha-m-3","akasha-f-6","akasha-f-3","carnage-m-6","carnage-m-3","carnage-f-6","carnage-f-3","wings6","w_blood-6","w_akasha-6","w_carnage-6","w_viper-6"]); // 등급·성별 전용 Tripo 모델 (업로드된 것만)
  const isHeroKey = (k) => /^(blood|akasha|carnage|viper)(-|$)/.test(k);
  // 등급마다 원본 외형을 그대로 모델링한 전용 모델 사용 (색을 칠하지 않는다). 없으면 클래스 기본 모델
  function heroModel(C) { const k = C.id + '-' + C.sex + '-' + C.g; return AVAIL.has(k) ? k : C.id; }
  const HSV = 'float gGlowW = 0.0; vec3 gGlowC = vec3(0.);\nvec3 rgb2hsv(vec3 c){vec4 K=vec4(0.,-1./3.,2./3.,-1.);vec4 p=mix(vec4(c.bg,K.wz),vec4(c.gb,K.xy),step(c.b,c.g));vec4 q=mix(vec4(p.xyw,c.r),vec4(c.r,p.yzx),step(p.x,c.r));float d=q.x-min(q.w,q.y);float e=1.0e-10;return vec3(abs(q.z+(q.w-q.y)/(6.*d+e)),d/(q.x+e),q.x);}\nvec3 hsv2rgb(vec3 c){vec4 K=vec4(1.,2./3.,1./3.,3.);vec3 p=abs(fract(c.xxx+K.xyz)*6.-K.www);return c.z*mix(K.xxx,clamp(p-K.xxx,0.,1.),c.y);}\n';
  function heroLookMat(m, U) {
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, { uRim: U.rim, uHue: U.hue, uMix: U.mix, uGlow: U.glow, uGcol: U.gcol });
      sh.fragmentShader = 'uniform vec3 uRim; uniform float uHue; uniform float uMix; uniform float uGlow; uniform vec3 uGcol;\n' + HSV + sh.fragmentShader
        .replace('#include <map_fragment>', `#include <map_fragment>
  { vec3 hsv = rgb2hsv(diffuseColor.rgb); float skin = step(.03, hsv.x) * step(hsv.x, .15);
    gGlowW = smoothstep(.5, .9, hsv.y) * smoothstep(.3, .75, hsv.z) * (1. - skin); gGlowC = diffuseColor.rgb; }`)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += uRim * pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 2.6) + gGlowC * uGlow * gGlowW;');
    };
    m.customProgramCacheKey = () => 'herolook3';
  }
  function outlineMat(U) {
    const om = new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.BackSide, toneMapped: false });
    om.onBeforeCompile = (sh) => { sh.uniforms.uOW = U.ow; sh.vertexShader = 'uniform float uOW;\n' + sh.vertexShader.replace('#include <skinning_vertex>', '#include <skinning_vertex>\n transformed += normalize(objectNormal) * uOW;'); };
    om.customProgramCacheKey = () => 'outline1'; om.userData.outline = true; return om;
  }

  class Actor {
    constructor(tpl, targetH, rimCol) {
      this.tpl = tpl; this.o = SkeletonUtils.clone(tpl.scene);
      this.mats = []; this.wmats = [];
      const hero = isHeroKey(tpl.key || '') && !tpl.fallback;
      if (hero) this.U = { rim: { value: new THREE.Color() }, hue: { value: -1 }, mix: { value: 1 }, glow: { value: 0 }, gcol: { value: new THREE.Color() }, ow: { value: tpl.h * .0045 } };
      const outl = [];
      this.o.traverse(m => {
        if (!m.isMesh) return; m.material = m.material.clone();
        if (m.material.userData.weapon) { if (hero && m.material.map) { m.material.emissiveMap = m.material.map; m.material.emissive.set(0); } this.wmats.push(m.material); return; }
        if (hero) { heroLookMat(m.material, this.U); if (m.isSkinnedMesh) outl.push(m); }
        else if (!m.material.emissiveMap) addRim(m.material, rimCol || 0x7a1810);
        this.mats.push(m.material);
      });
      if (hero) { this.look = true; this.lookG = -1; }
      this.root = new THREE.Group(); this.yawG = new THREE.Group();
      this.root.add(this.yawG); this.yawG.add(this.o);
      this.setH(targetH);
      this.mixer = new THREE.AnimationMixer(this.o); this.cur = null; this.curK = ''; this.yaw = 0; this.flashC = new THREE.Color();
      scene.add(this.root); this.play('idle');
    }
    setH(h) { if (this.H === h) return; this.H = h; const s = h / this.tpl.h; this.sc = s; this.o.scale.setScalar(s); this.o.position.y = -this.tpl.minY * s; }
    play(k, { once = false, speed = 1, fade = .15, force = false } = {}) {
      const list = this.tpl.clips[k] || (k === 'attack' || k === 'hit' ? null : this.tpl.clips.idle);
      if (!list) return null;
      if (this.curK === k && !once && !force) { if (this.cur) this.cur.timeScale = speed; return this.cur; }
      const clip = list[(Math.random() * list.length) | 0];
      const a = this.mixer.clipAction(clip); a.reset(); a.enabled = true;
      a.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity); a.clampWhenFinished = once; a.timeScale = speed;
      if (this.cur && this.cur !== a) { a.crossFadeFrom(this.cur, fade, false); }
      a.play(); this.cur = a; this.curK = k; this.clipDur = clip.duration; return a;
    }
    flash(r, g, b, k) { for (const m of this.mats) { m.emissive.setRGB(r * k, g * k, b * k); } }
    setGrade(g, key) {
      const U = this.U; if (!U) return; this.lookG = g;
      const col = new THREE.Color(GRADE_COL[g]), own = /-6$/.test(key);
      // 원본 색 그대로: 텍스처의 채도 높은 장식만 자기 색으로 빛나게, 테두리는 은은한 림라이트로 배경과 분리
      U.mix.value = 0; U.glow.value = [0, .12, .35, .4, .45, .5, .55][g];
      U.rim.value.set(0xffd2c0).lerp(col, .35).multiplyScalar(.32);
      for (const m of this.wmats) if (m.emissiveMap) m.emissive.set(1, 1, 1).multiplyScalar([0, .1, .35, .45, .55, .65, .8][g]);
      this.wantWings = g >= 6;
    }
    alpha(a) { for (const m of this.mats) { const t = a < .99; if (m.transparent !== t) { m.transparent = t; m.needsUpdate = true; } m.opacity = a; } }
    faceTo(dx, dz, dt, rate = 12) { if (Math.abs(dx) + Math.abs(dz) < 1e-4) return; const y = Math.atan2(dx, dz); let d = y - this.yaw; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; this.yaw += d * Math.min(1, dt * rate); this.yawG.rotation.y = this.yaw; }
    dispose() { scene.remove(this.root); this.mixer.stopAllAction(); }
    reset(h, rimCol) {
      this.root.visible = true; this.root.rotation.set(0, 0, 0); this.root.position.set(0, 0, 0);
      this.mixer.stopAllAction(); this.cur = null; this.curK = ''; this.H = -1; this.setH(h);
      for (const m of this.mats) { if (m.userData.rim) m.userData.rim.value.set(rimCol); m.emissive.setRGB(0, 0, 0); }
      this.play('idle'); return this;
    }
  }
  // 액터 풀: 몬스터가 생길 때마다 스켈레톤 복제/폐기하던 것을 재사용으로 (후반 빠른 처치 시 GC 멈춤 방지)
  const POOL = {};
  function getActor(key, h, rimCol) { const p = POOL[key]; if (p && p.length) return p.pop().reset(h, rimCol); const t = TPL[key]; return t ? new Actor(t, h, rimCol) : null; }
  function release(key, a) { a.root.visible = false; a.mixer.stopAllAction(); a.cur = null; a.curK = ''; const p = POOL[key] || (POOL[key] = []); if (p.length < 12) p.push(a); else a.dispose(); }

  // ---------- 화면 ↔ 지면 ----------
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit = new THREE.Vector3();
  let SX = 0, SY = 0;
  function ground(x, y) { // 2D 월드좌표 → 2D 아핀으로 화면 → 지면으로 역투영 (2D 이펙트와 발밑이 정확히 일치)
    const px = (x - cam.x) * Zp + W / 2 + SX, py = (y - cam.y) * Zp * G3.K + H / 2 + SY;
    ndc.set(px / W * 2 - 1, -(py / H) * 2 + 1); ray.setFromCamera(ndc, camera);
    return ray.ray.intersectPlane(plane, hit) ? hit.clone() : new THREE.Vector3(x / 100, 0, y / 100);
  }

  // ---------- 상태 ----------
  let curMap = -1, heroA = null, heroKey = '', lastAct = null, lastHP = null, prevHX = 0, prevHY = 0, lw = 0, lh = 0, ldpr = 0, lowfx = null;
  const mobA = new Map();
  let composer = null, bloom = null, gradeP = null;
  function setupComposer() {
    composer = new EffectComposer(rd);
    composer.addPass(new RenderPass(scene, camera));
    bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), .45, .45, .9); composer.addPass(bloom);
    composer.addPass(new OutputPass());
    composer.addPass(gradeP = new ShaderPass({
      uniforms: { tDiffuse: { value: null }, uT: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform sampler2D tDiffuse; uniform float uT; varying vec2 vUv; float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233)) + uT) * 43758.5453); }\n void main(){ vec4 c = texture2D(tDiffuse, vUv); vec3 col = c.rgb;\n  col = mix(vec3(dot(col, vec3(.299, .587, .114))), col, 1.06);\n  col = (col - .5) * 1.08 + .5;\n  vec2 d = vUv - .5; col *= 1. - dot(d, d) * .9;\n  col += (h(vUv * 913.) - .5) * .025;\n  gl_FragColor = vec4(max(col, 0.), c.a); }'
    }));
  }
  setupComposer();
  const clock = { last: performance.now() };

  // ---------- 주인공 이펙트: 발밑 룬 원, 떠오르는 빛 입자, 6등급 붉은 달 후광 ----------
  const moonTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d');
    let g = x.createRadialGradient(128, 128, 50, 128, 128, 128); g.addColorStop(0, 'rgba(255,40,50,.55)'); g.addColorStop(.4, 'rgba(255,20,40,.18)'); g.addColorStop(1, 'rgba(120,0,10,0)'); x.fillStyle = g; x.fillRect(0, 0, 256, 256);
    g = x.createRadialGradient(118, 112, 4, 128, 128, 62); g.addColorStop(0, 'rgba(255,120,110,1)'); g.addColorStop(.5, 'rgba(210,10,30,1)'); g.addColorStop(1, 'rgba(110,0,12,1)'); x.fillStyle = g; x.beginPath(); x.arc(128, 128, 60, 0, 7); x.fill();
    x.strokeStyle = 'rgba(255,190,170,.95)'; x.lineWidth = 3; x.beginPath(); x.arc(128, 128, 61, 0, 7); x.stroke();
    x.strokeStyle = 'rgba(255,60,70,.8)'; x.lineWidth = 2; x.beginPath(); x.arc(128, 128, 78, 0, 7); x.stroke();
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  })();
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: moonTex, transparent: true, depthWrite: false, toneMapped: false })); halo.visible = false; scene.add(halo);
  // 원본처럼 몸 주변에 감도는 등급색 기운 (작은 불씨가 피어오름)
  const PN = 40, pPos = new Float32Array(PN * 3), pSt = Array.from({ length: PN }, () => ({ a: Math.random() * 6.28, r: .25 + Math.random() * .55, t: Math.random(), s: .6 + Math.random() }));
  const pGeo = new THREE.BufferGeometry(); pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  const pts = new THREE.Points(pGeo, new THREE.PointsMaterial({ map: glowTex, size: .1, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })); pts.frustumCulled = false; scene.add(pts);
  // 바이퍼: 원본처럼 주위를 도는 영혼 구체
  const orbs = [0, 1, 2, 3].map(() => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })); s.visible = false; scene.add(s); return s; });
  const orbCore = orbs.map(() => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, color: 0xffffff })); s.visible = false; scene.add(s); return s; });
  // 6등급 핏빛 날개 (Tripo 모델을 좌우로 나눠 펄럭임)
  let WINGS = null, wingsP = null;
  function loadWings() {
    if (wingsP || !AVAIL.has('wings6')) return wingsP;
    return wingsP = loadGLB(A('wings6')).then(g => {
      const sc = g.scene; sc.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(sc), c = box.getCenter(new THREE.Vector3()), sz = box.getSize(new THREE.Vector3());
      const piv = new THREE.Vector3(0, 0, 0); // Tripo: 날개 중앙 뿌리가 원점
      const root = new THREE.Group(); root.name = 'wings';
      const halves = { L: new THREE.Group(), R: new THREE.Group() }; halves.L.name = 'wingL'; halves.R.name = 'wingR'; root.add(halves.L, halves.R);
      sc.traverse(o => {
        if (!o.isMesh) return;
        const geo = o.geometry.clone().applyMatrix4(o.matrixWorld).toNonIndexed(); geo.translate(-piv.x, -piv.y, -piv.z); geo.scale(1 / sz.x, 1 / sz.x, 1 / sz.x);
        const P = geo.attributes.position, names = Object.keys(geo.attributes), out = { L: {}, R: {} };
        for (const n of names) { out.L[n] = []; out.R[n] = []; }
        for (let t = 0; t < P.count; t += 3) {
          const cx = P.getX(t) + P.getX(t + 1) + P.getX(t + 2), side = cx < 0 ? 'L' : 'R';
          for (const n of names) { const at = geo.attributes[n], k = at.itemSize; for (let v = 0; v < 3; v++) for (let j = 0; j < k; j++) out[side][n].push(at.array[(t + v) * k + j]); }
        }
        const m = o.material.clone(); m.side = THREE.DoubleSide; if (m.map) { m.emissiveMap = m.map; m.emissive = new THREE.Color(.16, .04, .04); } m.userData.wing = true;
        for (const sd of ['L', 'R']) {
          const g2 = new THREE.BufferGeometry(); for (const n of names) g2.setAttribute(n, new THREE.Float32BufferAttribute(out[sd][n], geo.attributes[n].itemSize));
          const me = new THREE.Mesh(g2, m); me.castShadow = true; me.frustumCulled = false; halves[sd].add(me);
        }
      });
      WINGS = root; return root;
    }).catch(e => { console.warn('[3D] 날개 로드 실패', e); });
  }
  const _bm = new THREE.Matrix4(), _wm = new THREE.Matrix4();
  function attachWingsTo(actor) {
    if (!WINGS || actor.wings) return;
    let sp = null; for (const re of [/spine2$/i, /spine1$/i, /spine$/i]) { actor.o.traverse(o => { if (!sp && o.isBone && re.test(o.name.replace(/^mixamorig[:_]?/i, ''))) sp = o; }); if (sp) break; }
    if (!sp) return;
    // 바인드 포즈 기준으로 등 뒤에 배치: 템플릿에서 척추뼈 대비 상대 행렬을 한 번 계산
    const tpl = actor.tpl;
    if (!tpl.wingRel) {
      tpl.scene.traverse(o => { if (o.isSkinnedMesh) o.skeleton.pose(); }); tpl.scene.updateMatrixWorld(true);
      let ts = null; tpl.scene.traverse(o => { if (!ts && o.isBone && o.name === sp.name) ts = o; });
      const p = new THREE.Vector3(); ts.getWorldPosition(p);
      const box = new THREE.Box3().setFromObject(tpl.scene, true), h = tpl.h, rs = new THREE.Vector3(); tpl.scene.getWorldScale(rs);
      const want = new THREE.Matrix4().compose(new THREE.Vector3(p.x, p.y - h * .12, p.z - h * .08), new THREE.Quaternion(), new THREE.Vector3(h * 1.25, h * 1.25, h * 1.25));
      tpl.wingRel = _bm.copy(ts.matrixWorld).invert().multiply(want).clone();
    }
    const w = WINGS.clone(true); w.matrixAutoUpdate = true; tpl.wingRel.decompose(w.position, w.quaternion, w.scale); w.rotateY(Math.PI);
    sp.add(w); actor.wings = w; actor.wL = w.getObjectByName('wingL'); actor.wR = w.getObjectByName('wingR');
  }
  let headB = null, headFor = null;
  const _hv = new THREE.Vector3(), _cd = new THREE.Vector3();
  function updHeroFX(g, dt, H, grade, cls) {
    const col = GRADE_COL[grade];
    // 날개
    if (heroA) {
      if (heroA.wantWings) { if (!WINGS) loadWings(); else attachWingsTo(heroA); }
      if (heroA.wings) {
        heroA.wings.visible = !!heroA.wantWings;
        const atk = heroA.curK === 'attack' ? 1 : 0, sp = 2.1 + atk * 2.5, f = Math.sin(T * sp);
        const open = .32 + f * (.16 + atk * .1), lift = Math.sin(T * sp + .6) * .1;
        if (heroA.wL) { heroA.wL.rotation.set(0, open, lift); }
        if (heroA.wR) { heroA.wR.rotation.set(0, -open, -lift); }
      }
    }
    // 피어오르는 기운
    const n = [0, 0, 14, 20, 26, 32, 40][grade];
    for (let i = 0; i < PN; i++) {
      const p = pSt[i]; if (i >= n) { pPos[i * 3 + 1] = -99; continue; }
      p.t += dt * .45 * p.s; if (p.t > 1) { p.t = 0; p.a = Math.random() * 6.28; p.r = .25 + Math.random() * .55; }
      const rr = p.r * H * .32 * (1 - p.t * .4), a = p.a + p.t * 2;
      pPos[i * 3] = g.x + Math.cos(a) * rr; pPos[i * 3 + 1] = H * (.1 + p.t * .95); pPos[i * 3 + 2] = g.z + Math.sin(a) * rr * .7;
    }
    pGeo.attributes.position.needsUpdate = true; pts.material.color.set(col).multiplyScalar(1.4); pts.material.size = H * .055;
    // 바이퍼 영혼 구체
    const showOrb = cls === 'viper' && grade >= 2;
    orbs.forEach((s, i) => {
      s.visible = orbCore[i].visible = showOrb && i < (grade >= 5 ? 4 : 3); if (!s.visible) return;
      const a = T * 1.3 + i * Math.PI * 2 / 3.5, r = H * .48;
      s.position.set(g.x + Math.cos(a) * r, H * (.62 + Math.sin(T * 2.4 + i) * .08), g.z + Math.sin(a) * r * .6);
      s.material.color.set(col).multiplyScalar(1.1); s.scale.setScalar(H * .1); orbCore[i].position.copy(s.position); orbCore[i].scale.setScalar(H * .035);
    });
    // 6등급: 머리 뒤 붉은 달
    halo.visible = grade >= 6 && !!heroA;
    if (halo.visible) {
      if (headFor !== heroA) { headFor = heroA; headB = null; heroA.o.traverse(o => { if (!headB && o.isBone && /head$/i.test(o.name.replace(/^mixamorig[:_]?/i, ''))) headB = o; }); }
      if (headB) headB.getWorldPosition(_hv); else _hv.set(g.x, H * .9, g.z);
      camera.getWorldDirection(_cd); _hv.addScaledVector(_cd, H * .4); _hv.y += H * .1;
      halo.position.copy(_hv); const s = H * (.5 + Math.sin(T * 2) * .015); halo.scale.set(s, s, 1);
    }
  }

  const HERO_SC = .92, MOB_SC = { ghoul: .78, gargoyle: .72, brute: .7, boss: .62 };
  function heroTarget() { const C = CH(); return C.h * G3.HF * MSC * HERO_SC; }

  function updHero(dt) {
    const C = CH(), key = heroModel(C);
    if (key !== heroKey) {
      heroKey = key; const tp = TPL[key];
      if (!tp) { loadTpl(key); if (!heroA) return; }
      else { if (heroA) release(heroA.key, heroA); heroA = getActor(key, heroTarget(), 0x8a3a2c); heroA.key = key; lastAct = null; }
    }
    if (!heroA) return;
    if (TPL[key] && heroA.tpl !== TPL[key]) { release(heroA.key, heroA); heroA = getActor(key, heroTarget(), 0x8a3a2c); heroA.key = key; }
    if (heroA.look && heroA.lookG !== C.g) heroA.setGrade(C.g, heroA.key);
    heroA.setH(heroTarget());
    const h = hero, v = h._v || { x: h.x, y: h.y, rot: 0, sx: 1, sy: 1 };
    const g = ground(v.x, h.y); heroA.root.position.set(g.x, Math.max(0, (h.y - v.y)) * G3.HF, g.z);
    heroA.root.rotation.z = -(v.rot || 0) * .55;
    heroA.o.scale.set(heroA.sc * (v.sx || 1) * Math.sign(v.sx || 1), heroA.sc * (v.sy || 1), heroA.sc * Math.abs(v.sx || 1));
    // 방향
    const a = h.act, vx = h.x - prevHX, vy = h.y - prevHY; prevHX = h.x; prevHY = h.y;
    if (a && a.ang != null) heroA.faceTo(Math.cos(a.ang), Math.sin(a.ang), dt, 20);
    else if (Math.hypot(vx, vy) > .5) heroA.faceTo(vx, vy, dt, 14);
    else { const tg = (typeof nearest === 'function') ? nearest(h.x, h.y, 700) : null; if (tg) heroA.faceTo(tg.x - h.x, tg.y - h.y, dt, 6); else heroA.faceTo(h.face, .25, dt, 4); }
    // 애니메이션
    if (a) {
      if (a !== lastAct || (a.st !== lastAct._st)) { lastAct = a; a._st = a.st; const dur = Math.max(.12, a.dur || .4); const cl = heroA.tpl.clips.attack; if (cl) { const c0 = cl[0], ha = (c0.userData && c0.userData.hitAt) || c0.duration * .5, gh = (a.hits && a.hits[0] != null ? a.hits[0] : dur * .5) - (a.t || 0); heroA.play('attack', { once: true, speed: Math.min(4, Math.max(.8, ha / Math.max(.08, gh))), fade: .05 }); } }
    } else { lastAct = null; if (h.state === 'run' || h.mv) heroA.play('run', { speed: 1.1 }); else heroA.play(heroA.tpl.clips.combat ? 'combat' : 'idle'); }
    const fl = h.hitT > 0 ? 1 : (h.flashT > 0 ? .4 : 0); heroA.flash(1, .25, .2, fl * .22);
    heroL.position.set(g.x, 3.4, g.z + 1.2);
    heroL.intensity = (buff.frenzy > 0 ? 30 : 18) * (.92 + Math.sin(T * 7) * .05);
    heroL.color.set(buff.frenzy > 0 ? 0xff3040 : 0xffb090);
    updHeroFX(g, dt, heroTarget(), C.g, C.id);
    return g;
  }

  function updMobs(dt) {
    const seen = new Set();
    for (const m of mobs) {
      seen.add(m);
      let A2 = mobA.get(m); const t = MT[m.type];
      if (!A2) { if (!MDEF[m.type]) continue; const tp = TPL[m.type]; if (!tp) { loadTpl(m.type); continue; } A2 = getActor(m.type, t.h * G3.HF * MSC * (MOB_SC[m.type] || .75), m.boss ? 0xa01020 : 0x701410); A2.key = m.type; mobA.set(m, A2); A2.faceTo(hero.x - m.x, hero.y - m.y, 1, 99); }
      const v = m._v || { x: m.x, y: m.y, rot: 0, sy: 1, a: 1 };
      const g = ground(v.x, m.y);
      A2.root.position.set(g.x, Math.max(-.6, (m.y - v.y)) * G3.HF, g.z);
      A2.root.rotation.z = -(v.rot || 0) * .5;
      A2.o.scale.set(A2.sc, A2.sc * (v.sy || 1), A2.sc);
      if (!m.dead) A2.faceTo(hero.x - m.x, hero.y - m.y, dt, m.boss ? 4 : 8);
      if (m.dead) { if (A2.curK !== 'die') { if (!A2.play('die', { once: true, speed: 2.2, fade: .06 })) A2.curK = 'die'; } if (!A2.tpl.clips.die) A2.root.rotation.x = Math.min(1.4, (m.dt || 0) * 4); }
      else if (m.stun > 0 && A2.tpl.clips.hit) A2.play('hit', { once: A2.curK !== 'hit', speed: 1.6, fade: .05 });
      else if (m.lunge > 0) { if (A2.curK !== 'attack') { const c0 = (A2.tpl.clips.attack || [])[0], ha = c0 && c0.userData && c0.userData.hitAt || .3; A2.play('attack', { once: true, speed: Math.min(3, Math.max(.8, ha / .14)), fade: .05 }); } }
      else if (m.moving) A2.play('run', { speed: m.type === 'brute' || m.boss ? .8 : 1.15 });
      else if (A2.curK !== 'attack' || !A2.cur || !A2.cur.isRunning()) A2.play('idle');
      A2.flash(1, .35, .3, m.hitT > 0 && !m.dead ? .55 : 0);
      { const av = Math.max(0, Math.min(1, v.a == null ? 1 : v.a)); if (m.dead) A2.root.position.y -= (1 - av) * 1.1; else if (av < 1) A2.o.scale.multiplyScalar(.5 + .5 * av); }
      A2.mixer.update(dt * (m.boss ? .9 : 1));
      if (m.boss && !m.dead) { bossL.position.set(g.x, 3.5, g.z); bossL.intensity = 40 + Math.sin(T * 3) * 8; }
    }
    if (!boss) bossL.intensity *= .9;
    for (const [m, A2] of mobA) if (!seen.has(m)) { release(A2.key, A2); mobA.delete(m); }
  }

  // ---------- 자동 화질: 프레임이 계속 느리면 해상도/그림자/블룸을 단계적으로 낮춘다 ----------
  // Q0: 고화질(해상도 ≤1.25x), Q1: 1x, Q2: 블룸 끔 + 그림자 갱신 줄임, Q3: 내부 해상도 75%
  // 판단은 GPU 타이머(실제 렌더 시간)로 한다. 프레임 간격은 탭 스로틀/절전모드에도 느려져서 오판하기 쉽다.
  // 단계 전환은 셰이더 재컴파일이 없는 설정만 바꾼다.
  const QK = 'bloodmoon-q3d';
  let Q = Math.max(0, Math.min(3, +(localStorage.getItem(QK) || 0) || 0)), qGood = 0, qUps = 0, qBad = 0;
  const gl = rd.getContext(), tq = gl.getExtension && gl.getExtension('EXT_disjoint_timer_query_webgl2');
  const tqs = []; let tqCur = null, tqFrame = 0, gAcc = 0, gN = 0, fAcc = 0, fN = 0, fT = 0;
  function gpuBegin() { if (!tq || tqCur || tqs.length > 4 || (tqFrame++ % 6)) return; tqCur = gl.createQuery(); gl.beginQuery(tq.TIME_ELAPSED_EXT, tqCur); }
  function gpuEnd() {
    if (tqCur) { gl.endQuery(tq.TIME_ELAPSED_EXT); tqs.push(tqCur); tqCur = null; }
    while (tqs.length) {
      const qq = tqs[0]; if (!gl.getQueryParameter(qq, gl.QUERY_RESULT_AVAILABLE)) break;
      const ok = !gl.getParameter(tq.GPU_DISJOINT_EXT), ns = gl.getQueryParameter(qq, gl.QUERY_RESULT);
      tqs.shift(); gl.deleteQuery(qq); if (ok) { gAcc += ns / 1e6; gN++; }
    }
  }
  function setQ(v, why) { Q = v; qGood = qBad = 0; try { localStorage.setItem(QK, Q); } catch { } console.info('[3D] 화질 Q' + Q, why); }
  function qualityTick(raw) {
    if (raw > 250 || document.hidden) return;
    fAcc += raw; fN++; fT += raw;
    if (fT < 3000) return;
    const favg = fAcc / fN; fAcc = fN = fT = 0;
    if (tq && gN >= 5) {
      const g = gAcc / gN; gAcc = gN = 0; G3.gpuMs = g;
      if (g > 11 && Q < 3) { if (++qBad >= 2) setQ(Q + 1, 'GPU ' + g.toFixed(1) + 'ms'); }
      else if (g < 4.5 && Q > 0 && qUps < 1) { qBad = 0; if (++qGood >= 4) { qUps++; setQ(Q - 1, 'GPU ' + g.toFixed(1) + 'ms'); } }
      else { qBad = 0; qGood = 0; }
    } else if (!tq) { // 타이머 미지원: 아주 느린 상태가 오래 지속될 때만 Q2까지
      if (favg > 34 && Q < 2) { if (++qBad >= 3) setQ(Q + 1, 'frame ' + favg.toFixed(1) + 'ms'); } else qBad = 0;
    }
  }
  let ctxLost = false, fc = 0;
  rd.domElement.addEventListener('webglcontextlost', (e) => { e.preventDefault(); ctxLost = true; G3.ready = false; rd.domElement.style.visibility = 'hidden'; document.body.classList.remove('g3on'); console.warn('[3D] GPU 컨텍스트 손실 → 2D로 계속'); });
  rd.domElement.addEventListener('webglcontextrestored', () => { ctxLost = false; lw = 0; lowfx = null; rd.domElement.style.visibility = ''; G3.ready = true; document.body.classList.add('g3on'); console.info('[3D] GPU 복구'); });

  function frame(sx, sy) {
    if (ctxLost) return;
    const now = performance.now(); const raw = now - clock.last; let dt = Math.min(.05, raw / 1000); clock.last = now;
    qualityTick(raw);
    if (typeof hitStop !== 'undefined' && hitStop > 0) dt *= .12;
    SX = sx || 0; SY = sy || 0;
    // 크기
    const q = S.lowfx ? Math.max(2, Q) : Q, dr = devicePixelRatio || 1;
    const dpr = q === 0 ? Math.min(1.25, dr) : q === 3 ? .75 : Math.min(1, dr);
    if (W !== lw || H !== lh || dpr !== ldpr) { lw = W; lh = H; ldpr = dpr; rd.setPixelRatio(dpr); rd.setSize(W, H, false); composer.setPixelRatio(dpr); composer.setSize(W, H); camera.aspect = W / Math.max(1, H); camera.updateProjectionMatrix(); }
    // 그림자는 끄지 않고(끄면 셰이더 전체 재컴파일) 저화질에서는 3프레임에 한 번만 갱신
    const shs = q === 0 ? 2048 : 1024; if (moon.shadow.mapSize.x !== shs) { moon.shadow.mapSize.set(shs, shs); if (moon.shadow.map) { moon.shadow.map.dispose(); moon.shadow.map = null; } }
    fc++; rd.shadowMap.autoUpdate = q < 2; if (q >= 2 && fc % 3 === 0) rd.shadowMap.needsUpdate = true;
    // 맵
    if (mapIdx !== curMap) { const want = mapIdx; loadMap(want).then(gp => { if (mapIdx === want) { mapG.forEach(m => m && (m.visible = false)); gp.visible = true; curMap = want; } }); if (curMap < 0) return; }
    // 카메라: 화면 중심의 투영이 2D 아핀(가로 Zp, 세로 Zp*K)과 일치
    const tx = (cam.x - SX / Zp) / 100, tz = (cam.y - SY / (Zp * G3.K)) / 100;
    const D = (H / 2) / (Math.tan(FOV * Math.PI / 360) * Zp * 100);
    camera.position.set(tx, Math.sin(TILT) * D, tz + Math.cos(TILT) * D); camera.lookAt(tx, 0, tz); camera.far = D * 3 + 40; camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    moon.position.set(tx - 9, 20, tz - 12); moon.target.position.set(tx, 0, tz); moon.target.updateMatrixWorld();
    // 혈월 분위기
    const mk = buff.moon > 0 ? Math.min(1, buff.moon, (20 - buff.moon) * 2) : 0;
    scene.background.copy(BG).lerp(BGM, mk); scene.fog.color.copy(scene.background);
    hemi.color.setRGB(.7, .54 - mk * .3, .63 - mk * .35); hemi.intensity = .8 - mk * .25; moon.color.setRGB(1, .69 - mk * .45, .69 - mk * .45); moon.intensity = 1.7 - mk * .5;
    // 화로
    const near = [];
    for (const f of flames) {
      if (!f.grp.visible) continue; const k = .85 + Math.sin(T * 9 + f.ph) * .08 + Math.sin(T * 23 + f.ph * 2) * .06;
      f.L.intensity = 24 * k; f.gl.material.opacity = .32 * k; f.d = (f.L.pos.x - tx) ** 2 + (f.L.pos.z - tz) ** 2; near.push(f);
      f.fs.forEach((s, i) => { const w = .55 + Math.sin(T * (13 + i * 4) + f.ph + i) * .12; s.scale.set(w, 1.1 + Math.sin(T * (11 + i * 3) + i) * .25, 1); s.material.rotation = Math.sin(T * 5 + i + f.ph) * .12; });
    }
    near.sort((a, b) => a.d - b.d);
    bzL.forEach((L, i) => { const f = near[i]; if (f) { L.position.copy(f.L.pos); L.intensity = f.L.intensity; } else L.intensity = 0; });
    updHero(dt); updMobs(dt);
    if (heroA) heroA.mixer.update(dt);
    const useBloom = q < 2;
    if (bloom) bloom.enabled = useBloom;
    if (gradeP) gradeP.uniforms.uT.value = (fc % 64) * .37;
    gpuBegin();
    if (!useBloom) rd.render(scene, camera); else composer.render();
    gpuEnd();
  }

  // 시작: 현재 맵 + 현재 클래스 + 몬스터 3종 로드 후 활성화
  const C0 = CH();
  Promise.all([loadMap(mapIdx), loadTpl(heroModel(C0)), loadTpl('ghoul'), loadTpl('gargoyle'), loadTpl('brute')]).then(async () => {
    // 시작 맵을 보이게 한 상태로 전체 셰이더 예열 (첫 프레임 멈춤 제거)
    const m0 = mapG[mapIdx]; if (m0) { m0.visible = true; curMap = mapIdx; await warmObj(m0); }
    G3.frame = frame; G3.ready = true; G3.scene = scene; G3.camera = camera; G3.TPL = TPL; G3.POOL = POOL; G3.q = () => Q;
    document.body.classList.add('g3on');
    // 보스와 다른 맵은 게임이 한가할 때 미리 받아 예열
    const idle = (fn, t) => setTimeout(() => (window.requestIdleCallback ? requestIdleCallback(fn, { timeout: 4000 }) : fn()), t);
    idle(() => loadTpl('boss'), 1500);
    idle(() => { const o = mapIdx ? 0 : 1; loadMap(o).then(g => warmObj(g)); }, 6000);
    console.info('[3D] ready');
  }).catch(e => { console.warn('[3D] 로드 실패, 2D로 계속', e); });
}
