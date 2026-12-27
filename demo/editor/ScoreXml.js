// Music Score Studio editor. © 2026 Falah.G.Salieh, Baghdad, Iraq.
import { maqamAlters, maqamFromText, maqamLabel } from "./Maqam";
/**
 * An editable MusicXML (score-partwise) document: the notes, measures and score settings the editor changes.
 * OSMD only draws the score, so edits happen on the MusicXML itself, which is then loaded and rendered again.
 *
 * Positions and lengths are in MusicXML divisions (per quarter note) inside a measure; "whole" values are
 * fractions of a whole note (1/4 = quarter).
 */

export const STEPS = ["C", "D", "E", "F", "G", "A", "B"];
const STEP_SEMITONE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const SHARP_ORDER = "FCGDAEB";
const FLAT_ORDER = "BEADGCF";
const SHARP_NAMES = [["C", 0], ["C", 1], ["D", 0], ["D", 1], ["E", 0], ["F", 0], ["F", 1], ["G", 0], ["G", 1], ["A", 0], ["A", 1], ["B", 0]];
const FLAT_NAMES = [["C", 0], ["D", -1], ["D", 0], ["E", -1], ["E", 0], ["F", 0], ["G", -1], ["G", 0], ["A", -1], ["A", 0], ["B", -1], ["B", 0]];

/** Note values: MusicXML type name and length as a fraction of a whole note. */
export const NOTE_TYPES = [
    { type: "whole", whole: 1 }, { type: "half", whole: 1 / 2 }, { type: "quarter", whole: 1 / 4 },
    { type: "eighth", whole: 1 / 8 }, { type: "16th", whole: 1 / 16 }, { type: "32nd", whole: 1 / 32 }, { type: "64th", whole: 1 / 64 },
];

/** The order of a <note>'s children in MusicXML. */
const NOTE_ORDER = ["grace", "cue", "chord", "pitch", "unpitched", "rest", "duration", "tie", "instrument", "footnote", "level", "voice",
    "type", "dot", "accidental", "time-modification", "stem", "notehead", "notehead-text", "staff", "beam", "notations", "lyric", "play", "listen"];

/** Divisions per quarter used once a part is edited: room for 64th notes, dots and triplets. */
const EDIT_DIVISIONS = 48;

export class EditError extends Error {}

export class ScoreXml {
    /** @param {string} xml MusicXML text (score-partwise) */
    constructor(xml) {
        const doc = new DOMParser().parseFromString(xml, "application/xml");
        if (doc.querySelector("parsererror")) {
            throw new EditError("The score's MusicXML can't be read.");
        }
        if (!doc.querySelector("score-partwise")) {
            throw new EditError("Only score-partwise MusicXML can be edited (this is score-timewise).");
        }
        this.doc = doc;
    }

    toString() {
        let xml = new XMLSerializer().serializeToString(this.doc);
        if (!xml.startsWith("<?xml")) {
            xml = '<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n' + xml;
        }
        return xml;
    }

    // ---------- structure ----------

    get parts() {
        return [...this.doc.querySelectorAll("score-partwise > part")];
    }
    measures(partIndex) {
        return childElements(this.parts[partIndex], "measure");
    }
    get measureCount() {
        return this.measures(0).length;
    }
    partName(partIndex) {
        const id = this.parts[partIndex]?.getAttribute("id");
        const scorePart = [...this.doc.querySelectorAll("part-list > score-part")].find(p => p.getAttribute("id") === id);
        return scorePart?.querySelector("part-name")?.textContent?.trim() || `Part ${partIndex + 1}`;
    }
    /** Index of the part and measure an element is in. */
    locate(element) {
        const measure = element.closest("measure");
        const part = measure.parentElement;
        return { partIndex: this.parts.indexOf(part), measureIndex: childElements(part, "measure").indexOf(measure) };
    }

    /** The attributes in effect at a measure of a part: divisions, time, key, clefs, staves. */
    stateAt(partIndex, measureIndex) {
        const state = { divisions: 1, beats: 4, beatType: 4, fifths: 0, staves: 1, clefs: {} };
        const measures = this.measures(partIndex);
        for (let i = 0; i <= measureIndex && i < measures.length; i++) {
            for (const attributes of childElements(measures[i], "attributes")) {
                const divisions = childText(attributes, "divisions");
                if (divisions) {
                    state.divisions = parseFloat(divisions);
                }
                const time = childElements(attributes, "time")[0];
                if (time && childText(time, "beats")) {
                    state.beats = parseInt(childText(time, "beats"), 10) || 4; // e.g. "3+2" -> 3: rare, good enough for lengths
                    state.beatType = parseInt(childText(time, "beat-type"), 10) || 4;
                }
                const key = childElements(attributes, "key")[0];
                if (key && childText(key, "fifths")) {
                    state.fifths = parseInt(childText(key, "fifths"), 10) || 0;
                }
                const staves = childText(attributes, "staves");
                if (staves) {
                    state.staves = parseInt(staves, 10) || 1;
                }
                for (const clef of childElements(attributes, "clef")) {
                    state.clefs[clef.getAttribute("number") || "1"] = { sign: childText(clef, "sign"), line: childText(clef, "line") };
                }
            }
        }
        return state;
    }

    /** Length of a measure in divisions: from the time signature, or its content for a pickup (implicit) measure. */
    measureLength(partIndex, measureIndex) {
        const state = this.stateAt(partIndex, measureIndex);
        const nominal = Math.round(state.divisions * 4 * state.beats / state.beatType);
        const measure = this.measures(partIndex)[measureIndex];
        if (measure?.getAttribute("implicit") === "yes") {
            const content = Math.max(0, ...this.events(partIndex, measureIndex).map(e => e.onset + (e.grace || e.chord ? 0 : e.duration)));
            return content || nominal;
        }
        return nominal;
    }

