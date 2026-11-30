/**
 * Small pure helpers shared by the actor sheet (no Foundry dependencies, so
 * they can be unit-tested on their own).
 */

/**
 * Display/real name pair for an item. A blank flavor name means "no rename":
 * the real name shows as normal. With a flavor name set, the flavor name is
 * the headline and the real name is shown small underneath.
 */
export function nameFields(item) {
  const flavor = String(item.system?.flavorName ?? "").trim();
  return { flavorName: flavor, displayName: flavor || item.name, subName: flavor ? item.name : "" };
}

// Items nobody has manually reordered yet all have sort 0. Treat 0 as
// "unsorted" and put those last: untouched items keep their original order
// (Array.sort is stable), and anything dropped onto a sheet after a reorder
// lands at the end of its category instead of jumping to the front.
const sortKey = (item) => (item.sort ? item.sort : Number.MAX_SAFE_INTEGER);
export function bySort(a, b) {
  const A = sortKey(a);
  const B = sortKey(b);
  return A < B ? -1 : A > B ? 1 : 0;
}

/** New id order after moving `movedId` before/after `targetId`. */
export function computeReorder(ids, movedId, targetId, after) {
  if (movedId === targetId || !ids.includes(movedId) || !ids.includes(targetId)) return ids.slice();
  const rest = ids.filter((id) => id !== movedId);
  rest.splice(rest.indexOf(targetId) + (after ? 1 : 0), 0, movedId);
  return rest;
}

/** `sort` updates for an ordered id list, skipping items already correct. */
export function sortUpdates(orderedIds, currentSortById) {
  return orderedIds
    .map((id, i) => ({ _id: id, sort: (i + 1) * 1000 }))
    .filter((u) => currentSortById.get(u._id) !== u.sort);
}
