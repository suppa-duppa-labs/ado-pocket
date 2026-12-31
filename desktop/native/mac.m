#import <AppKit/AppKit.h>
#import <CommonCrypto/CommonDigest.h>
#import <CoreImage/CoreImage.h>
#import <CoreText/CoreText.h>
#import <ImageIO/ImageIO.h>
#import <JavaScriptCore/JavaScriptCore.h>
#import <Security/Security.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#import <UserNotifications/UserNotifications.h>
#include <arpa/inet.h>
#include <fcntl.h>
#include <signal.h>
#include <netinet/in.h>
#include <sys/file.h>
#include <sys/socket.h>
#include <unistd.h>

enum { EventAnswer = 1, EventPush = 2, EventLive = 3, EventCode = 4, EventLook = 5, EventUpdate = 6, EventEngine = 7, EventLink = 8, EventRightClick = 9, EventResize = 10, EventCopyLink = 11, EventTravel = 12, EventPermission = 13, EventCopy = 14, EventTray = 15, EventErrand = 16, EventStep = 17, EventPress = 18, EventGuide = 19 };

@interface PocketEvent : NSObject {
@public
    uint64_t ident;
    uint32_t kind;
    int32_t status;
    NSData *body;
}
@end
@implementation PocketEvent
@end

void pocket_show(void);

static NSMutableArray<PocketEvent *> *g_events;
static NSMutableDictionary<NSNumber *, NSURLSessionTask *> *g_tasks;
static NSURLSession *g_session;
static int g_pipe[2] = {-1, -1};

static NSString *text_of(const uint8_t *bytes, uint64_t len) {
    return [[NSString alloc] initWithBytes:bytes length:(NSUInteger)len encoding:NSUTF8StringEncoding] ?: @"";
}

static void post(uint32_t kind, uint64_t ident, int32_t status, NSData *body) {
    PocketEvent *e = [PocketEvent new];
    e->kind = kind;
    e->ident = ident;
    e->status = status;
    e->body = body ?: [NSData data];
    @synchronized(g_events) {
        [g_events addObject:e];
    }
    uint8_t one = 1;
    (void)!write(g_pipe[1], &one, 1);
}

@interface PocketRefuseRedirects : NSObject <NSURLSessionTaskDelegate>
@end
@implementation PocketRefuseRedirects
- (void)URLSession:(NSURLSession *)session
                          task:(NSURLSessionTask *)task
    willPerformHTTPRedirection:(NSHTTPURLResponse *)response
                    newRequest:(NSURLRequest *)request
             completionHandler:(void (^)(NSURLRequest *))done {
    done(nil);
}
@end

@interface PocketLook : NSObject
@end
@implementation PocketLook
- (void)observeValueForKeyPath:(NSString *)path ofObject:(id)object change:(NSDictionary *)change context:(void *)context {
    post(EventLook, 0, 0, nil);
}
@end

static BOOL finicky_answered(NSString *url);

@interface PocketLinks : NSObject
@end
@implementation PocketLinks
// AppKit takes the event over while it starts, and hands out the one that launched the app right after this notification.
- (void)willLaunch:(NSNotification *)notification {
    [NSAppleEventManager.sharedAppleEventManager setEventHandler:self andSelector:@selector(open:reply:) forEventClass:kInternetEventClass andEventID:kAEGetURL];
}
- (void)open:(NSAppleEventDescriptor *)event reply:(NSAppleEventDescriptor *)reply {
    NSString *url = [event paramDescriptorForKeyword:keyDirectObject].stringValue;
    if (url && finicky_answered(url)) return;
    if (url) post(EventLink, 0, 0, [url dataUsingEncoding:NSUTF8StringEncoding]);
}
@end

static NSURLSessionConfiguration *plain_configuration(NSTimeInterval idle) {
    NSURLSessionConfiguration *c = [NSURLSessionConfiguration ephemeralSessionConfiguration];
    c.HTTPShouldSetCookies = NO;
    c.HTTPCookieAcceptPolicy = NSHTTPCookieAcceptPolicyNever;
    c.URLCache = nil;
    c.requestCachePolicy = NSURLRequestReloadIgnoringLocalCacheData;
    c.timeoutIntervalForRequest = idle;
    c.HTTPMaximumConnectionsPerHost = 8;
    return c;
}

int32_t pocket_start(void) {
    if (g_pipe[0] >= 0) return g_pipe[0];
    if (pipe(g_pipe) != 0) return -1;
    for (int i = 0; i < 2; i++) {
        fcntl(g_pipe[i], F_SETFL, O_NONBLOCK);
        fcntl(g_pipe[i], F_SETFD, FD_CLOEXEC);
    }
    g_events = [NSMutableArray array];
    g_tasks = [NSMutableDictionary dictionary];
    g_session = [NSURLSession sessionWithConfiguration:plain_configuration(90) delegate:[PocketRefuseRedirects new] delegateQueue:nil];
    static PocketLook *look;
    look = [PocketLook new];
    [[NSApplication sharedApplication] addObserver:look forKeyPath:@"effectiveAppearance" options:0 context:NULL];
    static PocketLinks *links;
    links = [PocketLinks new];
    [NSNotificationCenter.defaultCenter addObserver:links selector:@selector(willLaunch:) name:NSApplicationWillFinishLaunchingNotification object:nil];
    return g_pipe[0];
}

static NSMutableURLRequest *request_for(NSString *method, NSString *url, NSString *cookie, NSString *origin) {
    NSURL *target = [NSURL URLWithString:url];
    if (!target) return nil;
    NSMutableURLRequest *r = [NSMutableURLRequest requestWithURL:target];
    r.HTTPMethod = method;
    if (cookie.length) [r setValue:cookie forHTTPHeaderField:@"Cookie"];
    if (origin.length) [r setValue:origin forHTTPHeaderField:@"Origin"];
    [r setValue:@"ADO Pocket for Mac" forHTTPHeaderField:@"User-Agent"];
    return r;
}

void pocket_send(uint64_t ident, const uint8_t *method, uint64_t method_len, const uint8_t *url, uint64_t url_len,
                 const uint8_t *cookie, uint64_t cookie_len, const uint8_t *origin, uint64_t origin_len,
                 const uint8_t *type, uint64_t type_len, const uint8_t *body, uint64_t body_len) {
    @autoreleasepool {
        NSMutableURLRequest *r = request_for(text_of(method, method_len), text_of(url, url_len), text_of(cookie, cookie_len), text_of(origin, origin_len));
        if (!r) {
            post(EventAnswer, ident, 0, nil);
            return;
        }
        if (type_len) {
            [r setValue:text_of(type, type_len) forHTTPHeaderField:@"Content-Type"];
            r.HTTPBody = [NSData dataWithBytes:body length:(NSUInteger)body_len];
        }
        NSURLSessionTask *task = [g_session dataTaskWithRequest:r completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
            @synchronized(g_tasks) {
                [g_tasks removeObjectForKey:@(ident)];
            }
            if (error.code == NSURLErrorCancelled) return;
            NSInteger status = [response isKindOfClass:[NSHTTPURLResponse class]] ? ((NSHTTPURLResponse *)response).statusCode : 0;
            post(EventAnswer, ident, error ? 0 : (int32_t)status, error ? nil : data);
        }];
        @synchronized(g_tasks) {
            g_tasks[@(ident)] = task;
        }
        [task resume];
    }
}

void pocket_cancel(uint64_t ident) {
    @synchronized(g_tasks) {
        [g_tasks[@(ident)] cancel];
    }
}

int32_t pocket_next(uint64_t *ident, uint32_t *kind, int32_t *status, uint64_t *len) {
    uint8_t drop[64];
    @synchronized(g_events) {
        PocketEvent *e = g_events.firstObject;
        if (!e) {
            while (read(g_pipe[0], drop, sizeof drop) > 0) {
            }
            return 0;
        }
        *ident = e->ident;
        *kind = e->kind;
        *status = e->status;
        *len = e->body.length;
        return 1;
    }
}

void pocket_take(uint8_t *out, uint64_t cap) {
    @synchronized(g_events) {
        PocketEvent *e = g_events.firstObject;
        if (!e) return;
        if (cap >= e->body.length) [e->body getBytes:out length:e->body.length];
        [g_events removeObjectAtIndex:0];
    }
}

@interface PocketStream : NSObject <NSURLSessionDataDelegate>
@end

static NSURLSession *g_stream_session;
static NSURLSessionTask *g_stream;
// The stream before this one, which goes on until this one answers so that nothing is missed in between.
static NSURLSessionTask *g_stream_before;
static NSString *g_stream_url, *g_stream_cookie;
static uint64_t g_stream_round;
static int g_stream_failures;

static void end_stream_before(void) {
    NSURLSessionTask *before = g_stream_before;
    g_stream_before = nil;
    [before cancel];
}

static void open_stream(void) {
    if (!g_stream_url) return;
    static PocketStream *delegate;
    if (!g_stream_session) {
        delegate = [PocketStream new];
        g_stream_session = [NSURLSession sessionWithConfiguration:plain_configuration(75) delegate:delegate delegateQueue:[NSOperationQueue mainQueue]];
    }
    NSMutableURLRequest *r = request_for(@"GET", g_stream_url, g_stream_cookie, @"");
    [r setValue:@"text/event-stream" forHTTPHeaderField:@"Accept"];
    g_stream = [g_stream_session dataTaskWithRequest:r];
    [g_stream resume];
}

@implementation PocketStream {
    NSMutableData *_waiting;
}
- (void)URLSession:(NSURLSession *)session dataTask:(NSURLSessionDataTask *)task didReceiveResponse:(NSURLResponse *)response completionHandler:(void (^)(NSURLSessionResponseDisposition))done {
    NSInteger status = ((NSHTTPURLResponse *)response).statusCode;
    if (task != g_stream || status != 200) {
        done(NSURLSessionResponseCancel);
        return;
    }
    end_stream_before();
    _waiting = [NSMutableData data];
    g_stream_failures = 0;
    post(EventLive, 0, 1, nil);
    done(NSURLSessionResponseAllow);
}
- (void)URLSession:(NSURLSession *)session dataTask:(NSURLSessionDataTask *)task didReceiveData:(NSData *)data {
    if (task != g_stream && task != g_stream_before) return;
    [_waiting appendData:data];
    NSData *gap = [@"\n\n" dataUsingEncoding:NSUTF8StringEncoding];
    for (;;) {
        NSRange end = [_waiting rangeOfData:gap options:0 range:NSMakeRange(0, _waiting.length)];
        if (end.location == NSNotFound) break;
        NSString *block = [[NSString alloc] initWithData:[_waiting subdataWithRange:NSMakeRange(0, end.location)] encoding:NSUTF8StringEncoding];
        [_waiting replaceBytesInRange:NSMakeRange(0, NSMaxRange(end)) withBytes:NULL length:0];
        for (NSString *line in [block componentsSeparatedByString:@"\n"]) {
            if (![line hasPrefix:@"data:"]) continue;
            NSString *payload = [[line substringFromIndex:5] stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceCharacterSet];
            if (payload.length) post(EventPush, 0, 0, [payload dataUsingEncoding:NSUTF8StringEncoding]);
        }
    }
}
- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task didCompleteWithError:(NSError *)error {
    if (task != g_stream) return;
    end_stream_before();
    g_stream = nil;
    post(EventLive, 0, 0, nil);
    uint64_t round = g_stream_round;
    double wait = MIN(30.0, 1.0 * (1 << MIN(g_stream_failures, 5)));
    g_stream_failures++;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(wait * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        if (round == g_stream_round && !g_stream) open_stream();
    });
}
@end

