/**
 * Orchestra desk: the shared rules and state of a rehearsal room.
 * Used by the browser (demo/orchestra/) and by the server (tools/orchestra-server.js), so both apply a change the same way.
 * © 2026 Falah.G.Salieh, Baghdad, Iraq.
 */

export const STRINGS = ["violin1", "violin2", "viola", "cello", "bass"];
export const SECTIONS = [...STRINGS, "flute", "oboe", "clarinet", "bassoon", "horn", "trumpet", "trombone", "tuba",
    "timpani", "percussion", "harp", "piano", "oud", "qanun", "nay", "choir", "soloist"];
/** what a PDF can be for: a section's part, or the full score */
export const PART_KINDS = ["score", ...SECTIONS];
export const CHAIRS = ["conductor", "leader", "player"];
/**
 * What a call can say. "bar" points at a bar (also open to section leaders); the others come from the maestro control center:
 * start playing at a bar, stop, resume, rehearse a passage (bar..toBar), a message, open a piece.
 */
export const CALL_KINDS = ["bar", "start", "stop", "resume", "passage", "note", "piece"];
const LOG_LENGTH = 40;
export const MARK_TYPES = ["pen", "highlight", "glyph", "dynamic", "text", "slur", "cresc", "dim"];

const ID = /^[a-z0-9]{6,40}$/;
export const isId = value => typeof value === "string" && ID.test(value);

/** Random id. Doesn't use crypto.randomUUID: tablets open the page as http://192.168…, where that is unavailable. */
export function newId() {
    return [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, "0")).join("");
}

export function cleanRoom(text) {
    return String(text ?? "").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "main";
}

// ---- who may write for whom, and who sees what ----

/** The audiences someone can write for. "me" marks never leave the device. */
export function audiencesFor(who) {
    if (who.chair === "conductor") {
        return ["me", "all", "strings", ...SECTIONS];
    }
    if (who.chair === "leader") {
        // the first violins' leader (concertmaster) sets the bowings of the whole string group
        return who.section === "violin1" ? ["me", "violin1", "strings"] : ["me", who.section];
    }
    return ["me"];
}

export const canShare = (who, audience) => audience !== "me" && audiencesFor(who).includes(audience);

export function isAddressed(who, audience) {
    return audience === "all" || audience === who.section || (audience === "strings" && STRINGS.includes(who.section));
}

export function canSee(who, mark) {
    return mark.by.id === who.id || who.chair === "conductor" || isAddressed(who, mark.audience);
}

export function canEdit(who, mark) {
    return mark.by.id === who.id || canShare(who, mark.audience);
}

// ---- state ----

export const emptyState = () => ({ rev: 0, pieces: [], marks: {}, call: null });

/** Applies a checked change to the state (in place). Unknown targets are ignored, so repeating a change is harmless. */
export function applyOp(state, op) {
    const piece = op.pieceId ? state.pieces.find(p => p.id === op.pieceId) : undefined;
    const part = piece?.parts.find(p => p.id === op.partId);
    switch (op.type) {
        case "piece.add":
            if (!state.pieces.some(p => p.id === op.piece.id)) {
                state.pieces.push(structuredClone(op.piece));
            }
            break;
        case "piece.update":
            if (piece) {
                Object.assign(piece, op.patch);
            }
            break;
        case "order": {
            const place = new Map(op.ids.map((id, i) => [id, i]));
            state.pieces.sort((a, b) => (place.get(a.id) ?? 1e6) - (place.get(b.id) ?? 1e6));
            break;
        }
        case "part.add":
            if (piece && !piece.parts.some(p => p.id === op.part.id)) {
                piece.parts.push(structuredClone(op.part));
            }
            break;
        case "part.update":
            if (part) {
                Object.assign(part, op.patch);
            }
            break;
        case "bars":
            if (part && !(op.auto && part.bars)) { // a detection never replaces what is there
                part.bars = op.bars;
            }
            break;
        case "marks.put":
            for (const mark of op.marks) {
                state.marks[mark.id] = mark;
            }
            break;
        case "marks.remove":
            for (const id of op.ids) {
                delete state.marks[id];
            }
            break;
        case "call":
            state.call = { ...op.call, acks: [] };
            state.log = [op.call, ...(state.log ?? []).filter(c => c.id !== op.call.id)].slice(0, LOG_LENGTH);
            if (op.call.kind === "passage") {
                state.passage = op.call; // stays marked on the score while other instructions follow
            }
            if (op.call.audience === "all" && !["note", "stop"].includes(op.call.kind) && op.call.by.chair === "conductor") {
                state.currentPieceId = op.call.pieceId; // where latecomers start
            }
            break;
        case "passage.clear":
            state.passage = null;
            break;
        case "call.clear":
            state.call = null;
            break;
        case "ack":
            if (state.call?.id === op.callId && !state.call.acks.includes(op.id)) {
                state.call.acks.push(op.id);
            }
            break;
        default:
            break;
    }
}

