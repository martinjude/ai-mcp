/* 20_inspect.jsx - read-only commands: status, document, items, resources, capture. */

L.capabilities = function () {
    return {
        uuid: L.hasUuid(),
        imageCapture: L.safe(function () { return typeof Document.prototype.imageCapture === "function"; }, false) || L.aiVersion >= 16,
        exportForScreens: L.aiVersion >= 21,
        menuCommands: L.safe(function () { return typeof app.executeMenuCommand === "function"; }, false) || L.aiVersion >= 16,
        liveEffects: L.aiVersion >= 16
    };
};

L.docBrief = function (doc) {
    var o = { name: doc.name, saved: doc.saved };
    o.path = L.safe(function () { return doc.fullName.fsName; }, null);
    o.colorMode = doc.documentColorSpace === DocumentColorSpace.CMYK ? "CMYK" : "RGB";
    return o;
};

L.register("status", { noDoc: true }, function () {
    var o = {
        illustratorVersion: app.version,
        build: L.safe(function () { return app.buildNumber; }, null),
        locale: L.safe(function () { return app.locale; }, null),
        engineVersion: L.version,
        capabilities: L.capabilities(),
        openDocuments: []
    };
    for (var i = 0; i < app.documents.length; i++) {
        var d = L.docBrief(app.documents[i]);
        if (app.documents[i] === app.activeDocument) d.active = true;
        o.openDocuments.push(d);
    }
    if (app.documents.length) {
        var doc = app.activeDocument, ab = L.useArtboard();
        o.activeDocument = {
            name: doc.name,
            colorMode: doc.documentColorSpace === DocumentColorSpace.CMYK ? "CMYK" : "RGB",
            artboards: doc.artboards.length,
            activeArtboard: L.artboardSummary(doc, ab.index - 1),
            layers: doc.layers.length,
            items: doc.pageItems.length,
            selected: L.selectionItems(doc).length
        };
    } else {
        o.activeDocument = null;
    }
    return o;
});

L.register("get_document", {}, function (a) {
    var doc = L.doc(), i;
    L.useArtboard(a.artboard);
    var o = L.docBrief(doc);
    o.rulerUnits = L.safe(function () { return String(doc.rulerUnits).replace("RulerUnits.", ""); }, null);
    o.coordinates = "All tools use points (1pt = 1px) from the top-left of an artboard, y grows downward. Artboard x/y below are relative to artboard 1.";
    o.artboards = [];
    for (i = 0; i < doc.artboards.length; i++) o.artboards.push(L.artboardSummary(doc, i));
    o.layers = [];
    for (i = 0; i < doc.layers.length; i++) if (!L.isCommentsLayer(doc.layers[i])) o.layers.push(L.layerSummary(doc.layers[i], true));
    o.counts = {
        items: doc.pageItems.length, paths: doc.pathItems.length, text: doc.textFrames.length, groups: doc.groupItems.length,
        placed: doc.placedItems.length, raster: doc.rasterItems.length, symbols: doc.symbolItems.length,
        swatches: doc.swatches.length, symbolDefinitions: doc.symbols.length, graphicStyles: doc.graphicStyles.length
    };
    var sel = L.selectionItems(doc);
    o.selection = [];
    for (i = 0; i < sel.length && i < 20; i++) o.selection.push(L.itemSummary(sel[i], { noPaint: true }));
    if (sel.length > 20) o.selectionTruncated = sel.length;
    if (L.safe(function () { return typeof doc.selection === "object" && doc.selection && doc.selection.typename === "TextRange"; }, false)) {
        o.textSelection = true;
    }
    return o;
});

L._matchType = function (item, type) {
    if (!type || type === "all") return true;
    var k = L.kind(item);
    if (type === "group") return k === "group" || k === "clip_group";
    if (type === "image") return k === "placed_image" || k === "raster_image";
    if (type === "shape") return k === "path" || k === "compound_path";
    return k === type;
};

