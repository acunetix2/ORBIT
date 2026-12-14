// The 3D twin of this PC: a laptop whose parts react to live readings. Closed, it's an aluminium
// laptop with a live screen and a keyboard that glows with load. "Open up" lifts the keyboard deck
// away to show the inside: the CPU on the board (glowing with heat), a copper heat pipe to the blower
// fan (spinning with load, blowing air out of the vent), RAM, SSD (lights blink with disk activity),
// GPU, two battery cells (filled to the charge) and the Wi-Fi antennas (rings with traffic).
// Drag to turn, wheel to zoom, click a part.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

export type PartId = "cpu" | "fan" | "ram" | "ssd" | "battery" | "wifi" | "gpu" | "screen";

export interface Live {
  cpu: number; // 0..100
  temp: number | null; // °C
  mem: number; // 0..100
  disk: number; // 0..100
  net: number; // bytes/s
  battery: number | null; // 0..100
  charging: boolean;
  signal: number | null; // 0..100
  brightness: number | null; // 0..100
  cooling: boolean;
}

const lerpColor = (stops: [number, string][], v: number) => {
  const c = new THREE.Color();
  for (let i = 1; i < stops.length; i++) {
    if (v <= stops[i][0] || i === stops.length - 1) {
      const [a, ca] = stops[i - 1];
      const [b, cb] = stops[i];
      return c.set(ca).lerp(new THREE.Color(cb), Math.max(0, Math.min(1, (v - a) / (b - a || 1))));
    }
  }
  return c.set(stops[0][1]);
};

const W = 6; // base width (x)
const D = 4.1; // base depth (z)
const BH = 0.32; // base height
const LID_ANGLE = (108 * Math.PI) / 180;

