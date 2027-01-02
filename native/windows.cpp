#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <shellapi.h>
#include <dwmapi.h>
#include <ole2.h>
#include <oleacc.h>
#include "common.hpp"
#include "windows-display.hpp"
#include <cstring>

HWND handle(){return reinterpret_cast<HWND>(static_cast<uintptr_t>(target));}
struct WindowIdentity {
    HWND window;
    DWORD thread,pid;
    bool browser;
    WINDOWPLACEMENT minimized;
    bool valid() const {
        DWORD owner=0;
        return window&&window==handle()&&thread&&
            GetWindowThreadProcessId(window,&owner)==thread&&pid==owner;
    }
} selected={};
struct Parking : WindowIdentity {
    RECT home,corner;
    WINDOWPLACEMENT placement;
    HMONITOR temporary;
    LONG anchor;
    HWND pressed,cover;
    bool promoted,onDisplay,retried;
    POINT pressPoint;
    bool dragging;
} parked={};
// Independent window helpers can share the same temporary output.
constexpr auto sharedBrowser=L"Span.TemporaryBrowserWindow";
constexpr UINT passivePlacement=SWP_ASYNCWINDOWPOS|SWP_NOACTIVATE|SWP_NOZORDER|SWP_NOOWNERZORDER;
// A covered primary press stays on the client-message path through release,
// even if focus or the covering window changes during the gesture.
bool clientGesture=false;

// A minimized window can disappear from Electron's picker without closing.
const char* sourceState(){
    if(!selected.valid())return "closed";
    DWORD cloaked=0;
    HWND w=selected.window;
    if(!IsWindowVisible(w)||
       (SUCCEEDED(DwmGetWindowAttribute(w,DWMWA_CLOAKED,&cloaked,sizeof cloaked))&&cloaked))
        return "hidden";
    return IsIconic(w)?"minimized":"visible";
}

bool moveTo(HWND w,int x,int y){
    if(!SetWindowPos(w,nullptr,x,y,0,0,SWP_ASYNCWINDOWPOS|SWP_NOSIZE|
        SWP_NOZORDER|SWP_NOOWNERZORDER|SWP_NOACTIVATE))return false;
    for(int i=0;i<40;i++){
        RECT r;
        if(!GetWindowRect(w,&r))return false;
        if(std::abs(r.left-x)<=2&&std::abs(r.top-y)<=2)return true;
        Sleep(5);
    }
    return false;
}
constexpr UINT passiveMove=SWP_ASYNCWINDOWPOS|SWP_NOACTIVATE|SWP_NOSIZE|SWP_NOOWNERZORDER;
bool topmost(HWND w){return (GetWindowLongPtrW(w,GWL_EXSTYLE)&WS_EX_TOPMOST)!=0;}
// A second request can arrive while the shared browser panel is minimized.
static bool showChooser(const std::string& command,bool minimize=false){
    std::istringstream input(command);
    Id expected=0;
    std::string tag;
    if(!(input>>expected>>tag)||!input.eof()||!expected||expected!=target||
       tag.size()!=16||tag.find_first_not_of("0123456789abcdef")!=std::string::npos)return false;
    if(!selected.valid())return false;
    const auto prefix=L"Span \u00b7 Tab sound "+std::wstring(tag.begin(),tag.end());
    auto matches=[&](HWND w){
        DWORD owner=0;
        wchar_t title[128];
        return w!=handle()&&GetWindowThreadProcessId(w,&owner)&&owner==selected.pid&&
            IsWindowVisible(w)&&GetWindowTextW(w,title,128)&&!wcsncmp(title,prefix.c_str(),prefix.size());
    };
    HWND panel=nullptr;
    for(HWND w=GetTopWindow(nullptr);w;w=GetWindow(w,GW_HWNDNEXT)){
        if(!matches(w))continue;
        if(panel)return false;
        panel=w;
    }
    if(!panel)return false;
    // One panel can serve several helpers. Only undo a promotion made by Span.
    constexpr auto promoted=L"Span.TabSound.TemporaryTopmost";
    if(minimize){
        if(GetPropW(panel,promoted)&&SetWindowPos(panel,HWND_NOTOPMOST,0,0,0,0,passiveMove|SWP_NOMOVE))
            RemovePropW(panel,promoted);
        return ShowWindowAsync(panel,SW_SHOWMINNOACTIVE)!=FALSE;
    }
    if(IsIconic(panel)||IsZoomed(panel)){
        ShowWindowAsync(panel,SW_RESTORE);
        return false; // Restore is asynchronous. Recheck after the browser handles it.
    }
    RECT r;
    MONITORINFO m={sizeof(MONITORINFO)};
    if(!GetWindowRect(panel,&r)||!GetMonitorInfoW(
        parked.onDisplay?MonitorFromPoint({0,0},MONITOR_DEFAULTTOPRIMARY):
        MonitorFromWindow(GetForegroundWindow(),MONITOR_DEFAULTTOPRIMARY),&m))return false;
    const auto& work=m.rcWork;
    const LONG width=r.right-r.left,height=r.bottom-r.top;
    POINT center={r.left+width/2,r.top+height/2};
    // Focus can be denied when a different app is active. Verify the panel is
    // reachable even when Windows would only flash its taskbar icon.
    if(r.left>=work.left&&r.top>=work.top&&r.right<=work.right&&r.bottom<=work.bottom&&
       GetAncestor(WindowFromPoint(center),GA_ROOT)==panel)return true;
    if(!selected.valid()||!matches(panel))return false;
    if(!topmost(panel)&&!SetPropW(panel,promoted,reinterpret_cast<HANDLE>(1)))return false;
    const LONG w=std::min(width,work.right-work.left),h=std::min(height,work.bottom-work.top);
    SetWindowPos(panel,HWND_TOPMOST,work.left+(work.right-work.left-w)/2,
        work.top+(work.bottom-work.top-h)/2,w,h,SWP_ASYNCWINDOWPOS|SWP_NOACTIVATE|SWP_NOOWNERZORDER);
    return false;
}
bool lowerCorner(){
    if(!parked.promoted)return true;
    if(!parked.valid()||!SetWindowPos(parked.window,HWND_NOTOPMOST,0,0,0,0,
        passiveMove|SWP_NOMOVE))return false;
    for(int i=0;i<40&&parked.valid()&&topmost(parked.window);i++)Sleep(5);
    if(!parked.valid()||topmost(parked.window))return false;
    parked.promoted=false;
    parked.cover=nullptr;
    return true;
}

