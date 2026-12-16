// The two views of the 3D library server, for hosts that follow the MCP Apps
// standard. They are the plugin's views (../_mcp-plugin/widgets.js) without the
// market and wallet cards, styled with the host's own colours and fonts.
//
// Claude gives each server its own origin and refuses a view that names another
// one: the first 32 characters of the SHA-256 of the exact address people
// connect to. Change the address and every view stops rendering until this
// follows, which is why it is computed and never typed.

import { createHash } from 'node:crypto';

import { env } from '../_lib/env.js';
import { MODEL_VIEWER_CDN_ORIGIN, MODEL_VIEWER_SRC } from '../_lib/model-viewer-cdn.js';
import { GUIDE_BODY, GUIDE_CSS, MODEL_BODY, MODEL_CSS, MODEL_JS, guideScript, page } from '../_mcp-plugin/widgets.js';

export const SERVER_PATH = '/api/mcp-3d-library';
const HOST_FONTS = 'https://assets.claude.ai';

export const viewDomain = (serverUrl) => `${createHash('sha256').update(serverUrl).digest('hex').slice(0, 32)}.claudemcpcontent.com`;

const HOST_CSS = String.raw`
:root,:root[data-theme=dark]{--bg:var(--color-background-primary,light-dark(#fff,#30302e));--card:var(--color-background-secondary,light-dark(#f5f4ed,#262624));--fg:var(--color-text-primary,light-dark(#141413,#faf9f5));--muted:var(--color-text-secondary,light-dark(#3d3d3a,#c2c0b6));--line:var(--color-border-tertiary,light-dark(#dfe3ea,#4a4a47))}
:root[data-theme=light]{color-scheme:light}
:root[data-theme=dark]{color-scheme:dark}
body{font-family:var(--font-sans,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif)}
.btn{display:inline-flex;align-items:center;min-height:44px;border-radius:var(--border-radius-lg,10px)}
`;

// The shared bridge applies the theme. This adds the host's style variables, its
// font and the room it asks us to leave at the edges.
const HOST_JS = String.raw`
(function(){
  function apply(c){
    if(!c)return;var s=c.styles||{},v=s.variables||{},i=c.safeAreaInsets;
    Object.keys(v).forEach(function(k){if(k.slice(0,2)==='--'&&v[k])document.documentElement.style.setProperty(k,v[k])});
    if(s.css&&s.css.fonts&&!document.getElementById('host-fonts')){var f=document.createElement('style');f.id='host-fonts';f.textContent=s.css.fonts;document.head.appendChild(f)}
    if(i)document.body.style.padding=['top','right','bottom','left'].map(function(k){return (Number(i[k])||0)+'px'}).join(' ');
  }
  window.addEventListener('message',function(e){
    var m=e.data;if(e.source!==window.parent||!m||m.jsonrpc!=='2.0')return;
    if(m.result&&m.result.hostContext)apply(m.result.hostContext);
    else if(m.method==='ui/notifications/host-context-changed')apply(m.params);
  });
})();
`;

// With createImageBitmap, three.js fetches each texture from a blob: address,
// which a strict connect-src refuses and the model turns plain white. Without
// it, three.js uses an ordinary image, which the same policy allows.
const IMAGE_TEXTURES = '<script>window.createImageBitmap=undefined</script>';
const COLOR_SCHEME = '<meta name="color-scheme" content="light dark">';

export const WIDGETS = {
	guide: {
		uri: 'ui://widget/three-ws-library-guide-1.html',
		name: 'three-ws-library-guide',
		title: '3D guide',
		description: 'A 3D robot that says a line in a speech bubble.',
		html: page({ title: '3D guide', css: GUIDE_CSS + HOST_CSS, body: GUIDE_BODY, script: HOST_JS + guideScript({ finance: false }), head: COLOR_SCHEME }),
		connect: () => [],
	},
	model: {
		uri: 'ui://widget/three-ws-library-model-1.html',
		name: 'three-ws-library-model',
		title: '3D model',
		description: 'One 3D model that can be turned, zoomed and downloaded.',
		html: page({
			title: '3D model',
			css: MODEL_CSS + HOST_CSS,
			body: MODEL_BODY,
			script: HOST_JS + MODEL_JS,
			head: `${COLOR_SCHEME}${IMAGE_TEXTURES}<script type="module" src="${MODEL_VIEWER_SRC}"></script>`,
		}),
		connect: () => [env.APP_ORIGIN],
	},
};

export function widgetMeta(w) {
	return {
		ui: {
			prefersBorder: true,
			domain: viewDomain(env.APP_ORIGIN + SERVER_PATH),
			csp: { connectDomains: w.connect(), resourceDomains: [MODEL_VIEWER_CDN_ORIGIN, env.APP_ORIGIN, HOST_FONTS] },
		},
	};
}
