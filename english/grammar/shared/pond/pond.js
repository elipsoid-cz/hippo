// Hroší jezírko ve 3D: každé téma testu je jedna kytka, uprostřed malý HippoBee. Na konci z něj vyroste ten z loga.
// Použití: createPond(host, { topics: [{ icon, name, color }], onSelect(i), onDrop(i), onHippo() })
//   → { update({ stages: [0–4], drops: [bool], cool: bool }), portrait(i, stage) → data URL, setMood(stupně slunce | null) }
// Světlo jde podle skutečné výšky slunce; ve dne dostane rodič hosta třídu pond-day.
// Když WebGL není k dispozici, createPond vyhodí chybu a stránka má jezírko schovat.
import * as THREE from './three/three.module.min.js';
import { RoomEnvironment } from './three/RoomEnvironment.js';

// ── Materiály ───────────────────────────────────────────────────
const mat = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.7, ...extra });
const M = {
    ink: new THREE.MeshPhysicalMaterial({ color: '#0d0a14', roughness: 0.08, clearcoat: 1 }),
    line: mat('#2a2233', { roughness: 0.9 }), white: new THREE.MeshBasicMaterial({ color: '#ffffff' }),
    stem: mat('#4f7d46'), leaf: mat('#5c9150', { side: THREE.DoubleSide, roughness: 0.55 }), leafDark: mat('#3c6b43', { side: THREE.DoubleSide, roughness: 0.55 }),
    grass: mat('#36593c', { roughness: 1 }), rock: mat('#5b5570', { flatShading: true, roughness: 0.95 }), stone: mat('#6d6883', { flatShading: true, roughness: 0.85 }),
    soil: mat('#3a2a26', { roughness: 1 }), seed: mat('#b08a5a', { roughness: 0.5 }), pollen: mat('#ffcf6b', { emissive: '#ffae2b', emissiveIntensity: 0.9 }),
    gold: new THREE.MeshStandardMaterial({ color: '#d9a441', metalness: 0.95, roughness: 0.25 }),
    drop: new THREE.MeshPhysicalMaterial({ color: '#58c4ff', roughness: 0.05, clearcoat: 1, emissive: '#1f8fe0', emissiveIntensity: 0.55 })
};
const sphere = new THREE.SphereGeometry(1, 40, 28);
function ball(m0, r, pos, parent, rot) {
    const m = new THREE.Mesh(sphere, m0);
    Array.isArray(r) ? m.scale.set(...r) : m.scale.setScalar(r);
    m.position.set(...pos);
    if (rot) m.rotation.set(...rot);
    m.castShadow = m.receiveShadow = true;
    parent && parent.add(m);
    return m;
}
function tube(points, r, m0, parent) {
    const m = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p))), 24, r, 10), m0);
    m.castShadow = true;
    parent && parent.add(m);
    for (const p of [points[0], points[points.length - 1]]) ball(m0, r, p, parent);
    return m;
}
// levný hladký šum
const noise = (x, y, z) => (Math.sin(x * 2.1 + Math.sin(z * 1.7 + y)) + Math.sin(y * 2.7 + Math.sin(x * 1.9 - z)) + Math.sin(z * 2.3 + Math.sin(y * 2.2 + x * 0.7))) / 3;
// měkké světélko (světlušky, záře květů)
const glowTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const q = c.getContext('2d'), g = q.createRadialGradient(32, 32, 0, 32, 32, 32);
    for (let i = 0; i <= 12; i++) { const v = Math.round(255 * Math.pow(1 - i / 12, 2.6)); g.addColorStop(i / 12, `rgb(${v},${v},${v})`); }
    q.fillStyle = g; q.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
})();
const glow = (color, size, opacity) => {
    const q = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending }));
    q.scale.setScalar(size); q.raycast = () => {};
    return q;
};

// místa kytek [x, z], pořadí = pořadí témat
const PLACES = [[-3.3, -1.45], [-2.0, -2.25], [2.0, -2.25], [3.3, -1.45], [-4.05, 0.4], [-1.95, 2.5], [1.95, 2.5], [4.05, 0.4]];

// ── Hladké modelování: SDF → síť (surface nets) ─────────────────
let seedN = 7; const rnd = () => (seedN = seedN * 16807 % 2147483647) / 2147483647;

const V = (x, y, z = 0) => Math.sqrt(x * x + y * y + z * z); // Math.hypot je řádově pomalejší
function ell(x, y, z, cx, cy, cz, rx, ry, rz) {
    x -= cx; y -= cy; z -= cz;
    const a = V(x / rx, y / ry, z / rz), b = V(x / rx / rx, y / ry / ry, z / rz / rz);
    return b < 1e-6 ? -Math.min(rx, ry, rz) : a * (a - 1) / b;
}
function capsule(x, y, z, a, b, r) {
    const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2], px = x - a[0], py = y - a[1], pz = z - a[2];
    const h = Math.min(1, Math.max(0, (px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz)));
    return V(px - bx * h, py - by * h, pz - bz * h) - r;
}
const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k / 4; };
const step01 = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

function surfaceNet(f, min, max, h, colorAt) {
    const n = [0, 1, 2].map(i => Math.ceil((max[i] - min[i]) / h) + 1), [nx, ny, nz] = n;
    const at = (i, j, k) => i + nx * (j + ny * k);
    const val = new Float32Array(nx * ny * nz), id = new Int32Array(nx * ny * nz).fill(-1);
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++)
        val[at(i, j, k)] = f(min[0] + i * h, min[1] + j * h, min[2] + k * h);
    const pos = [], nor = [], col = [], idx = [];
    const edges = [];
    for (let a = 0; a < 8; a++) for (const b of [1, 2, 4]) if (!(a & b)) edges.push([a, a | b]);
    for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
        let x = 0, y = 0, z = 0, c = 0;
        for (const [a, b] of edges) {
            const va = val[at(i + (a & 1), j + (a >> 1 & 1), k + (a >> 2))], vb = val[at(i + (b & 1), j + (b >> 1 & 1), k + (b >> 2))];
            if (va < 0 === vb < 0) continue;
            const t = va / (va - vb);
            x += (a & 1) + t * ((b & 1) - (a & 1)); y += (a >> 1 & 1) + t * ((b >> 1 & 1) - (a >> 1 & 1)); z += (a >> 2) + t * ((b >> 2) - (a >> 2)); c++;
        }
        if (!c) continue;
        let p = [min[0] + (i + x / c) * h, min[1] + (j + y / c) * h, min[2] + (k + z / c) * h], g;
        for (let it = 0; it < 2; it++) {
            const e = 0.004, [X, Y, Z] = p;
            g = [f(X + e, Y, Z) - f(X - e, Y, Z), f(X, Y + e, Z) - f(X, Y - e, Z), f(X, Y, Z + e) - f(X, Y, Z - e)];
            const l = V(...g) || 1, d = Math.max(-h / 2, Math.min(h / 2, f(X, Y, Z)));
            g = g.map(v => v / l);
            p = p.map((v, q) => v - g[q] * d);
        }
        id[at(i, j, k)] = pos.length / 3;
        pos.push(...p); nor.push(...g); col.push(...colorAt(...p));
    }
    const quad = (a, b, c, d, flip) => flip ? idx.push(a, c, b, a, d, c) : idx.push(a, b, c, a, c, d);
    for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
        const s = val[at(i, j, k)] < 0;
        if (s !== val[at(i + 1, j, k)] < 0) quad(id[at(i, j - 1, k - 1)], id[at(i, j, k - 1)], id[at(i, j, k)], id[at(i, j - 1, k)], !s);
        if (s !== val[at(i, j + 1, k)] < 0) quad(id[at(i - 1, j, k - 1)], id[at(i - 1, j, k)], id[at(i, j, k)], id[at(i, j, k - 1)], !s);
        if (s !== val[at(i, j, k + 1)] < 0) quad(id[at(i - 1, j - 1, k)], id[at(i, j - 1, k)], id[at(i, j, k)], id[at(i - 1, j, k)], !s);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    return geo;
}

