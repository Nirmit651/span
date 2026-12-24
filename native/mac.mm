#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#include "common.hpp"

static pid_t owner;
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
static bool windowBox(Id id,Box& out,pid_t* pid=nullptr){
    NSDictionary* row=windows(kCGWindowListOptionIncludingWindow,(CGWindowID)id).firstObject;
    if([row[@"kCGWindowNumber"] unsignedIntValue]!=id||![row[@"kCGWindowIsOnscreen"] boolValue]||!getBox(row,out))return false;
    if(pid)*pid=[row[@"kCGWindowOwnerPID"] intValue];
    return true;
}
bool bounds(Box& out){
    return windowBox(target,out,&owner)&&owner;
}
// This helper blocks on stdin without running an AppKit event loop. Query live AX focus.
static bool focusedOwner(){
    AXUIElementRef system=AXUIElementCreateSystemWide();
    if(!system)return false;
    CFTypeRef app=nullptr;
    AXError result=AXUIElementCopyAttributeValue(system,kAXFocusedApplicationAttribute,&app);
    CFRelease(system);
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
static bool matches(id item,Box box){
    if(!item||CFGetTypeID((__bridge CFTypeRef)item)!=AXUIElementGetTypeID())return false;
    AXUIElementRef w=(__bridge AXUIElementRef)item;
    AXUIElementSetMessagingTimeout(w,0.3f);
    id pos=attribute(w,kAXPositionAttribute),size=attribute(w,kAXSizeAttribute);
    CGPoint p;
    CGSize s;
    if(!pos||!size||CFGetTypeID((__bridge CFTypeRef)pos)!=AXValueGetTypeID()||
       CFGetTypeID((__bridge CFTypeRef)size)!=AXValueGetTypeID()||
       !AXValueGetValue((__bridge AXValueRef)pos,kAXValueTypeCGPoint,&p)||
       !AXValueGetValue((__bridge AXValueRef)size,kAXValueTypeCGSize,&s)||
       fabs(p.x-box.x)>1||fabs(p.y-box.y)>1||fabs(s.width-box.w)>1||fabs(s.height-box.h)>1)return false;
    return true;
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
    if(!key)return windowAt(p,b)==target;
    // AppKit can list a small title-bar surface ahead of the actual key window.
    if(!bounds(b)||!focusedOwner())return false;
    __attribute__((objc_precise_lifetime)) id application=CFBridgingRelease(AXUIElementCreateApplication(owner));
    AXUIElementRef app=(__bridge AXUIElementRef)application;
    id selected=selectedWindow(app,b);
    id focused=attribute(app,kAXFocusedWindowAttribute);
    return selected&&focused&&CFEqual((__bridge CFTypeRef)selected,(__bridge CFTypeRef)focused);
}
bool prepareClick(Box box,Pixel){
    if(!AXIsProcessTrusted())return false;
    __attribute__((objc_precise_lifetime)) id application=CFBridgingRelease(AXUIElementCreateApplication(owner));
    AXUIElementRef app=(__bridge AXUIElementRef)application;
    __attribute__((objc_precise_lifetime)) id item=selectedWindow(app,box);
    if(!item||AXUIElementPerformAction((__bridge AXUIElementRef)item,kAXRaiseAction)!=kAXErrorSuccess)return false;
    AXUIElementSetAttributeValue(app,kAXFrontmostAttribute,kCFBooleanTrue);
    for(int i=0;i<12;i++){
        if(allowed(last,true))return true;
        [NSThread sleepForTimeInterval:0.01];
    }
    return false;
}
bool restoreWindow(Box box,int x,int y,int,int){
    if(!AXIsProcessTrusted())return false;
    id application=CFBridgingRelease(AXUIElementCreateApplication(owner));
    id item=selectedWindow((__bridge AXUIElementRef)application,box);
    CGPoint pos=CGPointMake(x,y);
    id value=CFBridgingRelease(AXValueCreate(kAXValueTypeCGPoint,&pos));
    return item&&value&&AXUIElementSetAttributeValue((__bridge AXUIElementRef)item,kAXPositionAttribute,(__bridge CFTypeRef)value)==kAXErrorSuccess;
}
bool resizeWindow(Box box,int width,int height){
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
        if(requested.width<320||requested.height<180||!allowed(last,true))return false;
        id value=CFBridgingRelease(AXValueCreate(kAXValueTypeCGSize,&requested));
        return value&&AXUIElementSetAttributeValue(w,kAXSizeAttribute,(__bridge CFTypeRef)value)==kAXErrorSuccess;
    }
    return false;
}
static CGEventFlags flags;
bool post(CGEventRef e){
    if(!e)return false;
    CGEventSetFlags(e,flags);
    CGEventPost(kCGHIDEventTap,e);CFRelease(e);return true;
}
bool press(int k,bool down){
    CGEventFlags mask=k==55?kCGEventFlagMaskCommand:k==56?kCGEventFlagMaskShift:k==58?kCGEventFlagMaskAlternate:k==59?kCGEventFlagMaskControl:0;
    flags=down?flags|mask:flags&~mask;
    return post(CGEventCreateKeyboardEvent(nullptr,k,down));
}
void warp(Pixel p){CGWarpMouseCursorPosition(CGPointMake(p.x,p.y));}
bool mouse(Pixel p,std::string op,int a,int b){
    CGPoint pos=CGPointMake(p.x,p.y);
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
    return post(CGEventCreateMouseEvent(nullptr,type,pos,button));
}
void probe(){
    auto e=CGEventCreate(nullptr);if(!e)return;
    auto pos=CGEventGetLocation(e);CFRelease(e);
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
int main(){
    std::cout<<(AXIsProcessTrusted()?"available":"permission")<<std::endl;
    std::string line;
    while(std::getline(std::cin,line))@autoreleasepool {process(line);}
    releaseAll();
}

void readFiles(){
    auto urls=[NSPasteboard.generalPasteboard readObjectsForClasses:@[[NSURL class]]
        options:@{NSPasteboardURLReadingFileURLsOnlyKey:@YES}];
    std::string line="files";
    for(NSURL* url in urls){
        if(!url.isFileURL||!url.path.length||line.size()>65536)break;
        line+=" "+encodePath(url.path.UTF8String);
    }
    std::cout<<line<<std::endl;
}
bool copyFiles(std::istringstream& line){
    NSMutableArray* urls=[NSMutableArray array];
    std::string word;
    while(line>>word){
        NSString* path=[NSString stringWithUTF8String:decodePath(word).c_str()];
        if(!path.isAbsolutePath)return false;
        [urls addObject:[NSURL fileURLWithPath:path]];
    }
    if(!urls.count)return false;
    [NSPasteboard.generalPasteboard clearContents];
    return [NSPasteboard.generalPasteboard writeObjects:urls];
}
