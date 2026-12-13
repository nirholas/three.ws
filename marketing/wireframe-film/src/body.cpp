// GIVE YOUR AI A BODY. A three.ws film in the hidden-line wireframe style
// (C++ 3D Styles #536, MIT, github.com/petergpt/cpp-3d-styles).
//
// An empty artist's mannequin stands slumped on a gridded floor. An amber
// spark, the agent, crosses the dark and enters its chest. The amber runs
// through the body as a wave, the body straightens, finds the lens and waves.
//
// Every line on screen is a constant-coordinate curve of a depth-tested solid.
// Each frame is a pure function of its number: render any range in any order.
//
// Usage: body <unused> <width> <height> <first frame> <count>  > frames.rgb
#include <cstdio>
#include <cstdlib>
#include <cmath>
#include <algorithm>
#include <vector>
#include <functional>
using namespace std;
constexpr double pi=3.14159265359;
constexpr double FPS=24;
double sq(double x){return x*x;}
double sat(double t){return clamp(t,0.,1.);}
double step(double a,double b,double t){t=sat((t-a)/(b-a));return t*t*(3.-2.*t);}
struct V{
 double x=0,y=0,z=0;
 V operator+(V q)const{return{x+q.x,y+q.y,z+q.z};}
 V operator-(V q)const{return{x-q.x,y-q.y,z-q.z};}
 V operator*(double t)const{return{x*t,y*t,z*t};}
};
double dot(V a,V b){return a.x*b.x+a.y*b.y+a.z*b.z;}
double len(V a){return sqrt(dot(a,a));}
V unit(V a){return a*(1./sqrt(max(1.e-10,dot(a,a))));}
V cross(V a,V b){return{a.y*b.z-a.z*b.y,a.z*b.x-a.x*b.z,a.x*b.y-a.y*b.x};}
V mix(V a,V b,double f){return a+(b-a)*f;}
V bez(V a,V b,V c,V d,double t){return a*pow(1-t,3)+b*(3*t*sq(1-t))+c*(3*t*t*(1-t))+d*(t*t*t);}
V ry(V p,double t){return{cos(t)*p.x+sin(t)*p.z,p.y,-sin(t)*p.x+cos(t)*p.z};}

// Rotation matrices compose the skeleton. Columns are the local axes.
struct M{
 V a{1,0,0},b{0,1,0},c{0,0,1};
 V operator()(V p)const{return a*p.x+b*p.y+c*p.z;}
 M operator*(M q)const{return{(*this)(q.a),(*this)(q.b),(*this)(q.c)};}
};
M Rx(double t){return{{1,0,0},{0,cos(t),sin(t)},{0,-sin(t),cos(t)}};}
M Ry(double t){return{{cos(t),0,-sin(t)},{0,1,0},{sin(t),0,cos(t)}};}
M Rz(double t){return{{cos(t),sin(t),0},{-sin(t),cos(t),0},{0,0,1}};}
struct Frame{M r;V o;V operator()(V p)const{return o+r(p);}};

// ---- Timeline (seconds). One clock drives picture, camera and the cue sheet.
constexpr double sparkIn=.55,sparkHit=4.25;      // the spark crosses the dark
constexpr double waveStart=4.30;                 // amber runs through the body
constexpr double wakeA=5.05,wakeB=6.75;          // the body straightens
constexpr double lookA=6.55,lookB=7.85;          // the head finds the lens
constexpr double raiseA=7.95,raiseB=8.95;        // the right arm comes up
constexpr double waveA=8.75,waveB=10.55;         // two waves of the hand
constexpr double lowerA=10.75,lowerB=12.05;      // the arm settles
constexpr double floorY=-2.36;

double camYaw(double t){return -.62+.50*step(-.4,14.6,t);}

// The spark's flight: a long arc from the upper left that curls once and
// drops into the chest. Fully determined by time, so the trail is its history.
V chestTarget(double t);
V spark(double t){
 double k=step(sparkIn,sparkHit,t);
 k=pow(k,1.15);
 V a{-4.9,1.65,-1.2},b{-1.6,3.10,.4},c{-1.9,.05,2.6},d=chestTarget(t);
 V p=bez(a,b,c,d,k);
 double wob=sin(k*pi)*.16;
 return p+V{0,wob*sin(t*5.3),wob*cos(t*4.1)};
}

