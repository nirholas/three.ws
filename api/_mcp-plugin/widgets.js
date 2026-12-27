// The two views the plugin shows inside a conversation.
//
//   guide  an original robot, drawn in code, that presents a result: it speaks
//          the line in `guide.line`, and the card below shows the figures.
//   model  one public-domain object from the 3D library.
//
// Each view is a single HTML document. The only third-party code is three.js or
// <model-viewer> from one pinned CDN address, named in the content security
// policy. Nothing is framed, nothing is stored, and no request leaves the view
// except to load that code and the chosen model.
//
// A host caches a view by its URI: ship an incompatible change under a new
// number and point the tools at it.

import { MODEL_VIEWER_CDN_ORIGIN, MODEL_VIEWER_SRC } from '../_lib/model-viewer-cdn.js';
import { env } from '../_lib/env.js';

export const WIDGET_MIME = 'text/html;profile=mcp-app';
export const THREE_SRC = `${MODEL_VIEWER_CDN_ORIGIN}/npm/three@0.187.0/build/three.module.min.js`;

const BASE_CSS = String.raw`
:root{color-scheme:light dark;--bg:#fff;--card:#f5f6f9;--fg:#14171f;--muted:#586173;--line:#dfe3ea;--accent:#4a3fd1;--good:#0b7a45;--bad:#bf2a36;--stage1:#e9e8fb;--stage2:#f7f7fd}
:root[data-theme=dark]{--bg:#16171d;--card:#1f2129;--fg:#eceef4;--muted:#a3abba;--line:#30343f;--accent:#a9a1ff;--good:#4cd08a;--bad:#ff8790;--stage1:#25223f;--stage2:#16171d}
*{box-sizing:border-box}
html,body{margin:0}
body{background:var(--bg);color:var(--fg);font:14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
[hidden]{display:none!important}
h2,p{margin:0}
a{color:var(--accent)}
.btn{display:inline-block;padding:9px 16px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--fg);font:inherit;font-weight:600;text-decoration:none;cursor:pointer}
.btn:hover{border-color:var(--accent)}
.btn:active{transform:translateY(1px)}
a:focus-visible,.btn:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.note{color:var(--muted);font-size:12px}
.empty{padding:32px 16px;text-align:center;color:var(--muted)}
`;

// Receives results from the host (the MCP Apps messages and window.openai),
// follows its theme, reports our height, and opens links.
const BRIDGE_JS = String.raw`
(function(){
  var waiting={},next=1,lastHeight=0;
  var embedded=window.parent&&window.parent!==window;
  function origin(u){try{var x=new URL(u);return x.protocol==='https:'||x.protocol==='http:'?x.origin:null}catch(e){return null}}
  var host=(location.ancestorOrigins&&location.ancestorOrigins.length&&origin(location.ancestorOrigins[0]))||origin(document.referrer);
  function post(m){if(embedded)window.parent.postMessage(m,host||'*')}
  function ask(method,params){var id=next++;return new Promise(function(done){waiting[id]=done;post({jsonrpc:'2.0',id:id,method:method,params:params})})}
  function theme(t){var dark=t?t==='dark':!!(window.matchMedia&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.setAttribute('data-theme',dark?'dark':'light');if(window.onTheme)window.onTheme(dark)}
  function show(d){window.renderView(d&&typeof d==='object'&&!Array.isArray(d)?d:null);height()}
  function height(){
    var h=Math.ceil(document.body.getBoundingClientRect().height);
    if(!h||h===lastHeight)return;lastHeight=h;
    if(window.openai&&typeof window.openai.notifyIntrinsicHeight==='function')window.openai.notifyIntrinsicHeight(h);
    post({jsonrpc:'2.0',method:'ui/notifications/size-changed',params:{height:h}});
  }
  window.esc=function(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})};
  document.addEventListener('click',function(e){
    var a=e.target&&e.target.closest?e.target.closest('a[data-open]'):null;if(!a)return;
    var url=a.getAttribute('href');
    if(window.openai&&typeof window.openai.openExternal==='function'){e.preventDefault();window.openai.openExternal({href:url})}
    else if(embedded){e.preventDefault();ask('ui/open-link',{url:url})}
  });
  window.addEventListener('message',function(e){
    if(e.source!==window.parent)return;
    var o=origin(e.origin);if(o)host=o;
    var m=e.data;if(!m||m.jsonrpc!=='2.0')return;
    if(m.id!=null&&waiting[m.id]){var f=waiting[m.id];delete waiting[m.id];f(m.result);return}
    if(m.method==='ui/notifications/tool-result')show(m.params&&m.params.structuredContent);
    else if(m.method==='ui/notifications/host-context-changed'&&m.params&&m.params.theme)theme(m.params.theme);
  });
  window.addEventListener('openai:set_globals',function(e){
    var g=(e&&e.detail&&e.detail.globals)||{};
    if('theme' in g)theme(window.openai&&window.openai.theme);
    if('toolOutput' in g)show(window.openai&&window.openai.toolOutput);
  });
  if(window.ResizeObserver)new ResizeObserver(height).observe(document.body);
  theme(window.openai&&window.openai.theme);
  show(window.openai?window.openai.toolOutput:null);
  if(embedded)ask('ui/initialize',{appCapabilities:{},appInfo:{name:'three-ws-view',version:'1.0.0'},protocolVersion:'2025-11-21'}).then(function(r){
    if(r&&r.hostContext&&r.hostContext.theme&&!(window.openai&&window.openai.theme))theme(r.hostContext.theme);
    post({jsonrpc:'2.0',method:'ui/notifications/initialized',params:{}});height();
  });
})();
`;