    /** The notes of a measure, with their position: {element, onset, duration, voice, staff, chord, grace, rest}. */
    events(partIndex, measureIndex) {
        const measure = this.measures(partIndex)[measureIndex];
        const events = [];
        let position = 0;
        let lastOnset = 0;
        for (const child of measure ? measure.children : []) {
            if (child.tagName === "note") {
                const grace = hasChild(child, "grace");
                const chord = hasChild(child, "chord");
                const duration = parseFloat(childText(child, "duration")) || 0;
                const onset = chord ? lastOnset : position;
                if (!chord) {
                    lastOnset = position;
                    if (!grace) {
                        position += duration;
                    }
                }
                events.push({
                    element: child, onset, duration, grace, chord,
                    voice: childText(child, "voice") || "1",
                    staff: parseInt(childText(child, "staff"), 10) || 1,
                    rest: hasChild(child, "rest"),
                });
            } else if (child.tagName === "backup") {
                position -= parseFloat(childText(child, "duration")) || 0;
            } else if (child.tagName === "forward") {
                position += parseFloat(childText(child, "duration")) || 0;
            }
        }
        return events;
    }

    /** All notes of the score, part by part and measure by measure, with their part and measure index. */
    allEvents() {
        const all = [];
        this.parts.forEach((part, partIndex) => {
            this.measures(partIndex).forEach((measure, measureIndex) => {
                const divisions = this.stateAt(partIndex, measureIndex).divisions;
                for (const event of this.events(partIndex, measureIndex)) {
                    all.push({ ...event, partIndex, measureIndex, divisions });
                }
            });
        });
        return all;
    }

    eventOf(element) {
        const { partIndex, measureIndex } = this.locate(element);
        const event = this.events(partIndex, measureIndex).find(e => e.element === element);
        return event && { ...event, partIndex, measureIndex };
    }

    /** The first note of the chord an element belongs to (the element itself if it isn't a chord member). */
    chordHead(element) {
        let head = element;
        while (head && hasChild(head, "chord")) {
            head = previousElement(head, "note");
        }
        return head ?? element;
    }
    chordMembers(head) {
        const members = [head];
        let next = nextElement(head);
        while (next && next.tagName === "note" && hasChild(next, "chord")) {
            members.push(next);
            next = nextElement(next);
        }
        return members;
    }

    /** The rhythmic positions of a voice in a measure: chord heads that aren't grace notes, in time order. */
    voiceSlots(partIndex, measureIndex, voice) {
        return this.events(partIndex, measureIndex).filter(e => !e.chord && !e.grace && e.voice === voice);
    }

    /** The slot after (or before, with direction -1) an element in its voice, in this or the next/previous measure. */
    neighborSlot(element, direction = 1) {
        const head = this.chordHead(element);
        const event = this.eventOf(head);
        let { partIndex, measureIndex } = event;
        let slots = this.voiceSlots(partIndex, measureIndex, event.voice);
        let index = slots.findIndex(s => s.element === head) + direction;
        while (index < 0 || index >= slots.length) {
            measureIndex += direction;
            if (measureIndex < 0 || measureIndex >= this.measureCount) {
                return undefined;
            }
            slots = this.voiceSlots(partIndex, measureIndex, event.voice);
            if (slots.length === 0) { // the voice isn't in that measure: take the first voice of the same staff
                slots = this.events(partIndex, measureIndex).filter(e => !e.chord && !e.grace && e.staff === event.staff);
                const voice = slots[0]?.voice;
                slots = slots.filter(s => s.voice === voice);
            }
            index = direction > 0 ? 0 : slots.length - 1;
        }
        return slots[index]?.element;
    }

    // ---------- pitch ----------

    static midiOf(pitch) {
        return 12 * (pitch.octave + 1) + STEP_SEMITONE[pitch.step] + Math.round(pitch.alter || 0);
    }
    /** Pitch of a note element ({step, alter, octave}), undefined for a rest. */
    pitchOf(element) {
        const pitch = childElements(element, "pitch")[0];
        if (pitch) {
            return { step: childText(pitch, "step"), alter: parseFloat(childText(pitch, "alter")) || 0, octave: parseInt(childText(pitch, "octave"), 10) };
        }
        const unpitched = childElements(element, "unpitched")[0];
        if (unpitched) {
            return { step: childText(unpitched, "display-step"), alter: 0, octave: parseInt(childText(unpitched, "display-octave"), 10), unpitched: true };
        }
        return undefined;
    }

    /** The alteration a key signature gives a step, e.g. F in G major -> 1. */
    static keyAlter(step, fifths) {
        if (fifths > 0 && SHARP_ORDER.slice(0, fifths).includes(step)) {
            return 1;
        }
        if (fifths < 0 && FLAT_ORDER.slice(0, -fifths).includes(step)) {
            return -1;
        }
        return 0;
    }

    /** Spells a MIDI note, with sharps or flats (by the key, or the direction of a move). */
    static spell(midi, preferFlats) {
        const [step, alter] = (preferFlats ? FLAT_NAMES : SHARP_NAMES)[((midi % 12) + 12) % 12];
        return { step, alter, octave: Math.floor(midi / 12) - 1 };
    }

    /** The pitch for a typed note letter: in the key, in the octave nearest the previous note of the voice (or the clef). */
    pitchForLetter(element, step) {
        const event = this.eventOf(this.chordHead(element));
        const state = this.stateAt(event.partIndex, event.measureIndex);
        const maqam = this.maqamAt(element);
        const alter = maqam ? (maqamAlters(maqam)[step] ?? 0) : ScoreXml.keyAlter(step, state.fifths);
        let reference;
        for (let el = element; el && reference === undefined; el = this.neighborSlot(el, -1)) {
            const pitch = this.pitchOf(el);
            if (pitch && !pitch.unpitched && el !== element) {
                reference = ScoreXml.midiOf(pitch);
            }
        }
        if (reference === undefined) {
            const clef = state.clefs[String(event.staff)]?.sign ?? "G";
            reference = clef === "F" ? 50 : clef === "C" ? 60 : 71; // D3, C4, B4
        }
        let best;
        for (let octave = 0; octave <= 8; octave++) {
            const candidate = { step, alter, octave };
            if (!best || Math.abs(ScoreXml.midiOf(candidate) - reference) < Math.abs(ScoreXml.midiOf(best) - reference)) {
                best = candidate;
            }
        }
        return best;
    }

