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
import { attachWeapons, setWeaponModel } from './weapons.js?v=3d2';

const QS = new URLSearchParams(location.search);
const TILT = 52 * Math.PI / 180, FOV = 24, MSC = 1.0; // 카메라 기울기, 화각, 모델 크기 보정
const G3 = window.G3 = { ready: false, K: Math.sin(TILT), HF: 1 / (100 * Math.cos(TILT)), frame() { } };
const VER = '3d2';
const A = (n) => (window.__ASSET && window.__ASSET[n]) || ('m3d2/' + n + '.glb?v=' + VER);

function hasGL() { try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; } }
if (QS.get('3d') === '0' || !hasGL()) { console.info('[3D] off'); } else boot();

function boot() {
  const view = document.getElementById('view');
  const rd = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  rd.domElement.id = 'g3';
  Object.assign(rd.domElement.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', display: 'block', pointerEvents: 'none' });
  view.insertBefore(rd.domElement, view.firstChild);
  rd.outputColorSpace = THREE.SRGBColorSpace;
  rd.toneMapping = THREE.ACESFilmicToneMapping; rd.toneMappingExposure = 1.0;
  rd.shadowMap.enabled = true; rd.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const BG = new THREE.Color(0x0b0306), BGM = new THREE.Color(0x2a0207);
  scene.background = BG.clone();
  scene.fog = new THREE.Fog(0x0d0408, 30, 70);
  const camera = new THREE.PerspectiveCamera(FOV, 16 / 9, 1, 160);

  // ---------- 조명 ----------
  const hemi = new THREE.HemisphereLight(0xb48aa0, 0x2a1010, .8); scene.add(hemi);
  const amb = new THREE.AmbientLight(0x3a2228, .55); scene.add(amb);
  const moon = new THREE.DirectionalLight(0xffb0b0, 1.7);
  moon.castShadow = true; moon.shadow.mapSize.set(2048, 2048); moon.shadow.bias = -.0006; moon.shadow.normalBias = .02;
  Object.assign(moon.shadow.camera, { left: -15, right: 15, top: 15, bottom: -15, near: 1, far: 70 });
  scene.add(moon, moon.target);
  const heroL = new THREE.PointLight(0xff9a80, 12, 7, 1.6); scene.add(heroL);
  const bossL = new THREE.PointLight(0xff1030, 0, 12, 1.4); scene.add(bossL);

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
    const L = new THREE.PointLight(0xff6a24, 24, 9, 1.6); L.position.set(x, 2.3, z); group.add(L);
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
  function prepTemplate(g, name, fallback) {
    const root = g.scene;
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root, true);
    root.traverse(o => {
      if (!o.isMesh) return; o.castShadow = true; o.receiveShadow = false; o.frustumCulled = false;
      const old = o.material;
      const m = new THREE.MeshStandardMaterial({ map: old.map || null, normalMap: old.normalMap || null, roughness: Math.min(.85, old.roughness ?? .7), metalness: Math.min(.5, old.metalness ?? .1) });
      if (old.color && !old.map) m.color.copy(old.color);
      if (fallback) { // 임시(KayKit) 모델은 톤을 어둡고 붉게
        m.color.setRGB(name === 'gargoyle' ? .55 : .8, name === 'gargoyle' ? .45 : .6, name === 'gargoyle' ? .5 : .62);
        if (/eye/i.test(o.name)) { m.emissive.set(0xff1020); m.emissiveIntensity = 5; m.color.set(0); }
      }
      o.material = m;
    });
    const clips = pickClips(g.animations || []);
    const pref = ATK_PREF[name]; if (pref) { const c = (g.animations || []).filter(a => pref.includes(a.name)); if (c.length) clips.attack = c; }
    { const ci = (g.animations || []).filter(a => IDLE_PREF.includes(a.name)); if (ci.length) { clips.idle = ci; clips.combat = ci; } }
    if (!fallback && clips.attack) clips.attack = clips.attack.filter(a => a.name !== 'slash' || !pref).map(c => strikeSegment(root, c));
    if (!fallback && clips.die) clips.die = clips.die.map(c => c.duration > 3 ? THREE.AnimationUtils.subclip(c, c.name + '_s', 0, Math.ceil(2.4 * 30), 30) : c);
    const h = Math.max(.01, box.max.y - box.min.y);
    if (!fallback) attachWeapons(root, name, h);
    return { scene: root, h, minY: box.min.y, clips, anims: g.animations || [], fallback };
  }
  function loadTpl(key) {
    if (TPP[key]) return TPP[key];
    const [file, fb] = MDEF[key];
    const wp = /^(blood|akasha|carnage|viper)$/.test(key) ? loadGLB(A('w_' + key)).then(w => setWeaponModel(key, w.scene)).catch(() => { }) : Promise.resolve();
    return TPP[key] = wp.then(() => loadGLB(A(file))).then(g => prepTemplate(g, key, false))
      .catch(() => loadGLB(fb).then(g => prepTemplate(g, key, true)))
      .then(t => (TPL[key] = t));
  }

  // ---------- 액터 ----------
  function addRim(m, col, pow = 2.4) {
    m.userData.rim = { value: new THREE.Color(col) };
    m.onBeforeCompile = (sh) => { sh.uniforms.uRim = m.userData.rim; sh.fragmentShader = 'uniform vec3 uRim;\n' + sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += uRim * pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), ' + pow.toFixed(2) + ');'); };
    m.customProgramCacheKey = () => 'rim' + pow;
  }
  class Actor {
    constructor(tpl, targetH, rimCol) {
      this.tpl = tpl; this.o = SkeletonUtils.clone(tpl.scene);
      this.mats = [];
      this.o.traverse(m => { if (m.isMesh) { m.material = m.material.clone(); if (!m.material.emissiveMap && !m.material.userData.weapon) addRim(m.material, rimCol || 0x7a1810); this.mats.push(m.material); } });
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
    alpha(a) { for (const m of this.mats) { const t = a < .99; if (m.transparent !== t) { m.transparent = t; m.needsUpdate = true; } m.opacity = a; } }
    faceTo(dx, dz, dt, rate = 12) { if (Math.abs(dx) + Math.abs(dz) < 1e-4) return; const y = Math.atan2(dx, dz); let d = y - this.yaw; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; this.yaw += d * Math.min(1, dt * rate); this.yawG.rotation.y = this.yaw; }
    dispose() { scene.remove(this.root); this.mixer.stopAllAction(); }
  }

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
  let composer = null, bloom = null;
  function setupComposer() {
    composer = new EffectComposer(rd);
    composer.addPass(new RenderPass(scene, camera));
    bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), .45, .45, .9); composer.addPass(bloom);
    composer.addPass(new OutputPass());
  }
  setupComposer();
  const clock = { last: performance.now() };

  const HERO_SC = .85, MOB_SC = { ghoul: .78, gargoyle: .72, brute: .7, boss: .62 };
  function heroTarget() { const C = CH(); return C.h * G3.HF * MSC * HERO_SC; }

  function updHero(dt) {
    const C = CH(), key = C.id;
    if (key !== heroKey) {
      heroKey = key; const tp = TPL[key];
      if (!tp) { loadTpl(key); if (!heroA) return; }
      else { if (heroA) heroA.dispose(); heroA = new Actor(tp, heroTarget(), 0x8a3a2c); lastAct = null; }
    }
    if (!heroA) return;
    if (TPL[key] && heroA.tpl !== TPL[key]) { heroA.dispose(); heroA = new Actor(TPL[key], heroTarget(), 0x8a3a2c); }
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
    const fl = h.hitT > 0 ? 1 : (h.flashT > 0 ? .5 : 0); heroA.flash(1, .2, .2, fl * .5);
    heroL.position.set(g.x, 3.4, g.z + 1.2);
    heroL.intensity = (buff.frenzy > 0 ? 26 : 12) * (.92 + Math.sin(T * 7) * .05);
    heroL.color.set(buff.frenzy > 0 ? 0xff3040 : 0xffa080);
    return g;
  }

  function updMobs(dt) {
    const seen = new Set();
    for (const m of mobs) {
      seen.add(m);
      let A2 = mobA.get(m); const t = MT[m.type];
      if (!A2) { const tp = TPL[m.type]; if (!tp) { loadTpl(m.type); continue; } A2 = new Actor(tp, t.h * G3.HF * MSC * (MOB_SC[m.type] || .75), m.boss ? 0xa01020 : 0x701410); mobA.set(m, A2); A2.faceTo(hero.x - m.x, hero.y - m.y, 1, 99); }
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
    for (const [m, A2] of mobA) if (!seen.has(m)) { A2.dispose(); mobA.delete(m); }
  }

  function frame(sx, sy) {
    const now = performance.now(); let dt = Math.min(.05, (now - clock.last) / 1000); clock.last = now;
    if (typeof hitStop !== 'undefined' && hitStop > 0) dt *= .12;
    SX = sx || 0; SY = sy || 0;
    // 크기
    const dpr = Math.min(S.lowfx ? 1 : 1.5, devicePixelRatio || 1);
    if (W !== lw || H !== lh || dpr !== ldpr) { lw = W; lh = H; ldpr = dpr; rd.setPixelRatio(dpr); rd.setSize(W, H, false); composer.setPixelRatio(dpr); composer.setSize(W, H); camera.aspect = W / Math.max(1, H); camera.updateProjectionMatrix(); }
    if (lowfx !== !!S.lowfx) { lowfx = !!S.lowfx; rd.shadowMap.enabled = !lowfx; moon.castShadow = !lowfx; scene.traverse(o => { if (o.material) o.material.needsUpdate = true; }); }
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
    for (const f of flames) {
      if (!f.grp.visible) continue; const k = .85 + Math.sin(T * 9 + f.ph) * .08 + Math.sin(T * 23 + f.ph * 2) * .06;
      f.L.intensity = 24 * k; f.gl.material.opacity = .32 * k;
      f.fs.forEach((s, i) => { const w = .55 + Math.sin(T * (13 + i * 4) + f.ph + i) * .12; s.scale.set(w, 1.1 + Math.sin(T * (11 + i * 3) + i) * .25, 1); s.material.rotation = Math.sin(T * 5 + i + f.ph) * .12; });
    }
    updHero(dt); updMobs(dt);
    if (heroA) heroA.mixer.update(dt);
    if (bloom) bloom.enabled = !S.lowfx;
    if (S.lowfx) rd.render(scene, camera); else composer.render();
  }

  // 시작: 현재 맵 + 현재 클래스 + 몬스터 3종 로드 후 활성화
  const C0 = CH();
  Promise.all([loadMap(mapIdx), loadTpl(C0.id), loadTpl('ghoul'), loadTpl('gargoyle'), loadTpl('brute')]).then(() => {
    G3.frame = frame; G3.ready = true; G3.scene = scene; G3.camera = camera; G3.TPL = TPL;
    document.body.classList.add('g3on');
    loadTpl('boss'); loadMap(mapIdx ? 0 : 1);
    console.info('[3D] ready');
  }).catch(e => { console.warn('[3D] 로드 실패, 2D로 계속', e); });
}
