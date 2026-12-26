# Leaf City

- Live Demo: https://aariv.xyz/leaf-city/
- Public Repo: https://github.com/draarivpatel-ui/leaf-city
- Demo Video: https://youtu.be/NQ91MQQSjsk

## Problem

Urban planners, teachers, and community groups need to compare what happens when a paved or turf space is planted instead. Existing tools are either too complex for a quick screening or hide the assumptions behind the numbers. Leaf City is an offline planning tool that shows what changes when a paved or turf space is planted instead. Every number is labeled as a published equation, a source-calibrated estimate, or a planning assumption, so users can see exactly how much confidence to place in each result.

## 3-Click Demo Walkthrough

1. Click **Show me** in the header. A six-step guided tour opens on the fictional schoolyard plan.
2. Click **Next** to reach step 2, then click **Apply plan** to add 17 proposed plantings (trees, shrub masses, and pollinator beds) to the baseline site.
3. The guide lands on **Step 3 of 6** (Compare), where the impact cards update to show baseline vs proposed values for canopy cover, surface cooling, combined runoff, biodiversity, peak flow, and irrigation deficit. The comparison chart draws paired bars for every measure.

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

This project was built with AI assistance. The domain logic, scientific models, validation rules, and test suite were designed and reviewed by a human developer. An AI coding agent was used to help write boilerplate, draft documentation, and run verification loops. All scientific formulas are traced to their cited public sources (FAO 56, USDA NRCS TR-55, FHWA HEC-22, US EPA, Nowak 1996, Hirabayashi 2013, IUPAC Gold Book). No AI-generated content is presented as an authoritative source; every equation label tells the user whether a number comes from a published equation, a source-calibrated estimate, or a planning assumption.

## Verified Test Counts

- Unit and integration tests: `node --test tests/leaf_city.test.mjs` (130/130 passing)
- Browser smoke test: `node tests/browser_smoke.mjs` (102 checks, all passing)
- Total source size of the 6 counted runtime files: 490,977 bytes (9,023 bytes headroom under 500,000)
- Zero external dependencies, zero network requests, zero em or en dashes in runtime sources
- Works fully offline after first load via service worker cache