export const page = ({ title, css, body, script, head = '' }) =>
	`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>${head}<style>${BASE_CSS}${css}</style></head><body>${body}<script>${script}</script><script>${BRIDGE_JS}</script></body></html>`;

// ── the guide ────────────────────────────────────────────────────────────────

export const GUIDE_CSS = String.raw`
#stage{padding-top:12px;overflow:hidden;background:radial-gradient(120% 120% at 50% 0%,var(--stage1) 0%,var(--stage2) 75%)}
#robot{position:relative;height:250px}
#robot>canvas{position:absolute;inset:0;width:100%!important;height:100%!important;display:block}
#drawn{position:absolute;left:50%;bottom:8px;width:170px;transform:translateX(-50%)}
#bubble{margin:0 auto;width:fit-content;max-width:min(460px,calc(100% - 24px));padding:9px 14px;border-radius:14px;background:var(--bg);border:1px solid var(--line);font-weight:550;text-align:center;overflow-wrap:anywhere}
#bubble i{font-style:normal;opacity:0;transition:opacity .16s ease}
#bubble i.on{opacity:1}
#card{padding:14px 16px 16px}
.top{display:flex;flex-wrap:wrap;gap:4px 14px;align-items:baseline;justify-content:space-between}
.top h2{font-size:16px;font-weight:650;overflow-wrap:anywhere}
.big{font-size:20px;font-weight:700;font-variant-numeric:tabular-nums}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(124px,1fr));gap:8px;margin-top:12px}
.stat{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:8px 10px}
.stat span{display:block;color:var(--muted);font-size:12px}
.stat b{font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.rows{margin-top:12px}
.row{position:relative;display:flex;gap:10px;justify-content:space-between;padding:7px 0;border-top:1px solid var(--line)}
.row>*{min-width:0}
.row .n{overflow-wrap:anywhere}
.row .v{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
.bar{height:5px;border-radius:3px;background:var(--line);margin-top:5px;overflow:hidden}
.bar i{display:block;height:100%;background:var(--accent)}
.up{color:var(--good)}.down{color:var(--bad)}
.chart{margin-top:12px}.chart svg{display:block;width:100%;height:120px}
.foot{margin-top:12px}
@media(max-width:420px){#robot{height:220px}#card{padding:12px}}
`;

export const GUIDE_BODY = `<div id="stage"><p id="bubble" role="status" hidden></p><div id="robot"><div id="drawn"></div></div></div><div id="card"></div>`;

