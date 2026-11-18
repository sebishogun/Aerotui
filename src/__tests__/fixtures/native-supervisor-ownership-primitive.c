/* MIT. Test-only completion wrapper; it never reports trace failure early. */
#include "native-supervisor-ownership-faults.h"
#define main ownership_fault_main
#include "../../../native/xfoil-supervisor/main.c"
#undef main
#undef open
#undef read
#undef close
#undef syscall
int main(int argc, char **argv) {
    int result = ownership_fault_main(argc, argv);
    int trace_result = ownership_trace_finish(result);
    return result ? result : trace_result ? 71 : 0;
}
