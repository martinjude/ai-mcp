/* 40_style.jsx - fill/stroke/opacity/blend, gradients, graphic styles, swatches, live effects. */

L.CAPS = { butt: "BUTTENDCAP", round: "ROUNDENDCAP", square: "PROJECTINGENDCAP", projecting: "PROJECTINGENDCAP" };
L.JOINS = { miter: "MITERENDJOIN", round: "ROUNDENDJOIN", bevel: "BEVELENDJOIN" };

L.dashes = function (v, width) {
    if (v === undefined || v === null) return null;
    if (typeof v === "string") {
        var s = L.trim(v).toLowerCase();
        if (s === "none" || s === "solid" || s === "") return [];
        if (s === "dashed" || s === "dash") return [width * 4, width * 2];
        if (s === "dotted" || s === "dot") return [0, width * 2];
    }
    var a = L.toArray(v, "stroke_dash", true);
    return a.length > 6 ? a.slice(0, 6) : a;
};

/* Paint one PathItem (or the paint of a compound path's sub-path). */
L._paintPath = function (p, s) {
    if (s.fill !== undefined) {
        if (s.fill.typename === "NoColor") p.filled = false;
        else { p.filled = true; p.fillColor = s.fill.gradientColor || s.fill; }
    }
    if (s.stroke !== undefined) {
        if (s.stroke.typename === "NoColor") p.stroked = false;
        else { p.stroked = true; p.strokeColor = s.stroke.gradientColor || s.stroke; }
    }
    if (s.width !== undefined) {
        if (s.width <= 0) p.stroked = false;
        else { p.strokeWidth = s.width; if (s.stroke === undefined && !p.stroked) { p.stroked = true; p.strokeColor = L.color("#000000"); } }
    }
    if (s.cap !== undefined) p.strokeCap = s.cap;
    if (s.join !== undefined) p.strokeJoin = s.join;
    if (s.miter !== undefined) p.strokeMiterLimit = s.miter;
    if (s.dash !== undefined && s.dash !== null) p.strokeDashes = s.dash;
};

L._rotateGradient = function (item, grad) {
    if (!grad || grad.type === "radial") return;
    var ai = 90 - grad.angle;
    if (Math.abs(ai) > 0.001) L.safe(function () { item.rotate(ai, false, false, true, false, Transformation.CENTER); return 1; });
};

/* Apply a resolved style spec to any item (recursing into groups / compound paths). */
L._paint = function (item, s, depth) {
    var t = item.typename, i;
    if (t === "PathItem") {
        if (item.clipping) return;
        L._paintPath(item, s);
        if (s.fill && s.fill.gradientColor) L._rotateGradient(item, s.fill);
    } else if (t === "CompoundPathItem") {
        for (i = 0; i < item.pathItems.length; i++) L._paintPath(item.pathItems[i], s);
        if (s.fill && s.fill.gradientColor) L._rotateGradient(item, s.fill);
    } else if (t === "GroupItem") {
        for (i = 0; i < item.pageItems.length; i++) L._paint(item.pageItems[i], s, depth + 1);
    } else if (t === "TextFrame") {
        var ca = item.textRange.characterAttributes;
        if (s.fill !== undefined) ca.fillColor = s.fill.gradientColor || s.fill;
        if (s.stroke !== undefined) ca.strokeColor = s.stroke.gradientColor || s.stroke;
        if (s.width !== undefined) ca.strokeWeight = s.width;
    } else if (s.fill !== undefined || s.stroke !== undefined) {
        if (depth === 0) L.warn("Fill/stroke can't be set on a " + L.kind(item) + " (" + L.displayName(item) + "); only opacity and blend mode were applied.");
    }
};

/*
 * Apply style args to an item. `dflt` gives defaults for newly created items (SVG-like:
 * black fill, no stroke). If the caller gives only a stroke, the default fill becomes none.
 */
