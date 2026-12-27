// Music Score Studio playback. © 2026 Falah.G.Salieh, Baghdad, Iraq.
/** A note to be played, with times in score seconds (at playback rate 1, from the start of the playback range). */
export interface PlaybackNote {
    /** MIDI note number (60 = middle C), at sounding pitch (transposing instruments and osmd transposition applied). */
    midi: number;
    /** Fine tuning in cents from `midi`, e.g. -50 for a quarter-tone flat (maqam half-flat); 0 for equal-tempered notes. */
    detune?: number;
    /** Start in seconds from the start of the score (tempo changes and repeats applied). */
    start: number;
    /** Duration in seconds (ties merged, articulations applied). */
    duration: number;
    /** Velocity 1-127 (dynamics and accents applied). */
    velocity: number;
    /** Index of the note's instrument in osmd.Sheet.Instruments. */
    instrumentIndex: number;
    /** Whether the note belongs to an unpitched percussion part (then midi is a General MIDI drum key). */
    percussion: boolean;
    /** Index of the cursor step (see PlaybackStep) at which the note starts. */
    stepIndex: number;
}

/** A cursor position during playback: one call of cursor.next() after the previous one. */
export interface PlaybackStep {
    /** Start in score seconds. */
    time: number;
    /** Enrolled (repeats unrolled) timestamp in whole notes. */
    enrolledTimestamp: number;
    /** Index of the source measure (0-based) the cursor is in. */
    measureIndex: number;
    /** Tempo in quarter notes per minute at this position. */
    bpm: number;
}

/** An instrument of the score, as the playback outputs see it. */
export interface PlaybackInstrument {
    index: number;
    name: string;
    /** General MIDI program 0-127, or 128 for percussion. */
    midiProgram: number;
    percussion: boolean;
}

/** Everything needed to play a score, read once from the sheet (see PlaybackScoreReader). */
export interface PlaybackScore {
    notes: PlaybackNote[];
    steps: PlaybackStep[];
    instruments: PlaybackInstrument[];
    /** Total length in score seconds. */
    duration: number;
}

/** Produces the sound. The PlaybackManager schedules notes on it ahead of time, in AudioContext time. */
export interface IPlaybackOutput {
    /** Prepares the sounds for these instruments, e.g. loads samples. Called again when another score is loaded. */
    load(context: AudioContext, destination: AudioNode, instruments: PlaybackInstrument[]): Promise<void>;
    /** Plays a note at `time` (AudioContext seconds) for `duration` seconds. */
    playNote(note: PlaybackNote, time: number, duration: number): void;
    /** Silences all sounding and scheduled notes at once. */
    stopAll(): void;
    /** Releases resources. */
    dispose(): void;
}

export enum PlaybackState {
    Stopped = "stopped",
    Loading = "loading",
    Playing = "playing",
    Paused = "paused",
}
