/**
 * Pure damage / repair maths for the four threshold layers (no Foundry
 * dependencies, so it can be tested on its own and reused by the dialog's
 * live preview).
 */
const whole = (x) => { const n = Math.floor(Number(x)); return Number.isFinite(n) ? n : 0; };

/**
 * Applies damage starting at Layer 1 and ending at Layer 4.
 * Starts at Layer 1 by default (or whichever layer `order` lists first).
 * A layer with HP left absorbs damage; whatever it can't absorb carries into
 * the next layer, halved (rounded down) or doubled when asked. Layers that are
 * already at 0 are passed straight through, untouched and without the
 * halving/doubling (a destroyed layer gives no protection).
 *
 * @param {number[]} curs    current HP per layer, Layer 1 first
 * @param {number} damage    damage reaching Layer 1
 * @param {{halved?:boolean, doubled?:boolean, order?:number[]}} [mode]  if both are set they cancel out; order = layer indices in the order damage runs (default Layer 1 -> 4)
 * @returns {{curs:number[], lost:number[], breached:number[], overflow:number}}
 */
export function applyDamage(curs, damage, { halved = false, doubled = false, order = [0, 1, 2, 3] } = {}) {
  const out = curs.map((c) => Math.max(0, whole(c)));
  const lost = out.map(() => 0);
  const breached = [];
  let remaining = Math.max(0, whole(damage));
  const factor = (halved ? 0.5 : 1) * (doubled ? 2 : 1);

  for (const i of order) {
    if (remaining <= 0) break;
    if (out[i] <= 0) continue;
    const taken = Math.min(out[i], remaining);
    out[i] -= taken;
    lost[i] = taken;
    if (out[i] === 0) breached.push(i);
    const leftover = remaining - taken;
    remaining = Math.floor(leftover * factor);
  }
  return { curs: out, lost, breached, overflow: remaining };
}

/**
 * Repairs layers, filling each up to its max before moving to the next.
 * @param {number[]} curs
 * @param {number[]} maxes
 * @param {number} amount
 * @param {number[]} order  layer indices in the order to repair
 * @returns {{curs:number[], gained:number[], unused:number}}
 */
export function healLayers(curs, maxes, amount, order = [0, 1, 2, 3]) {
  const out = curs.map((c) => Math.max(0, whole(c)));
  const gained = out.map(() => 0);
  let remaining = Math.max(0, whole(amount));
  for (const i of order) {
    if (remaining <= 0) break;
    const room = Math.max(0, whole(maxes[i]) - out[i]);
    const add = Math.min(room, remaining);
    out[i] += add;
    gained[i] = add;
    remaining -= add;
  }
  return { curs: out, gained, unused: remaining };
}