    /** Sets a note's pitch (a rest becomes a note), keeping its length. */
    setPitch(element, pitch) {
        this.removeTies(element);
        for (const tag of ["rest", "unpitched", "pitch", "accidental", "stem"]) {
            childElements(element, tag).forEach(e => e.remove());
        }
        const p = this.el("pitch");
        p.appendChild(this.el("step", pitch.step));
        if (pitch.alter) {
            p.appendChild(this.el("alter", String(pitch.alter)));
        }
        p.appendChild(this.el("octave", String(pitch.octave)));
        element.appendChild(p);
        // quarter tones get their sign written out (Arabic style: a slashed flat for the half-flat)
        const microtonal = { "-1.5": "three-quarters-flat", "-0.5": "slash-flat", 0.5: "quarter-sharp", 1.5: "three-quarters-sharp" };
        if (microtonal[pitch.alter]) {
            element.appendChild(this.el("accidental", microtonal[pitch.alter]));
        }
        element.removeAttribute("print-object");
        this.normalizeNote(element);
    }

    /** Moves a note by semitones (sharps up, flats down) or octaves (12). */
    transpose(element, semitones) {
        const pitch = this.pitchOf(element);
        if (!pitch || pitch.unpitched) {
            throw new EditError("Select a note (not a rest) to change its pitch.");
        }
        if (Math.abs(semitones) === 12) {
            this.setPitch(element, { ...pitch, octave: pitch.octave + Math.sign(semitones) });
        } else {
            this.setPitch(element, ScoreXml.spell(ScoreXml.midiOf(pitch) + semitones, semitones < 0));
        }
    }

    /** Sets the alteration: 1 sharp, -1 flat, 0 natural, 2/-2 double. */
    setAlter(element, alter) {
        const pitch = this.pitchOf(element);
        if (!pitch || pitch.unpitched) {
            throw new EditError("Select a note to add an accidental.");
        }
        this.setPitch(element, { ...pitch, alter: pitch.alter === alter && alter !== 0 ? 0 : alter });
    }

    // ---------- note input ----------

    /**
     * Note input: the element (note, chord or rest) becomes a note of `pitch` with the length `whole` (fraction of a whole note),
     * or a rest if pitch is undefined. Returns the element of the next position, to continue typing.
     */
    enterNote(element, pitch, whole, dots) {
        const head = this.chordHead(element);
        for (const member of this.chordMembers(head).slice(1)) {
            member.remove();
        }
        if (pitch) {
            this.setPitch(head, pitch);
        } else {
            this.makeRest(head);
        }
        this.setLength(head, whole, dots);
        let next = this.neighborSlot(head, 1);
        if (!next) { // typing past the end: add a measure
            const { measureIndex } = this.locate(head);
            if (measureIndex === this.measureCount - 1) {
                this.insertMeasure(measureIndex + 1);
                next = this.neighborSlot(head, 1);
            }
        }
        return { element: head, next };
    }

    /** Adds a pitch to the chord of an element (a rest becomes that note). */
    addToChord(element, pitch) {
        const head = this.chordHead(element);
        if (hasChild(head, "rest")) {
            this.setPitch(head, pitch);
            return head;
        }
        const members = this.chordMembers(head);
        const midi = ScoreXml.midiOf(pitch);
        const existing = members.find(m => this.pitchOf(m) && ScoreXml.midiOf(this.pitchOf(m)) === midi);
        if (existing) {
            return existing;
        }
        const note = head.cloneNode(true);
        for (const tag of ["lyric", "notations", "beam", "tie", "accidental", "stem", "chord"]) {
            childElements(note, tag).forEach(e => e.remove());
        }
        note.insertBefore(this.el("chord"), note.firstChild);
        members[members.length - 1].after(note);
        this.setPitch(note, pitch);
        return note;
    }

    /** Changes the length of a note/chord/rest; following notes of the voice are absorbed, or rests fill the gap. */
    setLength(element, whole, dots = 0) {
        const head = this.chordHead(element);
        if (hasChild(head, "time-modification")) {
            throw new EditError("The length of tuplet notes can't be changed.");
        }
        if (hasChild(head, "grace")) {
            throw new EditError("Grace notes have no length to change.");
        }
        const { partIndex, measureIndex } = this.locate(head);
        this.ensureDivisions(partIndex);
        const divisions = this.stateAt(partIndex, measureIndex).divisions;
        let length = Math.round(4 * divisions * whole * (dots ? 1.5 : 1));
        const event = this.eventOf(head);
        const slots = this.voiceSlots(partIndex, measureIndex, event.voice);
        const index = slots.findIndex(s => s.element === head);
        const following = slots.slice(index + 1);
        const room = event.duration + following.reduce((sum, s) => sum + s.duration, 0);
        if (length > room) { // can't go past the end of the measure: the longest value that fits
            const fit = NOTE_TYPES.map(t => Math.round(4 * divisions * t.whole)).find(d => d <= room);
            if (!fit) {
                throw new EditError("There is no room for this note value here.");
            }
            length = fit;
            dots = 0;
            whole = fit / (4 * divisions);
        }
        if (length > event.duration) {
            let need = length - event.duration;
            for (const slot of following) {
                if (need <= 0) {
                    break;
                }
                if (slot.duration <= need) {
                    need -= slot.duration;
                    this.chordMembers(slot.element).forEach(m => {
                        this.removeTies(m);
                        m.remove();
                    });
                } else {
                    const rest = slot.duration - need;
                    const last = this.chordMembers(slot.element).pop();
                    this.insertRests(last, rest, slot);
                    this.chordMembers(slot.element).forEach(m => {
                        this.removeTies(m);
                        m.remove();
                    });
                    need = 0;
                }
            }
        } else if (length < event.duration) {
            const members = this.chordMembers(head);
            this.insertRests(members[members.length - 1], event.duration - length, event);
        }
        for (const member of this.chordMembers(head)) {
            this.setNoteValue(member, length, whole, dots, divisions);
        }
    }

