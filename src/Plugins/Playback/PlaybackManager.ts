// Music Score Studio playback. © 2026 Falah.G.Salieh, Baghdad, Iraq.
import { OpenSheetMusicDisplay } from "../../OpenSheetMusicDisplay/OpenSheetMusicDisplay";
import { Cursor } from "../../OpenSheetMusicDisplay/Cursor";
import { PlaybackScoreReader, PlaybackScoreReaderOptions } from "./PlaybackScoreReader";
import { SynthPlaybackOutput } from "./SynthPlaybackOutput";
import { IPlaybackOutput, PlaybackNote, PlaybackScore, PlaybackState, PlaybackStep } from "./PlaybackTypes";

/** Options of the PlaybackManager. */
export interface PlaybackManagerOptions extends PlaybackScoreReaderOptions {
    /** How far ahead notes are scheduled, in seconds. Default 0.25. */
    lookahead?: number;
    /** Whether the cursor follows the music (shown while playing). Default true. */
    moveCursor?: boolean;
    /** Start again from the beginning at the end. Default false. */
    loop?: boolean;
}

/**
 * Plays the score loaded in an OpenSheetMusicDisplay, with the cursor following along.
 *
 *     const player = new PlaybackManager(osmd);       // or new PlaybackManager(osmd, new MySampleOutput())
 *     await osmd.load(xml); osmd.render();
 *     await player.load();                            // after each load() / transpose of the sheet
 *     await player.play();                            // must be called from a user gesture the first time (browser audio policy)
 *     player.pause(); player.stop(); player.seek(12.5); player.seekToMeasure(9);
 *     player.PlaybackRate = 0.75; player.Volume = 0.8; player.setInstrumentMuted(1, true);
 *
 * Notes are scheduled slightly ahead on the Web Audio clock (sample-accurate, no timer jitter),
 * and the cursor is moved on animation frames to match what is heard.
 */
export class PlaybackManager {
    /** Called when the state changes (playing, paused, stopped, loading). */
    public onStateChange: (state: PlaybackState) => void;
    /** Called about 60 times a second while playing, and on seek, with the current position in score seconds. */
    public onTimeUpdate: (seconds: number, duration: number) => void;
    /** Called when loading sounds fails (playback then falls back to the synth). */
    public onError: (error: unknown) => void;

    private osmd: OpenSheetMusicDisplay;
    private output: IPlaybackOutput;
    private fallbackOutput: SynthPlaybackOutput;
    private usingFallback: boolean = false;
    private options: PlaybackManagerOptions;
    private score: PlaybackScore;
    private context: AudioContext;
    private masterGain: GainNode;
    private compressor: DynamicsCompressorNode;
    private state: PlaybackState = PlaybackState.Stopped;
    private outputLoaded: boolean = false;
    private loadPromise: Promise<void>;

    /** Score position (seconds) when playback was (re)started, and the AudioContext time it maps to. */
    private anchorScoreTime: number = 0;
    private anchorContextTime: number = 0;
    /** Score position while not playing. */
    private position: number = 0;
    private playbackRate: number = 1;
    private volume: number = 0.9;
    private nextNoteIndex: number = 0;
    private cursorStepIndex: number = 0;
    /** The cursor's enrolled timestamp when playback last moved it: if it differs on play, the user moved the cursor. */
    private cursorTimestampSetByPlayer: number = undefined;
    private mutedInstruments: Set<number> = new Set();
    private soloInstruments: Set<number> = new Set();
    private instrumentVolumes: Map<number, number> = new Map();
    private schedulerTimer: ReturnType<typeof setInterval>;
    private animationFrame: number;

    constructor(osmd: OpenSheetMusicDisplay, output?: IPlaybackOutput, options: PlaybackManagerOptions = {}) {
        this.osmd = osmd;
        this.fallbackOutput = new SynthPlaybackOutput();
        this.output = output ?? this.fallbackOutput;
        this.options = { lookahead: 0.25, moveCursor: true, loop: false, ...options };
    }

    // ---------- public API ----------

