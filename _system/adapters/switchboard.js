(function switchboardInstrumentAdapter(global) {
	"use strict";

	const core = global.SUPERMEGA_INSTRUMENT_ADAPTERS.core;
	const MARKS = ["rect", "square", "dot", "ring", "cross", "bar", "chip", "tick"];
	const WIRINGS = ["all", "near", "knn", "chain", "hub", "gabriel"];
	const MOTIONS = ["orbit", "wander", "flock", "relax", "orrery", "lissajous", "lattice", "stream"];
	const ROUTES = ["direct", "step", "elbow", "arc"];
	const WEIGHTS = ["even", "random", "short", "long", "depth", "motion"];
	const DITHERS = ["flat", "bayer2", "bayer4", "bayer8", "noise", "scan"];
	const BOUNDS = ["free", "bounce", "wrap", "gather"];
	const CURSORS = ["off", "attract", "repel", "lift"];
	const RENDERS = ["bit", "tone"];
	const SWIRLS = ["same", "mixed"];
	const CLOSED_FORM = ["orbit", "orrery", "lissajous"];

	// The defaults are the teardown's own numbers, in field units with the
	// field 150 tall: 20 marks ~17 x 9, every pair wired, one speed of 60
	// units/second, a 4-unit pixel, ordered dither. See
	// 50-Website/Research/Arena-Sys-1-Graph-Loop-Teardown.md.
	const defaults = {
		// compose
		mark: "rect",
		nodes: 20,
		size: 1,
		variance: 0.5,
		seed: 12,
		ground: "#c8c8c8",
		ink: "#0a0a0a",
		// wiring
		wiring: "all",
		reach: 70,
		neighbours: 3,
		hubs: 3,
		span: 2,
		route: "direct",
		bow: 0.5,
		weight: "random",
		spread: 0.75,
		// motion
		motion: "orbit",
		speed: 60,
		curl: 1,
		swirl: "same",
		wander: 0.5,
		cohesion: 0.5,
		separation: 0.6,
		tension: 0.5,
		bounds: "gather",
		loop: 12,
		loopSafe: false,
		// signal
		signal: 0,
		signalRate: 1,
		signalLength: 0.12,
		// grain
		pixel: 4,
		render: "bit",
		dither: "bayer4",
		line: 1,
		invert: false,
		// cursor
		cursor: "attract",
		radius: 60,
		force: 0.35,
	};

	const num = (label, section, minimum, maximum, step, extra) => ({ type: "number", label, section, minimum, maximum, step, ...extra });
	const int = (label, section, minimum, maximum, extra) => ({ type: "integer", label, section, minimum, maximum, step: 1, ...extra });
	const col = (label, section, extra) => ({ type: "color", label, section, ...extra });
	const pct = { digits: 0, scale: 100 };
	const bool = (label, section, extra) => ({ type: "boolean", label, section, ...extra });
	const one = (label, section, choices, extra) => ({ type: "enum", label, section, choices, ...extra });
	// The kit's ToolCondition: one target, one of five predicates. No
	// composition — `all`/`any` would mean extending the kit type first.
	const when = (target, value) => ({ target, equals: value });
	const whenIn = (target, values) => ({ target, oneOf: values });
	const whenOver = (target, value) => ({ target, greaterThan: value });
	const whenNot = (target, value) => ({ target, notEquals: value });

	// Schema v2: sections, kinds, units, hints, presets, a theme, actions, a
	// canvas and a timeline. The shell plans the whole panel from this; the page
	// authors no row.
	const schema = {
		id: "supermega.instrument.configuration/switchboard/v1",
		name: "Switchboard",
		version: 1,
		canvas: { background: null, budget: 900, height: 1080, renderScale: 1, width: 1440 },
		timeline: { duration: 12, loop: true },
		sections: [
			{ id: "compose", meta: { field: "mark" }, open: true, title: "Compose" },
			{ id: "wiring", open: true, title: "Wiring" },
			{ id: "motion", open: true, title: "Motion" },
			{ id: "signal", open: false, title: "Signal" },
			{ id: "grain", open: false, title: "Grain" },
			{ id: "cursor", open: false, title: "Cursor" },
		],
		theme: {
			grey: { ground: "#c8c8c8", ink: "#0a0a0a" },
			paper: { ground: "#fcfbf8", ink: "#0a0a0a" },
			ink: { ground: "#0a0a0a", ink: "#fcfbf8" },
			signal: { ground: "#fcfbf8", ink: "#f61515" },
			blueprint: { ground: "#10243f", ink: "#cfe3ff" },
			terminal: { ground: "#0a0a0a", ink: "#34c759" },
			poster: { ground: "#f61515", ink: "#fcfbf8" },
		},
		// Seven boards. Each one changes the logic, not only the look — which
		// is the whole argument for building this rather than looping a GIF.
		presets: {
			field: { dither: "bayer4", mark: "rect", motion: "orbit", nodes: 20, pixel: 4, route: "direct", spread: 0.75, weight: "random", wiring: "all" },
			circuit: { dither: "flat", mark: "chip", motion: "lattice", neighbours: 3, nodes: 26, pixel: 3, route: "step", signal: 0.8, spread: 0.2, weight: "even", wiring: "knn" },
			constellation: { dither: "bayer8", mark: "dot", motion: "wander", nodes: 34, pixel: 2, reach: 52, render: "tone", route: "direct", spread: 0.9, weight: "short", wiring: "near" },
			diagram: { dither: "flat", mark: "rect", motion: "relax", nodes: 16, pixel: 2, route: "elbow", spread: 0.25, weight: "even", wiring: "gabriel" },
			swarm: { bounds: "gather", cohesion: 0.8, dither: "noise", mark: "tick", motion: "flock", neighbours: 2, nodes: 44, pixel: 3, separation: 0.45, signal: 0.3, size: 1.2, spread: 0.6, weight: "motion", wiring: "knn" },
			orrery: { bow: 0.7, dither: "bayer4", hubs: 2, mark: "ring", motion: "orrery", nodes: 24, pixel: 3, route: "arc", spread: 0.7, weight: "depth", wiring: "hub" },
			weave: { bow: 0.9, dither: "bayer2", mark: "bar", motion: "lissajous", nodes: 18, pixel: 4, route: "arc", spread: 0.85, weight: "long", wiring: "all" },
		},
		actions: [
			{ capability: "randomize", hint: "Roll the board: the logic, the wiring and the grain. The two colours stay", id: "sb-randomise", key: "v", label: "Randomise", section: "compose" },
			{ capability: "reseed-renderer", field: "seed", hint: "Re-deal the marks; every rule stays", id: "sb-reseed", key: "r", label: "Reseed" },
		],
		fields: {
			mark: one("Mark", "compose", MARKS, { kind: "choiceGrid", hint: "What sits at each node. The reference draws filled rectangles." }),
			nodes: int("Marks", "compose", 3, 60, { workload: true, hint: "How many marks are on the board. Wires grow with the square of this under the all rule." }),
			size: num("Size", "compose", 0.2, 3, 0.05, { format: { digits: 2 }, unit: "×", hint: "Mark size against the reference's 15 × 9 units." }),
			variance: num("Variance", "compose", 0, 1, 0.01, { format: pct, unit: "%", hint: "How far each mark's size strays from the rest." }),
			seed: int("Seed", "compose", 1, 9999, { kind: "seed", hint: "Deals the marks and their curves; every rule stays." }),
			ground: col("Ground", "compose", { hint: "The field behind the marks." }),
			ink: col("Ink", "compose", { hint: "Marks and wires. One bit: every pixel is ground or ink." }),

			wiring: one("Rule", "wiring", WIRINGS, { kind: "choiceGrid", hint: "Which pairs get a wire: every pair, near ones, nearest k, a chain, hubs, or the Gabriel graph." }),
			reach: num("Reach", "wiring", 10, 220, 1, { unit: " u", visibleWhen: when("wiring", "near"), hint: "Pairs closer than this are wired. The field is 150 units tall." }),
			neighbours: int("Neighbours", "wiring", 1, 8, { visibleWhen: when("wiring", "knn"), hint: "Each mark wires to this many of its nearest." }),
			hubs: int("Hubs", "wiring", 1, 6, { visibleWhen: when("wiring", "hub"), hint: "How many marks every other mark wires to." }),
			span: num("Span", "wiring", 0.1, 2, 0.05, { format: { digits: 2 }, unit: "×", hint: "Longest wire allowed, as a share of the field's diagonal. 2 is no limit." }),
			route: one("Route", "wiring", ROUTES, { kind: "segments", hint: "How a wire travels: straight, stepped, an elbow, or an arc." }),
			bow: num("Bow", "wiring", -1, 1, 0.05, { format: { digits: 2 }, visibleWhen: when("route", "arc"), hint: "How far an arc bends, and to which side." }),
			weight: one("Weight", "wiring", WEIGHTS, { kind: "choiceGrid", hint: "What makes one wire solid and another stipple." }),
			spread: num("Spread", "wiring", 0, 1, 0.01, { format: pct, unit: "%", hint: "How far the weakest wire falls toward stipple. 0 draws every wire solid." }),

			motion: one("Logic", "motion", MOTIONS, { kind: "choiceGrid", hint: "How the marks move. Orbit is the reference: one speed, each on its own curve." }),
			speed: num("Speed", "motion", 0, 200, 1, { unit: " u/s", hint: "Units a second, for every mark. The reference runs at 60." }),
			curl: num("Curl", "motion", 0.1, 3, 0.05, { format: { digits: 2 }, unit: "×", visibleWhen: when("motion", "orbit"), hint: "How tightly each orbit turns." }),
			swirl: one("Swirl", "motion", SWIRLS, { kind: "segments", visibleWhen: whenIn("motion", ["orbit", "orrery"]), hint: "Every mark turns the same way, or each picks its own." }),
			wander: num("Wander", "motion", 0, 2, 0.05, { format: { digits: 2 }, visibleWhen: when("motion", "wander"), hint: "How hard the heading drifts." }),
			cohesion: num("Cohesion", "motion", 0, 1, 0.01, { format: pct, unit: "%", visibleWhen: when("motion", "flock"), hint: "Pull toward the flock's middle." }),
			separation: num("Separation", "motion", 0, 1, 0.01, { format: pct, unit: "%", visibleWhen: when("motion", "flock"), hint: "Push away from crowded neighbours." }),
			tension: num("Tension", "motion", 0, 1, 0.01, { format: pct, unit: "%", visibleWhen: when("motion", "relax"), hint: "How hard each wire pulls toward its rest length." }),
			bounds: one("Bounds", "motion", BOUNDS, { kind: "segments", visibleWhen: whenIn("motion", ["wander", "flock", "stream"]), hint: "What happens at the edge: nothing, a bounce, a wrap, or a pull home." }),
			loop: num("Loop", "motion", 4, 60, 1, { unit: " s", hint: "Seconds per cycle. The transport and a recording follow it." }),
			loopSafe: bool("Close the loop", "motion", { visibleWhen: whenIn("motion", CLOSED_FORM), hint: "Bend each curve so the board returns to its start at the end of the loop. The reference does not." }),

			signal: num("Strength", "signal", 0, 1, 0.01, { format: pct, unit: "%", hint: "A pulse that runs along each wire. 0 is off." }),
			signalRate: num("Rate", "signal", 0.1, 4, 0.05, { format: { digits: 2 }, unit: "×", visibleWhen: whenOver("signal", 0), hint: "How fast the pulse travels." }),
			signalLength: num("Length", "signal", 0.02, 0.5, 0.01, { format: pct, unit: "%", visibleWhen: whenOver("signal", 0), hint: "Pulse length as a share of its wire." }),

			pixel: int("Pixel", "grain", 1, 10, { unit: " px", hint: "Size of one bit on the artboard. The reference is 4." }),
			render: one("Render", "grain", RENDERS, { kind: "segments", hint: "Bit is two colours and a dither; tone keeps the greys." }),
			dither: one("Dither", "grain", DITHERS, { kind: "choiceGrid", visibleWhen: when("render", "bit"), hint: "How a weak wire turns into stipple." }),
			line: int("Line", "grain", 1, 4, { unit: " px", hint: "Wire thickness in bits." }),
			invert: bool("Invert", "grain", { hint: "Swap ground and ink." }),

			cursor: one("Cursor", "cursor", CURSORS, { kind: "segments", hint: "What the pointer does to the marks near it. It never changes the configuration." }),
			radius: num("Radius", "cursor", 10, 140, 1, { unit: " u", visibleWhen: whenNot("cursor", "off"), hint: "How far the pointer reaches, in field units." }),
			force: num("Force", "cursor", 0, 1, 0.01, { format: pct, unit: "%", visibleWhen: whenNot("cursor", "off"), hint: "How hard it pulls, pushes or lifts." }),
		},
		defaults,
	};

	// null and "" must NOT read as 0: the core JSON-clones every patch, so NaN
	// and Infinity arrive as null; coercing that to 0 would slam a control to
	// its floor instead of ignoring bad input.
	const usableNumber = (value) => value !== null && value !== undefined && value !== "" && typeof value !== "boolean";
	function number(value, fallback, min, max) {
		const parsed = usableNumber(value) ? Number(value) : Number.NaN;
		return Math.min(max, Math.max(min, Number.isFinite(parsed) ? parsed : fallback));
	}
	const integer = (value, fallback, min, max) => Math.round(number(value, fallback, min, max));
	const pick = (value, list, fallback) => (list.includes(value) ? value : fallback);
	const flag = (value, fallback) => (value === undefined || value === null ? fallback : Boolean(value));
	function colour(value, fallback) {
		if (typeof value !== "string") return fallback;
		const text = value.trim().toLowerCase();
		const short = /^#?([0-9a-f]{3})$/u.exec(text);
		if (short) { const [r, g, b] = short[1].split(""); return `#${r}${r}${g}${g}${b}${b}`; }
		const long = /^#?([0-9a-f]{6})$/u.exec(text);
		return long ? `#${long[1]}` : fallback;
	}

	function normalize(input) {
		const out = {};
		const source = input && typeof input === "object" ? input : {};
		for (const [name, field] of Object.entries(schema.fields)) {
			const fallback = defaults[name];
			if (field.type === "number") out[name] = number(source[name], fallback, field.minimum, field.maximum);
			else if (field.type === "integer") out[name] = integer(source[name], fallback, field.minimum, field.maximum);
			else if (field.type === "color") out[name] = colour(source[name], fallback);
			else if (field.type === "boolean") out[name] = flag(source[name], fallback);
			else out[name] = pick(source[name], field.choices, fallback);
		}
		return out;
	}

	const definition = Object.freeze({
		persist: true,
		actions: {
			"create-artifact": ({ options, payload }) => options.createArtifact(payload && payload.format === "html" ? "html" : "png", payload || {}),
			"hide-controls": ({ options }) => options.hideControls(),
			pause: ({ options }) => options.pause(),
			// Randomise re-rolls the board — the logic, the wiring, the grain.
			// The two colours stay the user's decision.
			randomize: ({ apply, configuration, options }) => apply({ ...configuration, ...options.nextVariant() }, "randomize"),
			// Reseed re-deals the same board: new marks, same rules.
			"reseed-renderer": ({ apply, configuration }) =>
				apply({ ...configuration, seed: 1 + Math.floor(Math.random() * 9999) }, "reseed-renderer"),
			resume: ({ options }) => options.resume(),
			"show-controls": ({ options }) => options.showControls(),
		},
		// `undo` and `redo` route through adapter-core's own patch history, the
		// same two the shell's chrome buttons and ⌘Z call.
		capabilities: [
			"configure",
			"undo",
			"redo",
			"copy-config",
			"reset-configuration",
			"reseed-renderer",
			"randomize",
			"pause",
			"resume",
			"show-controls",
			"hide-controls",
			"create-artifact",
		],
		defaults,
		id: "switchboard",
		normalize,
		schema,
	});

	global.SUPERMEGA_INSTRUMENT_ADAPTERS.switchboard = Object.freeze({
		BOUNDS: Object.freeze(BOUNDS.slice()),
		CURSORS: Object.freeze(CURSORS.slice()),
		DITHERS: Object.freeze(DITHERS.slice()),
		MARKS: Object.freeze(MARKS.slice()),
		MOTIONS: Object.freeze(MOTIONS.slice()),
		RENDERS: Object.freeze(RENDERS.slice()),
		ROUTES: Object.freeze(ROUTES.slice()),
		WEIGHTS: Object.freeze(WEIGHTS.slice()),
		WIRINGS: Object.freeze(WIRINGS.slice()),
		create(options) {
			if (!options || typeof options.nextVariant !== "function") {
				throw new TypeError("The Switchboard adapter requires a nextVariant callback.");
			}
			if (typeof options.createArtifact !== "function") {
				throw new TypeError("The Switchboard adapter requires a createArtifact callback.");
			}
			return core.createAdapter(definition, options);
		},
		defaults: Object.freeze(normalize(defaults)),
		// The shell settles a preset through this before deciding whether it is
		// pressed, and before a link may name it.
		normalize,
		schema: Object.freeze(schema),
	});
})(window);
