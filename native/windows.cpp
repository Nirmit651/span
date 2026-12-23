#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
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
        i.mi.dwFlags=op=="down"?down[a]:up[a];
    }
    return SendInput(1,&i,sizeof i)==1;
}
void probe(){
    POINT p={};GetCursorPos(&p);
    HWND w=GetAncestor(WindowFromPoint(p),GA_ROOT);
    RECT r={};GetWindowRect(w,&r);
    std::cout<<"probe "<<p.x<<" "<<p.y<<" "<<bool(GetAsyncKeyState(VK_LBUTTON)&0x8000)
        <<" "<<reinterpret_cast<uintptr_t>(w)<<" "<<r.left<<" "<<r.top<<std::endl;
}
int main(){
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    std::cout<<"available"<<std::endl;
    std::string line;
    while(std::getline(std::cin,line))process(line);
    releaseAll();
}
