// Music Score Studio editor. © 2026 Falah.G.Salieh, Baghdad, Iraq.
/**
 * Arabic maqamat, in their usual written form (tonic and ascending scale).
 * Alterations are in semitones: -0.5 is the half-flat (written as a slashed flat), 0.5 the half-sharp.
 * Notes are entered with the maqam's tones: in Rast, typing E gives E half-flat.
 */

const s = (steps, alters) => steps.split(" ").map((step, i) => ({ step, alter: alters[i] ?? 0 }));

export const MAQAMAT = [
    { id: "rast", name: "Rast", arabic: "راست", family: "Rast", scale: s("C D E F G A B C", [0, 0, -0.5, 0, 0, 0, -0.5, 0]) },
    { id: "mahur", name: "Mahur", arabic: "ماهور", family: "Rast", scale: s("C D E F G A B C", [0, 0, -0.5, 0, 0, 0, 0, 0]) },
    { id: "suznak", name: "Suznak", arabic: "سوزناك", family: "Rast", scale: s("C D E F G A B C", [0, 0, -0.5, 0, 0, -1, 0, 0]) },
    { id: "nairuz", name: "Nairuz", arabic: "نيروز", family: "Rast", scale: s("C D E F G A B C", [0, 0, -0.5, 0, 0, 0, -1, 0]) },
    { id: "bayati", name: "Bayati", arabic: "بياتي", family: "Bayati", scale: s("D E F G A B C D", [0, -0.5, 0, 0, 0, -1, 0, 0]) },
    { id: "husseini", name: "Husseini", arabic: "حسيني", family: "Bayati", scale: s("D E F G A B C D", [0, -0.5, 0, 0, 0, -0.5, 0, 0]) },
    { id: "bayati-shuri", name: "Bayati Shuri", arabic: "بياتي شوري", family: "Bayati", scale: s("D E F G A B C D", [0, -0.5, 0, 0, -1, 0, 0, 0]) },
    { id: "sikah", name: "Sikah", arabic: "سيكاه", family: "Sikah", scale: s("E F G A B C D E", [-0.5, 0, 0, 0, -0.5, 0, 0, -0.5]) },
    { id: "huzam", name: "Huzam", arabic: "هزام", family: "Sikah", scale: s("E F G A B C D E", [-0.5, 0, 0, -1, 0, 0, 0, -0.5]) },
    { id: "iraq", name: "Iraq", arabic: "عراق", family: "Sikah", scale: s("B C D E F G A B", [-0.5, 0, 0, -0.5, 0, 0, 0, -0.5]) },
    { id: "hijaz", name: "Hijaz", arabic: "حجاز", family: "Hijaz", scale: s("D E F G A B C D", [0, -1, 1, 0, 0, -1, 0, 0]) },
    { id: "hijazkar", name: "Hijazkar", arabic: "حجازكار", family: "Hijaz", scale: s("C D E F G A B C", [0, -1, 0, 0, 0, -1, 0, 0]) },
    { id: "shadd-araban", name: "Shadd Araban", arabic: "شد عربان", family: "Hijaz", scale: s("G A B C D E F G", [0, -1, 0, 1, 0, -1, 1, 0]) },
    { id: "saba", name: "Saba", arabic: "صبا", family: "Saba", scale: s("D E F G A B C D", [0, -0.5, 0, -1, 0, -1, 0, 0]) },
    { id: "nahawand", name: "Nahawand", arabic: "نهاوند", family: "Nahawand", scale: s("C D E F G A B C", [0, 0, -1, 0, 0, -1, 0, 0]) },
    { id: "kurd", name: "Kurd", arabic: "كرد", family: "Kurd", scale: s("D E F G A B C D", [0, -1, 0, 0, 0, -1, 0, 0]) },
    { id: "lami", name: "Lami", arabic: "لامي", family: "Kurd", scale: s("D E F G A B C D", [0, -1, 0, 0, -1, -1, 0, 0]) },
    { id: "ajam", name: "Ajam", arabic: "عجم", family: "Ajam", scale: s("B C D E F G A B", [-1, 0, 0, -1, 0, 0, 0, -1]) },
    { id: "jiharkah", name: "Jiharkah", arabic: "جهاركاه", family: "Ajam", scale: s("F G A B C D E F", [0, 0, 0, -1, 0, 0, -0.5, 0]) },
    { id: "nawa-athar", name: "Nawa Athar", arabic: "نوا أثر", family: "Nawa Athar", scale: s("C D E F G A B C", [0, 0, -1, 1, 0, -1, 0, 0]) },
    { id: "nikriz", name: "Nikriz", arabic: "نكريز", family: "Nawa Athar", scale: s("C D E F G A B C", [0, 0, -1, 1, 0, 0, -1, 0]) },
];

const ALTER_SIGNS = { "-1.5": "𝄭", "-1": "♭", "-0.5": "𝄳", 0: "", 0.5: "𝄲", 1: "♯" };

/** A maqam's alteration for each step, e.g. Rast: {E: -0.5, B: -0.5, ...}. */
export function maqamAlters(maqam) {
    const alters = {};
    for (const note of maqam.scale.slice(0, 7)) {
        alters[note.step] = note.alter;
    }
    return alters;
}

/** "C D E𝄳 F G A B𝄳" */
export function maqamScaleText(maqam) {
    return maqam.scale.slice(0, 7).map(n => n.step + (ALTER_SIGNS[n.alter] ?? "")).join(" ");
}

/** The text of a maqam marking in the score, e.g. "Maqam Rast · مقام راست". */
export function maqamLabel(maqam) {
    return `Maqam ${maqam.name} · مقام ${maqam.arabic}`;
}

/** The maqam a marking's text names, or undefined. */
export function maqamFromText(text) {
    const t = (text ?? "").trim();
    // the longest name that matches: "Bayati Shuri" before "Bayati"
    return MAQAMAT.filter(m => t.startsWith(`Maqam ${m.name} `) || t === `Maqam ${m.name}` || t.includes(`مقام ${m.arabic}`))
        .sort((a, b) => b.name.length - a.name.length)[0];
}

export function maqamById(id) {
    return MAQAMAT.find(m => m.id === id);
}