// ── Malý HippoBee: velké oči, zavalitý; z něj na konci vyroste ten z loga ──
function makeBaby() {
    const g = new THREE.Group();
    const ARM = [[0.68, 0.88, 0.14], [0.53, 0.66, 0.70]];
    const torso = (ax, y, z) => ell(ax, y, z, 0, 0.64, -0.05, 0.84, 0.74, 0.70);
    const f = (x, y, z) => {
        const ax = Math.abs(x);
        let d = torso(ax, y, z);
        d = smin(d, ell(ax, y, z, 0, 1.70, 0.05, 0.86, 0.68, 0.68), 0.14);
        let m = ell(ax, y, z, 0, 1.42, 0.52, 0.75, 0.40, 0.46);
        m = smin(m, ell(ax, y, z, 0.30, 1.50, 0.80, 0.37, 0.31, 0.31), 0.16);
        d = smin(d, m, 0.14);
        d = smin(d, capsule(ax, y, z, ...ARM, 0.19), 0.1);
        return smin(d, ell(ax, y, z, 0.46, 0.06, 0.34, 0.31, 0.34, 0.40), 0.1);
    };
    const armD = (ax, y, z) => capsule(ax, y, z, ...ARM, 0.19), footD = (ax, y, z) => ell(ax, y, z, 0.46, 0.06, 0.34, 0.31, 0.34, 0.40);
    const furry = (ax, y, z) => y > 0.16 && y < 1.1 && torso(ax, y, z) < 0.035 && armD(ax, y, z) > 0.035 && footD(ax, y, z) > 0.03;
    const C = s => new THREE.Color(s), c = new THREE.Color();
    const base = C('#9183a3'), light = C('#b9a7c4'), peach = C('#e88a86'), yellow = C('#f2b02a'), dark = C('#241b3d');
    const isDark = (y, z) => Math.sin((y - z * 0.12) * 19.5 + 0.6) > 0.12;
    const geo = surfaceNet(f, [-1.15, -0.4, -0.95], [1.15, 2.55, 1.3], 0.04, (x, y, z) => {
        const ax = Math.abs(x);
        if (furry(ax, y, z)) { c.copy(isDark(y, z) ? dark : yellow); return [c.r, c.g, c.b]; }
        c.copy(base);
        c.lerp(light, step01(0.1, -0.06, ell(ax, y, z, 0, 1.40, 0.74, 0.72, 0.38, 0.48)));
        c.lerp(peach, 0.55 * step01(0.27, 0.05, V(ax - 0.69, (y - 1.60) * 1.2, z - 0.52)));
        return [c.r, c.g, c.b];
    });
    const body = new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.5, clearcoat: 0.25, clearcoatRoughness: 0.5 }));
    body.castShadow = body.receiveShadow = true;
    g.add(body);

    // chlupy
    {
        const P = geo.attributes.position, N = geo.attributes.normal, spotsF = [];
        for (let i = 0; i < P.count; i++) { const x = P.getX(i), y = P.getY(i), z = P.getZ(i); if (furry(Math.abs(x), y, z)) for (let q = 0; q < 2; q++) spotsF.push(i); }
        const hair = new THREE.InstancedMesh(new THREE.ConeGeometry(0.016, 0.12, 5).translate(0, 0.045, 0), new THREE.MeshStandardMaterial({ roughness: 0.75 }), spotsF.length);
        const o = new THREE.Object3D(), up = new THREE.Vector3(0, 1, 0), n = new THREE.Vector3(), r = k => (rnd() - 0.5) * k;
        spotsF.forEach((i, q) => {
            const y = P.getY(i), z = P.getZ(i);
            o.position.set(P.getX(i) + r(0.04), y + r(0.04), z + r(0.03));
            n.set(N.getX(i) + r(0.7), N.getY(i) - 0.45 + r(0.6), N.getZ(i) + r(0.7)).normalize();
            o.quaternion.setFromUnitVectors(up, n); o.scale.set(1, 0.7 + rnd() * 0.6, 1); o.updateMatrix();
            hair.setMatrixAt(q, o.matrix);
            c.copy(isDark(y, z) ? dark : yellow); c.offsetHSL(r(0.03), 0, r(0.09)); hair.setColorAt(q, c);
        });
        hair.castShadow = hair.receiveShadow = true;
        g.add(hair);
    }
    const surf = (x, y, fn = f) => { let z = 1.6; for (let i = 0; i < 200; i++) { const d = fn(x, y, z); if (d < 0.002 || z < -1) break; z -= Math.max(0.002, d * 0.7); } return z; };

    const eyes = [], happy = [], skin = mat('#9183a3', { roughness: 0.5 }), inner = mat('#cf8d9f'), nail = mat('#d8cad4', { roughness: 0.4 });
    for (const s of [-1, 1]) {
        const x = 0.36 * s, y = 1.97, e = new THREE.Group();
        e.position.set(x, y, surf(x, y) - 0.03);
        e.rotation.set(-0.22, 0.38 * s, 0);
        ball(M.ink, [0.155, 0.185, 0.09], [0, 0, 0], e);
        ball(M.white, [0.058, 0.064, 0.02], [0.042, 0.072, 0.077], e).castShadow = false;
        ball(M.white, [0.027, 0.03, 0.012], [-0.055, -0.065, 0.08], e).castShadow = false;
        g.add(e); eyes.push(e);
        const hp = new THREE.Group(); hp.position.copy(e.position); hp.rotation.copy(e.rotation);
        tube([[-0.13, -0.03, 0.05], [-0.075, 0.06, 0.07], [0, 0.09, 0.075], [0.075, 0.06, 0.07], [0.13, -0.03, 0.05]], 0.026, M.ink, hp);
        hp.visible = false; g.add(hp); happy.push(hp);
        // nozdry, pihy po vouscích, zoubky
        ball(M.line, [0.062, 0.048, 0.03], [0.24 * s, 1.68, surf(0.24 * s, 1.68) - 0.006], g, [-0.55, 0.2 * s, 0.35 * s]);
        for (const [a, b] of [[0.34, 1.52], [0.43, 1.55], [0.41, 1.46]]) ball(M.line, 0.012, [a * s, b, surf(a * s, b)], g).castShadow = false;
        // drápky
        for (const k of [-1, 0, 1]) {
            ball(nail, [0.05, 0.04, 0.035], [0.53 * s + k * 0.085, 0.62 - Math.abs(k) * 0.01, 0.875 - Math.abs(k) * 0.03], g, [0.5, 0, 0]);
            ball(nail, [0.068, 0.055, 0.045], [0.46 * s + k * 0.145, -0.04, 0.715 - Math.abs(k) * 0.055], g);
        }
    }
    tube([-0.42, -0.34, -0.18, 0, 0.18, 0.34, 0.42].map(x => { const y = 1.31 + 1.05 * x * x; return [x, y, surf(x, y) + 0.004]; }), 0.021, M.line, g);

    // uši s kroužkem
    const ears = [];
    for (const s of [-1, 1]) {
        const e = new THREE.Group(); e.position.set(0.66 * s, 2.08, 0); e.rotation.z = -0.75 * s;
        ball(skin, [0.18, 0.21, 0.12], [0, 0.12, 0], e); ball(inner, [0.11, 0.135, 0.06], [0, 0.125, 0.078], e);
        if (s > 0) { const r = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.016, 12, 32), M.gold); r.position.set(0.14, 0.05, 0.08); r.castShadow = true; e.add(r); }
        g.add(e); ears.push(e);
    }
    // tykadla
    const feelers = [], black = new THREE.MeshPhysicalMaterial({ color: '#17131f', roughness: 0.3, clearcoat: 0.8 });
    for (const s of [-1, 1]) {
        const a = new THREE.Group(); a.position.set(0.22 * s, 2.34, 0.06);
        tube([[0, -0.03, 0], [0.02 * s, 0.16, 0], [0.09 * s, 0.31, 0.03], [0.2 * s, 0.4, 0.08]], 0.026, black, a);
        ball(black, 0.05, [0, 0, 0], a); ball(black, 0.08, [0.23 * s, 0.42, 0.09], a);
        g.add(a); feelers.push(a);
    }
    // křídla
    const wings = [], film = new THREE.MeshPhysicalMaterial({ color: '#cfe6ff', transparent: true, opacity: 0.72, roughness: 0.15, iridescence: 1, iridescenceIOR: 1.35, clearcoat: 1, side: THREE.DoubleSide, depthWrite: false });
    const vein = new THREE.MeshStandardMaterial({ color: '#9a83cf', roughness: 0.5 });
    for (const s of [-1, 1]) for (const [len, w, rot, y] of [[1.35, 0.36, 0.62, 1.06], [1.05, 0.3, 1.25, 0.96], [0.72, 0.22, 1.85, 0.86]]) {
        const p = new THREE.Group(), sh = new THREE.Shape();
        sh.moveTo(0, 0); sh.bezierCurveTo(-w * 0.7, len * 0.35, -w * 1.25, len, 0, len); sh.bezierCurveTo(w * 1.25, len, w * 0.7, len * 0.35, 0, 0);
        const m = new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: 0.008, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.008, bevelSegments: 3, curveSegments: 32 }), film);
        m.castShadow = false; p.add(m);
        tube(sh.getPoints(20).map(q => [q.x, q.y, 0.01]), 0.011, vein, p);
        tube([[0, 0.05, 0.02], [0.02, len * 0.5, 0.02], [0, len * 0.92, 0.02]], 0.008, vein, p);
        for (const q of [-1, 1]) for (const k of [0.3, 0.5, 0.68]) tube([[0.01, len * k, 0.02], [q * w * 0.3, len * (k + 0.1), 0.02], [q * w * 0.62, len * (k + 0.13), 0.02]], 0.006, vein, p);
        const hinge = new THREE.Group(); hinge.position.set(0.3 * s, y, -0.62); p.rotation.z = -rot * s; hinge.add(p);
        g.add(hinge); wings.push({ hinge, s });
    }
    // ocásek
    for (let i = 0; i < 4; i++) ball(new THREE.MeshStandardMaterial({ color: i % 2 ? '#f2b02a' : '#241b3d', roughness: 0.8 }), 0.12 - i * 0.012, [0.5 + i * 0.13, 0.34 + i * i * 0.03, -0.62 - i * 0.03], g);
    return { group: g, eyes, happy, ears, feelers, wings };
}

