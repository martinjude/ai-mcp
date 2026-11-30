/* 50_modify.jsx - transform, align, arrange, group, pathfinder, text edits, selection, layers, artboards. */

L.checkEditable = function (items) {
    for (var i = 0; i < items.length; i++) {
        if (items[i].locked) throw L.err("ITEM_LOCKED", "Item '" + L.displayName(items[i]) + "' (id " + L.itemId(items[i]) + ") is locked.", "Unlock it with item_operation (operation 'unlock').");
        var ly = L.layerOf(items[i]);
        if (ly && ly.locked) throw L.err("LAYER_LOCKED", "Layer '" + ly.name + "' is locked.", "Unlock it with manage_layers (action 'unlock').");
    }
};

/* Select exactly these items, run an Illustrator menu command, return the resulting selection. */
L.menuOnItems = function (items, command) {
    var doc = L.doc();
    doc.selection = null;
    for (var i = 0; i < items.length; i++) items[i].selected = true;
    app.executeMenuCommand(command);
    return L.selectionItems(doc);
};

/* ---------------------------------------------------------------- transform */

L.rotPoint = function (p, c, deg) {
    var r = deg * Math.PI / 180, cs = Math.cos(r), sn = Math.sin(r), dx = p[0] - c[0], dy = p[1] - c[1];
    return [c[0] + dx * cs - dy * sn, c[1] + dx * sn + dy * cs];
};

L.centerOf = function (item) {
    var b = L.box(item, true);
    return [b.x + b.width / 2, b.y + b.height / 2];
};

L.register("transform", { modifies: true }, function (a) {
    L.useArtboard(a.artboard);
    var items = L.items(a.items), i, b, u;
    L.checkEditable(items);
    var asGroup = items.length > 1 && (L.has(a, "as_group") ? L.toBool(a.as_group) : true);
    var strokes = L.has(a, "scale_strokes") ? L.toBool(a.scale_strokes) : true;
    function unionBox() {
        var bl = [];
        for (var k = 0; k < items.length; k++) bl.push(items[k].geometricBounds);
        return L.boxFromBounds(L.unionBounds(bl));
    }
    function pivotOf(box) {
        var an = L.anchor(a.origin, "center");
        return [box.x + an[0] * box.width, box.y + an[1] * box.height];
    }
    function scaleAll(sx, sy) {
        var pv = pivotOf(unionBox());
        for (var k = 0; k < items.length; k++) {
            var it = items[k], before = L.centerOf(it), lw = strokes ? Math.sqrt(Math.abs(sx * sy)) : 100;
            var piv = asGroup ? pv : pivotOf(L.box(it, true));
            it.resize(sx, sy, true, true, true, true, lw, Transformation.CENTER);
            var want = [piv[0] + (before[0] - piv[0]) * sx / 100, piv[1] + (before[1] - piv[1]) * sy / 100], now = L.centerOf(it);
            var d = L.dDoc(want[0] - now[0], want[1] - now[1]);
            it.translate(d[0], d[1]);
        }
    }
    /* size */
    if (L.has(a, "width") || L.has(a, "height")) {
        b = asGroup ? unionBox() : null;
        for (i = 0; i < (asGroup ? 1 : items.length); i++) {
            var bx = asGroup ? b : L.box(items[i], true);
            var tw = L.has(a, "width") ? L.len(a.width, "width") : null, th = L.has(a, "height") ? L.len(a.height, "height") : null;
            var keep = L.has(a, "keep_proportions") ? L.toBool(a.keep_proportions) : (tw === null || th === null);
            var sx = tw !== null ? tw / bx.width * 100 : null, sy = th !== null ? th / bx.height * 100 : null;
            if (keep) { var s1 = sx !== null ? sx : sy; if (sx !== null && sy !== null) s1 = Math.min(sx, sy); sx = sy = s1; }
            if (sx === null) sx = 100;
            if (sy === null) sy = 100;
            if (!isFinite(sx) || !isFinite(sy)) throw L.err("BAD_VALUE", "Can't resize an item with zero width or height (e.g. a horizontal line). Use scale instead.");
            if (asGroup) scaleAll(sx, sy);
            else { var one = items; items = [items[i]]; scaleAll(sx, sy); items = one; }
        }
    }
    if (L.has(a, "scale")) {
        var sc = L.toArray(a.scale, "scale");
        scaleAll(sc[0], sc.length > 1 ? sc[1] : sc[0]);
    }
    if (L.has(a, "reflect")) {
        var horiz = /^h/i.test(String(a.reflect));
        scaleAll(horiz ? -100 : 100, horiz ? 100 : -100);
    }
    if (L.has(a, "rotate")) {
        var deg = L.toNumber(a.rotate, "rotate");
        u = unionBox();
        var gp = pivotOf(u);
        for (i = 0; i < items.length; i++) {
            var it2 = items[i], c0 = L.centerOf(it2);
            var piv2 = asGroup ? gp : pivotOf(L.box(it2, true));
            it2.rotate(-deg, true, true, true, true, Transformation.CENTER);
            var want2 = L.rotPoint(c0, piv2, deg), now2 = L.centerOf(it2);
            var d2 = L.dDoc(want2[0] - now2[0], want2[1] - now2[1]);
            it2.translate(d2[0], d2[1]);
        }
    }
    /* position (moves the items together so their union bounds land where asked) */
    if (L.has(a, "dx") || L.has(a, "dy")) {
        var dd = L.dDoc(L.has(a, "dx") ? L.len(a.dx, "dx") : 0, L.has(a, "dy") ? L.len(a.dy, "dy") : 0);
        for (i = 0; i < items.length; i++) items[i].translate(dd[0], dd[1]);
    }
    if (L.has(a, "x") || L.has(a, "y") || L.has(a, "center")) {
        var vb = [];
        for (i = 0; i < items.length; i++) vb.push(items[i].visibleBounds);
        u = L.boxFromBounds(L.unionBounds(vb));
        var an = L.anchor(L.has(a, "center") ? "center" : a.anchor, "top_left"), tx, ty;
        if (L.has(a, "center")) { var c = L.toPoint(a.center, "center"); tx = c[0]; ty = c[1]; }
        else { tx = L.has(a, "x") ? L.len(a.x, "x") : u.x + an[0] * u.width; ty = L.has(a, "y") ? L.len(a.y, "y") : u.y + an[1] * u.height; }
        var mv = L.dDoc(tx - (u.x + an[0] * u.width), ty - (u.y + an[1] * u.height));
        for (i = 0; i < items.length; i++) items[i].translate(mv[0], mv[1]);
    }
    return L.resultItems(items);
});

