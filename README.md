# ThelemarTools

**[Open ThelemarTools](https://truemichato.github.io/ThelemarTools/)** to build a D&D 5e character, run a party and keep a journey going between sessions. The standalone tools work in your browser without an account or a campaign server.

## Start playing

| Task | First step |
| --- | --- |
| [Create or resume a character](https://truemichato.github.io/ThelemarTools/charactersheet.html) | On a new draft, choose **Create character** for the guided builder, **Import file** for character JSON, or **Start with a blank sheet**. On desktop you can also type directly into the sheet below. **Resume** opens the most recent save in this browser. |
| [Run my party](https://truemichato.github.io/ThelemarTools/partytracker.html) | Choose **Add character** or import a Character Sheet export. Re-import to refresh the build without replacing current combat. Only one tab edits; choose **Take over editing** to switch tabs. |
| [Continue journey](https://truemichato.github.io/ThelemarTools/journeytracker.html) | Open **Travel → Continue journey** from Party Tracker. If Dawn shows an example party, use **Setup** to enter your heroes. Late arrivals don't change completed rolls. Look in **Timeline** for unresolved encounters. |
| [Search rules](https://truemichato.github.io/ThelemarTools/search.html) | Enter a spell, item or rule. On the homepage, press **Shift+F** to search without leaving the directory. |

**Coming from the DM Screen?** Journey Tracker offers **Review import** without switching away from your trip. Choose **Not now** to keep playing. You can return via **Journeys → Import from DM Screen…**. Importing leaves the board intact. If you already have a trip, choose **Open imported journey** when you want to switch.

**Playing two characters?** Open a tab for each. If the second tab reopens Rowan, choose Mira under **Characters**. You can edit both at once. Only a second tab for the **same character** is view-only. Each journey works the same way. Viewers can follow saves, inspect and export. To move editing, choose **Take over editing**, then **Allow takeover** in the original tab. Finish or cancel open edits and resolve save errors there first. If the editor has closed, try **Take over editing** again. Without reliable browser storage and Web Locks, use a supported browser over HTTPS to edit.

**Keep your saves.** Return to the same site in the same browser profile. Private windows, another device and a local development server do not share these saves. Before clearing site data or moving, use **Settings → Save State to File** and keep a separate **Export** of important characters. The site backup still uses the `5etools` file type.

**To restore**, back up the destination, finish saving or export any unsaved drafts, then close all Character Sheet, Journey Tracker and Party Tracker editors. Even one open editor blocks **Load State from File**, not backup creation. Restore from **Settings** on the home page and reload any viewers. A file without a party removes the destination's tracked party and clears its shared roster. Reopen Party Tracker to share a restored party or import a legacy DM Screen party.

**After upgrading, make a fresh backup in the original browser profile.** Older files may omit saves still on the device. Export important journeys separately, too. Save State cannot find an extra journey missing from both the journey switcher and the site's storage index.

## Run a local copy

Use Node.js 24 or newer with npm. The published site comes from [`character-sheet-wip`](https://github.com/TrueMichato/ThelemarTools/tree/character-sheet-wip), not `main`. Start from that branch:

```sh
git clone --branch character-sheet-wip https://github.com/TrueMichato/ThelemarTools.git
cd ThelemarTools
npm ci
npm run serve:dev
```

Open [localhost:5050](http://localhost:5050/index.html) rather than opening the HTML file directly. No build or Hub setup is required. Local saves do not mean fully offline content: some books in the [homebrew index](homebrew/index.json) and images load from external sites.

## Guides and project status

[Character Sheet](docs/charactersheet/README.md) · [Party Tracker](docs/partytracker/README.md) · [Journey Tracker](docs/journeytracker/README.md) · [DM Screen](docs/dmscreen/README.md) · [Crafting](docs/crafting/README.md)

For content authors, **Utilities → [Item Pack Workspace](itempack.html)** opens a local item file without installing it. [Edit a master and review a 5etools export](docs/itempack.md), or use the [compatibility report](packages/thelemar-content/README.md) to check a whole book. Conversion is limited to a small item subset, not entire books or character saves.

The **Campaign Hub is private** and is not part of this standalone release. For recent standalone changes, see the [product branch history](https://github.com/TrueMichato/ThelemarTools/commits/character-sheet-wip/). For development, see [Contributing](CONTRIBUTING.md) and the [product brief](PRODUCT.md).

GitHub Issues and Discussions are disabled. There is no public ThelemarTools support channel. Upstream communities do not provide support for this fork.

## Credits and licenses

Built on [5etools](https://github.com/5etools-mirror-3/5etools-src) · independently maintained. The software is distributed under the [MIT license](LICENSE.md), copyright © 2017 TheGiddyLimit and contributors.

The code license does not grant rights to third-party rules text, adventures, art, fonts, homebrew or extracts. Respect their separate terms, including the [Cinzel license](fonts/Cinzel-OFL.txt) and [Font Awesome notices](css/fontawesome.css). Only use content you are entitled to access under local law.

5etools® is a Registered Trademark of The Norr Group Ltd. All rights reserved.
