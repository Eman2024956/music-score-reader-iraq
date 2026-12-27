// Music Score Studio playback. © 2026 Falah.G.Salieh, Baghdad, Iraq.
import { IPlaybackOutput, PlaybackInstrument, PlaybackNote } from "./PlaybackTypes";

/** How a General MIDI family sounds in the synth. */
interface SynthPatch {
    waves: OscillatorType[];
    /** detune of each further oscillator, in cents */
    detune: number;
    /** low-pass cutoff as a multiple of the note frequency */
    brightness: number;
    attack: number;
    /** decaying (plucked/struck) sound: seconds to fade at middle C; 0 = sustained */
    decay: number;
    sustain: number;
    release: number;
    gain: number;
}

const PATCHES: SynthPatch[] = [
    /* 0 piano */ { waves: ["triangle", "sine"], detune: 3, brightness: 8, attack: 0.004, decay: 2.2, sustain: 0, release: 0.25, gain: 0.55 },
    /* 1 chromatic percussion */ { waves: ["sine", "sine"], detune: 1200, brightness: 10, attack: 0.002, decay: 1.4, sustain: 0, release: 0.3, gain: 0.5 },
    /* 2 organ */ { waves: ["sine", "square"], detune: 1200, brightness: 4, attack: 0.02, decay: 0, sustain: 0.8, release: 0.08, gain: 0.25 },
    /* 3 guitar */ { waves: ["sawtooth", "triangle"], detune: 4, brightness: 5, attack: 0.003, decay: 1.6, sustain: 0, release: 0.15, gain: 0.35 },
    /* 4 bass */ { waves: ["triangle", "sawtooth"], detune: 0, brightness: 3, attack: 0.005, decay: 2.5, sustain: 0, release: 0.12, gain: 0.6 },
    /* 5 strings */ { waves: ["sawtooth", "sawtooth"], detune: 7, brightness: 4, attack: 0.08, decay: 0, sustain: 0.85, release: 0.25, gain: 0.22 },
    /* 6 ensemble */ { waves: ["sawtooth", "sawtooth"], detune: 10, brightness: 3.5, attack: 0.12, decay: 0, sustain: 0.85, release: 0.35, gain: 0.2 },
    /* 7 brass */ { waves: ["sawtooth"], detune: 0, brightness: 5, attack: 0.04, decay: 0, sustain: 0.8, release: 0.12, gain: 0.28 },
    /* 8 reed */ { waves: ["square", "triangle"], detune: 0, brightness: 4, attack: 0.03, decay: 0, sustain: 0.85, release: 0.1, gain: 0.22 },
    /* 9 pipe */ { waves: ["sine", "triangle"], detune: 1200, brightness: 3, attack: 0.04, decay: 0, sustain: 0.85, release: 0.12, gain: 0.35 },
    /* 10 synth lead */ { waves: ["square", "sawtooth"], detune: 6, brightness: 6, attack: 0.01, decay: 0, sustain: 0.8, release: 0.1, gain: 0.2 },
    /* 11 synth pad */ { waves: ["sawtooth", "triangle"], detune: 12, brightness: 2.5, attack: 0.3, decay: 0, sustain: 0.8, release: 0.6, gain: 0.2 },
    /* 12 synth fx */ { waves: ["triangle", "sine"], detune: 15, brightness: 4, attack: 0.05, decay: 0, sustain: 0.7, release: 0.5, gain: 0.25 },
    /* 13 ethnic */ { waves: ["sawtooth", "triangle"], detune: 5, brightness: 5, attack: 0.004, decay: 1.4, sustain: 0, release: 0.15, gain: 0.35 },
    /* 14 percussive */ { waves: ["sine", "triangle"], detune: 0, brightness: 6, attack: 0.002, decay: 0.8, sustain: 0, release: 0.1, gain: 0.5 },
    /* 15 sound effects */ { waves: ["triangle"], detune: 0, brightness: 4, attack: 0.01, decay: 0, sustain: 0.7, release: 0.2, gain: 0.25 },
];