struct Body{
 // Joint frames in world space for time t.
 Frame pelvis,chest,neck,head,arm[2],fore[2],hand[2],thigh[2],shin[2],foot[2];
 V shoulder[2],elbow[2],wrist[2],hip[2],knee[2],ankle[2];
 double awake;
 Body(double t){
  awake=step(wakeA,wakeB,t);
  double slump=1-awake;
  // Breathing: a slow lift of the chest once the body is occupied.
  double breath=.012*sin((t-wakeA)*2.1)*awake;
  pelvis={Rx(.05*slump),{0,-.18,0}};
  M torso=Rx(.30*slump)*Rz(.04*slump);
  chest={torso,pelvis(V{0,.86+breath,0})};
  M nk=torso*Rx(.22*slump);
  neck={nk,chest(V{0,.56,0})};
  // The head hangs, then lifts, then turns to meet the lens.
  double look=step(lookA,lookB,t);
  double turn=mix(V{-.55,0,0},V{-camYaw(t)-.03,0,0},look).x*(.25+.75*awake);
  double tilt=.62*slump-.05*look+.04*sin(t*.9)*awake;
  M hd=Ry(turn)*Rx(tilt)*Rz(.07*slump-.05*look*step(waveA,waveB,t));
  head={hd,neck(V{0,.20,0})+hd(V{0,.30,0})};
  for(int s=0;s<2;s++){
   double side=s?1:-1; // s=0 is the figure's right (world -x), the waving arm
   shoulder[s]=chest(V{side*.56,.36,0});
   double raise=s?0:step(raiseA,raiseB,t)-step(lowerA,lowerB,t);
   double flap=s?0:sin((t-waveA)*2*pi*1.15)*step(waveA,waveA+.35,t)*(1-step(waveB-.35,waveB,t));
   // Upper arm: hangs forward and in when slumped; abducts to wave.
   M ua=torso*Rz(side*(.10+.06*awake)-(s?0:1.18*raise))*Rx(-.18*slump-.28*raise);
   arm[s]={ua,shoulder[s]};
   elbow[s]=arm[s](V{0,-.78,0});
   M fa=ua*Rz(-(s?0:1.45*raise+.32*flap))*Rx(-.22-.25*slump-.10*raise);
   fore[s]={fa,elbow[s]};
   wrist[s]=fore[s](V{0,-.70,0});
   M hn=fa*Rx(-.10*slump)*Ry(s?0:-.9*raise);
   hand[s]={hn,wrist[s]};
   hip[s]=pelvis(V{side*.25,-.16,0});
   M th=Rz(side*.025)*Rx(-.03);
   thigh[s]={th,hip[s]};
   knee[s]=thigh[s](V{0,-1.0,0});
   M sh=th*Rx(.05);
   shin[s]={sh,knee[s]};
   ankle[s]=shin[s](V{0,-.95,0});
   foot[s]={Ry(side*.18),V{ankle[s].x,floorY+.075,ankle[s].z}};
  }
 }
};
V chestTarget(double t){Body b(min(t,sparkHit));return b.chest(V{0,.12,.0});}

