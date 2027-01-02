#pragma once
#include <audiopolicy.h>
#include <roapi.h>
#include <winstring.h>

// Windows 11's per-app mixer uses this versioned, undocumented WinRT
// interface. Require this exact IID. Never change the system default or mute.
struct AppPolicy : IInspectable {
    virtual void reserved00()=0;
    virtual void reserved01()=0;
    virtual void reserved02()=0;
    virtual void reserved03()=0;
    virtual void reserved04()=0;
    virtual void reserved05()=0;
    virtual void reserved06()=0;
    virtual void reserved07()=0;
    virtual void reserved08()=0;
    virtual void reserved09()=0;
    virtual void reserved10()=0;
    virtual void reserved11()=0;
    virtual void reserved12()=0;
    virtual void reserved13()=0;
    virtual void reserved14()=0;
    virtual void reserved15()=0;
    virtual void reserved16()=0;
    virtual void reserved17()=0;
    virtual void reserved18()=0;
    virtual HRESULT STDMETHODCALLTYPE set(DWORD,EDataFlow,ERole,HSTRING)=0;
    virtual HRESULT STDMETHODCALLTYPE get(DWORD,EDataFlow,ERole,HSTRING*)=0;
};

template<class T> struct LocalCom {
    T* p=nullptr;
    T* operator->()const{return p;}
    ~LocalCom(){if(p)p->Release();}
};

// Look only at active render sessions. Do not open the cable's recording end.
static bool ownsStream(IMMDevice* device,DWORD pid,bool& active){
    LocalCom<IAudioSessionManager2> manager;
    LocalCom<IAudioSessionEnumerator> sessions;
    int count=0;
    if(FAILED(device->Activate(__uuidof(IAudioSessionManager2),CLSCTX_ALL,nullptr,
            reinterpret_cast<void**>(&manager.p)))||
       FAILED(manager->GetSessionEnumerator(&sessions.p))||FAILED(sessions->GetCount(&count)))return false;
    active=false;
    for(int i=0;i<count;i++){
        LocalCom<IAudioSessionControl> session;
        LocalCom<IAudioSessionControl2> detail;
        AudioSessionState state;
        DWORD owner=0;
        if(SUCCEEDED(sessions->GetSession(i,&session.p))&&SUCCEEDED(session->GetState(&state))&&
           state==AudioSessionStateActive&&SUCCEEDED(session->QueryInterface(
               __uuidof(IAudioSessionControl2),reinterpret_cast<void**>(&detail.p)))&&
           detail->GetProcessId(&owner)==S_OK&&owner==pid)active=true;
    }
    return true;
}