/**
 * A playback output that needs no downloads: Web Audio oscillators shaped per General MIDI instrument family,
 * and synthesized drums for percussion parts. Also the fallback of the sample based outputs.
 */
export class SynthPlaybackOutput implements IPlaybackOutput {
    private context: AudioContext;
    private destination: AudioNode;
    private instruments: PlaybackInstrument[] = [];
    private noiseBuffer: AudioBuffer;
    private active: Set<{ sources: AudioScheduledSourceNode[], gain: GainNode }> = new Set();

    public async load(context: AudioContext, destination: AudioNode, instruments: PlaybackInstrument[]): Promise<void> {
        this.context = context;
        this.destination = destination;
        this.instruments = instruments;
        if (!this.noiseBuffer || this.noiseBuffer.sampleRate !== context.sampleRate) {
            const length: number = context.sampleRate; // 1 second of white noise, looped where needed
            this.noiseBuffer = context.createBuffer(1, length, context.sampleRate);
            const data: Float32Array = this.noiseBuffer.getChannelData(0);
            for (let i: number = 0; i < length; i++) {
                data[i] = Math.random() * 2 - 1;
            }
        }
    }

    public playNote(note: PlaybackNote, time: number, duration: number): void {
        if (!this.context) {
            return;
        }
        if (note.percussion || this.instruments[note.instrumentIndex]?.percussion) {
            this.playDrum(note.midi, time, note.velocity);
            return;
        }
        const program: number = this.instruments[note.instrumentIndex]?.midiProgram ?? 0;
        const patch: SynthPatch = PATCHES[Math.floor(program / 8)] ?? PATCHES[0];
        const ctx: AudioContext = this.context;
        const frequency: number = 440 * Math.pow(2, (note.midi + (note.detune ?? 0) / 100 - 69) / 12);
        const level: number = patch.gain * Math.pow(note.velocity / 127, 1.6);

        const gain: GainNode = ctx.createGain();
        const filter: BiquadFilterNode = ctx.createBiquadFilter();
        filter.type = "lowpass";
        // louder notes are brighter
        filter.frequency.value = Math.min(18000, frequency * patch.brightness * (0.6 + note.velocity / 127));
        filter.Q.value = 0.7;
        filter.connect(gain);
        gain.connect(this.destination);

        const sources: AudioScheduledSourceNode[] = [];
        patch.waves.forEach((wave: OscillatorType, i: number) => {
            const osc: OscillatorNode = ctx.createOscillator();
            osc.type = wave;
            osc.frequency.value = frequency;
            osc.detune.value = i * patch.detune;
            const oscGain: GainNode = ctx.createGain();
            oscGain.gain.value = i === 0 ? 1 : 0.5;
            osc.connect(oscGain).connect(filter);
            sources.push(osc);
        });

        const g: AudioParam = gain.gain;
        const end: number = time + duration;
        g.setValueAtTime(0, time);
        g.linearRampToValueAtTime(level, time + patch.attack);
        let stopTime: number;
        if (patch.decay > 0) {
            // struck/plucked: fades on its own, higher notes faster; released at the note end
            const decay: number = patch.decay * Math.pow(2, -(note.midi - 60) / 24);
            g.setTargetAtTime(0, time + patch.attack, decay / 3);
            g.setTargetAtTime(0, Math.max(end, time + patch.attack), patch.release / 3);
            stopTime = Math.max(end, time + patch.attack) + patch.release * 2;
        } else {
            g.setTargetAtTime(level * patch.sustain, time + patch.attack, 0.1);
            g.setTargetAtTime(0, Math.max(end, time + patch.attack), patch.release / 3);
            stopTime = Math.max(end, time + patch.attack) + patch.release * 2;
        }
        this.startSources(sources, gain, time, stopTime);
    }

    public stopAll(): void {
        if (!this.context) {
            return;
        }
        const now: number = this.context.currentTime;
        for (const voice of this.active) {
            voice.gain.gain.cancelScheduledValues(now);
            voice.gain.gain.setTargetAtTime(0, now, 0.01);
            for (const source of voice.sources) {
                try {
                    source.stop(now + 0.05);
                } catch {
                    // already stopped
                }
            }
        }
        this.active.clear();
    }

