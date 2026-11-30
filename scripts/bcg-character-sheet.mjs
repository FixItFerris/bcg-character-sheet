/**
 * BCG Character Sheet  (Foundry v14, ApplicationV2, DialogV2)
 */
import { MOD, GENRE_POWER_TYPE, SPECIAL_POWER_TYPE, BOSS_POWER_TYPE, BCGGenrePowerData, BCGSimplePowerData, BCGBossPowerData, GENERAL_CATEGORIES, CATEGORY_CHOICES, BOSS_CATEGORY_CHOICES, findLoadoutConflict, GENRE_CATEGORY_COLORS, SPECIAL_POWER_COLOR, BOSS_POWER_COLOR, MAIM_IMMUNITY_SCOPE_CHOICES } from "./genre-power-data.mjs";
import { BCGGenrePowerSheet, BCGSpecialPowerSheet, BCGBossPowerSheet } from "./genre-power-sheet.mjs";
import { MECH_UPGRADE_TYPE, MECH_WEAPON_TYPE, BCGMechUpgradeData, BCGMechWeaponData, ALL_UPGRADE_SUBCATEGORY_CHOICES, AREA_CHOICES, WEAPON_CATEGORY_CHOICES, WEAPON_CATEGORY_COLORS, calcWeaponRange, isBeamCategory, effectiveWeaponKeywords, weaponTraitLabels } from "./mech-item-data.mjs";
import { BCGMechUpgradeSheet, BCGMechWeaponSheet } from "./mech-item-sheet.mjs";
import { registerChangelogHooks, buildChangelogRows, clearChangelog, withChangelogSuppressed } from "./changelog.mjs";
import { registerDefaultImportHooks, runDefaultImport, prepareItemDataForActor, openModuleCompendium } from "./default-import.mjs";
import { registerTurnStartHooks } from "./turn-start.mjs";
import { nameFields, bySort } from "./item-utils.mjs";
import { ReorderController } from "./reorder-controller.mjs";
import { applyDamage, healLayers } from "./damage.mjs";
import { readLastChatRoll } from "./last-chat-roll.mjs";

const FLAG = "data";

const AREAS = { none: "—", head: "Head", torso: "Torso", arms: "Arms", legs: "Legs" };
const STAT_KEYS = ["might", "guard", "threshold", "energy", "systems", "speed"];
const STAT_LABELS = { might: "Might", guard: "Guard", speed: "Speed", energy: "Energy", systems: "Systems", threshold: "Threshold" };

const LOADOUT_MAX = 6;

function statCost(v) {
  const n = Math.max(0, Math.round(num(v)));
  return (n * (n + 1)) / 2;
}

const num = (x) => { const n = Number(x); return Number.isFinite(n) ? n : 0; };

const escapeHtml = (s) => String(s ?? "")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

// Chat-card details a GM can leave off a weapon roll ("Hide Weapon Details").
// Third value: whether it's pre-checked (hidden) when Hide Weapon Details is ticked.
const WEAPON_HIDE_OPTIONS = [
  ["name", "Weapon name", true],
  ["range", "Range", true],
  ["category", "Category", false],
  ["keywords", "Keywords", false],
  ["adv", "Advantage / Disadvantage", true],
  ["boosted", "Boosted", true],
  ["mods", "Bonus breakdown (Might, Tension, Dropped Advantages, Other)", true],
  ["maim", "Maim choice line", false],
  ["effect", "Effect text (folded)", false]
];

/** Use Effect dialog: shows the chat line and audience only when Send to Chat is ticked. */
function refreshEffectForm(root) {
  const chat = !!root.querySelector("#bcgFxChat")?.checked;
  const row = root.querySelector("#bcgFxToRow"); if (row) row.style.display = chat ? "" : "none";
  const msg = root.querySelector("#bcgFxMsg");
  if (msg) { msg.style.display = chat ? "" : "none"; msg.textContent = `${root.dataset.mech} is using Effect ${root.dataset.n} of ${root.dataset.up}`; }
}

/** Use Power dialog: balance line, "not enough" flag, chat preview. */
function refreshPowerForm(root) {
  const g = (id) => root.querySelector("#" + id);
  const key = g("bcgPwRes")?.value === "extra" ? "extra" : "gp";
  const cur = Number(root.dataset[key]) || 0;
  const max = Number(key === "extra" ? root.dataset.extraMax : root.dataset.gpMax) || 0;
  const name = key === "extra" ? root.dataset.extraName : root.dataset.gpName;
  const amt = Math.trunc(Number(g("bcgPwAmt")?.value) || 0);
  const after = cur - amt;
  const bal = g("bcgPwBal");
  const short = amt > 0 && amt > cur;
  if (bal) {
    bal.textContent = short
      ? `Not enough ${name}: ${cur} available, this takes it to ${after}.`
      : `${name}: ${cur} / ${max} → ${after} after this`;
    bal.style.color = short ? "#ffe600" : "";
  }
  const warn = g("bcgPwWarn");
  if (warn) warn.style.display = short ? "" : "none";
  const chat = !!g("bcgPwChat")?.checked;
  const row = g("bcgPwToRow"); if (row) row.style.display = chat ? "" : "none";
  const msg = g("bcgPwMsg");
  if (msg) { msg.style.display = chat ? "" : "none"; msg.textContent = `${root.dataset.mech} is using ${root.dataset.power}`; }
}

/** Change dialog: shows what Add / Subtract would give. */
function refreshChangeForm(root) {
  const cur = Number(root.dataset.cur) || 0;
  const max = Number(root.dataset.max) || 0;
  const amt = Math.abs(Math.trunc(Number(root.querySelector("#bcgChAmt")?.value) || 0));
  const out = root.querySelector("#bcgChInfo");
  if (out) out.textContent = `Now ${cur} / ${max}. Add → ${cur + amt}, Subtract → ${cur - amt}`;
}

/**
 * Live update for the Apply Damage / Heal Damage dialogs: re-computes the
 * damage estimate (when an attack roll is entered) and the per-layer preview.
 * `source` is the id of the field that just changed (null = refresh only).
 */
function refreshDamageForm(root, source) {
  const g = (id) => root.querySelector("#" + id);
  const curs = String(root.dataset.curs ?? "").split(",").map((x) => Number(x) || 0);
  const max = Number(root.dataset.max) || 0;
  const mode = root.dataset.mode;

  if (mode === "damage") {
    const rollRaw = g("bcgAtkRoll")?.value;
    const est = g("bcgEstimate");
    if (rollRaw === "" || rollRaw === undefined) {
      if (est) est.textContent = "Enter or pull an attack roll to estimate damage. You can still type the damage yourself.";
    } else {
      const defense = num(g("bcgDef")?.value);
      const ad = num(g("bcgAD")?.value);
      const dmg = Math.max(0, Math.floor(num(rollRaw)) - (defense + ad));
      if (est) est.textContent = `Estimate: roll ${num(rollRaw)} - Defense ${defense + ad} (${defense} + ${ad} active) = ${dmg} damage`;
      if (source === null || ["bcgAtkRoll", "bcgDef", "bcgAD"].includes(source)) g("bcgDmg").value = dmg;
    }
  }

  const out = g("bcgDmgPreview");
  if (!out) return;
  const bits = [];
  if (mode === "damage") {
    const amount = Math.floor(num(g("bcgDmg")?.value));
    const order = g("bcgOrder")?.value === "down" ? [3, 2, 1, 0] : [0, 1, 2, 3];
    const res = applyDamage(curs, amount, { halved: !!g("bcgHalved")?.checked, doubled: !!g("bcgDoubled")?.checked, order });
    res.curs.forEach((c, i) => { if (c !== curs[i]) bits.push(`L${i + 1}: ${curs[i]} → ${c}`); });
    let txt = bits.length ? bits.join(" &nbsp;|&nbsp; ") : "No change.";
    if (res.breached.length) txt += `<br><span style="color:#ff6b6b;">Breaks Layer ${res.breached.map((i) => i + 1).join(", ")}.</span>`;
    if (res.overflow > 0) txt += `<br><span style="color:#ff6b6b;">${res.overflow} damage passes all four layers.</span>`;
    out.innerHTML = txt;
  } else {
    const amount = Math.floor(num(g("bcgHeal")?.value));
    const order = g("bcgOrder")?.value === "down" ? [3, 2, 1, 0] : [0, 1, 2, 3];
    const res = healLayers(curs, curs.map(() => max), amount, order);
    res.curs.forEach((c, i) => { if (c !== curs[i]) bits.push(`L${i + 1}: ${curs[i]} → ${c}`); });
    out.innerHTML = bits.length ? bits.join(" &nbsp;|&nbsp; ") : "No change.";
  }
}

/**
 * Tiny +/- steppers and "Set to X Stat" buttons for the roll dialogs.
 * These are raw HTML strings (not part of the actor sheet's own template/
 * action system) — DialogV2 content appears to sanitize out inline
 * onclick="" attributes, so instead these just carry marker classes and a
 * data-target id, and a single delegated document-level click listener
 * (registered once at init, see bottom of file) does the actual work. That
 * also means this works regardless of exactly when/how the dialog renders.
 */
/** Blue "Set to X Stat" button matching the Reset Energy button's styling. */
function setStatButtonHtml(targetId, value, label) {
  return `<button type="button" class="bcg-dlg-setstat" data-target="${targetId}" data-value="${value}">${label}</button>`;
}

/**
 * Reads Item drag data off a drop event. Prefers Foundry's own
 * TextEditor.getDragEventData(), but falls back to reading and parsing the
 * raw dataTransfer payload ourselves if that comes back empty — some
 * environments (e.g. another module's libWrapper patch on a core drag
 * function misbehaving) can swallow the payload before it reaches us, even
 * though the browser-level dataTransfer still has it intact.
 */
function getItemDropData(event) {
  const TE = foundry.applications?.ux?.TextEditor?.implementation ?? TextEditor;
  let data = null;
  try {
    data = TE?.getDragEventData?.(event) ?? null;
  } catch (err) {
    console.warn("BCG | TextEditor.getDragEventData threw, falling back to manual parse", err);
  }
  if (data && data.type) return data;

  try {
    const raw = event.dataTransfer?.getData("text/plain");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.type) {
        console.warn("BCG | recovered drag data manually — Foundry's own helper returned it empty", parsed);
        return parsed;
      }
    }
  } catch (err) {
    console.warn("BCG | manual drag data parse also failed", err);
  }
  return data ?? {};
}

/**
 * Posts a Genre Power / Special Power / Boss Power item to chat as a simple
 * card: name, category/type/frequency badges, and the effect text. This is
 * meant to generalize to weapons/upgrades too once those get a "send to
 * chat" button — the row shape (name/powerType/frequency/effect) already
 * matches what those will need.
 */
const ALL_CATEGORY_LABELS = { ...CATEGORY_CHOICES, ...BOSS_CATEGORY_CHOICES, ...WEAPON_CATEGORY_CHOICES };

/** Flavor name as the headline with the real name small beside it (or just the real name). */
function chatNameHtml(item) {
  const flavor = String(item.system?.flavorName ?? "").trim();
  return flavor
    ? `<b>${escapeHtml(flavor)}</b> <small style="opacity:.65; font-size:.7em;">${escapeHtml(item.name)}</small>`
    : `<b>${escapeHtml(item.name)}</b>`;
}

function powerCategoryColor(item) {
  if (item.type === SPECIAL_POWER_TYPE) return SPECIAL_POWER_COLOR;
  if (item.type === BOSS_POWER_TYPE) return BOSS_POWER_COLOR;
  if (item.type === GENRE_POWER_TYPE) return GENRE_CATEGORY_COLORS[item.system.category] ?? null;
  if (item.type === MECH_WEAPON_TYPE) return WEAPON_CATEGORY_COLORS[item.system.category] ?? null;
  return null;
}

function powerCardHtml(item, { collapsible = false, usingLine = "" } = {}) {
  const meta = [];
  if (item.system.category) meta.push(ALL_CATEGORY_LABELS[item.system.category] ?? item.system.category);
  if (item.system.subcategory) meta.push(ALL_UPGRADE_SUBCATEGORY_CHOICES[item.system.subcategory] ?? item.system.subcategory);
  if (item.system.powerType) meta.push(item.system.powerType);
  if (item.system.frequency) meta.push(item.system.frequency);
  if (item.system.grantedByPower) meta.push("Zero Cost (0 MP)");
  else if (item.system.mp !== undefined && item.system.mp !== null) meta.push(`${item.system.mp} MP`);
  if (item.system.effectCost1) meta.push(`Effect Cost 1: ${item.system.effectCost1}`);
  if (item.system.effectCost2) meta.push(`Effect Cost 2: ${item.system.effectCost2}`);
  if (item.system.page) meta.push(`p. ${item.system.page}`);

  let keywordLine = "";
  if (item.type === MECH_WEAPON_TYPE) {
    const traits = weaponTraitLabels(item, effectiveWeaponKeywords(item));
    keywordLine = traits.join(", ");
  }

  const color = powerCategoryColor(item);
  const cardStyle = color ? ` style="border-left:4px solid ${color};"` : "";
  const headStyle = color ? ` style="color:${color};"` : "";

  const body = `
      ${meta.length ? `<div class="bcg-chat-card-meta">${meta.map(escapeHtml).join(" &middot; ")}</div>` : ""}
      ${keywordLine ? `<div class="bcg-chat-card-meta">${escapeHtml(keywordLine)}</div>` : ""}
      ${item.system.effect ? `<div class="bcg-chat-card-effect">${item.system.effect}</div>` : ""}`;
  const hasBody = !!(meta.length || keywordLine || item.system.effect);
  if (item.type === MECH_WEAPON_TYPE || item.type === MECH_UPGRADE_TYPE) {
    // Weapons / upgrades / Active Defenses: the useful lines stay visible, the Effect text folds away.
    return `
    <div class="bcg-chat-card"${cardStyle}>
      ${usingLine ? `<div class="bcg-chat-card-meta" style="text-transform:none;">${usingLine}</div>` : ""}
      <header class="bcg-chat-card-head"${headStyle}>${chatNameHtml(item)}</header>
      ${meta.length ? `<div class="bcg-chat-card-meta">${meta.map(escapeHtml).join(" &middot; ")}</div>` : ""}
      ${keywordLine ? `<div class="bcg-chat-card-meta">${escapeHtml(keywordLine)}</div>` : ""}
      ${item.system.effect ? `<details class="bcg-chat-card-details"><summary>Effect</summary><div class="bcg-chat-card-effect">${item.system.effect}</div></details>` : ""}
    </div>
  `.trim();
  }
  return `
    <div class="bcg-chat-card"${cardStyle}>
      ${usingLine ? `<div class="bcg-chat-card-meta" style="text-transform:none;">${usingLine}</div>` : ""}
      <header class="bcg-chat-card-head"${headStyle}>${chatNameHtml(item)}</header>
      ${collapsible && hasBody ? `<details class="bcg-chat-card-details"><summary>Description</summary>${body}</details>` : body}
    </div>
  `.trim();
}

async function postPowerToChat(actor, item, { whisper = null, collapsible = false, usingLine = "" } = {}) {
  const data = {
    speaker: ChatMessage.getSpeaker({ actor }),
    content: powerCardHtml(item, { collapsible, usingLine })
  };
  if (whisper) data.whisper = whisper;
  await ChatMessage.create(data);
}

function blankData() {
  const stats = {};
  for (const k of STAT_KEYS) stats[k] = { v: 0, b: 0, halved: false };
  return {
    info: { mechName: "", concept: "", pilot: "", powerLevel: 1, genreCurrent: 1, energyCurrent: null, extraCurrent: 0, extraMax: 0, extraMaxOpen: false },
    stats,
    thresholds: [0, 1, 2, 3].map(() => ({ cur: null, maim: "none" })),
    weapons: [], upgrades: [],
    // Legacy free-text power storage. Left empty for brand-new actors —
    // powers now live as embedded Genre Power items dragged from the
    // compendium. Only populated on actors that already had it saved
    // before v3.1, so the "Import Legacy Powers" prompt only shows for them.
    powers: { default: [], genre: [] }
  };
}