/* ---------------------------------------------------------------- align & distribute */

L.ALIGN = { left: "left", right: "right", top: "top", bottom: "bottom", center: "center", centre: "center", middle: "vcenter",
    horizontalcenter: "hcenter", hcenter: "hcenter", centerhorizontal: "hcenter", verticalcenter: "vcenter", vcenter: "vcenter", centervertical: "vcenter" };

L.register("align_distribute", { modifies: true }, function (a) {
    L.useArtboard(a.artboard);
    var items = L.items(a.items), i, ref, refName;
    L.checkEditable(items);
    var rel = L.has(a, "relative_to") ? String(a.relative_to) : (items.length === 1 ? "artboard" : "selection");
    if (rel === "artboard") { var r = L.curAb().rect; ref = L.boxFromBounds(r); refName = "artboard " + L.curAb().index; }
    else if (rel === "selection" || rel === "items") {
        var vb = [];
        for (i = 0; i < items.length; i++) vb.push(items[i].visibleBounds);
        ref = L.boxFromBounds(L.unionBounds(vb)); refName = "the items' combined bounds";
    } else { var key = L.item(rel); ref = L.box(key); refName = "item " + L.displayName(key); }
    var did = [];
    if (L.has(a, "align")) {
        var modes = L.list(a.align);
        for (var m = 0; m < modes.length; m++) {
            var mode = L.ALIGN[L.norm(modes[m]).replace(/_/g, "")];
            if (!mode) throw L.err("BAD_VALUE", "Unknown align '" + modes[m] + "'.", "Use left, hcenter, right, top, vcenter, bottom, or center (both axes).");
            for (i = 0; i < items.length; i++) {
                var b = L.box(items[i]), dx = 0, dy = 0;
                if (mode === "left") dx = ref.x - b.x;
                if (mode === "right") dx = ref.x + ref.width - (b.x + b.width);
                if (mode === "hcenter" || mode === "center") dx = ref.x + ref.width / 2 - (b.x + b.width / 2);
                if (mode === "top") dy = ref.y - b.y;
                if (mode === "bottom") dy = ref.y + ref.height - (b.y + b.height);
                if (mode === "vcenter" || mode === "center") dy = ref.y + ref.height / 2 - (b.y + b.height / 2);
                var d = L.dDoc(dx, dy);
                items[i].translate(d[0], d[1]);
            }
            did.push(mode);
        }
    }
    if (L.has(a, "distribute")) {
        var horiz = /^h/i.test(String(a.distribute));
        if (items.length < 2) throw L.err("BAD_VALUE", "Distributing needs at least 2 items.");
        var list = [];
        for (i = 0; i < items.length; i++) list.push({ it: items[i], b: L.box(items[i]) });
        list.sort(function (p, q) { return horiz ? p.b.x - q.b.x : p.b.y - q.b.y; });
        var gap;
        if (L.has(a, "spacing")) gap = L.len(a.spacing, "spacing");
        else {
            var total = 0;
            for (i = 0; i < list.length; i++) total += horiz ? list[i].b.width : list[i].b.height;
            var first = list[0].b, last = list[list.length - 1].b;
            var span = horiz ? (last.x + last.width - first.x) : (last.y + last.height - first.y);
            if (rel === "artboard") span = horiz ? ref.width : ref.height;
            gap = (span - total) / (list.length - 1);
        }
        var pos = rel === "artboard" && !L.has(a, "spacing") ? (horiz ? ref.x : ref.y) : (horiz ? list[0].b.x : list[0].b.y);
        for (i = 0; i < list.length; i++) {
            var cur = horiz ? list[i].b.x : list[i].b.y, dd = L.dDoc(horiz ? pos - cur : 0, horiz ? 0 : pos - cur);
            list[i].it.translate(dd[0], dd[1]);
            pos += (horiz ? list[i].b.width : list[i].b.height) + gap;
        }
        did.push("distribute " + (horiz ? "horizontal" : "vertical") + " gap " + L.round(gap));
    }
    if (!did.length) throw L.err("BAD_VALUE", "Nothing to do: pass `align` and/or `distribute`.");
    return L.resultItems(items, { relativeTo: refName, done: did });
});