// ── HippoBee: dospělejší proporce a výraz podle loga ────────────
function makeHippo() {
    const g = new THREE.Group();
    const ARM = [[0.76, 1.0, 0.12], [0.6, 0.68, 0.66]], ARM2 = ARM[0].reduce((a, v, i) => a + (ARM[1][i] - v) ** 2, 0);
    const torso = (ax, y, z) => ell(ax, y, z, 0, 0.72, -0.08, 0.93, 0.86, 0.8);
    const f = (x, y, z) => {
        const ax = Math.abs(x);
        let d = smin(torso(ax, y, z), ell(ax, y, z, 0, 1.88, -0.02, 0.64, 0.52, 0.58), 0.3);
        d = smin(d, ell(ax, y, z, 0, 1.44, 0.34, 0.56, 0.24, 0.52), 0.1);               // dolní čelist
        let m = ell(ax, y, z, 0, 1.68, 0.5, 0.64, 0.34, 0.54);
        m = smin(m, ell(ax, y, z, 0.29, 1.68, 0.86, 0.36, 0.3, 0.27), 0.16);            // pysky
        m = smin(m, ell(ax, y, z, 0.2, 1.93, 0.84, 0.13, 0.1, 0.13), 0.12);             // nozdry nahoře
        d = smin(d, m, 0.07);
        d = smin(d, ell(ax, y, z, 0.33, 2.13, 0.33, 0.19, 0.17, 0.2), 0.12);            // očnice
        d = smin(d, capsule(ax, y, z, ...ARM, 0.2), 0.1);
        return smin(d, ell(ax, y, z, 0.48, 0.06, 0.34, 0.32, 0.36, 0.42), 0.1);
    };
    const armD = (ax, y, z) => capsule(ax, y, z, ...ARM, 0.2), footD = (ax, y, z) => ell(ax, y, z, 0.48, 0.06, 0.34, 0.32, 0.36, 0.42);
    const furry = (ax, y, z) => y > 0.16 && y < 1.24 && torso(ax, y, z) < 0.035 && armD(ax, y, z) > 0.035 && footD(ax, y, z) > 0.03;
    const C = q => new THREE.Color(q), c = new THREE.Color();
    const base = C('#786b85'), light = C('#a08fa6'), deep = C('#4d4259'), yellow = C('#eda81c'), dark = C('#1d1631');
    const isDark = (y, z) => Math.sin((y - z * 0.12) * 17.5 + 0.9) > 0.05;
    const geo = surfaceNet(f, [-1.2, -0.4, -1], [1.2, 2.6, 1.3], 0.038, (x, y, z) => {
        const ax = Math.abs(x);
        if (furry(ax, y, z)) { c.copy(isDark(y, z) ? dark : yellow); return [c.r, c.g, c.b]; }
        c.copy(base);
        c.lerp(light, 0.8 * step01(0.1, -0.06, ell(ax, y, z, 0, 1.55, 0.78, 0.66, 0.34, 0.42)));
        c.lerp(deep, 0.35 * step01(0.1, 0.8, noise(x * 5, y * 5, z * 5)) + 0.25 * step01(0.3, 0.9, noise(x * 13 + 4, y * 13, z * 13)));
        c.lerp(deep, 0.7 * step01(0.1, 0.0, Math.abs(ell(ax, y, z, 0.33, 2.13, 0.33, 0.19, 0.17, 0.2)) + Math.abs(ax - 0.33) * 0.2 + (y > 2.14 ? 1 : 0)));
        return [c.r, c.g, c.b];
    });
    const body = new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.5, clearcoat: 0.2, clearcoatRoughness: 0.5 }));
    body.castShadow = body.receiveShadow = true;
    g.add(body);

    const smax = (a, b, k) => -smin(-a, -b, k);
    const jacketF = (x, y, z) => {
        const ax = Math.abs(x);
        let d = smax(smax(torso(ax, y, z) - 0.085, 0.34 - y, 0.06), y - 1.36, 0.05);
        d = smax(d, (z > -0.2 ? 0.16 + (y - 0.34) * 0.3 : -1) - ax, 0.06);
        const [a, b] = ARM, along = ((ax - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1]) + (z - a[2]) * (b[2] - a[2])) / ARM2;
        d = smin(d, smax(capsule(ax, y, z, ...ARM, 0.262), along - 0.62, 0.05), 0.06);
        const collar = V(V(ax, (z + 0.02) * 1.02) - 0.68, (y - 1.27 + 0.12 * z) * 0.7) - 0.09;
        return smin(d, smax(collar, (z > 0 ? 0.42 : -1) - ax, 0.04), 0.04);
    };
    // srst (jen kde ji nezakrývá bunda)
    for (const covered of [false]) {
        const P = geo.attributes.position, N = geo.attributes.normal, at = [];
        for (let i = 0; i < P.count; i++) { const x = P.getX(i), y = P.getY(i), z = P.getZ(i); if (furry(Math.abs(x), y, z) && jacketF(x, y, z) < 0.03 === covered) for (let q = 0; q < 2; q++) at.push(i); }
        const hair = new THREE.InstancedMesh(new THREE.ConeGeometry(0.013, 0.15, 4).translate(0, 0.055, 0), new THREE.MeshStandardMaterial({ roughness: 0.6 }), at.length);
        const o = new THREE.Object3D(), up = new THREE.Vector3(0, 1, 0), n = new THREE.Vector3(), r = k => (rnd() - 0.5) * k;
        at.forEach((i, q) => {
            const y = P.getY(i), z = P.getZ(i);
            o.position.set(P.getX(i) + r(0.04), y + r(0.04), z + r(0.03));
            n.set(N.getX(i) + r(0.5), N.getY(i) - 0.8 + r(0.5), N.getZ(i) + r(0.5)).normalize();
            o.quaternion.setFromUnitVectors(up, n); o.scale.set(1, 0.6 + rnd() * 0.7, 1); o.updateMatrix();
            hair.setMatrixAt(q, o.matrix);
            const dk = isDark(y, z); c.copy(dk ? dark : yellow);
            if (dk && rnd() > 0.86) c.set('#5a35c9'); else c.offsetHSL(r(0.02), 0, r(0.08));
            hair.setColorAt(q, c);
        });
        hair.castShadow = hair.receiveShadow = true;
        g.add(hair);
    }
    const surf = (x, y, fn = f) => { let z = 1.6; for (let i = 0; i < 200; i++) { const d = fn(x, y, z); if (d < 0.002 || z < -1) break; z -= Math.max(0.002, d * 0.7); } return z; };

    // oči s víčky: přimhouřený, klidný pohled
    const lids = [], skin = mat('#6c6079', { roughness: 0.5, side: THREE.DoubleSide }), inner = mat('#a7788c'), nail = mat('#b9a9b3', { roughness: 0.4 });
    const iris = new THREE.MeshPhysicalMaterial({ color: '#b4701c', roughness: 0.15, clearcoat: 1, emissive: '#5a2c00', emissiveIntensity: 0.4 }), sclera = new THREE.MeshPhysicalMaterial({ color: '#e9dfd6', roughness: 0.2, clearcoat: 1 });
    for (const q of [-1, 1]) {
        const e = new THREE.Group();
        e.position.set(0.335 * q, 2.12, surf(0.335 * q, 2.12) - 0.085); e.rotation.set(-0.12, 0.28 * q, 0);
        ball(sclera, 0.13, [0, 0, 0], e); ball(iris, [0.09, 0.09, 0.032], [-0.012 * q, -0.006, 0.108], e); ball(M.ink, [0.046, 0.046, 0.02], [-0.012 * q, -0.006, 0.128], e);
        ball(M.white, [0.016, 0.018, 0.006], [0.02, 0.03, 0.143], e).castShadow = false;
        const lid = new THREE.Mesh(new THREE.SphereGeometry(0.146, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), skin), low = lid.clone();
        lid.castShadow = true; lid.rotation.z = 0.2 * q; low.rotation.x = Math.PI + 0.42;
        e.add(lid, low); g.add(e); lids.push(lid);
        ball(M.ink, [0.058, 0.034, 0.05], [0.2 * q, 1.95, 0.945], g, [0.5, 0.2 * q, 0.3 * q]);
        for (const [a, b] of [[0.3, 1.66], [0.39, 1.7], [0.35, 1.6], [0.45, 1.63]]) ball(M.line, 0.01, [a * q, b, surf(a * q, b)], g).castShadow = false;
        for (const k of [-1, 0, 1]) {
            ball(nail, [0.052, 0.045, 0.035], [0.6 * q + k * 0.09, 0.63 - Math.abs(k) * 0.01, 0.845 - Math.abs(k) * 0.03], g, [0.5, 0, 0]);
            ball(nail, [0.072, 0.06, 0.045], [0.48 * q + k * 0.15, -0.05, 0.735 - Math.abs(k) * 0.055], g);
        }
    }
    // úsměv na jednu stranu
    tube([-0.5, -0.36, -0.18, 0, 0.18, 0.36, 0.53].map(x => { const y = 1.435 + 0.3 * x * x + (x > 0 ? 0.6 * x * x * x : 0); return [x, y, surf(x, y) - 0.002]; }), 0.017, M.line, g);

    const ears = [];
    for (const q of [-1, 1]) {
        const e = new THREE.Group(); e.position.set(0.53 * q, 2.24, -0.12); e.rotation.z = -0.7 * q;
        ball(skin, [0.13, 0.17, 0.08], [0, 0.1, 0], e); ball(inner, [0.08, 0.11, 0.04], [0, 0.105, 0.052], e);
        if (q > 0) { const r = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.014, 12, 32), M.gold); r.position.set(0.11, 0.03, 0.06); r.castShadow = true; e.add(r); }
        g.add(e); ears.push(e);
    }
    // tykadla: kloubová, jako v logu
    const feelers = [], black = new THREE.MeshPhysicalMaterial({ color: '#17131f', roughness: 0.3, metalness: 0.5, clearcoat: 0.8 });
    for (const q of [-1, 1]) {
        const a = new THREE.Group(); a.position.set(0.19 * q, 2.36, 0);
        const J = [[0, 0, 0], [0.03 * q, 0.2, 0], [0.13 * q, 0.37, 0.05], [0.3 * q, 0.44, 0.1]];
        for (let i = 0; i < 3; i++) { tube([J[i], J[i + 1]], 0.026, black, a); ball(black, 0.044, J[i], a); }
        ball(black, [0.085, 0.062, 0.062], J[3], a, [0, 0, 0.3 * q]);
        g.add(a); feelers.push(a);
    }
    // křídla
    const wings = [], film = new THREE.MeshPhysicalMaterial({ color: '#cfe6ff', transparent: true, opacity: 0.72, roughness: 0.15, iridescence: 1, iridescenceIOR: 1.35, clearcoat: 1, side: THREE.DoubleSide, depthWrite: false });
    const vein = new THREE.MeshStandardMaterial({ color: '#9a83cf', roughness: 0.5 });
    for (const s of [-1, 1]) for (const [len, w, rot, y] of [[1.35, 0.36, 0.62, 1.06], [1.05, 0.3, 1.25, 0.96], [0.72, 0.22, 1.85, 0.86]]) {
        const p = new THREE.Group(), sh = new THREE.Shape();
        sh.moveTo(0, 0); sh.bezierCurveTo(-w * 0.7, len * 0.35, -w * 1.25, len, 0, len); sh.bezierCurveTo(w * 1.25, len, w * 0.7, len * 0.35, 0, 0);
        const m = new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: 0.008, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.008, bevelSegments: 3, curveSegments: 32 }), film);
        m.castShadow = false; p.add(m);
        tube(sh.getPoints(20).map(q => [q.x, q.y, 0.01]), 0.011, vein, p);
        tube([[0, 0.05, 0.02], [0.02, len * 0.5, 0.02], [0, len * 0.92, 0.02]], 0.008, vein, p);
        for (const q of [-1, 1]) for (const k of [0.3, 0.5, 0.68]) tube([[0.01, len * k, 0.02], [q * w * 0.3, len * (k + 0.1), 0.02], [q * w * 0.62, len * (k + 0.13), 0.02]], 0.006, vein, p);
        const hinge = new THREE.Group(); hinge.position.set(0.3 * s, y + 0.14, -0.68); p.rotation.z = -rot * s; hinge.add(p);
        g.add(hinge); wings.push({ hinge, s });
    }
    for (let i = 0; i < 4; i++) ball(mat(i % 2 ? '#eda81c' : '#1d1631', { roughness: 0.9 }), 0.13 - i * 0.012, [0.55 + i * 0.13, 0.34 + i * i * 0.03, -0.68 - i * 0.03], g);

    // bunda od poloviny témat, pilotky na konci
    const cool = new THREE.Group(), jacketG = new THREE.Group(); g.add(cool, jacketG);
    const shades = new THREE.Group(); cool.add(shades);
    const lens = new THREE.MeshPhysicalMaterial({ color: '#30264a', roughness: 0.05, metalness: 0.3, clearcoat: 1, transparent: true, opacity: 0.86, envMapIntensity: 2.2 });
    const metal = new THREE.MeshStandardMaterial({ color: '#ffd978', metalness: 0.9, roughness: 0.22 });
    for (const s of [-1, 1]) {
        const L = new THREE.Group(), sh = new THREE.Shape();
        sh.moveTo(-0.23, 0.17); sh.bezierCurveTo(-0.08, 0.215, 0.1, 0.215, 0.25, 0.16); sh.bezierCurveTo(0.33, 0.0, 0.22, -0.24, 0.03, -0.24); sh.bezierCurveTo(-0.15, -0.24, -0.27, -0.02, -0.23, 0.17);
        const m = new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: 0.01, bevelEnabled: true, bevelSize: 0.01, bevelThickness: 0.02, bevelSegments: 6, curveSegments: 32 }), lens);
        L.add(m); tube(sh.getPoints(24).map(q => [q.x, q.y, 0.02]), 0.014, metal, L);
        const glint = ball(M.white, [0.085, 0.02, 0.004], [-0.06 * s, 0.09, 0.045], L, [0, 0, 0.6]); glint.castShadow = false;
        L.scale.set(0.86 * s, 0.8, 0.9); L.position.set(0.31 * s, 2.14, 0.66); L.rotation.set(-0.2, 0.22 * s, 0); shades.add(L);
        tube([[0.52 * s, 2.25, 0.6], [0.62 * s, 2.22, 0.3], [0.64 * s, 2.15, -0.05]], 0.016, metal, shades);
    }
    tube([[-0.12, 2.24, 0.69], [0, 2.26, 0.7], [0.12, 2.24, 0.69]], 0.015, metal, shades);
    const leather = new THREE.MeshPhysicalMaterial({ color: '#15121c', roughness: 0.34, clearcoat: 0.6, clearcoatRoughness: 0.35 });
    const jacket = new THREE.Mesh(surfaceNet(jacketF, [-1.25, 0.2, -1], [1.25, 1.6, 1.15], 0.029, () => [1, 1, 1]), leather);
    jacket.castShadow = jacket.receiveShadow = true; jacketG.add(jacket);
    for (const s of [-1, 1]) {
        for (let i = 0; i < 11; i++) { const y = 0.42 + i * 0.055, x = (0.2 + (y - 0.34) * 0.3) * s; ball(metal, [0.018, 0.01, 0.012], [x, y, surf(x, y, jacketF) + 0.003], jacketG); }
        ball(metal, 0.024, [0.56 * s, 1.22, surf(0.56 * s, 1.22, jacketF)], jacketG);
    }
    return { group: g, lids, ears, feelers, wings };
}

