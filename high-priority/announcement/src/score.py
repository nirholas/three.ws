# Synthesizes the soundtrack from the same times as the picture. 120 bpm, so one beat is half a second.
import numpy as np, wave
SR=48000; D=45.0; N=int(SR*D); rng=np.random.default_rng(7); L=np.zeros(N+SR*3); R=np.zeros(N+SR*3)
def add(x,t,g=1,pan=0):
    i=int(t*SR); n=min(len(x),len(L)-i)
    if i<0 or n<=0: return
    L[i:i+n]+=x[:n]*g*np.cos((pan+1)*np.pi/4); R[i:i+n]+=x[:n]*g*np.sin((pan+1)*np.pi/4)
def env(n,a,d): t=np.arange(n)/SR; return np.minimum(1,t/a)*np.exp(-t/d)
def tone(f,d,a=.004,dec=.3,h=((1,1),(2,.25),(3,.08))):
    n=int(d*SR); t=np.arange(n)/SR; return sum(g*np.sin(2*np.pi*f*k*t) for k,g in h)*env(n,a,dec)
def lp(x,k):
    X=np.fft.rfft(x); f=np.fft.rfftfreq(len(x),1/SR); return np.fft.irfft(X/(1+(f/k)**4),len(x))
def noise(d,lo,hi,dec):
    n=int(d*SR); x=rng.standard_normal(n); X=np.fft.rfft(x); f=np.fft.rfftfreq(n,1/SR); X[(f<lo)|(f>hi)]=0; x=np.fft.irfft(X,n); return x/np.abs(x).max()*env(n,.001,dec)
m=lambda k:440*2**((k-69)/12)
kick=lambda: (lambda t: np.sin(2*np.pi*(48*t+9*(1-np.exp(-t*28))))*np.exp(-t/.17))(np.arange(int(.5*SR))/SR)
hat=lambda:noise(.08,7000,15000,.02); clap=lambda:noise(.25,900,5000,.07)
key=lambda:noise(.05,1500,6500,.008); pop=lambda f=620:tone(f,.25,.002,.06)+.5*tone(f*1.5,.25,.02,.05)
def whoosh(d):
    n=int(d*SR); x=lp(rng.standard_normal(n),2600); return x/np.abs(x).max()*np.sin(np.pi*np.arange(n)/n)**2
def pad(ks,d,c=1400):
    n=int(d*SR); t=np.arange(n)/SR; x=np.zeros(n)
    for k in ks:
        for dt in (-.06,.05): 
            for h in range(1,7): x+=np.sin(2*np.pi*m(k+dt)*h*t+rng.random()*6)/h**1.5
    x=lp(x,c); e=np.minimum(1,t/.25)*np.minimum(1,(d-t)/.35); return x/np.abs(x).max()*np.clip(e,0,1)
CH=[[57,60,64,67],[53,57,60,64],[48,55,60,64],[55,59,62,67]]; BS=[33,29,36,31]   # Am7 F C G
# music enters when the robot appears (3.0 s) and grows with each scene
for b in range(0,21):
    t=3.0+b*2; 
    if t>=40: break
    c=CH[b%4]; lev=.10 if t<14 else .125
    if 28.9<t+1<30: lev*=.8
    add(pad(c,2.3,900 if t<14 else 1900),t,lev); 
    for i in range(8):
        tt=t+i*.25
        if tt<40: add(tone(m(c[[0,2,1,3,2,3,1,2][i]]+12),.7,.003,.22),tt,.055 if t<14 else .07,[-.4,.4][i%2])
    if t>=6:
        for i in (0,1.5): add(tone(m(BS[b%4]+12),.9,.006,.35,((1,1),(2,.4),(3,.15))),t+i*.5 if i else t,.2)
for k in range(0,90):
    t=k*.5
    if 17.5<=t<40 and not 33.5<=t<35: add(kick(),t,.42)
    if 18<=t<40 and k%2 and not 33.5<=t<35: add(clap(),t,.11)
    if 17.5<=t<40 and not 33.5<=t<35: add(hat(),t+.25,.05,.3)
# picture sounds
for a,b,n in ((.5,2.3,29),(6.8,9.2,46),(14.5,15.7,40),(15.75,16.5,24)):
    for t in np.linspace(a,b,n): add(key(),t+rng.uniform(-.008,.008),.10+.05*rng.random(),rng.uniform(-.2,.2))
add(pop(740),2.8,.16); add(whoosh(.5),2.75,.12); add(kick(),3.55,.5); add(pop(520),3.6,.1); add(pop(880),4.0,.07)
add(whoosh(1.1),9.45,.2); [add(tone(m(k),.8,.003,.3),9.6+i*.11,.08) for i,k in enumerate((72,76,79,84,88))]; add(kick(),10.45,.4)
add(whoosh(.45),16.98,.16); add(kick(),17.42,.75); add(noise(.2,200,1800,.05),17.42,.16); add(pop(660),18.1,.15); add(pop(880),21.0,.17); add(tone(m(84),.9,.003,.35),21.15,.1)
for i in range(10): add(noise(.09,300,2400,.02),24.0+i*.43,.07,(-1)**i*.12)
for i in range(4): add(noise(.12,1500,6000,.035),29.05+i*.43,.05,-.5+i*.2)
wind=lp(rng.standard_normal(int(5*SR)),500); wind=wind/np.abs(wind).max()*np.sin(np.pi*np.linspace(0,1,len(wind)))**.6; add(wind,29,.07)
for t in (29.7,30.15,31.9,32.1): add(np.sin(2*np.pi*(3300+500*np.sin(2*np.pi*22*np.arange(int(.11*SR))/SR))*np.arange(int(.11*SR))/SR)*env(int(.11*SR),.01,.05),t,.025,.5)
add(whoosh(.95),30.55,.17); add(pop(600),31.5,.14)
for i in range(16): add(tone(m([72,74,76,79,81,84,86,88][i//2]+(i%2)*12),.4,.003,.14),34.35+i*.14,.03+.002*i,rng.uniform(-.6,.6))
add(whoosh(1.2),38.8,.16); add(kick(),40.0,.75)
for k in (45,57,60,64,67,72): add(tone(m(k),5,.01,1.9),40.0,.12)
add(pop(740),41.3,.12); add(tone(m(88),1.5,.003,.6),41.35,.06)
x=np.stack([L,R])[:, :N]; ir=rng.standard_normal((2,int(1.4*SR)))*np.exp(-np.arange(int(1.4*SR))/SR/.32); n2=1<<(int(np.log2(N+ir.shape[1]))+1)
wet=np.stack([np.fft.irfft(np.fft.rfft(x[c],n2)*np.fft.rfft(lp(ir[c],5000),n2),n2)[:N] for c in (0,1)]); x=x+wet/np.abs(wet).max()*np.abs(x).max()*.16
x[:,-int(.6*SR):]*=np.linspace(1,0,int(.6*SR)); x=np.tanh(x/np.abs(x).max()*1.5); x=x/np.abs(x).max()*.89
w=wave.open('score.wav','wb'); w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((x.T*32767).astype('<i2').tobytes()); w.close()
