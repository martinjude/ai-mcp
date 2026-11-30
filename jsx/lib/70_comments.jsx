/* 70_comments.jsx - comments pinned on artboards and items (like Figma comments).
 *
 * The comments themselves live in a JSON file managed by the MCP server (.claude/comments.json next
 * to the document). The engine only:
 *   - describes what a new comment points at (the selection, or the active artboard),
 *   - locates comment targets again (items move; ids are Illustrator uuids),
 *   - draws numbered pins on a locked, non-printing layer "ILMCP Comments" (hidden from exports and
 *     captures, skipped by list_items / get_document),
 *   - focuses a comment (selects its item, shows its artboard).
 */

L.COMMENTS_LAYER = "ILMCP Comments";
L.PIN_COLOR = "#FF6A00";
L.PIN_SIZE = 18;

L.isCommentsLayer = function (ly) {
    return !!ly && L.safe(function () { return ly.name === L.COMMENTS_LAYER; }, false);
};

L.commentsLayer = function (doc, create) {
    for (var i = 0; i < doc.layers.length; i++) if (L.isCommentsLayer(doc.layers[i])) return doc.layers[i];
    if (!create) return null;
    var prev = L.safe(function () { return doc.activeLayer; }, null);
    var ly = doc.layers.add();
    ly.name = L.COMMENTS_LAYER;
    L.safe(function () { ly.zOrder(ZOrderMethod.BRINGTOFRONT); return 1; });
    if (prev) L.safe(function () { doc.activeLayer = prev; return 1; });
    return ly;
};

/* True when an item sits on the comments layer (pins are not artwork). */
L.isPinItem = function (item) {
    var ly = L.safe(function () { return item.layer; }, null);
    while (ly && L.safe(function () { return ly.parent.typename === "Layer"; }, false)) ly = ly.parent;
    return L.isCommentsLayer(ly);
};

/* Hide the pins while fn() runs (exports, captures), then restore. */
L.withPinsHidden = function (doc, fn) {
    var ly = L.commentsLayer(doc, false), was = ly ? ly.visible : false;
    if (ly && was) ly.visible = false;
    try { return fn(); } finally { if (ly && was) L.safe(function () { ly.visible = true; return 1; }); }
};

/* The active document as the comment store knows it (path only once saved). */
L.commentDoc = function (doc) {
    var saved = L.safe(function () { return doc.path && doc.path.fsName ? true : false; }, false);
    return { name: doc.name, path: saved ? L.safe(function () { return doc.fullName.fsName; }, null) : null };
};

/* Find an item by the reference stored in a comment: uuid first, then a unique name. */
L.commentItem = function (doc, ref) {
    if (!ref) return null;
    if (L.has(ref, "id")) {
        var it = L.findById(doc, ref.id);
        if (it && !L.isPinItem(it)) return it;
    }
    if (ref.name) {
        var hit = null, n = 0;
        for (var i = 0; i < doc.pageItems.length && n < 2; i++) {
            if (doc.pageItems[i].name === ref.name && !L.isPinItem(doc.pageItems[i])) { hit = doc.pageItems[i]; n++; }
        }
        if (n === 1) return hit;
    }
    return null;
};

/* Where a comment's pin goes now: top-right corner of its item, else its stored artboard point. */
L.locateComment = function (doc, c) {
    var out = { id: c.id }, it = L.commentItem(doc, c.item), b, abIndex;
    if (it) {
        b = it.visibleBounds;
        abIndex = L.artboardOfBounds(doc, b);
        if (abIndex === null) abIndex = c.artboard && L.has(c.artboard, "index") ? Math.min(doc.artboards.length, Math.max(1, c.artboard.index)) : 1;
        L._ab = L.abInfo(abIndex, doc);
        var tr = L.fromDoc([b[2], b[1]]);
        out.found = "item";
        out.item = { id: L.itemId(it), name: it.name || "", type: L.kind(it) };
        out.box = L.boxFromBounds(b);
        out.point = { x: tr[0], y: tr[1] };
    } else {
        abIndex = 1;
        if (c.artboard) {
            abIndex = L.safe(function () { return L.artboardIndex(c.artboard.name, doc); }, null) ||
                (L.has(c.artboard, "index") && c.artboard.index >= 1 && c.artboard.index <= doc.artboards.length ? c.artboard.index : 1);
        }
        L._ab = L.abInfo(abIndex, doc);
        out.found = c.item ? "missing_item" : "point";
        out.point = c.point ? { x: L.toNumber(c.point.x, "x"), y: L.toNumber(c.point.y, "y") } : { x: 0, y: 0 };
    }
    out.artboard = { index: L._ab.index, name: L._ab.name };
    return out;
};