    /** Reads the sheet loaded in osmd (call again after osmd.load() or a transposition) and prepares the sounds. */
    public async load(): Promise<void> {
        this.stop();
        const sheet: typeof this.osmd.Sheet = this.osmd.Sheet;
        if (!sheet) {
            throw new Error("PlaybackManager.load(): no sheet loaded in OSMD yet (call osmd.load() first).");
        }
        const cursor: Cursor = this.osmd.cursor;
        cursor?.reset(); // sets the sheet's selection start/end from the draw range, which the reader's iterator starts from
        this.score = new PlaybackScoreReader().read(sheet, {
            ...this.options,
            skipInvisibleNotes: this.options.skipInvisibleNotes ?? cursor?.SkipInvisibleNotes ?? true,
            endMeasureIndex: this.options.endMeasureIndex ?? Math.min(sheet.SourceMeasures.length - 1, this.osmd.EngravingRules.MaxMeasureToDrawIndex),
        });
        this.position = 0;
        this.cursorStepIndex = 0;
        this.cursorTimestampSetByPlayer = cursor?.Iterator?.CurrentEnrolledTimestamp.RealValue;
        this.outputLoaded = false;
        this.loadPromise = undefined;
        if (this.context) {
            await this.loadOutput(); // otherwise loaded on first play, when the AudioContext may be created
        }
        this.emitTime();
    }

    /** Starts or resumes playback (from the cursor, if the user moved it while stopped or paused). */
    public async play(): Promise<void> {
        if (!this.score) {
            await this.load();
        }
        if (this.state === PlaybackState.Playing || this.state === PlaybackState.Loading) {
            return;
        }
        this.ensureContext();
        if (this.context.state === "suspended") {
            await this.context.resume();
        }
        if (!this.outputLoaded) {
            this.setState(PlaybackState.Loading);
            await this.loadOutput();
            if ((this.state as PlaybackState) !== PlaybackState.Loading) {
                return; // stopped while loading
            }
        }
        this.syncPositionFromCursor();
        if (this.position >= this.score.duration - 0.01) {
            this.position = 0;
        }
        this.startScheduling(this.position);
        this.setState(PlaybackState.Playing);
    }

    public pause(): void {
        if (this.state !== PlaybackState.Playing) {
            if (this.state === PlaybackState.Loading) {
                this.setState(PlaybackState.Paused);
            }
            return;
        }
        this.position = this.currentScoreTime();
        this.stopScheduling();
        this.setState(PlaybackState.Paused);
        this.emitTime();
    }

    public async togglePlay(): Promise<void> {
        if (this.state === PlaybackState.Playing) {
            this.pause();
        } else {
            await this.play();
        }
    }

    /** Stops and goes back to the start (the cursor too). */
    public stop(): void {
        this.stopScheduling();
        this.position = 0;
        if (this.score && this.options.moveCursor) {
            this.moveCursorToStep(0);
        }
        this.setState(PlaybackState.Stopped);
        this.emitTime();
    }

    /** Jumps to a position in score seconds (see Duration), playing on from there if playing. */
    public seek(seconds: number): void {
        if (!this.score) {
            return;
        }
        const target: number = Math.max(0, Math.min(seconds, this.score.duration));
        if (this.state === PlaybackState.Playing) {
            this.stopScheduling();
            this.startScheduling(target);
        } else {
            this.position = target;
        }
        if (this.options.moveCursor) {
            this.moveCursorToStep(this.stepIndexAt(target));
        }
        this.emitTime();
    }

    /** Jumps to the first time a measure is played, by its printed number (e.g. 1 for the first full measure). */
    public seekToMeasure(measureNumber: number): void {
        const measures: typeof this.osmd.Sheet.SourceMeasures = this.osmd.Sheet?.SourceMeasures ?? [];
        const measureIndex: number = measures.findIndex((m: typeof measures[0]) => m.MeasureNumber === measureNumber);
        const step: PlaybackStep = this.score?.steps.find((s: PlaybackStep) => s.measureIndex >= measureIndex);
        if (measureIndex >= 0 && step) {
            this.seek(step.time);
        }
    }