L.applyStyle = function (item, a, dflt) {
    a = a || {};
    var src = {}, k;
    if (dflt) {
        for (k in dflt) if (dflt.hasOwnProperty(k)) src[k] = dflt[k];
        if (!L.has(a, "fill") && (L.has(a, "stroke") || L.has(a, "stroke_width")) && dflt.fill !== "none") src.fill = "none";
        if (L.has(a, "stroke_width") && !L.has(a, "stroke") && dflt.stroke === "none") src.stroke = "#000000";
    }
    var keys = ["fill", "stroke", "stroke_width", "stroke_dash", "stroke_cap", "stroke_join", "stroke_miter_limit"];
    for (var i = 0; i < keys.length; i++) if (L.has(a, keys[i])) src[keys[i]] = a[keys[i]];
    var s = {};
    if (src.fill !== undefined) s.fill = L.color(src.fill, "fill");
    if (src.stroke !== undefined) s.stroke = L.color(src.stroke, "stroke");
    if (src.stroke_width !== undefined) s.width = L.len(src.stroke_width, "stroke_width");
    if (src.stroke_cap !== undefined) s.cap = L.enumValue(StrokeCap, L.CAPS, src.stroke_cap, "stroke_cap");
    if (src.stroke_join !== undefined) s.join = L.enumValue(StrokeJoin, L.JOINS, src.stroke_join, "stroke_join");
    if (src.stroke_miter_limit !== undefined) s.miter = L.toNumber(src.stroke_miter_limit, "stroke_miter_limit");
    if (src.stroke_dash !== undefined) s.dash = L.dashes(src.stroke_dash, s.width || 1);
    if (s.stroke && s.stroke.gradientColor) L.warn("Gradient strokes are applied without an angle (Illustrator's scripting API can't rotate stroke gradients).");
    L._paint(item, s, 0);
    if (L.has(a, "opacity")) item.opacity = Math.max(0, Math.min(100, L.toNumber(a.opacity, "opacity")));
    if (L.has(a, "blend_mode")) item.blendingMode = L.enumValue(BlendModes, L.BLEND, a.blend_mode, "blend_mode");
    if (L.has(a, "graphic_style")) {
        var gs = L.safe(function () { return L.doc().graphicStyles.getByName(String(a.graphic_style)); }, null);
        if (!gs) {
            var names = [];
            for (var g = 0; g < L.doc().graphicStyles.length; g++) names.push(L.doc().graphicStyles[g].name);
            throw L.err("BAD_VALUE", "No graphic style named '" + a.graphic_style + "'.", "Graphic styles: " + names.join(", "));
        }
        gs.applyTo(item);
    }
};

L.register("set_style", { modifies: true }, function (a) {
    L.useArtboard(a.artboard);
    var items = L.items(a.items);
    for (var i = 0; i < items.length; i++) {
        if (items[i].locked) throw L.err("ITEM_LOCKED", "Item '" + L.displayName(items[i]) + "' is locked.", "Unlock it with item_operation (operation 'unlock').");
        L.applyStyle(items[i], a);
    }
    return L.resultItems(items);
});

/* ---------------------------------------------------------------- swatches */

L.register("manage_swatches", { modifies: true }, function (a) {
    var doc = L.doc(), action = String(a.action || "create").toLowerCase(), sw;
    if (action === "create") {
        if (!L.has(a, "name") || !L.has(a, "color")) throw L.err("BAD_VALUE", "Creating a swatch needs `name` and `color`.");
        var c = L.color(a.color, "color");
        if (c.gradientColor) {
            c.gradientColor.gradient.name = String(a.name);
            return { created: String(a.name), type: "gradient" };
        }
        if (L.has(a, "spot") && L.toBool(a.spot)) {
            var sp = doc.spots.add();
            sp.name = String(a.name);
            sp.color = c;
            sp.colorType = ColorModel.SPOT;
            return { created: sp.name, type: "spot", color: L.colorOut(c) };
        }
        sw = doc.swatches.add();
        sw.name = String(a.name);
        sw.color = c;
        return { created: sw.name, type: "process", color: L.colorOut(c) };
    }
    sw = L.swatch(a.name);
    if (sw.notFound) {
        var sug = L.suggest(String(a.name), sw.names);
        throw L.err("SWATCH_NOT_FOUND", "No swatch named '" + a.name + "'.", (sug.length ? "Did you mean: " + sug.join(", ") + "? " : "") + "Use list_resources (kind 'swatches').");
    }
    if (action === "delete") { var n = sw.name; sw.remove(); return { deleted: n }; }
    if (action === "rename") { if (!L.has(a, "new_name")) throw L.err("BAD_VALUE", "rename needs `new_name`."); sw.name = String(a.new_name); return { renamed: sw.name }; }
    if (action === "set_color") { sw.color = L.color(a.color, "color"); return { name: sw.name, color: L.colorOut(sw.color) }; }
    throw L.err("BAD_VALUE", "Unknown action '" + a.action + "'.", "Use create, delete, rename or set_color.");
});

