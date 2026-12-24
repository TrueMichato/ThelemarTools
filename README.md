# ThelemarTools

**[Open ThelemarTools](https://truemichato.github.io/ThelemarTools/)** to build a D&D 5e character, run a party and keep a journey going between sessions. The standalone tools work in your browser without an account or a campaign server.

## Start playing

| Task | First step |
| --- | --- |
| [Create or resume a character](https://truemichato.github.io/ThelemarTools/charactersheet.html) | Choose **Create character** for the guided builder, **Import file** for a character JSON file, or **Start with a blank sheet**. **Resume** opens your most recent save in this browser. |
| [Run my party](https://truemichato.github.io/ThelemarTools/partytracker.html) | Choose **Add character** or import a Character Sheet export. An import is a snapshot: re-import to pick up later sheet edits. |
| [Continue journey](https://truemichato.github.io/ThelemarTools/journeytracker.html) | Pick up the current journey or start a new one. Journey Tracker reads the local Party Tracker roster. Without a roster, use **Setup** to edit the manual party. |
| [Search rules](https://truemichato.github.io/ThelemarTools/search.html) | Enter a spell, item or rule. On the homepage, press **Shift+F** to search without leaving the directory. |

**Keep your saves.** Return to the same site in the same browser profile. Private windows, another device and a local development server do not share these saves. Before clearing site data or moving, use **Settings → Save State to File** and keep a separate **Export** of important characters. The site backup still uses the `5etools` file type. Use **Settings → Load State from File** to restore it; back up the destination first.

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

The **Campaign Hub is private** and is not part of this standalone release. For recent standalone changes, see the [product branch history](https://github.com/TrueMichato/ThelemarTools/commits/character-sheet-wip/). For development, see [Contributing](CONTRIBUTING.md) and the [product brief](PRODUCT.md).

GitHub Issues and Discussions are disabled. There is no public ThelemarTools support channel. Upstream communities do not provide support for this fork.

## Credits and licenses

Built on [5etools](https://github.com/5etools-mirror-3/5etools-src) · independently maintained. The software is distributed under the [MIT license](LICENSE.md), copyright © 2017 TheGiddyLimit and contributors.

The code license does not grant rights to third-party rules text, adventures, art, fonts, homebrew or extracts. Respect their separate terms, including the [Cinzel license](fonts/Cinzel-OFL.txt) and [Font Awesome notices](css/fontawesome.css). Only use content you are entitled to access under local law.

5etools® is a Registered Trademark of The Norr Group Ltd. All rights reserved.
