/**
 * BCG Mech Upgrade / Mech Weapon — Item sub-types.
 * Same architecture as genre-power-data.mjs: module-scoped Item sub-types
 * registered via "documentTypes" in module.json, living in the shared
 * compendium and dragged onto the actor sheet's Upgrades/Weapons tabs.
 */
import { MOD, MAIM_IMMUNITY_SCOPE_CHOICES } from "./genre-power-data.mjs";

export const MECH_UPGRADE_TYPE = `${MOD}.mech-upgrade`;
export const MECH_WEAPON_TYPE = `${MOD}.mech-weapon`;

export const UPGRADE_CATEGORY_CHOICES = {
  feature: "Feature",
  internal: "Internal",
  external: "External",
  separate: "Separate"
};

// The second dropdown's options depend on which top-level category is
// selected. Keys are stable ids (used for storage/matching); values are the
// display labels.
export const UPGRADE_SUBCATEGORY_CHOICES_BY_CATEGORY = {
  feature: { feature: "Feature", "design-flaw": "Design Flaw" },
  internal: { general: "General", "alternate-forms": "Alternate Forms", combination: "Combination" },
  external: { "active-defense": "Active Defense", restoration: "Restoration", mobility: "Mobility" },
  separate: { support: "Support", "extra-areas": "Extra Areas" }
};

// Flattened for schema validation — every subcategory id valid across any category.
export const ALL_UPGRADE_SUBCATEGORY_CHOICES = Object.assign(
  {}, ...Object.values(UPGRADE_SUBCATEGORY_CHOICES_BY_CATEGORY)
);

// Body area a piece of gear occupies. Shared by External Upgrades and every
// Mech Weapon — this is what the Combat tab's maiming/area grid reads.
export const AREA_CHOICES = {
  none: "—", head: "Head", torso: "Torso", arms: "Arms", legs: "Legs"
};

export class BCGMechUpgradeData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    const { StringField, NumberField, BooleanField, HTMLField } = foundry.data.fields;
    return {
      page: new StringField({ required: false, blank: true, initial: "" }),
      category: new StringField({
        required: true, blank: false, initial: "feature", choices: UPGRADE_CATEGORY_CHOICES
      }),
      subcategory: new StringField({
        required: false, blank: true, initial: "",
        choices: { "": "—", ...ALL_UPGRADE_SUBCATEGORY_CHOICES }
      }),
      // Only meaningful for External Upgrades, which occupy a body area like
      // weapons do (relevant to maiming). Left "none" for other categories.
      // Set from the actor sheet's inline dropdown, not this item's own sheet.
      area: new StringField({ required: true, blank: false, initial: "none", choices: AREA_CHOICES }),
      mp: new NumberField({ required: true, initial: 0, integer: true, min: 0 }),
      // While checked, this upgrade's MP cost (and any Design Flaw refund,
      // see below) counts as 0 — for upgrades granted temporarily by a
      // Genre Power rather than permanently built in. The underlying mp
      // value is preserved, not overwritten.
      grantedByPower: new BooleanField({ required: false, initial: false }),
      // Per-item exemption from the maimed-strikethrough display — set
      // from the actor sheet only (not the item's own compendium sheet),
      // since whether a specific equipped copy can be maimed depends on
      // how it was acquired, not the item's definition.
      cannotBeMaimed: new BooleanField({ required: false, initial: false }),
      // Many Internal upgrades, all Active Defenses, and some other External
      // upgrades spend Energy for their effect: Cost 1 for the base effect,
      // Cost 2 for the full/upgraded effect. Both optional/blank otherwise.
      effectCost1: new NumberField({ required: false, nullable: true, initial: null, integer: true, min: 0 }),
      effectCost2: new NumberField({ required: false, nullable: true, initial: null, integer: true, min: 0 }),
      // Multiplies the Systems bonus that the Long Range weapon keyword
      // grants, for every weapon on the mech this upgrade is equipped to
      // (e.g. 2 for Sniper Model). 1 = no effect; this is what almost every
      // upgrade should leave it at.
      rangeMultiplier: new NumberField({ required: true, initial: 1, min: 0 }),
      // Some Upgrades grant immunity to maiming for a scope of gear.
      // maimImmunityActive is the live, player-toggled "is this currently
      // in effect" switch shown on the actor sheet.
      maimImmunity: new BooleanField({ required: false, initial: false }),
      maimImmunityScope: new StringField({ required: false, initial: "both", choices: MAIM_IMMUNITY_SCOPE_CHOICES }),
      maimImmunityActive: new BooleanField({ required: false, initial: false }),
      // Player-facing "flavor" name, set from the actor sheet only (display only).
      flavorName: new StringField({ required: false, blank: true, initial: "" }),
      effect: new HTMLField({ required: false, blank: true, initial: "" })
    };
  }
}