void pocket_stream(const uint8_t *url, uint64_t url_len, const uint8_t *cookie, uint64_t cookie_len) {
    end_stream_before();
    g_stream_before = g_stream;
    g_stream = nil;
    if (!url_len) end_stream_before();
    g_stream_round++;
    g_stream_failures = 0;
    g_stream_url = url_len ? text_of(url, url_len) : nil;
    g_stream_cookie = text_of(cookie, cookie_len);
    open_stream();
}

static dispatch_source_t g_listener;

static void answer_browser(int client, NSString *state, NSString *done) {
    struct timeval limit = {.tv_sec = 5};
    setsockopt(client, SOL_SOCKET, SO_RCVTIMEO, &limit, sizeof limit);
    char head[8192];
    size_t have = 0;
    while (have < sizeof head - 1) {
        ssize_t n = read(client, head + have, sizeof head - 1 - have);
        if (n <= 0) break;
        have += (size_t)n;
        head[have] = 0;
        if (strstr(head, "\r\n\r\n")) break;
    }
    head[have] = 0;
    NSArray<NSString *> *words = [@(head) componentsSeparatedByString:@" "];
    NSString *code = nil, *given = nil;
    if (words.count > 1 && [words[0] isEqualToString:@"GET"]) {
        for (NSURLQueryItem *q in [NSURLComponents componentsWithString:words[1]].queryItems) {
            if ([q.name isEqualToString:@"code"]) code = q.value;
            if ([q.name isEqualToString:@"state"]) given = q.value;
        }
    }
    BOOL good = code.length > 0 && [given isEqualToString:state];
    NSString *reply = good
        ? [NSString stringWithFormat:@"HTTP/1.1 302 Found\r\nLocation: %@\r\nContent-Length: 0\r\nConnection: close\r\n\r\n", done]
        : @"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
    NSData *out = [reply dataUsingEncoding:NSUTF8StringEncoding];
    (void)!write(client, out.bytes, out.length);
    close(client);
    if (good) post(EventCode, 0, 0, [code dataUsingEncoding:NSUTF8StringEncoding]);
}

void pocket_listen_stop(void) {
    if (g_listener) dispatch_source_cancel(g_listener);
    g_listener = nil;
}

int32_t pocket_listen(const uint8_t *state, uint64_t state_len, const uint8_t *done, uint64_t done_len) {
    pocket_listen_stop();
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    if (fd < 0) return 0;
    struct sockaddr_in at = {.sin_family = AF_INET, .sin_addr.s_addr = htonl(INADDR_LOOPBACK)};
    socklen_t size = sizeof at;
    if (bind(fd, (struct sockaddr *)&at, sizeof at) != 0 || listen(fd, 8) != 0 || getsockname(fd, (struct sockaddr *)&at, &size) != 0) {
        close(fd);
        return 0;
    }
    fcntl(fd, F_SETFD, FD_CLOEXEC);
    NSString *want = text_of(state, state_len), *then = text_of(done, done_len);
    dispatch_queue_t queue = dispatch_queue_create("pocket.listen", DISPATCH_QUEUE_SERIAL);
    g_listener = dispatch_source_create(DISPATCH_SOURCE_TYPE_READ, (uintptr_t)fd, 0, queue);
    dispatch_source_set_event_handler(g_listener, ^{
        int client = accept(fd, NULL, NULL);
        if (client >= 0) answer_browser(client, want, then);
    });
    dispatch_source_set_cancel_handler(g_listener, ^{
        close(fd);
    });
    dispatch_resume(g_listener);
    return ntohs(at.sin_port);
}

int32_t pocket_random(uint8_t *out, uint64_t len) { return SecRandomCopyBytes(kSecRandomDefault, (size_t)len, out) == errSecSuccess; }

int32_t pocket_dark(void) {
    NSAppearanceName name = [[NSApplication sharedApplication].effectiveAppearance bestMatchFromAppearancesWithNames:@[ NSAppearanceNameAqua, NSAppearanceNameDarkAqua ]];
    return [name isEqualToString:NSAppearanceNameDarkAqua];
}

int32_t pocket_still(void) { return [NSWorkspace sharedWorkspace].accessibilityDisplayShouldReduceMotion; }

static CTFontRef font_of(float size, uint32_t face) {
    static CTFontRef kept[8][64];
    uint32_t slot = (uint32_t)lroundf(size * 2.0f);
    if (face >= 8 || slot >= 64) return NULL;
    if (kept[face][slot]) return kept[face][slot];
    const NSFontWeight weights[4] = {NSFontWeightRegular, NSFontWeightMedium, NSFontWeightSemibold, NSFontWeightBold};
    NSFont *font = face == 4 ? [NSFont monospacedSystemFontOfSize:size weight:NSFontWeightRegular] : [NSFont systemFontOfSize:size weight:weights[face & 3]];
    NSFontDescriptor *exact = [font.fontDescriptor fontDescriptorByAddingAttributes:@{(id)kCTFontOpticalSizeAttribute : @(size)}];
    font = [NSFont fontWithDescriptor:exact size:size] ?: font;
    return kept[face][slot] = (__bridge_retained CTFontRef)font;
}

float pocket_measure(const uint8_t *text, uint64_t len, float size, uint32_t face) {
    CTFontRef font = font_of(size, face);
    if (!font || len == 0) return 0;
    @autoreleasepool {
        NSAttributedString *line = [[NSAttributedString alloc] initWithString:text_of(text, len) attributes:@{(id)kCTFontAttributeName : (__bridge id)font}];
        CTLineRef laid = CTLineCreateWithAttributedString((__bridge CFAttributedStringRef)line);
        double width = CTLineGetTypographicBounds(laid, NULL, NULL, NULL);
        CFRelease(laid);
        return (float)width;
    }
}

static NSData *g_pixels;

static CGImageRef bitmap_of(NSData *data, uint32_t most) {
    CGImageSourceRef source = CGImageSourceCreateWithData((__bridge CFDataRef)data, NULL);
    if (!source) return NULL;
    NSDictionary *how = @{
        (id)kCGImageSourceCreateThumbnailFromImageAlways : @YES,
        (id)kCGImageSourceCreateThumbnailWithTransform : @YES,
        (id)kCGImageSourceThumbnailMaxPixelSize : @(most),
    };
    CGImageRef image = CGImageSourceCreateThumbnailAtIndex(source, 0, (__bridge CFDictionaryRef)how);
    CFRelease(source);
    return image;
}

static CGImageRef drawing_of(NSData *data, uint32_t most) {
    NSImage *drawing = [[NSImage alloc] initWithData:data];
    CGFloat side = MAX(drawing.size.width, drawing.size.height);
    if (side < 1) return NULL;
    CGFloat scale = MIN(2, most / side);
    NSRect at = NSMakeRect(0, 0, ceil(drawing.size.width * scale), ceil(drawing.size.height * scale));
    CGImageRef image = [drawing CGImageForProposedRect:&at context:nil hints:nil];
    return image ? CGImageRetain(image) : NULL;
}

static int keep_pixels(CGImageRef image, uint32_t *w, uint32_t *h) {
    size_t iw = CGImageGetWidth(image), ih = CGImageGetHeight(image);
    NSMutableData *out = [NSMutableData dataWithLength:iw * ih * 4];
    CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGContextRef c = CGBitmapContextCreate(out.mutableBytes, iw, ih, 8, iw * 4, space, (CGBitmapInfo)kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big);
    CGColorSpaceRelease(space);
    if (!c) return 0;
    CGContextDrawImage(c, CGRectMake(0, 0, iw, ih), image);
    CGContextRelease(c);
    uint8_t *p = out.mutableBytes;
    for (size_t i = 0; i < iw * ih; i++, p += 4) {
        if (p[3] == 0 || p[3] == 255) continue;
        for (int k = 0; k < 3; k++) p[k] = (uint8_t)MIN(255, (p[k] * 255 + p[3] / 2) / p[3]);
    }
    g_pixels = out;
    *w = (uint32_t)iw;
    *h = (uint32_t)ih;
    return 1;
}

int32_t pocket_image(const uint8_t *bytes, uint64_t len, uint32_t most, uint32_t *w, uint32_t *h) {
    @autoreleasepool {
        g_pixels = nil;
        NSData *data = [NSData dataWithBytesNoCopy:(void *)bytes length:(NSUInteger)len freeWhenDone:NO];
        int density = 1;
        CGImageRef image = bitmap_of(data, most);
        if (!image) {
            density = 2;
            image = drawing_of(data, most);
        }
        if (!image) return 0;
        int kept = keep_pixels(image, w, h);
        CGImageRelease(image);
        return kept ? density : 0;
    }
}

/// Keeps one frame of a moving picture for pocket_pixels, says how long it stays, and returns how many there are.
int32_t pocket_frame(const uint8_t *bytes, uint64_t len, uint32_t at, uint32_t *w, uint32_t *h, uint32_t *ms) {
    @autoreleasepool {
        g_pixels = nil;
        NSData *data = [NSData dataWithBytesNoCopy:(void *)bytes length:(NSUInteger)len freeWhenDone:NO];
        CGImageSourceRef source = CGImageSourceCreateWithData((__bridge CFDataRef)data, NULL);
        if (!source) return 0;
        int32_t frames = 0;
        CGImageRef image = CGImageSourceCreateImageAtIndex(source, at, NULL);
        if (image) {
            NSDictionary *about = CFBridgingRelease(CGImageSourceCopyPropertiesAtIndex(source, at, NULL));
            // ImageIO names no key for this in AVIF, and uses the same text for every format.
            double seconds = [about[(id)kCGImagePropertyAVISDictionary][(id)kCGImagePropertyAPNGUnclampedDelayTime] doubleValue];
            *ms = (uint32_t)MAX(20, seconds * 1000);
            if (keep_pixels(image, w, h)) frames = (int32_t)CGImageSourceGetCount(source);
            CGImageRelease(image);
        }
        CFRelease(source);
        return frames;
    }
}

void pocket_pixels(uint8_t *out, uint64_t cap) {
    if (g_pixels && cap >= g_pixels.length) [g_pixels getBytes:out length:g_pixels.length];
    g_pixels = nil;
}

@interface PocketDrag : NSView
@end
@implementation PocketDrag
- (void)mouseDown:(NSEvent *)event {
    if (event.clickCount == 2) {
        NSString *action = [NSUserDefaults.standardUserDefaults stringForKey:@"AppleActionOnDoubleClick"];
        if ([action isEqualToString:@"Minimize"]) [self.window performMiniaturize:nil];
        else if (![action isEqualToString:@"None"]) [self.window performZoom:nil];
        return;
    }
    [self.window performWindowDragWithEvent:event];
}
- (BOOL)acceptsFirstMouse:(NSEvent *)event {
    return YES;
}
@end

static NSWindow *main_window(void) {
    for (NSWindow *w in NSApp.windows)
        if ((w.styleMask & NSWindowStyleMaskResizable) && w.contentView) return w;
    return nil;
}

@interface PocketWindow : NSObject
@end
@implementation PocketWindow
- (void)close:(id)sender {
    [main_window() orderOut:nil];
}
- (void)reopen:(NSAppleEventDescriptor *)event reply:(NSAppleEventDescriptor *)reply {
    pocket_show();
}
// The toolkit answers a quit with "cancel" and then quits by itself, which would stop the Mac from shutting down.
- (void)quit:(NSAppleEventDescriptor *)event reply:(NSAppleEventDescriptor *)reply {
    if ([NSApp.delegate applicationShouldTerminate:NSApp] == NSTerminateNow) [NSApp terminate:nil];
}
@end

