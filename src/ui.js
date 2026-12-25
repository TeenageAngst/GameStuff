import { isInputBlocked } from "./systems/input.js";
import { playCue } from "./systems/audio.js";

export function createUI(k) {
    // NOTE: This kaplay build (3001.0.19) has no `visible` property on game
    // objects, so we hide/show the message box and text via `opacity`
    // (0 = hidden, 1 = shown).
    const PADDING = 16;
    const MAX_TEXT_WIDTH = 500;
    const FONT_SIZE = 24;

    // Offscreen canvas used to measure text with the same font the text
    // component renders with (monospace, 24px). This build has no k.font / k.measureText,
    // so we measure via the standard 2D canvas API.
    const measureCtx = document.createElement("canvas").getContext("2d");
    measureCtx.font = `${FONT_SIZE}px monospace`;

    function textWidth(str) {
        return measureCtx.measureText(str).width;
    }

    // Greedy word-wrap within MAX_TEXT_WIDTH, matching how the text
    // component wraps. Used to find the widest rendered line.
    function wrapLines(message) {
        const lines = [];
        for (const paragraph of String(message).split("\n")) {
            const words = paragraph.split(" ");
            let current = "";
            for (const word of words) {
                const candidate = current ? current + " " + word : word;
                if (!current || textWidth(candidate) <= MAX_TEXT_WIDTH) {
                    current = candidate;
                } else {
                    lines.push(current);
                    current = word;
                }
            }
            if (current) lines.push(current);
            else lines.push("");
        }
        return lines.length ? lines : [""];
    }

    const msgBox = k.add([
        k.rect(1, 1),
        k.pos(k.width() / 2, k.height() - 100),
        k.anchor("center"),
        k.color(0, 0, 0),
        k.opacity(0),
        k.area(),
        k.z(90),
    ]);

    const text = k.add([
        k.text("", { size: FONT_SIZE, width: MAX_TEXT_WIDTH, align: "center" }),
        k.pos(k.width() / 2, k.height() - 100),
        k.anchor("center"),
        k.color(255, 255, 255),
        k.opacity(0),
        k.z(91),
    ]);

    // Keep the current objective visible independently of transient narrative
    // messages. The fixed component keeps it on screen while the camera moves.
    const objectiveText = k.add([
        k.text("", { size: 20, width: 760, align: "left" }),
        k.pos(16, 16),
        k.color(255, 230, 150),
        k.z(90),
        k.fixed(),
    ]);
    let currentObjective = "";

    let currentMessageId = 0;
    let choiceSession = null;

    function clearChoices() {
        if (!choiceSession) return;
        const wasActive = choiceSession.active;
        choiceSession.active = false;
        for (const controller of choiceSession.controllers) {
            controller?.cancel?.();
        }
        choiceSession = null;
        if (wasActive) {
            msgBox.opacity = 0;
            text.opacity = 0;
        }
    }

    function display(message, autoHide, cue = "message") {
        currentMessageId++;
        playCue(cue);
        const id = currentMessageId;

        text.text = message;
        text.opacity = 1;
        msgBox.opacity = 1;

        // Width = widest wrapped line (measured), height = the text
        // component's actual rendered height (line count * line height).
        const lines = wrapLines(message);
        const widest = Math.max(...lines.map(textWidth), 0);

        // Defer to the next frame so text.height reflects the wrapped
        // layout before we size the box.
        k.wait(0, () => {
            if (id !== currentMessageId) return;
            msgBox.width = widest + PADDING * 2;
            msgBox.height = text.height + PADDING * 2;
        });

        if (autoHide) {
            k.wait(5, () => {
                if (id === currentMessageId) {
                    msgBox.opacity = 0;
                    text.opacity = 0;
                }
            });
        }
    }

    function normalizeChoices(choices) {
        const entries = Array.isArray(choices)
            ? choices
            : Object.entries(choices || {}).map(([id, label]) => ({ id, label }));
        const labels = { wake: "Wake the house", dream: "Let it dream" };
        return entries.map((choice, index) => {
            if (typeof choice === "string") {
                return { id: choice, label: labels[choice] || choice };
            }
            const id = choice.id ?? choice.choice ?? String(index);
            return { id, label: choice.label ?? choice.text ?? labels[id] ?? id };
        });
    }

    function selectChoice(choice) {
        if (isInputBlocked()) return false;
        const session = choiceSession;
        if (!session?.active) return false;
        const selected = session.choices.find((entry) => entry.id === choice);
        if (!selected) return false;

        session.active = false;
        for (const controller of session.controllers) controller?.cancel?.();
        if (choiceSession === session) choiceSession = null;
        const result = session.onChoose?.(selected.id);
        return result !== false;
    }

    function showChoices(message, choices, onChoose) {
        clearChoices();
        const normalized = normalizeChoices(choices);
        const session = {
            active: true,
            choices: normalized,
            onChoose,
            controllers: [],
        };
        choiceSession = session;
        const labels = normalized.map((choice, index) =>
            `${index + 1}: ${choice.label}`
        ).join(" | ");
        display(`${message}\n${labels}`, false, "choice");

        if (typeof k.onKeyPress === "function") {
            normalized.forEach((choice, index) => {
                const keys = [String(index + 1)];
                if (index === 0) keys.push("w");
                if (index === 1) keys.push("d");
                for (const key of keys) {
                    const controller = k.onKeyPress(key, () => {
                        if (choiceSession === session && session.active && !isInputBlocked()) {
                            selectChoice(choice.id);
                        }
                    });
                    session.controllers.push(controller);
                }
            });
        }
        return (choice) => selectChoice(choice);
    }

    const api = {
        // Exposed for testability (tests observe opacity/text state).
        msgBox,
        text,
        objectiveText,
        get objective() { return currentObjective; },
        get choices() {
            return choiceSession?.active
                ? choiceSession.choices.map((choice) => choice.id)
                : [];
        },
        setObjective: (message) => {
            currentObjective = message || "";
            objectiveText.text = currentObjective;
        },
        show: (message) => {
            clearChoices();
            display(message, true);
        },
        showChoices,
        choose: (choice) => selectChoice(choice),
        clearChoices,
    };

    // descriptive aliases for callers that prefer ending-specific names
    api.showEndingChoices = api.showChoices;
    api.chooseChoice = api.choose;
    api.chooseEnding = api.choose;
    api.showObjective = (message) => {
        api.setObjective(message);
        api.show(message);
    };

    return api;
}
