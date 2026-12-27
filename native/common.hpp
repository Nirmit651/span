#pragma once
#include <iostream>
#include <sstream>
#include <set>
#include <cmath>
#include <algorithm>
#include <string>

struct Box { double x,y,w,h; };
struct Pixel { int x,y; };
struct Position {
    double x,y;
    Pixel rounded()const{return {int(std::round(x)),int(std::round(y))};}
};
using Id = unsigned long long;
Id target;
Box desktop;
std::set<int> keys,buttons;
Position last;
bool bounds(Box&);
bool allowed(Pixel,bool);
bool resizeWindow(Box,int,int);
bool restoreWindow(Box,int,int,int,int);
bool prepareClick(Box,Pixel);
bool press(int,bool);
bool mouse(Position,std::string,int,int);
void probe();
void readFiles();
Id clipboardVersion();
bool copyFiles(std::istringstream&,Id expected);
bool warp(Pixel,bool recenter=false);
bool cursor(Position&);

// The controller polls only during an approved crossing. Stay inside the focused
// panel, preserving system acceleration. A recenter is never counted as travel.
struct Motion {
    Id id=0;
    Pixel center={},radius={};
    Position previous={};
    int warpPending=0;
    bool recentered=false;
    bool nearCenter(Position p,double fraction=1)const{
        return std::abs(p.x-center.x)<radius.x*fraction && std::abs(p.y-center.y)<radius.y*fraction;
    }
    bool begin(Id session,Pixel c,Pixel limit){
        id=0;
        if(!session||limit.x<1||limit.y<1||!warp(c))return false;
        id=session;
        center=c;
        previous={double(c.x),double(c.y)};
        warpPending=0;
        recentered=false;
        radius=limit;
        return true;
    }
    bool sample(Id session,Position& delta){
        recentered=false;
        Position now;
        if(!session||session!=id||!cursor(now))return false;
        // A posted move is asynchronous. Even a changing position can still
        // belong to the old side of the panel until the reset takes effect.
        if(warpPending&&!nearCenter(now,0.5)){
            delta={};
            return --warpPending!=0;
        }
        warpPending=0;
        delta={now.x-previous.x,now.y-previous.y};
        previous=now;
        if(!nearCenter(now)){
            Position check;
            if(!warp(center,true)||!cursor(check))return false;
            recentered=true;
            if(!nearCenter(check,0.5))warpPending=4;
            previous={double(center.x),double(center.y)};
        }
        return true;
    }
} motion;
bool releaseFailed=false;
bool releaseAll(){
    motion.id=0;
    // Retry only rejected releases once. Never replay a press or commit a pending click.
    for(int attempt=0;attempt<2;attempt++){
        std::erase_if(keys,[](int k){return press(k,false);});
        std::erase_if(buttons,[](int b){return mouse(last,"cancel",b,0);});
        if(keys.empty()&&buttons.empty())return true;
    }
    if(!releaseFailed)std::cout<<"releasefailed"<<std::endl;
    releaseFailed=true;
    return false;
}
bool run(std::istringstream& line){
    std::string op;
    line>>op;
    if(op=="clipversion"){
        Id request=0;
        if(line>>request)std::cout<<"clipversion "<<request<<" "<<clipboardVersion()<<std::endl;
        return true;
    }
    if(op=="readfiles"){readFiles();return true;}
    // Only the local receiver can arm a single offer. Keep no clipboard content.
    static Id markedOffer=0,version=0;
    if(op=="markfiles"){
        markedOffer=version=0;
        if(line>>markedOffer)version=clipboardVersion();
        return true;
    }
    if(op=="copyfiles"||op=="copyif"){
        Id offer=0;
        const bool guarded=op=="copyif";
        const bool valid=!guarded||((line>>offer)&&offer&&offer==markedOffer&&version);
        const Id expected=guarded?version:0;
        markedOffer=version=0;
        std::cout<<(valid&&copyFiles(line,expected)?"copied":guarded?"copyskipped":"copyfailed")<<std::endl;
        return true;
    }
    if(op=="reset"){releaseAll();return true;}
    if(op=="probe"){probe();return true;}
    // Only the local drag tracker supplies the saved origin.
    if(op=="restore"){
        int x,y,w=0,h=0;
        Box current;
        if(!(line>>x>>y)||!target||!keys.empty()||!buttons.empty()||
           (!line.eof()&&(!(line>>w>>h)||w<1||h<1||w>32768||h>32768))||
           !bounds(current)||!restoreWindow(current,x,y,w,h))
            std::cout<<"restorefailed"<<std::endl;
        return true;
    }
    if(op=="resize"){
        int w,h;
        Box current;
        if(!(line>>w>>h)||w<320||w>4096||h<180||h>2160||!target||
           !keys.empty()||!buttons.empty()||!bounds(current)||!allowed(last.rounded(),true)||
           !resizeWindow(current,w,h))
            std::cout<<"resizefailed"<<std::endl;
        return true;
    }
    if(op=="track"||op=="sample"){
        Id session;
        Position delta={};
        if(!(line>>session))return false;
        if(op=="track"){
            Pixel center,radius;
            if(!(line>>center.x>>center.y>>radius.x>>radius.y)||!motion.begin(session,center,radius))return false;
        }else if(!motion.sample(session,delta))return false;
        std::cout<<"motion "<<session<<" "<<delta.x<<" "<<delta.y;
        if(motion.recentered)std::cout<<" 1";
        std::cout<<std::endl;
        return true;
    }
    if(op=="warp"){
        Pixel p;
        if(!(line>>p.x>>p.y))return false;
        return warp(p);
    }
    if(op=="target"){
        if(!releaseAll())return false;
        return bool(line>>target>>desktop.x>>desktop.y>>desktop.w>>desktop.h);
    }
    Box box;
    if(!target) box=desktop;
    else if(!bounds(box)) return false;
    if(box.w<1||box.h<1)return false;
    if(op=="key"){
        int k,down;
        if(!(line>>k>>down)||k<0||k>255||!allowed(last.rounded(),true))return false;
        if(!down&&!keys.count(k))return true;
        if(!press(k,down))return false;
        if(down)keys.insert(k);else keys.erase(k);
        return true;
    }
    double x,y; int a=0,b=0;
    if(!(line>>x>>y>>a)||!(x>=0&&x<=1&&y>=0&&y<=1))return false;
    if(op=="wheel"){if(!(line>>b))return false;}
    else if((op!="down"&&op!="move"&&op!="up")||a<0||a>2)return false;
    auto point=[&](){return Position{box.x+x*(box.w-1),box.y+y*(box.h-1)};};
    // Only an explicit primary click can request activation. Never focus on a key or hover.
    if(target&&op=="down"&&a==0){
        if(!keys.empty()||!buttons.empty()){
            if(!allowed(last.rounded(),true))return false;
        }else if(!prepareClick(box,point().rounded())||!bounds(box))return false;
    }
    Position p=point();
    if(!allowed(p.rounded(),false))return false;
    if(op=="up"&&!buttons.count(a))return true;
    if(!mouse(p,op,a,b))return false;
    last=p;
    if(op=="down")buttons.insert(a);
    if(op=="up")buttons.erase(a);
    return true;
}
void process(const std::string& command){
    if(releaseFailed&&command!="reset")return;
    std::istringstream line(command);
    static bool keyboardBlocked=false;
    const bool key=command.starts_with("key ");
    const bool click=command.starts_with("down ");
    if(!run(line)){
        releaseAll();
        if(key||click)keyboardBlocked=true;
        std::cout<<(key?"blocked key":click?"blocked click":"blocked")<<std::endl;
    }else if(keyboardBlocked&&((key&&!keys.empty())||(click&&buttons.count(0)))){
        keyboardBlocked=false;
        std::cout<<"keyboard ready"<<std::endl;
    }else if(command.starts_with("target "))keyboardBlocked=false;
}

// Paths travel only over the local pipe. Hex keeps newlines out of the line protocol.
std::string encodePath(const std::string& value){
    static const char* digits="0123456789abcdef";
    std::string out;
    for(unsigned char c:value){out+=digits[c>>4];out+=digits[c&15];}
    return out;
}
std::string decodePath(const std::string& value){
    if(value.size()%2 || value.size()>65536)return {};
    std::string result;
    auto digit=[](char c){return c>='0'&&c<='9'?c-'0':c>='a'&&c<='f'?c-'a'+10:-1;};
    for(size_t i=0;i<value.size();i+=2){
        int a=digit(value[i]),b=digit(value[i+1]);
        if(a<0||b<0||(!a&&!b))return {};
        result.push_back(char(16*a+b));
    }
    return result;
}