L.register("list_items", {}, function (a) {
    var doc = L.doc(), out = [], limit = L.has(a, "limit") ? L.toNumber(a.limit, "limit") : 150, total = 0;
    L.useArtboard(a.artboard);
    var recursive = L.has(a, "recursive") ? L.toBool(a.recursive) : false;
    var search = L.has(a, "search") ? L.norm(a.search) : null;
    var type = L.has(a, "type") ? String(a.type).toLowerCase() : null;
    var onlySel = L.has(a, "selected_only") && L.toBool(a.selected_only);
    var abFilter = L.has(a, "on_artboard") ? L.artboardIndex(a.on_artboard) : null;
    var roots = [];
    if (L.has(a, "within")) roots = [L.item(a.within)];
    else if (L.has(a, "layer")) roots = [L.layer(a.layer)];
    else for (var li = 0; li < doc.layers.length; li++) if (!L.isCommentsLayer(doc.layers[li])) roots.push(doc.layers[li]);

    function consider(item, depth, parentId) {
        var matches = L._matchType(item, type);
        if (matches && search) {
            var hay = L.norm(item.name || "") + "|" + (item.typename === "TextFrame" ? L.norm(L.safe(function () { return item.contents; }, "")) : "");
            matches = hay.indexOf(search) >= 0;
        }
        if (matches && onlySel) matches = L.safe(function () { return item.selected; }, false);
        if (matches && abFilter !== null) matches = L.artboardOfBounds(doc, item.visibleBounds) === abFilter;
        if (matches) {
            total++;
            if (out.length < limit) {
                var s = L.itemSummary(item);
                if (depth > 0) { s.depth = depth; s.parent = parentId; }
                out.push(s);
            }
        }
        if (recursive && item.typename === "GroupItem") {
            var pid = L.itemId(item);
            for (var j = 0; j < item.pageItems.length; j++) consider(item.pageItems[j], depth + 1, pid);
        }
    }
    function walkLayer(ly) {
        for (var j = 0; j < ly.pageItems.length; j++) consider(ly.pageItems[j], 0, null);
        for (var k = 0; k < ly.layers.length; k++) walkLayer(ly.layers[k]);
    }
    for (var r = 0; r < roots.length; r++) {
        if (roots[r].typename === "Layer") walkLayer(roots[r]);
        else if (roots[r].typename === "GroupItem") { for (var g = 0; g < roots[r].pageItems.length; g++) consider(roots[r].pageItems[g], 1, L.itemId(roots[r])); }
        else consider(roots[r], 0, null);
    }
    var res = { artboard: L.curAb().index, total: total, items: out };
    if (total > out.length) res.truncated = "Showing " + out.length + " of " + total + ". Narrow with layer / type / search, or raise limit.";
    if (!recursive) res.note = "Top-level items only (stacking order, topmost first). Groups show `children`; pass recursive=true or within=<group id> to list inside.";
    return res;
});

L.pathPoints = function (p, max) {
    var pts = [], n = p.pathPoints.length;
    for (var i = 0; i < n && i < max; i++) {
        var pp = p.pathPoints[i], o = { anchor: L.fromDoc(pp.anchor) };
        var lft = L.fromDoc(pp.leftDirection), rgt = L.fromDoc(pp.rightDirection);
        if (lft[0] !== o.anchor[0] || lft[1] !== o.anchor[1]) o.handleIn = lft;
        if (rgt[0] !== o.anchor[0] || rgt[1] !== o.anchor[1]) o.handleOut = rgt;
        if (pp.pointType === PointType.SMOOTH) o.smooth = true;
        pts.push(o);
    }
    return pts;
};

