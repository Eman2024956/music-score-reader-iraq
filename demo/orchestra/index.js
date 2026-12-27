/**
 * Orchestra desk: PDF parts on the stand. A concert programme, pencil marks and music signs on the pages, bowings shared
 * with a section or all strings, and bars called by the conductor.
 * Rules and state: model.js, bars and bar numbers: bars.js, drawing marks: marks.js, connection: sync.js, PDF pages: viewer.js.
 * © 2026 Falah.G.Salieh, Baghdad, Iraq.
 */
import { barAt, carryMark, findBar, listBars, passageBars } from "./bars.js";
import { isArabic, setLanguage, t, translatePage } from "./i18n.js";
import { drawMark, signIcon, strokePath, svg } from "./marks.js";
import { PART_KINDS, SECTIONS, STRINGS, audiencesFor, canEdit, canSee, canShare, checkWho, cleanRoom, isAddressed, newId } from "./model.js";
import { LocalRoom, Room } from "./sync.js";
import { Viewer } from "./viewer.js";

const $ = id => document.getElementById(id);
const STANDALONE = "standalone" in document.documentElement.dataset; // the published site: no server, one device
const COLORS = ["#d11f3a", "#1f4fd1", "#13803c", "#2b2b2b", "#d97700"];
const SIZES = { small: 0.75, medium: 1, large: 1.4 };
const DEFAULT_SPACE = 9;

const ICONS = {
    panel: "M4 5h16v14H4zM10 5v14", previous: "M15 5l-7 7 7 7", next: "M9 5l7 7-7 7", up: "M6 15l6-6 6 6", down: "M6 9l6 6 6-6",
    edit: "M4 20l1-4L16 5l3 3L8 19zM14 7l3 3", close: "M6 6l12 12M18 6L6 18", undo: "M9 7L4 12l5 5M4 12h10a5 5 0 0 1 0 10h-2", redo: "M15 7l5 5-5 5M20 12H10a5 5 0 0 0 0 10h2",
    zoomIn: "M5 12h14M12 5v14", zoomOut: "M5 12h14", fitWidth: "M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4", fitPage: "M6 3h12v18H6zM9 8l3-2 3 2M9 16l3 2 3-2",
    bars: "M3 7h18M3 12h18M3 17h18M9 7v10M16 7v10", save: "M12 4v11M7 11l5 5 5-5M5 20h14", stage: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5",
    read: "M3 5c4-1 7 0 9 2 2-2 5-3 9-2v13c-4-1-7 0-9 2-2-2-5-3-9-2zM12 7v13", pen: "M4 20l1-4L16 5l3 3L8 19zM14 7l3 3",
    highlight: "M5 21h14M8 16l-2-2 9-10 5 5-10 9H8z", erase: "M8 19L3 14 13 4l7 7-8 8zM8 9l7 7M8 19h12", select: "M5 3l13 8-6 1.5L9 19z",
    call: "M4 10v4h4l6 5V5L8 10zM17 9a4 4 0 0 1 0 6M19.5 6a8 8 0 0 1 0 12", words: "M5 6h14M12 6v13M9 19h6",
    slurAbove: "M3 16C7 7 17 7 21 16", slurBelow: "M3 8c4 9 14 9 18 0", cresc: "M21 6L3 12l18 6", dim: "M3 6l18 6-18 6",
};
const icon = name => svg("svg", { viewBox: "0 0 24 24", class: "line", "aria-hidden": "true" }, svg("path", { d: ICONS[name] }));

const sign = value => ({ type: "glyph", value });
const word = value => ({ type: "text", value });
const dynamic = value => ({ type: "dynamic", value });
/** What each kind of tool offers in the row above the toolbar. */
const TRAYS = {
    bowing: [sign("downbow"), sign("upbow"), { type: "slur", value: "above", label: "slurAbove" }, { type: "slur", value: "below", label: "slurBelow" },
        sign("breath"), sign("lhpizz"), sign("snappizz"), sign("harmonic"), word("pizz."), word("arco"), word("legato"), word("détaché"), word("spicc.")],
    dynamics: [..."ppp pp p mp mf f ff fff fp sf sfz rfz".split(" ").map(dynamic), { type: "cresc", value: "", label: "cresc" }, { type: "dim", value: "", label: "dim" }],
    articulation: ["staccato", "tenuto", "accent", "marcato", "staccatissimo", "fermata", "breath", "caesura", "trill", "mordent", "turn", "watch"].map(sign),
    fingers: [..."01234".split("").map(word), ...["sharp", "flat", "natural", "halfflat", "halfsharp"].map(sign)],
    words: ["div.", "unis.", "solo", "tutti", "con sord.", "senza sord.", "sul pont.", "sul tasto", "rit.", "a tempo", "V.S."].map(word),
};
const CATEGORIES = Object.keys(TRAYS);

const app = {
    who: undefined,
    room: undefined,
    people: [],
    pieceId: undefined,
    partId: undefined,
    openedFile: undefined,
    tool: "read",
    choice: {}, // chosen sign per category
    color: COLORS[0],
    size: "medium",
    audience: "me",
    picked: undefined, // id of the selected mark
    barTool: "number",
    callMessage: "",
    control: { audience: "all", from: "", to: "", message: "" }, // what the maestro is preparing
    showShared: true,
    tab: "programme",
    mine: [], // private marks, only on this device
    past: [],
    future: [],
    seenCall: undefined, // the call this device already jumped to
    callOpen: false,
    drawing: false,
};
CATEGORIES.forEach(c => {
    app.choice[c] = 0;
});

const viewer = new Viewer($("scroller"), { onDrawPage: page => drawPage(page), onScroll: () => showDetail() });

// ---- small helpers ----

function h(tag, properties = {}, ...children) {
    const element = document.createElement(tag);
    const { dataset, aria, ...rest } = properties;
    Object.assign(element, rest);
    Object.assign(element.dataset, dataset);
    for (const [key, value] of Object.entries(aria ?? {})) {
        element.setAttribute(`aria-${key}`, value);
    }
    element.append(...children.filter(c => c !== undefined && c !== null));
    return element;
}
const button = (label, onclick, properties = {}) => h("button", { type: "button", onclick, ...properties }, label);
const iconButton = (name, label, onclick) => h("button", { type: "button", onclick, title: label, aria: { label } }, icon(name));

function toast(message, action) {
    [...$("toasts").children].find(e => e.firstChild.textContent === message)?.remove(); // not the same message twice
    const element = h("div", { className: "toast" }, h("span", {}, message));
    if (action) {
        element.append(button(action.label, () => {
            element.remove();
            action.run();
        }));
    }
    $("toasts").append(element);
    while ($("toasts").children.length > 3) {
        $("toasts").firstChild.remove();
    }
    setTimeout(() => element.remove(), action ? 9000 : 4500);
}

const store = {
    get(key) {
        try {
            return JSON.parse(localStorage.getItem(`orchestra:${key}`)) ?? undefined;
        } catch (e) {
            return undefined;
        }
    },
    set(key, value) {
        try {
            localStorage.setItem(`orchestra:${key}`, JSON.stringify(value));
            return true;
        } catch (e) {
            return false;
        }
    },
};

const pieces = () => app.room?.state.pieces.filter(p => !p.removed) ?? [];
const partsOf = piece => piece?.parts.filter(p => !p.removed) ?? [];
const currentPiece = () => pieces().find(p => p.id === app.pieceId);
const currentPart = () => partsOf(currentPiece()).find(p => p.id === app.partId);
const roleText = who => who.chair === "conductor" ? t("conductor") : who.chair === "leader" ? `${t("leader")} · ${t(who.section)}` : t(who.section);

/** The part that belongs on this person's stand. */
function partForMe(piece) {
    const parts = partsOf(piece);
    return parts.find(p => p.kind === app.who.section) ?? parts.find(p => p.kind === "score") ?? parts[0];
}

const barCache = new WeakMap();
function barsOf(part) {
    if (!part?.bars) {
        return [];
    }
    if (!barCache.has(part.bars)) {
        barCache.set(part.bars, listBars(part.bars));
    }
    return barCache.get(part.bars);
}

// ---- marks ----

const allMarks = () => [...Object.values(app.room.state.marks), ...app.mine].filter(m => m.pieceId === app.pieceId);

const isFor = (part, audience) => audience === "all" || part.kind === "score" || audience === part.kind || (audience === "strings" && STRINGS.includes(part.kind));

/** The marks to show on a part: those written on it, and shared ones written on other parts, carried to the same bars. */
function marksOn(part) {
    const shown = [];
    const unplaced = [];
    for (const mark of allMarks()) {
        if (mark.audience !== "me" && (!canSee(app.who, mark) || (!app.showShared && mark.by.id !== app.who.id))) {
            continue;
        }
        if (mark.partId === part.id) {
            shown.push(mark);
        } else if (mark.audience !== "me" && isFor(part, mark.audience)) {
            const source = currentPiece().parts.find(p => p.id === mark.partId);
            const from = barsOf(source);
            const to = barsOf(part);
            // on a full score it is unknown which staff belongs to the other part
            const wrongStaff = part.kind === "score" && from[0]?.staves.length !== to[0]?.staves.length;
            const carried = wrongStaff ? undefined : carryMark(mark, from, to);
            if (carried) {
                shown.push(carried);
            } else {
                unplaced.push(mark);
            }
        }
    }
    return { shown, unplaced };
}

