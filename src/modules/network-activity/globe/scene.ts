// The three.js side of the network globe: an earth painted from country outlines, a soft
// atmosphere, arcs from "you" to each destination country with travelling pulses, and pulsing
// markers. Interaction: drag to turn, wheel to zoom, hover/click markers.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { FlowRisk } from "@/shared/types";
import { angleBetween, BY_CODE, COUNTRIES, latLonToXyz, type CountryGroup } from "./geo-math";

export interface Palette {
  ocean: string;
  land: string;
  border: string;
  accent: string;
  risk: Record<FlowRisk, string>;
}

const v3 = (lat: number, lon: number, r = 1) => new THREE.Vector3(...latLonToXyz(lat, lon, r));

interface Arc {
  code: string;
  curve: THREE.QuadraticBezierCurve3;
  pulses: THREE.Mesh[];
  speed: number;
}

export class GlobeScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
  private controls: OrbitControls;
  private earth: THREE.Mesh;
  private texCanvas = document.createElement("canvas");
  private texture: THREE.CanvasTexture;
  private dynamic = new THREE.Group();
  private arcs: Arc[] = [];
  private hits: THREE.Mesh[] = [];
  private rings: { mesh: THREE.Mesh; phase: number }[] = [];
  private raf = 0;
  private clock = new THREE.Clock();
  private idleSince = performance.now();
  private flyTo: { from: THREE.Vector3; to: THREE.Vector3; t0: number } | null = null;
  private ray = new THREE.Raycaster();
  private reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  private ro: ResizeObserver;
  private groups: CountryGroup[] = [];
  private placed = false;
  private home: string | null = null;
  onHover: (code: string | null, x: number, y: number) => void = () => {};
  onPick: (code: string | null) => void = () => {};

  constructor(
    private host: HTMLElement,
    private pal: Palette,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = "block";
    this.renderer.domElement.style.touchAction = "none";

    this.camera.position.set(0, 0.8, 4.1);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.enablePan = false;
    this.controls.minDistance = 1.15;
    this.controls.maxDistance = 6;
    this.controls.rotateSpeed = 0.5;
    this.controls.zoomSpeed = 0.7;
    this.controls.addEventListener("start", () => {
      this.idleSince = Infinity;
      this.flyTo = null;
    });
    this.controls.addEventListener("end", () => (this.idleSince = performance.now()));

    // Earth: a sphere wearing a texture painted from the country outlines.
    this.texCanvas.width = 4096;
    this.texCanvas.height = 2048;
    this.texture = new THREE.CanvasTexture(this.texCanvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    this.earth = new THREE.Mesh(
      new THREE.SphereGeometry(1, 128, 96),
      new THREE.MeshPhongMaterial({ map: this.texture, shininess: 14, specular: new THREE.Color("#0d2a1c") }),
    );
    this.scene.add(this.earth);
    this.paint();

    // Atmosphere: a back-facing shell that glows at the rim.
    const glow = new THREE.Mesh(
      new THREE.SphereGeometry(1.12, 64, 48),
      new THREE.ShaderMaterial({
        uniforms: { color: { value: new THREE.Color(pal.accent) } },
        vertexShader: "varying vec3 vN; void main(){ vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
        fragmentShader: "uniform vec3 color; varying vec3 vN; void main(){ float i = pow(0.68 - dot(vN, vec3(0.0,0.0,1.0)), 3.2); gl_FragColor = vec4(color, 1.0) * i * 0.75; }",
        side: THREE.BackSide,
        blending: THREE.AdditiveBlending,
        transparent: true,
        depthWrite: false,
      }),
    );
    this.scene.add(glow);

    // Stars.
    const stars = new THREE.BufferGeometry();
    const pos = new Float32Array(1500 * 3);
    for (let i = 0; i < 1500; i++) {
      const v = new THREE.Vector3().randomDirection().multiplyScalar(30 + Math.random() * 20);
      pos.set([v.x, v.y, v.z], i * 3);
    }
    stars.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    this.scene.add(new THREE.Points(stars, new THREE.PointsMaterial({ color: "#9fb8a8", size: 0.06, transparent: true, opacity: 0.6, depthWrite: false })));

    this.scene.add(new THREE.AmbientLight("#ffffff", 1.6));
    const sun = new THREE.DirectionalLight("#ffffff", 1.4);
    sun.position.set(-3, 2, 4);
    this.camera.add(sun);
    this.scene.add(this.camera);
    this.scene.add(this.dynamic);

    const el = this.renderer.domElement;
    el.addEventListener("pointermove", this.move);
    el.addEventListener("pointerleave", this.leave);
    el.addEventListener("click", this.click);
    el.addEventListener("pointerdown", this.down);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    this.raf = requestAnimationFrame(this.frame);
  }

  /** Paint the earth texture: ocean, graticule, land, borders, and tint for countries with traffic. */
  private paint() {
    const W = this.texCanvas.width;
    const H = this.texCanvas.height;
    const g = this.texCanvas.getContext("2d")!;
    const x = (lon: number) => ((lon + 180) / 360) * W;
    const y = (lat: number) => ((90 - lat) / 180) * H;
    const sea = g.createLinearGradient(0, 0, 0, H);
    sea.addColorStop(0, "#04100b");
    sea.addColorStop(0.5, this.pal.ocean);
    sea.addColorStop(1, "#04100b");
    g.fillStyle = sea;
    g.fillRect(0, 0, W, H);
    g.strokeStyle = "rgba(120,200,160,0.07)";
    g.lineWidth = 1.5;
    for (let lon = -180; lon <= 180; lon += 15) {
      g.beginPath();
      g.moveTo(x(lon), 0);
      g.lineTo(x(lon), H);
      g.stroke();
    }
    for (let lat = -75; lat <= 75; lat += 15) {
      g.beginPath();
      g.moveTo(0, y(lat));
      g.lineTo(W, y(lat));
      g.stroke();
    }
    const traffic = new Map(this.groups.map((gr) => [gr.code, gr]));
    const max = Math.max(1, ...this.groups.map((gr) => gr.conns.length));
    for (const c of COUNTRIES) {
      const t = traffic.get(c.a);
      for (const poly of c.p) {
        g.beginPath();
        for (const ring of poly) {
          for (let i = 0; i < ring.length; i += 2) {
            // Rings that cross the antimeridian are rare at 1:110m; draw them as-is.
            if (i === 0) g.moveTo(x(ring[i]), y(ring[i + 1]));
            else g.lineTo(x(ring[i]), y(ring[i + 1]));
          }
          g.closePath();
        }
        g.fillStyle = this.pal.land;
        g.fill("evenodd");
        if (t || c.a === this.home) {
          g.globalAlpha = c.a === this.home ? 0.35 : 0.18 + 0.5 * (t!.conns.length / max);
          g.fillStyle = c.a === this.home ? "#ffffff" : this.pal.risk[t!.risk];
          g.fill("evenodd");
          g.globalAlpha = 1;
        }
        g.strokeStyle = this.pal.border;
        g.lineWidth = 1.6;
        g.stroke();
      }
    }
    this.texture.needsUpdate = true;
  }

  /** Replace the arcs and markers with the current connections. */
  setData(groups: CountryGroup[], home: string | null) {
    const changed = home !== this.home || JSON.stringify(groups.map((g) => [g.code, g.conns.length, g.risk])) !== JSON.stringify(this.groups.map((g) => [g.code, g.conns.length, g.risk]));
    this.groups = groups;
    this.home = home;
    if (!changed) return;
    this.paint();
    this.dynamic.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
    this.dynamic.clear();
    this.arcs = [];
    this.hits = [];
    this.rings = [];

    const homeMeta = home ? BY_CODE.get(home) : undefined;
    // Start with "you" facing the camera, a little below centre so arcs rise into view.
    if (homeMeta && !this.placed) {
      this.placed = true;
      this.camera.position.copy(v3(homeMeta.c[1] + 18, homeMeta.c[0] - 20, this.camera.position.length()));
    }
    if (homeMeta) {
      const p = v3(homeMeta.c[1], homeMeta.c[0], 1.003);
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.018, 16, 12), new THREE.MeshBasicMaterial({ color: "#ffffff" }));
      dot.position.copy(p);
      this.dynamic.add(dot);
      this.addRing(p, "#ffffff", 0.05, 0);
    }
    const max = Math.max(1, ...groups.map((g) => g.conns.length));
    groups.forEach((gr, i) => {
      const color = this.pal.risk[gr.risk];
      const end = v3(gr.at[1], gr.at[0], 1.003);
      const size = 0.012 + 0.022 * Math.sqrt(gr.conns.length / max);
      const dot = new THREE.Mesh(new THREE.SphereGeometry(size, 16, 12), new THREE.MeshBasicMaterial({ color }));
      dot.position.copy(end);
      this.dynamic.add(dot);
      this.addRing(end, color, size * 2.2, i * 0.37);
      // A bigger invisible target makes small markers easy to hover.
      const hit = new THREE.Mesh(new THREE.SphereGeometry(Math.max(0.045, size * 2), 8, 6), new THREE.MeshBasicMaterial({ visible: false }));
      hit.position.copy(end);
      hit.userData.code = gr.code;
      this.dynamic.add(hit);
      this.hits.push(hit);

      if (!homeMeta || gr.code === home) return;
      const start = v3(homeMeta.c[1], homeMeta.c[0], 1.003);
      const ang = angleBetween(homeMeta.c, gr.at);
      const mid = start.clone().add(end).normalize().multiplyScalar(1 + 0.08 + ang * 0.22);
      const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
      const tube = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 64, 0.0028 + 0.002 * (gr.conns.length / max), 6, false),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }),
      );
      this.dynamic.add(tube);
      const pulses: THREE.Mesh[] = [];
      const n = Math.min(5, 1 + Math.floor(gr.conns.length / 3));
      for (let k = 0; k < n; k++) {
        const p = new THREE.Mesh(new THREE.SphereGeometry(0.009, 10, 8), new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.95 }));
        p.userData.offset = k / n;
        this.dynamic.add(p);
        pulses.push(p);
      }
      this.arcs.push({ code: gr.code, curve, pulses, speed: 0.12 + 0.18 / (1 + ang) });
    });
  }

  private addRing(at: THREE.Vector3, color: string, size: number, phase: number) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(size * 0.75, size, 32), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false }));
    ring.position.copy(at);
    ring.lookAt(at.clone().multiplyScalar(2));
    this.dynamic.add(ring);
    this.rings.push({ mesh: ring, phase });
  }

  /** Zoom in (factor < 1) or out (> 1), keeping the view direction; null resets to the start distance. */
  zoom(factor: number | null) {
    const from = this.camera.position.clone();
    const len = factor == null ? 4.1 : Math.max(this.controls.minDistance, Math.min(this.controls.maxDistance, from.length() * factor));
    this.flyTo = { from, to: from.clone().setLength(len), t0: performance.now() };
  }

  /** Turn the globe so a country faces the camera. */
  focus(code: string) {
    const c = BY_CODE.get(code);
    if (!c) return;
    const dist = this.camera.position.length();
    this.flyTo = { from: this.camera.position.clone(), to: v3(c.c[1], c.c[0], Math.max(2.4, Math.min(dist, 4.1))), t0: performance.now() };
    this.idleSince = Infinity;
  }

  private frame = () => {
    this.raf = requestAnimationFrame(this.frame);
    const t = this.clock.getElapsedTime();
    if (this.flyTo) {
      const k = Math.min(1, (performance.now() - this.flyTo.t0) / 900);
      const e = 1 - (1 - k) ** 3;
      const len = this.flyTo.from.length() + (this.flyTo.to.length() - this.flyTo.from.length()) * e;
      this.camera.position.copy(this.flyTo.from.clone().normalize().lerp(this.flyTo.to.clone().normalize(), e).normalize().multiplyScalar(len));
      if (k >= 1) {
        this.flyTo = null;
        this.idleSince = performance.now() + 4000;
      }
    }
    // Turn slowly by itself after a few idle seconds.
    this.controls.autoRotate = !this.reduced && !this.flyTo && performance.now() - this.idleSince > 5000;
    this.controls.autoRotateSpeed = 0.35;
    this.controls.update();
    const speedK = this.reduced ? 0.3 : 1;
    for (const a of this.arcs)
      for (const p of a.pulses) {
        const u = (t * a.speed * speedK + (p.userData.offset as number)) % 1;
        p.position.copy(a.curve.getPoint(u));
        (p.material as THREE.MeshBasicMaterial).opacity = Math.sin(u * Math.PI) * 0.95;
      }
    for (const r of this.rings) {
      const u = (t * 0.6 * speedK + r.phase) % 1;
      r.mesh.scale.setScalar(1 + u * 1.6);
      (r.mesh.material as THREE.MeshBasicMaterial).opacity = 0.6 * (1 - u);
    }
    this.renderer.render(this.scene, this.camera);
  };

  private pick(ev: MouseEvent): string | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(ndc, this.camera);
    const hit = this.ray.intersectObjects([this.earth, ...this.hits], false)[0];
    return hit && hit.object !== this.earth ? (hit.object.userData.code as string) : null;
  }

  private move = (ev: PointerEvent) => {
    const code = this.pick(ev);
    this.renderer.domElement.style.cursor = code ? "pointer" : "grab";
    const r = this.renderer.domElement.getBoundingClientRect();
    this.onHover(code, ev.clientX - r.left, ev.clientY - r.top);
  };
  private leave = () => this.onHover(null, 0, 0);
  private downAt = { x: 0, y: 0 };
  private down = (ev: PointerEvent) => (this.downAt = { x: ev.clientX, y: ev.clientY });
  private click = (ev: MouseEvent) => {
    // A drag to turn the globe also ends in a click; only a still click picks.
    if (Math.hypot(ev.clientX - this.downAt.x, ev.clientY - this.downAt.y) > 5) return;
    const code = this.pick(ev);
    this.onPick(code);
    if (code) this.focus(code);
  };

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
    el.removeEventListener("pointerleave", this.leave);
    el.removeEventListener("click", this.click);
    el.removeEventListener("pointerdown", this.down);
    this.controls.dispose();
    this.scene.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.Points) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
    this.texture.dispose();
    this.renderer.dispose();
    el.remove();
  }
}
