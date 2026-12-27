/**
 * Orchestra desk: shows the pages of a PDF part (pdf.js), with an SVG layer on each page for the marks.
 * © 2026 Falah.G.Salieh, Baghdad, Iraq.
 */
import * as pdfjs from "pdfjs-dist/legacy/webpack.mjs";
import { PAGE_WIDTH, applyPrintedNumbers, detectSystems, inkOf } from "./bars.js";
import { svg } from "./marks.js";

// on pages wider than A4 (595 points), staff lines would be thinner than a pixel at 1600
const detectionWidth = points => (points > 650 ? 2400 : 1600);
// one worker for all PDFs: if each document made its own from the shared port, closing one would end the next one's worker too
const worker = pdfjs.PDFWorker.create({ port: pdfjs.GlobalWorkerOptions.workerPort });

export class Viewer {
    constructor(scroller, { onDrawPage, onScroll }) {
        this.scroller = scroller;
        this.onDrawPage = onDrawPage;
        this.pages = [];
        this.zoom = "width";
        this.generation = 0;
        this.observer = new IntersectionObserver(entries => {
            for (const entry of entries) {
                const page = this.pages[entry.target.dataset.page];
                if (page?.element === entry.target) {
                    page.near = entry.isIntersecting;
                    this.paint(page);
                }
            }
        }, { root: scroller, rootMargin: "120% 0px" });
        new ResizeObserver(() => requestAnimationFrame(() => this.layout())).observe(scroller);
        scroller.addEventListener("scroll", () => onScroll(), { passive: true });
    }

    /** Opens a PDF. Returns false if another one was opened in the meantime. */
    async open(url) {
        const generation = ++this.generation;
        this.clear();
        const task = pdfjs.getDocument({
            url, worker, cMapUrl: "/pdfjs/cmaps/", cMapPacked: true, standardFontDataUrl: "/pdfjs/standard_fonts/", wasmUrl: "/pdfjs/wasm/", iccUrl: "/pdfjs/iccs/",
        });
        const doc = await task.promise;
        const proxies = await Promise.all(Array.from({ length: doc.numPages }, (_, i) => doc.getPage(i + 1)));
        if (generation !== this.generation) {
            task.destroy();
            return false;
        }
        this.task = task;
        this.pages = proxies.map((proxy, index) => {
            const viewport = proxy.getViewport({ scale: 1 });
            const height = PAGE_WIDTH * viewport.height / viewport.width;
            const element = document.createElement("div");
            element.className = "page";
            element.dataset.page = index;
            const layer = svg("svg", { viewBox: `0 0 ${PAGE_WIDTH} ${height}`, class: "layer" });
            element.append(layer);
            this.scroller.append(element);
            return { index, proxy, height, element, layer, near: false, paintedWidth: 0 };
        });
        this.layout();
        this.scroller.scrollTop = 0;
        this.pages.forEach(page => {
            this.onDrawPage(page);
            this.observer.observe(page.element);
        });
        return true;
    }

    clear() {
        this.pages.forEach(page => {
            this.observer.unobserve(page.element);
            page.rendering?.cancel();
            page.element.remove();
        });
        this.pages = [];
        this.task?.destroy();
        this.task = undefined;
    }

    setZoom(zoom) {
        this.zoom = zoom;
        this.layout();
    }

    get pageWidth() {
        return this.pages[0]?.element.offsetWidth ?? 0;
    }

    layout() {
        if (this.pages.length === 0 || this.scroller.clientWidth === 0) {
            return;
        }
        const here = this.position();
        const available = this.scroller.clientWidth - 24;
        for (const page of this.pages) {
            const fitPage = (this.scroller.clientHeight - 24) * PAGE_WIDTH / page.height;
            const width = this.zoom === "width" ? Math.min(available, 1500) : this.zoom === "page" ? Math.min(available, fitPage) : this.zoom;
            page.width = Math.round(width);
            page.element.style.width = `${page.width}px`;
            page.element.style.height = `${Math.round(width * page.height / PAGE_WIDTH)}px`;
            this.paint(page);
        }
        if (here) {
            this.scroller.scrollTop = here.page.element.offsetTop + here.part * here.page.element.offsetHeight;
        }
    }

