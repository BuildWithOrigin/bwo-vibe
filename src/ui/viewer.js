// 3D previews: models, animations and particle effects.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { h, button, icon } from './util.js';
import { Simulation, sample } from './vfxsim.js';

const MESH_LIMIT = 20000; // triangles Roblox accepts in one mesh

async function loadModel(url, ext = new URL(url).pathname.split('.').pop().toLowerCase()) {
  if (ext === 'obj') return { scene: await new OBJLoader().loadAsync(url), clips: [] };
  if (ext === 'fbx') { const scene = await new FBXLoader().loadAsync(url); return { scene, clips: scene.animations }; }
  const g = await new GLTFLoader().loadAsync(url);
  return { scene: g.scene, clips: g.animations };
}
function makeRenderer(alpha) {
  const r = new THREE.WebGLRenderer({ antialias: true, alpha, preserveDrawingBuffer: alpha });
  r.toneMapping = THREE.ACESFilmicToneMapping;
  return r;
}
function lit(renderer) {
  const scene = new THREE.Scene();
  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
  pm.dispose();
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(4, 8, 6);
  scene.add(sun);
  return scene;
}
function frame(camera, object, from = [0.9, 0.55, 1.2]) {
  const box = new THREE.Box3().setFromObject(object), size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3());
  const r = Math.max(size.length() / 2, 0.001);
  const dist = r / Math.sin((camera.fov * Math.PI) / 360) / Math.min(1, camera.aspect);
  camera.near = dist / 100; camera.far = dist * 20;
  camera.position.copy(center).add(new THREE.Vector3(...from).normalize().multiplyScalar(dist));
  camera.lookAt(center);
  camera.updateProjectionMatrix();
  return { center, size, r };
}
function free(root) {
  root.traverse((o) => { o.geometry?.dispose(); for (const m of [o.material].flat().filter(Boolean)) { for (const v of Object.values(m)) if (v?.isTexture) v.dispose(); m.dispose(); } });
}

// --- Thumbnails: one shared renderer, one picture at a time -----------------------------------------
const cache = new Map();
let shot, chain = Promise.resolve();
export function thumbnail(url, kind) {
  if (!cache.has(url)) cache.set(url, chain = chain.catch(() => {}).then(() => (kind === 'vfx' ? drawVfx(url) : drawModel(url))).catch(() => null));
  return cache.get(url);
}
function studioShot() {
  if (!shot) {
    const renderer = makeRenderer(true);
    renderer.setSize(640, 640, false); // also shown full width on a phone
    shot = { renderer, scene: lit(renderer), camera: new THREE.PerspectiveCamera(32, 1, 0.1, 100) };
  }
  return shot;
}
async function drawModel(url) {
  const { renderer, scene, camera } = studioShot();
  const model = await loadModel(url);
  scene.add(model.scene);
  frame(camera, model.scene);
  renderer.render(scene, camera);
  const picture = renderer.domElement.toDataURL('image/webp', 0.85);
  scene.remove(model.scene); free(model.scene);
  return picture;
}
async function drawVfx(url) {
  const { renderer, camera } = studioShot();
  const fx = new Effect(await (await fetch(url)).json(), url, 640);
  await fx.ready;
  const scene = new THREE.Scene();
  scene.add(fx.group);
  camera.position.set(0, 3, 17); camera.lookAt(0, 0.5, 0); camera.near = 0.1; camera.far = 200; camera.updateProjectionMatrix();
  fx.seek(Math.min(0.25, fx.sim.length / 3));
  renderer.render(scene, camera);
  const picture = renderer.domElement.toDataURL('image/webp', 0.85);
  fx.dispose();
  return picture;
}

