/**
 * Start-of-turn upkeep. When it becomes a sheet's turn in combat:
 *   - Energy: Current is reset to its starting value (energyCurrent = null,
 *     the same thing the Reset Energy button does). Setting, on by default.
 *   - Ignore Maiming: ends ("until the beginning of your next Turn"), except
 *     that one granted while it wasn't this sheet's turn survives the very
 *     next turn start (skipNext) and ends at the one after.
 *
 * Only the active GM's client does the writing, so enemy tokens that players
 * don't own never fail for lack of permission and nothing runs twice.
 * Backwards moves (previous turn / rewinds) are ignored, and defeated
 * combatants are skipped by Foundry itself.
 */
import { MOD } from "./genre-power-data.mjs";

const FLAG = "data";
const done = new Map(); // combat id -> "round:turn" already handled (dedupes combatStart + combatTurnChange)

function isForward(prior, current) {
  if (!prior || !current) return true;
  const pr = Number(prior.round ?? 0), pt = Number(prior.turn ?? -1);
  const cr = Number(current.round ?? 0), ct = Number(current.turn ?? -1);
  return cr > pr || (cr === pr && ct > pt);
}

/**
 * Which connected user does the writing: the active GM if there is one,
 * otherwise the first connected player who owns the actor. That way the
 * reset still happens when no GM is logged in.
 */
function isResponsible(actor) {
  const gm = game.users.activeGM;
  if (gm) return gm.isSelf;
  const owners = game.users.filter((u) => u.active && !u.isGM && actor?.testUserPermission?.(u, "OWNER"))
    .sort((a, b) => a.id.localeCompare(b.id));
  return owners[0]?.id === game.user.id;
}

async function startOfTurn(combat, combatant, round, turn) {
  if (!isResponsible(combatant?.actor)) return;
  const key = `${round}:${turn}`;
  if (done.get(combat.id) === key) return;
  done.set(combat.id, key);

  const actor = combatant?.actor;
  if (!actor || actor.type !== "character") return;

  const updates = {};
  if (game.settings.get(MOD, "resetEnergyOnTurnStart")) {
    const cur = actor.getFlag(MOD, FLAG)?.info?.energyCurrent;
    if (cur !== null && cur !== undefined && cur !== "") updates[`flags.${MOD}.${FLAG}.info.energyCurrent`] = null;
  }
  const ignore = actor.getFlag(MOD, "ignoreMaim");
  if (ignore) {
    if (ignore.skipNext) updates[`flags.${MOD}.ignoreMaim.skipNext`] = false;
    else updates[`flags.${MOD}.-=ignoreMaim`] = null;
  }
  if (!Object.keys(updates).length) return;
  try {
    await actor.update(updates);
  } catch (err) {
    console.warn("BCG | start-of-turn upkeep failed for", actor.name, err);
  }
}

export function registerTurnStartHooks() {
  game.settings.register(MOD, "resetEnergyOnTurnStart", {
    name: "Reset Energy at the start of a sheet's turn",
    hint: "When it becomes a mech's turn in combat, its Energy: Current is set back to its starting value. Runs on the active GM's client. Turn this off to manage Energy by hand.",
    scope: "world",
    config: true,
    type: Boolean,
    default: true
  });

  Hooks.on("combatStart", (combat) => {
    startOfTurn(combat, combat.combatant, combat.round, combat.turn);
  });

  Hooks.on("combatTurnChange", (combat, prior, current) => {
    if (!isForward(prior, current)) return;
    const combatant = combat.combatants.get(current?.combatantId) ?? combat.combatant;
    startOfTurn(combat, combatant, current?.round ?? combat.round, current?.turn ?? combat.turn);
  });
}
