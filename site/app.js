(() => {
	const AIRFOILS = {
		"2412": { name: "NACA 2412", m: 0.02, p: 0.4, t: 0.12, alpha0: -2.1, cd0: 0.0056, cm0: -0.052, stall: 13.5 },
		"0012": { name: "NACA 0012", m: 0.0, p: 0.0, t: 0.12, alpha0: 0.0, cd0: 0.0053, cm0: 0.0, stall: 12.5 },
		"4415": { name: "NACA 4415", m: 0.04, p: 0.4, t: 0.15, alpha0: -4.1, cd0: 0.0064, cm0: -0.092, stall: 14.0 },
		"6409": { name: "NACA 6409", m: 0.06, p: 0.4, t: 0.09, alpha0: -6.0, cd0: 0.0069, cm0: -0.135, stall: 12.0 },
	};

	const SCREENSHOTS = {
		vsp: {
			src: "./screenshots/vsp-3d-solid.png",
			title: "OpenVSP 3D — solid-shaded sailplane geometry rendered in-terminal",
			alt: "OpenVSP 3D solid-shaded sailplane geometry rendered inside AeroTUI",
			caption:
				"Rotate 3D OpenVSP models in place, toggle wireframe/solid shading, and launch VSPAERO sweeps or CalculiX FEA without leaving the terminal.",
		},
		cfd: {
			src: "./screenshots/cfd-field-streamlines-glyphs.png",
			title: "OpenFOAM CFD (experimental) — flow-plane pressure, velocity glyphs & streamlines",
			alt: "OpenFOAM steady RANS pressure field with velocity glyphs and streamlines in AeroTUI",
			caption:
				"In-terminal flow field visualization for OpenFOAM steady RANS runs with editable conditions, streamlines, and velocity glyphs (experimental / diagnostic-only).",
		},
		airfoils: {
			src: "./screenshots/airfoils-browser-kitty.png",
			title: "Airfoils Browser — 1,500+ UIUC airfoils with live Kitty graphics preview",
			alt: "AeroTUI Airfoils tab showing UIUC airfoil search and live Kitty graphics preview",
			caption:
				"Fuzzy-search over 1,500 UIUC airfoils with instant thickness/camber metadata and live Kitty/Sixel contour previews.",
		},
		design: {
			src: "./screenshots/design-gdes-preview.png",
			title: "Design Tab — interactive GDES geometry editing with baseline overlay",
			alt: "AeroTUI Design tab showing GDES flap deflection and overlaid airfoil geometry",
			caption:
				"Scale thickness and camber, deflect flaps, adjust TE gap or LE radius, and compare baseline vs. modified outlines with git-versioned history.",
		},
		command: {
			src: "./screenshots/command-mode-palette.png",
			title: "Command Mode (:) — searchable command palette with inline airfoil preview",
			alt: "AeroTUI command mode palette with live inline Kitty preview",
			caption:
				"Press : anywhere to run commands, jump tabs, switch engines, or export polars to Excel, CSV, matplotlib Python scripts, or XFOIL .plr files.",
		},
		help: {
			src: "./screenshots/help-overlay-navigation.png",
			title: "Contextual Help (?) — vim keybindings organized by active tab",
			alt: "AeroTUI help overlay listing vim navigation keybindings",
			caption:
				"Press ? for context-sensitive keybindings, i for the active panel guide, :start for guided exercises, or Shift+L for the 21-module Learn course.",
		},
	};

	let currentKey = "2412";
	let alphaDeg = 5.0;
	let phase = 0;

	const canvas = document.getElementById("airfoil-canvas");
	const ctx = canvas ? canvas.getContext("2d") : null;
	const slider = document.getElementById("alpha-slider");
	const alphaReadout = document.getElementById("alpha-readout");
	const canvasCaption = document.getElementById("canvas-caption");
	const statusAirfoil = document.getElementById("status-airfoil");
	const metricCl = document.getElementById("metric-cl");
	const metricCd = document.getElementById("metric-cd");
	const metricCm = document.getElementById("metric-cm");
	const metricLd = document.getElementById("metric-ld");
	const metricRegime = document.getElementById("metric-regime");

	function nacaCoords(m, p, t, n) {
		const upper = [];
		const lower = [];
		for (let i = 0; i <= n; i++) {
			const beta = (Math.PI * i) / n;
			const x = 0.5 * (1 - Math.cos(beta));
			const yt =
				5 *
				t *
				(0.2969 * Math.sqrt(x) -
					0.126 * x -
					0.3516 * x * x +
					0.2843 * x * x * x -
					0.1015 * x * x * x * x);
			let yc = 0;
			let dyc = 0;
			if (m > 0 && p > 0) {
				if (x < p) {
					yc = (m / (p * p)) * (2 * p * x - x * x);
					dyc = ((2 * m) / (p * p)) * (p - x);
				} else {
					yc = (m / ((1 - p) * (1 - p))) * (1 - 2 * p + 2 * p * x - x * x);
					dyc = ((2 * m) / ((1 - p) * (1 - p))) * (p - x);
				}
			}
			const theta = Math.atan(dyc);
			upper.push([x - yt * Math.sin(theta), yc + yt * Math.cos(theta)]);
			lower.push([x + yt * Math.sin(theta), yc - yt * Math.cos(theta)]);
		}
		return { upper, lower };
	}

	function estimateAero(af, alpha) {
		const aEff = alpha - af.alpha0;
		const aRad = (aEff * Math.PI) / 180;
		let cl = 2 * Math.PI * 0.96 * aRad;
		let regime = "Attached";
		let stallPenalty = 0;
		if (alpha > af.stall - 2.0) {
			const excess = alpha - (af.stall - 2.0);
			stallPenalty = 0.012 * excess * excess;
			cl = cl - 0.08 * excess * excess;
			regime = alpha >= af.stall ? "Stall onset" : "Trailing sep.";
		}
		const cd = af.cd0 + 0.0055 * cl * cl + stallPenalty;
		const cm = af.cm0 - 0.004 * (alpha - 2);
		const ld = cl / cd;
		return { cl, cd, cm, ld, regime };
	}

	function updateTelemetry() {
		const af = AIRFOILS[currentKey];
		const est = estimateAero(af, alphaDeg);
		const sign = alphaDeg >= 0 ? "+" : "";
		if (alphaReadout) alphaReadout.textContent = `${sign}${alphaDeg.toFixed(1)}\u00b0`;
		if (canvasCaption) canvasCaption.textContent = `${af.name} \u00b7 Re = 1.0\u00d710\u2076 \u00b7 M = 0.00 \u00b7 \u03b1 = ${sign}${alphaDeg.toFixed(1)}\u00b0`;
		if (statusAirfoil) statusAirfoil.textContent = `[airfoils] \u00b7 ${af.name}`;
		if (metricCl) metricCl.textContent = est.cl.toFixed(3);
		if (metricCd) metricCd.textContent = est.cd.toFixed(4);
		if (metricCm) metricCm.textContent = est.cm.toFixed(3);
		if (metricLd) metricLd.textContent = est.ld.toFixed(1);
		if (metricRegime) {
			metricRegime.textContent = est.regime;
			metricRegime.className = est.regime === "Attached" ? "val-green" : "val-amber";
		}
	}

	function drawFrame() {
		if (!ctx || !canvas) return;
		const af = AIRFOILS[currentKey];
		const est = estimateAero(af, alphaDeg);
		const w = canvas.width;
		const h = canvas.height;

		ctx.clearRect(0, 0, w, h);
		ctx.fillStyle = "#050811";
		ctx.fillRect(0, 0, w, h);

		// Subtle engineering grid
		ctx.strokeStyle = "rgba(94, 175, 255, 0.08)";
		ctx.lineWidth = 1;
		for (let gx = 40; gx < w; gx += 40) {
			ctx.beginPath();
			ctx.moveTo(gx, 0);
			ctx.lineTo(gx, h);
			ctx.stroke();
		}
		for (let gy = 40; gy < h; gy += 40) {
			ctx.beginPath();
			ctx.moveTo(0, gy);
			ctx.lineTo(w, gy);
			ctx.stroke();
		}

		// Chord reference dashed line
		const cx = w * 0.44;
		const cy = h * 0.52;
		const chordPx = w * 0.48;
		const rot = (alphaDeg * Math.PI) / 180;

		// Animated potential-like streamlines around the pitching airfoil
		const streamCount = 11;
		const circulation = est.cl * 18;
		for (let s = 0; s < streamCount; s++) {
			const y0 = (h / (streamCount + 1)) * (s + 1);
			const distNorm = (y0 - cy) / (h * 0.5);
			const isNear = Math.abs(distNorm) < 0.35;
			ctx.beginPath();
			ctx.strokeStyle = isNear ? "rgba(94, 175, 255, 0.52)" : "rgba(94, 175, 255, 0.22)";
			ctx.lineWidth = isNear ? 1.4 : 1.0;

			for (let px = 0; px <= w; px += 8) {
				const dx = (px - cx) / (chordPx * 0.55);
				const dy = (y0 - cy) / (chordPx * 0.38);
				const r2 = dx * dx + dy * dy + 0.32;
				// Upwash ahead, downwash behind + thickness displacement
				const deflect = (circulation * Math.exp(-0.45 * dx * dx)) / (1 + Math.abs(dy) * 1.4);
				const downwash = px > cx ? (circulation * 0.55 * (1 - Math.exp(-(px - cx) / 140))) / (1 + Math.abs(dy)) : 0;
				const bodyPush = ((dy >= 0 ? 1 : -1) * af.t * 145 * Math.exp(-dx * dx * 1.1)) / (r2 + 0.45);
				const y = y0 - deflect * 0.42 + downwash * 0.65 + bodyPush;
				if (px === 0) ctx.moveTo(px, y);
				else ctx.lineTo(px, y);
			}
			ctx.stroke();

			// Moving flow pulse along streamline
			const pulseX = ((phase * 140 + s * 67) % (w + 40)) - 20;
			const pdx = (pulseX - cx) / (chordPx * 0.55);
			const pdy = (y0 - cy) / (chordPx * 0.38);
			const pr2 = pdx * pdx + pdy * pdy + 0.32;
			const pDeflect = (circulation * Math.exp(-0.45 * pdx * pdx)) / (1 + Math.abs(pdy) * 1.4);
			const pDownwash = pulseX > cx ? (circulation * 0.55 * (1 - Math.exp(-(pulseX - cx) / 140))) / (1 + Math.abs(pdy)) : 0;
			const pBodyPush = ((pdy >= 0 ? 1 : -1) * af.t * 145 * Math.exp(-pdx * pdx * 1.1)) / (pr2 + 0.45);
			const pulseY = y0 - pDeflect * 0.42 + pDownwash * 0.65 + pBodyPush;
			ctx.fillStyle = isNear ? "rgba(94, 175, 255, 0.9)" : "rgba(94, 175, 255, 0.45)";
			ctx.fillRect(pulseX - 2, pulseY - 1, 5, 2);
		}

		// Transform helper: airfoil coords (x in [0,1], y up) -> rotated canvas
		const toCanvas = (x, y) => {
			const lx = (x - 0.35) * chordPx;
			const ly = -y * chordPx;
			const rx = lx * Math.cos(rot) - ly * Math.sin(rot);
			const ry = lx * Math.sin(rot) + ly * Math.cos(rot);
			return [cx + rx, cy + ry];
		};

		// Chord line
		const [leX, leY] = toCanvas(0, 0);
		const [teX, teY] = toCanvas(1, 0);
		ctx.save();
		ctx.setLineDash([4, 4]);
		ctx.strokeStyle = "rgba(147, 163, 188, 0.35)";
		ctx.lineWidth = 1;
		ctx.beginPath();
		ctx.moveTo(leX, leY);
		ctx.lineTo(teX, teY);
		ctx.stroke();
		ctx.restore();

		// Airfoil section
		const { upper, lower } = nacaCoords(af.m, af.p, af.t, 64);
		ctx.beginPath();
		for (let i = 0; i < upper.length; i++) {
			const [px, py] = toCanvas(upper[i][0], upper[i][1]);
			if (i === 0) ctx.moveTo(px, py);
			else ctx.lineTo(px, py);
		}
		for (let i = lower.length - 1; i >= 0; i--) {
			const [px, py] = toCanvas(lower[i][0], lower[i][1]);
			ctx.lineTo(px, py);
		}
		ctx.closePath();
		ctx.fillStyle = "rgba(46, 232, 138, 0.14)";
		ctx.fill();
		ctx.strokeStyle = "#2ee88a";
		ctx.lineWidth = 2.2;
		ctx.stroke();

		// Corner scale / axis badge matching AeroTUI's scale indicator
		ctx.font = '11px "JetBrains Mono", monospace';
		ctx.fillStyle = "#5eafff";
		ctx.fillText("1:1", 12, 20);
		ctx.fillStyle = "#64748b";
		ctx.fillText("Kitty/Sixel preview", w - 144, 20);
	}

	function selectAirfoil(key) {
		if (!AIRFOILS[key]) return;
		currentKey = key;
		document.querySelectorAll("[data-airfoil]").forEach((el) => {
			const active = el.getAttribute("data-airfoil") === key;
			el.classList.toggle("active", active);
			if (el.getAttribute("role") === "tab") {
				el.setAttribute("aria-selected", String(active));
			}
			const nameEl = el.querySelector(".af-name");
			if (nameEl) {
				nameEl.textContent = `${active ? "\u2666 " : "  "}${AIRFOILS[el.getAttribute("data-airfoil")].name}`;
			}
		});
		updateTelemetry();
		drawFrame();
	}

	function setAlpha(next) {
		alphaDeg = Math.max(-4, Math.min(15, Math.round(next * 2) / 2));
		if (slider) slider.value = String(alphaDeg);
		updateTelemetry();
		drawFrame();
	}

	document.querySelectorAll("[data-airfoil]").forEach((el) => {
		el.addEventListener("click", () => selectAirfoil(el.getAttribute("data-airfoil")));
	});

	if (slider) {
		slider.addEventListener("input", () => setAlpha(Number(slider.value)));
	}
	const decBtn = document.getElementById("alpha-dec");
	const incBtn = document.getElementById("alpha-inc");
	if (decBtn) decBtn.addEventListener("click", () => setAlpha(alphaDeg - 1));
	if (incBtn) incBtn.addEventListener("click", () => setAlpha(alphaDeg + 1));

	document.addEventListener("keydown", (event) => {
		if (event.target && ["INPUT", "TEXTAREA"].includes(event.target.tagName)) return;
		if (event.key === "[") setAlpha(alphaDeg - 0.5);
		else if (event.key === "]") setAlpha(alphaDeg + 0.5);
	});

	// Install tabs
	document.querySelectorAll(".install-tab").forEach((btn) => {
		btn.addEventListener("click", () => {
			const target = btn.getAttribute("data-install");
			document.querySelectorAll(".install-tab").forEach((t) => {
				const isCurrent = t === btn;
				t.classList.toggle("active", isCurrent);
				t.setAttribute("aria-selected", String(isCurrent));
			});
			document.querySelectorAll(".install-pane").forEach((pane) => {
				pane.classList.toggle("active", pane.getAttribute("data-install-pane") === target);
			});
		});
	});

	// Copy buttons
	document.querySelectorAll(".copy-btn").forEach((btn) => {
		btn.addEventListener("click", async () => {
			const id = btn.getAttribute("data-copy");
			const codeEl = id ? document.getElementById(id) : null;
			if (!codeEl) return;
			try {
				await navigator.clipboard.writeText(codeEl.textContent || "");
				btn.textContent = "Copied \u2713";
				btn.classList.add("copied");
				setTimeout(() => {
					btn.textContent = "Copy";
					btn.classList.remove("copied");
				}, 1600);
			} catch {
				btn.textContent = "Select text";
			}
		});
	});

	// Screenshot gallery tabs
	const galleryImg = document.getElementById("gallery-img");
	const galleryTitle = document.getElementById("gallery-title");
	const galleryCaption = document.getElementById("gallery-caption");
	document.querySelectorAll(".gallery-tab").forEach((btn) => {
		btn.addEventListener("click", () => {
			const key = btn.getAttribute("data-shot");
			const shot = key ? SCREENSHOTS[key] : null;
			if (!shot) return;
			document.querySelectorAll(".gallery-tab").forEach((t) => {
				const active = t === btn;
				t.classList.toggle("active", active);
				t.setAttribute("aria-selected", String(active));
			});
			if (galleryImg) {
				galleryImg.src = shot.src;
				galleryImg.alt = shot.alt;
			}
			if (galleryTitle) galleryTitle.textContent = shot.title;
			if (galleryCaption) galleryCaption.textContent = shot.caption;
		});
	});

	// Animation loop (honors prefers-reduced-motion)
	updateTelemetry();
	drawFrame();
	const reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
	if (!reducedMotion && ctx) {
		let lastTs = 0;
		const tick = (ts) => {
			if (!lastTs) lastTs = ts;
			const dt = Math.min(0.05, (ts - lastTs) / 1000);
			lastTs = ts;
			phase += dt;
			drawFrame();
			window.requestAnimationFrame(tick);
		};
		window.requestAnimationFrame(tick);
	}
})();
