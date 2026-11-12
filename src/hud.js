export function createHud(k) {
    // Mock state — no game system reads or writes this yet. The panel
    // exists so the look and feel can be iterated on (UI/UX work) before
    // health / ammo / equipment / magic are real game systems.
    const HP_PIPS = 10;

    const state = {
        health: { current: 7, max: 10 },
        ammo: 12,
        item: null, // an item name (string), or null when nothing equipped
        power: { current: 60, max: 100 },
    };

    const panel = document.createElement("div");
    panel.id = "hud";
    panel.innerHTML = `
        <div class="hud-block">
            <div class="hud-label">HEALTH</div>
            <div class="hud-pips" id="hud-health-pips"></div>
        </div>
        <div class="hud-block">
            <div class="hud-label">AMMO</div>
            <div class="hud-ammo-pips" id="hud-ammo-pips"></div>
        </div>
        <div class="hud-block">
            <div class="hud-label">EQUIPPED</div>
            <div class="hud-slot" id="hud-slot"><div class="hud-slot-icon" id="hud-slot-icon"></div></div>
            <div class="hud-item-name" id="hud-item-name"></div>
        </div>
        <div class="hud-block">
            <div class="hud-label">POWER</div>
            <div class="hud-power-track"><div class="hud-power-fill" id="hud-power-fill"></div></div>
        </div>
    `;

    // Place the panel immediately to the left of the game canvas. The
    // canvas is a flex child of <body>, so inserting before it puts the
    // panel flush against its left edge.
    const canvas = k.canvas;
    canvas.parentElement.insertBefore(panel, canvas);
    panel.style.height = k.height() + "px";

    // Build the fixed set of health pips once; render() lights them up.
    const hpPipsEl = document.getElementById("hud-health-pips");
    const hpPips = [];
    for (let i = 0; i < HP_PIPS; i++) {
        const pip = document.createElement("div");
        pip.className = "hud-pip";
        hpPipsEl.appendChild(pip);
        hpPips.push(pip);
    }

    const ammoPipsEl = document.getElementById("hud-ammo-pips");

    function render() {
        // Health: light pips bottom-up by fraction. DOM order is
        // top-to-bottom, so the lit pips are the last `lit` in the column.
        const h = state.health;
        const lit = Math.round((h.current / h.max) * HP_PIPS);
        hpPips.forEach((pip, i) => pip.classList.toggle("lit", i >= HP_PIPS - lit));

        // Ammo: one bullet per round.
        ammoPipsEl.innerHTML = "";
        for (let i = 0; i < state.ammo; i++) {
            const b = document.createElement("div");
            b.className = "hud-bullet";
            ammoPipsEl.appendChild(b);
        }

        // Equipped item.
        const slot = document.getElementById("hud-slot");
        const icon = document.getElementById("hud-slot-icon");
        const nameEl = document.getElementById("hud-item-name");
        if (state.item) {
            slot.classList.add("filled");
            icon.style.display = "block";
            nameEl.textContent = state.item;
        } else {
            slot.classList.remove("filled");
            icon.style.display = "none";
            nameEl.textContent = "—";
        }

        // Power: vertical fill height by fraction.
        const p = state.power;
        document.getElementById("hud-power-fill").style.height =
            `${(p.current / p.max) * 100}%`;
    }

    render();

    return {
        state,
        setHealth: (current, max) => {
            state.health.current = current;
            if (max !== undefined) state.health.max = max;
            render();
        },
        setAmmo: (n) => {
            state.ammo = n;
            render();
        },
        setItem: (name) => {
            state.item = name || null;
            render();
        },
        setPower: (current, max) => {
            state.power.current = current;
            if (max !== undefined) state.power.max = max;
            render();
        },
    };
}