export class TwinScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
  private controls: OrbitControls;
  private raf = 0;
  private clock = new THREE.Clock();
  private ro: ResizeObserver;
  private ray = new THREE.Raycaster();
  private reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  private hitboxes: THREE.Mesh[] = [];
  private labels = new Map<PartId, HTMLElement>();
  private live: Live = { cpu: 0, temp: null, mem: 0, disk: 0, net: 0, battery: null, charging: false, signal: null, brightness: null, cooling: false };
  private shown: Live = { ...this.live };
  private selected: PartId | null = null;
  private hovered: PartId | null = null;
  private openT = 0; // 0 closed .. 1 open (animated)
  private wantOpen = false;

  private deck = new THREE.Group(); // keyboard deck (lifts away when opened)
  private inside = new THREE.Group(); // the parts under the deck (shown when opened)
  private deckMats: THREE.Material[] = [];
  private keyMat!: THREE.MeshStandardMaterial;
  private shell!: THREE.MeshPhysicalMaterial;
  private screenCanvas = document.createElement("canvas");
  private screenTex: THREE.CanvasTexture;
  private screenMat!: THREE.MeshBasicMaterial;
  private lastScreen = 0;
  private cpuTop!: THREE.MeshStandardMaterial;
  private cpuGlow!: THREE.Mesh;
  private pipeMat!: THREE.MeshStandardMaterial;
  private fanBlades = new THREE.Group();
  private ramFills: THREE.Mesh[] = [];
  private ssdLeds: THREE.MeshStandardMaterial[] = [];
  private cells: { fill: THREE.Mesh; mat: THREE.MeshStandardMaterial }[] = [];
  private wifiRings: { mesh: THREE.Mesh; t: number }[] = [];
  private air: THREE.Points;
  private airVel: Float32Array;
  private accent: string;

  onHover: (id: PartId | null) => void = () => {};
  onPick: (id: PartId | null) => void = () => {};

  constructor(
    private host: HTMLElement,
    accent: string,
  ) {
    this.accent = accent;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    host.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = "block";
    this.renderer.domElement.style.touchAction = "none";

    this.camera.position.set(6.2, 5.2, 7.4);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, 0.9, -0.3);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.enablePan = false;
    this.controls.minDistance = 4;
    this.controls.maxDistance = 16;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.autoRotate = !this.reduced;
    this.controls.autoRotateSpeed = 0.3;
    this.controls.addEventListener("start", () => (this.controls.autoRotate = false));

    // Studio lighting: soft key, cool rim, warm fill, and a gradient environment for the metal.
    this.scene.add(new THREE.HemisphereLight(0xdfe9ff, 0x0b1410, 0.55));
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(5, 9, 6);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(new THREE.Color(accent), 1.2);
    rim.position.set(-6, 4, -6);
    this.scene.add(rim);
    const fill = new THREE.PointLight(0xffd6a8, 6, 16);
    fill.position.set(-4, 2, 5);
    this.scene.add(fill);
    this.scene.environment = this.envMap();

    this.screenCanvas.width = 1024;
    this.screenCanvas.height = 640;
    this.screenTex = new THREE.CanvasTexture(this.screenCanvas);
    this.screenTex.colorSpace = THREE.SRGBColorSpace;

    this.buildFloor();
    this.buildBase();
    this.buildInternals();
    this.scene.add(this.inside);
    this.buildDeck();
    this.buildLid();
    const a = this.buildAir();
    this.air = a.points;
    this.airVel = a.vel;

    const el = this.renderer.domElement;
    el.addEventListener("pointermove", this.move);
    el.addEventListener("click", this.click);
    el.addEventListener("pointerleave", this.leave);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    this.frame();
  }

  // ------------------------------------------------------------ build

  private envMap() {
    const pm = new THREE.PMREMGenerator(this.renderer);
    const env = new THREE.Scene();
    const geo = new THREE.SphereGeometry(10, 32, 16);
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 128;
    const g = c.getContext("2d")!;
    const grd = g.createLinearGradient(0, 0, 0, 128);
    grd.addColorStop(0, "#f4f7fb");
    grd.addColorStop(0.45, "#7d8a96");
    grd.addColorStop(0.55, "#2a3238");
    grd.addColorStop(1, "#050807");
    g.fillStyle = grd;
    g.fillRect(0, 0, 256, 128);
    const tex = new THREE.CanvasTexture(c);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    env.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide })));
    const rt = pm.fromScene(env, 0.04);
    pm.dispose();
    return rt.texture;
  }

  private buildFloor() {
    const shadow = new THREE.Mesh(
      new THREE.CircleGeometry(5.2, 64),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.45 }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = -0.01;
    shadow.scale.set(1.15, 0.85, 1);
    this.scene.add(shadow);
    const glow = new THREE.Mesh(new THREE.CircleGeometry(8, 64), new THREE.MeshBasicMaterial({ color: new THREE.Color(this.accent), transparent: true, opacity: 0.05 }));
    glow.rotation.x = -Math.PI / 2;
    glow.position.y = -0.02;
    this.scene.add(glow);
  }

  private hit(id: PartId, size: [number, number, number], at: THREE.Vector3, parent?: THREE.Object3D) {
    const box = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshBasicMaterial({ visible: false }));
    box.position.copy(at);
    box.userData.id = id;
    (parent ?? this.scene).add(box);
    this.hitboxes.push(box);
  }

  /** The bottom case: aluminium tray with side vents. */
  private buildBase() {
    this.shell = new THREE.MeshPhysicalMaterial({ color: "#aeb6bd", metalness: 0.9, roughness: 0.32, clearcoat: 0.3, clearcoatRoughness: 0.4 });
    const tray = new THREE.Mesh(new RoundedBoxGeometry(W, BH * 0.55, D, 4, 0.12), this.shell);
    tray.position.y = (BH * 0.55) / 2;
    this.scene.add(tray);
    // Inside floor (seen when opened).
    const floor = new THREE.Mesh(new THREE.BoxGeometry(W - 0.25, 0.02, D - 0.25), new THREE.MeshStandardMaterial({ color: "#20262b", roughness: 0.8 }));
    floor.position.y = BH * 0.55 + 0.001;
    this.scene.add(floor);
    // Rear vent slats.
    const ventMat = new THREE.MeshStandardMaterial({ color: "#0d1013", roughness: 0.9 });
    for (let i = 0; i < 14; i++) {
      const slat = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.09, 0.02), ventMat);
      slat.position.set(-2.75 + i * 0.12, BH * 0.3, -D / 2 - 0.003);
      this.scene.add(slat);
    }
    // Rubber feet.
    const foot = new THREE.MeshStandardMaterial({ color: "#111", roughness: 1 });
    for (const [x, z] of [
      [-2.6, -1.7],
      [2.6, -1.7],
      [-2.6, 1.7],
      [2.6, 1.7],
    ])
    {
      const f = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.03, 16), foot);
      f.position.set(x, -0.005, z);
      this.scene.add(f);
    }
  }

  private buildInternals() {
    const y0 = BH * 0.55 + 0.02;
    const dark = new THREE.MeshStandardMaterial({ color: "#151a1e", metalness: 0.4, roughness: 0.5 });
    const metal = new THREE.MeshStandardMaterial({ color: "#c4ccd2", metalness: 1, roughness: 0.25 });

    // Motherboard across the back half.
    const board = new THREE.Mesh(new THREE.BoxGeometry(W - 0.6, 0.03, 1.9), new THREE.MeshStandardMaterial({ color: "#0d3b2a", roughness: 0.6, metalness: 0.2 }));
    board.position.set(0, y0 + 0.015, -0.9);
    this.inside.add(board);
    // Fine traces on the board.
    const traceMat = new THREE.MeshBasicMaterial({ color: this.accent, transparent: true, opacity: 0.3 });
    for (let i = 0; i < 14; i++) {
      const t = new THREE.Mesh(new THREE.BoxGeometry(0.6 + (i % 4) * 0.35, 0.002, 0.012), traceMat);
      t.position.set(-1.8 + (i % 7) * 0.6, y0 + 0.032, -1.7 + Math.floor(i / 7) * 1.4 + (i % 3) * 0.1);
      this.inside.add(t);
    }

    // CPU with a glowing die under a copper cold plate.
    this.cpuTop = new THREE.MeshStandardMaterial({ color: "#c9a27e", metalness: 0.9, roughness: 0.3, emissive: new THREE.Color("#22d3ee"), emissiveIntensity: 0.2 });
    const pkg = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.05, 0.6), new THREE.MeshStandardMaterial({ color: "#1d6b4f", roughness: 0.6 }));
    pkg.position.set(-0.7, y0 + 0.055, -0.95);
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.05, 0.48), this.cpuTop);
    plate.position.set(-0.7, y0 + 0.1, -0.95);
    this.cpuGlow = new THREE.Mesh(new THREE.RingGeometry(0.45, 0.7, 48), new THREE.MeshBasicMaterial({ color: "#22d3ee", transparent: true, opacity: 0.2, side: THREE.DoubleSide, depthWrite: false }));
    this.cpuGlow.rotation.x = -Math.PI / 2;
    this.cpuGlow.position.set(-0.7, y0 + 0.035, -0.95);
    this.inside.add(pkg, plate, this.cpuGlow);
    this.hit("cpu", [0.9, 0.3, 0.8], new THREE.Vector3(-0.7, y0 + 0.1, -0.95));

    // Copper heat pipe from the CPU to the fan's fins.
    this.pipeMat = new THREE.MeshStandardMaterial({ color: "#b87333", metalness: 1, roughness: 0.28, emissive: new THREE.Color("#ff6a00"), emissiveIntensity: 0 });
    const pipe = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(-0.7, y0 + 0.14, -0.95), new THREE.Vector3(-1.4, y0 + 0.14, -1.15), new THREE.Vector3(-2.1, y0 + 0.14, -1.55)]), 32, 0.05, 10),
      this.pipeMat,
    );
    this.inside.add(pipe);
    // Fin stack at the vent.
    for (let i = 0; i < 12; i++) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.16, 0.22), metal);
      fin.position.set(-2.55 + i * 0.07, y0 + 0.1, -1.85);
      this.inside.add(fin);
    }
    // Blower fan.
    const housing = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.16, 40, 1, true), new THREE.MeshStandardMaterial({ color: "#1c2227", side: THREE.DoubleSide, roughness: 0.6 }));
    housing.position.set(-2.1, y0 + 0.1, -1.05);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.12, 24), metal);
    hub.position.set(-2.1, y0 + 0.1, -1.05);
    this.fanBlades.position.set(-2.1, y0 + 0.1, -1.05);
    const bladeMat = new THREE.MeshStandardMaterial({ color: "#2b3238", roughness: 0.5 });
    for (let i = 0; i < 24; i++) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.12, 0.02), bladeMat);
      b.position.x = 0.36;
      b.rotation.y = 0.5;
      const arm = new THREE.Group();
      arm.add(b);
      arm.rotation.y = (i / 24) * Math.PI * 2;
      this.fanBlades.add(arm);
    }
    this.inside.add(housing, hub, this.fanBlades);
    this.hit("fan", [1.35, 0.35, 1.35], new THREE.Vector3(-2.1, y0 + 0.1, -1.05));

    // GPU chip.
    const gpu = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.05, 0.45), dark);
    gpu.position.set(0.35, y0 + 0.055, -1.2);
    const gdie = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.03, 0.28), new THREE.MeshStandardMaterial({ color: "#3a3f44", metalness: 0.7, roughness: 0.3 }));
    gdie.position.set(0.35, y0 + 0.095, -1.2);
    this.inside.add(gpu, gdie);
    this.hit("gpu", [0.6, 0.25, 0.6], new THREE.Vector3(0.35, y0 + 0.08, -1.2));

    // RAM: two SO-DIMMs lying flat, filling with memory in use.
    for (let i = 0; i < 2; i++) {
      const stick = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.025, 0.42), new THREE.MeshStandardMaterial({ color: "#0c4a33", roughness: 0.55 }));
      stick.position.set(1.4, y0 + 0.05 + i * 0.06, -0.55 - i * 0.48);
      const fill = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.03, 0.12), new THREE.MeshStandardMaterial({ color: "#38bdf8", emissive: new THREE.Color("#38bdf8"), emissiveIntensity: 0.8 }));
      fill.position.set(1.4, y0 + 0.065 + i * 0.06, -0.55 - i * 0.48);
      fill.scale.x = 0.01;
      this.ramFills.push(fill);
      for (let k = 0; k < 4; k++) {
        const chip = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.02, 0.16), dark);
        chip.position.set(0.95 + k * 0.3, y0 + 0.07 + i * 0.06, -0.47 - i * 0.48);
        this.inside.add(chip);
      }
      this.inside.add(stick, fill);
    }
    this.hit("ram", [1.5, 0.3, 1.0], new THREE.Vector3(1.4, y0 + 0.1, -0.78));

    // M.2 SSD with activity lights.
    const ssd = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.025, 0.25), new THREE.MeshStandardMaterial({ color: "#111827", roughness: 0.4 }));
    ssd.position.set(2.35, y0 + 0.045, -1.55);
    this.inside.add(ssd);
    for (let i = 0; i < 3; i++) {
      const m = new THREE.MeshStandardMaterial({ color: "#a78bfa", emissive: new THREE.Color("#a78bfa"), emissiveIntensity: 0.1 });
      const led = new THREE.Mesh(new THREE.SphereGeometry(0.03, 10, 10), m);
      led.position.set(2.0 + i * 0.18, y0 + 0.075, -1.45);
      this.inside.add(led);
      this.ssdLeds.push(m);
    }
    this.hit("ssd", [1.1, 0.25, 0.4], new THREE.Vector3(2.35, y0 + 0.06, -1.55));

    // Battery: two cells across the front, filled to the charge.
    for (const x of [-1.45, 1.45]) {
      const shell = new THREE.Mesh(new RoundedBoxGeometry(2.6, 0.14, 1.55, 2, 0.04), new THREE.MeshStandardMaterial({ color: "#2b2f33", roughness: 0.35, metalness: 0.2, transparent: true, opacity: 0.55 }));
      shell.position.set(x, y0 + 0.075, 0.95);
      const mat = new THREE.MeshStandardMaterial({ color: "#34d399", emissive: new THREE.Color("#34d399"), emissiveIntensity: 0.55 });
      const fill = new THREE.Mesh(new THREE.BoxGeometry(2.45, 0.1, 1.4), mat);
      fill.position.set(x, y0 + 0.075, 0.95);
      this.cells.push({ fill, mat });
      this.inside.add(shell, fill);
    }
    this.hit("battery", [5.4, 0.3, 1.7], new THREE.Vector3(0, y0 + 0.08, 0.95));

    // Wi-Fi antennas at the back corners, with rings.
    for (const x of [-2.75, 2.75]) {
      const ant = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.02, 0.1), new THREE.MeshStandardMaterial({ color: "#0a0a0a" }));
      ant.position.set(x, y0 + 0.2, -1.95);
      this.inside.add(ant);
    }
    for (let i = 0; i < 3; i++) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.01, 8, 48), new THREE.MeshBasicMaterial({ color: this.accent, transparent: true, opacity: 0, depthWrite: false }));
      ring.rotation.x = Math.PI / 2;
      ring.position.set(2.75, y0 + 0.22, -1.95);
      this.inside.add(ring);
      this.wifiRings.push({ mesh: ring, t: i / 3 });
    }
    this.hit("wifi", [0.6, 0.5, 0.5], new THREE.Vector3(2.75, y0 + 0.2, -1.95));
  }

  /** Keyboard deck: palm rest, keys (backlit with load) and trackpad. Lifts away when opened. */
  private buildDeck() {
    const top = new THREE.MeshPhysicalMaterial({ color: "#b9c0c6", metalness: 0.9, roughness: 0.3, clearcoat: 0.4, transparent: true });
    const plate = new THREE.Mesh(new RoundedBoxGeometry(W, BH * 0.45, D, 4, 0.12), top);
    plate.position.y = BH * 0.55 + (BH * 0.45) / 2;
    this.deck.add(plate);
    this.deckMats.push(top);
    // Key well.
    const well = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.02, 1.9), new THREE.MeshStandardMaterial({ color: "#16191c", roughness: 0.9, transparent: true }));
    well.position.set(0, BH + 0.002, -0.75);
    this.deck.add(well);
    this.deckMats.push(well.material as THREE.Material);
    // Keys as one instanced mesh.
    this.keyMat = new THREE.MeshStandardMaterial({ color: "#16191c", roughness: 0.6, emissive: new THREE.Color(this.accent), emissiveIntensity: 0.02, transparent: true });
    this.deckMats.push(this.keyMat);
    const rows = [14, 14, 13, 12, 11];
    const count = rows.reduce((a, b) => a + b, 0) + 1;
    const keys = new THREE.InstancedMesh(new RoundedBoxGeometry(0.31, 0.06, 0.31, 2, 0.04), this.keyMat, count);
    const m = new THREE.Matrix4();
    let n = 0;
    rows.forEach((len, r) => {
      const pitch = 0.355;
      const x0 = -((len - 1) * pitch) / 2;
      for (let i = 0; i < len; i++) {
        m.makeTranslation(x0 + i * pitch, BH + 0.03, -1.55 + r * 0.36);
        keys.setMatrixAt(n++, m);
      }
    });
    // Space bar.
    m.compose(new THREE.Vector3(0, BH + 0.03, -1.55 + 5 * 0.36), new THREE.Quaternion(), new THREE.Vector3(6.5, 1, 1));
    keys.setMatrixAt(n++, m);
    keys.count = n;
    this.deck.add(keys);
    // Trackpad.
    const padMat = new THREE.MeshPhysicalMaterial({ color: "#9aa3aa", metalness: 0.6, roughness: 0.2, clearcoat: 1, transparent: true });
    const pad = new THREE.Mesh(new RoundedBoxGeometry(2.0, 0.01, 1.15, 2, 0.06), padMat);
    pad.position.set(0, BH + 0.004, 1.15);
    this.deck.add(pad);
    this.deckMats.push(padMat);
    this.scene.add(this.deck);
  }

  /** Lid with a live screen. */
  private buildLid() {
    const lid = new THREE.Group();
    lid.position.set(0, BH, -D / 2 + 0.05);
    const back = new THREE.Mesh(new RoundedBoxGeometry(W, 0.1, D - 0.1, 4, 0.08), this.shell);
    back.position.set(0, 0.05, (D - 0.1) / 2);
    const bezel = new THREE.Mesh(new THREE.BoxGeometry(W - 0.12, 0.01, D - 0.2), new THREE.MeshStandardMaterial({ color: "#050607", roughness: 0.3 }));
    bezel.position.set(0, -0.005, (D - 0.1) / 2);
    this.screenMat = new THREE.MeshBasicMaterial({ map: this.screenTex, toneMapped: false });
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.4, D - 0.55), this.screenMat);
    screen.rotation.x = Math.PI / 2;
    screen.position.set(0, -0.012, (D - 0.1) / 2 + 0.05);
    // Webcam dot.
    const cam = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.01, 12), new THREE.MeshStandardMaterial({ color: "#111", metalness: 0.8 }));
    cam.position.set(0, -0.012, D - 0.22);
    lid.add(back, bezel, screen, cam);
    // Open: rotate up about the hinge.
    lid.rotation.x = -LID_ANGLE;
    this.scene.add(lid);
    this.hit("screen", [W - 0.4, 0.2, D - 0.55], new THREE.Vector3(0, 0, (D - 0.1) / 2), lid);
  }

  private buildAir() {
    const n = 90;
    const pos = new Float32Array(n * 3);
    const vel = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = -2.55 + Math.random() * 0.8;
      pos[i * 3 + 1] = BH * 0.3 + (Math.random() - 0.5) * 0.08;
      pos[i * 3 + 2] = -D / 2 - Math.random() * 1.5;
      vel[i] = 0.6 + Math.random() * 0.8;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const pts = new THREE.Points(g, new THREE.PointsMaterial({ color: "#9fd8ff", size: 0.05, transparent: true, opacity: 0.4, depthWrite: false }));
    this.scene.add(pts);
    return { points: pts, vel };
  }

  /** The live screen: wallpaper, clock, and the processor and memory meters. */
  private drawScreen() {
    const g = this.screenCanvas.getContext("2d")!;
    const w = this.screenCanvas.width;
    const h = this.screenCanvas.height;
    const grd = g.createLinearGradient(0, 0, w, h);
    grd.addColorStop(0, "#062b22");
    grd.addColorStop(0.55, "#0b1d3a");
    grd.addColorStop(1, "#2b0b3a");
    g.fillStyle = grd;
    g.fillRect(0, 0, w, h);
    g.fillStyle = "rgba(52,211,153,0.15)";
    g.beginPath();
    g.arc(w * 0.78, h * 0.2, 220, 0, Math.PI * 2);
    g.fill();
    const now = new Date();
    g.fillStyle = "#fff";
    g.font = "600 120px 'Space Grotesk Variable', sans-serif";
    g.fillText(now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }), 60, 190);
    g.font = "400 32px 'Manrope Variable', sans-serif";
    g.fillStyle = "rgba(255,255,255,0.7)";
    g.fillText(now.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" }), 64, 240);
    const meter = (label: string, v: number, y: number, color: string) => {
      g.fillStyle = "rgba(255,255,255,0.75)";
      g.font = "500 30px 'Manrope Variable', sans-serif";
      g.fillText(`${label}  ${Math.round(v)}%`, 64, y);
      g.fillStyle = "rgba(255,255,255,0.12)";
      g.fillRect(64, y + 16, w - 128, 18);
      g.fillStyle = color;
      g.fillRect(64, y + 16, ((w - 128) * Math.max(0, Math.min(100, v))) / 100, 18);
    };
    meter("Processor", this.shown.cpu, 380, "#34d399");
    meter("Memory", this.shown.mem, 470, "#38bdf8");
    g.fillStyle = "rgba(255,255,255,0.4)";
    g.font = "400 24px 'Michroma', sans-serif";
    g.fillText("ORBIT", w - 160, h - 40);
    // Brightness: dim the whole picture.
    const b = this.shown.brightness;
    if (b != null && b < 100) {
      g.fillStyle = `rgba(0,0,0,${(1 - Math.max(0.15, b / 100)) * 0.85})`;
      g.fillRect(0, 0, w, h);
    }
    this.screenTex.needsUpdate = true;
  }

  // ------------------------------------------------------------ live

  update(l: Live) {
    this.live = l;
  }
  setLabel(id: PartId, el: HTMLElement | null) {
    if (el) this.labels.set(id, el);
    else this.labels.delete(id);
  }
  select(id: PartId | null) {
    this.selected = id;
  }
  /** Lift the keyboard deck away to show the inside (or put it back). */
  setOpen(open: boolean) {
    this.wantOpen = open;
  }
  get isOpen() {
    return this.wantOpen;
  }

  private frame = () => {
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.05, this.clock.getDelta());
    const t = this.clock.elapsedTime;
    const k = 1 - Math.exp(-dt * 4);
    const s = this.shown;
    const l = this.live;
    s.cpu += (l.cpu - s.cpu) * k;
    s.mem += (l.mem - s.mem) * k;
    s.disk += (l.disk - s.disk) * k;
    s.net += (l.net - s.net) * k;
    s.temp = l.temp == null ? null : (s.temp ?? l.temp) + (l.temp - (s.temp ?? l.temp)) * k;
    s.battery = l.battery == null ? null : (s.battery ?? l.battery) + (l.battery - (s.battery ?? l.battery)) * k;
    s.brightness = l.brightness;
    s.charging = l.charging;
    s.signal = l.signal;
    s.cooling = l.cooling;

    // Open / close the deck.
    this.openT += ((this.wantOpen ? 1 : 0) - this.openT) * Math.min(1, dt * 3.5);
    const e = this.openT;
    this.deck.position.y = e * 2.4;
    this.deck.position.z = e * 1.2;
    this.deck.rotation.x = -e * 0.35;
    for (const m of this.deckMats) m.opacity = 1 - e * 0.88;
    this.deck.visible = e < 0.995;
    this.inside.visible = e > 0.02;

    // CPU heat: colour from temperature when known, else load.
    const heat = s.temp != null ? Math.max(0, Math.min(1, (s.temp - 40) / 55)) : s.cpu / 100;
    const col = lerpColor(
      [
        [0, "#22d3ee"],
        [0.45, "#34d399"],
        [0.7, "#f59e0b"],
        [1, "#ef4444"],
      ],
      heat,
    );
    this.cpuTop.emissive.copy(col);
    this.cpuTop.emissiveIntensity = 0.15 + (s.cpu / 100) * 0.9 + Math.sin(t * 3) * 0.04;
    (this.cpuGlow.material as THREE.MeshBasicMaterial).color.copy(col);
    (this.cpuGlow.material as THREE.MeshBasicMaterial).opacity = (0.1 + (s.cpu / 100) * 0.45) * e;
    this.pipeMat.emissiveIntensity = Math.max(0, heat - 0.4) * 0.9;
    this.keyMat.emissiveIntensity = 0.015 + (s.cpu / 100) * 0.1;
    this.keyMat.emissive.copy(col);

    // Fan: faster with load; cooling mode caps the CPU, so it settles lower.
    const fanSpeed = 2 + (s.cpu / 100) * 30 * (s.cooling ? 0.7 : 1);
    if (!this.reduced) this.fanBlades.rotation.y += dt * fanSpeed;
    // Air out of the vent.
    const ap = this.air.geometry.getAttribute("position") as THREE.BufferAttribute;
    const am = this.air.material as THREE.PointsMaterial;
    am.opacity = 0.15 + (fanSpeed / 32) * 0.55;
    am.color.set(s.cooling ? "#7dd3fc" : heat > 0.6 ? "#fdba74" : "#cbd5e1");
    for (let i = 0; i < ap.count; i++) {
      let z = ap.getZ(i) - dt * this.airVel[i] * (0.4 + fanSpeed / 14);
      if (z < -D / 2 - 1.8) z = -D / 2;
      ap.setZ(i, z);
      ap.setY(i, ap.getY(i) + dt * 0.05 * Math.sin(t + i));
      if (ap.getY(i) > BH + 0.4) ap.setY(i, BH * 0.3);
    }
    ap.needsUpdate = true;

    for (const f of this.ramFills) {
      f.scale.x = Math.max(0.01, s.mem / 100);
      f.position.x = 1.4 - 0.65 + (1.3 * f.scale.x) / 2;
    }
    this.ssdLeds.forEach((m, i) => {
      const on = s.disk > 2 && Math.sin(t * (6 + s.disk / 4) + i * 1.7) > 1 - s.disk / 60;
      m.emissiveIntensity = on ? 2.4 : 0.08;
    });
    const b = s.battery ?? 0;
    const bc = lerpColor(
      [
        [0, "#ef4444"],
        [25, "#f59e0b"],
        [50, "#34d399"],
        [100, "#34d399"],
      ],
      b,
    );
    for (const [i, c] of this.cells.entries()) {
      // Left cell holds the first half of the charge, right cell the second.
      const part = Math.max(0, Math.min(1, (b - i * 50) / 50));
      c.fill.visible = s.battery != null && part > 0.01;
      c.fill.scale.x = Math.max(0.02, part);
      c.fill.position.x = (i ? 1.45 : -1.45) - 1.225 + (2.45 * c.fill.scale.x) / 2;
      c.mat.color.copy(bc);
      c.mat.emissive.copy(bc);
      c.mat.emissiveIntensity = s.charging ? 0.45 + (Math.sin(t * 3 + i) + 1) * 0.35 : 0.5;
    }
    const netRate = Math.min(1, Math.log10(1 + s.net) / 7);
    for (const r of this.wifiRings) {
      r.t = (r.t + dt * (0.25 + netRate * 1.2)) % 1;
      r.mesh.scale.setScalar(1 + r.t * (2 + ((s.signal ?? 50) / 100) * 4));
      (r.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - r.t) * (0.2 + netRate * 0.6) * Math.max(0.25, e);
    }
    if (t - this.lastScreen > 0.5) {
      this.lastScreen = t;
      this.drawScreen();
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.placeLabels(e);
  };

  private placeLabels(open: number) {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    for (const [id, el] of this.labels) {
      const box = this.hitboxes.find((b) => b.userData.id === id);
      if (!box) continue;
      const p = new THREE.Vector3();
      box.getWorldPosition(p);
      p.y += id === "screen" ? 0.2 : 0.35;
      p.project(this.camera);
      // Inside parts are labelled only when the laptop is open.
      const visible = p.z < 1 && (id === "screen" || open > 0.6);
      el.style.transform = `translate(-50%, -100%) translate(${((p.x + 1) / 2) * w}px, ${((1 - p.y) / 2) * h}px)`;
      el.style.opacity = visible ? "1" : "0";
      el.style.pointerEvents = visible ? "auto" : "none";
      el.style.zIndex = id === this.selected ? "2" : "1";
    }
  }

  private pick(ev: PointerEvent | MouseEvent): PartId | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1), this.camera);
    // Inside parts can be picked only when the laptop is open.
    const pickable = this.hitboxes.filter((b) => b.userData.id === "screen" || this.openT > 0.6);
    const hit = this.ray.intersectObjects(pickable, false)[0];
    return (hit?.object.userData.id as PartId) ?? null;
  }
  private move = (ev: PointerEvent) => {
    const id = this.pick(ev);
    if (id !== this.hovered) {
      this.hovered = id;
      this.renderer.domElement.style.cursor = id ? "pointer" : "grab";
      this.onHover(id);
    }
  };
  private leave = () => {
    this.hovered = null;
    this.onHover(null);
  };
  private click = (ev: MouseEvent) => this.onPick(this.pick(ev));

  private resize() {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = `${w}px`;
    this.renderer.domElement.style.height = `${h}px`;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    const el = this.renderer.domElement;
    el.removeEventListener("pointermove", this.move);
    el.removeEventListener("click", this.click);
    el.removeEventListener("pointerleave", this.leave);
    this.controls.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      (Array.isArray(mat) ? mat : mat ? [mat] : []).forEach((x) => {
        (x as THREE.MeshStandardMaterial).map?.dispose();
        x.dispose();
      });
    });
    this.scene.environment?.dispose();
    this.renderer.dispose();
    el.remove();
  }
}
