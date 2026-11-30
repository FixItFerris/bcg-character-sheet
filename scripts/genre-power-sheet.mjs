import {
  MOD, CATEGORY_CHOICES, BOSS_CATEGORY_CHOICES, POWER_TYPE_CHOICES,
  GENRE_CATEGORY_COLORS, SPECIAL_POWER_COLOR, BOSS_POWER_COLOR, MAIM_IMMUNITY_SCOPE_CHOICES
} from "./genre-power-data.mjs";

const { HandlebarsApplicationMixin } = foundry.applications.api;

function choiceList(choices, current) {
  return Object.entries(choices).map(([key, label]) => ({ key, label, selected: key === current }));
}

const SHEET_DEFAULT_OPTIONS = {
  classes: ["bcg-sheet", "bcg-item-sheet"],
  position: { width: 620, height: "auto" },
  window: { resizable: true },
  form: { submitOnChange: true, closeOnSubmit: false }
};

/**
 * Our own item sheet base, built directly on the generic DocumentSheetV2
 * rather than ItemSheetV2. Foundry v13's ItemSheetV2 carries a built-in
 * layout convention that constrains .window-content to roughly half its
 * frame width (confirmed via direct measurement — frame 620px, content
 * only ~283px) — a constraint that survives even script-applied inline
 * !important styles, which points to it being re-applied on a later
 * render pass we can't cleanly intercept. Dropping to the more generic
 * DocumentSheetV2 (still a fully-supported, registrable document sheet
 * base) avoids that convention entirely, since it carries no such
 * assumption about a second pane. We add a small "item" alias so the
 * rest of this module's code (written against ItemSheetV2's "this.item"
 * convenience) doesn't need to change.
 */
export class BCGItemSheetBase extends HandlebarsApplicationMixin(foundry.applications.api.DocumentSheetV2) {
  static DEFAULT_OPTIONS = SHEET_DEFAULT_OPTIONS;

  get item() {
    return this.document;
  }

  get title() {
    return this.item?.name ?? this.options.window?.title ?? "Item";
  }

  /**
   * Permission levels, same as the actor sheet: below Observer sees only the
   * name and image (item-limited.hbs); Observer sees everything but can't
   * change anything; Owner edits.
   */
  get #limitedOnly() {
    return !this.item.testUserPermission(game.user, "OBSERVER");
  }

  _configureRenderParts(options) {
    const parts = super._configureRenderParts(options);
    if (this.#limitedOnly && parts.form) {
      parts.form = { ...parts.form, template: `modules/${MOD}/templates/item-limited.hbs` };
    }
    return parts;
  }

  async _prepareContext(options) {
    const ctx = await super._prepareContext(options);
    // Explicitly set rather than assuming the base class provides it — the
    // <prose-mirror> element needs an accurate editable flag, and a
    // blank/undefined value here would silently lock editing.
    return Object.assign(ctx, { editable: this.isEditable });
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    const root = this.element;
    if (!root) return;
    const limited = this.#limitedOnly;
    const readOnly = !limited && !this.isEditable;
    root.classList.toggle("bcg-limited", limited);
    root.classList.toggle("bcg-readonly", readOnly);
    if (readOnly) root.querySelectorAll("input, select, textarea").forEach((el) => { el.disabled = true; });
  }
}

/**
 * Sheet for a Genre Power item: Name, Category, Pair Key, Type, Frequency,
 * Effect. Uses the framework's default form submission (field names map
 * straight onto the document/system schema), so no custom handler needed.
 */
export class BCGGenrePowerSheet extends BCGItemSheetBase {
  static PARTS = {
    form: { template: `modules/${MOD}/templates/item-genre-power.hbs` }
  };

  get title() {
    return this.item?.name ?? "Genre Power";
  }

  async _prepareContext(options) {
    const ctx = await super._prepareContext(options);
    return Object.assign(ctx, {
      item: this.item,
      categoryChoices: choiceList(CATEGORY_CHOICES, this.item.system.category),
      powerTypeChoices: choiceList(POWER_TYPE_CHOICES, this.item.system.powerType),
      headerLabel: "Genre Power",
      headerColor: GENRE_CATEGORY_COLORS[this.item.system.category] ?? "var(--bcg-acc)",
      maimScopeChoices: choiceList(MAIM_IMMUNITY_SCOPE_CHOICES, this.item.system.maimImmunityScope)
    });
  }
}

/** Special Power: Name, Type, Frequency, Effect — no Category. */
export class BCGSpecialPowerSheet extends BCGItemSheetBase {
  static PARTS = {
    form: { template: `modules/${MOD}/templates/item-simple-power.hbs` }
  };

  get title() {
    return this.item?.name ?? "Special Power";
  }

  async _prepareContext(options) {
    const ctx = await super._prepareContext(options);
    return Object.assign(ctx, {
      item: this.item,
      powerTypeChoices: choiceList(POWER_TYPE_CHOICES, this.item.system.powerType),
      headerLabel: "Special Power",
      headerColor: SPECIAL_POWER_COLOR,
      maimScopeChoices: choiceList(MAIM_IMMUNITY_SCOPE_CHOICES, this.item.system.maimImmunityScope)
    });
  }
}

/**
 * Boss Ability: Name, Category (Power/Capstone), Frequency, Effect — the
 * Type dropdown only shows when Category is "power"; Capstones don't need it.
 */
export class BCGBossPowerSheet extends BCGItemSheetBase {
  static PARTS = {
    form: { template: `modules/${MOD}/templates/item-boss-power.hbs` }
  };

  get title() {
    return this.item?.name ?? "Boss Ability";
  }

  async _prepareContext(options) {
    const ctx = await super._prepareContext(options);
    return Object.assign(ctx, {
      item: this.item,
      categoryChoices: choiceList(BOSS_CATEGORY_CHOICES, this.item.system.category),
      powerTypeChoices: choiceList(POWER_TYPE_CHOICES, this.item.system.powerType),
      showType: this.item.system.category === "power",
      headerLabel: "Boss Ability",
      headerColor: BOSS_POWER_COLOR,
      maimScopeChoices: choiceList(MAIM_IMMUNITY_SCOPE_CHOICES, this.item.system.maimImmunityScope)
    });
  }
}
