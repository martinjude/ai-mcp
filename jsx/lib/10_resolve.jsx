/* 10_resolve.jsx - documents, artboards & coordinates, items, layers, colors, fonts. */

L.doc = function () { return app.activeDocument; };

/* ---------------------------------------------------------------- artboards & coordinates
 *
 * Illustrator scripting uses document coordinates where y usually grows UP. Every tool works
 * in "artboard space" instead: origin at the artboard's top-left, y grows DOWN, units = points.
 * L._ab is the artboard used for the current call (set by L.useArtboard).
 */

L.artboardNames = function (doc) {
    var out = [];
    for (var i = 0; i < doc.artboards.length; i++) out.push((i + 1) + ": " + doc.artboards[i].name);
    return out;
};

/* 1-based index from an artboard reference (number, numeric string or name). */
L.artboardIndex = function (ref, doc) {
    doc = doc || L.doc();
    if (ref === undefined || ref === null || ref === "" || ref === "active") return doc.artboards.getActiveArtboardIndex() + 1;
    if (typeof ref === "number" || (typeof ref === "string" && /^\s*\d+\s*$/.test(ref))) {
        var n = Math.round(Number(ref));
        if (n >= 1 && n <= doc.artboards.length) return n;
        throw L.err("ARTBOARD_NOT_FOUND", "There is no artboard " + n + " (the document has " + doc.artboards.length + ").", "Artboards are numbered from 1: " + L.artboardNames(doc).join(" | "));
    }
    var s = String(ref), i, names = [];
    for (i = 0; i < doc.artboards.length; i++) {
        names.push(doc.artboards[i].name);
        if (doc.artboards[i].name === s) return i + 1;
    }
    for (i = 0; i < doc.artboards.length; i++) if (L.norm(doc.artboards[i].name) === L.norm(s)) return i + 1;
    var sug = L.suggest(s, names);
    throw L.err("ARTBOARD_NOT_FOUND", "No artboard named '" + s + "'.", (sug.length ? "Did you mean: " + sug.join(", ") + "? " : "") + "Artboards: " + L.artboardNames(doc).join(" | "));
};

L.abInfo = function (index, doc) {
    doc = doc || L.doc();
    var ab = doc.artboards[index - 1], r = ab.artboardRect;
    return { index: index, name: ab.name, rect: r, yUp: r[1] > r[3] };
};

/* Select the artboard that coordinates in this call refer to. */
L.useArtboard = function (ref) {
    L._ab = L.abInfo(L.artboardIndex(ref));
    return L._ab;
};
L.curAb = function () { return L._ab || L.useArtboard(); };

/* artboard [x, y] -> document [x, y] */
L.toDoc = function (p) {
    var ab = L.curAb();
    return [ab.rect[0] + p[0], ab.yUp ? ab.rect[1] - p[1] : ab.rect[1] + p[1]];
};
/* document [x, y] -> artboard [x, y] */
L.fromDoc = function (p) {
    var ab = L.curAb();
    return [L.round(p[0] - ab.rect[0]), L.round(ab.yUp ? ab.rect[1] - p[1] : p[1] - ab.rect[1])];
};
/* artboard delta -> document delta */
L.dDoc = function (dx, dy) { return [dx, L.curAb().yUp ? -dy : dy]; };

/* Illustrator bounds [l, t, r, b] (document) -> {x, y, width, height} in artboard space. */
L.boxFromBounds = function (b) {
    var tl = L.fromDoc([b[0], b[1]]), br = L.fromDoc([b[2], b[3]]);
    var x = Math.min(tl[0], br[0]), y = Math.min(tl[1], br[1]);
    return { x: L.round(x), y: L.round(y), width: L.round(Math.abs(br[0] - tl[0])), height: L.round(Math.abs(br[1] - tl[1])) };
};

/* Artboard-space box -> Illustrator bounds [l, t, r, b]. */
L.boundsFromBox = function (x, y, w, h) {
    var tl = L.toDoc([x, y]), br = L.toDoc([x + w, y + h]);
    return [tl[0], tl[1], br[0], br[1]];
};

L.unionBounds = function (list) {
    var u = null;
    for (var i = 0; i < list.length; i++) {
        var b = list[i];
        if (!u) { u = b.slice(0); continue; }
        u[0] = Math.min(u[0], b[0]); u[2] = Math.max(u[2], b[2]);
        if (L.curAb().yUp) { u[1] = Math.max(u[1], b[1]); u[3] = Math.min(u[3], b[3]); } else { u[1] = Math.min(u[1], b[1]); u[3] = Math.max(u[3], b[3]); }
    }
    return u;
};

/* Box of an item in artboard space (visible bounds include stroke width; geometric bounds do not). */
L.box = function (item, geometric) {
    return L.boxFromBounds(geometric ? item.geometricBounds : item.visibleBounds);
};

