/* ============================================================================
   eigen-line-fields — shared calibration panel (classic script, file://-safe)

   The SUPERMEGA Instrument control grammar, same pattern as eigen-rubiks-hero:
   composes the pinned release's instrument-* classes below data-system=
   "instrument"; only layout glue lives in the injected <style>. The panel runs
   DOCKED — the #stage element gives up the panel's width so the effect stays
   centered in the visible area. Toggle: Controls button / H key / the gallery
   top-bar CONTROLS button across the iframe bridge.

   ELF_CALIBRATION.installView({ stage, onZoom, onPan, onReset }) turns wheel /
   pinch / drag / double-click / 0 + - into view callbacks (page keeps the state).

   Usage (after instrument-runtime.js + adapter-core.js):
     ELF_CALIBRATION.build({
       identity: 'SUPERMEGA / LINE FIELDS', meta: 'EX-LINE-02',
       sections(b) { const g = b.group('Look'); b.slider(g, ...); ... },
       settings: () => ({ ...C }),        // JSON for "Copy settings"
       png: { name: 'file-stem', capture: (scale) => Promise<Blob> },  // "Download PNG"
     });
   Builder helpers return their input element; every control registers a
   restorer so the header's Defaults button rolls the whole panel back.
   ========================================================================== */
(function (global) {
  'use strict';

  function build(opts) {
    const doc = global.document;
    const core = global.SUPERMEGA_INSTRUMENT_ADAPTERS ? global.SUPERMEGA_INSTRUMENT_ADAPTERS.core : null;
    const mount = opts.mount || doc.body;

    let uidN = 0;
    const uid = () => 'elf-c' + (++uidN);
    const el = (tag, cls) => { const n = doc.createElement(tag); if (cls) n.className = cls; return n; };
    const actionBtn = (label) => { const b = el('button', 'instrument-action'); b.type = 'button'; b.textContent = label; return b; };
    const setFill = (inp) => {
      const min = inp.min === '' ? 0 : +inp.min, max = inp.max === '' ? 100 : +inp.max;
      const span = max - min, pct = span > 0 ? ((+inp.value - min) / span) * 100 : 0;
      inp.style.setProperty('--instrument-range-fill', `${Math.min(100, Math.max(0, pct))}%`);
    };

    const wrap = el('aside', 'instrument-renderer-panel hidden');
    wrap.id = 'elf-panel';
    wrap.setAttribute('aria-label', 'Calibration');
    wrap.innerHTML = panelCSS();
    const panel = el('section', 'instrument-panel');
    wrap.appendChild(panel);
    mount.appendChild(wrap);

    // --- header: title + Defaults + Hide ---
    const header = el('header', 'instrument-panel-header');
    const title = el('h2', 'instrument-panel-title'); title.textContent = opts.title || 'Calibration';
    const pActions = el('div', 'instrument-panel-actions');
    const bDefaults = actionBtn('Defaults'); bDefaults.title = 'Restore this page’s defaults';
    const bHide = actionBtn('Hide');
    pActions.append(bDefaults, bHide);
    header.append(title, pActions);
    panel.appendChild(header);

    // --- renderer chrome: identity + the Controls toggle (the cohort pattern).
    const chrome = el('header', 'instrument-renderer-chrome');
    const zLeft = el('div', 'instrument-renderer-chrome-zone');
    const mark = el('span', 'instrument-identity-mark'); mark.setAttribute('aria-hidden', 'true');
    const idText = el('span'); idText.textContent = opts.identity || 'SUPERMEGA / LINE FIELDS'; idText.style.whiteSpace = 'nowrap';
    zLeft.append(mark, idText);
    const zMid = el('div', 'instrument-renderer-chrome-zone instrument-renderer-chrome-zone--middle');
    const zEnd = el('div', 'instrument-renderer-chrome-zone instrument-renderer-chrome-zone--end');
    const meta = el('span', 'instrument-renderer-meta'); meta.textContent = opts.meta || '';
    const controlsBtn = actionBtn('Controls'); controlsBtn.setAttribute('aria-pressed', 'false');
    zEnd.append(meta, controlsBtn);
    chrome.append(zLeft, zMid, zEnd);
    mount.appendChild(chrome);

    // --- open state + workbench iframe bridge (gallery CONTROLS button) ---
    const embedded = doc.body.dataset.instrumentEmbed === 'true';
    const bridgeNs = (global.SUPERMEGA_INSTRUMENT && global.SUPERMEGA_INSTRUMENT.bridge)
      ? global.SUPERMEGA_INSTRUMENT.bridge.namespace : 'supermega.instrument.bridge/v1';
    const bridgeVer = (global.SUPERMEGA_INSTRUMENT && global.SUPERMEGA_INSTRUMENT.bridge)
      ? global.SUPERMEGA_INSTRUMENT.bridge.version : 1;
    const postControlsState = () => {
      if (embedded && global.parent !== global) {
        global.parent.postMessage({ namespace: bridgeNs, type: 'CONTROLS_STATE', version: bridgeVer, available: true, open }, '*');
      }
    };
    let open = Boolean(opts.panelOpen) || embedded;
    const setOpen = (v) => {
      open = v;
      wrap.classList.toggle('hidden', !open);
      controlsBtn.setAttribute('aria-pressed', String(open));
      doc.body.dataset.controls = open ? 'visible' : 'hidden';
      postControlsState();
    };
    setOpen(open);
    postControlsState();
    controlsBtn.addEventListener('click', () => setOpen(!open));
    bHide.addEventListener('click', () => setOpen(false));
    global.addEventListener('keydown', (e) => {
      const t = e.target;
      if (t && t.matches && t.matches('input, textarea, select, [contenteditable="true"]')) return;
      if (e.key === 'h' || e.key === 'H') { e.preventDefault(); setOpen(!open); }
    });
    global.addEventListener('message', (e) => {
      const d = e.data;
      if (d && d.namespace === bridgeNs && d.type === 'CONTROLS') setOpen(!!d.open);
    });

    // --- builders (instrument grammar) ---
    const restorers = [];
    const b = {
      el, actionBtn, restorers,
      group(label) {
        const sec = el('div', 'instrument-renderer-section'); sec.textContent = label; panel.appendChild(sec);
        const g = el('div', 'instrument-group'); panel.appendChild(g); return g;
      },
      slider(g, label, min, max, step, get, set, fmt) {
        const id = uid();
        const f = fmt || ((v) => String(v));
        const row = el('div', 'instrument-row');
        const lab = el('label', 'instrument-row-label'); lab.setAttribute('for', id); lab.textContent = label;
        const ctrl = el('div', 'instrument-row-control');
        const inp = el('input', 'instrument-range'); inp.type = 'range'; inp.id = id;
        inp.min = min; inp.max = max; inp.step = step;
        const v0 = +get();
        inp.setAttribute('value', String(v0)); inp.value = String(v0);
        const out = el('output', 'instrument-row-value instrument-tabular'); out.id = 'v-' + id; out.setAttribute('for', id);
        out.textContent = f(v0);
        ctrl.appendChild(inp);
        row.append(lab, ctrl, out);
        g.appendChild(row);
        inp.addEventListener('input', () => { set(+inp.value); out.textContent = f(+inp.value); });
        restorers.push(() => { inp.value = String(v0); set(v0); out.textContent = f(v0); setFill(inp); });
        // pages call inp.sync() when the value changes outside the panel (wheel zoom, drag pan)
        inp.sync = () => { const v = +get(); inp.value = String(v); out.textContent = f(v); setFill(inp); };
        return inp;
      },
      toggle(g, label, get, set) {
        const id = uid();
        const c0 = !!get();
        const row = el('div', 'instrument-row');
        const lab = el('label', 'instrument-row-label'); lab.setAttribute('for', id); lab.textContent = label;
        const ctrl = el('div', 'instrument-row-control');
        const inp = el('input', 'instrument-choice instrument-renderer-checkbox'); inp.type = 'checkbox'; inp.id = id;
        inp.checked = c0; inp.defaultChecked = c0;
        ctrl.appendChild(inp);
        row.append(lab, ctrl, el('span'));
        g.appendChild(row);
        inp.addEventListener('change', () => set(inp.checked));
        restorers.push(() => { inp.checked = c0; set(c0); });
        return inp;
      },
      color(g, label, get, set) {
        const v0 = get();
        const row = el('div', 'instrument-row');
        const lab = el('span', 'instrument-row-label'); lab.textContent = label;
        const ctrl = el('div', 'instrument-row-control instrument-renderer-swatches');
        const inp = el('input', 'instrument-swatch instrument-renderer-swatch'); inp.type = 'color'; inp.value = v0;
        ctrl.appendChild(inp);
        row.append(lab, ctrl, el('span'));
        g.appendChild(row);
        inp.addEventListener('input', () => set(inp.value));
        restorers.push(() => { inp.value = v0; set(v0); });
        return inp;
      },
      action(g, label, buttonText, fn) {
        const row = el('div', 'instrument-row');
        const lab = el('span', 'instrument-row-label'); lab.textContent = label || '';
        const ctrl = el('div', 'instrument-row-control instrument-renderer-actions');
        const btn = actionBtn(buttonText); btn.addEventListener('click', fn);
        ctrl.appendChild(btn);
        row.append(lab, ctrl, el('span'));
        g.appendChild(row);
        return btn;
      },
      onRestore(fn) { restorers.push(fn); },
    };

    opts.sections(b);

    // ===== EXPORT =====
    if (opts.settings || opts.png) {
      const gExp = b.group('Export');
      const note = el('div', 'instrument-status elf-note'); note.setAttribute('role', 'status');
      note.setAttribute('data-instrument-tone', 'active');
      let flashT; const flash = (msg, hold) => {
        note.textContent = msg; clearTimeout(flashT);
        if (!hold) flashT = setTimeout(() => note.textContent = '', 1600);
      };

      // PNG: the page hands back a Blob of the current frame at an integer
      // scale of the visible stage (1× = what is on screen, 4× = print-ready).
      // opts.png = { name: 'file-stem', capture(scale) => Promise<Blob> }
      if (opts.png) {
        let scale = opts.png.scale || 2;
        b.slider(gExp, 'Scale', 1, 4, 1, () => scale, v => { scale = v; }, v => v.toFixed(0) + '×');
        const btn = b.action(gExp, 'Image', 'Download PNG', async () => {
          btn.disabled = true; flash('rendering…', true);
          try {
            const blob = await opts.png.capture(scale);
            if (!(blob instanceof Blob)) throw new Error('capture returned no blob');
            const stem = (typeof opts.png.name === 'function' ? opts.png.name() : opts.png.name) || 'export';
            const url = URL.createObjectURL(blob);
            const a = el('a'); a.href = url; a.download = `${stem}-${scale}x.png`;
            doc.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 4000);
            flash('saved ✓');
          } catch (err) {
            console.error('[eigen-line-fields] PNG export failed', err);
            flash('export failed');
          } finally { btn.disabled = false; }
        });
      }

      if (opts.settings) {
        const out = el('textarea', 'instrument-control elf-export'); out.readOnly = true; out.rows = 5;
        b.action(gExp, 'Settings', 'Copy settings', async () => {
          const json = JSON.stringify(opts.settings(), null, 2); out.value = json;
          try { await navigator.clipboard.writeText(json); flash('copied ✓'); }
          catch { out.select(); flash('select + ⌘C'); }
        });
        gExp.appendChild(out);
      }
      gExp.appendChild(note);
    }

    // Arm every range with the shared modifier contract.
    if (core) core.installRangeContract(doc);

    bDefaults.addEventListener('click', () => { for (const restore of restorers) restore(); });

    return { setOpen, get open() { return open; } };
  }

  /* Shared view gestures for the stage: wheel / pinch zooms, drag pans,
     double-click resets, keys 0 / + / - do the same. The page owns the view
     state; this only turns gestures into onZoom(factor, sx, sy) / onPan(dx, dy)
     / onReset() calls. sx, sy are undefined for keyboard zoom (page picks centre). */
  function installView(opts) {
    const doc = global.document;
    const stage = opts.stage;
    stage.style.touchAction = 'none';
    stage.addEventListener('wheel', (e) => {
      e.preventDefault();
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
      const k = e.ctrlKey ? 0.01 : 0.0018;           // trackpad pinch arrives with ctrlKey
      opts.onZoom(Math.exp(-dy * k), e.clientX, e.clientY);
    }, { passive: false });
    let drag = null;
    stage.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.button !== 1) return;
      drag = { x: e.clientX, y: e.clientY, moved: false, id: e.pointerId };
      try { stage.setPointerCapture(e.pointerId); } catch {}
    });
    stage.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved) { if (Math.hypot(dx, dy) < 3) return; drag.moved = true; doc.body.dataset.elfDrag = '1'; }
      drag.x = e.clientX; drag.y = e.clientY;
      opts.onPan(dx, dy);
    });
    const end = (e) => { if (drag && e.pointerId === drag.id) { drag = null; delete doc.body.dataset.elfDrag; } };
    stage.addEventListener('pointerup', end);
    stage.addEventListener('pointercancel', end);
    stage.addEventListener('dblclick', (e) => { e.preventDefault(); opts.onReset(); });
    global.addEventListener('keydown', (e) => {
      const t = e.target;
      if (t && t.matches && t.matches('input, textarea, select, [contenteditable="true"]')) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '0') { e.preventDefault(); opts.onReset(); }
      else if (e.key === '=' || e.key === '+') { e.preventDefault(); opts.onZoom(1.25); }
      else if (e.key === '-' || e.key === '_') { e.preventDefault(); opts.onZoom(0.8); }
    });
  }

  function panelCSS() {
    return `<style>
  /* Docked panel, not overlay: narrower inspector column; the stage gives up
     that width so the effect stays centered in the visible area. */
  body[data-system="instrument"]{ --instrument-renderer-inspector-width:280px; }
  body[data-system="instrument"][data-controls="visible"] #stage{
    inset-inline-end:var(--instrument-renderer-inspector-width); }
  @media (max-width:767px){
    body[data-system="instrument"][data-controls="visible"] #stage{ inset-inline-end:0; } }
  body[data-elf-drag="1"], body[data-elf-drag="1"] #stage{ cursor:grabbing; }
  #elf-panel{ --instrument-field-label-width:100px; }
  #elf-panel .instrument-panel-header{ position:sticky; inset-block-start:0;
    background:var(--instrument-color-surface-overlay); z-index:1; }
  #elf-panel .elf-export{ inline-size:100%; margin-block-start:var(--instrument-space-2);
    resize:vertical; font-family:var(--instrument-font-mono);
    font-size:var(--instrument-font-size-label); }
  #elf-panel .elf-note{ margin:var(--instrument-space-2) var(--instrument-space-3) 0;
    min-block-size:var(--instrument-space-4); }
  </style>`;
  }

  global.ELF_CALIBRATION = Object.freeze({ build, installView });
})(window);
