// Loaded into the stage by scripts/check-links.sh: the apps of this Mac are then those of the folder $APPS, whose file
// "default" names the default browser. What is asked of them goes to the file "asked", and no window shows.
#import <AppKit/AppKit.h>
#import <objc/runtime.h>

int32_t pocket_finicky_opens(const uint8_t *text, uint64_t len, const uint8_t *urls, uint64_t urls_len);

@interface NSObject (PocketLinks)
- (void)open:(NSAppleEventDescriptor *)event reply:(NSAppleEventDescriptor *)reply;
@end

static NSString *in_apps(NSString *name) { return [@(getenv("APPS")) stringByAppendingPathComponent:name]; }

static void note(NSString *what) {
    FILE *f = fopen(in_apps(@"asked").fileSystemRepresentation, "a");
    fprintf(f, "%s\n", what.UTF8String);
    fclose(f);
}

static NSArray<NSURL *> *apps_of(NSString *ident) {
    NSMutableArray *found = [NSMutableArray array];
    for (NSString *name in [NSFileManager.defaultManager contentsOfDirectoryAtPath:in_apps(@"") error:nil]) {
        NSURL *app = [NSURL fileURLWithPath:in_apps(name)];
        if ([name hasSuffix:@".app"] && (!ident || [[NSBundle bundleWithURL:app].bundleIdentifier isEqualToString:ident])) [found addObject:app];
    }
    return found;
}

static NSString *chosen(void) { return [NSString stringWithContentsOfFile:in_apps(@"default") encoding:NSUTF8StringEncoding error:nil]; }

@interface PocketApps : NSObject
@end
@implementation PocketApps
- (NSURL *)URLForApplicationToOpenURL:(NSURL *)url {
    return apps_of(chosen()).firstObject;
}
- (NSArray<NSURL *> *)URLsForApplicationsToOpenURL:(NSURL *)url {
    return apps_of(nil);
}
- (NSURL *)URLForApplicationWithBundleIdentifier:(NSString *)ident {
    return apps_of(ident).firstObject;
}
- (NSArray<NSURL *> *)URLsForApplicationsWithBundleIdentifier:(NSString *)ident {
    return apps_of(ident);
}
- (void)setDefaultApplicationAtURL:(NSURL *)app toOpenURLsWithScheme:(NSString *)scheme completionHandler:(void (^)(NSError *))done {
    NSString *ident = [NSBundle bundleWithURL:app].bundleIdentifier;
    note([NSString stringWithFormat:@"%@ %@", scheme, ident]);
    // macOS asks the person first.
    double answers_in = [NSString stringWithContentsOfFile:in_apps(@"answers-in") encoding:NSUTF8StringEncoding error:nil].doubleValue;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(answers_in * NSEC_PER_SEC)), dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        [ident writeToFile:in_apps(@"default") atomically:YES encoding:NSUTF8StringEncoding error:nil];
        done(nil);
    });
}
- (void)openURLs:(NSArray<NSURL *> *)urls withApplicationAtURL:(NSURL *)app configuration:(NSWorkspaceOpenConfiguration *)how completionHandler:(void (^)(NSRunningApplication *, NSError *))done {
    NSString *ident = [NSBundle bundleWithURL:app].bundleIdentifier, *url = urls.firstObject.absoluteString;
    note([NSString stringWithFormat:@"open %@ %@", ident, url]);
    if (done) done(nil, nil);
    if (![ident isEqualToString:@"se.johnste.finicky"]) return;
    NSData *rules = [NSData dataWithContentsOfFile:[@(getenv("ADO_POCKET_PERSON")) stringByAppendingPathComponent:@".finicky.js"]], *asked = [url dataUsingEncoding:NSUTF8StringEncoding];
    if (pocket_finicky_opens(rules.bytes, rules.length, asked.bytes, asked.length) != 2) return note(@"passed on");
    NSAppleEventDescriptor *event = [NSAppleEventDescriptor appleEventWithEventClass:kInternetEventClass eventID:kAEGetURL targetDescriptor:nil returnID:kAutoGenerateReturnID transactionID:kAnyTransactionID];
    [event setParamDescriptor:[NSAppleEventDescriptor descriptorWithString:url] forKeyword:keyDirectObject];
    [[NSClassFromString(@"PocketLinks") new] open:event reply:event];
}
+ (NSArray<NSRunningApplication *> *)runningApplicationsWithBundleIdentifier:(NSString *)ident {
    return [ident isEqualToString:@"se.johnste.finicky"] ? @[] : @[ NSRunningApplication.currentApplication ];
}
- (void)orderFrontRegardless {
    note(@"guide");
}
@end

static void replace(Class all, Class with) {
    unsigned count = 0;
    Method *methods = class_copyMethodList(with, &count);
    for (unsigned i = 0; i < count; i++) {
        Method was = class_getInstanceMethod(all, method_getName(methods[i]));
        if (was && !class_addMethod(all, method_getName(methods[i]), method_getImplementation(methods[i]), method_getTypeEncoding(was)))
            method_setImplementation(was, method_getImplementation(methods[i]));
    }
    free(methods);
}

__attribute__((constructor)) static void begin(void) {
    unsetenv("DYLD_INSERT_LIBRARIES");
    replace(NSWorkspace.class, PocketApps.class);
    replace(NSPanel.class, PocketApps.class);
    replace(object_getClass(NSRunningApplication.class), object_getClass(PocketApps.class));
}
