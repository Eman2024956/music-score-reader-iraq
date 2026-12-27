// Music Score Studio: the "My scores" library (scores/ folder + scores/index.json), published with the site.
// © 2026 Falah.G.Salieh, Baghdad, Iraq.
/* eslint-disable */
const fs = require("fs");
const path = require("path");

const LIBRARY_DIR = path.resolve(__dirname, "..", "scores");
const INDEX_FILE = path.join(LIBRARY_DIR, "index.json");

function readIndex() {
    try {
        const index = JSON.parse(fs.readFileSync(INDEX_FILE, "utf8"));
        return Array.isArray(index.scores) ? index : { scores: [] };
    } catch (e) {
        return { scores: [] };
    }
}

function slugify(text) {
    const slug = String(text).normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
        .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 80);
    return slug || "score";
}

/**
 * Saves a MusicXML text in the library (replacing a score with the same title) and lists it in index.json.
 * @param {string} xml MusicXML text
 * @param {{title?: string, composer?: string, source?: string}} info
 * @returns the index entry {file, title, composer, source, added}
 */
function addToLibrary(xml, info = {}) {
    fs.mkdirSync(LIBRARY_DIR, { recursive: true });
    const title = (info.title || (info.source || "Score").replace(/\.[^.]+$/, "")).trim();
    const file = slugify(title) + ".musicxml";
    fs.writeFileSync(path.join(LIBRARY_DIR, file), xml, "utf8");
    const index = readIndex();
    const entry = { file, title, composer: info.composer || "", source: info.source || "", added: new Date().toISOString().slice(0, 10) };
    const previous = index.scores.find(s => s.file === file);
    if (previous && previous.publish === false) {
        entry.publish = false; // re-converting keeps a score local-only
    }
    index.scores = index.scores.filter(s => s.file !== file);
    index.scores.push(entry);
    index.scores.sort((a, b) => a.title.localeCompare(b.title));
    fs.writeFileSync(INDEX_FILE, JSON.stringify(index, null, 2) + "\n", "utf8");
    return entry;
}

module.exports = { addToLibrary, readIndex, LIBRARY_DIR };