// A weapon's fundamental Category — mutually exclusive, drives the base
// range calculation. "Default" has no defined formula (use Range Override).
// Which of the two built-in Default weapons a Default-category weapon is.
// Lets the default-import script recognise a weapon even after a player has
// renamed it, so re-running the import never adds a duplicate.
export const DEFAULT_WEAPON_KIND_CHOICES = {
  "": "—",
  cqc: "CQC",
  vulcans: "Vulcans"
};

export const WEAPON_CATEGORY_CHOICES = {
  default: "Default",
  melee: "Melee",
  "melee-beam": "Melee-Beam",
  shooting: "Shooting",
  "shooting-beam": "Shooting-Beam"
};

// Same colors used for badges/borders on the sheet — shared here so the
// item sheet header banner and the chat-card/Combat-tab accent colors
// stay in sync.
export const WEAPON_CATEGORY_COLORS = {
  shooting: "#334155", melee: "#9EA39F", "shooting-beam": "#b517ef", "melee-beam": "#f539d8"
};

/**
 * Computes a weapon's max range display string.
 *   category      — drives the base range (Melee=1, Shooting=5, Default=none)
 *   systemsTotal  — the wielding actor's total Systems stat
 *   opts.hasLongRange     — Long Range keyword adds Systems to the base
 *   opts.longRangeBase    — overrides the base Long Range adds Systems to
 *                           (default: the category's own base — 1 for Melee,
 *                           5 for Shooting — giving the standard "1 + Systems"
 *                           for melee; set to e.g. 3 for an outlier weapon
 *                           whose Long Range is "3 + Systems" instead)
 *   opts.systemsMultiplier — multiplies that Systems bonus (Sniper Model = 2)
 *   opts.boosted          — whether the player has this weapon marked Boosted
 *   opts.boostRangeBonus  — flat amount added to Max Range when Boosted (e.g. Powered Rifle: 5)
 *   opts.boostRangeFixed  — Max Range becomes exactly this when Boosted, overriding
 *                           everything else (e.g. Extending Blade: 10)
 *   opts.minRange         — the weapon's Minimum Range (default 0 per the rules;
 *                           override for weapons like Powered Rifle, which is 5)
 *   opts.maxRange         — Default category only (no formula): the weapon's Max Range
 * "Default" category has no formula — returns null so the caller falls back
 * to Range Override.
 */
export function calcWeaponRange(category, systemsTotal, opts = {}) {
  const {
    hasLongRange = false, longRangeBase = null, systemsMultiplier = 1,
    boosted = false, boostRangeBonus = null, boostRangeFixed = null, minRange = 0, maxRange = null
  } = opts;
  const sys = Number(systemsTotal) || 0;
  let base;
  if (category === "melee" || category === "melee-beam") base = 1;
  else if (category === "shooting" || category === "shooting-beam") base = 5;
  else if (category === "default" && maxRange !== null && maxRange !== undefined && maxRange !== "") {
    // Default weapons have no formula — but if a Max Range has been filled
    // in, show "min–max" like every other category does.
    return `${Number(minRange) || 0}–${Number(maxRange)}`;
  }
  else return null;

  const lrBase = (longRangeBase !== null && longRangeBase !== undefined && longRangeBase !== "") ? Number(longRangeBase) : base;
  let max = hasLongRange ? lrBase + (sys * (Number(systemsMultiplier) || 1)) : base;

  if (boosted) {
    if (boostRangeFixed !== null && boostRangeFixed !== undefined && boostRangeFixed !== "") {
      max = Number(boostRangeFixed);
    } else if (boostRangeBonus) {
      max += Number(boostRangeBonus);
    }
  }
  return `${Number(minRange) || 0}–${max}`;
}

export function isBeamCategory(category) {
  return category === "melee-beam" || category === "shooting-beam";
}

/**
 * A weapon's effective keyword set: its base keywords, plus any keywords
 * granted only while Boosted (boostKeywords), when it's actually Boosted.
 */
export function effectiveWeaponKeywords(item) {
  const base = [...(item.system.keywords ?? [])];
  const extra = item.system.boosted ? [...(item.system.boostKeywords ?? [])] : [];
  return [...new Set([...base, ...extra])];
}

/**
 * Builds display labels for a list of keyword ids, appending the Blast/
 * Burst size in parentheses (e.g. "Blast (2)") when that keyword is
 * present and a size is set. Single source of truth for this so every
 * place that shows a weapon's keywords (sheet, roll, chat) stays in sync.
 */
export function weaponTraitLabels(item, keywordKeys) {
  return keywordKeys.map((k) => {
    let label = WEAPON_KEYWORD_CHOICES[k] ?? k;
    if ((k === "blast" || k === "burst") && item.system.blastBurstSize) {
      label += ` (${item.system.blastBurstSize})`;
    }
    return label;
  }).filter(Boolean);
}

