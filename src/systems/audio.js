// Small procedural WebAudio soundscape. No audio files are loaded, and no
// AudioContext is created until initAudio() is called from a user gesture.

let context = null;
let masterGain = null;
let ambience = null;
let requestedAmbience = null;
let userGestureObserved = false;
let resumePending = false;
let resumeFailed = false;

function markUserGesture(event) {
    if (event?.isTrusted === false) return;
    userGestureObserved = true;
}

// Observe real DOM gestures rather than trusting a synthetic activation flag.
// These listeners are passive and never cancel gameplay or menu input.
if (typeof window !== "undefined") {
    for (const type of ["pointerdown", "keydown", "click"]) {
        window.addEventListener(type, markUserGesture, { capture: true, passive: true });
    }
}

const AMBIENCE_PRESETS = {
    title: { frequencies: [110, 164.81], wave: "sine", gain: 0.035 },
    exploration: { frequencies: [98, 146.83], wave: "triangle", gain: 0.025 },
};

const CUE_PRESETS = {
    menu: { frequency: 440, endFrequency: 660, duration: 0.08, gain: 0.07, wave: "sine" },
    message: { frequency: 330, endFrequency: 392, duration: 0.12, gain: 0.055, wave: "sine" },
    choice: { frequency: 523.25, endFrequency: 783.99, duration: 0.16, gain: 0.065, wave: "triangle" },
    select: { frequency: 392, endFrequency: 523.25, duration: 0.1, gain: 0.06, wave: "triangle" },
};

function hasUserGesture() {
    return userGestureObserved;
}

function audioReady() {
    return Boolean(context && masterGain && context.state === "running" &&
        !resumePending && !resumeFailed);
}

function reconcileAmbience() {
    if (!audioReady()) return false;
    if (ambience && ambience.name !== requestedAmbience) stopAmbience();
    if (requestedAmbience && !ambience) return startAmbience(requestedAmbience);
    return true;
}

function settleResume(succeeded) {
    resumePending = false;
    try {
        resumeFailed = !succeeded || context?.state !== "running";
        if (!resumeFailed && !reconcileAmbience()) resumeFailed = true;
    } catch {
        resumeFailed = true;
    }
}

function resumeContext() {
    if (!hasUserGesture() || resumePending || !context || context.state === "closed") {
        return false;
    }
    resumePending = true;
    resumeFailed = false;
    try {
        const resumed = context.resume();
        if (resumed && typeof resumed.then === "function") {
            // Both handlers consume rejection; a failed resume never throws
            // into menu or gameplay input handlers.
            resumed.then(() => settleResume(true), () => settleResume(false));
        } else {
            settleResume(context.state === "running");
        }
    } catch {
        resumePending = false;
        resumeFailed = true;
    }
    // A resume is asynchronous. Do not claim success until a later call sees
    // a running context with no pending or failed resume.
    return false;
}

function fallbackAmbience(name) {
    let hash = 0;
    for (const character of name) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
    const base = 82 + (hash % 48);
    return {
        frequencies: [base, base * 1.5],
        wave: hash % 2 ? "sine" : "triangle",
        gain: 0.025,
    };
}

function stopAmbience() {
    if (!ambience || !context) return;
    const current = ambience;
    ambience = null;
    const now = context.currentTime;
    current.gain.gain.cancelScheduledValues(now);
    current.gain.gain.setValueAtTime(current.gain.gain.value, now);
    current.gain.gain.linearRampToValueAtTime(0, now + 0.12);
    for (const oscillator of current.oscillators) {
        try { oscillator.stop(now + 0.14); } catch { /* already stopped */ }
    }
}

function startAmbience(name) {
    if (!audioReady() || !name) return false;
    const preset = AMBIENCE_PRESETS[name] || fallbackAmbience(name);
    const now = context.currentTime;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(preset.gain, now + 0.6);
    gain.connect(masterGain);

    const oscillators = preset.frequencies.map((frequency, index) => {
        const oscillator = context.createOscillator();
        oscillator.type = preset.wave;
        oscillator.frequency.setValueAtTime(frequency, now);
        oscillator.detune?.setValueAtTime(index === 0 ? -4 : 4, now);
        oscillator.connect(gain);
        oscillator.start(now);
        return oscillator;
    });
    ambience = { name, gain, oscillators };
    return true;
}

/** Create/resume WebAudio only in response to a user gesture. */
export function initAudio() {
    const AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AudioContextClass) return false;

    try {
        if (!context) {
            if (!hasUserGesture()) return false;
            context = new AudioContextClass();
            masterGain = context.createGain();
            masterGain.gain.value = 0.18;
            masterGain.connect(context.destination);
            resumePending = false;
            resumeFailed = false;
        }
        if (context.state === "closed") return false;
        if (context.state !== "running" || resumePending || resumeFailed) {
            if (!hasUserGesture() || resumePending) return false;
            resumeContext();
            return false;
        }
        if (!masterGain) return false;
        if (!reconcileAmbience()) return false;
        return true;
    } catch {
        return false;
    }
}

/** Play a short oscillator/gain-envelope cue; safe before audio initialization. */
export function playCue(name) {
    if (!audioReady()) return false;
    try {
        const preset = CUE_PRESETS[name] || CUE_PRESETS.message;
        const now = context.currentTime;
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = preset.wave;
        oscillator.frequency.setValueAtTime(preset.frequency, now);
        oscillator.frequency.exponentialRampToValueAtTime(preset.endFrequency, now + preset.duration);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(preset.gain, now + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + preset.duration);
        oscillator.connect(gain);
        gain.connect(masterGain);
        oscillator.start(now);
        oscillator.stop(now + preset.duration + 0.03);
        oscillator.onended = () => {
            oscillator.disconnect();
            gain.disconnect();
        };
        return true;
    } catch {
        return false;
    }
}

/** Select a looping ambience; requests made before initAudio() are remembered. */
export function setAmbience(name) {
    const next = typeof name === "string" && name.trim() ? name.trim() : null;
    requestedAmbience = next;
    if (!audioReady()) return false;
    try {
        if (ambience?.name === next) return true;
        stopAmbience();
        if (next && !startAmbience(next)) return false;
        return true;
    } catch {
        return false;
    }
}