    /** Writes duration, type and dots of a note. */
    setNoteValue(element, length, whole, dots, divisions) {
        setChildText(this, element, "duration", String(length));
        const type = NOTE_TYPES.find(t => Math.abs(t.whole - whole) < 1e-9)
            ?? NOTE_TYPES.find(t => Math.abs(4 * divisions * t.whole * 1.5 - length) < 1e-6); // a dotted value
        childElements(element, "dot").forEach(d => d.remove());
        childElements(element, "beam").forEach(b => b.remove());
        const rest = childElements(element, "rest")[0];
        if (rest?.getAttribute("measure") === "yes" && !(type && type.whole === 1 && length === this.measureLength(...Object.values(this.locate(element))))) {
            rest.removeAttribute("measure");
        }
        if (type) {
            setChildText(this, element, "type", type.type);
            const isDotted = dots || Math.abs(4 * divisions * type.whole * 1.5 - length) < 1e-6;
            if (isDotted) {
                element.appendChild(this.el("dot"));
            }
        } else {
            childElements(element, "type").forEach(t => t.remove());
        }
        this.normalizeNote(element);
    }

    /** Inserts rests of a total length after an element, in the voice and staff of `like`. */
    insertRests(after, length, like) {
        const { partIndex, measureIndex } = this.locate(after);
        const divisions = this.stateAt(partIndex, measureIndex).divisions;
        let anchor = after;
        for (const value of decompose(length, divisions)) {
            const rest = this.el("note");
            rest.appendChild(this.el("rest"));
            rest.appendChild(this.el("duration", String(value.length)));
            rest.appendChild(this.el("voice", like.voice ?? childText(like.element ?? like, "voice") ?? "1"));
            rest.appendChild(this.el("type", value.type));
            if (value.dotted) {
                rest.appendChild(this.el("dot"));
            }
            const staff = like.staff ?? childText(like.element ?? like, "staff");
            if (staff && (this.stateAt(partIndex, measureIndex).staves > 1 || childText(after, "staff"))) {
                rest.appendChild(this.el("staff", String(staff)));
            }
            anchor.after(rest);
            anchor = rest;
        }
    }

    /** Turns a note into a rest of the same length (a chord member is removed instead). */
    deleteNote(element) {
        const head = this.chordHead(element);
        const members = this.chordMembers(head);
        if (element !== head) {
            this.removeTies(element);
            element.remove();
            return head;
        }
        if (members.length > 1) { // the next chord note takes over
            const next = members[1];
            childElements(next, "chord").forEach(c => c.remove());
            for (const tag of ["notations", "lyric"]) { // keep articulations/lyrics of the chord
                childElements(head, tag).forEach(e => next.appendChild(e));
            }
            this.removeTies(head);
            head.remove();
            this.normalizeNote(next);
            return next;
        }
        this.makeRest(head);
        return head;
    }

    makeRest(element) {
        this.removeTies(element);
        for (const tag of ["pitch", "unpitched", "accidental", "stem", "notehead", "beam", "lyric"]) {
            childElements(element, tag).forEach(e => e.remove());
        }
        for (const notations of childElements(element, "notations")) {
            [...notations.children].filter(c => c.tagName !== "fermata").forEach(c => c.remove());
            if (!notations.children.length) {
                notations.remove();
            }
        }
        if (!hasChild(element, "rest")) {
            element.appendChild(this.el("rest"));
        }
        this.normalizeNote(element);
    }

    // ---------- ties, articulations, directions ----------

    /** Removes the ties of a note, and the other end of each. */
    removeTies(element) {
        const pitch = this.pitchOf(element);
        const ties = childElements(element, "tie").map(t => t.getAttribute("type"));
        childElements(element, "tie").forEach(t => t.remove());
        for (const notations of childElements(element, "notations")) {
            childElements(notations, "tied").forEach(t => t.remove());
            if (!notations.children.length) {
                notations.remove();
            }
        }
        if (!pitch || !element.isConnected) {
            return;
        }
        for (const [type, direction, partnerType] of [["start", 1, "stop"], ["stop", -1, "start"]]) {
            if (!ties.includes(type)) {
                continue;
            }
            const slot = this.neighborSlot(element, direction);
            const partner = slot && this.chordMembers(this.chordHead(slot)).find(m => {
                const p = this.pitchOf(m);
                return p && ScoreXml.midiOf(p) === ScoreXml.midiOf(pitch);
            });
            if (partner) {
                childElements(partner, "tie").filter(t => t.getAttribute("type") === partnerType).forEach(t => t.remove());
                for (const notations of childElements(partner, "notations")) {
                    childElements(notations, "tied").filter(t => t.getAttribute("type") === partnerType).forEach(t => t.remove());
                    if (!notations.children.length) {
                        notations.remove();
                    }
                }
            }
        }
    }

