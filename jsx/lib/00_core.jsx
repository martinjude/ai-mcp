/* 00_core.jsx - namespace, errors, JSON, coercion helpers.
 *
 * The files in jsx/lib are concatenated (in filename order) by the MCP server into one
 * function body that receives `L` (the library object). ExtendScript is ES3:
 * no let/const, arrow functions, JSON, Array#forEach/map/indexOf, String#trim,
 * and no reserved words as property names (write o["in"], not o.in).
 * Run `npm run check:jsx` after editing.
 *
 * Conventions exposed to the MCP client (SVG/CSS-like, so models get them right):
 *   - coordinates in points (= px at 72 ppi) from the TOP-LEFT of an artboard, y grows DOWN
 *   - rotation in degrees, positive = clockwise
 *   - gradient angles like CSS (90 = left to right, 180 = top to bottom)
 *   - artboards are numbered from 1
 */

L.commands = {};
L._warnings = [];
L.aiVersion = parseFloat(app.version);

L.register = function (name, opts, fn) {
    L.commands[name] = { fn: fn, modifies: !!(opts && opts.modifies), needsDoc: !(opts && opts.noDoc) };
};

/* State that survives engine reloads (kept on $.global). */
L.state = function () {
    if (!$.global.ILMCP_STATE) $.global.ILMCP_STATE = { fonts: null, nextId: 1 };
    return $.global.ILMCP_STATE;
};

/* ---------------------------------------------------------------- errors */

L.err = function (code, message, hint, details) {
    var e = { ilmcp: true, code: code, message: message };
    if (hint) e.hint = hint;
    if (details !== undefined) e.details = details;
    return e;
};

L.hintForAIError = function (msg) {
    var m = String(msg).toLowerCase();
    if (m.indexOf("locked") >= 0 || m.indexOf("verrouill") >= 0) return "The target layer or item is locked. Unlock it with manage_layers (action 'unlock') or item_operation (operation 'unlock').";
    if (m.indexOf("hidden") >= 0 || m.indexOf("masqu") >= 0) return "The target layer or item is hidden. Show it first with manage_layers or item_operation.";
    if (m.indexOf("no such element") >= 0 || m.indexOf("aucun") >= 0) return "An object no longer exists (it may have been deleted or regrouped). Call list_items again to get fresh ids.";
    if (m.indexOf("isolation") >= 0) return "Illustrator is in isolation mode. Ask the user to exit isolation mode (Esc in Illustrator).";
    if (m.indexOf("text") >= 0 && m.indexOf("edit") >= 0) return "Illustrator is editing text. Ask the user to press Esc in Illustrator to leave text editing.";
    return undefined;
};

L.formatError = function (e) {
    if (e && e.ilmcp) return { code: e.code, message: e.message, hint: e.hint, details: e.details };
    var msg = (e && e.message) ? e.message : String(e);
    var out = { code: "ILLUSTRATOR_ERROR", message: msg };
    if (e && e.line) out.line = e.line;
    var h = L.hintForAIError(msg);
    if (h) out.hint = h;
    return out;
};

/* Remember an item created by the current command (removed again if the command fails). */
L.track = function (item) {
    L._created.push(item);
    return item;
};

L.warn = function (msg) {
    if (L.indexOf(L._warnings, msg) < 0) L._warnings.push(msg);
};

/* Entry point used by the bridge. Always returns a JSON string, never throws. */
L.run = function (name, args) {
    var savedCoords = null, savedUI = null, out;
    L._warnings = [];
    L._ab = null;
    L._created = [];
    try {
        savedCoords = app.coordinateSystem;
        app.coordinateSystem = CoordinateSystem.DOCUMENTCOORDINATESYSTEM;
    } catch (e0) { /* older versions */ }
    try {
        savedUI = app.userInteractionLevel;
        app.userInteractionLevel = UserInteractionLevel.DONTDISPLAYALERTS;
    } catch (e1) { /* ignore */ }
    try {
        var c = L.commands[name];
        if (!c) throw L.err("UNKNOWN_COMMAND", "Unknown command '" + name + "'.", "The MCP server and the Illustrator engine are out of sync; restart the MCP server.");
        if (c.needsDoc && app.documents.length === 0) {
            throw L.err("NO_DOCUMENT", "No document is open in Illustrator.", "Create one with create_document, or open a file with document_file (action 'open').");
        }
        var result = c.fn(args || {});
        if (c.modifies) { try { app.redraw(); } catch (e2) { /* ignore */ } }
        if (L._warnings.length) {
            if (result && typeof result === "object" && !(result instanceof Array)) result.warnings = L._warnings;
            else result = { result: result, warnings: L._warnings };
        }
        out = { ok: true, result: result };
    } catch (err) {
        /* a failed command must not leave half-made artwork behind */
        for (var ci = L._created.length - 1; ci >= 0; ci--) { try { L._created[ci].remove(); } catch (e6) { /* already gone */ } }
        out = { ok: false, error: L.formatError(err) };
    }
    try { if (savedCoords !== null) app.coordinateSystem = savedCoords; } catch (e3) { /* ignore */ }
    try { if (savedUI !== null) app.userInteractionLevel = savedUI; } catch (e4) { /* ignore */ }
    try {
        return L.json(out);
    } catch (e5) {
        return L.json({ ok: false, error: { code: "SERIALIZE", message: "Could not serialize the result: " + e5.message } });
    }
};