L.itemDetail = function (item, a) {
    var o = L.itemSummary(item, { fullText: true });
    o.geometricBounds = L.box(item, true);
    var b = o.bounds;
    o.center = [L.round(b.x + b.width / 2), L.round(b.y + b.height / 2)];
    o.onArtboard = L.artboardOfBounds(L.doc(), item.visibleBounds);
    var p = L.paintSource(item);
    if (p) {
        if (p.stroked) {
            o.strokeCap = L.safe(function () { return String(p.strokeCap).replace(/.*\./, "").replace("ENDCAP", "").toLowerCase(); }, null);
            o.strokeJoin = L.safe(function () { return String(p.strokeJoin).replace(/.*\./, "").replace("ENDJOIN", "").toLowerCase(); }, null);
            var d = L.safe(function () { return p.strokeDashes; }, []);
            if (d && d.length) o.strokeDashes = d;
        }
    }
    if (item.typename === "PathItem") {
        o.area = L.round(Math.abs(item.area));
        o.length = L.round(L.safe(function () { return item.length; }, 0));
        o.pointCount = item.pathPoints.length;
        var maxPts = L.has(a, "max_points") ? L.toNumber(a.max_points, "max_points") : 40;
        if (maxPts > 0) {
            o.points = L.pathPoints(item, maxPts);
            if (item.pathPoints.length > maxPts) o.pointsTruncated = true;
        }
    }
    if (item.typename === "TextFrame") {
        var tr = item.textRange, pa = L.safe(function () { return tr.paragraphAttributes; }, null), ca = tr.characterAttributes;
        o.textStyle = {
            font: L.fontOut(L.safe(function () { return ca.textFont; }, null)),
            size: L.safe(function () { return L.round(ca.size); }, null),
            leading: L.safe(function () { return ca.autoLeading ? "auto" : L.round(ca.leading); }, null),
            tracking: L.safe(function () { return ca.tracking; }, null),
            align: pa ? L.safe(function () { return String(pa.justification).replace(/.*\./, "").toLowerCase(); }, null) : null
        };
        o.paragraphs = L.safe(function () { return item.paragraphs.length; }, null);
        o.characters = L.safe(function () { return item.characters.length; }, null);
        if (o.textKind === "area") {
            var vis = 0;
            L.safe(function () { for (var li = 0; li < item.lines.length; li++) vis += item.lines[li].characters.length; return 1; });
            if (vis < o.characters) o.overflow = true;
        }
        var runs = [], n = L.safe(function () { return item.textRanges.length; }, 0);
        if (n > 1) {
            for (var r = 0; r < n && r < 30; r++) {
                var rng = item.textRanges[r];
                runs.push({ text: L.clip(rng.contents, 40), font: L.safe(function () { return rng.characterAttributes.textFont.name; }, null), size: L.safe(function () { return L.round(rng.characterAttributes.size); }, null), fill: L.safe(function () { return L.colorOut(rng.characterAttributes.fillColor); }, null) });
            }
            o.styleRuns = runs;
        }
    }
    if (item.typename === "GroupItem" || item.typename === "CompoundPathItem") {
        var kids = item.typename === "GroupItem" ? item.pageItems : item.pathItems, list = [];
        for (var k = 0; k < kids.length && k < 50; k++) list.push(L.itemSummary(kids[k], { noPaint: item.typename === "CompoundPathItem" }));
        o.childItems = list;
        if (kids.length > 50) o.childItemsTruncated = kids.length;
    }
    if (item.typename === "PlacedItem" || item.typename === "RasterItem") {
        o.embedded = item.typename === "RasterItem" ? L.safe(function () { return item.embedded; }, true) : false;
        o.resolutionPpi = L.safe(function () { return L.round(72 / Math.abs(item.matrix.mValueA) * (item.width / item.boundingBox[2])); }, undefined);
    }
    var parent = L.safe(function () { return item.parent; }, null);
    if (parent && parent.typename === "GroupItem") o.parentGroup = { id: L.itemId(parent), name: parent.name || undefined };
    var note = L.safe(function () { return item.note; }, "");
    if (note) o.note = note;
    var tags = L.safe(function () { return item.tags; }, null), tl = [];
    if (tags) for (var t = 0; t < tags.length; t++) if (tags[t].name !== "ILMCP_ID") tl.push({ name: tags[t].name, value: tags[t].value });
    if (tl.length) o.tags = tl;
    return o;
};

L.register("get_item", {}, function (a) {
    L.useArtboard(a.artboard);
    var items = L.items(a.items !== undefined ? a.items : a.item);
    var out = [];
    for (var i = 0; i < items.length && i < 20; i++) out.push(L.itemDetail(items[i], a));
    var res = { artboard: L.curAb().index, items: out };
    if (items.length > 20) res.truncated = items.length;
    return res;
});