    public dispose(): void {
        this.stopAll();
        this.context = undefined;
        this.destination = undefined;
    }

    private startSources(sources: AudioScheduledSourceNode[], gain: GainNode, time: number, stopTime: number): void {
        const voice: { sources: AudioScheduledSourceNode[], gain: GainNode } = { sources, gain };
        this.active.add(voice);
        for (const source of sources) {
            source.start(time);
            source.stop(stopTime);
        }
        sources[0].onended = (): void => {
            this.active.delete(voice);
            gain.disconnect();
        };
    }

    /** Synthesized General MIDI drums (kick, snare, toms, hi-hats, cymbals; others as a short click). */
    private playDrum(key: number, time: number, velocity: number): void {
        const ctx: AudioContext = this.context;
        const level: number = 0.9 * Math.pow(velocity / 127, 1.4);
        const out: GainNode = ctx.createGain();
        out.connect(this.destination);
        const sources: AudioScheduledSourceNode[] = [];

        const noise: (type: BiquadFilterType, freq: number, decay: number, gain: number) => void =
            (type: BiquadFilterType, freq: number, decay: number, gain: number): void => {
                const src: AudioBufferSourceNode = ctx.createBufferSource();
                src.buffer = this.noiseBuffer;
                src.loop = true;
                const filter: BiquadFilterNode = ctx.createBiquadFilter();
                filter.type = type;
                filter.frequency.value = freq;
                const env: GainNode = ctx.createGain();
                env.gain.setValueAtTime(gain * level, time);
                env.gain.exponentialRampToValueAtTime(0.001, time + decay);
                src.connect(filter).connect(env).connect(out);
                sources.push(src);
            };
        const tone: (startFreq: number, endFreq: number, decay: number, gain: number) => void =
            (startFreq: number, endFreq: number, decay: number, gain: number): void => {
                const osc: OscillatorNode = ctx.createOscillator();
                osc.type = "sine";
                osc.frequency.setValueAtTime(startFreq, time);
                osc.frequency.exponentialRampToValueAtTime(endFreq, time + decay * 0.6);
                const env: GainNode = ctx.createGain();
                env.gain.setValueAtTime(gain * level, time);
                env.gain.exponentialRampToValueAtTime(0.001, time + decay);
                osc.connect(env).connect(out);
                sources.push(osc);
            };

        let length: number;
        if (key === 35 || key === 36) { // bass drums
            tone(150, 45, 0.35, 1.2);
            noise("lowpass", 1200, 0.02, 0.3);
            length = 0.4;
        } else if (key === 38 || key === 40 || key === 37 || key === 39) { // snares, side stick, clap
            noise("bandpass", key === 37 ? 2500 : 1800, key === 37 ? 0.05 : 0.18, 0.9);
            tone(220, 160, 0.1, key === 37 ? 0.2 : 0.5);
            length = 0.25;
        } else if ([41, 43, 45, 47, 48, 50].indexOf(key) >= 0) { // toms, low to high
            const freq: number = 80 + (key - 41) * 18;
            tone(freq * 1.6, freq, 0.4, 1);
            length = 0.45;
        } else if (key === 42 || key === 44) { // closed / pedal hi-hat
            noise("highpass", 7000, 0.05, 0.5);
            length = 0.08;
        } else if (key === 46) { // open hi-hat
            noise("highpass", 7000, 0.35, 0.45);
            length = 0.4;
        } else if ([49, 52, 55, 57].indexOf(key) >= 0) { // crash, china, splash
            noise("highpass", 5000, 1.4, 0.45);
            length = 1.5;
        } else if (key === 51 || key === 53 || key === 59) { // ride, ride bell
            noise("highpass", 8000, 0.7, 0.3);
            tone(key === 53 ? 1400 : 900, key === 53 ? 1400 : 880, 0.5, 0.08);
            length = 0.8;
        } else { // other percussion: a short pitched click
            noise("bandpass", 1500 + (key % 12) * 300, 0.06, 0.8);
            length = 0.1;
        }
        this.startSources(sources, out, time, time + length);
    }
}
