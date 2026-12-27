// Music Score Studio playback. © 2026 Falah.G.Salieh, Baghdad, Iraq.
import { MusicSheet } from "../../MusicalScore/MusicSheet";
import { MusicPartManagerIterator } from "../../MusicalScore/MusicParts/MusicPartManagerIterator";
import { Instrument } from "../../MusicalScore/Instrument";
import { SubInstrument } from "../../MusicalScore/SubInstrument";
import { VoiceEntry } from "../../MusicalScore/VoiceData/VoiceEntry";
import { Note } from "../../MusicalScore/VoiceData/Note";
import { Pitch } from "../../Common/DataObjects/Pitch";
import { ArticulationEnum } from "../../MusicalScore/VoiceData/VoiceEntry";
import { MidiInstrument } from "../../MusicalScore/VoiceData/Instructions/ClefInstruction";
import { AbstractExpression } from "../../MusicalScore/VoiceData/Expressions/AbstractExpression";
import { InstantaneousDynamicExpression } from "../../MusicalScore/VoiceData/Expressions/InstantaneousDynamicExpression";
import { ContinuousDynamicExpression } from "../../MusicalScore/VoiceData/Expressions/ContinuousExpressions/ContinuousDynamicExpression";
import { PlaybackInstrument, PlaybackNote, PlaybackScore, PlaybackStep } from "./PlaybackTypes";

/** A point of the tempo map: from `timestamp` (enrolled, in whole notes) on, `bpm` quarter notes per minute. */
interface TempoPoint {
    timestamp: number;
    seconds: number;
    bpm: number;
}

/** Options for reading a score for playback. */
export interface PlaybackScoreReaderOptions {
    /** Tempo used where the score has none. Default: the sheet's start tempo, else 100. */
    defaultBpm?: number;
    /** Relative volume (0-1) where no dynamic is given yet. Default 0.7 (about mf). */
    defaultVolume?: number;
    /** Share of the written length a normal (non-legato) note sounds. Default 0.95. */
    legatoFactor?: number;
    /** Whether the cursor steps skip invisible notes, like cursor.SkipInvisibleNotes. Default true. */
    skipInvisibleNotes?: boolean;
    /** Last source measure index to play (inclusive), e.g. rules.MaxMeasureToDrawIndex. Default: the last measure. */
    endMeasureIndex?: number;
}

/**
 * Reads a MusicSheet into a list of timed notes and cursor steps (see PlaybackScore), using OSMD's own iterator,
 * so repeats, voltas, D.C./D.S./coda jumps, tempo changes (incl. accelerando/ritardando), ties, dynamics,
 * transposing instruments and osmd transposition are handled the same way the cursor walks the score.
 */
export class PlaybackScoreReader {
    private tempoMap: TempoPoint[] = [];

