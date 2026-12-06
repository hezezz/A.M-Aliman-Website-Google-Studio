// A.M. Aliman 3D vacuum tanker (three.js), modelled on the fleet truck in the job photos:
// white cab, orange tank with Toxic 6 / Corrosive 8 / Flammable 3 placards, three axles
// with dual rear wheels, green hose reel and a roof walkway.
// The SVG drawing (#truckSvg) stays in place as the fallback and keeps the layout size.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const mount = document.getElementById('truck3d');
const fallback = document.getElementById('truckSvg');
const dragNote = document.getElementById('truckDragNote');

function webglAvailable() {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch (e) {
    return false;
  }
}

if (mount && webglAvailable()) {
  try {
    init();
  } catch (err) {
    console.warn('3D truck unavailable, keeping the drawing.', err);
    if (fallback) fallback.classList.remove('opacity-0');
  }
} else if (fallback) {
  fallback.classList.remove('opacity-0');
}

function init() {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const gsap = window.gsap;

  // ---------- renderer / scene ----------
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.95;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.setAttribute('aria-hidden', 'true');
  Object.assign(renderer.domElement.style, { width: '100%', height: '100%', display: 'block' });
  mount.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.55;

  const camera = new THREE.PerspectiveCamera(26, 2, 0.1, 100);
  const target = new THREE.Vector3(-0.1, 1.55, 0);
  const viewDir = new THREE.Vector3(4.6, 2.4, 10.5).normalize();

  scene.add(new THREE.HemisphereLight(0xe6f1fb, 0xd5dbe2, 0.55));
  const sun = new THREE.DirectionalLight(0xffffff, 2.3);
  sun.position.set(5, 11, 8);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -7, right: 7, top: 6, bottom: -6, near: 1, far: 30 });
  sun.shadow.bias = -0.0004;
  scene.add(sun);
  const rim = new THREE.DirectionalLight(0xcfe3ff, 0.8);
  rim.position.set(-8, 5, -6);
  scene.add(rim);

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.ShadowMaterial({ opacity: 0.17 }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  // ---------- materials ----------
  const M = {
    cab: new THREE.MeshPhysicalMaterial({ color: 0xf6f7f9, roughness: 0.26, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.12 }),
    tank: new THREE.MeshPhysicalMaterial({ color: 0xe8870a, roughness: 0.34, metalness: 0.1, clearcoat: 0.7, clearcoatRoughness: 0.2 }),
    band: new THREE.MeshStandardMaterial({ color: 0xb8650a, roughness: 0.4, metalness: 0.35 }),
    steel: new THREE.MeshStandardMaterial({ color: 0x3b4047, roughness: 0.55, metalness: 0.55 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x1f2328, roughness: 0.6, metalness: 0.35 }),
    chrome: new THREE.MeshStandardMaterial({ color: 0xdfe3e8, roughness: 0.16, metalness: 1 }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x1a1c1f, roughness: 0.92, metalness: 0 }),
    glass: new THREE.MeshPhysicalMaterial({ color: 0x223246, roughness: 0.04, metalness: 0.25, clearcoat: 1 }),
    grille: new THREE.MeshStandardMaterial({ color: 0x2a2e34, roughness: 0.45, metalness: 0.55 }),
    head: new THREE.MeshStandardMaterial({ color: 0xfffaf0, emissive: 0xfff0c8, emissiveIntensity: 0.55, roughness: 0.15 }),
    amber: new THREE.MeshStandardMaterial({ color: 0xffa62b, emissive: 0xff8a00, emissiveIntensity: 0.35 }),
    red: new THREE.MeshStandardMaterial({ color: 0xd92020, emissive: 0x9b0000, emissiveIntensity: 0.3 }),
    hose: new THREE.MeshStandardMaterial({ color: 0x16a34a, roughness: 0.48 }),
    rail: new THREE.MeshStandardMaterial({ color: 0xbfc5cc, roughness: 0.3, metalness: 0.85 }),
  };

  const truck = new THREE.Group();
  scene.add(truck);
  const add = (geo, mat, x, y, z, parent = truck) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };
  const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);

  // ---------- chassis ----------
  add(box(7.5, 0.26, 1.05), M.steel, -0.15, 0.98, 0);
  add(box(0.14, 0.24, 2.3), M.dark, -3.9, 0.95, 0);                       // rear bumper
  [-1, 1].forEach((s) => {
    add(box(0.05, 0.12, 0.22), M.red, -3.98, 0.98, s * 0.95);              // tail lights
    add(new THREE.CylinderGeometry(0.26, 0.26, 0.95, 24).rotateZ(Math.PI / 2), M.chrome, 1.25, 0.78, s * 0.78); // fuel tank
    add(box(0.9, 0.42, 0.28), M.steel, -0.2, 0.8, s * 0.74);               // tool box
  });

  // ---------- cab ----------
  const cabX = 2.78;
  add(new RoundedBoxGeometry(1.9, 2.2, 2.32, 5, 0.16), M.cab, cabX, 2.13, 0);
  add(new RoundedBoxGeometry(1.0, 0.34, 2.12, 4, 0.12), M.cab, cabX - 0.35, 3.36, 0).rotation.z = 0.12; // roof deflector
  add(new RoundedBoxGeometry(0.3, 0.42, 2.4, 3, 0.08), M.dark, cabX + 0.98, 0.98, 0);  // front bumper
  add(box(0.05, 0.72, 1.5), M.grille, cabX + 0.955, 1.55, 0);                         // grille
  for (let i = 0; i < 5; i++) add(box(0.06, 0.04, 1.42), M.chrome, cabX + 0.97, 1.27 + i * 0.14, 0);
  const shield = add(box(0.05, 0.9, 2.05), M.glass, cabX + 0.94, 2.56, 0);           // windshield
  shield.rotation.z = 0.06;
  [-1, 1].forEach((s) => {
    add(box(0.07, 0.17, 0.46), M.head, cabX + 0.97, 1.22, s * 0.86);                 // headlights
    add(box(0.07, 0.1, 0.16), M.amber, cabX + 0.97, 1.22, s * 1.1);
    add(box(0.95, 0.72, 0.04), M.glass, cabX + 0.2, 2.62, s * 1.162);                // side window
    add(box(0.02, 1.25, 0.012), M.dark, cabX - 0.45, 1.78, s * 1.163);               // door seam
    add(box(0.16, 0.04, 0.03), M.chrome, cabX - 0.3, 1.95, s * 1.17);                // handle
    add(box(0.45, 0.07, 0.32), M.steel, cabX + 0.45, 0.72, s * 1.05);                // step
    add(box(0.06, 0.06, 0.32), M.dark, cabX + 0.8, 2.75, s * 1.3);                   // mirror arm
    add(new RoundedBoxGeometry(0.09, 0.5, 0.2, 2, 0.03), M.dark, cabX + 0.82, 2.65, s * 1.46);
    add(box(1.05, 0.08, 0.42), M.dark, cabX + 0.02, 1.17, s * 1.02);                 // front fender
  });
  // door lettering
  const doorTex = textTexture('A.M.A.', '#0b2545');
  [-1, 1].forEach((s) => {
    const m = add(new THREE.PlaneGeometry(0.8, 0.3), new THREE.MeshStandardMaterial({ map: doorTex, transparent: true, roughness: 0.4 }), cabX + 0.12, 1.72, s * 1.168);
    m.castShadow = false;
    if (s < 0) m.rotation.y = Math.PI;
  });

  // ---------- tank ----------
  const R = 1.02, L = 4.65, tankX = -0.78, tankY = 2.14;
  add(new THREE.CylinderGeometry(R, R, L, 64, 1, true).rotateZ(Math.PI / 2), M.tank, tankX, tankY, 0);
  [-1, 1].forEach((s) => {
    const cap = add(new THREE.SphereGeometry(R, 64, 32), M.tank, tankX + s * (L / 2), tankY, 0);
    cap.scale.set(0.3, 1, 1);
  });
  [-2.45, -0.78, 0.9].forEach((x) => {
    add(new THREE.CylinderGeometry(R + 0.03, R + 0.03, 0.1, 64, 1, true).rotateZ(Math.PI / 2), M.band, x, tankY, 0);
    add(box(0.32, 0.26, 1.2), M.steel, x, 1.2, 0);                                     // saddles
  });
  add(new THREE.CylinderGeometry(0.32, 0.32, 0.14, 32), M.rail, -0.35, tankY + R + 0.02, 0); // manhole lid
  [-1, 1].forEach((s) => {
    add(new THREE.CylinderGeometry(0.025, 0.025, 3.4, 8).rotateZ(Math.PI / 2), M.rail, tankX, tankY + R + 0.4, s * 0.48);
    for (let i = 0; i < 5; i++) add(new THREE.CylinderGeometry(0.02, 0.02, 0.42, 8), M.rail, tankX - 1.6 + i * 0.8, tankY + R + 0.2, s * 0.48);
  });
  // hazard placards on both sides
  const placards = [
    { n: '6', label: 'TOXIC', bg: '#ffffff', fg: '#111827' },
    { n: '8', label: 'CORROSIVE', bg: '#ffffff', fg: '#111827', half: true },
    { n: '3', label: 'FLAMMABLE', bg: '#d92020', fg: '#ffffff' },
  ];
  placards.forEach((p, i) => {
    const tex = placardTexture(p);
    const mat = new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.5 });
    [-1, 1].forEach((s) => {
      const m = add(new THREE.PlaneGeometry(0.62, 0.62), mat, -1.65 + i * 0.72, 2.05, s * (R + 0.012));
      m.castShadow = false;
      if (s < 0) m.rotation.y = Math.PI;
    });
  });

  // ---------- rear hose reel ----------
  const reel = new THREE.Group();
  reel.position.set(-3.55, 1.72, 0);
  truck.add(reel);
  add(new THREE.CylinderGeometry(0.36, 0.36, 1.5, 32).rotateX(Math.PI / 2), M.dark, 0, 0, 0, reel);
  for (let i = 0; i < 6; i++) add(new THREE.TorusGeometry(0.46, 0.075, 14, 48), M.hose, 0, 0, -0.6 + i * 0.24, reel);
  [-1, 1].forEach((s) => add(new THREE.CylinderGeometry(0.62, 0.62, 0.04, 40).rotateX(Math.PI / 2), M.steel, 0, 0, s * 0.8, reel));
  add(box(0.5, 0.7, 0.12), M.steel, -3.45, 1.25, 0.62);
  add(box(0.5, 0.7, 0.12), M.steel, -3.45, 1.25, -0.62);

  // ---------- wheels ----------
  const wheelR = 0.52;
  const wheels = [];
  const tireGeo = new THREE.CylinderGeometry(wheelR, wheelR, 0.34, 48).rotateX(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.29, 0.29, 0.355, 32).rotateX(Math.PI / 2);
  const hubGeo = new THREE.CylinderGeometry(0.1, 0.1, 0.37, 16).rotateX(Math.PI / 2);
  const nutGeo = new THREE.CylinderGeometry(0.025, 0.025, 0.38, 8).rotateX(Math.PI / 2);
  function wheel(x, z) {
    const g = new THREE.Group();
    g.position.set(x, wheelR, z);
    truck.add(g);
    add(tireGeo, M.rubber, 0, 0, 0, g);
    add(rimGeo, M.chrome, 0, 0, 0, g);
    add(hubGeo, M.dark, 0, 0, 0, g);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      add(nutGeo, M.dark, Math.cos(a) * 0.18, Math.sin(a) * 0.18, 0, g);
    }
    wheels.push(g);
  }
  [-1, 1].forEach((s) => {
    wheel(cabX, s * 0.93);                       // steer axle
    [-1.55, -2.78].forEach((x) => {              // tandem rear, dual tyres
      wheel(x, s * 0.93);
      wheel(x, s * 0.57);
    });
    add(box(2.0, 0.06, 0.6), M.dark, -2.17, 1.12, s * 0.88);  // rear mudguard
  });

  // ---------- camera fit ----------
  function resize() {
    const w = mount.clientWidth, h = mount.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const vHalf = THREE.MathUtils.degToRad(camera.fov / 2);
    const hHalf = Math.atan(Math.tan(vHalf) * camera.aspect);
    const dist = Math.max(4.6 / Math.tan(hHalf), 2.2 / Math.tan(vHalf)) * 1.12;
    camera.position.copy(target).addScaledVector(viewDir, dist);
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    if (controls) controls.update();
  }

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(target);
  controls.enableZoom = false;
  controls.enablePan = false;
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minPolarAngle = 0.95;
  controls.maxPolarAngle = 1.45;
  // Allow horizontal drag-to-spin while preserving vertical page scroll on touchscreens
  renderer.domElement.style.touchAction = 'pan-y';
  renderer.domElement.style.cursor = 'grab';
  controls.addEventListener('start', () => {
    renderer.domElement.style.cursor = 'grabbing';
    if (idle) idle.pause();
  });
  controls.addEventListener('end', () => { renderer.domElement.style.cursor = 'grab'; });
  if (dragNote) dragNote.classList.remove('hidden');

  resize();
  new ResizeObserver(resize).observe(mount);

  // ---------- motion ----------
  let idle = null;
  const startX = -13;
  const spinWheels = () => {
    const rot = -(truck.position.x - startX) / wheelR;
    wheels.forEach((w) => { w.rotation.z = rot; });
  };

  if (gsap && !reduceMotion) {
    truck.position.x = startX;
    truck.rotation.y = 0;
    spinWheels();
    gsap.timeline({ delay: 0.25 })
      .to(truck.position, { x: 0, duration: 2.1, ease: 'power3.out', onUpdate: spinWheels })
      .add(() => {
        idle = gsap.fromTo(truck.rotation, { y: 0 }, { y: -0.22, duration: 4.5, ease: 'sine.inOut', yoyo: true, repeat: -1 });
      }, '-=0.2');
  } else {
    truck.rotation.y = -0.1;
  }

  // render only while the hero is on screen
  let running = false;
  const tick = () => {
    if (controls) controls.update();
    renderer.render(scene, camera);
  };
  const io = new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting && !running) { renderer.setAnimationLoop(tick); running = true; }
    else if (!entry.isIntersecting && running) { renderer.setAnimationLoop(null); running = false; }
  });
  io.observe(mount);

  // swap the drawing for the 3D truck once the first frame is ready
  tick();
  mount.classList.remove('opacity-0');
  if (fallback) fallback.classList.add('opacity-0');
}

