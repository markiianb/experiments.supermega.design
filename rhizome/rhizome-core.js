/* =============================================================================
   Rhizome — the engine. A dependency-free, deterministic rebuild of the
   cursor-painted root/mycelium growth on emergence.com. The cursor is the
   brush: a stroke lays a meandering main root, and around and below it a soil
   of attractors is sown that space colonization grows roots into; dwelling
   sows a ring of fine attractors, extends nearby tips, and adds hairs — a
   dense tuft. Finished with the reference's blur-threshold ink stamp.
   Credited study; none of the reference's code ships. Teardown:
   50-Website/Research/Emergence-Rhizome-Teardown.md.

   The simulation is LIVE and incremental (as the reference's is), not a
   whole-field build. `createSim(cfg, w, h)` is the DOM-free core, driven by
   points pushed at it (a real cursor, or the synthetic auto-painter);
   `createEngine(canvas)` wraps it with the ink render and the rAF loop.

   The measured constants from the reference are kept verbatim and named; they
   are the study's oracle and are asserted in rhizome/test.mjs.
   ========================================================================== */
(function rhizomeEngine(global) {
	"use strict";

	// ---- the reference's growth constants (measured, kept) --------------------
	const STEP = 6;             // node spacing along a growing filament (× scale)
	const MAX_TURN = 0.18;      // per-step turn clamp for growth — smooth roots
	const NOISE_BEND = 0.22;    // value-noise wander amount (× wander control)
	const NOISE_FREQ = 0.006;   // wander spatial frequency
	const FORWARD_DOT = 0.3;    // a tip accepts attractors only within this cone
	const CELL = 32;            // spatial-hash cell size
	const TRAIL_STEP = 10;      // main-root spacing along the cursor stroke
	const TRAIL_TURN = 0.42;    // the stroke's own turn clamp
	const ATTR_TTL = 520;       // attractor lifetime in frames (×1.7 when fine)
	const SPAWN_CLEARANCE = 15; // no new attractor this close to an existing node
	const CELL_ATTR_CAP = 5;    // max attractors kept per hash cell
	const BRANCH_CHANCE = 0.18; // probability a new attractor is sown ahead
	const SETTLE = 25;          // frames a tip must be idle before it coils
	const COIL_GROWTH = Math.pow(1.12, 1 / 4); // log-spiral increment per sub-step
	const ITER_PER_FRAME = 4;   // colonization iterations per simulation frame
	const TOOL_DENSITY_AREA = 448000; // the reference's soil density reference area
	const MAX_ATTRACTORS = 4500;
	const MAX_BIRTHS_PER_ITER = 750;
	const MAX_NODES = 60000;

	// ---- the reference's ink-stamp constants (measured, kept) -----------------
	const SUPERSAMPLE = 4;
	const REF_WEIGHT = 0.13;    // lineWeight the blur multipliers are tuned around
	const STAMP_BLUR_MULT = 5;  // bleed-pass blur = stamp * 5 * u
	const STAMP_CUT = 0.08;     // bleed-pass alpha cut (fuses strokes)
	const BREAK_BLUR_MULT = 3;  // break-pass blur = lineBreaks * 3 * u
	const CUT_A = 0.709, CUT_B = 0.227, CUT_C_BLUR = 0.7, CUT_C = 0.5; // break cuts

	// Parameters that only change what is painted NEXT (not the past): the sim is
	// live, so none of these force a rebuild. Reseed / clear reset the field.
	const GROWTH_KEYS = [
		"pattern", "density", "spread", "depth", "reach", "bias", "wander",
		"mainRoot", "taper", "coil", "mycelium", "autoSpeed", "scale",
	];
	const PATTERNS = ["wander", "arc", "scribble", "spiral", "off"];

	// ---- deterministic PRNG + value noise -------------------------------------
	function mulberry32(a) {
		let t = a >>> 0;
		return function () {
			t += 0x6d2b79f5;
			let x = t;
			x = Math.imul(x ^ (x >>> 15), x | 1);
			x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
			return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
		};
	}
	function hash2(x, y, s) {
		let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 2654435761);
		h = (h ^ (h >>> 13)) >>> 0;
		h = Math.imul(h, 1274126177) >>> 0;
		return (h >>> 0) / 4294967296;
	}
	function vnoise(x, y, s) {
		const xi = Math.floor(x), yi = Math.floor(y);
		const fx = x - xi, fy = y - yi;
		const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
		const a = hash2(xi, yi, s), b = hash2(xi + 1, yi, s);
		const c = hash2(xi, yi + 1, s), d = hash2(xi + 1, yi + 1, s);
		const t = a + (b - a) * ux;
		return t + (c + (d - c) * ux - t) * uy;
	}

	const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
	const worldScale = (w, h) => clamp(Math.min(w, h) / 670, 0.6, 2.2);

	const HEX_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
	function parseRGB(color) {
		if (HEX_RE.test(color)) {
			let hs = color.slice(1);
			if (hs.length === 3) hs = hs[0] + hs[0] + hs[1] + hs[1] + hs[2] + hs[2];
			const n = parseInt(hs, 16);
			return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
		}
		const m = String(color).match(/-?\d+(\.\d+)?/g);
		if (m && m.length >= 3) return [+m[0] | 0, +m[1] | 0, +m[2] | 0];
		return [58, 74, 47];
	}

	// ===========================================================================
	//  createSim — the live, DOM-free simulation (the reference's runtime, ours)
	// ===========================================================================
	function createSim(cfg, w, h) {
		let S = worldScale(w, h) * cfg.scale;
		const rng = mulberry32((cfg.seed * 2654435761) >>> 0);
		const noiseSeed = (cfg.seed ^ 0x9e3779b9) >>> 0;

		// filament nodes
		const nx = [], ny = [], parent = [], heading = [], isTrail = [], fine = [];
		const childCount = [], lastGrow = [];
		const nodeHash = new Map();
		// attractors
		const attr = [];              // {x,y,fine,born} or null
		const attrHash = new Map();   // cell -> Set(index)
		let attrAlive = 0, nulls = 0;
		// mycelium hairs (each a flat [x,y,x,y,...])
		const hairs = [];
		// the cursor lead (main-root pen)
		const lead = { x: 0, y: 0, a: 0, init: false, lastIdx: -1, lastGraze: -999 };
		const queue = []; // pending pointer points {x,y}
		let frame = 0;

		const ckey = (x, y) => (((y / CELL) | 0) * 100000) + ((x / CELL) | 0) + 50000;

		function addNode(x, y, pa, head, trail) {
			if (nx.length >= MAX_NODES) return -1;
			const i = nx.length;
			nx.push(x); ny.push(y); parent.push(pa); heading.push(head);
			isTrail.push(trail ? 1 : 0);
			fine.push(pa >= 0 && fine[pa] ? 1 : 0);
			childCount.push(0); lastGrow.push(frame);
			if (pa >= 0) {
				childCount[pa]++; lastGrow[pa] = frame;
				// once a node has two children it is interior, not a tip: drop it
				// from the hash so the frontier keeps finding actual tips
				if (childCount[pa] >= 2) {
					const arr = nodeHash.get(ckey(nx[pa], ny[pa]));
					if (arr) { const at = arr.indexOf(pa); if (at >= 0) arr.splice(at, 1); }
				}
			}
			const k = ckey(x, y);
			const arr = nodeHash.get(k);
			if (arr) arr.push(i); else nodeHash.set(k, [i]);
			return i;
		}
		function nearestNode(x, y, reach) {
			const r = Math.ceil(reach / CELL);
			const cx = (x / CELL) | 0, cy = (y / CELL) | 0;
			let best = -1, bestD = reach * reach;
			for (let gy = cy - r; gy <= cy + r; gy++) {
				for (let gx = cx - r; gx <= cx + r; gx++) {
					const arr = nodeHash.get(gy * 100000 + gx + 50000);
					if (!arr) continue;
					for (let j = 0; j < arr.length; j++) {
						const i = arr[j];
						const dx = x - nx[i], dy = y - ny[i];
						const d = dx * dx + dy * dy;
						if (d < bestD) { bestD = d; best = i; }
					}
				}
			}
			return best;
		}
		function addAttractor(x, y, isFine) {
			if (attrAlive >= MAX_ATTRACTORS) return;
			const i = attr.length;
			attr.push({ x, y, fine: isFine ? 1 : 0, born: frame });
			attrAlive++;
			const k = ckey(x, y);
			const set = attrHash.get(k);
			if (set) set.add(i); else attrHash.set(k, new Set([i]));
		}
		function attractorCrowded(x, y) {
			const set = attrHash.get(ckey(x, y));
			return set && set.size >= CELL_ATTR_CAP;
		}

		// ---- the cursor: lay a main-root trail, sow the soil, graze on dwell ---
		function consumePointer() {
			if (!queue.length) return;
			const trailStep = TRAIL_STEP * S;
			const dz = (trailStep / TRAIL_TURN) * 1.05;
			const lateral = cfg.spread * S;
			const depth = cfg.depth * S;
			const span = depth * 1.18;
			const perPx = (cfg.density * span) / (TOOL_DENSITY_AREA * S);
			let budget = 40;
			while (queue.length && budget > 0) {
				const q0 = queue[0];
				const px = q0.x, py = q0.y;
				if (px < 0 || py < 0 || px > w || py > h) { lead.init = false; queue.shift(); continue; }
				if (!lead.init) { lead.x = px; lead.y = py; lead.init = true; lead.lastIdx = -1; queue.shift(); continue; }
				const dxp = px - lead.x, dyp = py - lead.y;
				const d = Math.hypot(dxp, dyp);
				if (d < dz) { graze(px, py, lateral); queue.shift(); continue; }
				// advance the main root toward the cursor
				const wob = (vnoise(lead.x * NOISE_FREQ * 1.6, lead.y * NOISE_FREQ * 1.6, noiseSeed + 11) - 0.5) * 0.9 * cfg.wander;
				const desired = Math.atan2(dyp, dxp) + wob * Math.min(1, d / (trailStep * 4));
				let delta = desired - lead.a;
				while (delta > Math.PI) delta -= Math.PI * 2;
				while (delta < -Math.PI) delta += Math.PI * 2;
				if (lead.lastIdx < 0) lead.a = desired; else lead.a += clamp(delta, -TRAIL_TURN, TRAIL_TURN);
				const nX = lead.x + Math.cos(lead.a) * trailStep;
				const nY = lead.y + Math.sin(lead.a) * trailStep;
				const idx = addNode(nX, nY, lead.lastIdx, lead.a + Math.PI, true);
				if (idx >= 0) lead.lastIdx = idx;
				// sow the soil: attractors below and around the stroke
				const ux = Math.cos(lead.a), uy = Math.sin(lead.a);
				let want = trailStep * perPx;
				while (want > 0) {
					if (want < 1 && rng() > want) break;
					want -= 1;
					const backOff = lateral * (0.08 + rng() * 0.7);
					const bx = nX - ux * backOff, by = nY - uy * backOff;
					const t = rng();
					const ax = bx + (rng() - 0.5) * 2 * lateral * (0.55 + 0.75 * t);
					const ay = by - 0.18 * depth + t * span;
					if (ax < 6 || ay < 6 || ax > w - 6 || ay > h - 6) continue;
					if (nearestNode(ax, ay, SPAWN_CLEARANCE * S) >= 0) continue;
					if (attractorCrowded(ax, ay)) continue;
					addAttractor(ax, ay, false);
				}
				lead.x = nX; lead.y = nY; budget--;
			}
		}

		// dwelling: a ring of fine attractors, fresh hairs, and extended tips
		function graze(px, py, lateral) {
			if (frame - lead.lastGraze <= 3) return;
			if (nearestNode(px, py, cfg.reach * S * 0.9) < 0) return;
			lead.lastGraze = frame;
			const gr = cfg.reach * S * 0.9;
			const n2 = 4 + ((rng() * 3) | 0);
			for (let g = 0; g < n2; g++) {
				const ga = rng() * Math.PI * 2;
				const gd = gr * (0.3 + rng() * 1.1);
				const gx = px + Math.cos(ga) * gd, gy = py + Math.sin(ga) * gd;
				if (gx < 6 || gy < 6 || gx > w - 6 || gy > h - 6) continue;
				if (nearestNode(gx, gy, SPAWN_CLEARANCE * S * 0.12) >= 0) continue;
				if (attractorCrowded(gx, gy)) continue;
				addAttractor(gx, gy, true);
			}
			// fresh hairs from nearby nodes
			if (cfg.mycelium > 0) {
				const R2 = cfg.reach * S * 1.6;
				const hb = Math.min(1200, hairs.length + Math.round(14 * cfg.mycelium));
				let hg = 0;
				while (hairs.length < hb && hg++ < 40) {
					const hn = nearestNode(px + (rng() - 0.5) * R2 * 1.6, py + (rng() - 0.5) * R2 * 1.6, R2);
					if (hn < 0) continue;
					pushHair(hn, R2);
				}
			}
			// extend a few nearby tips forward
			const R2 = cfg.reach * S * 1.6, rr = Math.ceil(R2 / CELL);
			const ccx = (px / CELL) | 0, ccy = (py / CELL) | 0;
			let sown = 0;
			for (let gy2 = ccy - rr; gy2 <= ccy + rr && sown < 16; gy2++) {
				for (let gx2 = ccx - rr; gx2 <= ccx + rr && sown < 16; gx2++) {
					const arr = nodeHash.get(gy2 * 100000 + gx2 + 50000);
					if (!arr) continue;
					for (let j2 = 0; j2 < arr.length && sown < 16; j2 += 2) {
						const ni = arr[j2];
						const ddx = px - nx[ni], ddy = py - ny[ni];
						if (ddx * ddx + ddy * ddy > R2 * R2) continue;
						const ext = STEP * S * (2.2 + rng() * 2.5);
						const ex = nx[ni] + Math.cos(heading[ni]) * ext;
						const ey = ny[ni] + Math.sin(heading[ni]) * ext;
						if (ex < 6 || ey < 6 || ex > w - 6 || ey > h - 6) continue;
						if (nearestNode(ex, ey, SPAWN_CLEARANCE * S * 0.15) >= 0) continue;
						if (attractorCrowded(ex, ey)) continue;
						addAttractor(ex, ey, true);
						sown++;
					}
				}
			}
		}

		function pushHair(node, spanR) {
			let x = nx[node], y = ny[node];
			let a = heading[node] + (rng() - 0.5) * 2.6;
			const steps = 6 + ((rng() * 8) | 0);
			const len = (2.2 + rng() * 3) * S;
			const pts = [x, y];
			for (let k = 0; k < steps; k++) {
				a += (rng() - 0.5) * 1.15 + 0.05;
				const nX = x + Math.cos(a) * len, nY = y + Math.sin(a) * len;
				if (nX < 3 || nY < 3 || nX > w - 3 || nY > h - 3) break;
				pts.push(nX, nY); x = nX; y = nY;
			}
			if (pts.length >= 8) hairs.push(pts);
		}

		// ---- one colonization iteration (averaged pull, the reference's model) -
		function compactAttractors() {
			const next = []; attrHash.clear();
			for (let j = 0; j < attr.length; j++) {
				const a = attr[j];
				if (!a) continue;
				const i = next.length; next.push(a);
				const k = ckey(a.x, a.y);
				const set = attrHash.get(k); if (set) set.add(i); else attrHash.set(k, new Set([i]));
			}
			attr.length = 0; for (let j = 0; j < next.length; j++) attr.push(next[j]);
			attrAlive = next.length; nulls = 0;
		}
		function growOnce() {
			if (nulls > 400 && nulls > attrAlive) compactAttractors();
			const reach = cfg.reach * S;
			const killR = Math.min(9, cfg.reach * 0.9) * S, killSq = killR * killR;
			const O = 0.15 + cfg.bias * 0.5; // gravity, always downward (soil hangs)
			const pullX = new Map(), pullY = new Map();
			for (let ai = 0; ai < attr.length; ai++) {
				const a = attr[ai];
				if (!a) continue;
				if (frame - a.born > (a.fine ? ATTR_TTL * 1.7 : ATTR_TTL)) {
					const set = attrHash.get(ckey(a.x, a.y)); if (set) set.delete(ai);
					attr[ai] = null; attrAlive--; nulls++; continue;
				}
				const n = nearestNode(a.x, a.y, reach);
				if (n < 0) continue;
				let dx = a.x - nx[n], dy = a.y - ny[n];
				const d = Math.hypot(dx, dy) || 1; dx /= d; dy /= d;
				if (!isTrail[n] && Math.cos(heading[n]) * dx + Math.sin(heading[n]) * dy < FORWARD_DOT) continue;
				pullX.set(n, (pullX.get(n) || 0) + dx);
				pullY.set(n, (pullY.get(n) || 0) + dy);
			}
			if (pullX.size === 0) return false;
			const born = [];
			pullX.forEach((sx, n) => {
				if (nx.length >= MAX_NODES || born.length >= MAX_BIRTHS_PER_ITER) return;
				const sy = pullY.get(n) || 0;
				const mag = Math.hypot(sx, sy) || 1;
				let ux = sx / mag, uy = sy / mag;
				const bend = (vnoise(nx[n] * NOISE_FREQ / S, ny[n] * NOISE_FREQ / S, noiseSeed) - 0.5) * Math.PI * 2;
				ux += Math.cos(bend) * NOISE_BEND * cfg.wander;
				uy += Math.sin(bend) * NOISE_BEND * cfg.wander + O;
				const desired = Math.atan2(uy, ux);
				let delta = desired - heading[n];
				while (delta > Math.PI) delta -= Math.PI * 2;
				while (delta < -Math.PI) delta += Math.PI * 2;
				delta = clamp(delta, -MAX_TURN, MAX_TURN);
				const a = heading[n] + delta;
				const nX = nx[n] + Math.cos(a) * STEP * S;
				const nY = ny[n] + Math.sin(a) * STEP * S;
				if (nX < 3 || nY < 3 || nX > w - 3 || nY > h - 3) return;
				const idx = addNode(nX, nY, n, a, false);
				if (idx < 0) return;
				born.push(idx);
				if (rng() < BRANCH_CHANCE) {
					const rd = reach * (0.8 + rng() * 0.6);
					const rx = nX + Math.cos(a) * rd + (rng() - 0.5) * rd * 0.5;
					const ry = nY + Math.sin(a) * rd + (rng() - 0.5) * rd * 0.5;
					if (rx > 6 && ry > 6 && rx < w - 6 && ry < h - 6 && nearestNode(rx, ry, SPAWN_CLEARANCE * S * 0.2) < 0 && !attractorCrowded(rx, ry)) addAttractor(rx, ry, fine[idx]);
				}
			});
			// kill attractors reached by new nodes — local, via the hash
			const kr = Math.ceil((killR + STEP * S) / CELL);
			for (let b = 0; b < born.length; b++) {
				const bx = nx[born[b]], by = ny[born[b]];
				const cx = (bx / CELL) | 0, cy = (by / CELL) | 0;
				for (let gy = cy - kr; gy <= cy + kr; gy++) {
					for (let gx = cx - kr; gx <= cx + kr; gx++) {
						const set = attrHash.get(gy * 100000 + gx + 50000);
						if (!set) continue;
						for (const ai of set) {
							const a = attr[ai];
							if (!a) { set.delete(ai); continue; }
							const dx = a.x - bx, dy = a.y - by;
							if (dx * dx + dy * dy < killSq) { attr[ai] = null; attrAlive--; nulls++; set.delete(ai); }
						}
					}
				}
			}
			return born.length > 0;
		}

		// ambient mycelium hairs, grown slowly toward the mycelium target
		function growHairs() {
			if (cfg.mycelium <= 0) return;
			const target = Math.min(1200, Math.floor(nx.length * cfg.mycelium * 0.12));
			let guard = 0;
			while (hairs.length < target && guard++ < 8) {
				const n = (rng() * nx.length) | 0;
				if (isTrail[n] && rng() < 0.6) continue;
				pushHair(n, 0);
			}
		}

		function step() {
			frame++;
			consumePointer();
			let grew = false;
			// fewer colonization passes when the soil is dense keeps the frame bounded
			// under heavy painting; the reference's 4 when there is headroom
			const iters = attrAlive > 2600 ? 2 : attrAlive > 1600 ? 3 : ITER_PER_FRAME;
			for (let k = 0; k < iters; k++) grew = growOnce() || grew;
			growHairs();
			return grew || attrAlive > 0 || queue.length > 0;
		}

		return {
			push(x, y) { queue.push({ x, y }); if (queue.length > 200) queue.splice(0, queue.length - 200); },
			endStroke() { lead.init = false; },
			step,
			// live read for rendering / tests
			nx, ny, parent, heading, isTrail, fine, hairs, lastGrow,
			get count() { return nx.length; },
			get attractors() { return attrAlive; },
			get frame() { return frame; },
			isTip: (i) => childCount[i] === 0 && !isTrail[i],
			settled: (i) => (frame - lastGrow[i]) > SETTLE,
			get S() { return S; },
			setSize(nw, nh) { w = nw; h = nh; S = worldScale(w, h) * cfg.scale; },
			cfg,
		};
	}

	// ---- widths (taper by distance-to-tip) ------------------------------------
	function computeWidths(sim, cfg) {
		const { nx, ny, parent, isTrail, fine } = sim, n = nx.length, S = sim.S;
		const kt = new Float64Array(n);
		for (let i = n - 1; i > 0; i--) {
			const pa = parent[i];
			if (pa < 0) continue;
			const d = kt[i] + STEP;
			if (d > kt[pa]) kt[pa] = d;
		}
		const ia = cfg.lineWeight / 0.4, t = cfg.taper, ie = cfg.lineWeight * 3.2;
		const Xe = t >= 0 ? 1 + t * 4 : Math.max(0.05, 1 + t * 1.9);
		const Sn = 22 + Math.abs(t) * 90, fn = 12 + t * 30;
		const w = new Float64Array(n);
		for (let i = 0; i < n; i++) {
			if (parent[i] < 0) { w[i] = 0; continue; }
			if (isTrail[i]) { w[i] = Math.max(0.12, cfg.mainRoot * ia * S); continue; }
			let val;
			if (t > 0) { const dt = 1 - Math.min(1, kt[i] / fn); val = ie * (1 + (Xe - 1) * (dt * dt * (3 - 2 * dt))); }
			else { val = ie * (Xe + (1 - Xe) * Math.min(1, kt[i] / Sn)); }
			w[i] = Math.max(0.12, val * S) * (fine[i] ? 0.6 : 1);
		}
		return w;
	}

	function coilSegments(sim, i, widths, cfg) {
		const { nx, ny, heading } = sim, S = sim.S, out = [];
		const steps = Math.round(cfg.coil * 16);
		if (steps < 2) return out;
		const total = steps * 4;
		const rnd = hash2(Math.round(nx[i]), Math.round(ny[i]), (cfg.seed ^ 40503) >>> 0);
		const spin = rnd < 0.5 ? 1 : -1;
		let x = nx[i], y = ny[i], a = heading[i], inc = (0.34 + rnd * 0.12) / 4;
		const base = widths[i] || 0.4;
		for (let k = 0; k < total; k++) {
			const frac = k / (total - 1);
			a += spin * inc; inc *= COIL_GROWTH;
			const len = (2.4 / 4) * (1 - 0.45 * frac) * S;
			const nX = x + Math.cos(a) * len, nY = y + Math.sin(a) * len;
			let fade = 1;
			if (frac > 0.72) { const u = (frac - 0.72) / 0.28; fade = 1 - u * u * (3 - 2 * u); }
			out.push([x, y, nX, nY, Math.max(0.02, base * fade)]);
			x = nX; y = nY;
		}
		return out;
	}

	// ---- rendering: the ink stamp ---------------------------------------------
	function stampPasses(stamp, lineBreaks, lineWeight) {
		const u = (lineWeight || REF_WEIGHT) / REF_WEIGHT;
		const out = [{ blur: stamp * STAMP_BLUR_MULT * u, cut: STAMP_CUT }];
		if (lineBreaks > 0) {
			const c = lineBreaks * BREAK_BLUR_MULT * u;
			out.push({ blur: c, cut: CUT_A }, { blur: c, cut: CUT_B }, { blur: c * CUT_C_BLUR, cut: CUT_C });
		}
		return out;
	}
	function strokeBuckets(c, segs) {
		const buckets = new Map();
		for (let i = 0; i < segs.length; i++) {
			const q = Math.max(1, Math.round(segs[i][4] * 12));
			const arr = buckets.get(q);
			if (arr) arr.push(segs[i]); else buckets.set(q, [segs[i]]);
		}
		buckets.forEach((list, q) => {
			c.lineWidth = q / 12; c.beginPath();
			for (let i = 0; i < list.length; i++) { c.moveTo(list[i][0], list[i][1]); c.lineTo(list[i][2], list[i][3]); }
			c.stroke();
		});
	}

	// draw the whole current field into ctx (already in CSS px space)
	function drawSkeleton(ctx, sim, widths, cfg) {
		const { nx, ny, parent, hairs } = sim;
		ctx.strokeStyle = cfg.ink; ctx.lineCap = "round"; ctx.lineJoin = "round";
		if (hairs.length) {
			ctx.globalAlpha = 0.42; ctx.lineWidth = 0.35 * sim.S;
			ctx.beginPath();
			for (let i = 0; i < hairs.length; i++) {
				const p = hairs[i]; ctx.moveTo(p[0], p[1]);
				for (let k = 2; k < p.length; k += 2) ctx.lineTo(p[k], p[k + 1]);
			}
			ctx.stroke(); ctx.globalAlpha = 1;
		}
		const segs = [];
		for (let i = 0; i < nx.length; i++) {
			const pa = parent[i];
			if (pa < 0) continue;
			segs.push([nx[pa], ny[pa], nx[i], ny[i], widths[i]]);
			if (cfg.coil > 0 && sim.isTip(i) && sim.settled(i)) {
				const cs = coilSegments(sim, i, widths, cfg);
				for (let q = 0; q < cs.length; q++) segs.push(cs[q]);
			}
		}
		strokeBuckets(ctx, segs);
	}

	function renderInk(targetCtx, w, h, drawFn, ink, stamp, lineBreaks, lineWeight, quality, buffers) {
		const f = Math.max(1, Math.min(SUPERSAMPLE, SUPERSAMPLE * quality));
		const pw = Math.max(1, Math.round(w * f)), ph = Math.max(1, Math.round(h * f));
		const A = buffers.a, B = buffers.b;
		if (A.width !== pw || A.height !== ph) { A.width = pw; A.height = ph; B.width = pw; B.height = ph; }
		const rgb = parseRGB(ink);
		const ca = A.getContext("2d", { willReadFrequently: true });
		ca.setTransform(1, 0, 0, 1, 0, 0); ca.clearRect(0, 0, pw, ph);
		ca.setTransform(f, 0, 0, f, 0, 0); drawFn(ca);
		const passes = stampPasses(stamp, lineBreaks, lineWeight);
		let src = A;
		for (let i = 0; i < passes.length; i++) {
			const dst = src === A ? B : A;
			const c = dst.getContext("2d", { willReadFrequently: true });
			c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, pw, ph);
			c.filter = "blur(" + (Math.max(0.01, passes[i].blur) * f) + "px)"; c.drawImage(src, 0, 0); c.filter = "none";
			const img = c.getImageData(0, 0, pw, ph); const d = img.data;
			const K = Math.max(8, Math.round(255 * passes[i].cut));
			for (let k = 0; k < d.length; k += 4) {
				if (d[k + 3] >= K) { d[k] = rgb[0]; d[k + 1] = rgb[1]; d[k + 2] = rgb[2]; d[k + 3] = 255; } else d[k + 3] = 0;
			}
			c.putImageData(img, 0, 0); src = dst;
		}
		targetCtx.setTransform(1, 0, 0, 1, 0, 0);
		targetCtx.imageSmoothingEnabled = true; targetCtx.imageSmoothingQuality = "high";
		targetCtx.drawImage(src, 0, 0, pw, ph, 0, 0, targetCtx.canvas.width, targetCtx.canvas.height);
	}

	// ---- the tiled print ------------------------------------------------------
	// A print at 8000 px cannot be stamped in one buffer: four-times supersample
	// would be 32000 px a side, past what any browser allocates. So the print is
	// stamped in tiles, each with a margin wide enough that every blur pass sees
	// the same neighbourhood it would in one piece; the margin is cut away when
	// the tile lands. The stamp is local (a blur, then a per-pixel cut), so the
	// seams are invisible once the margin covers the blurs' combined reach.
	const PRINT_TILE = 1024;
	function stampMargin(passes) {
		let reach = 0;
		for (let i = 0; i < passes.length; i++) reach += Math.max(0.01, passes[i].blur);
		return Math.ceil(reach * 3) + 2;   // three sigma per pass, plus the anti-alias edge
	}
	function tilePlan(outW, outH, tile) {
		const out = [];
		for (let y = 0; y < outH; y += tile) {
			for (let x = 0; x < outW; x += tile) out.push({ x, y, w: Math.min(tile, outW - x), h: Math.min(tile, outH - y) });
		}
		return out;
	}
	// k = output px per world px. The bleed and the breaks scale with the print,
	// so an 8000 px print reads like the board it was painted on, not a thinner
	// version of it. Supersample falls as k rises: output pixels are already fine.
	function renderInkTiled(targetCtx, outW, outH, k, drawWorld, ink, stamp, lineBreaks, lineWeightWorld, buffers, maxSupersample) {
		const ceiling = Math.max(1, Math.min(SUPERSAMPLE, maxSupersample || SUPERSAMPLE));
		const f = Math.max(1, Math.min(ceiling, SUPERSAMPLE / Math.max(1e-6, k)));
		const passes = stampPasses(stamp, lineBreaks, lineWeightWorld * k);
		const m = stampMargin(passes);
		const rgb = parseRGB(ink);
		const A = buffers.a, B = buffers.b;
		const tiles = tilePlan(outW, outH, PRINT_TILE);
		for (let t = 0; t < tiles.length; t++) {
			const tl = tiles[t];
			const pw = Math.round((tl.w + 2 * m) * f), ph = Math.round((tl.h + 2 * m) * f);
			if (A.width !== pw || A.height !== ph) { A.width = pw; A.height = ph; B.width = pw; B.height = ph; }
			const ca = A.getContext("2d", { willReadFrequently: true });
			ca.setTransform(1, 0, 0, 1, 0, 0); ca.clearRect(0, 0, pw, ph);
			ca.setTransform(f * k, 0, 0, f * k, -(tl.x - m) * f, -(tl.y - m) * f);
			drawWorld(ca);
			let src = A;
			for (let i = 0; i < passes.length; i++) {
				const dst = src === A ? B : A;
				const c = dst.getContext("2d", { willReadFrequently: true });
				c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, pw, ph);
				c.filter = "blur(" + (Math.max(0.01, passes[i].blur) * f) + "px)"; c.drawImage(src, 0, 0); c.filter = "none";
				const img = c.getImageData(0, 0, pw, ph); const d = img.data;
				const K = Math.max(8, Math.round(255 * passes[i].cut));
				for (let q = 0; q < d.length; q += 4) {
					if (d[q + 3] >= K) { d[q] = rgb[0]; d[q + 1] = rgb[1]; d[q + 2] = rgb[2]; d[q + 3] = 255; } else d[q + 3] = 0;
				}
				c.putImageData(img, 0, 0); src = dst;
			}
			targetCtx.setTransform(1, 0, 0, 1, 0, 0);
			targetCtx.imageSmoothingEnabled = true; targetCtx.imageSmoothingQuality = "high";
			targetCtx.drawImage(src, Math.round(m * f), Math.round(m * f), Math.round(tl.w * f), Math.round(tl.h * f), tl.x, tl.y, tl.w, tl.h);
		}
		return { tiles: tiles.length, supersample: f, margin: m };
	}

	// ===========================================================================
	//  createEngine — the page engine: rAF loop, auto-painter, ink render
	// ===========================================================================
	function createEngine(canvas) {
		const available = !!(canvas && canvas.getContext && canvas.getContext("2d"));
		const ctx = available ? canvas.getContext("2d") : null;
		const buffers = { a: mk(), b: mk() };
		let cfg = null, sim = null, w = 1, h = 1, dpr = 1;
		let raf = 0, running = false, paused = false;
		let widths = new Float64Array(0), widthsAt = -1;
		let lastPointerFrame = -999, idleFrames = 0, inkPending = false;
		const auto = { x: 0, y: 0, a: 0, t: 0, init: false, cool: 0 };
		let lastActivity = -999;
		const AUTO_TARGET = Math.round(Math.min(9000, Math.max(3500, (w * h) / 170)));

		function mk() { return typeof document !== "undefined" ? document.createElement("canvas") : { width: 1, height: 1, getContext: () => nullCtx() }; }
		function nullCtx() { return { setTransform() {}, clearRect() {}, drawImage() {}, getImageData: () => ({ data: [] }), putImageData() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, save() {}, restore() {}, scale() {}, fillRect() {}, canvas: { width: 1, height: 1 }, filter: "", set fillStyle(v) {}, set strokeStyle(v) {}, set lineWidth(v) {}, set lineCap(v) {}, set lineJoin(v) {}, set globalAlpha(v) {} }; }
		const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
		const req = (fn) => (typeof requestAnimationFrame !== "undefined" ? requestAnimationFrame(fn) : 0);

		function resize(cssW, cssH, ratio) {
			w = Math.max(1, cssW); h = Math.max(1, cssH); dpr = Math.min(ratio || 1, 2);
			if (available) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
			if (sim) { sim.setSize(w, h); render(); }
		}
		// On the shell the viewport owns the backing store: the engine is TOLD the
		// artboard (the sim's world, in board px) and the backing it draws into,
		// and never sizes the canvas itself.
		function resizeTo(backingW, backingH, boardW, boardH) {
			w = Math.max(1, boardW); h = Math.max(1, boardH);
			dpr = Math.max(1e-3, (backingW || w) / w);
			if (sim) { sim.setSize(w, h); render(); }
		}
		function fresh() {
			sim = createSim(cfg, w, h);
			widths = new Float64Array(0); widthsAt = -1;
			auto.init = false; idleFrames = 0;
			render();
			if (!paused) start();
		}
		function configure(next, opts) {
			const first = !sim;
			cfg = next;
			if (first || (opts && opts.replay)) fresh();
			else {
				const was = sim.cfg || {};
				// Bleed and Dry breaks exist only in ink, and the crisp frame a growing
				// field shows ignores them. Changing one shows it in ink now; the field
				// inks once more when it settles, and goes back to crisp if it grows.
				const inkLook = was.stamp !== next.stamp || was.lineBreaks !== next.lineBreaks;
				sim.cfg && Object.assign(sim.cfg, next); sim.setSize(w, h);
				if (!inked && (inkLook || idleFrames > 0)) { inked = true; inkedEarly = idleFrames < INK_AFTER; }
				render(); if (!paused) start();
			}
		}

		// synthetic auto-painter: a pen roams a pattern and lays several trail
		// sub-steps per frame (like coalesced pointer events), so the field fills
		// at a natural pace and spreads across the frame the way the hero does.
		function autoPaint() {
			if (!sim || cfg.pattern === "off") return;
			if (sim.frame - lastPointerFrame < 60) return; // yield to a real cursor for ~1s
			if (sim.count >= AUTO_TARGET) return;          // the auto-pen fills, then stops
			lastActivity = sim.frame;                       // its frames render crisp, like a cursor
			const seed = (cfg.seed ^ 0x51ed) >>> 0;
			const stepLen = 10 * sim.S;                     // ~one trail step
			const substeps = 3 + Math.round(cfg.autoSpeed * 9);
			if (!auto.init) { auto.x = w * 0.12; auto.y = h * 0.4; auto.a = 0; auto.t = 0; auto.init = true; }
			for (let s = 0; s < substeps; s++) {
				auto.t += 1;
				if (cfg.pattern === "arc") {
					// a traveling horizontal sweep that undulates and wraps to a new
					// height — lays the hero's broad root band edge to edge
					const travel = auto.t * stepLen;
					const passW = w * 1.3;
					const prog = travel % passW;
					const pass = Math.floor(travel / passW);
					const baseY = h * (0.3 + 0.16 * ((pass * 0.37) % 1));
					auto.x = -w * 0.15 + prog;
					auto.y = baseY + Math.sin(prog * 0.011 + pass) * h * 0.13;
				} else if (cfg.pattern === "spiral") {
					const r = 16 + auto.t * stepLen * 0.16;
					auto.a += 0.14 - Math.min(0.12, r / (Math.min(w, h) * 7));
					auto.x = w * 0.5 + Math.cos(auto.a) * Math.min(r, w * 0.46);
					auto.y = h * 0.45 + Math.sin(auto.a) * Math.min(r, h * 0.42);
				} else { // wander and scribble — steer at a real step speed toward a
					// target that roams the whole frame, so it lays trail (not a
					// dwell) and never knots or traps
					const rate = cfg.pattern === "scribble" ? 0.02 : 0.006;
					const tx = w * (0.08 + 0.84 * vnoise(auto.t * rate, 1.7, seed));
					const ty = h * (0.16 + 0.66 * vnoise(auto.t * rate, 9.3, (seed ^ 0x1234) >>> 0));
					const want = Math.atan2(ty - auto.y, tx - auto.x);
					let dA = want - auto.a;
					while (dA > Math.PI) dA -= Math.PI * 2;
					while (dA < -Math.PI) dA += Math.PI * 2;
					const turn = cfg.pattern === "scribble" ? 0.5 : 0.22;
					auto.a += clamp(dA, -turn, turn);
					auto.x += Math.cos(auto.a) * stepLen;
					auto.y += Math.sin(auto.a) * stepLen;
					auto.x = clamp(auto.x, 20, w - 20);
					auto.y = clamp(auto.y, 20, h - 20);
				}
				sim.push(auto.x, auto.y);
			}
		}

		function ensureWidths() {
			if (widthsAt !== sim.count) { widths = computeWidths(sim, cfg); widthsAt = sim.count; }
			return widths;
		}
		function paintCrisp() {
			if (!available) return;
			ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height);
			if (cfg.background && cfg.background !== "transparent") { ctx.fillStyle = cfg.background; ctx.fillRect(0, 0, canvas.width, canvas.height); }
			ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
			drawSkeleton(ctx, sim, ensureWidths(), cfg);
		}
		function paintInk(quality) {
			if (!available) return;
			ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height);
			if (cfg.background && cfg.background !== "transparent") { ctx.fillStyle = cfg.background; ctx.fillRect(0, 0, canvas.width, canvas.height); }
			const useStamp = cfg.stamp > 0 || cfg.lineBreaks > 0;
			if (useStamp) renderInk(ctx, w, h, (c) => drawSkeleton(c, sim, ensureWidths(), cfg), cfg.ink, cfg.stamp, cfg.lineBreaks, cfg.lineWeight * sim.S, quality, buffers);
			else { ctx.setTransform(dpr, 0, 0, dpr, 0, 0); drawSkeleton(ctx, sim, ensureWidths(), cfg); }
		}
		// The full ink stamp is a 4-pass getImageData over the whole canvas at
		// several-times supersample — far too heavy to run every frame. So the field
		// renders CRISP strokes while anything is happening (a cursor, the auto-pen,
		// or growth still settling — a few ms, 60fps), and the ink stamp is applied
		// exactly ONCE when everything settles and is then left on screen. It is
		// never alternated with the crisp frame (that flickered). Export inks at full
		// quality separately.
		const INK_PX_BUDGET = 2600000;
		function budgetQuality() {
			const f = Math.min(SUPERSAMPLE, Math.max(1, Math.sqrt(INK_PX_BUDGET / Math.max(1, w * h))));
			return f / SUPERSAMPLE;
		}
		let inked = false;
		function render() {           // used by resize / one-off external calls
			if (!sim || !available) return;
			if (inked) paintInk(budgetQuality()); else paintCrisp();
		}

		// "Busy" is a picture that is still changing — a new node, a new hair,
		// a cursor or the auto-pen — not merely attractors still alive. Soil a
		// tip can no longer reach lives out its 520-frame lifetime without
		// changing a pixel, and counting it as busy held the field crisp, with
		// Bleed and Dry breaks doing nothing, for most of ten seconds. Ink lands
		// once the picture has held still past SETTLE, so every settled tip has
		// curled into its coil first; the loop keeps stepping while soil lives,
		// in case a stroke wakes it.
		const INK_AFTER = SETTLE + 5;
		let inkedEarly = false;
		function tick() {
			if (!running) return;
			autoPaint();
			const nodes = sim.count, hairCount = sim.hairs.length;
			const alive = sim.step();
			const autoRunning = cfg.pattern !== "off" && sim.count < AUTO_TARGET;
			const busy = painting() || autoRunning || sim.count !== nodes || sim.hairs.length !== hairCount;
			if (busy) { idleFrames = 0; inked = false; inkedEarly = false; paintCrisp(); }   // stable crisp while anything moves
			else {
				idleFrames++;
				if (!inked) {
					if (idleFrames >= INK_AFTER) { paintInk(budgetQuality()); inked = true; } // settle to ink, once
					else if (idleFrames === SETTLE + 1) paintCrisp();                         // the coils, before the ink
				} else if (inkedEarly && idleFrames >= INK_AFTER) { paintInk(budgetQuality()); inkedEarly = false; }
			}
			if (busy || alive || !inked || inkedEarly) raf = req(tick);
			else { running = false; raf = 0; }                   // inked and settled — hold the frame
		}
		function painting() { return sim.frame - lastActivity < 20; }
		function start() { if (running || !available) return; running = true; raf = req(tick); }
		function stop() { running = false; if (raf && typeof cancelAnimationFrame !== "undefined") cancelAnimationFrame(raf); raf = 0; }

		// Grow the field to rest without painting each frame, then ink it once:
		// the still a reduced-motion visitor sees instead of a blank ground.
		function settle(maxFrames) {
			if (!sim) return 0;
			let frames = 0, idle = 0;
			const cap = maxFrames || 4000;
			while (frames < cap && idle < INK_AFTER) {
				autoPaint();
				const nodes = sim.count, hairCount = sim.hairs.length;
				sim.step();
				const autoRunning = cfg.pattern !== "off" && sim.count < AUTO_TARGET;
				idle = autoRunning || sim.count !== nodes || sim.hairs.length !== hairCount ? 0 : idle + 1;
				frames++;
			}
			lastActivity = -999;
			paintInk(budgetQuality()); inked = true;
			return frames;
		}

		// What the screen shows, into any context at any size: the ink once the
		// field has settled (cached, since a settled field does not change), the
		// crisp skeleton while it grows. A recording is this, frame after frame.
		const live = { canvas: null, key: "" };
		function renderLive(target, outW, outH) {
			if (!sim) return;
			const c = target.getContext ? target.getContext("2d") : target;
			const k = outW / w;
			c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, outW, outH);
			if (cfg.background && cfg.background !== "transparent") { c.fillStyle = cfg.background; c.fillRect(0, 0, outW, outH); }
			if (inked && (cfg.stamp > 0 || cfg.lineBreaks > 0)) {
				const key = `${outW}x${outH}:${sim.count}:${cfg.ink}:${cfg.stamp}:${cfg.lineBreaks}:${cfg.lineWeight}:${cfg.coil}:${cfg.taper}:${cfg.mainRoot}`;
				if (live.key !== key) {
					live.canvas = live.canvas || mk();
					live.canvas.width = outW; live.canvas.height = outH;
					// the screen's own ink budget, so a recording costs what a frame does
					const fit = Math.sqrt(INK_PX_BUDGET / Math.max(1, outW * outH));
					renderInkTiled(live.canvas.getContext("2d"), outW, outH, k, (cc) => drawSkeleton(cc, sim, ensureWidths(), cfg), cfg.ink, cfg.stamp, cfg.lineBreaks, cfg.lineWeight * sim.S, buffers, fit);
					live.key = key;
				}
				c.drawImage(live.canvas, 0, 0);
				return;
			}
			c.setTransform(k, 0, 0, k, 0, 0);
			drawSkeleton(c, sim, ensureWidths(), cfg);
			c.setTransform(1, 0, 0, 1, 0, 0);
		}

		return {
			available, resize, resizeTo, configure, settle, renderLive,
			// The print: the whole field stamped in tiles at outW × outH, scaled
			// from the board, so its aspect and its bleed are the board's.
			renderPrint(target, outW, outH) {
				if (!sim) return null;
				const c = target.getContext ? target.getContext("2d") : target;
				const k = Math.min(outW / w, outH / h);
				c.setTransform(1, 0, 0, 1, 0, 0);
				if (cfg.background && cfg.background !== "transparent") { c.fillStyle = cfg.background; c.fillRect(0, 0, outW, outH); }
				const draw = (cc) => drawSkeleton(cc, sim, ensureWidths(), cfg);
				if (!(cfg.stamp > 0 || cfg.lineBreaks > 0)) { c.setTransform(k, 0, 0, k, 0, 0); draw(c); c.setTransform(1, 0, 0, 1, 0, 0); return { tiles: 0 }; }
				return renderInkTiled(c, outW, outH, k, draw, cfg.ink, cfg.stamp, cfg.lineBreaks, cfg.lineWeight * sim.S, buffers);
			},
			board: () => ({ width: w, height: h }),
			paint(x, y) { if (!sim) return; lastPointerFrame = lastActivity = sim.frame; sim.push(x, y); if (!paused) start(); },
			endStroke() { if (sim) sim.endStroke(); },
			replay() { paused = false; fresh(); },
			clear() { paused = false; fresh(); },
			pause() { paused = true; stop(); },
			resume() { paused = false; start(); },
			render,
			getState() { return { count: sim ? sim.count : 0, attractors: sim ? sim.attractors : 0, running, paused, inked }; },
			renderStill(target, outW, outH, q) {
				if (!sim) return;
				const c = target.getContext("2d");
				if (cfg.background && cfg.background !== "transparent") { c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = cfg.background; c.fillRect(0, 0, outW, outH); }
				renderInk(c, outW, outH, (cc) => { cc.save(); cc.scale(outW / w, outH / h); drawSkeleton(cc, sim, ensureWidths(), cfg); cc.restore(); }, cfg.ink, cfg.stamp, cfg.lineBreaks, cfg.lineWeight * sim.S, q || 1, buffers);
			},
			sim: () => sim,
		};
	}

	const API = {
		createSim, createEngine, computeWidths, coilSegments,
		stampPasses, drawSkeleton, renderInk, renderInkTiled, stampMargin, tilePlan, PRINT_TILE, worldScale, mulberry32, vnoise, parseRGB,
		GROWTH_KEYS, PATTERNS,
		CONST: { STEP, MAX_TURN, NOISE_BEND, NOISE_FREQ, FORWARD_DOT, TRAIL_STEP, TRAIL_TURN, ATTR_TTL, SPAWN_CLEARANCE, CELL_ATTR_CAP, BRANCH_CHANCE, SETTLE, COIL_GROWTH, ITER_PER_FRAME, TOOL_DENSITY_AREA, SUPERSAMPLE, REF_WEIGHT, STAMP_BLUR_MULT, STAMP_CUT, BREAK_BLUR_MULT, CUT_A, CUT_B, CUT_C_BLUR, CUT_C },
	};
	if (typeof module !== "undefined" && module.exports) module.exports = API;
	if (global) global.SUPERMEGA_RHIZOME = API;
})(typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : null));