/* ---------------------------------------------------------------- live effects */

L.EFFECTS = {
    drop_shadow: function (a) {
        var dx = L.has(a, "x_offset") ? L.len(a.x_offset, "x_offset") : 7, dy = L.has(a, "y_offset") ? L.len(a.y_offset, "y_offset") : 7;
        var blur = L.has(a, "blur") ? L.len(a.blur, "blur") : 5, op = L.has(a, "opacity") ? L.toNumber(a.opacity, "opacity") / 100 : 0.75;
        return '<LiveEffect name="Adobe Drop Shadow"><Dict data="I csrc 0 R horz ' + dx + ' I blnd 1 R opac ' + op + ' R vert ' + dy + ' R blur ' + blur + ' B usePSLBlur 1 R dark 100 B pair 1 I Adobe Effect Expand Before Version 16 "/></LiveEffect>';
    },
    gaussian_blur: function (a) {
        return '<LiveEffect name="Adobe PSL Gaussian Blur"><Dict data="R blur ' + (L.has(a, "radius") ? L.len(a.radius, "radius") : 5) + ' "/></LiveEffect>';
    },
    round_corners: function (a) {
        return '<LiveEffect name="Adobe Round Corners"><Dict data="R radi ' + (L.has(a, "radius") ? L.len(a.radius, "radius") : 10) + ' "/></LiveEffect>';
    },
    offset_path: function (a) {
        var j = L.has(a, "join") ? ({ miter: 0, round: 1, bevel: 2 })[String(a.join).toLowerCase()] : 1;
        return '<LiveEffect name="Adobe Offset Path"><Dict data="R mlim 4 R ofst ' + (L.has(a, "offset") ? L.len(a.offset, "offset") : 10) + ' I jntp ' + (j === undefined ? 1 : j) + ' "/></LiveEffect>';
    }
};

L.register("apply_effect", { modifies: true }, function (a) {
    L.useArtboard(a.artboard);
    var items = L.items(a.items), xml, name = String(a.effect || "").toLowerCase().replace(/[\s\-]+/g, "_");
    if (L.has(a, "raw_xml")) xml = String(a.raw_xml);
    else {
        if (!L.EFFECTS[name]) {
            var names = [];
            for (var k in L.EFFECTS) if (L.EFFECTS.hasOwnProperty(k)) names.push(k);
            throw L.err("BAD_VALUE", "Unknown effect '" + a.effect + "'.", "Use one of: " + names.join(", ") + ". Expert use: raw_xml with a <LiveEffect> definition.");
        }
        xml = L.EFFECTS[name](a.params || a);
    }
    for (var i = 0; i < items.length; i++) items[i].applyEffect(xml);
    if (L.has(a, "expand") && L.toBool(a.expand)) {
        var exp = L.menuOnItems(items, "expandStyle");
        return L.resultItems(exp, { expanded: true });
    }
    return L.resultItems(items, { effect: name || "raw_xml", note: "Live effect: editable in Illustrator's Appearance panel. Pass expand=true to bake it into paths." });
});
