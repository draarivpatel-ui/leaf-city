(function () {
	'use strict';
	const E = globalThis.LeafCityEngine;
	const STORAGE_PROJECT = 'leaf-city-project-v1';
	const STORAGE_THEME = 'leaf-city-theme-v1';
	const STORAGE_MUTE = 'leaf-city-muted-v1';
	const SVG_NS = 'http://www.w3.org/2000/svg';
	const HISTORY_LIMIT = 50;
	const AUTOSAVE_MS = 250;
	const TOAST_MS = 6000;
	const U = E.UNITS;
	const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
	const COVER_VAR = {
		asphalt: '--map-asphalt', concrete: '--map-concrete', pavers: '--map-pavers', 'roof-dark': '--map-roof-dark',
		'roof-light': '--map-roof-light', 'roof-generic': '--map-roof-generic', 'turf-good': '--map-turf-good',
		'turf-fair': '--map-turf-fair', 'turf-poor': '--map-turf-poor', 'bare-compacted': '--map-bare',
		'open-space-good': '--map-pit', 'brush-good': '--map-brush', meadow: '--map-meadow',
	};
	const IMPERVIOUS_COVERS = ['roof-dark', 'roof-light', 'roof-generic', 'asphalt', 'concrete', 'pavers'];
	const SURFACE_LABELS = {
		'roof-dark': 'Dark roof', 'roof-light': 'Light roof', 'roof-generic': 'Generic roof', asphalt: 'Asphalt',
		concrete: 'Concrete', pavers: 'Pavers', 'turf-good': 'Turf, good condition', 'turf-fair': 'Turf, fair condition',
		'turf-poor': 'Turf, poor condition', 'bare-compacted': 'Compacted bare ground',
	};
	const SHORT_SURFACE = { 'roof-dark': 'Building', 'roof-light': 'Building', 'roof-generic': 'Building', asphalt: 'Play court', concrete: 'Walk', pavers: 'Pavers', 'turf-good': 'Lawn', 'turf-fair': 'Lawn', 'turf-poor': 'Lawn', 'bare-compacted': 'Mulch', 'open-space-good': 'Courtyard', 'brush-good': 'Meadow', meadow: 'Meadow' };
	const LAYER_LABELS = { 'canopy-tree': 'Canopy tree', 'small-tree': 'Small tree', shrub: 'Shrub', 'forb-grass-bed': 'Forb or grass bed' };
	const $ = (id) => document.getElementById(id);
	function el(tag, attrs, children) {
		const node = document.createElement(tag);
		if (attrs) applyAttributes(node, attrs);
		if (children) children.forEach((child) => node.append(child));
		return node;
	}
	const note = (text) => el('p', { class: 'evidence-note', text });
	const scroller = (nodes) => el('div', { class: 'table-scroll' }, nodes);
	const tr = (cells) => el('tr', {}, cells);
	const th = (text) => el('th', { text });
	const rowTh = (text) => el('th', { scope: 'row', text });
	const numTh = (text) => el('th', { class: 'num', text });
	const numTd = (text) => el('td', { class: 'num', text });
	function svgEl(tag, attrs, children) {
		const node = document.createElementNS(SVG_NS, tag);
		if (attrs) applyAttributes(node, attrs);
		if (children) children.forEach((child) => node.append(child));
		return node;
	}
	function applyAttributes(node, attrs) {
		for (const key of Object.keys(attrs)) {
			const value = attrs[key];
			if (value === null || value === undefined || value === false) continue;
			if (key === 'class') node.setAttribute('class', value);
			else if (key === 'text') node.textContent = value;
			else if (key === 'on') Object.keys(value).forEach((name) => node.addEventListener(name, value[name]));
			else if (value === true) node.setAttribute(key, '');
			else node.setAttribute(key, String(value));
		}
	}
	function clear(node) {
		while (node.firstChild) node.removeChild(node.firstChild);
	}
	function clone(value) {
		return JSON.parse(JSON.stringify(value));
	}
	function getPath(object, path) {
		return path.split('.').reduce((held, key) => (held === null || held === undefined ? undefined : held[key]), object);
	}
	function setPath(object, path, value) {
		const keys = path.split('.');
		let held = object;
		for (let i = 0; i < keys.length - 1; i += 1) held = held[keys[i]];
		held[keys[keys.length - 1]] = value;
	}
	const state = {
		project: E.createInitialState(),
		result: null,
		resultYear0: null,
		selection: null,
		tool: 'select',
		drawTarget: 'surface',
		layers: { surfaces: true, canopy: true, heat: true, stormwater: false, biodiversity: false, reference: true },
		highlightedMetric: null,
		lens: false,
		compare: false,
		theme: 'auto',
		muted: false,
		draft: null,
		measure: null,
		calibrating: false,
		narrow: false,
		activeGroup: 'Site',
		undo: [],
		redo: [],
		reference: { image: null, url: null, file: null, fit: null, pendingLine: null, previewOpacity: null },
		dragging: null,
		mix: [],
		startupNote: null,
		notesOpen: false,
		saveTimer: null,
		storageWarned: false,
	};
	let colorCache = {};
	let guide = null;
	const isImperial = () => state.project.site.displayUnits === 'imperial';
	function cssColor(name) {
		if (!(name in colorCache)) colorCache[name] = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
		return colorCache[name];
	}
	const imperialRound = (value, increment) => Number(E.formatNumber(value, increment));
	// Millionth of mm folded first; tie 0.5005 m rounds half from zero.
	const LENGTH = {
		show: (mm) => (isImperial() ? imperialRound(U.mmToFeet(mm), 0.01) : Number(E.formatNumber(mm / 1000, 0.001))),
		parse: (value) => Math.floor((isImperial() ? Math.round(Math.abs(value * U.mmPerFoot) * 1e6) : Math.round(Math.abs(value * 1000) * 1e6)) / 1e6 + 0.5) * Math.sign(value || 1),
		unit: () => (isImperial() ? 'ft' : 'm'),
	};
	const ELEVATION = {
		show: (m) => (isImperial() ? imperialRound(U.mmToFeet(m * 1000), 0.01) : m),
		parse: (value) => (isImperial() ? value * U.mmPerFoot / 1000 : value),
		unit: () => (isImperial() ? 'ft' : 'm'),
	};
	const TEMPERATURE = {
		show: (c) => (isImperial() ? imperialRound(U.celsiusToFahrenheit(c), 0.1) : c),
		parse: (value) => (isImperial() ? U.fahrenheitToCelsius(value) : value),
		unit: () => (isImperial() ? '°F' : '°C'),
	};
	const DEPTH = {
		show: (mm) => (isImperial() ? imperialRound(U.mmToInches(mm), 0.01) : mm),
		parse: (value) => (isImperial() ? value * U.mmPerInch : value),
		unit: () => (isImperial() ? 'in' : 'mm'),
	};
	const INTENSITY = {
		show: (mm) => (isImperial() ? imperialRound(U.mmToInches(mm), 0.01) : mm),
		parse: (value) => (isImperial() ? value * U.mmPerInch : value),
		unit: () => (isImperial() ? 'in/h' : 'mm/h'),
	};
	const SPEED = {
		show: (mps) => (isImperial() ? imperialRound(U.mpsToMph(mps), 0.1) : mps),
		parse: (value) => (isImperial() ? U.mphToMps(value) : value),
		unit: () => (isImperial() ? 'mph' : 'm/s'),
	};
	function num(value, increment) {
		const parts = String(E.formatNumber(value, increment)).split('.');
		parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
		return parts.join('.');
	}
	function fmtVolume(liters) {
		return isImperial() ? num(U.litersToGallons(liters), 1) + ' gal' : num(liters, 1) + ' L';
	}
	function fmtRunoff(m3) {
		return isImperial() ? num(U.m3ToCubicFeet(m3), 0.1) + ' ft³' : num(m3, 0.001) + ' m³';
	}
	function fmtFlow(m3s) {
		return isImperial() ? num(U.m3ToCubicFeet(m3s), 0.001) + ' ft³/s' : num(m3s, 0.001) + ' m³/s';
	}
	function fmtTemp(celsius) {
		const shown = isImperial() ? celsius * 1.8 : celsius;
		return num(shown, 0.01) + (isImperial() ? ' °F' : ' °C');
	}
	function fmtArea(m2) {
		return isImperial() ? num(U.m2ToSquareFeet(m2), 0.1) + ' ft²' : num(m2, 0.1) + ' m²';
	}
	function fmtLength(mm) {
		return num(LENGTH.show(mm), isImperial() ? 0.01 : 0.001) + ' ' + LENGTH.unit();
	}
	function fmtPercent(value) {
		return num(value, 0.1) + '%';
	}
	function signed(value, increment, unit) {
		if (value === null || value === undefined) return 'not applicable';
		const text = num(Math.abs(value), increment);
		if (text === '0') return '0 ' + unit;
		return (value > 0 ? '+' : '-') + text + ' ' + unit;
	}
	// Sub-zero reduction is an increase, never worded as negative less.
	function reductionText(reduction, percent, format) {
		if (reduction === 0) return 'no change yet';
		return (percent === null ? format(Math.abs(reduction)) : num(Math.abs(percent), 0.1) + '%') + (reduction < 0 ? ' more' : ' less');
	}
	function toast(message, kind) {
		const region = $('toastRegion');
		region.hidden = false;
		const item = el('div', { class: 'toast' + (kind === 'warning' ? ' toast-warning' : ''), text: message, role: 'status' });
		if (kind === 'planting') {
			region.querySelector('.planted')?.remove();
			item.classList.add('planted');
		}
		region.append(item);
		while (region.children.length > 2) region.firstChild.remove();
		setTimeout(() => {
			item.remove();
			if (!region.firstChild) region.hidden = true;
		}, kind === 'planting' ? 1850 : TOAST_MS);
	}
	function announce(message) {
		const region = $('metricsLiveRegion');
		region.textContent = '';
		setTimeout(() => { region.textContent = message; }, 30);
	}
	function clearValidation() {
		const region = $('validationRegion');
		region.hidden = true;
		clear(region);
		document.querySelectorAll('[aria-invalid="true"]').forEach((node) => node.removeAttribute('aria-invalid'));
	}
	function showValidationError(error, control) {
		blip(220, 140);
		const region = $('validationRegion');
		clear(region);
		region.hidden = false;
		const message = el('p');
		message.append(el('strong', { text: 'That change was not applied. ' }), error.message);
		if (error.field) message.append(' ', el('code', { text: error.field }));
		region.append(message, el('button', { class: 'btn btn-quiet', type: 'button', text: 'Dismiss', on: { click: dismissValidation } }));
		document.querySelectorAll('[aria-invalid="true"]').forEach((node) => node.removeAttribute('aria-invalid'));
		const target = control || controlForField(error.field);
		if (target && typeof target.focus === 'function') {
			target.setAttribute('aria-invalid', 'true');
			target.focus();
		}
		region.scrollIntoView({ block: 'nearest' });
	}
	// Dismissing hides message, keeps field error state. Focus moves to editor or Select.
	function dismissValidation() {
		const region = $('validationRegion');
		const held = region.contains(document.activeElement);
		region.hidden = true;
		clear(region);
		if (state.draft && state.draft.invalid) {
			state.draft.invalid = false;
			renderMap();
		}
		const next = $('coordinateEditor').hidden ? $('toolSelect') : $('coordinateFields').querySelector('input, textarea');
		if (held && next) next.focus();
	}
	function controlForField(field) {
		const exact = FIELD_BINDINGS.find((binding) => binding.errorField === field);
		if (exact) return $(exact.id);
		const objectId = field.match(/^(surfaces|plantings)\[(\d+)\]\.id$/);
		if (objectId) return $('objectSelect');
		return null;
	}
	function pushHistory() {
		state.undo.push(E.stableStringify(state.project));
		if (state.undo.length > HISTORY_LIMIT) state.undo.shift();
		state.redo.length = 0;
	}
	function applyHistory(list, other) {
		const snapshot = list.pop();
		if (!snapshot) return;
		let canonical;
		try {
			canonical = E.parseProject(snapshot);
		} catch (error) {
			return;
		}
		other.push(E.stableStringify(state.project));
		state.project = canonical;
		state.selection = null;
		state.draft = null;
		afterProjectChange({ silent: true });
		toast(list === state.undo ? 'Undid the last change.' : 'Redid the change.');
	}
	function commitCandidate(candidate, options) {
		let canonical;
		try {
			canonical = E.validateProject(candidate);
		} catch (error) {
			if (!error || error.code !== 'INPUT_ERROR') throw error;
			showValidationError(error, options && options.control);
			return false;
		}
		pushHistory();
		state.project = canonical;
		afterProjectChange(options || {});
		return true;
	}
	function recompute() {
		clearTimeout(expiry);
		burst = streak = null;
		state.result = null;
		state.resultYear0 = null;
		if (state.project.site.boundary === null) return;
		state.result = E.computeAll(state.project);
		state.resultYear0 = state.project.settings.analysisYear === 0
			? state.result
			: E.computeAll(Object.assign(clone(state.project), { settings: Object.assign({}, state.project.settings, { analysisYear: 0 }) }));
	}
	function afterProjectChange(options) {
		state.startupNote = null;
		if (state.selection && !findObject(state.selection.kind, state.selection.id)) state.selection = null;
		if (!options.keepDraft) state.draft = null;
		clearValidation();
		recompute();
		scheduleSave();
		renderAll();
	}
	// Without storage every choice still applies for this session.
	function readStored(key) {
		try {
			return localStorage.getItem(key);
		} catch (error) {
			return null;
		}
	}
	function store(key, value) {
		try {
			localStorage.setItem(key, value);
			return true;
		} catch (error) {
			return false;
		}
	}
	function scheduleSave() {
		clearTimeout(state.saveTimer);
		state.saveTimer = setTimeout(saveNow, AUTOSAVE_MS);
	}
	function saveNow() {
		if (state.project.site.boundary === null) return;
		if (!store(STORAGE_PROJECT, E.serializeProject(state.project)) && !state.storageWarned) {
			state.storageWarned = true;
			toast('Browser could not save plan, stays in memory this session only.', 'warning');
		}
	}
	function findObject(kind, id) {
		const list = kind === 'surface' ? state.project.surfaces : state.project.plantings;
		return list.find((item) => item.id === id) || null;
	}
	function speciesMap() {
		return E.speciesLibrary(state.project);
	}
	function plantingLabel(planting) {
		const names = planting.speciesMix.filter((row) => row.share > 0).map((row) => speciesMap()[row.speciesId].commonName);
		const kind = planting.kind === 'tree' ? 'Tree' : planting.kind === 'shrub-mass' ? 'Shrub mass' : 'Bed';
		return kind + ', ' + (names.join(' and ') || 'no species') + ', ' + (planting.phase === 'baseline' ? 'existing' : 'proposed');
	}
	function surfaceLabel(surface) {
		return 'Surface, ' + (SURFACE_LABELS[surface.surfaceType] || surface.surfaceType) + ', ' + (surface.phase === 'baseline' ? 'existing' : 'proposed');
	}
	function nextObjectId(list, prefix) {
		const ids = (items) => items.map((item) => item.id);
		return E.nextId(ids(list), ids(state.project.surfaces.concat(state.project.plantings)), prefix);
	}
	const nextSurfaceId = () => nextObjectId(state.project.surfaces, 'surface-');
	const nextPlantingId = () => nextObjectId(state.project.plantings, 'plant-');
	const view = { scale: 1, ox: 0, oy: 0, width: 0, height: 0, worldW: 40000, worldH: 25000, fitted: false, userAdjusted: false };
	function boundarySize() {
		const boundary = state.project.site.boundary;
		if (!boundary) return { w: 40000, h: 25000 };
		const bounds = E.shapeBounds(boundary);
		return { w: Math.max(1, bounds.maxX), h: Math.max(1, bounds.maxY) };
	}
	function syncWorld() {
		const size = boundarySize();
		view.worldW = size.w;
		view.worldH = size.h;
	}
	function sx(x) {
		return x * view.scale + view.ox;
	}
	function sy(y) {
		return (view.worldH - y) * view.scale + view.oy;
	}
	function toWorld(px, py) {
		return { x: (px - view.ox) / view.scale, y: view.worldH - (py - view.oy) / view.scale };
	}
	function fitView() {
		syncWorld();
		const pad = Math.max(24, Math.min(view.width, view.height) * 0.08);
		// The map buttons sit in a row above the site, or in a column beside it on a wide, short map.
		const top = view.side ? pad : Math.max(pad, state.narrow ? 56 : 36);
		const room = view.height - top - pad;
		view.scale = Math.min(Math.max(1, view.width - pad * 2) / view.worldW, Math.max(1, room) / view.worldH);
		view.ox = (view.width - view.worldW * view.scale) / 2;
		view.oy = top + (room - view.worldH * view.scale) / 2;
		view.fitted = true;
		view.userAdjusted = false;
	}
	function zoomAt(factor, px, py) {
		const anchor = toWorld(px, py);
		view.scale = Math.min(4, Math.max(0.002, view.scale * factor));
		view.ox = px - anchor.x * view.scale;
		view.oy = py - (view.worldH - anchor.y) * view.scale;
		view.userAdjusted = true;
	}
	function resizeMap() {
		const stage = $('mapStage');
		const rect = stage.getBoundingClientRect();
		view.width = Math.max(240, Math.round(rect.width));
		view.height = Math.max(200, Math.round(rect.height));
		view.side = view.width > 2 * view.height;
		stage.classList.toggle('side', view.side);
		const dpr = Math.min(2, window.devicePixelRatio || 1);
		const canvas = $('mapCanvas');
		canvas.width = Math.round(view.width * dpr);
		canvas.height = Math.round(view.height * dpr);
		canvas.style.width = view.width + 'px';
		canvas.style.height = view.height + 'px';
		if (!view.userAdjusted) fitView();
	}
	function snap(value) {
		return snapOn() ? Math.round(value / E.CELL_MM) * E.CELL_MM : Math.round(value);
	}
	function snapOn() {
		return $('snapToggle').getAttribute('aria-pressed') === 'true';
	}
	function hexRgb(hex) {
		let text = String(hex).trim().replace('#', '');
		if (text.length === 3) text = text.split('').map((char) => char + char).join('');
		const value = parseInt(text, 16);
		return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
	}
	function mixRgb(a, b, t) {
		return [Math.round(a[0] + (b[0] - a[0]) * t), Math.round(a[1] + (b[1] - a[1]) * t), Math.round(a[2] + (b[2] - a[2]) * t)];
	}
	function screenRect(shape) {
		const bounds = E.shapeBounds(shape);
		const left = sx(bounds.minX);
		const top = sy(bounds.maxY);
		return { x: left, y: top, w: sx(bounds.maxX) - left, h: sy(bounds.minY) - top };
	}
	function pointInPolygon(points, x, y) {
		let inside = false;
		for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
			const pi = points[i];
			const pj = points[j];
			const crosses = pi.y > y !== pj.y > y && x < ((pj.x - pi.x) * (y - pi.y)) / (pj.y - pi.y) + pi.x;
			if (crosses) inside = !inside;
		}
		return inside;
	}
	function shapeContains(shape, x, y) {
		if (shape.type === 'rect') return x >= shape.x && x <= shape.x + shape.w && y >= shape.y && y <= shape.y + shape.h;
		if (shape.type === 'circle') {
			const dx = x - shape.cx;
			const dy = y - shape.cy;
			return dx * dx + dy * dy <= shape.r * shape.r;
		}
		return pointInPolygon(shape.points, x, y);
	}
	const layerCache = { result: null, theme: '', base: null, heat: null, storm: null, metric: null, highlight: null };
	function buildCellLayer(kind) {
		const result = state.result;
		const cells = result.proposed.cells;
		const earlier = result.baseline.cells;
		const nx = cells.nx;
		const ny = cells.ny;
		const off = document.createElement('canvas');
		off.width = nx;
		off.height = ny;
		const ctx = off.getContext('2d');
		if (!ctx) return null;
		const image = ctx.createImageData(nx, ny);
		const data = image.data;
		const palette = {};
		const rgbFor = (name) => {
			if (!palette[name]) palette[name] = hexRgb(cssColor(name));
			return palette[name];
		};
		const paper = rgbFor('--surface');
		const heatRgb = rgbFor('--heat');
		const waterRgb = rgbFor('--water');
		const meadowRgb = rgbFor('--map-meadow');
		const highlightRgb = rgbFor('--map-highlight');
		const metric = state.highlightedMetric;
		for (let j = 0; j < ny; j += 1) {
			const row = (ny - 1 - j) * nx;
			for (let i = 0; i < nx; i += 1) {
				const index = j * nx + i;
				const coverIndex = cells.cover[index];
				if (coverIndex === 255) continue;
				const key = E.RASTER_COVER_KEYS[coverIndex];
				const sealed = IMPERVIOUS_COVERS.includes(key);
				const wasSealed = earlier.cover[index] !== 255 && IMPERVIOUS_COVERS.includes(E.RASTER_COVER_KEYS[earlier.cover[index]]);
				const converted = earlier.cover[index] !== coverIndex;
				let rgb = null;
				let alpha = 255;
				if (kind === 'highlight') {
					let on = false;
					if (metric === 'canopy') on = cells.canopyCount[index] >= 1;
					else if (metric === 'cooling') on = cells.surfaceDeltaC[index] > 0;
					else if (metric === 'runoff') on = converted || (sealed && cells.canopyCount[index] >= 1);
					else if (metric === 'peak') on = converted;
					else if (metric === 'biodiversity') on = cells.canopyCount[index] >= 1 || cells.lowVegetationCount[index] >= 1;
					else if (metric === 'water') on = proposedVegetationMask()[index] === 1;
					if (!on) continue;
					rgb = highlightRgb;
					alpha = 120;
				} else if (kind === 'base') {
					rgb = rgbFor(COVER_VAR[key]);
					if (state.compare && !converted) rgb = mixRgb(rgb, paper, 0.5);
				} else if (kind === 'heat') {
					if (!sealed) continue;
					const cooled = Math.min(1, Math.max(0, cells.surfaceDeltaC[index]) / 25);
					rgb = mixRgb(heatRgb, paper, cooled * 0.8);
					alpha = Math.round(185 - 85 * cooled);
				} else {
					if (wasSealed && !sealed) {
						rgb = meadowRgb;
						alpha = 215;
					} else if (sealed) {
						rgb = waterRgb;
						alpha = 95;
					} else continue;
				}
				const p = (row + i) * 4;
				data[p] = rgb[0];
				data[p + 1] = rgb[1];
				data[p + 2] = rgb[2];
				data[p + 3] = alpha;
			}
		}
		ctx.putImageData(image, 0, 0);
		return off;
	}
	let proposedMaskCache = { result: null, mask: null };
	function proposedVegetationMask() {
		if (proposedMaskCache.result === state.result && proposedMaskCache.mask) return proposedMaskCache.mask;
		const cells = state.result.proposed.cells;
		const mask = new Uint8Array(cells.nx * cells.ny);
		cells.entries.forEach((entry) => {
			if (entry.planting.phase !== 'proposed') return;
			entry.vegetationCells.forEach((index) => { mask[index] = 1; });
		});
		proposedMaskCache = { result: state.result, mask };
		return mask;
	}
	function cellLayers() {
		const theme = document.documentElement.getAttribute('data-theme') || '';
		if (layerCache.result !== state.result || layerCache.theme !== theme || layerCache.compare !== state.compare) {
			layerCache.base = buildCellLayer('base');
			layerCache.heat = buildCellLayer('heat');
			layerCache.storm = buildCellLayer('storm');
			layerCache.highlight = null;
			layerCache.metric = null;
			layerCache.result = state.result;
			layerCache.theme = theme;
			layerCache.compare = state.compare;
		}
		if (state.highlightedMetric && layerCache.metric !== state.highlightedMetric) {
			layerCache.highlight = buildCellLayer('highlight');
			layerCache.metric = state.highlightedMetric;
		}
		return layerCache;
	}
	function traceShape(ctx, shape) {
		ctx.beginPath();
		if (shape.type === 'rect') {
			const rect = screenRect(shape);
			ctx.rect(rect.x, rect.y, rect.w, rect.h);
		} else if (shape.type === 'circle') {
			ctx.arc(sx(shape.cx), sy(shape.cy), shape.r * view.scale, 0, Math.PI * 2);
		} else {
			shape.points.forEach((point) => ctx.lineTo(sx(point.x), sy(point.y)));
			ctx.closePath();
		}
	}
	function fillShape(ctx, shape) {
		traceShape(ctx, shape);
		ctx.fill();
	}
	function strokeShape(ctx, shape) {
		traceShape(ctx, shape);
		ctx.stroke();
	}
	function drawReferenceImage(ctx) {
		const image = state.reference.image;
		const meta = state.project.referenceImage;
		if (!image) return;
		ctx.save();
		ctx.globalAlpha = state.reference.previewOpacity === null || state.reference.previewOpacity === undefined ? meta.opacity : state.reference.previewOpacity;
		if (meta.metersPerPixel !== null) {
			const k = meta.metersPerPixel * 1000 * view.scale;
			ctx.translate(sx(meta.offsetXM * 1000), sy(meta.offsetYM * 1000));
			ctx.rotate((meta.rotationDeg * Math.PI) / 180);
			ctx.drawImage(image, (-image.width * k) / 2, (-image.height * k) / 2, image.width * k, image.height * k);
			state.reference.fit = null;
		} else {
			const k = Math.min((view.worldW * view.scale * 0.9) / image.width, (view.worldH * view.scale * 0.9) / image.height);
			const left = sx(view.worldW / 2) - (image.width * k) / 2;
			const top = sy(view.worldH / 2) - (image.height * k) / 2;
			ctx.drawImage(image, left, top, image.width * k, image.height * k);
			state.reference.fit = { left, top, k };
		}
		ctx.restore();
	}
	const reduced = matchMedia('(prefers-reduced-motion: reduce)');
	let visible = true, frame = 0, lastPaint = 0, burst, streak, expiry;
	function animate(now) {
		if (now - lastPaint < (burst ? 16 : 50)) {
			frame = requestAnimationFrame(animate);
			return;
		}
		frame = 0;
		renderCanvas();
	}
	function pollinators(ctx, entries, time) {
		const { canopyPct, lowVegetationPct } = state.result.proposed.canopy;
		const count = Math.min(8, entries.length, 1 + Math.floor((canopyPct + lowVegetationPct) / 10));
		ctx.save();
		for (let i = 0; i < count; i++) {
			const entry = entries[Math.floor(i * entries.length / count)];
			const center = shapeCenter(entry.vegetationShape);
			const x = sx(center.x), y = sy(center.y);
			const a = time * 0.7 + i * 4;
			for (let j = 0; j < 4; j++) {
				const t = (time * 0.21 + i * 0.31 + j * 0.25) % 1;
				ctx.fillStyle = '#fff8aa';
				ctx.globalAlpha = Math.sin(t * Math.PI);
				ctx.beginPath();
				ctx.arc(x + t * 32 - 9 + 5 * Math.sin(a + j * 5), y - 38 * t, 1.5, 0, 6.29);
				ctx.fill();
			}
			ctx.globalAlpha = 1;
			ctx.save();
			ctx.translate(x + 23 * Math.cos(a), y + 12 * Math.sin(2 * a) - 10);
			ctx.rotate(0.6 * Math.cos(a));
			ctx.strokeStyle = '#482d16';
			ctx.fillStyle = i % 2 ? '#ffae3d' : '#fff38a';
			for (const side of [-1, 1]) {
				const w = 2.5 + Math.sin(time * 13 + i);
				ctx.beginPath();
				ctx.ellipse(side * w, 0, w, 4.3, side * 0.5, 0, 6.29);
				ctx.fill();
				ctx.stroke();
			}
			ctx.restore();
		}
		ctx.restore();
	}
	// One reading of a planting, shared by the preview and the placed result.
	function placement(section, before, id, prior) {
		const { cells, canopy } = section;
		const gain = E.corridor(cells, id, prior);
		const { links, plant } = gain;
		gain.section = section;
		const key = plant.isCanopy ? 'canopyAreaM2' : 'lowVegetationAreaM2';
		gain.label = '+' + fmtArea(canopy[key] - before.canopy[key]) + (plant.isCanopy ? ' canopy' : ' cover');
		// Point to the hardscape cell with the greatest additional modeled cooling.
		let best = 0;
		for (const i of plant.vegetationCells) {
			const cooling = cells.surfaceDeltaC[i] - before.cells.surfaceDeltaC[i];
			if (cooling > best) {
				best = cooling;
				gain.shade = { x: (i % cells.nx + 0.5) * E.CELL_MM, y: (Math.floor(i / cells.nx) + 0.5) * E.CELL_MM };
			}
		}
		const mean = section.microclimate.surfaceCoolingMeanC;
		const priorMean = before.microclimate.surfaceCoolingMeanC;
		if (best && (state.layers.heat || state.lens) && priorMean !== null && mean - priorMean >= 0.01) {
			gain.label = '-' + fmtTemp(mean - priorMean) + ' avg surface';
		}
		if (links.length) gain.label += '  ·  +' + links.length + ' link' + (links.length === 1 ? '' : 's');
		return gain;
	}
	function celebrate(id, prior, before) {
		burst = placement(state.result.proposed, before, id, prior);
		const { chain, pitch, links } = burst;
		streak = { id, chain };
		burst.start = performance.now();
		expiry = setTimeout(() => { burst = null; renderMap(); }, 1650);
		blip(pitch, 180);
		if (links.length) blip(pitch * 2, 100);
	}
	let hover = null, preview = null, previewKey = '', previewResult, previewWait, previewCost = 0;
	// What a click or Enter would plant now. A tree dropped without a drag takes its species crown.
	function candidatePlanting() {
		if (!state.result || state.calibrating || effectiveDrawTarget() !== 'planting') return null;
		if (state.draft) return newPlanting(draftShape());
		return hover && state.tool === 'circle' && currentPlantingKind() === 'tree' ? newPlanting({ type: 'circle', cx: hover.x, cy: hover.y, r: 0 }) : null;
	}
	function syncPreview() {
		const planting = candidatePlanting();
		const key = planting ? E.stableStringify(planting) + state.layers.heat + state.lens : '';
		if (key === previewKey && previewResult === state.result) return;
		previewKey = key;
		previewResult = state.result;
		clearTimeout(previewWait);
		if (!planting) {
			preview = null;
			$('hoverInfo').textContent = '';
			return;
		}
		// Large sites wait for the pointer to rest.
		previewWait = setTimeout(() => {
			const start = performance.now();
			try {
				preview = placement(E.previewPlanting(state.project, planting), state.result.proposed, planting.id);
			} catch (error) {
				if (error.code !== 'INPUT_ERROR') throw error;
				preview = null;
			}
			previewCost = performance.now() - start;
			$('hoverInfo').textContent = preview ? 'Preview ' + preview.label : '';
			renderMap();
		}, previewCost > 40 ? previewCost : 0);
	}
	function clearHover() {
		hover = null;
		$('hoverInfo').textContent = '';
		if (preview) renderMap();
	}
	const lensOf = (section) => section.lens || (section.lens = E.thermalLens(state.project, section.cells));
	const lensNow = () => (preview || state.result && { section: state.result.proposed })?.section;
	// Orange against teal stays distinct in every common form of color blindness.
	const LENS_STOPS = [[-5, [0, 78, 92]], [-2.5, [20, 150, 146]], [0, [247, 241, 214]], [2, [246, 164, 58]], [3.9, [203, 58, 46]]];
	function lensImage(section) {
		if (section.image) return section.image;
		const { nx, ny } = section.cells;
		const off = document.createElement('canvas');
		off.width = nx;
		off.height = ny;
		const ctx = off.getContext('2d');
		const image = ctx.createImageData(nx, ny);
		lensOf(section).values.forEach((value, i) => {
			if (Number.isNaN(value)) return;
			value = Math.min(3.9, value);
			const at = Math.max(1, LENS_STOPS.findIndex((stop) => value <= stop[0]));
			const [low, from] = LENS_STOPS[at - 1], [high, to] = LENS_STOPS[at];
			image.data.set([...mixRgb(from, to, (value - low) / (high - low)), 255], ((ny - 1 - Math.floor(i / nx)) * nx + i % nx) * 4);
		});
		ctx.putImageData(image, 0, 0);
		return section.image = off;
	}
	const lensNumber = (value, step) => signed(isImperial() ? value * 1.8 : value, step, '').trim();
	function renderLens(svg) {
		const section = lensNow();
		$('lensKey').hidden = !state.lens || !section;
		if ($('lensKey').hidden) return;
		const { values, meanC } = lensOf(section);
		const now = lensOf(state.result.proposed).meanC;
		$('lensMean').textContent = 'Est. air avg ' + lensNumber(now, 0.01) + (preview ? ' → ' + lensNumber(meanC, 0.01) : '') + ' ' + TEMPERATURE.unit();
		$('lensLow').textContent = lensNumber(-5, 0.1);
		$('lensHigh').textContent = lensNumber(3.9, 0.1);
		const { nx, ny } = section.cells;
		const step = [2500, 5000, 10000, 20000, 50000].find((mm) => mm * view.scale >= 31) / E.CELL_MM || nx;
		const size = step * E.CELL_MM * view.scale;
		let grid = '';
		for (let top = 0; top < ny; top += step) {
			for (let left = 0; left < nx; left += step) {
				let sum = 0, count = 0;
				for (let j = top; j < Math.min(ny, top + step); j++) {
					for (let i = left; i < Math.min(nx, left + step); i++) {
						const value = values[j * nx + i];
						if (!Number.isNaN(value)) sum += value, count++;
					}
				}
				// Slivers at the site edge keep their color without a number.
				if (count < step * step / 2) continue;
				const x = sx(left * E.CELL_MM), y = sy((top + step) * E.CELL_MM);
				grid += 'M' + x + ' ' + y + 'h' + size + 'v' + size + 'h' + -size + 'z';
				addLabel(svg, x + size / 2, y + size / 2 + 4, lensNumber(sum / count, 0.1), { class: 'lens-tile', 'text-anchor': 'middle' });
			}
		}
		svg.prepend(svgEl('path', { d: grid, class: 'lens-grid' }));
	}
	function setLens(on) {
		state.lens = on;
		$('lensBtn').setAttribute('aria-pressed', String(on));
		if (on) state.highlightedMetric = null;
		renderImpactCards();
		renderMap();
		announce(on ? 'Thermal lens on. ' + $('lensMean').textContent : 'Thermal lens off.');
	}
	function drawLinks(svg, held, name) {
		const { plant, links, label } = held;
		const center = shapeCenter(plant.vegetationShape);
		const x = sx(center.x), y = sy(center.y);
		const group = svgEl('g', { class: name, 'pointer-events': 'none' });
		function arc(to, color) {
			const u = sx(to.x), v = sy(to.y);
			const d = ['M', x, y, 'Q', (x + u) / 2 + 9, (y + v) / 2 - 25, u, v].join(' ');
			group.append(svgEl('path', { d, fill: 'none', stroke: '#104638', 'stroke-width': 5 }),
				svgEl('path', { d, fill: 'none', stroke: color, 'stroke-width': 2.5 }),
				svgEl('circle', { cx: u, cy: v, r: 5, fill: color, stroke: '#104638', 'stroke-width': 2 }));
		}
		for (const link of links) arc(shapeCenter(link.vegetationShape), '#ffe990');
		if (held.shade && (state.layers.heat || state.lens)) arc(held.shade, '#76e5ff');
		if (held === preview) group.append(svgShape(plant.vegetationShape, { class: 'draft' }));
		group.append(svgEl('circle', { cx: x, cy: y, r: 18, fill: 'none', stroke: '#fff5bc', 'stroke-width': 3 }));
		const badge = svgEl('g', { class: held === preview ? 'gain-next' : 'gain' });
		const text = svgEl('text', { y: 5, fill: '#fff9cf', 'text-anchor': 'middle', text: label });
		badge.append(text);
		group.append(badge);
		svg.append(group);
		const w = Math.min(view.width - 8, text.getComputedTextLength() + 24);
		const left = Math.max(w / 2 + 4, Math.min(view.width - w / 2 - 4, x));
		badge.setAttribute('transform', 'translate(' + left + ' ' + Math.max(27, y - 46) + ')');
		badge.prepend(svgEl('rect', { x: -w / 2, y: -15, width: w, height: 30, rx: 15, fill: '#103e30', stroke: '#ffe990', 'stroke-width': 2 }));
	}
	function drawCanopy(ctx) {
		const entries = state.result.proposed.cells.entries;
		const moving = !reduced.matches && !state.dragging;
		const time = lastPaint / 1000;
		if (moving && entries.length && visible && !frame) frame = requestAnimationFrame(animate);
		entries.forEach((entry, index) => {
			const proposed = entry.planting.phase === 'proposed';
			const shape = liveCanopyShape(entry);
			ctx.save();
			if (moving) {
				ctx.translate(1.35 * Math.sin(time * 1.7 + index), 0);
				if (entry === burst?.plant) {
					const center = shapeCenter(shape);
					const t = (lastPaint - burst.start) / 1000;
					const scale = 1 - 0.55 * Math.cos(t * 26) * Math.exp(-9 * t);
					ctx.translate(sx(center.x), sy(center.y));
					ctx.scale(scale, scale);
					ctx.translate(-sx(center.x), -sy(center.y));
				}
			}
			paintPlant(ctx, entry, shape, proposed);
			ctx.restore();
		});
		if (preview) paintPlant(ctx, preview.plant, preview.plant.vegetationShape, true);
		if (moving) pollinators(ctx, entries, time);
	}
	function paintPlant(ctx, entry, shape, proposed) {
		if (entry.kind === 'herb-bed') {
			ctx.fillStyle = cssColor('--map-lowveg');
			fillShape(ctx, shape);
			return;
		}
		if (shape.type === 'circle' && shape.r * view.scale >= 2) {
			const cx = sx(shape.cx), cy = sy(shape.cy), r = shape.r * view.scale;
			let h = 0;
			for (let i = 0; i < entry.id.length; i++) h = (h * 31 + entry.id.charCodeAt(i)) >>> 0;
			const row = entry.planting.speciesMix.find((x) => x.share > 0);
			const sp = row ? E.SPECIES_BY_ID[row.speciesId] : null;
			const g = !sp ? 3 : sp.habit === 'evergreen' && sp.layer === 'canopy-tree' ? 2 : sp.layer === 'small-tree' || sp.layer === 'shrub' ? 3 : sp.id === 'live-oak' ? 0 : 1;
			const n = [14, 16, 10, 12][g], d = [0.22, 0.3, 0.52, 0.1][g], f = [3, 5, 5, 2][g];
			ctx.globalAlpha = 0.15;
			ctx.fillStyle = '#000';
			ctx.beginPath();
			ctx.ellipse(cx + r * 0.12, cy + r * 0.16, r * 0.94, r * 0.9, 0, 0, 6.284);
			ctx.fill();
			ctx.globalAlpha = state.compare && !proposed ? 0.55 : 1;
			ctx.fillStyle = cssColor(proposed ? '--map-canopy-proposed' : '--map-canopy-existing');
			ctx.beginPath();
			for (let i = 0; i <= n; i++) {
				const a = (h % 628) / 100 + (i / n) * 6.284;
				const rr = r * (1 - d * (0.5 + 0.5 * Math.sin(a * f + (h % 7))));
				const px = cx + Math.cos(a) * rr, py = cy + Math.sin(a) * rr;
				if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
			}
			ctx.closePath();
			ctx.fill();
			ctx.globalAlpha = 0.12;
			ctx.fillStyle = '#fff';
			ctx.beginPath();
			ctx.arc(cx - r * 0.2, cy - r * 0.25, r * 0.42, 0, 6.284);
			ctx.fill();
			if (proposed && (state.compare || view.scale * 1000 >= 6)) {
				ctx.globalAlpha = 0.9;
				ctx.strokeStyle = cssColor('--canopy');
				ctx.lineWidth = state.compare ? 1.5 : 1;
				ctx.stroke();
			}
			ctx.globalAlpha = 1;
			return;
		}
		ctx.globalAlpha = state.compare && !proposed ? 0.55 : 1;
		ctx.fillStyle = cssColor(proposed ? '--map-canopy-proposed' : '--map-canopy-existing');
		fillShape(ctx, shape);
		if (proposed && (state.compare || view.scale * 1000 >= 6)) {
			ctx.globalAlpha = 0.9;
			ctx.strokeStyle = cssColor('--canopy');
			ctx.lineWidth = state.compare ? 1.5 : 1;
			strokeShape(ctx, shape);
		}
		ctx.globalAlpha = 1;
	}
	function renderCanvas() {
		lastPaint = performance.now();
		const canvas = $('mapCanvas');
		const ctx = canvas.getContext('2d');
		const dpr = canvas.width / view.width;
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.clearRect(0, 0, view.width, view.height);
		if (!state.result) return;
		syncWorld();
		const layers = cellLayers();
		const left = sx(0);
		const top = sy(view.worldH);
		const width = view.worldW * view.scale;
		const height = view.worldH * view.scale;
		if (state.layers.reference && state.reference.image) drawReferenceImage(ctx);
		ctx.imageSmoothingEnabled = false;
		if (state.layers.surfaces && layers.base) ctx.drawImage(layers.base, left, top, width, height);
		if (state.layers.heat && !state.lens && layers.heat) {
			ctx.globalAlpha = state.compare ? 0.3 : 0.85;
			ctx.drawImage(layers.heat, left, top, width, height);
			ctx.globalAlpha = 1;
		}
		if (state.layers.stormwater && layers.storm) {
			ctx.globalAlpha = 0.9;
			ctx.drawImage(layers.storm, left, top, width, height);
			ctx.globalAlpha = 1;
		}
		if (state.highlightedMetric && layers.highlight) ctx.drawImage(layers.highlight, left, top, width, height);
		if (state.layers.canopy) drawCanopy(ctx);
		if (state.lens) {
			ctx.globalAlpha = 0.78;
			ctx.imageSmoothingEnabled = true;
			ctx.drawImage(lensImage(lensNow()), left, top, width, height);
			ctx.globalAlpha = 1;
		}
	}
	function isSelected(kind, id) {
		return state.selection !== null && state.selection.kind === kind && state.selection.id === id;
	}
	function svgShape(shape, attrs) {
		if (shape.type === 'rect') {
			const rect = screenRect(shape);
			return svgEl('rect', Object.assign({ x: rect.x, y: rect.y, width: rect.w, height: rect.h }, attrs));
		}
		if (shape.type === 'circle') {
			return svgEl('circle', Object.assign({ cx: sx(shape.cx), cy: sy(shape.cy), r: shape.r * view.scale }, attrs));
		}
		return svgEl('polygon', Object.assign({ points: shape.points.map((point) => sx(point.x) + ',' + sy(point.y)).join(' ') }, attrs));
	}
	function shapeCenter(shape) {
		if (shape.type === 'rect') return { x: shape.x + shape.w / 2, y: shape.y + shape.h / 2 };
		if (shape.type === 'circle') return { x: shape.cx, y: shape.cy };
		const bounds = E.shapeBounds(shape);
		return { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 };
	}
	function addLabel(svg, x, y, text, attrs) {
		const label = svgEl('text', Object.assign({ x, y, class: 'label', text }, attrs));
		svg.append(label);
		return label;
	}
	function addHandles(svg, shape) {
		const points = [];
		if (shape.type === 'rect') {
			points.push({ x: shape.x, y: shape.y }, { x: shape.x + shape.w, y: shape.y }, { x: shape.x + shape.w, y: shape.y + shape.h }, { x: shape.x, y: shape.y + shape.h });
		} else if (shape.type === 'circle') {
			points.push({ x: shape.cx, y: shape.cy }, { x: shape.cx + shape.r, y: shape.cy });
		} else {
			shape.points.forEach((point) => points.push(point));
		}
		points.forEach((point) => {
			svg.append(svgEl('rect', { x: sx(point.x) - 5, y: sy(point.y) - 5, width: 10, height: 10, class: 'handle' }));
		});
	}
	function nativeStatusText(planting) {
		const library = speciesMap();
		const flags = planting.speciesMix.filter((row) => row.share > 0).map((row) => E.isNativeForRegion(library[row.speciesId], state.project.site.regionTag));
		if (flags.every(Boolean)) return 'native';
		if (flags.some(Boolean)) return 'partly native';
		return 'introduced';
	}
	function scaleBarLength() {
		const raw = (110 / view.scale) * 1.25;
		if (isImperial()) {
			const options = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
			let best = options[0];
			options.forEach((feet) => { if (feet * U.mmPerFoot <= raw) best = feet; });
			return best * U.mmPerFoot;
		}
		const pow = Math.pow(10, Math.floor(Math.log10(raw)));
		let best = pow / 10;
		[1, 2, 5, 10].forEach((multiple) => { if (multiple * pow <= raw) best = multiple * pow; });
		return best;
	}
	function renderSvg() {
		const svg = $('mapSvg');
		syncWorld();
		svg.setAttribute('viewBox', '0 0 ' + view.width + ' ' + view.height);
		clear(svg);
		const boundary = state.project.site.boundary;
		if (!boundary) {
			addLabel(svg, view.width / 2, view.height / 2, 'Draw a rectangular site to begin', { 'text-anchor': 'middle', 'font-size': 16 });
			// Draft boundary stays shown so corners and size show before Enter.
			renderDraft(svg);
			return;
		}
		const zoomed = view.scale * 1000 >= 9;
		const sparse = state.project.plantings.length + state.project.surfaces.length <= 14;
		const showLabels = (zoomed || sparse) && !state.dragging && !state.lens;
		svg.append(svgShape(boundary, { class: 'shape', 'stroke-width': 2.5, 'stroke-linejoin': 'round' }));
		const library = speciesMap();
		if (state.layers.surfaces) {
			const placed = [];
			state.project.surfaces.forEach((surface) => {
				const classes = 'shape' + (surface.phase === 'proposed' ? ' shape-proposed' : '') + (isSelected('surface', surface.id) ? ' shape-selected' : '');
				const shape = liveShape('surface', surface);
				svg.append(svgShape(shape, { class: classes, 'stroke-linejoin': 'round' }));
				if (!state.dragging && !state.lens) {
					const text = SHORT_SURFACE[surface.surfaceType] || surface.surfaceType;
					const b = E.shapeBounds(shape);
					const x0 = sx(b.minX), x1 = sx(b.maxX), y0 = sy(b.maxY), y1 = sy(b.minY);
					const tw = text.length * 6.6 + 8, th = 17;
					if (x1 - x0 >= tw && y1 - y0 >= th) {
						const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2 + 4;
						const rx = cx - tw / 2, ry = cy - th / 2;
						if (rx >= 0 && ry >= 0 && rx + tw <= view.width && ry + th <= view.height && !placed.some((p) => rx < p[0] + p[2] && rx + tw > p[0] && ry < p[1] + p[3] && ry + th > p[1])) {
							placed.push([rx, ry, tw, th]);
							addLabel(svg, cx, cy, text, { 'text-anchor': 'middle', 'font-size': 11 });
						}
					}
				}
			});
		}
		const entriesById = {};
		if (state.result) state.result.proposed.cells.entries.forEach((entry) => { entriesById[entry.id] = entry; });
		if (state.layers.canopy || state.layers.biodiversity) {
			state.project.plantings.forEach((planting) => {
				const entry = entriesById[planting.id];
				const selected = isSelected('planting', planting.id);
				const proposed = planting.phase === 'proposed';
				const shape = liveShape('planting', planting);
				const classes = 'shape' + (proposed ? ' shape-proposed' : '') + (selected ? ' shape-selected' : '');
				if (entry && state.layers.canopy && planting.kind !== 'herb-bed' && (zoomed || state.compare || selected)) {
					svg.append(svgShape(liveCanopyShape(entry), { class: 'shape canopy-shape' + (selected ? ' shape-selected' : ''), 'stroke-width': selected ? 3 : 1 }));
				}
				if (state.layers.biodiversity) {
					const status = nativeStatusText(planting);
					const dash = status === 'native' ? null : status === 'partly native' ? '7 4' : '2 4';
					svg.append(svgShape(shape, { class: classes, 'stroke-dasharray': dash || (proposed ? '7 4' : 'none') }));
					if (showLabels) {
						const center = shapeCenter(shape);
						addLabel(svg, sx(center.x), sy(center.y) - 14, status, { 'text-anchor': 'middle', 'font-size': 11 });
					}
				}
				if (planting.kind === 'tree') {
					const radius = Math.max(2.5, Math.min(5, (planting.pitRadiusMm || 1000) * view.scale));
					svg.append(svgEl('circle', { cx: sx(shape.cx), cy: sy(shape.cy), r: radius, class: 'trunk', style: 'fill: var(--text)' }));
					if (planting.groundAction === 'depave-plant' && planting.pitRadiusMm) {
						svg.append(svgEl('circle', { cx: sx(shape.cx), cy: sy(shape.cy), r: planting.pitRadiusMm * view.scale, class: 'shape', 'stroke-dasharray': '3 3', 'stroke-width': 1 }));
					}
				}
				if (showLabels && state.layers.canopy && !burst && !preview) {
					const names = planting.speciesMix.filter((row) => row.share > 0).map((row) => library[row.speciesId].commonName);
					const center = shapeCenter(shape);
					addLabel(svg, sx(center.x), sy(center.y) + (planting.kind === 'tree' ? 18 : 14), names.join(' and '), { 'text-anchor': 'middle', 'font-size': 11 });
				}
			});
		}
		renderLens(svg);
		if (state.selection) {
			const object = findObject(state.selection.kind, state.selection.id);
			if (object) addHandles(svg, liveShape(state.selection.kind, object));
		}
		renderDraft(svg);
		renderMeasure(svg);
		renderCalibration(svg);
		renderScaleBar(svg);
		renderNorthArrow(svg);
		if (state.layers.canopy && (preview || burst)) drawLinks(svg, preview || burst, preview ? 'preview' : 'corridor');
		if (state.layers.reference && state.reference.image && state.reference.fit && state.project.referenceImage.metersPerPixel === null) {
			addLabel(svg, state.reference.fit.left, state.reference.fit.top - 6, 'Image for reference only, scale not calibrated', { 'font-size': 11 });
		}
	}
	function renderScaleBar(svg) {
		const lengthMm = scaleBarLength();
		const px = lengthMm * view.scale;
		const x = 16;
		const y = view.height - 8;
		svg.append(svgEl('path', { d: 'M' + x + ' ' + (y - 5) + ' V' + y + ' H' + (x + px) + ' V' + (y - 5), class: 'scale-bar' }));
		addLabel(svg, x + px + 6, y - 2, fmtLength(lengthMm), { 'font-size': 11 });
		$('scaleBarText').textContent = 'Scale bar ' + fmtLength(lengthMm) + ', about 1 to ' + E.formatNumber((1 / view.scale) / (25.4 / 96), 1) + ' on this screen';
	}
	function renderNorthArrow(svg) {
		const x = sx(view.worldW) - 18;
		const y = sy(view.worldH) + 26;
		svg.append(svgEl('path', { d: 'M' + x + ' ' + (y - 12) + ' l-5 12 h10 z', class: 'scale-bar', style: 'fill: var(--text)' }));
		addLabel(svg, x, y - 16, 'N', { 'text-anchor': 'middle', 'font-size': 11 });
	}
	function translateShape(shape, dx, dy) {
		if (shape.type === 'rect') return { type: 'rect', x: shape.x + dx, y: shape.y + dy, w: shape.w, h: shape.h };
		if (shape.type === 'circle') return { type: 'circle', cx: shape.cx + dx, cy: shape.cy + dy, r: shape.r };
		return { type: 'polygon', points: shape.points.map((point) => ({ x: point.x + dx, y: point.y + dy })) };
	}
	function liveShape(kind, object) {
		if (state.dragging && state.dragging.kind === kind && state.dragging.id === object.id) return state.dragging.shape;
		return object.shape;
	}
	function liveCanopyShape(entry) {
		const drag = state.dragging;
		if (!drag || drag.kind !== 'planting' || drag.id !== entry.id) return entry.vegetationShape;
		if (entry.kind !== 'tree' || entry.planting.phase === 'baseline') return drag.shape;
		const base = entry.planting.shape.r || 1;
		return { type: 'circle', cx: drag.shape.cx, cy: drag.shape.cy, r: Math.max(0, Math.round((entry.vegetationShape.r * drag.shape.r) / base)) };
	}
	function draftShape() {
		const draft = state.draft;
		if (!draft) return null;
		if (draft.tool === 'rect') {
			return { type: 'rect', x: Math.min(draft.x0, draft.x1), y: Math.min(draft.y0, draft.y1), w: Math.abs(draft.x1 - draft.x0), h: Math.abs(draft.y1 - draft.y0) };
		}
		if (draft.tool === 'circle') {
			return { type: 'circle', cx: draft.x0, cy: draft.y0, r: Math.max(Math.abs(draft.x1 - draft.x0), Math.abs(draft.y1 - draft.y0)) };
		}
		return { type: 'polygon', points: draft.points.map((point) => ({ x: point.x, y: point.y })) };
	}
	function shapeAreaMm2(shape) {
		if (shape.type === 'rect') return shape.w * shape.h;
		if (shape.type === 'circle') return Math.PI * shape.r * shape.r;
		let twice = 0;
		shape.points.forEach((point, i) => {
			const next = shape.points[(i + 1) % shape.points.length];
			twice += point.x * next.y - next.x * point.y;
		});
		return Math.abs(twice) / 2;
	}
	function shapePerimeterMm(shape) {
		if (shape.type === 'rect') return 2 * (shape.w + shape.h);
		if (shape.type === 'circle') return 2 * Math.PI * shape.r;
		let total = 0;
		shape.points.forEach((point, i) => {
			const next = shape.points[(i + 1) % shape.points.length];
			total += Math.hypot(next.x - point.x, next.y - point.y);
		});
		return total;
	}
	function shapeDimensionText(shape) {
		if (shape.type === 'rect') return fmtLength(shape.w) + ' by ' + fmtLength(shape.h) + ', ' + fmtArea(shape.w * shape.h / 1e6);
		if (shape.type === 'circle') return 'Radius ' + fmtLength(shape.r) + ', ' + fmtArea((Math.PI * shape.r * shape.r) / 1e6);
		return fmtLength(shapePerimeterMm(shape)) + ' around, ' + fmtArea(shapeAreaMm2(shape) / 1e6);
	}
	function renderDraft(svg) {
		const draft = state.draft;
		if (!draft) return;
		const shape = draftShape();
		const empty = !shape || (shape.type === 'rect' && (shape.w === 0 || shape.h === 0)) || (shape.type === 'circle' && shape.r === 0) || (shape.type === 'polygon' && shape.points.length < 2);
		if (!empty) {
			svg.append(svgShape(shape, { class: 'draft' + (draft.invalid ? ' shape-invalid' : ''), 'stroke-linejoin': 'round' }));
			if (shape.type === 'polygon' || shape.type === 'rect') {
				const center = shapeCenter(shape);
				addLabel(svg, sx(center.x), sy(center.y) + 4, shapeDimensionText(shape), { 'text-anchor': 'middle', 'font-size': 11 });
			}
		}
		if (draft.tool === 'polygon') {
			draft.points.forEach((point) => {
				svg.append(svgEl('rect', { x: sx(point.x) - 4, y: sy(point.y) - 4, width: 8, height: 8, class: 'handle' }));
			});
			if (draft.points.length > 0) {
				const last = draft.points[draft.points.length - 1];
				addLabel(svg, sx(last.x) + 10, sy(last.y) - 10, draft.points.length + ' point' + (draft.points.length === 1 ? '' : 's') + ', press Enter to finish', { 'font-size': 11 });
			}
		} else if (draft.tool === 'circle' && !empty && !preview) {
			addLabel(svg, sx(shape.cx), sy(shape.cy) - shape.r * view.scale - 8, shapeDimensionText(shape), { 'text-anchor': 'middle', 'font-size': 11 });
		}
	}
	function measureTotalMm(points) {
		let total = 0;
		for (let i = 1; i < points.length; i += 1) total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
		return total;
	}
	function measureText(points) {
		if (points.length < 2) return '';
		let text = fmtLength(measureTotalMm(points));
		if (points.length >= 3) {
			const closed = points.concat([points[0]]);
			text += ' around, ' + fmtArea(shapeAreaMm2({ type: 'polygon', points }) / 1e6) + ' enclosed, ' + fmtLength(measureTotalMm(closed)) + ' closed';
		}
		return text;
	}
	function renderMeasure(svg) {
		const measure = state.measure;
		if (!measure || measure.points.length === 0) return;
		const points = measure.points;
		if (points.length >= 2) {
			svg.append(svgEl('polyline', { points: points.map((point) => sx(point.x) + ',' + sy(point.y)).join(' '), class: 'draft', fill: 'none', 'stroke-linejoin': 'round' }));
			for (let i = 1; i < points.length; i += 1) {
				const mid = { x: (points[i].x + points[i - 1].x) / 2, y: (points[i].y + points[i - 1].y) / 2 };
				addLabel(svg, sx(mid.x) + 8, sy(mid.y) - 8, fmtLength(Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y)), { 'font-size': 11 });
			}
		}
		points.forEach((point) => {
			svg.append(svgEl('rect', { x: sx(point.x) - 4, y: sy(point.y) - 4, width: 8, height: 8, class: 'handle' }));
		});
		const last = points[points.length - 1];
		addLabel(svg, sx(last.x) + 10, sy(last.y) + 18, measureText(points), { 'font-size': 12, 'font-weight': 700 });
	}
	function hitTest(world) {
		const project = state.project;
		for (let i = project.plantings.length - 1; i >= 0; i -= 1) {
			const planting = project.plantings[i];
			const shape = state.layers.canopy && state.result ? liveCanopyShapeById(planting.id) || planting.shape : planting.shape;
			if (shapeContains(shape, world.x, world.y)) return { kind: 'planting', id: planting.id };
		}
		for (let i = project.surfaces.length - 1; i >= 0; i -= 1) {
			if (shapeContains(liveShape('surface', project.surfaces[i]), world.x, world.y)) return { kind: 'surface', id: project.surfaces[i].id };
		}
		return null;
	}
	function liveCanopyShapeById(id) {
		if (!state.result) return null;
		const entry = state.result.proposed.cells.entries.find((item) => item.id === id);
		return entry ? liveCanopyShape(entry) : null;
	}
	function hitHandle(point) {
		if (!state.selection) return null;
		const object = findObject(state.selection.kind, state.selection.id);
		if (!object) return null;
		const shape = liveShape(state.selection.kind, object);
		const candidates = [];
		if (shape.type === 'rect') {
			candidates.push({ x: shape.x, y: shape.y, mode: 'resize', index: 0 }, { x: shape.x + shape.w, y: shape.y, mode: 'resize', index: 1 },
				{ x: shape.x + shape.w, y: shape.y + shape.h, mode: 'resize', index: 2 }, { x: shape.x, y: shape.y + shape.h, mode: 'resize', index: 3 });
		} else if (shape.type === 'circle') {
			candidates.push({ x: shape.cx + shape.r, y: shape.cy, mode: 'radius', index: 0 }, { x: shape.cx, y: shape.cy, mode: 'move', index: 0 });
		} else {
			shape.points.forEach((vertex, index) => candidates.push({ x: vertex.x, y: vertex.y, mode: 'vertex', index }));
		}
		for (let i = 0; i < candidates.length; i += 1) {
			const candidate = candidates[i];
			if (Math.abs(sx(candidate.x) - point.x) <= 9 && Math.abs(sy(candidate.y) - point.y) <= 9) return candidate;
		}
		return null;
	}
	function startDrag(kind, id, mode, index, world) {
		const object = findObject(kind, id);
		if (!object) return;
		state.dragging = { kind, id, mode, index, start: world, original: clone(object.shape), shape: clone(object.shape) };
	}
	function applyDrag(world) {
		const drag = state.dragging;
		const original = drag.original;
		if (drag.mode === 'move') {
			const bounds = E.shapeBounds(original);
			let dx = world.x - drag.start.x;
			let dy = world.y - drag.start.y;
			if (snapOn()) {
				dx = snap(bounds.minX + dx) - bounds.minX;
				dy = snap(bounds.minY + dy) - bounds.minY;
			} else {
				dx = Math.round(dx);
				dy = Math.round(dy);
			}
			drag.shape = translateShape(original, dx, dy);
		} else if (drag.mode === 'resize') {
			const corners = [
				{ x: original.x + original.w, y: original.y + original.h }, { x: original.x, y: original.y + original.h },
				{ x: original.x, y: original.y }, { x: original.x + original.w, y: original.y },
			];
			const fixed = corners[drag.index];
			const moved = { x: snap(world.x), y: snap(world.y) };
			drag.shape = { type: 'rect', x: Math.min(fixed.x, moved.x), y: Math.min(fixed.y, moved.y), w: Math.abs(moved.x - fixed.x), h: Math.abs(moved.y - fixed.y) };
		} else if (drag.mode === 'radius') {
			const radius = snap(Math.hypot(world.x - original.cx, world.y - original.cy));
			drag.shape = { type: 'circle', cx: original.cx, cy: original.cy, r: Math.max(0, radius) };
		} else if (drag.mode === 'vertex') {
			const points = original.points.map((point) => ({ x: point.x, y: point.y }));
			points[drag.index] = { x: snap(world.x), y: snap(world.y) };
			drag.shape = { type: 'polygon', points };
		}
	}
	function renderMap() {
		syncPreview();
		renderCanvas();
		renderSvg();
	}
	function radioValue(name) {
		const checked = document.querySelector('input[name="' + name + '"]:checked');
		return checked ? checked.value : null;
	}
	function currentPlantingKind() {
		return radioValue('plantKind') || 'tree';
	}
	function stagePoint(event) {
		const rect = $('mapSvg').getBoundingClientRect();
		return { x: event.clientX - rect.left, y: event.clientY - rect.top };
	}
	function updateDrawTargetNote() {
		const note = $('drawTargetNote');
		let text = '';
		if (state.tool === 'select') text = 'Select, move, and resize objects';
		else if (state.tool === 'measure') text = 'Click points to measure, Enter or double-click to finish';
		else if (state.drawTarget === 'boundary') text = 'Drawing the site boundary';
		else if (state.drawTarget === 'surface') text = 'Drawing a ' + (radioValue('surfacePhase') === 'proposed' ? 'proposed replacement' : 'existing') + ' surface';
		else {
			const kind = currentPlantingKind();
			text = 'Placing a ' + (radioValue('plantPhase') === 'proposed' ? 'proposed' : 'existing') + ' ' + (kind === 'tree' ? 'tree' : kind === 'shrub-mass' ? 'shrub mass' : 'bed');
		}
		note.textContent = text;
		const armed = state.tool === 'circle' && state.drawTarget === 'planting' && currentPlantingKind() === 'tree';
		$('quickTree').textContent = armed ? 'Tap map' : '+ Tree';
		$('quickTree').setAttribute('aria-pressed', String(armed));
	}
	function effectiveDrawTarget() {
		if (!state.project.site.boundary) return 'boundary';
		return state.drawTarget;
	}
	function setTool(tool, options) {
		if ((tool === 'rect' || tool === 'polygon') && effectiveDrawTarget() === 'planting' && currentPlantingKind() === 'tree') {
			tool = 'circle';
			toast('Tree crown is a circle, so circle tool is selected.');
		}
		state.tool = tool;
		state.draft = null;
		state.measure = null;
		if (state.calibrating) cancelCalibration();
		document.querySelectorAll('#mapToolbar [data-tool]').forEach((button) => {
			button.setAttribute('aria-pressed', String(button.getAttribute('data-tool') === tool));
		});
		$('mapStage').classList.toggle('tool-select', tool === 'select');
		updateDrawTargetNote();
		renderMap();
		renderInspector();
		if (options && options.seed) seedDraft(Boolean(options.focusFields));
	}
	function seedDraft(focusFields) {
		if (state.tool !== 'rect' && state.tool !== 'circle' && state.tool !== 'polygon') return;
		const world = boundarySize();
		const center = { x: snap(world.w / 2), y: snap(world.h / 2) };
		const half = snap(Math.min(10000, world.w, world.h) / 2);
		const box = state.drawTarget === 'boundary' || !state.project.site.boundary
			? { x0: 0, y0: 0, x1: world.w, y1: world.h }
			: { x0: center.x - half, y0: center.y - half, x1: center.x + half, y1: center.y + half };
		if (state.tool === 'rect') state.draft = { tool: 'rect', x0: box.x0, y0: box.y0, x1: box.x1, y1: box.y1 };
		else if (state.tool === 'circle') {
			const crown = effectiveDrawTarget() === 'planting' && currentPlantingKind() === 'tree' ? defaultCrownRadiusMm($('treeSpecies').value) : half;
			const radius = Math.max(E.CELL_MM, Math.round(crown));
			state.draft = { tool: 'circle', x0: center.x, y0: center.y, x1: center.x + radius, y1: center.y };
		} else {
			state.draft = { tool: 'polygon', points: [{ x: box.x0, y: box.y0 }, { x: box.x1, y: box.y0 }, { x: box.x1, y: box.y1 }, { x: box.x0, y: box.y1 }] };
		}
		state.draft.seeded = true;
		state.selection = null;
		renderObjectSelect();
		renderMap();
		renderInspector();
		announce('Draft started at site center. Type coordinates, Enter to create, Escape to cancel.');
		if (focusFields) {
			const first = $('coordinateFields').querySelector('input, textarea');
			if (first) first.focus();
		}
	}
	function cancelDraft() {
		if (!state.draft) return;
		const target = effectiveDrawTarget();
		state.draft = null;
		state.dragging = null;
		renderMap();
		renderInspector();
		const button = $(target === 'boundary' ? 'boundaryPolygonBtn' : target === 'planting' ? 'drawPlantingBtn' : 'drawSurfaceBtn');
		if (button.getClientRects().length) button.focus();
	}
	function selectObject(kind, id) {
		state.selection = kind && id ? { kind, id } : null;
		if (state.selection && state.tool !== 'select') setTool('select');
		renderObjectSelect();
		renderInspector();
		renderMap();
		if (state.selection) {
			const object = findObject(kind, id);
			announce('Selected ' + (kind === 'planting' ? plantingLabel(object) : surfaceLabel(object)));
		}
	}
	function deleteSelection() {
		if (!state.selection) return;
		const candidate = clone(state.project);
		const list = state.selection.kind === 'surface' ? candidate.surfaces : candidate.plantings;
		const index = list.findIndex((item) => item.id === state.selection.id);
		if (index < 0) return;
		const label = state.selection.kind === 'planting' ? plantingLabel(list[index]) : surfaceLabel(list[index]);
		list.splice(index, 1);
		state.selection = null;
		if (commitCandidate(candidate)) toast('Deleted ' + label + '.');
	}
	function cancelAction() {
		const changed = state.draft !== null || state.measure !== null || state.calibrating || state.selection !== null;
		state.draft = null;
		state.measure = null;
		if (state.calibrating) cancelCalibration();
		state.selection = null;
		if (state.dragging) state.dragging = null;
		if (changed) {
			renderObjectSelect();
			renderInspector();
			renderMap();
		}
	}
	function onPointerDown(event) {
		if (event.pointerType === 'mouse' && event.button !== 0) return;
		const point = stagePoint(event);
		const world = toWorld(point.x, point.y);
		const svg = $('mapSvg');
		try {
			svg.setPointerCapture(event.pointerId);
		} catch (error) {
		}
		if (state.calibrating) {
			calibrationClick(point, world);
			return;
		}
		const tool = state.tool;
		if (tool === 'select') {
			const handle = hitHandle(point);
			if (handle) {
				startDrag(state.selection.kind, state.selection.id, handle.mode, handle.index, world);
				return;
			}
			const hit = hitTest(world);
			if (hit) {
				selectObject(hit.kind, hit.id);
				startDrag(hit.kind, hit.id, 'move', 0, world);
			} else {
				state.dragging = { mode: 'pan', startPx: point, ox: view.ox, oy: view.oy };
				view.userAdjusted = true;
				if (state.selection) selectObject(null, null);
			}
			return;
		}
		if (state.draft && state.draft.seeded) state.draft = null;
		if (tool === 'rect' || tool === 'circle') {
			const x = snap(world.x);
			const y = snap(world.y);
			state.draft = { tool, x0: x, y0: y, x1: x, y1: y, pointer: true };
			state.dragging = { mode: 'draft', x: event.clientX, y: event.clientY };
			// The editor opens on release, so the map never moves under a held pointer.
			renderMap();
			return;
		}
		if (tool === 'polygon' || tool === 'measure') {
			if (tool === 'polygon') polygonDraft().pointer = true;
			const store = tool === 'polygon' ? polygonDraft().points : measureLine().points;
			const previous = store[store.length - 1];
			const pointMm = { x: snap(world.x), y: snap(world.y) };
			if (!previous || previous.x !== pointMm.x || previous.y !== pointMm.y) store.push(pointMm);
			renderMap();
			renderInspector();
		}
	}
	function polygonDraft() {
		if (!state.draft || state.draft.tool !== 'polygon') state.draft = { tool: 'polygon', points: [] };
		return state.draft;
	}
	function measureLine() {
		if (!state.measure) state.measure = { points: [] };
		return state.measure;
	}
	function onPointerMove(event) {
		const point = stagePoint(event);
		const world = toWorld(point.x, point.y);
		if (state.project.site.boundary && world.x >= 0 && world.x <= view.worldW && world.y >= 0 && world.y <= view.worldH) {
			$('pointerCoords').textContent = 'x ' + num(LENGTH.show(world.x), isImperial() ? 0.1 : 0.01) + ' ' + LENGTH.unit() + ', y ' + num(LENGTH.show(world.y), isImperial() ? 0.1 : 0.01) + ' ' + LENGTH.unit();
		} else {
			$('pointerCoords').textContent = '';
		}
		if (state.dragging) {
			if (state.dragging.mode === 'pan') {
				view.ox = state.dragging.ox + point.x - state.dragging.startPx.x;
				view.oy = state.dragging.oy + point.y - state.dragging.startPx.y;
			} else if (state.dragging.mode === 'draft') {
				// A click with a small shake is still a click, so a tree keeps its species crown.
				const { draft, dragging } = state;
				const still = Math.hypot(event.clientX - dragging.x, event.clientY - dragging.y) < 6;
				draft.x1 = still ? draft.x0 : snap(world.x);
				draft.y1 = still ? draft.y0 : snap(world.y);
				state.draft.invalid = false;
			} else {
				applyDrag(world);
			}
			renderMap();
			return;
		}
		if (state.tool === 'select') {
			const hit = hitTest(world);
			$('hoverInfo').textContent = hit ? (hit.kind === 'planting' ? plantingLabel(findObject('planting', hit.id)) : surfaceLabel(findObject('surface', hit.id))) : '';
		} else if (event.pointerType !== 'touch') {
			hover = { x: snap(world.x), y: snap(world.y) };
			syncPreview();
		}
	}
	function onPointerUp(event) {
		const drag = state.dragging;
		if (!drag) return;
		state.dragging = null;
		try {
			$('mapSvg').releasePointerCapture(event.pointerId);
		} catch (error) {
		}
		if (drag.mode === 'draft') {
			finishDraft();
			return;
		}
		if (drag.mode === 'pan') {
			renderMap();
			return;
		}
		endObjectDrag(drag);
	}
	function endObjectDrag(drag) {
		const candidate = clone(state.project);
		const list = drag.kind === 'surface' ? candidate.surfaces : candidate.plantings;
		const object = list.find((item) => item.id === drag.id);
		if (!object || E.stableStringify(object.shape) === E.stableStringify(drag.shape)) {
			renderMap();
			return;
		}
		object.shape = clone(drag.shape);
		commitCandidate(candidate);
	}
	function cancelDrag() {
		if (!state.dragging) return;
		state.dragging = null;
		state.draft = null;
		renderMap();
	}
	function onWheel(event) {
		event.preventDefault();
		const point = stagePoint(event);
		zoomAt(event.deltaY < 0 ? 1.2 : 1 / 1.2, point.x, point.y);
		renderMap();
	}
	function onDoubleClick(event) {
		if (state.draft && state.draft.tool === 'polygon') finishDraft();
		else if (state.measure && state.measure.points.length >= 2) {
			state.measure.done = true;
			renderMap();
		}
	}
	function isTextEntry(target) {
		return Boolean(target) && (target.tagName === 'TEXTAREA' || (target.tagName === 'INPUT' && target.type !== 'checkbox' && target.type !== 'radio' && target.type !== 'file' && target.type !== 'range'));
	}
	function isTypingTarget(target) {
		return isTextEntry(target) || Boolean(target && target.tagName === 'SELECT');
	}
	const sitsIn = (node, selector) => node instanceof Element && Boolean(node.closest(selector));
	// Keyboard press reports click with detail 0, moving focus into draft coordinates.
	const fromButton = (event) => ({ seed: true, focusFields: event.detail === 0 });
	function onKeyDown(event) {
		const key = event.key;
		const mod = event.metaKey || event.ctrlKey;
		if (mod && (key === 'z' || key === 'Z' || key === 'y' || key === 'Y')) {
			// A field keeps its own undo, so plan history never runs inside one.
			if (isTextEntry(event.target)) return;
			const redo = key === 'y' || key === 'Y' || event.shiftKey;
			event.preventDefault();
			applyHistory(redo ? state.redo : state.undo, redo ? state.undo : state.redo);
			return;
		}
		if (key === 'Escape') {
			if (document.querySelector('dialog[open]')) return;
			if (state.draft && sitsIn(event.target, '#coordinateEditor')) {
				cancelDraft();
				return;
			}
			if (isTypingTarget(event.target)) {
				event.target.blur();
				return;
			}
			if (guide && state.draft === null && state.selection === null && !state.calibrating && state.measure === null) {
				closeGuide();
				return;
			}
			cancelAction();
			return;
		}
		if (isTypingTarget(event.target)) {
			if (key === 'Enter' && !event.shiftKey && event.target.closest('#coordinateEditor')) {
				event.preventDefault();
				applyCoordinates();
			}
			return;
		}
		if (!mod && !event.altKey && /^[tz]$/i.test(key)) {
			if (event.repeat || state.dragging || document.querySelector('dialog[open]')) return;
			if (key.toLowerCase() === 't') setLens(!state.lens);
			else applyHistory(state.undo, state.redo);
			return;
		}
		if (key === 'Delete' || key === 'Backspace') {
			event.preventDefault();
			deleteSelection();
			return;
		}
		if (key === 'Enter') {
			// A pointer-drawn shape finishes on Enter, ahead of a focused button.
			if (state.draft && state.draft.pointer) {
				event.preventDefault();
				finishDraft();
			} else if (state.measure && state.measure.points.length >= 2) {
				state.measure.done = true;
				renderMap();
			}
			return;
		}
		if (key === '+' || key === '=') {
			event.preventDefault();
			zoomAt(1.25, view.width / 2, view.height / 2);
			renderMap();
		} else if (key === '-' || key === '_') {
			event.preventDefault();
			zoomAt(1 / 1.25, view.width / 2, view.height / 2);
			renderMap();
		}
	}
	// Pavement reads from proposed plan. Planting over proposed surface depaves like existing.
	function sealedAt(x, y) {
		const cells = state.result ? state.result.proposed.cells : null;
		if (!cells) return false;
		const col = Math.min(cells.nx - 1, Math.max(0, Math.floor(x / E.CELL_MM)));
		const row = Math.min(cells.ny - 1, Math.max(0, Math.floor(y / E.CELL_MM)));
		const cover = cells.surfaceCover[row * cells.nx + col];
		return cover !== 255 && IMPERVIOUS_COVERS.includes(E.RASTER_COVER_KEYS[cover]);
	}
	function shapeTouchesSealed(shape) {
		const bounds = E.shapeBounds(shape);
		for (let y = Math.floor(bounds.minY / E.CELL_MM) * E.CELL_MM + 125; y <= bounds.maxY; y += E.CELL_MM) {
			for (let x = Math.floor(bounds.minX / E.CELL_MM) * E.CELL_MM + 125; x <= bounds.maxX; x += E.CELL_MM) {
				if (shapeContains(shape, x, y) && sealedAt(x, y)) return true;
			}
		}
		return false;
	}
	function defaultCrownRadiusMm(speciesId) {
		const species = speciesMap()[speciesId];
		return Math.floor((species.matureCrownDiameterM * 1000) / 2 + 0.5);
	}
	function newPlanting(shape) {
		const kind = currentPlantingKind();
		const phase = radioValue('plantPhase') || 'proposed';
		const planting = { id: nextPlantingId(), phase, kind, shape: clone(shape), speciesMix: [], groundAction: 'none', pitRadiusMm: null };
		if (kind === 'tree') {
			const speciesId = $('treeSpecies').value;
			planting.speciesMix = [{ speciesId, share: 1 }];
			if (planting.shape.r === 0) planting.shape.r = defaultCrownRadiusMm(speciesId);
			planting.pitRadiusMm = Math.round(LENGTH.parse(Number($('pitRadiusM').value)) || 1000);
		} else {
			planting.speciesMix = mixRowsFromEditor();
		}
		const allowed = groundActionsFor(phase, kind);
		const chosen = $('groundAction').value;
		planting.groundAction = allowed.includes(chosen) ? chosen : allowed[0];
		const needsDepaving = kind === 'tree' ? sealedAt(planting.shape.cx, planting.shape.cy) : shapeTouchesSealed(planting.shape);
		if (phase === 'proposed' && needsDepaving && allowed.includes('depave-plant')) planting.groundAction = 'depave-plant';
		return planting;
	}
	function groundActionsFor(phase, kind) {
		if (phase === 'baseline') return ['none'];
		return kind === 'tree' ? ['none', 'depave-plant'] : ['plant-pervious', 'depave-plant'];
	}
	function finishDraft() {
		const draft = state.draft;
		if (!draft) return false;
		const held = $('coordinateFields').contains(document.activeElement) ? document.activeElement.id : '';
		let shape = draftShape();
		state.draft = null;
		if (draft.tool === 'polygon') {
			const points = [];
			shape.points.forEach((point) => {
				const last = points[points.length - 1];
				if (!last || last.x !== point.x || last.y !== point.y) points.push({ x: point.x, y: point.y });
			});
			if (points.length >= 2 && points[0].x === points[points.length - 1].x && points[0].y === points[points.length - 1].y) points.pop();
			shape = { type: 'polygon', points };
			if (points.length < 3) {
				toast('A polygon needs at least three different points.', 'warning');
				renderMap();
				renderInspector();
				return false;
			}
		} else if (draft.tool === 'rect' && (shape.w === 0 || shape.h === 0)) {
			renderMap();
			renderInspector();
			return false;
		}
		const target = effectiveDrawTarget();
		const candidate = clone(state.project);
		let created = null;
		if (target === 'boundary') {
			candidate.site.boundary = shape;
		} else if (target === 'surface') {
			created = { id: nextSurfaceId(), phase: radioValue('surfacePhase') || 'baseline', surfaceType: $('surfaceType').value, shape };
			candidate.surfaces.push(created);
		} else {
			created = newPlanting(shape);
			candidate.plantings.push(created);
		}
		const prior = streak, before = state.result?.proposed;
		if (!commitCandidate(candidate)) {
			// Refused draft stays on map, editor open for correction and retry.
			draft.invalid = true;
			state.draft = draft;
			renderMap();
			renderInspector();
			return false;
		}
		if (target === 'planting') celebrate(created.id, prior, before);
		else blip(660, 90);
		if (created) {
			// Commit redraws without draft; focus returns to Enter field for keyboard editing.
			selectObject(target, created.id);
			if (held && $(held)) $(held).focus();
			if (burst) announce(plantingLabel(created) + '. ' + burst.label);
			toast('Added ' + (target === 'planting' ? plantingLabel(created) : surfaceLabel(created)) + '.', target);
		} else {
			fitView();
			toast('Site boundary set. Now draw surfaces and plantings.');
			renderMap();
			renderInspector();
		}
		return true;
	}
	function renderObjectSelect() {
		const select = $('objectSelect');
		clear(select);
		select.append(el('option', { value: '', text: 'None' }));
		const addGroup = (label, list, kind) => {
			const group = el('optgroup', { label });
			list.forEach((item) => group.append(el('option', { value: kind + ':' + item.id, text: kind === 'planting' ? plantingLabel(item) : surfaceLabel(item) })));
			select.append(group);
		};
		if (state.project.surfaces.length) addGroup('Surfaces', state.project.surfaces, 'surface');
		if (state.project.plantings.length) addGroup('Plantings', state.project.plantings, 'planting');
		select.value = state.selection ? state.selection.kind + ':' + state.selection.id : '';
	}
	function lengthField(id, label, mm) {
		const input = el('input', { id, type: 'number', step: isImperial() ? '1' : '0.5', value: String(LENGTH.show(mm)) });
		return el('div', { class: 'field' }, [el('label', { for: id, text: label + ' in ' + LENGTH.unit() }), input]);
	}
	function polygonText(shape) {
		return shape.points.map((point) => LENGTH.show(point.x) + ', ' + LENGTH.show(point.y)).join('\n');
	}
	function renderInspector() {
		const editor = $('coordinateEditor');
		const fields = $('coordinateFields');
		// Focus stays on the same field across redraws so Enter and Tab work.
		const held = fields.contains(document.activeElement) ? document.activeElement.id : '';
		clear(fields);
		const selected = state.selection ? findObject(state.selection.kind, state.selection.id) : null;
		const draftShapeNow = state.draft ? draftShape() : null;
		$('deleteObjectBtn').hidden = !selected;
		$('resetCrownBtn').hidden = !(selected && state.selection.kind === 'planting' && selected.kind === 'tree');
		$('cancelDrawBtn').hidden = !state.draft;
		if (!selected && !draftShapeNow) {
			editor.hidden = true;
			$('applyCoordinatesBtn').hidden = true;
			$('coordinateHint').textContent = state.startupNote || 'Choose an object to edit its exact position and size.';
			return;
		}
		editor.hidden = false;
		$('applyCoordinatesBtn').hidden = false;
		const shape = selected ? liveShape(state.selection.kind, selected) : draftShapeNow;
		if (shape.type === 'rect') {
			fields.append(lengthField('coordX', 'West edge', shape.x), lengthField('coordY', 'South edge', shape.y), lengthField('coordW', 'Width', shape.w), lengthField('coordH', 'Height', shape.h));
		} else if (shape.type === 'circle') {
			fields.append(lengthField('coordX', 'Center east', shape.cx), lengthField('coordY', 'Center north', shape.cy), lengthField('coordR', 'Radius', shape.r));
		} else {
			const area = el('textarea', { id: 'coordPoints', rows: 6, spellcheck: 'false' });
			area.value = polygonText(shape);
			fields.append(el('div', { class: 'field' }, [el('label', { for: 'coordPoints', text: 'Vertices in ' + LENGTH.unit() + ', one east and north pair per line' }), area]));
		}
		$('coordinateHint').textContent = (selected ? 'Editing the selected ' + (state.selection.kind === 'planting' ? 'planting' : 'surface') + '. ' : 'Press Enter or Apply to create this, Escape to cancel. ') + 'Distances run east and north from the south west corner.';
		if (held && $(held)) $(held).focus();
	}
	function readLength(id, label) {
		const raw = $(id).value.trim();
		const value = Number(raw);
		if (raw === '' || !Number.isFinite(value)) throw new Error('Enter a number for ' + label + '.');
		return LENGTH.parse(value);
	}
	function readShapeFields() {
		if ($('coordPoints')) {
			const points = [];
			$('coordPoints').value.split('\n').forEach((line) => {
				const parts = line.trim().split(/[\s,;]+/).filter(Boolean);
				if (parts.length === 0) return;
				if (parts.length !== 2 || !Number.isFinite(Number(parts[0])) || !Number.isFinite(Number(parts[1]))) throw new Error('Each vertex line needs two numbers, east then north.');
				points.push({ x: LENGTH.parse(Number(parts[0])), y: LENGTH.parse(Number(parts[1])) });
			});
			return { type: 'polygon', points };
		}
		if ($('coordR')) return { type: 'circle', cx: readLength('coordX', 'center east'), cy: readLength('coordY', 'center north'), r: readLength('coordR', 'radius') };
		return { type: 'rect', x: readLength('coordX', 'west edge'), y: readLength('coordY', 'south edge'), w: readLength('coordW', 'width'), h: readLength('coordH', 'height') };
	}
	function updateDraft(shape) {
		const { points, x = shape.cx, y = shape.cy, w = shape.r, h = 0 } = shape;
		Object.assign(state.draft, points ? { points } : { x0: x, y0: y, x1: x + w, y1: y + h }, { invalid: false });
	}
	// Typed coordinates move the draft and its preview. A half typed number waits for the rest.
	function typeCoordinates() {
		if (!state.draft) return;
		try {
			updateDraft(readShapeFields());
		} catch (error) {
			return;
		}
		renderMap();
	}
	function applyCoordinates() {
		let shape;
		try {
			shape = readShapeFields();
		} catch (error) {
			toast(error.message, 'warning');
			return;
		}
		if (state.draft) {
			updateDraft(shape);
			finishDraft();
			return;
		}
		if (!state.selection) return;
		const candidate = clone(state.project);
		const list = state.selection.kind === 'surface' ? candidate.surfaces : candidate.plantings;
		const object = list.find((item) => item.id === state.selection.id);
		if (!object) return;
		object.shape = shape;
		const first = $('coordinateFields').querySelector('input, textarea');
		commitCandidate(candidate, first ? { control: first } : {});
	}
	function resetCrown() {
		if (!state.selection || state.selection.kind !== 'planting') return;
		const planting = findObject('planting', state.selection.id);
		if (!planting || planting.kind !== 'tree') return;
		const candidate = clone(state.project);
		const target = candidate.plantings.find((item) => item.id === planting.id);
		target.shape = { type: 'circle', cx: target.shape.cx, cy: target.shape.cy, r: defaultCrownRadiusMm(target.speciesMix[0].speciesId) };
		if (commitCandidate(candidate)) toast('Crown reset to the species default for ' + speciesMap()[target.speciesMix[0].speciesId].commonName + '.');
	}
	function revokeReferenceUrl() {
		if (state.reference.url) URL.revokeObjectURL(state.reference.url);
		state.reference.url = null;
	}
	function resetCalibration() {
		state.calibrating = false;
		state.reference.pendingLine = null;
	}
	function cancelCalibration() {
		resetCalibration();
		if (state.reference.image) $('referenceStatus').textContent = 'Calibration cancelled. Choose Calibrate scale to start again.';
	}
	function syncReferenceControls() {
		const meta = state.project.referenceImage;
		const hasImage = Boolean(state.reference.image);
		$('referenceOpacity').value = String(meta.opacity);
		$('referenceRotation').value = String(meta.rotationDeg);
		$('referenceOffsetX').value = String(LENGTH.show(meta.offsetXM * 1000));
		$('referenceOffsetY').value = String(LENGTH.show(meta.offsetYM * 1000));
		['calibrateScaleBtn', 'clearReferenceBtn', 'scaleDistance', 'referenceRotation', 'referenceOffsetX', 'referenceOffsetY'].forEach((id) => { $(id).disabled = !hasImage; });
	}
	function loadReferenceImage(file) {
		if (!file) return;
		if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
			toast('Choose a PNG, JPEG, or WebP image.', 'warning');
			return;
		}
		if (file.size > 10485760) {
			toast('That image is larger than 10 MiB.', 'warning');
			return;
		}
		const url = URL.createObjectURL(file);
		const image = new Image();
		image.onload = () => {
			if (image.naturalWidth > 6000 || image.naturalHeight > 6000) {
				URL.revokeObjectURL(url);
				toast('That image is larger than 6000 pixels on a side.', 'warning');
				return;
			}
			revokeReferenceUrl();
			resetCalibration();
			state.reference.image = image;
			state.reference.url = url;
			state.reference.fit = null;
			const candidate = clone(state.project);
			const meta = candidate.referenceImage;
			meta.imageMimeType = file.type;
			meta.imageByteSize = file.size;
			meta.imageWidthPx = image.naturalWidth;
			meta.imageHeightPx = image.naturalHeight;
			meta.metersPerPixel = null;
			meta.scaleLine = null;
			const saved = commitCandidate(candidate);
			$('referenceImageInput').closest('details').open = true;
			syncReferenceControls();
			$('referenceStatus').textContent = saved
				? 'Image loaded at ' + image.naturalWidth + ' by ' + image.naturalHeight + ' pixels. Its scale is not calibrated yet.'
				: 'Image loaded, but file details could not be saved to the plan.';
			renderMap();
		};
		image.onerror = () => {
			URL.revokeObjectURL(url);
			toast('That file could not be read as an image.', 'warning');
		};
		image.src = url;
	}
	function clearReferenceImage() {
		revokeReferenceUrl();
		resetCalibration();
		state.reference.image = null;
		state.reference.fit = null;
		const candidate = clone(state.project);
		candidate.referenceImage = {
			opacity: candidate.referenceImage.opacity, scaleLine: null, offsetXM: 0, offsetYM: 0, rotationDeg: 0,
			metersPerPixel: null, imageMimeType: null, imageByteSize: null, imageWidthPx: null, imageHeightPx: null,
		};
		if (commitCandidate(candidate)) $('referenceStatus').textContent = 'No image loaded.';
		$('referenceImageInput').value = '';
		syncReferenceControls();
		renderMap();
	}
	function imagePixelForScreen(point, world) {
		const image = state.reference.image;
		const meta = state.project.referenceImage;
		if (!image) return null;
		if (meta.metersPerPixel === null) {
			const fit = state.reference.fit;
			if (!fit) return null;
			return { x: (point.x - fit.left) / fit.k, y: (point.y - fit.top) / fit.k };
		}
		const angle = (meta.rotationDeg * Math.PI) / 180;
		const dx = (world.x / 1000 - meta.offsetXM) / meta.metersPerPixel;
		const dy = (world.y / 1000 - meta.offsetYM) / meta.metersPerPixel;
		return {
			x: dx * Math.cos(angle) - dy * Math.sin(angle) + image.width / 2,
			y: -dx * Math.sin(angle) - dy * Math.cos(angle) + image.height / 2,
		};
	}
	function startCalibration() {
		const image = state.reference.image;
		if (!image) {
			toast('Load a reference image before calibrating.', 'warning');
			return;
		}
		if (state.reference.pendingLine && state.reference.pendingLine.points.length >= 2) {
			applyCalibration();
			return;
		}
		resetCalibration();
		state.calibrating = true;
		state.draft = null;
		state.measure = null;
		$('referenceImageInput').closest('details').open = true;
		$('referenceStatus').textContent = 'Click one end of a known length on the image, then the other end.';
		renderMap();
	}
	function calibrationClick(point, world) {
		const image = state.reference.image;
		if (!image) {
			cancelCalibration();
			return;
		}
		const pixel = imagePixelForScreen(point, world);
		if (!pixel || pixel.x < 0 || pixel.y < 0 || pixel.x > image.width || pixel.y > image.height) {
			toast('Click on the image itself.', 'warning');
			return;
		}
		const pending = state.reference.pendingLine || { points: [] };
		pending.points.push({ pixel, world: { x: world.x, y: world.y } });
		state.reference.pendingLine = pending;
		if (pending.points.length < 2) {
			$('referenceStatus').textContent = 'First point set. Click the other end of the known length.';
			renderMap();
			return;
		}
		state.calibrating = false;
		applyCalibration();
	}
	function applyCalibration() {
		const image = state.reference.image;
		const pending = state.reference.pendingLine;
		if (!image || !pending || pending.points.length < 2) return false;
		const knownM = Number($('scaleDistance').value);
		if (!(knownM > 0)) {
			$('referenceImageInput').closest('details').open = true;
			showValidationError(new Error('Enter the real length of the calibration line in the Line length field, then choose Calibrate scale again to apply.'), $('scaleDistance'));
			return false;
		}
		const first = pending.points[0];
		const second = pending.points[1];
		const pixelDistance = Math.hypot(first.pixel.x - second.pixel.x, first.pixel.y - second.pixel.y);
		if (pixelDistance < 2) {
			resetCalibration();
			toast('Calibration points too close together. Choose Calibrate scale to start again.', 'warning');
			return false;
		}
		const candidate = clone(state.project);
		const meta = candidate.referenceImage;
		const mpp = knownM / pixelDistance;
		const angle = (meta.rotationDeg * Math.PI) / 180;
		const u = first.pixel.x - image.width / 2;
		const v = first.pixel.y - image.height / 2;
		meta.metersPerPixel = mpp;
		meta.offsetXM = first.world.x / 1000 - mpp * (Math.cos(angle) * u - Math.sin(angle) * v);
		meta.offsetYM = first.world.y / 1000 - mpp * (-Math.sin(angle) * u - Math.cos(angle) * v);
		meta.scaleLine = { x1Px: first.pixel.x, y1Px: first.pixel.y, x2Px: second.pixel.x, y2Px: second.pixel.y, knownDistanceM: knownM };
		resetCalibration();
		if (commitCandidate(candidate)) {
			syncReferenceControls();
			$('referenceStatus').textContent = 'Calibrated. One image pixel stands for ' + fmtLength(mpp * 1000) + ' and the image stays where you placed it.';
			toast('Image scale calibrated.');
		}
		renderMap();
		return true;
	}
	function renderCalibration(svg) {
		const pending = state.reference.pendingLine;
		if (!pending || pending.points.length === 0) return;
		if (pending.points.length >= 2) {
			svg.append(svgEl('line', {
				x1: sx(pending.points[0].world.x), y1: sy(pending.points[0].world.y),
				x2: sx(pending.points[1].world.x), y2: sy(pending.points[1].world.y), class: 'draft', fill: 'none',
			}));
		}
		pending.points.forEach((point) => {
			svg.append(svgEl('rect', { x: sx(point.world.x) - 5, y: sy(point.world.y) - 5, width: 10, height: 10, class: 'handle' }));
		});
	}
	const FIELD_BINDINGS = [
		{ id: 'projectName', path: 'projectName', kind: 'text' },
		{ id: 'soilGroup', path: 'site.soilGroup', kind: 'select' },
		{ id: 'defaultGround', path: 'site.defaultGround', kind: 'select' },
		{ id: 'regionTag', path: 'site.regionTag', kind: 'select' },
		{ id: 'displayUnits', path: 'site.displayUnits', kind: 'select' },
		{ id: 'climateTmax', path: 'climate.tmaxC', kind: 'number', units: TEMPERATURE, group: 'climate' },
		{ id: 'climateTmin', path: 'climate.tminC', kind: 'number', units: TEMPERATURE, group: 'climate' },
		{ id: 'climateRhMax', path: 'climate.rhmaxPct', kind: 'number', group: 'climate' },
		{ id: 'climateRhMin', path: 'climate.rhminPct', kind: 'number', group: 'climate' },
		{ id: 'climateWind', path: 'climate.windMps', kind: 'number', units: SPEED, group: 'climate' },
		{ id: 'climateRadiation', path: 'climate.netRadiationMJm2day', kind: 'number', group: 'climate' },
		{ id: 'climateElevation', path: 'climate.elevationM', kind: 'number', units: ELEVATION, group: 'climate' },
		{ id: 'stormRainfall', path: 'storm.rainfallMm', kind: 'number', units: DEPTH, group: 'storm' },
		{ id: 'stormIntensity', path: 'storm.intensityMmPerHour', kind: 'number', units: INTENSITY, group: 'storm' },
		{ id: 'stormDuration', path: 'storm.durationHours', kind: 'number', group: 'storm' },
		{ id: 'analysisYear', path: 'settings.analysisYear', kind: 'select', numeric: true },
		{ id: 'irrigationEfficiency', path: 'settings.irrigationEfficiency', kind: 'number' },
		{ id: 'effectiveRainFraction', path: 'settings.effectiveRainFraction', kind: 'number' },
		{ id: 'seasonalRainfall', path: 'settings.seasonalRainfallMm', kind: 'number', units: DEPTH },
		{ id: 'growingSeasonDays', path: 'settings.growingSeasonDays', kind: 'number' },
		{ id: 'laborRate', path: 'settings.laborRatePerHour', kind: 'number' },
		{ id: 'waterCost', path: 'settings.waterCostPerM3', kind: 'number' },
		{ id: 'includeExisting', path: 'settings.includeExistingInBudget', kind: 'checkbox' },
	];
	// Each group offers engine-accepted keys (table rows, not raster).
	const OVERRIDE_GROUPS = [
		{ key: 'rationalCByCoverKey', label: 'Runoff coefficient by cover', keys: () => Object.keys(E.RATIONAL_C_TABLE) },
		{ key: 'materialAbsorptanceBySurfaceType', label: 'Solar absorptance by surface', keys: () => Object.keys(E.MATERIALS) },
		{ key: 'groundEtCoefficientByCoverKey', label: 'Ground water use coefficient by cover', keys: () => Object.keys(E.GROUND_ET_COEFFICIENTS) },
		{ key: 'seasonalFactorByHabit', label: 'Seasonal crop factor by habit', keys: () => E.HABITS },
		{ key: 'leafOffShadeMultiplierByHabit', label: 'Leaf-off shade multiplier by habit', keys: () => E.HABITS },
		{ key: 'leafOffLeafFractionByHabit', label: 'Leaf-off leaf fraction by habit', keys: () => E.HABITS },
	];
	const OVERRIDE_LABELS = {
		'asphalt-street': 'Asphalt streets', 'brick-pavers': 'Brick pavers', 'drives-walks': 'Concrete drives/walks',
		roof: 'All roof types', 'planted-open-space': 'Planted open space, brush, meadow', unimproved: 'Unimproved compacted ground',
		'heavy-soil-lawn': 'Lawn on heavy soil, all turf conditions', impervious: 'Pavement/roof',
		'open-space-good': 'Open space, good condition', deciduous: 'Deciduous', evergreen: 'Evergreen', herbaceous: 'Herbaceous',
	};
	const MULTIPLIER_LABELS = ['Planting year', 'Second year', 'Later years'];
	function showNumber(value) {
		return String(Number(value.toPrecision(10)));
	}
	function syncField(binding) {
		const control = $(binding.id);
		const value = getPath(state.project, binding.path);
		if (binding.kind === 'checkbox') control.checked = value === true;
		else if (binding.kind === 'number') control.value = showNumber(binding.units ? binding.units.show(value) : value);
		else control.value = String(value);
	}
	function editField(binding, control) {
		const candidate = clone(state.project);
		let value = control.value;
		if (binding.kind === 'checkbox') value = control.checked;
		else if (binding.kind === 'number') {
			value = Number(control.value);
			if (control.value.trim() === '' || !Number.isFinite(value)) {
				toast('Enter a number.', 'warning');
				control.setAttribute('aria-invalid', 'true');
				return;
			}
			if (binding.units) value = binding.units.parse(value);
		} else if (binding.numeric) value = Number(value);
		setPath(candidate, binding.path, value);
		if (binding.group && candidate[binding.group].preset !== 'custom') candidate[binding.group].preset = 'custom';
		commitCandidate(candidate, { control });
	}
	function bindFields() {
		FIELD_BINDINGS.forEach((binding) => {
			const control = $(binding.id);
			control.addEventListener('change', () => editField(binding, control));
			if (binding.kind === 'text') control.addEventListener('input', () => control.removeAttribute('aria-invalid'));
		});
		$('climatePreset').addEventListener('change', (event) => {
			const candidate = clone(state.project);
			const id = event.target.value;
			if (id === 'custom') candidate.climate.preset = 'custom';
			else Object.assign(candidate.climate, E.CLIMATE_PRESETS[id], { preset: id });
			commitCandidate(candidate, { control: event.target });
		});
		$('stormPreset').addEventListener('change', (event) => {
			const candidate = clone(state.project);
			const id = event.target.value;
			if (id === 'custom') candidate.storm.preset = 'custom';
			else Object.assign(candidate.storm, E.STORM_PRESETS[id], { preset: id });
			commitCandidate(candidate, { control: event.target });
		});
		['seasonLeafOn', 'seasonLeafOff'].forEach((id) => {
			$(id).addEventListener('change', (event) => {
				if (!event.target.checked) return;
				const candidate = clone(state.project);
				candidate.climate.season = event.target.value;
				commitCandidate(candidate);
			});
		});
		$('createBoundaryBtn').addEventListener('click', applySiteSize);
		$('boundaryPolygonBtn').addEventListener('click', (event) => {
			state.drawTarget = 'boundary';
			setTool('polygon', fromButton(event));
			toast('Click the corners of the site in order, then press Enter.');
		});
	}
	function applySiteSize() {
		let width;
		let height;
		try {
			width = LENGTH.parse(Number($('siteWidth').value));
			height = LENGTH.parse(Number($('siteHeight').value));
			if (!(width > 0) || !(height > 0)) throw new Error('Site width and height must be positive numbers.');
		} catch (error) {
			toast(error.message, 'warning');
			return;
		}
		const candidate = clone(state.project);
		candidate.site.boundary = { type: 'rect', x: 0, y: 0, w: width, h: height };
		const firstBoundary = state.project.site.boundary === null;
		if (commitCandidate(candidate, { control: $('siteWidth') })) {
			fitView();
			if (firstBoundary) toast('Site created. Draw existing surfaces and trees, then your proposed plan.');
		}
	}
	function buildMultiplierEditor(containerId, path) {
		const container = $(containerId);
		clear(container);
		MULTIPLIER_LABELS.forEach((label, index) => {
			const input = el('input', { id: containerId + index, type: 'number', min: '0', step: '0.05' });
			input.addEventListener('change', () => {
				const value = Number(input.value);
				if (input.value.trim() === '' || !Number.isFinite(value)) {
					toast('Enter a number.', 'warning');
					input.setAttribute('aria-invalid', 'true');
					return;
				}
				const candidate = clone(state.project);
				getPath(candidate, path)[index] = value;
				commitCandidate(candidate, { control: input });
			});
			container.append(el('div', { class: 'field' }, [el('label', { for: input.id, text: label }), input]));
		});
	}
	function syncMultiplierEditor(containerId, path) {
		getPath(state.project, path).forEach((value, index) => { $(containerId + index).value = showNumber(value); });
	}
	function overrideLabel(key) {
		return OVERRIDE_LABELS[key] || SURFACE_LABELS[key] || key;
	}
	function buildOverrideEditor() {
		const container = $('overrideEditor');
		clear(container);
		const groupSelect = el('select', { id: 'overrideGroup' });
		OVERRIDE_GROUPS.forEach((group, index) => groupSelect.append(el('option', { value: String(index), text: group.label })));
		const keySelect = el('select', { id: 'overrideKey' });
		const valueInput = el('input', { id: 'overrideValue', type: 'number', min: '0', max: '1', step: '0.01', 'aria-label': 'Override value from 0 to 1' });
		const fillKeys = () => {
			const group = OVERRIDE_GROUPS[Number(groupSelect.value)];
			const previous = keySelect.value;
			clear(keySelect);
			group.keys().forEach((key) => {
				const current = state.project.settings.modelOverrides[group.key][key];
				keySelect.append(el('option', { value: key, text: overrideLabel(key) + (current === undefined ? '' : ', now ' + showNumber(current)) }));
			});
			if (group.keys().includes(previous)) keySelect.value = previous;
		};
		groupSelect.addEventListener('change', fillKeys);
		container.append(el('div', { class: 'field' }, [el('label', { for: 'overrideGroup', text: 'Coefficient' }), groupSelect]));
		container.append(el('div', { class: 'field-row' }, [
			el('div', { class: 'field' }, [el('label', { for: 'overrideKey', text: 'Applies to' }), keySelect]),
			el('div', { class: 'field' }, [el('label', { for: 'overrideValue', text: 'Value' }), valueInput]),
		]));
		const setButton = el('button', { id: 'overrideSetBtn', class: 'btn', type: 'button', text: 'Set override' });
		setButton.addEventListener('click', () => {
			const value = Number(valueInput.value);
			if (valueInput.value.trim() === '' || !Number.isFinite(value)) {
				toast('Enter a number from 0 to 1.', 'warning');
				return;
			}
			const group = OVERRIDE_GROUPS[Number(groupSelect.value)];
			const candidate = clone(state.project);
			candidate.settings.modelOverrides[group.key][keySelect.value] = value;
			if (commitCandidate(candidate, { control: valueInput })) {
				fillKeys();
				renderOverrideList();
			}
		});
		const list = el('div', { class: 'chip-list', id: 'overrideList' });
		container.append(el('div', { class: 'button-row' }, [setButton]), list);
		refreshOverrides = () => {
			fillKeys();
			renderOverrideList();
		};
		refreshOverrides();
	}
	function renderOverrideList() {
		const list = $('overrideList');
		clear(list);
		let count = 0;
		OVERRIDE_GROUPS.forEach((group) => {
			const map = state.project.settings.modelOverrides[group.key];
			Object.keys(map).sort().forEach((key) => {
				count += 1;
				const chip = el('span', { class: 'chip', text: overrideLabel(key) + ' ' + showNumber(map[key]) + ' ' });
				const remove = el('button', { class: 'btn btn-quiet', type: 'button', text: 'Remove', 'aria-label': 'Remove override for ' + overrideLabel(key) });
				remove.addEventListener('click', () => {
					const candidate = clone(state.project);
					delete candidate.settings.modelOverrides[group.key][key];
					commitCandidate(candidate);
				});
				chip.append(remove);
				list.append(chip);
			});
		});
		if (count === 0) list.append(el('p', { class: 'hint', text: 'No overrides are set. Every coefficient uses its published or default value.' }));
	}
	function syncUnitNotes() {
		const units = {
			length: LENGTH.unit(), temp: isImperial() ? '°F' : '°C', depth: DEPTH.unit(),
			intensity: INTENSITY.unit(), speed: SPEED.unit(),
		};
		document.querySelectorAll('[data-unit]').forEach((note) => {
			const key = note.getAttribute('data-unit');
			note.textContent = units[key] || note.textContent;
		});
	}
	const GROUND_ACTION_LABELS = {
		none: 'None, straight into the ground as it is',
		'plant-pervious': 'Plant into existing pervious ground',
		'depave-plant': 'Cut pavement and plant into the opening',
	};
	const SPECIES_NUMBERS = [
		{ key: 'matureCrownDiameterM', label: 'Mature crown diameter', kind: 'length' },
		{ key: 'crownHeightM', label: 'Crown height', kind: 'length' },
		{ key: 'defaultLAI', label: 'Leaf area index', kind: 'plain' },
		{ key: 'shadeInterception', label: 'Shade interception', kind: 'plain' },
		{ key: 'kcMid', label: 'Mid season crop coefficient', kind: 'plain' },
		{ key: 'pollinatorValue', label: 'Pollinator value', kind: 'plain' },
		{ key: 'installationCostPerUnit', label: 'Installation cost per plant', kind: 'plain' },
		{ key: 'maturityYears', label: 'Years to maturity, blank uses the layer default', kind: 'plain', nullable: true },
		{ key: 'maintenanceHoursPerUnitYear', label: 'Maintenance hours per plant per year, blank uses the layer default', kind: 'plain', nullable: true },
		{ key: 'firstYearLossFraction', label: 'First year loss fraction, blank uses the layer default', kind: 'plain', nullable: true },
		{ key: 'annualLossFraction', label: 'Loss fraction in later years, blank uses the layer default', kind: 'plain', nullable: true },
	];
	let editingSpeciesId = null;
	function allSpeciesIds() {
		return E.SPECIES.map((species) => species.id).concat(state.project.customSpecies.map((species) => species.id));
	}
	function speciesById(id) {
		return speciesMap()[id];
	}
	function speciesOptionLabel(species) {
		return species.commonName + ' (' + species.scientificName + ')';
	}
	function fillSpeciesSelect(select, ids, preferred) {
		clear(select);
		ids.forEach((id) => select.append(el('option', { value: id, text: speciesOptionLabel(speciesById(id)) })));
		if (ids.length) select.value = ids.includes(preferred) ? preferred : ids[0];
	}
	function speciesIdsForLayer(layer) {
		return allSpeciesIds().filter((id) => speciesById(id).layer === layer);
	}
	function syncPlantingControls() {
		fillSpeciesSelect($('treeSpecies'), speciesIdsForLayer('canopy-tree').concat(speciesIdsForLayer('small-tree')), $('treeSpecies').value);
		fillSpeciesSelect($('librarySpecies'), allSpeciesIds(), $('librarySpecies').value);
		const surfaceType = $('surfaceType');
		const previousType = surfaceType.value;
		clear(surfaceType);
		E.SURFACE_TYPES.forEach((key) => surfaceType.append(el('option', { value: key, text: SURFACE_LABELS[key] })));
		surfaceType.value = E.SURFACE_TYPES.includes(previousType) ? previousType : 'asphalt';
		const defaultGround = $('defaultGround');
		const previousGround = defaultGround.value;
		clear(defaultGround);
		E.SURFACE_TYPES.forEach((key) => defaultGround.append(el('option', { value: key, text: SURFACE_LABELS[key] })));
		defaultGround.value = E.SURFACE_TYPES.includes(previousGround) ? previousGround : state.project.site.defaultGround;
		renderMixEditor();
		renderSpeciesFacts();
		renderCustomSpeciesList();
		syncGroundActionOptions();
		updateDrawTargetNote();
	}
	function syncGroundActionOptions() {
		const select = $('groundAction');
		const previous = select.value;
		const allowed = groundActionsFor(radioValue('plantPhase') || 'proposed', currentPlantingKind());
		clear(select);
		allowed.forEach((action) => select.append(el('option', { value: action, text: GROUND_ACTION_LABELS[action] })));
		select.value = allowed.includes(previous) ? previous : allowed[0];
	}
	function defaultMix(kind) {
		const layer = kind === 'shrub-mass' ? 'shrub' : 'forb-grass-bed';
		const ids = speciesIdsForLayer(layer);
		const rows = ids.slice(0, 2).map((speciesId) => ({ speciesId, share: ids.length >= 2 ? 50 : 100 }));
		return rows.length ? rows : [];
	}
	function renderMixEditor() {
		const kind = currentPlantingKind();
		const showMix = kind !== 'tree';
		$('mixEditor').hidden = !showMix;
		$('treeSpeciesField').hidden = showMix;
		$('bedShapeField').hidden = kind === 'tree';
		$('pitRadiusField').hidden = kind !== 'tree';
		if (!showMix) return;
		const eligible = speciesIdsForLayer(kind === 'shrub-mass' ? 'shrub' : 'forb-grass-bed');
		if (!state.mix.length) state.mix = defaultMix(kind);
		const rows = $('mixRows');
		clear(rows);
		state.mix.forEach((row, index) => {
			if (!eligible.includes(row.speciesId)) row.speciesId = eligible[0];
			const select = el('select', { id: 'mixSpecies' + index, 'aria-label': 'Species for row ' + (index + 1) });
			fillSpeciesSelect(select, eligible, row.speciesId);
			select.addEventListener('change', () => { row.speciesId = select.value; });
			const share = el('input', { id: 'mixShare' + index, type: 'number', min: '0', max: '100', step: '5', value: String(row.share) });
			share.addEventListener('input', () => {
				row.share = Number(share.value);
				updateMixSum();
			});
			const remove = el('button', { class: 'btn btn-quiet', type: 'button', text: 'Remove', 'aria-label': 'Remove species row ' + (index + 1) });
			remove.addEventListener('click', () => {
				state.mix.splice(index, 1);
				renderMixEditor();
			});
			rows.append(el('div', { class: 'field-row' }, [
				el('div', { class: 'field' }, [el('label', { for: select.id, text: 'Species ' + (index + 1) }), select]),
				el('div', { class: 'field' }, [el('label', { for: share.id, text: 'Share ' + (index + 1) }), share, el('span', { class: 'unit-note', text: 'percent' })]),
				el('div', { class: 'field' }, [remove]),
			]));
		});
		updateMixSum();
	}
	function updateMixSum() {
		const total = state.mix.reduce((sum, row) => sum + (Number.isFinite(row.share) ? row.share : 0), 0);
		$('mixSum').textContent = 'Shares add up to ' + num(total, 0.01) + ' percent.' + (total === 100 ? '' : ' Adjust them to 100 before planting.');
	}
	function mixRowsFromEditor() {
		return state.mix.filter((row) => row.share > 0).map((row) => ({ speciesId: row.speciesId, share: row.share / 100 }));
	}
	function monthList(months) {
		return months.map((month) => MONTHS[month - 1]).join(', ');
	}
	function renderSpeciesFacts() {
		const species = speciesById($('librarySpecies').value);
		const facts = $('speciesFacts');
		clear(facts);
		if (!species) return;
		const rows = [
			['Layer', LAYER_LABELS[species.layer]],
			['Habit', species.habit],
			['Native here', E.isNativeForRegion(species, state.project.site.regionTag) ? 'yes' : 'no'],
			['Mature crown', fmtLength(species.matureCrownDiameterM * 1000) + ' wide and ' + fmtLength(species.crownHeightM * 1000) + ' tall'],
			['Bloom', monthList(species.bloomMonths)],
			['Water need', E.hydrozoneForKc(species.kcMid) + ', crop coefficient ' + num(species.kcMid, 0.01)],
			['Pollinator value', num(species.pollinatorValue, 0.01) + ' of 1'],
			['Leaf area index', num(species.defaultLAI, 0.01)],
		];
		rows.forEach((row) => facts.append(el('dt', { text: row[0] }), el('dd', { text: row[1] })));
		const custom = state.project.customSpecies.some((item) => item.id === species.id);
		$('editSpeciesBtn').hidden = !custom;
	}
	function renderCustomSpeciesList() {
		const list = $('customSpeciesList');
		clear(list);
		if (!state.project.customSpecies.length) {
			list.append(el('p', { class: 'hint', text: 'No custom species yet. Choose Copy as custom to start from a built in species.' }));
			return;
		}
		state.project.customSpecies.forEach((species) => {
			const chip = el('span', { class: 'chip', text: species.commonName + ' ' });
			const edit = el('button', { class: 'btn btn-quiet', type: 'button', text: 'Edit', 'aria-label': 'Edit ' + species.commonName });
			edit.addEventListener('click', () => openSpeciesDialog(species.id));
			chip.append(edit);
			list.append(chip);
		});
	}
	function buildSpeciesPickers() {
		const months = $('csBloomMonths');
		MONTHS.forEach((name, index) => {
			const input = el('input', { type: 'checkbox', id: 'csMonth' + (index + 1), value: String(index + 1) });
			months.append(el('label', { class: 'choice' }, [input, name]));
		});
		const tags = $('csNativeTags');
		const tagLabels = {
			'na-east': 'Eastern North America', 'na-central': 'Central North America', 'na-southeast': 'Southeastern North America',
			'na-south-central': 'South central North America', 'custom-native': 'Marked native by hand', 'na-widespread': 'Widespread across North America',
			'custom-nonnative': 'Marked not native by hand',
		};
		E.SPECIES_NATIVE_TAGS.forEach((tag) => {
			const input = el('input', { type: 'checkbox', id: 'csTag-' + tag, value: tag });
			tags.append(el('label', { class: 'choice' }, [input, tagLabels[tag] || tag]));
		});
		const numbers = $('csNumbers');
		SPECIES_NUMBERS.forEach((field) => {
			const input = el('input', { id: 'csNum-' + field.key, type: 'number', step: 'any' });
			const unit = el('span', { class: 'unit-note', 'data-unit': field.kind === 'length' ? 'length' : null, text: field.kind === 'length' ? LENGTH.unit() : '' });
			numbers.append(el('div', { class: 'field' }, [el('label', { for: input.id, text: field.label }), input, unit]));
		});
	}
	function openSpeciesDialog(existingId) {
		const species = existingId ? speciesById(existingId) : null;
		const isCustom = Boolean(species) && state.project.customSpecies.some((item) => item.id === species.id);
		editingSpeciesId = isCustom ? species.id : null;
		$('csId').value = species ? (isCustom ? species.id : species.id + '-custom') : '';
		$('csId').readOnly = isCustom;
		$('csCommon').value = species ? species.commonName + (isCustom ? '' : ' copy') : '';
		$('csScientific').value = species ? species.scientificName : '';
		$('csLayer').value = species ? species.layer : 'canopy-tree';
		$('csHabit').value = species ? species.habit : 'deciduous';
		MONTHS.forEach((name, index) => {
			$('csMonth' + (index + 1)).checked = species ? species.bloomMonths.includes(index + 1) : false;
		});
		E.SPECIES_NATIVE_TAGS.forEach((tag) => {
			$('csTag-' + tag).checked = species ? species.nativeTags.includes(tag) : false;
		});
		SPECIES_NUMBERS.forEach((field) => {
			const value = species ? species[field.key] : null;
			$('csNum-' + field.key).value = value === null || value === undefined ? '' : String(field.kind === 'length' ? LENGTH.show(value * 1000) : value);
		});
		$('csError').hidden = true;
		$('deleteSpeciesBtn').hidden = !isCustom;
		$('speciesDialog').showModal();
		$('csCommon').focus();
	}
	function speciesFormError(message, control) {
		const box = $('csError');
		box.textContent = message;
		box.hidden = false;
		if (control) {
			control.setAttribute('aria-invalid', 'true');
			control.focus();
		}
		return null;
	}
	function readSpeciesForm() {
		document.querySelectorAll('#speciesDialog [aria-invalid]').forEach((node) => node.removeAttribute('aria-invalid'));
		const id = $('csId').value.trim();
		if (!/^[a-z0-9-]+$/.test(id)) return speciesFormError('The species id may only use lower case letters, digits, and hyphens.', $('csId'));
		if (editingSpeciesId === null && allSpeciesIds().includes(id)) return speciesFormError('That species id is already in use. Choose another.', $('csId'));
		const commonName = $('csCommon').value.trim();
		if (!commonName) return speciesFormError('Enter a common name.', $('csCommon'));
		const scientificName = $('csScientific').value.trim();
		if (!scientificName) return speciesFormError('Enter a scientific name.', $('csScientific'));
		const record = {
			id, commonName, scientificName,
			layer: $('csLayer').value,
			habit: $('csHabit').value,
			matureCrownDiameterM: 0, crownHeightM: 0, defaultLAI: 0, shadeInterception: 0, kcMid: 0,
			bloomMonths: [], pollinatorValue: 0, nativeTags: [], installationCostPerUnit: 0,
			maturityYears: null, maintenanceHoursPerUnitYear: null, firstYearLossFraction: null, annualLossFraction: null,
		};
		for (let i = 0; i < SPECIES_NUMBERS.length; i += 1) {
			const field = SPECIES_NUMBERS[i];
			const control = $('csNum-' + field.key);
			const raw = control.value.trim();
			if (raw === '') {
				if (field.nullable) continue;
				return speciesFormError('Enter a number for ' + field.label + '.', control);
			}
			const value = Number(raw);
			if (!Number.isFinite(value)) return speciesFormError('Enter a number for ' + field.label + '.', control);
			record[field.key] = field.kind === 'length' ? LENGTH.parse(value) / 1000 : value;
		}
		MONTHS.forEach((name, index) => {
			if ($('csMonth' + (index + 1)).checked) record.bloomMonths.push(index + 1);
		});
		E.SPECIES_NATIVE_TAGS.forEach((tag) => {
			if ($('csTag-' + tag).checked) record.nativeTags.push(tag);
		});
		return record;
	}
	function saveSpeciesDialog() {
		const record = readSpeciesForm();
		if (!record) return;
		const candidate = clone(state.project);
		const index = candidate.customSpecies.findIndex((item) => item.id === editingSpeciesId);
		if (index >= 0) candidate.customSpecies[index] = record;
		else candidate.customSpecies.push(record);
		try {
			E.validateProject(candidate);
		} catch (error) {
			speciesFormError(error.message);
			return;
		}
		if (commitCandidate(candidate)) {
			$('speciesDialog').close();
			$('librarySpecies').value = record.id;
			renderSpeciesFacts();
			toast('Saved ' + record.commonName + ' to the species library.');
		}
	}
	function speciesUseCount(id) {
		return state.project.plantings.filter((planting) => planting.speciesMix.some((row) => row.speciesId === id)).length;
	}
	function requestDeleteSpecies() {
		const species = speciesById(editingSpeciesId);
		if (!species) return;
		const used = speciesUseCount(species.id);
		if (used > 0) {
			speciesFormError(species.commonName + ' is used by ' + used + ' planting' + (used === 1 ? '' : 's') + '. Change those plantings before deleting it.');
			return;
		}
		$('speciesDialog').close();
		confirmAction('Delete ' + species.commonName + ' from the species library?', () => {
			const candidate = clone(state.project);
			candidate.customSpecies = candidate.customSpecies.filter((item) => item.id !== species.id);
			if (commitCandidate(candidate)) toast('Deleted ' + species.commonName + ' from the species library.');
		}, () => openSpeciesDialog(species.id));
	}
	let confirmHandler = null;
	let confirmCancel = null;
	function confirmAction(message, onOk, onCancel) {
		$('confirmMessage').textContent = message;
		confirmHandler = onOk || null;
		confirmCancel = onCancel || null;
		$('confirmDialog').showModal();
		$('confirmOkBtn').focus();
	}
	function settleConfirm(accepted) {
		const handler = accepted ? confirmHandler : confirmCancel;
		confirmHandler = null;
		confirmCancel = null;
		$('confirmDialog').close();
		if (handler) handler();
	}
	function openProjectFile(file) {
		if (!file) return;
		const reader = new FileReader();
		reader.onload = () => {
			let project;
			try {
				project = E.validateProject(E.parseProject(String(reader.result)));
			} catch (error) {
				toast('That file is not a valid Leaf City project. ' + error.message, 'warning');
				return;
			}
			const first = state.project.site.boundary === null;
			pushHistory();
			state.project = project;
			state.selection = null;
			state.draft = null;
			state.measure = null;
			state.reference.fit = null;
			afterProjectChange({});
			fitView();
			toast(first ? 'Project opened.' : 'Project opened. Your earlier plan can be restored with Undo.');
		};
		reader.onerror = () => toast('That file could not be read.', 'warning');
		reader.readAsText(file);
	}
	function startNewProject() {
		confirmAction('Start a new project? Your current plan stays available with Undo.', () => {
			pushHistory();
			state.project = E.createInitialState();
			state.selection = null;
			state.draft = null;
			state.measure = null;
			try {
				localStorage.removeItem(STORAGE_PROJECT);
			} catch (error) {
			}
			afterProjectChange({});
			fitView();
			activateGroup('Site');
			toast('New project started.');
		});
	}
	const RAIL_GROUPS = ['Site', 'Surfaces', 'Plants', 'Climate', 'Settings'];
	// Choosing a group opens sheet on phone. Layout pass only redraws.
	function activateGroup(name, keepSheet) {
		if (state.narrow && !keepSheet) setRailCollapsed(false);
		state.activeGroup = name;
		RAIL_GROUPS.forEach((group) => {
			const active = group === name;
			const tab = $('tab' + group);
			tab.setAttribute('aria-selected', String(active));
			tab.tabIndex = active ? 0 : -1;
			$('group' + group).hidden = state.narrow && !active;
		});
	}
	function setRailCollapsed(collapsed) {
		$('leftRail').setAttribute('data-collapsed', String(collapsed));
		$('sheetToggleBtn').setAttribute('aria-expanded', String(!collapsed));
		$('sheetToggleBtn').textContent = collapsed ? 'Open tools' : 'Collapse tools';
	}
	function setHeaderOpen(open) {
		$('headerActions').setAttribute('data-open', String(open));
		$('headerMenuBtn').setAttribute('aria-expanded', String(open));
	}
	function applyLayout() {
		const wasNarrow = state.narrow;
		state.narrow = window.matchMedia('(max-width: 759px)').matches;
		if (!state.narrow) {
			setRailCollapsed(false);
			setHeaderOpen(false);
		} else if (!wasNarrow) {
			// On phone the sheet starts closed so the map stays visible.
			setRailCollapsed(true);
		}
		activateGroup(state.activeGroup, true);
		resizeMap();
		renderMap();
	}
	function prepareDrawing(target, options) {
		if (!state.project.site.boundary) {
			toast('Draw or create the site boundary first.', 'warning');
			activateGroup('Site');
			setTool('select');
			return false;
		}
		state.drawTarget = target;
		if (target === 'planting') setTool(currentPlantingKind() === 'tree' ? 'circle' : $('bedShape').value, options);
		else setTool(state.tool === 'circle' || state.tool === 'polygon' ? state.tool : 'rect', options);
		return true;
	}
	function syncPlantingKind() {
		renderMixEditor();
		syncGroundActionOptions();
		updateDrawTargetNote();
		if (currentPlantingKind() === 'tree' && (state.tool === 'rect' || state.tool === 'polygon') && state.drawTarget === 'planting') {
			setTool('circle');
			toast('Tree crown is a circle, so circle tool is selected.');
		}
	}
	function editReferenceTransform(id, control) {
		const raw = control.value.trim();
		const value = Number(raw);
		if (raw === '' || !Number.isFinite(value)) {
			toast('Enter a number.', 'warning');
			control.setAttribute('aria-invalid', 'true');
			return;
		}
		const candidate = clone(state.project);
		const meta = candidate.referenceImage;
		if (id === 'referenceRotation') meta.rotationDeg = value;
		else if (id === 'referenceOffsetX') meta.offsetXM = LENGTH.parse(value) / 1000;
		else meta.offsetYM = LENGTH.parse(value) / 1000;
		commitCandidate(candidate, { control });
	}
	function wireEvents() {
		document.querySelectorAll('#mapToolbar [data-tool]').forEach((button) => {
			button.addEventListener('click', (event) => setTool(button.getAttribute('data-tool'), fromButton(event)));
		});
		$('snapToggle').addEventListener('click', () => {
			const on = $('snapToggle').getAttribute('aria-pressed') !== 'true';
			$('snapToggle').setAttribute('aria-pressed', String(on));
			toast(on ? 'Snapping to the 0.25 m analysis grid is on.' : 'Snapping is off. Shapes are still rounded to whole millimeters.');
		});
		document.querySelectorAll('#layerToggles [data-layer]').forEach((input) => {
			input.addEventListener('change', () => {
				const layer = input.getAttribute('data-layer');
				state.layers[layer] = input.checked;
				if (state.lens && /heat|storm/.test(layer)) setLens(false);
				renderMap();
			});
		});
		$('zoomInBtn').addEventListener('click', () => {
			zoomAt(1.3, view.width / 2, view.height / 2);
			renderMap();
		});
		$('zoomOutBtn').addEventListener('click', () => {
			zoomAt(1 / 1.3, view.width / 2, view.height / 2);
			renderMap();
		});
		$('resetViewBtn').addEventListener('click', () => {
			fitView();
			renderMap();
		});
		$('objectSelect').addEventListener('change', (event) => {
			const value = event.target.value;
			if (!value) {
				selectObject(null, null);
				return;
			}
			const parts = value.split(':');
			selectObject(parts[0], parts[1]);
		});
		$('applyCoordinatesBtn').addEventListener('click', applyCoordinates);
		$('coordinateFields').addEventListener('input', typeCoordinates);
		$('cancelDrawBtn').addEventListener('click', cancelDraft);
		$('deleteObjectBtn').addEventListener('click', deleteSelection);
		$('resetCrownBtn').addEventListener('click', resetCrown);
		$('resetOverridesBtn').addEventListener('click', () => {
			const candidate = clone(state.project);
			if (!OVERRIDE_GROUPS.some((group) => Object.keys(candidate.settings.modelOverrides[group.key]).length)) return;
			OVERRIDE_GROUPS.forEach((group) => { candidate.settings.modelOverrides[group.key] = {}; });
			if (commitCandidate(candidate)) toast('Overrides reset. Every coefficient uses its published or default value.');
		});
		METRIC_KEYS.forEach((key) => {
			$(cardId(key, '')).addEventListener('click', () => toggleMetric(key));
		});
		const svg = $('mapSvg');
		svg.addEventListener('pointerdown', onPointerDown);
		svg.addEventListener('pointermove', onPointerMove);
		svg.addEventListener('pointerup', onPointerUp);
		svg.addEventListener('pointercancel', onPointerUp);
		svg.addEventListener('pointerleave', clearHover);
		svg.addEventListener('dblclick', onDoubleClick);
		$('mapStage').addEventListener('wheel', onWheel, { passive: false });
		document.addEventListener('keydown', onKeyDown);
		window.addEventListener('blur', cancelDrag);
		document.addEventListener('visibilitychange', () => document.hidden && cancelDrag());
		document.querySelectorAll('input[name="plantKind"]').forEach((input) => input.addEventListener('change', syncPlantingKind));
		document.querySelectorAll('input[name="plantPhase"]').forEach((input) => input.addEventListener('change', () => {
			syncGroundActionOptions();
			updateDrawTargetNote();
		}));
		document.querySelectorAll('input[name="surfacePhase"]').forEach((input) => input.addEventListener('change', updateDrawTargetNote));
		$('bedShape').addEventListener('change', () => prepareDrawing('planting'));
		$('drawPlantingBtn').addEventListener('click', (event) => prepareDrawing('planting', fromButton(event)));
		$('drawSurfaceBtn').addEventListener('click', (event) => prepareDrawing('surface', fromButton(event)));
		$('addMixRowBtn').addEventListener('click', () => {
			const eligible = speciesIdsForLayer(currentPlantingKind() === 'shrub-mass' ? 'shrub' : 'forb-grass-bed');
			const unused = eligible.filter((id) => !state.mix.some((row) => row.speciesId === id));
			if (!unused.length) {
				toast('Every eligible species is already in the mix.', 'warning');
				return;
			}
			state.mix.push({ speciesId: unused[0], share: 0 });
			renderMixEditor();
		});
		$('librarySpecies').addEventListener('change', renderSpeciesFacts);
		$('copySpeciesBtn').addEventListener('click', () => openSpeciesDialog($('librarySpecies').value));
		$('editSpeciesBtn').addEventListener('click', () => openSpeciesDialog($('librarySpecies').value));
		$('saveSpeciesBtn').addEventListener('click', saveSpeciesDialog);
		$('cancelSpeciesBtn').addEventListener('click', () => $('speciesDialog').close());
		$('deleteSpeciesBtn').addEventListener('click', requestDeleteSpecies);
		$('confirmOkBtn').addEventListener('click', () => settleConfirm(true));
		$('confirmCancelBtn').addEventListener('click', () => settleConfirm(false));
		$('newProjectBtn').addEventListener('click', startNewProject);
		$('openProjectBtn').addEventListener('click', () => $('projectFileInput').click());
		$('projectFileInput').addEventListener('change', (event) => {
			openProjectFile(event.target.files[0]);
			event.target.value = '';
		});
		$('referenceImageInput').addEventListener('change', (event) => {
			loadReferenceImage(event.target.files[0]);
			event.target.value = '';
		});
		$('referenceOpacity').addEventListener('input', (event) => {
			state.reference.previewOpacity = Number(event.target.value);
			renderCanvas();
		});
		$('referenceOpacity').addEventListener('change', (event) => {
			state.reference.previewOpacity = null;
			const candidate = clone(state.project);
			candidate.referenceImage.opacity = Number(event.target.value);
			commitCandidate(candidate, { control: event.target });
		});
		['referenceRotation', 'referenceOffsetX', 'referenceOffsetY'].forEach((id) => {
			$(id).addEventListener('change', (event) => editReferenceTransform(id, event.target));
		});
		$('calibrateScaleBtn').addEventListener('click', startCalibration);
		$('clearReferenceBtn').addEventListener('click', clearReferenceImage);
		RAIL_GROUPS.forEach((group, index) => {
			const tab = $('tab' + group);
			tab.addEventListener('click', () => {
				activateGroup(group);
				if (group === 'Surfaces') prepareDrawing('surface');
				if (group === 'Plants') prepareDrawing('planting');
			});
			tab.addEventListener('keydown', (event) => {
				let target = -1;
				if (event.key === 'ArrowRight' || event.key === 'ArrowDown') target = (index + 1) % RAIL_GROUPS.length;
				else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') target = (index + RAIL_GROUPS.length - 1) % RAIL_GROUPS.length;
				else if (event.key === 'Home') target = 0;
				else if (event.key === 'End') target = RAIL_GROUPS.length - 1;
				if (target < 0) return;
				event.preventDefault();
				activateGroup(RAIL_GROUPS[target]);
				$('tab' + RAIL_GROUPS[target]).focus();
			});
		});
		$('sheetToggleBtn').addEventListener('click', () => {
			setRailCollapsed($('leftRail').getAttribute('data-collapsed') !== 'true');
		});
		$('headerMenuBtn').addEventListener('click', () => {
			setHeaderOpen($('headerActions').getAttribute('data-open') !== 'true');
		});
		document.addEventListener('click', (event) => {
			if (state.narrow && $('headerActions').getAttribute('data-open') === 'true' && !event.target.closest('#headerActions, #headerMenuBtn, #guidePanel[hidden]')) setHeaderOpen(false);
		});
		window.addEventListener('resize', applyLayout);
		window.addEventListener('pagehide', saveNow);
		if (typeof ResizeObserver === 'function') {
			new ResizeObserver(() => {
				resizeMap();
				renderMap();
			}).observe($('mapStage'));
		}
	}
	const METRIC_EXPLANATIONS = {
		canopy: 'Highlighted cells lie under at least one tree or shrub crown in the proposed plan at the analysis year.',
		cooling: 'Highlighted pavement and roof cells are shaded by canopy. The heat layer is strongest red where no shade reaches the surface and fades as shade increases.',
		runoff: 'Highlighted cells changed ground cover, or kept pavement that now sits under a crown that catches rain.',
		peak: 'Highlighted cells changed ground cover, which changes the runoff coefficient that sets peak flow.',
		biodiversity: 'Highlighted cells sit inside a planting. With the biodiversity layer on, dashed outlines mark partly native plantings and dotted outlines mark introduced species.',
		water: 'Highlighted cells belong to proposed plantings, whose establishment watering makes up the year 0 deficit.',
	};
	const METRIC_KEYS = ['canopy', 'cooling', 'runoff', 'peak', 'biodiversity', 'water'];
	function cardId(key, suffix) {
		return 'card' + key.charAt(0).toUpperCase() + key.slice(1) + suffix;
	}
	function stormLabel() {
		const preset = state.project.storm.preset;
		if (preset === 'custom') return 'custom storm';
		const option = Array.from($('stormPreset').options).find((item) => item.value === preset);
		return option ? option.text.toLowerCase() : 'storm';
	}
	function newPlantingCount() {
		return state.project.plantings.filter((planting) => planting.phase === 'proposed').length;
	}
	function metricCards(result) {
		const base = result.baseline;
		const plan = result.proposed;
		const delta = result.delta;
		const gain = delta.canopyAreaBenefitM2;
		const year0 = result.budget.snapshots[0];
		const count = newPlantingCount();
		const change = (value, increment, unit) => (value === 0 ? 'no change yet' : signed(value, increment, unit));
		const tier = (method, reading) => result.meta.methods[method] + '. ' + reading;
		const shareChange = change(delta.canopyPctBenefitPoints, 0.1, 'percentage points');
		const scsReduction = delta.scsRunoffVolumeReductionM3;
		const interceptionGain = plan.stormwater.connectedInterceptionCreditM3 - base.stormwater.connectedInterceptionCreditM3;
		const runoffAttribution = 'Cover change ' + fmtRunoff(Math.abs(scsReduction)) + (scsReduction < 0 ? ' more' : ' less') +
			', canopy interception ' + fmtRunoff(Math.abs(interceptionGain)) + (interceptionGain < 0 ? ' less' : ' more');
		const cards = {
			canopy: {
				label: 'Canopy cover, year ' + result.meta.analysisYear,
				note: tier('growth', 'Change, proposed minus baseline') + '. Existing ' + fmtPercent(base.canopy.canopyPct) + ' of site, ' + shareChange,
				value: gain === 0 ? 'no change yet' : (gain > 0 ? '+' : '-') + fmtArea(Math.abs(gain)),
				detail: fmtArea(base.canopy.canopyAreaM2) + ' to ' + fmtArea(plan.canopy.canopyAreaM2) + ', ' + fmtPercent(plan.canopy.canopyPct) + ' of site',
			},
			runoff: {
				note: tier('combinedRunoff', 'Reduction, baseline minus proposed') + '. ' + runoffAttribution,
				value: delta.combinedRunoffVolumeReductionM3 === 0 ? 'no change yet' : reductionText(delta.combinedRunoffVolumeReductionM3, delta.combinedRunoffVolumeReductionPct, fmtRunoff),
				detail: fmtRunoff(base.stormwater.combinedRunoffVolumeM3) + ' to ' + fmtRunoff(plan.stormwater.combinedRunoffVolumeM3) + ' for the ' + stormLabel(),
			},
			peak: {
				note: tier('rationalPeakFlow', 'Reduction, baseline minus proposed'),
				value: delta.rationalPeakFlowReductionM3s === 0 ? 'no change yet' : reductionText(delta.rationalPeakFlowReductionM3s, delta.rationalPeakFlowReductionPct, fmtFlow),
				detail: fmtFlow(base.stormwater.rationalPeakFlowM3s) + ' to ' + fmtFlow(plan.stormwater.rationalPeakFlowM3s),
			},
			biodiversity: {
				note: tier('biodiversity', 'An index of habitat influence at the selected analysis year'),
				value: num(plan.biodiversity.score, 0.1) + ' of 100',
				detail: num(base.biodiversity.score, 0.1) + ' to ' + num(plan.biodiversity.score, 0.1) + ' (' + change(delta.biodiversityScoreBenefit, 0.1, 'points') + '), ' + plan.biodiversity.richness + ' species',
			},
			water: {
				note: tier('budget', 'Leaf on growing season planning water budget'),
				value: fmtVolume(year0.irrigationDeficitL),
				detail: 'Establishment watering for ' + count + ' new planting' + (count === 1 ? '' : 's') + ', ' + num(year0.maintenanceHours, 1) + ' care hours in year 0',
			},
		};
		cards.cooling = plan.microclimate.targetHardscapeAreaM2 === 0
			? { value: 'not applicable', detail: 'There is no pavement or roof inside the site to shade.' }
			: {
				note: result.meta.methods.surfaceShade + ', a screening estimate. Target hardscape area ' + fmtArea(base.microclimate.targetHardscapeAreaM2) + ' existing, mean ' + fmtTemp(base.microclimate.surfaceCoolingMeanC) + ' existing, range ' + fmtTemp(plan.microclimate.surfaceCoolingLowC) + ' to ' + fmtTemp(plan.microclimate.surfaceCoolingHighC) + '. A shade-intensity indicator, not total heat avoided.',
				value: fmtTemp(plan.microclimate.surfaceCoolingMeanC) + ' cooler',
				detail: 'Mean over pavement and roof. Target hardscape area ' + fmtArea(plan.microclimate.targetHardscapeAreaM2) + '.',
			};
		return cards;
	}
	function renderImpactCards() {
		const cards = state.result ? metricCards(state.result) : null;
		const fold = $('cardMethodsBody');
		clear(fold);
		METRIC_KEYS.forEach((key) => {
			const data = cards ? cards[key] : { value: 'not applicable', detail: 'Draw a site to see this result.' };
			$(cardId(key, '')).setAttribute('aria-pressed', String(state.highlightedMetric === key));
			if (data.label) $(cardId(key, 'Label')).textContent = data.label;
			$(cardId(key, 'Value')).textContent = data.value;
			$(cardId(key, 'Detail')).textContent = data.detail;
			if (cards) fold.append(el('p', { class: 'impact-note', text: METRIC_NAMES_FOR_CARD[key] + ': ' + (data.note || 'Not applicable.') }));
		});
		if (!cards) fold.append(el('p', { class: 'impact-note', text: 'Draw a site to see the method tier and honest limits behind each number.' }));
		$('mapExplanation').textContent = state.highlightedMetric
			? (METRIC_NAMES_FOR_CARD[state.highlightedMetric] || 'Impact') + '. ' + METRIC_EXPLANATIONS[state.highlightedMetric]
			: 'Select an impact card to highlight the cells behind its number.';
	}
	const METRIC_NAMES_FOR_CARD = {
		canopy: 'Canopy cover', cooling: 'Surface cooling', runoff: 'Combined runoff', peak: 'Peak flow',
		biodiversity: 'Biodiversity index', water: 'Irrigation deficit in year 0',
	};
	function toggleMetric(key) {
		if (state.lens) setLens(false);
		state.highlightedMetric = state.highlightedMetric === key ? null : key;
		announce(state.highlightedMetric ? 'Highlighting the cells behind ' + METRIC_NAMES_FOR_CARD[key] : 'Highlight removed');
		renderImpactCards();
		renderMap();
	}
	function compareRows(result) {
		const rows = [
			{ label: 'Canopy', before: result.baseline.canopy.canopyAreaM2, after: result.proposed.canopy.canopyAreaM2, text: fmtArea },
			{ label: 'Low vegetation', before: result.baseline.canopy.lowVegetationAreaM2, after: result.proposed.canopy.lowVegetationAreaM2, text: fmtArea },
			{ label: 'Water use per day', before: result.baseline.evapotranspiration.litersDay, after: result.proposed.evapotranspiration.litersDay, text: fmtVolume },
			{ label: 'Runoff volume', before: result.baseline.stormwater.combinedRunoffVolumeM3, after: result.proposed.stormwater.combinedRunoffVolumeM3, text: fmtRunoff },
			{ label: 'Peak flow', before: result.baseline.stormwater.rationalPeakFlowM3s, after: result.proposed.stormwater.rationalPeakFlowM3s, text: fmtFlow },
			{ label: 'Biodiversity', before: result.baseline.biodiversity.score, after: result.proposed.biodiversity.score, text: (value) => num(value, 0.1) },
		];
		if (result.proposed.microclimate.targetHardscapeAreaM2 > 0) {
			rows.splice(2, 0, { label: 'Surface cooling', before: result.baseline.microclimate.surfaceCoolingMeanC, after: result.proposed.microclimate.surfaceCoolingMeanC, text: fmtTemp });
		}
		return rows;
	}
	function renderCompare() {
		const chart = $('compareChart');
		const table = $('compareTable');
		clear(chart);
		clear(table);
		const result = state.result;
		if (!result) {
			$('compareNote').textContent = 'Draw a site, then add existing surfaces and trees to see the comparison.';
			chart.append(note('No comparison yet.'));
			return;
		}
		$('compareNote').textContent = 'Existing plan on the first bar and proposed plan on the second. Values describe the analysis year, ' + state.project.settings.analysisYear + '.';
		const rows = compareRows(result);
		const rowHeight = 46;
		const width = 360;
		const height = rows.length * rowHeight + 8;
		const svg = svgEl('svg', { viewBox: '0 0 ' + width + ' ' + height, role: 'img', 'aria-label': 'Bar chart comparing the existing plan with the proposed plan' });
		svg.append(svgEl('title', { text: 'Existing and proposed values for each measure' }));
		rows.forEach((row, index) => {
			const top = index * rowHeight;
			const max = Math.max(row.before, row.after, 0);
			const scale = max > 0 ? 150 / max : 0;
			svg.append(svgEl('text', { x: 0, y: top + 13, text: row.label }));
			if (row.before > 0) svg.append(svgEl('rect', { x: 118, y: top + 6, width: Math.max(2, row.before * scale), height: 8, class: 'bar-baseline', rx: 2 }));
			svg.append(svgEl('text', { x: 118 + Math.max(row.before, 0) * scale + 6, y: top + 14, class: 'bar-value', text: row.text(row.before) }));
			if (row.after > 0) svg.append(svgEl('rect', { x: 118, y: top + 22, width: Math.max(2, row.after * scale), height: 8, class: 'bar-proposed', rx: 2 }));
			svg.append(svgEl('text', { x: 118 + Math.max(row.after, 0) * scale + 6, y: top + 30, class: 'bar-value bar-proposed-value', text: row.text(row.after) }));
		});
		chart.append(svg);
		const tableElement = el('table');
		const head = el('thead', {}, [tr([th('Measure'), numTh('Existing'), numTh('Proposed'), numTh('Change')])]);
		const body = el('tbody');
		rows.forEach((row) => {
			body.append(tr([
				el('td', { text: row.label }),
				numTd(row.text(row.before)),
				numTd(row.text(row.after)),
				numTd(row.after === row.before ? 'none' : (row.after - row.before > 0 ? '+' : '') + row.text(row.after - row.before)),
			]));
		});
		tableElement.append(head, body);
		const scroll = scroller([tableElement]);
		table.append(scroll);
	}
	function renderBloomCalendar() {
		const holder = $('bloomCalendar');
		clear(holder);
		const result = state.result;
		if (!result) {
			holder.append(note('Add plantings to a site to see which months have flowers.'));
			return;
		}
		const rows = result.proposed.biodiversity.speciesRows.slice().sort((a, b) => (a.native === b.native ? (a.commonName < b.commonName ? -1 : 1) : (a.native ? -1 : 1)));
		if (!rows.length) {
			holder.append(note('No plantings yet, so there is nothing in bloom.'));
			return;
		}
		const table = el('table', { class: 'bloom-table' });
		table.append(tr([th('Species')].concat(MONTHS.map((name) => el('th', { scope: 'col', text: name })))));
		const cover = new Array(12).fill(false);
		rows.forEach((row) => {
			const cells = [rowTh(row.commonName + (row.native ? ', native here' : ', not native here'))];
			for (let month = 1; month <= 12; month += 1) {
				const on = row.bloomMonths.includes(month);
				if (on) cover[month - 1] = true;
				cells.push(el('td', { class: on ? 'bloom-on' : 'bloom-off', text: on ? MONTHS[month - 1] : '', 'aria-label': MONTHS[month - 1] + (on ? ', in bloom' : ', not in bloom') }));
			}
			table.append(tr(cells));
		});
		const strip = [rowTh('Flower cover')];
		for (let month = 1; month <= 12; month += 1) {
			const on = cover[month - 1];
			strip.push(el('td', { class: on ? 'bloom-on' : 'gap', text: on ? MONTHS[month - 1] : 'gap', 'aria-label': MONTHS[month - 1] + (on ? ', flowers present' : ', no flowers') }));
		}
		table.append(tr(strip));
		holder.append(table);
		const gaps = cover.filter((on) => !on).length;
		holder.append(el('p', { class: 'bloom-legend' }, [
			el('span', { class: 'swatch' }),
			gaps === 0 ? 'At least one planted species blooms in every month of the year.' : gaps + ' month' + (gaps === 1 ? '' : 's') + ' with no blooms are marked as gaps.',
		]));
	}
	function renderBudget() {
		const holder = $('budgetTable');
		const hydro = $('hydrozoneTable');
		clear(holder);
		clear(hydro);
		const result = state.result;
		if (!result) {
			holder.append(note('Draw a site to see the water and maintenance budget.'));
			return;
		}
		const budget = result.budget;
		const settings = state.project.settings;
		const priced = settings.laborRatePerHour > 0 || settings.waterCostPerM3 > 0;
		const table = el('table');
		table.append(el('thead', {}, [tr([
			th('Year'), numTh('Irrigation need'), numTh('Care hours'),
			numTh('Expected loss'),
		].concat(priced ? [numTh('Cost')] : []))]));
		const body = el('tbody');
		const costCell = (snapshot) => (priced ? [numTd(num(snapshot.totalCostUnits, 2))] : []);
		const lossText = (snapshot) => num(snapshot.expectedLossPlants, 1) + ' plant' + (snapshot.expectedLossPlants === 1 ? '' : 's') + ', ' + fmtArea(snapshot.expectedLossAreaM2);
		E.ANALYSIS_YEARS.forEach((year) => {
			const snapshot = budget.snapshots[year];
			body.append(tr([
				rowTh('Year ' + snapshot.year),
				numTd(fmtVolume(snapshot.irrigationDeficitL)),
				numTd(num(snapshot.maintenanceHours, 1) + ' h'),
				numTd(lossText(snapshot)),
			].concat(costCell(snapshot))));
		});
		body.append(tr([
			rowTh('Ten year total'),
			numTd(fmtVolume(budget.totals.tenYearIrrigationL)),
			numTd(num(budget.totals.tenYearMaintenanceHours, 1) + ' h'),
			numTd('Establishment only'),
		].concat(priced ? [numTd(num(budget.totals.installationCostUnits, 2) + ' to install and ' + num(budget.totals.tenYearCostUnits, 2) + ' over ten years')] : [])));
		table.append(body);
		holder.append(scroller([table]));
		holder.append(el('p', { class: 'evidence-note', text: settings.includeExistingInBudget
			? 'Existing plantings are included in this budget, an advanced comparison. Losses are expectations, not counted as removed benefits.'
			: 'Only proposed plantings are counted. Losses are expectations, not counted as removed benefits. Enter a labor rate or water cost in Plan settings to price the plan.' }));
		const order = E.HYDROZONES;
		const zones = budget.snapshots[0].hydrozones.slice().sort((a, b) => order.indexOf(a.zone) - order.indexOf(b.zone));
		const hydroTable = el('table');
		hydroTable.append(el('thead', {}, [tr([
			th('Water need'), numTh('Crop coefficient'), numTh('Allocated area in year 0'), numTh('Irrigation in year 0'),
		])]));
		const hydroBody = el('tbody');
		zones.forEach((zone) => {
			hydroBody.append(tr([
				rowTh(zone.zone),
				numTd(num(zone.zoneKcSeasonal, 0.001)),
				numTd(fmtArea(zone.allocatedAreaM2)),
				numTd(fmtVolume(zone.adjustedIrrigationVolumeL)),
			]));
		});
		hydroTable.append(hydroBody);
		hydro.append(scroller([hydroTable]));
	}
	function renderYearComparison() {
		const holder = $('yearComparison');
		clear(holder);
		const result = state.result;
		const first = state.resultYear0;
		holder.hidden = !result || !first;
		if (holder.hidden) return;
		const year = state.project.settings.analysisYear;
		const row = (label, read, format) => tr([
			rowTh(label), numTd(format(read(first))), numTd(format(read(result))),
		]);
		const table = el('table');
		table.append(tr([
			th('Proposed plan'), numTh('Year 0'), numTh('Year ' + year),
		]));
		table.append(row('Canopy', (held) => held.proposed.canopy.canopyAreaM2, fmtArea));
		if (result.proposed.microclimate.targetHardscapeAreaM2 > 0) table.append(row('Surface cooling', (held) => held.proposed.microclimate.surfaceCoolingMeanC, fmtTemp));
		table.append(row('Combined runoff', (held) => held.proposed.stormwater.combinedRunoffVolumeM3, fmtRunoff));
		table.append(row('Biodiversity', (held) => held.proposed.biodiversity.score, (value) => num(value, 0.1)));
		holder.append(el('p', { class: 'hint', text: 'Proposed plan on planting day and at the analysis year.' }), table);
	}
	function renderWarnings() {
		const strip = $('warningStrip');
		clear(strip);
		const warnings = state.result ? state.result.warnings : [];
		strip.hidden = warnings.length === 0;
		if (!warnings.length) return;
		const groups = new Map();
		warnings.forEach((warning) => {
			if (!groups.has(warning.code)) groups.set(warning.code, []);
			groups.get(warning.code).push(warning);
		});
		const codes = Array.from(groups.keys()).sort();
		const summary = codes.map((code) => groups.get(code).length + ' ' + E.noteLabel(code, groups.get(code).length)).join(', ');
		strip.append(el('strong', { text: warnings.length + ' ' + E.noteLabel('plan-note', warnings.length) + ', ' + summary + '. These do not block the plan.' }));
		const notes = el('details', { class: 'table-details', open: state.notesOpen });
		const toggle = el('summary');
		const readToggle = () => (notes.open ? 'Hide the ' : 'Show the ') + warnings.length + (warnings.length === 1 ? ' note' : ' notes');
		toggle.textContent = readToggle();
		notes.addEventListener('toggle', () => { state.notesOpen = notes.open; toggle.textContent = readToggle(); });
		notes.append(toggle);
		codes.forEach((code) => {
			const group = groups.get(code);
			if (group.length === 1) {
				const item = el('div', { class: 'warning-group-single' });
				appendWarningItem(item, group[0]);
				notes.append(item);
				return;
			}
			const groupDetails = el('details', { class: 'warning-group' });
			const groupSummary = el('summary', { text: group.length + ' ' + E.noteLabel(code, group.length) });
			const groupList = el('ul');
			group.forEach((warning) => {
				const item = el('li');
				appendWarningItem(item, warning);
				groupList.append(item);
			});
			groupDetails.append(groupSummary, groupList);
			notes.append(groupDetails);
		});
		strip.append(notes);
	}
	function appendWarningItem(container, warning) {
		container.append(warning.message + ' ');
		const kind = findObject('planting', warning.objectId) ? 'planting' : findObject('surface', warning.objectId) ? 'surface' : null;
		if (kind) {
			const show = el('button', { class: 'btn btn-quiet', type: 'button', text: 'Show on map' });
			show.addEventListener('click', () => {
				selectObject(kind, warning.objectId);
				$('mapStage').scrollIntoView({ block: 'nearest' });
			});
			container.append(show);
		}
	}
	function setNotesOpen(open) {
		state.notesOpen = open;
		const notes = $('warningStrip').querySelector('details');
		if (notes) notes.open = open;
	}
	function fileSafeName() {
		const cleaned = (state.project.projectName || 'leaf-city-plan').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
		return cleaned || 'leaf-city-plan';
	}
	function downloadText(name, text, mime) {
		const blob = new Blob([text], { type: mime });
		const url = URL.createObjectURL(blob);
		const link = el('a', { href: url, download: name });
		document.body.append(link);
		link.click();
		link.remove();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}
	function requireResult() {
		if (state.result) return true;
		toast('Draw a site boundary before exporting results.', 'warning');
		return false;
	}
	function downloadBlobBuilder(build, suffix, mime) {
		if (!requireResult()) return false;
		let text;
		try {
			text = build();
		} catch (error) {
			toast('The export could not be built. ' + error.message, 'warning');
			return false;
		}
		downloadText(fileSafeName() + suffix, text, mime);
		return true;
	}
	function openExports() {
		const meta = state.project.referenceImage;
		$('exportImageNotice').hidden = !(meta.metersPerPixel !== null || meta.imageMimeType !== null);
		$('exportMenu').showModal();
	}
	function exportMetrics() {
		return downloadBlobBuilder(() => E.buildMetricsCsv(state.result), '-metrics.csv', 'text/csv;charset=utf-8');
	}
	function exportPlantings() {
		return downloadBlobBuilder(() => E.buildPlantingsCsv(state.project, state.result), '-plantings.csv', 'text/csv;charset=utf-8');
	}
	function exportMarkdown() {
		return downloadBlobBuilder(() => E.buildMarkdownReport(state.project, state.result), '-report.md', 'text/markdown;charset=utf-8');
	}
	function exportProject() {
		if (!requireResult()) return false;
		downloadText(fileSafeName() + '-project.json', E.serializeProject(state.project), 'application/json;charset=utf-8');
		return true;
	}
	function printRow(cells) {
		return tr(cells.map((cell) => el('td', { text: String(cell) })));
	}
	function buildPrintReport() {
		const report = $('printReport');
		clear(report);
		const result = state.result;
		const settings = state.project.settings;
		report.append(el('h1', { text: 'Leaf City plan report' }), el('p', { text: state.project.projectName }));
		if (!result) {
			report.append(el('p', { text: 'This plan has no site boundary yet, so there are no results to report.' }));
			return report;
		}
		const plan = result.proposed;
		const base = result.baseline;
		const facts = [
			['Analysis year', String(settings.analysisYear)],
			['Season', state.project.climate.season === 'leaf-on' ? 'Leaf on, summer' : 'Leaf off, winter'],
			['Sampled site area', fmtArea(plan.geometry.rasterSiteAreaM2)],
			['Soil group', state.project.site.soilGroup],
			['Storm', stormLabel() + ', ' + fmtRunoff(plan.stormwater.combinedRunoffVolumeM3) + ' of runoff'],
		];
		const table = el('table');
		facts.forEach((row) => table.append(printRow(row)));
		report.append(el('h2', { text: 'Site' }), table);
		const compare = el('table');
		compare.append(tr([th('Measure'), th('Existing'), th('Proposed'), th('Change')]));
		compareRows(result).forEach((row) => {
			const change = row.after - row.before;
			compare.append(printRow([row.label, row.text(row.before), row.text(row.after), change === 0 ? 'none' : (change > 0 ? '+' : '') + row.text(change)]));
		});
		report.append(el('h2', { text: 'Existing and proposed plan' }), compare);
		const plantingTable = el('table');
		plantingTable.append(tr([th('Planting'), th('Kind'), th('Species'), th('Water need')]));
		const library = speciesMap();
		state.project.plantings.forEach((planting) => {
			const needs = planting.speciesMix.map((row) => E.hydrozoneForKc(library[row.speciesId].kcMid));
			const names = planting.speciesMix.map((row) => library[row.speciesId].commonName).join(' and ');
			plantingTable.append(printRow([planting.phase === 'baseline' ? 'Existing' : 'Proposed', planting.kind === 'tree' ? 'Tree' : planting.kind === 'shrub-mass' ? 'Shrub mass' : 'Bed', names, needs.join(' and ')]));
		});
		report.append(el('h2', { text: 'Plantings' }), plantingTable);
		const budget = el('table');
		budget.append(tr([th('Year'), th('Irrigation need'), th('Care hours')]));
		E.ANALYSIS_YEARS.forEach((year) => {
			const snapshot = result.budget.snapshots[year];
			budget.append(printRow(['Year ' + snapshot.year, fmtVolume(snapshot.irrigationDeficitL), num(snapshot.maintenanceHours, 1) + ' h']));
		});
		budget.append(printRow(['Ten year total', fmtVolume(result.budget.totals.tenYearIrrigationL), num(result.budget.totals.tenYearMaintenanceHours, 1) + ' h']));
		report.append(el('h2', { text: 'Water and maintenance budget for new plantings' }), budget);
		const methods = el('ul');
		Object.keys(result.meta.methods).sort().forEach((key) => {
			methods.append(el('li', { text: key.charAt(0).toUpperCase() + key.slice(1) + ', ' + result.meta.methods[key] }));
		});
		report.append(el('h2', { text: 'Methods' }), methods);
		report.append(el('p', { text: 'Benefits are conditional on plant establishment. Cost units are generic until local prices are entered. Generated on this device by Leaf City ' + E.VERSION + '.' }));
		return report;
	}
	function printReport() {
		buildPrintReport();
		$('exportMenu').close();
		window.print();
	}
	function setCompare(on) {
		state.compare = on;
		$('compareBtn').setAttribute('aria-pressed', String(on));
		$('compareBtn').textContent = on ? 'Compare on' : 'Compare';
		announce(on ? 'Compare mode on. Unchanged areas are muted and proposed plantings stand out.' : 'Compare mode off.');
		renderMap();
	}
	const THEME_ORDER = ['auto', 'light', 'dark'];
	const THEME_LABELS = { auto: 'Auto', light: 'Light', dark: 'Dark' };
	function resolvedTheme() {
		if (state.theme !== 'auto') return state.theme;
		return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
	}
	function applyTheme() {
		document.documentElement.setAttribute('data-theme', resolvedTheme());
		$('themeState').textContent = THEME_LABELS[state.theme];
		colorCache = {};
		store(STORAGE_THEME, state.theme);
		renderMap();
	}
	function cycleTheme() {
		state.theme = THEME_ORDER[(THEME_ORDER.indexOf(state.theme) + 1) % THEME_ORDER.length];
		applyTheme();
	}
	function restoreTheme() {
		const saved = readStored(STORAGE_THEME);
		state.theme = THEME_ORDER.includes(saved) ? saved : 'auto';
		applyTheme();
		const media = window.matchMedia('(prefers-color-scheme: dark)');
		const onChange = () => { if (state.theme === 'auto') applyTheme(); };
		if (typeof media.addEventListener === 'function') media.addEventListener('change', onChange);
		else if (typeof media.addListener === 'function') media.addListener(onChange);
	}
	let sound = null;
	function blip(frequency, ms) {
		if (state.muted) return;
		try {
			if (!sound) {
				const Ctor = window.AudioContext || window.webkitAudioContext;
				if (!Ctor) return;
				const ctx = new Ctor();
				const gain = ctx.createGain();
				gain.connect(ctx.destination);
				sound = { ctx, gain, voices: new Set() };
			}
			if (sound.ctx.state === 'suspended') sound.ctx.resume().catch(() => {});
			if (sound.voices.size >= 12) return;
			const osc = sound.ctx.createOscillator();
			sound.voices.add(osc);
			osc.onended = () => sound.voices.delete(osc);
			const env = sound.ctx.createGain();
			const start = sound.ctx.currentTime;
			osc.frequency.value = frequency;
			env.gain.setValueAtTime(0.0001, start);
			env.gain.exponentialRampToValueAtTime(0.05, start + 0.01);
			env.gain.exponentialRampToValueAtTime(0.0001, start + ms / 1000);
			osc.connect(env);
			env.connect(sound.gain);
			osc.start(start);
			osc.stop(start + ms / 1000 + 0.02);
		} catch (error) {
			// Sound is decorative and never breaks the app.
		}
	}
	function syncMute() {
		$('muteBtn').setAttribute('aria-pressed', String(state.muted));
		$('muteState').textContent = state.muted ? 'Muted' : 'On';
	}
	function setMuted(muted) {
		state.muted = muted;
		store(STORAGE_MUTE, muted ? '1' : '0');
		if (sound) sound.gain.gain.value = muted ? 0 : 1;
		syncMute();
	}
	function restoreMuted() {
		state.muted = readStored(STORAGE_MUTE) === '1';
		syncMute();
	}
	function openMethods() {
		const first = $('methodsHeading').parentElement.querySelector('.methods');
		if (!first) return;
		first.open = true;
		first.scrollIntoView({ block: 'nearest' });
	}
	const GUIDE_STEPS = [
		{
			title: 'Baseline',
			body: [
				'This sample community courtyard has an existing asphalt lot, concrete walks, a dark roof, turf, and three small trees.',
				'The heat layer tints pavement and roof, and the highlighted cells show where existing canopy shades the site. The Existing bars show its canopy, heat, stormwater, and biodiversity today.',
			],
			enter: () => {
				loadSampleBaseline();
				setCompare(false);
				const heat = document.querySelector('#layerToggles [data-layer="heat"]');
				if (!heat.checked) {
					heat.checked = true;
					state.layers.heat = true;
				}
				state.highlightedMetric = 'canopy';
			},
		},
		{
			title: 'Plant',
			body: [
				'One action adds the proposed plan: eight large canopy trees, four small trees, shrub mass, native meadow where asphalt is now, three pollinator beds.',
				'Choose Apply plan to test it. Every result updates at once.',
			],
			enter: () => {
				state.highlightedMetric = null;
				fitView();
			},
		},
		{
			title: 'Compare',
			body: [
				'Bars pair each existing value with proposed value at analysis year. Beside year selector, planting day is compared with analysis year.',
				'Compare mode mutes what stays same, so new canopy and converted pavement stand out.',
			],
			enter: () => {
				setCompare(true);
				setNotesOpen(false);
				$('compareSection').scrollIntoView({ block: 'nearest' });
				$('yearComparison').scrollIntoView({ block: 'nearest' });
				// Bars take panel below cards, never scrolling cards out.
				const panel = $('evidencePanel');
				const lift = $('impactCards').getBoundingClientRect().top - panel.getBoundingClientRect().top;
				if (lift < 0) panel.scrollTop += lift;
			},
		},
		{
			title: 'Inspect',
			body: [
				'Every number traces to a place. Choosing impact card highlights map cells behind it.',
				'Canopy cells highlighted now. Choose Surface cooling or Combined runoff for other cells.',
			],
			enter: () => {
				state.highlightedMetric = 'canopy';
				setNotesOpen(true);
				$('warningStrip').scrollIntoView({ block: 'nearest' });
				$('mapStage').scrollIntoView({ block: 'nearest' });
			},
		},
		{
			title: 'Methods',
			body: [
				'Each method labeled published equation, source-calibrated estimate, or planning assumption, with source and exclusions.',
				'The Methods section at the bottom of the evidence panel is open now.',
			],
			enter: openMethods,
		},
		{
			title: 'Export',
			body: [
				'Plan exports as metrics table, plantings table, Markdown report, project file, or printable page.',
				'Export menu is open. Nothing sent anywhere; every file written on this device.',
			],
			enter: () => {
				$('guideFinishBtn').focus();
				openExports();
			},
		},
	];
	let guideStep = 0;
	function planApplied() {
		return state.project.plantings.some((planting) => planting.id === 'demo-tree-large-1');
	}
	function renderSample() {
		const result = state.result;
		$('sample').hidden = guide || !result;
		if (guide || !result) return;
		const sample = E.demoState(state.project);
		$('sampleToggle').hidden = !sample;
		const applied = sample !== 'existing';
		$('sampleTitle').textContent = applied
			? (sample ? 'Community courtyard, existing' : 'Existing') + ' → year ' + result.meta.analysisYear
			: 'Existing community courtyard';
		$('sampleToggle').textContent = applied ? 'Show existing' : 'Apply plan';
		const stats = $('sampleStats');
		clear(stats);
		const imperial = isImperial();
		const area = imperial ? ' ft²' : ' m²';
		function metric(label, read, unit = '', convert, step = 0.1) {
			const value = side => {
				const n = read(result[side]);
				return n === null ? 'n/a' : num(imperial && convert ? convert(n) : n, step);
			};
			const text = value('baseline') + (applied ? ' → ' + value('proposed') : '') + unit;
			stats.append(el('div', {}, [label, el('strong', { text })]));
		}
		metric('Canopy', r => r.canopy.canopyAreaM2, area, U.m2ToSquareFeet);
		metric('Impervious area', r => r.geometry.imperviousAreaM2, area, U.m2ToSquareFeet);
		metric('Runoff', r => r.stormwater.combinedRunoffVolumeM3, imperial ? ' ft³' : ' m³', U.m3ToCubicFeet);
		metric('Surface cooling', r => r.microclimate.targetHardscapeAreaM2 ? r.microclimate.surfaceCoolingMeanC : null,
			imperial ? ' °F' : ' °C', n => n * 1.8, 0.01);
		metric('Biodiversity', r => r.biodiversity.score);
		metric('Species', r => r.biodiversity.richness);
	}
	function switchSample(includeProposed) {
		const demo = E.createDemoProject({ includeProposed });
		demo.site.displayUnits = state.project.site.displayUnits;
		commitCandidate(demo);
	}
	function loadSampleBaseline() {
		if (E.demoState(state.project) === 'existing') {
			fitView();
			return;
		}
		state.selection = null;
		state.measure = null;
		switchSample(false);
		fitView();
	}
	function applyProposedPlan() {
		const demo = E.createDemoProject();
		const candidate = clone(state.project);
		demo.plantings.filter((planting) => planting.phase === 'proposed').forEach((planting) => {
			if (!candidate.plantings.some((item) => item.id === planting.id)) candidate.plantings.push(clone(planting));
		});
		if (!commitCandidate(candidate)) return false;
		toast('Proposed plan applied with 17 new plantings.');
		setGuideStep(2);
		return true;
	}
	function setGuideStep(index) {
		guideStep = Math.max(0, Math.min(GUIDE_STEPS.length - 1, index));
		const step = GUIDE_STEPS[guideStep];
		$('guideStepLabel').textContent = 'Step ' + (guideStep + 1) + ' of ' + GUIDE_STEPS.length;
		$('guideTitle').textContent = step.title;
		const body = $('guideBody');
		clear(body);
		step.body.forEach((text) => body.append(el('p', { text })));
		$('guideBackBtn').hidden = guideStep === 0;
		const needsPlan = guideStep === 1 && !planApplied();
		$('guideNextBtn').hidden = needsPlan || guideStep === GUIDE_STEPS.length - 1;
		$('guideFinishBtn').hidden = guideStep !== GUIDE_STEPS.length - 1;
		$('applyPlanBtn').hidden = !needsPlan;
		if (guideStep === 1 && !needsPlan) body.lastChild.textContent = 'Plan applied. Choose Next to compare.';
		step.enter();
		if (state.lens && state.highlightedMetric) setLens(false);
		renderImpactCards();
		renderMap();
	}
	function focusGuideAction() {
		const target = ['applyPlanBtn', 'guideFinishBtn', 'guideNextBtn'].map((id) => $(id)).find((node) => !node.hidden);
		if (target) target.focus();
	}
	function openGuide() {
		const start = () => {
			guide = true;
			setHeaderOpen(false);
			renderSample();
			$('guidePanel').hidden = false;
			setGuideStep(0);
			focusGuideAction();
			announce('Guided demo opened.');
		};
		if (!state.project.site.boundary || E.demoState(state.project)) {
			start();
			return;
		}
		confirmAction('The guided demo loads the sample community courtyard with its baseline only. Replace your current plan? It stays available with Undo until you reload.', start);
	}
	function closeGuide() {
		guide = false;
		renderSample();
		$('guidePanel').hidden = true;
		if (state.narrow) setHeaderOpen(true);
		$('judgeDemoBtn').focus();
	}
	let refreshOverrides = () => {};
	function syncRail() {
		FIELD_BINDINGS.forEach(syncField);
		$('climatePreset').value = state.project.climate.preset;
		$('stormPreset').value = state.project.storm.preset;
		$('seasonLeafOn').checked = state.project.climate.season === 'leaf-on';
		$('seasonLeafOff').checked = state.project.climate.season === 'leaf-off';
		const boundary = state.project.site.boundary;
		if (boundary && boundary.type === 'rect') {
			$('siteWidth').value = String(LENGTH.show(boundary.w));
			$('siteHeight').value = String(LENGTH.show(boundary.h));
		}
		syncMultiplierEditor('waterMultipliers', 'settings.establishmentWaterMultipliers');
		syncMultiplierEditor('laborMultipliers', 'settings.establishmentLaborMultipliers');
		syncUnitNotes();
		syncReferenceControls();
		refreshOverrides();
	}
	function renderEvidence() {
		renderWarnings();
		renderImpactCards();
		renderCompare();
		renderBloomCalendar();
		renderBudget();
		renderYearComparison();
	}
	function renderAll() {
		$('undoBtn').disabled = !state.undo.length;
		renderSample();
		syncRail();
		syncPlantingControls();
		renderObjectSelect();
		renderInspector();
		renderMap();
		renderEvidence();
	}
	function restoreSavedProject() {
		const text = readStored(STORAGE_PROJECT);
		if (!text) return false;
		try {
			state.project = E.validateProject(E.parseProject(text));
			return true;
		} catch (error) {
			try {
				localStorage.removeItem(STORAGE_PROJECT);
			} catch (storageError) {
			}
			return false;
		}
	}
	function wireHeader() {
		$('quickTree').addEventListener('click', event => {
			if ($('quickTree').getAttribute('aria-pressed') === 'true') return setTool('select');
			if (state.narrow) setRailCollapsed(true);
			if (event.detail) $('mapStage').scrollIntoView({ block: 'nearest' });
			if (!state.layers.canopy) document.querySelector('[data-layer="canopy"]').click();
			$('kindTree').checked = $('plantPhaseProposed').checked = true;
			syncPlantingKind();
			prepareDrawing('planting', event.detail ? {} : fromButton(event));
		});
		$('lensBtn').addEventListener('click', () => setLens(!state.lens));
		$('undoBtn').addEventListener('click', () => applyHistory(state.undo, state.redo));
		$('sampleToggle').addEventListener('click', () => {
			const sample = E.demoState(state.project);
			if (sample) switchSample(sample === 'existing');
		});
		$('judgeDemoBtn').addEventListener('click', openGuide);
		$('compareBtn').addEventListener('click', () => setCompare(!state.compare));
		$('exportBtn').addEventListener('click', openExports);
		$('exportMetricsBtn').addEventListener('click', () => { if (exportMetrics()) $('exportMenu').close(); });
		$('exportPlantingsBtn').addEventListener('click', () => { if (exportPlantings()) $('exportMenu').close(); });
		$('exportMarkdownBtn').addEventListener('click', () => { if (exportMarkdown()) $('exportMenu').close(); });
		$('exportProjectBtn').addEventListener('click', () => { if (exportProject()) $('exportMenu').close(); });
		$('exportPrintBtn').addEventListener('click', printReport);
		$('exportCloseBtn').addEventListener('click', () => $('exportMenu').close());
		$('exportMenu').addEventListener('click', (event) => {
			if (event.target === $('exportMenu')) $('exportMenu').close();
		});
		$('themeBtn').addEventListener('click', cycleTheme);
		$('muteBtn').addEventListener('click', () => {
			setMuted(!state.muted);
			if (!state.muted) blip(660, 90);
			announce(state.muted ? 'Sound muted.' : 'Sound on.');
		});
		$('guideBackBtn').addEventListener('click', () => { setGuideStep(guideStep - 1); focusGuideAction(); });
		$('guideNextBtn').addEventListener('click', () => { setGuideStep(guideStep + 1); focusGuideAction(); });
		$('guideFinishBtn').addEventListener('click', () => {
			setCompare(false);
			state.highlightedMetric = null;
			closeGuide();
			renderImpactCards();
			renderMap();
		});
		$('applyPlanBtn').addEventListener('click', () => { if (applyProposedPlan()) focusGuideAction(); });
		$('guideCloseBtn').addEventListener('click', closeGuide);
	}
	function registerServiceWorker() {
		if (!('serviceWorker' in navigator) || !/^https?:$/.test(window.location.protocol)) return;
		window.addEventListener('load', () => {
			navigator.serviceWorker.register('./sw.js').catch(() => {
			});
		});
	}
	function init() {
		buildMultiplierEditor('waterMultipliers', 'settings.establishmentWaterMultipliers');
		buildMultiplierEditor('laborMultipliers', 'settings.establishmentLaborMultipliers');
		buildOverrideEditor();
		buildSpeciesPickers();
		bindFields();
		wireEvents();
		wireHeader();
		$('lensRamp').style.background = 'linear-gradient(90deg,' + LENS_STOPS.map(([at, rgb]) => 'rgb(' + rgb + ') ' + (at + 5) / 0.089 + '%') + ')';
		restoreTheme();
		restoreMuted();
		const restored = restoreSavedProject();
		if (!restored) state.project = E.validateProject(E.createDemoProject());
		applyLayout();
		state.startupNote = restored
			? 'Restored the plan saved in this browser. Choose Show me for a guided tour.'
			: 'Choose Show me for a guided tour, or New project to start fresh.';
		recompute();
		renderAll();
		if (reduced.addEventListener) reduced.addEventListener('change', renderCanvas);
		else reduced.addListener(renderCanvas);
		if (window.IntersectionObserver) new IntersectionObserver(([entry]) => {
			visible = entry.isIntersecting;
			if (visible) renderCanvas();
		}).observe($('mapCanvas'));
		registerServiceWorker();
	}
	if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
	else init();
})();
