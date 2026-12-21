/* flowshelf builder: what the user types as owner/repo@version, and the action.yml of a
   GitHub action. No DOM here, so it also runs in Node for checks.

   parseActionYaml reads the part of YAML that action.yml files use: block maps and lists,
   plain, single-quoted and double-quoted values, | and > blocks, comments, simple [ ] and
   { } lists, anchors and aliases. It keeps only what the builder shows. */
(function (root) {
  'use strict';

  var MAX_TEXT = 1000000, MAX_DEPTH = 100;
  var SHA = /^[0-9a-f]{40}$/;

  // ---------- owner/repo@version ----------
  // GitHub names: letters, digits and - (and _ for some company accounts). Repository and
  // folder names: letters, digits, ., _ and -.
  var OWNER = /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}$/;
  var PART = /^[A-Za-z0-9._-]{1,100}$/;
  var LIKE = 'like actions/cache@v4';
  // A tag, branch or commit: letters, digits and . _ - / +, in the shapes git allows.
  function refError(ref) {
    if (!ref) return 'Add a version after @, ' + LIKE + '.';
    if (ref.length > 200 || !/^[A-Za-z0-9_][A-Za-z0-9._\/+-]*$/.test(ref) || /\.\.|\/\/|\/\.|\.lock(\/|$)|[\/.]$/.test(ref)) {
      return 'The version after @ is not a tag, branch or commit. It can use letters, digits and . _ - / +.';
    }
    return '';
  }
  // Text with the spaces and tabs at its end cut off. A loop, not a regex: a regex anchored
  // at the end is tried again at each space of a long run.
  function trimEnd(s) {
    var e = s.length;
    while (e > 0 && (s.charAt(e - 1) === ' ' || s.charAt(e - 1) === '\t')) e--;
    return s.slice(0, e);
  }
  // Text up to a # comment: a # with a space or tab before it.
  function cutComment(s) {
    for (var x = 1; x < s.length; x++) {
      if (s.charAt(x) === '#' && /\s/.test(s.charAt(x - 1))) return s.slice(0, x);
    }
    return s;
  }
  // Read 'owner/repo@ref' or 'owner/repo/path@ref'. A pasted "uses: ..." line or a
  // github.com link works too. Returns { action, ref, sub, owner, repo, error }: error is ''
  // when the text is fine, else what to fix. action is filled in when the name part is fine.
  function parseActionRef(text) {
    var r = { action: '', ref: '', sub: '', owner: '', repo: '', error: '' };
    var s = cutComment(String(text == null ? '' : text).trim().replace(/^-?\s*uses:\s*/, '')).trim()
      .replace(/^(['"])(.*)\1$/, '$2');
    function fail(msg) { r.error = msg; return r; }
    // A link from github.com: owner/repo, a folder or file at a tag or branch (tree or blob),
    // a release or a commit. The ref in the link is the version, unless @version comes after it.
    var link = /^(https?:\/\/)?(www\.)?github\.com\/([^?#]*)/i.exec(s);
    if (link) {
      var lp = link[3], lat = lp.indexOf('@'), lref = lat < 0 ? '' : lp.slice(lat + 1);
      if (lat >= 0) lp = lp.slice(0, lat);
      var le = lp.length;
      while (le > 0 && lp.charAt(le - 1) === '/') le--;
      lp = lp.slice(0, le);
      var bits = lp.split('/');
      if (/^marketplace$/i.test(bits[0])) return fail('Marketplace links do not name the repo. Open the action\u2019s repo and copy owner/repo@version.');
      var kind = bits[2] || '';
      if (/^(tree|blob|commit)$/.test(kind) || (kind === 'releases' && bits[3] === 'tag')) {
        var at2 = kind === 'releases' ? 4 : 3;
        var folder = kind === 'commit' || kind === 'releases' ? [] : bits.slice(at2 + 1);
        if (kind === 'blob' && folder.length && /^action\.ya?ml$/i.test(folder[folder.length - 1])) folder.pop();
        s = bits.slice(0, 2).concat(folder).join('/') + '@' + (lref || bits.slice(at2, at2 + 1).join(''));
      } else s = lp + (lat >= 0 ? '@' + lref : '');
    }
    if (!s) return fail('Add an action, ' + LIKE + '.');
    if (/\$\{\{/.test(s)) return fail('The action cannot use ${{ }}. Type its name, ' + LIKE + '.');
    if (/^\.{0,2}\//.test(s)) return fail('Actions from a folder of your repository (./path) do not work here. Use owner/repo@version.');
    if (/^docker:/i.test(s)) return fail('Docker images do not work here. Use owner/repo@version, or Run a command.');
    var at = s.indexOf('@'), path = at < 0 ? s : s.slice(0, at), ref = at < 0 ? '' : s.slice(at + 1);
    var parts = path.split('/');
    if (parts.length < 2 || !OWNER.test(parts[0]) || parts.slice(1).some(function (p) { return !PART.test(p) || p === '.' || p === '..'; })) {
      return fail('Use owner/repo@version, ' + LIKE + '.');
    }
    if (parts.some(function (p, i) { return i > 0 && /^\.github$/i.test(p) && /^workflows$/i.test(parts[i + 1] || ''); })) {
      return fail('This is a workflow file, not an action. It works as a whole job, not as a step.');
    }
    // owner/repo/action.yml: the action is the folder the file is in.
    if (parts.length > 2 && /^action\.ya?ml$/i.test(parts[parts.length - 1])) { parts.pop(); path = parts.join('/'); }
    r.owner = parts[0]; r.repo = parts[1]; r.sub = parts.slice(2).join('/'); r.action = path;
    r.ref = ref;
    r.error = refError(ref);
    return r;
  }
  function isSha(s) { return typeof s === 'string' && SHA.test(s); }
  function seg(p) { return p.split('/').map(encodeURIComponent).join('/'); }
  // The two places the action's metadata file can be, at one commit (or tag or branch).
  function rawUrls(parsed, sha) {
    if (!parsed || !parsed.owner || !parsed.repo || refError(String(sha || ''))) throw new Error('Load needs a fine action name and commit.');
    var base = 'https://raw.githubusercontent.com/' + seg(parsed.owner) + '/' + seg(parsed.repo) + '/' + seg(sha) + '/' + (parsed.sub ? seg(parsed.sub) + '/' : '');
    return [base + 'action.yml', base + 'action.yaml'];
  }
  // The GitHub API address that turns a tag or branch into a commit SHA. Send it with the
  // header Accept: SHA_ACCEPT and the answer is the 40-letter SHA as plain text.
  function shaUrl(parsed) {
    if (!parsed || !parsed.owner || !parsed.repo || refError(parsed.ref || '')) throw new Error('Load needs a fine action name and version.');
    return 'https://api.github.com/repos/' + seg(parsed.owner) + '/' + seg(parsed.repo) + '/commits/' + seg(parsed.ref);
  }
  var SHA_ACCEPT = 'application/vnd.github.sha';

  // ---------- a small YAML reader ----------
  function YamlError(msg, line) {
    var e = new Error(line == null ? msg : 'Line ' + (line + 1) + ': ' + msg);
    e.flowshelfYaml = true;
    return e;
  }
  var ESC = { '0': '\0', a: '\x07', b: '\b', t: '\t', '\t': '\t', n: '\n', v: '\v', f: '\f', r: '\r', e: '\x1b', ' ': ' ', '"': '"', '/': '/', '\\': '\\', N: '\x85', _: '\xa0', L: '\u2028', P: '\u2029' };
  var HEX_LEN = { x: 2, u: 4, U: 8 };
  function spaces(n) { return new Array(n + 1).join(' '); }
  function lead(line) { return /^ */.exec(line)[0].length; }
  function isBlank(line) { return /^[ \t]*(#|$)/.test(line); }
  function isItem(s) { return /^-([ \t]|$)/.test(s); }
  // Plain values: null and true/false are read as such; everything else, numbers too, stays text.
  function resolve(t) {
    if (/^(~|null|Null|NULL|)$/.test(t)) return null;
    if (/^(true|True|TRUE|false|False|FALSE)$/.test(t)) return t.charAt(0).toLowerCase() === 't';
    return t;
  }

  // A quoted value that starts at L[line][col]. multi: it may go on over more lines.
  // Returns { value, line, end }: the line it ends on and the column after the closing quote.
  function readQuoted(L, line, col, multi) {
    var q = L[line].charAt(col), dq = q === '"', out = '', ws = '', x = col + 1;
    for (;;) {
      var s = L[line];
      if (x >= s.length) {
        // A line break inside the value: spaces at the end of the line go, and the break
        // becomes a space, or n empty lines become n new lines. In "..." a \ at the end of
        // the line joins the lines with nothing between them.
        if (!multi || line + 1 >= L.length) throw YamlError('A quoted value has no closing ' + q + '.', line);
        var joined = ws === '\\';
        ws = '';
        line++;
        var breaks = 0;
        while (line < L.length && /^[ \t]*$/.test(L[line])) { breaks++; line++; }
        if (line >= L.length) throw YamlError('A quoted value has no closing ' + q + '.', line - 1);
        out += joined ? new Array(breaks + 1).join('\n') : breaks ? new Array(breaks + 1).join('\n') : ' ';
        x = /^[ \t]*/.exec(L[line])[0].length;
        continue;
      }
      var c = s.charAt(x);
      if (!dq && c === "'") {
        if (s.charAt(x + 1) === "'") { out += ws + "'"; ws = ''; x += 2; continue; }
        return { value: out + ws, line: line, end: x + 1 };
      }
      if (dq && c === '"') return { value: out + ws, line: line, end: x + 1 };
      if (dq && c === '\\') {
        var e = s.charAt(x + 1);
        if (x + 1 >= s.length) { out += ws; ws = '\\'; x++; continue; }
        out += ws; ws = '';
        if (Object.prototype.hasOwnProperty.call(ESC, e)) { out += ESC[e]; x += 2; continue; }
        var n = HEX_LEN[e], hex = n && s.substr(x + 2, n);
        if (!n || !new RegExp('^[0-9a-fA-F]{' + n + '}$').test(hex)) throw YamlError('A quoted value has an unknown \\ code.', line);
        var cp = parseInt(hex, 16);
        if (cp > 0x10ffff) throw YamlError('A quoted value has an unknown \\ code.', line);
        out += String.fromCodePoint(cp);
        x += 2 + n;
        continue;
      }
      if (c === ' ' || c === '\t') { ws += c; x++; continue; }
      out += ws + c; ws = ''; x++;
    }
  }

  function parse(text) {
    var L = text.split('\n'), finalBreak = true, i = 0, anchors = new Map();
    if (L[L.length - 1] === '') L.pop(); else finalBreak = false;
    // The document: after a --- line when there is one, up to the next --- or ... line.
    var k = 0;
    while (k < L.length && (isBlank(L[k]) || L[k].charAt(0) === '%')) k++;
    var from = k;
    if (k < L.length && /^---([ \t]|$)/.test(L[k])) {
      L[k] = /^---[ \t]+[!&]\S*[ \t]*(#.*)?$/.test(L[k]) ? '' : '   ' + L[k].slice(3);
      from = k + 1;
      // %YAML and %TAG lines before the --- are not part of the document.
      for (var d0 = 0; d0 < k; d0++) L[d0] = '';
    }
    for (var e = from; e < L.length; e++) {
      if (/^(---|\.\.\.)([ \t]|$)/.test(L[e])) { L.length = e; finalBreak = true; break; }
    }
    function lineBreak(j) { return j < L.length - 1 || finalBreak ? '\n' : ''; }
    // The next line at or after j that is not empty or only a comment. Worked out once.
    var after = new Array(L.length + 1);
    after[L.length] = L.length;
    for (var b = L.length - 1; b >= 0; b--) after[b] = isBlank(L[b]) ? after[b + 1] : b;
    function next(j) { return after[Math.min(j, L.length)]; }
    function noTabs(j) { if (/^ *\t/.test(L[j])) throw YamlError('Use spaces, not tabs, to indent.', j); }
    function deep(d) { if (d > MAX_DEPTH) throw YamlError('The file is nested too deep.', i); }

    // A block node made of the lines below, indented more than pi. null when there is none.
    function node(pi, d) {
      var j = next(i);
      if (j >= L.length) return null;
      noTabs(j);
      var ind = lead(L[j]);
      if (ind <= pi) return null;
      i = j;
      return blockAt(ind, d, pi);
    }
    // The node that starts at L[i], column ind.
    function blockAt(ind, d, pi) {
      deep(d);
      var s = L[i].slice(ind);
      if (isItem(s)) return seq(ind, d);
      if (keyOf(s)) return map(ind, d);
      return inline(s, pi, ind, d);
    }
    // 'name:' at the start of s: { key, end } with end the column after the :, or null.
    function keyOf(s) {
      var c = s.charAt(0);
      if (c === '"' || c === "'") {
        var qv;
        try { qv = readQuoted([s], 0, 0, false); } catch (err) { return null; }
        var m = /^[ \t]*:(?=[ \t]|$)/.exec(s.slice(qv.end));
        return m ? { key: qv.value, end: qv.end + m[0].length } : null;
      }
      if (!c || /[,\[\]{}#&*!|>%@`]/.test(c) || (/[-?:]/.test(c) && !/\S/.test(s.charAt(1)))) return null;
      for (var x = 0; x < s.length; x++) {
        var ch = s.charAt(x);
        if (ch === '#' && /[ \t]/.test(s.charAt(x - 1))) return null;
        if (ch === ':' && (x + 1 === s.length || /[ \t]/.test(s.charAt(x + 1)))) return { key: trimEnd(s.slice(0, x)), end: x + 1 };
      }
      return null;
    }
    function map(ind, d) {
      var m = new Map();
      for (;;) {
        var j = next(i);
        if (j >= L.length) break;
        noTabs(j);
        var li = lead(L[j]);
        if (li < ind) break;
        if (li > ind) throw YamlError('This line is indented too far.', j);
        var s = L[j].slice(ind);
        if (isItem(s)) throw YamlError('A - list line is out of place.', j);
        var key = keyOf(s);
        if (!key) throw YamlError('Expected a name: value line.', j);
        i = j;
        var rest = s.slice(key.end), t = rest.replace(/^[ \t]+/, ''), v;
        if (t === '' || t.charAt(0) === '#') {
          i++;
          // The value is on the lines below: indented more, or a - list at the same indent.
          var j2 = next(i);
          if (j2 < L.length && lead(L[j2]) === ind && isItem(L[j2].slice(ind))) { i = j2; v = seq(ind, d + 1); }
          else v = node(ind, d + 1);
        } else v = inline(t, ind, ind + key.end + rest.length - t.length, d + 1);
        m.set(key.key, v);
      }
      return m;
    }
    function seq(ind, d) {
      var a = [];
      for (;;) {
        var j = next(i);
        if (j >= L.length) break;
        noTabs(j);
        var li = lead(L[j]);
        if (li < ind) break;
        if (li > ind) throw YamlError('This line is indented too far.', j);
        var s = L[j].slice(ind);
        if (!isItem(s)) break;
        i = j;
        var rest = s.slice(1), t = rest.replace(/^[ \t]+/, '');
        if (t === '' || t.charAt(0) === '#') { i++; a.push(node(ind, d + 1)); continue; }
        // The item starts on this line: read it as if the - were a space.
        var col = ind + 1 + rest.length - t.length;
        L[i] = spaces(col) + t;
        a.push(blockAt(col, d + 1, ind));
      }
      return a;
    }
    // A value that starts at L[i], column col, as text s. Lines that go on with it must be
    // indented more than pi.
    function inline(s, pi, col, d) {
      deep(d);
      var anchor = null, tag = null, m;
      for (;;) {
        if ((m = /^&([^\s,\[\]{}]+)([ \t]+|$)/.exec(s))) anchor = m[1];
        else if ((m = /^(![^\s,\[\]{}]*)([ \t]+|$)/.exec(s))) tag = m[1];
        else break;
        col += m[0].length; s = s.slice(m[0].length);
      }
      var c = s.charAt(0), v;
      if (s === '' || c === '#') { i++; v = node(pi, d + 1); }
      else if (c === '*') {
        if (anchor || !(m = /^\*([^\s,\[\]{}]+)[ \t]*(#.*)?$/.exec(s))) throw YamlError('This alias (*name) is not written the right way.', i);
        if (!anchors.has(m[1])) throw YamlError('The alias *' + m[1] + ' has no &' + m[1] + ' before it.', i);
        v = anchors.get(m[1]);
        i++;
      } else if (c === '|' || c === '>') v = block(s, pi);
      else if (c === '"' || c === "'") {
        var qv = readQuoted(L, i, col, true);
        if (!/^[ \t]*(#.*)?$/.test(L[qv.line].slice(qv.end))) throw YamlError('There is extra text after a quoted value.', qv.line);
        i = qv.line + 1;
        v = qv.value;
      } else if (c === '[' || c === '{') v = flow(col, d);
      else {
        if (/^[,\]}%@`]/.test(s) || /^[-?:]([ \t]|$)/.test(s)) throw YamlError('A value cannot start with ' + c + ' here. Put it in quotes.', i);
        var raw = plain(s, pi);
        v = tag === '!!str' ? raw : resolve(raw);
      }
      if (tag === '!!str' && (v === null || typeof v === 'boolean')) v = v === null ? '' : String(v);
      if (anchor) anchors.set(anchor, v);
      return v;
    }
    function plainPart(t, j) {
      var m = /[ \t]#/.exec(t), text = trimEnd(m ? t.slice(0, m.index) : t);
      if (/:([ \t]|$)/.test(text)) throw YamlError('A value cannot hold ": " unless it is in quotes.', j);
      return { text: text, comment: !!m };
    }
    function plain(s, pi) {
      var first = plainPart(s, i), out = first.text, last = i, breaks = 0;
      if (!first.comment) {
        for (var j = i + 1; j < L.length; j++) {
          var line = L[j];
          if (/^[ \t]*$/.test(line)) { breaks++; continue; }
          var t = line.replace(/^[ \t]+/, '');
          if (lead(line) <= pi || t.charAt(0) === '#') break;
          var part = plainPart(t, j);
          out += breaks ? new Array(breaks + 1).join('\n') : ' ';
          out += part.text;
          breaks = 0; last = j;
          if (part.comment) break;
        }
      }
      i = last + 1;
      return out;
    }
    // A | or > block. Its lines are indented more than pi.
    function block(s, pi) {
      var m = /^([|>])(?:([-+])?([1-9])?|([1-9])([-+]))[ \t]*(#.*)?$/.exec(s);
      if (!m) throw YamlError('This | or > line has extra text after it.', i);
      var folded = m[1] === '>', chomp = m[2] || m[5] || '', step = +(m[3] || m[4] || 0);
      var min = Math.max(pi + 1, 1), ci, j = i + 1;
      if (step) ci = Math.max(pi, 0) + step;
      else {
        // The first line with text sets the indent; empty lines before it count too.
        var most = 0;
        for (var a = j; a < L.length; a++) {
          var sp = lead(L[a]);
          most = Math.max(most, sp);
          if (sp < L[a].length) break;
        }
        ci = Math.max(min, most);
      }
      // A line of text has more than ci characters and at least ci spaces in front. An empty
      // line has only spaces, at most ci of them. Any other line ends the block.
      function textAt(x) { return x < L.length && lead(L[x]) >= ci && L[x].length > ci; }
      function blankAt(x) { return x < L.length && /^ *$/.test(L[x]) && L[x].length <= ci; }
      var chunks = [], br = '', breaks = '';
      // Empty lines before the first line of text.
      while (blankAt(j)) { breaks += lineBreak(j); j++; }
      while (j < L.length && textAt(j)) {
        chunks.push(breaks);
        var txt = L[j].slice(ci), nonSpace = !/^[ \t]/.test(txt);
        chunks.push(txt);
        br = lineBreak(j);
        j++;
        breaks = '';
        while (blankAt(j)) { breaks += lineBreak(j); j++; }
        if (j < L.length && textAt(j)) {
          if (folded && br === '\n' && nonSpace && !/^[ \t]/.test(L[j].slice(ci))) { if (!breaks) chunks.push(' '); }
          else chunks.push(br);
        } else break;
      }
      if (chomp !== '-') chunks.push(br);
      if (chomp === '+') chunks.push(breaks);
      i = j;
      return chunks.join('');
    }
    // [ ... ] or { ... }, maybe over more lines, starting at L[i], column col.
    function flow(col, d) {
      var line = i, x = col;
      function peek() { return x < L[line].length ? L[line].charAt(x) : line + 1 < L.length ? '\n' : ''; }
      function adv() { if (x < L[line].length) x++; else { line++; x = 0; } }
      function ws() {
        for (;;) {
          var c = peek();
          if (c === ' ' || c === '\t' || c === '\n') adv();
          else if (c === '#' && (x === 0 || /[ \t]/.test(L[line].charAt(x - 1)))) x = L[line].length;
          else return;
        }
      }
      function value(dd) {
        deep(dd);
        ws();
        var c = peek(), m, rest;
        if (c === '') throw YamlError('A [ or { has no closing ] or }.', line);
        if (c === '[') {
          adv();
          var a = [];
          for (;;) {
            ws();
            if (peek() === ']') { adv(); return a; }
            var v = value(dd + 1);
            ws();
            if (peek() === ':') {
              adv();
              ws();
              var pm = new Map();
              pm.set(keyText(v), /^[,\]]$/.test(peek()) ? null : value(dd + 1));
              v = pm;
              ws();
            }
            a.push(v);
            if (peek() === ',') adv();
            else if (peek() === ']') { adv(); return a; }
            else throw YamlError('Expected , or ] in a [ ] list.', line);
          }
        }
        if (c === '{') {
          adv();
          var mm = new Map();
          for (;;) {
            ws();
            if (peek() === '}') { adv(); return mm; }
            var key = value(dd + 1), val = null;
            ws();
            if (peek() === ':') {
              adv();
              ws();
              if (!/^[,}]$/.test(peek())) val = value(dd + 1);
              ws();
            }
            mm.set(keyText(key), val);
            if (peek() === ',') adv();
            else if (peek() === '}') { adv(); return mm; }
            else throw YamlError('Expected , or } in a { } map.', line);
          }
        }
        if (c === '"' || c === "'") {
          var qv = readQuoted(L, line, x, true);
          line = qv.line; x = qv.end;
          return qv.value;
        }
        if (c === '*') {
          rest = L[line].slice(x);
          m = /^\*([^\s,\[\]{}]+)/.exec(rest);
          if (!m || !anchors.has(m[1])) throw YamlError('This alias (*name) has no &name before it.', line);
          x += m[0].length;
          return anchors.get(m[1]);
        }
        if (c === '&' || c === '!') {
          rest = L[line].slice(x);
          m = /^[&!][^\s,\[\]{}]*/.exec(rest);
          x += m[0].length;
          var v2 = value(dd + 1);
          if (c === '&') anchors.set(m[0].slice(1), v2);
          return v2;
        }
        if (/[,\]}]/.test(c)) throw YamlError('A [ ] list or { } map has an empty item.', line);
        // A plain value: up to , [ ] { } or ": " or " #", maybe over more lines.
        var out = '', sep = '';
        for (;;) {
          var n = plainEnd(L[line], x);
          if (n > x) { out += (out ? sep : '') + L[line].slice(x, n); x = n; }
          // Look past spaces and line breaks: does the value go on?
          var sl = line, sx = x, nl = 0;
          while (peek() === ' ' || peek() === '\t' || peek() === '\n') { if (peek() === '\n') nl++; adv(); }
          var c3 = peek();
          if (!nl || c3 === '' || /[,\[\]{}#]/.test(c3) || (c3 === ':' && stops(L[line], x))) { line = sl; x = sx; break; }
          sep = nl > 1 ? new Array(nl).join('\n') : ' ';
        }
        return resolve(out);
      }
      var v = value(d);
      if (!/^[ \t]*(#.*)?$/.test(L[line].slice(x))) throw YamlError('There is extra text after a ] or }.', line);
      i = line + 1;
      return v;
    }
    // A : that ends a plain value in [ ] or { }: one followed by a space, a [ ] { } , or the line end.
    function stops(t, x) { return x + 1 >= t.length || /[\s,\[\]{}]/.test(t.charAt(x + 1)); }
    // Where a plain value in [ ] or { } that starts at column x of line t ends on that line.
    // Spaces at its end are not part of it.
    function plainEnd(t, x) {
      var end = x;
      for (; x < t.length; x++) {
        var c = t.charAt(x);
        if (/[,\[\]{}]/.test(c) || (c === ':' && stops(t, x))) break;
        if (c === ' ' || c === '\t') {
          var y = x;
          while (y < t.length && (t.charAt(y) === ' ' || t.charAt(y) === '\t')) y++;
          if (t.charAt(y) === '#') break;
          x = y - 1;
          continue;
        }
        end = x + 1;
      }
      return end;
    }
    function keyText(k) { return k == null ? '' : typeof k === 'string' ? k : typeof k === 'boolean' ? String(k) : ''; }

    var doc = node(-1, 0), left = next(i);
    if (left < L.length) throw YamlError('This line is out of place.', left);
    return doc;
  }

  function textOf(v) { return typeof v === 'string' ? v : typeof v === 'boolean' ? String(v) : ''; }
  // Set a key on a plain object, also a key such as __proto__.
  function put(o, k, v) { Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true }); }
  // Read an action.yml. Returns { name, description, using, inputs, outputs }:
  // inputs: { name: { description, required, default, deprecated } }, outputs: { name: { description } },
  // in the order of the file. Throws an Error with a short message when the file cannot be read.
  function parseActionYaml(text) {
    var doc;
    try {
      var s = String(text == null ? '' : text);
      if (s.length > MAX_TEXT) throw YamlError('The file is too big for an action.yml.');
      s = s.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
      var bad = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x84\x86-\x9f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(^|[^\ud800-\udbff])[\udc00-\udfff]/.exec(s);
      if (bad) throw YamlError('The file has characters that YAML does not allow.', s.slice(0, bad.index).split('\n').length - 1);
      doc = parse(s);
    } catch (e) {
      if (e && e.flowshelfYaml) throw new Error(e.message);
      throw new Error('The builder cannot read this file.');
    }
    if (doc == null) throw new Error('The file is empty.');
    if (!(doc instanceof Map)) throw new Error('This is not an action.yml file: it has no name: value lines.');
    var runs = doc.get('runs');
    if (!(runs instanceof Map)) throw new Error('This file has no runs: part, so it is not an action.');
    var res = { name: textOf(doc.get('name')), description: textOf(doc.get('description')), using: textOf(runs.get('using')), inputs: {}, outputs: {} };
    var inputs = doc.get('inputs'), outputs = doc.get('outputs');
    if (inputs instanceof Map) {
      inputs.forEach(function (v, k) {
        var o = v instanceof Map ? v : new Map(), req = o.get('required');
        put(res.inputs, k, {
          description: textOf(o.get('description')),
          required: req === true || (typeof req === 'string' && req.trim().toLowerCase() === 'true'),
          'default': textOf(o.get('default')),
          deprecated: textOf(o.get('deprecationMessage'))
        });
      });
    }
    if (outputs instanceof Map) {
      outputs.forEach(function (v, k) { put(res.outputs, k, { description: textOf(v instanceof Map ? v.get('description') : null) }); });
    }
    return res;
  }

  var api = {
    parseActionRef: parseActionRef, parseActionYaml: parseActionYaml, rawUrls: rawUrls, shaUrl: shaUrl,
    SHA_ACCEPT: SHA_ACCEPT, isSha: isSha, refError: refError
  };
  root.FlowshelfActionMeta = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
