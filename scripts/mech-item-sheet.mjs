import { MOD, MAIM_IMMUNITY_SCOPE_CHOICES } from "./genre-power-data.mjs";
import { BCGItemSheetBase } from "./genre-power-sheet.mjs";
import {
  UPGRADE_CATEGORY_CHOICES, UPGRADE_SUBCATEGORY_CHOICES_BY_CATEGORY,
  WEAPON_CATEGORY_CHOICES, WEAPON_CATEGORY_COLORS, WEAPON_KEYWORD_CHOICES, DEFAULT_WEAPON_KIND_CHOICES, isBeamCategory
} from "./mech-item-data.mjs";

function choiceList(choices, current) {
  return Object.entries(choices).map(([key, label]) => ({ key, label, selected: key === current }));
}

// Mech Upgrade categories have no color-coding on the sheet yet (unlike
// Genre Powers or Weapons), so its header banner uses a fixed accent color.
const MECH_UPGRADE_HEADER_COLOR = "#40c9a2";

/**
 * Mech Upgrade: Name, Category, Subcategory (options depend on Category),
 * MP Cost, Range Multiplier (advanced — Sniper Model etc.), Effect. Area
 * is set from the actor sheet directly, not here.
 */
export class BCGMechUpgradeSheet extends BCGItemSheetBase {
  static PARTS = {
    form: { template: `modules/${MOD}/templates/item-mech-upgrade.hbs` }
  };

  get title() {
    return this.item?.name ?? "Mech Upgrade";
  }

  async _prepareContext(options) {
    const ctx = await super._prepareContext(options);
    const category = this.item.system.category;
    const subChoices = UPGRADE_SUBCATEGORY_CHOICES_BY_CATEGORY[category] ?? {};
    return Object.assign(ctx, {
      item: this.item,
      categoryChoices: choiceList(UPGRADE_CATEGORY_CHOICES, category),
      subcategoryChoices: choiceList(subChoices, this.item.system.subcategory),
      headerLabel: "Mech Upgrade",
      headerColor: MECH_UPGRADE_HEADER_COLOR,
      maimScopeChoices: choiceList(MAIM_IMMUNITY_SCOPE_CHOICES, this.item.system.maimImmunityScope)
    });
  }
}

/**
 * Mech Weapon: Name, MP Cost, Category (auto-calculates max range), Range
 * Override, Keywords (checkboxes), Effect. For Melee-Beam/Shooting-Beam,
 * also Boost Range Bonus / Boost Range Fixed (advanced, per-weapon
 * exceptions like Powered Rifle or Extending Blade). Area and the live
 * Boosted toggle are set from the actor sheet directly, not here.
 */
export class BCGMechWeaponSheet extends BCGItemSheetBase {
  static PARTS = {
    form: { template: `modules/${MOD}/templates/item-mech-weapon.hbs` }
  };

  get title() {
    return this.item?.name ?? "Mech Weapon";
  }

  async _prepareContext(options) {
    const ctx = await super._prepareContext(options);
    const selected = new Set(this.item.system.keywords ?? []);
    const keywordChoices = Object.entries(WEAPON_KEYWORD_CHOICES).map(([key, label]) => ({
      key, label, checked: selected.has(key)
    }));
    const boostSelected = new Set(this.item.system.boostKeywords ?? []);
    const boostKeywordChoices = Object.entries(WEAPON_KEYWORD_CHOICES).map(([key, label]) => ({
      key, label, checked: boostSelected.has(key)
    }));
    const showBlastBurstSize = selected.has("blast") || selected.has("burst")
      || boostSelected.has("blast") || boostSelected.has("burst");
    const showLongRangeBase = selected.has("long-range") || boostSelected.has("long-range");
    return Object.assign(ctx, {
      item: this.item,
      categoryChoices: choiceList(WEAPON_CATEGORY_CHOICES, this.item.system.category),
      keywordChoices, boostKeywordChoices, showBlastBurstSize, showLongRangeBase,
      isBeam: isBeamCategory(this.item.system.category),
      isDefaultCategory: this.item.system.category === "default",
      defaultKindChoices: choiceList(DEFAULT_WEAPON_KIND_CHOICES, this.item.system.defaultKind ?? ""),
      headerLabel: "Mech Weapon",
      headerColor: WEAPON_CATEGORY_COLORS[this.item.system.category] ?? "var(--bcg-acc)"
    });
  }
}