    /**
     * Renders the whole score to audio, much faster than real time, as it would play now:
     * with the current tempo factor, master volume and the mute/solo/volume of each instrument.
     * @param options.output a fresh output for the rendering (default: a SynthPlaybackOutput). Don't pass the one playing live:
     *   outputs are bound to their AudioContext.
     * @param options.sampleRate default 44100. options.tail: seconds of silence for the last notes to ring out (default 2).
     * @param options.onProgress called with 0-1 while rendering.
     */
    public async renderAudio(options: {
        output?: IPlaybackOutput; sampleRate?: number; tail?: number; onProgress?: (fraction: number) => void;
    } = {}): Promise<AudioBuffer> {
        if (!this.score) {
            await this.load();
        }
        const sampleRate: number = options.sampleRate ?? 44100;
        const seconds: number = this.score.duration / this.playbackRate + (options.tail ?? 2) + 0.1;
        const length: number = Math.ceil(seconds * sampleRate);
        const offline: OfflineAudioContext = new OfflineAudioContext(2, length, sampleRate);
        const context: AudioContext = offline as unknown as AudioContext; // outputs only use what both contexts have
        const compressor: DynamicsCompressorNode = this.createCompressor(context);
        const master: GainNode = offline.createGain();
        master.gain.value = this.volume;
        master.connect(compressor).connect(offline.destination);

        const output: IPlaybackOutput = options.output ?? new SynthPlaybackOutput();
        const fallback: SynthPlaybackOutput = new SynthPlaybackOutput();
        await fallback.load(context, master, this.score.instruments);
        let renderOutput: IPlaybackOutput = output;
        if (output !== fallback) {
            try {
                await output.load(context, master, this.score.instruments);
            } catch (error) {
                renderOutput = fallback;
                this.onError?.(error);
            }
        }
        const offset: number = 0.05;
        for (const note of this.score.notes) {
            const gain: number = this.instrumentGain(note.instrumentIndex);
            if (gain <= 0) {
                continue;
            }
            const played: PlaybackNote = gain === 1 ? note : { ...note, velocity: Math.max(1, Math.round(note.velocity * gain)) };
            renderOutput.playNote(played, offset + note.start / this.playbackRate, note.duration / this.playbackRate);
        }
        if (options.onProgress) {
            // OfflineAudioContext has no progress event: suspend at every 5% to report it
            for (let i: number = 1; i < 20; i++) {
                const time: number = Math.floor(length * i / 20) / sampleRate;
                void offline.suspend(time).then(() => {
                    options.onProgress(i / 20);
                    void offline.resume();
                });
            }
        }
        const buffer: AudioBuffer = await offline.startRendering();
        options.onProgress?.(1);
        output.dispose();
        fallback.dispose();
        return buffer;
    }

    /** Releases the audio resources (the AudioContext is closed). */
    public dispose(): void {
        this.stopScheduling();
        this.output.dispose();
        if (this.output !== this.fallbackOutput) {
            this.fallbackOutput.dispose();
        }
        void this.context?.close();
        this.context = undefined;
    }

