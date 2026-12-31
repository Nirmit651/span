// Exercise the real AppKit accessibility action inside a disposable process.
// No external window is selected and no system-wide input is generated.
#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#include <cassert>

static AXError focusResult=kAXErrorSuccess;
static CFBooleanRef front;
static AXError readAttribute(AXUIElementRef item,CFStringRef key,CFTypeRef* value){
    if(front&&CFEqual(key,kAXFocusedApplicationAttribute)){
        if(focusResult==kAXErrorSuccess)*value=AXUIElementCreateApplication(getpid());
        return focusResult;
    }
    if(front&&CFEqual(key,kAXFrontmostAttribute)){
        pid_t pid=0;
        assert(AXUIElementGetPid(item,&pid)==kAXErrorSuccess&&pid==getpid());
        *value=CFRetain(front);
        return kAXErrorSuccess;
    }
    return AXUIElementCopyAttributeValue(item,key,value);
}
#define AXUIElementCopyAttributeValue readAttribute
// The helper normally controls a different process. Keep this test window's
// AppKit mutation on its own main thread while the helper waits for Quartz.
static AXError setAttribute(AXUIElementRef item,CFStringRef key,CFTypeRef value){
    if([NSThread isMainThread]||!CFEqual(key,kAXPositionAttribute))
        return AXUIElementSetAttributeValue(item,key,value);
    __block AXError result;
    dispatch_sync(dispatch_get_main_queue(),^{result=AXUIElementSetAttributeValue(item,key,value);});
    return result;
}
#define AXUIElementSetAttributeValue setAttribute
#define main spanHelperMain
#include "../native/mac.mm"
#undef main
#undef AXUIElementSetAttributeValue
#undef AXUIElementCopyAttributeValue