struct Film{
 int W,H,w,h,S;
 double scale,t,yaw,pitch,zoom;
 V aim;
 struct Sample{float z,val;unsigned char hot;};
 struct Point{V p,world;double u,v;};
 vector<Sample> screen;
 // Per-triangle amber test. Default: never. Set while drawing the body.
 function<bool(V)> heat=[](V){return false;};
 Film(int W,int H):W(W),H(H){
  S=clamp(int(ceil(2300./min(W,H*16/9))),2,5);
  w=W*S;h=H*S;
  // Landscape sees ten units across; portrait is composed separately with
  // a height-led lens, never cropped from the landscape picture.
  scale=H>W?w/4.2:w/9.98;
  screen.resize(w*h);
 }
 Point project(V q,double u,double v){
  V p=ry(q-aim,yaw);
  p={p.x,p.y*cos(pitch)-p.z*sin(pitch),p.z*cos(pitch)+p.y*sin(pitch)};
  double k=scale*zoom*19/(19-p.z);
  return {{w*.5+k*p.x,h*.5-k*p.y,p.z},q,u,v};
 }
 // Analytic distance to grid lines on each visible patch (from #536).
 void tri(Point A,Point B,Point C,bool hot,double weight){
  V a=A.p,b=B.p,c=C.p;
  double det=(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
  if(abs(det)<1.e-8)return;
  if(!hot)hot=heat((A.world+B.world+C.world)*(1./3));
  double ax=(c.y-a.y)/det,ay=(a.x-c.x)/det,bx=(a.y-b.y)/det,by=(b.x-a.x)/det;
  double u1=B.u-A.u,u2=C.u-A.u,v1=B.v-A.v,v2=C.v-A.v;
  double du=1./max(1.e-9,hypot(ax*u1+bx*u2,ay*u1+by*u2));
  double dv=1./max(1.e-9,hypot(ax*v1+bx*v2,ay*v1+by*v2));
  double wu=sat(du/(4.9*scale/107)),wv=sat(dv/(4.9*scale/107));
  double width=weight*scale/107.;
  int x0=max(0,int(floor(min({a.x,b.x,c.x})))),x1=min(w-1,int(ceil(max({a.x,b.x,c.x}))));
  int y0=max(0,int(floor(min({a.y,b.y,c.y})))),y1=min(h-1,int(ceil(max({a.y,b.y,c.y}))));
  for(int y=y0;y<=y1;y++){
   double r=(x0+.5-a.x)*ax+(y+.5-a.y)*ay,s=(x0+.5-a.x)*bx+(y+.5-a.y)*by;
   for(int x=x0;x<=x1;x++,r+=ax,s+=bx){
    if(r<-.00001||s<-.00001||r+s>1.00001)continue;
    double z=a.z+(b.z-a.z)*r+(c.z-a.z)*s;
    Sample& p=screen[y*w+x];
    if(z<p.z)continue;
    double u=A.u+u1*r+u2*s,v=A.v+v1*r+v2*s;
    double dx=abs(u-round(u))*du,dy=abs(v-round(v))*dv;
    double f=max(wu*sat(width+.48-dx),wv*sat(width+.48-dy));
    p={float(z),float(f),static_cast<unsigned char>(hot)};
   }
  }
 }
 template<class F>void skin(int U,int Vv,int nu,int nv,F f,bool hot=false,double weight=.70,double offset=0){
  vector<Point> last(U+1),now(U+1);
  for(int j=0;j<=Vv;j++){
   for(int i=0;i<=U;i++){
    double u=i*1./U,v=j*1./Vv;
    now[i]=project(f(u,v),u*nu,v*nv+offset);
    if(i&&j){
     tri(last[i-1],last[i],now[i],hot,weight);
     tri(last[i-1],now[i],now[i-1],hot,weight);
    }
   }
   swap(now,last);
  }
 }
 // An ellipsoid in a joint frame. The pole points along `axis` (0 x, 1 y, 2 z)
 // so meridians converge where the eye should read direction (the face).
 void egg(Frame f,V r,int nu,int nv,int axis=1,bool hot=false,double weight=.66,double taper=0){
  skin(nu*4,nv*4,nu,nv,[&](double u,double v){
   double a=pi*v,b=2*pi*u;
   double s=sin(a),c=-cos(a);
   double k=1+taper*c;
   V p;
   if(axis==1)p={r.x*s*cos(b)*k,r.y*c,r.z*s*sin(b)*k};
   else if(axis==2)p={r.x*s*cos(b)*k,r.y*s*sin(b)*k,r.z*c};
   else p={r.x*c,r.y*s*cos(b)*k,r.z*s*sin(b)*k};
   return f(p);
  },hot,weight);
 }
 void ball(V c,double r,int n,bool hot=false){egg({M{},c},{r,r,r},n,max(3,n/2),1,hot,.6);}
 // A turned limb segment from a to b, tapered from ra to rb, with a slight belly.
 void limb(V a,V b,double ra,double rb,int nu,int nv,bool hot=false){
  V axis=b-a,d=unit(axis);
  V side=unit(abs(d.y)<.9?cross(d,{0,1,0}):cross(d,{1,0,0})),up=cross(side,d);
  skin(nu*4,nv*4,nu,nv,[&](double u,double v){
   double r=mix(V{ra,0,0},V{rb,0,0},v).x*(1+.10*sin(pi*v));
   double cap=sqrt(max(0.,1-sq(max(0.,abs(2*v-1)*1.05-.05)/1.0)));
   r*=.35+.65*sqrt(cap);
   return a+axis*v+(side*cos(2*pi*u)+up*sin(2*pi*u))*r;
  },hot,.62);
 }
 void hoop(Frame f,double radius,double thick,int lines,bool hot=false,double w=.58){
  skin(lines*4,20,lines,4,[&](double u,double v){
   V ring{cos(2*pi*u)*(radius+thick*cos(2*pi*v)),thick*sin(2*pi*v),sin(2*pi*u)*(radius+thick*cos(2*pi*v))};
   return f(ring);
  },hot,w);
 }
 void ground(){
  // A square grid, one line per world unit, dissolving toward the edges.
  skin(160,160,20,20,[&](double u,double v){return V{-10+20*u,floorY,-7+20*v};},false,.42);
 }
 void body(const Body& b){
  // The amber front travels outward from the chest after the spark enters.
  V core=b.chest(V{0,.12,0});
  double front=(t-waveStart)*2.35;
  heat=[&,front,core](V p){
   if(t<waveStart||front>4.2)return false;
   double d=len(p-core);
   return abs(d-front)<.23;
  };
  // Torso: a chest egg, a waist, a pelvis egg. Mannequin proportions.
  egg(b.chest,{.43,.47,.27},16,10,1,false,.66,-.14);
  egg(b.pelvis,{.35,.25,.23},14,7,1,false,.64);
  limb(b.pelvis(V{0,.12,0}),b.chest(V{0,-.34,0}),.19,.25,10,4);
  limb(b.chest(V{0,.40,0}),b.neck(V{0,.26,0}),.10,.09,8,2);
  // Head: the meridian pole sits on the face, so its turn reads at a glance.
  egg(b.head,{.29,.37,.31},14,9,2,false,.64);
  for(int s=0;s<2;s++){
   double side=s?1:-1;
   Frame eye{b.head.r*Rx(pi/2-.10),b.head(V{side*.112,.05,.292})};
   bool lit=t>waveStart+len(b.head.o-core)/2.35;
   hoop(eye,.058,.016,10,lit,.66);
  }
  // Limbs with ball joints.
  for(int s=0;s<2;s++){
   ball(b.shoulder[s],.135,10);
   limb(b.shoulder[s],b.elbow[s],.105,.085,9,4);
   ball(b.elbow[s],.090,9);
   limb(b.elbow[s],b.wrist[s],.085,.060,9,4);
   ball(b.wrist[s],.062,8);
   // A mitten hand: flattened egg hanging from the wrist.
   Frame hand{b.hand[s].r,b.hand[s](V{0,-.16,0})};
   egg(hand,{.075,.15,.045},8,5,1,false,.6);
   ball(b.hip[s],.15,10);
   limb(b.hip[s],b.knee[s],.15,.11,10,5);
   ball(b.knee[s],.11,9);
   limb(b.knee[s],b.ankle[s],.11,.075,9,5);
   ball(b.ankle[s],.075,8);
   Frame foot{b.foot[s].r,b.foot[s](V{0,0,.10})};
   egg(foot,{.10,.075,.24},8,5,2,false,.6);
  }
  heat=[](V){return false;};
  // The occupied core: an amber ring on the breastbone, beating with the breath.
  if(t>sparkHit){
   double pulse=1+.12*sin((t-sparkHit)*2*pi*1.1)*step(sparkHit,sparkHit+1,t);
   double grow=step(sparkHit,sparkHit+.45,t);
   Frame ring{b.chest.r*Rx(pi/2),b.chest(V{0,.12,.272})};
   hoop(ring,.085*pulse*grow+.001,.020*grow+.001,12,true,.66);
  }
 }
 void sparkle(){
  if(t<sparkIn||t>sparkHit+.08)return;
  V p=spark(t);
  double r=.15*step(sparkIn,sparkIn+.4,t)*(1-step(sparkHit-.05,sparkHit+.08,t))+.001;
  egg({M{},p},{r,r,r},8,5,1,true,.7);
  // The trail is the spark's own history, thinning with age.
  double first=max(sparkIn,t-.85),last=t-.02;
  if(last-first<.02)return;
  skin(16,60,4,20,[&](double u,double v){
   double when=first+(last-first)*v;
   double age=t-when;
   double rr=(.09-.095*age)*step(0,.15,last-first);
   rr=max(.004,rr);
   V pos=spark(when),tan=unit(spark(when+.002)-spark(when-.002));
   V ax=unit(cross(tan,{0,1,0})),bx=cross(ax,tan);
   return pos+(ax*cos(2*pi*u)+bx*sin(2*pi*u))*rr;
  },true,.62,-t*18);
 }
 void print(){
  vector<V> light(W*H);
  int gap=max(1,int(ceil(.8*scale/107.)));
  double inv=1./(S*S);
  for(int y=gap;y<h-gap;y++)for(int x=gap;x<w-gap;x++){
   int j=y*w+x;
   auto p=screen[j];
   if(p.z<-10)continue;
   double fringe=min({screen[j-gap].z,screen[j+gap].z,screen[j-w*gap].z,screen[j+w*gap].z});
   double v=max(double(p.val),step(.18,.62,p.z-fringe));
   // White ink on the three.ws stage (#0a0a0b); the agent wears the warm
   // end of the brand accent gradient (#ff9a56).
   V colour=p.hot?V{255,154,86}:V{206,212,228};
   double bright=.70+.20*sat(.5+p.z*.12);
   int i=y/S*W+x/S;
   light[i]=light[i]+colour*(inv*(.010+bright*v));
  }
  vector<V> glow=light,tmp(W*H);
  for(int pass=0;pass<3;pass++){
   int a=max(1,int((pass==0?2:6)*W/1024.));
   for(int y=0;y<H;y++){
    V v;
    for(int x=-a;x<W;x++){
     if(x+a<W)v=v+glow[y*W+x+a];
     if(x>a)v=v-glow[y*W+x-a-1];
     if(x>=0)tmp[y*W+x]=v*(1./(2*a+1));
    }
   }
   for(int x=0;x<W;x++){
    V v;
    for(int y=-a;y<H;y++){
     if(y+a<H)v=v+tmp[(y+a)*W+x];
     if(y>a)v=v-tmp[(y-a-1)*W+x];
     if(y>=0)glow[y*W+x]=v*(1./(2*a+1));
    }
   }
   if(pass==0)for(int i=0;i<W*H;i++)light[i]=light[i]+glow[i]*.19;
  }
  vector<unsigned char> rgb(W*H*3);
  for(int y=0;y<H;y++)for(int x=0;x<W;x++){
   int i=y*W+x;
   // A soft vignette keeps the floor's far edge from competing with the figure.
   double vx=(x+.5)/W-.5,vy=(y+.5)/H-.5;
   double vig=1-.55*sq(sat(sqrt(vx*vx+vy*vy*1.6)*1.45-.25));
   V c=V{10,10,11}+(light[i]*1.05+glow[i]*.37)*vig;
   rgb[3*i]=min(255.,c.x);rgb[3*i+1]=min(255.,c.y);rgb[3*i+2]=min(255.,c.z);
  }
  fwrite(rgb.data(),1,rgb.size(),stdout);
 }
 void frame(int f){
  t=(f+.5)/FPS;
  yaw=camYaw(t);
  // Wide while the spark travels, in on the face as it turns, out for the title.
  double in=step(4.6,7.6,t),out=step(10.9,13.2,t);
  pitch=.11-.05*in+.03*out+.012*sin(.7*t);
  if(H>W){
   // 9:16: subject in the upper band, the title below it, clear of X chrome.
   zoom=.92+.36*in-.393*out;
   aim=mix(mix(V{-.30,-.10,0},V{0,.45,0},in),V{0,-1.25,0},out);
  }else{
   zoom=.92+.36*in-.30*out;
   aim=mix(mix(V{-.95,.05,0},V{0,.45,0},in),V{-1.75,-.05,0},out);
  }
  fill(screen.begin(),screen.end(),Sample{-50,0,0});
  Body b(t);
  ground();body(b);sparkle();print();
 }
};
int main(int argc,char** argv){
 if(argc!=6)return 2;
 Film film(atoi(argv[2]),atoi(argv[3]));
 for(int i=0;i<atoi(argv[5]);i++)film.frame(atoi(argv[4])+i);
 return ferror(stdout);
}
