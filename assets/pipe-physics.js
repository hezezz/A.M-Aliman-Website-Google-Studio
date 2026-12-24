/* A.M. Aliman — Photorealistic Borosilicate Glass Sight-Pipe & Fluid Physics Scroll Indicator
   - Strictly background-only (z-index: 1, pointer-events: none) behind all sections, cards, nav & footer.
   - Analytical O(1) pipe geometry (top 90-deg elbow -> flanged coupling -> vertical glass sight-pipe
     with 3 machined pressure collars -> bottom flanged coupling -> bottom 90-deg elbow).
   - Real fluid physics: damped spring-mass water column, 1D shallow-water sloshing capillary meniscus,
     Stokes-law buoyant air bubbles, aerated scroll-surge foam, gravity-accelerated falling teardrops,
     inner-glass-wall stick-slip rivulets absorbing condensation beads, and wall-bouncing splash droplets.
   - Auto-adapts to Light & Dark modes, pauses when tab is hidden, respects prefers-reduced-motion. */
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
  var GRAVITY = 960; // px/s^2 realistic downward acceleration

  var viewH = 820;
  var botY = 700;
  var dpr = Math.min(2, window.devicePixelRatio || 1);

  // Analytical 9-segment pipe model
  var segments = [];
  var totalLen = 820;
  var riserStartS = 110;
  var riserEndS = 700;
  var collarArcs = [240, 420, 600];
  var collarYs = [220, 400, 580];
  var collarGlow = [0, 0, 0];

  function buildGeometry() {
    viewH = Math.max(400, Math.round(wrap.clientHeight || window.innerHeight - 64));
    botY = Math.max(TOP_Y + 210, viewH - 122);
    dpr = Math.min(2, window.devicePixelRatio || 1);

    canvas.width = Math.round(CANVAS_W * dpr);
    canvas.height = Math.round(viewH * dpr);

    var r = BEND_R;
    var qArc = 0.5 * Math.PI * r;
    var topLead = TOP_Y - r + 16; // from y = -16 to TOP_Y - r
    var bridgeLen = RISER_X - LEFT_X - 2 * r;
    var riserTopY = TOP_Y + r;
    var riserBotY = botY - r;
    var riserLen = Math.max(120, riserBotY - riserTopY);
    var botTail = viewH + 18 - (botY + r);

    var raw = [
      // 0: Vertical inlet behind navbar
      { type: 'line', x0: LEFT_X, y0: -16, x1: LEFT_X, y1: TOP_Y - r, len: topLead },
      // 1: Top-left 90-deg curve (down -> right)
      { type: 'arc', cx: LEFT_X + r, cy: TOP_Y - r, r: r, a0: Math.PI, a1: 0.5 * Math.PI, ccw: true, len: qArc },
      // 2: Top horizontal bridge (flange sits here)
      { type: 'line', x0: LEFT_X + r, y0: TOP_Y, x1: RISER_X - r, y1: TOP_Y, len: bridgeLen },
      // 3: Top-right 90-deg curve (right -> down)
      { type: 'arc', cx: RISER_X - r, cy: TOP_Y + r, r: r, a0: -0.5 * Math.PI, a1: 0, ccw: false, len: qArc },
      // 4: Main vertical borosilicate sight-pipe riser
      { type: 'line', x0: RISER_X, y0: riserTopY, x1: RISER_X, y1: riserBotY, len: riserLen },
      // 5: Bottom-right 90-deg curve (down -> left)
      { type: 'arc', cx: RISER_X - r, cy: botY - r, r: r, a0: 0, a1: 0.5 * Math.PI, ccw: false, len: qArc },
      // 6: Bottom horizontal bridge (flange sits here)
      { type: 'line', x0: RISER_X - r, y0: botY, x1: LEFT_X + r, y1: botY, len: bridgeLen },
      // 7: Bottom-left 90-deg curve (left -> down)
      { type: 'arc', cx: LEFT_X + r, cy: botY + r, r: r, a0: -0.5 * Math.PI, a1: -Math.PI, ccw: true, len: qArc },
      // 8: Vertical outlet behind footer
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

    seedCondensation();
  }

  // O(1) analytical point, tangent, normal & curvature lookup at arc-length s
  function sample(s) {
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
        nx: -ty, // points right when moving down (tx=0,ty=1 -> nx=-1,ny=0 — wait: use right-hand normal)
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

  // Trace exact continuous path from arc-length sStart to sEnd, optionally shifted laterally along screen-left/right
  // latOffset: negative = left side of pipe, positive = right side of pipe (in downward-facing coords)
  function traceRange(c, sStart, sEnd, latOffset) {
    var a = Math.max(0, Math.min(totalLen, sStart));
    var b = Math.max(a, Math.min(totalLen, sEnd));
    if (b - a < 0.25) return false;
    var off = latOffset || 0;
    var step = 5;
    var started = false;
    for (var s = a; s <= b; s += step) {
      var pt = sample(s);
      // Consistent left-to-right perpendicular offset relative to downward flow:
      // For vertical down (tx=0,ty=1): screen-right is (+1,0), screen-left is (-1,0) => (-pt.nx, -pt.ny)
      var px = pt.x - pt.nx * off;
      var py = pt.y - pt.ny * off;
      if (!started) {
        c.moveTo(px, py);
        started = true;
      } else {
        c.lineTo(px, py);
      }
    }
    var endPt = sample(b);
    c.lineTo(endPt.x - endPt.nx * off, endPt.y - endPt.ny * off);
    return true;
  }

  // Build exact closed bore clipping polygon from sStart to sEnd (for 100% clean fluid containment)
  function clipPipeBore(c, sStart, sEnd, radius) {
    var a = Math.max(0, Math.min(totalLen, sStart));
    var b = Math.max(a + 0.5, Math.min(totalLen, sEnd));
    var step = 6;
    c.beginPath();
    var first = true;
    for (var s = a; s <= b; s += step) {
      var pt = sample(s);
      var lx = pt.x + pt.nx * radius;
      var ly = pt.y + pt.ny * radius;
      if (first) { c.moveTo(lx, ly); first = false; }
      else c.lineTo(lx, ly);
    }
    var ep = sample(b);
    c.lineTo(ep.x + ep.nx * radius, ep.y + ep.ny * radius);
    c.lineTo(ep.x - ep.nx * radius, ep.y - ep.ny * radius);
    for (var sb = b; sb >= a; sb -= step) {
      var ptb = sample(sb);
      c.lineTo(ptb.x - ptb.nx * radius, ptb.y - ptb.ny * radius);
    }
    var sp = sample(a);
    c.lineTo(sp.x - sp.nx * radius, sp.y - sp.ny * radius);
    c.closePath();
    c.clip();
  }

  // =========================================================================
  // FLUID PHYSICS STATE (Pre-allocated pools — zero per-frame GC churn)
  // =========================================================================
  var targetProgress = 0;
  var springPos = 0;
  var springVel = 0;
  var lastScrollY = window.scrollY || 0;
  var scrollSurge = 0;
  var causticPhase = 0;

  // 1D Shallow-Water Meniscus Wave Surface (7 nodes across inner pipe width)
  var WAVE_N = 7;
  var waveH = new Float32Array(WAVE_N);
  var waveV = new Float32Array(WAVE_N);

  // Pendant drop growth cycle right below meniscus
  var pendantGrowth = 0;
  var nextDropDelay = 0.65;
  var nextRivuletDelay = 1.4;

  // Condensation beads clinging inside dry glass walls
  var condensation = [];
  function seedCondensation() {
    condensation.length = 0;
    for (var i = 0; i < 32; i++) {
      var s = riserStartS + 14 + Math.random() * Math.max(80, riserEndS - riserStartS - 28);
      condensation.push({
        s: s,
        lat: (Math.random() - 0.5) * (R_INNER * 1.55),
        r: 0.75 + Math.random() * 1.45,
        alpha: 0.35 + Math.random() * 0.45,
        regrow: 1,
      });
    }
  }

  // Buoyant Air Bubbles (Stokes' law: larger bubbles rise faster!)
  var bubbles = [];
  for (var bi = 0; bi < 24; bi++) {
    var br = 0.95 + Math.pow(Math.random(), 1.6) * 2.1;
    bubbles.push({
      s: Math.random() * 500,
      lat: (Math.random() - 0.5) * (R_INNER * 1.3),
      r: br,
      speed: 22 + br * br * 11,
      phase: Math.random() * Math.PI * 2,
      wobbleAmp: 0.9 + Math.random() * 1.7,
    });
  }

  // Aerated Foam / Turbulence Specks (activated during brisk scrolling)
  var foam = [];
  for (var fi = 0; fi < 22; fi++) {
    foam.push({
      active: false,
      s: 0,
      lat: 0,
      v: 0,
      r: 0.9,
      life: 0,
      maxLife: 0.9,
    });
  }

  // Gravity-Falling Free Teardrops + Sticky Glass-Wall Rivulets
  var drops = [];
  for (var di = 0; di < 14; di++) {
    drops.push({
      active: false,
      mode: 'free', // 'free' (core falling teardrop) or 'wall' (stick-slip inner-glass rivulet)
      s: 0,
      v: 0,
      lat: 0,
      mass: 1, // grows when absorbing condensation beads!
      stickTimer: 0,
      trailLen: 0,
      hitMask: 0,
      hitElbow: false,
    });
  }

  // Ballistic Splash Micro-Droplets (bouncing inside the inner glass walls!)
  var splashes = [];
  for (var si = 0; si < 28; si++) {
    splashes.push({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      r: 1.4,
      life: 0,
      maxLife: 0.45,
      inRiser: true,
    });
  }

  // Expanding Refraction Ring Ripples
  var ripples = [];
  for (var ri = 0; ri < 8; ri++) {
    ripples.push({
      active: false,
      x: 0,
      y: 0,
      life: 0,
      maxLife: 0.48,
      maxR: 17,
    });
  }

  function exciteMeniscus(strength, centerIdx) {
    var cIdx = typeof centerIdx === 'number' ? centerIdx : 3;
    for (var i = 0; i < WAVE_N; i++) {
      var dist = Math.abs(i - cIdx);
      var falloff = Math.max(0, 1 - dist * 0.35);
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
        ripples[i].maxR = maxR || 17;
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
        sp.x = x + (Math.random() - 0.5) * 5;
        sp.y = y;
        sp.vx = (Math.random() - 0.5) * 62 * (speedScale || 1);
        sp.vy = -(48 + Math.random() * 88) * (speedScale || 1);
        sp.r = 0.95 + Math.random() * 1.45;
        sp.life = 0;
        sp.maxLife = 0.32 + Math.random() * 0.28;
        sp.inRiser = inRiser !== false;
        spawned++;
      }
    }
  }

  function spawnDrop(startS, initV, mode, mass) {
    for (var i = 0; i < drops.length; i++) {
      var dr = drops[i];
      if (!dr.active) {
        dr.active = true;
        dr.mode = mode || 'free';
        dr.s = Math.max(8, Math.min(totalLen - 20, startS));
        dr.v = initV;
        dr.mass = mass || (0.85 + Math.random() * 0.45);
        if (dr.mode === 'wall') {
          var side = Math.random() < 0.5 ? -1 : 1;
          dr.lat = side * (R_INNER - 2.3);
          dr.stickTimer = 0.08 + Math.random() * 0.14;
          dr.trailLen = 0;
        } else {
          dr.lat = (Math.random() - 0.5) * 4.4;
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
        fm.s = Math.max(12, waterS - 4 - Math.random() * Math.min(110, waterS * 0.4));
        fm.lat = (Math.random() - 0.5) * (R_INNER * 1.35);
        fm.v = 35 + Math.random() * 95;
        fm.r = 0.8 + Math.random() * 1.5;
        fm.life = 0;
        fm.maxLife = 0.55 + Math.random() * 0.65;
        spawned++;
      }
    }
  }

  // =========================================================================
  // THEME PALETTE (Photorealistic Dark & Light calibration)
  // =========================================================================
  function getPalette() {
    var dark = document.documentElement.classList.contains('dark');
    if (dark) {
      return {
        dark: true,
        shadow: 'rgba(2, 8, 20, 0.58)',
        glassOuterEdge: 'rgba(148, 210, 255, 0.52)',
        glassInnerRim: 'rgba(186, 230, 253, 0.24)',
        glassBodyDark: 'rgba(8, 24, 46, 0.66)',
        glassBodyMid: 'rgba(14, 42, 74, 0.28)',
        glassSpecPrimary: 'rgba(240, 249, 255, 0.46)',
        glassSpecSoft: 'rgba(186, 230, 253, 0.18)',
        glassFresnelRight: 'rgba(125, 211, 252, 0.34)',
        waterEdge: 'rgba(6, 78, 108, 0.86)',
        waterCoreTop: 'rgba(14, 165, 233, 0.78)',
        waterCoreMid: 'rgba(20, 184, 166, 0.84)',
        waterCoreBot: 'rgba(16, 185, 129, 0.88)',
        waterCaustic: 'rgba(204, 251, 241, 0.46)',
        meniscusBright: 'rgba(224, 247, 250, 0.92)',
        meniscusGlow: 'rgba(45, 212, 191, 0.42)',
        dropDark: 'rgba(7, 89, 133, 0.92)',
        dropMid: 'rgba(20, 184, 166, 0.90)',
        dropBright: 'rgba(153, 246, 228, 0.95)',
        dropSpec: 'rgba(255, 255, 255, 0.94)',
        rivuletTrail: 'rgba(125, 211, 252, 0.30)',
        bubbleRim: 'rgba(186, 230, 253, 0.68)',
        bubbleSpec: 'rgba(255, 255, 255, 0.92)',
        condDark: 'rgba(6, 24, 44, 0.45)',
        condSpec: 'rgba(224, 242, 254, 0.72)',
        metalDark: '#102033',
        metalMid: '#2d4b6e',
        metalLight: '#7ea6cc',
        metalChrome: '#cde5f8',
        gasket: '#07101b',
        collarActive: '#34d399',
        collarGlow: 'rgba(45, 212, 191, 0.52)',
        ripple: 'rgba(153, 246, 228, 0.78)',
      };
    }
    return {
      dark: false,
      shadow: 'rgba(11, 37, 69, 0.16)',
      glassOuterEdge: 'rgba(11, 37, 69, 0.42)',
      glassInnerRim: 'rgba(11, 37, 69, 0.16)',
      glassBodyDark: 'rgba(11, 37, 69, 0.10)',
      glassBodyMid: 'rgba(255, 255, 255, 0.42)',
      glassSpecPrimary: 'rgba(255, 255, 255, 0.84)',
      glassSpecSoft: 'rgba(255, 255, 255, 0.42)',
      glassFresnelRight: 'rgba(11, 37, 69, 0.24)',
      waterEdge: 'rgba(5, 86, 118, 0.78)',
      waterCoreTop: 'rgba(2, 132, 199, 0.68)',
      waterCoreMid: 'rgba(0, 168, 150, 0.76)',
      waterCoreBot: 'rgba(5, 150, 105, 0.82)',
      waterCaustic: 'rgba(240, 253, 250, 0.68)',
      meniscusBright: 'rgba(255, 255, 255, 0.96)',
      meniscusGlow: 'rgba(0, 168, 150, 0.34)',
      dropDark: 'rgba(5, 86, 118, 0.84)',
      dropMid: 'rgba(0, 168, 150, 0.82)',
      dropBright: 'rgba(52, 211, 153, 0.90)',
      dropSpec: 'rgba(255, 255, 255, 0.96)',
      rivuletTrail: 'rgba(2, 132, 199, 0.24)',
      bubbleRim: 'rgba(11, 37, 69, 0.36)',
      bubbleSpec: 'rgba(255, 255, 255, 0.95)',
      condDark: 'rgba(11, 37, 69, 0.22)',
      condSpec: 'rgba(255, 255, 255, 0.88)',
      metalDark: '#334861',
      metalMid: '#647d99',
      metalLight: '#b8cbe0',
      metalChrome: '#eef5fc',
      gasket: '#1e293b',
      collarActive: '#059669',
      collarGlow: 'rgba(16, 185, 129, 0.36)',
      ripple: 'rgba(2, 128, 144, 0.65)',
    };
  }

  // =========================================================================
  // PHOTOREALISTIC DRAWING HELPERS
  // =========================================================================

  function addRoundRect(c, x, y, w, h, r) {
    var rad = Math.min(r, w * 0.5, h * 0.5);
    c.moveTo(x + rad, y);
    c.arcTo(x + w, y, x + w, y + h, rad);
    c.arcTo(x + w, y + h, x, y + h, rad);
    c.arcTo(x, y + h, x, y, rad);
    c.arcTo(x, y, x + w, y, rad);
    c.closePath();
  }

  // Draw a machined brushed-steel horizontal flange coupling (on top/bottom bridges)
  function drawHorizontalFlange(c, cx, cy, pal) {
    c.save();
    c.translate(cx, cy);

    // Subtle cast shadow
    c.shadowColor = pal.shadow;
    c.shadowBlur = 7;
    c.shadowOffsetX = 2;
    c.shadowOffsetY = 2;

    // Rubber compression gaskets (left & right lips where glass meets steel)
    c.fillStyle = pal.gasket;
    c.beginPath();
    addRoundRect(c, -8.5, -R_OUTER - 1.5, 17, (R_OUTER + 1.5) * 2, 2.5);
    c.fill();

    c.shadowBlur = 0;
    c.shadowOffsetX = 0;
    c.shadowOffsetY = 0;

    // Cylindrical vertical metallic gradient (simulating round flange lighting)
    var mg = c.createLinearGradient(0, -R_OUTER - 4, 0, R_OUTER + 4);
    mg.addColorStop(0, pal.metalDark);
    mg.addColorStop(0.22, pal.metalLight);
    mg.addColorStop(0.36, pal.metalChrome);
    mg.addColorStop(0.55, pal.metalMid);
    mg.addColorStop(0.85, pal.metalDark);
    mg.addColorStop(1, pal.metalMid);

    // Twin bolted flange collar plates
    c.fillStyle = mg;
    c.beginPath();
    addRoundRect(c, -6.2, -R_OUTER - 4.2, 5.4, (R_OUTER + 4.2) * 2, 1.8);
    addRoundRect(c, 0.8, -R_OUTER - 4.2, 5.4, (R_OUTER + 4.2) * 2, 1.8);
    c.fill();

    // Center gasket seam
    c.fillStyle = pal.gasket;
    c.fillRect(-0.8, -R_OUTER - 3.6, 1.6, (R_OUTER + 3.6) * 2);

    // Machined hex bolts top & bottom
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

  // Draw one of the 3 industrial sight-ring collars on the vertical borosilicate pipe
  function drawVerticalCollar(c, cx, cy, glowLevel, pal) {
    c.save();
    c.translate(cx, cy);

    // Soft emerald pressure-sight ambient glow when water has crossed this collar
    if (glowLevel > 0.02) {
      var rg = c.createRadialGradient(0, 0, 5, 0, 0, 26);
      rg.addColorStop(0, pal.collarGlow);
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      c.globalAlpha = glowLevel * 0.9;
      c.fillStyle = rg;
      c.beginPath();
      c.arc(0, 0, 26, 0, Math.PI * 2);
      c.fill();
      c.globalAlpha = 1;
    }

    // Subtle CAD alignment micro-ticks flanking the collar
    c.strokeStyle = pal.glassOuterEdge;
    c.globalAlpha = 0.45 + glowLevel * 0.4;
    c.lineWidth = 1.2;
    c.beginPath();
    c.moveTo(-24, 0);
    c.lineTo(-17.5, 0);
    c.moveTo(17.5, 0);
    c.lineTo(24, 0);
    c.stroke();
    c.globalAlpha = 1;

    // Cast shadow
    c.shadowColor = pal.shadow;
    c.shadowBlur = 7;
    c.shadowOffsetX = 2.5;
    c.shadowOffsetY = 2;

    // Top & bottom EPDM rubber sealing O-rings
    c.fillStyle = pal.gasket;
    c.beginPath();
    addRoundRect(c, -R_OUTER - 1.4, -8.2, (R_OUTER + 1.4) * 2, 16.4, 3);
    c.fill();

    c.shadowBlur = 0;
    c.shadowOffsetX = 0;
    c.shadowOffsetY = 0;

    // Horizontal cylindrical brushed-steel metallic shading across pipe width
    var hg = c.createLinearGradient(-R_OUTER - 4, 0, R_OUTER + 4, 0);
    hg.addColorStop(0, pal.metalDark);
    hg.addColorStop(0.20, pal.metalLight);
    hg.addColorStop(0.35, pal.metalChrome);
    hg.addColorStop(0.56, pal.metalMid);
    hg.addColorStop(0.84, pal.metalDark);
    hg.addColorStop(1, pal.metalMid);

    // Upper & lower machined clamp rings leaving a narrow center sight-ring indicator slot
    c.fillStyle = hg;
    c.beginPath();
    addRoundRect(c, -R_OUTER - 3.6, -6.4, (R_OUTER + 3.6) * 2, 4.6, 1.6);
    addRoundRect(c, -R_OUTER - 3.6, 1.8, (R_OUTER + 3.6) * 2, 4.6, 1.6);
    c.fill();

    // Recessed center sight-ring band (illuminates smoothly when filled)
    c.fillStyle = pal.gasket;
    c.fillRect(-R_OUTER - 2.2, -1.8, (R_OUTER + 2.2) * 2, 3.6);

    if (glowLevel > 0.02) {
      c.save();
      c.globalAlpha = 0.35 + glowLevel * 0.65;
      var sg = c.createLinearGradient(-R_OUTER, 0, R_OUTER, 0);
      sg.addColorStop(0, pal.waterEdge);
      sg.addColorStop(0.35, pal.dropBright);
      sg.addColorStop(0.65, pal.collarActive);
      sg.addColorStop(1, pal.waterEdge);
      c.fillStyle = sg;
      c.fillRect(-R_OUTER - 1.4, -1.35, (R_OUTER + 1.4) * 2, 2.7);
      c.restore();
    } else {
      c.fillStyle = pal.glassInnerRim;
      c.fillRect(-R_OUTER - 1, -0.8, (R_OUTER + 1) * 2, 1.6);
    }

    // Side bolt lugs & specular pinpoints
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

  // Draw a machined stainless-steel floor-mount bulkhead flange seated flush on the footer's top border
  function drawFooterBulkhead(c, cx, floorY, pal) {
    c.save();
    c.translate(cx, floorY);

    // Subtle grounded contact shadow right along the footer top edge (never bleeding below floorY)
    c.fillStyle = pal.shadow;
    c.beginPath();
    addRoundRect(c, -21, -2.5, 42, 2.5, 1.2);
    c.fill();

    // Brushed metallic cylindrical horizontal gradient
    var fg = c.createLinearGradient(-20, 0, 20, 0);
    fg.addColorStop(0, pal.metalDark);
    fg.addColorStop(0.22, pal.metalLight);
    fg.addColorStop(0.36, pal.metalChrome);
    fg.addColorStop(0.58, pal.metalMid);
    fg.addColorStop(0.86, pal.metalDark);
    fg.addColorStop(1, pal.metalMid);

    // Top EPDM rubber compression O-ring where glass enters socket
    c.fillStyle = pal.gasket;
    c.beginPath();
    addRoundRect(c, -R_OUTER - 1.6, -12.8, (R_OUTER + 1.6) * 2, 3.2, 1.4);
    c.fill();

    // Machined compression neck collar
    c.fillStyle = fg;
    c.beginPath();
    addRoundRect(c, -R_OUTER - 3.4, -10.2, (R_OUTER + 3.4) * 2, 5.4, 1.6);
    c.fill();

    // Wide deck-mounted baseplate bolted flush onto the top edge of the footer
    c.fillStyle = fg;
    c.beginPath();
    addRoundRect(c, -19.5, -5.2, 39, 5.2, 1.6);
    c.fill();

    // Subtle machined seam line between neck & baseplate
    c.fillStyle = pal.gasket;
    c.globalAlpha = 0.65;
    c.fillRect(-R_OUTER - 3.2, -5.4, (R_OUTER + 3.2) * 2, 1);
    c.globalAlpha = 1;

    // Left & right deck anchor bolt heads with chrome top highlight
    var bolts = [-16.2, 16.2];
    for (var i = 0; i < bolts.length; i++) {
      c.fillStyle = pal.metalDark;
      c.fillRect(bolts[i] - 1.7, -7.2, 3.4, 2.1);
      c.fillStyle = pal.metalChrome;
      c.fillRect(bolts[i] - 1.5, -7.2, 3.0, 0.9);
    }

    c.restore();
  }

  // Draw a realistic glossy 3D water teardrop oriented along local pipe flow
  function drawRealisticDrop(c, x, y, angleRad, scaleX, scaleY, pal, alpha) {
    c.save();
    c.translate(x, y);
    c.rotate(angleRad - 0.5 * Math.PI);
    c.scale(scaleX, scaleY);
    c.globalAlpha = alpha;

    // Teardrop silhouette (tapered tail at y = -9, rounded glossy nose at y = +3.5)
    c.beginPath();
    c.moveTo(0, -9.2);
    c.bezierCurveTo(2.4, -3.5, 4.6, 0.2, 4.6, 3.1);
    c.arc(0, 3.1, 4.6, 0, Math.PI, false);
    c.bezierCurveTo(-4.6, 0.2, -2.4, -3.5, 0, -9.2);
    c.closePath();

    // 3D refracted liquid radial gradient
    var dg = c.createRadialGradient(-1.4, 1.8, 0.6, 0, 2.5, 6.2);
    dg.addColorStop(0, pal.dropBright);
    dg.addColorStop(0.55, pal.dropMid);
    dg.addColorStop(1, pal.dropDark);
    c.fillStyle = dg;
    c.fill();

    // Subtle dark refractive bottom edge rim
    c.strokeStyle = pal.dropDark;
    c.lineWidth = 0.6;
    c.globalAlpha = alpha * 0.55;
    c.stroke();

    // Crisp curved glass-like white specular reflection on upper-left cheek
    c.globalAlpha = alpha * 0.92;
    c.fillStyle = pal.dropSpec;
    c.beginPath();
    c.ellipse(-1.6, 1.7, 1.05, 2.45, -0.22, 0, Math.PI * 2);
    c.fill();

    // Secondary tiny bottom-right caustic pinpoint
    c.globalAlpha = alpha * 0.6;
    c.beginPath();
    c.arc(1.7, 4.6, 0.7, 0, Math.PI * 2);
    c.fill();

    c.restore();
  }

  // Draw a realistic glossy spherical air bubble inside the water column
  function drawBubble(c, x, y, r, pal, alpha) {
    c.save();
    c.globalAlpha = alpha;
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    var bg = c.createRadialGradient(x - r * 0.35, y - r * 0.35, r * 0.1, x, y, r);
    bg.addColorStop(0, pal.bubbleSpec);
    bg.addColorStop(0.45, 'rgba(255,255,255,0.08)');
    bg.addColorStop(0.85, 'rgba(0,0,0,0.06)');
    bg.addColorStop(1, pal.bubbleRim);
    c.fillStyle = bg;
    c.fill();

    c.strokeStyle = pal.bubbleRim;
    c.lineWidth = 0.65;
    c.stroke();

    // Sharp top-left specular catchlight dot
    c.fillStyle = pal.bubbleSpec;
    c.beginPath();
    c.arc(x - r * 0.36, y - r * 0.36, Math.max(0.45, r * 0.3), 0, Math.PI * 2);
    c.fill();
    c.restore();
  }

  // =========================================================================
  // MAIN PHYSICS STEP & PHOTOREALISTIC RENDER FRAME
  // =========================================================================
  var lastTime = 0;
  var rafId = null;

  function computeScrollProgress() {
    var doc = document.documentElement;
    var maxScroll = Math.max(1, doc.scrollHeight - window.innerHeight);
    return Math.min(1, Math.max(0, window.scrollY / maxScroll));
  }

  function stepSimulation(dt, nowSec) {
    // 1. Damped spring-mass fluid column (realistic hydraulic inertia & soft bounce)
    var stiffness = 74;
    var damping = 11.5;
    var acc = (targetProgress - springPos) * stiffness - springVel * damping;
    springVel += acc * dt;
    springPos += springVel * dt;
    if (springPos < 0) { springPos = 0; springVel *= -0.32; exciteMeniscus(-28, 3); }
    if (springPos > 1) { springPos = 1; springVel *= -0.32; exciteMeniscus(24, 3); }

    // Scroll velocity excites realistic surface slosh across the 1D wave meniscus
    if (Math.abs(springVel) > 0.08) {
      waveV[3] += springVel * 18 * dt;
      waveV[2] += springVel * 11 * dt;
      waveV[4] += springVel * 11 * dt;
    }

    // 2. Step 1D Shallow-Water Meniscus Wave Surface (hookean neighbors + wall adhesion)
    var waveStiff = 155;
    var waveDamp = 6.2;
    var spread = 62;
    for (var wi = 0; wi < WAVE_N; wi++) {
      var f = -waveH[wi] * waveStiff - waveV[wi] * waveDamp;
      if (wi > 0) f += (waveH[wi - 1] - waveH[wi]) * spread;
      if (wi < WAVE_N - 1) f += (waveH[wi + 1] - waveH[wi]) * spread;
      waveV[wi] += f * dt;
    }
    for (var wj = 0; wj < WAVE_N; wj++) {
      waveH[wj] = Math.max(-6, Math.min(6, waveH[wj] + waveV[wj] * dt));
    }

    // Flow caustic velocity & surge decay
    var flowRate = 34 + Math.abs(springVel) * 460 + scrollSurge * 170;
    causticPhase += flowRate * dt;
    scrollSurge = Math.max(0, scrollSurge - dt * 2.1);

    var visualP = 0.055 + springPos * 0.945;
    var waterS = visualP * totalLen;

    // 3. Smooth collar pressure-indicator glow transitions
    for (var ci = 0; ci < 3; ci++) {
      var reached = waterS >= collarArcs[ci] ? 1 : 0;
      var prevG = collarGlow[ci];
      collarGlow[ci] += (reached - collarGlow[ci]) * Math.min(1, dt * 7);
      if (reached === 1 && prevG < 0.05) {
        spawnRipple(RISER_X, collarYs[ci], 22);
        spawnSplashes(RISER_X, collarYs[ci], 4, 0.85, true);
      }
    }

    // 4. Pendant drop swelling & gravity detachment below the water meniscus
    if (waterS < totalLen - 55) {
      nextDropDelay -= dt * (1 + scrollSurge * 3.6);
      pendantGrowth = Math.min(1, Math.max(0, 1 - nextDropDelay / 0.92));
      if (nextDropDelay <= 0) {
        var initV = 42 + Math.max(0, springVel) * 340 + scrollSurge * 145;
        if (spawnDrop(waterS + 5, initV, 'free', 0.88 + Math.random() * 0.42)) {
          exciteMeniscus(-42, 3); // surface-tension recoil snap on pinch-off!
        }
        nextDropDelay = 0.72 + Math.random() * 0.62;
        pendantGrowth = 0;
      }

      // Periodic inner-glass-wall adhesion rivulets trickling down the glass walls
      nextRivuletDelay -= dt * (1 + scrollSurge * 2.4);
      if (nextRivuletDelay <= 0) {
        spawnDrop(waterS + 3, 18 + scrollSurge * 45, 'wall', 0.68 + Math.random() * 0.34);
        nextRivuletDelay = 1.55 + Math.random() * 1.3;
      }
    } else {
      pendantGrowth = 0;
    }

    // 5. Slowly regrow condensation beads in the dry glass zone
    for (var ki = 0; ki < condensation.length; ki++) {
      var cd = condensation[ki];
      if (cd.s <= waterS + 6) {
        cd.regrow = 0;
      } else if (cd.regrow < 1) {
        cd.regrow = Math.min(1, cd.regrow + dt * 0.09);
      }
    }

    // 6. Step Gravity-Accelerated Free Drops & Stick-Slip Glass-Wall Rivulets
    for (var di = 0; di < drops.length; di++) {
      var dr = drops[di];
      if (!dr.active) continue;

      // If water column catches up and overtakes the drop, merge with a subtle splash!
      if (dr.s < waterS - 2) {
        dr.active = false;
        exciteMeniscus(18, 3);
        continue;
      }

      var pt = sample(dr.s);
      if (dr.mode === 'wall') {
        // Realistic glass-wall adhesion & stick-slip trickle physics
        if (dr.stickTimer > 0) {
          dr.stickTimer -= dt;
          dr.v *= Math.exp(-6 * dt);
        } else {
          // Heavier drops overcome surface tension friction faster!
          var wallAccel = Math.max(0.18, pt.ty) * GRAVITY * (0.28 + dr.mass * 0.24);
          dr.v = Math.min(340, (dr.v + wallAccel * dt) * (1 - 0.55 * dt));
          if (Math.random() < dt * 0.9 && dr.mass < 1.15) {
            dr.stickTimer = 0.06 + Math.random() * 0.1; // brief capillary hesitation
          }
        }
        dr.s += dr.v * dt;
        dr.trailLen = Math.min(46, dr.trailLen + dr.v * dt * 0.72);

        // Absorb condensation beads along the glass wall -> drop grows heavier & faster!
        for (var kc = 0; kc < condensation.length; kc++) {
          var bead = condensation[kc];
          if (bead.regrow > 0.4 && Math.abs(bead.s - dr.s) < 6 && Math.abs(bead.lat - dr.lat) < 3.6) {
            bead.regrow = 0;
            dr.mass = Math.min(1.55, dr.mass + 0.14);
            dr.v += 26;
          }
        }
      } else {
        // Free-falling teardrop inside bore: real gravity projected along pipe tangent
        var gTan = Math.max(0.24, pt.ty) * GRAVITY;
        dr.v = Math.min(1080, (dr.v + gTan * dt) * (1 - 0.09 * dt));
        dr.s += dr.v * dt;

        // Centrifugal shift toward outer wall around bottom 90-deg bend!
        if (pt.segIdx === 5) {
          dr.lat += (R_INNER - 2.6 - dr.lat) * Math.min(1, dt * 8);
          if (!dr.hitElbow && dr.v > 320) {
            dr.hitElbow = true;
            spawnSplashes(pt.x + 4, pt.y + 4, 4, 0.9, false);
            dr.v *= 0.68; // realistic impact energy loss against curved outer bend wall!
          }
        }
      }

      // Grazing / splashing on each machined collar ring
      for (var n = 0; n < collarArcs.length; n++) {
        if (!(dr.hitMask & (1 << n)) && dr.s >= collarArcs[n]) {
          dr.hitMask |= (1 << n);
          if (dr.mode === 'free' && dr.v > 180) {
            spawnRipple(RISER_X, collarYs[n], 16);
            spawnSplashes(RISER_X + dr.lat * 0.6, collarYs[n], 3, 0.75, true);
            dr.v *= 0.86;
          }
        }
      }

      if (dr.s >= totalLen - 4) {
        dr.active = false;
      }
    }

    // 7. Step Ballistic Splash Micro-Droplets (with real inner-glass-wall bounce!)
    var minX = RISER_X - (R_INNER - 1.2);
    var maxX = RISER_X + (R_INNER - 1.2);
    for (var si = 0; si < splashes.length; si++) {
      var sp = splashes[si];
      if (!sp.active) continue;
      sp.life += dt;
      if (sp.life >= sp.maxLife) {
        sp.active = false;
        continue;
      }
      sp.vy += GRAVITY * 0.78 * dt;
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      // Bounce realistically off the left & right inner borosilicate glass walls
      if (sp.inRiser) {
        if (sp.x < minX) { sp.x = minX; sp.vx = Math.abs(sp.vx) * 0.45; }
        else if (sp.x > maxX) { sp.x = maxX; sp.vx = -Math.abs(sp.vx) * 0.45; }
      }
    }

    // 8. Step Refraction Impact Ripples
    for (var ri = 0; ri < ripples.length; ri++) {
      var rp = ripples[ri];
      if (!rp.active) continue;
      rp.life += dt;
      if (rp.life >= rp.maxLife) rp.active = false;
    }

    // 9. Step Stokes-Law Buoyant Air Bubbles inside Filled Water Column
    for (var bi = 0; bi < bubbles.length; bi++) {
      var bb = bubbles[bi];
      if (waterS < 42) continue;
      bb.s -= (bb.speed + Math.max(0, -springVel) * 210) * dt;
      if (bb.s < 8 || bb.s > waterS - 8) {
        bb.s = Math.max(12, waterS - 8 - Math.random() * Math.min(260, waterS * 0.65));
        bb.lat = (Math.random() - 0.5) * (R_INNER * 1.35);
      }
    }

    // 10. Step Aerated Scroll-Surge Foam Specks
    for (var fi = 0; fi < foam.length; fi++) {
      var fm = foam[fi];
      if (!fm.active) continue;
      fm.life += dt;
      fm.s += (fm.v + Math.max(0, springVel) * 260) * dt;
      if (fm.life >= fm.maxLife || fm.s > waterS - 4) {
        fm.active = false;
      }
    }

    return { visualP: visualP, waterS: waterS, nowSec: nowSec };
  }

  function renderFrame(waterS, nowSec) {
    var pal = getPalette();

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, CANVAS_W, viewH);

    // Determine exact footer top edge in canvas-local coordinates so pipe NEVER covers the footer
    var footerLocalY = viewH + 20;
    if (footerEl) {
      var fRect = footerEl.getBoundingClientRect();
      var wRect = wrap.getBoundingClientRect();
      footerLocalY = fRect.top - wRect.top;
    }
    var clipFloorY = Math.max(0, Math.min(viewH, footerLocalY));

    // Clip all pipe/water/glass layers strictly above the footer top border
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, CANVAS_W, clipFloorY);
    ctx.clip();

    // =====================================================================
    // LAYER 1: Grounded Cast Shadow + Recessed Back Glass & Bore Depth
    // =====================================================================
    ctx.save();
    ctx.shadowColor = pal.shadow;
    ctx.shadowBlur = 12;
    ctx.shadowOffsetX = 4;
    ctx.shadowOffsetY = 3;
    ctx.beginPath();
    traceRange(ctx, 0, totalLen, 0);
    ctx.strokeStyle = pal.glassBodyDark;
    ctx.lineWidth = R_OUTER * 2;
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.restore();

    // Inner glass body hollow core tint (cylindrical limb darkening)
    ctx.save();
    ctx.beginPath();
    traceRange(ctx, 0, totalLen, 0);
    ctx.strokeStyle = pal.glassBodyMid;
    ctx.lineWidth = R_INNER * 1.95;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.restore();

    // =====================================================================
    // LAYER 2: Clipped Interior — Condensation, 3D Water Column, Caustics,
    //          Bubbles, Aerated Foam, Meniscus, Falling Drops & Splashes
    // =====================================================================
    ctx.save();
    clipPipeBore(ctx, 0, totalLen, R_INNER);

    // 2A. Static Condensation Micro-Beads clinging inside dry glass walls
    for (var ki = 0; ki < condensation.length; ki++) {
      var cd = condensation[ki];
      if (cd.regrow <= 0.05 || cd.s <= waterS + 4) continue;
      var cp = sample(cd.s);
      var cx = cp.x - cp.nx * cd.lat;
      var cy = cp.y - cp.ny * cd.lat;
      var cr = cd.r * cd.regrow;
      ctx.globalAlpha = cd.alpha * cd.regrow;
      ctx.fillStyle = pal.condDark;
      ctx.beginPath();
      ctx.arc(cx + 0.4, cy + 0.6, cr, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = pal.condSpec;
      ctx.beginPath();
      ctx.arc(cx - cr * 0.28, cy - cr * 0.28, Math.max(0.45, cr * 0.62), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // 2B. 3D Volumetric Cylindrical Water Column (from top inlet to waterS)
    if (waterS > 2) {
      var wGrad = ctx.createLinearGradient(0, 0, 0, viewH);
      wGrad.addColorStop(0, pal.waterCoreTop);
      wGrad.addColorStop(0.5, pal.waterCoreMid);
      wGrad.addColorStop(1, pal.waterCoreBot);

      // Deep dark refracted liquid edges along glass wall (rounded liquid front — zero flat cut seam!)
      ctx.beginPath();
      traceRange(ctx, 0, waterS, 0);
      ctx.strokeStyle = pal.waterEdge;
      ctx.lineWidth = R_INNER * 2.15;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();

      // Luminous cylindrical center body
      ctx.beginPath();
      traceRange(ctx, 0, waterS, -0.6);
      ctx.strokeStyle = wGrad;
      ctx.lineWidth = R_INNER * 1.48;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();

      // Translucent internal caustic light ribbon drifting downward with flow
      ctx.save();
      ctx.beginPath();
      var cStep = 8;
      var startedC = false;
      for (var cs = 0; cs <= waterS - 4; cs += cStep) {
        var cpt = sample(cs);
        var sway = Math.sin(cs * 0.045 - causticPhase * 0.065) * 2.4 - 1.5;
        var cpx = cpt.x - cpt.nx * sway;
        var cpy = cpt.y - cpt.ny * sway;
        if (!startedC) { ctx.moveTo(cpx, cpy); startedC = true; }
        else ctx.lineTo(cpx, cpy);
      }
      ctx.strokeStyle = pal.waterCaustic;
      ctx.lineWidth = 2.6;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.restore();

      // Secondary counter-phase subtle caustic thread
      ctx.save();
      ctx.globalAlpha = 0.45;
      ctx.beginPath();
      var startedC2 = false;
      for (var cs2 = 0; cs2 <= waterS - 6; cs2 += 10) {
        var cpt2 = sample(cs2);
        var sway2 = Math.cos(cs2 * 0.06 - causticPhase * 0.09) * 2.8 + 1.8;
        var cpx2 = cpt2.x - cpt2.nx * sway2;
        var cpy2 = cpt2.y - cpt2.ny * sway2;
        if (!startedC2) { ctx.moveTo(cpx2, cpy2); startedC2 = true; }
        else ctx.lineTo(cpx2, cpy2);
      }
      ctx.strokeStyle = pal.waterCaustic;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.restore();

      // 2C. Aerated Scroll-Surge Micro-Foam
      for (var fi = 0; fi < foam.length; fi++) {
        var fm = foam[fi];
        if (!fm.active || fm.s > waterS - 4) continue;
        var fp = sample(fm.s);
        var fx = fp.x - fp.nx * fm.lat;
        var fy = fp.y - fp.ny * fm.lat;
        var fa = (1 - fm.life / fm.maxLife) * 0.58;
        ctx.fillStyle = pal.bubbleSpec;
        ctx.globalAlpha = fa;
        ctx.beginPath();
        ctx.arc(fx, fy, fm.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // 2D. Stokes-Law Buoyant Glossy Air Bubbles inside Filled Liquid
      for (var bi = 0; bi < bubbles.length; bi++) {
        var bb = bubbles[bi];
        if (bb.s < 8 || bb.s > waterS - 8) continue;
        var bp = sample(bb.s);
        var bLat = bb.lat + Math.sin(nowSec * 3.4 + bb.phase) * bb.wobbleAmp;
        bLat = Math.max(-(R_INNER - bb.r - 1), Math.min(R_INNER - bb.r - 1, bLat));
        var bx = bp.x - bp.nx * bLat;
        var by = bp.y - bp.ny * bLat;
        var edgeFade = Math.min(1, (bb.s - 8) / 22, (waterS - 8 - bb.s) / 20);
        if (edgeFade > 0.04) {
          drawBubble(ctx, bx, by, bb.r, pal, edgeFade * 0.85);
        }
      }

      // 2E. Realistic Organic Liquid Front (Seamless Rounded Meniscus + Soft Specular Refraction + Smooth Pendant Bead)
      var mp = sample(waterS);
      ctx.save();
      ctx.translate(mp.x, mp.y);
      ctx.rotate(mp.angle - 0.5 * Math.PI);

      // Gentle ambient liquid glow diffused around the curved water front
      var mglow = ctx.createRadialGradient(-1, 2, 1, 0, 2, 14);
      mglow.addColorStop(0, pal.meniscusGlow);
      mglow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = mglow;
      ctx.beginPath();
      ctx.arc(0, 2, 14, 0, Math.PI * 2);
      ctx.fill();

      // Smooth organic sloshing liquid refraction gleam (soft faded curved sheen — zero sharp V-chevron!)
      var pts = [];
      for (var wi = 0; wi < WAVE_N; wi++) {
        var frac = wi / (WAVE_N - 1);
        var wx = -R_INNER * 0.88 + frac * (R_INNER * 1.76);
        var domeCurve = Math.cos((frac - 0.5) * Math.PI) * 3.4;
        var wy = domeCurve + 2.4 + waveH[wi] * 0.42;
        pts.push({ x: wx, y: wy });
      }
      var sheenGrad = ctx.createLinearGradient(-R_INNER, 0, R_INNER, 0);
      sheenGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
      sheenGrad.addColorStop(0.28, pal.meniscusBright);
      sheenGrad.addColorStop(0.55, pal.waterCaustic);
      sheenGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');

      ctx.save();
      ctx.globalAlpha = 0.52;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (var pi = 1; pi < pts.length - 1; pi++) {
        var midX = 0.5 * (pts[pi].x + pts[pi + 1].x);
        var midY = 0.5 * (pts[pi].y + pts[pi + 1].y);
        ctx.quadraticCurveTo(pts[pi].x, pts[pi].y, midX, midY);
      }
      ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
      ctx.strokeStyle = sheenGrad;
      ctx.lineWidth = 1.35;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.restore();

      // Organic surface-tension pendant droplet swelling smoothly before detaching
      if (pendantGrowth > 0.28 && waterS < totalLen - 55) {
        var pg = (pendantGrowth - 0.28) / 0.72; // 0..1 smooth growth
        var neckY = 5.4 + pg * 4.2;
        var dropR = 1.4 + pg * 2.4;

        // Soft translucent liquid neck connecting smoothly to rounded dome
        ctx.save();
        ctx.globalAlpha = 0.78;
        ctx.fillStyle = pal.dropMid;
        ctx.beginPath();
        ctx.moveTo(-dropR * 1.15, 3.6);
        ctx.quadraticCurveTo(-dropR * 0.56, neckY - dropR * 0.48, -dropR, neckY);
        ctx.arc(0, neckY, dropR, Math.PI, 0, true);
        ctx.quadraticCurveTo(dropR * 0.56, neckY - dropR * 0.48, dropR * 1.15, 3.6);
        ctx.closePath();
        ctx.fill();

        // Glossy curved drop head & tiny catchlight highlight
        var beadG = ctx.createRadialGradient(-dropR * 0.35, neckY - dropR * 0.25, 0.2, 0, neckY, dropR * 1.15);
        beadG.addColorStop(0, pal.dropBright);
        beadG.addColorStop(0.6, pal.dropMid);
        beadG.addColorStop(1, pal.dropDark);
        ctx.fillStyle = beadG;
        ctx.beginPath();
        ctx.arc(0, neckY, dropR, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = pal.dropSpec;
        ctx.globalAlpha = 0.85 * pg;
        ctx.beginPath();
        ctx.ellipse(-dropR * 0.32, neckY - dropR * 0.2, dropR * 0.24, dropR * 0.45, -0.25, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      ctx.restore();
    }

    // 2F. Gravity-Falling Glossy Teardrops & Stick-Slip Glass-Wall Rivulets
    for (var di = 0; di < drops.length; di++) {
      var dr = drops[di];
      if (!dr.active) continue;
      var dp = sample(dr.s);
      var dx = dp.x - dp.nx * dr.lat;
      var dy = dp.y - dp.ny * dr.lat;
      var fadeOut = dr.s > totalLen - 36 ? Math.max(0, (totalLen - dr.s) / 36) : 1;

      if (dr.mode === 'wall' && dr.trailLen > 2) {
        // Glistening wet streak clinging behind the sliding wall rivulet
        var trailStart = Math.max(waterS + 1, dr.s - dr.trailLen);
        if (dr.s - trailStart > 2) {
          ctx.save();
          ctx.beginPath();
          traceRange(ctx, trailStart, dr.s - 2, dr.lat);
          ctx.strokeStyle = pal.rivuletTrail;
          ctx.lineWidth = 1.8 * dr.mass;
          ctx.lineCap = 'round';
          ctx.stroke();
          ctx.restore();
        }
      }

      // Aerodynamic velocity elongation (free drops stretch dramatically under gravity)
      var speedRatio = dr.mode === 'free' ? Math.min(1.55, dr.v / 390) : Math.min(0.65, dr.v / 260);
      var sx = (0.72 + dr.mass * 0.24) * Math.max(0.58, 1.0 - speedRatio * 0.26);
      var sy = (0.76 + dr.mass * 0.24) * (0.94 + speedRatio * 0.92);

      drawRealisticDrop(ctx, dx, dy, dp.angle, sx, sy, pal, 0.96 * fadeOut);

      // Tiny trailing satellite micro-droplet behind fast free-falling drops
      if (dr.mode === 'free' && dr.v > 290 && dr.s > waterS + 26) {
        var satP = sample(dr.s - 13 - speedRatio * 5);
        var satX = satP.x - satP.nx * dr.lat;
        var satY = satP.y - satP.ny * dr.lat;
        drawRealisticDrop(ctx, satX, satY, satP.angle, 0.34, 0.48, pal, 0.72 * fadeOut);
      }
    }

    // 2G. Ballistic Wall-Bouncing Glossy Splash Droplets
    for (var si = 0; si < splashes.length; si++) {
      var sp = splashes[si];
      if (!sp.active) continue;
      var sa = (1 - sp.life / sp.maxLife) * 0.92;
      ctx.save();
      ctx.globalAlpha = sa;
      ctx.fillStyle = pal.dropBright;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, sp.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = pal.dropSpec;
      ctx.beginPath();
      ctx.arc(sp.x - sp.r * 0.3, sp.y - sp.r * 0.3, sp.r * 0.42, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.restore(); // End bore clip

    // =====================================================================
    // LAYER 3: Curved Borosilicate Glass Wall Refraction & Specular Sheen
    //          (Drawn ON TOP of interior water for authentic 3D glass depth!)
    // =====================================================================
    ctx.save();
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'round';

    // Outer left & right curved glass wall rim lines
    ctx.beginPath();
    traceRange(ctx, 0, totalLen, -(R_OUTER - 1.1));
    ctx.strokeStyle = pal.glassOuterEdge;
    ctx.lineWidth = 2.3;
    ctx.stroke();

    ctx.beginPath();
    traceRange(ctx, 0, totalLen, R_OUTER - 1.1);
    ctx.strokeStyle = pal.glassOuterEdge;
    ctx.lineWidth = 2.3;
    ctx.stroke();

    // Inner glass thickness boundary refraction lines (gives real thick-walled tube look!)
    ctx.beginPath();
    traceRange(ctx, 0, totalLen, -(R_INNER + 0.3));
    ctx.strokeStyle = pal.glassInnerRim;
    ctx.lineWidth = 1.0;
    ctx.stroke();

    ctx.beginPath();
    traceRange(ctx, 0, totalLen, R_INNER + 0.3);
    ctx.strokeStyle = pal.glassInnerRim;
    ctx.lineWidth = 1.0;
    ctx.stroke();

    // Primary glossy white tubular glass reflection band (left-of-center curved specular)
    ctx.beginPath();
    traceRange(ctx, 0, totalLen, -(R_INNER * 0.58));
    ctx.strokeStyle = pal.glassSpecPrimary;
    ctx.lineWidth = 2.6;
    ctx.stroke();

    // Soft diffused secondary specular ribbon alongside primary
    ctx.beginPath();
    traceRange(ctx, 0, totalLen, -(R_INNER * 0.26));
    ctx.strokeStyle = pal.glassSpecSoft;
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Cool Fresnel rim glow along right glass inner wall
    ctx.beginPath();
    traceRange(ctx, 0, totalLen, R_INNER * 0.76);
    ctx.strokeStyle = pal.glassFresnelRight;
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.restore();

    // =====================================================================
    // LAYER 4: Refraction Impact Ripples
    // =====================================================================
    for (var ri = 0; ri < ripples.length; ri++) {
      var rp = ripples[ri];
      if (!rp.active) continue;
      var rt = rp.life / rp.maxLife;
      var ease = 1 - Math.pow(1 - rt, 3);
      ctx.save();
      ctx.globalAlpha = (1 - rt) * 0.72;
      ctx.strokeStyle = pal.ripple;
      ctx.lineWidth = 1.6 * (1 - rt * 0.45);
      ctx.beginPath();
      ctx.arc(rp.x, rp.y, 4 + ease * rp.maxR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // =====================================================================
    // LAYER 5: Photorealistic Brushed-Steel Flanges & 3 Sight-Ring Collars
    // =====================================================================
    var bridgeMidX = 0.5 * (LEFT_X + RISER_X);
    drawHorizontalFlange(ctx, bridgeMidX, TOP_Y, pal);
    drawHorizontalFlange(ctx, bridgeMidX, botY, pal);

    for (var ci = 0; ci < 3; ci++) {
      drawVerticalCollar(ctx, RISER_X, collarYs[ci], collarGlow[ci], pal);
    }

    ctx.restore(); // End footer-top clip

    // =====================================================================
    // LAYER 6: Machined Stainless-Steel Deck Bulkhead Flange on Footer Rim
    //          (Seated flush on top of footer border — 0px footer overlap!)
    // =====================================================================
    if (footerLocalY < viewH + 2 && footerLocalY >= botY + BEND_R - 6) {
      drawFooterBulkhead(ctx, LEFT_X, footerLocalY, pal);
    }

    ctx.restore();
  }

  function frame(now) {
    rafId = null;
    if (document.visibilityState === 'hidden') return;
    var dt = lastTime ? Math.min(0.05, Math.max(0.004, (now - lastTime) / 1000)) : 0.016;
    lastTime = now;

    var state = stepSimulation(dt, now * 0.001);
    renderFrame(state.waterS, state.nowSec);

    rafId = window.requestAnimationFrame(frame);
  }

  function startLoop() {
    if (reducedMotion || rafId || document.visibilityState === 'hidden') return;
    lastTime = 0;
    rafId = window.requestAnimationFrame(frame);
  }

  function onScroll() {
    var curY = window.scrollY || 0;
    var delta = curY - lastScrollY;
    lastScrollY = curY;
    targetProgress = computeScrollProgress();

    if (reducedMotion) {
      springPos = targetProgress;
      var staticWaterS = (0.055 + springPos * 0.945) * totalLen;
      for (var i = 0; i < 3; i++) collarGlow[i] = staticWaterS >= collarArcs[i] ? 1 : 0;
      renderFrame(staticWaterS, 0);
      return;
    }

    var waterS = (0.055 + springPos * 0.945) * totalLen;
    if (delta > 14) {
      scrollSurge = Math.min(2.0, scrollSurge + Math.min(0.75, delta / 160));
      exciteMeniscus(Math.min(48, delta * 0.45), 3);
      if (waterS < totalLen - 48 && Math.random() < 0.52) {
        spawnDrop(waterS + 4, 120 + Math.min(300, delta * 1.6), 'free', 0.8 + Math.random() * 0.45);
      }
      if (waterS > 55 && Math.random() < 0.65) {
        spawnFoamBurst(waterS, 3);
      }
    } else if (delta < -18) {
      exciteMeniscus(Math.max(-42, delta * 0.35), 3);
    }
    startLoop();
  }

  // Re-render immediately if user toggles Light / Dark theme in reduced-motion mode
  var themeObserver = new MutationObserver(function () {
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
  targetProgress = computeScrollProgress();
  springPos = targetProgress;
  var initWaterS = (0.055 + springPos * 0.945) * totalLen;
  for (var initC = 0; initC < 3; initC++) {
    collarGlow[initC] = initWaterS >= collarArcs[initC] ? 1 : 0;
  }
  renderFrame(initWaterS, 0);

  if (!reducedMotion) {
    // Seed an immediate free drop + gentle wall rivulet so physics come alive smoothly on load
    spawnDrop(Math.max(26, initWaterS + 6), 55, 'free', 1.0);
    spawnDrop(Math.max(36, initWaterS + 24), 22, 'wall', 0.82);
    startLoop();
  }
})();
