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
bool bounds(Box& out){
    NSDictionary* row=windows(kCGWindowListOptionIncludingWindow,(CGWindowID)target).firstObject;
    owner=[row[@"kCGWindowOwnerPID"] intValue];
    return owner&&[row[@"kCGWindowIsOnscreen"] boolValue]&&getBox(row,out);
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
bool allowed(Pixel p,bool key){
    if(!AXIsProcessTrusted())return false;
    if(!target)return true;
    Box b;
    if(key){
        if(!focusedOwner())return false;
        for(NSDictionary* row in windows(kCGWindowListOptionOnScreenOnly|kCGWindowListExcludeDesktopElements))
            if([row[@"kCGWindowLayer"] intValue]==0 && [row[@"kCGWindowOwnerPID"] intValue]==owner)
                return [row[@"kCGWindowNumber"] unsignedIntValue]==target;
        return false;
    }
    return windowAt(p,b)==target;
}
static id attribute(AXUIElementRef item,CFStringRef name){
    CFTypeRef result=nullptr;
    if(AXUIElementCopyAttributeValue(item,name,&result)!=kAXErrorSuccess)return nil;
    return CFBridgingRelease(result);
}
bool resizeWindow(Box box,int width,int height){
    // Match the focused AX window against the selected Quartz window, including its origin.
    __attribute__((objc_precise_lifetime)) id application=CFBridgingRelease(AXUIElementCreateApplication(owner));
    AXUIElementRef app=(__bridge AXUIElementRef)application;
    AXUIElementSetMessagingTimeout(app,0.3f);
    __attribute__((objc_precise_lifetime)) id focused=attribute(app,kAXFocusedWindowAttribute);
    if(!focused||CFGetTypeID((__bridge CFTypeRef)focused)!=AXUIElementGetTypeID())return false;
    AXUIElementRef w=(__bridge AXUIElementRef)focused;
    AXUIElementSetMessagingTimeout(w,0.3f);
    id pos=attribute(w,kAXPositionAttribute),size=attribute(w,kAXSizeAttribute);
    CGPoint p;
    CGSize s;
    if(!pos||!size||CFGetTypeID((__bridge CFTypeRef)pos)!=AXValueGetTypeID()||
       CFGetTypeID((__bridge CFTypeRef)size)!=AXValueGetTypeID()||
       !AXValueGetValue((__bridge AXValueRef)pos,kAXValueTypeCGPoint,&p)||
       !AXValueGetValue((__bridge AXValueRef)size,kAXValueTypeCGSize,&s)||
       fabs(p.x-box.x)>1||fabs(p.y-box.y)>1||fabs(s.width-box.w)>1||fabs(s.height-box.h)>1)return false;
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
    auto id=windowAt(p,box);
    std::cout<<"probe "<<p.x<<" "<<p.y<<" "<<CGEventSourceButtonState(kCGEventSourceStateCombinedSessionState,kCGMouseButtonLeft)
        <<" "<<id<<" "<<box.x<<" "<<box.y<<std::endl;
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
