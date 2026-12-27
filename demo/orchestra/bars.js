/**
 * Orchestra desk: bars on a PDF page. Finds the staves and barlines in the page image, numbers the bars, and carries a mark
 * from one part to the same bar of another part (first violins -> violas), whose pages look different.
 * Coordinates are page units: the page is 1000 wide, y uses the same unit.
 * © 2026 Falah.G.Salieh, Baghdad, Iraq.
 */

export const PAGE_WIDTH = 1000;

const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

/** RGBA pixels -> 1 for ink, 0 for paper. */
export function inkOf(rgba, width, height) {
    const ink = new Uint8Array(width * height);
    for (let i = 0; i < ink.length; i++) {
        const o = i * 4;
        const alpha = rgba[o + 3] / 255;
        const light = (0.3 * rgba[o] + 0.59 * rgba[o + 1] + 0.11 * rgba[o + 2]) * alpha + 255 * (1 - alpha);
        ink[i] = light < 150 ? 1 : 0;
    }
    return ink;
}

/** How much a scanned page is tilted (vertical shift per horizontal pixel): the tilt that makes the row sums the most uneven. */
function findTilt(ink, w, h) {
    let best = 0;
    let bestScore = -1;
    for (let step = -16; step <= 16; step++) {
        const tilt = step * 0.0016;
        const rows = new Uint32Array(h);
        for (let x = 0; x < w; x += 5) {
            const shift = Math.round(tilt * (x - w / 2));
            for (let y = Math.max(0, -shift); y < Math.min(h, h - shift); y++) {
                rows[y] += ink[(y + shift) * w + x];
            }
        }
        let score = 0;
        for (const r of rows) {
            score += r * r;
        }
        if (score > bestScore * (step === 0 ? 0.999 : 1.001)) { // prefer no tilt when it's a tie
            bestScore = score;
            best = tilt;
        }
    }
    return best;
}

/**
 * Finds the systems of a page.
 * @returns {{staves: {top, bot}[], xs: number[], nums: {}}[]} xs: left edge, barlines, right edge
 */