    /** Ties a note to the same pitch at the next position of its voice, or removes its tie. */
    toggleTie(element) {
        const pitch = this.pitchOf(element);
        if (!pitch) {
            throw new EditError("Select a note to tie.");
        }
        if (childElements(element, "tie").some(t => t.getAttribute("type") === "start")) {
            const ties = childElements(element, "tie").filter(t => t.getAttribute("type") === "stop");
            this.removeTies(element);
            ties.forEach(t => this.addTie(element, "stop")); // keep a tie coming in
            return;
        }
        const slot = this.neighborSlot(element, 1);
        const partner = slot && this.chordMembers(this.chordHead(slot)).find(m => {
            const p = this.pitchOf(m);
            return p && ScoreXml.midiOf(p) === ScoreXml.midiOf(pitch);
        });
        if (!partner) {
            throw new EditError("A tie needs the same note right after this one.");
        }
        this.addTie(element, "start");
        this.addTie(partner, "stop");
    }

    addTie(element, type) {
        const tie = this.el("tie");
        tie.setAttribute("type", type);
        element.appendChild(tie);
        const tied = this.el("tied");
        tied.setAttribute("type", type);
        this.notations(element).appendChild(tied);
        this.normalizeNote(element);
    }

    notations(element) {
        let notations = childElements(element, "notations")[0];
        if (!notations) {
            notations = this.el("notations");
            element.appendChild(notations);
            this.normalizeNote(element);
        }
        return notations;
    }

    /** Toggles an articulation (staccato, accent, tenuto, strong-accent, staccatissimo, ...) or a fermata on a note/chord. */
    toggleArticulation(element, name) {
        const head = this.chordHead(element);
        if (name !== "fermata" && hasChild(head, "rest")) {
            throw new EditError("Articulations go on notes (a rest can only have a fermata).");
        }
        const notations = this.notations(head);
        if (name === "fermata") {
            const fermata = childElements(notations, "fermata")[0];
            if (fermata) {
                fermata.remove();
            } else {
                const f = this.el("fermata");
                f.setAttribute("type", "upright");
                notations.appendChild(f);
            }
        } else {
            let articulations = childElements(notations, "articulations")[0];
            const existing = articulations && childElements(articulations, name)[0];
            if (existing) {
                existing.remove();
            } else {
                if (!articulations) {
                    articulations = this.el("articulations");
                    notations.appendChild(articulations);
                }
                const mark = this.el(name);
                if (name === "strong-accent") {
                    mark.setAttribute("type", "up");
                }
                articulations.appendChild(mark);
            }
            if (articulations && !articulations.children.length) {
                articulations.remove();
            }
        }
        if (!notations.children.length) {
            notations.remove();
        }
    }

    /**
     * Adds a dynamic (p, mf, ff, sfz, ...) before a note, replacing one directly before it.
     * Its <sound dynamics> makes playback follow it.
     */
    setDynamic(element, dynamic) {
        const head = this.chordHead(element);
        const previous = previousElement(head);
        if (previous?.tagName === "direction" && previous.querySelector("direction-type > dynamics")) {
            previous.remove();
        }
        if (!dynamic) {
            return;
        }
        const volumes = { pppp: 10, ppp: 23, pp: 36, p: 54, mp: 69, mf: 83, f: 98, ff: 113, fff: 127, ffff: 127, fp: 98, sf: 113, sfz: 113, fz: 113, sfp: 98, rfz: 113 };
        const direction = this.direction(head, "below");
        const directionType = this.el("direction-type");
        const dynamics = this.el("dynamics");
        dynamics.appendChild(this.el(dynamic));
        directionType.appendChild(dynamics);
        direction.insertBefore(directionType, direction.firstChild);
        if (volumes[dynamic]) {
            const sound = this.el("sound");
            sound.setAttribute("dynamics", String(Math.round(volumes[dynamic] / 127 * 100 * 1.1)));
            direction.appendChild(sound);
        }
    }

    /** Adds a text term (e.g. "dolce", "cresc.", "Allegro") before a note; tempo terms also set the playback tempo. */
    addTerm(element, text, { tempo, placement } = {}) {
        const head = this.chordHead(element);
        const direction = this.direction(head, placement ?? (tempo ? "above" : "below"));
        const directionType = this.el("direction-type");
        const words = this.el("words", text);
        if (tempo) {
            words.setAttribute("font-weight", "bold");
        } else {
            words.setAttribute("font-style", "italic");
        }
        directionType.appendChild(words);
        direction.insertBefore(directionType, direction.firstChild);
        if (tempo) {
            const sound = this.el("sound");
            sound.setAttribute("tempo", String(tempo));
            direction.appendChild(sound);
        }
    }

    /** Removes the dynamics and text terms directly before a note. */
    clearMarkings(element) {
        let previous = previousElement(this.chordHead(element));
        while (previous?.tagName === "direction") {
            const before = previousElement(previous);
            previous.remove();
            previous = before;
        }
    }

    /** A new <direction> right before a note, on its staff. */
    direction(head, placement) {
        const direction = this.el("direction");
        direction.setAttribute("placement", placement);
        const staff = childText(head, "staff");
        if (staff) {
            direction.appendChild(this.el("staff", staff));
        }
        head.before(direction);
        return direction;
    }

    // ---------- maqam ----------

    /** The maqam in effect at a note: the last maqam marking before it (in its part, else in the first part). */
    maqamAt(element) {
        const { partIndex, measureIndex } = this.locate(element);
        const find = (pi, upToElement) => {
            for (let m = upToElement ? measureIndex : this.measureCount - 1; m >= 0; m--) {
                const measure = this.measures(pi)[m];
                if (!measure) {
                    continue;
                }
                let children = [...measure.children];
                if (upToElement && m === measureIndex) {
                    children = children.slice(0, children.indexOf(this.chordHead(element)));
                }
                for (let i = children.length - 1; i >= 0; i--) {
                    const child = children[i];
                    if (child.tagName === "direction") {
                        const maqam = this.maqamOfDirection(child);
                        if (maqam) {
                            return maqam;
                        }
                    }
                }
                if (!upToElement) {
                    break;
                }
            }
            return undefined;
        };
        return find(partIndex, true) ?? (partIndex !== 0 ? this.maqamBefore(0, measureIndex) : undefined);
    }

