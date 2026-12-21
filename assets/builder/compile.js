/* flowshelf builder: the blocks, and the code that turns a graph of blocks into
   a GitHub Actions workflow. No DOM here, so it also runs in Node for checks.

   A graph is { nodes: [{ id, kind, x, y, props }], edges: [{ from, to }] }.
   An edge means "runs after". Small blocks are steps: a chain of them becomes
   one job. A chain splits into a new job where it branches or joins. Big blocks
   bring whole jobs from a guide file. */
(function (root) {
  'use strict';

  var DATA = root.FLOWSHELF_BLOCKS_DATA;
  if (!DATA && typeof require === 'function') {
    throw new Error('Load assets/builder/blocks-data.js before compile.js');
  }
  var META = root.FlowshelfActionMeta;
  if (!META && typeof require === 'function') META = require('./action-meta.js');
  if (!META) throw new Error('Load assets/builder/action-meta.js before compile.js');

  // ---------- YAML text helpers ----------
  // User text, made safe for YAML: characters YAML does not allow go (control characters,
  // U+FFFE, U+FFFF and half of a surrogate pair), and the line breaks that YAML also counts
  // (NEL, LS, PS) become plain new lines.
  function clean(s) {
    return String(s == null ? '' : s)
      .replace(/\r\n?|[\u0085\u2028\u2029]/g, '\n')
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u0084\u0086-\u009f\ufffe\uffff]/g, '')
      .replace(/[\ud800-\udfff]+/g, function (run) {
        // Keep only whole pairs: a high half followed by a low half.
        var kept = '';
        for (var i = 0; i < run.length; i++) {
          if (run.charCodeAt(i) < 0xdc00 && run.charCodeAt(i + 1) >= 0xdc00) { kept += run.substr(i, 2); i++; }
        }
        return kept;
      });
  }
  // A single-quoted YAML string: safe for any text on one line.
  function q(s) { return "'" + oneLine(s).replace(/'/g, "''") + "'"; }
  function pad(text, n) {
    var sp = new Array(n + 1).join(' ');
    return text.split('\n').map(function (l) { return l ? sp + l : ''; }).join('\n');
  }
  function oneLine(s) { return clean(s).replace(/[\n\t]+/g, ' ').trim(); }
  function list(s) {
    return String(s || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean);
  }
  function flowList(items) { return '[' + items.map(q).join(', ') + ']'; }
  // run: as a literal block, for a key indented 2 spaces inside a step. An indentation
  // indicator keeps a script whose first line starts with spaces.
  function runBlock(cmd) {
    var text = clean(cmd).replace(/[ \t]+$/gm, '').replace(/^\n+|\n+$/g, '');
    var first = text.split('\n').filter(function (l) { return l.trim(); })[0] || '';
    return 'run: |' + (/^\s/.test(first) ? '2' : '') + '\n' + pad(text, 4);
  }
  // A job id: GitHub wants it to start with a letter or _.
  function slug(s) {
    var id = String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'job';
    return /^[a-z_]/.test(id) ? id : 'job-' + id;
  }
  function act(name) {
    var ref = DATA.actions[name];
    if (!ref) throw new Error('No pinned version for ' + name);
    return ref;
  }

  // ---------- blocks ----------
  // kind: 'start' (one per graph), 'step' (small block) or 'jobs' (big block).
  // fields: what the settings panel shows. step(props) returns the step's YAML.
  var BLOCKS = {
    start: {
      kind: 'start', title: 'Start', icon: 'play',
      about: 'When the workflow runs, and its name. Every other block hangs off this one.',
      fields: [
        { key: 'workflowName', label: 'Workflow name', type: 'text', def: 'Release' },
        { key: 'fileName', label: 'File name', type: 'text', def: 'release.yml', help: 'The file goes in .github/workflows/.' },
        { key: 'onPush', label: 'On a push to these branches', type: 'check', def: true },
        { key: 'branches', label: 'Branches', type: 'text', def: 'main, master', help: 'Comma-separated.', when: 'onPush' },
        { key: 'onTag', label: 'On a pushed tag', type: 'check', def: false },
        { key: 'tags', label: 'Tag pattern', type: 'text', def: 'v*', when: 'onTag' },
        { key: 'paths', label: 'Only when these files change', type: 'text', def: '', help: 'Optional, comma-separated, for example src/**, package.json. Empty means any change.', whenAny: ['onPush', 'onTag'] },
        { key: 'onPR', label: 'On a pull request', type: 'check', def: false },
        { key: 'onManual', label: 'By hand from the Actions tab', type: 'check', def: true }
      ],
      io: function () { return { needs: [], gives: [] }; },
      summary: function (p) {
        var on = [];
        if (p.onPush) on.push('push');
        if (p.onTag) on.push('tag');
        if (p.onPR) on.push('pull request');
        if (p.onManual) on.push('by hand');
        return on.join(' · ') || 'never';
      }
    },
    checkout: {
      kind: 'step', title: 'Check out code', icon: 'branch',
      about: 'Gets your repository onto the runner. Every job that reads your code needs it first.',
      fields: [],
      io: function () { return { needs: [], gives: ['code'] }; },
      summary: function () { return 'actions/checkout'; },
      step: function () {
        return '- name: Check out\n  uses: ' + act('actions/checkout') + '\n  with:\n    persist-credentials: false';
      }
    },
    setupNode: {
      kind: 'step', title: 'Set up Node.js', icon: 'node',
      about: 'Installs one Node.js version.',
      fields: [{ key: 'version', label: 'Node.js version', type: 'text', def: '24' }],
      io: function () { return { needs: [], gives: ['node'] }; },
      summary: function (p) { return 'Node.js ' + oneLine(p.version); },
      step: function (p) {
        return '- name: Set up Node.js\n  uses: ' + act('actions/setup-node') + '\n  with:\n    node-version: ' + q(oneLine(p.version)) + '\n    package-manager-cache: false';
      }
    },
    setupPython: {
      kind: 'step', title: 'Set up Python', icon: 'python',
      about: 'Installs one Python version. 3.x means the newest 3 release.',
      fields: [{ key: 'version', label: 'Python version', type: 'text', def: '3.x' }],
      io: function () { return { needs: [], gives: ['python'] }; },
      summary: function (p) { return 'Python ' + oneLine(p.version); },
      step: function (p) {
        return '- name: Set up Python\n  uses: ' + act('actions/setup-python') + '\n  with:\n    python-version: ' + q(oneLine(p.version));
      }
    },
    setupJava: {
      kind: 'step', title: 'Set up Java', icon: 'java',
      about: 'Installs one Java version from the build you pick.',
      fields: [
        { key: 'distribution', label: 'Java build', type: 'select', def: 'temurin', options: ['temurin', 'zulu', 'corretto', 'microsoft', 'liberica'] },
        { key: 'version', label: 'Java version', type: 'text', def: '21' }
      ],
      io: function () { return { needs: [], gives: ['java'] }; },
      summary: function (p) { return 'Java ' + oneLine(p.version) + ' (' + p.distribution + ')'; },
      step: function (p) {
        return '- name: Set up Java\n  uses: ' + act('actions/setup-java') + '\n  with:\n    distribution: ' + q(p.distribution) + '\n    java-version: ' + q(oneLine(p.version));
      }
    },
    setupGo: {
      kind: 'step', title: 'Set up Go', icon: 'go',
      about: 'Installs one Go version. stable means the newest release.',
      fields: [{ key: 'version', label: 'Go version', type: 'text', def: 'stable' }],
      io: function () { return { needs: [], gives: ['go'] }; },
      summary: function (p) { return 'Go ' + oneLine(p.version); },
      step: function (p) {
        return '- name: Set up Go\n  uses: ' + act('actions/setup-go') + '\n  with:\n    go-version: ' + q(oneLine(p.version)) + '\n    cache: false';
      }
    },
    npmCi: {
      kind: 'step', title: 'Install npm packages', icon: 'box',
      about: 'Runs npm ci: installs exactly what package-lock.json lists.',
      fields: [],
      needsCode: true,
      io: function () { return { needs: ['code', 'node'], gives: ['deps'] }; },
      summary: function () { return 'npm ci'; },
      step: function () { return '- name: Install npm packages\n  run: npm ci'; }
    },
    runTests: {
      kind: 'step', title: 'Run tests', icon: 'check',
      about: 'Runs your tests. The job fails when the tests fail.',
      fields: [
        { key: 'language', label: 'Language', type: 'select', def: 'node', options: ['node', 'python', 'java', 'go'], help: 'The block needs this language set up above it in the same job.' },
        { key: 'command', label: 'Test command', type: 'text', def: '', help: 'Empty runs the usual one: npm test, python -m pytest, mvn -B test or go test ./...' }
      ],
      needsCode: true,
      // Node.js tests also need the installed npm packages.
      io: function (p) { return { needs: ['code', p.language].concat(p.language === 'node' ? ['deps'] : []), gives: ['tested'] }; },
      summary: function (p) { return oneLine(testCmd(p)); },
      step: function (p) { return '- name: Run tests\n  ' + runBlock(testCmd(p)); }
    },
    runCommand: {
      kind: 'step', title: 'Run a command', icon: 'term',
      about: 'Runs any shell command, one or more lines.',
      fields: [
        { key: 'name', label: 'Step name', type: 'text', def: 'Build' },
        { key: 'command', label: 'Command', type: 'area', def: 'npm run build' },
        { key: 'uses', label: 'Also needs', type: 'select', def: 'none', options: ['none', 'node', 'deps', 'python', 'java', 'go'], help: 'What the command needs set up above it, besides your code. deps means installed npm packages.' }
      ],
      needsCode: true,
      io: function (p) { return { needs: ['code'].concat(p.uses === 'none' ? [] : p.uses === 'deps' ? ['node', 'deps'] : [p.uses]), gives: [] }; },
      summary: function (p) { return oneLine(p.name); },
      step: function (p) { return '- name: ' + q(oneLine(p.name) || 'Run a command') + '\n  ' + runBlock(p.command); }
    },
    useAction: {
      kind: 'step', title: 'Use an action', icon: 'plug',
      about: 'Runs any action from GitHub, pinned to one commit.',
      // The settings panel for this block is its own: action, version, inputs, id, name,
      // and what it needs and gives. See normAction for the settings it keeps.
      fields: [],
      norm: normAction,
      // A job of only actions that set things up (code or a language) runs nothing.
      doesWork: function (p) {
        var g = this.io(p).gives;
        return !(g.length && g.every(function (t) { return SETUP_TYPES.indexOf(t) >= 0; }));
      },
      // Installed npm packages come with your code and Node.js, so needing them needs those too.
      io: function (p) {
        var deps = p.needs.indexOf('deps') >= 0;
        return {
          needs: ACTION_NEEDS.filter(function (t) { return p.needs.indexOf(t) >= 0 || (deps && (t === 'code' || t === 'node')); }),
          gives: ACTION_GIVES.filter(function (t) { return p.gives.indexOf(t) >= 0; })
        };
      },
      summary: function (p) {
        var r = actionRef(p);
        return r.action ? r.action + (r.ref ? '@' + r.ref : '') : oneLine(p.action) || 'No action yet';
      },
      step: function (p) { return actionStep(p); }
    },
    npmPublish: {
      kind: 'jobs', title: 'Publish to npm', icon: 'npm', tested: true,
      about: 'The two jobs from the npm guide, as they are: build and pack every package, then publish new versions with trusted publishing (no token). A package that is not on npm yet is staged for someone to approve.',
      guide: DATA.npm.guide,
      fields: [],
      // Its jobs check out and set up Node.js themselves, so it needs nothing from above.
      io: function () { return { needs: [], gives: ['published'] }; },
      summary: function () { return 'build, then publish'; }
    }
  };

  // ---------- types ----------
  // What blocks pass along. A block's io() says what it needs from the blocks above it and
  // what it gives to the blocks below. Inside one job everything given above is there.
  // A new job runs on a fresh machine: only gate types (a result, not a file) carry over.
  var TYPES = {
    code: { label: 'code', long: 'your repository files', from: 'Check out code' },
    node: { label: 'node', long: 'Node.js', from: 'Set up Node.js' },
    python: { label: 'python', long: 'Python', from: 'Set up Python' },
    java: { label: 'java', long: 'Java', from: 'Set up Java' },
    go: { label: 'go', long: 'Go', from: 'Set up Go' },
    deps: { label: 'deps', long: 'installed npm packages', from: 'Install npm packages' },
    tested: { label: 'tested', long: 'tests passed', from: 'Run tests', gate: true },
    published: { label: 'published', long: 'published to npm', from: 'Publish to npm', gate: true }
  };
  // What a Use an action block can say it needs and gives: the needs are files and set-up
  // tools; it may also give tested. SETUP_TYPES: a block that gives only these sets things up.
  var ACTION_NEEDS = ['code', 'node', 'python', 'java', 'go', 'deps'];
  var ACTION_GIVES = ACTION_NEEDS.concat(['tested']);
  var SETUP_TYPES = ['code', 'node', 'python', 'java', 'go'];
  // ---------- Use an action ----------
  // Its settings: { action: 'owner/repo' or 'owner/repo/path', ref: the version typed after @,
  // sha: the commit that version was at when loaded ('' until then), meta: what the action's
  // action.yml says (null until loaded), with: { input: value }, stepId, stepName,
  // needs and gives: the types the user ticked }. Anything else in a saved graph is dropped.
  var ID_RE = /^[A-Za-z_][A-Za-z0-9_-]*$/;
  function str(v) { return typeof v === 'string' ? v : ''; }
  function scalarText(v) { return typeof v === 'number' || typeof v === 'boolean' ? String(v) : str(v); }
  // Set a key on a plain object, also a key such as __proto__.
  function setKey(o, k, v) { Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true }); }
  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function typeList(v, allowed) { return Array.isArray(v) ? allowed.filter(function (t) { return v.indexOf(t) >= 0; }) : []; }
  function normMeta(m) {
    if (!isObj(m)) return null;
    var out = { name: str(m.name), description: str(m.description), using: str(m.using), inputs: {}, outputs: {} };
    if (isObj(m.inputs)) {
      Object.keys(m.inputs).forEach(function (k) {
        var x = isObj(m.inputs[k]) ? m.inputs[k] : {};
        setKey(out.inputs, k, { description: str(x.description), required: x.required === true || x.required === 'true', 'default': scalarText(x['default']), deprecated: str(x.deprecated) });
      });
    }
    if (isObj(m.outputs)) {
      Object.keys(m.outputs).forEach(function (k) {
        setKey(out.outputs, k, { description: str(isObj(m.outputs[k]) ? m.outputs[k].description : '') });
      });
    }
    return out;
  }
  function normAction(o) {
    o = isObj(o) ? o : {};
    var action = str(o.action), ref = str(o.ref), at = action.indexOf('@'), w = {};
    // 'owner/repo@v1' typed into the action: the part after @ is the version.
    if (at >= 0) { if (!ref.trim()) ref = action.slice(at + 1); action = action.slice(0, at); }
    var sha = str(o.sha).trim().toLowerCase();
    if (isObj(o['with'])) {
      Object.keys(o['with']).forEach(function (k) {
        var v = o['with'][k];
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') setKey(w, k, scalarText(v));
      });
    }
    return {
      action: action, ref: ref, sha: META.isSha(sha) ? sha : '', meta: normMeta(o.meta), 'with': w,
      stepId: str(o.stepId), stepName: str(o.stepName), needs: typeList(o.needs, ACTION_NEEDS), gives: typeList(o.gives, ACTION_GIVES)
    };
  }
  // The action as it goes in the file: { action, ref, pin, error }. pin: the commit it runs (the
  // loaded SHA, or a version that is a SHA itself), or '' when it is not pinned.
  function actionRef(p) {
    var a = clean(p.action).trim(), ref = clean(p.ref).trim();
    if (!a) return { action: '', ref: '', pin: '', error: 'Add an action, like actions/cache@v4.' };
    var r = META.parseActionRef(a + '@' + (ref || p.sha));
    return { action: r.action, ref: r.ref, pin: r.error ? '' : p.sha || (META.isSha(r.ref) ? r.ref : ''), error: r.error };
  }
  function actionName(p) {
    return oneLine(p.stepName) || oneLine(p.meta && p.meta.name) || actionRef(p).action || 'Use an action';
  }
  // The step id, lower case (GitHub does not tell ids apart by case), or '' when there is no fine one.
  function stepIdOf(n) {
    if (n.type !== 'useAction') return '';
    var id = oneLine(props(n).stepId);
    return ID_RE.test(id) ? id.toLowerCase() : '';
  }
  // The inputs that go under with:, the action's own inputs first, in its order. Empty ones are left out.
  function withKeys(p) {
    var keys = [];
    if (p.meta) Object.keys(p.meta.inputs).forEach(function (k) { if (own(p['with'], k)) keys.push(k); });
    Object.keys(p['with']).forEach(function (k) { if (keys.indexOf(k) < 0) keys.push(k); });
    return keys.filter(function (k) { return clean(p['with'][k]).trim() !== ''; });
  }
  // A key YAML would read as true, false or null goes in quotes.
  function yamlKey(k) { return /^(true|false|null|yes|no|on|off|y|n)$/i.test(k) ? q(k) : k; }
  // An input value, for a key indented `ind` spaces in the step. One line: in single quotes, as
  // it is. More lines: a | block (with an indent number when it starts with a space or tab). Text that
  // a | block cannot hold as it is (2 or more new lines at the end, or U+FEFF): in double quotes.
  function yamlValue(v, ind) {
    var s = clean(v), trail = 0;
    while (trail < s.length && s.charAt(s.length - 1 - trail) === '\n') trail++;
    if (trail > 1 || /\ufeff/.test(s)) {
      return '"' + s.replace(/[\\"]/g, '\\$&').replace(/\n/g, '\\n').replace(/\t/g, '\\t').replace(/\ufeff/g, '\\uFEFF') + '"';
    }
    if (s.indexOf('\n') < 0) return "'" + s.replace(/'/g, "''") + "'";
    var body = s.slice(0, s.length - trail), head = /^\s*/.exec(body)[0];
    return '|' + (/[ \t]/.test(head) ? '2' : '') + (trail ? '' : '-') + '\n' + pad(body, ind + 2);
  }
  function actionStep(p) {
    var r = actionRef(p), id = oneLine(p.stepId), out = ['- name: ' + q(actionName(p))];
    if (ID_RE.test(id)) out.push('  id: ' + yamlKey(id));
    if (r.error) out.push('  # ' + r.error);
    else out.push('  uses: ' + r.action + '@' + (r.pin || r.ref) + (r.pin && r.ref.toLowerCase() !== r.pin ? ' # ' + r.ref : ''));
    var keys = withKeys(p).filter(function (k) { return ID_RE.test(k); });
    if (keys.length) {
      out.push('  with:');
      keys.forEach(function (k) { out.push('    ' + yamlKey(k) + ': ' + yamlValue(p['with'][k], 4)); });
    }
    return out.join('\n');
  }
  // The checks of one Use an action block. add(level, text) gets each problem.
  function actionChecks(p, add, where) {
    var r = actionRef(p), id = oneLine(p.stepId), meta = p.meta, inputs = meta ? meta.inputs : {};
    if (r.error) add('error', r.error);
    else if (!r.pin) add('warn', 'Not pinned to a commit. Click Load to pin it.');
    if (id && !ID_RE.test(id)) add('error', 'Step id: use letters, digits, - and _, starting with a letter or _.');
    var nameIssue = exprIssue(actionName(p), where);
    if (nameIssue.level) add('warn', exprText('Step name', nameIssue, where));
    // GitHub does not tell input names apart by case.
    var low = Object.create(null);
    Object.keys(inputs).forEach(function (k) { low[k.toLowerCase()] = k; });
    var keys = withKeys(p), seen = Object.create(null);
    // The script input of actions/github-script is code that runs, like a command.
    var script = r.action.toLowerCase() === 'actions/github-script';
    var runWhere = copyWhere(where, { run: true });
    keys.forEach(function (k) {
      if (!ID_RE.test(k)) { add('error', 'Input "' + oneLine(k) + '": a name can use letters, digits, - and _, starting with a letter or _.'); return; }
      if (seen[k.toLowerCase()]) { add('error', 'Input ' + k + ' is there twice. Names do not care about case.'); return; }
      seen[k.toLowerCase()] = true;
      var def = own(low, k.toLowerCase()) ? inputs[low[k.toLowerCase()]] : null;
      if (meta && !def) add('warn', 'The action has no input named ' + k + '.');
      else if (def && oneLine(def.deprecated)) add('warn', 'Input ' + k + ' will go away. The action says: ' + oneLine(def.deprecated));
      var w = script && k.toLowerCase() === 'script' ? runWhere : where, issue = exprIssue(p['with'][k], w);
      if (issue.level) add('warn', exprText('Input ' + k, issue, w));
      if (issue.unsafe) add('warn', 'Input ' + k + SCRIPT_UNSAFE);
    });
    Object.keys(inputs).forEach(function (k) {
      if (inputs[k].required && !clean(inputs[k]['default']).trim() && !seen[k.toLowerCase()]) add('warn', 'Add a value for ' + k + ': the action needs it.');
    });
    if (!meta && !r.error) add('info', 'Load the action to see its inputs.');
    if (!p.needs.length && !p.gives.length) add('info', 'The builder cannot see what this action does. Tick what it needs and gives.');
  }
  // A where (see exprIssue) with some parts changed.
  function copyWhere(where, extra) {
    var o = {};
    Object.keys(where).forEach(function (k) { o[k] = where[k]; });
    Object.keys(extra).forEach(function (k) { o[k] = extra[k]; });
    return o;
  }
  // Does block n do real work in its job, not only set things up?
  function doesWork(n) {
    var b = BLOCKS[n.type];
    return b.doesWork ? b.doesWork(props(n)) : !!b.needsCode;
  }

  // Is `type` one of the blocks? Not a name that every object has, such as toString.
  function known(type) { return Object.prototype.hasOwnProperty.call(BLOCKS, type); }
  function io(node) {
    var b = known(node.type) && BLOCKS[node.type];
    return b && b.io ? b.io(props(node)) : { needs: [], gives: [] };
  }
  function testCmd(p) { return clean(p.command).trim() ? p.command : TEST_CMD[p.language] || TEST_CMD.node; }
  function longList(ts) {
    var names = ts.map(function (t) { return TYPES[t].long; });
    return names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names[0];
  }

  // Which language a setup block installs, and which language a command uses.
  var SETUP_LANG = { setupNode: 'node', setupPython: 'python', setupJava: 'java', setupGo: 'go' };
  var LANG_NAME = { node: 'Node.js', python: 'Python', java: 'Java', go: 'Go' };
  var TEST_CMD = { node: 'npm test', python: 'python -m pytest', java: 'mvn -B test', go: 'go test ./...' };
  function toolOf(cmd) {
    var w = (clean(cmd).trim().split(/\s+/)[0] || '').replace(/^\.\//, '');
    if (/^(npm|npx|node|yarn|pnpm)$/.test(w)) return 'node';
    if (/^(python3?|pytest|pip3?|uv|tox|poetry)$/.test(w)) return 'python';
    if (/^(mvn|mvnw|gradle|gradlew|java)$/.test(w)) return 'java';
    if (/^go$/.test(w)) return 'go';
    return '';
  }
  // The language set up above `fromId` in its job (the nearest setup block wins), for a new
  // Run tests that goes right after `fromId`. The walk stops where the job starts: where lines
  // split or meet, or after a big block.
  function suggestLang(graph, fromId) {
    var ix = index(graph), id = fromId, guard = 0;
    var first = ix.byId[fromId];
    // With 2 or more lines out, the new block starts a branch of its own: a new job.
    if (!first || BLOCKS[first.type].kind !== 'step' || ix.outs[fromId].length > 1) return 'node';
    // A block that Start reaches: walk up its job, as compile() builds it.
    var a = analyze(graph), job = a.jobOf[fromId] && a.jobOf[fromId].job;
    if (job) {
      for (var i = job.steps.indexOf(fromId); i >= 0; i--) {
        if (SETUP_LANG[ix.byId[job.steps[i]].type]) return SETUP_LANG[ix.byId[job.steps[i]].type];
      }
      return 'node';
    }
    if (a.reach[fromId]) return 'node';
    // A loose block: walk up its own chain.
    while (id && guard++ < 200) {
      var n = ix.byId[id];
      if (!n) break;
      if (SETUP_LANG[n.type]) return SETUP_LANG[n.type];
      if (BLOCKS[n.type].kind !== 'step' || ix.ins[id].length !== 1) break;
      var up = ix.ins[id][0];
      if (!ix.byId[up] || BLOCKS[ix.byId[up].type].kind !== 'step' || ix.outs[up].length !== 1) break;
      id = up;
    }
    return 'node';
  }

  var PALETTE = [
    { title: 'Start', items: ['start'] },
    { title: 'Small blocks', items: ['checkout', 'setupNode', 'setupPython', 'setupJava', 'setupGo', 'npmCi', 'runTests', 'runCommand', 'useAction'] },
    { title: 'Big blocks', items: ['npmPublish'] }
  ];

  function defaults(type) {
    var p = BLOCKS[type].norm ? BLOCKS[type].norm({}) : {};
    BLOCKS[type].fields.forEach(function (f) { p[f.key] = f.def; });
    return p;
  }
  // A block's settings: saved values where they fit the field, defaults otherwise.
  function props(node) {
    var p = defaults(node.type), own = isObj(node.props) ? node.props : {};
    if (BLOCKS[node.type].norm) p = BLOCKS[node.type].norm(own);
    BLOCKS[node.type].fields.forEach(function (f) {
      if (!(f.key in own)) return;
      var v = own[f.key];
      if (f.type === 'check') p[f.key] = v === true;
      else if (f.type === 'select') { if (f.options.indexOf(v) >= 0) p[f.key] = v; }
      else if (typeof v === 'string') p[f.key] = v;
    });
    if (typeof own.jobName === 'string') p.jobName = own.jobName;
    return p;
  }
  // A plain object: not null, not a list.
  function isObj(x) { return !!x && typeof x === 'object' && !Array.isArray(x); }
  // Give every block settings it can keep: a saved props that is not a plain object becomes {}.
  // Give every Run tests a saved language, so it does not change when the user edits the
  // command. A Run tests saved before it had a language takes it from its command.
  // Give every Use an action its settings in the shape normAction makes.
  // Changes the graph in place and returns it.
  function migrate(graph) {
    (graph && graph.nodes || []).forEach(function (n) {
      if (!n || typeof n !== 'object') return;
      if (!isObj(n.props)) n.props = {};
      if (n.type === 'useAction') {
        var jobName = n.props.jobName;
        n.props = normAction(n.props);
        if (typeof jobName === 'string') n.props.jobName = jobName;
        return;
      }
      if (n.type !== 'runTests') return;
      if ('language' in n.props) return;
      var cmd = typeof n.props.command === 'string' ? n.props.command : '';
      n.props.language = toolOf(cmd) || 'node';
    });
    return graph;
  }

  // Layout grid: room for one block and the lines between blocks.
  var STEP_X = 248, STEP_Y = 128;

  // ---------- graph order ----------
  function index(graph) {
    var byId = {}, ins = {}, outs = {};
    graph.nodes.forEach(function (n) { byId[n.id] = n; ins[n.id] = []; outs[n.id] = []; });
    graph.edges.forEach(function (e) {
      if (byId[e.from] && byId[e.to]) { outs[e.from].push(e.to); ins[e.to].push(e.from); }
    });
    return { byId: byId, ins: ins, outs: outs };
  }
  // Kahn's order over the blocks in `only` (all blocks when it is not given); lines from
  // other blocks are not counted. Blocks left over are on a loop (cycle) or run after one
  // (after). rest is both, in graph order.
  function order(graph, ix, only) {
    var ids = graph.nodes.map(function (n) { return n.id; }).filter(function (id) { return !only || only[id]; });
    var inSet = {};
    ids.forEach(function (id) { inSet[id] = true; });
    var deg = {}, queue = [], out = [], done = {};
    ids.forEach(function (id) {
      deg[id] = ix.ins[id].filter(function (p) { return inSet[p]; }).length;
      if (!deg[id]) queue.push(id);
    });
    while (queue.length) {
      var id = queue.shift();
      out.push(id);
      done[id] = true;
      ix.outs[id].forEach(function (t) { if (inSet[t] && --deg[t] === 0) queue.push(t); });
    }
    var rest = ids.filter(function (id) { return !done[id]; });
    var onLoop = loopMembers(rest, ix, inSet);
    return {
      order: out, rest: rest,
      cycle: rest.filter(function (id) { return onLoop[id]; }),
      after: rest.filter(function (id) { return !onLoop[id]; })
    };
  }
  // The blocks really on a loop: a group that all reach each other (more than one block),
  // or a block with a line to itself (Tarjan's strongly connected components).
  function loopMembers(ids, ix, inSet) {
    var idx = {}, low = {}, onStack = {}, stack = [], n = 0, member = {};
    var mine = {};
    ids.forEach(function (id) { mine[id] = true; });
    function visit(v) {
      idx[v] = low[v] = n++;
      stack.push(v); onStack[v] = true;
      ix.outs[v].forEach(function (w) {
        if (!mine[w] || !inSet[w]) return;
        if (idx[w] == null) { visit(w); low[v] = Math.min(low[v], low[w]); }
        else if (onStack[w]) low[v] = Math.min(low[v], idx[w]);
      });
      if (low[v] === idx[v]) {
        var group = [], w;
        do { w = stack.pop(); onStack[w] = false; group.push(w); } while (w !== v);
        if (group.length > 1 || ix.outs[v].indexOf(v) >= 0) group.forEach(function (x) { member[x] = true; });
      }
    }
    ids.forEach(function (id) { if (idx[id] == null) visit(id); });
    return member;
  }
  // Would an edge from -> to make a loop? True when `from` is reachable from `to`.
  function wouldLoop(graph, from, to) {
    if (from === to) return true;
    var ix = index(graph), seen = {}, stack = [to];
    while (stack.length) {
      var id = stack.pop();
      if (id === from) return true;
      if (seen[id]) continue;
      seen[id] = true;
      stack.push.apply(stack, ix.outs[id] || []);
    }
    return false;
  }
  // ---------- jobs ----------
  // Which blocks Start reaches, and how they group into jobs. A small block joins the job
  // of the block before it when that is the only block before it and it has no other block
  // after it. Otherwise it starts a job. Used by compile() and by the type checks.
  function analyze(graph) {
    var ix = index(graph);
    var starts = graph.nodes.filter(function (n) { return known(n.type) && BLOCKS[n.type].kind === 'start'; });
    var a = { ix: ix, starts: starts, start: starts[0] || null, ord: order(graph, ix), reach: {}, npmNodes: [], npm: null, jobs: [], jobOf: {}, loop: [], afterLoop: [] };
    if (!a.start) return a;
    var reach = a.reach, stack = [a.start.id];
    while (stack.length) {
      var id = stack.pop();
      // A block of an unknown type is left out, and so are the blocks after it.
      if (reach[id] || !known(ix.byId[id].type)) continue;
      reach[id] = true;
      stack.push.apply(stack, ix.outs[id]);
    }
    // The job order counts only blocks Start reaches, so a loop that Start does not reach
    // cannot hold up the jobs. Blocks on a reached loop, and blocks after one, are left out.
    var rord = order(graph, ix, reach);
    a.loop = rord.cycle;
    a.afterLoop = rord.after;
    a.npmNodes = graph.nodes.filter(function (n) { return n.type === 'npmPublish' && reach[n.id]; });
    var npm = a.npm = a.npmNodes[0] || null;
    var jobs = a.jobs, jobOf = a.jobOf, start = a.start;
    function isStep(id) { return BLOCKS[ix.byId[id].type].kind === 'step'; }
    // The jobs this block waits for: the job of each block before it.
    function upstream(id) {
      var need = [];
      ix.ins[id].forEach(function (p) {
        if (!reach[p] || p === start.id || !jobOf[p]) return;
        if (need.indexOf(jobOf[p].job) < 0) need.push(jobOf[p].job);
      });
      return need;
    }
    rord.order.forEach(function (id) {
      var n = ix.byId[id], b = BLOCKS[n.type];
      if (!reach[id] || !b || b.kind === 'start') return;
      if (b.kind === 'jobs') {
        if (n !== npm) return;
        var first = 'npm-' + DATA.npm.jobs[0].id, last = 'npm-' + DATA.npm.jobs[DATA.npm.jobs.length - 1].id;
        var job = { id: first, last: last, kind: 'npm', node: id, needs: upstream(id), label: '2 jobs' };
        jobs.push(job);
        jobOf[id] = { job: job };
        return;
      }
      var ins = ix.ins[id].filter(function (p) { return reach[p]; });
      var p0 = ins[0];
      if (ins.length === 1 && isStep(p0) && ix.outs[p0].filter(function (t) { return reach[t]; }).length === 1 && jobOf[p0]) {
        jobOf[id] = jobOf[p0];
        jobOf[id].job.steps.push(id);
        return;
      }
      var j2 = { kind: 'steps', head: id, steps: [id], needs: upstream(id) };
      jobs.push(j2);
      jobOf[id] = { job: j2 };
    });
    return a;
  }

  // Type checks: for each block in a job, what it needs that is not there (missing), what it
  // gives that is already there (dup), and a command that uses a language not set up (tool).
  function typeIssues(a) {
    var out = {}, after = [];
    function gatesAfter(j) {
      var i = after.indexOf(j);
      if (i >= 0) return after[i]._gates;
      var g = gatesIn(j);
      (j.kind === 'npm' ? ['published'] : j.steps.reduce(function (acc, s) { return acc.concat(io(a.ix.byId[s]).gives); }, []))
        .forEach(function (t) { if (TYPES[t].gate) g[t] = true; });
      j._gates = g; after.push(j);
      return g;
    }
    function gatesIn(j) {
      var g = {};
      j.needs.forEach(function (n) { var x = gatesAfter(n); Object.keys(x).forEach(function (t) { g[t] = true; }); });
      return g;
    }
    a.jobs.forEach(function (j) {
      if (j.kind !== 'steps') return;
      var avail = gatesIn(j);
      // A job after another block, not right after Start: it is a new job on a fresh machine.
      // why: 'npm' when it starts because it comes after Publish to npm, else 'split'.
      var ups = a.ix.ins[j.head].filter(function (q) { return a.reach[q]; });
      var fresh = ups.some(function (q) { return BLOCKS[a.ix.byId[q].type].kind !== 'start'; });
      var why = ups.length === 1 && BLOCKS[a.ix.byId[ups[0]].type].kind === 'jobs' ? 'npm' : 'split';
      j.steps.forEach(function (s) {
        var n = a.ix.byId[s], x = io(n), p = props(n);
        var missing = x.needs.filter(function (t) { return !avail[t]; });
        var dup = x.gives.filter(function (t) { return !TYPES[t].gate && avail[t]; });
        var cmd = n.type === 'runTests' ? testCmd(p) : n.type === 'runCommand' ? p.command : '';
        var tool = toolOf(cmd);
        out[s] = { needs: x.needs, gives: x.gives, missing: missing, dup: dup, fresh: fresh, why: why, tool: tool && !avail[tool] && !missing.length ? tool : '' };
        x.gives.forEach(function (t) { avail[t] = true; });
      });
    });
    a.jobs.forEach(function (j) {
      if (j.kind === 'npm') out[j.node] = { needs: [], gives: ['published'], missing: [], dup: [], fresh: false, tool: '' };
    });
    return out;
  }
  var FRESH_WHY = {
    split: ' in this job: it is a new job (lines split or meet above it), and a new job runs on a fresh machine.',
    npm: ' in this job: it comes after Publish to npm, so it is a new job on a fresh machine.'
  };
  function missingText(ts, fresh, why) {
    var from = [];
    ts.forEach(function (x) { if (from.indexOf(TYPES[x].from) < 0) from.push(TYPES[x].from); });
    return 'Needs ' + longList(ts) + '. Add ' + from.join(', then ') + ' above it' + (fresh ? FRESH_WHY[why] || FRESH_WHY.split : '.');
  }
  function issueText(n, t) {
    if (t.missing.length) return missingText(t.missing, t.fresh, t.why);
    if (t.dup.length) return 'Gives ' + longList(t.dup) + ', but a block above already did. Remove one.';
    return '';
  }
  // ---------- ${{ }} in text fields ----------
  // The builder fully checks the simple parts: the syntax, the names, the properties it
  // knows and how many values each function takes. A problem there means GitHub rejects
  // the file. What it cannot check fully gets a soft warning instead.
  // Where a field goes decides what ${{ }} can use there.
  var STEP_CTX = ['github', 'needs', 'strategy', 'matrix', 'job', 'runner', 'env', 'vars', 'secrets', 'steps', 'inputs'];
  var JOB_NAME_CTX = ['github', 'needs', 'strategy', 'matrix', 'vars', 'inputs'];
  // The properties the builder knows. Others get the soft warning.
  var CTX_PROPS = {
    github: ('action action_path action_ref action_repository action_status actor actor_id api_url artifact_cache_size_limit ' +
      'base_ref env event event_name event_path graphql_url head_ref job output path ref ref_name ref_protected ref_type ' +
      'repository repository_id repository_owner repository_owner_id repository_visibility repositoryurl retention_days ' +
      'run_attempt run_id run_number secret_source server_url sha state step_summary token triggering_actor workflow ' +
      'workflow_ref workflow_sha workspace').split(' '),
    runner: ['arch', 'debug', 'environment', 'name', 'os', 'temp', 'tool_cache'],
    job: ['status', 'check_run_id'],
    strategy: ['fail-fast', 'job-index', 'job-total', 'max-parallel']
  };
  // Functions: [fewest values, most values, where they work: 'if' only in if:, 'step' only in a step].
  var EXPR_FUNCS = {
    contains: [2, 2], startswith: [2, 2], endswith: [2, 2], format: [1, Infinity], join: [1, 2],
    tojson: [1, 1], fromjson: [1, 1], hashfiles: [1, Infinity, 'step'], 'case': [3, Infinity],
    success: [0, 0, 'if'], always: [0, 0, 'if'], cancelled: [0, 0, 'if'], failure: [0, 0, 'if']
  };
  // The inputs of the by-hand trigger, when Publish to npm adds it, and the type of each value:
  // a boolean input gives true or false, a number input a number, the others text.
  var NPM_INPUTS = [], INPUT_T = {};
  String(DATA.npm.dispatchInputs).split(/\n(?=[A-Za-z_])/).forEach(function (part) {
    var m = /^([A-Za-z_][\w-]*):/.exec(part);
    if (!m) return;
    var name = m[1].toLowerCase(), ty = (/^\s+type:\s*['"]?(\w+)/m.exec(part) || [])[1];
    NPM_INPUTS.push(name);
    INPUT_T[name] = ty === 'boolean' ? 'bool' : ty === 'number' ? 'num' : 'str';
  });
  // A number may not start with 0 unless it is 0 (01 does not read).
  var TOKEN = /\s+|'(?:[^']|'')*'|-?0x[0-9a-fA-F]+|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|[A-Za-z_][\w-]*|==|!=|<=|>=|&&|\|\||[<>!.,()[\]*]/y;

  // Check each ${{ }} in a text field. where: { ctx: the names that work here, inputs: input
  // names or null, step: true in a step, run: true in a command, use: the names to suggest,
  // steps: { id: output names, or null when not known } for the steps above with an id }.
  // Returns { level, here, unsafe }. level: '' (fine), 'soft' (the builder cannot check it),
  // 'bad' (GitHub cannot read it) or 'open' (a ${{ with no }}). here: a name GitHub knows but
  // not in this field. unsafe: text from github.event or github.head_ref goes into a command.
  function exprIssue(text, where) {
    var s = clean(text), at = 0, res = { level: '', here: '', unsafe: false };
    var RANK = { '': 0, soft: 1, bad: 2 };
    while ((at = s.indexOf('${{', at)) >= 0) {
      var toks = [], i = at + 3, end = -1, lexBad = false;
      while (i < s.length) {
        if (s.slice(i, i + 2) === '}}') { end = i + 2; break; }
        if (s.slice(i, i + 3) === '${{') break;
        TOKEN.lastIndex = i;
        var m = TOKEN.exec(s);
        if (!m) { lexBad = true; break; }
        if (!/^\s/.test(m[0])) toks.push(m[0]);
        i += m[0].length;
      }
      var r = { level: 'bad', here: '', unsafe: false };
      if (lexBad) {
        // Go on after its }}, to find a ${{ with no }} further on.
        end = s.indexOf('}}', i);
        if (end >= 0 && s.slice(at + 3, end).indexOf('${{') < 0) end += 2;
        else end = -1;
      } else if (end >= 0) r = checkExpr(toks, where);
      if (end < 0) return { level: 'open', here: '', unsafe: false };
      if (RANK[r.level] > RANK[res.level]) res.level = r.level;
      if (r.here && !res.here) res.here = r.here;
      if (r.unsafe) res.unsafe = true;
      at = end;
    }
    return res;
  }
  // Read the tokens of one expression. Values: { t: 'str' | 'num' | 'bool' | 'null' | 'obj' |
  // 'arr' | 'any', ctx: which context it is, lit: the text of a string literal, unsafe }.
  function checkExpr(toks, where) {
    var p = 0, out = { level: '', here: '', unsafe: false };
    function soft() { if (!out.level) out.level = 'soft'; }
    function fail(here) { throw { exprBad: true, here: here || '' }; }
    function eat(t) { if (toks[p] === t) { p++; return true; } return false; }
    // a || b and a && b give one of the two. mixed: one of them may be an object or a list.
    function either(l, r) { return { t: l.t === r.t ? l.t : 'any', unsafe: l.unsafe || r.unsafe, mixed: l.t !== r.t && (many(l) || many(r) || l.mixed || r.mixed) }; }
    function orExpr() { var l = andExpr(); while (eat('||')) l = either(l, andExpr()); return l; }
    function andExpr() { var l = eqExpr(); while (eat('&&')) l = either(l, eqExpr()); return l; }
    // == and != compare any two values, but an object or a list only with its own kind (or null).
    function eqExpr() {
      var l = cmpExpr();
      while (eat('==') || eat('!=')) {
        var r = cmpExpr();
        if ((many(l) || many(r)) && l.t !== r.t && !/^(any|null)$/.test(l.t) && !/^(any|null)$/.test(r.t)) soft();
        l = { t: 'bool', unsafe: l.unsafe || r.unsafe };
      }
      return l;
    }
    function many(v) { return v.t === 'obj' || v.t === 'arr'; }
    // < and > compare numbers or text. Other values: the builder does not check how they compare.
    // A comparison still holds the text it compared, so a command keeps its warning.
    function cmpExpr() {
      var l = unary();
      while (eat('<') || eat('>') || eat('<=') || eat('>=')) {
        var r = unary();
        if (!/^(str|num|any)$/.test(l.t) || !/^(str|num|any)$/.test(r.t) || l.mixed || r.mixed) soft();
        l = { t: 'bool', unsafe: l.unsafe || r.unsafe };
      }
      return l;
    }
    function unary() { if (eat('!')) { var v = unary(); return { t: 'bool', unsafe: v.unsafe }; } return postfix(primary()); }
    function primary() {
      var t = toks[p++];
      if (t == null) fail();
      if (t === '(') { var v = orExpr(); if (!eat(')')) fail(); return v; }
      if (t.charAt(0) === "'") return { t: 'str', lit: t.slice(1, -1).replace(/''/g, "'") };
      if (/^-?\d/.test(t)) return { t: 'num' };
      if (!/^[A-Za-z_]/.test(t)) fail();
      var lw = t.toLowerCase();
      if (toks[p] === '(') { p++; return call(lw); }
      if (/^(true|false|null)$/.test(t)) return { t: t === 'null' ? 'null' : 'bool' };
      if (/^(true|false|null|nan|infinity)$/.test(lw)) { soft(); return { t: 'any' }; }
      if (where.ctx.indexOf(lw) < 0) fail(STEP_CTX.indexOf(lw) >= 0 ? lw : '');
      if (CTX_PROPS[lw]) return { t: 'obj', ctx: lw };
      if (lw === 'env' || lw === 'secrets') return { t: 'obj', ctx: 'map' };
      if (lw === 'vars') return { t: 'obj', ctx: 'vars' };
      if (lw === 'inputs' && where.inputs) return { t: 'obj', ctx: 'inputs' };
      if (lw === 'steps' && where.steps) return { t: 'obj', ctx: 'steps' };
      // matrix, steps, needs, and inputs with no inputs: GitHub knows them, the builder cannot check them.
      soft();
      return { t: 'any' };
    }
    function postfix(v) {
      for (;;) {
        if (eat('.')) {
          var n = toks[p++];
          if (n === '*') v = filter(v);
          else if (n && /^[A-Za-z_]/.test(n)) v = prop(v, n.toLowerCase());
          else fail();
        } else if (eat('[')) {
          if (eat('*')) { soft(); v = filter(v); } else {
            var k = orExpr();
            // Inside [ ] the name must match its case: github['SHA'] is not github.sha.
            if (k.lit != null && k.lit !== k.lit.toLowerCase() && (CTX_PROPS[v.ctx] || v.ctx === 'inputs')) soft();
            // A list takes a number in [ ], not a name.
            if (k.lit != null && v.t === 'arr') soft();
            v = k.lit != null ? prop(v, k.lit.toLowerCase()) : index(v);
          }
          if (!eat(']')) fail();
        } else return v;
      }
    }
    function prop(v, name) {
      var unsafe = !!v.unsafe;
      if (v.ctx === 'github') {
        if (name === 'event') return { t: 'obj', ctx: 'event', unsafe: true };
        if (CTX_PROPS.github.indexOf(name) < 0) { soft(); return { t: 'any' }; }
        return { t: 'str', unsafe: name === 'head_ref' };
      }
      if (v.ctx === 'event') return name === 'inputs' && where.inputs ? { t: 'obj', ctx: 'inputs', unsafe: true } : { t: 'any', unsafe: true };
      // steps.<id>.outputs.<name>, .outcome and .conclusion, for the steps above with an id.
      if (v.ctx === 'steps') {
        if (!own(where.steps, name)) { soft(); return { t: 'any' }; }
        return { t: 'obj', ctx: 'step', outs: where.steps[name] };
      }
      if (v.ctx === 'step') {
        if (name === 'outputs') return { t: 'obj', ctx: 'stepout', outs: v.outs };
        if (name === 'outcome' || name === 'conclusion') return { t: 'str' };
        soft();
        return { t: 'any' };
      }
      if (v.ctx === 'stepout') { if (!v.outs || v.outs.indexOf(name) < 0) soft(); return { t: 'str' }; }
      if (CTX_PROPS[v.ctx]) { if (CTX_PROPS[v.ctx].indexOf(name) < 0) soft(); return { t: 'str' }; }
      if (v.ctx === 'map') return { t: 'str' };
      // A variable name: letters, digits and _, not starting with a digit or with GITHUB_.
      if (v.ctx === 'vars') { if (!/^[a-z_][a-z0-9_]*$/.test(name) || /^github_/.test(name)) soft(); return { t: 'str' }; }
      if (v.ctx === 'inputs') {
        if (where.inputs.indexOf(name) < 0) { soft(); return { t: 'any', unsafe: unsafe }; }
        return { t: INPUT_T[name] || 'any', unsafe: unsafe };
      }
      if (v.t === 'any' || v.t === 'obj') return { t: 'any', unsafe: unsafe };
      if (v.t === 'arr') return { t: 'arr', unsafe: unsafe };
      soft();
      return { t: 'any', unsafe: unsafe };
    }
    function index(v) {
      if (v.t !== 'any' && v.t !== 'arr') soft();
      return { t: 'any', unsafe: v.unsafe };
    }
    function filter(v) {
      // .* needs values that hold objects: env, vars, secrets, runner and the like hold only text.
      if ((v.t !== 'any' && v.t !== 'arr' && v.t !== 'obj') || (v.ctx && v.ctx !== 'github' && v.ctx !== 'event')) soft();
      return { t: 'arr', unsafe: v.unsafe || v.ctx === 'github' };
    }
    function call(lw) {
      var args = [];
      if (!eat(')')) {
        do { args.push(orExpr()); } while (eat(','));
        if (!eat(')')) fail();
      }
      var f = EXPR_FUNCS[lw];
      if (!f || args.length < f[0] || args.length > f[1]) fail();
      if (f[2] === 'if' || (f[2] === 'step' && !where.step)) soft();
      var a0 = args[0] || {}, unsafe = args.some(function (a) { return a.unsafe; });
      // A value that must be text: true, false, null, an object or a list is wrong there.
      function notText(a) { return /^(bool|null|obj|arr)$/.test(a.t); }
      if (/^(startswith|endswith|hashfiles|fromjson)$/.test(lw) && args.some(notText)) soft();
      // contains(text, text) or contains(list, any value).
      if (lw === 'contains' && (/^(bool|null|obj)$/.test(a0.t) || (/^(str|num)$/.test(a0.t) && many(args[1])))) soft();
      // case(test, value, test, value, ..., default): an odd number of values.
      if (lw === 'case') {
        if (args.length % 2 === 0) soft();
        return { t: 'any', unsafe: unsafe };
      }
      if (lw === 'format') {
        if (a0.lit == null || !formatOk(a0.lit, args.length - 1)) soft();
        return { t: 'str', unsafe: unsafe };
      }
      if (lw === 'join') {
        if ((a0.t !== 'arr' && a0.t !== 'any') || (args[1] && notText(args[1]))) soft();
        return { t: 'str', unsafe: unsafe };
      }
      if (lw === 'tojson') return { t: 'str', unsafe: unsafe };
      if (lw === 'fromjson') {
        if (a0.lit == null) return { t: 'any', unsafe: unsafe };
        var j;
        try { j = JSON.parse(a0.lit); } catch (e) { soft(); return { t: 'any' }; }
        return { t: j === null ? 'null' : Array.isArray(j) ? 'arr' : typeof j === 'object' ? 'obj' : typeof j === 'string' ? 'str' : typeof j === 'number' ? 'num' : 'bool' };
      }
      if (lw === 'hashfiles') return { t: 'str', unsafe: unsafe };
      return { t: 'bool' };
    }
    try {
      var v = orExpr();
      if (p < toks.length) fail();
      // An object, a list or null cannot be printed as text.
      if (v.t === 'obj' || v.t === 'arr' || v.t === 'null') soft();
      out.unsafe = !!(where.run && v.unsafe);
    } catch (e) {
      if (!e || !e.exprBad) throw e;
      return { level: 'bad', here: e.here, unsafe: false };
    }
    return out;
  }
  // format('text {0}', a): each {N} needs a value, and each value needs its {N}. {{ and }} are
  // a plain { and }.
  function formatOk(s, n) {
    var seen = {}, i = 0, m;
    while (i < s.length) {
      var two = s.slice(i, i + 2);
      if (two === '{{' || two === '}}') { i += 2; continue; }
      if (s.charAt(i) === '}') return false;
      if (s.charAt(i) === '{') {
        if (!(m = /^\{(\d+)\}/.exec(s.slice(i)))) return false;
        seen[+m[1]] = true;
        i += m[0].length;
        continue;
      }
      i++;
    }
    if (n < 1) return false;
    for (var k = 0; k < n; k++) if (!seen[k]) return false;
    return Object.keys(seen).every(function (x) { return +x < n; });
  }
  function exprText(label, r, where) {
    if (r.level === 'open') return label + ': ${{ needs a closing }}, or GitHub will reject the file.';
    if (r.level === 'bad' && r.here) {
      return label + ': ' + r.here + ' does not work in ${{ }} here.' + (where && where.use ? ' Use ' + where.use + '.' : '') + ' GitHub will reject the file.';
    }
    if (r.level === 'bad') return label + ': GitHub cannot read the text inside ${{ }}. GitHub will reject the file.';
    if (r.level === 'soft') return label + ': The builder cannot check this ${{ }}. Check the file with actionlint.';
    return '';
  }
  var UNSAFE_TEXT = ': github.event and github.head_ref can hold text from anyone. Pass them through env: instead of putting them in the command.';
  var SCRIPT_UNSAFE = ': github.event and github.head_ref can hold text from anyone. Pass them through env: instead of putting them in the script.';
  // Branch, tag and file patterns. '' when the builder sees no problem, else 'expr' (a ${{ }}),
  // 'ref' (a branch or tag name git does not allow), 'glob' ([ ], ?, + or ! used the wrong way)
  // or 'dot' (a file pattern that starts with ./ or ../, or is . or ..).
  // A [ ] set needs a ] and a range that goes up, such as a-z. ? and + act on the letter
  // before them. ! needs text after it. In file patterns \ makes the next letter plain.
  function globIssue(x, ref) {
    if (/\$\{\{/.test(x)) return 'expr';
    var s = x.charAt(0) === '!' ? x.slice(1) : x, plain = '', prev = '';
    if (!s) return 'glob';
    // File patterns start from the top folder of the repository.
    if (!ref && /^\.\.?(\/|$)/.test(s)) return 'dot';
    for (var i = 0; i < s.length; i++) {
      var c = s.charAt(i);
      if (c === '\\') {
        // In a branch or tag name only +, ! and \ can follow a \: the other letters are not allowed in a name.
        if (ref && !/^[+!\\]$/.test(s.charAt(i + 1))) return 'ref';
        i++; plain += 'x'; prev = 'x';
      } else if (c === '[') {
        var members = 0, ranged = false, neg = /[!^]/.test(s.charAt(i + 1));
        var j = neg ? i + 2 : i + 1;
        for (; j < s.length && s.charAt(j) !== ']'; j++) {
          var a = s.charAt(j);
          if (a === '\\' && !ref) a = s.charAt(++j);
          if (s.charAt(j + 1) === '-' && j + 2 < s.length) {
            var b = s.charAt(j + 2);
            if (b === ']') return 'glob';
            if (b === '\\' && !ref) b = s.charAt(j + 3), j++;
            if (b < a) return 'glob';
            j += 2; ranged = true;
          }
          members++;
        }
        // A set of one letter is allowed by GitHub, but linters reject it: write the letter.
        if (j >= s.length || !members || (members === 1 && !ranged && !neg)) return 'glob';
        i = j; plain += 'x'; prev = 'x';
      } else {
        if ((c === '?' || c === '+') && /^$|[*?+]/.test(prev)) return 'glob';
        plain += c; prev = c;
      }
    }
    if (ref && (/[\s:~^]/.test(plain) || /^\//.test(x) || /[/.]$/.test(plain))) return 'ref';
    return '';
  }
  var GATE_TEXT = 'Publish to npm must come after the tests. Move it below Run tests.';
  var SID_TEXT = 'Another step in this job has the same step id';
  var NPM_ONE = 'Use one Publish to npm block per workflow.';

  // Publish to npm must come after every Run tests: each Run tests in a job must be above it.
  // Returns the Run tests blocks that are after it or beside it.
  function gateIssues(a) {
    if (!a.npm) return [];
    var above = {}, stack = a.ix.ins[a.npm.id].slice();
    while (stack.length) {
      var id = stack.pop();
      if (above[id] || !a.reach[id]) continue;
      above[id] = true;
      stack.push.apply(stack, a.ix.ins[id]);
    }
    return Object.keys(a.jobOf).filter(function (id) { return a.ix.byId[id].type === 'runTests' && !above[id]; });
  }
  // Is some Run tests above Publish to npm?
  function testedBeforeNpm(a) {
    var tests = Object.keys(a.jobOf).filter(function (id) { return a.ix.byId[id].type === 'runTests'; }).length;
    return !!a.npm && tests > gateIssues(a).length;
  }

  // The workflow file name, when Publish to npm brings a file of its own with that name. '' otherwise.
  function npmFileClash(a) {
    if (!a.npm || !a.start) return '';
    var name = oneLine(props(a.start).fileName);
    return DATA.npm.files.some(function (f) { return f.path === '.github/workflows/' + name; }) ? name : '';
  }

  // Hard errors of a graph, one key per block and per problem (and per type for type errors),
  // so two graphs can be compared: a change is bad only when it adds a key.
  function hardInfo(graph) {
    var a = analyze(graph), t = typeIssues(a), keys = {};
    function add(id, kind, type) { keys[id + ':' + kind + (type ? ':' + type : '')] = { id: id, kind: kind, type: type || '' }; }
    Object.keys(t).forEach(function (id) {
      t[id].missing.forEach(function (x) { add(id, 'm', x); });
      t[id].dup.forEach(function (x) { add(id, 'd', x); });
    });
    // A Run tests below Publish to npm gets its own key, so moving one there from beside it
    // counts as a new problem.
    var below = {};
    if (a.npm) {
      var st = a.ix.outs[a.npm.id].slice();
      while (st.length) { var b = st.pop(); if (below[b]) continue; below[b] = true; st.push.apply(st, a.ix.outs[b]); }
    }
    gateIssues(a).forEach(function (id) { add(id, below[id] ? 'gatebelow' : 'gate'); });
    if (a.npmNodes.length > 1) a.npmNodes.forEach(function (n) { add(n.id, 'npm2'); });
    if (npmFileClash(a)) add(a.start.id, 'npmfile');
    // Two steps with one id in a job: each of them gets a key.
    a.jobs.forEach(function (j) {
      if (j.kind !== 'steps') return;
      var c = Object.create(null);
      j.steps.forEach(function (s) { var x = stepIdOf(a.ix.byId[s]); if (x) c[x] = (c[x] || 0) + 1; });
      j.steps.forEach(function (s) { var x = stepIdOf(a.ix.byId[s]); if (x && c[x] > 1) add(s, 'sid', x); });
    });
    a.loop.forEach(function (id) { add(id, 'loop'); });
    a.afterLoop.forEach(function (id) { add(id, 'afterloop'); });
    return { a: a, t: t, keys: keys };
  }
  // The first hard error a change brings that the graph did not have, as
  // '<Block title>: <reason>', or '' when there is none. Only the new problems are named.
  // opts.add: the change is a new block '__new' (canAdd wording).
  // opts.npmHook: the change hooks up Publish to npm; it may leave Run tests beside it (not
  // below it) while some Run tests is already above it (the other lines can be drawn next).
  // opts.found: when given, gets the reported block's id and problem kind.
  function newError(before, graph, opts) {
    opts = opts || {};
    var after = hardInfo(graph);
    // Types that a block needed before and gets now.
    var fixed = {};
    Object.keys(before.keys).forEach(function (k) {
      var e = before.keys[k];
      if (e.kind === 'm' && !after.keys[k]) fixed[e.type] = true;
    });
    var fresh = Object.keys(after.keys).filter(function (k) {
      if (before.keys[k]) return false;
      var e = after.keys[k];
      // A block below now gives a type twice because the change gives it higher up, where a
      // block needed it: that is a fix. The message then tells the user to remove the lower one.
      if (e.kind === 'd' && e.id !== '__new' && fixed[e.type]) return false;
      // A Run tests below Publish to npm ('gatebelow') is never let through.
      if (e.kind === 'gate' && opts.npmHook && testedBeforeNpm(after.a)) return false;
      return true;
    }).map(function (k) { return after.keys[k]; });
    if (!fresh.length) return '';
    // Report one block: the one with the most serious new problem; on a tie the new block,
    // else the first.
    var RANK = { npm2: 0, npmfile: 0, loop: 1, afterloop: 2, gatebelow: 3, gate: 3, m: 4, d: 5, sid: 6 };
    var best = fresh.slice().sort(function (x, y) {
      return RANK[x.kind] - RANK[y.kind] || (y.id === '__new') - (x.id === '__new') || fresh.indexOf(x) - fresh.indexOf(y);
    })[0];
    var id = best.id;
    var mine = fresh.filter(function (e) { return e.id === id; });
    function kinds(k) { return mine.filter(function (e) { return e.kind === k; }).map(function (e) { return e.type; }); }
    var n = after.a.ix.byId[id], ty = after.t[id] || {}, isNew = id === '__new', text;
    if (opts.found) { opts.found.id = id; opts.found.kind = best.kind; }
    if (kinds('npm2').length) text = NPM_ONE;
    else if (kinds('npmfile').length) text = 'Publish to npm brings its own ' + npmFileClash(after.a) + '. Pick another file name first.';
    else if (kinds('loop').length) text = 'It is part of a loop. Fix the loop first.';
    else if (kinds('afterloop').length) text = 'It runs after a loop. Fix the loop first.';
    else if (kinds('gate').length || kinds('gatebelow').length) {
      text = !opts.add ? GATE_TEXT : isNew ?
        'Publish to npm must come after the tests, so Run tests cannot go after it or beside it.' :
        'Publish to npm must come after the tests. Add it below Run tests instead.';
    } else if (kinds('m').length) {
      text = opts.add && !isNew ?
        'Adding it here would split the job, so this block would lose ' + longList(kinds('m')) + '.' :
        missingText(kinds('m'), ty.fresh, ty.why);
    } else if (kinds('d').length) {
      text = opts.add && !isNew ?
        'Adding it here gives ' + longList(kinds('d')) + ' twice: this block below already gives it.' :
        'A block above already gives ' + longList(kinds('d')) + '.';
    } else if (kinds('sid').length) {
      text = SID_TEXT + ' (' + kinds('sid')[0] + ').';
    }
    return BLOCKS[n.type].title + ': ' + text;
  }

  // Blocks on a loop anywhere, and blocks that Start reaches after a loop.
  function loopBlocks(graph, ix) {
    var m = {};
    order(graph, ix).cycle.concat(analyze(graph).afterLoop).forEach(function (id) { m[id] = true; });
    return m;
  }
  function canConnect(graph, from, to) {
    var ix = index(graph), a = ix.byId[from], b = ix.byId[to];
    if (!a || !b) return 'That block is not there any more.';
    if (BLOCKS[b.type].kind === 'start') return 'Nothing can run before Start.';
    if (graph.edges.some(function (e) { return e.from === from && e.to === to; })) return 'These blocks are already joined.';
    if (wouldLoop(graph, from, to)) return 'That would make a loop.';
    if (loopBlocks(graph, ix)[from]) return BLOCKS[a.type].title + ': It is part of a loop or runs after one. Fix the loop first.';
    // Types and other hard errors: the new line must not bring a problem that was not there.
    var before = hardInfo(graph), found = {};
    var why = newError(before, { nodes: graph.nodes, edges: graph.edges.concat([{ from: from, to: to }]) }, { npmHook: b.type === 'npmPublish', found: found });
    // Say that the line splits the job only when that is why the block lost a type: it was
    // below `from` in the job of `from`.
    var job = before.a.jobOf[from] && before.a.jobOf[from].job;
    if (why && found.kind === 'm' && BLOCKS[a.type].kind === 'step' && ix.outs[from].length && job && job.steps &&
        job.steps.indexOf(found.id) > job.steps.indexOf(from)) {
      why = BLOCKS[a.type].title + ' already leads to a block, so a second line would split its job. ' + why;
    }
    return why;
  }
  // Does a new block after `after` take over its lines? Only when `after` has at most one line
  // out. With more, the new block starts a branch of its own and the other branches stay.
  function insertTakesOver(graph, after) {
    return graph.edges.filter(function (e) { return e.from === after; }).length <= 1;
  }
  // The nearest spot at height y where a block fits without covering another one, on either side,
  // never left of 0. When the spot straight below is taken, the nearest free x is right next to a
  // block in the way (one column from it) or at 0, so only those are tried. At the same distance the
  // right side wins. skipId: a block to leave out (the one being placed).
  function freeSpot(graph, x, y, skipId) {
    x = Math.max(0, +x || 0); y = +y || 0;
    var row = (graph && graph.nodes || []).filter(function (o) { return o && o.id !== skipId && Math.abs((+o.y || 0) - y) < STEP_Y; });
    function free(cx) { return cx >= 0 && !row.some(function (o) { return Math.abs((+o.x || 0) - cx) < STEP_X; }); }
    if (free(x)) return { x: x, y: y };
    var best = null;
    [0].concat.apply([0], row.map(function (o) { return [(+o.x || 0) - STEP_X, (+o.x || 0) + STEP_X]; })).forEach(function (cx) {
      if (!free(cx)) return;
      var d = Math.abs(cx - x), bd = best == null ? Infinity : Math.abs(best - x);
      if (d < bd || (d === bd && cx > best)) best = cx;
    });
    return { x: best, y: y };
  }
  // Put a new block right after block `after`. When `after` has one line out (or none), the
  // new block goes into the chain: that line now leaves the new block. Otherwise the new block
  // is a new branch, placed where no block is. Returns the new graph; `n` is used as it is.
  function insertAfter(graph, n, after) {
    if (insertTakesOver(graph, after)) {
      var edges = graph.edges.map(function (e) { return e.from === after ? { from: n.id, to: e.to } : e; });
      return { nodes: graph.nodes.concat([n]), edges: edges.concat([{ from: after, to: n.id }]) };
    }
    var p = graph.nodes.filter(function (o) { return o.id === after; })[0];
    if (p) {
      var at = freeSpot(graph, p.x || 0, (p.y || 0) + STEP_Y, n.id);
      n.x = at.x; n.y = at.y;
    }
    return { nodes: graph.nodes.concat([n]), edges: graph.edges.concat([{ from: after, to: n.id }]) };
  }
  // Can a new block of `type` go right after block `after`? '' when it can, else the reason.
  function canAdd(graph, type, after, extra) {
    var n = { id: '__new', type: type, x: 0, y: 0, props: extra || {} };
    if (BLOCKS[type].kind === 'start') return '';
    if (type === 'npmPublish' && graph.nodes.some(function (o) { return o.type === 'npmPublish'; })) return NPM_ONE;
    var ix = index(graph), p = ix.byId[after];
    if (p && loopBlocks(graph, ix)[after]) return BLOCKS[p.type].title + ': It is part of a loop or runs after one. Fix the loop first.';
    return newError(hardInfo(graph), insertAfter(graph, n, after), { add: true, npmHook: type === 'npmPublish' });
  }

  // ---------- compile ----------
  function compile(graph) {
    var problems = [];
    function problem(level, text, node) { problems.push({ level: level, text: text, node: node || null }); }

    var a = analyze(graph), ix = a.ix, starts = a.starts;
    graph.nodes.forEach(function (n) { if (!known(n.type)) problem('error', 'Unknown block: ' + n.type, n.id); });
    if (!starts.length) { problem('error', 'Add a Start block: it says when the workflow runs.'); return { problems: problems, files: [], jobOf: {}, heads: {}, types: {}, jobs: [], spans: {} }; }
    if (starts.length > 1) starts.slice(1).forEach(function (n) { problem('error', 'Use one Start block. Remove this one.', n.id); });
    var start = starts[0], sp = props(start);

    var ord = a.ord, reach = a.reach;
    ord.cycle.forEach(function (id) { problem('error', 'This block is part of a loop. Remove one of the lines.', id); });
    a.afterLoop.forEach(function (id) { problem('warn', 'Runs after a loop, so it is left out. Fix the loop above first.', id); });

    // Blocks that Start reaches. The rest are left out of the file.
    graph.nodes.forEach(function (n) {
      if (!reach[n.id] && known(n.type) && BLOCKS[n.type].kind !== 'start') problem('warn', 'Not joined to Start, so it is left out. Draw a line to it from a block above.', n.id);
    });
    if (a.npmNodes.length > 1) a.npmNodes.slice(1).forEach(function (n) { problem('error', NPM_ONE, n.id); });
    var npm = a.npm;
    gateIssues(a).forEach(function (id) { problem('error', GATE_TEXT, id); });

    // ---- events ----
    var fileName = oneLine(sp.fileName);
    if (!/^[A-Za-z0-9._-]+\.ya?ml$/.test(fileName)) problem('error', 'File name: use letters, digits, dots, dashes or underscores, ending in .yml.', start.id);
    var branches = list(oneLine(sp.branches)), tags = list(oneLine(sp.tags)), paths = list(oneLine(sp.paths));
    if (npmFileClash(a)) problem('error', 'File name: Publish to npm brings its own ' + fileName + '. Pick another name.', start.id);
    // Pattern checks: one message per kind of problem, naming the first pattern that has it.
    var refs = (sp.onPush ? branches : []).concat(sp.onTag ? tags : []);
    var found = {};
    refs.map(function (x) { return [x, true]; }).concat((sp.onPush || sp.onTag ? paths : []).map(function (x) { return [x, false]; }))
      .forEach(function (e) { var k = globIssue(e[0], e[1]); if (k && !found[k]) found[k] = e[0]; });
    if (found.expr) problem('warn', 'Branch, tag and file patterns cannot use ${{ }}.', start.id);
    if (found.ref) problem('warn', 'Branch and tag names cannot hold spaces, :, ~, ^ or \\, start with /, or end with / or a dot. Check "' + found.ref + '".', start.id);
    if (found.glob) problem('warn', 'The pattern "' + found.glob + '" uses [ ], ?, + or ! the wrong way.', start.id);
    if (found.dot) problem('warn', 'File patterns start at the top of your repository, so they cannot start with ./ or ../. Check "' + found.dot + '".', start.id);
    if (/\$\{\{/.test(oneLine(sp.workflowName))) problem('warn', 'Workflow name: ${{ }} does not work here.', start.id);
    if (sp.onPush && !branches.length) problem('error', 'Add at least one branch, or untick the push trigger.', start.id);
    if (sp.onTag && !tags.length) problem('error', 'Add a tag pattern, or untick the tag trigger.', start.id);
    var manual = !!sp.onManual;
    if (npm) {
      if (!manual) { manual = true; problem('info', 'Publish to npm adds the by-hand trigger with a dry run box: its jobs use it.', npm.id); }
      if (paths.length) {
        DATA.npm.pushPaths.forEach(function (p) { if (paths.indexOf(p) < 0) paths.push(p); });
      }
      if (!sp.onPush) problem('warn', 'Publish to npm publishes on a push to your default branch. With no push trigger it only runs by hand.', npm.id);
      if (sp.onTag && !sp.onPush) problem('warn', 'Publish to npm does not run on tags: it runs only on your default branch.', npm.id);
    }
    if (paths.length && sp.onTag) problem('info', 'The file list is not checked for tag pushes: every matching tag runs the workflow.', start.id);
    if (!sp.onPush && !sp.onTag && !sp.onPR && !manual) problem('error', 'Pick at least one trigger.', start.id);

    var on = [];
    if (sp.onPush || sp.onTag) {
      on.push('  push:');
      if (sp.onPush && branches.length) on.push('    branches: ' + flowList(branches));
      if (sp.onTag && tags.length) on.push('    tags: ' + flowList(tags));
      if (paths.length) on.push('    paths: ' + flowList(paths));
    }
    if (sp.onPR) on.push('  pull_request:');
    if (manual) {
      on.push('  workflow_dispatch:');
      if (npm) on.push('    inputs:', pad(DATA.npm.dispatchInputs, 6));
    }

    // ---- jobs ----
    var jobs = a.jobs, jobOf = a.jobOf, types = typeIssues(a);
    var inputs = npm ? NPM_INPUTS : null;
    var stepWhere = { ctx: STEP_CTX, inputs: inputs, step: true };
    var runWhere = { ctx: STEP_CTX, inputs: inputs, step: true, run: true };
    var nameWhere = { ctx: JOB_NAME_CTX, inputs: inputs, use: npm ? 'github, vars or inputs' : 'github or vars' };
    function lastId(j) { return j.kind === 'npm' ? j.last : j.id; }
    var takenIds = {};
    if (npm) DATA.npm.jobs.forEach(function (j) { takenIds['npm-' + j.id] = true; });
    // Names and ids for step jobs, now that each job knows its steps.
    var count = 0, usedNames = {};
    jobs.forEach(function (j) {
      if (j.kind !== 'steps') return;
      count++;
      var head = props(ix.byId[j.head]);
      var name = oneLine(head.jobName);
      var nameIssue = exprIssue(name, nameWhere);
      if (nameIssue.level) problem('warn', exprText('Job name', nameIssue, nameWhere), j.head);
      if (!name) {
        var stepTypes = j.steps.map(function (s) { return ix.byId[s].type; });
        var cmd = j.steps.filter(function (s) { return ix.byId[s].type === 'runCommand'; })[0];
        name = stepTypes.indexOf('runTests') >= 0 ? 'Test' : cmd ? oneLine(props(ix.byId[cmd]).name) || 'Job ' + count : 'Job ' + count;
      }
      if (usedNames[name]) { var n2 = 2; while (usedNames[name + ' ' + n2]) n2++; name = name + ' ' + n2; }
      usedNames[name] = true;
      var base = slug(name), jid = base, k = 2;
      while (takenIds[jid]) jid = base + '-' + k++;
      takenIds[jid] = true;
      j.id = jid; j.name = name; j.label = name;
      // Checks for this job.
      if (!j.steps.some(function (s) { return doesWork(ix.byId[s]); })) {
        problem('warn', 'Job "' + name + '" only sets things up and runs nothing. Add Run tests or Run a command after it.', j.steps[j.steps.length - 1]);
      }
      var idCount = Object.create(null);
      j.steps.forEach(function (s) { var x = stepIdOf(ix.byId[s]); if (x) idCount[x] = (idCount[x] || 0) + 1; });
      // The steps above, with their ids, so ${{ steps.<id>.outputs.<name> }} can be checked.
      var above = Object.create(null);
      var stepW = copyWhere(stepWhere, { steps: above }), runW = copyWhere(runWhere, { steps: above });
      j.steps.forEach(function (s) {
        var t = ix.byId[s].type;
        var sp2 = props(ix.byId[s]);
        var ty = types[s];
        if (ty && (ty.missing.length || ty.dup.length)) problem('error', issueText(ix.byId[s], ty), s);
        else if (ty && ty.tool) problem('warn', 'The command uses ' + LANG_NAME[ty.tool] + ', but no block above it in this job sets up ' + LANG_NAME[ty.tool] + '.', s);
        if (t === 'runCommand' && !clean(sp2.command).trim()) problem('error', 'Add a command.', s);
        if (t === 'useAction') {
          var sid = stepIdOf(ix.byId[s]);
          if (sid && idCount[sid] > 1) problem('error', SID_TEXT + ' (' + oneLine(sp2.stepId) + ').', s);
          actionChecks(sp2, function (level, text) { problem(level, text, s); }, stepW);
        }
        if (/^setup/.test(t) && !oneLine(sp2.version)) problem('warn', 'Add a version, or the step installs nothing you chose.', s);
        BLOCKS[t].fields.forEach(function (f) {
          if (typeof sp2[f.key] !== 'string') return;
          // The command of Run tests and Run a command is a shell script.
          var w = f.key === 'command' ? runW : stepW, issue = exprIssue(sp2[f.key], w);
          if (issue.level) problem('warn', exprText(f.label, issue, w), s);
          if (issue.unsafe) problem('warn', f.label + UNSAFE_TEXT, s);
        });
        var sid2 = stepIdOf(ix.byId[s]);
        if (sid2 && !own(above, sid2)) {
          var meta = sp2.meta;
          above[sid2] = meta ? Object.keys(meta.outputs).map(function (o) { return o.toLowerCase(); }) : null;
        }
      });
    });
    // Does a job wait for the npm jobs, directly or through other jobs?
    function afterNpm(j, seen) {
      return j.needs.some(function (n) { return n.kind === 'npm' || (seen.indexOf(n) < 0 && (seen.push(n), afterNpm(n, seen))); });
    }
    jobs.forEach(function (j) {
      if (j.kind === 'steps' && afterNpm(j, [])) {
        problem('info', 'This job runs only when Publish to npm really published: a merge with a new version, or a run by hand with dry run unticked.', j.head);
      }
    });

    // out holds one line per item. spans[id]: the line ranges each block made, so the editor
    // can show a block's own code: [{ file, from, to, step }], 0-based, to not included. The first
    // block of a job also holds the job's own lines (its name, runs-on, steps:): step is then
    // where its step starts.
    var out = [], spans = {}, mainPath = '.github/workflows/' + (fileName || 'workflow.yml');
    function emit() {
      for (var i = 0; i < arguments.length; i++) out.push.apply(out, String(arguments[i]).split('\n'));
    }
    function span(id, from, step) {
      var sp = { file: mainPath, from: from, to: out.length };
      if (step != null) sp.step = step;
      (spans[id] = spans[id] || []).push(sp);
    }
    emit('name: ' + q(oneLine(sp.workflowName) || 'Workflow'));
    span(start.id, 0);
    emit('');
    emit('# Put this file at .github/workflows/' + fileName + '.');
    if (npm) {
      emit('# npm trusts one workflow file name: keep this one. If you rename the file,');
      emit('# change the trusted publisher on npmjs.com and PUBLISH_WORKFLOW in');
      emit('# npm-setup-card-comment.yml to match.');
      emit('#');
      emit.apply(null, DATA.npm.header);
    }
    emit('');
    var onFrom = out.length;
    emit.apply(null, ['on:'].concat(on));
    span(start.id, onFrom);
    emit('', 'permissions:', '  contents: read');
    if (npm) {
      // Only runs that can publish share the 'release' group. Every other run (a dry run, a pull
      // request, a tag, another branch) queues in a group of its own ref, so it never pushes a
      // waiting merge run out of the queue: GitHub keeps one waiting run per group.
      var key = "(github.ref != format('refs/heads/{0}', github.event.repository.default_branch) || (github.event_name == 'workflow_dispatch' && inputs.dry_run)) && format('other-{0}', github.ref) || 'release'";
      emit('');
      var ccFrom = out.length;
      emit('# One publish at a time. A running publish is never cancelled.',
        '# Runs that cannot publish (dry runs, pull requests, tags) queue on their own,',
        '# so they never push a waiting merge run out of the queue.',
        'concurrency:', '  group: ${{ github.workflow }}-${{ ' + key + ' }}', '  cancel-in-progress: false');
      span(start.id, ccFrom);
    }
    emit('', 'jobs:');
    if (!jobs.length) problem('error', 'Add a block after Start: a job needs at least one step.', start.id);

    jobs.forEach(function (j, i) {
      if (i) emit('');
      if (j.kind === 'npm') {
        var ids = DATA.npm.jobs.map(function (x) { return x.id; }), npmFrom = out.length;
        DATA.npm.jobs.forEach(function (dj, k) {
          var body = dj.body
            .replace(/^(\s*needs:\s*)(.*)$/gm, function (m, a, b) {
              return a + b.replace(/[A-Za-z_][\w-]*/g, function (id) { return ids.indexOf(id) >= 0 ? 'npm-' + id : id; });
            })
            .replace(/needs\.([A-Za-z_][\w-]*)\./g, function (m, b) { return 'needs.npm-' + b + '.'; });
          if (k === 0 && j.needs.length) body = body.replace(/^(    name:.*)$/m, '$1\n    needs: [' + j.needs.map(lastId).join(', ') + ']');
          if (k) emit('');
          emit('  npm-' + dj.id + ':', body);
        });
        span(j.node, npmFrom);
        return;
      }
      var jobFrom = out.length;
      emit('  ' + j.id + ':', '    name: ' + q(j.name));
      if (j.needs.length) emit('    needs: [' + j.needs.map(lastId).join(', ') + ']');
      emit('    runs-on: ubuntu-24.04', '    timeout-minutes: 20', '    permissions:', '      contents: read', '    steps:');
      j.steps.forEach(function (s, k) {
        if (k) emit('');
        var stepFrom = out.length;
        emit(pad(BLOCKS[ix.byId[s].type].step(props(ix.byId[s])), 6));
        if (k) span(s, stepFrom); else span(s, jobFrom, stepFrom);
      });
    });

    var files = [{ path: mainPath, lang: 'yaml', text: out.join('\n') + '\n', main: true }];
    if (npm) {
      DATA.npm.files.forEach(function (f) {
        var text = f.text;
        if (f.workflowNameLine) text = text.replace(f.workflowNameLine, 'PUBLISH_WORKFLOW: ' + fileName);
        files.push({ path: f.path, lang: f.lang, text: text });
      });
    }
    // For the canvas: each block's job (label and colour number) and the blocks that start a job.
    var jobLabels = {}, heads = {};
    Object.keys(jobOf).forEach(function (id) {
      var j = jobOf[id].job;
      jobLabels[id] = { label: j.label, n: jobs.indexOf(j) };
    });
    jobs.forEach(function (j) { if (j.kind === 'steps') heads[j.head] = true; });
    return { problems: problems, files: files, jobOf: jobLabels, heads: heads, types: types, jobs: jobs.map(function (j) { return j.label; }), spans: spans };
  }

  // ---------- templates ----------
  var TEMPLATES = {
    test: {
      title: 'Test on pull requests',
      desc: 'Runs your tests on every pull request.',
      nodes: [['start', { workflowName: 'Test', fileName: 'test.yml', onPR: true, onManual: false }], ['checkout'], ['setupNode'], ['npmCi'], ['runTests']],
      chain: true
    },
    npm: {
      title: 'Publish to npm',
      desc: 'Publishes new versions of your packages to npm.',
      nodes: [['start', { workflowName: 'Publish to npm', fileName: 'npm-publish.yml', paths: '**/package.json' }], ['npmPublish']],
      chain: true
    },
    testNpm: {
      title: 'Test, then publish to npm',
      desc: 'Runs your tests, then publishes new versions to npm.',
      nodes: [['start', { workflowName: 'Release', fileName: 'release.yml', onPR: true }], ['checkout'], ['setupNode'], ['npmCi'], ['runTests'], ['npmPublish']],
      chain: true
    },
    matrix: {
      title: 'Two test jobs side by side',
      desc: 'Runs Node.js and Python tests at the same time.',
      nodes: [['start', { workflowName: 'Test', fileName: 'test.yml', onPR: true }], ['checkout'], ['setupNode'], ['npmCi'], ['runTests'], ['checkout'], ['setupPython'], ['runTests', { language: 'python' }]],
      edges: [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7]]
    }
  };
  function fromTemplate(key) {
    var t = TEMPLATES[key], nodes = [], edges = [];
    t.nodes.forEach(function (n, i) {
      var own = {};
      Object.keys(n[1] || {}).forEach(function (k) { own[k] = n[1][k]; });
      nodes.push({ id: 'n' + (i + 1), type: n[0], x: 0, y: 0, props: own });
    });
    var pairs = t.edges || nodes.slice(1).map(function (_, i) { return [i, i + 1]; });
    pairs.forEach(function (p) { edges.push({ from: nodes[p[0]].id, to: nodes[p[1]].id }); });
    return migrate(layout({ nodes: nodes, edges: edges }));
  }

  // Rows by depth from Start (top to bottom), columns in order inside a row.
  function layout(graph) {
    var ix = index(graph), ord = order(graph, ix), depth = {}, rows = {};
    ord.order.concat(ord.rest).forEach(function (id) {
      var d = 0;
      ix.ins[id].forEach(function (p) { if (depth[p] != null) d = Math.max(d, depth[p] + 1); });
      depth[id] = d;
    });
    // Keep a chain in one column: a node goes in the column of its first parent when that spot is free.
    var used = {}, row = {};
    ord.order.concat(ord.rest).forEach(function (id) {
      var d = depth[id], want = 0, p = ix.ins[id][0];
      if (p != null && row[p] != null) want = row[p];
      used[d] = used[d] || {};
      while (used[d][want]) want++;
      used[d][want] = true;
      row[id] = want;
      rows[d] = Math.max(rows[d] || 0, want + 1);
    });
    graph.nodes.forEach(function (n) { n.x = 40 + row[n.id] * STEP_X; n.y = 40 + depth[n.id] * STEP_Y; });
    return graph;
  }

  // ---------- one block's code ----------
  // The code a block adds to the file, cut from the real compile() output. Each range loses the
  // indent its lines share. The first block of a job also shows the job's lines.
  // result: a compile(graph) result to reuse (optional).
  // Returns { file, path, code, lang, note }, or null when the block is in no job.
  function blockCode(graph, id, result) { return codeOf(graph, id, result, false); }
  // stepOnly: leave out the job's lines, and show only the block's step.
  function codeOf(graph, id, result, stepOnly) {
    var r = result || compile(graph), spans = r.spans && r.spans[id];
    if (!spans || !spans.length) return null;
    var file = r.files.filter(function (f) { return f.path === spans[0].file; })[0];
    if (!file) return null;
    var lines = file.text.split('\n');
    var parts = spans.map(function (sp) {
      var part = lines.slice(stepOnly && sp.step != null ? sp.step : sp.from, sp.to);
      while (part.length && !part[part.length - 1].trim()) part.pop();
      var cut = Math.min.apply(null, part.filter(function (l) { return l.trim(); }).map(function (l) { return /^ */.exec(l)[0].length; }));
      return part.map(function (l) { return l.slice(Math.min(cut, /^ */.exec(l)[0].length)); }).join('\n');
    }).filter(Boolean);
    var node = index(graph).byId[id], note = '';
    if (node && node.type === 'npmPublish') {
      var names = DATA.npm.files.map(function (f) { return f.path.split('/').pop(); });
      note = 'Also adds ' + names.length + ' files: ' + (names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names[0]) + '.';
    }
    return { file: file.path.split('/').pop(), path: file.path, code: parts.join('\n\n'), lang: 'yaml', note: note };
  }
  // The code of a block that is not on the canvas: a small graph with Start, the blocks it needs
  // above it in one job, then the block with `extra` over its defaults. startProps: the settings
  // of the Start on the canvas, so the code names the same file (optional).
  function previewCode(type, extra, startProps) {
    if (!known(type)) return null;
    var own = isObj(extra) ? extra : {};
    var block = { id: 'preview', type: type, x: 0, y: 0, props: own };
    if (BLOCKS[type].kind === 'start') {
      if (!isObj(extra) && isObj(startProps)) block.props = startProps;
      return codeOf({ nodes: [block], edges: [] }, 'preview', null, true);
    }
    // The step block that gives each type, in palette order.
    var giver = {};
    PALETTE.forEach(function (g) {
      g.items.forEach(function (k) {
        if (BLOCKS[k].kind !== 'step') return;
        BLOCKS[k].io(defaults(k)).gives.forEach(function (t) { if (!TYPES[t].gate && !giver[t]) giver[t] = k; });
      });
    });
    var chain = [], seen = {};
    function need(t) {
      var k = giver[t];
      if (!k || seen[k]) return;
      seen[k] = true;
      BLOCKS[k].io(defaults(k)).needs.forEach(need);
      chain.push(k);
    }
    if (BLOCKS[type].kind === 'step') io(block).needs.forEach(need);
    var nodes = [{ id: 'p0', type: 'start', x: 0, y: 0, props: isObj(startProps) ? startProps : {} }].concat(chain.map(function (k, i) {
      return { id: 'p' + (i + 1), type: k, x: 0, y: 0, props: {} };
    }), [block]);
    var edges = nodes.slice(1).map(function (n, i) { return { from: nodes[i].id, to: n.id }; });
    return codeOf({ nodes: nodes, edges: edges }, 'preview', null, true);
  }

  // Split a reason from canAdd or canConnect into the block it is about and the text:
  // '<Block title>: <text>' gives { block: title, text }. Other reasons give { block: '', text }.
  // A canConnect reason may start with '<Title> already leads to a block, so a second line
  // would split its job. ' before that; it is returned in split: true and left out of text.
  function reasonParts(why) {
    var r = { block: '', text: String(why || ''), split: false };
    var m = /^.+? already leads to a block, so a second line would split its job\. /.exec(r.text);
    if (m && Object.keys(BLOCKS).some(function (k) { return m[0].indexOf(BLOCKS[k].title + ' already') === 0; })) { r.split = true; r.text = r.text.slice(m[0].length); }
    Object.keys(BLOCKS).forEach(function (k) {
      var t = BLOCKS[k].title + ': ';
      if (!r.block && r.text.indexOf(t) === 0) { r.block = BLOCKS[k].title; r.text = r.text.slice(t.length); }
    });
    return r;
  }

  var api = {
    BLOCKS: BLOCKS, PALETTE: PALETTE, TEMPLATES: TEMPLATES, known: known, STEP_X: STEP_X, STEP_Y: STEP_Y,
    compile: compile, canConnect: canConnect, wouldLoop: wouldLoop, canAdd: canAdd, insertAfter: insertAfter, insertTakesOver: insertTakesOver,
    defaults: defaults, props: props, migrate: migrate, suggestLang: suggestLang, reasonParts: reasonParts,
    TYPES: TYPES, io: io, NPM_ONE: NPM_ONE,
    fromTemplate: fromTemplate, layout: layout, index: index,
    blockCode: blockCode, previewCode: previewCode, freeSpot: freeSpot
  };
  root.FlowshelfBuilder = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
