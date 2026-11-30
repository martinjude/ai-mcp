/* 30_create.jsx - documents, shapes, paths (incl. SVG path data), text, images, SVG import. */

L.register("create_document", { noDoc: true, modifies: true }, function (a) {
    var w = L.has(a, "width") ? L.len(a.width, "width") : 1920;
    var h = L.has(a, "height") ? L.len(a.height, "height") : 1080;
    if (w < 1 || h < 1 || w > 16383 || h > 16383) throw L.err("BAD_VALUE", "Artboard size must be between 1 and 16383 points.", "1pt = 1px; 1mm = 2.835pt. You can pass '210mm'.");
    var cs = L.has(a, "color_mode") && /cmyk/i.test(a.color_mode) ? DocumentColorSpace.CMYK : DocumentColorSpace.RGB;
    var n = L.has(a, "artboards") ? Math.max(1, Math.round(L.toNumber(a.artboards, "artboards"))) : 1;
    var spacing = L.has(a, "artboard_spacing") ? L.len(a.artboard_spacing, "artboard_spacing") : 40;
    var cols = L.has(a, "columns") ? Math.max(1, Math.round(L.toNumber(a.columns, "columns"))) : n;
    var doc = app.documents.add(cs, w, h, n, DocumentArtboardLayout.GridByRow, spacing, cols);
    if (L.has(a, "artboard_names")) {
        var names = L.list(a.artboard_names);
        for (var i = 0; i < names.length && i < doc.artboards.length; i++) doc.artboards[i].name = String(names[i]);
    }
    if (L.has(a, "background")) {
        L.useArtboard(1);
        for (var j = 0; j < doc.artboards.length; j++) {
            L._ab = L.abInfo(j + 1, doc);
            var bg = L.track(doc.activeLayer.pathItems.rectangle(L.curAb().rect[1], L.curAb().rect[0], w, h));
            bg.name = "Background";
            L.applyStyle(bg, { fill: a.background, stroke: "none" });
        }
        L._ab = null;
    }
    L.useArtboard(1);
    var res = { document: doc.name, colorMode: cs === DocumentColorSpace.CMYK ? "CMYK" : "RGB", artboards: [] };
    for (var k = 0; k < doc.artboards.length; k++) res.artboards.push(L.artboardSummary(doc, k));
    res.note = "Coordinates: points from the top-left of the artboard, y down. Artboard 1 is active.";
    return res;
});

/* ---------------------------------------------------------------- geometry helpers */

L.ANCHORS = {
    top_left: [0, 0], top_center: [0.5, 0], top_right: [1, 0],
    center_left: [0, 0.5], center: [0.5, 0.5], center_right: [1, 0.5],
    bottom_left: [0, 1], bottom_center: [0.5, 1], bottom_right: [1, 1]
};
L.ANCHOR_ALIASES = { topleft: "top_left", top: "top_center", topcenter: "top_center", topright: "top_right", left: "center_left", centerleft: "center_left", middleleft: "center_left", middle: "center", centre: "center", center: "center", right: "center_right", centerright: "center_right", middleright: "center_right", bottomleft: "bottom_left", bottom: "bottom_center", bottomcenter: "bottom_center", bottomright: "bottom_right" };

L.anchor = function (v, dflt) {
    if (v === undefined || v === null || v === "") v = dflt || "top_left";
    var k = L.norm(v), name = L.ANCHOR_ALIASES[k] || String(v).toLowerCase();
    if (!L.ANCHORS[name]) throw L.err("BAD_VALUE", "Unknown anchor '" + v + "'.", "Use top_left, top_center, top_right, center_left, center, center_right, bottom_left, bottom_center or bottom_right.");
    return L.ANCHORS[name];
};

/* Rectangle in artboard space from x/y/width/height, or center + width/height. Default: centered on the artboard. */
L.boxArgs = function (a, dw, dh) {
    var w = L.has(a, "width") ? L.len(a.width, "width") : dw, h = L.has(a, "height") ? L.len(a.height, "height") : dh;
    if (L.has(a, "size")) { var sz = L.toArray(a.size, "size", true); w = sz[0]; h = sz.length > 1 ? sz[1] : sz[0]; }
    var ab = L.curAb(), abw = Math.abs(ab.rect[2] - ab.rect[0]), abh = Math.abs(ab.rect[1] - ab.rect[3]), x, y;
    if (L.has(a, "center")) {
        var c = L.toPoint(a.center, "center");
        x = c[0] - w / 2; y = c[1] - h / 2;
    } else if (L.has(a, "x") || L.has(a, "y")) {
        var an = L.anchor(a.anchor, "top_left");
        x = (L.has(a, "x") ? L.len(a.x, "x") : abw / 2) - an[0] * w;
        y = (L.has(a, "y") ? L.len(a.y, "y") : abh / 2) - an[1] * h;
    } else {
        x = (abw - w) / 2; y = (abh - h) / 2;
    }
    return { x: x, y: y, w: w, h: h };
};