// ---- checking what a client sends (server side) ----

const fail = message => {
    throw Object.assign(new Error(message), { status: 400 });
};
const deny = message => {
    throw Object.assign(new Error(message), { status: 403 });
};
const text = (value, max) => String(value ?? "").trim().slice(0, max);
const number = (value, min, max) => {
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
        fail("Invalid number");
    }
    return value;
};
const id = value => isId(value) ? value : fail("Invalid id");
const list = (value, max) => Array.isArray(value) && value.length <= max ? value : fail("Invalid list");
const oneOf = (value, options) => options.includes(value) ? value : fail("Invalid value");
const colour = value => /^#[0-9a-f]{6}$/i.test(value) ? value : fail("Invalid colour");
const coordinate = value => Math.round(number(value, -500, 6000) * 100) / 100;

export function checkWho(who) {
    const chair = oneOf(who?.chair, CHAIRS);
    return {
        id: id(who.id),
        name: text(who.name, 60) || "?",
        chair,
        section: chair === "conductor" ? "conductor" : oneOf(who.section, SECTIONS),
    };
}

function checkPart(part) {
    return { id: id(part?.id), kind: oneOf(part.kind, PART_KINDS), fileId: id(part.fileId), fileName: text(part.fileName, 200), bars: null };
}

function checkPiecePatch(patch, base = {}) {
    const result = { ...base };
    if (patch.title !== undefined) {
        result.title = text(patch.title, 200);
    }
    if (patch.composer !== undefined) {
        result.composer = text(patch.composer, 200);
    }
    if (patch.minutes !== undefined) {
        result.minutes = number(patch.minutes, 0, 600);
    }
    if (patch.removed !== undefined) {
        result.removed = !!patch.removed;
    }
    return result;
}

function checkBars(bars) {
    return {
        systems: list(bars?.systems, 2000).map(system => {
            const nums = {};
            for (const [index, n] of Object.entries(system.nums ?? {})) {
                nums[number(Number(index), 0, 200)] = Math.round(number(n, 0, 9999));
            }
            return {
                page: number(system.page, 0, 2000),
                staves: list(system.staves, 60).map(s => ({ top: coordinate(s.top), bot: coordinate(s.bot) })),
                xs: list(system.xs, 200).map(coordinate),
                nums,
                rests: list(system.rests ?? [], 200).map(i => number(i, 0, 200)),
            };
        }),
    };
}

export function checkMark(mark) {
    const type = oneOf(mark?.type, MARK_TYPES);
    const points = list(mark.pts, 6000).map(p => list(p, 3).map(coordinate));
    if (points.length === 0 || points.some(p => p.length < 2)) {
        fail("Invalid points");
    }
    return {
        id: id(mark.id),
        pieceId: id(mark.pieceId),
        partId: id(mark.partId),
        page: number(mark.page, 0, 2000),
        type,
        pts: points,
        size: number(mark.size, 0.1, 100),
        color: colour(mark.color),
        value: text(mark.value, 500),
        audience: text(mark.audience, 20),
        at: number(mark.at, 0, 1e14),
        by: mark.by,
    };
}

