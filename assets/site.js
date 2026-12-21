/* Site behaviour. Plain classic script, no dependencies, works from disk.
   - theme toggle (the first choice is made by the small inline script in <head>)
   - dither field behind the framed panel
   - diagrams into [data-diagram]
   - YAML / shell / JS highlighting, line numbers and copy buttons for code blocks
   - file tabs
   - "on this page" active link
   - card grid entrance */
(function () {
  'use strict';
  var root = document.documentElement;
  var THEME_KEY = 'tp-theme';

  // ---------- theme ----------
  function setMetaColour() {
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', getComputedStyle(root).getPropertyValue('--bg-page').trim());
  }
  function syncToggle() {
    var light = root.dataset.theme === 'light';
    document.querySelectorAll('.theme-toggle').forEach(function (b) {
      b.setAttribute('aria-label', light ? 'Switch to dark theme' : 'Switch to light theme');
    });
    setMetaColour();
  }
  document.querySelectorAll('.theme-toggle').forEach(function (b) {
    b.addEventListener('click', function () {
      var next = root.dataset.theme === 'light' ? 'dark' : 'light';
      root.dataset.theme = next;
      try { localStorage.setItem(THEME_KEY, next); } catch (e) { /* private mode: keep it for this page only */ }
      syncToggle();
    });
  });
  // Follow the system setting while the user has not picked a theme.
  var mq = window.matchMedia ? matchMedia('(prefers-color-scheme: light)') : null;
  if (mq && mq.addEventListener) {
    mq.addEventListener('change', function (e) {
      var saved = null;
      try { saved = localStorage.getItem(THEME_KEY); } catch (err) { /* ignore */ }
      if (!saved && !new URLSearchParams(location.search).get('theme')) {
        root.dataset.theme = e.matches ? 'light' : 'dark';
        syncToggle();
      }
    });
  }
  syncToggle();

  // ---------- dither field ----------
  // Ordered dithering with a generated Bayer matrix. Dense at the top, fading down.
  var CELL = 4, DOT = 2;
  function bayer(n) {
    var m = [[0]];
    for (var s = 1; s < n; s *= 2) {
      var top = m.map(function (r) { return r.map(function (v) { return 4 * v; }).concat(r.map(function (v) { return 4 * v + 2; })); });
      var bottom = m.map(function (r) { return r.map(function (v) { return 4 * v + 3; }).concat(r.map(function (v) { return 4 * v + 1; })); });
      m = top.concat(bottom);
    }
    return m.map(function (r) { return r.map(function (v) { return (v + 0.5) / (n * n); }); });
  }
  var T = bayer(8);
  function jitter(x, y) { var s = Math.sin(x * 127.1 + y * 311.7) * 43758.5; return s - Math.floor(s) - 0.5; }
  function drawDither(c) {
    var css = getComputedStyle(c), dpr = window.devicePixelRatio || 1;
    var w = c.clientWidth, h = c.clientHeight;
    if (!w || !h) return;
    var cols = Math.ceil(w / CELL), rows = Math.ceil(h / CELL);
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    var g = c.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = css.getPropertyValue('--dither-bg').trim(); g.fillRect(0, 0, w, h);
    g.fillStyle = css.getPropertyValue('--dither-dot').trim();
    var top = parseFloat(css.getPropertyValue('--dither-top')) || 0.8;
    // The fade covers the first 520px (or the whole frame if it is shorter), so tall frames keep a dotted top.
    var span = Math.min(rows, Math.ceil(520 / CELL));
    for (var y = 0; y < rows; y++) {
      var t = Math.min(y / Math.max(span - 1, 1), 1);
      var fade = Math.max(top * (1 - t * t * (3 - 2 * t)), 0.06);
      for (var x = 0; x < cols; x++) {
        if (fade + jitter(x >> 3, y >> 3) * 0.08 > T[y & 7][x & 7]) g.fillRect(x * CELL, y * CELL, DOT, DOT);
      }
    }
  }
  document.querySelectorAll('canvas.dither').forEach(function (c) {
    var raf = 0;
    var redraw = function () { cancelAnimationFrame(raf); raf = requestAnimationFrame(function () { drawDither(c); }); };
    if (window.ResizeObserver) new ResizeObserver(redraw).observe(c);
    new MutationObserver(redraw).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    redraw();
  });

  // ---------- diagrams ----------
  if (window.Diagrams) {
    document.querySelectorAll('[data-diagram]').forEach(function (el) {
      el.innerHTML = window.Diagrams.svg(el.getAttribute('data-diagram'));
    });
  }

  // ---------- card grid entrance ----------
  var grids = document.querySelectorAll('.cards');
  grids.forEach(function (grid) {
    grid.querySelectorAll(':scope > li > .card').forEach(function (card, i) { card.style.setProperty('--i', i); });
  });
  if ('IntersectionObserver' in window) {
    var gio = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) { e.target.classList.add('is-in'); gio.unobserve(e.target); }
      });
    }, { threshold: 0.15 });
    grids.forEach(function (g) { gio.observe(g); });
  } else {
    grids.forEach(function (g) { g.classList.add('is-in'); });
  }

  // ---------- code: highlight ----------
  function esc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function span(cls, s) { return s ? '<span class="' + cls + '">' + s + '</span>' : ''; }

  // Splits a line into [code, comment]. A # starts a comment at the line start or
  // after a space, and only outside quotes.
  function splitComment(line) {
    var q = null;
    for (var i = 0; i < line.length; i++) {
      var ch = line[i];
      if (q) { if (ch === q) q = null; continue; }
      if (ch === '"' || ch === "'") { q = ch; continue; }
      if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) return [line.slice(0, i), line.slice(i)];
    }
    return [line, ''];
  }
  // Colours a YAML value: expressions, SHAs, strings, numbers and booleans.
  function yamlValue(v) {
    var out = '', re = /(\$\{\{.*?\}\})|(@[0-9a-f]{40}\b)|("(?:[^"\\]|\\.)*"|'[^']*')/g, last = 0, m;
    while ((m = re.exec(v))) {
      out += esc(v.slice(last, m.index));
      if (m[1]) out += span('x', esc(m[1]));
      else if (m[2]) out += '@' + span('h', m[2].slice(1));
      else out += span('s', esc(m[3]).replace(/\$\{\{.*?\}\}/g, function (x) { return '</span>' + span('x', x) + '<span class="s">'; }));
      last = re.lastIndex;
    }
    var rest = v.slice(last);
    if (!out && /^\s*(true|false|null|~|-?\d+(\.\d+)?)\s*$/.test(rest)) return span('n', esc(rest));
    return out + esc(rest);
  }
  function highlightYaml(text) {
    var lines = text.split('\n'), out = [], block = -1;
    lines.forEach(function (raw) {
      var indent = raw.match(/^\s*/)[0].length;
      // Body of a | or > block scalar: plain text (shell script), comments coloured.
      if (block >= 0) {
        if (raw.trim() === '' || indent > block) {
          var bc = /^\s*#/.test(raw) ? span('c', esc(raw)) : esc(raw);
          out.push(bc); return;
        }
        block = -1;
      }
      var parts = splitComment(raw), code = parts[0], html = '';
      var m = code.match(/^(\s*)(- )?([A-Za-z0-9_.\-\/]+|"[^"]*"|'[^']*')(\s*:)(?=\s|$)(.*)$/);
      if (m) {
        html = m[1] + span('p', m[2] || '') + span('k', esc(m[3])) + span('p', m[4]);
        var val = m[5];
        if (/^\s*[|>][-+]?\s*$/.test(val)) { html += span('p', esc(val)); block = indent; }
        else html += yamlValue(val);
      } else {
        var d = code.match(/^(\s*)(- )(.*)$/);
        html = d ? d[1] + span('p', d[2]) + yamlValue(d[3]) : yamlValue(code);
      }
      out.push(html + span('c', esc(parts[1])));
    });
    return out;
  }
  function highlightShell(text) {
    return text.split('\n').map(function (raw) {
      var parts = splitComment(raw);
      return esc(parts[0]) + span('c', esc(parts[1]));
    });
  }
  // JavaScript: only // comments are coloured. A // inside quotes or after a : (a URL) is not a comment.
  function highlightJs(text) {
    return text.split('\n').map(function (raw) {
      var q = null;
      for (var i = 0; i < raw.length - 1; i++) {
        var ch = raw[i];
        if (q) { if (ch === '\\') i++; else if (ch === q) q = null; continue; }
        if (ch === '"' || ch === "'" || ch === '`') { q = ch; continue; }
        if (ch === '/' && raw[i + 1] === '/' && (i === 0 || /\s/.test(raw[i - 1]))) return esc(raw.slice(0, i)) + span('c', esc(raw.slice(i)));
      }
      return esc(raw);
    });
  }
  // The builder page colours its own output with these.
  window.flowshelfCode = { yaml: highlightYaml, js: highlightJs, shell: highlightShell };
  document.querySelectorAll('figure.code').forEach(function (fig) {
    var codeEl = fig.querySelector('pre > code');
    if (!codeEl) return;
    var text = codeEl.textContent.replace(/\n$/, '');
    fig._source = text;
    var lang = fig.getAttribute('data-lang');
    var lines = lang === 'yaml' ? highlightYaml(text) : lang === 'js' ? highlightJs(text) : highlightShell(text);
    codeEl.innerHTML = lines.map(function (l) { return '<span class="ln">' + l + '</span>'; }).join('\n');
  });

  // ---------- file tabs ----------
  // One tab per file; arrow keys, Home and End move between tabs. Without JS every file shows.
  document.querySelectorAll('.filetabs').forEach(function (box) {
    var tabs = Array.prototype.slice.call(box.querySelectorAll('[role="tab"]'));
    function select(tab, focus) {
      tabs.forEach(function (t) {
        var on = t === tab, panel = document.getElementById(t.getAttribute('aria-controls'));
        t.setAttribute('aria-selected', on ? 'true' : 'false');
        t.tabIndex = on ? 0 : -1;
        if (panel) panel.hidden = !on;
      });
      if (focus) tab.focus();
    }
    tabs.forEach(function (tab, i) {
      tab.addEventListener('click', function () { select(tab, false); });
      tab.addEventListener('keydown', function (e) {
        var j = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : null;
        if (j === null) return;
        e.preventDefault();
        select(tabs[(j + tabs.length) % tabs.length], true);
      });
    });
    select(tabs.filter(function (t) { return t.getAttribute('aria-selected') === 'true'; })[0] || tabs[0], false);
  });

  // ---------- code: copy ----------
  var live = document.createElement('div');
  live.className = 'visually-hidden';
  live.setAttribute('aria-live', 'polite');
  document.body.appendChild(live);
  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', '');
    ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok ? Promise.resolve() : Promise.reject(new Error('copy failed'));
  }
  document.querySelectorAll('.code__copy').forEach(function (btn) {
    var label = btn.querySelector('.label') || btn;
    btn.addEventListener('click', function () {
      var fig = btn.closest('figure.code');
      var text = fig._source != null ? fig._source : fig.querySelector('pre').textContent;
      var p = navigator.clipboard && window.isSecureContext ? navigator.clipboard.writeText(text).catch(function () { return fallbackCopy(text); }) : fallbackCopy(text);
      p.then(function () {
        label.textContent = 'Copied'; btn.classList.add('is-done'); live.textContent = 'Code copied';
      }, function () {
        label.textContent = 'Press Ctrl+C'; live.textContent = 'Copy failed. Select the code and copy it by hand.';
      }).then(function () {
        setTimeout(function () { label.textContent = 'Copy'; btn.classList.remove('is-done'); live.textContent = ''; }, 1600);
      });
    });
  });

  // ---------- sidebar: open on wide screens, marks the step in view ----------
  var toc = document.querySelector('details.sidebar');
  if (toc) {
    var wide = matchMedia('(min-width: 1100px)');
    var fit = function () { toc.open = wide.matches; };
    fit();
    if (wide.addEventListener) wide.addEventListener('change', fit);
    toc.addEventListener('click', function (e) {
      if (e.target.closest('a') && !wide.matches) toc.open = false;
    });
    var links = Array.prototype.slice.call(toc.querySelectorAll('a[href^="#"]'));
    var byId = {};
    links.forEach(function (a) { byId[decodeURIComponent(a.getAttribute('href').slice(1))] = a; });
    var targets = Object.keys(byId).map(function (id) { return document.getElementById(id); }).filter(Boolean);
    var setActive = function () {
      var y = 120, current = targets[0];
      targets.forEach(function (t) { if (t.getBoundingClientRect().top - y <= 0) current = t; });
      links.forEach(function (a) { a.classList.remove('is-active'); a.removeAttribute('aria-current'); });
      if (current && byId[current.id]) {
        byId[current.id].classList.add('is-active');
        byId[current.id].setAttribute('aria-current', 'location');
      }
    };
    var ticking = false;
    window.addEventListener('scroll', function () {
      if (!ticking) { ticking = true; requestAnimationFrame(function () { ticking = false; setActive(); }); }
    }, { passive: true });
    setActive();
  }

  // ---------- open a linked error on load ----------
  function openFromHash() {
    var id = decodeURIComponent(location.hash.slice(1));
    var el = id && document.getElementById(id);
    if (el && el.tagName === 'DETAILS') { el.open = true; }
  }
  window.addEventListener('hashchange', openFromHash);
  openFromHash();
})();
