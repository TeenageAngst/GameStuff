import { TEXTS } from "./texts.js";

export const NARRATIVE_IDS = [
    "main.narrative.air",
    "mirror.narrative.longing",
];

const SEAL_LABELS = {
    empty: "Warmth — The Empty Room",
    hallway1: "Fear — The Long Hall",
    mirror: "Longing — The Mirror Room",
};

let defaultMenu = null;

// The named functions delegate to the composed menu. createMenu remains the
// preferred API for tests and other composition roots that need their own
// state and callbacks.
export function showTitle() {
    return defaultMenu ? defaultMenu.showTitle() : false;
}

export function showPause() {
    return defaultMenu ? defaultMenu.showPause() : false;
}

export function showJournal(state) {
    return defaultMenu ? defaultMenu.showJournal(state) : false;
}

export function hideMenus() {
    return defaultMenu ? defaultMenu.hideMenus() : false;
}

// Derive the journal from persistent flags only. Optional narrative gems are
// never required for progression and unread entries are intentionally omitted.
export function getJournalEntries(state) {
    const snapshot = state && typeof state.snapshot === "function"
        ? (state.snapshot() || {})
        : state && typeof state === "object" && typeof state.get !== "function"
            ? state
            : {};
    const entries = [];
    const hasFlag = (id, key) => {
        if (snapshot[id]?.[key] === true) return true;
        return Boolean(state && typeof state.get === "function" &&
            state.get(id, key, false) === true);
    };

    for (const id of NARRATIVE_IDS) {
        if (hasFlag(id, "read")) {
            entries.push({ type: "fragment", id, text: TEXTS[id] || id });
        }
    }

    const rooms = new Set(["empty", "hallway1", "mirror", ...Object.keys(snapshot)]);
    for (const room of rooms) {
        if (hasFlag(room, "memorySeal")) {
            entries.push({
                type: "seal",
                id: `${room}.seal.memory`,
                text: `Memory seal — ${SEAL_LABELS[room] || room}`,
            });
        }
    }
    return entries;
}

