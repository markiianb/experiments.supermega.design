(function rhizomeInstrumentAdapter(global) {
	"use strict";

	const core = global.SUPERMEGA_INSTRUMENT_ADAPTERS.core;

	// The cursor is the brush; the auto-painter drives a synthetic cursor when
	// no real one is moving. "off" is pure manual painting.
	const PATTERNS = ["wander", "arc", "scribble", "spiral", "off"];
	const PRINT_SIZES = ["viewport-2x", "2048", "4096", "6000", "8000"];

	// Boot state is the emergence hero read verbatim from its shipped preset 1,
	// re-expressed: faint sage ink on warm paper, dense mycelial fuzz, the
	// auto-painter roaming so the field paints itself until a cursor takes over.
	const defaults = {
		// growth
		pattern: "arc",
		seed: 7,
		density: 1550,
		spread: 95,
		depth: 460,
		reach: 57,
		bias: 0.41,     // downward gravity — the reference's downwardBias
		wander: 1,      // reference NOISE_BEND / wobble multiplier (1 == the reference)
		// form
		scale: 0.5,
		mainRoot: 0.91,
		lineWeight: 0.23,
		taper: 0.09,
		coil: 0.2,
		mycelium: 0.8,
		// ink
		ink: "#3a4a2f",
		background: "#f4f1e6",
		stamp: 0.17,
		lineBreaks: 0.06,
		// motion + artifact
		autoSpeed: 0.5,
		printSize: "4096",
	};

	// Five scenes, each a whole patch through the same configure path. The
	// emergence preset IS the defaults: the reference's preset 1, read verbatim.
	const presets = {
		emergence: { ...defaults },
		neural: { ...defaults, pattern: "scribble", density: 2200, reach: 46, bias: 0.12, wander: 0.7, mainRoot: 0.5, lineWeight: 0.16, taper: -0.1, coil: 0.6, mycelium: 0.4, ink: "#2b2b33", background: "#f2f0ea", stamp: 0.1, lineBreaks: 0.05, autoSpeed: 0.7 },
		canopy: { ...defaults, pattern: "arc", density: 1300, spread: 150, depth: 620, bias: 0.62, mainRoot: 1.3, taper: 0.34, coil: 0.15, mycelium: 0.25, ink: "#33402c", background: "#f5f2e8" },
		ink: { ...defaults, pattern: "wander", density: 1300, mainRoot: 1.1, lineWeight: 0.24, stamp: 0.3, lineBreaks: 0.28, mycelium: 0.5, ink: "#1a1a16", background: "#efe9db" },
		frost: { ...defaults, pattern: "wander", density: 800, spread: 170, mainRoot: 0.7, lineWeight: 0.18, taper: 0.2, mycelium: 0.12, ink: "#c9c7a8", background: "#fbfaf4", stamp: 0.12, lineBreaks: 0.02, autoSpeed: 0.35 },
	};

	// The composer's palettes, as themes: ink first, so the swatch shows the ink.
	// Randomise deals one of these; a theme press sets just the two colours.
	const theme = {
		sage: { ink: "#3a4a2f", background: "#f4f1e6" },
		frost: { ink: "#c9c7a8", background: "#faf9f2" },
		sumi: { ink: "#1a1a16", background: "#efe9db" },
		night: { ink: "#e2dcb7", background: "#0e0f0c" },
		tide: { ink: "#7fd1c0", background: "#0a0d12" },
		cobalt: { ink: "#2b4bd6", background: "#f3efe4" },
		moss: { ink: "#0c5c3f", background: "#f6f1e7" },
		signal: { ink: "#f61515", background: "#f2ece0" },
	};

	const PRINT_LABELS = { "viewport-2x": "Board × 2", 2048: "2048 px", 4096: "4096 px", 6000: "6000 px · 20″", 8000: "8000 px · 27″" };

	const fields = {
		pattern: { type: "enum", kind: "choiceGrid", label: "Auto-draw", section: "compose", options: PATTERNS, hint: "A pen that paints on its own until your cursor takes over: arc is the reference's horizontal band; off is pure manual painting." },
		seed: { type: "integer", kind: "seed", label: "Seed", section: "compose", minimum: 1, maximum: 9999, step: 1, hint: "The growth seed: the same seed and the same strokes grow the same field." },
		density: { type: "number", label: "Density", section: "growth", minimum: 200, maximum: 3000, step: 10, workload: true, hint: "How tightly the soil of attractors is packed: more, finer filaments. Shapes the next strokes." },
		spread: { type: "number", label: "Spread", section: "growth", minimum: 30, maximum: 200, step: 1, unit: " px", hint: "How far the soil fans out to either side of a stroke." },
		depth: { type: "number", label: "Soil depth", section: "growth", minimum: 120, maximum: 900, step: 10, unit: " px", hint: "How far below a stroke the soil reaches; 0.18 of it lies above." },
		reach: { type: "number", label: "Reach", section: "growth", minimum: 20, maximum: 120, step: 1, unit: " px", hint: "The radius a filament tip searches for the next attractor." },
		bias: { type: "number", label: "Gravity", section: "growth", minimum: 0, maximum: 1, step: 0.01, hint: "The downward pull on every step; 0.41 is the reference." },
		wander: { type: "number", label: "Wander", section: "growth", minimum: 0, maximum: 1.5, step: 0.01, unit: "×", hint: "How much the filaments meander; 1 is the reference." },
		scale: { type: "number", label: "Scale", section: "form", minimum: 0.4, maximum: 1.2, step: 0.05, unit: "×", hint: "Overall world scale: filament spacing and thickness." },
		mainRoot: { type: "number", label: "Main root", section: "form", minimum: 0.1, maximum: 3, step: 0.01, hint: "Thickness of the main root laid along each stroke." },
		lineWeight: { type: "number", label: "Line weight", section: "form", minimum: 0.1, maximum: 0.25, step: 0.01, hint: "Overall filament weight; the ink stamp scales with it." },
		taper: { type: "number", label: "Taper", section: "form", minimum: -0.5, maximum: 0.5, step: 0.01, hint: "Positive swells the filament tips; negative thins them." },
		coil: { type: "number", label: "Coil", section: "form", minimum: 0, maximum: 1, step: 0.01, format: { digits: 0, scale: 100 }, unit: "%", hint: "How tightly settled tips curl into spirals." },
		mycelium: { type: "number", label: "Mycelium", section: "form", minimum: 0, maximum: 1, step: 0.01, format: { digits: 0, scale: 100 }, unit: "%", hint: "Fine hairs sprouting off the filaments." },
		ink: { type: "color", label: "Ink", section: "ink" },
		background: { type: "color", label: "Ground", section: "ink" },
		stamp: { type: "number", label: "Bleed", section: "ink", minimum: 0, maximum: 0.45, step: 0.01, hint: "Ink bleed: blur, then fuse at a low cut, for wet organic edges." },
		lineBreaks: { type: "number", label: "Dry breaks", section: "ink", minimum: 0, maximum: 1, step: 0.01, hint: "Erode-and-break passes at high cuts: dry-brush gaps in the strokes." },
		autoSpeed: { type: "number", label: "Auto speed", section: "motion", minimum: 0, maximum: 1, step: 0.01, format: { digits: 0, scale: 100 }, unit: "%", visibleWhen: { notEquals: "off", target: "pattern" }, hint: "How fast the auto-draw pen paints; 0 is a slow crawl." },
		printSize: { type: "enum", kind: "select", label: "Print size", section: "print", options: PRINT_SIZES.map((value) => ({ label: PRINT_LABELS[value], value })), hint: "The tiled print: the board's aspect at this long edge, stamped in tiles so 8000 px fits in memory." },
	};

	// Schema v2: the panel is generated from this. Sections, kinds, units and
	// hints carry what the hand-written panel used to hold.
	const schema = {
		id: "supermega.instrument.configuration/rhizome/v1",
		name: "Rhizome",
		version: 1,
		// The board is the sim's world: roots grow in board px. The tool paints
		// its own ground (`background` is its field), so Setup offers no switch.
		canvas: { background: null, budget: 40000, height: 1000, renderScale: 1, width: 1600 },
		// The growth is a live simulation, not a loop: the transport is its
		// pause and resume, and a recording is that many seconds of growth.
		timeline: { duration: 10, loop: true },
		sections: [
			{ id: "compose", meta: { field: "pattern" }, open: true, title: "Compose" },
			{ id: "growth", open: true, title: "Growth" },
			{ id: "form", open: true, title: "Form" },
			{ id: "motion", open: false, title: "Motion" },
			{ id: "print", open: false, title: "Print" },
			{ id: "ink", open: true, title: "Ink" },
		],
		presets,
		theme,
		actions: [
			{ capability: "randomize", hint: "Compose a new scene: habit, palette, form, optics", id: "rz-randomise", key: "v", label: "Randomise", section: "compose" },
			{ capability: "clear-renderer", hint: "Clear the field and grow it again from nothing", id: "rz-replay", key: "c", label: "Replay", section: "compose" },
			{ capability: "reseed-renderer", field: "seed", hint: "Re-roll only the growth seed; every authored value stays", id: "rz-reseed", key: "r", label: "Reseed" },
			{ capability: "create-artifact", hint: "Stamp the field in tiles at the print size and download a PNG", id: "rz-print", key: "p", label: "Export print", section: "print" },
		],
		fields,
		defaults,
	};

	// null and "" must NOT read as 0. The adapter core JSON-clones every patch,
	// so NaN and Infinity arrive as null; coercing that to 0 would slam a control
	// to its floor — a zero-density or zero-scale field is a blank picture.
	const usableNumber = (value) => value !== null && value !== undefined && value !== "";
	function number(value, fallback, min, max) {
		const parsed = usableNumber(value) ? Number(value) : Number.NaN;
		return Math.min(max, Math.max(min, Number.isFinite(parsed) ? parsed : fallback));
	}
	const integer = (value, fallback, min, max) => Math.round(number(value, fallback, min, max));
	const choice = (value, options, fallback) => {
		const text = typeof value === "number" ? String(value) : value;
		return typeof text === "string" && options.includes(text) ? text : fallback;
	};
	function colour(value, fallback) {
		if (typeof value !== "string") return fallback;
		const t = value.trim().toLowerCase();
		const short = /^#?([0-9a-f]{3})$/u.exec(t);
		if (short) { const [r, g, b] = short[1].split(""); return `#${r}${r}${g}${g}${b}${b}`; }
		const long = /^#?([0-9a-f]{6})$/u.exec(t);
		return long ? `#${long[1]}` : fallback;
	}

	function normalize(input) {
		input = input || {};
		return {
			pattern: choice(input.pattern, PATTERNS, defaults.pattern),
			seed: integer(input.seed, defaults.seed, 1, 9999),
			density: number(input.density, defaults.density, 200, 3000),
			spread: number(input.spread, defaults.spread, 30, 200),
			depth: number(input.depth, defaults.depth, 120, 900),
			reach: number(input.reach, defaults.reach, 20, 120),
			bias: number(input.bias, defaults.bias, 0, 1),
			wander: number(input.wander, defaults.wander, 0, 1.5),
			scale: number(input.scale, defaults.scale, 0.4, 1.2),
			mainRoot: number(input.mainRoot, defaults.mainRoot, 0.1, 3),
			lineWeight: number(input.lineWeight, defaults.lineWeight, 0.1, 0.25),
			taper: number(input.taper, defaults.taper, -0.5, 0.5),
			coil: number(input.coil, defaults.coil, 0, 1),
			mycelium: number(input.mycelium, defaults.mycelium, 0, 1),
			ink: colour(input.ink, defaults.ink),
			background: colour(input.background, defaults.background),
			stamp: number(input.stamp, defaults.stamp, 0, 0.45),
			lineBreaks: number(input.lineBreaks, defaults.lineBreaks, 0, 1),
			autoSpeed: number(input.autoSpeed, defaults.autoSpeed, 0, 1),
			printSize: choice(input.printSize, PRINT_SIZES, defaults.printSize),
		};
	}

	const definition = Object.freeze({
		// A composition survives a reload; a shared link still beats it.
		persist: true,
		actions: {
			"create-artifact": ({ configuration, options, payload }) =>
				options.createArtifact(choice(payload && payload.size, PRINT_SIZES, configuration.printSize)),
			"clear-renderer": ({ options }) => options.clear(),
			"hide-controls": ({ options }) => options.hideControls(),
			pause: ({ options }) => options.pause(),
			// Randomize composes a whole scene and returns it as an explicit,
			// replayable configuration.
			randomize: ({ apply, configuration, options }) => {
				const patch = options.nextVariant(configuration);
				return apply({ ...configuration, ...patch }, "randomize");
			},
			// Reseed re-rolls only the growth seed; every authored value stays.
			"reseed-renderer": ({ apply, configuration }) =>
				apply({ ...configuration, seed: 1 + Math.floor(Math.random() * 9999) }, "reseed-renderer"),
			resume: ({ options }) => options.resume(),
			"show-controls": ({ options }) => options.showControls(),
		},
		capabilities: [
			"configure",
			"undo",
			"redo",
			"copy-config",
			"reset-configuration",
			"clear-renderer",
			"reseed-renderer",
			"randomize",
			"pause",
			"resume",
			"show-controls",
			"hide-controls",
			"create-artifact",
		],
		defaults,
		id: "rhizome",
		normalize,
		schema,
	});

	global.SUPERMEGA_INSTRUMENT_ADAPTERS["rhizome"] = Object.freeze({
		PATTERNS: Object.freeze([...PATTERNS]),
		PRINT_SIZES: Object.freeze([...PRINT_SIZES]),
		create(options) {
			if (!options || typeof options.nextVariant !== "function") throw new TypeError("The Rhizome adapter requires a nextVariant callback.");
			if (typeof options.createArtifact !== "function") throw new TypeError("The Rhizome adapter requires a createArtifact callback.");
			if (typeof options.clear !== "function") throw new TypeError("The Rhizome adapter requires a clear callback.");
			return core.createAdapter(definition, options);
		},
		defaults: Object.freeze(normalize(defaults)),
		// The shell settles a preset through this before deciding whether it is
		// pressed, and before a link may name it.
		normalize,
		presets: Object.freeze(presets),
		schema: Object.freeze(schema),
		theme: Object.freeze(theme),
	});
})(window);