// Chromium can activate itself when restoring directly from the taskbar.
// Queue both requests together, only for the minimized browser we verified.
static bool resumeSource(){
    HWND w=selected.window;
    if(!selected.valid()||!IsWindowVisible(w))return false;
    if(!IsIconic(w))return true;
    const bool hide=selected.browser&&GetForegroundWindow()!=w;
    if(hide&&!ShowWindowAsync(w,SW_HIDE))return false;
    if(ShowWindowAsync(w,SW_SHOWNOACTIVATE))return true;
    if(hide&&selected.valid())ShowWindowAsync(w,SW_SHOWMINNOACTIVE);
    return false;
}

// Chrome may inherit the last browser window's monitor for New Window.
// Only rescue ordinary windows on Span's own output, on the shared browser's UI thread.
static BOOL CALLBACK recoverBrowserWindow(HWND w,LPARAM){
    DWORD pid=0,cloaked=0;
    wchar_t name[64];
    if(w==parked.window||GetWindowThreadProcessId(w,&pid)!=parked.thread||pid!=parked.pid||
       GetPropW(w,sharedBrowser)||GetWindow(w,GW_OWNER)||!IsWindowVisible(w)||IsIconic(w)||
       (GetWindowLongPtrW(w,GWL_EXSTYLE)&(WS_EX_TOOLWINDOW|WS_EX_NOACTIVATE))||
       !(GetWindowLongPtrW(w,GWL_STYLE)&WS_THICKFRAME)||
       !GetClassNameW(w,name,64)||wcscmp(name,L"Chrome_WidgetWin_1")||
       MonitorFromWindow(w,MONITOR_DEFAULTTONULL)!=parked.temporary||
       FAILED(DwmGetWindowAttribute(w,DWMWA_CLOAKED,&cloaked,sizeof cloaked))||cloaked)return TRUE;
    const auto home=MonitorFromRect(&parked.home,MONITOR_DEFAULTTONULL);
    MONITORINFO m={sizeof(MONITORINFO)};
    RECT r;
    if(!home||home==parked.temporary||!GetMonitorInfoW(home,&m)||!GetWindowRect(w,&r))return TRUE;
    const auto& a=m.rcWork;
    const LONG width=std::min(r.right-r.left,a.right-a.left);
    const LONG height=std::min(r.bottom-r.top,a.bottom-a.top);
    if(width>0&&height>0&&parked.valid()&&!GetPropW(w,sharedBrowser))
        SetWindowPos(w,nullptr,(a.left+a.right-width)/2,(a.top+a.bottom-height)/2,width,height,
            SWP_ASYNCWINDOWPOS|SWP_NOACTIVATE|SWP_NOZORDER|SWP_NOOWNERZORDER);
    return TRUE;
}

