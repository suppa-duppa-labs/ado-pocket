#include <stdint.h>
#include <string.h>

int32_t pocket_start(void) { return -1; }
void pocket_send(uint64_t a, const uint8_t *b, uint64_t c, const uint8_t *d, uint64_t e, const uint8_t *f, uint64_t g, const uint8_t *h, uint64_t i, const uint8_t *j, uint64_t k, const uint8_t *l, uint64_t m) {
    (void)a, (void)b, (void)c, (void)d, (void)e, (void)f, (void)g, (void)h, (void)i, (void)j, (void)k, (void)l, (void)m;
}
void pocket_cancel(uint64_t a) { (void)a; }
int32_t pocket_next(uint64_t *a, uint32_t *b, int32_t *c, uint64_t *d) { (void)a, (void)b, (void)c, (void)d; return 0; }
void pocket_take(uint8_t *a, uint64_t b) { (void)a, (void)b; }
void pocket_stream(const uint8_t *a, uint64_t b, const uint8_t *c, uint64_t d) { (void)a, (void)b, (void)c, (void)d; }
void pocket_listen_stop(void) {}
int32_t pocket_listen(const uint8_t *a, uint64_t b, const uint8_t *c, uint64_t d) { (void)a, (void)b, (void)c, (void)d; return 0; }
int32_t pocket_random(uint8_t *out, uint64_t len) { memset(out, 0, len); return 0; }
int32_t pocket_dark(void) { return 1; }
int32_t pocket_still(void) { return 0; }
int32_t pocket_image(const uint8_t *a, uint64_t b, uint32_t c, uint32_t *d, uint32_t *e) { (void)a, (void)b, (void)c, (void)d, (void)e; return 0; }
int32_t pocket_frame(const uint8_t *a, uint64_t b, uint32_t c, uint32_t *d, uint32_t *e, uint32_t *f) { (void)a, (void)b, (void)c, (void)d, (void)e, (void)f; return 0; }
void pocket_pixels(uint8_t *a, uint64_t b) { (void)a, (void)b; }
void pocket_drag_areas(float a, float b, float c, float d, float e) { (void)a, (void)b, (void)c, (void)d, (void)e; }
int32_t pocket_info(const uint8_t *a, uint64_t b, uint8_t *c, uint64_t d) { (void)a, (void)b, (void)c, (void)d; return 0; }
void pocket_update(const uint8_t *a, uint64_t b, const uint8_t *c, uint64_t d) { (void)a, (void)b, (void)c, (void)d; }
void pocket_relaunch(void) {}
void pocket_permission(int32_t a) { (void)a; }
void pocket_permission_settings(void) {}
float pocket_measure(const uint8_t *a, uint64_t len, float size, uint32_t face) { (void)a; return (float)len * size * (face == 4 ? 0.6f : 0.52f); }
void pocket_show(void) {}
void pocket_stay(void) {}
void pocket_view_menu(int32_t a, int32_t b, int32_t c) { (void)a, (void)b, (void)c; }
int32_t pocket_menu_bar(const uint8_t *a, uint64_t b) { (void)a, (void)b; return 1; }
void pocket_record(int32_t a) { (void)a; }
void pocket_go_menu(int32_t a, int32_t b) { (void)a, (void)b; }
void pocket_edit_menu(int32_t a, int32_t b, int32_t c) { (void)a; (void)b; (void)c; }
void pocket_tray(const uint8_t *a, uint64_t b) { (void)a, (void)b; }
void pocket_browse(const uint8_t *a, uint64_t b) { (void)a, (void)b; }
void pocket_share(const uint8_t *a, uint64_t b, const uint8_t *c, uint64_t d, float e, float f) { (void)a, (void)b, (void)c, (void)d, (void)e, (void)f; }
int32_t pocket_file(const uint8_t *a, uint64_t b, uint8_t *c, uint64_t d) { (void)a, (void)b, (void)c, (void)d; return 0; }
int32_t pocket_turned(const uint8_t *a, uint64_t b, float c, uint32_t d, float e, float f, float g, float h, uint32_t *i, uint32_t *j) { (void)a, (void)b, (void)c, (void)d, (void)e, (void)f, (void)g, (void)h, (void)i, (void)j; return 0; }
int32_t pocket_qr(const uint8_t *a, uint64_t b, uint32_t c, uint32_t *d) { (void)a, (void)b, (void)c, (void)d; return 0; }
uint64_t pocket_engine(const uint8_t *a, uint64_t b, const uint8_t *c, uint64_t d, const uint8_t *e, uint64_t f) { (void)a, (void)b, (void)c, (void)d, (void)e, (void)f; return 0; }
int32_t pocket_finicky(uint8_t *a, uint64_t b) { (void)a, (void)b; return 0; }
int32_t pocket_browser(uint8_t *a, uint64_t b) { (void)a, (void)b; return 0; }
int32_t pocket_finicky_opens(const uint8_t *a, uint64_t b, const uint8_t *c, uint64_t d) { (void)a, (void)b, (void)c, (void)d; return 0; }
int32_t pocket_finicky_passes_to(const uint8_t *a, uint64_t b, uint8_t *c, uint64_t d) { (void)a, (void)b, (void)c, (void)d; return 0; }
void pocket_finicky_install(const uint8_t *a, uint64_t b, const uint8_t *c, uint64_t d, const uint8_t *e, uint64_t f, const uint8_t *g, uint64_t h, const uint8_t *i, uint64_t j) { (void)a, (void)b, (void)c, (void)d, (void)e, (void)f, (void)g, (void)h, (void)i, (void)j; }
void pocket_make_default(const uint8_t *a, uint64_t b) { (void)a, (void)b; }
void pocket_finicky_start(const uint8_t *a, uint64_t b) { (void)a, (void)b; }
void pocket_finicky_remove(const uint8_t *a, uint64_t b, const uint8_t *c, uint64_t d, const uint8_t *e, uint64_t f) { (void)a, (void)b, (void)c, (void)d, (void)e, (void)f; }
void pocket_finicky_discard(const uint8_t *a, uint64_t b) { (void)a, (void)b; }
int32_t pocket_browsers(const uint8_t *a, uint64_t b, uint8_t *c, uint64_t d) { (void)a, (void)b, (void)c, (void)d; return 0; }
int32_t pocket_joined(const uint8_t *a, uint64_t b, uint8_t *c, uint64_t d) { (void)a, (void)b, (void)c, (void)d; return 0; }
void pocket_guide(const uint8_t *a, uint64_t b, const uint8_t *c, uint64_t d, const uint8_t *e, uint64_t f, int32_t g, int32_t h) { (void)a, (void)b, (void)c, (void)d, (void)e, (void)f, (void)g, (void)h; }
void pocket_guide_done(const uint8_t *a, uint64_t b) { (void)a, (void)b; }
