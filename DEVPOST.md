# Leaf City

- Live Demo: https://aariv.xyz/leaf-city/
- Public Repo: https://github.com/draarivpatel-ui/leaf-city
- Demo Video: https://youtu.be/NQ91MQQSjsk

## Problem

Urban planners, community planners, and community groups need to compare what happens when a paved or turf space is planted instead. Existing tools are either too complex for a quick screening or hide the assumptions behind the numbers. Leaf City is an offline planning tool that shows what changes when a paved or turf space is planted instead. Every number is labeled as a published equation, a source-calibrated estimate, or a planning assumption, so users can see exactly how much confidence to place in each result.

## Community courtyard demo

Leaf City v13 opens with all 17 proposed plantings in place on a first visit. The year 5 comparison shows canopy growing from 129.5 to 1,619 m², impervious area falling from 1,550 to 1,250 m², and modeled storm runoff falling from 124.9 to 101.9 m³. Estimated surface cooling rises from 0.40 to 6.78 °C. The biodiversity score rises from 48.5 to 95.5, with 12 species in the proposed plan.

Press **T** for the thermal lens, a heat map of estimated air temperature over the whole site. Hover with **+ Tree** to preview the exact surface cooling and corridor links before planting, with the heat map updating live. Press **Z** to undo.

Choose **+ Tree** and tap beside a planting. Gold arcs mark nearby crowns and beds. A blue arc marks the cell with the largest gain in surface cooling.

Choose **Show existing** to see the original community courtyard, then **Apply plan** to restore the proposal. Your unit preference carries over between views and on reload. Saved edits reopen on the next visit.

## Guided walkthrough

1. Click **Show me** to start the six-step guide at the original site with three trees.
2. Click **Next** to see the planting plan.
3. Click **Apply plan** to add the trees, shrubs, meadow and pollinator beds. Step 3, Compare, highlights changes on the map and pairs the existing and proposed values in a chart.

From there, the guide walks through Inspect (step 4), Methods (step 5), and Export (step 6). Every file export (metrics CSV, plantings CSV, Markdown report, project JSON, print report) is generated entirely on-device. Nothing is sent to any server.

## Equation and Label Summary

Every headline metric carries one of three method labels:

| Label | Meaning | Examples |
| --- | --- | --- |
| Published equation | A formula from a cited public source | FAO-56 Penman-Monteith reference ET, NRCS curve number runoff, Rational Method peak flow |
| Source-calibrated estimate | A screening estimate bounded by published ranges | Surface shade cooling (EPA 11 to 25 C range), air temperature screening (EPA 1 to 5 C range), canopy interception (i-Tree style) |
| Planning assumption | An editable default for scenario planning | Biodiversity composite index, growth curves, water and maintenance budget |

The biodiversity index is a composite of five components: species richness (weight 0.30), native share (0.20), bloom continuity (0.15), represented vegetation layers (0.20), and pollinator value (0.15). Shannon evenness is computed and reported separately but is excluded from the composite score so that adding native canopy strata never dilutes the biodiversity total.

Stormwater combines the NRCS curve number method (runoff volume) with the Rational Method (peak flow, Q = C * i * A / 360) and an i-Tree inspired canopy interception credit applied only over connected impervious cover.

## AI Disclosure

AI coding tools wrote most of the code and tests under Aariv's direction. AI tools helped plan the project before the event and helped with documentation during the event. They also helped review the implementation and run verification checks. All scientific formulas are traced to their cited public sources (FAO 56, USDA NRCS TR-55, FHWA HEC-22, US EPA, Nowak 1996, Hirabayashi 2013, IUPAC Gold Book). No AI-generated content is presented as an authoritative source. Each equation label tells the user whether a number comes from a published equation, a source-calibrated estimate, or a planning assumption. The disclosure also appears inside the game UI as a one-line footer at the foot of the evidence panel, and a Sound button in the header mutes the short interface sounds.

## Verified Test Counts

- Unit and integration tests: `node --test tests/leaf_city.test.mjs` (144/144 passing)
- Browser smoke test: `node tests/browser_smoke.mjs` (192/192 checks passing)
- Total source size of the six core shipped app files (`index.html`, `styles.css`, `src/canopy_engine.js`, `src/app.js`, `sw.js`, `tests/leaf_city.test.mjs`): 498,845 bytes (1,155 bytes headroom under the 500,000-byte budget). This count covers only the six core shipped app files; the browser verification script (`tests/browser_smoke.mjs`), documentation, `LICENSE`, and `.gitignore` are excluded as dev-only tools or non-shipped metadata.
- Zero external dependencies, zero network requests, zero em or en dashes in runtime sources
- Works fully offline after first load via service worker cache `leaf-city-shell-v15`
