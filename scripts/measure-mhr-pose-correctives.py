import sys, numpy as np, torch
sys.path.insert(0,'/home/nich/three.ws/scripts')
import importlib.util
spec=importlib.util.spec_from_file_location('bd','/home/nich/three.ws/scripts/build-mhr-template-data.py'); bd=importlib.util.module_from_spec(spec); sys.modules['bd']=bd; spec.loader.exec_module(bd)
from pathlib import Path
from mhr.mhr import MHR
A=Path('/home/nich/.cache/mhr/src/assets')
model=MHR.from_files(folder=A,device=torch.device('cpu'),lod=1,wants_pose_correctives=True)
names=list(model.character.parameter_transform.names)
mhr=bd.load_mhr(A)
bones,par,world,Wc,owner=bd.canonical_rig(mhr)
def q2m(q):
    x,y,z,w=q
    return np.array([[1-2*(y*y+z*z),2*(x*y-z*w),2*(x*z+y*w)],[2*(x*y+z*w),1-2*(x*x+z*z),2*(y*z-x*w)],[2*(x*z-y*w),2*(y*z+x*w),1-2*(x*x+y*y)]])
def mats(sk):
    out=[]
    for s in sk:
        M=np.eye(4); M[:3,:3]=q2m(s[3:7])*s[7]; M[:3,3]=s[:3]; out.append(M)
    return np.array(out)
z=torch.zeros(1,45)
def run(pose, corr):
    mp=torch.zeros(1,204)
    for k,v in pose.items(): mp[0,names.index(k)]=v
    v,sk=model(z,mp,None,apply_correctives=corr)
    return v[0].detach().numpy().astype(np.float64), sk[0].detach().numpy().astype(np.float64)
v0,sk0=run({},False)
B=mats(sk0)
def lbs_full(sk):
    T=mats(sk)@np.linalg.inv(B)
    out=np.zeros_like(v0)
    vh=np.c_[v0,np.ones(len(v0))]
    for j in range(len(B)):
        w=mhr['W'][:,j]
        out+= w[:,None]*(vh@T[j].T)[:,:3]
    return out
def lbs_fold(sk):
    T=mats(sk)@np.linalg.inv(B)
    vh=np.c_[v0,np.ones(len(v0))]
    # canonical bone b uses transform of its own mapped joint
    cj={}
    for m,c in bd.MHR_TO_CANON.items(): cj[bones.index(c)]=mhr['joint_names'].index(m)
    out=np.zeros_like(v0)
    for b in range(len(bones)):
        out+=Wc[:,b][:,None]*(vh@T[cj[b]].T)[:,:3]
    return out
poses={
 'walkish':{'l_upleg_ry':0.5,'r_upleg_ry':-0.3,'l_knee_bend':0.2,'r_knee_bend':0.9,'l_elbow_bend':0.5,'r_elbow_bend':0.7,'l_uparm_ry':-0.35,'r_uparm_ry':0.35,'spine1_rx_flexible':0.05,'spine2_rx_flexible':0.05},
 'wave':{'r_uparm_rz':-2.2,'r_elbow_bend':1.2,'r_wrist_rz':0.4},
 'sit':{'l_upleg_ry':1.5,'r_upleg_ry':1.5,'l_knee_bend':1.5,'r_knee_bend':1.5},
 'elbow90':{'l_elbow_bend':1.57,'r_elbow_bend':1.57},
 'armraise':{'l_uparm_rz':1.2,'r_uparm_rz':-1.2},
 'armfwd':{'l_uparm_ry':1.2,'r_uparm_ry':-1.2},
 'forearmroll':{'l_lowarm_twist':1.2,'r_lowarm_twist':1.2},
 'hipflex':{'l_upleg_ry':1.2,'r_upleg_ry':-0.6,'l_knee_bend':1.6,'r_knee_bend':0.3},
 'spinebend':{'spine0_rx_flexible':0.3,'spine1_rx_flexible':0.3,'spine2_rx_flexible':0.3,'head_bend':0.4,'neck_bend':0.3},
}
print('pose  fullLBSvsMHRnocorr  foldVsFull  corrective(max,p99)  foldVsMHR(corr)  (mm)')
for n,p in poses.items():
    vn,sk=run(p,False); vc,_=run(p,True)
    full=lbs_full(sk); fold=lbs_fold(sk)
    mm=lambda a,b:np.linalg.norm(a-b,axis=1)*10
    e1=mm(full,vn); e2=mm(fold,full); e3=mm(vc,vn); e4=mm(fold,vc)
    print(n, round(e1.max(),2), round(e2.max(),2), round(e2.mean(),3), round(e3.max(),2), round(np.percentile(e3,99),2), round(e3.mean(),3), round(e4.max(),2), round(e4.mean(),3))