function readData(actor) {
  const raw = actor.getFlag(MOD, FLAG) ?? {};
  const d = foundry.utils.mergeObject(blankData(), raw, { inplace: false });
  d.thresholds = [0, 1, 2, 3].map((i) => {
    const t = Array.isArray(raw.thresholds) ? raw.thresholds[i] : null;
    return {
      cur: (t && t.cur !== undefined) ? t.cur : null,
      maim: (t && t.maim) ? t.maim : "none"
    };
  });
  d.weapons = Array.isArray(raw.weapons) ? raw.weapons : [];
  d.upgrades = Array.isArray(raw.upgrades) ? raw.upgrades : [];
  d.powers = {
    default: Array.isArray(raw.powers?.default) ? raw.powers.default : [],
    genre: Array.isArray(raw.powers?.genre) ? raw.powers.genre : []
  };
  return d;
}

function derive(d, extraSpentMP = 0) {
  const pl = num(d.info.powerLevel);

  let spent = extraSpentMP;
  const statRows = STAT_KEYS.map((k) => {
    const c = statCost(d.stats[k]?.v);
    spent += c;
    const bonus = num(d.stats[k]?.b);
    const base = num(d.stats[k]?.v);
    const halved = !!d.stats[k]?.halved;
    const rawTotal = base + bonus;
    const total = halved ? Math.floor(rawTotal / 2) : rawTotal;
    return { key: k, label: STAT_LABELS[k], value: base, bonus, total, cost: c, halved };
  });
  const statTotal = (key) => statRows.find((s) => s.key === key)?.total ?? 0;
  const layerMax = statTotal("threshold");

  // Legacy (not-yet-migrated) weapon/upgrade flag rows still count toward MP
  // until a GM runs the Import buttons — embedded items are counted
  // separately via extraSpentMP.
  for (const w of d.weapons) spent += num(w.mp);
  for (const u of d.upgrades) spent += num(u.mp);
  const maxMP = 100 + pl * 30;
  const energyMax = statTotal("energy");
  const energyCurUnset = (d.info.energyCurrent === null || d.info.energyCurrent === undefined || d.info.energyCurrent === "");
  const energyCur = energyCurUnset ? energyMax : num(d.info.energyCurrent);

  const maimed = new Set();
  const layers = d.thresholds.map((t, i) => {
    const maim = t.maim ?? "none";
    const isMaimed = maim !== "none";
    if (isMaimed) maimed.add(maim);
    const unset = (t.cur === null || t.cur === undefined || t.cur === "");
    const cur = unset ? layerMax : num(t.cur);
    return {
      i, n: i + 1, max: layerMax, cur, maim, dead: isMaimed,
      pct: layerMax > 0 ? Math.max(0, Math.min(100, Math.round((cur / layerMax) * 100))) : 0,
      empty: cur <= 0, maimLabel: isMaimed ? (AREAS[maim] ?? "") : "",
      maimOptions: Object.entries(AREAS).map(([k, lbl]) => ({ key: k, label: lbl, selected: k === maim }))
    };
  });

  return {
    statRows, spentMP: spent, maxMP, remainingMP: maxMP - spent, overBudget: spent > maxMP,
    defense: statTotal("guard") + 5,
    genreStarting: pl * 1,
    layers, layerMax, energyMax, energyCur,
    maimed: [...maimed]
  };
}

/** Bubble view of a resource (Genre Points / Extra Powers). Can sit above max or below 0. */
function resourceView(cur, max) {
  cur = Math.trunc(num(cur));
  max = Math.max(0, Math.trunc(num(max)));
  const total = Math.min(40, Math.max(max, cur, 0));
  const bubbles = [];
  for (let i = 0; i < total; i++) bubbles.push({ on: i < cur, over: i >= max, firstOver: i === max && i < cur });
  return { cur, max, over: cur > max, neg: cur < 0, overBy: Math.max(0, cur - max), bubbles };
}

/** The (renameable) display name of the second resource. */
function extraPowersName() {
  let n = "";
  try { n = String(game.settings.get(MOD, "extraPowersName") ?? "").trim(); } catch (e) { /* not registered yet */ }
  return n || "Extra Powers";
}

/** Experimental Reactor (Internal upgrade): Beam weapons' base Energy cost becomes 0. */
function hasExperimentalReactor(actor) {
  return actor.items.some((i) => i.type === MECH_UPGRADE_TYPE
    && String(i.name ?? "").toLowerCase().replace(/[^a-z0-9]/g, "").includes("experimentalreactor"));
}

/** Energy a weapon use costs: Beam weapons 1 (0 with Experimental Reactor) + Boost Cost when Boosted. */
function weaponEnergyCost(actor, item) {
  const beam = isBeamCategory(item.system.category);
  const reactor = beam && hasExperimentalReactor(actor);
  const base = beam && !reactor ? 1 : 0;
  const boost = item.system.boosted ? Math.max(0, Math.trunc(num(item.system.boostCost))) : 0;
  const parts = [];
  if (reactor) parts.push("base 0, Experimental Reactor");
  else if (base) parts.push(`base ${base}`);
  if (boost) parts.push(`Boost ${boost}`);
  return { base, boost, reactor, total: base + boost, why: parts.join(" + ") };
}

/**
 * Takes `cost` off Energy: Current. If the sheet doesn't have enough, asks
 * first (and floors at 0 if they go ahead). Returns false if cancelled.
 */
async function spendEnergy(actor, cost, why = "", { confirmed = false } = {}) {
  if (!(cost > 0)) return true;
  const cur = derive(readData(actor)).energyCur;
  if (cost > cur && !confirmed) {
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: "Not enough Energy" },
      classes: ["bcg-dialog"],
      content: `<p><b>${escapeHtml(actor.name)}</b> has ${cur} Energy and this costs ${cost}. Go ahead anyway? (Energy will drop to 0.)</p>`,
      rejectClose: false
    });
    if (!ok) return false;
  }
  const next = Math.max(0, cur - cost);
  await actor.update({ [`flags.${MOD}.${FLAG}.info.energyCurrent`]: next });
  ui.notifications?.info(`${actor.name}: -${cost} Energy${why ? ` (${why})` : ""}, ${next} left.`);
  return true;
}

/**
 * A weapon in a maimed area can't be used unless it "Cannot be Maimed", or
 * Ignore Maiming is on, or an active maim immunity covers weapons.
 * Returns the maimed area's label when blocked, otherwise "".
 */
function weaponMaimBlock(actor, item) {
  const area = item?.system?.area;
  if (!area || area === "none" || item.system.cannotBeMaimed) return "";
  if (!derive(readData(actor)).maimed.includes(area)) return "";
  if (actor.getFlag(MOD, "ignoreMaim")) return "";
  const immune = actor.items.some((i) => i.system?.maimImmunity && i.system?.maimImmunityActive
    && (i.system.maimImmunityScope === "weapons" || i.system.maimImmunityScope === "both"));
  return immune ? "" : (AREA_CHOICES[area] ?? area);
}

/** True when a combat is running, this sheet is in it, and it isn't this sheet's turn. */
function isOffTurnInCombat(actor) {
  const combat = game.combat;
  if (!combat?.started) return false;
  const same = (a) => a && (a === actor || a.uuid === actor.uuid);
  if (!combat.combatants.some((c) => same(c.actor))) return false;
  return !same(combat.combatant?.actor);
}

const { HandlebarsApplicationMixin } = foundry.applications.api;
const BaseSheet = foundry.applications.sheets?.ActorSheetV2 ?? foundry.applications.api.DocumentSheetV2;

/*
 * Permission levels (Foundry ownership):
 *   None     — Foundry won't open the sheet at all.
 *   Limited  — only the top section of the sheet (portrait + Mech Name/Concept/Pilot), read-only.
 *   Observer — the whole sheet, read-only.
 *   Owner    — the whole sheet, editable (GMs count as Owner).
 * "Limited-only" means the user is below Observer; "editable" is Foundry's own
 * isEditable (Owner).
 */

// Every action that changes the actor, posts to chat, or opens the add-item
// tools. Anyone who can't edit the sheet gets these hidden, and the handlers
// refuse as well in case a button is triggered some other way.
const WRITE_ACTIONS = new Set([
  "addRow", "delRow", "resetHP", "resetEnergy", "onEditImage", "toggleBoosted",
  "rollWeapon", "rollInitiative", "rollSpeedCheck", "rollMaim", "runDefaultImport", "clearChangelog", "openCompendium",
  "removeGenrePower", "removeMechUpgrade", "removeMechWeapon",
  "chatGenrePower", "chatMechUpgrade", "chatMechWeapon",
  "migrateLegacyPowers", "migrateLegacyUpgrades", "migrateLegacyWeapons",
  "useEffect", "toggleIgnoreMaim", "importDefaultWeapons", "importDefaultPowers", "wipeBcgData",
  "applyDamage", "healDamage", "adjustEnergy", "reloadWeapon", "undoDamage", "usePower", "changeResource", "resetResource", "stepStat", "renameItem"
]);
// Disabled/refused like the rest, but left visible (the portrait and the
// Boosted checkbox are part of the picture an Observer should see).
const WRITE_ACTIONS_KEEP_VISIBLE = new Set(["onEditImage", "toggleBoosted"]);

/** Wraps an action handler so it does nothing unless the user can edit this sheet. */
function ownerOnly(fn) {
  return function (event, target) {
    if (!this.isEditable) {
      ui.notifications?.warn("BCG: you only have view access to this sheet.");
      return;
    }
    return fn.call(this, event, target);
  };
}

class BCGCharacterSheet extends HandlebarsApplicationMixin(BaseSheet) {
  #tab = "combat";
  #open = new Set();
  #closed = new Set();
  // "limited" or "full" — which view was last rendered, so the window can be
  // resized when a permission change flips it.
  #view = null;

