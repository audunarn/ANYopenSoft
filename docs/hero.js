/* ANYopenSoft hero scene (WebGPU).
 *
 * Decoration only: a stiffened cylinder shell with an illustrative buckling
 * shape, and a raw and a filtered signal trace. It is not output from the
 * applications. Where WebGPU is unavailable or fails, the static SVG backdrop
 * in the page stays as it is.
 */
(function () {
  "use strict";

  var hero = document.querySelector(".hero");
  var canvas = document.querySelector(".hero-canvas");
  var toggle = document.querySelector(".hero-toggle");
  if (!hero || !canvas || !navigator.gpu) return;

  var SEG_U = 192;        // around the cylinder
  var SEG_V = 48;         // along the cylinder
  var MAX_DPR = 2;
  var FRAME_MS = 1000 / 30;
  var STILL_TIME = 9.0;   // scene time used for the reduced-motion still

  var MESH_WGSL = [
    "struct U { res: vec2f, time: f32, amp: f32, off: vec2f, scale: f32, dpr: f32 }",
    "@group(0) @binding(0) var<uniform> u: U;",
    "struct VOut {",
    "  @builtin(position) pos: vec4f,",
    "  @location(0) uv: vec2f,",
    "  @location(1) w: f32,",
    "}",
    "@vertex fn vs(@location(0) uv: vec2f) -> VOut {",
    "  let th = uv.x * 6.2831853;",
    "  let w = sin(uv.y * 9.4247780) * cos(8.0 * th);",
    "  let r = 0.9 + 0.07 * u.amp * w;",
    "  var p = vec3f(r * cos(th), (uv.y - 0.5) * 1.5, r * sin(th));",
    "  let a = u.time * 0.12;",
    "  p = vec3f(p.x * cos(a) + p.z * sin(a), p.y, p.z * cos(a) - p.x * sin(a));",
    "  let t = 0.30;",
    "  p = vec3f(p.x, p.y * cos(t) - p.z * sin(t), p.y * sin(t) + p.z * cos(t));",
    "  p = p * u.scale;",
    "  let wc = 4.0 - p.z;",
    "  let aspect = u.res.x / u.res.y;",
    "  var o: VOut;",
    "  o.pos = vec4f(p.x * 1.9 / aspect + u.off.x * wc, p.y * 1.9 + u.off.y * wc, 0.5 * wc, wc);",
    "  o.uv = uv;",
    "  o.w = w;",
    "  return o;",
    "}",
    "@fragment fn fs(in: VOut, @builtin(front_facing) front: bool) -> @location(0) vec4f {",
    "  let g = vec2f(in.uv.x * 24.0, in.uv.y * 8.0);",
    "  let d = abs(fract(g - 0.5) - 0.5) / max(fwidth(g), vec2f(1e-5));",
    "  let line = 1.0 - min(min(d.x, d.y) / (1.5 * u.dpr), 1.0);",
    "  let k = smoothstep(0.15, 1.0, abs(in.w) * u.amp);",
    "  let col = mix(vec3f(0.37, 0.49, 0.61), vec3f(0.784, 0.941, 0.302), k);",
    "  var alpha = line * (0.62 + 0.38 * k) + 0.03 + 0.10 * k;",
    "  if (!front) { alpha = alpha * 0.35; }",
    "  alpha = min(alpha, 1.0);",
    "  return vec4f(col * alpha, alpha);",
    "}"
  ].join("\n");

  var TRACE_WGSL = [
    "struct U { res: vec2f, time: f32, amp: f32, off: vec2f, scale: f32, dpr: f32 }",
    "@group(0) @binding(0) var<uniform> u: U;",
    "@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {",
    "  let x = f32(i32(i & 1u) * 4 - 1);",
    "  let y = f32(i32(i >> 1u) * 4 - 1);",
    "  return vec4f(x, y, 0.0, 1.0);",
    "}",
    "fn low(x: f32, t: f32) -> f32 {",
    "  return 0.55 * sin(x * 9.0 + t * 0.8) + 0.20 * sin(x * 23.0 - t * 1.3);",
    "}",
    "fn raw(x: f32, t: f32) -> f32 {",
    "  return low(x, t) + 0.24 * sin(x * 61.0 + t * 2.1) + 0.18 * sin(x * 137.0 - t * 3.0)",
    "       + 0.12 * sin(x * 211.0 + t * 4.3);",
    "}",
    "fn cover(d: f32) -> f32 {",
    "  return 1.0 - smoothstep(0.5 * u.dpr, 1.5 * u.dpr, d);",
    "}",
    "@fragment fn fs(@builtin(position) frag: vec4f) -> @location(0) vec4f {",
    "  let x = frag.x / u.res.x;",
    "  let dx = 1.0 / u.res.x;",
    "  let base = u.res.y * 0.86;",
    "  let h = u.res.y * 0.05;",
    "  let yr = base - h * raw(x, u.time);",
    "  let sr = h * (raw(x + dx, u.time) - raw(x, u.time));",
    "  let yl = base - h * low(x, u.time);",
    "  let sl = h * (low(x + dx, u.time) - low(x, u.time));",
    "  let ar = cover(abs(frag.y - yr) / sqrt(1.0 + sr * sr)) * 0.55;",
    "  let al = cover(abs(frag.y - yl) / sqrt(1.0 + sl * sl)) * 0.85;",
    "  let fade = smoothstep(0.0, 0.12, x) * (1.0 - smoothstep(0.88, 1.0, x));",
    "  let c = vec3f(0.37, 0.49, 0.61) * ar * (1.0 - al) + vec3f(0.784, 0.941, 0.302) * al;",
    "  let alpha = ar * (1.0 - al) + al;",
    "  return vec4f(c * fade, alpha * fade);",
    "}"
  ].join("\n");

  function buildMesh() {
    var cols = SEG_U + 1, rows = SEG_V + 1;
    var verts = new Float32Array(cols * rows * 2);
    var k = 0, i, j;
    for (j = 0; j < rows; j++) {
      for (i = 0; i < cols; i++) {
        verts[k++] = i / SEG_U;
        verts[k++] = j / SEG_V;
      }
    }
    var idx = new Uint16Array(SEG_U * SEG_V * 6);
    k = 0;
    for (j = 0; j < SEG_V; j++) {
      for (i = 0; i < SEG_U; i++) {
        var a = j * cols + i, b = a + 1, c = a + cols, d = c + 1;
        idx[k++] = a; idx[k++] = c; idx[k++] = b;
        idx[k++] = b; idx[k++] = c; idx[k++] = d;
      }
    }
    return { verts: verts, idx: idx };
  }

  var teardown = null;   // set once a device exists

  async function start() {
    var adapter = await navigator.gpu.requestAdapter();
    if (!adapter) return;
    var device = await adapter.requestDevice();
    var context = canvas.getContext("webgpu");
    if (!context) { device.destroy(); return; }


    var format = navigator.gpu.getPreferredCanvasFormat();
    var alive = true;
    var raf = 0;
    var cleanup = [];

    function stop() {
      if (!alive) return;
      alive = false;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      hero.classList.remove("hero-live");
      if (toggle) toggle.hidden = true;
      for (var i = 0; i < cleanup.length; i++) cleanup[i]();
      cleanup.length = 0;
      device.destroy();
    }
    teardown = stop;

    device.lost.then(stop);
    device.addEventListener("uncapturederror", function (event) {
      event.preventDefault();
      stop();
    });

    device.pushErrorScope("validation");

    context.configure({ device: device, format: format, alphaMode: "premultiplied" });

    var mesh = buildMesh();
    var vbuf = device.createBuffer({
      size: mesh.verts.byteLength,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST
    });
    device.queue.writeBuffer(vbuf, 0, mesh.verts);
    var ibuf = device.createBuffer({
      size: mesh.idx.byteLength,
      usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST
    });
    device.queue.writeBuffer(ibuf, 0, mesh.idx);

    var uniforms = new Float32Array(8);
    var ubuf = device.createBuffer({
      size: uniforms.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
    });

    var layout = device.createBindGroupLayout({
      entries: [{
        binding: 0,
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        buffer: { type: "uniform" }
      }]
    });
    var pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
    var bindGroup = device.createBindGroup({
      layout: layout,
      entries: [{ binding: 0, resource: { buffer: ubuf } }]
    });

    var blend = {
      color: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
      alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" }
    };

    var meshModule = device.createShaderModule({ code: MESH_WGSL });
    var meshPipeline = device.createRenderPipeline({
      layout: pipelineLayout,
      vertex: {
        module: meshModule,
        entryPoint: "vs",
        buffers: [{
          arrayStride: 8,
          attributes: [{ shaderLocation: 0, offset: 0, format: "float32x2" }]
        }]
      },
      fragment: {
        module: meshModule,
        entryPoint: "fs",
        targets: [{ format: format, blend: blend }]
      },
      primitive: { topology: "triangle-list", cullMode: "none", frontFace: "ccw" }
    });

    var traceModule = device.createShaderModule({ code: TRACE_WGSL });
    var tracePipeline = device.createRenderPipeline({
      layout: pipelineLayout,
      vertex: { module: traceModule, entryPoint: "vs" },
      fragment: {
        module: traceModule,
        entryPoint: "fs",
        targets: [{ format: format, blend: blend }]
      },
      primitive: { topology: "triangle-list" }
    });

    var setupError = await device.popErrorScope();
    if (setupError || !alive) { stop(); return; }

    var motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    var visible = false;      // set by the IntersectionObserver
    var paused = false;       // set by the button
    var dirty = true;         // a frame is owed; cleared only by a real draw
    var activated = false;    // first frame validated, SVG replaced
    var activating = false;
    var sceneTime = 0;
    var lastFrame = 0;
    var dpr = 1;

    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
      var limit = device.limits.maxTextureDimension2D;
      var w = Math.max(1, Math.min(limit, Math.round(canvas.clientWidth * dpr)));
      var h = Math.max(1, Math.min(limit, Math.round(canvas.clientHeight * dpr)));
      if (canvas.width === w && canvas.height === h) return false;
      canvas.width = w;
      canvas.height = h;
      return true;
    }

    function draw(time) {
      var w = canvas.width, h = canvas.height;
      var aspect = w / h;
      // Wide: cylinder right of the text. Narrow: centred and smaller.
      var wide = Math.min(1, Math.max(0, (aspect - 0.9) / 0.8));
      uniforms[0] = w;
      uniforms[1] = h;
      uniforms[2] = time;
      uniforms[3] = 0.5 - 0.5 * Math.cos(time * 0.45);
      uniforms[4] = 0.12 + 0.42 * wide;
      uniforms[5] = 0.06;
      uniforms[6] = Math.min(1, 0.45 + 0.4 * aspect);
      uniforms[7] = dpr;
      device.queue.writeBuffer(ubuf, 0, uniforms);

      var encoder = device.createCommandEncoder();
      var pass = encoder.beginRenderPass({
        colorAttachments: [{
          view: context.getCurrentTexture().createView(),
          clearValue: { r: 0, g: 0, b: 0, a: 0 },
          loadOp: "clear",
          storeOp: "store"
        }]
      });
      pass.setBindGroup(0, bindGroup);
      pass.setPipeline(meshPipeline);
      pass.setVertexBuffer(0, vbuf);
      pass.setIndexBuffer(ibuf, "uint16");
      pass.drawIndexed(mesh.idx.length);
      // The traces live in the lower part of the hero only.
      var top = Math.floor(h * 0.72);
      if (h - top > 0) {
        pass.setScissorRect(0, top, w, h - top);
        pass.setPipeline(tracePipeline);
        pass.draw(3);
      }
      pass.end();
      device.queue.submit([encoder.finish()]);
    }

    // Any failure while drawing ends the scene and brings the SVG back.
    function safeDraw(time) {
      if (!alive) return;
      try {
        draw(time);
        dirty = false;
      } catch (err) {
        stop();
      }
    }

    function shownTime() {
      return motion.matches ? STILL_TIME : sceneTime;
    }

    function onScreen() {
      return visible && !document.hidden;
    }

    // The IntersectionObserver reports one frame late; this is the
    // synchronous check used right before a draw.
    function inView() {
      var r = canvas.getBoundingClientRect();
      return r.bottom > 0 && r.top < window.innerHeight &&
             r.right > 0 && r.left < window.innerWidth;
    }

    function running() {
      return alive && activated && onScreen() && !motion.matches && !paused;
    }

    function frame(now) {
      raf = 0;
      if (!running()) return;
      if (now - lastFrame >= FRAME_MS - 1) {
        var dt = lastFrame ? Math.min(0.1, (now - lastFrame) / 1000) : 0;
        lastFrame = now;
        sceneTime += dt;
        if (inView()) safeDraw(sceneTime);
      }
      schedule();
    }

    function schedule() {
      if (!raf && running()) raf = requestAnimationFrame(frame);
    }

    // First frame: drawn only once the canvas can be seen, and checked
    // before the SVG is replaced. If the canvas was resized (or the motion
    // preference changed) while the check was pending, the checked frame is
    // no longer the one on the canvas, so the check is repeated.
    async function activate() {
      activating = true;
      for (;;) {
        var ok = true;
        resize();
        device.pushErrorScope("validation");
        safeDraw(shownTime());
        try {
          await device.queue.onSubmittedWorkDone();
        } catch (err) {
          ok = false;
        }
        try {
          if (await device.popErrorScope()) ok = false;
        } catch (err) {
          ok = false;
        }
        if (!ok || !alive) { activating = false; stop(); return; }
        if (!dirty) break;
        // Owed again and no longer visible: a later refresh starts over.
        if (!onScreen()) { activating = false; return; }
      }
      activating = false;
      activated = true;
      hero.classList.add("hero-live");
      refresh();
    }

    // The one place that decides what happens after any state change.
    // Nothing is submitted while the canvas cannot be seen; a frame owed from
    // a resize or a changed motion preference stays owed until it is drawn.
    function refresh() {
      if (!alive) return;
      if (toggle) {
        toggle.hidden = !activated || motion.matches;
        toggle.textContent = paused ? "Play animation" : "Pause animation";
      }
      if (!onScreen()) {
        if (raf) { cancelAnimationFrame(raf); raf = 0; }
        return;
      }
      if (!activated) {
        if (!activating) activate();
        return;
      }
      if (running()) {
        lastFrame = 0;
        schedule();
        return;
      }
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      if (dirty) safeDraw(shownTime());
    }

    function onMotionChange() {
      dirty = true;
      refresh();
    }

    function onToggle() {
      paused = !paused;
      refresh();
    }

    sceneTime = 2.0;

    var resizeObserver = new ResizeObserver(function () {
      if (!alive || !resize()) return;
      dirty = true;
      if (running() && inView()) {
        safeDraw(sceneTime);   // redraw at once so a resize does not flash
      } else {
        refresh();
      }
    });
    cleanup.push(function () { resizeObserver.disconnect(); });
    resizeObserver.observe(canvas);

    var intersectionObserver = new IntersectionObserver(function (entries) {
      visible = entries[entries.length - 1].isIntersecting;
      refresh();
    });
    cleanup.push(function () { intersectionObserver.disconnect(); });
    intersectionObserver.observe(canvas);

    cleanup.push(function () {
      document.removeEventListener("visibilitychange", refresh);
      motion.removeEventListener("change", onMotionChange);
      if (toggle) toggle.removeEventListener("click", onToggle);
    });
    document.addEventListener("visibilitychange", refresh);
    motion.addEventListener("change", onMotionChange);
    if (toggle) toggle.addEventListener("click", onToggle);
  }

  start().catch(function () {
    if (teardown) teardown();
    hero.classList.remove("hero-live");
    if (toggle) toggle.hidden = true;
  });
})();