/* ---------------------------------------------------------------- group / arrange / misc */

L.group = function (items, name) {
    items = L.sortByZ(items);
    var top = items[0];
    var g = top.parent.groupItems.add();
    g.move(top, ElementPlacement.PLACEBEFORE);
    for (var i = 0; i < items.length; i++) items[i].move(g, ElementPlacement.PLACEATEND);
    if (name) g.name = String(name);
    return g;
};

L.ungroup = function (g) {
    var out = [];
    if (g.clipped) {
        for (var c = 0; c < g.pathItems.length; c++) if (g.pathItems[c].clipping) { g.pathItems[c].clipping = false; L.warn("The clipping path was kept as a normal (unpainted) path."); }
        L.safe(function () { g.clipped = false; return 1; });
    }
    while (g.pageItems.length) {
        var kid = g.pageItems[0];
        kid.move(g, ElementPlacement.PLACEBEFORE);
        out.push(kid);
    }
    g.remove();
    return out;
};

L.OPS = ["duplicate", "delete", "group", "ungroup", "bring_to_front", "bring_forward", "send_backward", "send_to_back",
    "move_to_layer", "move_into_group", "rename", "lock", "unlock", "hide", "show", "clipping_mask", "release_clipping_mask",
    "compound_path", "release_compound_path", "outline_text", "outline_stroke", "expand_appearance", "embed", "set_note"];