/* Move an item so its (visible) bounds anchor lands on [x, y] (artboard space). */
L.placeAt = function (item, x, y, anchor, geometric) {
    var b = L.box(item, geometric), an = L.anchor(anchor, "top_left");
    var d = L.dDoc(x - (b.x + an[0] * b.width), y - (b.y + an[1] * b.height));
    if (Math.abs(d[0]) > 0.0001 || Math.abs(d[1]) > 0.0001) item.translate(d[0], d[1]);
};

/* Position a freshly created item from x/y(+anchor) or center, or center it on the artboard. */
L.positionNew = function (item, a, dfltAnchor) {
    if (L.has(a, "center")) { var c = L.toPoint(a.center, "center"); L.placeAt(item, c[0], c[1], "center"); return; }
    if (L.has(a, "x") || L.has(a, "y")) {
        var b = L.box(item);
        L.placeAt(item, L.has(a, "x") ? L.len(a.x, "x") : b.x, L.has(a, "y") ? L.len(a.y, "y") : b.y, a.anchor || dfltAnchor || "top_left");
        return;
    }
    var ab = L.curAb();
    L.placeAt(item, Math.abs(ab.rect[2] - ab.rect[0]) / 2, Math.abs(ab.rect[1] - ab.rect[3]) / 2, "center");
};

/* Scale an item to fit/fill width and/or height, keeping proportions unless both are given with keep_proportions=false. */
L.fitSize = function (item, a) {
    if (!L.has(a, "width") && !L.has(a, "height")) return;
    var b = L.box(item, true), sx, sy;
    var keep = L.has(a, "keep_proportions") ? L.toBool(a.keep_proportions) : true;
    var tw = L.has(a, "width") ? L.len(a.width, "width") : null, th = L.has(a, "height") ? L.len(a.height, "height") : null;
    if (b.width < 0.0001 || b.height < 0.0001) return;
    if (keep) {
        var s = tw !== null && th !== null ? Math.min(tw / b.width, th / b.height) : (tw !== null ? tw / b.width : th / b.height);
        sx = sy = s * 100;
    } else {
        sx = tw !== null ? tw / b.width * 100 : 100;
        sy = th !== null ? th / b.height * 100 : 100;
    }
    item.resize(sx, sy, true, true, true, true, 100, Transformation.CENTER);
};

/* ---------------------------------------------------------------- shapes */

L.SHAPES = ["rectangle", "ellipse", "circle", "polygon", "star", "triangle", "line"];