// --- Particle effects ---------------------------------------------------------------------------------
const shapes = new Map();
function shapeTexture(name) {
  if (shapes.has(name)) return shapes.get(name);
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'); g.translate(64, 64);
  const glow = (r, a) => { const f = g.createRadialGradient(0, 0, 0, 0, 0, r); f.addColorStop(0, `rgba(255,255,255,${a})`); f.addColorStop(0.35, `rgba(255,255,255,${a * 0.45})`); f.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = f; g.fillRect(-64, -64, 128, 128); };
  if (name === 'ring') { g.strokeStyle = '#fff'; g.shadowColor = '#fff'; g.shadowBlur = 12; g.lineWidth = 5; g.beginPath(); g.arc(0, 0, 48, 0, 7); g.stroke(); }
  else if (name === 'spark' || name === 'star') { const n = name === 'star' ? 5 : 4, inner = name === 'star' ? 22 : 7; glow(60, 0.5); g.fillStyle = '#fff'; g.beginPath(); for (let i = 0; i < n * 2; i++) { const r = i % 2 ? inner : 56, a = (i * Math.PI) / n - Math.PI / 2; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); } g.fill(); }
  else if (name === 'smoke') for (const [x, y, r] of [[-14, 6, 40], [16, 10, 38], [2, -14, 42], [-4, 14, 36]]) { g.save(); g.translate(x, y); glow(r, 0.42); g.restore(); }
  else glow(64, 1);
  const t = new THREE.CanvasTexture(c);
  shapes.set(name, t);
  return t;
}
const VERT = `attribute float size; attribute float rot; attribute vec4 tint; varying vec4 vTint; varying float vRot; uniform float scale;
void main(){ vTint=tint; vRot=rot; vec4 mv=modelViewMatrix*vec4(position,1.0); gl_Position=projectionMatrix*mv; gl_PointSize=size*scale*projectionMatrix[1][1]/max(0.01,-mv.z); }`;
const FRAG = `uniform sampler2D map; uniform float glow; varying vec4 vTint; varying float vRot;
void main(){ vec2 p=gl_PointCoord-0.5; float c=cos(vRot), s=sin(vRot); p=mat2(c,-s,s,c)*p; if(max(abs(p.x),abs(p.y))>0.5) discard;
vec4 t=texture2D(map,vec2(p.x+0.5,0.5-p.y)); float a=t.a*vTint.a; gl_FragColor=vec4(t.rgb*vTint.rgb*a, a*(1.0-glow)); }`;

class Effect {
  /** texture (path in the project) -> address, or a promise of it ; without it, next to the effect's own address */
  constructor(effect, url, height, texture) {
    this.sim = new Simulation(effect);
    this.group = new THREE.Group();
    const loads = [];
    texture ??= (rel) => url.match(/^bwo:\/\/projet\/[^/]+\//)[0] + rel.split('/').map(encodeURIComponent).join('/');
    this.layers = this.sim.emitters.map((e) => {
      const geo = new THREE.BufferGeometry();
      const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
        uniforms: { map: { value: shapeTexture(e.shape ?? 'glow') }, glow: { value: Math.min(1, Math.max(0, e.LightEmission ?? 0)) }, scale: { value: height / 2 } } });
      if (e.previewTexture) loads.push(Promise.resolve(texture(e.previewTexture)).then((from) => new THREE.TextureLoader().loadAsync(from)).then((t) => { mat.uniforms.map.value = t; }, () => {}));
      const points = new THREE.Points(geo, mat);
      points.frustumCulled = false;
      this.group.add(points);
      return { e, geo, mat };
    });
    this.ready = Promise.all(loads);
  }
  set height(v) { for (const l of this.layers) l.mat.uniforms.scale.value = v / 2; }
  seek(t) { this.sim.seek(t); this.paint(); }
  paint() {
    this.layers.forEach(({ e, geo }, i) => {
      const list = this.sim.particles[i], n = list.length;
      const pos = new Float32Array(n * 3), size = new Float32Array(n), rot = new Float32Array(n), tint = new Float32Array(n * 4), light = e.Brightness ?? 1;
      list.forEach((p, k) => {
        const t = p.age / p.life, c = sample(e.Color, t, [255, 255, 255]);
        pos.set([p.x, p.y, p.z], k * 3); size[k] = sample(e.Size, t, 1); rot[k] = (p.rot * Math.PI) / 180;
        tint.set([(c[0] / 255) * light, (c[1] / 255) * light, (c[2] / 255) * light, 1 - sample(e.Transparency, t, 0)], k * 4);
      });
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('size', new THREE.BufferAttribute(size, 1));
      geo.setAttribute('rot', new THREE.BufferAttribute(rot, 1)); geo.setAttribute('tint', new THREE.BufferAttribute(tint, 4));
    });
  }
  dispose() { for (const l of this.layers) { l.geo.dispose(); l.mat.dispose(); } }
}