L.artboardSummary = function (doc, i, ref) {
    var ab = doc.artboards[i], r = ab.artboardRect, first = ref || doc.artboards[0].artboardRect;
    var yUp = r[1] > r[3];
    return {
        index: i + 1,
        name: ab.name,
        width: L.round(Math.abs(r[2] - r[0])),
        height: L.round(Math.abs(r[3] - r[1])),
        x: L.round(r[0] - first[0]),
        y: L.round(yUp ? first[1] - r[1] : r[1] - first[1]),
        active: doc.artboards.getActiveArtboardIndex() === i
    };
};

/* Which artboard (1-based) contains the center of these bounds, or null. */
L.artboardOfBounds = function (doc, b) {
    var cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
    for (var i = 0; i < doc.artboards.length; i++) {
        var r = doc.artboards[i].artboardRect;
        if (cx >= Math.min(r[0], r[2]) && cx <= Math.max(r[0], r[2]) && cy >= Math.min(r[1], r[3]) && cy <= Math.max(r[1], r[3])) return i + 1;
    }
    return null;
};

/* ---------------------------------------------------------------- item identity */

L.hasUuid = function () {
    var s = L.state();
    if (s.hasUuid === undefined) {
        s.hasUuid = L.safe(function () { return typeof Document.prototype.getPageItemFromUuid === "function"; }, false) || L.aiVersion >= 24;
    }
    return s.hasUuid;
};

/* Stable id for an item: Illustrator's uuid (AI 24+), else a hidden tag we add. */
L.itemId = function (item) {
    var u = L.safe(function () { return item.uuid; }, null);
    if (u !== null && u !== undefined && u !== "") return String(u);
    var tags = L.safe(function () { return item.tags; }, null);
    if (!tags) return null;
    for (var i = 0; i < tags.length; i++) if (tags[i].name === "ILMCP_ID") return tags[i].value;
    var id = "t" + new Date().getTime().toString(36) + (L.state().nextId++);
    L.safe(function () { var t = tags.add(); t.name = "ILMCP_ID"; t.value = id; return t; });
    return id;
};

L.findById = function (doc, id) {
    id = String(id);
    if (/^\d+$/.test(id)) {
        var it = L.safe(function () { return doc.getPageItemFromUuid(id); }, null);
        if (it) return it;
    }
    if (id.charAt(0) === "t") {
        for (var i = 0; i < doc.pageItems.length; i++) {
            var tags = L.safe(function () { return doc.pageItems[i].tags; }, null);
            if (!tags) continue;
            for (var j = 0; j < tags.length; j++) if (tags[j].name === "ILMCP_ID" && tags[j].value === id) return doc.pageItems[i];
        }
    }
    return null;
};

L.isPageItem = function (v) {
    var t = L.safe(function () { return v.typename; }, "");
    return t === "PathItem" || t === "CompoundPathItem" || t === "GroupItem" || t === "TextFrame" || t === "PlacedItem" ||
        t === "RasterItem" || t === "SymbolItem" || t === "MeshItem" || t === "PluginItem" || t === "GraphItem" ||
        t === "NonNativeItem" || t === "LegacyTextItem";
};

L.KINDS = {
    PathItem: "path", CompoundPathItem: "compound_path", GroupItem: "group", TextFrame: "text", PlacedItem: "placed_image",
    RasterItem: "raster_image", SymbolItem: "symbol", MeshItem: "mesh", PluginItem: "plugin", GraphItem: "graph",
    NonNativeItem: "non_native", LegacyTextItem: "legacy_text"
};

L.kind = function (item) {
    var k = L.KINDS[item.typename] || String(item.typename).toLowerCase();
    if (k === "group" && L.safe(function () { return item.clipped; }, false)) return "clip_group";
    return k;
};

/* What the Layers panel shows for the item. */
L.displayName = function (item) {
    if (item.name) return item.name;
    if (item.typename === "TextFrame") return L.clip(L.safe(function () { return item.contents; }, ""), 40);
    return "<" + L.kind(item) + ">";
};

L.layerOf = function (item) {
    return L.safe(function () { return item.layer; }, null);
};

/* ---------------------------------------------------------------- item resolution */

L._allItems = function (doc) {
    var out = [], pins = L.commentsLayer(doc, false) !== null;
    for (var i = 0; i < doc.pageItems.length; i++) if (!pins || !L.isPinItem(doc.pageItems[i])) out.push(doc.pageItems[i]);
    return out;
};