L.register("item_operation", { modifies: true }, function (a) {
    L.useArtboard(a.artboard);
    var op = String(a.operation || "").toLowerCase().replace(/[\s\-]+/g, "_");
    var ALIAS = { remove: "delete", copy: "duplicate", clone: "duplicate", front: "bring_to_front", back: "send_to_back", mask: "clipping_mask", make_clipping_mask: "clipping_mask", release_mask: "release_clipping_mask", create_outlines: "outline_text", outline: "outline_text", expand: "expand_appearance", make_compound_path: "compound_path" };
    if (ALIAS[op]) op = ALIAS[op];
    if (L.indexOf(L.OPS, op) < 0) throw L.err("BAD_VALUE", "Unknown operation '" + a.operation + "'.", "Use one of: " + L.OPS.join(", "));
    var items = L.items(a.items), i, out = [];
    if (op !== "unlock" && op !== "show") L.checkEditable(items);
    var doc = L.doc();
    switch (op) {
        case "duplicate":
            var count = L.has(a, "count") ? Math.max(1, Math.round(L.toNumber(a.count, "count"))) : 1;
            var off = L.has(a, "offset") ? L.toPoint(a.offset, "offset") : [20, 20];
            for (var n = 1; n <= count; n++) {
                for (i = 0; i < items.length; i++) {
                    var dup = items[i].duplicate(items[i], ElementPlacement.PLACEBEFORE);
                    var dd = L.dDoc(off[0] * n, off[1] * n);
                    dup.translate(dd[0], dd[1]);
                    if (L.has(a, "name")) dup.name = String(a.name) + (count > 1 || items.length > 1 ? " " + (out.length + 1) : "");
                    out.push(dup);
                }
            }
            return L.resultItems(out, { note: "Created " + out.length + " copies." });
        case "delete":
            var names = [];
            for (i = 0; i < items.length; i++) { names.push(L.displayName(items[i])); items[i].remove(); }
            return { deleted: names.length, names: names };
        case "group":
            var g = L.group(items, a.name);
            return L.resultItem(g);
        case "ungroup":
            for (i = 0; i < items.length; i++) {
                if (items[i].typename !== "GroupItem") { L.warn("'" + L.displayName(items[i]) + "' is not a group; skipped."); continue; }
                out = out.concat(L.ungroup(items[i]));
            }
            return L.resultItems(out);
        case "bring_to_front": case "bring_forward": case "send_backward": case "send_to_back":
            var Z = { bring_to_front: ZOrderMethod.BRINGTOFRONT, bring_forward: ZOrderMethod.BRINGFORWARD, send_backward: ZOrderMethod.SENDBACKWARD, send_to_back: ZOrderMethod.SENDTOBACK };
            var ordered = L.sortByZ(items);
            if (op === "bring_to_front" || op === "send_backward") ordered.reverse();
            for (i = 0; i < ordered.length; i++) ordered[i].zOrder(Z[op]);
            return L.resultItems(items);
        case "move_to_layer":
            var ly = L.layer(a.layer, { create: true });
            if (ly.locked) throw L.err("LAYER_LOCKED", "Layer '" + ly.name + "' is locked.");
            var ord = L.sortByZ(items);
            for (i = ord.length - 1; i >= 0; i--) ord[i].move(ly, ElementPlacement.PLACEATBEGINNING);
            return L.resultItems(items);
        case "move_into_group":
            var grp = L.item(a.group);
            if (grp.typename !== "GroupItem") throw L.err("BAD_VALUE", "`group` must be a group.");
            var ord2 = L.sortByZ(items);
            for (i = ord2.length - 1; i >= 0; i--) ord2[i].move(grp, ElementPlacement.PLACEATBEGINNING);
            return L.resultItems(items);
        case "rename":
            if (!L.has(a, "name")) throw L.err("BAD_VALUE", "rename needs `name`.");
            for (i = 0; i < items.length; i++) items[i].name = String(a.name) + (items.length > 1 ? " " + (i + 1) : "");
            return L.resultItems(items);
        case "lock": case "unlock":
            for (i = 0; i < items.length; i++) items[i].locked = op === "lock";
            return L.resultItems(items);
        case "hide": case "show":
            for (i = 0; i < items.length; i++) items[i].hidden = op === "hide";
            return L.resultItems(items);
        case "clipping_mask":
            if (items.length < 2) throw L.err("BAD_VALUE", "A clipping mask needs at least 2 items: the topmost one becomes the mask shape.");
            out = L.menuOnItems(items, "makeMask");
            if (out.length && L.has(a, "name")) out[0].name = String(a.name);
            return L.resultItems(out, { note: "The topmost item is now the clipping path." });
        case "release_clipping_mask":
            out = L.menuOnItems(items, "releaseMask");
            return L.resultItems(out);
        case "compound_path":
            out = L.menuOnItems(items, "compoundPath");
            return L.resultItems(out);
        case "release_compound_path":
            out = L.menuOnItems(items, "noCompoundPath");
            return L.resultItems(out);
        case "outline_text":
            for (i = 0; i < items.length; i++) {
                if (items[i].typename !== "TextFrame") { L.warn("'" + L.displayName(items[i]) + "' is not text; skipped."); continue; }
                var nm = items[i].name;
                var og = items[i].createOutline();
                if (nm) og.name = nm;
                out.push(og);
            }
            return L.resultItems(out);
        case "outline_stroke":
            out = L.menuOnItems(items, "OffsetPath v23");
            return L.resultItems(out);
        case "expand_appearance":
            out = L.menuOnItems(items, "expandStyle");
            return L.resultItems(out);
        case "embed":
            for (i = 0; i < items.length; i++) {
                if (items[i].typename !== "PlacedItem") { L.warn("'" + L.displayName(items[i]) + "' is not a linked image; skipped."); continue; }
                out.push(L.embedPlaced(items[i]));
            }
            return L.resultItems(out);
        case "set_note":
            for (i = 0; i < items.length; i++) items[i].note = String(a.note || "");
            return L.resultItems(items);
    }
    return null;
});

