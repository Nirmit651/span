// Development-only, unprivileged process. Private classes never load in the
// input helper or Electron. A broken ABI can terminate only this process.
#import <AppKit/AppKit.h>
#include <poll.h>
#include <unistd.h>
#include <map>
#include <algorithm>
#include "playback-id.h"

// CoreGraphics does not publish these types. Resolve classes at runtime so a
// missing class is a normal failure. See docs/design.md for compatibility risks.
@protocol SpanDescriptor
@property(nonatomic, strong) dispatch_queue_t queue;
@property(nonatomic, strong) NSString *name;
@property(nonatomic) unsigned int maxPixelsWide, maxPixelsHigh, vendorID, productID, serialNum;
@property(nonatomic) CGSize sizeInMillimeters;
@end
@protocol SpanSettings
@property(nonatomic) unsigned int hiDPI;
@property(nonatomic, strong) NSArray *modes;
@end
@protocol SpanMode
- (instancetype)initWithWidth:(unsigned)width height:(unsigned)height refreshRate:(double)hz;
@end
@protocol SpanDisplay
- (instancetype)initWithDescriptor:(id)descriptor;
@property(readonly) CGDirectDisplayID displayID;
- (BOOL)applySettings:(id)settings;
@end

static bool classesAvailable(){
    for(NSString *name in @[@"CGVirtualDisplay", @"CGVirtualDisplayDescriptor",
                            @"CGVirtualDisplayMode", @"CGVirtualDisplaySettings"])
        if(!NSClassFromString(name))return false;
    return true;
}

