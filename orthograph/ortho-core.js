/*
 * orthograph — orthographic projection instrument
 * Engine: flat vector art in, real 3D orthographic solid out, clean vectors back.
 *
 * Classic script. No modules, no dependencies, no build step.
 * Runs identically in the browser and (for the unit test) in Node via a bare eval.
 *
 * Study of Ortho by @brdrck (ortho.brdrck.me) — the projection and the five stroke
 * roles are reverse-engineered from measured output geometry, then re-implemented.
 * See NOTES.md for the teardown.
 */
(function (global) {
	"use strict";

	// ────────────────────────────────────────────────────────────────────────
	// 1. Path parsing and flattening
	//
	// We parse `d` ourselves rather than sampling getPointAtLength, because
	// corners must survive exactly — arc-length sampling rounds them off, and
	// the whole point of this tool is that the output stays crisp editable
	// vector art.
	// ────────────────────────────────────────────────────────────────────────

	const CMD = /([MmLlHhVvCcSsQqTtAaZz])|(-?\d*\.?\d+(?:[eE][-+]?\d+)?)/g;

	function tokenize(d) {
		const out = [];
		let m;
		CMD.lastIndex = 0;
		while ((m = CMD.exec(d))) out.push(m[1] || parseFloat(m[2]));
		return out;
	}

	// Adaptive cubic flattening: subdivide until the control points are within
	// `tol` of the chord. Keeps straight-ish curves cheap and tight curves smooth.
	function flattenCubic(pts, p0, p1, p2, p3, tol, depth) {
		if (depth > 18) { pts.push(p3); return; }
		const dx = p3[0] - p0[0], dy = p3[1] - p0[1];
		const d1 = Math.abs((p1[0] - p3[0]) * dy - (p1[1] - p3[1]) * dx);
		const d2 = Math.abs((p2[0] - p3[0]) * dy - (p2[1] - p3[1]) * dx);
		const dd = d1 + d2;
		if (dd * dd <= tol * (dx * dx + dy * dy)) { pts.push(p3); return; }
		const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
		const p01 = mid(p0, p1), p12 = mid(p1, p2), p23 = mid(p2, p3);
		const p012 = mid(p01, p12), p123 = mid(p12, p23);
		const pm = mid(p012, p123);
		flattenCubic(pts, p0, p01, p012, pm, tol, depth + 1);
		flattenCubic(pts, pm, p123, p23, p3, tol, depth + 1);
	}

	// Endpoint-parameterised arc → cubic segments (SVG implementation notes F.6).
	function arcToCubics(x1, y1, rx, ry, phi, largeArc, sweep, x2, y2) {
		if (rx === 0 || ry === 0) return [[[x2, y2], [x2, y2], [x2, y2]]];
		rx = Math.abs(rx); ry = Math.abs(ry);
		const rad = (phi * Math.PI) / 180;
		const cos = Math.cos(rad), sin = Math.sin(rad);
		const dx2 = (x1 - x2) / 2, dy2 = (y1 - y2) / 2;
		const x1p = cos * dx2 + sin * dy2;
		const y1p = -sin * dx2 + cos * dy2;
		let lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
		if (lambda > 1) { const s = Math.sqrt(lambda); rx *= s; ry *= s; }
		const sign = largeArc === sweep ? -1 : 1;
		let num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
		const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
		if (num < 0) num = 0;
		const co = sign * Math.sqrt(num / den);
		const cxp = (co * rx * y1p) / ry;
		const cyp = (-co * ry * x1p) / rx;
		const cx = cos * cxp - sin * cyp + (x1 + x2) / 2;
		const cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
		const ang = (ux, uy, vx, vy) => {
			const d = Math.sqrt((ux * ux + uy * uy) * (vx * vx + vy * vy));
			let c = (ux * vx + uy * vy) / d;
			c = Math.min(1, Math.max(-1, c));
			return (ux * vy - uy * vx < 0 ? -1 : 1) * Math.acos(c);
		};
		const theta1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
		let dtheta = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
		if (!sweep && dtheta > 0) dtheta -= 2 * Math.PI;
		if (sweep && dtheta < 0) dtheta += 2 * Math.PI;
		const segs = Math.ceil(Math.abs(dtheta / (Math.PI / 2)));
		const delta = dtheta / segs;
		const t = ((4 / 3) * Math.tan(delta / 4));
		const out = [];
		let th = theta1;
		for (let i = 0; i < segs; i++) {
			const cos1 = Math.cos(th), sin1 = Math.sin(th);
			const th2 = th + delta;
			const cos2 = Math.cos(th2), sin2 = Math.sin(th2);
			const e = (c, s) => [cos * rx * c - sin * ry * s + cx, sin * rx * c + cos * ry * s + cy];
			const ep1 = e(cos1, sin1), ep2 = e(cos2, sin2);
			const d1 = [cos * rx * -sin1 - sin * ry * cos1, sin * rx * -sin1 + cos * ry * cos1];
			const d2 = [cos * rx * -sin2 - sin * ry * cos2, sin * rx * -sin2 + cos * ry * cos2];
			out.push([
				[ep1[0] + t * d1[0], ep1[1] + t * d1[1]],
				[ep2[0] - t * d2[0], ep2[1] - t * d2[1]],
				ep2,
			]);
			th = th2;
		}
		return out;
	}

	/**
	 * Parse an SVG path `d` into flattened subpaths.
	 * @returns {Array<{points: number[][], closed: boolean}>}
	 */
	function parsePath(d, tol) {
		tol = tol == null ? 0.04 : tol;
		const t = tokenize(d);
		const subs = [];
		let cur = null;
		let x = 0, y = 0, sx = 0, sy = 0;
		let px = 0, py = 0;      // previous cubic control reflection point
		let qx = 0, qy = 0;      // previous quadratic control
		let cmd = null, prev = null;
		let i = 0;
		const push = (nx, ny) => { cur && cur.points.push([nx, ny]); x = nx; y = ny; };
		const open = () => { cur = { points: [[x, y]], closed: false }; subs.push(cur); };

		while (i < t.length) {
			if (typeof t[i] === "string") { cmd = t[i]; i++; if (cmd === "Z" || cmd === "z") { if (cur) { cur.closed = true; x = sx; y = sy; } prev = cmd; cur = null; continue; } }
			if (cmd == null) break;
			const rel = cmd === cmd.toLowerCase();
			const C = cmd.toUpperCase();
			const n = (k) => t[i + k];
			if (C === "M") {
				const nx = rel ? x + n(0) : n(0), ny = rel ? y + n(1) : n(1);
				i += 2; x = nx; y = ny; sx = nx; sy = ny;
				open();
				cmd = rel ? "l" : "L";
			} else if (C === "L") {
				const nx = rel ? x + n(0) : n(0), ny = rel ? y + n(1) : n(1);
				i += 2; if (!cur) open(); push(nx, ny);
			} else if (C === "H") {
				const nx = rel ? x + n(0) : n(0); i += 1; if (!cur) open(); push(nx, y);
			} else if (C === "V") {
				const ny = rel ? y + n(0) : n(0); i += 1; if (!cur) open(); push(x, ny);
			} else if (C === "C" || C === "S") {
				let c1x, c1y, c2x, c2y, ex, ey;
				if (C === "C") {
					c1x = rel ? x + n(0) : n(0); c1y = rel ? y + n(1) : n(1);
					c2x = rel ? x + n(2) : n(2); c2y = rel ? y + n(3) : n(3);
					ex = rel ? x + n(4) : n(4); ey = rel ? y + n(5) : n(5);
					i += 6;
				} else {
					const sm = prev && "CcSs".indexOf(prev) >= 0;
					c1x = sm ? 2 * x - px : x; c1y = sm ? 2 * y - py : y;
					c2x = rel ? x + n(0) : n(0); c2y = rel ? y + n(1) : n(1);
					ex = rel ? x + n(2) : n(2); ey = rel ? y + n(3) : n(3);
					i += 4;
				}
				if (!cur) open();
				flattenCubic(cur.points, [x, y], [c1x, c1y], [c2x, c2y], [ex, ey], tol, 0);
				px = c2x; py = c2y; x = ex; y = ey;
			} else if (C === "Q" || C === "T") {
				let cx1, cy1, ex, ey;
				if (C === "Q") {
					cx1 = rel ? x + n(0) : n(0); cy1 = rel ? y + n(1) : n(1);
					ex = rel ? x + n(2) : n(2); ey = rel ? y + n(3) : n(3);
					i += 4;
				} else {
					const sm = prev && "QqTt".indexOf(prev) >= 0;
					cx1 = sm ? 2 * x - qx : x; cy1 = sm ? 2 * y - qy : y;
					ex = rel ? x + n(0) : n(0); ey = rel ? y + n(1) : n(1);
					i += 2;
				}
				// quadratic → cubic
				const c1x = x + (2 / 3) * (cx1 - x), c1y = y + (2 / 3) * (cy1 - y);
				const c2x = ex + (2 / 3) * (cx1 - ex), c2y = ey + (2 / 3) * (cy1 - ey);
				if (!cur) open();
				flattenCubic(cur.points, [x, y], [c1x, c1y], [c2x, c2y], [ex, ey], tol, 0);
				qx = cx1; qy = cy1; px = c2x; py = c2y; x = ex; y = ey;
			} else if (C === "A") {
				const rx = n(0), ry = n(1), rot = n(2), la = n(3), sw = n(4);
				const ex = rel ? x + n(5) : n(5), ey = rel ? y + n(6) : n(6);
				i += 7;
				if (!cur) open();
				const cubics = arcToCubics(x, y, rx, ry, rot, la, sw, ex, ey);
				let cxp = x, cyp = y;
				for (const c of cubics) {
					flattenCubic(cur.points, [cxp, cyp], c[0], c[1], c[2], tol, 0);
					cxp = c[2][0]; cyp = c[2][1];
				}
				x = ex; y = ey;
			} else { i++; continue; }
			prev = cmd;
		}
		// drop degenerate subpaths and duplicate trailing points
		return subs
			.map((s) => {
				const p = [];
				for (const q of s.points) {
					const l = p[p.length - 1];
					if (!l || Math.abs(l[0] - q[0]) > 1e-9 || Math.abs(l[1] - q[1]) > 1e-9) p.push(q);
				}
				if (s.closed && p.length > 1) {
					const a = p[0], b = p[p.length - 1];
					if (Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9) p.pop();
				}
				return { points: p, closed: s.closed };
			})
			.filter((s) => s.points.length >= 2);
	}

	// ────────────────────────────────────────────────────────────────────────
	// 2. The camera
	//
	// A real orthographic projection of a real 3D rotation. The isometric
	// camera is Rx(35.264°) · Ry(45°); 35.264° = atan(1/√2). We keep all three
	// rows: rows 0 and 1 are the screen axes, row 2 is the discarded view axis,
	// which we keep as the depth key for sorting.
	// ────────────────────────────────────────────────────────────────────────

	const ISO_ELEV = Math.atan(1 / Math.SQRT2);   // 35.264° = atan(1/√2)
	const ISO_AZIM = Math.PI / 4;                 // 45°

	// The camera is written out explicitly rather than composed from two
	// rotations. Composing forces a choice of handedness at every step and it is
	// easy to end up mirrored; these are the exact rows solved for from the
	// reference tool's exported geometry, and they are provably orthonormal
	// (each row is unit length, all three pairs are orthogonal — see test §2).
	//
	//   source +X → screen (cos −30°, sin −30°) · √(2/3)
	//   source +Y → screen (0, 1)               · √(2/3)
	//   source +Z → screen (cos  30°, sin  30°) · √(2/3)   (+Z faces the viewer)
	//
	// Row 2 is the discarded view axis, kept as the depth key: larger = nearer.
	const R2 = Math.SQRT2, R3 = Math.sqrt(3), R6 = Math.sqrt(6);
	const ISO_CAMERA = [
		[1 / R2, 0, 1 / R2],
		[-1 / R6, 2 / R6, 1 / R6],
		[-1 / R3, -1 / R3, 1 / R3],
	];

	function matMul(a, b) {
		const o = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
		for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
			o[r][c] = a[r][0] * b[0][c] + a[r][1] * b[1][c] + a[r][2] * b[2][c];
		}
		return o;
	}
	// Signed so that on screen a positive angle always tips the shape toward the
	// viewer. rotX and rotY look opposite-handed written out only because SVG's
	// +Y points down; in screen terms they agree, and they match the reference
	// tool exactly, so faithful side-by-side comparisons line up.
	const rotX = (a) => [[1, 0, 0], [0, Math.cos(a), Math.sin(a)], [0, -Math.sin(a), Math.cos(a)]];
	const rotY = (a) => [[Math.cos(a), 0, -Math.sin(a)], [0, 1, 0], [Math.sin(a), 0, Math.cos(a)]];
	const rotZ = (a) => [[Math.cos(a), -Math.sin(a), 0], [Math.sin(a), Math.cos(a), 0], [0, 0, 1]];
	const DEG = Math.PI / 180;

	/**
	 * Build the combined camera·model matrix.
	 * Screen x = row0·p, screen y = row1·p (Y already points down, as in SVG),
	 * depth = row2·p with larger depth meaning nearer to the viewer.
	 */
	function buildMatrix(rx, ry, rz) {
		const model = matMul(matMul(rotZ(rz * DEG), rotY(ry * DEG)), rotX(rx * DEG));
		return matMul(ISO_CAMERA, model);
	}

	function apply(m, p) {
		return [
			m[0][0] * p[0] + m[0][1] * p[1] + m[0][2] * p[2],
			m[1][0] * p[0] + m[1][1] * p[1] + m[1][2] * p[2],
			m[2][0] * p[0] + m[2][1] * p[1] + m[2][2] * p[2],
		];
	}

	// ────────────────────────────────────────────────────────────────────────
	// 3. Building the solid
	//
	// Five named roles, taken from the teardown — this is a drafting vocabulary,
	// not a 3D-engine one:
	//   front     the near cap
	//   back      the far cap
	//   volume    the outer silhouette of the whole solid
	//   connector the corner edges joining near cap to far cap
	//   thickness hatch lines running along the extrusion
	// ────────────────────────────────────────────────────────────────────────

	const DEFAULTS = {
		rotateX: 0,
		rotateY: 0,
		rotateZ: 0,
		thickness: 16,
		resolution: 0.04,   // flattening tolerance; lower = smoother + bigger output
		hatch: 0.5,         // hatch spacing as a fraction of projected depth
		corner: 28,         // degrees of turn that counts as a corner (connector edge)
		scale: 1,
		light: 135,         // light direction in screen degrees
		shading: 0.35,      // 0 = flat walls (reference behaviour), 1 = fully modelled
	};

	// ── colour helpers ──────────────────────────────────────────────────────
	// Hex in, hex out, alpha preserved. Needed because shading has to darken and
	// lighten the wall fill per face, and the export must bake the same values
	// the canvas drew.

	function parseHex(hex) {
		if (typeof hex !== "string") return null;
		let h = hex.trim().replace(/^#/, "");
		if (h.length === 3 || h.length === 4) h = h.split("").map((c) => c + c).join("");
		if (h.length !== 6 && h.length !== 8) return null;
		const n = parseInt(h, 16);
		if (!Number.isFinite(n)) return null;
		return h.length === 6
			? { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 255 }
			: { r: (n >>> 24) & 255, g: (n >> 16) & 255, b: (n >> 8) & 255, a: n & 255 };
	}

	const clamp255 = (v) => Math.max(0, Math.min(255, Math.round(v)));
	const hex2 = (v) => clamp255(v).toString(16).padStart(2, "0");

	function toHex(c) {
		const base = `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}`;
		return c.a >= 255 ? base : base + hex2(c.a);
	}

	/** Mix toward white (t>0) or black (t<0). Alpha untouched. */
	function shadeHex(hex, t) {
		const c = parseHex(hex);
		if (!c || !t) return hex;
		const target = t > 0 ? 255 : 0;
		const k = Math.min(1, Math.abs(t));
		return toHex({ r: c.r + (target - c.r) * k, g: c.g + (target - c.g) * k, b: c.b + (target - c.b) * k, a: c.a });
	}

	function withAlpha(hex, alpha) {
		const c = parseHex(hex);
		if (!c) return hex;
		return toHex({ ...c, a: Math.round(Math.max(0, Math.min(1, alpha)) * 255) });
	}

	const isTransparent = (hex) => {
		if (!hex || hex === "none" || hex === "transparent") return true;
		const c = parseHex(hex);
		return !c || c.a === 0;
	};

	/**
	 * @param {Array<{points:number[][],closed:boolean}>} subpaths  source outline(s)
	 * @param {object} opts see DEFAULTS
	 */
	function buildSolid(subpaths, opts) {
		const o = Object.assign({}, DEFAULTS, opts || {});
		const m = buildMatrix(o.rotateX, o.rotateY, o.rotateZ);
		const hd = o.thickness / 2;   // extrude symmetrically about z=0 so rotation orbits the middle

		// centre the artwork on its own bounding box so rotation feels right
		let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
		for (const s of subpaths) for (const p of s.points) {
			if (p[0] < minX) minX = p[0];
			if (p[0] > maxX) maxX = p[0];
			if (p[1] < minY) minY = p[1];
			if (p[1] > maxY) maxY = p[1];
		}
		if (!isFinite(minX)) return emptySolid();
		const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;

		const S = o.scale;
		const pr = (x, y, z) => {
			const v = apply(m, [(x - cx) * 1, (y - cy) * 1, z]);
			return [v[0] * S, v[1] * S, v[2]];
		};

		const rings = [];
		for (const s of subpaths) {
			const front = [], back = [];
			for (const p of s.points) {
				front.push(pr(p[0], p[1], +hd));
				back.push(pr(p[0], p[1], -hd));
			}
			rings.push({ front, back, closed: s.closed, src: s.points });
		}

		// ---- side walls, one quad per edge, depth-sorted per wall (not per shape)
		//
		// The projected points are [x, y, depth] in CAMERA space — row 2 of the
		// matrix is kept, not discarded — so each wall's true 3D normal is just a
		// cross product of two of its edges. That is what makes directional
		// shading possible at all; the reference tool paints every wall one flat
		// colour and has no normals to work with.
		const lightRad = (o.light * Math.PI) / 180;
		const L = normalize3([Math.cos(lightRad), Math.sin(lightRad), 0.75]);
		const walls = [];
		for (const r of rings) {
			const n = r.front.length;
			const last = r.closed ? n : n - 1;
			for (let i = 0; i < last; i++) {
				const j = (i + 1) % n;
				const quad = [r.front[i], r.front[j], r.back[j], r.back[i]];
				const depth = (quad[0][2] + quad[1][2] + quad[2][2] + quad[3][2]) / 4;
				const nrm = normalize3(cross3(sub3(quad[1], quad[0]), sub3(quad[3], quad[0])));
				// Lambert-ish half-lit term, so a wall turned away is shaded rather
				// than black. 0 = away from the light, 1 = square into it.
				const lum = 0.5 + 0.5 * (nrm[0] * L[0] + nrm[1] * L[1] + nrm[2] * L[2]);
				walls.push({ quad: quad.map(xy), depth, lum: Math.max(0, Math.min(1, lum)) });
			}
		}
		walls.sort((a, b) => a.depth - b.depth);   // far first — painter's algorithm

		// ---- connectors: vertical edges at genuine corners only
		const connectors = [];
		for (const r of rings) {
			const n = r.src.length;
			for (let i = 0; i < n; i++) {
				if (!r.closed && (i === 0 || i === n - 1)) { connectors.push([xy(r.front[i]), xy(r.back[i])]); continue; }
				const a = r.src[(i - 1 + n) % n], b = r.src[i], c = r.src[(i + 1) % n];
				const t1 = Math.atan2(b[1] - a[1], b[0] - a[0]);
				const t2 = Math.atan2(c[1] - b[1], c[0] - b[0]);
				let turn = Math.abs(((t2 - t1) * 180) / Math.PI);
				if (turn > 180) turn = 360 - turn;
				if (turn >= o.corner) connectors.push([xy(r.front[i]), xy(r.back[i])]);
			}
		}

		// ---- hatch: spacing proportional to projected depth, so the texture
		//      reads the same at any scale (Ortho's is fixed and smears)
		const hatch = [];
		const depthPx = dist(xy(pr(minX, minY, +hd)), xy(pr(minX, minY, -hd)));
		const step = Math.max(4, depthPx * o.hatch);
		// hatch: 0 means off. Without this guard the clamp below would floor the
		// spacing at 4px and produce the densest possible hatch instead of none.
		for (const r of (o.hatch > 0 && depthPx > 0.5 ? rings : [])) {
			const n = r.front.length;
			const last = r.closed ? n : n - 1;
			let acc = 0;
			for (let i = 0; i < last; i++) {
				const j = (i + 1) % n;
				const a = xy(r.front[i]), b = xy(r.front[j]);
				const seg = dist(a, b);
				if (seg < 1e-9) continue;
				const ab = xy(r.back[i]), bb = xy(r.back[j]);
				let t = step - acc;
				while (t < seg) {
					const u = t / seg;
					hatch.push([
						[a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u],
						[ab[0] + (bb[0] - ab[0]) * u, ab[1] + (bb[1] - ab[1]) * u],
					]);
					t += step;
				}
				acc = (acc + seg) % step;
			}
		}

		// ---- silhouette per ring: split the outline at the two vertices where
		//      the edge direction crosses the projected extrusion direction,
		//      then walk front on one side and back on the other.
		const E = sub(xy(pr(minX, minY, +hd)), xy(pr(minX, minY, -hd)));
		// Only OUTER contours get a volume outline. A hole's swept boundary is a
		// real surface, but stroking it at volume weight draws arcs straight across
		// the face and reads as a rendering fault. The hole still reads from the
		// cap stroke, which is what a draughtsman would draw anyway.
		const holes = markHoles(rings.map((r) => r.front.map(xy)));
		const silhouettes = rings
			.map((r, i) => (holes[i] ? null : silhouette(r, E)))
			.filter(Boolean);

		// How square-on the artwork plane is to the camera, 0..1.
		//
		// This is the determinant of the matrix restricted to the source XY plane.
		// At 0 the plane is exactly edge-on and the whole cap collapses to a line —
		// a real, correct, and deeply confusing state: the tool looks broken when it
		// is simply showing you a sheet of paper from the side. An isometric camera
		// reaches it at rotateX 45°, which is well inside the range people drag
		// through. The reference tool gives no warning here; we surface it.
		const planarity = Math.abs(m[0][0] * m[1][1] - m[0][1] * m[1][0]);

		return {
			front: rings.map((r) => r.front.map(xy)),
			back: rings.map((r) => r.back.map(xy)),
			walls,
			connectors,
			hatch,
			silhouettes,
			closed: rings.map((r) => r.closed),
			bounds: boundsOf(rings),
			matrix: m,
			depthPx,
			planarity,
		};
	}

	function emptySolid() {
		return { front: [], back: [], walls: [], connectors: [], hatch: [], silhouettes: [], closed: [], bounds: null, matrix: null, depthPx: 0, planarity: 0 };
	}

	const xy = (p) => [p[0], p[1]];
	const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
	const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
	const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
	const normalize3 = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
	const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
	const cross2 = (a, b) => a[0] * b[1] - a[1] * b[0];

	// Even-odd point-in-polygon. A contour counts as a hole when a point on it
	// falls inside an odd number of the other contours.
	function pointInPolygon(p, poly) {
		let inside = false;
		for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
			const a = poly[i], b = poly[j];
			if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1] || 1e-12) + a[0]) inside = !inside;
		}
		return inside;
	}

	function markHoles(polys) {
		return polys.map((poly, i) => {
			if (!poly.length) return false;
			let depth = 0;
			for (let j = 0; j < polys.length; j++) {
				if (j === i || polys[j].length < 3) continue;
				if (pointInPolygon(poly[0], polys[j])) depth++;
			}
			return depth % 2 === 1;
		});
	}

	function silhouette(r, E) {
		const n = r.front.length;
		if (!r.closed || n < 3) return null;
		const f = r.front.map(xy), b = r.back.map(xy);
		const sgn = [];
		for (let i = 0; i < n; i++) {
			const e = sub(f[(i + 1) % n], f[i]);
			sgn.push(cross2(E, e) >= 0 ? 1 : -1);
		}
		const flips = [];
		for (let i = 0; i < n; i++) if (sgn[i] !== sgn[(i + 1) % n]) flips.push((i + 1) % n);
		if (flips.length !== 2) return null;   // concave/complex — skip rather than draw a lie
		const [a1, a2] = flips;
		const arc = (from, to, arr) => {
			const out = [];
			let i = from;
			for (let k = 0; k <= n; k++) { out.push(arr[i]); if (i === to) break; i = (i + 1) % n; }
			return out;
		};
		const useFrontFirst = sgn[a1] === 1;
		const first = arc(a1, a2, useFrontFirst ? f : b);
		const second = arc(a2, a1, useFrontFirst ? b : f);
		return first.concat(second);
	}

	function boundsOf(rings) {
		let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
		for (const r of rings) for (const arr of [r.front, r.back]) for (const p of arr) {
			if (p[0] < minX) minX = p[0];
			if (p[0] > maxX) maxX = p[0];
			if (p[1] < minY) minY = p[1];
			if (p[1] > maxY) maxY = p[1];
		}
		return isFinite(minX) ? { minX, minY, maxX, maxY } : null;
	}

	// ────────────────────────────────────────────────────────────────────────
	// 4. Styles — the five roles as pure colour data
	// ────────────────────────────────────────────────────────────────────────

	// Every preset is pure data over the same five roles. `fill: "none"` is a
	// legal, meaningful value — it is how the Void look works.
	//
	// Roles carrying BOTH a fill and a stroke: front, back, volume (volume's fill
	// is the side-wall body). Roles that are pure line: connector, thickness.
	const ROLES = ["front", "back", "volume", "connector", "thickness"];
	const FILL_ROLES = ["front", "back", "volume"];

	const PRESETS = {
		drafting: {
			label: "Drafting",
			background: "#08080a",
			front: { fill: "#f2f2f0e6", stroke: "#ffffff", width: 1.5, dash: "" },
			back: { fill: "#0d0d10cc", stroke: "#ffffff66", width: 1, dash: "" },
			volume: { fill: "#5c5c63", stroke: "#ffffff", width: 2, dash: "" },
			connector: { stroke: "#ffffff40", width: 1, dash: "" },
			thickness: { stroke: "#ffffff33", width: 1, dash: "5 5" },
		},
		signal: {
			label: "Signal",
			background: "#0a0a0a",
			front: { fill: "#F61515", stroke: "#ffffff", width: 1.5, dash: "" },
			back: { fill: "#3d0505cc", stroke: "#F6151566", width: 1, dash: "" },
			volume: { fill: "#8f0d0d", stroke: "#ffffff", width: 2, dash: "" },
			connector: { stroke: "#ffffff59", width: 1, dash: "" },
			thickness: { stroke: "#ffffff26", width: 1, dash: "4 4" },
		},
		blueprint: {
			label: "Blueprint",
			background: "#0d1b3e",
			front: { fill: "#12295ce6", stroke: "#8fb6ff", width: 1.25, dash: "" },
			back: { fill: "#0a1531cc", stroke: "#8fb6ff59", width: 1, dash: "" },
			volume: { fill: "#16336f", stroke: "#dfeaff", width: 1.75, dash: "" },
			connector: { stroke: "#8fb6ff80", width: 1, dash: "" },
			thickness: { stroke: "#8fb6ff4d", width: 1, dash: "3 3" },
		},
		paper: {
			label: "Paper",
			background: "#f4f1ea",
			front: { fill: "#ffffff", stroke: "#1a1a1a", width: 1.5, dash: "" },
			back: { fill: "#d9d4c7cc", stroke: "#1a1a1a66", width: 1, dash: "" },
			volume: { fill: "#cfc9ba", stroke: "#1a1a1a", width: 2, dash: "" },
			connector: { stroke: "#1a1a1a4d", width: 1, dash: "" },
			thickness: { stroke: "#1a1a1a2b", width: 1, dash: "5 5" },
		},
		void: {
			label: "Void",
			background: "#000000",
			front: { fill: "none", stroke: "#ffffff", width: 1.25, dash: "" },
			back: { fill: "none", stroke: "#ffffff40", width: 1, dash: "" },
			volume: { fill: "none", stroke: "#ffffff", width: 1.75, dash: "" },
			connector: { stroke: "#ffffff59", width: 1, dash: "" },
			thickness: { stroke: "#ffffff26", width: 1, dash: "2 6" },
		},
		cyanotype: {
			label: "Cyanotype",
			background: "#120407",
			front: { fill: "#ff4d6dcc", stroke: "#ff4d6d", width: 1.5, dash: "" },
			back: { fill: "#120407cc", stroke: "#00c2ff", width: 1.5, dash: "" },
			volume: { fill: "#7a1f36", stroke: "#00c2ff", width: 2, dash: "" },
			connector: { stroke: "#00c2ff99", width: 1, dash: "" },
			thickness: { stroke: "#00c2ff40", width: 1, dash: "4 4" },
		},
	};

	/** Flatten a style object into the adapter's flat config keys. */
	function styleToFlat(style) {
		const out = { background: style.background };
		for (const role of ROLES) {
			out[role + "Stroke"] = style[role].stroke;
			out[role + "Width"] = style[role].width;
			out[role + "Dash"] = style[role].dash || "";
			if (FILL_ROLES.includes(role)) out[role + "Fill"] = style[role].fill;
		}
		return out;
	}

	/** Rebuild a style object from flat config keys. */
	function flatToStyle(cfg) {
		const style = { background: cfg.background };
		for (const role of ROLES) {
			style[role] = {
				stroke: cfg[role + "Stroke"],
				width: cfg[role + "Width"],
				dash: cfg[role + "Dash"] || "",
			};
			if (FILL_ROLES.includes(role)) style[role].fill = cfg[role + "Fill"];
		}
		return style;
	}

	// ────────────────────────────────────────────────────────────────────────
	// 5. Draw + export. Same draw order in both, so the PNG, the canvas and
	//    the SVG cannot drift apart.
	//    back cap → walls (far→near) → hatch → connectors → front cap → volume
	// ────────────────────────────────────────────────────────────────────────

	// The wall fill for a given luminance. Shading 0 reproduces the reference
	// tool's flat walls exactly; higher values model the light.
	function wallFill(style, lum, shading) {
		const base = style.volume.fill;
		if (!shading || isTransparent(base)) return base;
		return shadeHex(base, (lum - 0.5) * 2 * shading);
	}

	const dashArray = (d) => (d ? d.split(/[\s,]+/).filter(Boolean).map(Number) : []);

	function drawCanvas(ctx, solid, style, offset, opts) {
		opts = opts || {};
		const shading = opts.shading == null ? 0 : opts.shading;
		const ox = offset ? offset[0] : 0, oy = offset ? offset[1] : 0;
		const trace = (rings) => {
			ctx.beginPath();
			for (const ring of rings) {
				ring.forEach((p, i) => (i ? ctx.lineTo(p[0] + ox, p[1] + oy) : ctx.moveTo(p[0] + ox, p[1] + oy)));
				ctx.closePath();
			}
		};
		const strokeWith = (role) => {
			if (isTransparent(role.stroke) || !role.width) return;
			ctx.strokeStyle = role.stroke;
			ctx.lineWidth = role.width;
			ctx.setLineDash(dashArray(role.dash));
			ctx.stroke();
			ctx.setLineDash([]);
		};
		const fillWith = (colour, rule) => {
			if (isTransparent(colour)) return;
			ctx.fillStyle = colour;
			ctx.fill(rule);
		};
		ctx.lineJoin = "round";
		ctx.lineCap = "round";

		// back caps (evenodd so holes survive)
		if (solid.back.length) {
			trace(solid.back);
			fillWith(style.back.fill, "evenodd");
			strokeWith(style.back);
		}

		// side walls, far → near, each shaded by its own normal
		for (const w of solid.walls) {
			trace([w.quad]);
			fillWith(wallFill(style, w.lum, shading));
		}

		// hatch along the extrusion
		if (solid.hatch.length && !isTransparent(style.thickness.stroke)) {
			ctx.strokeStyle = style.thickness.stroke;
			ctx.lineWidth = style.thickness.width;
			ctx.setLineDash(dashArray(style.thickness.dash));
			ctx.beginPath();
			for (const h of solid.hatch) { ctx.moveTo(h[0][0] + ox, h[0][1] + oy); ctx.lineTo(h[1][0] + ox, h[1][1] + oy); }
			ctx.stroke();
			ctx.setLineDash([]);
		}

		// corner connectors
		if (solid.connectors.length && !isTransparent(style.connector.stroke)) {
			ctx.strokeStyle = style.connector.stroke;
			ctx.lineWidth = style.connector.width;
			ctx.setLineDash(dashArray(style.connector.dash));
			ctx.beginPath();
			for (const c of solid.connectors) { ctx.moveTo(c[0][0] + ox, c[0][1] + oy); ctx.lineTo(c[1][0] + ox, c[1][1] + oy); }
			ctx.stroke();
			ctx.setLineDash([]);
		}

		// front caps
		if (solid.front.length) {
			trace(solid.front);
			fillWith(style.front.fill, "evenodd");
			strokeWith(style.front);
		}

		// volume silhouette
		for (const sil of solid.silhouettes) { trace([sil]); strokeWith(style.volume); }
	}

	const f = (n) => (Math.round(n * 100) / 100).toString();
	const ringD = (pts) => "M" + pts.map((p) => `${f(p[0])} ${f(p[1])}`).join("L") + "Z";
	const segD = (segs) => segs.map((s) => `M${f(s[0][0])} ${f(s[0][1])}L${f(s[1][0])} ${f(s[1][1])}`).join("");

	function toSVG(solid, style, opts) {
		opts = opts || {};
		const shading = opts.shading == null ? 0 : opts.shading;
		const pad = opts.padding == null ? 24 : opts.padding;
		const b = solid.bounds;
		if (!b) return `<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0"></svg>`;
		const x = b.minX - pad, y = b.minY - pad;
		const w = b.maxX - b.minX + pad * 2, h = b.maxY - b.minY + pad * 2;
		const P = [];
		const sw = (r) => `stroke="${r.stroke}" stroke-width="${r.width}"${r.dash ? ` stroke-dasharray="${r.dash}"` : ""} vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"`;
		const strokable = (r) => !isTransparent(r.stroke) && r.width > 0;

		if (opts.background !== false && !isTransparent(style.background)) {
			P.push(`<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" fill="${style.background}"/>`);
		}

		const backD = solid.back.map(ringD).join("");
		if (backD && (!isTransparent(style.back.fill) || strokable(style.back))) {
			P.push(`<path d="${backD}" fill="${isTransparent(style.back.fill) ? "none" : style.back.fill}" fill-rule="evenodd"${strokable(style.back) ? " " + sw(style.back) : ""}/>`);
		}

		// One path per wall, painted far → near, each carrying its own shaded fill.
		if (!isTransparent(style.volume.fill)) {
			for (const wl of solid.walls) P.push(`<path d="${ringD(wl.quad)}" fill="${wallFill(style, wl.lum, shading)}"/>`);
		}

		if (solid.hatch.length && strokable(style.thickness)) P.push(`<path d="${segD(solid.hatch)}" fill="none" ${sw(style.thickness)}/>`);
		if (solid.connectors.length && strokable(style.connector)) P.push(`<path d="${segD(solid.connectors)}" fill="none" ${sw(style.connector)}/>`);

		const frontD = solid.front.map(ringD).join("");
		if (frontD && (!isTransparent(style.front.fill) || strokable(style.front))) {
			P.push(`<path d="${frontD}" fill="${isTransparent(style.front.fill) ? "none" : style.front.fill}" fill-rule="evenodd"${strokable(style.front) ? " " + sw(style.front) : ""}/>`);
		}

		if (strokable(style.volume)) {
			for (const sil of solid.silhouettes) P.push(`<path d="${ringD(sil)}" fill="none" ${sw(style.volume)}/>`);
		}

		return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f(x)} ${f(y)} ${f(w)} ${f(h)}" width="${f(w)}" height="${f(h)}">${P.join("")}</svg>`;
	}



	// ────────────────────────────────────────────────────────────────────────
	// 6. SVG document → subpaths. Handles the shapes designers actually paste.
	// ────────────────────────────────────────────────────────────────────────

	function shapeToPath(el) {
		const a = (n, d) => { const v = parseFloat(el.getAttribute(n)); return isFinite(v) ? v : d; };
		switch (el.tagName.toLowerCase()) {
			case "path": return el.getAttribute("d") || "";
			case "rect": {
				const x = a("x", 0), y = a("y", 0), w = a("width", 0), h = a("height", 0);
				let rx = a("rx", NaN), ry = a("ry", NaN);
				if (!isFinite(rx) && !isFinite(ry)) return `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
				rx = isFinite(rx) ? rx : ry; ry = isFinite(ry) ? ry : rx;
				rx = Math.min(rx, w / 2); ry = Math.min(ry, h / 2);
				return `M${x + rx} ${y}H${x + w - rx}A${rx} ${ry} 0 0 1 ${x + w} ${y + ry}V${y + h - ry}A${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h}H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + h - ry}V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`;
			}
			case "circle": { const cx = a("cx", 0), cy = a("cy", 0), r = a("r", 0); return `M${cx - r} ${cy}A${r} ${r} 0 1 0 ${cx + r} ${cy}A${r} ${r} 0 1 0 ${cx - r} ${cy}Z`; }
			case "ellipse": { const cx = a("cx", 0), cy = a("cy", 0), rx = a("rx", 0), ry = a("ry", 0); return `M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`; }
			case "line": return `M${a("x1", 0)} ${a("y1", 0)}L${a("x2", 0)} ${a("y2", 0)}`;
			case "polygon": case "polyline": {
				const pts = (el.getAttribute("points") || "").trim().split(/[\s,]+/).map(Number);
				if (pts.length < 4) return "";
				let d = `M${pts[0]} ${pts[1]}`;
				for (let i = 2; i + 1 < pts.length; i += 2) d += `L${pts[i]} ${pts[i + 1]}`;
				return d + (el.tagName.toLowerCase() === "polygon" ? "Z" : "");
			}
			default: return "";
		}
	}

	/**
	 * Parse a whole SVG document string into subpaths, honouring transforms.
	 *
	 * Default: one flat list, which is what a drafting projection wants — it
	 * paints every outline with the same style anyway.
	 *
	 * `{ split: true }`: one entry per shape element,
	 * `[{ tag, id, fill, subpaths }]`, in document order. A consumer that
	 * colours or extrudes shapes separately (solid-mark's plate and letters)
	 * needs the split; re-deriving it from the flat list is impossible once the
	 * element boundaries are gone.
	 */
	function parseSVGDocument(text, tol, options) {
		if (typeof DOMParser === "undefined") throw new Error("parseSVGDocument needs a DOM");
		const split = !!(options && options.split);
		const doc = new DOMParser().parseFromString(text, "image/svg+xml");
		const root = doc.documentElement;
		if (!root || root.nodeName === "parsererror" || doc.querySelector("parsererror")) throw new Error("That doesn't parse as SVG.");
		const out = [];
		const walk = (el, mtx) => {
			for (const child of el.children) {
				const t = composeTransform(mtx, child.getAttribute("transform"));
				const tag = child.tagName.toLowerCase();
				if (tag === "g" || tag === "svg") { walk(child, t); continue; }
				const d = shapeToPath(child);
				if (!d) continue;
				const subs = parsePath(d, tol)
					.map((s) => ({ points: s.points.map((p) => applyMtx(t, p)), closed: s.closed }));
				if (!subs.length) continue;
				if (split) {
					out.push({
						tag,
						id: child.getAttribute("id") || "",
						fill: child.getAttribute("fill") || "",
						subpaths: subs,
					});
				} else {
					for (const s of subs) out.push(s);
				}
			}
		};
		walk(root, [1, 0, 0, 1, 0, 0]);
		return out;
	}

	function applyMtx(m, p) { return [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]]; }
	function mulMtx(a, b) {
		return [
			a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
			a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
			a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
		];
	}
	function composeTransform(base, attr) {
		if (!attr) return base;
		let m = base;
		const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
		let g;
		while ((g = re.exec(attr))) {
			const v = g[2].trim().split(/[\s,]+/).map(Number);
			let t;
			switch (g[1]) {
				case "matrix": t = [v[0], v[1], v[2], v[3], v[4], v[5]]; break;
				case "translate": t = [1, 0, 0, 1, v[0] || 0, v[1] || 0]; break;
				case "scale": t = [v[0], 0, 0, v.length > 1 ? v[1] : v[0], 0, 0]; break;
				case "rotate": {
					const a = (v[0] || 0) * DEG, c = Math.cos(a), s = Math.sin(a);
					t = [c, s, -s, c, 0, 0];
					if (v.length >= 3) t = mulMtx(mulMtx([1, 0, 0, 1, v[1], v[2]], t), [1, 0, 0, 1, -v[1], -v[2]]);
					break;
				}
				case "skewX": t = [1, 0, Math.tan((v[0] || 0) * DEG), 1, 0, 0]; break;
				case "skewY": t = [1, Math.tan((v[0] || 0) * DEG), 0, 1, 0, 0]; break;
				default: t = [1, 0, 0, 1, 0, 0];
			}
			m = mulMtx(m, t);
		}
		return m;
	}

	// ────────────────────────────────────────────────────────────────────────
	// 7. Keyframes
	//
	// Pure functions so they can be unit-tested without a DOM. A track is a list
	// of { t, v, e } sorted by time; the easing on a key governs the segment that
	// STARTS at that key, which is the convention the reference tool uses.
	// ────────────────────────────────────────────────────────────────────────

	const EASINGS = {
		linear: (x) => x,
		easeIn: (x) => x * x * x,
		easeOut: (x) => 1 - Math.pow(1 - x, 3),
		easeInOut: (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2),
		easeInBack: (x) => 2.70158 * x * x * x - 1.70158 * x * x,
		easeOutBack: (x) => 1 + 2.70158 * Math.pow(x - 1, 3) + 1.70158 * Math.pow(x - 1, 2),
	};
	const EASING_NAMES = Object.keys(EASINGS);

	/** Channels a keyframe track may drive. */
	const CHANNELS = ["rotateX", "rotateY", "rotateZ", "zoom", "thickness"];

	/**
	 * Value of one track at time t.
	 * Before the first key it holds the first value; after the last it holds the
	 * last. A single key is a constant. Returns null for an empty track so the
	 * caller can fall back to the un-animated configuration.
	 */
	function sampleTrack(keys, t) {
		if (!keys || !keys.length) return null;
		const sorted = keys.slice().sort((a, b) => a.t - b.t);
		if (t <= sorted[0].t) return sorted[0].v;
		const last = sorted[sorted.length - 1];
		if (t >= last.t) return last.v;
		for (let i = 0; i < sorted.length - 1; i++) {
			const a = sorted[i], b = sorted[i + 1];
			if (t >= a.t && t <= b.t) {
				const span = b.t - a.t;
				if (span <= 0) return b.v;
				const ease = EASINGS[a.e] || EASINGS.linear;
				return a.v + (b.v - a.v) * ease((t - a.t) / span);
			}
		}
		return last.v;
	}

	/** Sample every channel that has keys. Channels without keys are omitted. */
	function sampleTimeline(keys, t) {
		const out = {};
		for (const ch of CHANNELS) {
			const track = (keys || []).filter((k) => k.ch === ch);
			if (!track.length) continue;
			const v = sampleTrack(track, t);
			if (v !== null) out[ch] = v;
		}
		return out;
	}

	const API = {
		DEFAULTS, PRESETS, ROLES, FILL_ROLES,
		ISO_ELEV, ISO_AZIM,
		parsePath, parseSVGDocument, shapeToPath,
		buildMatrix, apply, buildSolid,
		drawCanvas, toSVG,
		styleToFlat, flatToStyle,
		EASINGS, EASING_NAMES, CHANNELS, sampleTrack, sampleTimeline,
		parseHex, toHex, shadeHex, withAlpha, isTransparent, wallFill,
	};

	if (typeof module !== "undefined" && module.exports) module.exports = API;
	global.ORTHOGRAPH_CORE = API;
})(typeof globalThis !== "undefined" ? globalThis : this);
