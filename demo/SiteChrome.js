/**
 * The site around the score: animated titles, the header (holding the sample picker), the footer version,
 * and the welcome splash screen shown on each page load until the first score is rendered.
 * © 2026 Falah.G.Salieh, Baghdad, Iraq.
 */
export function setupSiteChrome() {
    document.title = "Music Score Studio · MusicXML Viewer & Player";

    // titles appear letter by letter (CSS animates each span with its index --i)
    for (const element of document.querySelectorAll("[data-animate-letters]")) {
        const text = element.textContent;
        element.setAttribute("aria-label", text);
        element.textContent = "";
        [...text].forEach((char, i) => {
            const span = document.createElement("span");
            span.className = char === " " ? "letter space" : "letter";
            span.textContent = char === " " ? "\u00a0" : char;
            span.style.setProperty("--i", String(i));
            span.setAttribute("aria-hidden", "true");
            element.appendChild(span);
        });
    }

    // the sample picker lives in the header
    const slot = document.getElementById("siteHeaderSlot");
    const picker = document.getElementById("selectSampleContainer");
    if (slot && picker) {
        slot.appendChild(picker);
    }

    const header = document.getElementById("siteHeader");
    const onScroll = () => header?.classList.toggle("scrolled", window.scrollY > 4);
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();

    // the orchestra desk isn't part of every build (e.g. of the OSMD library)
    fetch("./orchestra.html", { method: "HEAD" }).then(({ ok }) => {
        for (const id of ["orchestraLink", "orchestraTools"]) { // in the header, and in the Tools menu for narrow windows
            document.getElementById(id).hidden = !ok;
        }
    }).catch(() => undefined);

    // splash screen
    const splash = document.getElementById("splash");
    const status = document.getElementById("splash-status");
    const messages = ["Tuning the orchestra…", "Reading the score…", "Engraving the notes…", "Almost ready…"];
    let messageIndex = 0;
    const messageTimer = setInterval(() => {
        messageIndex = Math.min(messageIndex + 1, messages.length - 1);
        if (status) {
            status.textContent = messages[messageIndex];
        }
    }, 900);
    const shownAt = performance.now();
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const minimumTime = reducedMotion ? 300 : 1800; // long enough to see the welcome animation
    let hidden = false;
    document.body.classList.add("splash-active");

    const hideSplash = () => {
        if (hidden || !splash) {
            return;
        }
        hidden = true;
        clearInterval(messageTimer);
        const wait = Math.max(0, minimumTime - (performance.now() - shownAt));
        setTimeout(() => {
            splash.classList.add("hide");
            document.body.classList.remove("splash-active");
            document.body.classList.add("site-ready");
            setTimeout(() => splash.remove(), 800);
        }, wait);
    };
    // never keep the page behind the splash, e.g. if the score fails to load
    setTimeout(hideSplash, 12000);
    splash?.addEventListener("click", hideSplash);

    return {
        /** Call when the first score was loaded (or failed to): fades the splash out. */
        scoreReady: hideSplash,
        /** Shows the OSMD version in the footer. */
        setVersion: version => {
            const footerVersion = document.getElementById("footerVersion");
            if (footerVersion) {
                footerVersion.textContent = "OSMD " + version;
            }
        },
        /** For embedding (?showHeader=0): no site header and footer. */
        hideSiteChrome: () => document.body.classList.add("no-site-chrome"),
    };
}