function textTexture(text, color) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 192;
  const ctx = c.getContext('2d');
  ctx.fillStyle = color;
  ctx.font = '800 120px Outfit, "Plus Jakarta Sans", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 256, 100);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function placardTexture({ n, label, bg, fg, half }) {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = S; c.height = S;
  const ctx = c.getContext('2d');
  ctx.translate(S / 2, S / 2);
  ctx.rotate(Math.PI / 4);
  const side = S / Math.SQRT2 - 8;
  ctx.fillStyle = bg;
  ctx.fillRect(-side / 2, -side / 2, side, side);
  if (half) { // corrosive: black lower half
    ctx.save();
    ctx.rotate(-Math.PI / 4);
    ctx.beginPath();
    ctx.rect(-S, 6, S * 2, S);
    ctx.restore();
    ctx.save();
    ctx.clip();
    ctx.fillStyle = '#111827';
    ctx.fillRect(-side / 2, -side / 2, side, side);
    ctx.restore();
  }
  ctx.lineWidth = 8;
  ctx.strokeStyle = fg === '#ffffff' && !half ? '#ffffff' : '#111827';
  ctx.strokeRect(-side / 2 + 10, -side / 2 + 10, side - 20, side - 20);
  ctx.rotate(-Math.PI / 4);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = half ? '#111827' : fg;
  ctx.font = '800 26px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(label, 0, -18);
  ctx.fillStyle = half ? '#ffffff' : fg;
  ctx.font = '800 52px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(n, 0, 70);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
