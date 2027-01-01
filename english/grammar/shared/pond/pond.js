// Hroší jezírko ve 3D: každé téma testu je jedna kytka, uprostřed HippoBee z loga.
// Použití: createPond(host, { topics: [{ icon, name, color, petals, double }], onSelect(i), onDrop(i), onHippo() })
//   → { update({ stages: [0–4], drops: [bool], cool: bool }), portrait(i, stage) → data URL }
// Když WebGL není k dispozici, createPond vyhodí chybu a stránka má jezírko schovat.
import * as THREE from './three/three.module.min.js';
import { RoomEnvironment } from './three/RoomEnvironment.js';
import { RoundedBoxGeometry } from './three/RoundedBoxGeometry.js';

// ── Materiály ───────────────────────────────────────────────────
const clay = (color, extra = {}) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.55, clearcoat: 0.25, clearcoatRoughness: 0.5, sheen: 0.4, sheenColor: new THREE.Color('#ffffff'), sheenRoughness: 0.6, ...extra });
const M = {
    ink: new THREE.MeshPhysicalMaterial({ color: '#2b1d3f', roughness: 0.12, clearcoat: 1 }),
    line: new THREE.MeshStandardMaterial({ color: '#54366e', roughness: 0.6 }),
    white: new THREE.MeshBasicMaterial({ color: '#ffffff' }),
    tooth: clay('#fffdf4'), blush: new THREE.MeshStandardMaterial({ color: '#ff8fae', roughness: 0.9, transparent: true, opacity: 0.75 }),
    stem: clay('#5cb85a'), leaf: clay('#6fce63'), leafDark: clay('#4fae57'),
    grass: clay('#86cf74', { roughness: 0.85, clearcoat: 0 }), earth: clay('#b98a63', { roughness: 0.9, clearcoat: 0 }),
    soil: clay('#8a5d40', { roughness: 0.95, clearcoat: 0 }), stone: clay('#d9dbe6', { roughness: 0.8 }), stone2: clay('#bfc4d6', { roughness: 0.8 }),
    seed: clay('#f2c98a'), center: clay('#ffe08a'), gold: new THREE.MeshPhysicalMaterial({ color: '#ffc93c', metalness: 0.55, roughness: 0.25, clearcoat: 0.6 }),
    drop: new THREE.MeshPhysicalMaterial({ color: '#4db4ff', roughness: 0.08, clearcoat: 1, emissive: '#1d7fd1', emissiveIntensity: 0.25 })
};
const sphere = new THREE.SphereGeometry(1, 40, 28);
function ball(mat, r, pos, parent, rot) {
    const m = new THREE.Mesh(sphere, mat);
    Array.isArray(r) ? m.scale.set(...r) : m.scale.setScalar(r);
    m.position.set(...pos);
    if (rot) m.rotation.set(...rot);
    m.castShadow = m.receiveShadow = true;
    parent && parent.add(m);
    return m;
}
function tube(points, r, mat, parent) {
    const m = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p))), 24, r, 10), mat);
    m.castShadow = true;
    parent && parent.add(m);
    for (const p of [points[0], points[points.length - 1]]) ball(mat, r, p, parent);
    return m;
}

let seedN = 7; const rnd = () => (seedN = seedN * 16807 % 2147483647) / 2147483647;

// ── Hladké modelování: SDF → síť (surface nets) ─────────────────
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