    /** The page at the top of the window, and how far into it. */
    position() {
        const top = this.scroller.scrollTop;
        const page = this.pages.find(p => p.element.offsetTop + p.element.offsetHeight > top + 1);
        return page && page.element.offsetHeight ? { page, part: (top - page.element.offsetTop) / page.element.offsetHeight } : undefined;
    }

    /** Draws the pages near the window; far ones give their memory back (tablets have little). */
    async paint(page) {
        if (!page.near) {
            page.rendering?.cancel();
            page.canvas?.remove();
            page.canvas = undefined;
            page.paintedWidth = 0;
            return;
        }
        if (page.paintedWidth === page.width) {
            return;
        }
        page.paintedWidth = page.width;
        page.rendering?.cancel();
        const density = Math.min(window.devicePixelRatio || 1, 2.5);
        const canvas = document.createElement("canvas");
        try {
            await this.render(page, canvas, Math.min(page.width * density, 4000), task => {
                page.rendering = task;
            });
            page.canvas?.remove();
            page.canvas = canvas;
            page.element.prepend(canvas);
        } catch (e) {
            if (e.name !== "RenderingCancelledException") {
                console.error("[orchestra] page", page.index + 1, e);
            }
        }
    }

    async render(page, canvas, width, onTask, intent = "display") {
        const viewport = page.proxy.getViewport({ scale: width / page.proxy.getViewport({ scale: 1 }).width });
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        const task = page.proxy.render({ canvas, viewport, intent });
        onTask?.(task);
        await task.promise;
    }

    /** Finds the bars of all pages. */
    async detectBars() {
        const generation = this.generation;
        const systems = [];
        const words = [];
        for (const page of this.pages) {
            const canvas = document.createElement("canvas");
            await this.render(page, canvas, detectionWidth(page.proxy.getViewport({ scale: 1 }).width), undefined, "print"); // "display" waits for animation frames, which stop in a background tab
            const { width, height } = canvas;
            const pixels = canvas.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, width, height).data;
            systems.push(...detectSystems(inkOf(pixels, width, height), width, height).map(s => ({ page: page.index, ...s })));
            canvas.width = 0;
            const viewport = page.proxy.getViewport({ scale: PAGE_WIDTH / page.proxy.getViewport({ scale: 1 }).width });
            for (const item of (await page.proxy.getTextContent()).items) {
                const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
                words.push({ page: page.index, x, y, str: item.str });
            }
            await new Promise(resolve => setTimeout(resolve)); // keep the page responsive
            if (generation !== this.generation) {
                return undefined;
            }
        }
        applyPrintedNumbers(systems, words);
        return { systems };
    }

    /** Scrolls so that y (page units) of a page is in the upper third. */
    show(pageIndex, y, smooth = true) {
        const page = this.pages[pageIndex];
        if (page) {
            this.scroller.scrollTo({
                top: page.element.offsetTop + y / page.height * page.element.offsetHeight - this.scroller.clientHeight * 0.3,
                behavior: smooth ? "smooth" : "auto",
            });
        }
    }

    /** Turns forward (1) or back (-1). Returns false at the end or start of the part. */
    turn(direction) {
        const { scrollTop, clientHeight, scrollHeight } = this.scroller;
        if (direction > 0 ? scrollTop + clientHeight >= scrollHeight - 4 : scrollTop <= 4) {
            return false;
        }
        const pageHeight = this.pages[0]?.element.offsetHeight ?? 0;
        let top = scrollTop + direction * clientHeight * 0.85;
        if (pageHeight <= clientHeight) { // whole pages fit: go page by page
            const tops = this.pages.map(p => p.element.offsetTop - 12);
            top = direction > 0 ? tops.find(t => t > scrollTop + 4) ?? scrollHeight : tops.findLast(t => t < scrollTop - 4) ?? 0;
        }
        this.scroller.scrollTo({ top, behavior: "auto" });
        return true;
    }

    /** The page as a picture with its marks, for the PDF export. */
    async picture(page, width = 1800) {
        const canvas = document.createElement("canvas");
        await this.render(page, canvas, width, undefined, "print");
        const layer = page.layer.cloneNode(true);
        layer.querySelectorAll(".guide").forEach(e => e.remove());
        layer.setAttribute("xmlns", "http://www.w3.org/2000/svg");
        layer.setAttribute("width", canvas.width);
        layer.setAttribute("height", canvas.height);
        const image = new Image();
        image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(layer));
        await image.decode();
        canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
        return canvas;
    }
}