void pocket_show(void) {
    NSWindow *w = main_window();
    if (w.miniaturized) [w deminiaturize:nil];
    [w makeKeyAndOrderFront:nil];
    [NSApp activateIgnoringOtherApps:YES];
}

void pocket_browse(const uint8_t *url, uint64_t len) {
    NSURL *address = [NSURL URLWithString:text_of(url, len)];
    NSURL *safari = [NSWorkspace.sharedWorkspace URLForApplicationWithBundleIdentifier:@"com.apple.Safari"];
    if (address && safari) [NSWorkspace.sharedWorkspace openURLs:@[ address ] withApplicationAtURL:safari configuration:[NSWorkspaceOpenConfiguration configuration] completionHandler:nil];
}

void pocket_share(const uint8_t *title, uint64_t title_len, const uint8_t *url, uint64_t url_len, float x, float y) {
    static NSSharingServicePicker *picker;
    NSURL *address = [NSURL URLWithString:text_of(url, url_len)];
    NSView *root = main_window().contentView;
    if (!address || !root) return;
    NSPreviewRepresentingActivityItem *item = [[NSPreviewRepresentingActivityItem alloc] initWithItem:address title:text_of(title, title_len) image:nil icon:nil];
    picker = [[NSSharingServicePicker alloc] initWithItems:@[ item ]];
    NSRect at = NSMakeRect(x, root.isFlipped ? y : root.bounds.size.height - y, 1, 1);
    [picker showRelativeToRect:at ofView:root preferredEdge:root.isFlipped ? NSRectEdgeMaxY : NSRectEdgeMinY];
}

// The toolkit drops right clicks, and takes a click with Control held down for a plain one.
static void pass_on_right_clicks(void) {
    [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskRightMouseDown | NSEventMaskLeftMouseDown
                                          handler:^NSEvent *(NSEvent *event) {
        BOOL control = event.type == NSEventTypeLeftMouseDown && (event.modifierFlags & NSEventModifierFlagControl);
        NSView *root = main_window().contentView;
        if ((event.type != NSEventTypeRightMouseDown && !control) || !root || event.window != root.window) return event;
        NSPoint at = [root convertPoint:event.locationInWindow fromView:nil];
        NSView *hit = [root hitTest:[root.superview convertPoint:event.locationInWindow fromView:nil]];
        if (!hit || [hit isKindOfClass:PocketDrag.class]) return event;
        CGFloat down = root.isFlipped ? at.y : root.bounds.size.height - at.y;
        post(EventRightClick, (uint64_t)lround(at.x * 16), (int32_t)lround(down * 16), nil);
        return nil;
    }];
}

static void pass_on_travels(void) {
    [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskOtherMouseDown | NSEventMaskSwipe
                                          handler:^NSEvent *(NSEvent *event) {
        NSWindow *window = main_window();
        if (!window || event.window != window) return event;
        BOOL swipe = event.type == NSEventTypeSwipe;
        BOOL back = swipe ? event.deltaX > 0 : event.buttonNumber == 3;
        BOOL forward = swipe ? event.deltaX < 0 : event.buttonNumber == 4;
        if (!back && !forward) return event;
        post(EventTravel, 0, forward, nil);
        return nil;
    }];
}

// The close button puts the window away and the app stays for its notifications; a click in the Dock brings it back.
void pocket_stay(void) {
    static PocketWindow *keeper;
    NSButton *close = [main_window() standardWindowButton:NSWindowCloseButton];
    if (keeper || !close) return;
    keeper = [PocketWindow new];
    pass_on_right_clicks();
    pass_on_travels();
    close.target = keeper;
    close.action = @selector(close:);
    [NSAppleEventManager.sharedAppleEventManager setEventHandler:keeper andSelector:@selector(reopen:reply:) forEventClass:kCoreEventClass andEventID:kAEReopenApplication];
    [NSAppleEventManager.sharedAppleEventManager setEventHandler:keeper andSelector:@selector(quit:reply:) forEventClass:kCoreEventClass andEventID:kAEQuitApplication];
}

// `keys` is the modifiers as the toolkit counts them, a colon and the key, or nothing.
static void set_keys(NSMenuItem *item, NSString *keys) {
    NSUInteger colon = [keys rangeOfString:@":"].location;
    NSInteger held = keys.integerValue;
    NSString *key = colon == NSNotFound ? @"" : [keys substringFromIndex:colon + 1];
    // AppKit compares a letter pressed with Shift as a capital.
    item.keyEquivalent = held & 2 ? key.uppercaseString : key;
    item.keyEquivalentModifierMask = (held & 1 ? NSEventModifierFlagCommand : 0) | (held & 2 ? NSEventModifierFlagShift : 0) | (held & 4 ? NSEventModifierFlagOption : 0) | (held & 8 ? NSEventModifierFlagControl : 0);
}

static NSString *const EVEN_ZOOM_IN = @"zoomIn=";

int32_t pocket_menu_bar(const uint8_t *text, uint64_t len) {
    if (!NSApp.mainMenu) return 0;
    NSMutableDictionary<NSString *, NSString *> *keys = [NSMutableDictionary dictionary];
    for (NSString *line in [text_of(text, len) componentsSeparatedByString:@"\n"]) {
        NSArray<NSString *> *f = [line componentsSeparatedByString:@"\t"];
        if (f.count == 2) keys[f[0]] = f[1];
    }
    // Command and the plus key are "=" on most keyboards, unless Shift is held too.
    keys[EVEN_ZOOM_IN] = [keys[@"zoomIn"] isEqualToString:@"1:+"] ? @"1:=" : @"";
    for (NSMenuItem *top in NSApp.mainMenu.itemArray)
        for (NSMenuItem *item in top.submenu.itemArray) {
            NSString *command = [item.representedObject isKindOfClass:NSString.class] ? item.representedObject : nil;
            if (command && keys[command]) set_keys(item, keys[command]);
        }
    return 1;
}

@interface PocketRecorder : NSView
@end
@implementation PocketRecorder
- (BOOL)acceptsFirstResponder {
    return YES;
}
@end

// While keys are recorded, neither the menu bar nor the toolkit may act on them. The toolkit gives keys to AppKit,
// and so to a monitor, only while a view above its own has the focus.
void pocket_record(int32_t on) {
    static id monitor;
    static PocketRecorder *recorder;
    static __weak NSResponder *before;
    NSWindow *window = main_window();
    if (!on) {
        if (!monitor) return;
        [NSEvent removeMonitor:monitor];
        monitor = nil;
        if (window.firstResponder == recorder) [window makeFirstResponder:before];
        [recorder removeFromSuperview];
        return;
    }
    if (!window) return;
    if (!recorder) recorder = [PocketRecorder new];
    if (window.firstResponder != recorder) {
        before = window.firstResponder;
        if (recorder.superview != window.contentView) [window.contentView addSubview:recorder];
        [window makeFirstResponder:recorder];
    }
    if (monitor) return;
    monitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskKeyDown handler:^NSEvent *(NSEvent *event) {
        if (event.window != main_window()) return event;
        NSEventModifierFlags flags = event.modifierFlags;
        BOOL chord = (flags & (NSEventModifierFlagCommand | NSEventModifierFlagOption | NSEventModifierFlagControl)) != 0;
        NSString *typed = event.characters, *plain = [event charactersByApplyingModifiers:0];
        NSString *said = chord || !typed.length ? plain.lowercaseString : typed;
        if (!said.length || event.isARepeat) return nil;
        NSData *scalars = [said dataUsingEncoding:NSUTF32LittleEndianStringEncoding];
        uint32_t key = 0;
        [scalars getBytes:&key length:sizeof key];
        if (key == NSEnterCharacter) key = NSCarriageReturnCharacter;
        if (key == NSBackTabCharacter) key = NSTabCharacter;
        int32_t held = (flags & NSEventModifierFlagCommand ? 1 : 0) | (flags & NSEventModifierFlagShift ? 2 : 0) | (flags & NSEventModifierFlagOption ? 4 : 0) | (flags & NSEventModifierFlagControl ? 8 : 0);
        post(EventPress, key, held, nil);
        return nil;
    }];
}

@interface PocketView : NSObject <NSMenuItemValidation> {
@public
    BOOL able[3];
}
@end
@implementation PocketView
- (void)resize:(NSMenuItem *)item {
    post(EventResize, 0, (int32_t)item.tag, nil);
}
- (void)copyLink:(NSMenuItem *)item {
    NSEvent *event = NSApp.currentEvent;
    if (event.type != NSEventTypeKeyDown || !event.isARepeat) post(EventCopyLink, 0, 0, nil);
}
- (BOOL)validateMenuItem:(NSMenuItem *)item {
    if (item.action == @selector(copyLink:)) return main_window().visible;
    return able[item.tag + 1];
}
@end

void pocket_view_menu(int32_t smaller, int32_t usual, int32_t larger) {
    static PocketView *view;
    if (!view) {
        NSMenu *menu = [NSApp.mainMenu.itemArray filteredArrayUsingPredicate:[NSPredicate predicateWithFormat:@"submenu.title == 'View'"]].firstObject.submenu;
        if (!menu) return;
        view = [PocketView new];
        struct { NSString *title, *command; NSInteger by; BOOL hidden; } items[] = {{@"Actual Size", @"actualSize", 0, NO}, {@"Zoom In", @"zoomIn", 1, NO}, {@"Zoom In", EVEN_ZOOM_IN, 1, YES}, {@"Zoom Out", @"zoomOut", -1, NO}};
        for (NSInteger i = 0; i < 4; i++) {
            NSMenuItem *item = [menu insertItemWithTitle:items[i].title action:@selector(resize:) keyEquivalent:@"" atIndex:i];
            item.representedObject = items[i].command;
            item.target = view;
            item.tag = items[i].by;
            item.hidden = items[i].hidden;
            item.allowsKeyEquivalentWhenHidden = items[i].hidden;
        }
        [menu insertItem:[NSMenuItem separatorItem] atIndex:4];
        NSMenuItem *copy = [menu addItemWithTitle:@"Copy Link" action:@selector(copyLink:) keyEquivalent:@""];
        copy.representedObject = @"copyLink";
        copy.target = view;
        copy.hidden = YES;
        copy.allowsKeyEquivalentWhenHidden = YES;
    }
    view->able[0] = smaller != 0;
    view->able[1] = usual != 0;
    view->able[2] = larger != 0;
}

@interface PocketGo : NSObject <NSMenuItemValidation> {
@public
    BOOL able[2];
}
@end
@implementation PocketGo
- (void)travel:(NSMenuItem *)item {
    post(EventTravel, 0, (int32_t)item.tag, nil);
}
- (BOOL)validateMenuItem:(NSMenuItem *)item {
    return main_window().visible && able[item.tag];
}
@end

