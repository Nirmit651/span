#import <AppKit/AppKit.h>
#ifndef SPAN_SERVICE_TEST
#include <node_api.h>
#endif

// Finder delivers a private service pasteboard on the AppKit thread. Read only
// selected file URLs. The main process still asks before offering anything.
@interface SpanService : NSObject
@property(copy) NSArray<NSString*> *pending;
@end
@implementation SpanService
- (void)sendWithSpan:(NSPasteboard*)board userData:(NSString*)data error:(NSString**)error {
    NSArray *urls=[board readObjectsForClasses:@[[NSURL class]]
        options:@{NSPasteboardURLReadingFileURLsOnlyKey:@YES}];
    if(self.pending || !urls.count || urls.count>256 || urls.count!=board.pasteboardItems.count){
        if(error)*error=@"Finish the previous request and select up to 256 local items.";
        return;
    }
    NSMutableArray *paths=[NSMutableArray array];
    for(NSURL *url in urls){
        if(!url.isFileURL || !url.path.isAbsolutePath || (url.host.length && ![url.host isEqual:@"localhost"])){
            if(error)*error=@"Choose local files or folders.";
            return;
        }
        [paths addObject:url.path];
    }
    self.pending=paths;
}
@end
#ifndef SPAN_SERVICE_TEST
static SpanService *provider;
static napi_value take(napi_env env,napi_callback_info info){
    NSArray *paths=provider.pending;
    provider.pending=nil;
    napi_value result;
    napi_create_array_with_length(env,paths.count,&result);
    uint32_t index=0;
    for(NSString *path in paths){
        napi_value value;
        napi_create_string_utf8(env,path.UTF8String,NAPI_AUTO_LENGTH,&value);
        napi_set_element(env,result,index++,value);
    }
    return result;
}
NAPI_MODULE_INIT(){
    provider=[SpanService new];
    NSApp.servicesProvider=provider;
    napi_value function;
    napi_create_function(env,"take",NAPI_AUTO_LENGTH,take,nullptr,&function);
    return function;
}
#endif
