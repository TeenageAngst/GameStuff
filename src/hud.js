export function createHud(k, gameState) {
    const HP_PIPS = 6;
    const POWER_MAX = 100;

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
        const health = gameState.get("player", "health", HP_PIPS);
        const lit = Math.round((health / HP_PIPS) * HP_PIPS);
        hpPips.forEach((pip, i) => pip.classList.toggle("lit", i >= HP_PIPS - lit));

        // Ammo: one bullet per round.
        const ammo = gameState.get("player", "ammo", 3);
        ammoPipsEl.innerHTML = "";
        for (let i = 0; i < ammo; i++) {
            const b = document.createElement("div");
            b.className = "hud-bullet";
            ammoPipsEl.appendChild(b);
        }

        // Equipped item.
        const equipped = gameState.get("player", "equipped", "Aperture");
        const slot = document.getElementById("hud-slot");
        const icon = document.getElementById("hud-slot-icon");
        const nameEl = document.getElementById("hud-item-name");
        if (equipped) {
            slot.classList.add("filled");
            icon.style.display = "block";
            nameEl.textContent = equipped;
        } else {
            slot.classList.remove("filled");
            icon.style.display = "none";
            nameEl.textContent = "—";
        }

        // Power: vertical fill height by fraction.
        const power = gameState.get("player", "power", POWER_MAX);
        document.getElementById("hud-power-fill").style.height =
            `${(power / POWER_MAX) * 100}%`;
    }

    gameState.subscribe(render);
    render();

    return { render };
}
