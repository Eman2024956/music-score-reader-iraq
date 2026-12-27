import assert from "node:assert/strict";
import test from "node:test";
import { applyPrintedNumbers, barAt, carryMark, detectSystems, findBar, listBars, passageBars } from "../../demo/orchestra/bars.js";
import { drawnPart, pdfPage } from "./pages.mjs";

const sample = `${import.meta.dirname}/../../pdf/1.pdf`;
const near = (actual, expected, tolerance, message) =>
    assert.ok(Math.abs(actual - expected) <= tolerance, `${message ?? ""} ${actual} should be about ${expected}`);

test("finds the 16 bars of a real piano PDF and reads its printed bar numbers", async () => {
    const { ink, width, height, words } = await pdfPage(sample);
    const systems = detectSystems(ink, width, height).map(s => ({ ...s, page: 0 }));
    assert.deepEqual(systems.map(s => s.staves.length), [2, 2, 2, 2]);
    assert.deepEqual(systems.map(s => s.xs.length - 1), [4, 4, 4, 4]);
    applyPrintedNumbers(systems, words);
    assert.deepEqual(systems.map(s => s.nums[0]), [undefined, 5, 9, 13]);
    const list = listBars({ systems });
    assert.deepEqual(list.map(b => b.n), Array.from({ length: 16 }, (_, i) => i + 1));
    assert.ok(!list.some(b => b.check));
});

for (const tilt of [0, 0.01, -0.015]) {
    test(`finds single-staff barlines between note stems, page tilted by ${tilt}`, () => {
        const expected = [[450, 800, 1150, 1500], [600, 1050, 1500], [400, 700, 900, 1200, 1500]];
        const { ink, width, height } = drawnPart(expected, { tilt });
        const systems = detectSystems(ink, width, height);
        assert.deepEqual(systems.map(s => s.xs.length - 1), [4, 3, 5]);
        systems.forEach((s, i) => s.xs.slice(1).forEach((x, k) => near(x * 1.6, expected[i][k], 12, `system ${i}`)));
    });
}

const system = (top, xs, nums = {}, page = 0) => ({ page, staves: [{ top, bot: top + 40 }], xs, nums });

test("a printed number after a multi-bar rest moves the count, and the bars before it are marked for checking", () => {
    const list = listBars({ systems: [system(100, [50, 300, 600]), system(300, [50, 300, 600], { 0: 12 })] });
    assert.deepEqual(list.map(b => b.n), [1, 2, 12, 13]);
    assert.deepEqual(list.map(b => !!b.check), [true, true, false, false]);
    assert.equal(findBar(list, 7).bar.n, 2);
    assert.equal(findBar(list, 7).inside, true);
    assert.equal(findBar(list, 13).inside, false);
    assert.equal(findBar(list, 40), undefined);
});

test("the next line's number gives the length of a multi-bar rest", () => {
    const line = { ...system(100, [50, 200, 400, 600], { 0: 6 }), rests: [0] };
    const list = listBars({ systems: [line, system(300, [50, 300], { 0: 15 })] });
    assert.deepEqual(list.map(b => b.n), [6, 13, 14, 15]);
    assert.ok(!list.some(b => b.check));
    assert.equal(findBar(list, 10).bar.n, 6);
    const two = listBars({ systems: [{ ...line, rests: [0, 1] }, system(300, [50, 300], { 0: 15 })] });
    assert.ok(two[0].check, "with two rests the lengths are unknown: ask the player");
});

test("sees a multi-bar rest, but no rest in ordinary bars", () => {
    const { ink, width, height } = drawnPart([[700, 1100, 1500], [600, 1050, 1500]], { rest: [0, 1] });
    assert.deepEqual(detectSystems(ink, width, height).map(s => s.rests), [[1], []]);
});

test("a passage covers its bars, and a rest reaching into it", () => {
    const list = listBars({ systems: [system(100, [50, 200, 400, 600], { 1: 9 }), system(300, [50, 300])] }); // 1 (rest to 8), 9, 10, 11
    assert.deepEqual(passageBars(list, 5, 10).map(b => b.n), [1, 9, 10]);
    assert.deepEqual(passageBars(list, 11, 11).map(b => b.n), [11]);
    assert.deepEqual(passageBars(list, 20, 30), []);
});

test("a tap finds its bar", () => {
    const list = listBars({ systems: [system(100, [50, 300, 600]), system(300, [50, 300, 600])] });
    assert.equal(barAt(list, 0, 310, 95).n, 2);
    assert.equal(barAt(list, 0, 60, 330).n, 3);
    assert.equal(barAt(list, 1, 60, 330), undefined);
    assert.equal(barAt(list, 0, 60, 900, 50), undefined);
});

test("a bowing goes to the same bar and beat of another part, on another page", () => {
    const violins = listBars({ systems: [system(100, [50, 300, 600]), system(300, [50, 300, 600])] });
    const violas = listBars({ systems: [system(100, [50, 200, 400, 600], {}, 0), { ...system(500, [50, 450], {}, 1), staves: [{ top: 500, bot: 560 }] }] });
    const mark = { type: "glyph", page: 0, pts: [[450, 90]], size: 1 }; // bar 2, half way, one space above the staff
    const carried = carryMark(mark, violins, violas);
    assert.deepEqual(carried.pts, [[300, 90]]);
    const later = carryMark({ ...mark, pts: [[450, 290]] }, violins, violas); // bar 4
    assert.equal(later.page, 1);
    near(later.pts[0][0], 50 + 90 + (450 - 50 - 90) / 2, 0.01);
    near(later.pts[0][1], 485, 0.01);
    assert.equal(carryMark({ ...mark, pts: [[450, 290]] }, violins, listBars({ systems: [system(100, [50, 200])] })), undefined);
});

test("a slur keeps both ends on their notes", () => {
    const a = listBars({ systems: [system(100, [0, 200, 600])] });
    const b = listBars({ systems: [system(100, [0, 200, 400])] });
    const slur = { type: "slur", page: 0, pts: [[300, 90], [500, 90]], size: 1 };
    assert.deepEqual(carryMark(slur, a, b).pts, [[250, 90], [350, 90]]);
});
