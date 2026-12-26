// The stream has an application allow-list and only an audio output. PCM never goes to disk.
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#import <CoreMedia/CoreMedia.h>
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
static int captureAppAudio(Id id){
    if(@available(macOS 13.0,*)){
        auto audio=[SpanAudio new];
        Box b;
        pid_t pid=0;
        if(!windowBox(id,b,&pid)||pid<=0||pid==getpid())return 2;
        audio.window=(CGWindowID)id;
        audio.owner=pid;
        dispatch_async(dispatch_get_global_queue(QOS_CLASS_DEFAULT,0),^{getchar();_exit(0);});
        [audio start];
        dispatch_main();
    }
    return 2;
}