const concernsMe = call => isAddressed(app.who, call.audience) || call.by.id === app.who.id || app.who.chair === "conductor";

function drawPage(page) {
    const part = currentPart();
    if (!part || !page) {
        return;
    }
    const { shown } = marksOn(part);
    drawMarks(page, shown);
}

function drawMarks(page, marks) {
    const layer = page.layer;
    layer.replaceChildren();
    const call = app.room.state.call;
    const { passage } = app.room.state;
    if (passage && passage.pieceId === app.pieceId && concernsMe(passage)) {
        for (const bar of passageBars(barsOf(currentPart()), passage.bar, passage.toBar).filter(b => b.page === page.index)) {
            layer.append(svg("rect", { x: bar.x0, y: bar.top - 2 * bar.space, width: bar.x1 - bar.x0, height: bar.bot - bar.top + 4 * bar.space, class: "passage guide" }));
        }
    }
    if (call && call.bar !== null && call.kind !== "passage" && call.pieceId === app.pieceId && concernsMe(call)) {
        const found = findBar(barsOf(currentPart()), call.bar);
        if (found?.bar.page === page.index) {
            const { x0, x1, top, bot, space } = found.bar;
            layer.append(svg("rect", { x: x0, y: top - 2 * space, width: x1 - x0, height: bot - top + 4 * space, rx: 5, class: "called guide" }));
        }
    }
    if (["bars", "call", "pick"].includes(app.tool)) {
        layer.append(barGuides(page.index));
    }
    marks.filter(m => m.page === page.index).sort((a, b) => a.at - b.at).forEach(mark => {
        const group = drawMark(mark);
        group.classList.toggle("picked", mark.id === app.picked);
        layer.append(group);
    });
}

function barGuides(pageIndex) {
    const group = svg("g", { class: "guide" });
    for (const bar of barsOf(currentPart())) {
        if (bar.page === pageIndex) {
            const { x0, x1, top, bot, space } = bar;
            const label = svg("text", { x: x0 + 3, y: top - 1.2 * space, class: bar.check ? "check-text" : "" });
            label.textContent = bar.n + (bar.check ? " ?" : "");
            group.append(svg("rect", { x: x0, y: top, width: x1 - x0, height: bot - top, class: bar.check ? "bar check" : "bar" }), label);
        }
    }
    return group;
}

function redraw() {
    const part = currentPart();
    if (part) {
        const { shown } = marksOn(part);
        viewer.pages.forEach(page => drawMarks(page, shown));
    }
}

/** Private marks are kept on this device, per seat. */
function saveMine() {
    if (!store.set(`marks:${app.room.name}:${app.who.id}`, app.mine)) {
        toast(t("storageFull"));
    }
}

/** Makes changes {before, after} to marks: private ones here, shared ones for the room. */
function change(changes) {
    const put = [];
    const removed = [];
    let mineChanged = false;
    for (const { before, after } of changes) {
        if (before?.audience === "me") {
            app.mine = app.mine.filter(m => m.id !== before.id);
            mineChanged = true;
        } else if (before && (!after || after.audience === "me")) {
            removed.push(before.id);
        }
        if (after?.audience === "me") {
            app.mine.push(after);
            mineChanged = true;
        } else if (after) {
            put.push(after);
        }
    }
    if (mineChanged) {
        saveMine();
    }
    if (removed.length > 0) {
        app.room.send({ type: "marks.remove", ids: removed });
    }
    if (put.length > 0) {
        app.room.send({ type: "marks.put", marks: put });
    }
    redraw();
    showNotes();
    showUndo();
}

function commit(changes) {
    if (changes.length > 0) {
        app.past.push(changes);
        app.future = [];
        change(changes);
    }
}

function undo() {
    const changes = app.past.pop();
    if (changes) {
        app.future.push(changes);
        app.picked = undefined;
        change(changes.map(({ before, after }) => ({ before: after, after: before })));
    }
}

function redo() {
    const changes = app.future.pop();
    if (changes) {
        app.past.push(changes);
        change(changes);
    }
}

function showUndo() {
    $("undo").disabled = app.past.length === 0;
    $("redo").disabled = app.future.length === 0;
}

function newMark(page, type, pts, size, value = "") {
    return {
        id: newId(), pieceId: app.pieceId, partId: app.partId, page, type, pts, size, value,
        color: app.color, audience: app.audience, at: Date.now(), by: app.who,
    };
}

function spaceAt(page, x, y) {
    return barAt(barsOf(currentPart()), page, x, y)?.space ?? barsOf(currentPart())[0]?.space ?? DEFAULT_SPACE;
}

const chosenSign = () => TRAYS[app.tool]?.[app.choice[app.tool]];

/** The selected mark if this person may change it here; says why not otherwise. */
function editable(id) {
    const mark = allMarks().find(m => m.id === id);
    if (!mark) {
        return undefined;
    }
    if (mark.audience !== "me" && !canEdit(app.who, mark)) {
        toast(t("notYours", { name: mark.by.name }));
        return undefined;
    }
    if (mark.partId !== app.partId) {
        toast(t("otherPart", { part: t(currentPiece().parts.find(p => p.id === mark.partId)?.kind) }));
        return undefined;
    }
    return mark;
}

// ---- drawing with pen, finger or mouse ----

let gesture;
let penSeen = false; // once a stylus is used, fingers scroll and don't write
const touches = new Map();

const pointOn = (page, event) => {
    const box = page.layer.getBoundingClientRect();
    const round = v => Math.round(v * 10) / 10;
    return [round((event.clientX - box.left) / box.width * 1000), round((event.clientY - box.top) / box.width * 1000)];
};

const markUnder = event => document.elementsFromPoint(event.clientX, event.clientY).map(e => e.closest(".mark")).find(Boolean)?.dataset.mark;

function cancelGesture() {
    gesture?.preview?.remove();
    if (gesture?.erased?.size) {
        redraw();
    }
    gesture = undefined;
    app.drawing = false;
}

$("scroller").addEventListener("pointerdown", event => {
    const page = viewer.pages[event.target.closest?.(".page")?.dataset.page];
    if (event.target.closest?.(".text-entry") || event.button > 0) {
        return;
    }
    penSeen ||= event.pointerType === "pen";
    if (app.tool === "read") {
        gesture = { type: "tap", x: event.clientX, y: event.clientY, at: Date.now() };
        return;
    }
    if (event.pointerType === "touch") {
        touches.set(event.pointerId, [event.clientX, event.clientY]);
        if (penSeen || touches.size > 1) { // palm, or two fingers: scroll
            if (gesture?.type !== "scroll" && gesture?.pointerType !== "pen") {
                cancelGesture();
                gesture = { type: "scroll", id: event.pointerId, last: [event.clientX, event.clientY] };
            }
            return;
        }
    }
    if (!page || gesture) {
        return;
    }
    event.preventDefault();
    document.activeElement?.blur?.();
    $("scroller").setPointerCapture(event.pointerId);
    const point = pointOn(page, event);
    gesture = { id: event.pointerId, pointerType: event.pointerType, page, start: point, pts: [point] };
    app.drawing = true;
    startGesture(event);
});

function startGesture(event) {
    const { page, start: [x, y] } = gesture;
    const space = spaceAt(page.index, x, y) * SIZES[app.size];
    if (app.tool === "pen" || app.tool === "highlight") {
        gesture.type = "stroke";
        gesture.mark = newMark(page.index, app.tool, gesture.pts, app.tool === "pen" ? 2.4 * SIZES[app.size] : 17 * SIZES[app.size]);
        gesture.preview = drawMark(gesture.mark);
        page.layer.append(gesture.preview);
    } else if (app.tool === "erase") {
        gesture.type = "erase";
        gesture.erased = new Map();
        eraseAt(event);
    } else if (app.tool === "select") {
        const id = markUnder(event);
        const mark = id && editable(id);
        app.picked = mark?.id;
        gesture.type = mark ? "move" : "none";
        gesture.mark = mark;
        redraw();
        showTray();
    } else if (app.tool === "call") {
        const bar = barAt(barsOf(currentPart()), page.index, x, y, 60);
        gesture.type = "none";
        if (bar) {
            sendCall(bar.n);
        }
    } else if (app.tool === "pick") {
        const bar = barAt(barsOf(currentPart()), page.index, x, y, 60);
        gesture.type = "none";
        if (bar) {
            pickBar(bar.n);
        }
    } else if (app.tool === "bars") {
        gesture.type = "bars";
    } else {
        const chosen = chosenSign();
        gesture.type = ["slur", "cresc", "dim"].includes(chosen.type) ? "span" : chosen.free ? "write" : "place";
        if (gesture.type !== "write") {
            const size = chosen.type === "text" ? space * 1.9 : chosen.type === "dynamic" ? space * 1.25 : chosen.type === "glyph" ? space * 1.4 : space;
            gesture.mark = newMark(page.index, chosen.type, gesture.type === "span" ? [[x, y], [x, y]] : [[x, y]], size, chosen.value);
            drawPreview();
        }
    }
}

function drawPreview() {
    gesture.preview?.remove();
    gesture.preview = drawMark(gesture.mark);
    gesture.page.layer.append(gesture.preview);
}

