/*
 * Line-art diagrams for the cards. Each one is a 240 x 118 SVG built from a
 * few small shapes. Colours come from CSS custom properties (--dg-*), so the
 * same drawing works in the dark and the light theme.
 *
 * Classic script (not a module) so the pages also work when opened from disk.
 * site.js fills every element that has a data-diagram attribute.
 */
(function () {
  'use strict';

  // ---- primitives -------------------------------------------------------
  // Classes: s-ink / s-line = stroke colour, f-hole / f-fill / f-ink = fill.
  var node = function (x, y, w, h, r) {
    return '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="' + (r == null ? 8 : r) + '" class="f-hole s-ink"/>';
  };
  var ghost = function (x, y, w, h, r) {
    return '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="' + (r == null ? 8 : r) + '" class="s-line"/>';
  };
  var slab = function (x, y, w, h, r, ink) {
    return '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="' + (r == null ? 4 : r) + '" class="f-fill ' + (ink ? 's-ink' : 's-line') + '" stroke-width="1"/>';
  };
  var bar = function (x, y, w, tone, extra) {
    return '<rect x="' + x + '" y="' + (y - 2.5) + '" width="' + w + '" height="5" rx="2.5" class="' + (tone === 'ink' ? 'f-ink' : 'f-line') + '" stroke="none"' + (extra || '') + '/>';
  };
  var pin = function (x, y) {
    return '<rect x="' + (x - 3) + '" y="' + (y - 3) + '" width="6" height="6" rx="1.5" class="f-hole s-ink" stroke-width="1.2"/>';
  };
  var wire = function (d, kind, extra) {
    if (kind === 'dash') return '<path d="' + d + '" class="s-line" stroke-dasharray="3 4"' + (extra || '') + '/>';
    if (kind === 'flow') return '<path d="' + d + '" class="s-ink dg-march" stroke-dasharray="4 4"' + (extra || '') + '/>';
    return '<path d="' + d + '" class="s-line"' + (extra || '') + '/>';
  };
  var travel = function (d, offset) {
    // A negative begin starts the dot part way along, so it never waits at 0,0.
    return '<circle r="3.2" class="f-ink s-hole dg-travel" stroke-width="1.5">' +
      '<animateMotion path="' + d + '" dur="3.6s" begin="' + (offset ? -offset : 0) + 's" repeatCount="indefinite"/></circle>';
  };
  var chev = function (x, y) { // points down, tip at x,y
    return '<path d="M' + (x - 3.5) + ' ' + (y - 3.5) + ' L' + x + ' ' + y + ' L' + (x + 3.5) + ' ' + (y - 3.5) + '" class="s-ink"/>';
  };
  var check = function (x, y, s, cls) {
    s = s || 1;
    return '<path d="M' + (x - 4 * s) + ' ' + y + ' l' + 3 * s + ' ' + 3 * s + ' l' + 5 * s + ' ' + (-6 * s) + '" class="' + (cls || 's-ink') + '" stroke-width="1.6"/>';
  };
  var cross = function (x, y) {
    return '<path d="M' + (x - 3) + ' ' + (y - 3) + ' l6 6 M' + (x + 3) + ' ' + (y - 3) + ' l-6 6" class="s-ink"/>';
  };
  var key = function (x, y) {
    return '<circle cx="' + (x - 5) + '" cy="' + y + '" r="3.5" class="s-ink"/>' +
      '<path d="M' + (x - 1.5) + ' ' + y + ' H' + (x + 8) + ' M' + (x + 4) + ' ' + y + ' v3 M' + (x + 7) + ' ' + y + ' v3" class="s-ink"/>';
  };
  var cube = function (cx, cy, s, extra) {
    var a = 0.866 * s, h = 0.5 * s;
    return '<g' + (extra || '') + '><path d="M' + cx + ' ' + (cy - s) + ' L' + (cx + a) + ' ' + (cy - h) + ' L' + (cx + a) + ' ' + (cy + h) +
      ' L' + cx + ' ' + (cy + s) + ' L' + (cx - a) + ' ' + (cy + h) + ' L' + (cx - a) + ' ' + (cy - h) + ' Z" class="f-fill s-ink"/>' +
      '<path d="M' + cx + ' ' + cy + ' V' + (cy + s) + ' M' + cx + ' ' + cy + ' L' + (cx - a) + ' ' + (cy - h) + ' M' + cx + ' ' + cy + ' L' + (cx + a) + ' ' + (cy - h) + '" class="s-ink" stroke-width="1.2"/></g>';
  };
  var shield = function (x, y) {
    return '<path d="M' + x + ' ' + (y - 8) + ' L' + (x + 7) + ' ' + (y - 5) + ' V' + (y + 1) + ' C' + (x + 7) + ' ' + (y + 5) + ' ' + (x + 3.5) + ' ' + (y + 7) + ' ' + x + ' ' + (y + 8) +
      ' C' + (x - 3.5) + ' ' + (y + 7) + ' ' + (x - 7) + ' ' + (y + 5) + ' ' + (x - 7) + ' ' + (y + 1) + ' V' + (y - 5) + ' Z" class="f-fill s-ink"/>' + check(x + 0.5, y, 0.65);
  };
  var clock = function (x, y, r) {
    var t = '';
    [[0, -1], [1, 0], [0, 1], [-1, 0]].forEach(function (v) {
      t += 'M' + (x + v[0] * (r - 3)) + ' ' + (y + v[1] * (r - 3)) + ' L' + (x + v[0] * (r - 5.5)) + ' ' + (y + v[1] * (r - 5.5)) + ' ';
    });
    return '<circle cx="' + x + '" cy="' + y + '" r="' + r + '" class="f-hole s-ink"/>' +
      '<path d="' + t + '" class="s-line" stroke-width="1.2"/>' +
      '<path d="M' + x + ' ' + y + ' V' + (y - r * 0.55) + ' M' + x + ' ' + y + ' L' + (x + r * 0.4) + ' ' + (y + r * 0.15) + '" class="s-ink"/>' +
      '<circle cx="' + x + '" cy="' + y + '" r="1.6" class="f-ink" stroke="none"/>';
  };
  var person = function (x, y) {
    return '<circle cx="' + x + '" cy="' + y + '" r="4.5" class="f-hole s-ink"/>' +
      '<path d="M' + (x - 9) + ' ' + (y + 15) + ' a9 8 0 0 1 18 0" class="s-ink"/>';
  };
  var diamond = function (x, y, r) {
    return '<path d="M' + x + ' ' + (y - r) + ' L' + (x + r) + ' ' + y + ' L' + x + ' ' + (y + r) + ' L' + (x - r) + ' ' + y + ' Z" class="f-hole s-ink"/>';
  };
  var label = function (x, y, txt) {
    return '<text x="' + x + '" y="' + y + '" class="dg-label" text-anchor="middle">' + txt + '</text>';
  };
  var circle = function (x, y, r, cls, extra) {
    return '<circle cx="' + x + '" cy="' + y + '" r="' + r + '" class="' + cls + '"' + (extra || '') + '/>';
  };
  var fileGlyph = function (x, y) { // 8 x 10 page with a folded corner, top-left at x,y
    return '<path d="M' + x + ' ' + y + ' h5 l3 3 v7 h-8 Z M' + (x + 5) + ' ' + y + ' v3 h3" class="s-ink" stroke-width="1.1"/>';
  };

  // ---- the eight drawings ----------------------------------------------
  var D = {};

  // npm: workflow -> short-lived token -> npm, with a provenance badge.
  D.npm = function () {
    return wire('M120 30 V51', 'dash') +
      wire('M80 59 H106') + wire('M134 59 H160') +
      node(28, 37, 52, 44) + bar(37, 49, 34) + bar(37, 59, 26) + bar(37, 69, 30, 'ink') +
      circle(120, 22, 8, 'f-hole s-ink') + circle(120, 22, 2.5, 'f-ink', ' stroke="none"') +
      travel('M80 59 H160', 0) + // drawn before the key chip, so the chip hides the dot
      slab(106, 51, 28, 16, 8, true) + key(122, 59) +
      node(160, 37, 52, 44) + cube(186, 59, 12) +
      pin(80, 59) + pin(160, 59) +
      shield(208, 82);
  };

  // PyPI: four details in your workflow must match the publisher settings.
  D.pypi = function () {
    var ys = [34, 50, 66, 82], lw = [48, 40, 44, 32], out = '';
    ys.forEach(function (y, i) {
      out += wire('M92 ' + y + ' H148', i === 2 ? 'flow' : 'dash');
    });
    out += ghost(28, 22, 64, 74) + node(148, 22, 64, 74);
    ys.forEach(function (y, i) {
      out += bar(36, y, lw[i], 'dim', i === 3 ? ' opacity=".5"' : '');
      out += bar(156, y, lw[i], i === 3 ? 'dim' : 'ink', i === 3 ? ' opacity=".5"' : '');
      if (i === 3) out += circle(120, y, 5, 's-line', ' stroke-dasharray="2 2.4"');
      else out += circle(120, y, 5, 'f-fill s-ink') + check(120.5, y - 0.5, 0.55);
    });
    return out + pin(92, 34) + pin(148, 34);
  };

  // Maven Central: one key signs every file, the bundle goes to Central.
  D.maven = function () {
    var ys = [24, 51, 78], out = '';
    ys.forEach(function (y) {
      out += wire('M48 59 C60 59, 58 ' + (y + 8) + ', 70 ' + (y + 8));
      out += wire('M117.5 ' + (y + 8) + ' C130 ' + (y + 8) + ', 128 59, 140 59');
    });
    out += wire('M172 59 H190', 'flow');
    out += node(20, 45, 28, 28, 8) + key(36, 59);
    ys.forEach(function (y) {
      out += slab(70, y, 44, 16, 4) + bar(76, y + 8, 22) + circle(114, y + 8, 3.5, 'f-ink', ' stroke="none"');
    });
    out += node(140, 35, 32, 48, 6) + '<path d="M156 42 V76" class="s-ink" stroke-dasharray="3 4"/>';
    out += node(190, 39, 34, 40, 10) + check(207, 59, 1.1);
    return out + pin(172, 59) + pin(190, 59);
  };

  // crates.io: a bucket of five new-crate tokens that refills slowly.
  D.crates = function () {
    var out = wire('M168 41 C168 12, 108 12, 108 33', 'dash') + wire('M124 59 H150', 'flow');
    out += ghost(24, 40, 100, 38, 10);
    [36, 52, 68, 84, 100].forEach(function (x, i) {
      out += '<rect x="' + x + '" y="53" width="12" height="12" rx="3" class="' + (i < 2 ? 'f-ink' : 's-line') + '"' + (i < 2 ? ' stroke="none"' : '') + '/>';
    });
    out += chev(108, 37) + clock(168, 59, 17) + label(168, 96, '10m');
    out += cube(210, 59, 10, ' opacity=".45"');
    return out + pin(124, 59);
  };

  // Go: a tag on a commit, then the module proxy fetches that version.
  D.go = function () {
    var out = wire('M34 59 H70') + wire('M66 45 V52', 'dash') + wire('M80 59 H118', 'flow') + wire('M162 59 H184');
    out += node(24, 37, 56, 44);
    [38, 52].forEach(function (x) { out += circle(x, 59, 3.5, 'f-hole s-ink'); });
    out += circle(66, 59, 4, 'f-ink', ' stroke="none"');
    out += slab(50, 26, 32, 15, 7.5, true) + label(66, 37, 'v1.2');
    out += travel('M80 59 H118', 0);
    out += node(118, 43, 44, 32, 8) + label(140, 63, 'proxy');
    out += node(184, 37, 36, 44) + cube(202, 59, 11);
    return out + pin(80, 59) + pin(118, 59) + pin(162, 59) + pin(184, 59);
  };

  // Dispatcher: one trigger starts four publish workflows.
  D.dispatch = function () {
    var ys = [23, 47, 71, 95], out = wire('M48 59 H76');
    ys.forEach(function (y) { out += wire('M76 59 C98 59, 98 ' + y + ', 120 ' + y); });
    out += circle(36, 59, 12, 'f-hole s-ink') + '<path d="M32.5 53 l10 6 -10 6 z" class="f-ink" stroke="none"/>';
    ys.forEach(function (y, i) {
      out += slab(120, y - 8, 62, 16, 5) + fileGlyph(126, y - 5) + bar(140, y, 30, 'ink');
      out += i < 3 ? circle(198, y, 3.5, 'f-ink', ' stroke="none"') : circle(198, y, 3.5, 's-ink');
    });
    out += pin(76, 59);
    ys.forEach(function (y, i) { out += travel('M76 59 C98 59, 98 ' + y + ', 120 ' + y, i * 0.9); });
    return out;
  };

  // Safe re-runs: look the version up first, skip if it is already there.
  D.rerun = function () {
    var out = wire('M62 59 H78', 'flow') + wire('M92 45 V30 H150', 'dash') + wire('M92 73 V92 H178', 'flow') +
      wire('M106 59 H140', null, ' opacity=".35"');
    out += slab(14, 50, 48, 18, 9, true) + label(38, 62, '1.4.0');
    out += diamond(92, 59, 14);
    out += ghost(150, 14, 62, 46, 8) + bar(158, 24, 40) + bar(158, 34, 40, 'ink') + bar(158, 44, 40);
    out += cross(128, 59);
    out += circle(190, 92, 10, 'f-hole s-ink') + check(190.5, 91.5, 0.8);
    return out + pin(150, 30) + pin(178, 92);
  };

  // Approval before secrets: a reviewer opens the gate to the publish job.
  D.approval = function () {
    var out = wire('M64 59 H104', 'flow') + wire('M138 59 H176', 'dash', ' opacity=".6"');
    out += node(24, 43, 40, 32) + bar(31, 51, 26) + bar(31, 58, 18) + bar(31, 65, 22);
    out += '<rect x="106" y="38" width="4" height="50" rx="2" class="f-ink" stroke="none"/>' +
      '<rect x="130" y="38" width="4" height="50" rx="2" class="f-ink" stroke="none"/>';
    out += slab(100, 55, 40, 8, 4, true);
    out += person(120, 20);
    out += circle(133, 16, 5, 'f-ink', ' stroke="none"') + check(133.4, 15.6, 0.5, 's-hole');
    out += node(176, 43, 40, 32) + '<rect x="189" y="59" width="14" height="10" rx="2" class="f-ink" stroke="none"/>' +
      '<path d="M192 59 v-4 a4 4 0 0 1 8 0 v4" class="s-ink"/>';
    return out + pin(64, 59);
  };

  // Setup check on pull requests: a comment with a checklist.
  D.setup = function () {
    var out = wire('M28 38 V80') + wire('M32 34 H56', 'dash');
    out += circle(28, 34, 4, 'f-hole s-ink') + circle(28, 84, 4, 'f-hole s-ink');
    out += ghost(56, 14, 160, 90, 10);
    out += circle(70, 28, 6, 'f-fill s-ink') + bar(82, 28, 56);
    out += '<path d="M56 40 H216" class="s-line" stroke-width="1"/>';
    [[54, 96], [70, 72], [86, 84]].forEach(function (r, i) {
      if (i < 2) out += '<rect x="68" y="' + (r[0] - 5) + '" width="10" height="10" rx="2.5" class="f-ink" stroke="none"/>' + check(73.3, r[0] - 0.6, 0.55, 's-hole');
      else out += '<rect x="68" y="' + (r[0] - 5) + '" width="10" height="10" rx="2.5" class="s-line" stroke-dasharray="2 2"/>';
      out += bar(86, r[0], r[1], 'dim', i === 2 ? ' opacity=".5"' : '');
    });
    return out + pin(56, 34);
  };

  function svg(name) {
    if (!D[name]) return '';
    return '<svg viewBox="0 0 240 118" aria-hidden="true" focusable="false" class="dg">' +
      '<g class="art" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' + D[name]() + '</g></svg>';
  }

  window.Diagrams = { svg: svg, names: Object.keys(D) };
})();