// ── Kytky ───────────────────────────────────────────────────────
// Okvětní lístek i list = zakřivená plocha: cup = odklon od osy květu, curl = jak se cestou ke špičce ohýbá.
function blade({ len, w, cup, curl, tip = 0.8, fold = 0.25 }, c0, c1) {
    const U = 10, W = 20, pos = [], col = [], idx = [], a = new THREE.Color(c0), b = new THREE.Color(c1), c = new THREE.Color();
    let r = 0, y = 0;
    for (let j = 0; j <= W; j++) {
        const t = j / W, th = cup + curl * t, half = w * Math.pow(Math.sin(Math.PI * Math.min(0.999, Math.pow(t * 0.97 + 0.03, tip))), 0.75);
        if (j) { r += Math.sin(th) * len / W; y += Math.cos(th) * len / W; }
        for (let i = 0; i <= U; i++) {
            const u = i / U * 2 - 1, k = fold * u * u * half;
            pos.push(u * half, y + Math.sin(th) * k, r - Math.cos(th) * k);
            c.copy(a).lerp(b, step01(0.05, 0.75, t)).multiplyScalar(1 - 0.18 * Math.exp(-u * u * 30));
            col.push(c.r, c.g, c.b);
            if (i < U && j < W) { const q = j * (U + 1) + i; idx.push(q, q + 1, q + U + 2, q, q + U + 2, q + U + 1); }
        }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx); g.computeVertexNormals();
    return g;
}
const leafMat = mat('#ffffff', { vertexColors: true, side: THREE.DoubleSide, roughness: 0.5 });
const LEAVES = [[0.5, 0.075, 0.45, 1.1], [0.62, 0.085, 0.3, 0.9], [0.4, 0.09, 0.7, 0.9]].map(([len, w, cup, curl]) => blade({ len, w, cup, curl, tip: 0.7, fold: 0.5 }, '#2f5a3b', '#79ad5d'));
function leaf(parent, kind, angle, y = 0, size = 1) {
    const m = new THREE.Mesh(LEAVES[kind], leafMat);
    m.rotation.y = angle; m.position.y = y; m.scale.setScalar(size); m.castShadow = m.receiveShadow = true;
    parent.add(m);
}
// tvary květů: [počet, délka, šířka, cup, curl, tip, vrstvy]
const SHAPES = [
    [6, 0.52, 0.12, 0.35, 1.9, 0.75, 1],  // lilie
    [5, 0.44, 0.25, 0.35, 0.75, 1.25, 1], // vlčí mák
    [9, 0.48, 0.1, 0.3, 0.9, 0.9, 2],     // leknín
    [18, 0.46, 0.05, 1.05, 0.6, 1.1, 1],  // kopretina
    [6, 0.5, 0.2, 0.55, -0.55, 0.95, 1]   // tulipán
];
const KIND = [0, 1, 2, 4, 3, 1, 0, 2];
function bloom(topic, kind, open) {
    const g = new THREE.Group(), [n, len, w, cup, curl, tip, layers] = SHAPES[kind];
    const tint = new THREE.Color(topic.color), deep = tint.clone().offsetHSL(-0.03, 0.1, -0.2), pale = tint.clone().lerp(new THREE.Color('#ffffff'), 0.18);
    const m0 = new THREE.MeshPhysicalMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.45, sheen: 0.6, sheenColor: pale, emissive: tint, emissiveIntensity: open ? 0.16 : 0.05 });
    for (let l = 0; l < layers; l++) {
        const geo = open ? blade({ len: len * (1 - l * 0.22), w, cup: cup * (1 - l * 0.45), curl: curl * (1 - l * 0.3), tip }, deep, pale) : blade({ len: 0.36, w: 0.13, cup: 0.62, curl: -1.15, tip: 1 }, '#58804a', tint);
        const count = open ? n : 5;
        for (let i = 0; i < count; i++) {
            const m = new THREE.Mesh(geo, m0);
            m.rotation.y = (i + l * 0.5) / count * Math.PI * 2; m.castShadow = true; g.add(m);
        }
        if (!open) break;
    }
    if (!open) return g;
    if (kind === 3) ball(M.pollen, [0.12, 0.05, 0.12], [0, 0.05, 0], g);
    else for (let i = 0; i < 9; i++) {
        const a = i / 9 * Math.PI * 2, r = i % 2 ? 0.07 : 0.11, h = 0.2 + (i % 3) * 0.03;
        tube([[0, 0.02, 0], [Math.cos(a) * r * 0.5, h * 0.6, Math.sin(a) * r * 0.5], [Math.cos(a) * r, h, Math.sin(a) * r]], 0.006, M.stem, g);
        ball(M.pollen, [0.018, 0.026, 0.018], [Math.cos(a) * r, h, Math.sin(a) * r], g);
    }
    const gl = glow(topic.color, 1.9, 0.4); gl.position.y = 0.16; g.add(gl); g.userData.glow = gl.material;
    return g;
}
const dropGeo = new THREE.LatheGeometry(new THREE.SplineCurve([[0, -0.17], [0.1, -0.14], [0.165, -0.03], [0.13, 0.09], [0.055, 0.21], [0, 0.3]].map(p => new THREE.Vector2(...p))).getPoints(36), 36);


