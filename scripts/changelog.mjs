/**
 * Changelog — a per-actor record of items being added, removed, or edited,
 * stored on the actor as a flag and shown on the sheet's Changelog tab.
 *
 * Only real changes to an item are logged. Inline toggles that get flipped
 * during play (Zero Cost, Cannot be Maimed, Boosted, Expended, Maim Immunity
 * Active) and the Area placement dropdown are ignored — they'd bury the
 * meaningful entries under noise.
 */
import { MOD, GENRE_POWER_TYPE, SPECIAL_POWER_TYPE, BOSS_POWER_TYPE } from "./genre-power-data.mjs";
import { MECH_UPGRADE_TYPE, MECH_WEAPON_TYPE } from "./mech-item-data.mjs";

const CHANGELOG_FLAG = "changelog";
const MAX_ENTRIES = 200;
// Item sheets save on every field change, so one editing session would
// otherwise produce a separate entry per keystroke-commit. Consecutive edits
// to the same item by the same user inside this window merge into one entry.
const MERGE_WINDOW_MS = 2 * 60 * 1000;

const TYPE_LABELS = {
  [GENRE_POWER_TYPE]: "Genre Power",
  [SPECIAL_POWER_TYPE]: "Special Power",
  [BOSS_POWER_TYPE]: "Boss Ability",
  [MECH_UPGRADE_TYPE]: "Mech Upgrade",
  [MECH_WEAPON_TYPE]: "Mech Weapon"
};

const ACTION_LABELS = { added: "Added", removed: "Removed", edited: "Edited", imported: "Import" };

// Live play-time state, not edits to the item itself.
const IGNORED_SYSTEM_KEYS = new Set([
  "system.grantedByPower",
  "system.cannotBeMaimed",
  "system.boosted",
  "system.expended",
  "system.maimImmunityActive",
  "system.area"
]);
const IGNORED_PREFIXES = ["_stats", "flags", "ownership"];
const IGNORED_EXACT = new Set(["_id", "sort"]);

// While the default import runs it creates several items at once; those are
// summarised in a single "Import" entry instead of one "Added" entry each.
const suppressed = new Set();

export async function withChangelogSuppressed(actor, fn) {
  suppressed.add(actor.id);
  try {
    return await fn();
  } finally {
    suppressed.delete(actor.id);
  }
}

function humanize(key) {
  const last = key.split(".").pop();
  const words = last.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function changedFields(changes) {
  const flat = foundry.utils.flattenObject(changes ?? {});
  const fields = new Set();
  for (const key of Object.keys(flat)) {
    if (IGNORED_EXACT.has(key)) continue;
    if (IGNORED_PREFIXES.some((p) => key === p || key.startsWith(`${p}.`))) continue;
    if (IGNORED_SYSTEM_KEYS.has(key)) continue;
    fields.add(humanize(key));
  }
  return [...fields];
}

function makeEntry(action, item, userId, extra = {}) {
  return {
    t: Date.now(),
    userId,
    userName: game.users.get(userId)?.name ?? "Unknown",
    action,
    itemId: item?.id ?? null,
    itemName: item?.name ?? "",
    itemType: item ? (TYPE_LABELS[item.type] ?? item.type) : "",
    ...extra
  };
}

// Writes for one actor are chained so that a burst of hook calls (several
// items added at once) can't each read the same stale log and overwrite
// one another.
const queues = new Map();

function queueEntries(actor, entries) {
  const prev = queues.get(actor.id) ?? Promise.resolve();
  const next = prev
    .then(() => writeEntries(actor, entries))
    .catch((err) => console.warn("BCG | changelog write failed", err));
  queues.set(actor.id, next);
  return next;
}

async function writeEntries(actor, entries) {
  const log = foundry.utils.deepClone(actor.getFlag(MOD, CHANGELOG_FLAG) ?? []);
  for (const entry of entries) {
    const last = log[log.length - 1];
    const mergeable = entry.action === "edited" && last?.action === "edited"
      && last.itemId === entry.itemId && last.userId === entry.userId
      && (entry.t - last.t) < MERGE_WINDOW_MS;
    if (mergeable) {
      last.fields = [...new Set([...(last.fields ?? []), ...(entry.fields ?? [])])];
      last.itemName = entry.itemName;
      last.t = entry.t;
    } else {
      log.push(entry);
    }
  }
  if (log.length > MAX_ENTRIES) log.splice(0, log.length - MAX_ENTRIES);
  await actor.setFlag(MOD, CHANGELOG_FLAG, log);
}

/**
 * Wipes the log. Runs through the same per-actor write queue as everything
 * else, so a pending write can't land after the clear and resurrect an entry.
 */
export function clearChangelog(actor) {
  const prev = queues.get(actor.id) ?? Promise.resolve();
  const next = prev
    .then(() => actor.unsetFlag(MOD, CHANGELOG_FLAG))
    .catch((err) => console.warn("BCG | changelog clear failed", err));
  queues.set(actor.id, next);
  return next;
}

/** Records a one-line summary of a default-import run. */
export function logImport(actor, detail) {
  return queueEntries(actor, [{
    t: Date.now(),
    userId: game.user.id,
    userName: game.user.name,
    action: "imported",
    itemId: null,
    itemName: "Default import",
    itemType: "",
    detail
  }]);
}

/** Rows for the Changelog tab, newest first. */
export function buildChangelogRows(actor) {
  const log = actor.getFlag(MOD, CHANGELOG_FLAG) ?? [];
  return [...log].reverse().map((e) => ({
    when: new Date(e.t).toLocaleString(),
    user: e.userName,
    action: e.action,
    actionLabel: ACTION_LABELS[e.action] ?? e.action,
    itemName: e.itemName,
    itemType: e.itemType,
    detail: e.detail ?? (e.fields?.length ? `Changed: ${e.fields.join(", ")}` : "")
  }));
}

export function registerChangelogHooks() {
  // Only items embedded in Character actors, and only this module's types.
  const tracked = (item) => item?.parent?.documentName === "Actor"
    && item.parent.type === "character"
    && item.type in TYPE_LABELS;

  Hooks.on("createItem", (item, options, userId) => {
    if (userId !== game.user.id || !tracked(item) || suppressed.has(item.parent.id)) return;
    queueEntries(item.parent, [makeEntry("added", item, userId)]);
  });

  Hooks.on("deleteItem", (item, options, userId) => {
    if (userId !== game.user.id || !tracked(item) || suppressed.has(item.parent.id)) return;
    queueEntries(item.parent, [makeEntry("removed", item, userId)]);
  });

  Hooks.on("updateItem", (item, changes, options, userId) => {
    if (userId !== game.user.id || !tracked(item)) return;
    const fields = changedFields(changes);
    if (!fields.length) return;
    queueEntries(item.parent, [makeEntry("edited", item, userId, { fields })]);
  });
}