    public read(sheet: MusicSheet, options: PlaybackScoreReaderOptions = {}): PlaybackScore {
        this.tempoMap = [];
        const defaultBpm: number = options.defaultBpm > 0 ? options.defaultBpm : (sheet.userStartTempoInBPM > 0 ? sheet.userStartTempoInBPM : 100);
        const defaultVolume: number = options.defaultVolume ?? 0.7;
        const legatoFactor: number = options.legatoFactor ?? 0.95;
        const endMeasureIndex: number = options.endMeasureIndex ?? sheet.SourceMeasures.length - 1;

        const instruments: PlaybackInstrument[] = sheet.Instruments.map((instrument: Instrument, index: number) => {
            const program: number = instrument.SubInstruments.length > 0 ? instrument.MidiInstrumentId : MidiInstrument.Acoustic_Grand_Piano;
            const percussion: boolean = program === MidiInstrument.Percussion;
            return {
                index,
                name: instrument.Name,
                midiProgram: percussion ? 128 : Math.max(0, Math.min(127, program ?? 0)),
                percussion,
            };
        });

        const notes: PlaybackNote[] = [];
        // last instantaneous dynamic (0-1) per staff, used when a wedge has no usable volume
        const staffVolumes: number[] = [];

        // 1) all positions (audible notes and tempo), the same iterator the cursor uses
        const iterator: MusicPartManagerIterator = sheet.MusicPartManager.getIterator();
        iterator.SkipInvisibleNotes = options.skipInvisibleNotes ?? true;
        let lastTimestamp: number = 0;
        while (!iterator.EndReached && iterator.CurrentMeasureIndex <= endMeasureIndex) {
            const timestamp: number = iterator.CurrentEnrolledTimestamp.RealValue;
            const bpm: number = iterator.CurrentBpm > 0 ? iterator.CurrentBpm : defaultBpm;
            this.addTempoPoint(timestamp, bpm);
            const seconds: number = this.secondsAt(timestamp);
            lastTimestamp = Math.max(lastTimestamp, timestamp);

            for (const voiceEntry of iterator.CurrentAudibleVoiceEntries()) {
                const staffId: number = voiceEntry.ParentSourceStaffEntry.ParentStaff.idInMusicSheet;
                const volume: number = this.getVolume(iterator, staffId, staffVolumes, defaultVolume);
                const chordNotes: Note[] = voiceEntry.Notes.filter((note: Note) => !note.isRest() && note.Pitch);
                // a rolled chord (arpeggio) starts its notes one after another, from the lowest one
                const rollStep: number = voiceEntry.Arpeggio && chordNotes.length > 1 ? 0.03 : 0;
                if (rollStep > 0) {
                    chordNotes.sort((a: Note, b: Note) => a.Pitch.Frequency - b.Pitch.Frequency);
                }
                chordNotes.forEach((note: Note, chordIndex: number) => {
                    const playbackNote: PlaybackNote = this.readNote(note, voiceEntry, timestamp, seconds, volume,
                        legatoFactor, instruments, sheet.Instruments);
                    if (playbackNote) {
                        playbackNote.start += chordIndex * rollStep;
                        notes.push(playbackNote);
                        lastTimestamp = Math.max(lastTimestamp, timestamp + this.writtenLength(note));
                    }
                });
            }
            iterator.moveToNext();
        }
        notes.sort((a: PlaybackNote, b: PlaybackNote) => a.start - b.start);

        // 2) the cursor's positions: the same moves as cursor.next(), which skips positions without visible notes
        const steps: PlaybackStep[] = [];
        const cursorIterator: MusicPartManagerIterator = sheet.MusicPartManager.getIterator();
        cursorIterator.SkipInvisibleNotes = options.skipInvisibleNotes ?? true;
        while (!cursorIterator.EndReached && cursorIterator.CurrentMeasureIndex <= endMeasureIndex) {
            const timestamp: number = cursorIterator.CurrentEnrolledTimestamp.RealValue;
            steps.push({
                time: this.secondsAt(timestamp),
                enrolledTimestamp: timestamp,
                measureIndex: cursorIterator.CurrentMeasureIndex,
                bpm: this.bpmAt(timestamp),
            });
            cursorIterator.moveToNextVisibleVoiceEntry(false);
        }
        // a note belongs to the last step that starts at or before it (for "play from here")
        let stepIndex: number = 0;
        for (const note of notes) {
            while (stepIndex + 1 < steps.length && steps[stepIndex + 1].time <= note.start + 1e-6) {
                stepIndex++;
            }
            note.stepIndex = stepIndex;
        }

        let duration: number = this.secondsAt(lastTimestamp);
        for (const note of notes) {
            duration = Math.max(duration, note.start + note.duration);
        }
        return { notes, steps, instruments, duration };
    }

    /** Score seconds at an enrolled timestamp (whole notes), integrating the tempo map. */
    public secondsAt(timestamp: number): number {
        const point: TempoPoint = this.tempoPointAt(timestamp);
        if (!point) {
            return 0;
        }
        return point.seconds + (timestamp - point.timestamp) * 240 / point.bpm;
    }

    private bpmAt(timestamp: number): number {
        return this.tempoPointAt(timestamp)?.bpm ?? 100;
    }

