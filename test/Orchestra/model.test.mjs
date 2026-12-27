import assert from "node:assert/strict";
import test from "node:test";
import { applyOp, audiencesFor, canSee, checkOp, checkWho, cleanRoom, emptyState } from "../../demo/orchestra/model.js";

const who = (id, chair, section) => checkWho({ id: id.repeat(6), name: id, chair, section });
const conductor = who("c", "conductor");
const concertmaster = who("m", "leader", "violin1");
const violaLeader = who("a", "leader", "viola");
const cellist = who("e", "player", "cello");
const flutist = who("f", "player", "flute");

const mark = (audience, extra = {}) => ({
    id: "aaaaaa01", pieceId: "bbbbbb", partId: "cccccc", page: 0, type: "glyph", value: "downbow", pts: [[10, 20]],
    size: 1, color: "#d11f3a", audience, at: 1, by: { id: "forged" }, ...extra,
});
const put = (state, m, by) => {
    const op = checkOp(state, { type: "marks.put", marks: [m] }, by);
    applyOp(state, op);
    return state.marks[m.id];
};

test("the concertmaster's bowing reaches all strings, not the winds", () => {
    const state = emptyState();
    const bowing = put(state, mark("strings"), concertmaster);
    assert.equal(bowing.by.id, concertmaster.id, "the author can't be forged");
    assert.ok(canSee(cellist, bowing));
    assert.ok(canSee(conductor, bowing));
    assert.ok(!canSee(flutist, bowing));
});

test("players write for themselves only; leaders for their section", () => {
    assert.deepEqual(audiencesFor(cellist), ["me"]);
    assert.throws(() => put(emptyState(), mark("strings"), cellist), { status: 403 });
    assert.throws(() => put(emptyState(), mark("me"), conductor), { status: 403 }, "private marks are never sent");
    assert.throws(() => put(emptyState(), mark("strings"), violaLeader), { status: 403 });
    assert.ok(put(emptyState(), mark("viola"), violaLeader));
});

test("others can't change or erase the concertmaster's marks", () => {
    const state = emptyState();
    put(state, mark("strings"), concertmaster);
    assert.throws(() => checkOp(state, { type: "marks.remove", ids: ["aaaaaa01"] }, cellist), { status: 403 });
    assert.throws(() => put(state, mark("viola"), violaLeader), { status: 403 });
    assert.equal(put(state, mark("strings", { color: "#000000" }), conductor).by.id, concertmaster.id);
});

test("a called bar counts each player once", () => {
    const state = emptyState();
    const call = { id: "dddddd", pieceId: "bbbbbb", bar: 45, message: "From here", audience: "all" };
    assert.throws(() => checkOp(state, { type: "call", call }, cellist), { status: 403 });
    applyOp(state, checkOp(state, { type: "call", call }, conductor));
    for (const person of [cellist, cellist, flutist]) {
        applyOp(state, checkOp(state, { type: "ack", callId: "dddddd" }, person));
    }
    assert.deepEqual(state.call.acks, [cellist.id, flutist.id]);
    assert.throws(() => checkOp(state, { type: "call.clear" }, cellist), { status: 403 });
});

test("the programme can be reordered, and a detection doesn't replace corrected bars", () => {
    const state = emptyState();
    for (const id of ["one111", "two222", "three3"]) {
        applyOp(state, checkOp(state, { type: "piece.add", piece: { id, kind: "piece", title: id, minutes: 5, parts: [] } }, cellist));
    }
    applyOp(state, checkOp(state, { type: "order", ids: ["three3", "one111", "two222"] }, cellist));
    assert.deepEqual(state.pieces.map(p => p.id), ["three3", "one111", "two222"]);
    applyOp(state, checkOp(state, { type: "part.add", pieceId: "one111", part: { id: "part11", kind: "viola", fileId: "ffffff" } }, cellist));
    const bars = top => ({ systems: [{ page: 0, staves: [{ top, bot: top + 40 }], xs: [0, 100], nums: { 0: 7 } }] });
    const target = { type: "bars", pieceId: "one111", partId: "part11" };
    applyOp(state, checkOp(state, { ...target, bars: bars(10) }, cellist));
    applyOp(state, checkOp(state, { ...target, auto: true, bars: bars(99) }, cellist));
    assert.equal(state.pieces[1].parts[0].bars.systems[0].staves[0].top, 10);
});

test("bad input is refused", () => {
    const state = emptyState();
    for (const bad of [{ id: "__proto__" }, { pts: [] }, { pts: [[NaN, 1]] }, { color: "url(x)" }, { type: "script" }]) {
        assert.throws(() => put(state, mark("all", bad), conductor), { status: 400 });
    }
    assert.throws(() => checkOp(state, null, conductor), { status: 400 });
    assert.equal(cleanRoom("../../etc"), "etc");
    assert.equal(cleanRoom("  "), "main");
});

test("maestro instructions: only from the conductor, complete, and kept for latecomers", () => {
    const state = emptyState();
    const send = (call, by = conductor) => applyOp(state, checkOp(state, { type: "call", call: { id: "dddddd", pieceId: "bbbbbb", audience: "all", ...call } }, by));
    for (const kind of ["start", "stop", "resume", "passage", "note", "piece"]) {
        assert.throws(() => send({ kind, bar: 3, toBar: 5, message: "x", audience: "strings" }, concertmaster), { status: 403 }, kind);
    }
    assert.throws(() => send({ kind: "start" }), { status: 400 }, "start needs a bar");
    assert.throws(() => send({ kind: "passage", bar: 9, toBar: 5 }), { status: 400 }, "backwards passage");
    assert.throws(() => send({ kind: "note", message: "  " }), { status: 400 }, "empty message");
    assert.throws(() => send({ kind: "dance", bar: 1 }), { status: 400 });

    send({ id: "call01", kind: "passage", bar: 5, toBar: 9 });
    send({ id: "call02", kind: "stop" });
    assert.equal(state.call.kind, "stop");
    assert.equal(state.passage.toBar, 9, "the passage stays marked after a stop");
    assert.equal(state.currentPieceId, "bbbbbb");
    send({ id: "call03", kind: "piece", pieceId: "eeeeee", audience: "viola" });
    assert.equal(state.currentPieceId, "bbbbbb", "a piece for one section doesn't move the orchestra");
    assert.deepEqual(state.log.map(c => c.id), ["call03", "call02", "call01"]);
    assert.throws(() => checkOp(state, { type: "passage.clear" }, concertmaster), { status: 403 });
    applyOp(state, checkOp(state, { type: "passage.clear" }, conductor));
    assert.equal(state.passage, null);
});

test("rooms saved before the control center still work", () => {
    const old = { rev: 3, pieces: [], marks: {}, call: null };
    applyOp(old, checkOp(old, { type: "call", call: { id: "dddddd", pieceId: "bbbbbb", bar: 4, audience: "all" } }, conductor));
    assert.equal(old.call.kind, "bar");
    assert.equal(old.log.length, 1);
});