// A minimized window stops drawing. Restore only the window we moved.
bool maintainPlacement(bool returning=false){
    HWND w=parked.window;
    if(!w||!parked.valid()||!IsWindowVisible(w))return false;
    if(IsIconic(w)){
        lowerCorner();
        parked.cover=nullptr;
        return resumeSource();
    }
    if(!returning&&parked.temporary&&MonitorFromWindow(w,MONITOR_DEFAULTTONULL)==parked.temporary){
        MONITORINFO m={sizeof(MONITORINFO)};
        if(GetMonitorInfoW(parked.temporary,&m)&&!(m.dwFlags&MONITORINFOF_PRIMARY))
            EnumThreadWindows(parked.thread,recoverBrowserWindow,0);
    }
    // A dedicated extended display needs no corner promotion or cursor adjustment.
    if(parked.onDisplay)return true;
    // Only the verified corner may stay above other windows. Relinquish it
    // if the user moves or resizes the original locally.
    RECT r;
    if(returning||!GetWindowRect(w,&r)||!EqualRect(&r,&parked.corner))return lowerCorner();
    if(!buttons.empty()||GetAsyncKeyState(VK_LBUTTON)<0)return true;
    POINT sample={r.left+MulDiv(12,GetDpiForWindow(w),96),r.top+MulDiv(9,GetDpiForWindow(w),96)};
    HWND above=GetAncestor(WindowFromPoint(sample),GA_ROOT);
    HWND foreground=GetForegroundWindow();
    RECT bounds;
    // A topmost surface can cover the strip without taking foreground.
    // Check the origin too so staggered parked windows don't fight each other.
    bool covered=above&&above!=w&&foreground&&foreground!=w&&
        (above==foreground||(GetWindowRect(foreground,&bounds)&&PtInRect(&bounds,sample))||
         (topmost(above)&&GetWindowRect(above,&bounds)&&PtInRect(&bounds,{r.left,r.top})));
    if(parked.cover!=foreground)parked.cover=nullptr;
    bool promote=!topmost(w);
    if((promote||(covered&&(!parked.cover||!parked.retried)))&&
       !std::strcmp(sourceState(),"visible")){
        // Chromium tracks location changes but can miss a pure Z-order change.
        // Alternate by one pixel, with no drift and no change to foreground focus.
        LONG x=parked.anchor-(r.left==parked.anchor?1:0);
        if(SetWindowPos(w,HWND_TOPMOST,x,r.top,0,0,passiveMove)){
            parked.retried=parked.cover!=nullptr;
            parked.cover=covered?foreground:nullptr;
            parked.promoted|=promote;
            OffsetRect(&parked.corner,x-r.left,0);
        }
    }
    return true;
}
// Per-monitor-aware apps can apply a second size change on WM_DPICHANGED.
// Check the settled rectangle on the destination before releasing either display.
static bool settleBounds(HMONITOR monitor,RECT target,const RECT* work=nullptr,UINT dpi=0){
    const auto w=parked.window;
    const auto deadline=GetTickCount64()+(work?2000:1000);
    ULONGLONG stable=0,retry=0;
    RECT last={};
    while(parked.valid()&&GetTickCount64()<deadline){
        const auto now=GetTickCount64();
        RECT r;
        if(IsIconic(w)||IsZoomed(w)||MonitorFromWindow(w,MONITOR_DEFAULTTONULL)!=monitor||
           !GetWindowRect(w,&r)||(dpi&&GetDpiForWindow(w)!=dpi))return false;
        // A player may enforce a larger minimum size at the new scale.
        // Allow it only after requesting our fit and only inside the display.
        const bool larger=work&&retry&&r.right>=target.right-2&&r.bottom>=target.bottom-2&&
            r.right<=work->right+2&&r.bottom<=work->bottom+2;
        if(std::abs(r.left-target.left)<=2&&std::abs(r.top-target.top)<=2&&
           (larger||(std::abs(r.right-target.right)<=2&&std::abs(r.bottom-target.bottom)<=2))){
            if(!stable||!EqualRect(&last,&r))stable=now;
            last=r;
            if(now-stable>=100)return true;
        }else{
            stable=0;
            if(now>=retry){
                if(!SetWindowPos(w,nullptr,target.left,target.top,target.right-target.left,
                                  target.bottom-target.top,passivePlacement))return false;
                retry=now+200;
            }
        }
        Sleep(5);
    }
    return false;
}

static bool fitWindow(HMONITOR monitor,const RECT& work,int x,int y,SIZE source,UINT fromDpi,UINT dpi){
    if(!dpi||!fromDpi||source.cx<=0||source.cy<=0)return false;
    LONG width=MulDiv(source.cx,dpi,fromDpi),height=MulDiv(source.cy,dpi,fromDpi);
    // A very short restored browser can leave room for only the toolbar.
    if(parked.browser&&height<MulDiv(480,dpi,96)){
        width=MulDiv(1024,dpi,96);
        height=MulDiv(720,dpi,96);
    }
    const double fit=std::min({1.,double(work.right-x)/width,double(work.bottom-y)/height});
    return settleBounds(monitor,{x,y,x+LONG(width*fit),y+LONG(height*fit)},&work,dpi);
}