function eraseAt(event) {
    const id = markUnder(event);
    if (id && !gesture.erased.has(id) && !gesture.refused?.has(id)) {
        const mark = editable(id);
        if (mark) {
            gesture.erased.set(id, mark);
            gesture.page.layer.querySelector(`[data-mark="${id}"]`)?.remove();
        } else {
            (gesture.refused ??= new Set()).add(id);
        }
    }
}

$("scroller").addEventListener("pointermove", event => {
    if (event.pointerType === "touch" && touches.has(event.pointerId)) {
        touches.set(event.pointerId, [event.clientX, event.clientY]);
    }
    if (!gesture || gesture.id !== event.pointerId) {
        return;
    }
    if (gesture.type === "scroll") {
        $("scroller").scrollBy(gesture.last[0] - event.clientX, gesture.last[1] - event.clientY);
        gesture.last = [event.clientX, event.clientY];
        return;
    }
    const [x, y] = pointOn(gesture.page, event);
    const [x0, y0] = gesture.start;
    if (gesture.type === "stroke") {
        const events = event.getCoalescedEvents?.() ?? [];
        for (const e of events.length > 0 ? events : [event]) {
            const point = pointOn(gesture.page, e);
            const last = gesture.pts.at(-1);
            if (Math.hypot(point[0] - last[0], point[1] - last[1]) > 0.9 && gesture.pts.length < 5900) {
                gesture.pts.push(point);
            }
        }
        const d = strokePath(gesture.pts);
        gesture.preview.querySelectorAll("path").forEach(path => path.setAttribute("d", d));
    } else if (gesture.type === "erase") {
        eraseAt(event);
    } else if (gesture.type === "move") {
        gesture.moved = { ...gesture.mark, pts: gesture.mark.pts.map(([px, py]) => [px + x - x0, py + y - y0]) };
        gesture.page.layer.querySelector(`[data-mark="${gesture.mark.id}"]`)?.setAttribute("transform", `translate(${x - x0} ${y - y0})`);
    } else if (gesture.type === "span") {
        gesture.mark.pts[1] = [x, y];
        drawPreview();
    } else if (gesture.type === "place") {
        gesture.mark.pts[0] = [x, y];
        drawPreview();
    } else if (gesture.type === "bars") {
        gesture.end = [x, y];
        if (app.barTool === "staff") {
            gesture.preview?.remove();
            gesture.preview = svg("rect", { x: Math.min(x, x0), y: Math.min(y, y0), width: Math.abs(x - x0), height: Math.abs(y - y0), fill: "none", stroke: "#5a3fe0", "stroke-width": 2 });
            gesture.page.layer.append(gesture.preview);
        }
    }
});

function endGesture(event) {
    touches.delete(event.pointerId);
    const done = gesture;
    if (!done) {
        return;
    }
    if (done.type === "tap") {
        gesture = undefined;
        if (event.type === "pointerup" && Date.now() - done.at < 400 && Math.hypot(event.clientX - done.x, event.clientY - done.y) < 10) {
            tapToTurn(event);
        }
        return;
    }
    if (done.id !== event.pointerId) {
        return;
    }
    if (event.type === "pointercancel") {
        cancelGesture();
        return;
    }
    gesture = undefined;
    app.drawing = false;
    done.preview?.remove();
    if (done.type === "stroke" || done.type === "place") {
        commit([{ after: done.mark }]);
    } else if (done.type === "span") {
        const [a, b] = done.mark.pts;
        if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 6) {
            done.mark.pts = a[0] <= b[0] ? [a, b] : [b, a];
            commit([{ after: done.mark }]);
        }
    } else if (done.type === "erase") {
        commit([...done.erased.values()].map(before => ({ before })));
    } else if (done.type === "move" && done.moved) {
        commit([{ before: done.mark, after: done.moved }]);
    } else if (done.type === "write") {
        writeText(done.page, done.start);
    } else if (done.type === "bars") {
        editBars(done.page, done.start, done.end ?? done.start);
    }
    if (app.redrawLater) {
        app.redrawLater = false;
        redraw();
    }
    showCall(); // one that came while drawing
}
$("scroller").addEventListener("pointerup", endGesture);
$("scroller").addEventListener("pointercancel", endGesture);

function writeText(page, [x, y]) {
    const input = h("input", { type: "text", className: "text-entry", placeholder: t("typeHere"), maxLength: 200, dir: "auto" });
    input.style.left = `${x / 10}%`;
    input.style.top = `${y / page.height * 100}%`;
    let finished = false;
    const finish = keep => {
        if (!finished) {
            finished = true;
            const value = input.value.trim();
            input.remove();
            if (keep && value) {
                commit([{ after: newMark(page.index, "text", [[x, y]], spaceAt(page.index, x, y) * 1.9 * SIZES[app.size], value) }]);
            }
        }
    };
    input.addEventListener("keydown", event => {
        event.stopPropagation();
        if (event.key === "Enter" && !event.isComposing) {
            finish(true);
        } else if (event.key === "Escape") {
            finish(false);
        }
    });
    input.addEventListener("blur", () => finish(true));
    page.element.append(input);
    input.focus();
}

// ---- tools ----

function setTool(tool) {
    cancelGesture();
    app.tool = tool;
    app.picked = undefined;
    if (app.panelReturns && tool !== "pick") {
        app.panelReturns = false;
        document.body.classList.remove("panel-closed");
    }
    document.body.className = document.body.className.replace(/\b(tool-\w+|working)\b/g, "").trim();
    document.body.classList.add(`tool-${CATEGORIES.includes(tool) ? "sign" : tool}`);
    document.body.classList.toggle("working", tool !== "read");
    showTools();
    showTray();
    redraw();
    showControlStatus();
}

function showTools() {
    const tool = (name, picture, label = name) => {
        const element = h("button", { type: "button", className: `tool ${name}`, onclick: () => setTool(app.tool === name && name !== "read" ? "read" : name), aria: { pressed: app.tool === name } }, picture, h("span", {}, t(label)));
        return element;
    };
    const canCall = app.who && audiencesFor(app.who).length > 1;
    $("tools").replaceChildren(
        tool("read", icon("read")), tool("pen", icon("pen")), tool("highlight", icon("highlight")), tool("erase", icon("erase")), tool("select", icon("select")),
        h("i", { className: "divider" }),
        tool("bowing", signIcon("glyph", "downbow")), tool("dynamics", signIcon("dynamic", "mf")), tool("articulation", signIcon("glyph", "accent")),
        tool("fingers", signIcon("glyph", "sharp")), tool("words", icon("words")));
    $("callButton").hidden = !canCall || !currentPart();
    $("callButton").replaceChildren(icon("call"), t("call"));
    $("callButton").setAttribute("aria-pressed", app.tool === "call");
    $("colors").replaceChildren(...COLORS.map((color, i) => {
        const dot = h("i");
        dot.style.background = color;
        const element = h("button", { type: "button", onclick: () => pickColor(color), aria: { label: `${t("color")} ${i + 1}`, checked: app.color === color } }, dot);
        element.setAttribute("role", "radio");
        return element;
    }));
    $("barsButton").classList.toggle("active", app.tool === "bars");
}

function pickColor(color) {
    app.color = color;
    const mark = app.picked && editable(app.picked);
    if (mark) {
        commit([{ before: mark, after: { ...mark, color } }]);
    }
    showTools();
}

function sizeButtons() {
    return Object.keys(SIZES).map(size => button(t(size), () => {
        app.size = size;
        showTray();
    }, { className: "chip", aria: { pressed: app.size === size } }));
}

function showTray() {
    const tray = $("tray");
    const hint = text => h("span", { className: "hint" }, text);
    const divider = () => h("i", { className: "divider" });
    if (CATEGORIES.includes(app.tool)) {
        const options = TRAYS[app.tool].map((option, i) => {
            const label = option.label ? t(option.label) : option.value;
            const picture = option.free ? t("freeText") : option.type === "text" ? option.value
                : option.label ? icon(option.type === "slur" ? option.label : option.type) : signIcon(option.type, option.value);
            return h("button", {
                type: "button", title: label, className: option.type === "text" ? `chip ${option.free ? "" : "word"}` : "sign-button",
                onclick: () => {
                    app.choice[app.tool] = i;
                    showTray();
                },
                aria: { pressed: app.choice[app.tool] === i, label: option.free ? t("freeText") : label },
            }, picture);
        });
        tray.replaceChildren(...options, divider(), ...sizeButtons());
    } else if (app.tool === "pen" || app.tool === "highlight") {
        tray.replaceChildren(...sizeButtons());
    } else if (app.tool === "select") {
        const mark = app.picked && allMarks().find(m => m.id === app.picked);
        if (mark) {
            const share = audienceSelect(mark.audience, audience => {
                commit([{ before: mark, after: { ...mark, audience } }]);
                showTray();
            });
            tray.replaceChildren(button(t("delete"), removePicked), divider(), h("label", { className: "field-inline" }, h("span", {}, t("writeFor")), share));
        } else {
            tray.replaceChildren(hint(t("selectHint")));
        }
    } else if (app.tool === "call") {
        const number = h("input", { type: "number", min: 0, max: 9999, placeholder: t("bar"), aria: { label: t("bar") } });
        const message = h("input", { type: "text", placeholder: t("callMessage"), maxLength: 300, value: app.callMessage, dir: "auto", aria: { label: t("callMessage") } });
        message.oninput = () => {
            app.callMessage = message.value;
        };
        const send = () => number.value !== "" && sendCall(parseInt(number.value, 10));
        number.onkeydown = message.onkeydown = event => event.key === "Enter" && send();
        const audiences = audiencesFor(app.who).filter(a => a !== "me");
        app.callAudience = audiences.includes(app.callAudience) ? app.callAudience : audiences.includes("strings") && app.who.chair === "leader" ? "strings" : audiences[0];
        const to = h("select", { onchange: () => (app.callAudience = to.value) }, ...audiences.map(a => h("option", { value: a, selected: a === app.callAudience }, t(a))));
        tray.replaceChildren(
            ...["startHere", "writeHere", "again"].map(key => button(t(key), () => {
                app.callMessage = app.callMessage === t(key) ? "" : t(key);
                showTray();
            }, { className: "chip", aria: { pressed: app.callMessage === t(key) } })),
            message, h("label", { className: "field-inline" }, h("span", {}, t("callTo")), to), divider(),
            number, button(t("send"), send, { className: "primary" }), hint(t("callHint")));
    } else if (app.tool === "pick") {
        tray.replaceChildren(hint(t("pickHint")), button(t("done"), () => setTool("read"), { className: "primary" }));
    } else if (app.tool === "bars") {
        const modes = { number: "barSetNumber", add: "barAddLine", removeLine: "barRemoveLine", staff: "barAddStaff", removeStaff: "barRemoveStaff" };
        tray.replaceChildren(
            ...Object.entries(modes).map(([mode, label]) => button(t(label), () => {
                app.barTool = mode;
                showTray();
            }, { className: "chip", aria: { pressed: app.barTool === mode } })),
            divider(), button(t("barDetect"), () => confirm(t("barDetectConfirm")) && findBars(false)),
            button(t("done"), () => setTool("read"), { className: "primary" }), hint(t(`barHint_${app.barTool}`)));
    } else {
        tray.replaceChildren();
    }
}

