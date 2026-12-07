// Ebb & Stone renderer: a small diorama in three.js. Everything is built from code, no image files.
import * as THREE from "three";
import { RoundedBoxGeometry } from "../vendor/RoundedBoxGeometry.js";
import { ROCK, waterAt, isFlooded } from "./logic.js";

const U = 0.32; // world height of one ground level
const SEABED = -0.28;
const WATER_OFFSET = 0.1; // water surface sits this far above the flooded ground level

const TOP_COLORS = ["#c9b27c", "#dcc690", "#b8c67a", "#86b86a", "#5f9e5c", "#4b8a52", "#3f7b49"];
const SAND_TOP = "#f4e7bf";
const SAND_SIDE = "#dcc58f";
const SIDE_COLOR = "#9c7a55";

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

export class Renderer {
  constructor(container) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(30, 1, 0.1, 200);
    this.clock = new THREE.Clock();
    this.time = 0;

    this._lights();
    this._sea();
    this._sparkles();

    this.levelGroup = new THREE.Group();
    this.scene.add(this.levelGroup);
    this.effects = [];
    this.tiles = [];
    this.stoneObjs = new Map(); // tile index -> mesh
    this.markers = [];
    this.hover = null;
    this.waterLevel = 0;
    this.waterTarget = 0;
    this.playerAnim = null;
    this.state = null;

