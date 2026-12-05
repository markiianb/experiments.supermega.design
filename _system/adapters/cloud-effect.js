(function cloudEffectInstrumentAdapter(global) {
	"use strict";

	const core = global.SUPERMEGA_INSTRUMENT_ADAPTERS.core;
	const aspects = ["4:1", "2:1", "16:9", "3:2", "1:1", "4:5", "9:16"];
	const resolutions = [256, 384, 512, 768, 1024];

	// Defaults are the red-wind cut as tuned in June 2026: a hard horizontal jet
	// along the floor that hits the right wall, climbs it and returns along the
	// ceiling as one big box vortex, red on white.
	const defaults = {
		amount: 0.9,
		aspect: "2:1",
		buoyancy: 0,
		curl: 4,
		direction: 0,
		emitter: { x: 0, y: 0 },
		gain: 1,
		ground: "#ffffff",
		iterations: 24,
		lifetime: 0.9925,
		momentum: 0.99955,
		radius: 0.09,
		resolution: 768,
		smoke: "#f61515",
		speed: 1,
		stir: true,
		stirForce: 1,
		strength: 1.15,
	};

	const pct = { digits: 0, scale: 100 };
	const schema = {
		id: "supermega.instrument.configuration/cloud-effect/v1",
		name: "Cloud Effect",
		version: 1,
		// The engine paints its own ground (Colour section), so Setup offers no
		// background switch to fight it.
		canvas: { aspects, background: null, budget: 600000, height: 1080, renderScale: 1, width: 2160 },
		timeline: { duration: 10, loop: true },
		randomise: false,
		sections: [
			{ id: "wind", open: true, title: "Wind" },
			{ id: "emitter", open: true, title: "Emitter" },
			{ id: "fluid", open: true, title: "Fluid" },
			{ id: "colour", open: true, title: "Colour" },
			{ id: "cursor", meta: { field: "stir" }, open: false, title: "Cursor" },
			{ id: "frame", meta: { field: "aspect" }, open: false, title: "Frame" },
		],
		presets: {
			"red wind": { amount: 0.9, buoyancy: 0, curl: 4, direction: 0, emitter: { x: 0, y: 0 }, iterations: 24, lifetime: 0.9925, momentum: 0.99955, radius: 0.09, strength: 1.15 },
			clouds: { amount: 0.9, buoyancy: 0, curl: 12, direction: -1.5, emitter: { x: 0, y: 0 }, ground: "#f61515", iterations: 16, lifetime: 0.991, momentum: 0.9992, radius: 0.12, smoke: "#ffffff", strength: 0.3 },
			plume: { amount: 0.14, buoyancy: 40, curl: 24, direction: 90, emitter: { x: 0.5, y: 0.02 }, ground: "#050505", iterations: 24, lifetime: 0.986, momentum: 0.996, radius: 0.006, smoke: "#f4f2f1", strength: 0.12 },
			storm: { amount: 0.22, buoyancy: 0, curl: 40, direction: 6, emitter: { x: 0, y: 0.4 }, iterations: 32, lifetime: 0.984, momentum: 0.999, radius: 0.03, strength: 0.6 },
			drip: { amount: 0.12, buoyancy: -80, curl: 34, direction: -90, emitter: { x: 0.5, y: 0.92 }, iterations: 22, lifetime: 0.99, momentum: 0.997, radius: 0.003, strength: 0.05 },
		},
		theme: {
			red: { ground: "#ffffff", smoke: "#f61515" },
			sky: { ground: "#f61515", smoke: "#ffffff" },
			mist: { ground: "#d9d9d6", smoke: "#ffffff" },
			night: { ground: "#050505", smoke: "#f4f2f1" },
		},
		actions: [
			{ capability: "clear-renderer", hint: "Empty the field and let the wind fill it again; every setting stays", id: "cloud-clear", key: "c", label: "Clear", section: "fluid" },
		],
		fields: {
			strength: { type: "number", label: "Strength", section: "wind", minimum: 0, maximum: 3, step: 0.01, unit: "×", format: { digits: 2 }, hint: "Wind speed at the emitter; 1.15 is the jet that reaches the far wall." },
			direction: { type: "number", kind: "angle", label: "Direction", section: "wind", minimum: -180, maximum: 180, step: 0.5, unit: "°", hint: "0° blows right, 90° up." },
			buoyancy: { type: "number", label: "Buoyancy", section: "wind", minimum: -200, maximum: 200, step: 1, hint: "Dense smoke rises above 0 and sinks below it." },
			emitter: { type: "vector", kind: "vector", label: "Position", section: "emitter", minimum: 0, maximum: 1, step: 0.01, hint: "Where the wind starts; 0, 0 is the bottom-left corner." },
			radius: { type: "number", label: "Size", section: "emitter", minimum: 0.002, maximum: 0.3, step: 0.001, format: { digits: 3 }, hint: "Width of the emitter's puff." },
			amount: { type: "number", label: "Amount", section: "emitter", minimum: 0, maximum: 1.5, step: 0.01, format: pct, unit: "%", hint: "Smoke added each frame." },
			curl: { type: "number", label: "Curl", section: "fluid", minimum: 0, maximum: 60, step: 0.5, hint: "Vorticity: low makes one big vortex, high makes small swirls." },
			lifetime: { type: "number", label: "Lifetime", section: "fluid", minimum: 0.95, maximum: 0.999, step: 0.0005, format: { digits: 4 }, hint: "How long smoke lingers before it fades." },
			momentum: { type: "number", label: "Momentum", section: "fluid", minimum: 0.98, maximum: 0.9999, step: 0.00005, format: { digits: 5 }, hint: "How long motion keeps going." },
			iterations: { type: "number", label: "Pressure steps", section: "fluid", minimum: 4, maximum: 60, step: 1, hint: "More steps give cleaner large-scale flow." },
			resolution: { type: "enum", label: "Resolution", section: "fluid", choices: resolutions, unit: " px", workload: true, hint: "Long edge of the simulation grid." },
			speed: { type: "number", label: "Speed", section: "fluid", minimum: 0, maximum: 3, step: 0.05, unit: "×", format: { digits: 2 } },
			smoke: { type: "color", label: "Smoke", section: "colour" },
			ground: { type: "color", label: "Ground", section: "colour" },
			gain: { type: "number", label: "Density", section: "colour", minimum: 0.2, maximum: 3, step: 0.05, format: { digits: 2 }, hint: "How quickly thin smoke reaches full colour." },
			stir: { type: "boolean", label: "Stir", section: "cursor", hint: "Moving the cursor pushes the air." },
			stirForce: { type: "number", label: "Force", section: "cursor", minimum: 0.1, maximum: 4, step: 0.05, unit: "×", format: { digits: 2 }, visibleWhen: { equals: true, target: "stir" } },
			aspect: { type: "enum", kind: "choiceGrid", label: "Aspect", section: "frame", choices: aspects },
		},
	};

	const number = (value, fallback, lo, hi) => {
		const n = Number(value);
		return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
	};
	const toggle = (value, fallback) => {
		if (typeof value === "boolean") return value;
		if (value === "true" || value === "on" || value === 1) return true;
		if (value === "false" || value === "off" || value === 0) return false;
		return fallback;
	};
	const color = (value, fallback) => (typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value.trim()) ? value.trim().toLowerCase() : fallback);
	const choice = (value, list, fallback) => (list.includes(value) ? value : fallback);
	const point = (value, fallback) => {
		const v = value && typeof value === "object" ? value : fallback;
		const x = Array.isArray(v) ? v[0] : v.x;
		const y = Array.isArray(v) ? v[1] : v.y;
		return { x: number(x, fallback.x, 0, 1), y: number(y, fallback.y, 0, 1) };
	};

	function normalize(input) {
		input = input || {};
		const resolution = Number(input.resolution);
		return {
			amount: number(input.amount, defaults.amount, 0, 1.5),
			aspect: choice(input.aspect, aspects, defaults.aspect),
			buoyancy: number(input.buoyancy, defaults.buoyancy, -200, 200),
			curl: number(input.curl, defaults.curl, 0, 60),
			direction: number(input.direction, defaults.direction, -180, 180),
			emitter: point(input.emitter, defaults.emitter),
			gain: number(input.gain, defaults.gain, 0.2, 3),
			ground: color(input.ground, defaults.ground),
			iterations: Math.round(number(input.iterations, defaults.iterations, 4, 60)),
			lifetime: number(input.lifetime, defaults.lifetime, 0.95, 0.999),
			momentum: number(input.momentum, defaults.momentum, 0.98, 0.9999),
			radius: number(input.radius, defaults.radius, 0.002, 0.3),
			resolution: resolutions.includes(resolution) ? resolution : defaults.resolution,
			smoke: color(input.smoke, defaults.smoke),
			speed: number(input.speed, defaults.speed, 0, 3),
			stir: toggle(input.stir, defaults.stir),
			stirForce: number(input.stirForce, defaults.stirForce, 0.1, 4),
			strength: number(input.strength, defaults.strength, 0, 3),
		};
	}

	const definition = Object.freeze({
		// A composition survives a reload; a shared link still beats it.
		persist: true,
		actions: {
			"clear-renderer": ({ options }) => options.clearRenderer(),
			"create-artifact": ({ options, payload }) => options.createArtifact({
				longEdge: payload && Number.isFinite(Number(payload.longEdge)) ? Number(payload.longEdge) : undefined,
			}),
			"hide-controls": ({ options }) => options.hideControls(),
			pause: ({ options }) => options.pause(),
			resume: ({ options }) => options.resume(),
			"show-controls": ({ options }) => options.showControls(),
		},
		afterReset: ({ options }) => {
			if (typeof options.clearRenderer === "function") options.clearRenderer();
		},
		capabilities: [
			"configure",
			"undo",
			"redo",
			"copy-config",
			"reset-configuration",
			"clear-renderer",
			"pause",
			"resume",
			"show-controls",
			"hide-controls",
			"create-artifact",
		],
		defaults,
		id: "cloud-effect",
		normalize,
		schema,
	});

	global.SUPERMEGA_INSTRUMENT_ADAPTERS.cloudEffect = Object.freeze({
		create(options) {
			if (!options || typeof options.createArtifact !== "function" || typeof options.clearRenderer !== "function") {
				throw new TypeError("The Cloud Effect adapter requires createArtifact and clearRenderer callbacks.");
			}
			return core.createAdapter(definition, options);
		},
		aspects: Object.freeze([...aspects]),
		defaults: Object.freeze(normalize(defaults)),
		// The shell settles a preset through this before deciding whether it is
		// pressed, and before a link may name it.
		normalize,
		schema: Object.freeze(schema),
	});
})(window);