    private tempoPointAt(timestamp: number): TempoPoint {
        const map: TempoPoint[] = this.tempoMap;
        if (map.length === 0) {
            return undefined;
        }
        let low: number = 0;
        let high: number = map.length - 1;
        while (low < high) { // last point with point.timestamp <= timestamp
            const mid: number = Math.floor((low + high + 1) / 2);
            if (map[mid].timestamp <= timestamp + 1e-9) {
                low = mid;
            } else {
                high = mid - 1;
            }
        }
        return map[low];
    }

    private addTempoPoint(timestamp: number, bpm: number): void {
        const last: TempoPoint = this.tempoMap[this.tempoMap.length - 1];
        if (!last) {
            this.tempoMap.push({ timestamp, seconds: 0, bpm });
            return;
        }
        if (timestamp < last.timestamp - 1e-9 || last.bpm === bpm) {
            return; // enrolled timestamps only grow; same tempo needs no point
        }
        const seconds: number = this.secondsAt(timestamp);
        if (Math.abs(timestamp - last.timestamp) < 1e-9) {
            last.bpm = bpm; // tempo changed at the same position
        } else {
            this.tempoMap.push({ timestamp, seconds, bpm });
        }
    }

    private readNote(note: Note, voiceEntry: VoiceEntry, timestamp: number, seconds: number, volume: number,
                     legatoFactor: number, instruments: PlaybackInstrument[], sheetInstruments: Instrument[]): PlaybackNote {
        // a note tied from a previous one keeps sounding: the tie's start note plays the whole length
        if (note.NoteTie && note.NoteTie.StartNote !== note) {
            return undefined;
        }
        const instrument: Instrument = note.ParentStaff.ParentInstrument;
        const instrumentIndex: number = Math.max(0, sheetInstruments.indexOf(instrument));
        const playbackInstrument: PlaybackInstrument = instruments[instrumentIndex];

        let midi: number;
        let detune: number = 0;
        if (playbackInstrument.percussion) {
            // a drum kit part has one <score-instrument> per drum, each with its <midi-unpitched> key (1-based)
            const subInstrument: SubInstrument = instrument.SubInstruments.find((s: SubInstrument) => s.idString === note.PlaybackInstrumentId)
                ?? instrument.SubInstruments[0];
            const fixedKey: number = subInstrument?.fixedKey;
            midi = fixedKey > 0 ? fixedKey - 1 : this.percussionKeyForPitch(note.Pitch);
        } else {
            const pitch: Pitch = note.TransposedPitch ?? note.Pitch;
            // quarter tones (e.g. maqam half-flats): the nearest MIDI note plus a detune in cents
            const exact: number = 69 + 12 * Math.log2(pitch.Frequency / 440) + (instrument.PlaybackTranspose ?? 0);
            midi = Math.round(exact);
            const cents: number = Math.round((exact - midi) * 100);
            detune = Math.abs(cents) >= 2 ? cents : 0;
        }
        if (!(midi >= 0 && midi <= 127)) {
            return undefined;
        }

        const writtenLength: number = this.writtenLength(note);
        let start: number = seconds;
        let duration: number = this.secondsAt(timestamp + writtenLength) - seconds;
        let velocityFactor: number = 1;
        if (voiceEntry.IsGrace) {
            // grace notes have no time of their own: play them quickly, just before the main note
            duration = Math.min(duration, 0.08);
            start = Math.max(0, seconds - duration);
        } else {
            let lengthFactor: number = note.NoteSlurs?.length > 0 || (note.NoteTie && note.NoteTie.StartNote === note) ? 1 : legatoFactor;
            for (const articulation of voiceEntry.Articulations) {
                switch (articulation.articulationEnum) {
                    case ArticulationEnum.staccato:
                    case ArticulationEnum.spiccato:
                        lengthFactor = Math.min(lengthFactor, 0.5);
                        break;
                    case ArticulationEnum.staccatissimo:
                        lengthFactor = Math.min(lengthFactor, 0.3);
                        break;
                    case ArticulationEnum.tenuto:
                    case ArticulationEnum.detachedlegato:
                        lengthFactor = Math.max(lengthFactor, 1);
                        break;
                    case ArticulationEnum.accent:
                    case ArticulationEnum.stress:
                        velocityFactor = Math.max(velocityFactor, 1.25);
                        break;
                    case ArticulationEnum.strongaccent:
                    case ArticulationEnum.marcatoup:
                    case ArticulationEnum.marcatodown:
                    case ArticulationEnum.invertedstrongaccent:
                        velocityFactor = Math.max(velocityFactor, 1.4);
                        break;
                    case ArticulationEnum.softaccent:
                        velocityFactor = Math.max(velocityFactor, 1.1);
                        break;
                    case ArticulationEnum.unstress:
                        velocityFactor = Math.min(velocityFactor, 0.8);
                        break;
                    case ArticulationEnum.fermata:
                    case ArticulationEnum.invertedfermata:
                        lengthFactor = Math.max(lengthFactor, 1.5); // hold it longer (the cursor keeps its tempo)
                        break;
                    default:
                        break;
                }
            }
            duration *= lengthFactor;
        }
        const instrumentVolume: number = this.normalizeVolume(instrument.Volume, 1);
        const velocity: number = Math.round(Math.max(1, Math.min(127, 127 * volume * instrumentVolume * velocityFactor)));
        return { midi, detune, start, duration: Math.max(0.03, duration), velocity, instrumentIndex, percussion: playbackInstrument.percussion, stepIndex: 0 };
    }