void pocket_go_menu(int32_t back, int32_t forward) {
    static PocketGo *go;
    if (!go) {
        NSMenu *bar = NSApp.mainMenu;
        NSUInteger view = [bar.itemArray indexOfObjectPassingTest:^BOOL(NSMenuItem *item, NSUInteger i, BOOL *stop) {
            return [item.submenu.title isEqualToString:@"View"];
        }];
        if (!bar || view == NSNotFound) return;
        go = [PocketGo new];
        NSMenu *menu = [[NSMenu alloc] initWithTitle:@"Go"];
        [menu addItemWithTitle:@"Back" action:@selector(travel:) keyEquivalent:@""].representedObject = @"back";
        NSMenuItem *forward = [menu addItemWithTitle:@"Forward" action:@selector(travel:) keyEquivalent:@""];
        forward.representedObject = @"forward";
        forward.tag = 1;
        for (NSMenuItem *item in menu.itemArray) item.target = go;
        [bar insertItemWithTitle:@"Go" action:nil keyEquivalent:@"" atIndex:(NSInteger)view + 1].submenu = menu;
    }
    go->able[0] = back != 0;
    go->able[1] = forward != 0;
}

@interface PocketEdit : NSObject <NSMenuItemValidation> {
@public
    BOOL copies, undoes, redoes;
}
@end
@implementation PocketEdit
- (void)copy:(NSMenuItem *)item {
    post(EventCopy, 0, 0, nil);
}
- (void)undo:(NSMenuItem *)item {
    post(EventStep, 0, 1, nil);
}
- (void)redo:(NSMenuItem *)item {
    post(EventStep, 0, 0, nil);
}
- (BOOL)validateMenuItem:(NSMenuItem *)item {
    BOOL able = item.action == @selector(undo:) ? undoes : item.action == @selector(redo:) ? redoes : copies;
    return main_window().visible && able;
}
@end

void pocket_edit_menu(int32_t copy, int32_t undo, int32_t redo) {
    static PocketEdit *edit;
    if (!edit) {
        NSMenu *menu = [NSApp.mainMenu.itemArray filteredArrayUsingPredicate:[NSPredicate predicateWithFormat:@"submenu.title == 'Edit'"]].firstObject.submenu;
        if (!menu) return;
        edit = [PocketEdit new];
        for (NSMenuItem *item in menu.itemArray) {
            if (item.action == @selector(undo:)) item.representedObject = @"undo";
            if (item.action == @selector(redo:)) item.representedObject = @"redo";
            if (item.representedObject || item.action == @selector(copy:)) item.target = edit;
        }
    }
    edit->copies = copy != 0;
    edit->undoes = undo != 0;
    edit->redoes = redo != 0;
}

void pocket_permission(int32_t ask) {
    // Outside an app bundle asking for the notification center raises an exception.
    if (!NSBundle.mainBundle.bundleIdentifier || ![NSBundle.mainBundle.bundleURL.pathExtension isEqualToString:@"app"]) return;
    UNUserNotificationCenter *center = UNUserNotificationCenter.currentNotificationCenter;
    void (^look)(void) = ^{
        [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
            post(EventPermission, 0, (int32_t)settings.authorizationStatus, nil);
        }];
    };
    if (!ask) return look();
    [center requestAuthorizationWithOptions:UNAuthorizationOptionAlert | UNAuthorizationOptionBadge | UNAuthorizationOptionSound
                          completionHandler:^(BOOL granted, NSError *error) {
        look();
    }];
}

void pocket_permission_settings(void) {
    NSString *page = [@"x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=" stringByAppendingString:NSBundle.mainBundle.bundleIdentifier ?: @""];
    [NSWorkspace.sharedWorkspace openURL:[NSURL URLWithString:page]];
}

// The delegate of ui.desktop, which collects the clicks and puts itself back whenever another takes its place.
@interface BloodDesktopNotifDelegate : NSObject <UNUserNotificationCenterDelegate>
@end
@implementation BloodDesktopNotifDelegate (Pocket)
// Without an answer macOS shows nothing while the app is the active one.
- (void)userNotificationCenter:(UNUserNotificationCenter *)center willPresentNotification:(UNNotification *)notification withCompletionHandler:(void (^)(UNNotificationPresentationOptions))done {
    done(UNNotificationPresentationOptionBanner | UNNotificationPresentationOptionList | UNNotificationPresentationOptionSound);
}
@end

void pocket_drag_areas(float left, float left_width, float right, float right_width, float height) {
    static PocketDrag *areas[2];
    NSView *root = main_window().contentView;
    if (!root) return;
    CGFloat top = root.isFlipped ? 0 : root.bounds.size.height - height;
    NSRect frames[2] = {NSMakeRect(left, top, left_width, height), NSMakeRect(right, top, right_width, height)};
    for (int i = 0; i < 2; i++) {
        if (!areas[i]) areas[i] = [PocketDrag new];
        if (areas[i].superview != root) [root addSubview:areas[i]];
        if (!NSEqualRects(areas[i].frame, frames[i])) areas[i].frame = frames[i];
        areas[i].autoresizingMask = root.isFlipped ? NSViewMaxYMargin : NSViewMinYMargin;
        areas[i].hidden = frames[i].size.width <= 0;
    }
}

int32_t pocket_info(const uint8_t *key, uint64_t key_len, uint8_t *out, uint64_t cap) {
    NSData *v = [([NSBundle.mainBundle objectForInfoDictionaryKey:text_of(key, key_len)] ?: @"") dataUsingEncoding:NSUTF8StringEncoding];
    if (v.length > cap) return 0;
    [v getBytes:out length:v.length];
    return (int32_t)v.length;
}

int32_t pocket_file(const uint8_t *name, uint64_t n, uint8_t *out, uint64_t cap) {
    NSString *wanted = text_of(name, n);
    NSString *path = [NSBundle.mainBundle.resourcePath stringByAppendingPathComponent:wanted];
    if (![NSFileManager.defaultManager fileExistsAtPath:path])
        path = [[NSBundle.mainBundle.executablePath.stringByDeletingLastPathComponent stringByAppendingPathComponent:@"../assets"] stringByAppendingPathComponent:wanted];
    NSData *v = [path dataUsingEncoding:NSUTF8StringEncoding];
    if (v.length > cap) return 0;
    [v getBytes:out length:v.length];
    return (int32_t)v.length;
}

static int32_t hand_out(NSString *text, uint8_t *out, uint64_t cap) {
    NSData *v = [text dataUsingEncoding:NSUTF8StringEncoding];
    if (!v || v.length > cap) return 0;
    [v getBytes:out length:v.length];
    return (int32_t)v.length;
}

static NSString *const FINICKY = @"se.johnste.finicky";

static NSURL *finicky_app(void) {
    for (NSURL *app in [NSWorkspace.sharedWorkspace URLsForApplicationsWithBundleIdentifier:FINICKY]) {
        // On a disk image, or moved away by macOS because it was never put in Applications.
        NSNumber *fixed = nil;
        [app getResourceValue:&fixed forKey:NSURLVolumeIsReadOnlyKey error:nil];
        if (!fixed.boolValue && ![app.path containsString:@"/.Trash/"] && [NSFileManager.defaultManager fileExistsAtPath:app.path]) return app;
    }
    return nil;
}

static NSString *version_of(NSURL *app) {
    return [NSDictionary dictionaryWithContentsOfURL:[app URLByAppendingPathComponent:@"Contents/Info.plist"]][@"CFBundleShortVersionString"] ?: @"";
}

int32_t pocket_finicky(uint8_t *out, uint64_t cap) {
    NSURL *app = finicky_app();
    return app ? hand_out([NSString stringWithFormat:@"%@\n%@", version_of(app), app.path], out, cap) : 0;
}

int32_t pocket_browser(uint8_t *out, uint64_t cap) {
    NSURL *app = [NSWorkspace.sharedWorkspace URLForApplicationToOpenURL:[NSURL URLWithString:@"https://example.com"]];
    return app ? hand_out([NSBundle bundleWithURL:app].bundleIdentifier, out, cap) : 0;
}

// Follows validateConfig, openUrl and resolveBrowser in Finicky's packages/config-api. A script has no exports, so what is exported gets a name.
static JSContext *finicky_read(NSString *config) {
    JSContext *js = [JSContext new];
    [js evaluateScript:@"var module = {}, finicky = Object.fromEntries(['matchHostnames', 'matchDomains', 'getBattery', 'notify', 'getModifierKeys', 'getSystemInfo', 'getPowerInfo', 'isAppRunning'].map((name) => [name, () => () => ({})]));"];
    NSRegularExpression *exported = [NSRegularExpression regularExpressionWithPattern:@"^(export default |module\\.exports = )" options:NSRegularExpressionAnchorsMatchLines error:nil];
    [js evaluateScript:[exported stringByReplacingMatchesInString:config options:0 range:NSMakeRange(0, config.length) withTemplate:@"var adoPocketRead = "]];
    [js evaluateScript:@"var adoPocketOpener = { name: '', bundleId: '', path: '' }, adoPocketAddress = (href) => {"
        "const [, host, pathname, search, hash] = /^https:\\/\\/([^/]+)([^?#]*)([^#]*)(.*)/.exec(href);"
        "const old = { username: '', password: '', host, protocol: 'https', pathname, search: search.slice(1), hash: hash.slice(1) };"
        "return { href, host, hostname: host, pathname, protocol: 'https:', search, hash, port: '', origin: 'https://' + host, toString: () => href, urlString: href, url: old, opener: adoPocketOpener };"
        "};"];
    return js.exception ? nil : js;
}

int32_t pocket_finicky_opens(const uint8_t *text, uint64_t len, const uint8_t *urls, uint64_t urls_len) {
    @autoreleasepool {
        JSContext *js = finicky_read(text_of(text, len));
        if (!js) return 0;
        js[@"adoPocketAsked"] = [text_of(urls, urls_len) componentsSeparatedByString:@"\n"];
        JSValue *found = [js evaluateScript:@"(() => {"
            "const config = adoPocketRead, options = config.options || {}, opener = adoPocketOpener;"
            "const list = (l) => l === undefined || Array.isArray(l);"
            "const browser = (b) => b === null || typeof b === 'string' || typeof b === 'function' || typeof b === 'object' && typeof b.name === 'string';"
            "if (!browser(config.defaultBrowser) || !list(config.handlers) || !list(config.rewrite) || !list(options.urlShorteners)) return 0;"
            "if (!(config.handlers || []).every((h) => h.match !== undefined && browser(h.browser))) return 0;"
            "const glob = (m) => new RegExp('^' + (/^[a-z]+:/i.test(m) ? '' : 'https?://') + m.replace(/[.+?^${}()|[\\]\\\\]/g, '\\\\$&').replace(/\\*/g, '.*') + '$', 'i');"
            "const comes = (href) => {"
            "const url = adoPocketAddress(href);"
            "const hits = (m) => Array.isArray(m) ? m.some(hits) : typeof m === 'string' ? m !== '' && glob(m).test(href) : m instanceof RegExp ? m.test(href) : m(url, { opener }) === true;"
            "const first = (config.handlers || []).find((h) => hits(h.match));"
            "const to = first && (typeof first.browser === 'function' ? first.browser(url, { opener }) : first.browser);"
            "return [to, to && to.name].includes('io.github.suppa-duppa-labs.ado-pocket');"
            "};"
            "const come = adoPocketAsked.filter(comes).length;"
            "return come === adoPocketAsked.length ? 2 : come ? 3 : 1;"
            "})()"];
        return js.exception ? 0 : found.toInt32;
    }
}

