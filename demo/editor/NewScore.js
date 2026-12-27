// Music Score Studio editor. © 2026 Falah.G.Salieh, Baghdad, Iraq.
/**
 * Blank scores: MusicXML with empty (full-measure rest) measures for chosen instruments, key, time and tempo.
 */

/** Instruments for a new score: clefs (one per staff), General MIDI program (1-based) and written transposition. */
export const NEW_SCORE_INSTRUMENTS = [
    { id: "piano", name: "Piano", abbreviation: "Pno.", clefs: [["G", 2], ["F", 4]], program: 1 },
    { id: "voice", name: "Voice", abbreviation: "V.", clefs: [["G", 2]], program: 53 },
    { id: "soprano", name: "Soprano", abbreviation: "S.", clefs: [["G", 2]], program: 53 },
    { id: "alto", name: "Alto", abbreviation: "A.", clefs: [["G", 2]], program: 53 },
    { id: "tenor", name: "Tenor", abbreviation: "T.", clefs: [["G", 2, -1]], program: 53 },
    { id: "bass-voice", name: "Bass", abbreviation: "B.", clefs: [["F", 4]], program: 53 },
    { id: "violin", name: "Violin", abbreviation: "Vln.", clefs: [["G", 2]], program: 41 },
    { id: "viola", name: "Viola", abbreviation: "Vla.", clefs: [["C", 3]], program: 42 },
    { id: "cello", name: "Violoncello", abbreviation: "Vc.", clefs: [["F", 4]], program: 43 },
    { id: "contrabass", name: "Contrabass", abbreviation: "Cb.", clefs: [["F", 4, -1]], program: 44 },
    { id: "flute", name: "Flute", abbreviation: "Fl.", clefs: [["G", 2]], program: 74 },
    { id: "oboe", name: "Oboe", abbreviation: "Ob.", clefs: [["G", 2]], program: 69 },
    { id: "clarinet", name: "Clarinet in B♭", abbreviation: "Cl.", clefs: [["G", 2]], program: 72, transpose: { diatonic: -1, chromatic: -2 } },
    { id: "bassoon", name: "Bassoon", abbreviation: "Bsn.", clefs: [["F", 4]], program: 71 },
    { id: "alto-sax", name: "Alto Saxophone", abbreviation: "A. Sax.", clefs: [["G", 2]], program: 66, transpose: { diatonic: -5, chromatic: -9 } },
    { id: "trumpet", name: "Trumpet in B♭", abbreviation: "Tpt.", clefs: [["G", 2]], program: 57, transpose: { diatonic: -1, chromatic: -2 } },
    { id: "horn", name: "Horn in F", abbreviation: "Hn.", clefs: [["G", 2]], program: 61, transpose: { diatonic: -4, chromatic: -7 } },
    { id: "trombone", name: "Trombone", abbreviation: "Tbn.", clefs: [["F", 4]], program: 58 },
    { id: "guitar", name: "Guitar", abbreviation: "Gtr.", clefs: [["G", 2, -1]], program: 25 },
    { id: "bass-guitar", name: "Bass Guitar", abbreviation: "B. Gtr.", clefs: [["F", 4, -1]], program: 34 },
    { id: "oud", name: "Oud", abbreviation: "Oud", clefs: [["G", 2, -1]], program: 106 },
    { id: "qanun", name: "Qanun", abbreviation: "Qan.", clefs: [["G", 2]], program: 47 },
    { id: "ney", name: "Ney", abbreviation: "Ney", clefs: [["G", 2]], program: 76 },
    { id: "organ", name: "Organ", abbreviation: "Org.", clefs: [["G", 2], ["F", 4]], program: 20 },
];

const escape = text => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * @param {{title?: string, composer?: string, instruments: string[], fifths?: number, beats?: number, beatType?: number,
 *   tempo?: number, measures?: number, pickup?: number, maqamLabel?: string}} options
 *   instruments: ids of NEW_SCORE_INSTRUMENTS; pickup: length of a pickup (anacrusis) measure in beats, 0 for none;
 *   maqamLabel: a maqam marking for the start (see Maqam.js maqamLabel()), which the editor's note input follows.
 * @returns {string} MusicXML
 */