    public setInstrumentMuted(instrumentIndex: number, muted: boolean): void {
        if (muted) {
            this.mutedInstruments.add(instrumentIndex);
        } else {
            this.mutedInstruments.delete(instrumentIndex);
        }
        this.rescheduleIfPlaying();
    }
    /** Takes over the mute/solo/volume settings of another player, e.g. when switching to another sound output. */
    public copyMixerFrom(other: PlaybackManager): void {
        this.mutedInstruments = new Set(other.mutedInstruments);
        this.soloInstruments = new Set(other.soloInstruments);
        this.instrumentVolumes = new Map(other.instrumentVolumes);
        this.rescheduleIfPlaying();
    }
    /** Unmutes, unsolos and resets the volume of all instruments. */
    public resetMixer(): void {
        this.mutedInstruments.clear();
        this.soloInstruments.clear();
        this.instrumentVolumes.clear();
        this.rescheduleIfPlaying();
    }
    public isInstrumentSolo(instrumentIndex: number): boolean {
        return this.soloInstruments.has(instrumentIndex);
    }
    public getInstrumentVolume(instrumentIndex: number): number {
        return this.instrumentVolumes.get(instrumentIndex) ?? 1;
    }
    public isInstrumentMuted(instrumentIndex: number): boolean {
        return this.mutedInstruments.has(instrumentIndex);
    }
    /** Solo: only soloed instruments are heard while any instrument is soloed. */
    public setInstrumentSolo(instrumentIndex: number, solo: boolean): void {
        if (solo) {
            this.soloInstruments.add(instrumentIndex);
        } else {
            this.soloInstruments.delete(instrumentIndex);
        }
        this.rescheduleIfPlaying();
    }
    /** Volume of one instrument, 0-1 (default 1). */
    public setInstrumentVolume(instrumentIndex: number, volume: number): void {
        this.instrumentVolumes.set(instrumentIndex, Math.max(0, Math.min(1, volume)));
        this.rescheduleIfPlaying();
    }

    public get State(): PlaybackState {
        return this.state;
    }
    public get IsPlaying(): boolean {
        return this.state === PlaybackState.Playing;
    }
    /** Current position in score seconds (at tempo 100%). */
    public get CurrentTime(): number {
        return this.state === PlaybackState.Playing ? this.currentScoreTime() : this.position;
    }
    /** Length of the score in seconds (at tempo 100%, repeats included). */
    public get Duration(): number {
        return this.score?.duration ?? 0;
    }
    public get Score(): PlaybackScore {
        return this.score;
    }
    /** Whether the synth is playing because the given output failed to load. */
    public get UsingFallbackSynth(): boolean {
        return this.usingFallback;
    }
    /** Tempo factor, e.g. 0.5 = half speed. 0.1-4. */
    public get PlaybackRate(): number {
        return this.playbackRate;
    }
    public set PlaybackRate(value: number) {
        const rate: number = Math.max(0.1, Math.min(4, value));
        if (rate === this.playbackRate) {
            return;
        }
        const position: number = this.CurrentTime;
        this.playbackRate = rate;
        if (this.state === PlaybackState.Playing) {
            this.stopScheduling();
            this.startScheduling(position);
        }
    }
    /** Master volume 0-1. */
    public get Volume(): number {
        return this.volume;
    }
    public set Volume(value: number) {
        this.volume = Math.max(0, Math.min(1, value));
        if (this.masterGain && this.context) {
            this.masterGain.gain.setTargetAtTime(this.volume, this.context.currentTime, 0.02);
        }
    }
    public get Loop(): boolean {
        return this.options.loop;
    }
    public set Loop(value: boolean) {
        this.options.loop = value;
    }
    public get MoveCursor(): boolean {
        return this.options.moveCursor;
    }
    public set MoveCursor(value: boolean) {
        this.options.moveCursor = value;
    }

    // ---------- audio setup ----------

    private ensureContext(): void {
        if (this.context) {
            return;
        }
        const AudioContextClass: typeof AudioContext = window.AudioContext
            ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        this.context = new AudioContextClass({ latencyHint: "interactive" });
        this.compressor = this.createCompressor(this.context);
        this.masterGain = this.context.createGain();
        this.masterGain.gain.value = this.volume;
        this.masterGain.connect(this.compressor).connect(this.context.destination);
    }

    /** A gentle compressor that keeps dense chords and many instruments from clipping. */
    private createCompressor(context: AudioContext): DynamicsCompressorNode {
        const compressor: DynamicsCompressorNode = context.createDynamicsCompressor();
        compressor.threshold.value = -12;
        compressor.knee.value = 12;
        compressor.ratio.value = 4;
        compressor.attack.value = 0.005;
        compressor.release.value = 0.2;
        return compressor;
    }

