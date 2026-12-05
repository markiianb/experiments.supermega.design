(function lineFieldsInstrumentAdapter(global) {
	"use strict";

	const core = global.SUPERMEGA_INSTRUMENT_ADAPTERS.core;
	const SHAPES = ["cube", "pyramid", "octahedron", "sphere", "column", "torus", "mark"];
	const FRAMES = ["stage", "1:1", "16:9", "9:16", "4:5"];

	// Defaults are the Signal cut: SUPERMEGA red on ink. The field numbers are
	// the ones measured from the EigenCloud cube in the 2026-06 study (density,
	// hollowness, edge strokes, the vertical share); motion is loop-safe by
	// construction — `spin` is whole turns per `loop`.
	const defaults = {
		// compose
		shape: "cube",
		// the mark: a flat SVG path (M x y L x y … Z per outline); "" is the
		// SUPERMEGA mark the engine carries. `depth` is its extrusion.
		mark: "",
		depth: 0.35,
		ground: "#0a0a0a",
		ink: "#f61515",
		glowColor: "#ffd9d4",
		seed: 7,
		// field
		density: 2600,
		hollow: 3.4,
		edges: 26,
		length: 1,
		width: 1,
		upright: 0.68,
		size: 0.5,
		// light
		glow: 0.9,
		spread: 0.45,
		brightness: 1,
		// motion
		loop: 12,
		spin: 1,
		wobble: 0.12,
		breath: 0.6,
		drift: 0,
		react: 0.6,
		// view
		tilt: -28,
		turn: 35,
		zoom: 1,
		frame: "stage",
	};

	/* The six cuts: colour compositions from the site's palette — paper #FCFBF8,
	   red #F61515, ink #0A0A0A — and Study, the measured EigenCloud blue. A cut
	   patches three colours and nothing else, so it is a preset the shell presses
	   by comparing those three with the live configuration. Randomise picks only
	   from these: a roll never invents a colour. */
	const CUTS = {
		signal: { ground: "#0a0a0a", ink: "#f61515", glowColor: "#ffd9d4" },
		ink: { ground: "#0a0a0a", ink: "#6b6b6b", glowColor: "#fcfbf8" },
		paper: { ground: "#fcfbf8", ink: "#2b2b2b", glowColor: "#000000" },
		print: { ground: "#fcfbf8", ink: "#f61515", glowColor: "#b80e0e" },
		poster: { ground: "#f61515", ink: "#ffb3ad", glowColor: "#fcfbf8" },
		study: { ground: "#000000", ink: "#2a4ec8", glowColor: "#cfe0ff" },
	};

	const pct = { digits: 0, scale: 100 };
	const num = (label, section, minimum, maximum, step, extra) => ({ type: "number", label, section, group: section, minimum, maximum, step, ...extra });
	const int = (label, section, minimum, maximum, extra) => ({ type: "integer", label, section, group: section, minimum, maximum, step: 1, ...extra });
	const col = (label, section, extra) => ({ type: "color", label, section, group: section, ...extra });
	const onMark = { equals: "mark", target: "shape" };

	// Schema v2: the same fields and defaults as v1, now carrying what the
	// hand-written panel used to hold — sections, kinds, units, hints, the cuts as
	// presets, actions, a canvas and a timeline. The page authors no panel.
	const schema = {
		id: "supermega.instrument.configuration/eigen-line-fields/v3",
		name: "Line Fields",
		version: 3,
		// The engine paints its own ground (a field), so Setup offers no
		// background switch to fight it. No `aspects`: the tool's own `frame`
		// field is its aspect, and the page turns it into the artboard's size.
		canvas: { background: null, budget: 12000, height: 900, renderScale: 1, width: 1600 },
		timeline: { duration: 12, loop: true },
		sections: [
			{ id: "compose", meta: { field: "shape" }, open: true, title: "Compose" },
			{ id: "field", meta: { field: "density" }, open: true, title: "Field" },
			{ id: "light", open: true, title: "Light" },
			{ id: "motion", meta: { field: "loop" }, open: true, title: "Motion" },
			{ id: "view", meta: { field: "frame" }, open: true, title: "View" },
			{ id: "formats", open: false, title: "More formats" },
		],
		presets: JSON.parse(JSON.stringify(CUTS)),
		actions: [
			{ capability: "randomize", hint: "A new picture: the shape, one of the six cuts, the field, the light, the motion and a pose. The frame and the loop stay.", id: "line-randomise", key: "v", label: "Randomise", section: "compose" },
			{ capability: "reseed-renderer", field: "seed", hint: "Re-deal every stroke; every authored value stays", id: "line-reseed", key: "r", label: "Reseed" },
			{ hook: "line.resetView", hint: "Zoom 1× and centre the shape; nothing else changes (or double-click the stage)", id: "line-reset-view", key: "0", label: "Reset view", section: "view" },
			{ capability: "download", hint: "One loop as a looping GIF, 640 px wide, up to 12 fps", id: "line-gif", label: "GIF loop", payload: { format: "gif" }, section: "formats" },
			{ capability: "download", hint: "One standalone HTML file: the engine and this setup, ready to drop into a page", id: "line-html", label: "HTML page", payload: { format: "html" }, section: "formats" },
		],
		fields: {
			shape: { type: "enum", kind: "choiceGrid", label: "Shape", section: "compose", group: "compose", columns: 3, choices: SHAPES, hint: "Keys 1–7. Mark extrudes the SUPERMEGA mark; drop any SVG on the stage to extrude it instead." },
			mark: { type: "string", kind: "text", label: "Mark path", section: "compose", group: "compose", maxLength: 60000, visibleWhen: onMark, hint: "A flat M/L/Z path; empty is the SUPERMEGA mark. Drop an SVG on the stage to fill it." },
			depth: num("Depth", "compose", 0.05, 1.5, 0.01, { format: pct, unit: "%", visibleWhen: onMark, hint: "How deep the mark is extruded, as a share of its width" }),
			seed: int("Seed", "compose", 1, 9999),
			density: int("Density", "field", 400, 8000, { step: 100, workload: true, hint: "Strokes in the volume" }),
			hollow: num("Hollow", "field", 0.5, 8, 0.1, { format: { digits: 1 }, hint: "How fast the volume empties away from the skin; 3.4 measures the cube" }),
			edges: int("Edges", "field", 0, 60, { hint: "Bright strokes per edge or rim" }),
			upright: num("Upright", "field", 0, 1, 0.01, { format: pct, unit: "%", hint: "Share of strokes that stand upright; the rest run across the solids or along the round surfaces" }),
			length: num("Length", "field", 0.3, 3, 0.05, { format: { digits: 2 }, unit: "×", hint: "Stroke length" }),
			width: num("Width", "field", 0.5, 4, 0.05, { format: { digits: 2 }, unit: " px", hint: "Stroke width in artboard pixels; exports keep the proportion" }),
			size: num("Size", "field", 0.15, 1.2, 0.01, { format: pct, unit: "%", hint: "The shape's height as a share of the frame" }),
			glow: num("Glow", "light", 0, 2.5, 0.01, { format: { digits: 2 } }),
			spread: num("Spread", "light", 0, 1, 0.01, { format: pct, unit: "%", hint: "How far the glow reaches" }),
			brightness: num("Brightness", "light", 0.2, 3, 0.01, { format: { digits: 2 }, unit: "×" }),
			ink: col("Ink", "light", { hint: "The stroke colour; dark ink on a light ground paints, light ink on a dark ground glows" }),
			glowColor: col("Glow colour", "light", { hint: "The brightest strokes reach this colour" }),
			ground: col("Ground", "light"),
			loop: num("Loop", "motion", 2, 30, 0.5, { format: { digits: 1 }, unit: " s", hint: "Seconds per loop; the video and the GIF record exactly one" }),
			spin: int("Spin", "motion", -3, 3, { unit: " turns", hint: "Whole turns per loop, so the loop closes" }),
			wobble: num("Wobble", "motion", 0, 0.5, 0.01, { format: { digits: 2 }, hint: "A slow nod, once per loop" }),
			breath: num("Breath", "motion", 0, 3, 0.05, { format: { digits: 2 }, hint: "Strokes flicker in brightness, twice per loop, each on its own phase" }),
			drift: num("Drift", "motion", 0, 1, 0.01, { format: pct, unit: "%", hint: "Strokes slide along their own direction, once per loop" }),
			react: num("Cursor", "motion", 0, 1.5, 0.01, { format: { digits: 2 }, hint: "How much the pointer orbits the shape and brightens the strokes under it" }),
			frame: { type: "enum", kind: "choiceGrid", label: "Frame", section: "view", group: "view", choices: FRAMES, options: [
				{ label: "Stage", value: "stage" }, { label: "1:1", value: "1:1" }, { label: "16:9", value: "16:9" }, { label: "9:16", value: "9:16" }, { label: "4:5", value: "4:5" },
			], hint: "Stage fills the window; an aspect frames the artboard. Exports, the video and the GIF take this frame." },
			tilt: num("Tilt", "view", -90, 90, 1, { format: { digits: 0 }, unit: "°" }),
			turn: num("Turn", "view", -180, 180, 1, { format: { digits: 0 }, unit: "°", wrap: true }),
			zoom: num("Zoom", "view", 0.2, 8, 0.01, { format: { digits: 2 }, unit: "×", hint: "The camera, not the stage: the stage zooms with ⌘-wheel" }),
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
	function colour(value, fallback) {
		if (typeof value !== "string") return fallback;
		const text = value.trim().toLowerCase();
		const short = /^#?([0-9a-f]{3})$/u.exec(text);
		if (short) { const [r, g, b] = short[1].split(""); return `#${r}${r}${g}${g}${b}${b}`; }
		const long = /^#?([0-9a-f]{6})$/u.exec(text);
		return long ? `#${long[1]}` : fallback;
	}

	// The mark is a flat path: only M/L/Z and numbers may pass, so a pasted
	// <svg> document or a script cannot ride into the configuration. An empty
	// string is the default mark, not an error.
	function flatPath(value, fallback, max) {
		if (typeof value !== "string") return fallback;
		const text = value.replace(/[\r\n\t]+/g, " ").trim().slice(0, max);
		return /^[MLZmlz0-9 .,\-eE]*$/u.test(text) ? text : fallback;
	}

	function normalize(input) {
		input = input || {};
		const out = {};
		for (const [name, field] of Object.entries(schema.fields)) {
			const fallback = defaults[name];
			if (field.type === "number") out[name] = number(input[name], fallback, field.minimum, field.maximum);
			else if (field.type === "integer") out[name] = integer(input[name], fallback, field.minimum, field.maximum);
			else if (field.type === "color") out[name] = colour(input[name], fallback);
			else if (field.type === "string") out[name] = flatPath(input[name], fallback, field.maxLength);
			else out[name] = pick(input[name], field.choices, fallback);
		}
		return out;
	}

	/* ---------- the composer ----------
	   One roll for the whole picture: a shape, one of the six cuts, the field,
	   the light, the motion, and a pose that suits the shape. Brightness is
	   budgeted against density and stroke length so a dense roll never blows out
	   to white. Frame and loop stay the person's. Pure: `random` is injected. */
	function luminance(hex) {
		const n = parseInt(String(hex).replace("#", ""), 16);
		const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
		return 0.2126 * r + 0.7152 * g + 0.0722 * b;
	}
	function composeVariant(random) {
		const rnd = typeof random === "function" ? random : Math.random;
		const span = (lo, hi, places = 2) => Number((lo + rnd() * (hi - lo)).toFixed(places));
		const one = (list) => list[Math.min(list.length - 1, Math.floor(rnd() * list.length))];
		const shape = one(SHAPES);
		const cut = CUTS[one(Object.keys(CUTS))];
		const smooth = ["sphere", "column", "torus"].includes(shape);
		const paint = luminance(cut.ink) < luminance(cut.ground);
		const density = Math.round(span(1200, 5000, 0) / 100) * 100;
		const length = span(0.6, 1.6);
		// a bright ground has little headroom for glow: budget it down by its luminance
		const budget = Math.sqrt(2600 / density) / Math.sqrt(length) * (paint ? 0.85 : 1 - luminance(cut.ground) * 1.6);
		const pose = shape === "mark" ? { tilt: Math.round(span(-12, 12, 0)), turn: Math.round(span(-18, 18, 0)) }
			: { tilt: Math.round(span(-50, 20, 0)), turn: Math.round(span(-60, 60, 0)) };
		return {
			shape, ...cut,
			seed: 1 + Math.floor(rnd() * 9999),
			density,
			hollow: smooth ? span(2, 6, 1) : span(2.5, 6.5, 1),
			edges: Math.round(span(0, 50, 0)),
			length,
			upright: span(0.2, 0.95),
			size: span(0.4, 0.6),
			glow: span(0.4, 1.2),
			spread: span(0.2, 0.8),
			brightness: Number(Math.min(1.6, Math.max(0.5, budget * span(0.8, 1.15))).toFixed(2)),
			spin: one([-2, -1, 1, 1, 2]),
			wobble: span(0, 0.3),
			breath: span(0.2, 1.4),
			drift: rnd() < 0.4 ? span(0.1, 0.6) : 0,
			...pose,
		};
	}

	const definition = Object.freeze({
		// A composition survives a reload; a shared link still beats it.
		persist: true,
		actions: {
			"create-artifact": ({ options, payload }) => options.createArtifact(payload && payload.format === "html" ? "html" : "png", payload || {}),
			// GIF and HTML are files the shell's Export section does not write; the
			// format rides in the payload, and saving is the page's human gesture.
			download: ({ options, payload }) => {
				if (typeof options.download !== "function") throw new Error("This page offers no download.");
				return options.download(payload && payload.format === "html" ? "html" : "gif");
			},
			"hide-controls": ({ options }) => options.hideControls(),
			pause: ({ options }) => options.pause(),
			randomize: ({ apply, configuration, options }) => apply({
				...configuration,
				...(typeof options.nextVariant === "function" ? options.nextVariant() : composeVariant(options.random)),
			}, "randomize"),
			// Reseed re-deals every stroke; every authored value stays.
			"reseed-renderer": ({ apply, configuration }) =>
				apply({ ...configuration, seed: 1 + Math.floor(Math.random() * 9999) }, "reseed-renderer"),
			resume: ({ options }) => options.resume(),
			"show-controls": ({ options }) => options.showControls(),
		},
		capabilities: [
			"configure",
			"copy-config",
			"reset-configuration",
			"reseed-renderer",
			"randomize",
			"pause",
			"resume",
			"show-controls",
			"hide-controls",
			"create-artifact",
			"download",
		],
		defaults,
		id: "eigen-line-fields",
		normalize,
		schema,
	});

	global.SUPERMEGA_INSTRUMENT_ADAPTERS.eigenLineFields = Object.freeze({
		CUTS: Object.freeze(JSON.parse(JSON.stringify(CUTS))),
		FRAMES: Object.freeze(FRAMES.slice()),
		SHAPES: Object.freeze(SHAPES.slice()),
		composeVariant,
		create(options) {
			if (!options || typeof options.createArtifact !== "function") {
				throw new TypeError("The Line Fields adapter requires a createArtifact callback.");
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
