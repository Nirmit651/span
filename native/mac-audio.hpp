// The stream has an application allow-list and only an audio output. PCM never goes to disk.
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#import <CoreMedia/CoreMedia.h>
#import <CoreAudio/CoreAudio.h>
#import <CoreAudio/AudioHardwareTapping.h>
#import <CoreAudio/CATapDescription.h>
#include <atomic>
#include <vector>
#include <unistd.h>
API_AVAILABLE(macos(13.0))
@interface SpanAudio : NSObject<SCStreamOutput,SCStreamDelegate>
@property(strong) SCStream* stream;
@property(assign) CGWindowID window;
@property(assign) pid_t owner;
@end
@implementation SpanAudio
-(void)stream:(SCStream*)stream didStopWithError:(NSError*)error { _exit(2); }
-(void)stream:(SCStream*)stream didOutputSampleBuffer:(CMSampleBufferRef)sample ofType:(SCStreamOutputType)type {
    if(type!=SCStreamOutputTypeAudio||!CMSampleBufferDataIsReady(sample))return;
    auto fmt=CMAudioFormatDescriptionGetStreamBasicDescription(CMSampleBufferGetFormatDescription(sample));
    auto frames=CMSampleBufferGetNumSamples(sample);
    if(!fmt||fmt->mFormatID!=kAudioFormatLinearPCM||!(fmt->mFormatFlags&kAudioFormatFlagIsFloat)||
       fmt->mBitsPerChannel!=32||fmt->mChannelsPerFrame!=2||fmt->mSampleRate!=48000||frames<1||frames>8192)_exit(2);
    struct {AudioBufferList list;AudioBuffer second;} storage={};
    CMBlockBufferRef block=nullptr;
    if(CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(sample,nullptr,&storage.list,sizeof(storage),
        nullptr,nullptr,0,&block)!=noErr)_exit(2);
    auto buffers=storage.list.mBuffers;
    bool planar=fmt->mFormatFlags&kAudioFormatFlagIsNonInterleaved;
    if(storage.list.mNumberBuffers!=(planar?2:1))_exit(2);
    for(unsigned i=0;i<storage.list.mNumberBuffers;i++)
        if(!buffers[i].mData||buffers[i].mDataByteSize<frames*sizeof(float)*(planar?1:2))_exit(2);
    std::vector<int16_t> out(frames*2);
    for(int i=0;i<frames*2;i++){
        float value=((float*)buffers[planar?i%2:0].mData)[planar?i/2:i];
        out[i]=std::isfinite(value)?int16_t(std::clamp(value,-1.f,1.f)*32767):0;
    }
    CFRelease(block);
    if(fwrite(out.data(),4,frames,stdout)!=frames||fflush(stdout))_exit(2);
}
-(void)start {
    [SCShareableContent getShareableContentExcludingDesktopWindows:YES onScreenWindowsOnly:NO
        completionHandler:^(SCShareableContent* content,NSError* error){
        if(error||!content.displays.count)_exit(2);
        SCRunningApplication* app=nil;
        for(SCWindow* w in content.windows)if(w.windowID==self.window)app=w.owningApplication;
        if(!app||app.processID!=self.owner)_exit(2);
        auto filter=[[SCContentFilter alloc] initWithDisplay:content.displays.firstObject
            includingApplications:@[app] exceptingWindows:@[]];
        auto config=[SCStreamConfiguration new];
        config.width=64;config.height=64;
        config.minimumFrameInterval=CMTimeMake(1,1);
        config.capturesAudio=YES;config.sampleRate=48000;config.channelCount=2;
        self.stream=[[SCStream alloc] initWithFilter:filter configuration:config delegate:self];
        NSError* failure=nil;
        if(![self.stream addStreamOutput:self type:SCStreamOutputTypeAudio
            sampleHandlerQueue:dispatch_queue_create("dev.span.audio",DISPATCH_QUEUE_SERIAL) error:&failure])_exit(2);
        [self.stream startCaptureWithCompletionHandler:^(NSError* err){
            if(err)_exit(2);
            fprintf(stderr,"ready\n");
        }];
    }];
}
@end
// Core Audio mutes only the tapped process while this private stream runs.
// Keep writes off the audio callback and bound the backlog to six 20 ms packets.
struct TapOutput {
    int16_t samples[6][1920]={};
    std::atomic<unsigned> sent=0,ready=0;
    dispatch_semaphore_t pending=dispatch_semaphore_create(0);
    unsigned offset=0;
    double rate=0,phase=0;
    float last[2]={};
    void push(const AudioBufferList* input){
        if(!input||!input->mNumberBuffers)return;
        const auto& left=input->mBuffers[0];
        bool planar=input->mNumberBuffers==2;
        const auto& right=input->mBuffers[planar?1:0];
        if(!left.mData||!right.mData||input->mNumberBuffers>2||
           left.mNumberChannels!=(planar?1:2)||left.mNumberChannels!=right.mNumberChannels||
           right.mDataByteSize!=left.mDataByteSize||left.mDataByteSize%(sizeof(float)*left.mNumberChannels))return;
        auto l=static_cast<const float*>(left.mData),r=static_cast<const float*>(right.mData);
        for(unsigned i=0;i<left.mDataByteSize/sizeof(float);i+=left.mNumberChannels){
            float now[]={l[i],r[i+(planar?0:1)]};
            for(phase+=48000;phase>=rate;){
                phase-=rate;
                const unsigned packet=ready.load(std::memory_order_relaxed);
                if(packet-sent.load(std::memory_order_acquire)>=6)continue;
                for(int c=0;c<2;c++){
                    float value=now[c]+(last[c]-now[c])*float(phase/48000.);
                    samples[packet%6][offset++]=std::isfinite(value)?int16_t(std::clamp(value,-1.f,1.f)*32767):0;
                }
                if(offset==1920){
                    offset=0;
                    ready.store(packet+1,std::memory_order_release);
                    dispatch_semaphore_signal(pending);
                }
            }
            last[0]=now[0];last[1]=now[1];
        }
    }
};

