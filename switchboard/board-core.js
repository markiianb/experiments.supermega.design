/* =============================================================================
   Switchboard — engine
   -----------------------------------------------------------------------------
   A field of marks wired to each other, rasterised one bit at a time.

   The grammar comes from a measured teardown of an unattributed loop found on
   are.na (`sys-1.gif`, block 29902508 — see
   50-Website/Research/Arena-Sys-1-Graph-Loop-Teardown.md). What that loop taught
   us, and what this engine keeps:

     · a coarse grid. The reference draws 200 x 150 and blows it up 4x. Every
       length here is in FIELD UNITS with the field 150 units tall, so the
       reference's own numbers transfer: marks 10-25 units wide, orbit radii
       27-62, speed 60 units/second.
     · one speed. Every node in the reference moves at 2.99 px/frame with a
       standard deviation of 0.018 across the whole piece — the variety is in
       curvature, never in pace. `orbit` keeps that law exactly, and `orrery`
       keeps it around a shared centre.
     · weight as density. In two colours a line can only say "far" by thinning
       out, so an edge carries a weight and the dither turns it into stipple.

   Everything else is ours: eight motion logics, six wiring rules, four routes,
   eight marks, the travelling signal, the grain modes, the cursor.

   Coverage first, pixels second. Marks and wires accumulate into a Float32
   coverage field; one pass turns coverage into ink through the chosen dither.
   That is why crossings darken, why every grain mode is free, and why the
   1-bit and greyscale renders are the same drawing.

   Pure part runs in Node; createEngine(canvas) owns the pixels.
   One global, SUPERMEGA_SWITCHBOARD; classic script; file://.
   ========================================================================== */