function makePlant(stage, topic) {
    const g = new THREE.Group(), sway = new THREE.Group(), no = Math.max(0, PLANT_COLORS.indexOf(topic.color)), turn = no * 1.3;
    const mound = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 3), M.soil), P = mound.geometry.attributes.position;
    for (let i = 0; i < P.count; i++) { const k = 1 + 0.1 * noise(P.getX(i) * 4 + no, P.getY(i) * 4, P.getZ(i) * 4); P.setXYZ(i, P.getX(i) * k, P.getY(i) * k, P.getZ(i) * k); }
    mound.geometry.computeVertexNormals(); mound.scale.set(0.34, 0.12, 0.3); mound.receiveShadow = true; g.add(mound);
    g.add(sway); g.userData.sway = sway;
    if (stage === 0) { ball(M.seed, [0.07, 0.1, 0.065], [0, 0.14, 0.04], sway, [0.3, 0, 0.5]); tube([[0.02, 0.2, 0.05], [0.05, 0.27, 0.05], [0.1, 0.28, 0.05]], 0.014, M.leaf, sway); return g; }
    const H = [0, 0.26, 0.5, 0.88, 1.0][stage], bend = no % 2 ? 0.05 : -0.05;
    tube([[0, 0.04, 0], [bend, H * 0.5, 0.01], [0, H, 0.03]], stage === 1 ? 0.018 : 0.026, M.stem, sway);
    if (stage === 1) { leaf(sway, 2, 1.3, H - 0.02, 0.62); leaf(sway, 2, 1.3 + Math.PI, H - 0.02, 0.62); return g; }
    for (let i = 0; i < 5; i++) leaf(sway, i % 2, turn + i / 5 * Math.PI * 2, 0.05, stage === 2 ? 0.95 : 1.05);
    if (stage === 2) { for (let i = 0; i < 3; i++) leaf(sway, 2, turn + 0.5 + i / 3 * Math.PI * 2, H - 0.04, 0.72); return g; }
    leaf(sway, 2, 1.5 + turn, H * 0.5, 0.6); leaf(sway, 2, 4.4 + turn, H * 0.62, 0.5);
    const top = bloom(topic, KIND[no], stage === 4);
    top.position.set(0, H - 0.01, 0.03); top.rotation.x = stage === 4 ? 0.75 : 0.18;
    if (stage === 4) top.scale.setScalar(1.12);
    sway.add(top);
    g.userData.glow = top.userData.glow;
    return g;
}
let PLANT_COLORS = [];