L._itemCandidates = function (doc) {
    var names = [], n = 0;
    for (var i = 0; i < doc.pageItems.length && n < 400; i++) {
        var it = doc.pageItems[i];
        if (it.name) { names.push(it.name); n++; }
        else if (it.typename === "TextFrame") { names.push(L.clip(L.safe(function () { return it.contents; }, ""), 30)); n++; }
    }
    return names;
};

/* One item from a reference: id (from list_items), "id:<id>", name, or text contents. */
L.item = function (ref, doc) {
    doc = doc || L.doc();
    if (ref === undefined || ref === null || ref === "") throw L.err("BAD_VALUE", "Missing item reference.", "Pass an item id from list_items, or an item name.");
    if (typeof ref === "object" && L.isPageItem(ref)) return ref;
    if (typeof ref === "object" && ref !== null && L.has(ref, "id")) ref = ref.id;
    var s = L.trim(String(ref)), it, i, all;
    var m = s.match(/^(?:id|uuid)\s*:\s*(\S+)$/i);
    if (m) {
        it = L.findById(doc, m[1]);
        if (it) return it;
        throw L.err("ITEM_NOT_FOUND", "No item with id " + m[1] + ".", "The item may have been deleted, grouped or expanded (which creates new ids). Call list_items for current ids.");
    }
    if (/^\d+$/.test(s) || /^t[0-9a-z]+$/.test(s)) {
        it = L.findById(doc, s);
        if (it) return it;
    }
    all = L._allItems(doc);
    var hits = [];
    for (i = 0; i < all.length; i++) if (all[i].name === s) hits.push(all[i]);
    if (!hits.length) for (i = 0; i < all.length; i++) if (all[i].name && L.norm(all[i].name) === L.norm(s)) hits.push(all[i]);
    if (!hits.length) {
        for (i = 0; i < all.length; i++) {
            if (all[i].typename === "TextFrame" && !all[i].name) {
                var c = L.safe(function () { return all[i].contents; }, "");
                if (L.norm(c) === L.norm(s)) hits.push(all[i]);
            }
        }
    }
    if (hits.length === 1) return hits[0];
    if (hits.length > 1) {
        L.warn(hits.length + " items are named '" + s + "'; used the topmost one (id " + L.itemId(hits[0]) + "). Use ids to be precise.");
        return hits[0];
    }
    var sug = L.suggest(s, L._itemCandidates(doc));
    throw L.err("ITEM_NOT_FOUND", "No item named or with id '" + s + "'.",
        (sug.length ? "Did you mean: " + sug.join(", ") + "? " : "") + "Call list_items to see item ids and names.");
};

L.selectionItems = function (doc) {
    var sel = doc.selection, out = [];
    if (!sel || typeof sel === "string" || !sel.length) return out;
    for (var i = 0; i < sel.length; i++) if (L.isPageItem(sel[i])) out.push(sel[i]);
    return out;
};

/*
 * Several items. `refs` may be: undefined / "selection" (current selection), "all" (every top-level
 * item on unlocked layers), "layer:<name>" (top-level items of a layer), one ref, or an array of refs.
 */
L.items = function (refs, opts) {
    var doc = L.doc(), out = [], i, list;
    opts = opts || {};
    if (refs === undefined || refs === null || refs === "" || refs === "selection") {
        out = L.selectionItems(doc);
        if (!out.length) {
            throw L.err("NOTHING_SELECTED", "No items were given and nothing is selected in Illustrator.",
                "Pass `items` (ids or names from list_items), or select items first with select_items.");
        }
        return out;
    }
    if (refs === "all") {
        for (i = 0; i < doc.layers.length; i++) if (!L.isCommentsLayer(doc.layers[i])) L._layerTopItems(doc.layers[i], out, true);
        return out;
    }
    list = L.list(refs);
    for (i = 0; i < list.length; i++) {
        var r = list[i];
        if (typeof r === "string" && /^layer\s*:/i.test(r)) {
            L._layerTopItems(L.layer(r.replace(/^layer\s*:\s*/i, "")), out, false);
            continue;
        }
        if (r === "selection") { out = out.concat(L.selectionItems(doc)); continue; }
        var it = L.item(r, doc);
        if (L.indexOf(out, it) < 0) out.push(it);
    }
    if (!out.length && !opts.allowEmpty) throw L.err("NOTHING_FOUND", "The item list is empty.", "Pass item ids or names from list_items.");
    return out;
};

L._layerTopItems = function (layer, out, recurseSublayers) {
    if (layer.locked || !layer.visible) { if (!recurseSublayers) L.warn("Layer '" + layer.name + "' is locked or hidden."); }
    for (var i = 0; i < layer.pageItems.length; i++) out.push(layer.pageItems[i]);
    if (recurseSublayers) for (var j = 0; j < layer.layers.length; j++) L._layerTopItems(layer.layers[j], out, true);
};