function removePicked() {
    const mark = app.picked && editable(app.picked);
    if (mark) {
        app.picked = undefined;
        commit([{ before: mark }]);
        showTray();
    }
}

function audienceSelect(value, onchange) {
    const options = audiencesFor(app.who);
    const select = h("select", {}, ...[...new Set([...options, value])].map(a => h("option", { value: a, selected: a === value }, t(a))));
    select.onchange = () => onchange(select.value);
    return select;
}

function showAudience() {
    const options = audiencesFor(app.who);
    if (!options.includes(app.audience)) {
        app.audience = "me";
    }
    $("audience").replaceChildren(...options.map(a => h("option", { value: a, selected: a === app.audience }, t(a))));
    $("audienceField").hidden = $("shareMine").hidden = options.length === 1;
    document.body.classList.toggle("sharing", app.audience !== "me");
}

/** Bow a whole piece privately, then give it to the section in one go. */
function shareMine() {
    const mine = app.mine.filter(m => m.partId === app.partId);
    if (mine.length === 0) {
        toast(t("shareNothing"));
        return;
    }
    const audience = app.audience !== "me" ? app.audience : app.who.chair === "conductor" ? "all" : app.who.section === "violin1" ? "strings" : app.who.section;
    if (canShare(app.who, audience) && confirm(t("shareMineConfirm", { n: mine.length, audience: t(audience) }))) {
        commit(mine.map(before => ({ before, after: { ...before, audience } })));
        toast(t("shared", { n: mine.length, audience: t(audience) }));
    }
}

// ---- bar numbers ----

async function findBars(auto) {
    const { pieceId, partId } = app;
    toast(t("findingBars"));
    const { generation } = viewer;
    const bars = await viewer.detectBars().catch(e => {
        if (generation === viewer.generation) { // otherwise another part was opened meanwhile, which ends the search
            toast(t("pdfFailed", { message: e.message }));
        }
        return undefined;
    });
    if (bars) {
        app.room.send({ type: "bars", pieceId, partId, auto, bars });
        const count = listBars(bars).length;
        toast(count > 0 ? t("barsFound", { n: count }) : t("barsNone"));
    }
}

function editBars(page, [x, y], [x2, y2]) {
    const part = currentPart();
    const bars = structuredClone(part.bars ?? { systems: [] });
    const at = barAt(barsOf(part), page.index, x, y, 50);
    const system = at && bars.systems[at.system];
    const moveNumbers = (from, by) => { // set numbers stay with their bars when a barline comes or goes
        system.nums = Object.fromEntries(Object.entries(system.nums).map(([i, n]) => [Number(i) >= from ? Number(i) + by : Number(i), n]));
        system.rests = (system.rests ?? []).map(i => i >= from ? i + by : i);
    };
    if (app.barTool === "staff") {
        const [left, right, top, bot] = [Math.min(x, x2), Math.max(x, x2), Math.min(y, y2), Math.max(y, y2)];
        if (right - left < 40 || bot - top < 10) {
            return;
        }
        bars.systems.push({ page: page.index, staves: [{ top, bot }], xs: [left, right], nums: {} });
        bars.systems.sort((a, b) => a.page - b.page || a.staves[0].top - b.staves[0].top);
    } else if (!system) {
        return;
    } else if (app.barTool === "number") {
        const answer = prompt(t("barPrompt"), at.n);
        const n = parseInt(answer, 10);
        if (answer === null || !(n >= 0 && n <= 9999)) {
            return;
        }
        system.nums[at.index] = n;
    } else if (app.barTool === "add") {
        if (x <= system.xs[0] || x >= system.xs.at(-1)) {
            return;
        }
        system.xs.splice(at.index + 1, 0, x);
        moveNumbers(at.index + 1, 1);
    } else if (app.barTool === "removeLine") {
        const inner = system.xs.slice(1, -1);
        const nearest = inner.reduce((best, v, i) => Math.abs(v - x) < Math.abs(inner[best] - x) ? i : best, 0) + 1;
        if (inner.length === 0 || Math.abs(system.xs[nearest] - x) > 18) {
            return;
        }
        system.xs.splice(nearest, 1);
        delete system.nums[nearest];
        system.rests = (system.rests ?? []).filter(i => i !== nearest); // the joined bar is an ordinary one
        moveNumbers(nearest + 1, -1);
    } else if (app.barTool === "removeStaff") {
        bars.systems.splice(at.system, 1);
    }
    app.room.send({ type: "bars", pieceId: app.pieceId, partId: app.partId, bars });
}

function goToBar(n, smooth = true) {
    const found = findBar(barsOf(currentPart()), n);
    if (!found) {
        return undefined;
    }
    viewer.show(found.bar.page, found.bar.top, smooth && !matchMedia("(prefers-reduced-motion: reduce)").matches);
    return found;
}

// ---- called bars ----

function sendCall(bar) {
    app.room.send({ type: "call", call: { id: newId(), kind: "bar", pieceId: app.pieceId, bar, toBar: null, message: app.callMessage.trim(), audience: app.callAudience } });
}

/** What a call says: its large headline and the line under it. */
function callText(call) {
    const title = call.title ?? app.room.state.pieces.find(p => p.id === call.pieceId)?.title ?? "";
    switch (call.kind) {
        case "start": return { headline: `▶ ${t("startFrom", { n: call.bar })}`, line: call.message || t("playFromHere") };
        case "stop": return { headline: `■ ${t("stop")}`, line: call.message };
        case "resume": return { headline: `▶ ${call.bar === null ? t("resume") : t("resumeFrom", { n: call.bar })}`, line: call.message };
        case "passage": return { headline: t("passageBars", { from: call.bar, to: call.toBar }), line: call.message || t("rehearseThis") };
        case "note": return { headline: call.message, line: "" };
        case "piece": return { headline: title, line: t("openThis") };
        default: return { headline: `${t("bar")} ${call.bar}`, line: call.message };
    }
}

function showCall() {
    const call = app.room?.state.call;
    const card = $("callCard");
    const mine = call?.by.id === app.who?.id;
    if (!call || !(mine || isAddressed(app.who, call.audience)) || Date.now() - call.at > 6 * 3600 * 1000) {
        card.hidden = true;
        return;
    }
    const kind = call.kind ?? "bar";
    const bar = call.bar ?? undefined;
    const piece = pieces().find(p => p.id === call.pieceId);
    if (app.seenCall !== call.id) {
        if (app.drawing) { // don't pull the page away under the pencil; endGesture comes back here
            return;
        }
        app.seenCall = call.id;
        app.callOpen = true;
        if (kind !== "note" && kind !== "stop") { // these two leave the page where it is
            if (piece && piece.id !== app.pieceId) {
                app.jumpTo = bar;
                openPiece(piece.id);
            } else if (viewer.pages.length === 0) { // still loading: openPiece goes there
                app.jumpTo = bar;
            } else if (!mine && bar !== undefined) {
                goToBar(bar);
            }
        }
        redraw();
    }
    const { headline, line } = callText(call);
    card.hidden = false;
    card.className = `kind-${kind}`;
    card.classList.toggle("small", !app.callOpen);
    if (!app.callOpen) {
        card.replaceChildren(button(headline, () => {
            app.callOpen = true;
            if (bar !== undefined && call.pieceId === app.pieceId) {
                goToBar(bar);
            }
            showCall();
        }));
        return;
    }
    const collapse = () => {
        app.callOpen = false;
        showCall();
    };
    const ready = () => {
        app.room.send({ type: "ack", callId: call.id, id: app.who.id });
        collapse();
    };
    const listeners = app.people.filter(p => p.id !== call.by.id && isAddressed(p, call.audience));
    const found = bar === undefined ? undefined : findBar(barsOf(currentPart()), bar);
    const where = mine || bar === undefined || !currentPart()?.bars ? undefined : !found ? t("barNotInPart") : found.inside ? t("insideRest", { n: found.bar.n }) : undefined;
    const actions = mine
        ? [button(t("clearCall"), () => app.room.send({ type: "call.clear" }), { className: "primary" })]
        : [button(t(kind === "stop" || kind === "note" ? "ok" : "gotIt"), ready, { className: "primary" }), ["bar", "note", "passage"].includes(kind) ? button(t("writeNote"), () => {
            ready();
            app.audience = "me";
            showAudience();
            setTool("pen");
        }) : null].filter(Boolean);
    card.replaceChildren(
        h("div", { className: "number", dir: "auto" }, headline),
        h("div", { className: "about" },
            h("div", { className: "who" }, STANDALONE ? "" : mine ? `${t("callTo")}: ${t(call.audience)}` : `${call.by.name} · ${roleText(call.by)}`),
            line ? h("div", { className: "message", dir: "auto" }, line) : null,
            where ? h("div", { className: "where" }, where) : null,
            mine && !STANDALONE ? h("div", { className: "where" }, t("readyCount", { n: listeners.filter(p => call.acks.includes(p.id)).length, total: listeners.length })) : null),
        h("div", { className: "row" }, ...actions));
}