// A compact DOM menu keeps the canvas clickable for existing browser tests and
// for players who just want to focus the game. Opening a panel explicitly
// pauses gameplay through the callbacks supplied by the composition root.
export function createMenu(options = {}) {
    const {
        state,
        onNewGame = () => false,
        onContinue = () => false,
        onSave = () => false,
        onReset = () => false,
        onPause = () => {},
        onResume = () => {},
    } = options;

    const style = document.createElement("style");
    style.textContent = `
        #game-menu {
            position: fixed; top: 8px; right: 8px; z-index: 1000;
            display: flex; flex-direction: column; align-items: flex-end; gap: 6px;
            pointer-events: none; font: 14px monospace; color: #e8e4d8;
        }
        #game-menu button {
            pointer-events: auto; padding: 5px 8px; border: 1px solid #77718a;
            border-radius: 3px; background: #17151f; color: #f0e9d8; cursor: pointer;
            font: inherit;
        }
        #game-menu button:hover, #game-menu button:focus { background: #302a43; }
        #game-menu .menu-panel {
            pointer-events: auto; box-sizing: border-box; width: 250px; padding: 10px;
            border: 1px solid #77718a; border-radius: 4px;
            background: rgba(12, 10, 18, 0.96); box-shadow: 0 4px 18px #000a;
        }
        #game-menu .menu-panel[hidden] { display: none; }
        #game-menu .menu-panel h2 { margin: 0 0 8px; font-size: 16px; }
        #game-menu .menu-panel p { margin: 6px 0; line-height: 1.35; }
        #game-menu .menu-actions { display: flex; flex-wrap: wrap; gap: 5px; }
        #game-menu ul { max-height: 280px; overflow: auto; margin: 8px 0 0; padding-left: 18px; }
        #game-menu li { margin: 7px 0; line-height: 1.3; }
        #game-menu .menu-status { pointer-events: auto; min-height: 16px; color: #d8c98f; }
        #menu-toolbar { display: flex; gap: 5px; pointer-events: none; }
        #menu-toolbar[hidden] { display: none; }
    `;
    document.head.appendChild(style);

    const root = document.createElement("div");
    root.id = "game-menu";
    root.innerHTML = `
        <div id="menu-toolbar">
            <button type="button" id="menu-pause-button">Pause</button>
            <button type="button" id="menu-journal-button">Journal</button>
        </div>
        <section class="menu-panel" id="menu-title-panel" aria-label="Title menu">
            <h2>The Last Aperture</h2>
            <div class="menu-actions">
                <button type="button" id="menu-new-game">New Game</button>
                <button type="button" id="menu-continue">Continue</button>
                <button type="button" id="menu-title-controls">Controls</button>
            </div>
        </section>
        <section class="menu-panel" id="menu-pause-panel" aria-label="Pause menu" hidden>
            <h2>Paused</h2>
            <div class="menu-actions">
                <button type="button" id="menu-resume">Resume</button>
                <button type="button" id="menu-save">Save</button>
                <button type="button" id="menu-reset">Reset</button>
                <button type="button" id="menu-open-journal">Journal</button>
                <button type="button" id="menu-controls">Controls</button>
                <button type="button" id="menu-title">Title</button>
            </div>
        </section>
        <section class="menu-panel" id="menu-journal-panel" aria-label="Journal" hidden>
            <h2>Journal</h2>
            <ul id="menu-journal-list"></ul>
            <div class="menu-actions"><button type="button" id="menu-close-journal">Close</button></div>
        </section>
        <section class="menu-panel" id="menu-controls-panel" aria-label="Controls" hidden>
            <h2>Controls</h2>
            <ul>
                <li>Move — Arrow keys</li>
                <li>Interact — E</li>
                <li>Flare — Space</li>
                <li>Shadow-step — Shift</li>
                <li>Cycle tool — Q</li>
                <li>Ending choices — 1 / 2 or W / D</li>
            </ul>
            <div class="menu-actions"><button type="button" id="menu-close-controls">Back</button></div>
        </section>
        <div class="menu-status" id="menu-status" role="status" aria-live="polite"></div>
    `;
    document.body.appendChild(root);

    // A pointer-clicked button must not keep focus: Space would otherwise
    // activate that button and dismiss the menu while gameplay input is gated.
    // Keyboard-generated clicks (detail === 0) retain normal focus behavior.
    root.addEventListener("click", (event) => {
        if (event.detail > 0) event.target?.closest?.("button")?.blur();
    });

    const toolbar = root.querySelector("#menu-toolbar");
    const titlePanel = root.querySelector("#menu-title-panel");
    const pausePanel = root.querySelector("#menu-pause-panel");
    const journalPanel = root.querySelector("#menu-journal-panel");
    const controlsPanel = root.querySelector("#menu-controls-panel");
    const journalList = root.querySelector("#menu-journal-list");
    const status = root.querySelector("#menu-status");
    let activePanel = "title";
    // Each entry is the panel to return to when closing the current panel.
    // null represents gameplay; title remains in the stack for modal title flow.
    const panelStack = [];

    function hasTitleOrigin() {
        return activePanel === "title" || panelStack.includes("title");
    }

    function showPanel(panel) {
        activePanel = panel;
        titlePanel.hidden = panel !== "title";
        pausePanel.hidden = panel !== "pause";
        journalPanel.hidden = panel !== "journal";
        controlsPanel.hidden = panel !== "controls";
        // A title-origin panel remains modal, including Controls and Journal.
        toolbar.hidden = hasTitleOrigin();
        status.textContent = "";
    }

    function showTitle() {
        panelStack.length = 0;
        showPanel("title");
        onPause();
    }

    function showPause() {
        // Pause actions are ignored while a title-origin panel is active.
        if (hasTitleOrigin()) return false;
        panelStack.length = 0;
        showPanel("pause");
        onPause();
    }

    function renderJournal(stateOverride) {
        const entries = getJournalEntries(stateOverride === undefined ? state : stateOverride);
        journalList.replaceChildren();
        if (entries.length === 0) {
            const empty = document.createElement("li");
            empty.textContent = "No fragments or memory seals collected yet.";
            journalList.appendChild(empty);
            return;
        }
        for (const entry of entries) {
            const item = document.createElement("li");
            item.dataset.entryId = entry.id;
            item.dataset.entryType = entry.type;
            item.textContent = entry.text;
            journalList.appendChild(item);
        }
    }

    function showJournal(stateOverride) {
        if (activePanel === "journal") {
            renderJournal(stateOverride);
            onPause();
            return;
        }
        panelStack.push(activePanel);
        renderJournal(stateOverride);
        showPanel("journal");
        onPause();
    }

    function returnToPreviousPanel() {
        const previous = panelStack.pop();
        if (previous === undefined || previous === null) {
            hideMenus();
            return;
        }
        showPanel(previous);
        onPause();
    }

    function closeJournal() {
        if (activePanel === "journal") returnToPreviousPanel();
    }

    function showControls() {
        if (activePanel === "controls") return;
        panelStack.push(activePanel);
        showPanel("controls");
        onPause();
    }

    function closeControls() {
        if (activePanel === "controls") returnToPreviousPanel();
    }

    function dismissMenus() {
        // Explicit New Game/Continue/Reset dismissal is allowed from the title.
        panelStack.length = 0;
        showPanel(null);
        onResume();
    }

    function hideMenus() {
        // Public Resume/close actions must never release a title-origin gate.
        if (hasTitleOrigin()) return false;
        dismissMenus();
    }

    root.querySelector("#menu-new-game").addEventListener("click", () => {
        const result = onNewGame();
        if (result === false) status.textContent = "New Game could not be started.";
        else dismissMenus();
    });
    root.querySelector("#menu-continue").addEventListener("click", () => {
        const result = onContinue();
        if (result === false) status.textContent = "No valid save found.";
        else dismissMenus();
    });
    root.querySelector("#menu-pause-button").addEventListener("click", () => {
        if (activePanel === "pause") hideMenus();
        else if (activePanel !== "title") showPause();
    });
    root.querySelector("#menu-journal-button").addEventListener("click", () => {
        if (activePanel === "journal") closeJournal();
        else if (activePanel !== "title") showJournal();
    });
    root.querySelector("#menu-resume").addEventListener("click", hideMenus);
    root.querySelector("#menu-save").addEventListener("click", () => {
        status.textContent = onSave() ? "Saved." : "Save failed.";
    });
    root.querySelector("#menu-reset").addEventListener("click", () => {
        const result = onReset();
        if (result === false) status.textContent = "Reset could not be completed.";
        else dismissMenus();
    });
    root.querySelector("#menu-open-journal").addEventListener("click", () => showJournal());
    root.querySelector("#menu-title").addEventListener("click", showTitle);
    root.querySelector("#menu-close-journal").addEventListener("click", closeJournal);
    root.querySelector("#menu-title-controls").addEventListener("click", showControls);
    root.querySelector("#menu-controls").addEventListener("click", showControls);
    root.querySelector("#menu-close-controls").addEventListener("click", closeControls);

    // The initial title is an active menu: it freezes gameplay and blocks
    // keyboard input until New Game or Continue explicitly dismisses it.
    const api = {
        element: root,
        showTitle,
        showPause,
        showJournal,
        hideMenus,
        dismissMenus,
        showControls,
        renderJournal,
        get activePanel() { return activePanel; },
    };
    defaultMenu = api;
    showTitle();

    return api;
}