const switchboardRuntime = function switchboardRuntime(global) {
  "use strict";

  const TAU = Math.PI * 2;
  const FIELD_H = 150;                        // the field is always 150 units tall
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

  const MARKS = ["rect", "square", "dot", "ring", "cross", "bar", "chip", "tick"];
  const WIRINGS = ["all", "near", "knn", "chain", "hub", "gabriel"];
  const MOTIONS = ["orbit", "wander", "flock", "relax", "orrery", "lissajous", "lattice", "stream"];
  const ROUTES = ["direct", "step", "elbow", "arc"];
  const WEIGHTS = ["even", "random", "short", "long", "depth", "motion"];
  const DITHERS = ["flat", "bayer2", "bayer4", "bayer8", "noise", "scan"];
  const BOUNDS = ["free", "bounce", "wrap", "gather"];
  const CURSORS = ["off", "attract", "repel", "lift"];
  const RENDERS = ["bit", "tone"];
  /* The modes whose position is a closed form of t: they scrub, they export at
     any phase, and with loopSafe they close the loop exactly. The rest are
     integrated, so they only exist forward in time. */
  const CLOSED_FORM = ["orbit", "orrery", "lissajous"];
  const isClosedForm = (motion) => CLOSED_FORM.includes(motion);

  function mulberry(seed) {
    let a = (seed >>> 0) || 1;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  /* A stable hash per pair, so a "random" edge weight is a property of the
     edge and not of the frame it was drawn in. */
  function pairHash(a, b, seed) {
    let h = Math.imul(a + 1, 0x27d4eb2d) ^ Math.imul(b + 1, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h ^= h >>> 13;
    return ((h >>> 0) % 100000) / 100000;
  }
  function hexToRgb(hex) {
    const n = parseInt(String(hex).replace("#", ""), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  /* ---------- the field ----------
     Height is fixed at 150 units; width follows the ARTBOARD's aspect. Every
     position, size, radius and speed in this engine is in these units.

     The aspect comes from the canvas, never from a field of our own: the
     shell's Setup rows size the artboard, and a second frame control inside the
     tool would be a second owner of the same decision. */
  function fieldSize(config, stageAspect) {
    const aspect = stageAspect > 0 ? stageAspect : 4 / 3;
    return { aspect, height: FIELD_H, width: FIELD_H * aspect };
  }

  /* ---------- the nodes ----------
     One deal per seed. Each node carries every parameter every motion mode
     could want, so switching modes re-reads the same deal instead of
     re-dealing it: the field keeps its character when the logic changes. */
  function buildNodes(config, field) {
    const size = field || fieldSize(config, 4 / 3);
    const random = mulberry(config.seed);
    const count = Math.max(2, Math.round(config.nodes));
    const speed = config.speed;
    const out = [];
    for (let i = 0; i < count; i += 1) {
      const roll = [random(), random(), random(), random(), random(), random(), random(), random()];
      // The reference's marks are 10-25 units wide and 6-12 tall, per-node constant.
      const spread = 1 + (roll[2] - 0.5) * 2 * config.variance;
      const w = clamp(15 * config.size * spread, 3, 90);
      const h = clamp(9 * config.size * (1 + (roll[3] - 0.5) * config.variance), 2, 60);
      const heading = roll[4] * TAU;
      // curvature, not pace: one speed, a turn rate per node (the reference's law)
      const turnBase = TAU / lerp(9, 2.2, roll[5]);            // turns per second at curl 1
      const sign = config.swirl === "mixed" ? (roll[6] < 0.5 ? -1 : 1) : 1;
      out.push({
        index: i,
        x: roll[0] * size.width,
        y: roll[1] * size.height,
        w, h,
        heading,
        turn: sign * turnBase * Math.max(0.0001, config.curl),
        depth: roll[7],                                        // fake z, only when weight = depth
        phase: roll[4] * TAU,
        // lissajous
        fx: 1 + Math.floor(roll[5] * 3),
        fy: 1 + Math.floor(roll[6] * 3),
        ax: lerp(0.18, 0.46, roll[2]) * size.width,
        ay: lerp(0.18, 0.46, roll[3]) * size.height,
        px: roll[0] * TAU,
        py: roll[1] * TAU,
        // orrery: a true circle seen at a tilt, so the ring may reach as wide
        // as the frame allows once the 0.62 squash is paid for
        ring: lerp(0.18, 1, roll[1]) * Math.min(size.width / 2, size.height / 2 / 0.62),
        // live state, used by the integrated modes
        vx: Math.cos(heading) * speed,
        vy: Math.sin(heading) * speed,
        cell: null, from: null, to: null, hop: roll[7],
      });
    }
    // orbit: put the circle's centre where the node's own heading implies it,
    // so a node starts where it was dealt rather than where its orbit says.
    for (const node of out) {
      const radius = speed / Math.abs(node.turn);
      node.radius = radius;
      node.cx = node.x - Math.cos(node.heading - Math.sign(node.turn) * Math.PI / 2) * radius;
      node.cy = node.y - Math.sin(node.heading - Math.sign(node.turn) * Math.PI / 2) * radius;
      node.a0 = Math.atan2(node.y - node.cy, node.x - node.cx);
    }
    return out;
  }

  /* loopSafe: round every period to a whole number of loops, so a recording
     closes. Only the closed-form modes can promise it. */
  function harmonics(nodes, config) {
    if (!config.loopSafe || !isClosedForm(config.motion)) return nodes;
    const loop = config.loop;
    for (const node of nodes) {
      const turns = Math.max(1, Math.round((Math.abs(node.turn) * loop) / TAU));
      node.turn = Math.sign(node.turn) * ((turns * TAU) / loop);
      node.radius = config.speed / Math.abs(node.turn);
      node.ringTurns = Math.max(1, Math.round(((config.speed / node.ring) * loop) / TAU));
    }
    return nodes;
  }

  /* ---------- where everyone is at time t ---------- */
  function positionsAt(nodes, config, t, field) {
    const size = field || fieldSize(config, 4 / 3);
    const loop = config.loop;
    for (const node of nodes) {
      if (config.motion === "orbit") {
        const a = node.a0 + node.turn * t;
        node.x = node.cx + node.radius * Math.cos(a);
        node.y = node.cy + node.radius * Math.sin(a);
        node.vx = -Math.sin(a) * config.speed * Math.sign(node.turn);
        node.vy = Math.cos(a) * config.speed * Math.sign(node.turn);
      } else if (config.motion === "orrery") {
        // one shared centre, one linear speed: the outer ring is the slow one
        const omega = config.loopSafe && node.ringTurns
          ? (node.ringTurns * TAU) / loop * Math.sign(node.turn)
          : (config.speed / node.ring) * Math.sign(node.turn);
        const a = node.phase + omega * t;
        node.x = size.width / 2 + node.ring * Math.cos(a);
        node.y = size.height / 2 + node.ring * Math.sin(a) * 0.62;   // a shallow tilt
        node.vx = -Math.sin(a) * node.ring * omega;
        node.vy = Math.cos(a) * node.ring * omega * 0.62;
      } else {
        const wx = (TAU * node.fx) / loop;
        const wy = (TAU * node.fy) / loop;
        node.x = size.width / 2 + node.ax * Math.sin(wx * t + node.px);
        node.y = size.height / 2 + node.ay * Math.sin(wy * t + node.py);
        node.vx = node.ax * wx * Math.cos(wx * t + node.px);
        node.vy = node.ay * wy * Math.cos(wy * t + node.py);
      }
    }
    return nodes;
  }

  /* A cheap smooth field: three sines, no noise dependency, deterministic. */
  const wave = (x, y, t, k) => Math.sin(x * 0.031 * k + t * 0.7) + Math.sin(y * 0.027 * k - t * 0.53) + Math.sin((x + y) * 0.019 * k + t * 0.31);

  /* ---------- the integrated modes ---------- */
  function integrate(nodes, config, dt, t, field) {
    const size = field || fieldSize(config, 4 / 3);
    const speed = config.speed;
    const step = Math.min(dt, 0.05);
    if (config.motion === "wander") {
      for (const node of nodes) {
        node.heading += wave(node.x, node.y, t + node.index, 1) * config.wander * step * 1.6;
        node.vx = Math.cos(node.heading) * speed;
        node.vy = Math.sin(node.heading) * speed;
      }
    } else if (config.motion === "flock") {
      const near = size.height * 0.28;
      for (const node of nodes) {
        let ax = 0, ay = 0, cx = 0, cy = 0, hx = 0, hy = 0, n = 0;
        for (const other of nodes) {
          if (other === node) continue;
          const dx = other.x - node.x, dy = other.y - node.y;
          const d = Math.hypot(dx, dy);
          if (d > near || d < 1e-4) continue;
          n += 1; cx += other.x; cy += other.y;
          hx += other.vx; hy += other.vy;
          ax -= (dx / d) * (1 - d / near);
          ay -= (dy / d) * (1 - d / near);
        }
        if (n) {
          const toCentre = Math.atan2(cy / n - node.y, cx / n - node.x);
          const toHerd = Math.atan2(hy, hx);
          const away = Math.atan2(ay, ax);
          const turnTo = (target, gain) => {
            let delta = ((target - node.heading + Math.PI * 3) % TAU) - Math.PI;
            node.heading += delta * clamp(gain * step * 3, 0, 0.6);
          };
          turnTo(toCentre, config.cohesion);
          turnTo(toHerd, config.cohesion * 0.7);
          turnTo(away, config.separation);
        }
        node.vx = Math.cos(node.heading) * speed;
        node.vy = Math.sin(node.heading) * speed;
      }
    } else if (config.motion === "relax") {
      // the wires are springs and the marks push each other apart: the field
      // settles into something you could point at
      const rest = size.height * 0.26;
      for (const node of nodes) {
        let fx = 0, fy = 0;
        for (const other of nodes) {
          if (other === node) continue;
          const dx = node.x - other.x, dy = node.y - other.y;
          const d = Math.max(4, Math.hypot(dx, dy));
          fx += (dx / d) * (rest * rest) / (d * d) * 40;
          fy += (dy / d) * (rest * rest) / (d * d) * 40;
          const pull = (d - rest) * config.tension * 0.5;
          fx -= (dx / d) * pull;
          fy -= (dy / d) * pull;
        }
        fx += (size.width / 2 - node.x) * 0.25;
        fy += (size.height / 2 - node.y) * 0.25;
        node.vx = (node.vx + fx * step) * 0.86;
        node.vy = (node.vy + fy * step) * 0.86;
        const v = Math.hypot(node.vx, node.vy);
        const cap = speed * 2.2;
        if (v > cap) { node.vx *= cap / v; node.vy *= cap / v; }
      }
    } else if (config.motion === "lattice") {
      // marks hold a cell and hop to a neighbour: a board being re-patched
      const cell = size.height / 9;
      for (const node of nodes) {
        if (!node.to) {
          node.from = { x: Math.round(node.x / cell) * cell, y: Math.round(node.y / cell) * cell };
          node.to = node.from;
          node.hop = 0;
        }
        node.hop += step * (speed / 60) * 1.4;
        if (node.hop >= 1) {
          node.hop = 0;
          node.from = node.to;
          const dir = Math.floor(mulberry(node.index * 7919 + Math.floor(t * 3))() * 4);
          const dx = dir === 0 ? cell : dir === 1 ? -cell : 0;
          const dy = dir === 2 ? cell : dir === 3 ? -cell : 0;
          node.to = {
            x: clamp(node.from.x + dx, cell, size.width - cell),
            y: clamp(node.from.y + dy, cell, size.height - cell),
          };
        }
        const e = smooth(clamp(node.hop * 1.8, 0, 1));
        node.x = lerp(node.from.x, node.to.x, e);
        node.y = lerp(node.from.y, node.to.y, e);
        node.vx = (node.to.x - node.from.x) * e;
        node.vy = (node.to.y - node.from.y) * e;
      }
      return nodes;                                   // lattice sets position itself
    } else if (config.motion === "stream") {
      /* One flow for everybody: the curl of a three-sine potential, which is
         divergence-free and therefore never pools. Normalising it to a
         constant speed would destroy that and knot every node onto the
         stagnation points — it did, in the first cut. */
      for (const node of nodes) {
        const h = 2;
        const dpdy = (wave(node.x, node.y + h, t, 1) - wave(node.x, node.y - h, t, 1)) / (2 * h);
        const dpdx = (wave(node.x + h, node.y, t, 1) - wave(node.x - h, node.y, t, 1)) / (2 * h);
        node.vx = dpdy * speed * 20;
        node.vy = -dpdx * speed * 20;
        node.heading = Math.atan2(node.vy, node.vx);
      }
    }
    for (const node of nodes) {
      node.x += node.vx * step;
      node.y += node.vy * step;
      applyBounds(node, config, size);
    }
    return nodes;
  }

  function applyBounds(node, config, size) {
    const margin = Math.max(node.w, node.h) / 2;
    if (config.bounds === "wrap") {
      if (node.x < -margin) node.x += size.width + margin * 2;
      if (node.x > size.width + margin) node.x -= size.width + margin * 2;
      if (node.y < -margin) node.y += size.height + margin * 2;
      if (node.y > size.height + margin) node.y -= size.height + margin * 2;
    } else if (config.bounds === "bounce") {
      if (node.x < margin || node.x > size.width - margin) {
        node.x = clamp(node.x, margin, size.width - margin);
        node.vx *= -1; node.heading = Math.atan2(node.vy, node.vx);
      }
      if (node.y < margin || node.y > size.height - margin) {
        node.y = clamp(node.y, margin, size.height - margin);
        node.vy *= -1; node.heading = Math.atan2(node.vy, node.vx);
      }
    } else if (config.bounds === "gather") {
      /* A pull on the POSITION, not on the heading: `stream` rewrites its
         velocity from the flow field every frame, so a heading nudge would be
         overwritten before it moved anybody. */
      const dx = size.width / 2 - node.x, dy = size.height / 2 - node.y;
      const d = Math.hypot(dx, dy);
      const reach = size.height * 0.45;
      if (d > reach && d > 1e-4) {
        const pull = clamp((d - reach) / reach, 0, 1);
        node.x += (dx / d) * pull * reach * 0.06;
        node.y += (dy / d) * pull * reach * 0.06;
        node.heading += (((Math.atan2(dy, dx) - node.heading + Math.PI * 3) % TAU) - Math.PI) * clamp(pull * 0.1, 0, 0.25);
      }
    }
    // "free" lets them leave, exactly as the reference does
  }

  /* ---------- the cursor is a lens ----------
     A displacement applied after the motion, so it works the same on a closed
     form and on an integrated one. `lift` moves nothing and brightens instead. */
  function applyCursor(nodes, config, pointer) {
    if (!pointer || config.cursor === "off" || config.force <= 0) {
      for (const node of nodes) node.lift = 0;
      return nodes;
    }
    for (const node of nodes) {
      const dx = node.x - pointer.x, dy = node.y - pointer.y;
      const d = Math.hypot(dx, dy);
      const falloff = clamp(1 - d / config.radius, 0, 1);
      const pull = falloff * falloff;
      node.lift = config.cursor === "lift" ? pull : 0;
      if (config.cursor === "attract" || config.cursor === "repel") {
        // An attraction that can overshoot the pointer is a repulsion with
        // extra steps: cap the pull at the distance it has to travel.
        const reach = pull * config.force * config.radius * 0.5;
        const push = config.cursor === "attract" ? -Math.min(reach, d * 0.9) : reach;
        if (d > 1e-3) { node.x += (dx / d) * push; node.y += (dy / d) * push; }
      }
    }
    return nodes;
  }

  /* ---------- wiring ----------
     Six rules for what counts as a relationship. `all` is the reference's
     complete graph; the other five are the reasons we built a tool. */
  function wire(nodes, config, field) {
    const size = field || fieldSize(config, 4 / 3);
    const diagonal = Math.hypot(size.width, size.height);
    const cap = config.span >= 2 ? Infinity : config.span * diagonal;
    const edges = [];
    const push = (a, b) => {
      const d = Math.hypot(nodes[a].x - nodes[b].x, nodes[a].y - nodes[b].y);
      if (d > cap) return;
      edges.push({ a, b, d });
    };
    const n = nodes.length;
    if (config.wiring === "all") {
      for (let i = 0; i < n; i += 1) for (let j = i + 1; j < n; j += 1) push(i, j);
    } else if (config.wiring === "near") {
      for (let i = 0; i < n; i += 1) {
        for (let j = i + 1; j < n; j += 1) {
          if (Math.hypot(nodes[i].x - nodes[j].x, nodes[i].y - nodes[j].y) <= config.reach) push(i, j);
        }
      }
    } else if (config.wiring === "knn") {
      const seen = new Set();
      for (let i = 0; i < n; i += 1) {
        const order = [];
        for (let j = 0; j < n; j += 1) {
          if (j !== i) order.push([Math.hypot(nodes[i].x - nodes[j].x, nodes[i].y - nodes[j].y), j]);
        }
        order.sort((p, q) => p[0] - q[0]);
        for (let k = 0; k < Math.min(config.neighbours, order.length); k += 1) {
          const j = order[k][1];
          const key = i < j ? `${i}:${j}` : `${j}:${i}`;
          if (seen.has(key)) continue;
          seen.add(key);
          push(Math.min(i, j), Math.max(i, j));
        }
      }
    } else if (config.wiring === "chain") {
      const left = nodes.map((_, i) => i);
      let current = left.shift();
      while (left.length) {
        let best = 0;
        for (let k = 1; k < left.length; k += 1) {
          const dk = Math.hypot(nodes[current].x - nodes[left[k]].x, nodes[current].y - nodes[left[k]].y);
          const db = Math.hypot(nodes[current].x - nodes[left[best]].x, nodes[current].y - nodes[left[best]].y);
          if (dk < db) best = k;
        }
        const next = left.splice(best, 1)[0];
        push(Math.min(current, next), Math.max(current, next));
        current = next;
      }
    } else if (config.wiring === "hub") {
      const hubs = [];
      for (let i = 0; i < Math.min(config.hubs, n); i += 1) hubs.push(i);
      for (let i = 0; i < hubs.length; i += 1) {
        for (let j = i + 1; j < hubs.length; j += 1) push(hubs[i], hubs[j]);
      }
      for (let i = hubs.length; i < n; i += 1) {
        let best = hubs[0];
        for (const hub of hubs) {
          if (Math.hypot(nodes[i].x - nodes[hub].x, nodes[i].y - nodes[hub].y)
            < Math.hypot(nodes[i].x - nodes[best].x, nodes[i].y - nodes[best].y)) best = hub;
        }
        push(Math.min(i, best), Math.max(i, best));
      }
    } else {
      // gabriel: a and b are wired when nobody stands inside the circle whose
      // diameter is ab. A proximity graph that reads as structure, not soup.
      for (let i = 0; i < n; i += 1) {
        for (let j = i + 1; j < n; j += 1) {
          const mx = (nodes[i].x + nodes[j].x) / 2, my = (nodes[i].y + nodes[j].y) / 2;
          const r2 = ((nodes[i].x - nodes[j].x) ** 2 + (nodes[i].y - nodes[j].y) ** 2) / 4;
          let clear = true;
          for (let k = 0; k < n && clear; k += 1) {
            if (k === i || k === j) continue;
            if ((nodes[k].x - mx) ** 2 + (nodes[k].y - my) ** 2 < r2) clear = false;
          }
          if (clear) push(i, j);
        }
      }
    }
    // weight: what an edge is allowed to say in two colours
    let longest = 1;
    for (const edge of edges) longest = Math.max(longest, edge.d);
    for (const edge of edges) {
      const a = nodes[edge.a], b = nodes[edge.b];
      let w = 1;
      if (config.weight === "random") w = pairHash(edge.a, edge.b, config.seed);
      else if (config.weight === "short") w = 1 - edge.d / longest;
      else if (config.weight === "long") w = edge.d / longest;
      else if (config.weight === "depth") w = 1 - (a.depth + b.depth) / 2;
      else if (config.weight === "motion") {
        const rel = Math.hypot(a.vx - b.vx, a.vy - b.vy);
        w = clamp(rel / (config.speed * 2.4), 0, 1);
      }
      const lifted = Math.max(a.lift || 0, b.lift || 0);
      edge.w = clamp(lerp(1 - config.spread, 1, w) + lifted * 0.9, 0, 1);
    }
    return edges;
  }

  /* ---------- routes ----------
     The shape of a relationship on the board. A straight line is the
     reference; step and elbow are how a circuit says the same thing. */
  function routePoints(a, b, config, key) {
    const ax = a.x, ay = a.y, bx = b.x, by = b.y;
    if (config.route === "step") {
      return Math.abs(bx - ax) > Math.abs(by - ay)
        ? [[ax, ay], [bx, ay], [bx, by]]
        : [[ax, ay], [ax, by], [bx, by]];
    }
    if (config.route === "elbow") {
      const dx = bx - ax, dy = by - ay;
      const run = Math.min(Math.abs(dx), Math.abs(dy));
      const mx = ax + Math.sign(dx) * run;
      const my = ay + Math.sign(dy) * run;
      return Math.abs(dx) > Math.abs(dy) ? [[ax, ay], [mx, my], [bx, by]] : [[ax, ay], [mx, my], [bx, by]];
    }
    if (config.route === "arc") {
      const mx = (ax + bx) / 2, my = (ay + by) / 2;
      const nx = -(by - ay), ny = bx - ax;
      const len = Math.max(1e-4, Math.hypot(nx, ny));
      const side = key % 2 === 0 ? 1 : -1;
      const cx = mx + (nx / len) * config.bow * len * 0.28 * side;
      const cy = my + (ny / len) * config.bow * len * 0.28 * side;
      const points = [];
      const steps = 14;
      for (let s = 0; s <= steps; s += 1) {
        const t = s / steps;
        const u = 1 - t;
        points.push([u * u * ax + 2 * u * t * cx + t * t * bx, u * u * ay + 2 * u * t * cy + t * t * by]);
      }
      return points;
    }
    return [[ax, ay], [bx, by]];
  }

  /* ---------- the coverage field ----------
     Everything draws into one Float32 buffer of 0..1 coverage. Ink is decided
     once, at the end, which is what makes the grain modes interchangeable. */
  function createCoverage(width, height) {
    return { data: new Float32Array(width * height), height, width };
  }
  function over(field, x, y, value) {
    if (x < 0 || y < 0 || x >= field.width || y >= field.height) return;
    const i = y * field.width + x;
    field.data[i] = field.data[i] + value * (1 - field.data[i]);
  }
  function segment(field, x0, y0, x1, y1, value, thickness) {
    const dx = x1 - x0, dy = y1 - y0;
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy))));
    const t = Math.max(1, Math.round(thickness));
    for (let s = 0; s <= steps; s += 1) {
      const x = Math.round(x0 + (dx * s) / steps);
      const y = Math.round(y0 + (dy * s) / steps);
      if (t === 1) { over(field, x, y, value); continue; }
      const half = Math.floor(t / 2);
      for (let oy = -half; oy <= t - 1 - half; oy += 1) {
        for (let ox = -half; ox <= t - 1 - half; ox += 1) over(field, x + ox, y + oy, value);
      }
    }
  }
  function markShape(field, node, kind, scale, grow) {
    const swell = grow === undefined ? 1 : grow;
    const w = Math.max(1, Math.round(node.w * scale * swell));
    const h = Math.max(1, Math.round(node.h * scale * swell));
    const cx = Math.round(node.x * scale);
    const cy = Math.round(node.y * scale);
    const box = (x0, y0, x1, y1) => {
      for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) over(field, x, y, 1);
    };
    const half = { w: Math.floor(w / 2), h: Math.floor(h / 2) };
    if (kind === "rect" || kind === "chip") {
      box(cx - half.w, cy - half.h, cx - half.w + w - 1, cy - half.h + h - 1);
      if (kind === "chip") {                                   // a corner bitten out
        const bite = Math.max(1, Math.round(Math.min(w, h) / 3));
        for (let y = 0; y < bite; y += 1) {
          for (let x = 0; x < bite - y; x += 1) {
            const py = cy - half.h + y;
            const px = cx - half.w + w - 1 - x;
            if (px < 0 || py < 0 || px >= field.width || py >= field.height) continue;
            field.data[py * field.width + px] = 0;
          }
        }
      }
    } else if (kind === "square") {
      const s = Math.max(1, Math.round((w + h) / 2));
      box(cx - (s >> 1), cy - (s >> 1), cx - (s >> 1) + s - 1, cy - (s >> 1) + s - 1);
    } else if (kind === "dot" || kind === "ring") {
      const r = Math.max(1, Math.round((w + h) / 4));
      for (let y = -r; y <= r; y += 1) {
        for (let x = -r; x <= r; x += 1) {
          const d = Math.hypot(x, y);
          if (d > r) continue;
          if (kind === "ring" && d < r - Math.max(1, r / 3)) continue;
          over(field, cx + x, cy + y, 1);
        }
      }
    } else if (kind === "cross") {
      const t = Math.max(1, Math.round(h / 3));
      box(cx - half.w, cy - (t >> 1), cx + half.w, cy - (t >> 1) + t - 1);
      box(cx - (t >> 1), cy - half.w, cx - (t >> 1) + t - 1, cy + half.w);
    } else if (kind === "bar") {
      const t = Math.max(1, Math.round(h / 2));
      box(cx - half.w, cy - (t >> 1), cx + half.w, cy - (t >> 1) + t - 1);
    } else {                                                   // tick
      const t = Math.max(1, Math.round(w / 5));
      box(cx - (t >> 1), cy - half.w, cx - (t >> 1) + t - 1, cy + half.w);
    }
  }

  /* ---------- the drawing ----------
     Wires first, marks over them — the reference's stacking, and the reason a
     mark reads as solid while the mesh behind it does not. */
  function paint(field, nodes, edges, config, scale, time) {
    field.data.fill(0);
    const thickness = config.line;
    for (let e = 0; e < edges.length; e += 1) {
      const edge = edges[e];
      const points = routePoints(nodes[edge.a], nodes[edge.b], config, e);
      const lengths = [];
      let total = 0;
      for (let p = 1; p < points.length; p += 1) {
        const l = Math.hypot(points[p][0] - points[p - 1][0], points[p][1] - points[p - 1][1]);
        lengths.push(l); total += l;
      }
      for (let p = 1; p < points.length; p += 1) {
        segment(field,
          points[p - 1][0] * scale, points[p - 1][1] * scale,
          points[p][0] * scale, points[p][1] * scale,
          edge.w, thickness);
      }
      /* the signal: a lit run travelling the wire. The reference has no such
         thing — a GIF cannot say which way a relationship points. */
      if (config.signal > 0 && total > 1) {
        const offset = pairHash(edge.a, edge.b, config.seed + 91);
        const head = ((time * config.signalRate * 0.35 + offset) % 1 + 1) % 1;
        const tail = Math.max(0.01, config.signalLength);
        let walked = 0;
        for (let p = 1; p < points.length; p += 1) {
          const l = lengths[p - 1];
          const steps = Math.max(1, Math.ceil(l * scale));
          for (let s = 0; s <= steps; s += 1) {
            const along = (walked + (l * s) / steps) / total;
            let delta = head - along;
            if (delta < 0) delta += 1;
            if (delta > tail) continue;
            const strength = (1 - delta / tail) * config.signal;
            const t = s / steps;
            segment(field,
              lerp(points[p - 1][0], points[p][0], t) * scale,
              lerp(points[p - 1][1], points[p][1], t) * scale,
              lerp(points[p - 1][0], points[p][0], t) * scale,
              lerp(points[p - 1][1], points[p][1], t) * scale,
              strength, thickness);
          }
          walked += l;
        }
      }
    }
    for (const node of nodes) markShape(field, node, config.mark, scale, 1 + (node.lift || 0) * 0.6);
    return field;
  }

  /* ---------- coverage becomes ink ----------
     One threshold per cell. `flat` is a plain 50% cut, the Bayer matrices are
     ordered dithers, `noise` is a stable hash, `scan` thresholds by row.
     In `tone` there is no threshold at all: coverage lerps the two colours. */
  /* B(2n) = [[4B, 4B+2], [4B+3, 4B+1]] — the ordered dither, built once. */
  function bayer(order) {
    let matrix = [[0]];
    for (let size = 1; size < order; size *= 2) {
      const next = [];
      for (let y = 0; y < size * 2; y += 1) next.push(new Array(size * 2));
      for (let y = 0; y < size; y += 1) {
        for (let x = 0; x < size; x += 1) {
          const v = matrix[y][x] * 4;
          next[y][x] = v;
          next[y][x + size] = v + 2;
          next[y + size][x] = v + 3;
          next[y + size][x + size] = v + 1;
        }
      }
      matrix = next;
    }
    return matrix.flat();
  }
  const BAYER2 = bayer(2);
  const BAYER4 = bayer(4);
  const BAYER8 = bayer(8);
  function threshold(mode, x, y) {
    if (mode === "bayer2") return (BAYER2[(y % 2) * 2 + (x % 2)] + 0.5) / 4;
    if (mode === "bayer4") return (BAYER4[(y % 4) * 4 + (x % 4)] + 0.5) / 16;
    if (mode === "bayer8") return (BAYER8[(y % 8) * 8 + (x % 8)] + 0.5) / 64;
    if (mode === "noise") return pairHash(x, y, 1337);
    if (mode === "scan") return ((y % 3) + 0.5) / 3;
    return 0.5;
  }
  function develop(field, config, pixels) {
    const ground = hexToRgb(config.invert ? config.ink : config.ground);
    const ink = hexToRgb(config.invert ? config.ground : config.ink);
    const bit = config.render === "bit";
    for (let y = 0; y < field.height; y += 1) {
      for (let x = 0; x < field.width; x += 1) {
        const i = y * field.width + x;
        const coverage = field.data[i];
        let amount;
        if (bit) amount = coverage > threshold(config.dither, x, y) ? 1 : 0;
        else amount = clamp(coverage, 0, 1);
        const o = i * 4;
        pixels[o] = ground[0] + (ink[0] - ground[0]) * amount;
        pixels[o + 1] = ground[1] + (ink[1] - ground[1]) * amount;
        pixels[o + 2] = ground[2] + (ink[2] - ground[2]) * amount;
        pixels[o + 3] = 255;
      }
    }
    return pixels;
  }

  /* ---------- a whole frame, for anyone who wants one ----------
     Pure enough to run in a test: hand it a config and a size, get coverage. */
  function frameCoverage(config, width, height, time, pointer) {
    const field = fieldSize(config, width / height);
    const scale = height / field.height;
    const nodes = harmonics(buildNodes(config, field), config);
    if (isClosedForm(config.motion)) positionsAt(nodes, config, time, field);
    else {
      const step = 1 / 30;
      for (let t = 0; t < time; t += step) integrate(nodes, config, step, t, field);
    }
    applyCursor(nodes, config, pointer);
    const edges = wire(nodes, config, field);
    const coverage = createCoverage(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
    paint(coverage, nodes, edges, config, scale, time);
    return { coverage, edges, field, nodes };
  }

  /* ---------- the engine ---------- */
  function createEngine(canvas, options) {
    const settings = options || {};
    const context = canvas && canvas.getContext ? canvas.getContext("2d", { alpha: false }) : null;
    if (!context) return { available: false, destroy() {}, resize() {}, setConfig() {}, getState: () => ({ available: false, edges: 0, nodes: 0 }) };

    let config = null;
    let nodes = [];
    let edges = [];
    let field = { aspect: 4 / 3, height: FIELD_H, width: 200 };
    let coverage = createCoverage(1, 1);
    let image = null;
    let buffer = null;                                  // the offscreen grid
    let bufferContext = null;
    let cssW = 1, cssH = 1, gridW = 1, gridH = 1, scale = 1;
    let clock = 0, last = null, raf = 0, frozen = false;
    const pointer = { active: false, x: 0, y: 0 };

    function ensureBuffer(w, h) {
      if (buffer && buffer.width === w && buffer.height === h) return;
      buffer = document.createElement("canvas");
      buffer.width = w; buffer.height = h;
      bufferContext = buffer.getContext("2d", { alpha: false });
      coverage = createCoverage(w, h);
      image = bufferContext.createImageData(w, h);
    }

    /* Two owners of the canvas size, and only ever one at a time. `managed`
       means the shell's viewport owns it — it sizes the artboard from the Setup
       rows and the backing store from the device ratio and the render scale —
       so the engine READS and never assigns. Unmanaged (the standalone
       artifact) the engine owns both.

       clientWidth, not getBoundingClientRect: the viewport puts a CSS transform
       on the wrapper, and a rect would report the ZOOMED size. */
    function resize() {
      if (settings.managed) {
        cssW = Math.max(1, canvas.clientWidth || 1);
        cssH = Math.max(1, canvas.clientHeight || 1);
      } else {
        const rect = canvas.getBoundingClientRect();
        cssW = Math.max(1, Math.round(rect.width || canvas.clientWidth || 800));
        cssH = Math.max(1, Math.round(rect.height || canvas.clientHeight || 600));
        const ratio = Math.min(2, global.devicePixelRatio || 1);
        canvas.width = Math.round(cssW * ratio);
        canvas.height = Math.round(cssH * ratio);
      }
      const pixel = config ? Math.max(1, Math.round(config.pixel)) : 4;
      gridW = Math.max(8, Math.round(cssW / pixel));
      gridH = Math.max(8, Math.round(cssH / pixel));
      ensureBuffer(gridW, gridH);
      field = fieldSize(config || { frame: "stage" }, cssW / cssH);
      scale = gridH / field.height;
      context.imageSmoothingEnabled = false;
    }

    function deal() {
      if (!config) return;
      nodes = harmonics(buildNodes(config, field), config);
      if (!isClosedForm(config.motion)) {
        // an integrated field starts where it was dealt, not at the origin
        for (const node of nodes) {
          node.vx = Math.cos(node.heading) * config.speed;
          node.vy = Math.sin(node.heading) * config.speed;
        }
      }
    }

    function step(dt, time) {
      if (isClosedForm(config.motion)) positionsAt(nodes, config, time, field);
      else if (!frozen) integrate(nodes, config, dt, time, field);
      applyCursor(nodes, config, pointer.active ? pointer : null);
      edges = wire(nodes, config, field);
    }

    function draw(time) {
      paint(coverage, nodes, edges, config, scale, time);
      develop(coverage, config, image.data);
      bufferContext.putImageData(image, 0, 0);
      context.imageSmoothingEnabled = false;
      context.drawImage(buffer, 0, 0, canvas.width, canvas.height);
    }

    /* The shell's transport owns the clock (KTD10): the page hands us a time,
       we take the interval from it. An engine that kept its own clock would
       fight the scrub bar and drift away from a recording. */
    function frame(seconds) {
      if (!config) return;
      const dt = last === null ? 1 / 60 : Math.min(0.1, Math.max(0, seconds - last));
      last = seconds;
      clock = seconds;
      step(dt, seconds);
      draw(seconds);
    }
    /* Only the standalone artifact runs its own loop; the tool never calls it. */
    function start() {
      if (raf) return;
      const spin = (now) => { raf = global.requestAnimationFrame(spin); frame(now / 1000); };
      raf = global.requestAnimationFrame(spin);
    }
    function stop() { if (raf) { global.cancelAnimationFrame(raf); raf = 0; } }

    return Object.freeze({
      available: true,
      setConfig(next) {
        const reseed = !config
          || config.seed !== next.seed || config.nodes !== next.nodes || config.size !== next.size
          || config.variance !== next.variance || config.frame !== next.frame
          || config.speed !== next.speed || config.curl !== next.curl || config.swirl !== next.swirl
          || config.motion !== next.motion || config.loop !== next.loop || config.loopSafe !== next.loopSafe;
        const regrid = !config || config.pixel !== next.pixel || config.frame !== next.frame;
        config = next;
        if (regrid) resize();
        field = fieldSize(config, cssW / cssH);
        scale = gridH / field.height;
        if (reseed) deal();
        step(0, clock);
        draw(clock);
      },
      frame,
      setClock(seconds) { clock = seconds; last = null; },
      resize() { resize(); if (config) { deal(); step(0, clock); draw(clock); } },
      pointerMove(clientX, clientY) {
        const rect = canvas.getBoundingClientRect();
        pointer.active = true;
        pointer.x = ((clientX - rect.left) / Math.max(1, rect.width)) * field.width;
        pointer.y = ((clientY - rect.top) / Math.max(1, rect.height)) * field.height;
      },
      pointerLeave() { pointer.active = false; },
      pause() { frozen = true; },
      resume() { frozen = false; last = null; },
      paused: () => frozen,
      start, stop,
      renderAt(time) { if (!config) return; step(0, time); draw(time); },
      /* Export paints its own grid at the requested size: the artifact is not
         tied to the window the tool happens to be open in. */
      renderTo(target, width, height, time) {
        const pixel = Math.max(1, Math.round(config.pixel));
        const w = Math.max(8, Math.round(width / pixel));
        const h = Math.max(8, Math.round(height / pixel));
        const exportField = fieldSize(config, width / height);
        const exportCoverage = createCoverage(w, h);
        const localNodes = nodes.map((node) => ({ ...node }));
        paint(exportCoverage, localNodes, edges, config, h / exportField.height, time);
        const small = document.createElement("canvas");
        small.width = w; small.height = h;
        const smallContext = small.getContext("2d", { alpha: false });
        const pixels = smallContext.createImageData(w, h);
        develop(exportCoverage, config, pixels.data);
        smallContext.putImageData(pixels, 0, 0);
        target.width = Math.round(width); target.height = Math.round(height);
        const final = target.getContext("2d", { alpha: false });
        final.imageSmoothingEnabled = false;
        final.drawImage(small, 0, 0, target.width, target.height);
        return target;
      },
      exportPNG(multiplier) {
        const scaleOut = Math.max(1, Number(multiplier) || 1);
        const target = document.createElement("canvas");
        this.renderTo(target, cssW * scaleOut, cssH * scaleOut, clock);
        return {
          dataUrl: target.toDataURL("image/png"),
          filename: `switchboard-${config.motion}-${config.wiring}-${config.seed}-${scaleOut}x.png`,
          height: target.height,
          mimeType: "image/png",
          width: target.width,
        };
      },
      getState() {
        return {
          available: true,
          edges: edges.length,
          nodes: nodes.length,
          grid: `${gridW}x${gridH}`,
          paused: frozen,
          time: clock,
        };
      },
      destroy() { stop(); },
    });
  }

  /* ---------- standalone artifact ---------- */
  function exportHTML(config) {
    const json = JSON.stringify(config);
    return "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>Switchboard</title>\n"
      + `<style>html,body{margin:0;height:100%;background:${config.ground};overflow:hidden}canvas{position:fixed;inset:0;width:100%;height:100%;display:block;touch-action:none;image-rendering:pixelated}</style></head>\n<body>`
      + `<canvas id="sb"></canvas>\n<script>(${switchboardRuntime.toString()})(window);\n`
      + "const canvas=document.getElementById(\"sb\");const engine=SUPERMEGA_SWITCHBOARD.createEngine(canvas,{});\n"
      + `if(engine.available){engine.resize();engine.setConfig(${json});engine.start();\n`
      + "canvas.addEventListener(\"pointermove\",e=>engine.pointerMove(e.clientX,e.clientY));canvas.addEventListener(\"pointerleave\",()=>engine.pointerLeave());\n"
      + "addEventListener(\"resize\",()=>engine.resize());document.addEventListener(\"visibilitychange\",()=>document.hidden?engine.stop():engine.start());}\n"
      + "// Edit the JSON above, or call engine.setConfig({...}) with a full configuration at runtime.\n<\/script></body></html>\n";
  }

  global.SUPERMEGA_SWITCHBOARD = Object.freeze({
    BOUNDS: Object.freeze(BOUNDS.slice()),
    CURSORS: Object.freeze(CURSORS.slice()),
    DITHERS: Object.freeze(DITHERS.slice()),
    FIELD_H,
    MARKS: Object.freeze(MARKS.slice()),
    MOTIONS: Object.freeze(MOTIONS.slice()),
    RENDERS: Object.freeze(RENDERS.slice()),
    ROUTES: Object.freeze(ROUTES.slice()),
    WEIGHTS: Object.freeze(WEIGHTS.slice()),
    WIRINGS: Object.freeze(WIRINGS.slice()),
    applyBounds, applyCursor, buildNodes, createCoverage, createEngine,
    develop, exportHTML, fieldSize, frameCoverage, harmonics, integrate,
    isClosedForm, markShape, mulberry, pairHash, paint, positionsAt,
    routePoints, segment, threshold, wire,
  });
};
switchboardRuntime(typeof window !== "undefined" ? window : globalThis);
