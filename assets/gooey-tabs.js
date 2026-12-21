/*
 * Gooey file tabs: the tabs form one bar, and the selected tab pulls away from its neighbours
 * with a thinning "neck" between them.
 *
 * This is a plain JavaScript port of the gooey-nav component of Rare UI (https://rareui.com).
 * Copyright (c) 2026 Swami Malode.
 * Used under the Rare UI license: MIT + Commons Clause License Condition v1.0 + Attribution.
 * https://github.com/swamimalode07/rare-ui/blob/main/LICENSE
 *
 * site.js owns the tab behaviour (aria-selected, keys, panels). This file only draws: it watches
 * aria-selected and moves the bar. Without JavaScript, or with forced colours, the tabs stay plain.
 */
(function () {
  'use strict';

  var STIFFNESS = 200, DAMPING = 28, MASS = 1; // damped so nothing overshoots
  var NECK_BREAK = 0.22; // the neck has thinned to nothing when the gap is this far open
  var NECK_H = 100; // nominal viewBox height; the svg stretches to the tab height
  var SPAN = 14; // space between the selected tab and its neighbours, in px
  var RADIUS = 10;
  var NS = 'http://www.w3.org/2000/svg';
  var uid = 0;

  // Two concave curves pinching toward the middle, drawn in the gap the tabs leave.
  function neckPath(gap, span) {
    if (!isFinite(gap) || !isFinite(span) || gap <= 0 || span <= 0) return '';
    var waist = NECK_H * (1 - gap / (span * NECK_BREAK));
    if (waist <= 0) return '';
    var start = span - gap, mid = start + gap / 2;
    return 'M' + start + ' 0 Q' + mid + ' ' + (NECK_H - waist) + ' ' + span + ' 0 L' + span + ' ' + NECK_H +
      ' Q' + mid + ' ' + waist + ' ' + start + ' ' + NECK_H + ' Z';
  }

  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  var forced = window.matchMedia('(forced-colors: active)');

  function setup(list) {
    var tabs = Array.prototype.slice.call(list.querySelectorAll('[role="tab"]'));
    if (tabs.length < 2) return;
    list.classList.add('gooey');

    // One seam before every tab but the first. Each seam animates its gap with a spring.
    var seams = tabs.map(function (tab, i) {
      if (i === 0) return null;
      var id = 'gooey-neck-' + (++uid);
      var svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('class', 'gooey__seam');
      svg.setAttribute('width', SPAN);
      svg.setAttribute('viewBox', '0 0 ' + SPAN + ' ' + NECK_H);
      svg.setAttribute('preserveAspectRatio', 'none');
      svg.innerHTML = '<defs><linearGradient id="' + id + '" x1="0" x2="1">' +
        '<stop offset="0"/><stop offset="1"/></linearGradient></defs><path fill="url(#' + id + ')"/>';
      tab.appendChild(svg);
      return { tab: tab, svg: svg, stops: svg.querySelectorAll('stop'), path: svg.querySelector('path'), x: 0, v: 0, target: 0, raf: 0 };
    });

    function draw(s) {
      s.tab.style.marginLeft = s.x + 'px';
      s.path.setAttribute('d', neckPath(s.x, SPAN));
    }

    function spring(s) {
      cancelAnimationFrame(s.raf);
      if (reduced.matches) { s.x = s.target; s.v = 0; draw(s); return; }
      var last = performance.now();
      (function step(now) {
        var dt = Math.min(0.032, (now - last) / 1000); last = now;
        var force = -STIFFNESS * (s.x - s.target) - DAMPING * s.v;
        s.v += (force / MASS) * dt;
        s.x += s.v * dt;
        if (Math.abs(s.x - s.target) < 0.05 && Math.abs(s.v) < 0.05) { s.x = s.target; s.v = 0; draw(s); return; }
        draw(s);
        s.raf = requestAnimationFrame(step);
      })(last);
    }

    function render(jump) {
      var active = tabs.findIndex(function (t) { return t.getAttribute('aria-selected') === 'true'; });
      var open = function (seam) { return seam === 0 || seam === tabs.length || seam - 1 === active || seam === active; };
      var fill = function (i) { return i === active ? 'var(--gooey-active)' : 'currentColor'; };
      tabs.forEach(function (tab, i) {
        var r = function (on) { return (on ? RADIUS : 0) + 'px'; };
        tab.style.borderRadius = r(open(i)) + ' ' + r(open(i + 1)) + ' ' + r(open(i + 1)) + ' ' + r(open(i));
        var s = seams[i];
        if (!s) return;
        s.stops[0].style.stopColor = fill(i - 1);
        s.stops[1].style.stopColor = fill(i);
        // Closed seams pull in a pixel so no hairline shows through.
        s.target = open(i) ? SPAN : -1;
        if (jump) { s.x = s.target; draw(s); } else spring(s);
      });
      // On a narrow screen the bar scrolls sideways: keep the selected tab in view.
      var tab = tabs[active];
      if (!jump && tab && list.scrollWidth > list.clientWidth) {
        var t = tab.getBoundingClientRect(), l = list.getBoundingClientRect();
        if (t.left < l.left + SPAN) list.scrollLeft -= l.left + SPAN - t.left;
        else if (t.right > l.right - SPAN) list.scrollLeft += t.right - (l.right - SPAN);
      }
    }

    new MutationObserver(function () { render(false); })
      .observe(list, { subtree: true, attributes: true, attributeFilter: ['aria-selected'] });
    render(true);
  }

  function init() {
    if (forced.matches) return;
    document.querySelectorAll('.filetabs__list[role="tablist"]').forEach(setup);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
