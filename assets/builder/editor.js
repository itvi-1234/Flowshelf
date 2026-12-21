/* flowshelf builder: the canvas. Blocks are boxes you drag; a line from a
   block's bottom dot to another block's top dot means "runs after". The
   settings panel can do everything the mouse can, so it also works by keyboard. */
(function () {
  'use strict';
  var B = window.FlowshelfBuilder;
  var root = document.querySelector('[data-builder]');
  if (!B || !root) return;

  var STORE = 'flowshelf-builder-v1';
  var NODE_W = 208, NODE_H = 92, GRID = 8, STEP_X = B.STEP_X, STEP_Y = B.STEP_Y;
  // The dots stick out PORT_OUT px above and below a block. Between two blocks, one under the
  // other, leave room for both dots and a bit of line: closer than MIN_GAP looks broken.
  var PORT_OUT = 7, MIN_GAP = 2 * PORT_OUT + GRID;
  // Saved with the graph. Graphs from before it may use an older block size.
  var LAYOUT = 2;
  var ICONS = {
    play: 'M5.5 3.5v9l7-4.5z',
    close: 'M4.5 4.5l7 7M11.5 4.5l-7 7',
    branch: 'M8 2.5v8M4.5 7.5 8 11l3.5-3.5M3 13.5h10',
    box: 'M8 2 13.5 5v6L8 14 2.5 11V5zM2.5 5 8 8l5.5-3M8 8v6',
    check: 'M3.5 8.5 6.5 11.5 12.5 4.5',
    term: 'M3 4.5 6.5 8 3 11.5M8 12h5',
    npm: 'M8 11V2.5M4.5 6 8 2.5 11.5 6M2.5 9.5v3.5h11V9.5',
    plug: 'M6 2v3.5M10 2v3.5M4 5.5h8V8a4 4 0 0 1-8 0zM8 12v2.5',
    copy: 'M5.5 5.5h7v7h-7zM10.5 5.5v-2h-7v7h2'
  };
  var LETTERS = { node: 'JS', python: 'Py', java: 'Jv', go: 'Go' };

  var els = {
    palette: root.querySelector('[data-palette]'),
    canvas: root.querySelector('[data-canvas]'),
    world: root.querySelector('[data-world]'),
    svg: root.querySelector('[data-edges]'),
    nodes: root.querySelector('[data-nodes]'),
    panel: root.querySelector('[data-panel]'),
    problems: root.querySelector('[data-problems]'),
    tabs: root.querySelector('[data-filetabs]'),
    fig: root.querySelector('[data-output]'),
    template: root.querySelector('[data-template]'),
    status: root.querySelector('[data-status]'),
    toast: root.querySelector('[data-toast]')
  };
  var code = els.fig.querySelector('pre > code');
  var fileLabel = els.fig.querySelector('.code__file');
  var downloadBtn = els.fig.querySelector('[data-download]');
  var SVGNS = 'http://www.w3.org/2000/svg';

  // ---------- state ----------
  var state = { graph: null, sel: null, pan: { x: 0, y: 0 }, zoom: 1, file: 0, pending: null };
  var result = null;

  function load() {
    try {
      var raw = localStorage.getItem(STORE);
      var g = raw && JSON.parse(raw);
      if (g && Array.isArray(g.nodes) && Array.isArray(g.edges)) {
        // Keep only what the builder can use: known blocks with a unique id, and lines between kept blocks.
        var seen = {}, nodes = [], edges = [];
        g.nodes.forEach(function (n) {
          if (!n || typeof n.id !== 'string' || !B.known(n.type) || seen[n.id]) return;
          seen[n.id] = true;
          nodes.push({
            id: n.id, type: n.type,
            x: isFinite(n.x) ? Math.max(0, +n.x) : 0, y: isFinite(n.y) ? Math.max(0, +n.y) : 0,
            props: n.props && typeof n.props === 'object' && !Array.isArray(n.props) ? n.props : {}
          });
        });
        g.edges.forEach(function (e) {
          if (!e || typeof e.from !== 'string' || typeof e.to !== 'string' || !seen[e.from] || !seen[e.to]) return;
          if (edges.some(function (o) { return o.from === e.from && o.to === e.to; })) return;
          edges.push({ from: e.from, to: e.to });
        });
        if (nodes.length) return { graph: { nodes: nodes, edges: edges }, layout: g.layout };
      }
    } catch (e) { /* no storage, or bad data: start fresh */ }
    return null;
  }
  function save() {
    var g = { layout: LAYOUT, nodes: state.graph.nodes, edges: state.graph.edges };
    try { localStorage.setItem(STORE, JSON.stringify(g)); } catch (e) { /* storage blocked: the page still works */ }
  }
  function nextId() {
    var max = 0;
    state.graph.nodes.forEach(function (n) { var m = /^n(\d+)$/.exec(n.id); if (m) max = Math.max(max, +m[1]); });
    return 'n' + (max + 1);
  }
  function node(id) { return state.graph.nodes.filter(function (n) { return n.id === id; })[0]; }
  function title(n) { return B.BLOCKS[n.type].title; }

  // ---------- helpers ----------
  function h(tag, attrs, kids) {
    var el = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    });
    (kids || []).forEach(function (c) { if (c) el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return el;
  }
  function icon(name) {
    var box = h('span', { class: 'bicon', 'aria-hidden': 'true' });
    if (LETTERS[name]) { box.textContent = LETTERS[name]; box.classList.add('bicon--text'); return box; }
    var svg = document.createElementNS(SVGNS, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    var p = document.createElementNS(SVGNS, 'path');
    p.setAttribute('d', ICONS[name] || ICONS.box);
    svg.appendChild(p);
    box.appendChild(svg);
    return box;
  }
  function announce(msg) { els.status.textContent = ''; setTimeout(function () { els.status.textContent = msg; }, 30); }
  // A short message on the canvas that everyone can see, also read out.
  var toastTimer = 0;
  function toast(msg) {
    els.toast.textContent = msg;
    els.toast.hidden = false;
    placeToast();
    // Longer reasons stay longer. While the mouse is on it, it stays.
    hideToastIn(Math.min(9000, Math.max(3000, 1500 + msg.length * 45)));
    announce(msg);
  }
  function hideToastIn(ms) {
    clearTimeout(toastTimer);
    if (!els.toast.matches(':hover')) toastTimer = setTimeout(function () { els.toast.hidden = true; }, ms);
  }
  els.toast.addEventListener('mouseenter', function () { clearTimeout(toastTimer); });
  els.toast.addEventListener('mouseleave', function () { if (!els.toast.hidden) hideToastIn(1500); });
  // A click on it closes it, and does not reach the canvas (no pan, the selection stays).
  els.toast.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
  els.toast.addEventListener('click', function () { clearTimeout(toastTimer); els.toast.hidden = true; });
  // The toast sits at the bottom edge, or at the top edge: on screen, never over the selected block,
  // and over as few other blocks as it can.
  function placeToast() {
    var t = els.toast, selEl = els.nodes.querySelector('.bnode.is-selected');
    var boxes = [].map.call(els.nodes.querySelectorAll('.bnode'), function (el) { return { r: el.getBoundingClientRect(), sel: el === selEl }; });
    // The sticky top bar covers the top of the screen: a toast fixed to the top goes below it.
    var bar = document.querySelector('.topbar'), barH = Math.max(0, bar ? bar.getBoundingClientRect().bottom : 0);
    t.style.setProperty('--bar-h', barH + 'px');
    var cost = function () {
      var r = t.getBoundingClientRect(), c = 0;
      boxes.forEach(function (b) {
        var a = Math.max(0, Math.min(r.right, b.r.right) - Math.max(r.left, b.r.left)) * Math.max(0, Math.min(r.bottom, b.r.bottom) - Math.max(r.top, b.r.top));
        c += b.sel ? a * 1e6 : a;
      });
      // Off screen, it cannot be read at all: worse than covering the selected block.
      var off = Math.max(0, r.bottom - Math.max(r.top, window.innerHeight)) + Math.max(0, Math.min(r.bottom, barH) - r.top);
      return c + off * r.width * 1e7;
    };
    // Wide at the bottom left first, then the top, then narrower in each corner. On a phone: bottom or top.
    // When the canvas edges are off screen: at the bottom or top of the screen.
    var ways = getComputedStyle(t).position === 'fixed' ? ['', 'is-top'] :
      ['', 'is-top', 'is-narrow', 'is-top is-narrow', 'is-right is-narrow', 'is-top is-right is-narrow', 'is-fixed', 'is-fixed is-top'];
    var best = null;
    for (var i = 0; i < ways.length; i++) {
      t.className = 'bld__toast' + (ways[i] ? ' ' + ways[i] : '');
      var c = cost();
      if (!best || c < best.c) best = { c: c, way: ways[i] };
      if (!c) break;
    }
    t.className = 'bld__toast' + (best.way ? ' ' + best.way : '');
  }
  function snap(v) { return Math.round(v / GRID) * GRID; }

  // ---------- room on the canvas ----------
  // Two blocks cover each other.
  function overlaps(a, b) { return Math.abs(a.x - b.x) < NODE_W && Math.abs(a.y - b.y) < NODE_H; }
  // Two blocks are too close: they cover each other, or one sits so close under the other that the dots touch.
  function tooClose(a, b) { return Math.abs(a.x - b.x) < NODE_W + 2 * GRID && Math.abs(a.y - b.y) < NODE_H + MIN_GAP; }
  // Move block n to the nearest free spot in its row, on either side (never left of 0).
  function makeRoom(n) {
    var s = B.freeSpot(state.graph, n.x, n.y, n.id);
    n.x = s.x; n.y = s.y;
  }
  // Move only the blocks that cover an earlier block. The rest stay where they are.
  function nudgeOverlaps() {
    var placed = [], moved = 0;
    state.graph.nodes.forEach(function (n) {
      if (placed.some(function (o) { return overlaps(o, n); })) { makeRoom(n); moved++; }
      placed.push(n);
    });
    return moved;
  }
  // Saved by an older builder: blocks cover each other, or the dots between them touch.
  function looksCramped(g) {
    return g.nodes.some(function (m, i) {
      return g.nodes.some(function (o, k) { return k > i && Math.abs(o.x - m.x) < NODE_W && Math.abs(o.y - m.y) < NODE_H + MIN_GAP; });
    });
  }
  // Scroll the canvas so block n is in view.
  function reveal(n) {
    var r = els.canvas.getBoundingClientRect(), pad = 24;
    if (!r.width) return;
    var x0 = n.x * state.zoom + state.pan.x, y0 = n.y * state.zoom + state.pan.y;
    var x1 = x0 + NODE_W * state.zoom, y1 = y0 + NODE_H * state.zoom;
    if (x0 < pad) state.pan.x += pad - x0; else if (x1 > r.width - pad) state.pan.x -= Math.min(x1 - (r.width - pad), x0 - pad);
    if (y0 < pad) state.pan.y += pad - y0; else if (y1 > r.height - 56) state.pan.y -= Math.min(y1 - (r.height - 56), y0 - pad);
    applyPan();
  }

  // ---------- changes ----------
  function changed(opts) {
    save();
    result = B.compile(state.graph);
    renderPalette();
    renderNodes();
    renderEdges();
    if (!opts || !opts.keepPanel) renderPanel();
    else refreshPanel();
    renderProblems();
    renderOutput();
  }
  // A reason when the graph can hold only one block of this type, and already has one. '' otherwise.
  function onlyOneWhy(type) {
    if (!state.graph.nodes.some(function (n) { return n.type === type; })) return '';
    if (B.BLOCKS[type].kind === 'start') return 'There is already a Start block.';
    if (type === 'npmPublish') return B.NPM_ONE;
    return '';
  }
  // Settings a new block starts with when it goes after block `afterId`.
  function newProps(type, afterId) {
    // A new Run tests block takes the language set up above it, or Node.js.
    if (type !== 'runTests') return {};
    return { language: afterId ? B.suggestLang(state.graph, afterId) : 'node' };
  }
  // Why a block of `type` cannot be added (after block `afterId`, if given). '' when it can.
  function addWhy(type, afterId) {
    var why = onlyOneWhy(type);
    if (why || !afterId || B.BLOCKS[type].kind === 'start') return why;
    return B.canAdd(state.graph, type, afterId, newProps(type, afterId)) || '';
  }
  function addNode(type, at, after) {
    var b = B.BLOCKS[type];
    var from = after && node(after);
    var why = addWhy(type, from ? from.id : null);
    if (why) { toast((from && b.kind !== 'start' ? 'Cannot add it after ' + title(from) + '. ' : '') + why); return null; }
    var n = { id: nextId(), type: type, x: 0, y: 0, props: newProps(type, from && from.id) };
    var into = from && b.kind !== 'start';
    if (into) {
      // Right after the selected block. The usual spot is just under it; insertAfter may pick
      // another one when the new block starts a branch of its own.
      var old = {};
      state.graph.nodes.forEach(function (o) { old[o.id] = true; });
      n.x = from.x; n.y = from.y + STEP_Y;
      state.graph = B.insertAfter(state.graph, n, from.id);
      // When the new block took over the lines of the selected block, the blocks below move down a row.
      var below = {}, stack = state.graph.edges.filter(function (e) { return e.from === n.id; }).map(function (e) { return e.to; });
      while (stack.length) {
        var id = stack.pop();
        if (below[id] || id === from.id || id === n.id) continue;
        below[id] = true;
        state.graph.edges.forEach(function (e) { if (e.from === id) stack.push(e.to); });
      }
      var placed = [n];
      state.graph.nodes.forEach(function (o) { if (below[o.id]) { o.y += STEP_Y; placed.push(o); } });
      if (Object.keys(below).length) { n.x = from.x; n.y = from.y + STEP_Y; }
      // A new branch goes to the nearest free spot beside any block already there.
      else makeRoom(n);
      // Blocks that were in the way of the moved ones step aside, to the nearest free spot.
      state.graph.nodes.forEach(function (o) {
        if (!old[o.id] || below[o.id] || !placed.some(function (m) { return tooClose(m, o); })) return;
        makeRoom(o);
      });
    } else {
      if (at) { n.x = snap(at.x); n.y = snap(at.y); }
      else {
        var r = els.canvas.getBoundingClientRect();
        var left = snap(Math.max(0, -state.pan.x / state.zoom + 40)), right = -state.pan.x / state.zoom + r.width / state.zoom - NODE_W;
        var top = snap(Math.max(0, -state.pan.y / state.zoom + 40)), spot = null;
        // The first row in view with a free spot in view; else the nearest spot in the top row.
        for (var row = 0; row < 40 && !spot; row++) {
          var s = B.freeSpot(state.graph, left, top + row * STEP_Y);
          if (s.x >= left && s.x <= Math.max(left, right)) spot = s;
        }
        spot = spot || B.freeSpot(state.graph, left, top);
        n.x = spot.x; n.y = spot.y;
      }
      state.graph.nodes.push(n);
      keepInside();
    }
    state.sel = { node: n.id };
    changed();
    reveal(n);
    announce('Added ' + b.title + (into ? ' after ' + title(from) : '') + '.');
    focusNode(n.id);
    return n;
  }
  function removeNode(id) {
    var n = node(id);
    if (!n) return;
    endLink();
    // A line from the block to itself does not count.
    var ins = state.graph.edges.filter(function (e) { return e.to === id && e.from !== id; });
    var outs = state.graph.edges.filter(function (e) { return e.from === id && e.to !== id; }), made = [], left = 0;
    // Jobs before the removal: a line between two jobs, or past a big block, could merge them.
    var jobOf = B.compile(state.graph).jobOf, big = B.BLOCKS[n.type].kind === 'jobs';
    state.graph.nodes = state.graph.nodes.filter(function (o) { return o.id !== id; });
    state.graph.edges = state.graph.edges.filter(function (e) { return e.from !== id && e.to !== id; });
    // A block in the middle (one line in or one line out): the blocks above it now lead to the
    // blocks below it, so the chain and its jobs stay as they were. No line that is there
    // already, and none that would make a loop. Where the block above and the block below were in
    // different jobs (or the block was a big block), a line is made only when it adds no error.
    if (ins.length && outs.length && (ins.length === 1 || outs.length === 1)) {
      ins.forEach(function (i) {
        outs.forEach(function (o) {
          if (state.graph.edges.some(function (e) { return e.from === i.from && e.to === o.to; }) || B.wouldLoop(state.graph, i.from, o.to)) return;
          var a = jobOf[i.from], b = jobOf[o.to];
          if ((big || !a || !b || a.n !== b.n) && B.canConnect(state.graph, i.from, o.to)) { left++; return; }
          state.graph.edges.push({ from: i.from, to: o.to });
          made.push(i.from);
        });
      });
    }
    state.sel = null;
    changed();
    // Words from the graph as it is now: a block below is "not joined" only when it was joined
    // to Start before and is not now.
    var froms = made.filter(function (f, i) { return made.indexOf(f) === i; }).map(function (f) { return title(node(f)); });
    var joined = !made.length ? '' : outs.length === 1 ? title(node(outs[0].to)) + ' now runs after ' + andList(froms) + '.' :
      (left ? 'Some blocks below it' : 'The blocks below it') + ' now run after ' + andList(froms) + '.';
    var lost = [];
    outs.forEach(function (o) { if (jobOf[o.to] && !result.jobOf[o.to] && lost.indexOf(o.to) < 0) lost.push(o.to); });
    if (lost.length) joined += (joined ? ' ' : '') + (lost.length === 1 ? title(node(lost[0])) + ' is not joined now.' : 'Some blocks below it are not joined now.');
    announce('Removed ' + title(n) + '.' + (joined && ' ' + joined));
  }
  // 'A', 'A and B', 'A, B and C'.
  function andList(xs) { return xs.length > 1 ? xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1] : xs[0] || ''; }
  function connect(from, to) {
    // A block that is gone (removed while it waited for a click): nothing to join.
    if (!node(from) || !node(to)) return false;
    var why = B.canConnect(state.graph, from, to);
    if (why) { toast(why); return false; }
    state.graph.edges.push({ from: from, to: to });
    changed({ keepPanel: false });
    announce(title(node(to)) + ' now runs after ' + title(node(from)) + '.');
    return true;
  }
  function disconnect(from, to) {
    state.graph.edges = state.graph.edges.filter(function (e) { return !(e.from === from && e.to === to); });
    if (state.sel && state.sel.edge && state.sel.edge.from === from && state.sel.edge.to === to) state.sel = null;
    changed();
  }

  // ---------- line menu ----------
  var lineMenu = h('div', { class: 'bmenu', role: 'menu', 'aria-label': 'Line', hidden: true });
  var lineMenuBtn = h('button', { class: 'bmenu__item', type: 'button', role: 'menuitem', text: 'Remove line' });
  lineMenu.appendChild(lineMenuBtn);
  document.body.appendChild(lineMenu);
  var lineMenuFor = null;
  function openLineMenu(from, to, x, y) {
    lineMenuFor = { from: from, to: to };
    lineMenu.hidden = false;
    var w = lineMenu.offsetWidth, ht = lineMenu.offsetHeight, pad = 8;
    lineMenu.style.left = Math.max(pad, Math.min(x, window.innerWidth - w - pad)) + 'px';
    lineMenu.style.top = Math.max(pad, Math.min(y, window.innerHeight - ht - pad)) + 'px';
    lineMenuBtn.focus({ preventScroll: true });
  }
  function closeLineMenu(refocus) {
    if (lineMenu.hidden) return;
    lineMenu.hidden = true;
    lineMenuFor = null;
    if (refocus) els.canvas.focus({ preventScroll: true });
  }
  lineMenuBtn.addEventListener('click', function () {
    var f = lineMenuFor;
    closeLineMenu(true);
    if (f) { disconnect(f.from, f.to); announce('Line removed.'); }
  });
  lineMenu.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeLineMenu(true); }
    else if (e.key === 'Tab') closeLineMenu(true);
  });
  lineMenu.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  document.addEventListener('pointerdown', function (e) { if (!lineMenu.contains(e.target)) closeLineMenu(false); }, true);
  window.addEventListener('resize', function () { closeLineMenu(false); });
  window.addEventListener('blur', function () { closeLineMenu(false); });
  document.addEventListener('scroll', function () { closeLineMenu(false); }, true);
  els.canvas.addEventListener('wheel', function () { closeLineMenu(false); }, { passive: true });

  // ---------- palette ----------
  function renderPalette() {
    hidePeek();
    var peekable = peekOn();
    els.palette.innerHTML = '';
    // Say which blocks cannot be added (after the selected block, if any), and why.
    // A crossed-out block still takes a click, to show the reason.
    var selId = state.sel && state.sel.node && node(state.sel.node) ? state.sel.node : null;
    B.PALETTE.forEach(function (group) {
      var ul = h('ul', { class: 'bpal__list' });
      group.items.forEach(function (type) {
        var b = B.BLOCKS[type];
        var why = addWhy(type, selId);
        var btn = h('button', {
          class: 'bpal__item' + (why ? ' is-blocked' : ''), type: 'button', draggable: why ? null : 'true',
          'aria-disabled': why ? 'true' : null, title: why && !peekable ? why : null, 'data-type': type,
          'aria-label': 'Add ' + b.title + (selId ? ' right after the selected block' : '') + (why ? '. Not possible: ' + why : ''),
          onclick: function () { addNode(type, null, state.sel && state.sel.node); },
          ondragstart: function (e) { hidePeek(); e.dataTransfer.setData('text/x-flowshelf-block', type); e.dataTransfer.effectAllowed = 'copy'; }
        }, [icon(b.icon), h('span', { class: 'bpal__name', text: b.title }), b.tested ? h('span', { class: 'bpal__tag', text: 'Tested' }) : null]);
        ul.appendChild(h('li', {}, [btn]));
      });
      els.palette.appendChild(h('div', { class: 'bpal__group' }, [h('p', { class: 'bpal__title', text: group.title }), ul]));
    });
  }

  // ---------- palette: a card with what a block does and the code it adds ----------
  // Shown on hover and on keyboard focus. Not on small or touch screens: there the settings panel shows the code.
  var PEEK_SHORT = { npmPublish: 'Builds your packages, then publishes new versions to npm.' };
  var peek = h('div', { class: 'bpeek', id: 'bpeek', role: 'tooltip', hidden: true });
  els.palette.parentNode.appendChild(peek);
  var peekTimer = 0, peekFor = null;
  var wideMq = window.matchMedia('(min-width: 700px)');
  function peekOn() { return wideMq.matches; }
  function blockLine(type) {
    var b = B.BLOCKS[type], about = b.desc || b.about || '';
    return PEEK_SHORT[type] || (about.length <= 90 ? about : firstSentence(about));
  }
  function showPeek(btn) {
    clearTimeout(peekTimer);
    var type = btn.getAttribute('data-type');
    if (!type || !B.known(type)) return;
    var b = B.BLOCKS[type], selId = state.sel && state.sel.node && node(state.sel.node) ? state.sel.node : null;
    var why = addWhy(type, selId), c = null;
    // The Start on the canvas gives the file name, so the card names the same file as the output.
    var start = state.graph.nodes.filter(function (n) { return B.BLOCKS[n.type].kind === 'start'; })[0];
    try { c = B.previewCode(type, null, start && start.props); } catch (e) { c = null; }
    peek.innerHTML = '';
    peek.appendChild(h('div', { class: 'bpeek__head' }, [icon(b.icon), h('span', { class: 'bpeek__title', text: b.title }), b.tested ? h('span', { class: 'bpal__tag', text: 'Tested' }) : null]));
    peek.appendChild(h('p', { class: 'bpeek__about', id: 'bpeek-about', text: blockLine(type) }));
    if (why) {
      // The reason without the block's own name in front: the card already shows it.
      var parts = B.reasonParts(why), text = parts.block === b.title && !parts.split ? parts.text : why;
      peek.appendChild(h('p', { class: 'bpeek__why', text: 'Cannot add: ' + text }));
    }
    if (c && c.code) {
      peek.appendChild(codeFig(c, { max: 14 }));
      if (c.note) peek.appendChild(h('p', { class: 'bpeek__note', text: c.note }));
    }
    peek.hidden = false;
    peekFor = btn;
    btn.setAttribute('aria-describedby', 'bpeek-about');
    placePeek(btn);
  }
  function hidePeek() {
    clearTimeout(peekTimer);
    if (peekFor) peekFor.removeAttribute('aria-describedby');
    peekFor = null;
    peek.hidden = true;
  }
  // Beside the palette (or under it, when the palette is a row above the canvas), where it covers the fewest blocks.
  function placePeek(btn) {
    var box = peek.parentNode.getBoundingClientRect(), pal = els.palette.getBoundingClientRect(), it = btn.getBoundingClientRect();
    var w = peek.offsetWidth, ht = peek.offsetHeight, side = pal.width < box.width / 2;
    var lefts, tops;
    if (side) {
      lefts = [pal.right - box.left + 10];
      var lo = Math.max(0, -box.top + 8), hi = Math.max(lo, Math.min(box.height, window.innerHeight - box.top - 8) - ht);
      tops = [it.top - box.top - 6, it.top - box.top + it.height / 2 - ht / 2, it.bottom - box.top - ht + 6].map(function (t) { return Math.min(hi, Math.max(lo, t)); });
    } else {
      tops = [pal.bottom - box.top + 8];
      var maxL = Math.max(0, box.width - w);
      lefts = [it.left - box.left, it.right - box.left - w].map(function (l) { return Math.min(maxL, Math.max(0, l)); });
    }
    var selEl = els.nodes.querySelector('.bnode.is-selected');
    var blocks = [].map.call(els.nodes.querySelectorAll('.bnode'), function (el) { return { r: el.getBoundingClientRect(), sel: el === selEl }; });
    // Covering the selected block costs far more than covering others. Going off screen (more than
    // the code can shrink, see below) costs the most.
    var pre0 = peek.querySelector('pre'), shrink = pre0 ? Math.max(0, pre0.offsetHeight - 48 - (peek.querySelector('.bcode__more') ? 0 : 26)) : 0;
    function pick(ls, ts, best) {
      ls.forEach(function (l) {
        ts.forEach(function (t) {
          var x0 = box.left + l, y0 = box.top + t, cover = 0;
          cover += (Math.max(0, y0 + ht - shrink - (window.innerHeight - 8)) + Math.max(0, -y0)) * w * 1e7;
          blocks.forEach(function (b) {
            var a = Math.max(0, Math.min(b.r.right, x0 + w) - Math.max(b.r.left, x0)) * Math.max(0, Math.min(b.r.bottom, y0 + ht) - Math.max(b.r.top, y0));
            cover += b.sel ? a * 1e6 : a;
          });
          if (!best || cover < best.cover) best = { l: l, t: t, cover: cover };
        });
      });
      return best;
    }
    var best = pick(lefts, tops, null);
    // Every spot next to the item covers the selected block: try spots above and below it, and to its right.
    if (best.cover >= 1e6 && selEl) {
      var sr = selEl.getBoundingClientRect(), more = [];
      if (side) {
        // Below the selected block the code may get cut to fit: the off-screen cost allows for that.
        var tops2 = [sr.bottom - box.top + 10, sr.top - box.top - ht - 10].filter(function (t) { return t >= lo; });
        for (var i = 0; i <= 6; i++) tops2.push(lo + (hi - lo) * i / 6);
        var lefts2 = lefts.concat([sr.right - box.left + 10].filter(function (l) { return l + w <= box.width; }));
        best = pick(lefts2, tops2.concat(tops), best);
      } else {
        for (var k = 0; k <= 6; k++) more.push(Math.max(0, box.width - w) * k / 6);
        best = pick(lefts.concat(more), tops.concat([sr.bottom - box.top + 10]), best);
      }
    }
    peek.style.left = best.l + 'px';
    peek.style.top = best.t + 'px';
    // Taller than the space left on screen (by more than 2px): show less code, faded at the cut.
    var over = peek.getBoundingClientRect().bottom - (window.innerHeight - 8), pre = peek.querySelector('pre');
    if (over > 2 && pre) {
      var fig = pre.parentNode, room = fig.querySelector('.bcode__more') ? 0 : 26;
      var maxH = Math.max(48, pre.offsetHeight - over - room), lh = parseFloat(getComputedStyle(pre).lineHeight) || 19;
      pre.style.maxHeight = maxH + 'px';
      pre.classList.add('is-cut');
      var note = fig.querySelector('.bcode__more') || fig.appendChild(h('p', { class: 'bcode__more' }));
      note.textContent = moreLines(Math.max(1, +fig.getAttribute('data-total') - Math.floor(maxH / lh)));
    }
    // A line wider than the card fades out at the right edge.
    if (pre && pre.scrollWidth > pre.clientWidth + 1) pre.classList.add('is-wide');
  }
  function moreLines(n) { return '+ ' + n + (n === 1 ? ' more line' : ' more lines'); }
  // A mouse only: a tap on a touch screen does not open it. After a click the card stays closed
  // until the mouse moves, so it does not cover the block just added.
  var peekMute = null;
  function hoverPeek(e) {
    var btn = e.target.closest && e.target.closest('.bpal__item');
    if (!btn || e.pointerType !== 'mouse' || !peekOn() || btn === peekFor || drag || peekMute) return;
    clearTimeout(peekTimer);
    peekTimer = setTimeout(function () { if (btn.isConnected) showPeek(btn); }, peekFor ? 0 : 150);
  }
  els.palette.addEventListener('pointerover', hoverPeek);
  els.palette.addEventListener('pointermove', function (e) {
    if (!peekMute || Math.abs(e.clientX - peekMute.x) + Math.abs(e.clientY - peekMute.y) < 6) return;
    peekMute = null;
    hoverPeek(e);
  });
  els.palette.addEventListener('pointerout', function (e) {
    var btn = e.target.closest('.bpal__item');
    if (!btn || (e.relatedTarget && btn.contains(e.relatedTarget))) return;
    clearTimeout(peekTimer);
    // Keyboard focus keeps its card.
    if (btn === peekFor && btn !== document.activeElement) hidePeek();
  });
  els.palette.addEventListener('focusin', function (e) {
    var btn = e.target.closest('.bpal__item');
    if (btn && peekOn() && btn.matches(':focus-visible')) showPeek(btn);
  });
  els.palette.addEventListener('focusout', function (e) {
    if (peekFor && e.target === peekFor) hidePeek();
  });
  els.palette.addEventListener('click', function (e) { peekMute = { x: e.clientX, y: e.clientY }; hidePeek(); });
  window.addEventListener('resize', hidePeek);

  // ---------- canvas: nodes ----------
  function renderNodes() {
    els.nodes.innerHTML = '';
    state.graph.nodes.forEach(function (n) {
      var b = B.BLOCKS[n.type], p = B.props(n), job = result && result.jobOf[n.id];
      var sel = state.sel && state.sel.node === n.id;
      var bad = result && result.problems.some(function (x) { return x.node === n.id && x.level !== 'info'; });
      var ty = result && result.types && result.types[n.id];
      var x = ty || B.io(n), missing = ty ? ty.missing : [];
      var el = h('div', {
        class: 'bnode bnode--' + b.kind + (sel ? ' is-selected' : '') + (bad ? ' has-problem' : '') + (job || b.kind === 'start' ? '' : ' is-loose'),
        'data-id': n.id, tabindex: '0', role: 'button', 'aria-pressed': sel ? 'true' : 'false',
        'aria-label': b.title + '. ' + b.summary(p) + (b.kind === 'start' ? '' : job ? '. Job: ' + job.label : '. Not joined to Start') +
          (b.kind === 'start' ? '' : '. Needs ' + (x.needs.join(', ') || 'nothing') + (missing.length ? ', missing ' + missing.join(', ') : '') + '; gives ' + (x.gives.join(', ') || 'nothing')) +
          '. Arrow keys move it, Delete removes it.',
        style: 'left:' + n.x + 'px;top:' + n.y + 'px;' + (job ? '--job:var(--job-' + (job.n % 6) + ')' : '')
      }, [
        b.kind === 'start' ? null : h('span', { class: 'bport bport--in' + (missing.length ? ' is-missing' : ''), 'data-port': 'in', title: x.needs.length ? 'Needs: ' + x.needs.join(', ') : 'Needs nothing' }),
        h('div', { class: 'bnode__head' }, [icon(b.icon), h('span', { class: 'bnode__title', text: b.title })]),
        h('div', { class: 'bnode__sub' }, [
          h('span', { class: 'bnode__sum', text: b.summary(p) }),
          b.kind === 'start' ? null : h('span', { class: 'bnode__job', text: job ? job.label : 'Not joined' })
        ]),
        b.kind === 'start' ? h('div', { class: 'bnode__io' }, [h('span', { class: 'bnode__iolbl', text: 'starts the run' })]) : ioRow(x, missing),
        h('span', { class: 'bport bport--out', 'data-port': 'out', title: 'Drag from here to the block that runs next' }),
        // A mouse and touch shortcut. By keyboard: Delete, or Remove block in the panel.
        h('button', { class: 'bnode__x', type: 'button', tabindex: '-1', 'aria-hidden': 'true', title: 'Remove ' + b.title,
          onclick: function (ev) { ev.stopPropagation(); removeNode(n.id); els.canvas.focus({ preventScroll: true }); } }, [icon('close')])
      ]);
      if (state.pending === n.id) el.classList.add('is-linking');
      els.nodes.appendChild(el);
    });
    fitChips();
    // Still in click-a-dot mode: mark the blocks it can join again.
    if (state.pending) { if (node(state.pending)) markTargets(state.pending); else state.pending = null; }
  }
  // When the needs do not fit in a block, the last ones fold into one "+2" chip (a missing need is kept
  // longest). Sizes here are before zoom, so this holds at every zoom level. With a large minimum font
  // size set in the browser, more steps follow: see fitBlock.
  function fitChips() {
    els.nodes.querySelectorAll('.bnode__io').forEach(function (row) {
      foldNeeds(row);
      fitBlock(row);
    });
  }
  function foldNeeds(row) {
    if (row.scrollWidth <= row.clientWidth) return;
    var needs = [].slice.call(row.querySelectorAll('.btype:not(.btype--out)'));
    var miss = function (c) { return c.classList.contains('is-missing'); };
    var order = needs.filter(function (c) { return !miss(c); }).reverse().concat(needs.filter(miss).reverse());
    var arrow = row.querySelector('.bnode__arrow');
    if (!order.length || !arrow) return;
    var more = h('span', { class: 'btype btype--more' }), folded = [];
    row.insertBefore(more, arrow);
    for (var i = 0; i < order.length && row.scrollWidth > row.clientWidth; i++) {
      folded.unshift(order[i].textContent);
      order[i].remove();
      more.textContent = '+' + folded.length;
      more.title = 'Also needs: ' + folded.join(', ');
      if (order.slice(0, i + 1).some(miss)) more.classList.add('is-missing');
    }
  }
  // Still too wide: "needs nothing" and "nothing" become a dash, then the last chip gets cut
  // with "…". Too tall: the gaps get smaller, so the text stays clear of the bottom dot.
  function fitBlock(row) {
    if (row.scrollWidth > row.clientWidth) {
      row.querySelectorAll('.bnode__iolbl').forEach(function (l) { l.title = l.textContent; l.textContent = '–'; });
    }
    if (row.scrollWidth > row.clientWidth) row.classList.add('is-squeezed');
    var el = row.closest('.bnode'), port = el && el.querySelector('.bport--out');
    if (port && row.offsetTop + row.offsetHeight > port.offsetTop + port.offsetHeight / 2) el.classList.add('is-tight');
  }
  // needs → gives, as small type chips. A missing need is marked.
  function ioRow(x, missing) {
    var kids = [];
    if (x.needs.length) x.needs.forEach(function (t) { kids.push(h('span', { class: 'btype' + (missing.indexOf(t) >= 0 ? ' is-missing' : ''), text: B.TYPES[t].label })); });
    else kids.push(h('span', { class: 'bnode__iolbl', text: 'needs nothing' }));
    kids.push(h('span', { class: 'bnode__arrow', 'aria-hidden': 'true', text: '→' }));
    x.gives.forEach(function (t) { kids.push(h('span', { class: 'btype btype--out', text: B.TYPES[t].label })); });
    if (!x.gives.length) kids.push(h('span', { class: 'bnode__iolbl', text: 'nothing' }));
    return h('div', { class: 'bnode__io' }, kids);
  }
  function focusNode(id) {
    var el = els.nodes.querySelector('[data-id="' + id + '"]');
    if (el) el.focus({ preventScroll: true });
  }

  // ---------- canvas: lines ----------
  // From the bottom middle of a to the top middle of b.
  function edgePath(a, b) {
    var x1 = a.x + NODE_W / 2, y1 = a.y + NODE_H, x2 = b.x + NODE_W / 2, y2 = b.y;
    var dy = Math.max(30, Math.abs(y2 - y1) / 2);
    return 'M' + x1 + ' ' + y1 + ' C' + x1 + ' ' + (y1 + dy) + ' ' + x2 + ' ' + (y2 - dy) + ' ' + x2 + ' ' + y2;
  }
  function renderEdges() {
    while (els.svg.firstChild) els.svg.removeChild(els.svg.firstChild);
    state.graph.edges.forEach(function (e) {
      var a = node(e.from), b = node(e.to);
      if (!a || !b) return;
      var d = edgePath(a, b);
      var sel = state.sel && state.sel.edge && state.sel.edge.from === e.from && state.sel.edge.to === e.to;
      var g = document.createElementNS(SVGNS, 'g');
      g.setAttribute('class', 'bedge' + (sel ? ' is-selected' : ''));
      var hit = document.createElementNS(SVGNS, 'path');
      hit.setAttribute('d', d); hit.setAttribute('class', 'bedge__hit');
      hit.addEventListener('pointerdown', function (ev) {
        ev.stopPropagation();
        endLink();
        state.sel = { edge: { from: e.from, to: e.to } };
        renderEdges(); renderNodes(); renderPanel(); renderPalette();
      });
      // Right-click (or a long press on touch) opens a small menu to remove the line.
      hit.addEventListener('contextmenu', function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        endLink();
        state.sel = { edge: { from: e.from, to: e.to } };
        renderEdges(); renderNodes(); renderPanel(); renderPalette();
        openLineMenu(e.from, e.to, ev.clientX, ev.clientY);
      });
      var tip = document.createElementNS(SVGNS, 'title');
      tip.textContent = 'Right-click to remove this line';
      hit.appendChild(tip);
      var line = document.createElementNS(SVGNS, 'path');
      line.setAttribute('d', d); line.setAttribute('class', 'bedge__line');
      g.appendChild(hit); g.appendChild(line);
      els.svg.appendChild(g);
    });
    if (drag && drag.kind === 'link' && drag.tip) {
      var a2 = node(drag.from);
      var t = document.createElementNS(SVGNS, 'path');
      t.setAttribute('class', 'bedge__temp');
      t.setAttribute('d', edgePath(a2, { x: drag.tip.x - NODE_W / 2, y: drag.tip.y }));
      els.svg.appendChild(t);
    }
  }
  function applyPan() { els.world.style.transform = 'translate(' + state.pan.x + 'px,' + state.pan.y + 'px) scale(' + state.zoom + ')'; }
  // Zoom around a point of the canvas (canvas pixels), keeping that point still.
  function setZoom(z, cx, cy) {
    z = Math.min(1.25, Math.max(0.4, z));
    var r = els.canvas.getBoundingClientRect();
    if (cx == null) { cx = r.width / 2; cy = r.height / 2; }
    state.pan.x = cx - (cx - state.pan.x) * z / state.zoom;
    state.pan.y = cy - (cy - state.pan.y) * z / state.zoom;
    state.zoom = z;
    applyPan();
  }
  // Show every block: zoom out as needed (never in past 100%), then centre.
  function fit() {
    var ns = state.graph.nodes;
    var r = els.canvas.getBoundingClientRect();
    if (!ns.length || !r.width) { state.pan = { x: 0, y: 0 }; state.zoom = 1; applyPan(); return; }
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    ns.forEach(function (n) { x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x + NODE_W); y1 = Math.max(y1, n.y + NODE_H); });
    y1 += 44; // room for the zoom buttons in the corner
    var z = Math.min(1, (r.width - 48) / (x1 - x0), (r.height - 48) / (y1 - y0));
    state.zoom = Math.max(0.4, z);
    state.pan.x = (r.width - (x1 - x0) * state.zoom) / 2 - x0 * state.zoom;
    state.pan.y = Math.max(24, (r.height - (y1 - y0) * state.zoom) / 2) - y0 * state.zoom;
    applyPan();
  }

  // ---------- canvas: pointer ----------
  var drag = null;
  function worldPoint(e) {
    var r = els.canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left - state.pan.x) / state.zoom, y: (e.clientY - r.top - state.pan.y) / state.zoom };
  }
  els.canvas.addEventListener('pointerdown', function (e) {
    if (e.button !== 0) return;
    // The remove button on a block: no drag, no selection; its click removes the block.
    if (e.target.closest('.bnode__x')) return;
    var portEl = e.target.closest('.bport');
    var nodeEl = e.target.closest('.bnode');
    if (portEl && nodeEl) {
      e.preventDefault();
      var id = nodeEl.getAttribute('data-id');
      if (portEl.getAttribute('data-port') === 'out') {
        // A second click on the waiting dot cancels.
        if (state.pending === id) { endLink(); announce('Cancelled.'); return; }
        endLink();
        drag = { kind: 'link', from: id, start: { x: e.clientX, y: e.clientY }, moved: false, tip: null };
        markTargets(id);
      } else if (state.pending) {
        var from = state.pending;
        endLink();
        if (from === id) announce('Cancelled.');
        else connect(from, id);
        return;
      } else {
        drag = { kind: 'none' };
      }
      els.canvas.setPointerCapture(e.pointerId);
      return;
    }
    if (nodeEl) {
      // No default mousedown: it would move focus to the canvas after the block re-renders.
      e.preventDefault();
      var nid = nodeEl.getAttribute('data-id');
      if (state.pending) {
        // In click-a-dot mode: a click on another block joins it; a click on the same block cancels.
        var f = state.pending;
        endLink();
        if (f === nid) announce('Cancelled.');
        else connect(f, nid);
        return;
      }
      var n = node(nid);
      drag = { kind: 'move', id: nid, start: { x: e.clientX, y: e.clientY }, orig: { x: n.x, y: n.y }, moved: false };
      if (!(state.sel && state.sel.node === nid)) { state.sel = { node: nid }; renderNodes(); renderEdges(); renderPanel(); renderPalette(); focusNode(nid); }
      els.canvas.setPointerCapture(e.pointerId);
      return;
    }
    // Empty canvas: pan, and clear the selection on a click.
    if (state.pending) { endLink(); announce('Cancelled.'); }
    drag = { kind: 'pan', start: { x: e.clientX, y: e.clientY }, orig: { x: state.pan.x, y: state.pan.y }, moved: false };
    els.canvas.setPointerCapture(e.pointerId);
  });
  els.canvas.addEventListener('pointermove', function (e) {
    if (!drag) return;
    var dx = e.clientX - (drag.start ? drag.start.x : 0), dy = e.clientY - (drag.start ? drag.start.y : 0);
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
    if (drag.kind === 'move' && drag.moved) {
      var n = node(drag.id);
      // No limit while dragging: keepInside() tidies up on drop.
      n.x = snap(drag.orig.x + dx / state.zoom); n.y = snap(drag.orig.y + dy / state.zoom);
      var el = els.nodes.querySelector('[data-id="' + drag.id + '"]');
      if (el) { el.style.left = n.x + 'px'; el.style.top = n.y + 'px'; el.classList.add('is-dragging'); }
      renderEdges();
    } else if (drag.kind === 'pan' && drag.moved) {
      state.pan.x = drag.orig.x + dx; state.pan.y = drag.orig.y + dy;
      els.canvas.classList.add('is-panning');
      applyPan();
    } else if (drag.kind === 'link') {
      drag.tip = worldPoint(e);
      renderEdges();
      els.nodes.querySelectorAll('.bport--in.is-target').forEach(function (p) { p.classList.remove('is-target'); });
      var over = document.elementFromPoint(e.clientX, e.clientY);
      var target = over && over.closest && over.closest('.bnode');
      if (target && target.classList.contains('can-drop')) {
        var inPort = target.querySelector('.bport--in');
        if (inPort) inPort.classList.add('is-target');
      }
    }
  });
  // While a line is drawn: blocks it can join light up, the rest fade.
  function markTargets(from) {
    els.nodes.querySelectorAll('.bnode').forEach(function (el) {
      var id = el.getAttribute('data-id');
      if (id === from) return;
      el.classList.add(B.canConnect(state.graph, from, id) ? 'no-drop' : 'can-drop');
    });
  }
  function unmarkTargets() {
    els.nodes.querySelectorAll('.can-drop, .no-drop').forEach(function (el) { el.classList.remove('can-drop', 'no-drop'); });
    els.nodes.querySelectorAll('.is-target').forEach(function (el) { el.classList.remove('is-target'); });
  }
  // End click-a-dot mode, whatever ended it: no block waits for a click, and no marks stay.
  function endLink() {
    state.pending = null;
    unmarkTargets();
    els.nodes.querySelectorAll('.is-linking').forEach(function (el) { el.classList.remove('is-linking'); });
  }
  // Blocks can be moved left of or above the first block. Saved places stay at 0 or more:
  // when a block went below 0, every block shifts back by the same amount and the view
  // pans the other way, so nothing moves on screen.
  function keepInside() {
    var minX = 0, minY = 0;
    state.graph.nodes.forEach(function (n) { minX = Math.min(minX, n.x); minY = Math.min(minY, n.y); });
    if (!minX && !minY) return false;
    state.graph.nodes.forEach(function (n) { n.x -= minX; n.y -= minY; });
    state.pan.x += minX * state.zoom; state.pan.y += minY * state.zoom;
    applyPan();
    return true;
  }
  function endDrag(e) {
    if (!drag) return;
    var d = drag;
    drag = null;
    unmarkTargets();
    els.canvas.classList.remove('is-panning');
    if (d.kind === 'move') {
      if (d.moved) { keepInside(); save(); renderNodes(); renderEdges(); }
      focusNode(d.id);
    } else if (d.kind === 'pan') {
      if (!d.moved && state.sel) { state.sel = null; renderNodes(); renderEdges(); renderPanel(); renderPalette(); }
    } else if (d.kind === 'link') {
      els.nodes.querySelectorAll('.bport--in.is-target').forEach(function (p) { p.classList.remove('is-target'); });
      var over = e && document.elementFromPoint(e.clientX, e.clientY);
      var target = over && over.closest && over.closest('.bnode');
      if (d.moved && target && target.getAttribute('data-id') !== d.from) {
        connect(d.from, target.getAttribute('data-id')) || renderEdges();
      } else if (!d.moved) {
        // A click on a bottom dot: the next block you click runs after this one.
        state.pending = d.from;
        renderNodes(); renderEdges(); markTargets(d.from);
        announce('Now click the block that should run after ' + title(node(d.from)) + '. Esc cancels.');
      } else {
        renderEdges();
      }
    }
  }
  els.canvas.addEventListener('pointerup', endDrag);
  els.canvas.addEventListener('pointercancel', function () { drag = null; endLink(); renderNodes(); renderEdges(); });

  // Drop from the palette.
  els.canvas.addEventListener('dragover', function (e) {
    if (Array.prototype.indexOf.call(e.dataTransfer.types, 'text/x-flowshelf-block') >= 0) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }
  });
  els.canvas.addEventListener('drop', function (e) {
    var type = e.dataTransfer.getData('text/x-flowshelf-block');
    if (!type || !B.known(type)) return;
    e.preventDefault();
    var p = worldPoint(e);
    addNode(type, { x: p.x - NODE_W / 2, y: p.y - 20 }, null);
  });

  // Keyboard on a focused block.
  els.nodes.addEventListener('focusin', function (e) {
    var el = e.target.closest('.bnode');
    if (!el) return;
    var id = el.getAttribute('data-id');
    if (!(state.sel && state.sel.node === id)) {
      state.sel = { node: id };
      el.classList.add('is-selected'); el.setAttribute('aria-pressed', 'true');
      els.nodes.querySelectorAll('.bnode.is-selected').forEach(function (o) { if (o !== el) { o.classList.remove('is-selected'); o.setAttribute('aria-pressed', 'false'); } });
      renderEdges(); renderPanel(); renderPalette();
    }
  });
  els.nodes.addEventListener('keydown', function (e) {
    var el = e.target.closest('.bnode');
    if (!el) return;
    var n = node(el.getAttribute('data-id')), step = e.shiftKey ? 48 : 16;
    var moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (moves[e.key]) {
      e.preventDefault();
      n.x += moves[e.key][0]; n.y += moves[e.key][1];
      if (keepInside()) { renderNodes(); focusNode(n.id); }
      else { el.style.left = n.x + 'px'; el.style.top = n.y + 'px'; }
      renderEdges(); save();
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      removeNode(n.id);
      els.canvas.focus({ preventScroll: true });
    }
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !peek.hidden) hidePeek();
    if (e.key === 'Escape' && state.pending) { endLink(); announce('Cancelled.'); }
    if ((e.key === 'Delete' || e.key === 'Backspace') && state.sel && state.sel.edge && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) {
      e.preventDefault();
      disconnect(state.sel.edge.from, state.sel.edge.to);
      announce('Line removed.');
    }
  });

  // ---------- settings panel ----------
  function field(n, f, p) {
    var id = 'f-' + n.id + '-' + f.key;
    function set(v) {
      n.props = n.props || {};
      n.props[f.key] = v;
      // A text field keeps its caret: only the parts that depend on it are rebuilt.
      // Checkboxes and lists can show or hide other fields, so the whole panel is rebuilt.
      if (f.type === 'check' || f.type === 'select') changed();
      else changed({ keepPanel: true });
    }
    var input;
    if (f.type === 'check') {
      input = h('input', { type: 'checkbox', id: id, checked: p[f.key] ? true : null, onchange: function () { set(this.checked); } });
      return h('div', { class: 'bfield bfield--check' }, [input, h('label', { for: id, text: f.label })]);
    }
    if (f.type === 'select') {
      input = h('select', { id: id, onchange: function () { set(this.value); } }, f.options.map(function (o) { return h('option', { value: o, selected: p[f.key] === o ? true : null, text: o }); }));
    } else if (f.type === 'area') {
      input = h('textarea', { id: id, rows: '3', spellcheck: 'false', oninput: function () { set(this.value); } });
      input.value = p[f.key];
    } else {
      input = h('input', { type: 'text', id: id, spellcheck: 'false', autocomplete: 'off', oninput: function () { set(this.value); } });
      input.value = p[f.key];
    }
    if (f.help) input.setAttribute('aria-describedby', id + '-help');
    return h('div', { class: 'bfield' }, [h('label', { for: id, text: f.label }), input, f.help ? h('p', { class: 'bfield__help', id: id + '-help', text: f.help }) : null]);
  }
  function renderPanel() {
    var panel = els.panel;
    // Keep keyboard focus on the same control when the panel is rebuilt (ids stay the same).
    var active = document.activeElement, keep = active && panel.contains(active) && active.id;
    buildPanel(panel);
    if (keep) {
      var again = document.getElementById(keep);
      if (again) again.focus({ preventScroll: true });
      else els.canvas.focus({ preventScroll: true });
    }
  }
  function buildPanel(panel) {
    panel.innerHTML = '';
    var s = state.sel;
    if (s && s.edge) {
      var a = node(s.edge.from), b = node(s.edge.to);
      if (!a || !b) { state.sel = null; return buildPanel(panel); }
      panel.appendChild(h('p', { class: 'bpanel__eyebrow', text: 'Line' }));
      panel.appendChild(h('h2', { class: 'bpanel__title', text: title(b) + ' runs after ' + title(a) }));
      panel.appendChild(h('button', { class: 'bbtn bbtn--danger', type: 'button', text: 'Remove this line', onclick: function () { disconnect(a.id, b.id); els.canvas.focus({ preventScroll: true }); announce('Line removed.'); } }));
      return;
    }
    var n = s && s.node && node(s.node);
    if (!n) {
      panel.appendChild(h('p', { class: 'bpanel__eyebrow', text: 'How it works' }));
      panel.appendChild(h('ol', { class: 'bpanel__steps' }, [
        h('li', { text: 'Click a block to select it. Its settings show here.' }),
        h('li', { text: 'With a block selected, click a block in the list: it goes in right after the selected one. Blocks that cannot go there are crossed out; hover one to see why.' }),
        h('li', { text: 'To join two blocks, drag from the bottom dot of one to the other. A click on a bottom dot, then a click on a block, works too.' }),
        h('li', { text: 'To remove a block, hover it and click the ×. To remove a line, right-click it, or click it and press Delete.' }),
        h('li', { text: 'Blocks in one chain become one job, top to bottom. Where lines split or meet, a new job starts. The colour shows the job.' }),
        h('li', { text: 'Each block shows what it needs and what it gives. A line only joins when everything a block needs comes from blocks above it in the same job. A new job starts on a fresh machine, so only results like tested carry over.' })
      ]));
      return;
    }
    var b = B.BLOCKS[n.type], p = B.props(n);
    panel.appendChild(h('p', { class: 'bpanel__eyebrow', text: b.kind === 'start' ? 'Start' : b.kind === 'jobs' ? 'Big block' : 'Small block' }));
    panel.appendChild(h('h2', { class: 'bpanel__title' }, [b.title, b.tested ? h('span', { class: 'bpal__tag', text: 'Tested' }) : null]));
    panel.appendChild(h('p', { class: 'bpanel__about', text: b.about }));
    if (b.guide) {
      panel.appendChild(h('p', { class: 'bpanel__about' }, ['One-time setup on npmjs.com and GitHub: ', h('a', { href: b.guide + '#token', text: 'steps in the npm guide' }), '.']));
    }

    var form = h('div', { class: 'bpanel__fields' });
    if (result && result.heads && result.heads[n.id]) {
      form.appendChild(field(n, { key: 'jobName', label: 'Job name', type: 'text', def: '', help: 'This block starts a job. Empty picks a name for you.' }, { jobName: p.jobName || '' }));
    }
    if (n.type === 'useAction') actFields(n, p).forEach(function (el) { form.appendChild(el); });
    else b.fields.forEach(function (f) {
      if (f.when && !p[f.when]) return;
      if (f.whenAny && !f.whenAny.some(function (k) { return p[k]; })) return;
      form.appendChild(field(n, f, p));
    });
    if (form.childNodes.length) panel.appendChild(form);
    panel.appendChild(codeBox(n));

    if (b.kind !== 'start') {
      panel.appendChild(ioBox(n));
      var after = afterBox(n);
      if (after) panel.appendChild(after);
    }
    panel.appendChild(h('button', { class: 'bbtn bbtn--danger', type: 'button', text: 'Remove block', onclick: function () { removeNode(n.id); els.canvas.focus({ preventScroll: true }); } }));
  }

  // What block n needs and gives.
  function ioBox(n) {
    if (n.type === 'useAction') return actIoBox(n);
    var ty = (result && result.types && result.types[n.id]) || B.io(n), miss = ty.missing || [];
    var typeItem = function (t, isOut) {
      var T = B.TYPES[t], gone = !isOut && miss.indexOf(t) >= 0;
      return h('li', { class: gone ? 'is-missing' : '' }, [
        h('span', { class: 'btype' + (isOut ? ' btype--out' : '') + (gone ? ' is-missing' : ''), text: T.label }),
        ' ' + T.long + (gone ? ': missing. Add ' + T.from + ' above it.' : isOut ? '' : ' (from ' + T.from + ')') + (T.gate ? ' · carries over to later jobs' : '')
      ]);
    };
    return h('div', { class: 'bpanel__io' }, [
      h('p', { class: 'bpanel__iohead', text: 'Needs' }),
      ty.needs.length ? h('ul', {}, ty.needs.map(function (t) { return typeItem(t, false); })) : h('p', { class: 'bpanel__about', text: 'Nothing: it can go anywhere after Start.' }),
      h('p', { class: 'bpanel__iohead', text: 'Gives' }),
      ty.gives.length ? h('ul', {}, ty.gives.map(function (t) { return typeItem(t, true); })) : h('p', { class: 'bpanel__about', text: 'Nothing for the blocks below.' })
    ]);
  }
  // The "Runs after" checkboxes for block n, with the reason under each one that cannot be ticked.
  function afterBox(n) {
    var others = state.graph.nodes.filter(function (o) { return o.id !== n.id; });
    if (!others.length) return null;
    var box = h('fieldset', { class: 'bpanel__after' }, [h('legend', { text: 'Runs after' })]);
    others.forEach(function (o) {
      var on = state.graph.edges.some(function (e) { return e.from === o.id && e.to === n.id; });
      var why = on ? '' : B.canConnect(state.graph, o.id, n.id);
      var cid = 'after-' + n.id + '-' + o.id;
      box.appendChild(h('div', { class: 'bfield bfield--check' + (why ? ' is-off' : '') }, [
        h('input', { type: 'checkbox', id: cid, checked: on ? true : null, disabled: why ? true : null, onchange: function () { if (this.checked) connect(o.id, n.id); else disconnect(o.id, n.id); } }),
        h('label', { for: cid, title: why || null }, [afterLabel(o, others), why ? h('span', { class: 'bfield__why', text: shortWhy(why, n) }) : null])
      ]));
    });
    return box;
  }
  // The code block n adds to the file, as it is in the output below.
  function codeBox(n) {
    var c = null;
    try { c = B.blockCode(state.graph, n.id, result); } catch (e) { c = null; }
    var box = h('div', { class: 'bpanel__code' }, [h('p', { class: 'bpanel__iohead', text: 'Code' })]);
    if (!c || !c.code) {
      box.appendChild(h('p', { class: 'bpanel__about', text: 'Join this block to Start to see its code.' }));
      return box;
    }
    box.appendChild(codeFig(c, { label: 'Code of ' + title(n) }));
    if (c.note) box.appendChild(h('p', { class: 'bfield__help', text: c.note }));
    return box;
  }
  // A small code view: the file name, then the code with colours. max cuts it to that many lines.
  function codeFig(c, opts) {
    var lines = highlight(c.code.replace(/\n+$/, ''), c.lang), more = 0, total = lines.length;
    if (opts.max && lines.length > opts.max + 1) { more = lines.length - opts.max; lines = lines.slice(0, opts.max); }
    var codeEl = h('code');
    codeEl.innerHTML = lines.map(function (l) { return '<span class="ln">' + l + '</span>'; }).join('\n');
    return h('figure', { class: 'code bcode', 'data-lang': c.lang, 'data-total': total }, [
      h('figcaption', { class: 'code__bar' }, [h('span', { class: 'code__file', text: c.file })]),
      h('pre', { tabindex: opts.max ? null : '0', 'aria-label': opts.label || null }, [codeEl]),
      more ? h('p', { class: 'bcode__more', text: moreLines(more) }) : null
    ]);
  }
  // ---------- Use an action ----------
  // Type owner/repo@version and click Load: the builder asks GitHub for the commit of that
  // version, reads the action's action.yml at that commit, and shows its inputs as fields.
  // Text from GitHub is never read as HTML: it only goes in with textContent.
  var ACT_NEEDS = ['code', 'node', 'python', 'java', 'go', 'deps'], ACT_GIVES = ACT_NEEDS.concat(['tested']);
  var ACT_NET = 'Could not reach GitHub. Check your connection.';
  var HEX40 = /^[0-9a-f]{40}$/i;
  // What the panel shows for each block, not saved: typed text not loaded yet, loading, the last error.
  var actUi = {};
  function aui(id) { return actUi[id] || (actUi[id] = { draft: null, busy: false, error: '', token: 0, rows: null, open: {} }); }
  function rawProps(n) {
    if (!n.props || typeof n.props !== 'object' || Array.isArray(n.props)) n.props = {};
    return n.props;
  }
  function plainObj(x) { return x && typeof x === 'object' && !Array.isArray(x) ? x : null; }
  // The settings of block n, with every part there (the builder's own props() may not have them all).
  function actProps(n) {
    var p = B.props(n) || {}, raw = rawProps(n);
    var meta = plainObj(p.meta) || plainObj(raw.meta);
    return {
      action: typeof p.action === 'string' ? p.action : '', ref: typeof p.ref === 'string' ? p.ref : '',
      sha: typeof p.sha === 'string' ? p.sha : '', meta: meta,
      inputs: meta && plainObj(meta.inputs) || {}, outputs: meta && plainObj(meta.outputs) || {},
      with: plainObj(p.with) || plainObj(raw.with) || {},
      stepId: typeof p.stepId === 'string' ? p.stepId : '', stepName: typeof p.stepName === 'string' ? p.stepName : '',
      needs: Array.isArray(p.needs) ? p.needs : [], gives: Array.isArray(p.gives) ? p.gives : []
    };
  }
  function actText(p) { return p.action ? p.action + (p.ref ? '@' + p.ref : '') : ''; }
  function str(v) { return v == null ? '' : String(v); }
  function fid(n, part) { return 'f-' + n.id + '-' + part; }
  // Only the panel of block n is changed, and only when it shows block n.
  function shows(n) { return state.sel && state.sel.node === n.id && els.panel.querySelector('[data-act="' + n.id + '"]'); }

  // Put the action from the parsed text r into the settings. A different action drops the inputs
  // it read (they belong to the old one); values typed for inputs always stay.
  function actCommit(n, r) {
    var raw = rawProps(n), was = actProps(n);
    if (!r) {
      if (!was.action && !was.ref) return false;
      raw.action = ''; raw.ref = ''; raw.sha = ''; raw.meta = null;
      return true;
    }
    if (was.action === r.action && was.ref === r.ref) return false;
    if (was.action !== r.action) raw.meta = null;
    raw.action = r.action; raw.ref = r.ref;
    raw.sha = HEX40.test(r.ref) ? r.ref.toLowerCase() : '';
    return true;
  }
  // The text in the Action field: the parsed action, or an error to show (empty text clears it).
  function actParse(text) {
    var M = window.FlowshelfActionMeta;
    text = str(text).trim();
    if (!text) return { clear: true };
    if (!M) return { error: 'The builder could not start this block. Reload the page.' };
    var r = M.parseActionRef(text);
    return r && r.error ? { error: r.error } : { r: r };
  }
  // The Action field lost focus after a change: keep what it says, without loading.
  function actChanged(n, input) {
    var u = aui(n.id), x = actParse(input.value);
    if (x.error) { u.error = x.error; u.bad = true; actStatus(n); return; }
    u.draft = null;
    if (actCommit(n, x.clear ? null : x.r)) { changed({ keepPanel: true }); actRefresh(n); }
  }
  function loadAction(n) {
    var u = aui(n.id), input = document.getElementById(fid(n, 'action'));
    if (u.busy) return;
    var text = input ? input.value : u.draft != null ? u.draft : actText(actProps(n));
    var x = actParse(text);
    if (x.clear) x = { error: 'Type an action first, like actions/cache@v4.' };
    if (x.error) { u.error = x.error; u.bad = true; actStatus(n); announce(x.error); return; }
    var r = x.r, M = window.FlowshelfActionMeta, token = ++u.token;
    u.draft = null; u.error = ''; u.bad = false; u.busy = true;
    if (actCommit(n, r)) { changed({ keepPanel: true }); actRefresh(n); }
    actStatus(n);
    announce('Loading ' + r.action + '…');
    var sha = HEX40.test(r.ref) ? Promise.resolve(r.ref.toLowerCase()) : ghSha(M, r);
    sha.then(function (s) {
      return ghMeta(M, r, s).then(function (meta) { return { sha: s, meta: meta }; });
    }).then(function (res) {
      if (token !== u.token) return;
      u.busy = false;
      var raw = node(n.id) && rawProps(n);
      // The block is gone, or its action changed while this loaded.
      if (!raw || raw.action !== r.action || raw.ref !== r.ref) { actStatus(n); return; }
      raw.sha = res.sha; raw.meta = res.meta;
      changed({ keepPanel: true });
      actRefresh(n); actStatus(n);
      announce('Loaded ' + (str(res.meta.name) || r.action) + '. Pinned to ' + res.sha.slice(0, 7) + '.');
    }, function (err) {
      if (token !== u.token) return;
      u.busy = false;
      u.error = err && err.gh ? err.message : ACT_NET;
      actStatus(n);
      announce(u.error);
    });
  }
  function ghErr(msg) { var e = new Error(msg); e.gh = true; return e; }
  // fetch with a time limit. A network failure or time-out becomes the "could not reach" error.
  function ghFetch(url, opts) {
    var ctl = window.AbortController ? new AbortController() : null, t = 0;
    if (ctl) { opts = Object.assign({ signal: ctl.signal }, opts); t = setTimeout(function () { ctl.abort(); }, 20000); }
    return fetch(url, opts).then(function (res) { clearTimeout(t); return res; }, function () { clearTimeout(t); throw ghErr(ACT_NET); });
  }
  function hhmm(d) { return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
  function rateErr(res) {
    var reset = +res.headers.get('x-ratelimit-reset');
    var when = reset > 0 ? 'Try again after ' + hhmm(new Date(reset * 1000)) + '.' : 'Try again later.';
    return ghErr('GitHub allows 60 lookups an hour without sign-in. ' + when);
  }
  function httpErr(res) {
    if (res.status === 429 || res.status === 403 || res.headers.get('x-ratelimit-remaining') === '0') return rateErr(res);
    if (res.status === 404 || res.status === 422) return ghErr('No such action or version.');
    return ghErr('GitHub had a problem (error ' + res.status + '). Try again.');
  }
  // The commit of a tag or branch.
  function ghSha(M, r) {
    return ghFetch(M.shaUrl(r), { headers: { Accept: 'application/vnd.github.sha' } }).then(function (res) {
      if (!res.ok) throw httpErr(res);
      return res.text().then(function (t) {
        t = t.trim();
        if (!HEX40.test(t)) throw ghErr('GitHub sent an answer the builder cannot read. Try again.');
        return t.toLowerCase();
      });
    });
  }
  // action.yml at that commit, or action.yaml when there is no action.yml.
  function ghMeta(M, r, sha) {
    var urls = M.rawUrls(r, sha);
    function next(i) {
      if (i >= urls.length) return Promise.reject(ghErr('This repo has no action.yml here.'));
      return ghFetch(urls[i]).then(function (res) {
        if (res.status === 404) return next(i + 1);
        if (!res.ok) throw httpErr(res);
        return res.text().then(function (text) {
          var m;
          try { m = M.parseActionYaml(text); } catch (e) { throw ghErr('Could not read ' + urls[i].split('/').pop() + ': ' + (e && e.message || 'it is not valid.')); }
          return JSON.parse(JSON.stringify(m || {}));
        });
      });
    }
    return next(0);
  }
  function setRaw(n, key, v, opts) {
    rawProps(n)[key] = v;
    changed({ keepPanel: true });
    if (opts && opts.body) actRefresh(n);
  }
  // Set a key on a plain object, also a name such as __proto__.
  function put(o, k, v) { Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true }); return o; }
  function setWith(n, key, v) {
    var raw = rawProps(n), old = actProps(n).with, w = {};
    Object.keys(old).forEach(function (k) { if (k !== key) put(w, k, old[k]); else if (v !== '' && v != null) put(w, k, v); });
    if (v !== '' && v != null && !Object.prototype.hasOwnProperty.call(old, key)) put(w, key, v);
    raw.with = w;
    changed({ keepPanel: true });
  }

  // The fields of a Use an action block in the settings panel.
  function actFields(n) {
    var u = aui(n.id), p = actProps(n), id = fid(n, 'action');
    var input = h('input', {
      type: 'text', id: id, spellcheck: 'false', autocomplete: 'off', placeholder: 'actions/cache@v4',
      'aria-describedby': id + '-help ' + id + '-status',
      oninput: function () { u.draft = this.value; if (u.error) { u.error = ''; u.bad = false; actStatus(n); } },
      onchange: function () { actChanged(n, this); },
      onkeydown: function (e) { if (e.key === 'Enter') { e.preventDefault(); loadAction(n); } }
    });
    input.value = u.draft != null ? u.draft : actText(p);
    var btn = h('button', { class: 'bbtn bbtn--primary bact__load', type: 'button', id: fid(n, 'load'), text: 'Load', onclick: function () { loadAction(n); } });
    var st = h('p', { class: 'bact__status', id: id + '-status' });
    var top = h('div', { class: 'bfield bact', 'data-act': n.id }, [
      h('label', { for: id, text: 'Action' }),
      h('div', { class: 'bact__row' }, [input, btn]),
      h('p', { class: 'bfield__help', id: id + '-help', text: 'owner/repo@version, from the action\u2019s page on GitHub.' }),
      st
    ]);
    showStatus(u, st, btn, input);
    return [top, actBody(n, p)];
  }
  // Loading or the last error, under the Action field. The Load button stays focusable while it loads.
  function actStatus(n) {
    if (!shows(n)) return;
    var u = aui(n.id), st = document.getElementById(fid(n, 'action') + '-status'), btn = document.getElementById(fid(n, 'load'));
    if (st && btn) showStatus(u, st, btn, document.getElementById(fid(n, 'action')));
  }
  function showStatus(u, st, btn, input) {
    st.textContent = u.busy ? 'Loading\u2026' : u.error;
    st.className = 'bact__status' + (u.busy ? ' is-busy' : u.error ? ' is-error' : '');
    st.hidden = !u.busy && !u.error;
    btn.textContent = u.busy ? 'Loading\u2026' : 'Load';
    if (u.busy) btn.setAttribute('aria-disabled', 'true'); else btn.removeAttribute('aria-disabled');
    if (input) { if (u.error && u.bad) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid'); }
  }
  // Rebuild the part under the Action field, keeping focus on the same control.
  function actRefresh(n) {
    var old = shows(n) && els.panel.querySelector('.bact__body');
    if (!old) return;
    var active = document.activeElement, keep = active && old.contains(active) && active.id;
    var body = actBody(n, actProps(n));
    old.replaceWith(body);
    if (keep) {
      var again = document.getElementById(keep);
      (again || document.getElementById(fid(n, 'action'))).focus({ preventScroll: true });
    }
  }
  function actBody(n, p) {
    var body = h('div', { class: 'bact__body' });
    var card = actCard(n, p);
    if (card) body.appendChild(card);
    body.appendChild(p.meta ? actInputs(n, p) : actHandInputs(n, p));
    body.appendChild(textField(n, 'stepName', 'Step name', p.stepName, { placeholder: str(p.meta && p.meta.name) || p.action || 'Use an action' }));
    body.appendChild(textField(n, 'stepId', 'Step id', p.stepId, { help: 'Lets later steps read this action\u2019s outputs.', onset: function () { actOutsRefresh(n); } }));
    var outs = actOuts(n, p);
    if (outs) body.appendChild(outs);
    return body;
  }
  function textField(n, key, label, value, o) {
    var id = fid(n, key);
    var input = h('input', { type: 'text', id: id, spellcheck: 'false', autocomplete: 'off', placeholder: o.placeholder || null,
      'aria-describedby': o.help ? id + '-help' : null,
      oninput: function () { setRaw(n, key, this.value); if (o.onset) o.onset(); } });
    input.value = value;
    return h('div', { class: 'bfield' }, [h('label', { for: id, text: label }), input, o.help ? h('p', { class: 'bfield__help', id: id + '-help', text: o.help }) : null]);
  }
  // Name, what it does, and the commit it is pinned to.
  function actCard(n, p) {
    if (!p.action) return null;
    var M = window.FlowshelfActionMeta, r = null;
    try { r = M && M.parseActionRef(p.action + '@' + (p.ref || p.sha || 'x')); } catch (e) { r = null; }
    var kids = [];
    if (p.meta) {
      kids.push(h('p', { class: 'bact__name', text: str(p.meta.name) || p.action }));
      if (str(p.meta.description).trim()) kids.push(clampText(n, '_desc', str(p.meta.description).trim(), 'bact__desc'));
    }
    if (HEX40.test(p.sha) && r && !r.error) {
      var path = [r.owner, r.repo, 'tree', p.sha].concat(str(r.sub).split('/').filter(Boolean)).map(encodeURIComponent).join('/');
      kids.push(h('p', { class: 'bact__pin' }, [
        icon('check'),
        h('a', { href: 'https://github.com/' + path, target: '_blank', rel: 'noopener noreferrer' }, ['Pinned to ', h('span', { class: 'bact__sha', text: p.sha.slice(0, 7) })])
      ]));
    } else {
      var off = h('p', { class: 'bact__pin is-off', text: 'Not pinned to a commit yet. Click Load.' });
      // Only this line: no box around it.
      if (!kids.length) return off;
      kids.push(off);
    }
    return h('div', { class: 'bact__card' }, kids);
  }
  // Text cut to 2 lines, with More / Less when it is longer.
  function clampText(n, key, text, cls, id) {
    var u = aui(n.id), open = !!u.open[key];
    var long = text.length > 110 || /\n/.test(text);
    var p = h('p', { class: cls + ' bact__clamp' + (long && !open ? ' is-clamped' : ''), id: id || null, text: text });
    if (!long) return p;
    var more = h('button', { class: 'bact__more', type: 'button', 'aria-expanded': open ? 'true' : 'false', text: open ? 'Less' : 'More',
      onclick: function () {
        u.open[key] = !u.open[key];
        p.classList.toggle('is-clamped', !u.open[key]);
        this.textContent = u.open[key] ? 'Less' : 'More';
        this.setAttribute('aria-expanded', u.open[key] ? 'true' : 'false');
      } });
    if (id) more.setAttribute('aria-controls', id);
    return h('div', { class: 'bact__text' }, [p, more]);
  }
  function inputDef(d) {
    d = plainObj(d) || {};
    return { description: str(d.description).trim(), required: d.required === true || d.required === 'true', def: str(d['default']), deprecated: str(d.deprecated || d.deprecationMessage).trim() };
  }
  // A value that may run over more lines gets a text area.
  function multiLine(def, value) { return /\n/.test(def.def) || /\n/.test(value) || /\b(list|lines?|multi-?line|newlines?)\b/i.test(def.description); }
  // The inputs the action has, in its own order. Deprecated ones are folded away.
  function actInputs(n, p) {
    var keys = Object.keys(p.inputs), box = h('fieldset', { class: 'bact__inputs' }, [h('legend', { text: 'Inputs' })]);
    var live = [], old = [];
    keys.forEach(function (k, i) { (inputDef(p.inputs[k]).deprecated ? old : live).push({ k: k, i: i }); });
    if (!keys.length) box.appendChild(h('p', { class: 'bfield__help', text: 'This action has no inputs.' }));
    live.forEach(function (x) { box.appendChild(actInput(n, p, x.k, x.i)); });
    if (old.length) {
      var used = old.some(function (x) { return str(p.with[x.k]) !== ''; });
      box.appendChild(h('details', { class: 'bact__dep', open: used || aui(n.id).open._dep ? true : null,
        ontoggle: function () { aui(n.id).open._dep = this.open; } }, [h('summary', { text: 'Deprecated inputs (' + old.length + ')' })].concat(old.map(function (x) { return actInput(n, p, x.k, x.i); }))));
    }
    // Values for names the action does not have (typed by hand, or from another version): kept, with a way to remove them.
    var extra = Object.keys(p.with).filter(function (k) { return !Object.prototype.hasOwnProperty.call(p.inputs, k); });
    extra.forEach(function (k, i) {
      var id = fid(n, 'x-' + i), v = str(p.with[k]);
      var ctl = /\n/.test(v) ? h('textarea', { id: id, rows: '3', spellcheck: 'false' }) : h('input', { type: 'text', id: id, spellcheck: 'false', autocomplete: 'off' });
      ctl.value = v;
      ctl.setAttribute('aria-describedby', id + '-help');
      ctl.addEventListener('input', function () { setWith(n, k, this.value); });
      box.appendChild(h('div', { class: 'bfield bact__extra' }, [
        h('div', { class: 'bact__lblrow' }, [
          h('label', { for: id, text: k }),
          h('button', { class: 'bact__rm', type: 'button', id: id + '-rm', text: 'Remove', 'aria-label': 'Remove ' + k,
            onclick: function () { setWith(n, k, ''); actRefresh(n); var f = els.panel.querySelector('.bact__inputs input, .bact__inputs textarea, .bact__inputs summary'); if (f) f.focus({ preventScroll: true }); } })
        ]),
        ctl,
        h('p', { class: 'bfield__help is-warn', id: id + '-help', text: 'This action has no input with this name.' })
      ]));
    });
    return box;
  }
  function actInput(n, p, k, i) {
    var d = inputDef(p.inputs[k]), id = fid(n, 'in-' + i), v = str(p.with[k]), multi = multiLine(d, v);
    var ctl = multi ? h('textarea', { id: id, rows: String(Math.min(6, Math.max(2, v.split('\n').length, d.def.split('\n').length))), spellcheck: 'false' })
      : h('input', { type: 'text', id: id, spellcheck: 'false', autocomplete: 'off' });
    ctl.value = v;
    if (d.def) ctl.placeholder = multi ? d.def : d.def.split('\n')[0];
    if (d.required) ctl.setAttribute('aria-required', 'true');
    ctl.addEventListener('input', function () { setWith(n, k, this.value); });
    var helps = [], kids = [];
    if (d.deprecated) { kids.push(clampText(n, 'dep:' + k, d.deprecated, 'bfield__help is-warn', id + '-dep')); helps.push(id + '-dep'); }
    if (d.description) { kids.push(clampText(n, 'in:' + k, d.description, 'bfield__help', id + '-help')); helps.push(id + '-help'); }
    if (helps.length) ctl.setAttribute('aria-describedby', helps.join(' '));
    return h('div', { class: 'bfield' }, [
      h('label', { for: id }, [h('span', { class: 'bact__key', text: k }), d.required ? h('span', { class: 'bact__req', text: 'required' }) : null]),
      ctl
    ].concat(kids));
  }
  // Not loaded (or offline): name and value rows, typed by hand.
  function actHandInputs(n, p) {
    var u = aui(n.id), w = p.with;
    var same = u.rows && JSON.stringify(rowsObj(u.rows)) === JSON.stringify(w);
    if (!same) u.rows = Object.keys(w).map(function (k) { return { k: k, v: str(w[k]) }; });
    var box = h('fieldset', { class: 'bact__inputs bact__hand' }, [
      h('legend', { text: 'Inputs' }),
      h('p', { class: 'bfield__help', text: p.action ? 'Load the action to see its inputs, or add them here.' : 'Load an action to see its inputs, or add them here.' })
    ]);
    function save2() { rawProps(n).with = rowsObj(u.rows); changed({ keepPanel: true }); }
    u.rows.forEach(function (row, i) {
      var kid = fid(n, 'hk-' + i), vid = fid(n, 'hv-' + i);
      var key = h('input', { type: 'text', id: kid, spellcheck: 'false', autocomplete: 'off', placeholder: 'name', 'aria-label': 'Input name',
        oninput: function () { row.k = this.value; save2(); } });
      key.value = row.k;
      var multi = /\n/.test(row.v);
      var val = multi ? h('textarea', { id: vid, rows: '3', spellcheck: 'false' }) : h('input', { type: 'text', id: vid, spellcheck: 'false', autocomplete: 'off', placeholder: 'value' });
      val.setAttribute('aria-label', 'Value' + (row.k ? ' of ' + row.k : ''));
      val.value = row.v;
      val.addEventListener('input', function () { row.v = this.value; save2(); });
      box.appendChild(h('div', { class: 'bact__kv' }, [key, val,
        h('button', { class: 'bact__x', type: 'button', id: fid(n, 'hx-' + i), 'aria-label': 'Remove input' + (row.k ? ' ' + row.k : ''), title: 'Remove',
          onclick: function () {
            u.rows.splice(i, 1); save2(); actRefresh(n);
            var to = document.getElementById(fid(n, 'hk-' + Math.min(i, u.rows.length - 1))) || document.getElementById(fid(n, 'hadd'));
            if (to) to.focus({ preventScroll: true });
          } }, [icon('close')])
      ]));
    });
    box.appendChild(h('button', { class: 'bbtn bact__add', type: 'button', id: fid(n, 'hadd'), text: 'Add input',
      onclick: function () {
        u.rows.push({ k: '', v: '' }); actRefresh(n);
        var f = document.getElementById(fid(n, 'hk-' + (u.rows.length - 1)));
        if (f) f.focus({ preventScroll: true });
      } }));
    return box;
  }
  // Rows with a name, as { name: value }. A later row with the same name wins.
  function rowsObj(rows) {
    var o = {};
    rows.forEach(function (r) { var k = str(r.k).trim(); if (k) put(o, k, r.v); });
    return o;
  }
  // The action's outputs, and how a later step reads each one.
  function actOuts(n, p) {
    var names = Object.keys(p.outputs);
    if (!names.length) return null;
    var id = p.stepId.trim(), ok = /^[A-Za-z_][A-Za-z0-9_-]*$/.test(id);
    var box = h('div', { class: 'bact__outs' }, [h('p', { class: 'bpanel__iohead', text: 'Outputs' })]);
    if (!ok) box.appendChild(h('p', { class: 'bfield__help', text: id ? 'Fix the step id to read the outputs.' : 'Add a step id to read these in later steps.' }));
    var ul = h('ul', {});
    names.forEach(function (k, i) {
      var d = plainObj(p.outputs[k]) || {}, kids = [h('span', { class: 'bact__key', text: k })];
      if (str(d.description).trim()) kids.push(clampText(n, 'out:' + k, str(d.description).trim(), 'bfield__help'));
      if (ok) {
        var expr = '${{ steps.' + id + '.outputs.' + k + ' }}';
        kids.push(h('div', { class: 'bact__expr' }, [
          h('code', { text: expr }),
          h('button', { class: 'bact__copy', type: 'button', id: fid(n, 'cp-' + i), 'aria-label': 'Copy how to read ' + k, title: 'Copy',
            onclick: function () { copyText(expr, this); } }, [icon('copy'), h('span', { class: 'bact__copylbl', text: 'Copy' })])
        ]));
      }
      ul.appendChild(h('li', {}, kids));
    });
    box.appendChild(ul);
    return box;
  }
  function actOutsRefresh(n) {
    var old = shows(n) && els.panel.querySelector('.bact__outs'), body = els.panel.querySelector('.bact__body');
    if (!body) return;
    var outs = actOuts(n, actProps(n));
    if (old && outs) old.replaceWith(outs); else if (old) old.remove(); else if (outs) body.appendChild(outs);
  }
  function copyText(text, btn) {
    var done = function () {
      var label = btn.querySelector('.bact__copylbl');
      if (label) { label.textContent = 'Copied'; setTimeout(function () { label.textContent = 'Copy'; }, 1500); }
      announce('Copied.');
    };
    var fallback = function () {
      var ta = h('textarea', { class: 'visually-hidden' });
      ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); done(); } catch (e) { announce('Could not copy.'); }
      ta.remove(); btn.focus({ preventScroll: true });
    };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback);
    else fallback();
  }
  // Needs and Gives as tick boxes: the builder cannot see inside an action.
  function actIoBox(n) {
    var p = actProps(n), ty = (result && result.types && result.types[n.id]) || {}, miss = ty.missing || [];
    function group(kind, list, on) {
      var fs = h('fieldset', { class: 'bact__ticks' }, [h('legend', { class: 'bpanel__iohead', text: kind === 'needs' ? 'Needs' : 'Gives' })]);
      list.forEach(function (t) {
        var T = B.TYPES[t], cid = fid(n, kind + '-' + t), gone = kind === 'needs' && on.indexOf(t) >= 0 && miss.indexOf(t) >= 0;
        if (!T) return;
        fs.appendChild(h('div', { class: 'bfield bfield--check' + (gone ? ' is-missing' : '') }, [
          h('input', { type: 'checkbox', id: cid, checked: on.indexOf(t) >= 0 ? true : null,
            onchange: function () {
              var cur = actProps(n)[kind].filter(function (x) { return x !== t; });
              if (this.checked) cur.push(t);
              rawProps(n)[kind] = list.filter(function (x) { return cur.indexOf(x) >= 0; });
              changed({ keepPanel: true });
            } }),
          h('label', { for: cid }, [
            h('span', { class: 'btype' + (kind === 'gives' ? ' btype--out' : '') + (gone ? ' is-missing' : ''), text: T.label }),
            ' ' + T.long + (gone ? ': missing. Add ' + T.from + ' above it.' : '')
          ])
        ]));
      });
      return fs;
    }
    return h('div', { class: 'bpanel__io bact__io' }, [
      h('p', { class: 'bfield__help', text: 'The builder cannot see inside the action. Tick what it needs and gives.' }),
      group('needs', ACT_NEEDS, p.needs),
      group('gives', ACT_GIVES, p.gives)
    ]);
  }

  // After a change that keeps the panel (typing in a text field): rebuild the parts that can go stale.
  function refreshPanel() {
    var n = state.sel && state.sel.node && node(state.sel.node);
    if (!n) return;
    var panel = els.panel, oldCode = panel.querySelector('.bpanel__code');
    if (oldCode) {
      var pre = oldCode.querySelector('pre'), top = pre ? pre.scrollTop : 0, lft = pre ? pre.scrollLeft : 0, box = codeBox(n);
      oldCode.replaceWith(box);
      pre = box.querySelector('pre');
      if (pre) { pre.scrollTop = top; pre.scrollLeft = lft; }
    }
    if (B.BLOCKS[n.type].kind === 'start') return;
    var oldIo = panel.querySelector('.bpanel__io'), oldAfter = panel.querySelector('.bpanel__after');
    if (!oldIo) return;
    var active = document.activeElement;
    var keep = active && ((oldAfter && oldAfter.contains(active)) || oldIo.contains(active)) && active.id;
    oldIo.replaceWith(ioBox(n));
    if (oldAfter) {
      var after = afterBox(n);
      if (after) oldAfter.replaceWith(after); else oldAfter.remove();
    }
    if (keep && document.getElementById(keep)) document.getElementById(keep).focus({ preventScroll: true });
  }

  function firstSentence(text) {
    var m = /^(.*?[.:])(\s|$)/.exec(text);
    return (m ? m[1] : text).replace(/:$/, '.').trim();
  }
  // A short note under a disabled checkbox of block n (the full reason is its tooltip):
  // the first sentence, without the block name in front when the reason is about n itself.
  function shortWhy(why, n) {
    var own = n ? title(n) : '', parts = B.reasonParts(why), who = parts.block, text = parts.text;
    if (parts.split) return 'Would split a job.';
    var short = firstSentence(text);
    if (!short || short === '.') return why;
    // The reason is about another block (one further down): keep its name.
    return who && who !== own ? who + ': ' + short : short;
  }
  // A block's name in the Runs after list. Blocks with the same title get their job or summary.
  function afterLabel(o, all) {
    var same = all.filter(function (x) { return title(x) === title(o); }).length > 1;
    if (!same) return title(o);
    var job = result && result.jobOf[o.id];
    return title(o) + ' (' + (job ? job.label + ', ' : '') + B.BLOCKS[o.type].summary(B.props(o)) + ')';
  }

  // ---------- problems ----------
  var lastErrors = null, errTimer = 0;
  function renderProblems() {
    var list = result.problems;
    els.problems.innerHTML = '';
    var errors = list.filter(function (p) { return p.level === 'error'; }).length;
    // Read out only a change in the error count, not every rebuild of the list.
    if (lastErrors != null && errors !== lastErrors) {
      clearTimeout(errTimer);
      errTimer = setTimeout(function () { announce(errors ? errors + (errors > 1 ? ' things' : ' thing') + ' to fix in the file.' : 'The file is valid now.'); }, 600);
    }
    lastErrors = errors;
    var warns = list.filter(function (p) { return p.level === 'warn'; }).length;
    els.problems.appendChild(h('p', {
      class: 'bprob__head ' + (errors ? 'is-error' : warns ? 'is-warn' : 'is-ok'),
      text: errors ? errors + (errors > 1 ? ' things to fix' : ' thing to fix') + ' before this file works'
        : warns ? 'The file is valid, but ' + warns + (warns > 1 ? ' things look' : ' thing looks') + ' wrong'
        : 'The file is ready to copy'
    }));
    if (!list.length) return;
    var ul = h('ul', { class: 'bprob__list' });
    list.forEach(function (p) {
      var label = { error: 'Fix', warn: 'Check', info: 'Note' }[p.level];
      var text = (p.node && node(p.node) ? title(node(p.node)) + ': ' : '') + p.text;
      var item = p.node && node(p.node)
        ? h('button', { type: 'button', class: 'bprob__item', onclick: function () { state.sel = { node: p.node }; renderNodes(); renderEdges(); renderPanel(); renderPalette(); focusNode(p.node); } }, [h('span', { class: 'bprob__lvl bprob__lvl--' + p.level, text: label }), text])
        : h('div', { class: 'bprob__item' }, [h('span', { class: 'bprob__lvl bprob__lvl--' + p.level, text: label }), text]);
      ul.appendChild(h('li', {}, [item]));
    });
    els.problems.appendChild(ul);
  }

  // ---------- output ----------
  var hl = window.flowshelfCode || {};
  // Code lines as HTML with colours: YAML and JavaScript; other text is only escaped.
  function highlight(text, lang) {
    var fn = lang === 'yaml' ? hl.yaml : lang === 'js' ? hl.js : null;
    return fn ? fn(text) : text.split('\n').map(function (l) { return l.replace(/&/g, '&amp;').replace(/</g, '&lt;'); });
  }
  function renderOutput() {
    var files = result.files;
    if (state.file >= files.length) state.file = 0;
    els.tabs.innerHTML = '';
    files.forEach(function (f, i) {
      var t = h('button', {
        class: 'filetabs__tab', type: 'button', role: 'tab', 'aria-selected': i === state.file ? 'true' : 'false',
        tabindex: i === state.file ? '0' : '-1', text: f.path.split('/').pop(),
        onclick: function () { state.file = i; renderOutput(); },
        onkeydown: function (e) {
          var k = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
          if (!k) return;
          e.preventDefault();
          state.file = (state.file + k + files.length) % files.length;
          renderOutput();
          els.tabs.querySelectorAll('[role="tab"]')[state.file].focus();
        }
      });
      els.tabs.appendChild(t);
    });
    var f = files[state.file];
    if (!f) {
      fileLabel.textContent = 'No file yet';
      code.textContent = '';
      els.fig._source = '';
      return;
    }
    fileLabel.textContent = f.path;
    els.fig.setAttribute('data-lang', f.lang);
    els.fig._source = f.text.replace(/\n$/, '');
    var lines = highlight(els.fig._source, f.lang);
    code.innerHTML = lines.map(function (l) { return '<span class="ln">' + l + '</span>'; }).join('\n');
  }
  downloadBtn.addEventListener('click', function () {
    var f = result.files[state.file];
    if (!f) return;
    var url = URL.createObjectURL(new Blob([f.text], { type: 'text/plain' }));
    var a = h('a', { href: url, download: f.path.split('/').pop() });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  });

  // ---------- toolbar ----------
  Object.keys(B.TEMPLATES).forEach(function (k) {
    els.template.appendChild(h('option', { value: k, text: B.TEMPLATES[k].title }));
  });
  var tplDesc = root.querySelector('[data-template-desc]'), ask = root.querySelector('[data-ask]');
  var askText = ask.querySelector('[data-ask-text]'), askOk = ask.querySelector('[data-ask-ok]'), asking = null;
  var loadBtn = root.querySelector('[data-load]'), clearBtn = root.querySelector('[data-clear]');
  // One line under the list: what the chosen flow makes.
  function showTplDesc() {
    var t = B.TEMPLATES[els.template.value];
    tplDesc.textContent = t ? t.desc || '' : 'Pick one to see what it makes.';
    tplDesc.classList.toggle('is-hint', !t);
  }
  // A small question in the toolbar, in place of window.confirm. Esc or Cancel puts focus back on `back`.
  function askFirst(text, okText, onOk, back) {
    asking = { onOk: onOk, back: back };
    askText.textContent = text;
    askOk.textContent = okText;
    tplDesc.hidden = true;
    ask.hidden = false;
    askOk.focus();
    announce(text);
  }
  function closeAsk(focusBack) {
    var a = asking;
    asking = null;
    ask.hidden = true;
    tplDesc.hidden = false;
    if (focusBack && a && a.back) a.back.focus();
    return a;
  }
  askOk.addEventListener('click', function () { var a = closeAsk(false); if (a) a.onOk(); });
  ask.querySelector('[data-ask-cancel]').addEventListener('click', function () { closeAsk(true); });
  ask.addEventListener('keydown', function (e) { if (e.key === 'Escape') { e.preventDefault(); closeAsk(true); } });
  // Only a Start block on the canvas: nothing to lose.
  function onlyStart() { return !state.graph.nodes.some(function (n) { return B.BLOCKS[n.type].kind !== 'start'; }); }
  els.template.addEventListener('change', function () { if (asking) closeAsk(false); showTplDesc(); });
  showTplDesc();
  function loadTemplate(k) {
    endLink();
    els.template.value = '';
    showTplDesc();
    state.graph = B.fromTemplate(k);
    state.sel = null; state.file = 0;
    changed(); fit();
    announce('Loaded ' + B.TEMPLATES[k].title + '.');
    loadBtn.focus();
  }
  loadBtn.addEventListener('click', function () {
    var k = els.template.value;
    if (!B.TEMPLATES[k]) { toast('Pick a flow first.'); els.template.focus(); return; }
    if (onlyStart()) loadTemplate(k);
    else askFirst('This replaces your blocks. Load anyway?', 'Load', function () { loadTemplate(k); }, loadBtn);
  });
  root.querySelector('[data-tidy]').addEventListener('click', function () {
    B.layout(state.graph);
    changed({ keepPanel: true }); fit();
    announce('Blocks lined up.');
  });
  function startAgain() {
    endLink();
    state.graph = { nodes: [{ id: 'n1', type: 'start', x: 40, y: 40, props: {} }], edges: [] };
    state.sel = { node: 'n1' }; state.pan = { x: 0, y: 0 }; state.zoom = 1; state.file = 0;
    applyPan(); changed();
    announce('Started again.');
    clearBtn.focus();
  }
  clearBtn.addEventListener('click', function () {
    if (onlyStart()) startAgain();
    else askFirst('This removes every block. Start again?', 'Start again', startAgain, clearBtn);
  });

  // ---------- go ----------
  root.querySelectorAll('[data-zoom]').forEach(function (b) {
    b.addEventListener('click', function () { setZoom(state.zoom * (b.getAttribute('data-zoom') === 'in' ? 1.2 : 1 / 1.2)); });
  });
  root.querySelector('[data-fit]').addEventListener('click', fit);
  // Pinch on a trackpad, or Ctrl + wheel, zooms. A plain wheel scrolls the page as usual.
  els.canvas.addEventListener('wheel', function (e) {
    if (!e.ctrlKey) return;
    e.preventDefault();
    var r = els.canvas.getBoundingClientRect();
    setZoom(state.zoom * Math.exp(-e.deltaY / 300), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });

  var saved = load();
  state.graph = saved ? saved.graph : B.fromTemplate('testNpm');
  if (saved) {
    // Settings saved by an older builder, brought up to date.
    try { state.graph = B.migrate(state.graph) || state.graph; } catch (e) { /* keep them as they are */ }
  }
  if (saved && saved.layout !== LAYOUT) {
    // Saved by an older builder, with smaller blocks: if they now cover each other or the dots touch,
    // line them up once. The next save carries the layout number, so this does not happen again.
    if (looksCramped(state.graph)) B.layout(state.graph);
  } else if (saved) {
    nudgeOverlaps();
  }
  try {
    changed();
  } catch (e) {
    // Saved blocks the builder cannot read: start from the default template instead.
    state.graph = B.fromTemplate('testNpm');
    state.sel = null;
    changed();
  }
  fit();
  // Chip widths change when the web font arrives.
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { renderNodes(); });
})();