// What the guide can show besides its own words. A server with no market or
// wallet tools leaves this out, so its view carries no code for them.
const FINANCE_NUMBERS = String.raw`// Numbers
function isNum(v){return typeof v==='number'&&isFinite(v)}
function money(v){
  if(!isNum(v))return 'Unknown';var a=Math.abs(v),s=v<0?'-$':'$';
  if(a>=1e12)return s+(a/1e12).toFixed(2)+'T';if(a>=1e9)return s+(a/1e9).toFixed(2)+'B';if(a>=1e6)return s+(a/1e6).toFixed(2)+'M';
  if(a>=1)return s+a.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  return a===0?'$0':s+a.toLocaleString('en-US',{maximumSignificantDigits:4});
}
function count(v){return isNum(v)?v.toLocaleString('en-US',{maximumFractionDigits:Math.abs(v)>=1?2:6}):'Unknown'}
function change(v){if(!isNum(v))return '<span>Unknown</span>';return '<b class="'+(v>0?'up':v<0?'down':'')+'">'+(v>0?'+':'')+v.toFixed(2)+'%</b>'}
function stat(k,v){return '<div class="stat"><span>'+esc(k)+'</span>'+(v.charAt(0)==='<'?v:'<b>'+esc(v)+'</b>')+'</div>'}
function short(a){a=String(a||'');return a.length>14?a.slice(0,4)+'…'+a.slice(-4):a}
function head(t,big){return '<div class="top"><h2>'+esc(t)+'</h2>'+(big?'<span class="big">'+esc(big)+'</span>':'')+'</div>'}
var NOTE='<p class="note foot">Information only, not financial advice.</p>';

`;

const FINANCE_CARDS = String.raw`,
  market:function(d){
    return head('Crypto market',money(d.market_cap_usd))+'<div class="grid">'+stat('24-hour change',change(d.market_cap_change_24h_pct))+stat('24-hour volume',money(d.volume_24h_usd))+
      (d.fear_greed&&isNum(d.fear_greed.value)?stat('Fear and greed',d.fear_greed.value+' of 100, '+(d.fear_greed.label||'')):'')+
      (d.dominance||[]).map(function(x){return stat(x.symbol+' share',isNum(x.share_pct)?x.share_pct.toFixed(1)+'%':'Unknown')}).join('')+'</div>'+NOTE;
  },
  coin:function(d){
    return head(d.name+(d.symbol?' ('+d.symbol+')':''),money(d.price_usd))+'<div class="grid">'+stat('24 hours',change(d.change_24h_pct))+stat('7 days',change(d.change_7d_pct))+
      (isNum(d.change_30d_pct)?stat('30 days',change(d.change_30d_pct)):'')+stat('Market value',money(d.market_cap_usd))+stat('24-hour volume',money(d.volume_24h_usd))+
      (isNum(d.all_time_high_usd)?stat('All-time high',money(d.all_time_high_usd)):'')+(isNum(d.rank)?stat('Rank','#'+d.rank):'')+'</div>'+NOTE;
  },
  chart:function(d){
    var p=(d.points||[]).map(function(x){return x.price_usd}).filter(isNum);if(p.length<2)return head(d.name||'Price',money(d.end_price_usd))+NOTE;
    var lo=Math.min.apply(null,p),hi=Math.max.apply(null,p),span=hi-lo||1,w=600,h=120;
    var pts=p.map(function(v,i){return (i*w/(p.length-1)).toFixed(1)+','+(h-6-(v-lo)/span*(h-12)).toFixed(1)}).join(' ');
    return head(d.name+', '+(d.days===1?'last day':d.days+' days'),money(d.end_price_usd))+
      '<div class="chart"><svg viewBox="0 0 '+w+' '+h+'" preserveAspectRatio="none" role="img" aria-label="Price line from '+esc(money(d.start_price_usd))+' to '+esc(money(d.end_price_usd))+'"><polyline points="'+pts+'" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg></div>'+
      '<div class="grid">'+stat('Change',change(d.change_pct))+stat('High',money(d.high_usd))+stat('Low',money(d.low_usd))+'</div>'+NOTE;
  },
  wallet:function(d){
    return head(d.name||short(d.address),money(d.total_usd))+'<p class="note">'+esc(d.blockchain||'')+(d.name?', '+esc(short(d.address)):'')+(d.balances_delayed?'. Balances may be a few hours old.':'')+'</p>'+
      ((d.holdings||[]).length?'<div class="rows">'+d.holdings.map(function(x){var s=isNum(x.share_pct)?x.share_pct:0;return '<div class="row"><div class="n" style="flex:1"><b>'+esc(x.symbol||'Token')+'</b> <span class="note">'+esc(count(x.amount))+'</span><div class="bar"><i style="width:'+Math.max(1,Math.min(100,s))+'%"></i></div></div><div class="v">'+esc(money(x.value_usd))+'<div class="note">'+s.toFixed(1)+'%</div></div></div>'}).join('')+'</div>':'<p class="empty">No holdings with a market price.</p>')+
      (d.unpriced_tokens>0?'<p class="note foot">'+esc(count(d.unpriced_tokens))+' more tokens have no reliable market price and are not shown.</p>':'')+NOTE;
  },
  payment:function(d){
    return head(d.status==='completed'?'Payment completed':'Payment failed')+'<p class="note">'+esc(d.date||'')+'</p>'+
      '<div class="rows">'+(d.transfers||[]).map(function(t){return '<div class="row"><div class="n">From '+esc(short(t.from))+'<br>To '+esc(short(t.to))+'</div><div class="v"><b>'+esc(count(t.amount))+' '+esc(t.asset||'tokens')+'</b></div></div>'}).join('')+'</div>'+
      (d.other_transfers>0?'<p class="note foot">'+esc(count(d.other_transfers))+' smaller transfers are not shown.</p>':'')+'<div class="grid">'+stat('Network fee',count(d.network_fee_sol)+' SOL')+'</div>';
  },
  safety:function(d){
    return head('Token safety check',{few:'Few warning signs',some:'Some warning signs',many:'Many warning signs'}[d.risk_signs]||'Not enough data')+'<p class="note">'+esc(short(d.address))+'</p>'+
      '<div class="rows">'+(d.checks||[]).map(function(c){var s=c.passed===true?['up','Passed']:c.passed===false?['down','Failed']:['','Unknown'];return '<div class="row"><span class="n">'+esc(c.check)+'</span><b class="v '+s[0]+'">'+s[1]+'</b></div>'}).join('')+'</div>'+
      '<div class="grid">'+stat('Liquidity',money(d.liquidity_usd))+'</div><p class="note foot">A clean result does not mean the token is safe to buy. Information only, not financial advice.</p>';
  }`;

