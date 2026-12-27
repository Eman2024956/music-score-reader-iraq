// Music Score Studio playback. © 2026 Falah.G.Salieh, Baghdad, Iraq.
import {
    Soundfont, Soundfont2, SplendidGrandPiano, ElectricPiano, Mallet, Smolken, Reverb, Scheduler, getSoundfontNames,
} from "smplr";
import { SoundFont2 } from "soundfont2";
import { SynthPlaybackOutput } from "../src/Plugins/Playback/SynthPlaybackOutput";
import { MidiInstrument } from "../src/MusicalScore/VoiceData/Instructions/ClefInstruction";

/**
 * The sound engines the player offers. `synth` needs no downloads; the others load samples from the web on demand
 * (smplr: General MIDI soundfonts, the Splendid Grand Piano (Steinway, 4 velocity layers), Greg Sullivan's electric
 * pianos, Versilian mallets and Smolken's double bass).
 */
export const SOUND_ENGINES = [
    { id: "studio", label: "Studio mix (best)", description: "Steinway grand for pianos, real mallets, double bass and HQ General MIDI for the rest" },
    { id: "MusyngKite", label: "General MIDI · HQ", description: "MusyngKite soundfont: every instrument, richest samples" },
    { id: "FluidR3_GM", label: "General MIDI · light", description: "FluidR3 soundfont: every instrument, smaller downloads" },
    { id: "grand", label: "Concert grand piano", description: "All parts on a sampled Steinway grand (4 velocity layers)" },
    { id: "cp80", label: "Electric grand (CP80)", description: "All parts on a Yamaha CP80 electric grand" },
    { id: "rhodes", label: "Electric piano (Wurlitzer)", description: "All parts on a Wurlitzer EP200" },
    { id: "vibes", label: "Vibraphone", description: "All parts on a sampled vibraphone" },
    { id: "sf2", label: "SoundFont file (.sf2)…", description: "Your own SoundFont: each part plays its General MIDI preset from the file" },
    { id: "synth", label: "Synth (offline)", description: "Built-in synthesizer, no downloads" },
];

/** The SoundFont file loaded by the user (see loadSf2File), shared by all players. */
let currentSf2;

/**
 * Reads a .sf2 file (File or ArrayBuffer) once, for the "sf2" engine.
 * @returns {Promise<{name: string, presets: number, instruments: number}>}
 */
export async function loadSf2File(file, name) {
    const buffer = file instanceof ArrayBuffer ? file : await file.arrayBuffer();
    const data = new Uint8Array(buffer);
    const soundfont = new SoundFont2(data);
    // many .sf2 files give each zone's real root key in the "overridingRootKey" generator (58), which smplr reads from zone.rootKey
    for (const instrument of soundfont.instruments) {
        for (const zone of instrument.zones) {
            const rootKey = zone.generators?.[58]?.value;
            if (rootKey !== undefined && rootKey >= 0 && rootKey <= 127) {
                zone.rootKey = rootKey;
            }
        }
    }
    if (currentSf2?.url) {
        URL.revokeObjectURL(currentSf2.url);
    }
    currentSf2 = {
        name: name || file.name || "soundfont.sf2",
        soundfont,
        url: URL.createObjectURL(new Blob([data])),
    };
    return { name: currentSf2.name, presets: soundfont.presets.length, instruments: soundfont.instruments.length };
}

/** The loaded SoundFont's name, or undefined. */
export function currentSf2Name() {
    return currentSf2?.name;
}

/** The SF2 instrument (by name) that a General MIDI program plays: the preset with that program in bank 0 (128 for drums). */
function sf2InstrumentFor(program, percussion) {
    const presets = currentSf2.soundfont.presets;
    const bank = percussion ? 128 : 0;
    const preset = presets.find(p => p.header.bank === bank && p.header.preset === (percussion ? 0 : program))
        ?? (percussion ? presets.find(p => p.header.bank === 128) : undefined)
        ?? presets.find(p => p.header.preset === program)
        ?? presets.find(p => p.header.bank === 0 && p.header.preset === 0)
        ?? presets[0];
    // a preset can layer several instruments: take the one covering the most keys
    let best, bestWidth = -1;
    for (const zone of preset?.zones ?? []) {
        if (!zone.instrument) {
            continue;
        }
        const range = zone.generators?.[43]?.range; // keyRange
        const width = range ? range.hi - range.lo : 128;
        if (width > bestWidth) {
            best = zone.instrument;
            bestWidth = width;
        }
    }
    return best?.header?.name ?? currentSf2.soundfont.instruments[0]?.header.name;
}

