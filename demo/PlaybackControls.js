// Music Score Studio playback. © 2026 Falah.G.Salieh, Baghdad, Iraq.
import { PlaybackManager } from "../src/Plugins/Playback/PlaybackManager";
import { PlaybackState } from "../src/Plugins/Playback/PlaybackTypes";
import { SampledPlaybackOutput, SOUND_ENGINES, loadSf2File, currentSf2Name } from "./SampledPlaybackOutput";
import { encodeMp3, downloadBlob, fileNameFor } from "./AudioExport";
import { setupSmoothFollow } from "./SmoothFollow";

/**
 * The demo's player bar (fixed at the bottom of the page): play/pause, stop, seek, tempo, volume, loop,
 * sound (sampled instruments or synth) and a mixer with mute/solo/volume per instrument.
 * Keyboard: Space plays/pauses (outside of form fields).
 *
 * @param {import("../src/OpenSheetMusicDisplay/OpenSheetMusicDisplay").OpenSheetMusicDisplay} osmd
 * @returns {{ reload: () => void, player: () => PlaybackManager }} call reload() after a new score was loaded and rendered,
 *   or after a transposition was rendered.
 */
export function setupPlaybackControls(osmd) {
    const bar = document.createElement("div");
    bar.id = "playbackBar";
    bar.setAttribute("role", "region");
    bar.setAttribute("aria-label", "Playback");
    bar.innerHTML = `
        <button type="button" class="ui icon button primary" id="play-btn" aria-label="Play" title="Play / Pause (Space)"><i class="play icon"></i></button>
        <button type="button" class="ui icon button" id="stop-btn" aria-label="Stop" title="Stop"><i class="stop icon"></i></button>
        <span class="play-time" id="play-time">0:00</span>
        <input type="range" id="play-seek" min="0" max="1000" value="0" step="1" aria-label="Position">
        <span class="play-time" id="play-duration">0:00</span>
        <label class="play-group" title="Tempo">
            <i class="tachometer alternate icon"></i>
            <input type="range" id="play-tempo" min="25" max="200" value="100" step="5" aria-label="Tempo in percent">
            <span id="play-tempo-value">100%</span>
        </label>
        <label class="play-group" title="Volume">
            <i class="volume up icon"></i>
            <input type="range" id="play-volume" min="0" max="100" value="90" aria-label="Volume">
        </label>
        <label class="play-group" title="Repeat from the start at the end"><input type="checkbox" id="play-loop"> Loop</label>
        <label class="play-group" title="Scroll smoothly with the music"><input type="checkbox" id="play-follow" checked> Follow</label>
        <label class="play-group" title="Sound engine"><i class="music icon"></i>
            <select id="play-sound" aria-label="Sound engine">${SOUND_ENGINES.map(e =>
                `<option value="${e.id}" title="${e.description}">${e.label}</option>`).join("")}</select>
        </label>
        <button type="button" class="ui button" id="sf2-btn" hidden title="Load another .sf2 SoundFont file"><i class="folder open outline icon"></i><span id="sf2-name">.sf2</span></button>
        <input type="file" id="sf2-input" accept=".sf2" hidden>
        <button type="button" class="ui button" id="play-mixer-btn" aria-expanded="false">Mixer</button>
        <button type="button" class="ui button" id="export-mp3-btn" title="Save the score as an MP3 file, as it plays now (tempo, mixer, sound)">
            <i class="download icon"></i>MP3</button>
        <span id="play-status" aria-live="polite"></span>
        <div id="play-mixer" hidden></div>`;
    document.body.appendChild(bar);
    document.body.classList.add("has-playback-bar");

    const $ = id => document.getElementById(id);
    const playBtn = $("play-btn"), stopBtn = $("stop-btn"), seek = $("play-seek"), timeEl = $("play-time"),
        durationEl = $("play-duration"), tempo = $("play-tempo"), tempoValue = $("play-tempo-value"), volume = $("play-volume"),
        loop = $("play-loop"), sound = $("play-sound"), mixerBtn = $("play-mixer-btn"), mixer = $("play-mixer"), status = $("play-status"),
        exportBtn = $("export-mp3-btn");

    let player;
    let seeking = false;
    let needsReload = true;

    const format = seconds => {
        const s = Math.max(0, Math.round(seconds));
        return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
    };

    function createPlayer() {
        const previous = player;
        const wasPlaying = previous?.IsPlaying;
        const position = previous?.CurrentTime ?? 0;
        previous?.dispose();
        const output = sound.value === "synth" ? undefined : new SampledPlaybackOutput({
            engine: sound.value,
            onProgress: (loaded, total) => {
                if (player?.State === PlaybackState.Loading && total > 0) {
                    status.textContent = `Loading sounds… ${Math.round(100 * loaded / total)}%`;
                }
            },
        });
        player = new PlaybackManager(osmd, output);
        if (previous) {
            player.copyMixerFrom(previous);
        }
        player.PlaybackRate = tempo.value / 100;
        player.Volume = volume.value / 100;
        player.Loop = loop.checked;
        player.onStateChange = state => {
            const playing = state === PlaybackState.Playing;
            playBtn.innerHTML = playing ? '<i class="pause icon"></i>' : '<i class="play icon"></i>';
            playBtn.setAttribute("aria-label", playing ? "Pause" : "Play");
            playBtn.classList.toggle("loading", state === PlaybackState.Loading);
            if (state === PlaybackState.Loading) {
                status.textContent = "Loading sounds…";
            } else {
                status.textContent = player.UsingFallbackSynth ? "Samples unavailable: playing with the synth" : "";
            }
        };
        player.onTimeUpdate = (seconds, duration) => {
            timeEl.textContent = format(seconds / player.PlaybackRate);
            durationEl.textContent = format(duration / player.PlaybackRate);
            if (!seeking && duration > 0) {
                seek.value = String(Math.round(1000 * seconds / duration));
            }
        };
        player.onError = error => console.warn("[OSMD demo] Couldn't load the instrument samples, using the synth instead.", error);
        needsReload = true;
        return { wasPlaying, position };
    }

    async function ensureLoaded() {
        if (!osmd.Sheet) {
            return false;
        }
        if (needsReload) {
            needsReload = false;
            await player.load();
            buildMixer();
        }
        return true;
    }

    function buildMixer() {
        const instruments = player.Score?.instruments ?? [];
        mixer.innerHTML = instruments.length === 0 ? "<em>No instruments</em>" : "";
        for (const instrument of instruments) {
            const row = document.createElement("div");
            row.className = "play-mixer-row";
            const name = instrument.name || `Instrument ${instrument.index + 1}`;
            row.innerHTML = `
                <span class="play-mixer-name" title="${instrument.percussion ? "Percussion" : "GM program " + (instrument.midiProgram + 1)}"></span>
                <label><input type="checkbox" class="mute"> Mute</label>
                <label><input type="checkbox" class="solo"> Solo</label>
                <input type="range" class="vol" min="0" max="100" value="100">`;
            row.querySelector(".play-mixer-name").textContent = name;
            row.querySelector(".vol").setAttribute("aria-label", "Volume of " + name);
            row.querySelector(".mute").checked = player.isInstrumentMuted(instrument.index);
            row.querySelector(".solo").checked = player.isInstrumentSolo(instrument.index);
            row.querySelector(".vol").value = String(Math.round(player.getInstrumentVolume(instrument.index) * 100));
            row.querySelector(".mute").onchange = e => player.setInstrumentMuted(instrument.index, e.target.checked);
            row.querySelector(".solo").onchange = e => player.setInstrumentSolo(instrument.index, e.target.checked);
            row.querySelector(".vol").oninput = e => player.setInstrumentVolume(instrument.index, e.target.value / 100);
            mixer.appendChild(row);
        }
    }

    playBtn.onclick = async () => {
        try {
            if (await ensureLoaded()) {
                await player.togglePlay();
            }
        } catch (e) {
            status.textContent = "Playback error: " + (e?.message ?? e);
            console.error(e);
        }
    };
    stopBtn.onclick = () => player.stop();
    seek.oninput = () => {
        seeking = true;
        timeEl.textContent = format(seek.value / 1000 * player.Duration / player.PlaybackRate);
    };
    seek.onchange = async () => {
        seeking = false;
        if (await ensureLoaded()) {
            player.seek(seek.value / 1000 * player.Duration);
        }
    };
    tempo.oninput = () => {
        tempoValue.textContent = tempo.value + "%";
        player.PlaybackRate = tempo.value / 100;
        player.onTimeUpdate?.(player.CurrentTime, player.Duration);
    };
    volume.oninput = () => {
        player.Volume = volume.value / 100;
    };
    loop.onchange = () => {
        player.Loop = loop.checked;
    };
    // remember the chosen engine between visits (not the SoundFont engine: its file has to be picked again)
    const savedEngine = localStorage.getItem("mss-sound-engine");
    if (savedEngine && savedEngine !== "sf2" && SOUND_ENGINES.some(e => e.id === savedEngine)) {
        sound.value = savedEngine;
    }
    const sf2Btn = $("sf2-btn"), sf2Input = $("sf2-input"), sf2Name = $("sf2-name");
    let engineBeforeSf2 = sound.value;
    const updateSf2Button = () => {
        sf2Btn.hidden = sound.value !== "sf2";
        sf2Name.textContent = currentSf2Name() ?? "Choose .sf2";
    };
    sf2Btn.onclick = () => sf2Input.click();
    sf2Input.onchange = async () => {
        const file = sf2Input.files[0];
        sf2Input.value = "";
        if (!file) {
            return;
        }
        status.textContent = `Reading ${file.name}…`;
        try {
            const info = await loadSf2File(file);
            status.textContent = `${info.name}: ${info.presets} presets`;
            setTimeout(() => {
                if (status.textContent.startsWith(info.name)) {
                    status.textContent = "";
                }
            }, 5000);
            sound.value = "sf2";
            await switchEngine();
        } catch (e) {
            status.textContent = "Not a valid SoundFont (.sf2) file";
            console.error(e);
            if (!currentSf2Name()) {
                sound.value = engineBeforeSf2;
            }
        }
        updateSf2Button();
    };
    async function switchEngine() {
        localStorage.setItem("mss-sound-engine", sound.value);
        sound.title = SOUND_ENGINES.find(e => e.id === sound.value)?.description ?? "";
        updateSf2Button();
        const { wasPlaying, position } = createPlayer();
        if (await ensureLoaded()) {
            player.seek(position);
            if (wasPlaying) {
                await player.play();
            }
        }
    }
    sound.title = SOUND_ENGINES.find(e => e.id === sound.value)?.description ?? "";
    sound.onchange = async () => {
        if (sound.value === "sf2" && !currentSf2Name()) {
            sound.value = engineBeforeSf2; // until a file is picked
            sf2Input.click();
            return;
        }
        if (sound.value !== "sf2") {
            engineBeforeSf2 = sound.value;
        }
        await switchEngine();
    };
    mixerBtn.onclick = async () => {
        await ensureLoaded();
        mixer.hidden = !mixer.hidden;
        mixerBtn.setAttribute("aria-expanded", String(!mixer.hidden));
    };
    exportBtn.onclick = async () => {
        if (exportBtn.disabled || !(await ensureLoaded())) {
            return;
        }
        exportBtn.disabled = true;
        exportBtn.classList.add("loading");
        const setStatus = text => {
            status.textContent = text;
        };
        try {
            if (player.IsPlaying) {
                player.pause();
            }
            setStatus("Preparing sounds…");
            const output = sound.value === "synth" ? undefined : new SampledPlaybackOutput({ engine: sound.value, offline: true });
            const buffer = await player.renderAudio({
                output,
                onProgress: f => setStatus(`Rendering audio… ${Math.round(f * 100)}%`),
            });
            const blob = await encodeMp3(buffer, {
                kbps: 192,
                onProgress: f => setStatus(`Encoding MP3… ${Math.round(f * 100)}%`),
            });
            const title = osmd.Sheet?.TitleString || osmd.Sheet?.Title?.text;
            downloadBlob(blob, fileNameFor(title, "mp3"));
            setStatus(`MP3 saved (${(blob.size / 1048576).toFixed(1)} MB)`);
            setTimeout(() => {
                if (status.textContent.startsWith("MP3 saved")) {
                    setStatus("");
                }
            }, 6000);
        } catch (e) {
            setStatus("MP3 export failed: " + (e?.message ?? e));
            console.error(e);
        } finally {
            exportBtn.disabled = false;
            exportBtn.classList.remove("loading");
        }
    };
    window.addEventListener("keydown", e => {
        const target = e.target;
        const inField = target && (target.isContentEditable || /^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(target.tagName));
        if (e.code === "Space" && !inField && !e.repeat) {
            e.preventDefault();
            playBtn.click();
        }
    });

    createPlayer();

    // the page scrolls smoothly with the music
    const follow = setupSmoothFollow(osmd, () => player);
    const followBox = $("play-follow");
    followBox.checked = follow.enabled;
    followBox.onchange = () => follow.setEnabled(followBox.checked);

    return {
        /** Call after a new sheet was loaded (and rendered) or transposed: stops and re-reads the score. */
        reload: (newScore = false) => {
            player.stop();
            if (newScore) {
                player.resetMixer(); // mute/solo/volume were for the instruments of the previous score
            }
            needsReload = true;
            seek.value = "0";
            mixer.hidden = true;
            mixerBtn.setAttribute("aria-expanded", "false");
            // read the score right away (cheap), so duration and mixer are shown; sounds load on the first play
            ensureLoaded().catch(e => console.warn("[OSMD demo] Couldn't read the score for playback.", e));
        },
        player: () => player,
        exportMp3: () => exportBtn.click(),
    };
}