const FINANCE_COIN = String.raw`  function coin(label,size,color){
    var c=document.createElement('canvas');c.width=c.height=160;var g=c.getContext('2d');
    g.fillStyle=color;g.fillRect(0,0,160,160);g.fillStyle='#ffffff';g.textAlign='center';g.textBaseline='middle';
    var text=String(label||'?').slice(0,6);g.font='700 '+(text.length>4?36:50)+'px system-ui,sans-serif';g.fillText(text,80,84);
    var t=new T.CanvasTexture(c);t.colorSpace=T.SRGBColorSpace;
    var side=new T.MeshStandardMaterial({color:color,roughness:.4,metalness:.3}),front=new T.MeshStandardMaterial({map:t,roughness:.45,metalness:.1});
    var m=new T.Mesh(new T.CylinderGeometry(size,size,size*.22,40),[side,front,front]);m.rotation.x=Math.PI/2;m.rotation.y=Math.PI/2;
    var holder=new T.Group();holder.add(m);return holder;
  }
`;

const FINANCE_ORBIT = String.raw`    var items=[];
    if(d.view==='wallet')items=(d.holdings||[]).slice(0,8).map(function(h){return [h.symbol,.13+.17*Math.sqrt(Math.max(0,h.share_pct||0)/100),'#4a3fd1']});
    else if(d.view==='market')items=(d.dominance||[]).slice(0,5).map(function(h){return [h.symbol,.14+.17*Math.sqrt(Math.max(0,h.share_pct||0)/100),'#4a3fd1']});
    else if(d.view==='coin'||d.view==='chart')items=[[d.symbol||d.name,.27,(isNum(d.change_24h_pct)?d.change_24h_pct:d.change_pct)<0?'#bf2a36':'#0b7a45']];
    items.forEach(function(x){orbit.add(coin(x[0],x[1],x[2]))});
`;

