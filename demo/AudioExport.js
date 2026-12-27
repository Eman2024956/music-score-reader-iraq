// Music Score Studio playback. © 2026 Falah.G.Salieh, Baghdad, Iraq.
import { Mp3Encoder } from "@breezystack/lamejs";

/**
 * Encodes an AudioBuffer as an MP3 file (LAME), in slices with pauses in between so the page stays responsive.
 * @param {AudioBuffer} buffer
 * @param {{kbps?: number, onProgress?: (fraction: number) => void}} options kbps: 128-320 (default 192).
 * @returns {Promise<Blob>} audio/mpeg
 */
export async function encodeMp3(buffer, options = {}) {
    const kbps = options.kbps ?? 192;
    const channels = Math.min(2, buffer.numberOfChannels);
    const encoder = new Mp3Encoder(channels, buffer.sampleRate, kbps);
    // normalize so the loudest moment is at -1 dBFS: quiet scores (e.g. all piano) export at a usual level
    let peak = 0;
    for (let c = 0; c < channels; c++) {
        peak = Math.max(peak, peakOf(buffer.getChannelData(c)));
    }
    const gain = peak > 0 ? 0.891 / peak : 1;
    const left = toInt16(buffer.getChannelData(0), gain);
    const right = channels > 1 ? toInt16(buffer.getChannelData(1), gain) : undefined;
    const frame = 1152; // samples per MP3 frame
    const slice = frame * 200; // about 5 seconds of audio per slice
    const parts = [];
    for (let i = 0; i < left.length; i += slice) {
        const end = Math.min(left.length, i + slice);
        const data = right ? encoder.encodeBuffer(left.subarray(i, end), right.subarray(i, end)) : encoder.encodeBuffer(left.subarray(i, end));
        if (data.length > 0) {
            parts.push(new Uint8Array(data));
        }
        options.onProgress?.(end / left.length);
        await new Promise(resolve => setTimeout(resolve, 0));
    }
    const last = encoder.flush();
    if (last.length > 0) {
        parts.push(new Uint8Array(last));
    }
    return new Blob(parts, { type: "audio/mpeg" });
}

function peakOf(samples) {
    let peak = 0;
    for (let i = 0; i < samples.length; i++) {
        const v = Math.abs(samples[i]);
        if (v > peak) {
            peak = v;
        }
    }
    return peak;
}

/** Float samples to 16 bit, multiplied by scale. */
function toInt16(samples, scale) {
    const out = new Int16Array(samples.length);
    for (let i = 0; i < samples.length; i++) {
        const v = samples[i] * scale;
        out[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
    }
    return out;
}

/** Offers a Blob as a download with the given file name. */
export function downloadBlob(blob, fileName) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** A file name from a score title, e.g. "An die ferne Geliebte.mp3". */
export function fileNameFor(title, extension) {
    const base = (title || "score").replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "score";
    return base + "." + extension;
}
