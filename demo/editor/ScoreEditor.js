// Music Score Studio editor. © 2026 Falah.G.Salieh, Baghdad, Iraq.
import JSZip from "jszip";
import { ScoreXml, EditError, NOTE_TYPES, STEPS } from "./ScoreXml";
import { createBlankScore, NEW_SCORE_INSTRUMENTS } from "./NewScore";
import { MAQAMAT, maqamById, maqamLabel, maqamScaleText } from "./Maqam";
import { downloadBlob, fileNameFor } from "../AudioExport";

const VALUE_KEYS = { 1: 6, 2: 5, 3: 4, 4: 3, 5: 2, 6: 1, 7: 0 }; // keyboard digit -> NOTE_TYPES index (like MuseScore)
const VALUE_LABELS = ["1", "½", "¼", "⅛", "1/16", "1/32", "1/64"];
const VALUE_NAMES = ["whole", "half", "quarter", "eighth", "16th", "32nd", "64th"];
const ARTICULATIONS = [
    { name: "staccato", label: "•", title: "Staccato" },
    { name: "staccatissimo", label: "▾", title: "Staccatissimo" },
    { name: "tenuto", label: "–", title: "Tenuto" },
    { name: "accent", label: ">", title: "Accent" },
    { name: "strong-accent", label: "^", title: "Marcato" },
    { name: "fermata", label: "𝄐", title: "Fermata" },
];
const DYNAMICS = ["ppp", "pp", "p", "mp", "mf", "f", "ff", "fff", "fp", "sfz", "sf", "rfz"];
const TEMPO_TERMS = [
    ["Grave", 40], ["Largo", 50], ["Lento", 55], ["Adagio", 70], ["Andante", 90], ["Andantino", 96], ["Moderato", 110],
    ["Allegretto", 116], ["Allegro", 132], ["Vivace", 150], ["Presto", 176], ["Prestissimo", 200],
];
const EXPRESSION_TERMS = ["dolce", "espressivo", "cantabile", "legato", "leggiero", "marcato", "pesante", "con brio", "con moto",
    "cresc.", "dim.", "decresc.", "rit.", "rall.", "accel.", "a tempo", "tempo primo", "poco a poco", "sempre", "subito", "sotto voce", "pizz.", "arco"];
const KEYS = [[-7, "C♭ major / A♭ minor"], [-6, "G♭ major / E♭ minor"], [-5, "D♭ major / B♭ minor"], [-4, "A♭ major / F minor"],
    [-3, "E♭ major / C minor"], [-2, "B♭ major / G minor"], [-1, "F major / D minor"], [0, "C major / A minor"], [1, "G major / E minor"],
    [2, "D major / B minor"], [3, "A major / F♯ minor"], [4, "E major / C♯ minor"], [5, "B major / G♯ minor"], [6, "F♯ major / D♯ minor"],
    [7, "C♯ major / A♯ minor"]];
const MAQAM_OPTIONS = [...new Set(MAQAMAT.map(m => m.family))].map(family => `<optgroup label="${family}">${
    MAQAMAT.filter(m => m.family === family).map(m => `<option value="${m.id}">${m.name} · ${m.arabic} (${maqamScaleText(m)})</option>`).join("")}</optgroup>`).join("");
const TIMES = ["4/4", "3/4", "2/4", "2/2", "6/8", "9/8", "12/8", "3/8", "5/4", "7/8", "6/4"];

/**
 * The score editor: an Edit mode with a toolbar, click-to-select notes, note input from the keyboard, and dialogs for
 * a new blank score and the score's settings. Every edit changes the MusicXML, which is then loaded and rendered again.
 *
 * @param osmd the OpenSheetMusicDisplay instance
 * @param {{getSourceXml: () => Promise<string>, loadXml: (xml: string) => Promise<void>, openNewScore: (xml: string) => Promise<void>}} hooks
 *   getSourceXml: the MusicXML of the loaded score; loadXml: shows an edited version (keeping the view);
 *   openNewScore: opens a new score like a file the user opened.
 */