export function detectSystems(ink, w, h) {
    const tilt = findTilt(ink, w, h);
    const at = (x, y) => {
        const yy = y + Math.round(tilt * (x - w / 2));
        return x >= 0 && x < w && yy >= 0 && yy < h ? ink[yy * w + x] : 0;
    };

    // long horizontal lines
    const maxGap = Math.max(3, Math.round(w * 0.006));
    const rows = [];
    for (let y = 0; y < h; y++) {
        let best;
        let start = -1;
        let last = -1;
        let count = 0;
        const close = () => {
            if (start >= 0 && last - start > w * 0.18 && count > (last - start) * 0.8 && (!best || last - start > best.right - best.left)) {
                best = { left: start, right: last };
            }
        };
        for (let x = 0; x < w; x++) {
            if (at(x, y)) {
                if (start < 0 || x - last > maxGap) {
                    close();
                    start = x;
                    count = 0;
                }
                last = x;
                count++;
            }
        }
        close();
        if (best) {
            rows.push({ y, ...best });
        }
    }
    const lines = [];
    for (const row of rows) {
        const line = lines.at(-1);
        if (line && row.y - line.y1 <= 1) {
            line.y1 = row.y;
            line.left = Math.min(line.left, row.left);
            line.right = Math.max(line.right, row.right);
        } else {
            lines.push({ y0: row.y, y1: row.y, left: row.left, right: row.right });
        }
    }

    // five evenly spaced lines make a staff
    const staves = [];
    const centre = line => (line.y0 + line.y1) / 2;
    for (let i = 0; i < lines.length; i++) {
        for (let j = i + 1; j < Math.min(lines.length, i + 4); j++) {
            const gap = centre(lines[j]) - centre(lines[i]);
            if (gap < w * 0.003 || gap > w * 0.03) {
                continue;
            }
            const five = [i, j];
            for (let n = 2; n < 5; n++) {
                const expected = centre(lines[i]) + n * gap;
                const found = lines.findIndex((l, k) => k > five.at(-1) && Math.abs(centre(l) - expected) <= Math.max(1.6, gap * 0.2));
                if (found < 0) {
                    break;
                }
                five.push(found);
            }
            if (five.length === 5) {
                const members = five.map(k => lines[k]);
                staves.push({
                    top: centre(members[0]), bot: centre(members[4]), space: (centre(members[4]) - centre(members[0])) / 4,
                    left: median(members.map(l => l.left)), right: median(members.map(l => l.right)),
                });
                i = five[4];
                break;
            }
        }
    }

    // staves joined by a line at the left edge play together
    const systems = [];
    for (const staff of staves) {
        const above = systems.at(-1)?.at(-1);
        let joined = false;
        if (above && Math.abs(above.left - staff.left) < 3 * staff.space) {
            for (let x = Math.round(staff.left - 1.2 * staff.space); x <= staff.left + staff.space && !joined; x++) {
                let dark = 0;
                let total = 0;
                for (let y = Math.round(above.bot); y <= staff.top; y++, total++) {
                    dark += at(x, y) || at(x - 1, y) || at(x + 1, y);
                }
                joined = dark >= total * 0.95;
            }
        }
        if (joined) {
            systems.at(-1).push(staff);
        } else {
            systems.push([staff]);
        }
    }

    const unit = PAGE_WIDTH / w;
    return systems.map(members => {
        const space = members[0].space;
        const left = median(members.map(s => s.left));
        const right = median(members.map(s => s.right));
        const perStaff = members.map((staff, i) => barlines(at, staff, i === 0, i === members.length - 1));
        // a barline crosses every staff of the system; a note stem doesn't
        const lines = perStaff[0].filter(line => perStaff.every(other => other.some(o => Math.abs(o.x - line.x) < 0.7 * space)));
        const inner = lines.filter((line, i) =>
            line.x - left > 1.5 * space && right - line.x > 3 * space &&
            !(i <= 1 && line.wide && line.x - left < 11 * space)); // a 4/4 or a repeat sign right after the clef starts no new bar
        const xs = [left, ...inner.map(line => line.x), right];
        const edges = xs.filter((x, i) => i === 0 || x - xs[i - 1] > 2 * space || i === xs.length - 1);
        return {
            staves: members.map(s => ({ top: s.top * unit, bot: s.bot * unit })),
            xs: edges.map(x => x * unit),
            nums: {},
            rests: edges.slice(1).map((x, i) => i).filter(i => hasLongRest(at, members[0], edges[i] + (i === 0 ? 6 * space : 0), edges[i + 1])),
        };
    });
}

/** The thick horizontal bar of a multi-bar rest, on the middle line of the staff. */
function hasLongRest(at, staff, from, to) {
    const middle = (staff.top + staff.bot) / 2;
    const reach = Math.max(1, Math.round(staff.space * 0.22));
    let run = 0;
    let longest = 0;
    for (let x = Math.round(from); x <= to; x++) {
        let dark = true;
        for (let dy = -reach; dy <= reach && dark; dy++) {
            dark = at(x, Math.round(middle + dy)) === 1;
        }
        run = dark ? run + 1 : 0;
        longest = Math.max(longest, run);
    }
    return longest > (to - from) * 0.45 && longest > 3 * staff.space;
}

