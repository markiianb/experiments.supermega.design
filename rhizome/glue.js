/* =============================================================================
   Rhizome — page glue.

   The engine owns the canvas and the live simulation; the adapter owns the
   configuration; the shell owns the panel, the state, the export, the stage
   and the clock. What is left here is this tool and nothing else: the cursor
   (it paints — engine input, never configuration), the composer behind
   Randomise, the replay rule, the tiled print, and the reference figures.
   ========================================================================== */
(() => {
  const A = window.SUPERMEGA_INSTRUMENT_ADAPTERS.rhizome;
  const R = window.SUPERMEGA_RHIZOME;
  const shell = window.SUPERMEGA_INSTRUMENT_SHELL;
  const canvas = document.getElementById('c');
  const schema = A.schema;

  // The adapter applies a configuration while the shell is still booting,
  // before the rest of this file exists. Everything it reaches for is a slot
  // assigned later, never a const in the temporal dead zone.
  let controller = null;
  let viewport = null;
  let timeline = null;
  let recording = false;
  let quietUntil = 0;       // the print's own status line holds for a moment

  const engine = R.createEngine(canvas);
  // The board is the sim's world. The engine needs one before its first field.
  const boardSize = () => {
    const state = controller && controller.shellState;
    const width = state ? Number(state.get('canvas.width')) : 0;
    const height = state ? Number(state.get('canvas.height')) : 0;
    return { width: width > 0 ? width : schema.canvas.width, height: height > 0 ? height : schema.canvas.height };
  };
  engine.resizeTo(schema.canvas.width, schema.canvas.height, schema.canvas.width, schema.canvas.height);

  const held = () => Boolean(timeline && !timeline.transport.playing());

  /* ---------- the composer behind Randomise ----------
     The palettes are the schema's themes; the rest is the scene this tool
     composes, inside every field's bounds and weighted toward good fields. */
  const one = (list) => list[Math.floor(Math.random() * list.length)];
  const span = (lo, hi, p = 2) => Number((lo + Math.random() * (hi - lo)).toFixed(p));
  const chance = (p) => Math.random() < p;
  const randomVariant = () => ({
    ...one(Object.values(schema.theme)),
    pattern: one(['wander', 'wander', 'arc', 'scribble', 'spiral']),
    seed: 1 + Math.floor(Math.random() * 9999),
    density: span(600, 2600, 0), spread: span(50, 200, 0), depth: span(250, 800, 0),
    reach: span(34, 90, 0), bias: chance(0.3) ? span(0, 0.25) : span(0.3, 0.7), wander: span(0.5, 1.3),
    scale: span(0.45, 0.75), mainRoot: span(0.4, 1.8), lineWeight: span(0.14, 0.25),
    taper: span(-0.25, 0.4), coil: chance(0.5) ? span(0, 0.3) : span(0.4, 0.9),
    mycelium: chance(0.4) ? span(0, 0.25) : span(0.4, 0.9),
    stamp: span(0.06, 0.34), lineBreaks: chance(0.4) ? span(0, 0.06) : span(0.1, 0.4),
    autoSpeed: span(0.3, 0.8),
  });

  /* ---------- the replay rule ----------
     The sim is live: a growth value changes what is painted NEXT and a render
     value re-renders, so a single slider never wipes what you painted. A new
     scene grows from nothing: reseed, randomise, reset, clear; a new seed, or a
     new auto-draw pattern or speed (the pen's settings only show from the
     start: it stops once the field is full, and a change after that would do
     nothing you could see); or a whole scene arriving at once — a preset, a
     shared link, an undo of either. */
  const REPLAY = new Set(['reseed-renderer', 'randomize', 'reset-configuration', 'clear', 'restore']);
  let last = null;
  const sceneChanged = (c) => {
    if (!last) return true;
    if (c.seed !== last.seed || c.pattern !== last.pattern) return true;
    if (c.pattern !== 'off' && c.autoSpeed !== last.autoSpeed) return true;
    return R.GROWTH_KEYS.filter((key) => c[key] !== last[key]).length >= 3;
  };
  // A field grown while the transport is held settles straight to a still:
  // under reduced motion, or after a Replay pressed while paused.
  const settleIfHeld = () => { if (held()) { engine.pause(); engine.settle(); } };

  function applyConfiguration(c, action) {
    if (!engine.available) return;
    const replay = REPLAY.has(action) || sceneChanged(c);
    last = { ...c };
    engine.configure(c, { replay });
    if (replay) settleIfHeld();
    else if (held()) engine.pause();
  }

  /* ---------- the tool's own print ----------
     Kept beside the shell's Export because its sizes are the print's, not the
     screen's: 6000 and 8000 px, and Board × 2. Same renderer as the shell's
     export (renderPrint, stamped in tiles), so the two cannot drift apart. */
  function printSize(size) {
    const board = boardSize();
    if (size === 'viewport-2x') return { width: board.width * 2, height: board.height * 2, stamp: `board-${board.width * 2}x${board.height * 2}` };
    const edge = Number(size) || 4096;
    const landscape = board.width >= board.height;
    const width = landscape ? edge : Math.round((edge * board.width) / board.height);
    const height = landscape ? Math.round((edge * board.height) / board.width) : edge;
    return { width, height, stamp: `${edge}px-300dpi` };
  }
  function createArtifact(size) {
    const out = printSize(size);
    const filename = `supermega-rhizome-${out.stamp}.png`;
    quietUntil = performance.now() + 6000;
    if (controller) controller.status(`RENDERING · ${out.width} × ${out.height}`, 'active');
    const target = document.createElement('canvas');
    target.width = out.width;
    target.height = out.height;
    try {
      engine.renderPrint(target, out.width, out.height);
    } catch (error) {
      if (controller) controller.status(`EXPORT FAILED · ${error.message}`, 'alert');
      return { started: false, error: String(error && error.message), filename, width: out.width, height: out.height };
    }
    target.toBlob((blob) => {
      if (!controller) return;
      if (!blob) { controller.status('EXPORT FAILED · the browser could not encode the print', 'alert'); return; }
      shell.download(blob, filename, document);
      controller.status(`PNG READY · ${out.width} × ${out.height} · ${(blob.size / 1048576).toFixed(1)} MB`, 'neutral');
    }, 'image/png');
    return { started: true, filename, width: out.width, height: out.height, dpi: 300, mime: 'image/png' };
  }

  const adapter = A.create({
    applyConfiguration,
    createArtifact,
    clear: () => { engine.clear(); settleIfHeld(); return { cleared: true }; },
    hideControls: () => controller.setControls(false),
    nextVariant: () => randomVariant(),
    pause: () => { if (timeline) timeline.transport.pause(); engine.pause(); return { paused: true }; },
    resume: () => { if (timeline) timeline.transport.play(); engine.resume(); return { paused: false }; },
    showControls: () => controller.setControls(true),
  });
  if (!last) applyConfiguration(adapter.getConfiguration(), 'boot');

  /* ---------- the stage, the panel, the modules ---------- */
  const page = {
    bounds: boardSize,
    duration: () => (timeline ? timeline.transport.duration() : schema.timeline.duration),
    paper: () => adapter.getConfiguration().background,
    // An export is the print, stamped in tiles at any size up to the shell's
    // cap; a recording is what the screen shows, frame after frame.
    renderFrame: (ctx, width, height) => (recording ? engine.renderLive(ctx, width, height) : engine.renderPrint(ctx, width, height)),
    resize: (width, height, boardWidth, boardHeight) => engine.resizeTo(width, height, boardWidth, boardHeight),
    speed: () => 1,
    time: () => (timeline ? timeline.transport.time() : 0),
  };

  const tool = shell.mountTool({
    adapter,
    canvas,
    defaults: () => A.defaults,
    normalize: A.normalize,
    page,
    panel: document.getElementById('panel'),
    schema,
    stage: document.getElementById('stage'),
  });
  controller = tool.controller;
  viewport = tool.viewport;
  timeline = tool.timeline;

  const image = shell.hooks['export.image'];
  if (typeof image === 'function') {
    shell.hooks['export.image'] = async (...args) => {
      quietUntil = performance.now() + 60000;
      try { return await image(...args); } finally { quietUntil = performance.now() + 4000; said = ''; }
    };
  }
  // A recording renders what the screen shows; an export renders the print.
  const record = shell.hooks['video.record'];
  if (typeof record === 'function') {
    shell.hooks['video.record'] = async (...args) => {
      recording = true;
      try { return await record(...args); } finally { recording = false; }
    };
  }

  // The transport is the sim's pause and resume. Reduced motion starts it
  // held, so the field settles to a still instead of an empty ground.
  let wasPlaying = timeline.transport.playing();
  timeline.transport.subscribe((seconds, { playing }) => {
    if (playing === wasPlaying) return;
    wasPlaying = playing;
    if (playing) engine.resume(); else engine.pause();
  });
  if (!wasPlaying) { engine.pause(); engine.settle(); }

  // The shell writes its own export lines (Saved, a typed failure) into the
  // same strip: an unchanged line never overwrites, and a moment after an
  // export the strip is left to say what happened.
  let said = '';
  const sayStatus = () => {
    const s = engine.getState();
    const mode = held() ? (timeline.reducedMotion ? 'STILL' : 'HELD') : s.inked ? 'SETTLED' : 'GROWING';
    if (recording || performance.now() < quietUntil) return;
    const over = s.count > schema.canvas.budget;
    const line = `${mode} · ${s.count} NODES${over ? ` — past ${schema.canvas.budget}` : ''}`;
    if (line === said) return;
    said = line;
    // reportLoad and status write the same strip, so the load goes first and
    // the tool's own line lands on top of it.
    controller.reportLoad(s.count);
    controller.status(line, over ? 'alert' : 'active');
  };
  setInterval(sayStatus, 500);

  document.getElementById('b-defaults').addEventListener('click', () => adapter.execute('reset-configuration'));

  /* ---------- the cursor is the brush: engine input, never configuration ----------
     A fast mouse fires dozens of coalesced events per frame; pushing them all
     floods the sim (each point lays a trail node and sows soil). Subsample by
     distance so the work follows PATH LENGTH, not event rate, while a still
     cursor still feeds a dwell on a short heartbeat so tufts grow. Points are
     in board px: the stage zooms and pans, so the canvas's on-screen box is
     scaled to the board it shows. */
  const MIN_GAP = 7;        // board px between pushed path points
  const DWELL_MS = 28;      // still-cursor heartbeat so dwelling keeps sowing
  let lastPush = null;
  let lastPushT = 0;
  const toBoard = (event) => {
    const rect = canvas.getBoundingClientRect();
    const board = boardSize();
    return { x: (event.clientX - rect.left) * (board.width / rect.width), y: (event.clientY - rect.top) * (board.height / rect.height) };
  };
  const maybePush = (x, y) => {
    const t = performance.now();
    const far = !lastPush || Math.hypot(x - lastPush.x, y - lastPush.y) >= MIN_GAP;
    if (far || t - lastPushT > DWELL_MS) { engine.paint(x, y); lastPush = { x, y }; lastPushT = t; }
  };
  canvas.addEventListener('pointermove', (event) => {
    if (held() || !engine.available) return;
    // Alt-drag and the middle button pan the stage; they do not paint.
    if (event.altKey || (event.buttons & 4)) return;
    const events = event.getCoalescedEvents ? event.getCoalescedEvents() : null;
    if (events && events.length) for (const each of events) { const p = toBoard(each); maybePush(p.x, p.y); }
    else { const p = toBoard(event); maybePush(p.x, p.y); }
  }, { passive: true });
  canvas.addEventListener('pointerleave', () => { lastPush = null; engine.endStroke(); }, { passive: true });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) engine.pause();
    else if (!held()) engine.resume();
  });

  /* ---------- boot ---------- */
  const instrumentState = window.SUPERMEGA_INSTRUMENT.createState();
  instrumentState.appearance.grain = false;
  instrumentState.shell.overviewVisible = false;
  window.RHIZOME_MATERIALS = window.SUPERMEGA_INSTRUMENT.enhance(document.body, instrumentState);
  window.RHIZOME_ADAPTER = adapter;
  window.RHIZOME_ENGINE = engine;
  window.RHIZOME_PRESETS = A.presets;
  window.RHIZOME_SHELL = { controller, timeline, viewport };
  if (window.parent !== window) window.RHIZOME_BRIDGE = window.SUPERMEGA_INSTRUMENT_ADAPTERS.core.installBridge(adapter);

  /* ---------- fidelity: the render against the reference ----------
     The reference sows its soil in a window from 0.18 of the soil depth ABOVE
     the stroke to the full depth below it (`ay = by − 0.18·depth + t·span`,
     span = 1.18·depth). Read from the pixels the ink stamp actually leaves: a
     straight stroke painted on a fresh field at the defaults, grown to rest,
     stamped, and the ink on each side of the stroke counted. The engine test
     asserts the same window from the scene geometry; this asserts it from
     the image, so a change in how the ink is laid down cannot pass one and
     fail a person. Figures in NOTES.md. */
  const SOW_TOP = 0.18;
  let measured = null;
  const measureSoil = () => {
    if (measured) return measured;
    const W = 1600, H = 1000, y0 = H * 0.3;
    const cfg = { ...A.defaults, pattern: 'off' };
    const sim = R.createSim(cfg, W, H);
    for (let x = W * 0.1; x <= W * 0.9; x += 8) sim.push(x, y0);
    for (let f = 0; f < 600; f += 1) sim.step();
    const off = document.createElement('canvas');
    off.width = W; off.height = H;
    const ctx = off.getContext('2d', { willReadFrequently: true });
    const widths = R.computeWidths(sim, cfg);
    const buffers = { a: document.createElement('canvas'), b: document.createElement('canvas') };
    R.renderInkTiled(ctx, W, H, 1, (c) => R.drawSkeleton(c, sim, widths, cfg), cfg.ink, cfg.stamp, cfg.lineBreaks, cfg.lineWeight * sim.S, buffers);
    const depth = cfg.depth * sim.S;
    const band = 0.04 * depth;          // the main root itself and its wobble
    const data = ctx.getImageData(0, 0, W, H).data;
    const offsets = [];
    let above = 0, below = 0;
    for (let y = 0; y < H; y += 1) {
      const dy = y - y0;
      if (Math.abs(dy) < band) continue;
      let row = 0;
      for (let x = 0; x < W; x += 1) if (data[(y * W + x) * 4 + 3] > 0) row += 1;
      if (!row) continue;
      if (dy < 0) above += row; else below += row;
      offsets.push([dy / depth, row]);
    }
    offsets.sort((a, b) => a[0] - b[0]);
    const total = above + below;
    let seen = 0, top = 0;
    for (const [offset, count] of offsets) { seen += count; if (seen >= total * 0.02) { top = -offset; break; } }
    measured = { share: above / total, top };
    return measured;
  };
  window.SHELL_FIDELITY = [
    { name: 'ink above the stroke as a share of the soil', reference: SOW_TOP / (1 + SOW_TOP), tolerance: 0.05, measure: () => measureSoil().share },
    { name: 'top of the soil above the stroke, in soil depths', reference: SOW_TOP, tolerance: 0.05, measure: () => measureSoil().top },
  ];

  viewport.fit();
  sayStatus();
  window.RHIZOME_READY = true;
})();
