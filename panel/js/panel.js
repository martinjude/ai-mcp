/*
 * Illustrator MCP panel: core.
 *
 * Runs a small HTTP server on 127.0.0.1 (CEP gives panels Node.js). MCP servers find it through
 * panel.json in the shared folder (port + random token), POST ExtendScript to /eval, and the panel
 * runs it in Illustrator with evalScript, one job at a time. The panel holds no Illustrator logic:
 * the engine ships with the MCP server and is hot-loaded.
 *
 * This file also exposes window.ILMCP, used by studio.js, agent.js and comments.js: shared state,
 * the server CLI (run with the user's Node from install.json), events and tabs. mascot.js draws Bit from
 * the "mood" events render() emits.
 */
(function () {
  "use strict";

  var PROTOCOL = 1;
  var PREFERRED_PORT = 47820;
  var HEARTBEAT_MS = 1000;
  var CLIENT_FRESH_MS = 10000;
  var MAX_BODY = 64 * 1024 * 1024;
  var MAX_LOG = 200;

  var cep = window.__adobe_cep__;
  var nodeRequire = window.require || (window.cep_node && window.cep_node.require);
  var $ = function (id) { return document.getElementById(id); };

  var state = {
    running: false,
    error: null,
    port: null,
    token: null,
    server: null,
    startedAt: null,
    processed: 0,
    errors: 0,
    busy: null,
    queue: [],
    clients: [],
    sessions: [],
    lastClientActivity: null,
    lastEngine: null,
    lastError: null,
    lastDone: null,
    document: null,
    documentPath: null,
    selection: 0,
    selectionLabel: "",
    artboard: "",
    hostVersion: "?",
    panelVersion: "?",
    testing: false,
    tab: "studio",
    pty: null,
    mascot: null,
    flash: null,
  };

  var listeners = {};
  function on(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); }
  function emit(ev, data) {
    var l = listeners[ev] || [];
    for (var i = 0; i < l.length; i++) { try { l[i](data); } catch (e) { console.error(e); } }
  }

  /* ------------------------------------------------------------------ environment */

  if (!nodeRequire) {
    fatal("Node.js is not available in this panel. Reinstall it with `illustrator-mcp install`.");
    return;
  }
  var fs = nodeRequire("fs");
  var path = nodeRequire("path");
  var os = nodeRequire("os");
  var http = nodeRequire("http");
  var crypto = nodeRequire("crypto");
  var childProcess = nodeRequire("child_process");
  var proc = typeof process !== "undefined" ? process : nodeRequire("process");

  var ROOT = proc.env.ILMCP_HOME ||
    (proc.platform === "win32" ? path.join(proc.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "illustrator-mcp")
      : path.join(os.homedir(), "Library", "Application Support", "illustrator-mcp"));
  /* panel errors go to <shared folder>/panel-errors.log (shown by `illustrator-mcp doctor`) */
  window.addEventListener("error", function (e) {
    try {
      fs.mkdirSync(ROOT, { recursive: true });
      fs.appendFileSync(path.join(ROOT, "panel-errors.log"), new Date().toISOString() + " " + (e.message || e) + " (" + (e.filename || "").split("/").pop() + ":" + e.lineno + ")\n");
    } catch (x) { /* ignore */ }
  });
  var PANEL_FILE = path.join(ROOT, "panel.json");
  var SERVERS_DIR = path.join(ROOT, "servers");
  var SESSIONS_DIR = path.join(ROOT, "sessions");
  var INSTALL_FILE = path.join(ROOT, "install.json");

  var panelDir = (function () {
    var p = decodeURIComponent(window.location.pathname);
    if (proc.platform === "win32" && /^\/[A-Za-z]:/.test(p)) p = p.slice(1);
    return path.dirname(p);
  })();

  try {
    var mf = fs.readFileSync(path.join(panelDir, "CSXS", "manifest.xml"), "utf8");
    var mv = mf.match(/ExtensionBundleVersion="([^"]+)"/);
    if (mv) state.panelVersion = mv[1];
  } catch (e) { /* keep "?" */ }

  try {
    var env = JSON.parse(cep.getHostEnvironment());
    state.hostVersion = env.appVersion || "?";
    applyTheme(env.appSkinInfo);
  } catch (e) { /* not in a host */ }
  if (cep) {
    cep.addEventListener("com.adobe.csxs.events.ThemeColorChanged", function () {
      try { applyTheme(JSON.parse(cep.getHostEnvironment()).appSkinInfo); emit("theme"); } catch (e) { /* ignore */ }
    });
  }

  /* The panel keeps its own palette (panel.css); Illustrator's UI brightness only picks dark or light. */
  function applyTheme(skin) {
    if (!skin || !skin.panelBackgroundColor) return;
    var c = skin.panelBackgroundColor.color;
    var lum = (0.299 * c.red + 0.587 * c.green + 0.114 * c.blue) / 255;
    document.documentElement.classList.toggle("light", lum > 0.55);
  }

  /* Let the panel keep keys Illustrator would otherwise take (Tab, arrows, Esc, Delete, Ctrl-keys) while it has focus. */
  (function registerKeys() {
    if (!cep || !cep.registerKeyEventsInterest) return;
    var keys = [], i, mods = [{}, { shiftKey: true }, { ctrlKey: true }, { altKey: true }, { ctrlKey: true, shiftKey: true }];
    var codes = [];
    if (proc.platform === "darwin") { for (i = 0; i <= 126; i++) codes.push(i); }
    else { for (i = 8; i <= 222; i++) codes.push(i); }
    for (i = 0; i < codes.length; i++) {
      for (var m = 0; m < mods.length; m++) {
        var k = { keyCode: codes[i] };
        for (var p in mods[m]) if (mods[m].hasOwnProperty(p)) k[p] = mods[m][p];
        keys.push(k);
      }
    }
    var cmd = proc.platform === "darwin" ? [0, 8, 9, 7, 40] : [65, 67, 86, 88, 75]; /* A C V X K with Cmd/Ctrl */
    for (i = 0; i < cmd.length; i++) keys.push(proc.platform === "darwin" ? { keyCode: cmd[i], metaKey: true } : { keyCode: cmd[i], ctrlKey: true });
    try { cep.registerKeyEventsInterest(JSON.stringify(keys)); } catch (e) { /* older CEP */ }
  })();

  /* ------------------------------------------------------------------ server CLI */

  function readInstall() {
    try { return JSON.parse(fs.readFileSync(INSTALL_FILE, "utf8")); } catch (e) { return null; }
  }

  /** Where node and the server are: install.json, else the repo this panel is linked from. */
  function serverInfo() {
    var info = readInstall() || {};
    var serverPath = info.serverPath, nodePath = info.nodePath;
    if (!serverPath || !fs.existsSync(serverPath)) {
      try { serverPath = path.join(fs.realpathSync(panelDir), "..", "dist", "index.js"); } catch (e) { serverPath = null; }
    }
    if (!nodePath || !fs.existsSync(nodePath)) {
      var cands = ["/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node"];
      nodePath = null;
      for (var i = 0; i < cands.length; i++) if (fs.existsSync(cands[i])) { nodePath = cands[i]; break; }
    }
    return { nodePath: nodePath, serverPath: serverPath && fs.existsSync(serverPath) ? serverPath : null, features: info.features || [] };
  }

  function childEnv() {
    var e = {};
    for (var k in proc.env) if (proc.env.hasOwnProperty(k)) e[k] = proc.env[k];
    var extra = ["/opt/homebrew/bin", "/usr/local/bin", path.join(os.homedir(), ".local", "bin"), path.join(os.homedir(), ".claude", "local"), "/usr/bin", "/bin", "/usr/sbin", "/sbin"];
    var si = serverInfo();
    if (si.nodePath) extra.unshift(path.dirname(si.nodePath));
    e.PATH = (e.PATH ? e.PATH + path.delimiter : "") + extra.join(path.delimiter);
    if (!e.LANG && !e.LC_ALL) e.LANG = "en_US.UTF-8";
    if (proc.env.ILMCP_HOME) e.ILMCP_HOME = proc.env.ILMCP_HOME;
    return e;
  }

  /**
   * Run `illustrator-mcp <args>` with the user's Node. cb(err, stdout, json): json is the parsed
   * stdout when it is JSON. Asynchronous, so the bridge keeps serving the CLI's own Illustrator calls.
   */
  function cli(args, cb) {
    var si = serverInfo();
    if (!si.nodePath || !si.serverPath) {
      var msg = "Can't find Node or the illustrator-mcp server. Run `node dist/index.js install` in the illustrator-mcp folder.";
      if (cb) setTimeout(function () { cb(new Error(msg), "", null); }, 0);
      return null;
    }
    var out = "", err = "";
    var child;
    try {
      child = childProcess.spawn(si.nodePath, [si.serverPath].concat(args), { cwd: path.dirname(si.serverPath), env: childEnv() });
    } catch (e) {
      if (cb) cb(e, "", null);
      return null;
    }
    child.stdout.on("data", function (d) { out += d; });
    child.stderr.on("data", function (d) { err += d; });
    child.on("error", function (e) { if (cb) { cb(e, out, null); cb = null; } });
    child.on("close", function (code) {
      if (!cb) return;
      var json = null;
      try { json = JSON.parse(out); } catch (e) { /* not JSON */ }
      cb(code === 0 || json ? null : new Error((err || out || "exit code " + code).trim().split("\n").slice(-3).join(" ")), out, json);
      cb = null;
    });
    return child;
  }

  function openPath(p) {
    try { childProcess.spawn(proc.platform === "win32" ? "explorer" : "open", [p], { detached: true, stdio: "ignore" }).unref(); } catch (e) { /* ignore */ }
  }

  /* ------------------------------------------------------------------ ExtendScript */

  function evalScript(script, cb) {
    if (!cep) return cb("EvalScript error.");
    cep.evalScript(script, cb);
  }

  /* Jobs run one at a time; Illustrator's scripting engine is single-threaded anyway. */
  function enqueue(job) {
    state.queue.push(job);
    pump();
  }

  function pump() {
    if (state.busy || !state.queue.length) return;
    var job = state.queue.shift();
    var started = Date.now();
    var finished = false;
    state.busy = { command: job.command, label: job.label || job.command, kind: job.kind || "edit", since: started };
    render();
    var watchdog = setTimeout(function () {
      if (finished) return;
      finished = true;
      job.done({ ok: false, error: { code: "TIMEOUT", message: "Illustrator did not finish \"" + job.command + "\" within " + Math.round(job.timeoutMs / 1000) + "s.", hint: "Illustrator may be showing a dialog or still working. The command may still complete." } });
      addLog(job, false, Date.now() - started, "timed out");
      state.errors++;
      state.lastError = Date.now();
      state.busy = null;
      pump();
    }, job.timeoutMs + 1000);
    evalScript(job.script, function (raw) {
      if (finished) return;
      finished = true;
      clearTimeout(watchdog);
      var ms = Date.now() - started;
      var ok = typeof raw === "string" && raw.indexOf('{"ok":true') === 0;
      var msg = null;
      if (!ok) {
        msg = String(raw).slice(0, 300);
        try { var parsed = JSON.parse(raw); if (parsed && parsed.error) msg = parsed.error.code + ": " + parsed.error.message; } catch (e) { /* not JSON */ }
        state.errors++;
        if (job.command !== "__internal") state.lastError = Date.now();
      }
      state.processed++;
      if (job.command !== "__internal") {
        addLog(job, ok, ms, msg);
        state.lastDone = { kind: job.kind || "edit", label: job.label, time: Date.now() };
      }
      state.busy = null;
      job.done({ ok: true, raw: raw });
      pump();
    });
  }

  /* ------------------------------------------------------------------ HTTP bridge */

  function send(res, status, obj) {
    var body = JSON.stringify(obj);
    res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
    res.end(body);
  }

  function tokenOk(given) {
    if (typeof given !== "string" || !state.token || given.length !== state.token.length) return false;
    return crypto.timingSafeEqual(Buffer.from(given), Buffer.from(state.token));
  }

  function handle(req, res) {
    // Browsers always send Origin on cross-site requests; MCP servers never do.
    if (req.headers.origin) return send(res, 403, { ok: false, error: { code: "FORBIDDEN", message: "Browser requests are not allowed." } });
    if (!tokenOk(req.headers["x-ilmcp-token"])) return send(res, 401, { ok: false, error: { code: "BAD_TOKEN", message: "Wrong or missing token.", hint: "The panel was restarted; retry (the server re-reads panel.json on each call)." } });
    if (req.method === "GET" && req.url === "/ping") {
      return send(res, 200, { ok: true, protocol: PROTOCOL, panelVersion: state.panelVersion, illustratorVersion: state.hostVersion, busy: state.busy, queued: state.queue.length });
    }
    if (req.method !== "POST" || req.url !== "/eval") return send(res, 404, { ok: false, error: { code: "NOT_FOUND", message: req.method + " " + req.url } });
    var chunks = [], size = 0, aborted = false;
    req.on("data", function (c) {
      size += c.length;
      if (size > MAX_BODY && !aborted) { aborted = true; send(res, 413, { ok: false, error: { code: "TOO_LARGE", message: "Request body too large." } }); req.destroy(); }
      else chunks.push(c);
    });
    req.on("end", function () {
      if (aborted) return;
      var msg;
      try { msg = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch (e) { return send(res, 400, { ok: false, error: { code: "BAD_REQUEST", message: "Body is not JSON." } }); }
      if (typeof msg.script !== "string") return send(res, 400, { ok: false, error: { code: "BAD_REQUEST", message: "Missing script." } });
      state.lastClientActivity = Date.now();
      if (msg.engineVersion) state.lastEngine = msg.engineVersion;
      enqueue({
        command: String(msg.command || "eval"),
        label: msg.label ? String(msg.label) : null,
        kind: msg.kind ? String(msg.kind) : null,
        client: msg.client ? String(msg.client) : null,
        script: msg.script,
        timeoutMs: Math.max(1000, Math.min(30 * 60 * 1000, Number(msg.timeoutMs) || 60000)),
        done: function (result) { if (!res.writableEnded) send(res, 200, result); },
      });
    });
  }

  function start() {
    if (state.running) return;
    state.error = null;
    try { fs.mkdirSync(ROOT, { recursive: true }); } catch (e) { return failStart("Can't create " + ROOT + ": " + e.message); }
    state.token = crypto.randomBytes(24).toString("hex");
    var server = http.createServer(handle);
    server.keepAliveTimeout = 5000;
    var triedFallback = false;
    server.on("error", function (e) {
      if (e.code === "EADDRINUSE" && !triedFallback) { triedFallback = true; server.listen(0, "127.0.0.1"); return; }
      failStart("Bridge server error: " + e.message);
    });
    server.on("listening", function () {
      state.server = server;
      state.port = server.address().port;
      state.running = true;
      state.startedAt = Date.now();
      addInfo("Bridge listening on 127.0.0.1:" + state.port);
      heartbeat();
      render();
    });
    server.listen(PREFERRED_PORT, "127.0.0.1");
  }

  function failStart(message) {
    state.running = false;
    state.error = message;
    addInfo(message, true);
    heartbeat();
    render();
  }

  function stop() {
    if (state.server) { try { state.server.close(); } catch (e) { /* ignore */ } }
    state.server = null;
    state.running = false;
    state.port = null;
    state.token = null;
    addInfo("Bridge stopped");
    heartbeat();
    render();
  }

  /* ------------------------------------------------------------------ shared files */

  function writeJsonAtomic(file, obj) {
    var tmp = file + "." + proc.pid + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(obj), { encoding: "utf8", mode: 384 });
    fs.renameSync(tmp, file);
  }

  function heartbeat(closing) {
    try {
      fs.mkdirSync(ROOT, { recursive: true });
      writeJsonAtomic(PANEL_FILE, {
        protocol: PROTOCOL,
        panelVersion: state.panelVersion,
        illustratorVersion: state.hostVersion,
        port: state.running ? state.port : null,
        token: state.running ? state.token : null,
        running: state.running && !closing,
        closed: !!closing,
        error: state.error,
        time: Date.now(),
        startedAt: state.startedAt,
        processed: state.processed,
        errors: state.errors,
        busy: state.busy,
        document: state.document,
        documentPath: state.documentPath,
      });
    } catch (e) {
      if (!state.error) { state.error = "Can't write " + PANEL_FILE + ": " + e.message; render(); }
    }
  }

  function readJsonDir(dir, maxAge) {
    var out = [];
    try {
      var files = fs.readdirSync(dir);
      for (var i = 0; i < files.length; i++) {
        if (!/\.json$/.test(files[i])) continue;
        try {
          var info = JSON.parse(fs.readFileSync(path.join(dir, files[i]), "utf8"));
          if (Date.now() - info.time < maxAge) out.push(info);
        } catch (e) { /* being written */ }
      }
    } catch (e) { /* folder not created yet */ }
    return out;
  }

  function readClients() {
    state.clients = readJsonDir(SERVERS_DIR, CLIENT_FRESH_MS);
    var prev = state.sessions;
    state.sessions = readJsonDir(SESSIONS_DIR, 6 * 60 * 60 * 1000);
    /* a turn just ended somewhere */
    for (var i = 0; i < state.sessions.length; i++) {
      var s = state.sessions[i];
      for (var j = 0; j < prev.length; j++) {
        if (prev[j].session === s.session && prev[j].state !== "idle" && s.state === "idle") emit("turnDone", s);
      }
    }
  }

  /* active document, its path, the selection (for comments) and the active artboard */
  var DOC_POLL = "(function(){if(!app.documents.length)return '';var d=app.activeDocument,p='',n=0,l='',ab='';" +
    "try{if(d.path&&d.path.fsName)p=d.fullName.fsName;}catch(e){}" +
    "try{var s=d.selection;if(s&&s.typename==='TextRange'){n=1;l='text';}else if(s&&s.length){n=s.length;var it=s[0];" +
    "l=it.name||(it.typename==='TextFrame'?String(it.contents).substr(0,40):it.typename.replace('Item','').replace('Frame',''));}}catch(e){}" +
    "try{ab=d.artboards[d.artboards.getActiveArtboardIndex()].name;}catch(e){}" +
    "return d.name+'\\u0001'+p+'\\u0001'+n+'\\u0001'+l+'\\u0001'+ab;})()";

  var docPollPending = false, lastDocKey = null;
  function pollDocument() {
    if (state.busy || state.queue.length || docPollPending || !cep) return;
    docPollPending = true;
    evalScript(DOC_POLL, function (r) {
      docPollPending = false;
      if (typeof r !== "string" || r === "EvalScript error.") return;
      var parts = r ? r.split("\u0001") : [];
      state.document = parts[0] || null;
      state.documentPath = parts[1] || null;
      state.selection = Number(parts[2] || 0);
      state.selectionLabel = parts[3] || "";
      state.artboard = parts[4] || "";
      var key = (state.document || "") + "|" + (state.documentPath || "");
      if (key !== lastDocKey) { lastDocKey = key; emit("doc", { name: state.document, path: state.documentPath }); }
      emit("selection");
    });
  }

  /* ------------------------------------------------------------------ UI */

  function fatal(message) {
    document.addEventListener("DOMContentLoaded", function () { show("bad", "Not working", message); });
    if (document.readyState !== "loading") show("bad", "Not working", message);
  }

  function show(kind, title, subtitle) {
    $("dot").className = "dot " + kind;
    $("title").textContent = title;
    $("subtitle").textContent = subtitle || "";
    $("subtitle").title = subtitle || "";
  }

  function ago(t) {
    if (!t) return "never";
    var s = Math.round((Date.now() - t) / 1000);
    if (s < 5) return "just now";
    if (s < 60) return s + "s ago";
    if (s < 3600) return Math.round(s / 60) + " min ago";
    return Math.round(s / 3600) + " h ago";
  }

  function dur(ms) {
    var s = Math.max(0, Math.round(ms / 1000));
    return s < 60 ? s + "s" : Math.floor(s / 60) + "m " + (s % 60 < 10 ? "0" : "") + (s % 60) + "s";
  }

  function clientNames() {
    var names = [];
    for (var i = 0; i < state.clients.length; i++) if (names.indexOf(state.clients[i].client) < 0) names.push(state.clients[i].client);
    return names;
  }

  /*
   * What Bit does (m), the activity line under the title (text, cls) and the workbar under the header (bar):
   * think, plan, inspect, edit, alert, done, error, idle (agent connected) or "" (hidden).
   */
  function activityView() {
    var now = Date.now(), i, s, sess = null, waiting = null, planning = null, done = null;
    for (i = 0; i < state.sessions.length; i++) {
      s = state.sessions[i];
      if (s.state === "waiting") waiting = s;
      else if (s.state === "planning") planning = planning || s;
      else if (s.state === "working") sess = sess || s;
      if (s.state === "idle" && s.finishedAt && now - s.finishedAt < 5000) done = s;
    }
    var lastCall = null;
    for (i = 0; i < state.clients.length; i++) {
      var lc = state.clients[i].lastCall;
      if (lc && (!lastCall || lc.time > lastCall.time)) lastCall = lc;
    }
    if (!state.running) return { m: "off", text: "", bar: "" };
    if (state.error) return { m: "oops", text: "Something's wrong (see below)", cls: "alert", bar: "error" };
    if (waiting) return { m: "alert", text: "Needs you: " + (waiting.message || "answer in the Agent tab"), cls: "alert", bar: "alert" };
    if (state.lastError && now - state.lastError < 4000) return { m: "oops", text: "Oops, a command failed (the agent will retry)", cls: "alert", bar: "error" };
    var job = state.busy && state.busy.command !== "__internal" ? { kind: state.busy.kind, label: state.busy.label }
      : state.lastDone && now - state.lastDone.time < 1500 ? state.lastDone : null;
    if (job) {
      var inspect = job.kind === "inspect";
      return { m: inspect ? "look" : "draw", text: (job.label || "") + "…", bar: inspect ? "inspect" : "edit" };
    }
    if (planning) return { m: "plan", text: "Planning… " + dur(now - (planning.turnStartedAt || planning.since)), cls: "plan", bar: "plan" };
    if (sess) return { m: "think", text: "Thinking… " + dur(now - (sess.turnStartedAt || sess.since)), bar: "think" };
    if (done) return { m: "happy", text: "Done! Your turn.", cls: "done", bar: "done" };
    if (!clientNames().length && !state.pty) return { m: "sleep", text: "", bar: "" };
    return { m: "idle", text: "", bar: "idle" };
  }

  /* A short message in the status card's activity line (Bit's target lock flashes TARGET ACQUIRED). */
  function flashStatus(text, ms) {
    state.flash = text ? { text: String(text), until: Date.now() + (ms || 1200) } : null;
    render();
    if (text) setTimeout(render, (ms || 1200) + 20);
  }

  function render() {
    var names = clientNames();
    if (state.error) show("bad", "Error", state.error);
    else if (!state.running) show("", "Stopped", "Click Start (Studio > Connection) to accept MCP connections.");
    else if (names.length) show(state.busy ? "busy" : "ok", "Connected", names.join(", ") + " · " + (state.document || "no document") + " · last command " + ago(state.lastClientActivity));
    else if (state.pty) show("ok", "Ready", state.pty.label + " is running in " + path.basename(state.pty.cwd) + " (Agent tab).");
    else show("wait", "Ready", (state.document ? state.document + " · " : "") + "start an agent in the Agent tab.");

    var av = activityView();
    var flash = state.flash && state.flash.until > Date.now() ? state.flash : null;
    if (!flash) state.flash = null;
    var act = $("activity");
    var text = flash ? flash.text : av.text;
    if (act.textContent !== text) { act.textContent = text; act.title = text; }
    act.className = "activity" + (flash ? " flash" : av.cls ? " " + av.cls : "");
    $("status-card").classList.toggle("flash", !!flash);
    /* restarting the class would restart the animation: only touch it when the state changes */
    var bar = "workbar" + (av.bar ? " " + av.bar : "");
    if ($("workbar").className !== bar) $("workbar").className = bar;
    if (state.mascot !== av.m) {
      var prev = state.mascot;
      state.mascot = av.m;
      emit("mood", { m: av.m, prev: prev });
    }

    $("toggle").textContent = state.running ? "Stop" : "Start";
    $("test").disabled = !cep || state.testing;
    $("conn-sub").textContent = state.running ? "port " + state.port + (names.length ? " · " + names.length + " client(s)" : "") : "stopped";

    var rows = [
      ["Illustrator", state.hostVersion],
      ["Document", state.document ? state.document + (state.documentPath ? "" : " (unsaved)") : "–"],
      ["Clients", names.length ? names.join(", ") + (state.clients.length > 1 ? " (" + state.clients.length + " servers)" : "") : "none"],
      ["Commands", state.processed + (state.errors ? " (" + state.errors + " errors)" : "")],
      ["Engine", state.lastEngine || "loads on first command"],
      ["Panel", "v" + state.panelVersion + " · port " + (state.port || "–")],
    ];
    var dl = $("details");
    dl.innerHTML = "";
    for (var i = 0; i < rows.length; i++) {
      var dt = document.createElement("dt"), dd = document.createElement("dd");
      dt.textContent = rows[i][0];
      dd.textContent = rows[i][1];
      dd.title = rows[i][1];
      dl.appendChild(dt);
      dl.appendChild(dd);
    }
    emit("render");
  }

  function time() {
    var d = new Date();
    var p = function (n) { return (n < 10 ? "0" : "") + n; };
    return p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
  }

  function addEntry(cls, text, ms, title) {
    var li = document.createElement("li");
    li.className = cls;
    var t = document.createElement("span"); t.className = "t"; t.textContent = time();
    var c = document.createElement("span"); c.className = "c"; c.textContent = text;
    li.appendChild(t);
    li.appendChild(c);
    if (ms !== null && ms !== undefined) { var m = document.createElement("span"); m.className = "ms"; m.textContent = ms + " ms"; li.appendChild(m); }
    if (title) li.title = title;
    var log = $("log");
    log.insertBefore(li, log.firstChild);
    while (log.children.length > MAX_LOG) log.removeChild(log.lastChild);
  }

  function addLog(job, ok, ms, message) {
    var text = (job.label || job.command) + (message ? " — " + message : "");
    addEntry(ok ? "ok" : "err", text, ms, job.command + (job.client ? " · from " + job.client : "") + "\n" + (message || "OK"));
  }

  function addInfo(text, isError) { addEntry(isError ? "err" : "info", text, null, text); }

  var toastTimer = null;
  function toast(text, bad) {
    var t = $("toast");
    t.textContent = text;
    t.className = "toast" + (bad ? " bad" : "");
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, bad ? 6000 : 3000);
  }
  $("toast").addEventListener("click", function () { $("toast").hidden = true; });

  function copyText(text) {
    var ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    if (!ok && proc.platform === "darwin") {
      try { var p = childProcess.spawn("pbcopy"); p.stdin.end(text); ok = true; } catch (e2) { ok = false; }
    }
    return ok;
  }

  function setupCommand() {
    var si = serverInfo();
    return 'node "' + (si.serverPath || path.join(panelDir, "..", "dist", "index.js")) + '" link';
  }

  /* ------------------------------------------------------------------ tabs */

  function showTab(name) {
    state.tab = name;
    var btns = document.querySelectorAll(".tab-btn"), pages = document.querySelectorAll(".tab-page"), i;
    for (i = 0; i < btns.length; i++) btns[i].classList.toggle("active", btns[i].getAttribute("data-tab") === name);
    for (i = 0; i < pages.length; i++) pages[i].classList.toggle("active", pages[i].id === "tab-" + name);
    pref("tab", name);
    emit("tab", name);
  }
  var tabBtns = document.querySelectorAll(".tab-btn");
  for (var ti = 0; ti < tabBtns.length; ti++) {
    tabBtns[ti].addEventListener("click", function (e) { showTab(e.currentTarget.getAttribute("data-tab")); });
  }

  /* ------------------------------------------------------------------ preferences */

  function pref(key, value) {
    try {
      if (value === undefined) return localStorage.getItem("ilmcp." + key);
      localStorage.setItem("ilmcp." + key, String(value));
    } catch (e) { /* ignore */ }
    return null;
  }

  /* ------------------------------------------------------------------ wiring */

  $("toggle").addEventListener("click", function () { if (state.running) stop(); else start(); });
  $("clear").addEventListener("click", function () { $("log").innerHTML = ""; });
  $("autostart").checked = pref("autostart") !== "0";
  $("autostart").addEventListener("change", function (e) { pref("autostart", e.target.checked ? "1" : "0"); });
  $("animate").checked = pref("animate") !== "0";
  document.body.classList.toggle("no-anim", !$("animate").checked);
  $("animate").addEventListener("change", function (e) {
    pref("animate", e.target.checked ? "1" : "0");
    document.body.classList.toggle("no-anim", !e.target.checked);
    emit("animate", e.target.checked);
  });
  $("copy").addEventListener("click", function () {
    var cmd = setupCommand();
    addInfo(copyText(cmd) ? "Copied: " + cmd : "Run in a terminal: " + cmd);
    toast("Copied. Run it in a terminal to register Illustrator with Claude Code everywhere.");
  });
  $("test").addEventListener("click", function () {
    state.testing = true;
    render();
    var t0 = Date.now();
    enqueue({
      command: "__internal",
      script: "app.version + '|' + app.documents.length",
      timeoutMs: 10000,
      done: function (r) {
        state.testing = false;
        var parts = r.ok && typeof r.raw === "string" ? r.raw.split("|") : null;
        if (parts && parts.length === 2) addInfo("Test OK: Illustrator " + parts[0] + ", " + parts[1] + " open document(s), " + (Date.now() - t0) + " ms round trip");
        else addInfo("Test failed: " + (r.raw || (r.error && r.error.message) || "no answer"), true);
        render();
      },
    });
  });

  window.addEventListener("beforeunload", function () {
    try { if (state.server) state.server.close(); } catch (e) { /* ignore */ }
    heartbeat(true);
    emit("unload");
  });

  window.ILMCP = {
    state: state, fs: fs, path: path, os: os, proc: proc, childProcess: childProcess, nodeRequire: nodeRequire,
    ROOT: ROOT, panelDir: panelDir, $: $,
    on: on, emit: emit, cli: cli, serverInfo: serverInfo, childEnv: childEnv, openPath: openPath,
    evalScript: evalScript, enqueue: enqueue, render: render, toast: toast, addInfo: addInfo, copyText: copyText,
    showTab: showTab, pref: pref, dur: dur, ago: ago, pollDocument: pollDocument, flashStatus: flashStatus,
    animate: function () { return $("animate").checked; },
  };

  var fastPoll = 0;
  setInterval(function () {
    readClients();
    heartbeat();
    render();
    emit("tick");
  }, HEARTBEAT_MS);
  /* the document (and selection, for comments) is polled every 3 s, every second on the Comments tab */
  setInterval(function () {
    fastPoll++;
    if (state.tab === "comments" || fastPoll % 3 === 0) pollDocument();
  }, 1000);

  /* other scripts (studio, agent, comments) register their listeners first, then we start */
  function boot() {
    readClients();
    if (pref("autostart") !== "0") start();
    else { heartbeat(); render(); }
    pollDocument();
    var t = pref("tab");
    if (t === "agent" || t === "comments") showTab(t);
    emit("ready");
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else setTimeout(boot, 0);
})();
