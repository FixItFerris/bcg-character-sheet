/**
 * Default import — adds a mech's starting items from this module's own
 * compendium: the two default weapons (CQC, Vulcans) and the six default
 * Genre Powers. Runs automatically on new Character actors (if enabled in
 * module settings) and on demand from the Changelog tab's "Run Import Script".
 *
 * Nothing is hardcoded to a compendium ID or pack name — it searches every
 * Item pack shipped by this module, so the seed list follows whatever's in
 * the compendium.
 *
 * Renamed defaults: a player may rename a default weapon for flavor, so
 * "already has it?" can't rely on names alone. Default-category weapons carry
 * a "Default Weapon" dropdown (CQC / Vulcans) on the item; the import matches
 * on that first. (The separate flavor-name feature never touches item.name,
 * so name matching keeps working for those too.)
 */
import { MOD, GENRE_POWER_TYPE } from "./genre-power-data.mjs";
import { MECH_WEAPON_TYPE } from "./mech-item-data.mjs";
import { withChangelogSuppressed, logImport } from "./changelog.mjs";

const normalize = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

// The two default weapons. `kind` is the value of the item's "Default Weapon"
// dropdown; `names` are accepted (normalized) names for compendium weapons
// that haven't had the dropdown set yet.
const SEED_WEAPONS = [
  { kind: "cqc", label: "CQC", names: ["cqc"] },
  { kind: "vulcans", label: "Vulcans", names: ["vulcans", "vulcan"] }
];
const EXPECTED_DEFAULT_POWERS = 6;

/**
 * Turns a compendium/world item into create-data for an actor. Shared by the
 * weapon drop handler and the default import so the rules can't drift:
 * Default-category weapons arrive with "Cannot be Maimed" already checked.
 */
export function prepareItemDataForActor(item) {
  const data = item.toObject();
  delete data._id;
  if (item.type === MECH_WEAPON_TYPE && data.system?.category === "default") {
    data.system.cannotBeMaimed = true;
  }
  return data;
}

export function modulePacks() {
  return game.packs.filter((p) => p.metadata.packageName === MOD && p.documentName === "Item");
}

/**
 * Opens this module's compendium. One pack: opens it directly. Several:
 * asks which. None loaded: says so.
 */
export async function openModuleCompendium() {
  const packs = modulePacks().filter((p) => p.visible !== false);
  if (!packs.length) {
    ui.notifications?.warn("BCG: this module doesn't have a compendium loaded.");
    return;
  }
  let pack = packs[0];
  if (packs.length > 1) {
    const DV2 = foundry.applications?.api?.DialogV2;
    const choice = await DV2?.wait({
      window: { title: "Open Compendium" },
      classes: ["bcg-dialog", "bcg-choice"],
      content: "<p>Which compendium?</p>",
      buttons: packs.map((p) => ({ action: p.collection, label: p.title })),
      rejectClose: false
    });
    pack = packs.find((p) => p.collection === choice);
    if (!pack) return;
  }
  try {
    // Re-renders the pack's app if it's already open; does nothing if not.
    pack.render(true);
    if (!pack.apps?.length) {
      new pack.applicationClass({ collection: pack }).render({ force: true });
    }
  } catch (err) {
    console.warn("BCG | couldn't open compendium", err);
    ui.notifications?.error("BCG: couldn't open the compendium.");
  }
}

/**
 * Adds any missing default items to an actor. Items the actor already has
 * are skipped, so re-running never creates duplicates:
 *   - powers: same type + name
 *   - weapons: same "Default Weapon" kind, or same type + name
 * `only` limits it to "weapons" or "powers" (default: both).
 * Returns { added, skipped, notes }.
 */
