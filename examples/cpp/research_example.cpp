// AeroTUI — programmatic research example (C++17).
//
// Drives the AeroTUI CLI to:
//   1. get single-point data for a model,
//   2. generate a polar and write it to a file,
//   3. explore many configurations concurrently (with a work estimate).
//
// The response shape is fixed and small, so JSON fields are pulled out with a
// tiny scanner rather than a full parser (for real work, add a JSON library).
//
// Build & run:
//   c++ -O2 -std=c++17 research_example.cpp -o research_example && ./research_example
//   # from a source checkout (no installed binary):
//   AEROTUI="bun run src/cli/index.ts" c++ -O2 -std=c++17 examples/cpp/research_example.cpp -o /tmp/re && /tmp/re
#include <algorithm>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <future>
#include <stdexcept>
#include <string>
#include <vector>

// `aerotui` once installed; override with $AEROTUI for a checkout.
static std::string aerotui() {
	const char *v = std::getenv("AEROTUI");
	return (v && *v) ? v : "aerotui";
}

// Run `<aerotui> '<args>' --json` via the shell; return stdout.
static std::string run(const std::vector<std::string> &args) {
	std::string cmd = aerotui();
	for (const auto &a : args) cmd += " '" + a + "'"; // args here are single-quote-safe
	cmd += " --json";
	FILE *fp = popen(cmd.c_str(), "r");
	if (!fp) throw std::runtime_error("popen failed");
	std::string out;
	char buf[4096];
	size_t r;
	while ((r = fread(buf, 1, sizeof buf, fp)) > 0) out.append(buf, r);
	if (pclose(fp) != 0) throw std::runtime_error("aerotui exited non-zero");
	return out;
}

// --- Minimal JSON scalar scanners (response shape is fixed; not a real parser) ---
static double jnum(const std::string &j, const std::string &key) {
	auto p = j.find("\"" + key + "\":");
	if (p == std::string::npos) return 0.0;
	return std::strtod(j.c_str() + p + key.size() + 3, nullptr); // skip "key":
}
static std::string jstr(const std::string &j, const std::string &key) {
	auto p = j.find("\"" + key + "\":");
	if (p == std::string::npos) return "";
	p += key.size() + 3; // skip "key":
	while (p < j.size() && (j[p] == ' ' || j[p] == '\t' || j[p] == '\n' || j[p] == '\r')) p++;
	if (p >= j.size() || j[p] != '"') return "";
	p++; // skip opening quote
	return j.substr(p, j.find('"', p) - p);
}
static int jcount(const std::string &j, const std::string &needle) {
	int c = 0;
	for (size_t p = j.find(needle); p != std::string::npos; p = j.find(needle, p + needle.size())) c++;
	return c;
}

// 1. Single-point data for a model.
static void single_analysis() {
	auto j = run({"analyze", "NACA 2412", "-a", "5", "-r", "1e6"});
	double cl = jnum(j, "CL"), cd = jnum(j, "CD");
	std::printf("NACA 2412 @ a=5, Re=1e6 -> CL=%.3f CD=%.4f L/D=%.1f  (source: %s)\n",
	            cl, cd, cl / cd, jstr(j, "source").c_str());
}

// 2. A polar (alpha sweep), written to a JSON file.
static void polar_to_file(const std::string &airfoil, const std::string &out) {
	// Negative option values must use `=` (--alpha-start=-4).
	auto j = run({"polar", airfoil, "-r", "1e6",
	              "--alpha-start=-4", "--alpha-end", "14", "--alpha-step", "1"});
	std::ofstream(out) << j;
	std::printf("%s: %d points -> %s\n", airfoil.c_str(), jcount(j, "\"CL\":"), out.c_str());
}

struct Row { std::string airfoil; double re, lod; };

// 3. Explore airfoil x Reynolds combinations concurrently, with an estimate.
static void concurrent_sweep(const std::vector<std::string> &airfoils,
                             const std::vector<double> &reynolds) {
	struct Cfg { std::string af; double re; };
	std::vector<Cfg> configs;
	for (const auto &af : airfoils) for (double re : reynolds) configs.push_back({af, re});
	unsigned hw = std::thread::hardware_concurrency();
	if (!hw) hw = 4;
	unsigned workers = std::min<unsigned>(hw, configs.size());
	// analytical engine is ~ms/point; for XFOIL use ~0.2 s/point in the estimate.
	double est = configs.size() * 0.005 / workers;
	std::printf("\nExploring %zu configs on %u workers (~%.2fs est)...\n",
	            configs.size(), workers, est);

	auto t0 = std::chrono::steady_clock::now();
	std::vector<Row> rows;
	for (size_t i = 0; i < configs.size(); i += workers) { // run in waves of `workers`
		std::vector<std::future<Row>> batch;
		for (size_t k = i; k < configs.size() && k < i + workers; k++) {
			batch.push_back(std::async(std::launch::async, [c = configs[k]]() -> Row {
				try {
					char rebuf[32];
					std::snprintf(rebuf, sizeof rebuf, "%g", c.re);
					auto j = run({"analyze", c.af, "-a", "6", "-r", rebuf});
					double cd = jnum(j, "CD");
					return cd != 0 ? Row{c.af, c.re, jnum(j, "CL") / cd} : Row{"", 0, -1};
				} catch (...) {
					return Row{"", 0, -1}; // a bad config shouldn't sink the sweep
				}
			}));
		}
		for (auto &f : batch) {
			Row r = f.get();
			if (!r.airfoil.empty()) rows.push_back(r);
		}
	}
	std::sort(rows.begin(), rows.end(), [](const Row &a, const Row &b) { return a.lod > b.lod; });
	double secs = std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count();
	std::printf("done in %.2fs. Best L/D:\n", secs);
	for (size_t i = 0; i < rows.size() && i < 3; i++)
		std::printf("  %-12s Re=%.0e  L/D=%.1f\n", rows[i].airfoil.c_str(), rows[i].re, rows[i].lod);
}

int main() {
	try {
		single_analysis();
		// NACA airfoils are generated; named airfoils (clark-y, …) resolve from the
		// embedded database — mix them freely.
		polar_to_file("NACA 2412", "naca2412_polar.json");
		concurrent_sweep({"NACA 0012", "NACA 2412", "clark-y", "NACA 4412"}, {5e5, 1e6, 3e6});
	} catch (const std::exception &e) {
		std::fprintf(stderr, "error: %s\n", e.what());
		std::fprintf(stderr, "is `aerotui` installed? For a source checkout:\n"
		                     "  AEROTUI='bun run src/cli/index.ts' ./research_example\n");
		return 1;
	}
	return 0;
}
