#pragma once
#include <cwchar>
#include <vector>
// Manage one disconnected MikeTheTech output. Do not activate devices, change
// driver configuration, switch the primary, or save a new Windows topology.
namespace playbackDisplay {
struct Output {
    std::wstring name,monitor;
    bool attached=false;
    POINT position={};
};
bool identify(Output& result){
    bool found=false;
    for(DWORD i=0;;i++){
        DISPLAY_DEVICEW adapter={sizeof(DISPLAY_DEVICEW)};
        if(!EnumDisplayDevicesW(nullptr,i,&adapter,0))break;
        if(adapter.StateFlags&DISPLAY_DEVICE_MIRRORING_DRIVER)continue;
        DISPLAY_DEVICEW child={sizeof(DISPLAY_DEVICEW)};
        for(DWORD j=0;EnumDisplayDevicesW(adapter.DeviceName,j,&child,0);j++){
            constexpr wchar_t prefix[]=L"MONITOR\\MTT1337\\";
            if(_wcsnicmp(child.DeviceID,prefix,ARRAYSIZE(prefix)-1))continue;
            // Refuse ambiguous, cloned or primary targets.
            DISPLAY_DEVICEW other={sizeof(DISPLAY_DEVICEW)};
            if(found||j||EnumDisplayDevicesW(adapter.DeviceName,1,&other,0)||
               (adapter.StateFlags&DISPLAY_DEVICE_PRIMARY_DEVICE))return false;
            result={adapter.DeviceName,child.DeviceID,
                bool(adapter.StateFlags&DISPLAY_DEVICE_ATTACHED_TO_DESKTOP)};
            if(result.attached){
                DEVMODEW mode={};
                mode.dmSize=sizeof mode;
                if(!EnumDisplaySettingsW(adapter.DeviceName,ENUM_CURRENT_SETTINGS,&mode))return false;
                result.position={mode.dmPosition.x,mode.dmPosition.y};
            }
            found=true;
        }
    }
    return found;
}
bool center(const Output& d,POINT& point){
    if(!d.attached)return false;
    auto monitor=MonitorFromPoint(d.position,MONITOR_DEFAULTTONULL);
    MONITORINFOEXW m={};
    m.cbSize=sizeof m;
    if(!monitor||!GetMonitorInfoW(monitor,&m)||(m.dwFlags&MONITORINFOF_PRIMARY)||
       d.name!=m.szDevice||m.rcMonitor.left!=d.position.x||m.rcMonitor.top!=d.position.y)return false;
    const auto& r=m.rcMonitor;
    point={(r.left+r.right)/2,(r.top+r.bottom)/2};
    return true;
}
BOOL CALLBACK rightEdge(HMONITOR,HDC,LPRECT r,LPARAM data){
    auto& edge=*reinterpret_cast<POINT*>(data);
    if(r->right>edge.x||(r->right==edge.x&&r->bottom-1>edge.y))edge={r->right,r->bottom-1};
    return TRUE;
}
bool change(const Output& d,bool attach){
    // Indirect display drivers can reject ChangeDisplaySettingsEx even for
    // their own advertised mode. Keep every active physical path verbatim.
    UINT32 n=0,m=0;
    std::vector<DISPLAYCONFIG_PATH_INFO> paths,active;
    std::vector<DISPLAYCONFIG_MODE_INFO> modes;
    // A hotplug can change the path count after the size query.
    for(int attempt=0;;attempt++){
        if(GetDisplayConfigBufferSizes(QDC_ALL_PATHS,&n,&m)!=ERROR_SUCCESS)return false;
        paths.resize(n);
        modes.resize(m);
        LONG result=QueryDisplayConfig(QDC_ALL_PATHS,&n,paths.data(),&m,modes.data(),nullptr);
        if(result==ERROR_SUCCESS)break;
        if(result!=ERROR_INSUFFICIENT_BUFFER||attempt>=2)return false;
    }
    modes.resize(m);
    DISPLAYCONFIG_PATH_INFO* selected=nullptr;
    for(UINT32 i=0;i<n;++i){
        auto& p=paths[i];
        bool enabled=(p.flags&DISPLAYCONFIG_PATH_ACTIVE)!=0;
        if(!enabled&&(!attach||!p.targetInfo.targetAvailable))continue;
        DISPLAYCONFIG_SOURCE_DEVICE_NAME source={};
        source.header={DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME,sizeof source,p.sourceInfo.adapterId,p.sourceInfo.id};
        if(DisplayConfigGetDeviceInfo(&source.header)||d.name!=source.viewGdiDeviceName){
            if(enabled)active.push_back(p);
            continue;
        }
        if(enabled==attach)return false;
        DISPLAYCONFIG_TARGET_DEVICE_NAME target={};
        target.header={DISPLAYCONFIG_DEVICE_INFO_GET_TARGET_NAME,sizeof target,p.targetInfo.adapterId,p.targetInfo.id};
        if(DisplayConfigGetDeviceInfo(&target.header)||
           !std::wcsstr(target.monitorDevicePath,L"#MTT1337#")){
            if(enabled)return false;
            continue;
        }
        if(selected)return false;
        selected=&p;
    }
    if(!selected||active.empty())return false;
    DEVMODEW mode={};
    mode.dmSize=sizeof mode;
    if(attach){
        if(!EnumDisplaySettingsW(d.name.c_str(),ENUM_REGISTRY_SETTINGS,&mode)||
           !mode.dmPelsWidth||!mode.dmPelsHeight){
            // Mode zero is often the lowest resolution. Prefer a standard
            // desktop mode when Windows has no saved size for this output.
            bool found=false;
            for(DWORD i=0;EnumDisplaySettingsW(d.name.c_str(),i,&mode);i++){
                if(mode.dmPelsWidth==1920&&mode.dmPelsHeight==1080&&mode.dmDisplayFrequency==60){
                    found=true;
                    break;
                }
            }
            if(!found)return false;
        }
        // Leave a one-pixel seam so the pointer stays on the real desktop.
        auto& path=*selected;
        path.flags=DISPLAYCONFIG_PATH_ACTIVE;
        path.sourceInfo.modeInfoIdx=m;
        path.targetInfo.modeInfoIdx=DISPLAYCONFIG_PATH_MODE_IDX_INVALID;
        path.targetInfo.refreshRate={0,0};
        path.targetInfo.scanLineOrdering=DISPLAYCONFIG_SCANLINE_ORDERING_UNSPECIFIED;
        path.targetInfo.rotation=DISPLAYCONFIG_ROTATION_IDENTITY;
        path.targetInfo.scaling=DISPLAYCONFIG_SCALING_PREFERRED;
        DISPLAYCONFIG_MODE_INFO added={};
        added.infoType=DISPLAYCONFIG_MODE_INFO_TYPE_SOURCE;
        added.id=path.sourceInfo.id;
        added.adapterId=path.sourceInfo.adapterId;
        added.sourceMode={mode.dmPelsWidth,mode.dmPelsHeight,DISPLAYCONFIG_PIXELFORMAT_32BPP,
                          {d.position.x,d.position.y}};
        modes.push_back(added);
        active.push_back(path);
    }
    // No SDC_ALLOW_CHANGES or SDC_SAVE_TO_DATABASE. Reject an exact layout
    // that Windows cannot apply without changing other displays.
    auto configure=[&](UINT32 flag){
        return SetDisplayConfig(UINT32(active.size()),active.data(),UINT32(modes.size()),modes.data(),
                                SDC_USE_SUPPLIED_DISPLAY_CONFIG|flag)==ERROR_SUCCESS;
    };
    return configure(SDC_VALIDATE)&&configure(SDC_APPLY);
}
bool matches(const Output& d,Output& current){
    return identify(current)&&d.name==current.name&&d.monitor==current.monitor&&current.attached&&
        d.position.x==current.position.x&&d.position.y==current.position.y;
}
const char* status(){
    Output d;
    return !identify(d)?"unavailable":d.attached?"in-use":"disconnected";
}
int run(bool probe){
    Output d;
    if(probe){
        std::cout<<status()<<std::endl;
        return 0;
    }
    HANDLE lock=CreateMutexW(nullptr,FALSE,L"Local\\Span.Playback.MTT1337");
    if(!lock||GetLastError()==ERROR_ALREADY_EXISTS||!identify(d)||d.attached||
       !EnumDisplayMonitors(nullptr,nullptr,rightEdge,reinterpret_cast<LPARAM>(&d.position))||
       d.position.x<=0||!change(d,true))return 1;
    Output current;
    POINT point;
    bool ready=false;
    for(int i=0;i<60;i++){
        if(matches(d,current)&&center(current,point)){ready=true;break;}
        Sleep(50);
    }
    if(ready){
        std::cout<<"ready virtual"<<std::endl;
        // On parent failure the window helpers also received EOF. Allow
        // time for them to finish restoring before detaching the output.
        std::string line;
        if(!std::getline(std::cin,line))Sleep(1000);
    }
    // Do not disconnect a screen the user moved or made primary during a share.
    if(!matches(d,current)||!center(current,point)||!change(current,false))return 2;
    for(int i=0;i<40;i++){
        if(identify(current)&&current.name==d.name&&current.monitor==d.monitor&&!current.attached)
            return ready?0:1;
        Sleep(50);
    }
    return 2;
}
}
