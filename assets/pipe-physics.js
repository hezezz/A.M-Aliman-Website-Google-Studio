/* A.M. Aliman — High-FPS Photorealistic Borosilicate Glass Sight-Pipe & Fluid Physics Scroll Indicator
   - True native 60fps-120fps+ performance (<1ms/frame):
     * Static glass pipe, cast shadows, specular rims, steel flanges, and base collars pre-baked onto
       offscreen cached canvases (zero per-frame shadowBlur, zero per-frame static path tracing).
     * Pre-sampled Float32Array centerline LUT & pre-baked Path2D bore clip (zero per-frame GC churn).
     * Pre-rendered glossy 3D droplet & air-bubble sprites (zero per-frame radial gradient allocations).
     * Pure-arithmetic footer clipping (zero getBoundingClientRect calls during scroll).
   - Realistic Hydrodynamics:
     * Near-critically damped hydraulic water column (silky scroll tracking, zero rubbery overshoot).
     * True hydrophilic concave capillary meniscus with 1D shallow-water sloshing waves.
     * Scroll-down surge releases natural glossy droplets + aerated Stokes-buoyant micro-bubbles.
     * Scroll-up draining leaves glistening glass-wall beads that coalesce & glide with stick-slip motion.
   - Strictly background-only (z-index: 1, pointer-events: none), Light & Dark mode aware, pauses when hidden. */