using Layout=std::map<CGDirectDisplayID,CGRect>;
static Layout screens(){
    CGDirectDisplayID ids[32];
    uint32_t n=0;
    Layout result;
    if(CGGetActiveDisplayList(32,ids,&n)!=kCGErrorSuccess||n==32)return result;
    for(unsigned i=0;i<n;i++)result[ids[i]]=CGDisplayBounds(ids[i]);
    return result;
}
static bool unchanged(const Layout& before,CGDirectDisplayID owned){
    auto current=screens();
    if(!owned||!current.erase(owned)||current.size()!=before.size()||
       !CGDisplayIsActive(owned)||CGDisplayIsMain(owned)||CGDisplayIsInMirrorSet(owned))return false;
    for(auto [id,rect]:before)
        if(!current.count(id)||!CGRectEqualToRect(rect,current[id]))return false;
    return true;
}
static void tick(){
    @autoreleasepool {
        [[NSRunLoop currentRunLoop] runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.04]];
    }
}
// One cursor for all windows, including view-only shares. Never move a
// pointer that's on a user's screen or interrupt a held drag.
struct PlaybackPointer {
    CGPoint home;
    int hidden=0;
    void check(const Layout& before,CGRect playback){
        auto event=CGEventCreate(nullptr);
        if(!event)return;
        auto p=CGEventGetLocation(event);
        CFRelease(event);
        if(!CGRectContainsPoint(playback,p)){
            hidden=0;
            for(auto [id,rect]:before){
                if(!CGRectContainsPoint(rect,p))continue;
                // Leave room to move away from the shared corner.
                auto safe=CGRectInset(rect,8,8);
                if(!CGRectIsEmpty(safe))
                    home=CGPointMake(std::clamp(p.x,CGRectGetMinX(safe),CGRectGetMaxX(safe)),
                                     std::clamp(p.y,CGRectGetMinY(safe),CGRectGetMaxY(safe)));
                break;
            }
            return;
        }
        if(NSEvent.pressedMouseButtons){hidden=0;return;}
        // Give a click time to finish. Retry if a late event moves it back.
        if(++hidden>=3){
            CGWarpMouseCursorPosition(home);
            hidden=0;
        }
    }
};
static int serve(){
    if(!classesAvailable()||!NSScreen.screensHaveSeparateSpaces)return 2;
    auto before=screens();
    if(before.empty())return 3;
    CGRect right=CGRectZero;
    for(auto [id,rect]:before){
        if(spanPlaybackScreen(id)||CGDisplayIsInMirrorSet(id))return 3;
        if(CGRectGetMaxX(rect)>CGRectGetMaxX(right))right=rect;
    }
    auto main=CGDisplayBounds(CGMainDisplayID());
    PlaybackPointer pointer{CGPointMake(CGRectGetMidX(main),CGRectGetMidY(main))};
    pointer.check(before,CGRectZero);
    // One screen, independent of the stream count. Allow room for four
    // 32-point offsets plus menu and Dock clearance.
    unsigned w=std::clamp<unsigned>(main.size.width+160,1280,2432);
    unsigned h=std::clamp<unsigned>(main.size.height+224,900,1568);
    id<SpanDescriptor> desc=[NSClassFromString(@"CGVirtualDisplayDescriptor") new];
    desc.name=@"Span Playback";
    desc.queue=dispatch_get_main_queue();
    desc.vendorID=spanVendor;
    desc.productID=spanProduct;
    desc.serialNum=spanSerial;
    desc.maxPixelsWide=w*2;
    desc.maxPixelsHigh=h*2;
    desc.sizeInMillimeters=CGSizeMake(w*0.24,h*0.24);
    id<SpanMode> mode=[(id<SpanMode>)[NSClassFromString(@"CGVirtualDisplayMode") alloc]
                       initWithWidth:w height:h refreshRate:60.0];
    id<SpanSettings> settings=[NSClassFromString(@"CGVirtualDisplaySettings") new];
    settings.hiDPI=1;
    settings.modes=@[mode];
    __attribute__((objc_precise_lifetime)) id<SpanDisplay> display=
        [(id<SpanDisplay>)[NSClassFromString(@"CGVirtualDisplay") alloc] initWithDescriptor:desc];
    if(!display||![display applySettings:settings])return 4;
    auto owned=display.displayID;
    if(!owned||before.count(owned))return 4;
    for(int i=0;i<60&&(!unchanged(before,owned)||CGDisplayBounds(owned).size.width!=w);i++)tick();
    if(!unchanged(before,owned)||!spanPlaybackScreen(owned))return 5;
    // Keep the new screen away from normal pointer paths. Never reconfigure
    // an existing screen or persist an arrangement to disk.
    int x=CGRectGetMaxX(right), y=CGRectGetMaxY(right);
    CGDisplayConfigRef config=nullptr;
    if(CGBeginDisplayConfiguration(&config)!=kCGErrorSuccess)return 6;
    if(CGConfigureDisplayOrigin(config,owned,x,y)!=kCGErrorSuccess){
        CGCancelDisplayConfiguration(config);
        return 6;
    }
    if(CGCompleteDisplayConfiguration(config,kCGConfigureForSession)!=kCGErrorSuccess)return 6;
    auto ready=[&](){
        return unchanged(before,owned)&&CGRectEqualToRect(CGDisplayBounds(owned),CGRectMake(x,y,w,h));
    };
    for(int i=0;i<40&&!ready();i++)tick();
    if(!ready())return 7;
    printf("ready %u\n",owned);
    fflush(stdout);
    // Closing the parent pipe releases the display even after a parent crash.
    pollfd pipe={STDIN_FILENO,POLLIN,0};
    for(;;){
        if(poll(&pipe,1,0)!=0)return 0;
        if(!ready())return 8;
        pointer.check(before,CGRectMake(x,y,w,h));
        tick();
    }
}
int main(int argc,char** argv){@autoreleasepool {
    if(argc!=2)return 1;
    if(!strcmp(argv[1],"--probe"))return classesAvailable()?0:2;
    if(strcmp(argv[1],"--temporary"))return 1;
    [NSApplication sharedApplication];
    [NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited];
    [NSApp finishLaunching];
    @try { return serve(); }
    @catch(NSException *exception){return 9;}
}}
