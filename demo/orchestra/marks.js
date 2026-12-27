/**
 * Orchestra desk: draws the marks written on a page (pen, bowings, dynamics, slurs, words) as SVG.
 * mark.size: line width for pen and highlighter, height of a staff space for signs, letter height for words (page units).
 * © 2026 Falah.G.Salieh, Baghdad, Iraq.
 */
import { GLYPHS, UNITS_PER_SPACE } from "./glyphs.js";

const NS = "http://www.w3.org/2000/svg";
// distance to the next letter in a dynamic like "mf"
const ADVANCE = { p: 486, m: 590, f: 417, s: 347, z: 417, r: 417 };

export function svg(name, attributes = {}, ...children) {
    const element = document.createElementNS(NS, name);
    for (const [key, value] of Object.entries(attributes)) {
        element.setAttribute(key, value);
    }
    element.append(...children);
    return element;
}

/** A smooth line through the points of a pen stroke. */
export function strokePath(points) {
    if (points.length === 1) {
        return `M${points[0][0]} ${points[0][1]}h0.01`;
    }
    let d = `M${points[0][0]} ${points[0][1]}`;
    for (let i = 1; i < points.length - 1; i++) {
        const [x, y] = points[i];
        d += `Q${x} ${y} ${(x + points[i + 1][0]) / 2} ${(y + points[i + 1][1]) / 2}`;
    }
    return d + `L${points.at(-1)[0]} ${points.at(-1)[1]}`;
}

function glyphShape(name, color) {
    const glyph = GLYPHS[name];
    return glyph.line
        ? svg("path", { d: glyph.d, fill: "none", stroke: color, "stroke-width": glyph.line, "stroke-linecap": "round" })
        : svg("path", { d: glyph.d, fill: color });
}

/** Signs in font units, with their box. */
function signShapes(type, value, color) {
    if (type === "glyph") {
        return GLYPHS[value] ? { shapes: [glyphShape(value, color)], box: GLYPHS[value].box } : undefined;
    }
    const shapes = [];
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    let x = 0;
    for (const letter of value) {
        if (!GLYPHS[letter] || !ADVANCE[letter]) {
            return undefined;
        }
        const shape = glyphShape(letter, color);
        shape.setAttribute("transform", `translate(${x} 0)`);
        shapes.push(shape);
        const b = GLYPHS[letter].box;
        box[0] = Math.min(box[0], b[0] + x);
        box[1] = Math.min(box[1], b[1]);
        box[2] = Math.max(box[2], b[2] + x);
        box[3] = Math.max(box[3], b[3]);
        x += ADVANCE[letter];
    }
    return { shapes, box };
}

const hitLine = (d, width) => svg("path", { d, fill: "none", stroke: "transparent", "stroke-width": width, "stroke-linecap": "round" });

/** The mark as an SVG group. Its transparent parts make thin signs easy to touch. */
export function drawMark(mark) {
    const group = svg("g", { class: "mark", "data-mark": mark.id });
    const [x, y] = mark.pts[0];
    const { color, size } = mark;
    const line = width => ({ fill: "none", stroke: color, "stroke-width": width, "stroke-linecap": "round", "stroke-linejoin": "round" });
    switch (mark.type) {
        case "pen":
        case "highlight": {
            const d = strokePath(mark.pts);
            group.append(svg("path", { d, ...line(size), ...(mark.type === "highlight" ? { opacity: 0.32 } : {}) }), hitLine(d, size + 12));
            break;
        }
        case "glyph":
        case "dynamic": {
            const sign = signShapes(mark.type, mark.value, color);
            if (sign) {
                const scale = size / UNITS_PER_SPACE;
                const [x0, y0, x1, y1] = sign.box;
                const pad = 120;
                group.append(svg("g", { transform: `translate(${x} ${y}) scale(${scale}) translate(${-(x0 + x1) / 2} ${-(y0 + y1) / 2})` },
                    svg("rect", { x: x0 - pad, y: y0 - pad, width: x1 - x0 + 2 * pad, height: y1 - y0 + 2 * pad, fill: "transparent" }),
                    ...sign.shapes));
            }
            break;
        }
        case "text": {
            const lines = mark.value.split("\n");
            lines.forEach((content, i) => {
                const label = svg("text", {
                    x, y: y + i * size * 1.2, fill: color, "font-size": size, "text-anchor": "middle", "dominant-baseline": "central",
                    "font-family": "Georgia, 'Times New Roman', serif", "font-style": "italic", "font-weight": 600, direction: /[\u0600-\u06ff]/.test(content) ? "rtl" : "ltr",
                });
                label.textContent = content;
                group.append(label);
            });
            const width = Math.max(...lines.map(l => l.length)) * size * 0.55 + size;
            group.prepend(svg("rect", { x: x - width / 2, y: y - size * 0.8, width, height: size * (0.4 + 1.2 * lines.length), fill: "transparent" }));
            break;
        }
        case "slur": {
            const [x2, y2] = mark.pts[1];
            const length = Math.hypot(x2 - x, y2 - y);
            const height = Math.min(3 * size, Math.max(0.9 * size, length * 0.2)) * (mark.value === "below" ? 1 : -1);
            const curve = h => `${x + (x2 - x) * 0.22} ${y + (y2 - y) * 0.22 + h} ${x + (x2 - x) * 0.78} ${y + (y2 - y) * 0.78 + h}`;
            const back = h => `${x + (x2 - x) * 0.78} ${y + (y2 - y) * 0.78 + h} ${x + (x2 - x) * 0.22} ${y + (y2 - y) * 0.22 + h}`;
            const thick = size * 0.28 * Math.sign(height);
            group.append(
                svg("path", { d: `M${x} ${y}C${curve(height * 1.33)} ${x2} ${y2}C${back(height * 1.33 - thick)} ${x} ${y}Z`, fill: color, stroke: color, "stroke-width": size * 0.08 }),
                hitLine(`M${x} ${y}C${curve(height * 1.33)} ${x2} ${y2}`, 14));
            break;
        }
        case "cresc":
        case "dim": {
            const [x2, y2] = mark.pts[1];
            const open = size * 0.65;
            const [tipX, tipY, endX, endY] = mark.type === "cresc" ? [x, y, x2, y2] : [x2, y2, x, y];
            group.append(
                svg("path", { d: `M${endX} ${endY - open}L${tipX} ${tipY}L${endX} ${endY + open}`, ...line(size * 0.17) }),
                hitLine(`M${x} ${y}L${x2} ${y2}`, 18));
            break;
        }
        default:
            break;
    }
    return group;
}

/** A small picture of a sign for buttons and lists. */
export function signIcon(type, value) {
    const sign = signShapes(type, value, "currentColor");
    const [x0, y0, x1, y1] = sign.box;
    const side = Math.max(x1 - x0, y1 - y0, 420) * 1.12;
    return svg("svg", { viewBox: `${(x0 + x1 - side) / 2} ${(y0 + y1 - side) / 2} ${side} ${side}`, "aria-hidden": "true", class: "sign" }, ...sign.shapes);
}
