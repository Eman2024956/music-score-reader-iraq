// Music Score Studio. © 2026 Falah.G.Salieh, Baghdad, Iraq.
import { exportScorePngZip } from "./ScoreImageExport";

/**
 * Sidebar tools for the score page:
 * - "Instruments on page": show or hide any instrument (or one staff of a multi-staff instrument, e.g. a piano hand),
 *   optionally muting hidden instruments in playback.
 * - "Export images": every page as a PNG, in one ZIP file.
 *
 * @param {import("../src/OpenSheetMusicDisplay/OpenSheetMusicDisplay").OpenSheetMusicDisplay} osmd
 * @param {{rerender: () => void, onLayoutChanged: () => void, player: () => import("../src/Plugins/Playback/PlaybackManager").PlaybackManager}} hooks
 *   rerender: re-renders the score (async, like the demo's rerender()); onLayoutChanged: called after that render
 *   (the player re-reads the score, as the cursor's steps change); player: the current PlaybackManager.
 * @returns {{refresh: () => void}} call refresh() after a new score was loaded.
 */
export function setupScoreTools(osmd, hooks) {
    const list = document.getElementById("instrument-visibility-list");
    const showAllBtn = document.getElementById("show-all-instruments-btn");
    const muteHidden = document.getElementById("mute-hidden-instruments");
    const pngBtn = document.getElementById("export-png-zip-btn");
    const pngScale = document.getElementById("png-scale-select");
    const pngStatus = document.getElementById("png-export-status");

    const instruments = () => osmd.Sheet?.Instruments ?? [];
    const visibleStaffCount = () => instruments().reduce((n, instrument) =>
        n + (instrument.Visible ? instrument.Staves.filter(staff => staff.Visible).length : 0), 0);

    function applyMutes() {
        const player = hooks.player();
        instruments().forEach((instrument, index) => {
            player?.setInstrumentMuted(index, muteHidden.checked && !instrument.Visible);
        });
    }

    function changed() {
        applyMutes();
        hooks.rerender();
        setTimeout(() => hooks.onLayoutChanged(), 0); // after rerender()'s own timeout
        refresh();
    }

    function setVisible(apply, revert) {
        apply();
        if (visibleStaffCount() === 0) {
            revert(); // OSMD needs at least one staff to draw
            alert("At least one instrument has to stay on the page.");
            refresh();
            return;
        }
        changed();
    }

    function refresh() {
        list.innerHTML = "";
        instruments().forEach((instrument, index) => {
            const row = document.createElement("div");
            row.className = "instrument-visibility-row";
            const name = instrument.Name || `Instrument ${index + 1}`;
            const id = `instrument-visible-${index}`;
            row.innerHTML = `<label for="${id}"><input type="checkbox" id="${id}"> <span></span></label>`;
            row.querySelector("span").textContent = name;
            const checkbox = row.querySelector("input");
            checkbox.checked = instrument.Visible;
            checkbox.onchange = () => setVisible(() => {
                instrument.Visible = checkbox.checked;
            }, () => {
                instrument.Visible = true;
            });
            if (instrument.Staves.length > 1) { // e.g. piano: hide one hand
                const staves = document.createElement("div");
                staves.className = "instrument-visibility-staves";
                instrument.Staves.forEach((staff, staffIndex) => {
                    const staffId = `${id}-staff-${staffIndex}`;
                    const label = document.createElement("label");
                    label.htmlFor = staffId;
                    label.innerHTML = `<input type="checkbox" id="${staffId}"> Staff ${staffIndex + 1}`;
                    const staffBox = label.querySelector("input");
                    staffBox.checked = staff.Visible;
                    staffBox.disabled = !instrument.Visible;
                    staffBox.onchange = () => setVisible(() => {
                        staff.Visible = staffBox.checked;
                        if (!instrument.Staves.some(s => s.Visible)) {
                            instrument.Visible = false; // no staff left: the instrument is hidden
                            instrument.Staves.forEach(s => {
                                s.Visible = true;
                            });
                        }
                    }, () => {
                        staff.Visible = true;
                        instrument.Visible = true;
                    });
                    staves.appendChild(label);
                });
                row.appendChild(staves);
            }
            list.appendChild(row);
        });
        if (instruments().length === 0) {
            list.innerHTML = "<em>No score loaded</em>";
        }
        showAllBtn.disabled = instruments().every(i => i.Visible && i.Staves.every(s => s.Visible));
    }

    showAllBtn.onclick = () => {
        for (const instrument of instruments()) {
            instrument.Visible = true;
            instrument.Staves.forEach(s => {
                s.Visible = true;
            });
        }
        changed();
    };
    muteHidden.onchange = applyMutes;

    pngBtn.onclick = async () => {
        if (pngBtn.disabled) {
            return;
        }
        pngBtn.disabled = true;
        pngBtn.classList.add("loading");
        pngStatus.textContent = "";
        try {
            const result = await exportScorePngZip(osmd, {
                scale: Number(pngScale.value) || 2,
                onProgress: (done, total) => {
                    pngStatus.textContent = `Page ${done} of ${total}…`;
                },
            });
            pngStatus.textContent = `Saved ${result.pages} page${result.pages === 1 ? "" : "s"} (${(result.bytes / 1048576).toFixed(1)} MB)`;
        } catch (e) {
            pngStatus.textContent = "Export failed: " + (e?.message ?? e);
            console.error(e);
        } finally {
            pngBtn.disabled = false;
            pngBtn.classList.remove("loading");
        }
    };

    refresh();
    return { refresh };
}