void unpark(){
    if(!parked.window)return;
    releaseAll();
    bool ok=lowerCorner()&&maintainPlacement(true);
    // Return or EOF may race the restore request, which runs on the owner's thread.
    for(int i=0;ok&&i<60&&parked.valid()&&IsIconic(parked.window);i++)Sleep(5);
    ok=ok&&parked.valid()&&!IsIconic(parked.window);
    if(ok&&(parked.onDisplay||parked.placement.showCmd==SW_SHOWMAXIMIZED)){
        parked.placement.flags|=WPF_ASYNCWINDOWPLACEMENT;
        // Restore at the home DPI before maximizing. Some players cache the
        // size at WM_DPICHANGED and ignore later updates while maximized.
        auto back=parked.placement;
        const bool maximize=parked.onDisplay&&back.showCmd==SW_SHOWMAXIMIZED;
        if(maximize)back.showCmd=SW_SHOWNOACTIVATE;
        ok=SetWindowPlacement(parked.window,&back)!=FALSE;
        // An async request is only queued. Wait for the move before detaching.
        if(ok&&parked.onDisplay){
            const auto home=MonitorFromRect(&parked.home,MONITOR_DEFAULTTONEAREST);
            ok=false;
            for(int i=0;i<200&&parked.valid();i++){
                if(home&&MonitorFromWindow(parked.window,MONITOR_DEFAULTTONULL)==home&&!IsZoomed(parked.window)){
                    ok=!(GetWindowLongPtrW(parked.window,GWL_STYLE)&WS_THICKFRAME)||
                        settleBounds(home,parked.home);
                    break;
                }
                Sleep(5);
            }
            if(maximize&&parked.valid()){
                ok=SetWindowPlacement(parked.window,&parked.placement)&&ok;
                for(int i=0;i<60&&parked.valid()&&!IsZoomed(parked.window);i++)Sleep(5);
                ok=ok&&parked.valid()&&IsZoomed(parked.window)&&
                    MonitorFromWindow(parked.window,MONITOR_DEFAULTTONULL)==home;
            }
        }
    }else if(ok)ok=moveTo(parked.window,parked.home.left,parked.home.top);
    if(parked.temporary&&parked.valid())RemovePropW(parked.window,sharedBrowser);
    parked={};
    std::cout<<(ok?"unparked":"restorefailed")<<std::endl;
}
bool park(int slot,const POINT* destination=nullptr,bool temporary=false){
    HWND w=handle();
    if(!selected.valid()||parked.window||!buttons.empty()||!keys.empty()||
       !IsWindowVisible(w)||GetAncestor(w,GA_ROOT)!=w||!(GetWindowLongPtrW(w,GWL_STYLE)&WS_CAPTION))
        return false;
    MONITORINFO m={sizeof(MONITORINFO)};
    const auto home=MonitorFromWindow(w,MONITOR_DEFAULTTONEAREST);
    const auto monitor=destination?MonitorFromPoint(*destination,MONITOR_DEFAULTTONULL):home;
    if(!monitor||!GetMonitorInfoW(monitor,&m))return false;
    if(destination&&(monitor==home||(m.dwFlags&MONITORINFOF_PRIMARY)))return false;
    // Avoid placing most of the window on a second display or changing its DPI.
    if(!destination&&m.rcMonitor.right!=GetSystemMetrics(SM_XVIRTUALSCREEN)+GetSystemMetrics(SM_CXVIRTUALSCREEN))
        return false;
    auto before=temporary?selected.minimized:WINDOWPLACEMENT{};
    if(IsIconic(w)){
        if(!before.length){
            before.length=sizeof(before);
            if(!GetWindowPlacement(w,&before))return false;
        }
        if(!resumeSource())return false;
    }
    Parking saved={selected};
    saved.placement.length=sizeof(WINDOWPLACEMENT);
    // IsIconic can clear while both rectangles still describe the minimized icon.
    // Let Windows restore first. Only reapply the old workspace bounds if needed.
    for(int i=0;;i++){
        if(!saved.valid()||i>=100)return false;
        if(!IsIconic(w)&&GetWindowRect(w,&saved.home)&&!IsRectEmpty(&saved.home)&&
           MonitorFromRect(&saved.home,MONITOR_DEFAULTTONULL)&&
           GetWindowPlacement(w,&saved.placement)&&saved.placement.showCmd!=SW_SHOWMINIMIZED)break;
        if(i==12&&before.length&&!IsRectEmpty(&before.rcNormalPosition)&&
           !std::strcmp(sourceState(),"visible")){
            auto normal=before;
            normal.showCmd=SW_SHOWNOACTIVATE;
            normal.flags=WPF_ASYNCWINDOWPLACEMENT;
            if(!SetWindowPlacement(w,&normal))return false;
        }
        Sleep(5);
    }
    if(std::strcmp(sourceState(),"visible"))return false;
    if(before.flags&WPF_RESTORETOMAXIMIZED)saved.placement.showCmd=SW_SHOWMAXIMIZED;
    // Give each of the five windows its own exposed strip.
    const int x=MulDiv(16+5*slot,GetDpiForWindow(w),96);
    const int y=MulDiv(24-3*slot,GetDpiForWindow(w),96);
    parked=saved;
    parked.onDisplay=destination!=nullptr;
    if(IsZoomed(w)){
        if(!ShowWindowAsync(w,SW_SHOWNOACTIVATE)){parked={};return false;}
        // The zoom bit can clear before the window leaves its maximized rectangle.
        const auto& normal=saved.placement.rcNormalPosition;
        for(int i=0;i<60&&parked.valid();i++){
            RECT r;
            if(!IsZoomed(w)&&GetWindowRect(w,&r)&&
               std::abs((r.right-r.left)-(normal.right-normal.left))<=2&&
               std::abs((r.bottom-r.top)-(normal.bottom-normal.top))<=2)break;
            Sleep(5);
        }
    }
    if(destination){
        if(temporary&&selected.browser){
            if(!parked.valid()||!SetPropW(w,sharedBrowser,monitor)){unpark();return false;}
            parked.temporary=monitor;
        }
        // Keep the app's normal size when it fits. Stagger the origins so the
        // earlier share can still draw when another window joins the display.
        RECT r;
        const auto& a=m.rcWork;
        const int left=slot*24,top=(4-slot)*24;
        const UINT fromDpi=GetDpiForWindow(w);
        if(parked.valid()&&!IsZoomed(w)&&!IsIconic(w)&&GetWindowRect(w,&r)&&
           MonitorFromRect(&r,MONITOR_DEFAULTTONULL)&&
           a.right-a.left-left>=320&&a.bottom-a.top-top>=180){
            parked.home=r; // Normal screen coordinates after leaving maximized mode.
            // A distinct arrival position makes the final fit wait for the owner
            // to process a second move, even if the old size already looks right.
            const int inset=temporary&&(GetWindowLongPtrW(w,GWL_STYLE)&WS_THICKFRAME)?8:0;
            if(!SetWindowPos(w,nullptr,a.left+left+inset,a.top+top,
               std::min(r.right-r.left,a.right-a.left-left-inset),std::min(r.bottom-r.top,a.bottom-a.top-top),
               passivePlacement)){unpark();return false;}
            const SIZE source={r.right-r.left,r.bottom-r.top};
            // A cold display attach can delay the owner's first WM_WINDOWPOSCHANGED.
            for(int i=0;i<200&&parked.valid();i++){
                if(MonitorFromWindow(w,MONITOR_DEFAULTTONULL)==monitor){
                    if(inset){
                        for(int pass=0;pass<3&&parked.valid();pass++){
                            const UINT dpi=GetDpiForWindow(w);
                            const bool fit=fitWindow(monitor,a,a.left+left,a.top+top,source,fromDpi,dpi);
                            if(GetDpiForWindow(w)!=dpi)continue;
                            if(fit)return true;
                            break;
                        }
                        break;
                    }
                    if(GetWindowRect(w,&r)&&r.left>=m.rcMonitor.left-2&&r.top>=m.rcMonitor.top-2&&
                       r.right<=m.rcMonitor.right+2&&r.bottom<=m.rcMonitor.bottom+2)return true;
                }
                Sleep(5);
            }
        }
        unpark();
        return false;
    }
    if(parked.valid()&&!IsZoomed(w)&&moveTo(w,m.rcWork.right-x,m.rcWork.bottom-y)&&
       GetWindowRect(w,&parked.corner)){
        parked.anchor=parked.corner.left;
        return true;
    }
    unpark();
    return false;
}