// --- Interactive viewer ---------------------------------------------------------------------------------
/** Shows a model or an effect in `box`. Returns { destroy }. The phone, whose files have no address: ext (of the model), texture (see Effect), failed (error), to show something else. */
export function viewer(box, url, kind, { ext, texture, failed } = {}) {
  let dead = false, raf = 0, renderer, cleanup = () => {};
  const stage = h('div.stage'), bar = h('div.stage-bar');
  box.append(stage, bar);
  const fail = (e) => { if (!dead && failed) failed(e); else if (!dead) stage.replaceChildren(h('p.muted', {}, `Aperçu impossible : ${e.message}`)); };

  (async () => {
    const isFx = kind === 'vfx';
    const content = isFx ? await (await fetch(url)).json() : await loadModel(url, ext);
    if (dead) return;
    renderer = makeRenderer(false);
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    stage.append(renderer.domElement);
    const scene = isFx ? new THREE.Scene() : lit(renderer);
    // Glowing effects need a dark background to be seen; models follow the theme.
    const light = !isFx && document.documentElement.dataset.theme === 'clair', lines = light ? [0xb8ad9d, 0xd8d0c4] : [0x4d4036, 0x2f2722];
    const backs = [light ? '#efe9e0' : '#1b1613', light ? '#1b1613' : '#efe9e0', '#7fb4e6', '#000000'];
    let back = 0;
    scene.background = new THREE.Color(backs[0]);
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 500), controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    let held = false; // the user has turned it: their view stays
    controls.addEventListener('start', () => { held = true; });
    let tick = () => {}, fx;

    if (isFx) {
      fx = new Effect(content, url, 100, texture);
      await fx.ready;
      if (dead) return;
      const grid = new THREE.GridHelper(40, 20, ...lines); grid.position.y = -4;
      scene.add(grid, fx.group);
      camera.position.set(0, 5, 30);
      let playing = true;
      const slider = h('input', { type: 'range', min: '0', max: String(fx.sim.length), step: '0.01', value: '0', 'aria-label': 'Moment de l’effet', oninput: () => { playing = false; label(); fx.seek(+slider.value); } });
      const toggle = button('Pause', 'pause', () => { playing = !playing; label(); });
      const label = () => toggle.replaceChildren(icon(playing ? 'pause' : 'play'), h('span', {}, playing ? 'Pause' : 'Lecture'));
      bar.append(toggle, slider, h('small', {}, `${fx.sim.length.toFixed(1)} s · ${fx.sim.emitters.length} émetteur(s)`));
      tick = (dt) => {
        if (!playing) return;
        fx.sim.step(Math.min(dt, 0.05));
        if (!content.loop && fx.sim.time > fx.sim.length + 0.4) fx.sim.reset();
        fx.paint();
        slider.value = String(content.loop ? fx.sim.time % fx.sim.length : fx.sim.time);
      };
      cleanup = () => fx.dispose();
    } else {
      scene.add(content.scene);
      const { center, size, r } = frame(camera, content.scene);
      controls.target.copy(center);
      const grid = new THREE.GridHelper(r * 6, 20, ...lines); grid.position.set(center.x, center.y - size.y / 2, center.z); scene.add(grid);
      let tris = 0, meshes = 0, heavy = 0;
      content.scene.traverse((o) => { if (!o.isMesh) return; const n = (o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3; meshes++; tris += n; if (n > MESH_LIMIT) heavy++; });
      const info = h('small', {}, `${Math.round(tris).toLocaleString('fr-FR')} triangles · ${meshes} mesh · ${size.toArray().map((v) => v.toFixed(1)).join(' × ')}`);
      if (heavy) info.append(h('b.bad', {}, ` · ${heavy} mesh dépasse la limite Roblox de 20 000 triangles`));
      const mixer = new THREE.AnimationMixer(content.scene);
      const playClip = (c) => { mixer.stopAllAction(); if (c) mixer.clipAction(c).play(); };
      if (content.clips.length) { playClip(content.clips[0]); bar.append(h('select', { 'aria-label': 'Animation', onchange: (e) => playClip(content.clips[e.target.value]) }, content.clips.map((c, i) => h('option', { value: String(i) }, c.name || `Animation ${i + 1}`)), h('option', { value: '-1' }, 'Sans animation'))); }
      tick = (dt) => mixer.update(dt);
      bar.append(info);
      cleanup = () => free(content.scene);
    }
    bar.append(button('Fond', 'image', () => { back = (back + 1) % backs.length; scene.background.set(backs[back]); }, 'ghost'));

    const fit = () => {
      const w = stage.clientWidth, hh = stage.clientHeight;
      if (!w || !hh) return;
      renderer.setSize(w, hh); camera.aspect = w / hh; camera.updateProjectionMatrix();
      if (!held) { if (fx) camera.position.set(0, 5, 30).divideScalar(Math.min(1, camera.aspect * 1.4)); else frame(camera, content.scene); } // whole on a narrow screen too
      if (fx) fx.height = hh * renderer.getPixelRatio();
    };
    const ro = new ResizeObserver(fit); ro.observe(stage); fit();
    const timer = new THREE.Timer();
    const loop = (now) => { raf = requestAnimationFrame(loop); timer.update(now); tick(timer.getDelta()); controls.update(); renderer.render(scene, camera); };
    raf = requestAnimationFrame(loop);
    const inner = cleanup;
    cleanup = () => { ro.disconnect(); controls.dispose(); inner(); };
  })().catch(fail);

  return { destroy() { dead = true; cancelAnimationFrame(raf); cleanup(); renderer?.dispose(); renderer?.forceContextLoss(); } };
}
