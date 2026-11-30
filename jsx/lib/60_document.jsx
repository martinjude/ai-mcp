/* 60_document.jsx - open/save/close, export, undo, menu commands, raw ExtendScript. */

L.docByName = function (name) {
    var names = [], i;
    for (i = 0; i < app.documents.length; i++) { names.push(app.documents[i].name); if (app.documents[i].name === String(name)) return app.documents[i]; }
    for (i = 0; i < app.documents.length; i++) if (L.norm(app.documents[i].name) === L.norm(name) || L.norm(app.documents[i].name.replace(/\.[^\.]+$/, "")) === L.norm(name)) return app.documents[i];
    throw L.err("DOCUMENT_NOT_FOUND", "No open document named '" + name + "'.", "Open documents: " + (names.length ? names.join(" | ") : "(none)"));
};

L.openDocsList = function () {
    var out = [];
    for (var i = 0; i < app.documents.length; i++) {
        var d = L.docBrief(app.documents[i]);
        if (app.documents[i] === app.activeDocument) d.active = true;
        out.push(d);
    }
    return out;
};

L.register("document_file", { noDoc: true, modifies: true }, function (a) {
    var action = String(a.action || "").toLowerCase(), doc, f;
    var ACTIONS = ["list", "open", "save", "save_as", "close", "activate"];
    if (L.indexOf(ACTIONS, action) < 0) throw L.err("BAD_VALUE", "Unknown action '" + a.action + "'.", "Use one of: " + ACTIONS.join(", "));
    if (action === "list") return { documents: L.openDocsList() };
    if (action === "open") {
        f = L.fileArg(a.path, "path");
        doc = app.open(f);
        return { opened: doc.name, documents: L.openDocsList() };
    }
    if (app.documents.length === 0) throw L.err("NO_DOCUMENT", "No document is open.");
    doc = L.has(a, "document") ? L.docByName(a.document) : app.activeDocument;
    if (action === "activate") { doc.activate(); return { active: doc.name }; }
    if (action === "save") {
        var hasPath = L.safe(function () { return doc.fullName && doc.fullName.exists; }, false) && L.safe(function () { return doc.path && doc.path.fsName !== ""; }, false);
        if (!hasPath) throw L.err("NEVER_SAVED", "'" + doc.name + "' has never been saved, so it has no file yet.", "Use action 'save_as' with a path like '~/Desktop/design.ai'.");
        doc.save();
        return { saved: doc.fullName.fsName };
    }
    if (action === "save_as") {
        if (!L.has(a, "path")) throw L.err("BAD_VALUE", "save_as needs `path` (e.g. '~/Desktop/logo.ai').");
        f = new File(L.expandPath(a.path));
        var fmt = String(a.format || (f.name.match(/\.([a-z0-9]+)$/i) || [0, "ai"])[1]).toLowerCase();
        if (!f.parent.exists) f.parent.create();
        if (fmt === "ai") {
            var ao = new IllustratorSaveOptions();
            ao.pdfCompatible = true;
            doc.saveAs(f, ao);
        } else if (fmt === "pdf") {
            var po = new PDFSaveOptions();
            po.preserveEditability = L.has(a, "editable") ? L.toBool(a.editable) : true;
            doc.saveAs(f, po);
        } else if (fmt === "eps") {
            doc.saveAs(f, new EPSSaveOptions());
        } else if (fmt === "svg" || fmt === "png" || fmt === "jpg") {
            throw L.err("BAD_VALUE", "Use the export tool for " + fmt.toUpperCase() + " (save_as only writes .ai, .pdf and .eps).");
        } else throw L.err("BAD_VALUE", "Unknown format '" + fmt + "'.", "Use ai, pdf or eps (or the export tool for png/jpg/svg/pdf copies).");
        return { saved: doc.fullName.fsName, format: fmt, note: "The open document now refers to this file." };
    }
    if (action === "close") {
        var nm = doc.name;
        if (L.has(a, "save") && L.toBool(a.save)) { doc.close(SaveOptions.SAVECHANGES); return { closed: nm, saved: true }; }
        if (!doc.saved && !(L.has(a, "discard_changes") && L.toBool(a.discard_changes))) {
            throw L.err("UNSAVED_CHANGES", "'" + nm + "' has unsaved changes.", "Pass save=true to save first, or discard_changes=true to close without saving (the user's changes are lost).");
        }
        doc.close(SaveOptions.DONOTSAVECHANGES);
        return { closed: nm, remaining: L.openDocsList() };
    }
    return null;
});