/* ---------------------------------------------------------------- pathfinder */

L.PATHFINDER = {
    unite: "Live Pathfinder Add", minus_front: "Live Pathfinder Subtract", minus_back: "Live Pathfinder Minus Back",
    intersect: "Live Pathfinder Intersect", exclude: "Live Pathfinder Exclude", divide: "Live Pathfinder Divide",
    trim: "Live Pathfinder Trim", merge: "Live Pathfinder Merge", crop: "Live Pathfinder Crop", outline: "Live Pathfinder Outline"
};

L.register("pathfinder", { modifies: true }, function (a) {
    L.useArtboard(a.artboard);
    var op = String(a.operation || "").toLowerCase().replace(/[\s\-]+/g, "_");
    var ALIAS = { add: "unite", union: "unite", subtract: "minus_front", difference: "minus_front", minus: "minus_front", intersection: "intersect", xor: "exclude" };
    if (ALIAS[op]) op = ALIAS[op];
    if (!L.PATHFINDER[op]) {
        var names = [];
        for (var k in L.PATHFINDER) if (L.PATHFINDER.hasOwnProperty(k)) names.push(k);
        throw L.err("BAD_VALUE", "Unknown pathfinder operation '" + a.operation + "'.", "Use one of: " + names.join(", "));
    }
    var items = L.items(a.items);
    L.checkEditable(items);
    if (items.length < 2 && op !== "outline" && op !== "divide") throw L.err("BAD_VALUE", "Pathfinder '" + op + "' needs at least 2 overlapping items.");
    var keepName = L.sortByZ(items)[0].name;
    /* Live Pathfinder effects only work on a group: group, apply, then expand into plain paths. */
    var g = L.group(items);
    var res = L.menuOnItems([g], L.PATHFINDER[op]);
    res = L.menuOnItems(res.length ? res : [g], "expandStyle");
    var out = [];
    var multi = op === "divide" || op === "trim" || op === "merge" || op === "outline" || op === "crop";
    for (var i = 0; i < res.length; i++) {
        var r = res[i];
        /* unwrap single-child groups left by the expansion */
        while (r.typename === "GroupItem" && r.pageItems.length === 1 && !r.clipped) r = L.ungroup(r)[0];
        if (multi && r.typename === "GroupItem" && !L.has(a, "keep_group")) out = out.concat(L.ungroup(r));
        else out.push(r);
    }
    if (L.has(a, "name") && out.length === 1) out[0].name = String(a.name);
    else if (keepName && out.length === 1) L.safe(function () { out[0].name = keepName; return 1; });
    L.doc().selection = null;
    return L.resultItems(out, { operation: op });
});

/* ---------------------------------------------------------------- text */

/* TextRange covering [start, start + len) of a frame. */
L.subRange = function (tf, start, len) {
    var r = tf.characters[start];
    r.length = len;
    return r;
};