  /** Below Observer: show only the top section of the sheet. */
  get #limitedOnly() {
    return !this.actor.testUserPermission(game.user, "OBSERVER");
  }
  // Drop-zone wiring, including drag-to-reorder of the cards in each category.
  #reorder = new ReorderController({ root: () => this.element, actor: () => this.actor, editable: () => this.isEditable });

  static DEFAULT_OPTIONS = {
    classes: ["bcg-sheet"],
    position: { width: 880, height: 920 },
    window: { resizable: true },
    form: { submitOnChange: true, closeOnSubmit: false },
    dragDrop: [],
    // View-only actions (tabs, jump-to-upgrade, open an item's sheet) are
    // plain; everything in WRITE_ACTIONS goes through ownerOnly().
    actions: {
      bcgTab: BCGCharacterSheet.#onTab,
      viewUpgradeInTab: BCGCharacterSheet.#onViewUpgradeInTab,
      addRow: ownerOnly(BCGCharacterSheet.#onAddRow),
      delRow: ownerOnly(BCGCharacterSheet.#onDelRow),
      resetHP: ownerOnly(BCGCharacterSheet.#onResetHP),
      resetEnergy: ownerOnly(BCGCharacterSheet.#onResetEnergy),
      applyDamage: ownerOnly(BCGCharacterSheet.#onApplyDamage),
      healDamage: ownerOnly(BCGCharacterSheet.#onHealDamage),
      adjustEnergy: ownerOnly(BCGCharacterSheet.#onAdjustEnergy),
      reloadWeapon: ownerOnly(BCGCharacterSheet.#onReloadWeapon),
      undoDamage: ownerOnly(BCGCharacterSheet.#onUndoDamage),
      usePower: ownerOnly(BCGCharacterSheet.#onUsePower),
      changeResource: ownerOnly(BCGCharacterSheet.#onChangeResource),
      resetResource: ownerOnly(BCGCharacterSheet.#onResetResource),
      stepStat: ownerOnly(BCGCharacterSheet.#onStepStat),
      renameItem: ownerOnly(BCGCharacterSheet.#onRenameItem),
      showEffect: BCGCharacterSheet.#onShowEffect,
      onEditImage: ownerOnly(BCGCharacterSheet.#onEditImage),
      toggleBoosted: ownerOnly(BCGCharacterSheet.#onToggleBoosted),
      rollWeapon: ownerOnly(BCGCharacterSheet.#onRollWeapon),
      rollInitiative: ownerOnly(BCGCharacterSheet.#onRollInitiative),
      rollSpeedCheck: ownerOnly(BCGCharacterSheet.#onRollSpeedCheck),
      rollMaim: ownerOnly(BCGCharacterSheet.#onRollMaim),
      runDefaultImport: ownerOnly(BCGCharacterSheet.#onRunDefaultImport),
      importDefaultWeapons: ownerOnly(BCGCharacterSheet.#onImportDefaultWeapons),
      importDefaultPowers: ownerOnly(BCGCharacterSheet.#onImportDefaultPowers),
      useEffect: ownerOnly(BCGCharacterSheet.#onUseEffect),
      toggleIgnoreMaim: ownerOnly(BCGCharacterSheet.#onToggleIgnoreMaim),
      clearChangelog: ownerOnly(BCGCharacterSheet.#onClearChangelog),
      wipeBcgData: ownerOnly(BCGCharacterSheet.#onWipeBcgData),
      openCompendium: ownerOnly(BCGCharacterSheet.#onOpenCompendium),
      removeGenrePower: ownerOnly(BCGCharacterSheet.#onRemoveGenrePower),
      editGenrePower: BCGCharacterSheet.#onEditGenrePower,
      chatGenrePower: ownerOnly(BCGCharacterSheet.#onChatGenrePower),
      migrateLegacyPowers: ownerOnly(BCGCharacterSheet.#onMigrateLegacyPowers),
      removeMechUpgrade: ownerOnly(BCGCharacterSheet.#onRemoveGenrePower),
      editMechUpgrade: BCGCharacterSheet.#onEditGenrePower,
      chatMechUpgrade: ownerOnly(BCGCharacterSheet.#onChatGenrePower),
      migrateLegacyUpgrades: ownerOnly(BCGCharacterSheet.#onMigrateLegacyUpgrades),
      removeMechWeapon: ownerOnly(BCGCharacterSheet.#onRemoveGenrePower),
      editMechWeapon: BCGCharacterSheet.#onEditGenrePower,
      chatMechWeapon: ownerOnly(BCGCharacterSheet.#onChatGenrePower),
      migrateLegacyWeapons: ownerOnly(BCGCharacterSheet.#onMigrateLegacyWeapons)
    }
  };

  static PARTS = {
    header: { template: `modules/${MOD}/templates/header.hbs` },
    nav: { template: `modules/${MOD}/templates/nav.hbs` },
    combat: { template: `modules/${MOD}/templates/tab-combat.hbs` },
    character: { template: `modules/${MOD}/templates/tab-character.hbs` },
    weapons: { template: `modules/${MOD}/templates/tab-weapons.hbs` },
    upgrades: { template: `modules/${MOD}/templates/tab-upgrades.hbs` },
    powers: { template: `modules/${MOD}/templates/tab-powers.hbs` },
    keywords: { template: `modules/${MOD}/templates/tab-keywords.hbs` },
    changelog: { template: `modules/${MOD}/templates/tab-changelog.hbs` }
  };

  get title() { return this.actor?.name ?? "BCG Mech Sheet"; }

  /** Limited users render only the header part (the top section); everyone else gets every part. */
  _configureRenderParts(options) {
    const parts = super._configureRenderParts(options);
    if (this.#limitedOnly) {
      return { header: parts.header ?? { ...BCGCharacterSheet.PARTS.header, id: "header" } };
    }
    return parts;
  }

  async _prepareContext(options) {
    const ctx = await super._prepareContext(options);
    const d = readData(this.actor);

    // Limited view: hand the header only the fields it's allowed to show.
    if (this.#limitedOnly) {
      const { mechName, concept, pilot } = d.info;
      return Object.assign(ctx, {
        actor: this.actor, d: { info: { mechName, concept, pilot } },
        readOnly: true, limitedView: true
      });
    }

    const powerLevel = num(d.info.powerLevel);

    const mechUpgradeItems = this.actor.items.filter((i) => i.type === MECH_UPGRADE_TYPE).sort(bySort);
    // Design Flaws refund MP to the budget instead of costing it. Granted by
    // Power upgrades count as 0 either way (temporary, not part of the build).
    const upgradeMP = mechUpgradeItems.reduce((sum, i) => {
      if (i.system.grantedByPower) return sum;
      const sign = i.system.subcategory === "design-flaw" ? -1 : 1;
      return sum + sign * num(i.system.mp);
    }, 0);
    const mechWeaponItems = this.actor.items.filter((i) => i.type === MECH_WEAPON_TYPE).sort(bySort);
    const weaponMP = mechWeaponItems.reduce((sum, i) => sum + (i.system.grantedByPower ? 0 : num(i.system.mp)), 0);
    const calc = derive(d, upgradeMP + weaponMP);

    const areaOpts = (sel) => Object.entries(AREA_CHOICES).map(([k, lbl]) => ({ key: k, label: lbl, selected: k === sel }));

    const genreItems = this.actor.items.filter((i) => i.type === GENRE_POWER_TYPE).sort(bySort);
    const toRow = (i) => ({
      id: i.id,
      name: i.name,
      ...nameFields(i),
      category: i.system.category,
      powerType: i.system.powerType,
      frequency: i.system.frequency,
      page: i.system.page,
      effect: i.system.effect,
      maimImmunity: !!i.system.maimImmunity,
      maimImmunityActive: !!i.system.maimImmunityActive,
      maimImmunityScope: i.system.maimImmunityScope,
      maimImmunityScopeLabel: MAIM_IMMUNITY_SCOPE_CHOICES[i.system.maimImmunityScope] ?? ""
    });
    const loadout = genreItems.filter((i) => ["default", "alternate"].includes(i.system.category)).map(toRow);
    const general = genreItems.filter((i) => GENERAL_CATEGORIES.includes(i.system.category)).map(toRow);
    const special = this.actor.items.filter((i) => i.type === SPECIAL_POWER_TYPE).sort(bySort).map(toRow);
    const boss = this.actor.items.filter((i) => i.type === BOSS_POWER_TYPE).sort(bySort).map(toRow);
    const hasLegacyPowers = (d.powers.default.length + d.powers.genre.length) > 0;

    const toUpgradeRow = (i) => ({
      id: i.id,
      name: i.name,
      ...nameFields(i),
      category: i.system.category,
      subcategory: i.system.subcategory,
      subcategoryLabel: ALL_UPGRADE_SUBCATEGORY_CHOICES[i.system.subcategory] ?? "",
      isDesignFlaw: i.system.subcategory === "design-flaw",
      area: i.system.area,
      areaLabel: AREA_CHOICES[i.system.area] ?? "—",
      areaOptions: areaOpts(i.system.area),
      mp: i.system.mp,
      grantedByPower: !!i.system.grantedByPower,
      cannotBeMaimed: !!i.system.cannotBeMaimed,
      page: i.system.page,
      effectCost1: i.system.effectCost1,
      effectCost2: i.system.effectCost2,
      effect: i.system.effect,
      maimImmunity: !!i.system.maimImmunity,
      maimImmunityActive: !!i.system.maimImmunityActive,
      maimImmunityScope: i.system.maimImmunityScope,
      maimImmunityScopeLabel: MAIM_IMMUNITY_SCOPE_CHOICES[i.system.maimImmunityScope] ?? ""
    });
    const byUpgradeCategory = (cat) => mechUpgradeItems.filter((i) => i.system.category === cat).map(toUpgradeRow);
    const feature = byUpgradeCategory("feature");
    const internal = byUpgradeCategory("internal");
    const external = byUpgradeCategory("external");
    const separate = byUpgradeCategory("separate");
    const hasLegacyUpgrades = d.upgrades.length > 0;
    const activeDefenses = external.filter((u) => u.subcategory === "active-defense");
    // Active Defenses already have their own box on the Combat tab, so the
    // External box lists the rest of the External upgrades (no duplicates).
    const externalUpgrades = external.filter((u) => u.subcategory !== "active-defense");

    // An upgrade like Sniper Model sets rangeMultiplier > 1 to double the
    // Systems bonus that Long Range weapons get, mech-wide.
    const systemsMultiplier = mechUpgradeItems.reduce((mult, i) => Math.max(mult, num(i.system.rangeMultiplier) || 1), 1);

    const systemsTotal = calc.statRows.find((s) => s.key === "systems")?.total ?? 0;
    const toWeaponRow = (i) => {
      const effectiveKeywords = effectiveWeaponKeywords(i);
      const hasLongRange = effectiveKeywords.includes("long-range");
      const rangeLabel = i.system.rangeOverride?.trim() || calcWeaponRange(i.system.category, systemsTotal, {
        hasLongRange, systemsMultiplier, minRange: i.system.minRange, maxRange: i.system.maxRange, longRangeBase: i.system.longRangeBase,
        boosted: i.system.boosted, boostRangeBonus: i.system.boostRangeBonus, boostRangeFixed: i.system.boostRangeFixed
      }) || "—";
      const categoryLabel = WEAPON_CATEGORY_CHOICES[i.system.category] ?? "";
      const traitLabels = weaponTraitLabels(i, effectiveKeywords);
      const traitsOnly = traitLabels.filter(Boolean).join(", ");
      const keywordLabels = [categoryLabel, ...traitLabels].filter(Boolean).join(", ");
      const effectiveMp = i.system.grantedByPower ? 0 : i.system.mp;
      return {
        id: i.id, name: i.name, ...nameFields(i), mp: effectiveMp, grantedByPower: !!i.system.grantedByPower,
        cannotBeMaimed: !!i.system.cannotBeMaimed,
        rangeLabel, keywordLabels, category: i.system.category, categoryLabel, traitsOnly, boostCost: i.system.boostCost,
        isBeam: isBeamCategory(i.system.category), boosted: !!i.system.boosted,
        oneShot: effectiveKeywords.includes("one-shot") || effectiveKeywords.includes("one-shot-special"), expended: !!i.system.expended,
        area: i.system.area, areaLabel: AREA_CHOICES[i.system.area] ?? "—",
        areaOptions: areaOpts(i.system.area),
        page: i.system.page,
        effect: i.system.effect,
        energyTotal: weaponEnergyCost(this.actor, i).total
      };
    };
    const weaponItems = mechWeaponItems.map(toWeaponRow);
    const hasLegacyWeapons = d.weapons.length > 0;

    // Aggregate maim immunity across every Power/Ability/Upgrade that both
    // grants it and currently has it toggled active. "both" scope covers
    // weapons and upgrades; "weapons"/"upgrades" cover just one.
    const immunitySources = [...loadout, ...general, ...special, ...boss, ...feature, ...internal, ...external, ...separate]
      .filter((r) => r.maimImmunity && r.maimImmunityActive);
    // "Ignore Maiming" (button on the Combat tab) acts like immunity for both scopes.
    const ignoreRec = this.actor.getFlag(MOD, "ignoreMaim");
    const ignoreMaim = ignoreRec ? { reason: ignoreRec.reason ?? "" } : null;
    const immuneWeapons = !!ignoreMaim || immunitySources.some((r) => r.maimImmunityScope === "weapons" || r.maimImmunityScope === "both");
    for (const w of weaponItems) w.maimedNow = calc.maimed.includes(w.area) && !immuneWeapons && !w.cannotBeMaimed;
    const immuneUpgrades = !!ignoreMaim || immunitySources.some((r) => r.maimImmunityScope === "upgrades" || r.maimImmunityScope === "both");

    const byArea = Object.keys(AREA_CHOICES).filter((a) => a !== "none").map((a) => ({
      key: a, label: AREA_CHOICES[a], maimed: calc.maimed.includes(a),
      upgrades: external.filter((u) => u.area === a).map((u) => ({
        ...u, maimedNow: calc.maimed.includes(a) && !immuneUpgrades && !u.cannotBeMaimed
      })),
      weapons: weaponItems.filter((w) => w.area === a)
    }));

    // Quick Effects: every Use Effect button, grouped per upgrade.
    const effectRow = (u) => ({
      id: u.id, displayName: u.displayName, subName: u.subName,
      maimedNow: calc.maimed.includes(u.area) && !immuneUpgrades && !u.cannotBeMaimed,
      effects: [[1, num(u.effectCost1)], [2, num(u.effectCost2)]]
        .filter(([, cost]) => cost > 0)
        .map(([n, cost]) => ({ n, cost, short: cost > calc.energyCur }))
    });
    const quickExternal = externalUpgrades.map(effectRow).filter((r) => r.effects.length);
    const quickAD = activeDefenses.map(effectRow).filter((r) => r.effects.length);

    // Genre Points / Extra Powers bars.
    const gp = resourceView(d.info.genreCurrent, calc.genreStarting);
    const extra = { ...resourceView(d.info.extraCurrent, d.info.extraMax), editMax: !!d.info.extraMaxOpen };

    // Last Damage Received (Apply Damage writes it; Undo reads it).
    const ld = this.actor.getFlag(MOD, "lastDamage");
    const lastDamage = ld ? {
      damage: ld.damage,
      text: (ld.entries ?? []).map((e) => `L${e.n} ${e.before} \u2192 ${e.after}`).join(" \u00b7 ") || "no layer HP lost",
      overflow: ld.overflow || 0
    } : null;

    return Object.assign(ctx, {
      maimSummary: calc.layers.filter((t) => t.dead).map((t) => `Layer ${t.n}, ${t.maimLabel}`).join("; "),
      maimCount: calc.layers.filter((t) => t.dead).length,
      damageOrder: this.actor.getFlag(MOD, "damageOrder") === "down" ? "down" : "up",
      gp, extra, extraName: extraPowersName(), quickExternal, quickAD, lastDamage,
      d, calc, actor: this.actor, areas: AREAS, activeTab: this.#tab, readOnly: !this.isEditable, isGM: game.user.isGM,
      loadout, loadoutMax: LOADOUT_MAX, loadoutOver: loadout.length > LOADOUT_MAX,
      general, generalMax: powerLevel, generalOver: general.length > powerLevel,
      special, boss,
      hasLegacyPowers,
      feature, internal, external, separate,
      hasLegacyUpgrades, activeDefenses, externalUpgrades,
      weaponItems, hasLegacyWeapons, byArea, immuneWeapons, immuneUpgrades, ignoreMaim,
      changelog: buildChangelogRows(this.actor)
    });
  }

  // Explicitly suppress the base sheet's own generic "drop any Item onto
  // the sheet" behavior. Our Powers tab zones wire their own dragover/drop
  // listeners in _onRender and call #onGenreDrop directly — if this isn't
  // overridden, the base class's own default drop handling can *also* fire
  // on the same native drop event, creating a second copy of the item.
  async _onDrop(event) {
    // intentionally empty
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    const root = this.element;
    const limited = this.#limitedOnly;
    const readOnly = !this.isEditable;

    // If the user dropped to Limited while the sheet was open, the other
    // parts are still in the DOM — clear them out.
    if (limited) {
      root?.querySelectorAll("[data-application-part]").forEach((el) => {
        if (el.dataset.applicationPart !== "header") el.remove();
      });
    }
    root?.classList.toggle("bcg-limited", limited);
    root?.classList.toggle("bcg-readonly", readOnly);

    const view = limited ? "limited" : "full";
    if (this.#view !== view) {
      const first = this.#view === null;
      this.#view = view;
      if (limited) this.setPosition({ height: "auto" });
      else if (!first) this.setPosition({ height: 920 });
    }
    if (readOnly) this.#lockDown();
    if (limited) return; // nothing else on the page to wire up

    this.#applyTab();
    // <details data-keep="x"> sections remember whether they were open.
    this.element?.querySelectorAll("details[data-keep]").forEach((det) => {
      const key = det.dataset.keep;
      const defOpen = det.hasAttribute("data-default-open");
      det.open = defOpen ? !this.#closed.has(key) : this.#open.has(key);
      det.addEventListener("toggle", () => {
        if (defOpen) { if (det.open) this.#closed.delete(key); else this.#closed.add(key); }
        else if (det.open) this.#open.add(key); else this.#open.delete(key);
      });
    });
    this.#reorder.reset(); // the DOM was just rebuilt; any drag in flight is gone
    this.element?.querySelectorAll("[data-thr-field]").forEach((el) => {
      if (el.dataset.bcgWired === "1") return;
      el.dataset.bcgWired = "1";
      el.addEventListener("change", this.#onThresholdChange.bind(this));
    });
    this.element?.querySelectorAll("[data-genre-drop]").forEach((zone) => {
      this.#wireDropZone(zone, this.#onGenreDrop.bind(this));
    });
    this.element?.querySelectorAll("[data-upgrade-drop]").forEach((zone) => {
      this.#wireDropZone(zone, this.#onUpgradeDrop.bind(this));
    });
    this.element?.querySelectorAll("[data-weapon-drop]").forEach((zone) => {
      this.#wireDropZone(zone, this.#onWeaponDrop.bind(this));
    });
    this.#reorder.wireCards();
  }

  /**
   * Observer view: every field disabled, every control that writes or rolls
   * hidden. Tabs, collapsibles and "open this item" stay live. (Handlers
   * refuse for non-editors too — see ownerOnly().)
   */
  #lockDown() {
    const root = this.element;
    if (!root) return;
    root.querySelectorAll("input, select, textarea").forEach((el) => { el.disabled = true; });
    root.querySelectorAll("[data-action]").forEach((el) => {
      const action = el.dataset.action;
      if (WRITE_ACTIONS.has(action) && !WRITE_ACTIONS_KEEP_VISIBLE.has(action)) el.classList.add("bcg-ro-hidden");
    });
  }

  #wireDropZone(zone, handler) {
    this.#reorder.wireZone(zone, handler);
  }

  #applyTab() {
    const root = this.element;
    if (!root) return;
    root.querySelectorAll("[data-tab-panel]").forEach((el) =>
      el.classList.toggle("active", el.dataset.tabPanel === this.#tab));
    root.querySelectorAll("[data-action='bcgTab']").forEach((el) =>
      el.classList.toggle("active", el.dataset.tab === this.#tab));
  }

  static async #onRunDefaultImport(event, target) {
    if (!this.isEditable) return;
    target.disabled = true;
    try {
      await runDefaultImport(this.actor);
    } finally {
      target.disabled = false;
    }
  }

  static async #onImportDefaultWeapons(event, target) {
    if (!this.isEditable) return;
    target.disabled = true;
    try { await runDefaultImport(this.actor, { only: "weapons" }); } finally { target.disabled = false; }
  }

  static async #onImportDefaultPowers(event, target) {
    if (!this.isEditable) return;
    target.disabled = true;
    try { await runDefaultImport(this.actor, { only: "powers" }); } finally { target.disabled = false; }
  }

  /** "Use Effect N" button on an External Area upgrade: spends that effect's Energy cost. */
  static async #onUseEffect(event, target) {
    const item = this.actor.items.get(target.dataset.itemId);
    if (!item) return;
    const actor = this.actor;
    const n = target.dataset.effect === "2" ? 2 : 1;
    const cost = num(n === 2 ? item.system.effectCost2 : item.system.effectCost1);
    const DV2 = foundry.applications?.api?.DialogV2;
    if (!DV2) return spendEnergy(actor, cost);
    const cur = derive(readData(actor)).energyCur;
    const d = readData(actor);
    const mech = d.info.mechName?.trim() || actor.name;
    const upName = nameFields(item).displayName;
    const short = cost > cur;
    const content = `
      <div class="bcg-fx-form" data-mech="${escapeHtml(mech)}" data-up="${escapeHtml(upName)}" data-n="${n}" data-cost="${cost}"
           style="display:flex; flex-direction:column; gap:.5rem;">
        <div>Use <b>Effect ${n}</b> of <b>${escapeHtml(upName)}</b> for <b>${cost} Energy</b>?</div>
        <div style="font-size:.8rem; ${short ? "color:#ffe600;" : "opacity:.85;"}">
          ${short ? `<span class="bcg-adv-warn">!</span> Not enough Energy: ${cur} available. Energy will drop to 0.` : `Energy: ${cur} \u2192 ${cur - cost} after this`}
        </div>
        <div style="border-top:1px solid var(--bcg-border, #5a5f68); padding-top:.4rem; display:flex; flex-direction:column; gap:.3rem;">
          <label><input type="checkbox" id="bcgFxChat"/> Send to Chat</label>
          <label id="bcgFxToRow" style="display:none;">Send To:
            <select id="bcgFxTo">
              <option value="public" selected>Everyone</option>
              <option value="gm">GM Only</option>
              <option value="self">Only You</option>
            </select>
          </label>
          <div id="bcgFxMsg" style="display:none; font-size:.8rem; font-style:italic; opacity:.85;"></div>
        </div>
      </div>`;
    const result = await DV2.wait({
      window: { title: `Use Effect ${n}: ${upName} (${item.system.subcategory === "active-defense" ? "Active Defense" : "External Upgrade"})` },
      classes: ["bcg-dialog"],
      position: { width: 420 },
      content,
      render: (event, dialog) => {
        const root = (dialog?.element ?? event?.target?.element)?.querySelector?.(".bcg-fx-form");
        if (root) refreshEffectForm(root);
      },
      buttons: [
        { action: "use", label: "Use Effect", default: true, callback: (event, button) => {
            const form = button.form ?? button.closest("form");
            return { chat: !!form?.querySelector("#bcgFxChat")?.checked, to: form?.querySelector("#bcgFxTo")?.value ?? "public" };
        }},
        { action: "cancel", label: "Cancel" }
      ],
      rejectClose: false
    });
    if (!result || typeof result !== "object") return;
    const ok = await spendEnergy(actor, cost, `${upName}, Effect ${n}`, { confirmed: true });
    if (!ok || !result.chat) return;
    let whisper = null;
    if (result.to === "gm") whisper = ChatMessage.getWhisperRecipients("GM").map((u) => u.id);
    else if (result.to === "self") whisper = [game.user.id];
    await postPowerToChat(actor, item, { whisper, collapsible: true, usingLine: `<b>${escapeHtml(mech)}</b> is using Effect ${n} (${cost} Energy)` });
  }

  /** Ignore Maiming: asks why, then ignores maim effects until the start of this sheet's next turn. */
  static async #onToggleIgnoreMaim(event, target) {
    const actor = this.actor;
    if (actor.getFlag(MOD, "ignoreMaim")) {
      await actor.unsetFlag(MOD, "ignoreMaim");
      ui.notifications?.info(`${actor.name}: maiming is no longer being ignored.`);
      return;
    }
    const DV2 = foundry.applications?.api?.DialogV2;
    if (!DV2) return ui.notifications.error("BCG: DialogV2 unavailable - Foundry v13+ required.");
    const result = await DV2.wait({
      window: { title: "Ignore Maiming" },
      classes: ["bcg-dialog"],
      position: { width: 440 },
      content: `
        <form style="display:flex; flex-direction:column; gap:0.5rem;">
          <label>Why are maims being ignored?
            <input type="text" id="bcgIgnoreReason" maxlength="120" style="width:100%;" autofocus/>
          </label>
          <label><input type="checkbox" id="bcgIgnoreBroadcast"/> Broadcast to chat</label>
          <p class="hint" style="margin:0;">Lasts until the beginning of this mech's next turn.</p>
        </form>`,
      buttons: [
        { action: "ok", label: "Ignore Maiming", default: true, callback: (event, button) => {
            const form = button.form ?? button.closest("form");
            return {
              reason: String(form?.querySelector("#bcgIgnoreReason")?.value ?? "").trim(),
              broadcast: !!form?.querySelector("#bcgIgnoreBroadcast")?.checked
            };
        }},
        { action: "cancel", label: "Cancel" }
      ],
      rejectClose: false
    });
    if (!result || typeof result !== "object") return;

    // Granted while it isn't this sheet's turn: it should still be in effect
    // through the coming turn, so the next turn-start leaves it alone once.
    await actor.setFlag(MOD, "ignoreMaim", { reason: result.reason, skipNext: isOffTurnInCombat(actor) });

    if (result.broadcast) {
      const d = readData(actor);
      const mechLabel = d.info.mechName?.trim() || actor.name;
      const pilotLabel = d.info.pilot?.trim();
      await ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor }),
        content: `<b>${escapeHtml(mechLabel)}${pilotLabel ? ` / ${escapeHtml(pilotLabel)}` : ""}</b> ignores maiming until the beginning of their next turn.`
          + (result.reason ? `<br><i>${escapeHtml(result.reason)}</i>` : "")
      });
    }
  }

  /**
   * GM-only clean slate: removes everything this module has stored on the
   * actor (its whole flag namespace — sheet data, changelog, Ignore Maiming,
   * anything else), and optionally the BCG items too. Nothing outside this
   * module's namespace is touched, so GURPS / GCS data on the actor stays.
   */
  static async #onWipeBcgData(event, target) {
    if (!game.user.isGM) return ui.notifications?.warn("BCG: only a GM can wipe BCG data.");
    const actor = this.actor;
    const bcgTypes = [GENRE_POWER_TYPE, SPECIAL_POWER_TYPE, BOSS_POWER_TYPE, MECH_UPGRADE_TYPE, MECH_WEAPON_TYPE];
    const bcgItems = actor.items.filter((i) => bcgTypes.includes(i.type));
    const DV2 = foundry.applications?.api?.DialogV2;
    if (!DV2) return ui.notifications.error("BCG: DialogV2 unavailable - Foundry v13+ required.");
    const result = await DV2.wait({
      window: { title: "Wipe BCG Data" },
      classes: ["bcg-dialog"],
      position: { width: 460 },
      content: `
        <form style="display:flex; flex-direction:column; gap:0.6rem;">
          <p>This clears <b>all BCG sheet data</b> stored on <b>${escapeHtml(actor.name)}</b>: stats, thresholds and maims, Energy, notes, the changelog, and anything else this module saved. GURPS and other modules' data on the actor is left alone. This can't be undone.</p>
          <label><input type="checkbox" id="bcgWipeItems"/> Also delete this actor's BCG items (${bcgItems.length}: powers, upgrades, weapons)</label>
        </form>`,
      buttons: [
        { action: "wipe", label: "Wipe BCG Data", default: false, callback: (event, button) => {
            const form = button.form ?? button.closest("form");
            return { items: !!form?.querySelector("#bcgWipeItems")?.checked };
        }},
        { action: "cancel", label: "Cancel", default: true }
      ],
      rejectClose: false
    });
    if (!result || typeof result !== "object") return;

    // Items first (quietly - the changelog is about to go anyway), flags last
    // so nothing writes new BCG data back after the wipe.
    if (result.items && bcgItems.length) {
      await withChangelogSuppressed(actor, () => actor.deleteEmbeddedDocuments("Item", bcgItems.map((i) => i.id)));
    }
    await actor.update({ [`flags.-=${MOD}`]: null });
    ui.notifications?.info(`BCG: wiped BCG data on ${actor.name}${result.items ? ` and deleted ${bcgItems.length} BCG item(s)` : ""}.`);
  }

  static async #onClearChangelog(event, target) {
    if (!this.isEditable) return;
    const DV2 = foundry.applications?.api?.DialogV2;
    const ok = await DV2?.confirm({
      window: { title: "Clear Changelog" },
      classes: ["bcg-dialog", "bcg-danger"],
      content: `<p>Clear the entire changelog for <b>${escapeHtml(this.actor.name)}</b>? This can't be undone.</p>`,
      rejectClose: false
    });
    if (!ok) return;
    await clearChangelog(this.actor);
  }

  static async #onOpenCompendium(event, target) {
    event.preventDefault();
    await openModuleCompendium();
  }

  static #onTab(event, target) {
    event.preventDefault();
    this.#tab = target.dataset.tab;
    this.#applyTab();
  }

  static #onViewUpgradeInTab(event, target) {
    event.preventDefault();
    const itemId = target.dataset.itemId;
    this.#tab = "upgrades";
    this.#applyTab();
    const card = this.element?.querySelector(`[data-action="editMechUpgrade"][data-item-id="${itemId}"]`)?.closest(".bcg-power-card");
    if (card) {
      card.scrollIntoView({ behavior: "smooth", block: "center" });
      card.classList.add("bcg-flash");
      setTimeout(() => card.classList.remove("bcg-flash"), 1200);
    }
  }

  async #onThresholdChange(event) {
    if (!this.isEditable) return;
    const el = event.currentTarget;
    const i = Number(el.dataset.thrIndex);
    const field = el.dataset.thrField;
    const d = readData(this.actor);
    if (!d.thresholds[i]) return;
    d.thresholds[i][field] = (field === "cur")
      ? (el.value === "" ? null : num(el.value))
      : el.value;
    await this.actor.setFlag(MOD, FLAG, d);
    this.render();
  }

  static async #onAddRow(event, target) {
    const d = readData(this.actor);
    const list = target.dataset.list;
    if (list === "weapons") d.weapons.push({ name: "New Weapon", mp: 0, keywords: "", maxRange: "", area: "none" });
    else if (list === "upgrades") d.upgrades.push({ name: "New Upgrade", kind: target.dataset.kind ?? "external", area: "none", activeDefense: false, effect: "", mp: 0 });
    await this.actor.setFlag(MOD, FLAG, d);
    this.render();
  }

  static async #onDelRow(event, target) {
    const d = readData(this.actor);
    const i = Number(target.dataset.index);
    const list = target.dataset.list;
    if (list === "weapons") d.weapons.splice(i, 1);
    else if (list === "upgrades") d.upgrades.splice(i, 1);
    await this.actor.setFlag(MOD, FLAG, d);
    this.render();
  }

  static async #onResetHP(event, target) {
    const d = readData(this.actor);
    const keepMaims = target.dataset.keepMaims === "true";
    d.thresholds = d.thresholds.map((t) => ({ cur: null, maim: keepMaims ? (t.maim ?? "none") : "none" }));
    await this.actor.setFlag(MOD, FLAG, d);
    this.render();
    ui.notifications?.info(`${this.actor.name}: armor layers restored to full${keepMaims ? "" : " and maims cleared"}.`);
  }

  /** Current / max HP of each threshold layer, Layer 1 first. */
  static #layerState(actor) {
    const d = readData(actor);
    const calc = derive(d);
    return { d, calc, curs: calc.layers.map((l) => l.cur), max: calc.layerMax };
  }

  /** Saves new layer HP (keeping each layer's maim). A full layer is stored as null = "full", like Reset HP. */
  static async #saveLayerHp(actor, curs) {
    const { d, max } = BCGCharacterSheet.#layerState(actor);
    const thresholds = d.thresholds.map((t, i) => ({ cur: curs[i] >= max ? null : curs[i], maim: t.maim ?? "none" }));
    await actor.update({ [`flags.${MOD}.${FLAG}.thresholds`]: thresholds });
  }

  /** Apply Damage: damage runs Layer 1 -> 4, optionally halved/doubled between layers. */
  static async #onApplyDamage(event, target) {
    const actor = this.actor;
    const DV2 = foundry.applications?.api?.DialogV2;
    if (!DV2) return ui.notifications.error("BCG: DialogV2 unavailable - Foundry v13+ required.");
    const { calc, curs, max } = BCGCharacterSheet.#layerState(actor);
    const defense = calc.defense;

    const applyOrder = actor.getFlag(MOD, "damageOrder") === "down" ? "down" : "up";
    const content = `
      <div class="bcg-dmg-form" data-mode="damage" data-actor-uuid="${actor.uuid}" data-curs="${curs.join(",")}" data-max="${max}" style="display:flex; flex-direction:column; gap:.5rem;">
        <div class="bcg-dlg-row">
          <label for="bcgDmg">Damage:</label><span class="bcg-step"><button type="button" class="bcg-dlg-step-down" data-target="bcgDmg" title="-1">&minus;</button><input type="number" id="bcgDmg" value="0" min="0"/><button type="button" class="bcg-dlg-step-up" data-target="bcgDmg" title="+1">+</button></span>
        </div>
        <label><input type="checkbox" id="bcgHalved" class="bcg-dmg-mode"/> Damage is Halved through Layers</label>
        <label><input type="checkbox" id="bcgDoubled" class="bcg-dmg-mode"/> Damage is Doubled through Layers</label>
        <div class="bcg-dlg-box">
          <b class="bcg-dlg-box-title">Estimate from an attack roll (optional)</b>
          <div class="bcg-dlg-row">
            <button type="button" class="bcg-dmg-lastroll">Use last dice result</button>
            <label for="bcgAtkRoll">Roll:</label><span class="bcg-step"><button type="button" class="bcg-dlg-step-down" data-target="bcgAtkRoll" title="-1">&minus;</button><input type="number" id="bcgAtkRoll" value=""/><button type="button" class="bcg-dlg-step-up" data-target="bcgAtkRoll" title="+1">+</button></span>
          </div>
          <div class="bcg-dlg-row">
            <label for="bcgDef">Defense:</label><span class="bcg-step"><button type="button" class="bcg-dlg-step-down" data-target="bcgDef" title="-1">&minus;</button><input type="number" id="bcgDef" value="${defense}"/><button type="button" class="bcg-dlg-step-up" data-target="bcgDef" title="+1">+</button></span>
            ${setStatButtonHtml("bcgDef", defense, "Set to Defense Stat")}
          </div>
          <div class="bcg-dlg-row">
            <label for="bcgAD">Active Defense bonus:</label><span class="bcg-step"><button type="button" class="bcg-dlg-step-down" data-target="bcgAD" title="-1">&minus;</button><input type="number" id="bcgAD" value="0"/><button type="button" class="bcg-dlg-step-up" data-target="bcgAD" title="+1">+</button></span>
          </div>
          <div id="bcgEstimate" class="bcg-dlg-info">Enter or pull an attack roll to estimate damage. You can still type the damage yourself.</div>
          <div class="bcg-dlg-row">
            <label>Send To:
              <select id="bcgChatTo">
                <option value="public" selected>Everyone</option>
                <option value="gm">GM Only</option>
                <option value="self">Only You</option>
              </select>
            </label>
            <button type="button" class="bcg-dmg-send">Send to Chat</button>
          </div>
        </div>
        <div id="bcgDmgPreview" style="font-size:.8rem; min-height:2.4em;"></div>
        <details>
          <summary style="cursor:pointer;">Order</summary>
          <select id="bcgOrder" style="margin-top:.3rem;">
            <option value="up" ${applyOrder === "up" ? "selected" : ""}>Layer 1 &rarr; Layer 4</option>
            <option value="down" ${applyOrder === "down" ? "selected" : ""}>Layer 4 &rarr; Layer 1</option>
          </select>
        </details>
      </div>`;

    const result = await DV2.wait({
      window: { title: "Apply Damage" },
      classes: ["bcg-dialog"],
      position: { width: 540 },
      content,
      render: (event, dialog) => {
        const root = (dialog?.element ?? event?.target?.element)?.querySelector?.(".bcg-dmg-form");
        if (root) refreshDamageForm(root, null);
      },
      buttons: [
        { action: "apply", label: "Apply Damage", default: true, callback: (event, button) => {
            const form = button.form ?? button.closest("form");
            return {
              damage: Math.floor(Number(form?.querySelector("#bcgDmg")?.value) || 0),
              halved: !!form?.querySelector("#bcgHalved")?.checked,
              doubled: !!form?.querySelector("#bcgDoubled")?.checked,
              order: form?.querySelector("#bcgOrder")?.value === "down" ? "down" : "up"
            };
        }},
        { action: "cancel", label: "Cancel" }
      ],
      rejectClose: false
    });
    if (!result || typeof result !== "object" || !(result.damage > 0)) return;

    // Re-read right before applying in case HP changed while the box was open.
    const fresh = BCGCharacterSheet.#layerState(actor);
    const order = result.order === "down" ? [3, 2, 1, 0] : [0, 1, 2, 3];
    await actor.setFlag(MOD, "damageOrder", result.order === "down" ? "down" : "up");
    const res = applyDamage(fresh.curs, result.damage, { halved: result.halved, doubled: result.doubled, order });
    await BCGCharacterSheet.#saveLayerHp(actor, res.curs);
    await actor.setFlag(MOD, "lastDamage", {
      damage: result.damage, overflow: res.overflow, at: Date.now(),
      entries: res.lost.map((n, i) => n ? { n: i + 1, before: fresh.curs[i], after: res.curs[i] } : null).filter(Boolean)
    });
    this.render();

    const parts = res.lost.map((n, i) => n ? `L${i + 1} -${n}` : null).filter(Boolean);
    let msg = `${actor.name} takes ${result.damage} damage${result.halved ? " (halved through layers)" : ""}${result.doubled ? " (doubled through layers)" : ""}${result.order === "down" ? " (Layer 4 \u2192 1)" : ""}: ${parts.join(", ") || "no layer HP left to lose"}.`;
    if (res.breached.length) msg += ` Layer ${res.breached.map((i) => i + 1).join(", ")} breached.`;
    if (res.overflow > 0) msg += ` ${res.overflow} damage passed all four layers.`;
    ui.notifications?.info(msg);
  }

  /** Heal Damage: repairs layer HP, Layer 1 -> 4 by default (or Layer 4 -> 1). Maims are not cleared. */
  static async #onHealDamage(event, target) {
    const actor = this.actor;
    const DV2 = foundry.applications?.api?.DialogV2;
    if (!DV2) return ui.notifications.error("BCG: DialogV2 unavailable - Foundry v13+ required.");
    const { curs, max } = BCGCharacterSheet.#layerState(actor);
    // Healing defaults to the opposite of the last Apply Damage order (Layer 4 -> 1 by default).
    const healOrder = actor.getFlag(MOD, "damageOrder") === "down" ? "up" : "down";
    const content = `
      <div class="bcg-dmg-form" data-mode="heal" data-curs="${curs.join(",")}" data-max="${max}" style="display:flex; flex-direction:column; gap:.5rem;">
        <div style="display:flex; align-items:center; gap:.4rem;">
          <label for="bcgHeal">Repair:</label><span class="bcg-step"><button type="button" class="bcg-dlg-step-down" data-target="bcgHeal" title="-1">&minus;</button><input type="number" id="bcgHeal" value="0" min="0"/><button type="button" class="bcg-dlg-step-up" data-target="bcgHeal" title="+1">+</button></span>
        </div>
        <div id="bcgDmgPreview" style="font-size:.8rem; min-height:2.4em;"></div>
        <details>
          <summary style="cursor:pointer;">Order</summary>
          <select id="bcgOrder" style="margin-top:.3rem;">
            <option value="up" ${healOrder === "up" ? "selected" : ""}>Layer 1 &rarr; Layer 4</option>
            <option value="down" ${healOrder === "down" ? "selected" : ""}>Layer 4 &rarr; Layer 1</option>
          </select>
        </details>
      </div>`;
    const result = await DV2.wait({
      window: { title: "Heal Damage" },
      classes: ["bcg-dialog"],
      position: { width: 380 },
      content,
      render: (event, dialog) => {
        const root = (dialog?.element ?? event?.target?.element)?.querySelector?.(".bcg-dmg-form");
        if (root) refreshDamageForm(root, null);
      },
      buttons: [
        { action: "heal", label: "Heal Damage", default: true, callback: (event, button) => {
            const form = button.form ?? button.closest("form");
            return {
              amount: Math.floor(Number(form?.querySelector("#bcgHeal")?.value) || 0),
              order: form?.querySelector("#bcgOrder")?.value === "down" ? "down" : "up"
            };
        }},
        { action: "cancel", label: "Cancel" }
      ],
      rejectClose: false
    });
    if (!result || typeof result !== "object" || !(result.amount > 0)) return;

    const fresh = BCGCharacterSheet.#layerState(actor);
    const order = result.order === "down" ? [3, 2, 1, 0] : [0, 1, 2, 3];
    const res = healLayers(fresh.curs, fresh.curs.map(() => fresh.max), result.amount, order);
    await BCGCharacterSheet.#saveLayerHp(actor, res.curs);
    this.render();

    const parts = res.gained.map((n, i) => n ? `L${i + 1} +${n}` : null).filter(Boolean);
    let msg = `${actor.name} repairs ${result.amount - res.unused}: ${parts.join(", ") || "all layers already full"}.`;
    if (res.unused > 0 && parts.length) msg += ` ${res.unused} unused.`;
    ui.notifications?.info(msg);
  }

  /** Mech tab -/+ beside Value and Bonus. Value never goes below 0; Bonus can. */
  static async #onStepStat(event, target) {
    const key = target.dataset.key;
    const field = target.dataset.field === "b" ? "b" : "v";
    if (!STAT_KEYS.includes(key)) return;
    const delta = Math.trunc(num(target.dataset.delta)) || 0;
    const d = readData(this.actor);
    let next = Math.trunc(num(d.stats?.[key]?.[field])) + delta;
    if (field === "v") next = Math.max(0, next);
    await this.actor.update({ [`flags.${MOD}.${FLAG}.stats.${key}.${field}`]: next });
  }

  /** Effect button on a card: shows the item's full Effect text. Read-only, so viewers can use it too. */
  static async #onShowEffect(event, target) {
    const item = this.actor.items.get(target.dataset.itemId);
    if (!item) return;
    const DV2 = foundry.applications?.api?.DialogV2;
    const name = nameFields(item).displayName;
    const body = item.system.effect ? String(item.system.effect) : "<p><i>No effect text.</i></p>";
    if (!DV2) return;
    await DV2.wait({
      window: { title: `Effect: ${name}` },
      classes: ["bcg-dialog"],
      position: { width: 480 },
      content: `<div class="bcg-effect-view" style="max-height:60vh; overflow-y:auto; line-height:1.45;">${body}</div>`,
      buttons: [{ action: "close", label: "Close", default: true }],
      rejectClose: false
    });
  }

  /** Flavor Name button on a card: rename in a proper text box (blank = use the real name). */
  static async #onRenameItem(event, target) {
    const item = this.actor.items.get(target.dataset.itemId);
    if (!item) return;
    const DV2 = foundry.applications?.api?.DialogV2;
    if (!DV2) return;
    const cur = String(item.system.flavorName ?? "");
    const result = await DV2.wait({
      window: { title: `Flavor Name: ${item.name}` },
      classes: ["bcg-dialog"],
      position: { width: 420 },
      content: `
        <div style="display:flex; flex-direction:column; gap:.4rem;">
          <label>Flavor name <input type="text" id="bcgFlavor" value="${escapeHtml(cur)}" maxlength="80" placeholder="${escapeHtml(item.name)}" style="width:100%;" autofocus/></label>
          <div style="font-size:.8rem; opacity:.8;">Shown in place of <b>${escapeHtml(item.name)}</b>, with the real name small beside it. Leave blank to use the real name.</div>
        </div>`,
      buttons: [
        { action: "save", label: "Save", default: true, callback: (event, button) => {
            const form = button.form ?? button.closest("form");
            return { name: String(form?.querySelector("#bcgFlavor")?.value ?? "").trim() };
        }},
        { action: "clear", label: "Clear", callback: () => ({ name: "" }) },
        { action: "cancel", label: "Cancel" }
      ],
      rejectClose: false
    });
    if (!result || typeof result !== "object") return;
    await item.update({ "system.flavorName": result.name });
  }

  /** Strip +/- buttons: nudges Energy: Current by one (never below 0). */
  static async #onAdjustEnergy(event, target) {
    const delta = Math.trunc(num(target.dataset.delta)) || 0;
    const cur = derive(readData(this.actor)).energyCur;
    await this.actor.update({ [`flags.${MOD}.${FLAG}.info.energyCurrent`]: Math.max(0, cur + delta) });
  }

  /** Reload on a spent one-shot weapon: clears Expended. */
  static async #onReloadWeapon(event, target) {
    const item = this.actor.items.get(target.dataset.itemId);
    if (!item) return;
    await item.update({ "system.expended": false });
    ui.notifications?.info(`${this.actor.name}: ${item.name} reloaded.`);
  }

  /** Last Damage Received > Undo: gives back what that hit took (capped at each layer's max). */
  static async #onUndoDamage(event, target) {
    const actor = this.actor;
    const ld = actor.getFlag(MOD, "lastDamage");
    if (!ld) return;
    const { curs, max } = BCGCharacterSheet.#layerState(actor);
    const next = [...curs];
    for (const e of ld.entries ?? []) {
      const i = e.n - 1;
      if (i >= 0 && i < next.length) next[i] = Math.min(max, next[i] + (num(e.before) - num(e.after)));
    }
    await BCGCharacterSheet.#saveLayerHp(actor, next);
    await actor.unsetFlag(MOD, "lastDamage");
    this.render();
    ui.notifications?.info(`${actor.name}: last damage (${ld.damage}) undone.`);
  }

  /** Current / max / label of "gp" (Genre Points) or "extra" (the renameable second resource). */
  static #resourceInfo(actor, key) {
    const d = readData(actor);
    if (key === "extra") {
      return { key, path: "info.extraCurrent", name: extraPowersName(), cur: Math.trunc(num(d.info.extraCurrent)), max: Math.max(0, Math.trunc(num(d.info.extraMax))) };
    }
    return { key: "gp", path: "info.genreCurrent", name: "Genre Points", cur: Math.trunc(num(d.info.genreCurrent)), max: Math.max(0, Math.trunc(num(d.info.powerLevel))) };
  }

  static async #setResource(actor, key, value) {
    const r = BCGCharacterSheet.#resourceInfo(actor, key);
    await actor.update({ [`flags.${MOD}.${FLAG}.${r.path}`]: Math.trunc(value) });
    return { ...r, cur: Math.trunc(value) };
  }

  /** Reset button: back to the resource's max (Power Level for Genre Points). */
  static async #onResetResource(event, target) {
    const key = target.dataset.resource === "extra" ? "extra" : "gp";
    const r = BCGCharacterSheet.#resourceInfo(this.actor, key);
    await BCGCharacterSheet.#setResource(this.actor, key, r.max);
    ui.notifications?.info(`${this.actor.name}: ${r.name} reset to ${r.max}.`);
  }

  /** Change button: add or subtract an amount without using a power. */
  static async #onChangeResource(event, target) {
    const key = target.dataset.resource === "extra" ? "extra" : "gp";
    const r = BCGCharacterSheet.#resourceInfo(this.actor, key);
    const DV2 = foundry.applications?.api?.DialogV2;
    if (!DV2) return ui.notifications.error("BCG: DialogV2 unavailable - Foundry v13+ required.");
    const cb = (mode) => (event, button) => {
      const form = button.form ?? button.closest("form");
      return { mode, amount: Math.abs(Math.trunc(Number(form?.querySelector("#bcgChAmt")?.value) || 0)) };
    };
    const result = await DV2.wait({
      window: { title: `Change ${r.name}` },
      classes: ["bcg-dialog"],
      position: { width: 380 },
      content: `
        <div class="bcg-ch-form" data-cur="${r.cur}" data-max="${r.max}" data-name="${escapeHtml(r.name)}" style="display:flex; flex-direction:column; gap:.5rem;">
          <div style="display:flex; align-items:center; gap:.4rem;">
            <label for="bcgChAmt">Amount:</label><span class="bcg-step"><button type="button" class="bcg-dlg-step-down" data-target="bcgChAmt" title="-1">&minus;</button><input type="number" id="bcgChAmt" value="1" min="0"/><button type="button" class="bcg-dlg-step-up" data-target="bcgChAmt" title="+1">+</button></span>
          </div>
          <div id="bcgChInfo" style="font-size:.8rem; opacity:.85;"></div>
        </div>`,
      render: (event, dialog) => {
        const root = (dialog?.element ?? event?.target?.element)?.querySelector?.(".bcg-ch-form");
        if (root) refreshChangeForm(root);
      },
      buttons: [
        { action: "add", label: "Add", default: true, callback: cb("add") },
        { action: "sub", label: "Subtract", callback: cb("sub") },
        { action: "cancel", label: "Cancel" }
      ],
      rejectClose: false
    });
    if (!result || typeof result !== "object" || !(result.amount > 0)) return;
    const next = r.cur + (result.mode === "sub" ? -result.amount : result.amount);
    await BCGCharacterSheet.#setResource(this.actor, key, next);
    ui.notifications?.info(`${this.actor.name}: ${r.name} ${result.mode === "sub" ? "-" : "+"}${result.amount}, now ${next}.`);
  }

  /** Use Power: asks which resource and how much, optionally announces it, then spends it. */
  static async #onUsePower(event, target) {
    const actor = this.actor;
    const item = actor.items.get(target.dataset.itemId);
    if (!item) return;
    const section = target.dataset.section;
    const DV2 = foundry.applications?.api?.DialogV2;
    if (!DV2) return ui.notifications.error("BCG: DialogV2 unavailable - Foundry v13+ required.");

    const gp = BCGCharacterSheet.#resourceInfo(actor, "gp");
    const extra = BCGCharacterSheet.#resourceInfo(actor, "extra");
    const defRes = section === "special" ? "extra" : "gp";
    const defAmt = section === "boss" ? 0 : 1;
    const d = readData(actor);
    const mech = d.info.mechName?.trim() || actor.name;
    const powerName = nameFields(item).displayName;

    const content = `
      <div class="bcg-pw-form" data-gp="${gp.cur}" data-gp-max="${gp.max}" data-extra="${extra.cur}" data-extra-max="${extra.max}"
           data-gp-name="${escapeHtml(gp.name)}" data-extra-name="${escapeHtml(extra.name)}" data-mech="${escapeHtml(mech)}" data-power="${escapeHtml(powerName)}"
           style="display:flex; flex-direction:column; gap:.5rem;">
        <label>What resource?
          <select id="bcgPwRes" style="width:100%;">
            <option value="gp" ${defRes === "gp" ? "selected" : ""}>${escapeHtml(gp.name)}</option>
            <option value="extra" ${defRes === "extra" ? "selected" : ""}>${escapeHtml(extra.name)}</option>
          </select>
        </label>
        <div style="display:flex; align-items:center; gap:.4rem;">
          <label for="bcgPwAmt">How much?</label><span class="bcg-step"><button type="button" class="bcg-dlg-step-down" data-target="bcgPwAmt" title="-1">&minus;</button><input type="number" id="bcgPwAmt" value="${defAmt}"/><button type="button" class="bcg-dlg-step-up" data-target="bcgPwAmt" title="+1">+</button></span>
          <span id="bcgPwWarn" class="bcg-adv-warn" style="display:none;" title="Not enough of this resource">!</span>
        </div>
        <div id="bcgPwBal" style="font-size:.8rem; opacity:.85;"></div>
        <div style="border-top:1px solid var(--bcg-border, #5a5f68); padding-top:.4rem; display:flex; flex-direction:column; gap:.3rem;">
          <label><input type="checkbox" id="bcgPwChat"/> Send to Chat</label>
          <label id="bcgPwToRow" style="display:none;">Send To:
            <select id="bcgPwTo">
              <option value="public" selected>Everyone</option>
              <option value="gm">GM Only</option>
              <option value="self">Only You</option>
            </select>
          </label>
          <div id="bcgPwMsg" style="display:none; font-size:.8rem; font-style:italic; opacity:.85;"></div>
        </div>
      </div>`;

    const result = await DV2.wait({
      window: { title: `Use Power: ${powerName} (${({ loadout: "Default / Alternate Powers", general: "Genre Powers", special: "Special", boss: "Boss Abilities" })[section] ?? "Powers"})` },
      classes: ["bcg-dialog"],
      position: { width: 420 },
      content,
      render: (event, dialog) => {
        const root = (dialog?.element ?? event?.target?.element)?.querySelector?.(".bcg-pw-form");
        if (root) refreshPowerForm(root);
      },
      buttons: [
        { action: "use", label: "Use Power", default: true, callback: (event, button) => {
            const form = button.form ?? button.closest("form");
            return {
              resource: form?.querySelector("#bcgPwRes")?.value === "extra" ? "extra" : "gp",
              amount: Math.trunc(Number(form?.querySelector("#bcgPwAmt")?.value) || 0),
              chat: !!form?.querySelector("#bcgPwChat")?.checked,
              to: form?.querySelector("#bcgPwTo")?.value ?? "public"
            };
        }},
        { action: "cancel", label: "Cancel" }
      ],
      rejectClose: false
    });
    if (!result || typeof result !== "object") return;

    const r = result.resource === "extra" ? extra : gp;
    if (result.amount !== 0) {
      const live = BCGCharacterSheet.#resourceInfo(actor, r.key);
      const next = live.cur - result.amount;
      await BCGCharacterSheet.#setResource(actor, r.key, next);
      ui.notifications?.info(`${actor.name}: ${powerName}, ${result.amount > 0 ? "-" : "+"}${Math.abs(result.amount)} ${r.name}, ${next} left.`);
    }
    if (result.chat) {
      let whisper = null;
      if (result.to === "gm") whisper = ChatMessage.getWhisperRecipients("GM").map((u) => u.id);
      else if (result.to === "self") whisper = [game.user.id];
      await postPowerToChat(actor, item, { whisper, collapsible: true, usingLine: `<b>${escapeHtml(mech)}</b> is using` });
    }
  }

  static async #onResetEnergy(event, target) {
    const d = readData(this.actor);
    d.info.energyCurrent = null;
    await this.actor.setFlag(MOD, FLAG, d);
    this.render();
    ui.notifications?.info(`${this.actor.name}: energy restored to full.`);
  }

  static async #onToggleBoosted(event, target) {
    const item = this.actor.items.get(target.dataset.itemId);
    if (!item) return;
    await item.update({ "system.boosted": target.checked });
  }

  static async #onEditImage(event, target) {
    const attr = target.dataset.edit || "img";
    const current = foundry.utils.getProperty(this.actor, attr);
    const FPClass = foundry.applications?.apps?.FilePicker?.implementation ?? foundry.applications?.apps?.FilePicker ?? globalThis.FilePicker;
    if (!FPClass) {
      ui.notifications?.error("BCG: FilePicker unavailable in this Foundry version.");
      return;
    }
    const fp = new FPClass({
      type: "image",
      current,
      callback: (path) => {
        this.actor.update({ [attr]: path });
      },
      top: this.position?.top ? this.position.top + 40 : null,
      left: this.position?.left ? this.position.left + 10 : null
    });
    return fp.browse();
  }

  static async #onRollWeapon(event, target) {
    const item = this.actor.items.get(target.dataset.itemId);
    if (!item) return;
    const maimedArea = weaponMaimBlock(this.actor, item);
    if (maimedArea) {
      ui.notifications?.warn(`${nameFields(item).displayName} is in a maimed area (${maimedArea}) and can't be used. Ignore Maiming or an active maim immunity lets it fire.`);
      return;
    }
    const d = readData(this.actor);
    const calc = derive(d);
    const weaponTitle = String(item.system.flavorName ?? "").trim() || item.name || "Weapon";
    const systemsTotal = num(d.stats.systems?.v) + num(d.stats.systems?.b);
    const mightTotal = calc.statRows.find((s) => s.key === "might")?.total ?? 0;
    const systemsMultiplier = this.actor.items
      .filter((i) => i.type === MECH_UPGRADE_TYPE)
      .reduce((mult, i) => Math.max(mult, num(i.system.rangeMultiplier) || 1), 1);
    const hasLongRange = effectiveWeaponKeywords(item).includes("long-range");
    const rangeLabel = item.system.rangeOverride?.trim() || calcWeaponRange(item.system.category, systemsTotal, {
      hasLongRange, systemsMultiplier, minRange: item.system.minRange, maxRange: item.system.maxRange, longRangeBase: item.system.longRangeBase,
      boosted: item.system.boosted, boostRangeBonus: item.system.boostRangeBonus, boostRangeFixed: item.system.boostRangeFixed
    }) || "—";
    const weaponCategoryLabel = WEAPON_CATEGORY_CHOICES[item.system.category] ?? "";
    const weaponCategoryColor = WEAPON_CATEGORY_COLORS[item.system.category] ?? null;
    const weaponCategoryHtml = weaponCategoryLabel
      ? (weaponCategoryColor ? `<span style="color:${weaponCategoryColor}; font-weight:bold;">${weaponCategoryLabel}</span>` : weaponCategoryLabel)
      : "";

    const effectiveKws = effectiveWeaponKeywords(item);
    const hasSpecialOneShot = effectiveKws.includes("one-shot-special");
    const energy = weaponEnergyCost(this.actor, item);
    const energyNote = energy.total
      ? `${energy.total}${energy.base && energy.boost ? ` (${energy.base} base + ${energy.boost} Boost)` : energy.boost ? " (Boost)" : ""}`
      : (energy.reactor ? "0 (Experimental Reactor)" : "None");

    const dialogContent = `
      <form style="display:flex; flex-direction:column; gap:0.5rem;">
        <div>
          <div><strong>Weapon:</strong> ${escapeHtml(weaponTitle)}</div>
          <div class="bcg-dlg-info">Energy cost: ${energyNote}</div>
        </div>
        <div class="bcg-dlg-row">
          <label for="bcgDiceInput">Dice Pool:</label><span class="bcg-step"><button type="button" class="bcg-dlg-dice-down" data-target="bcgDiceInput" title="-1">&minus;</button><input type="text" id="bcgDiceInput" value="1d10"/><button type="button" class="bcg-dlg-dice-up" data-target="bcgDiceInput" title="+1">+</button></span>
        </div>
        <div class="bcg-dlg-hint">(e.g., 1d10, 2d10, etc.)</div>
        <div class="bcg-dlg-row">
          <label for="bcgAdvDisadv">Advantage:</label>
          <select id="bcgAdvDisadv">
            <option value="none">None</option>
            <option value="adv">Advantage (keep highest)</option>
            <option value="dis">Disadvantage (keep lowest)</option>
          </select>
        </div>
        <div class="bcg-dlg-row">
          <label for="bcgMight">Might:</label><span class="bcg-step"><button type="button" class="bcg-dlg-step-down" data-target="bcgMight" title="-1">&minus;</button><input type="number" id="bcgMight" value="${mightTotal}"/><button type="button" class="bcg-dlg-step-up" data-target="bcgMight" title="+1">+</button></span>
          ${setStatButtonHtml("bcgMight", mightTotal, "Set to Might Stat")}
        </div>
        <div class="bcg-dlg-row">
          <label for="bcgTension">Tension:</label><span class="bcg-step"><button type="button" class="bcg-dlg-step-down" data-target="bcgTension" title="-1">&minus;</button><input type="number" id="bcgTension" value="0"/><button type="button" class="bcg-dlg-step-up" data-target="bcgTension" title="+1">+</button></span>
        </div>
        <div class="bcg-dlg-hint">Use Current Tension, if unsure consult Tension Counter or GM</div>
        <div class="bcg-dlg-row">
          <label for="bcgDroppedAdv">Dropped Advantages:</label><span class="bcg-step"><button type="button" class="bcg-dlg-step-down" data-target="bcgDroppedAdv" title="-1">&minus;</button><input type="number" id="bcgDroppedAdv" value="0"/><button type="button" class="bcg-dlg-step-up" data-target="bcgDroppedAdv" title="+1">+</button></span>
        </div>
        <div class="bcg-dlg-hint">List number of dropped advantages, this adds +2 per advantage</div>
        <div class="bcg-dlg-row">
          <label for="bcgOtherBonus">Other Bonus:</label><span class="bcg-step"><button type="button" class="bcg-dlg-step-down" data-target="bcgOtherBonus" title="-1">&minus;</button><input type="number" id="bcgOtherBonus" value="0"/><button type="button" class="bcg-dlg-step-up" data-target="bcgOtherBonus" title="+1">+</button></span>
          <input type="text" id="bcgOtherNote" class="bcg-dlg-note" placeholder="Where's it from?" maxlength="60"/>
        </div>
        ${hasSpecialOneShot ? `<div>
          <label title="Counts this attack as the weapon's One Shot special effect: marks it Expended and shows One Shot in the chat keywords">
            <input type="checkbox" id="bcgExpendSpecial"/> Expend Special Effect
          </label>
        </div>` : ""}
        <div>
          <label title="GM option: leave chosen details off the chat card">
            <input type="checkbox" id="bcgHideDetails" class="bcg-hide-toggle"/> Hide Weapon Details
          </label>
        </div>
        <details id="bcgHideList" style="display:none;">
          <summary style="cursor:pointer;">Details included in the roll (checked = left off)</summary>
          <div style="display:flex; flex-direction:column; gap:.2rem; margin-top:.3rem; padding-left:.5rem;">
            ${WEAPON_HIDE_OPTIONS.map(([key, label, dflt]) => `<label><input type="checkbox" class="bcg-hide-item" value="${key}" data-default="${dflt}"/> ${label}</label>`).join("")}
          </div>
        </details>
      </form>
    `;

    const sheet = this;


    // DialogV2 lives under foundry.applications.api (NOT foundry.applications).
    const DV2 = foundry.applications?.api?.DialogV2;
    if (!DV2) return ui.notifications.error("BCG: DialogV2 unavailable - Foundry v13+ required.");

    const result = await DV2.wait({
      window: { title: `Roll ${weaponTitle}` },
      classes: ["bcg-dialog"],
      position: { width: 540 },
      content: dialogContent,
      buttons: [
        { action: "roll", label: "Roll", default: true, callback: (event, button) => {
            const form = button.form ?? button.closest("form") ?? event.currentTarget?.closest("form");
            const g = (id, dflt) => {
              const el = form?.querySelector("#" + id);
              return el ? el.value : dflt;
            };
            return {
              pool: String(g("bcgDiceInput", "1d10")).trim() || "1d10",
              might: Number(g("bcgMight", 0)) || 0,
              tension: Number(g("bcgTension", 0)) || 0,
              adv: g("bcgAdvDisadv", "none"),
              dropped: Number(g("bcgDroppedAdv", 0)) || 0,
              other: Number(g("bcgOtherBonus", 0)) || 0,
              otherNote: String(g("bcgOtherNote", "")).trim(),
              expendSpecial: !!form?.querySelector("#bcgExpendSpecial")?.checked,
              hidden: form?.querySelector("#bcgHideDetails")?.checked
                ? [...form.querySelectorAll(".bcg-hide-item:checked")].map((el) => el.value)
                : []
            };
        }},
        { action: "cancel", label: "Cancel" }
      ],
      rejectClose: false
    });

    if (!result || typeof result !== "object") return;

    // Beam weapons spend Energy to fire (plus Boost Cost when Boosted).
    console.debug("BCG | weapon energy cost", { weapon: item.name, category: item.system.category, boosted: !!item.system.boosted, boostCost: item.system.boostCost, ...energy });
    if (!(await spendEnergy(this.actor, energy.total, energy.why))) return;

    // One Shot weapons are spent by attacking with them; a "One Shot - Special
    // Feature" weapon is spent only when the special effect was expended.
    const hasOneShot = effectiveKws.includes("one-shot");
    if ((hasOneShot || (hasSpecialOneShot && result.expendSpecial)) && !item.system.expended) {
      await item.update({ "system.expended": true });
    }
    // In chat the special-feature keyword shows as plain "One Shot", and only
    // when the special effect was expended.
    const chatKeys = [...new Set(effectiveKws.flatMap((k) => (k === "one-shot-special" ? (result.expendSpecial ? ["one-shot"] : []) : [k])))];
    const keywordLabelsForChat = weaponTraitLabels(item, chatKeys).join(", ");

    const m = /^\s*(\d+)\s*d\s*(\d+)\s*$/i.exec(result.pool);
    const count = m ? parseInt(m[1], 10) : 1;
    const sides = m ? parseInt(m[2], 10) : 10;

    // BCG: roll the pool as entered. Advantage keeps highest, disadvantage keeps lowest.
    let formula = `${count}d${sides}`;
    if (result.adv === "adv") formula += "kh";
    else if (result.adv === "dis") formula += "kl";

    const bonus = result.might + result.tension + (result.dropped * 2) + result.other;
    if (bonus > 0) formula += ` + ${bonus}`;
    else if (bonus < 0) formula += ` - ${Math.abs(bonus)}`;

    const roll = await new Roll(formula).evaluate();
    const hide = new Set(result.hidden ?? []);
    const parts = [];
    if (result.might) parts.push(`Might ${result.might}`);
    if (result.tension) parts.push(`Tension ${result.tension}`);
    if (result.dropped) parts.push(`Dropped Adv ${result.dropped} (+${result.dropped * 2})`);
    if (result.other) parts.push(`Other ${result.other > 0 ? "+" : ""}${result.other}${result.otherNote ? ` (${escapeHtml(result.otherNote)})` : ""}`);
    else if (result.otherNote) parts.push(`Note: ${escapeHtml(result.otherNote)}`);

    // BCG rule: odd damage total = defender's choice of maimed area,
    // even = attacker's choice.
    const isEven = roll.total % 2 === 0;
    const maimLine = `If this roll causes a maim, ${isEven ? "Attacker's" : "Defender's"} choice.`;
    const mechLabel = d.info.mechName?.trim() || sheet.actor.name;
    const pilotLabel = d.info.pilot?.trim();
    const idLine = `${mechLabel}${pilotLabel ? ` / ${pilotLabel}` : ""}`;

    // Each detail the GM ticked under "Hide Weapon Details" is left off.
    const titleBits = [];
    if (!hide.has("name")) titleBits.push(chatNameHtml(item));
    if (!hide.has("range") && rangeLabel) titleBits.push(`(Range ${rangeLabel})`);
    // Players tick Boosted on the sheet when boosting; GMs can hide it (on by default).
    if (item.system.boosted && !hide.has("boosted")) titleBits.push(`<em>[Boosted]</em>`);
    if (!hide.has("adv") && result.adv !== "none") titleBits.push(`<em>[${result.adv === "adv" ? "Advantage" : "Disadvantage"}]</em>`);
    const lines = [`<b>${idLine}</b>`];
    if (titleBits.length) lines.push(titleBits.join(" "));
    if (!hide.has("category") && weaponCategoryHtml) lines.push(`<i>${weaponCategoryHtml}</i>`);
    if (!hide.has("keywords") && keywordLabelsForChat) lines.push(`<i>${keywordLabelsForChat}</i>`);
    if (!hide.has("mods") && parts.length) lines.push(`<small>${parts.join(" &middot; ")}</small>`);
    if (!hide.has("maim")) lines.push(`<b>${maimLine}</b>`);
    if (!hide.has("effect") && item.system.effect) lines.push(`<details class="bcg-chat-card-details"><summary>Effect</summary><div class="bcg-chat-card-effect">${item.system.effect}</div></details>`);

    await roll.toMessage({
      speaker: ChatMessage.getSpeaker({ actor: sheet.actor }),
      flavor: lines.join("<br>")
    });
  }

  static async #onRollInitiative(event, target) {
    const d = readData(this.actor);
    const calc = derive(d);
    const speedTotal = calc.statRows.find((s) => s.key === "speed")?.total ?? 0;

    const dialogContent = `
      <form style="display:flex; flex-direction:column; gap:0.5rem;">
        <div>
          <label title="Certain upgrades give advantage on initiative rolls, such as Skirmisher Frame">
            <input type="checkbox" id="bcgInitAdv"/> I roll with advantage
          </label>
        </div>
        <div class="bcg-dlg-row">
          <label for="bcgInitSpeed">Speed:</label><span class="bcg-step"><button type="button" class="bcg-dlg-step-down" data-target="bcgInitSpeed" title="-1">&minus;</button><input type="number" id="bcgInitSpeed" value="${speedTotal}"/><button type="button" class="bcg-dlg-step-up" data-target="bcgInitSpeed" title="+1">+</button></span>
          ${setStatButtonHtml("bcgInitSpeed", speedTotal, "Set to Speed Stat")}
        </div>
      </form>
    `;

    const sheet = this;
    const DV2 = foundry.applications?.api?.DialogV2;
    if (!DV2) return ui.notifications.error("BCG: DialogV2 unavailable - Foundry v13+ required.");

    const result = await DV2.wait({
      window: { title: "Roll Initiative" },
      classes: ["bcg-dialog"],
      position: { width: 420 },
      content: dialogContent,
      buttons: [
        { action: "roll", label: "Roll", default: true, callback: (event, button) => {
            const form = button.form ?? button.closest("form") ?? event.currentTarget?.closest("form");
            const g = (id, dflt) => {
              const el = form?.querySelector("#" + id);
              return el ? el.value : dflt;
            };
            return {
              speed: Number(g("bcgInitSpeed", 0)) || 0,
              adv: form?.querySelector("#bcgInitAdv")?.checked ?? false
            };
        }},
        { action: "cancel", label: "Cancel" }
      ],
      rejectClose: false
    });

    if (!result || typeof result !== "object") return;

    // Initiative is always one d10; advantage means rolling twice as many
    // dice and keeping the highest.
    let formula = result.adv ? "2d10kh" : "1d10";
    if (result.speed > 0) formula += ` + ${result.speed}`;
    else if (result.speed < 0) formula += ` - ${Math.abs(result.speed)}`;

    const roll = await new Roll(formula).evaluate();
    const mechLabel = d.info.mechName?.trim() || sheet.actor.name;
    const pilotLabel = d.info.pilot?.trim();
    const idLine = `${mechLabel}${pilotLabel ? ` / ${pilotLabel}` : ""}`;

    await roll.toMessage({
      speaker: ChatMessage.getSpeaker({ actor: sheet.actor }),
      flavor: `<b>${idLine}</b><br><b>Initiative</b>`
            + (result.adv ? ` <em>[Advantage]</em>` : "")
            + (result.speed ? `<br><small>Speed ${result.speed}</small>` : "")
    });
  }

  /** Speed Check: 1d10 + the sheet's current Speed stat, no dialog. */
  static async #onRollSpeedCheck() {
    const d = readData(this.actor);
    const calc = derive(d);
    const speed = calc.statRows.find((s) => s.key === "speed")?.total ?? 0;
    let formula = "1d10";
    if (speed > 0) formula += ` + ${speed}`;
    else if (speed < 0) formula += ` - ${Math.abs(speed)}`;
    const roll = await new Roll(formula).evaluate();
    const mechLabel = d.info.mechName?.trim() || this.actor.name;
    const pilotLabel = d.info.pilot?.trim();
    const idLine = `${mechLabel}${pilotLabel ? ` / ${pilotLabel}` : ""}`;
    await roll.toMessage({
      speaker: ChatMessage.getSpeaker({ actor: this.actor }),
      flavor: `<b>${idLine}</b><br><b>Speed Check</b><br><small>Speed ${speed}</small>`
    });
  }

  // Fixed to layer position, per design: assumes layers are rolled top to
  // bottom, each claiming one new area. Layer 4 (null) never needs a roll —
  // by the time you get there exactly one area should remain.
  static #LAYER_DICE_SIZES = [4, 3, 2, null];
  static #AREA_ORDER = ["head", "torso", "arms", "legs"];

  static async #onRollMaim(event, target) {
    const layerIndex = Number(target.dataset.thrIndex);
    const d = readData(this.actor);

    // This layer's own current pick (if any) goes back into the pool,
    // since re-rolling an already-maimed layer is allowed.
    const maimedElsewhere = new Set(
      d.thresholds
        .filter((t, i) => i !== layerIndex && t.maim && t.maim !== "none")
        .map((t) => t.maim)
    );
    const remaining = BCGCharacterSheet.#AREA_ORDER.filter((a) => !maimedElsewhere.has(a));

    if (!remaining.length) {
      ui.notifications?.warn("BCG: no areas left to maim.");
      return;
    }

    const mechLabel = d.info.mechName?.trim() || this.actor.name;
    const pilotLabel = d.info.pilot?.trim();
    const idLine = `${mechLabel}${pilotLabel ? ` / ${pilotLabel}` : ""}`;
    const dieSize = BCGCharacterSheet.#LAYER_DICE_SIZES[layerIndex] ?? null;

    let chosenArea;
    if (dieSize === null || remaining.length === 1) {
      // Last layer, or only one option left regardless — no roll needed.
      chosenArea = remaining[0];
      const chatData = {
        speaker: ChatMessage.getSpeaker({ actor: this.actor }),
        content: `<b>${idLine}</b><br><b>Layer ${layerIndex + 1} Maim</b><br>Only one area remains — <b>${AREAS[chosenArea]} maimed.</b>`
      };
      ChatMessage.applyRollMode(chatData, game.settings.get("core", "rollMode"));
      await ChatMessage.create(chatData);
    } else {
      const roll = await new Roll(`1d${dieSize}`).evaluate();
      // Defensive clamp in case this layer is rolled out of the usual
      // top-to-bottom order and fewer areas remain than the fixed die
      // size expects.
      const idx = Math.min(roll.total, remaining.length) - 1;
      chosenArea = remaining[idx];
      // toMessage() with no rollMode override already respects whatever
      // roll mode the player currently has selected.
      await roll.toMessage({
        speaker: ChatMessage.getSpeaker({ actor: this.actor }),
        flavor: `<b>${idLine}</b><br><b>Layer ${layerIndex + 1} Maim Roll</b> (1d${dieSize})<br><b>${AREAS[chosenArea]} maimed.</b>`
      });
    }

    d.thresholds[layerIndex].maim = chosenArea;
    await this.actor.setFlag(MOD, FLAG, d);
    this.render();
  }

  /* ---------- Genre Powers: compendium drag/drop + management ---------- */

  static #ZONE_RULES = {
    loadout: { type: GENRE_POWER_TYPE, categories: ["default", "alternate"] },
    general: { type: GENRE_POWER_TYPE, categories: GENERAL_CATEGORIES },
    special: { type: SPECIAL_POWER_TYPE, categories: null },
    boss: { type: BOSS_POWER_TYPE, categories: null }
  };

  async #onGenreDrop(event, zone) {
    if (!this.isEditable) return;
    const zoneKind = zone.dataset.genreDrop;
    const rule = BCGCharacterSheet.#ZONE_RULES[zoneKind];
    if (!rule) return;

    const data = getItemDropData(event);
    if (!data || data.type !== "Item") {
      console.warn("BCG | drop did not contain Item drag data", data);
      return;
    }

    const item = await Item.implementation.fromDropData(data);
    if (!item) {
      console.warn("BCG | could not resolve dropped Item from drag data", data);
      ui.notifications?.warn("BCG: could not read that dropped item.");
      return;
    }

    if (item.type !== rule.type) {
      ui.notifications?.warn(`BCG: that item (type "${item.type}") doesn't belong in this section.`);
      return;
    }
    if (rule.categories && !rule.categories.includes(item.system.category)) {
      ui.notifications?.warn(`BCG: that Genre Power's category ("${item.system.category}") doesn't belong in this section.`);
      return;
    }

    if (zoneKind === "loadout") {
      const existingLoadout = this.actor.items.filter(
        (i) => i.type === GENRE_POWER_TYPE && ["default", "alternate"].includes(i.system.category)
      );
      const conflict = findLoadoutConflict(existingLoadout, item);
      if (conflict) {
        ui.notifications?.warn(`BCG: "${item.name}" and "${conflict.name}" are a matched Default/Alternate pair — you can only have one. Remove "${conflict.name}" first to swap it in.`);
        return;
      }
    }

    const itemData = item.toObject();
    delete itemData._id;
    await this.actor.createEmbeddedDocuments("Item", [itemData]);
  }

  /* ---------- Mech Upgrades: compendium drag/drop + management ---------- */

  static #UPGRADE_ZONE_RULES = {
    feature: { type: MECH_UPGRADE_TYPE, categories: ["feature"] },
    internal: { type: MECH_UPGRADE_TYPE, categories: ["internal"] },
    external: { type: MECH_UPGRADE_TYPE, categories: ["external"] },
    separate: { type: MECH_UPGRADE_TYPE, categories: ["separate"] }
  };

  async #onUpgradeDrop(event, zone) {
    if (!this.isEditable) return;
    const zoneKind = zone.dataset.upgradeDrop;
    const rule = BCGCharacterSheet.#UPGRADE_ZONE_RULES[zoneKind];
    if (!rule) return;

    const data = getItemDropData(event);
    if (!data || data.type !== "Item") {
      console.warn("BCG | drop did not contain Item drag data", data);
      return;
    }

    const item = await Item.implementation.fromDropData(data);
    if (!item) {
      console.warn("BCG | could not resolve dropped Item from drag data", data);
      ui.notifications?.warn("BCG: could not read that dropped item.");
      return;
    }

    if (item.type !== rule.type) {
      ui.notifications?.warn(`BCG: that item (type "${item.type}") doesn't belong in this section.`);
      return;
    }
    if (rule.categories && !rule.categories.includes(item.system.category)) {
      ui.notifications?.warn(`BCG: that Mech Upgrade's category ("${item.system.category}") doesn't belong in this section.`);
      return;
    }

    const itemData = item.toObject();
    delete itemData._id;
    await this.actor.createEmbeddedDocuments("Item", [itemData]);
  }

  static async #onMigrateLegacyUpgrades(event, target) {
    const d = readData(this.actor);
    if (!d.upgrades.length) return;

    const docs = d.upgrades.map((u) => {
      let subcategory = "";
      if (u.kind === "external" && u.activeDefense) subcategory = "active-defense";
      return {
        name: u.name ?? "Mech Upgrade",
        type: MECH_UPGRADE_TYPE,
        system: {
          category: u.kind ?? "feature",
          subcategory,
          area: u.kind === "external" ? (u.area ?? "none") : "none",
          mp: num(u.mp),
          effect: u.effect ?? ""
        }
      };
    });

    await this.actor.createEmbeddedDocuments("Item", docs);
    d.upgrades = [];
    await this.actor.setFlag(MOD, FLAG, d);
    ui.notifications?.info(`BCG: imported ${docs.length} legacy upgrades as Mech Upgrade items. Double-check Subcategory on each — the old data didn't distinguish all the new options.`);
    this.render();
  }

  /* ---------- Mech Weapons: compendium drag/drop + management ---------- */

  static #WEAPON_ZONE_RULES = {
    weapons: { type: MECH_WEAPON_TYPE, categories: null }
  };

  async #onWeaponDrop(event, zone) {
    if (!this.isEditable) return;
    const zoneKind = zone.dataset.weaponDrop;
    const rule = BCGCharacterSheet.#WEAPON_ZONE_RULES[zoneKind];
    if (!rule) return;

    const data = getItemDropData(event);
    if (!data || data.type !== "Item") {
      console.warn("BCG | drop did not contain Item drag data", data);
      return;
    }

    const item = await Item.implementation.fromDropData(data);
    if (!item) {
      console.warn("BCG | could not resolve dropped Item from drag data", data);
      ui.notifications?.warn("BCG: could not read that dropped item.");
      return;
    }

    if (item.type !== rule.type) {
      ui.notifications?.warn(`BCG: that item (type "${item.type}") doesn't belong in this section.`);
      return;
    }

    // Shared with the default import: Default-category weapons arrive with
    // "Cannot be Maimed" pre-checked (still just a normal checkbox after).
    await this.actor.createEmbeddedDocuments("Item", [prepareItemDataForActor(item)]);
  }

  static async #onMigrateLegacyWeapons(event, target) {
    const d = readData(this.actor);
    if (!d.weapons.length) return;

    const docs = d.weapons.map((w) => {
      const legacyNote = w.keywords?.trim() ? `Legacy keywords: ${w.keywords.trim()}` : "";
      const effect = [w.effect ?? "", legacyNote].filter(Boolean).join("\n");
      return {
        name: w.name ?? "Mech Weapon",
        type: MECH_WEAPON_TYPE,
        system: {
          mp: num(w.mp),
          category: "default",
          rangeOverride: w.maxRange ?? "",
          keywords: [],
          area: w.area ?? "none",
          effect
        }
      };
    });

    await this.actor.createEmbeddedDocuments("Item", docs);
    d.weapons = [];
    await this.actor.setFlag(MOD, FLAG, d);
    ui.notifications?.info(`BCG: imported ${docs.length} legacy weapons as Mech Weapon items. Pick a real Category on each when you get a chance — they're currently set to Default using Range Override to preserve the old free-text range, and any old keywords landed as a note in Effect.`);
    this.render();
  }

  static async #onRemoveGenrePower(event, target) {
    const id = target.dataset.itemId;
    if (!id) return;
    await this.actor.deleteEmbeddedDocuments("Item", [id]);
  }

  static #onEditGenrePower(event, target) {
    const id = target.dataset.itemId;
    const item = this.actor.items.get(id);
    item?.sheet?.render(true);
  }

  static async #onChatGenrePower(event, target) {
    const id = target.dataset.itemId;
    const item = this.actor.items.get(id);
    if (!item) return;
    await postPowerToChat(this.actor, item);
  }

  static async #onMigrateLegacyPowers(event, target) {
    const d = readData(this.actor);

    const toDocs = (arr, forceCategory) => arr.map((p) => {
      const isAlt = /\(Alt\)\s*$/i.test(p.name ?? "");
      const category = forceCategory ?? (isAlt ? "alternate" : "default");
      return {
        name: (p.name ?? "Genre Power").replace(/\s*\(Alt\)\s*$/i, ""),
        type: GENRE_POWER_TYPE,
        system: {
          category,
          powerType: p.type ?? "",
          frequency: p.frequency ?? "",
          effect: p.effect ?? ""
        }
      };
    });

    // "general" no longer exists as a category — legacy free-text genre
    // powers land in "miscellaneous" instead, and can be re-tagged by hand.
    const docs = [...toDocs(d.powers.default), ...toDocs(d.powers.genre, "miscellaneous")];
    if (!docs.length) return;

    await this.actor.createEmbeddedDocuments("Item", docs);
    d.powers = { default: [], genre: [] };
    await this.actor.setFlag(MOD, FLAG, d);
    ui.notifications?.info(`BCG: imported ${docs.length} legacy powers as Genre Power items.`);
    this.render();
  }

  static async #submit(event, form, formData) {
    if (!this.isEditable) return;
    const d = readData(this.actor);
    const obj = foundry.utils.expandObject(formData.object);
    if (obj.info) {
      // Extra Powers max is GM-only.
      if (!game.user.isGM) { delete obj.info.extraMax; delete obj.info.extraMaxOpen; }
      Object.assign(d.info, obj.info);
    }
    if (obj.stats) for (const k of STAT_KEYS) {
      const src = obj.stats[k];
      if (!src) continue;
      if (!d.stats[k]) d.stats[k] = { v: 0, b: 0, halved: false };
      if (src.v !== undefined) d.stats[k].v = num(src.v);
      if (src.b !== undefined) d.stats[k].b = num(src.b);
      if (src.halved !== undefined) d.stats[k].halved = !!src.halved;
    }
    const toArr = (o) => o ? Object.keys(o).sort((a, b) => Number(a) - Number(b)).map((k) => o[k]) : [];
    if (obj.weapons) d.weapons = toArr(obj.weapons).map((w) => ({ ...w, mp: num(w.mp) }));
    if (obj.upgrades) d.upgrades = toArr(obj.upgrades).map((u) => ({ ...u, mp: num(u.mp), activeDefense: !!u.activeDefense }));
    await this.actor.setFlag(MOD, FLAG, d);

    // Keep the actor's own name (sidebar, token default, window title) in
    // sync with the Mech Name field. Only when non-blank, so clearing the
    // field doesn't blank out the actor's name.
    const mechName = d.info.mechName?.trim();
    if (mechName && mechName !== this.actor.name) {
      await this.actor.update({ name: mechName });
    }

    // Inline per-item fields set directly on the actor sheet (Area dropdown
    // on Weapon/External Upgrade cards, Boosted checkbox on the Combat tab)
    // arrive as items.<id>.system.xxx and need a separate embedded-document
    // update — they aren't part of the flag data above.
    if (obj.items) {
      const updates = Object.entries(obj.items)
        .filter(([id]) => this.actor.items.has(id))
        .map(([id, patch]) => ({ _id: id, ...patch }));
      if (updates.length) await this.actor.updateEmbeddedDocuments("Item", updates);
    }
  }
  static { this.DEFAULT_OPTIONS.form.handler = this.#submit; }
}

