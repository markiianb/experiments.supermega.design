// ============================================================================
// Cloud Effect — engine.
//
// A real-time GPU fluid (Navier–Stokes "stable fluids") in WebGL fragment
// shaders: an emitter injects dye and a wind each frame, the field is advected,
// swirled by vorticity confinement, lifted or sunk by buoyancy, and made
// incompressible by a Jacobi pressure solve; the dye is then mapped between two
// colours. Credited study of the internet.dev header cloud; solver lineage is
// Pavel Dobryakov's WebGL-Fluid-Simulation (MIT) after Jos Stam / Jamie Wong.
//
// The engine owns the WebGL canvas. The page gives it a configuration
// (setConfig), the backing size (resizeTo) and whether the clock runs
// (setPlaying); export renders the current field through renderTo at any size.
// The simulation is sized from the configuration (aspect × resolution), never
// from the window, so resizing the stage never resets the weather.
//
// Classic script. No dependencies.
// ============================================================================
(function cloudEffectEngine(global) {
  'use strict';

  const ASPECTS = { '4:1': [4, 1], '2:1': [2, 1], '16:9': [16, 9], '3:2': [3, 2], '1:1': [1, 1], '4:5': [4, 5], '9:16': [9, 16] };

  function artifactSizeFor(config, longEdge) {
    const [aw, ah] = ASPECTS[config ? config.aspect : '2:1'] || [2, 1];
    const edge = Math.max(64, Math.round(longEdge || 2048));
    return aw >= ah ? { width: edge, height: Math.round((edge * ah) / aw) } : { width: Math.round((edge * aw) / ah), height: edge };
  }

  const hex = (h) => {
    const n = parseInt(String(h || '#000000').slice(1), 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  };

  /* ---------------- shaders ---------------- */
  const baseVertex = `
    precision highp float;
    attribute vec2 aPosition;
    varying vec2 vUv, vL, vR, vT, vB;
    uniform vec2 texelSize;
    void main () {
      vUv = aPosition * 0.5 + 0.5;
      vL = vUv - vec2(texelSize.x, 0.0); vR = vUv + vec2(texelSize.x, 0.0);
      vT = vUv + vec2(0.0, texelSize.y); vB = vUv - vec2(0.0, texelSize.y);
      gl_Position = vec4(aPosition, 0.0, 1.0);
    }`;
  const copyShader = `
    precision highp float; precision mediump sampler2D;
    varying vec2 vUv; uniform sampler2D uTexture; uniform float value;
    void main () { gl_FragColor = value * texture2D(uTexture, vUv); }`;
  const clearShader = `
    precision highp float; void main () { gl_FragColor = vec4(0.0); }`;
  const displayShader = `
    precision highp float; precision mediump sampler2D;
    varying vec2 vUv; uniform sampler2D uTexture;
    uniform vec3 bgColor; uniform vec3 smokeColor; uniform float gain;
    void main () {
      float d = clamp(texture2D(uTexture, vUv).r * gain, 0.0, 1.0);
      gl_FragColor = vec4(mix(bgColor, smokeColor, d), 1.0);
    }`;
  const splatShader = `
    precision highp float; precision mediump sampler2D;
    varying vec2 vUv; uniform sampler2D uTarget;
    uniform float aspectRatio; uniform vec3 color; uniform vec2 point; uniform float radius;
    void main () {
      vec2 p = vUv - point.xy; p.x *= aspectRatio;
      vec3 splat = exp(-dot(p, p) / radius) * color;
      gl_FragColor = vec4(texture2D(uTarget, vUv).xyz + splat, 1.0);
    }`;
  const advectionManualShader = `
    precision highp float; precision mediump sampler2D;
    varying vec2 vUv; uniform sampler2D uVelocity; uniform sampler2D uSource;
    uniform vec2 texelSize; uniform float dt; uniform float dissipation;
    vec4 bilerp (in sampler2D sam, in vec2 p) {
      vec4 st; st.xy = floor(p - 0.5) + 0.5; st.zw = st.xy + 1.0;
      vec4 uv = st * texelSize.xyxy;
      vec4 a = texture2D(sam, uv.xy); vec4 b = texture2D(sam, uv.zy);
      vec4 c = texture2D(sam, uv.xw); vec4 d = texture2D(sam, uv.zw);
      vec2 f = p - st.xy;
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }
    void main () {
      vec2 coord = gl_FragCoord.xy - dt * texture2D(uVelocity, vUv).xy;
      gl_FragColor = dissipation * bilerp(uSource, coord); gl_FragColor.a = 1.0;
    }`;
  const advectionLinearShader = `
    precision highp float; precision mediump sampler2D;
    varying vec2 vUv; uniform sampler2D uVelocity; uniform sampler2D uSource;
    uniform vec2 texelSize; uniform float dt; uniform float dissipation;
    void main () {
      vec2 coord = vUv - dt * texture2D(uVelocity, vUv).xy * texelSize;
      gl_FragColor = dissipation * texture2D(uSource, coord);
    }`;
  const divergenceShader = `
    precision highp float; precision mediump sampler2D;
    varying vec2 vUv, vL, vR, vT, vB; uniform sampler2D uVelocity;
    vec2 sampleVelocity (in vec2 uv) {
      vec2 m = vec2(1.0);
      if (uv.x < 0.0) { uv.x = 0.0; m.x = -1.0; }
      if (uv.x > 1.0) { uv.x = 1.0; m.x = -1.0; }
      if (uv.y < 0.0) { uv.y = 0.0; m.y = -1.0; }
      if (uv.y > 1.0) { uv.y = 1.0; m.y = -1.0; }
      return m * texture2D(uVelocity, uv).xy;
    }
    void main () {
      float L = sampleVelocity(vL).x; float R = sampleVelocity(vR).x;
      float T = sampleVelocity(vT).y; float B = sampleVelocity(vB).y;
      gl_FragColor = vec4(0.5 * (R - L + T - B), 0.0, 0.0, 1.0);
    }`;
  const curlShader = `
    precision highp float; precision mediump sampler2D;
    varying vec2 vUv, vL, vR, vT, vB; uniform sampler2D uVelocity;
    void main () {
      float L = texture2D(uVelocity, vL).y; float R = texture2D(uVelocity, vR).y;
      float T = texture2D(uVelocity, vT).x; float B = texture2D(uVelocity, vB).x;
      gl_FragColor = vec4(R - L - T + B, 0.0, 0.0, 1.0);
    }`;
  const vorticityShader = `
    precision highp float; precision mediump sampler2D;
    varying vec2 vUv, vL, vR, vT, vB;
    uniform sampler2D uVelocity; uniform sampler2D uCurl; uniform float curl; uniform float dt;
    void main () {
      float L = texture2D(uCurl, vL).y; float R = texture2D(uCurl, vR).y;
      float T = texture2D(uCurl, vT).x; float B = texture2D(uCurl, vB).x;
      float C = texture2D(uCurl, vUv).x;
      vec2 force = vec2(abs(T) - abs(B), abs(R) - abs(L));
      force *= 1.0 / length(force + 0.00001) * curl * C;
      gl_FragColor = vec4(texture2D(uVelocity, vUv).xy + force * dt, 0.0, 1.0);
    }`;
  const buoyancyShader = `
    precision highp float; precision mediump sampler2D;
    varying vec2 vUv; uniform sampler2D uVelocity; uniform sampler2D uDensity;
    uniform float buoyancy; uniform float dt;
    void main () {
      vec2 v = texture2D(uVelocity, vUv).xy;
      v.y += buoyancy * texture2D(uDensity, vUv).r * dt;
      gl_FragColor = vec4(v, 0.0, 1.0);
    }`;
  const pressureShader = `
    precision highp float; precision mediump sampler2D;
    varying vec2 vUv, vL, vR, vT, vB; uniform sampler2D uPressure; uniform sampler2D uDivergence;
    vec2 boundary (in vec2 uv) { return min(max(uv, 0.0), 1.0); }
    void main () {
      float L = texture2D(uPressure, boundary(vL)).x; float R = texture2D(uPressure, boundary(vR)).x;
      float T = texture2D(uPressure, boundary(vT)).x; float B = texture2D(uPressure, boundary(vB)).x;
      gl_FragColor = vec4((L + R + B + T - texture2D(uDivergence, vUv).x) * 0.25, 0.0, 0.0, 1.0);
    }`;
  const gradientShader = `
    precision highp float; precision mediump sampler2D;
    varying vec2 vUv, vL, vR, vT, vB; uniform sampler2D uPressure; uniform sampler2D uVelocity;
    vec2 boundary (in vec2 uv) { return min(max(uv, 0.0), 1.0); }
    void main () {
      float L = texture2D(uPressure, boundary(vL)).x; float R = texture2D(uPressure, boundary(vR)).x;
      float T = texture2D(uPressure, boundary(vT)).x; float B = texture2D(uPressure, boundary(vB)).x;
      vec2 v = texture2D(uVelocity, vUv).xy - vec2(R - L, T - B);
      gl_FragColor = vec4(v, 0.0, 1.0);
    }`;

  function createEngine(canvas, opts) {
    opts = opts || {};
    const params = { alpha: false, depth: false, stencil: false, antialias: false, preserveDrawingBuffer: true };
    let gl = canvas.getContext('webgl2', params);
    const isWebGL2 = !!gl;
    if (!gl) gl = canvas.getContext('webgl', params) || canvas.getContext('experimental-webgl', params);
    if (!gl) throw new Error('WebGL not supported');

    let halfFloat = null;
    let linear;
    if (isWebGL2) {
      gl.getExtension('EXT_color_buffer_float');
      linear = gl.getExtension('OES_texture_float_linear');
    } else {
      halfFloat = gl.getExtension('OES_texture_half_float');
      linear = gl.getExtension('OES_texture_half_float_linear');
    }
    const ext = {
      internalFormat: isWebGL2 ? gl.RGBA16F : gl.RGBA,
      internalFormatRG: isWebGL2 ? gl.RG16F : gl.RGBA,
      formatRG: isWebGL2 ? gl.RG : gl.RGBA,
      texType: isWebGL2 ? gl.HALF_FLOAT : (halfFloat ? halfFloat.HALF_FLOAT_OES : gl.UNSIGNED_BYTE),
    };
    const supportLinear = !!linear;
    const maxSize = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) || 4096;

    function compile(type, source) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, source);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) || 'shader compile failed');
      return sh;
    }
    function program(vs, fsSource) {
      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fsSource));
      gl.bindAttribLocation(prog, 0, 'aPosition');
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link failed');
      const uniforms = {};
      const count = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < count; i += 1) {
        const name = gl.getActiveUniform(prog, i).name;
        uniforms[name] = gl.getUniformLocation(prog, name);
      }
      return { bind: () => gl.useProgram(prog), uniforms };
    }
    const vert = compile(gl.VERTEX_SHADER, baseVertex);
    const P = {
      copy: program(vert, copyShader),
      clear: program(vert, clearShader),
      display: program(vert, displayShader),
      splat: program(vert, splatShader),
      advect: program(vert, supportLinear ? advectionLinearShader : advectionManualShader),
      divergence: program(vert, divergenceShader),
      curl: program(vert, curlShader),
      vorticity: program(vert, vorticityShader),
      buoyancy: program(vert, buoyancyShader),
      pressure: program(vert, pressureShader),
      gradient: program(vert, gradientShader),
    };

    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, -1, 1, 1, 1, 1, -1]), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0, 1, 2, 0, 2, 3]), gl.STATIC_DRAW);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.enableVertexAttribArray(0);
    const blit = (fbo) => { gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0); };

    /* ---------- framebuffers: each texture lives on its own unit ---------- */
    const made = [];
    function fbo(unit, w, h, internalFormat, format, filter) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, w, h, 0, format, ext.texType, null);
      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      made.push({ texture, fb });
      return [texture, fb, unit];
    }
    function double(unit, w, h, internalFormat, format, filter) {
      let a = fbo(unit, w, h, internalFormat, format, filter);
      let b = fbo(unit + 1, w, h, internalFormat, format, filter);
      return { get first() { return a; }, get second() { return b; }, swap() { const t = a; a = b; b = t; } };
    }

    let config = null;
    let simW = 0;
    let simH = 0;
    let simKey = '';
    let density;
    let velocity;
    let divergence;
    let curlF;
    let pressure;

    function initSim() {
      const [aw, ah] = ASPECTS[config.aspect] || [2, 1];
      const edge = config.resolution;
      const w = aw >= ah ? edge : Math.round((edge * aw) / ah);
      const h = aw >= ah ? Math.round((edge * ah) / aw) : edge;
      const key = `${w}x${h}`;
      if (key === simKey) return;
      made.splice(0).forEach(({ texture, fb }) => { gl.deleteTexture(texture); gl.deleteFramebuffer(fb); });
      simW = w; simH = h; simKey = key;
      const lin = supportLinear ? gl.LINEAR : gl.NEAREST;
      density = double(0, simW, simH, ext.internalFormat, gl.RGBA, lin);
      velocity = double(2, simW, simH, ext.internalFormatRG, ext.formatRG, lin);
      divergence = fbo(4, simW, simH, ext.internalFormatRG, ext.formatRG, gl.NEAREST);
      curlF = fbo(5, simW, simH, ext.internalFormatRG, ext.formatRG, gl.NEAREST);
      pressure = double(6, simW, simH, ext.internalFormatRG, ext.formatRG, gl.NEAREST);
    }

    function clearField() {
      if (!density) return;
      gl.viewport(0, 0, simW, simH);
      P.clear.bind();
      [density.first, density.second, velocity.first, velocity.second, pressure.first, pressure.second].forEach((t) => blit(t[1]));
    }

    function splat(target, x, y, color, radius) {
      const p = P.splat;
      p.bind();
      gl.uniform1f(p.uniforms.aspectRatio, simW / simH);
      gl.uniform2f(p.uniforms.point, x, y);
      gl.uniform1f(p.uniforms.radius, radius);
      gl.uniform1i(p.uniforms.uTarget, target.first[2]);
      gl.uniform3f(p.uniforms.color, color[0], color[1], color[2]);
      blit(target.second[1]);
      target.swap();
    }

    /* ---------- one step of weather ---------- */
    const pointer = { on: false, x: 0, y: 0, px: 0, py: 0, moved: false };
    function step(dt) {
      const c = config;
      gl.viewport(0, 0, simW, simH);
      const texel = [1 / simW, 1 / simH];
      // Wind: the original pushes 1.15 × the canvas width at a half-size sim,
      // i.e. 2.3 sim widths a second. Strength is that factor, sized to the sim.
      const speed = c.strength * 2 * simW;
      const a = (c.direction * Math.PI) / 180;
      splat(velocity, c.emitter.x, c.emitter.y, [Math.cos(a) * speed, Math.sin(a) * speed, 0], c.radius);
      splat(density, c.emitter.x, c.emitter.y, [c.amount, c.amount, c.amount], c.radius);

      if (c.stir && pointer.on && pointer.moved) {
        pointer.moved = false;
        const dx = (pointer.x - pointer.px) * simW * c.stirForce * 60;
        const dy = (pointer.y - pointer.py) * simH * c.stirForce * 60;
        splat(velocity, pointer.x, pointer.y, [dx, dy, 0], 0.002);
      }

      let p = P.advect;
      p.bind();
      gl.uniform2f(p.uniforms.texelSize, texel[0], texel[1]);
      gl.uniform1i(p.uniforms.uVelocity, velocity.first[2]);
      gl.uniform1i(p.uniforms.uSource, velocity.first[2]);
      gl.uniform1f(p.uniforms.dt, dt);
      gl.uniform1f(p.uniforms.dissipation, c.momentum);
      blit(velocity.second[1]); velocity.swap();
      gl.uniform1i(p.uniforms.uVelocity, velocity.first[2]);
      gl.uniform1i(p.uniforms.uSource, density.first[2]);
      gl.uniform1f(p.uniforms.dissipation, c.lifetime);
      blit(density.second[1]); density.swap();

      if (c.buoyancy !== 0) {
        p = P.buoyancy; p.bind();
        gl.uniform1i(p.uniforms.uVelocity, velocity.first[2]);
        gl.uniform1i(p.uniforms.uDensity, density.first[2]);
        gl.uniform1f(p.uniforms.buoyancy, c.buoyancy);
        gl.uniform1f(p.uniforms.dt, dt);
        blit(velocity.second[1]); velocity.swap();
      }

      p = P.curl; p.bind();
      gl.uniform2f(p.uniforms.texelSize, texel[0], texel[1]);
      gl.uniform1i(p.uniforms.uVelocity, velocity.first[2]);
      blit(curlF[1]);

      p = P.vorticity; p.bind();
      gl.uniform2f(p.uniforms.texelSize, texel[0], texel[1]);
      gl.uniform1i(p.uniforms.uVelocity, velocity.first[2]);
      gl.uniform1i(p.uniforms.uCurl, curlF[2]);
      gl.uniform1f(p.uniforms.curl, c.curl);
      gl.uniform1f(p.uniforms.dt, dt);
      blit(velocity.second[1]); velocity.swap();

      p = P.divergence; p.bind();
      gl.uniform2f(p.uniforms.texelSize, texel[0], texel[1]);
      gl.uniform1i(p.uniforms.uVelocity, velocity.first[2]);
      blit(divergence[1]);

      p = P.copy; p.bind();
      gl.uniform1i(p.uniforms.uTexture, pressure.first[2]);
      gl.uniform1f(p.uniforms.value, 0.8);
      blit(pressure.second[1]); pressure.swap();

      p = P.pressure; p.bind();
      gl.uniform2f(p.uniforms.texelSize, texel[0], texel[1]);
      gl.uniform1i(p.uniforms.uDivergence, divergence[2]);
      for (let i = 0; i < c.iterations; i += 1) {
        gl.uniform1i(p.uniforms.uPressure, pressure.first[2]);
        blit(pressure.second[1]); pressure.swap();
      }

      p = P.gradient; p.bind();
      gl.uniform2f(p.uniforms.texelSize, texel[0], texel[1]);
      gl.uniform1i(p.uniforms.uPressure, pressure.first[2]);
      gl.uniform1i(p.uniforms.uVelocity, velocity.first[2]);
      blit(velocity.second[1]); velocity.swap();
    }

    function display(w, h) {
      gl.viewport(0, 0, w, h);
      const p = P.display;
      p.bind();
      gl.uniform1i(p.uniforms.uTexture, density.first[2]);
      const bg = hex(config.ground);
      const sm = hex(config.smoke);
      gl.uniform3f(p.uniforms.bgColor, bg[0], bg[1], bg[2]);
      gl.uniform3f(p.uniforms.smokeColor, sm[0], sm[1], sm[2]);
      gl.uniform1f(p.uniforms.gain, config.gain);
      blit(null);
    }

    /* ---------- the loop ---------- */
    let raf = 0;
    let last = 0;
    let playing = true;
    let frames = 0;
    function frame(now) {
      raf = global.requestAnimationFrame(frame);
      if (!config) return;
      const dt = last ? Math.min((now - last) / 1000, 0.016) : 0.016;
      last = now;
      if (playing) {
        const n = Math.max(0, config.speed);
        const whole = Math.floor(n);
        for (let i = 0; i < whole; i += 1) step(dt);
        if (n - whole > 0) step(dt * (n - whole));
        frames += 1;
      }
      display(canvas.width, canvas.height);
      if (opts.onFrame) opts.onFrame();
    }

    const engine = {
      artifactSize(longEdge) { return artifactSizeFor(config, longEdge); },
      getState: () => ({ sim: `${simW}×${simH}`, cells: simW * simH, frames, playing }),
      setConfig(next) {
        const prev = config;
        config = next;
        initSim();
        if (prev && (prev.aspect !== next.aspect || prev.resolution !== next.resolution)) clearField();
        if (density) display(canvas.width, canvas.height);
      },
      setPlaying(on) { playing = !!on; },
      setPointer(fx, fy) {
        if (fx === null || fx === undefined) { pointer.on = false; return; }
        pointer.px = pointer.on ? pointer.x : fx;
        pointer.py = pointer.on ? pointer.y : fy;
        pointer.x = fx; pointer.y = fy; pointer.on = true; pointer.moved = true;
      },
      resizeTo(width, height) {
        canvas.width = Math.max(1, Math.round(width));
        canvas.height = Math.max(1, Math.round(height));
        if (config && density) display(canvas.width, canvas.height);
      },
      // Export draws the field as it stands at the requested size, then puts
      // the stage back. The simulation is never touched.
      renderTo(target2d, width, height) {
        if (!config || !density) return;
        const keep = { w: canvas.width, h: canvas.height };
        const s = Math.min(1, maxSize / Math.max(width, height));
        canvas.width = Math.round(width * s);
        canvas.height = Math.round(height * s);
        display(canvas.width, canvas.height);
        const ctx = target2d.getContext ? target2d.getContext('2d') : target2d;
        ctx.drawImage(canvas, 0, 0, width, height);
        canvas.width = keep.w;
        canvas.height = keep.h;
        display(canvas.width, canvas.height);
      },
      exportPNG(longEdge) {
        const size = artifactSizeFor(config, longEdge);
        const out = global.document.createElement('canvas');
        out.width = size.width;
        out.height = size.height;
        this.renderTo(out, size.width, size.height);
        return { dataUrl: out.toDataURL('image/png'), height: size.height, width: size.width };
      },
      clear() { clearField(); },
      start() { if (!raf) raf = global.requestAnimationFrame(frame); },
    };
    return engine;
  }

  global.SUPERMEGA_CLOUD_EFFECT = Object.freeze({ ASPECTS, artifactSizeFor, createEngine });
})(typeof window !== 'undefined' ? window : globalThis);