// Full confirmed keyword list (Battle Century G Remastered). Melee/Shooting/
// Beam aren't here since they're captured by the Category dropdown above —
// these are the stacking, checkbox-style traits. Mechanical effects (what
// Unreliable/Overheating/Technique/Crippling actually do to a roll) are
// intentionally not automated yet — added only when asked for.
export const WEAPON_KEYWORD_CHOICES = {
  blast: "Blast",
  burst: "Burst",
  crippling: "Crippling",
  line: "Line",
  "long-range": "Long Range",
  technique: "Technique",
  "one-shot": "One Shot",
  slow: "Slow",
  overheating: "Overheating",
  unreliable: "Unreliable",
  remote: "Remote",
  // Keep last. A weapon that's normally used as a regular weapon but CAN be
  // used as a One Shot for a special effect. Gets the Expended box like One
  // Shot does; the roller's "Expend Special Effect" box decides when it
  // counts as spent (and when "One Shot" shows in the chat keywords).
  "one-shot-special": "One Shot - Special Feature"
};

export class BCGMechWeaponData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    const { StringField, NumberField, BooleanField, SetField, HTMLField } = foundry.data.fields;
    return {
      page: new StringField({ required: false, blank: true, initial: "" }),
      mp: new NumberField({ required: true, initial: 0, integer: true, min: 0 }),
      // While checked, this weapon's MP cost counts as 0 toward the budget —
      // for weapons granted by a Genre Power rather than bought outright.
      // The underlying mp value above is preserved, not overwritten.
      grantedByPower: new BooleanField({ required: false, initial: false }),
      // Per-item exemption from the maimed-strikethrough display — set
      // from the actor sheet only (not this item's own compendium sheet),
      // since whether a specific equipped copy can be maimed depends on
      // how it was acquired, not the weapon's definition. Auto-checked
      // for Category "Default" weapons when first dropped onto a sheet.
      cannotBeMaimed: new BooleanField({ required: false, initial: false }),
      category: new StringField({
        required: true, blank: false, initial: "default", choices: WEAPON_CATEGORY_CHOICES
      }),
      // Escape hatch for weapons whose range doesn't follow the standard
      // formula, and the only option for Category "Default" weapons, which
      // have no defined formula.
      rangeOverride: new StringField({ required: false, blank: true, initial: "" }),
      // Minimum Range is 0 for every category per the rules, but some
      // weapons (e.g. Powered Rifle: 5) override that.
      minRange: new NumberField({ required: true, initial: 0, integer: true, min: 0 }),
      // Max Range for Category "Default" weapons, which have no range
      // formula. Blank falls back to Range Override as before.
      maxRange: new NumberField({ required: false, nullable: true, initial: null, integer: true, min: 0 }),
      // Only meaningful for Category "Default": which built-in default weapon
      // this is. Used by the default-import script for de-duplication.
      defaultKind: new StringField({ required: false, blank: true, initial: "", choices: DEFAULT_WEAPON_KIND_CHOICES }),
      keywords: new SetField(new StringField({ choices: WEAPON_KEYWORD_CHOICES }), { required: false, initial: [] }),
      // The Long Range keyword normally adds Systems on top of the
      // category's own base (Melee: 1, Shooting: 5) — i.e. "1 + Systems"
      // for a standard Long Range melee weapon. A rare outlier can use a
      // different base instead (e.g. "3 + Systems"); leave blank to use
      // the category's normal base.
      longRangeBase: new NumberField({ required: false, nullable: true, initial: null, integer: true, min: 0 }),
      // Set from the actor sheet's inline dropdown, not this item's own sheet.
      area: new StringField({ required: true, blank: false, initial: "none", choices: AREA_CHOICES }),
      // Only meaningful for Melee-Beam/Shooting-Beam weapons — tracked live
      // on the Combat tab, not this item's own sheet.
      boosted: new BooleanField({ required: false, initial: false }),
      // Per-weapon exceptions to the normal range formula, only relevant
      // when Boosted is checked (e.g. Powered Rifle: +5 bonus; Extending
      // Blade: fixed 10). Leave both blank for weapons with no such effect.
      boostRangeBonus: new NumberField({ required: false, nullable: true, initial: null }),
      boostRangeFixed: new NumberField({ required: false, nullable: true, initial: null }),
      // Energy cost to Boost this weapon (the "X" in "Boost X" from the
      // Beam keyword), and any extra keywords the weapon gains only while
      // Boosted — both only relevant for Melee-Beam/Shooting-Beam.
      boostCost: new NumberField({ required: false, nullable: true, initial: null, min: 0 }),
      boostKeywords: new SetField(new StringField({ choices: WEAPON_KEYWORD_CHOICES }), { required: false, initial: [] }),
      // The "X" in "Blast (X)" or "Burst (X)" — only relevant when the
      // Blast or Burst keyword is present (base or boost-granted).
      blastBurstSize: new NumberField({ required: false, nullable: true, initial: null, integer: true, min: 0 }),
      // Only meaningful for weapons with the One Shot keyword — tracked live
      // on the Weapons tab, not this item's own sheet.
      expended: new BooleanField({ required: false, initial: false }),
      // Player-facing "flavor" name, set from the actor sheet only (display only).
      flavorName: new StringField({ required: false, blank: true, initial: "" }),
      effect: new HTMLField({ required: false, blank: true, initial: "" })
    };
  }
}