    /** Written length in whole notes; a tie start note returns the whole tied length. */
    private writtenLength(note: Note): number {
        if (note.NoteTie && note.NoteTie.StartNote === note) {
            return note.NoteTie.Duration.RealValue;
        }
        return note.Length.RealValue;
    }

    /** The relative volume (0-1) for a staff at the iterator's position, from its active dynamic or wedge. */
    private getVolume(iterator: MusicPartManagerIterator, staffId: number, staffVolumes: number[], defaultVolume: number): number {
        const expression: AbstractExpression = iterator.ActiveDynamicExpressions[staffId];
        let volume: number = staffVolumes[staffId] ?? defaultVolume;
        if (expression instanceof InstantaneousDynamicExpression) {
            const v: number = this.normalizeVolume(expression.Volume, undefined);
            if (v !== undefined) {
                volume = v;
                staffVolumes[staffId] = v;
            }
        } else if (expression instanceof ContinuousDynamicExpression) {
            let v: number = undefined;
            try {
                const interpolated: number = expression.getInterpolatedDynamic(iterator.CurrentSourceTimestamp);
                if (interpolated >= 0 && expression.StartVolume >= 0 && expression.EndVolume >= 0) {
                    v = this.normalizeVolume(interpolated, undefined);
                } else if (interpolated === -2 && expression.EndVolume >= 0) {
                    v = this.normalizeVolume(expression.EndVolume, undefined);
                }
            } catch {
                v = undefined;
            }
            if (v !== undefined) {
                volume = v;
            }
        }
        return volume;
    }

    /** OSMD volumes are 0-1, some older values 0-127: returns 0-1, or the fallback if not a usable number. */
    private normalizeVolume(value: number, fallback: number): number {
        if (typeof value !== "number" || isNaN(value) || value < 0) {
            return fallback;
        }
        return Math.min(1, value > 1 ? value / 127 : value);
    }

    /** A General MIDI drum key for an unpitched note without <midi-unpitched>, from its staff position (common drum-set notation). */
    private percussionKeyForPitch(pitch: Pitch): number {
        if (!pitch) {
            return 38;
        }
        const written: number = Math.round(69 + 12 * Math.log2(pitch.Frequency / 440));
        const drumKeys: {[written: number]: number} = {
            64: 35, // E4 acoustic bass drum
            65: 36, // F4 bass drum
            67: 43, // G4 low floor tom
            69: 41, // A4 floor tom
            71: 47, // B4 mid tom
            72: 38, // C5 snare
            74: 45, // D5 low tom
            76: 48, // E5 high tom
            77: 51, // F5 ride
            79: 42, // G5 closed hi-hat
            81: 49, // A5 crash
        };
        return drumKeys[written] ?? 38;
    }
}