function checkCall(call, who) {
    const kind = oneOf(call.kind ?? "bar", CALL_KINDS);
    if (kind !== "bar" && who.chair !== "conductor") {
        deny("Only the conductor can give this instruction");
    }
    const bar = call.bar === undefined || call.bar === null ? null : Math.round(number(call.bar, 0, 9999));
    if (bar === null && ["bar", "start", "passage"].includes(kind)) {
        fail("A bar number is needed");
    }
    const toBar = kind === "passage" ? Math.round(number(call.toBar, bar, 9999)) : null;
    const message = text(call.message, 300);
    if (kind === "note" && !message) {
        fail("The message is empty");
    }
    return { id: id(call.id), kind, pieceId: id(call.pieceId), bar, toBar, message, audience: call.audience, by: who, at: Date.now() };
}

/** Checks a change against the rules and returns a clean copy to apply and send to everyone. Throws if it's not allowed. */
export function checkOp(state, op, who) {
    switch (op?.type) {
        case "piece.add":
            if (state.pieces.length >= 500) {
                fail("The programme is full");
            }
            return {
                type: op.type,
                piece: checkPiecePatch(op.piece ?? {}, {
                    id: id(op.piece?.id), kind: oneOf(op.piece.kind, ["piece", "break"]), title: "", composer: "", minutes: 0,
                    parts: list(op.piece.parts ?? [], 100).map(checkPart),
                }),
            };
        case "piece.update":
            return { type: op.type, pieceId: id(op.pieceId), patch: checkPiecePatch(op.patch ?? {}) };
        case "order":
            return { type: op.type, ids: list(op.ids, 500).map(id) };
        case "part.add":
            return { type: op.type, pieceId: id(op.pieceId), part: checkPart(op.part) };
        case "part.update": {
            const patch = {};
            if (op.patch?.kind !== undefined) {
                patch.kind = oneOf(op.patch.kind, PART_KINDS);
            }
            if (op.patch?.removed !== undefined) {
                patch.removed = !!op.patch.removed;
            }
            return { type: op.type, pieceId: id(op.pieceId), partId: id(op.partId), patch };
        }
        case "bars":
            return { type: op.type, pieceId: id(op.pieceId), partId: id(op.partId), auto: !!op.auto, bars: checkBars(op.bars) };
        case "marks.put":
            return {
                type: op.type,
                marks: list(op.marks, 5000).map(raw => {
                    const mark = checkMark(raw);
                    const existing = state.marks[mark.id];
                    if (!canShare(who, mark.audience) || (existing && !canEdit(who, existing))) {
                        deny("Only the conductor and section leaders can write for others");
                    }
                    mark.by = existing?.by ?? who;
                    return mark;
                }),
            };
        case "marks.remove": {
            const ids = list(op.ids, 5000).map(id);
            if (ids.some(i => state.marks[i] && !canEdit(who, state.marks[i]))) {
                deny("This mark belongs to someone else");
            }
            return { type: op.type, ids };
        }
        case "call":
            if (!canShare(who, op.call?.audience)) {
                deny("Only the conductor and section leaders can call a bar");
            }
            return { type: op.type, call: checkCall(op.call, who) };
        case "passage.clear":
            if (who.chair !== "conductor") {
                deny("Only the conductor can end the passage");
            }
            return { type: op.type };
        case "call.clear":
            if (state.call && state.call.by.id !== who.id && who.chair !== "conductor") {
                deny("Only the person who called can clear it");
            }
            return { type: op.type };
        case "ack":
            return { type: op.type, callId: id(op.callId), id: who.id };
        default:
            return fail("Unknown change");
    }
}
