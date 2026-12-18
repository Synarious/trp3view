# TRP3 Profile Viewer

A browser-only viewer for **Total RP 3 (TRP3)** character profiles. Paste a
TRP3 export string and the app decompresses the payload, decodes the
LibSerialize token stream, and renders the character profile in a clean
web layout plus an in-game style preview that mimics the WoW client.

No build step or server is required. Open `index.html` directly in a browser.

## Features

- **Import TRP3 exports** — accepts the full `!v3!BEGIN ... !v3!END` profile
  string (or a bare Base64 payload).
- **Profile rendering** — name, title, race, class, role, portrait, basic
  information cards, traits, and formatted About text.
- **Modern personality traits** — reads the CBOR `player.characteristics.PS`
  array, including the 11 current TRP3 presets (`ID` + `V2`, 0–20 scale) and
  custom left/right traits (`LT`, `RT`, `LI`, `RI`, `LC`, `RC`, `V2`).
  Legacy `lN` / flat preset formats and legacy `VA` (0–6) values remain
  supported as fallbacks.
- **IC / OOC status boxes** — displays `player.character.CU` ("Currently", IC)
  and `player.character.CO` ("Other information", OOC), preserving line breaks.
- **Hide OOC toggle** — OOC information is shown by default. The toggle in the
  Character Status panel hides it in the web view and in-game preview, shows an
  "OOC information hidden" note, and is respected by Discord export. The toggle
  is excluded from PNG exports.
- **Reader view / In-game style** — switch how the About panel is rendered.
  Reader view flows text into clean paragraphs; In-game style follows TRP3
  markup, 550px authored layout, banners, images, headings, and colours.
- **In-game full-screen preview** — a WoW-style frame with character header,
  attributes, traits, status boxes, and formatted About text.
- **Edit mode** — double-click editable text or icons to change values in the
  token stream. The profile is re-parsed and repainted immediately.
- **Class and faction themes** — Parchment (default), all WoW classes, Alliance,
  and Horde palettes, with automatic theme detection from the profile class.
- **Recent profiles** — up to 8 profiles are stored in `localStorage`.
- **Exports**
  - **PNG** — fixed 1280px composition captured at 2x resolution with bundled
    essential artwork, system-font fallback, and no editing controls.
  - **Discord** — formatted Markdown copy, including basic information,
    Currently (IC), OOC (unless hidden), personality bars, and About text.
  - **TRP3 string** — re-encodes the token stream into a pasteable TRP3 export
    and copies it to the clipboard.

## Usage

1. Open `index.html` in a modern browser.
2. Click **Import profile**.
3. Paste a TRP3 character profile export string.
4. Use **Reader view** / **In-game style** to switch the About panel style, or
   **Full-screen preview** for the WoW-style modal.
5. Use **Hide OOC / Show OOC** in the Character Status panel to control OOC
   visibility.
6. Use **Edit profile** to enable in-place double-click editing.
7. Use **Export profile** to download a PNG, copy Discord Markdown, or copy a
   TRP3 export string.

## Requirements

- A modern browser with JavaScript enabled.
- An internet connection for the CDN dependencies and remote WoW icons/textures:
  - Tailwind CSS
  - Pako (zlib/deflate)
  - html-to-image
  - Font Awesome
  - Wowhead icon CDN (`wow.zamimg.com`)
  - `Gethe/wow-ui-textures` mirror via jsDelivr
- Essential artwork (map loading screen, Deceitful icon, question-mark fallback)
  is bundled in `assets.js` so key images still export when `index.html` is
  opened via `file://`.

## File layout

Scripts are plain (non-module) files sharing one global namespace, `window.TRP3`.
Load order in `index.html` matters because each file attaches to `TRP3`:

| Order | File | Responsibility |
|-------|------|----------------|
| 0 | `assets.js` | Embedded essential artwork for browser and direct-file export |
| 1 | `theme.js` | Class/faction themes, `TRP3.defaults` personality presets, `applyTheme`, shared state/actions bootstrap |
| 2 | `format.js` | Texture/icon resolution and TRP3 markup formatter (Reader / In-game) |
| 3 | `core.js` | LibSerialize token codec, CBOR helpers, token stream → profile parser, personality decoding |
| 4 | `render.js` | View layer: modals, tabs, edit mode, DOM painting, `data-action` dispatch |
| 5 | `app.js` | Boot, import pipeline, history storage, exports (TRP3 / Discord / PNG) |

Other files:

- `index.html` — page structure and markup for the welcome screen, profile
  output, modals, and in-game preview.
- `design.css` — responsive interface styling. Theme palette values live in
  `theme.js`.
- `tests/` — Node test suites (`node --test tests`).

All interactions are wired through delegated `data-action` attributes handled by
`dispatchAction` in `render.js`; no functions are attached directly to `window`.

## Profile parsing

`core.js` extracts a token list from the decompressed LibSerialize bytes, then
parses it into a profile object:

- `firstName`, `lastName`, `fullTitle`, `race`, `role`, `class`, `icon`
- `attributes` — misc profile attributes
- `traits` — miscellaneous traits
- `personality` — preset/custom personality traits with names, icons, colours,
  `value`, and `maxValue`
- `currently` — `player.character.CU` (Currently / IC)
- `ooc` — `player.character.CO` (Other information / OOC)
- `aboutRaw`, `aboutStripped` — About text and markup
- `tokens` — original token stream for editing and re-encoding
- `_meta` — token indices used by edit mode (name, title, icon, attributes,
  about, status fields, personality edit fields)