struct AppRoute {
    DWORD pid=0;
    HANDLE process=nullptr,lock=nullptr;
    LocalCom<AppPolicy> policy;
    LocalCom<IMMDeviceEnumerator> devices;
    LocalCom<IMMDevice> cable,original;
    HSTRING destination=nullptr,previous[2]={};
    bool changed[2]={};
    static constexpr ERole roles[]={eConsole,eMultimedia};
    bool alive()const{return process&&WaitForSingleObject(process,0)==WAIT_TIMEOUT;}
    bool matches(HSTRING id)const{
        return id&&destination&&!_wcsicmp(WindowsGetStringRawBuffer(id,nullptr),
                                         WindowsGetStringRawBuffer(destination,nullptr));
    }
    bool read(int i,HSTRING* value)const{
        HRESULT result=policy->get(pid,eRender,roles[i],value);
        return SUCCEEDED(result)||result==HRESULT_FROM_WIN32(ERROR_NOT_FOUND);
    }
    ~AppRoute(){
        for(int i=1;i>=0;i--){
            HSTRING current=nullptr;
            if(changed[i]&&alive()&&read(i,&current)&&matches(current))
                policy->set(pid,eRender,roles[i],previous[i]);
            WindowsDeleteString(current);
            WindowsDeleteString(previous[i]);
        }
        WindowsDeleteString(destination);
        if(lock)CloseHandle(lock);
        if(process)CloseHandle(process);
    }
    bool locate(){
        LocalCom<IMMDeviceCollection> outputs;
        UINT count=0;
        if(FAILED(CoCreateInstance(__uuidof(MMDeviceEnumerator),nullptr,CLSCTX_ALL,
                __uuidof(IMMDeviceEnumerator),reinterpret_cast<void**>(&devices.p)))||
           FAILED(devices->EnumAudioEndpoints(eRender,DEVICE_STATE_ACTIVE,&outputs.p))||
           FAILED(outputs->GetCount(&count)))return false;
        const PROPERTYKEY friendly={{0xa45c254e,0xdf1c,0x4efd,{0x80,0x20,0x67,0xd1,0x46,0xa8,0x50,0xe0}},14};
        std::wstring id;
        for(UINT i=0;i<count;i++){
            LocalCom<IMMDevice> out;
            LocalCom<IPropertyStore> properties;
            PROPVARIANT name={};
            bool active=false;
            if(FAILED(outputs->Item(i,&out.p))||!ownsStream(out.p,pid,active)||
               FAILED(out->OpenPropertyStore(STGM_READ,&properties.p))||
               FAILED(properties->GetValue(friendly,&name)))return false;
            bool target=name.vt==VT_LPWSTR&&name.pwszVal&&
                !_wcsicmp(name.pwszVal,L"CABLE Input (VB-Audio Virtual Cable)");
            PropVariantClear(&name);
            // Reject ambiguous players and verify that the old endpoint goes quiet.
            if(active){
                if(target||original.p)return false;
                original.p=out.p;out.p=nullptr;
            }
            if(!target)continue;
            LPWSTR value=nullptr;
            if(cable.p||FAILED(out->GetId(&value)))return false;
            id=value;CoTaskMemFree(value);
            cable.p=out.p;out.p=nullptr;
        }
        if(!original.p||id.empty())return false;
        for(auto role:{eConsole,eMultimedia,eCommunications}){
            LocalCom<IMMDevice> out;
            LPWSTR value=nullptr;
            if(FAILED(devices->GetDefaultAudioEndpoint(eRender,role,&out.p))||
               FAILED(out->GetId(&value)))return false;
            bool same=id==value;CoTaskMemFree(value);
            if(same)return false;
        }
        const auto route=L"\\\\?\\SWD#MMDEVAPI#"+id+L"#{e6327cad-dcec-4949-ae8a-991e976a79d2}";
        return SUCCEEDED(WindowsCreateString(route.c_str(),UINT32(route.size()),&destination));
    }
    bool routed()const{
        DWORD state=0;
        if(!alive()||FAILED(cable->GetState(&state))||state!=DEVICE_STATE_ACTIVE)return false;
        for(int i=0;i<2;i++){
            HSTRING current=nullptr;
            bool ok=read(i,&current)&&matches(current);
            WindowsDeleteString(current);
            if(!ok)return false;
        }
        return true;
    }
    bool start(DWORD owner,const std::atomic<bool>& done){
        pid=owner;
        process=OpenProcess(SYNCHRONIZE,FALSE,pid);
        lock=CreateMutexW(nullptr,FALSE,(L"Local\\Span.Audio."+std::to_wstring(pid)).c_str());
        if(!lock||GetLastError()==ERROR_ALREADY_EXISTS||!alive()||!locate())return false;
        constexpr GUID iid={0xab3d4648,0xe242,0x459f,{0xb0,0x2f,0x54,0x1c,0x70,0x30,0x63,0x24}};
        constexpr wchar_t cls[]=L"Windows.Media.Internal.AudioPolicyConfig";
        HSTRING name=nullptr;
        if(FAILED(WindowsCreateString(cls,ARRAYSIZE(cls)-1,&name)))return false;
        HRESULT result=RoGetActivationFactory(name,iid,reinterpret_cast<void**>(&policy.p));
        WindowsDeleteString(name);
        if(FAILED(result))return false;
        for(int i=0;i<2;i++)if(!read(i,&previous[i])||matches(previous[i]))return false;
        for(int i=0;i<2;i++){
            if(done||!alive()||FAILED(policy->set(pid,eRender,roles[i],destination)))return false;
            changed[i]=true;
        }
        for(int i=0;i<40&&!done&&alive();i++){
            bool active=false,local=false;
            if(ownsStream(cable.p,pid,active)&&active&&ownsStream(original.p,pid,local)&&!local)
                return routed();
            Sleep(50);
        }
        return false;
    }
};