L.register("update_text", { modifies: true }, function (a) {
    L.useArtboard(a.artboard);
    var tf = L.item(a.item), changed = [];
    if (tf.typename !== "TextFrame") throw L.err("BAD_VALUE", "'" + L.displayName(tf) + "' is a " + L.kind(tf) + ", not text.", "Outlined text is no longer editable text.");
    L.checkEditable([tf]);
    var b0 = L.box(tf);
    if (L.has(a, "text")) { tf.contents = String(a.text).replace(/\r\n|\n/g, "\r"); changed.push("text"); }
    if (L.has(a, "find")) {
        var find = String(a.find), rep = L.has(a, "replace") ? String(a.replace).replace(/\r\n|\n/g, "\r") : "", content = tf.contents, idx, count = 0;
        var positions = [];
        idx = content.indexOf(find);
        while (idx >= 0) { positions.push(idx); idx = content.indexOf(find, idx + find.length); }
        if (!positions.length) throw L.err("TEXT_NOT_FOUND", "'" + find + "' does not occur in the text.", "Current text: " + L.clip(content, 200));
        for (var p = positions.length - 1; p >= 0; p--) { L.subRange(tf, positions[p], find.length).contents = rep; count++; }
        changed.push("replaced " + count + " occurrence(s)");
    }
    var STYLE_KEYS = ["font", "size", "color", "fill", "stroke", "stroke_width", "tracking", "leading", "align", "baseline_shift", "underline", "strikethrough", "case", "horizontal_scale", "space_before", "space_after"];
    var whole = {}, any = false;
    for (var s = 0; s < STYLE_KEYS.length; s++) if (L.has(a, STYLE_KEYS[s])) { whole[STYLE_KEYS[s]] = a[STYLE_KEYS[s]]; any = true; }
    if (any) { L.styleText(tf.textRange, whole, false); changed.push("style"); }
    var ranges = L.list(a.ranges);
    for (var r = 0; r < ranges.length; r++) {
        var spec = ranges[r], hits = [], txt = tf.contents;
        if (L.has(spec, "match")) {
            var mt = String(spec.match), pos = txt.indexOf(mt);
            while (pos >= 0) { hits.push([pos, mt.length]); if (spec.all === false || spec.first_only) break; pos = txt.indexOf(mt, pos + mt.length); }
            if (!hits.length) throw L.err("TEXT_NOT_FOUND", "ranges[" + r + "]: '" + mt + "' does not occur in the text.", "Current text: " + L.clip(txt, 200));
        } else if (L.has(spec, "start")) {
            var st = L.toNumber(spec.start, "start"), ln = L.has(spec, "length") ? L.toNumber(spec.length, "length") : txt.length - st;
            if (st < 0 || st >= txt.length) throw L.err("BAD_VALUE", "ranges[" + r + "].start is outside the text (0-" + (txt.length - 1) + ").");
            hits.push([st, Math.min(ln, txt.length - st)]);
        } else throw L.err("BAD_VALUE", "Each range needs `match` (text to style) or `start` (+ `length`).");
        for (var h = 0; h < hits.length; h++) L.styleText(L.subRange(tf, hits[h][0], hits[h][1]), spec, false);
        changed.push("styled " + hits.length + " range(s)");
    }
    if (L.has(a, "keep_position") ? L.toBool(a.keep_position) : true) {
        if (tf.kind === TextType.POINTTEXT) {
            var just = L.safe(function () { return tf.textRange.paragraphAttributes.justification; }, Justification.LEFT);
            var an = just === Justification.CENTER ? "top_center" : (just === Justification.RIGHT ? "top_right" : "top_left");
            var axv = L.anchor(an);
            L.placeAt(tf, b0.x + axv[0] * b0.width, b0.y, an);
        }
    }
    if (!changed.length) throw L.err("BAD_VALUE", "Nothing to change: pass text, find/replace, style fields (font, size, color...) or ranges.");
    if (L.textOverflows(tf)) L.warn("The text no longer fits in its box (overset). Make the box taller (transform height) or the text smaller.");
    return L.resultItem(tf, { changed: changed });
});

/* ---------------------------------------------------------------- selection */