// ---- maestro control center ----

/** Sends an instruction from the control center to the chosen audience. */
function instruct(kind, { pieceId = app.pieceId, bar = null, toBar = null, message = "" } = {}) {
    if (!pieceId) {
        toast(t("needPiece"));
        return;
    }
    if (app.tool === "pick") {
        setTool("read");
    }
    app.room.send({ type: "call", call: { id: newId(), kind, pieceId, bar, toBar, message, audience: app.control.audience } });
}

const barValue = text => /^\d{1,4}$/.test(String(text).trim()) ? parseInt(text, 10) : null;

function instructAtBar(kind) {
    const bar = barValue(app.control.from);
    const toBar = barValue(app.control.to);
    if (bar === null || (kind === "passage" && toBar === null)) {
        toast(t("needBar"));
        $(bar === null ? "controlFrom" : "controlTo").focus();
    } else if (kind === "passage" && toBar < bar) {
        toast(t("needTo"));
        $("controlTo").focus();
    } else {
        goToBar(bar);
        instruct(kind, { bar, toBar: kind === "passage" ? toBar : null });
    }
}

function setBars(from, to) {
    Object.assign(app.control, { from, to });
    if ($("controlFrom")) {
        $("controlFrom").value = from;
        $("controlTo").value = to;
    }
    showControlStatus();
}

/** Picking on the score: the first tap is the start, the second the end. */
function pickBar(n) {
    const from = barValue(app.control.from);
    if (app.pickedFirst && n >= from) {
        app.pickedFirst = false;
        setBars(String(from), String(n));
        setTool("read");
    } else {
        app.pickedFirst = true;
        setBars(String(n), "");
    }
}

/** Builds the panel. Only on joining and for a new language, so nothing the maestro is typing gets lost. */
function showControl() {
    const isConductor = app.who?.chair === "conductor";
    if (!isConductor) { // everyone else reads the maestro's instructions here, and learns how to get the controls
        $("tab-control").replaceChildren(
            h("h2", {}, t("instructions")),
            h("ul", { id: "controlLog" }),
            h("div", { className: "control-group" }, h("p", { className: "hint" }, t("controlLocked")),
                button(t("sitAsConductor"), () => openSeatDialog("conductor"), { className: "primary" })));
        showControlStatus();
        return;
    }
    const { control } = app;
    const group = (title, ...children) => h("div", { className: "control-group" }, h("h3", {}, title), ...children);
    const live = element => {
        element.classList.add("live"); // only useful with others in the room
        return element;
    };
    const audience = h("select", { id: "controlAudience", aria: { label: t("sendTo") } },
        ...audiencesFor(app.who).filter(a => a !== "me").map(a => h("option", { value: a, selected: a === control.audience }, t(a))));
    audience.onchange = () => {
        control.audience = audience.value;
        showControlStatus();
    };
    const field = (id, key, label) => {
        const input = h("input", { id, type: "number", inputMode: "numeric", min: 0, max: 9999, value: control[key], aria: { label: t(label) } });
        input.oninput = () => {
            control[key] = input.value;
            showControlStatus();
        };
        return h("label", {}, h("span", {}, t(label)), input);
    };
    const step = by => () => setBars(String(Math.min(9999, Math.max(0, (barValue(control.from) ?? (by > 0 ? 0 : 2)) + by))), control.to);
    const message = h("textarea", { id: "controlMessage", rows: 2, maxLength: 300, dir: "auto", value: control.message, placeholder: t("callMessage").replace(/\s*\(.*\)/, ""), aria: { label: t("message") } });
    message.oninput = () => (control.message = message.value);
    const sendMessage = () => {
        if (!message.value.trim()) {
            toast(t("needMessage"));
            message.focus();
            return;
        }
        instruct("note", { message: message.value.trim() });
        message.value = control.message = "";
    };
    message.onkeydown = event => {
        if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
            event.preventDefault();
            sendMessage();
        }
    };
    $("tab-control").replaceChildren(
        h("h2", {}, t("controlTitle")),
        live(h("label", { className: "control-to" }, h("span", {}, t("sendTo")), audience)),
        h("div", { className: "control-main live" },
            button(`■ ${t("stop")}`, () => instruct("stop"), { className: "stop" }),
            button("", () => instruct("resume", { bar: barValue(control.from) }), { className: "go", id: "controlResume" })),
        group(t("barAndPassage"),
            h("div", { className: "control-bars" }, iconButton("zoomOut", t("oneLess"), step(-1)), field("controlFrom", "from", "fromBar"), iconButton("zoomIn", t("oneMore"), step(1)), field("controlTo", "to", "toBar")),
            button(t("pickOnScore"), () => {
                app.pickedFirst = false;
                setTool(app.tool === "pick" ? "read" : "pick");
                app.panelReturns = app.tool === "pick" && matchMedia("(max-width: 900px)").matches; // there the panel lies over the score
                if (app.panelReturns) {
                    document.body.classList.add("panel-closed");
                }
                showControlStatus();
            }, { id: "controlPick" }),
            button(`▶ ${t("startPlaying")}`, () => instructAtBar("start"), { className: "primary" }),
            h("div", { className: "control-pair" }, button(t("showBar"), () => instructAtBar("bar")), button(t("rehearsePassage"), () => instructAtBar("passage"))),
            h("div", { id: "controlPassage" })),
        group(t("currentPiece"), h("p", { className: "hint live" }, t("currentPieceHint")), h("div", { id: "controlPieces" })),
        live(group(t("message"),
            h("div", { className: "row" }, ...["quickQuieter", "quickLouder", "quickTogether", "quickTuning", "quickWatch"].map(key => button(t(key), () => instruct("note", { message: t(key) }), { className: "chip" }))),
            message, button(t("sendMessage"), sendMessage, { className: "primary" }))),
        live(group(t("instructions"), h("ul", { id: "controlLog" }))));
    showControlStatus();
}

function logRows(entries) {
    return entries.map(call => {
        const { headline, line } = callText(call);
        const time = new Date(call.at).toLocaleTimeString(isArabic() ? "ar-IQ" : "en-GB", { hour: "2-digit", minute: "2-digit" });
        return h("li", { className: "instruction" }, h("strong", { dir: "auto" }, headline), h("span", {}, [time, t(call.audience), call.kind === "bar" && line ? line : ""].filter(Boolean).join(" · ")));
    });
}

/** The parts of the panel that follow what happens in the room. */
function showControlStatus() {
    if (!$("controlLog") || !app.room) {
        return;
    }
    const { state } = app.room;
    const log = (state.log ?? []).filter(call => app.who.chair === "conductor" || isAddressed(app.who, call.audience));
    $("controlLog").replaceChildren(...(log.length > 0 ? logRows(log.slice(0, 12)) : [h("li", { className: "hint" }, t("noInstructions"))]));
    if (!$("controlPieces")) { // not the maestro, or the controls are not built yet
        return;
    }
    const from = barValue(app.control.from);
    $("controlResume").textContent = `▶ ${from === null ? t("resume") : t("resumeFrom", { n: from })}`;
    $("controlPick").setAttribute("aria-pressed", app.tool === "pick");
    $("controlPieces").replaceChildren(...pieces().filter(p => partsOf(p).length > 0).map(piece =>
        button(piece.title, () => instruct("piece", { pieceId: piece.id }), { dir: "auto", aria: { pressed: piece.id === (state.currentPieceId ?? app.pieceId) } })));
    const { passage } = state;
    $("controlPassage").replaceChildren(...(passage ? [h("span", {}, `${t("passageBars", { from: passage.bar, to: passage.toBar })}${STANDALONE ? "" : ` · ${t(passage.audience)}`}`),
        button(t("endPassage"), () => app.room.send({ type: "passage.clear" }))] : []));
}

// ---- programme ----

