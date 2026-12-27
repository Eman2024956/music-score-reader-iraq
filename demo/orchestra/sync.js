/**
 * Orchestra desk: keeps this device in step with the rehearsal room (tools/orchestra-server.js).
 * Changes apply here at once and are sent one after the other; without a connection they wait and are sent later.
 * © 2026 Falah.G.Salieh, Baghdad, Iraq.
 */
import { applyOp, checkMark, checkOp, emptyState, newId } from "./model.js";

export class Room {
    /** @param hooks {onChange(op?), onPeople(people), onStatus(online), onRefused(message)} */
    constructor(name, who, hooks) {
        this.name = name;
        this.who = who;
        this.hooks = hooks;
        this.base = `/api/orchestra/${encodeURIComponent(name)}`;
        this.state = emptyState();
        this.waiting = []; // changes not confirmed yet
        this.sending = false;
        this.online = false;
        this.closed = false;
    }

    async connect() {
        await this.post({ type: "hello" }).catch(() => undefined);
        if (this.closed) {
            return;
        }
        this.events = new EventSource(`${this.base}/events?client=${this.who.id}`);
        this.events.onmessage = event => this.receive(JSON.parse(event.data));
        this.events.onerror = () => {
            this.setOnline(false);
            if (this.events.readyState === EventSource.CLOSED) { // the browser gave up: try again
                setTimeout(() => !this.closed && this.connect(), 3000);
            }
        };
    }

    close() {
        this.closed = true;
        this.events?.close();
    }

    setOnline(online) {
        if (this.online !== online) {
            this.online = online;
            this.hooks.onStatus(online);
        }
    }

    receive(message) {
        if (message.type === "snapshot") {
            this.state = message.state;
            for (const { op } of this.waiting) {
                applyOp(this.state, op);
            }
            this.setOnline(true);
            this.post({ type: "hello" }).catch(() => undefined); // the server forgets who is here when it restarts
            this.flush();
            this.hooks.onChange();
        } else if (message.type === "op") {
            if (!this.mine?.has(message.opId)) { // own changes are already applied
                applyOp(this.state, message.op);
                this.hooks.onChange(message.op);
            }
        } else if (message.type === "people") {
            this.hooks.onPeople(message.people);
        }
    }

    async post(op, opId) {
        const response = await fetch(`${this.base}/op`, {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ who: this.who, op, opId }),
        });
        if (!response.ok) {
            const { message } = await response.json().catch(() => ({ message: response.statusText }));
            throw Object.assign(new Error(message), { status: response.status });
        }
    }

    /** Changes something for everyone. */
    send(op) {
        const clean = op.type === "marks.put" ? { ...op, marks: op.marks.map(m => ({ ...checkMark(m), by: m.by ?? this.who })) } : op;
        if (op.type === "call") {
            clean.call = { ...op.call, by: this.who, at: Date.now() };
        }
        applyOp(this.state, clean);
        const opId = newId();
        (this.mine ??= new Set()).add(opId);
        this.waiting.push({ op: clean, opId });
        this.hooks.onChange(clean);
        this.flush();
    }

    async flush() {
        if (this.sending) {
            return;
        }
        this.sending = true;
        while (this.waiting.length > 0) {
            const next = this.waiting[0];
            try {
                await this.post(next.op, next.opId);
                this.waiting.shift();
            } catch (e) {
                if (!(e.status >= 400 && e.status < 500)) {
                    this.setOnline(false); // no connection: the next snapshot sends the rest
                    if (this.events?.readyState === EventSource.OPEN) {
                        setTimeout(() => this.flush(), 3000);
                    }
                    break;
                }
                this.waiting.shift();
                this.hooks.onRefused(e.message);
                this.events?.close(); // take the room's state again, without the refused change
                this.connect();
            }
        }
        this.sending = false;
    }

    async upload(file) {
        const response = await fetch(`${this.base}/files`, { method: "POST", headers: { "Content-Type": "application/pdf" }, body: file });
        const result = await response.json();
        if (!response.ok) {
            throw new Error(result.message);
        }
        return result.fileId;
    }

    async fileUrl(fileId) {
        return `${this.base}/files/${fileId}`;
    }
}

const done = request => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
});

/** The published site has no server: programme, PDFs and marks stay in this browser. Same use as Room. */
export class LocalRoom {
    constructor(name, who, hooks) {
        Object.assign(this, { name, who, hooks, state: emptyState() });
    }

    async connect() {
        const opening = indexedDB.open("orchestra", 1);
        opening.onupgradeneeded = () => {
            opening.result.createObjectStore("rooms");
            opening.result.createObjectStore("files");
        };
        try {
            this.db = await done(opening);
            this.state = await done(this.table("rooms").get(this.name)) ?? this.state;
        } catch (e) {
            this.hooks.onRefused(e.message); // e.g. storage switched off: works until the page is closed
        }
        if (this.closed) {
            return;
        }
        this.tabs = new BroadcastChannel(`orchestra:${this.name}`); // the same scores in another tab
        this.tabs.onmessage = ({ data }) => {
            applyOp(this.state, data);
            this.hooks.onChange(data);
        };
        this.hooks.onStatus(true);
        this.hooks.onChange();
    }

    close() {
        this.closed = true;
        this.tabs?.close();
        this.db?.close();
        URL.revokeObjectURL(this.url);
    }

    table(name) {
        return this.db.transaction(name, "readwrite").objectStore(name);
    }

    send(op) {
        let clean;
        try {
            clean = checkOp(this.state, op, this.who);
        } catch (e) {
            this.hooks.onRefused(e.message);
            return;
        }
        applyOp(this.state, clean);
        this.tabs?.postMessage(clean);
        if (this.db) {
            done(this.table("rooms").put(this.state, this.name)).catch(e => this.hooks.onRefused(e.message));
        }
        this.hooks.onChange(clean);
    }

    async upload(file) {
        if (!(await file.slice(0, 1024).text()).includes("%PDF-")) {
            throw new Error("This is not a PDF file");
        }
        navigator.storage?.persist?.().catch(() => undefined); // asks the browser not to clear it by itself
        const fileId = newId();
        await done(this.table("files").put(file, fileId));
        return fileId;
    }

    async fileUrl(fileId) {
        const file = await done(this.table("files").get(fileId));
        if (!file) {
            throw new Error("This PDF is not here");
        }
        URL.revokeObjectURL(this.url);
        return this.url = URL.createObjectURL(file);
    }
}