    private loadOutput(): Promise<void> {
        if (!this.loadPromise) {
            this.loadPromise = (async (): Promise<void> => {
                await this.fallbackOutput.load(this.context, this.masterGain, this.score.instruments);
                this.usingFallback = false;
                if (this.output !== this.fallbackOutput) {
                    try {
                        await this.output.load(this.context, this.masterGain, this.score.instruments);
                    } catch (error) {
                        this.usingFallback = true;
                        this.onError?.(error);
                    }
                }
                this.outputLoaded = true;
            })();
        }
        return this.loadPromise;
    }

    // ---------- scheduling ----------

    private startScheduling(scoreTime: number): void {
        this.anchorScoreTime = scoreTime;
        this.anchorContextTime = this.context.currentTime + 0.06; // a little headroom for the first notes
        this.nextNoteIndex = this.firstNoteIndexAt(scoreTime);
        if (this.options.moveCursor) {
            const cursor: Cursor = this.osmd.cursor;
            if (cursor?.Hidden) {
                cursor.show();
            }
            this.moveCursorToStep(this.stepIndexAt(scoreTime));
        }
        this.scheduleNotes();
        this.schedulerTimer = setInterval(() => this.scheduleNotes(), 25);
        const frame: () => void = (): void => {
            this.onAnimationFrame();
            if (this.schedulerTimer !== undefined) {
                this.animationFrame = requestAnimationFrame(frame);
            }
        };
        this.animationFrame = requestAnimationFrame(frame);
    }

    private stopScheduling(): void {
        if (this.schedulerTimer !== undefined) {
            clearInterval(this.schedulerTimer);
            this.schedulerTimer = undefined;
        }
        if (this.animationFrame !== undefined) {
            cancelAnimationFrame(this.animationFrame);
            this.animationFrame = undefined;
        }
        this.output.stopAll();
        if (this.output !== this.fallbackOutput) {
            this.fallbackOutput.stopAll();
        }
    }

    private rescheduleIfPlaying(): void {
        if (this.state === PlaybackState.Playing) {
            const position: number = this.currentScoreTime();
            this.stopScheduling();
            this.startScheduling(position);
        }
    }

    /** Schedules all notes starting before now + lookahead on the output. */
    private scheduleNotes(): void {
        const notes: PlaybackNote[] = this.score.notes;
        const horizon: number = this.scoreTimeAt(this.context.currentTime + this.options.lookahead);
        while (this.nextNoteIndex < notes.length && notes[this.nextNoteIndex].start < horizon) {
            const note: PlaybackNote = notes[this.nextNoteIndex++];
            const gain: number = this.instrumentGain(note.instrumentIndex);
            if (gain <= 0) {
                continue;
            }
            const time: number = this.contextTimeAt(note.start);
            const played: PlaybackNote = gain === 1 ? note : { ...note, velocity: Math.max(1, Math.round(note.velocity * gain)) };
            const output: IPlaybackOutput = this.usingFallback ? this.fallbackOutput : this.output;
            output.playNote(played, Math.max(this.context.currentTime, time), note.duration / this.playbackRate);
        }
    }

    private instrumentGain(instrumentIndex: number): number {
        if (this.mutedInstruments.has(instrumentIndex)) {
            return 0;
        }
        if (this.soloInstruments.size > 0 && !this.soloInstruments.has(instrumentIndex)) {
            return 0;
        }
        return this.instrumentVolumes.get(instrumentIndex) ?? 1;
    }

    private onAnimationFrame(): void {
        // what is heard now: the output latency delays the sound behind currentTime
        const latency: number = (this.context.outputLatency || this.context.baseLatency || 0);
        const heard: number = this.scoreTimeAt(this.context.currentTime - latency);
        if (heard >= this.score.duration) {
            if (this.options.loop) {
                this.stopScheduling();
                this.startScheduling(0);
            } else {
                this.stopScheduling();
                this.position = 0;
                if (this.options.moveCursor) {
                    this.moveCursorToStep(0);
                }
                this.setState(PlaybackState.Stopped);
                this.emitTime();
            }
            return;
        }
        if (this.options.moveCursor && heard >= 0) {
            const step: number = this.stepIndexAt(heard);
            if (step !== this.cursorStepIndex) {
                this.moveCursorToStep(step);
            }
        }
        this.onTimeUpdate?.(Math.max(0, heard), this.score.duration);
    }

