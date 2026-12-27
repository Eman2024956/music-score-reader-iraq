// Pages to test the bar detection with: a real PDF, and drawn parts whose barlines are known.
import fs from "node:fs";
import { createCanvas } from "@napi-rs/canvas";
import { inkOf } from "../../demo/orchestra/bars.js";

const WIDTH = 1600;

export async function pdfPage(file) {
    const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const doc = await getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0 }).promise;
    const page = await doc.getPage(1);
    const viewport = page.getViewport({ scale: WIDTH / page.getViewport({ scale: 1 }).width });
    const canvas = createCanvas(WIDTH, Math.round(viewport.height));
    await page.render({ canvas, canvasContext: canvas.getContext("2d"), viewport }).promise;
    const unit = page.getViewport({ scale: 1000 / page.getViewport({ scale: 1 }).width });
    const words = (await page.getTextContent()).items.map(item => {
        const [x, y] = unit.convertToViewportPoint(item.transform[4], item.transform[5]);
        return { page: 0, x, y, str: item.str };
    });
    return { ...pixels(canvas), words };
}

/** A single-staff orchestral part: systems of barline positions (pixels), with stems, beams and noteheads between them. */
export function drawnPart(systems, { tilt = 0, space = 13, rest } = {}) {
    const height = 300 + systems.length * 220;
    const canvas = createCanvas(WIDTH, height);
    const g = canvas.getContext("2d");
    g.fillStyle = "white";
    g.fillRect(0, 0, WIDTH, height);
    g.fillStyle = "black";
    g.translate(WIDTH / 2, height / 2);
    g.rotate(tilt);
    g.translate(-WIDTH / 2, -height / 2);
    systems.forEach((lines, s) => {
        const top = 150 + s * 220;
        for (let i = 0; i < 5; i++) {
            g.fillRect(100, top + i * space, lines.at(-1) - 100, 2);
        }
        let from = 100 + 8 * space;
        for (const [i, x] of lines.entries()) {
            g.fillRect(x - 2, top, 3, 4 * space + 2);
            if (rest?.[0] === s && rest[1] === i) {
                g.fillRect(from + 2 * space, top + 1.6 * space, x - from - 4 * space, 0.8 * space);
                from = x + space;
                continue;
            }
            // notes: one high with its stem crossing the whole staff, one low with the stem up, joined by a beam
            const step = (x - from) / 3;
            for (const [k, up] of [[1, false], [2, true]]) {
                const nx = from + k * step;
                const headY = up ? top + 4.5 * space : top - 0.5 * space;
                g.beginPath();
                g.ellipse(nx, headY, 0.62 * space, 0.46 * space, -0.3, 0, 7);
                g.fill();
                g.fillRect(up ? nx + 0.5 * space : nx - 0.6 * space, up ? top - space : top - 0.5 * space, 2, 5.5 * space);
            }
            from = x + space;
        }
    });
    return pixels(canvas);
}

function pixels(canvas) {
    const { width, height } = canvas;
    return { ink: inkOf(canvas.getContext("2d").getImageData(0, 0, width, height).data, width, height), width, height };
}
