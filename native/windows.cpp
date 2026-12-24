#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <shellapi.h>
#include <dwmapi.h>
#include "common.hpp"

HWND handle(){return reinterpret_cast<HWND>(static_cast<uintptr_t>(target));}
bool bounds(Box& box){
    RECT r;
    if(!IsWindowVisible(handle())||IsIconic(handle()))return false;
    if(FAILED(DwmGetWindowAttribute(handle(),DWMWA_EXTENDED_FRAME_BOUNDS,&r,sizeof r))&&!GetWindowRect(handle(),&r))return false;
    box={double(r.left),double(r.top),double(r.right-r.left),double(r.bottom-r.top)};return true;
}
bool allowed(Pixel p,bool key){
    if(!target)return true;
    return (key?GetForegroundWindow():GetAncestor(WindowFromPoint({p.x,p.y}),GA_ROOT))==handle();
}
bool prepareClick(Box,Pixel p){
    // Expose the approved window without taking focus. Let Windows activate it on the click.
    if(allowed(p,false))return true;
    if(!SetWindowPos(handle(),HWND_TOP,0,0,0,0,SWP_ASYNCWINDOWPOS|SWP_NOACTIVATE|
        SWP_NOMOVE|SWP_NOSIZE|SWP_NOOWNERZORDER))return false;
    for(int i=0;i<25;i++){
        if(allowed(p,false))return true;
        Sleep(5);
    }
    return false;
}
bool restoreWindow(Box,int x,int y,int width,int height){
    HWND w=handle();
    return !IsZoomed(w)&&SetWindowPos(w,nullptr,x,y,width,height,
        SWP_ASYNCWINDOWPOS|(width?0:SWP_NOSIZE)|SWP_NOACTIVATE|SWP_NOZORDER|SWP_NOOWNERZORDER);
}
bool resizeWindow(Box box,int width,int height){
    HWND w=handle();
    if(IsZoomed(w)||!(GetWindowLongPtrW(w,GWL_STYLE)&WS_THICKFRAME))return false;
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
void warp(Pixel p){SetCursorPos(p.x,p.y);}
bool mouse(Pixel p,std::string op,int a,int b){
    if(!SetCursorPos(p.x,p.y))return false;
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
    POINT p={};GetCursorPos(&p);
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
    // Keep the original title bar through the release sample, even under Snap overlays.
    if(held||down){
        GUITHREADINFO gui={sizeof(GUITHREADINFO)};
        DWORD pid=0;
        if(!owner||!GetWindowThreadProcessId(moving,&pid)||owner!=pid||
           (GetGUIThreadInfo(0,&gui)&&gui.hwndMoveSize&&
            GetAncestor(gui.hwndMoveSize,GA_ROOT)!=moving))moving=nullptr;
        w=moving;
    }
    held=down;
    RECT r={};
    if(!GetWindowRect(w,&r))w=nullptr;
    std::cout<<"probe "<<p.x<<" "<<p.y<<" "<<down
        <<" "<<reinterpret_cast<uintptr_t>(w)<<" "<<r.left<<" "<<r.top
        <<" "<<r.right-r.left<<" "<<r.bottom-r.top<<std::endl;
}
int main(){
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    std::cout<<"available"<<std::endl;
    std::string line;
    while(std::getline(std::cin,line))process(line);
    releaseAll();
}

#include <shlobj.h>
#include <vector>
void readFiles(){
    std::string line="files";
    if(OpenClipboard(nullptr)){
        HDROP drop=static_cast<HDROP>(GetClipboardData(CF_HDROP));
        const UINT count=drop?DragQueryFileW(drop,0xffffffff,nullptr,0):0;
        for(UINT n=0;n<count&&line.size()<65536;n++){
            UINT size=DragQueryFileW(drop,n,nullptr,0);
            if(!size||size>=32768)break;
            std::vector<wchar_t> wide(size+1);
            if(!DragQueryFileW(drop,n,wide.data(),size+1))break;
            std::string path(size*4,'\0');
            int len=WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,wide.data(),size,path.data(),int(path.size()),nullptr,nullptr);
            if(!len)break;
            line+=" "+encodePath(path.substr(0,len));
        }
        CloseClipboard();
    }
    std::cout<<line<<std::endl;
}
bool copyFiles(std::istringstream& line){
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
        ok=EmptyClipboard()&&SetClipboardData(CF_HDROP,data);
        CloseClipboard();
    }
    if(owner)DestroyWindow(owner);
    if(!ok)GlobalFree(data);
    return ok;
}