// WinForms checks WindowFromPoint on mouse-up. Invoke only the verified push button,
// never the default action of an arbitrary off-screen element.
bool invokeButton(HWND w){
    IAccessible* element=nullptr;
    if(FAILED(AccessibleObjectFromWindow(w,OBJID_CLIENT,IID_IAccessible,
        reinterpret_cast<void**>(&element)))||!element)return false;
    VARIANT self={},role={};
    self.vt=VT_I4;
    self.lVal=CHILDID_SELF;
    bool ok=element->get_accRole(self,&role)==S_OK&&role.vt==VT_I4&&
        role.lVal==ROLE_SYSTEM_PUSHBUTTON&&selected.valid()&&GetAncestor(w,GA_ROOT)==handle()&&
        IsWindowEnabled(w)&&element->accDoDefaultAction(self)==S_OK;
    VariantClear(&role);
    element->Release();
    return ok;
}

// A windowed WebView2 embeds a separate Edge process below an in-process
// widget. Only that widget can bridge the process boundary, never a popup.
static bool embeddedWebView(HWND parent,HWND child){
    DWORD pid=0,host=0;
    wchar_t name[64],path[1024];
    DWORD length=ARRAYSIZE(path);
    if(!selected.valid()||!IsChild(handle(),child)||GetAncestor(child,GA_ROOT)!=handle()||
       GetParent(child)!=parent||!GetWindowThreadProcessId(parent,&host)||host!=selected.pid||
       !GetWindowThreadProcessId(child,&pid)||pid==host||
       !GetClassNameW(parent,name,64)||wcscmp(name,L"Chrome_WidgetWin_0")||
       !GetClassNameW(child,name,64)||wcscmp(name,L"Chrome_WidgetWin_1"))return false;
    HANDLE process=OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION,FALSE,pid);
    if(!process)return false;
    bool ok=QueryFullProcessImageNameW(process,0,path,&length)!=FALSE;
    CloseHandle(process);
    auto slash=ok?wcsrchr(path,L'\\'):nullptr;
    return slash&&!_wcsicmp(slash+1,L"msedgewebview2.exe");
}