async function openPiece(pieceId, partId, atEnd = false) {
    const piece = pieces().find(p => p.id === pieceId);
    const part = partsOf(piece).find(p => p.id === partId) ?? partForMe(piece);
    app.pieceId = piece?.id;
    app.partId = part?.id;
    app.picked = undefined;
    store.set(`last:${app.room.name}`, app.pieceId);
    showAll();
    const file = part?.fileId;
    if (app.openedFile === file && file) {
        redraw();
        jumpToCalled();
        return;
    }
    app.openedFile = file;
    if (!file) {
        viewer.clear();
        return;
    }
    if (!partId && part.kind !== app.who.section && app.who.chair !== "conductor") {
        toast(t("noPart", { section: t(app.who.section), shown: t(part.kind) }));
    }
    try {
        if (!await viewer.open(await app.room.fileUrl(file))) {
            return;
        }
    } catch (e) {
        if (app.openedFile === file) {
            app.openedFile = undefined;
            toast(t("pdfFailed", { message: e.message }));
        }
        return;
    }
    showDetail();
    if (atEnd) {
        $("scroller").scrollTop = $("scroller").scrollHeight;
    }
    if (!currentPart()?.bars) {
        await findBars(true);
    }
    jumpToCalled();
}

/** Goes to a bar that was called while its piece was still opening. */
function jumpToCalled() {
    if (app.jumpTo !== undefined && viewer.pages.length > 0) {
        goToBar(app.jumpTo, false);
        app.jumpTo = undefined;
        showCall();
    }
}

function stepPiece(direction, atEnd = false) {
    const playable = pieces().filter(p => partsOf(p).length > 0);
    const next = playable[playable.findIndex(p => p.id === app.pieceId) + direction];
    if (next) {
        openPiece(next.id, undefined, atEnd);
    }
}

function turnPage(direction) {
    if (!viewer.turn(direction)) {
        stepPiece(direction, direction < 0); // at the end of a piece: on to the next one of the programme
    }
}

function tapToTurn(event) {
    const box = $("scroller").getBoundingClientRect();
    const part = (event.clientX - box.left) / box.width;
    if (part > 0.75) {
        turnPage(1);
    } else if (part < 0.25) {
        turnPage(-1);
    }
}

function movePiece(id, to) {
    const ids = pieces().map(p => p.id);
    const from = ids.indexOf(id);
    if (to >= 0 && to < ids.length && to !== from) {
        ids.splice(to, 0, ...ids.splice(from, 1));
        app.room.send({ type: "order", ids });
    }
}

function removePiece(piece) {
    app.room.send({ type: "piece.update", pieceId: piece.id, patch: { removed: true } });
    toast(t("removed", { name: piece.title }), { label: t("undo"), run: () => app.room.send({ type: "piece.update", pieceId: piece.id, patch: { removed: false } }) });
}

function showProgramme() {
    const all = pieces();
    let number = 0;
    const items = all.map((piece, index) => {
        const isBreak = piece.kind === "break";
        const details = [piece.composer, piece.minutes ? t("minutesShort", { n: piece.minutes }) : ""].filter(Boolean).join(" · ");
        const label = isBreak ? "☕" : String(++number);
        const grip = h("button", { type: "button", className: "grip", title: t("dragToOrder"), aria: { label: `${t("dragToOrder")}: ${piece.title}` } }, label);
        grip.onkeydown = event => {
            const by = { ArrowUp: -1, ArrowDown: 1 }[event.key];
            if (by) {
                event.preventDefault();
                event.stopPropagation();
                movePiece(piece.id, index + by);
                document.querySelector(`.item[data-id="${piece.id}"] .grip`)?.focus();
            }
        };
        grip.onpointerdown = event => dragPiece(event, grip, piece.id);
        const open = h("button", { type: "button", className: "open", dir: "auto", onclick: () => {
            if (isBreak) {
                editPiece(piece);
            } else {
                openPiece(piece.id);
                document.body.classList.toggle("panel-closed", matchMedia("(max-width: 900px)").matches); // there the panel lies over the music
            }
        } },
            h("strong", {}, piece.title), h("span", {}, details));
        const item = h("li", { className: `item ${isBreak ? "break" : ""} ${piece.id === app.pieceId ? "current" : ""}`, dataset: { id: piece.id } }, grip, open,
            h("div", { className: "actions" }, iconButton("edit", `${t("edit")}: ${piece.title}`, () => editPiece(piece)), iconButton("close", `${t("remove")}: ${piece.title}`, () => removePiece(piece))));
        return item;
    });
    $("programmeList").replaceChildren(...items);
    const total = all.reduce((sum, p) => sum + (p.minutes || 0), 0);
    $("programmeTotal").textContent = total ? t("totalTime", { n: total }) : "";
}

function dragPiece(event, grip, id) {
    event.preventDefault();
    const list = $("programmeList");
    const item = grip.closest(".item");
    app.reordering = true; // the list isn't rebuilt under the finger
    grip.setPointerCapture(event.pointerId);
    item.classList.add("dragging");
    grip.onpointermove = move => {
        const others = [...list.children].filter(e => e !== item);
        const before = others.find(e => {
            const box = e.getBoundingClientRect();
            return move.clientY < box.top + box.height / 2;
        });
        if (before !== item.nextElementSibling) {
            list.insertBefore(item, before ?? null);
            grip.setPointerCapture(event.pointerId); // moving the element drops the capture
        }
    };
    const finish = () => {
        grip.onpointermove = null;
        window.removeEventListener("pointerup", finish);
        window.removeEventListener("pointercancel", finish);
        app.reordering = false;
        movePiece(id, [...list.children].indexOf(item));
        showProgramme();
    };
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
}

/** Guesses from a file name like "Beethoven 5 - Violin II.pdf" which section it is for. */
function guessKind(fileName) {
    const name = fileName.toLowerCase().replace(/[_\-.]+/g, " ");
    const second = /\b(2|ii|2nd|second)\b|ثان/.test(name);
    const patterns = [
        ["viola", /\bviolas?\b|\bvla\b|فيولا/], ["cello", /cello|\bvcl?\b|تشيلو|شيلو/], ["bass", /double ?bass|contrabass|kontrabass|\bcb\b|كونترباص|كونترباس/],
        [second ? "violin2" : "violin1", /violin|\bvl?n\b|كمان/], ["bassoon", /bassoon|fagott|فاغوت/], ["trombone", /trombone|ترومبون/],
        ["score", /full score|\bscore\b|conductor|partitura|سكور/],
        ...SECTIONS.filter(s => !STRINGS.includes(s)).map(s => [s, new RegExp(`\\b${s}|${{ oud: "عود", qanun: "قانون", nay: "ناي", choir: "كورال", piano: "بيانو", flute: "فلوت" }[s] ?? s}`)]),
    ];
    return patterns.find(([, pattern]) => pattern.test(name))?.[0];
}

let editing; // {piece?, parts: [{id?, kind, name, file?}]}

function editPiece(piece, kind = piece?.kind ?? "piece", files = []) {
    editing = { piece, kind, parts: partsOf(piece).map(p => ({ id: p.id, kind: p.kind, was: p.kind, name: p.fileName })) };
    const form = $("pieceForm");
    form.reset();
    form.title.value = piece?.title ?? (kind === "break" ? t("interval") : "");
    form.composer.value = piece?.composer ?? "";
    form.minutes.value = piece?.minutes ?? (kind === "break" ? 20 : 0);
    form.composer.parentElement.hidden = $("partsField").hidden = kind === "break";
    $("pieceHeading").textContent = piece ? t("edit") : t(kind === "break" ? "addBreak" : "addPiece");
    $("pieceError").textContent = "";
    addFiles(files);
    $("pieceDialog").showModal();
}

function addFiles(files) {
    for (const file of files) {
        if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") {
            $("pieceError").textContent = t("onlyPdf");
            continue;
        }
        const isFirst = editing.parts.length === 0;
        editing.parts.push({ kind: guessKind(file.name) ?? (isFirst ? "score" : app.who.chair === "conductor" ? "violin1" : app.who.section), name: file.name, file });
        if (!$("pieceForm").title.value) {
            $("pieceForm").title.value = file.name.replace(/\.pdf$/i, "").replace(/_+/g, " ");
        }
    }
    showPartRows();
}

function showPartRows() {
    $("partRows").replaceChildren(...editing.parts.filter(p => !p.removed).map(part => {
        const select = h("select", { aria: { label: `${t("partFor")} ${part.name}` } }, ...PART_KINDS.map(k => h("option", { value: k, selected: k === part.kind }, t(k))));
        select.onchange = () => (part.kind = select.value);
        const remove = iconButton("close", `${t("remove")}: ${part.name}`, () => {
            if (part.file) {
                editing.parts = editing.parts.filter(p => p !== part);
            }
            part.removed = true;
            showPartRows();
        });
        remove.classList.add("icon");
        return h("li", {}, h("span", { className: "file", title: part.name, dir: "auto" }, part.name), select, remove);
    }));
}

