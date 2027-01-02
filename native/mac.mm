#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#include "common.hpp"
#include "playback-id.h"

static pid_t owner;
static pid_t sourcePid;
// Retain the exact AX window so a reused Quartz ID cannot redirect a return.
static id parked;
static CGDirectDisplayID playback;
static bool extended;
static bool usableDisplay(CGDirectDisplayID display,bool existing){
    if(!display||!CGDisplayIsActive(display)||CGDisplayIsMain(display)||CGDisplayIsInMirrorSet(display))return false;
    return existing?!spanPlaybackScreen(display):spanPlaybackScreen(display);
}
static CGPoint pointerHome;
static bool borrowedPointer;
static void returnPointer(bool hover=false){
    if(!borrowedPointer)return;
    borrowedPointer=false;
    if(!playback||!spanPlaybackScreen(playback)||CGDisplayIsInMirrorSet(playback))return;
    auto area=CGDisplayBounds(playback);
    // WindowServer dispatches asynchronously. Return each hover before
    // the next one can pin the local pointer to the hidden display.
    Position now;
    for(int i=0;cursor(now);i++){
        if(CGRectContainsPoint(area,CGPointMake(now.x,now.y))){
            if(!NSEvent.pressedMouseButtons)CGWarpMouseCursorPosition(pointerHome);
            return;
        }
        if(!hover||i>=10)return;
        usleep(200);
    }
}
static Box parkedBox;
static bool pendingReturn;
// A web click temporarily needs the original on a real display.
static id revealed;
static double visibleUntil;
static Box revealedBox;
static pid_t parkedPid;
static CGPoint home;
static NSArray* windows(CGWindowListOption option,CGWindowID id=kCGNullWindowID){
    return CFBridgingRelease(CGWindowListCopyWindowInfo(option,id));
}
static bool getBox(NSDictionary* info,Box& out){
    CGRect r;
    if(!CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)info[(__bridge NSString*)kCGWindowBounds],&r))return false;
    out={r.origin.x,r.origin.y,r.size.width,r.size.height};return true;
}
static Id windowAt(Pixel p,Box& out){
    for(NSDictionary* row in windows(kCGWindowListOptionOnScreenOnly|kCGWindowListExcludeDesktopElements)){
        if([row[@"kCGWindowLayer"] intValue]!=0||!getBox(row,out))continue;
        if(p.x>=out.x&&p.y>=out.y&&p.x<out.x+out.w&&p.y<out.y+out.h)
            return [row[@"kCGWindowNumber"] unsignedIntValue];
    }
    return 0;
}
// The capture picker can omit a live window on a different Space. Check the
// originally selected Quartz ID and owner without reading titles or pixels.
static NSDictionary* sourceRow(Id id){
    if(!id||id>UINT32_MAX)return nil;
    NSDictionary* row=windows(kCGWindowListOptionIncludingWindow,(CGWindowID)id).firstObject;
    return [row[@"kCGWindowNumber"] unsignedIntValue]==id?row:nil;
}
static const char* sourceState(){
    if(!sourcePid)return "closed";
    NSDictionary* row=sourceRow(target);
    if(!row){
        // IncludingWindow may omit an ordered-out window. This fallback only
        // checks identity. It must never make a hidden target eligible for input.
        for(NSDictionary* candidate in windows(kCGWindowListOptionAll)){
            if([candidate[@"kCGWindowNumber"] unsignedIntValue]==target&&
               [candidate[@"kCGWindowOwnerPID"] intValue]==sourcePid)return "hidden";
        }
        return "closed";
    }
    if([row[@"kCGWindowOwnerPID"] intValue]!=sourcePid)return "closed";
    return [row[@"kCGWindowIsOnscreen"] boolValue]?"visible":"hidden";
}
static bool windowBox(Id id,Box& out,pid_t* pid=nullptr){
    NSDictionary* row=sourceRow(id);
    if(![row[@"kCGWindowIsOnscreen"] boolValue]||!getBox(row,out))return false;
    if(pid)*pid=[row[@"kCGWindowOwnerPID"] intValue];
    return true;
}
bool bounds(Box& out){
    pid_t pid;
    if(!windowBox(target,out,&pid)||!pid||pid!=sourcePid||((parked||revealed)&&pid!=parkedPid))return false;
    owner=pid;
    return true;
}
// This helper blocks on stdin without running an AppKit event loop. Query live AX focus.
static bool focusedOwner(){
    AXUIElementRef system=AXUIElementCreateSystemWide();
    if(!system)return false;
    CFTypeRef app=nullptr;
    AXError result=AXUIElementCopyAttributeValue(system,kAXFocusedApplicationAttribute,&app);
    CFRelease(system);
    // macOS can omit the system-wide value while the selected app has live focus.
    if(result==kAXErrorNoValue&&owner>0){
        if(app)CFRelease(app);
        AXUIElementRef candidate=AXUIElementCreateApplication(owner);
        if(!candidate)return false;
        AXUIElementSetMessagingTimeout(candidate,0.25f);
        CFTypeRef front=nullptr;
        const auto status=AXUIElementCopyAttributeValue(candidate,kAXFrontmostAttribute,&front);
        const bool active=status==kAXErrorSuccess&&front==kCFBooleanTrue;
        if(front)CFRelease(front);
        CFRelease(candidate);
        return active;
    }
    if(!app)return false;
    pid_t focused=0;
    bool match=result==kAXErrorSuccess&&CFGetTypeID(app)==AXUIElementGetTypeID()&&
        AXUIElementGetPid((AXUIElementRef)app,&focused)==kAXErrorSuccess&&focused==owner;
    CFRelease(app);
    return match;
}
static id attribute(AXUIElementRef item,CFStringRef name){
    CFTypeRef result=nullptr;
    if(AXUIElementCopyAttributeValue(item,name,&result)!=kAXErrorSuccess)return nil;
    return CFBridgingRelease(result);
}
static bool axFrame(id item,CGRect& rect){
    if(!item||CFGetTypeID((__bridge CFTypeRef)item)!=AXUIElementGetTypeID())return false;
    AXUIElementRef w=(__bridge AXUIElementRef)item;
    AXUIElementSetMessagingTimeout(w,0.3f);
    id pos=attribute(w,kAXPositionAttribute),size=attribute(w,kAXSizeAttribute);
    CGPoint p;
    CGSize s;
    if(!pos||!size||CFGetTypeID((__bridge CFTypeRef)pos)!=AXValueGetTypeID()||
       CFGetTypeID((__bridge CFTypeRef)size)!=AXValueGetTypeID()||
       !AXValueGetValue((__bridge AXValueRef)pos,kAXValueTypeCGPoint,&p)||
       !AXValueGetValue((__bridge AXValueRef)size,kAXValueTypeCGSize,&s))return false;
    rect={p,s};
    return true;
}
static bool matches(id item,Box box){
    CGRect r;
    return axFrame(item,r)&&fabs(r.origin.x-box.x)<=1&&fabs(r.origin.y-box.y)<=1&&
        fabs(r.size.width-box.w)<=1&&fabs(r.size.height-box.h)<=1;
}
// AX doesn't expose a public Quartz window ID. Decline ambiguous matches.
static id selectedWindow(AXUIElementRef app,Box box){
    AXUIElementSetMessagingTimeout(app,0.25f);
    NSArray* list=attribute(app,kAXWindowsAttribute);
    if(![list isKindOfClass:NSArray.class]||list.count>64)return nil;
    id match=nil;
    for(id item in list){
        if(!matches(item,box))continue;
        if(match)return nil;
        match=item;
    }
    return match;
}
bool allowed(Pixel p,bool key){
    if(!AXIsProcessTrusted())return false;
    if(!target)return true;
    Box b;
    if(!key&&(!parked||playback)){
        CGDirectDisplayID display;
        uint32_t count=0;
        return CGGetDisplaysWithPoint(CGPointMake(p.x,p.y),1,&display,&count)==kCGErrorSuccess&&
               count&&windowAt(p,b)==target;
    }
    // AppKit can list a small title-bar surface ahead of the actual key window.
    if(!bounds(b))return false;
    // A separate Space can report the physical display's active application.
    // Only permit the PID-scoped path when the original AX window is still
    // focused in that app, entirely inside our verified temporary screen.
    if(playback){
        if(!usableDisplay(playback,extended)||(extended&&!focusedOwner())||
           !CGRectContainsRect(CGDisplayBounds(playback),
            CGRectMake(b.x,b.y,b.w,b.h)))return false;
    }else if(!focusedOwner())return false;
    __attribute__((objc_precise_lifetime)) id application=CFBridgingRelease(AXUIElementCreateApplication(owner));
    AXUIElementRef app=(__bridge AXUIElementRef)application;
    id selected=selectedWindow(app,b);
    id focused=attribute(app,kAXFocusedWindowAttribute);
    return selected&&focused&&(!parked||CFEqual((__bridge CFTypeRef)selected,(__bridge CFTypeRef)parked))&&
        CFEqual((__bridge CFTypeRef)selected,(__bridge CFTypeRef)focused);
}
static bool unpark(const Pixel* click=nullptr);
static id controlAt(Pixel);
static bool exposeClick(id item,Box box,Pixel& point);
static bool focusWindow(Box box,id expected,Pixel point){
    __attribute__((objc_precise_lifetime)) id application=CFBridgingRelease(AXUIElementCreateApplication(owner));
    AXUIElementRef app=(__bridge AXUIElementRef)application;
    __attribute__((objc_precise_lifetime)) id item=selectedWindow(app,box);
    if(!item||(expected&&!CFEqual((__bridge CFTypeRef)item,(__bridge CFTypeRef)expected)))return false;
    if(!parked&&!expected&&!exposeClick(item,box,point))return false;
    // AX can report focus before WindowServer has uncovered the click point.
    auto ready=[&](){return allowed(point,true)&&((parked&&!playback)||allowed(point,false));};
    if(ready()&&(!playback||focusedOwner()))return true;
    AXUIElementRef window=(__bridge AXUIElementRef)item;
    AXUIElementSetAttributeValue(app,kAXFrontmostAttribute,kCFBooleanTrue);
    AXUIElementSetAttributeValue(window,kAXMainAttribute,kCFBooleanTrue);
    AXUIElementSetAttributeValue(app,kAXFocusedWindowAttribute,window);
    AXUIElementPerformAction(window,kAXRaiseAction);
    for(int i=0;i<24;i++){
        if(ready()&&(!playback||focusedOwner()||i>=12))return true;
        [NSThread sleepForTimeInterval:0.01];
    }
    return false;
}
bool prepareClick(Box box,Pixel point){
    if(!AXIsProcessTrusted())return false;
    if(!parked)return focusWindow(box,revealed,point);
    if(owner!=parkedPid||!matches(parked,box))return false;
    if(playback){
        // Require the original AX window and an unobstructed hit on the selected display.
        return focusWindow(box,parked,point)&&usableDisplay(playback,extended)&&bounds(box)&&matches(parked,box)&&
            CGRectContainsPoint(CGDisplayBounds(playback),CGPointMake(point.x,point.y))&&allowed(point,false);
    }
    // Keep native controls tucked away. Web content and custom surfaces need
    // a real on-display hit test. Decide before dispatching either mouse event.
    if(controlAt(point)&&focusWindow(box,parked,point))return true;
    id original=parked;
    Box visible;
    Pixel offset={int(point.x-box.x),int(point.y-box.y)};
    if(!unpark(&offset))return false;
    if(!bounds(visible)||owner!=parkedPid||fabs(visible.w-box.w)>1||fabs(visible.h-box.h)>1||
       !focusWindow(visible,original,{int(visible.x+offset.x),int(visible.y+offset.y)})){
        std::cout<<"unparked"<<std::endl;
        return false;
    }
    revealed=original;
    revealedBox=visible;
    std::cout<<"revealed"<<std::endl;
    return true;
}
static void position(id item,CGPoint pos){
    id value=CFBridgingRelease(AXValueCreate(kAXValueTypeCGPoint,&pos));
    if(item&&value)AXUIElementSetAttributeValue((__bridge AXUIElementRef)item,kAXPositionAttribute,(__bridge CFTypeRef)value);
}
// Accessibility accepts a move before WindowServer necessarily publishes the new frame.
static bool settled(id item,CGPoint pos,bool corner,bool returning=false){
    for(int i=0;i<24;i++){
        [NSThread sleepForTimeInterval:0.015];
        Box b;
        if(!bounds(b))continue;
        bool near=corner ? (b.x>=pos.x-80&&b.y>=pos.y-160) :
                           (fabs(b.x-pos.x)<=2&&fabs(b.y-pos.y)<=2);
        if(near&&matches(item,b)){
            if(corner)parkedBox=b;
            return true;
        }
        // Quartz can lag the AX frame. Never use AX alone to authorize a click.
        CGRect r;
        if(returning&&axFrame(item,r)&&fabs(r.origin.x-pos.x)<=2&&fabs(r.origin.y-pos.y)<=2)
            return true;
    }
    return false;
}
static bool moveBack(id item,CGPoint pos,bool returning=false){
    if(!item)return false;
    position(item,pos);
    if(settled(item,pos,false,returning))return true;
    position(item,pos);
    return settled(item,pos,false,returning);
}
// Only a primary click can recover a clipped original. A hover must never move a window.
static bool exposeClick(id item,Box box,Pixel& point){
    CGDirectDisplayID display;
    uint32_t count=0;
    if(CGGetDisplaysWithPoint(CGPointMake(point.x,point.y),1,&display,&count)!=kCGErrorSuccess)return false;
    if(count)return true;
    if([attribute((__bridge AXUIElementRef)item,CFSTR("AXFullScreen")) boolValue])return false;
    CGRect frame=CGRectMake(box.x,box.y,box.w,box.h),best=CGRectZero;
    CGFloat overlap=0;
    NSArray<NSScreen*>* screens=NSScreen.screens;
    CGFloat top=NSMaxY(screens.firstObject.frame);
    for(NSScreen* screen in screens){
        if(spanPlaybackScreen([screen.deviceDescription[@"NSScreenNumber"] unsignedIntValue]))continue;
        NSRect r=screen.visibleFrame;
        CGRect area=CGRectMake(r.origin.x,top-NSMaxY(r),r.size.width,r.size.height);
        CGRect part=CGRectIntersection(area,frame);
        if(part.size.width*part.size.height<=overlap)continue;
        overlap=part.size.width*part.size.height;
        best=area;
    }
    if(!overlap||box.w>best.size.width||box.h>best.size.height)return false;
    CGPoint origin=CGPointMake(std::clamp(box.x,CGRectGetMinX(best),CGRectGetMaxX(best)-box.w),
                               std::clamp(box.y,CGRectGetMinY(best),CGRectGetMaxY(best)-box.h));
    Box moved;
    if(!matches(item,box)||!moveBack(item,origin)||!bounds(moved)||!matches(item,moved)||
       moved.w!=box.w||moved.h!=box.h)return false;
    point=Position{moved.x+point.x-box.x,moved.y+point.y-box.y}.rounded();
    return true;
}
// Keep enough of the title bar reachable even if a display disappeared or
// macOS left the window at the edge after a drop.
static bool reachable(Box b,const Pixel* click=nullptr){
    CGDirectDisplayID displays[32];
    uint32_t n=0;
    if(CGGetActiveDisplayList(32,displays,&n)!=kCGErrorSuccess)return false;
    CGRect title=CGRectMake(b.x,b.y,b.w,MIN(32,b.h));
    for(uint32_t i=0;i<n;i++){
        if(spanPlaybackScreen(displays[i]))continue;
        CGRect screen=CGDisplayBounds(displays[i]);
        CGRect part=CGRectIntersection(title,screen);
        if(part.size.width>=MIN(120,b.w)&&part.size.height>=MIN(16,b.h)&&
           (!click||CGRectContainsPoint(screen,CGPointMake(b.x+click->x,b.y+click->y))))return true;
    }
    return false;
}
// An already running browser can place its new window beside the video on
// Span Playback, ignoring --window-position. Only touch this request's chooser.
static bool showChooser(const std::string& command,bool minimize=false){
    std::istringstream input(command);
    Id expected=0;
    std::string tag;
    Box source;
    if(!(input>>expected>>tag)||!input.eof()||!expected||expected!=target||
       tag.size()!=16||tag.find_first_not_of("0123456789abcdef")!=std::string::npos||
       !AXIsProcessTrusted()||!bounds(source))return false;
    NSString* prefix=[@"Span · Tab sound " stringByAppendingString:@(tag.c_str())];
    __attribute__((objc_precise_lifetime)) id application=CFBridgingRelease(AXUIElementCreateApplication(sourcePid));
    AXUIElementRef app=(__bridge AXUIElementRef)application;
    AXUIElementSetMessagingTimeout(app,0.25f);
    NSArray* list=attribute(app,kAXWindowsAttribute);
    if(![list isKindOfClass:NSArray.class]||list.count>64)return false;
    id chooser=nil;
    for(id item in list){
        if(CFGetTypeID((__bridge CFTypeRef)item)!=AXUIElementGetTypeID())continue;
        NSString* title=attribute((__bridge AXUIElementRef)item,kAXTitleAttribute);
        if(![title isKindOfClass:NSString.class]||![title hasPrefix:prefix])continue;
        if(chooser||[item isEqual:parked]||(!parked&&matches(item,source)))return false;
        chooser=item;
    }
    if(!chooser)return false;
    AXUIElementRef window=(__bridge AXUIElementRef)chooser;
    if(minimize)return AXUIElementSetAttributeValue(window,kAXMinimizedAttribute,kCFBooleanTrue)==kAXErrorSuccess;
    if([attribute(window,kAXMinimizedAttribute) boolValue])
        AXUIElementSetAttributeValue(window,kAXMinimizedAttribute,kCFBooleanFalse);
    CGRect frame;
    if(!axFrame(chooser,frame))return false;
    auto visible=[&](){
        Pixel center={int(frame.size.width/2),int(frame.size.height/2)};
        return reachable({frame.origin.x,frame.origin.y,frame.size.width,frame.size.height},&center);
    };
    if(!visible()){
        auto main=CGMainDisplayID();
        if(spanPlaybackScreen(main))return false;
        CGRect screen=CGDisplayBounds(main);
        position(chooser,CGPointMake(screen.origin.x+MAX(0,(screen.size.width-frame.size.width)/2),
                                     screen.origin.y+MAX(36,(screen.size.height-frame.size.height)/2)));
        for(int i=0;i<12;i++){
            if(axFrame(chooser,frame)&&visible())break;
            [NSThread sleepForTimeInterval:0.015];
        }
        if(!visible())return false;
    }
    AXUIElementSetAttributeValue(app,kAXFrontmostAttribute,kCFBooleanTrue);
    AXUIElementSetAttributeValue(window,kAXMainAttribute,kCFBooleanTrue);
    AXUIElementPerformAction(window,kAXRaiseAction);
    return ![attribute(window,kAXMinimizedAttribute) boolValue];
}
bool restoreWindow(Box box,int x,int y,int,int){
    if(!AXIsProcessTrusted()||parked)return false;
    id application=CFBridgingRelease(AXUIElementCreateApplication(owner));
    return moveBack(selectedWindow((__bridge AXUIElementRef)application,box),CGPointMake(x,y));
}
static bool unpark(const Pixel* click){
    pendingReturn=false;
    if(playback){
        releaseAll();
        returnPointer();
    }
    playback=0;
    extended=false;
    if(revealed){
        AXUIElementRef item=(__bridge AXUIElementRef)revealed;
        if([attribute(item,kAXMinimizedAttribute) boolValue])
            AXUIElementSetAttributeValue(item,kAXMinimizedAttribute,kCFBooleanFalse);
        revealed=nil;
        std::cout<<"unparked"<<std::endl;
    }
    if(!parked)return true;
    releaseAll();
    // This AX reference stays bound to the original even when minimized.
    AXUIElementRef item=(__bridge AXUIElementRef)parked;
    if([attribute(item,kAXMinimizedAttribute) boolValue])
        AXUIElementSetAttributeValue(item,kAXMinimizedAttribute,kCFBooleanFalse);
    bool ok=moveBack(parked,home,!click);
    Box b;
    if(bounds(b)&&matches(parked,b)&&!reachable(b,click)){
        CGRect area=CGDisplayBounds(CGMainDisplayID());
        CGPoint center=CGPointMake(area.origin.x+MAX(0,(area.size.width-b.w)/2),
                                   area.origin.y+MAX(48,(area.size.height-b.h)/2));
        ok=moveBack(parked,center,!click);
    }
    parked=nil;
    if(!ok||!click)std::cout<<(ok?"unparked":"restorefailed")<<std::endl;
    return ok;
}
// A hidden window can lose its AX reference. Retry only after the same Quartz
// window is visible again, with an unambiguous match at its parked location.
static void returnSource(){
    if(!parked){unpark();return;}
    // Restore the retained AX reference before the temporary display disappears,
    // even when the previous Space has become inactive.
    if(playback){unpark();return;}
    AXUIElementRef item=(__bridge AXUIElementRef)parked;
    if(!pendingReturn&&[attribute(item,kAXMinimizedAttribute) boolValue])
        AXUIElementSetAttributeValue(item,kAXMinimizedAttribute,kCFBooleanFalse);
    Box b;
    if(!bounds(b)){
        if(std::string(sourceState())=="hidden"){
            pendingReturn=true;
            std::cout<<"returnpending"<<std::endl;
            return;
        }
        parked=nil;
        pendingReturn=false;
        std::cout<<"unparked"<<std::endl;
        return;
    }
    if(pendingReturn||!matches(parked,b)){
        pendingReturn=false;
        if(fabs(b.x-parkedBox.x)>1||fabs(b.y-parkedBox.y)>1||
           fabs(b.w-parkedBox.w)>1||fabs(b.h-parkedBox.h)>1){
            parked=nil;
            std::cout<<(reachable(b)?"unparked":"restorefailed")<<std::endl;
            return;
        }
        id application=CFBridgingRelease(AXUIElementCreateApplication(owner));
        parked=selectedWindow((__bridge AXUIElementRef)application,b);
        if(!parked){std::cout<<"restorefailed"<<std::endl;return;}
    }
    unpark();
}
// Quartz uses top-left coordinates. AppKit reports the usable area from
// the bottom, excluding e.g. the Dock. Keep a narrow strip of actual content
// exposed so a covered corner needn't suspend a browser's video renderer.
static unsigned strip;
static CGPoint playbackCorner(CGRect area,unsigned slot){
    NSArray<NSScreen*>* screens=NSScreen.screens;
    CGFloat top=NSMaxY(screens.firstObject.frame);
    for(NSScreen* screen in screens){
        NSRect f=screen.frame;
        if(!CGRectEqualToRect(area,CGRectMake(f.origin.x,top-NSMaxY(f),f.size.width,f.size.height)))continue;
        NSRect visible=screen.visibleFrame;
        area=CGRectMake(visible.origin.x,top-NSMaxY(visible),visible.size.width,visible.size.height);
        break;
    }
    // Leave a visible strip of each window.
    constexpr int heights[]={180,96,76,56,36};
    return CGPointMake(CGRectGetMaxX(area)-(8+slot*16),
        MAX(CGRectGetMinY(area),CGRectGetMaxY(area)-(heights[slot])));
}
static bool park(){
    Box b;
    if(!target||parked||!AXIsProcessTrusted()||!buttons.empty()||!keys.empty()||!bounds(b))return false;
    id application=CFBridgingRelease(AXUIElementCreateApplication(owner));
    id w=selectedWindow((__bridge AXUIElementRef)application,b);
    if(!w||[attribute((__bridge AXUIElementRef)w,CFSTR("AXFullScreen")) boolValue])return false;
    if(revealed&&(owner!=parkedPid||!CFEqual((__bridge CFTypeRef)w,(__bridge CFTypeRef)revealed)||
                 !matches(w,revealedBox)))return false;
    CGDirectDisplayID displays[32];
    uint32_t n=0;
    if(CGGetActiveDisplayList(32,displays,&n)!=kCGErrorSuccess||!n||n==32)return false;
    CGRect area=CGDisplayBounds(displays[0]);
    for(uint32_t i=1;i<n;i++){
        if(spanPlaybackScreen(displays[i]))continue;
        CGRect r=CGDisplayBounds(displays[i]);
        if(CGRectGetMaxX(r)>CGRectGetMaxX(area))area=r;
    }
    CGPoint corner=playbackCorner(area,strip);
    parked=w;
    revealed=nil;
    parkedPid=owner;
    home=CGPointMake(b.x,b.y);
    position(w,corner);
    if(!settled(w,corner,true)){
        unpark();
        return false;
    }
    return true;
}
static bool moveToPlayback(CGDirectDisplayID display,unsigned slot,bool existing=false){
    Box b;
    if(!target||!sourcePid||playback||pendingReturn||!buttons.empty()||!keys.empty()||
       !AXIsProcessTrusted()||!usableDisplay(display,existing)||!bounds(b)||owner!=sourcePid)return false;
    id app=CFBridgingRelease(AXUIElementCreateApplication(owner));
    id item=selectedWindow((__bridge AXUIElementRef)app,b);
    id prior=parked?:revealed;
    if(!item||(prior&&!CFEqual((__bridge CFTypeRef)prior,(__bridge CFTypeRef)item))||
       [attribute((__bridge AXUIElementRef)item,CFSTR("AXFullScreen")) boolValue])return false;
    CGRect area=CGDisplayBounds(display);
    if(existing&&CGRectContainsPoint(area,CGPointMake(b.x+b.w/2,b.y+b.h/2)))return false;
    // Opposite offsets leave every top-left corner exposed in any z-order.
    CGPoint pos=CGPointMake(area.origin.x+16+32*slot,area.origin.y+40+32*(4-slot));
    if(existing){
        pos.x=MIN(pos.x,CGRectGetMaxX(area)-8-b.w);
        pos.y=MIN(pos.y,CGRectGetMaxY(area)-8-b.h);
        if(pos.x<area.origin.x||pos.y<area.origin.y+32)return false;
    }
    if(pos.x+b.w>CGRectGetMaxX(area)-8||pos.y+b.h>CGRectGetMaxY(area)-8)return false;
    if(!parked)home=CGPointMake(b.x,b.y);
    parkedPid=sourcePid;
    parked=item;
    revealed=nil;
    playback=display;
    extended=existing;
    if(moveBack(item,pos)&&usableDisplay(display,existing)&&bounds(parkedBox)&&owner==sourcePid&&
       matches(item,parkedBox)&&CGRectContainsRect(area,CGRectMake(parkedBox.x,parkedBox.y,
       parkedBox.w,parkedBox.h)))return true;
    unpark();
    return false;
}
static void maintainPlacement(){
    if(playback&&buttons.empty())returnPointer();
    if((!parked&&!revealed)||!AXIsProcessTrusted())return;
    AXUIElementRef item=(__bridge AXUIElementRef)(parked?:revealed);
    if([attribute(item,kAXMinimizedAttribute) boolValue]){
        // A minimized source can stop producing frames. Only restore the
        // exact window while the user has opted into moving it aside.
        AXUIElementSetAttributeValue(item,kAXMinimizedAttribute,kCFBooleanFalse);
        return;
    }
    if(!revealed||NSProcessInfo.processInfo.systemUptime<visibleUntil||
       !buttons.empty()||!keys.empty()||
       CGEventSourceButtonState(kCGEventSourceStateCombinedSessionState,kCGMouseButtonLeft))return;
    // A local move or resize overrides automatic placement.
    if(park())std::cout<<"parked"<<std::endl;
    else unpark();
}
bool resizeWindow(Box box,int width,int height){
    if(parked||revealed)return false;
    __attribute__((objc_precise_lifetime)) id application=CFBridgingRelease(AXUIElementCreateApplication(owner));
    AXUIElementRef app=(__bridge AXUIElementRef)application;
    AXUIElementSetMessagingTimeout(app,0.3f);
    __attribute__((objc_precise_lifetime)) id focused=attribute(app,kAXFocusedWindowAttribute);
    if(!matches(focused,box))return false;
    AXUIElementRef w=(__bridge AXUIElementRef)focused;
    CGPoint p=CGPointMake(box.x,box.y);
    CGFloat top=NSMaxY(NSScreen.screens.firstObject.frame);
    for(NSScreen* screen in NSScreen.screens){
        NSRect area=screen.visibleFrame;
        if(!NSPointInRect(NSMakePoint(p.x+1,top-p.y-1),screen.frame))continue;
        CGSize requested=CGSizeMake(std::min<double>(width,NSMaxX(area)-p.x),
                                    std::min<double>(height,top-NSMinY(area)-p.y));
        if(requested.width<320||requested.height<180||!allowed(last.rounded(),true))return false;
        id value=CFBridgingRelease(AXValueCreate(kAXValueTypeCGSize,&requested));
        return value&&AXUIElementSetAttributeValue(w,kAXSizeAttribute,(__bridge CFTypeRef)value)==kAXErrorSuccess;
    }
    return false;
}
static CGEventFlags flags;
bool post(CGEventRef e){
    if(!e)return false;
    CGEventSetFlags(e,flags);
    if(playback&&CGEventGetType(e)!=kCGEventKeyDown&&CGEventGetType(e)!=kCGEventKeyUp&&
       CGEventGetType(e)!=kCGEventFlagsChanged){
        CGPoint point=CGEventGetLocation(e);
        Box b;
        if(!usableDisplay(playback,extended)||
           !CGRectContainsPoint(CGDisplayBounds(playback),point)||
           !bounds(b)||!matches(parked,b)||!allowed({int(point.x),int(point.y)},false)){
            // Display loss can race a drag. Release only in the original
            // process, never over whatever is now under the system pointer.
            auto type=CGEventGetType(e);
            if((type==kCGEventLeftMouseUp||type==kCGEventRightMouseUp||type==kCGEventOtherMouseUp)&&
               sourcePid==parkedPid&&[sourceRow(target)[@"kCGWindowOwnerPID"] intValue]==parkedPid){
                CGEventSetIntegerValueField(e,kCGMouseEventWindowUnderMousePointer,target);
                CGEventSetIntegerValueField(e,kCGMouseEventWindowUnderMousePointerThatCanHandleThisEvent,target);
                CGEventPostToPid(parkedPid,e);
                CFRelease(e);
                return true;
            }
            CFRelease(e);
            return false;
        }
        Position now;
        if(!extended&&cursor(now)&&!CGRectContainsPoint(CGDisplayBounds(playback),CGPointMake(now.x,now.y))){
            borrowedPointer=true;
            pointerHome=CGPointMake(now.x,now.y);
        }
        CGEventPost(kCGSessionEventTap,e);
        if(CGEventGetType(e)==kCGEventMouseMoved)returnPointer(true);
    }else if(parked){
        // An off-display point sent to the global event tap could be clamped
        // onto a different local app. Keep all events inside the chosen process.
        CGEventType type=CGEventGetType(e);
        if(type!=kCGEventKeyDown&&type!=kCGEventKeyUp&&type!=kCGEventFlagsChanged){
            CGEventSetIntegerValueField(e,kCGMouseEventWindowUnderMousePointer,target);
            CGEventSetIntegerValueField(e,kCGMouseEventWindowUnderMousePointerThatCanHandleThisEvent,target);
            if(type==kCGEventLeftMouseDown||type==kCGEventLeftMouseUp)
                CGEventSetIntegerValueField(e,kCGMouseEventClickState,1);
        }
        CGEventPostToPid(parkedPid,e);
    }else CGEventPost(kCGHIDEventTap,e);
    CFRelease(e);return true;
}
bool press(int k,bool down){
    CGEventFlags mask=k==55?kCGEventFlagMaskCommand:k==56?kCGEventFlagMaskShift:k==58?kCGEventFlagMaskAlternate:k==59?kCGEventFlagMaskControl:0;
    flags=down?flags|mask:flags&~mask;
    return post(CGEventCreateKeyboardEvent(nullptr,k,down));
}
static CGEventRef createRecenterEvent(CGPoint point){
    // Keep hardware motion flowing after each reset inside the focused panel.
    // Only this source's move events use the zero suppression interval.
    auto source=CGEventSourceCreate(kCGEventSourceStatePrivate);
    if(!source)return nullptr;
    CGEventSourceSetLocalEventsSuppressionInterval(source,0);
    auto event=CGEventCreateMouseEvent(source,kCGEventMouseMoved,point,kCGMouseButtonLeft);
    CFRelease(source);
    if(event)CGEventSetFlags(event,CGEventSourceFlagsState(kCGEventSourceStateHIDSystemState));
    return event;
}
static bool accessAtLaunch;
bool warp(Pixel p,bool recenter){
    CGPoint point=CGPointMake(p.x,p.y);
    // Entry, exit and the unprivileged test fixture use ordinary positioning.
    if(!recenter||!accessAtLaunch)return CGWarpMouseCursorPosition(point)==kCGErrorSuccess;
    auto event=createRecenterEvent(point);
    if(!event)return false;
    CGEventPost(kCGHIDEventTap,event);
    CFRelease(event);
    return true;
}
bool cursor(Position& p){
    auto e=CGEventCreate(nullptr);
    if(!e)return false;
    auto pos=CGEventGetLocation(e);
    CFRelease(e);
    p={pos.x,pos.y};
    return true;
}
// Some apps cannot hit-test a pointer outside all displays. Only inspect
// geometry and roles inside the selected window, never control contents.
static id childAt(AXUIElementRef parent,Pixel p,int depth,int& budget){
    if(depth>4||budget<=0)return nil;
    CFIndex count=0;
    if(AXUIElementGetAttributeValueCount(parent,kAXChildrenAttribute,&count)!=kAXErrorSuccess||
        count<=0||count>budget)return nil;
    CFArrayRef values=nullptr;
    if(AXUIElementCopyAttributeValues(parent,kAXChildrenAttribute,0,count,&values)!=kAXErrorSuccess)return nil;
    NSArray* children=CFBridgingRelease(values);
    id found=nil;
    for(id child in children){
        if(--budget<0)return nil;
        CGRect rect;
        if(!axFrame(child,rect)||!CGRectContainsPoint(rect,CGPointMake(p.x,p.y)))continue;
        if(found)return nil;
        found=child;
    }
    if(!found)return nil;
    return childAt((__bridge AXUIElementRef)found,p,depth+1,budget)?:found;
}
static id validatedControl(id item,Pixel p){
    if(!item)return nil;
    AXUIElementRef element=(__bridge AXUIElementRef)item;
    id w=attribute(element,kAXWindowAttribute);
    CGRect rect;
    if(!w||!CFEqual((__bridge CFTypeRef)w,(__bridge CFTypeRef)parked)||!axFrame(item,rect)||
       !CGRectContainsPoint(rect,CGPointMake(p.x,p.y)))return nil;
    NSString* role=attribute(element,kAXRoleAttribute);
    if([role isEqual:NSAccessibilityButtonRole]||[role isEqual:NSAccessibilityCheckBoxRole]||
       [role isEqual:NSAccessibilityRadioButtonRole]||[role isEqual:NSAccessibilityTextFieldRole])return item;
    return nil;
}
static id controlAt(Pixel p){
    // A display hit-test may yield an application, group or overlay instead
    // of a control. Prefer the selected window's own hierarchy off-screen.
    int budget=32;
    id child=childAt((__bridge AXUIElementRef)parked,p,0,budget);
    if(id control=validatedControl(child,p))return control;
    __attribute__((objc_precise_lifetime)) id app=CFBridgingRelease(AXUIElementCreateApplication(parkedPid));
    AXUIElementRef application=(__bridge AXUIElementRef)app,hit=nullptr;
    AXUIElementSetMessagingTimeout(application,0.25f);
    AXUIElementCopyElementAtPosition(application,p.x,p.y,&hit);
    return validatedControl(CFBridgingRelease(hit),p);
}
bool mouse(Position location,std::string op,int a,int b){
    Pixel p=location.rounded();
    static id pending;
    if(pending){
        if(op=="move")return true;
        if(a==0&&(op=="up"||op=="cancel")){
            id pressed=pending;
            pending=nil;
            if(op=="cancel")return true;
            id end=controlAt(p);
            if(!end||!CFEqual((__bridge CFTypeRef)pressed,(__bridge CFTypeRef)end))return true;
            AXUIElementRef element=(__bridge AXUIElementRef)pressed;
            bool text=[attribute(element,kAXRoleAttribute) isEqual:NSAccessibilityTextFieldRole];
            AXError result=text ? AXUIElementSetAttributeValue(element,kAXFocusedAttribute,kCFBooleanTrue) :
                                  AXUIElementPerformAction(element,kAXPressAction);
            // An app can apply an action even when AX reports failure. Never replay it.
            if(result!=kAXErrorSuccess)std::cout<<"unconfirmed"<<std::endl;
            return result==kAXErrorSuccess;
        }
    }
    if(op=="cancel")op="up";
    if(parked&&!playback&&op=="down"&&a==0){
        if(!flags)pending=controlAt(p);
        if(!pending)std::cout<<"nocontrol"<<std::endl;
        return pending!=nil;
    }
    // Keep the checked integral point for windows. A Retina desktop can
    // display motion between logical points, including the subsequent click.
    CGPoint pos=target?CGPointMake(p.x,p.y):CGPointMake(location.x,location.y);
    if(op=="wheel"){
        auto e=CGEventCreateScrollWheelEvent(nullptr,kCGScrollEventUnitPixel,2,-b,-a);
        if(e)CGEventSetLocation(e,pos);
        return post(e);
    }
    int i=op=="move"?(buttons.empty()?0:*buttons.begin()):a;
    CGMouseButton button=i==2?kCGMouseButtonRight:i==1?kCGMouseButtonCenter:kCGMouseButtonLeft;
    CGEventType type=op=="move"&&buttons.empty()?kCGEventMouseMoved:
        (i==0?(op=="down"?kCGEventLeftMouseDown:op=="up"?kCGEventLeftMouseUp:kCGEventLeftMouseDragged):
        i==2?(op=="down"?kCGEventRightMouseDown:op=="up"?kCGEventRightMouseUp:kCGEventRightMouseDragged):
        (op=="down"?kCGEventOtherMouseDown:op=="up"?kCGEventOtherMouseUp:kCGEventOtherMouseDragged));
    auto event=CGEventCreateMouseEvent(nullptr,type,pos,button);
    if(event&&(op=="down"||op=="up"))CGEventSetIntegerValueField(event,kCGMouseEventClickState,1);
    return post(event);
}
void probe(){
    Position pos;
    if(!cursor(pos)){std::cout<<"probe failed"<<std::endl;return;}
    Pixel p={int(pos.x),int(pos.y)};
    Box box={};
    static Id dragged=0;
    bool down=CGEventSourceButtonState(kCGEventSourceStateCombinedSessionState,kCGMouseButtonLeft);
    // The window under the pointer can change at the display boundary. Track the
    // original Quartz ID through release, and never substitute an overlay for it.
    static bool previous=false;
    if(down&&!previous)dragged=windowAt(p,box);
    else if(dragged&&!windowBox(dragged,box))dragged=0;
    std::cout<<"probe "<<p.x<<" "<<p.y<<" "<<down
        <<" "<<dragged<<" "<<box.x<<" "<<box.y<<" "<<box.w<<" "<<box.h<<std::endl;
    previous=down;
    if(!down)dragged=0;
}
#ifdef SPAN_AUDIO
#include "mac-audio.hpp"
#endif
int main(int argc,char** argv){@autoreleasepool {
#ifdef SPAN_AUDIO
    if(argc==3&&(std::string(argv[1])=="--app-audio"||std::string(argv[1])=="--move-audio")){
        char* end=nullptr;
        Id id=strtoull(argv[2],&end,10);
        if(!id||*end)return 2;
        return captureAppAudio(id,std::string(argv[1])=="--move-audio");
    }
#endif
    accessAtLaunch=AXIsProcessTrusted();
    std::cout<<(accessAtLaunch?"available":"permission")<<std::endl;
    std::string line;
    while(std::getline(std::cin,line))@autoreleasepool {
        if(line.starts_with("minimizeChooser ")){
            showChooser(line.substr(16),true);
            continue;
        }
        if(line.starts_with("chooser ")){
            std::cout<<(showChooser(line.substr(8))?"chooserready":"chooserfailed")<<std::endl;
            continue;
        }
        if(line.starts_with("displaypark ")){
            std::istringstream request(line.substr(12));
            unsigned slot=0;
            CGDirectDisplayID display=0;
            bool ok=(request>>slot>>display)&&request.eof()&&slot<5&&moveToPlayback(display,slot,true);
            std::cout<<(ok?"displayparked":"parkfailed")<<std::endl;
            continue;
        }
        if(line.starts_with("playback ")){
            unsigned slot=0;
            std::istringstream request(line.substr(9));
            CGDirectDisplayID display=0;
            if((request>>display>>slot)&&request.eof()&&display&&slot<5&&moveToPlayback(display,slot))
                std::cout<<"playing"<<std::endl;
            else std::cout<<"playbackfailed"<<std::endl;
            continue;
        }
        if(line=="endplayback"){
            if(playback)unpark();
            std::cout<<"playbackend"<<std::endl;
            continue;
        }
        if(line=="park"||(line.size()==5&&line.starts_with("park")&&line[4]>='2'&&line[4]<='5')){
            strip=line=="park"?0:line[4]-'1';
            std::cout<<(park()?"parked":"parkfailed")<<std::endl;
            continue;
        }
        if(line=="idle"){
            if(!pendingReturn)std::cout<<"idle"<<std::endl;
            continue;
        }
        if(line=="return"){releaseAll();returnSource();continue;}
        if(line=="retryreturn"){if(pendingReturn)returnSource();continue;}
        if(line=="unpark"){unpark();continue;}
        if(line=="maintain"){maintainPlacement();continue;}
        if(line.starts_with("source ")){
            std::cout<<line<<" "<<sourceState()<<std::endl;
            continue;
        }
        if(line.starts_with("target ")){
            if(pendingReturn)returnSource();
            if(pendingReturn){
                pendingReturn=false;
                parked=nil;
                std::cout<<"restorefailed"<<std::endl;
            }else unpark();
        }
        process(line);
        if(line.starts_with("target ")){
            sourcePid=[sourceRow(target)[@"kCGWindowOwnerPID"] intValue];
            if(!sourcePid)continue;
            NSString* bundle=[NSRunningApplication runningApplicationWithProcessIdentifier:sourcePid].bundleIdentifier;
            const char* name=[bundle isEqual:@"com.google.Chrome"]?"chrome":
                [bundle isEqual:@"com.microsoft.edgemac"]?"edge":
                [bundle isEqual:@"com.brave.Browser"]?"brave":nullptr;
            if(name)std::cout<<"browser "<<target<<" "<<name<<std::endl;
        }
        if(revealed&&(line.starts_with("down ")||line.starts_with("up ")||line.starts_with("wheel ")))
            visibleUntil=NSProcessInfo.processInfo.systemUptime+0.75;
    }
    releaseAll();
    unpark();
    return 0;
}}

void readFiles(){
    auto urls=[NSPasteboard.generalPasteboard readObjectsForClasses:@[[NSURL class]]
        options:@{NSPasteboardURLReadingFileURLsOnlyKey:@YES}];
    std::string line="files";
    NSUInteger added=0;
    for(NSURL* url in urls){
        if(!url.isFileURL||!url.path.length||line.size()>65536||added==256)break;
        line+=" "+encodePath(url.path.UTF8String);
        added++;
    }
    std::cout<<(added==urls.count?line:"filesfailed")<<std::endl;
}
Id clipboardVersion(){return Id(NSPasteboard.generalPasteboard.changeCount)+1;}
bool copyFiles(std::istringstream& line,Id expected){
    NSMutableArray* urls=[NSMutableArray array];
    std::string word;
    while(line>>word){
        NSString* path=[NSString stringWithUTF8String:decodePath(word).c_str()];
        if(!path.isAbsolutePath)return false;
        [urls addObject:[NSURL fileURLWithPath:path]];
    }
    if(!urls.count||(expected&&expected!=clipboardVersion()))return false;
    [NSPasteboard.generalPasteboard clearContents];
    return [NSPasteboard.generalPasteboard writeObjects:urls];
}