L.register("list_resources", { noDoc: true }, function (a) {
    var kind = String(a.kind || "swatches").toLowerCase().replace(/\s+/g, "_");
    var search = L.has(a, "search") ? L.norm(a.search) : null, limit = L.has(a, "limit") ? L.toNumber(a.limit, "limit") : 80;
    var out = [], total = 0, i, coll;
    function add(o, keyText) {
        if (search && L.norm(keyText).indexOf(search) < 0) return;
        total++;
        if (out.length < limit) out.push(o);
    }
    if (kind === "fonts" || kind === "font") {
        var list = L.fontIndex(), fams = {}, order = [];
        for (i = 0; i < list.length; i++) {
            var f = list[i], key = f.family;
            if (search && L.norm(f.family + " " + f.style + " " + f.name).indexOf(search) < 0) continue;
            if (!fams[key]) { fams[key] = []; order.push(key); }
            fams[key].push({ style: f.style, name: f.name });
        }
        total = order.length;
        for (i = 0; i < order.length && out.length < limit; i++) out.push({ family: order[i], styles: fams[order[i]] });
        return { kind: "fonts", total: total, fonts: out, note: "Pass `name` (PostScript name) or 'Family Style' as `font` to add_text / update_text." };
    }
    if (app.documents.length === 0) throw L.err("NO_DOCUMENT", "No document is open.", "Fonts can be listed without a document; other resources need one.");
    var doc = L.doc();
    var KINDS = { swatches: 1, gradients: 1, symbols: 1, graphic_styles: 1, brushes: 1, character_styles: 1, paragraph_styles: 1, spots: 1 };
    if (!KINDS[kind]) throw L.err("BAD_VALUE", "Unknown resource kind '" + a.kind + "'.", "Use one of: fonts, swatches, gradients, symbols, graphic_styles, brushes, character_styles, paragraph_styles, spots.");
    if (kind === "swatches") { coll = doc.swatches; for (i = 0; i < coll.length; i++) add({ name: coll[i].name, color: L.colorOut(coll[i].color) }, coll[i].name); }
    if (kind === "gradients") { coll = doc.gradients; for (i = 0; i < coll.length; i++) add({ name: coll[i].name, type: coll[i].type === GradientType.RADIAL ? "radial" : "linear", stops: coll[i].gradientStops.length }, coll[i].name); }
    if (kind === "spots") { coll = doc.spots; for (i = 0; i < coll.length; i++) add({ name: coll[i].name, color: L.colorOut(coll[i].color) }, coll[i].name); }
    if (kind === "symbols") { coll = doc.symbols; for (i = 0; i < coll.length; i++) add({ name: coll[i].name }, coll[i].name); }
    if (kind === "graphic_styles") { coll = doc.graphicStyles; for (i = 0; i < coll.length; i++) add({ name: coll[i].name }, coll[i].name); }
    if (kind === "brushes") { coll = doc.brushes; for (i = 0; i < coll.length; i++) add({ name: coll[i].name }, coll[i].name); }
    if (kind === "character_styles") { coll = doc.characterStyles; for (i = 0; i < coll.length; i++) add({ name: coll[i].name }, coll[i].name); }
    if (kind === "paragraph_styles") { coll = doc.paragraphStyles; for (i = 0; i < coll.length; i++) add({ name: coll[i].name }, coll[i].name); }
    var r = { kind: kind, total: total };
    r[kind] = out;
    return r;
});

/*
 * Render part of the document to a PNG (for the model to look at). target: "artboard" (default),
 * "selection", "items", "document". The server downsizes the PNG.
 */
L.register("capture", {}, function (a) {
    var doc = L.doc(), bounds, label;
    var target = String(a.target || (L.has(a, "items") ? "items" : "artboard")).toLowerCase();
    L.useArtboard(a.artboard);
    if (target === "artboard") {
        bounds = L.curAb().rect;
        label = "artboard " + L.curAb().index + " '" + L.curAb().name + "'";
    } else if (target === "document") {
        var all = [];
        for (var i = 0; i < doc.artboards.length; i++) all.push(doc.artboards[i].artboardRect);
        bounds = L.unionBounds(all);
        label = "all artboards";
    } else {
        var items = L.items(target === "selection" ? "selection" : a.items), vb = [];
        for (var j = 0; j < items.length; j++) vb.push(items[j].visibleBounds);
        bounds = L.unionBounds(vb);
        var pad = L.has(a, "padding") ? L.len(a.padding, "padding") : 10;
        var yUp = bounds[1] > bounds[3];
        bounds = [bounds[0] - pad, bounds[1] + (yUp ? pad : -pad), bounds[2] + pad, bounds[3] - (yUp ? pad : -pad)];
        label = items.length + " item(s)";
    }
    var w = Math.abs(bounds[2] - bounds[0]), h = Math.abs(bounds[1] - bounds[3]);
    if (w < 1 || h < 1) throw L.err("EMPTY_AREA", "Nothing to capture (the area is empty).");
    var maxSize = L.has(a, "max_size") ? L.toNumber(a.max_size, "max_size") : 1024;
    /* imageCapture needs >= 72 ppi; the server downsizes to max_size. Cap huge renders at ~4000 px. */
    var res = Math.min(600, 72 * (maxSize * 1.5) / Math.max(w, h));
    res = Math.max(72, Math.min(res, 72 * 4000 / Math.max(w, h)));
    var file = new File(a.output_path);
    var opts = new ImageCaptureOptions();
    opts.resolution = res;
    opts.antiAliasing = true;
    opts.transparency = !!(a.transparent && L.toBool(a.transparent));
    L.withPinsHidden(doc, function () { doc.imageCapture(file, bounds, opts); });
    if (!file.exists) throw L.err("CAPTURE_FAILED", "Illustrator did not write the capture image.");
    return { path: file.fsName, target: label, widthPt: L.round(w), heightPt: L.round(h), box: L.boxFromBounds(bounds) };
});

