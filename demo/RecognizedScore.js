// Music Score Studio. © 2026 Falah.G.Salieh, Baghdad, Iraq.
// Used in the browser (PdfImport.js) and in Node (tools/), so it works on the MusicXML text only (no DOM).

/** The General MIDI program (1-based) for an instrument name (English, Italian, German or Arabic); undefined keeps a voice. */
export function programForName(name) {
    const n = String(name).toLowerCase();
    const table = [
        [/voice|vocal|sopran|alto|tenor|baritone|chor|canto|صوت|غناء|كورال/, undefined],
        [/piano|pianoforte|klavier|بيانو/, 1], [/harpsichord|cembalo/, 7], [/organ|orgel|أورغ/, 20],
        [/accordion|أكورديون/, 22], [/guitar|gitarre|chitarra|جيتار|غيتار/, 25], [/\boud\b|عود/, 106],
        [/qanun|kanun|قانون/, 47], [/harp|arpa|harfe/, 47], [/violin|violino|geige|كمان|كمنجة/, 41],
        [/viola|bratsche/, 42], [/cello|violoncell|تشيلو/, 43], [/contrabass|double bass|kontrabass|كونترباص/, 44],
        [/\bney\b|\bnay\b|ناي/, 76], [/piccolo/, 73], [/flute|flauto|flöte|فلوت/, 74], [/oboe|أوبوا/, 69],
        [/clarinet|clarinetto|klarinette|كلارينيت/, 72], [/bassoon|fagott/, 71], [/saxophone|\bsax|ساكسفون/, 66],
        [/trumpet|tromba|trompete|ترومبيت/, 57], [/horn|corno/, 61], [/trombone|posaune/, 58], [/tuba/, 59],
        [/timpani|pauken/, 48], [/xylophone/, 14], [/vibraphone/, 12], [/glockenspiel/, 10], [/\bbass\b/, 33],
    ];
    for (const [pattern, program] of table) {
        if (pattern.test(n)) {
            return program;
        }
    }
    return 1; // an unknown name: piano
}

const escapeXml = text => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * Tidies the MusicXML that music recognition (Audiveris) produced:
 * - parts it couldn't name ("Voice", with the "Voice Oohs" sound 54) become Piano with a piano sound;
 * - named parts get the sound of their name (Violino -> violin, عود -> oud, ...), as Audiveris gives every part sound 54;
 * - a title (the file name) if none was recognized;
 * - in 6/8, 9/8 or 12/8, a slow metronome mark read as "quarter = N" is a dotted quarter whose dot was missed
 *   (see fixCompoundTempo).
 */
export function tidyRecognizedXml(xml, fileName) {
    let out = xml.replace(/<score-part\b[\s\S]*?<\/score-part>/g, block => {
        const program = block.match(/<midi-program>\s*(\d+)\s*<\/midi-program>/)?.[1];
        if (program && program !== "54") {
            return block;
        }
        const name = (block.match(/<part-name[^>]*>([\s\S]*?)<\/part-name>/)?.[1] ?? "").trim();
        if (!name || name === "Voice") {
            return block
                .replace(/(<part-name[^>]*>)[\s\S]*?(<\/part-name>)/, "$1Piano$2")
                .replace(/(<part-abbreviation[^>]*>)[\s\S]*?(<\/part-abbreviation>)/, "$1Pno.$2")
                .replace(/(<instrument-name[^>]*>)[\s\S]*?(<\/instrument-name>)/g, "$1Piano$2")
                .replace(/<midi-program>\s*\d+\s*<\/midi-program>/, "<midi-program>1</midi-program>");
        }
        const fromName = programForName(name);
        return fromName ? block.replace(/<midi-program>\s*\d+\s*<\/midi-program>/, `<midi-program>${fromName}</midi-program>`) : block;
    });
    out = fixCompoundTempo(out);
    if (!/<work-title>|<movement-title>/.test(out) && fileName) {
        const title = String(fileName).replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim();
        out = out.replace(/(<score-partwise\b[^>]*>)/, `$1<movement-title>${escapeXml(title)}</movement-title>`);
    }
    return out;
}

/**
 * Music recognition often misses the dot of a dotted-quarter metronome mark (e.g. "♩. = 50" read as "♩ = 50"), which makes
 * playback 1.5 times too slow. In compound time (6/8, 9/8, 12/8) the beat is the dotted quarter, and an undotted
 * "quarter = N" below 90 is implausibly slow there: the dot is added and the playback tempo (<sound tempo>) scaled to match.
 */
export function fixCompoundTempo(xml) {
    const time = xml.match(/<time\b[^>]*>\s*<beats>(\d+)<\/beats>\s*<beat-type>(\d+)<\/beat-type>/);
    if (!time || time[2] !== "8" || !["6", "9", "12"].includes(time[1])) {
        return xml;
    }
    return xml.replace(/<direction\b[\s\S]*?<\/direction>/g, direction => {
        const mark = direction.match(/<metronome\b[^>]*>\s*<beat-unit>quarter<\/beat-unit>\s*<per-minute>([\d.]+)<\/per-minute>/);
        if (!mark || /<beat-unit-dot\s*\/>/.test(direction) || parseFloat(mark[1]) >= 90) {
            return direction;
        }
        const perMinute = parseFloat(mark[1]);
        return direction
            .replace(/<beat-unit>quarter<\/beat-unit>/, "<beat-unit>quarter</beat-unit><beat-unit-dot/>")
            .replace(/(<sound\b[^>]*\btempo=")([\d.]+)(")/, (m, a, tempo, b) =>
                a + String(Math.round(parseFloat(tempo) === perMinute ? perMinute * 1.5 : parseFloat(tempo))) + b);
    });
}

/** Title and composer of a MusicXML text (for a library listing). */
export function scoreInfo(xml) {
    const text = tag => xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`))?.[1]?.trim();
    const unescape = s => s?.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    return {
        title: unescape(text("work-title") || text("movement-title")) || "",
        composer: unescape(xml.match(/<creator[^>]*type="composer"[^>]*>([\s\S]*?)<\/creator>/)?.[1]?.trim()) || "",
    };
}