// ── HippoBee (podle loga: tykadla, křídla, chlupaté pruhy, nakonec pilotky a bunda) ──
function makeHippo() {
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
    const base = C('#a697bb'), light = C('#c9b9d3'), peach = C('#ff9c86'), yellow = C('#ffc02e'), dark = C('#35275c');
    const isDark = (y, z) => Math.sin((y - z * 0.12) * 19.5 + 0.6) > 0.12;
    const geo = surfaceNet(f, [-1.15, -0.4, -0.95], [1.15, 2.55, 1.3], 0.04, (x, y, z) => {
        const ax = Math.abs(x);
        if (furry(ax, y, z)) { c.copy(isDark(y, z) ? dark : yellow); return [c.r, c.g, c.b]; }
        c.copy(base);
        c.lerp(light, step01(0.1, -0.06, ell(ax, y, z, 0, 1.40, 0.74, 0.72, 0.38, 0.48)));
        c.lerp(peach, 0.72 * step01(0.27, 0.05, V(ax - 0.69, (y - 1.60) * 1.2, z - 0.52)));
        return [c.r, c.g, c.b];
    });
    const body = new THREE.Mesh(geo, clay('#ffffff', { vertexColors: true }));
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

    const eyes = [], happy = [], skin = clay('#a697bb'), inner = clay('#f3a7b4'), nail = clay('#efe3ea');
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
        const t = new THREE.Mesh(new RoundedBoxGeometry(0.12, 0.13, 0.07, 4, 0.03), M.tooth);
        t.position.set(0.085 * s, 1.252, surf(0.085 * s, 1.27) - 0.01); t.rotation.x = 0.35; t.castShadow = true; g.add(t);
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
    const feelers = [], black = new THREE.MeshPhysicalMaterial({ color: '#2b2436', roughness: 0.3, clearcoat: 0.8 });
    for (const s of [-1, 1]) {
        const a = new THREE.Group(); a.position.set(0.22 * s, 2.34, 0.06);
        tube([[0, -0.03, 0], [0.02 * s, 0.16, 0], [0.09 * s, 0.31, 0.03], [0.2 * s, 0.4, 0.08]], 0.026, black, a);
        ball(black, 0.05, [0, 0, 0], a); ball(M.gold, 0.088, [0.23 * s, 0.42, 0.09], a);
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
    for (let i = 0; i < 4; i++) ball(new THREE.MeshStandardMaterial({ color: i % 2 ? '#ffc02e' : '#35275c', roughness: 0.8 }), 0.12 - i * 0.012, [0.5 + i * 0.13, 0.34 + i * i * 0.03, -0.62 - i * 0.03], g);

    // odměna: pilotky a kožená bunda z loga
    const cool = new THREE.Group(); g.add(cool);
    const dressUp = () => {
    if (cool.children.length) return;
    const shades = new THREE.Group(); cool.add(shades);
    const lens = new THREE.MeshPhysicalMaterial({ color: '#30264a', roughness: 0.05, metalness: 0.3, clearcoat: 1, transparent: true, opacity: 0.86, envMapIntensity: 2.2 });
    const metal = new THREE.MeshStandardMaterial({ color: '#ffd978', metalness: 0.9, roughness: 0.22 });
    for (const s of [-1, 1]) {
        const L = new THREE.Group(), sh = new THREE.Shape();
        sh.moveTo(-0.23, 0.17); sh.bezierCurveTo(-0.08, 0.215, 0.1, 0.215, 0.25, 0.16); sh.bezierCurveTo(0.33, 0.0, 0.22, -0.24, 0.03, -0.24); sh.bezierCurveTo(-0.15, -0.24, -0.27, -0.02, -0.23, 0.17);
        const m = new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: 0.01, bevelEnabled: true, bevelSize: 0.01, bevelThickness: 0.02, bevelSegments: 6, curveSegments: 32 }), lens);
        L.add(m); tube(sh.getPoints(24).map(q => [q.x, q.y, 0.02]), 0.014, metal, L);
        const glint = ball(M.white, [0.085, 0.02, 0.004], [-0.06 * s, 0.09, 0.045], L, [0, 0, 0.6]); glint.castShadow = false;
        L.scale.x = s; L.position.set(0.345 * s, 1.97, 0.86); L.rotation.set(-0.12, 0.3 * s, 0); shades.add(L);
        tube([[0.58 * s, 2.06, 0.78], [0.78 * s, 2.05, 0.45], [0.87 * s, 2.02, 0.05]], 0.016, metal, shades);
    }
    tube([[-0.13, 2.07, 0.93], [0, 2.1, 0.95], [0.13, 2.07, 0.93]], 0.015, metal, shades);
    const smax = (a, b, k) => -smin(-a, -b, k);
    const jacketF = (x, y, z) => {
        const ax = Math.abs(x);
        let d = smax(torso(ax, y, z) - 0.075, 0.36 - y, 0.06);
        d = smax(d, (z > -0.2 ? 0.17 + (y - 0.36) * 0.34 : -1) - ax, 0.05);
        const [a, b] = ARM, along = ((ax - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1]) + (z - a[2]) * (b[2] - a[2])) / 0.376;
        d = smin(d, smax(capsule(ax, y, z, ...ARM, 0.245), along - 0.5, 0.04), 0.06);
        const collar = V(V(ax * 0.98, (z - 0.02) * 1.02) - 0.64, (y - 1.13 + 0.1 * z) * 0.8) - 0.095;
        d = smin(d, smax(collar, (z > 0 ? 0.36 : -1) - ax, 0.05), 0.05);
        return d;
    };
    const leather = new THREE.MeshPhysicalMaterial({ color: '#332c40', roughness: 0.38, clearcoat: 0.6, clearcoatRoughness: 0.35 });
    const jacket = new THREE.Mesh(surfaceNet(jacketF, [-1.2, 0.2, -1], [1.2, 1.4, 1.15], 0.035, () => [1, 1, 1]), leather);
    jacket.castShadow = jacket.receiveShadow = true; cool.add(jacket);
    for (const s of [-1, 1]) {
        for (let i = 0; i < 11; i++) { const y = 0.42 + i * 0.055, x = (0.205 + (y - 0.36) * 0.34) * s; ball(metal, [0.02, 0.012, 0.014], [x, y, surf(x, y, jacketF) + 0.004], cool); }
        ball(metal, 0.026, [0.5 * s, 1.1, surf(0.5 * s, 1.1, jacketF)], cool);
    }
    };
    return { group: g, eyes, happy, ears, feelers, wings, cool, dressUp };
}

