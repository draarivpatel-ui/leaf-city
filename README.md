# Leaf City

- Live Demo: https://aariv.xyz/leaf-city/
- Public Repo: https://github.com/draarivpatel-ui/leaf-city
- Demo Video: https://youtu.be/NQ91MQQSjsk

Leaf City is an offline planning tool that shows what changes when a paved or turf space is planted instead. You draw a site, its existing surfaces and trees, and a proposed plan. The map, the impact cards, the comparison chart, the bloom calendar, and the water budget update together from one deterministic engine.

It has no framework, no build step, no package, no font download, and no network calls. Everything runs in the browser.

## Open it

- Double click `index.html`, or serve the folder with any static server, for example `python3 -m http.server`.
- Offline reload, autosave, and the reference image loader need `http://localhost` or `https`. Opening the file directly still runs every calculation and export.
- On the first visit, Leaf City v13 opens the fictional community courtyard with all 17 proposed plantings in place. The summary compares the existing site with year 5. Choose **Show existing** for the original site and **Apply plan** to bring the proposal back.
- **Show me** starts the six-step guide at the original site. Choose **Next**, then **Apply plan** to reach Compare. The comparison updates with your edits, and the sample switch disappears to protect your work. The guide asks before replacing edits, and the next visit restores your saved project.

## See the heat

Press **T** or choose **Thermal** to lay a heat map over the whole site. Sunlit asphalt, roofs and walks glow amber to coral, plants glow teal, and each block carries its own number. Choose **Show existing**, then **Apply plan**, to watch the community courtyard cool.

Choose **+ Tree** and move over the map. The badge shows the drop in mean surface temperature and the corridor links that tree would bring, the heat map redraws with the tree in place, and the legend shows the site average before and after. The preview runs the same engine as the click, so the placed tree delivers the same numbers. Touch screens show the preview while a finger is down, and keyboard users see it follow the coordinates they type. Press **Z** or choose **Undo** to take back the last change. Ctrl+Z or Cmd+Z and their redo still work.

The lens estimates air temperature against open ground. Sunlit hard surface within 4 m warms a cell by up to 3.9 °C, the top of the 1 to 7 °F daytime range the [US EPA](https://www.epa.gov/heatislands/what-are-heat-islands) reports for urban heat islands, scaled by absorptance, shade and radiation. The engine's air screening equation, applied to plants in the same 4 m, cools it by up to 5 °C. Using a citywide range and a 4 m reach for single cells is a planning assumption, so read the lens as a relative index. It feeds no card, export or saved project.

## Try a corridor

Choose **+ Tree** and tap the map near a tree. Repeat beside your new tree. To use the keyboard, focus **+ Tree**, press Enter, adjust the coordinates and press Enter again.

Gold arcs show which tree crowns, shrubs and beds your planting connects to at the selected year. Leaf City traces up to eight horizontal or vertical steps on the 0.25 m grid, staying inside the site. Overlapping plantings count as one link per neighbor. The link count is a play cue and leaves the science, saved plan format and exports unchanged.

With **Heat benefit** on, a blue arc points to the pavement or roof cell with the largest increase in modeled surface cooling. The badge shows the change in mean cooling across hard surfaces as a temperature drop, or the area of new canopy or ground cover when there is no measurable drop. The badge never describes air temperature.

More vegetation brings more butterflies and drifting pollen. Reduced motion keeps the links and badge still and stops the breeze, pollinators and spring effect. Connecting each new planting to the last raises the pitch of the short Web Audio cue along a pentatonic scale. A disconnected planting or another edit starts over. **Sound** silences all cues.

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
| `sw.js` | Service worker that caches the shell for offline use (cache `leaf-city-shell-v15`) |
| `LICENSE` | MIT License |
| `tests/leaf_city.test.mjs` | Unit and engine tests |
| `tests/browser_smoke.mjs` | Headless browser verification |

## Verify the build

Run the 144 unit and engine tests with Node. They need no packages. The size test counts the five files in the offline shell plus the unit suite, for a total of 498,845 bytes and 1,155 bytes of headroom under the strict 500,000 byte limit. The itch.io ZIP contains only the five runtime files.

```sh
node --test tests/leaf_city.test.mjs
```

Run the 192 browser checks with Node 22 or newer and Chrome or Chromium. Set `CHROME_PATH` if needed. The script uses a temporary profile and a local server. It clicks the map at 640x360, 390x844 and 1280x800 and also places a tree inside a 640x360 iframe. It checks the thermal lens, that each preview matches the placed tree, Undo, movement, corridor links, sound frequencies, mute, reduced motion, overflow and console errors. It also verifies the guide, keyboard input, themes, units, model settings, project edits, exports, print and offline reload.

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
- `thermalLens` returns the heat map values and their site mean. `previewPlanting` returns the proposed results for one more planting.
- `computeAll` also returns `plantingDetails` and a per scenario `cells` raster, which the map uses to draw surfaces, heat, stormwater, and highlights.

## AI assistance disclosure

AI coding tools wrote most of the code and tests under Aariv's direction. Before the event, an AI agent helped plan the concept, equations and tests. Application coding began during the event. AI tools also helped with documentation and review.