async function savePiece() {
    const form = $("pieceForm");
    const { piece, kind, parts } = editing;
    const values = { title: form.title.value.trim(), composer: form.composer.value.trim(), minutes: Number(form.minutes.value) || 0 };
    if (kind === "piece" && !parts.some(p => !p.removed)) {
        $("pieceError").textContent = t("needPdf");
        return;
    }
    $("pieceError").textContent = "";
    $("pieceSave").disabled = true;
    $("pieceSave").textContent = t("uploading");
    try {
        for (const part of parts.filter(p => p.file)) {
            part.fileId = await app.room.upload(part.file);
        }
    } catch (e) {
        $("pieceError").textContent = e.message;
        return;
    } finally {
        $("pieceSave").disabled = false;
        $("pieceSave").textContent = t("save");
    }
    const added = parts.filter(p => p.file).map(p => ({ id: newId(), kind: p.kind, fileId: p.fileId, fileName: p.name, bars: null }));
    const pieceId = piece?.id ?? newId();
    if (piece) {
        app.room.send({ type: "piece.update", pieceId, patch: values });
        for (const part of parts.filter(p => p.id && (p.removed || p.kind !== p.was))) {
            app.room.send({ type: "part.update", pieceId, partId: part.id, patch: { kind: part.kind, removed: !!part.removed } });
        }
        added.forEach(part => app.room.send({ type: "part.add", pieceId, part }));
    } else {
        app.room.send({ type: "piece.add", piece: { id: pieceId, kind, ...values, parts: added } });
    }
    $("pieceDialog").close();
    if (kind === "piece" && (!piece || pieceId === app.pieceId)) {
        openPiece(pieceId, piece && currentPart() ? app.partId : undefined);
    }
}

async function addSample() {
    const blob = await (await fetch("/pdf/1.pdf")).blob();
    editPiece(undefined, "piece", [new File([blob], "Ode to Joy.pdf", { type: "application/pdf" })]);
    $("pieceForm").composer.value = "Beethoven";
    $("pieceForm").minutes.value = 2;
}

// ---- what is on the screen ----

function describe(mark) {
    switch (mark.type) {
        case "pen": return { picture: icon("pen"), text: t("handwriting") };
        case "highlight": return { picture: icon("highlight"), text: t("highlighting") };
        case "text": return { picture: icon("words"), text: mark.value };
        case "slur": return { picture: icon("slurAbove"), text: t("slur") };
        case "cresc": case "dim": return { picture: icon(mark.type), text: t(mark.type) };
        default: return { picture: signIcon(mark.type, mark.value), text: "" };
    }
}

function showNotes() {
    if (app.tab !== "notes" || !app.room) {
        return;
    }
    const received = app.who.chair === "conductor" ? [] : (app.room.state.log ?? []).filter(call => isAddressed(app.who, call.audience)).slice(0, 5);
    $("instructions").replaceChildren(...(received.length > 0 ? [h("strong", {}, t("instructions")), h("ul", {}, ...logRows(received))] : []));
    const part = currentPart();
    const { shown, unplaced } = part ? marksOn(part) : { shown: [], unplaced: [] };
    const missing = new Set(unplaced.map(m => m.id));
    const rows = [...shown.filter(m => !m.carried), ...allMarks().filter(m => m.partId !== app.partId && (missing.has(m.id) || shown.some(s => s.id === m.id)))].map(mark => {
        const source = currentPiece().parts.find(p => p.id === mark.partId);
        return { mark, source, bar: barAt(barsOf(source), mark.page, ...mark.pts[0])?.n };
    }).sort((a, b) => (a.bar ?? 1e6) - (b.bar ?? 1e6) || a.mark.at - b.mark.at);
    $("notesList").replaceChildren(...rows.slice(0, 400).map(({ mark, source, bar }) => {
        const { picture, text } = describe(mark);
        const what = h("span", { className: "what" }, picture);
        what.style.color = mark.color;
        const from = mark.audience === "me" ? t("me") : STANDALONE ? t(mark.audience) : `${mark.by.name} → ${t(mark.audience)}`;
        return h("li", {}, h("button", {
            type: "button", className: "note",
            onclick: () => bar !== undefined && goToBar(bar) || (mark.partId === app.partId && viewer.show(mark.page, mark.pts[0][1])),
        }, what, h("div", {}, h("strong", { dir: "auto" }, [bar === undefined ? "" : `${t("bar")} ${bar}`, text].filter(Boolean).join(" · ")),
            h("span", {}, from + (source.id === app.partId ? "" : ` · ${t(source.kind)}`)), missing.has(mark.id) ? h("span", {}, t("notesPlaced")) : null)));
    }));
    if (rows.length === 0) {
        $("notesList").replaceChildren(h("li", { className: "hint" }, t("noNotes")));
    }
}

function showPlayers() {
    const order = who => who.chair === "conductor" ? -1 : SECTIONS.indexOf(who.section) * 2 + (who.chair === "leader" ? 0 : 1);
    const call = app.room?.state.call;
    $("playersCount").textContent = t("onlineNow", { n: app.people.length });
    $("playersList").replaceChildren(...[...app.people].sort((a, b) => order(a) - order(b)).map(p =>
        h("li", { className: "person" }, h("strong", { dir: "auto" }, p.name), h("span", {}, roleText(p)), call?.acks.includes(p.id) ? h("span", { className: "ready" }, `✓ ${t("gotIt")}`) : null)));
    $("addresses").replaceChildren(...(app.addresses?.length ? [h("strong", {}, t("openOnTablets")), h("span", { className: "hint" }, t("sameNetwork")),
        ...app.addresses.map(address => {
            const url = `${address}/orchestra.html?room=${app.room?.name ?? "main"}`;
            return button(url, () => navigator.clipboard?.writeText(url).then(() => toast(t("copied"))));
        })] : []));
}

function showDetail() {
    const part = currentPart();
    const page = viewer.position()?.page.index;
    $("nowDetail").textContent = part ? `${t(part.kind)}${page === undefined ? "" : ` · ${page + 1}/${viewer.pages.length}`}` : "";
}

function showAll() {
    const piece = currentPiece();
    const parts = partsOf(piece);
    const playable = pieces().filter(p => partsOf(p).length > 0);
    const index = playable.indexOf(piece);
    $("nowTitle").textContent = piece?.title ?? t("appTitle");
    showDetail();
    $("previousPiece").disabled = index <= 0;
    $("nextPiece").disabled = index < 0 || index >= playable.length - 1;
    $("partSelect").replaceChildren(...parts.map(p => h("option", { value: p.id, selected: p.id === app.partId }, t(p.kind))));
    $("partSelect").disabled = parts.length === 0;
    for (const id of ["zoomIn", "zoomOut", "fitWidth", "fitPage", "barsButton", "exportButton", "stageButton", "goBar"]) {
        $(id).disabled = !currentPart();
    }
    $("dock").hidden = !currentPart();
    document.body.classList.toggle("one-part", parts.length < 2);
    $("callButton").hidden = !currentPart() || !app.who || audiencesFor(app.who).length === 1;
    const empty = pieces().every(p => p.kind === "break") && app.room;
    $("empty").hidden = !empty;
    if (empty) {
        $("empty").replaceChildren(h("h2", {}, t("emptyTitle")), h("p", {}, t(STANDALONE ? "emptyAlone" : "emptyText")),
            h("div", { className: "row" }, button(t("addPiece"), () => editPiece(), { className: "primary" }), STANDALONE ? "" : button(t("trySample"), addSample)));
    }
    if (!app.reordering) {
        showProgramme();
    }
    showNotes();
    showPlayers();
    showUndo();
    showControlStatus();
}

function showTab(tab) {
    app.tab = tab;
    document.querySelectorAll("[data-tab]").forEach(e => e.setAttribute("aria-selected", e.dataset.tab === tab));
    for (const name of ["control", "programme", "notes", "players"]) {
        $(`tab-${name}`).hidden = name !== tab;
    }
    showNotes();
}

function showSeat() {
    $("seatText").textContent = app.who ? `${app.who.name} · ${roleText(app.who)}` : t("joinTitle");
}

function useLanguage(code) {
    setLanguage(code);
    store.set("language", code);
    document.title = `${t("appTitle")} · Music Score Studio`;
    translatePage();
    $("languageButton").textContent = isArabic() ? "English" : "العربية";
    if (app.room) {
        showSeat();
        showAudience();
        showTools();
        showTray();
        showControl();
        showAll();
        showCall();
    }
}

// ---- joining ----

function openSeatDialog(chair) {
    const form = $("seatForm");
    const who = app.who ?? store.get("who") ?? { name: "", chair: "player", section: "violin1" };
    form.section.replaceChildren(...SECTIONS.map(s => h("option", { value: s, selected: s === who.section }, t(s))));
    form.name.value = who.name;
    form.chair.value = chair ?? who.chair;
    form.room.value = app.room?.name ?? cleanRoom(new URLSearchParams(location.search).get("room") ?? store.get("room"));
    $("sectionField").hidden = form.chair.value === "conductor";
    form.querySelector(".cancel").hidden = !app.room;
    $("seatDialog").showModal();
}

function takeSeat() {
    const form = $("seatForm");
    const chair = form.chair.value;
    const room = cleanRoom(form.room.value);
    // one identity per seat on this device, so the same seat finds its private marks again
    const seats = store.get("seats") ?? {};
    const seat = `${room}|${chair}|${chair === "conductor" ? "" : form.section.value}`;
    seats[seat] ??= newId();
    store.set("seats", seats);
    join(room, checkWho({ id: seats[seat], name: form.name.value, chair, section: form.section.value }));
    if (chair === "conductor") {
        document.body.classList.remove("panel-closed"); // narrow screens start with it closed, and the controls are in it
    }
}