// Hit test only inside the approved client. An off-display click must never warp the
// system cursor onto another application or fall back to desktop-wide SendInput.
bool clientMouse(Pixel p,const std::string& op,int a,int b){
    if(!selected.valid()||std::strcmp(sourceState(),"visible"))return false;
    HWND w=handle();
    POINT local={};
    for(int depth=0;depth<16;depth++){
        DWORD pid=0;
        RECT client;
        local={p.x,p.y};
        if(!GetWindowThreadProcessId(w,&pid)||!IsWindowEnabled(w)||
           !ScreenToClient(w,&local)||!GetClientRect(w,&client)||!PtInRect(&client,local))return false;
        if(pid!=selected.pid){
            if(!embeddedWebView(GetParent(w),w))return false;
            break;
        }
        HWND child=ChildWindowFromPointEx(w,local,CWP_SKIPINVISIBLE|CWP_SKIPTRANSPARENT);
        // WinForms wraps WebView2 in a transparent host. Don't redirect
        // ordinary transparent overlays or video compositor surfaces.
        if(child==w){
            HWND wrap=ChildWindowFromPointEx(w,local,CWP_SKIPINVISIBLE);
            DWORD owner=0;
            if(wrap&&wrap!=w&&GetWindowThreadProcessId(wrap,&owner)&&owner==selected.pid&&
               FindWindowExW(wrap,nullptr,L"Chrome_WidgetWin_0",nullptr))child=wrap;
        }
        if(!child)return false;
        if(child==w)break;
        if(depth==15)return false;
        w=child;
    }
    if(GetAncestor(w,GA_ROOT)!=handle()||local.x>32767||local.y>32767)return false;
    const LPARAM xy=MAKELPARAM(local.x,local.y);
    if(op=="wheel"){
        if(p.x < -32768||p.x>32767||p.y < -32768||p.y>32767)return false;
        return PostMessageW(w,b?WM_MOUSEWHEEL:WM_MOUSEHWHEEL,MAKEWPARAM(0,b?-b:a),MAKELPARAM(p.x,p.y));
    }
    // Keep taps deferred until release. Only begin a drag after real movement
    // within the same approved client, never across child or process boundaries.
    if(op=="move"){
        if(!parked.pressed)return PostMessageW(w,WM_MOUSEMOVE,0,xy)!=FALSE;
        if(parked.pressed!=w)return false;
        if(!buttons.count(0))return true;
        if(!parked.dragging){
            const POINT origin=parked.pressPoint;
            const UINT dpi=GetDpiForWindow(w);
            if(std::abs(local.x-origin.x)<GetSystemMetricsForDpi(SM_CXDRAG,dpi)&&
               std::abs(local.y-origin.y)<GetSystemMetricsForDpi(SM_CYDRAG,dpi))return true;
            if(!PostMessageW(w,WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(origin.x,origin.y)))return false;
            parked.dragging=true;
        }
        return PostMessageW(w,WM_MOUSEMOVE,MK_LBUTTON,xy)!=FALSE;
    }
    if(op=="down"){
        if(!buttons.empty())return false;
        parked.pressed=w;
        parked.pressPoint=local;
        return true;
    }
    if(op!="up"||parked.pressed!=w)return false;
    if(parked.dragging){
        if(!PostMessageW(w,WM_LBUTTONUP,0,xy))return false;
        parked.dragging=false;
        parked.pressed=nullptr;
        return true;
    }
    parked.pressed=nullptr;
    if(a==0&&w!=handle()){
        wchar_t name[256]={};
        GetClassNameW(w,name,256);
        // Different WinForms runtimes register both Button and BUTTON.
        constexpr wchar_t prefix[]=L"WindowsForms10.Button.";
        if(!_wcsicmp(name,L"Button")||!_wcsnicmp(name,prefix,ARRAYSIZE(prefix)-1)){
            const auto style=GetWindowLongPtrW(w,GWL_STYLE)&BS_TYPEMASK;
            if(style==BS_PUSHBUTTON||style==BS_DEFPUSHBUTTON||style==BS_OWNERDRAW)
                return invokeButton(w);
        }
    }
    const UINT downs[]={WM_LBUTTONDOWN,WM_MBUTTONDOWN,WM_RBUTTONDOWN};
    const UINT flags[]={MK_LBUTTON,MK_MBUTTON,MK_RBUTTON};
    return PostMessageW(w,downs[a],flags[a],xy)&&PostMessageW(w,downs[a]+1,0,xy);
}
bool bounds(Box& box){
    if(!selected.valid())return false;
    if(parked.window&&!parked.valid())return false;
    RECT r;
    if(!IsWindowVisible(handle())||IsIconic(handle()))return false;
    if(FAILED(DwmGetWindowAttribute(handle(),DWMWA_EXTENDED_FRAME_BOUNDS,&r,sizeof r))&&!GetWindowRect(handle(),&r))return false;
    box={double(r.left),double(r.top),double(r.right-r.left),double(r.bottom-r.top)};return true;
}
bool allowed(Pixel p,bool key){
    if(!target)return true;
    if(!selected.valid()||!IsWindowEnabled(handle()))return false;
    if(key)return GetForegroundWindow()==handle();
    return clientGesture||parked.valid()||GetAncestor(WindowFromPoint({p.x,p.y}),GA_ROOT)==handle();
}
bool prepareClick(Box,Pixel p){
    if(!selected.valid()||!IsWindowEnabled(handle())||std::strcmp(sourceState(),"visible"))return false;
    if(!parked.window&&allowed(p,false))return true;
    // Windows can decline activation. Never send a global click to the cover.
    // Keyboard events still require the exact foreground HWND.
    if(!allowed(p,true))SetForegroundWindow(handle());
    clientGesture=true;
    return selected.valid();
}
bool restoreWindow(Box,int x,int y,int width,int height){
    HWND w=handle();
    return !parked.window&&!IsZoomed(w)&&SetWindowPos(w,nullptr,x,y,width,height,
        SWP_ASYNCWINDOWPOS|(width?0:SWP_NOSIZE)|SWP_NOACTIVATE|SWP_NOZORDER|SWP_NOOWNERZORDER);
}
bool resizeWindow(Box box,int width,int height){
    HWND w=handle();
    if(parked.window||IsZoomed(w)||!(GetWindowLongPtrW(w,GWL_STYLE)&WS_THICKFRAME))return false;
    MONITORINFO monitor={sizeof(MONITORINFO)};
    RECT outer;
    UINT dpi=GetDpiForWindow(w);
    if(!dpi||!GetWindowRect(w,&outer)||
       !GetMonitorInfoW(MonitorFromWindow(w,MONITOR_DEFAULTTONEAREST),&monitor))return false;
    // Captured DWM bounds omit the invisible frame included in SetWindowPos.
    int roomX=monitor.rcWork.right-int(box.x),roomY=monitor.rcWork.bottom-int(box.y);
    if(roomX<320||roomY<180)return false;
    int cx=std::min(roomX,MulDiv(width,dpi,96))+outer.right-outer.left-int(box.w);
    int cy=std::min(roomY,MulDiv(height,dpi,96))+outer.bottom-outer.top-int(box.h);
    return GetForegroundWindow()==w&&SetWindowPos(w,nullptr,0,0,cx,cy,
        SWP_ASYNCWINDOWPOS|SWP_NOACTIVATE|SWP_NOMOVE|SWP_NOZORDER|SWP_NOOWNERZORDER);
}
bool press(int k,bool down){
    INPUT i={};i.type=INPUT_KEYBOARD;i.ki.wVk=WORD(k);
    i.ki.dwFlags=down?0:KEYEVENTF_KEYUP;
    if(k>=33&&k<=46)i.ki.dwFlags|=KEYEVENTF_EXTENDEDKEY;
    return SendInput(1,&i,sizeof i)==1;
}
bool warp(Pixel p,bool){return SetCursorPos(p.x,p.y)!=FALSE;}
bool cursor(Position& p){
    POINT pos;
    if(!GetCursorPos(&pos))return false;
    p={double(pos.x),double(pos.y)};
    return true;
}
bool mouse(Position location,std::string op,int a,int b){
    Pixel p=location.rounded();
    if(parked.window||clientGesture){
        if(op=="cancel"){
            DWORD owner=0;
            HWND w=parked.pressed;
            if(parked.dragging&&selected.valid()&&w&&GetWindowThreadProcessId(w,&owner)&&
               (owner==selected.pid||embeddedWebView(GetParent(w),w))&&GetAncestor(w,GA_ROOT)==handle()&&
               !PostMessageW(w,WM_CANCELMODE,0,0))return false;
            parked.dragging=false;
            parked.pressed=nullptr;
            return true;
        }
        return clientMouse(p,op,a,b);
    }
    // Cancellation must release at the current position, even if a warp is denied.
    if(op!="cancel"&&!SetCursorPos(p.x,p.y))return false;
    if(op=="move")return true;
    INPUT i={};i.type=INPUT_MOUSE;
    if(op=="wheel"){
        i.mi.dwFlags=b?MOUSEEVENTF_WHEEL:MOUSEEVENTF_HWHEEL;
        i.mi.mouseData=DWORD(b?-b:a);
    }else{
        DWORD down[]={MOUSEEVENTF_LEFTDOWN,MOUSEEVENTF_MIDDLEDOWN,MOUSEEVENTF_RIGHTDOWN};
        DWORD up[]={MOUSEEVENTF_LEFTUP,MOUSEEVENTF_MIDDLEUP,MOUSEEVENTF_RIGHTUP};
        i.mi.dwFlags=op=="down"?down[a]:up[a]; // Cancel also releases the native button.
    }
    return SendInput(1,&i,sizeof i)==1;
}
void probe(){
    POINT p={};
    if(!GetCursorPos(&p)){std::cout<<"probe failed"<<std::endl;return;}
    const bool down=bool(GetAsyncKeyState(VK_LBUTTON)&0x8000);
    static bool held=false;
    static HWND moving=nullptr;
    static DWORD owner=0;
    HWND w=GetAncestor(WindowFromPoint(p),GA_ROOT);
    if(down&&!held){
        moving=w;
        owner=0;
        GetWindowThreadProcessId(moving,&owner);
    }
    // Query the pinned window's own thread. A foreground Snap overlay can
    // temporarily own a different GUI thread while the drag is in progress.
    bool moveSize=false;
    if(held||down){
        GUITHREADINFO gui={sizeof(GUITHREADINFO)};
        DWORD pid=0;
        DWORD thread=GetWindowThreadProcessId(moving,&pid);
        if(!owner||!thread||owner!=pid) moving=nullptr;
        else if(GetGUIThreadInfo(thread,&gui)&&gui.hwndMoveSize){
            if(GetAncestor(gui.hwndMoveSize,GA_ROOT)!=moving)moving=nullptr;
            else moveSize=(gui.flags&GUI_INMOVESIZE)!=0;
        }
        w=moving;
    }
    held=down;
    RECT r={};
    if(!GetWindowRect(w,&r))w=nullptr;
    std::cout<<"probe "<<p.x<<" "<<p.y<<" "<<down
        <<" "<<reinterpret_cast<uintptr_t>(w)<<" "<<r.left<<" "<<r.top
        <<" "<<r.right-r.left<<" "<<r.bottom-r.top
        <<" "<<bool(w&&IsZoomed(w))<<" "<<moveSize<<std::endl;
}
#ifdef SPAN_AUDIO
#include "windows-audio.hpp"
#endif
int main(int argc,char** argv){
#ifdef SPAN_AUDIO
    if(argc==3&&(std::string(argv[1])=="--app-audio"||std::string(argv[1])=="--move-audio")){
        char* end=nullptr;
        Id id=strtoull(argv[2],&end,10);
        if(!id||*end)return 2;
        return captureAppAudio(id,std::string(argv[1])=="--move-audio");
    }
#endif
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    if(argc==2&&std::string(argv[1])=="--temporary")return playbackDisplay::run(false);
    if(argc==2&&std::string(argv[1])=="--display-status")return playbackDisplay::run(true);
    const HRESULT ole=OleInitialize(nullptr);
    // Private one-shot timer. No change to the system timer period. Wait only
    // when the desktop controller requests a tick, never while disconnected.
    HANDLE timer=nullptr;
    std::cout<<"available"<<std::endl;
    std::string line;
    while(std::getline(std::cin,line)){
        if(buttons.empty())clientGesture=false;
        if(line=="idle"){std::cout<<"idle"<<std::endl;continue;}
        if(line=="displaystatus"){
            std::cout<<"displaystatus "<<playbackDisplay::status()<<std::endl;
            continue;
        }
        if(line=="pulse"){
            // CREATE_WAITABLE_TIMER_HIGH_RESOLUTION, absent in older SDK headers.
            if(!timer)timer=CreateWaitableTimerExW(nullptr,nullptr,0x2,TIMER_MODIFY_STATE|SYNCHRONIZE);
            LARGE_INTEGER delay;
            delay.QuadPart=-40000; // 4 ms in relative 100 ns units
            bool ok=timer&&SetWaitableTimer(timer,&delay,0,nullptr,nullptr,FALSE)
                &&WaitForSingleObject(timer,50)==WAIT_OBJECT_0;
            std::cout<<(ok?"pulse":"pulsefailed")<<std::endl;
            continue;
        }
        if(line.starts_with("minimizeChooser ")){
            showChooser(line.substr(16),true);
            continue;
        }
        if(line.starts_with("chooser ")){
            std::cout<<(showChooser(line.substr(8))?"chooserready":"chooserfailed")<<std::endl;
            continue;
        }
        if(line=="park"||(line.size()==5&&line.compare(0,4,"park")==0&&line[4]>='2'&&line[4]<='5')){std::cout<<(park(line=="park"?0:line[4]-'1')?"parked":"parkfailed")<<std::endl;continue;}
        if(line=="rememberzoom"){
            // Connecting the display can itself restore a minimized app to normal size.
            WINDOWPLACEMENT p={sizeof(WINDOWPLACEMENT)};
            selected.minimized={};
            if(selected.valid()&&!parked.window&&IsIconic(handle())&&GetWindowPlacement(handle(),&p))
                selected.minimized=p;
            continue;
        }
        if(line.starts_with("playbackvirtual ")){
            playbackDisplay::Output output;
            POINT point;
            bool ok=line.size()==17&&line.back()>='0'&&line.back()<='4'&&
                playbackDisplay::identify(output)&&playbackDisplay::center(output,point);
            if(ok&&parked.window)unpark();
            std::cout<<(ok&&park(line.back()-'0',&point,true)?"playing":"playbackfailed")<<std::endl;
            selected.minimized={};
            continue;
        }
        if(line=="endplayback"){
            selected.minimized={};
            unpark();
            std::cout<<"playbackend"<<std::endl;
            continue;
        }
        if(line.starts_with("displaypark ")){
            std::istringstream params(line.substr(12));
            int slot;
            POINT point={};
            bool ok=(params>>slot>>point.x>>point.y)&&params.eof()&&slot>=0&&slot<5&&park(slot,&point);
            std::cout<<(ok?"displayparked":"parkfailed")<<std::endl;
            continue;
        }
        if(line=="unpark"){selected.minimized={};unpark();continue;}
        if(line=="maintain"){maintainPlacement();continue;}
        if(line.starts_with("source ")){
            std::cout<<line<<" "<<sourceState()<<std::endl;
            continue;
        }
        if(line.starts_with("target "))unpark();
        process(line);
        if(line.starts_with("target ")){
            selected={handle()};
            if(!target)continue;
            selected.thread=GetWindowThreadProcessId(handle(),&selected.pid);
            if(!selected.valid())continue;
            DWORD pid=selected.pid;
            HANDLE app=OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION,FALSE,pid);
            const char* name=nullptr;
            wchar_t path[32768];
            DWORD length=32768;
            if(app&&QueryFullProcessImageNameW(app,0,path,&length)){
                const wchar_t* slash=wcsrchr(path,L'\\');
                if(slash){
                    if(!_wcsicmp(slash+1,L"chrome.exe"))name="chrome";
                    if(!_wcsicmp(slash+1,L"msedge.exe"))name="edge";
                    if(!_wcsicmp(slash+1,L"brave.exe"))name="brave";
                }
            }
            if(app)CloseHandle(app);
            selected.browser=name!=nullptr;
            if(name)std::cout<<"browser "<<target<<" "<<name<<std::endl;
        }
    }
    releaseAll();
    unpark();
    if(timer)CloseHandle(timer);
    if(SUCCEEDED(ole))OleUninitialize();
}