/* Sort items in stacking order: topmost first. */
L.sortByZ = function (items) {
    var doc = L.doc(), order = [], i, j;
    var all = L._allItems(doc);
    for (i = 0; i < items.length; i++) {
        var pos = -1;
        for (j = 0; j < all.length; j++) if (all[j] === items[i]) { pos = j; break; }
        order.push({ it: items[i], p: pos });
    }
    order.sort(function (a, b) { return a.p - b.p; });
    var out = [];
    for (i = 0; i < order.length; i++) out.push(order[i].it);
    return out;
};

/* ---------------------------------------------------------------- layers */

L.allLayers = function (container, out, prefix) {
    out = out || [];
    for (var i = 0; i < container.layers.length; i++) {
        var ly = container.layers[i];
        out.push({ layer: ly, path: (prefix ? prefix + "/" : "") + ly.name });
        L.allLayers(ly, out, (prefix ? prefix + "/" : "") + ly.name);
    }
    return out;
};

/* Find a layer by name, "Parent/Child" path, or 1-based top-level index. */
L.layer = function (ref, opts) {
    var doc = L.doc(), all = L.allLayers(doc), i, names = [];
    opts = opts || {};
    if (ref === undefined || ref === null || ref === "") return doc.activeLayer;
    if (typeof ref === "object" && ref.typename === "Layer") return ref;
    var s = L.trim(String(ref));
    if (/^\d+$/.test(s)) {
        var n = Number(s);
        if (n >= 1 && n <= doc.layers.length) return doc.layers[n - 1];
    }
    for (i = 0; i < all.length; i++) { names.push(all[i].path); if (all[i].layer.name === s || all[i].path === s) return all[i].layer; }
    for (i = 0; i < all.length; i++) if (L.norm(all[i].layer.name) === L.norm(s) || L.norm(all[i].path) === L.norm(s)) return all[i].layer;
    if (opts.create) {
        var ly = doc.layers.add();
        ly.name = s;
        L.warn("Created a new layer '" + s + "' because no layer had that name.");
        return ly;
    }
    var sug = L.suggest(s, names);
    throw L.err("LAYER_NOT_FOUND", "No layer named '" + s + "'.", (sug.length ? "Did you mean: " + sug.join(", ") + "? " : "") + "Layers: " + names.slice(0, 40).join(" | "));
};

/* Where new art goes: an existing group (by ref) or a layer (created if missing). */
L.container = function (args) {
    if (L.has(args, "group")) {
        var g = L.item(args.group);
        if (g.typename !== "GroupItem") throw L.err("BAD_VALUE", "'" + args.group + "' is a " + L.kind(g) + ", not a group.");
        return g;
    }
    var ly = L.layer(args.layer, { create: true });
    if (ly.locked) throw L.err("LAYER_LOCKED", "Layer '" + ly.name + "' is locked.", "Unlock it with manage_layers (action 'unlock'), or pass another `layer`.");
    if (!ly.visible) L.warn("Layer '" + ly.name + "' is hidden, so the new item is not visible.");
    return ly;
};

L.layerSummary = function (ly, deep) {
    var o = { name: ly.name, items: ly.pageItems.length };
    if (!ly.visible) o.visible = false;
    if (ly.locked) o.locked = true;
    if (L.safe(function () { return !ly.printable; }, false)) o.printable = false;
    if (L.safe(function () { return ly.isTemplate; }, false)) o.template = true;
    if (ly.opacity !== 100) o.opacity = L.round(ly.opacity);
    if (L.doc().activeLayer === ly) o.active = true;
    if (ly.layers.length) {
        o.sublayers = [];
        for (var i = 0; i < ly.layers.length; i++) o.sublayers.push(deep === false ? ly.layers[i].name : L.layerSummary(ly.layers[i], deep));
    }
    return o;
};

/* ---------------------------------------------------------------- colors */

L.NAMED = {
    white: "FFFFFF", black: "000000", red: "FF0000", green: "008000", lime: "00FF00", blue: "0000FF", yellow: "FFFF00",
    cyan: "00FFFF", magenta: "FF00FF", orange: "FFA500", purple: "800080", pink: "FFC0CB", gray: "808080", grey: "808080",
    lightgray: "D3D3D3", lightgrey: "D3D3D3", darkgray: "404040", darkgrey: "404040", navy: "000080", teal: "008080",
    gold: "FFD700", brown: "8B4513", beige: "F5F5DC", maroon: "800000", olive: "808000", silver: "C0C0C0",
    coral: "FF7F50", salmon: "FA8072", tomato: "FF6347", crimson: "DC143C", indigo: "4B0082", violet: "EE82EE",
    turquoise: "40E0D0", skyblue: "87CEEB", tan: "D2B48C", khaki: "F0E68C", mint: "98FF98", ivory: "FFFFF0"
};

