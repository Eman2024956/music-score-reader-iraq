// Music Score Studio. © 2026 Falah.G.Salieh, Baghdad, Iraq.
import { sourceToXml } from "./editor/ScoreEditor";
import { tidyRecognizedXml } from "./RecognizedScore";

const ACCEPT = ".pdf,.png,.jpg,.jpeg,.tif,.tiff,.bmp";
const isScoreImage = file => /\.(pdf|png|jpe?g|tiff?|bmp)$/i.test(file?.name ?? "");
const DEFAULT_LOCAL_ENGINE = "http://localhost:8000";
const ENGINE_STORAGE_KEY = "mss_local_omr_url";

function isLocalHost() {
    return /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
}

function normalizeUrl(url) {
    return String(url || "").trim().replace(/\/+$/, "");
}

function getSavedEngineUrl() {
    try {
        return normalizeUrl(localStorage.getItem(ENGINE_STORAGE_KEY)) || DEFAULT_LOCAL_ENGINE;
    } catch (e) {
        return DEFAULT_LOCAL_ENGINE;
    }
}

function saveEngineUrl(url) {
    try {
        if (url) {
            localStorage.setItem(ENGINE_STORAGE_KEY, url);
        } else {
            localStorage.removeItem(ENGINE_STORAGE_KEY);
        }
    } catch (e) {
        // ignore storage errors
    }
}