L.register("draw_shape", { modifies: true }, function (a) {
    var shape = String(a.shape || "rectangle").toLowerCase().replace(/[\s\-]+/g, "_");
    var ALIAS = { rect: "rectangle", square: "rectangle", rounded_rectangle: "rectangle", roundrect: "rectangle", oval: "ellipse", hexagon: "polygon", pentagon: "polygon", octagon: "polygon" };
    if (ALIAS[shape]) {
        if (shape === "hexagon" && !L.has(a, "sides")) a.sides = 6;
        if (shape === "pentagon" && !L.has(a, "sides")) a.sides = 5;
        if (shape === "octagon" && !L.has(a, "sides")) a.sides = 8;
        shape = ALIAS[shape];
    }
    if (L.indexOf(L.SHAPES, shape) < 0) throw L.err("BAD_VALUE", "Unknown shape '" + a.shape + "'.", "Use one of: " + L.SHAPES.join(", ") + ". For any other outline use draw_path (points or SVG path data).");
    L.useArtboard(a.artboard);
    var cont = L.container(a), items = cont.pathItems, p, bx, tl, r;

    if (shape === "line") {
        var from = L.has(a, "from") ? L.toPoint(a.from, "from") : null, to = L.has(a, "to") ? L.toPoint(a.to, "to") : null;
        if (!from || !to) throw L.err("BAD_VALUE", "A line needs `from` and `to` points, e.g. from: [100, 100], to: [400, 100].");
        p = L.track(items.add());
        p.setEntirePath([L.toDoc(from), L.toDoc(to)]);
        p.closed = false;
        L.applyStyle(p, a, { fill: "none", stroke: "#000000", stroke_width: 1 });
    } else if (shape === "circle" || shape === "polygon" || shape === "star") {
        var rad = 50;
        if (L.has(a, "radius")) rad = L.len(a.radius, "radius");
        else if (L.has(a, "diameter")) rad = L.len(a.diameter, "diameter") / 2;
        else if (L.has(a, "width")) rad = L.len(a.width, "width") / 2;
        bx = L.boxArgs({ center: a.center, x: a.x, y: a.y, anchor: a.anchor, width: rad * 2, height: rad * 2 }, rad * 2, rad * 2);
        var c = L.toDoc([bx.x + rad, bx.y + rad]);
        if (shape === "circle") {
            tl = L.toDoc([bx.x, bx.y]);
            p = L.track(items.ellipse(tl[1], tl[0], rad * 2, rad * 2));
        } else if (shape === "polygon") {
            var sides = L.has(a, "sides") ? Math.round(L.toNumber(a.sides, "sides")) : 6;
            if (sides < 3) throw L.err("BAD_VALUE", "A polygon needs at least 3 sides.");
            p = L.track(items.polygon(c[0], c[1], rad, sides, false));
        } else {
            var pts = L.has(a, "points") ? Math.round(L.toNumber(a.points, "points")) : 5;
            var inner = L.has(a, "inner_radius") ? L.len(a.inner_radius, "inner_radius") : rad * 0.5;
            p = L.track(items.star(c[0], c[1], rad, inner, Math.max(3, pts), false));
        }
        L.applyStyle(p, a, { fill: "#000000", stroke: "none" });
    } else {
        bx = L.boxArgs(a, 100, 100);
        tl = L.toDoc([bx.x, bx.y]);
        if (shape === "rectangle") {
            r = L.has(a, "corner_radius") ? L.len(a.corner_radius, "corner_radius") : (String(a.shape).toLowerCase().indexOf("round") >= 0 ? Math.min(bx.w, bx.h) * 0.15 : 0);
            p = L.track(r > 0 ? items.roundedRectangle(tl[1], tl[0], bx.w, bx.h, r, r) : items.rectangle(tl[1], tl[0], bx.w, bx.h));
        } else if (shape === "ellipse") {
            p = L.track(items.ellipse(tl[1], tl[0], bx.w, bx.h));
        } else if (shape === "triangle") {
            p = L.track(items.add());
            p.setEntirePath([L.toDoc([bx.x + bx.w / 2, bx.y]), L.toDoc([bx.x + bx.w, bx.y + bx.h]), L.toDoc([bx.x, bx.y + bx.h])]);
            p.closed = true;
        }
        L.applyStyle(p, a, { fill: "#000000", stroke: "none" });
    }
    if ((shape === "polygon" || shape === "star") && (L.has(a, "x") || L.has(a, "y")) && !L.has(a, "center")) {
        /* their real bounds are smaller than the circumscribed circle: put the bounds where asked */
        var an0 = L.anchor(a.anchor, "top_left");
        L.placeAt(p, bx.x + an0[0] * bx.w, bx.y + an0[1] * bx.h, a.anchor || "top_left", true);
    }
    if (L.has(a, "rotation")) p.rotate(-L.toNumber(a.rotation, "rotation"), true, true, true, true, Transformation.CENTER);
    if (L.has(a, "name")) p.name = String(a.name);
    return L.resultItem(p);
});

/* ---------------------------------------------------------------- paths */