/* ---------------------------------------------------------------- JSON (ES3) */

L._esc = function (s) {
    var out = "", i, c, h;
    for (i = 0; i < s.length; i++) {
        c = s.charCodeAt(i);
        if (c === 34) out += "\\\"";
        else if (c === 92) out += "\\\\";
        else if (c === 10) out += "\\n";
        else if (c === 13) out += "\\n";
        else if (c === 9) out += "\\t";
        else if (c < 32 || c > 126) {
            h = c.toString(16);
            while (h.length < 4) h = "0" + h;
            out += "\\u" + h;
        } else out += s.charAt(i);
    }
    return "\"" + out + "\"";
};

L.json = function (v) {
    if (v === null || v === undefined) return "null";
    var t = typeof v;
    if (t === "number") return isFinite(v) ? String(v) : "null";
    if (t === "boolean") return v ? "true" : "false";
    if (t === "string") return L._esc(v);
    if (t === "function") return "null";
    var parts = [], i, k;
    if (v instanceof Array) {
        for (i = 0; i < v.length; i++) parts.push(L.json(v[i]));
        return "[" + parts.join(",") + "]";
    }
    for (k in v) {
        if (!v.hasOwnProperty(k) || v[k] === undefined || typeof v[k] === "function") continue;
        parts.push(L._esc(String(k)) + ":" + L.json(v[k]));
    }
    return "{" + parts.join(",") + "}";
};

/* ---------------------------------------------------------------- utilities */

L.has = function (o, k) { return o !== null && o !== undefined && o[k] !== undefined && o[k] !== null; };
L.trim = function (s) { return String(s).replace(/^\s+|\s+$/g, ""); };
L.norm = function (s) { return String(s).toLowerCase().replace(/[\s_\-\.\/&]+/g, ""); };
L.isArray = function (v) { return v instanceof Array; };
L.safe = function (fn, dflt) { try { return fn(); } catch (e) { return dflt; } };
L.indexOf = function (arr, v) {
    for (var i = 0; i < arr.length; i++) if (arr[i] === v) return i;
    return -1;
};
L.round = function (n, places) {
    if (typeof n !== "number" || !isFinite(n)) return n;
    var f = Math.pow(10, places === undefined ? 2 : places);
    return Math.round(n * f) / f;
};
L.describe = function (v) {
    if (v === null || v === undefined) return String(v);
    if (v instanceof Array) return "[" + v.join(", ") + "]";
    if (typeof v === "string") return "'" + v + "'";
    if (typeof v === "object") return L.json(v);
    return String(v);
};
L.clip = function (s, n) {
    s = String(s).replace(/\r/g, "\n");
    return s.length > n ? s.substr(0, n - 3) + "..." : s;
};

L.levenshtein = function (a, b) {
    var i, j, prev = [], cur;
    for (j = 0; j <= b.length; j++) prev.push(j);
    for (i = 1; i <= a.length; i++) {
        cur = [i];
        for (j = 1; j <= b.length; j++) {
            cur.push(Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1)));
        }
        prev = cur;
    }
    return prev[b.length];
};

/* Closest candidate strings to `input` (substring matches first, then small edit distance). */
L.suggest = function (input, candidates, max) {
    var n = L.norm(input), out = [], scored = [], i, c, cn, d;
    max = max || 5;
    for (i = 0; i < candidates.length; i++) {
        c = candidates[i];
        cn = L.norm(c);
        if (!cn) continue;
        if (cn.indexOf(n) >= 0 || (cn.length > 2 && n.indexOf(cn) >= 0)) { if (L.indexOf(out, c) < 0) out.push(c); continue; }
        d = L.levenshtein(n, cn);
        if (d <= Math.max(2, Math.floor(n.length / 3))) scored.push({ c: c, d: d });
    }
    scored.sort(function (x, y) { return x.d - y.d; });
    for (i = 0; i < scored.length && out.length < max; i++) if (L.indexOf(out, scored[i].c) < 0) out.push(scored[i].c);
    return out.slice(0, max);
};

L.expandPath = function (p) {
    var s = L.trim(p);
    if (s.charAt(0) === "~") s = Folder("~").fsName + s.substr(1);
    return s;
};

/* ---------------------------------------------------------------- coercion */

L.toNumber = function (v, label) {
    if (typeof v === "number" && isFinite(v)) return v;
    if (typeof v === "boolean") return v ? 1 : 0;
    if (typeof v === "string" && L.trim(v) !== "" && !isNaN(Number(v))) return Number(v);
    if (v instanceof Array && v.length === 1) return L.toNumber(v[0], label);
    throw L.err("BAD_VALUE", "Expected a number for " + label + ", got " + L.describe(v) + ".");
};