export async function runDefaultImport(actor, { auto = false, only = null } = {}) {
  const wantWeapons = only !== "powers";
  const wantPowers = only !== "weapons";
  const result = { added: [], skipped: [], notes: [] };

  const packs = modulePacks();
  if (!packs.length) {
    // Quiet on the automatic new-actor run; only complain when asked directly.
    if (!auto) ui.notifications?.warn("BCG: this module doesn't have a compendium loaded, so there's nothing to import.");
    else console.info("BCG | no module compendium loaded; skipped default import for new actor");
    return result;
  }

  // Find candidates from each pack's index (cheap — no full documents yet).
  const powers = new Map();        // normalized name -> { pack, id, name }
  const weaponsByKind = new Map(); // kind -> candidate tagged with the dropdown
  const weaponsByName = new Map(); // kind -> candidate matched only by name
  for (const pack of packs) {
    const index = await pack.getIndex({ fields: ["system.category", "system.defaultKind"] });
    for (const entry of index) {
      const cand = { pack, id: entry._id, name: entry.name };
      if (entry.type === GENRE_POWER_TYPE && entry.system?.category === "default") {
        const key = normalize(entry.name);
        if (!powers.has(key)) powers.set(key, cand);
      } else if (entry.type === MECH_WEAPON_TYPE) {
        const tagged = SEED_WEAPONS.find((w) => w.kind === entry.system?.defaultKind);
        if (tagged) {
          if (!weaponsByKind.has(tagged.kind)) weaponsByKind.set(tagged.kind, cand);
          continue;
        }
        const byName = SEED_WEAPONS.find((w) => w.names.includes(normalize(entry.name)));
        if (byName && !weaponsByName.has(byName.kind)) weaponsByName.set(byName.kind, cand);
      }
    }
  }

  const weapons = [];
  const missingWeapons = [];
  for (const seed of SEED_WEAPONS) {
    const cand = weaponsByKind.get(seed.kind) ?? weaponsByName.get(seed.kind);
    if (cand) weapons.push({ ...cand, kind: seed.kind });
    else missingWeapons.push(seed.label);
  }
  if (wantWeapons && missingWeapons.length) result.notes.push(`Default weapon(s) not found in the compendium: ${missingWeapons.join(", ")}.`);
  if (wantPowers && powers.size !== EXPECTED_DEFAULT_POWERS) {
    result.notes.push(`Expected ${EXPECTED_DEFAULT_POWERS} default Genre Powers, found ${powers.size}.`);
  }

  // What the actor already has.
  const haveNames = new Set(actor.items.map((i) => `${i.type}|${normalize(i.name)}`));
  const haveKinds = new Set(
    actor.items.filter((i) => i.type === MECH_WEAPON_TYPE && i.system?.defaultKind).map((i) => i.system.defaultKind)
  );

  const wanted = [
    ...(wantPowers ? [...powers.values()] : []).map((c) => ({ ...c, type: GENRE_POWER_TYPE, present: haveNames.has(`${GENRE_POWER_TYPE}|${normalize(c.name)}`) })),
    ...(wantWeapons ? weapons : []).map((c) => ({ ...c, type: MECH_WEAPON_TYPE, present: haveKinds.has(c.kind) || haveNames.has(`${MECH_WEAPON_TYPE}|${normalize(c.name)}`) }))
  ];

  const toCreate = [];
  for (const c of wanted) {
    if (c.present) {
      result.skipped.push(c.name);
      continue;
    }
    const doc = await c.pack.getDocument(c.id);
    if (!doc) {
      result.notes.push(`Couldn't load "${c.name}" from the compendium.`);
      continue;
    }
    toCreate.push(prepareItemDataForActor(doc));
    result.added.push(c.name);
  }

  if (toCreate.length) {
    await withChangelogSuppressed(actor, () => actor.createEmbeddedDocuments("Item", toCreate));
  }

  const detail = [
    result.added.length ? `Added: ${result.added.join(", ")}.` : "Nothing new to add.",
    result.skipped.length ? `Already present: ${result.skipped.length}.` : ""
  ].filter(Boolean).join(" ");
  await logImport(actor, auto ? `New mech — ${detail}` : detail);

  if (result.added.length || !auto) {
    const bits = [];
    if (result.added.length) bits.push(`added ${result.added.length} (${result.added.join(", ")})`);
    if (result.skipped.length) bits.push(`${result.skipped.length} already present`);
    ui.notifications?.info(`BCG default import: ${bits.join("; ") || "nothing to add"}.`);
  }
  if (result.notes.length) ui.notifications?.warn(`BCG: ${result.notes.join(" ")}`);
  return result;
}

// TEMPORARY DIAGNOSTIC SWITCH — set true to restore auto-seeding once the GCS
// / GURPS Game Aid import conflict is confirmed fixed. While false, no
// createActor hook is even registered, so nothing BCG does can be a factor
// in that import error, regardless of the "Auto-add default items" world
// setting's stored value (a prior true value in an existing world wouldn't
// be overridden by just changing the registration default below). Manual
// seeding via the Changelog tab's "Run Import Script" button still works.
const AUTO_IMPORT_ON_CREATE_ENABLED = false;

export function registerDefaultImportHooks() {
  game.settings.register(MOD, "autoImportNewActors", {
    name: "Auto-add default items to new characters",
    hint: "When a new Character actor is created, add the default weapons (CQC, Vulcans) and the six default Genre Powers from this module's compendium. The Changelog tab's Run Import Script button does the same on demand. (Temporarily disabled in this build while a GCS/GURPS Game Aid import conflict is being diagnosed — this setting has no effect right now.)",
    scope: "world",
    config: true,
    type: Boolean,
    default: true
  });

  if (!AUTO_IMPORT_ON_CREATE_ENABLED) {
    console.info("BCG | auto-import-on-actor-creation is temporarily disabled in this build for diagnosis");
    return;
  }

  Hooks.on("createActor", (actor, options, userId) => {
    if (userId !== game.user.id) return;        // only the creating user seeds
    if (actor.type !== "character") return;
    if (!game.settings.get(MOD, "autoImportNewActors")) return;

    // Foundry fires this hook the instant the actor document exists, but
    // doesn't wait for listeners before the code that created the actor
    // moves on. A character importer (GCS/"GURPS Game Aid" and similar) can
    // create the actor and then immediately scan/populate its own items —
    // if our seeding below lands first, our custom item types (genre-power,
    // etc.) show up on an actor an importer is mid-way through handling, and
    // an importer that doesn't expect foreign item types can choke on them.
    //
    // Waiting a beat and re-checking right before acting sidesteps the race
    // entirely: a genuine new actor (created by hand, nothing else touching
    // it) still has zero items after the delay and gets seeded normally; an
    // actor another import pipeline is populating will already have items
    // by then, so we quietly back off and never touch it.
    const SEED_DELAY_MS = 2000;
    setTimeout(async () => {
      const live = game.actors.get(actor.id) ?? actor;
      if (live.items.size > 0) return;          // something else populated it meanwhile — leave it alone
      try {
        await runDefaultImport(live, { auto: true });
      } catch (err) {
        console.warn("BCG | default import on actor creation failed", err);
      }
    }, SEED_DELAY_MS);
  });
}