/* Parse SVG path data into subpaths of nodes {p, i (in-handle), o (out-handle)} in SVG space. */
L.parseSvgPath = function (d) {
    var toks = String(d).match(/[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g);
    if (!toks || !toks.length) throw L.err("BAD_VALUE", "Empty or unreadable SVG path data.", "Example: 'M 10 10 L 100 10 L 100 100 Z'.");
    var subs = [], cur = null, i = 0, cmd = null, x = 0, y = 0, sx = 0, sy = 0, lc = null, lq = null, prev = null;
    function num() {
        if (i >= toks.length || /^[A-Za-z]$/.test(toks[i])) throw L.err("BAD_VALUE", "SVG path data: command '" + cmd + "' is missing numbers.", "Check the path near token " + i + ".");
        return parseFloat(toks[i++]);
    }
    function flag() {
        var t = toks[i];
        if (t.length > 1 && (t.charAt(0) === "0" || t.charAt(0) === "1") && !/[\.eE]/.test(t)) { toks[i] = t.substr(1); return t.charAt(0) === "1"; }
        i++;
        return t === "1";
    }
    function start(px, py) {
        cur = { nodes: [{ p: [px, py], i: [px, py], o: [px, py] }], closed: false };
        subs.push(cur);
    }
    function lineTo(px, py) {
        if (!cur) start(x, y);
        cur.nodes.push({ p: [px, py], i: [px, py], o: [px, py] });
    }
    function cubic(x1, y1, x2, y2, px, py) {
        if (!cur) start(x, y);
        cur.nodes[cur.nodes.length - 1].o = [x1, y1];
        cur.nodes.push({ p: [px, py], i: [x2, y2], o: [px, py] });
    }
    while (i < toks.length) {
        if (/^[A-Za-z]$/.test(toks[i])) cmd = toks[i++];
        else if (cmd === null) throw L.err("BAD_VALUE", "SVG path data must start with a command like 'M'.");
        var rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase(), ox = rel ? x : 0, oy = rel ? y : 0;
        if (C === "Z") {
            if (cur) {
                cur.closed = true;
                var f = cur.nodes[0], l = cur.nodes[cur.nodes.length - 1];
                if (cur.nodes.length > 1 && Math.abs(f.p[0] - l.p[0]) < 0.001 && Math.abs(f.p[1] - l.p[1]) < 0.001) { f.i = l.i; cur.nodes.pop(); }
            }
            x = sx; y = sy; cur = null; lc = lq = null; prev = "Z";
            continue;
        }
        if (C === "M") {
            x = num() + ox; y = num() + oy; sx = x; sy = y; start(x, y);
            cmd = rel ? "l" : "L"; lc = lq = null; prev = "M";
            continue;
        }
        if (!cur) start(x, y);
        if (C === "L") { x = num() + ox; y = num() + oy; lineTo(x, y); lc = lq = null; }
        else if (C === "H") { x = num() + ox; lineTo(x, y); lc = lq = null; }
        else if (C === "V") { y = num() + oy; lineTo(x, y); lc = lq = null; }
        else if (C === "C") {
            var c1x = num() + ox, c1y = num() + oy, c2x = num() + ox, c2y = num() + oy;
            x = num() + ox; y = num() + oy; cubic(c1x, c1y, c2x, c2y, x, y); lc = [c2x, c2y]; lq = null;
        } else if (C === "S") {
            var r1x = lc ? 2 * x - lc[0] : x, r1y = lc ? 2 * y - lc[1] : y;
            var s2x = num() + ox, s2y = num() + oy;
            var ex = num() + ox, ey = num() + oy;
            cubic(r1x, r1y, s2x, s2y, ex, ey); x = ex; y = ey; lc = [s2x, s2y]; lq = null;
        } else if (C === "Q" || C === "T") {
            var qx, qy;
            if (C === "Q") { qx = num() + ox; qy = num() + oy; } else { qx = lq ? 2 * x - lq[0] : x; qy = lq ? 2 * y - lq[1] : y; }
            var qex = num() + ox, qey = num() + oy;
            cubic(x + 2 / 3 * (qx - x), y + 2 / 3 * (qy - y), qex + 2 / 3 * (qx - qex), qey + 2 / 3 * (qy - qey), qex, qey);
            x = qex; y = qey; lq = [qx, qy]; lc = null;
        } else if (C === "A") {
            var rx = Math.abs(num()), ry = Math.abs(num()), rot = num(), large = flag(), sweep = flag();
            var ax = num() + ox, ay = num() + oy;
            var segs = L.arcToCubics(x, y, rx, ry, rot, large, sweep, ax, ay);
            for (var k = 0; k < segs.length; k++) cubic(segs[k][0], segs[k][1], segs[k][2], segs[k][3], segs[k][4], segs[k][5]);
            if (!segs.length) lineTo(ax, ay);
            x = ax; y = ay; lc = lq = null;
        } else throw L.err("BAD_VALUE", "Unsupported SVG path command '" + cmd + "'.");
        prev = C;
    }
    var out = [];
    for (var s = 0; s < subs.length; s++) if (subs[s].nodes.length > 1) out.push(subs[s]);
    if (!out.length) throw L.err("BAD_VALUE", "The SVG path data draws nothing (each subpath needs at least 2 points).");
    return out;
};

/* SVG elliptical arc -> list of cubic segments [c1x, c1y, c2x, c2y, x, y]. */
L.arcToCubics = function (x1, y1, rx, ry, phiDeg, large, sweep, x2, y2) {
    if (rx === 0 || ry === 0 || (x1 === x2 && y1 === y2)) return [];
    var phi = phiDeg * Math.PI / 180, cp = Math.cos(phi), sp = Math.sin(phi);
    var dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
    var x1p = cp * dx + sp * dy, y1p = -sp * dx + cp * dy;
    var lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
    if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
    var num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p, den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
    var coef = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, num / den));
    var cxp = coef * rx * y1p / ry, cyp = -coef * ry * x1p / rx;
    var cx = cp * cxp - sp * cyp + (x1 + x2) / 2, cy = sp * cxp + cp * cyp + (y1 + y2) / 2;
    function ang(ux, uy, vx, vy) {
        var a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
        return a;
    }
    var t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
    var dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
    if (!sweep && dt > 0) dt -= 2 * Math.PI;
    if (sweep && dt < 0) dt += 2 * Math.PI;
    var n = Math.ceil(Math.abs(dt) / (Math.PI / 2)), step = dt / n, out = [];
    var kk = 4 / 3 * Math.tan(step / 4);
    for (var i = 0; i < n; i++) {
        var a1 = t1 + i * step, a2 = a1 + step;
        var c1 = Math.cos(a1), s1 = Math.sin(a1), c2 = Math.cos(a2), s2 = Math.sin(a2);
        var p1 = [c1 - kk * s1, s1 + kk * c1], p2 = [c2 + kk * s2, s2 - kk * c2], p3 = [c2, s2];
        var seg = [], pts = [p1, p2, p3];
        for (var j = 0; j < 3; j++) {
            var px = pts[j][0] * rx, py = pts[j][1] * ry;
            seg.push(cp * px - sp * py + cx, sp * px + cp * py + cy);
        }
        out.push(seg);
    }
    return out;
};