export const guideScript = ({ finance }) =>
	`var THREE_SRC=${JSON.stringify(THREE_SRC)};` +
	String.raw`
(function(){
var stage=document.getElementById('stage'),room=document.getElementById('robot'),bubble=document.getElementById('bubble'),card=document.getElementById('card'),drawn=document.getElementById('drawn');
var calm=!!(window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches);
var RING={grey:'#8a93a6',teal:'#2fb7a3',gold:'#e0a72e',violet:'#8a7bff'};
var face={mood:'neutral',open:0,blink:0},scene=null,view=null,spoken='',speakUntil=0,timer=null;

${finance ? FINANCE_NUMBERS : ''}var CARDS={
  speech:function(){return ''}${finance ? FINANCE_CARDS : ''}
};

// The face, shared by the 3D head and the drawn fallback.
var EYES={neutral:[1,0],happy:[.62,1],excited:[1.2,1],thinking:[.8,0],concerned:[.9,-.5],sad:[.75,-1]};
function paintFace(g,w,h){
  var e=EYES[face.mood]||EYES.neutral,ey=h*.42,size=w*.085,tall=size*1.5*e[0]*(1-face.blink);
  g.fillStyle='#0d1022';g.fillRect(0,0,w,h);
  g.fillStyle=g.strokeStyle='#7ff0e0';g.lineCap='round';
  [-1,1].forEach(function(s){
    var x=w/2+s*w*.18+(face.mood==='thinking'?w*.03:0);
    if(face.mood==='happy'&&face.blink<.3){g.lineWidth=w*.032;g.beginPath();g.arc(x,ey+size*.4,size,Math.PI*1.12,Math.PI*1.88);g.stroke()}
    else{g.beginPath();g.ellipse(x,ey,size,Math.max(size*.12,tall),0,0,Math.PI*2);g.fill()}
    if(e[1]<0){g.lineWidth=w*.022;g.beginPath();g.moveTo(x-s*size*1.1,ey-size*2.1);g.lineTo(x+s*size*1.1,ey-size*2.1-e[1]*-size*.7*-1);g.stroke()}
  });
  var my=h*.74,mw=w*.13;
  if(face.open>.06){g.beginPath();g.ellipse(w/2,my,mw*(.75+face.open*.2),h*.02+h*.09*face.open,0,0,Math.PI*2);g.fill()}
  else{g.lineWidth=w*.026;g.beginPath();g.moveTo(w/2-mw,my);g.quadraticCurveTo(w/2,my+e[1]*h*.1,w/2+mw,my);g.stroke()}
}
function drawFallback(){
  drawn.innerHTML='<svg viewBox="0 0 170 190" role="img" aria-label="The three.ws robot guide"><line x1="85" y1="10" x2="85" y2="30" stroke="#8d93ad" stroke-width="4"/><circle cx="85" cy="10" r="7" fill="#7ff0e0"/><rect x="28" y="28" width="114" height="88" rx="34" fill="#f3f4fb" stroke="#c5cae0" stroke-width="2"/><foreignObject x="40" y="42" width="90" height="60"><canvas xmlns="http://www.w3.org/1999/xhtml" id="face2" width="180" height="120" style="width:90px;height:60px;border-radius:18px"></canvas></foreignObject><rect x="50" y="122" width="70" height="56" rx="24" fill="#f3f4fb" stroke="#c5cae0" stroke-width="2"/><circle cx="85" cy="148" r="8" fill="#7ff0e0"/><rect x="26" y="126" width="16" height="42" rx="8" fill="#dfe2f0"/><rect x="128" y="126" width="16" height="42" rx="8" fill="#dfe2f0"/></svg>';
  var c=document.getElementById('face2');if(c)paintFace(c.getContext('2d'),c.width,c.height);
}

function buildScene(T){
  var renderer=new T.WebGLRenderer({antialias:true,alpha:true,powerPreference:'low-power'});
  renderer.setPixelRatio(Math.min(2,window.devicePixelRatio||1));
  var world=new T.Scene(),camera=new T.PerspectiveCamera(32,1,.1,50);
  world.add(new T.HemisphereLight('#ffffff','#8c88c9',2.2));
  var key=new T.DirectionalLight('#ffffff',2.4);key.position.set(2.5,4,4);world.add(key);
  var rim=new T.DirectionalLight('#7ff0e0',1.4);rim.position.set(-3,2,-3);world.add(rim);
  var shell=new T.MeshStandardMaterial({color:'#f3f4fb',roughness:.34,metalness:.12});
  var joint=new T.MeshStandardMaterial({color:'#666d8c',roughness:.5,metalness:.35});
  var glow=new T.MeshStandardMaterial({color:'#7ff0e0',emissive:'#41d8c4',emissiveIntensity:1.4});
  function mesh(geo,mat,x,y,z,parent){var m=new T.Mesh(geo,mat);m.position.set(x,y,z);parent.add(m);return m}
  var robot=new T.Group();world.add(robot);
  var headG=new T.Group();headG.position.y=.86;robot.add(headG);
  mesh(new T.SphereGeometry(.62,48,32),shell,0,0,0,headG).scale.set(1.08,.82,.9);
  [-1,1].forEach(function(s){var ear=mesh(new T.CylinderGeometry(.15,.15,.12,28),joint,s*.67,0,0,headG);ear.rotation.z=Math.PI/2});
  mesh(new T.CylinderGeometry(.022,.03,.22,12),joint,0,.6,0,headG);
  var tip=mesh(new T.SphereGeometry(.065,20,16),glow,0,.74,0,headG);
  var faceCanvas=document.createElement('canvas');faceCanvas.width=384;faceCanvas.height=256;
  var ctx=faceCanvas.getContext('2d'),tex=new T.CanvasTexture(faceCanvas);tex.colorSpace=T.SRGBColorSpace;
  // The face is a slightly larger patch of the head's own curve, so it sits flush.
  var plate=new T.Mesh(new T.SphereGeometry(.635,40,24,Math.PI/2-.82,1.64,Math.PI/2-.58,1.16),new T.MeshBasicMaterial({map:tex,toneMapped:false}));
  plate.scale.set(1.08,.82,.9);plate.rotation.y=-Math.PI/2+Math.PI/2;headG.add(plate);
  mesh(new T.CylinderGeometry(.13,.17,.14,24),joint,0,.31,0,robot);
  mesh(new T.CapsuleGeometry(.36,.24,12,32),shell,0,-.1,0,robot).scale.set(1,1,.82);
  mesh(new T.SphereGeometry(.085,24,16),glow,0,-.02,.29,robot).scale.z=.4;
  var arms=[-1,1].map(function(s){var g=new T.Group();g.position.set(s*.45,.12,0);robot.add(g);mesh(new T.SphereGeometry(.095,20,16),joint,0,0,0,g);mesh(new T.CapsuleGeometry(.075,.26,8,18),shell,s*.05,-.26,0,g);mesh(new T.SphereGeometry(.095,20,16),joint,s*.06,-.49,0,g);g.rotation.z=s*.22;return g});
  var ringMat=new T.MeshStandardMaterial({color:RING.grey,emissive:RING.grey,emissiveIntensity:.7,transparent:true,opacity:.9});
  var ring=mesh(new T.TorusGeometry(.74,.022,14,96),ringMat,0,-.72,0,world);ring.rotation.x=Math.PI/2;
  var orbit=new T.Group();orbit.position.y=.02;orbit.rotation.x=.16;world.add(orbit);
  renderer.domElement.setAttribute('role','img');renderer.domElement.setAttribute('aria-label','The three.ws robot guide');room.insertBefore(renderer.domElement,room.firstChild);
${finance ? FINANCE_COIN : ''}  function clear(){while(orbit.children.length){var h=orbit.children[0];orbit.remove(h);h.traverse(function(o){if(o.geometry)o.geometry.dispose();if(o.material)[].concat(o.material).forEach(function(x){if(x.map)x.map.dispose();x.dispose()})})}}
  function resize(){var w=room.clientWidth||320,h=room.clientHeight||250;renderer.setSize(w,h,false);camera.aspect=w/h;var wide=Math.max(1,1.25/camera.aspect);camera.position.set(0,.5,5.5*wide);camera.lookAt(0,.36,0);camera.updateProjectionMatrix()}
  if(window.ResizeObserver)new ResizeObserver(function(){resize();frame(performance.now(),true)}).observe(room);
  resize();
  var visible=true;if(window.IntersectionObserver)new IntersectionObserver(function(x){visible=x[0].isIntersecting;if(visible)start()}).observe(room);
  document.addEventListener('visibilitychange',function(){if(!document.hidden)start()});
  var running=false,nextBlink=1800;
  function frame(now,once){
    var t=now/1000,talking=now<speakUntil;
    face.open=talking?(calm?.45:Math.abs(Math.sin(t*9)*.6+Math.sin(t*15.7)*.4)):0;
    if(!calm){if(now>nextBlink+150)nextBlink=now+2200+Math.random()*2600;face.blink=now>nextBlink?1-Math.abs((now-nextBlink)/75-1):0}
    paintFace(ctx,faceCanvas.width,faceCanvas.height);tex.needsUpdate=true;
    if(!calm){
      robot.position.y=Math.sin(t*1.7)*.035;headG.rotation.y=Math.sin(t*.7)*.16;headG.rotation.x=(face.mood==='sad'||face.mood==='concerned'?.1:0)+(talking?Math.sin(t*6)*.025:0);headG.rotation.z=face.mood==='thinking'?.12:Math.sin(t*.9)*.02;
      var lift=face.mood==='excited'?1.7:talking?.5:0;
      arms[0].rotation.z=-.22-lift*.5+Math.sin(t*(face.mood==='excited'?9:3))*.1*(talking||lift>1?1:.35);
      arms[1].rotation.z=.22+lift+Math.sin(t*(face.mood==='excited'?10:3.6))*.16*(talking||lift>1?1:.25);
      tip.scale.setScalar(talking?1.15+Math.sin(t*12)*.15:1);ring.rotation.z=t*.3;
    }
    var n=orbit.children.length;
    orbit.children.forEach(function(h,i){var a=(calm?.6:t*.35)+i*Math.PI*2/n;h.position.set(Math.cos(a)*1.32,Math.sin(a*2+i)*.1,Math.sin(a)*1.05);h.rotation.y=calm?0:Math.sin(a)*.35});
    renderer.render(world,camera);
    if(once)return;
    if(visible&&!document.hidden&&(!calm||talking))requestAnimationFrame(frame);else running=false;
  }
  function start(){if(running)return;running=true;requestAnimationFrame(frame)}
  return {set:function(d){
    clear();var hex=RING[d.ring]||(d.view==='speech'?RING.violet:RING.teal);ringMat.color.set(hex);ringMat.emissive.set(hex);
${finance ? FINANCE_ORBIT : ''}    frame(performance.now(),true);start();
  }};
}

function say(g){
  var line=g&&typeof g.line==='string'?g.line:'';
  face.mood=EYES[g&&g.mood]?g.mood:'neutral';clearInterval(timer);
  bubble.hidden=!line;if(!line){spoken='';return}
  if(line===spoken){bubble.textContent=line;return}
  spoken=line;var ms=Math.min(9000,900+line.length*42);speakUntil=performance.now()+ms;
  if(calm){bubble.textContent=line;return}
  // The whole line is in the page at once, so the layout never moves and a
  // screen reader gets it immediately; the words then appear as the mouth moves.
  var words=line.split(' '),i=0;
  bubble.innerHTML=words.map(function(w){return '<i>'+esc(w)+'</i>'}).join(' ');
  var marks=bubble.querySelectorAll('i');
  function add(){if(i<marks.length)marks[i++].className='on';else clearInterval(timer)}
  add();timer=setInterval(add,Math.max(40,ms/words.length));
}

window.renderView=function(d){
  if(!d){stage.hidden=!view;card.innerHTML=view?card.innerHTML:'<p class="empty">Waiting for a result.</p>';return}
  view=d;stage.hidden=false;
  var make=Object.prototype.hasOwnProperty.call(CARDS,d.view)?CARDS[d.view]:null;
  card.innerHTML=make?make(d):'';card.hidden=!card.innerHTML;
  say(d.guide);
  if(scene)scene.set(d);else drawFallback();
};
drawFallback();
import(THREE_SRC).then(function(T){scene=buildScene(T);drawn.hidden=true;if(view)scene.set(view)}).catch(function(){drawn.hidden=false;drawFallback()});
})();
`;

