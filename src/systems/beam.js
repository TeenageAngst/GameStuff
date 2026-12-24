// Beam geometry is kept in radians so it can be shared by the director,
// lighting renderer, and puzzle targets.
export function splitBeamAngles(angle) {
    const offset = Math.PI / 9; // 20 degrees
    return [angle - offset, angle + offset];
}