/* Nodes from a points list: [[x,y], ...] or [{x, y, in:[x,y], out:[x,y]}, ...]. */
L.nodesFromPoints = function (pts, smooth, closed) {
    var nodes = [], i;
    pts = L.list(pts);
    if (pts.length < 2) throw L.err("BAD_VALUE", "A path needs at least 2 points.", "Example: points: [[0, 0], [100, 50], [200, 0]]");
    for (i = 0; i < pts.length; i++) {
        var q = pts[i], pt, inh = null, outh = null;
        if (q instanceof Array || typeof q === "string") pt = L.toPoint(q, "point " + (i + 1));
        else {
            pt = L.toPoint(L.has(q, "anchor") ? q.anchor : [q.x, q.y], "point " + (i + 1));
            var hi = q["in"] !== undefined ? q["in"] : q.handle_in, ho = q.out !== undefined ? q.out : q.handle_out;
            if (hi !== undefined && hi !== null) inh = L.toPoint(hi, "handle_in of point " + (i + 1));
            if (ho !== undefined && ho !== null) outh = L.toPoint(ho, "handle_out of point " + (i + 1));
        }
        nodes.push({ p: pt, i: inh || pt.slice(0), o: outh || pt.slice(0), explicit: !!(inh || outh) });
    }
    if (smooth) {
        var n = nodes.length, t = 1 / 6;
        for (i = 0; i < n; i++) {
            if (nodes[i].explicit) continue;
            var pi = closed ? nodes[(i - 1 + n) % n].p : nodes[Math.max(0, i - 1)].p;
            var ni = closed ? nodes[(i + 1) % n].p : nodes[Math.min(n - 1, i + 1)].p;
            if (!closed && (i === 0 || i === n - 1)) {
                var other = i === 0 ? nodes[1].p : nodes[n - 2].p, sgn = i === 0 ? 1 : -1;
                var hx = (other[0] - nodes[i].p[0]) / 3 * sgn, hy = (other[1] - nodes[i].p[1]) / 3 * sgn;
                if (i === 0) nodes[i].o = [nodes[i].p[0] + hx * 0.5, nodes[i].p[1] + hy * 0.5];
                else nodes[i].i = [nodes[i].p[0] - hx * 0.5, nodes[i].p[1] - hy * 0.5];
                continue;
            }
            var tx = (ni[0] - pi[0]) * t, ty = (ni[1] - pi[1]) * t;
            nodes[i].i = [nodes[i].p[0] - tx, nodes[i].p[1] - ty];
            nodes[i].o = [nodes[i].p[0] + tx, nodes[i].p[1] + ty];
        }
    }
    return nodes;
};