int main(){@autoreleasepool {
    owner=getpid();
    front=kCFBooleanTrue;
    focusResult=kAXErrorNoValue;
    assert(focusedOwner());
    front=kCFBooleanFalse;
    assert(!focusedOwner());
    front=kCFBooleanTrue;
    focusResult=kAXErrorCannotComplete;
    assert(!focusedOwner());
    focusResult=kAXErrorSuccess;
    assert(focusedOwner());
    owner++;
    assert(!focusedOwner());
    front=nullptr;
    // Inspect the controller event without moving the user's cursor.
    CGPoint center=CGPointMake(471.5,310.25);
    auto event=createRecenterEvent(center);
    assert(event&&CGEventGetType(event)==kCGEventMouseMoved);
    assert(CGPointEqualToPoint(CGEventGetLocation(event),center));
    auto source=CGEventCreateSourceFromEvent(event);
    assert(source&&CGEventSourceGetLocalEventsSuppressionInterval(source)==0);
    CFRelease(source);
    CFRelease(event);
    [NSApplication sharedApplication];
    [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
    auto screen=NSScreen.screens.firstObject;
    CGPoint corner=playbackCorner(CGDisplayBounds(CGMainDisplayID()),0);
    assert(fabs(NSMaxX(screen.visibleFrame)-corner.x-8)<=1);
    assert(fabs(NSMaxY(screen.frame)-NSMinY(screen.visibleFrame)-corner.y-180)<=1);
    for(unsigned slot=1;slot<5;++slot){
        CGPoint other=playbackCorner(CGDisplayBounds(CGMainDisplayID()),slot);
        assert(other.x<corner.x&&other.y>corner.y);
        corner=other;
    }
    auto window=[[NSWindow alloc] initWithContentRect:NSMakeRect(0,0,500,320)
        styleMask:NSWindowStyleMaskTitled backing:NSBackingStoreBuffered defer:NO];
    window.title=@"Span placement check";
    auto button=[NSButton checkboxWithTitle:@"Check" target:nil action:nil];
    button.frame=NSMakeRect(180,130,140,50);
    [window.contentView addSubview:button];
    [window makeKeyAndOrderFront:nil];
    CGFloat right=0;
    for(NSScreen* screen in NSScreen.screens)right=MAX(right,NSMaxX(screen.frame));
    [window setFrameOrigin:NSMakePoint(right-1,100)];
    target=window.windowNumber;
    sourcePid=getpid();
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,300*NSEC_PER_MSEC),
        dispatch_get_global_queue(QOS_CLASS_DEFAULT,0),^{@autoreleasepool {
        Box box;
        assert(std::string(sourceState())=="visible");
        sourcePid=getpid()+1;
        assert(std::string(sourceState())=="closed"&&!bounds(box));
        sourcePid=getpid();
        assert(bounds(box)&&owner==getpid());
        assert(!reachable(box));
        Pixel near={40,100},far={300,100};
        Box edge={double(right-160),box.y,500,320};
        assert(reachable(edge,&near)&&!reachable(edge,&far));
        assert(reachable({100,100,500,320}));
        parkedPid=owner;
        id app=CFBridgingRelease(AXUIElementCreateApplication(owner));
        // The captured picture includes controls beyond the desktop edge.
        id original=selectedWindow((__bridge AXUIElementRef)app,box);
        assert(original&&moveBack(original,CGPointMake(right-240,box.y)));
        Box clipped,after;
        assert(bounds(clipped));
        Pixel inside={int(clipped.x+90),int(clipped.y+120)};
        assert(exposeClick(original,clipped,inside)&&bounds(after)&&after.x==clipped.x);
        Pixel outside={int(clipped.x+340),int(clipped.y+120)};
        assert(outside.x>right&&exposeClick(original,clipped,outside)&&bounds(after));
        assert(after.x+after.w<=right+1&&outside.x==int(after.x+340)&&outside.y==int(after.y+120));
        assert(moveBack(original,CGPointMake(box.x,box.y))&&bounds(box));
        parked=selectedWindow((__bridge AXUIElementRef)app,box);
        assert(parked);
        Position point={box.x+250,box.y+box.h-155};
        assert(point.x>right&&controlAt(point.rounded()));
        assert(mouse(point,"down",0,0));
        buttons.insert(0);
        last=point;
        releaseAll();
        dispatch_async(dispatch_get_main_queue(),^{
            assert(button.state==NSControlStateValueOff);
            dispatch_async(dispatch_get_global_queue(QOS_CLASS_DEFAULT,0),^{
                assert(mouse(point,"down",0,0));
                mouse(point,"up",0,0);
                dispatch_after(dispatch_time(DISPATCH_TIME_NOW,500*NSEC_PER_MSEC),dispatch_get_main_queue(),^{
                    assert(button.state==NSControlStateValueOn);
                    // A bare content area cannot receive an AX button press.
                    assert(!controlAt({int(box.x+55),int(box.y+100)}));
                    [window orderOut:nil];
                    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,950*NSEC_PER_MSEC),dispatch_get_main_queue(),^{
                        Box hidden;
                        assert(std::string(sourceState())=="hidden"&&!bounds(hidden));
                        parkedBox=box;
                        home=CGPointMake(100,100);
                        returnSource();
                        assert(parked&&pendingReturn&&!bounds(hidden));
                        returnSource();
                        assert(parked&&pendingReturn);
                        [window orderFront:nil];
                        [window setFrameOrigin:NSMakePoint(right-1,100)];
                        dispatch_after(dispatch_time(DISPATCH_TIME_NOW,950*NSEC_PER_MSEC),dispatch_get_main_queue(),^{
                            Box visible;
                            assert(std::string(sourceState())=="visible"&&bounds(visible));
                            assert(!reachable(visible));
                            returnSource();
                            assert(!parked&&!pendingReturn);
                            dispatch_after(dispatch_time(DISPATCH_TIME_NOW,500*NSEC_PER_MSEC),dispatch_get_main_queue(),^{
                                Box placed;
                                assert(bounds(placed)&&reachable(placed));
                                assert(fabs(placed.x-home.x)<=2&&fabs(placed.y-home.y)<=2);
                                // A local reposition while hidden supersedes a late restore.
                                id application=CFBridgingRelease(AXUIElementCreateApplication(owner));
                                parked=selectedWindow((__bridge AXUIElementRef)application,placed);
                                assert(parked);
                                home=CGPointMake(200,200);
                                pendingReturn=true;
                                returnSource();
                                assert(!pendingReturn&&!parked&&matches(selectedWindow(
                                    (__bridge AXUIElementRef)application,placed),placed));
                                NSLog(@"Verified cancellation, activation, hidden input rejection and deferred return");
                                exit(0);
                            });
                        });
                    });
                });
            });
        });
    }});
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,10*NSEC_PER_SEC),dispatch_get_main_queue(),^{exit(2);});
    [NSApp run];
}}