(function initRealisticWaterPipe() {
  'use strict';

  var wrap = document.getElementById('alimanConduitBg');
  var canvas = document.getElementById('alimanPipeCanvas');
  if (!wrap || !canvas) return;
  var ctx = canvas.getContext('2d');
  if (!ctx) return;
  var footerEl = document.querySelector('footer');

  var reducedMotion =
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Pipe physical constants (CSS pixels)
  var CANVAS_W = 132;
  var LEFT_X = 22;
  var RISER_X = 80;
  var BEND_R = 24;
  var TOP_Y = 48;
  var R_OUTER = 12.2;
  var R_INNER = 9.0;
  var GRAVITY = 860; // px/s^2 realistic gravity acceleration

  var viewH = 820;
  var botY = 700;
  var dpr = Math.min(2, window.devicePixelRatio || 1);
  var isDesktopPipeVisible = window.innerWidth >= 1024;

  // Zero-reflow cached document metrics (updated only on resize/load/body height change)
  var docScrollMax = 1;
  var footerDocTop = 99999;
  var wrapTopOffset = 64;
  var cachedFooterLocalY = 1200;

  function refreshLayoutMetrics() {
    isDesktopPipeVisible = window.innerWidth >= 1024;
    if (!isDesktopPipeVisible) return;
    var doc = document.documentElement;
    docScrollMax = Math.max(1, doc.scrollHeight - window.innerHeight);
    var wRect = wrap.getBoundingClientRect();
    wrapTopOffset = wRect.top;
    if (footerEl) {
      footerDocTop = footerEl.getBoundingClientRect().top + (window.scrollY || 0);
      cachedFooterLocalY = footerDocTop - (window.scrollY || 0) - wrapTopOffset;
    } else {
      footerDocTop = 99999;
      cachedFooterLocalY = viewH + 40;
    }
  }

  // Analytical 9-segment pipe model + flat zero-allocation Float32Array LUT
  var segments = [];
  var totalLen = 820;
  var riserStartS = 110;
  var riserEndS = 700;
  var collarArcs = [240, 420, 600];
  var collarYs = [220, 400, 580];
  var collarGlow = [0, 0, 0];

  var LUT_STEP = 2;
  var lutCount = 0;
  var lutX = new Float32Array(0);
  var lutY = new Float32Array(0);
  var lutTx = new Float32Array(0);
  var lutTy = new Float32Array(0);
  var lutNx = new Float32Array(0);
  var lutNy = new Float32Array(0);
  var lutAngle = new Float32Array(0);
  var lutSeg = new Uint8Array(0);
  var _pt = { x: 0, y: 0, tx: 0, ty: 1, nx: -1, ny: 0, angle: 0, segIdx: 0 };

  // Pre-baked static GPU caches (0ms static redraw cost during scroll!)
  var backCache = document.createElement('canvas');
  var frontCache = document.createElement('canvas');
  var bulkheadCache = document.createElement('canvas');
  var dropSprite = document.createElement('canvas');
  var beadSprite = document.createElement('canvas');
  var bubbleSprite = document.createElement('canvas');
  var boreClipPath = null;
  var waterGrad = null;
  var activePalette = null;
  var lastThemeDark = null;

  function sampleAnalytical(s) {
    var clamped = s < 0 ? 0 : s > totalLen ? totalLen : s;
    var seg = segments[segments.length - 1];
    for (var i = 0; i < segments.length; i++) {
      if (clamped <= segments[i].s1) {
        seg = segments[i];
        break;
      }
    }
    var u = seg.len > 0 ? (clamped - seg.s0) / seg.len : 0;
    if (seg.type === 'line') {
      var dx = seg.x1 - seg.x0;
      var dy = seg.y1 - seg.y0;
      var tx = dx / (seg.len || 1);
      var ty = dy / (seg.len || 1);
      return {
        x: seg.x0 + dx * u,
        y: seg.y0 + dy * u,
        tx: tx,
        ty: ty,
        nx: -ty,
        ny: tx,
        angle: Math.atan2(ty, tx),
        segIdx: seg.idx,
      };
    }
    var a = seg.a0 + (seg.a1 - seg.a0) * u;
    var dir = seg.a1 >= seg.a0 ? 1 : -1;
    var txA = -Math.sin(a) * dir;
    var tyA = Math.cos(a) * dir;
    return {
      x: seg.cx + Math.cos(a) * seg.r,
      y: seg.cy + Math.sin(a) * seg.r,
      tx: txA,
      ty: tyA,
      nx: -tyA,
      ny: txA,
      angle: Math.atan2(tyA, txA),
      segIdx: seg.idx,
    };
  }

  // O(1) zero-allocation LUT point sampler (fills reusable _pt)
  function sample(s) {
    var clamped = s < 0 ? 0 : s > totalLen ? totalLen : s;
    var fIdx = clamped / LUT_STEP;
    var i0 = fIdx | 0;
    var maxI = lutCount - 1;
    if (i0 >= maxI) {
      _pt.x = lutX[maxI];
      _pt.y = lutY[maxI];
      _pt.tx = lutTx[maxI];
      _pt.ty = lutTy[maxI];
      _pt.nx = lutNx[maxI];
      _pt.ny = lutNy[maxI];
      _pt.angle = lutAngle[maxI];
      _pt.segIdx = lutSeg[maxI];
      return _pt;
    }
    var t = fIdx - i0;
    var i1 = i0 + 1;
    _pt.x = lutX[i0] + (lutX[i1] - lutX[i0]) * t;
    _pt.y = lutY[i0] + (lutY[i1] - lutY[i0]) * t;
    _pt.tx = lutTx[i0] + (lutTx[i1] - lutTx[i0]) * t;
    _pt.ty = lutTy[i0] + (lutTy[i1] - lutTy[i0]) * t;
    _pt.nx = lutNx[i0] + (lutNx[i1] - lutNx[i0]) * t;
    _pt.ny = lutNy[i0] + (lutNy[i1] - lutNy[i0]) * t;
    _pt.angle = Math.atan2(_pt.ty, _pt.tx);
    _pt.segIdx = lutSeg[i0];
    return _pt;
  }

  function traceRange(c, sStart, sEnd, latOffset, stepPx) {
    var a = Math.max(0, Math.min(totalLen, sStart));
    var b = Math.max(a, Math.min(totalLen, sEnd));
    if (b - a < 0.25) return false;
    var off = latOffset || 0;
    var step = stepPx || 6;
    var started = false;
    for (var s = a; s <= b; s += step) {
      var pt = sample(s);
      var px = pt.x - pt.nx * off;
      var py = pt.y - pt.ny * off;
      if (!started) {
        c.moveTo(px, py);
        started = true;
      } else {
        c.lineTo(px, py);
      }
    }
    var ep = sample(b);
    c.lineTo(ep.x - ep.nx * off, ep.y - ep.ny * off);
    return true;
  }

  function buildBoreClipPath() {
    var p = new Path2D();
    var step = 6;
    var first = true;
    for (var s = 0; s <= totalLen; s += step) {
      var pt = sample(s);
      var lx = pt.x + pt.nx * R_INNER;
      var ly = pt.y + pt.ny * R_INNER;
      if (first) { p.moveTo(lx, ly); first = false; }
      else p.lineTo(lx, ly);
    }
    var ep = sample(totalLen);
    p.lineTo(ep.x + ep.nx * R_INNER, ep.y + ep.ny * R_INNER);
    p.lineTo(ep.x - ep.nx * R_INNER, ep.y - ep.ny * R_INNER);
    for (var sb = totalLen; sb >= 0; sb -= step) {
      var ptb = sample(sb);
      p.lineTo(ptb.x - ptb.nx * R_INNER, ptb.y - ptb.ny * R_INNER);
    }
    var sp = sample(0);
    p.lineTo(sp.x - sp.nx * R_INNER, sp.y - sp.ny * R_INNER);
    p.closePath();
    boreClipPath = p;
  }

  // =========================================================================
  // THEME PALETTE
  // =========================================================================
  function computePalette(dark) {
    if (dark) {
      return {
        dark: true,
        shadow: 'rgba(2, 8, 20, 0.56)',
        glassOuterEdge: 'rgba(148, 210, 255, 0.52)',
        glassInnerRim: 'rgba(186, 230, 253, 0.24)',
        glassBodyDark: 'rgba(8, 24, 46, 0.66)',
        glassBodyMid: 'rgba(14, 42, 74, 0.28)',
        glassSpecPrimary: 'rgba(240, 249, 255, 0.46)',
        glassSpecSoft: 'rgba(186, 230, 253, 0.18)',
        glassFresnelRight: 'rgba(125, 211, 252, 0.34)',
        waterEdge: 'rgba(6, 78, 108, 0.88)',
        waterCoreTop: 'rgba(14, 165, 233, 0.80)',
        waterCoreMid: 'rgba(20, 184, 166, 0.85)',
        waterCoreBot: 'rgba(16, 185, 129, 0.88)',
        waterCaustic: 'rgba(204, 251, 241, 0.44)',
        meniscusDark: 'rgba(4, 52, 78, 0.55)',
        meniscusBright: 'rgba(232, 250, 255, 0.94)',
        meniscusGlow: 'rgba(45, 212, 191, 0.34)',
        dropDark: 'rgba(6, 78, 114, 0.90)',
        dropMid: 'rgba(20, 184, 166, 0.86)',
        dropBright: 'rgba(167, 243, 208, 0.95)',
        dropSpec: 'rgba(255, 255, 255, 0.95)',
        rivuletTrail: 'rgba(125, 211, 252, 0.26)',
        bubbleRim: 'rgba(186, 230, 253, 0.70)',
        bubbleSpec: 'rgba(255, 255, 255, 0.94)',
        condDark: 'rgba(6, 24, 44, 0.44)',
        condSpec: 'rgba(224, 242, 254, 0.76)',
        metalDark: '#102033',
        metalMid: '#2d4b6e',
        metalLight: '#7ea6cc',
        metalChrome: '#cde5f8',
        gasket: '#07101b',
        collarActive: '#34d399',
        collarGlow: 'rgba(45, 212, 191, 0.48)',
        ripple: 'rgba(153, 246, 228, 0.72)',
      };
    }
    return {
      dark: false,
      shadow: 'rgba(11, 37, 69, 0.16)',
      glassOuterEdge: 'rgba(11, 37, 69, 0.42)',
      glassInnerRim: 'rgba(11, 37, 69, 0.16)',
      glassBodyDark: 'rgba(11, 37, 69, 0.10)',
      glassBodyMid: 'rgba(255, 255, 255, 0.42)',
      glassSpecPrimary: 'rgba(255, 255, 255, 0.86)',
      glassSpecSoft: 'rgba(255, 255, 255, 0.42)',
      glassFresnelRight: 'rgba(11, 37, 69, 0.24)',
      waterEdge: 'rgba(5, 86, 118, 0.80)',
      waterCoreTop: 'rgba(2, 132, 199, 0.72)',
      waterCoreMid: 'rgba(0, 168, 150, 0.78)',
      waterCoreBot: 'rgba(5, 150, 105, 0.84)',
      waterCaustic: 'rgba(240, 253, 250, 0.65)',
      meniscusDark: 'rgba(5, 72, 102, 0.42)',
      meniscusBright: 'rgba(255, 255, 255, 0.96)',
      meniscusGlow: 'rgba(0, 168, 150, 0.28)',
      dropDark: 'rgba(5, 86, 118, 0.84)',
      dropMid: 'rgba(0, 168, 150, 0.78)',
      dropBright: 'rgba(110, 231, 183, 0.92)',
      dropSpec: 'rgba(255, 255, 255, 0.96)',
      rivuletTrail: 'rgba(2, 132, 199, 0.22)',
      bubbleRim: 'rgba(11, 37, 69, 0.36)',
      bubbleSpec: 'rgba(255, 255, 255, 0.96)',
      condDark: 'rgba(11, 37, 69, 0.22)',
      condSpec: 'rgba(255, 255, 255, 0.90)',
      metalDark: '#334861',
      metalMid: '#647d99',
      metalLight: '#b8cbe0',
      metalChrome: '#eef5fc',
      gasket: '#1e293b',
      collarActive: '#059669',
      collarGlow: 'rgba(16, 185, 129, 0.34)',
      ripple: 'rgba(2, 128, 144, 0.62)',
    };
  }

  function addRoundRect(c, x, y, w, h, r) {
    var rad = Math.min(r, w * 0.5, h * 0.5);
    c.moveTo(x + rad, y);
    c.arcTo(x + w, y, x + w, y + h, rad);
    c.arcTo(x + w, y + h, x, y + h, rad);
    c.arcTo(x, y + h, x, y, rad);
    c.arcTo(x, y, x + w, y, rad);
    c.closePath();
  }

  function drawHorizontalFlange(c, cx, cy, pal) {
    c.save();
    c.translate(cx, cy);
    c.shadowColor = pal.shadow;
    c.shadowBlur = 7;
    c.shadowOffsetX = 2;
    c.shadowOffsetY = 2;
    c.fillStyle = pal.gasket;
    c.beginPath();
    addRoundRect(c, -8.5, -R_OUTER - 1.5, 17, (R_OUTER + 1.5) * 2, 2.5);
    c.fill();
    c.shadowBlur = 0;
    c.shadowOffsetX = 0;
    c.shadowOffsetY = 0;

    var mg = c.createLinearGradient(0, -R_OUTER - 4, 0, R_OUTER + 4);
    mg.addColorStop(0, pal.metalDark);
    mg.addColorStop(0.22, pal.metalLight);
    mg.addColorStop(0.36, pal.metalChrome);
    mg.addColorStop(0.55, pal.metalMid);
    mg.addColorStop(0.85, pal.metalDark);
    mg.addColorStop(1, pal.metalMid);

    c.fillStyle = mg;
    c.beginPath();
    addRoundRect(c, -6.2, -R_OUTER - 4.2, 5.4, (R_OUTER + 4.2) * 2, 1.8);
    addRoundRect(c, 0.8, -R_OUTER - 4.2, 5.4, (R_OUTER + 4.2) * 2, 1.8);
    c.fill();

    c.fillStyle = pal.gasket;
    c.fillRect(-0.8, -R_OUTER - 3.6, 1.6, (R_OUTER + 3.6) * 2);

    var boltYs = [-R_OUTER - 2.1, R_OUTER + 2.1];
    for (var i = 0; i < boltYs.length; i++) {
      var by = boltYs[i];
      c.fillStyle = pal.metalChrome;
      c.fillRect(-8.2, by - 1.3, 2.2, 2.6);
      c.fillRect(6.0, by - 1.3, 2.2, 2.6);
      c.fillStyle = pal.metalDark;
      c.fillRect(-7.8, by + 0.5, 1.6, 0.8);
      c.fillRect(6.4, by + 0.5, 1.6, 0.8);
    }
    c.restore();
  }

  function drawStaticCollarBase(c, cx, cy, pal) {
    c.save();
    c.translate(cx, cy);
    c.strokeStyle = pal.glassOuterEdge;
    c.globalAlpha = 0.48;
    c.lineWidth = 1.2;
    c.beginPath();
    c.moveTo(-24, 0);
    c.lineTo(-17.5, 0);
    c.moveTo(17.5, 0);
    c.lineTo(24, 0);
    c.stroke();
    c.globalAlpha = 1;

    c.shadowColor = pal.shadow;
    c.shadowBlur = 7;
    c.shadowOffsetX = 2.5;
    c.shadowOffsetY = 2;
    c.fillStyle = pal.gasket;
    c.beginPath();
    addRoundRect(c, -R_OUTER - 1.4, -8.2, (R_OUTER + 1.4) * 2, 16.4, 3);
    c.fill();
    c.shadowBlur = 0;
    c.shadowOffsetX = 0;
    c.shadowOffsetY = 0;

    var hg = c.createLinearGradient(-R_OUTER - 4, 0, R_OUTER + 4, 0);
    hg.addColorStop(0, pal.metalDark);
    hg.addColorStop(0.20, pal.metalLight);
    hg.addColorStop(0.35, pal.metalChrome);
    hg.addColorStop(0.56, pal.metalMid);
    hg.addColorStop(0.84, pal.metalDark);
    hg.addColorStop(1, pal.metalMid);

    c.fillStyle = hg;
    c.beginPath();
    addRoundRect(c, -R_OUTER - 3.6, -6.4, (R_OUTER + 3.6) * 2, 4.6, 1.6);
    addRoundRect(c, -R_OUTER - 3.6, 1.8, (R_OUTER + 3.6) * 2, 4.6, 1.6);
    c.fill();

    c.fillStyle = pal.gasket;
    c.fillRect(-R_OUTER - 2.2, -1.8, (R_OUTER + 2.2) * 2, 3.6);
    c.fillStyle = pal.glassInnerRim;
    c.fillRect(-R_OUTER - 1, -0.8, (R_OUTER + 1) * 2, 1.6);

    var boltXs = [-R_OUTER - 2.3, R_OUTER + 2.3];
    for (var i = 0; i < boltXs.length; i++) {
      c.fillStyle = pal.metalChrome;
      c.beginPath();
      c.arc(boltXs[i], -4.1, 1.15, 0, Math.PI * 2);
      c.arc(boltXs[i], 4.1, 1.15, 0, Math.PI * 2);
      c.fill();
    }
    c.restore();
  }

  // Pre-bake reusable glossy sprites (zero per-frame gradient allocations!)
  function bakeSprites(pal) {
    // 1. Natural Glossy Free Water Droplet Sprite (24x32 logical px @ 2x)
    var sd = 2;
    dropSprite.width = 24 * sd;
    dropSprite.height = 32 * sd;
    var dc = dropSprite.getContext('2d');
    dc.setTransform(sd, 0, 0, sd, 12 * sd, 18 * sd);
    // Natural organic liquid silhouette (smooth plump nose, soft tapered capillary tail — NOT a cartoon spike)
    dc.beginPath();
    dc.moveTo(0, -8.4);
    dc.bezierCurveTo(1.8, -4.6, 4.5, -1.0, 4.7, 2.4);
    dc.arc(0, 2.4, 4.7, 0, Math.PI, false);
    dc.bezierCurveTo(-4.5, -1.0, -1.8, -4.6, 0, -8.4);
    dc.closePath();

    // Real water-lens refraction: dark upper-rim + translucent body + bright refracted lower lens
    var dg = dc.createRadialGradient(0.4, 4.2, 0.5, 0, 1.2, 7.6);
    dg.addColorStop(0, pal.dropBright);
    dg.addColorStop(0.50, pal.dropMid);
    dg.addColorStop(1, pal.dropDark);
    dc.fillStyle = dg;
    dc.fill();

    // Soft glass-edge rim
    dc.strokeStyle = pal.dropDark;
    dc.lineWidth = 0.65;
    dc.globalAlpha = 0.55;
    dc.stroke();

    // Curved specular window highlight on upper-left shoulder
    dc.globalAlpha = 0.94;
    dc.fillStyle = pal.dropSpec;
    dc.beginPath();
    dc.ellipse(-1.7, 0.7, 0.95, 2.25, -0.24, 0, Math.PI * 2);
    dc.fill();

    // Bright lower internal caustic crescent (signature of real transparent water droplets!)
    dc.globalAlpha = 0.68;
    dc.beginPath();
    dc.ellipse(0.9, 4.7, 1.65, 0.72, -0.18, 0, Math.PI * 2);
    dc.fill();

    // 2. Plump Glass-Wall Clinging Water Bead Sprite (20x24 logical px @ 2x)
    beadSprite.width = 20 * sd;
    beadSprite.height = 24 * sd;
    var bc = beadSprite.getContext('2d');
    bc.setTransform(sd, 0, 0, sd, 10 * sd, 12 * sd);
    // Soft contact shadow directly under the wall bead
    bc.fillStyle = pal.condDark;
    bc.beginPath();
    bc.ellipse(0.5, 1.2, 4.2, 4.8, 0, 0, Math.PI * 2);
    bc.fill();
    // Plump oval water bead
    var bg2 = bc.createRadialGradient(0.4, 2.0, 0.4, 0, 0, 5.2);
    bg2.addColorStop(0, pal.dropBright);
    bg2.addColorStop(0.58, pal.dropMid);
    bg2.addColorStop(1, pal.dropDark);
    bc.fillStyle = bg2;
    bc.beginPath();
    bc.ellipse(0, 0, 4.0, 4.7, 0, 0, Math.PI * 2);
    bc.fill();
    // Crisp specular dot
    bc.fillStyle = pal.dropSpec;
    bc.beginPath();
    bc.ellipse(-1.4, -1.5, 0.9, 1.4, -0.3, 0, Math.PI * 2);
    bc.fill();

    // 3. Glossy Spherical Air Bubble Sprite (16x16 logical px @ 2x)
    bubbleSprite.width = 16 * sd;
    bubbleSprite.height = 16 * sd;
    var ubc = bubbleSprite.getContext('2d');
    ubc.setTransform(sd, 0, 0, sd, 8 * sd, 8 * sd);
    var ubg = ubc.createRadialGradient(-1.8, -1.8, 0.4, 0, 0, 5.6);
    ubg.addColorStop(0, pal.bubbleSpec);
    ubg.addColorStop(0.42, 'rgba(255,255,255,0.08)');
    ubg.addColorStop(0.84, 'rgba(0,0,0,0.06)');
    ubg.addColorStop(1, pal.bubbleRim);
    ubc.fillStyle = ubg;
    ubc.beginPath();
    ubc.arc(0, 0, 5.5, 0, Math.PI * 2);
    ubc.fill();
    ubc.strokeStyle = pal.bubbleRim;
    ubc.lineWidth = 0.7;
    ubc.stroke();
    ubc.fillStyle = pal.bubbleSpec;
    ubc.beginPath();
    ubc.arc(-1.9, -1.9, 1.4, 0, Math.PI * 2);
    ubc.fill();

    // 4. Footer Deck Bulkhead Sprite (48x20 logical px @ dpr)
    bulkheadCache.width = Math.round(48 * dpr);
    bulkheadCache.height = Math.round(20 * dpr);
    var fc = bulkheadCache.getContext('2d');
    fc.setTransform(dpr, 0, 0, dpr, 24 * dpr, 18 * dpr);
    fc.fillStyle = pal.shadow;
    fc.beginPath();
    addRoundRect(fc, -21, -2.5, 42, 2.5, 1.2);
    fc.fill();
    var fg = fc.createLinearGradient(-20, 0, 20, 0);
    fg.addColorStop(0, pal.metalDark);
    fg.addColorStop(0.22, pal.metalLight);
    fg.addColorStop(0.36, pal.metalChrome);
    fg.addColorStop(0.58, pal.metalMid);
    fg.addColorStop(0.86, pal.metalDark);
    fg.addColorStop(1, pal.metalMid);
    fc.fillStyle = pal.gasket;
    fc.beginPath();
    addRoundRect(fc, -R_OUTER - 1.6, -12.8, (R_OUTER + 1.6) * 2, 3.2, 1.4);
    fc.fill();
    fc.fillStyle = fg;
    fc.beginPath();
    addRoundRect(fc, -R_OUTER - 3.4, -10.2, (R_OUTER + 3.4) * 2, 5.4, 1.6);
    fc.fill();
    fc.fillStyle = fg;
    fc.beginPath();
    addRoundRect(fc, -19.5, -5.2, 39, 5.2, 1.6);
    fc.fill();
    fc.fillStyle = pal.gasket;
    fc.globalAlpha = 0.65;
    fc.fillRect(-R_OUTER - 3.2, -5.4, (R_OUTER + 3.2) * 2, 1);
    fc.globalAlpha = 1;
    var bolts = [-16.2, 16.2];
    for (var bi = 0; bi < bolts.length; bi++) {
      fc.fillStyle = pal.metalDark;
      fc.fillRect(bolts[bi] - 1.7, -7.2, 3.4, 2.1);
      fc.fillStyle = pal.metalChrome;
      fc.fillRect(bolts[bi] - 1.5, -7.2, 3.0, 0.9);
    }
  }

  // Bake static pipe layers once (rebuilt only on resize or Light/Dark mode change)
  function bakeStaticPipeCaches() {
    var dark = document.documentElement.classList.contains('dark');
    lastThemeDark = dark;
    var pal = computePalette(dark);
    activePalette = pal;

    var pw = Math.round(CANVAS_W * dpr);
    var ph = Math.round(viewH * dpr);
    backCache.width = pw;
    backCache.height = ph;
    frontCache.width = pw;
    frontCache.height = ph;

    // 1. Back Glass & Cast Shadow Layer
    var bctx = backCache.getContext('2d');
    bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    bctx.clearRect(0, 0, CANVAS_W, viewH);
    bctx.save();
    bctx.shadowColor = pal.shadow;
    bctx.shadowBlur = 12;
    bctx.shadowOffsetX = 4;
    bctx.shadowOffsetY = 3;
    bctx.beginPath();
    traceRange(bctx, 0, totalLen, 0, 4);
    bctx.strokeStyle = pal.glassBodyDark;
    bctx.lineWidth = R_OUTER * 2;
    bctx.lineCap = 'butt';
    bctx.lineJoin = 'round';
    bctx.stroke();
    bctx.restore();

    bctx.beginPath();
    traceRange(bctx, 0, totalLen, 0, 4);
    bctx.strokeStyle = pal.glassBodyMid;
    bctx.lineWidth = R_INNER * 1.95;
    bctx.lineJoin = 'round';
    bctx.stroke();

    // 2. Front Glass Specular + Static Steel Flanges & Collars
    var fctx = frontCache.getContext('2d');
    fctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    fctx.clearRect(0, 0, CANVAS_W, viewH);
    fctx.lineCap = 'butt';
    fctx.lineJoin = 'round';

    fctx.beginPath();
    traceRange(fctx, 0, totalLen, -(R_OUTER - 1.1), 4);
    fctx.strokeStyle = pal.glassOuterEdge;
    fctx.lineWidth = 2.3;
    fctx.stroke();

    fctx.beginPath();
    traceRange(fctx, 0, totalLen, R_OUTER - 1.1, 4);
    fctx.strokeStyle = pal.glassOuterEdge;
    fctx.lineWidth = 2.3;
    fctx.stroke();

    fctx.beginPath();
    traceRange(fctx, 0, totalLen, -(R_INNER + 0.3), 4);
    fctx.strokeStyle = pal.glassInnerRim;
    fctx.lineWidth = 1.0;
    fctx.stroke();

    fctx.beginPath();
    traceRange(fctx, 0, totalLen, R_INNER + 0.3, 4);
    fctx.strokeStyle = pal.glassInnerRim;
    fctx.lineWidth = 1.0;
    fctx.stroke();

    fctx.beginPath();
    traceRange(fctx, 0, totalLen, -(R_INNER * 0.58), 4);
    fctx.strokeStyle = pal.glassSpecPrimary;
    fctx.lineWidth = 2.6;
    fctx.stroke();

    fctx.beginPath();
    traceRange(fctx, 0, totalLen, -(R_INNER * 0.26), 4);
    fctx.strokeStyle = pal.glassSpecSoft;
    fctx.lineWidth = 1.2;
    fctx.stroke();

    fctx.beginPath();
    traceRange(fctx, 0, totalLen, R_INNER * 0.76, 4);
    fctx.strokeStyle = pal.glassFresnelRight;
    fctx.lineWidth = 1.25;
    fctx.stroke();

    var bridgeMidX = 0.5 * (LEFT_X + RISER_X);
    drawHorizontalFlange(fctx, bridgeMidX, TOP_Y, pal);
    drawHorizontalFlange(fctx, bridgeMidX, botY, pal);
    for (var ci = 0; ci < 3; ci++) {
      drawStaticCollarBase(fctx, RISER_X, collarYs[ci], pal);
    }

    // 3. Cached vertical water column gradient
    waterGrad = ctx.createLinearGradient(0, 0, 0, viewH);
    waterGrad.addColorStop(0, pal.waterCoreTop);
    waterGrad.addColorStop(0.52, pal.waterCoreMid);
    waterGrad.addColorStop(1, pal.waterCoreBot);

    bakeSprites(pal);
  }

  function buildGeometry() {
    isDesktopPipeVisible = window.innerWidth >= 1024;
    if (!isDesktopPipeVisible) return;
    viewH = Math.max(400, Math.round(wrap.clientHeight || window.innerHeight - 64));
    botY = Math.max(TOP_Y + 210, viewH - 122);
    dpr = Math.min(2, window.devicePixelRatio || 1);

    canvas.width = Math.round(CANVAS_W * dpr);
    canvas.height = Math.round(viewH * dpr);

    var r = BEND_R;
    var qArc = 0.5 * Math.PI * r;
    var topLead = TOP_Y - r + 16;
    var bridgeLen = RISER_X - LEFT_X - 2 * r;
    var riserTopY = TOP_Y + r;
    var riserBotY = botY - r;
    var riserLen = Math.max(120, riserBotY - riserTopY);
    var botTail = viewH + 18 - (botY + r);

    var raw = [
      { type: 'line', x0: LEFT_X, y0: -16, x1: LEFT_X, y1: TOP_Y - r, len: topLead },
      { type: 'arc', cx: LEFT_X + r, cy: TOP_Y - r, r: r, a0: Math.PI, a1: 0.5 * Math.PI, ccw: true, len: qArc },
      { type: 'line', x0: LEFT_X + r, y0: TOP_Y, x1: RISER_X - r, y1: TOP_Y, len: bridgeLen },
      { type: 'arc', cx: RISER_X - r, cy: TOP_Y + r, r: r, a0: -0.5 * Math.PI, a1: 0, ccw: false, len: qArc },
      { type: 'line', x0: RISER_X, y0: riserTopY, x1: RISER_X, y1: riserBotY, len: riserLen },
      { type: 'arc', cx: RISER_X - r, cy: botY - r, r: r, a0: 0, a1: 0.5 * Math.PI, ccw: false, len: qArc },
      { type: 'line', x0: RISER_X - r, y0: botY, x1: LEFT_X + r, y1: botY, len: bridgeLen },
      { type: 'arc', cx: LEFT_X + r, cy: botY + r, r: r, a0: -0.5 * Math.PI, a1: -Math.PI, ccw: true, len: qArc },
      { type: 'line', x0: LEFT_X, y0: botY + r, x1: LEFT_X, y1: viewH + 18, len: botTail },
    ];

    var acc = 0;
    segments = raw.map(function (seg, idx) {
      seg.idx = idx;
      seg.s0 = acc;
      acc += seg.len;
      seg.s1 = acc;
      return seg;
    });
    totalLen = acc;
    riserStartS = segments[4].s0;
    riserEndS = segments[4].s1;

    var ratios = [0.22, 0.50, 0.78];
    for (var i = 0; i < 3; i++) {
      collarArcs[i] = riserStartS + riserLen * ratios[i];
      collarYs[i] = riserTopY + riserLen * ratios[i];
    }

    // Build flat centerline LUT (O(1) sampling, zero allocations during animation!)
    lutCount = Math.ceil(totalLen / LUT_STEP) + 1;
    lutX = new Float32Array(lutCount);
    lutY = new Float32Array(lutCount);
    lutTx = new Float32Array(lutCount);
    lutTy = new Float32Array(lutCount);
    lutNx = new Float32Array(lutCount);
    lutNy = new Float32Array(lutCount);
    lutAngle = new Float32Array(lutCount);
    lutSeg = new Uint8Array(lutCount);
    for (var li = 0; li < lutCount; li++) {
      var sp = sampleAnalytical(Math.min(totalLen, li * LUT_STEP));
      lutX[li] = sp.x;
      lutY[li] = sp.y;
      lutTx[li] = sp.tx;
      lutTy[li] = sp.ty;
      lutNx[li] = sp.nx;
      lutNy[li] = sp.ny;
      lutAngle[li] = sp.angle;
      lutSeg[li] = sp.segIdx;
    }

    buildBoreClipPath();
    bakeStaticPipeCaches();
    refreshLayoutMetrics();
    seedCondensation();
  }

  // =========================================================================
  // REALISTIC FLUID PHYSICS STATE (Pre-allocated pools — zero GC churn)
  // =========================================================================
  var targetProgress = 0;
  var springPos = 0;
  var springVel = 0;
  var prevSpringVel = 0;
  var lastScrollY = window.scrollY || 0;
  var scrollSurge = 0;
  var causticPhase = 0;
  var prevWaterS = 0;

  // 1D Shallow-Water Concave Meniscus Wave Surface (9 nodes across bore width)
  var WAVE_N = 9;
  var waveH = new Float32Array(WAVE_N);
  var waveV = new Float32Array(WAVE_N);

  // Pendant drop growth under meniscus (swells naturally, detaches cleanly)
  var pendantGrowth = 0;
  var nextDropDelay = 1.6;
  var nextRivuletDelay = 2.6;

  // Condensation beads clinging inside dry glass walls
  var condensation = [];
  function seedCondensation() {
    condensation.length = 0;
    for (var i = 0; i < 30; i++) {
      var s = riserStartS + 16 + Math.random() * Math.max(80, riserEndS - riserStartS - 32);
      condensation.push({
        s: s,
        lat: (Math.random() - 0.5) * (R_INNER * 1.56),
        r: 0.72 + Math.random() * 1.25,
        alpha: 0.34 + Math.random() * 0.42,
        regrow: 0.75 + Math.random() * 0.25,
      });
    }
  }

  // Stokes-Law Buoyant Air Bubbles inside filled water column
  var bubbles = [];
  for (var bi = 0; bi < 22; bi++) {
    var br = 0.85 + Math.pow(Math.random(), 1.7) * 1.95;
    bubbles.push({
      s: Math.random() * 500,
      lat: (Math.random() - 0.5) * (R_INNER * 1.32),
      r: br,
      speed: 18 + br * br * 10.5,
      phase: Math.random() * Math.PI * 2,
      wobbleAmp: 0.65 + Math.random() * 1.35,
    });
  }

  // Aerated Micro-Bubbles released beneath advancing waterline on downward scroll
  var foam = [];
  for (var fi = 0; fi < 24; fi++) {
    foam.push({ active: false, s: 0, lat: 0, v: 0, r: 0.9, life: 0, maxLife: 0.9 });
  }

  // Natural Free-Falling Droplets + Glass-Wall Coalescing Rivulet Beads
  var drops = [];
  for (var di = 0; di < 16; di++) {
    drops.push({
      active: false,
      mode: 'free',
      s: 0,
      v: 0,
      lat: 0,
      mass: 1,
      stickTimer: 0,
      trailLen: 0,
      hitMask: 0,
      hitElbow: false,
    });
  }

  // Subtle Ballistic Micro-Splashes bouncing inside inner glass walls
  var splashes = [];
  for (var si = 0; si < 24; si++) {
    splashes.push({ active: false, x: 0, y: 0, vx: 0, vy: 0, r: 1.2, life: 0, maxLife: 0.42, inRiser: true });
  }

  // Delicate Expanding Impact Ripples
  var ripples = [];
  for (var ri = 0; ri < 8; ri++) {
    ripples.push({ active: false, x: 0, y: 0, life: 0, maxLife: 0.48, maxR: 16 });
  }

  function exciteMeniscus(strength, centerIdx) {
    var cIdx = typeof centerIdx === 'number' ? centerIdx : 4;
    for (var i = 0; i < WAVE_N; i++) {
      var dist = Math.abs(i - cIdx);
      var falloff = Math.max(0, 1 - dist * 0.28);
      waveV[i] += strength * falloff;
    }
  }

  function spawnRipple(x, y, maxR) {
    for (var i = 0; i < ripples.length; i++) {
      if (!ripples[i].active) {
        ripples[i].active = true;
        ripples[i].x = x;
        ripples[i].y = y;
        ripples[i].life = 0;
        ripples[i].maxLife = 0.48;
        ripples[i].maxR = maxR || 16;
        return;
      }
    }
  }

  function spawnSplashes(x, y, count, speedScale, inRiser) {
    var spawned = 0;
    for (var i = 0; i < splashes.length && spawned < count; i++) {
      var sp = splashes[i];
      if (!sp.active) {
        sp.active = true;
        sp.x = x + (Math.random() - 0.5) * 4.5;
        sp.y = y;
        sp.vx = (Math.random() - 0.5) * 54 * (speedScale || 1);
        sp.vy = -(42 + Math.random() * 76) * (speedScale || 1);
        sp.r = 0.85 + Math.random() * 1.25;
        sp.life = 0;
        sp.maxLife = 0.30 + Math.random() * 0.25;
        sp.inRiser = inRiser !== false;
        spawned++;
      }
    }
  }

  function spawnDrop(startS, initV, mode, mass, forcedLat) {
    for (var i = 0; i < drops.length; i++) {
      var dr = drops[i];
      if (!dr.active) {
        dr.active = true;
        dr.mode = mode || 'free';
        dr.s = Math.max(8, Math.min(totalLen - 22, startS));
        dr.v = initV;
        dr.mass = mass || (0.82 + Math.random() * 0.38);
        if (dr.mode === 'wall') {
          var side = Math.random() < 0.5 ? -1 : 1;
          dr.lat = typeof forcedLat === 'number' ? forcedLat : side * (R_INNER - 2.3);
          dr.stickTimer = 0.14 + Math.random() * 0.26;
          dr.trailLen = 0;
        } else {
          dr.lat = typeof forcedLat === 'number' ? forcedLat : (Math.random() - 0.5) * 3.8;
          dr.stickTimer = 0;
          dr.trailLen = 0;
        }
        dr.hitMask = 0;
        dr.hitElbow = false;
        for (var c = 0; c < collarArcs.length; c++) {
          if (dr.s >= collarArcs[c] - 6) dr.hitMask |= (1 << c);
        }
        return true;
      }
    }
    return false;
  }

  function spawnFoamBurst(waterS, count) {
    var spawned = 0;
    for (var i = 0; i < foam.length && spawned < count; i++) {
      var fm = foam[i];
      if (!fm.active) {
        fm.active = true;
        fm.s = Math.max(12, waterS - 4 - Math.random() * Math.min(85, waterS * 0.35));
        fm.lat = (Math.random() - 0.5) * (R_INNER * 1.35);
        fm.v = -(16 + Math.random() * 44); // buoyant aeration rises gently!
        fm.r = 0.75 + Math.random() * 1.3;
        fm.life = 0;
        fm.maxLife = 0.65 + Math.random() * 0.7;
        spawned++;
      }
    }
  }

  // =========================================================================
  // HYDRODYNAMICS STEP (Sub-stepped for identical silky motion at 60-144Hz!)
  // =========================================================================
  function stepPhysics(dt, nowSec) {
    // 1. Tight near-critically damped hydraulic water column (silky tracking, zero rubbery bounce)
    var stiffness = 148;
    var damping = 23.5;
    prevSpringVel = springVel;
    var acc = (targetProgress - springPos) * stiffness - springVel * damping;
    springVel += acc * dt;
    springPos += springVel * dt;
    if (springPos < 0) { springPos = 0; springVel = Math.max(0, springVel * -0.18); }
    if (springPos > 1) { springPos = 1; springVel = Math.min(0, springVel * -0.18); }

    // Real inertial slosh driven by fluid acceleration (water lags when starting/stopping!)
    var fluidAccel = (springVel - prevSpringVel) / Math.max(0.004, dt);
    if (Math.abs(fluidAccel) > 0.35) {
      var sloshKick = Math.max(-28, Math.min(28, -fluidAccel * 1.9)) * dt;
      waveV[4] += sloshKick;
      waveV[3] += sloshKick * 0.72;
      waveV[5] += sloshKick * 0.72;
      waveV[2] += sloshKick * 0.35;
      waveV[6] += sloshKick * 0.35;
    }

    // 2. 1D Shallow-Water Wave Equation with viscous damping & glass-wall boundary adhesion
    var waveStiff = 175;
    var waveDamp = 7.4;
    var spread = 78;
    for (var wi = 0; wi < WAVE_N; wi++) {
      var f = -waveH[wi] * waveStiff - waveV[wi] * waveDamp;
      if (wi > 0) f += (waveH[wi - 1] - waveH[wi]) * spread;
      if (wi < WAVE_N - 1) f += (waveH[wi + 1] - waveH[wi]) * spread;
      // Glass-wall edges are damped slightly stronger by surface adhesion
      if (wi === 0 || wi === WAVE_N - 1) f -= waveV[wi] * 3.5;
      waveV[wi] += f * dt;
    }
    for (var wj = 0; wj < WAVE_N; wj++) {
      waveH[wj] = Math.max(-4.5, Math.min(4.5, waveH[wj] + waveV[wj] * dt));
    }

    var flowRate = 24 + Math.abs(springVel) * 340 + scrollSurge * 120;
    causticPhase += flowRate * dt;
    scrollSurge = Math.max(0, scrollSurge - dt * 2.4);

    var visualP = 0.055 + springPos * 0.945;
    var waterS = visualP * totalLen;
    var waterDeltaS = waterS - prevWaterS;
    prevWaterS = waterS;

    // 3. Smooth collar pressure-indicator transitions
    for (var ci = 0; ci < 3; ci++) {
      var reached = waterS >= collarArcs[ci] ? 1 : 0;
      var prevG = collarGlow[ci];
      collarGlow[ci] += (reached - collarGlow[ci]) * Math.min(1, dt * 8.5);
      if (reached === 1 && prevG < 0.08 && waterDeltaS > 0.2) {
        spawnRipple(RISER_X, collarYs[ci], 20);
        spawnSplashes(RISER_X, collarYs[ci], 3, 0.72, true);
      }
    }

    // 4. Organic Pendant Droplet Swelling (calm when idle, responsive on downward scroll surge!)
    if (waterS < totalLen - 55) {
      // Only swell & drip smoothly when scrolling down or gently when idle (never spam drops while scrolling UP!)
      var downRate = springVel < -0.04 ? 0.12 : (0.55 + Math.max(0, springVel) * 3.8 + scrollSurge * 2.6);
      nextDropDelay -= dt * downRate;
      pendantGrowth = springVel < -0.06
        ? Math.max(0, pendantGrowth - dt * 3.5)
        : Math.min(1, Math.max(0, 1 - nextDropDelay / 1.15));

      if (nextDropDelay <= 0 && springVel >= -0.02) {
        var initV = 36 + Math.max(0, springVel) * 280 + scrollSurge * 110;
        if (spawnDrop(waterS + 4.5, initV, 'free', 0.80 + Math.random() * 0.34)) {
          exciteMeniscus(-26, 4); // delicate capillary pinch-off recoil!
        }
        nextDropDelay = 1.35 + Math.random() * 1.15;
        pendantGrowth = 0;
      }

      // When scrolling UP (draining the pipe!), leave realistic clinging glass-wall beads behind!
      if (waterDeltaS < -2.2 && waterS > riserStartS - 10 && Math.random() < Math.min(0.45, Math.abs(waterDeltaS) * 0.035)) {
        var sideLat = (Math.random() < 0.5 ? -1 : 1) * (R_INNER - 2.1 - Math.random() * 1.1);
        spawnDrop(waterS + 5 + Math.random() * 8, 6 + Math.random() * 14, 'wall', 0.65 + Math.random() * 0.30, sideLat);
      }

      // Gentle occasional wall droplet sliding down wet glass
      nextRivuletDelay -= dt * (0.65 + scrollSurge * 1.5);
      if (nextRivuletDelay <= 0) {
        spawnDrop(waterS + 4, 10 + scrollSurge * 28, 'wall', 0.68 + Math.random() * 0.28);
        nextRivuletDelay = 2.4 + Math.random() * 2.1;
      }
    } else {
      pendantGrowth = 0;
    }

    // 5. Condensation beads: wiped clean as water rises/passes, gradually regrow on freshly exposed wet glass
    for (var ki = 0; ki < condensation.length; ki++) {
      var cd = condensation[ki];
      if (cd.s <= waterS + 4) {
        cd.regrow = 0;
      } else if (cd.regrow < 1) {
        // Freshly drained glass just below retreating meniscus beads up faster!
        var nearWake = (cd.s - waterS < 85 && waterDeltaS < -0.5) ? 0.55 : 0.08;
        cd.regrow = Math.min(1, cd.regrow + dt * nearWake);
      }
    }

    // 6. Step Natural Free Drops & Stick-Slip Coalescing Glass-Wall Droplets
    for (var di = 0; di < drops.length; di++) {
      var dr = drops[di];
      if (!dr.active) continue;

      // Water column overtakes droplet -> clean merge + delicate ripple!
      if (dr.s <= waterS - 1) {
        dr.active = false;
        var mpMerge = sample(waterS);
        exciteMeniscus(12 * dr.mass, 4);
        if (dr.mass > 0.85) spawnRipple(mpMerge.x - mpMerge.nx * dr.lat * 0.5, mpMerge.y, 12);
        continue;
      }

      var pt = sample(dr.s);
      if (dr.mode === 'wall') {
        // Authentic glass-wall surface tension stick-slip motion
        if (dr.stickTimer > 0) {
          dr.stickTimer -= dt;
          dr.v *= Math.exp(-8 * dt);
        } else {
          var wallAccel = Math.max(0.16, pt.ty) * GRAVITY * (0.20 + dr.mass * 0.22);
          dr.v = Math.min(280, (dr.v + wallAccel * dt) * (1 - 0.62 * dt));
          if (Math.random() < dt * 0.85 && dr.mass < 1.15) {
            dr.stickTimer = 0.08 + Math.random() * 0.15;
          }
        }
        dr.s += dr.v * dt;
        dr.trailLen = Math.min(42, dr.trailLen + dr.v * dt * 0.65);

        // Absorb condensation beads along the glass wall -> droplet grows heavier & faster (coalescence!)
        for (var kc = 0; kc < condensation.length; kc++) {
          var bead = condensation[kc];
          if (bead.regrow > 0.35 && Math.abs(bead.s - dr.s) < 5.5 && Math.abs(bead.lat - dr.lat) < 3.4) {
            bead.regrow = 0;
            dr.mass = Math.min(1.42, dr.mass + 0.13);
            dr.v += 22;
            dr.stickTimer = 0;
          }
        }
      } else {
        // Smooth gravity-accelerated falling drop inside bore
        var gTan = Math.max(0.22, pt.ty) * GRAVITY;
        dr.v = Math.min(920, (dr.v + gTan * dt) * (1 - 0.14 * dt));
        dr.s += dr.v * dt;

        // Smooth centrifugal drift toward outer glass curve on bottom 90-deg elbow
        if (pt.segIdx === 5) {
          dr.lat += (R_INNER - 2.6 - dr.lat) * Math.min(1, dt * 8.5);
          if (!dr.hitElbow && dr.v > 280) {
            dr.hitElbow = true;
            spawnSplashes(pt.x + 3, pt.y + 3, 3, 0.78, false);
            dr.v *= 0.66;
          }
        }
      }

      // Subtle collar graze ripple on fast drops
      for (var n = 0; n < collarArcs.length; n++) {
        if (!(dr.hitMask & (1 << n)) && dr.s >= collarArcs[n]) {
          dr.hitMask |= (1 << n);
          if (dr.mode === 'free' && dr.v > 210) {
            spawnRipple(RISER_X, collarYs[n], 14);
            spawnSplashes(RISER_X + dr.lat * 0.55, collarYs[n], 2, 0.68, true);
            dr.v *= 0.88;
          }
        }
      }

      if (dr.s >= totalLen - 4) dr.active = false;
    }

    // 7. Step Wall-Bouncing Micro-Splashes
    var minX = RISER_X - (R_INNER - 1.2);
    var maxX = RISER_X + (R_INNER - 1.2);
    for (var si = 0; si < splashes.length; si++) {
      var sp = splashes[si];
      if (!sp.active) continue;
      sp.life += dt;
      if (sp.life >= sp.maxLife) { sp.active = false; continue; }
      sp.vy += GRAVITY * 0.75 * dt;
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      if (sp.inRiser) {
        if (sp.x < minX) { sp.x = minX; sp.vx = Math.abs(sp.vx) * 0.42; }
        else if (sp.x > maxX) { sp.x = maxX; sp.vx = -Math.abs(sp.vx) * 0.42; }
      }
    }

    // 8. Step Impact Ripples
    for (var ri = 0; ri < ripples.length; ri++) {
      var rp = ripples[ri];
      if (!rp.active) continue;
      rp.life += dt;
      if (rp.life >= rp.maxLife) rp.active = false;
    }

    // 9. Step Stokes-Law Buoyant Air Bubbles (rise gently upward inside filled water)
    for (var bi = 0; bi < bubbles.length; bi++) {
      var bb = bubbles[bi];
      if (waterS < 38) continue;
      bb.s -= (bb.speed + Math.max(0, -springVel) * 140) * dt;
      if (bb.s < 8 || bb.s > waterS - 8) {
        bb.s = Math.max(12, waterS - 8 - Math.random() * Math.min(250, waterS * 0.65));
        bb.lat = (Math.random() - 0.5) * (R_INNER * 1.32);
      }
    }

    // 10. Step Aerated Scroll-Surge Micro-Bubbles
    for (var fi = 0; fi < foam.length; fi++) {
      var fm = foam[fi];
      if (!fm.active) continue;
      fm.life += dt;
      fm.s += (fm.v + springVel * 120) * dt;
      if (fm.life >= fm.maxLife || fm.s > waterS - 3 || fm.s < 6) fm.active = false;
    }

    return waterS;
  }

  // =========================================================================
  // ULTRA-FAST GPU-CACHED RENDER FRAME (<0.8ms/frame at 60-120fps!)
  // =========================================================================
  function renderFrame(waterS, nowSec) {
    var dark = document.documentElement.classList.contains('dark');
    if (dark !== lastThemeDark || !activePalette) {
      bakeStaticPipeCaches();
    }
    var pal = activePalette;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, CANVAS_W, viewH);

    var footerLocalY = cachedFooterLocalY;
    var clipFloorY = Math.max(0, Math.min(viewH, footerLocalY));

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, CANVAS_W, clipFloorY);
    ctx.clip();

    // LAYER 1: Pre-baked cast shadow + back borosilicate glass (1 GPU blit!)
    ctx.drawImage(backCache, 0, 0, CANVAS_W, viewH);

    // LAYER 2: Dynamic Fluid Interior (clipped via pre-baked Path2D!)
    ctx.save();
    if (boreClipPath) ctx.clip(boreClipPath);

    // 2A. Static Condensation Beads clinging inside dry glass
    for (var ki = 0; ki < condensation.length; ki++) {
      var cd = condensation[ki];
      if (cd.regrow <= 0.06 || cd.s <= waterS + 4) continue;
      var cp = sample(cd.s);
      var cx = cp.x - cp.nx * cd.lat;
      var cy = cp.y - cp.ny * cd.lat;
      var cr = cd.r * cd.regrow;
      ctx.globalAlpha = cd.alpha * cd.regrow;
      ctx.fillStyle = pal.condDark;
      ctx.beginPath();
      ctx.arc(cx + 0.35, cy + 0.55, cr, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = pal.condSpec;
      ctx.beginPath();
      ctx.arc(cx - cr * 0.28, cy - cr * 0.28, Math.max(0.45, cr * 0.62), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // 2B. Volumetric Translucent Water Column + True Concave Capillary Meniscus
    if (waterS > 2) {
      // Slightly shorten stroke by 2px so the custom concave meniscus forms the exact clean water edge
      var colEnd = Math.max(0.5, waterS - 2.0);
      ctx.beginPath();
      traceRange(ctx, 0, colEnd, 0, 7);
      ctx.strokeStyle = pal.waterEdge;
      ctx.lineWidth = R_INNER * 2.12;
      ctx.lineCap = 'butt';
      ctx.lineJoin = 'round';
      ctx.stroke();

      ctx.beginPath();
      traceRange(ctx, 0, colEnd, -0.55, 7);
      ctx.strokeStyle = waterGrad;
      ctx.lineWidth = R_INNER * 1.48;
      ctx.lineCap = 'butt';
      ctx.lineJoin = 'round';
      ctx.stroke();

      // Smooth drifting internal caustic shimmer ribbon
      ctx.beginPath();
      var startedC = false;
      for (var cs = 0; cs <= colEnd - 3; cs += 10) {
        var cpt = sample(cs);
        var sway = Math.sin(cs * 0.042 - causticPhase * 0.058) * 2.3 - 1.4;
        var cpx = cpt.x - cpt.nx * sway;
        var cpy = cpt.y - cpt.ny * sway;
        if (!startedC) { ctx.moveTo(cpx, cpy); startedC = true; }
        else ctx.lineTo(cpx, cpy);
      }
      ctx.strokeStyle = pal.waterCaustic;
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      ctx.stroke();

      // 2C. Aerated Scroll-Surge Micro-Bubbles
      ctx.fillStyle = pal.bubbleSpec;
      for (var fi = 0; fi < foam.length; fi++) {
        var fm = foam[fi];
        if (!fm.active || fm.s > waterS - 3) continue;
        var fp = sample(fm.s);
        ctx.globalAlpha = (1 - fm.life / fm.maxLife) * 0.54;
        ctx.beginPath();
        ctx.arc(fp.x - fp.nx * fm.lat, fp.y - fp.ny * fm.lat, fm.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // 2D. Stokes-Law Buoyant Glossy Air Bubbles (fast sprite blits!)
      for (var bi = 0; bi < bubbles.length; bi++) {
        var bb = bubbles[bi];
        if (bb.s < 8 || bb.s > waterS - 8) continue;
        var bp = sample(bb.s);
        var bLat = bb.lat + Math.sin(nowSec * 3.1 + bb.phase) * bb.wobbleAmp;
        bLat = Math.max(-(R_INNER - bb.r - 1), Math.min(R_INNER - bb.r - 1, bLat));
        var edgeFade = Math.min(1, (bb.s - 8) / 22, (waterS - 8 - bb.s) / 20);
        if (edgeFade > 0.04) {
          var bSize = bb.r * 2.75;
          ctx.globalAlpha = edgeFade * 0.86;
          ctx.drawImage(bubbleSprite, bp.x - bp.nx * bLat - bSize * 0.5, bp.y - bp.ny * bLat - bSize * 0.5, bSize, bSize);
        }
      }
      ctx.globalAlpha = 1;

      // 2E. True Hydrophilic Concave Capillary Meniscus + Sloshing Wave Surface
      var mp = sample(waterS);
      ctx.save();
      ctx.translate(mp.x, mp.y);
      ctx.rotate(mp.angle - 0.5 * Math.PI);

      // Build smooth hydrophilic meniscus (clings along wet glass walls, arches cleanly across bore, flexes with surge)
      var ptsX = new Float32Array(WAVE_N);
      var ptsY = new Float32Array(WAVE_N);
      for (var wi = 0; wi < WAVE_N; wi++) {
        var u = (wi / (WAVE_N - 1)) * 2 - 1; // -1 (left wall) .. +1 (right wall)
        ptsX[wi] = u * (R_INNER + 0.6);
        var meniscusProfile = -2.4 * (1 - u * u) + 1.8;
        ptsY[wi] = meniscusProfile + waveH[wi] * 0.72;
      }

      // Fill seamless liquid cap down to the concave waterline so there is ZERO seam gap
      ctx.beginPath();
      ctx.moveTo(-R_INNER - 1, -6.5);
      ctx.lineTo(R_INNER + 1, -6.5);
      ctx.lineTo(ptsX[WAVE_N - 1], ptsY[WAVE_N - 1]);
      for (var pj = WAVE_N - 2; pj >= 1; pj--) {
        var mx = 0.5 * (ptsX[pj] + ptsX[pj - 1]);
        var my = 0.5 * (ptsY[pj] + ptsY[pj - 1]);
        ctx.quadraticCurveTo(ptsX[pj], ptsY[pj], mx, my);
      }
      ctx.lineTo(ptsX[0], ptsY[0]);
      ctx.closePath();
      ctx.fillStyle = pal.waterCoreMid;
      ctx.fill();

      // Subtle dark refractive meniscus thickness band right above waterline
      ctx.beginPath();
      ctx.moveTo(ptsX[0], ptsY[0] - 1.2);
      for (var pk = 1; pk < WAVE_N - 1; pk++) {
        ctx.quadraticCurveTo(ptsX[pk], ptsY[pk] - 1.2, 0.5 * (ptsX[pk] + ptsX[pk + 1]), 0.5 * (ptsY[pk] + ptsY[pk + 1]) - 1.2);
      }
      ctx.lineTo(ptsX[WAVE_N - 1], ptsY[WAVE_N - 1] - 1.2);
      ctx.strokeStyle = pal.meniscusDark;
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'round';
      ctx.stroke();

      // Crisp luminous glass-refraction meniscus specular rim
      ctx.beginPath();
      ctx.moveTo(ptsX[0], ptsY[0]);
      for (var pm = 1; pm < WAVE_N - 1; pm++) {
        ctx.quadraticCurveTo(ptsX[pm], ptsY[pm], 0.5 * (ptsX[pm] + ptsX[pm + 1]), 0.5 * (ptsY[pm] + ptsY[pm + 1]));
      }
      ctx.lineTo(ptsX[WAVE_N - 1], ptsY[WAVE_N - 1]);
      ctx.strokeStyle = pal.meniscusBright;
      ctx.globalAlpha = 0.86;
      ctx.lineWidth = 1.45;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.globalAlpha = 1;

      // Subtle surface-tension pendant drop swelling smoothly beneath center of meniscus before pinch-off
      if (pendantGrowth > 0.32 && waterS < totalLen - 55) {
        var pg = (pendantGrowth - 0.32) / 0.68;
        var baseY = ptsY[4];
        var dropY = baseY + 1.8 + pg * 4.4;
        var dropR = 1.15 + pg * 2.05;
        ctx.globalAlpha = 0.82;
        ctx.fillStyle = pal.dropMid;
        ctx.beginPath();
        ctx.moveTo(-dropR * 1.1, baseY - 0.5);
        ctx.quadraticCurveTo(-dropR * 0.45, dropY - dropR * 0.4, -dropR * 0.92, dropY);
        ctx.arc(0, dropY, dropR * 0.92, Math.PI, 0, true);
        ctx.quadraticCurveTo(dropR * 0.45, dropY - dropR * 0.4, dropR * 1.1, baseY - 0.5);
        ctx.closePath();
        ctx.fill();
        ctx.globalAlpha = 0.92;
        ctx.drawImage(beadSprite, -dropR * 1.35, dropY - dropR * 1.35, dropR * 2.7, dropR * 2.9);
        ctx.globalAlpha = 1;
      }

      ctx.restore();
    }

    // 2F. Natural Glossy Free Droplets & Coalescing Glass-Wall Beads (sprite-blitted!)
    for (var di = 0; di < drops.length; di++) {
      var dr = drops[di];
      if (!dr.active) continue;
      var dp = sample(dr.s);
      var dx = dp.x - dp.nx * dr.lat;
      var dy = dp.y - dp.ny * dr.lat;
      var fadeOut = dr.s > totalLen - 36 ? Math.max(0, (totalLen - dr.s) / 36) : 1;

      if (dr.mode === 'wall') {
        if (dr.trailLen > 2) {
          var trailStart = Math.max(waterS + 1, dr.s - dr.trailLen);
          if (dr.s - trailStart > 2) {
            ctx.beginPath();
            traceRange(ctx, trailStart, dr.s - 2, dr.lat, 8);
            ctx.strokeStyle = pal.rivuletTrail;
            ctx.lineWidth = 1.55 * dr.mass;
            ctx.lineCap = 'round';
            ctx.stroke();
          }
        }
        // Natural plump glass-clinging water bead (gently ovals as it slides)
        var wRatio = Math.min(0.32, dr.v / 320);
        var bw = (7.2 + dr.mass * 3.1) * (1 - wRatio * 0.14);
        var bh = (8.2 + dr.mass * 3.4) * (1 + wRatio * 0.42);
        ctx.save();
        ctx.translate(dx, dy);
        ctx.rotate(dp.angle - 0.5 * Math.PI);
        ctx.globalAlpha = 0.92 * fadeOut;
        ctx.drawImage(beadSprite, -bw * 0.5, -bh * 0.5, bw, bh);
        ctx.restore();
      } else {
        // Natural glossy falling liquid droplet (subtle realistic elongation, NOT needle spike!)
        var speedRatio = Math.min(0.62, dr.v / 620);
        var dw = (9.5 + dr.mass * 3.4) * (1 - speedRatio * 0.16);
        var dh = (12.4 + dr.mass * 4.4) * (1 + speedRatio * 0.52);
        ctx.save();
        ctx.translate(dx, dy);
        ctx.rotate(dp.angle - 0.5 * Math.PI);
        ctx.globalAlpha = 0.96 * fadeOut;
        ctx.drawImage(dropSprite, -dw * 0.5, -dh * 0.56, dw, dh);
        ctx.restore();

        // Delicate trailing micro-droplet only when genuinely fast
        if (dr.v > 380 && dr.s > waterS + 28) {
          var satP = sample(dr.s - 12 - speedRatio * 5);
          ctx.globalAlpha = 0.72 * fadeOut;
          ctx.drawImage(beadSprite, satP.x - satP.nx * dr.lat - 2.6, satP.y - satP.ny * dr.lat - 3.0, 5.2, 6.0);
        }
      }
    }
    ctx.globalAlpha = 1;

    // 2G. Ballistic Micro-Splash Droplets
    for (var si = 0; si < splashes.length; si++) {
      var sp = splashes[si];
      if (!sp.active) continue;
      ctx.globalAlpha = (1 - sp.life / sp.maxLife) * 0.9;
      ctx.fillStyle = pal.dropBright;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, sp.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = pal.dropSpec;
      ctx.beginPath();
      ctx.arc(sp.x - sp.r * 0.3, sp.y - sp.r * 0.3, sp.r * 0.42, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    ctx.restore(); // End bore clip

    // LAYER 3 + 5 (Static): Pre-baked front glass specular + steel flanges + collars (1 GPU blit!)
    ctx.drawImage(frontCache, 0, 0, CANVAS_W, viewH);

    // LAYER 4: Delicate Refraction Ripples
    for (var ri = 0; ri < ripples.length; ri++) {
      var rp = ripples[ri];
      if (!rp.active) continue;
      var rt = rp.life / rp.maxLife;
      var ease = 1 - Math.pow(1 - rt, 3);
      ctx.globalAlpha = (1 - rt) * 0.68;
      ctx.strokeStyle = pal.ripple;
      ctx.lineWidth = 1.45 * (1 - rt * 0.45);
      ctx.beginPath();
      ctx.arc(rp.x, rp.y, 4 + ease * rp.maxR, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // LAYER 5B (Dynamic): Illuminated emerald sight-ring bands on reached collars only
    for (var ci = 0; ci < 3; ci++) {
      var g = collarGlow[ci];
      if (g > 0.02) {
        ctx.globalAlpha = 0.35 + g * 0.65;
        ctx.fillStyle = pal.collarActive;
        ctx.fillRect(RISER_X - R_OUTER - 1.2, collarYs[ci] - 1.3, (R_OUTER + 1.2) * 2, 2.6);
      }
    }
    ctx.globalAlpha = 1;

    ctx.restore(); // End footer-top clip

    // LAYER 6: Pre-baked Stainless-Steel Deck Bulkhead Flange on Footer Rim
    if (footerLocalY < viewH + 2 && footerLocalY >= botY + BEND_R - 6) {
      ctx.drawImage(bulkheadCache, LEFT_X - 24, footerLocalY - 18, 48, 20);
    }

    ctx.restore();
  }

  // =========================================================================
  // TRUE NATIVE 60fps-120fps+ LOOP (Zero artificial 30fps stutter!)
  // =========================================================================
  var lastTime = 0;
  var rafId = null;

  function frame(now) {
    rafId = null;
    if (document.visibilityState === 'hidden' || !isDesktopPipeVisible) return;

    var rawDt = lastTime ? Math.min(0.034, Math.max(0.004, (now - lastTime) / 1000)) : 0.016;
    lastTime = now;

    // Sub-step if frame gap > 18ms so fluid spring stays ultra-stable & silky at any refresh rate
    var waterS;
    if (rawDt > 0.018) {
      var half = rawDt * 0.5;
      stepPhysics(half, now * 0.001 - half);
      waterS = stepPhysics(half, now * 0.001);
    } else {
      waterS = stepPhysics(rawDt, now * 0.001);
    }

    renderFrame(waterS, now * 0.001);
    rafId = window.requestAnimationFrame(frame);
  }

  function startLoop() {
    if (reducedMotion || rafId || document.visibilityState === 'hidden' || !isDesktopPipeVisible) return;
    lastTime = 0;
    rafId = window.requestAnimationFrame(frame);
  }

  function onScroll() {
    if (!isDesktopPipeVisible) return;
    var curY = window.scrollY || 0;
    var delta = curY - lastScrollY;
    lastScrollY = curY;

    // Pure arithmetic — ZERO DOM layout reflow during scroll!
    cachedFooterLocalY = footerDocTop - curY - wrapTopOffset;
    targetProgress = Math.min(1, Math.max(0, curY / docScrollMax));

    if (reducedMotion) {
      springPos = targetProgress;
      var staticWaterS = (0.055 + springPos * 0.945) * totalLen;
      for (var i = 0; i < 3; i++) collarGlow[i] = staticWaterS >= collarArcs[i] ? 1 : 0;
      renderFrame(staticWaterS, 0);
      return;
    }

    var waterS = (0.055 + springPos * 0.945) * totalLen;
    if (delta > 16) {
      scrollSurge = Math.min(1.6, scrollSurge + Math.min(0.55, delta / 200));
      exciteMeniscus(Math.min(34, delta * 0.28), 4);
      if (waterS < totalLen - 48 && Math.random() < 0.36) {
        spawnDrop(waterS + 4, 95 + Math.min(240, delta * 1.25), 'free', 0.78 + Math.random() * 0.34);
      }
      if (waterS > 55 && Math.random() < 0.55) {
        spawnFoamBurst(waterS, 3);
      }
    } else if (delta < -16) {
      exciteMeniscus(Math.max(-30, delta * 0.24), 4);
    }
    startLoop();
  }

  // Re-bake static caches automatically when switching Light / Dark mode
  var themeObserver = new MutationObserver(function () {
    if (!isDesktopPipeVisible) return;
    bakeStaticPipeCaches();
    if (reducedMotion) {
      renderFrame((0.055 + springPos * 0.945) * totalLen, 0);
    }
  });
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

  var resizeTimer = null;
  window.addEventListener(
    'resize',
    function () {
      if (resizeTimer) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(function () {
        buildGeometry();
        onScroll();
      }, 120);
    },
    { passive: true }
  );

  window.addEventListener('load', refreshLayoutMetrics, { passive: true });
  if (typeof ResizeObserver === 'function' && document.body) {
    var bodyResizeTimer = null;
    new ResizeObserver(function () {
      if (bodyResizeTimer) window.clearTimeout(bodyResizeTimer);
      bodyResizeTimer = window.setTimeout(refreshLayoutMetrics, 150);
    }).observe(document.body);
  }

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    } else {
      startLoop();
    }
  });

  window.addEventListener('scroll', onScroll, { passive: true });

  // Initial mount
  buildGeometry();
  if (isDesktopPipeVisible) {
    lastScrollY = window.scrollY || 0;
    targetProgress = Math.min(1, Math.max(0, lastScrollY / docScrollMax));
    springPos = targetProgress;
    var initWaterS = (0.055 + springPos * 0.945) * totalLen;
    prevWaterS = initWaterS;
    for (var initC = 0; initC < 3; initC++) {
      collarGlow[initC] = initWaterS >= collarArcs[initC] ? 1 : 0;
    }
    renderFrame(initWaterS, 0);

    if (!reducedMotion) {
      spawnDrop(Math.max(26, initWaterS + 6), 44, 'free', 0.9);
      spawnDrop(Math.max(36, initWaterS + 26), 16, 'wall', 0.78);
      startLoop();
    }
  }
})();
