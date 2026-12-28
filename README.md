# Leaf City

- Live Demo: https://aariv.xyz/leaf-city/
- Public Repo: https://github.com/draarivpatel-ui/leaf-city
- Demo Video: https://youtu.be/NQ91MQQSjsk

Leaf City is an offline planning tool that shows what changes when a paved or turf space is planted instead. You draw a site, its existing surfaces and trees, and a proposed plan. The map, the impact cards, the comparison chart, the bloom calendar, and the water budget update together from one deterministic engine.

It has no framework, no build step, no package, no font download, and no network calls. Everything runs in the browser.

## Open it

- Double click `index.html`, or serve the folder with any static server, for example `python3 -m http.server`.
- Offline reload, autosave, and the reference image loader need `http://localhost` or `https`. Opening the file directly still runs every calculation and export.
- On the first visit, Leaf City v11.1 opens the fictional schoolyard with all 17 proposed plantings in place. The summary above the map compares the existing site with year 5. Choose **Show existing** for the original site and **Apply plan** to bring the proposal back.
- **Show me** starts the six-step guide at the original site. Choose **Next**, then **Apply plan** to reach Compare. The comparison updates with your edits, and the sample switch disappears to protect your work. The guide asks before replacing edits, and the next visit restores your saved project.

## What you can do

- Draw a rectangular or polygon site, then surfaces and plantings with the rectangle, circle, and polygon tools.
- Place a surface or planting without a pointer. Choose **Draw surface** or **Draw planting**, edit the coordinates that appear, and press Enter to create. Escape cancels the draft.
- Move and resize any shape on the map, or type exact coordinates. Trees store their mature crown, and **Reset to species crown** restores the species default.
- Choose from thirteen built in species or add your own with transparent numeric defaults.
- Load a local reference image, calibrate its scale with two clicks and a known length, and adjust its opacity, offset, and rotation. The image never leaves your device and is never written into the project file.
- Edit the climate, the storm, the soil group, the analysis year, and the model coefficients. The override editor offers the keys the engine accepts, and one action resets them all.
- Highlight the cells behind each impact number, compare existing and proposed values, and read planting day beside the analysis year.
- Export a metrics CSV, a plantings CSV, a Markdown report, a project JSON file, or a printable page.
- Switch between automatic, light, and dark themes. Switching between metric and imperial units keeps the sample controls available. The canopy gain is +1,489.5 m² or +16,032.8 ft².
- Mute or unmute the short interface sounds with the Sound button in the header. The choice persists in this browser, works from the keyboard, and a one-line AI disclosure sits at the foot of the evidence panel.

## How the model works

The engine in `src/canopy_engine.js` holds every calculation. The page only displays what it returns.

**Geometry.** Shapes are stored in whole millimeters and sampled on a 0.25 m grid of cell centers. Each included cell counts as 0.0625 m². A proposed tree stores its mature crown. At an earlier analysis year its radius shrinks by a fixed growth fraction, which is a planning assumption and not a growth law.

**Plant water use and cooling.** Daily reference evapotranspiration comes from the FAO-56 Penman-Monteith equation. Plant water use equals reference evapotranspiration times a crop coefficient. Latent cooling is the energy equivalent of the water evaporated. It is not a predicted air temperature.

**Surface and air temperature.** A hardscape cell under canopy is credited up to 25 °C of surface cooling, scaled by effective shade, material absorptance, and a net radiation proxy. Air temperature screening is capped inside the 1 to 5 °C range reported by the US EPA. The two estimates are kept separate and are never added.

**Stormwater.** Runoff volume uses the NRCS curve number method with an area weighted composite curve number. Peak flow uses the Rational Method. Canopy interception is credited only over connected impervious cover.

**Biodiversity.** A habitat influence index from 0 to 100 combines species richness, native share, bloom continuity, represented structural layers, and a non-diluting pollinator value taken as the best among represented species. Area-weighted Shannon evenness is reported for transparency but excluded from the score, so adding native canopy strata never lowers the total below what the same plan scores without them.

**Water and maintenance budget.** A design day climate held constant across the growing season, effective rainfall as one fraction, establishment multipliers, and expected loss fractions. Cost units stay generic until you enter a labor rate and a water price.

Every headline metric card carries one of three labels.

| Label | Meaning |
| --- | --- |
| Published equation | A standard equation applied as published, such as Penman-Monteith or the curve number method |
| Source-calibrated estimate | A transparent screening function bounded or informed by a public reference, such as shaded surface cooling |
| Planning assumption | A default chosen for planning, such as growth fractions, loss rates, or storm presets |

The Methods section in the app states each source and what the model leaves out. Slope, drainage networks, wall shading, day by day weather, and local prices are not modeled. Storm presets are illustrative and are not local design values. Leaf City does not replace a professional site assessment.

## Files