L.rgb = function (r, g, b) {
    var c = new RGBColor();
    c.red = Math.max(0, Math.min(255, Math.round(r)));
    c.green = Math.max(0, Math.min(255, Math.round(g)));
    c.blue = Math.max(0, Math.min(255, Math.round(b)));
    return c;
};
L.hexColor = function (h) {
    if (h.length === 3) h = h.charAt(0) + h.charAt(0) + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2);
    return L.rgb(parseInt(h.substr(0, 2), 16), parseInt(h.substr(2, 2), 16), parseInt(h.substr(4, 2), 16));
};
L.cmyk = function (c, m, y, k) {
    var o = new CMYKColor();
    o.cyan = c; o.magenta = m; o.yellow = y; o.black = k;
    return o;
};

L.swatch = function (name, doc) {
    doc = doc || L.doc();
    var s = String(name), i, names = [];
    for (i = 0; i < doc.swatches.length; i++) { names.push(doc.swatches[i].name); if (doc.swatches[i].name === s) return doc.swatches[i]; }
    for (i = 0; i < doc.swatches.length; i++) if (L.norm(doc.swatches[i].name) === L.norm(s)) return doc.swatches[i];
    return { notFound: true, names: names };
};

/*
 * Color from: '#RGB' / '#RRGGBB', a CSS name, 'rgb(r,g,b)', [r,g,b] (0-255, or 0-1 if all <= 1),
 * 'cmyk(c,m,y,k)' or {c,m,y,k} (0-100), 'gray(50)' (% black), 'none', a swatch name ('swatch:Name' or
 * plain), or a gradient (object or CSS 'linear-gradient(...)' / 'radial-gradient(...)').
 * Returns an Illustrator Color. Gradients return { gradientColor, angle } via L.gradient.
 */
