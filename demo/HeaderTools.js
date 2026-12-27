// Music Score Studio. © 2026 Falah.G.Salieh, Baghdad, Iraq.
/**
 * The header's tools: a zoom group and a "Tools" menu holding what was in the sidebar
 * (page size, dark mode, instruments on the page, image/PDF/audio export). The demo's own controls are moved here
 * (not copied), so everything index.js wired to them keeps working; the sidebar itself is then hidden.
 */
export function setupHeaderTools() {
    const nav = document.querySelector("#siteHeader .site-nav");
    if (!nav) {
        return;
    }

    // zoom: − 100% +
    const zoom = document.getElementById("zoomControlsButtons");
    if (zoom) {
        zoom.classList.add("hdr-zoom");
        zoom.setAttribute("role", "group");
        zoom.setAttribute("aria-label", "Zoom");
        nav.prepend(zoom);
    }

    // Tools button and its panel
    const wrapper = document.createElement("div");
    wrapper.className = "tools-menu";
    wrapper.innerHTML = `
      <button type="button" class="nav-button" id="tools-btn" aria-haspopup="dialog" aria-expanded="false" aria-controls="toolsPanel">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.4 13a7.6 7.6 0 0 0 0-2l2-1.6-2-3.4-2.4 1a7.5 7.5 0 0 0-1.7-1L15 3.5h-4l-.4 2.5a7.5 7.5 0 0 0-1.7 1l-2.4-1-2 3.4L6.6 11a7.6 7.6 0 0 0 0 2l-2 1.6 2 3.4 2.4-1a7.5 7.5 0 0 0 1.7 1l.4 2.5h4l.4-2.5a7.5 7.5 0 0 0 1.7-1l2.4 1 2-3.4zM12 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z"/></svg>
        Tools <span class="caret" aria-hidden="true">▾</span>
      </button>
      <div id="toolsPanel" role="dialog" aria-label="Tools" hidden>
        <section class="tools-section" data-section="view">
          <h4>View</h4>
          <div class="tools-row"><label for="selectPageSize">Page size</label><span class="tools-slot" data-slot="page-size"></span></div>
          <div class="tools-row"><span>Theme</span><span class="tools-slot" data-slot="dark-mode"></span></div>
        </section>
        <section class="tools-section" data-section="instruments">
          <h4>Instruments on page</h4>
          <div class="tools-slot" data-slot="instruments"></div>
        </section>
        <section class="tools-section" id="orchestraTools" hidden>
          <h4>Orchestra</h4>
          <div class="tools-row"><span>PDF parts, pencil marks, concert programme</span><a class="ui button" href="./orchestra.html">Orchestra desk</a></div>
        </section>
        <section class="tools-section" data-section="export">
          <h4>Export</h4>
          <div class="tools-row"><span>Pages as images</span><span class="tools-slot" data-slot="png"></span></div>
          <div class="tools-row"><span>Printable score</span><span class="tools-slot" data-slot="pdf"></span></div>
          <div class="tools-row"><span>Audio</span><button type="button" class="ui button" id="tools-mp3-btn"><i class="music icon"></i>MP3</button></div>
        </section>
      </div>`;
    const editBtn = document.getElementById("edit-mode-btn");
    if (editBtn && editBtn.parentElement === nav) {
        editBtn.before(wrapper);
    } else {
        nav.insertBefore(wrapper, zoom ? zoom.nextSibling : nav.firstChild);
    }
    const button = wrapper.querySelector("#tools-btn");
    const panel = wrapper.querySelector("#toolsPanel");
    const slot = name => panel.querySelector(`[data-slot="${name}"]`);
    const move = (id, name) => {
        const element = document.getElementById(id);
        if (element) {
            slot(name).appendChild(element);
        }
        return element;
    };

    move("selectPageSize", "page-size");
    const darkMode = move("dark-mode-btn", "dark-mode");
    if (darkMode) {
        darkMode.innerHTML = '<i class="moon outline icon"></i>Dark mode';
    }
    move("instrumentVisibilityContent", "instruments");
    const imageRow = document.querySelector("#imageExportColumn .image-export-row");
    if (imageRow) {
        slot("png").appendChild(imageRow);
    }
    const pdf = move("print-pdf-btn", "pdf");
    if (pdf) {
        pdf.innerHTML = '<i class="file pdf outline icon"></i>Create PDF';
    }
    panel.querySelector("#tools-mp3-btn").onclick = () => document.getElementById("export-mp3-btn")?.click();

    // the sidebar is empty now
    document.body.classList.add("no-sidebar");

    // the panel lives at the page level, so it stacks above the score and the player bar
    document.body.appendChild(panel);
    const place = () => {
        if (window.innerWidth < 768) { // a bottom sheet on phones (CSS)
            panel.style.top = panel.style.right = "";
            return;
        }
        const rect = button.getBoundingClientRect();
        panel.style.top = rect.bottom + 10 + "px";
        panel.style.right = Math.max(8, window.innerWidth - rect.right) + "px";
    };
    window.addEventListener("resize", () => {
        if (!panel.hidden) {
            place();
        }
    });

    // open / close
    const setOpen = open => {
        if (open) {
            place();
        }
        panel.hidden = !open;
        button.setAttribute("aria-expanded", String(open));
        button.classList.toggle("active", open);
    };
    button.addEventListener("click", e => {
        e.stopPropagation();
        setOpen(panel.hidden);
    });
    document.addEventListener("click", e => {
        if (!panel.hidden && !wrapper.contains(e.target) && !panel.contains(e.target) && !e.target.closest("dialog")) {
            setOpen(false);
        }
    });
    document.addEventListener("keydown", e => {
        if (e.key === "Escape" && !panel.hidden) {
            setOpen(false);
            button.focus();
        }
    });
}
