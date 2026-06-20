/*
 * AeroTUI — programmatic research example (Java).
 *
 * Drives the AeroTUI CLI to:
 *   1. get single-point data for a model,
 *   2. generate a polar and write it to a file,
 *   3. explore many configurations concurrently (with a work estimate).
 *
 * The response shape is fixed and small, so JSON fields are pulled out with a
 * tiny scanner rather than a full parser (for real work, add a JSON library).
 *
 * Run (JDK 11+, single-file source mode):
 *   java ResearchExample.java
 *   # from a source checkout (no installed binary):
 *   AEROTUI="bun run src/cli/index.ts" java examples/java/ResearchExample.java
 */
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class ResearchExample {

    // `aerotui` once installed; override with $AEROTUI for a checkout.
    static String[] aerotui() {
        String v = System.getenv("AEROTUI");
        return (v != null && !v.isBlank()) ? v.trim().split("\\s+") : new String[] {"aerotui"};
    }

    /** Spawn `aerotui <args> --json` and return stdout. */
    static String run(String... args) throws Exception {
        List<String> cmd = new ArrayList<>(Arrays.asList(aerotui()));
        cmd.addAll(Arrays.asList(args));
        cmd.add("--json");
        Process p = new ProcessBuilder(cmd).start();
        String out = new String(p.getInputStream().readAllBytes());
        String err = new String(p.getErrorStream().readAllBytes());
        if (p.waitFor() != 0) throw new RuntimeException(err.strip());
        return out;
    }

    // --- Minimal JSON scalar scanners (response shape is fixed; not a real parser) ---
    static double number(String json, String key) {
        Matcher m = Pattern.compile("\"" + key + "\":\\s*(-?[0-9.eE+]+)").matcher(json);
        return m.find() ? Double.parseDouble(m.group(1)) : 0.0;
    }
    static String string(String json, String key) {
        Matcher m = Pattern.compile("\"" + key + "\":\\s*\"([^\"]*)\"").matcher(json);
        return m.find() ? m.group(1) : "";
    }
    static int count(String json, String needle) {
        int n = 0, i = 0;
        while ((i = json.indexOf(needle, i)) >= 0) { n++; i += needle.length(); }
        return n;
    }

    /** 1. Single-point data for a model. */
    static void singleAnalysis() throws Exception {
        String j = run("analyze", "NACA 2412", "-a", "5", "-r", "1e6");
        double cl = number(j, "CL"), cd = number(j, "CD");
        System.out.printf("NACA 2412 @ a=5, Re=1e6 -> CL=%.3f CD=%.4f L/D=%.1f  (source: %s)%n",
                cl, cd, cl / cd, string(j, "source"));
    }

    /** 2. A polar (alpha sweep), written to a JSON file. */
    static void polarToFile(String airfoil, String out) throws Exception {
        // Negative option values must use `=` (--alpha-start=-4).
        String j = run("polar", airfoil, "-r", "1e6",
                "--alpha-start=-4", "--alpha-end", "14", "--alpha-step", "1");
        Files.writeString(Path.of(out), j);
        System.out.printf("%s: %d points -> %s%n", airfoil, count(j, "\"CL\":"), out); // 1 "CL" per point
    }

    record Row(String airfoil, double re, double lod) {}

    /** 3. Explore airfoil x Reynolds combinations concurrently, with an estimate. */
    static void concurrentSweep(String[] airfoils, double[] reynolds) throws Exception {
        record Cfg(String af, double re) {}
        List<Cfg> configs = new ArrayList<>();
        for (String af : airfoils) for (double re : reynolds) configs.add(new Cfg(af, re));
        int workers = Math.min(configs.size(), Runtime.getRuntime().availableProcessors());
        // analytical engine is ~ms/point; for XFOIL use ~0.2 s/point in the estimate.
        double est = configs.size() * 0.005 / workers;
        System.out.printf("%nExploring %d configs on %d workers (~%.2fs est)...%n",
                configs.size(), workers, est);

        long t0 = System.nanoTime();
        ExecutorService pool = Executors.newFixedThreadPool(workers);
        List<Future<Row>> futures = new ArrayList<>();
        for (Cfg c : configs) {
            futures.add(pool.submit(() -> {
                try {
                    String j = run("analyze", c.af(), "-a", "6", "-r",
                            String.format(Locale.ROOT, "%.0f", c.re()));
                    double cd = number(j, "CD");
                    return cd != 0 ? new Row(c.af(), c.re(), number(j, "CL") / cd) : null;
                } catch (Exception e) {
                    return null; // a config the engine can't handle shouldn't sink the sweep
                }
            }));
        }
        List<Row> rows = new ArrayList<>();
        for (Future<Row> f : futures) {
            Row r = f.get();
            if (r != null) rows.add(r);
        }
        pool.shutdown();
        rows.sort((a, b) -> Double.compare(b.lod(), a.lod()));
        System.out.printf("done in %.2fs. Best L/D:%n", (System.nanoTime() - t0) / 1e9);
        rows.stream().limit(3).forEach(r ->
                System.out.printf("  %-12s Re=%.0e  L/D=%.1f%n", r.airfoil(), r.re(), r.lod()));
    }

    public static void main(String[] args) {
        Locale.setDefault(Locale.ROOT); // stable "." decimals regardless of system locale
        try {
            singleAnalysis();
            // NACA airfoils are generated; named airfoils (clark-y, …) resolve from
            // the embedded database — mix them freely.
            polarToFile("NACA 2412", "naca2412_polar.json");
            concurrentSweep(
                    new String[] {"NACA 0012", "NACA 2412", "clark-y", "NACA 4412"},
                    new double[] {5e5, 1e6, 3e6});
        } catch (Exception e) {
            System.err.println("error: " + e.getMessage());
            System.err.println("is `aerotui` installed? For a source checkout:\n"
                    + "  AEROTUI='bun run src/cli/index.ts' java ResearchExample.java");
            System.exit(1);
        }
    }
}
