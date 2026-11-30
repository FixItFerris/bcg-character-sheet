/**
 * BCG Power item sub-types.
 * Registered as module-scoped Item sub-types via the "documentTypes" key in
 * module.json. This works without depending on any specific game system,
 * and lets these live in a compendium and be dragged onto the actor sheet
 * like any other Item.
 *
 *   bcg-character-sheet.genre-power  — Default / Alternate / archetype tags
 *   bcg-character-sheet.special-power — Special (own top-level type, no category)
 *   bcg-character-sheet.boss-power    — Boss Ability: Power or Capstone
 */

export const MOD = "bcg-character-sheet";
export const GENRE_POWER_TYPE = `${MOD}.genre-power`;
export const SPECIAL_POWER_TYPE = `${MOD}.special-power`;
export const BOSS_POWER_TYPE = `${MOD}.boss-power`;

// Default/Alternate plus the broader archetype tags that make up the
// "Genre Powers" pool. There's no generic "General" catch-all — every power
// should carry a specific archetype tag.
export const CATEGORY_CHOICES = {
  default: "Default",
  alternate: "Alternate",
  champion: "Champion",
  trickster: "Trickster",
  miscellaneous: "Miscellaneous",
  rush: "Rush",
  restoration: "Restoration",
  boost: "Boost",
  limit: "Limit",
  tactician: "Tactician"
};

// Boss Ability's own category: a Power (has a Setup/Reaction Type) or a
// Capstone (no Type needed).
export const BOSS_CATEGORY_CHOICES = {
  power: "Power",
  capstone: "Capstone"
};

export const POWER_TYPE_CHOICES = {
  "": "—",
  Setup: "Setup",
  Reaction: "Reaction"
};

// Anything except Default/Alternate belongs in the "Genre Powers" section.
// Derived from CATEGORY_CHOICES so it can never drift out of sync with
// whatever archetype tags exist — add a new one to CATEGORY_CHOICES above
// and it's automatically droppable here with no other change needed.
export const GENERAL_CATEGORIES = Object.keys(CATEGORY_CHOICES).filter(
  (c) => c !== "default" && c !== "alternate"
);

// Same colors used for badges/borders on the sheet — shared here so the
// item sheet header banners and the chat-card accent color stay in sync.
export const GENRE_CATEGORY_COLORS = {
  default: "#6cc0ff", alternate: "#ffb86c", champion: "#f2c14e", trickster: "#52b788",
  miscellaneous: "#adb5bd", rush: "#ff4d94", restoration: "#40c9a2", boost: "#7c83fd", limit: "#e07a5f",
  tactician: "#6b8e23"
};
export const SPECIAL_POWER_COLOR = "#c792ea";
export const BOSS_POWER_COLOR = "#ff6b6b";

export const MAIM_IMMUNITY_SCOPE_CHOICES = {
  weapons: "Weapons",
  upgrades: "Upgrades",
  both: "Weapons & Upgrades"
};

function sharedFields({ categoryChoices, categoryInitial } = {}) {
  const { StringField, HTMLField, BooleanField } = foundry.data.fields;
  const fields = {
    powerType: new StringField({
      required: false, blank: true, initial: "", label: "Type",
      choices: POWER_TYPE_CHOICES
    }),
    frequency: new StringField({ required: false, initial: "" }),
    effect: new HTMLField({ required: false, blank: true, initial: "" }),
    page: new StringField({ required: false, blank: true, initial: "" }),
    // Player-facing "flavor" name, set from the actor sheet only. Purely
    // display — the item's real name (used for import de-duplication, etc.)
    // is never touched.
    flavorName: new StringField({ required: false, blank: true, initial: "" }),
    // Some Powers/Abilities grant immunity to maiming for a scope of gear.
    // maimImmunityActive is the live, player-toggled "is this currently in
    // effect" switch shown on the actor sheet — maimImmunity/Scope are the
    // item's own static definition, set here.
    maimImmunity: new BooleanField({ required: false, initial: false }),
    maimImmunityScope: new StringField({ required: false, initial: "both", choices: MAIM_IMMUNITY_SCOPE_CHOICES }),
    maimImmunityActive: new BooleanField({ required: false, initial: false })
  };
  if (categoryChoices) {
    fields.category = new StringField({
      required: true, blank: false, initial: categoryInitial, choices: categoryChoices
    });
  }
  return fields;
}

export class BCGGenrePowerData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    const { StringField } = foundry.data.fields;
    return {
      ...sharedFields({ categoryChoices: CATEGORY_CHOICES, categoryInitial: "champion" }),
      // Optional shared identifier for a mutually-exclusive Default/Alternate
      // pair. The built-in six pairs are matched by name automatically (see
      // DEFAULT_ALTERNATE_PAIRS below) — this field is only needed if a GM
      // creates a *new* custom Default/Alternate pair and wants the same
      // one-or-the-other enforcement without relying on exact name matching.
      pairKey: new StringField({ required: false, blank: true, initial: "" })
    };
  }
}

/** Special: no category, no pairing. */
export class BCGSimplePowerData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return sharedFields();
  }
}

/** Boss Ability: Power (keeps the Type field) or Capstone (no Type). */
export class BCGBossPowerData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return sharedFields({ categoryChoices: BOSS_CATEGORY_CHOICES, categoryInitial: "power" });
  }
}

/**
 * The six built-in mutually-exclusive Default/Alternate pairs, matched by
 * name (case-insensitive) so they work immediately on the seeded items
 * without requiring a GM to manually tag pairKey on each one.
 */
export const DEFAULT_ALTERNATE_PAIRS = [
  ["Knowledge is Power", "Fight Smarter"],
  ["Not So Fast", "I Don't Think So"],
  ["Try Again", "It's Over!"],
  ["Live Another Day", "Parting Shot"],
  ["Mid-Scene Upgrade", "The Strong Adapt"],
  ["Synchro Attack", "This is For My Friend!"]
];

const PAIR_NAME_LOOKUP = new Map();
for (const [a, b] of DEFAULT_ALTERNATE_PAIRS) {
  PAIR_NAME_LOOKUP.set(a.toLowerCase(), b);
  PAIR_NAME_LOOKUP.set(b.toLowerCase(), a);
}

/** Returns the paired counterpart's name for a known Default/Alternate name, or null. */
export function getPairedPowerName(name) {
  return PAIR_NAME_LOOKUP.get(String(name ?? "").trim().toLowerCase()) ?? null;
}

/**
 * Checks whether `droppedItem` conflicts with anything already in
 * `existingLoadout` (an array of Item documents) — either via a shared
 * explicit pairKey, or via the built-in name-based pairing. Returns the
 * conflicting item, or null if there's no conflict.
 */
export function findLoadoutConflict(existingLoadout, droppedItem) {
  const dropKey = droppedItem.system.pairKey?.trim();
  if (dropKey) {
    const hit = existingLoadout.find((i) => i.system.pairKey?.trim() === dropKey);
    if (hit) return hit;
  }
  const pairedName = getPairedPowerName(droppedItem.name);
  if (pairedName) {
    const hit = existingLoadout.find((i) => i.name?.trim().toLowerCase() === pairedName.toLowerCase());
    if (hit) return hit;
  }
  return null;
}