Personality traits are decoded at the CBOR level so modern profiles work
correctly. The parser targets the `PS` array inside `characteristics` and avoids
false positives from unrelated `misc` data. Preset traits map their `ID` to the
canonical 11 TRP3 presets in `theme.js`; custom traits use their stored labels,
icons, and left/right RGB colours. Values on the modern 0–20 scale are converted
to percentages with `personalityPercent(value, maxValue)`.

## TRP3 markup and text formatting

`format.js` turns TRP3 markup into HTML:

- `{h1}`, `{h2}`, `{h3}` headings (with optional alignment/colour)
- `{p}` paragraphs
- `{col:RRGGBB}` / `{/col}` colour spans, balanced across headings
- `{img:...}` inline images and full-width banners in in-game mode
- `{link*url*label}` links
- `{icon:...}` icons where supported

Reader view omits images and flows text into clean paragraphs. In-game style
keeps the authored 550px canvas with explicit line breaks, banner height
reservation, and decorative dividers, scaled down as a whole on narrow panels.

## Texture and icon resolution

TRP3 references WoW textures by in-game path, e.g.
`Interface\QuestionFrame\answer-ChromieScenario-Hourglass`. Browsers cannot load
those paths, so `format.js` maps references to two hosts:

- **Icons** — `https://wow.zamimg.com/images/wow/icons/large/` keyed by bare
  icon name (`.jpg`, case-insensitive).
- **Interface textures** — `https://cdn.jsdelivr.net/gh/Gethe/wow-ui-textures@live/`
  with the same folder tree as Blizzard's `Interface\` art. **Case-sensitive.**
  Texture paths are normalized by replacing `\` with `/`, stripping a leading
  `Interface/`, stripping the extension, and appending `.PNG`.

A reference is treated as an icon when it has no folder or its first folder is
`Icons\`. Everything else uses the texture mirror. `resolveImageUrl()` returns
`{ src, fallback }`, and rendered images include an inline `onerror` handler
that swaps to the fallback once before hiding the element.

The `Gethe/wow-ui-textures` mirror is frozen at patch 9.2.7, so newer artwork
404s there. `TEXTURE_OVERRIDES` maps curated newer paths to bundled or hosted
alternatives (for example the Expansion 09 map loading screen). Add overrides
with `TRP3.setTextureOverride(path, url)` or by extending the map in
`format.js`.

If a texture 404s, check case mismatches first — folder and file names are
case-sensitive on jsDelivr. To refresh a cached jsDelivr file:

```bash
curl "https://purge.jsdelivr.net/gh/Gethe/wow-ui-textures@live/QuestionFrame/answer-ChromieScenario-Hourglass.PNG"
```

## Exports

### PNG

PNG export clones the live profile into a separate snapshot, sets a 1280px
composition at 2x pixel ratio with 32px margins, removes interactive controls
(`[data-export-ignore="true"]`, the About toolbar, and export/edit controls),
and embeds available artwork. It first captures pixels from displayed images and
reuses a bounded cache, avoiding repeated network fetches. Missing images are
left blank instead of aborting the download. Font embedding falls back to system
fonts if remote stylesheets are unavailable. The live layout and scroll position
are not modified.

### Discord Markdown

Copies a Markdown summary with:

- Character name, title, race, and class
- Basic Information attributes
- Currently (IC)
- Other Information (OOC), omitted while OOC is hidden
- Personality trait bars
- Cleaned About text

### TRP3 String

Re-encodes the (possibly edited) token stream with `encodeLibSerialize`, deflates
it with Pako, Base64-encodes it, wraps it in `!v3!BEGIN / !TRP3!PROFILE /
!v3!END`, and copies it to the clipboard for import back into WoW.

## Tests

Run the Node test suites from the project root:

```bash
node --test tests
```

The suites cover:

- Personality parsing (presets, legacy `VA`, custom traits, colours, edit
  indices, false-positive avoidance)
- IC/OOC status parsing and edit indices
- TRP3 markup formatting and in-game layout regressions
- PNG export fallback behavior, image caching, snapshot handling, and error
  recovery

## Bundled artwork sources

Artwork is embedded in `assets.js`; the names below are resource keys, not
separate files. All World of Warcraft artwork belongs to Blizzard Entertainment.

- `textures/loadscreen-mappirate.webp` — game texture
  `Interface/GLUES/LOADINGSCREENS/Expansion09/Main/LoadScreen_MapPirate`,
  FileDataID 5580542, retrieved from `https://wago.tools/api/casc/5580542`.
  Converted from BLP to WebP at 1600px width.
- `icons/deceitful.jpg` — `ability_rogue_disguise`, retrieved from
  `https://wow.zamimg.com/images/wow/icons/large/ability_rogue_disguise.jpg`.
  Replaces the unavailable legacy `inv_misc_mask_02` personality icon.
- `icons/questionmark.jpg` — `inv_misc_questionmark`, retrieved from
  `https://wow.zamimg.com/images/wow/icons/large/inv_misc_questionmark.jpg`.

## Known limitations

- The About-frame tiled background (`data.BK`) is not rendered yet.
- Interface textures added after patch 9.2.7 require a manual
  `TEXTURE_OVERRIDES` entry.
- TRP3 addon-specific art shipped in `totalRP3/Resources/` is not hosted on the
  texture mirror.
- Some remote icon and texture requests still require network access; bundled
  assets cover only the essential artwork listed above.