L.register("select_items", { modifies: true }, function (a) {
    var doc = L.doc(), mode = String(a.mode || "replace").toLowerCase(), items = [], i;
    L.useArtboard(a.artboard);
    if (a.items === "none" || mode === "none" || mode === "clear") { doc.selection = null; return { selected: 0 }; }
    if (a.items === "all") items = L.items("all");
    else if (L.has(a, "items")) items = L.items(a.items);
    if (L.has(a, "type") || L.has(a, "search") || L.has(a, "layer")) {
        var pool = items.length ? items : L.items(L.has(a, "layer") ? "layer:" + a.layer : "all"), filt = [];
        var srch = L.has(a, "search") ? L.norm(a.search) : null;
        for (i = 0; i < pool.length; i++) {
            if (!L._matchType(pool[i], L.has(a, "type") ? String(a.type).toLowerCase() : null)) continue;
            if (srch && (L.norm(pool[i].name || "") + "|" + (pool[i].typename === "TextFrame" ? L.norm(pool[i].contents) : "")).indexOf(srch) < 0) continue;
            filt.push(pool[i]);
        }
        items = filt;
    }
    if (mode === "replace") doc.selection = null;
    for (i = 0; i < items.length; i++) {
        if (items[i].locked || items[i].hidden) { L.warn("'" + L.displayName(items[i]) + "' is locked or hidden and can't be selected."); continue; }
        items[i].selected = mode !== "remove";
    }
    var sel = L.selectionItems(doc), list = [];
    for (i = 0; i < sel.length && i < 50; i++) list.push(L.itemSummary(sel[i], { noPaint: true }));
    return { artboard: L.curAb().index, selected: sel.length, items: list };
});

/* ---------------------------------------------------------------- layers */

L.register("manage_layers", { modifies: true }, function (a) {
    var doc = L.doc(), action = String(a.action || "").toLowerCase(), ly;
    var ACTIONS = ["create", "rename", "delete", "lock", "unlock", "hide", "show", "activate", "move", "set_opacity", "list"];
    if (L.indexOf(ACTIONS, action) < 0) throw L.err("BAD_VALUE", "Unknown action '" + a.action + "'.", "Use one of: " + ACTIONS.join(", "));
    if (action === "list") {
        var all = [];
        for (var i = 0; i < doc.layers.length; i++) if (!L.isCommentsLayer(doc.layers[i])) all.push(L.layerSummary(doc.layers[i], true));
        return { layers: all, note: "Listed top to bottom." };
    }
    if (action === "create") {
        if (!L.has(a, "name")) throw L.err("BAD_VALUE", "create needs `name`.");
        var parent = L.has(a, "parent") ? L.layer(a.parent) : doc;
        ly = parent.layers.add();
        ly.name = String(a.name);
    } else {
        ly = L.layer(a.name);
    }
    switch (action) {
        case "rename": if (!L.has(a, "new_name")) throw L.err("BAD_VALUE", "rename needs `new_name`."); ly.name = String(a.new_name); break;
        case "delete":
            if (ly.pageItems.length && !(L.has(a, "force") && L.toBool(a.force))) throw L.err("LAYER_NOT_EMPTY", "Layer '" + ly.name + "' contains " + ly.pageItems.length + " items.", "Pass force=true to delete the layer and its items, or move them first (item_operation move_to_layer).");
            var nm = ly.name;
            if (ly.locked) ly.locked = false;
            ly.remove();
            return { deleted: nm };
        case "lock": ly.locked = true; break;
        case "unlock": ly.locked = false; break;
        case "hide": ly.visible = false; break;
        case "show": ly.visible = true; break;
        case "activate": doc.activeLayer = ly; break;
        case "set_opacity": ly.opacity = L.toNumber(a.opacity, "opacity"); break;
    }
    if (L.has(a, "position") && (action === "move" || action === "create")) {
        var pos = String(a.position), m;
        if (/^top$/i.test(pos)) ly.zOrder(ZOrderMethod.BRINGTOFRONT);
        else if (/^bottom$/i.test(pos)) ly.zOrder(ZOrderMethod.SENDTOBACK);
        else if ((m = pos.match(/^(above|below)\s*:\s*(.+)$/i))) ly.move(L.layer(m[2]), m[1].toLowerCase() === "above" ? ElementPlacement.PLACEBEFORE : ElementPlacement.PLACEAFTER);
        else throw L.err("BAD_VALUE", "Unknown position '" + pos + "'.", "Use 'top', 'bottom', 'above:<layer>' or 'below:<layer>'.");
    } else if (action === "move") throw L.err("BAD_VALUE", "move needs `position` ('top', 'bottom', 'above:<layer>', 'below:<layer>').");
    if (action === "create" && !(L.has(a, "activate") && !L.toBool(a.activate))) doc.activeLayer = ly;
    var res = L.layerSummary(ly, true);
    res.action = action;
    return res;
});