// ── Kytky ───────────────────────────────────────────────────────
const leafGeo = (() => {
    const geo = new THREE.SphereGeometry(1, 28, 18), p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), t = (x + 1) / 2, w = Math.pow(Math.sin(Math.PI * Math.min(1, t * 0.94 + 0.03)), 0.3);
        const z = p.getZ(i) * w * (1.15 - 0.35 * t);
        p.setXYZ(i, t * 2, p.getY(i) * 0.14 + 0.45 * Math.sin(t * 2.6) - 0.1 * t + Math.abs(z) * 0.2, z);
    }
    geo.computeVertexNormals();
    return geo;
})();
function leaf(parent, y, angle, size, tilt, mat = M.leaf) {
    const m = new THREE.Mesh(leafGeo, mat);
    m.scale.set(size, size, size * 0.75);
    m.position.y = y; m.rotation.set(0, angle, tilt, 'YXZ');
    m.castShadow = m.receiveShadow = true;
    parent.add(m);
}
const petalGeo = (() => {
    const geo = new THREE.SphereGeometry(1, 28, 20), p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
        const y = p.getY(i), t = (y + 1) / 2;
        p.setXYZ(i, p.getX(i) * (0.55 + 0.5 * t), t * 2, p.getZ(i) * 0.3 + 0.28 * t * t);
    }
    geo.computeVertexNormals();
    return geo;
})();
const budGeo = new THREE.LatheGeometry([[0, 0], [0.13, 0.02], [0.23, 0.11], [0.27, 0.23], [0.25, 0.35], [0.17, 0.47], [0.07, 0.56], [0, 0.6]].map(p => new THREE.Vector2(...p)).reduce((a, p, i, all) => {
    if (i === all.length - 1) return new THREE.SplineCurve(all).getPoints(40);
    return a;
}, null), 40);
const dropGeo = new THREE.LatheGeometry(new THREE.SplineCurve([[0, -0.17], [0.1, -0.14], [0.165, -0.03], [0.13, 0.09], [0.055, 0.21], [0, 0.3]].map(p => new THREE.Vector2(...p))).getPoints(36), 36);