// Finicky takes the name, the identifier or the path of an app, and a profile after the name.
static NSString *browser_named(NSString *name) {
    if ([name containsString:@"/"]) return [NSBundle bundleWithPath:name.stringByExpandingTildeInPath].bundleIdentifier ?: @"";
    for (NSURL *app in [NSWorkspace.sharedWorkspace URLsForApplicationsToOpenURL:[NSURL URLWithString:@"https://example.com"]]) {
        NSBundle *bundle = [NSBundle bundleWithURL:app];
        NSString *file = app.lastPathComponent;
        for (NSString *known in @[ bundle.bundleIdentifier ?: @"", file, file.stringByDeletingPathExtension, bundle.infoDictionary[@"CFBundleName"] ?: @"", bundle.infoDictionary[@"CFBundleDisplayName"] ?: @"" ])
            if (known.length && [known caseInsensitiveCompare:name] == NSOrderedSame) return bundle.bundleIdentifier ?: @"";
    }
    return [name containsString:@"."] ? name : @"";
}

int32_t pocket_finicky_passes_to(const uint8_t *text, uint64_t len, uint8_t *out, uint64_t cap) {
    @autoreleasepool {
        JSContext *js = finicky_read(text_of(text, len));
        JSValue *named = [js evaluateScript:@"(() => {"
            "const { defaultBrowser } = adoPocketRead;"
            "const to = typeof defaultBrowser === 'function' ? defaultBrowser(adoPocketAddress('https://example.com/'), { opener: adoPocketOpener }) : defaultBrowser;"
            "return typeof to === 'string' ? to.split(':')[0] : to && typeof to.name === 'string' ? to.name : '';"
            "})()"];
        return !js || js.exception ? 0 : hand_out(browser_named(named.toString), out, cap);
    }
}

int32_t pocket_turned(const uint8_t *text, uint64_t len, float size, uint32_t face, float r, float g, float b, float scale, uint32_t *w, uint32_t *h) {
    CTFontRef font = font_of(size, face);
    if (!font || len == 0) return 0;
    @autoreleasepool {
        g_pixels = nil;
        CGColorSpaceRef linear = CGColorSpaceCreateWithName(kCGColorSpaceLinearSRGB);
        CGColorRef color = CGColorCreate(linear, (CGFloat[]){r, g, b, 1});
        CGColorSpaceRelease(linear);
        NSDictionary *look = @{(id)kCTFontAttributeName : (__bridge id)font, (id)kCTForegroundColorAttributeName : (__bridge id)color};
        CTLineRef line = CTLineCreateWithAttributedString((__bridge CFAttributedStringRef)[[NSAttributedString alloc] initWithString:text_of(text, len) attributes:look]);
        CGColorRelease(color);
        double up, down;
        double along = CTLineGetTypographicBounds(line, &up, &down, NULL);
        size_t wide = (size_t)ceil((up + down) * scale), tall = (size_t)ceil(along * scale);
        NSMutableData *out = [NSMutableData dataWithLength:wide * tall * 4];
        CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
        CGContextRef c = CGBitmapContextCreate(out.mutableBytes, wide, tall, 8, wide * 4, space, (CGBitmapInfo)kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big);
        CGColorSpaceRelease(space);
        if (c) {
            CGContextTranslateCTM(c, 0, tall);
            CGContextScaleCTM(c, scale, scale);
            CGContextRotateCTM(c, -M_PI_2);
            CGContextSetTextPosition(c, 0, down);
            CTLineDraw(line, c);
            CGContextRelease(c);
            g_pixels = out;
            *w = (uint32_t)wide;
            *h = (uint32_t)tall;
        }
        CFRelease(line);
        return g_pixels != nil;
    }
}

int32_t pocket_qr(const uint8_t *text, uint64_t len, uint32_t most, uint32_t *side) {
    @autoreleasepool {
        g_pixels = nil;
        CIFilter *maker = [CIFilter filterWithName:@"CIQRCodeGenerator" withInputParameters:@{@"inputMessage" : [NSData dataWithBytes:text length:(NSUInteger)len], @"inputCorrectionLevel" : @"M"}];
        CIImage *code = maker.outputImage;
        if (!code) return 0;
        size_t n = (size_t)code.extent.size.width, scale = most / n;
        CIContext *context = [CIContext contextWithOptions:@{kCIContextWorkingColorSpace : NSNull.null}];
        CGImageRef small = [context createCGImage:code fromRect:code.extent];
        if (!small || scale == 0) {
            if (small) CGImageRelease(small);
            return 0;
        }
        NSMutableData *out = [NSMutableData dataWithLength:n * scale * n * scale * 4];
        CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
        CGContextRef c = CGBitmapContextCreate(out.mutableBytes, n * scale, n * scale, 8, n * scale * 4, space, (CGBitmapInfo)kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big);
        CGColorSpaceRelease(space);
        if (c) {
            CGContextSetInterpolationQuality(c, kCGInterpolationNone);
            CGContextDrawImage(c, CGRectMake(0, 0, n * scale, n * scale), small);
            CGContextRelease(c);
            g_pixels = out;
            *side = (uint32_t)(n * scale);
        }
        CGImageRelease(small);
        return g_pixels != nil;
    }
}

static dispatch_queue_t g_engine_queue;
static NSTask *g_engine;
static NSFileHandle *g_engine_input;
static uint64_t g_engine_round;

// The engine puts away what it shares with phones once its input closes, so it is given time to.
static void stop_engine(void) {
    NSTask *t = g_engine;
    g_engine = nil;
    [g_engine_input closeAndReturnError:nil];
    g_engine_input = nil;
    for (int i = 0; i < 60 && t.running; i++) usleep(100 * 1000);
    if (t.running) kill(t.processIdentifier, SIGKILL);
}

static void start_engine(NSString *program, NSData *settings, NSString *log, uint64_t round) {
    NSTask *t = [NSTask new];
    NSPipe *input = [NSPipe pipe], *output = [NSPipe pipe];
    [NSFileManager.defaultManager createDirectoryAtPath:log.stringByDeletingLastPathComponent withIntermediateDirectories:YES attributes:@{NSFilePosixPermissions : @0700} error:nil];
    [NSFileManager.defaultManager createFileAtPath:log contents:nil attributes:@{NSFilePosixPermissions : @0600}];
    t.executableURL = [NSURL fileURLWithPath:program];
    t.standardInput = input;
    t.standardOutput = output;
    t.standardError = [NSFileHandle fileHandleForWritingAtPath:log] ?: NSFileHandle.fileHandleWithNullDevice;
    t.terminationHandler = ^(NSTask *ended) {
        post(EventEngine, round, 0, nil);
    };
    NSMutableData *heard = [NSMutableData data];
    output.fileHandleForReading.readabilityHandler = ^(NSFileHandle *from) {
        NSData *more = from.availableData;
        [heard appendData:more];
        if (more.length && !memchr(heard.bytes, '\n', heard.length)) return;
        from.readabilityHandler = nil;
        NSDictionary *ready = heard.length ? [NSJSONSerialization JSONObjectWithData:heard options:0 error:nil] : nil;
        int32_t port = [ready isKindOfClass:[NSDictionary class]] ? [ready[@"port"] intValue] : 0;
        if (port > 0) post(EventEngine, round, port, nil);
    };
    if (![t launchAndReturnError:nil]) {
        output.fileHandleForReading.readabilityHandler = nil;
        post(EventEngine, round, 0, nil);
        return;
    }
    g_engine = t;
    g_engine_input = input.fileHandleForWriting;
    fcntl(g_engine_input.fileDescriptor, F_SETNOSIGPIPE, 1);
    [g_engine_input writeData:settings error:nil];
}

uint64_t pocket_engine(const uint8_t *program, uint64_t program_len, const uint8_t *settings, uint64_t settings_len, const uint8_t *log, uint64_t log_len) {
    if (!g_engine_queue) g_engine_queue = dispatch_queue_create("pocket.engine", DISPATCH_QUEUE_SERIAL);
    uint64_t round = ++g_engine_round;
    NSString *path = text_of(program, program_len), *to = text_of(log, log_len);
    NSData *line = [NSData dataWithBytes:settings length:(NSUInteger)settings_len];
    dispatch_async(g_engine_queue, ^{
        stop_engine();
        if (path.length) start_engine(path, line, to, round);
    });
    return round;
}

static int run_tool(NSString *path, NSArray<NSString *> *arguments) {
    NSTask *t = [NSTask new];
    t.executableURL = [NSURL fileURLWithPath:path];
    t.arguments = arguments;
    t.standardOutput = NSFileHandle.fileHandleWithNullDevice;
    t.standardError = NSFileHandle.fileHandleWithNullDevice;
    if (![t launchAndReturnError:nil]) return -1;
    [t waitUntilExit];
    return t.terminationStatus;
}

static BOOL same_signer(NSURL *app) {
    SecCodeRef me = NULL;
    SecStaticCodeRef mine = NULL, theirs = NULL;
    SecRequirementRef rule = NULL;
    BOOL ok = SecCodeCopySelf(kSecCSDefaultFlags, &me) == errSecSuccess
        && SecCodeCopyStaticCode(me, kSecCSDefaultFlags, &mine) == errSecSuccess
        && SecCodeCopyDesignatedRequirement(mine, kSecCSDefaultFlags, &rule) == errSecSuccess
        && SecStaticCodeCreateWithPath((__bridge CFURLRef)app, kSecCSDefaultFlags, &theirs) == errSecSuccess
        && SecStaticCodeCheckValidity(theirs, kSecCSStrictValidate | kSecCSCheckAllArchitectures | kSecCSCheckNestedCode, rule) == errSecSuccess;
    if (me) CFRelease(me);
    if (mine) CFRelease(mine);
    if (theirs) CFRelease(theirs);
    if (rule) CFRelease(rule);
    return ok;
}

static NSString *install(NSURL *zip, NSString *version) {
    NSFileManager *files = NSFileManager.defaultManager;
    NSURL *here = NSBundle.mainBundle.bundleURL;
    if (![here.pathExtension isEqualToString:@"app"]) return @"This copy can't update itself";
    if (![files isWritableFileAtPath:here.URLByDeletingLastPathComponent.path]) return @"Move ADO Pocket to Applications first";
    NSURL *room = [files URLForDirectory:NSItemReplacementDirectory inDomain:NSUserDomainMask appropriateForURL:here create:YES error:nil];
    if (!room) return @"There is no room to unpack the update";
    NSString *problem = nil;
    if (run_tool(@"/usr/bin/ditto", @[ @"-x", @"-k", zip.path, room.path ]) != 0) problem = @"The download is damaged";
    NSURL *fresh = nil;
    for (NSURL *u in [files contentsOfDirectoryAtURL:room includingPropertiesForKeys:nil options:0 error:nil])
        if ([u.pathExtension isEqualToString:@"app"]) fresh = u;
    NSDictionary *info = fresh ? [NSDictionary dictionaryWithContentsOfURL:[fresh URLByAppendingPathComponent:@"Contents/Info.plist"]] : nil;
    if (!problem && (![info[@"CFBundleIdentifier"] isEqual:NSBundle.mainBundle.bundleIdentifier] || ![info[@"CFBundleShortVersionString"] isEqual:version] || !same_signer(fresh)))
        problem = @"The download is not a genuine ADO Pocket";
    if (!problem) {
        NSError *error = nil;
        if (![files replaceItemAtURL:here withItemAtURL:fresh backupItemName:nil options:NSFileManagerItemReplacementUsingNewMetadataOnly resultingItemURL:nil error:&error])
            problem = error.localizedDescription ?: @"The update could not be put in place";
    }
    [files removeItemAtURL:room error:nil];
    return problem;
}

