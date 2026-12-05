/* =============================================================================
   Line Fields — engine (classic script, file://-safe, no dependencies)

   A volume of short glowing strokes bounded by a shape. Seven shapes share one
   grammar: a signed-distance field says where the skin is, a list of edges
   says where the strokes cluster and brighten, and a stroke direction says
   how the volume "rains" (upright, across, or along the surface). The disc is
   the one flat shape — concentric broken arcs with differential spin — kept
   from the original radial-circles study.

   The renderer is raw WebGL2: every stroke is one instanced quad extruded in
   screen pixels (so width survives export scale), accumulated additively into
   a float target, bloomed through three mips, then composited on the ground.
   Light strokes on a dark ground ADD light; dark strokes on a light ground
   PAINT — the composite picks the rule from the two colours.

   Motion is a pure function of the loop phase t ∈ [0,1): every spin is an
   integer number of turns per loop and every sine an integer number of
   cycles, so one loop recorded end to end is seamless.

   Exposed as window.SUPERMEGA_LINE_FIELDS; wrapped as one function so the
   standalone HTML export can inline it with Function.prototype.toString.
   ========================================================================== */
const lineFieldsRuntime = (global) => {
  "use strict";

  const TAU = Math.PI * 2;
  const SHAPES = ["cube", "pyramid", "octahedron", "sphere", "column", "torus", "mark"];
  const FOV = 34;
  // Integer cycles per loop for every periodic term — the loop-safety contract.
  const CYCLES = Object.freeze({ wobble: 1, breath: 2, drift: 1 });
  const STRIDE = 10; // p0.xyz p1.xyz bright phase group kind

  /* ---------- small maths ---------- */
  function mulberry(seed) {
    let a = (seed >>> 0) || 1;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function hexToRgb(hex) {
    const n = parseInt(String(hex).replace("#", ""), 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  function luminance(hex) {
    const [r, g, b] = hexToRgb(hex).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const norm3 = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

  /* ---------- 4×4 (column-major, as GL wants) ---------- */
  function perspective(fovDeg, aspect, near, far) {
    const f = 1 / Math.tan((fovDeg * Math.PI) / 360);
    const nf = 1 / (near - far);
    return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
  }
  function multiply(a, b) {
    const out = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
    return out;
  }
  function rotationX(a) { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]); }
  function rotationY(a) { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]); }
  function translation(x, y, z) { return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]); }

  /* ---------- shapes ----------
     Every volumetric shape: sdf(p) (negative inside), bbox half-extents, a
     bounding radius for framing, `edges` as polylines the strokes cluster on,
     `smooth` (strokes run along the surface instead of across), and `axis`
     (the spin axis: y for the solids, z for the disc that faces the camera). */
  function convex(planes, edges, bbox, radius) {
    // planes: [nx, ny, nz, d] with n unit, inside where n·p − d ≤ 0
    return {
      sdf: (p) => { let m = -Infinity; for (const q of planes) m = Math.max(m, q[0] * p[0] + q[1] * p[1] + q[2] * p[2] - q[3]); return m; },
      edges, bbox, radius, smooth: false, axis: "y",
    };
  }
  const line = (a, b) => [a, b];
  const circle = (r, y, n = 48, plane = "xz") => {
    const pts = [];
    for (let i = 0; i <= n; i++) { const a = (i / n) * TAU; pts.push(plane === "xz" ? [r * Math.cos(a), y, r * Math.sin(a)] : [r * Math.cos(a), r * Math.sin(a), y]); }
    return pts;
  };
  const SHAPE_DEFS = {
    cube() {
      const H = 1;
      const planes = [[1, 0, 0, H], [-1, 0, 0, H], [0, 1, 0, H], [0, -1, 0, H], [0, 0, 1, H], [0, 0, -1, H]];
      const c = [-H, H], edges = [];
      for (const a of c) for (const b of c) { edges.push(line([-H, a, b], [H, a, b])); edges.push(line([a, -H, b], [a, H, b])); edges.push(line([a, b, -H], [a, b, H])); }
      return convex(planes, edges, [H, H, H], Math.sqrt(3) * H);
    },
    pyramid() {
      const s = 1 / Math.sqrt(5);
      const planes = [[0, -1, 0, 1], [2 * s, s, 0, s], [-2 * s, s, 0, s], [0, s, 2 * s, s], [0, s, -2 * s, s]];
      const apex = [0, 1, 0], b = [[1, -1, 1], [1, -1, -1], [-1, -1, -1], [-1, -1, 1]];
      const edges = b.map((p) => line(p, apex));
      for (let i = 0; i < 4; i++) edges.push(line(b[i], b[(i + 1) % 4]));
      return convex(planes, edges, [1, 1, 1], Math.sqrt(3));
    },
    octahedron() {
      const s = 1.25, k = 1 / Math.sqrt(3);
      const planes = [];
      for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) planes.push([x * k, y * k, z * k, s * k]);
      const v = [[s, 0, 0], [-s, 0, 0], [0, s, 0], [0, -s, 0], [0, 0, s], [0, 0, -s]];
      const edges = [];
      for (const a of [0, 1]) for (const b of [2, 3]) edges.push(line(v[a], v[b]));
      for (const a of [0, 1]) for (const c of [4, 5]) edges.push(line(v[a], v[c]));
      for (const b of [2, 3]) for (const c of [4, 5]) edges.push(line(v[b], v[c]));
      return convex(planes, edges, [s, s, s], s);
    },
    sphere() {
      const r = 1.15;
      return { sdf: (p) => Math.hypot(p[0], p[1], p[2]) - r, edges: [], bbox: [r, r, r], radius: r, smooth: true, axis: "y" };
    },
    column() {
      const r = 0.85, h = 1.1;
      return {
        sdf: (p) => Math.max(Math.hypot(p[0], p[2]) - r, Math.abs(p[1]) - h),
        edges: [circle(r, h), circle(r, -h)], bbox: [r, h, r], radius: Math.hypot(r, h), smooth: true, axis: "y",
      };
    },
    torus() {
      const R = 0.85, r = 0.4;
      return { sdf: (p) => Math.hypot(Math.hypot(p[0], p[2]) - R, p[1]) - r, edges: [], bbox: [R + r, r, R + r], radius: R + r, smooth: true, axis: "y" };
    },
  };
  /* ---------- the mark ----------
     An SVG silhouette as a volume: every outline extruded `depth` deep, with
     even-odd insideness so letters cut through a plate and become walls of
     their own. The engine only reads a FLAT path (M x y L x y … Z per
     outline) so the standalone artifact needs no parser; the page turns any
     SVG into that form with orthograph's parser before it configures. The
     default mark is the SUPERMEGA mark (solid-mark's four outlines plus the
     D's counter), flattened once. */
  const MARK_FLAT = "M0.0 200.0L1.0 179.6L4.1 159.7L9.0 140.5L15.7 122.2L24.1 104.7L34.2 88.2L45.7 72.8L58.6 58.6L72.8 45.7L88.2 34.2L104.7 24.1L122.2 15.7L140.5 9.0L159.7 4.1L179.6 1.0L200.0 0.0L600.0 0.0L620.4 1.0L640.3 4.1L659.5 9.0L677.8 15.7L695.3 24.1L711.8 34.2L727.2 45.7L741.4 58.6L754.3 72.8L765.8 88.2L775.9 104.7L784.3 122.2L791.0 140.5L795.9 159.7L799.0 179.6L800.0 200.0L799.0 220.4L795.9 240.3L791.0 259.5L784.3 277.8L775.9 295.3L765.8 311.8L754.3 327.2L741.4 341.4L727.2 354.3L711.8 365.8L695.3 375.9L677.8 384.3L659.5 391.0L640.3 395.9L620.4 399.0L600.0 400.0L200.0 400.0L179.6 399.0L159.7 395.9L140.5 391.0L122.2 384.3L104.7 375.9L88.2 365.8L72.8 354.3L58.6 341.4L45.7 327.2L34.2 311.8L24.1 295.3L15.7 277.8L9.0 259.5L4.1 240.3L1.0 220.4ZM183.1 154.5L236.2 202.7L253.2 219.9L263.6 235.5L268.8 251.7L270.2 270.5L269.2 296.4L266.1 312.5L260.7 326.1L252.7 337.3L241.9 346.1L228.0 352.4L210.9 356.2L190.2 357.4L169.5 356.3L145.0 350.2L132.7 342.7L127.6 337.8L123.3 332.2L116.6 318.4L112.4 301.1L110.2 268.0L110.9 252.2L115.4 246.0L125.5 244.3L153.7 244.3L161.2 245.0L165.9 247.5L168.3 252.2L170.3 288.6L174.2 295.8L180.8 299.9L195.2 300.9L206.2 296.3L208.5 293.3L211.0 285.3L211.3 272.1L209.7 260.8L202.7 250.0L134.3 187.8L120.9 172.0L116.5 164.5L113.5 156.8L110.5 139.9L110.2 120.9L112.4 94.0L116.6 79.0L123.3 66.4L132.7 56.2L138.5 52.1L160.5 43.4L190.2 40.4L210.9 41.6L228.0 45.1L241.9 51.4L247.7 55.6L252.7 60.5L260.7 72.8L267.9 97.7L270.2 130.8L269.5 146.6L265.0 152.9L254.8 154.5L226.7 154.5L216.5 152.9L212.0 146.6L211.0 115.1L210.1 110.2L206.2 103.0L203.2 100.6L195.2 97.9L185.1 97.9L177.1 100.4L171.9 105.5L170.3 109.2L169.0 118.8L169.6 133.9L171.7 140.7ZM390.3 228.0L391.9 231.4L394.4 232.2L397.0 231.4L398.6 228.0L436.0 49.3L438.9 46.0L450.1 43.9L490.4 43.9L500.5 45.5L504.0 49.1L505.7 59.2L505.7 339.6L505.0 347.1L502.6 351.8L497.8 354.3L490.4 355.0L463.8 354.3L459.1 351.8L456.6 347.1L455.9 205.2L455.4 202.9L452.6 200.7L448.8 204.4L419.3 341.3L417.2 347.6L413.7 351.9L408.4 354.2L400.6 355.0L381.5 354.2L376.0 351.9L372.4 347.6L340.4 204.4L339.0 201.4L336.7 200.7L334.1 201.5L333.4 205.2L332.6 347.1L328.1 353.3L318.0 355.0L291.4 354.3L285.2 349.8L283.5 339.6L283.5 59.2L285.2 49.1L291.4 44.6L333.4 43.9L346.2 45.7L353.4 52.8ZM593.2 43.9L631.2 47.0L650.1 52.8L657.8 56.8L670.1 67.2L674.9 73.6L681.8 89.1L686.0 108.0L688.0 143.4L688.0 255.4L687.1 279.9L684.2 300.7L678.7 317.9L670.1 331.6L657.8 342.1L641.2 349.3L631.2 351.8L607.2 354.6L535.7 354.3L529.6 349.8L528.0 339.6L528.7 51.7L531.1 47.0L535.7 44.6ZM592.0 101.9L586.1 103.5L584.6 109.4L584.6 289.4L586.1 295.2L588.4 296.5L596.5 296.9L611.4 294.8L617.1 292.1L625.2 282.9L627.7 276.4L629.7 259.2L629.7 139.7L627.7 122.4L621.7 110.7L611.4 104.0Z";
  function parseFlatPath(text) {
    const outlines = [];
    let cur = null;
    const re = /([MLZmlz])|(-?\d*\.?\d+(?:e-?\d+)?)/g;
    let m, cmd = null, x = 0, y = 0, pending = [];
    const flush = () => { if (pending.length === 2) { if (cmd === "M") { x = pending[0]; y = pending[1]; cur = [[x, y]]; outlines.push(cur); cmd = "L"; } else if (cmd === "L" && cur) { x = pending[0]; y = pending[1]; cur.push([x, y]); } else if (cmd === "l" && cur) { x += pending[0]; y += pending[1]; cur.push([x, y]); } else if (cmd === "m") { x += pending[0]; y += pending[1]; cur = [[x, y]]; outlines.push(cur); cmd = "l"; } pending = []; } };
    while ((m = re.exec(String(text || "")))) {
      if (m[1]) { pending = []; const c = m[1]; if (c === "Z" || c === "z") { cur = null; cmd = null; } else cmd = c; }
      else { pending.push(parseFloat(m[2])); flush(); }
    }
    return outlines.filter((o) => o.length >= 3);
  }
  /* Fit outlines into the cube's box (half-size 1), centred, aspect kept, y up. */
  function fitOutlines(outlines) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const o of outlines) for (const [px, py] of o) { if (px < minX) minX = px; if (px > maxX) maxX = px; if (py < minY) minY = py; if (py > maxY) maxY = py; }
    const w = maxX - minX || 1, h = maxY - minY || 1, k = 2 / Math.max(w, h), cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    return outlines.map((o) => o.map(([px, py]) => [(px - cx) * k, -(py - cy) * k]));
  }
  function markShape(flat, depth) {
    const outlines = fitOutlines(parseFlatPath(flat && flat.trim() ? flat : MARK_FLAT));
    if (!outlines.length) return SHAPE_DEFS.cube();
    const hz = Math.max(0.02, (depth || 0.35) / 2);
    let hx = 0, hy = 0;
    const segsOf = (list) => { const out = []; for (const o of list) for (let i = 0; i < o.length; i++) { const a = o[i], b = o[(i + 1) % o.length]; out.push([a[0], a[1], b[0], b[1]]); } return out; };
    const inPoly = (o, px, py) => { let hit = false; for (let i = 0, j = o.length - 1; i < o.length; j = i++) { const [ax, ay] = o[i], [bx, by] = o[j]; if ((ay > py) !== (by > py) && px < ax + ((py - ay) / (by - ay)) * (bx - ax)) hit = !hit; } return hit; };
    for (const o of outlines) for (const [px, py] of o) { hx = Math.max(hx, Math.abs(px)); hy = Math.max(hy, Math.abs(py)); }
    // A plate: one outline that holds every other. It is drawn as an outline
    // only, and the outlines inside it are the solid (letters on a plate);
    // their own inner outlines are holes (a counter). Without a plate the
    // outlines are the solid as they come, even-odd.
    let plate = -1;
    if (outlines.length >= 2) {
      for (let i = 0; i < outlines.length && plate < 0; i++) {
        if (outlines.every((o, j) => j === i || inPoly(outlines[i], o[0][0], o[0][1]))) plate = i;
      }
    }
    const solid = outlines.filter((_, i) => i !== plate);
    const segs = segsOf(solid);
    // Density means strokes on a cube's skin (24 units²). A mark's skin is its
    // two faces plus its walls, usually a fraction of that, so the same
    // Density places proportionally fewer strokes and the letters stay legible.
    let area = 0, perimeter = 0;
    for (const o of solid) {
      let a = 0;
      for (let i = 0, j = o.length - 1; i < o.length; j = i++) { a += o[j][0] * o[i][1] - o[i][0] * o[j][1]; perimeter += Math.hypot(o[i][0] - o[j][0], o[i][1] - o[j][1]); }
      area += Math.abs(a) / 2;
    }
    const fill = clamp((2.2 * (2 * area + perimeter * 2 * hz)) / 24, 0.08, 1);
    const insideXY = (px, py) => {
      let hit = false;
      for (const [ax, ay, bx, by] of segs) if ((ay > py) !== (by > py) && px < ax + ((py - ay) / (by - ay)) * (bx - ax)) hit = !hit;
      return hit;
    };
    const nearest = (px, py) => {
      let best = Infinity, tx = 1, ty = 0;
      for (const [ax, ay, bx, by] of segs) {
        const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1e-9;
        const t = clamp(((px - ax) * dx + (py - ay) * dy) / l2, 0, 1);
        const qx = ax + t * dx - px, qy = ay + t * dy - py, d = qx * qx + qy * qy;
        if (d < best) { best = d; const l = Math.sqrt(l2); tx = dx / l; ty = dy / l; }
      }
      return { d: Math.sqrt(best), tangent: [tx, ty, 0] };
    };
    const edges = [];
    outlines.forEach((o, idx) => {
      edges.push(o.map(([px, py]) => [px, py, hz]).concat([[o[0][0], o[0][1], hz]]));
      edges.push(o.map(([px, py]) => [px, py, -hz]).concat([[o[0][0], o[0][1], -hz]]));
      if (idx === plate) return; // the plate is its two outlines and nothing between
      // connectors at the outline's corners, spaced along it, not at every point
      let acc = 1;
      for (let i = 0; i < o.length; i++) {
        const a = o[i], b = o[(i + 1) % o.length];
        if (acc >= 0.3) { acc = 0; edges.push(line([a[0], a[1], -hz], [a[0], a[1], hz])); }
        acc += Math.hypot(b[0] - a[0], b[1] - a[1]);
      }
    });
    return {
      sdf: (p) => {
        const dz = Math.abs(p[2]) - hz, o = nearest(p[0], p[1]);
        if (insideXY(p[0], p[1])) return dz <= 0 ? Math.max(dz, -o.d) : dz;
        return Math.max(dz, o.d);
      },
      // walls run their across-strokes along the outline; faces run them across
      across: (p) => { const o = nearest(p[0], p[1]); return o.d < hz - Math.abs(p[2]) ? o.tangent : [1, 0, 0]; },
      // Strokes are shorter than a letter's stem so they stay inside it, and
      // the edge strokes go by length so a long outline gets many and a short
      // connector few.
      lengthScale: 0.45,
      edgeCount: (poly, edges) => { let l = 0; for (let i = 1; i < poly.length; i++) l += Math.hypot(poly[i][0] - poly[i - 1][0], poly[i][1] - poly[i - 1][1], poly[i][2] - poly[i - 1][2]); return Math.round((edges * l) / 2); },
      fill,
      edges, bbox: [hx || 1, hy || 1, hz], radius: Math.hypot(hx, hy, hz), smooth: false, axis: "y", outlines: outlines.length, plate: plate >= 0,
    };
  }
  /* The pose a shape is first shown in. The solids and the disc sit on the
     study's three-quarter view; a mark is read, so it faces the camera with a
     shallow turn. The page applies this when the shape changes; an agent can
     do the same through configure, and the fields stay ordinary fields. */
  const POSES = Object.freeze({ mark: Object.freeze({ tilt: -10, turn: -18 }), default: Object.freeze({ tilt: -28, turn: 35 }) });
  const poseFor = (name) => POSES[name] || POSES.default;
  const shapeCache = {};
  function shapeFor(name, config) {
    const key = SHAPES.includes(name) ? name : "cube";
    if (key === "mark") {
      const flat = config && typeof config.mark === "string" ? config.mark : "", depth = config ? config.depth : 0.35;
      const cacheKey = `mark|${depth}|${flat}`;
      if (shapeCache.markKey !== cacheKey) { shapeCache.markKey = cacheKey; shapeCache.mark = markShape(flat, depth); }
      return shapeCache.mark;
    }
    return shapeCache[key] || (shapeCache[key] = SHAPE_DEFS[key]());
  }

  /* ---------- the field ----------
     Deterministic for (seed, shape, density, hollow, edges, length, upright).
     Returns an interleaved Float32Array of STRIDE floats per stroke. */
  function polylineAt(poly, t) {
    const n = poly.length - 1, f = t * n, i = Math.min(n - 1, Math.floor(f)), u = f - i;
    const a = poly[i], b = poly[i + 1];
    return { p: [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u], dir: norm3([b[0] - a[0], b[1] - a[1], b[2] - a[2]]) };
  }
  function buildField(config) {
    const shape = shapeFor(config.shape, config);
    const rng = mulberry(config.seed);
    const rand = (a, b) => a + rng() * (b - a);
    const out = [];
    const push = (p, dir, len, bright, phase, group, kind) => {
      const h = len * 0.5;
      out.push(p[0] - dir[0] * h, p[1] - dir[1] * h, p[2] - dir[2] * h, p[0] + dir[0] * h, p[1] + dir[1] * h, p[2] + dir[2] * h, bright, phase, group, kind);
    };
    const V = [0, 1, 0], Hd = [1, 0, 0], D = [0, 0, 1];
    const tangent = (p) => norm3([-p[2], 0, p[0]]);
    const upright = clamp(config.upright, 0, 1);
    const across = (1 - upright) * 0.69; // the reference's horizontal : depth mix
    const [bx, by, bz] = shape.bbox;
    let tries = 0, made = 0;
    const want = Math.round((config.density | 0) * (shape.fill || 1)), maxTries = want * 60;
    while (made < want && tries++ < maxTries) {
      const p = [rand(-bx, bx), rand(-by, by), rand(-bz, bz)];
      const d = -shape.sdf(p);
      if (d < 0) continue;
      const sb = Math.exp(-d * config.hollow);
      if (rng() > 0.06 + 0.94 * sb) continue;
      const r = rng();
      let dir;
      if (r < upright) dir = V;
      else if (shape.across) dir = shape.across(p);
      else if (shape.smooth) dir = tangent(p);
      else dir = r < upright + across ? Hd : D;
      const len = rand(0.08, 0.3) * (0.65 + sb * 0.8) * config.length * (shape.lengthScale || 1);
      const bright = Math.min(1, 0.1 + sb * 0.98 * rand(0.6, 1.1));
      push(p, dir, len, bright, rng(), 0, 0);
      made++;
    }
    for (const poly of shape.edges) {
      const count = shape.edgeCount ? shape.edgeCount(poly, config.edges) : config.edges;
      for (let i = 0; i < count; i++) {
        const { p, dir } = polylineAt(poly, rng());
        const q = [p[0] + rand(-0.05, 0.05), p[1] + rand(-0.05, 0.05), p[2] + rand(-0.05, 0.05)];
        if (rng() < 0.18) continue;
        const d = rng() < 0.7 ? dir : (rng() < 0.6 ? V : shape.across ? shape.across(q) : (shape.smooth ? tangent(q) : Hd));
        push(q, d, rand(0.1, 0.26) * config.length * (shape.lengthScale || 1), Math.min(1, rand(0.75, 1.1)), rng(), 0, 1);
      }
    }
    return { data: new Float32Array(out), count: out.length / STRIDE, rings: 0 };
  }
  /* ---------- pure motion ----------
     The angles at loop phase t (0..1), before the cursor. Integer turns and
     cycles are what make phase 0 and phase 1 the same picture. */
  function poseAt(t, config) {
    const turn = (config.turn * Math.PI) / 180 + TAU * config.spin * t;
    const tilt = (config.tilt * Math.PI) / 180 + Math.sin(TAU * CYCLES.wobble * t) * config.wobble;
    return { turn, tilt };
  }
  function cameraDistance(config, shape) {
    const f = clamp(config.size, 0.05, 3);
    return (shape.radius / f) / Math.tan((FOV * Math.PI) / 360) / Math.max(0.05, config.zoom);
  }

  /* ---------- shaders ---------- */
  const STROKE_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 aCorner;