API_AVAILABLE(macos(14.2))
static int moveAppAudio(Id window,pid_t pid){
    AudioObjectID process=0,tap=0,device=0;
    UInt32 size=sizeof(process);
    AudioObjectPropertyAddress address={kAudioHardwarePropertyTranslatePIDToProcessObject,
        kAudioObjectPropertyScopeGlobal,kAudioObjectPropertyElementMain};
    if(AudioObjectGetPropertyData(kAudioObjectSystemObject,&address,sizeof(pid),&pid,&size,&process)||!process)return 2;
    CATapDescription* desc=[[CATapDescription alloc] initStereoMixdownOfProcesses:@[@(process)]];
    desc.name=@"Span app sound";
    desc.privateTap=YES;
    desc.muteBehavior=CATapMutedWhenTapped;
    if(AudioHardwareCreateProcessTap(desc,&tap))return 2;
    NSDictionary* config=@{
        @kAudioAggregateDeviceNameKey:@"Span app sound",
        @kAudioAggregateDeviceUIDKey:[NSUUID UUID].UUIDString,
        @kAudioAggregateDeviceIsPrivateKey:@YES,
        @kAudioAggregateDeviceTapAutoStartKey:@YES,
        @kAudioAggregateDeviceTapListKey:@[@{@kAudioSubTapUIDKey:desc.UUID.UUIDString}]
    };
    AudioDeviceIOProcID io=nullptr;
    TapOutput output;
    auto start=[&](){
        AudioStreamBasicDescription format={};
        address.mSelector=kAudioTapPropertyFormat;
        size=sizeof(format);
        if(AudioObjectGetPropertyData(tap,&address,0,nullptr,&size,&format)||
           format.mFormatID!=kAudioFormatLinearPCM||!(format.mFormatFlags&kAudioFormatFlagIsFloat)||
           format.mBitsPerChannel!=32||format.mChannelsPerFrame!=2||
           !(format.mSampleRate>=8000&&format.mSampleRate<=192000))return false;
        output.rate=format.mSampleRate;
        Box b;pid_t owner=0;
        if(AudioHardwareCreateAggregateDevice((__bridge CFDictionaryRef)config,&device)||
           !windowBox(window,b,&owner)||owner!=pid)return false;
        auto callback=[](AudioObjectID,const AudioTimeStamp*,const AudioBufferList* buffers,
                         const AudioTimeStamp*,AudioBufferList*,const AudioTimeStamp*,void* context)->OSStatus{
            static_cast<TapOutput*>(context)->push(buffers);
            return noErr;
        };
        return !AudioDeviceCreateIOProcID(device,callback,&output,&io)&&!AudioDeviceStart(device,io);
    };
    static std::atomic<bool> stopped=false;
    if(start()){
        fprintf(stderr,"ready\n");fflush(stderr);
        auto pending=output.pending;
        dispatch_async(dispatch_get_global_queue(QOS_CLASS_DEFAULT,0),^{
            getchar();
            stopped=true;
            dispatch_semaphore_signal(pending);
        });
        while(!dispatch_semaphore_wait(output.pending,dispatch_time(DISPATCH_TIME_NOW,3*NSEC_PER_SEC))){
            if(stopped)break;
            auto n=output.sent.load();
            if(n==output.ready.load(std::memory_order_acquire)||
               fwrite(output.samples[n%6],4,960,stdout)!=960||fflush(stdout))break;
            output.sent.store(n+1,std::memory_order_release);
        }
    }
    if(io){AudioDeviceStop(device,io);AudioDeviceDestroyIOProcID(device,io);}
    if(device)AudioHardwareDestroyAggregateDevice(device);
    AudioHardwareDestroyProcessTap(tap);
    return stopped?0:2;
}

static int captureAppAudio(Id id,bool move){
    if(@available(macOS 13.0,*)){
        auto audio=[SpanAudio new];
        Box b;
        pid_t pid=0;
        if(!windowBox(id,b,&pid)||pid<=0||pid==getpid())return 2;
        if(move){
            if(@available(macOS 14.2,*))return moveAppAudio(id,pid);
            return 2;
        }
        audio.window=(CGWindowID)id;
        audio.owner=pid;
        dispatch_async(dispatch_get_global_queue(QOS_CLASS_DEFAULT,0),^{getchar();_exit(0);});
        [audio start];
        dispatch_main();
    }
    return 2;
}