void pocket_update(const uint8_t *url, uint64_t url_len, const uint8_t *version, uint64_t version_len) {
    NSString *want = text_of(version, version_len);
    NSURL *from = [NSURL URLWithString:text_of(url, url_len)];
    void (^finish)(NSString *) = ^(NSString *problem) {
        post(EventUpdate, 0, problem ? 0 : 1, [problem dataUsingEncoding:NSUTF8StringEncoding]);
    };
    if (!from) return finish(@"The update has no download");
    NSURLSession *web = [NSURLSession sessionWithConfiguration:plain_configuration(60)];
    [[web downloadTaskWithURL:from completionHandler:^(NSURL *file, NSURLResponse *response, NSError *error) {
        if (error || ((NSHTTPURLResponse *)response).statusCode != 200) return finish(@"The update could not be downloaded");
        finish(install(file, want));
    }] resume];
    [web finishTasksAndInvalidate];
}

void pocket_relaunch(void) {
    NSTask *t = [NSTask new];
    t.executableURL = [NSURL fileURLWithPath:@"/bin/sh"];
    t.arguments = @[ @"-c", @"while kill -0 \"$1\" 2>/dev/null; do sleep 0.1; done; exec /usr/bin/open \"$2\"", @"sh", [NSString stringWithFormat:@"%d", getpid()], NSBundle.mainBundle.bundlePath ];
    [t launchAndReturnError:nil];
}

@interface PocketTray : NSObject
@end
@implementation PocketTray
- (void)pick:(NSMenuItem *)item {
    post(EventTray, 0, 0, [item.representedObject dataUsingEncoding:NSUTF8StringEncoding]);
}
@end

// The first line is the count beside the icon and whether a line has news; each line after it is an item's kind, text,
// what a click sends back, keys, and whether it has news. Nothing at all takes the icon away.
void pocket_tray(const uint8_t *menu, uint64_t len) {
    static NSStatusItem *item;
    static PocketTray *tray;
    static NSImage *dot;
    if (len == 0) {
        if (item) [NSStatusBar.systemStatusBar removeStatusItem:item];
        item = nil;
        return;
    }
    if (!item) {
        item = [NSStatusBar.systemStatusBar statusItemWithLength:NSVariableStatusItemLength];
        NSImage *glyph = [NSImage imageWithSystemSymbolName:@"arrow.triangle.pull" accessibilityDescription:@"ADO Pocket"];
        glyph.template = YES;
        item.button.image = glyph;
        item.button.imagePosition = NSImageLeading;
    }
    if (!tray) {
        tray = [PocketTray new];
        dot = [[NSImage imageWithSystemSymbolName:@"circle.fill" accessibilityDescription:@"New activity"] imageWithSymbolConfiguration:[NSImageSymbolConfiguration configurationWithPointSize:6 weight:NSFontWeightRegular]];
        dot.template = YES;
    }
    NSArray<NSString *> *lines = [text_of(menu, len) componentsSeparatedByString:@"\n"];
    NSArray<NSString *> *top = [lines.firstObject componentsSeparatedByString:@"\t"];
    NSString *count = top.firstObject ?: @"";
    BOOL news = top.count > 1 && top[1].length > 0;
    item.button.title = news ? (count.length ? [count stringByAppendingString:@" •"] : @"•") : count;
    NSMutableArray<NSString *> *said = [NSMutableArray arrayWithObject:@"ADO Pocket"];
    if (count.length) [said addObject:[count stringByAppendingString:@" waiting for your review"]];
    if (news) [said addObject:@"new activity"];
    item.button.accessibilityLabel = [said componentsJoinedByString:@", "];
    NSMenu *m = [NSMenu new];
    m.autoenablesItems = NO;
    for (NSUInteger i = 1; i < lines.count; i++) {
        NSArray<NSString *> *f = [lines[i] componentsSeparatedByString:@"\t"];
        if (f.count < 5) continue;
        if ([f[0] isEqualToString:@"rule"]) [m addItem:NSMenuItem.separatorItem];
        else if ([f[0] isEqualToString:@"head"]) [m addItem:[NSMenuItem sectionHeaderWithTitle:f[1]]];
        else {
            NSMenuItem *it = [m addItemWithTitle:f[1] action:@selector(pick:) keyEquivalent:@""];
            set_keys(it, f[3]);
            it.target = tray;
            it.representedObject = f[2];
            it.enabled = f[2].length > 0;
            if (f[4].length) {
                it.onStateImage = dot;
                it.state = NSControlStateValueOn;
                it.accessibilityLabel = [@"New activity, " stringByAppendingString:f[1]];
            }
        }
    }
    item.menu = m;
}

// The errands around Finicky run one after the other, and each answers with one event that carries its number.
enum { ErrandInstall = 1, ErrandDefault = 2, ErrandStart = 3, ErrandRemove = 4 };

#define SIGNED_BY_FINICKY "anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = C3XWNKDP3M and notarized"

static NSString *g_finicky_ready;

static dispatch_queue_t errands(void) {
    static dispatch_queue_t queue;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        queue = dispatch_queue_create("pocket.errands", DISPATCH_QUEUE_SERIAL);
    });
    return queue;
}

static void errand_done(uint64_t errand, NSString *problem, NSString *result) {
    post(EventErrand, errand, problem ? 0 : 1, [(problem ?: result ?: @"") dataUsingEncoding:NSUTF8StringEncoding]);
}

@interface PocketOnlyHttps : NSObject <NSURLSessionTaskDelegate>
@end
@implementation PocketOnlyHttps
- (void)URLSession:(NSURLSession *)session
                          task:(NSURLSessionTask *)task
    willPerformHTTPRedirection:(NSHTTPURLResponse *)response
                    newRequest:(NSURLRequest *)request
             completionHandler:(void (^)(NSURLRequest *))done {
    done([request.URL.scheme isEqualToString:@"https"] ? request : nil);
}
@end

static BOOL satisfies(NSURL *file, NSString *rule, SecCSFlags how) {
    SecStaticCodeRef code = NULL;
    SecRequirementRef wanted = NULL;
    BOOL ok = SecRequirementCreateWithString((__bridge CFStringRef)rule, kSecCSDefaultFlags, &wanted) == errSecSuccess
        && SecStaticCodeCreateWithPath((__bridge CFURLRef)file, kSecCSDefaultFlags, &code) == errSecSuccess
        && SecStaticCodeCheckValidity(code, how, wanted) == errSecSuccess;
    if (code) CFRelease(code);
    if (wanted) CFRelease(wanted);
    return ok;
}

static BOOL is_finicky(NSURL *app) {
    return satisfies(app, @"identifier \"se.johnste.finicky\" and " SIGNED_BY_FINICKY, kSecCSStrictValidate | kSecCSCheckAllArchitectures | kSecCSCheckNestedCode);
}

