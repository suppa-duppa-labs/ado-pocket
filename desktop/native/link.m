// The program a browser starts for the extension: it tells the extension which links the app shows, and opens them there.
// https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging describes what goes in and out.
#import <AppKit/AppKit.h>
#include <fcntl.h>
#include <libproc.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <unistd.h>

static NSURL *g_app;
static NSString *g_home, *g_browser, *g_mark, *g_told;
static struct stat g_self;

static void say(NSDictionary *message) {
    NSData *body = [NSJSONSerialization dataWithJSONObject:message options:0 error:nil];
    uint32_t length = (uint32_t)body.length;
    NSMutableData *out = [NSMutableData dataWithBytes:&length length:sizeof length];
    [out appendData:body];
    @synchronized(g_home) {
        for (size_t sent = 0; sent < out.length;) {
            ssize_t n = write(STDOUT_FILENO, (const char *)out.bytes + sent, out.length - sent);
            if (n <= 0) return;
            sent += (size_t)n;
        }
    }
}

static NSString *started_by(void) {
    char path[PROC_PIDPATHINFO_MAXSIZE];
    if (proc_pidpath(getppid(), path, sizeof path) <= 0) return nil;
    NSRange app = [@(path) rangeOfString:@".app/"];
    return app.length ? [NSBundle bundleWithPath:[@(path) substringToIndex:NSMaxRange(app) - 1]].bundleIdentifier : nil;
}

static void leave(void) {
    unlink(g_mark.fileSystemRepresentation);
    exit(0);
}

static BOOL is_replaced(void) {
    struct stat now;
    return stat(NSProcessInfo.processInfo.arguments[0].fileSystemRepresentation, &now) != 0 || now.st_ino != g_self.st_ino || now.st_mtimespec.tv_sec != g_self.st_mtimespec.tv_sec;
}

static void tell(void) {
    // The extension connects again, and gets the helper of the version that took the place of this one.
    if (is_replaced()) leave();
    NSData *file = [NSData dataWithContentsOfFile:[g_home stringByAppendingPathComponent:@"browsers.json"]];
    NSDictionary *kept = file ? [NSJSONSerialization JSONObjectWithData:file options:0 error:nil] : nil;
    if (![kept isKindOfClass:NSDictionary.class] || ![kept[@"patterns"] isKindOfClass:NSArray.class] || ![kept[@"off"] isKindOfClass:NSArray.class]) return;
    NSString *text = [[NSString alloc] initWithData:file encoding:NSUTF8StringEncoding];
    if ([text isEqualToString:g_told]) return;
    g_told = text;
    say([kept[@"off"] containsObject:g_browser] ? @{@"removed" : @YES} : @{@"patterns" : kept[@"patterns"]});
}

static void open_link(NSNumber *ident, NSString *url) {
    NSString *host = [NSURL URLWithString:url].host.lowercaseString;
    BOOL azure = [url hasPrefix:@"https://"] && ([host isEqualToString:@"dev.azure.com"] || [host hasSuffix:@".visualstudio.com"]);
    NSURL *link = azure ? [NSURL URLWithString:[@"ado-pocket" stringByAppendingString:[url substringFromIndex:5]]] : nil;
    if (!link || ![NSFileManager.defaultManager fileExistsAtPath:g_app.path]) return say(@{@"id" : ident, @"opened" : @NO});
    [NSWorkspace.sharedWorkspace openURLs:@[ link ] withApplicationAtURL:g_app configuration:[NSWorkspaceOpenConfiguration configuration] completionHandler:^(NSRunningApplication *app, NSError *error) {
        say(@{@"id" : ident, @"opened" : @(error == nil)});
    }];
}

static BOOL take(void *into, size_t length) {
    for (size_t have = 0; have < length;) {
        ssize_t n = read(STDIN_FILENO, (char *)into + have, length - have);
        if (n <= 0) return NO;
        have += (size_t)n;
    }
    return YES;
}

static void listen_to_browser(void) {
    uint32_t length = 0;
    while (take(&length, sizeof length) && length < 1 << 20) {
        @autoreleasepool {
            NSMutableData *body = [NSMutableData dataWithLength:length];
            if (!take(body.mutableBytes, length)) break;
            NSDictionary *message = [NSJSONSerialization JSONObjectWithData:body options:0 error:nil];
            if (![message isKindOfClass:NSDictionary.class] || ![message[@"id"] isKindOfClass:NSNumber.class] || ![message[@"url"] isKindOfClass:NSString.class]) continue;
            open_link(message[@"id"], message[@"url"]);
        }
    }
    leave();
}

int main(void) {
    @autoreleasepool {
        signal(SIGPIPE, SIG_IGN);
        NSURL *here = [NSURL fileURLWithPath:NSProcessInfo.processInfo.arguments[0]].URLByResolvingSymlinksInPath;
        stat(here.fileSystemRepresentation, &g_self);
        g_app = here.URLByDeletingLastPathComponent.URLByDeletingLastPathComponent.URLByDeletingLastPathComponent;
        NSString *name = [NSBundle bundleWithURL:g_app].infoDictionary[@"CFBundleName"] ?: @"ADO Pocket";
        NSString *person = NSProcessInfo.processInfo.environment[@"HOME"] ?: NSHomeDirectory();
        g_home = [person stringByAppendingPathComponent:[@"Library/Application Support" stringByAppendingPathComponent:name]];
        g_browser = started_by() ?: @"unknown";

        // The app sees by the lock that this runs, also when it ended without taking the file away.
        NSString *marks = [g_home stringByAppendingPathComponent:@"browsers"];
        [NSFileManager.defaultManager createDirectoryAtPath:marks withIntermediateDirectories:YES attributes:nil error:nil];
        g_mark = [marks stringByAppendingPathComponent:[NSString stringWithFormat:@"%@.%d", g_browser, getpid()]];
        open(g_mark.fileSystemRepresentation, O_CREAT | O_RDWR | O_EXLOCK | O_NONBLOCK | O_CLOEXEC, 0600);

        dispatch_queue_t telling = dispatch_queue_create("link.tell", DISPATCH_QUEUE_SERIAL);
        dispatch_source_t changes = dispatch_source_create(DISPATCH_SOURCE_TYPE_VNODE, (uintptr_t)open(g_home.fileSystemRepresentation, O_EVTONLY), DISPATCH_VNODE_WRITE, telling);
        dispatch_source_set_event_handler(changes, ^{
            tell();
        });
        dispatch_resume(changes);
        dispatch_async(telling, ^{
            tell();
        });
        dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
            listen_to_browser();
        });
        dispatch_main();
    }
}