L.toBool = function (v) {
    if (typeof v === "string") {
        var s = L.trim(v).toLowerCase();
        return !(s === "false" || s === "0" || s === "no" || s === "off" || s === "");
    }
    return !!v;
};

L.UNITS = { pt: 1, px: 1, mm: 2.834645669, cm: 28.34645669, "in": 72, inch: 72, inches: 72, pc: 12, pica: 12, q: 0.708661417 };

/* A length in points. Accepts numbers (points), "12", "12pt", "12px", "10mm", "1in", "2cm", "1pc". */
L.len = function (v, label) {
    if (typeof v === "string") {
        var m = L.trim(v).toLowerCase().match(/^(-?\d*\.?\d+(?:e-?\d+)?)\s*([a-z"]*)$/);
        if (m) {
            var u = m[2] === "\"" ? "in" : m[2];
            if (u === "") return parseFloat(m[1]);
            if (L.UNITS[u] !== undefined) return parseFloat(m[1]) * L.UNITS[u];
        }
        if (L.trim(v) !== "" && !isNaN(Number(v))) return Number(v);
        throw L.err("BAD_VALUE", "Can't read a length for " + label + " from " + L.describe(v) + ".", "Use a number in points (1pt = 1px), or a string with a unit: '10mm', '1in', '2cm', '24px'.");
    }
    return L.toNumber(v, label);
};

/* Accepts arrays, "[1, 2]", "1,2", "1 2" or {x, y}. Elements may carry units. */
L.toArray = function (v, label, lengths) {
    var conv = lengths ? L.len : L.toNumber, out = [], i;
    if (typeof v === "number") return [v];
    if (v instanceof Array) {
        for (i = 0; i < v.length; i++) out.push(conv(v[i], label));
        return out;
    }
    if (typeof v === "string") {
        var parts = L.trim(v).replace(/^\[|\]$/g, "").split(/[\s,;]+/);
        for (i = 0; i < parts.length; i++) if (parts[i] !== "") out.push(conv(parts[i], label));
        if (out.length) return out;
    }
    if (typeof v === "object" && v !== null && L.has(v, "x") && L.has(v, "y")) return [conv(v.x, label), conv(v.y, label)];
    throw L.err("BAD_VALUE", "Expected an array of numbers for " + label + ", got " + L.describe(v) + ".", "Example: [100, 200]");
};

L.toPoint = function (v, label) {
    var a = L.toArray(v, label, true);
    if (a.length !== 2) throw L.err("BAD_VALUE", label + " needs 2 numbers [x, y], got " + a.length + ".");
    return a;
};

/* Resolve a friendly enum name ("soft light") against an Illustrator enum object. `map` is {alias: KEY}. */
L.enumValue = function (enumObj, map, input, label) {
    var key = L.norm(input), k;
    for (k in map) {
        if (map.hasOwnProperty(k) && L.norm(k) === key && enumObj[map[k]] !== undefined) return enumObj[map[k]];
    }
    var allowed = [];
    for (k in map) if (map.hasOwnProperty(k)) allowed.push(k);
    throw L.err("BAD_VALUE", "Unknown " + label + " '" + input + "'.", "Allowed values: " + allowed.join(", "));
};

L.enumName = function (enumObj, map, value) {
    for (var k in map) if (map.hasOwnProperty(k) && enumObj[map[k]] === value) return k;
    return String(value);
};

/* Collect a list argument: array, JSON-ish string, or single value. */
L.list = function (v) {
    if (v === undefined || v === null) return [];
    if (v instanceof Array) return v;
    return [v];
};

/* Generic conversion of anything (incl. Illustrator objects) into JSON-safe data, for run_extendscript. */
L.toPlain = function (v, depth) {
    if (depth === undefined) depth = 3;
    if (v === undefined || v === null) return null;
    var t = typeof v;
    if (t === "number") return isFinite(v) ? L.round(v, 4) : null;
    if (t === "string" || t === "boolean") return v;
    if (t === "function") return "[function]";
    if (v instanceof Array) {
        var a = [];
        for (var i = 0; i < v.length && i < 500; i++) a.push(L.toPlain(v[i], depth - 1));
        return a;
    }
    try {
        if (v instanceof File || v instanceof Folder) return v.fsName;
        if (L.isPageItem(v)) return L.itemSummary(v);
        if (v.typename === "Layer") return L.layerSummary(v, false);
        if (v.typename === "Document") return { name: v.name, typename: "Document" };
        if (/Color$/.test(v.typename || "")) return L.colorOut(v);
        if (typeof v.length === "number" && typeof v.typename === "string" && v.typename.match(/s$/)) {
            var arr = [];
            for (var j = 0; j < v.length && j < 200; j++) arr.push(L.toPlain(v[j], depth - 1));
            return arr;
        }
    } catch (e) { /* fall through */ }
    if (depth <= 0) return String(v);
    var o = {}, n = 0;
    for (var k in v) {
        if (n++ > 100) break;
        try { o[k] = L.toPlain(v[k], depth - 1); } catch (e2) { o[k] = "[unreadable]"; }
    }
    return o;
};