L.register("comment_target", {}, function (a) {
    var doc = L.doc(), sel = L.selectionItems(doc), out = { document: L.commentDoc(doc) }, i;
    var mine = [];
    for (i = 0; i < sel.length; i++) if (!L.isPinItem(sel[i])) mine.push(sel[i]);
    if (mine.length) {
        var vb = [];
        for (i = 0; i < mine.length; i++) vb.push(mine[i].visibleBounds);
        var b = L.unionBounds(vb), abIndex = L.artboardOfBounds(doc, b);
        L.useArtboard(abIndex === null ? "active" : abIndex);
        var tr = L.fromDoc([b[2], b[1]]);
        out.point = { x: tr[0], y: tr[1] };
        out.box = L.boxFromBounds(b);
        out.selection = mine.length;
        var first = mine[0];
        out.item = { id: L.itemId(first), name: first.name || "", type: L.kind(first) };
        if (mine.length > 1) {
            /* several items: pin the comment on their group if they share one, else on the first */
            out.items = [];
            for (i = 0; i < mine.length && i < 20; i++) out.items.push({ id: L.itemId(mine[i]), name: mine[i].name || "", type: L.kind(mine[i]) });
        }
        out.label = mine.length > 1 ? mine.length + " items" : L.displayName(first);
    } else {
        var ab = L.useArtboard("active");
        var w = Math.abs(ab.rect[2] - ab.rect[0]), h = Math.abs(ab.rect[1] - ab.rect[3]);
        out.point = { x: L.round(w / 2), y: L.round(h / 2) };
        out.item = null;
        out.selection = 0;
        out.label = "artboard " + ab.name;
    }
    out.artboard = { index: L.curAb().index, name: L.curAb().name };
    return out;
});

L.register("comment_locate", {}, function (a) {
    var doc = L.doc(), list = a.comments ? L.list(a.comments) : [], out = [];
    for (var i = 0; i < list.length; i++) out.push(L.locateComment(doc, list[i]));
    return { document: L.commentDoc(doc), located: out };
});

/* Draw a numbered pin centered on [x, y] (artboard space of L._ab). */
L.drawPin = function (ly, c, pos) {
    var size = L.PIN_SIZE, color = L.color(L.PIN_COLOR, "pin color"), white = L.color("#FFFFFF", "pin text");
    var g = ly.groupItems.add();
    var dot = g.pathItems.ellipse(0, 0, size, size);
    dot.filled = true;
    dot.fillColor = color;
    dot.stroked = true;
    dot.strokeColor = white;
    dot.strokeWidth = 1.5;
    var tf = g.textFrames.add();
    tf.contents = String(c.n);
    var ca = tf.textRange.characterAttributes;
    ca.size = String(c.n).length > 2 ? 7 : 9;
    ca.fillColor = white;
    L.safe(function () { ca.textFont = app.textFonts.getByName("Arial-BoldMT"); return 1; });
    L.safe(function () { tf.textRange.paragraphAttributes.justification = Justification.CENTER; return 1; });
    L.placeAt(dot, pos.x, pos.y, "center", true);
    var cy = L.box(dot, true);
    /* center the digits on the dot (text bounds include descent; nudge up a little) */
    L.placeAt(tf, cy.x + cy.width / 2, cy.y + cy.height / 2 - 0.5, "center", true);
    g.name = "#" + c.n + ": " + L.clip(String(c.text || ""), 40);
    L.safe(function () { var t = g.tags.add(); t.name = "ILMCP_COMMENT"; t.value = String(c.id); return 1; });
    return g;
};

L.register("comment_pins", { modifies: true }, function (a) {
    var doc = L.doc(), list = a.comments ? L.list(a.comments) : [], located = [], i;
    var visible = L.has(a, "visible") ? L.toBool(a.visible) : true;
    var open = [];
    for (i = 0; i < list.length; i++) {
        var loc = L.locateComment(doc, list[i]);
        located.push(loc);
        if (String(list[i].status || "open") === "open") open.push({ c: list[i], loc: loc });
    }
    var ly = L.commentsLayer(doc, open.length > 0);
    if (!ly) return { document: L.commentDoc(doc), pins: 0, located: located, layer: null };
    if (!open.length) {
        ly.locked = false;
        ly.visible = true;
        ly.remove();
        return { document: L.commentDoc(doc), pins: 0, located: located, layer: null };
    }
    var savedSel = L.safe(function () { return doc.selection; }, null);
    ly.locked = false;
    ly.visible = true;
    L.safe(function () { ly.printable = false; return 1; });
    for (i = ly.pageItems.length - 1; i >= 0; i--) ly.pageItems[i].remove();
    for (i = 0; i < open.length; i++) {
        L._ab = L.abInfo(open[i].loc.artboard.index, doc);
        L.drawPin(ly, open[i].c, open[i].loc.point);
    }
    L.safe(function () { ly.zOrder(ZOrderMethod.BRINGTOFRONT); return 1; });
    ly.visible = visible;
    ly.locked = true;
    if (savedSel) L.safe(function () { doc.selection = savedSel; return 1; });
    return { document: L.commentDoc(doc), pins: open.length, visible: visible, located: located, layer: L.COMMENTS_LAYER };
});

L.register("comment_focus", {}, function (a) {
    var doc = L.doc();
    if (!a.comment) throw L.err("BAD_VALUE", "Missing `comment`.");
    var loc = L.locateComment(doc, a.comment), it = L.commentItem(doc, a.comment.item);
    L.safe(function () { doc.artboards.setActiveArtboardIndex(loc.artboard.index - 1); return 1; });
    if (it) {
        L.safe(function () { doc.selection = null; it.selected = true; return 1; });
    }
    var view = doc.views[0], target;
    var b = it ? it.visibleBounds : null;
    if (b) target = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
    else target = L.toDoc([loc.point.x, loc.point.y]);
    L.safe(function () {
        var vb = view.bounds, vw = Math.abs(vb[2] - vb[0]), z = view.zoom;
        if (b) {
            var iw = Math.max(Math.abs(b[2] - b[0]), Math.abs(b[1] - b[3]), 40);
            view.zoom = Math.max(0.1, Math.min(8, z * vw / (iw * 3)));
        }
        view.centerPoint = target;
        return 1;
    });
    return { focused: loc, selected: !!it };
});
