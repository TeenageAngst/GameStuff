// Central text registry.
//
// Keys follow the naming convention: <room>.<type>.<name>
// e.g. "main.narrative.air" → narrative text for the air object in the main room.
//
// To add a new text:
//   1. Choose a key following the convention
//   2. Add it to this registry
//   3. Reference the key in the object factory call (src/objects.js)

export const TEXTS = {
    "main.narrative.air": "The air feels heavy here...",
    "main.tutorial": "Arrows move. E interacts. Space releases a flare. Shift shadow-steps. Recover the memory seals through the south and east doors.",
    "door.locked": "This door is locked. Complete the current memory objective first.",
    "main.door.south": "A dark room. Two lamps wait in the gloom — one green, one red.",
    "main.door.east": "A long, narrow hallway stretches before you, lit by a sequence of colorful lamps.",
    "empty.door.north": "Back where you started.",
    "hallway1.door.west": "Back to the main room.",
    "main.door.north": "A mirror room waits ahead.",
    "mirror.door.south": "Back to the front room.",
    "mirror.door.north": "A dark stair waits ahead.",
    "stair.door.south": "Back to the mirror room.",
    "stair.door.north": "The Heart Lamp waits ahead.",
    "heart.door.south": "Back up the dark stair.",
    "heart.lamp.locked": "The Heart Lamp is silent. Align the three receptors and drive off the final wisp.",
    "heart.lamp.choice": "Choose: 1) Wake the house with light, or 2) Let it continue dreaming.",
    "heart.lamp.choose": "Choose: 1) Wake the house with light, or 2) Let it continue dreaming.",
    "heart.wispExposed": "The three beams align. A final wisp emerges from the Heart Lamp.",
    "heart.wispDrivenOff": "The final wisp dissolves. The Heart Lamp is ready.",
    "heart.ending.wake": "You wake the house with light. Morning returns to every room.",
    "heart.ending.dream": "You leave the house dreaming in shadow. Its lanterns glow on.",
    "heart.lamp.wake": "You wake the house with light. Morning returns to every room.",
    "heart.lamp.dream": "You leave the house dreaming in shadow. Its lanterns glow on.",
    "mirror.narrative.longing": "A mirror remembers a home that no longer waits for you.",
    "objective.start": "Recover the memory seals through the south and east doors.",
    "objective.empty": "Turn on the red lamp and rotate the director.",
    "objective.emptyReady": "Collect the memory seal.",
    "objective.hallway1": "Reach the west door.",
    "objective.hallway1Ready": "Collect the memory seal.",
    "objective.remaining": "Recover the remaining memory seal.",
    "objective.complete": "Return to the main room.",
    "objective.mirrorPrism": "Find the Prism in the mirror room.",
    "objective.mirrorSplit": "Deploy the Prism and align both mirror receptors.",
    "objective.mirrorSeal": "Collect the third memory seal in the mirror room.",
    "objective.mirrorDone": "Take the north door to the dark stair.",
    "objective.stair": "Cross the alternating light and dark routes to the north door.",
    "objective.stairDone": "Enter the Heart Lamp through the north door.",
    "objective.heartPrism": "Equip and deploy the Prism to split the Heart beam.",
    "objective.heart": "Align the three Heart receptors with the split beam.",
    "objective.heartWisp": "Drive off the final wisp with flares.",
    "objective.heartChoice": "Choose wake or dream at the Heart Lamp.",
    "objective.endingComplete": "The ending is chosen. The house remembers.",
};