// ── Ostrůvek ────────────────────────────────────────────────────
// nepravidelný obrys: elipsa se šumem
const edge = (a, amp) => 1 + amp * (Math.sin(a * 3 + 1) * 0.5 + Math.sin(a * 5 + 2.2) * 0.3 + Math.sin(a * 9) * 0.2);
const ring = (rx, rz, amp, n = 120) => Array.from({ length: n }, (_, i) => { const a = i / n * Math.PI * 2, k = edge(a, amp); return new THREE.Vector2(Math.cos(a) * rx * k, -Math.sin(a) * rz * k); });
const inEllipse = (x, z, rx, rz) => (x / rx) ** 2 + (z / rz) ** 2;
function makeIsland() {
    const g = new THREE.Group();
    const top = new THREE.Shape(ring(4.7, 3.3, 0.035)); top.holes.push(new THREE.Path(ring(2.72, 1.86, 0.03).reverse()));
    const turf = new THREE.Mesh(new THREE.ExtrudeGeometry(top, { depth: 0.18, bevelEnabled: true, bevelThickness: 0.1, bevelSize: 0.1, bevelSegments: 4, curveSegments: 12 }), M.grass);
    turf.rotation.x = -Math.PI / 2; turf.position.y = -0.18; turf.receiveShadow = turf.castShadow = true; g.add(turf);
    // skála
    const geo = new THREE.SphereGeometry(1, 72, 22, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), P = geo.attributes.position;
    for (let i = 0; i < P.count; i++) {
        const x = P.getX(i), y = P.getY(i), z = P.getZ(i), a = Math.atan2(z, x), k = edge(a, 0.035) * (1 + (y < -0.02 ? 0.09 * noise(x * 6, y * 5, z * 6) : 0));
        const flat = Math.pow(Math.hypot(x, z), 0.6) / (Math.hypot(x, z) || 1);
        P.setXYZ(i, x * flat * 4.72 * k, y * 1.15 + 0.07 * noise(x * 11, y * 9, z * 11) * (y < -0.02 ? 1 : 0), z * flat * 3.32 * k);
    }
    geo.computeVertexNormals();
    const rock = new THREE.Mesh(geo, M.rock); rock.position.y = -0.12; rock.receiveShadow = true; g.add(rock);

    const bed = new THREE.Mesh(new THREE.CircleGeometry(1, 72), mat('#0d2b3d', { roughness: 1 }));
    bed.rotation.x = -Math.PI / 2; bed.scale.set(2.85, 1.98, 1); bed.position.y = -0.4; g.add(bed);
    const water = new THREE.Mesh(new THREE.CircleGeometry(1, 96), new THREE.MeshPhysicalMaterial({ color: '#1c6f86', roughness: 0.06, metalness: 0.1, transparent: true, opacity: 0.8, clearcoat: 1, clearcoatRoughness: 0.03 }));
    water.rotation.x = -Math.PI / 2; water.scale.set(2.78, 1.92, 1); water.position.y = -0.02; water.receiveShadow = true; g.add(water);

    // kameny
    const rocks = [0, 1, 2].map(q => { const r = new THREE.IcosahedronGeometry(1, 1), p = r.attributes.position; for (let i = 0; i < p.count; i++) { const k = 1 + 0.22 * noise(p.getX(i) * 2 + q * 5, p.getY(i) * 2, p.getZ(i) * 2); p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k); } r.computeVertexNormals(); return r; });
    const stone = (x, z, r, y = 0.06) => { const m = new THREE.Mesh(rocks[Math.floor(rnd() * 3)], M.stone); m.scale.set(r * 1.3, r * 0.75, r); m.position.set(x, y, z); m.rotation.y = rnd() * 6; m.castShadow = m.receiveShadow = true; g.add(m); };
    for (let i = 0; i < 40; i++) { const a = i / 40 * Math.PI * 2 + rnd() * 0.1, k = edge(a, 0.03); stone(Math.cos(a) * 2.72 * k, Math.sin(a) * 1.86 * k, 0.08 + rnd() * rnd() * 0.2); }
    stone(-0.15, 2.72, 0.3, 0.14); stone(0.28, 2.82, 0.18, 0.12); stone(3.5, 1.72, 0.34, 0.14); stone(3.15, 1.95, 0.18, 0.12); stone(-3.45, 1.7, 0.24, 0.12);

    // tráva
    const spots = [];
    while (spots.length < 2600) {
        const x = (rnd() - 0.5) * 9.4, z = (rnd() - 0.5) * 6.6;
        if (inEllipse(x, z, 4.6, 3.2) > 1 || inEllipse(x, z, 2.95, 2.08) < 1 || PLACES.some(([a, b]) => Math.hypot(x - a, z - b) < 0.34)) continue;
        spots.push([x, z]);
    }
    const tuft = new THREE.InstancedMesh(blade({ len: 0.3, w: 0.018, cup: 0.1, curl: 0.8, tip: 0.6, fold: 0 }, '#ffffff', '#ffffff'), new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.8 }), spots.length);
    const o = new THREE.Object3D(), c = new THREE.Color();
    spots.forEach(([x, z], i) => {
        o.position.set(x, 0.08, z); o.rotation.set(0, rnd() * 6.3, 0); o.scale.setScalar(0.45 + rnd() * 0.5 + 0.25 * noise(x * 2, 0, z * 2)); o.updateMatrix();
        tuft.setMatrixAt(i, o.matrix); tuft.setColorAt(i, c.set('#4f8550').offsetHSL((rnd() - 0.5) * 0.06, 0, (rnd() - 0.5) * 0.14));
    });
    tuft.receiveShadow = true; tuft.raycast = () => {}; g.add(tuft);

    // rákos s orobincem
    for (const [x, z, h] of [[-0.95, -2.35, 1.5], [-0.7, -2.5, 1.2], [-1.15, -2.55, 1.0], [0.9, -2.45, 1.35], [1.12, -2.6, 1.05], [2.95, 0.95, 0.8]]) {
        const r = new THREE.Group(); r.position.set(x, 0.05, z); r.rotation.z = (rnd() - 0.5) * 0.14;
        tube([[0, 0, 0], [0.01, h * 0.5, 0], [0, h, 0]], 0.014, M.stem, r);
        const head = new THREE.Mesh(new THREE.CapsuleGeometry(0.045, h * 0.17, 6, 14), mat('#6b4226', { roughness: 1 })); head.position.y = h * 0.86; head.castShadow = true; r.add(head);
        for (let i = 0; i < 3; i++) { const l = new THREE.Mesh(LEAVES[1], leafMat); l.scale.set(0.55, h * 1.1, 0.55); l.rotation.y = i * 2.1 + x; r.add(l); }
        g.add(r);
    }
    // lekníny
    const pads = [], padMat = mat('#2f6a4b', { roughness: 0.4 });
    for (const [x, z, r, rot] of [[-1.85, 0.55, 0.36, 0.6], [-1.45, 0.95, 0.2, 2], [1.95, 0.35, 0.32, 2.2], [-1.7, -0.6, 0.26, 4]]) {
        const p = new THREE.Group(), q = new THREE.Shape(); q.moveTo(0, 0); q.absarc(0, 0, r, 0.2, Math.PI * 2 - 0.2); q.lineTo(0, 0);
        const m = new THREE.Mesh(new THREE.ExtrudeGeometry(q, { depth: 0.006, bevelEnabled: true, bevelSize: 0.01, bevelThickness: 0.006, bevelSegments: 2, curveSegments: 32 }), padMat);
        m.rotation.set(-Math.PI / 2, 0, rot); m.castShadow = m.receiveShadow = true; p.add(m); p.position.set(x, 0.01, z); g.add(p); pads.push(p);
    }
    return { group: g, pads, water };
}

