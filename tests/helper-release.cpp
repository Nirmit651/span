// Use only the helper protocol. No physical input, UI or permissions.
#include "../native/common.hpp"
#include <cassert>

int completed=0,cancelled=0;
bool focus=true;
Box frame={0,0,640,480};
bool bounds(Box& b){b=frame;return true;}
bool allowed(Pixel,bool){return focus;}
bool prepareClick(Box,Pixel){frame.x=32;return focus;}
bool resizeWindow(Box,int,int){return false;}
bool restoreWindow(Box,int,int,int,int){return false;}
int failures=0,released=0;
bool press(int key,bool down){
    if(down)return true;
    if(key==42&&failures){failures--;return false;}
    released++;
    return true;
}
bool mouse(Position,std::string op,int,int){
    if(op=="up")completed++;
    if(op=="cancel")cancelled++;
    return true;
}
void probe(){}
void readFiles(){}
Id revision=3;
int copies=0;
Id clipboardVersion(){return revision;}
bool copyFiles(std::istringstream&,Id expected){
    if(expected&&expected!=revision)return false;
    copies++;
    return true;
}
Position physical;
int warps=0;
bool delayed=false;
bool warp(Pixel p,bool recenter){
    assert(recenter==bool(motion.id));
    if(!delayed)physical={double(p.x),double(p.y)};
    warps++;
    return true;
}
bool cursor(Position& p){p=physical;return true;}

int main(){
    process("markfiles 1");
    revision++;
    process("copyif 1");
    process("markfiles 2");
    process("copyif 1");
    assert(!copies);
    process("markfiles 3");
    process("copyif 3");
    process("copyif 3");
    assert(copies==1);
    process("target 0 -1600 0 1600 1016");
    process("move 0.5 0.25 0");
    assert(last.x==-800.5&&last.y==253.75);
    assert(last.rounded().x==-801&&last.rounded().y==254);
    process("reset");
    Position delta;
    assert(motion.begin(1,{500,300},{160,110}));
    for(int i=1;i<=400;i++){
        physical.x+=2;
        assert(motion.sample(1,delta)&&delta.x==2&&delta.y==0);
        assert(motion.recentered==(i%80==0));
    }
    assert(warps==6);
    delayed=true;
    physical={660,300};
    assert(motion.sample(1,delta)&&delta.x==160);
    assert(motion.recentered);
    assert(motion.sample(1,delta)&&!delta.x&&!delta.y);
    assert(!motion.recentered);
    physical.x-=3;
    assert(motion.sample(1,delta)&&!delta.x&&!delta.y);
    delayed=false;
    physical={500,300};
    assert(motion.sample(1,delta)&&!delta.x&&!delta.y);
    physical.x+=0.25;
    assert(motion.sample(1,delta)&&delta.x==0.25);
    physical.y-=137;
    assert(motion.sample(1,delta)&&delta.y==-137);
    assert(motion.sample(1,delta)&&delta.y==0);
    process("reset");
    assert(!motion.sample(1,delta));
    assert(motion.begin(2,{-1200,200},{160,110}));
    assert(!motion.sample(1,delta));
    delayed=true;
    physical.x+=180;
    assert(motion.sample(2,delta)&&delta.x==180);
    for(int i=0;i<3;i++)assert(motion.sample(2,delta)&&!delta.x&&!delta.y);
    assert(!motion.sample(2,delta));

    process("target 1 0 0 1440 900");
    process("down 0.5 0.5 0");
    assert(last.x==32+319.5); // Recompute after bringing back an already focused window.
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
    focus=true;
    process("key 42 1");
    process("key 43 1");
    process("down 0.5 0.5 0");
    failures=1;
    process("reset");
    assert(keys.empty()&&buttons.empty()&&released==2&&cancelled==4);
    process("key 42 1");
    failures=10;
    process("target 3 0 0 1440 900");
    assert(target==2&&keys.count(42)&&released==2);
    failures=0;
    process("reset");
    process("key 43 1");
    assert(keys.empty()&&released==3);
}