const P = MidiInstrument;

/**
 * A PlaybackManager output playing sampled instruments, chosen per score instrument by the sound engine;
 * percussion parts use synthesized drums. If samples can't be loaded, PlaybackManager falls back to its synth.
 */
export class SampledPlaybackOutput {
    /**
     * @param {{engine?: string, reverb?: number, offline?: boolean, onProgress?: (loaded: number, total: number) => void}} options
     *   engine: an id of SOUND_ENGINES (default "studio"); reverb: 0-1 send level (default 0.15);
     *   offline: true for rendering in an OfflineAudioContext (PlaybackManager.renderAudio()): notes are handed to the audio
     *   graph at once, as the offline clock doesn't run in real time.
     */
    constructor(options = {}) {
        this.engine = options.engine || "studio";
        this.reverbMix = options.reverb ?? 0.15;
        this.onProgress = options.onProgress;
        this.offline = !!options.offline;
        this.players = new Map(); // spec key -> smplr instrument, cached across scores
        this.playerForInstrument = [];
        this.drums = new SynthPlaybackOutput();
        this.context = undefined;
        this.normalizedNames = undefined;
    }

    async load(context, destination, instruments) {
        if (this.context !== context || this.destination !== destination) {
            this.disposePlayers();
            this.context = context;
            this.destination = destination;
            try {
                this.reverb = Reverb(context);
            } catch (e) {
                this.reverb = undefined; // e.g. no AudioWorklet support: play dry
            }
        }
        await this.drums.load(context, destination, instruments);

        if (this.engine === "sf2" && !currentSf2) {
            throw new Error("No SoundFont file loaded");
        }
        const specs = instruments.map(i => this.engine === "sf2" ? this.sf2Spec(i.midiProgram, i.percussion)
            : i.percussion ? undefined : this.specFor(i.midiProgram));
        const unique = new Map();
        for (const spec of specs) {
            if (spec && !unique.has(spec.key)) {
                unique.set(spec.key, spec);
            }
        }
        const progress = new Map([...unique.keys()].map(k => [k, { loaded: 0, total: 1 }]));
        const report = () => {
            let loaded = 0, total = 0;
            for (const p of progress.values()) {
                loaded += p.loaded;
                total += p.total;
            }
            this.onProgress?.(loaded, total);
        };
        for (const [key, spec] of unique) {
            if (this.players.has(key)) {
                progress.set(key, { loaded: 1, total: 1 });
                continue;
            }
            const player = spec.create(context, {
                destination,
                ...(this.offline ? { scheduler: Scheduler(context, { lookaheadMs: 1e10 }) } : {}),
                onLoadProgress: ({ loaded, total }) => {
                    progress.set(key, { loaded, total });
                    report();
                },
            });
            if (this.reverb) {
                try {
                    player.output.addEffect("reverb", this.reverb, this.reverbMix);
                } catch (e) {
                    // play dry
                }
            }
            this.players.set(key, player);
            if (spec.init) {
                player.initialized = player.ready.then(() => spec.init(player));
            }
        }
        report();
        // wait for every sample: the first notes must not be missing
        await Promise.all([...unique.keys()].map(key => this.players.get(key).initialized ?? this.players.get(key).ready));
        this.playerForInstrument = specs.map(spec => spec && this.players.get(spec.key));
        this.rangeForInstrument = specs.map(spec => spec?.range);
    }

