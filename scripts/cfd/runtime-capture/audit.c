#define _GNU_SOURCE
#include <link.h>
#include <asm/unistd.h>
#include <stdint.h>

#if !defined(__linux__) || !defined(__x86_64__)
#error This diagnostic observer supports Linux x86-64 only.
#endif

/* Notification transport only: no file descriptors, allocation, libc, or
 * symbol interposition. Each callback owns its buffer until the syscall
 * returns. An external supervisor copies it while this thread is stopped.
 * Without that supervisor getpid ignores the extra arguments. A tag is not
 * authentication; these callbacks alone cannot prove loaded-file identity.
 */
enum { MAX_PATH = 4096, MAX_EVENT = 8448 };
#define NOTIFICATION_TAG 0x4145524f54554931ULL
struct event { char bytes[MAX_EVENT]; size_t used; int overflow; };

static void character(struct event *event, char value) {
    if (event->used < MAX_EVENT) event->bytes[event->used++] = value;
    else event->overflow = 1;
}
static void text(struct event *event, const char *value) {
    for (size_t i = 0; value[i]; i++) character(event, value[i]);
}
static void number(struct event *event, uint64_t value) {
    char digits[20]; unsigned int count = 0;
    do { digits[count++] = (char)('0' + value % 10); value /= 10; } while (value);
    while (count) character(event, digits[--count]);
}
static void field(struct event *event, uint64_t value) {
    character(event, '\t'); number(event, value);
}
static void notify(struct event *event) {
    if (event->overflow) {
        event->used = 0; event->overflow = 0; text(event, "ERROR\tevent-limit");
    }
    long result;
    __asm__ volatile("syscall" : "=a"(result) : "a"(__NR_getpid),
        "D"(NOTIFICATION_TAG), "S"(event->bytes), "d"(event->used) : "rcx", "r11", "memory");
    (void)result;
}

unsigned int la_version(unsigned int version) {
    struct event event; event.used = 0; event.overflow = 0;
    text(&event, "VERSION"); field(&event, version); notify(&event);
    return version >= LAV_CURRENT ? LAV_CURRENT : 0;
}
unsigned int la_objopen(struct link_map *map, Lmid_t namespace_id, uintptr_t *cookie) {
    struct event event; event.used = 0; event.overflow = 0;
    *cookie = (uintptr_t)map;
    text(&event, "OPEN"); field(&event, *cookie); field(&event, map->l_addr);
    field(&event, (uintptr_t)map->l_ld); field(&event, (uint64_t)namespace_id);
    character(&event, '\t');
    static const char digits[] = "0123456789abcdef";
    size_t i = 0;
    if (map->l_name) {
        while (i < MAX_PATH && map->l_name[i]) {
            unsigned char value = (unsigned char)map->l_name[i++];
            character(&event, digits[value >> 4]); character(&event, digits[value & 15]);
        }
    }
    if (i == MAX_PATH) event.overflow = 1;
    notify(&event);
    return 0;
}
void la_preinit(uintptr_t *cookie) {
    struct event event; event.used = 0; event.overflow = 0;
    text(&event, "PREINIT"); field(&event, *cookie); notify(&event);
}
unsigned int la_objclose(uintptr_t *cookie) {
    struct event event; event.used = 0; event.overflow = 0;
    text(&event, "CLOSE"); field(&event, *cookie); notify(&event);
    return 0;
}
__attribute__((destructor)) static void finish_observer(void) {
    struct event event; event.used = 0; event.overflow = 0;
    text(&event, "END"); notify(&event);
}