function face(parent, r, awake) { // obličej na kouli o poloměru r, kouká do +z
    const s = r / 0.25, on = (x, y) => [x * s, y * s, Math.sqrt(Math.max(0, 0.25 * 0.25 - x * x - y * y)) * s];
    for (const q of [-1, 1]) {
        if (awake) {
            const p = on(0.085 * q, 0.035);
            ball(M.ink, [0.03 * s, 0.038 * s, 0.018 * s], p, parent);
            ball(M.white, 0.011 * s, [p[0] + 0.009 * s, p[1] + 0.014 * s, p[2] + 0.017 * s], parent);
        } else tube([on(0.045 * q, 0.03), on(0.085 * q, 0.005), on(0.125 * q, 0.03)], 0.011 * s, M.ink, parent);
        const b = on(0.14 * q, -0.035);
        ball(M.blush, [0.034 * s, 0.022 * s, 0.01 * s], b, parent, [0, 0.55 * q, 0]).castShadow = false;
    }
    tube([on(-0.035, -0.035), on(0, awake ? -0.065 : -0.05), on(0.035, -0.035)], 0.01 * s, M.ink, parent);
}

function makePlant(stage, topic) {
    const g = new THREE.Group(), sway = new THREE.Group();
    ball(M.soil, [0.42, 0.17, 0.38], [0, 0, 0], g);
    g.add(sway); g.userData.sway = sway;
    const H = [0, 0.34, 0.62, 0.8, 0.92][stage];
    if (stage === 0) {
        const s = new THREE.Group(); s.position.set(0, 0.27, 0.02); s.rotation.z = 0.12;
        ball(M.seed, [0.18, 0.22, 0.18], [0, 0, 0], s);
        const fc = new THREE.Group(); fc.position.y = 0.01; face(fc, 0.182, false); s.add(fc);
        sway.add(s);
    } else tube([[0, 0.05, 0], [0.03, H * 0.5, 0], [0, H, 0]], 0.05, M.stem, sway);
    if (stage === 1) { leaf(sway, H - 0.02, 0, 0.2, 0.35); leaf(sway, H - 0.02, Math.PI, 0.2, 0.35); }
    if (stage >= 2) { leaf(sway, 0.2, -0.35, 0.24, 0.1, M.leafDark); leaf(sway, 0.27, Math.PI + 0.35, 0.24, 0.1, M.leafDark); }
    if (stage === 2) { leaf(sway, H - 0.03, 0.25, 0.19, 0.45); leaf(sway, H - 0.03, Math.PI - 0.25, 0.19, 0.45); leaf(sway, H - 0.03, -Math.PI / 2, 0.14, 0.75); }
    if (stage === 3) {
        const head = new THREE.Group(); head.position.y = H - 0.04; head.rotation.x = 0.12;
        const bud = new THREE.Mesh(budGeo, clay(topic.color, { side: THREE.DoubleSide })); bud.castShadow = true; head.add(bud);
        for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2 + Math.PI / 2; ball(M.leaf, [0.1, 0.17, 0.035], [Math.cos(a) * 0.19, 0.08, Math.sin(a) * 0.19], head, [0, -a + Math.PI / 2, 0]).rotateX(0.5); }
        const fc = new THREE.Group(); fc.position.set(0, 0.3, 0.012); face(fc, 0.262, false); head.add(fc);
        sway.add(head);
    }
    if (stage === 4) {
        const head = new THREE.Group(); head.position.set(0, H + 0.2, 0.05); head.rotation.x = -0.28;
        const mat = clay(topic.color), pale = clay(new THREE.Color(topic.color).lerp(new THREE.Color('#ffffff'), 0.45));
        const ring = (n, len, w, z, m, off) => { for (let i = 0; i < n; i++) {
            const p = new THREE.Mesh(petalGeo, m), a = (i + off) / n * Math.PI * 2;
            p.scale.set(w, len / 2, 0.16); p.position.set(-Math.sin(a) * 0.1, Math.cos(a) * 0.1, z); p.rotation.z = a;
            p.castShadow = p.receiveShadow = true; head.add(p);
        } };
        const n = topic.petals, w = Math.min(0.23, 1.25 / n);
        ring(n, 0.44, w, 0, mat, 0);
        if (topic.double) ring(n, 0.31, w * 0.85, 0.07, pale, 0.5);
        ball(M.center, [0.225, 0.225, 0.13], [0, 0, 0.12], head);
        const fc = new THREE.Group(); fc.position.z = 0.12; fc.scale.z = 0.13 / 0.225; face(fc, 0.226, true); head.add(fc);
        sway.add(head);
    }
    return g;
}

