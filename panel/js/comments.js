/*
 * Comments tab: Figma-like comments pinned on the selection (or the artboard). Adding, replying,
 * resolving and pins go through the server CLI (`illustrator-mcp comments ...`), which also draws the
 * numbered pins on the non-printing "ILMCP Comments" layer. The list is read straight from the store
 * (.claude/comments.json next to the document, or the shared folder for unsaved documents).
 */
(function () {
  "use strict";
  var X = window.ILMCP;
  if (!X) return;
  var $ = X.$, state = X.state, fs = X.fs, path = X.path;

  var filter = "open", data = null, lastMtime = 0, lastFile = null, busy = false, replyOpen = null;
  var known = null; /* "file|n,n,n" of the comments seen so far, to notice new pins */

  /* Same rule as src/comments-store.ts storeLocation(). */
  function store() {
    if (!state.document) return null;
    var p = state.documentPath;
    if (p && /\.(ai|ait|pdf|eps|svg)$/i.test(p)) {
      var dir = path.dirname(p);
      if (dir !== path.dirname(dir) && dir !== X.os.homedir()) return { file: path.join(dir, ".claude", "comments.json"), key: path.basename(p) };
    }
    var safe = state.document.replace(/[\/\\:*?"<>|]+/g, "_").slice(0, 120) || "Untitled";
    return { file: path.join(X.ROOT, "comments", safe + ".json"), key: state.document };
  }

  function load(force) {
    var s = store();
    if (!s) { data = null; render(); return; }
    var m = 0;
    try { m = fs.statSync(s.file).mtimeMs; } catch (e) { m = -1; }
    if (!force && s.file === lastFile && m === lastMtime) return;
    lastFile = s.file;
    lastMtime = m;
    try {
      var all = JSON.parse(fs.readFileSync(s.file, "utf8"));
      data = (all.documents && all.documents[s.key]) || null;
    } catch (e) { data = null; }
    render();
  }

  function run(args, okMsg, cb) {
    if (busy) return;
    busy = true;
    X.cli(["comments"].concat(args, ["--json"]), function (err, out, json) {
      busy = false;
      if (!json || !json.ok) {
        var e = json && json.error ? json.error.message + (json.error.hint ? " " + json.error.hint : "") : (err ? err.message : out);
        X.toast(e, true);
        return;
      }
      if (okMsg) X.toast(okMsg);
      load(true);
      if (cb) cb(json.result);
    });
  }

  function when(iso) {
    var t = Date.parse(iso);
    return isNaN(t) ? "" : X.ago(t);
  }

  function render() {
    var ul = $("comments");
    ul.innerHTML = "";
    var list = data ? data.comments : [];
    var open = 0, ns = [];
    for (var i = 0; i < list.length; i++) { if (list[i].status === "open") open++; ns.push(list[i].n); }
    var count = $("comments-count");
    count.textContent = open ? String(open) : "";
    /* a new pin landed (from the panel or the agent): Bit glances at the tab and the count pops */
    var max = ns.length ? Math.max.apply(null, ns) : 0;
    if (known && known.file === lastFile && max > known.max) {
      count.classList.remove("pop");
      void count.offsetWidth;
      count.classList.add("pop");
      X.emit("commentAdded", { n: max });
    }
    known = { file: lastFile, max: max };
    $("pins-visible").checked = !data || data.pinsVisible !== false;
    $("comments-send").disabled = !open;
    var shown = list.filter(function (c) { return filter === "all" || c.status === filter; });
    shown.sort(function (a, b) { return a.status === b.status ? b.n - a.n : (a.status === "open" ? -1 : 1); });
    for (var j = 0; j < shown.length; j++) ul.appendChild(item(shown[j]));
  }

  function item(c) {
    var li = document.createElement("li");
    li.className = "comment" + (c.status === "resolved" ? " resolved" : "");
    li.innerHTML =
      '<div class="pin"></div><div class="comment-body">' +
      '<div class="comment-meta"><span class="on"></span><span class="when"></span></div>' +
      '<div class="comment-text"></div><ul class="replies"></ul>' +
      '<div class="comment-actions"><button data-a="reply" type="button">Reply</button><button data-a="status" type="button"></button><button data-a="delete" type="button">Delete</button></div>' +
      "</div>";
    var pin = li.querySelector(".pin");
    if (c.status === "open") { pin.textContent = c.n; pin.classList.add("unread"); }
    else { pin.classList.add("done"); pin.title = "#" + c.n + " resolved"; }
    li.querySelector(".on").textContent = "on " + (c.label || (c.item ? c.item.name || c.item.type : "artboard")) + " · " + (c.artboard ? c.artboard.name : "");
    li.querySelector(".when").textContent = when(c.updated || c.created);
    li.querySelector(".comment-text").textContent = c.text;
    var rl = li.querySelector(".replies");
    for (var i = 0; i < (c.replies || []).length; i++) {
      var r = document.createElement("li");
      r.className = c.replies[i].author;
      r.textContent = c.replies[i].text;
      rl.appendChild(r);
    }
    if (!rl.children.length) rl.remove();
    li.querySelector('[data-a="status"]').textContent = c.status === "open" ? "Resolve" : "Reopen";
    li.addEventListener("click", function (e) {
      var a = e.target.getAttribute && e.target.getAttribute("data-a");
      if (e.target.tagName === "INPUT") return;
      if (a === "status") { e.stopPropagation(); run([c.status === "open" ? "resolve" : "reopen", String(c.n)]); return; }
      if (a === "delete") { e.stopPropagation(); if (window.confirm("Delete comment #" + c.n + "?")) run(["delete", String(c.n)]); return; }
      if (a === "reply") { e.stopPropagation(); replyBox(li, c); return; }
      if (e.target.tagName === "BUTTON") return;
      run(["focus", String(c.n)]);
    });
    if (replyOpen === c.id) setTimeout(function () { replyBox(li, c); }, 0);
    return li;
  }

  function replyBox(li, c) {
    if (li.querySelector(".reply-box")) return;
    replyOpen = c.id;
    var box = document.createElement("div");
    box.className = "reply-box";
    box.innerHTML = '<input type="text" placeholder="Reply…"><button type="button">Send</button>';
    li.querySelector(".comment-body").appendChild(box);
    var input = box.querySelector("input");
    input.focus();
    function go() {
      var t = input.value.trim();
      if (!t) return;
      replyOpen = null;
      run(["reply", String(c.n), "--text", t]);
    }
    box.querySelector("button").addEventListener("click", function (e) { e.stopPropagation(); go(); });
    input.addEventListener("keydown", function (e) { if (e.key === "Enter") go(); if (e.key === "Escape") { replyOpen = null; box.remove(); } });
  }

  function renderTarget() {
    var t = $("comment-target");
    if (!state.document) { t.textContent = "Open a document in Illustrator to comment on it."; return; }
    if (state.selection > 0) t.innerHTML = "On: <b></b>";
    else t.innerHTML = "On: artboard <b></b> <span class=\"muted\">(select something to pin it there)</span>";
    t.querySelector("b").textContent = state.selection > 0 ? (state.selection > 1 ? state.selection + " items" : state.selectionLabel || "selection") : (state.artboard || "active");
  }

  function add() {
    var text = $("comment-text").value.trim();
    if (!text) { $("comment-text").focus(); return; }
    run(["add", "--text", text], null, function (r) {
      $("comment-text").value = "";
      X.toast("Comment #" + r.comment.n + " pinned on " + (r.comment.label || "the artboard") + ".");
    });
  }

  $("comment-add").addEventListener("click", add);
  $("comment-text").addEventListener("keydown", function (e) { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); add(); } });
  $("pins-visible").addEventListener("change", function (e) { run(["pins", e.target.checked ? "on" : "off"]); });
  $("comments-send").addEventListener("click", function () {
    if (!X.agent) return;
    X.agent.say("Work through the open Illustrator comments (list_comments): look at each target, make the change, then resolve_comment with a one-line summary. Ask with reply_comment if one is unclear.");
  });
  var segs = $("comment-filter").querySelectorAll("button");
  for (var i = 0; i < segs.length; i++) {
    segs[i].addEventListener("click", function (e) {
      filter = e.currentTarget.getAttribute("data-f");
      for (var j = 0; j < segs.length; j++) segs[j].classList.toggle("active", segs[j] === e.currentTarget);
      render();
    });
  }

  X.on("doc", function () { load(true); });
  X.on("selection", renderTarget);
  X.on("tick", function () { load(false); });
  /* when the agent finishes a turn, items may have moved: put the pins back on their targets */
  X.on("turnDone", function () {
    if (data && data.comments.some(function (c) { return c.status === "open"; })) X.cli(["comments", "sync", "--json"], function () { load(true); });
  });
  X.on("ready", function () { load(true); renderTarget(); });
})();