/* ---------------------------------------------------------------- export */

L.collectFiles = function (folder, out) {
    out = out || [];
    var list = folder.getFiles();
    for (var i = 0; i < list.length; i++) {
        if (list[i] instanceof Folder) L.collectFiles(list[i], out);
        else out.push(list[i]);
    }
    return out;
};

L.moveFile = function (src, dest) {
    if (dest.exists) dest.remove();
    if (!src.copy(dest.fsName)) throw L.err("EXPORT_FAILED", "Could not write " + dest.fsName + ".");
    src.remove();
};

L.removeFolder = function (folder) {
    var list = folder.getFiles();
    for (var i = 0; i < list.length; i++) { if (list[i] instanceof Folder) L.removeFolder(list[i]); else list[i].remove(); }
    folder.remove();
};

L.safeName = function (s) { return String(s).replace(/[\/\\:\*\?"<>\|]+/g, "_").replace(/^\s+|\s+$/g, "") || "artboard"; };

L._export = function (a) {
    var doc = L.doc(), fmt = String(a.format || "png").toLowerCase().replace("jpeg", "jpg"), i;
    if (fmt !== "png" && fmt !== "jpg" && fmt !== "svg" && fmt !== "pdf") throw L.err("BAD_VALUE", "Unknown format '" + a.format + "'.", "Use png, jpg, svg or pdf.");
    if (!L.has(a, "path")) throw L.err("BAD_VALUE", "export needs `path`: a file ('~/Desktop/logo.png') or a folder ('~/Desktop/out/').");
    var which = [], abArg = L.has(a, "artboards") ? a.artboards : (L.has(a, "artboard") ? a.artboard : "active");
    if (abArg === "all") { for (i = 0; i < doc.artboards.length; i++) which.push(i + 1); }
    else { var refs = L.list(abArg); for (i = 0; i < refs.length; i++) which.push(L.artboardIndex(refs[i])); }
    var raw = L.expandPath(a.path), isFolder = /[\/\\]$/.test(raw) || !/\.[a-z0-9]{2,4}$/i.test(raw);
    var folder = isFolder ? new Folder(raw) : new File(raw).parent;
    if (!folder.exists) folder.create();
    var base = isFolder ? doc.name.replace(/\.[^\.]+$/, "") : new File(raw).name.replace(/\.[^\.]+$/, "");
    function target(idx) {
        if (!isFolder && which.length === 1) return new File(raw);
        return new File(folder.fsName + "/" + base + "-" + L.safeName(doc.artboards[idx - 1].name) + "." + fmt);
    }
    var scale = 100;
    if (L.has(a, "scale")) {
        /* "2x" or 2 -> 200%; 150 -> 150% */
        var sv = L.trim(String(a.scale)), sn = L.toNumber(sv.replace(/x$/i, ""), "scale");
        scale = /x$/i.test(sv) || sn <= 10 ? sn * 100 : sn;
    }
    var written = [], prevActive = doc.artboards.getActiveArtboardIndex();
    if (fmt === "png" || fmt === "jpg") {
        for (i = 0; i < which.length; i++) {
            var idx = which[i], f = target(idx), sc = scale;
            if (L.has(a, "width")) sc = L.len(a.width, "width") / L.artboardSummary(doc, idx - 1).width * 100;
            if (sc > 776) { L.warn("Scale capped at 776% (Illustrator's limit)."); sc = 776; }
            doc.artboards.setActiveArtboardIndex(idx - 1);
            var o;
            if (fmt === "png") {
                o = new ExportOptionsPNG24();
                o.transparency = L.has(a, "transparent") ? L.toBool(a.transparent) : false;
            } else {
                o = new ExportOptionsJPEG();
                o.qualitySetting = L.has(a, "quality") ? Math.round(L.toNumber(a.quality, "quality")) : 85;
            }
            o.artBoardClipping = true;
            o.antiAliasing = true;
            o.horizontalScale = sc;
            o.verticalScale = sc;
            doc.exportFile(f, fmt === "png" ? ExportType.PNG24 : ExportType.JPEG, o);
            written.push({ artboard: idx, file: f.fsName, scalePercent: L.round(sc) });
        }
        doc.artboards.setActiveArtboardIndex(prevActive);
    } else {
        var tmp = new Folder(Folder.temp.fsName + "/ilmcp-export-" + new Date().getTime());
        tmp.create();
        try {
            for (i = 0; i < which.length; i++) {
                var idx2 = which[i];
                var item = new ExportForScreensItemToExport();
                item.artboards = String(idx2);
                item.document = false;
                var opts;
                if (fmt === "svg") {
                    opts = new ExportForScreensOptionsWebOptimizedSVG();
                    opts.coordinatePrecision = 3;
                    opts.fontType = (String(a.text_as || "outlines").toLowerCase().indexOf("text") >= 0) ? SVGFontType.SVGFONT : SVGFontType.OUTLINEFONT;
                    opts.rasterImageLocation = RasterImageLocation.EMBED;
                    opts.svgMinify = false;
                    opts.svgResponsive = L.has(a, "responsive") ? L.toBool(a.responsive) : false;
                    doc.exportForScreens(tmp, ExportForScreensType.SE_SVG, opts, item, "x");
                } else {
                    opts = new ExportForScreensPDFOptions();
                    doc.exportForScreens(tmp, ExportForScreensType.SE_PDF, opts, item, "x");
                }
                var made = L.collectFiles(tmp);
                if (!made.length) throw L.err("EXPORT_FAILED", "Illustrator did not produce a " + fmt.toUpperCase() + " file for artboard " + idx2 + ".");
                var dest = target(idx2);
                L.moveFile(made[0], dest);
                for (var k = 1; k < made.length; k++) made[k].remove();
                written.push({ artboard: idx2, file: dest.fsName });
            }
        } finally {
            L.safe(function () { L.removeFolder(tmp); return 1; });
        }
    }
    return { format: fmt, files: written };
};

L.register("export", { modifies: false }, function (a) {
    var doc = L.doc();
    return L.withPinsHidden(doc, function () { return L._export(a); });
});

/* ---------------------------------------------------------------- undo / redo */

L.register("undo", { modifies: true }, function (a) {
    var n = L.has(a, "steps") ? Math.max(1, Math.round(L.toNumber(a.steps, "steps"))) : 1, done = 0;
    var redo = L.has(a, "redo") && L.toBool(a.redo);
    for (var i = 0; i < n; i++) {
        try { if (redo) app.redo(); else app.undo(); done++; } catch (e) { break; }
    }
    return { action: redo ? "redo" : "undo", steps: done, note: done < n ? "Nothing more to " + (redo ? "redo" : "undo") + "." : undefined };
});

/* ---------------------------------------------------------------- menu commands */

L.register("menu_command", { noDoc: true, modifies: true }, function (a) {
    if (!L.has(a, "command")) throw L.err("BAD_VALUE", "Missing `command` (an Illustrator menu command id such as 'group' or 'expandStyle').");
    if (L.has(a, "items") && app.documents.length) {
        L.useArtboard();
        var items = L.items(a.items), doc = L.doc();
        doc.selection = null;
        for (var i = 0; i < items.length; i++) items[i].selected = true;
    }
    app.executeMenuCommand(String(a.command));
    var out = { command: String(a.command) };
    if (app.documents.length) {
        L.useArtboard();
        var sel = L.selectionItems(L.doc()), list = [];
        for (var j = 0; j < sel.length && j < 30; j++) list.push(L.itemSummary(sel[j]));
        out.selection = list;
    }
    return out;
});

/* ---------------------------------------------------------------- raw ExtendScript */

L.register("run_extendscript", { noDoc: true, modifies: true }, function (a) {
    var logs = [];
    var log = function () {
        var parts = [];
        for (var i = 0; i < arguments.length; i++) parts.push(typeof arguments[i] === "string" ? arguments[i] : L.json(L.toPlain(arguments[i], 2)));
        logs.push(parts.join(" "));
    };
    var doc = app.documents.length ? app.activeDocument : null;
    if (doc) L.useArtboard();
    var toArtboard = function (p) { return L.fromDoc(p); };
    var toDocument = function (p) { return L.toDoc(p); };
    var code = String(a.code || "");
    var result = /(^|[^\w\.])return\b/.test(code) ? eval("(function () {\n" + code + "\n})()") : eval(code);
    var depth = L.has(a, "depth") ? L.toNumber(a.depth, "depth") : 3;
    return { result: L.toPlain(result, depth), logs: logs.length ? logs : undefined };
});
