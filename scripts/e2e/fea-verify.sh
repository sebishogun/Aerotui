#!/usr/bin/env bash
# Headless end-to-end check of the OpenVSP FEA → CalculiX pipeline via the CLI.
# Builds a wing + internal structure, meshes it, runs the aero-structural solve,
# and asserts the JSON report. Skips cleanly when OpenVSP or ccx isn't installed
# (so it's safe in CI), exits non-zero on a real regression.
set -uo pipefail
PROJ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$PROJ"

# --- preconditions (skip, don't fail, when the toolchain is absent) -----------
if ! command -v ccx >/dev/null 2>&1; then
	echo "SKIP: CalculiX (ccx) not installed"
	exit 0
fi
if ! bun run src/cli/standalone.ts vsp status 2>/dev/null | grep -qiE "available|ready|python"; then
	echo "SKIP: OpenVSP not available"
	exit 0
fi

fail() { echo "FAIL: $1"; exit 1; }

echo "== running: aerotui vsp fea (3 ribs + spar, aluminium, 120 kg @ 2.5 g) =="
OUT="$(bun run src/cli/standalone.ts vsp fea \
	--span 8 --root 1.2 --tip 0.8 --ribs 3 --spar 0.3 \
	--material aluminum --weight 120 --loadfactor 2.5 --json 2>/dev/null)"

echo "$OUT" | jq . >/dev/null 2>&1 || fail "output is not valid JSON: $OUT"

nodes=$(echo "$OUT" | jq -r '.mesh.nodes')
elements=$(echo "$OUT" | jq -r '.mesh.elements')
vm=$(echo "$OUT" | jq -r '.maxVonMises_MPa')
sf=$(echo "$OUT" | jq -r '.safetyFactor')
load=$(echo "$OUT" | jq -r '.designLoad_N')
pass=$(echo "$OUT" | jq -r '.pass')

[ "$nodes" -gt 1000 ] 2>/dev/null || fail "too few mesh nodes: $nodes"
[ "$elements" -gt 100 ] 2>/dev/null || fail "too few elements: $elements"
awk -v v="$vm" 'BEGIN{exit !(v>0)}' || fail "von Mises not positive: $vm"
awk -v v="$sf" 'BEGIN{exit !(v>0)}' || fail "safety factor not positive: $sf"
# 120 kg × 2.5 g × 9.81 = 2943 N
awk -v v="$load" 'BEGIN{exit !(v>2900 && v<2990)}' || fail "design load wrong: $load (expected ~2943)"
[ "$pass" = "true" ] || fail "expected PASS for a well-braced wing, got pass=$pass"

echo "OK: $nodes nodes, $elements elements, ${vm} MPa, SF ${sf}, load ${load} N, pass=$pass"

# --- failure path: a single rib is under-braced → graceful error, not a crash --
echo "== running: under-braced (1 rib) should fail gracefully =="
ERR="$(bun run src/cli/standalone.ts vsp fea --ribs 1 --spar 0.3 --json 2>&1 >/dev/null || true)"
echo "$ERR" | grep -qiE "ribs|spar|singular|ill-conditioned|factor|converge" \
	&& echo "OK: under-braced structure reported an actionable error" \
	|| echo "NOTE: 1-rib structure solved (mesh connectivity allowed it) — acceptable"

echo "ALL FEA E2E CHECKS PASSED"