    /** The last maqam marking of a part up to (and including) a measure. */
    maqamBefore(partIndex, measureIndex) {
        for (let m = measureIndex; m >= 0; m--) {
            const directions = childElements(this.measures(partIndex)[m], "direction");
            for (let i = directions.length - 1; i >= 0; i--) {
                const maqam = this.maqamOfDirection(directions[i]);
                if (maqam) {
                    return maqam;
                }
            }
        }
        return undefined;
    }

    maqamOfDirection(direction) {
        return [...direction.querySelectorAll("direction-type > words")].map(w => maqamFromText(w.textContent)).find(Boolean);
    }

    /**
     * Marks a maqam at a note (as a text above the staff). With `retune`, the notes from there to the next maqam marking
     * take the maqam's quarter tones: e.g. in Rast an E becomes E half-flat. Returns the number of retuned notes.
     */
    setMaqam(element, maqam, retune) {
        const head = this.chordHead(element);
        // replace a maqam marking right before the note
        const previous = previousElement(head);
        if (previous?.tagName === "direction" && this.maqamOfDirection(previous)) {
            previous.remove();
        }
        const direction = this.direction(head, "above");
        const directionType = this.el("direction-type");
        const words = this.el("words", maqamLabel(maqam));
        words.setAttribute("font-weight", "bold");
        directionType.appendChild(words);
        direction.insertBefore(directionType, direction.firstChild);
        if (!retune) {
            return 0;
        }
        const alters = maqamAlters(maqam);
        const { partIndex, measureIndex } = this.locate(head);
        let count = 0;
        let started = false;
        for (let m = measureIndex; m < this.measureCount; m++) {
            for (const child of this.measures(partIndex)[m].children) {
                if (child === direction) {
                    started = true;
                    continue;
                }
                if (!started) {
                    continue;
                }
                if (child.tagName === "direction" && this.maqamOfDirection(child)) {
                    return count; // the next maqam takes over
                }
                const pitch = child.tagName === "note" ? this.pitchOf(child) : undefined;
                const target = pitch && !pitch.unpitched ? alters[pitch.step] : undefined;
                // only the quarter-tone steps: a written E (natural) or Eb becomes E half-flat
                if (target !== undefined && target !== pitch.alter && Math.abs(target - pitch.alter) === 0.5) {
                    this.setPitch(child, { ...pitch, alter: target });
                    count++;
                }
            }
        }
        return count;
    }

    // ---------- lyrics ----------

    /** The lyric of a note for a verse: {text, syllabic}, or undefined. */
    lyricOf(element, verse = 1) {
        const lyric = childElements(this.chordHead(element), "lyric").find(l => (l.getAttribute("number") || "1") === String(verse));
        if (!lyric) {
            return undefined;
        }
        return { text: [...lyric.querySelectorAll("text")].map(t => t.textContent).join(""), syllabic: childText(lyric, "syllabic") || "single" };
    }

    /**
     * Sets the lyric of a note for a verse (Arabic or any script). A trailing "-" continues the word on the next note
     * (the syllables are joined by a hyphen); an empty text removes the lyric.
     */
    setLyric(element, verse, text) {
        const head = this.chordHead(element);
        if (hasChild(head, "rest")) {
            throw new EditError("Lyrics go on notes, not rests.");
        }
        const number = String(verse);
        childElements(head, "lyric").filter(l => (l.getAttribute("number") || "1") === number).forEach(l => l.remove());
        let syllable = (text ?? "").trim();
        if (!syllable) {
            this.normalizeNote(head);
            return;
        }
        const continues = syllable.endsWith("-");
        syllable = syllable.replace(/-+$/, "");
        // the previous note's syllable decides whether this one ends a word
        let previousSyllabic;
        for (let el = this.neighborSlot(head, -1); el; el = this.neighborSlot(el, -1)) {
            if (!hasChild(el, "rest")) {
                previousSyllabic = this.lyricOf(el, verse)?.syllabic;
                break;
            }
        }
        const inWord = previousSyllabic === "begin" || previousSyllabic === "middle";
        const syllabic = continues ? (inWord ? "middle" : "begin") : (inWord ? "end" : "single");
        const lyric = this.el("lyric");
        lyric.setAttribute("number", number);
        lyric.appendChild(this.el("syllabic", syllabic));
        lyric.appendChild(this.el("text", syllable));
        // lyrics of a verse in order: after lower verse numbers
        const later = childElements(head, "lyric").find(l => parseInt(l.getAttribute("number") || "1", 10) > verse);
        if (later) {
            later.before(lyric);
        } else {
            head.appendChild(lyric);
        }
        this.normalizeNote(head);
    }

    /** The next note (not a rest) of the voice, for typing lyrics syllable by syllable. */
    nextNote(element) {
        for (let el = this.neighborSlot(element, 1); el; el = this.neighborSlot(el, 1)) {
            if (!hasChild(el, "rest")) {
                return el;
            }
        }
        return undefined;
    }

    // ---------- measures ----------

