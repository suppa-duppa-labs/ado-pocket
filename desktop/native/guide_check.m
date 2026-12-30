// Runs the guide window of mac.m without showing it. No browser has the name it is given, so none opens.
#include "mac.m"

// The toolkit has this one, and mac.m adds to it.
@implementation BloodDesktopNotifDelegate
@end

@implementation NSPanel (Unseen)
- (void)orderFrontRegardless {
}
@end

static void expect(BOOL holds, const char *what) {
    if (holds) return;
    fprintf(stderr, "Not so: %s\n", what);
    exit(1);
}

static void pass(NSTimeInterval seconds) {
    [NSRunLoop.mainRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:seconds]];
}

static void open_guide(BOOL drops) {
    const char *browser = "example.no-browser", *page = "example://extensions/", *folder = "/tmp/ADO Pocket extension";
    @autoreleasepool {
        pocket_guide((const uint8_t *)browser, strlen(browser), (const uint8_t *)page, strlen(page), (const uint8_t *)folder, strlen(folder), drops, !drops);
    }
}

static void end_guide(const char *text) {
    @autoreleasepool {
        pocket_guide_done((const uint8_t *)text, strlen(text));
    }
}

static void close_by_hand(void) {
    @autoreleasepool {
        [g_guide->panel performClose:nil];
    }
}

static int told_closed(void) {
    uint64_t ident, len;
    uint32_t kind;
    int32_t status;
    int count = 0;
    while (pocket_next(&ident, &kind, &status, &len)) {
        count += kind == EventGuide;
        pocket_take(NULL, 0);
    }
    return count;
}

int main(void) {
    @autoreleasepool {
        pocket_start();
        [NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited];
    }

    end_guide("");
    end_guide("Nothing is open");
    expect(!g_guide, "ending without a guide opens none");

    open_guide(YES);
    expect(g_guide != nil, "the first guide opens");
    __weak PocketGuide *first = g_guide;
    pass(0.3);
    open_guide(NO);
    pass(0.3);
    expect(g_guide && !first, "a second guide takes the place of the first");
    expect(told_closed() == 0, "a guide that is replaced does not end the new one");

    close_by_hand();
    pass(0.3);
    expect(!g_guide && told_closed() == 1, "closing the window tells the app once");

    open_guide(YES);
    end_guide("");
    open_guide(YES);
    pass(0.3);
    expect(g_guide && told_closed() == 0, "off and on again leaves the new guide open");

    NSString *said = g_guide->says.stringValue;
    g_guide->folder->let_go();
    end_guide("It works");
    expect([g_guide->says.stringValue isEqualToString:@"It works"], "finishing says so");
    close_by_hand();
    open_guide(YES);
    g_guide->folder->let_go();
    open_guide(YES);
    pass(4.5);
    expect(g_guide && [g_guide->says.stringValue isEqualToString:said] && told_closed() == 0, "nothing left over from earlier guides reaches the next one");

    g_guide->folder->let_go();
    pass(4.5);
    expect(![g_guide->says.stringValue isEqualToString:said], "a folder dropped in vain is asked for again");

    end_guide("It works");
    pass(3.5);
    expect(!g_guide && told_closed() == 0, "a finished guide goes away by itself");
}