layout(location=1) in vec3 aP0;
layout(location=2) in vec3 aP1;
layout(location=3) in vec4 aMeta; // bright phase group kind
uniform mat4 uProj, uView, uModel;
uniform vec2 uViewport;
uniform float uHalf;      // half extrusion in px (core + feather + halo)
uniform float uT;         // loop phase
uniform float uSpin;      // turns per loop (ring differential uses it × group)
uniform int uAxis;        // 0 = y, 1 = z
uniform float uBreath, uDrift, uReact;
uniform vec2 uCursor;     // NDC, aspect-corrected in the shader
uniform float uAspect;
out float vAcross;
out float vAlong;
out float vLen;
out float vBright;
const float TAU = 6.28318530718;
vec3 spinAbout(vec3 p, float a) {
  float c = cos(a), s = sin(a);
  if (uAxis == 1) return vec3(c * p.x - s * p.y, s * p.x + c * p.y, p.z);
  return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
}
void main() {
  vec3 p0 = aP0, p1 = aP1;
  float group = aMeta.z;
  if (group != 0.0) { float a = TAU * uT * uSpin * group; p0 = spinAbout(p0, a); p1 = spinAbout(p1, a); }
  vec3 dir = p1 - p0;
  float len = length(dir);
  vec3 slide = (len > 0.0 ? dir / len : vec3(0.0)) * len * 0.5 * uDrift * sin(TAU * (${CYCLES.drift}.0 * uT + aMeta.y));
  p0 += slide; p1 += slide;
  vec4 c0 = uProj * uView * uModel * vec4(p0, 1.0);
  vec4 c1 = uProj * uView * uModel * vec4(p1, 1.0);
  vec2 s0 = (c0.xy / c0.w * 0.5 + 0.5) * uViewport;
  vec2 s1 = (c1.xy / c1.w * 0.5 + 0.5) * uViewport;
  vec2 d = s1 - s0;
  float dl = length(d);
  vec2 ud = dl > 0.0001 ? d / dl : vec2(1.0, 0.0);
  vec2 nrm = vec2(-ud.y, ud.x);
  vec2 s = mix(s0, s1, aCorner.x) + ud * (aCorner.x * 2.0 - 1.0) * uHalf + nrm * aCorner.y * uHalf;
  vec4 c = mix(c0, c1, aCorner.x);
  gl_Position = vec4((s / uViewport * 2.0 - 1.0) * c.w, c.z, c.w);
  vAcross = aCorner.y * uHalf;
  vAlong = mix(-uHalf, dl + uHalf, aCorner.x); // px along the quad; the stroke spans 0..dl
  vLen = dl;
  float breath = 1.0 + uBreath * 0.35 * sin(TAU * (${CYCLES.breath}.0 * uT + aMeta.y * 3.0));
  vec2 mid = mix(c0.xy / c0.w, c1.xy / c1.w, 0.5);
  vec2 dc = (mid - uCursor) * vec2(uAspect, 1.0);
  float near = exp(-dot(dc, dc) / (2.0 * 0.3 * 0.3));
  vBright = aMeta.x * breath * (1.0 + uReact * 1.4 * near) + aMeta.w * 0.1;
}`;
  const STROKE_FS = `#version 300 es
