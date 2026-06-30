/**
 * Shared bibliography for the Learn course. Claims in the content cite these by
 * id so students can chase the primary sources.
 */

import type { Source } from "../types";

export const SOURCES: Record<string, Source> = {
	anderson_fundamentals: {
		id: "anderson_fundamentals",
		authors: "Anderson, J. D.",
		title: "Fundamentals of Aerodynamics",
		publisher: "McGraw-Hill",
		year: 2017,
		locator: "6th ed.",
	},
	anderson_history: {
		id: "anderson_history",
		authors: "Anderson, J. D.",
		title: "A History of Aerodynamics",
		publisher: "Cambridge University Press",
		year: 1997,
	},
	batchelor: {
		id: "batchelor",
		authors: "Batchelor, G. K.",
		title: "An Introduction to Fluid Dynamics",
		publisher: "Cambridge University Press",
		year: 1967,
	},
	babinsky: {
		id: "babinsky",
		authors: "Babinsky, H.",
		title: "How do wings work?",
		publisher: "Physics Education 38(6), Cambridge",
		year: 2003,
		url: "https://doi.org/10.1088/0031-9120/38/6/001",
	},
	nasa_lift: {
		id: "nasa_lift",
		authors: "NASA Glenn Research Center",
		title: "Beginner's Guide to Aeronautics — Lift",
		publisher: "NASA GRC",
		url: "https://www.grc.nasa.gov/www/k-12/airplane/lift1.html",
	},
	drela_xfoil: {
		id: "drela_xfoil",
		authors: "Drela, M.",
		title: "XFOIL: An Analysis and Design System for Low Reynolds Number Airfoils",
		publisher: "Springer, Low Reynolds Number Aerodynamics",
		year: 1989,
	},
	drela_flight: {
		id: "drela_flight",
		authors: "Drela, M.",
		title: "Flight Vehicle Aerodynamics",
		publisher: "MIT Press",
		year: 2014,
	},
	schlichting: {
		id: "schlichting",
		authors: "Schlichting, H. & Gersten, K.",
		title: "Boundary-Layer Theory",
		publisher: "Springer",
		year: 2017,
		locator: "9th ed.",
	},
	prandtl_1904: {
		id: "prandtl_1904",
		authors: "Prandtl, L.",
		title: "Über Flüssigkeitsbewegung bei sehr kleiner Reibung",
		publisher: "3rd Intl. Math. Congress, Heidelberg",
		year: 1904,
	},
	hairer_ode: {
		id: "hairer_ode",
		authors: "Hairer, E., Nørsett, S. P. & Wanner, G.",
		title: "Solving Ordinary Differential Equations I: Nonstiff Problems",
		publisher: "Springer",
		year: 1993,
	},
	versteeg_cfd: {
		id: "versteeg_cfd",
		authors: "Versteeg, H. K. & Malalasekera, W.",
		title: "An Introduction to Computational Fluid Dynamics: The Finite Volume Method",
		publisher: "Pearson",
		year: 2007,
	},
	nasa_ns: {
		id: "nasa_ns",
		authors: "NASA Glenn Research Center",
		title: "Beginner's Guide to Aeronautics — Navier-Stokes Equations",
		publisher: "NASA GRC",
		url: "https://www.grc.nasa.gov/www/k-12/airplane/nseqs.html",
	},
	wiki_ns_clay: {
		id: "wiki_ns_clay",
		authors: "Wikipedia contributors",
		title: "Navier–Stokes existence and smoothness",
		publisher: "Wikipedia (CC BY-SA 4.0)",
		url: "https://en.wikipedia.org/wiki/Navier%E2%80%93Stokes_existence_and_smoothness",
	},
	wiki_dns: {
		id: "wiki_dns",
		authors: "Wikipedia contributors",
		title: "Direct numerical simulation",
		publisher: "Wikipedia (CC BY-SA 4.0)",
		url: "https://en.wikipedia.org/wiki/Direct_numerical_simulation",
	},
	mit_16100: {
		id: "mit_16100",
		authors: "Drela, M. & Darmofal, D.",
		title: "16.100 Aerodynamics (lecture notes)",
		publisher: "MIT OpenCourseWare (CC BY-NC-SA 4.0)",
		year: 2005,
		url: "https://ocw.mit.edu/courses/16-100-aerodynamics-fall-2005/",
	},
	wiki_bl: {
		id: "wiki_bl",
		authors: "Wikipedia contributors",
		title: "Boundary layer",
		publisher: "Wikipedia (CC BY-SA 4.0)",
		url: "https://en.wikipedia.org/wiki/Boundary_layer",
	},
	wiki_rk: {
		id: "wiki_rk",
		authors: "Wikipedia contributors",
		title: "Runge–Kutta methods",
		publisher: "Wikipedia (CC BY-SA 4.0)",
		url: "https://en.wikipedia.org/wiki/Runge%E2%80%93Kutta_methods",
	},
};
