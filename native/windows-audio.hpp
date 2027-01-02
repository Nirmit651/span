// Process loopback needs Windows build 20348 or newer. Never fall back to an endpoint.
#include <mmdeviceapi.h>
#include <audioclient.h>
#include <fcntl.h>
#include <io.h>
#include <thread>
#include <vector>
#include <cstdio>
#include <atomic>
#include "windows-route.hpp"
#if __has_include(<audioclientactivationparams.h>)
#include <audioclientactivationparams.h>
#endif
// Some MinGW SDKs lack the activation-parameters header. Keep the documented
// AUDIOCLIENT_ACTIVATION_PARAMS layout and resolve the entry point at runtime.
struct SpanLoopback { DWORD type=1; DWORD pid=0; DWORD includeTree=0; };
static_assert(sizeof(SpanLoopback)==12);
class Activation final : public IActivateAudioInterfaceCompletionHandler,public IAgileObject {
    std::atomic<ULONG> refs{1};
public:
    HANDLE ready=CreateEventW(nullptr,FALSE,FALSE,nullptr);
    IAudioClient* client=nullptr;
    ~Activation(){if(ready)CloseHandle(ready);if(client)client->Release();}
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID iid,void** out) override {
        if(!out)return E_POINTER;
        *out=nullptr;
        if(iid==IID_IUnknown||iid==__uuidof(IActivateAudioInterfaceCompletionHandler))
            *out=static_cast<IActivateAudioInterfaceCompletionHandler*>(this);
        else if(iid==__uuidof(IAgileObject))*out=static_cast<IAgileObject*>(this);
        else return E_NOINTERFACE;
        AddRef();return S_OK;
    }
    ULONG STDMETHODCALLTYPE AddRef() override {return ++refs;}
    ULONG STDMETHODCALLTYPE Release() override {ULONG n=--refs;if(!n)delete this;return n;}
    HRESULT STDMETHODCALLTYPE ActivateCompleted(IActivateAudioInterfaceAsyncOperation* op) override {
        HRESULT status=E_FAIL;
        IUnknown* object=nullptr;
        if(SUCCEEDED(op->GetActivateResult(&status,&object))&&SUCCEEDED(status)&&object)
            object->QueryInterface(__uuidof(IAudioClient),reinterpret_cast<void**>(&client));
        if(object)object->Release();
        SetEvent(ready);
        return S_OK;
    }
};
static int captureAppAudio(Id id,bool move){
    HWND w=reinterpret_cast<HWND>(static_cast<uintptr_t>(id));
    SpanLoopback params;
    if(!IsWindowVisible(w)||!GetWindowThreadProcessId(w,&params.pid)||!params.pid||
        params.pid==GetCurrentProcessId()||FAILED(CoInitializeEx(nullptr,COINIT_MULTITHREADED)))return 2;
    auto lib=LoadLibraryExW(L"Mmdevapi.dll",nullptr,LOAD_LIBRARY_SEARCH_SYSTEM32);
    if(!lib)return 2;
    using Start=HRESULT(WINAPI*)(LPCWSTR,REFIID,PROPVARIANT*,IActivateAudioInterfaceCompletionHandler*,IActivateAudioInterfaceAsyncOperation**);
    auto start=reinterpret_cast<Start>(GetProcAddress(lib,"ActivateAudioInterfaceAsync"));
    if(!start)return 2;
    IActivateAudioInterfaceAsyncOperation* op=nullptr;
    PROPVARIANT blob={};
    blob.vt=VT_BLOB;
    blob.blob.cbSize=sizeof(params);
    blob.blob.pBlobData=reinterpret_cast<BYTE*>(&params);
    auto activation=new Activation();
    if(!activation->ready||FAILED(start(L"VAD\\Process_Loopback",__uuidof(IAudioClient),&blob,activation,&op)))return 2;
    if(WaitForSingleObject(activation->ready,4000)!=WAIT_OBJECT_0||!activation->client)return 2;
    op->Release();
    auto client=activation->client;
    WAVEFORMATEX format={WAVE_FORMAT_PCM,2,48000,192000,4,16,0};
    DWORD flags=AUDCLNT_STREAMFLAGS_LOOPBACK|AUDCLNT_STREAMFLAGS_EVENTCALLBACK|
        AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM;
    HANDLE sample=CreateEventW(nullptr,FALSE,FALSE,nullptr);
    IAudioCaptureClient* reader=nullptr;
    if(!sample||FAILED(client->Initialize(AUDCLNT_SHAREMODE_SHARED,flags,200000,0,&format,nullptr))||
        FAILED(client->GetService(__uuidof(IAudioCaptureClient),reinterpret_cast<void**>(&reader)))||
        FAILED(client->SetEventHandle(sample)))return 2;
    _setmode(_fileno(stdout),_O_BINARY);
    static std::atomic<bool> done=false;
    std::thread([]{getchar();done=true;}).detach();
    AppRoute route;
    if(move&&(FAILED(RoInitialize(RO_INIT_MULTITHREADED))||!route.start(params.pid,done)))return 2;
    // Route switching can outlast the capture buffer. Start with fresh samples.
    if(done||FAILED(client->Start()))return 2;
    ULONGLONG checkRoute=GetTickCount64()+1000;
    fprintf(stderr,"ready\n");fflush(stderr);
    std::vector<BYTE> silence(8192*4);
    while(!done){
        DWORD pid=0;
        if(!GetWindowThreadProcessId(w,&pid)||pid!=params.pid)return 2;
        if(move&&GetTickCount64()>=checkRoute){
            if(!route.routed())return 2;
            checkRoute=GetTickCount64()+1000;
        }
        DWORD result=WaitForSingleObject(sample,500);
        if(result==WAIT_TIMEOUT)continue;
        if(result!=WAIT_OBJECT_0)return 2;
        while(!done){
            UINT32 count=0;
            if(FAILED(reader->GetNextPacketSize(&count)))return 2;
            if(!count)break;
            BYTE* data=nullptr;
            DWORD state=0;
            if(FAILED(reader->GetBuffer(&data,&count,&state,nullptr,nullptr))||count>8192)return 2;
            if(state&AUDCLNT_BUFFERFLAGS_SILENT)data=silence.data();
            if(!data||fwrite(data,4,count,stdout)!=count||fflush(stdout))return 2;
            if(FAILED(reader->ReleaseBuffer(count)))return 2;
        }
    }
    return 0;
}