    playNote(note, time, duration) {
        const player = this.playerForInstrument[note.instrumentIndex];
        if (!player) {
            this.drums.playNote(note, time, duration);
            return;
        }
        let midi = note.midi;
        const range = this.rangeForInstrument[note.instrumentIndex];
        if (range) { // e.g. the double bass samples: fold far-away notes by octaves into the sampled range
            while (midi < range[0]) {
                midi += 12;
            }
            while (midi > range[1]) {
                midi -= 12;
            }
        }
        player.start({ note: midi, velocity: note.velocity, time, duration, detune: note.detune || 0 }); // detune: quarter tones
    }

    stopAll() {
        for (const player of this.players.values()) {
            player.stop();
        }
        this.drums.stopAll();
    }

    dispose() {
        this.disposePlayers();
        this.drums.dispose();
    }

    disposePlayers() {
        for (const player of this.players.values()) {
            try {
                player.stop();
                player.dispose?.();
            } catch (e) {
                // already gone
            }
        }
        this.players.clear();
        this.playerForInstrument = [];
    }

    /** The "sf2" engine: one smplr Soundfont2 player per SF2 instrument used, from the parsed file. */
    sf2Spec(program, percussion) {
        const instrumentName = sf2InstrumentFor(program, percussion);
        const sf2 = currentSf2;
        return {
            key: "sf2:" + sf2.url + ":" + instrumentName,
            create: (ctx, o) => Soundfont2(ctx, { ...o, url: sf2.url, createSoundfont: () => sf2.soundfont }),
            init: player => player.loadInstrument(instrumentName),
        };
    }

    /** Which sampled instrument plays a General MIDI program with the current engine. */
    specFor(program) {
        const soundfont = kit => {
            const name = this.soundfontName(program);
            return { key: "sf:" + kit + ":" + name, create: (ctx, o) => Soundfont(ctx, { ...o, instrument: name, kit }) };
        };
        const grand = { key: "grand", create: (ctx, o) => SplendidGrandPiano(ctx, { ...o, decayTime: 0.6 }) };
        const epiano = instrument => ({ key: "ep:" + instrument, create: (ctx, o) => ElectricPiano(ctx, { ...o, instrument }) });
        const mallet = instrument => ({ key: "mallet:" + instrument, create: (ctx, o) => Mallet(ctx, { ...o, instrument }) });
        const bass = instrument => ({
            key: "bass:" + instrument, range: [28, 67], // E1 to G4
            create: (ctx, o) => Smolken(ctx, { ...o, instrument }),
        });
        switch (this.engine) {
            case "MusyngKite":
            case "FluidR3_GM":
                return soundfont(this.engine);
            case "grand":
                return grand;
            case "cp80":
                return epiano("CP80");
            case "rhodes":
                return epiano("WurlitzerEP200");
            case "vibes":
                return mallet("Vibraphone - Soft Mallets");
            case "studio":
            default:
                switch (program) {
                    case P.Acoustic_Grand_Piano:
                    case P.Bright_Acoustic_Piano:
                    case P.Honky_tonk_Piano:
                        return grand;
                    case P.Electric_Grand_Piano:
                        return epiano("CP80");
                    case P.Electric_Piano_1:
                    case P.Electric_Piano_2:
                        return epiano("WurlitzerEP200");
                    case P.Vibraphone:
                        return mallet("Vibraphone - Soft Mallets");
                    case P.Xylophone:
                    case P.Marimba:
                        return mallet("Xylophone - Medium Mallets");
                    case P.Tubular_Bells:
                        return mallet("Tubular Bells 1");
                    case P.Contrabass:
                        return bass("Arco");
                    case P.Acoustic_Bass:
                        return bass("Pizzicato");
                    default:
                        return soundfont("MusyngKite");
                }
        }
    }

    /** The soundfont file name for a General MIDI program, e.g. 0 -> "acoustic_grand_piano". */
    soundfontName(program) {
        if (!this.normalizedNames) {
            this.normalizedNames = new Map(getSoundfontNames().map(name => [name.replace(/[^a-z0-9]/g, ""), name]));
        }
        const enumName = program === MidiInstrument.Synth_Voice ? "synth_choir" : MidiInstrument[program];
        const name = enumName && this.normalizedNames.get(enumName.toLowerCase().replace(/[^a-z0-9]/g, ""));
        return name || "acoustic_grand_piano";
    }
}
