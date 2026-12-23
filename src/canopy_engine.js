/*
 * Leaf City canopy engine.
 * Pure deterministic domain logic. It holds the unit contract, the quarter-meter
 * raster, the scientific models, validation, the demo project, serialization, and
 * the export builders. It never reads the page, storage, the clock, randomness, or
 * the network, so one project always yields the same numbers and the same bytes.
 */
(function () {
  'use strict';

  const VERSION = '1.0.0';
  const CELL_MM = 250;
  const CELL_AREA_M2 = 0.0625;
  const MAX_LATTICE_CELLS = 1000000;
  const MAX_COORD_MM = 1000000;
  const MAX_FEATURE_MM = 500000;
  const MAX_BOUNDARY_MM = 250000;
  const MAX_TREE_CROWN_MM = 30000;
  const MAX_TREE_PIT_MM = 2500;
  const MIN_BOUNDARY_AREA_M2 = 25;
  const MAX_POLYGON_POINTS = 256;
  const MAX_POLYGON_VERTICES = 4096;
  const MAX_SURFACES = 500;
  const MAX_PLANTINGS = 500;
  const MAX_CUSTOM_SPECIES = 100;
  const MAX_IMPORT_BYTES = 2097152;
  const MAX_GENERIC_COST = 1000000000;
  const INITIAL_CROWN_FRACTION = 0.25;
  const SHARE_TOLERANCE = 0.000001;
  const SHARE_NORMALIZE_EPSILON = 1e-12;
  const TREE_PIT_DEFAULT_MM = 1000;
  const SHADE_CAP = 0.95;
  const LAI_CAP = 8;
  const LEAF_STORAGE_MM = 0.2;
  const OUTSIDE_CELL = 255;

  const SURFACE_TYPES = Object.freeze([
    'asphalt', 'bare-compacted', 'concrete', 'pavers', 'roof-dark', 'roof-generic',
    'roof-light', 'turf-fair', 'turf-good', 'turf-poor',
  ]);
  const CONVERSION_COVERS = Object.freeze(['open-space-good', 'brush-good', 'meadow']);
  const RASTER_COVER_KEYS = Object.freeze(SURFACE_TYPES.concat(CONVERSION_COVERS));
  const ROOF_COVERS = Object.freeze(['roof-dark', 'roof-light', 'roof-generic']);
  const ASPHALT = 'asphalt';
  const CONCRETE_PAVER_COVERS = Object.freeze(['concrete', 'pavers']);
  const SOIL_GROUPS = Object.freeze(['A', 'B', 'C', 'D']);
  const SITE_REGION_TAGS = Object.freeze([
    'na-east', 'na-central', 'na-southeast', 'na-south-central', 'custom-native',
  ]);
  const SPECIES_NATIVE_TAGS = Object.freeze(SITE_REGION_TAGS.concat(['na-widespread', 'custom-nonnative']));
  const LAYERS = Object.freeze(['canopy-tree', 'small-tree', 'shrub', 'forb-grass-bed']);
  const TREE_LAYERS = Object.freeze(['canopy-tree', 'small-tree']);
  const HABITS = Object.freeze(['deciduous', 'evergreen', 'herbaceous']);
  const WOODY_HABITS = Object.freeze(['deciduous', 'evergreen']);
  const PLANTING_KINDS = Object.freeze(['tree', 'shrub-mass', 'herb-bed']);
  const PHASES = Object.freeze(['baseline', 'proposed']);
  const GROUND_ACTIONS = Object.freeze(['none', 'plant-pervious', 'depave-plant']);
  const SEASONS = Object.freeze(['leaf-on', 'leaf-off']);
  const ANALYSIS_YEARS = Object.freeze([0, 1, 2, 3, 5, 10]);
  const BUDGET_YEARS = Object.freeze([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  const BUDGET_SNAPSHOT_YEARS = Object.freeze([0, 1, 2, 3, 5, 10]);
  const UNIT_MODES = Object.freeze(['metric', 'imperial']);
  const HYDROZONES = Object.freeze(['high', 'medium', 'low']);

  const COVER_INDEX = Object.freeze(Object.fromEntries(RASTER_COVER_KEYS.map((key, i) => [key, i])));
  const IMPLICIT_NAME = 'impervious';

  function isImperviousCover(coverKey) {
    return coverKey === 'asphalt' || coverKey === 'concrete' || coverKey === 'pavers' ||
      coverKey === 'roof-dark' || coverKey === 'roof-light' || coverKey === 'roof-generic';
  }
  function isRoofCover(coverKey) {
    return coverKey === 'roof-dark' || coverKey === 'roof-light' || coverKey === 'roof-generic';
  }
  function isTargetHardscapeCover(coverKey) {
    return isImperviousCover(coverKey);
  }

  // Raster cover key to NRCS curve-number row.
  const CN_ROW_FOR_COVER = Object.freeze({
    'roof-dark': IMPLICIT_NAME,
    'roof-light': IMPLICIT_NAME,
    'roof-generic': IMPLICIT_NAME,
    asphalt: IMPLICIT_NAME,
    concrete: IMPLICIT_NAME,
    pavers: IMPLICIT_NAME,
    'turf-poor': 'open-space-poor',
    'bare-compacted': 'open-space-poor',
    'turf-fair': 'open-space-fair',
    'turf-good': 'open-space-good',
    'open-space-good': 'open-space-good',
    'brush-good': 'brush-good',
    meadow: 'meadow',
  });

  // Raster cover key to FHWA Rational Method row.
  const RATIONAL_ROW_FOR_COVER = Object.freeze({
    'roof-dark': 'roof',
    'roof-light': 'roof',
    'roof-generic': 'roof',
    asphalt: 'asphalt-street',
    concrete: 'drives-walks',
    pavers: 'brick-pavers',
    'turf-good': 'heavy-soil-lawn',
    'turf-fair': 'heavy-soil-lawn',
    'turf-poor': 'heavy-soil-lawn',
    'bare-compacted': 'unimproved',
    'open-space-good': 'planted-open-space',
    'brush-good': 'planted-open-space',
    meadow: 'planted-open-space',
  });

  // Raster cover key to the ground evapotranspiration override key.
  const ET_KEY_FOR_COVER = Object.freeze({
    'roof-dark': IMPLICIT_NAME,
    'roof-light': IMPLICIT_NAME,
    'roof-generic': IMPLICIT_NAME,
    asphalt: IMPLICIT_NAME,
    concrete: IMPLICIT_NAME,
    pavers: IMPLICIT_NAME,
    'turf-good': 'turf-good',
    'turf-fair': 'turf-fair',
    'turf-poor': 'turf-poor',
    'bare-compacted': 'bare-compacted',
    'open-space-good': 'open-space-good',
    'brush-good': 'open-space-good',
    meadow: 'open-space-good',
  });

  const CN_TABLE = Object.freeze({
    impervious: Object.freeze({ A: 98, B: 98, C: 98, D: 98 }),
    'open-space-poor': Object.freeze({ A: 68, B: 79, C: 86, D: 89 }),
    'open-space-fair': Object.freeze({ A: 49, B: 69, C: 79, D: 84 }),
    'open-space-good': Object.freeze({ A: 39, B: 61, C: 74, D: 80 }),
    meadow: Object.freeze({ A: 30, B: 58, C: 71, D: 78 }),
    'brush-poor': Object.freeze({ A: 48, B: 67, C: 77, D: 83 }),
    'brush-fair': Object.freeze({ A: 35, B: 56, C: 70, D: 77 }),
    'brush-good': Object.freeze({ A: 30, B: 48, C: 65, D: 73 }),
    'woods-poor': Object.freeze({ A: 45, B: 66, C: 77, D: 83 }),
    'woods-fair': Object.freeze({ A: 36, B: 60, C: 73, D: 79 }),
    'woods-good': Object.freeze({ A: 30, B: 55, C: 70, D: 77 }),
  });

  const RATIONAL_C_TABLE = Object.freeze({
    'asphalt-street': 0.825,
    'brick-pavers': 0.775,
    'drives-walks': 0.800,
    roof: 0.850,
    'planted-open-space': 0.175,
    unimproved: 0.200,
    'heavy-soil-lawn': 0.200,
  });

  const MATERIALS = Object.freeze({
    asphalt: 0.90,
    concrete: 0.65,
    pavers: 0.75,
    'roof-dark': 0.85,
    'roof-light': 0.45,
    'roof-generic': 0.75,
  });

  const GROUND_ET_COEFFICIENTS = Object.freeze({
    'turf-good': 0.80,
    'turf-fair': 0.75,
    'turf-poor': 0.65,
    'bare-compacted': 0.15,
    'open-space-good': 0.75,
    impervious: 0.00,
  });

  const SEASONAL_FACTORS = Object.freeze({
    deciduous: Object.freeze({ leafOn: 1, leafOff: 0.25 }),
    evergreen: Object.freeze({ leafOn: 1, leafOff: 0.85 }),
    herbaceous: Object.freeze({ leafOn: 1, leafOff: 0.15 }),
  });

  const SHADE_SEASONAL_MULTIPLIERS = Object.freeze({ deciduous: 0.35, evergreen: 0.90, herbaceous: 0 });
  const INTERCEPTION_LEAF_FRACTIONS = Object.freeze({ deciduous: 0.20, evergreen: 0.90, herbaceous: 0 });

  const BUDGET_DEFAULTS = deepFreeze({
    layerDefaults: {
      'canopy-tree': { maturityYears: 7, maintenanceHoursPerUnitYear: 0.75, firstYearLossFraction: 0.10, annualLossFraction: 0.02 },
      'small-tree': { maturityYears: 5, maintenanceHoursPerUnitYear: 0.50, firstYearLossFraction: 0.10, annualLossFraction: 0.02 },
      shrub: { maturityYears: 4, maintenanceHoursPerUnitYear: 0.12, firstYearLossFraction: 0.12, annualLossFraction: 0.03 },
      'forb-grass-bed': { maturityYears: 2, maintenanceHoursPerUnitYear: 0.10, firstYearLossFraction: 0.15, annualLossFraction: 0.05 },
    },
    establishmentWaterMultipliers: [1.2, 1.1, 1],
    establishmentLaborMultipliers: [1.5, 1.25, 1],
    initialCrownFraction: INITIAL_CROWN_FRACTION,
    hydrozoneHighKc: 0.70,
    hydrozoneMediumKc: 0.55,
  });

  const CLIMATE_PRESETS = deepFreeze({
    'hot-humid': { tmaxC: 34, tminC: 22, rhmaxPct: 85, rhminPct: 35, windMps: 2, netRadiationMJm2day: 20, elevationM: 15 },
    'hot-dry': { tmaxC: 38, tminC: 20, rhmaxPct: 35, rhminPct: 10, windMps: 3, netRadiationMJm2day: 24, elevationM: 300 },
    'mild-humid': { tmaxC: 27, tminC: 17, rhmaxPct: 90, rhminPct: 55, windMps: 2, netRadiationMJm2day: 16, elevationM: 20 },
    'cool-bright': { tmaxC: 21, tminC: 10, rhmaxPct: 85, rhminPct: 50, windMps: 2.5, netRadiationMJm2day: 11, elevationM: 100 },
  });

  const STORM_PRESETS = deepFreeze({
    'small-steady-rain': { rainfallMm: 10, intensityMmPerHour: 5, durationHours: 2 },
    'long-rain': { rainfallMm: 30, intensityMmPerHour: 5, durationHours: 6 },
    'design-storm': { rainfallMm: 75, intensityMmPerHour: 25, durationHours: 3 },
    cloudburst: { rainfallMm: 50, intensityMmPerHour: 50, durationHours: 1 },
  });

  const CLIMATE_PRESET_KEYS = Object.freeze(['tmaxC', 'tminC', 'rhmaxPct', 'rhminPct', 'windMps', 'netRadiationMJm2day', 'elevationM']);
  const STORM_PRESET_KEYS = Object.freeze(['rainfallMm', 'intensityMmPerHour', 'durationHours']);

  const CLIMATE_DEFAULT_ID = 'hot-humid';
  const STORM_DEFAULT_ID = 'design-storm';

  // ---------------------------------------------------------------------------------------------
  // Generic helpers
  // ---------------------------------------------------------------------------------------------

  function deepFreeze(value) {
    if (value === null || typeof value !== 'object') return value;
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length; i += 1) deepFreeze(value[keys[i]]);
    return Object.freeze(value);
  }

  function clamp(value, low, high) {
    return Math.min(high, Math.max(low, value));
  }

  function roundHalfAwayFromZero(value) {
    const abs = Math.abs(value);
    if (abs > 4503599627370496) return value;
    const rounded = Math.floor(abs + 0.5);
    return value < 0 || Object.is(value, -0) ? -rounded : rounded;
  }

  function decimalsOf(increment) {
    const text = String(increment);
    const dot = text.indexOf('.');
    return dot === -1 ? 0 : text.length - dot - 1;
  }

  function trimFixed(text) {
    if (text.indexOf('.') === -1) return text;
    let end = text.length;
    while (end > 0 && text.charAt(end - 1) === '0') end -= 1;
    if (text.charAt(end - 1) === '.') end -= 1;
    return text.slice(0, end);
  }

  // Rounds half away from zero at a display increment, then drops trailing zeros.
  function formatNumber(value, increment) {
    if (value === null || value === undefined || !Number.isFinite(value)) return 'not applicable';
    let text = trimFixed(Number(value).toFixed(decimalsOf(increment)));
    if (text === '-0') text = '0';
    return text;
  }

  // Export precision: twelve fixed decimals, trailing zeros trimmed, no exponent.
  function formatExportNumber(value) {
    if (value === null || value === undefined) return '';
    let text = trimFixed(Number(value).toFixed(12));
    if (text === '-0' || text === '') text = '0';
    return text;
  }

  function bytesCompare(a, b) {
    if (a < b) return -1;
    if (a > b) return 1;
    return 0;
  }

  function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }

  function isPlainObject(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  }

  // ---------------------------------------------------------------------------------------------
  // Unit contract
  // ---------------------------------------------------------------------------------------------

  const units = deepFreeze({
    mmPerFoot: 304.8,
    mmPerInch: 25.4,
    mPerMph: 0.44704,
    litersPerUsGallon: 3.785411784,
    m3PerCubicFoot: 0.028316846592,
    m2PerSquareFoot: 0.09290304,
    litersPerM3: 1000,
    celsiusToFahrenheit(celsius) { return celsius * 9 / 5 + 32; },
    fahrenheitToCelsius(fahrenheit) { return (fahrenheit - 32) * 5 / 9; },
    feetToMm(feet) { return roundHalfAwayFromZero(feet * 304.8); },
    mmToFeet(mm) { return mm / 304.8; },
    inchesToMm(inches) { return inches * 25.4; },
    mmToInches(mm) { return mm / 25.4; },
    mphToMps(mph) { return mph * 0.44704; },
    mpsToMph(mps) { return mps / 0.44704; },
    gallonsToLiters(gallons) { return gallons * 3.785411784; },
    litersToGallons(liters) { return liters / 3.785411784; },
    cubicFeetToM3(cubicFeet) { return cubicFeet * 0.028316846592; },
    m3ToCubicFeet(m3) { return m3 / 0.028316846592; },
    squareFeetToM2(squareFeet) { return squareFeet * 0.09290304; },
    m2ToSquareFeet(m2) { return m2 / 0.09290304; },
  });

  // ---------------------------------------------------------------------------------------------
  // Species library
  // ---------------------------------------------------------------------------------------------

  const SPECIES_ROWS = [
    { id: 'live-oak', scientificName: 'Quercus virginiana', layer: 'canopy-tree', habit: 'evergreen', matureCrownDiameterM: 18, crownHeightM: 9, defaultLAI: 4.6, shadeInterception: 0.85, kcMid: 0.72, bloomMonths: [3, 4], pollinatorValue: 0.25, nativeTags: ['na-southeast', 'na-south-central'] },
    { id: 'red-maple', scientificName: 'Acer rubrum', layer: 'canopy-tree', habit: 'deciduous', matureCrownDiameterM: 15, crownHeightM: 8, defaultLAI: 4.4, shadeInterception: 0.84, kcMid: 0.72, bloomMonths: [2, 3, 4], pollinatorValue: 0.35, nativeTags: ['na-east', 'na-central', 'na-southeast', 'na-south-central'] },
    { id: 'redbud', scientificName: 'Cercis canadensis', layer: 'small-tree', habit: 'deciduous', matureCrownDiameterM: 8, crownHeightM: 4, defaultLAI: 3.6, shadeInterception: 0.78, kcMid: 0.68, bloomMonths: [3, 4], pollinatorValue: 0.85, nativeTags: ['na-east', 'na-central', 'na-southeast', 'na-south-central'] },
    { id: 'serviceberry', scientificName: 'Amelanchier arborea', layer: 'small-tree', habit: 'deciduous', matureCrownDiameterM: 6, crownHeightM: 3.5, defaultLAI: 3.4, shadeInterception: 0.75, kcMid: 0.68, bloomMonths: [3, 4], pollinatorValue: 0.90, nativeTags: ['na-east', 'na-central', 'na-southeast', 'na-south-central'] },
    { id: 'eastern-red-cedar', scientificName: 'Juniperus virginiana', layer: 'canopy-tree', habit: 'evergreen', matureCrownDiameterM: 6, crownHeightM: 6, defaultLAI: 5.2, shadeInterception: 0.88, kcMid: 0.62, bloomMonths: [], pollinatorValue: 0.15, nativeTags: ['na-east', 'na-central', 'na-southeast', 'na-south-central'] },
    { id: 'yaupon', scientificName: 'Ilex vomitoria', layer: 'shrub', habit: 'evergreen', matureCrownDiameterM: 3, crownHeightM: 2, defaultLAI: 2.8, shadeInterception: 0.80, kcMid: 0.58, bloomMonths: [3, 4], pollinatorValue: 0.55, nativeTags: ['na-southeast', 'na-south-central'] },
    { id: 'beautyberry', scientificName: 'Callicarpa americana', layer: 'shrub', habit: 'deciduous', matureCrownDiameterM: 2, crownHeightM: 1.5, defaultLAI: 2.2, shadeInterception: 0.68, kcMid: 0.58, bloomMonths: [6, 7, 8], pollinatorValue: 0.65, nativeTags: ['na-southeast', 'na-south-central'] },
    { id: 'butterfly-milkweed', scientificName: 'Asclepias tuberosa', layer: 'forb-grass-bed', habit: 'herbaceous', matureCrownDiameterM: 0.5, crownHeightM: 0.7, defaultLAI: 1.6, shadeInterception: 0.25, kcMid: 0.62, bloomMonths: [5, 6, 7, 8], pollinatorValue: 0.95, nativeTags: ['na-widespread', 'na-east', 'na-central'] },
    { id: 'purple-coneflower', scientificName: 'Echinacea purpurea', layer: 'forb-grass-bed', habit: 'herbaceous', matureCrownDiameterM: 0.6, crownHeightM: 0.9, defaultLAI: 1.7, shadeInterception: 0.25, kcMid: 0.65, bloomMonths: [5, 6, 7, 8, 9], pollinatorValue: 0.90, nativeTags: ['na-central', 'na-east', 'na-southeast', 'na-south-central'] },
    { id: 'black-eyed-susan', scientificName: 'Rudbeckia hirta', layer: 'forb-grass-bed', habit: 'herbaceous', matureCrownDiameterM: 0.5, crownHeightM: 0.8, defaultLAI: 1.6, shadeInterception: 0.25, kcMid: 0.65, bloomMonths: [6, 7, 8, 9], pollinatorValue: 0.85, nativeTags: ['na-widespread'] },
    { id: 'wild-bergamot', scientificName: 'Monarda fistulosa', layer: 'forb-grass-bed', habit: 'herbaceous', matureCrownDiameterM: 0.6, crownHeightM: 1.0, defaultLAI: 1.8, shadeInterception: 0.25, kcMid: 0.68, bloomMonths: [5, 6, 7, 8], pollinatorValue: 0.95, nativeTags: ['na-widespread'] },
    { id: 'little-bluestem', scientificName: 'Schizachyrium scoparium', layer: 'forb-grass-bed', habit: 'herbaceous', matureCrownDiameterM: 0.5, crownHeightM: 0.9, defaultLAI: 1.4, shadeInterception: 0.15, kcMid: 0.52, bloomMonths: [8, 9, 10], pollinatorValue: 0.45, nativeTags: ['na-widespread'] },
    { id: 'goldenrod', scientificName: 'Solidago nemoralis', layer: 'forb-grass-bed', habit: 'herbaceous', matureCrownDiameterM: 0.5, crownHeightM: 0.8, defaultLAI: 1.6, shadeInterception: 0.20, kcMid: 0.60, bloomMonths: [8, 9, 10], pollinatorValue: 0.90, nativeTags: ['na-widespread', 'na-east', 'na-central'] },
  ];

  function buildSpeciesRecord(row) {
    return {
      id: row.id,
      commonName: row.id.replace(/-/g, ' '),
      scientificName: row.scientificName,
      layer: row.layer,
      habit: row.habit,
      matureCrownDiameterM: row.matureCrownDiameterM,
      crownHeightM: row.crownHeightM,
      defaultLAI: row.defaultLAI,
      shadeInterception: row.shadeInterception,
      kcMid: row.kcMid,
      bloomMonths: row.bloomMonths.slice(),
      pollinatorValue: row.pollinatorValue,
      nativeTags: row.nativeTags.slice().sort(bytesCompare),
      installationCostPerUnit: 0,
      maturityYears: null,
      maintenanceHoursPerUnitYear: null,
      firstYearLossFraction: null,
      annualLossFraction: null,
    };
  }

  const SPECIES = deepFreeze(SPECIES_ROWS.map(buildSpeciesRecord));
  const SPECIES_BY_ID = deepFreeze(Object.fromEntries(SPECIES.map((record) => [record.id, record])));

  // ---------------------------------------------------------------------------------------------
  // Deterministic serialization
  // ---------------------------------------------------------------------------------------------

  function assertStableValue(value, ancestors) {
    const type = typeof value;
    if (value === null || type === 'boolean' || type === 'string') return;
    if (type === 'number') {
      if (!Number.isFinite(value)) throw new TypeError('Nonfinite numbers cannot be serialized');
      return;
    }
    if (type === 'undefined' || type === 'function' || type === 'symbol' || type === 'bigint') {
      throw new TypeError('Value of type ' + type + ' cannot be serialized');
    }
    if (!Array.isArray(value) && !isPlainObject(value)) throw new TypeError('Only plain data can be serialized');
    if (ancestors.has(value)) throw new TypeError('Cyclic structures cannot be serialized');
    ancestors.add(value);
    const keys = Array.isArray(value) ? value : Object.keys(value);
    for (let i = 0; i < keys.length; i += 1) {
      assertStableValue(Array.isArray(value) ? keys[i] : value[keys[i]], ancestors);
    }
    ancestors.delete(value);
  }

  function sortStableKeys(value) {
    if (Array.isArray(value)) return value.map(sortStableKeys);
    if (isPlainObject(value)) {
      const out = {};
      const keys = Object.keys(value).sort(bytesCompare);
      for (let i = 0; i < keys.length; i += 1) out[keys[i]] = sortStableKeys(value[keys[i]]);
      return out;
    }
    return value;
  }

  function stableStringify(value) {
    assertStableValue(value, new Set());
    return JSON.stringify(sortStableKeys(value), null, 2);
  }

  // ---------------------------------------------------------------------------------------------
  // Pure science helpers
  // ---------------------------------------------------------------------------------------------

  function saturatedVaporPressureKpa(tempC) {
    return 0.6108 * Math.exp((17.27 * tempC) / (tempC + 237.3));
  }

  // FAO-56 Penman-Monteith reference evapotranspiration for a daily time step.
  function computeReferenceEvapotranspiration(climate) {
    const svpMax = saturatedVaporPressureKpa(climate.tmaxC);
    const svpMin = saturatedVaporPressureKpa(climate.tminC);
    const tmeanC = (climate.tmaxC + climate.tminC) / 2;
    const esKpa = (svpMax + svpMin) / 2;
    const eaKpa = (svpMin * climate.rhmaxPct / 100 + svpMax * climate.rhminPct / 100) / 2;
    const deltaKpaC = 4098 * saturatedVaporPressureKpa(tmeanC) / (tmeanC + 237.3) ** 2;
    const pressureKpa = 101.3 * ((293 - 0.0065 * climate.elevationM) / 293) ** 5.26;
    const gammaKpaC = 0.000665 * pressureKpa;
    const soilHeatFlux = 0;
    const et0MmDay = (0.408 * deltaKpaC * (climate.netRadiationMJm2day - soilHeatFlux) +
      gammaKpaC * (900 / (tmeanC + 273)) * climate.windMps * (esKpa - eaKpa)) /
      (deltaKpaC + gammaKpaC * (1 + 0.34 * climate.windMps));
    return {
      et0MmDay,
      tmeanC,
      esKpa,
      eaKpa,
      vaporPressureDeficitKpa: esKpa - eaKpa,
      deltaKpaC,
      pressureKpa,
      gammaKpaC,
    };
  }

  function growthFraction(year, maturityYears) {
    if (year >= maturityYears) return 1;
    return INITIAL_CROWN_FRACTION + (1 - INITIAL_CROWN_FRACTION) *
      (1 - Math.exp(-3 * year / maturityYears)) / (1 - Math.exp(-3));
  }

  // Nowak 1996 open-grown deciduous leaf-area regression, with its published bias correction.
  function estimateNowakLeafArea(input) {
    const crownHeightM = input.crownHeightM;
    const crownDiameterM = input.crownDiameterM;
    const defaultLAI = input.defaultLAI;
    const crownProjectionM2 = Math.PI * (crownDiameterM / 2) ** 2;
    const crownSurfaceM2 = Math.PI * crownDiameterM * (crownHeightM + crownDiameterM) / 2;
    const ratio = crownHeightM / crownDiameterM;
    const inScope = input.habit === 'deciduous' && TREE_LAYERS.includes(input.layer) &&
      crownHeightM >= 1 && crownHeightM <= 12 && crownDiameterM >= 1 && crownDiameterM <= 14 &&
      ratio >= 0.5 && ratio <= 2;
    if (!inScope) {
      const fallback = defaultLAI * crownProjectionM2;
      return {
        method: 'default LAI',
        inScope: false,
        crownSurfaceM2,
        crownProjectionM2,
        leafAreaRawM2: fallback,
        leafAreaM2: fallback,
        lai: defaultLAI,
      };
    }
    const lnY = -4.3309 + 0.2942 * crownHeightM + 0.7312 * crownDiameterM + 5.7217 * input.shadeInterception - 0.0148 * crownSurfaceM2;
    const leafAreaRawM2 = Math.exp(lnY);
    const leafAreaM2 = Math.exp(lnY + 0.2317 / 2);
    return {
      method: 'Nowak 1996 regression',
      inScope: true,
      crownSurfaceM2,
      crownProjectionM2,
      leafAreaRawM2,
      leafAreaM2,
      lai: leafAreaM2 / crownProjectionM2,
    };
  }

  function seasonalFactorForHabit(habit, season, modelOverrides) {
    if (season === 'leaf-on') return 1;
    const overrides = modelOverrides ? modelOverrides.seasonalFactorByHabit : undefined;
    if (overrides && hasOwn(overrides, habit)) return overrides[habit];
    return SEASONAL_FACTORS[habit].leafOff;
  }

  function shadeMultiplierForHabit(habit, season, modelOverrides) {
    if (season === 'leaf-on') return 1;
    const overrides = modelOverrides ? modelOverrides.leafOffShadeMultiplierByHabit : undefined;
    if (overrides && hasOwn(overrides, habit)) return overrides[habit];
    return SHADE_SEASONAL_MULTIPLIERS[habit];
  }

  function leafFractionForHabit(habit, season, modelOverrides) {
    if (season === 'leaf-on') return 1;
    const overrides = modelOverrides ? modelOverrides.leafOffLeafFractionByHabit : undefined;
    if (overrides && hasOwn(overrides, habit)) return overrides[habit];
    return INTERCEPTION_LEAF_FRACTIONS[habit];
  }

  function resolveSpeciesDefaults(species) {
    const defaults = BUDGET_DEFAULTS.layerDefaults[species.layer];
    return {
      maturityYears: species.maturityYears === null ? defaults.maturityYears : species.maturityYears,
      maintenanceHoursPerUnitYear: species.maintenanceHoursPerUnitYear === null ? defaults.maintenanceHoursPerUnitYear : species.maintenanceHoursPerUnitYear,
      firstYearLossFraction: species.firstYearLossFraction === null ? defaults.firstYearLossFraction : species.firstYearLossFraction,
      annualLossFraction: species.annualLossFraction === null ? defaults.annualLossFraction : species.annualLossFraction,
    };
  }

  // Share-weighted planting properties. Rows are visited in their stored order.
  function effectiveSpeciesProperties(speciesMix, speciesById, season, modelOverrides) {
    let effectiveKc = 0;
    let effectiveLAI = 0;
    let effectiveShadeInterception = 0;
    let effectiveShadeSeasonal = 0;
    let effectiveKcSeasonal = 0;
    let effectiveLAISeasonal = 0;
    let effectiveMaintenanceHoursPerUnitYear = 0;
    let effectiveFirstYearLossFraction = 0;
    let effectiveAnnualLossFraction = 0;
    let effectiveInstallationCostPerUnit = 0;
    for (let i = 0; i < speciesMix.length; i += 1) {
      const row = speciesMix[i];
      const species = speciesById[row.speciesId];
      const share = row.share;
      const resolved = resolveSpeciesDefaults(species);
      effectiveKc += share * species.kcMid;
      effectiveLAI += share * species.defaultLAI;
      effectiveShadeInterception += share * species.shadeInterception;
      effectiveShadeSeasonal += share * species.shadeInterception * shadeMultiplierForHabit(species.habit, season, modelOverrides);
      effectiveKcSeasonal += share * species.kcMid * seasonalFactorForHabit(species.habit, season, modelOverrides);
      effectiveLAISeasonal += share * species.defaultLAI * leafFractionForHabit(species.habit, season, modelOverrides);
      effectiveMaintenanceHoursPerUnitYear += share * resolved.maintenanceHoursPerUnitYear;
      effectiveFirstYearLossFraction += share * resolved.firstYearLossFraction;
      effectiveAnnualLossFraction += share * resolved.annualLossFraction;
      effectiveInstallationCostPerUnit += share * species.installationCostPerUnit;
    }
    return {
      effectiveKc,
      effectiveLAI,
      effectiveShadeInterception,
      effectiveShadeSeasonal,
      effectiveKcSeasonal,
      effectiveLAISeasonal,
      effectiveMaintenanceHoursPerUnitYear,
      effectiveFirstYearLossFraction,
      effectiveAnnualLossFraction,
      effectiveInstallationCostPerUnit,
    };
  }

  function combineShadeInterception(shadeValues) {
    let transmission = 1;
    for (let i = 0; i < shadeValues.length; i += 1) {
      transmission *= 1 - Math.min(SHADE_CAP, shadeValues[i]);
    }
    return Math.min(SHADE_CAP, 1 - transmission);
  }

  function absorptanceForSurface(surfaceType, modelOverrides) {
    const overrides = modelOverrides ? modelOverrides.materialAbsorptanceBySurfaceType : undefined;
    if (overrides && hasOwn(overrides, surfaceType)) return overrides[surfaceType];
    return MATERIALS[surfaceType];
  }

  function solarFactorForRadiation(netRadiationMJm2day) {
    return clamp(Math.max(0, netRadiationMJm2day) / 20, 0, 1.1);
  }

  // Surface-shade screening credit for one hardscape or roof cell under one canopy.
  function estimateSurfaceCooling(input) {
    const alpha = absorptanceForSurface(input.surfaceType, input.modelOverrides);
    const materialFactor = Math.min(1, alpha / 0.90);
    const solarFactor = solarFactorForRadiation(input.netRadiationMJm2day);
    const effectiveShade = Math.min(SHADE_CAP, input.shadeInterception);
    const surfaceDeltaC = Math.min(25, 25 * effectiveShade * materialFactor * solarFactor);
    return { surfaceDeltaC, alpha, materialFactor, solarFactor };
  }

  function estimateAirTemperatureBenefit(input) {
    const effectiveVegetationAreaM2 = input.canopyUnionAreaM2 + 0.5 * input.lowVegetationOnlyAreaM2;
    const cover = Math.min(1, effectiveVegetationAreaM2 / input.rasterSiteAreaM2);
    const coverageTerm = Math.min(1, cover / 0.60);
    const climateTerm = clamp(input.et0Demand / 5, 0, 1.2);
    const centralC = Math.min(5, 5 * coverageTerm * climateTerm);
    return {
      effectiveVegetationAreaM2,
      lowC: centralC * 0.6,
      centralC,
      highC: Math.min(5, centralC * 1.4),
    };
  }

  function scsAbstractionInches(curveNumber) {
    const sIn = 1000 / curveNumber - 10;
    return { sIn, iaIn: 0.2 * sIn };
  }

  // NRCS runoff equation, evaluated in inches and returned in millimeters.
  function scsRunoffDepthMm(rainfallMm, curveNumber) {
    const pIn = rainfallMm / 25.4;
    const abstraction = scsAbstractionInches(curveNumber);
    if (pIn <= abstraction.iaIn) return 0;
    const excess = pIn - abstraction.iaIn;
    return (excess ** 2 / (excess + abstraction.sIn)) * 25.4;
  }

  function lookupCurveNumber(coverKey, soilGroup) {
    return CN_TABLE[coverKey][soilGroup];
  }

  function weightedMean(entries) {
    let numerator = 0;
    let weight = 0;
    for (let i = 0; i < entries.length; i += 1) {
      numerator += entries[i].value * entries[i].weight;
      weight += entries[i].weight;
    }
    return numerator / weight;
  }

  function rationalPeakFlowM3s(cComposite, intensityMmPerHour, areaHectares) {
    return cComposite * intensityMmPerHour * areaHectares / 360;
  }

  function interceptionForCell(input) {
    const k = input.hasTree ? 0.7 : 0.3;
    const canopyFraction = 1 - Math.exp(-k * input.cellLAI);
    const inCanopyMm = input.rainfallMm * canopyFraction;
    const interceptionMm = Math.min(inCanopyMm, LEAF_STORAGE_MM * input.cellLAI);
    return {
      canopyFraction,
      inCanopyMm,
      interceptionMm,
      interceptionL: interceptionMm * CELL_AREA_M2,
    };
  }

  function isNativeForRegion(species, regionTag) {
    if (regionTag === 'custom-native') return species.nativeTags.includes('custom-native');
    if (species.nativeTags.includes(regionTag)) return true;
    return species.nativeTags.includes('na-widespread') && regionTag.slice(0, 3) === 'na-';
  }

  function hydrozoneForKc(kc) {
    if (kc >= BUDGET_DEFAULTS.hydrozoneHighKc) return 'high';
    if (kc >= BUDGET_DEFAULTS.hydrozoneMediumKc) return 'medium';
    return 'low';
  }

  function computeDiversityComponents(speciesAreas, speciesById, regionTag) {
    const combined = new Map();
    for (let i = 0; i < speciesAreas.length; i += 1) {
      const row = speciesAreas[i];
      const previous = combined.get(row.speciesId);
      combined.set(row.speciesId, (previous || 0) + row.areaM2);
    }
    const ids = Array.from(combined.keys()).filter((id) => combined.get(id) > 0).sort(bytesCompare);
    let totalPlantedArea = 0;
    let nativeArea = 0;
    const proportions = [];
    for (let i = 0; i < ids.length; i += 1) {
      const area = combined.get(ids[i]);
      totalPlantedArea += area;
      if (isNativeForRegion(speciesById[ids[i]], regionTag)) nativeArea += area;
      proportions.push(area);
    }
    const richness = ids.length;
    if (!(totalPlantedArea > 0)) {
      return zeroDiversity();
    }
    let positiveTerms = 0;
    let pollinatorScore = 0;
    const bloomMonths = new Set();
    const layers = new Set();
    for (let i = 0; i < ids.length; i += 1) {
      const proportion = proportions[i] / totalPlantedArea;
      positiveTerms += proportion * Math.log(proportion);
      // Non-diluting: the best pollinator value among represented species.
      pollinatorScore = Math.max(pollinatorScore, speciesById[ids[i]].pollinatorValue);
      const months = speciesById[ids[i]].bloomMonths;
      for (let m = 0; m < months.length; m += 1) bloomMonths.add(months[m]);
      layers.add(speciesById[ids[i]].layer);
    }
    const shannon = positiveTerms === 0 ? 0 : -1 * positiveTerms;
    const richnessScore = Math.min(1, richness / 8);
    const evennessScore = richness > 1 ? shannon / Math.log(richness) : 0;
    const nativeShare = nativeArea / totalPlantedArea;
    const bloomContinuity = bloomMonths.size / 12;
    const layerScore = layers.size / 4;
    // Area-weighted evenness is reported but excluded from the score so adding native
    // canopy strata never penalizes the total below the same plan without those strata.
    const score = 100 * (0.30 * richnessScore + 0.20 * nativeShare +
      0.15 * bloomContinuity + 0.20 * layerScore + 0.15 * pollinatorScore);
    return {
      richness,
      shannon,
      richnessScore,
      evennessScore,
      nativeShare,
      bloomContinuity,
      representedLayers: layers.size,
      layerScore,
      pollinatorScore,
      score,
    };
  }

  function zeroDiversity() {
    return {
      richness: 0,
      shannon: 0,
      richnessScore: 0,
      evennessScore: 0,
      nativeShare: 0,
      bloomContinuity: 0,
      representedLayers: 0,
      layerScore: 0,
      pollinatorScore: 0,
      score: 0,
    };
  }

  function survivalRatio(year, firstYearLossFraction, annualLossFraction) {
    if (year === 0) return 1;
    return (1 - firstYearLossFraction) * (1 - annualLossFraction) ** (year - 1);
  }

  function establishmentWaterMultiplier(year, multipliers) {
    return year <= 2 ? multipliers[year] : multipliers[2];
  }

  function establishmentLaborMultiplier(year, multipliers) {
    return year <= 2 ? multipliers[year] : multipliers[2];
  }

  function evapotranspirationLitersPerDay(et0DemandMmDay, coefficient, areaM2) {
    return Math.max(0, et0DemandMmDay) * coefficient * areaM2;
  }

  function latentEnergyKwhDay(litersPerDay) {
    return litersPerDay * 2.45 / 3.6;
  }

  // Growing-season irrigation demand for one hydrozone in one year.
  function zoneWaterDemand(input) {
    const dailyDemandDepthMm = input.et0DemandMmDay * input.zoneKcSeasonal;
    const seasonalDemandDepthMm = dailyDemandDepthMm * input.growingSeasonDays;
    const effectiveRainDepthMm = input.seasonalRainfallMm * input.effectiveRainFraction;
    const deficitDepthMm = Math.max(0, seasonalDemandDepthMm - effectiveRainDepthMm);
    const proposedArea = input.proposedIrrigatedAreaM2 || 0;
    const existingArea = input.existingIrrigatedAreaM2 || 0;
    const rawDeficitVolumeL = deficitDepthMm * (proposedArea + existingArea);
    const adjustedIrrigationVolumeL = deficitDepthMm *
      (proposedArea * input.establishmentWaterMultiplier + existingArea) / input.irrigationEfficiency;
    return {
      dailyDemandDepthMm,
      seasonalDemandDepthMm,
      effectiveRainDepthMm,
      deficitDepthMm,
      rawDeficitVolumeL,
      adjustedIrrigationVolumeL,
    };
  }

  // Water, labor, replacement, and total generic cost units for each annual row.
  function computeCostSchedule(annualRows, installationCostUnits, waterCostPerM3, laborRatePerHour) {
    let tenYearCostUnits = 0;
    const years = annualRows.map((row) => {
      const waterCostUnits = row.irrigationDeficitL / 1000 * waterCostPerM3;
      const laborCostUnits = row.maintenanceHours * laborRatePerHour;
      const replacementCostUnits = row.replacementCostUnits || 0;
      const annualCostUnits = waterCostUnits + laborCostUnits + replacementCostUnits;
      const totalCostUnits = row.year === 0 ? annualCostUnits + installationCostUnits : annualCostUnits;
      if (row.year <= 9) tenYearCostUnits += totalCostUnits;
      return {
        year: row.year,
        waterCostUnits,
        laborCostUnits,
        replacementCostUnits,
        annualCostUnits,
        totalCostUnits,
      };
    });
    return { years, tenYearCostUnits };
  }

  // ---------------------------------------------------------------------------------------------
  // Lattice geometry. Cell centers sit at (250i + 125, 250j + 125) millimeters, so every
  // inclusion test is an exact integer comparison.
  // ---------------------------------------------------------------------------------------------

  function firstCenterAtOrAfter(mm) {
    return Math.ceil((mm - 125) / CELL_MM);
  }

  function lastCenterAtOrBefore(mm) {
    return Math.floor((mm - 125) / CELL_MM);
  }

  function isqrtFloor(value) {
    let root = Math.floor(Math.sqrt(value));
    while (root * root > value) root -= 1;
    while ((root + 1) * (root + 1) <= value) root += 1;
    return root;
  }

  function shapeBounds(shape) {
    if (shape.type === 'rect') {
      return { minX: shape.x, minY: shape.y, maxX: shape.x + shape.w, maxY: shape.y + shape.h };
    }
    if (shape.type === 'circle') {
      return { minX: shape.cx - shape.r, minY: shape.cy - shape.r, maxX: shape.cx + shape.r, maxY: shape.cy + shape.r };
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < shape.points.length; i += 1) {
      const point = shape.points[i];
      if (point.x < minX) minX = point.x;
      if (point.x > maxX) maxX = point.x;
      if (point.y < minY) minY = point.y;
      if (point.y > maxY) maxY = point.y;
    }
    return { minX, minY, maxX, maxY };
  }

  function shapeLatticeRows(shape) {
    const bounds = shapeBounds(shape);
    return {
      i0: firstCenterAtOrAfter(bounds.minX),
      i1: lastCenterAtOrBefore(bounds.maxX),
      j0: firstCenterAtOrAfter(bounds.minY),
      j1: lastCenterAtOrBefore(bounds.maxY),
    };
  }

  // Largest integer strictly below numerator / denominator, for integer operands.
  function supBelowQuotient(numerator, denominator) {
    const quotient = Math.trunc(numerator / denominator);
    const remainder = numerator - denominator * quotient;
    if (remainder === 0) return quotient - 1;
    return (numerator < 0) !== (denominator < 0) ? quotient - 1 : quotient;
  }

  function mergeRanges(ranges) {
    if (ranges.length <= 1) return ranges;
    ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const merged = [];
    for (let i = 0; i < ranges.length; i += 1) {
      const last = merged[merged.length - 1];
      if (last && ranges[i][0] <= last[1] + 1) {
        if (ranges[i][1] > last[1]) last[1] = ranges[i][1];
      } else {
        merged.push([ranges[i][0], ranges[i][1]]);
      }
    }
    return merged;
  }

  // Inclusive column ranges for one scanline of a polygon. A cell center is included when it
  // lies exactly on an edge, or when an odd number of edge intersections lie to its right.
  function polygonRowRanges(points, cy) {
    const count = points.length;
    const sups = [];
    const ranges = [];
    for (let k = 0; k < count; k += 1) {
      const p = points[k];
      const q = points[(k + 1) % count];
      const dy = q.y - p.y;
      if (dy === 0) {
        if (p.y === cy) {
          ranges.push([firstCenterAtOrAfter(Math.min(p.x, q.x)), lastCenterAtOrBefore(Math.max(p.x, q.x))]);
        }
        continue;
      }
      const numerator = p.x * dy + (q.x - p.x) * (cy - p.y);
      if ((p.y > cy) !== (q.y > cy)) sups.push(supBelowQuotient(numerator, dy));
      if ((p.y <= cy && cy <= q.y) || (q.y <= cy && cy <= p.y)) {
        if (numerator % dy === 0) {
          const x = numerator / dy;
          if ((x - 125) % CELL_MM === 0) {
            const index = (x - 125) / CELL_MM;
            ranges.push([index, index]);
          }
        }
      }
    }
    sups.sort((a, b) => a - b);
    for (let k = 0; k + 1 < sups.length; k += 2) {
      const from = firstCenterAtOrAfter(sups[k] + 1);
      const to = lastCenterAtOrBefore(sups[k + 1]);
      if (from <= to) ranges.push([from, to]);
    }
    return mergeRanges(ranges);
  }

  function shapeRowRanges(shape, j, rows) {
    if (shape.type === 'rect') return [[rows.i0, rows.i1]];
    if (shape.type === 'circle') {
      const dy = CELL_MM * j + 125 - shape.cy;
      const remaining = shape.r * shape.r - dy * dy;
      if (remaining < 0) return [];
      const dx = isqrtFloor(remaining);
      return [[firstCenterAtOrAfter(shape.cx - dx), lastCenterAtOrBefore(shape.cx + dx)]];
    }
    return polygonRowRanges(shape.points, CELL_MM * j + 125);
  }

  function visitShapeRows(shape, handler) {
    const rows = shapeLatticeRows(shape);
    for (let j = rows.j0; j <= rows.j1; j += 1) {
      const ranges = shapeRowRanges(shape, j, rows);
      if (ranges.length > 0) handler(j, ranges);
    }
  }

  // Included boundary cell indices for a shape, sorted ascending by cell index.
  function collectShapeCells(shape, grid) {
    const out = [];
    visitShapeRows(shape, (j, ranges) => {
      if (j < 0 || j >= grid.ny) return;
      const base = j * grid.nx;
      for (let r = 0; r < ranges.length; r += 1) {
        const from = Math.max(0, ranges[r][0]);
        const to = Math.min(grid.nx - 1, ranges[r][1]);
        for (let i = from; i <= to; i += 1) {
          const index = base + i;
          if (grid.mask[index]) out.push(index);
        }
      }
    });
    return Uint32Array.from(out);
  }

  // Lattice cells covered by a shape before any boundary clipping.
  function countShapeCells(shape) {
    let count = 0;
    visitShapeRows(shape, (j, ranges) => {
      for (let r = 0; r < ranges.length; r += 1) {
        count += Math.max(0, ranges[r][1] - ranges[r][0] + 1);
      }
    });
    return count;
  }

  function idealShapeAreaM2(shape) {
    if (shape.type === 'rect') return shape.w * shape.h / 1000000;
    if (shape.type === 'circle') return 0;
    const points = shape.points;
    let twice = 0;
    for (let i = 0; i < points.length; i += 1) {
      const p = points[i];
      const q = points[(i + 1) % points.length];
      twice += p.x * q.y - q.x * p.y;
    }
    return Math.abs(twice) / 2000000;
  }

  function buildGrid(boundary) {
    const bounds = shapeBounds(boundary);
    const nx = Math.ceil(bounds.maxX / CELL_MM);
    const ny = Math.ceil(bounds.maxY / CELL_MM);
    const mask = new Uint8Array(nx * ny);
    let indices;
    if (boundary.type === 'rect') {
      mask.fill(1);
      indices = new Uint32Array(mask.length);
      for (let i = 0; i < indices.length; i += 1) indices[i] = i;
    } else {
      const open = new Uint8Array(mask.length).fill(1);
      indices = collectShapeCells(boundary, { nx, ny, mask: open });
      for (let i = 0; i < indices.length; i += 1) mask[indices[i]] = 1;
    }
    return { nx, ny, mask, boundaryCellIndices: indices };
  }

  // ---------------------------------------------------------------------------------------------
  // Deterministic ids
  // ---------------------------------------------------------------------------------------------

  function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function nextId(kindIds, allIds, prefix) {
    const used = new Set(allIds);
    const pattern = new RegExp('^' + escapeRegExp(prefix) + '([0-9]+)$');
    let highest = 0n;
    for (let i = 0; i < kindIds.length; i += 1) {
      const match = pattern.exec(kindIds[i]);
      if (match) {
        const value = BigInt(match[1]);
        if (value > highest) highest = value;
      }
    }
    let candidate = highest + 1n;
    for (;;) {
      const text = prefix + candidate.toString().padStart(4, '0');
      if (!used.has(text)) return text;
      candidate += 1n;
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Factory state and the fictional demo site
  // ---------------------------------------------------------------------------------------------

  function createDefaultSettings() {
    return {
      irrigationEfficiency: 0.85,
      effectiveRainFraction: 0.8,
      seasonalRainfallMm: 300,
      growingSeasonDays: 180,
      waterCostPerM3: 0,
      laborRatePerHour: 0,
      includeExistingInBudget: false,
      analysisYear: 5,
      establishmentWaterMultipliers: [1.2, 1.1, 1],
      establishmentLaborMultipliers: [1.5, 1.25, 1],
      modelOverrides: {
        rationalCByCoverKey: {},
        materialAbsorptanceBySurfaceType: {},
        groundEtCoefficientByCoverKey: {},
        seasonalFactorByHabit: {},
        leafOffShadeMultiplierByHabit: {},
        leafOffLeafFractionByHabit: {},
      },
    };
  }

  function createDefaultClimate() {
    return Object.assign({ preset: CLIMATE_DEFAULT_ID, season: 'leaf-on' }, CLIMATE_PRESETS[CLIMATE_DEFAULT_ID]);
  }

  function createDefaultStorm() {
    return Object.assign({ preset: STORM_DEFAULT_ID }, STORM_PRESETS[STORM_DEFAULT_ID]);
  }

  function createDefaultReferenceImage() {
    return {
      opacity: 0.45,
      scaleLine: null,
      offsetXM: 0,
      offsetYM: 0,
      rotationDeg: 0,
      metersPerPixel: null,
      imageMimeType: null,
      imageByteSize: null,
      imageWidthPx: null,
      imageHeightPx: null,
    };
  }

  function createInitialState() {
    return {
      version: 1,
      projectName: 'Untitled Leaf City plan',
      site: {
        boundary: null,
        defaultGround: 'turf-fair',
        soilGroup: 'B',
        regionTag: 'na-southeast',
        displayUnits: 'metric',
      },
      surfaces: [],
      plantings: [],
      customSpecies: [],
      climate: createDefaultClimate(),
      storm: createDefaultStorm(),
      settings: createDefaultSettings(),
      referenceImage: createDefaultReferenceImage(),
    };
  }

  function mm(meters) {
    return Math.round(meters * 1000);
  }

  function demoRect(x, y, w, h) {
    return { type: 'rect', x: mm(x), y: mm(y), w: mm(w), h: mm(h) };
  }

  function demoTree(id, phase, x, y, radius) {
    return {
      id,
      phase,
      kind: 'tree',
      shape: { type: 'circle', cx: mm(x), cy: mm(y), r: mm(radius) },
      speciesMix: [{ speciesId: 'redbud', share: 1 }],
      groundAction: 'none',
      pitRadiusMm: TREE_PIT_DEFAULT_MM,
    };
  }

  function createDemoProject(options) {
    if (options !== undefined && options !== null) {
      if (!isPlainObject(options)) throw new TypeError('createDemoProject accepts one optional options object');
      const keys = Object.keys(options);
      if (keys.some((key) => key !== 'includeProposed')) throw new TypeError('Unknown option ' + keys.find((key) => key !== 'includeProposed'));
    }
    const includeProposed = !(options && options.includeProposed === false);
    const project = createInitialState();
    project.projectName = 'Fictional schoolyard canopy plan';
    project.site.boundary = demoRect(0, 0, 80, 50);
    project.surfaces = [
      { id: 'demo-surface-asphalt', phase: 'baseline', surfaceType: 'asphalt', shape: demoRect(4, 6, 40, 20) },
      { id: 'demo-surface-concrete-walks', phase: 'baseline', surfaceType: 'concrete', shape: demoRect(48, 6, 20, 15) },
      { id: 'demo-surface-dark-roof', phase: 'baseline', surfaceType: 'roof-dark', shape: demoRect(48, 26, 25, 18) },
    ];
    const existing = [
      ['demo-existing-redbud-1', 'redbud', 10, 42, 4],
      ['demo-existing-serviceberry', 'serviceberry', 20, 44, 3],
      ['demo-existing-redbud-2', 'redbud', 70, 5, 4],
    ];
    project.plantings = existing.map((row) => {
      const planting = demoTree(row[0], 'baseline', row[2], row[3], row[4]);
      planting.speciesMix = [{ speciesId: row[1], share: 1 }];
      return planting;
    });
    if (includeProposed) {
      const large = [
        ['live-oak', 6, 4, 9], ['red-maple', 24, 4, 7.5], ['live-oak', 42, 4, 9],
        ['live-oak', 2, 14, 9], ['red-maple', 2, 26, 7.5], ['live-oak', 10, 30, 9],
        ['red-maple', 26, 30, 7.5], ['live-oak', 42, 30, 9],
      ];
      const small = [
        ['redbud', 52, 24, 4], ['serviceberry', 64, 24, 3], ['redbud', 74, 30, 4], ['serviceberry', 52, 46, 3],
      ];
      large.forEach((row, i) => {
        const planting = demoTree('demo-tree-large-' + (i + 1), 'proposed', row[1], row[2], row[3]);
        planting.speciesMix = [{ speciesId: row[0], share: 1 }];
        project.plantings.push(planting);
      });
      small.forEach((row, i) => {
        const planting = demoTree('demo-tree-small-' + (i + 1), 'proposed', row[1], row[2], row[3]);
        planting.speciesMix = [{ speciesId: row[0], share: 1 }];
        project.plantings.push(planting);
      });
      project.plantings.push({
        id: 'demo-meadow',
        phase: 'proposed',
        kind: 'herb-bed',
        shape: demoRect(8, 8, 24, 12.5),
        speciesMix: [
          { speciesId: 'butterfly-milkweed', share: 0.25 },
          { speciesId: 'little-bluestem', share: 0.5 },
          { speciesId: 'purple-coneflower', share: 0.25 },
        ],
        groundAction: 'depave-plant',
        pitRadiusMm: null,
      });
      project.plantings.push({
        id: 'demo-shrub-mass',
        phase: 'proposed',
        kind: 'shrub-mass',
        shape: demoRect(10, 38, 25, 10),
        speciesMix: [
          { speciesId: 'beautyberry', share: 0.4 },
          { speciesId: 'yaupon', share: 0.6 },
        ],
        groundAction: 'plant-pervious',
        pitRadiusMm: null,
      });
      const beds = [
        ['wild-bergamot', 36, 38, 6, 6],
        ['black-eyed-susan', 36, 1, 8, 5],
        ['goldenrod', 75, 38, 5, 8],
      ];
      beds.forEach((row, i) => {
        project.plantings.push({
          id: 'demo-pollinator-bed-' + (i + 1),
          phase: 'proposed',
          kind: 'herb-bed',
          shape: demoRect(row[1], row[2], row[3], row[4]),
          speciesMix: [{ speciesId: row[0], share: 1 }],
          groundAction: 'plant-pervious',
          pitRadiusMm: null,
        });
      });
    }
    return project;
  }

  // ---------------------------------------------------------------------------------------------
  // Validation
  // ---------------------------------------------------------------------------------------------

  const TOP_LEVEL_KEYS = ['version', 'projectName', 'site', 'surfaces', 'plantings', 'customSpecies', 'climate', 'storm', 'settings', 'referenceImage'];
  const SITE_KEYS = ['boundary', 'defaultGround', 'soilGroup', 'regionTag', 'displayUnits'];
  const SURFACE_KEYS = ['id', 'phase', 'surfaceType', 'shape'];
  const PLANTING_KEYS = ['id', 'phase', 'kind', 'shape', 'speciesMix', 'groundAction', 'pitRadiusMm'];
  const MIX_ROW_KEYS = ['speciesId', 'share'];
  const SPECIES_KEYS = [
    'id', 'commonName', 'scientificName', 'layer', 'habit', 'matureCrownDiameterM', 'crownHeightM',
    'defaultLAI', 'shadeInterception', 'kcMid', 'bloomMonths', 'pollinatorValue', 'nativeTags',
    'installationCostPerUnit', 'maturityYears', 'maintenanceHoursPerUnitYear', 'firstYearLossFraction',
    'annualLossFraction',
  ];
  const CLIMATE_KEYS = ['preset', 'season', 'tmaxC', 'tminC', 'rhmaxPct', 'rhminPct', 'windMps', 'netRadiationMJm2day', 'elevationM'];
  const STORM_KEYS = ['preset', 'rainfallMm', 'intensityMmPerHour', 'durationHours'];
  const SETTINGS_KEYS = [
    'irrigationEfficiency', 'effectiveRainFraction', 'seasonalRainfallMm', 'growingSeasonDays',
    'waterCostPerM3', 'laborRatePerHour', 'includeExistingInBudget', 'analysisYear',
    'establishmentWaterMultipliers', 'establishmentLaborMultipliers', 'modelOverrides',
  ];
  const MODEL_OVERRIDE_KEYS = [
    'rationalCByCoverKey', 'materialAbsorptanceBySurfaceType', 'groundEtCoefficientByCoverKey',
    'seasonalFactorByHabit', 'leafOffShadeMultiplierByHabit', 'leafOffLeafFractionByHabit',
  ];
  const REFERENCE_IMAGE_KEYS = [
    'opacity', 'scaleLine', 'offsetXM', 'offsetYM', 'rotationDeg', 'metersPerPixel',
    'imageMimeType', 'imageByteSize', 'imageWidthPx', 'imageHeightPx',
  ];
  const SCALE_LINE_KEYS = ['x1Px', 'y1Px', 'x2Px', 'y2Px', 'knownDistanceM'];
  const RECT_KEYS = ['type', 'x', 'y', 'w', 'h'];
  const CIRCLE_KEYS = ['type', 'cx', 'cy', 'r'];
  const POLYGON_KEYS = ['type', 'points'];
  const POINT_KEYS = ['x', 'y'];
  const SHAPE_KEYS_BY_TYPE = { rect: RECT_KEYS, circle: CIRCLE_KEYS, polygon: POLYGON_KEYS };
  const ALL_SHAPE_KEYS = ['type', 'x', 'y', 'w', 'h', 'cx', 'cy', 'r', 'points'];
  const IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
  const ID_PATTERN = /^[a-z0-9-]+$/;
  const MAX_IMAGE_BYTES = 10485760;
  const MAX_IMAGE_PIXELS = 6000;

  function inputError(field, message, details) {
    const error = new Error(message);
    error.name = 'INPUT_ERROR';
    error.code = 'INPUT_ERROR';
    error.field = field || '';
    error.details = details || {};
    return error;
  }

  function joinPath(path, key) {
    return path ? path + '.' + key : key;
  }

  function fail(field, message, details) {
    throw inputError(field, message, details);
  }

  function requirePlainObject(value, path, label) {
    if (!isPlainObject(value)) fail(path, label + ' must be an object');
  }

  function rejectUnknownKeys(object, path, allowed) {
    const allowedSet = new Set(allowed);
    const unknown = Object.keys(object).filter((key) => !allowedSet.has(key)).sort(bytesCompare);
    if (unknown.length > 0) {
      fail(joinPath(path, unknown[0]), 'Unknown key ' + joinPath(path, unknown[0]));
    }
  }

  function requireKey(object, key, path) {
    if (!hasOwn(object, key)) fail(joinPath(path, key), 'Missing required key ' + joinPath(path, key));
  }

  function requireNumber(object, key, path) {
    const value = object[key];
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      fail(joinPath(path, key), joinPath(path, key) + ' must be a finite number');
    }
  }

  function requireInteger(object, key, path) {
    requireNumber(object, key, path);
    if (!Number.isInteger(object[key])) fail(joinPath(path, key), joinPath(path, key) + ' must be a whole number');
  }

  function requireBoolean(object, key, path) {
    if (typeof object[key] !== 'boolean') fail(joinPath(path, key), joinPath(path, key) + ' must be true or false');
  }

  function requireString(object, key, path) {
    if (typeof object[key] !== 'string') fail(joinPath(path, key), joinPath(path, key) + ' must be text');
  }

  function requireArray(object, key, path) {
    if (!Array.isArray(object[key])) fail(joinPath(path, key), joinPath(path, key) + ' must be an array');
  }

  function requireEnum(object, key, path, allowed) {
    const value = object[key];
    if (typeof value !== 'string' || !allowed.includes(value)) {
      fail(joinPath(path, key), joinPath(path, key) + ' must be one of ' + allowed.join(', '));
    }
  }

  function requireNumberOrNull(object, key, path) {
    const value = object[key];
    if (value === null) return;
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      fail(joinPath(path, key), joinPath(path, key) + ' must be a finite number or null');
    }
  }

  function requireCoordinate(value, field) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < -MAX_COORD_MM || value > MAX_COORD_MM) {
      fail(field, field + ' must be a finite number between -1000000 and 1000000 millimeters');
    }
  }

  function validateShapeStructure(shape, path, allowedTypes) {
    requirePlainObject(shape, path, 'Shape');
    const type = shape.type;
    const keySet = typeof type === 'string' && hasOwn(SHAPE_KEYS_BY_TYPE, type)
      ? SHAPE_KEYS_BY_TYPE[type] : ALL_SHAPE_KEYS;
    rejectUnknownKeys(shape, path, keySet);
    if (typeof type !== 'string' || !allowedTypes.includes(type)) {
      fail(joinPath(path, 'type'), joinPath(path, 'type') + ' must be one of ' + allowedTypes.join(', '));
    }
    const numericKeys = type === 'rect' ? ['x', 'y', 'w', 'h'] : type === 'circle' ? ['cx', 'cy', 'r'] : [];
    for (let i = 0; i < numericKeys.length; i += 1) {
      const key = numericKeys[i];
      requireKey(shape, key, path);
      requireCoordinate(shape[key], joinPath(path, key));
    }
    if (type !== 'polygon') return;
    requireKey(shape, 'points', path);
    requireArray(shape, 'points', path);
    if (shape.points.length < 3 || shape.points.length > MAX_POLYGON_POINTS) {
      fail(joinPath(path, 'points'), 'A polygon needs 3 to 256 points');
    }
    for (let i = 0; i < shape.points.length; i += 1) {
      const pointPath = joinPath(path, 'points') + '[' + i + ']';
      const point = shape.points[i];
      requirePlainObject(point, pointPath, 'Point');
      rejectUnknownKeys(point, pointPath, POINT_KEYS);
      requireKey(point, 'x', pointPath);
      requireKey(point, 'y', pointPath);
      requireCoordinate(point.x, joinPath(pointPath, 'x'));
      requireCoordinate(point.y, joinPath(pointPath, 'y'));
    }
  }

  function validateStructure(project) {
    requirePlainObject(project, '', 'Project');
    const knownTop = new Set(TOP_LEVEL_KEYS);
    const unknownTop = Object.keys(project).filter((key) => !knownTop.has(key)).sort(bytesCompare);

    requireKey(project, 'version', '');
    requireInteger(project, 'version', '');

    requireKey(project, 'projectName', '');
    requireString(project, 'projectName', '');

    requireKey(project, 'site', '');
    requirePlainObject(project.site, 'site', 'Site');
    rejectUnknownKeys(project.site, 'site', SITE_KEYS);
    requireKey(project.site, 'boundary', 'site');
    if (project.site.boundary !== null) validateShapeStructure(project.site.boundary, 'site.boundary', ['rect', 'polygon']);
    requireKey(project.site, 'defaultGround', 'site');
    requireEnum(project.site, 'defaultGround', 'site', SURFACE_TYPES);
    requireKey(project.site, 'soilGroup', 'site');
    requireEnum(project.site, 'soilGroup', 'site', SOIL_GROUPS);
    requireKey(project.site, 'regionTag', 'site');
    requireEnum(project.site, 'regionTag', 'site', SITE_REGION_TAGS);
    requireKey(project.site, 'displayUnits', 'site');
    requireEnum(project.site, 'displayUnits', 'site', UNIT_MODES);

    requireKey(project, 'surfaces', '');
    requireArray(project, 'surfaces', '');
    if (project.surfaces.length > MAX_SURFACES) fail('surfaces', 'A project may hold at most 500 surfaces');
    for (let i = 0; i < project.surfaces.length; i += 1) {
      const path = 'surfaces[' + i + ']';
      const surface = project.surfaces[i];
      requirePlainObject(surface, path, 'Surface');
      rejectUnknownKeys(surface, path, SURFACE_KEYS);
      requireKey(surface, 'id', path);
      requireString(surface, 'id', path);
      requireKey(surface, 'phase', path);
      requireEnum(surface, 'phase', path, PHASES);
      requireKey(surface, 'surfaceType', path);
      requireEnum(surface, 'surfaceType', path, SURFACE_TYPES);
      requireKey(surface, 'shape', path);
      validateShapeStructure(surface.shape, joinPath(path, 'shape'), ['rect', 'circle', 'polygon']);
    }

    requireKey(project, 'plantings', '');
    requireArray(project, 'plantings', '');
    if (plantingsTooMany(project)) fail('plantings', 'A project may hold at most 500 plantings');
    for (let i = 0; i < project.plantings.length; i += 1) {
      const path = 'plantings[' + i + ']';
      const planting = project.plantings[i];
      requirePlainObject(planting, path, 'Planting');
      rejectUnknownKeys(planting, path, PLANTING_KEYS);
      requireKey(planting, 'id', path);
      requireString(planting, 'id', path);
      requireKey(planting, 'phase', path);
      requireEnum(planting, 'phase', path, PHASES);
      requireKey(planting, 'kind', path);
      requireEnum(planting, 'kind', path, PLANTING_KINDS);
      requireKey(planting, 'shape', path);
      const shapeTypes = planting.kind === 'tree' ? ['circle'] : ['rect', 'circle', 'polygon'];
      validateShapeStructure(planting.shape, joinPath(path, 'shape'), shapeTypes);
      requireKey(planting, 'speciesMix', path);
      requireArray(planting, 'speciesMix', path);
      for (let m = 0; m < planting.speciesMix.length; m += 1) {
        const rowPath = joinPath(path, 'speciesMix') + '[' + m + ']';
        const row = planting.speciesMix[m];
        requirePlainObject(row, rowPath, 'Species mix row');
        rejectUnknownKeys(row, rowPath, MIX_ROW_KEYS);
        requireKey(row, 'speciesId', rowPath);
        requireString(row, 'speciesId', rowPath);
        requireKey(row, 'share', rowPath);
        requireNumber(row, 'share', rowPath);
      }
      requireKey(planting, 'groundAction', path);
      requireEnum(planting, 'groundAction', path, GROUND_ACTIONS);
      requireKey(planting, 'pitRadiusMm', path);
      requireNumberOrNull(planting, 'pitRadiusMm', path);
    }

    requireKey(project, 'customSpecies', '');
    requireArray(project, 'customSpecies', '');
    if (project.customSpecies.length > MAX_CUSTOM_SPECIES) fail('customSpecies', 'A project may hold at most 100 custom species');
    for (let i = 0; i < project.customSpecies.length; i += 1) {
      const path = 'customSpecies[' + i + ']';
      const species = project.customSpecies[i];
      requirePlainObject(species, path, 'Custom species');
      rejectUnknownKeys(species, path, SPECIES_KEYS);
      for (let k = 0; k < SPECIES_KEYS.length; k += 1) requireKey(species, SPECIES_KEYS[k], path);
      requireString(species, 'id', path);
      requireString(species, 'commonName', path);
      requireString(species, 'scientificName', path);
      requireEnum(species, 'layer', path, LAYERS);
      requireEnum(species, 'habit', path, HABITS);
      requireNumber(species, 'matureCrownDiameterM', path);
      requireNumber(species, 'crownHeightM', path);
      requireNumber(species, 'defaultLAI', path);
      requireNumber(species, 'shadeInterception', path);
      requireNumber(species, 'kcMid', path);
      requireArray(species, 'bloomMonths', path);
      for (let m = 0; m < species.bloomMonths.length; m += 1) {
        const monthPath = joinPath(path, 'bloomMonths') + '[' + m + ']';
        if (typeof species.bloomMonths[m] !== 'number' || !Number.isFinite(species.bloomMonths[m])) {
          fail(monthPath, monthPath + ' must be a finite number');
        }
      }
      requireNumber(species, 'pollinatorValue', path);
      requireArray(species, 'nativeTags', path);
      for (let t = 0; t < species.nativeTags.length; t += 1) {
        const tagPath = joinPath(path, 'nativeTags') + '[' + t + ']';
        if (typeof species.nativeTags[t] !== 'string') fail(tagPath, tagPath + ' must be text');
      }
      requireNumber(species, 'installationCostPerUnit', path);
      requireNumberOrNull(species, 'maturityYears', path);
      requireNumberOrNull(species, 'maintenanceHoursPerUnitYear', path);
      requireNumberOrNull(species, 'firstYearLossFraction', path);
      requireNumberOrNull(species, 'annualLossFraction', path);
    }

    requireKey(project, 'climate', '');
    requirePlainObject(project.climate, 'climate', 'Climate');
    rejectUnknownKeys(project.climate, 'climate', CLIMATE_KEYS);
    for (let k = 0; k < CLIMATE_KEYS.length; k += 1) requireKey(project.climate, CLIMATE_KEYS[k], 'climate');
    requireEnum(project.climate, 'preset', 'climate', Object.keys(CLIMATE_PRESETS).concat(['custom']));
    requireEnum(project.climate, 'season', 'climate', SEASONS);
    for (let k = 2; k < CLIMATE_KEYS.length; k += 1) requireNumber(project.climate, CLIMATE_KEYS[k], 'climate');

    requireKey(project, 'storm', '');
    requirePlainObject(project.storm, 'storm', 'Storm');
    rejectUnknownKeys(project.storm, 'storm', STORM_KEYS);
    for (let k = 0; k < STORM_KEYS.length; k += 1) requireKey(project.storm, STORM_KEYS[k], 'storm');
    requireEnum(project.storm, 'preset', 'storm', Object.keys(STORM_PRESETS).concat(['custom']));
    requireNumber(project.storm, 'rainfallMm', 'storm');
    requireNumber(project.storm, 'intensityMmPerHour', 'storm');
    requireNumber(project.storm, 'durationHours', 'storm');

    requireKey(project, 'settings', '');
    requirePlainObject(project.settings, 'settings', 'Settings');
    rejectUnknownKeys(project.settings, 'settings', SETTINGS_KEYS);
    for (let k = 0; k < SETTINGS_KEYS.length; k += 1) requireKey(project.settings, SETTINGS_KEYS[k], 'settings');
    requireNumber(project.settings, 'irrigationEfficiency', 'settings');
    requireNumber(project.settings, 'effectiveRainFraction', 'settings');
    requireNumber(project.settings, 'seasonalRainfallMm', 'settings');
    requireInteger(project.settings, 'growingSeasonDays', 'settings');
    requireNumber(project.settings, 'waterCostPerM3', 'settings');
    requireNumber(project.settings, 'laborRatePerHour', 'settings');
    requireBoolean(project.settings, 'includeExistingInBudget', 'settings');
    requireInteger(project.settings, 'analysisYear', 'settings');
    for (let k = 0; k < 2; k += 1) {
      const key = k === 0 ? 'establishmentWaterMultipliers' : 'establishmentLaborMultipliers';
      requireArray(project.settings, key, 'settings');
      const list = project.settings[key];
      if (list.length !== 3) fail(joinPath('settings', key), joinPath('settings', key) + ' must hold exactly three numbers');
      for (let m = 0; m < 3; m += 1) {
        const value = list[m];
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          fail(joinPath('settings', key) + '[' + m + ']', joinPath('settings', key) + '[' + m + '] must be a finite number');
        }
      }
    }
    requirePlainObject(project.settings.modelOverrides, 'settings.modelOverrides', 'Model overrides');
    rejectUnknownKeys(project.settings.modelOverrides, 'settings.modelOverrides', MODEL_OVERRIDE_KEYS);
    const overrideEnums = {
      rationalCByCoverKey: Object.keys(RATIONAL_C_TABLE),
      materialAbsorptanceBySurfaceType: Object.keys(MATERIALS),
      groundEtCoefficientByCoverKey: Object.keys(GROUND_ET_COEFFICIENTS),
      seasonalFactorByHabit: HABITS,
      leafOffShadeMultiplierByHabit: HABITS,
      leafOffLeafFractionByHabit: HABITS,
    };
    for (let k = 0; k < MODEL_OVERRIDE_KEYS.length; k += 1) {
      const key = MODEL_OVERRIDE_KEYS[k];
      const path = joinPath('settings.modelOverrides', key);
      requireKey(project.settings.modelOverrides, key, 'settings.modelOverrides');
      requirePlainObject(project.settings.modelOverrides[key], path, 'Override map');
      rejectUnknownKeys(project.settings.modelOverrides[key], path, overrideEnums[key]);
      const entries = Object.keys(project.settings.modelOverrides[key]);
      for (let m = 0; m < entries.length; m += 1) requireNumber(project.settings.modelOverrides[key], entries[m], path);
    }

    requireKey(project, 'referenceImage', '');
    requirePlainObject(project.referenceImage, 'referenceImage', 'Reference image');
    rejectUnknownKeys(project.referenceImage, 'referenceImage', REFERENCE_IMAGE_KEYS);
    for (let k = 0; k < REFERENCE_IMAGE_KEYS.length; k += 1) requireKey(project.referenceImage, REFERENCE_IMAGE_KEYS[k], 'referenceImage');
    const image = project.referenceImage;
    requireNumber(image, 'opacity', 'referenceImage');
    if (image.scaleLine !== null) {
      requirePlainObject(image.scaleLine, 'referenceImage.scaleLine', 'Scale line');
      rejectUnknownKeys(image.scaleLine, 'referenceImage.scaleLine', SCALE_LINE_KEYS);
      for (let k = 0; k < SCALE_LINE_KEYS.length; k += 1) {
        requireKey(image.scaleLine, SCALE_LINE_KEYS[k], 'referenceImage.scaleLine');
        requireNumber(image.scaleLine, SCALE_LINE_KEYS[k], 'referenceImage.scaleLine');
      }
    }
    requireNumber(image, 'offsetXM', 'referenceImage');
    requireNumber(image, 'offsetYM', 'referenceImage');
    requireNumber(image, 'rotationDeg', 'referenceImage');
    requireNumberOrNull(image, 'metersPerPixel', 'referenceImage');
    if (image.imageMimeType !== null && typeof image.imageMimeType !== 'string') fail('referenceImage.imageMimeType', 'referenceImage.imageMimeType must be text or null');
    requireNumberOrNull(image, 'imageByteSize', 'referenceImage');
    requireNumberOrNull(image, 'imageWidthPx', 'referenceImage');
    requireNumberOrNull(image, 'imageHeightPx', 'referenceImage');

    if (unknownTop.length > 0) fail(unknownTop[0], 'Unknown key ' + unknownTop[0]);
  }

  function plantingsTooMany(project) {
    return Array.isArray(project.plantings) && project.plantings.length > MAX_PLANTINGS;
  }

  function cloneData(value) {
    if (typeof value === 'number') return Object.is(value, -0) ? 0 : value;
    if (Array.isArray(value)) return value.map(cloneData);
    if (isPlainObject(value)) {
      const out = {};
      const keys = Object.keys(value);
      for (let i = 0; i < keys.length; i += 1) out[keys[i]] = cloneData(value[keys[i]]);
      return out;
    }
    return value;
  }

  function roundShape(shape) {
    if (shape.type === 'rect') {
      shape.x = roundHalfAwayFromZero(shape.x);
      shape.y = roundHalfAwayFromZero(shape.y);
      shape.w = roundHalfAwayFromZero(shape.w);
      shape.h = roundHalfAwayFromZero(shape.h);
    } else if (shape.type === 'circle') {
      shape.cx = roundHalfAwayFromZero(shape.cx);
      shape.cy = roundHalfAwayFromZero(shape.cy);
      shape.r = roundHalfAwayFromZero(shape.r);
    } else {
      for (let i = 0; i < shape.points.length; i += 1) {
        shape.points[i].x = roundHalfAwayFromZero(shape.points[i].x);
        shape.points[i].y = roundHalfAwayFromZero(shape.points[i].y);
      }
    }
  }

  function translateShape(shape, dx, dy) {
    if (shape.type === 'rect') {
      shape.x += dx;
      shape.y += dy;
    } else if (shape.type === 'circle') {
      shape.cx += dx;
      shape.cy += dy;
    } else {
      for (let i = 0; i < shape.points.length; i += 1) {
        shape.points[i].x += dx;
        shape.points[i].y += dy;
      }
    }
  }

  function canonicalizeRotation(degrees) {
    const wrapped = degrees % 360;
    const positive = wrapped < 0 ? wrapped + 360 : wrapped;
    return positive === 0 ? 0 : positive;
  }

  // Normalizes names, geometry, mix order, share sums, tag order, rotation, and the
  // boundary origin on a clone. It runs only after the structural pass has passed.
  function canonicalize(project) {
    project.projectName = project.projectName.trim();
    for (let i = 0; i < project.customSpecies.length; i += 1) {
      project.customSpecies[i].commonName = project.customSpecies[i].commonName.trim();
      project.customSpecies[i].scientificName = project.customSpecies[i].scientificName.trim();
    }
    roundShape(project.site.boundary);
    for (let i = 0; i < project.surfaces.length; i += 1) roundShape(project.surfaces[i].shape);
    for (let i = 0; i < project.plantings.length; i += 1) {
      const planting = project.plantings[i];
      roundShape(planting.shape);
      planting.speciesMix.sort((a, b) => bytesCompare(a.speciesId, b.speciesId));
      let sum = 0;
      for (let m = 0; m < planting.speciesMix.length; m += 1) sum += planting.speciesMix[m].share;
      const deviation = Math.abs(sum - 1);
      if (Number.isFinite(sum) && sum > 0 && deviation <= SHARE_TOLERANCE && deviation > SHARE_NORMALIZE_EPSILON) {
        for (let m = 0; m < planting.speciesMix.length; m += 1) {
          planting.speciesMix[m].share = planting.speciesMix[m].share / sum;
        }
      }
    }
    for (let i = 0; i < project.customSpecies.length; i += 1) {
      const species = project.customSpecies[i];
      species.bloomMonths = Array.from(new Set(species.bloomMonths)).sort((a, b) => a - b);
      species.nativeTags = Array.from(new Set(species.nativeTags)).sort(bytesCompare);
    }
    project.referenceImage.rotationDeg = canonicalizeRotation(project.referenceImage.rotationDeg);
    const bounds = shapeBounds(project.site.boundary);
    const dx = -bounds.minX;
    const dy = -bounds.minY;
    if (dx !== 0 || dy !== 0) {
      translateShape(project.site.boundary, dx, dy);
      for (let i = 0; i < project.surfaces.length; i += 1) translateShape(project.surfaces[i].shape, dx, dy);
      for (let i = 0; i < project.plantings.length; i += 1) translateShape(project.plantings[i].shape, dx, dy);
      project.referenceImage.offsetXM += dx / 1000;
      project.referenceImage.offsetYM += dy / 1000;
      if (Object.is(project.referenceImage.offsetXM, -0)) project.referenceImage.offsetXM = 0;
      if (Object.is(project.referenceImage.offsetYM, -0)) project.referenceImage.offsetYM = 0;
    }
    return project;
  }

  function validateText(value, field, maxLength, allowEmpty) {
    if (!allowEmpty && value.length === 0) fail(field, field + ' must not be empty');
    if (value.length > maxLength) fail(field, field + ' must be at most ' + maxLength + ' characters');
    for (let i = 0; i < value.length; i += 1) {
      const code = value.charCodeAt(i);
      if (code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x2013 || code === 0x2014) {
        fail(field, field + ' may not contain control characters, an en dash, or an em dash');
      }
    }
  }

  function validateId(value, field) {
    if (value.length === 0 || value.length > 64 || !ID_PATTERN.test(value)) {
      fail(field, field + ' must use 1 to 64 lowercase letters, digits, or hyphens');
    }
  }

  function rangeCheck(object, key, path, low, high, lowInclusive, highInclusive) {
    const value = object[key];
    const below = lowInclusive ? value < low : value <= low;
    const above = highInclusive ? value > high : value >= high;
    if (below || above) {
      fail(joinPath(path, key), joinPath(path, key) + ' must be between ' + low + ' and ' + high);
    }
  }

  function presetMatches(value, preset, keys) {
    return keys.every((key) => value[key] === preset[key]);
  }

  function validateRangeRules(project) {
    if (project.version !== 1) fail('version', 'Unsupported project version ' + project.version);
    validateText(project.projectName, 'projectName', 80, true);

    for (let i = 0; i < project.customSpecies.length; i += 1) {
      const species = project.customSpecies[i];
      const path = 'customSpecies[' + i + ']';
      validateId(species.id, joinPath(path, 'id'));
      validateText(species.commonName, joinPath(path, 'commonName'), 80, false);
      validateText(species.scientificName, joinPath(path, 'scientificName'), 120, true);
      if (species.layer === 'forb-grass-bed') {
        if (species.habit !== 'herbaceous') fail(joinPath(path, 'habit'), joinPath(path, 'habit') + ' must be herbaceous for a forb or grass bed layer');
      } else if (!WOODY_HABITS.includes(species.habit)) {
        fail(joinPath(path, 'habit'), joinPath(path, 'habit') + ' must be deciduous or evergreen for a tree or shrub layer');
      }
      rangeCheck(species, 'matureCrownDiameterM', path, 0.1, 60, true, true);
      rangeCheck(species, 'crownHeightM', path, 0.1, 40, true, true);
      rangeCheck(species, 'defaultLAI', path, 0, 10, true, true);
      rangeCheck(species, 'shadeInterception', path, 0, 1, true, true);
      rangeCheck(species, 'kcMid', path, 0.01, 1.5, true, true);
      for (let m = 0; m < species.bloomMonths.length; m += 1) {
        const month = species.bloomMonths[m];
        if (!Number.isInteger(month) || month < 1 || month > 12) {
          fail(joinPath(path, 'bloomMonths') + '[' + m + ']', 'Bloom months must be whole numbers from 1 to 12');
        }
      }
      rangeCheck(species, 'pollinatorValue', path, 0, 1, true, true);
      if (species.nativeTags.length === 0) fail(joinPath(path, 'nativeTags'), joinPath(path, 'nativeTags') + ' needs at least one tag');
      for (let t = 0; t < species.nativeTags.length; t += 1) {
        if (!SPECIES_NATIVE_TAGS.includes(species.nativeTags[t])) {
          fail(joinPath(path, 'nativeTags') + '[' + t + ']', 'Unknown native tag ' + species.nativeTags[t]);
        }
      }
      if (species.nativeTags.includes('custom-native') && species.nativeTags.includes('custom-nonnative')) {
        fail(joinPath(path, 'nativeTags'), 'A species may not be both custom native and custom nonnative');
      }
      rangeCheck(species, 'installationCostPerUnit', path, 0, MAX_GENERIC_COST, true, true);
      if (species.maturityYears !== null) rangeCheck(species, 'maturityYears', path, 0.5, 100, true, true);
      if (species.maintenanceHoursPerUnitYear !== null) rangeCheck(species, 'maintenanceHoursPerUnitYear', path, 0, 100, true, true);
      if (species.firstYearLossFraction !== null) rangeCheck(species, 'firstYearLossFraction', path, 0, 1, true, true);
      if (species.annualLossFraction !== null) rangeCheck(species, 'annualLossFraction', path, 0, 1, true, true);
    }

    const climate = project.climate;
    rangeCheck(climate, 'tmaxC', 'climate', -60, 60, true, true);
    rangeCheck(climate, 'tminC', 'climate', -60, 60, true, true);
    if (climate.tmaxC <= climate.tminC) fail('climate.tmaxC', 'The daily maximum temperature must be above the daily minimum');
    rangeCheck(climate, 'rhmaxPct', 'climate', 0, 100, true, true);
    rangeCheck(climate, 'rhminPct', 'climate', 0, 100, true, true);
    if (climate.rhmaxPct < climate.rhminPct) fail('climate.rhmaxPct', 'Maximum humidity may not be below minimum humidity');
    rangeCheck(climate, 'windMps', 'climate', 0, 50, true, true);
    rangeCheck(climate, 'netRadiationMJm2day', 'climate', -5, 40, true, true);
    rangeCheck(climate, 'elevationM', 'climate', -400, 9000, true, true);
    if (climate.preset !== 'custom' && !presetMatches(climate, CLIMATE_PRESETS[climate.preset], CLIMATE_PRESET_KEYS)) {
      fail('climate.preset', 'Altered values must use the custom climate preset');
    }

    const storm = project.storm;
    rangeCheck(storm, 'rainfallMm', 'storm', 0, 2000, true, true);
    rangeCheck(storm, 'intensityMmPerHour', 'storm', 0, 500, true, true);
    rangeCheck(storm, 'durationHours', 'storm', 0, 168, false, true);
    if (storm.preset !== 'custom' && !presetMatches(storm, STORM_PRESETS[storm.preset], STORM_PRESET_KEYS)) {
      fail('storm.preset', 'Altered values must use the custom storm preset');
    }

    const settings = project.settings;
    rangeCheck(settings, 'irrigationEfficiency', 'settings', 0, 1, false, true);
    rangeCheck(settings, 'effectiveRainFraction', 'settings', 0, 1, true, true);
    rangeCheck(settings, 'seasonalRainfallMm', 'settings', 0, 5000, true, true);
    rangeCheck(settings, 'growingSeasonDays', 'settings', 1, 366, true, true);
    rangeCheck(settings, 'waterCostPerM3', 'settings', 0, MAX_GENERIC_COST, true, true);
    rangeCheck(settings, 'laborRatePerHour', 'settings', 0, MAX_GENERIC_COST, true, true);
    if (!ANALYSIS_YEARS.includes(settings.analysisYear)) {
      fail('settings.analysisYear', 'The analysis year must be one of 0, 1, 2, 3, 5, or 10');
    }
    const multiplierKeys = ['establishmentWaterMultipliers', 'establishmentLaborMultipliers'];
    for (let k = 0; k < multiplierKeys.length; k += 1) {
      const list = settings[multiplierKeys[k]];
      for (let m = 0; m < 3; m += 1) {
        const value = list[m];
        if (!(value > 0) || value > 10) {
          fail(joinPath('settings', multiplierKeys[k]) + '[' + m + ']', 'Establishment multipliers must be above 0 and at most 10');
        }
      }
    }
    const overrides = settings.modelOverrides;
    for (let k = 0; k < MODEL_OVERRIDE_KEYS.length; k += 1) {
      const key = MODEL_OVERRIDE_KEYS[k];
      const map = overrides[key];
      const keys = Object.keys(map);
      for (let m = 0; m < keys.length; m += 1) {
        const value = map[keys[m]];
        if (value < 0 || value > 1) {
          fail(joinPath('settings.modelOverrides', key) + '.' + keys[m], 'Model overrides must be between 0 and 1');
        }
      }
    }
  }

  function orientation(ax, ay, bx, by, cx, cy) {
    return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  }

  function onSegment(ax, ay, bx, by, cx, cy) {
    return Math.min(ax, bx) <= cx && cx <= Math.max(ax, bx) && Math.min(ay, by) <= cy && cy <= Math.max(ay, by);
  }

  function oppositeSigns(a, b) {
    return a !== 0 && b !== 0 && (a < 0) !== (b < 0);
  }

  function segmentsTouch(a, b, c, d) {
    const o1 = orientation(a.x, a.y, b.x, b.y, c.x, c.y);
    const o2 = orientation(a.x, a.y, b.x, b.y, d.x, d.y);
    const o3 = orientation(c.x, c.y, d.x, d.y, a.x, a.y);
    const o4 = orientation(c.x, c.y, d.x, d.y, b.x, b.y);
    if (oppositeSigns(o1, o2) && oppositeSigns(o3, o4)) return true;
    return (o1 === 0 && onSegment(a.x, a.y, b.x, b.y, c.x, c.y)) ||
      (o2 === 0 && onSegment(a.x, a.y, b.x, b.y, d.x, d.y)) ||
      (o3 === 0 && onSegment(c.x, c.y, d.x, d.y, a.x, a.y)) ||
      (o4 === 0 && onSegment(c.x, c.y, d.x, d.y, b.x, b.y));
  }

  function polygonProblem(points) {
    const count = points.length;
    const seen = new Set();
    for (let i = 0; i < count; i += 1) {
      const key = points[i].x + ',' + points[i].y;
      if (seen.has(key)) return 'repeats a vertex';
      seen.add(key);
    }
    for (let i = 0; i < count; i += 1) {
      const a = points[i];
      const b = points[(i + 1) % count];
      const c = points[(i + 2) % count];
      const cross = orientation(a.x, a.y, b.x, b.y, c.x, c.y);
      const dot = (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y);
      if (cross === 0 && dot < 0) return 'has overlapping collinear edges';
    }
    for (let i = 0; i < count; i += 1) {
      for (let j = i + 2; j < count; j += 1) {
        if (i === 0 && j === count - 1) continue;
        if (segmentsTouch(points[i], points[(i + 1) % count], points[j], points[(j + 1) % count])) return 'crosses itself';
      }
    }
    return null;
  }

  function requireValidPolygon(points, field) {
    const problem = polygonProblem(points);
    if (problem) fail(field, 'The polygon ' + problem);
  }

  function requireShapeDimensions(shape, field, maxDimension) {
    if (shape.type === 'rect') {
      if (shape.w <= 0 || shape.h <= 0) fail(joinPath(field, 'w'), 'Width and height must be positive whole millimeters');
      if (shape.w > maxDimension || shape.h > maxDimension) fail(joinPath(field, 'w'), 'Width and height may be at most ' + maxDimension + ' millimeters');
    } else if (shape.type === 'circle') {
      if (shape.r <= 0) fail(joinPath(field, 'r'), 'The radius must be a positive whole number of millimeters');
      if (shape.r > maxDimension) fail(joinPath(field, 'r'), 'The radius may be at most ' + maxDimension + ' millimeters');
    } else {
      requireValidPolygon(shape.points, field);
    }
  }

  function speciesLibrary(project) {
    const library = Object.create(SPECIES_BY_ID);
    for (let i = 0; i < project.customSpecies.length; i += 1) {
      library[project.customSpecies[i].id] = project.customSpecies[i];
    }
    return library;
  }

  function countPolygonVertices(project) {
    let total = project.site.boundary.type === 'polygon' ? project.site.boundary.points.length : 0;
    for (let i = 0; i < project.surfaces.length; i += 1) {
      if (project.surfaces[i].shape.type === 'polygon') total += project.surfaces[i].shape.points.length;
    }
    for (let i = 0; i < project.plantings.length; i += 1) {
      if (project.plantings[i].shape.type === 'polygon') total += project.plantings[i].shape.points.length;
    }
    return total;
  }

  function paintSurfaceCover(project, grid, cover, phaseLimit) {
    for (let i = 0; i < project.surfaces.length; i += 1) {
      const surface = project.surfaces[i];
      if (surface.phase === 'proposed' && phaseLimit === 'baseline') continue;
      const cells = collectShapeCells(surface.shape, grid);
      const index = COVER_INDEX[surface.surfaceType];
      for (let c = 0; c < cells.length; c += 1) cover[cells[c]] = index;
    }
    return cover;
  }

  function freshGroundCover(project, grid) {
    const cover = new Uint8Array(grid.nx * grid.ny).fill(OUTSIDE_CELL);
    const ground = COVER_INDEX[project.site.defaultGround];
    for (let i = 0; i < grid.mask.length; i += 1) if (grid.mask[i]) cover[i] = ground;
    return cover;
  }

  function requireRasterPresence(cells, field, label, shape, bounds) {
    if (cells.length > 0) return;
    const shapeBoundsValue = shapeBounds(shape);
    const outside = shapeBoundsValue.maxX <= bounds.minX || shapeBoundsValue.minX >= bounds.maxX ||
      shapeBoundsValue.maxY <= bounds.minY || shapeBoundsValue.minY >= bounds.maxY;
    if (outside) fail(field, label + ' lies entirely outside the site boundary');
    fail(field, label + ' is too small to be represented on the 0.25 m analysis grid');
  }

  function validateCrossField(project) {
    const seenIds = new Set();
    const idOwners = [project.surfaces, project.plantings];
    const idLabels = ['surfaces', 'plantings'];
    for (let o = 0; o < idOwners.length; o += 1) {
      for (let i = 0; i < idOwners[o].length; i += 1) {
        const id = idOwners[o][i].id;
        const field = idLabels[o] + '[' + i + '].id';
        validateId(id, field);
        if (seenIds.has(id)) fail(field, 'The id ' + id + ' is already used by another surface or planting');
        seenIds.add(id);
      }
    }

    const library = Object.create(SPECIES_BY_ID);
    for (let i = 0; i < project.customSpecies.length; i += 1) {
      const species = project.customSpecies[i];
      const field = 'customSpecies[' + i + '].id';
      validateId(species.id, field);
      if (hasOwn(SPECIES_BY_ID, species.id) || hasOwn(library, species.id)) {
        fail(field, 'The species id ' + species.id + ' is already in use');
      }
      library[species.id] = species;
    }
    for (let i = 0; i < project.plantings.length; i += 1) {
      const planting = project.plantings[i];
      const path = 'plantings[' + i + ']';
      if (planting.speciesMix.length === 0) fail(joinPath(path, 'speciesMix'), 'Every planting needs at least one species row');
      let sum = 0;
      const rowIds = new Set();
      for (let m = 0; m < planting.speciesMix.length; m += 1) {
        const row = planting.speciesMix[m];
        const rowPath = joinPath(path, 'speciesMix') + '[' + m + ']';
        const species = library[row.speciesId];
        if (!species) fail(joinPath(rowPath, 'speciesId'), 'Unknown species ' + row.speciesId);
        if (rowIds.has(row.speciesId)) fail(joinPath(rowPath, 'speciesId'), 'Species ' + row.speciesId + ' appears twice in one mix');
        rowIds.add(row.speciesId);
        if (row.share < 0) fail(joinPath(rowPath, 'share'), joinPath(rowPath, 'share') + ' may not be negative');
        sum += row.share;
      }
      if (!(Math.abs(sum - 1) <= SHARE_TOLERANCE)) fail(joinPath(path, 'speciesMix'), 'Species shares must add up to 1');
      for (let m = 0; m < planting.speciesMix.length; m += 1) {
        const row = planting.speciesMix[m];
        const layer = library[row.speciesId].layer;
        const rowPath = joinPath(path, 'speciesMix') + '[' + m + '].speciesId';
        if (planting.kind === 'tree') {
          if (!TREE_LAYERS.includes(layer)) fail(rowPath, 'A tree needs a canopy tree or small tree species');
        } else if (planting.kind === 'shrub-mass') {
          if (layer !== 'shrub') fail(rowPath, 'A shrub mass needs shrub species');
        } else if (layer !== 'forb-grass-bed') {
          fail(rowPath, 'A bed needs forb or grass species');
        }
      }
      if (planting.kind === 'tree' && planting.speciesMix.length !== 1) {
        fail(joinPath(path, 'speciesMix'), 'A tree holds exactly one species');
      }
    }

    if (project.site.boundary === null) fail('site.boundary', 'Draw a site boundary before the plan can be analyzed');
    const boundary = project.site.boundary;
    requireShapeDimensions(boundary, 'site.boundary', MAX_BOUNDARY_MM);
    if (idealShapeAreaM2(boundary) < MIN_BOUNDARY_AREA_M2) fail('site.boundary', 'The site must cover at least 25 square meters');
    const bounds = shapeBounds(boundary);
    if (bounds.maxX - bounds.minX > MAX_BOUNDARY_MM || bounds.maxY - bounds.minY > MAX_BOUNDARY_MM) {
      fail('site.boundary', 'The site may be at most 250 m wide and 250 m tall in version 1');
    }
    if (countPolygonVertices(project) > MAX_POLYGON_VERTICES) fail('site.boundary', 'A project may hold at most 4096 polygon vertices');
    const grid = buildGrid(boundary);
    if (grid.nx * grid.ny > MAX_LATTICE_CELLS) fail('site.boundary', 'The site exceeds the 1,000,000 cell analysis cap');
    if (grid.boundaryCellIndices.length === 0) fail('site.boundary', 'The boundary is too narrow to contain an analysis cell');

    for (let i = 0; i < project.surfaces.length; i += 1) {
      const surface = project.surfaces[i];
      const field = 'surfaces[' + i + '].shape';
      requireShapeDimensions(surface.shape, field, MAX_FEATURE_MM);
      requireRasterPresence(collectShapeCells(surface.shape, grid), field, 'This surface', surface.shape, bounds);
    }

    const prePlantingCover = paintSurfaceCover(project, grid, freshGroundCover(project, grid), 'proposed');
    for (let i = 0; i < project.plantings.length; i += 1) {
      const planting = project.plantings[i];
      const path = 'plantings[' + i + ']';
      const shape = planting.shape;
      const field = joinPath(path, 'shape');
      if (planting.kind === 'tree') {
        if (shape.r <= 0) fail(joinPath(field, 'r'), 'The crown radius must be a positive whole number of millimeters');
        if (shape.r > MAX_TREE_CROWN_MM) fail(joinPath(field, 'r'), 'A tree crown radius may be at most 30000 millimeters');
        if (planting.pitRadiusMm === null) fail(joinPath(path, 'pitRadiusMm'), 'A tree needs a planting pit radius');
      } else {
        requireShapeDimensions(shape, field, MAX_FEATURE_MM);
        if (planting.pitRadiusMm !== null) fail(joinPath(path, 'pitRadiusMm'), 'Only a tree has a planting pit radius');
      }
      if (planting.pitRadiusMm !== null && (!(planting.pitRadiusMm > 0) || planting.pitRadiusMm > MAX_TREE_PIT_MM)) {
        fail(joinPath(path, 'pitRadiusMm'), 'The planting pit radius must be above 0 and at most 2500 millimeters');
      }
      if (planting.phase === 'baseline') {
        if (planting.groundAction !== 'none') fail(joinPath(path, 'groundAction'), 'Existing vegetation must use ground action none');
      } else if (planting.kind === 'tree') {
        if (planting.groundAction === 'plant-pervious') fail(joinPath(path, 'groundAction'), 'A tree may not use ground action plant-pervious');
      } else if (planting.groundAction === 'none') {
        fail(joinPath(path, 'groundAction'), 'A proposed bed or shrub mass must plant on pervious ground or depave');
      }
      if (planting.kind === 'tree') {
        const column = Math.min(grid.nx - 1, Math.floor(shape.cx / CELL_MM));
        const row = Math.min(grid.ny - 1, Math.floor(shape.cy / CELL_MM));
        const trunkCell = row * grid.nx + column;
        if (!grid.mask[trunkCell]) fail(joinPath(field, 'cx'), 'The trunk does not fall on an analyzed cell of this site');
        const cells = collectShapeCells(shape, grid);
        requireRasterPresence(cells, field, 'This tree crown', shape, bounds);
        if (planting.groundAction === 'depave-plant') {
          const pitShape = { type: 'circle', cx: shape.cx, cy: shape.cy, r: planting.pitRadiusMm };
          requireRasterPresence(collectShapeCells(pitShape, grid), joinPath(path, 'pitRadiusMm'), 'The planting pit', pitShape, bounds);
        }
      } else {
        const cells = collectShapeCells(shape, grid);
        requireRasterPresence(cells, field, planting.kind === 'shrub-mass' ? 'This shrub mass' : 'This bed', shape, bounds);
        if (planting.phase === 'proposed' && planting.groundAction !== 'depave-plant' && cells.some((index) => isImperviousCover(RASTER_COVER_KEYS[prePlantingCover[index]]))) {
          fail(joinPath(path, 'groundAction'), 'This bed or shrub mass overlaps pavement or a roof, so it must depave');
        }
      }
      if (planting.phase === 'proposed' && planting.kind === 'tree' && isImperviousCover(RASTER_COVER_KEYS[prePlantingCover[trunkCellFor(planting, grid)]]) && planting.groundAction !== 'depave-plant') {
        fail(joinPath(path, 'groundAction'), 'The trunk stands on pavement or a roof, so this tree must depave');
      }
    }

    const baselineVegetation = new Uint8Array(grid.nx * grid.ny);
    for (let i = 0; i < project.plantings.length; i += 1) {
      const planting = project.plantings[i];
      if (planting.phase !== 'baseline') continue;
      if (planting.kind === 'tree') baselineVegetation[trunkCellFor(planting, grid)] = 1;
      else {
        const cells = collectShapeCells(planting.shape, grid);
        for (let c = 0; c < cells.length; c += 1) baselineVegetation[cells[c]] = 1;
      }
    }
    for (let i = 0; i < project.surfaces.length; i += 1) {
      const surface = project.surfaces[i];
      if (surface.phase !== 'proposed') continue;
      const cells = collectShapeCells(surface.shape, grid);
      for (let c = 0; c < cells.length; c += 1) {
        if (baselineVegetation[cells[c]]) fail('surfaces[' + i + '].shape', 'This proposed surface would remove existing vegetation, which version 1 cannot represent');
      }
    }

    const image = project.referenceImage;
    rangeCheck(image, 'opacity', 'referenceImage', 0, 1, true, true);
    rangeCheck(image, 'offsetXM', 'referenceImage', -1000, 1000, true, true);
    rangeCheck(image, 'offsetYM', 'referenceImage', -1000, 1000, true, true);
    const identity = [image.imageMimeType, image.imageByteSize, image.imageWidthPx, image.imageHeightPx];
    const identityFilled = identity.every((value) => value !== null);
    const identityEmpty = identity.every((value) => value === null);
    if (!identityFilled && !identityEmpty) fail('referenceImage.imageMimeType', 'The image type, byte size, and pixel dimensions must be saved together');
    if (image.imageByteSize !== null && (!Number.isInteger(image.imageByteSize) || image.imageByteSize < 1 || image.imageByteSize > MAX_IMAGE_BYTES)) {
      fail('referenceImage.imageByteSize', 'referenceImage.imageByteSize must be a whole number from 1 to 10485760');
    }
    for (let k = 0; k < 2; k += 1) {
      const key = k === 0 ? 'imageWidthPx' : 'imageHeightPx';
      const value = image[key];
      if (value !== null && (!Number.isInteger(value) || value < 1 || value > MAX_IMAGE_PIXELS)) {
        fail(joinPath('referenceImage', key), joinPath('referenceImage', key) + ' must be a whole number from 1 to 6000');
      }
    }
    if (image.imageMimeType !== null && !IMAGE_MIME_TYPES.includes(image.imageMimeType)) {
      fail('referenceImage.imageMimeType', 'referenceImage.imageMimeType must be a PNG, JPEG, or WebP image');
    }
    if ((image.scaleLine === null) !== (image.metersPerPixel === null)) {
      fail('referenceImage.metersPerPixel', 'A scale line and its meters per pixel must be saved together');
    }
    if (image.scaleLine !== null) {
      const line = image.scaleLine;
      const linePath = 'referenceImage.scaleLine';
      rangeCheck(line, 'x1Px', linePath, 0, MAX_IMAGE_PIXELS, true, true);
      rangeCheck(line, 'y1Px', linePath, 0, MAX_IMAGE_PIXELS, true, true);
      rangeCheck(line, 'x2Px', linePath, 0, MAX_IMAGE_PIXELS, true, true);
      rangeCheck(line, 'y2Px', linePath, 0, MAX_IMAGE_PIXELS, true, true);
      rangeCheck(line, 'knownDistanceM', linePath, 0.001, 1000, true, true);
      const lengthSquared = (line.x2Px - line.x1Px) * (line.x2Px - line.x1Px) + (line.y2Px - line.y1Px) * (line.y2Px - line.y1Px);
      if (!(lengthSquared > 0)) fail(linePath, 'The scale line must be longer than zero');
      if (!identityFilled) fail('referenceImage.imageWidthPx', 'A scale line needs the image pixel dimensions it was measured on');
      if (identityFilled) {
        const inside = [['x1Px', image.imageWidthPx], ['x2Px', image.imageWidthPx], ['y1Px', image.imageHeightPx], ['y2Px', image.imageHeightPx]];
        for (let c = 0; c < inside.length; c += 1) {
          if (line[inside[c][0]] > inside[c][1]) fail(joinPath(linePath, inside[c][0]), joinPath(linePath, inside[c][0]) + ' must lie inside the image');
        }
      }
      const expected = line.knownDistanceM / Math.sqrt(lengthSquared);
      if (image.metersPerPixel !== expected) fail('referenceImage.metersPerPixel', 'metersPerPixel must equal knownDistanceM divided by the scale line length in pixels');
    }
  }

  function trunkCellFor(planting, grid) {
    const column = Math.min(grid.nx - 1, Math.floor(planting.shape.cx / CELL_MM));
    const row = Math.min(grid.ny - 1, Math.floor(planting.shape.cy / CELL_MM));
    return row * grid.nx + column;
  }

  function validateProject(project) {
    validateStructure(project);
    if (project.site.boundary === null) fail('site.boundary', 'Draw a site boundary before the plan can be analyzed');
    const canonical = canonicalize(cloneData(project));
    validateRangeRules(canonical);
    validateCrossField(canonical);
    return canonical;
  }

  function parseProject(jsonText) {
    if (typeof jsonText !== 'string') fail('', 'Project text must be a string');
    if (new TextEncoder().encode(jsonText).length > MAX_IMPORT_BYTES) fail('', 'The project file is larger than 2 MiB');
    let parsed;
    try {
      parsed = JSON.parse(jsonText);
    } catch (error) {
      fail('', 'The project file is not valid JSON. ' + error.message);
    }
    return validateProject(parsed);
  }

  function serializeProject(project) {
    return stableStringify(validateProject(project)) + '\n';
  }

  // ---------------------------------------------------------------------------------------------
  // Scenario raster
  // ---------------------------------------------------------------------------------------------

  function conversionFor(planting) {
    if (planting.phase === 'baseline' || planting.groundAction === 'none') return null;
    if (planting.kind === 'tree') {
      return { coverKey: 'open-space-good', shape: { type: 'circle', cx: planting.shape.cx, cy: planting.shape.cy, r: planting.pitRadiusMm } };
    }
    return { coverKey: planting.kind === 'shrub-mass' ? 'brush-good' : 'meadow', shape: planting.shape };
  }

  function treeMaturityYears(planting, library) {
    const species = library[planting.speciesMix[0].speciesId];
    return resolveSpeciesDefaults(species).maturityYears;
  }

  function vegetationShapeFor(planting, year, library) {
    if (planting.kind !== 'tree' || year === null || planting.phase === 'baseline') return planting.shape;
    const scaled = roundHalfAwayFromZero(planting.shape.r * growthFraction(year, treeMaturityYears(planting, library)));
    return { type: 'circle', cx: planting.shape.cx, cy: planting.shape.cy, r: Math.max(0, scaled) };
  }

  // Season-independent and season-specific planting coefficients used by every model.
  function plantingModel(project, planting, library) {
    const overrides = project.settings.modelOverrides;
    const leafOn = effectiveSpeciesProperties(planting.speciesMix, library, 'leaf-on', overrides);
    const model = {
      kind: planting.kind,
      leafOn,
      effectiveKc: leafOn.effectiveKc,
      layer: planting.kind === 'shrub-mass' ? 'shrub' : 'forb-grass-bed',
      habit: null,
      maturityYears: null,
      baseLai: 0,
      leafAreaMethod: null,
      matureLeafAreaM2: 0,
      kcBySeason: { 'leaf-on': leafOn.effectiveKcSeasonal, 'leaf-off': 0 },
      laiBySeason: { 'leaf-on': 0, 'leaf-off': 0 },
      shadeBySeason: { 'leaf-on': 0, 'leaf-off': 0 },
    };
    if (planting.kind === 'tree') {
      const species = library[planting.speciesMix[0].speciesId];
      const resolved = resolveSpeciesDefaults(species);
      const drawnRadius = planting.shape.r;
      const speciesRadius = species.matureCrownDiameterM * 1000 / 2;
      const resizeScale = drawnRadius / speciesRadius;
      const estimate = estimateNowakLeafArea({
        crownHeightM: species.crownHeightM * resizeScale,
        crownDiameterM: 2 * drawnRadius / 1000,
        shadeInterception: species.shadeInterception,
        defaultLAI: species.defaultLAI,
        habit: species.habit,
        layer: species.layer,
      });
      model.layer = species.layer;
      model.habit = species.habit;
      model.maturityYears = resolved.maturityYears;
      model.baseLai = estimate.lai;
      model.leafAreaMethod = estimate.method;
      model.matureLeafAreaM2 = estimate.leafAreaM2;
      for (let s = 0; s < SEASONS.length; s += 1) {
        const season = SEASONS[s];
        model.kcBySeason[season] = species.kcMid * seasonalFactorForHabit(species.habit, season, overrides);
        model.laiBySeason[season] = estimate.lai * leafFractionForHabit(species.habit, season, overrides);
        model.shadeBySeason[season] = species.shadeInterception * shadeMultiplierForHabit(species.habit, season, overrides);
      }
      return model;
    }
    for (let s = 0; s < SEASONS.length; s += 1) {
      const season = SEASONS[s];
      const props = season === 'leaf-on' ? leafOn : effectiveSpeciesProperties(planting.speciesMix, library, season, overrides);
      model.kcBySeason[season] = props.effectiveKcSeasonal;
      model.laiBySeason[season] = planting.kind === 'shrub-mass' ? props.effectiveLAISeasonal : 0;
      model.shadeBySeason[season] = planting.kind === 'shrub-mass' ? props.effectiveShadeSeasonal : 0;
    }
    return model;
  }

  function buildScenario(project, grid, phase, year, mature, light) {
    const n = grid.nx * grid.ny;
    const season = project.climate.season;
    const cover = freshGroundCover(project, grid);
    const surfaceEntries = [];
    const paintSurfaces = (wanted) => {
      for (let i = 0; i < project.surfaces.length; i += 1) {
        const surface = project.surfaces[i];
        if (surface.phase !== wanted) continue;
        const cells = collectShapeCells(surface.shape, grid);
        const coverIndex = COVER_INDEX[surface.surfaceType];
        for (let c = 0; c < cells.length; c += 1) cover[cells[c]] = coverIndex;
        surfaceEntries.push({ surface, index: i, cells });
      }
    };
    paintSurfaces('baseline');
    const baselineSurfaceCover = phase === 'proposed' ? cover.slice() : null;
    if (phase === 'proposed') paintSurfaces('proposed');
    const surfaceCover = cover.slice();

    const library = speciesLibrary(project);
    const entries = [];
    for (let i = 0; i < project.plantings.length; i += 1) {
      const planting = project.plantings[i];
      if (planting.phase === 'proposed' && phase !== 'proposed') continue;
      const vegetationShape = vegetationShapeFor(planting, mature ? null : year, library);
      const conversion = conversionFor(planting);
      entries.push({
        planting,
        projectIndex: i,
        id: planting.id,
        kind: planting.kind,
        isCanopy: planting.kind !== 'herb-bed',
        model: plantingModel(project, planting, library),
        vegetationShape,
        vegetationCells: collectShapeCells(vegetationShape, grid),
        conversionShape: conversion ? conversion.shape : null,
        conversionCells: conversion ? collectShapeCells(conversion.shape, grid) : null,
        conversionCoverKey: conversion ? conversion.coverKey : null,
        rank: 0,
      });
    }
    const sortedIds = entries.map((entry) => entry.id).sort(bytesCompare);
    const rankById = new Map(sortedIds.map((id, rank) => [id, rank]));

    const canopyCount = new Uint16Array(n);
    const lowVegetationCount = new Uint16Array(n);
    const shadeProduct = light ? null : new Float64Array(n).fill(1);
    const cellLai = light ? null : new Float64Array(n);
    const hasTree = light ? null : new Uint8Array(n);
    const dominant = light ? null : new Int32Array(n).fill(-1);
    const bestKc = light ? null : new Float64Array(n).fill(-1);
    const bestRank = light ? null : new Int32Array(n).fill(-1);

    for (let k = 0; k < entries.length; k += 1) {
      const entry = entries[k];
      entry.rank = rankById.get(entry.id);
      const model = entry.model;
      const cells = entry.vegetationCells;
      const kc = model.kcBySeason[season];
      const isCanopy = entry.isCanopy;
      for (let c = 0; c < cells.length; c += 1) {
        const index = cells[c];
        if (isCanopy) canopyCount[index] += 1;
        else lowVegetationCount[index] += 1;
        if (!light) {
          if (isCanopy) {
            shadeProduct[index] *= 1 - Math.min(SHADE_CAP, model.shadeBySeason[season]);
            cellLai[index] += model.laiBySeason[season];
            if (entry.kind === 'tree') hasTree[index] = 1;
          }
          if (kc > bestKc[index] || (kc === bestKc[index] && entry.rank < bestRank[index])) {
            bestKc[index] = kc;
            bestRank[index] = entry.rank;
            dominant[index] = k;
          }
        }
      }
      if (entry.conversionCells) {
        const coverIndex = COVER_INDEX[entry.conversionCoverKey];
        const conversionCells = entry.conversionCells;
        for (let c = 0; c < conversionCells.length; c += 1) cover[conversionCells[c]] = coverIndex;
      }
    }

    const coverCounts = {};
    const canopyUnion = [];
    let lowVegetationUnion = 0;
    let canopyOverlap = 0;
    let boundaryCellCount = 0;
    for (let index = 0; index < n; index += 1) {
      if (cover[index] === OUTSIDE_CELL) continue;
      boundaryCellCount += 1;
      const key = RASTER_COVER_KEYS[cover[index]];
      coverCounts[key] = (coverCounts[key] || 0) + 1;
      if (canopyCount[index] >= 1) {
        canopyUnion.push(index);
        if (canopyCount[index] >= 2) canopyOverlap += 1;
      }
      if (lowVegetationCount[index] >= 1) lowVegetationUnion += 1;
    }
    const plantingVegetationCounts = {};
    const plantingConversionCounts = {};
    for (let k = 0; k < entries.length; k += 1) {
      plantingVegetationCounts[entries[k].id] = entries[k].vegetationCells.length;
      if (entries[k].conversionCells) plantingConversionCounts[entries[k].id] = entries[k].conversionCells.length;
    }
    return {
      phase,
      year,
      mature,
      light,
      nx: grid.nx,
      ny: grid.ny,
      mask: grid.mask,
      boundaryCellCount,
      cover,
      surfaceCover,
      baselineSurfaceCover,
      canopyCount,
      lowVegetationCount,
      shadeProduct,
      cellLai,
      hasTree,
      dominant,
      surfaceEntries,
      entries,
      coverCounts,
      plantingVegetationCounts,
      plantingConversionCounts,
      canopyUnionCellCount: canopyUnion.length,
      canopyUnionCellIndices: Uint32Array.from(canopyUnion),
      lowVegetationUnionCellCount: lowVegetationUnion,
      canopyOverlapCellCount: canopyOverlap,
    };
  }

  function assertYear(year) {
    if (!Number.isInteger(year) || year < 0) throw new TypeError('year must be a nonnegative integer');
  }

  function rasterizeProject(project, year) {
    assertYear(year);
    const grid = buildGrid(project.site.boundary);
    return {
      nx: grid.nx,
      ny: grid.ny,
      latticeCellCount: grid.nx * grid.ny,
      boundaryCellCount: grid.boundaryCellIndices.length,
      boundaryCellIndices: grid.boundaryCellIndices,
      mask: grid.mask,
      baseline: buildScenario(project, grid, 'baseline', year, false, false),
      proposed: buildScenario(project, grid, 'proposed', year, false, false),
      matureDesign: {
        baseline: buildScenario(project, grid, 'baseline', year, true, true),
        proposed: buildScenario(project, grid, 'proposed', year, true, true),
      },
    };
  }

  // ---------------------------------------------------------------------------------------------
  // Model sections
  // ---------------------------------------------------------------------------------------------

  function groundEtCoefficient(coverKey, season, overrides) {
    const map = overrides ? overrides.groundEtCoefficientByCoverKey : undefined;
    const key = ET_KEY_FOR_COVER[coverKey];
    const base = map && hasOwn(map, key) ? map[key] : GROUND_ET_COEFFICIENTS[key];
    if (key === 'bare-compacted' || key === IMPLICIT_NAME) return base;
    return base * seasonalFactorForHabit('herbaceous', season, overrides);
  }

  function scenarioGeometry(project, scenario) {
    const rasterSiteAreaM2 = scenario.boundaryCellCount * CELL_AREA_M2;
    let imperviousCells = 0;
    for (let k = 0; k < RASTER_COVER_KEYS.length; k += 1) {
      if (isImperviousCover(RASTER_COVER_KEYS[k])) imperviousCells += scenario.coverCounts[RASTER_COVER_KEYS[k]] || 0;
    }
    const imperviousAreaM2 = imperviousCells * CELL_AREA_M2;
    return {
      rasterSiteAreaM2,
      boundaryCellCount: scenario.boundaryCellCount,
      idealBoundaryAreaM2: idealShapeAreaM2(project.site.boundary),
      imperviousAreaM2,
      imperviousPct: 100 * imperviousAreaM2 / rasterSiteAreaM2,
    };
  }

  function lowVegetationOnlyCells(scenario) {
    let count = 0;
    const cover = scenario.cover;
    for (let index = 0; index < cover.length; index += 1) {
      if (cover[index] === OUTSIDE_CELL) continue;
      if (scenario.lowVegetationCount[index] >= 1 && scenario.canopyCount[index] === 0) count += 1;
    }
    return count;
  }

  function canopyMetrics(scenario) {
    const canopyAreaM2 = scenario.canopyUnionCellCount * CELL_AREA_M2;
    const lowVegetationAreaM2 = scenario.lowVegetationUnionCellCount * CELL_AREA_M2;
    const rasterSiteAreaM2 = scenario.boundaryCellCount * CELL_AREA_M2;
    let leafArea = 0;
    const cellLai = scenario.cellLai;
    const cover = scenario.cover;
    for (let index = 0; index < cover.length; index += 1) {
      if (cover[index] === OUTSIDE_CELL || cellLai[index] <= 0) continue;
      leafArea += Math.min(LAI_CAP, cellLai[index]) * CELL_AREA_M2;
    }
    return {
      canopyAreaM2,
      canopyPct: 100 * canopyAreaM2 / rasterSiteAreaM2,
      lowVegetationAreaM2,
      lowVegetationPct: 100 * lowVegetationAreaM2 / rasterSiteAreaM2,
      lowVegetationOnlyAreaM2: lowVegetationOnlyCells(scenario) * CELL_AREA_M2,
      leafAreaM2: leafArea,
      canopyOverlapCellCount: scenario.canopyOverlapCellCount,
      canopyOverlapRatio: scenario.canopyUnionCellCount === 0 ? null : scenario.canopyOverlapCellCount / scenario.canopyUnionCellCount,
    };
  }

  function evapotranspirationMetrics(project, scenario) {
    const reference = computeReferenceEvapotranspiration(project.climate);
    const et0DemandMmDay = Math.max(0, reference.et0MmDay);
    const season = project.climate.season;
    const overrides = project.settings.modelOverrides;
    const coefficientByCover = [];
    for (let k = 0; k < RASTER_COVER_KEYS.length; k += 1) {
      coefficientByCover[k] = groundEtCoefficient(RASTER_COVER_KEYS[k], season, overrides);
    }
    const cover = scenario.cover;
    const dominant = scenario.dominant;
    const entries = scenario.entries;
    const plantingLitersDay = {};
    for (let k = 0; k < entries.length; k += 1) plantingLitersDay[entries[k].id] = 0;
    let litersDay = 0;
    for (let index = 0; index < cover.length; index += 1) {
      if (cover[index] === OUTSIDE_CELL) continue;
      const owner = dominant[index];
      const coefficient = owner >= 0 ? entries[owner].model.kcBySeason[season] : coefficientByCover[cover[index]];
      const liters = et0DemandMmDay * coefficient * CELL_AREA_M2;
      litersDay += liters;
      if (owner >= 0) plantingLitersDay[entries[owner].id] += liters;
    }
    return {
      signedEt0MmDay: reference.et0MmDay,
      et0DemandMmDay,
      litersDay,
      latentEnergyKwhDay: latentEnergyKwhDay(litersDay),
      plantingLitersDay,
    };
  }

  function bandFor(meanC) {
    if (meanC === null) return { low: null, high: null };
    return { low: Math.max(0, Math.min(25, meanC * 0.65)), high: Math.max(0, Math.min(25, meanC * 1.35)) };
  }

  function microclimateMetrics(project, scenario) {
    const solarFactor = solarFactorForRadiation(project.climate.netRadiationMJm2day);
    const overrides = project.settings.modelOverrides;
    const cover = scenario.cover;
    const shadeProduct = scenario.shadeProduct;
    const groups = {
      all: { sum: 0, cells: 0 },
      asphalt: { sum: 0, cells: 0 },
      concretePavers: { sum: 0, cells: 0 },
      roof: { sum: 0, cells: 0 },
    };
    const materialByCover = [];
    for (let k = 0; k < RASTER_COVER_KEYS.length; k += 1) {
      const key = RASTER_COVER_KEYS[k];
      materialByCover[k] = isTargetHardscapeCover(key) ? Math.min(1, absorptanceForSurface(key, overrides) / 0.90) : 0;
    }
    const surfaceDelta = new Float32Array(cover.length);
    for (let index = 0; index < cover.length; index += 1) {
      const coverIndex = cover[index];
      if (coverIndex === OUTSIDE_CELL) continue;
      const key = RASTER_COVER_KEYS[coverIndex];
      if (!isTargetHardscapeCover(key)) continue;
      const effectiveShade = Math.min(SHADE_CAP, 1 - shadeProduct[index]);
      const delta = Math.min(25, 25 * effectiveShade * materialByCover[coverIndex] * solarFactor);
      surfaceDelta[index] = delta;
      const weighted = delta * CELL_AREA_M2;
      groups.all.sum += weighted;
      groups.all.cells += 1;
      const group = key === ASPHALT ? groups.asphalt : isRoofCover(key) ? groups.roof : groups.concretePavers;
      group.sum += weighted;
      group.cells += 1;
    }
    const mean = (group) => (group.cells === 0 ? null : group.sum / (group.cells * CELL_AREA_M2));
    const meanC = mean(groups.all);
    const asphaltMean = mean(groups.asphalt);
    const concretePaversMean = mean(groups.concretePavers);
    const roofMean = mean(groups.roof);
    scenario.surfaceDeltaC = surfaceDelta;
    const air = estimateAirTemperatureBenefit({
      canopyUnionAreaM2: scenario.canopyUnionCellCount * CELL_AREA_M2,
      lowVegetationOnlyAreaM2: lowVegetationOnlyCells(scenario) * CELL_AREA_M2,
      rasterSiteAreaM2: scenario.boundaryCellCount * CELL_AREA_M2,
      et0Demand: Math.max(0, computeReferenceEvapotranspiration(project.climate).et0MmDay),
    });
    return {
      surfaceCoolingLowC: bandFor(meanC).low,
      surfaceCoolingMeanC: meanC,
      surfaceCoolingHighC: bandFor(meanC).high,
      targetHardscapeAreaM2: groups.all.cells * CELL_AREA_M2,
      asphaltSurfaceCoolingMeanC: asphaltMean,
      asphaltTargetAreaM2: groups.asphalt.cells * CELL_AREA_M2,
      concretePaversSurfaceCoolingMeanC: concretePaversMean,
      concretePaversTargetAreaM2: groups.concretePavers.cells * CELL_AREA_M2,
      roofSurfaceCoolingMeanC: roofMean,
      roofTargetAreaM2: groups.roof.cells * CELL_AREA_M2,
      airTemperatureScreeningLowC: air.lowC,
      airTemperatureScreeningCentralC: air.centralC,
      airTemperatureScreeningHighC: air.highC,
      effectiveVegetationAreaM2: air.effectiveVegetationAreaM2,
    };
  }

  function compositeCoefficient(coverCounts, valueForCover) {
    const keys = Object.keys(coverCounts).sort(bytesCompare);
    let numerator = 0;
    let totalArea = 0;
    for (let k = 0; k < keys.length; k += 1) {
      const area = coverCounts[keys[k]] * CELL_AREA_M2;
      numerator += area * valueForCover(keys[k]);
      totalArea += area;
    }
    return numerator / totalArea;
  }

  function stormwaterMetrics(project, scenario) {
    const overrides = project.settings.modelOverrides;
    const storm = project.storm;
    const soilGroup = project.site.soilGroup;
    const compositeCN = compositeCoefficient(scenario.coverCounts, (key) => lookupCurveNumber(CN_ROW_FOR_COVER[key], soilGroup));
    const rationalMap = overrides.rationalCByCoverKey;
    const compositeC = compositeCoefficient(scenario.coverCounts, (key) => {
      const row = RATIONAL_ROW_FOR_COVER[key];
      return hasOwn(rationalMap, row) ? rationalMap[row] : RATIONAL_C_TABLE[row];
    });
    const rasterSiteAreaM2 = scenario.boundaryCellCount * CELL_AREA_M2;
    const runoffDepth = scsRunoffDepthMm(storm.rainfallMm, compositeCN);
    const cover = scenario.cover;
    const cellLai = scenario.cellLai;
    const hasTree = scenario.hasTree;
    let grossInterceptionL = 0;
    let connectedL = 0;
    for (let index = 0; index < cover.length; index += 1) {
      if (cover[index] === OUTSIDE_CELL || cellLai[index] <= 0) continue;
      const interception = interceptionForCell({ rainfallMm: storm.rainfallMm, cellLAI: Math.min(LAI_CAP, cellLai[index]), hasTree: hasTree[index] === 1 }).interceptionL;
      grossInterceptionL += interception;
      if (isImperviousCover(RASTER_COVER_KEYS[cover[index]])) connectedL += interception;
    }
    const scsRunoffVolumeM3 = runoffDepth / 1000 * rasterSiteAreaM2;
    const connectedInterceptionCreditM3 = connectedL / 1000;
    return {
      compositeCN,
      scsRunoffDepthMm: runoffDepth,
      scsRunoffVolumeM3,
      grossInterceptionM3: grossInterceptionL / 1000,
      connectedInterceptionCreditM3,
      combinedRunoffVolumeM3: Math.max(0, scsRunoffVolumeM3 - connectedInterceptionCreditM3),
      compositeC,
      rationalPeakFlowM3s: rationalPeakFlowM3s(compositeC, storm.intensityMmPerHour, rasterSiteAreaM2 / 10000),
    };
  }

  function biodiversityMetrics(project, scenario) {
    const library = speciesLibrary(project);
    const speciesAreas = [];
    for (let k = 0; k < scenario.entries.length; k += 1) {
      const entry = scenario.entries[k];
      const area = entry.vegetationCells.length * CELL_AREA_M2;
      const mix = entry.planting.speciesMix;
      for (let m = 0; m < mix.length; m += 1) {
        if (mix[m].share > 0) speciesAreas.push({ speciesId: mix[m].speciesId, areaM2: mix[m].share * area });
      }
    }
    const components = computeDiversityComponents(speciesAreas, library, project.site.regionTag);
    const combined = new Map();
    for (let i = 0; i < speciesAreas.length; i += 1) {
      combined.set(speciesAreas[i].speciesId, (combined.get(speciesAreas[i].speciesId) || 0) + speciesAreas[i].areaM2);
    }
    const speciesRows = Array.from(combined.keys()).filter((id) => combined.get(id) > 0).sort(bytesCompare).map((id) => {
      const record = library[id];
      return {
        speciesId: id,
        commonName: record.commonName,
        scientificName: record.scientificName,
        layer: record.layer,
        areaM2: combined.get(id),
        native: isNativeForRegion(record, project.site.regionTag),
        bloomMonths: record.bloomMonths.slice(),
        pollinatorValue: record.pollinatorValue,
      };
    });
    return Object.assign({}, components, { speciesAreas, speciesRows });
  }

  function scenarioSections(project, scenario) {
    return {
      geometry: scenarioGeometry(project, scenario),
      canopy: canopyMetrics(scenario),
      evapotranspiration: evapotranspirationMetrics(project, scenario),
      microclimate: microclimateMetrics(project, scenario),
      stormwater: stormwaterMetrics(project, scenario),
      biodiversity: biodiversityMetrics(project, scenario),
      cells: scenario,
    };
  }

  function computeGeometry(project, rasterBundle) {
    return {
      baseline: scenarioGeometry(project, rasterBundle.baseline),
      proposed: scenarioGeometry(project, rasterBundle.proposed),
    };
  }

  function computeCanopy(project, rasterBundle) {
    return { baseline: canopyMetrics(rasterBundle.baseline), proposed: canopyMetrics(rasterBundle.proposed) };
  }

  function computeEvapotranspiration(project, rasterBundle) {
    return {
      baseline: evapotranspirationMetrics(project, rasterBundle.baseline),
      proposed: evapotranspirationMetrics(project, rasterBundle.proposed),
    };
  }

  function computeMicroclimate(project, rasterBundle) {
    return {
      baseline: microclimateMetrics(project, rasterBundle.baseline),
      proposed: microclimateMetrics(project, rasterBundle.proposed),
    };
  }

  function computeStormwater(project, rasterBundle) {
    return {
      baseline: stormwaterMetrics(project, rasterBundle.baseline),
      proposed: stormwaterMetrics(project, rasterBundle.proposed),
    };
  }

  function computeBiodiversity(project, rasterBundle) {
    return {
      baseline: biodiversityMetrics(project, rasterBundle.baseline),
      proposed: biodiversityMetrics(project, rasterBundle.proposed),
    };
  }

  function signedDifference(baselineValue, proposedValue) {
    if (baselineValue === null || proposedValue === null) return null;
    return proposedValue - baselineValue;
  }

  function reduction(baselineValue, proposedValue) {
    if (baselineValue === null || proposedValue === null) return null;
    return baselineValue - proposedValue;
  }

  function reductionPct(baselineValue, proposedValue) {
    if (baselineValue === null || proposedValue === null || baselineValue === 0) return null;
    return 100 * (baselineValue - proposedValue) / baselineValue;
  }

  function computeDelta(baseline, proposed) {
    return {
      canopyAreaBenefitM2: signedDifference(baseline.canopy.canopyAreaM2, proposed.canopy.canopyAreaM2),
      canopyPctBenefitPoints: signedDifference(baseline.canopy.canopyPct, proposed.canopy.canopyPct),
      lowVegetationAreaBenefitM2: signedDifference(baseline.canopy.lowVegetationAreaM2, proposed.canopy.lowVegetationAreaM2),
      lowVegetationPctBenefitPoints: signedDifference(baseline.canopy.lowVegetationPct, proposed.canopy.lowVegetationPct),
      leafAreaBenefitM2: signedDifference(baseline.canopy.leafAreaM2, proposed.canopy.leafAreaM2),
      imperviousAreaReductionM2: reduction(baseline.geometry.imperviousAreaM2, proposed.geometry.imperviousAreaM2),
      imperviousPctReductionPoints: reduction(baseline.geometry.imperviousPct, proposed.geometry.imperviousPct),
      evapotranspirationDeltaLDay: signedDifference(baseline.evapotranspiration.litersDay, proposed.evapotranspiration.litersDay),
      latentEnergyBenefitKwhDay: signedDifference(baseline.evapotranspiration.latentEnergyKwhDay, proposed.evapotranspiration.latentEnergyKwhDay),
      surfaceCoolingBenefitC: signedDifference(baseline.microclimate.surfaceCoolingMeanC, proposed.microclimate.surfaceCoolingMeanC),
      airTemperatureScreeningBenefitC: signedDifference(baseline.microclimate.airTemperatureScreeningCentralC, proposed.microclimate.airTemperatureScreeningCentralC),
      scsRunoffVolumeReductionM3: reduction(baseline.stormwater.scsRunoffVolumeM3, proposed.stormwater.scsRunoffVolumeM3),
      scsRunoffVolumeReductionPct: reductionPct(baseline.stormwater.scsRunoffVolumeM3, proposed.stormwater.scsRunoffVolumeM3),
      combinedRunoffVolumeReductionM3: reduction(baseline.stormwater.combinedRunoffVolumeM3, proposed.stormwater.combinedRunoffVolumeM3),
      combinedRunoffVolumeReductionPct: reductionPct(baseline.stormwater.combinedRunoffVolumeM3, proposed.stormwater.combinedRunoffVolumeM3),
      rationalPeakFlowReductionM3s: reduction(baseline.stormwater.rationalPeakFlowM3s, proposed.stormwater.rationalPeakFlowM3s),
      rationalPeakFlowReductionPct: reductionPct(baseline.stormwater.rationalPeakFlowM3s, proposed.stormwater.rationalPeakFlowM3s),
      biodiversityScoreBenefit: signedDifference(baseline.biodiversity.score, proposed.biodiversity.score),
    };
  }

  // ---------------------------------------------------------------------------------------------
  // Maintenance and multi-year water budget
  // ---------------------------------------------------------------------------------------------

  function allocateDominant(cellsList, kcList, rankList, cellCount) {
    const bestKc = new Float64Array(cellCount).fill(-1);
    const bestRank = new Int32Array(cellCount).fill(-1);
    for (let k = 0; k < cellsList.length; k += 1) {
      const cells = cellsList[k];
      const kc = kcList[k];
      const rank = rankList[k];
      for (let c = 0; c < cells.length; c += 1) {
        const index = cells[c];
        if (kc > bestKc[index] || (kc === bestKc[index] && rank < bestRank[index])) {
          bestKc[index] = kc;
          bestRank[index] = rank;
        }
      }
    }
    return cellsList.map((cells, k) => {
      let count = 0;
      for (let c = 0; c < cells.length; c += 1) if (bestRank[cells[c]] === rankList[k]) count += 1;
      return count;
    });
  }

  function computeBudget(project) {
    const settings = project.settings;
    const library = speciesLibrary(project);
    const grid = buildGrid(project.site.boundary);
    const cellCount = grid.nx * grid.ny;
    const scope = [];
    for (let i = 0; i < project.plantings.length; i += 1) {
      const planting = project.plantings[i];
      if (planting.phase === 'proposed' || settings.includeExistingInBudget) scope.push(planting);
    }
    const models = scope.map((planting) => plantingModel(project, planting, library));
    const zones = models.map((model) => hydrozoneForKc(model.effectiveKc));
    const ranks = new Map(scope.map((planting) => planting.id).slice().sort(bytesCompare).map((id, rank) => [id, rank]));
    const rankList = scope.map((planting) => ranks.get(planting.id));
    const kcList = models.map((model) => model.kcBySeason['leaf-on']);
    const initialUnits = scope.map((planting) => (planting.kind === 'tree' ? 1 : collectShapeCells(planting.shape, grid).length * CELL_AREA_M2));
    const et0DemandMmDay = Math.max(0, computeReferenceEvapotranspiration(project.climate).et0MmDay);
    const annualRows = [];
    for (let y = 0; y < BUDGET_YEARS.length; y += 1) {
      const year = BUDGET_YEARS[y];
      const cellsList = scope.map((planting) => collectShapeCells(vegetationShapeFor(planting, year, library), grid));
      const allocatedCells = allocateDominant(cellsList, kcList, rankList, cellCount);
      const hydrozones = [];
      let rawDeficitL = 0;
      let irrigationDeficitL = 0;
      for (let z = 0; z < HYDROZONES.length; z += 1) {
        const zone = HYDROZONES[z];
        let allocatedAreaM2 = 0;
        let weightSum = 0;
        let kcWeighted = 0;
        let proposedIrrigatedAreaM2 = 0;
        let existingIrrigatedAreaM2 = 0;
        for (let k = 0; k < scope.length; k += 1) {
          if (zones[k] !== zone) continue;
          const area = allocatedCells[k] * CELL_AREA_M2;
          allocatedAreaM2 += area;
          const survival = scope[k].phase === 'proposed'
            ? survivalRatio(year, models[k].leafOn.effectiveFirstYearLossFraction, models[k].leafOn.effectiveAnnualLossFraction) : 1;
          const weight = area * survival;
          weightSum += weight;
          kcWeighted += weight * kcList[k];
          if (scope[k].phase === 'proposed') proposedIrrigatedAreaM2 += area * survival;
          else existingIrrigatedAreaM2 += area;
        }
        if (!(weightSum > 0)) continue;
        const zoneKcSeasonal = kcWeighted / weightSum;
        const demand = zoneWaterDemand({
          et0DemandMmDay,
          zoneKcSeasonal,
          growingSeasonDays: settings.growingSeasonDays,
          seasonalRainfallMm: settings.seasonalRainfallMm,
          effectiveRainFraction: settings.effectiveRainFraction,
          proposedIrrigatedAreaM2,
          existingIrrigatedAreaM2,
          establishmentWaterMultiplier: establishmentWaterMultiplier(year, settings.establishmentWaterMultipliers),
          irrigationEfficiency: settings.irrigationEfficiency,
        });
        rawDeficitL += demand.rawDeficitVolumeL;
        irrigationDeficitL += demand.adjustedIrrigationVolumeL;
        hydrozones.push({
          zone,
          zoneKcSeasonal,
          allocatedAreaM2,
          proposedIrrigatedAreaM2,
          existingIrrigatedAreaM2,
          rawDeficitVolumeL: demand.rawDeficitVolumeL,
          adjustedIrrigationVolumeL: demand.adjustedIrrigationVolumeL,
        });
      }
      let maintenanceHours = 0;
      let expectedLossPlants = 0;
      let expectedLossAreaM2 = 0;
      let replacementCostUnits = 0;
      for (let k = 0; k < scope.length; k += 1) {
        const planting = scope[k];
        const model = models[k];
        const existing = planting.phase === 'baseline';
        const survival = existing ? 1 : survivalRatio(year, model.leafOn.effectiveFirstYearLossFraction, model.leafOn.effectiveAnnualLossFraction);
        const expectedUnits = planting.kind === 'tree' ? survival : initialUnits[k] * survival;
        const laborMultiplier = existing ? 1 : establishmentLaborMultiplier(year, settings.establishmentLaborMultipliers);
        maintenanceHours += model.leafOn.effectiveMaintenanceHoursPerUnitYear * expectedUnits * laborMultiplier;
        if (existing || year === 0) continue;
        const previous = survivalRatio(year - 1, model.leafOn.effectiveFirstYearLossFraction, model.leafOn.effectiveAnnualLossFraction);
        const lostUnits = initialUnits[k] * (previous - survival);
        if (planting.kind === 'tree') expectedLossPlants += lostUnits;
        else expectedLossAreaM2 += lostUnits;
        replacementCostUnits += lostUnits * model.leafOn.effectiveInstallationCostPerUnit;
      }
      annualRows.push({ year, irrigationDeficitL, maintenanceHours, replacementCostUnits, rawDeficitL, expectedLossPlants, expectedLossAreaM2, hydrozones });
    }
    let installationCostUnits = 0;
    for (let k = 0; k < scope.length; k += 1) {
      if (scope[k].phase === 'proposed') installationCostUnits += initialUnits[k] * models[k].leafOn.effectiveInstallationCostPerUnit;
    }
    const schedule = computeCostSchedule(annualRows, installationCostUnits, settings.waterCostPerM3, settings.laborRatePerHour);
    const annualSeries = annualRows.map((row, index) => Object.assign({}, row, {
      waterCostUnits: schedule.years[index].waterCostUnits,
      laborCostUnits: schedule.years[index].laborCostUnits,
      annualCostUnits: schedule.years[index].annualCostUnits,
      totalCostUnits: schedule.years[index].totalCostUnits,
    }));
    const snapshots = {};
    for (let y = 0; y < BUDGET_SNAPSHOT_YEARS.length; y += 1) {
      snapshots[String(BUDGET_SNAPSHOT_YEARS[y])] = annualSeries[BUDGET_SNAPSHOT_YEARS[y]];
    }
    let tenYearIrrigationL = 0;
    let tenYearMaintenanceHours = 0;
    for (let y = 0; y <= 9; y += 1) {
      tenYearIrrigationL += annualSeries[y].irrigationDeficitL;
      tenYearMaintenanceHours += annualSeries[y].maintenanceHours;
    }
    return {
      snapshots,
      annualSeries,
      totals: {
        tenYearIrrigationL,
        tenYearMaintenanceHours,
        installationCostUnits,
        tenYearCostUnits: schedule.tenYearCostUnits,
      },
    };
  }

  // ---------------------------------------------------------------------------------------------
  // Nonfatal warnings
  // ---------------------------------------------------------------------------------------------

  function warning(code, objectId, message, details) {
    return { code, objectId: objectId || '', message, details: details || {} };
  }

  function cellBounds(shape) {
    const rows = shapeLatticeRows(shape);
    return { i0: rows.i0, i1: rows.i1, j0: rows.j0, j1: rows.j1 };
  }

  function boundsOverlap(a, b) {
    return a.i0 <= b.i1 && b.i0 <= a.i1 && a.j0 <= b.j1 && b.j0 <= a.j1;
  }

  function sharesAnyCell(a, b) {
    let i = 0;
    let j = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) return true;
      if (a[i] < b[j]) i += 1;
      else j += 1;
    }
    return false;
  }

  function computeWarnings(project, raster) {
    const warnings = [];
    const proposed = raster.proposed;
    const mature = raster.matureDesign.proposed;
    const geometry = scenarioGeometry(project, proposed);
    const relativeDifference = Math.abs(geometry.rasterSiteAreaM2 - geometry.idealBoundaryAreaM2) / geometry.idealBoundaryAreaM2;
    if (relativeDifference > 0.10) {
      warnings.push(warning('raster-area-mismatch', '', 'The sampled site area differs from the drawn area by more than 10 percent, so curved or diagonal edges are approximated on the 0.25 m grid.'));
    }

    for (let k = 0; k < proposed.surfaceEntries.length; k += 1) {
      const entry = proposed.surfaceEntries[k];
      if (countShapeCells(entry.surface.shape) !== entry.cells.length) {
        warnings.push(warning('shape-clipped', entry.surface.id, 'Part of this surface lies outside the site boundary and is clipped.'));
      }
    }
    for (let k = 0; k < mature.entries.length; k += 1) {
      const entry = mature.entries[k];
      const planting = entry.planting;
      const clipped = countShapeCells(entry.vegetationShape) !== entry.vegetationCells.length;
      const pitClipped = planting.kind === 'tree' && planting.groundAction === 'depave-plant' &&
        countShapeCells(conversionFor(planting).shape) !== proposed.entries[k].conversionCells.length;
      if (clipped || pitClipped) {
        warnings.push(warning('shape-clipped', planting.id, 'Part of this ' + (planting.kind === 'tree' ? 'crown' : 'footprint') + ' lies outside the site boundary and is clipped.'));
      }
    }

    const canopyEntries = mature.entries.filter((entry) => entry.isCanopy);
    const boundsList = canopyEntries.map((entry) => cellBounds(entry.vegetationShape));
    const union = mature.canopyUnionCellCount;
    for (let a = 0; a < canopyEntries.length; a += 1) {
      for (let b = a + 1; b < canopyEntries.length; b += 1) {
        if (!boundsOverlap(boundsList[a], boundsList[b])) continue;
        if (sharesAnyCell(canopyEntries[a].vegetationCells, canopyEntries[b].vegetationCells)) {
          const first = canopyEntries[a].id < canopyEntries[b].id ? canopyEntries[a].id : canopyEntries[b].id;
          const second = canopyEntries[a].id < canopyEntries[b].id ? canopyEntries[b].id : canopyEntries[a].id;
          warnings.push(warning('canopy-overlap', first, 'These mature crowns overlap, so their union is smaller than the sum of their areas.', { otherId: second }));
        }
      }
    }
    if (union > 0 && mature.canopyOverlapCellCount / union > 0.20) {
      warnings.push(warning('excessive-canopy-overlap', '', 'More than 20 percent of the mature canopy union is covered by two or more crowns.'));
    }

    const trees = project.plantings.filter((planting) => planting.kind === 'tree');
    for (let a = 0; a < trees.length; a += 1) {
      for (let b = a + 1; b < trees.length; b += 1) {
        const dx = trees[a].shape.cx - trees[b].shape.cx;
        const dy = trees[a].shape.cy - trees[b].shape.cy;
        if (dx * dx + dy * dy < 1000000) {
          const first = trees[a].id < trees[b].id ? trees[a].id : trees[b].id;
          const second = trees[a].id < trees[b].id ? trees[b].id : trees[a].id;
          warnings.push(warning('close-trunks', first, 'These trunks stand less than 1 m apart.', { otherId: second }));
        }
      }
    }

    for (let k = 0; k < proposed.entries.length; k += 1) {
      const entry = proposed.entries[k];
      if (!entry.conversionCells) continue;
      let touchesRoof = false;
      for (let c = 0; c < entry.conversionCells.length; c += 1) {
        if (isRoofCover(RASTER_COVER_KEYS[proposed.surfaceCover[entry.conversionCells[c]]])) {
          touchesRoof = true;
          break;
        }
      }
      if (touchesRoof) warnings.push(warning('roof-conversion', entry.id, 'This planting converts roof cells, which represents building removal rather than ordinary planting.'));
      if (entry.planting.kind === 'tree' && entry.planting.groundAction === 'depave-plant') {
        const drawnDiameterM = 2 * entry.planting.shape.r / 1000;
        if (2 * entry.planting.pitRadiusMm / 1000 < 0.20 * drawnDiameterM) {
          warnings.push(warning('small-tree-pit', entry.id, 'The planting pit is narrower than 20 percent of the mature crown, so root space and soil volume deserve a closer look.'));
        }
      }
    }

    const proposedSurfaces = proposed.surfaceEntries.filter((entry) => entry.surface.phase === 'proposed');
    if (proposed.baselineSurfaceCover) {
      const baselineCover = proposed.baselineSurfaceCover;
      const changed = new Uint8Array(proposed.cover.length);
      for (let index = 0; index < changed.length; index += 1) {
        if (isRoofCover(RASTER_COVER_KEYS[baselineCover[index]]) !== isRoofCover(RASTER_COVER_KEYS[proposed.surfaceCover[index]])) changed[index] = 1;
      }
      const lastSurfaceByCell = new Map();
      for (let s = 0; s < proposedSurfaces.length; s += 1) {
        const cells = proposedSurfaces[s].cells;
        for (let c = 0; c < cells.length; c += 1) {
          if (changed[cells[c]]) lastSurfaceByCell.set(cells[c], s);
        }
      }
      const attributed = new Set(lastSurfaceByCell.values());
      attributed.forEach((s) => warnings.push(warning('building-footprint-change', proposedSurfaces[s].surface.id, 'This surface adds or removes roof cells, which is a building footprint change rather than ordinary landscaping.')));
    }

    const proposedBounds = proposedSurfaces.map((entry) => cellBounds(entry.surface.shape));
    for (let k = 0; k < proposed.entries.length; k += 1) {
      const entry = proposed.entries[k];
      if (!entry.conversionCells) continue;
      const bounds = cellBounds(entry.conversionShape);
      for (let s = 0; s < proposedSurfaces.length; s += 1) {
        if (boundsOverlap(bounds, proposedBounds[s]) && sharesAnyCell(entry.conversionCells, proposedSurfaces[s].cells)) {
          warnings.push(warning('planting-surface-conflict', entry.id, 'This planting conversion shares cells with a proposed surface. The conversion wins the final ground cover.', { otherId: proposedSurfaces[s].surface.id }));
        }
      }
    }

    const storm = project.storm;
    const scale = Math.max(1, storm.rainfallMm, storm.intensityMmPerHour * storm.durationHours);
    if (Math.abs(storm.rainfallMm - storm.intensityMmPerHour * storm.durationHours) / scale > 0.05) {
      warnings.push(warning('storm-depth-intensity-mismatch', '', 'Rainfall depth and intensity times duration differ by more than 5 percent. Intensity should represent the time of concentration, and Leaf City does not derive intensity duration frequency curves.'));
    }
    const et0 = computeReferenceEvapotranspiration(project.climate).et0MmDay;
    if (et0 < 0) warnings.push(warning('negative-et0', '', 'Reference evapotranspiration is below zero, so irrigation demand is floored at zero.'));
    const overrides = project.settings.modelOverrides;
    const paths = [];
    for (let k = 0; k < MODEL_OVERRIDE_KEYS.length; k += 1) {
      const key = MODEL_OVERRIDE_KEYS[k];
      const keys = Object.keys(overrides[key]);
      for (let m = 0; m < keys.length; m += 1) paths.push('settings.modelOverrides.' + key + '.' + keys[m]);
    }
    if (paths.length > 0) {
      paths.sort(bytesCompare);
      warnings.push(warning('model-override-active', '', 'Custom model coefficients are active, so results differ from the documented defaults.', { paths }));
    }

    const library = speciesLibrary(project);
    for (let k = 0; k < project.plantings.length; k += 1) {
      const planting = project.plantings[k];
      const zones = new Set();
      for (let m = 0; m < planting.speciesMix.length; m += 1) {
        const row = planting.speciesMix[m];
        if (row.share > 0) zones.add(hydrozoneForKc(library[row.speciesId].kcMid));
      }
      if (zones.size > 1) warnings.push(warning('hydrozone-mismatch', planting.id, 'Species in this mix have different water needs, so the mix is watered through one weighted proxy rather than separate zones.'));
    }

    const seen = new Set();
    return warnings
      .filter((item) => {
        const key = item.code + '|' + item.objectId + '|' + (item.details.otherId || '');
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort((a, b) => bytesCompare(a.code, b.code) || bytesCompare(a.objectId, b.objectId) || bytesCompare(a.details.otherId || '', b.details.otherId || ''));
  }

  // ---------------------------------------------------------------------------------------------
  // Full computation
  // ---------------------------------------------------------------------------------------------

  const METHOD_LABELS = deepFreeze({
    referenceEvapotranspiration: 'Published equation',
    cropCoefficient: 'Published equation',
    latentCooling: 'Published equation',
    surfaceShade: 'Source-calibrated estimate',
    airTemperature: 'Source-calibrated estimate',
    compositeCoefficients: 'Source-calibrated estimate',
    scsRunoff: 'Published equation',
    rationalPeakFlow: 'Published equation',
    interception: 'Source-calibrated estimate',
    combinedRunoff: 'Source-calibrated estimate',
    rasterGeometry: 'Planning assumption',
    growth: 'Planning assumption',
    biodiversity: 'Planning assumption',
    budget: 'Planning assumption',
  });

  function plantingFootprintAreaM2(planting, grid) {
    if (planting.kind === 'tree') return 1;
    return collectShapeCells(planting.shape, grid).length * CELL_AREA_M2;
  }

  function buildPlantingDetails(project) {
    const library = speciesLibrary(project);
    const grid = buildGrid(project.site.boundary);
    const details = [];
    for (let i = 0; i < project.plantings.length; i += 1) {
      const planting = project.plantings[i];
      const footprintAreaM2 = plantingFootprintAreaM2(planting, grid);
      const rows = planting.speciesMix.map((row) => {
        const species = library[row.speciesId];
        const resolved = resolveSpeciesDefaults(species);
        const rowArea = planting.kind === 'tree' ? 1 : footprintAreaM2 * row.share;
        return {
          speciesId: row.speciesId,
          commonName: species.commonName,
          share: row.share,
          areaOrCount: rowArea,
          native: isNativeForRegion(species, project.site.regionTag),
          waterNeed: hydrozoneForKc(species.kcMid),
          maintenanceHoursPerYear: planting.kind === 'tree' ? resolved.maintenanceHoursPerUnitYear : rowArea * resolved.maintenanceHoursPerUnitYear,
          installationCostUnits: planting.phase === 'baseline' ? 0 : (planting.kind === 'tree' ? species.installationCostPerUnit : rowArea * species.installationCostPerUnit),
        };
      });
      details.push({ id: planting.id, phase: planting.phase, kind: planting.kind, footprintAreaM2, rows });
    }
    return details;
  }

  function computeAll(input) {
    const project = validateProject(input);
    const year = project.settings.analysisYear;
    const raster = rasterizeProject(project, year);
    const baseline = scenarioSections(project, raster.baseline);
    const proposed = scenarioSections(project, raster.proposed);
    return {
      version: VERSION,
      warnings: computeWarnings(project, raster),
      baseline,
      proposed,
      delta: computeDelta(baseline, proposed),
      budget: computeBudget(project),
      plantingDetails: buildPlantingDetails(project),
      meta: {
        analysisYear: year,
        version: VERSION,
        season: project.climate.season,
        soilGroup: project.site.soilGroup,
        regionTag: project.site.regionTag,
        cellMm: CELL_MM,
        boundaryCellCount: raster.boundaryCellCount,
        rasterSiteAreaM2: baseline.geometry.rasterSiteAreaM2,
        idealBoundaryAreaM2: baseline.geometry.idealBoundaryAreaM2,
        methods: METHOD_LABELS,
      },
    };
  }

  // ---------------------------------------------------------------------------------------------
  // Exports
  // ---------------------------------------------------------------------------------------------

  const CSV_NOT_APPLICABLE = 'not applicable';
  const CSV_NO_TARGET = 'no target hardscape area';
  const PLANNING = 'Planning assumption';
  const CALIBRATED = 'Source-calibrated estimate';
  const PUBLISHED = 'Published equation';
  const NO_TARGET_KEYS = [
    'surface_cooling_mean_c', 'surface_cooling_low_c', 'surface_cooling_high_c',
    'asphalt_surface_cooling_mean_c', 'concrete_pavers_surface_cooling_mean_c', 'roof_surface_cooling_mean_c',
    'surface_cooling_benefit_c',
  ];

  function csvField(value) {
    const text = String(value);
    if (/[",\n\r]/.test(text)) return '"' + text.replace(/"/g, '""') + '"';
    return text;
  }

  function csvText(value) {
    const text = String(value);
    return csvField(/^[=+\-@]/.test(text) ? "'" + text : text);
  }

  function csvDocument(header, rows) {
    const lines = [header.join(',')];
    for (let i = 0; i < rows.length; i += 1) lines.push(rows[i].map(csvField).join(','));
    return lines.join('\n') + '\n';
  }

  function nullNote(key) {
    return NO_TARGET_KEYS.includes(key) ? CSV_NO_TARGET : CSV_NOT_APPLICABLE;
  }

  function buildMetricsCsv(result) {
    const rows = [];
    const add = (section, key, phase, value, unit, method) => {
      rows.push([section, key, phase, value === null ? '' : formatExportNumber(value), unit, method, value === null ? nullNote(key) : '']);
    };
    const geometry = result.baseline.geometry;
    add('site', 'analysis_year', 'project', result.meta.analysisYear, 'years', PLANNING);
    add('site', 'raster_site_area_m2', 'project', geometry.rasterSiteAreaM2, 'm²', PLANNING);
    add('site', 'boundary_cell_count', 'project', geometry.boundaryCellCount, 'cells', PLANNING);
    for (let p = 0; p < PHASES.length; p += 1) {
      const phase = PHASES[p];
      const scenario = result[phase];
      add('site', 'impervious_area_m2', phase, scenario.geometry.imperviousAreaM2, 'm²', PLANNING);
      add('site', 'impervious_pct', phase, scenario.geometry.imperviousPct, 'percent', PLANNING);
      add('canopy', 'canopy_area_m2', phase, scenario.canopy.canopyAreaM2, 'm²', PLANNING);
      add('canopy', 'canopy_pct', phase, scenario.canopy.canopyPct, 'percent', PLANNING);
      add('canopy', 'low_vegetation_area_m2', phase, scenario.canopy.lowVegetationAreaM2, 'm²', PLANNING);
      add('canopy', 'low_vegetation_pct', phase, scenario.canopy.lowVegetationPct, 'percent', PLANNING);
      add('canopy', 'leaf_area_m2', phase, scenario.canopy.leafAreaM2, 'm²', PLANNING);
      const micro = scenario.microclimate;
      add('microclimate', 'evapotranspiration_l_day', phase, scenario.evapotranspiration.litersDay, 'L/day', CALIBRATED);
      add('microclimate', 'latent_energy_kwh_day', phase, scenario.evapotranspiration.latentEnergyKwhDay, 'kWh/day', CALIBRATED);
      add('microclimate', 'surface_cooling_low_c', phase, micro.surfaceCoolingLowC, '°C', CALIBRATED);
      add('microclimate', 'surface_cooling_mean_c', phase, micro.surfaceCoolingMeanC, '°C', CALIBRATED);
      add('microclimate', 'surface_cooling_high_c', phase, micro.surfaceCoolingHighC, '°C', CALIBRATED);
      add('microclimate', 'target_hardscape_area_m2', phase, micro.targetHardscapeAreaM2, 'm²', CALIBRATED);
      add('microclimate', 'asphalt_surface_cooling_mean_c', phase, micro.asphaltSurfaceCoolingMeanC, '°C', CALIBRATED);
      add('microclimate', 'asphalt_target_area_m2', phase, micro.asphaltTargetAreaM2, 'm²', CALIBRATED);
      add('microclimate', 'concrete_pavers_surface_cooling_mean_c', phase, micro.concretePaversSurfaceCoolingMeanC, '°C', CALIBRATED);
      add('microclimate', 'concrete_pavers_target_area_m2', phase, micro.concretePaversTargetAreaM2, 'm²', CALIBRATED);
      add('microclimate', 'roof_surface_cooling_mean_c', phase, micro.roofSurfaceCoolingMeanC, '°C', CALIBRATED);
      add('microclimate', 'roof_target_area_m2', phase, micro.roofTargetAreaM2, 'm²', CALIBRATED);
      add('microclimate', 'air_temperature_screening_low_c', phase, micro.airTemperatureScreeningLowC, '°C', CALIBRATED);
      add('microclimate', 'air_temperature_screening_central_c', phase, micro.airTemperatureScreeningCentralC, '°C', CALIBRATED);
      add('microclimate', 'air_temperature_screening_high_c', phase, micro.airTemperatureScreeningHighC, '°C', CALIBRATED);
      const water = scenario.stormwater;
      add('stormwater', 'composite_cn', phase, water.compositeCN, 'dimensionless coefficient', CALIBRATED);
      add('stormwater', 'composite_c', phase, water.compositeC, 'dimensionless coefficient', CALIBRATED);
      add('stormwater', 'scs_runoff_volume_m3', phase, water.scsRunoffVolumeM3, 'm³', PUBLISHED);
      add('stormwater', 'gross_interception_m3', phase, water.grossInterceptionM3, 'm³', CALIBRATED);
      add('stormwater', 'connected_interception_credit_m3', phase, water.connectedInterceptionCreditM3, 'm³', CALIBRATED);
      add('stormwater', 'combined_runoff_volume_m3', phase, water.combinedRunoffVolumeM3, 'm³', CALIBRATED);
      add('stormwater', 'rational_peak_flow_m3s', phase, water.rationalPeakFlowM3s, 'm³/s', PUBLISHED);
      const diversity = scenario.biodiversity;
      add('biodiversity', 'score', phase, diversity.score, 'points out of 100', PLANNING);
      add('biodiversity', 'richness', phase, diversity.richness, 'species count', PLANNING);
      add('biodiversity', 'shannon', phase, diversity.shannon, 'dimensionless 0-1', PLANNING);
      add('biodiversity', 'evenness_score', phase, diversity.evennessScore, 'dimensionless 0-1', PLANNING);
      add('biodiversity', 'native_share', phase, diversity.nativeShare, 'dimensionless 0-1', PLANNING);
      add('biodiversity', 'bloom_continuity', phase, diversity.bloomContinuity, 'dimensionless 0-1', PLANNING);
      add('biodiversity', 'represented_layers', phase, diversity.representedLayers, 'layer count 0-4', PLANNING);
      add('biodiversity', 'layer_score', phase, diversity.layerScore, 'dimensionless 0-1', PLANNING);
      add('biodiversity', 'pollinator_score', phase, diversity.pollinatorScore, 'dimensionless 0-1', PLANNING);
    }
    const delta = result.delta;
    add('canopy', 'canopy_area_benefit_m2', 'delta', delta.canopyAreaBenefitM2, 'm²', PLANNING);
    add('canopy', 'canopy_pct_benefit_points', 'delta', delta.canopyPctBenefitPoints, 'percentage points', PLANNING);
    add('canopy', 'low_vegetation_area_benefit_m2', 'delta', delta.lowVegetationAreaBenefitM2, 'm²', PLANNING);
    add('canopy', 'low_vegetation_pct_benefit_points', 'delta', delta.lowVegetationPctBenefitPoints, 'percentage points', PLANNING);
    add('canopy', 'leaf_area_benefit_m2', 'delta', delta.leafAreaBenefitM2, 'm²', PLANNING);
    add('site', 'impervious_area_reduction_m2', 'delta', delta.imperviousAreaReductionM2, 'm²', PLANNING);
    add('site', 'impervious_pct_reduction_points', 'delta', delta.imperviousPctReductionPoints, 'percentage points', PLANNING);
    add('microclimate', 'evapotranspiration_delta_l_day', 'delta', delta.evapotranspirationDeltaLDay, 'L/day', CALIBRATED);
    add('microclimate', 'latent_energy_benefit_kwh_day', 'delta', delta.latentEnergyBenefitKwhDay, 'kWh/day', CALIBRATED);
    add('microclimate', 'surface_cooling_benefit_c', 'delta', delta.surfaceCoolingBenefitC, '°C', CALIBRATED);
    add('microclimate', 'air_temperature_screening_benefit_c', 'delta', delta.airTemperatureScreeningBenefitC, '°C', CALIBRATED);
    add('stormwater', 'scs_runoff_volume_reduction_m3', 'delta', delta.scsRunoffVolumeReductionM3, 'm³', PUBLISHED);
    add('stormwater', 'scs_runoff_volume_reduction_pct', 'delta', delta.scsRunoffVolumeReductionPct, 'percent', PUBLISHED);
    add('stormwater', 'combined_runoff_volume_reduction_m3', 'delta', delta.combinedRunoffVolumeReductionM3, 'm³', CALIBRATED);
    add('stormwater', 'combined_runoff_volume_reduction_pct', 'delta', delta.combinedRunoffVolumeReductionPct, 'percent', CALIBRATED);
    add('stormwater', 'rational_peak_flow_reduction_m3s', 'delta', delta.rationalPeakFlowReductionM3s, 'm³/s', PUBLISHED);
    add('stormwater', 'rational_peak_flow_reduction_pct', 'delta', delta.rationalPeakFlowReductionPct, 'percent', PUBLISHED);
    add('biodiversity', 'biodiversity_score_benefit', 'delta', delta.biodiversityScoreBenefit, 'points out of 100', PLANNING);
    const budget = result.budget;
    for (let y = 0; y < BUDGET_SNAPSHOT_YEARS.length; y += 1) {
      const year = BUDGET_SNAPSHOT_YEARS[y];
      add('water', 'irrigation_deficit_l_y' + year, 'project', budget.snapshots[String(year)].irrigationDeficitL, 'L', PLANNING);
      add('maintenance', 'maintenance_hours_y' + year, 'project', budget.snapshots[String(year)].maintenanceHours, 'h', PLANNING);
      if (year > 0) {
        add('maintenance', 'expected_loss_plants_y' + year, 'project', budget.snapshots[String(year)].expectedLossPlants, 'plants', PLANNING);
        add('maintenance', 'expected_loss_area_m2_y' + year, 'project', budget.snapshots[String(year)].expectedLossAreaM2, 'm²', PLANNING);
      }
    }
    add('water', 'ten_year_irrigation_l', 'project', budget.totals.tenYearIrrigationL, 'L', PLANNING);
    add('maintenance', 'ten_year_maintenance_hours', 'project', budget.totals.tenYearMaintenanceHours, 'h', PLANNING);
    add('maintenance', 'installation_cost_units', 'project', budget.totals.installationCostUnits, 'generic cost units', PLANNING);
    add('maintenance', 'ten_year_cost_units', 'project', budget.totals.tenYearCostUnits, 'generic cost units', PLANNING);
    rows.sort((a, b) => bytesCompare(a[0], b[0]) || bytesCompare(a[1], b[1]) || bytesCompare(a[2], b[2]));
    return csvDocument(['section', 'key', 'phase', 'value', 'unit', 'method', 'note'], rows);
  }

  function buildPlantingsCsv(project, result) {
    const details = result && result.plantingDetails ? result.plantingDetails : buildPlantingDetails(project);
    const library = speciesLibrary(project);
    const rows = [];
    for (let i = 0; i < details.length; i += 1) {
      const detail = details[i];
      const sortedRows = detail.rows.slice().sort((a, b) => bytesCompare(a.speciesId, b.speciesId));
      for (let r = 0; r < sortedRows.length; r += 1) {
        const row = sortedRows[r];
        rows.push([
          detail.id, detail.phase, detail.kind, row.speciesId, row.commonName, formatExportNumber(row.share),
          formatExportNumber(row.areaOrCount), detail.kind === 'tree' ? 'plant' : 'm2', row.native ? 'true' : 'false',
          library[row.speciesId].bloomMonths.join(';'), row.waterNeed, formatExportNumber(row.maintenanceHoursPerYear),
          formatExportNumber(row.installationCostUnits),
        ]);
      }
    }
    rows.sort((a, b) => bytesCompare(a[1], b[1]) || bytesCompare(a[2], b[2]) || bytesCompare(a[0], b[0]) || bytesCompare(a[3], b[3]));
    const lines = ['id,phase,kind,species_id,species_name,share,area_or_count,unit,native_for_region,bloom_months,water_need,maintenance_hours_per_year,installation_cost_units'];
    for (let i = 0; i < rows.length; i += 1) {
      lines.push(rows[i].map((value, column) => (column === 4 ? csvText(value) : csvField(value))).join(','));
    }
    return lines.join('\n') + '\n';
  }

  const INCREMENTS = deepFreeze({
    area: 0.1,
    temperature: 0.1,
    percent: 0.1,
    liters: 1,
    runoff: 0.001,
    energy: 0.1,
    hours: 0.1,
    flow: 0.001,
    coefficient: 0.001,
    score: 0.1,
    count: 1,
  });

  function escapeMarkdown(text) {
    return String(text).replace(/[\u0021-\u002F\u003A-\u0040\u005B-\u0060\u007B-\u007E]/g, (character) => '\\' + character);
  }

  function reportRow(label, baselineValue, proposedValue, changeValue, increment, unit, method) {
    return '| ' + label + ' | ' + formatNumber(baselineValue, increment) + ' | ' + formatNumber(proposedValue, increment) +
      ' | ' + formatNumber(changeValue, increment) + ' | ' + unit + ' | ' + method + ' |';
  }

  const REPORT_REFERENCES = Object.freeze([
    'Nowak, D. J. 2024. Understanding i-Tree, 2023 summary of programs and methods. USDA Forest Service GTR NRS-200. https://www.fs.usda.gov/nrs/pubs/gtr/gtr_nrs200-2023.pdf',
    'Hirabayashi, S. 2013. i-Tree Eco precipitation interception model descriptions, version 1.3. https://www.itreetools.org/documents/61/iTree_Eco_Precipitation_Interception_Model_Descriptions.pdf',
    'Nowak, D. J. 1996. Estimating leaf area and leaf biomass of open-grown deciduous urban trees. Forest Science 42(4), 504 to 507. https://www.nrs.fs.usda.gov/pubs/jrnl/1996/ne_1996_nowak_002.pdf',
    'US EPA. Benefits of trees and vegetation. https://www.epa.gov/heatislands/benefits-trees-and-vegetation',
    'US EPA. Reducing urban heat islands, compendium of strategies, trees and vegetation. https://www.epa.gov/sites/default/files/2017-05/documents/reducing_urban_heat_islands_ch2.pdf',
    'USDA NRCS. 1986. Urban hydrology for small watersheds, Technical Release 55. https://www.nrc.gov/docs/ML1421/ML14219A437.pdf',
    'USDA NRCS. National Engineering Handbook Part 630, Subpart E and Subpart H. https://directives.nrcs.usda.gov/',
    'FHWA. 2024. Urban Drainage Design, Hydraulic Engineering Circular 22, Fourth Edition. https://rosap.ntl.bts.gov/view/dot/74311/dot_74311_DS1.pdf',
    'FAO. Crop evapotranspiration, Irrigation and Drainage Paper 56, chapters 2 to 4. https://www.fao.org/4/X0490E/x0490e06.htm',
    'Glenny, Runyon, and Burkle. 2022. Assessing pollinator friendliness of plants. USDA Forest Service RMRS-GTR-429. https://www.fs.usda.gov/rm/pubs_series/rmrs/gtr/rmrs_gtr429.pdf',
    'IUPAC Gold Book. Shannon-Wiener diversity index. https://goldbook.iupac.org/terms/view/15031',
  ]);

  const REPORT_METHODS = Object.freeze([
    ['Reference evapotranspiration', PUBLISHED, 'Daily FAO-56 Penman-Monteith reference evapotranspiration from daily maximum and minimum temperature, humidity, wind at 2 m, net radiation, and elevation. Soil heat flux is zero for a daily step.'],
    ['Plant evapotranspiration', PUBLISHED, 'Reference evapotranspiration times a crop coefficient. Urban ornamental coefficients are planning defaults, not FAO crop table values.'],
    ['Latent cooling', PUBLISHED, 'Evaporated liters times 2.45 MJ/kg divided by 3.6 MJ/kWh. It is an energy equivalent, not a predicted air temperature reduction.'],
    ['Surface shade cooling', CALIBRATED, 'Shade interception, material solar absorptance, and a net radiation proxy bound the result by the EPA finding that shaded surfaces can be 11 to 25 °C cooler. Daily net radiation is a solar load proxy, not incoming shortwave radiation.'],
    ['Air temperature screening', CALIBRATED, 'Effective vegetation share times a reference evapotranspiration demand term, capped by the EPA 1 to 5 °C range.'],
    ['Runoff volume', PUBLISHED, 'NRCS curve number method with area-weighted composite curve numbers from TR-55 cover rows for one soil group, average antecedent runoff condition, and all impervious cover treated as directly connected.'],
    ['Peak flow', PUBLISHED, 'Rational Method in the FHWA form where Q equals C times i times A divided by 360. The user supplies intensity for the time of concentration.'],
    ['Canopy interception', CALIBRATED, 'i-Tree inspired event interception with leaf area index, an extinction coefficient of 0.7 for trees and 0.3 for shrubs, and 0.2 mm leaf storage. Only interception over connected impervious cover is credited against runoff.'],
    ['Growth and leaf area', PLANNING, 'Proposed crowns grow along a bounded exponential curve to mature size. Deciduous open-grown trees inside the published bounds use the Nowak 1996 leaf area regression with its bias correction, and other plants use default leaf area index.'],
    ['Biodiversity index', PLANNING, 'A composite of richness, Shannon evenness, native share, bloom continuity, represented layers, and pollinator value. It is a planning index, not an ecological survey.'],
    ['Water and maintenance budget', PLANNING, 'A design-day climate held constant across the growing season, effective rainfall as a lumped fraction, establishment multipliers, and expected loss fractions. All cost units are generic and editable.'],
    ['Geometry', PLANNING, 'Shapes are stored in whole millimeters and sampled on a 0.25 m grid of cell centers. Areas are cell counts times 0.0625 m², so features smaller than one cell cannot be represented and curved or diagonal edges are approximated.'],
  ]);

  const REPORT_LIMITS = Object.freeze([
    'Areas are sampled on a 0.25 m grid, so narrow shapes that miss every cell center cannot be represented.',
    'Existing trees keep their drawn crown in every analysis year, and existing vegetation can never be removed in version 1.',
    'Physical benefits are shown as if every plant establishes. Expected loss affects only water, maintenance, and cost.',
    'One hydrologic soil group applies to the whole site, and all impervious cover is treated as directly connected.',
    'Storm presets are illustrative inputs, not local intensity duration frequency values.',
    'Species parameters are transparent planning defaults for a North America oriented library, not a planting recommendation.',
    'Cost units are generic. Enter local water, labor, and installation values before reading any cost as a price.',
    'Replacement planting does not change the survival schedule, and the budget tracks the original cohort only.',
    'Wall shading, roof pitch, building height, indoor energy use, drainage networks, and time of concentration are not modeled.',
  ]);

  function buildMarkdownReport(project, result) {
    const canonical = validateProject(project);
    const computed = result || computeAll(canonical);
    const baseline = computed.baseline;
    const proposed = computed.proposed;
    const delta = computed.delta;
    const settings = canonical.settings;
    const I = INCREMENTS;
    const lines = [];
    lines.push('# Leaf City plan report');
    lines.push('');
    lines.push('## Project summary');
    lines.push('');
    lines.push('| Item | Value |');
    lines.push('| --- | --- |');
    lines.push('| Project | ' + escapeMarkdown(canonical.projectName || 'Untitled Leaf City plan') + ' |');
    lines.push('| Analysis year | ' + settings.analysisYear + ' |');
    lines.push('| Sampled site area | ' + formatNumber(baseline.geometry.rasterSiteAreaM2, I.area) + ' m² |');
    lines.push('| Boundary cells | ' + baseline.geometry.boundaryCellCount + ' |');
    lines.push('| Season | ' + canonical.climate.season + ' |');
    lines.push('| Engine version | ' + VERSION + ' |');
    lines.push('');
    lines.push('Every number is an estimate for planning and education. Benefits are conditional on establishment and are not reduced by expected mortality. This report is not a field measurement or an engineering certification.');
    lines.push('');
    lines.push('## Inputs');
    lines.push('');
    lines.push('| Input | Value | Unit |');
    lines.push('| --- | --- | --- |');
    const inputRow = (label, value, unit) => lines.push('| ' + label + ' | ' + value + ' | ' + unit + ' |');
    inputRow('Climate preset', canonical.climate.preset, '');
    inputRow('Daily maximum temperature', formatNumber(canonical.climate.tmaxC, I.temperature), '°C');
    inputRow('Daily minimum temperature', formatNumber(canonical.climate.tminC, I.temperature), '°C');
    inputRow('Net radiation', formatNumber(canonical.climate.netRadiationMJm2day, I.energy), 'MJ/m²/day');
    inputRow('Storm preset', canonical.storm.preset, '');
    inputRow('Event rainfall depth', formatNumber(canonical.storm.rainfallMm, I.temperature), 'mm');
    inputRow('Rainfall intensity', formatNumber(canonical.storm.intensityMmPerHour, I.temperature), 'mm/h');
    inputRow('Hydrologic soil group', canonical.site.soilGroup, '');
    inputRow('Region tag', canonical.site.regionTag, '');
    inputRow('Seasonal rainfall', formatNumber(settings.seasonalRainfallMm, I.temperature), 'mm');
    inputRow('Growing season length', settings.growingSeasonDays, 'days');
    inputRow('Irrigation efficiency', formatNumber(settings.irrigationEfficiency, 0.01), '');
    lines.push('');
    lines.push('## Results');
    lines.push('');
    lines.push('Baseline and proposed values are each computed in full for analysis year ' + settings.analysisYear + '. A change is proposed minus baseline, except that a reduction is baseline minus proposed.');
    lines.push('');
    lines.push('| Measure | Baseline | Proposed | Change | Unit | Method |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    lines.push(reportRow('Canopy cover', baseline.canopy.canopyAreaM2, proposed.canopy.canopyAreaM2, delta.canopyAreaBenefitM2, I.area, 'm²', PLANNING));
    lines.push(reportRow('Canopy share of site', baseline.canopy.canopyPct, proposed.canopy.canopyPct, delta.canopyPctBenefitPoints, I.percent, 'percent and percentage points', PLANNING));
    lines.push(reportRow('Low vegetation', baseline.canopy.lowVegetationAreaM2, proposed.canopy.lowVegetationAreaM2, delta.lowVegetationAreaBenefitM2, I.area, 'm²', PLANNING));
    lines.push(reportRow('Leaf area', baseline.canopy.leafAreaM2, proposed.canopy.leafAreaM2, delta.leafAreaBenefitM2, I.area, 'm²', PLANNING));
    lines.push(reportRow('Impervious cover', baseline.geometry.imperviousAreaM2, proposed.geometry.imperviousAreaM2, delta.imperviousAreaReductionM2, I.area, 'm²', PLANNING));
    lines.push(reportRow('Surface shade cooling, mean', baseline.microclimate.surfaceCoolingMeanC, proposed.microclimate.surfaceCoolingMeanC, delta.surfaceCoolingBenefitC, I.temperature, '°C', CALIBRATED));
    lines.push(reportRow('Air temperature screening', baseline.microclimate.airTemperatureScreeningCentralC, proposed.microclimate.airTemperatureScreeningCentralC, delta.airTemperatureScreeningBenefitC, I.temperature, '°C', CALIBRATED));
    lines.push(reportRow('Plant evapotranspiration', baseline.evapotranspiration.litersDay, proposed.evapotranspiration.litersDay, delta.evapotranspirationDeltaLDay, I.liters, 'L/day', CALIBRATED));
    lines.push(reportRow('Latent energy equivalent', baseline.evapotranspiration.latentEnergyKwhDay, proposed.evapotranspiration.latentEnergyKwhDay, delta.latentEnergyBenefitKwhDay, I.energy, 'kWh/day', CALIBRATED));
    lines.push(reportRow('Combined runoff volume', baseline.stormwater.combinedRunoffVolumeM3, proposed.stormwater.combinedRunoffVolumeM3, delta.combinedRunoffVolumeReductionM3, I.runoff, 'm³', CALIBRATED));
    lines.push(reportRow('Peak flow', baseline.stormwater.rationalPeakFlowM3s, proposed.stormwater.rationalPeakFlowM3s, delta.rationalPeakFlowReductionM3s, I.flow, 'm³/s', PUBLISHED));
    lines.push(reportRow('Composite curve number', baseline.stormwater.compositeCN, proposed.stormwater.compositeCN, null, I.coefficient, 'coefficient', CALIBRATED));
    lines.push(reportRow('Composite Rational C', baseline.stormwater.compositeC, proposed.stormwater.compositeC, null, I.coefficient, 'coefficient', CALIBRATED));
    lines.push(reportRow('Biodiversity score', baseline.biodiversity.score, proposed.biodiversity.score, delta.biodiversityScoreBenefit, I.score, 'points out of 100', PLANNING));
    lines.push(reportRow('Species richness', baseline.biodiversity.richness, proposed.biodiversity.richness, null, I.count, 'species', PLANNING));
    lines.push('');
    lines.push('The year 0 establishment irrigation deficit is ' + formatNumber(computed.budget.snapshots['0'].irrigationDeficitL, I.liters) + ' L, a leaf-on growing-season planning water budget rather than a benefit. The ten-year irrigation total is ' + formatNumber(computed.budget.totals.tenYearIrrigationL, I.liters) + ' L and the ten-year maintenance total is ' + formatNumber(computed.budget.totals.tenYearMaintenanceHours, I.hours) + ' h, both covering growing seasons 0 through 9.');
    lines.push('');
    lines.push('| Snapshot year | Irrigation deficit (L) | Maintenance (h) | Expected plant loss | Expected bed loss (m²) |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (let y = 0; y < BUDGET_SNAPSHOT_YEARS.length; y += 1) {
      const snapshot = computed.budget.snapshots[String(BUDGET_SNAPSHOT_YEARS[y])];
      lines.push('| ' + snapshot.year + ' | ' + formatNumber(snapshot.irrigationDeficitL, I.liters) + ' | ' + formatNumber(snapshot.maintenanceHours, I.hours) + ' | ' + formatNumber(snapshot.expectedLossPlants, I.count) + ' | ' + formatNumber(snapshot.expectedLossAreaM2, I.area) + ' |');
    }
    lines.push('');
    lines.push('## Methods');
    lines.push('');
    for (let i = 0; i < REPORT_METHODS.length; i += 1) {
      lines.push('### ' + REPORT_METHODS[i][0]);
      lines.push('');
      lines.push(REPORT_METHODS[i][1] + '. ' + REPORT_METHODS[i][2]);
      lines.push('');
    }
    lines.push('### Uncertainty');
    lines.push('');
    lines.push(PLANNING + '. Surface and air temperature results are separate screening estimates and are never added. Physical benefits are conditional on establishment. Replacement plants and existing canopy growth are outside the version 1 model.');
    lines.push('');
    lines.push('## Assumptions and limits');
    lines.push('');
    for (let i = 0; i < REPORT_LIMITS.length; i += 1) lines.push('- ' + REPORT_LIMITS[i]);
    lines.push('');
    if (computed.warnings.length > 0) {
      lines.push('| Warning code | Object | Detail |');
      lines.push('| --- | --- | --- |');
      for (let i = 0; i < computed.warnings.length; i += 1) {
        const item = computed.warnings[i];
        lines.push('| ' + item.code + ' | ' + (item.objectId === '' ? 'site' : escapeMarkdown(item.objectId)) + ' | ' + escapeMarkdown(item.message) + ' |');
      }
    } else {
      lines.push('The plan triggers no model warnings.');
    }
    lines.push('');
    lines.push('## References');
    lines.push('');
    for (let i = 0; i < REPORT_REFERENCES.length; i += 1) lines.push((i + 1) + '. ' + REPORT_REFERENCES[i]);
    return lines.join('\n') + '\n';
  }

  // ---------------------------------------------------------------------------------------------
  // Public surface
  // ---------------------------------------------------------------------------------------------

  const api = deepFreeze(Object.assign(Object.create(null), {
    VERSION,
    CELL_MM,
    CELL_AREA_M2,
    SPECIES,
    SPECIES_BY_ID,
    CN_TABLE,
    RATIONAL_C_TABLE,
    MATERIALS,
    GROUND_ET_COEFFICIENTS,
    SEASONAL_FACTORS,
    SHADE_SEASONAL_MULTIPLIERS,
    INTERCEPTION_LEAF_FRACTIONS,
    BUDGET_DEFAULTS,
    CLIMATE_PRESETS,
    STORM_PRESETS,
    METHOD_LABELS,
    UNITS: units,
    SURFACE_TYPES,
    RASTER_COVER_KEYS,
    SITE_REGION_TAGS,
    SPECIES_NATIVE_TAGS,
    LAYERS,
    HABITS,
    PLANTING_KINDS,
    GROUND_ACTIONS,
    ANALYSIS_YEARS,
    HYDROZONES,
    createInitialState,
    validateProject,
    rasterizeProject,
    computeGeometry,
    computeCanopy,
    computeEvapotranspiration,
    computeMicroclimate,
    computeStormwater,
    computeBiodiversity,
    computeBudget,
    computeAll,
    createDemoProject,
    serializeProject,
    parseProject,
    stableStringify,
    buildMetricsCsv,
    buildPlantingsCsv,
    buildMarkdownReport,
    saturatedVaporPressureKpa,
    computeReferenceEvapotranspiration,
    growthFraction,
    estimateNowakLeafArea,
    seasonalFactorForHabit,
    effectiveSpeciesProperties,
    combineShadeInterception,
    estimateSurfaceCooling,
    estimateAirTemperatureBenefit,
    scsRunoffDepthMm,
    lookupCurveNumber,
    weightedMean,
    rationalPeakFlowM3s,
    interceptionForCell,
    computeDiversityComponents,
    survivalRatio,
    establishmentWaterMultiplier,
    establishmentLaborMultiplier,
    nextId,
    speciesLibrary,
    isNativeForRegion,
    hydrozoneForKc,
    resolveSpeciesDefaults,
    evapotranspirationLitersPerDay,
    latentEnergyKwhDay,
    zoneWaterDemand,
    computeCostSchedule,
    plantingModel,
    formatNumber,
    formatExportNumber,
    idealShapeAreaM2,
    shapeBounds,
    countShapeCells,
    inputError,
  }));

  if (typeof module === 'object' && module !== null && typeof module.exports === 'object') {
    module.exports = api;
  } else {
    globalThis.LeafCityEngine = api;
  }
}());