function downloadXmlFile(filename, xml) {
    const blob = new Blob([xml], { type: "application/vnd.recordare.musicxml+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function scoreFilename(score) {
    const base = (score?.name || score?.source || "score")
        .replace(/\.[^.]+$/, "")
        .replace(/[^\p{L}\p{N}._ -]+/gu, "-")
        .replace(/^-+|-+$/g, "") || "score";
    return `${base}.musicxml`;
}

/**
 * "Open PDF / scan": sends a PDF (or photo/scan) of printed sheet music to the local recognition service
 * (Audiveris, see tools/omr-middleware.js), opens the recognized MusicXML like any score (so it plays and can be edited),
 * keeps the original next to it for checking the result, and lets the user download or save the MusicXML for Vercel.
 *
 * When opened on a deployed site (e.g. Vercel), it automatically connects to the local engine on your computer
 * (default http://localhost:8000, configurable right in the dialog) so conversion happens 100% locally.
 *
 * @param {{openScore: (xml: string) => Promise<void>, edit: () => void, play: () => void, libraryChanged: () => Promise<void>}} hooks
 */
export function setupPdfImport(hooks) {
    // header button, next to "Open file..."
    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "ui button";
    openBtn.id = "open-pdf-btn";
    openBtn.title = "Convert a PDF or photo/scan of sheet music locally into MusicXML, then open, download, or publish to Vercel";
    openBtn.innerHTML = '<i class="file pdf outline icon"></i>PDF / scan…';
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ACCEPT;
    input.hidden = true;
    document.getElementById("open-file-btn")?.after(openBtn, input);
    openBtn.onclick = () => input.click();
    input.onchange = () => {
        const file = input.files[0];
        input.value = "";
        if (file) {
            recognize(file);
        }
    };

    // dropping a PDF/image anywhere on the page (the demo's own drop handler takes MusicXML files)
    window.addEventListener("dragover", e => {
        if ([...(e.dataTransfer?.items ?? [])].some(i => i.kind === "file")) {
            e.preventDefault();
        }
    }, true);
    window.addEventListener("drop", e => {
        const file = e.dataTransfer?.files?.[0];
        if (isScoreImage(file)) {
            e.preventDefault();
            e.stopImmediatePropagation();
            recognize(file);
        }
    }, true);

    // progress / result dialog
    const dialog = document.createElement("dialog");
    dialog.className = "editor-dialog pdf-dialog";
    dialog.innerHTML = `
      <div class="pdf-dialog-body">
        <div class="pdf-head">
          <div>
            <h2>PDF → MusicXML Studio</h2>
            <p class="pdf-file"></p>
          </div>
          <span class="pdf-engine-badge" data-state="checking">Checking…</span>
        </div>

        <div class="pdf-steps" aria-label="Conversion workflow">
          <div class="pdf-step" data-step="upload"><span class="pdf-step-num">1</span><span>Select PDF</span></div>
          <div class="pdf-step" data-step="convert"><span class="pdf-step-num">2</span><span>Convert Locally</span></div>
          <div class="pdf-step" data-step="publish"><span class="pdf-step-num">3</span><span>MusicXML / Vercel</span></div>
        </div>

        <div class="pdf-connect" hidden>
          <p class="pdf-connect-title">Connect your local converter</p>
          <p class="pdf-connect-desc">
            Start the local Audiveris engine on your computer so this PDF is converted locally — never uploaded to a third-party server.
          </p>
          <div class="pdf-cmd-row">
            <code>npm start</code>
            <button type="button" data-act="copy-cmd" class="pdf-mini-btn">Copy</button>
          </div>
          <div class="pdf-url-row">
            <label for="pdf-engine-url">Local engine URL</label>
            <div class="pdf-url-controls">
              <input id="pdf-engine-url" type="url" spellcheck="false" placeholder="http://localhost:8000" value="${DEFAULT_LOCAL_ENGINE}">
              <button type="button" data-act="retry" class="primary pdf-mini-btn">Connect &amp; Convert</button>
            </div>
          </div>
          <p class="pdf-connect-hint">
            Tip: if your browser blocks local HTTP calls from an HTTPS Vercel site, allow <b>Local network / Insecure content</b> for this site,
            or open <a href="${DEFAULT_LOCAL_ENGINE}" target="_blank" rel="noopener">${DEFAULT_LOCAL_ENGINE}</a> directly.
          </p>
        </div>

        <div class="pdf-progress"><span></span></div>
        <p class="pdf-status" aria-live="polite"></p>
        <pre class="pdf-log"></pre>

        <div class="pdf-result" hidden>
          <label class="pdf-movement" hidden>Movement <select></select></label>
          <div class="pdf-publish-box" hidden>
            <div class="pdf-publish-title">Ready to publish to Vercel</div>
            <p class="pdf-publish-desc">Saved into your local <code>scores/</code> library as <b class="pdf-saved-file"></b>. Run this command to deploy it to your Vercel site:</p>
            <div class="pdf-cmd-row">
              <code class="pdf-deploy-cmd">npx vercel --prod</code>
              <button type="button" data-act="copy-deploy" class="pdf-mini-btn">Copy</button>
            </div>
          </div>
          <p class="pdf-note">Music recognition isn't perfect: compare with the original (shown on the right) and fix any wrong notes with <b>Edit score</b>.</p>
        </div>

        <div class="dlg-actions">
          <button type="button" data-act="cancel">Cancel</button>
          <button type="button" data-act="download" hidden title="Download the converted MusicXML file to your computer">↓ Download MusicXML</button>
          <button type="button" data-act="library" hidden title="Save this MusicXML in your local scores/ library for Vercel deployment">＋ Save for Vercel</button>
          <button type="button" data-act="edit" class="primary" hidden>✎ Edit score</button>
          <button type="button" data-act="play" class="primary" hidden>▶ Play</button>
        </div>
      </div>`;
    document.body.appendChild(dialog);
    const $ = selector => dialog.querySelector(selector);
    const urlInput = $("#pdf-engine-url");
    urlInput.value = getSavedEngineUrl();

    // the original, next to the score
    const panel = document.createElement("aside");
    panel.id = "pdfPanel";
    panel.hidden = true;
    panel.innerHTML = `<div class="pdf-panel-bar"><span class="pdf-panel-title">Original</span>
        <button type="button" class="pdf-panel-close" aria-label="Close the original">✕</button></div><div class="pdf-panel-view"></div>`;
    document.body.appendChild(panel);
    panel.querySelector(".pdf-panel-close").onclick = () => showOriginal(undefined);
    const originalBtn = document.createElement("button");
    originalBtn.type = "button";
    originalBtn.className = "ui button";
    originalBtn.id = "show-original-btn";
    originalBtn.hidden = true;
    originalBtn.innerHTML = '<i class="columns icon"></i>Original';
    originalBtn.title = "Show the original PDF/scan next to the score";
    openBtn.after(originalBtn);
    let originalUrl;
    let originalFile;
    originalBtn.onclick = () => showOriginal(panel.hidden ? originalFile : undefined);

    function showOriginal(file) {
        const view = panel.querySelector(".pdf-panel-view");
        if (!file) {
            panel.hidden = true;
            document.body.classList.remove("has-pdf-panel");
            window.dispatchEvent(new Event("resize")); // the score takes the full width again
            return;
        }
        if (!originalUrl) {
            originalUrl = URL.createObjectURL(file);
        }
        panel.querySelector(".pdf-panel-title").textContent = file.name;
        view.innerHTML = /\.pdf$/i.test(file.name)
            ? `<iframe title="Original sheet music" src="${originalUrl}#view=FitH"></iframe>`
            : `<img alt="Original sheet music" src="${originalUrl}">`;
        panel.hidden = false;
        document.body.classList.add("has-pdf-panel");
        window.dispatchEvent(new Event("resize")); // OSMD re-renders the score to the narrower width
    }

    let controller;
    let timer;
    let lastFile;
    let activeEngineBase = ""; // "" means same-origin
    let recognized = []; // {name, xml, source} of the last recognition
    let currentIndex = 0;

    function setBadge(state, label) {
        const badge = $(".pdf-engine-badge");
        badge.dataset.state = state;
        badge.textContent = label;
    }

    function setSteps(activeIndex) {
        dialog.querySelectorAll(".pdf-step").forEach((el, idx) => {
            el.classList.toggle("done", idx < activeIndex);
            el.classList.toggle("active", idx === activeIndex);
        });
    }

    async function copyText(text, btn) {
        try {
            await navigator.clipboard.writeText(text);
            const prev = btn.textContent;
            btn.textContent = "Copied";
            setTimeout(() => {
                btn.textContent = prev;
            }, 1400);
        } catch (e) {
            btn.textContent = "Select & copy";
        }
    }

    async function probeEngine(baseUrl) {
        const target = baseUrl ? `${baseUrl}/api/omr/status` : "/api/omr/status";
        const timeout = new AbortController();
        const id = setTimeout(() => timeout.abort(), 3500);
        try {
            const response = await fetch(target, { signal: timeout.signal });
            if (!response.ok) {
                return undefined;
            }
            const json = await response.json();
            return typeof json === "object" && json !== null ? json : undefined;
        } catch (e) {
            return undefined;
        } finally {
            clearTimeout(id);
        }
    }

    async function addToLibrary(button) {
        const score = recognized[currentIndex];
        if (!score) {
            return;
        }
        button.disabled = true;
        try {
            const endpoint = activeEngineBase
                ? `${activeEngineBase}/api/library?source=${encodeURIComponent(score.source)}`
                : `/api/library?source=${encodeURIComponent(score.source)}`;
            const response = await fetch(endpoint, {
                method: "POST", body: score.xml, headers: { "Content-Type": "application/xml" },
            });
            const body = await response.json();
            if (!response.ok) {
                throw new Error(body.message || response.statusText);
            }
            button.textContent = "✓ Saved for Vercel";
            $(".pdf-saved-file").textContent = `scores/${body.entry.file}`;
            $(".pdf-publish-box").hidden = false;
            $(".pdf-status").textContent = activeEngineBase
                ? `Saved to your local library as scores/${body.entry.file}. Deploy with Vercel to publish it live.`
                : `Saved as scores/${body.entry.file}. Deploy the site to publish it.`;
            await hooks.libraryChanged?.();
        } catch (e) {
            button.disabled = false;
            $(".pdf-status").textContent = "Couldn't save to My scores: " + e.message;
        }
    }

    dialog.addEventListener("click", e => {
        const btn = e.target.closest("button");
        const act = btn?.dataset.act;
        if (act === "cancel") {
            controller?.abort();
            dialog.close();
        } else if (act === "edit") {
            dialog.close();
            hooks.edit();
        } else if (act === "play") {
            dialog.close();
            hooks.play();
        } else if (act === "download") {
            const score = recognized[currentIndex];
            if (score) {
                downloadXmlFile(scoreFilename(score), score.xml);
                $(".pdf-status").textContent = `Downloaded ${scoreFilename(score)}. You can open it anytime with Open file…`;
            }
        } else if (act === "library") {
            addToLibrary(btn);
        } else if (act === "copy-cmd") {
            copyText("npm start", btn);
        } else if (act === "copy-deploy") {
            copyText($(".pdf-deploy-cmd").textContent, btn);
        } else if (act === "retry") {
            const nextUrl = normalizeUrl(urlInput.value) || DEFAULT_LOCAL_ENGINE;
            urlInput.value = nextUrl;
            saveEngineUrl(nextUrl);
            if (lastFile) {
                recognize(lastFile, nextUrl);
            }
        }
    });
    dialog.addEventListener("close", () => {
        clearInterval(timer);
    });

    function setPhase(status, { done = false, error = false, showConnect = false } = {}) {
        $(".pdf-status").textContent = status;
        $(".pdf-status").classList.toggle("error", error);
        $(".pdf-progress").hidden = done || error || showConnect;
        $(".pdf-connect").hidden = !showConnect;
        $('[data-act="cancel"]').textContent = done || error || showConnect ? "Close" : "Cancel";
        $('[data-act="download"]').hidden = !done;
        $('[data-act="edit"]').hidden = !done;
        $('[data-act="library"]').hidden = !done;
        $('[data-act="play"]').hidden = !done;
        $(".pdf-result").hidden = !done;
        if (!done) {
            $(".pdf-publish-box").hidden = true;
        }
    }

    async function recognize(file, preferredLocalUrl) {
        if (!isScoreImage(file)) {
            alert("Choose a PDF or an image (PNG, JPG, TIFF) of printed sheet music.");
            return;
        }
        lastFile = file;
        controller?.abort();
        controller = new AbortController();
        $(".pdf-file").textContent = `${file.name} · ${(file.size / 1048576).toFixed(2)} MB`;
        $(".pdf-log").textContent = "";
        $(".pdf-movement").hidden = true;
        setSteps(1);
        setBadge("checking", "Checking engine…");
        setPhase("Checking for the local recognition engine…");
        if (!dialog.open) {
            dialog.showModal();
        }

        // 1. Try same-origin first (works on localhost dev server or if a remote OMR proxy is mounted)
        let status;
        activeEngineBase = "";
        if (!preferredLocalUrl) {
            status = await probeEngine("");
        }

        // 2. On a deployed site (e.g. Vercel), automatically connect to the user's local engine URL
        if (!status) {
            const candidate = normalizeUrl(preferredLocalUrl || urlInput.value || getSavedEngineUrl() || DEFAULT_LOCAL_ENGINE);
            if (!isLocalHost() || preferredLocalUrl) {
                setPhase(`Connecting to local converter at ${candidate}…`);
                status = await probeEngine(candidate);
                if (status) {
                    activeEngineBase = candidate;
                    saveEngineUrl(candidate);
                }
            }
        }

        if (!status) {
            setBadge("offline", "Local engine offline");
            setSteps(0);
            if (!isLocalHost()) {
                setPhase("", { showConnect: true });
                return;
            }
            setPhase("", { error: true });
            $(".pdf-status").innerHTML = "The local recognition service isn't running: start the site with <code>npm start</code>.";
            return;
        }
        if (!status.available) {
            setBadge("offline", "Audiveris missing");
            setSteps(0);
            setPhase("", { error: true });
            $(".pdf-status").innerHTML = `The music recognition engine <b>Audiveris</b> isn't installed on your computer. Install it from
               <a href="https://github.com/Audiveris/audiveris/releases" target="_blank" rel="noopener">its official releases</a>
               (free, open source) into Applications, then try again — no restart needed.`;
            return;
        }

        setBadge("online", activeEngineBase ? "Local engine connected" : "Audiveris ready");
        setSteps(1);

        const started = performance.now();
        clearInterval(timer);
        const tick = () => {
            const seconds = Math.round((performance.now() - started) / 1000);
            $(".pdf-status").textContent = `Converting locally to MusicXML… ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")} ` +
                "(about 10–30 seconds per page)";
        };
        setPhase("Sending PDF to local engine…");
        timer = setInterval(tick, 1000);

        let result;
        try {
            const omrEndpoint = activeEngineBase
                ? `${activeEngineBase}/api/omr?name=${encodeURIComponent(file.name)}`
                : `/api/omr?name=${encodeURIComponent(file.name)}`;
            const response = await fetch(omrEndpoint, {
                method: "POST", body: file, headers: { "Content-Type": "application/octet-stream" }, signal: controller.signal,
            });
            if (!response.ok && !response.headers.get("content-type")?.includes("ndjson")) {
                const body = await response.json().catch(() => ({}));
                throw new Error(body.message || `The local service answered ${response.status}.`);
            }
            // progress lines while the engine works, then the result
            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buffer = "";
            const logLines = [];
            for (;;) {
                const { value, done } = await reader.read();
                if (done) {
                    break;
                }
                buffer += decoder.decode(value, { stream: true });
                let newline;
                while ((newline = buffer.indexOf("\n")) >= 0) {
                    const line = buffer.slice(0, newline).trim();
                    buffer = buffer.slice(newline + 1);
                    if (!line) {
                        continue;
                    }
                    const message = JSON.parse(line);
                    if (message.type === "log") {
                        logLines.push(message.text);
                        $(".pdf-log").textContent = logLines.slice(-5).join("\n");
                    } else if (message.type === "error") {
                        throw new Error(message.message);
                    } else if (message.type === "result") {
                        result = message;
                    }
                }
            }
            if (!result) {
                throw new Error("The recognition stopped without a result.");
            }
        } catch (e) {
            clearInterval(timer);
            if (e.name === "AbortError") {
                return;
            }
            setBadge("offline", "Conversion failed");
            setPhase(e.message, { error: true });
            return;
        }
        clearInterval(timer);

        // one MusicXML per movement: open the first, offer the others
        const scores = [];
        for (const f of result.files) {
            const bytes = Uint8Array.from(atob(f.mxlBase64), c => c.charCodeAt(0));
            let binary = "";
            for (let i = 0; i < bytes.length; i += 0x8000) {
                binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
            }
            const xml = bytes[0] === 0x50 && bytes[1] === 0x4b ? await sourceToXml(binary) : new TextDecoder().decode(bytes);
            scores.push({ name: f.name, xml: tidyRecognizedXml(xml, file.name) });
        }
        if (originalUrl) {
            URL.revokeObjectURL(originalUrl);
            originalUrl = undefined;
        }
        originalFile = file;
        originalBtn.hidden = false;
        recognized = scores.map(score => ({ ...score, source: file.name }));
        currentIndex = 0;
        const libraryButton = $('[data-act="library"]');
        libraryButton.disabled = false;
        libraryButton.textContent = "＋ Save for Vercel";
        const select = $(".pdf-movement select");
        if (scores.length > 1) {
            select.innerHTML = scores.map((s, i) => `<option value="${i}">${i + 1}. ${s.name}</option>`).join("");
            select.onchange = () => {
                currentIndex = Number(select.value);
                return hooks.openScore(scores[currentIndex].xml);
            };
            $(".pdf-movement").hidden = false;
        }
        const seconds = Math.round((performance.now() - started) / 1000);
        setSteps(2);
        setPhase(`Done in ${seconds} s: ${scores.length} movement${scores.length === 1 ? "" : "s"} converted to MusicXML.`, { done: true });
        await hooks.openScore(scores[0].xml);
        showOriginal(file);
    }

    return { recognize };
}