function barlines(at, staff, isFirst, isLast) {
    const { top, bot, space, left, right } = staff;
    const y0 = Math.round(top);
    const y1 = Math.round(bot);
    const clusters = [];
    for (let x = Math.round(left - space / 2); x <= right + space / 2; x++) {
        let dark = 0;
        for (let y = y0; y <= y1; y++) {
            dark += at(x, y) || at(x - 1, y) || at(x + 1, y);
        }
        if (dark >= (y1 - y0 + 1) * 0.96) {
            const cluster = clusters.at(-1);
            if (cluster && x - cluster.x1 <= 0.9 * space) { // double and final barlines count once
                cluster.x1 = x;
            } else {
                clusters.push({ x0: x, x1: x });
            }
        }
    }
    const sticksOut = (cluster, from, to) => {
        let dark = 0;
        let total = 0;
        for (let y = Math.round(from); y <= to; y++, total++) {
            for (let x = cluster.x0; x <= cluster.x1; x++) {
                if (at(x, y)) {
                    dark++;
                    break;
                }
            }
        }
        return dark > total * 0.7;
    };
    // a notehead touches its stem; a note right next to a barline leaves a gap
    const hasNotehead = (from, to) => {
        let run = 0;
        for (let y = Math.round(top - space / 2); y <= bot + space / 2; y++) {
            let dark = 0;
            let total = 0;
            for (let x = Math.round(from); x <= to; x++, total++) {
                dark += at(x, y);
            }
            run = dark >= total * 0.8 ? run + 1 : 0;
            if (run > 0.45 * space) {
                return true;
            }
        }
        return false;
    };
    /** Part of the height (between the staff lines) with ink touching the line's sides. A barline stands free; a "4" of a time signature doesn't. */
    const touched = c => {
        let rows = 0;
        let inked = 0;
        for (let y = y0; y <= y1; y++) {
            const position = (y - top) / space;
            if (Math.abs(position - Math.round(position)) < 0.2) {
                continue; // a staff line
            }
            rows++;
            const reach = Math.max(2, Math.round(0.2 * space));
            for (let k = 1; k <= reach; k++) {
                if (at(c.x0 - k, y) || at(c.x1 + k, y)) {
                    inked++;
                    break;
                }
            }
        }
        return inked / rows;
    };
    return clusters.filter(c =>
        c.x1 - c.x0 < 2.2 * space &&
        !(isFirst && sticksOut(c, top - 0.95 * space, top - 0.35 * space)) &&
        !(isLast && sticksOut(c, bot + 0.35 * space, bot + 0.95 * space)) &&
        !hasNotehead(c.x0 - 0.25 * space, c.x0 - 1) &&
        !hasNotehead(c.x1 + 1, c.x1 + 0.25 * space) &&
        !(c.x0 - left < 14 * space && c.x0 - left > 1.5 * space && touched(c) > 0.12)
    ).map(c => ({ x: (c.x0 + c.x1) / 2, wide: c.x1 - c.x0 > 0.4 * space }));
}

/**
 * Takes the bar numbers printed at the start of the systems (from the PDF's text) into the systems.
 * This also puts the count right after a multi-bar rest, whose length can't be seen in the barlines.
 * @param systems in reading order
 * @param words {page, x, y, str}[] in page units
 */
export function applyPrintedNumbers(systems, words) {
    let previous = 0;
    for (const system of systems) {
        const staff = system.staves[0];
        const space = (staff.bot - staff.top) / 4;
        const candidates = words.filter(word => word.page === system.page && /^\d{1,4}$/.test(word.str.trim()) &&
            word.x > system.xs[0] - 5 * space && word.x < system.xs[0] + 3 * space &&
            word.y > staff.top - 6 * space && word.y < staff.top - 0.2 * space)
            .map(word => parseInt(word.str, 10)).filter(n => n > previous && n < previous + 400);
        if (candidates.length > 0) {
            system.nums[0] = candidates[0];
            previous = candidates[0];
        }
    }
}

/**
 * How many bars the only multi-bar rest of a line stands for, worked out from the number at the start of the next line.
 * undefined if there is none, or more than one.
 */
function restLength(system, next, first) {
    const known = Object.keys(system.nums ?? {}).map(Number).filter(i => i > 0);
    if (system.rests?.length !== 1 || known.length > 0 || next?.nums?.[0] === undefined) {
        return undefined;
    }
    const length = next.nums[0] - first - (system.xs.length - 2);
    return length > 1 ? length : undefined;
}

