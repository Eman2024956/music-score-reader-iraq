// Music Score Studio. © 2026 Falah.G.Salieh, Baghdad, Iraq.
/**
 * Smooth page-following during playback: the page glides (eased, not jumping) so the line being played stays in the
 * upper part of the screen, with the next lines visible below. It moves when the music reaches a new line (or the cursor
 * nears an edge), never on every note. Scrolling by hand (wheel, touch, keys, scrollbar) pauses it for a few seconds.
 *
 * @param osmd the OpenSheetMusicDisplay instance (its cursor is what playback moves)
 * @param {() => {IsPlaying: boolean}} getPlayer
 * @returns {{setEnabled: (on: boolean) => void, enabled: boolean}}
 */
export function setupSmoothFollow(osmd, getPlayer) {
    const PAUSE_AFTER_USER_SCROLL_MS = 3500;
    const TIME_CONSTANT = 0.18; // seconds: the glide settles in about 0.6 s, at any frame rate
    let enabled = localStorage.getItem("mss-follow") !== "0";
    let target;           // scroll position being eased to
    let lastLineTop;      // the cursor's line, in page coordinates, when we last aimed
    let pausedUntil = 0;
    let ownScrollY;       // where our last scroll step put the page

    osmd.FollowCursor = false; // OSMD's own following jumps with scrollIntoView; this replaces it

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    /** The space between the fixed bars at the top (header, editor toolbar) and the player bar at the bottom. */
    function viewport() {
        let top = 0;
        for (const selector of ["#siteHeader", "#editorToolbar:not([hidden])"]) {
            const element = document.querySelector(selector);
            const style = element && getComputedStyle(element);
            if (element && (style.position === "fixed" || style.position === "sticky")) {
                top = Math.max(top, element.getBoundingClientRect().bottom);
            }
        }
        const bar = document.getElementById("playbackBar");
        const bottom = bar ? Math.min(window.innerHeight, bar.getBoundingClientRect().top) : window.innerHeight;
        return { top: top + 12, bottom: bottom - 12 };
    }

    function pauseForUser() {
        pausedUntil = performance.now() + PAUSE_AFTER_USER_SCROLL_MS;
        target = undefined;
    }
    window.addEventListener("wheel", pauseForUser, { passive: true });
    window.addEventListener("touchmove", pauseForUser, { passive: true });
    window.addEventListener("keydown", e => {
        if (["PageUp", "PageDown", "Home", "End"].includes(e.key) ||
            (["ArrowUp", "ArrowDown"].includes(e.key) && !document.body.classList.contains("editing"))) {
            pauseForUser();
        }
    });
    window.addEventListener("scroll", () => { // e.g. dragging the scrollbar
        if (ownScrollY !== undefined && Math.abs(window.scrollY - ownScrollY) > 4 && target === undefined) {
            pauseForUser();
        }
        ownScrollY = undefined;
    }, { passive: true });

    let lastFrame = performance.now();
    function frame(now) {
        requestAnimationFrame(frame);
        const dt = Math.min(0.5, Math.max(0, (now - lastFrame) / 1000));
        lastFrame = now;
        const player = getPlayer();
        const cursor = osmd.cursor?.cursorElement;
        if (!enabled || !player?.IsPlaying || !cursor || cursor.style.display === "none" || performance.now() < pausedUntil) {
            if (!player?.IsPlaying) {
                lastLineTop = undefined;
                target = undefined;
            }
            return;
        }
        const rect = cursor.getBoundingClientRect();
        if (rect.height === 0) {
            return;
        }
        const view = viewport();
        const lineTop = rect.top + window.scrollY;
        const newLine = lastLineTop === undefined || Math.abs(lineTop - lastLineTop) > rect.height * 0.5;
        const outside = rect.top < view.top || rect.bottom > view.bottom;
        if (newLine || outside) {
            lastLineTop = lineTop;
            // the line a quarter down the free space: what was played is above, what comes is below
            const anchor = view.top + (view.bottom - view.top) * 0.22;
            const max = document.documentElement.scrollHeight - window.innerHeight;
            target = Math.max(0, Math.min(max, window.scrollY + rect.top - anchor));
        }
        if (target !== undefined) {
            const distance = target - window.scrollY;
            if (Math.abs(distance) < 1 || reducedMotion) {
                if (reducedMotion) {
                    window.scrollTo(0, target);
                }
                target = undefined;
                return;
            }
            // exponential ease-out by elapsed time (frame-rate independent); at least one pixel so it never stalls
            const share = 1 - Math.exp(-dt / TIME_CONSTANT);
            const step = Math.sign(distance) * Math.min(Math.abs(distance), Math.max(1, Math.abs(distance) * share));
            const y = window.scrollY + step;
            ownScrollY = Math.round(y);
            window.scrollTo(0, y);
        }
    }
    requestAnimationFrame(frame);

    return {
        setEnabled(on) {
            enabled = on;
            localStorage.setItem("mss-follow", on ? "1" : "0");
            pausedUntil = 0;
            lastLineTop = undefined;
        },
        get enabled() {
            return enabled;
        },
    };
}