// ── Ostrůvek ────────────────────────────────────────────────────
function ellipseShape(rx, rz, hx, hz) {
    const s = new THREE.Shape(); s.absellipse(0, 0, rx, rz, 0, Math.PI * 2);
    if (hx) { const h = new THREE.Path(); h.absellipse(0, 0, hx, hz, 0, Math.PI * 2, true); s.holes.push(h); }
    return s;
}
function slab(shape, depth, bevel, y, mat) {
    const m = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 10, curveSegments: 72 }), mat);
    m.rotation.x = -Math.PI / 2; m.position.y = y; m.receiveShadow = m.castShadow = true;
    return m;
}
function makeIsland() {
    const g = new THREE.Group();
    g.add(slab(ellipseShape(4.75, 3.3, 2.75, 1.9), 0.16, 0.15, -0.16, M.grass));
    g.add(slab(ellipseShape(4.6, 3.15), 0.3, 0.2, -0.95, M.earth));
    const bed = new THREE.Mesh(new THREE.CircleGeometry(1, 72), new THREE.MeshStandardMaterial({ color: '#3f9fd8', roughness: 1 }));
    bed.rotation.x = -Math.PI / 2; bed.scale.set(2.8, 1.95, 1); bed.position.y = -0.42; g.add(bed);
    const water = new THREE.Mesh(new THREE.CircleGeometry(1, 96), new THREE.MeshPhysicalMaterial({ color: '#6fd0f5', roughness: 0.08, transparent: true, opacity: 0.72, clearcoat: 1, clearcoatRoughness: 0.05 }));
    water.rotation.x = -Math.PI / 2; water.scale.set(2.72, 1.87, 1); water.position.y = -0.02; water.receiveShadow = true; g.add(water);
    // kamínky kolem vody
    for (let i = 0; i < 34; i++) {
        const a = i / 34 * Math.PI * 2 + rnd() * 0.08, r = 0.1 + rnd() * 0.09;
        ball(rnd() > 0.5 ? M.stone : M.stone2, [r * 1.25, r * 0.8, r], [Math.cos(a) * 2.68, 0.06, Math.sin(a) * 1.83], g, [0, rnd() * 3, 0]);
    }
    // trsy trávy
    const blade = new THREE.ConeGeometry(0.035, 0.26, 8), dark = clay('#7cc963', { roughness: 0.8, clearcoat: 0 });
    for (let i = 0; i < 26; i++) {
        const a = rnd() * Math.PI * 2, q = rnd() > 0.5 ? 1.13 : 0.86;
        for (let b = -1; b < 2; b++) {
            const m = new THREE.Mesh(blade, dark);
            m.position.set(Math.cos(a) * 3.72 * q + b * 0.06, 0.24, Math.sin(a) * 2.68 * q); m.rotation.z = -b * 0.35; m.castShadow = true; g.add(m);
        }
    }
    // muchomůrky
    for (const [x, z, s] of [[-0.25, 2.62, 0.85], [0.12, 2.78, 0.55]]) {
        const m = new THREE.Group(); m.position.set(x, 0.12, z); m.scale.setScalar(s);
        ball(clay('#fff3e0'), [0.11, 0.22, 0.11], [0, 0.12, 0], m);
        const cap = new THREE.Mesh(new THREE.SphereGeometry(0.27, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), clay('#ff6b6b', { side: THREE.DoubleSide })); cap.scale.y = 0.85; cap.position.y = 0.25; cap.castShadow = true; m.add(cap);
        for (const [a, e] of [[1.5, 0.9], [0.5, 0.6], [2.6, 0.6], [1.6, 0.25]]) ball(M.white, [0.042, 0.042, 0.042], [Math.cos(a) * Math.cos(e) * 0.262, 0.25 + Math.sin(e) * 0.225, Math.sin(a) * Math.cos(e) * 0.262], m);
        g.add(m);
    }
    // úl
    const hive = new THREE.Group(), honey = clay('#ffc65c', { roughness: 0.7 }); hive.position.set(3.35, 0.1, 1.75); hive.scale.setScalar(0.85);
    [[0.3, 0.1], [0.36, 0.24], [0.35, 0.39], [0.28, 0.53], [0.17, 0.65]].forEach(([q, y]) => ball(honey, [q, 0.12, q], [0, y, 0], hive));
    ball(M.soil, [0.1, 0.11, 0.05], [-0.06, 0.24, 0.33], hive, [0, -0.2, 0]);
    g.add(hive);
    // lekníny
    const pads = [];
    for (const [x, z, r, rot, fl] of [[-1.85, 0.55, 0.38, 0.6, 1], [1.95, 0.35, 0.32, 2.2, 0], [-1.7, -0.6, 0.28, 4, 0]]) {
        const p = new THREE.Group(), s = new THREE.Shape(); s.moveTo(0, 0); s.absarc(0, 0, r, 0.3, Math.PI * 2 - 0.3); s.lineTo(0, 0);
        const m = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth: 0.015, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.015, bevelSegments: 4, curveSegments: 32 }), M.leafDark);
        m.rotation.set(-Math.PI / 2, 0, rot); m.castShadow = m.receiveShadow = true; p.add(m);
        if (fl) { for (let i = 0; i < 7; i++) { const a = i / 7 * Math.PI * 2, q = new THREE.Mesh(petalGeo, clay('#ffd9e8')); q.scale.set(0.06, 0.1, 0.1); q.position.y = 0.05; q.rotation.set(0.8, a, 0, 'YXZ'); p.add(q); } ball(M.center, 0.055, [0, 0.09, 0], p); }
        p.position.set(x, 0.01, z); g.add(p); pads.push(p);
    }
    return { group: g, pads };
}