    private currentScoreTime(): number {
        return Math.max(0, Math.min(this.score.duration, this.scoreTimeAt(this.context.currentTime)));
    }
    private scoreTimeAt(contextTime: number): number {
        return this.anchorScoreTime + (contextTime - this.anchorContextTime) * this.playbackRate;
    }
    private contextTimeAt(scoreTime: number): number {
        return this.anchorContextTime + (scoreTime - this.anchorScoreTime) / this.playbackRate;
    }

    /** First note that starts at or after a score time (a note already sounding there is not restarted). */
    private firstNoteIndexAt(scoreTime: number): number {
        const notes: PlaybackNote[] = this.score.notes;
        let low: number = 0;
        let high: number = notes.length;
        while (low < high) {
            const mid: number = Math.floor((low + high) / 2);
            if (notes[mid].start < scoreTime - 1e-4) {
                low = mid + 1;
            } else {
                high = mid;
            }
        }
        return low;
    }

    /** Last cursor step that starts at or before a score time. */
    private stepIndexAt(scoreTime: number): number {
        const steps: PlaybackStep[] = this.score.steps;
        let low: number = 0;
        let high: number = steps.length - 1;
        while (low < high) {
            const mid: number = Math.floor((low + high + 1) / 2);
            if (steps[mid].time <= scoreTime + 1e-4) {
                low = mid;
            } else {
                high = mid - 1;
            }
        }
        return Math.max(0, low);
    }

    // ---------- cursor ----------

    /** Moves the cursor to a step: forward with the iterator's own moves (exactly like cursor.next()), back via reset. */
    private moveCursorToStep(step: number): void {
        const cursor: Cursor = this.osmd.cursor;
        if (!cursor?.Iterator || !this.score || this.score.steps.length === 0) {
            return;
        }
        if (step < this.cursorStepIndex || this.cursorIsAway()) {
            cursor.reset();
            this.cursorStepIndex = 0;
        }
        while (this.cursorStepIndex < step && !cursor.Iterator.EndReached) {
            cursor.Iterator.moveToNextVisibleVoiceEntry(false);
            this.cursorStepIndex++;
        }
        cursor.update();
        this.cursorTimestampSetByPlayer = cursor.Iterator.CurrentEnrolledTimestamp.RealValue;
    }

    /** Whether someone else (e.g. the user with cursor.next()) moved the cursor since playback last did. */
    private cursorIsAway(): boolean {
        const cursor: Cursor = this.osmd.cursor;
        return this.cursorTimestampSetByPlayer === undefined
            || !cursor?.Iterator
            || Math.abs(cursor.Iterator.CurrentEnrolledTimestamp.RealValue - this.cursorTimestampSetByPlayer) > 1e-9;
    }

    /** If the user moved the cursor while not playing, playback starts where the cursor is. */
    private syncPositionFromCursor(): void {
        const cursor: Cursor = this.osmd.cursor;
        if (!this.options.moveCursor || !cursor?.Iterator || cursor.Hidden || !this.cursorIsAway()) {
            return;
        }
        const timestamp: number = cursor.Iterator.CurrentEnrolledTimestamp.RealValue;
        const steps: PlaybackStep[] = this.score.steps;
        const index: number = steps.findIndex((s: PlaybackStep) => s.enrolledTimestamp >= timestamp - 1e-9);
        if (index >= 0) {
            this.position = steps[index].time;
            this.cursorTimestampSetByPlayer = undefined; // force a reset to align the step count
        }
    }

    private setState(state: PlaybackState): void {
        if (this.state !== state) {
            this.state = state;
            this.onStateChange?.(state);
        }
    }

    private emitTime(): void {
        this.onTimeUpdate?.(this.CurrentTime, this.Duration);
    }
}