    /** Inserts an empty measure (full-measure rests) at an index in every part, with the time and key in effect there. */
    insertMeasure(index) {
        this.parts.forEach((part, partIndex) => {
            const measures = this.measures(partIndex);
            const at = Math.min(index, measures.length);
            const stateIndex = Math.max(0, at - 1);
            const state = this.stateAt(partIndex, stateIndex);
            const length = Math.round(state.divisions * 4 * state.beats / state.beatType);
            const measure = this.el("measure");
            for (let staff = 1; staff <= state.staves; staff++) {
                if (staff > 1) {
                    const backup = this.el("backup");
                    backup.appendChild(this.el("duration", String(length)));
                    measure.appendChild(backup);
                }
                const rest = this.el("note");
                const restElement = this.el("rest");
                restElement.setAttribute("measure", "yes");
                rest.appendChild(restElement);
                rest.appendChild(this.el("duration", String(length)));
                rest.appendChild(this.el("voice", String(staff === 1 ? 1 : (staff - 1) * 4 + 1)));
                if (state.staves > 1) {
                    rest.appendChild(this.el("staff", String(staff)));
                }
                measure.appendChild(rest);
            }
            if (at < measures.length) {
                measures[at].before(measure);
            } else {
                part.appendChild(measure);
            }
            if (at === 0) { // the new first measure needs the score's attributes
                const attributes = childElements(measures[0], "attributes")[0];
                if (attributes) {
                    measure.insertBefore(attributes.cloneNode(true), measure.firstChild);
                }
            }
        });
        this.renumber();
    }

    /** Deletes a measure in every part; its key/time/clef changes move to the next measure. */
    deleteMeasure(index) {
        if (this.measureCount <= 1) {
            throw new EditError("The score needs at least one measure.");
        }
        this.parts.forEach((part, partIndex) => {
            const measures = this.measures(partIndex);
            const measure = measures[index];
            const next = measures[index + 1] ?? measures[index - 1];
            const attributes = childElements(measure, "attributes")[0];
            if (attributes && next === measures[index + 1]) {
                let target = childElements(next, "attributes")[0];
                if (!target) {
                    target = this.el("attributes");
                    next.insertBefore(target, next.firstChild);
                }
                for (const child of [...attributes.children]) {
                    const same = childElements(target, child.tagName).find(c => (c.getAttribute("number") || "") === (child.getAttribute("number") || ""));
                    if (!same) {
                        target.appendChild(child);
                    }
                }
                sortAttributes(target);
            }
            // keep the tempo of a deleted first measure
            for (const direction of childElements(measure, "direction")) {
                if (direction.querySelector("sound[tempo]") && index === 0 && next) {
                    const anchor = childElements(next, "attributes")[0];
                    if (anchor) {
                        anchor.after(direction);
                    } else {
                        next.insertBefore(direction, next.firstChild);
                    }
                }
            }
            measure.remove();
        });
        this.renumber();
    }

    renumber() {
        this.parts.forEach((part, partIndex) => {
            const measures = this.measures(partIndex);
            const start = measures[0]?.getAttribute("implicit") === "yes" ? 0 : 1;
            measures.forEach((measure, i) => measure.setAttribute("number", String(start + i)));
        });
    }

    // ---------- score settings ----------

    get title() {
        return this.doc.querySelector("work > work-title")?.textContent || this.doc.querySelector("movement-title")?.textContent || "";
    }
    set title(value) {
        let work = this.doc.querySelector("score-partwise > work");
        if (!work) {
            work = this.el("work");
            this.doc.documentElement.insertBefore(work, this.doc.documentElement.firstElementChild);
        }
        setChildText(this, work, "work-title", value);
        const movement = this.doc.querySelector("score-partwise > movement-title");
        if (movement) {
            movement.textContent = value;
        }
        for (const credit of this.doc.querySelectorAll("credit")) {
            if (credit.querySelector("credit-type")?.textContent === "title") {
                const words = credit.querySelector("credit-words");
                if (words) {
                    words.textContent = value;
                }
            }
        }
    }
    get composer() {
        return this.doc.querySelector('identification > creator[type="composer"]')?.textContent || "";
    }
    set composer(value) {
        let identification = this.doc.querySelector("score-partwise > identification");
        if (!identification) {
            identification = this.el("identification");
            const before = this.doc.querySelector("score-partwise > defaults, score-partwise > credit, score-partwise > part-list");
            this.doc.documentElement.insertBefore(identification, before);
        }
        let creator = identification.querySelector('creator[type="composer"]');
        if (!creator) {
            creator = this.el("creator");
            creator.setAttribute("type", "composer");
            identification.insertBefore(creator, identification.firstChild);
        }
        creator.textContent = value;
        for (const credit of this.doc.querySelectorAll("credit")) {
            if (credit.querySelector("credit-type")?.textContent === "composer") {
                const words = credit.querySelector("credit-words");
                if (words) {
                    words.textContent = value;
                }
            }
        }
    }

    /** The first tempo (quarter notes per minute), or undefined. */
    get tempo() {
        const sound = this.parts[0]?.querySelector("sound[tempo]");
        return sound ? parseFloat(sound.getAttribute("tempo")) : undefined;
    }
    /** Sets the starting tempo: a metronome mark with <sound tempo> at the start of the first measure. */
    set tempo(bpm) {
        const first = this.measures(0)[0];
        let sound = [...first.querySelectorAll("direction sound[tempo]")][0];
        if (sound) {
            sound.setAttribute("tempo", String(bpm));
            const perMinute = sound.parentElement.querySelector("metronome > per-minute");
            if (perMinute && sound.parentElement.querySelector("metronome > beat-unit")?.textContent === "quarter") {
                perMinute.textContent = String(bpm);
            }
            return;
        }
        const direction = this.el("direction");
        direction.setAttribute("placement", "above");
        const directionType = this.el("direction-type");
        const metronome = this.el("metronome");
        metronome.appendChild(this.el("beat-unit", "quarter"));
        metronome.appendChild(this.el("per-minute", String(bpm)));
        directionType.appendChild(metronome);
        direction.appendChild(directionType);
        sound = this.el("sound");
        sound.setAttribute("tempo", String(bpm));
        direction.appendChild(sound);
        const attributes = childElements(first, "attributes")[0];
        if (attributes) {
            attributes.after(direction);
        } else {
            first.insertBefore(direction, first.firstChild);
        }
    }

