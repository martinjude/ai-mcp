/*
 * Illustrator MCP panel.
 *
 * Runs a small HTTP server on 127.0.0.1 (CEP gives panels Node.js). MCP servers find it through
 * panel.json in the shared folder (port + random token), POST ExtendScript to /eval, and the panel
 * runs it in Illustrator with evalScript, one job at a time. The panel holds no Illustrator logic:
 * the engine ships with the MCP server and is hot-loaded, so the panel rarely needs updating.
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
    lastClientActivity: null,
    lastEngine: null,
    document: null,
    hostVersion: "?",
    panelVersion: "?",
    testing: false,
  };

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
  var proc = typeof process !== "undefined" ? process : nodeRequire("process");

  var ROOT = proc.env.ILMCP_HOME ||
    (proc.platform === "win32" ? path.join(proc.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "illustrator-mcp")
      : path.join(os.homedir(), "Library", "Application Support", "illustrator-mcp"));
  var PANEL_FILE = path.join(ROOT, "panel.json");
  var SERVERS_DIR = path.join(ROOT, "servers");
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
      try { applyTheme(JSON.parse(cep.getHostEnvironment()).appSkinInfo); } catch (e) { /* ignore */ }
    });
  }

  function applyTheme(skin) {
    if (!skin || !skin.panelBackgroundColor) return;
    var c = skin.panelBackgroundColor.color;
    var root = document.documentElement;
    root.style.setProperty("--bg", "rgb(" + Math.round(c.red) + "," + Math.round(c.green) + "," + Math.round(c.blue) + ")");
    var lum = (0.299 * c.red + 0.587 * c.green + 0.114 * c.blue) / 255;
    root.classList.toggle("light", lum > 0.55);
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
    state.busy = { command: job.command, since: started };
    render();
    var watchdog = setTimeout(function () {
      if (finished) return;
      finished = true;
      job.done({ ok: false, error: { code: "TIMEOUT", message: "Illustrator did not finish \"" + job.command + "\" within " + Math.round(job.timeoutMs / 1000) + "s.", hint: "Illustrator may be showing a dialog or still working. The command may still complete." } });
      addLog(job.command, false, Date.now() - started, "timed out", job.client);
      state.errors++;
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
      }
      state.processed++;
      if (job.command !== "__internal") addLog(job.command, ok, ms, msg, job.client);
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
      });
    } catch (e) {
      if (!state.error) { state.error = "Can't write " + PANEL_FILE + ": " + e.message; render(); }
    }
  }

  function readClients() {
    var out = [];
    try {
      var files = fs.readdirSync(SERVERS_DIR);
      for (var i = 0; i < files.length; i++) {
        if (!/\.json$/.test(files[i])) continue;
        try {
          var info = JSON.parse(fs.readFileSync(path.join(SERVERS_DIR, files[i]), "utf8"));
          if (Date.now() - info.time < CLIENT_FRESH_MS) out.push(info);
        } catch (e) { /* being written */ }
      }
    } catch (e) { /* folder not created yet */ }
    state.clients = out;
  }

  var docPollPending = false;
  function pollDocument() {
    if (!state.running || state.busy || state.queue.length || docPollPending) return;
    docPollPending = true;
    evalScript("app.documents.length ? app.activeDocument.name : ''", function (r) {
      docPollPending = false;
      if (typeof r === "string" && r !== "EvalScript error.") state.document = r || null;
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

  function clientNames() {
    var names = [];
    for (var i = 0; i < state.clients.length; i++) if (names.indexOf(state.clients[i].client) < 0) names.push(state.clients[i].client);
    return names;
  }

  function render() {
    var names = clientNames();
    if (state.error) show("bad", "Error", state.error);
    else if (!state.running) show("", "Stopped", "Click Start to accept MCP connections.");
    else if (state.busy) show("busy", "Working: " + state.busy.command, names.length ? "Connected · " + names.join(", ") : "");
    else if (names.length) show("ok", "Connected", names.join(", ") + (names.length > 1 ? "" : "") + " · last command " + ago(state.lastClientActivity));
    else show("wait", "Waiting for an MCP client", "Ready on port " + state.port + ". Start Claude (or another MCP client) with the illustrator server.");

    $("toggle").textContent = state.running ? "Stop" : "Start";
    $("test").disabled = !cep || state.testing;

    var rows = [
      ["Illustrator", state.hostVersion],
      ["Document", state.document || "–"],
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

  function addLog(command, ok, ms, message, client) {
    addEntry(ok ? "ok" : "err", command + (message ? " — " + message : ""), ms, (client ? "From " + client + "\n" : "") + (message || "OK"));
  }

  function addInfo(text, isError) { addEntry(isError ? "err" : "info", text, null, text); }

  function copyText(text) {
    var ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  function setupCommand() {
    try {
      var info = JSON.parse(fs.readFileSync(INSTALL_FILE, "utf8"));
      return 'claude mcp add illustrator -- "' + info.nodePath + '" "' + info.serverPath + '"';
    } catch (e) {
      return 'claude mcp add illustrator -- node "' + path.join(fs.realpathSync(panelDir), "..", "dist", "index.js") + '"';
    }
  }

  /* ------------------------------------------------------------------ wiring */

  function getAuto() { try { return localStorage.getItem("ilmcp.autostart") !== "0"; } catch (e) { return true; } }
  function setAuto(v) { try { localStorage.setItem("ilmcp.autostart", v ? "1" : "0"); } catch (e) { /* ignore */ } }

  $("toggle").addEventListener("click", function () { if (state.running) stop(); else start(); });
  $("clear").addEventListener("click", function () { $("log").innerHTML = ""; });
  $("autostart").checked = getAuto();
  $("autostart").addEventListener("change", function (e) { setAuto(e.target.checked); });
  $("copy").addEventListener("click", function () {
    var cmd = setupCommand();
    addInfo(copyText(cmd) ? "Copied: " + cmd : "Run in a terminal: " + cmd);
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
  });

  setInterval(function () {
    readClients();
    heartbeat();
    render();
  }, HEARTBEAT_MS);
  setInterval(pollDocument, 3000);

  readClients();
  if (getAuto()) start();
  else { heartbeat(); render(); }
  pollDocument();
})();