/* Fill a PathItem with nodes (artboard space, optionally transformed by fn). */
L.setNodes = function (path, nodes, closed, fn) {
    var anchors = [], i;
    fn = fn || function (p) { return p; };
    for (i = 0; i < nodes.length; i++) anchors.push(L.toDoc(fn(nodes[i].p)));
    path.setEntirePath(anchors);
    for (i = 0; i < nodes.length; i++) {
        var pp = path.pathPoints[i], nd = nodes[i];
        pp.leftDirection = L.toDoc(fn(nd.i));
        pp.rightDirection = L.toDoc(fn(nd.o));
        var ix = nd.p[0] - nd.i[0], iy = nd.p[1] - nd.i[1], ox = nd.o[0] - nd.p[0], oy = nd.o[1] - nd.p[1];
        var hasBoth = (ix || iy) && (ox || oy);
        var collinear = hasBoth && Math.abs(ix * oy - iy * ox) < 0.01 * Math.sqrt((ix * ix + iy * iy) * (ox * ox + oy * oy)) && (ix * ox + iy * oy) > 0;
        pp.pointType = collinear ? PointType.SMOOTH : PointType.CORNER;
    }
    path.closed = !!closed;
};

L.register("draw_path", { modifies: true }, function (a) {
    L.useArtboard(a.artboard);
    var cont = L.container(a), subs, item, i;
    var sc = L.has(a, "scale") ? L.toNumber(a.scale, "scale") : 1;
    var off = [L.has(a, "offset_x") ? L.len(a.offset_x, "offset_x") : 0, L.has(a, "offset_y") ? L.len(a.offset_y, "offset_y") : 0];
    var fn = function (p) { return [p[0] * sc + off[0], p[1] * sc + off[1]]; };
    if (L.has(a, "svg_path")) {
        subs = L.parseSvgPath(a.svg_path);
        if (L.has(a, "closed") && L.toBool(a.closed)) for (i = 0; i < subs.length; i++) subs[i].closed = true;
    } else if (L.has(a, "points")) {
        var closed = L.has(a, "closed") ? L.toBool(a.closed) : false;
        subs = [{ nodes: L.nodesFromPoints(a.points, L.has(a, "smooth") && L.toBool(a.smooth), closed), closed: closed }];
    } else {
        throw L.err("BAD_VALUE", "draw_path needs `points` or `svg_path`.", "points: [[0,0],[100,0],[50,80]] with closed: true, or svg_path: 'M0 0 L100 0 L50 80 Z'.");
    }
    var anyClosed = false;
    for (i = 0; i < subs.length; i++) if (subs[i].closed) anyClosed = true;
    var dflt = anyClosed ? { fill: "#000000", stroke: "none" } : { fill: "none", stroke: "#000000", stroke_width: 1 };
    if (subs.length === 1) {
        item = L.track(cont.pathItems.add());
        L.setNodes(item, subs[0].nodes, subs[0].closed, fn);
    } else {
        item = L.track(cont.compoundPathItems.add());
        for (i = 0; i < subs.length; i++) {
            var p = item.pathItems.add();
            L.setNodes(p, subs[i].nodes, subs[i].closed, fn);
        }
        if (L.has(a, "fill_rule")) {
            var eo = /even/i.test(a.fill_rule);
            for (i = 0; i < item.pathItems.length; i++) item.pathItems[i].evenodd = eo;
        }
    }
    L.applyStyle(item, a, dflt);
    if (L.has(a, "name")) item.name = String(a.name);
    return L.resultItem(item, subs.length > 1 ? { note: "Created a compound path with " + subs.length + " subpaths." } : undefined);
});

/* ---------------------------------------------------------------- text */

L.JUSTIFY = { left: "LEFT", center: "CENTER", right: "RIGHT", justify: "FULLJUSTIFYLASTLINELEFT", justify_all: "FULLJUSTIFY", justify_center: "FULLJUSTIFYLASTLINECENTER", justify_right: "FULLJUSTIFYLASTLINERIGHT" };

