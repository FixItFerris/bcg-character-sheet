/**
 * Drop-zone wiring for the actor sheet, including drag-to-reorder of the
 * cards inside a category (Powers / Upgrades / Weapons sections).
 *
 * The sheet gives it a small "host" so this file has no Foundry dependencies
 * and can be exercised on its own:
 *   host.root()     -> the sheet's root element
 *   host.actor()    -> the actor (items collection + updateEmbeddedDocuments)
 *   host.editable() -> whether the current user can edit the sheet
 */
import { computeReorder, sortUpdates } from "./item-utils.mjs";

const ZONE_SELECTOR = "[data-genre-drop], [data-upgrade-drop], [data-weapon-drop]";
const CARD_SELECTOR = ".bcg-power-card[data-item-id]";

export class ReorderController {
  #host;
  // { itemId, zoneKey } while one of our own cards is being dragged.
  #drag = null;

  constructor(host) {
    this.#host = host;
  }

  get active() {
    return this.#drag !== null;
  }

  /** The DOM was just rebuilt; any drag that was in flight is gone. */
  reset() {
    this.#drag = null;
  }

  #zoneKey(zone) {
    if (zone.dataset.genreDrop) return `genre:${zone.dataset.genreDrop}`;
    if (zone.dataset.upgradeDrop) return `upgrade:${zone.dataset.upgradeDrop}`;
    if (zone.dataset.weaponDrop) return `weapon:${zone.dataset.weaponDrop}`;
    return null;
  }

  /**
   * Listens on a drop zone. Drags of our own cards reorder; anything else
   * (a compendium item) goes to `handler`, exactly as before.
   */
  wireZone(zone, handler) {
    if (zone.dataset.bcgWired === "1") return;
    zone.dataset.bcgWired = "1";

    zone.addEventListener("dragover", (event) => {
      event.preventDefault(); // required or the browser refuses the drop entirely
      if (this.#drag) {
        // Moving one of our own cards: show an insertion marker rather than
        // the "add a new item" highlight.
        const sameCategory = this.#zoneKey(zone) === this.#drag.zoneKey;
        event.dataTransfer.dropEffect = sameCategory ? "move" : "none";
        this.#showDropMarker(zone, event);
        return;
      }
      zone.classList.add("drag-over");
    });

    zone.addEventListener("dragleave", (event) => {
      zone.classList.remove("drag-over");
      if (this.#drag && !zone.contains(event.relatedTarget)) this.#clearDropMarkers();
    });

    zone.addEventListener("drop", (event) => {
      event.preventDefault();
      zone.classList.remove("drag-over");
      // Must stay synchronous: browsers empty dataTransfer as soon as this
      // handler yields, and the compendium-drop handlers read it.
      if (this.#tryReorderDrop(event, zone)) return;
      handler(event, zone);
    });
  }

  /** Makes each card in the sheet draggable (skipping its own controls). */
  wireCards() {
    if (!this.#host.editable()) return;
    this.#host.root()?.querySelectorAll(CARD_SELECTOR).forEach((card) => {
      const zone = card.closest(ZONE_SELECTOR);
      if (!zone || card.dataset.bcgReorder === "1") return;
      card.dataset.bcgReorder = "1";
      card.draggable = true;

      // Don't start a drag from the controls on the card (Firefox also
      // can't select text in an input that sits inside a draggable parent).
      card.addEventListener("mousedown", (event) => {
        card.draggable = !event.target.closest("input, select, textarea, button, a, summary, label");
      });

      card.addEventListener("dragstart", (event) => {
        const zoneKey = this.#zoneKey(zone);
        this.#drag = { itemId: card.dataset.itemId, zoneKey };
        event.dataTransfer.effectAllowed = "move";
        // zoneKey travels in the payload itself (not just in #drag) so a
        // sheet re-render mid-drag — which resets #drag via reset() — can't
        // make a real reorder drop get misread as a failed compendium drop.
        event.dataTransfer.setData("text/plain", JSON.stringify({ type: "BCGReorder", itemId: card.dataset.itemId, zoneKey }));
        card.classList.add("bcg-dragging");
      });

      card.addEventListener("dragend", () => {
        card.classList.remove("bcg-dragging");
        this.#clearDropMarkers();
        this.#drag = null;
      });
    });
  }

  #clearDropMarkers() {
    this.#host.root()?.querySelectorAll(".bcg-drop-before, .bcg-drop-after")
      .forEach((el) => el.classList.remove("bcg-drop-before", "bcg-drop-after"));
  }

  /** The card a drop at this pointer position lands beside, and which side. */
  #target(zone, event) {
    const cards = [...zone.querySelectorAll(CARD_SELECTOR)];
    const hit = event.target.closest?.(CARD_SELECTOR);
    if (hit && cards.includes(hit)) {
      const r = hit.getBoundingClientRect();
      return { card: hit, after: event.clientX >= r.left + r.width / 2 };
    }
    const last = cards[cards.length - 1]; // dropped in a gap: goes to the end
    return last ? { card: last, after: true } : null;
  }

  #showDropMarker(zone, event) {
    this.#clearDropMarkers();
    if (this.#zoneKey(zone) !== this.#drag?.zoneKey) return;
    const target = this.#target(zone, event);
    if (target) target.card.classList.add(target.after ? "bcg-drop-after" : "bcg-drop-before");
  }

  /**
   * Handles a drop if it is one of our own cards being reordered; returns
   * true if so (whether or not anything changed), false to let the normal
   * compendium-drop handler run. Deliberately synchronous — see wireZone.
   *
   * Decided from the drag payload itself, not from #drag: #drag is reset by
   * reset() on every re-render, and the sheet can re-render mid-drag (e.g.
   * another client's edit to the same actor triggering an update), which
   * would otherwise make a genuine reorder drop look like a failed
   * compendium drop here.
   */
  #tryReorderDrop(event, zone) {
    let payload = null;
    try { payload = JSON.parse(event.dataTransfer.getData("text/plain")); } catch { /* not ours */ }
    this.#drag = null;
    this.#clearDropMarkers();
    if (payload?.type !== "BCGReorder") return false; // not one of our cards — let the normal handler run
    if (payload.zoneKey !== this.#zoneKey(zone)) return true; // other category: ignore the drop
    const target = this.#target(zone, event);
    if (!target) return true;

    const ids = [...zone.querySelectorAll(CARD_SELECTOR)].map((c) => c.dataset.itemId);
    const order = computeReorder(ids, payload.itemId, target.card.dataset.itemId, target.after);
    // Dropped on itself, or into the slot it already occupies: nothing moved,
    // so don't write anything (which would also trigger a needless re-render).
    if (order.every((id, i) => id === ids[i])) return true;
    const actor = this.#host.actor();
    const current = new Map(actor.items.map((i) => [i.id, i.sort]));
    const updates = sortUpdates(order, current);
    if (updates.length) {
      actor.updateEmbeddedDocuments("Item", updates)
        .catch((err) => console.warn("BCG | reorder failed", err));
    }
    return true;
  }
}
