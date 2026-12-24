// Use only the helper protocol. No physical input, UI or permissions.
#include "../native/common.hpp"
#include <cassert>

int completed=0,cancelled=0;
bool focus=true;
bool bounds(Box& b){b={0,0,640,480};return true;}
bool allowed(Pixel,bool){return focus;}
bool prepareClick(Box,Pixel){return false;}
bool resizeWindow(Box,int,int){return false;}
bool restoreWindow(Box,int,int,int,int){return false;}
bool press(int,bool){return true;}
bool mouse(Pixel,std::string op,int,int){
    if(op=="up")completed++;
    if(op=="cancel")cancelled++;
    return true;
}
void probe(){}
void readFiles(){}
bool copyFiles(std::istringstream&){return false;}
void warp(Pixel){}

int main(){
    process("target 1 0 0 1440 900");
    process("down 0.5 0.5 0");
    process("up 0.5 0.5 0");
    assert(completed==1&&cancelled==0);
    for(auto end:{"reset","target 2 0 0 1440 900"}){
        process("down 0.5 0.5 0");
        process(end);
        process("up 0.5 0.5 0");
        assert(buttons.empty());
    }
    process("down 0.5 0.5 0");
    focus=false;
    process("up 0.5 0.5 0");
    assert(buttons.empty()&&completed==1&&cancelled==3);
}
