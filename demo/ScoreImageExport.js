// Music Score Studio. © 2026 Falah.G.Salieh, Baghdad, Iraq.
import JSZip from "jszip";
import { downloadBlob, fileNameFor } from "./AudioExport";

/**
 * Exports every rendered page of the score as a PNG image, packed in one ZIP file
 * ("<title> - page 01.png", ...). Works with the SVG backend (each page is rasterized) and the canvas backend.
 * With the "endless" page format the score is one tall page.
 *
 * @param {import("../src/OpenSheetMusicDisplay/OpenSheetMusicDisplay").OpenSheetMusicDisplay} osmd
 * @param {{scale?: number, background?: string, onProgress?: (done: number, total: number) => void}} options
 *   scale: pixel density (default 2, about 200 dpi on A4); background: page color (default white).
 * @returns {Promise<{pages: number, bytes: number}>}
 */
export async function exportScorePngZip(osmd, options = {}) {
    // the pages are drawn at the current zoom: scale relative to 100% zoom, so the image size doesn't depend on it
    const scale = (options.scale ?? 2) / (osmd.Zoom > 0 ? osmd.Zoom : 1);
    const background = options.background ?? "#ffffff";
    osmd.renderRemaining?.(); // finish an incremental render: export all pages, not only the ones scrolled to
    const backends = osmd.Drawer?.Backends ?? [];
    if (backends.length === 0) {
        throw new Error("No rendered score to export.");
    }
    const title = osmd.Sheet?.TitleString || "score";
    const baseName = fileNameFor(title, "").replace(/\.$/, "");
    const zip = new JSZip();
    const digits = Math.max(2, String(backends.length).length);
    // hide the cursor, so it isn't drawn into the images (canvas backend) and restore it afterwards
    const cursor = osmd.cursor;
    const cursorWasShown = cursor && !cursor.Hidden;
    cursor?.hide();
    try {
        for (let i = 0; i < backends.length; i++) {
            const backend = backends[i];
            const svg = backend.getSvgElement?.();
            const blob = svg ? await svgToPng(svg, scale, background) : await canvasToPng(backend.getCanvas(), background);
            zip.file(`${baseName} - page ${String(i + 1).padStart(digits, "0")}.png`, blob);
            options.onProgress?.(i + 1, backends.length);
        }
    } finally {
        if (cursorWasShown) {
            cursor.show();
        }
    }
    zip.file("README.txt", `${title}\n${backends.length} page(s), PNG at ${options.scale ?? 2}x.\nExported with Music Score Studio.\n` +
        "© 2026 Falah.G.Salieh, Baghdad, Iraq.\n");
    const zipBlob = await zip.generateAsync({ type: "blob", compression: "STORE" }); // PNG is already compressed
    downloadBlob(zipBlob, baseName + " - PNG pages.zip");
    return { pages: backends.length, bytes: zipBlob.size };
}

/** Rasterizes an SVG element (as the browser draws it) to a PNG blob. */
async function svgToPng(svg, scale, background) {
    const box = svg.getBoundingClientRect();
    const width = Math.ceil(parseFloat(svg.getAttribute("width")) || box.width);
    const height = Math.ceil(parseFloat(svg.getAttribute("height")) || box.height);
    const clone = svg.cloneNode(true);
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    clone.setAttribute("width", String(width));
    clone.setAttribute("height", String(height));
    const xml = new XMLSerializer().serializeToString(clone);
    const url = URL.createObjectURL(new Blob([xml], { type: "image/svg+xml;charset=utf-8" }));
    try {
        const image = await new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error("Couldn't draw a score page as an image."));
            img.src = url;
        });
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(width * scale);
        canvas.height = Math.round(height * scale);
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = background;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        return await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
    } finally {
        URL.revokeObjectURL(url);
    }
}

/** A PNG blob of a canvas backend's page, on the page background. */
async function canvasToPng(source, background) {
    const canvas = document.createElement("canvas");
    canvas.width = source.width;
    canvas.height = source.height;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(source, 0, 0);
    return new Promise(resolve => canvas.toBlob(resolve, "image/png"));
}
