// Music Score Studio: PDF / scan to MusicXML (optical music recognition) for the dev server.
// © 2026 Falah.G.Salieh, Baghdad, Iraq.
//
// Runs Audiveris (https://github.com/Audiveris/audiveris, open source OMR) on this machine:
//   GET  /api/omr/status           -> {available, path}
//   POST /api/omr?name=<file name> (body: the PDF/image bytes)
//        -> streamed NDJSON lines: {type:"log", text}, then {type:"result", files:[{name, mxlBase64}]} or {type:"error", message}
//   POST /api/library?source=<file name> (body: MusicXML text) -> saves it in the "My scores" library (scores/), {entry}
// Set AUDIVERIS_PATH to use an Audiveris executable at another place. Local use only (the dev server).
/* eslint-disable */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { findAudiveris, recognize } = require("./omr-engine");

const MAX_UPLOAD_BYTES = 120 * 1024 * 1024;
const ALLOWED = /\.(pdf|png|jpe?g|tiff?|bmp|gif)$/i;

let busy = false;

function readBody(req, res, limit, onDone) {
    const chunks = [];
    let size = 0;
    let aborted = false;
    req.on("data", chunk => {
        size += chunk.length;
        if (size > limit) {
            aborted = true;
            res.status(413).json({ type: "error", message: `The file is too large (${Math.round(limit / 1048576)} MB at most).` });
            req.destroy();
            return;
        }
        chunks.push(chunk);
    });
    req.on("end", () => {
        if (!aborted) {
            onDone(Buffer.concat(chunks));
        }
    });
}

/** Adds CORS + Private Network Access headers so a deployed HTTPS site (e.g. Vercel) can call this local engine. */
function applyLocalCors(req, res) {
    const origin = req.headers.origin;
    res.setHeader("Access-Control-Allow-Origin", origin || "*");
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    if (req.headers["access-control-request-private-network"] === "true") {
        res.setHeader("Access-Control-Allow-Private-Network", "true");
    }
}

/** Adds the routes to webpack-dev-server (devServer.setupMiddlewares). */
function setupOmrMiddleware(middlewares, devServer) {
    const app = devServer.app;

    app.use(["/api/omr", "/api/library"], (req, res, next) => {
        applyLocalCors(req, res);
        if (req.method === "OPTIONS") {
            res.sendStatus(204);
            return;
        }
        next();
    });

    app.get("/api/omr/status", (req, res) => {
        const executable = findAudiveris();
        res.json({ available: !!executable, path: executable || null, busy });
    });

    app.post("/api/omr", (req, res) => {
        if (!findAudiveris()) {
            res.status(503).json({ type: "error", code: "missing-engine", message: "Audiveris (the music recognition engine) isn't installed." });
            return;
        }
        if (busy) {
            res.status(429).json({ type: "error", message: "Another score is being recognized. Try again when it's done." });
            return;
        }
        const originalName = String(req.query.name || "score.pdf");
        if (!ALLOWED.test(originalName)) {
            res.status(415).json({ type: "error", message: "Upload a PDF or an image (PNG, JPG, TIFF)." });
            return;
        }
        // a safe file name for the engine (its output files are named after it)
        const baseName = path.basename(originalName).replace(/[^\p{L}\p{N}._ -]+/gu, "_").slice(0, 100) || "score.pdf";

        readBody(req, res, MAX_UPLOAD_BYTES, body => {
            busy = true;
            const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "mss-omr-"));
            const inputPath = path.join(workDir, baseName);
            const outputDir = path.join(workDir, "out");
            fs.mkdirSync(outputDir);
            fs.writeFileSync(inputPath, body);

            res.writeHead(200, { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-cache", "X-Accel-Buffering": "no" });
            const send = obj => {
                if (!res.writableEnded) {
                    res.write(JSON.stringify(obj) + "\n");
                }
            };
            send({ type: "log", text: `Received ${baseName} (${(body.length / 1048576).toFixed(1)} MB). Starting recognition…` });

            let child;
            let cancelled = false;
            res.on("close", () => { // the browser cancelled: stop the engine
                if (!res.writableEnded) {
                    cancelled = true;
                    child?.kill("SIGKILL");
                }
            });
            recognize(inputPath, outputDir, {
                onLog: text => send({ type: "log", text }),
                onChild: c => {
                    child = c;
                },
                isCancelled: () => cancelled,
            }).then(({ code, files }) => {
                if (cancelled) {
                    return;
                }
                if (files.length === 0) {
                    send({ type: "error", message: code === 0
                        ? "No music was recognized in this file. Is it printed sheet music (not handwritten), with clear staff lines?"
                        : `The recognition failed (code ${code}).` });
                } else {
                    send({ type: "result", files: files.map(f => ({
                        name: path.relative(outputDir, f),
                        mxlBase64: fs.readFileSync(f).toString("base64"),
                    })) });
                }
            }).catch(e => send({ type: "error", message: e.message })).finally(() => {
                busy = false;
                res.end();
                fs.rm(workDir, { recursive: true, force: true }, () => undefined);
            });
        });
    });

    // "Add to My scores": saves a (recognized) score in the library that is published with the site
    app.post("/api/library", (req, res) => {
        readBody(req, res, 30 * 1024 * 1024, async body => {
            try {
                const xml = body.toString("utf8");
                if (!/<score-partwise\b/.test(xml)) {
                    res.status(400).json({ message: "Only MusicXML (score-partwise) can be added." });
                    return;
                }
                const { scoreInfo } = await import("../demo/RecognizedScore.js");
                const { addToLibrary } = require("./score-library");
                const info = scoreInfo(xml);
                const entry = addToLibrary(xml, { ...info, source: String(req.query.source || "") });
                res.json({ entry });
            } catch (e) {
                res.status(500).json({ message: e.message });
            }
        });
    });

    return middlewares;
}

module.exports = { setupOmrMiddleware, findAudiveris };
