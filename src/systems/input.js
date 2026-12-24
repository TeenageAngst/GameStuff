// Central input gate for DOM menus. Gameplay fixtures may still use
// player.frozen independently; only an open menu blocks keyboard actions.
let inputBlocked = false;

export function setInputBlocked(blocked) {
    inputBlocked = Boolean(blocked);
}

export function isInputBlocked() {
    return inputBlocked;
}