/* Character + paragraph styling on a TextRange. */
L.styleText = function (range, a, isNew) {
    var ca = range.characterAttributes;
    if (L.has(a, "font")) ca.textFont = L.font(a.font);
    if (L.has(a, "size")) ca.size = L.len(a.size, "size");
    var fill = isNew ? "#000000" : undefined;
    if (L.has(a, "color")) fill = a.color;
    else if (L.has(a, "fill")) fill = a.fill;
    if (fill !== undefined) {
        var fc = L.color(fill, "text color");
        if (fc.gradientColor) fc = fc.gradientColor;
        ca.fillColor = fc;
    }
    if (L.has(a, "stroke")) {
        var scol = L.color(a.stroke, "text stroke");
        ca.strokeColor = scol.gradientColor || scol;
        if (L.has(a, "stroke_width")) ca.strokeWeight = L.len(a.stroke_width, "stroke_width");
        else if (scol.typename !== "NoColor" && isNew) ca.strokeWeight = 1;
    }
    if (L.has(a, "tracking")) ca.tracking = Math.round(L.toNumber(a.tracking, "tracking"));
    if (L.has(a, "leading")) {
        if (String(a.leading).toLowerCase() === "auto") ca.autoLeading = true;
        else { ca.autoLeading = false; ca.leading = L.len(a.leading, "leading"); }
    }
    if (L.has(a, "baseline_shift")) ca.baselineShift = L.len(a.baseline_shift, "baseline_shift");
    if (L.has(a, "underline")) ca.underline = L.toBool(a.underline);
    if (L.has(a, "strikethrough")) ca.strikeThrough = L.toBool(a.strikethrough);
    if (L.has(a, "case")) {
        var cs = String(a["case"]).toLowerCase();
        if (cs === "upper" || cs === "uppercase" || cs === "all_caps") ca.capitalization = FontCapsOption.ALLCAPS;
        else if (cs === "small_caps") ca.capitalization = FontCapsOption.ALLSMALLCAPS;
        else ca.capitalization = FontCapsOption.NORMALCAPS;
    }
    if (L.has(a, "horizontal_scale")) ca.horizontalScale = L.toNumber(a.horizontal_scale, "horizontal_scale");
    if (L.has(a, "align")) range.paragraphAttributes.justification = L.enumValue(Justification, L.JUSTIFY, a.align, "align");
    if (L.has(a, "space_after")) range.paragraphAttributes.spaceAfter = L.len(a.space_after, "space_after");
    if (L.has(a, "space_before")) range.paragraphAttributes.spaceBefore = L.len(a.space_before, "space_before");
};

L.textOverflows = function (tf) {
    if (L.safe(function () { return tf.kind !== TextType.AREATEXT; }, true)) return false;
    var vis = 0, total = L.safe(function () { return tf.characters.length; }, 0);
    L.safe(function () { for (var i = 0; i < tf.lines.length; i++) vis += tf.lines[i].characters.length; return 1; });
    return vis + tf.paragraphs.length < total;
};

L.register("add_text", { modifies: true }, function (a) {
    if (!L.has(a, "text")) throw L.err("BAD_VALUE", "Missing `text`.");
    L.useArtboard(a.artboard);
    var cont = L.container(a), tf, kind = "point";
    var text = String(a.text).replace(/\r\n|\n/g, "\r");
    if (L.has(a, "on_path")) {
        var path = L.item(a.on_path);
        if (path.typename !== "PathItem") throw L.err("BAD_VALUE", "on_path must be a path (got " + L.kind(path) + ").", "Draw a path with draw_shape/draw_path first, then pass its id.");
        tf = L.track(cont.textFrames.pathText(path));
        kind = "on_path";
    } else if (L.has(a, "box_width") || L.has(a, "box")) {
        var bxa = L.has(a, "box") ? a.box : { x: a.x, y: a.y, width: a.box_width, height: L.has(a, "box_height") ? a.box_height : undefined };
        var bw = L.len(bxa.width, "box width"), bh = L.has(bxa, "height") ? L.len(bxa.height, "box height") : null;
        var sizeGuess = L.has(a, "size") ? L.len(a.size, "size") : 24;
        if (bh === null) bh = Math.max(sizeGuess * 1.4, sizeGuess * 1.3 * Math.ceil(text.length * sizeGuess * 0.5 / bw) + sizeGuess);
        var b = L.boxArgs({ x: bxa.x, y: bxa.y, center: bxa.center || (L.has(bxa, "x") || L.has(bxa, "y") ? undefined : a.center), anchor: a.anchor, width: bw, height: bh }, bw, bh);
        var tl = L.toDoc([b.x, b.y]);
        var rect = L.track(cont.pathItems.rectangle(tl[1], tl[0], b.w, b.h));
        tf = L.track(cont.textFrames.areaText(rect));
        kind = "area";
    } else {
        tf = L.track(cont.textFrames.add());
    }
    tf.contents = text;
    L.styleText(tf.textRange, a, true);
    if (!L.has(a, "size") && kind !== "on_path") tf.textRange.characterAttributes.size = 24;
    if (kind === "point") {
        if (!L.has(a, "align") && L.has(a, "anchor")) {
            var an = L.anchor(a.anchor);
            tf.textRange.paragraphAttributes.justification = an[0] === 0.5 ? Justification.CENTER : (an[0] === 1 ? Justification.RIGHT : Justification.LEFT);
        }
        L.positionNew(tf, a, "top_left");
    }
    if (L.has(a, "rotation")) tf.rotate(-L.toNumber(a.rotation, "rotation"), true, true, true, true, Transformation.CENTER);
    if (L.has(a, "opacity")) tf.opacity = L.toNumber(a.opacity, "opacity");
    if (L.has(a, "name")) tf.name = String(a.name);
    if (kind === "area" && L.textOverflows(tf)) L.warn("The text does not fit in its box (overset). Increase box height or decrease size.");
    return L.resultItem(tf, { textKind: kind, font: L.fontOut(L.safe(function () { return tf.textRange.characterAttributes.textFont; }, null)) });
});