// ── Scéna ───────────────────────────────────────────────────────
function makeScene(env, shadow) {
    const s = new THREE.Scene(); s.environment = env; s.environmentIntensity = 0.55;
    s.add(new THREE.HemisphereLight('#ffffff', '#cdb8ff', 0.9));
    const sun = new THREE.DirectionalLight('#fff1d6', 2.1); sun.position.set(-4, 8, 6); sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048); sun.shadow.radius = 6; sun.shadow.normalBias = 0.03; sun.shadow.bias = -0.0005;
    Object.assign(sun.shadow.camera, { left: -shadow, right: shadow, top: shadow, bottom: -shadow, near: 1, far: 22 });
    s.add(sun);
    return s;
}

// místa kytek [x, z], pořadí = pořadí témat
const PLACES = [[-3.3, -1.45], [-2.0, -2.25], [2.0, -2.25], [3.3, -1.45], [-4.05, 0.4], [-1.95, 2.5], [1.95, 2.5], [4.05, 0.4]];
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
    const scene = makeScene(env, 6), camera = new THREE.PerspectiveCamera(26, 1, 0.1, 60);
    const island = makeIsland(), hippo = makeHippo(), hippoRise = new THREE.Group();
    hippoRise.add(hippo.group); scene.add(island.group, hippoRise);
    const ripples = [0, 1, 2].map(() => {
        const m = new THREE.Mesh(new THREE.RingGeometry(0.94, 1, 72), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, depthWrite: false }));
        m.rotation.x = -Math.PI / 2; scene.add(m); return m;
    });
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
        if (cool && !flying) { hippo.dressUp(); joy = 2.5; }
        flying = cool;
        hippo.cool.visible = cool;
        riseTo = cool ? 0.5 : -1.82 + bloom / topics.length * 1.7;
        wingTo = 0.3 + 0.7 * bloom / topics.length;
        if (rise === null) { rise = riseTo; wing = wingTo; }
        wake();
    }

    // obrázek jedné kytky (na stránku s výsledky); používá stejný renderer, další snímek jezírka velikost vrátí
    let small = null, sized = false;
    function portrait(i, stage) {
        if (!small) {
            small = { scene: makeScene(env, 2), cam: new THREE.PerspectiveCamera(24, 0.85, 0.1, 50) };
            small.cam.position.set(0, 1.5, 4.9); small.cam.lookAt(0, 0.66, 0);
        }
        const p = makePlant(stage, topics[i]);
        sized = false;
        renderer.setSize(110, 129, false);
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
        hippo.group.scale.set(1.1 - jump * 0.12, 1.1 + jump * 0.2, 1.1 - jump * 0.12);
        hippo.group.rotation.z = w * Math.sin(t * 0.8) * 0.018;
        hippo.group.rotation.y = w * Math.sin(t * 0.5) * 0.1;
        const bl = t % 4.2, blink = bl < 0.16 ? Math.abs(bl - 0.08) / 0.08 : 1, glad = joy > 0;
        hippo.eyes.forEach(e => { e.visible = !glad && !flying; e.scale.y = w ? Math.max(0.08, blink) : 1; });
        hippo.happy.forEach(e => { e.visible = glad && !flying; });
        hippo.ears.forEach((e, i) => { const q = t % 5.3; e.rotation.z = (i ? -0.75 : 0.75) + (w && q < 0.5 ? Math.sin(q * 38) * 0.16 * (0.5 - q) * 2 : 0); });
        wing = calm ? wingTo : wing + (wingTo - wing) * Math.min(1, dt * 3);
        hippo.wings.forEach(({ hinge, s }, i) => { hinge.scale.setScalar(wing * 1.22); hinge.rotation.y = s * (0.15 + w * (flying ? Math.sin(t * 26 + i * 0.3) * 0.45 : Math.sin(t * 1.8 + i * 0.5) * 0.12)); });
        hippo.feelers.forEach((a, i) => { a.rotation.z = w * Math.sin(t * 2.1 + i) * 0.08; a.rotation.x = w * Math.sin(t * 1.7 + i * 2) * 0.08; });
        ripples.forEach((m, i) => { const q = w ? (t * 0.28 + i / 3) % 1 : i / 3; m.scale.set(0.95 + q * 0.95, 0.8 + q * 0.75, 1); m.material.opacity = 0.55 * (1 - q) * Math.min(1, q * 5 + (w ? 0 : 1)); });
        island.pads.forEach((p, i) => { p.rotation.y = w * Math.sin(t * 0.4 + i * 2) * 0.15; p.position.y = 0.01 + w * Math.sin(t * 1.2 + i) * 0.008; });
        spots.forEach((s, i) => {
            s.pop = calm ? 1 : Math.min(1, s.pop + dt * 1.1);
            s.plant.scale.setScalar(pop(s.pop) * s.size);
            s.plant.userData.sway.rotation.z = w * Math.sin(t * 1.3 + i * 1.7) * 0.05;
            s.drop.position.set(s.g.position.x < 0 ? -0.5 : 0.5, s.dropY + w * Math.sin(t * 2.6 + i) * 0.05, 0.1);
        });
        renderer.render(scene, camera);
        if (calm) running = false; else requestAnimationFrame(frame);
    }
    return { update, portrait };
}