// ── Scéna ───────────────────────────────────────────────────────
// Světlo podle výšky slunce ve stupních (pod −8 noc, kolem 0 soumrak, nad 14 den).
// Růžové a tyrkysové protisvětlo je z loga, v noci svítí nejvíc.
const MOODS = [
    { at: -8, sky: ['#5b4a92', '#2e2760', '#1a1733'], hemi: ['#c3cbff', '#3a2a5c', 0.9], sun: ['#fff0dc', 2.0], rim: 2.6, env: 0.3, water: '#1c6f86', night: 1 },
    { at: 0, sky: ['#f0a07a', '#a25b86', '#40305f'], hemi: ['#ffd3c0', '#4a3262', 1.1], sun: ['#ffc592', 2.5], rim: 1.7, env: 0.38, water: '#3b7690', night: 0.65 },
    { at: 14, sky: ['#eef6f4', '#bcd9e4', '#8db9cf'], hemi: ['#f4fbff', '#6f8a6a', 1.7], sun: ['#fff3dd', 3.3], rim: 0.35, env: 0.6, water: '#3f9db5', night: 0 }
];
function moodAt(elevation) {
    const e = Math.min(14, Math.max(-8, elevation)), i = e < 0 ? 0 : 1, a = MOODS[i], b = MOODS[i + 1], t = (e - a.at) / (b.at - a.at);
    const col = (x, y) => '#' + new THREE.Color(x).lerp(new THREE.Color(y), t).getHexString(), num = (x, y) => x + (y - x) * t;
    return { sky: a.sky.map((c, q) => col(c, b.sky[q])), hemi: [col(a.hemi[0], b.hemi[0]), col(a.hemi[1], b.hemi[1]), num(a.hemi[2], b.hemi[2])], sun: [col(a.sun[0], b.sun[0]), num(a.sun[1], b.sun[1])],
        rim: num(a.rim, b.rim), env: num(a.env, b.env), water: col(a.water, b.water), night: num(a.night, b.night), light: e > 7 };
}
// Výška slunce v Praze podle hodin zařízení (přesnost na pár minut bohatě stačí)
export function sunElevation(d = new Date()) {
    const rad = Math.PI / 180, day = (Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(d.getUTCFullYear(), 0, 0)) / 864e5;
    const decl = -23.44 * Math.cos((day + 10) / 365.25 * 2 * Math.PI) * rad, hour = ((d.getUTCHours() + d.getUTCMinutes() / 60) * 15 - 180 + 14.4) * rad, lat = 50.1 * rad;
    return Math.asin(Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(hour)) / rad;
}
function makeScene(env, shadow, studio) {
    const q = new THREE.Scene(); q.environment = env; q.environmentIntensity = 0.6;
    const hemi = new THREE.HemisphereLight('#c3cbff', '#3a2a5c', 1.4); q.add(hemi);
    const sun = new THREE.DirectionalLight('#fff0dc', 2.4); sun.position.set(-3, 8, 7); sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048); sun.shadow.radius = 5; sun.shadow.normalBias = 0.03; sun.shadow.bias = -0.0005;
    Object.assign(sun.shadow.camera, { left: -shadow, right: shadow, top: shadow, bottom: -shadow, near: 1, far: 22 });
    q.add(sun);
    if (studio) return q;
    const rims = [['#ff3d9a', -7], ['#2fd0ff', 7]].map(([color, x]) => { const l = new THREE.DirectionalLight(color, 2.6); l.position.set(x, 3, -4); q.add(l); return l; });
    const c = document.createElement('canvas'); c.width = 512; c.height = 256;
    const pen = c.getContext('2d'); pen.setTransform(1, 0, 0, 0.62, 0, 62);
    q.background = new THREE.CanvasTexture(c); q.background.colorSpace = THREE.SRGBColorSpace;
    q.userData.setMood = m => {
        const g = pen.createRadialGradient(256, 150, 0, 256, 150, 300);
        m.sky.forEach((k, i) => g.addColorStop(i / 2, k));
        pen.fillStyle = g; pen.fillRect(0, -200, 512, 900); q.background.needsUpdate = true;
        hemi.color.set(m.hemi[0]); hemi.groundColor.set(m.hemi[1]); hemi.intensity = m.hemi[2];
        sun.color.set(m.sun[0]); sun.intensity = m.sun[1]; rims.forEach(l => { l.intensity = m.rim; }); q.environmentIntensity = m.env;
    };
    return q;
}
const pop = t => t <= 0 ? 0.001 : t >= 1 ? 1 : 1 + Math.pow(2, -9 * t) * Math.sin((t * 9 - 0.75) * 2.09);