static NSString *sha256_of(NSURL *file) {
    NSData *data = [NSData dataWithContentsOfURL:file options:NSDataReadingMappedIfSafe error:nil];
    if (!data) return @"";
    uint8_t digest[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256(data.bytes, (CC_LONG)data.length, digest);
    NSMutableString *text = [NSMutableString string];
    for (int i = 0; i < CC_SHA256_DIGEST_LENGTH; i++) [text appendFormat:@"%02x", digest[i]];
    return text;
}

// Asked for help it answers and stops, before it looks at the default browser or opens a window.
static BOOL finicky_runs(NSURL *app) {
    NSTask *t = [NSTask new];
    t.executableURL = [app URLByAppendingPathComponent:@"Contents/MacOS/Finicky"];
    t.arguments = @[ @"-h" ];
    t.standardOutput = NSFileHandle.fileHandleWithNullDevice;
    t.standardError = NSFileHandle.fileHandleWithNullDevice;
    if (![t launchAndReturnError:nil]) return NO;
    for (int i = 0; i < 300 && t.running; i++) usleep(100 * 1000);
    if (t.running) {
        kill(t.processIdentifier, SIGKILL);
        return NO;
    }
    return t.terminationStatus == 0;
}

static void quit_finicky(void) {
    NSArray<NSRunningApplication *> *running = [NSRunningApplication runningApplicationsWithBundleIdentifier:FINICKY];
    for (NSRunningApplication *r in running) [r terminate];
    for (int i = 0; i < 80; i++) {
        BOOL left = NO;
        for (NSRunningApplication *r in running) {
            if (kill(r.processIdentifier, 0) != 0) continue;
            left = YES;
            if (i == 50) [r forceTerminate];
        }
        if (!left) return;
        usleep(100 * 1000);
    }
}

static NSURL *finicky_room(void) {
    NSURL *caches = [NSFileManager.defaultManager URLForDirectory:NSCachesDirectory inDomain:NSUserDomainMask appropriateForURL:nil create:YES error:nil];
    return [caches URLByAppendingPathComponent:@"io.github.suppa-duppa-labs.ado-pocket/Finicky"];
}

static void clear_room(NSURL *room) {
    NSURL *disk = [room URLByAppendingPathComponent:@"disk"];
    NSNumber *mounted = nil;
    [disk getResourceValue:&mounted forKey:NSURLIsVolumeKey error:nil];
    if (mounted.boolValue && run_tool(@"/usr/bin/hdiutil", @[ @"detach", @"-quiet", @"-force", disk.path ]) != 0) return;
    [NSFileManager.defaultManager removeItemAtURL:room error:nil];
}

static NSURL *applications(void) {
    NSFileManager *files = NSFileManager.defaultManager;
    if ([files isWritableFileAtPath:@"/Applications"]) return [NSURL fileURLWithPath:@"/Applications"];
    return [files URLForDirectory:NSApplicationDirectory inDomain:NSUserDomainMask appropriateForURL:nil create:YES error:nil];
}

static NSString *put_in_place(NSURL *fresh, NSString *old, NSString *aside, NSURL *place) {
    NSFileManager *files = NSFileManager.defaultManager;
    if (old.length) {
        quit_finicky();
        [files createDirectoryAtPath:aside.stringByDeletingLastPathComponent withIntermediateDirectories:YES attributes:nil error:nil];
        if (![files moveItemAtPath:old toPath:aside error:nil]) return @"The old Finicky could not be replaced";
    }
    if ([files moveItemAtURL:fresh toURL:place error:nil]) return nil;
    if (old.length) [files moveItemAtPath:aside toPath:old error:nil];
    return @"Finicky could not be put in Applications";
}

static NSString *install_finicky(NSURL *image, NSString *hash, NSString *version, NSString *old, NSString *aside, NSURL *place) {
    NSFileManager *files = NSFileManager.defaultManager;
    NSString *fake = @"The download is not a genuine Finicky";
    if (![sha256_of(image) isEqualToString:hash] || !satisfies(image, @SIGNED_BY_FINICKY, kSecCSStrictValidate)) return fake;
    if (!place || [files fileExistsAtPath:place.path] != [old isEqualToString:place.path]) return @"Finicky could not be put in Applications";
    NSURL *disk = [image.URLByDeletingLastPathComponent URLByAppendingPathComponent:@"disk"];
    [files createDirectoryAtURL:disk withIntermediateDirectories:YES attributes:nil error:nil];
    if (run_tool(@"/usr/bin/hdiutil", @[ @"attach", @"-quiet", @"-nobrowse", @"-noautoopen", @"-readonly", @"-mountpoint", disk.path, image.path ]) != 0) return @"Finicky could not be unpacked";
    NSURL *room = [files URLForDirectory:NSItemReplacementDirectory inDomain:NSUserDomainMask appropriateForURL:place create:YES error:nil];
    NSURL *fresh = [room URLByAppendingPathComponent:@"Finicky.app"];
    NSString *problem = nil;
    if (!room || run_tool(@"/usr/bin/ditto", @[ [disk URLByAppendingPathComponent:@"Finicky.app"].path, fresh.path ]) != 0) problem = @"There is no room for Finicky";
    else if (!is_finicky(fresh) || ![version_of(fresh) isEqualToString:version]) problem = fake;
    else if (!finicky_runs(fresh)) problem = @"Finicky does not run on this Mac";
    else problem = put_in_place(fresh, old, aside, place);
    if (room) [files removeItemAtURL:room error:nil];
    return problem;
}

void pocket_finicky_install(const uint8_t *url, uint64_t url_len, const uint8_t *hash, uint64_t hash_len, const uint8_t *version, uint64_t version_len, const uint8_t *old, uint64_t old_len, const uint8_t *aside, uint64_t aside_len) {
    NSURL *from = [NSURL URLWithString:text_of(url, url_len)];
    NSString *digest = text_of(hash, hash_len), *want = text_of(version, version_len), *before = text_of(old, old_len), *kept = text_of(aside, aside_len);
    NSURLSessionConfiguration *how = plain_configuration(60);
    how.timeoutIntervalForResource = 30 * 60;
    NSURLSession *web = [NSURLSession sessionWithConfiguration:how delegate:[PocketOnlyHttps new] delegateQueue:nil];
    [[web downloadTaskWithURL:from completionHandler:^(NSURL *file, NSURLResponse *response, NSError *error) {
        NSURL *room = finicky_room(), *image = [room URLByAppendingPathComponent:@"Finicky.dmg"];
        NSFileManager *files = NSFileManager.defaultManager;
        clear_room(room);
        [files createDirectoryAtURL:room withIntermediateDirectories:YES attributes:nil error:nil];
        if (error || ((NSHTTPURLResponse *)response).statusCode != 200 || ![files moveItemAtURL:file toURL:image error:nil]) return errand_done(ErrandInstall, @"Finicky could not be downloaded", nil);
        dispatch_async(errands(), ^{
            NSURL *place = before.length ? [NSURL fileURLWithPath:before] : [applications() URLByAppendingPathComponent:@"Finicky.app"];
            NSString *problem = install_finicky(image, digest, want, before, kept, place);
            clear_room(room);
            if (!problem) LSRegisterURL((__bridge CFURLRef)place, true);
            errand_done(ErrandInstall, problem, place.path);
        });
    }] resume];
    [web finishTasksAndInvalidate];
}

static BOOL opens(NSURL *app, NSString *scheme) {
    NSURL *now = [NSWorkspace.sharedWorkspace URLForApplicationToOpenURL:[NSURL URLWithString:[scheme stringByAppendingString:@"://example.com"]]];
    return now && [[NSBundle bundleWithURL:now].bundleIdentifier isEqualToString:[NSBundle bundleWithURL:app].bundleIdentifier];
}

static void make_default(NSURL *app, NSArray<NSString *> *schemes) {
    NSString *scheme = schemes.firstObject;
    if (!scheme) return errand_done(ErrandDefault, nil, nil);
    NSArray<NSString *> *rest = [schemes subarrayWithRange:NSMakeRange(1, schemes.count - 1)];
    if (opens(app, scheme)) return make_default(app, rest);
    [NSWorkspace.sharedWorkspace setDefaultApplicationAtURL:app toOpenURLsWithScheme:scheme completionHandler:^(NSError *error) {
        dispatch_async(errands(), ^{
            for (int i = 0; i < 50 && !error && !opens(app, scheme); i++) usleep(100 * 1000);
            if (opens(app, scheme)) make_default(app, rest);
            else errand_done(ErrandDefault, @"The default browser was not changed", nil);
        });
    }];
}

void pocket_make_default(const uint8_t *browser, uint64_t len) {
    NSString *name = text_of(browser, len);
    dispatch_async(errands(), ^{
        BOOL finicky = [name isEqualToString:FINICKY];
        NSURL *app = finicky ? finicky_app() : [NSWorkspace.sharedWorkspace URLForApplicationWithBundleIdentifier:name] ?: [NSWorkspace.sharedWorkspace URLForApplicationWithBundleIdentifier:@"com.apple.Safari"];
        if (!app || (finicky && !finicky_runs(app))) return errand_done(ErrandDefault, @"Finicky does not run on this Mac", nil);
        make_default(app, @[ @"http", @"https" ]);
    });
}

static BOOL finicky_answered(NSString *url) {
    @synchronized(FINICKY) {
        if (![url isEqualToString:g_finicky_ready]) return NO;
        g_finicky_ready = nil;
    }
    errand_done(ErrandStart, nil, nil);
    return YES;
}

static void finicky_silent(NSString *ready) {
    @synchronized(FINICKY) {
        if (g_finicky_ready != ready) return;
        g_finicky_ready = nil;
    }
    errand_done(ErrandStart, @"Finicky did not start", nil);
}

// Started with an address it opens no window. The rule sends this one back here, which shows that Finicky reads it.
void pocket_finicky_start(const uint8_t *ready, uint64_t len) {
    NSString *url = text_of(ready, len);
    dispatch_async(errands(), ^{
        quit_finicky();
        @synchronized(FINICKY) {
            g_finicky_ready = url;
        }
        NSURL *app = finicky_app();
        if (!app) return finicky_silent(url);
        NSWorkspaceOpenConfiguration *how = [NSWorkspaceOpenConfiguration configuration];
        how.activates = NO;
        how.addsToRecentItems = NO;
        [NSWorkspace.sharedWorkspace openURLs:@[ [NSURL URLWithString:url] ] withApplicationAtURL:app configuration:how completionHandler:^(NSRunningApplication *running, NSError *error) {
            if (error) finicky_silent(url);
        }];
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 30 * NSEC_PER_SEC), errands(), ^{
            finicky_silent(url);
        });
    });
}

// Quits Finicky, and takes away the one at `app` and puts back the one kept `aside` when they are given.
void pocket_finicky_remove(const uint8_t *app, uint64_t app_len, const uint8_t *aside, uint64_t aside_len, const uint8_t *old, uint64_t old_len) {
    NSString *ours = text_of(app, app_len), *kept = text_of(aside, aside_len), *place = text_of(old, old_len);
    dispatch_async(errands(), ^{
        NSFileManager *files = NSFileManager.defaultManager;
        quit_finicky();
        NSError *error = nil;
        if (ours.length && is_finicky([NSURL fileURLWithPath:ours])) [files removeItemAtPath:ours error:&error];
        if (kept.length && [files fileExistsAtPath:kept] && [files moveItemAtPath:kept toPath:place error:&error]) LSRegisterURL((__bridge CFURLRef)[NSURL fileURLWithPath:place], true);
        clear_room(finicky_room());
        errand_done(ErrandRemove, error ? @"Finicky could not be removed" : nil, nil);
    });
}

void pocket_finicky_discard(const uint8_t *aside, uint64_t len) {
    NSURL *kept = [NSURL fileURLWithPath:text_of(aside, len)];
    dispatch_async(errands(), ^{
        NSURL *named = [kept URLByAppendingPathExtension:@"app"];
        if ([NSFileManager.defaultManager moveItemAtURL:kept toURL:named error:nil]) [NSFileManager.defaultManager trashItemAtURL:named resultingItemURL:nil error:nil];
    });
}

static NSURL *browser_app(NSString *ident) {
    NSURL *app = [NSWorkspace.sharedWorkspace URLForApplicationWithBundleIdentifier:ident];
    return app && ![app.path containsString:@"/.Trash/"] && [NSFileManager.defaultManager fileExistsAtPath:app.path] ? app : nil;
}

// Which of these browsers this Mac has, one a line, with 1 behind those that run.
int32_t pocket_browsers(const uint8_t *idents, uint64_t len, uint8_t *out, uint64_t cap) {
    NSMutableArray *found = [NSMutableArray array];
    for (NSString *ident in [text_of(idents, len) componentsSeparatedByString:@"\n"])
        if (browser_app(ident)) [found addObject:[NSString stringWithFormat:@"%@ %d", ident, [NSRunningApplication runningApplicationsWithBundleIdentifier:ident].count > 0]];
    return hand_out([found componentsJoinedByString:@"\n"], out, cap);
}

// The browser of every native/link.m that runs, one a line. Each holds a lock on a file named after its browser and its process.
int32_t pocket_joined(const uint8_t *marks, uint64_t len, uint8_t *out, uint64_t cap) {
    NSString *folder = text_of(marks, len);
    NSMutableArray *found = [NSMutableArray array];
    for (NSString *name in [NSFileManager.defaultManager contentsOfDirectoryAtPath:folder error:nil]) {
        const char *path = [folder stringByAppendingPathComponent:name].fileSystemRepresentation;
        int fd = open(path, O_RDONLY | O_CLOEXEC);
        if (fd < 0) continue;
        if (flock(fd, LOCK_SH | LOCK_NB) == 0) unlink(path);
        else [found addObject:name.stringByDeletingPathExtension];
        close(fd);
    }
    return hand_out([found componentsJoinedByString:@"\n"], out, cap);
}

static void open_extensions(NSString *browser, NSString *page) {
    NSURL *app = browser_app(browser);
    if (app) [NSWorkspace.sharedWorkspace openURLs:@[ [NSURL URLWithString:page] ] withApplicationAtURL:app configuration:[NSWorkspaceOpenConfiguration configuration] completionHandler:nil];
}

static double eased(double from, double to, double now) {
    double x = MAX(0, MIN(1, (now - from) / (to - from)));
    return x * x * (3 - 2 * x);
}