/* ---------------------------------------------------------------- images & SVG */

L.fileArg = function (p, label) {
    var f = new File(L.expandPath(p));
    if (!f.exists) throw L.err("FILE_NOT_FOUND", "File not found: " + f.fsName, "Use an absolute path. On macOS: /Users/<you>/...; '~' is expanded.");
    return f;
};

L.finishPlaced = function (item, a) {
    L.fitSize(item, a);
    L.positionNew(item, a, "top_left");
    if (L.has(a, "rotation")) item.rotate(-L.toNumber(a.rotation, "rotation"), true, true, true, true, Transformation.CENTER);
    if (L.has(a, "opacity")) item.opacity = L.toNumber(a.opacity, "opacity");
    if (L.has(a, "name")) item.name = String(a.name);
};

/* Embed a placed item; returns the item that replaces it (same stacking position). */
L.embedPlaced = function (item) {
    var parent = item.parent, idx = -1, i;
    for (i = 0; i < parent.pageItems.length; i++) if (parent.pageItems[i] === item) { idx = i; break; }
    item.embed();
    return idx >= 0 && idx < parent.pageItems.length ? parent.pageItems[idx] : parent.pageItems[0];
};

L.register("place_image", { modifies: true }, function (a) {
    L.useArtboard(a.artboard);
    var f = L.fileArg(a.path, "path");
    if (/\.svg$/i.test(f.name)) return L.commands.import_svg.fn(a);
    var cont = L.container(a);
    var item = L.track(cont.placedItems.add());
    item.file = f;
    var embedded = false;
    L.finishPlaced(item, a);
    if (L.has(a, "embed") && L.toBool(a.embed)) {
        item = L.track(L.embedPlaced(item));
        embedded = true;
    }
    return L.resultItem(item, { embedded: embedded });
});

L.register("import_svg", { modifies: true }, function (a) {
    L.useArtboard(a.artboard);
    var f = L.fileArg(a.path, "path");
    var cont = L.container(a), g;
    try {
        g = L.track(cont.groupItems.createFromFile(f));
    } catch (e) {
        var pi = cont.placedItems.add();
        pi.file = f;
        g = L.safe(function () { return L.track(L.embedPlaced(pi)); }, null);
        if (!g) throw L.err("SVG_IMPORT_FAILED", "Illustrator could not import the SVG: " + e.message, "Check the SVG is valid (it needs an <svg xmlns=\"http://www.w3.org/2000/svg\"> root).");
    }
    L.finishPlaced(g, a);
    if (L.has(a, "ungroup") && L.toBool(a.ungroup) && g.typename === "GroupItem") {
        var kids = L.ungroup(g);
        return L.resultItems(kids, { note: "Imported and ungrouped " + kids.length + " items." });
    }
    var res = L.resultItem(g);
    if (g.typename === "GroupItem") {
        var parts = [];
        for (var i = 0; i < g.pageItems.length && i < 25; i++) parts.push(L.itemSummary(g.pageItems[i], { noPaint: false }));
        res.childItems = parts;
    }
    return res;
});
