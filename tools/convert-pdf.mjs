// Music Score Studio: convert PDF / scanned sheet music into the "My scores" library, which is published with the site.
// © 2026 Falah.G.Salieh, Baghdad, Iraq.
//
//   npm run convert-pdf -- "path/to/score.pdf" ["another.pdf" ...]
//
// Recognizes each file with Audiveris (installed on this computer), tidies the result (title, instrument sounds) and
// saves it as scores/<title>.musicxml, listed in scores/index.json. Deploy afterwards to publish the library.
/* global console, process */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import JSZip from "jszip";
import { tidyRecognizedXml, scoreInfo } from "../demo/RecognizedScore.js";

const require = createRequire(import.meta.url);
const { recognize, findAudiveris } = require("./omr-engine.js");
const { addToLibrary, LIBRARY_DIR } = require("./score-library.js");

const inputs = process.argv.slice(2);
if (inputs.length === 0) {
    console.log('Usage: npm run convert-pdf -- "score.pdf" ["more.pdf" ...]   (PDF, PNG, JPG or TIFF of printed sheet music)');
    process.exit(1);
}
if (!findAudiveris()) {
    console.error("Audiveris isn't installed: get it from https://github.com/Audiveris/audiveris/releases");
    process.exit(1);
}

let failures = 0;
for (const input of inputs) {
    const inputPath = path.resolve(input);
    const name = path.basename(inputPath);
    if (!fs.existsSync(inputPath)) {
        console.error(`✗ ${name}: file not found`);
        failures++;
        continue;
    }
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "mss-convert-"));
    // a plain file name for the engine (its output is named after it)
    const safeInput = path.join(workDir, name.replace(/[^\p{L}\p{N}._ -]+/gu, "_"));
    fs.copyFileSync(inputPath, safeInput);
    const outputDir = path.join(workDir, "out");
    fs.mkdirSync(outputDir);
    const started = Date.now();
    console.log(`… ${name}: recognizing (about 10–30 s per page)`);
    try {
        const { code, files } = await recognize(safeInput, outputDir, {
            onLog: text => {
                if (/^Score .* exported|Large pages|sheet#\d+.*(transcri|export)/i.test(text)) {
                    console.log("   " + text);
                }
            },
        });
        if (files.length === 0) {
            console.error(`✗ ${name}: no music recognized (code ${code}). Is it printed sheet music with clear staff lines?`);
            failures++;
            continue;
        }
        for (const [i, file] of files.entries()) {
            let xml;
            const bytes = fs.readFileSync(file);
            if (bytes[0] === 0x50 && bytes[1] === 0x4b) { // .mxl (zip)
                const zip = await JSZip.loadAsync(bytes);
                const container = await zip.file("META-INF/container.xml")?.async("string");
                const rootPath = container?.match(/full-path="([^"]+)"/)?.[1];
                const root = (rootPath && zip.file(rootPath)) || zip.file(/^(?!META-INF).*\.(musicxml|xml)$/i)[0];
                xml = await root.async("string");
            } else {
                xml = bytes.toString("utf8");
            }
            xml = tidyRecognizedXml(xml, name);
            const info = scoreInfo(xml);
            const title = files.length > 1 ? `${info.title || name.replace(/\.[^.]+$/, "")} (${i + 1})` : info.title;
            const entry = addToLibrary(xml, { title, composer: info.composer, source: name });
            const measures = (xml.match(/<measure\b/g) ?? []).length;
            console.log(`✓ ${name} → scores/${entry.file}  “${entry.title}”${entry.composer ? " · " + entry.composer : ""} · ` +
                `${measures} measures (all parts) · ${Math.round((Date.now() - started) / 1000)} s`);
        }
    } catch (e) {
        console.error(`✗ ${name}: ${e.message}`);
        failures++;
    } finally {
        fs.rmSync(workDir, { recursive: true, force: true });
    }
}
console.log(`\nLibrary: ${LIBRARY_DIR}. Open the site to check the scores under “My scores”, then deploy to publish them.`);
process.exit(failures ? 1 : 0);
