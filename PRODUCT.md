# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Players and Dungeon Masters use the site during preparation and active play. They need to locate game information quickly, build and manage characters, and run sessions without interface friction or visual distraction.

## Product Purpose

ThelemarTools helps a D&D 5e group keep playing between sessions. Players build and manage characters. A DM can run a party, plan travel and look up rules without asking everyone to create an account or switch character tools.

## Positioning

Built on [5etools](https://github.com/5etools-mirror-3/5etools-src) and independently maintained, ThelemarTools puts local play alongside the searchable reference directory. Thelemar homebrew, the Character Sheet, Party Tracker and Journey Tracker work together without requiring a campaign server.

## Operating Context

At a laptop during preparation, a player can build a character and export it as JSON. A DM can import that file into Party Tracker or enter a character by hand. The import is a snapshot, not a live link to the sheet. During play the DM can check the party at a glance and use the same local roster for a journey. Without a roster, Journey Tracker has a manual party.

## Capabilities and Constraints

The [public site](https://truemichato.github.io/ThelemarTools/) runs the standalone `character-sheet-wip` branch. Campaign Hub is private. Browser saves belong to a site and browser profile; they are not a cloud backup. Preserve existing URLs, save keys and export compatibility. Some optional content needs network access. Public support arrangements are undecided; Issues and Discussions are disabled.

## Brand Commitments

Practical, familiar, unobtrusive. The interface should feel dependable and information-dense without competing with the game or its users' attention.

## Anti-references

Avoid decorative SaaS styling, novelty-first interactions, and visual treatments that reduce scanability or make tool workflows feel less familiar.

## Evidence on Hand

The [getting-started guide](README.md#start-playing), [Party Tracker import guide](docs/partytracker/04-drawer-import-settings.md), [Journey Tracker integration guide](docs/journeytracker/03-party-integration.md) and [product review](docs/product-review/README.md) document the workflows and their limits. Review recommendations are not shipped features. [DESIGN.md](DESIGN.md) describes the Character Sheet, not a mandate to redesign every tool.

## Product Principles

1. Keep the game and the task in focus, not the interface.
2. Make dense information easy to scan, filter, and act on.
3. Preserve familiar, predictable controls across tools.
4. Favor dependable feedback and clear states over visual novelty.
5. Support both preparation and in-session use under time pressure.

## Accessibility & Inclusion

Meet WCAG 2.1 AA. Preserve readable contrast, keyboard operation, clear focus, reduced-motion support, and interfaces that remain usable for color-blind users.