// Shows on a small extensions page which switch to turn on, and then where the folder goes.
@interface PocketLesson : NSView {
@public
    BOOL asks_first, on_left;
    double now;
}
@end
@implementation PocketLesson
- (BOOL)isFlipped {
    return YES;
}
- (void)drawRect:(NSRect)dirty {
    NSColor *accent = NSColor.systemBlueColor, *faint = [NSColor.labelColor colorWithAlphaComponent:0.12];
    double wide = self.bounds.size.width, high = self.bounds.size.height;
    double on = eased(1.1, 1.4, now), carried = eased(2.2, 3.6, now), dropped = eased(3.8, 4.1, now);

    NSBezierPath *page = [NSBezierPath bezierPathWithRoundedRect:NSInsetRect(self.bounds, 0.5, 0.5) xRadius:9 yRadius:9];
    [NSColor.textBackgroundColor setFill];
    [page fill];
    [faint setStroke];
    [page stroke];
    [faint setFill];
    NSRectFillUsingOperation(NSMakeRect(1, 40, wide - 2, 1), NSCompositingOperationSourceOver);

    NSDictionary *plain = @{NSFontAttributeName : [NSFont systemFontOfSize:12], NSForegroundColorAttributeName : NSColor.labelColor};
    [@"Extensions" drawAtPoint:NSMakePoint(14, 12) withAttributes:@{NSFontAttributeName : [NSFont systemFontOfSize:13 weight:NSFontWeightSemibold], NSForegroundColorAttributeName : NSColor.labelColor}];
    NSSize named = [@"Developer mode" sizeWithAttributes:plain];
    NSRect track = on_left ? NSMakeRect(14 + named.width + 8, high - 32, 32, 18) : NSMakeRect(wide - 46, 11, 32, 18);
    [@"Developer mode" drawAtPoint:NSMakePoint(NSMinX(track) - 8 - named.width, NSMidY(track) - named.height / 2) withAttributes:plain];
    [[[NSColor.labelColor colorWithAlphaComponent:0.25] blendedColorWithFraction:on ofColor:accent] setFill];
    [[NSBezierPath bezierPathWithRoundedRect:track xRadius:9 yRadius:9] fill];
    [NSColor.whiteColor setFill];
    [[NSBezierPath bezierPathWithOvalInRect:NSMakeRect(NSMinX(track) + 2 + 14 * on, NSMinY(track) + 2, 14, 14)] fill];

    NSRect field = NSMakeRect(on_left ? NSMaxX(track) + 14 : 14, 54, 0, high - 68);
    field.size.width = wide - 14 - NSMinX(field);
    if (asks_first && on > 0) {
        NSRect load = NSMakeRect(NSMinX(field), 54, 104, 22);
        [[accent colorWithAlphaComponent:on] setStroke];
        [[NSBezierPath bezierPathWithRoundedRect:NSInsetRect(load, 0.5, 0.5) xRadius:11 yRadius:11] stroke];
        NSDictionary *small = @{NSFontAttributeName : [NSFont systemFontOfSize:11 weight:NSFontWeightMedium], NSForegroundColorAttributeName : [accent colorWithAlphaComponent:on]};
        NSSize said = [@"Load unpacked" sizeWithAttributes:small];
        [@"Load unpacked" drawAtPoint:NSMakePoint(NSMidX(load) - said.width / 2, NSMidY(load) - said.height / 2) withAttributes:small];
        field.origin.y += 32;
        field.size.height -= 32;
    }
    if (carried > 0) {
        NSBezierPath *target = [NSBezierPath bezierPathWithRoundedRect:NSInsetRect(field, 1, 1) xRadius:7 yRadius:7];
        [[accent colorWithAlphaComponent:0.12 * carried] setFill];
        [target fill];
        [target setLineDash:(CGFloat[]){5, 4} count:2 phase:0];
        [[accent colorWithAlphaComponent:carried] setStroke];
        [target stroke];
    }
    NSPoint middle = NSMakePoint(NSMidX(field), NSMidY(field));
    NSPoint hand = NSMakePoint(NSMidX(track) + 40 * (1 - eased(0.3, 1, now)), NSMidY(track) + 40 * (1 - eased(0.3, 1, now)));
    if (now > 1.6) {
        double away = eased(1.6, 2.2, now);
        NSPoint start = NSMakePoint(wide / 2, high + 20);
        hand = NSMakePoint(hand.x + (start.x - hand.x) * away, hand.y + (start.y - hand.y) * away);
        if (carried > 0) hand = NSMakePoint(start.x + (middle.x - start.x) * carried, start.y + (middle.y - start.y) * carried);
    }
    if (now > 2.2) {
        double side = 40 - 6 * sin(M_PI * dropped);
        [[NSWorkspace.sharedWorkspace iconForContentType:UTTypeFolder] drawInRect:NSMakeRect(hand.x - side / 2, hand.y - side / 2, side, side) fromRect:NSZeroRect operation:NSCompositingOperationSourceOver fraction:1 respectFlipped:YES hints:nil];
    }
    if (dropped < 1) [NSCursor.arrowCursor.image drawInRect:NSMakeRect(hand.x - 4, hand.y - 4, NSCursor.arrowCursor.image.size.width, NSCursor.arrowCursor.image.size.height) fromRect:NSZeroRect operation:NSCompositingOperationSourceOver fraction:1 - dropped respectFlipped:YES hints:nil];
}
- (BOOL)isAccessibilityElement {
    return NO;
}
@end

@class PocketGuide;
static PocketGuide *g_guide;

@interface PocketFolder : NSView <NSDraggingSource> {
@public
    NSURL *folder;
    void (^let_go)(void);
}
@end
@implementation PocketFolder
- (NSImage *)icon {
    return [NSWorkspace.sharedWorkspace iconForFile:folder.path];
}
- (void)drawRect:(NSRect)dirty {
    [[NSColor.labelColor colorWithAlphaComponent:0.06] setFill];
    [[NSBezierPath bezierPathWithRoundedRect:self.bounds xRadius:9 yRadius:9] fill];
    double side = 56;
    [self.icon drawInRect:NSMakeRect(14, (self.bounds.size.height - side) / 2, side, side)];
    NSDictionary *named = @{NSFontAttributeName : [NSFont systemFontOfSize:13 weight:NSFontWeightMedium], NSForegroundColorAttributeName : NSColor.labelColor};
    NSString *name = folder.lastPathComponent;
    [name drawAtPoint:NSMakePoint(82, (self.bounds.size.height - [name sizeWithAttributes:named].height) / 2) withAttributes:named];
}
- (void)resetCursorRects {
    [self addCursorRect:self.bounds cursor:NSCursor.openHandCursor];
}
- (BOOL)acceptsFirstMouse:(NSEvent *)event {
    return YES;
}
- (void)mouseDown:(NSEvent *)event {
}
- (void)mouseUp:(NSEvent *)event {
    [self accessibilityPerformPress];
}
- (void)mouseDragged:(NSEvent *)event {
    NSPoint at = [self convertPoint:event.locationInWindow fromView:nil];
    NSDraggingItem *item = [[NSDraggingItem alloc] initWithPasteboardWriter:folder];
    [item setDraggingFrame:NSMakeRect(at.x - 28, at.y - 28, 56, 56) contents:self.icon];
    [self beginDraggingSessionWithItems:@[ item ] event:event source:self];
}
- (NSDragOperation)draggingSession:(NSDraggingSession *)session sourceOperationMaskForDraggingContext:(NSDraggingContext)context {
    return NSDragOperationCopy | NSDragOperationGeneric;
}
- (void)draggingSession:(NSDraggingSession *)session endedAtPoint:(NSPoint)point operation:(NSDragOperation)operation {
    if (operation != NSDragOperationNone) let_go();
}
- (BOOL)isAccessibilityElement {
    return YES;
}
- (NSString *)accessibilityRole {
    return NSAccessibilityButtonRole;
}
- (NSString *)accessibilityLabel {
    return [folder.lastPathComponent stringByAppendingString:@", show in Finder"];
}
- (BOOL)accessibilityPerformPress {
    [NSWorkspace.sharedWorkspace activateFileViewerSelectingURLs:@[ folder ]];
    return YES;
}
@end

@interface PocketGuide : NSObject <NSWindowDelegate> {
@public
    NSPanel *panel;
    NSTextField *says;
    PocketLesson *lesson;
    PocketFolder *folder;
    NSTimer *clock;
    NSString *browser, *page;
    BOOL done;
}
@end
@implementation PocketGuide
- (void)fill {
    double tall = ceil([says.cell cellSizeForBounds:NSMakeRect(0, 0, 328, 200)].height);
    NSView *all = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, 360, 298 + tall)];
    lesson.frame = NSMakeRect(16, 114 + tall, 328, 168);
    says.frame = NSMakeRect(16, 102, 328, tall);
    folder.frame = NSMakeRect(16, 16, 328, 74);
    for (NSView *v in @[ lesson, says, folder ]) [all addSubview:v];
    [panel setContentSize:all.frame.size];
    panel.contentView = all;
}
- (void)tick:(NSTimer *)timer {
    lesson->now = fmod(lesson->now + timer.timeInterval, 5.6);
    lesson.needsDisplay = YES;
}
- (void)start {
    if (NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion) {
        lesson->now = 5;
        return;
    }
    clock = [NSTimer scheduledTimerWithTimeInterval:1.0 / 30 target:self selector:@selector(tick:) userInfo:nil repeats:YES];
}
- (void)leave {
    panel.delegate = nil;
    [clock invalidate];
    [panel close];
}
- (void)windowWillClose:(NSNotification *)notification {
    [clock invalidate];
    if (!done) post(EventGuide, 0, 0, nil);
    if (g_guide == self) g_guide = nil;
}
@end

static PocketGuide *guide_for(NSString *browser, NSString *page, NSString *path, BOOL drops, BOOL on_left) {
    PocketGuide *g = [PocketGuide new];
    g->browser = browser;
    g->page = page;
    g->panel = [[NSPanel alloc] initWithContentRect:NSZeroRect styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskNonactivatingPanel backing:NSBackingStoreBuffered defer:YES];
    g->panel.title = NSBundle.mainBundle.infoDictionary[@"CFBundleName"] ?: @"ADO Pocket";
    g->panel.level = NSFloatingWindowLevel;
    g->panel.hidesOnDeactivate = NO;
    // Settings stops recording a shortcut when its window loses the keyboard.
    g->panel.becomesKeyOnlyIfNeeded = YES;
    g->panel.releasedWhenClosed = NO;
    g->panel.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces | NSWindowCollectionBehaviorFullScreenAuxiliary;
    g->panel.delegate = g;
    g->lesson = [PocketLesson new];
    g->lesson->asks_first = !drops;
    g->lesson->on_left = on_left;
    g->says = [NSTextField wrappingLabelWithString:drops ? @"Switch on Developer mode, then drag this folder onto the page." : @"Switch on Developer mode and choose Load unpacked. Then drag this folder into the window that opens and choose Select."];
    g->says.font = [NSFont systemFontOfSize:13];
    g->folder = [PocketFolder new];
    g->folder->folder = [NSURL fileURLWithPath:path isDirectory:YES];
    __weak PocketGuide *weak = g;
    // With Developer mode off a browser takes the folder too, and only lists its files.
    g->folder->let_go = ^{
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 4 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
            PocketGuide *now = weak;
            if (!now || now != g_guide || now->done || !drops) return;
            now->says.stringValue = @"Developer mode was still off. Switch it on, then drag the folder again.";
            open_extensions(now->browser, now->page);
        });
    };
    [g fill];
    return g;
}

void pocket_guide(const uint8_t *browser, uint64_t browser_len, const uint8_t *page, uint64_t page_len, const uint8_t *folder, uint64_t folder_len, int32_t drops, int32_t on_left) {
    PocketGuide *g = guide_for(text_of(browser, browser_len), text_of(page, page_len), text_of(folder, folder_len), drops != 0, on_left != 0);
    [g_guide leave];
    g_guide = g;
    NSRect screen = (main_window().screen ?: NSScreen.mainScreen).visibleFrame;
    [g->panel setFrameOrigin:NSMakePoint(NSMaxX(screen) - g->panel.frame.size.width - 24, NSMinY(screen) + 24)];
    [g->panel orderFrontRegardless];
    [g start];
    open_extensions(g->browser, g->page);
}

void pocket_guide_done(const uint8_t *text, uint64_t len) {
    PocketGuide *g = g_guide;
    if (!g) return;
    g->done = YES;
    [g->clock invalidate];
    if (!len) return [g->panel close];
    NSImageView *tick = [NSImageView imageViewWithImage:[NSImage imageWithSystemSymbolName:@"checkmark.circle.fill" accessibilityDescription:nil]];
    tick.symbolConfiguration = [NSImageSymbolConfiguration configurationWithPointSize:56 weight:NSFontWeightRegular];
    tick.contentTintColor = NSColor.systemGreenColor;
    tick.frame = NSMakeRect(0, NSMaxY(g->says.frame) + 24, 360, 72);
    g->says.stringValue = text_of(text, len);
    g->says.alignment = NSTextAlignmentCenter;
    [g->lesson removeFromSuperview];
    [g->folder removeFromSuperview];
    [g->panel.contentView addSubview:tick];
    NSAccessibilityPostNotificationWithUserInfo(g->panel, NSAccessibilityAnnouncementRequestedNotification, @{NSAccessibilityAnnouncementKey : g->says.stringValue});
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 3 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
        [g->panel close];
    });
}