    get fifths() {
        return this.stateAt(0, 0).fifths;
    }
    /** Sets the key signature (-7 to 7 fifths) at the start, for all parts. Notes keep their pitches. */
    set fifths(value) {
        this.parts.forEach((part, partIndex) => {
            const attributes = this.firstAttributes(partIndex);
            let key = childElements(attributes, "key")[0];
            if (!key) {
                key = this.el("key");
                attributes.appendChild(key);
            }
            [...key.children].forEach(c => c.remove());
            key.appendChild(this.el("fifths", String(value)));
            sortAttributes(attributes);
        });
    }

    /** Sets the time signature at the start, for all parts. Measures keep their notes (they may then be too long or short). */
    setTime(beats, beatType) {
        this.parts.forEach((part, partIndex) => {
            const attributes = this.firstAttributes(partIndex);
            childElements(attributes, "time").forEach(t => t.remove());
            const time = this.el("time");
            time.appendChild(this.el("beats", String(beats)));
            time.appendChild(this.el("beat-type", String(beatType)));
            attributes.appendChild(time);
            sortAttributes(attributes);
            // full-measure rests take the new length
            this.measures(partIndex).forEach((measure, measureIndex) => {
                const length = this.measureLength(partIndex, measureIndex);
                for (const rest of measure.querySelectorAll('note > rest[measure="yes"]')) {
                    setChildText(this, rest.parentElement, "duration", String(length));
                }
                // backups between staves of full-measure rests
                const notes = childElements(measure, "note");
                if (notes.every(n => n.querySelector('rest[measure="yes"]'))) {
                    childElements(measure, "backup").forEach(b => setChildText(this, b, "duration", String(length)));
                }
            });
        });
    }

    firstAttributes(partIndex) {
        const first = this.measures(partIndex)[0];
        let attributes = childElements(first, "attributes")[0];
        if (!attributes) {
            attributes = this.el("attributes");
            first.insertBefore(attributes, first.firstChild);
        }
        return attributes;
    }

    // ---------- helpers ----------

    /** Makes the part's divisions per quarter a multiple of EDIT_DIVISIONS, scaling all lengths in the part. */
    ensureDivisions(partIndex) {
        const part = this.parts[partIndex];
        const divisionsElements = [...part.querySelectorAll("attributes > divisions")];
        const values = divisionsElements.map(d => parseFloat(d.textContent) || 1);
        if (values.length === 0) {
            const attributes = this.firstAttributes(partIndex);
            attributes.insertBefore(this.el("divisions", "1"), attributes.firstChild);
            return this.ensureDivisions(partIndex);
        }
        if (values.every(v => v % EDIT_DIVISIONS === 0)) {
            return;
        }
        // one factor for the whole part (divisions rarely change within a part)
        const factor = lcm(values[0], EDIT_DIVISIONS) / values[0];
        divisionsElements.forEach(d => {
            d.textContent = String(Math.round(parseFloat(d.textContent) * factor));
        });
        for (const duration of part.querySelectorAll("note > duration, backup > duration, forward > duration")) {
            duration.textContent = String(Math.round(parseFloat(duration.textContent) * factor));
        }
        for (const offset of part.querySelectorAll("direction > offset, harmony > offset, figured-bass > offset")) {
            offset.textContent = String(Math.round(parseFloat(offset.textContent) * factor));
        }
    }

    /** Puts a <note>'s children in MusicXML order. */
    normalizeNote(element) {
        const children = [...element.children];
        const rank = c => {
            const i = NOTE_ORDER.indexOf(c.tagName);
            return i < 0 ? NOTE_ORDER.length : i;
        };
        children.map((c, i) => ({ c, i })).sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i).forEach(({ c }) => element.appendChild(c));
    }

    el(tag, text) {
        const element = this.doc.createElement(tag);
        if (text !== undefined) {
            element.textContent = text;
        }
        return element;
    }
}

// ---------- module helpers ----------

export function childElements(parent, tag) {
    return parent ? [...parent.children].filter(c => c.tagName === tag) : [];
}
function childText(parent, tag) {
    return childElements(parent, tag)[0]?.textContent?.trim();
}
function hasChild(parent, tag) {
    return childElements(parent, tag).length > 0;
}
function setChildText(score, parent, tag, text) {
    let child = childElements(parent, tag)[0];
    if (!child) {
        child = score.el(tag);
        parent.appendChild(child);
    }
    child.textContent = text;
    return child;
}
function previousElement(element, tag) {
    let previous = element.previousElementSibling;
    while (tag && previous && previous.tagName !== tag) {
        previous = previous.previousElementSibling;
    }
    return previous;
}
function nextElement(element) {
    return element.nextElementSibling;
}
function gcd(a, b) {
    return b ? gcd(b, a % b) : a;
}
function lcm(a, b) {
    return a * b / gcd(a, b);
}

/** Splits a length into note values (largest first), e.g. for rests filling a gap. */
function decompose(length, divisions) {
    const values = [];
    for (const type of NOTE_TYPES) {
        const plain = 4 * divisions * type.whole;
        if (!Number.isInteger(plain)) {
            continue;
        }
        while (length >= plain) {
            values.push({ length: plain, type: type.type, dotted: false });
            length -= plain;
        }
    }
    if (length > 0) { // a remainder smaller than a 64th (tuplets): one more value with the exact duration
        values.push({ length, type: "64th", dotted: false });
    }
    return values;
}

/** Puts <attributes> children in MusicXML order. */
function sortAttributes(attributes) {
    const order = ["footnote", "level", "divisions", "key", "time", "staves", "part-symbol", "instruments", "clef", "staff-details",
        "transpose", "for-part", "directive", "measure-style"];
    [...attributes.children].map((c, i) => ({ c, i }))
        .sort((a, b) => (order.indexOf(a.c.tagName) - order.indexOf(b.c.tagName)) || a.i - b.i)
        .forEach(({ c }) => attributes.appendChild(c));
}