precision highp float;
in float vAcross;
in float vAlong;
in float vLen;
in float vBright;
uniform vec3 uInk, uGlow;
uniform float uCore;     // half core width px
uniform float uFeather;  // px
uniform float uHalo;     // px
uniform float uExposure;
out vec4 o;
void main() {
  float beyond = max(max(0.0, -vAlong), max(0.0, vAlong - vLen));
  float a = length(vec2(vAcross, beyond)); // round caps
  float core = 1.0 - smoothstep(uCore, uCore + uFeather, a);
  float halo = 0.10 * exp(-(a * a) / (2.0 * uHalo * uHalo));
  float profile = core + halo;
  float b = clamp(vBright, 0.0, 1.5);
  vec3 col = mix(uInk, uGlow, clamp(b * b * b, 0.0, 1.0)); // only the brightest strokes reach the glow colour
  float i = b * uExposure * 0.34;
  o = vec4(col * i * profile, profile * clamp(i, 0.0, 1.0) * 0.6);
}`;
  const QUAD_VS = `#version 300 es
precision highp float;
out vec2 vUv;
void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); vUv = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;
  const COPY_FS = `#version 300 es
precision highp float; in vec2 vUv; uniform sampler2D uTex; out vec4 o; void main() { o = texture(uTex, vUv); }`;
  const BLUR_FS = `#version 300 es
precision highp float; in vec2 vUv; uniform sampler2D uTex; uniform vec2 uDir; out vec4 o;
void main() {
  float w[5] = float[](0.227027, 0.1945946, 0.1216216, 0.054054, 0.016216);
  vec4 c = texture(uTex, vUv) * w[0];
  for (int i = 1; i < 5; i++) { c += texture(uTex, vUv + uDir * float(i)) * w[i]; c += texture(uTex, vUv - uDir * float(i)) * w[i]; }
  o = c;
}`;
  const COMP_FS = `#version 300 es
precision highp float; in vec2 vUv;
uniform sampler2D uScene, uHalf, uQuarter, uEighth;
uniform vec3 uGround; uniform float uGlowAmount, uSpread; uniform int uPaint;
out vec4 o;
void main() {
  vec4 s = texture(uScene, vUv);
  vec4 b = texture(uHalf, vUv) * (0.28 - 0.12 * uSpread) + texture(uQuarter, vUv) * 0.2 + texture(uEighth, vUv) * (0.1 + 0.3 * uSpread);
  vec4 l = s + b * uGlowAmount;
  l.a = s.a + b.a * uGlowAmount * 0.5; // the halo paints more gently than it glows
  vec3 col;
  if (uPaint == 1) {
    float cov = clamp(l.a, 0.0, 1.0);
    vec3 avg = l.rgb / max(l.a, 1e-4);
    col = mix(uGround, avg, cov);
  } else {
    col = uGround + (1.0 - uGround) * (1.0 - exp(-l.rgb)); // light fills only the headroom each channel has left
  }
  o = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

  /* ---------- the engine ---------- */
  function createEngine(canvas, options) {
    options = options || {};
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, premultipliedAlpha: false, preserveDrawingBuffer: true, powerPreference: "high-performance" });
    const engine = { available: Boolean(gl), element: canvas };
    if (!gl) return Object.assign(engine, { setConfig() {}, getConfig() { return null; }, resize() {}, resizeTo() {}, renderTo() {}, setClock() {}, start() {}, stop() {}, pointerMove() {}, pointerLeave() {}, setPan() {}, getPan() { return { x: 0, y: 0 }; }, pause() {}, resume() {}, renderAt() {}, exportPNG() { throw new Error("No WebGL2"); }, getState() { return { available: false }; }, destroy() {} });
    const floatOK = Boolean(gl.getExtension("EXT_color_buffer_float"));
    gl.getExtension("OES_texture_float_linear");

    const compile = (type, src) => {
      const sh = gl.createShader(type); gl.shaderSource(sh, src); gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) || "shader failed");
      return sh;
    };
    const program = (vs, fs) => {
      const p = gl.createProgram(); gl.attachShader(p, compile(gl.VERTEX_SHADER, vs)); gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || "link failed");
      const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); u[info.name.replace(/\[0\]$/, "")] = gl.getUniformLocation(p, info.name); }
      return { p, u };
    };
    const strokeProg = program(STROKE_VS, STROKE_FS);
    const copyProg = program(QUAD_VS, COPY_FS), blurProg = program(QUAD_VS, BLUR_FS), compProg = program(QUAD_VS, COMP_FS);

    // instanced quad geometry: corner (x: 0|1 along, y: -1|1 across)
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    const cornerBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, cornerBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, -1, 1, -1, 0, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const instBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
    const B = STRIDE * 4;
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, B, 0); gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 3, gl.FLOAT, false, B, 12); gl.vertexAttribDivisor(2, 1);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 4, gl.FLOAT, false, B, 24); gl.vertexAttribDivisor(3, 1);
    gl.bindVertexArray(null);
    const quadVao = gl.createVertexArray();

    // render targets
    const target = (w, h) => {
      const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, floatOK ? gl.RGBA16F : gl.RGBA8, w, h, 0, gl.RGBA, floatOK ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return { tex, fb, w, h, destroy() { gl.deleteTexture(tex); gl.deleteFramebuffer(fb); } };
    };
    let targets = null, targetW = 0, targetH = 0;
    function ensureTargets(w, h) {
      if (targets && targetW === w && targetH === h) return;
      if (targets) for (const t of Object.values(targets)) t.destroy();
      const h2 = Math.max(1, w >> 1), v2 = Math.max(1, h >> 1), h4 = Math.max(1, w >> 2), v4 = Math.max(1, h >> 2), h8 = Math.max(1, w >> 3), v8 = Math.max(1, h >> 3);
      targets = { scene: target(w, h), half: target(h2, v2), halfB: target(h2, v2), quarter: target(h4, v4), quarterB: target(h4, v4), eighth: target(h8, v8), eighthB: target(h8, v8) };
      targetW = w; targetH = h;
    }

    // state
    let config = null, shape = shapeFor("cube"), field = null, fieldKey = "";
    let W = 1, H = 1, DPR = 1;
    const pointer = { x: 0, y: 0, tx: 0, ty: 0, active: false };
    const pan = { x: 0, y: 0 };
    let clock = 0, last = null, running = false, raf = 0, frozen = false;
    let ink = [1, 1, 1], glow = [1, 1, 1], ground = [0, 0, 0], paint = 0;
    const reducedMotion = Boolean(options.reducedMotion);
    // External mode: a host (the lab shell) owns the canvas size and the clock.
    // It TELLS the engine both — resizeTo() and setClock() — and the engine never
    // measures its own box, which a stage transform has already scaled.
    const external = Boolean(options.external);
    const onFrame = typeof options.onFrame === "function" ? options.onFrame : null;

    function fieldSignature(c) { return [c.shape, c.seed, c.density, c.hollow, c.edges, c.length, c.upright, c.depth, c.shape === "mark" ? c.mark : ""].join("|"); }
    function setConfig(next) {
      config = next;
      shape = shapeFor(config.shape, config);
      const key = fieldSignature(config);
      if (key !== fieldKey) {
        field = buildField(config); fieldKey = key;
        gl.bindBuffer(gl.ARRAY_BUFFER, instBuf); gl.bufferData(gl.ARRAY_BUFFER, field.data, gl.STATIC_DRAW);
      }
      ink = hexToRgb(config.ink); glow = hexToRgb(config.glowColor); ground = hexToRgb(config.ground);
      // light strokes on a dark ground add light; dark strokes on a light ground paint
      paint = luminance(config.ink) < luminance(config.ground) ? 1 : 0;
    }
    function resize() {
      DPR = Math.min(2, global.devicePixelRatio || 1);
      const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
      W = w; H = h;
      const pw = Math.round(w * DPR), ph = Math.round(h * DPR);
      if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
    }

    function blit(prog, tex, dst, bind) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst ? dst.fb : null);
      gl.viewport(0, 0, dst ? dst.w : canvas.width, dst ? dst.h : canvas.height);
      gl.useProgram(prog.p); gl.bindVertexArray(quadVao);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(prog.u.uTex, 0);
      if (bind) bind(prog.u);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // One frame at loop phase t, into the canvas at its current pixel size.
    // `scale` multiplies stroke width so an export at n× keeps the proportions.
    function render(t, scale) {
      if (!config || !field) return;
      const pw = canvas.width, ph = canvas.height, s = scale || DPR;
      ensureTargets(pw, ph);
      const aspect = pw / ph;
      const dist = cameraDistance(config, shape);
      const worldPerPx = (2 * dist * Math.tan((FOV * Math.PI) / 360)) / H;
      const proj = perspective(FOV, aspect, 0.1, dist * 4 + 20);
      const view = translation(pan.x * worldPerPx, -pan.y * worldPerPx, -dist);
      const motion = reducedMotion ? 0 : 1;
      const pose = poseAt(motion ? t : 0, config);
      const react = config.react;
      const model = multiply(rotationX(pose.tilt + pointer.y * react * 0.5), rotationY(pose.turn + pointer.x * react * 0.9));

      // strokes → scene (additive, premultiplied)
      gl.bindFramebuffer(gl.FRAMEBUFFER, targets.scene.fb); gl.viewport(0, 0, pw, ph);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      gl.useProgram(strokeProg.p); gl.bindVertexArray(vao);
      const u = strokeProg.u;
      const core = Math.max(0.35, config.width * 0.5 * s), feather = 1.0 * s, halo = Math.max(1.5, config.width * 1.6 * s);
      gl.uniformMatrix4fv(u.uProj, false, proj); gl.uniformMatrix4fv(u.uView, false, view); gl.uniformMatrix4fv(u.uModel, false, model);
      gl.uniform2f(u.uViewport, pw, ph);
      gl.uniform1f(u.uHalf, core + feather + halo * 2.2);
      gl.uniform1f(u.uT, motion ? t : 0);
      gl.uniform1f(u.uSpin, config.spin);
      gl.uniform1i(u.uAxis, shape.axis === "z" ? 1 : 0);
      gl.uniform1f(u.uBreath, config.breath * motion); gl.uniform1f(u.uDrift, config.drift * motion); gl.uniform1f(u.uReact, pointer.active ? react : 0);
      gl.uniform2f(u.uCursor, pointer.x, -pointer.y); gl.uniform1f(u.uAspect, aspect);
      gl.uniform3fv(u.uInk, ink); gl.uniform3fv(u.uGlow, glow);
      gl.uniform1f(u.uCore, core); gl.uniform1f(u.uFeather, feather); gl.uniform1f(u.uHalo, halo); gl.uniform1f(u.uExposure, config.brightness);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, field.count);
      gl.disable(gl.BLEND);

      // bloom mips
      const radius = (1 + config.spread * 2.5) * (s / DPR || 1);
      const blurAt = (src, tmp, rpx) => {
        blit(blurProg, src.tex, tmp, (uu) => gl.uniform2f(uu.uDir, rpx / src.w, 0));
        blit(blurProg, tmp.tex, src, (uu) => gl.uniform2f(uu.uDir, 0, rpx / src.h));
      };
      blit(copyProg, targets.scene.tex, targets.half); blurAt(targets.half, targets.halfB, radius);
      blit(copyProg, targets.half.tex, targets.quarter); blurAt(targets.quarter, targets.quarterB, radius);
      blit(copyProg, targets.quarter.tex, targets.eighth); blurAt(targets.eighth, targets.eighthB, radius);

      // composite to the canvas
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, pw, ph);
      gl.useProgram(compProg.p); gl.bindVertexArray(quadVao);
      const cu = compProg.u;
      const bindTex = (unit, tex, loc) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(loc, unit); };
      bindTex(0, targets.scene.tex, cu.uScene); bindTex(1, targets.half.tex, cu.uHalf); bindTex(2, targets.quarter.tex, cu.uQuarter); bindTex(3, targets.eighth.tex, cu.uEighth);
      gl.uniform3fv(cu.uGround, ground); gl.uniform1f(cu.uGlowAmount, config.glow); gl.uniform1f(cu.uSpread, config.spread); gl.uniform1i(cu.uPaint, paint);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    function phaseAt(seconds) { return config ? ((seconds % config.loop) + config.loop) % config.loop / config.loop : 0; }
    function phase() { return phaseAt(clock); }

    // The backing store is pw × ph device pixels for an artboard of cssW × cssH;
    // stroke widths and the bloom radius are in artboard pixels, so a render
    // scale or a device ratio sharpens the picture without changing it.
    function resizeTo(pw, ph, cssW, cssH) {
      W = Math.max(1, Number(cssW) || pw); H = Math.max(1, Number(cssH) || ph);
      DPR = Math.max(0.25, pw / W);
      if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
      render(phase());
    }

    // One frame at `seconds` into any 2D target at width × height: render on
    // this GL canvas at that size (capped, then scaled up past the cap), copy,
    // restore. The artifact is the configuration, so the cursor is left out;
    // the pan stays, because it is what the person framed. Strokes keep their
    // share of the frame at any size.
    const RENDER_CAP = 4096;
    function renderTo(target, width, height, seconds) {
      if (!config || !field) return;
      const ctx = target && target.getContext ? target.getContext("2d") : target;
      const cap = Math.min(RENDER_CAP, gl.getParameter(gl.MAX_TEXTURE_SIZE) || RENDER_CAP);
      const k = Math.min(1, cap / Math.max(width, height));
      const rw = Math.max(1, Math.round(width * k)), rh = Math.max(1, Math.round(height * k));
      const keep = { w: canvas.width, h: canvas.height, x: pointer.x, y: pointer.y, active: pointer.active };
      pointer.x = 0; pointer.y = 0; pointer.active = false;
      canvas.width = rw; canvas.height = rh;
      render(phaseAt(Number.isFinite(seconds) ? seconds : clock), rh / H);
      ctx.drawImage(canvas, 0, 0, width, height);
      pointer.x = keep.x; pointer.y = keep.y; pointer.active = keep.active;
      canvas.width = keep.w; canvas.height = keep.h;
      render(phase());
    }
    function frame(now) {
      if (!running) return;
      raf = global.requestAnimationFrame(frame);
      if (last === null) last = now;
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      if (!frozen && !external) clock += dt;
      pointer.x += (pointer.tx - pointer.x) * 0.06; pointer.y += (pointer.ty - pointer.y) * 0.06;
      if (!external) resize();
      render(phase());
      if (onFrame) onFrame();
    }
    function start() { if (running) return; running = true; last = null; raf = global.requestAnimationFrame(frame); }
    function stop() { running = false; if (raf) global.cancelAnimationFrame(raf); raf = 0; }

    // PNG at an integer scale of the visible stage: render once into a resized
    // canvas, read it back synchronously (the adapter's artifact contract is
    // JSON-safe and immediate), restore. Stroke width scales with it.
    function exportPNG(scale) {
      const s = Math.max(1, Math.min(4, Math.round(scale || 1)));
      const savedW = canvas.width, savedH = canvas.height;
      const w = Math.round(W * s), h = Math.round(H * s);
      canvas.width = w; canvas.height = h;
      render(phase(), s);
      const dataUrl = canvas.toDataURL("image/png");
      canvas.width = savedW; canvas.height = savedH;
      render(phase());
      return { mimeType: "image/png", dataUrl, width: w, height: h, scale: s, filename: `line-fields-${config.shape}-${s}x.png` };
    }

    start();
    return Object.assign(engine, {
      setConfig, getConfig: () => config, resize,
      pointerMove(x, y) { const r = canvas.getBoundingClientRect(); if (!r.width || !r.height) return; pointer.tx = ((x - r.left) / r.width) * 2 - 1; pointer.ty = ((y - r.top) / r.height) * 2 - 1; pointer.active = true; },
      pointerLeave() { pointer.active = false; },
      setPan(x, y) { pan.x = x; pan.y = y; }, getPan: () => ({ x: pan.x, y: pan.y }),
      pause() { frozen = true; }, resume() { frozen = false; },
      // deterministic frames for a recording: phase in [0,1)
      renderAt(t) { resize(); render(((t % 1) + 1) % 1); },
      // one frame at phase t into a canvas of exactly w × h pixels (the GIF
      // path); strokes scale with the size. The caller restores with resize().
      renderFrame(t, w, h) { canvas.width = Math.max(1, w | 0); canvas.height = Math.max(1, h | 0); render(((t % 1) + 1) % 1, (w / Math.max(1, W)) || 1); },
      setClock(seconds) { clock = Number(seconds) || 0; },
      resizeTo, renderTo,
      // a PNG of exactly width × height at `seconds`, through renderTo
      exportImage(width, height, seconds) {
        const out = global.document.createElement("canvas");
        out.width = width; out.height = height;
        renderTo(out, width, height, seconds);
        return { mimeType: "image/png", dataUrl: out.toDataURL("image/png"), width, height };
      },
      getState() { return { available: true, float: floatOK, strokes: field ? field.count : 0, rings: field ? field.rings : 0, outlines: shape.outlines || 0, paint: paint === 1, paused: frozen, phase: phase() }; },
      exportPNG,
      stop, start,
      destroy() { stop(); if (targets) for (const t of Object.values(targets)) t.destroy(); gl.getExtension("WEBGL_lose_context")?.loseContext(); },
    });
  }

  /* ---------- the artboard ----------
     "stage" is the room itself; an aspect is the largest rectangle of that
     shape inside the room. Pure, so the test can hold it. */
  const FRAME_RATIO = { "1:1": 1, "16:9": 16 / 9, "9:16": 9 / 16, "4:5": 4 / 5 };
  function artboardFor(frame, room) {
    const rw = Math.max(64, Math.floor(room.width)), rh = Math.max(64, Math.floor(room.height));
    const ratio = FRAME_RATIO[frame];
    if (!ratio) return { width: rw, height: rh };
    let w = rw, h = Math.round(w / ratio);
    if (h > rh) { h = rh; w = Math.round(h * ratio); }
    return { width: Math.max(64, w), height: Math.max(64, h) };
  }

  /* ---------- standalone artifact ---------- */
  function exportHTML(config) {
    const json = JSON.stringify(config);
    return "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>Line Fields</title>\n"
      + `<style>html,body{margin:0;height:100%;background:${config.ground};overflow:hidden}canvas{position:fixed;inset:0;width:100%;height:100%;display:block;touch-action:none}</style></head>\n<body>`
      + `<canvas id="lf"></canvas>\n<script>(${lineFieldsRuntime.toString()})(window);\n`
      + `const canvas=document.getElementById("lf");const engine=SUPERMEGA_LINE_FIELDS.createEngine(canvas,{reducedMotion:matchMedia("(prefers-reduced-motion: reduce)").matches});\n`
      + `if(engine.available){engine.setConfig(${json});canvas.addEventListener("pointermove",e=>engine.pointerMove(e.clientX,e.clientY));canvas.addEventListener("pointerleave",()=>engine.pointerLeave());document.addEventListener("visibilitychange",()=>document.hidden?engine.stop():engine.start());}\n`
      + "// Edit the JSON above, or call engine.setConfig({...}) with a full configuration at runtime.\n<\/script></body></html>\n";
  }

  global.SUPERMEGA_LINE_FIELDS = Object.freeze({
    SHAPES: Object.freeze(SHAPES.slice()), CYCLES, STRIDE, FOV,
    mulberry, hexToRgb, luminance, shapeFor, markShape, parseFlatPath, fitOutlines, MARK_FLAT, POSES, poseFor, buildField, poseAt, cameraDistance,
    perspective, multiply, rotationX, rotationY, translation,
    createEngine, exportHTML, artboardFor, FRAME_RATIO,
  });
};
lineFieldsRuntime(typeof window !== "undefined" ? window : globalThis);

/* =============================================================================
   GIF89a writer — one loop of frames, quantised to a fixed 6×7×6 palette with
   an ordered dither, LZW-packed. Outside the runtime on purpose: the
   standalone HTML export stringifies the runtime, and it needs no encoder.
   Exposed as window.SUPERMEGA_LINE_FIELDS_GIF.
   ========================================================================== */
(function lineFieldsGif(global) {
  const clamp255 = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);
  const PALETTE = (() => { const pal = new Uint8Array(768); for (let r = 0; r < 6; r++) for (let g = 0; g < 7; g++) for (let b = 0; b < 6; b++) { const i = (r * 42 + g * 6 + b) * 3; pal[i] = Math.round(r * 51); pal[i + 1] = Math.round((g * 255) / 6); pal[i + 2] = Math.round(b * 51); } return pal; })();
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => v / 16 - 0.5);
  function quantize(data, width) {
    const out = new Uint8Array(data.length / 4);
    for (let p = 0; p < out.length; p++) {
      const i = p * 4, d = BAYER[((p % width) & 3) + (((p / width) | 0) & 3) * 4];
      out[p] = Math.round(clamp255(data[i] + d * 51) / 51) * 42 + Math.round((clamp255(data[i + 1] + d * 42) * 6) / 255) * 6 + Math.round(clamp255(data[i + 2] + d * 51) / 51);
    }
    return out;
  }
  function lzw(pixels) {
    const out = []; let buffer = 0, bits = 0;
    const emit = (code, size) => { buffer |= code << bits; bits += size; while (bits >= 8) { out.push(buffer & 255); buffer >>= 8; bits -= 8; } };
    const CLEAR = 256, EOI = 257; let dict, next, size;
    const reset = () => { dict = new Map(); next = EOI + 1; size = 9; };
    reset(); emit(CLEAR, size);
    let prev = pixels[0];
    for (let i = 1; i < pixels.length; i++) {
      const key = (prev << 8) | pixels[i], hit = dict.get(key);
      if (hit !== undefined) { prev = hit; continue; }
      emit(prev, size);
      if (next === 4096) { emit(CLEAR, size); reset(); }
      else { if (next >= (1 << size)) size += 1; dict.set(key, next); next += 1; } // widen BEFORE storing or the decoder desyncs
      prev = pixels[i];
    }
    emit(prev, size); emit(EOI, size);
    if (bits > 0) out.push(buffer & 255);
    return out;
  }
  function encode(frames, width, height, delay) {
    const bytes = []; const push16 = (v) => bytes.push(v & 255, (v >> 8) & 255);
    for (const ch of "GIF89a") bytes.push(ch.charCodeAt(0));
    push16(width); push16(height); bytes.push(0xF7, 0, 0);
    for (const b of PALETTE) bytes.push(b);
    bytes.push(0x21, 0xFF, 11); for (const ch of "NETSCAPE2.0") bytes.push(ch.charCodeAt(0)); bytes.push(3, 1, 0, 0, 0);
    for (const frame of frames) {
      bytes.push(0x21, 0xF9, 4, 4, delay & 255, (delay >> 8) & 255, 0, 0, 0x2C); push16(0); push16(0); push16(width); push16(height); bytes.push(0, 8);
      const data = lzw(frame);
      for (let off = 0; off < data.length; off += 255) { const n = Math.min(255, data.length - off); bytes.push(n); for (let j = 0; j < n; j++) bytes.push(data[off + j]); }
      bytes.push(0);
    }
    bytes.push(0x3B);
    return new Uint8Array(bytes);
  }
  global.SUPERMEGA_LINE_FIELDS_GIF = Object.freeze({ quantize, encode, PALETTE });
})(typeof window !== "undefined" ? window : globalThis);
