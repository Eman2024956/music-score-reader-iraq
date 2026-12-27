// Music Score Studio: running Audiveris (open source optical music recognition) on this computer.
// Shared by the dev server (tools/omr-middleware.js) and the converter command (tools/convert-pdf.mjs).
// © 2026 Falah.G.Salieh, Baghdad, Iraq.
/* eslint-disable */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn, execFileSync } = require("child_process");

const TIMEOUT_MS = 20 * 60 * 1000;

/** The Audiveris executable, or undefined. AUDIVERIS_PATH overrides the usual places. */
function findAudiveris() {
    const candidates = [
        process.env.AUDIVERIS_PATH,
        "/Applications/Audiveris.app/Contents/MacOS/Audiveris",
        path.join(os.homedir(), "Applications/Audiveris.app/Contents/MacOS/Audiveris"),
        "/opt/audiveris/bin/Audiveris",
        "C:\\Program Files\\Audiveris\\Audiveris.exe",
    ].filter(Boolean);
    for (const candidate of candidates) {
        try {
            if (fs.statSync(candidate).isFile()) {
                return candidate;
            }
        } catch (e) {
            // not there
        }
    }
    try {
        return execFileSync(process.platform === "win32" ? "where" : "which", ["audiveris"], { encoding: "utf8" }).trim().split(/\r?\n/)[0] || undefined;
    } catch (e) {
        return undefined;
    }
}

/**
 * Recognizes a PDF/image into MusicXML (.mxl files in outputDir, one per movement).
 * Pages too large for the engine's 20 megapixel limit are read again at a fitting resolution.
 * @param {string} inputPath
 * @param {string} outputDir
 * @param {{onLog?: (text: string) => void, onChild?: (child) => void, isCancelled?: () => boolean}} hooks
 * @returns {Promise<{code: number, files: string[]}>}
 */
async function recognize(inputPath, outputDir, hooks = {}) {
    const executable = findAudiveris();
    if (!executable) {
        throw Object.assign(new Error("Audiveris (the music recognition engine) isn't installed."), { code: "missing-engine" });
    }
    const log = hooks.onLog ?? (() => undefined);
    const isPdf = /\.pdf$/i.test(inputPath);

    const run = pdfResolution => new Promise(resolve => {
        const args = ["-batch"];
        if (pdfResolution) {
            args.push("-constant", `org.audiveris.omr.image.ImageLoading.pdfResolution=${pdfResolution}`);
        }
        args.push("-export", "-output", outputDir, "--", inputPath);
        let tooLargePixels;
        const child = spawn(executable, args, {
            cwd: path.dirname(outputDir),
            env: { ...process.env, JAVA_TOOL_OPTIONS: process.env.JAVA_TOOL_OPTIONS || "-Djava.awt.headless=true" },
        });
        hooks.onChild?.(child);
        const timer = setTimeout(() => child.kill("SIGKILL"), TIMEOUT_MS);
        const onOutput = data => {
            for (const line of String(data).split(/\r?\n/)) {
                const text = line.trim();
                const tooLarge = text.match(/Too large image: ([\d,.]+) pixels/);
                if (tooLarge) {
                    tooLargePixels = Math.max(tooLargePixels || 0, parseInt(tooLarge[1].replace(/[,.]/g, ""), 10));
                    continue;
                }
                if (text && !/^\s*at |No installed OCR|Exception|Exit forced|Caused by/i.test(text) &&
                    /sheet|page|step|transcri|export|book|score|staff|system|measure/i.test(text)) {
                    log(text.replace(/^\S+\s+\[[^\]]*\]\s*\S+\s+\d+\s*\|\s*/, "").slice(0, 300));
                }
            }
        };
        child.stdout.on("data", onOutput);
        child.stderr.on("data", onOutput);
        child.on("error", error => {
            clearTimeout(timer);
            log("Couldn't start Audiveris: " + error.message);
            resolve({ code: -1 });
        });
        child.on("close", code => {
            clearTimeout(timer);
            resolve({ code, tooLargePixels });
        });
    });

    let { code, tooLargePixels } = await run();
    let resolution = 300; // Audiveris' default for PDF pages
    for (let attempt = 0; tooLargePixels && isPdf && attempt < 2 && !hooks.isCancelled?.(); attempt++) {
        resolution = Math.max(72, Math.floor(resolution * Math.sqrt(18e6 / tooLargePixels)));
        log(`Large pages: reading again at ${resolution} dpi…`);
        ({ code, tooLargePixels } = await run(resolution));
    }
    if (tooLargePixels && !isPdf) {
        log("The image is very large (over 20 megapixels): scale it down and try again.");
    }
    const files = listFiles(outputDir).filter(f => /\.(mxl|musicxml|xml)$/i.test(f) && !/META-INF/.test(f))
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    return { code, files };
}

function listFiles(dir) {
    const out = [];
    if (!fs.existsSync(dir)) {
        return out;
    }
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        out.push(...(entry.isDirectory() ? listFiles(full) : [full]));
    }
    return out;
}

module.exports = { findAudiveris, recognize };
