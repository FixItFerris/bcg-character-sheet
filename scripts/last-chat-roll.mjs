// "Use last chat roll" as it worked in GURPS Damage Calculator 0.4.0, before 0.5.0 limited it
// to GURPS damage cards. Standalone: no GDC state, no Foundry sheet classes.
// Searches chat from newest to oldest and returns the first message that has:
//   1) a GURPS Game Aid damage payload (flags.transfer), or
//   2) GGA-style damage text ("Rolling 7d (2) pi+ damage ... 16 points of damage"), or
//   3) ANY Foundry roll (uses each roll's total), the part 0.5.0 removed.
//
// Usage (e.g. in a BCG sheet action):
//   import { readLastChatRoll } from "./last-chat-roll.mjs";
//   const res = readLastChatRoll();
//   if (!res) return ui.notifications.warn("No recent chat message with a roll was found.");
//   // res = { damages: [16], type: "pi+", divisor: "2", attacker: "CDR ...", messageId, source: [...] }

export const DAMAGE_TYPES = ["cr", "cut", "imp", "pi-", "pi", "pi+", "pi++", "burn", "tbb", "cor", "tox", "fat"];
export const DIVISORS = ["0.1", "0.2", "0.5", "1", "2", "3", "5", "10", "100", "inf"];

/**
 * Read a GURPS Game Aid damage card's text, e.g.
 * "Rolling 7d (2) pi+ damage. 16 points of damage." -> { damages:[16], divisor:"2", type:"pi+", formula:"7d" }
 * (0.4.0 version: the damage type does not need the word "damage" after it.)
 */
export function parseDamageText(text) {
  const t = String(text ?? "").replace(/\s+/g, " ");
  const out = { damages: [], divisor: null, type: null, formula: null };
  const m = t.match(/(\d+d6?(?:\s*[+-]\s*\d+)?(?:\s*[x*×]\s*\d+)?)\s*(?:\(\s*(\d*\.?\d+|∞)\s*\))?\s*(pi\+\+|pi\+|pi-|pi(?![a-z])|cr(?![a-z])|cut|imp|burn|cor(?![a-z])|tox|fat(?![a-z]))/i);
  if (m) {
    out.formula = m[1].replace(/\s+/g, "");
    out.type = m[3].toLowerCase();
    out.divisor = m[2] === undefined ? "1" : m[2] === "∞" ? "inf" : String(Number(m[2]));
  }
  for (const d of t.matchAll(/(\d+)\s+points?\s+of\s+damage/gi)) out.damages.push(Number(d[1]));
  return out;
}

/**
 * @param {object} [opts]
 * @param {number} [opts.maxMessages=Infinity]  how far back to search
 * @returns {{damages:number[], type:string|null, divisor:string|null, attacker:string|null, messageId:string, source:string[]}|null}
 */
export function readLastChatRoll({ maxMessages = Infinity } = {}) {
  const msgs = game.messages?.contents ?? [];
  const stop = Math.max(0, msgs.length - maxMessages);
  for (let i = msgs.length - 1; i >= stop; i--) {
    const m = msgs[i];
    let damages = [], type = null, divisor = null;
    const source = [];

    // 1) GURPS Game Aid drag payload stored on the message (best effort).
    try {
      const raw = m.flags?.transfer;
      if (raw) {
        const data = typeof raw === "string" ? JSON.parse(raw) : raw;
        const payload = [data?.payload ?? data].flat().filter((p) => p && Number.isFinite(Number(p.damage)));
        if (payload.length) {
          damages = payload.map((p) => Number(p.damage));
          const p = payload[0];
          if (DAMAGE_TYPES.includes(p.damageType)) type = p.damageType;
          if (p.armorDivisor !== undefined && DIVISORS.includes(String(Number(p.armorDivisor) || 1))) divisor = String(Number(p.armorDivisor) || 1);
          source.push("payload");
        }
      }
    } catch (e) { console.warn("LastChatRoll | could not parse damage payload on message", m.id, e); }

    // 2) The card text itself: "Rolling 7d (2) pi+ damage ... 16 points of damage".
    const tmp = document.createElement("div");
    tmp.innerHTML = m.content ?? "";
    const text = parseDamageText(tmp.textContent ?? "");
    if (!damages.length && text.damages.length) { damages = text.damages; source.push("text:damage"); }
    if (text.type && !type && DAMAGE_TYPES.includes(text.type)) { type = text.type; source.push("text:type"); }
    if (text.divisor && (!divisor || divisor === "1") && DIVISORS.includes(text.divisor)) { divisor = text.divisor; source.push("text:divisor"); }

    // 3) Any Foundry rolls on the message (the fallback 0.5.0 removed).
    if (!damages.length && m.rolls?.length) { damages = m.rolls.map((r) => Math.max(0, Math.floor(r.total ?? 0))); source.push("rolls"); }

    if (!damages.length) continue;
    const attacker = m.speaker?.alias ?? m.alias ?? null;
    console.log("LastChatRoll | read chat message", m.id, { damages, type, divisor, attacker, source, parsedText: text });
    return { damages, type, divisor, attacker, messageId: m.id, source };
  }
  console.log("LastChatRoll | no chat message with a roll found. Last message:", msgs.at(-1));
  return null;
}