// ── one 3D model ─────────────────────────────────────────────────────────────

export const MODEL_CSS = String.raw`
#stage{position:relative;height:360px;background:radial-gradient(120% 120% at 50% 0%,var(--stage1) 0%,var(--stage2) 75%)}
model-viewer{width:100%;height:100%;--poster-color:transparent;--progress-bar-color:#4a3fd1;background:transparent}
#say{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:24px;text-align:center;color:var(--muted);pointer-events:none}
#bar{display:flex;flex-wrap:wrap;gap:10px 16px;align-items:center;justify-content:space-between;padding:12px 16px}
#bar h2{font-size:16px;font-weight:650}
@media(max-width:420px){#stage{height:300px}}
`;

export const MODEL_BODY = `<div id="stage"><model-viewer id="mv" camera-controls auto-rotate shadow-intensity="1" touch-action="pan-y" interaction-prompt="none" alt="3D model"><div slot="progress-bar"></div></model-viewer><p id="say" role="status">Waiting for a model.</p></div><div id="bar" hidden><div><h2 id="name"></h2><p class="note" id="about"></p></div><a class="btn" id="get" data-open href="#" target="_blank" rel="noopener">Download model</a></div>`;

export const MODEL_JS = String.raw`
(function(){
var mv=document.getElementById('mv'),say=document.getElementById('say'),bar=document.getElementById('bar');
function https(u){return typeof u==='string'&&/^https:\/\//.test(u)?u:null}
function tell(t){say.textContent=t;say.hidden=!t}
if(window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches)mv.removeAttribute('auto-rotate');
mv.addEventListener('load',function(){tell('')});
mv.addEventListener('error',function(){tell('The preview could not load here. You can still download the model.')});
window.renderView=function(d){
  var url=d&&https(d.model_url);if(!url)return;
  document.getElementById('name').textContent=d.title||'3D model';
  document.getElementById('about').textContent=[typeof d.size_mb==='number'?d.size_mb+' MB':'',d.license==='CC0'?'public domain (CC0)':''].filter(Boolean).join(', ');
  document.getElementById('get').href=url;
  bar.hidden=false;mv.alt='3D model: '+(d.title||'');
  if(mv.getAttribute('src')!==url){tell('Loading the model…');mv.setAttribute('src',url)}
};
})();
`;