L.color = function (v, label) {
    label = label || "color";
    if (v === null || v === false) return new NoColor();
    if (typeof v === "object" && !(v instanceof Array)) {
        if (L.has(v, "stops") || L.has(v, "gradient")) return L.gradient(v, label);
        if (L.has(v, "c") || L.has(v, "cyan")) return L.cmyk(L.toNumber(L.has(v, "c") ? v.c : v.cyan, label), L.toNumber(L.has(v, "m") ? v.m : v.magenta, label), L.toNumber(L.has(v, "y") ? v.y : v.yellow, label), L.toNumber(L.has(v, "k") ? v.k : v.black, label));
        if (L.has(v, "r") || L.has(v, "red")) return L.color([L.has(v, "r") ? v.r : v.red, L.has(v, "g") ? v.g : v.green, L.has(v, "b") ? v.b : v.blue], label);
        if (L.has(v, "hex")) return L.color(v.hex, label);
        if (L.has(v, "swatch")) return L.color("swatch:" + v.swatch, label);
    }
    if (v instanceof Array) {
        var a = L.toArray(v, label);
        if (a.length === 4) return L.cmyk(a[0], a[1], a[2], a[3]);
        if (a.length < 3) throw L.err("BAD_VALUE", label + " needs 3 components [r, g, b].", "Use '#FF8800', 'white', [255, 136, 0] or 'cmyk(0,50,100,0)'.");
        var unit = a[0] <= 1 && a[1] <= 1 && a[2] <= 1;
        return unit ? L.rgb(a[0] * 255, a[1] * 255, a[2] * 255) : L.rgb(a[0], a[1], a[2]);
    }
    if (typeof v !== "string") throw L.err("BAD_VALUE", "Can't read a " + label + " from " + L.describe(v) + ".", "Use '#FF8800', 'white', [255, 136, 0], 'cmyk(0,50,100,0)' or 'none'.");
    var raw = L.trim(v), s = raw.toLowerCase().replace(/\s+/g, ""), m;
    if (s === "none" || s === "transparent" || s === "nocolor" || s === "") return new NoColor();
    if (/^(linear|radial)-gradient\(/.test(s)) return L.gradient(raw, label);
    if ((m = s.match(/^(#|0x)?([0-9a-f]{3}|[0-9a-f]{6})$/))) return L.hexColor(m[2]);
    if ((m = s.match(/^#?([0-9a-f]{6})[0-9a-f]{2}$/))) return L.hexColor(m[1]);
    if (L.NAMED[s]) return L.hexColor(L.NAMED[s]);
    if ((m = s.match(/^rgba?\(([^\)]*)\)$/))) return L.color(L.toArray(m[1], label).slice(0, 3), label);
    if ((m = s.match(/^cmyk\(([^\)]*)\)$/))) {
        var k = L.toArray(m[1].replace(/%/g, ""), label);
        if (k.length !== 4) throw L.err("BAD_VALUE", "cmyk() needs 4 values 0-100.");
        return L.cmyk(k[0], k[1], k[2], k[3]);
    }
    if ((m = s.match(/^gr[ae]y\(([\d\.]+)%?\)$/))) { var g = new GrayColor(); g.gray = Number(m[1]); return g; }
    var sw = L.swatch(raw.replace(/^swatch\s*:\s*/i, ""));
    if (!sw.notFound) return sw.color;
    var sug = L.suggest(raw.replace(/^swatch\s*:\s*/i, ""), sw.names.concat(["none"]));
    throw L.err("BAD_VALUE", "Can't read a " + label + " from '" + raw + "'.",
        "Use '#FF8800', a CSS color name, 'rgb(255,136,0)', 'cmyk(0,50,100,0)', 'none', a gradient like 'linear-gradient(90deg, #ff0000, #0000ff)', or a swatch name" +
        (sug.length ? " (close swatches: " + sug.join(", ") + ")" : "") + ".");
};

L._hex2 = function (n) { var h = Math.round(n).toString(16).toUpperCase(); return h.length < 2 ? "0" + h : h; };

/* Plain JSON for an Illustrator color. */
L.colorOut = function (c) {
    if (!c) return null;
    switch (c.typename) {
        case "RGBColor": return "#" + L._hex2(c.red) + L._hex2(c.green) + L._hex2(c.blue);
        case "CMYKColor": return "cmyk(" + L.round(c.cyan, 1) + "," + L.round(c.magenta, 1) + "," + L.round(c.yellow, 1) + "," + L.round(c.black, 1) + ")";
        case "GrayColor": return "gray(" + L.round(c.gray, 1) + "%)";
        case "NoColor": return "none";
        case "SpotColor": return { spot: L.safe(function () { return c.spot.name; }, "?"), tint: L.round(c.tint, 1), color: L.colorOut(L.safe(function () { return c.spot.color; }, null)) };
        case "PatternColor": return { pattern: L.safe(function () { return c.pattern.name; }, "?") };
        case "GradientColor":
            var g = c.gradient, stops = [];
            for (var i = 0; i < g.gradientStops.length; i++) {
                var st = g.gradientStops[i], so = { color: L.colorOut(st.color), position: L.round(st.rampPoint, 1) };
                var op = L.safe(function () { return st.opacity; }, 100);
                if (op !== 100) so.opacity = L.round(op, 1);
                stops.push(so);
            }
            return { gradient: g.name, type: g.type === GradientType.RADIAL ? "radial" : "linear", angle: L.round(90 - L.safe(function () { return c.angle; }, 0), 1), stops: stops };
    }
    return String(c.typename);
};

/*
 * Gradient spec -> { gradient: GradientColor, angle: css degrees, type }.
 * Object: { type: "linear"|"radial", angle (CSS deg, default 90 = left to right),
 *           stops: ["#f00", "#00f"] or [{ color, position (0-100), opacity (0-100) }] }
 * String: "linear-gradient(180deg, #ff0000 0%, #0000ff 100%)", "radial-gradient(#fff, #000)".
 */
L.gradient = function (spec, label) {
    var type = "linear", angle = 90, stops = [], i;
    if (typeof spec === "string") {
        var m = L.trim(spec).match(/^(linear|radial)-gradient\(([\s\S]*)\)$/i);
        if (!m) throw L.err("BAD_VALUE", "Can't read gradient '" + spec + "'.", "Example: 'linear-gradient(90deg, #ff0000, #0000ff)'.");
        type = m[1].toLowerCase();
        var parts = L._splitTop(m[2]);
        if (parts.length && /^\s*-?[\d\.]+\s*deg\s*$/i.test(parts[0])) { angle = parseFloat(parts.shift()); }
        else if (parts.length && /^\s*to\s+/i.test(parts[0])) {
            var dir = L.trim(parts.shift()).toLowerCase().replace(/\s+/g, " ");
            var DIRS = { "to right": 90, "to left": 270, "to bottom": 180, "to top": 0, "to bottom right": 135, "to right bottom": 135, "to top right": 45, "to right top": 45, "to bottom left": 225, "to left bottom": 225, "to top left": 315, "to left top": 315 };
            if (DIRS[dir] !== undefined) angle = DIRS[dir];
        } else if (type === "linear") angle = 180;
        if (type === "radial" && parts.length && /^\s*(circle|ellipse)/i.test(parts[0])) parts.shift();
        for (i = 0; i < parts.length; i++) {
            var pm = L.trim(parts[i]).match(/^(.*?)(?:\s+(-?[\d\.]+)%)?$/);
            stops.push(pm[2] !== undefined && pm[2] !== "" ? { color: L.trim(pm[1]), position: Number(pm[2]) } : { color: L.trim(pm[1]) });
        }
    } else {
        if (L.has(spec, "gradient") && !L.has(spec, "stops")) {
            var gname = String(spec.gradient), doc = L.doc();
            for (i = 0; i < doc.gradients.length; i++) {
                if (doc.gradients[i].name === gname) { var gcx = new GradientColor(); gcx.gradient = doc.gradients[i]; return { gradientColor: gcx, angle: L.has(spec, "angle") ? L.toNumber(spec.angle, "angle") : 90, type: "named" }; }
            }
            throw L.err("BAD_VALUE", "No gradient named '" + gname + "'.", "Give `stops` to create one, e.g. { type: 'linear', angle: 90, stops: ['#ff0000', '#0000ff'] }.");
        }
        if (L.has(spec, "type")) type = String(spec.type).toLowerCase();
        if (L.has(spec, "angle")) angle = L.toNumber(spec.angle, "gradient angle");
        stops = L.list(spec.stops);
    }
    if (stops.length < 2) throw L.err("BAD_VALUE", "A gradient needs at least 2 stops.", "Example: { type: 'linear', angle: 90, stops: ['#ff0000', '#0000ff'] }");
    if (type !== "linear" && type !== "radial") throw L.err("BAD_VALUE", "Gradient type must be 'linear' or 'radial'.");

    var g = L.doc().gradients.add();
    g.type = type === "radial" ? GradientType.RADIAL : GradientType.LINEAR;
    while (g.gradientStops.length < stops.length) g.gradientStops.add();
    for (i = 0; i < stops.length; i++) {
        var s = stops[i], st = g.gradientStops[i];
        if (typeof s === "string" || s instanceof Array) s = { color: s };
        var pos = L.has(s, "position") ? L.toNumber(String(s.position).replace("%", ""), "stop position") : (i * 100) / (stops.length - 1);
        st.rampPoint = Math.max(0, Math.min(100, pos));
        st.midPoint = 50;
        st.color = L.color(s.color, "gradient stop color");
        if (L.has(s, "opacity")) L.safe(function () { st.opacity = L.toNumber(s.opacity, "stop opacity"); return 1; });
    }
    var gc = new GradientColor();
    gc.gradient = g;
    return { gradientColor: gc, angle: angle, type: type };
};

/* Split "a, rgb(1,2,3) 10%, b" on top-level commas. */
L._splitTop = function (s) {
    var out = [], depth = 0, cur = "", i, ch;
    for (i = 0; i < s.length; i++) {
        ch = s.charAt(i);
        if (ch === "(") depth++;
        if (ch === ")") depth--;
        if (ch === "," && depth === 0) { out.push(L.trim(cur)); cur = ""; } else cur += ch;
    }
    if (L.trim(cur) !== "") out.push(L.trim(cur));
    return out;
};

/* ---------------------------------------------------------------- fonts */

L.fontIndex = function () {
    var s = L.state();
    if (s.fonts && s.fonts.count === app.textFonts.length) return s.fonts.list;
    var list = [], f;
    for (var i = 0; i < app.textFonts.length; i++) {
        f = app.textFonts[i];
        list.push({ name: f.name, family: L.safe(function () { return f.family; }, f.name), style: L.safe(function () { return f.style; }, "") });
    }
    s.fonts = { count: app.textFonts.length, list: list };
    return list;
};

/* TextFont from a PostScript name ('Arial-BoldMT'), 'Family Style' ('Arial Bold'), or family ('Arial'). */
L.font = function (ref) {
    var s = L.trim(String(ref));
    var direct = L.safe(function () { return app.textFonts.getByName(s); }, null);
    if (direct) return direct;
    var list = L.fontIndex(), n = L.norm(s), i, f, fam = [];
    for (i = 0; i < list.length; i++) {
        f = list[i];
        if (L.norm(f.name) === n || L.norm(f.family + " " + f.style) === n || L.norm(f.family + "-" + f.style) === n) return app.textFonts.getByName(f.name);
    }
    for (i = 0; i < list.length; i++) if (L.norm(list[i].family) === n) fam.push(list[i]);
    if (fam.length) {
        var pref = ["regular", "roman", "book", "normal", "medium"];
        for (var p = 0; p < pref.length; p++) for (i = 0; i < fam.length; i++) if (L.norm(fam[i].style) === pref[p]) return app.textFonts.getByName(fam[i].name);
        return app.textFonts.getByName(fam[0].name);
    }
    var cands = [];
    for (i = 0; i < list.length; i++) cands.push(list[i].family + " " + list[i].style);
    var sug = L.suggest(s, cands, 6);
    throw L.err("FONT_NOT_FOUND", "Font '" + s + "' is not installed.", (sug.length ? "Close matches: " + sug.join(", ") + ". " : "") + "Use list_resources (kind 'fonts') to search installed fonts.");
};

L.fontOut = function (f) {
    if (!f) return null;
    return { name: f.name, family: L.safe(function () { return f.family; }, ""), style: L.safe(function () { return f.style; }, "") };
};

/* ---------------------------------------------------------------- summaries */

L.BLEND = {
    normal: "NORMAL", multiply: "MULTIPLY", screen: "SCREEN", overlay: "OVERLAY", soft_light: "SOFTLIGHT", hard_light: "HARDLIGHT",
    color_dodge: "COLORDODGE", color_burn: "COLORBURN", darken: "DARKEN", lighten: "LIGHTEN", difference: "DIFFERENCE",
    exclusion: "EXCLUSION", hue: "HUE", saturation: "SATURATIONBLEND", color: "COLORBLEND", luminosity: "LUMINOSITY"
};

/* The path whose paint represents the item (compound paths store paint on their sub-paths). */
L.paintSource = function (item) {
    if (item.typename === "PathItem") return item;
    if (item.typename === "CompoundPathItem" && item.pathItems.length) return item.pathItems[0];
    return null;
};

L.paintSummary = function (item, o) {
    var p = L.paintSource(item);
    if (p) {
        o.fill = p.filled ? L.colorOut(p.fillColor) : "none";
        o.stroke = p.stroked ? L.colorOut(p.strokeColor) : "none";
        if (p.stroked) o.strokeWidth = L.round(p.strokeWidth);
        return;
    }
    if (item.typename === "TextFrame") {
        var ca = L.safe(function () { return item.textRange.characterAttributes; }, null);
        if (ca) {
            o.fill = L.safe(function () { return L.colorOut(ca.fillColor); }, null);
            var sc = L.safe(function () { return ca.strokeColor; }, null);
            if (sc && sc.typename !== "NoColor") { o.stroke = L.colorOut(sc); o.strokeWidth = L.round(ca.strokeWeight); }
        }
    }
};

L.itemSummary = function (item, opts) {
    opts = opts || {};
    var o = { id: L.itemId(item), type: L.kind(item) };
    if (item.name) o.name = item.name;
    var ly = L.layerOf(item);
    if (ly) o.layer = ly.name;
    o.bounds = L.safe(function () { return L.box(item); }, null);
    if (item.typename === "TextFrame") {
        o.text = L.clip(L.safe(function () { return item.contents; }, ""), opts.fullText ? 2000 : 80);
        o.textKind = L.safe(function () { return item.kind === TextType.AREATEXT ? "area" : (item.kind === TextType.PATHTEXT ? "on_path" : "point"); }, "point");
        var ca = L.safe(function () { return item.textRange.characterAttributes; }, null);
        if (ca) {
            o.font = L.safe(function () { return ca.textFont.name; }, null);
            o.size = L.safe(function () { return L.round(ca.size); }, null);
        }
    }
    if (item.typename === "GroupItem") o.children = item.pageItems.length;
    if (item.typename === "CompoundPathItem") o.subPaths = item.pathItems.length;
    if (item.typename === "PathItem") {
        if (!item.closed) o.closed = false;
        if (item.guides) o.guide = true;
        if (item.clipping) o.clipping = true;
    }
    if (item.typename === "PlacedItem") o.file = L.safe(function () { return item.file.fsName; }, null);
    if (item.typename === "SymbolItem") o.symbol = L.safe(function () { return item.symbol.name; }, null);
    if (!opts.noPaint) L.paintSummary(item, o);
    var op = L.safe(function () { return item.opacity; }, 100);
    if (op !== 100) o.opacity = L.round(op);
    var bm = L.safe(function () { return item.blendingMode; }, null);
    if (bm !== null && bm !== BlendModes.NORMAL) o.blendMode = L.enumName(BlendModes, L.BLEND, bm);
    if (item.locked) o.locked = true;
    if (item.hidden) o.hidden = true;
    if (L.safe(function () { return item.selected; }, false)) o.selected = true;
    return o;
};

/* Summaries for results of modifying commands (with the artboard they are measured against). */
L.resultItems = function (items, extra) {
    var out = { artboard: L.curAb().index, items: [] };
    for (var i = 0; i < items.length; i++) out.items.push(L.itemSummary(items[i]));
    if (extra) for (var k in extra) if (extra.hasOwnProperty(k)) out[k] = extra[k];
    return out;
};
L.resultItem = function (item, extra) {
    var o = L.itemSummary(item);
    o.artboard = L.curAb().index;
    if (extra) for (var k in extra) if (extra.hasOwnProperty(k)) o[k] = extra[k];
    return o;
};
