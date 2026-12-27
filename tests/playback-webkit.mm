// A disposable WebKit window for the Mac hardware check. No Safari profile.
#import <WebKit/WebKit.h>
#import <AppKit/AppKit.h>
int main(int argc,char **argv){@autoreleasepool {
    if(argc!=2)return 1;
    [NSApplication sharedApplication];
    [NSApp setActivationPolicy:NSApplicationActivationPolicyRegular];
    NSURL *file=[NSURL fileURLWithPath:[NSString stringWithUTF8String:argv[1]]];
    WKWebViewConfiguration *config=[WKWebViewConfiguration new];
    config.websiteDataStore=[WKWebsiteDataStore nonPersistentDataStore];
    config.mediaTypesRequiringUserActionForPlayback=WKAudiovisualMediaTypeNone;
    NSRect frame=NSMakeRect(120,160,760,500);
    NSWindow *window=[[NSWindow alloc] initWithContentRect:frame styleMask:
        NSWindowStyleMaskTitled|NSWindowStyleMaskResizable backing:NSBackingStoreBuffered defer:NO];
    WKWebView *web=[[WKWebView alloc] initWithFrame:frame configuration:config];
    window.contentView=web;
    [window bind:NSTitleBinding toObject:web withKeyPath:@"title" options:nil];
    [web loadFileURL:file allowingReadAccessToURL:file.URLByDeletingLastPathComponent];
    [window orderFront:nil];
    [NSTimer scheduledTimerWithTimeInterval:70 repeats:NO block:^(NSTimer *){exit(1);}];
    [NSApp run];
}}