export const WIDGETS = {
	guide: {
		uri: 'ui://widget/three-ws-guide-1.html',
		name: 'three-ws-guide',
		title: '3D guide',
		description: 'A 3D robot that presents the result and a card with the figures. The card already shows every figure, so a reply can be short.',
		html: page({ title: '3D guide', css: GUIDE_CSS, body: GUIDE_BODY, script: guideScript({ finance: true }) }),
		connect: () => [],
	},
	model: {
		uri: 'ui://widget/three-ws-model-1.html',
		name: 'three-ws-model',
		title: '3D model',
		description: 'One 3D model that can be turned, zoomed and downloaded.',
		html: page({ title: '3D model', css: MODEL_CSS, body: MODEL_BODY, script: MODEL_JS, head: `<script type="module" src="${MODEL_VIEWER_SRC}"></script>` }),
		connect: () => [env.APP_ORIGIN, MODEL_VIEWER_CDN_ORIGIN],
	},
};

/** Resource metadata, in the standard form and the older aliases ChatGPT reads. */
export function widgetMeta(w) {
	const connect = w.connect();
	const assets = [...new Set([MODEL_VIEWER_CDN_ORIGIN, ...connect])];
	return {
		ui: { prefersBorder: true, domain: env.APP_ORIGIN, csp: { connectDomains: connect, resourceDomains: assets } },
		'openai/widgetDescription': w.description,
		'openai/widgetPrefersBorder': true,
		'openai/widgetDomain': env.APP_ORIGIN,
		'openai/widgetCSP': { connect_domains: connect, resource_domains: assets, redirect_domains: [env.APP_ORIGIN] },
	};
}