export function createPond(host, { topics, onSelect, onDrop, onHippo = () => {} }) {
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches, w = calm ? 0 : 1;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    const canvas = renderer.domElement;
    canvas.setAttribute('aria-hidden', 'true');
    const env = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
    PLANT_COLORS = topics.map(t => t.color);
    const scene = makeScene(env, 6), camera = new THREE.PerspectiveCamera(26, 1, 0.1, 60);
    const island = makeIsland(), baby = makeBaby(), hippoRise = new THREE.Group(), flash = glow('#ffe3a1', 7, 0);
    let hippo = baby, grown = null, morph = 1;
    hippoRise.add(baby.group, flash); flash.position.set(0, 1.4, 0.4);
    // ten z loga se počítá, až když je potřeba
    function pickHippo() {
        if (flying && !grown) { grown = makeHippo(); hippoRise.add(grown.group); }
        hippo = flying ? grown : baby;
        baby.group.visible = !flying; if (grown) grown.group.visible = flying;
    }
    scene.add(island.group, hippoRise);
    const ripples = [0, 1, 2].map(() => {
        const m = new THREE.Mesh(new THREE.RingGeometry(0.94, 1, 72), new THREE.MeshBasicMaterial({ color: '#a9ecff', transparent: true, depthWrite: false }));
        m.rotation.x = -Math.PI / 2; scene.add(m); return m;
    });
    // světlušky: s každým květem jich přibude
    const flies = Array.from({ length: 24 }, (_, i) => { const q = glow(i % 3 ? '#ffd76a' : '#b8ff9a', 0.2, 0.9); q.userData = { a: rnd() * 6.3, r: 0.55 + rnd() * 0.45, y: 0.5 + rnd() * 1.9, s: 0.1 + rnd() * 0.2 }; scene.add(q); return q; });
    // denní doba: přepočítá se každou minutu; setMood(stupně) ji pro náhled přebije, setMood(null) vrátí
    let night = 1, moodUntil = 0, fixed = null;
    function setMood(elevation) {
        if (elevation !== undefined) fixed = elevation;
        const m = moodAt(fixed === null ? sunElevation() : fixed);
        scene.userData.setMood(m); island.water.material.color.set(m.water); night = m.night;
        host.parentElement.classList.toggle('pond-day', m.light);
        moodUntil = Date.now() + 60000;
    }
    setMood();
    const spots = topics.map((t, i) => {
        const [x, z] = PLACES[i], g = new THREE.Group();
        g.position.set(x, 0.12, z); g.rotation.y = -x * 0.07; scene.add(g);
        const drop = new THREE.Mesh(dropGeo, M.drop); drop.castShadow = true; drop.visible = false; g.add(drop);
        const tag = document.createElement('button');
        tag.type = 'button'; tag.className = 'pond-tag'; tag.textContent = t.icon; tag.setAttribute('aria-label', t.name);
        tag.addEventListener('click', () => select(i)); host.append(tag);
        return { g, drop, tag, plant: null, stage: -1, pop: 1, dropY: 1, size: z > 2 ? 0.84 : z > 0 ? 0.95 : 1.1 };
    });
    host.prepend(canvas);

    let rise = null, riseTo = 0, wing = 0.3, wingTo = 0.3, joy = 0, flying = false;
    function select(i) { spots[i].pop = Math.min(spots[i].pop, 0.55); onSelect(i); wake(); }

    function update({ stages, drops, cool }) {
        let bloom = 0;
        spots.forEach((s, i) => {
            const st = stages[i];
            if (st === 4) bloom++;
            s.drop.visible = drops[i];
            s.dropY = [0.75, 0.9, 1.15, 1.6, 1.85][st] * s.size / 1.1;
            if (st === s.stage) return;
            if (s.plant) s.g.remove(s.plant);
            s.plant = makePlant(st, topics[i]); s.g.add(s.plant); s.stage = st; s.pop = -i * 0.07;
        });
        if (cool && !flying) { joy = 2.5; morph = rise === null ? 1 : 0; }
        flying = cool;
        pickHippo();
        if (bloom >= topics.length - 1 && !grown) setTimeout(() => { if (!grown) { grown = makeHippo(); grown.group.visible = flying; hippoRise.add(grown.group); } }, 1500);
        flies.forEach((q, i) => { q.visible = i < bloom * 3; });
        riseTo = cool ? 0.4 : -1.82 + bloom / topics.length * 1.7;
        wingTo = 0.3 + 0.7 * bloom / topics.length;
        if (rise === null) { rise = riseTo; wing = wingTo; }
        wake();
    }

    // obrázek jedné kytky (na stránku s výsledky); používá stejný renderer, další snímek jezírka velikost vrátí
    let small = null, sized = false;
    function portrait(i, stage) {
        if (!small) {
            small = { scene: makeScene(env, 2, true), cam: new THREE.PerspectiveCamera(24, 0.85, 0.1, 50) };
            small.cam.position.set(0, 1.5, 4.9); small.cam.lookAt(0, 0.66, 0);
        }
        const p = makePlant(stage, topics[i]);
        sized = false;
        renderer.setSize(110, 129, false);
        p.traverse(q => { if (q.isSprite) q.visible = false; });
        small.scene.add(p); renderer.render(small.scene, small.cam); small.scene.remove(p);
        return canvas.toDataURL();
    }

    const ray = new THREE.Raycaster();
    const hit = (e, objs) => {
        const r = host.getBoundingClientRect();
        ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), camera);
        const first = ray.intersectObjects(objs, true).find(h => h.object.visible);
        return first ? objs.findIndex(o => { for (let q = first.object; q; q = q.parent) if (q === o) return true; return false; }) : -1;
    };
    const target = e => {
        const d = hit(e, spots.map(s => s.drop));
        if (d >= 0) return ['drop', d];
        const i = hit(e, [hippo.group, ...spots.map(s => s.g)]);
        return i < 0 ? null : i === 0 ? ['hippo'] : ['plant', i - 1];
    };
    canvas.addEventListener('click', e => {
        const t = target(e);
        if (!t) return;
        if (t[0] === 'drop') onDrop(t[1]);
        else if (t[0] === 'plant') select(t[1]);
        else { joy = 1.6; wake(); onHippo(); }
    });
    canvas.addEventListener('pointermove', e => { if (e.pointerType === 'mouse') canvas.style.cursor = target(e) ? 'pointer' : ''; });

    const v = new THREE.Vector3();
    function resize() {
        const W = host.clientWidth, H = host.clientHeight;
        if (!W || !H) return false;
        renderer.setSize(W, H, false);
        camera.aspect = W / H;
        const dist = Math.max(15.3, 10.2 / (2 * Math.tan(camera.fov * Math.PI / 360) * camera.aspect) + 2.4);
        camera.position.set(0, 0.66, 0).add(v.set(0, 0.42, 1).normalize().multiplyScalar(dist));
        camera.lookAt(0, 0.66, 0);
        camera.updateProjectionMatrix(); camera.updateMatrixWorld();
        spots.forEach(s => {
            v.set(0, -0.05, 0.5); s.g.updateWorldMatrix(true, false); s.g.localToWorld(v); v.project(camera);
            s.tag.style.transform = `translate(${(v.x + 1) / 2 * W}px, ${(1 - v.y) / 2 * H}px)`;
        });
        return sized = true;
    }

    // Kreslí se, jen když je jezírko vidět. S omezeným pohybem jen po změně.
    let visible = false, running = false, last = 0, slow = 0;
    function wake() { if (visible && !running && rise !== null) { running = true; last = 0; requestAnimationFrame(frame); } }
    new ResizeObserver(() => { sized = false; wake(); }).observe(host);
    new IntersectionObserver(es => { visible = es[es.length - 1].isIntersecting; wake(); }).observe(host);

    function frame(ms) {
        if (!visible || (!sized && !resize())) { running = false; return; }
        const t = ms / 1000, real = last ? t - last : 0.016, dt = Math.min(0.15, real); last = t;
        // slabší zařízení: po 40 pomalých snímcích ubrat rozlišení
        slow = real > 0.045 && real < 1 ? slow + 1 : Math.max(0, slow - 1);
        if (slow > 40 && renderer.getPixelRatio() > 1) { renderer.setPixelRatio(1); slow = 0; resize(); }

        rise = calm ? riseTo : rise + (riseTo - rise) * Math.min(1, dt * 3);
        joy = calm ? 0 : Math.max(0, joy - dt);
        const jump = joy > 0 ? Math.abs(Math.sin(joy * 6)) * 0.14 * Math.min(1, joy) : 0;
        hippoRise.position.y = rise + w * Math.sin(t * (flying ? 2.4 : 1.5)) * (flying ? 0.09 : 0.025) + w * jump;
        hippo.group.scale.set((flying ? 1.06 : 1.1) - jump * 0.1, (flying ? 1.06 : 1.1) + jump * 0.16, (flying ? 1.06 : 1.1) - jump * 0.1);
        hippo.group.rotation.z = w * Math.sin(t * 0.8) * 0.018;
        hippo.group.rotation.y = w * Math.sin(t * 0.5) * 0.1;
        const bl = t % 5.1, blink = w && bl < 0.2 ? 1 - Math.abs(bl - 0.1) / 0.1 : 0;
        baby.eyes.forEach(e => { e.visible = joy <= 0; e.scale.y = Math.max(0.08, 1 - blink); });
        baby.happy.forEach(e => { e.visible = joy > 0; });
        morph = calm ? 1 : Math.min(1, morph + dt * 0.9);
        flash.material.opacity = morph < 1 ? 0.95 * (1 - morph) ** 2 : 0;
        if (flying) hippo.group.scale.multiplyScalar(0.55 + 0.45 * pop(morph));
        if (flying) hippo.lids.forEach(l => { l.rotation.x = -0.1 + blink * 0.95 + (joy > 0 ? 0.25 : 0); });
        flies.forEach((q, i) => { const u = q.userData, k = u.a + t * w * u.s; q.position.set(Math.cos(k) * 4.3 * u.r, u.y + w * Math.sin(t * 0.9 + i) * 0.18, Math.sin(k) * 2.9 * u.r); q.material.opacity = night * (0.35 + 0.6 * Math.abs(Math.sin(t * w * 0.9 + i * 1.7))); });
        if (Date.now() > moodUntil) setMood();
        hippo.ears.forEach((e, i) => { const q = t % 5.3; e.rotation.z = (i ? -1 : 1) * (flying ? 0.7 : 0.75) + (w && q < 0.5 ? Math.sin(q * 38) * 0.16 * (0.5 - q) * 2 : 0); });
        wing = calm ? wingTo : wing + (wingTo - wing) * Math.min(1, dt * 3);
        hippo.wings.forEach(({ hinge, s }, i) => { hinge.scale.setScalar(wing * 1.22); hinge.rotation.y = s * (0.15 + w * (flying ? Math.sin(t * 26 + i * 0.3) * 0.45 : Math.sin(t * 1.8 + i * 0.5) * 0.12)); });
        hippo.feelers.forEach((a, i) => { a.rotation.z = w * Math.sin(t * 2.1 + i) * 0.08; a.rotation.x = w * Math.sin(t * 1.7 + i * 2) * 0.08; });
        ripples.forEach((m, i) => { const q = w ? (t * 0.28 + i / 3) % 1 : i / 3; m.scale.set(0.95 + q * 0.95, 0.8 + q * 0.75, 1); m.material.opacity = 0.55 * (1 - q) * Math.min(1, q * 5 + (w ? 0 : 1)); });
        island.pads.forEach((p, i) => { p.rotation.y = w * Math.sin(t * 0.4 + i * 2) * 0.15; p.position.y = 0.01 + w * Math.sin(t * 1.2 + i) * 0.008; });
        spots.forEach((s, i) => {
            s.pop = calm ? 1 : Math.min(1, s.pop + dt * 1.1);
            s.plant.scale.setScalar(pop(s.pop) * s.size);
            s.plant.userData.sway.rotation.z = w * Math.sin(t * 1.3 + i * 1.7) * 0.05;
            if (s.plant.userData.glow) s.plant.userData.glow.opacity = 0.4 * night;
            s.drop.position.set(s.g.position.x < 0 ? -0.5 : 0.5, s.dropY + w * Math.sin(t * 2.6 + i) * 0.05, 0.1);
        });
        renderer.render(scene, camera);
        if (calm) running = false; else requestAnimationFrame(frame);
    }
    return { update, portrait, setMood: e => { setMood(e); wake(); } };
}