export function setupScoreEditor(osmd, hooks) {
    let score;              // ScoreXml being edited
    let selected;           // the selected <note> element of score
    let graphicalIndex = new Map(); // key -> GraphicalNote
    let undoStack = [];
    let redoStack = [];
    let valueIndex = 2;     // quarter
    let dotted = false;
    let editing = false;
    let busy = false;
    let dirty = false;
    let ignoreNextLoad = false; // the new score we open ourselves

    // ---------- toolbar ----------
    const toolbar = document.createElement("div");
    toolbar.id = "editorToolbar";
    toolbar.setAttribute("role", "toolbar");
    toolbar.setAttribute("aria-label", "Score editor");
    toolbar.hidden = true;
    toolbar.innerHTML = `
      <div class="ed-group">
        <button type="button" data-act="new" title="New blank score">＋ New</button>
        <button type="button" data-act="props" title="Title, composer, tempo, key and time">Score…</button>
        <button type="button" data-act="undo" title="Undo (Ctrl/⌘+Z)">↶</button>
        <button type="button" data-act="redo" title="Redo (Ctrl/⌘+Shift+Z)">↷</button>
        <button type="button" data-act="save" title="Save as MusicXML (Ctrl/⌘+S)">⬇ Save</button>
      </div>
      <div class="ed-group" aria-label="Note value">
        ${VALUE_LABELS.map((label, i) => `<button type="button" class="ed-value" data-value="${i}" title="${VALUE_NAMES[i]} (${7 - i})">${label}</button>`).join("")}
        <button type="button" data-act="dot" class="ed-dot" title="Dotted (.)">·</button>
      </div>
      <div class="ed-group" aria-label="Notes">
        ${STEPS.map(step => `<button type="button" class="ed-step" data-step="${step}" title="${step} (key ${step}; Shift adds it to the chord)">${step}</button>`).join("")}
        <button type="button" data-act="rest" title="Rest (0)">𝄽</button>
      </div>
      <div class="ed-group" aria-label="Pitch">
        <button type="button" data-alter="1" title="Sharp">♯</button>
        <button type="button" data-alter="-1" title="Flat">♭</button>
        <button type="button" data-alter="0" title="Natural">♮</button>
        <button type="button" data-alter="-0.5" title="Half-flat (quarter tone down, maqam)" class="ed-micro">½♭</button>
        <button type="button" data-alter="0.5" title="Half-sharp (quarter tone up, maqam)" class="ed-micro">½♯</button>
        <button type="button" data-transpose="1" title="Up a semitone (↑)">▲</button>
        <button type="button" data-transpose="-1" title="Down a semitone (↓)">▼</button>
        <button type="button" data-transpose="12" title="Octave up (Ctrl/⌘+↑)">8↑</button>
        <button type="button" data-transpose="-12" title="Octave down (Ctrl/⌘+↓)">8↓</button>
        <button type="button" data-act="tie" title="Tie to the next note (T)">⁀</button>
        <button type="button" data-act="delete" title="Delete: note becomes a rest (Del)">✕</button>
      </div>
      <div class="ed-group" aria-label="Articulations">
        ${ARTICULATIONS.map(a => `<button type="button" data-artic="${a.name}" title="${a.title}">${a.label}</button>`).join("")}
      </div>
      <div class="ed-group" aria-label="Dynamics and terms">
        <select data-select="dynamic" aria-label="Add dynamic"><option value="">Dynamic…</option>
          ${DYNAMICS.map(d => `<option value="${d}">${d}</option>`).join("")}</select>
        <select data-select="term" aria-label="Add a music term"><option value="">Music term…</option>
          <optgroup label="Tempo">${TEMPO_TERMS.map(([t, bpm]) => `<option value="tempo:${t}:${bpm}">${t} (♩=${bpm})</option>`).join("")}</optgroup>
          <optgroup label="Expression">${EXPRESSION_TERMS.map(t => `<option value="term:${t}">${t}</option>`).join("")}</optgroup>
          <option value="custom">Custom text…</option></select>
        <button type="button" data-act="clear-marks" title="Remove the dynamics and terms at the selected note">⌫ marks</button>
      </div>
      <div class="ed-group" aria-label="Maqam">
        <select data-select="maqam" aria-label="Mark a maqam at the selected note"><option value="">Maqam مقام…</option>${MAQAM_OPTIONS}</select>
      </div>
      <div class="ed-group ed-lyrics" aria-label="Lyrics">
        <select data-select="verse" aria-label="Lyric verse">${[1, 2, 3, 4].map(v => `<option value="${v}">Verse ${v}</option>`).join("")}</select>
        <input type="text" id="ed-lyric" dir="auto" autocomplete="off" spellcheck="false" placeholder="Lyric كلمات… (L)"
          title="Type a syllable and press Enter for the next note. End with - to continue the word. Empty + Enter removes the lyric.">
      </div>
      <div class="ed-group" aria-label="Measures">
        <button type="button" data-act="measure-before" title="Insert a measure before the selected one">＋|▢</button>
        <button type="button" data-act="measure-after" title="Insert a measure after the selected one">▢|＋</button>
        <button type="button" data-act="measure-delete" title="Delete the selected measure (all parts)">－▢</button>
      </div>
      <div class="ed-status" aria-live="polite"><span id="ed-selection">Click a note or rest to select it.</span>
        <span id="ed-message"></span></div>`;
    document.body.appendChild(toolbar);
    // the score is pushed below the toolbar by its height; set in the next frame, and only on a change,
    //   so the layout change doesn't feed back into the observer ("ResizeObserver loop" warnings)
    let toolbarHeight = 0;
    new ResizeObserver(() => requestAnimationFrame(() => {
        const height = toolbar.offsetHeight;
        if (height && height !== toolbarHeight) {
            toolbarHeight = height;
            document.body.style.setProperty("--editor-toolbar-height", height + "px");
        }
    })).observe(toolbar);
    const selectionText = toolbar.querySelector("#ed-selection");
    const messageText = toolbar.querySelector("#ed-message");

    const overlay = document.createElement("div");
    overlay.className = "editor-selection";
    overlay.hidden = true;
    document.body.appendChild(overlay);

    // header buttons
    const nav = document.querySelector("#siteHeader .site-nav");
    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "nav-button";
    editBtn.id = "edit-mode-btn";
    editBtn.setAttribute("aria-pressed", "false");
    editBtn.innerHTML = "✎ Edit score";
    const newBtn = document.createElement("button");
    newBtn.type = "button";
    newBtn.className = "nav-button nav-button-gold";
    newBtn.innerHTML = "＋ New score";
    nav?.prepend(editBtn, newBtn);
    editBtn.onclick = () => setEditing(!editing);
    newBtn.onclick = () => openNewScoreDialog();

    // ---------- dialogs ----------
    const newDialog = document.createElement("dialog");
    newDialog.className = "editor-dialog";
    newDialog.innerHTML = `
      <form method="dialog">
        <h2>New score</h2>
        <div class="dlg-grid">
          <label>Title <input name="title" value="Untitled score" required></label>
          <label>Composer <input name="composer" placeholder="Your name"></label>
          <label>Key <select name="fifths">${KEYS.map(([f, n]) => `<option value="${f}"${f === 0 ? " selected" : ""}>${n}</option>`).join("")}</select></label>
          <label>Time <select name="time">${TIMES.map(t => `<option${t === "4/4" ? " selected" : ""}>${t}</option>`).join("")}</select></label>
          <label>Tempo (♩ per minute) <input name="tempo" type="number" min="20" max="300" value="100"></label>
          <label>Measures <input name="measures" type="number" min="1" max="500" value="16"></label>
          <label>Maqam مقام <select name="maqam"><option value="">None (Western)</option>${MAQAM_OPTIONS}</select></label>
          <label>Pickup beats <input name="pickup" type="number" min="0" max="12" value="0" title="Upbeat (anacrusis) before the first full measure"></label>
        </div>
        <fieldset><legend>Instruments</legend>
          <div class="dlg-instruments">${NEW_SCORE_INSTRUMENTS.map(i =>
              `<label><input type="checkbox" name="instrument" value="${i.id}"${i.id === "piano" ? " checked" : ""}> ${i.name}</label>`).join("")}</div>
        </fieldset>
        <div class="dlg-actions">
          <button value="cancel" formnovalidate>Cancel</button>
          <button value="create" class="primary">Create score</button>
        </div>
      </form>`;
    document.body.appendChild(newDialog);
    newDialog.addEventListener("close", async () => {
        if (newDialog.returnValue !== "create") {
            return;
        }
        const form = new FormData(newDialog.querySelector("form"));
        const [beats, beatType] = String(form.get("time")).split("/").map(Number);
        const instruments = form.getAll("instrument");
        const xml = createBlankScore({
            title: form.get("title"), composer: form.get("composer"), instruments: instruments.length ? instruments : ["piano"],
            fifths: Number(form.get("fifths")), beats, beatType, tempo: Number(form.get("tempo")) || 100,
            measures: Number(form.get("measures")) || 16, pickup: Number(form.get("pickup")) || 0,
            maqamLabel: form.get("maqam") ? maqamLabel(maqamById(String(form.get("maqam")))) : undefined,
        });
        ignoreNextLoad = true;
        try {
            await hooks.openNewScore(xml);
        } finally {
            ignoreNextLoad = false;
        }
        await setEditing(true, xml);
        const first = score.events(0, 0).find(e => !e.chord && !e.grace)?.element;
        if (first) {
            select(first);
        }
        const maqam = maqamById(String(form.get("maqam") || ""));
        message(maqam ? `Maqam ${maqam.name}: type A–G for its notes (${maqamScaleText(maqam)}), 1–7 for the note value.`
            : "New score: type A–G to write notes, 1–7 for the note value.");
    });

    const propsDialog = document.createElement("dialog");
    propsDialog.className = "editor-dialog";
    propsDialog.innerHTML = `
      <form method="dialog">
        <h2>Score settings</h2>
        <div class="dlg-grid">
          <label>Title <input name="title"></label>
          <label>Composer <input name="composer"></label>
          <label>Tempo (♩ per minute) <input name="tempo" type="number" min="20" max="300"></label>
          <label>Key <select name="fifths">${KEYS.map(([f, n]) => `<option value="${f}">${n}</option>`).join("")}</select></label>
          <label>Time <select name="time"><option value="">(keep)</option>${TIMES.map(t => `<option>${t}</option>`).join("")}</select></label>
        </div>
        <p class="dlg-note">Changing the time signature keeps the notes of each measure: measures may become too long or too short.</p>
        <div class="dlg-actions">
          <button value="cancel" formnovalidate>Cancel</button>
          <button value="apply" class="primary">Apply</button>
        </div>
      </form>`;
    document.body.appendChild(propsDialog);
    propsDialog.addEventListener("close", () => {
        if (propsDialog.returnValue !== "apply") {
            return;
        }
        const form = new FormData(propsDialog.querySelector("form"));
        edit(s => {
            s.title = String(form.get("title") ?? "");
            s.composer = String(form.get("composer") ?? "");
            const tempo = Number(form.get("tempo"));
            if (tempo >= 20) {
                s.tempo = tempo;
            }
            const fifths = Number(form.get("fifths"));
            if (fifths !== s.fifths) {
                s.fifths = fifths;
            }
            const time = String(form.get("time") || "");
            if (time) {
                const [beats, beatType] = time.split("/").map(Number);
                s.setTime(beats, beatType);
            }
        });
    });

    function openNewScoreDialog() {
        newDialog.showModal();
    }
    async function openPropsDialog() {
        if (!(await ensureScore())) {
            return;
        }
        const form = propsDialog.querySelector("form");
        form.title.value = score.title;
        form.composer.value = score.composer;
        form.tempo.value = score.tempo ?? "";
        form.fifths.value = String(score.fifths);
        form.time.value = "";
        propsDialog.showModal();
    }

    // ---------- mode ----------
    async function setEditing(on, xml) {
        editing = on;
        editBtn.setAttribute("aria-pressed", String(on));
        editBtn.classList.toggle("active", on);
        editBtn.innerHTML = on ? "✓ Done editing" : "✎ Edit score";
        toolbar.hidden = !on;
        document.body.classList.toggle("editing", on);
        if (!on) {
            select(undefined);
            return;
        }
        try {
            await ensureScore(xml);
            buildIndex();
            updateToolbar();
        } catch (e) {
            message(e.message, true);
        }
    }

    async function ensureScore(xml) {
        if (score && !xml) {
            return true;
        }
        try {
            score = new ScoreXml(xml ?? await hooks.getSourceXml());
            undoStack = [];
            redoStack = [];
            selected = undefined;
            dirty = false;
            return true;
        } catch (e) {
            message(e instanceof EditError ? e.message : "This score can't be edited: " + e.message, true);
            return false;
        }
    }

    // ---------- selection ----------
    function noteKey(parts) {
        return parts.join("|");
    }

    /** Matches every drawn note to its MusicXML element (by part, measure, staff, voice, position, pitch). */
    function buildIndex() {
        graphicalIndex = new Map();
        const sheet = osmd.GraphicSheet;
        if (!sheet || !score) {
            return;
        }
        const instruments = osmd.Sheet.Instruments;
        const counts = new Map();
        for (const measureRow of sheet.MeasureList) {
            for (const measure of measureRow ?? []) {
                for (const staffEntry of measure?.staffEntries ?? []) {
                    for (const gve of staffEntry.graphicalVoiceEntries ?? []) {
                        for (const gNote of gve.notes ?? []) {
                            const note = gNote.sourceNote;
                            if (!note) {
                                continue;
                            }
                            const instrument = note.ParentStaff.ParentInstrument;
                            const ve = note.ParentVoiceEntry;
                            const base = [
                                instruments.indexOf(instrument), note.SourceMeasure.measureListIndex,
                                instrument.Staves.indexOf(note.ParentStaff) + 1, ve.ParentVoice.VoiceId,
                                (ve.ParentSourceStaffEntry?.Timestamp ?? ve.Timestamp).RealValue.toFixed(5),
                                note.isRest() || !note.Pitch ? "r" : note.Pitch.getHalfTone(), ve.IsGrace ? "g" : "",
                            ];
                            const key = noteKey(base);
                            const n = counts.get(key) ?? 0;
                            counts.set(key, n + 1);
                            graphicalIndex.set(key + "#" + n, gNote);
                        }
                    }
                }
            }
        }
    }

    /** The key of each MusicXML note, as buildIndex() makes them for drawn notes. */
    function xmlKeys() {
        const keys = new Map();
        const counts = new Map();
        for (const e of score.allEvents()) {
            const pitch = score.pitchOf(e.element);
            const base = [e.partIndex, e.measureIndex, e.staff, parseInt(e.voice, 10) || 1,
                (e.onset / (4 * e.divisions)).toFixed(5), e.rest || !pitch ? "r" : ScoreXml.midiOf(pitch) - 12, e.grace ? "g" : ""];
            const key = noteKey(base);
            const n = counts.get(key) ?? 0;
            counts.set(key, n + 1);
            keys.set(e.element, key + "#" + n);
        }
        return keys;
    }

    function graphicalOf(element) {
        if (!element) {
            return undefined;
        }
        return graphicalIndex.get(xmlKeys().get(element));
    }

    function elementOf(gNote) {
        for (const [element, key] of xmlKeys()) {
            if (graphicalIndex.get(key) === gNote) {
                return element;
            }
        }
        return undefined;
    }

    function select(element) {
        document.querySelectorAll(".mss-selected").forEach(e => e.classList.remove("mss-selected"));
        selected = element;
        if (!element || !editing) {
            overlay.hidden = true;
            selectionText.textContent = editing ? "Click a note or rest to select it." : "";
            return;
        }
        const gNote = graphicalOf(element);
        const svg = gNote?.getSVGGElement?.();
        if (svg) {
            svg.classList.add("mss-selected");
            const rect = svg.getBoundingClientRect();
            Object.assign(overlay.style, {
                left: rect.left + window.scrollX - 6 + "px", top: rect.top + window.scrollY - 6 + "px",
                width: rect.width + 12 + "px", height: rect.height + 12 + "px",
            });
            overlay.hidden = false;
            const margin = 120;
            if (rect.top < margin || rect.bottom > window.innerHeight - margin) {
                window.scrollBy({ top: rect.top - window.innerHeight / 2, behavior: "smooth" });
                setTimeout(() => select(selected), 350);
            }
        } else {
            overlay.hidden = true;
        }
        selectionText.textContent = describe(element);
        if (document.activeElement !== lyricInput || !lyricInput.dataset.keep) {
            showLyric();
        }
    }

    function describe(element) {
        const event = score.eventOf(element);
        if (!event) {
            return "";
        }
        const pitch = score.pitchOf(element);
        const alterSign = { 1: "♯", 2: "𝄪", "-1": "♭", "-2": "𝄫", "-0.5": "½♭", "0.5": "½♯", "-1.5": "1½♭", "1.5": "1½♯" };
        const what = pitch ? `${pitch.step}${alterSign[pitch.alter] ?? ""}${pitch.octave}` : "Rest";
        const type = element.querySelector("type")?.textContent ?? (element.querySelector('rest[measure="yes"]') ? "full measure" : "");
        const dots = element.querySelectorAll("dot").length ? " dotted" : "";
        const beat = 1 + event.onset / (score.stateAt(event.partIndex, event.measureIndex).divisions *
            4 / score.stateAt(event.partIndex, event.measureIndex).beatType);
        const measureNumber = score.measures(event.partIndex)[event.measureIndex].getAttribute("number");
        const maqam = score.maqamAt(element);
        const lyric = score.lyricOf(element, verse());
        return `${score.partName(event.partIndex)} · m. ${measureNumber} · beat ${+beat.toFixed(2)} · ${what} ${dots}${type}` +
            (lyric ? ` · “${lyric.text}${lyric.syllabic === "begin" || lyric.syllabic === "middle" ? "-" : ""}”` : "") +
            (maqam ? ` · Maqam ${maqam.name} ${maqam.arabic}` : "");
    }

    // click to select
    document.addEventListener("click", e => {
        if (!editing || busy || !score || e.target.closest("#editorToolbar, #playbackBar, #divControls, #siteHeader, dialog")) {
            return;
        }
        if (!e.target.closest("#osmdCanvasDiv")) {
            return;
        }
        let best, bestDistance = 28; // px
        for (const gNote of graphicalIndex.values()) {
            const svg = gNote.getSVGGElement?.();
            if (!svg) {
                continue;
            }
            const r = svg.getBoundingClientRect();
            const dx = Math.max(r.left - e.clientX, 0, e.clientX - r.right);
            const dy = Math.max(r.top - e.clientY, 0, e.clientY - r.bottom);
            const distance = Math.hypot(dx, dy);
            if (distance < bestDistance) {
                best = gNote;
                bestDistance = distance;
            }
        }
        const element = best && elementOf(best);
        select(element);
        if (best && !element) {
            message("This note can't be matched to the MusicXML (e.g. inside an 8va).", true);
        }
    });
    window.addEventListener("resize", () => select(selected));

    // ---------- editing ----------
    function message(text, isError = false) {
        messageText.textContent = text;
        messageText.classList.toggle("error", isError);
        clearTimeout(message.timer);
        message.timer = setTimeout(() => {
            messageText.textContent = "";
        }, isError ? 5000 : 3500);
    }

    // ---------- lyrics ----------
    const lyricInput = toolbar.querySelector("#ed-lyric");
    const verseSelect = toolbar.querySelector('[data-select="verse"]');
    function verse() {
        return Number(verseSelect.value) || 1;
    }
    /** Shows the selected note's lyric in the lyric field. */
    function showLyric() {
        const lyric = selected && score ? score.lyricOf(selected, verse()) : undefined;
        lyricInput.value = lyric ? lyric.text + (lyric.syllabic === "begin" || lyric.syllabic === "middle" ? "-" : "") : "";
    }
    /** Sets the typed lyric on the selected note and moves on to the next note, keeping the field focused. */
    async function applyLyric(direction = 1) {
        if (!needSelection()) {
            return;
        }
        const target = selected;
        const text = lyricInput.value;
        lyricInput.dataset.keep = "1";
        await edit(s => {
            s.setLyric(target, verse(), text);
            return (direction > 0 ? s.nextNote(target) : s.neighborSlot(target, -1)) ?? target;
        });
        delete lyricInput.dataset.keep;
        showLyric();
        lyricInput.focus();
        lyricInput.select();
    }
    lyricInput.addEventListener("keydown", e => {
        if (e.key === "Enter" || e.key === "Tab") {
            e.preventDefault();
            applyLyric(e.shiftKey ? -1 : 1);
        } else if (e.key === "Escape") {
            lyricInput.blur();
        }
        e.stopPropagation(); // typing letters here doesn't enter notes
    });

    /** Applies an edit to the score, re-renders and selects the result. `change` returns the element to select (optional). */
    async function edit(change) {
        if (!(await ensureScore()) || busy) {
            return;
        }
        const before = score.toString();
        const beforePath = pathOf(selected); // before the change: it may remove the selected note
        let next;
        try {
            next = change(score);
        } catch (e) {
            if (e instanceof EditError) {
                message(e.message, true);
                return;
            }
            throw e;
        }
        undoStack.push({ xml: before, path: beforePath });
        if (undoStack.length > 200) {
            undoStack.shift();
        }
        redoStack = [];
        dirty = true;
        const inScore = element => element && score.doc.contains(element);
        const toSelect = next === undefined ? (inScore(selected) ? selected : undefined) : next;
        await render(toSelect);
    }

    async function render(toSelect) {
        busy = true;
        try {
            await hooks.loadXml(score.toString());
            buildIndex();
            select(toSelect && score.doc.contains(toSelect) ? toSelect : undefined);
        } catch (e) {
            console.error(e);
            message("The edited score couldn't be drawn: " + (e?.message ?? e) + ". Undo (Ctrl/⌘+Z) to go back.", true);
        } finally {
            busy = false;
            updateToolbar();
        }
    }

    async function undoRedo(from, to) {
        const state = from.pop();
        if (!state) {
            return;
        }
        to.push({ xml: score.toString(), path: pathOf(selected) });
        score = new ScoreXml(state.xml);
        await render(elementAtPath(state.path));
    }

    /** A selection position that survives re-parsing: part, measure and index of the <note> in the measure. */
    function pathOf(element) {
        if (!element || !score || !score.doc.contains(element)) {
            return undefined;
        }
        const { partIndex, measureIndex } = score.locate(element);
        const notes = [...score.measures(partIndex)[measureIndex].children].filter(c => c.tagName === "note");
        return { partIndex, measureIndex, index: notes.indexOf(element) };
    }
    function elementAtPath(path) {
        if (!path) {
            return undefined;
        }
        const measure = score.measures(path.partIndex)?.[path.measureIndex];
        return measure && [...measure.children].filter(c => c.tagName === "note")[path.index];
    }

    function needSelection() {
        if (!selected) {
            message("Select a note or rest first (click it).", true);
            return false;
        }
        return true;
    }

    const currentWhole = () => NOTE_TYPES[valueIndex].whole;

    function enterStep(step, addToChord) {
        if (!needSelection()) {
            return;
        }
        edit(s => {
            const pitch = s.pitchForLetter(selected, step);
            if (addToChord) {
                return s.addToChord(selected, pitch);
            }
            const result = s.enterNote(selected, pitch, currentWhole(), dotted ? 1 : 0);
            return result.next ?? result.element;
        });
    }

    function enterRest() {
        if (!needSelection()) {
            return;
        }
        edit(s => {
            const result = s.enterNote(selected, undefined, currentWhole(), dotted ? 1 : 0);
            return result.next ?? result.element;
        });
    }

    function setValue(index) {
        valueIndex = index;
        updateToolbar();
        if (selected) {
            edit(s => {
                s.setLength(selected, currentWhole(), dotted ? 1 : 0);
                return s.chordHead(selected);
            });
        }
    }

    function toggleDot() {
        dotted = !dotted;
        updateToolbar();
        if (selected) {
            edit(s => {
                const type = NOTE_TYPES.findIndex(t => t.type === s.chordHead(selected).querySelector("type")?.textContent);
                if (type >= 0) {
                    valueIndex = type;
                }
                s.setLength(selected, currentWhole(), dotted ? 1 : 0);
                return s.chordHead(selected);
            });
        }
    }

    function moveSelection(direction) {
        if (!selected) {
            const first = score?.events(0, 0).find(e => !e.chord && !e.grace)?.element;
            select(first);
            return;
        }
        const next = score.neighborSlot(selected, direction);
        if (next) {
            select(next);
        }
    }

    async function measureAction(kind) {
        const location = selected && score?.doc.contains(selected) ? score.locate(selected) : { partIndex: 0, measureIndex: Math.max(0, (score?.measureCount ?? 1) - 1) };
        await edit(s => {
            if (kind === "before") {
                s.insertMeasure(location.measureIndex);
                return s.measures(location.partIndex)[location.measureIndex].querySelector("note");
            }
            if (kind === "after") {
                s.insertMeasure(location.measureIndex + 1);
                return s.measures(location.partIndex)[location.measureIndex + 1].querySelector("note");
            }
            s.deleteMeasure(location.measureIndex);
            const measures = s.measures(location.partIndex);
            return measures[Math.min(location.measureIndex, measures.length - 1)].querySelector("note");
        });
    }

    function save() {
        if (!score) {
            return;
        }
        const blob = new Blob([score.toString()], { type: "application/vnd.recordare.musicxml+xml" });
        downloadBlob(blob, fileNameFor(score.title || "score", "musicxml"));
        dirty = false;
        message("Saved as MusicXML.");
    }

    function updateToolbar() {
        toolbar.querySelectorAll(".ed-value").forEach(b => b.classList.toggle("active", Number(b.dataset.value) === valueIndex));
        toolbar.querySelector(".ed-dot").classList.toggle("active", dotted);
        toolbar.querySelector('[data-act="undo"]').disabled = undoStack.length === 0;
        toolbar.querySelector('[data-act="redo"]').disabled = redoStack.length === 0;
    }

    toolbar.addEventListener("click", e => {
        const button = e.target.closest("button");
        if (!button || button.disabled) {
            return;
        }
        const { act, value, step, alter, transpose, artic } = button.dataset;
        if (value !== undefined) {
            setValue(Number(value));
        } else if (step) {
            enterStep(step, e.shiftKey);
        } else if (alter !== undefined) {
            if (needSelection()) {
                edit(s => s.setAlter(selected, Number(alter)));
            }
        } else if (transpose) {
            if (needSelection()) {
                edit(s => s.transpose(selected, Number(transpose)));
            }
        } else if (artic) {
            if (needSelection()) {
                edit(s => s.toggleArticulation(selected, artic));
            }
        } else {
            switch (act) {
                case "new": openNewScoreDialog(); break;
                case "props": openPropsDialog(); break;
                case "undo": undoRedo(undoStack, redoStack); break;
                case "redo": undoRedo(redoStack, undoStack); break;
                case "save": save(); break;
                case "dot": toggleDot(); break;
                case "rest": enterRest(); break;
                case "tie": if (needSelection()) {
                    edit(s => s.toggleTie(selected));
                } break;
                case "delete": if (needSelection()) {
                    edit(s => s.deleteNote(selected));
                } break;
                case "clear-marks": if (needSelection()) {
                    edit(s => s.clearMarkings(selected));
                } break;
                case "measure-before": measureAction("before"); break;
                case "measure-after": measureAction("after"); break;
                case "measure-delete": measureAction("delete"); break;
                default: break;
            }
        }
    });
    toolbar.addEventListener("change", e => {
        const select = e.target.closest("select");
        if (!select || !select.value || select.dataset.select === "verse") {
            if (select?.dataset.select === "verse") {
                showLyric();
            }
            return;
        }
        const value = select.value;
        select.value = "";
        if (!needSelection()) {
            return;
        }
        if (select.dataset.select === "maqam") {
            const maqam = maqamById(value);
            const hasNotes = score && [...score.doc.querySelectorAll("note > pitch")].length > 0;
            const retune = hasNotes && confirm(`Mark Maqam ${maqam.name} here.\n\nAlso tune the notes from here (until the next maqam) to its quarter tones (${maqamScaleText(maqam)})?`);
            edit(s => {
                const count = s.setMaqam(selected, maqam, retune);
                message(`Maqam ${maqam.name} (${maqamScaleText(maqam)})${retune ? `: ${count} notes tuned` : ""}. Letters now enter its notes.`);
            });
            return;
        }
        if (select.dataset.select === "dynamic") {
            edit(s => s.setDynamic(selected, value));
        } else if (value === "custom") {
            const text = prompt("Text to add at the selected note (e.g. dolce, rit., a tempo):");
            if (text?.trim()) {
                edit(s => s.addTerm(selected, text.trim()));
            }
        } else if (value.startsWith("tempo:")) {
            const [, term, bpm] = value.split(":");
            edit(s => s.addTerm(selected, term, { tempo: Number(bpm) }));
        } else {
            edit(s => s.addTerm(selected, value.slice(5)));
        }
    });

    // keyboard
    window.addEventListener("keydown", e => {
        if (!editing || e.target.closest?.("input, select, textarea, dialog, [contenteditable]")) {
            return;
        }
        const mod = e.ctrlKey || e.metaKey;
        let handled = true;
        const key = e.key;
        if (mod && key.toLowerCase() === "z") {
            if (e.shiftKey) {
                undoRedo(redoStack, undoStack);
            } else {
                undoRedo(undoStack, redoStack);
            }
        } else if (mod && key.toLowerCase() === "y") {
            undoRedo(redoStack, undoStack);
        } else if (mod && key.toLowerCase() === "s") {
            save();
        } else if (mod && (key === "ArrowUp" || key === "ArrowDown")) {
            if (needSelection()) {
                edit(s => s.transpose(selected, key === "ArrowUp" ? 12 : -12));
            }
        } else if (mod) {
            handled = false;
        } else if (/^[a-gA-G]$/.test(key) && !e.altKey) {
            enterStep(key.toUpperCase(), e.shiftKey);
        } else if (/^[1-7]$/.test(key)) {
            setValue(VALUE_KEYS[key]);
        } else if (key === "0") {
            enterRest();
        } else if (key === ".") {
            toggleDot();
        } else if (key === "ArrowUp" || key === "ArrowDown") {
            if (needSelection()) {
                edit(s => s.transpose(selected, key === "ArrowUp" ? 1 : -1));
            }
        } else if (key === "ArrowLeft" || key === "ArrowRight") {
            moveSelection(key === "ArrowRight" ? 1 : -1);
        } else if (key === "Delete" || key === "Backspace") {
            if (needSelection()) {
                edit(s => s.deleteNote(selected));
            }
        } else if (key === "l" || key === "L") {
            if (needSelection()) {
                showLyric();
                lyricInput.focus();
                lyricInput.select();
            }
        } else if (key === "t" || key === "T") {
            if (needSelection()) {
                edit(s => s.toggleTie(selected));
            }
        } else if (key === "Escape") {
            select(undefined);
        } else {
            handled = false;
        }
        if (handled) {
            e.preventDefault();
            e.stopImmediatePropagation(); // e.g. the demo's arrow keys move the cursor
        }
    }, true);

    window.addEventListener("beforeunload", e => {
        if (dirty) {
            e.preventDefault();
        }
    });

    return {
        /** Call after a score was loaded from outside the editor: its edits (if any) are dropped for the new score. */
        scoreLoaded: async () => {
            if (busy || ignoreNextLoad) {
                return; // our own reload
            }
            score = undefined;
            selected = undefined;
            overlay.hidden = true;
            if (editing) {
                await setEditing(true);
            }
        },
        /** Call after the score was re-rendered (e.g. zoom): the selection box moves with the note. */
        rendered: () => {
            if (editing && !busy) {
                buildIndex();
                select(selected);
            }
        },
        get editing() {
            return editing;
        },
        /** For the console: the ScoreXml being edited and the selected <note>. */
        get score() {
            return score;
        },
        get selected() {
            return selected;
        },
        openNewScoreDialog,
    };
}

/** The MusicXML text of what osmd.load() was given: XML text, a URL, compressed .mxl data or a Document. */
export async function sourceToXml(source) {
    if (!source) {
        throw new Error("No score loaded.");
    }
    if (source instanceof Document) {
        return new XMLSerializer().serializeToString(source);
    }
    if (typeof source !== "string") {
        throw new Error("Unknown score source.");
    }
    const trimmed = source.trimStart();
    if (trimmed.startsWith("<")) {
        return trimmed;
    }
    if (trimmed.startsWith("PK")) { // .mxl read as a binary string
        return unzipMxl(await JSZip.loadAsync(source, { binary: true }));
    }
    const response = await fetch(source);
    const buffer = await response.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
        return unzipMxl(await JSZip.loadAsync(buffer));
    }
    return new TextDecoder().decode(bytes);
}

async function unzipMxl(zip) {
    const container = await zip.file("META-INF/container.xml")?.async("string");
    const path = container?.match(/full-path="([^"]+)"/)?.[1];
    const file = (path && zip.file(path)) || zip.file(/^(?!META-INF).*\.(musicxml|xml)$/i)[0];
    if (!file) {
        throw new Error("No MusicXML inside the .mxl file.");
    }
    return file.async("string");
}