/** All bars in reading order, numbered. `check`: the printed number of the next system doesn't fit the bars found here. */
export function listBars(bars) {
    const result = [];
    let n = 1;
    let uncertainFrom = 0;
    (bars?.systems ?? []).forEach((system, systemIndex) => {
        const staff = system.staves[0];
        const rest = restLength(system, bars.systems[systemIndex + 1], system.nums?.[0] ?? n);
        for (let i = 0; i + 1 < system.xs.length; i++) {
            const set = system.nums?.[i];
            if (set !== undefined) {
                if (set !== n && result.length > 0) {
                    for (let k = uncertainFrom; k < result.length; k++) {
                        result[k].check = result[k].check || i === 0;
                    }
                }
                n = set;
            }
            if (set !== undefined) {
                uncertainFrom = result.length;
            }
            const space = (staff.bot - staff.top) / 4;
            const width = system.xs[i + 1] - system.xs[i];
            result.push({
                n, page: system.page, system: systemIndex, index: i, x0: system.xs[i], x1: system.xs[i + 1],
                // where the notes start: after the clef and key at the start of a line
                notes: system.xs[i] + (i === 0 ? Math.min(6 * space, width * 0.4) : 0),
                top: staff.top, bot: system.staves.at(-1).bot, staves: system.staves, space,
            });
            n += rest !== undefined && i === system.rests[0] ? rest : 1;
        }
    });
    return result;
}

/** The bar with this number; if a multi-bar rest covers it, the rest (inside: true). */
export function findBar(list, n) {
    const exact = list.find(bar => bar.n === n);
    if (exact) {
        return { bar: exact, inside: false };
    }
    for (let i = 0; i + 1 < list.length; i++) {
        if (list[i].n < n && list[i + 1].n > n) {
            return { bar: list[i], inside: true };
        }
    }
    return undefined;
}

/** The bars of a passage, with a multi-bar rest that reaches into it. */
export function passageBars(list, from, to) {
    return list.filter((bar, i) => {
        const next = list[i + 1];
        const last = next && next.n > bar.n ? next.n - 1 : bar.n;
        return bar.n <= to && last >= from;
    });
}

/** The bar at (or nearest to) a point on a page. */
export function barAt(list, page, x, y, maxDistance = Infinity) {
    let best;
    let bestDistance = Infinity;
    for (const bar of list) {
        if (bar.page !== page) {
            continue;
        }
        const dy = Math.max(0, bar.top - y, y - bar.bot);
        const dx = Math.max(0, bar.x0 - x, x - bar.x1);
        const distance = dy * 4 + dx; // the right line first, then the right bar in it
        if (distance < bestDistance) {
            best = bar;
            bestDistance = distance;
        }
    }
    return best && Math.max(0, best.top - y, y - best.bot) <= maxDistance ? best : undefined;
}

function toBar(list, page, [x, y]) {
    const bar = barAt(list, page, x, y);
    if (!bar) {
        return undefined;
    }
    const distance = s => Math.max(0, s.top - y, y - s.bot);
    const staff = bar.staves.reduce((best, s, i) => distance(s) < distance(bar.staves[best]) ? i : best, 0);
    return {
        n: bar.n, space: bar.space, staff, staffCount: bar.staves.length,
        u: (x - bar.notes) / (bar.x1 - bar.notes),
        v: (y - bar.staves[staff].top) / bar.space,
    };
}

function fromBar(list, place) {
    const bar = list.find(b => b.n === place.n);
    if (!bar) {
        return undefined;
    }
    const staff = bar.staves[bar.staves.length === place.staffCount ? place.staff : 0];
    return { bar, x: bar.notes + place.u * (bar.x1 - bar.notes), y: staff.top + place.v * bar.space };
}

/**
 * Carries a mark to the same bar of another part.
 * The place inside the bar is proportional: exact where both parts have the same rhythm, close by otherwise.
 * @returns the mark with the page and points of the other part, or undefined if that part doesn't have the bar
 */
export function carryMark(mark, fromList, toList) {
    const first = toBar(fromList, mark.page, mark.pts[0]);
    const target = first && fromBar(toList, first);
    if (!target) {
        return undefined;
    }
    const scale = target.bar.space / first.space;
    let points = mark.pts.map(([x, y, ...rest]) => [target.x + (x - mark.pts[0][0]) * scale, target.y + (y - mark.pts[0][1]) * scale, ...rest]);
    if (mark.pts.length === 2 && ["slur", "cresc", "dim"].includes(mark.type)) { // both ends keep their place in the music
        const second = toBar(fromList, mark.page, mark.pts[1]);
        const end = second && fromBar(toList, second);
        if (end && end.bar.system === target.bar.system) {
            points = [[target.x, target.y], [end.x, end.y]];
        }
    }
    return { ...mark, page: target.bar.page, pts: points, size: mark.size * scale, carried: true };
}