Hooks.once("init", () => {
  Handlebars.registerHelper("bcgEq", (a, b) => a === b);
  registerChangelogHooks();
  registerDefaultImportHooks();
  registerTurnStartHooks();

  // Register the Item sub-types' data models.
  CONFIG.Item.dataModels ??= {};
  CONFIG.Item.dataModels[GENRE_POWER_TYPE] = BCGGenrePowerData;
  CONFIG.Item.dataModels[SPECIAL_POWER_TYPE] = BCGSimplePowerData;
  CONFIG.Item.dataModels[BOSS_POWER_TYPE] = BCGBossPowerData;
  CONFIG.Item.dataModels[MECH_UPGRADE_TYPE] = BCGMechUpgradeData;
  CONFIG.Item.dataModels[MECH_WEAPON_TYPE] = BCGMechWeaponData;

  const cfg = foundry.applications?.apps?.DocumentSheetConfig ?? globalThis.DocumentSheetConfig;
  if (cfg?.registerSheet) {
    cfg.registerSheet(Actor, MOD, BCGCharacterSheet, { types: ["character"], label: "BCG Mech Sheet", makeDefault: false });
    cfg.registerSheet(Item, MOD, BCGGenrePowerSheet, { types: [GENRE_POWER_TYPE], label: "BCG Genre Power", makeDefault: true });
    cfg.registerSheet(Item, MOD, BCGSpecialPowerSheet, { types: [SPECIAL_POWER_TYPE], label: "BCG Special Power", makeDefault: true });
    cfg.registerSheet(Item, MOD, BCGBossPowerSheet, { types: [BOSS_POWER_TYPE], label: "BCG Boss Ability", makeDefault: true });
    cfg.registerSheet(Item, MOD, BCGMechUpgradeSheet, { types: [MECH_UPGRADE_TYPE], label: "BCG Mech Upgrade", makeDefault: true });
    cfg.registerSheet(Item, MOD, BCGMechWeaponSheet, { types: [MECH_WEAPON_TYPE], label: "BCG Mech Weapon", makeDefault: true });
  } else if (globalThis.Actors?.registerSheet) {
    globalThis.Actors.registerSheet(MOD, BCGCharacterSheet, { types: ["character"], label: "BCG Mech Sheet", makeDefault: false });
    globalThis.Items?.registerSheet(MOD, BCGGenrePowerSheet, { types: [GENRE_POWER_TYPE], label: "BCG Genre Power", makeDefault: true });
    globalThis.Items?.registerSheet(MOD, BCGSpecialPowerSheet, { types: [SPECIAL_POWER_TYPE], label: "BCG Special Power", makeDefault: true });
    globalThis.Items?.registerSheet(MOD, BCGBossPowerSheet, { types: [BOSS_POWER_TYPE], label: "BCG Boss Ability", makeDefault: true });
    globalThis.Items?.registerSheet(MOD, BCGMechUpgradeSheet, { types: [MECH_UPGRADE_TYPE], label: "BCG Mech Upgrade", makeDefault: true });
    globalThis.Items?.registerSheet(MOD, BCGMechWeaponSheet, { types: [MECH_WEAPON_TYPE], label: "BCG Mech Weapon", makeDefault: true });
  } else {
    console.error("BCG | no sheet registration API found");
  }

  // Delegated listener for the roll dialogs' +/- steppers and "Set to X
  // Stat" buttons. Registered once, globally, rather than per-dialog —
  // this works regardless of exactly when/how DialogV2 renders its content,
  // and sidesteps DialogV2 apparently stripping inline onclick="" attributes
  // out of raw HTML content.
  document.addEventListener("click", (event) => {
    const btn = event.target.closest(".bcg-dlg-step-up, .bcg-dlg-step-down, .bcg-dlg-dice-up, .bcg-dlg-dice-down, .bcg-dlg-setstat");
    if (!btn) return;
    const el = document.getElementById(btn.dataset.target);
    if (!el) return;
    if (btn.classList.contains("bcg-dlg-step-up")) {
      el.stepUp();
    } else if (btn.classList.contains("bcg-dlg-step-down")) {
      el.stepDown();
    } else if (btn.classList.contains("bcg-dlg-dice-up") || btn.classList.contains("bcg-dlg-dice-down")) {
      const m = /^\s*(\d+)\s*d\s*(\d+)\s*$/i.exec(el.value);
      const n = m ? parseInt(m[1], 10) : 1;
      const s = m ? m[2] : "10";
      const delta = btn.classList.contains("bcg-dlg-dice-up") ? 1 : -1;
      el.value = `${Math.max(1, n + delta)}d${s}`;
    } else if (btn.classList.contains("bcg-dlg-setstat")) {
      el.value = btn.dataset.value;
    }
    // stepUp()/value changes don't fire events by themselves; the Apply/Heal
    // Damage dialogs listen for "input" to refresh their preview.
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });

  // Use Power / Change dialogs: live balance and flags.
  const refreshNewDialogs = (event) => {
    const pw = event.target.closest?.(".bcg-pw-form");
    if (pw) refreshPowerForm(pw);
    const fx = event.target.closest?.(".bcg-fx-form");
    if (fx) refreshEffectForm(fx);
    const ch = event.target.closest?.(".bcg-ch-form");
    if (ch) refreshChangeForm(ch);
  };
  document.addEventListener("input", refreshNewDialogs);
  document.addEventListener("change", refreshNewDialogs);

  // Apply/Heal Damage dialogs: live estimate + per-layer preview.
  document.addEventListener("input", (event) => {
    const root = event.target.closest?.(".bcg-dmg-form");
    if (root) refreshDamageForm(root, event.target.id || null);
  });
  document.addEventListener("change", (event) => {
    const t = event.target;
    const root = t.closest?.(".bcg-dmg-form");
    if (!root) return;
    // Halved and Doubled would cancel out, so ticking one unticks the other.
    if (t.classList?.contains("bcg-dmg-mode") && t.checked) {
      root.querySelectorAll(".bcg-dmg-mode").forEach((o) => { if (o !== t) o.checked = false; });
    }
    refreshDamageForm(root, t.id || "mode");
  });
  document.addEventListener("click", (event) => {
    const btn = event.target.closest?.(".bcg-dmg-lastroll");
    if (!btn) return;
    const root = btn.closest(".bcg-dmg-form");
    const res = readLastChatRoll();
    if (!res) return ui.notifications?.warn("BCG: no recent chat message with a roll was found.");
    const el = root?.querySelector("#bcgAtkRoll");
    if (!el) return;
    el.value = res.damages[0];
    const est = root.querySelector("#bcgEstimate");
    refreshDamageForm(root, "bcgAtkRoll");
    if (est) est.textContent += `  (last roll${res.attacker ? ` by ${res.attacker}` : ""}${res.damages.length > 1 ? `, first of ${res.damages.length}` : ""})`;
  });

  // Apply Damage dialog: "Send to Chat" posts the estimate without closing the
  // dialog and without touching the sheet. Needs a roll to go to Everyone;
  // GM Only / Only You work without one.
  document.addEventListener("click", async (event) => {
    const btn = event.target.closest?.(".bcg-dmg-send");
    if (!btn) return;
    event.preventDefault();
    const root = btn.closest(".bcg-dmg-form");
    if (!root) return;
    const g = (id) => root.querySelector("#" + id);
    const to = g("bcgChatTo")?.value ?? "public";
    const rollRaw = g("bcgAtkRoll")?.value;
    const hasRoll = rollRaw !== "" && rollRaw !== undefined && rollRaw !== null;
    if (!hasRoll && to === "public") {
      return ui.notifications?.warn("BCG: enter or pull an attack roll before sending the estimate to everyone. (GM Only and Only You can be sent without one.)");
    }
    let actor = null;
    try { actor = fromUuidSync(root.dataset.actorUuid); } catch (e) { /* fall through */ }
    if (!actor) return ui.notifications?.error("BCG: couldn't find the mech for this estimate.");
    const d = readData(actor);
    const mech = d.info.mechName?.trim() || actor.name;
    const pilot = d.info.pilot?.trim();
    const defense = num(g("bcgDef")?.value);
    const ad = num(g("bcgAD")?.value);
    const dmg = Math.max(0, Math.floor(num(g("bcgDmg")?.value)));
    const halved = !!g("bcgHalved")?.checked;
    const doubled = !!g("bcgDoubled")?.checked;
    const content = `<div class="bcg-dmg-card">
      <b>${escapeHtml(mech)}${pilot ? ` / ${escapeHtml(pilot)}` : ""}</b><br>
      Attack Roll: <b>${hasRoll ? num(rollRaw) : "&mdash;"}</b><br>
      Defense: ${defense} + Active Defense ${ad} = <b>${defense + ad}</b><br>
      ${halved ? "<i>Damage is halved through layers</i><br>" : ""}${doubled ? "<i>Damage is doubled through layers</i><br>" : ""}
      Estimated Damage: <b>${dmg}</b>
    </div>`;
    const data = { speaker: ChatMessage.getSpeaker({ actor }), content };
    if (to === "gm") data.whisper = ChatMessage.getWhisperRecipients("GM").map((u) => u.id);
    else if (to === "self") data.whisper = [game.user.id];
    await ChatMessage.create(data);
  });

  // Weapon roller guard. Advantage/Disadvantage always means at least one
  // extra d10, so: a pool bigger than 1d10 needs Advantage or Disadvantage,
  // and Advantage/Disadvantage needs a pool of 2d10 or more. Either mismatch
  // stops the roll with a warning and a yellow "!" beside the field to fix.
  // Capture phase, so it runs before DialogV2's own button handling.
  // Note: DialogV2's window is itself the <form>; the <form> in our content
  // is dropped by the HTML parser, so look inside the window, not for a form.
  const advProblem = (root) => {
    const sel = root?.querySelector?.("#bcgAdvDisadv");
    const dice = root?.querySelector?.("#bcgDiceInput");
    if (!sel || !dice) return null;
    const m = /^\s*(\d+)\s*d\s*(\d+)\s*$/i.exec(dice.value);
    const count = m ? parseInt(m[1], 10) : 1;
    if (sel.value === "none" && count > 1) return { el: sel, msg: `A ${count}d10 pool needs Advantage or Disadvantage. Pick one, or set the Dice Pool back to 1d10.` };
    if (sel.value !== "none" && count < 2) return { el: dice, msg: `${sel.value === "adv" ? "Advantage" : "Disadvantage"} adds at least one extra d10. Raise the Dice Pool to 2d10 or more, or set it to None.` };
    return null;
  };
  const advBlocked = (root) => {
    const problem = advProblem(root);
    root?.querySelectorAll?.(".bcg-adv-warn").forEach((el) => el.remove());
    if (!problem) return false;
    const mark = document.createElement("span");
    mark.className = "bcg-adv-warn";
    mark.textContent = "!";
    mark.title = problem.msg;
    mark.style.marginLeft = ".4rem";
    problem.el.insertAdjacentElement("afterend", mark);
    ui.notifications?.warn(problem.msg);
    problem.el.focus();
    return true;
  };
  const rollerRoot = (el) => el?.closest?.(".application") ?? el?.closest?.("form");
  document.addEventListener("click", (event) => {
    const btn = event.target.closest?.('button[data-action="roll"]');
    const root = rollerRoot(btn);
    if (root?.querySelector("#bcgAdvDisadv") && advBlocked(root)) { event.preventDefault(); event.stopImmediatePropagation(); }
  }, true);
  document.addEventListener("submit", (event) => {
    if (event.target?.querySelector?.("#bcgAdvDisadv") && advBlocked(event.target)) { event.preventDefault(); event.stopImmediatePropagation(); }
  }, true);
  const clearAdvWarn = (event) => {
    if (event.target.id !== "bcgAdvDisadv" && event.target.id !== "bcgDiceInput") return;
    const root = rollerRoot(event.target);
    if (root && !advProblem(root)) root.querySelectorAll(".bcg-adv-warn").forEach((el) => el.remove());
  };
  document.addEventListener("change", clearAdvWarn);
  document.addEventListener("input", clearAdvWarn);

  // "Hide Weapon Details" in the weapon roller: show the detail list when
  // ticked (pre-checking the default-hidden ones), hide it again when unticked.
  document.addEventListener("change", (event) => {
    const toggle = event.target.closest?.(".bcg-hide-toggle");
    if (!toggle) return;
    const form = toggle.closest("form");
    const list = form?.querySelector("#bcgHideList");
    if (!list) return;
    list.style.display = toggle.checked ? "" : "none";
    if (toggle.checked) list.querySelectorAll(".bcg-hide-item").forEach((el) => { el.checked = el.dataset.default === "true"; });
    else list.open = false;
  });

  game.settings.register(MOD, "extraPowersName", {
    name: "Second Power Resource Name",
    hint: "What the second power resource is called on the Powers tab and in the Use Power window. Leave blank for \"Extra Powers\".",
    scope: "world", config: true, type: String, default: "Extra Powers",
    onChange: () => {
      for (const app of foundry.applications.instances.values()) if (app instanceof BCGCharacterSheet) app.render();
    }
  });

  console.log("BCG | initialised v3.59.0 - world settings:", ["resetEnergyOnTurnStart", "autoImportNewActors", "extraPowersName"]
    .map((k) => `${k}=${game.settings.settings.has(`${MOD}.${k}`) ? "registered" : "MISSING"}`).join(", "));
});

Hooks.once("ready", () => {
  // Nothing to do here anymore — compendium ownership and seeding now live
  // in the separate content module, if/when one is installed alongside this.
});

export { BCGCharacterSheet };
