# Pokemanki for Obsidian

Catch and train Pokémon as you review your spaced-repetition flashcards.

This is a port of [Pokemanki](https://github.com/sivchinniah/Pokemanki), the Anki
add-on by Siven Chinniah. Anki gave you a Pokémon per deck that levelled up as
you reviewed its cards; this gives you a Pokémon per **tag**, levelled from the
review intervals recorded by the
[Spaced Repetition](https://github.com/st3v3nmw/obsidian-spaced-repetition)
plugin.

> **On the artwork.** The 744 bundled sprites are the property of Nintendo /
> Creatures Inc. / GAME FREAK inc. and are included here for personal,
> non-commercial use only. The MIT licence covers the code alone. This plugin is
> unaffiliated with, and unendorsed by, Nintendo. It is deliberately **not**
> submitted to the Obsidian community plugin list for this reason. See
> [Licensing](#licensing).

## Requirements

- Obsidian 1.4.0 or newer
- The **Spaced Repetition** plugin, with cards you've actually reviewed

Without review data there are no intervals to read, so there are no Pokémon.

## How it works

Each tracked tag is a "deck". Its cards' review intervals decide the level of
its Pokémon, and how many cards it has decides how rare that Pokémon can be.

| Anki (original) | Obsidian (this port) |
| --- | --- |
| Lowest-level deck (no subdecks) | Each tag under a root tag, e.g. `#flashcards/spanish/verbs` |
| Card review interval, in days | `<!--SR:!2024-01-01,4,270-->` interval, plus `sr-interval` frontmatter |
| New card (interval 0) | A card with no scheduling comment yet |
| Deck card count | Cards found under the tag |

A Pokémon's level is the average of what its cards are worth, plus a half-level
offset. There are two curves:

```
classic       value = 100 * sqrt(interval_days / 100)          (the Anki original)
logarithmic   value = 100 * ln(1 + interval_days) / ln(1 + masteryDays)
```

The classic curve maxes out at a **100-day interval** — a card you have simply
learned properly. In Anki that was fine, because a deck of thousands of mostly
new cards averaged far below it. In a vault of a few hundred cards it means tags
pin at level 100 within months and stop growing.

The default logarithmic curve keeps the first week almost identical (a 1-day
card is worth 8 instead of 10, a 1-week card 25 instead of 27) and stretches the
top out: a month is ~42, a year ~72, and only a 10-year interval is worth 100.
Level 100 becomes a claim about long-term retention. The mastery interval is
configurable, and the classic curve is still selectable.

New cards count as interval 0 and hold the level down until you review them —
which is what makes eggs reachable:

| Group state | Level | Result |
| --- | --- | --- |
| Nothing reviewed yet | 0.5 | No Pokémon — you haven't started this deck |
| 1 of 10 cards reviewed once | 1.4 | An egg |
| One card at a 1-week interval | 25.5 | Hatched and evolving |
| One card at a 1-year interval | 72.4 | Nearly there |
| One card at a 10-year interval | 100 | Mastered |

Only the Spaced Repetition plugin's **flashcard** tags (`#flashcards` by
default) are treated as decks. Its note-review tags (`#review/...`) are a topic
axis — a note is routinely filed under both — so counting them as decks would
double-count that note's cards and bury you in one-card Pokémon. They can be
switched on if you really want them.

Tags below **minimum cards per tag** (10 by default) get no Pokémon at all. A
tag with two cards is a label, not a deck, and without a floor every stray one
claims a Pokémon of its own.

Every note counts towards its **most specific** tag, so a note tagged
`#flashcards/renal` trains the renal Pokémon while one tagged plainly
`#flashcards` trains the parent. Nothing is counted twice and no note is
orphaned — which is where this deliberately departs from Anki, since the
original simply ignored cards sitting directly in a parent deck.

If you want the classics only, the **Generations** setting has a preset for it:
Gen 1–2 leaves 257 species in play and keeps Kanto and Johto intact, including
Johto starters and the gen-2 Eevee lines, while excluding the gen-4 evolutions
of earlier Pokémon (Magmortar, Leafeon, Magnezone and friends) since those are
themselves generation 4.

Below level 5 you have an egg, which hatches as you review. Above a species'
evolution thresholds it evolves. Rarity tiers come from card count, defaulting
to the original cutoffs of 100 / 250 / 500 / 750 / 1000 for tiers E / D / C / B / A —
a tag at the top tier gets to pick a starter.

**Those defaults are Anki-sized.** A deck of several thousand cards is ordinary
there; in an Obsidian vault it usually isn't, and a vault whose biggest tag holds
200 cards lands entirely in the commonest tier — which has only 17 species in
Gen 1–2, none of them the ones you're hoping for. Use **Calibrate to this vault**
in the Rarity settings: it fits the five thresholds to your actual tag sizes so
the full range, starters included, comes back into play.

## Installing

Not in the community plugin list, and it shouldn't be (see
[Licensing](#licensing)). Build it yourself:

```bash
git clone https://github.com/Dannyb685/obsidian-pokemanki.git
cd obsidian-pokemanki
npm install
npm run build
```

Then copy `main.js`, `manifest.json` and `styles.css` into
`<your-vault>/.obsidian/plugins/obsidian-pokemanki/`, and enable Pokemanki in
Obsidian's community plugin settings. That's everything — the sprites are baked
into `main.js`, so there is no assets folder to carry and nothing to download at
runtime.

That matters if you sync your vault. Obsidian Sync copies only `main.js`,
`manifest.json`, `styles.css` and `data.json` out of a plugin folder, so a
plugin that keeps its art in a subfolder works on the machine you installed it
on and shows blank squares everywhere else. Baking the art into the bundle means
wherever `main.js` lands, the Pokémon land with it.

To develop against a vault directly, clone into
`<your-vault>/.obsidian/plugins/obsidian-pokemanki/` and run `npm run dev` for a
watching build.

## Using it

Open the Pokémon view from the ribbon (the sparkles icon) or the
**Pokemanki: Open Pokémon view** command. Levels recompute automatically a few
seconds after your notes change, and on demand from the refresh button.

Commands, all prefixed **Pokemanki:**

| Command | What it does |
| --- | --- |
| Open Pokémon view | Opens the grid |
| Refresh Pokémon | Rescans the vault now |
| Nickname a Pokémon | Sets or clears a nickname |
| Reroll a Pokémon | Swaps one Pokémon for another of the same rarity, keeping its level |
| Trade Pokémon | Three offers a day, swapping species at the same level |
| Prestige / Unprestige a Pokémon | At level 60+, drops the displayed level by 50 and lifts the level cap |
| Give / Take Everstone | Freezes the current form, so it stops evolving |
| Give / Take Mega Stone | Shows the mega form, where one exists |
| Give / Take Alolan Passport | Shows the Alolan form, where one exists |
| Reset Pokémon | Forgets every Pokémon, nickname, item and prestige |

An everstoned Pikachu wears one of Ash's caps, as it did upstream.

Right-click a Pokémon to reroll just that one. Species are only kept distinct
when they're first handed out, so an older collection can repeat itself; the
reroll picker marks any species you hold on more than one tag, and rerolls the
one you choose rather than every repeat at once — a line you split across
related tags on purpose stays put.

Sort and filter the grid from the header, and click any Pokémon to hear it —
each species answers with its own two-note chirp, derived from its name.

### While you review

The point of all this is the review session itself, so Pokemanki rides along
with the Spaced Repetition plugin rather than waiting in a tab you have to visit.

Open a review — in the modal or in a tab, both work — and a companion panel
appears in the corner showing the Pokémon for the deck you're on. It reacts to
every answer: a hop when you pass, a shudder when you lapse, and a chiptune blip
pitched to the grade. Correct answers build a streak, which warms and grows in
the corner and chimes every fifth card.

XP is not invented. It is the real change in level, multiplied by 100 so a
single card in a 500-card deck reads as `+2` rather than `+0.02`. As the notes
are rewritten the bar fills, and level-ups announce themselves in the panel.

Evolutions and hatches are held back until the session ends and then play in
full, the way evolution follows a battle in the games. You can switch them to
interrupt immediately if you'd rather not wait.

When you close the session, a recap shows what you earned: cards reviewed, XP,
your best streak, and every Pokémon that gained a level with its before and
after. Then the held-back evolutions play.

Which Pokémon the panel shows is worked out from the note the Spaced Repetition
plugin just rewrote, so it follows you as you move between decks.

### Sound and motion

Catching, hatching and evolving each play a full-screen sequence: the evolution
one flashes between silhouettes of the old and new form, accelerating into a
white flash and a fanfare. Click anywhere or press Escape to skip; skipping also
clears any queued sequences, and at most three play at once so a first-ever scan
doesn't hold you hostage.

Everything else is inline — levelling up glows the card in its rarity colour and
floats a `+N` off it, and progress bars animate to their new fill.

Sound effects are synthesised with the Web Audio API rather than shipped as
files, so there are no audio assets in the repo and nothing to download. Both
sounds and animations can be turned off in settings, and the system
`prefers-reduced-motion` setting overrides the animation toggle either way.

### Shinies

Roughly one tag in 40 gets a shiny: recoloured, gold-rimmed, marked with a star,
and announced with a chime when it first appears. The roll is deterministic from
the tag name, so a shiny stays shiny as it evolves, and the rate is configurable
(set it to 0 to turn shinies off). Since there are no shiny sprites to bundle,
the effect is a hue rotation on the normal one.

## Settings

- **Tags** — auto-discover every tag under a root tag, or list tags by hand,
  whether notes group by their most specific tag, the minimum cards a tag needs
  to earn a Pokémon, whether the Spaced Repetition plugin's note-review tags
  count as decks, and a button to reroll a single Pokémon.
- **While reviewing** — the companion panel and its corner, whether evolutions
  interrupt or wait for the recap, the session recap, and the status bar item.
- **Cards** — "Match the Spaced Repetition plugin" reads separators, cloze
  settings and flashcard tags from that plugin so you only configure them once.
  Turn it off to set them by hand.
- **Rarity** — the five card-count thresholds, a one-click calibration that fits
  them to your vault's actual tag sizes, and the level curve with a preview of
  what each review interval is worth.
- **Generations** — pick a span from the preset list (Gen 1 only, Gen 1–2, Gen
  1–3, Gen 1–4, or all five), or tune the individual toggles. Narrowing the
  range retires the species outside it: anything you own is replaced by one of
  the same rarity and keeps its level, nickname, held items and prestige, and
  you're told how many before it happens. Also picks X or Y mega forms for
  Charizard and Mewtwo.
- **Sound and motion** — sound effects and volume, animations, full-screen
  cinematics, and the shiny rate.
- **Behaviour** — automatic refresh and level-up notices.

State lives in the plugin's own `data.json`, not in your vault's notes.

## Differences from the Anki original

Faithfully ported: the level formula, rarity tiers, egg and hatching bands,
evolution thresholds, the 100-level cap, prestige, the four held-item behaviours,
nicknames, daily trades with their asymmetric tier table, and the notice wording.

Deliberate changes:

- **Tags instead of decks**, since Obsidian has no decks. Folder-based grouping
  isn't implemented.
- **Card counting is approximate.** Rather than reimplementing the Spaced
  Repetition plugin's parser, the port counts single-line separators, multiline
  `?` separators and cloze deletions, ignoring frontmatter and fenced code. Where
  the count and the number of scheduling comments disagree, the larger wins and
  the remainder is padded with new cards. This affects rarity tier and the level
  average, so tune the separator setting if your deck sizes look wrong.
- **CSS progress bars** replace the 20 bundled progress-bar PNGs, so they follow
  your theme and stay sharp.
- **Card parsing follows the Spaced Repetition plugin** by default, reading its
  separators, cloze settings and flashcard tags out of its own `data.json` so
  the two never drift apart.
- **A note in a parent tag still counts.** Anki skipped cards sitting directly in
  a deck that had subdecks; here they train that tag's own Pokémon.
- **Species don't repeat needlessly.** A new Pokémon prefers a species no other
  tag has yet, falling back to a duplicate only once the tier is exhausted.
  Upstream drew at random every time, which in a small tier meant the same two
  or three Pokémon over and over.
- **Shinies are new**, and so are the cinematics, sound effects, per-species
  cries and the sort/filter controls. The original had none of this; the Anki
  add-on rendered a static table inside the Stats window.
- **No "decks vs tags" toggle, no threshold auto-recommendation, and no
  move-to-top/bottom commands** — the last two were no-ops upstream that only
  told you to restart Anki.

Upstream bugs fixed along the way:

- `Tyrantiar` in the gen-2 table is spelled `Tyranitar`, so a Larvitar reaching
  level 55 no longer shows a broken image.
- Alolan forms tested for a `_Alolan` sprite suffix while the files are named
  `_Alola`, so the Alolan Passport never did anything. It works now.
- Numbered variants (`Eevee3`, `Tyrogue2`, `Slowpoke2`) are stored with their
  number intact. Upstream collapsed Tyrogue and Slowpoke to a bare name that
  matches no data row, which silently rerolled the Pokémon or switched its
  evolution line.
- The gen-5 starter list was `["Snivy", "Tepig" "Oshawott"]` — a missing comma
  that concatenated into one name. It now offers three.
- Held-item sprite suffixes are validated before use instead of being
  concatenated into filenames that may not exist.

## Development

```bash
npm install
npm test        # 189 checks over the ported game logic, no Obsidian needed
npm run build   # typecheck + production bundle
npm run dev     # watching build
npm run gen-data
npm run gen-sprites
```

To iterate on styling without launching Obsidian, serve the repo root and open
`dev/preview.html` — it stubs Obsidian's theme variables and renders the grid,
both themes, and the hatch and evolution sequences against the real sprites and
the real `styles.css`.

```bash
python3 -m http.server 8917
```

`npm run gen-data` regenerates `src/data/evolutions.ts` from
`scripts/pokemon_evolutions/*.csv`. It fails if any species in the tables has no
sprite, which is how the `Tyrantiar` typo surfaced.

`npm run gen-sprites` regenerates `src/data/spriteData.ts`, converting
`assets/pokemon_images/*.png` to 160px WebP and embedding each one as a base64
data URI — 744 sprites, about 5.8 MB, which is most of the built `main.js`. It
needs `cwebp` (`brew install webp`); the generated file is committed, so a plain
`npm run build` doesn't. Raise the resolution with
`SPRITE_WIDTH=240 npm run gen-sprites` if you want sharper cinematics and don't
mind a bigger bundle.

Don't edit the generated files.

Layout:

| Path | Role |
| --- | --- |
| `src/sr.ts` | Reads tags and Spaced Repetition intervals out of the vault |
| `src/compute.ts` | The levelling engine — port of `compute.py` |
| `src/species.ts` | Generation selection, tiers, evolution lookup |
| `src/messages.ts` | Event classification and notice wording — port of `alertMsgText` |
| `src/trades.ts` | Daily trade offers — port of `trades.py` |
| `src/audio.ts` | Chiptune synthesiser and the sound library |
| `src/srConfig.ts` | Reads the Spaced Repetition plugin's own settings |
| `src/review.ts` | Live review session: detection, streaks, XP |
| `src/hud.ts` | The review companion panel |
| `src/summary.ts` | End-of-session recap |
| `src/cinematic.ts` | Catch, hatch and evolution sequences |
| `src/view.ts` | The Pokémon grid |
| `src/actions.ts` | Nickname, items, prestige, trades, reset |
| `src/settings.ts` | Settings tab |

Tests stub the `obsidian` module (`tests/stub-obsidian.ts`) so the pure logic
runs in Node; the UI layer isn't covered.

## Licensing

Pokémon is the intellectual property of Nintendo / Creatures Inc. / GAME FREAK
inc. The sprites in `assets/pokemon_images/` are theirs, carried over from the
original add-on. **This repository bundles them, so keep it private** — don't
publish it and don't submit it to the Obsidian community plugin list, which
would not accept it.

The code is MIT licensed. See [LICENSE](LICENSE) for the original add-on's
notices from Siven Chinniah and Yoonchae Lee (bluegreenmagick).

## Credits

Siven Chinniah for Pokemanki, "inspired by the big throbbing brain of Xander
Schmidt and the fabulous hair of Ben Gorman"; Yoonchae Lee (bluegreenmagick) for
the later Anki 2.1 work; st3v3nmw for the Spaced Repetition plugin this reads.
