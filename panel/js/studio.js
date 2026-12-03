/*
 * Studio tab: session launcher (agent, permissions, folder), memory editors (brief, artist profile,
 * skills), the list of MCP tools, and live agent sessions. Everything goes through the server CLI,
 * so the logic stays in one place (src/) and updates without reloading the panel.
 */
(function () {
  "use strict";
  var X = window.ILMCP;
  if (!X) return;
  var $ = X.$, state = X.state;

  var info = null;          // `illustrator-mcp info --doc F`
  var infoPending = false, infoAgain = false;

  /* ------------------------------------------------------------------ info for the active document */

  function docArgs() { return state.documentPath ? ["--doc", state.documentPath] : []; }

  function refreshInfo() {
    if (infoPending) { infoAgain = true; return; }
    infoPending = true;
    X.cli(["info"].concat(docArgs()), function (err, out, json) {
      infoPending = false;
      if (json) { info = json; X.info = json; renderInfo(); X.emit("info", json); }
      else if (err) X.addInfo("Couldn't read the project info: " + err.message, true);
      if (infoAgain) { infoAgain = false; refreshInfo(); }
    });
  }

  function option(sel, value, label, disabled) {
    var o = document.createElement("option");
    o.value = value;
    o.textContent = label;
    o.disabled = !!disabled;
    sel.appendChild(o);
  }

  function fillAssistants(sel) {
    var cur = X.pref("assistant") || "claude";
    sel.innerHTML = "";
    var list = info ? info.assistants : [{ id: "claude", label: "Claude Code", path: "?" }];
    for (var i = 0; i < list.length; i++) {
      var a = list[i];
      if (a.id === "custom" && !a.path) continue;
      option(sel, a.id, a.label + (a.path ? "" : " (not installed)"), !a.path);
    }
    sel.value = cur;
    if (sel.selectedIndex < 0 || sel.options[sel.selectedIndex].disabled) {
      for (var j = 0; j < sel.options.length; j++) if (!sel.options[j].disabled) { sel.selectedIndex = j; break; }
    }
  }

  var MODE_LABELS = { ask: "Ask every time", standard: "Standard", all: "All Illustrator tools", yolo: "YOLO (nothing asks)" };

  function renderInfo() {
    if (!info) return;
    fillAssistants($("assistant"));
    fillAssistants($("assistant2"));
    var perm = $("perm");
    perm.innerHTML = "";
    for (var i = 0; i < info.permissions.modes.length; i++) option(perm, info.permissions.modes[i], MODE_LABELS[info.permissions.modes[i]] || info.permissions.modes[i]);
    perm.value = info.permissions.mode;
    $("perm-help").textContent = info.permissions.help[info.permissions.mode] + (info.project ? "" : " (default for unsaved documents)");
    var folder = info.project ? info.project.dir : (state.document ? "Save the document to give it a project folder" : "No document open");
    $("folder").textContent = "\u200E" + folder;
    $("folder").title = info.project ? "Open " + info.project.dir + " in Finder" : folder;
    $("project-label").textContent = info.project ? info.project.title : (state.document ? state.document + " (unsaved)" : "");
    $("brief-sub").textContent = info.project ? "this project" : "save the doc first";
    $("open-brief").disabled = !info.project;
    var on = 0;
    for (var k = 0; k < info.skills.length; k++) if (info.skills[k].enabled) on++;
    $("skills-sub").textContent = on + " of " + info.skills.length + " on";
  }

  $("assistant").addEventListener("change", function (e) { X.pref("assistant", e.target.value); $("assistant2").value = e.target.value; });
  $("assistant2").addEventListener("change", function (e) { X.pref("assistant", e.target.value); $("assistant").value = e.target.value; });
  $("folder").addEventListener("click", function () { if (info && info.project) X.openPath(info.project.dir); });

  $("perm").addEventListener("change", function (e) {
    var mode = e.target.value;
    if (mode === "yolo" && !window.confirm("YOLO mode: the agent runs shell commands and edits files without asking. Continue?")) { e.target.value = info.permissions.mode; return; }
    var args = ["permissions", mode, "--json"].concat(info && info.project ? docArgs() : ["--default"]);
    X.cli(args, function (err, out, json) {
      if (err || !json) { X.toast("Couldn't change permissions: " + (err ? err.message : out), true); return; }
      X.toast("Permissions: " + (MODE_LABELS[json.mode] || json.mode) + (json.default ? " (default)" : " for this project") + ". Applies to new sessions.");
      refreshInfo();
    });
  });

  $("start-session").addEventListener("click", function () {
    X.showTab("agent");
    if (X.agent) X.agent.start($("assistant").value);
  });

  $("open-terminal").addEventListener("click", function () {
    var args = ["launch", $("assistant").value, "--new-window"].concat(docArgs());
    X.cli(args, function (err, out) {
      if (err || /\[x\]/.test(out)) X.toast("Couldn't open the terminal: " + (err ? err.message : out), true);
      else X.addInfo(out.split("\n")[0]);
    });
  });

  /* ------------------------------------------------------------------ sessions */

  function renderSessions() {
    var ul = $("sessions");
    ul.innerHTML = "";
    var list = state.sessions.slice().sort(function (a, b) { return b.time - a.time; }).slice(0, 4);
    for (var i = 0; i < list.length; i++) {
      var s = list[i], li = document.createElement("li");
      var pill = document.createElement("span");
      pill.className = "pill " + s.state;
      pill.textContent = s.state === "waiting" ? "needs you" : s.state;
      var b = document.createElement("b");
      b.textContent = s.cwd ? X.path.basename(s.cwd) : "session";
      var t = document.createElement("span");
      t.textContent = s.state === "idle" ? X.ago(s.time) : X.dur(Date.now() - (s.turnStartedAt || s.since));
      li.appendChild(pill);
      li.appendChild(b);
      li.appendChild(t);
      li.title = (s.cwd || "") + (s.message ? "\n" + s.message : "");
      ul.appendChild(li);
    }
  }

  /* ------------------------------------------------------------------ tools */

  var tools = [];
  function loadTools() {
    X.cli(["tools", "--json"], function (err, out, json) {
      if (!json) return;
      tools = json;
      $("tools-count").textContent = tools.length + " tools";
      renderTools();
    });
  }
  function renderTools() {
    var q = $("tools-search").value.toLowerCase(), ul = $("tools");
    ul.innerHTML = "";
    for (var i = 0; i < tools.length; i++) {
      var t = tools[i];
      if (q && (t.name + " " + t.title + " " + t.description).toLowerCase().indexOf(q) < 0) continue;
      var li = document.createElement("li");
      li.innerHTML = '<span class="cat"></span><b></b> <span class="muted"></span><p></p>';
      li.querySelector(".cat").textContent = t.category + (t.readOnly ? " · read" : "");
      if (t.readOnly) li.querySelector(".cat").classList.add("ro");
      li.querySelector("b").textContent = t.name;
      li.querySelector(".muted").textContent = t.title;
      li.querySelector("p").textContent = t.description;
      li.addEventListener("click", function (e) { e.currentTarget.classList.toggle("open"); });
      ul.appendChild(li);
    }
  }
  $("tools-search").addEventListener("input", renderTools);

  /* ------------------------------------------------------------------ sheet (editors) */

  var sheetSave = null;
  function openSheet(title, sub, build, save) {
    $("sheet-title").textContent = title;
    $("sheet-sub").textContent = sub || "";
    $("sheet-body").innerHTML = "";
    build($("sheet-body"));
    sheetSave = save;
    $("sheet-save").hidden = !save;
    $("sheet").hidden = false;
  }
  function closeSheet() { $("sheet").hidden = true; sheetSave = null; }
  $("sheet-close").addEventListener("click", closeSheet);
  $("sheet-save").addEventListener("click", function () { if (sheetSave) sheetSave(); });
  document.addEventListener("keydown", function (e) {
    if ($("sheet").hidden) return;
    if (e.key === "Escape") closeSheet();
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && sheetSave) sheetSave();
  });

  /** Section editor for the brief or the profile. data = {sections:[{key,heading,hint}], brief|profile:{key:text}} */
  function sectionEditor(body, sections, values) {
    var fields = {};
    for (var i = 0; i < sections.length; i++) {
      var s = sections[i], d = document.createElement("div");
      d.className = "sec";
      var l = document.createElement("label");
      l.textContent = s.heading;
      var ta = document.createElement("textarea");
      ta.rows = 2;
      ta.placeholder = s.hint;
      ta.value = values[s.key] || "";
      ta.addEventListener("input", autosize);
      d.appendChild(l);
      d.appendChild(ta);
      body.appendChild(d);
      fields[s.key] = ta;
      autosize.call(ta);
    }
    return fields;
  }
  function autosize() { this.style.height = "auto"; this.style.height = Math.min(220, Math.max(46, this.scrollHeight + 2)) + "px"; }

  function saveSections(cmd, extra, fields, done) {
    var patch = {};
    for (var k in fields) if (fields.hasOwnProperty(k)) patch[k] = fields[k].value;
    var tmp = X.path.join(X.ROOT, "launch", cmd + "-edit.json");
    try {
      X.fs.mkdirSync(X.path.dirname(tmp), { recursive: true });
      X.fs.writeFileSync(tmp, JSON.stringify(patch), "utf8");
    } catch (e) { X.toast("Couldn't save: " + e.message, true); return; }
    X.cli([cmd, "--set-file", tmp, "--json"].concat(extra), function (err, out, json) {
      try { X.fs.unlinkSync(tmp); } catch (e) { /* ignore */ }
      if (err || !json) { X.toast("Couldn't save: " + (err ? err.message : out), true); return; }
      done(json);
    });
  }

  $("open-brief").addEventListener("click", function () {
    if (!state.documentPath) { X.toast("Save the document first: the brief lives in .claude/ next to it."); return; }
    X.cli(["brief", "--doc", state.documentPath, "--json"], function (err, out, json) {
      if (!json) { X.toast("Couldn't read the brief: " + (err ? err.message : out), true); return; }
      var fields;
      openSheet("Project brief", json.file, function (body) {
        var p = document.createElement("div");
        p.className = "hint";
        p.textContent = "What the agent should know about this project. It reads this at the start of every session; it can also update it when you tell it.";
        body.appendChild(p);
        fields = sectionEditor(body, json.sections, json.brief);
      }, function () {
        saveSections("brief", ["--doc", state.documentPath], fields, function () { X.toast("Brief saved."); closeSheet(); });
      });
    });
  });

  $("open-profile").addEventListener("click", function () {
    X.cli(["profile", "--json"], function (err, out, json) {
      if (!json) { X.toast("Couldn't read the profile: " + (err ? err.message : out), true); return; }
      var fields;
      openSheet("Artist profile", json.file, function (body) {
        var p = document.createElement("div");
        p.className = "hint";
        p.textContent = "Your taste, fonts, palettes and habits, shared by every project. The agent adds what it learns about you (Feedback log).";
        body.appendChild(p);
        fields = sectionEditor(body, json.sections, json.profile);
      }, function () {
        saveSections("profile", [], fields, function () { X.toast("Profile saved. New sessions start with it."); closeSheet(); });
      });
    });
  });

  function openSkills() {
    X.cli(["skills", "list", "--json"].concat(docArgs()), function (err, out, json) {
      if (!json) { X.toast("Couldn't list skills: " + (err ? err.message : out), true); return; }
      openSheet("Skills", json.project ? "Copied into " + json.project + "/.claude/skills" : "Save the document to choose skills per project.", function (body) {
        for (var i = 0; i < json.skills.length; i++) {
          (function (s) {
            var row = document.createElement("label");
            row.className = "skill" + (s.enabled ? "" : " off");
            var cb = document.createElement("input");
            cb.type = "checkbox";
            cb.checked = s.enabled;
            cb.disabled = !json.project;
            /* inactive skills are greyed with an OFF tag */
            function mark() {
              row.classList.toggle("off", !cb.checked);
              row.querySelector(".src").textContent = cb.checked ? s.source : "off";
            }
            cb.addEventListener("change", function () {
              mark();
              X.cli(["skills", cb.checked ? "enable" : "disable", s.name, "--json"].concat(docArgs()), function (e2, o2, j2) {
                if (!j2) { X.toast("Couldn't change the skill: " + (e2 ? e2.message : o2), true); cb.checked = !cb.checked; mark(); }
                else refreshInfo();
              });
            });
            var txt = document.createElement("div");
            txt.innerHTML = "<b></b><span class=\"src\"></span><p></p>";
            txt.querySelector("b").textContent = s.name;
            txt.querySelector(".src").textContent = s.source;
            txt.querySelector("p").textContent = s.description;
            if (s.file) { txt.title = "Click the name to edit " + s.file; txt.querySelector("b").addEventListener("click", function (e) { e.preventDefault(); X.openPath(s.file); }); }
            row.appendChild(cb);
            row.appendChild(txt);
            mark();
            body.appendChild(row);
          })(json.skills[i]);
        }
        var add = document.createElement("div");
        add.className = "row";
        add.innerHTML = '<input type="text" id="new-skill" class="grow" placeholder="New skill name, e.g. risograph-print"><button type="button" id="new-skill-btn">+ New skill</button>';
        body.appendChild(add);
        var folder = document.createElement("button");
        folder.className = "link";
        folder.textContent = "Open my skills folder";
        folder.addEventListener("click", function () { try { X.fs.mkdirSync(json.userSkills, { recursive: true }); } catch (e) { /* ignore */ } X.openPath(json.userSkills); });
        body.appendChild(folder);
        $("new-skill-btn").addEventListener("click", function () {
          var name = $("new-skill").value.trim();
          if (!name) return;
          X.cli(["skills", "new", name, "--json"].concat(docArgs()), function (e3, o3, j3) {
            if (!j3) { X.toast("Couldn't create it: " + (e3 ? e3.message : o3), true); return; }
            X.openPath(j3.file);
            X.toast("Created " + j3.file + ". Describe the technique there; it's available to new sessions.");
            openSkills();
            refreshInfo();
          });
        });
      }, null);
    });
  }
  $("open-skills").addEventListener("click", openSkills);

  /* ------------------------------------------------------------------ events */

  X.on("doc", function () { refreshInfo(); });
  X.on("tick", renderSessions);
  X.on("ready", function () { refreshInfo(); loadTools(); });
  X.refreshInfo = refreshInfo;
})();