/* ---------------------------------------------------------------- artboards */

L.register("manage_artboards", { modifies: true }, function (a) {
    var doc = L.doc(), action = String(a.action || "").toLowerCase(), idx, ab, r;
    var ACTIONS = ["add", "set", "remove", "activate", "rename", "fit_to_items", "fit_to_selection", "list"];
    if (L.indexOf(ACTIONS, action) < 0) throw L.err("BAD_VALUE", "Unknown action '" + a.action + "'.", "Use one of: " + ACTIONS.join(", "));
    var first = doc.artboards[0].artboardRect, yUp = first[1] > first[3];
    /* artboard rect from x/y (relative to artboard 1) + size */
    function rectFrom(x, y, w, h) {
        return [first[0] + x, yUp ? first[1] - y : first[1] + y, first[0] + x + w, yUp ? first[1] - y - h : first[1] + y + h];
    }
    if (action === "list") {
        var list = [];
        for (var i = 0; i < doc.artboards.length; i++) list.push(L.artboardSummary(doc, i));
        return { artboards: list, note: "x/y are relative to artboard 1's top-left." };
    }
    if (action === "add") {
        var cur = L.artboardSummary(doc, doc.artboards.getActiveArtboardIndex());
        var w = L.has(a, "width") ? L.len(a.width, "width") : cur.width, h = L.has(a, "height") ? L.len(a.height, "height") : cur.height;
        var right = 0;
        for (var j = 0; j < doc.artboards.length; j++) { var s = L.artboardSummary(doc, j); right = Math.max(right, s.x + s.width); }
        var x = L.has(a, "x") ? L.len(a.x, "x") : right + 40, y = L.has(a, "y") ? L.len(a.y, "y") : 0;
        var prevActive = doc.artboards.getActiveArtboardIndex();
        ab = doc.artboards.add(rectFrom(x, y, w, h));
        if (L.has(a, "name")) ab.name = String(a.name);
        idx = doc.artboards.length;
        /* Illustrator activates new artboards itself; honor activate=false */
        doc.artboards.setActiveArtboardIndex(L.has(a, "activate") && !L.toBool(a.activate) ? prevActive : idx - 1);
        return L.artboardSummary(doc, idx - 1);
    }
    idx = L.artboardIndex(L.has(a, "artboard") ? a.artboard : undefined);
    ab = doc.artboards[idx - 1];
    switch (action) {
        case "remove":
            if (doc.artboards.length === 1) throw L.err("BAD_VALUE", "A document needs at least one artboard.");
            var nm = ab.name;
            ab.remove();
            return { removed: nm, remaining: doc.artboards.length };
        case "activate": doc.artboards.setActiveArtboardIndex(idx - 1); break;
        case "rename": if (!L.has(a, "name")) throw L.err("BAD_VALUE", "rename needs `name`."); ab.name = String(a.name); break;
        case "set":
            var c = L.artboardSummary(doc, idx - 1);
            ab.artboardRect = rectFrom(L.has(a, "x") ? L.len(a.x, "x") : c.x, L.has(a, "y") ? L.len(a.y, "y") : c.y, L.has(a, "width") ? L.len(a.width, "width") : c.width, L.has(a, "height") ? L.len(a.height, "height") : c.height);
            if (L.has(a, "name")) ab.name = String(a.name);
            break;
        case "fit_to_selection":
        case "fit_to_items":
            var its = action === "fit_to_selection" ? L.items("selection") : L.items(L.has(a, "items") ? a.items : "all");
            var vb = [];
            for (var k = 0; k < its.length; k++) vb.push(its[k].visibleBounds);
            L._ab = L.abInfo(idx, doc);
            r = L.unionBounds(vb);
            var pad = L.has(a, "padding") ? L.len(a.padding, "padding") : 0;
            ab.artboardRect = [r[0] - pad, r[1] + (yUp ? pad : -pad), r[2] + pad, r[3] - (yUp ? pad : -pad)];
            L._ab = null;
            break;
    }
    var res = L.artboardSummary(doc, idx - 1);
    res.action = action;
    return res;
});