function join(roomName, who) {
    app.room?.close();
    Object.assign(app, { who, people: [], pieceId: undefined, partId: undefined, openedFile: undefined, past: [], future: [], seenCall: undefined });
    viewer.clear();
    store.set("who", who);
    store.set("room", roomName);
    sessionStorage.setItem("orchestra:seat", JSON.stringify({ roomName, who })); // a reload keeps the seat; another tab may take another one
    if (!STANDALONE) {
        history.replaceState(null, "", `?room=${roomName}`);
    }
    app.mine = store.get(`marks:${roomName}:${who.id}`) ?? [];
    let first = true;
    app.room = new (STANDALONE ? LocalRoom : Room)(roomName, who, {
        onChange: op => {
            if (first) {
                first = false;
                const last = store.get(`last:${roomName}`);
                const start = pieces().find(p => p.id === app.room.state.currentPieceId) ?? pieces().find(p => p.id === last) ?? pieces().find(p => partsOf(p).length > 0);
                if (start) {
                    openPiece(start.id);
                }
            } else if (app.pieceId && !currentPiece()) { // someone removed the open piece
                openPiece(pieces().find(p => partsOf(p).length > 0)?.id);
            } else if (currentPiece() && currentPart()?.fileId !== app.openedFile) {
                openPiece(app.pieceId);
            }
            showAll();
            if (app.drawing) {
                app.redrawLater = true; // not under the pencil: endGesture does it
            } else if (!op || /mark|bars|call|part|passage/.test(op.type)) {
                redraw();
            }
            showCall();
        },
        onPeople: people => {
            app.people = people;
            showPlayers();
            showCall();
        },
        onStatus: online => {
            document.body.classList.toggle("online", online);
            if (!online) {
                app.wasOffline = true;
                toast(t("offline"));
            } else if (app.wasOffline) {
                app.wasOffline = false;
                toast(t("backOnline"));
            }
        },
        onRefused: message => toast(message),
    });
    app.room.connect();
    showSeat();
    showAudience();
    setTool("read");
    app.control = { audience: "all", from: "", to: "", message: "" };
    showControl();
    showTab(who.chair === "conductor" && !STANDALONE ? "control" : app.tab);
    showAll();
}

// ---- stage mode and export ----

let wakeLock;
async function setStage(on) {
    document.body.classList.toggle("stage", on);
    if (on) {
        setTool("read");
        await document.documentElement.requestFullscreen?.().catch(() => undefined);
        wakeLock = await navigator.wakeLock?.request("screen").catch(() => undefined); // only with https or on localhost
    } else {
        wakeLock?.release();
        if (document.fullscreenElement) {
            document.exitFullscreen();
        }
    }
    viewer.layout();
}

async function exportPdf() {
    const piece = currentPiece();
    const part = currentPart();
    toast(t("exporting"));
    $("exportButton").disabled = true;
    const tool = app.tool;
    if (["bars", "call", "pick"].includes(tool)) {
        setTool("read");
    }
    try {
        const { jsPDF } = await import("../../node_modules/jspdf/dist/jspdf.es.min");
        let pdf;
        for (const page of viewer.pages) {
            const picture = await viewer.picture(page);
            const size = [210, 210 * page.height / 1000];
            const orientation = size[0] > size[1] ? "landscape" : "portrait";
            if (pdf) {
                pdf.addPage(size, orientation);
            } else {
                pdf = new jsPDF({ unit: "mm", format: size, orientation });
            }
            pdf.addImage(picture.toDataURL("image/jpeg", 0.9), "JPEG", 0, 0, ...size);
            picture.width = 0;
        }
        pdf.save(`${piece.title} - ${t(part.kind)}.pdf`);
    } catch (e) {
        toast(t("pdfFailed", { message: e.message }));
    } finally {
        $("exportButton").disabled = false;
    }
}

// ---- start ----

const buttonIcons = {
    panelButton: "panel", previousPiece: "previous", nextPiece: "next", undo: "undo", redo: "redo", zoomIn: "zoomIn", zoomOut: "zoomOut",
    fitWidth: "fitWidth", fitPage: "fitPage", barsButton: "bars", exportButton: "save", stageButton: "stage",
};
Object.entries(buttonIcons).forEach(([id, name]) => $(id).append(icon(name)));
TRAYS.words.unshift({ type: "text", value: "", free: true });

const zoomBy = factor => viewer.setZoom(Math.min(3000, Math.max(240, viewer.pageWidth * factor)));
const actions = {
    panelButton: () => document.body.classList.toggle("panel-closed"),
    previousPiece: () => stepPiece(-1),
    nextPiece: () => stepPiece(1),
    seatButton: () => openSeatDialog(),
    languageButton: () => useLanguage(isArabic() ? "en" : "ar"),
    callButton: () => setTool(app.tool === "call" ? "read" : "call"),
    addPiece: () => editPiece(),
    addBreak: () => editPiece(undefined, "break"),
    zoomIn: () => zoomBy(1.2),
    zoomOut: () => zoomBy(1 / 1.2),
    fitWidth: () => viewer.setZoom("width"),
    fitPage: () => viewer.setZoom("page"),
    barsButton: () => setTool(app.tool === "bars" ? "read" : "bars"),
    exportButton: exportPdf,
    stageButton: () => setStage(true),
    leaveStage: () => setStage(false),
    undo, redo, shareMine,
    chooseFiles: () => $("fileInput").click(),
};
Object.entries(actions).forEach(([id, action]) => ($(id).onclick = () => action()));
document.querySelectorAll("[data-tab]").forEach(e => (e.onclick = () => showTab(e.dataset.tab)));
document.querySelectorAll("dialog .cancel").forEach(e => (e.onclick = () => e.closest("dialog").close()));
$("audience").onchange = () => {
    app.audience = $("audience").value;
    showAudience();
};
$("showShared").onchange = () => {
    app.showShared = $("showShared").checked;
    redraw();
    showNotes();
};
$("partSelect").onchange = () => openPiece(app.pieceId, $("partSelect").value);
$("goForm").onsubmit = event => {
    event.preventDefault();
    const n = parseInt($("goBar").value, 10);
    const found = goToBar(n);
    if (!found) {
        toast(t("barNotHere", { n }));
    } else if (found.inside) {
        toast(t("insideRest", { n: found.bar.n }));
    }
};
$("fileInput").onchange = () => {
    addFiles($("fileInput").files);
    $("fileInput").value = "";
};
$("pieceForm").onsubmit = event => {
    event.preventDefault();
    savePiece();
};
$("seatForm").onchange = () => ($("sectionField").hidden = $("seatForm").chair.value === "conductor");
$("seatForm").onsubmit = takeSeat;
$("seatDialog").addEventListener("cancel", event => !app.room && event.preventDefault());

document.addEventListener("keydown", event => {
    if (event.target.closest("input, select, dialog, textarea") || !app.room) {
        return;
    }
    const command = event.metaKey || event.ctrlKey;
    if (command && event.key.toLowerCase() === "z") {
        event.preventDefault();
        (event.shiftKey ? redo : undo)();
    } else if (command || event.altKey) {
        return;
    } else if (["ArrowRight", "PageDown", "ArrowDown"].includes(event.key) || (event.key === " " && !event.target.closest("button"))) { // Bluetooth page-turn pedals send these
        event.preventDefault();
        turnPage(1);
    } else if (["ArrowLeft", "PageUp", "ArrowUp"].includes(event.key)) {
        event.preventDefault();
        turnPage(-1);
    } else if (event.key === "Delete" || event.key === "Backspace") {
        removePicked();
    } else if (event.key === "Escape") {
        document.body.classList.contains("stage") ? setStage(false) : setTool("read");
    }
});
document.addEventListener("fullscreenchange", () => !document.fullscreenElement && document.body.classList.contains("stage") && setStage(false));
document.addEventListener("dragover", event => event.preventDefault());
document.addEventListener("drop", event => {
    event.preventDefault();
    if (app.room && event.dataTransfer.files.length > 0) {
        if ($("pieceDialog").open) {
            addFiles(event.dataTransfer.files);
        } else {
            editPiece(undefined, "piece", event.dataTransfer.files);
        }
    }
});

if (matchMedia("(max-width: 900px)").matches) {
    document.body.classList.add("panel-closed");
}
useLanguage(store.get("language") ?? (navigator.language.startsWith("ar") ? "ar" : "en"));
showTab("programme");
showSeat();
/** One seat with everything the maestro can do, the same one on every visit. */
function openOwnScores() {
    let id = store.get("device");
    if (!id) {
        store.set("device", id = newId());
    }
    join("my-scores", checkWho({ id, name: "", chair: "conductor" }));
}

if (STANDALONE) {
    openOwnScores();
} else {
    fetch("/api/orchestra/info").then(r => r.json()).then(info => {
        app.addresses = info.addresses;
        const seat = JSON.parse(sessionStorage.getItem("orchestra:seat") ?? "null");
        if (seat && (new URLSearchParams(location.search).get("room") ?? seat.roomName) === seat.roomName) {
            join(seat.roomName, seat.who);
        } else {
            openSeatDialog();
        }
    }).catch(() => {
        $("empty").hidden = false;
        $("empty").replaceChildren(h("h2", {}, t("appTitle")), h("p", {}, t("noServer")));
        document.querySelectorAll("#top button, #top input, #top select, #panel button, #viewTools button").forEach(e => (e.disabled = e.id !== "languageButton"));
        $("dock").hidden = true;
    });
}