| Path | Purpose |
| --- | --- |
| `index.html` | Page structure |
| `styles.css` | Themes, layouts, motion, and print rules |
| `src/canopy_engine.js` | Deterministic engine and exports |
| `src/app.js` | Map, tools, panels, guide, storage, and theme |
| `sw.js` | Service worker that caches the shell for offline use (cache `leaf-city-shell-v12`) |
| `LICENSE` | MIT License |
| `tests/leaf_city.test.mjs` | Unit and engine tests |
| `tests/browser_smoke.mjs` | Headless browser verification |

## Verify the build

Run the unit and engine tests with Node (`137/137` passing). They need no packages. Total size across the six core source files (`index.html`, `styles.css`, `src/canopy_engine.js`, `src/app.js`, `sw.js`, `tests/leaf_city.test.mjs`) is `499,946` bytes (`54` bytes below the 500,000-byte budget). This total covers only the six core shipped app files; the browser verification script (`tests/browser_smoke.mjs`, 86,355 bytes), documentation (`README.md`, `DEVPOST.md`), `LICENSE`, and `.gitignore` are excluded as dev-only or non-shipped files.

```sh
node --test tests/leaf_city.test.mjs
```

Run the browser verification (`149/149` passing). It needs Node 22 or newer and Chrome or Chromium. Set `CHROME_PATH` if Chrome is not in the standard location. It starts its own local server on a free port, drives headless Chrome over the DevTools protocol with real pointer and keyboard input, completes the guide with the keyboard alone, checks that the console stays clean, and deletes its temporary files. It checks the first view on desktop and phone, both directions of the sample switch, every analysis year, typed coordinates and site sizes, every override key, the card labels, hover and focus contrast in both themes, imperial canopy gains before and after a tree edit, mobile guide focus, and placement by keyboard alone against the engine, and it prints on US Letter. It also keeps the four key numbers on screen after `Apply plan` at 1440 by 800 and by 900, checks that the finished sample shows zero plan notes and that intentional overlaps pluralize their labels, checks that the map fills its pane at 1280 by 800 without page scroll, verifies the method tiers and honest limits in the collapsible fold below the impact cards, and places a refusal message below the map tools, where it can be dismissed.

```sh
node tests/browser_smoke.mjs
```

The demo plan reproduces these reference values at analysis year 5, and the tests check each one.

| Measure | Existing | Proposed |
| --- | --- | --- |
| Canopy cover | 129.5 m² | 1619 m² |
| Impervious area | 1550 m² | 1250 m² |
| Combined runoff for the design storm | 124.881 m³ | 101.916 m³ |
| Mean surface cooling over pavement and roof | 0.40 °C | 6.78 °C |
| Biodiversity index | 48.50 | 95.50 |
| Species richness | 2 | 12 |
| Plant water use per day | 14332 L | 17577 L |

## Engine surface beyond the minimum

The engine exports everything the specification requires. It also exports helpers that the page and the tests use directly.

- Constants `UNITS`, `SPECIES_BY_ID`, `METHOD_LABELS`, `SPECIES_NATIVE_TAGS`, and `HYDROZONES`.
- `nextId`, `speciesLibrary`, `isNativeForRegion`, `hydrozoneForKc`, `resolveSpeciesDefaults`, `plantingModel`, `formatNumber`, `formatExportNumber`, `idealShapeAreaM2`, `shapeBounds`, `countShapeCells`, and `inputError`.
- `evapotranspirationLitersPerDay`, `latentEnergyKwhDay`, `zoneWaterDemand`, and `computeCostSchedule`.
- `computeAll` also returns `plantingDetails` and a per scenario `cells` raster, which the map uses to draw surfaces, heat, stormwater, and highlights.

The tests also check the size budget from the specification. The six core shipped app files (`index.html`, `styles.css`, `src/canopy_engine.js`, `src/app.js`, `sw.js`, `tests/leaf_city.test.mjs`) total 499,946 bytes uncompressed, staying below the 500,000-byte budget with 54 bytes of headroom. The browser verification script (`tests/browser_smoke.mjs`), documentation, `LICENSE`, and `.gitignore` are excluded because they are dev-only tools or non-shipped metadata, not part of the core application bundle. The test suite enforces a ceiling of 499,999 bytes, just below the 500,000-byte contract limit.

## AI assistance disclosure

AI coding agents helped plan and build Leaf City. Before the event opened, an AI agent helped write a planning document that fixed the concept, the equations, and the test plan. No application code was written before the event began. During the event, AI agents wrote the application code and the tests. Separate AI review sessions checked the build against the specification, and their findings were fixed. The commit history carries no AI attribution, so this section is where the assistance is disclosed. The same disclosure appears inside the game UI as a one-line footer at the foot of the evidence panel: "AI coding assistance (code, UI, and tests), reviewed and verified by the creator."
