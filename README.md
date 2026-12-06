# BCG Character Sheet

A mech sheet and compendium for running **Battle Century G Remastered** in Foundry VTT, on the GURPS game system.

## Requirements

- **Foundry VTT** v13 or newer (verified on v14).
- **GURPS game system** for Foundry. The mech sheet is an alternative sheet for the system's Character actors, and the compendium is built for GURPS worlds.
- **Battle Century G Remastered** rulebook. The sheet handles the bookkeeping and links each item to its rulebook page; it does not reproduce the rules.

No other modules are required.

## Features

### Mech sheet
- **Header** on every tab: portrait, mech name, concept, pilot, Power Level, MP left, Genre Points, Extra Powers (when in use) and Defense, plus Roll Initiative and Speed Check buttons. GMs can click the portrait to change it.
- **Tabs:** Combat, Powers, Mech, Upgrades, Weapons, Keywords and Changelog.
- **Permissions:** Owners edit, Observers see everything read-only, and Limited viewers see only the name and portrait.
- **Light or dark colours:** each player chooses their own in the module settings (dark by default).

### Combat tab
- **Status strip** that stays on screen while you scroll: Energy with −/+ buttons, Defense, all four armour layers as HP bars, and quick buttons for Reset Energy, Apply Damage, Heal Damage, Ignore Maiming and Reset HP & Maims.
- **Weapons table:** one row per weapon with a Roll button, range, Energy cost, keywords, location and a Boosted toggle. Expended one-shot weapons show a Reload button. Weapons in a maimed area can't be rolled unless maiming is being ignored or the mech has an active maim immunity.
- **Quick Effects:** buttons for every Energy-cost effect, in three columns: Active Defenses, Internal Upgrades and External Upgrades. Each button shows a short label and its cost, with a hover tooltip. Effects that are maimed or too expensive are greyed out.
- **Layers & Maims:** current HP, maimed areas and maim rolls per layer.
- **External Areas:** which upgrades and weapons sit in each area, with maimed areas marked.
- **Last Damage Received** with Undo.

### Weapon rolls
- A roll window with dice pool, Advantage or Disadvantage, Might, Tension, dropped advantages and other bonuses, each with steppers and "Set to Stat" shortcuts.
- **Checks before rolling:** the roll is blocked if the dice pool doesn't match the Advantage setting, or if the weapon is in a maimed area.
- Spends the weapon's Energy, including the Boost cost, and posts the result to chat. The GM can choose which weapon details are hidden.

### Damage and healing
- **Apply Damage:** carries damage through the layers in order, with Halved and Doubled options and a live preview of each layer.
  - Can estimate damage from the last attack roll in chat, Defense and Active Defense, and send the estimate to chat.
  - The Active Defense bonus fills in automatically from any Active Defense effects used since the mech's last turn.
- **Heal Damage:** repairs layers in a chosen order.

### Powers tab
- **Genre Points** and a second, renameable resource ("Extra Powers") with bubble counters that can go over max, plus Change and Reset buttons. Only the GM can change the Extra Powers maximum.
- **Power cards** for Default/Alternate, Genre, Special and Boss powers, colour-coded by category.
- **Card buttons:** Use Power asks which resource to spend and how much, and can announce the power in chat. Effect shows the power's full text, and Flavor Name renames it.

### Mech tab
- **Identity:** portrait, mech name, concept, pilot and Power Level.
- **MP budget:** spent, max, left, and starting Genre Points.
- **Stats:** Might, Guard, Threshold, Energy, Systems and Speed, each with −/+ steppers for Value and Bonus, a "halve" toggle, and automatic MP costs.

### Items and compendium
- **Custom item types:** Genre Power, Special Power, Boss Ability, Mech Upgrade and Mech Weapon, each with its own sheet.
- **Upgrade Energy costs:** any number of costs per upgrade, each with a short label (e.g. "+3 Def"), a longer tooltip, and, for Active Defenses, the amount it adds to Active Defense.
- **Weapon categories:** Melee, Shooting, Melee-Beam, Shooting-Beam and Default. Range is worked out from the category and keywords, with Boost support.
- **Bundled "BCG System" compendium** of powers, upgrades and weapons. The Changelog tab's Run Import Script button adds the default weapons and powers to a mech.

### Chat and automation
- **Chat cards:** every item can be posted to chat, with its effect text folded away. Most actions can be sent to Everyone, GM Only or Only You.
- **Start of turn** in combat:
  - Energy resets to max (can be turned off in settings).
  - Ignore Maiming ends.
  - Active Defense bonuses clear.
  - If no GM is connected, the mech's owner handles it.
- **Changelog tab:** records changes to the mech's items.

### Settings
- **Reset Energy at the start of a sheet's turn** (world): turns the automatic Energy reset on or off.
- **Second Power Resource Name** (world): what "Extra Powers" is called.
- **Sheet colour scheme** (per player): Dark or Light.

## AI disclosure

This module's code was written with substantial assistance from Anthropic's Claude, an AI model. The maintainers directed the design, decided what went in, and tested every release in Foundry VTT before publishing it. As with any community module, please report bugs on the GitHub issues page and back up your world before updating.

## Ownership & Compatiblity disclosure

This module is fan-made based on the Battle Century G Remastered v1.84. This also includes additions from the Astral Reach Errata by Hypera. Compendium is currently configured to work with the GURPS Game Aid by Nose66.