/*
 * Overview of the document for the project memory (.claude/CLAUDE.md snapshot): artboards, layers,
 * fonts and colors in use, document swatches, images. Bounded so it stays fast on big files.
 */
L.register("doc_snapshot", {}, function (a) {
    var doc = L.doc(), i, j, truncated = false, MAX_TEXT = 400, MAX_PATHS = 2000;
    var o = {
        illustratorVersion: app.version,
        document: L.commentDoc(doc),
        artboards: [],
        layers: [],
        fonts: [],
        colors: [],
        swatches: [],
        images: { linked: 0, embedded: 0, missing: [], files: [] },
        counts: { items: doc.pageItems.length, paths: doc.pathItems.length, text: doc.textFrames.length, groups: doc.groupItems.length }
    };
    o.document.colorMode = doc.documentColorSpace === DocumentColorSpace.CMYK ? "CMYK" : "RGB";
    o.document.rulerUnits = L.safe(function () { return String(doc.rulerUnits).replace("RulerUnits.", ""); }, null);
    for (i = 0; i < doc.artboards.length; i++) {
        var s = L.artboardSummary(doc, i);
        o.artboards.push({ index: s.index, name: s.name, width: s.width, height: s.height });
    }
    for (i = 0; i < doc.layers.length; i++) {
        var ly = doc.layers[i];
        if (L.isCommentsLayer(ly)) continue;
        var lo = { name: ly.name, items: ly.pageItems.length };
        if (ly.locked) lo.locked = true;
        if (!ly.visible) lo.hidden = true;
        o.layers.push(lo);
    }
    /* fonts: first and last character of each text frame */
    var fonts = {}, fontList = [];
    function addFont(range) {
        var f = L.safe(function () { return range.characterAttributes.textFont; }, null);
        if (!f) return;
        var n = L.safe(function () { return f.family + " " + f.style; }, null) || L.safe(function () { return f.name; }, null);
        if (n && !fonts[n]) { fonts[n] = 1; fontList.push(n); }
    }
    for (i = 0; i < doc.textFrames.length; i++) {
        if (i >= MAX_TEXT) { truncated = true; break; }
        var tf = doc.textFrames[i], chars = L.safe(function () { return tf.characters; }, null);
        if (!chars || !chars.length) continue;
        addFont(chars[0]);
        if (chars.length > 1) addFont(chars[chars.length - 1]);
    }
    o.fonts = fontList.slice(0, 30);
    /* fill / stroke colors by frequency */
    var counts = {}, keys = [];
    function addColor(c) {
        var v = L.colorOut(c);
        if (v && typeof v === "object" && v.spot) v = v.spot + " (spot)";
        if (typeof v !== "string" || v === "none") return;
        if (!counts[v]) { counts[v] = 0; keys.push(v); }
        counts[v]++;
    }
    for (i = 0; i < doc.pathItems.length; i++) {
        if (i >= MAX_PATHS) { truncated = true; break; }
        var p = doc.pathItems[i];
        if (L.isPinItem(p)) continue;
        if (L.safe(function () { return p.filled; }, false)) addColor(L.safe(function () { return p.fillColor; }, null));
        if (L.safe(function () { return p.stroked; }, false)) addColor(L.safe(function () { return p.strokeColor; }, null));
    }
    keys.sort(function (x, y) { return counts[y] - counts[x]; });
    o.colors = keys.slice(0, 16);
    /* swatches the user organised (named swatch groups) and spot colors */
    L.safe(function () {
        for (i = 1; i < doc.swatchGroups.length && o.swatches.length < 30; i++) {
            var sg = doc.swatchGroups[i], all = sg.getAllSwatches();
            for (j = 0; j < all.length && o.swatches.length < 30; j++) o.swatches.push(sg.name + "/" + all[j].name);
        }
        for (i = 0; i < doc.spots.length && o.swatches.length < 30; i++) {
            if (doc.spots[i].name.charAt(0) !== "[") o.swatches.push(doc.spots[i].name + " (spot)");
        }
        return 1;
    });
    for (i = 0; i < doc.placedItems.length && i < 200; i++) {
        var pl = doc.placedItems[i];
        o.images.linked++;
        var f = L.safe(function () { return pl.file; }, null);
        if (!f || !f.exists) o.images.missing.push(L.safe(function () { return decodeURI(pl.file.name); }, pl.name || "?"));
        else if (o.images.files.length < 12) o.images.files.push(decodeURI(f.name));
    }
    o.images.embedded = doc.rasterItems.length;
    if (truncated) o.truncated = true;
    return o;
});
