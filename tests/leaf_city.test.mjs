import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const E = require('../src/canopy_engine.js');
const TOLERANCE = 1e-9;
function close(actual, expected, tolerance = TOLERANCE, label = '') {
	assert.ok(Number.isFinite(actual), 'expected finite number, got ' + actual);
	assert.ok(Math.abs(actual - expected) <= tolerance, (label ? label + ': ' : '') + 'expected ' + expected + ' got ' + actual);
}
function assertInputError(run, field) {
	let thrown = null;
	try {
		run();
	} catch (error) {
		thrown = error;
	}
	assert.ok(thrown, 'expected INPUT_ERROR');
	assert.equal(thrown.name, 'INPUT_ERROR');
	assert.equal(thrown.code, 'INPUT_ERROR');
	assert.equal(typeof thrown.field, 'string');
	assert.equal(typeof thrown.details, 'object');
	assert.equal(typeof thrown.message, 'string');
	assert.ok(thrown.message.length > 0);
	if (field !== undefined) assert.equal(thrown.field, field);
	return thrown;
}
function siteProject(widthM = 10, heightM = 10) {
	const project = E.createInitialState();
	project.site.boundary = { type: 'rect', x: 0, y: 0, w: widthM * 1000, h: heightM * 1000 };
	return project;
}
const rect = (x, y, w, h) => ({ type: 'rect', x: x * 1000, y: y * 1000, w: w * 1000, h: h * 1000 });
const circle = (cx, cy, r) => ({ type: 'circle', cx: cx * 1000, cy: cy * 1000, r: r * 1000 });
function surface(id, surfaceType, shape, phase = 'baseline') {
	return { id, phase, surfaceType, shape };
}
function tree(id, speciesId, shape, phase = 'proposed', groundAction = 'none', pitRadiusMm = 1000) {
	return { id, phase, kind: 'tree', shape, speciesMix: [{ speciesId, share: 1 }], groundAction, pitRadiusMm };
}
function bed(id, speciesMix, shape, phase = 'proposed', groundAction = 'plant-pervious') {
	return { id, phase, kind: 'herb-bed', shape, speciesMix, groundAction, pitRadiusMm: null };
}
function shrubMass(id, speciesMix, shape, phase = 'proposed', groundAction = 'plant-pervious') {
	return { id, phase, kind: 'shrub-mass', shape, speciesMix, groundAction, pitRadiusMm: null };
}
const row = (speciesId, share) => ({ speciesId, share });
function customSpecies(overrides = {}) {
	return Object.assign({
		id: 'custom-example',
		commonName: 'Example species',
		scientificName: '',
		layer: 'small-tree',
		habit: 'deciduous',
		matureCrownDiameterM: 8,
		crownHeightM: 4,
		defaultLAI: 3,
		shadeInterception: 0.7,
		kcMid: 0.6,
		bloomMonths: [4, 5],
		pollinatorValue: 0.5,
		nativeTags: ['custom-native'],
		installationCostPerUnit: 0,
		maturityYears: null,
		maintenanceHoursPerUnitYear: null,
		firstYearLossFraction: null,
		annualLossFraction: null,
	}, overrides);
}
function compute(project) {
	return E.computeAll(project);
}
function warningsOf(result, code) {
	return result.warnings.filter((item) => item.code === code);
}
function parseCsv(text) {
	const rows = [];
	let current = [];
	let fieldText = '';
	let quoted = false;
	for (let i = 0; i < text.length; i += 1) {
		const character = text[i];
		if (quoted) {
			if (character === '"' && text[i + 1] === '"') {
				fieldText += '"';
				i += 1;
			} else if (character === '"') {
				quoted = false;
			} else {
				fieldText += character;
			}
			continue;
		}
		if (character === '"') {
			quoted = true;
		} else if (character === ',') {
			current.push(fieldText);
			fieldText = '';
		} else if (character === '\n') {
			current.push(fieldText);
			rows.push(current);
			current = [];
			fieldText = '';
		} else {
			fieldText += character;
		}
	}
	assert.equal(quoted, false, 'unterminated CSV quote');
	assert.equal(fieldText, '', 'CSV must end with a newline');
	return rows;
}
function fieldwise(a, b) {
	const left = a.split('|');
	const right = b.split('|');
	for (let i = 0; i < left.length; i += 1) {
		if (left[i] < right[i]) return -1;
		if (left[i] > right[i]) return 1;
	}
	return 0;
}
function reverseKeys(value) {
	if (Array.isArray(value)) return value.map(reverseKeys);
	if (value === null || typeof value !== 'object') return value;
	const out = {};
	const keys = Object.keys(value).reverse();
	for (const key of keys) out[key] = reverseKeys(value[key]);
	return out;
}
function sortedJson(value) {
	return JSON.stringify(value, (key, held) => {
		if (held === null || typeof held !== 'object' || Array.isArray(held)) return held;
		if (Object.getPrototypeOf(held) !== Object.prototype) return held;
		const out = {};
		for (const name of Object.keys(held).sort()) out[name] = held[name];
		return out;
	});
}
function serializedSections(result) {
	return sortedJson({
		baseline: result.baseline,
		proposed: result.proposed,
		delta: result.delta,
		budget: result.budget,
		warnings: result.warnings,
		meta: result.meta,
	});
}
function onPolygonBoundary(points, cx, cy) {
	for (let k = 0; k < points.length; k += 1) {
		const p = points[k];
		const q = points[(k + 1) % points.length];
		const cross = (q.x - p.x) * (cy - p.y) - (q.y - p.y) * (cx - p.x);
		if (cross !== 0) continue;
		if (Math.min(p.x, q.x) <= cx && cx <= Math.max(p.x, q.x) && Math.min(p.y, q.y) <= cy && cy <= Math.max(p.y, q.y)) return true;
	}
	return false;
}
function insideByRayCasting(points, cx, cy) {
	let inside = false;
	for (let k = 0; k < points.length; k += 1) {
		const p = points[k];
		const q = points[(k + 1) % points.length];
		if ((p.y > cy) === (q.y > cy)) continue;
		const dy = q.y - p.y;
		const left = (cx - p.x) * dy;
		const right = (q.x - p.x) * (cy - p.y);
		if ((dy > 0 && left < right) || (dy < 0 && left > right)) inside = !inside;
	}
	return inside;
}
function referencePolygonCells(points, nx, ny) {
	const out = [];
	for (let j = 0; j < ny; j += 1) {
		for (let i = 0; i < nx; i += 1) {
			const cx = 250 * i + 125;
			const cy = 250 * j + 125;
			if (onPolygonBoundary(points, cx, cy) || insideByRayCasting(points, cx, cy)) out.push(j * nx + i);
		}
	}
	return out;
}
function demoResult() {
	return compute(E.createDemoProject());
}
test('1. saturated vapor pressure at 20 C is 2.338281270927 kPa', () => {
	close(E.saturatedVaporPressureKpa(20), 2.338281270927);
});
test('2. Hot humid reference evapotranspiration is 7.718852252299 mm/day', () => {
	const climate = Object.assign({}, E.CLIMATE_PRESETS['hot-humid']);
	close(E.computeReferenceEvapotranspiration(climate).et0MmDay, 7.718852252299);
});
test('3. Hot humid climate saturation vapor pressure is 3.981595701035 kPa', () => {
	close(E.computeReferenceEvapotranspiration(E.CLIMATE_PRESETS['hot-humid']).esKpa, 3.981595701035);
});
test('4. Hot humid climate actual vapor pressure is 2.054541293415 kPa', () => {
	close(E.computeReferenceEvapotranspiration(E.CLIMATE_PRESETS['hot-humid']).eaKpa, 2.054541293415);
});
test('5. Hot humid climate vapor pressure deficit is 1.927054407620 kPa', () => {
	close(E.computeReferenceEvapotranspiration(E.CLIMATE_PRESETS['hot-humid']).vaporPressureDeficitKpa, 1.927054407620);
});
test('6. Hot humid climate gamma is 0.067246672677 kPa per C', () => {
	const reference = E.computeReferenceEvapotranspiration(E.CLIMATE_PRESETS['hot-humid']);
	close(reference.gammaKpaC, 0.067246672677);
	close(reference.pressureKpa, 101.122816056153);
	close(reference.deltaKpaC, 0.220080342470);
	close(reference.tmeanC, 28);
});
test('7. Max temp at or below min throws INPUT_ERROR, state unchanged', () => {
	const project = siteProject();
	project.climate.preset = 'custom';
	project.climate.tmaxC = 22;
	project.climate.tminC = 22;
	const before = E.stableStringify(project);
	assertInputError(() => E.validateProject(project), 'climate.tmaxC');
	assert.equal(E.stableStringify(project), before);
	project.climate.tmaxC = 20;
	const colder = E.stableStringify(project);
	assertInputError(() => E.validateProject(project), 'climate.tmaxC');
	assert.equal(E.stableStringify(project), colder);
});
test('8a. Negative storm rainfall, intensity, seasonal rainfall rejected', () => {
	const rainfall = siteProject();
	rainfall.storm.preset = 'custom';
	rainfall.storm.rainfallMm = -1;
	assertInputError(() => E.validateProject(rainfall), 'storm.rainfallMm');
	const intensity = siteProject();
	intensity.storm.preset = 'custom';
	intensity.storm.intensityMmPerHour = -1;
	assertInputError(() => E.validateProject(intensity), 'storm.intensityMmPerHour');
	const seasonal = siteProject();
	seasonal.settings.seasonalRainfallMm = -1;
	assertInputError(() => E.validateProject(seasonal), 'settings.seasonalRainfallMm');
});
test('8b. Negative wind and out-of-range net radiation are rejected', () => {
	const wind = siteProject();
	wind.climate.preset = 'custom';
	wind.climate.windMps = -0.1;
	assertInputError(() => E.validateProject(wind), 'climate.windMps');
	for (const value of [-5.1, 40.1]) {
		const radiation = siteProject();
		radiation.climate.preset = 'custom';
		radiation.climate.netRadiationMJm2day = value;
		assertInputError(() => E.validateProject(radiation), 'climate.netRadiationMJm2day');
	}
	const allowed = siteProject();
	allowed.climate.preset = 'custom';
	allowed.climate.netRadiationMJm2day = -5;
	E.validateProject(allowed);
});
test('8c. Humidity above 100 or max below minimum rejected', () => {
	const humidity = siteProject();
	humidity.climate.preset = 'custom';
	humidity.climate.rhmaxPct = 100.1;
	assertInputError(() => E.validateProject(humidity), 'climate.rhmaxPct');
	const crossed = siteProject();
	crossed.climate.preset = 'custom';
	crossed.climate.rhmaxPct = 30;
	crossed.climate.rhminPct = 35;
	assertInputError(() => E.validateProject(crossed), 'climate.rhmaxPct');
});
test('8d. Zero storm duration is rejected', () => {
	const project = siteProject();
	project.storm.preset = 'custom';
	project.storm.durationHours = 0;
	assertInputError(() => E.validateProject(project), 'storm.durationHours');
});
test('8e. Negative water cost, labor rate, and installation cost are rejected', () => {
	const water = siteProject();
	water.settings.waterCostPerM3 = -0.01;
	assertInputError(() => E.validateProject(water), 'settings.waterCostPerM3');
	const labor = siteProject();
	labor.settings.laborRatePerHour = -0.01;
	assertInputError(() => E.validateProject(labor), 'settings.laborRatePerHour');
	const cost = siteProject();
	cost.customSpecies.push(customSpecies({ installationCostPerUnit: -0.01 }));
	assertInputError(() => E.validateProject(cost), 'customSpecies[0].installationCostPerUnit');
});
test('8f. Em and en dashes rejected in project and species names', () => {
	const emDash = siteProject();
	emDash.projectName = 'Court \u2014 plan';
	assertInputError(() => E.validateProject(emDash), 'projectName');
	const enDash = siteProject();
	enDash.projectName = 'Court \u2013 plan';
	assertInputError(() => E.validateProject(enDash), 'projectName');
	const species = siteProject();
	species.customSpecies.push(customSpecies({ commonName: 'Meadow \u2013 mix' }));
	assertInputError(() => E.validateProject(species), 'customSpecies[0].commonName');
});
test('8g. Species-only native tags may not be used as the site region', () => {
	for (const tag of ['custom-nonnative', 'na-widespread']) {
		const project = siteProject();
		project.site.regionTag = tag;
		assertInputError(() => E.validateProject(project), 'site.regionTag');
	}
});
test('8h. A species may not carry both custom native tags', () => {
	const project = siteProject();
	project.customSpecies.push(customSpecies({ nativeTags: ['custom-native', 'custom-nonnative'] }));
	assertInputError(() => E.validateProject(project), 'customSpecies[0].nativeTags');
});
test('8i. Out-of-range reference offsets and calibration distances rejected', () => {
	const offset = siteProject();
	offset.referenceImage.offsetXM = 1001;
	assertInputError(() => E.validateProject(offset), 'referenceImage.offsetXM');
	const calibration = siteProject();
	Object.assign(calibration.referenceImage, {
		imageMimeType: 'image/png',
		imageByteSize: 1000,
		imageWidthPx: 800,
		imageHeightPx: 600,
		scaleLine: { x1Px: 10, y1Px: 10, x2Px: 110, y2Px: 10, knownDistanceM: 0.0001 },
		metersPerPixel: 0.000001,
	});
	assertInputError(() => E.validateProject(calibration), 'referenceImage.scaleLine.knownDistanceM');
});
test('unit contract uses exact conversion constants', () => {
	assert.equal(E.UNITS.mmPerFoot, 304.8);
	assert.equal(E.UNITS.feetToMm(1), 305);
	close(E.UNITS.inchesToMm(1), 25.4, 0);
	close(E.UNITS.mphToMps(1), 0.44704, 0);
	close(E.UNITS.gallonsToLiters(1), 3.785411784, 0);
	close(E.UNITS.cubicFeetToM3(1), 0.028316846592, 0);
	close(E.UNITS.squareFeetToM2(1), 0.09290304, 0);
	close(E.UNITS.mmToFeet(304.8), 1, 1e-12);
	close(E.UNITS.celsiusToFahrenheit(100), 212, 1e-12);
	close(E.UNITS.fahrenheitToCelsius(32), 0, 0);
	assert.equal(E.UNITS.feetToMm(10.0005 / 0.3048), 10001);
});
test('rounding is half away from zero for display increments', () => {
	assert.equal(E.formatNumber(1.25, 0.1), '1.3');
	assert.equal(E.formatNumber(-1.25, 0.1), '-1.3');
	assert.equal(E.formatNumber(2.5, 1), '3');
	assert.equal(E.formatNumber(-2.5, 1), '-3');
	assert.equal(E.formatNumber(-0.04, 0.1), '0');
	assert.equal(E.formatNumber(12.5, 1), '13');
	assert.equal(E.formatNumber(null, 0.1), 'not applicable');
});
test('export numbers use 12 fixed decimals, trailing zeros trimmed', () => {
	assert.equal(E.formatExportNumber(1.5), '1.5');
	assert.equal(E.formatExportNumber(0), '0');
	assert.equal(E.formatExportNumber(-0), '0');
	assert.equal(E.formatExportNumber(1 / 3), '0.333333333333');
	assert.equal(E.formatExportNumber(-12.375), '-12.375');
	assert.equal(E.formatExportNumber(null), '');
});
test('stableStringify sorts keys, keeps array order, rejects unsupported input', () => {
	const value = { b: [1, { d: 2, c: 3 }], a: 'x' };
	assert.equal(E.stableStringify(value), '{\n  "a": "x",\n  "b": [\n    1,\n    {\n      "c": 3,\n      "d": 2\n    }\n  ]\n}');
	assert.throws(() => E.stableStringify({ a: undefined }), TypeError);
	assert.throws(() => E.stableStringify({ a: NaN }), TypeError);
	assert.throws(() => E.stableStringify({ a: Infinity }), TypeError);
	assert.throws(() => E.stableStringify({ a: () => 1 }), TypeError);
	assert.throws(() => E.stableStringify({ a: 1n }), TypeError);
	assert.throws(() => E.stableStringify(new Date(0)), TypeError);
	const cyclic = {};
	cyclic.self = cyclic;
	assert.throws(() => E.stableStringify(cyclic), TypeError);
	assert.equal(JSON.stringify(JSON.parse(E.stableStringify(value)), null, 2), E.stableStringify(value));
});
test('generated ids follow prefix, suffix, padding, collision rules', () => {
	assert.equal(E.nextId([], [], 'surface-'), 'surface-0001');
	assert.equal(E.nextId(['surface-0041'], ['surface-0041'], 'surface-'), 'surface-0042');
	assert.equal(E.nextId(['surface-9999'], ['surface-9999'], 'surface-'), 'surface-10000');
	assert.equal(E.nextId(['plant-0002'], ['plant-0002', 'plant-0003'], 'plant-'), 'plant-0004');
	assert.equal(E.nextId(['surface-7'], ['surface-8'], 'surface-'), 'surface-0008');
	const longSuffix = 'surface-' + '9'.repeat(40);
	assert.equal(E.nextId([longSuffix], [longSuffix], 'surface-'), 'surface-1' + '0'.repeat(40));
	assert.equal(E.nextId(['custom-example', 'custom-species-0005'], ['custom-species-0005'], 'custom-species-'), 'custom-species-0006');
});
test('unknown keys reported when containing object validated, smallest first', () => {
	const top = siteProject();
	top.zeta = 1;
	top.alpha = 2;
	assertInputError(() => E.validateProject(top), 'alpha');
	const nested = siteProject();
	nested.surfaces.push(surface('surface-0001', 'asphalt', rect(1, 1, 2, 2)));
	nested.surfaces[0].zulu = true;
	nested.surfaces[0].alpha = true;
	assertInputError(() => E.validateProject(nested), 'surfaces[0].alpha');
	const shape = siteProject();
	shape.surfaces.push(surface('surface-0001', 'asphalt', rect(1, 1, 2, 2)));
	shape.surfaces[0].shape.r = 5;
	assertInputError(() => E.validateProject(shape), 'surfaces[0].shape.r');
});
test('unknown top-level keys reported only after known sections validate', () => {
	const project = siteProject();
	project.surfaces.push(surface('surface-0001', 'asphalt', rect(1, 1, 2, 2)));
	project.surfaces[0].surfaceType = 'gravel';
	project.surprise = true;
	assertInputError(() => E.validateProject(project), 'surfaces[0].surfaceType');
	delete project.surfaces[0].surfaceType;
	assertInputError(() => E.validateProject(project), 'surfaces[0].surfaceType');
	project.surfaces = [];
	assertInputError(() => E.validateProject(project), 'surprise');
});
test('missing keys, wrong types, bad versions throw structured errors', () => {
	const missing = siteProject();
	delete missing.climate.season;
	assertInputError(() => E.validateProject(missing), 'climate.season');
	const typed = siteProject();
	typed.settings.includeExistingInBudget = 'no';
	assertInputError(() => E.validateProject(typed), 'settings.includeExistingInBudget');
	const notNumber = siteProject();
	notNumber.surfaces.push(surface('surface-0001', 'asphalt', rect(1, 1, 2, 2)));
	notNumber.surfaces[0].shape.x = NaN;
	assertInputError(() => E.validateProject(notNumber), 'surfaces[0].shape.x');
	const versioned = siteProject();
	versioned.version = 2;
	assertInputError(() => E.validateProject(versioned), 'version');
	const boundary = E.createInitialState();
	assertInputError(() => E.validateProject(boundary), 'site.boundary');
	const oversized = siteProject();
	oversized.surfaces.push(surface('surface-0001', 'asphalt', rect(1000001, 1, 2, 2)));
	assertInputError(() => E.validateProject(oversized), 'surfaces[0].shape.x');
});
test('named preset altered value rejected, null boundary incomplete editor state', () => {
	const climate = siteProject();
	climate.climate.tmaxC = 35;
	assertInputError(() => E.validateProject(climate), 'climate.preset');
	climate.climate.preset = 'custom';
	E.validateProject(climate);
	const storm = siteProject();
	storm.storm.rainfallMm = 70;
	assertInputError(() => E.validateProject(storm), 'storm.preset');
});
test('9. A 10 m by 10 m site holds 1600 cells and 100 square meters', () => {
	const project = E.validateProject(siteProject());
	const raster = E.rasterizeProject(project, 5);
	assert.equal(raster.latticeCellCount, 1600);
	assert.equal(raster.boundaryCellCount, 1600);
	assert.equal(raster.boundaryCellIndices.length, 1600);
	assert.equal(raster.boundaryCellIndices[1599], 1599);
	const geometry = E.computeGeometry(project, raster);
	close(geometry.baseline.rasterSiteAreaM2, 100);
	close(geometry.baseline.idealBoundaryAreaM2, 100);
	close(geometry.proposed.boundaryCellCount, 1600);
});
test('10. 2m x 3m rect at (1m, 1m) rasterizes to 96 cells, 6 square meters', () => {
	const project = siteProject();
	project.plantings.push(bed('bed-1', [row('wild-bergamot', 1)], rect(1, 1, 2, 3)));
	const canonical = E.validateProject(project);
	const raster = E.rasterizeProject(canonical, 5);
	assert.equal(raster.proposed.plantingVegetationCounts['bed-1'], 96);
	assert.equal(raster.proposed.plantingConversionCounts['bed-1'], 96);
	close(raster.proposed.plantingVegetationCounts['bed-1'] * E.CELL_AREA_M2, 6);
	assert.equal(raster.proposed.coverCounts['meadow'], 96);
});
test('11. Circle at (5m, 5m) r 2m rasterizes to 208 cells, 13 square meters', () => {
	const project = siteProject();
	project.plantings.push(tree('tree-1', 'redbud', circle(5, 5, 2), 'baseline'));
	const canonical = E.validateProject(project);
	const raster = E.rasterizeProject(canonical, 5);
	assert.equal(raster.baseline.plantingVegetationCounts['tree-1'], 208);
	close(E.computeCanopy(canonical, raster).baseline.canopyAreaM2, 13);
});
test('12. Right triangle boundary: 820 cells, matches per-cell reference', () => {
	const project = siteProject();
	project.site.boundary = {
		type: 'polygon',
		points: [{ x: 0, y: 0 }, { x: 10000, y: 0 }, { x: 0, y: 10000 }],
	};
	const canonical = E.validateProject(project);
	const raster = E.rasterizeProject(canonical, 5);
	assert.equal(raster.boundaryCellCount, 820);
	close(raster.boundaryCellCount * E.CELL_AREA_M2, 51.25);
	const reference = referencePolygonCells(canonical.site.boundary.points, raster.nx, raster.ny);
	assert.equal(reference.length, 820);
	assert.deepEqual(Array.from(raster.boundaryCellIndices), reference);
	const result = compute(canonical);
	assert.equal(warningsOf(result, 'raster-area-mismatch').length, 0);
});
test('13. Rectangle on cell centers includes each edge center once for 20 cells', () => {
	const project = siteProject();
	const shape = { type: 'rect', x: 125, y: 0, w: 1000, h: 1000 };
	project.surfaces.push(surface('surface-0001', 'asphalt', shape));
	const canonical = E.validateProject(project);
	const raster = E.rasterizeProject(canonical, 5);
	assert.equal(raster.baseline.surfaceEntries[0].cells.length, 20);
	assert.equal(raster.baseline.coverCounts.asphalt, 20);
	const columns = new Set();
	for (const index of raster.baseline.surfaceEntries[0].cells) columns.add(index % raster.nx);
	assert.deepEqual(Array.from(columns).sort((a, b) => a - b), [0, 1, 2, 3, 4]);
});
test('14. Two identical rectangles union to 96 cells rather than 192', () => {
	const project = siteProject();
	project.plantings.push(bed('bed-1', [row('wild-bergamot', 1)], rect(1, 1, 2, 3)));
	project.plantings.push(bed('bed-2', [row('goldenrod', 1)], rect(1, 1, 2, 3)));
	const result = compute(project);
	close(result.proposed.canopy.lowVegetationAreaM2, 6);
	assert.equal(result.proposed.cells.lowVegetationUnionCellCount, 96);
	close(result.proposed.geometry.imperviousAreaM2, 0);
});
test('15. Later baseline surface overrides earlier overlapping baseline', () => {
	const project = siteProject();
	project.surfaces.push(surface('surface-0001', 'asphalt', rect(1, 1, 4, 4)));
	project.surfaces.push(surface('surface-0002', 'concrete', rect(3, 3, 4, 4)));
	const result = compute(project);
	const cover = result.baseline.cells.coverCounts;
	assert.equal(cover.concrete, 16 * 16);
	assert.equal(cover.asphalt, 12 * 16);
	assert.equal(cover['turf-fair'], 1600 - 16 * 16 - 12 * 16);
});
test('16. Tree canopy does not repaint the ground cover beneath it', () => {
	const bare = siteProject();
	bare.surfaces.push(surface('surface-0001', 'asphalt', rect(1, 1, 8, 8)));
	const planted = JSON.parse(JSON.stringify(bare));
	planted.plantings.push(tree('tree-1', 'redbud', circle(5, 5, 2), 'baseline'));
	const bareResult = compute(bare);
	const plantedResult = compute(planted);
	close(plantedResult.baseline.geometry.imperviousAreaM2, bareResult.baseline.geometry.imperviousAreaM2);
	assert.equal(plantedResult.baseline.cells.coverCounts.asphalt, bareResult.baseline.cells.coverCounts.asphalt);
	assert.equal(plantedResult.baseline.cells.plantingConversionCounts['tree-1'], undefined);
});
test('17. Depaved bed converts whole footprint, tree converts only its pit', () => {
	const project = siteProject(12, 12);
	project.surfaces.push(surface('surface-0001', 'asphalt', rect(0, 0, 12, 12)));
	project.plantings.push(bed('bed-1', [row('wild-bergamot', 1)], rect(1, 1, 4, 4), 'proposed', 'depave-plant'));
	project.plantings.push(tree('tree-1', 'redbud', circle(8, 8, 4), 'proposed', 'depave-plant'));
	const result = compute(project);
	const cells = result.proposed.cells;
	assert.equal(cells.plantingConversionCounts['bed-1'], 256);
	assert.equal(cells.coverCounts['meadow'], 256);
	const pitCells = cells.plantingConversionCounts['tree-1'];
	assert.ok(pitCells > 0 && pitCells < 64, 'the pit should be a small circle of cells, got ' + pitCells);
	assert.equal(cells.coverCounts['open-space-good'], pitCells);
	assert.ok(cells.plantingVegetationCounts['tree-1'] > pitCells * 3);
	const withoutTree = JSON.parse(JSON.stringify(project));
	withoutTree.plantings.pop();
	close(result.proposed.geometry.imperviousAreaM2, 144 - 16 - pitCells * 0.0625);
	close(compute(withoutTree).proposed.geometry.imperviousAreaM2, 144 - 16);
});
test('18. Native bed on asphalt, no depaving: error, state unchanged', () => {
	const project = siteProject();
	project.surfaces.push(surface('surface-0001', 'asphalt', rect(1, 1, 4, 4)));
	project.plantings.push(bed('bed-1', [row('wild-bergamot', 1)], rect(2, 2, 2, 2), 'proposed', 'plant-pervious'));
	const before = E.stableStringify(project);
	assertInputError(() => E.validateProject(project), 'plantings[0].groundAction');
	assert.equal(E.stableStringify(project), before);
	project.plantings[0].groundAction = 'depave-plant';
	E.validateProject(project);
});
test('19. Self-intersecting polygon, over-vertex-cap rejected pre-rasterization', () => {
	const bowtie = siteProject();
	bowtie.surfaces.push(surface('surface-0001', 'asphalt', {
		type: 'polygon',
		points: [{ x: 1000, y: 1000 }, { x: 3000, y: 3000 }, { x: 3000, y: 1000 }, { x: 1000, y: 3000 }],
	}));
	assertInputError(() => E.validateProject(bowtie), 'surfaces[0].shape');
	const repeated = siteProject();
	repeated.site.boundary = {
		type: 'polygon',
		points: [{ x: 0, y: 0 }, { x: 10000, y: 0 }, { x: 10000, y: 10000 }, { x: 0, y: 0 }],
	};
	assertInputError(() => E.validateProject(repeated), 'site.boundary');
	const backtrack = siteProject();
	backtrack.site.boundary = {
		type: 'polygon',
		points: [{ x: 0, y: 0 }, { x: 10000, y: 0 }, { x: 5000, y: 0 }, { x: 10000, y: 10000 }, { x: 0, y: 10000 }],
	};
	assertInputError(() => E.validateProject(backtrack), 'site.boundary');
	const crowded = siteProject(200, 200);
	const straightRun = [];
	for (let i = 0; i <= 239; i += 1) straightRun.push({ x: 1000 + i * 100, y: 1000 });
	const polygon = straightRun.concat([{ x: 25000, y: 9000 }, { x: 1000, y: 9000 }]);
	for (let i = 0; i < 17; i += 1) {
		crowded.surfaces.push(surface('surface-' + (i + 1), 'asphalt', { type: 'polygon', points: polygon.map((point) => ({ x: point.x, y: point.y + i * 1000 })) }));
	}
	const error = assertInputError(() => E.validateProject(crowded), 'site.boundary');
	assert.match(error.message, /4096/);
	crowded.surfaces.pop();
	E.validateProject(crowded);
});
test('20. Shape partly outside boundary clipped with exactly one warning', () => {
	const project = siteProject();
	project.surfaces.push(surface('surface-0001', 'asphalt', rect(8, 8, 4, 4)));
	const result = compute(project);
	const clipped = warningsOf(result, 'shape-clipped');
	assert.equal(clipped.length, 1);
	assert.equal(clipped[0].objectId, 'surface-0001');
	assert.equal(result.proposed.cells.surfaceEntries[0].cells.length, 64);
	const inside = siteProject();
	inside.surfaces.push(surface('surface-0001', 'asphalt', rect(2, 2, 4, 4)));
	assert.equal(warningsOf(compute(inside), 'shape-clipped').length, 0);
});
test('21. Decimal meter input rounded once to whole mm, half away from zero', () => {
	const project = siteProject();
	project.site.boundary = { type: 'rect', x: 0.5, y: 0, w: 10000, h: 10000 };
	project.surfaces.push(surface('surface-0001', 'asphalt', { type: 'rect', x: 2000.5, y: 3999.5, w: 2000, h: 2000 }));
	project.plantings.push(tree('tree-1', 'redbud', { type: 'circle', cx: -0.5, cy: 5000.5, r: 2000 }, 'baseline'));
	const canonical = E.validateProject(project);
	assert.equal(canonical.site.boundary.x, 0);
	assert.equal(canonical.surfaces[0].shape.x, 2000);
	assert.equal(canonical.surfaces[0].shape.y, 4000);
	assert.equal(canonical.plantings[0].shape.cx, -2);
	assert.equal(canonical.plantings[0].shape.cy, 5001);
	const twice = E.validateProject(canonical);
	assert.deepEqual(twice, canonical);
	assert.equal(E.stableStringify(twice), E.stableStringify(canonical));
});
test('22. Raster output is independent of input object key order', () => {
	const demo = E.createDemoProject();
	const reversed = reverseKeys(demo);
	assert.notEqual(JSON.stringify(demo), JSON.stringify(reversed));
	assert.equal(E.stableStringify(E.validateProject(reversed)), E.stableStringify(E.validateProject(demo)));
	assert.equal(serializedSections(compute(reversed)), serializedSections(compute(demo)));
});
test('boundary coordinates normalized to southwest origin, shapes shift too', () => {
	const project = siteProject();
	project.site.boundary = { type: 'rect', x: 5000, y: 3000, w: 10000, h: 10000 };
	project.surfaces.push(surface('surface-0001', 'asphalt', rect(6, 4, 2, 2)));
	project.referenceImage.offsetXM = 5;
	project.referenceImage.offsetYM = 3;
	const canonical = E.validateProject(project);
	assert.equal(canonical.site.boundary.x, 0);
	assert.equal(canonical.site.boundary.y, 0);
	assert.equal(canonical.surfaces[0].shape.x, 1000);
	assert.equal(canonical.surfaces[0].shape.y, 1000);
	close(canonical.referenceImage.offsetXM, 0);
	close(canonical.referenceImage.offsetYM, 0);
});
test('tree trunk outside boundary or on pavement without depaving rejected', () => {
	const outside = siteProject();
	outside.plantings.push(tree('tree-1', 'redbud', circle(12, 5, 2)));
	assert.ok(assertInputError(() => E.validateProject(outside)).field.startsWith('plantings[0].'));
	const pavement = siteProject();
	pavement.surfaces.push(surface('surface-0001', 'asphalt', rect(0, 0, 10, 10)));
	pavement.plantings.push(tree('tree-1', 'redbud', circle(5, 5, 2)));
	assertInputError(() => E.validateProject(pavement), 'plantings[0].groundAction');
	pavement.plantings[0].groundAction = 'depave-plant';
	E.validateProject(pavement);
	const existing = siteProject();
	existing.surfaces.push(surface('surface-0001', 'asphalt', rect(0, 0, 10, 10)));
	existing.plantings.push(tree('tree-1', 'redbud', circle(5, 5, 2), 'baseline'));
	E.validateProject(existing);
});
test('ground actions follow kind and phase rules', () => {
	const baselineBed = siteProject();
	baselineBed.plantings.push(bed('bed-1', [row('wild-bergamot', 1)], rect(1, 1, 2, 2), 'baseline', 'plant-pervious'));
	assertInputError(() => E.validateProject(baselineBed), 'plantings[0].groundAction');
	const perviousTree = siteProject();
	perviousTree.plantings.push(tree('tree-1', 'redbud', circle(5, 5, 2), 'proposed', 'plant-pervious'));
	assertInputError(() => E.validateProject(perviousTree), 'plantings[0].groundAction');
	const noneBed = siteProject();
	noneBed.plantings.push(bed('bed-1', [row('wild-bergamot', 1)], rect(1, 1, 2, 2), 'proposed', 'none'));
	assertInputError(() => E.validateProject(noneBed), 'plantings[0].groundAction');
	const missingPit = siteProject();
	const noPit = tree('tree-1', 'redbud', circle(5, 5, 2));
	noPit.pitRadiusMm = null;
	missingPit.plantings.push(noPit);
	assertInputError(() => E.validateProject(missingPit), 'plantings[0].pitRadiusMm');
	const bigPit = siteProject();
	bigPit.plantings.push(tree('tree-1', 'redbud', circle(5, 5, 2), 'proposed', 'none', 2501));
	assertInputError(() => E.validateProject(bigPit), 'plantings[0].pitRadiusMm');
	const bedPit = siteProject();
	const withPit = bed('bed-1', [row('wild-bergamot', 1)], rect(1, 1, 2, 2));
	withPit.pitRadiusMm = 1000;
	bedPit.plantings.push(withPit);
	assertInputError(() => E.validateProject(bedPit), 'plantings[0].pitRadiusMm');
});
test('a proposed surface may not remove existing vegetation', () => {
	const overBed = siteProject();
	overBed.plantings.push(bed('bed-1', [row('wild-bergamot', 1)], rect(4, 4, 2, 2), 'baseline', 'none'));
	overBed.surfaces.push(surface('surface-0001', 'asphalt', rect(1, 1, 2, 2)));
	overBed.surfaces.push(surface('surface-0002', 'concrete', rect(5, 5, 2, 2), 'proposed'));
	assertInputError(() => E.validateProject(overBed), 'surfaces[1].shape');
	const overTrunk = siteProject();
	overTrunk.plantings.push(tree('tree-1', 'redbud', circle(5, 5, 3), 'baseline'));
	overTrunk.surfaces.push(surface('surface-0001', 'asphalt', rect(5, 5, 1, 1), 'proposed'));
	assertInputError(() => E.validateProject(overTrunk), 'surfaces[0].shape');
	const crownOnly = siteProject();
	crownOnly.plantings.push(tree('tree-1', 'redbud', circle(5, 5, 3), 'baseline'));
	crownOnly.surfaces.push(surface('surface-0001', 'asphalt', rect(1, 1, 2, 2), 'proposed'));
	E.validateProject(crownOnly);
});
test('species references, duplicate rows, share sums, layer rules enforced', () => {
	const unknown = siteProject();
	unknown.plantings.push(bed('bed-1', [row('missing-species', 1)], rect(1, 1, 2, 2)));
	assertInputError(() => E.validateProject(unknown), 'plantings[0].speciesMix[0].speciesId');
	const duplicate = siteProject();
	duplicate.plantings.push(bed('bed-1', [row('goldenrod', 0.5), row('goldenrod', 0.5)], rect(1, 1, 2, 2)));
	assertInputError(() => E.validateProject(duplicate), 'plantings[0].speciesMix[1].speciesId');
	const sum = siteProject();
	sum.plantings.push(bed('bed-1', [row('goldenrod', 0.5), row('wild-bergamot', 0.4)], rect(1, 1, 2, 2)));
	assertInputError(() => E.validateProject(sum), 'plantings[0].speciesMix');
	const layer = siteProject();
	layer.plantings.push(tree('tree-1', 'goldenrod', circle(5, 5, 1)));
	assertInputError(() => E.validateProject(layer), 'plantings[0].speciesMix[0].speciesId');
	const shrubTree = siteProject();
	shrubTree.plantings.push(shrubMass('shrub-1', [row('redbud', 1)], rect(1, 1, 2, 2)));
	assertInputError(() => E.validateProject(shrubTree), 'plantings[0].speciesMix[0].speciesId');
	const embeddedId = siteProject();
	embeddedId.customSpecies.push(customSpecies({ id: 'redbud' }));
	assertInputError(() => E.validateProject(embeddedId), 'customSpecies[0].id');
	const duplicateId = siteProject();
	duplicateId.customSpecies.push(customSpecies({ id: 'custom-one' }), customSpecies({ id: 'custom-one' }));
	assertInputError(() => E.validateProject(duplicateId), 'customSpecies[1].id');
	const sharedId = siteProject();
	sharedId.surfaces.push(surface('shared-1', 'asphalt', rect(1, 1, 2, 2)));
	sharedId.plantings.push(tree('shared-1', 'redbud', circle(7, 7, 1)));
	assertInputError(() => E.validateProject(sharedId), 'plantings[0].id');
});
test('species mix shares normalized once in sorted order, stay canonical', () => {
	const project = siteProject();
	project.plantings.push(bed('bed-1', [row('yaupon', 0.6), row('beautyberry', 0.4000004)], rect(1, 1, 2, 2), 'proposed', 'plant-pervious'));
	project.plantings[0].kind = 'shrub-mass';
	const canonical = E.validateProject(project);
	assert.deepEqual(canonical.plantings[0].speciesMix.map((item) => item.speciesId), ['beautyberry', 'yaupon']);
	close(canonical.plantings[0].speciesMix[0].share + canonical.plantings[0].speciesMix[1].share, 1, 1e-12);
	assert.equal(E.stableStringify(E.validateProject(canonical)), E.stableStringify(canonical));
	const tooLoose = siteProject();
	tooLoose.plantings.push(bed('bed-1', [row('goldenrod', 0.5), row('wild-bergamot', 0.500002)], rect(1, 1, 2, 2)));
	assertInputError(() => E.validateProject(tooLoose), 'plantings[0].speciesMix');
});
test('23. Embedded species ids unique, constant tables deeply frozen', () => {
	const ids = E.SPECIES.map((species) => species.id);
	assert.equal(new Set(ids).size, ids.length);
	assert.ok(Object.isFrozen(E.SPECIES));
	for (const species of E.SPECIES) {
		assert.ok(Object.isFrozen(species));
		assert.ok(Object.isFrozen(species.bloomMonths));
		assert.ok(Object.isFrozen(species.nativeTags));
	}
	for (const table of [E.CN_TABLE, E.RATIONAL_C_TABLE, E.MATERIALS, E.GROUND_ET_COEFFICIENTS, E.BUDGET_DEFAULTS, E.CLIMATE_PRESETS, E.STORM_PRESETS, E.SPECIES_BY_ID]) {
		assert.ok(Object.isFrozen(table));
	}
	assert.ok(Object.isFrozen(E.CN_TABLE.meadow));
	assert.throws(() => { E.SPECIES[0].kcMid = 0; }, TypeError);
	assert.throws(() => { E.CN_TABLE.meadow.B = 1; }, TypeError);
	assert.throws(() => { E.SPECIES.push({}); }, TypeError);
});
test('24. Every embedded species respects the documented input guards', () => {
	for (const species of E.SPECIES) {
		if (species.layer === 'forb-grass-bed') assert.equal(species.habit, 'herbaceous');
		else assert.ok(['deciduous', 'evergreen'].includes(species.habit));
		assert.ok(species.matureCrownDiameterM >= 0.1 && species.matureCrownDiameterM <= 60);
		assert.ok(species.crownHeightM >= 0.1 && species.crownHeightM <= 40);
		assert.ok(Number.isFinite(species.defaultLAI) && species.defaultLAI >= 0 && species.defaultLAI <= 10);
		assert.ok(species.shadeInterception >= 0 && species.shadeInterception <= 1);
		assert.ok(species.kcMid >= 0.01 && species.kcMid <= 1.5);
		assert.ok(species.pollinatorValue >= 0 && species.pollinatorValue <= 1);
		assert.equal(species.commonName, species.id.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase()));
		assert.equal(species.installationCostPerUnit, 0);
		assert.equal(species.maturityYears, null);
		assert.ok(species.nativeTags.length > 0);
		for (let i = 1; i < species.nativeTags.length; i += 1) assert.ok(species.nativeTags[i - 1] < species.nativeTags[i]);
	}
	assert.equal(E.SPECIES.length, 13);
});
test('25. Embedded bloom months are integers 1 to 12 ascending', () => {
	for (const species of E.SPECIES) {
		for (const month of species.bloomMonths) assert.ok(Number.isInteger(month) && month >= 1 && month <= 12);
		for (let i = 1; i < species.bloomMonths.length; i += 1) assert.ok(species.bloomMonths[i - 1] < species.bloomMonths[i]);
	}
	assert.deepEqual(E.SPECIES_BY_ID['eastern-red-cedar'].bloomMonths, []);
});
test('26. The growth factor at year 0 is exactly 0.25', () => {
	assert.equal(E.growthFraction(0, 7), 0.25);
	assert.equal(E.growthFraction(0, 0.5), 0.25);
});
test('27. The growth factor is exactly 1 at maturity and stays 1 afterwards', () => {
	assert.equal(E.growthFraction(7, 7), 1);
	assert.equal(E.growthFraction(10, 7), 1);
	assert.equal(E.growthFraction(25, 7), 1);
	assert.equal(E.growthFraction(5, 5), 1);
});
test('28. The growth factor is monotonic across the analysis years', () => {
	const years = [0, 1, 2, 3, 5, 10];
	for (const maturity of [2, 4, 5, 7]) {
		for (let i = 1; i < years.length; i += 1) {
			assert.ok(E.growthFraction(years[i], maturity) >= E.growthFraction(years[i - 1], maturity));
		}
		assert.ok(E.growthFraction(1, maturity) > E.growthFraction(0, maturity));
	}
});
test('29. Nowak crown H 6, D 8, S 0.83: canonical raw and corrected leaf area', () => {
	const estimate = E.estimateNowakLeafArea({ crownHeightM: 6, crownDiameterM: 8, shadeInterception: 0.83, defaultLAI: 4, habit: 'deciduous', layer: 'canopy-tree' });
	assert.equal(estimate.method, 'Nowak 1996 regression');
	assert.equal(estimate.inScope, true);
	close(estimate.leafAreaRawM2, 227.957454553122);
	close(estimate.leafAreaM2, 255.956884072890);
	close(estimate.leafAreaM2 / estimate.leafAreaRawM2, 1.122827435386, 1e-9);
});
test('30. The same Nowak input gives a bias-corrected LAI of 5.092100414825', () => {
	const estimate = E.estimateNowakLeafArea({ crownHeightM: 6, crownDiameterM: 8, shadeInterception: 0.83, defaultLAI: 4, habit: 'deciduous', layer: 'small-tree' });
	close(estimate.lai, 5.092100414825);
	close(estimate.lai * estimate.crownProjectionM2, estimate.leafAreaM2);
});
test('31. Out-of-scope crown dimensions fall back to default LAI', () => {
	const wide = E.estimateNowakLeafArea({ crownHeightM: 6, crownDiameterM: 16, shadeInterception: 0.83, defaultLAI: 4.4, habit: 'deciduous', layer: 'canopy-tree' });
	assert.equal(wide.method, 'default LAI');
	assert.equal(wide.inScope, false);
	assert.equal(wide.lai, 4.4);
	close(wide.leafAreaM2, 4.4 * Math.PI * 64);
	assert.equal(wide.leafAreaRawM2, wide.leafAreaM2);
	const tall = E.estimateNowakLeafArea({ crownHeightM: 13, crownDiameterM: 8, shadeInterception: 0.83, defaultLAI: 4.4, habit: 'deciduous', layer: 'canopy-tree' });
	assert.equal(tall.method, 'default LAI');
	const evergreen = E.estimateNowakLeafArea({ crownHeightM: 6, crownDiameterM: 8, shadeInterception: 0.83, defaultLAI: 4.6, habit: 'evergreen', layer: 'canopy-tree' });
	assert.equal(evergreen.method, 'default LAI');
	const steep = E.estimateNowakLeafArea({ crownHeightM: 12, crownDiameterM: 5, shadeInterception: 0.83, defaultLAI: 4.4, habit: 'deciduous', layer: 'canopy-tree' });
	assert.equal(steep.method, 'default LAI');
});
test('effective species properties weight by share, nulls to layer defaults', () => {
	const library = E.speciesLibrary(siteProject());
	const props = E.effectiveSpeciesProperties([row('beautyberry', 0.4), row('yaupon', 0.6)], library, 'leaf-on', {});
	close(props.effectiveKc, 0.58);
	close(props.effectiveLAI, 0.4 * 2.2 + 0.6 * 2.8);
	close(props.effectiveMaintenanceHoursPerUnitYear, 0.12);
	close(props.effectiveFirstYearLossFraction, 0.12);
	close(props.effectiveAnnualLossFraction, 0.03);
	close(props.effectiveInstallationCostPerUnit, 0);
	const custom = siteProject();
	custom.customSpecies.push(customSpecies({ maturityYears: 9, maintenanceHoursPerUnitYear: 2, firstYearLossFraction: 0.5, annualLossFraction: 0.1 }));
	const resolved = E.resolveSpeciesDefaults(E.speciesLibrary(custom)['custom-example']);
	assert.equal(resolved.maturityYears, 9);
	assert.equal(resolved.maintenanceHoursPerUnitYear, 2);
	const defaults = E.resolveSpeciesDefaults(E.SPECIES_BY_ID.redbud);
	assert.equal(defaults.maturityYears, 5);
	assert.equal(defaults.maintenanceHoursPerUnitYear, 0.5);
});
test('32. The leaf-on deciduous seasonal factor is exactly 1', () => {
	assert.equal(E.seasonalFactorForHabit('deciduous', 'leaf-on', {}), 1);
	assert.equal(E.seasonalFactorForHabit('evergreen', 'leaf-on', {}), 1);
	assert.equal(E.seasonalFactorForHabit('herbaceous', 'leaf-on', {}), 1);
	assert.equal(E.seasonalFactorForHabit('deciduous', 'leaf-on', { seasonalFactorByHabit: { deciduous: 0.1 } }), 1);
});
test('33. Leaf-off turf fair scales to 0.1125, compacted ground stays 0.15', () => {
	const turf = siteProject();
	turf.climate.season = 'leaf-off';
	const turfResult = compute(turf);
	const et0 = turfResult.baseline.evapotranspiration.et0DemandMmDay;
	close(turfResult.baseline.evapotranspiration.litersDay / (et0 * 100), 0.1125, 1e-12);
	const bare = siteProject();
	bare.site.defaultGround = 'bare-compacted';
	bare.climate.season = 'leaf-off';
	const bareResult = compute(bare);
	close(bareResult.baseline.evapotranspiration.litersDay / (bareResult.baseline.evapotranspiration.et0DemandMmDay * 100), 0.15, 1e-12);
	assert.equal(E.seasonalFactorForHabit('deciduous', 'leaf-off', {}), 0.25);
});
test('34. Leaf-on ET0 8, Kc 0.7, and 100 square meters produce 560 L/day', () => {
	assert.equal(E.evapotranspirationLitersPerDay(8, 0.7, 100), 560);
	const project = siteProject();
	project.customSpecies.push(customSpecies({ id: 'custom-bed', layer: 'forb-grass-bed', habit: 'herbaceous', kcMid: 0.7 }));
	project.plantings.push(bed('bed-1', [row('custom-bed', 1)], rect(0, 0, 10, 10)));
	const result = compute(project);
	close(result.proposed.evapotranspiration.litersDay, result.proposed.evapotranspiration.et0DemandMmDay * 0.7 * 100, 1e-8);
});
test('35. 1000 L/day equals 680.555555555556 kWh/day of latent energy', () => {
	close(E.latentEnergyKwhDay(1000), 680.555555555556);
});
test('36. Overlapping cells go to highest effective Kc, then smallest id', () => {
	const tie = siteProject();
	tie.plantings.push(tree('plant-b', 'redbud', circle(5, 5, 2), 'baseline'));
	tie.plantings.push(tree('plant-a', 'serviceberry', circle(5, 5, 2), 'baseline'));
	const tieResult = compute(tie);
	assert.equal(tieResult.baseline.evapotranspiration.plantingLitersDay['plant-b'], 0);
	assert.ok(tieResult.baseline.evapotranspiration.plantingLitersDay['plant-a'] > 0);
	const stronger = siteProject();
	stronger.plantings.push(shrubMass('shrub-1', [row('yaupon', 1)], rect(3, 3, 4, 4), 'baseline', 'none'));
	stronger.plantings.push(tree('tree-1', 'red-maple', circle(5, 5, 2), 'baseline'));
	const result = compute(stronger);
	const cells = result.baseline.cells;
	const shrubCells = cells.plantingVegetationCounts['shrub-1'];
	const treeCells = cells.plantingVegetationCounts['tree-1'];
	assert.ok(shrubCells >= 256 && treeCells > 200);
	const shrubLiters = result.baseline.evapotranspiration.plantingLitersDay['shrub-1'];
	const et0 = result.baseline.evapotranspiration.et0DemandMmDay;
	const allocatedToShrub = shrubLiters / (et0 * 0.58 * 0.0625);
	const allocatedToTree = result.baseline.evapotranspiration.plantingLitersDay['tree-1'] / (et0 * 0.72 * 0.0625);
	close(allocatedToShrub + allocatedToTree, cells.canopyUnionCellCount, 1e-9);
	close(allocatedToTree, treeCells, 1e-9);
	const turfCells = 1600 - cells.canopyUnionCellCount;
	close(result.baseline.evapotranspiration.litersDay, et0 * 0.0625 * (allocatedToShrub * 0.58 + allocatedToTree * 0.72 + turfCells * 0.75), 1e-7);
});
test('37. A single canopy with interception 0.83 gives S_eff 0.83', () => {
	close(E.combineShadeInterception([0.83]), 0.83);
});
test('38. Two overlapping canopies of 0.83 and 0.75 cap at S_eff 0.95', () => {
	close(E.combineShadeInterception([0.83, 0.75]), 0.95);
	close(E.combineShadeInterception([0.83, 0.5]), 1 - 0.17 * 0.5);
	assert.equal(E.combineShadeInterception([]), 0);
});
test('39. Leaf-off deciduous interception uses the 0.35 seasonal multiplier', () => {
	const library = E.speciesLibrary(siteProject());
	close(E.effectiveSpeciesProperties([row('redbud', 1)], library, 'leaf-off', {}).effectiveShadeSeasonal, 0.78 * 0.35);
	close(E.effectiveSpeciesProperties([row('live-oak', 1)], library, 'leaf-off', {}).effectiveShadeSeasonal, 0.85 * 0.9);
	close(E.effectiveSpeciesProperties([row('wild-bergamot', 1)], library, 'leaf-off', {}).effectiveShadeSeasonal, 0);
});
test('40. Asphalt S_eff 0.83, absorptance 0.90, radiation 20 gives 20.75 C', () => {
	const cooling = E.estimateSurfaceCooling({ surfaceType: 'asphalt', shadeInterception: 0.83, netRadiationMJm2day: 20, modelOverrides: {} });
	close(cooling.surfaceDeltaC, 20.75);
	close(cooling.alpha, 0.9);
	close(cooling.materialFactor, 1);
	close(cooling.solarFactor, 1);
});
test('41. Concrete S_eff 0.83, absorptance 0.65, radiation 20: 14.986111111111 C', () => {
	const cooling = E.estimateSurfaceCooling({ surfaceType: 'concrete', shadeInterception: 0.83, netRadiationMJm2day: 20, modelOverrides: {} });
	close(cooling.surfaceDeltaC, 14.986111111111);
	close(cooling.materialFactor, 0.65 / 0.9);
});
test('42. Unshaded asphalt gives exactly 0 C', () => {
	assert.equal(E.estimateSurfaceCooling({ surfaceType: 'asphalt', shadeInterception: 0, netRadiationMJm2day: 20, modelOverrides: {} }).surfaceDeltaC, 0);
});
test('43. Net radiation 10 halves asphalt benefit through 0.5 solar factor', () => {
	const cooling = E.estimateSurfaceCooling({ surfaceType: 'asphalt', shadeInterception: 0.83, netRadiationMJm2day: 10, modelOverrides: {} });
	close(cooling.solarFactor, 0.5);
	close(cooling.surfaceDeltaC, 10.375);
	const bright = E.estimateSurfaceCooling({ surfaceType: 'asphalt', shadeInterception: 0.83, netRadiationMJm2day: 40, modelOverrides: {} });
	close(bright.solarFactor, 1.1);
	const cold = E.estimateSurfaceCooling({ surfaceType: 'asphalt', shadeInterception: 0.83, netRadiationMJm2day: -5, modelOverrides: {} });
	assert.equal(cold.solarFactor, 0);
	assert.equal(cold.surfaceDeltaC, 0);
	const overridden = E.estimateSurfaceCooling({ surfaceType: 'asphalt', shadeInterception: 0.83, netRadiationMJm2day: 20, modelOverrides: { materialAbsorptanceBySurfaceType: { asphalt: 0.45 } } });
	close(overridden.surfaceDeltaC, 10.375);
});
test('44. Air temperature screening is zero with no effective vegetation', () => {
	const air = E.estimateAirTemperatureBenefit({ canopyUnionAreaM2: 0, lowVegetationOnlyAreaM2: 0, rasterSiteAreaM2: 4000, et0Demand: 7.7 });
	assert.equal(air.centralC, 0);
	assert.equal(air.lowC, 0);
	assert.equal(air.highC, 0);
	assert.equal(air.effectiveVegetationAreaM2, 0);
});
test('45. Air temperature screening never exceeds 5 C', () => {
	const air = E.estimateAirTemperatureBenefit({ canopyUnionAreaM2: 4000, lowVegetationOnlyAreaM2: 0, rasterSiteAreaM2: 4000, et0Demand: 50 });
	assert.equal(air.centralC, 5);
	assert.equal(air.highC, 5);
	close(air.lowC, 3);
	const half = E.estimateAirTemperatureBenefit({ canopyUnionAreaM2: 1200, lowVegetationOnlyAreaM2: 0, rasterSiteAreaM2: 4000, et0Demand: 5 });
	close(half.centralC, 2.5);
});
test('46. SCS rainfall 50 mm on CN 98 gives 44.275842802069 mm', () => {
	close(E.scsRunoffDepthMm(50, 98), 44.275842802069);
});
test('47. SCS rainfall 50 mm on CN 80 gives 13.802480158730 mm', () => {
	close(E.scsRunoffDepthMm(50, 80), 13.802480158730);
});
test('48. SCS rainfall 50 mm on CN 61 gives 1.706343414451 mm', () => {
	close(E.scsRunoffDepthMm(50, 61), 1.706343414451);
});
test('49. SCS rainfall 10 mm on CN 74 gives exactly zero runoff', () => {
	assert.equal(E.scsRunoffDepthMm(10, 74), 0);
});
test('50. CN 74: S 3.513513513514 in, Ia 0.702702702703 in, threshold holds', () => {
	const sIn = 1000 / 74 - 10;
	close(sIn, 3.513513513514);
	close(0.2 * sIn, 0.702702702703);
	const iaMm = 0.2 * sIn * 25.4;
	assert.equal(E.scsRunoffDepthMm(iaMm, 74), 0);
	assert.ok(E.scsRunoffDepthMm(iaMm * (1 + 1e-9), 74) > 0);
});
test('51. Equal areas of CN 98 and CN 58 give composite CN 78', () => {
	assert.equal(E.weightedMean([{ value: 98, weight: 1 }, { value: 58, weight: 1 }]), 78);
	close(E.weightedMean([{ value: 98, weight: 3 }, { value: 58, weight: 1 }]), 88);
});
test('52. Impervious cover returns CN 98 for every hydrologic soil group', () => {
	for (const group of ['A', 'B', 'C', 'D']) assert.equal(E.lookupCurveNumber('impervious', group), 98);
});
test('53. Meadow returns CN 30, 58, 71, 78 for soil groups A through D', () => {
	assert.deepEqual(['A', 'B', 'C', 'D'].map((group) => E.lookupCurveNumber('meadow', group)), [30, 58, 71, 78]);
});
test('54. Woods good returns CN 30, 55, 70, 77 for soil groups A through D', () => {
	assert.deepEqual(['A', 'B', 'C', 'D'].map((group) => E.lookupCurveNumber('woods-good', group)), [30, 55, 70, 77]);
});
test('55. Rational C 0.85, 50 mm/h, 1 ha: 0.118055555556 m3/s', () => {
	close(E.rationalPeakFlowM3s(0.85, 50, 1), 0.118055555556);
});
test('56. Equal areas of C 0.85 and 0.175 give composite C 0.5125', () => {
	close(E.weightedMean([{ value: 0.85, weight: 1 }, { value: 0.175, weight: 1 }]), 0.5125);
});
test('57. Tree interception LAI 4, 25 mm rain: 0.939189937375, 0.8 mm', () => {
	const interception = E.interceptionForCell({ rainfallMm: 25, cellLAI: 4, hasTree: true });
	close(interception.canopyFraction, 0.939189937375);
	close(interception.inCanopyMm, 23.479748434370);
	assert.equal(interception.interceptionMm, 0.8);
});
test('58. Shrub interception LAI 2, 25 mm rain: 0.451188363906, 0.4 mm', () => {
	const interception = E.interceptionForCell({ rainfallMm: 25, cellLAI: 2, hasTree: false });
	close(interception.canopyFraction, 0.451188363906);
	assert.equal(interception.interceptionMm, 0.4);
});
test('59. Interception depth 0.8 mm over 100 square meters equals 80 L', () => {
	const interception = E.interceptionForCell({ rainfallMm: 25, cellLAI: 4, hasTree: true });
	close(interception.interceptionL * (100 / E.CELL_AREA_M2), 80);
});
test('60. Gross interception over pervious ground reported, never subtracted twice', () => {
	const bare = siteProject(20, 20);
	const planted = JSON.parse(JSON.stringify(bare));
	planted.plantings.push(tree('tree-1', 'red-maple', circle(5, 5, 6), 'baseline'));
	const bareResult = compute(bare);
	const plantedResult = compute(planted);
	close(plantedResult.baseline.stormwater.scsRunoffVolumeM3, bareResult.baseline.stormwater.scsRunoffVolumeM3);
	assert.ok(plantedResult.baseline.stormwater.grossInterceptionM3 > 0);
	assert.equal(plantedResult.baseline.stormwater.connectedInterceptionCreditM3, 0);
	close(plantedResult.baseline.stormwater.combinedRunoffVolumeM3, plantedResult.baseline.stormwater.scsRunoffVolumeM3);
});
test('connected interception credited only over impervious cover in rain', () => {
	const project = siteProject(20, 20);
	project.surfaces.push(surface('surface-0001', 'asphalt', rect(0, 0, 20, 20)));
	project.plantings.push(tree('tree-1', 'redbud', circle(10, 10, 2), 'baseline'));
	const result = compute(project);
	assert.ok(result.baseline.stormwater.connectedInterceptionCreditM3 > 0);
	close(result.baseline.stormwater.grossInterceptionM3, result.baseline.stormwater.connectedInterceptionCreditM3);
	assert.ok(result.baseline.stormwater.combinedRunoffVolumeM3 < result.baseline.stormwater.scsRunoffVolumeM3);
	const dry = JSON.parse(JSON.stringify(project));
	dry.storm.preset = 'custom';
	dry.storm.rainfallMm = 0;
	dry.storm.intensityMmPerHour = 0;
	const dryResult = compute(dry);
	assert.equal(dryResult.baseline.stormwater.combinedRunoffVolumeM3, 0);
	assert.equal(dryResult.delta.combinedRunoffVolumeReductionPct, null);
});
test('leaf-off season reduces canopy interception through the leaf fraction', () => {
	const project = siteProject(20, 20);
	project.plantings.push(tree('tree-1', 'redbud', circle(10, 10, 4), 'baseline'));
	const leafOn = compute(project);
	const off = JSON.parse(JSON.stringify(project));
	off.climate.season = 'leaf-off';
	const leafOff = compute(off);
	assert.ok(leafOff.baseline.stormwater.grossInterceptionM3 < leafOn.baseline.stormwater.grossInterceptionM3);
	close(leafOff.baseline.canopy.leafAreaM2, leafOn.baseline.canopy.leafAreaM2 * 0.2, 1e-9);
});
const LIBRARY = E.SPECIES_BY_ID;
const areas = (...rows) => rows.map(([speciesId, areaM2]) => ({ speciesId, areaM2 }));
test('61. Richness counts unique species with area, ignores zero-share rows', () => {
	const components = E.computeDiversityComponents(areas(['redbud', 50], ['goldenrod', 0]), LIBRARY, 'na-southeast');
	assert.equal(components.richness, 1);
	assert.equal(E.computeDiversityComponents(areas(['redbud', 50], ['goldenrod', 5], ['redbud', 5]), LIBRARY, 'na-southeast').richness, 2);
	assert.equal(E.computeDiversityComponents([], LIBRARY, 'na-southeast').score, 0);
	const project = siteProject();
	project.plantings.push(bed('bed-1', [row('wild-bergamot', 1), row('goldenrod', 0)], rect(1, 1, 4, 4)));
	assert.equal(compute(project).proposed.biodiversity.richness, 1);
});
test('62. Two equal-area species give Shannon index ln 2', () => {
	close(E.computeDiversityComponents(areas(['redbud', 10], ['goldenrod', 10]), LIBRARY, 'na-east').shannon, Math.log(2));
});
test('63. Two equal-area species give evenness exactly 1', () => {
	assert.equal(E.computeDiversityComponents(areas(['redbud', 10], ['goldenrod', 10]), LIBRARY, 'na-east').evennessScore, 1);
});
test('64. One species gives evenness exactly 0', () => {
	const components = E.computeDiversityComponents(areas(['redbud', 10]), LIBRARY, 'na-east');
	assert.equal(components.evennessScore, 0);
	assert.equal(components.shannon, 0);
	assert.equal(components.richnessScore, 0.125);
});
test('65. Native share weights, widespread counts every na- region, nonnative never', () => {
	const library = Object.assign({}, LIBRARY, {
		'custom-outside': customSpecies({ id: 'custom-outside', layer: 'forb-grass-bed', habit: 'herbaceous', nativeTags: ['custom-nonnative'] }),
		'custom-local': customSpecies({ id: 'custom-local', nativeTags: ['custom-native'] }),
	});
	for (const region of ['na-east', 'na-central', 'na-southeast', 'na-south-central']) {
		close(E.computeDiversityComponents(areas(['black-eyed-susan', 3], ['custom-outside', 1]), library, region).nativeShare, 0.75);
	}
	assert.equal(E.computeDiversityComponents(areas(['black-eyed-susan', 3], ['custom-outside', 1]), library, 'custom-native').nativeShare, 0);
	assert.equal(E.computeDiversityComponents(areas(['custom-local', 1], ['custom-outside', 1]), library, 'custom-native').nativeShare, 0.5);
	assert.equal(E.computeDiversityComponents(areas(['redbud', 1]), library, 'na-southeast').nativeShare, 1);
	assert.equal(E.computeDiversityComponents(areas(['redbud', 1]), library, 'custom-native').nativeShare, 0);
});
test('66. Bloom continuity counts union of bloom months across species', () => {
	close(E.computeDiversityComponents(areas(['redbud', 10], ['beautyberry', 10]), LIBRARY, 'na-southeast').bloomContinuity, 5 / 12);
	close(E.computeDiversityComponents(areas(['redbud', 10], ['redbud', 5]), LIBRARY, 'na-southeast').bloomContinuity, 2 / 12);
	close(E.computeDiversityComponents(areas(['redbud', 10], ['eastern-red-cedar', 10]), LIBRARY, 'na-southeast').bloomContinuity, 2 / 12);
});
test('67. Layer score counts canopy tree, small tree, shrub, and bed once each', () => {
	const all = E.computeDiversityComponents(areas(['live-oak', 1], ['redbud', 1], ['yaupon', 1], ['goldenrod', 1]), LIBRARY, 'na-southeast');
	assert.equal(all.representedLayers, 4);
	assert.equal(all.layerScore, 1);
	const two = E.computeDiversityComponents(areas(['live-oak', 1], ['red-maple', 1], ['redbud', 1]), LIBRARY, 'na-southeast');
	assert.equal(two.representedLayers, 2);
	assert.equal(two.layerScore, 0.5);
});
test('68. The canonical two-species example scores exactly 57', () => {
	const library = {
		alpha: { layer: 'canopy-tree', bloomMonths: [1, 2, 3], pollinatorValue: 0.8, nativeTags: ['na-east'] },
		beta: { layer: 'shrub', bloomMonths: [4, 5, 6], pollinatorValue: 0.8, nativeTags: ['na-east'] },
	};
	const components = E.computeDiversityComponents(areas(['alpha', 10], ['beta', 10]), library, 'na-east');
	close(components.score, 57);
	close(components.shannon, Math.log(2));
	close(components.pollinatorScore, 0.8);
});
test('biodiversity score stays 0-100, demo richness never drops below baseline', () => {
	const result = demoResult();
	assert.ok(result.proposed.biodiversity.score > result.baseline.biodiversity.score);
	assert.ok(result.proposed.biodiversity.score <= 100 && result.baseline.biodiversity.score >= 0);
	const single = siteProject();
	single.plantings.push(tree('tree-1', 'live-oak', circle(5, 5, 2)));
	const score = compute(single).proposed.biodiversity.score;
	assert.ok(score > 0 && score < 65);
	const yearZero = E.createDemoProject();
	yearZero.settings.analysisYear = 0;
	const early = compute(yearZero);
	assert.equal(early.proposed.biodiversity.richness, 12);
	assert.ok(early.proposed.canopy.canopyAreaM2 < result.proposed.canopy.canopyAreaM2);
});
const CANONICAL_WATER = {
	et0DemandMmDay: 8,
	zoneKcSeasonal: 0.7,
	growingSeasonDays: 30,
	seasonalRainfallMm: 60,
	effectiveRainFraction: 0.8,
	proposedIrrigatedAreaM2: 100,
	existingIrrigatedAreaM2: 0,
	establishmentWaterMultiplier: 1,
	irrigationEfficiency: 1,
};
test('69. The canonical water check gives a raw deficit of 12000 L', () => {
	const demand = E.zoneWaterDemand(CANONICAL_WATER);
	close(demand.dailyDemandDepthMm, 5.6);
	close(demand.seasonalDemandDepthMm, 168);
	close(demand.effectiveRainDepthMm, 48);
	close(demand.deficitDepthMm, 120);
	close(demand.rawDeficitVolumeL, 12000);
	close(demand.adjustedIrrigationVolumeL, 12000);
});
test('70. Irrigation efficiency 0.85 requires 14117.647058823530 L', () => {
	close(E.zoneWaterDemand(Object.assign({}, CANONICAL_WATER, { irrigationEfficiency: 0.85 })).adjustedIrrigationVolumeL, 14117.647058823530);
});
test('71. The first-year multiplier of 1.2 gives 16941.176470588234 L', () => {
	close(E.zoneWaterDemand(Object.assign({}, CANONICAL_WATER, { irrigationEfficiency: 0.85, establishmentWaterMultiplier: 1.2 })).adjustedIrrigationVolumeL, 16941.176470588234);
	const rainFed = E.zoneWaterDemand(Object.assign({}, CANONICAL_WATER, { seasonalRainfallMm: 1000 }));
	assert.equal(rainFed.deficitDepthMm, 0);
	assert.equal(rainFed.adjustedIrrigationVolumeL, 0);
});
test('72. Establishment multipliers are exactly 1 in year 2 and later', () => {
	const water = [1.2, 1.1, 1];
	const labor = [1.5, 1.25, 1];
	for (const year of [2, 3, 5, 10, 40]) {
		assert.equal(E.establishmentWaterMultiplier(year, water), 1);
		assert.equal(E.establishmentLaborMultiplier(year, labor), 1);
	}
	assert.equal(E.establishmentWaterMultiplier(0, water), 1.2);
	assert.equal(E.establishmentWaterMultiplier(1, water), 1.1);
	assert.equal(E.establishmentLaborMultiplier(0, labor), 1.5);
	assert.equal(E.establishmentLaborMultiplier(1, labor), 1.25);
});
test('73. Ten plants 0.1/0.02 loss leave 8.301313440000 survivors year 5', () => {
	close(10 * E.survivalRatio(5, 0.1, 0.02), 8.301313440000);
	assert.equal(E.survivalRatio(0, 0.1, 0.02), 1);
	close(E.survivalRatio(1, 0.1, 0.02), 0.9);
});
test('74. Year 0 maintenance: 2 trees 0.75 h, 100 m2 bed 0.10 h = 17.25 h', () => {
	const project = siteProject(30, 10);
	project.plantings.push(tree('tree-1', 'live-oak', circle(5, 5, 2)));
	project.plantings.push(tree('tree-2', 'live-oak', circle(7, 5, 2)));
	project.plantings.push(bed('bed-1', [row('wild-bergamot', 1)], rect(10, 0, 10, 10)));
	const budget = compute(project).budget;
	close(budget.snapshots['0'].maintenanceHours, 17.25, 1e-9);
	close(budget.snapshots['1'].maintenanceHours, (2 * 0.75 * 0.9 + 100 * 0.85 * 0.1) * 1.25, 1e-9);
	close(budget.snapshots['10'].maintenanceHours, 2 * 0.75 * 0.9 * 0.98 ** 9 + 100 * 0.1 * 0.85 * 0.95 ** 9, 1e-9);
});
test('75. Cost rows combine water, labor, replacement, installation', () => {
	const rows = [];
	for (let year = 0; year <= 9; year += 1) {
		rows.push({ year, irrigationDeficitL: year <= 1 ? 1000 : 0, maintenanceHours: year <= 1 ? 10 : 0, replacementCostUnits: 0 });
	}
	const schedule = E.computeCostSchedule(rows, 500, 5, 1);
	close(schedule.years[0].totalCostUnits, 515);
	close(schedule.years[1].totalCostUnits, 15);
	close(schedule.tenYearCostUnits, 530);
	close(schedule.years[0].annualCostUnits, 15);
	close(schedule.years[0].waterCostUnits, 5);
	close(schedule.years[0].laborCostUnits, 10);
});
test('75b. Project budget reproduces cost schedule from planting inputs', () => {
	const project = siteProject(10, 10);
	project.settings.irrigationEfficiency = 1;
	project.settings.establishmentWaterMultipliers = [1, 1, 1];
	project.settings.establishmentLaborMultipliers = [1, 1, 1];
	project.settings.growingSeasonDays = 30;
	project.settings.seasonalRainfallMm = 60;
	project.settings.waterCostPerM3 = 5;
	project.settings.laborRatePerHour = 1;
	const et0 = E.computeReferenceEvapotranspiration(project.climate).et0MmDay;
	const kc = 58 / (et0 * 30);
	project.customSpecies.push(customSpecies({ id: 'custom-bed', layer: 'forb-grass-bed', habit: 'herbaceous', kcMid: kc, maintenanceHoursPerUnitYear: 0.1, installationCostPerUnit: 5, firstYearLossFraction: 0, annualLossFraction: 0 }));
	project.plantings.push(bed('bed-1', [row('custom-bed', 1)], rect(0, 0, 10, 10)));
	const budget = compute(project).budget;
	close(budget.snapshots['0'].irrigationDeficitL, 1000, 1e-7);
	close(budget.snapshots['1'].irrigationDeficitL, 1000, 1e-7);
	close(budget.snapshots['0'].maintenanceHours, 10, 1e-9);
	close(budget.totals.installationCostUnits, 500);
	close(budget.snapshots['0'].totalCostUnits, 515, 1e-7);
	close(budget.snapshots['1'].totalCostUnits, 15, 1e-7);
	assert.ok(budget.snapshots['0'].hydrozones.length >= 1);
});
test('76. Negative irrigation efficiency, negative labor/water cost rejected', () => {
	for (const value of [0, -0.5]) {
		const project = siteProject();
		project.settings.irrigationEfficiency = value;
		assertInputError(() => E.validateProject(project), 'settings.irrigationEfficiency');
	}
	const labor = siteProject();
	labor.settings.laborRatePerHour = -1;
	assertInputError(() => E.validateProject(labor), 'settings.laborRatePerHour');
	const water = siteProject();
	water.settings.waterCostPerM3 = -1;
	assertInputError(() => E.validateProject(water), 'settings.waterCostPerM3');
	const year = siteProject();
	year.settings.analysisYear = 4;
	assertInputError(() => E.validateProject(year), 'settings.analysisYear');
	const multiplier = siteProject();
	multiplier.settings.establishmentWaterMultipliers = [1.2, 1.1];
	assertInputError(() => E.validateProject(multiplier), 'settings.establishmentWaterMultipliers');
	const zeroMultiplier = siteProject();
	zeroMultiplier.settings.establishmentLaborMultipliers = [0, 1.25, 1];
	assertInputError(() => E.validateProject(zeroMultiplier), 'settings.establishmentLaborMultipliers[0]');
});
test('budget snapshots, hydrozone order, absent zones, ten-year totals per contract', () => {
	const budget = demoResult().budget;
	assert.deepEqual(Object.keys(budget.snapshots), ['0', '1', '2', '3', '5', '10']);
	assert.equal(budget.annualSeries.length, 11);
	for (let year = 0; year <= 10; year += 1) {
		const snapshot = budget.snapshots[String(year)];
		if (!snapshot) continue;
		const zones = snapshot.hydrozones.map((zone) => zone.zone);
		assert.deepEqual(zones, zones.slice().sort((a, b) => ['high', 'medium', 'low'].indexOf(a) - ['high', 'medium', 'low'].indexOf(b)));
		assert.equal(new Set(zones).size, zones.length);
		for (const zone of snapshot.hydrozones) {
			assert.ok(zone.zoneKcSeasonal > 0);
			if (zone.zone === 'high') assert.ok(zone.zoneKcSeasonal >= 0.7);
		}
		const rawSum = snapshot.hydrozones.reduce((sum, zone) => sum + zone.rawDeficitVolumeL, 0);
		close(snapshot.rawDeficitL, rawSum, 1e-7);
	}
	let irrigation = 0;
	let hours = 0;
	for (let year = 0; year <= 9; year += 1) {
		irrigation += budget.annualSeries[year].irrigationDeficitL;
		hours += budget.annualSeries[year].maintenanceHours;
	}
	close(budget.totals.tenYearIrrigationL, irrigation, 1e-6);
	close(budget.totals.tenYearMaintenanceHours, hours, 1e-9);
	assert.equal(budget.totals.installationCostUnits, 0);
	assert.equal(budget.totals.tenYearCostUnits, 0);
	close(budget.annualSeries[0].irrigationDeficitL, budget.annualSeries[0].rawDeficitL * 1.2 / 0.85, 1e-6);
});
test('budget uses leaf-on coefficients regardless of season, includes existing', () => {
	const leafOnResult = demoResult();
	const leafOn = leafOnResult.budget;
	const off = E.createDemoProject();
	off.climate.season = 'leaf-off';
	const leafOff = compute(off);
	assert.deepEqual(leafOff.budget, leafOn);
	assert.ok(leafOff.proposed.canopy.leafAreaM2 < leafOnResult.proposed.canopy.leafAreaM2);
	const included = E.createDemoProject();
	included.settings.includeExistingInBudget = true;
	const withExisting = compute(included).budget;
	assert.ok(withExisting.totals.tenYearIrrigationL > leafOn.totals.tenYearIrrigationL);
	assert.ok(withExisting.totals.tenYearMaintenanceHours > leafOn.totals.tenYearMaintenanceHours);
	assert.equal(withExisting.totals.installationCostUnits, 0);
});
test('77. JSON round-trips canonical state, metrics CSV follows byte contract', () => {
	const demo = E.validateProject(E.createDemoProject());
	const text = E.serializeProject(E.createDemoProject());
	assert.equal(text, E.stableStringify(demo) + '\n');
	assert.deepEqual(E.parseProject(text), demo);
	const result = E.computeAll(demo);
	const csv = E.buildMetricsCsv(result);
	const lines = csv.split('\n');
	assert.equal(lines[0], 'section,key,phase,value,unit,method,note');
	assert.equal(lines[lines.length - 1], '');
	assert.equal(lines[lines.length - 2].indexOf('\r'), -1);
	const rows = parseCsv(csv);
	assert.equal(rows[0].length, 7);
	const keys = new Set(rows.slice(1).map((fields) => fields[0] + '.' + fields[1] + '.' + fields[2]));
	const required = [
		'site.analysis_year.project', 'site.raster_site_area_m2.project', 'site.boundary_cell_count.project',
		'site.impervious_area_m2.baseline', 'site.impervious_pct.proposed', 'site.impervious_area_reduction_m2.delta',
		'canopy.canopy_area_m2.proposed', 'canopy.canopy_pct.baseline', 'canopy.low_vegetation_area_m2.proposed',
		'canopy.leaf_area_m2.baseline', 'canopy.canopy_pct_benefit_points.delta',
		'microclimate.evapotranspiration_l_day.proposed', 'microclimate.latent_energy_kwh_day.baseline',
		'microclimate.surface_cooling_mean_c.proposed', 'microclimate.target_hardscape_area_m2.baseline',
		'microclimate.air_temperature_screening_central_c.proposed', 'microclimate.surface_cooling_benefit_c.delta',
		'stormwater.composite_cn.baseline', 'stormwater.composite_c.proposed', 'stormwater.scs_runoff_volume_m3.proposed',
		'stormwater.gross_interception_m3.baseline', 'stormwater.connected_interception_credit_m3.proposed',
		'stormwater.combined_runoff_volume_m3.baseline', 'stormwater.rational_peak_flow_m3s.proposed',
		'stormwater.scs_runoff_volume_reduction_pct.delta', 'stormwater.combined_runoff_volume_reduction_pct.delta',
		'stormwater.rational_peak_flow_reduction_m3s.delta',
		'biodiversity.score.proposed', 'biodiversity.richness.baseline', 'biodiversity.shannon.proposed',
		'biodiversity.biodiversity_score_benefit.delta',
		'water.irrigation_deficit_l_y0.project', 'water.irrigation_deficit_l_y10.project', 'water.ten_year_irrigation_l.project',
		'maintenance.maintenance_hours_y5.project', 'maintenance.ten_year_maintenance_hours.project',
		'maintenance.expected_loss_plants_y1.project', 'maintenance.expected_loss_area_m2_y10.project',
		'maintenance.installation_cost_units.project', 'maintenance.ten_year_cost_units.project',
	];
	for (const key of required) assert.ok(keys.has(key), 'missing ' + key);
	const tuple = (fields) => fields.slice(0, 3).join('|');
	const sortedTuples = rows.slice(1).map(tuple).sort(fieldwise);
	assert.deepEqual(rows.slice(1).map(tuple), sortedTuples);
	assert.equal(new Set(rows.slice(1).map(tuple)).size, rows.length - 1, 'metric rows must be unique');
	const methods = new Set(['Published equation', 'Source-calibrated estimate', 'Planning assumption']);
	for (const fields of rows.slice(1)) {
		assert.ok(methods.has(fields[5]));
		if (fields[3] !== '') assert.match(fields[3], /^-?\d+(\.\d+)?$/, 'plain decimal value ' + fields[3]);
		assert.ok(fields[3].indexOf('.') === -1 || !/0$/.test(fields[3]), 'trailing zero in ' + fields[3]);
	}
	const byKey = (key) => rows.find((fields) => fields[0] + '.' + fields[1] + '.' + fields[2] === key);
	assert.equal(byKey('biodiversity.score.proposed')[4], 'points out of 100');
	assert.equal(byKey('biodiversity.richness.proposed')[4], 'species count');
	assert.equal(byKey('stormwater.composite_cn.proposed')[4], 'dimensionless coefficient');
	assert.equal(byKey('site.boundary_cell_count.project')[4], 'cells');
	assert.equal(byKey('stormwater.rational_peak_flow_m3s.proposed')[4], 'm³/s');
	assert.equal(byKey('microclimate.surface_cooling_mean_c.proposed')[4], '°C');
	assert.equal(byKey('maintenance.ten_year_cost_units.project')[4], 'generic cost units');
	assert.equal(byKey('stormwater.scs_runoff_volume_m3.baseline')[5], 'Published equation');
	assert.equal(byKey('stormwater.composite_cn.baseline')[5], 'Source-calibrated estimate');
	assert.equal(byKey('canopy.canopy_area_m2.baseline')[5], 'Planning assumption');
	close(Number(byKey('stormwater.scs_runoff_volume_m3.baseline')[3]), 124.903702755707);
	const dry = E.createDemoProject();
	dry.storm.preset = 'custom';
	dry.storm.rainfallMm = 0;
	dry.storm.intensityMmPerHour = 0;
	const dryRows = parseCsv(E.buildMetricsCsv(compute(dry)));
	const pct = dryRows.find((fields) => fields[1] === 'combined_runoff_volume_reduction_pct');
	assert.equal(pct[2], 'delta');
	assert.equal(pct[3], '');
	assert.equal(pct[6], 'not applicable');
	assert.equal(dryRows.find((fields) => fields[1] === 'combined_runoff_volume_reduction_m3')[3], '0');
	const soft = siteProject();
	soft.plantings.push(tree('tree-1', 'redbud', circle(5, 5, 2)));
	const softRows = parseCsv(E.buildMetricsCsv(compute(soft)));
	const mean = softRows.find((fields) => fields[1] === 'surface_cooling_mean_c' && fields[2] === 'proposed');
	assert.equal(mean[3], '');
	assert.equal(mean[6], 'no target hardscape area');
	assert.equal(softRows.find((fields) => fields[1] === 'surface_cooling_low_c' && fields[2] === 'baseline')[6], 'no target hardscape area');
});
test('78. JSON byte-identical under key reorder, CSV sorts, Markdown rules', () => {
	const demo = E.createDemoProject();
	const canonical = E.validateProject(demo);
	assert.equal(E.stableStringify(reverseKeys(canonical)), E.stableStringify(canonical));
	const result = compute(canonical);
	const plantings = parseCsv(E.buildPlantingsCsv(canonical, result));
	assert.equal(plantings[0].join(','), 'id,phase,kind,species_id,species_name,share,area_or_count,unit,native_for_region,bloom_months,water_need,maintenance_hours_per_year,installation_cost_units');
	const body = plantings.slice(1);
	const plantingsTuple = (fields) => [fields[1], fields[2], fields[0], fields[3]].join('|');
	assert.deepEqual(body.map(plantingsTuple), body.map(plantingsTuple).sort(fieldwise));
	const meadow = body.filter((fields) => fields[0] === 'demo-meadow').sort((a, b) => a[3].localeCompare(b[3]));
	assert.equal(meadow.length, 3);
	close(Number(meadow[0][6]) + Number(meadow[1][6]) + Number(meadow[2][6]), 300);
	assert.equal(meadow[0][7], 'm2');
	assert.equal(meadow[0][8], 'true');
	const milkweed = body.find((fields) => fields[3] === 'butterfly-milkweed');
	assert.equal(milkweed[4], 'Butterfly milkweed');
	assert.equal(milkweed[9], '5;6;7;8');
	assert.equal(milkweed[10], 'medium');
	close(Number(milkweed[11]), 75 * 0.1);
	const littleBluestem = body.find((fields) => fields[3] === 'little-bluestem');
	assert.equal(littleBluestem[10], 'low');
	const oak = body.find((fields) => fields[0] === 'demo-tree-large-1');
	assert.equal(oak[6], '1');
	assert.equal(oak[7], 'plant');
	assert.equal(oak[10], 'high');
	assert.equal(oak[11], '0.75');
	assert.equal(oak[8], 'true');
	const existing = body.find((fields) => fields[0] === 'demo-existing-redbud-1');
	assert.equal(existing[1], 'baseline');
	assert.equal(existing[12], '0');
	assert.equal(existing[8], 'true');
	const named = siteProject();
	named.projectName = 'Court | plan [draft](x) *rough*';
	named.customSpecies.push(customSpecies({ id: 'custom-bed', layer: 'forb-grass-bed', habit: 'herbaceous', commonName: '=SUM(A1:A9)' }));
	named.plantings.push(bed('bed-1', [row('custom-bed', 1)], rect(0, 0, 10, 10)));
	const namedResult = compute(named);
	const namedRows = parseCsv(E.buildPlantingsCsv(E.validateProject(named), namedResult));
	assert.equal(namedRows[1][4], "'=SUM(A1:A9)");
	const markdown = E.buildMarkdownReport(E.validateProject(named), namedResult);
	const headings = markdown.split('\n').filter((line) => line.startsWith('#'));
	assert.deepEqual(headings.filter((line) => line.startsWith('## ')), ['## Project summary', '## Inputs', '## Results', '## Methods', '## Assumptions and limits', '## References']);
	assert.equal(headings[0], '# Leaf City plan report');
	assert.ok(markdown.includes('Court \\| plan \\[draft\\]\\(x\\) \\*rough\\*'));
	assert.equal(markdown.includes('[draft](x)'), false);
	assert.equal(markdown.includes('\u2014'), false);
	assert.equal(markdown.includes('\u2013'), false);
	assert.equal(markdown.endsWith('\n'), true);
	assert.equal(markdown.endsWith('\n\n'), false);
	assert.equal(/\d{4}-\d{2}-\d{2}T/.test(markdown), false);
	assert.equal(E.buildMarkdownReport(E.validateProject(demo), result), E.buildMarkdownReport(E.validateProject(demo), compute(demo)));
	assert.ok(markdown.includes('Published equation. ') && markdown.includes('Source-calibrated estimate. ') && markdown.includes('Planning assumption. '));
	assert.equal(result.warnings.length, 0);
	assert.ok(E.buildMarkdownReport(E.validateProject(demo), result).includes('The plan triggers no model warnings.'));
	assert.equal(E.buildMarkdownReport(E.validateProject(E.createDemoProject({ includeProposed: false })), compute(E.createDemoProject({ includeProposed: false }))).includes('The plan triggers no model warnings.'), true);
});
test('78b. Plantings CSV uses share, unit, attribution contract for costs', () => {
	const project = siteProject(10, 10);
	project.customSpecies.push(customSpecies({ id: 'custom-tree', layer: 'small-tree', matureCrownDiameterM: 8, installationCostPerUnit: 500, maintenanceHoursPerUnitYear: 2 }));
	project.customSpecies.push(customSpecies({ id: 'custom-shrub', layer: 'shrub', habit: 'evergreen', maintenanceHoursPerUnitYear: 0.5, installationCostPerUnit: 3 }));
	project.plantings.push(tree('tree-1', 'custom-tree', circle(5, 5, 4)));
	project.plantings.push(shrubMass('shrub-1', [row('custom-shrub', 1)], rect(0, 0, 2, 2)));
	const rows = parseCsv(E.buildPlantingsCsv(E.validateProject(project), compute(project))).slice(1);
	const treeRow = rows.find((fields) => fields[0] === 'tree-1');
	assert.equal(treeRow[12], '500');
	assert.equal(treeRow[11], '2');
	const shrubRow = rows.find((fields) => fields[0] === 'shrub-1');
	assert.equal(shrubRow[6], '4');
	assert.equal(shrubRow[11], '2');
	assert.equal(shrubRow[12], '12');
});
test('79. Demo factory byte-stable, fictional, reproduces anchors', () => {
	const first = E.createDemoProject();
	const second = E.createDemoProject();
	assert.equal(E.stableStringify(first), E.stableStringify(second));
	const canonical = E.validateProject(first);
	const baselineOnly = E.validateProject(E.createDemoProject({ includeProposed: false }));
	assert.equal(canonical.projectName, 'Fictional community courtyard canopy plan');
	assert.deepEqual(canonical.site.boundary, { type: 'rect', x: 0, y: 0, w: 80000, h: 50000 });
	assert.equal(canonical.surfaces.length, 3);
	assert.equal(canonical.surfaces.every((item) => item.phase === 'baseline'), true);
	assert.equal(canonical.plantings.filter((item) => item.phase === 'baseline').length, 3);
	assert.equal(canonical.plantings.filter((item) => item.phase === 'proposed').length, 17);
	assert.equal(baselineOnly.plantings.length, 3);
	assert.equal(baselineOnly.plantings.some((item) => item.phase === 'proposed'), false);
	assert.deepEqual(E.stableStringify(baselineOnly), E.stableStringify(E.validateProject(E.createDemoProject({ includeProposed: false }))));
	assert.deepEqual(canonical.plantings.find((item) => item.id === 'demo-shrub-mass').speciesMix.map((item) => item.speciesId), ['beautyberry', 'yaupon']);
	assert.deepEqual(canonical.plantings.find((item) => item.id === 'demo-meadow').speciesMix.map((item) => item.speciesId), ['black-eyed-susan', 'butterfly-milkweed', 'purple-coneflower']);
	assert.equal(canonical.plantings.find((item) => item.id === 'demo-meadow').groundAction, 'depave-plant');
	assert.ok(canonical.plantings.filter((item) => item.kind === 'tree').every((item) => item.groundAction === 'none' && item.pitRadiusMm === 1000));
	assert.equal(canonical.settings.analysisYear, 5);
	assert.equal(canonical.site.soilGroup, 'B');
	assert.equal(canonical.site.regionTag, 'na-southeast');
	assert.equal(canonical.climate.preset, 'hot-humid');
	assert.equal(canonical.storm.preset, 'design-storm');
	assert.throws(() => E.createDemoProject({ surprise: true }), TypeError);
	const strings = [];
	const collect = (value) => {
		if (typeof value === 'string') strings.push(value);
		else if (Array.isArray(value)) value.forEach(collect);
		else if (value && typeof value === 'object') Object.values(value).forEach(collect);
	};
	collect(canonical);
	for (const text of strings) {
		assert.ok(/^[A-Za-z0-9-]+$/.test(text) || text === 'Fictional community courtyard canopy plan', 'unexpected free text in the demo: ' + text);
	}
	const result = E.computeAll(canonical);
	const b = result.baseline;
	const p = result.proposed;
	// Reference values at year 5, two anchors per line: actual, then expected.
	const anchors = [
		[b.canopy.canopyAreaM2, 129.5], [p.canopy.canopyAreaM2, 1619],
		[b.canopy.canopyPct, 3.2375], [p.canopy.canopyPct, 40.475],
		[b.canopy.lowVegetationAreaM2, 0], [p.canopy.lowVegetationAreaM2, 448],
		[p.canopy.lowVegetationPct, 11.2], [b.geometry.imperviousAreaM2, 1550],
		[p.geometry.imperviousAreaM2, 1250], [b.geometry.imperviousPct, 38.75],
		[p.geometry.imperviousPct, 31.25], [b.stormwater.compositeCN, 80.2375],
		[p.stormwater.compositeCN, 76.42625], [b.stormwater.compositeC, 0.443125],
		[p.stormwater.compositeC, 0.39296875], [b.stormwater.scsRunoffVolumeM3, 124.903702755707],
		[p.stormwater.scsRunoffVolumeM3, 102.271982638501], [b.stormwater.grossInterceptionM3, 0.075330946227],
		[p.stormwater.grossInterceptionM3, 1.272021128525], [b.stormwater.connectedInterceptionCreditM3, 0.022781708413],
		[p.stormwater.connectedInterceptionCreditM3, 0.356087531810], [b.stormwater.combinedRunoffVolumeM3, 124.880921047294],
		[p.stormwater.combinedRunoffVolumeM3, 101.915895106691], [b.stormwater.rationalPeakFlowM3s, 0.012309027778],
		[p.stormwater.rationalPeakFlowM3s, 0.010915798611], [b.evapotranspiration.litersDay, 14331.959622332],
		[p.evapotranspiration.litersDay, 17576.755252902], [b.evapotranspiration.latentEnergyKwhDay, 9753.694742976],
		[p.evapotranspiration.latentEnergyKwhDay, 11961.958436003], [b.microclimate.surfaceCoolingMeanC, 0.402668010753],
		[p.microclimate.surfaceCoolingMeanC, 6.783909027777], [b.microclimate.targetHardscapeAreaM2, 1550],
		[p.microclimate.targetHardscapeAreaM2, 1250], [b.microclimate.airTemperatureScreeningCentralC, 0.32375],
		[p.microclimate.airTemperatureScreeningCentralC, 4.56765625], [b.biodiversity.score, 48.50000000000001],
		[p.biodiversity.score, 95.5], [b.biodiversity.shannon, 0.522077063913],
		[p.biodiversity.shannon, 1.867414650450],
	];
	for (const anchor of anchors) close(anchor[0], anchor[1]);
	assert.equal(b.biodiversity.richness, 2);
	assert.equal(p.biodiversity.richness, 12);
	const raster = E.rasterizeProject(canonical, 5);
	close(raster.matureDesign.baseline.canopyUnionCellCount * 0.0625, 129.5);
	close(raster.matureDesign.proposed.canopyUnionCellCount * 0.0625, 1771.75);
	close(raster.matureDesign.proposed.canopyUnionCellCount * 0.0625 / 40, 44.29375);
	assert.equal(raster.matureDesign.proposed.canopyOverlapCellCount, 0);
	assert.equal(result.warnings.length, 0, 'the finished sample plan triggers no plan notes');
	// The validator still fires on an intentional hydrozone mismatch.
	const mixed = siteProject();
	mixed.plantings.push(bed('bed-1', [row('butterfly-milkweed', 0.5), row('little-bluestem', 0.5)], rect(1, 1, 4, 4)));
	assert.equal(warningsOf(compute(mixed), 'hydrozone-mismatch').length, 1);
});
test('79b. Sanity: canopy raises shade, depaving lowers runoff, deterministic', () => {
	const baseline = compute(E.createDemoProject({ includeProposed: false }));
	const full = demoResult();
	assert.ok(full.proposed.microclimate.surfaceCoolingMeanC >= baseline.proposed.microclimate.surfaceCoolingMeanC);
	assert.ok(full.delta.combinedRunoffVolumeReductionM3 > 0);
	assert.ok(full.delta.rationalPeakFlowReductionM3s > 0);
	assert.ok(full.proposed.biodiversity.richness >= baseline.proposed.biodiversity.richness);
	assert.equal(serializedSections(compute(E.createDemoProject())), serializedSections(full));
	const et = E.rasterizeProject(E.validateProject(E.createDemoProject()), 5);
	const project = E.validateProject(E.createDemoProject());
	const canopy = E.computeCanopy(project, et);
	close(canopy.proposed.canopyAreaM2, full.proposed.canopy.canopyAreaM2);
	close(E.computeStormwater(project, et).proposed.combinedRunoffVolumeM3, full.proposed.stormwater.combinedRunoffVolumeM3);
	close(E.computeMicroclimate(project, et).baseline.surfaceCoolingMeanC, full.baseline.microclimate.surfaceCoolingMeanC);
	close(E.computeBiodiversity(project, et).proposed.score, full.proposed.biodiversity.score);
	close(E.computeGeometry(project, et).proposed.imperviousAreaM2, 1250);
	close(E.computeEvapotranspiration(project, et).proposed.litersDay, full.proposed.evapotranspiration.litersDay);
	assert.equal(E.computeBudget(project).totals.tenYearIrrigationL, full.budget.totals.tenYearIrrigationL);
	assert.equal(full.version, E.VERSION);
	assert.equal(full.meta.version, E.VERSION);
	assert.equal(full.meta.analysisYear, 5);
	assert.equal(full.version, '1.0.0');
	assert.equal(E.CELL_MM, 250);
	assert.throws(() => E.rasterizeProject(project, 1.5), TypeError);
});
test('80. Runtime sources offline, no em/en dashes, worker caches only shell', () => {
	const root = new URL('../', import.meta.url);
	const read = (name) => readFileSync(new URL(name, root), 'utf8');
	const html = read('index.html');
	const css = read('styles.css');
	const app = read('src/app.js');
	const engine = read('src/canopy_engine.js');
	const worker = read('sw.js');
	for (const [name, source] of [['index.html', html], ['styles.css', css], ['src/app.js', app], ['src/canopy_engine.js', engine], ['sw.js', worker]]) {
		assert.equal(source.includes('\u2014'), false, name + ' contains an em dash');
		assert.equal(source.includes('\u2013'), false, name + ' contains an en dash');
	}
	assert.equal(/<iframe\b/i.test(html), false);
	assert.equal(/<img\b/i.test(html), false);
	assert.equal(/\b(?:src|href)\s*=\s*["'](?:https?:)?\/\//i.test(html), false);
	assert.equal(/@import/.test(css), false);
	assert.equal(/url\(\s*["']?(?:https?:)?\/\//i.test(css), false);
	assert.equal(/fonts\.googleapis|@font-face/.test(css + html), false);
	for (const [name, source] of [['src/app.js', app], ['src/canopy_engine.js', engine]]) {
		for (const pattern of [/\bfetch\s*\(/, /\bXMLHttpRequest\b/, /\bimport\s*\(/, /\beval\s*\(/, /\bnew\s+Function\s*\(/, /\.innerHTML\b/, /document\.write\s*\(/]) {
			assert.equal(pattern.test(source), false, name + ' matches ' + pattern);
		}
		assert.match(source, /\(function \(\) \{\s*\n\s*'use strict';/);
		assert.equal(/^\s*(?:import|export)\b/m.test(source), false, name + ' uses module syntax');
		assert.equal(/\bDate\.now\s*\(|\bMath\.random\s*\(|\bnew\s+Date\b/.test(source), false, name + ' reads the clock or randomness');
	}
	assert.equal(/localStorage|sessionStorage|\bindexedDB\b/.test(engine), false, 'the engine must not touch storage');
	const fetchCalls = worker.match(/\bfetch\s*\(/g) || [];
	assert.ok(fetchCalls.length >= 1);
	assert.equal(worker.includes('fetch(request'), true);
	assert.equal(/fetch\((?!request\b)/.test(worker), false, 'service worker fetch must reuse the request');
	assert.equal(/https?:\/\//.test(worker), false);
	assert.match(worker, /'leaf-city-shell-v16'/);
	assert.match(worker, /'leaf-city-shell-'/);
	assert.match(worker, /\.startsWith\(/);
	assert.match(worker, /'\.\/index\.html'/);
	assert.match(worker, /'\.\/styles\.css'/);
	assert.match(worker, /'\.\/src\/app\.js'/);
	assert.match(worker, /'\.\/src\/canopy_engine\.js'/);
	assert.match(worker, /'\.\/sw\.js'/);
	assert.match(worker, /'\.\/'/);
	assert.match(worker, /request\.method\s*!==\s*'GET'/);
	assert.equal(worker.includes('cache.add'), false);
	assert.match(html, /styles\.css\?shell=1/);
	assert.match(html, /src\/app\.js\?shell=1/);
	assert.match(html, /src\/canopy_engine\.js\?shell=1/);
	assert.match(app, /serviceWorker/);
	assert.equal(existsSync(new URL('.nojekyll', root)), true);
	assert.equal(statSync(new URL('.nojekyll', root)).size, 0);
	const names = readdirSync(root).sort();
	for (const forbidden of ['package.json', 'package-lock.json', 'node_modules']) assert.equal(names.includes(forbidden), false);
});
test('five cached files plus this suite stay strictly below 500 KB', () => {
	const root = new URL('../', import.meta.url);
	const shellFiles = ['index.html', 'styles.css', 'sw.js', 'src/app.js', 'src/canopy_engine.js'];
	assert.equal(shellFiles.every((name) => existsSync(new URL(name, root))), true, 'every shell file exists');
	const buildFiles = [...shellFiles, 'tests/leaf_city.test.mjs'];
	const source = buildFiles.reduce((sum, name) => sum + statSync(new URL(name, root)).size, 0);
	assert.ok(source < 499000, 'source must stay below 499000 bytes: ' + source);
});
test('roof conversion, footprint change, surface conflict warnings explicit', () => {
	const roof = siteProject();
	roof.surfaces.push(surface('surface-0001', 'roof-dark', rect(0, 0, 10, 10)));
	roof.plantings.push(tree('tree-1', 'redbud', circle(5, 5, 2), 'proposed', 'depave-plant'));
	const roofResult = compute(roof);
	assert.equal(warningsOf(roofResult, 'roof-conversion').length, 1);
	assert.equal(warningsOf(roofResult, 'roof-conversion')[0].objectId, 'tree-1');
	const remove = siteProject();
	remove.surfaces.push(surface('surface-0001', 'roof-dark', rect(0, 0, 10, 10)));
	remove.surfaces.push(surface('surface-0002', 'turf-good', rect(0, 0, 5, 5), 'proposed'));
	const removed = compute(remove);
	assert.equal(warningsOf(removed, 'building-footprint-change').length, 1);
	assert.equal(warningsOf(removed, 'building-footprint-change')[0].objectId, 'surface-0002');
	const add = siteProject();
	add.surfaces.push(surface('surface-0001', 'roof-light', rect(0, 0, 5, 5), 'proposed'));
	assert.equal(warningsOf(compute(add), 'building-footprint-change').length, 1);
	const plain = siteProject();
	plain.surfaces.push(surface('surface-0001', 'asphalt', rect(0, 0, 5, 5), 'proposed'));
	assert.equal(warningsOf(compute(plain), 'building-footprint-change').length, 0);
	const conflict = siteProject();
	conflict.surfaces.push(surface('surface-0001', 'concrete', rect(2, 2, 4, 4), 'proposed'));
	conflict.plantings.push(bed('bed-1', [row('wild-bergamot', 1)], rect(3, 3, 2, 2), 'proposed', 'depave-plant'));
	const conflictResult = compute(conflict);
	const conflicts = warningsOf(conflictResult, 'planting-surface-conflict');
	assert.equal(conflicts.length, 1);
	assert.equal(conflicts[0].objectId, 'bed-1');
	assert.equal(conflicts[0].details.otherId, 'surface-0001');
	assert.equal(conflictResult.proposed.cells.coverCounts['meadow'], 64);
	assert.equal(conflictResult.proposed.cells.coverCounts.concrete, 192);
});
test('close trunks, small pits, overlap, raster mismatch warn without blocking', () => {
	const crowded = siteProject(20, 20);
	for (let i = 0; i < 5; i += 1) crowded.plantings.push(tree('tree-' + (i + 1), 'live-oak', circle(10 + i * 0.2, 10, 5)));
	const crowdedResult = compute(crowded);
	assert.equal(warningsOf(crowdedResult, 'close-trunks').length, 10);
	assert.equal(warningsOf(crowdedResult, 'excessive-canopy-overlap').length, 1);
	assert.equal(warningsOf(crowdedResult, 'canopy-overlap').length, 10);
	const pit = siteProject();
	pit.surfaces.push(surface('surface-0001', 'asphalt', rect(0, 0, 10, 10)));
	pit.plantings.push(tree('tree-1', 'redbud', circle(5, 5, 4), 'proposed', 'depave-plant', 500));
	assert.equal(warningsOf(compute(pit), 'small-tree-pit').length, 1);
	const generous = JSON.parse(JSON.stringify(pit));
	generous.plantings[0].pitRadiusMm = 1000;
	assert.equal(warningsOf(compute(generous), 'small-tree-pit').length, 0);
	const sliver = E.createInitialState();
	sliver.site.boundary = {
		type: 'polygon',
		points: [{ x: 10000, y: 140125 }, { x: 130000, y: 20125 }, { x: 130000, y: 20425 }, { x: 10000, y: 140425 }],
	};
	const sliverResult = compute(sliver);
	const mismatch = warningsOf(sliverResult, 'raster-area-mismatch');
	assert.equal(mismatch.length, 1);
	assert.equal(mismatch[0].objectId, '');
	assert.ok(Math.abs(sliverResult.baseline.geometry.rasterSiteAreaM2 - 36) / 36 > 0.1);
});
test('storm mismatch, negative ET0, override warnings carry site-wide details', () => {
	const storm = siteProject();
	storm.storm.preset = 'custom';
	storm.storm.rainfallMm = 70;
	const stormResult = compute(storm);
	assert.equal(warningsOf(stormResult, 'storm-depth-intensity-mismatch').length, 1);
	assert.equal(warningsOf(compute(siteProject()), 'storm-depth-intensity-mismatch').length, 0);
	const cold = siteProject();
	Object.assign(cold.climate, { preset: 'custom', tmaxC: 0, tminC: -5, rhmaxPct: 100, rhminPct: 100, netRadiationMJm2day: -5, elevationM: 0 });
	const coldResult = compute(cold);
	assert.ok(coldResult.baseline.evapotranspiration.signedEt0MmDay < 0);
	assert.equal(coldResult.baseline.evapotranspiration.et0DemandMmDay, 0);
	assert.equal(coldResult.baseline.evapotranspiration.litersDay, 0);
	assert.equal(warningsOf(coldResult, 'negative-et0').length, 1);
	const overridden = siteProject();
	overridden.settings.modelOverrides.leafOffShadeMultiplierByHabit.evergreen = 0.5;
	overridden.settings.modelOverrides.rationalCByCoverKey.roof = 0.9;
	const overrideResult = compute(overridden);
	const active = warningsOf(overrideResult, 'model-override-active');
	assert.equal(active.length, 1);
	assert.deepEqual(active[0].details.paths, ['settings.modelOverrides.leafOffShadeMultiplierByHabit.evergreen', 'settings.modelOverrides.rationalCByCoverKey.roof']);
	assert.equal(warningsOf(demoResult(), 'model-override-active').length, 0);
	const library = E.speciesLibrary(siteProject());
	assert.equal(E.seasonalFactorForHabit('evergreen', 'leaf-on', overridden.settings.modelOverrides), 1);
	close(E.seasonalFactorForHabit('deciduous', 'leaf-off', { seasonalFactorByHabit: { deciduous: 0.5 } }), 0.5);
	close(E.effectiveSpeciesProperties([row('live-oak', 1)], library, 'leaf-off', overridden.settings.modelOverrides).effectiveShadeSeasonal, 0.85 * 0.5);
});
test('reference image calibration, identity fields, rotation follow schema', () => {
	const project = siteProject();
	Object.assign(project.referenceImage, {
		rotationDeg: -90,
		imageMimeType: 'image/png',
		imageByteSize: 2048,
		imageWidthPx: 800,
		imageHeightPx: 600,
		scaleLine: { x1Px: 10, y1Px: 10, x2Px: 110, y2Px: 10, knownDistanceM: 5 },
		metersPerPixel: 0.05,
	});
	const canonical = E.validateProject(project);
	assert.equal(canonical.referenceImage.rotationDeg, 270);
	assert.equal(canonical.referenceImage.metersPerPixel, 0.05);
	const wrap = siteProject();
	wrap.referenceImage.rotationDeg = 725;
	assert.equal(E.validateProject(wrap).referenceImage.rotationDeg, 5);
	const zero = siteProject();
	zero.referenceImage.rotationDeg = -360;
	assert.equal(Object.is(E.validateProject(zero).referenceImage.rotationDeg, -0), false);
	const wrongScale = JSON.parse(JSON.stringify(project));
	wrongScale.referenceImage.metersPerPixel = 0.04;
	assertInputError(() => E.validateProject(wrongScale), 'referenceImage.metersPerPixel');
	const orphan = siteProject();
	orphan.referenceImage.metersPerPixel = 0.05;
	assertInputError(() => E.validateProject(orphan), 'referenceImage.metersPerPixel');
	const partial = siteProject();
	partial.referenceImage.imageMimeType = 'image/png';
	assertInputError(() => E.validateProject(partial), 'referenceImage.imageMimeType');
	const outside = JSON.parse(JSON.stringify(project));
	outside.referenceImage.scaleLine.x1Px = 900;
	assertInputError(() => E.validateProject(outside), 'referenceImage.scaleLine.x1Px');
	const degenerate = JSON.parse(JSON.stringify(project));
	degenerate.referenceImage.scaleLine.x2Px = 10;
	degenerate.referenceImage.scaleLine.y2Px = 10;
	assertInputError(() => E.validateProject(degenerate), 'referenceImage.scaleLine');
	const svg = JSON.parse(JSON.stringify(project));
	svg.referenceImage.imageMimeType = 'image/svg+xml';
	assertInputError(() => E.validateProject(svg), 'referenceImage.imageMimeType');
});
test('parseProject rejects oversized/malformed text, serializeProject validates', () => {
	const demo = E.createDemoProject();
	const text = E.serializeProject(demo);
	assert.deepEqual(E.parseProject(text), E.validateProject(demo));
	assertInputError(() => E.parseProject('{ not json'));
	assertInputError(() => E.parseProject('[]'));
	const big = '{"version":1,"projectName":"' + 'x'.repeat(2097152) + '"}';
	assertInputError(() => E.parseProject(big), '');
	const invalid = JSON.parse(text);
	invalid.plantings[0].speciesMix[0].share = 0.5;
	assertInputError(() => E.parseProject(JSON.stringify(invalid)), 'plantings[0].speciesMix');
	const boundaryLess = E.createInitialState();
	assertInputError(() => E.serializeProject(boundaryLess), 'site.boundary');
	assert.equal(text.endsWith('\n'), true);
	assert.equal(text.endsWith('\n\n'), false);
});
test('imports larger than 2 MiB of UTF-8 text are rejected before parsing', () => {
	const bytes = '"' + '\u00e9'.repeat(1048577) + '"';
	assert.ok(new TextEncoder().encode(bytes).length > 2097152);
	let parsed = 0;
	const original = JSON.parse;
	JSON.parse = (value) => { parsed += 1; return original(value); };
	try {
		assertInputError(() => E.parseProject('{"version":1,"projectName":' + bytes + '}'), '');
	} finally {
		JSON.parse = original;
	}
	assert.equal(parsed, 0);
});
const pageSource = (name) => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
// Pulls one literal table from page source so test runs real browser code.
function declared(source, name) {
	const match = source.match(new RegExp('const ' + name + ' = (\\{[\\s\\S]*?\\n(?:  |\\t)\\}|\\[[\\s\\S]*?\\n(?:  |\\t)\\]);'));
	assert.ok(match, name + ' was not found as one literal in the page source');
	return match[1];
}
test('Methods panel biodiversity weights match engine, exclude Shannon evenness', () => {
	const html = pageSource('index.html');
	assert.ok(html.includes('Richness 0.30') && html.includes('native share 0.20') && html.includes('bloom 0.15') && html.includes('layers 0.20') && html.includes('pollinator 0.15'), 'Methods panel must document the exact 5 weights from canopy_engine.js');
	assert.ok(html.includes('Shannon evenness is reported separately'), 'Methods panel must state Shannon evenness is excluded from the composite score');
});
test('Markdown report biodiversity lists five components, Shannon evenness excluded', () => {
	const report = E.buildMarkdownReport(E.createDemoProject());
	assert.ok(report.includes('A composite of richness, native share, bloom continuity, represented layers, and pollinator value.'));
	assert.ok(report.includes('Shannon evenness is reported separately and stays out of the score.'));
	assert.equal(report.includes('richness, Shannon evenness'), false);
});
test('rail tabs carry the btn class so the selected state rule matches', () => {
	const html = pageSource('index.html');
	for (const id of ['tabSite', 'tabSurfaces', 'tabPlants', 'tabClimate', 'tabSettings']) assert.ok(html.includes('class="btn rail-tab" id="' + id + '"'), id);
});
test('page stores typed lengths as whole mm rounded once, half from zero', () => {
	const table = declared(pageSource('src/app.js'), 'LENGTH');
	const build = (imperial) => new Function('isImperial', 'U', 'imperialRound', 'E', 'return ' + table)(() => imperial, E.UNITS, (value, increment) => Number(E.formatNumber(value, increment)), E);
	const metric = build(false);
	assert.deepEqual([10, 1, 0.0005, 12.345, 0.0004, -2.5, -0.0005, 0.5005, -0.5005].map(metric.parse), [10000, 1000, 1, 12345, 0, -2500, -1, 501, -501]);
	assert.equal(metric.show(metric.parse(10)), 10);
	const imperial = build(true);
	assert.deepEqual([10, 1, 2].map(imperial.parse), [3048, 305, 610]);
	const site = siteProject(40, 25);
	const raster = E.rasterizeProject(site, 5);
	assert.deepEqual([raster.nx, raster.ny, raster.latticeCellCount], [160, 100, 16000]);
	assert.equal(compute(site).proposed.geometry.rasterSiteAreaM2, 1000);
});
test('every analysis year offered is stored as a number and changes results', () => {
	const html = pageSource('index.html');
	const offered = Array.from(html.match(/<select id="analysisYear">([\s\S]*?)<\/select>/)[1].matchAll(/value="(\d+)"/g)).map((match) => Number(match[1]));
	assert.deepEqual(offered, [...E.ANALYSIS_YEARS]);
	const app = pageSource('src/app.js');
	assert.match(app, /\{ id: 'analysisYear', path: 'settings\.analysisYear', kind: 'select', numeric: true \}/);
	assert.match(app, /else if \(binding\.numeric\) value = Number\(value\);/);
	const textYear = E.createDemoProject();
	textYear.settings.analysisYear = '5';
	assertInputError(() => E.validateProject(textYear), 'settings.analysisYear');
	const areas = E.ANALYSIS_YEARS.map((year) => {
		const project = E.createDemoProject();
		project.settings.analysisYear = year;
		const result = compute(project);
		assert.equal(result.meta.analysisYear, year);
		return result.proposed.canopy.canopyAreaM2;
	});
	assert.ok(areas.every((area) => area > 0));
	assert.equal(new Set(areas).size, E.ANALYSIS_YEARS.length);
});
test('override editor offers engine-accepted keys, they reach results', () => {
	const groups = new Function('E', 'return ' + declared(pageSource('src/app.js'), 'OVERRIDE_GROUPS'))(E);
	const enums = {
		rationalCByCoverKey: Object.keys(E.RATIONAL_C_TABLE), materialAbsorptanceBySurfaceType: Object.keys(E.MATERIALS),
		groundEtCoefficientByCoverKey: Object.keys(E.GROUND_ET_COEFFICIENTS), seasonalFactorByHabit: E.HABITS,
		leafOffShadeMultiplierByHabit: E.HABITS, leafOffLeafFractionByHabit: E.HABITS,
	};
	assert.deepEqual(groups.map((group) => group.key), Object.keys(enums));
	assert.deepEqual(groups.map((group) => group.keys()), groups.map((group) => enums[group.key]));
	const withOverride = (group, key, value) => {
		const project = E.createDemoProject();
		project.settings.modelOverrides[group][key] = value;
		return E.validateProject(project);
	};
	let offered = 0;
	groups.forEach((group) => group.keys().forEach((key) => { offered += 1; withOverride(group.key, key, 0.5); }));
	assert.equal(offered, 28);
	// Raster cover keys are not table rows, so contract rejects them.
	assertInputError(() => withOverride('rationalCByCoverKey', 'roof-dark', 0.5), 'settings.modelOverrides.rationalCByCoverKey.roof-dark');
	assertInputError(() => withOverride('groundEtCoefficientByCoverKey', 'brush-good', 0.5), 'settings.modelOverrides.groundEtCoefficientByCoverKey.brush-good');
	const at = (group, key, season) => {
		const project = group ? withOverride(group, key, 0.1) : E.createDemoProject();
		project.climate.season = season;
		return compute(project).proposed;
	};
	// 450 m2 of roof drops C 0.85 to 0.10, composite falls by 450 x 0.75 / 4000.
	close(at('rationalCByCoverKey', 'roof', 'leaf-on').stormwater.compositeC, 0.39296875 - 0.084375);
	close(at('rationalCByCoverKey', 'roof', 'leaf-on').stormwater.rationalPeakFlowM3s, E.rationalPeakFlowM3s(0.39296875 - 0.084375, 25, 0.4));
	assert.notEqual(at('materialAbsorptanceBySurfaceType', 'asphalt', 'leaf-on').microclimate.surfaceCoolingMeanC, at(null, null, 'leaf-on').microclimate.surfaceCoolingMeanC);
	assert.notEqual(at('groundEtCoefficientByCoverKey', 'turf-fair', 'leaf-on').evapotranspiration.litersDay, at(null, null, 'leaf-on').evapotranspiration.litersDay);
	assert.notEqual(at('seasonalFactorByHabit', 'deciduous', 'leaf-off').evapotranspiration.litersDay, at(null, null, 'leaf-off').evapotranspiration.litersDay);
});
test('bloom ink and core text pairs hold 4.5 to 1 in both themes', () => {
	const css = pageSource('styles.css');
	const themes = Array.from(css.matchAll(/(?:^|\n)(:root|html\[data-theme="dark"\]) \{([^}]*)\}/g), (match) => Object.fromEntries(Array.from(match[2].matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)).map((token) => [token[1], token[2]])));
	assert.equal(themes.length, 2);
	const luminance = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))).reduce((sum, v, index) => sum + v * [0.2126, 0.7152, 0.0722][index], 0);
	const ratio = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);
	themes.forEach((tokens, index) => {
		const theme = (index === 0 ? 'light' : 'dark') + ' theme ';
		assert.ok(ratio(tokens['bloom-ink'], tokens.meadow) >= 4.5, theme + 'bloom ink on meadow ' + ratio(tokens['bloom-ink'], tokens.meadow).toFixed(2));
		for (const [ink, fill] of [['text', 'surface'], ['text', 'surface-2'], ['muted', 'surface'], ['muted', 'surface-2'], ['accent', 'surface'], ['danger', 'danger-bg'], ['on-accent', 'accent-strong']]) {
			assert.ok(ratio(tokens[ink], tokens[fill]) >= 4.5, theme + ink + ' on ' + fill + ' ' + ratio(tokens[ink], tokens[fill]).toFixed(2));
		}
	});
});
test('81. Adding 12 demo trees never drops Year-5 biodiversity below removal', () => {
	const full = E.createDemoProject();
	const noTrees = E.createDemoProject();
	noTrees.plantings = noTrees.plantings.filter((p) => !(p.phase === 'proposed' && p.kind === 'tree'));
	const withResult = E.computeAll(E.validateProject(full));
	const withoutResult = E.computeAll(E.validateProject(noTrees));
	assert.ok(withResult.proposed.biodiversity.score >= withoutResult.proposed.biodiversity.score);
	assert.ok(withResult.proposed.biodiversity.richness > withoutResult.proposed.biodiversity.richness);
});
test('82. Native canopy tree on pollinator meadow never lowers biodiversity', () => {
	const meadow = { id: 'meadow', phase: 'proposed', kind: 'herb-bed', shape: rect(2, 2, 8, 8),
		speciesMix: [{ speciesId: 'butterfly-milkweed', share: 0.5 }, { speciesId: 'purple-coneflower', share: 0.5 }],
		groundAction: 'plant-pervious', pitRadiusMm: null };
	const meadowOnly = siteProject(20, 20);
	meadowOnly.plantings.push(meadow);
	const withTree = siteProject(20, 20);
	withTree.plantings.push(meadow, tree('oak-1', 'live-oak', circle(15, 15, 5)));
	assert.ok(compute(withTree).proposed.biodiversity.score >= compute(meadowOnly).proposed.biodiversity.score);
});
test('83. Pollinator non-diluting: low-value crown never dilutes high-value bed', () => {
	const withOak = E.computeDiversityComponents(areas(['live-oak', 1000], ['butterfly-milkweed', 1]), LIBRARY, 'na-southeast');
	const alone = E.computeDiversityComponents(areas(['butterfly-milkweed', 1]), LIBRARY, 'na-southeast');
	assert.equal(withOak.pollinatorScore, alone.pollinatorScore);
});
test('84. Cards show change as headline, baseline to proposed, runoff', () => {
	const app = pageSource('src/app.js');
	assert.ok(app.includes('fmtArea(Math.abs(gain))'), 'canopy value must show the change');
	assert.ok(app.includes("fmtArea(base.canopy.canopyAreaM2) + ' to ' + fmtArea(plan.canopy.canopyAreaM2)"), 'canopy detail must show baseline to proposed');
	assert.ok(app.includes('reductionText(delta.combinedRunoffVolumeReductionM3'), 'runoff value must show the reduction');
	assert.ok(app.includes("fmtRunoff(base.stormwater.combinedRunoffVolumeM3) + ' to ' + fmtRunoff(plan.stormwater.combinedRunoffVolumeM3)"), 'runoff detail must show baseline to proposed');
	assert.ok(app.includes('reductionText(delta.rationalPeakFlowReductionM3s'), 'peak value must show the reduction');
	assert.ok(app.includes("fmtFlow(base.stormwater.rationalPeakFlowM3s) + ' to ' + fmtFlow(plan.stormwater.rationalPeakFlowM3s)"), 'peak detail must show baseline to proposed');
	assert.ok(app.includes('Cover change') && app.includes('canopy interception'), 'runoff must attribute cover change vs canopy interception');
	assert.ok(app.includes('connectedInterceptionCreditM3') && app.includes('scsRunoffVolumeReductionM3'), 'attribution must use interception credit and SCS reduction');
});
test('85. Repeated warning types group into collapsible details elements', () => {
	const app = pageSource('src/app.js');
	assert.ok(app.includes('groups.has(warning.code)') && app.includes('groups.get(warning.code).push(warning)'), 'warnings must be grouped by code');
	assert.ok(app.includes("el('details', { class: 'warning-group' })"), 'repeated warnings must fold into details');
	assert.ok(app.includes('warning-group-single'), 'single warnings must render inline');
	assert.equal(app.includes('warnings.slice(0, 6)'), false, 'old slice-to-6 pattern must be removed');
	assert.ok(app.includes('E.noteLabel('), 'plan note summaries must use the shared plural labels');
});
test('88. Plan note labels pluralize singular and plural counts', () => {
	assert.equal(E.noteLabel('plan-note', 1), 'plan note');
	assert.equal(E.noteLabel('plan-note', 2), 'plan notes');
	assert.equal(E.noteLabel('shape-clipped', 1), 'shape clipped');
	assert.equal(E.noteLabel('shape-clipped', 5), 'shapes clipped');
	assert.equal(E.noteLabel('canopy-overlap', 1), 'canopy overlap');
	assert.equal(E.noteLabel('canopy-overlap', 2), 'canopy overlaps');
	assert.equal(E.noteLabel('hydrozone-mismatch', 1), 'hydrozone mismatch');
	assert.equal(E.noteLabel('hydrozone-mismatch', 2), 'hydrozone mismatches');
	assert.equal(E.noteLabel('close-trunks', 1), 'close trunk');
	assert.equal(E.noteLabel('close-trunks', 2), 'close trunks');
	assert.equal(E.noteLabel('roof-conversion', 3), 'roof conversions');
	assert.equal(E.noteLabel('small-tree-pit', 2), 'small tree pits');
});
test('86. Window resize preserves zoom and pan via the userAdjusted flag', () => {
	const app = pageSource('src/app.js');
	assert.ok(app.includes('userAdjusted'), 'view must track userAdjusted');
	assert.ok(app.includes('view.userAdjusted = true'), 'zoom and pan must set userAdjusted');
	assert.ok(app.includes('if (!view.userAdjusted) fitView()'), 'resize must skip fitView when user adjusted');
	assert.ok(app.includes('view.userAdjusted = false'), 'fitView must reset userAdjusted');
});
test('87. MIT LICENSE file exists and the README references it', () => {
	const root = new URL('../', import.meta.url);
	assert.equal(existsSync(new URL('LICENSE', root)), true);
	const license = readFileSync(new URL('LICENSE', root), 'utf8');
	assert.ok(license.includes('MIT License') && license.includes('Permission is hereby granted'));
	const readme = readFileSync(new URL('README.md', root), 'utf8');
	assert.ok(readme.includes('LICENSE') && readme.includes('Every headline metric card carries'));
});
test('89. CSV formula injection: string columns neutralized, numeric clean', () => {
	const project = siteProject(10, 10);
	project.customSpecies.push(customSpecies({ id: '-cmd', commonName: '=SUM(A1:A9)', layer: 'small-tree' }));
	project.customSpecies.push(customSpecies({ id: 'plus-species', commonName: '+cmd', layer: 'small-tree' }));
	project.customSpecies.push(customSpecies({ id: 'at-species', commonName: '@SUM', layer: 'small-tree' }));
	project.customSpecies.push(customSpecies({ id: 'dash-species', commonName: '-cmd', layer: 'small-tree' }));
	project.plantings.push(tree('-1', '-cmd', circle(5, 5, 2)));
	project.plantings.push(tree('tree-2', 'plus-species', circle(2, 2, 2)));
	project.plantings.push(tree('tree-3', 'at-species', circle(8, 2, 2)));
	project.plantings.push(tree('tree-4', 'dash-species', circle(2, 8, 2)));
	const canonical = E.validateProject(project);
	const rows = parseCsv(E.buildPlantingsCsv(canonical, compute(canonical))).slice(1);
	const treeRow = rows.find((fields) => fields[0].includes('1'));
	assert.equal(treeRow[0], "'-1", 'hostile id column neutralized');
	assert.equal(treeRow[3], "'-cmd", 'hostile species_id column neutralized');
	assert.equal(treeRow[4], "'=SUM(A1:A9)", 'hostile species_name with = neutralized');
	const plusRow = rows.find((fields) => fields[0] === 'tree-2');
	assert.equal(plusRow[4], "'+cmd", 'hostile species_name with + neutralized');
	const atRow = rows.find((fields) => fields[0] === 'tree-3');
	assert.equal(atRow[4], "'@SUM", 'hostile species_name with @ neutralized');
	const dashRow = rows.find((fields) => fields[0] === 'tree-4');
	assert.equal(dashRow[4], "'-cmd", 'hostile species_name with - neutralized');
	for (const fields of rows) {
		for (const column of [5, 6, 11, 12]) {
			assert.equal(fields[column].startsWith("'"), false, 'numeric column ' + column + ' must stay clean: ' + fields[column]);
			assert.match(fields[column], /^-?\d+(\.\d+)?$/, 'numeric column ' + column + ' is a plain decimal: ' + fields[column]);
		}
		for (const column of [0, 1, 2, 3, 4, 7, 8, 9, 10]) {
			assert.equal(/^[=+\-@]/.test(fields[column]), false, 'string column ' + column + ' must not start with a formula trigger: ' + fields[column]);
		}
	}
	const metrics = parseCsv(E.buildMetricsCsv(compute(canonical)));
	for (const fields of metrics.slice(1)) {
		for (const column of [0, 1, 2, 4, 5, 6]) {
			assert.equal(/^[=+\-@]/.test(fields[column]), false, 'metrics string column ' + column + ' must not start with a formula trigger: ' + fields[column]);
		}
		if (fields[3] !== '') assert.match(fields[3], /^-?\d+(\.\d+)?$/, 'metrics value column stays numeric: ' + fields[3]);
	}
});
test('First visit uses the complete sample and a standalone title', () => {
	assert.match(pageSource('src/app.js'), /if \(!restored\) state.project = E.validateProject\(E.createDemoProject\(\)\)/);
	assert.match(pageSource('index.html'), /<h1[^>]*>Leaf City<\/h1>\s*<button/);
	const project = E.createDemoProject();
	assert.equal(E.demoState(project), 'proposed');
	assert.equal(project.plantings.filter(p => p.phase === 'proposed').length, 17);
});
test('Sample switching recognizes both saved states and excludes edits', () => {
	for (const includeProposed of [false, true]) {
		const project = E.parseProject(E.serializeProject(E.createDemoProject({ includeProposed })));
		assert.equal(E.demoState(project), includeProposed ? 'proposed' : 'existing');
		project.site.displayUnits = 'imperial';
		assert.equal(E.demoState(project), includeProposed ? 'proposed' : 'existing');
		project.settings.analysisYear = 10;
		assert.equal(E.demoState(project), null);
	}
	assert.equal(E.demoState(E.createInitialState()), null);
});

test('mute toggle and in-game AI disclosure are wired in the page source', () => {
	const html = pageSource('index.html');
	const app = pageSource('src/app.js');
	assert.match(html, /id="muteBtn"[^>]*aria-pressed="false"/);
	assert.match(html, /<footer class="app-footer">AI coding tools wrote most of the code and tests/);
	assert.match(app, /STORAGE_MUTE = 'leaf-city-muted-v1'/);
	assert.match(app, /gain\.gain\.value = muted \? 0 : 1/);
});

test('corridor arcs follow clipped vegetation, stop at 2 m and never wrap rows', () => {
	const entries = [0, 8, 9, 11, 13, 0].map((x, id) => ({ id, vegetationCells: [x] }));
	const cells = { nx: 12, mask: new Uint8Array(24).fill(1), entries };
	const links = () => E.corridor(cells, 0).links.map(e => e.id);
	assert.deepEqual(links(), [1, 4, 5]);
	cells.mask[1] = cells.mask[12] = 0;
	assert.deepEqual(links(), [5]);
});

test('only consecutive connected plantings climb the pentatonic scale', () => {
	const site = siteProject(50, 10);
	for (let i = 0; i < 7; i++) site.plantings.push(tree('t' + i, 'redbud', circle(3 + i * 4, 5, 2)));
	const cells = compute(site).proposed.cells;
	let previous;
	const notes = site.plantings.map(({ id }) => {
		previous = E.corridor(cells, id, previous);
		return previous.pitch;
	});
	assert.deepEqual(notes, [330, 370, 415, 494, 554, 660, 660]);
	assert.equal(E.corridor(cells, 't0', previous).chain, 1);
	assert.equal(E.corridor(cells, 't5').pitch, 330);
});

test('thermal lens warms sunlit pavement, fades over 4 m and never wraps rows', () => {
	const site = siteProject(40, 20);
	site.surfaces.push(surface('lot', 'asphalt', rect(20, 0, 20, 20)));
	const cells = compute(site).proposed.cells;
	const { values, meanC } = E.thermalLens(site, cells);
	const at = (x, y = 10) => values[(y * 4) * cells.nx + x * 4];
	close(at(30), 3.9, 1e-6);
	assert.deepEqual([0, 8, 15].map((x) => Math.round(at(x) * 1e6)), [0, 0, 0]);
	for (let x = 16; x < 24; x++) assert.ok(at(x) < at(x + 0.25), 'warmth must rise toward the lot at ' + x);
	close(meanC, values.reduce((sum, value) => sum + value, 0) / values.length, 1e-6);
	site.climate.season = 'leaf-off';
	site.climate.preset = 'custom';
	site.climate.netRadiationMJm2day = 10;
	close(E.thermalLens(site, cells).values[40 * cells.nx + 120], 1.95, 1e-6);
});

test('a tree cools the lens around it, warms no cell and stays inside the site', () => {
	const site = siteProject();
	site.site.boundary = { type: 'polygon', points: [[0, 0], [40000, 0], [0, 40000]].map(([x, y]) => ({ x, y })) };
	site.surfaces.push(surface('lot', 'asphalt', rect(0, 0, 40, 40)));
	const before = E.thermalLens(site, compute(site).proposed.cells);
	site.plantings.push(tree('oak', 'live-oak', circle(12, 12, 6), 'proposed', 'depave-plant'));
	const { cells } = compute(site).proposed;
	const after = E.thermalLens(site, cells);
	after.values.forEach((value, i) => {
		assert.equal(Number.isNaN(value), !cells.mask[i]);
		if (cells.mask[i]) assert.ok(value <= before.values[i] + 1e-6);
	});
	const center = 48 * cells.nx + 48;
	assert.ok(after.values[center] < -3 && after.values[center] >= -5);
	// 2 m past the crown is bare asphalt cooled only by its neighbor.
	assert.equal(cells.canopyCount[center + 32], 0);
	assert.ok(after.values[center + 32] < before.values[center + 32] - 0.5);
	assert.ok(after.meanC < before.meanC);
});

test('placement preview equals the full result once the planting is added', () => {
	const site = E.createDemoProject();
	const saved = E.stableStringify(site);
	for (const next of [
		tree('new', 'live-oak', circle(38, 22, 9), 'proposed', 'depave-plant'),
		tree('new', 'redbud', circle(30, 42, 4)),
		bed('new', [row('butterfly-milkweed', 1)], rect(40, 20, 6, 4), 'proposed', 'depave-plant'),
	]) {
		const preview = E.previewPlanting(site, next);
		const placed = compute({ ...site, plantings: [...site.plantings, next] }).proposed;
		assert.deepEqual(preview, placed);
		assert.deepEqual(E.corridor(preview.cells, 'new').links, E.corridor(placed.cells, 'new').links);
		assert.equal(E.stableStringify(site), saved);
	}
	assertInputError(() => E.previewPlanting(site, tree('new', 'redbud', circle(-5, 5, 4))));
});

test('Undo restores the exact plan before a placement and Redo brings it back', () => {
	const app = pageSource('src/app.js');
	const code = app.slice(app.indexOf('function pushHistory()'), app.indexOf('function commitCandidate('));
	const state = { project: E.createDemoProject(), undo: [], redo: [] };
	const [push, apply] = new Function('E', 'state', 'HISTORY_LIMIT', 'afterProjectChange', 'toast',
		code + 'return [pushHistory, applyHistory];')(E, state, 50, () => {}, () => {});
	const before = E.serializeProject(state.project);
	push();
	state.project = E.validateProject({ ...state.project, plantings: [...state.project.plantings, tree('new', 'redbud', circle(30, 42, 4))] });
	const after = E.serializeProject(state.project);
	apply(state.undo, state.redo);
	assert.equal(E.serializeProject(state.project), before);
	apply(state.undo, state.redo);
	assert.equal(E.serializeProject(state.project), before);
	apply(state.redo, state.undo);
	assert.equal(E.serializeProject(state.project), after);
});
