// Music Score Studio: the rehearsal room server of the orchestra desk (demo/orchestra/), part of the dev server.
// © 2026 Falah.G.Salieh, Baghdad, Iraq.
//
//   GET  /api/orchestra/info                    -> {ok, addresses}: how other devices on the same network open the page
//   GET  /api/orchestra/:room/events?client=id  -> Server-Sent Events: a snapshot, then every change and who is here
//   POST /api/orchestra/:room/op                {who, op, opId}: checks a change (demo/orchestra/model.js) and sends it to everyone
//   POST /api/orchestra/:room/files             (body: PDF) -> {fileId}
//   GET  /api/orchestra/:room/files/:fileId     -> the PDF
//
// Rooms are kept in orchestra-data/<room>/. There are no accounts: everyone on the network who knows the room's code can join,
// and people say themselves which chair they have. Use it on a network you trust.
/* eslint-disable */
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");

const DATA_DIR = process.env.ORCHESTRA_DATA || path.join(__dirname, "..", "orchestra-data");
const MAX_PDF_BYTES = 120 * 1024 * 1024;
const MAX_OP_BYTES = 12 * 1024 * 1024;

const rooms = new Map();

function getRoom(name, model) {
    let room = rooms.get(name);
    if (!room) {
        const dir = path.join(DATA_DIR, name);
        const file = path.join(dir, "state.json");
        // an unreadable file throws here on purpose: starting empty would overwrite the orchestra's marks
        const state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : model.emptyState();
        room = { dir, file, state, listeners: new Set(), people: new Map(), timer: undefined };
        rooms.set(name, room);
    }
    return room;
}

function saveNow(room) {
    clearTimeout(room.timer);
    room.timer = undefined;
    fs.mkdirSync(room.dir, { recursive: true });
    fs.writeFileSync(room.file + ".tmp", JSON.stringify(room.state));
    fs.renameSync(room.file + ".tmp", room.file); // never leaves a half-written file
}

function save(room) {
    room.timer ??= setTimeout(() => {
        try {
            saveNow(room);
        } catch (e) {
            console.error("[orchestra] could not save the room:", e.message);
        }
    }, 300);
}
process.on("exit", () => {
    for (const room of rooms.values()) {
        if (room.timer) {
            saveNow(room);
        }
    }
});

const send = (res, message) => res.write(`data: ${JSON.stringify(message)}\n\n`);
const broadcast = (room, message) => room.listeners.forEach(l => send(l.res, message));
const peopleHere = room => {
    const connected = new Set([...room.listeners].map(l => l.client));
    return [...room.people.values()].filter(p => connected.has(p.id));
};

function readBody(req, limit) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let size = 0;
        req.on("data", chunk => {
            size += chunk.length;
            if (size > limit) {
                reject(Object.assign(new Error(`Too large (${Math.round(limit / 1048576)} MB at most)`), { status: 413 }));
                req.pause();
                return;
            }
            chunks.push(chunk);
        });
        req.on("end", () => resolve(Buffer.concat(chunks)));
        req.on("error", reject);
        req.on("aborted", () => reject(new Error("Upload cancelled")));
    });
}

/** Requiring these content types makes browsers refuse such requests from other websites (no CORS headers are sent). */
function requireType(req, type) {
    if (!String(req.headers["content-type"] || "").startsWith(type)) {
        throw Object.assign(new Error(`Expected ${type}`), { status: 415 });
    }
}

function setupOrchestra(app) {
    const modelReady = import("../demo/orchestra/model.js");
    const route = handler => async (req, res) => {
        try {
            const model = await modelReady;
            const room = req.params.room === undefined ? undefined : getRoom(model.cleanRoom(req.params.room), model);
            await handler(req, res, room, model);
        } catch (e) {
            if (!e.status) {
                console.error("[orchestra]", e);
            }
            if (!res.headersSent) {
                res.status(e.status || 500).json({ message: e.message });
            }
        }
    };

    app.get("/api/orchestra/info", route((req, res) => {
        const port = req.socket.localPort;
        const addresses = Object.values(os.networkInterfaces()).flat()
            .filter(a => a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254."))
            .map(a => `http://${a.address}:${port}`);
        res.json({ ok: true, addresses });
    }));

    app.get("/api/orchestra/:room/events", route((req, res, room) => {
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" });
        const listener = { res, client: String(req.query.client || "") };
        room.listeners.add(listener);
        send(res, { type: "snapshot", state: room.state });
        broadcast(room, { type: "people", people: peopleHere(room) });
        const heartbeat = setInterval(() => res.write(": still here\n\n"), 20000);
        req.on("close", () => {
            clearInterval(heartbeat);
            room.listeners.delete(listener);
            broadcast(room, { type: "people", people: peopleHere(room) });
        });
    }));

    app.post("/api/orchestra/:room/op", route(async (req, res, room, model) => {
        requireType(req, "application/json");
        let body;
        try {
            body = JSON.parse((await readBody(req, MAX_OP_BYTES)).toString("utf8"));
        } catch (e) {
            throw Object.assign(new Error(e.status ? e.message : "Invalid JSON"), { status: e.status || 400 });
        }
        const who = model.checkWho(body.who);
        const before = JSON.stringify(room.people.get(who.id));
        room.people.set(who.id, who);
        if (before !== JSON.stringify(who)) {
            broadcast(room, { type: "people", people: peopleHere(room) });
        }
        if (body.op?.type === "hello") {
            res.json({ ok: true });
            return;
        }
        const op = model.checkOp(room.state, body.op, who);
        model.applyOp(room.state, op);
        room.state.rev++;
        broadcast(room, { type: "op", op, opId: String(body.opId || ""), rev: room.state.rev });
        save(room);
        res.json({ ok: true });
    }));

    app.post("/api/orchestra/:room/files", route(async (req, res, room) => {
        requireType(req, "application/pdf");
        const pdf = await readBody(req, MAX_PDF_BYTES);
        if (!pdf.subarray(0, 1024).includes("%PDF-")) {
            throw Object.assign(new Error("This is not a PDF file"), { status: 415 });
        }
        const fileId = crypto.createHash("sha256").update(pdf).digest("hex").slice(0, 32); // the same PDF is kept once
        const dir = path.join(room.dir, "files");
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, fileId + ".pdf"), pdf);
        res.json({ fileId });
    }));

    app.get("/api/orchestra/:room/files/:fileId", route((req, res, room, model) => {
        const file = path.join(room.dir, "files", req.params.fileId + ".pdf");
        if (!model.isId(req.params.fileId) || !fs.existsSync(file)) {
            res.status(404).json({ message: "This PDF is not here" });
            return;
        }
        res.writeHead(200, {
            "Content-Type": "application/pdf", "Content-Length": fs.statSync(file).size,
            "Cache-Control": "private, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff",
        });
        fs.createReadStream(file).pipe(res);
    }));
}

module.exports = { setupOrchestra };