    window.addEventListener("resize", () => this.resize());
    this.resize();
    this.renderer.setAnimationLoop(() => this._frame());
  }

  _lights() {
    const hemi = new THREE.HemisphereLight("#fff1d6", "#4f87a0", 1.25);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight("#ffe7c4", 2.1);
    sun.position.set(-6, 11, 7);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const s = 9;
    Object.assign(sun.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 1, far: 40 });
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.035;
    sun.shadow.radius = 3;
    this.scene.add(sun);
    this.sun = sun;
  }

  _sea() {
    const bedGeo = new THREE.PlaneGeometry(80, 80);
    bedGeo.rotateX(-Math.PI / 2);
    const bed = new THREE.Mesh(bedGeo, new THREE.MeshStandardMaterial({ color: "#c7ad78", roughness: 1 }));
    bed.position.y = SEABED;
    bed.receiveShadow = true;
    this.scene.add(bed);

    const geo = new THREE.PlaneGeometry(60, 60, 90, 90);
    geo.rotateX(-Math.PI / 2);
    this.waterBase = Float32Array.from(geo.attributes.position.array);
    const mat = new THREE.MeshPhongMaterial({
      color: "#2f9fc0",
      specular: "#ffffff",
      shininess: 90,
      transparent: true,
      opacity: 0.8,
    });
    this.water = new THREE.Mesh(geo, mat);
    this.water.receiveShadow = false;
    this.scene.add(this.water);
  }

  _sparkles() {
    const n = 220;
    const pos = new Float32Array(n * 3);
    this.sparkleSeeds = [];
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 26;
      pos[i * 3 + 1] = 0;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 20;
      this.sparkleSeeds.push(Math.random() * Math.PI * 2);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({ color: "#ffffff", size: 0.07, transparent: true, opacity: 0.8, depthWrite: false });
    this.sparkles = new THREE.Points(geo, mat);
    this.scene.add(this.sparkles);
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.state) this._frameCamera();
  }

  _frameCamera() {
    const s = this.state;
    const fov = (this.camera.fov * Math.PI) / 180;
    const elev = (54 * Math.PI) / 180;
    // fit width and depth of the board with margins for the HUD
    const portrait = this.camera.aspect < 1;
    const needW = s.w + (portrait ? 0.4 : 2.2);
    const needH = s.h * Math.sin(elev) + (portrait ? 1.4 : 2.8);
    const distW = needW / (2 * Math.tan(fov / 2) * this.camera.aspect);
    const distH = needH / (2 * Math.tan(fov / 2));
    const dist = Math.max(distW, distH, portrait ? 6 : 9);
    this.camera.position.set(0, Math.sin(elev) * dist + 0.4, Math.cos(elev) * dist + 0.3);
    this.camera.lookAt(0, 0.25, 0.35);
  }

  tileWorld(i) {
    const s = this.state;
    const x = i % s.w, y = Math.floor(i / s.w);
    return new THREE.Vector3(x - (s.w - 1) / 2, 0, y - (s.h - 1) / 2);
  }

  topY(h) {
    return h <= 0 ? SEABED : h * U;
  }

  // Build all meshes for a level state.
  load(state) {
    this.state = state;
    for (const c of [...this.levelGroup.children]) this.levelGroup.remove(c);
    this.tiles = [];
    this.stoneObjs.clear();
    this.effects = [];
    this.playerAnim = null;
    const s = state;

    const colGeo = new THREE.BoxGeometry(0.93, 1, 0.93);
    colGeo.translate(0, 0.5, 0);
    const topGeo = new RoundedBoxGeometry(0.98, 0.14, 0.98, 2, 0.045);

    for (let i = 0; i < s.w * s.h; i++) {
      const p = this.tileWorld(i);
      if (s.heights[i] === ROCK) {
        this.levelGroup.add(this._rock(p, i));
        this.tiles.push(null);
        continue;
      }
      const col = new THREE.Mesh(colGeo, new THREE.MeshStandardMaterial({ color: SIDE_COLOR, roughness: 0.95 }));
      const top = new THREE.Mesh(topGeo, new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.85 }));
      col.castShadow = col.receiveShadow = true;
      top.castShadow = top.receiveShadow = true;
      col.position.set(p.x, SEABED, p.z);
      top.position.set(p.x, 0, p.z);
      this.levelGroup.add(col, top);
      const foam = new THREE.Mesh(this._foamGeo(), new THREE.MeshBasicMaterial({ color: "#f4fbff", transparent: true, opacity: 0.55, depthWrite: false }));
      foam.position.set(p.x, 0, p.z);
      this.levelGroup.add(foam);
      const t = { i, col, top, foam, cur: this.topY(s.heights[i]), target: this.topY(s.heights[i]), h: s.heights[i], sand: s.sand[i] };
      this._styleTile(t);
      this._placeTile(t);
      this.tiles.push(t);
    }

    this.player = this._makePlayer();
    this.levelGroup.add(this.player);
    this.goal = this._makeLighthouse();
    this.levelGroup.add(this.goal);
    const gp = this.tileWorld(s.goal);
    this.goal.position.set(gp.x, this.topY(s.heights[s.goal]), gp.z);

    for (const st of s.stones) this._addStone(st);

    // flood markers (one per tile, shown on demand)
    this.markers = [];
    const ringGeo = new THREE.RingGeometry(0.2, 0.3, 28);
    ringGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < s.w * s.h; i++) {
      const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: "#1d7fa6", transparent: true, opacity: 0, depthWrite: false }));
      const m2 = m.clone();
      m2.material = m.material.clone();
      const g = new THREE.Group();
      g.add(m, m2);
      g.visible = false;
      const p = this.tileWorld(i);
      g.position.set(p.x, 0, p.z);
      this.levelGroup.add(g);
      this.markers.push(g);
    }

    // hover square
    const sq = new THREE.EdgesGeometry(new THREE.PlaneGeometry(0.9, 0.9).rotateX(-Math.PI / 2));
    this.hoverMesh = new THREE.LineSegments(sq, new THREE.LineBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.9 }));
    this.hoverMesh.visible = false;
    this.levelGroup.add(this.hoverMesh);

    this.waterLevel = this.waterTarget = waterAt(s) * U + WATER_OFFSET;
    this._snapPlayer();
    this._frameCamera();
    this._updateMarkers();
  }

  _foamGeo() {
    if (!this.__foam) {
      const g = new THREE.RingGeometry(0.49 * Math.SQRT2, 0.6 * Math.SQRT2, 4, 1);
      g.rotateZ(Math.PI / 4);
      g.rotateX(-Math.PI / 2);
      this.__foam = g;
    }
    return this.__foam;
  }

  _styleTile(t) {
    const h = Math.max(0, t.h);
    t.dry = new THREE.Color(t.sand ? SAND_TOP : TOP_COLORS[Math.min(h, TOP_COLORS.length - 1)]);
    t.wet = t.dry.clone().lerp(new THREE.Color("#1f6f8c"), 0.55);
    t.top.material.color.copy(t.dry);
    t.col.material.color.set(t.sand ? SAND_SIDE : SIDE_COLOR);
    const visible = t.cur > SEABED + 0.02;
    t.col.visible = visible;
    t.top.visible = visible;
  }

  _placeTile(t) {
    const hgt = Math.max(0.001, t.cur - SEABED);
    t.col.scale.y = Math.max(0.001, hgt - 0.1);
    t.top.position.y = t.cur - 0.07;
    t.col.visible = t.top.visible = t.cur > SEABED + 0.02;
  }

  _rock(p, i) {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: "#6d717b", roughness: 0.9, flatShading: true });
    const sizes = [0.46, 0.34, 0.26];
    let y = SEABED + 0.25;
    sizes.forEach((r, k) => {
      const m = new THREE.Mesh(new THREE.DodecahedronGeometry(r, 0), mat);
      m.position.set(p.x + (k % 2 ? 0.08 : -0.06), y + r * 0.6, p.z + (k === 1 ? -0.05 : 0.06));
      m.rotation.set(i * 0.7 + k, i * 1.3, k * 0.5);
      m.castShadow = m.receiveShadow = true;
      y += r * 1.1;
      g.add(m);
    });
    return g;
  }

  _addStone(i) {
    const geo = new THREE.IcosahedronGeometry(0.29, 0);
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: "#8e9196", roughness: 0.8, flatShading: true }));
    m.scale.set(1, 0.78, 1);
    m.castShadow = m.receiveShadow = true;
    const p = this.tileWorld(i);
    m.position.set(p.x, this.topY(this.state.heights[i]) + 0.2, p.z);
    m.rotation.set(i * 0.3, i * 0.9, 0);
    this.levelGroup.add(m);
    this.stoneObjs.set(i, m);
  }

  _makePlayer() {
    const g = new THREE.Group();
    const coat = new THREE.MeshStandardMaterial({ color: "#f2bf2e", roughness: 0.55 });
    const skin = new THREE.MeshStandardMaterial({ color: "#f0c6a0", roughness: 0.8 });
    const dark = new THREE.MeshStandardMaterial({ color: "#2d4256", roughness: 0.8 });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.21, 0.4, 18), coat);
    body.position.y = 0.26;
    const boots = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.08, 14), dark);
    boots.position.y = 0.04;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.12, 18, 14), skin);
    head.position.y = 0.56;
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.025, 20), coat);
    brim.position.y = 0.63;
    const crown = new THREE.Mesh(new THREE.SphereGeometry(0.125, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), coat);
    crown.position.y = 0.63;
    const eyeGeo = new THREE.SphereGeometry(0.018, 8, 6);
    const eyeL = new THREE.Mesh(eyeGeo, dark);
    const eyeR = eyeL.clone();
    eyeL.position.set(-0.045, 0.57, 0.11);
    eyeR.position.set(0.045, 0.57, 0.11);
    const lantern = new THREE.Mesh(
      new THREE.BoxGeometry(0.09, 0.12, 0.09),
      new THREE.MeshStandardMaterial({ color: "#ffd57a", emissive: "#ffb43a", emissiveIntensity: 1.6 })
    );
    lantern.position.set(0.24, 0.26, 0.06);
    const light = new THREE.PointLight("#ffc46b", 1.4, 2.6, 2);
    light.position.copy(lantern.position);
    [body, boots, head, brim, crown].forEach((m) => (m.castShadow = true));
    g.add(body, boots, head, brim, crown, eyeL, eyeR, lantern, light);
    g.userData.lantern = lantern;
    return g;
  }

  _makeLighthouse() {
    const g = new THREE.Group();
    const white = new THREE.MeshStandardMaterial({ color: "#f5f1e8", roughness: 0.6 });
    const red = new THREE.MeshStandardMaterial({ color: "#d4473c", roughness: 0.6 });
    const stone = new THREE.MeshStandardMaterial({ color: "#8a8d93", roughness: 0.9 });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.42, 0.16, 20), stone);
    base.position.y = 0.08;
    g.add(base);
    let y = 0.16;
    const segs = 4;
    for (let k = 0; k < segs; k++) {
      const r0 = 0.3 - k * 0.035, r1 = 0.3 - (k + 1) * 0.035, hh = 0.26;
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, hh, 20), k % 2 ? red : white);
      m.position.y = y + hh / 2;
      m.castShadow = true;
      g.add(m);
      y += hh;
    }
    const gallery = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.05, 20), new THREE.MeshStandardMaterial({ color: "#2d4256" }));
    gallery.position.y = y + 0.025;
    g.add(gallery);
    const lamp = new THREE.Mesh(
      new THREE.CylinderGeometry(0.13, 0.13, 0.2, 16),
      new THREE.MeshStandardMaterial({ color: "#fff2b8", emissive: "#ffc94d", emissiveIntensity: 2.2 })
    );
    lamp.position.y = y + 0.15;
    g.add(lamp);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(0.19, 0.2, 18), red);
    roof.position.y = y + 0.35;
    roof.castShadow = true;
    g.add(roof);
    const beamGeo = new THREE.ConeGeometry(0.38, 3.0, 24, 1, true);
    beamGeo.translate(0, -1.5, 0);
    beamGeo.rotateZ(Math.PI / 2);
    const beamMat = new THREE.MeshBasicMaterial({
      color: "#ffcf73",
      transparent: true,
      opacity: 0.075,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.y = y + 0.15;
    g.add(beam);
    const pl = new THREE.PointLight("#ffd27a", 2.2, 4, 2);
    pl.position.y = y + 0.15;
    g.add(pl);
    g.userData = { beam, lamp };
    return g;
  }

  _snapPlayer() {
    const s = this.state;
    const p = this.tileWorld(s.player);
    this.player.position.set(p.x, this.topY(s.heights[s.player]), p.z);
    this.player.rotation.set(0, 0, 0);
    this.player.scale.setScalar(1);
    this.player.visible = true;
  }

  // Apply a step's events to the visuals. Animations run in _frame.
  apply(prevState, state, events) {
    this.state = state;
    const now = this.time;
    for (const e of events) {
      if (e.type === "push") {
        const m = this.stoneObjs.get(e.from);
        if (m) {
          this.stoneObjs.delete(e.from);
          this.stoneObjs.set(e.to, m);
          const p = this.tileWorld(e.to);
          const fromY = m.position.y;
          const toY = this.topY(prevState.heights[e.to]) + 0.2;
          this._anim(0.16, (t) => {
            const a = easeOutCubic(t);
            const pf = this.tileWorld(e.from);
            m.position.x = pf.x + (p.x - pf.x) * a;
            m.position.z = pf.z + (p.z - pf.z) * a;
            m.position.y = fromY + (toY - fromY) * a;
            m.rotation.x += 0.05;
          });
        }
      } else if (e.type === "sink") {
        const m = this.stoneObjs.get(e.at);
        if (m) {
          this.stoneObjs.delete(e.at);
          const delay = e.cause === "push" ? 0.14 : 0.2;
          const y0 = m.position.y;
          this._anim(0.45, (t) => {
            const a = Math.min(1, Math.max(0, (t * 0.45 - delay) / 0.31));
            m.position.y = y0 - a * 0.5;
            m.scale.set(1 - a * 0.5, 0.78 * (1 - a * 0.5), 1 - a * 0.5);
            if (a >= 1) m.visible = false;
          });
          const p = this.tileWorld(e.at);
          setTimeout(() => this.splash(p.x, this.waterTarget, p.z, 22), delay * 1000);
        }
      } else if (e.type === "move") {
        const from = this.tileWorld(e.from), to = this.tileWorld(e.to);
        const y0 = this.topY(prevState.heights[e.from]);
        const y1 = this.topY(state.heights[e.to]);
        const dir = e.dir;
        const rot = { up: Math.PI, down: 0, left: -Math.PI / 2, right: Math.PI / 2 }[dir];
        this.player.rotation.y = rot;
        this._anim(0.17, (t) => {
          const a = easeOutCubic(t);
          this.player.position.x = from.x + (to.x - from.x) * a;
          this.player.position.z = from.z + (to.z - from.z) * a;
          this.player.position.y = y0 + (y1 - y0) * a + Math.sin(t * Math.PI) * 0.22;
        });
      } else if (e.type === "drown") {
        const y0 = this.player.position.y;
        this._anim(0.9, (t) => {
          if (t < 0.25) return;
          const a = (t - 0.25) / 0.75;
          this.player.position.y = y0 - a * 0.7;
          this.player.rotation.z = a * 0.6;
        });
        const p = this.tileWorld(e.at);
        setTimeout(() => this.splash(p.x, this.waterTarget, p.z, 30), 260);
      } else if (e.type === "win") {
        const y0 = this.topY(state.heights[state.player]);
        this._anim(1.0, (t) => {
          if (t < 0.18) return;
          const a = (t - 0.18) / 0.82;
          this.player.position.y = y0 + Math.abs(Math.sin(a * Math.PI * 2)) * 0.3;
          this.player.rotation.y += 0.25;
        });
        const gp = this.tileWorld(state.goal);
        setTimeout(() => this.confetti(gp.x, y0 + 1.4, gp.z), 200);
      }
    }
    // heights (sink, erode) and water
    for (const t of this.tiles) {
      if (!t) continue;
      const nh = state.heights[t.i];
      if (nh !== t.h || state.sand[t.i] !== t.sand) {
        t.h = nh;
        t.sand = state.sand[t.i];
        t.target = this.topY(nh);
        t.delayUntil = now + 0.25;
        this._styleTile(t);
        t.top.visible = t.col.visible = true;
      }
    }
    this.waterTarget = waterAt(state) * U + WATER_OFFSET;
    this._updateMarkers();
    if (this.state.status !== "play") this.hoverMesh.visible = false;
  }

  // Undo / restart: jump straight to a state.
  snapTo(state) {
    const keepWater = this.waterLevel;
    this.load(state);
    this.waterLevel = keepWater; // let the water glide
  }

  _updateMarkers() {
    const s = this.state;
    if (!s || !this.markers.length) return;
    const next = waterAt(s, s.phase + 1);
    for (let i = 0; i < this.markers.length; i++) {
      const g = this.markers[i];
      const h = s.heights[i];
      const show = s.status === "play" && h !== ROCK && h > 0 && !isFlooded(s, i) && h <= next;
      g.visible = show;
      if (show) g.position.y = this.topY(h) + 0.012;
    }
  }

  setHover(i, ok) {
    if (i == null || i < 0 || !this.state) {
      this.hoverMesh.visible = false;
      return;
    }
    const p = this.tileWorld(i);
    const h = this.state.heights[i];
    const y = h === ROCK ? 0.6 : Math.max(this.topY(h), this.waterTarget) + 0.02;
    this.hoverMesh.position.set(p.x, y, p.z);
    this.hoverMesh.material.color.set(ok ? "#ffffff" : "#ff6b5a");
    this.hoverMesh.visible = true;
  }

  // Screen point -> grid index (or -1)
  pick(clientX, clientY) {
    if (!this.state) return -1;
    const ndc = new THREE.Vector2((clientX / window.innerWidth) * 2 - 1, -(clientY / window.innerHeight) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const planeY = this.player.position.y;
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -planeY);
    const hit = new THREE.Vector3();
    if (!ray.ray.intersectPlane(plane, hit)) return -1;
    const s = this.state;
    const x = Math.round(hit.x + (s.w - 1) / 2), y = Math.round(hit.z + (s.h - 1) / 2);
    if (x < 0 || y < 0 || x >= s.w || y >= s.h) return -1;
    return y * s.w + x;
  }

  splash(x, y, z, n) {
    const mat = new THREE.MeshBasicMaterial({ color: "#e9f8ff", transparent: true, opacity: 0.95 });
    const geo = new THREE.SphereGeometry(0.035, 6, 5);
    for (let k = 0; k < n; k++) {
      const m = new THREE.Mesh(geo, mat.clone());
      m.position.set(x, y, z);
      const ang = Math.random() * Math.PI * 2, sp = 0.6 + Math.random() * 1.2;
      m.userData.v = new THREE.Vector3(Math.cos(ang) * sp, 2 + Math.random() * 1.8, Math.sin(ang) * sp);
      m.userData.life = 0.7 + Math.random() * 0.3;
      this.levelGroup.add(m);
      this.effects.push(m);
    }
    // ring wave
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.2, 0.26, 32).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.8, depthWrite: false })
    );
    ring.position.set(x, y + 0.01, z);
    ring.userData.ring = true;
    ring.userData.life = 0.9;
    this.levelGroup.add(ring);
    this.effects.push(ring);
  }

  confetti(x, y, z) {
    const colors = ["#f5b942", "#e8653a", "#ffffff", "#2f9fc0", "#86b86a"];
    const geo = new THREE.PlaneGeometry(0.07, 0.04);
    for (let k = 0; k < 70; k++) {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: colors[k % colors.length], side: THREE.DoubleSide, transparent: true }));
      m.position.set(x, y, z);
      const ang = Math.random() * Math.PI * 2, sp = 0.5 + Math.random() * 1.6;
      m.userData.v = new THREE.Vector3(Math.cos(ang) * sp, 1.5 + Math.random() * 2.2, Math.sin(ang) * sp);
      m.userData.spin = new THREE.Vector3(Math.random() * 8, Math.random() * 8, 0);
      m.userData.life = 1.6 + Math.random() * 0.6;
      m.userData.gravity = 2.4;
      this.levelGroup.add(m);
      this.effects.push(m);
    }
  }

  _anim(dur, fn) {
    const start = this.time;
    this.effects.push({ isAnim: true, start, dur, fn });
  }

  busy() {
    return this.effects.some((e) => e.isAnim);
  }

  finishAnims() {
    for (const e of this.effects) if (e.isAnim) e.fn(1);
    this.effects = this.effects.filter((e) => !e.isAnim);
    for (const t of this.tiles) if (t) { t.cur = t.target; this._placeTile(t); }
  }

  _frame() {
    const dt = Math.min(0.05, this.clock.getDelta());
    this.time += dt;
    const T = this.time;

    // water level glides, surface waves
    this.waterLevel += (this.waterTarget - this.waterLevel) * Math.min(1, dt * 5.5);
    const pos = this.water.geometry.attributes.position;
    const arr = pos.array, base = this.waterBase;
    for (let k = 0; k < arr.length; k += 3) {
      const x = base[k], z = base[k + 2];
      arr[k + 1] = Math.sin(x * 1.3 + T * 1.6) * 0.022 + Math.cos(z * 1.7 - T * 1.2) * 0.02 + Math.sin((x + z) * 0.6 + T * 0.7) * 0.015;
    }
    pos.needsUpdate = true;
    this.water.geometry.computeVertexNormals();
    this.water.position.y = this.waterLevel;

    // sparkles twinkle on the surface
    const sp = this.sparkles.geometry.attributes.position;
    for (let k = 0; k < this.sparkleSeeds.length; k++) {
      sp.array[k * 3 + 1] = this.waterLevel + 0.03;
    }
    sp.needsUpdate = true;
    this.sparkles.material.opacity = 0.45 + Math.sin(T * 3) * 0.15;

    // tiles move toward target heights
    for (const t of this.tiles) {
      if (!t) continue;
      if (t.delayUntil && T < t.delayUntil) continue;
      if (Math.abs(t.cur - t.target) > 0.001) {
        t.cur += (t.target - t.cur) * Math.min(1, dt * 7);
        if (Math.abs(t.cur - t.target) < 0.002) t.cur = t.target;
        this._placeTile(t);
      }
    }

    // flooded tops turn dark and wet
    for (const t of this.tiles) {
      if (!t || !t.dry) continue;
      const depth = Math.min(1, Math.max(0, (this.waterLevel - t.cur) / 0.08));
      t.top.material.color.copy(t.dry).lerp(t.wet, depth);
    }

    // foam hugs every tile that breaks the surface
    for (const t of this.tiles) {
      if (!t) continue;
      const above = t.cur > this.waterLevel - 0.02;
      t.foam.visible = above && t.col.visible;
      if (t.foam.visible) {
        t.foam.position.y = this.waterLevel + 0.012;
        const w = 0.9 + Math.sin(T * 2.1 + t.i * 0.9) * 0.1;
        t.foam.scale.set(w, 1, w);
        t.foam.material.opacity = 0.35 + Math.sin(T * 1.7 + t.i) * 0.12;
      }
    }

    // markers pulse
    for (const g of this.markers) {
      if (!g.visible) continue;
      const [a, b] = g.children;
      const p1 = (T * 0.8) % 1, p2 = (T * 0.8 + 0.5) % 1;
      a.scale.setScalar(0.6 + p1 * 0.9);
      b.scale.setScalar(0.6 + p2 * 0.9);
      a.material.opacity = 0.75 * (1 - p1);
      b.material.opacity = 0.75 * (1 - p2);
    }

    // lighthouse beam
    if (this.goal) {
      this.goal.userData.beam.rotation.y = T * 1.1;
      this.goal.userData.lamp.material.emissiveIntensity = 2 + Math.sin(T * 4) * 0.4;
    }
    if (this.player && this.player.userData.lantern) {
      this.player.userData.lantern.material.emissiveIntensity = 1.4 + Math.sin(T * 7) * 0.2;
    }

    // effects + animations
    const keep = [];
    for (const e of this.effects) {
      if (e.isAnim) {
        const t = Math.min(1, (T - e.start) / e.dur);
        e.fn(t);
        if (t < 1) keep.push(e);
        continue;
      }
      e.userData.life -= dt;
      if (e.userData.ring) {
        e.scale.multiplyScalar(1 + dt * 2.4);
        e.material.opacity = Math.max(0, e.userData.life);
        e.position.y = this.waterLevel + 0.01;
      } else {
        e.userData.v.y -= (e.userData.gravity || 9) * dt;
        e.position.addScaledVector(e.userData.v, dt);
        if (e.userData.spin) {
          e.rotation.x += e.userData.spin.x * dt;
          e.rotation.y += e.userData.spin.y * dt;
        }
        e.material.opacity = Math.min(1, e.userData.life * 2);
      }
      if (e.userData.life > 0) keep.push(e);
      else this.levelGroup.remove(e);
    }
    this.effects = keep;

    this.renderer.render(this.scene, this.camera);
    if (window.__tidestepTimecode) this._timecode();
  }

  // Recording aid only (set by the video tool, never in normal play): paints Date.now() as 20 black/white
  // blocks into the bottom-left corner of this very frame, so picture and recorded sound can be aligned exactly.
  _timecode() {
    const r = this.renderer, S = 12, N = 20, v = Date.now() % (1 << N);
    const prev = r.getClearColor(new THREE.Color()), prevA = r.getClearAlpha();
    r.setScissorTest(true);
    for (let i = 0; i < N + 2; i++) {
      const bit = i === 0 ? 1 : i === N + 1 ? 0 : (v >> (N - i)) & 1;
      r.setScissor(i * S, 0, S, S);
      r.setClearColor(bit ? 0xffffff : 0x000000, 1);
      r.clear(true, false, false);
    }
    r.setScissorTest(false);
    r.setClearColor(prev, prevA);
  }
}