#include <shlobj.h>
#include <vector>
void readFiles(){
    std::string line="files";
    if(OpenClipboard(nullptr)){
        HDROP drop=static_cast<HDROP>(GetClipboardData(CF_HDROP));
        const UINT count=drop?DragQueryFileW(drop,0xffffffff,nullptr,0):0;
        UINT n=0;
        for(;n<count&&n<256&&line.size()<65536;n++){
            UINT size=DragQueryFileW(drop,n,nullptr,0);
            if(!size||size>=32768)break;
            std::vector<wchar_t> wide(size+1);
            if(!DragQueryFileW(drop,n,wide.data(),size+1))break;
            std::string path(size*4,'\0');
            int len=WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,wide.data(),size,path.data(),int(path.size()),nullptr,nullptr);
            if(!len)break;
            line+=" "+encodePath(path.substr(0,len));
        }
        if(n!=count)line="filesfailed";
        CloseClipboard();
    }else line="filesfailed";
    std::cout<<line<<std::endl;
}
Id clipboardVersion(){return GetClipboardSequenceNumber();}
bool copyFiles(std::istringstream& line,Id expected){
    std::wstring all;
    std::string word;
    while(line>>word){
        auto path=decodePath(word);
        if(path.empty())return false;
        std::wstring wide(path.size(),0);
        int len=MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,path.data(),int(path.size()),wide.data(),int(wide.size()));
        if(!len)return false;
        all.append(wide.data(),len);all.push_back(0);
    }
    if(all.empty())return false;
    const auto bytes=(all.size()+1)*sizeof(wchar_t);
    HGLOBAL data=GlobalAlloc(GMEM_MOVEABLE|GMEM_ZEROINIT,sizeof(DROPFILES)+bytes);
    if(!data)return false;
    DROPFILES* header=static_cast<DROPFILES*>(GlobalLock(data));
    if(!header){GlobalFree(data);return false;}
    header->pFiles=sizeof(DROPFILES);header->fWide=TRUE;
    memcpy(header+1,all.c_str(),bytes);
    GlobalUnlock(data);
    HWND owner=CreateWindowExW(0,L"STATIC",L"Span",0,0,0,0,0,HWND_MESSAGE,nullptr,nullptr,nullptr);
    bool ok=false;
    if(owner&&OpenClipboard(owner)){
        if(!expected||expected==clipboardVersion())
            ok=EmptyClipboard()&&SetClipboardData(CF_HDROP,data);
        CloseClipboard();
    }
    if(owner)DestroyWindow(owner);
    if(!ok)GlobalFree(data);
    return ok;
}
