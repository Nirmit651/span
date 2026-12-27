#define SPAN_SERVICE_TEST
#include "../native/service.mm"
#include <cassert>
int main() { @autoreleasepool {
    NSPasteboard *board=[NSPasteboard pasteboardWithUniqueName];
    NSArray *paths=@[@"/tmp/Span one.txt",@"/tmp/猫.png"];
    NSArray *urls=@[[NSURL fileURLWithPath:paths[0]], [NSURL fileURLWithPath:paths[1]]];
    assert([board writeObjects:urls]);
    SpanService *provider=[SpanService new];
    NSString *error=nil;
    [provider sendWithSpan:board userData:nil error:&error];
    assert(!error && [provider.pending isEqual:paths]);
    [provider sendWithSpan:board userData:nil error:&error];
    assert(error && [provider.pending isEqual:paths]);
    provider.pending=nil;
    error=nil;
    [board clearContents];
    [board setString:@"not a file" forType:NSPasteboardTypeString];
    [provider sendWithSpan:board userData:nil error:&error];
    assert(error && !provider.pending);
    [board releaseGlobally];
    puts("Verified private Finder pasteboard selection, busy state and non-file rejection");
}}
