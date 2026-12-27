// Music Score Studio: completes build/ into a static site (e.g. for Vercel), after `npm run build`.
// © 2026 Falah.G.Salieh, Baghdad, Iraq.
//
// The dev server serves demo/ and test/data/ directly; a static host only gets build/. This copies what the page loads:
// the stylesheet, its images, and the sample scores listed in the demo's sample menu.
/* global console, process */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const build = path.join(root, "build");
if (!fs.existsSync(path.join(build, "index.html"))) {
    console.error("[build-site] build/index.html is missing: run `npm run build` first.");
    process.exit(1);
}

const copy = (from, to) => {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.cpSync(from, to, { recursive: true });
};

// stylesheet and images
copy(path.join(root, "demo/demo.css"), path.join(build, "demo.css"));
copy(path.join(root, "demo/resources"), path.join(build, "resources"));
// the orchestra desk: its stylesheet, and the fonts and decoders of pdf.js
copy(path.join(root, "demo/orchestra/orchestra.css"), path.join(build, "orchestra/orchestra.css"));
for (const folder of ["cmaps", "standard_fonts", "wasm", "iccs"]) {
    copy(path.join(root, "node_modules/pdfjs-dist", folder), path.join(build, "pdfjs", folder));
}
// the "My scores" library (scores converted from PDFs with `npm run convert-pdf`). Only scores to publish:
// an entry with "publish": false in scores/index.json (e.g. copyrighted music for your own use) stays on this computer.
const libraryIndex = path.join(root, "scores/index.json");
let libraryCount = 0;
let libraryLocalOnly = 0;
if (fs.existsSync(libraryIndex)) {
    const index = JSON.parse(fs.readFileSync(libraryIndex, "utf8"));
    const all = index.scores ?? [];
    const published = all.filter(s => s.publish !== false && fs.existsSync(path.join(root, "scores", s.file)));
    fs.rmSync(path.join(build, "scores"), { recursive: true, force: true });
    fs.mkdirSync(path.join(build, "scores"), { recursive: true });
    for (const score of published) {
        copy(path.join(root, "scores", score.file), path.join(build, "scores", score.file));
    }
    fs.writeFileSync(path.join(build, "scores/index.json"), JSON.stringify({ ...index, scores: published }, null, 2) + "\n");
    libraryCount = published.length;
    libraryLocalOnly = all.length - published.length;
}

// the sample scores of the demo's menu (`samples = { "Name": "file.xml", ... }` in demo/index.js)
const demoScript = fs.readFileSync(path.join(root, "demo/index.js"), "utf8");
const files = new Set([...demoScript.matchAll(/:\s*"([^"/]+\.(?:xml|musicxml|mxl))"/g)].map(m => m[1]));
let copied = 0;
const missing = [];
for (const file of files) {
    const source = [path.join(root, "test/data", file), path.join(root, "demo", file)].find(f => fs.existsSync(f));
    if (source) {
        copy(source, path.join(build, file));
        copied++;
    } else {
        missing.push(file);
    }
}

// the bundle size report isn't part of the site
fs.rmSync(path.join(build, "statistics.html"), { force: true });

console.log(`[build-site] build/ is ready: demo.css, resources/, ${copied} sample scores and ${libraryCount} in My scores` +
    (libraryLocalOnly ? ` (${libraryLocalOnly} kept local: "publish": false)` : "") +
    (missing.length ? ` (not found: ${missing.join(", ")})` : "") + ".");
