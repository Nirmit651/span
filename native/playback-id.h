#pragma once
#include <CoreGraphics/CoreGraphics.h>
constexpr unsigned spanVendor=0x4e0e,spanProduct=0x5350,spanSerial=0x53504e01;
static bool spanPlaybackScreen(CGDirectDisplayID display){
    return CGDisplayVendorNumber(display)==spanVendor&&CGDisplayModelNumber(display)==spanProduct&&
           CGDisplaySerialNumber(display)==spanSerial;
}