export function createBlankScore(options) {
    const divisions = 48;
    const beats = options.beats ?? 4;
    const beatType = options.beatType ?? 4;
    const measureLength = Math.round(divisions * 4 * beats / beatType);
    const measureCount = Math.max(1, Math.min(500, options.measures ?? 16));
    const tempo = options.tempo ?? 100;
    const fifths = options.fifths ?? 0;
    const pickupLength = options.pickup > 0 ? Math.round(divisions * 4 / beatType * options.pickup) : 0;
    const instruments = (options.instruments?.length ? options.instruments : ["piano"])
        .map(id => NEW_SCORE_INSTRUMENTS.find(i => i.id === id)).filter(Boolean);

    const partList = instruments.map((instrument, i) => `
    <score-part id="P${i + 1}">
      <part-name>${escape(instrument.name)}</part-name>
      <part-abbreviation>${escape(instrument.abbreviation)}</part-abbreviation>
      <score-instrument id="P${i + 1}-I1"><instrument-name>${escape(instrument.name)}</instrument-name></score-instrument>
      <midi-instrument id="P${i + 1}-I1"><midi-channel>${i + 1 >= 10 ? i + 2 : i + 1}</midi-channel><midi-program>${instrument.program}</midi-program></midi-instrument>
    </score-part>`).join("");

    const parts = instruments.map((instrument, partIndex) => {
        const staves = instrument.clefs.length;
        const measures = [];
        const total = measureCount + (pickupLength ? 1 : 0);
        for (let m = 0; m < total; m++) {
            const isPickup = pickupLength && m === 0;
            const length = isPickup ? pickupLength : measureLength;
            let content = "";
            if (m === 0) {
                const clefs = instrument.clefs.map(([sign, line, octave], i) =>
                    `<clef${staves > 1 ? ` number="${i + 1}"` : ""}><sign>${sign}</sign><line>${line}</line>${octave ? `<clef-octave-change>${octave}</clef-octave-change>` : ""}</clef>`).join("");
                const transpose = instrument.transpose
                    ? `<transpose><diatonic>${instrument.transpose.diatonic}</diatonic><chromatic>${instrument.transpose.chromatic}</chromatic></transpose>` : "";
                // a transposing instrument is written in another key: fifths shifted by its interval
                const writtenFifths = instrument.transpose ? transposeFifths(fifths, instrument.transpose.chromatic) : fifths;
                content += `<attributes><divisions>${divisions}</divisions><key><fifths>${writtenFifths}</fifths></key>` +
                    `<time><beats>${beats}</beats><beat-type>${beatType}</beat-type></time>` +
                    `${staves > 1 ? `<staves>${staves}</staves>` : ""}${clefs}${transpose}</attributes>`;
                if (partIndex === 0) {
                    content += `<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit>` +
                        `<per-minute>${tempo}</per-minute></metronome></direction-type><sound tempo="${tempo}"/></direction>`;
                }
                if (options.maqamLabel && partIndex === 0) { // the other parts follow the first part's maqam
                    content += `<direction placement="above"><direction-type><words font-weight="bold">${escape(options.maqamLabel)}</words>` +
                        `</direction-type></direction>`;
                }
            }
            for (let staff = 1; staff <= staves; staff++) {
                if (staff > 1) {
                    content += `<backup><duration>${length}</duration></backup>`;
                }
                const voice = staff === 1 ? 1 : (staff - 1) * 4 + 1;
                if (isPickup) {
                    content += restsXml(length, divisions, voice, staves > 1 ? staff : undefined);
                } else {
                    content += `<note><rest measure="yes"/><duration>${length}</duration><voice>${voice}</voice>` +
                        `${staves > 1 ? `<staff>${staff}</staff>` : ""}</note>`;
                }
            }
            if (m === total - 1) {
                content += `<barline location="right"><bar-style>light-heavy</bar-style></barline>`;
            }
            const number = pickupLength ? m : m + 1;
            measures.push(`  <measure number="${number}"${isPickup ? ' implicit="yes"' : ""}>${content}</measure>`);
        }
        return `<part id="P${partIndex + 1}">\n${measures.join("\n")}\n</part>`;
    }).join("\n");

    const title = options.title?.trim() || "Untitled score";
    const composer = options.composer?.trim() || "";
    return `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="4.0">
  <work><work-title>${escape(title)}</work-title></work>
  <identification>${composer ? `<creator type="composer">${escape(composer)}</creator>` : ""}
    <rights>© 2026 Falah.G.Salieh, Baghdad, Iraq</rights>
    <encoding><software>Music Score Studio</software><encoding-date>${new Date().toISOString().slice(0, 10)}</encoding-date></encoding>
  </identification>
  <part-list>${partList}
  </part-list>
${parts}
</score-partwise>`;
}

/** Rests filling a length (largest values first). */
function restsXml(length, divisions, voice, staff) {
    const types = [["whole", 4], ["half", 2], ["quarter", 1], ["eighth", 0.5], ["16th", 0.25], ["32nd", 0.125]];
    let xml = "";
    for (const [type, quarters] of types) {
        const value = divisions * quarters;
        while (length >= value) {
            xml += `<note><rest/><duration>${value}</duration><voice>${voice}</voice><type>${type}</type>${staff ? `<staff>${staff}</staff>` : ""}</note>`;
            length -= value;
        }
    }
    return xml;
}

/** The key (fifths) a transposing instrument reads, for a concert key. */
function transposeFifths(fifths, chromatic) {
    // each semitone up is 7 fifths (mod 12); written = concert minus the instrument's transposition
    let written = fifths - chromatic * 7;
    written = ((written % 12) + 12) % 12;
    if (written > 6) {
        written -= 12;
    }
    return written;
}
