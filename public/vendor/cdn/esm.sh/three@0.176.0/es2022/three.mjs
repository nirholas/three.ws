/* esm.sh - three@0.176.0 */
import{Matrix3 as Fe,Vector2 as ft,Color as Ke,mergeUniforms as lt,Vector3 as ze,CubeUVReflectionMapping as mn,Mesh as xt,BoxGeometry as cr,ShaderMaterial as It,BackSide as mt,cloneUniforms as oi,Euler as fr,Matrix4 as Vt,ColorManagement as tt,SRGBTransfer as Ye,PlaneGeometry as dr,FrontSide as Zt,getUnlitUniformColorSpace as ur,IntType as pr,HalfFloatType as _n,UnsignedByteType as yt,FloatType as Dt,RGBAFormat as Tt,Plane as Br,EquirectangularReflectionMapping as yn,EquirectangularRefractionMapping as Nn,WebGLCubeRenderTarget as Gr,CubeReflectionMapping as Qt,CubeRefractionMapping as kt,OrthographicCamera as Hr,PerspectiveCamera as sn,NoToneMapping as At,MeshBasicMaterial as Vr,NoBlending as wt,WebGLRenderTarget as zt,BufferGeometry as hr,BufferAttribute as ln,LinearSRGBColorSpace as vn,LinearFilter as Bt,warnOnce as cn,Uint32BufferAttribute as kr,Uint16BufferAttribute as zr,arrayNeedsUint32 as Wr,Vector4 as ct,DataArrayTexture as mr,CubeTexture as Xr,Data3DTexture as Yr,LessEqualCompare as _r,DepthTexture as vr,Texture as gr,GLSL3 as si,PCFShadowMap as Sr,PCFSoftShadowMap as qr,VSMShadowMap as Et,CustomToneMapping as Kr,NeutralToneMapping as $r,AgXToneMapping as Zr,ACESFilmicToneMapping as Qr,CineonToneMapping as Jr,ReinhardToneMapping as jr,LinearToneMapping as ea,LinearTransfer as Er,AddOperation as ta,MixOperation as na,MultiplyOperation as ia,UniformsUtils as ra,DoubleSide as Mt,NormalBlending as fn,TangentSpaceNormalMap as aa,ObjectSpaceNormalMap as oa,Layers as sa,Frustum as Mr,MeshDepthMaterial as la,RGBADepthPacking as ca,MeshDistanceMaterial as fa,NearestFilter as $t,LessEqualDepth as dn,ReverseSubtractEquation as da,SubtractEquation as ua,AddEquation as Yt,OneMinusConstantAlphaFactor as pa,ConstantAlphaFactor as ha,OneMinusConstantColorFactor as ma,ConstantColorFactor as _a,OneMinusDstAlphaFactor as va,OneMinusDstColorFactor as ga,OneMinusSrcAlphaFactor as Sa,OneMinusSrcColorFactor as Ea,DstAlphaFactor as Ma,DstColorFactor as Ta,SrcAlphaSaturateFactor as xa,SrcAlphaFactor as Aa,SrcColorFactor as Ra,OneFactor as Ca,ZeroFactor as ba,NotEqualDepth as On,GreaterDepth as Fn,GreaterEqualDepth as Bn,EqualDepth as Gn,LessDepth as Hn,AlwaysDepth as Vn,NeverDepth as kn,CullFaceNone as Pa,CullFaceBack as li,CullFaceFront as La,CustomBlending as Ua,MultiplyBlending as ci,SubtractiveBlending as fi,AdditiveBlending as di,MinEquation as Da,MaxEquation as wa,MirroredRepeatWrapping as Ia,ClampToEdgeWrapping as ya,RepeatWrapping as Na,LinearMipmapLinearFilter as qt,LinearMipmapNearestFilter as Mn,NearestMipmapLinearFilter as nn,NearestMipmapNearestFilter as Oa,NotEqualCompare as Fa,GreaterCompare as Ba,GreaterEqualCompare as Ga,EqualCompare as Ha,LessCompare as Va,AlwaysCompare as ka,NeverCompare as za,NoColorSpace as Ft,DepthStencilFormat as un,getByteLength as ui,DepthFormat as Qn,UnsignedIntType as Jt,UnsignedInt248Type as jt,UnsignedShortType as pn,createElementNS as Wa,UnsignedShort4444Type as Tr,UnsignedShort5551Type as xr,UnsignedInt5999Type as Xa,ByteType as Ya,ShortType as qa,AlphaFormat as Ka,RGBFormat as $a,RedFormat as Za,RedIntegerFormat as Ar,RGFormat as Qa,RGIntegerFormat as Rr,RGBAIntegerFormat as Cr,RGB_S3TC_DXT1_Format as Tn,RGBA_S3TC_DXT1_Format as xn,RGBA_S3TC_DXT3_Format as An,RGBA_S3TC_DXT5_Format as Rn,RGB_PVRTC_4BPPV1_Format as pi,RGB_PVRTC_2BPPV1_Format as hi,RGBA_PVRTC_4BPPV1_Format as mi,RGBA_PVRTC_2BPPV1_Format as _i,RGB_ETC1_Format as vi,RGB_ETC2_Format as gi,RGBA_ETC2_EAC_Format as Si,RGBA_ASTC_4x4_Format as Ei,RGBA_ASTC_5x4_Format as Mi,RGBA_ASTC_5x5_Format as Ti,RGBA_ASTC_6x5_Format as xi,RGBA_ASTC_6x6_Format as Ai,RGBA_ASTC_8x5_Format as Ri,RGBA_ASTC_8x6_Format as Ci,RGBA_ASTC_8x8_Format as bi,RGBA_ASTC_10x5_Format as Pi,RGBA_ASTC_10x6_Format as Li,RGBA_ASTC_10x8_Format as Ui,RGBA_ASTC_10x10_Format as Di,RGBA_ASTC_12x10_Format as wi,RGBA_ASTC_12x12_Format as Ii,RGBA_BPTC_Format as Cn,RGB_BPTC_SIGNED_Format as yi,RGB_BPTC_UNSIGNED_Format as Ni,RED_RGTC1_Format as Ja,SIGNED_RED_RGTC1_Format as Oi,RED_GREEN_RGTC2_Format as Fi,SIGNED_RED_GREEN_RGTC2_Format as Bi,EventDispatcher as ja,ArrayCamera as eo,WebXRController as bn,RAD2DEG as to,createCanvasElement as no,SRGBColorSpace as io,REVISION as ro,toNormalizedProjectionMatrix as ao,toReversedProjectionMatrix as oo,probeAsync as so,WebGLCoordinateSystem as lo}from"/vendor/cdn/esm.sh/three@0.176.0/es2022/build/three.core.mjs";import{AdditiveAnimationBlendMode as kf,AlwaysStencilFunc as zf,AmbientLight as Wf,AnimationAction as Xf,AnimationClip as Yf,AnimationLoader as qf,AnimationMixer as Kf,AnimationObjectGroup as $f,AnimationUtils as Zf,ArcCurve as Qf,ArrowHelper as Jf,AttachedBindMode as jf,Audio as ed,AudioAnalyser as td,AudioContext as nd,AudioListener as id,AudioLoader as rd,AxesHelper as ad,BasicDepthPacking as od,BasicShadowMap as sd,BatchedMesh as ld,Bone as cd,BooleanKeyframeTrack as fd,Box2 as dd,Box3 as ud,Box3Helper as pd,BoxHelper as hd,BufferGeometryLoader as md,Cache as _d,Camera as vd,CameraHelper as gd,CanvasTexture as Sd,CapsuleGeometry as Ed,CatmullRomCurve3 as Md,CircleGeometry as Td,Clock as xd,ColorKeyframeTrack as Ad,CompressedArrayTexture as Rd,CompressedCubeTexture as Cd,CompressedTexture as bd,CompressedTextureLoader as Pd,ConeGeometry as Ld,Controls as Ud,CubeCamera as Dd,CubeTextureLoader as wd,CubicBezierCurve as Id,CubicBezierCurve3 as yd,CubicInterpolant as Nd,CullFaceFrontBack as Od,Curve as Fd,CurvePath as Bd,CylinderGeometry as Gd,Cylindrical as Hd,DataTexture as Vd,DataTextureLoader as kd,DataUtils as zd,DecrementStencilOp as Wd,DecrementWrapStencilOp as Xd,DefaultLoadingManager as Yd,DepthArrayTexture as qd,DetachedBindMode as Kd,DirectionalLight as $d,DirectionalLightHelper as Zd,DiscreteInterpolant as Qd,DodecahedronGeometry as Jd,DynamicCopyUsage as jd,DynamicDrawUsage as eu,DynamicReadUsage as tu,EdgesGeometry as nu,EllipseCurve as iu,EqualStencilFunc as ru,ExtrudeGeometry as au,FileLoader as ou,Float16BufferAttribute as su,Float32BufferAttribute as lu,Fog as cu,FogExp2 as fu,FramebufferTexture as du,FrustumArray as uu,GLBufferAttribute as pu,GLSL1 as hu,GreaterEqualStencilFunc as mu,GreaterStencilFunc as _u,GridHelper as vu,Group as gu,HemisphereLight as Su,HemisphereLightHelper as Eu,IcosahedronGeometry as Mu,ImageBitmapLoader as Tu,ImageLoader as xu,ImageUtils as Au,IncrementStencilOp as Ru,IncrementWrapStencilOp as Cu,InstancedBufferAttribute as bu,InstancedBufferGeometry as Pu,InstancedInterleavedBuffer as Lu,InstancedMesh as Uu,Int16BufferAttribute as Du,Int32BufferAttribute as wu,Int8BufferAttribute as Iu,InterleavedBuffer as yu,InterleavedBufferAttribute as Nu,Interpolant as Ou,InterpolateDiscrete as Fu,InterpolateLinear as Bu,InterpolateSmooth as Gu,InterpolationSamplingMode as Hu,InterpolationSamplingType as Vu,InvertStencilOp as ku,KeepStencilOp as zu,KeyframeTrack as Wu,LOD as Xu,LatheGeometry as Yu,LessEqualStencilFunc as qu,LessStencilFunc as Ku,Light as $u,LightProbe as Zu,Line as Qu,Line3 as Ju,LineBasicMaterial as ju,LineCurve as ep,LineCurve3 as tp,LineDashedMaterial as np,LineLoop as ip,LineSegments as rp,LinearInterpolant as ap,LinearMipMapLinearFilter as op,LinearMipMapNearestFilter as sp,Loader as lp,LoaderUtils as cp,LoadingManager as fp,LoopOnce as dp,LoopPingPong as up,LoopRepeat as pp,MOUSE as hp,Material as mp,MaterialLoader as _p,MathUtils as vp,Matrix2 as gp,MeshLambertMaterial as Sp,MeshMatcapMaterial as Ep,MeshNormalMaterial as Mp,MeshPhongMaterial as Tp,MeshPhysicalMaterial as xp,MeshStandardMaterial as Ap,MeshToonMaterial as Rp,NearestMipMapLinearFilter as Cp,NearestMipMapNearestFilter as bp,NeverStencilFunc as Pp,NormalAnimationBlendMode as Lp,NotEqualStencilFunc as Up,NumberKeyframeTrack as Dp,Object3D as wp,ObjectLoader as Ip,OctahedronGeometry as yp,Path as Np,PlaneHelper as Op,PointLight as Fp,PointLightHelper as Bp,Points as Gp,PointsMaterial as Hp,PolarGridHelper as Vp,PolyhedronGeometry as kp,PositionalAudio as zp,PropertyBinding as Wp,PropertyMixer as Xp,QuadraticBezierCurve as Yp,QuadraticBezierCurve3 as qp,Quaternion as Kp,QuaternionKeyframeTrack as $p,QuaternionLinearInterpolant as Zp,RGBDepthPacking as Qp,RGBIntegerFormat as Jp,RGDepthPacking as jp,RawShaderMaterial as eh,Ray as th,Raycaster as nh,RectAreaLight as ih,RenderTarget as rh,RenderTarget3D as ah,RenderTargetArray as oh,ReplaceStencilOp as sh,RingGeometry as lh,Scene as ch,ShadowMaterial as fh,Shape as dh,ShapeGeometry as uh,ShapePath as ph,ShapeUtils as hh,Skeleton as mh,SkeletonHelper as _h,SkinnedMesh as vh,Source as gh,Sphere as Sh,SphereGeometry as Eh,Spherical as Mh,SphericalHarmonics3 as Th,SplineCurve as xh,SpotLight as Ah,SpotLightHelper as Rh,Sprite as Ch,SpriteMaterial as bh,StaticCopyUsage as Ph,StaticDrawUsage as Lh,StaticReadUsage as Uh,StereoCamera as Dh,StreamCopyUsage as wh,StreamDrawUsage as Ih,StreamReadUsage as yh,StringKeyframeTrack as Nh,TOUCH as Oh,TetrahedronGeometry as Fh,TextureLoader as Bh,TextureUtils as Gh,TimestampQuery as Hh,TorusGeometry as Vh,TorusKnotGeometry as kh,Triangle as zh,TriangleFanDrawMode as Wh,TriangleStripDrawMode as Xh,TrianglesDrawMode as Yh,TubeGeometry as qh,UVMapping as Kh,Uint8BufferAttribute as $h,Uint8ClampedBufferAttribute as Zh,Uniform as Qh,UniformsGroup as Jh,VectorKeyframeTrack as jh,VideoFrameTexture as em,VideoTexture as tm,WebGL3DRenderTarget as nm,WebGLArrayRenderTarget as im,WebGPUCoordinateSystem as rm,WireframeGeometry as am,WrapAroundEnding as om,ZeroCurvatureEnding as sm,ZeroSlopeEnding as lm,ZeroStencilOp as cm}from"/vendor/cdn/esm.sh/three@0.176.0/es2022/build/three.core.mjs";function br(){let e=null,n=!1,t=null,i=null;function l(o,h){t(o,h),i=e.requestAnimationFrame(l)}return{start:function(){n!==!0&&t!==null&&(i=e.requestAnimationFrame(l),n=!0)},stop:function(){e.cancelAnimationFrame(i),n=!1},setAnimationLoop:function(o){t=o},setContext:function(o){e=o}}}function co(e){let n=new WeakMap;function t(u,C){let M=u.array,D=u.usage,T=M.byteLength,g=e.createBuffer();e.bindBuffer(C,g),e.bufferData(C,M,D),u.onUploadCallback();let A;if(M instanceof Float32Array)A=e.FLOAT;else if(M instanceof Uint16Array)u.isFloat16BufferAttribute?A=e.HALF_FLOAT:A=e.UNSIGNED_SHORT;else if(M instanceof Int16Array)A=e.SHORT;else if(M instanceof Uint32Array)A=e.UNSIGNED_INT;else if(M instanceof Int32Array)A=e.INT;else if(M instanceof Int8Array)A=e.BYTE;else if(M instanceof Uint8Array)A=e.UNSIGNED_BYTE;else if(M instanceof Uint8ClampedArray)A=e.UNSIGNED_BYTE;else throw new Error("THREE.WebGLAttributes: Unsupported buffer data format: "+M);return{buffer:g,type:A,bytesPerElement:M.BYTES_PER_ELEMENT,version:u.version,size:T}}function i(u,C,M){let D=C.array,T=C.updateRanges;if(e.bindBuffer(M,u),T.length===0)e.bufferSubData(M,0,D);else{T.sort((A,O)=>A.start-O.start);let g=0;for(let A=1;A<T.length;A++){let O=T[g],L=T[A];L.start<=O.start+O.count+1?O.count=Math.max(O.count,L.start+L.count-O.start):(++g,T[g]=L)}T.length=g+1;for(let A=0,O=T.length;A<O;A++){let L=T[A];e.bufferSubData(M,L.start*D.BYTES_PER_ELEMENT,D,L.start,L.count)}C.clearUpdateRanges()}C.onUploadCallback()}function l(u){return u.isInterleavedBufferAttribute&&(u=u.data),n.get(u)}function o(u){u.isInterleavedBufferAttribute&&(u=u.data);let C=n.get(u);C&&(e.deleteBuffer(C.buffer),n.delete(u))}function h(u,C){if(u.isInterleavedBufferAttribute&&(u=u.data),u.isGLBufferAttribute){let D=n.get(u);(!D||D.version<u.version)&&n.set(u,{buffer:u.buffer,type:u.type,bytesPerElement:u.elementSize,version:u.version});return}let M=n.get(u);if(M===void 0)n.set(u,t(u,C));else if(M.version<u.version){if(M.size!==u.array.byteLength)throw new Error("THREE.WebGLAttributes: The size of the buffer attribute's array buffer does not match the original size. Resizing buffer attributes is not supported.");i(M.buffer,u,C),M.version=u.version}}return{get:l,remove:o,update:h}}var fo=`#ifdef USE_ALPHAHASH
	if ( diffuseColor.a < getAlphaHashThreshold( vPosition ) ) discard;
#endif`,uo=`#ifdef USE_ALPHAHASH
	const float ALPHA_HASH_SCALE = 0.05;
	float hash2D( vec2 value ) {
		return fract( 1.0e4 * sin( 17.0 * value.x + 0.1 * value.y ) * ( 0.1 + abs( sin( 13.0 * value.y + value.x ) ) ) );
	}
	float hash3D( vec3 value ) {
		return hash2D( vec2( hash2D( value.xy ), value.z ) );
	}
	float getAlphaHashThreshold( vec3 position ) {
		float maxDeriv = max(
			length( dFdx( position.xyz ) ),
			length( dFdy( position.xyz ) )
		);
		float pixScale = 1.0 / ( ALPHA_HASH_SCALE * maxDeriv );
		vec2 pixScales = vec2(
			exp2( floor( log2( pixScale ) ) ),
			exp2( ceil( log2( pixScale ) ) )
		);
		vec2 alpha = vec2(
			hash3D( floor( pixScales.x * position.xyz ) ),
			hash3D( floor( pixScales.y * position.xyz ) )
		);
		float lerpFactor = fract( log2( pixScale ) );
		float x = ( 1.0 - lerpFactor ) * alpha.x + lerpFactor * alpha.y;
		float a = min( lerpFactor, 1.0 - lerpFactor );
		vec3 cases = vec3(
			x * x / ( 2.0 * a * ( 1.0 - a ) ),
			( x - 0.5 * a ) / ( 1.0 - a ),
			1.0 - ( ( 1.0 - x ) * ( 1.0 - x ) / ( 2.0 * a * ( 1.0 - a ) ) )
		);
		float threshold = ( x < ( 1.0 - a ) )
			? ( ( x < a ) ? cases.x : cases.y )
			: cases.z;
		return clamp( threshold , 1.0e-6, 1.0 );
	}
#endif`,po=`#ifdef USE_ALPHAMAP
	diffuseColor.a *= texture2D( alphaMap, vAlphaMapUv ).g;
#endif`,ho=`#ifdef USE_ALPHAMAP
	uniform sampler2D alphaMap;
#endif`,mo=`#ifdef USE_ALPHATEST
	#ifdef ALPHA_TO_COVERAGE
	diffuseColor.a = smoothstep( alphaTest, alphaTest + fwidth( diffuseColor.a ), diffuseColor.a );
	if ( diffuseColor.a == 0.0 ) discard;
	#else
	if ( diffuseColor.a < alphaTest ) discard;
	#endif
#endif`,_o=`#ifdef USE_ALPHATEST
	uniform float alphaTest;
#endif`,vo=`#ifdef USE_AOMAP
	float ambientOcclusion = ( texture2D( aoMap, vAoMapUv ).r - 1.0 ) * aoMapIntensity + 1.0;
	reflectedLight.indirectDiffuse *= ambientOcclusion;
	#if defined( USE_CLEARCOAT ) 
		clearcoatSpecularIndirect *= ambientOcclusion;
	#endif
	#if defined( USE_SHEEN ) 
		sheenSpecularIndirect *= ambientOcclusion;
	#endif
	#if defined( USE_ENVMAP ) && defined( STANDARD )
		float dotNV = saturate( dot( geometryNormal, geometryViewDir ) );
		reflectedLight.indirectSpecular *= computeSpecularOcclusion( dotNV, ambientOcclusion, material.roughness );
	#endif
#endif`,go=`#ifdef USE_AOMAP
	uniform sampler2D aoMap;
	uniform float aoMapIntensity;
#endif`,So=`#ifdef USE_BATCHING
	#if ! defined( GL_ANGLE_multi_draw )
	#define gl_DrawID _gl_DrawID
	uniform int _gl_DrawID;
	#endif
	uniform highp sampler2D batchingTexture;
	uniform highp usampler2D batchingIdTexture;
	mat4 getBatchingMatrix( const in float i ) {
		int size = textureSize( batchingTexture, 0 ).x;
		int j = int( i ) * 4;
		int x = j % size;
		int y = j / size;
		vec4 v1 = texelFetch( batchingTexture, ivec2( x, y ), 0 );
		vec4 v2 = texelFetch( batchingTexture, ivec2( x + 1, y ), 0 );
		vec4 v3 = texelFetch( batchingTexture, ivec2( x + 2, y ), 0 );
		vec4 v4 = texelFetch( batchingTexture, ivec2( x + 3, y ), 0 );
		return mat4( v1, v2, v3, v4 );
	}
	float getIndirectIndex( const in int i ) {
		int size = textureSize( batchingIdTexture, 0 ).x;
		int x = i % size;
		int y = i / size;
		return float( texelFetch( batchingIdTexture, ivec2( x, y ), 0 ).r );
	}
#endif
#ifdef USE_BATCHING_COLOR
	uniform sampler2D batchingColorTexture;
	vec3 getBatchingColor( const in float i ) {
		int size = textureSize( batchingColorTexture, 0 ).x;
		int j = int( i );
		int x = j % size;
		int y = j / size;
		return texelFetch( batchingColorTexture, ivec2( x, y ), 0 ).rgb;
	}
#endif`,Eo=`#ifdef USE_BATCHING
	mat4 batchingMatrix = getBatchingMatrix( getIndirectIndex( gl_DrawID ) );
#endif`,Mo=`vec3 transformed = vec3( position );
#ifdef USE_ALPHAHASH
	vPosition = vec3( position );
#endif`,To=`vec3 objectNormal = vec3( normal );
#ifdef USE_TANGENT
	vec3 objectTangent = vec3( tangent.xyz );
#endif`,xo=`float G_BlinnPhong_Implicit( ) {
	return 0.25;
}
float D_BlinnPhong( const in float shininess, const in float dotNH ) {
	return RECIPROCAL_PI * ( shininess * 0.5 + 1.0 ) * pow( dotNH, shininess );
}
vec3 BRDF_BlinnPhong( const in vec3 lightDir, const in vec3 viewDir, const in vec3 normal, const in vec3 specularColor, const in float shininess ) {
	vec3 halfDir = normalize( lightDir + viewDir );
	float dotNH = saturate( dot( normal, halfDir ) );
	float dotVH = saturate( dot( viewDir, halfDir ) );
	vec3 F = F_Schlick( specularColor, 1.0, dotVH );
	float G = G_BlinnPhong_Implicit( );
	float D = D_BlinnPhong( shininess, dotNH );
	return F * ( G * D );
} // validated`,Ao=`#ifdef USE_IRIDESCENCE
	const mat3 XYZ_TO_REC709 = mat3(
		 3.2404542, -0.9692660,  0.0556434,
		-1.5371385,  1.8760108, -0.2040259,
		-0.4985314,  0.0415560,  1.0572252
	);
	vec3 Fresnel0ToIor( vec3 fresnel0 ) {
		vec3 sqrtF0 = sqrt( fresnel0 );
		return ( vec3( 1.0 ) + sqrtF0 ) / ( vec3( 1.0 ) - sqrtF0 );
	}
	vec3 IorToFresnel0( vec3 transmittedIor, float incidentIor ) {
		return pow2( ( transmittedIor - vec3( incidentIor ) ) / ( transmittedIor + vec3( incidentIor ) ) );
	}
	float IorToFresnel0( float transmittedIor, float incidentIor ) {
		return pow2( ( transmittedIor - incidentIor ) / ( transmittedIor + incidentIor ));
	}
	vec3 evalSensitivity( float OPD, vec3 shift ) {
		float phase = 2.0 * PI * OPD * 1.0e-9;
		vec3 val = vec3( 5.4856e-13, 4.4201e-13, 5.2481e-13 );
		vec3 pos = vec3( 1.6810e+06, 1.7953e+06, 2.2084e+06 );
		vec3 var = vec3( 4.3278e+09, 9.3046e+09, 6.6121e+09 );
		vec3 xyz = val * sqrt( 2.0 * PI * var ) * cos( pos * phase + shift ) * exp( - pow2( phase ) * var );
		xyz.x += 9.7470e-14 * sqrt( 2.0 * PI * 4.5282e+09 ) * cos( 2.2399e+06 * phase + shift[ 0 ] ) * exp( - 4.5282e+09 * pow2( phase ) );
		xyz /= 1.0685e-7;
		vec3 rgb = XYZ_TO_REC709 * xyz;
		return rgb;
	}
	vec3 evalIridescence( float outsideIOR, float eta2, float cosTheta1, float thinFilmThickness, vec3 baseF0 ) {
		vec3 I;
		float iridescenceIOR = mix( outsideIOR, eta2, smoothstep( 0.0, 0.03, thinFilmThickness ) );
		float sinTheta2Sq = pow2( outsideIOR / iridescenceIOR ) * ( 1.0 - pow2( cosTheta1 ) );
		float cosTheta2Sq = 1.0 - sinTheta2Sq;
		if ( cosTheta2Sq < 0.0 ) {
			return vec3( 1.0 );
		}
		float cosTheta2 = sqrt( cosTheta2Sq );
		float R0 = IorToFresnel0( iridescenceIOR, outsideIOR );
		float R12 = F_Schlick( R0, 1.0, cosTheta1 );
		float T121 = 1.0 - R12;
		float phi12 = 0.0;
		if ( iridescenceIOR < outsideIOR ) phi12 = PI;
		float phi21 = PI - phi12;
		vec3 baseIOR = Fresnel0ToIor( clamp( baseF0, 0.0, 0.9999 ) );		vec3 R1 = IorToFresnel0( baseIOR, iridescenceIOR );
		vec3 R23 = F_Schlick( R1, 1.0, cosTheta2 );
		vec3 phi23 = vec3( 0.0 );
		if ( baseIOR[ 0 ] < iridescenceIOR ) phi23[ 0 ] = PI;
		if ( baseIOR[ 1 ] < iridescenceIOR ) phi23[ 1 ] = PI;
		if ( baseIOR[ 2 ] < iridescenceIOR ) phi23[ 2 ] = PI;
		float OPD = 2.0 * iridescenceIOR * thinFilmThickness * cosTheta2;
		vec3 phi = vec3( phi21 ) + phi23;
		vec3 R123 = clamp( R12 * R23, 1e-5, 0.9999 );
		vec3 r123 = sqrt( R123 );
		vec3 Rs = pow2( T121 ) * R23 / ( vec3( 1.0 ) - R123 );
		vec3 C0 = R12 + Rs;
		I = C0;
		vec3 Cm = Rs - T121;
		for ( int m = 1; m <= 2; ++ m ) {
			Cm *= r123;
			vec3 Sm = 2.0 * evalSensitivity( float( m ) * OPD, float( m ) * phi );
			I += Cm * Sm;
		}
		return max( I, vec3( 0.0 ) );
	}
#endif`,Ro=`#ifdef USE_BUMPMAP
	uniform sampler2D bumpMap;
	uniform float bumpScale;
	vec2 dHdxy_fwd() {
		vec2 dSTdx = dFdx( vBumpMapUv );
		vec2 dSTdy = dFdy( vBumpMapUv );
		float Hll = bumpScale * texture2D( bumpMap, vBumpMapUv ).x;
		float dBx = bumpScale * texture2D( bumpMap, vBumpMapUv + dSTdx ).x - Hll;
		float dBy = bumpScale * texture2D( bumpMap, vBumpMapUv + dSTdy ).x - Hll;
		return vec2( dBx, dBy );
	}
	vec3 perturbNormalArb( vec3 surf_pos, vec3 surf_norm, vec2 dHdxy, float faceDirection ) {
		vec3 vSigmaX = normalize( dFdx( surf_pos.xyz ) );
		vec3 vSigmaY = normalize( dFdy( surf_pos.xyz ) );
		vec3 vN = surf_norm;
		vec3 R1 = cross( vSigmaY, vN );
		vec3 R2 = cross( vN, vSigmaX );
		float fDet = dot( vSigmaX, R1 ) * faceDirection;
		vec3 vGrad = sign( fDet ) * ( dHdxy.x * R1 + dHdxy.y * R2 );
		return normalize( abs( fDet ) * surf_norm - vGrad );
	}
#endif`,Co=`#if NUM_CLIPPING_PLANES > 0
	vec4 plane;
	#ifdef ALPHA_TO_COVERAGE
		float distanceToPlane, distanceGradient;
		float clipOpacity = 1.0;
		#pragma unroll_loop_start
		for ( int i = 0; i < UNION_CLIPPING_PLANES; i ++ ) {
			plane = clippingPlanes[ i ];
			distanceToPlane = - dot( vClipPosition, plane.xyz ) + plane.w;
			distanceGradient = fwidth( distanceToPlane ) / 2.0;
			clipOpacity *= smoothstep( - distanceGradient, distanceGradient, distanceToPlane );
			if ( clipOpacity == 0.0 ) discard;
		}
		#pragma unroll_loop_end
		#if UNION_CLIPPING_PLANES < NUM_CLIPPING_PLANES
			float unionClipOpacity = 1.0;
			#pragma unroll_loop_start
			for ( int i = UNION_CLIPPING_PLANES; i < NUM_CLIPPING_PLANES; i ++ ) {
				plane = clippingPlanes[ i ];
				distanceToPlane = - dot( vClipPosition, plane.xyz ) + plane.w;
				distanceGradient = fwidth( distanceToPlane ) / 2.0;
				unionClipOpacity *= 1.0 - smoothstep( - distanceGradient, distanceGradient, distanceToPlane );
			}
			#pragma unroll_loop_end
			clipOpacity *= 1.0 - unionClipOpacity;
		#endif
		diffuseColor.a *= clipOpacity;
		if ( diffuseColor.a == 0.0 ) discard;
	#else
		#pragma unroll_loop_start
		for ( int i = 0; i < UNION_CLIPPING_PLANES; i ++ ) {
			plane = clippingPlanes[ i ];
			if ( dot( vClipPosition, plane.xyz ) > plane.w ) discard;
		}
		#pragma unroll_loop_end
		#if UNION_CLIPPING_PLANES < NUM_CLIPPING_PLANES
			bool clipped = true;
			#pragma unroll_loop_start
			for ( int i = UNION_CLIPPING_PLANES; i < NUM_CLIPPING_PLANES; i ++ ) {
				plane = clippingPlanes[ i ];
				clipped = ( dot( vClipPosition, plane.xyz ) > plane.w ) && clipped;
			}
			#pragma unroll_loop_end
			if ( clipped ) discard;
		#endif
	#endif
#endif`,bo=`#if NUM_CLIPPING_PLANES > 0
	varying vec3 vClipPosition;
	uniform vec4 clippingPlanes[ NUM_CLIPPING_PLANES ];
#endif`,Po=`#if NUM_CLIPPING_PLANES > 0
	varying vec3 vClipPosition;
#endif`,Lo=`#if NUM_CLIPPING_PLANES > 0
	vClipPosition = - mvPosition.xyz;
#endif`,Uo=`#if defined( USE_COLOR_ALPHA )
	diffuseColor *= vColor;
#elif defined( USE_COLOR )
	diffuseColor.rgb *= vColor;
#endif`,Do=`#if defined( USE_COLOR_ALPHA )
	varying vec4 vColor;
#elif defined( USE_COLOR )
	varying vec3 vColor;
#endif`,wo=`#if defined( USE_COLOR_ALPHA )
	varying vec4 vColor;
#elif defined( USE_COLOR ) || defined( USE_INSTANCING_COLOR ) || defined( USE_BATCHING_COLOR )
	varying vec3 vColor;
#endif`,Io=`#if defined( USE_COLOR_ALPHA )
	vColor = vec4( 1.0 );
#elif defined( USE_COLOR ) || defined( USE_INSTANCING_COLOR ) || defined( USE_BATCHING_COLOR )
	vColor = vec3( 1.0 );
#endif
#ifdef USE_COLOR
	vColor *= color;
#endif
#ifdef USE_INSTANCING_COLOR
	vColor.xyz *= instanceColor.xyz;
#endif
#ifdef USE_BATCHING_COLOR
	vec3 batchingColor = getBatchingColor( getIndirectIndex( gl_DrawID ) );
	vColor.xyz *= batchingColor.xyz;
#endif`,yo=`#define PI 3.141592653589793
#define PI2 6.283185307179586
#define PI_HALF 1.5707963267948966
#define RECIPROCAL_PI 0.3183098861837907
#define RECIPROCAL_PI2 0.15915494309189535
#define EPSILON 1e-6
#ifndef saturate
#define saturate( a ) clamp( a, 0.0, 1.0 )
#endif
#define whiteComplement( a ) ( 1.0 - saturate( a ) )
float pow2( const in float x ) { return x*x; }
vec3 pow2( const in vec3 x ) { return x*x; }
float pow3( const in float x ) { return x*x*x; }
float pow4( const in float x ) { float x2 = x*x; return x2*x2; }
float max3( const in vec3 v ) { return max( max( v.x, v.y ), v.z ); }
float average( const in vec3 v ) { return dot( v, vec3( 0.3333333 ) ); }
highp float rand( const in vec2 uv ) {
	const highp float a = 12.9898, b = 78.233, c = 43758.5453;
	highp float dt = dot( uv.xy, vec2( a,b ) ), sn = mod( dt, PI );
	return fract( sin( sn ) * c );
}
#ifdef HIGH_PRECISION
	float precisionSafeLength( vec3 v ) { return length( v ); }
#else
	float precisionSafeLength( vec3 v ) {
		float maxComponent = max3( abs( v ) );
		return length( v / maxComponent ) * maxComponent;
	}
#endif
struct IncidentLight {
	vec3 color;
	vec3 direction;
	bool visible;
};
struct ReflectedLight {
	vec3 directDiffuse;
	vec3 directSpecular;
	vec3 indirectDiffuse;
	vec3 indirectSpecular;
};
#ifdef USE_ALPHAHASH
	varying vec3 vPosition;
#endif
vec3 transformDirection( in vec3 dir, in mat4 matrix ) {
	return normalize( ( matrix * vec4( dir, 0.0 ) ).xyz );
}
vec3 inverseTransformDirection( in vec3 dir, in mat4 matrix ) {
	return normalize( ( vec4( dir, 0.0 ) * matrix ).xyz );
}
mat3 transposeMat3( const in mat3 m ) {
	mat3 tmp;
	tmp[ 0 ] = vec3( m[ 0 ].x, m[ 1 ].x, m[ 2 ].x );
	tmp[ 1 ] = vec3( m[ 0 ].y, m[ 1 ].y, m[ 2 ].y );
	tmp[ 2 ] = vec3( m[ 0 ].z, m[ 1 ].z, m[ 2 ].z );
	return tmp;
}
bool isPerspectiveMatrix( mat4 m ) {
	return m[ 2 ][ 3 ] == - 1.0;
}
vec2 equirectUv( in vec3 dir ) {
	float u = atan( dir.z, dir.x ) * RECIPROCAL_PI2 + 0.5;
	float v = asin( clamp( dir.y, - 1.0, 1.0 ) ) * RECIPROCAL_PI + 0.5;
	return vec2( u, v );
}
vec3 BRDF_Lambert( const in vec3 diffuseColor ) {
	return RECIPROCAL_PI * diffuseColor;
}
vec3 F_Schlick( const in vec3 f0, const in float f90, const in float dotVH ) {
	float fresnel = exp2( ( - 5.55473 * dotVH - 6.98316 ) * dotVH );
	return f0 * ( 1.0 - fresnel ) + ( f90 * fresnel );
}
float F_Schlick( const in float f0, const in float f90, const in float dotVH ) {
	float fresnel = exp2( ( - 5.55473 * dotVH - 6.98316 ) * dotVH );
	return f0 * ( 1.0 - fresnel ) + ( f90 * fresnel );
} // validated`,No=`#ifdef ENVMAP_TYPE_CUBE_UV
	#define cubeUV_minMipLevel 4.0
	#define cubeUV_minTileSize 16.0
	float getFace( vec3 direction ) {
		vec3 absDirection = abs( direction );
		float face = - 1.0;
		if ( absDirection.x > absDirection.z ) {
			if ( absDirection.x > absDirection.y )
				face = direction.x > 0.0 ? 0.0 : 3.0;
			else
				face = direction.y > 0.0 ? 1.0 : 4.0;
		} else {
			if ( absDirection.z > absDirection.y )
				face = direction.z > 0.0 ? 2.0 : 5.0;
			else
				face = direction.y > 0.0 ? 1.0 : 4.0;
		}
		return face;
	}
	vec2 getUV( vec3 direction, float face ) {
		vec2 uv;
		if ( face == 0.0 ) {
			uv = vec2( direction.z, direction.y ) / abs( direction.x );
		} else if ( face == 1.0 ) {
			uv = vec2( - direction.x, - direction.z ) / abs( direction.y );
		} else if ( face == 2.0 ) {
			uv = vec2( - direction.x, direction.y ) / abs( direction.z );
		} else if ( face == 3.0 ) {
			uv = vec2( - direction.z, direction.y ) / abs( direction.x );
		} else if ( face == 4.0 ) {
			uv = vec2( - direction.x, direction.z ) / abs( direction.y );
		} else {
			uv = vec2( direction.x, direction.y ) / abs( direction.z );
		}
		return 0.5 * ( uv + 1.0 );
	}
	vec3 bilinearCubeUV( sampler2D envMap, vec3 direction, float mipInt ) {
		float face = getFace( direction );
		float filterInt = max( cubeUV_minMipLevel - mipInt, 0.0 );
		mipInt = max( mipInt, cubeUV_minMipLevel );
		float faceSize = exp2( mipInt );
		highp vec2 uv = getUV( direction, face ) * ( faceSize - 2.0 ) + 1.0;
		if ( face > 2.0 ) {
			uv.y += faceSize;
			face -= 3.0;
		}
		uv.x += face * faceSize;
		uv.x += filterInt * 3.0 * cubeUV_minTileSize;
		uv.y += 4.0 * ( exp2( CUBEUV_MAX_MIP ) - faceSize );
		uv.x *= CUBEUV_TEXEL_WIDTH;
		uv.y *= CUBEUV_TEXEL_HEIGHT;
		#ifdef texture2DGradEXT
			return texture2DGradEXT( envMap, uv, vec2( 0.0 ), vec2( 0.0 ) ).rgb;
		#else
			return texture2D( envMap, uv ).rgb;
		#endif
	}
	#define cubeUV_r0 1.0
	#define cubeUV_m0 - 2.0
	#define cubeUV_r1 0.8
	#define cubeUV_m1 - 1.0
	#define cubeUV_r4 0.4
	#define cubeUV_m4 2.0
	#define cubeUV_r5 0.305
	#define cubeUV_m5 3.0
	#define cubeUV_r6 0.21
	#define cubeUV_m6 4.0
	float roughnessToMip( float roughness ) {
		float mip = 0.0;
		if ( roughness >= cubeUV_r1 ) {
			mip = ( cubeUV_r0 - roughness ) * ( cubeUV_m1 - cubeUV_m0 ) / ( cubeUV_r0 - cubeUV_r1 ) + cubeUV_m0;
		} else if ( roughness >= cubeUV_r4 ) {
			mip = ( cubeUV_r1 - roughness ) * ( cubeUV_m4 - cubeUV_m1 ) / ( cubeUV_r1 - cubeUV_r4 ) + cubeUV_m1;
		} else if ( roughness >= cubeUV_r5 ) {
			mip = ( cubeUV_r4 - roughness ) * ( cubeUV_m5 - cubeUV_m4 ) / ( cubeUV_r4 - cubeUV_r5 ) + cubeUV_m4;
		} else if ( roughness >= cubeUV_r6 ) {
			mip = ( cubeUV_r5 - roughness ) * ( cubeUV_m6 - cubeUV_m5 ) / ( cubeUV_r5 - cubeUV_r6 ) + cubeUV_m5;
		} else {
			mip = - 2.0 * log2( 1.16 * roughness );		}
		return mip;
	}
	vec4 textureCubeUV( sampler2D envMap, vec3 sampleDir, float roughness ) {
		float mip = clamp( roughnessToMip( roughness ), cubeUV_m0, CUBEUV_MAX_MIP );
		float mipF = fract( mip );
		float mipInt = floor( mip );
		vec3 color0 = bilinearCubeUV( envMap, sampleDir, mipInt );
		if ( mipF == 0.0 ) {
			return vec4( color0, 1.0 );
		} else {
			vec3 color1 = bilinearCubeUV( envMap, sampleDir, mipInt + 1.0 );
			return vec4( mix( color0, color1, mipF ), 1.0 );
		}
	}
#endif`,Oo=`vec3 transformedNormal = objectNormal;
#ifdef USE_TANGENT
	vec3 transformedTangent = objectTangent;
#endif
#ifdef USE_BATCHING
	mat3 bm = mat3( batchingMatrix );
	transformedNormal /= vec3( dot( bm[ 0 ], bm[ 0 ] ), dot( bm[ 1 ], bm[ 1 ] ), dot( bm[ 2 ], bm[ 2 ] ) );
	transformedNormal = bm * transformedNormal;
	#ifdef USE_TANGENT
		transformedTangent = bm * transformedTangent;
	#endif
#endif
#ifdef USE_INSTANCING
	mat3 im = mat3( instanceMatrix );
	transformedNormal /= vec3( dot( im[ 0 ], im[ 0 ] ), dot( im[ 1 ], im[ 1 ] ), dot( im[ 2 ], im[ 2 ] ) );
	transformedNormal = im * transformedNormal;
	#ifdef USE_TANGENT
		transformedTangent = im * transformedTangent;
	#endif
#endif
transformedNormal = normalMatrix * transformedNormal;
#ifdef FLIP_SIDED
	transformedNormal = - transformedNormal;
#endif
#ifdef USE_TANGENT
	transformedTangent = ( modelViewMatrix * vec4( transformedTangent, 0.0 ) ).xyz;
	#ifdef FLIP_SIDED
		transformedTangent = - transformedTangent;
	#endif
#endif`,Fo=`#ifdef USE_DISPLACEMENTMAP
	uniform sampler2D displacementMap;
	uniform float displacementScale;
	uniform float displacementBias;
#endif`,Bo=`#ifdef USE_DISPLACEMENTMAP
	transformed += normalize( objectNormal ) * ( texture2D( displacementMap, vDisplacementMapUv ).x * displacementScale + displacementBias );
#endif`,Go=`#ifdef USE_EMISSIVEMAP
	vec4 emissiveColor = texture2D( emissiveMap, vEmissiveMapUv );
	#ifdef DECODE_VIDEO_TEXTURE_EMISSIVE
		emissiveColor = sRGBTransferEOTF( emissiveColor );
	#endif
	totalEmissiveRadiance *= emissiveColor.rgb;
#endif`,Ho=`#ifdef USE_EMISSIVEMAP
	uniform sampler2D emissiveMap;
#endif`,Vo="gl_FragColor = linearToOutputTexel( gl_FragColor );",ko=`vec4 LinearTransferOETF( in vec4 value ) {
	return value;
}
vec4 sRGBTransferEOTF( in vec4 value ) {
	return vec4( mix( pow( value.rgb * 0.9478672986 + vec3( 0.0521327014 ), vec3( 2.4 ) ), value.rgb * 0.0773993808, vec3( lessThanEqual( value.rgb, vec3( 0.04045 ) ) ) ), value.a );
}
vec4 sRGBTransferOETF( in vec4 value ) {
	return vec4( mix( pow( value.rgb, vec3( 0.41666 ) ) * 1.055 - vec3( 0.055 ), value.rgb * 12.92, vec3( lessThanEqual( value.rgb, vec3( 0.0031308 ) ) ) ), value.a );
}`,zo=`#ifdef USE_ENVMAP
	#ifdef ENV_WORLDPOS
		vec3 cameraToFrag;
		if ( isOrthographic ) {
			cameraToFrag = normalize( vec3( - viewMatrix[ 0 ][ 2 ], - viewMatrix[ 1 ][ 2 ], - viewMatrix[ 2 ][ 2 ] ) );
		} else {
			cameraToFrag = normalize( vWorldPosition - cameraPosition );
		}
		vec3 worldNormal = inverseTransformDirection( normal, viewMatrix );
		#ifdef ENVMAP_MODE_REFLECTION
			vec3 reflectVec = reflect( cameraToFrag, worldNormal );
		#else
			vec3 reflectVec = refract( cameraToFrag, worldNormal, refractionRatio );
		#endif
	#else
		vec3 reflectVec = vReflect;
	#endif
	#ifdef ENVMAP_TYPE_CUBE
		vec4 envColor = textureCube( envMap, envMapRotation * vec3( flipEnvMap * reflectVec.x, reflectVec.yz ) );
	#else
		vec4 envColor = vec4( 0.0 );
	#endif
	#ifdef ENVMAP_BLENDING_MULTIPLY
		outgoingLight = mix( outgoingLight, outgoingLight * envColor.xyz, specularStrength * reflectivity );
	#elif defined( ENVMAP_BLENDING_MIX )
		outgoingLight = mix( outgoingLight, envColor.xyz, specularStrength * reflectivity );
	#elif defined( ENVMAP_BLENDING_ADD )
		outgoingLight += envColor.xyz * specularStrength * reflectivity;
	#endif
#endif`,Wo=`#ifdef USE_ENVMAP
	uniform float envMapIntensity;
	uniform float flipEnvMap;
	uniform mat3 envMapRotation;
	#ifdef ENVMAP_TYPE_CUBE
		uniform samplerCube envMap;
	#else
		uniform sampler2D envMap;
	#endif
	
#endif`,Xo=`#ifdef USE_ENVMAP
	uniform float reflectivity;
	#if defined( USE_BUMPMAP ) || defined( USE_NORMALMAP ) || defined( PHONG ) || defined( LAMBERT )
		#define ENV_WORLDPOS
	#endif
	#ifdef ENV_WORLDPOS
		varying vec3 vWorldPosition;
		uniform float refractionRatio;
	#else
		varying vec3 vReflect;
	#endif
#endif`,Yo=`#ifdef USE_ENVMAP
	#if defined( USE_BUMPMAP ) || defined( USE_NORMALMAP ) || defined( PHONG ) || defined( LAMBERT )
		#define ENV_WORLDPOS
	#endif
	#ifdef ENV_WORLDPOS
		
		varying vec3 vWorldPosition;
	#else
		varying vec3 vReflect;
		uniform float refractionRatio;
	#endif
#endif`,qo=`#ifdef USE_ENVMAP
	#ifdef ENV_WORLDPOS
		vWorldPosition = worldPosition.xyz;
	#else
		vec3 cameraToVertex;
		if ( isOrthographic ) {
			cameraToVertex = normalize( vec3( - viewMatrix[ 0 ][ 2 ], - viewMatrix[ 1 ][ 2 ], - viewMatrix[ 2 ][ 2 ] ) );
		} else {
			cameraToVertex = normalize( worldPosition.xyz - cameraPosition );
		}
		vec3 worldNormal = inverseTransformDirection( transformedNormal, viewMatrix );
		#ifdef ENVMAP_MODE_REFLECTION
			vReflect = reflect( cameraToVertex, worldNormal );
		#else
			vReflect = refract( cameraToVertex, worldNormal, refractionRatio );
		#endif
	#endif
#endif`,Ko=`#ifdef USE_FOG
	vFogDepth = - mvPosition.z;
#endif`,$o=`#ifdef USE_FOG
	varying float vFogDepth;
#endif`,Zo=`#ifdef USE_FOG
	#ifdef FOG_EXP2
		float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
	#else
		float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
	#endif
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif`,Qo=`#ifdef USE_FOG
	uniform vec3 fogColor;
	varying float vFogDepth;
	#ifdef FOG_EXP2
		uniform float fogDensity;
	#else
		uniform float fogNear;
		uniform float fogFar;
	#endif
#endif`,Jo=`#ifdef USE_GRADIENTMAP
	uniform sampler2D gradientMap;
#endif
vec3 getGradientIrradiance( vec3 normal, vec3 lightDirection ) {
	float dotNL = dot( normal, lightDirection );
	vec2 coord = vec2( dotNL * 0.5 + 0.5, 0.0 );
	#ifdef USE_GRADIENTMAP
		return vec3( texture2D( gradientMap, coord ).r );
	#else
		vec2 fw = fwidth( coord ) * 0.5;
		return mix( vec3( 0.7 ), vec3( 1.0 ), smoothstep( 0.7 - fw.x, 0.7 + fw.x, coord.x ) );
	#endif
}`,jo=`#ifdef USE_LIGHTMAP
	uniform sampler2D lightMap;
	uniform float lightMapIntensity;
#endif`,es=`LambertMaterial material;
material.diffuseColor = diffuseColor.rgb;
material.specularStrength = specularStrength;`,ts=`varying vec3 vViewPosition;
struct LambertMaterial {
	vec3 diffuseColor;
	float specularStrength;
};
void RE_Direct_Lambert( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in LambertMaterial material, inout ReflectedLight reflectedLight ) {
	float dotNL = saturate( dot( geometryNormal, directLight.direction ) );
	vec3 irradiance = dotNL * directLight.color;
	reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
}
void RE_IndirectDiffuse_Lambert( const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in LambertMaterial material, inout ReflectedLight reflectedLight ) {
	reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
}
#define RE_Direct				RE_Direct_Lambert
#define RE_IndirectDiffuse		RE_IndirectDiffuse_Lambert`,ns=`uniform bool receiveShadow;
uniform vec3 ambientLightColor;
#if defined( USE_LIGHT_PROBES )
	uniform vec3 lightProbe[ 9 ];
#endif
vec3 shGetIrradianceAt( in vec3 normal, in vec3 shCoefficients[ 9 ] ) {
	float x = normal.x, y = normal.y, z = normal.z;
	vec3 result = shCoefficients[ 0 ] * 0.886227;
	result += shCoefficients[ 1 ] * 2.0 * 0.511664 * y;
	result += shCoefficients[ 2 ] * 2.0 * 0.511664 * z;
	result += shCoefficients[ 3 ] * 2.0 * 0.511664 * x;
	result += shCoefficients[ 4 ] * 2.0 * 0.429043 * x * y;
	result += shCoefficients[ 5 ] * 2.0 * 0.429043 * y * z;
	result += shCoefficients[ 6 ] * ( 0.743125 * z * z - 0.247708 );
	result += shCoefficients[ 7 ] * 2.0 * 0.429043 * x * z;
	result += shCoefficients[ 8 ] * 0.429043 * ( x * x - y * y );
	return result;
}
vec3 getLightProbeIrradiance( const in vec3 lightProbe[ 9 ], const in vec3 normal ) {
	vec3 worldNormal = inverseTransformDirection( normal, viewMatrix );
	vec3 irradiance = shGetIrradianceAt( worldNormal, lightProbe );
	return irradiance;
}
vec3 getAmbientLightIrradiance( const in vec3 ambientLightColor ) {
	vec3 irradiance = ambientLightColor;
	return irradiance;
}
float getDistanceAttenuation( const in float lightDistance, const in float cutoffDistance, const in float decayExponent ) {
	float distanceFalloff = 1.0 / max( pow( lightDistance, decayExponent ), 0.01 );
	if ( cutoffDistance > 0.0 ) {
		distanceFalloff *= pow2( saturate( 1.0 - pow4( lightDistance / cutoffDistance ) ) );
	}
	return distanceFalloff;
}
float getSpotAttenuation( const in float coneCosine, const in float penumbraCosine, const in float angleCosine ) {
	return smoothstep( coneCosine, penumbraCosine, angleCosine );
}
#if NUM_DIR_LIGHTS > 0
	struct DirectionalLight {
		vec3 direction;
		vec3 color;
	};
	uniform DirectionalLight directionalLights[ NUM_DIR_LIGHTS ];
	void getDirectionalLightInfo( const in DirectionalLight directionalLight, out IncidentLight light ) {
		light.color = directionalLight.color;
		light.direction = directionalLight.direction;
		light.visible = true;
	}
#endif
#if NUM_POINT_LIGHTS > 0
	struct PointLight {
		vec3 position;
		vec3 color;
		float distance;
		float decay;
	};
	uniform PointLight pointLights[ NUM_POINT_LIGHTS ];
	void getPointLightInfo( const in PointLight pointLight, const in vec3 geometryPosition, out IncidentLight light ) {
		vec3 lVector = pointLight.position - geometryPosition;
		light.direction = normalize( lVector );
		float lightDistance = length( lVector );
		light.color = pointLight.color;
		light.color *= getDistanceAttenuation( lightDistance, pointLight.distance, pointLight.decay );
		light.visible = ( light.color != vec3( 0.0 ) );
	}
#endif
#if NUM_SPOT_LIGHTS > 0
	struct SpotLight {
		vec3 position;
		vec3 direction;
		vec3 color;
		float distance;
		float decay;
		float coneCos;
		float penumbraCos;
	};
	uniform SpotLight spotLights[ NUM_SPOT_LIGHTS ];
	void getSpotLightInfo( const in SpotLight spotLight, const in vec3 geometryPosition, out IncidentLight light ) {
		vec3 lVector = spotLight.position - geometryPosition;
		light.direction = normalize( lVector );
		float angleCos = dot( light.direction, spotLight.direction );
		float spotAttenuation = getSpotAttenuation( spotLight.coneCos, spotLight.penumbraCos, angleCos );
		if ( spotAttenuation > 0.0 ) {
			float lightDistance = length( lVector );
			light.color = spotLight.color * spotAttenuation;
			light.color *= getDistanceAttenuation( lightDistance, spotLight.distance, spotLight.decay );
			light.visible = ( light.color != vec3( 0.0 ) );
		} else {
			light.color = vec3( 0.0 );
			light.visible = false;
		}
	}
#endif
#if NUM_RECT_AREA_LIGHTS > 0
	struct RectAreaLight {
		vec3 color;
		vec3 position;
		vec3 halfWidth;
		vec3 halfHeight;
	};
	uniform sampler2D ltc_1;	uniform sampler2D ltc_2;
	uniform RectAreaLight rectAreaLights[ NUM_RECT_AREA_LIGHTS ];
#endif
#if NUM_HEMI_LIGHTS > 0
	struct HemisphereLight {
		vec3 direction;
		vec3 skyColor;
		vec3 groundColor;
	};
	uniform HemisphereLight hemisphereLights[ NUM_HEMI_LIGHTS ];
	vec3 getHemisphereLightIrradiance( const in HemisphereLight hemiLight, const in vec3 normal ) {
		float dotNL = dot( normal, hemiLight.direction );
		float hemiDiffuseWeight = 0.5 * dotNL + 0.5;
		vec3 irradiance = mix( hemiLight.groundColor, hemiLight.skyColor, hemiDiffuseWeight );
		return irradiance;
	}
#endif`,is=`#ifdef USE_ENVMAP
	vec3 getIBLIrradiance( const in vec3 normal ) {
		#ifdef ENVMAP_TYPE_CUBE_UV
			vec3 worldNormal = inverseTransformDirection( normal, viewMatrix );
			vec4 envMapColor = textureCubeUV( envMap, envMapRotation * worldNormal, 1.0 );
			return PI * envMapColor.rgb * envMapIntensity;
		#else
			return vec3( 0.0 );
		#endif
	}
	vec3 getIBLRadiance( const in vec3 viewDir, const in vec3 normal, const in float roughness ) {
		#ifdef ENVMAP_TYPE_CUBE_UV
			vec3 reflectVec = reflect( - viewDir, normal );
			reflectVec = normalize( mix( reflectVec, normal, roughness * roughness) );
			reflectVec = inverseTransformDirection( reflectVec, viewMatrix );
			vec4 envMapColor = textureCubeUV( envMap, envMapRotation * reflectVec, roughness );
			return envMapColor.rgb * envMapIntensity;
		#else
			return vec3( 0.0 );
		#endif
	}
	#ifdef USE_ANISOTROPY
		vec3 getIBLAnisotropyRadiance( const in vec3 viewDir, const in vec3 normal, const in float roughness, const in vec3 bitangent, const in float anisotropy ) {
			#ifdef ENVMAP_TYPE_CUBE_UV
				vec3 bentNormal = cross( bitangent, viewDir );
				bentNormal = normalize( cross( bentNormal, bitangent ) );
				bentNormal = normalize( mix( bentNormal, normal, pow2( pow2( 1.0 - anisotropy * ( 1.0 - roughness ) ) ) ) );
				return getIBLRadiance( viewDir, bentNormal, roughness );
			#else
				return vec3( 0.0 );
			#endif
		}
	#endif
#endif`,rs=`ToonMaterial material;
material.diffuseColor = diffuseColor.rgb;`,as=`varying vec3 vViewPosition;
struct ToonMaterial {
	vec3 diffuseColor;
};
void RE_Direct_Toon( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in ToonMaterial material, inout ReflectedLight reflectedLight ) {
	vec3 irradiance = getGradientIrradiance( geometryNormal, directLight.direction ) * directLight.color;
	reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
}
void RE_IndirectDiffuse_Toon( const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in ToonMaterial material, inout ReflectedLight reflectedLight ) {
	reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
}
#define RE_Direct				RE_Direct_Toon
#define RE_IndirectDiffuse		RE_IndirectDiffuse_Toon`,os=`BlinnPhongMaterial material;
material.diffuseColor = diffuseColor.rgb;
material.specularColor = specular;
material.specularShininess = shininess;
material.specularStrength = specularStrength;`,ss=`varying vec3 vViewPosition;
struct BlinnPhongMaterial {
	vec3 diffuseColor;
	vec3 specularColor;
	float specularShininess;
	float specularStrength;
};
void RE_Direct_BlinnPhong( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in BlinnPhongMaterial material, inout ReflectedLight reflectedLight ) {
	float dotNL = saturate( dot( geometryNormal, directLight.direction ) );
	vec3 irradiance = dotNL * directLight.color;
	reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
	reflectedLight.directSpecular += irradiance * BRDF_BlinnPhong( directLight.direction, geometryViewDir, geometryNormal, material.specularColor, material.specularShininess ) * material.specularStrength;
}
void RE_IndirectDiffuse_BlinnPhong( const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in BlinnPhongMaterial material, inout ReflectedLight reflectedLight ) {
	reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
}
#define RE_Direct				RE_Direct_BlinnPhong
#define RE_IndirectDiffuse		RE_IndirectDiffuse_BlinnPhong`,ls=`PhysicalMaterial material;
material.diffuseColor = diffuseColor.rgb * ( 1.0 - metalnessFactor );
vec3 dxy = max( abs( dFdx( nonPerturbedNormal ) ), abs( dFdy( nonPerturbedNormal ) ) );
float geometryRoughness = max( max( dxy.x, dxy.y ), dxy.z );
material.roughness = max( roughnessFactor, 0.0525 );material.roughness += geometryRoughness;
material.roughness = min( material.roughness, 1.0 );
#ifdef IOR
	material.ior = ior;
	#ifdef USE_SPECULAR
		float specularIntensityFactor = specularIntensity;
		vec3 specularColorFactor = specularColor;
		#ifdef USE_SPECULAR_COLORMAP
			specularColorFactor *= texture2D( specularColorMap, vSpecularColorMapUv ).rgb;
		#endif
		#ifdef USE_SPECULAR_INTENSITYMAP
			specularIntensityFactor *= texture2D( specularIntensityMap, vSpecularIntensityMapUv ).a;
		#endif
		material.specularF90 = mix( specularIntensityFactor, 1.0, metalnessFactor );
	#else
		float specularIntensityFactor = 1.0;
		vec3 specularColorFactor = vec3( 1.0 );
		material.specularF90 = 1.0;
	#endif
	material.specularColor = mix( min( pow2( ( material.ior - 1.0 ) / ( material.ior + 1.0 ) ) * specularColorFactor, vec3( 1.0 ) ) * specularIntensityFactor, diffuseColor.rgb, metalnessFactor );
#else
	material.specularColor = mix( vec3( 0.04 ), diffuseColor.rgb, metalnessFactor );
	material.specularF90 = 1.0;
#endif
#ifdef USE_CLEARCOAT
	material.clearcoat = clearcoat;
	material.clearcoatRoughness = clearcoatRoughness;
	material.clearcoatF0 = vec3( 0.04 );
	material.clearcoatF90 = 1.0;
	#ifdef USE_CLEARCOATMAP
		material.clearcoat *= texture2D( clearcoatMap, vClearcoatMapUv ).x;
	#endif
	#ifdef USE_CLEARCOAT_ROUGHNESSMAP
		material.clearcoatRoughness *= texture2D( clearcoatRoughnessMap, vClearcoatRoughnessMapUv ).y;
	#endif
	material.clearcoat = saturate( material.clearcoat );	material.clearcoatRoughness = max( material.clearcoatRoughness, 0.0525 );
	material.clearcoatRoughness += geometryRoughness;
	material.clearcoatRoughness = min( material.clearcoatRoughness, 1.0 );
#endif
#ifdef USE_DISPERSION
	material.dispersion = dispersion;
#endif
#ifdef USE_IRIDESCENCE
	material.iridescence = iridescence;
	material.iridescenceIOR = iridescenceIOR;
	#ifdef USE_IRIDESCENCEMAP
		material.iridescence *= texture2D( iridescenceMap, vIridescenceMapUv ).r;
	#endif
	#ifdef USE_IRIDESCENCE_THICKNESSMAP
		material.iridescenceThickness = (iridescenceThicknessMaximum - iridescenceThicknessMinimum) * texture2D( iridescenceThicknessMap, vIridescenceThicknessMapUv ).g + iridescenceThicknessMinimum;
	#else
		material.iridescenceThickness = iridescenceThicknessMaximum;
	#endif
#endif
#ifdef USE_SHEEN
	material.sheenColor = sheenColor;
	#ifdef USE_SHEEN_COLORMAP
		material.sheenColor *= texture2D( sheenColorMap, vSheenColorMapUv ).rgb;
	#endif
	material.sheenRoughness = clamp( sheenRoughness, 0.07, 1.0 );
	#ifdef USE_SHEEN_ROUGHNESSMAP
		material.sheenRoughness *= texture2D( sheenRoughnessMap, vSheenRoughnessMapUv ).a;
	#endif
#endif
#ifdef USE_ANISOTROPY
	#ifdef USE_ANISOTROPYMAP
		mat2 anisotropyMat = mat2( anisotropyVector.x, anisotropyVector.y, - anisotropyVector.y, anisotropyVector.x );
		vec3 anisotropyPolar = texture2D( anisotropyMap, vAnisotropyMapUv ).rgb;
		vec2 anisotropyV = anisotropyMat * normalize( 2.0 * anisotropyPolar.rg - vec2( 1.0 ) ) * anisotropyPolar.b;
	#else
		vec2 anisotropyV = anisotropyVector;
	#endif
	material.anisotropy = length( anisotropyV );
	if( material.anisotropy == 0.0 ) {
		anisotropyV = vec2( 1.0, 0.0 );
	} else {
		anisotropyV /= material.anisotropy;
		material.anisotropy = saturate( material.anisotropy );
	}
	material.alphaT = mix( pow2( material.roughness ), 1.0, pow2( material.anisotropy ) );
	material.anisotropyT = tbn[ 0 ] * anisotropyV.x + tbn[ 1 ] * anisotropyV.y;
	material.anisotropyB = tbn[ 1 ] * anisotropyV.x - tbn[ 0 ] * anisotropyV.y;
#endif`,cs=`struct PhysicalMaterial {
	vec3 diffuseColor;
	float roughness;
	vec3 specularColor;
	float specularF90;
	float dispersion;
	#ifdef USE_CLEARCOAT
		float clearcoat;
		float clearcoatRoughness;
		vec3 clearcoatF0;
		float clearcoatF90;
	#endif
	#ifdef USE_IRIDESCENCE
		float iridescence;
		float iridescenceIOR;
		float iridescenceThickness;
		vec3 iridescenceFresnel;
		vec3 iridescenceF0;
	#endif
	#ifdef USE_SHEEN
		vec3 sheenColor;
		float sheenRoughness;
	#endif
	#ifdef IOR
		float ior;
	#endif
	#ifdef USE_TRANSMISSION
		float transmission;
		float transmissionAlpha;
		float thickness;
		float attenuationDistance;
		vec3 attenuationColor;
	#endif
	#ifdef USE_ANISOTROPY
		float anisotropy;
		float alphaT;
		vec3 anisotropyT;
		vec3 anisotropyB;
	#endif
};
vec3 clearcoatSpecularDirect = vec3( 0.0 );
vec3 clearcoatSpecularIndirect = vec3( 0.0 );
vec3 sheenSpecularDirect = vec3( 0.0 );
vec3 sheenSpecularIndirect = vec3(0.0 );
vec3 Schlick_to_F0( const in vec3 f, const in float f90, const in float dotVH ) {
    float x = clamp( 1.0 - dotVH, 0.0, 1.0 );
    float x2 = x * x;
    float x5 = clamp( x * x2 * x2, 0.0, 0.9999 );
    return ( f - vec3( f90 ) * x5 ) / ( 1.0 - x5 );
}
float V_GGX_SmithCorrelated( const in float alpha, const in float dotNL, const in float dotNV ) {
	float a2 = pow2( alpha );
	float gv = dotNL * sqrt( a2 + ( 1.0 - a2 ) * pow2( dotNV ) );
	float gl = dotNV * sqrt( a2 + ( 1.0 - a2 ) * pow2( dotNL ) );
	return 0.5 / max( gv + gl, EPSILON );
}
float D_GGX( const in float alpha, const in float dotNH ) {
	float a2 = pow2( alpha );
	float denom = pow2( dotNH ) * ( a2 - 1.0 ) + 1.0;
	return RECIPROCAL_PI * a2 / pow2( denom );
}
#ifdef USE_ANISOTROPY
	float V_GGX_SmithCorrelated_Anisotropic( const in float alphaT, const in float alphaB, const in float dotTV, const in float dotBV, const in float dotTL, const in float dotBL, const in float dotNV, const in float dotNL ) {
		float gv = dotNL * length( vec3( alphaT * dotTV, alphaB * dotBV, dotNV ) );
		float gl = dotNV * length( vec3( alphaT * dotTL, alphaB * dotBL, dotNL ) );
		float v = 0.5 / ( gv + gl );
		return saturate(v);
	}
	float D_GGX_Anisotropic( const in float alphaT, const in float alphaB, const in float dotNH, const in float dotTH, const in float dotBH ) {
		float a2 = alphaT * alphaB;
		highp vec3 v = vec3( alphaB * dotTH, alphaT * dotBH, a2 * dotNH );
		highp float v2 = dot( v, v );
		float w2 = a2 / v2;
		return RECIPROCAL_PI * a2 * pow2 ( w2 );
	}
#endif
#ifdef USE_CLEARCOAT
	vec3 BRDF_GGX_Clearcoat( const in vec3 lightDir, const in vec3 viewDir, const in vec3 normal, const in PhysicalMaterial material) {
		vec3 f0 = material.clearcoatF0;
		float f90 = material.clearcoatF90;
		float roughness = material.clearcoatRoughness;
		float alpha = pow2( roughness );
		vec3 halfDir = normalize( lightDir + viewDir );
		float dotNL = saturate( dot( normal, lightDir ) );
		float dotNV = saturate( dot( normal, viewDir ) );
		float dotNH = saturate( dot( normal, halfDir ) );
		float dotVH = saturate( dot( viewDir, halfDir ) );
		vec3 F = F_Schlick( f0, f90, dotVH );
		float V = V_GGX_SmithCorrelated( alpha, dotNL, dotNV );
		float D = D_GGX( alpha, dotNH );
		return F * ( V * D );
	}
#endif
vec3 BRDF_GGX( const in vec3 lightDir, const in vec3 viewDir, const in vec3 normal, const in PhysicalMaterial material ) {
	vec3 f0 = material.specularColor;
	float f90 = material.specularF90;
	float roughness = material.roughness;
	float alpha = pow2( roughness );
	vec3 halfDir = normalize( lightDir + viewDir );
	float dotNL = saturate( dot( normal, lightDir ) );
	float dotNV = saturate( dot( normal, viewDir ) );
	float dotNH = saturate( dot( normal, halfDir ) );
	float dotVH = saturate( dot( viewDir, halfDir ) );
	vec3 F = F_Schlick( f0, f90, dotVH );
	#ifdef USE_IRIDESCENCE
		F = mix( F, material.iridescenceFresnel, material.iridescence );
	#endif
	#ifdef USE_ANISOTROPY
		float dotTL = dot( material.anisotropyT, lightDir );
		float dotTV = dot( material.anisotropyT, viewDir );
		float dotTH = dot( material.anisotropyT, halfDir );
		float dotBL = dot( material.anisotropyB, lightDir );
		float dotBV = dot( material.anisotropyB, viewDir );
		float dotBH = dot( material.anisotropyB, halfDir );
		float V = V_GGX_SmithCorrelated_Anisotropic( material.alphaT, alpha, dotTV, dotBV, dotTL, dotBL, dotNV, dotNL );
		float D = D_GGX_Anisotropic( material.alphaT, alpha, dotNH, dotTH, dotBH );
	#else
		float V = V_GGX_SmithCorrelated( alpha, dotNL, dotNV );
		float D = D_GGX( alpha, dotNH );
	#endif
	return F * ( V * D );
}
vec2 LTC_Uv( const in vec3 N, const in vec3 V, const in float roughness ) {
	const float LUT_SIZE = 64.0;
	const float LUT_SCALE = ( LUT_SIZE - 1.0 ) / LUT_SIZE;
	const float LUT_BIAS = 0.5 / LUT_SIZE;
	float dotNV = saturate( dot( N, V ) );
	vec2 uv = vec2( roughness, sqrt( 1.0 - dotNV ) );
	uv = uv * LUT_SCALE + LUT_BIAS;
	return uv;
}
float LTC_ClippedSphereFormFactor( const in vec3 f ) {
	float l = length( f );
	return max( ( l * l + f.z ) / ( l + 1.0 ), 0.0 );
}
vec3 LTC_EdgeVectorFormFactor( const in vec3 v1, const in vec3 v2 ) {
	float x = dot( v1, v2 );
	float y = abs( x );
	float a = 0.8543985 + ( 0.4965155 + 0.0145206 * y ) * y;
	float b = 3.4175940 + ( 4.1616724 + y ) * y;
	float v = a / b;
	float theta_sintheta = ( x > 0.0 ) ? v : 0.5 * inversesqrt( max( 1.0 - x * x, 1e-7 ) ) - v;
	return cross( v1, v2 ) * theta_sintheta;
}
vec3 LTC_Evaluate( const in vec3 N, const in vec3 V, const in vec3 P, const in mat3 mInv, const in vec3 rectCoords[ 4 ] ) {
	vec3 v1 = rectCoords[ 1 ] - rectCoords[ 0 ];
	vec3 v2 = rectCoords[ 3 ] - rectCoords[ 0 ];
	vec3 lightNormal = cross( v1, v2 );
	if( dot( lightNormal, P - rectCoords[ 0 ] ) < 0.0 ) return vec3( 0.0 );
	vec3 T1, T2;
	T1 = normalize( V - N * dot( V, N ) );
	T2 = - cross( N, T1 );
	mat3 mat = mInv * transposeMat3( mat3( T1, T2, N ) );
	vec3 coords[ 4 ];
	coords[ 0 ] = mat * ( rectCoords[ 0 ] - P );
	coords[ 1 ] = mat * ( rectCoords[ 1 ] - P );
	coords[ 2 ] = mat * ( rectCoords[ 2 ] - P );
	coords[ 3 ] = mat * ( rectCoords[ 3 ] - P );
	coords[ 0 ] = normalize( coords[ 0 ] );
	coords[ 1 ] = normalize( coords[ 1 ] );
	coords[ 2 ] = normalize( coords[ 2 ] );
	coords[ 3 ] = normalize( coords[ 3 ] );
	vec3 vectorFormFactor = vec3( 0.0 );
	vectorFormFactor += LTC_EdgeVectorFormFactor( coords[ 0 ], coords[ 1 ] );
	vectorFormFactor += LTC_EdgeVectorFormFactor( coords[ 1 ], coords[ 2 ] );
	vectorFormFactor += LTC_EdgeVectorFormFactor( coords[ 2 ], coords[ 3 ] );
	vectorFormFactor += LTC_EdgeVectorFormFactor( coords[ 3 ], coords[ 0 ] );
	float result = LTC_ClippedSphereFormFactor( vectorFormFactor );
	return vec3( result );
}
#if defined( USE_SHEEN )
float D_Charlie( float roughness, float dotNH ) {
	float alpha = pow2( roughness );
	float invAlpha = 1.0 / alpha;
	float cos2h = dotNH * dotNH;
	float sin2h = max( 1.0 - cos2h, 0.0078125 );
	return ( 2.0 + invAlpha ) * pow( sin2h, invAlpha * 0.5 ) / ( 2.0 * PI );
}
float V_Neubelt( float dotNV, float dotNL ) {
	return saturate( 1.0 / ( 4.0 * ( dotNL + dotNV - dotNL * dotNV ) ) );
}
vec3 BRDF_Sheen( const in vec3 lightDir, const in vec3 viewDir, const in vec3 normal, vec3 sheenColor, const in float sheenRoughness ) {
	vec3 halfDir = normalize( lightDir + viewDir );
	float dotNL = saturate( dot( normal, lightDir ) );
	float dotNV = saturate( dot( normal, viewDir ) );
	float dotNH = saturate( dot( normal, halfDir ) );
	float D = D_Charlie( sheenRoughness, dotNH );
	float V = V_Neubelt( dotNV, dotNL );
	return sheenColor * ( D * V );
}
#endif
float IBLSheenBRDF( const in vec3 normal, const in vec3 viewDir, const in float roughness ) {
	float dotNV = saturate( dot( normal, viewDir ) );
	float r2 = roughness * roughness;
	float a = roughness < 0.25 ? -339.2 * r2 + 161.4 * roughness - 25.9 : -8.48 * r2 + 14.3 * roughness - 9.95;
	float b = roughness < 0.25 ? 44.0 * r2 - 23.7 * roughness + 3.26 : 1.97 * r2 - 3.27 * roughness + 0.72;
	float DG = exp( a * dotNV + b ) + ( roughness < 0.25 ? 0.0 : 0.1 * ( roughness - 0.25 ) );
	return saturate( DG * RECIPROCAL_PI );
}
vec2 DFGApprox( const in vec3 normal, const in vec3 viewDir, const in float roughness ) {
	float dotNV = saturate( dot( normal, viewDir ) );
	const vec4 c0 = vec4( - 1, - 0.0275, - 0.572, 0.022 );
	const vec4 c1 = vec4( 1, 0.0425, 1.04, - 0.04 );
	vec4 r = roughness * c0 + c1;
	float a004 = min( r.x * r.x, exp2( - 9.28 * dotNV ) ) * r.x + r.y;
	vec2 fab = vec2( - 1.04, 1.04 ) * a004 + r.zw;
	return fab;
}
vec3 EnvironmentBRDF( const in vec3 normal, const in vec3 viewDir, const in vec3 specularColor, const in float specularF90, const in float roughness ) {
	vec2 fab = DFGApprox( normal, viewDir, roughness );
	return specularColor * fab.x + specularF90 * fab.y;
}
#ifdef USE_IRIDESCENCE
void computeMultiscatteringIridescence( const in vec3 normal, const in vec3 viewDir, const in vec3 specularColor, const in float specularF90, const in float iridescence, const in vec3 iridescenceF0, const in float roughness, inout vec3 singleScatter, inout vec3 multiScatter ) {
#else
void computeMultiscattering( const in vec3 normal, const in vec3 viewDir, const in vec3 specularColor, const in float specularF90, const in float roughness, inout vec3 singleScatter, inout vec3 multiScatter ) {
#endif
	vec2 fab = DFGApprox( normal, viewDir, roughness );
	#ifdef USE_IRIDESCENCE
		vec3 Fr = mix( specularColor, iridescenceF0, iridescence );
	#else
		vec3 Fr = specularColor;
	#endif
	vec3 FssEss = Fr * fab.x + specularF90 * fab.y;
	float Ess = fab.x + fab.y;
	float Ems = 1.0 - Ess;
	vec3 Favg = Fr + ( 1.0 - Fr ) * 0.047619;	vec3 Fms = FssEss * Favg / ( 1.0 - Ems * Favg );
	singleScatter += FssEss;
	multiScatter += Fms * Ems;
}
#if NUM_RECT_AREA_LIGHTS > 0
	void RE_Direct_RectArea_Physical( const in RectAreaLight rectAreaLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
		vec3 normal = geometryNormal;
		vec3 viewDir = geometryViewDir;
		vec3 position = geometryPosition;
		vec3 lightPos = rectAreaLight.position;
		vec3 halfWidth = rectAreaLight.halfWidth;
		vec3 halfHeight = rectAreaLight.halfHeight;
		vec3 lightColor = rectAreaLight.color;
		float roughness = material.roughness;
		vec3 rectCoords[ 4 ];
		rectCoords[ 0 ] = lightPos + halfWidth - halfHeight;		rectCoords[ 1 ] = lightPos - halfWidth - halfHeight;
		rectCoords[ 2 ] = lightPos - halfWidth + halfHeight;
		rectCoords[ 3 ] = lightPos + halfWidth + halfHeight;
		vec2 uv = LTC_Uv( normal, viewDir, roughness );
		vec4 t1 = texture2D( ltc_1, uv );
		vec4 t2 = texture2D( ltc_2, uv );
		mat3 mInv = mat3(
			vec3( t1.x, 0, t1.y ),
			vec3(    0, 1,    0 ),
			vec3( t1.z, 0, t1.w )
		);
		vec3 fresnel = ( material.specularColor * t2.x + ( vec3( 1.0 ) - material.specularColor ) * t2.y );
		reflectedLight.directSpecular += lightColor * fresnel * LTC_Evaluate( normal, viewDir, position, mInv, rectCoords );
		reflectedLight.directDiffuse += lightColor * material.diffuseColor * LTC_Evaluate( normal, viewDir, position, mat3( 1.0 ), rectCoords );
	}
#endif
void RE_Direct_Physical( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
	float dotNL = saturate( dot( geometryNormal, directLight.direction ) );
	vec3 irradiance = dotNL * directLight.color;
	#ifdef USE_CLEARCOAT
		float dotNLcc = saturate( dot( geometryClearcoatNormal, directLight.direction ) );
		vec3 ccIrradiance = dotNLcc * directLight.color;
		clearcoatSpecularDirect += ccIrradiance * BRDF_GGX_Clearcoat( directLight.direction, geometryViewDir, geometryClearcoatNormal, material );
	#endif
	#ifdef USE_SHEEN
		sheenSpecularDirect += irradiance * BRDF_Sheen( directLight.direction, geometryViewDir, geometryNormal, material.sheenColor, material.sheenRoughness );
	#endif
	reflectedLight.directSpecular += irradiance * BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, material );
	reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
}
void RE_IndirectDiffuse_Physical( const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
	reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
}
void RE_IndirectSpecular_Physical( const in vec3 radiance, const in vec3 irradiance, const in vec3 clearcoatRadiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
	#ifdef USE_CLEARCOAT
		clearcoatSpecularIndirect += clearcoatRadiance * EnvironmentBRDF( geometryClearcoatNormal, geometryViewDir, material.clearcoatF0, material.clearcoatF90, material.clearcoatRoughness );
	#endif
	#ifdef USE_SHEEN
		sheenSpecularIndirect += irradiance * material.sheenColor * IBLSheenBRDF( geometryNormal, geometryViewDir, material.sheenRoughness );
	#endif
	vec3 singleScattering = vec3( 0.0 );
	vec3 multiScattering = vec3( 0.0 );
	vec3 cosineWeightedIrradiance = irradiance * RECIPROCAL_PI;
	#ifdef USE_IRIDESCENCE
		computeMultiscatteringIridescence( geometryNormal, geometryViewDir, material.specularColor, material.specularF90, material.iridescence, material.iridescenceFresnel, material.roughness, singleScattering, multiScattering );
	#else
		computeMultiscattering( geometryNormal, geometryViewDir, material.specularColor, material.specularF90, material.roughness, singleScattering, multiScattering );
	#endif
	vec3 totalScattering = singleScattering + multiScattering;
	vec3 diffuse = material.diffuseColor * ( 1.0 - max( max( totalScattering.r, totalScattering.g ), totalScattering.b ) );
	reflectedLight.indirectSpecular += radiance * singleScattering;
	reflectedLight.indirectSpecular += multiScattering * cosineWeightedIrradiance;
	reflectedLight.indirectDiffuse += diffuse * cosineWeightedIrradiance;
}
#define RE_Direct				RE_Direct_Physical
#define RE_Direct_RectArea		RE_Direct_RectArea_Physical
#define RE_IndirectDiffuse		RE_IndirectDiffuse_Physical
#define RE_IndirectSpecular		RE_IndirectSpecular_Physical
float computeSpecularOcclusion( const in float dotNV, const in float ambientOcclusion, const in float roughness ) {
	return saturate( pow( dotNV + ambientOcclusion, exp2( - 16.0 * roughness - 1.0 ) ) - 1.0 + ambientOcclusion );
}`,fs=`
vec3 geometryPosition = - vViewPosition;
vec3 geometryNormal = normal;
vec3 geometryViewDir = ( isOrthographic ) ? vec3( 0, 0, 1 ) : normalize( vViewPosition );
vec3 geometryClearcoatNormal = vec3( 0.0 );
#ifdef USE_CLEARCOAT
	geometryClearcoatNormal = clearcoatNormal;
#endif
#ifdef USE_IRIDESCENCE
	float dotNVi = saturate( dot( normal, geometryViewDir ) );
	if ( material.iridescenceThickness == 0.0 ) {
		material.iridescence = 0.0;
	} else {
		material.iridescence = saturate( material.iridescence );
	}
	if ( material.iridescence > 0.0 ) {
		material.iridescenceFresnel = evalIridescence( 1.0, material.iridescenceIOR, dotNVi, material.iridescenceThickness, material.specularColor );
		material.iridescenceF0 = Schlick_to_F0( material.iridescenceFresnel, 1.0, dotNVi );
	}
#endif
IncidentLight directLight;
#if ( NUM_POINT_LIGHTS > 0 ) && defined( RE_Direct )
	PointLight pointLight;
	#if defined( USE_SHADOWMAP ) && NUM_POINT_LIGHT_SHADOWS > 0
	PointLightShadow pointLightShadow;
	#endif
	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_POINT_LIGHTS; i ++ ) {
		pointLight = pointLights[ i ];
		getPointLightInfo( pointLight, geometryPosition, directLight );
		#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_POINT_LIGHT_SHADOWS )
		pointLightShadow = pointLightShadows[ i ];
		directLight.color *= ( directLight.visible && receiveShadow ) ? getPointShadow( pointShadowMap[ i ], pointLightShadow.shadowMapSize, pointLightShadow.shadowIntensity, pointLightShadow.shadowBias, pointLightShadow.shadowRadius, vPointShadowCoord[ i ], pointLightShadow.shadowCameraNear, pointLightShadow.shadowCameraFar ) : 1.0;
		#endif
		RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
	}
	#pragma unroll_loop_end
#endif
#if ( NUM_SPOT_LIGHTS > 0 ) && defined( RE_Direct )
	SpotLight spotLight;
	vec4 spotColor;
	vec3 spotLightCoord;
	bool inSpotLightMap;
	#if defined( USE_SHADOWMAP ) && NUM_SPOT_LIGHT_SHADOWS > 0
	SpotLightShadow spotLightShadow;
	#endif
	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_SPOT_LIGHTS; i ++ ) {
		spotLight = spotLights[ i ];
		getSpotLightInfo( spotLight, geometryPosition, directLight );
		#if ( UNROLLED_LOOP_INDEX < NUM_SPOT_LIGHT_SHADOWS_WITH_MAPS )
		#define SPOT_LIGHT_MAP_INDEX UNROLLED_LOOP_INDEX
		#elif ( UNROLLED_LOOP_INDEX < NUM_SPOT_LIGHT_SHADOWS )
		#define SPOT_LIGHT_MAP_INDEX NUM_SPOT_LIGHT_MAPS
		#else
		#define SPOT_LIGHT_MAP_INDEX ( UNROLLED_LOOP_INDEX - NUM_SPOT_LIGHT_SHADOWS + NUM_SPOT_LIGHT_SHADOWS_WITH_MAPS )
		#endif
		#if ( SPOT_LIGHT_MAP_INDEX < NUM_SPOT_LIGHT_MAPS )
			spotLightCoord = vSpotLightCoord[ i ].xyz / vSpotLightCoord[ i ].w;
			inSpotLightMap = all( lessThan( abs( spotLightCoord * 2. - 1. ), vec3( 1.0 ) ) );
			spotColor = texture2D( spotLightMap[ SPOT_LIGHT_MAP_INDEX ], spotLightCoord.xy );
			directLight.color = inSpotLightMap ? directLight.color * spotColor.rgb : directLight.color;
		#endif
		#undef SPOT_LIGHT_MAP_INDEX
		#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_SPOT_LIGHT_SHADOWS )
		spotLightShadow = spotLightShadows[ i ];
		directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( spotShadowMap[ i ], spotLightShadow.shadowMapSize, spotLightShadow.shadowIntensity, spotLightShadow.shadowBias, spotLightShadow.shadowRadius, vSpotLightCoord[ i ] ) : 1.0;
		#endif
		RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
	}
	#pragma unroll_loop_end
#endif
#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )
	DirectionalLight directionalLight;
	#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
	DirectionalLightShadow directionalLightShadow;
	#endif
	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_DIR_LIGHTS; i ++ ) {
		directionalLight = directionalLights[ i ];
		getDirectionalLightInfo( directionalLight, directLight );
		#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )
		directionalLightShadow = directionalLightShadows[ i ];
		directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;
		#endif
		RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
	}
	#pragma unroll_loop_end
#endif
#if ( NUM_RECT_AREA_LIGHTS > 0 ) && defined( RE_Direct_RectArea )
	RectAreaLight rectAreaLight;
	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_RECT_AREA_LIGHTS; i ++ ) {
		rectAreaLight = rectAreaLights[ i ];
		RE_Direct_RectArea( rectAreaLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
	}
	#pragma unroll_loop_end
#endif
#if defined( RE_IndirectDiffuse )
	vec3 iblIrradiance = vec3( 0.0 );
	vec3 irradiance = getAmbientLightIrradiance( ambientLightColor );
	#if defined( USE_LIGHT_PROBES )
		irradiance += getLightProbeIrradiance( lightProbe, geometryNormal );
	#endif
	#if ( NUM_HEMI_LIGHTS > 0 )
		#pragma unroll_loop_start
		for ( int i = 0; i < NUM_HEMI_LIGHTS; i ++ ) {
			irradiance += getHemisphereLightIrradiance( hemisphereLights[ i ], geometryNormal );
		}
		#pragma unroll_loop_end
	#endif
#endif
#if defined( RE_IndirectSpecular )
	vec3 radiance = vec3( 0.0 );
	vec3 clearcoatRadiance = vec3( 0.0 );
#endif`,ds=`#if defined( RE_IndirectDiffuse )
	#ifdef USE_LIGHTMAP
		vec4 lightMapTexel = texture2D( lightMap, vLightMapUv );
		vec3 lightMapIrradiance = lightMapTexel.rgb * lightMapIntensity;
		irradiance += lightMapIrradiance;
	#endif
	#if defined( USE_ENVMAP ) && defined( STANDARD ) && defined( ENVMAP_TYPE_CUBE_UV )
		iblIrradiance += getIBLIrradiance( geometryNormal );
	#endif
#endif
#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
	#ifdef USE_ANISOTROPY
		radiance += getIBLAnisotropyRadiance( geometryViewDir, geometryNormal, material.roughness, material.anisotropyB, material.anisotropy );
	#else
		radiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );
	#endif
	#ifdef USE_CLEARCOAT
		clearcoatRadiance += getIBLRadiance( geometryViewDir, geometryClearcoatNormal, material.clearcoatRoughness );
	#endif
#endif`,us=`#if defined( RE_IndirectDiffuse )
	RE_IndirectDiffuse( irradiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
#endif
#if defined( RE_IndirectSpecular )
	RE_IndirectSpecular( radiance, iblIrradiance, clearcoatRadiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
#endif`,ps=`#if defined( USE_LOGDEPTHBUF )
	gl_FragDepth = vIsPerspective == 0.0 ? gl_FragCoord.z : log2( vFragDepth ) * logDepthBufFC * 0.5;
#endif`,hs=`#if defined( USE_LOGDEPTHBUF )
	uniform float logDepthBufFC;
	varying float vFragDepth;
	varying float vIsPerspective;
#endif`,ms=`#ifdef USE_LOGDEPTHBUF
	varying float vFragDepth;
	varying float vIsPerspective;
#endif`,_s=`#ifdef USE_LOGDEPTHBUF
	vFragDepth = 1.0 + gl_Position.w;
	vIsPerspective = float( isPerspectiveMatrix( projectionMatrix ) );
#endif`,vs=`#ifdef USE_MAP
	vec4 sampledDiffuseColor = texture2D( map, vMapUv );
	#ifdef DECODE_VIDEO_TEXTURE
		sampledDiffuseColor = sRGBTransferEOTF( sampledDiffuseColor );
	#endif
	diffuseColor *= sampledDiffuseColor;
#endif`,gs=`#ifdef USE_MAP
	uniform sampler2D map;
#endif`,Ss=`#if defined( USE_MAP ) || defined( USE_ALPHAMAP )
	#if defined( USE_POINTS_UV )
		vec2 uv = vUv;
	#else
		vec2 uv = ( uvTransform * vec3( gl_PointCoord.x, 1.0 - gl_PointCoord.y, 1 ) ).xy;
	#endif
#endif
#ifdef USE_MAP
	diffuseColor *= texture2D( map, uv );
#endif
#ifdef USE_ALPHAMAP
	diffuseColor.a *= texture2D( alphaMap, uv ).g;
#endif`,Es=`#if defined( USE_POINTS_UV )
	varying vec2 vUv;
#else
	#if defined( USE_MAP ) || defined( USE_ALPHAMAP )
		uniform mat3 uvTransform;
	#endif
#endif
#ifdef USE_MAP
	uniform sampler2D map;
#endif
#ifdef USE_ALPHAMAP
	uniform sampler2D alphaMap;
#endif`,Ms=`float metalnessFactor = metalness;
#ifdef USE_METALNESSMAP
	vec4 texelMetalness = texture2D( metalnessMap, vMetalnessMapUv );
	metalnessFactor *= texelMetalness.b;
#endif`,Ts=`#ifdef USE_METALNESSMAP
	uniform sampler2D metalnessMap;
#endif`,xs=`#ifdef USE_INSTANCING_MORPH
	float morphTargetInfluences[ MORPHTARGETS_COUNT ];
	float morphTargetBaseInfluence = texelFetch( morphTexture, ivec2( 0, gl_InstanceID ), 0 ).r;
	for ( int i = 0; i < MORPHTARGETS_COUNT; i ++ ) {
		morphTargetInfluences[i] =  texelFetch( morphTexture, ivec2( i + 1, gl_InstanceID ), 0 ).r;
	}
#endif`,As=`#if defined( USE_MORPHCOLORS )
	vColor *= morphTargetBaseInfluence;
	for ( int i = 0; i < MORPHTARGETS_COUNT; i ++ ) {
		#if defined( USE_COLOR_ALPHA )
			if ( morphTargetInfluences[ i ] != 0.0 ) vColor += getMorph( gl_VertexID, i, 2 ) * morphTargetInfluences[ i ];
		#elif defined( USE_COLOR )
			if ( morphTargetInfluences[ i ] != 0.0 ) vColor += getMorph( gl_VertexID, i, 2 ).rgb * morphTargetInfluences[ i ];
		#endif
	}
#endif`,Rs=`#ifdef USE_MORPHNORMALS
	objectNormal *= morphTargetBaseInfluence;
	for ( int i = 0; i < MORPHTARGETS_COUNT; i ++ ) {
		if ( morphTargetInfluences[ i ] != 0.0 ) objectNormal += getMorph( gl_VertexID, i, 1 ).xyz * morphTargetInfluences[ i ];
	}
#endif`,Cs=`#ifdef USE_MORPHTARGETS
	#ifndef USE_INSTANCING_MORPH
		uniform float morphTargetBaseInfluence;
		uniform float morphTargetInfluences[ MORPHTARGETS_COUNT ];
	#endif
	uniform sampler2DArray morphTargetsTexture;
	uniform ivec2 morphTargetsTextureSize;
	vec4 getMorph( const in int vertexIndex, const in int morphTargetIndex, const in int offset ) {
		int texelIndex = vertexIndex * MORPHTARGETS_TEXTURE_STRIDE + offset;
		int y = texelIndex / morphTargetsTextureSize.x;
		int x = texelIndex - y * morphTargetsTextureSize.x;
		ivec3 morphUV = ivec3( x, y, morphTargetIndex );
		return texelFetch( morphTargetsTexture, morphUV, 0 );
	}
#endif`,bs=`#ifdef USE_MORPHTARGETS
	transformed *= morphTargetBaseInfluence;
	for ( int i = 0; i < MORPHTARGETS_COUNT; i ++ ) {
		if ( morphTargetInfluences[ i ] != 0.0 ) transformed += getMorph( gl_VertexID, i, 0 ).xyz * morphTargetInfluences[ i ];
	}
#endif`,Ps=`float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;
#ifdef FLAT_SHADED
	vec3 fdx = dFdx( vViewPosition );
	vec3 fdy = dFdy( vViewPosition );
	vec3 normal = normalize( cross( fdx, fdy ) );
#else
	vec3 normal = normalize( vNormal );
	#ifdef DOUBLE_SIDED
		normal *= faceDirection;
	#endif
#endif
#if defined( USE_NORMALMAP_TANGENTSPACE ) || defined( USE_CLEARCOAT_NORMALMAP ) || defined( USE_ANISOTROPY )
	#ifdef USE_TANGENT
		mat3 tbn = mat3( normalize( vTangent ), normalize( vBitangent ), normal );
	#else
		mat3 tbn = getTangentFrame( - vViewPosition, normal,
		#if defined( USE_NORMALMAP )
			vNormalMapUv
		#elif defined( USE_CLEARCOAT_NORMALMAP )
			vClearcoatNormalMapUv
		#else
			vUv
		#endif
		);
	#endif
	#if defined( DOUBLE_SIDED ) && ! defined( FLAT_SHADED )
		tbn[0] *= faceDirection;
		tbn[1] *= faceDirection;
	#endif
#endif
#ifdef USE_CLEARCOAT_NORMALMAP
	#ifdef USE_TANGENT
		mat3 tbn2 = mat3( normalize( vTangent ), normalize( vBitangent ), normal );
	#else
		mat3 tbn2 = getTangentFrame( - vViewPosition, normal, vClearcoatNormalMapUv );
	#endif
	#if defined( DOUBLE_SIDED ) && ! defined( FLAT_SHADED )
		tbn2[0] *= faceDirection;
		tbn2[1] *= faceDirection;
	#endif
#endif
vec3 nonPerturbedNormal = normal;`,Ls=`#ifdef USE_NORMALMAP_OBJECTSPACE
	normal = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
	#ifdef FLIP_SIDED
		normal = - normal;
	#endif
	#ifdef DOUBLE_SIDED
		normal = normal * faceDirection;
	#endif
	normal = normalize( normalMatrix * normal );
#elif defined( USE_NORMALMAP_TANGENTSPACE )
	vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
	mapN.xy *= normalScale;
	normal = normalize( tbn * mapN );
#elif defined( USE_BUMPMAP )
	normal = perturbNormalArb( - vViewPosition, normal, dHdxy_fwd(), faceDirection );
#endif`,Us=`#ifndef FLAT_SHADED
	varying vec3 vNormal;
	#ifdef USE_TANGENT
		varying vec3 vTangent;
		varying vec3 vBitangent;
	#endif
#endif`,Ds=`#ifndef FLAT_SHADED
	varying vec3 vNormal;
	#ifdef USE_TANGENT
		varying vec3 vTangent;
		varying vec3 vBitangent;
	#endif
#endif`,ws=`#ifndef FLAT_SHADED
	vNormal = normalize( transformedNormal );
	#ifdef USE_TANGENT
		vTangent = normalize( transformedTangent );
		vBitangent = normalize( cross( vNormal, vTangent ) * tangent.w );
	#endif
#endif`,Is=`#ifdef USE_NORMALMAP
	uniform sampler2D normalMap;
	uniform vec2 normalScale;
#endif
#ifdef USE_NORMALMAP_OBJECTSPACE
	uniform mat3 normalMatrix;
#endif
#if ! defined ( USE_TANGENT ) && ( defined ( USE_NORMALMAP_TANGENTSPACE ) || defined ( USE_CLEARCOAT_NORMALMAP ) || defined( USE_ANISOTROPY ) )
	mat3 getTangentFrame( vec3 eye_pos, vec3 surf_norm, vec2 uv ) {
		vec3 q0 = dFdx( eye_pos.xyz );
		vec3 q1 = dFdy( eye_pos.xyz );
		vec2 st0 = dFdx( uv.st );
		vec2 st1 = dFdy( uv.st );
		vec3 N = surf_norm;
		vec3 q1perp = cross( q1, N );
		vec3 q0perp = cross( N, q0 );
		vec3 T = q1perp * st0.x + q0perp * st1.x;
		vec3 B = q1perp * st0.y + q0perp * st1.y;
		float det = max( dot( T, T ), dot( B, B ) );
		float scale = ( det == 0.0 ) ? 0.0 : inversesqrt( det );
		return mat3( T * scale, B * scale, N );
	}
#endif`,ys=`#ifdef USE_CLEARCOAT
	vec3 clearcoatNormal = nonPerturbedNormal;
#endif`,Ns=`#ifdef USE_CLEARCOAT_NORMALMAP
	vec3 clearcoatMapN = texture2D( clearcoatNormalMap, vClearcoatNormalMapUv ).xyz * 2.0 - 1.0;
	clearcoatMapN.xy *= clearcoatNormalScale;
	clearcoatNormal = normalize( tbn2 * clearcoatMapN );
#endif`,Os=`#ifdef USE_CLEARCOATMAP
	uniform sampler2D clearcoatMap;
#endif
#ifdef USE_CLEARCOAT_NORMALMAP
	uniform sampler2D clearcoatNormalMap;
	uniform vec2 clearcoatNormalScale;
#endif
#ifdef USE_CLEARCOAT_ROUGHNESSMAP
	uniform sampler2D clearcoatRoughnessMap;
#endif`,Fs=`#ifdef USE_IRIDESCENCEMAP
	uniform sampler2D iridescenceMap;
#endif
#ifdef USE_IRIDESCENCE_THICKNESSMAP
	uniform sampler2D iridescenceThicknessMap;
#endif`,Bs=`#ifdef OPAQUE
diffuseColor.a = 1.0;
#endif
#ifdef USE_TRANSMISSION
diffuseColor.a *= material.transmissionAlpha;
#endif
gl_FragColor = vec4( outgoingLight, diffuseColor.a );`,Gs=`vec3 packNormalToRGB( const in vec3 normal ) {
	return normalize( normal ) * 0.5 + 0.5;
}
vec3 unpackRGBToNormal( const in vec3 rgb ) {
	return 2.0 * rgb.xyz - 1.0;
}
const float PackUpscale = 256. / 255.;const float UnpackDownscale = 255. / 256.;const float ShiftRight8 = 1. / 256.;
const float Inv255 = 1. / 255.;
const vec4 PackFactors = vec4( 1.0, 256.0, 256.0 * 256.0, 256.0 * 256.0 * 256.0 );
const vec2 UnpackFactors2 = vec2( UnpackDownscale, 1.0 / PackFactors.g );
const vec3 UnpackFactors3 = vec3( UnpackDownscale / PackFactors.rg, 1.0 / PackFactors.b );
const vec4 UnpackFactors4 = vec4( UnpackDownscale / PackFactors.rgb, 1.0 / PackFactors.a );
vec4 packDepthToRGBA( const in float v ) {
	if( v <= 0.0 )
		return vec4( 0., 0., 0., 0. );
	if( v >= 1.0 )
		return vec4( 1., 1., 1., 1. );
	float vuf;
	float af = modf( v * PackFactors.a, vuf );
	float bf = modf( vuf * ShiftRight8, vuf );
	float gf = modf( vuf * ShiftRight8, vuf );
	return vec4( vuf * Inv255, gf * PackUpscale, bf * PackUpscale, af );
}
vec3 packDepthToRGB( const in float v ) {
	if( v <= 0.0 )
		return vec3( 0., 0., 0. );
	if( v >= 1.0 )
		return vec3( 1., 1., 1. );
	float vuf;
	float bf = modf( v * PackFactors.b, vuf );
	float gf = modf( vuf * ShiftRight8, vuf );
	return vec3( vuf * Inv255, gf * PackUpscale, bf );
}
vec2 packDepthToRG( const in float v ) {
	if( v <= 0.0 )
		return vec2( 0., 0. );
	if( v >= 1.0 )
		return vec2( 1., 1. );
	float vuf;
	float gf = modf( v * 256., vuf );
	return vec2( vuf * Inv255, gf );
}
float unpackRGBAToDepth( const in vec4 v ) {
	return dot( v, UnpackFactors4 );
}
float unpackRGBToDepth( const in vec3 v ) {
	return dot( v, UnpackFactors3 );
}
float unpackRGToDepth( const in vec2 v ) {
	return v.r * UnpackFactors2.r + v.g * UnpackFactors2.g;
}
vec4 pack2HalfToRGBA( const in vec2 v ) {
	vec4 r = vec4( v.x, fract( v.x * 255.0 ), v.y, fract( v.y * 255.0 ) );
	return vec4( r.x - r.y / 255.0, r.y, r.z - r.w / 255.0, r.w );
}
vec2 unpackRGBATo2Half( const in vec4 v ) {
	return vec2( v.x + ( v.y / 255.0 ), v.z + ( v.w / 255.0 ) );
}
float viewZToOrthographicDepth( const in float viewZ, const in float near, const in float far ) {
	return ( viewZ + near ) / ( near - far );
}
float orthographicDepthToViewZ( const in float depth, const in float near, const in float far ) {
	return depth * ( near - far ) - near;
}
float viewZToPerspectiveDepth( const in float viewZ, const in float near, const in float far ) {
	return ( ( near + viewZ ) * far ) / ( ( far - near ) * viewZ );
}
float perspectiveDepthToViewZ( const in float depth, const in float near, const in float far ) {
	return ( near * far ) / ( ( far - near ) * depth - far );
}`,Hs=`#ifdef PREMULTIPLIED_ALPHA
	gl_FragColor.rgb *= gl_FragColor.a;
#endif`,Vs=`vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
	mvPosition = batchingMatrix * mvPosition;
#endif
#ifdef USE_INSTANCING
	mvPosition = instanceMatrix * mvPosition;
#endif
mvPosition = modelViewMatrix * mvPosition;
gl_Position = projectionMatrix * mvPosition;`,ks=`#ifdef DITHERING
	gl_FragColor.rgb = dithering( gl_FragColor.rgb );
#endif`,zs=`#ifdef DITHERING
	vec3 dithering( vec3 color ) {
		float grid_position = rand( gl_FragCoord.xy );
		vec3 dither_shift_RGB = vec3( 0.25 / 255.0, -0.25 / 255.0, 0.25 / 255.0 );
		dither_shift_RGB = mix( 2.0 * dither_shift_RGB, -2.0 * dither_shift_RGB, grid_position );
		return color + dither_shift_RGB;
	}
#endif`,Ws=`float roughnessFactor = roughness;
#ifdef USE_ROUGHNESSMAP
	vec4 texelRoughness = texture2D( roughnessMap, vRoughnessMapUv );
	roughnessFactor *= texelRoughness.g;
#endif`,Xs=`#ifdef USE_ROUGHNESSMAP
	uniform sampler2D roughnessMap;
#endif`,Ys=`#if NUM_SPOT_LIGHT_COORDS > 0
	varying vec4 vSpotLightCoord[ NUM_SPOT_LIGHT_COORDS ];
#endif
#if NUM_SPOT_LIGHT_MAPS > 0
	uniform sampler2D spotLightMap[ NUM_SPOT_LIGHT_MAPS ];
#endif
#ifdef USE_SHADOWMAP
	#if NUM_DIR_LIGHT_SHADOWS > 0
		uniform sampler2D directionalShadowMap[ NUM_DIR_LIGHT_SHADOWS ];
		varying vec4 vDirectionalShadowCoord[ NUM_DIR_LIGHT_SHADOWS ];
		struct DirectionalLightShadow {
			float shadowIntensity;
			float shadowBias;
			float shadowNormalBias;
			float shadowRadius;
			vec2 shadowMapSize;
		};
		uniform DirectionalLightShadow directionalLightShadows[ NUM_DIR_LIGHT_SHADOWS ];
	#endif
	#if NUM_SPOT_LIGHT_SHADOWS > 0
		uniform sampler2D spotShadowMap[ NUM_SPOT_LIGHT_SHADOWS ];
		struct SpotLightShadow {
			float shadowIntensity;
			float shadowBias;
			float shadowNormalBias;
			float shadowRadius;
			vec2 shadowMapSize;
		};
		uniform SpotLightShadow spotLightShadows[ NUM_SPOT_LIGHT_SHADOWS ];
	#endif
	#if NUM_POINT_LIGHT_SHADOWS > 0
		uniform sampler2D pointShadowMap[ NUM_POINT_LIGHT_SHADOWS ];
		varying vec4 vPointShadowCoord[ NUM_POINT_LIGHT_SHADOWS ];
		struct PointLightShadow {
			float shadowIntensity;
			float shadowBias;
			float shadowNormalBias;
			float shadowRadius;
			vec2 shadowMapSize;
			float shadowCameraNear;
			float shadowCameraFar;
		};
		uniform PointLightShadow pointLightShadows[ NUM_POINT_LIGHT_SHADOWS ];
	#endif
	float texture2DCompare( sampler2D depths, vec2 uv, float compare ) {
		return step( compare, unpackRGBAToDepth( texture2D( depths, uv ) ) );
	}
	vec2 texture2DDistribution( sampler2D shadow, vec2 uv ) {
		return unpackRGBATo2Half( texture2D( shadow, uv ) );
	}
	float VSMShadow (sampler2D shadow, vec2 uv, float compare ){
		float occlusion = 1.0;
		vec2 distribution = texture2DDistribution( shadow, uv );
		float hard_shadow = step( compare , distribution.x );
		if (hard_shadow != 1.0 ) {
			float distance = compare - distribution.x ;
			float variance = max( 0.00000, distribution.y * distribution.y );
			float softness_probability = variance / (variance + distance * distance );			softness_probability = clamp( ( softness_probability - 0.3 ) / ( 0.95 - 0.3 ), 0.0, 1.0 );			occlusion = clamp( max( hard_shadow, softness_probability ), 0.0, 1.0 );
		}
		return occlusion;
	}
	float getShadow( sampler2D shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {
		float shadow = 1.0;
		shadowCoord.xyz /= shadowCoord.w;
		shadowCoord.z += shadowBias;
		bool inFrustum = shadowCoord.x >= 0.0 && shadowCoord.x <= 1.0 && shadowCoord.y >= 0.0 && shadowCoord.y <= 1.0;
		bool frustumTest = inFrustum && shadowCoord.z <= 1.0;
		if ( frustumTest ) {
		#if defined( SHADOWMAP_TYPE_PCF )
			vec2 texelSize = vec2( 1.0 ) / shadowMapSize;
			float dx0 = - texelSize.x * shadowRadius;
			float dy0 = - texelSize.y * shadowRadius;
			float dx1 = + texelSize.x * shadowRadius;
			float dy1 = + texelSize.y * shadowRadius;
			float dx2 = dx0 / 2.0;
			float dy2 = dy0 / 2.0;
			float dx3 = dx1 / 2.0;
			float dy3 = dy1 / 2.0;
			shadow = (
				texture2DCompare( shadowMap, shadowCoord.xy + vec2( dx0, dy0 ), shadowCoord.z ) +
				texture2DCompare( shadowMap, shadowCoord.xy + vec2( 0.0, dy0 ), shadowCoord.z ) +
				texture2DCompare( shadowMap, shadowCoord.xy + vec2( dx1, dy0 ), shadowCoord.z ) +
				texture2DCompare( shadowMap, shadowCoord.xy + vec2( dx2, dy2 ), shadowCoord.z ) +
				texture2DCompare( shadowMap, shadowCoord.xy + vec2( 0.0, dy2 ), shadowCoord.z ) +
				texture2DCompare( shadowMap, shadowCoord.xy + vec2( dx3, dy2 ), shadowCoord.z ) +
				texture2DCompare( shadowMap, shadowCoord.xy + vec2( dx0, 0.0 ), shadowCoord.z ) +
				texture2DCompare( shadowMap, shadowCoord.xy + vec2( dx2, 0.0 ), shadowCoord.z ) +
				texture2DCompare( shadowMap, shadowCoord.xy, shadowCoord.z ) +
				texture2DCompare( shadowMap, shadowCoord.xy + vec2( dx3, 0.0 ), shadowCoord.z ) +
				texture2DCompare( shadowMap, shadowCoord.xy + vec2( dx1, 0.0 ), shadowCoord.z ) +
				texture2DCompare( shadowMap, shadowCoord.xy + vec2( dx2, dy3 ), shadowCoord.z ) +
				texture2DCompare( shadowMap, shadowCoord.xy + vec2( 0.0, dy3 ), shadowCoord.z ) +
				texture2DCompare( shadowMap, shadowCoord.xy + vec2( dx3, dy3 ), shadowCoord.z ) +
				texture2DCompare( shadowMap, shadowCoord.xy + vec2( dx0, dy1 ), shadowCoord.z ) +
				texture2DCompare( shadowMap, shadowCoord.xy + vec2( 0.0, dy1 ), shadowCoord.z ) +
				texture2DCompare( shadowMap, shadowCoord.xy + vec2( dx1, dy1 ), shadowCoord.z )
			) * ( 1.0 / 17.0 );
		#elif defined( SHADOWMAP_TYPE_PCF_SOFT )
			vec2 texelSize = vec2( 1.0 ) / shadowMapSize;
			float dx = texelSize.x;
			float dy = texelSize.y;
			vec2 uv = shadowCoord.xy;
			vec2 f = fract( uv * shadowMapSize + 0.5 );
			uv -= f * texelSize;
			shadow = (
				texture2DCompare( shadowMap, uv, shadowCoord.z ) +
				texture2DCompare( shadowMap, uv + vec2( dx, 0.0 ), shadowCoord.z ) +
				texture2DCompare( shadowMap, uv + vec2( 0.0, dy ), shadowCoord.z ) +
				texture2DCompare( shadowMap, uv + texelSize, shadowCoord.z ) +
				mix( texture2DCompare( shadowMap, uv + vec2( -dx, 0.0 ), shadowCoord.z ),
					 texture2DCompare( shadowMap, uv + vec2( 2.0 * dx, 0.0 ), shadowCoord.z ),
					 f.x ) +
				mix( texture2DCompare( shadowMap, uv + vec2( -dx, dy ), shadowCoord.z ),
					 texture2DCompare( shadowMap, uv + vec2( 2.0 * dx, dy ), shadowCoord.z ),
					 f.x ) +
				mix( texture2DCompare( shadowMap, uv + vec2( 0.0, -dy ), shadowCoord.z ),
					 texture2DCompare( shadowMap, uv + vec2( 0.0, 2.0 * dy ), shadowCoord.z ),
					 f.y ) +
				mix( texture2DCompare( shadowMap, uv + vec2( dx, -dy ), shadowCoord.z ),
					 texture2DCompare( shadowMap, uv + vec2( dx, 2.0 * dy ), shadowCoord.z ),
					 f.y ) +
				mix( mix( texture2DCompare( shadowMap, uv + vec2( -dx, -dy ), shadowCoord.z ),
						  texture2DCompare( shadowMap, uv + vec2( 2.0 * dx, -dy ), shadowCoord.z ),
						  f.x ),
					 mix( texture2DCompare( shadowMap, uv + vec2( -dx, 2.0 * dy ), shadowCoord.z ),
						  texture2DCompare( shadowMap, uv + vec2( 2.0 * dx, 2.0 * dy ), shadowCoord.z ),
						  f.x ),
					 f.y )
			) * ( 1.0 / 9.0 );
		#elif defined( SHADOWMAP_TYPE_VSM )
			shadow = VSMShadow( shadowMap, shadowCoord.xy, shadowCoord.z );
		#else
			shadow = texture2DCompare( shadowMap, shadowCoord.xy, shadowCoord.z );
		#endif
		}
		return mix( 1.0, shadow, shadowIntensity );
	}
	vec2 cubeToUV( vec3 v, float texelSizeY ) {
		vec3 absV = abs( v );
		float scaleToCube = 1.0 / max( absV.x, max( absV.y, absV.z ) );
		absV *= scaleToCube;
		v *= scaleToCube * ( 1.0 - 2.0 * texelSizeY );
		vec2 planar = v.xy;
		float almostATexel = 1.5 * texelSizeY;
		float almostOne = 1.0 - almostATexel;
		if ( absV.z >= almostOne ) {
			if ( v.z > 0.0 )
				planar.x = 4.0 - v.x;
		} else if ( absV.x >= almostOne ) {
			float signX = sign( v.x );
			planar.x = v.z * signX + 2.0 * signX;
		} else if ( absV.y >= almostOne ) {
			float signY = sign( v.y );
			planar.x = v.x + 2.0 * signY + 2.0;
			planar.y = v.z * signY - 2.0;
		}
		return vec2( 0.125, 0.25 ) * planar + vec2( 0.375, 0.75 );
	}
	float getPointShadow( sampler2D shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord, float shadowCameraNear, float shadowCameraFar ) {
		float shadow = 1.0;
		vec3 lightToPosition = shadowCoord.xyz;
		
		float lightToPositionLength = length( lightToPosition );
		if ( lightToPositionLength - shadowCameraFar <= 0.0 && lightToPositionLength - shadowCameraNear >= 0.0 ) {
			float dp = ( lightToPositionLength - shadowCameraNear ) / ( shadowCameraFar - shadowCameraNear );			dp += shadowBias;
			vec3 bd3D = normalize( lightToPosition );
			vec2 texelSize = vec2( 1.0 ) / ( shadowMapSize * vec2( 4.0, 2.0 ) );
			#if defined( SHADOWMAP_TYPE_PCF ) || defined( SHADOWMAP_TYPE_PCF_SOFT ) || defined( SHADOWMAP_TYPE_VSM )
				vec2 offset = vec2( - 1, 1 ) * shadowRadius * texelSize.y;
				shadow = (
					texture2DCompare( shadowMap, cubeToUV( bd3D + offset.xyy, texelSize.y ), dp ) +
					texture2DCompare( shadowMap, cubeToUV( bd3D + offset.yyy, texelSize.y ), dp ) +
					texture2DCompare( shadowMap, cubeToUV( bd3D + offset.xyx, texelSize.y ), dp ) +
					texture2DCompare( shadowMap, cubeToUV( bd3D + offset.yyx, texelSize.y ), dp ) +
					texture2DCompare( shadowMap, cubeToUV( bd3D, texelSize.y ), dp ) +
					texture2DCompare( shadowMap, cubeToUV( bd3D + offset.xxy, texelSize.y ), dp ) +
					texture2DCompare( shadowMap, cubeToUV( bd3D + offset.yxy, texelSize.y ), dp ) +
					texture2DCompare( shadowMap, cubeToUV( bd3D + offset.xxx, texelSize.y ), dp ) +
					texture2DCompare( shadowMap, cubeToUV( bd3D + offset.yxx, texelSize.y ), dp )
				) * ( 1.0 / 9.0 );
			#else
				shadow = texture2DCompare( shadowMap, cubeToUV( bd3D, texelSize.y ), dp );
			#endif
		}
		return mix( 1.0, shadow, shadowIntensity );
	}
#endif`,qs=`#if NUM_SPOT_LIGHT_COORDS > 0
	uniform mat4 spotLightMatrix[ NUM_SPOT_LIGHT_COORDS ];
	varying vec4 vSpotLightCoord[ NUM_SPOT_LIGHT_COORDS ];
#endif
#ifdef USE_SHADOWMAP
	#if NUM_DIR_LIGHT_SHADOWS > 0
		uniform mat4 directionalShadowMatrix[ NUM_DIR_LIGHT_SHADOWS ];
		varying vec4 vDirectionalShadowCoord[ NUM_DIR_LIGHT_SHADOWS ];
		struct DirectionalLightShadow {
			float shadowIntensity;
			float shadowBias;
			float shadowNormalBias;
			float shadowRadius;
			vec2 shadowMapSize;
		};
		uniform DirectionalLightShadow directionalLightShadows[ NUM_DIR_LIGHT_SHADOWS ];
	#endif
	#if NUM_SPOT_LIGHT_SHADOWS > 0
		struct SpotLightShadow {
			float shadowIntensity;
			float shadowBias;
			float shadowNormalBias;
			float shadowRadius;
			vec2 shadowMapSize;
		};
		uniform SpotLightShadow spotLightShadows[ NUM_SPOT_LIGHT_SHADOWS ];
	#endif
	#if NUM_POINT_LIGHT_SHADOWS > 0
		uniform mat4 pointShadowMatrix[ NUM_POINT_LIGHT_SHADOWS ];
		varying vec4 vPointShadowCoord[ NUM_POINT_LIGHT_SHADOWS ];
		struct PointLightShadow {
			float shadowIntensity;
			float shadowBias;
			float shadowNormalBias;
			float shadowRadius;
			vec2 shadowMapSize;
			float shadowCameraNear;
			float shadowCameraFar;
		};
		uniform PointLightShadow pointLightShadows[ NUM_POINT_LIGHT_SHADOWS ];
	#endif
#endif`,Ks=`#if ( defined( USE_SHADOWMAP ) && ( NUM_DIR_LIGHT_SHADOWS > 0 || NUM_POINT_LIGHT_SHADOWS > 0 ) ) || ( NUM_SPOT_LIGHT_COORDS > 0 )
	vec3 shadowWorldNormal = inverseTransformDirection( transformedNormal, viewMatrix );
	vec4 shadowWorldPosition;
#endif
#if defined( USE_SHADOWMAP )
	#if NUM_DIR_LIGHT_SHADOWS > 0
		#pragma unroll_loop_start
		for ( int i = 0; i < NUM_DIR_LIGHT_SHADOWS; i ++ ) {
			shadowWorldPosition = worldPosition + vec4( shadowWorldNormal * directionalLightShadows[ i ].shadowNormalBias, 0 );
			vDirectionalShadowCoord[ i ] = directionalShadowMatrix[ i ] * shadowWorldPosition;
		}
		#pragma unroll_loop_end
	#endif
	#if NUM_POINT_LIGHT_SHADOWS > 0
		#pragma unroll_loop_start
		for ( int i = 0; i < NUM_POINT_LIGHT_SHADOWS; i ++ ) {
			shadowWorldPosition = worldPosition + vec4( shadowWorldNormal * pointLightShadows[ i ].shadowNormalBias, 0 );
			vPointShadowCoord[ i ] = pointShadowMatrix[ i ] * shadowWorldPosition;
		}
		#pragma unroll_loop_end
	#endif
#endif
#if NUM_SPOT_LIGHT_COORDS > 0
	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_SPOT_LIGHT_COORDS; i ++ ) {
		shadowWorldPosition = worldPosition;
		#if ( defined( USE_SHADOWMAP ) && UNROLLED_LOOP_INDEX < NUM_SPOT_LIGHT_SHADOWS )
			shadowWorldPosition.xyz += shadowWorldNormal * spotLightShadows[ i ].shadowNormalBias;
		#endif
		vSpotLightCoord[ i ] = spotLightMatrix[ i ] * shadowWorldPosition;
	}
	#pragma unroll_loop_end
#endif`,$s=`float getShadowMask() {
	float shadow = 1.0;
	#ifdef USE_SHADOWMAP
	#if NUM_DIR_LIGHT_SHADOWS > 0
	DirectionalLightShadow directionalLight;
	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_DIR_LIGHT_SHADOWS; i ++ ) {
		directionalLight = directionalLightShadows[ i ];
		shadow *= receiveShadow ? getShadow( directionalShadowMap[ i ], directionalLight.shadowMapSize, directionalLight.shadowIntensity, directionalLight.shadowBias, directionalLight.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;
	}
	#pragma unroll_loop_end
	#endif
	#if NUM_SPOT_LIGHT_SHADOWS > 0
	SpotLightShadow spotLight;
	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_SPOT_LIGHT_SHADOWS; i ++ ) {
		spotLight = spotLightShadows[ i ];
		shadow *= receiveShadow ? getShadow( spotShadowMap[ i ], spotLight.shadowMapSize, spotLight.shadowIntensity, spotLight.shadowBias, spotLight.shadowRadius, vSpotLightCoord[ i ] ) : 1.0;
	}
	#pragma unroll_loop_end
	#endif
	#if NUM_POINT_LIGHT_SHADOWS > 0
	PointLightShadow pointLight;
	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_POINT_LIGHT_SHADOWS; i ++ ) {
		pointLight = pointLightShadows[ i ];
		shadow *= receiveShadow ? getPointShadow( pointShadowMap[ i ], pointLight.shadowMapSize, pointLight.shadowIntensity, pointLight.shadowBias, pointLight.shadowRadius, vPointShadowCoord[ i ], pointLight.shadowCameraNear, pointLight.shadowCameraFar ) : 1.0;
	}
	#pragma unroll_loop_end
	#endif
	#endif
	return shadow;
}`,Zs=`#ifdef USE_SKINNING
	mat4 boneMatX = getBoneMatrix( skinIndex.x );
	mat4 boneMatY = getBoneMatrix( skinIndex.y );
	mat4 boneMatZ = getBoneMatrix( skinIndex.z );
	mat4 boneMatW = getBoneMatrix( skinIndex.w );
#endif`,Qs=`#ifdef USE_SKINNING
	uniform mat4 bindMatrix;
	uniform mat4 bindMatrixInverse;
	uniform highp sampler2D boneTexture;
	mat4 getBoneMatrix( const in float i ) {
		int size = textureSize( boneTexture, 0 ).x;
		int j = int( i ) * 4;
		int x = j % size;
		int y = j / size;
		vec4 v1 = texelFetch( boneTexture, ivec2( x, y ), 0 );
		vec4 v2 = texelFetch( boneTexture, ivec2( x + 1, y ), 0 );
		vec4 v3 = texelFetch( boneTexture, ivec2( x + 2, y ), 0 );
		vec4 v4 = texelFetch( boneTexture, ivec2( x + 3, y ), 0 );
		return mat4( v1, v2, v3, v4 );
	}
#endif`,Js=`#ifdef USE_SKINNING
	vec4 skinVertex = bindMatrix * vec4( transformed, 1.0 );
	vec4 skinned = vec4( 0.0 );
	skinned += boneMatX * skinVertex * skinWeight.x;
	skinned += boneMatY * skinVertex * skinWeight.y;
	skinned += boneMatZ * skinVertex * skinWeight.z;
	skinned += boneMatW * skinVertex * skinWeight.w;
	transformed = ( bindMatrixInverse * skinned ).xyz;
#endif`,js=`#ifdef USE_SKINNING
	mat4 skinMatrix = mat4( 0.0 );
	skinMatrix += skinWeight.x * boneMatX;
	skinMatrix += skinWeight.y * boneMatY;
	skinMatrix += skinWeight.z * boneMatZ;
	skinMatrix += skinWeight.w * boneMatW;
	skinMatrix = bindMatrixInverse * skinMatrix * bindMatrix;
	objectNormal = vec4( skinMatrix * vec4( objectNormal, 0.0 ) ).xyz;
	#ifdef USE_TANGENT
		objectTangent = vec4( skinMatrix * vec4( objectTangent, 0.0 ) ).xyz;
	#endif
#endif`,el=`float specularStrength;
#ifdef USE_SPECULARMAP
	vec4 texelSpecular = texture2D( specularMap, vSpecularMapUv );
	specularStrength = texelSpecular.r;
#else
	specularStrength = 1.0;
#endif`,tl=`#ifdef USE_SPECULARMAP
	uniform sampler2D specularMap;
#endif`,nl=`#if defined( TONE_MAPPING )
	gl_FragColor.rgb = toneMapping( gl_FragColor.rgb );
#endif`,il=`#ifndef saturate
#define saturate( a ) clamp( a, 0.0, 1.0 )
#endif
uniform float toneMappingExposure;
vec3 LinearToneMapping( vec3 color ) {
	return saturate( toneMappingExposure * color );
}
vec3 ReinhardToneMapping( vec3 color ) {
	color *= toneMappingExposure;
	return saturate( color / ( vec3( 1.0 ) + color ) );
}
vec3 CineonToneMapping( vec3 color ) {
	color *= toneMappingExposure;
	color = max( vec3( 0.0 ), color - 0.004 );
	return pow( ( color * ( 6.2 * color + 0.5 ) ) / ( color * ( 6.2 * color + 1.7 ) + 0.06 ), vec3( 2.2 ) );
}
vec3 RRTAndODTFit( vec3 v ) {
	vec3 a = v * ( v + 0.0245786 ) - 0.000090537;
	vec3 b = v * ( 0.983729 * v + 0.4329510 ) + 0.238081;
	return a / b;
}
vec3 ACESFilmicToneMapping( vec3 color ) {
	const mat3 ACESInputMat = mat3(
		vec3( 0.59719, 0.07600, 0.02840 ),		vec3( 0.35458, 0.90834, 0.13383 ),
		vec3( 0.04823, 0.01566, 0.83777 )
	);
	const mat3 ACESOutputMat = mat3(
		vec3(  1.60475, -0.10208, -0.00327 ),		vec3( -0.53108,  1.10813, -0.07276 ),
		vec3( -0.07367, -0.00605,  1.07602 )
	);
	color *= toneMappingExposure / 0.6;
	color = ACESInputMat * color;
	color = RRTAndODTFit( color );
	color = ACESOutputMat * color;
	return saturate( color );
}
const mat3 LINEAR_REC2020_TO_LINEAR_SRGB = mat3(
	vec3( 1.6605, - 0.1246, - 0.0182 ),
	vec3( - 0.5876, 1.1329, - 0.1006 ),
	vec3( - 0.0728, - 0.0083, 1.1187 )
);
const mat3 LINEAR_SRGB_TO_LINEAR_REC2020 = mat3(
	vec3( 0.6274, 0.0691, 0.0164 ),
	vec3( 0.3293, 0.9195, 0.0880 ),
	vec3( 0.0433, 0.0113, 0.8956 )
);
vec3 agxDefaultContrastApprox( vec3 x ) {
	vec3 x2 = x * x;
	vec3 x4 = x2 * x2;
	return + 15.5 * x4 * x2
		- 40.14 * x4 * x
		+ 31.96 * x4
		- 6.868 * x2 * x
		+ 0.4298 * x2
		+ 0.1191 * x
		- 0.00232;
}
vec3 AgXToneMapping( vec3 color ) {
	const mat3 AgXInsetMatrix = mat3(
		vec3( 0.856627153315983, 0.137318972929847, 0.11189821299995 ),
		vec3( 0.0951212405381588, 0.761241990602591, 0.0767994186031903 ),
		vec3( 0.0482516061458583, 0.101439036467562, 0.811302368396859 )
	);
	const mat3 AgXOutsetMatrix = mat3(
		vec3( 1.1271005818144368, - 0.1413297634984383, - 0.14132976349843826 ),
		vec3( - 0.11060664309660323, 1.157823702216272, - 0.11060664309660294 ),
		vec3( - 0.016493938717834573, - 0.016493938717834257, 1.2519364065950405 )
	);
	const float AgxMinEv = - 12.47393;	const float AgxMaxEv = 4.026069;
	color *= toneMappingExposure;
	color = LINEAR_SRGB_TO_LINEAR_REC2020 * color;
	color = AgXInsetMatrix * color;
	color = max( color, 1e-10 );	color = log2( color );
	color = ( color - AgxMinEv ) / ( AgxMaxEv - AgxMinEv );
	color = clamp( color, 0.0, 1.0 );
	color = agxDefaultContrastApprox( color );
	color = AgXOutsetMatrix * color;
	color = pow( max( vec3( 0.0 ), color ), vec3( 2.2 ) );
	color = LINEAR_REC2020_TO_LINEAR_SRGB * color;
	color = clamp( color, 0.0, 1.0 );
	return color;
}
vec3 NeutralToneMapping( vec3 color ) {
	const float StartCompression = 0.8 - 0.04;
	const float Desaturation = 0.15;
	color *= toneMappingExposure;
	float x = min( color.r, min( color.g, color.b ) );
	float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
	color -= offset;
	float peak = max( color.r, max( color.g, color.b ) );
	if ( peak < StartCompression ) return color;
	float d = 1. - StartCompression;
	float newPeak = 1. - d * d / ( peak + d - StartCompression );
	color *= newPeak / peak;
	float g = 1. - 1. / ( Desaturation * ( peak - newPeak ) + 1. );
	return mix( color, vec3( newPeak ), g );
}
vec3 CustomToneMapping( vec3 color ) { return color; }`,rl=`#ifdef USE_TRANSMISSION
	material.transmission = transmission;
	material.transmissionAlpha = 1.0;
	material.thickness = thickness;
	material.attenuationDistance = attenuationDistance;
	material.attenuationColor = attenuationColor;
	#ifdef USE_TRANSMISSIONMAP
		material.transmission *= texture2D( transmissionMap, vTransmissionMapUv ).r;
	#endif
	#ifdef USE_THICKNESSMAP
		material.thickness *= texture2D( thicknessMap, vThicknessMapUv ).g;
	#endif
	vec3 pos = vWorldPosition;
	vec3 v = normalize( cameraPosition - pos );
	vec3 n = inverseTransformDirection( normal, viewMatrix );
	vec4 transmitted = getIBLVolumeRefraction(
		n, v, material.roughness, material.diffuseColor, material.specularColor, material.specularF90,
		pos, modelMatrix, viewMatrix, projectionMatrix, material.dispersion, material.ior, material.thickness,
		material.attenuationColor, material.attenuationDistance );
	material.transmissionAlpha = mix( material.transmissionAlpha, transmitted.a, material.transmission );
	totalDiffuse = mix( totalDiffuse, transmitted.rgb, material.transmission );
#endif`,al=`#ifdef USE_TRANSMISSION
	uniform float transmission;
	uniform float thickness;
	uniform float attenuationDistance;
	uniform vec3 attenuationColor;
	#ifdef USE_TRANSMISSIONMAP
		uniform sampler2D transmissionMap;
	#endif
	#ifdef USE_THICKNESSMAP
		uniform sampler2D thicknessMap;
	#endif
	uniform vec2 transmissionSamplerSize;
	uniform sampler2D transmissionSamplerMap;
	uniform mat4 modelMatrix;
	uniform mat4 projectionMatrix;
	varying vec3 vWorldPosition;
	float w0( float a ) {
		return ( 1.0 / 6.0 ) * ( a * ( a * ( - a + 3.0 ) - 3.0 ) + 1.0 );
	}
	float w1( float a ) {
		return ( 1.0 / 6.0 ) * ( a *  a * ( 3.0 * a - 6.0 ) + 4.0 );
	}
	float w2( float a ){
		return ( 1.0 / 6.0 ) * ( a * ( a * ( - 3.0 * a + 3.0 ) + 3.0 ) + 1.0 );
	}
	float w3( float a ) {
		return ( 1.0 / 6.0 ) * ( a * a * a );
	}
	float g0( float a ) {
		return w0( a ) + w1( a );
	}
	float g1( float a ) {
		return w2( a ) + w3( a );
	}
	float h0( float a ) {
		return - 1.0 + w1( a ) / ( w0( a ) + w1( a ) );
	}
	float h1( float a ) {
		return 1.0 + w3( a ) / ( w2( a ) + w3( a ) );
	}
	vec4 bicubic( sampler2D tex, vec2 uv, vec4 texelSize, float lod ) {
		uv = uv * texelSize.zw + 0.5;
		vec2 iuv = floor( uv );
		vec2 fuv = fract( uv );
		float g0x = g0( fuv.x );
		float g1x = g1( fuv.x );
		float h0x = h0( fuv.x );
		float h1x = h1( fuv.x );
		float h0y = h0( fuv.y );
		float h1y = h1( fuv.y );
		vec2 p0 = ( vec2( iuv.x + h0x, iuv.y + h0y ) - 0.5 ) * texelSize.xy;
		vec2 p1 = ( vec2( iuv.x + h1x, iuv.y + h0y ) - 0.5 ) * texelSize.xy;
		vec2 p2 = ( vec2( iuv.x + h0x, iuv.y + h1y ) - 0.5 ) * texelSize.xy;
		vec2 p3 = ( vec2( iuv.x + h1x, iuv.y + h1y ) - 0.5 ) * texelSize.xy;
		return g0( fuv.y ) * ( g0x * textureLod( tex, p0, lod ) + g1x * textureLod( tex, p1, lod ) ) +
			g1( fuv.y ) * ( g0x * textureLod( tex, p2, lod ) + g1x * textureLod( tex, p3, lod ) );
	}
	vec4 textureBicubic( sampler2D sampler, vec2 uv, float lod ) {
		vec2 fLodSize = vec2( textureSize( sampler, int( lod ) ) );
		vec2 cLodSize = vec2( textureSize( sampler, int( lod + 1.0 ) ) );
		vec2 fLodSizeInv = 1.0 / fLodSize;
		vec2 cLodSizeInv = 1.0 / cLodSize;
		vec4 fSample = bicubic( sampler, uv, vec4( fLodSizeInv, fLodSize ), floor( lod ) );
		vec4 cSample = bicubic( sampler, uv, vec4( cLodSizeInv, cLodSize ), ceil( lod ) );
		return mix( fSample, cSample, fract( lod ) );
	}
	vec3 getVolumeTransmissionRay( const in vec3 n, const in vec3 v, const in float thickness, const in float ior, const in mat4 modelMatrix ) {
		vec3 refractionVector = refract( - v, normalize( n ), 1.0 / ior );
		vec3 modelScale;
		modelScale.x = length( vec3( modelMatrix[ 0 ].xyz ) );
		modelScale.y = length( vec3( modelMatrix[ 1 ].xyz ) );
		modelScale.z = length( vec3( modelMatrix[ 2 ].xyz ) );
		return normalize( refractionVector ) * thickness * modelScale;
	}
	float applyIorToRoughness( const in float roughness, const in float ior ) {
		return roughness * clamp( ior * 2.0 - 2.0, 0.0, 1.0 );
	}
	vec4 getTransmissionSample( const in vec2 fragCoord, const in float roughness, const in float ior ) {
		float lod = log2( transmissionSamplerSize.x ) * applyIorToRoughness( roughness, ior );
		return textureBicubic( transmissionSamplerMap, fragCoord.xy, lod );
	}
	vec3 volumeAttenuation( const in float transmissionDistance, const in vec3 attenuationColor, const in float attenuationDistance ) {
		if ( isinf( attenuationDistance ) ) {
			return vec3( 1.0 );
		} else {
			vec3 attenuationCoefficient = -log( attenuationColor ) / attenuationDistance;
			vec3 transmittance = exp( - attenuationCoefficient * transmissionDistance );			return transmittance;
		}
	}
	vec4 getIBLVolumeRefraction( const in vec3 n, const in vec3 v, const in float roughness, const in vec3 diffuseColor,
		const in vec3 specularColor, const in float specularF90, const in vec3 position, const in mat4 modelMatrix,
		const in mat4 viewMatrix, const in mat4 projMatrix, const in float dispersion, const in float ior, const in float thickness,
		const in vec3 attenuationColor, const in float attenuationDistance ) {
		vec4 transmittedLight;
		vec3 transmittance;
		#ifdef USE_DISPERSION
			float halfSpread = ( ior - 1.0 ) * 0.025 * dispersion;
			vec3 iors = vec3( ior - halfSpread, ior, ior + halfSpread );
			for ( int i = 0; i < 3; i ++ ) {
				vec3 transmissionRay = getVolumeTransmissionRay( n, v, thickness, iors[ i ], modelMatrix );
				vec3 refractedRayExit = position + transmissionRay;
				vec4 ndcPos = projMatrix * viewMatrix * vec4( refractedRayExit, 1.0 );
				vec2 refractionCoords = ndcPos.xy / ndcPos.w;
				refractionCoords += 1.0;
				refractionCoords /= 2.0;
				vec4 transmissionSample = getTransmissionSample( refractionCoords, roughness, iors[ i ] );
				transmittedLight[ i ] = transmissionSample[ i ];
				transmittedLight.a += transmissionSample.a;
				transmittance[ i ] = diffuseColor[ i ] * volumeAttenuation( length( transmissionRay ), attenuationColor, attenuationDistance )[ i ];
			}
			transmittedLight.a /= 3.0;
		#else
			vec3 transmissionRay = getVolumeTransmissionRay( n, v, thickness, ior, modelMatrix );
			vec3 refractedRayExit = position + transmissionRay;
			vec4 ndcPos = projMatrix * viewMatrix * vec4( refractedRayExit, 1.0 );
			vec2 refractionCoords = ndcPos.xy / ndcPos.w;
			refractionCoords += 1.0;
			refractionCoords /= 2.0;
			transmittedLight = getTransmissionSample( refractionCoords, roughness, ior );
			transmittance = diffuseColor * volumeAttenuation( length( transmissionRay ), attenuationColor, attenuationDistance );
		#endif
		vec3 attenuatedColor = transmittance * transmittedLight.rgb;
		vec3 F = EnvironmentBRDF( n, v, specularColor, specularF90, roughness );
		float transmittanceFactor = ( transmittance.r + transmittance.g + transmittance.b ) / 3.0;
		return vec4( ( 1.0 - F ) * attenuatedColor, 1.0 - ( 1.0 - transmittedLight.a ) * transmittanceFactor );
	}
#endif`,ol=`#if defined( USE_UV ) || defined( USE_ANISOTROPY )
	varying vec2 vUv;
#endif
#ifdef USE_MAP
	varying vec2 vMapUv;
#endif
#ifdef USE_ALPHAMAP
	varying vec2 vAlphaMapUv;
#endif
#ifdef USE_LIGHTMAP
	varying vec2 vLightMapUv;
#endif
#ifdef USE_AOMAP
	varying vec2 vAoMapUv;
#endif
#ifdef USE_BUMPMAP
	varying vec2 vBumpMapUv;
#endif
#ifdef USE_NORMALMAP
	varying vec2 vNormalMapUv;
#endif
#ifdef USE_EMISSIVEMAP
	varying vec2 vEmissiveMapUv;
#endif
#ifdef USE_METALNESSMAP
	varying vec2 vMetalnessMapUv;
#endif
#ifdef USE_ROUGHNESSMAP
	varying vec2 vRoughnessMapUv;
#endif
#ifdef USE_ANISOTROPYMAP
	varying vec2 vAnisotropyMapUv;
#endif
#ifdef USE_CLEARCOATMAP
	varying vec2 vClearcoatMapUv;
#endif
#ifdef USE_CLEARCOAT_NORMALMAP
	varying vec2 vClearcoatNormalMapUv;
#endif
#ifdef USE_CLEARCOAT_ROUGHNESSMAP
	varying vec2 vClearcoatRoughnessMapUv;
#endif
#ifdef USE_IRIDESCENCEMAP
	varying vec2 vIridescenceMapUv;
#endif
#ifdef USE_IRIDESCENCE_THICKNESSMAP
	varying vec2 vIridescenceThicknessMapUv;
#endif
#ifdef USE_SHEEN_COLORMAP
	varying vec2 vSheenColorMapUv;
#endif
#ifdef USE_SHEEN_ROUGHNESSMAP
	varying vec2 vSheenRoughnessMapUv;
#endif
#ifdef USE_SPECULARMAP
	varying vec2 vSpecularMapUv;
#endif
#ifdef USE_SPECULAR_COLORMAP
	varying vec2 vSpecularColorMapUv;
#endif
#ifdef USE_SPECULAR_INTENSITYMAP
	varying vec2 vSpecularIntensityMapUv;
#endif
#ifdef USE_TRANSMISSIONMAP
	uniform mat3 transmissionMapTransform;
	varying vec2 vTransmissionMapUv;
#endif
#ifdef USE_THICKNESSMAP
	uniform mat3 thicknessMapTransform;
	varying vec2 vThicknessMapUv;
#endif`,sl=`#if defined( USE_UV ) || defined( USE_ANISOTROPY )
	varying vec2 vUv;
#endif
#ifdef USE_MAP
	uniform mat3 mapTransform;
	varying vec2 vMapUv;
#endif
#ifdef USE_ALPHAMAP
	uniform mat3 alphaMapTransform;
	varying vec2 vAlphaMapUv;
#endif
#ifdef USE_LIGHTMAP
	uniform mat3 lightMapTransform;
	varying vec2 vLightMapUv;
#endif
#ifdef USE_AOMAP
	uniform mat3 aoMapTransform;
	varying vec2 vAoMapUv;
#endif
#ifdef USE_BUMPMAP
	uniform mat3 bumpMapTransform;
	varying vec2 vBumpMapUv;
#endif
#ifdef USE_NORMALMAP
	uniform mat3 normalMapTransform;
	varying vec2 vNormalMapUv;
#endif
#ifdef USE_DISPLACEMENTMAP
	uniform mat3 displacementMapTransform;
	varying vec2 vDisplacementMapUv;
#endif
#ifdef USE_EMISSIVEMAP
	uniform mat3 emissiveMapTransform;
	varying vec2 vEmissiveMapUv;
#endif
#ifdef USE_METALNESSMAP
	uniform mat3 metalnessMapTransform;
	varying vec2 vMetalnessMapUv;
#endif
#ifdef USE_ROUGHNESSMAP
	uniform mat3 roughnessMapTransform;
	varying vec2 vRoughnessMapUv;
#endif
#ifdef USE_ANISOTROPYMAP
	uniform mat3 anisotropyMapTransform;
	varying vec2 vAnisotropyMapUv;
#endif
#ifdef USE_CLEARCOATMAP
	uniform mat3 clearcoatMapTransform;
	varying vec2 vClearcoatMapUv;
#endif
#ifdef USE_CLEARCOAT_NORMALMAP
	uniform mat3 clearcoatNormalMapTransform;
	varying vec2 vClearcoatNormalMapUv;
#endif
#ifdef USE_CLEARCOAT_ROUGHNESSMAP
	uniform mat3 clearcoatRoughnessMapTransform;
	varying vec2 vClearcoatRoughnessMapUv;
#endif
#ifdef USE_SHEEN_COLORMAP
	uniform mat3 sheenColorMapTransform;
	varying vec2 vSheenColorMapUv;
#endif
#ifdef USE_SHEEN_ROUGHNESSMAP
	uniform mat3 sheenRoughnessMapTransform;
	varying vec2 vSheenRoughnessMapUv;
#endif
#ifdef USE_IRIDESCENCEMAP
	uniform mat3 iridescenceMapTransform;
	varying vec2 vIridescenceMapUv;
#endif
#ifdef USE_IRIDESCENCE_THICKNESSMAP
	uniform mat3 iridescenceThicknessMapTransform;
	varying vec2 vIridescenceThicknessMapUv;
#endif
#ifdef USE_SPECULARMAP
	uniform mat3 specularMapTransform;
	varying vec2 vSpecularMapUv;
#endif
#ifdef USE_SPECULAR_COLORMAP
	uniform mat3 specularColorMapTransform;
	varying vec2 vSpecularColorMapUv;
#endif
#ifdef USE_SPECULAR_INTENSITYMAP
	uniform mat3 specularIntensityMapTransform;
	varying vec2 vSpecularIntensityMapUv;
#endif
#ifdef USE_TRANSMISSIONMAP
	uniform mat3 transmissionMapTransform;
	varying vec2 vTransmissionMapUv;
#endif
#ifdef USE_THICKNESSMAP
	uniform mat3 thicknessMapTransform;
	varying vec2 vThicknessMapUv;
#endif`,ll=`#if defined( USE_UV ) || defined( USE_ANISOTROPY )
	vUv = vec3( uv, 1 ).xy;
#endif
#ifdef USE_MAP
	vMapUv = ( mapTransform * vec3( MAP_UV, 1 ) ).xy;
#endif
#ifdef USE_ALPHAMAP
	vAlphaMapUv = ( alphaMapTransform * vec3( ALPHAMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_LIGHTMAP
	vLightMapUv = ( lightMapTransform * vec3( LIGHTMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_AOMAP
	vAoMapUv = ( aoMapTransform * vec3( AOMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_BUMPMAP
	vBumpMapUv = ( bumpMapTransform * vec3( BUMPMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_NORMALMAP
	vNormalMapUv = ( normalMapTransform * vec3( NORMALMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_DISPLACEMENTMAP
	vDisplacementMapUv = ( displacementMapTransform * vec3( DISPLACEMENTMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_EMISSIVEMAP
	vEmissiveMapUv = ( emissiveMapTransform * vec3( EMISSIVEMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_METALNESSMAP
	vMetalnessMapUv = ( metalnessMapTransform * vec3( METALNESSMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_ROUGHNESSMAP
	vRoughnessMapUv = ( roughnessMapTransform * vec3( ROUGHNESSMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_ANISOTROPYMAP
	vAnisotropyMapUv = ( anisotropyMapTransform * vec3( ANISOTROPYMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_CLEARCOATMAP
	vClearcoatMapUv = ( clearcoatMapTransform * vec3( CLEARCOATMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_CLEARCOAT_NORMALMAP
	vClearcoatNormalMapUv = ( clearcoatNormalMapTransform * vec3( CLEARCOAT_NORMALMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_CLEARCOAT_ROUGHNESSMAP
	vClearcoatRoughnessMapUv = ( clearcoatRoughnessMapTransform * vec3( CLEARCOAT_ROUGHNESSMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_IRIDESCENCEMAP
	vIridescenceMapUv = ( iridescenceMapTransform * vec3( IRIDESCENCEMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_IRIDESCENCE_THICKNESSMAP
	vIridescenceThicknessMapUv = ( iridescenceThicknessMapTransform * vec3( IRIDESCENCE_THICKNESSMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_SHEEN_COLORMAP
	vSheenColorMapUv = ( sheenColorMapTransform * vec3( SHEEN_COLORMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_SHEEN_ROUGHNESSMAP
	vSheenRoughnessMapUv = ( sheenRoughnessMapTransform * vec3( SHEEN_ROUGHNESSMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_SPECULARMAP
	vSpecularMapUv = ( specularMapTransform * vec3( SPECULARMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_SPECULAR_COLORMAP
	vSpecularColorMapUv = ( specularColorMapTransform * vec3( SPECULAR_COLORMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_SPECULAR_INTENSITYMAP
	vSpecularIntensityMapUv = ( specularIntensityMapTransform * vec3( SPECULAR_INTENSITYMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_TRANSMISSIONMAP
	vTransmissionMapUv = ( transmissionMapTransform * vec3( TRANSMISSIONMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_THICKNESSMAP
	vThicknessMapUv = ( thicknessMapTransform * vec3( THICKNESSMAP_UV, 1 ) ).xy;
#endif`,cl=`#if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0
	vec4 worldPosition = vec4( transformed, 1.0 );
	#ifdef USE_BATCHING
		worldPosition = batchingMatrix * worldPosition;
	#endif
	#ifdef USE_INSTANCING
		worldPosition = instanceMatrix * worldPosition;
	#endif
	worldPosition = modelMatrix * worldPosition;
#endif`,fl=`varying vec2 vUv;
uniform mat3 uvTransform;
void main() {
	vUv = ( uvTransform * vec3( uv, 1 ) ).xy;
	gl_Position = vec4( position.xy, 1.0, 1.0 );
}`,dl=`uniform sampler2D t2D;
uniform float backgroundIntensity;
varying vec2 vUv;
void main() {
	vec4 texColor = texture2D( t2D, vUv );
	#ifdef DECODE_VIDEO_TEXTURE
		texColor = vec4( mix( pow( texColor.rgb * 0.9478672986 + vec3( 0.0521327014 ), vec3( 2.4 ) ), texColor.rgb * 0.0773993808, vec3( lessThanEqual( texColor.rgb, vec3( 0.04045 ) ) ) ), texColor.w );
	#endif
	texColor.rgb *= backgroundIntensity;
	gl_FragColor = texColor;
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,ul=`varying vec3 vWorldDirection;
#include <common>
void main() {
	vWorldDirection = transformDirection( position, modelMatrix );
	#include <begin_vertex>
	#include <project_vertex>
	gl_Position.z = gl_Position.w;
}`,pl=`#ifdef ENVMAP_TYPE_CUBE
	uniform samplerCube envMap;
#elif defined( ENVMAP_TYPE_CUBE_UV )
	uniform sampler2D envMap;
#endif
uniform float flipEnvMap;
uniform float backgroundBlurriness;
uniform float backgroundIntensity;
uniform mat3 backgroundRotation;
varying vec3 vWorldDirection;
#include <cube_uv_reflection_fragment>
void main() {
	#ifdef ENVMAP_TYPE_CUBE
		vec4 texColor = textureCube( envMap, backgroundRotation * vec3( flipEnvMap * vWorldDirection.x, vWorldDirection.yz ) );
	#elif defined( ENVMAP_TYPE_CUBE_UV )
		vec4 texColor = textureCubeUV( envMap, backgroundRotation * vWorldDirection, backgroundBlurriness );
	#else
		vec4 texColor = vec4( 0.0, 0.0, 0.0, 1.0 );
	#endif
	texColor.rgb *= backgroundIntensity;
	gl_FragColor = texColor;
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,hl=`varying vec3 vWorldDirection;
#include <common>
void main() {
	vWorldDirection = transformDirection( position, modelMatrix );
	#include <begin_vertex>
	#include <project_vertex>
	gl_Position.z = gl_Position.w;
}`,ml=`uniform samplerCube tCube;
uniform float tFlip;
uniform float opacity;
varying vec3 vWorldDirection;
void main() {
	vec4 texColor = textureCube( tCube, vec3( tFlip * vWorldDirection.x, vWorldDirection.yz ) );
	gl_FragColor = texColor;
	gl_FragColor.a *= opacity;
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,_l=`#include <common>
#include <batching_pars_vertex>
#include <uv_pars_vertex>
#include <displacementmap_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
varying vec2 vHighPrecisionZW;
void main() {
	#include <uv_vertex>
	#include <batching_vertex>
	#include <skinbase_vertex>
	#include <morphinstance_vertex>
	#ifdef USE_DISPLACEMENTMAP
		#include <beginnormal_vertex>
		#include <morphnormal_vertex>
		#include <skinnormal_vertex>
	#endif
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <skinning_vertex>
	#include <displacementmap_vertex>
	#include <project_vertex>
	#include <logdepthbuf_vertex>
	#include <clipping_planes_vertex>
	vHighPrecisionZW = gl_Position.zw;
}`,vl=`#if DEPTH_PACKING == 3200
	uniform float opacity;
#endif
#include <common>
#include <packing>
#include <uv_pars_fragment>
#include <map_pars_fragment>
#include <alphamap_pars_fragment>
#include <alphatest_pars_fragment>
#include <alphahash_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
varying vec2 vHighPrecisionZW;
void main() {
	vec4 diffuseColor = vec4( 1.0 );
	#include <clipping_planes_fragment>
	#if DEPTH_PACKING == 3200
		diffuseColor.a = opacity;
	#endif
	#include <map_fragment>
	#include <alphamap_fragment>
	#include <alphatest_fragment>
	#include <alphahash_fragment>
	#include <logdepthbuf_fragment>
	float fragCoordZ = 0.5 * vHighPrecisionZW[0] / vHighPrecisionZW[1] + 0.5;
	#if DEPTH_PACKING == 3200
		gl_FragColor = vec4( vec3( 1.0 - fragCoordZ ), opacity );
	#elif DEPTH_PACKING == 3201
		gl_FragColor = packDepthToRGBA( fragCoordZ );
	#elif DEPTH_PACKING == 3202
		gl_FragColor = vec4( packDepthToRGB( fragCoordZ ), 1.0 );
	#elif DEPTH_PACKING == 3203
		gl_FragColor = vec4( packDepthToRG( fragCoordZ ), 0.0, 1.0 );
	#endif
}`,gl=`#define DISTANCE
varying vec3 vWorldPosition;
#include <common>
#include <batching_pars_vertex>
#include <uv_pars_vertex>
#include <displacementmap_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <clipping_planes_pars_vertex>
void main() {
	#include <uv_vertex>
	#include <batching_vertex>
	#include <skinbase_vertex>
	#include <morphinstance_vertex>
	#ifdef USE_DISPLACEMENTMAP
		#include <beginnormal_vertex>
		#include <morphnormal_vertex>
		#include <skinnormal_vertex>
	#endif
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <skinning_vertex>
	#include <displacementmap_vertex>
	#include <project_vertex>
	#include <worldpos_vertex>
	#include <clipping_planes_vertex>
	vWorldPosition = worldPosition.xyz;
}`,Sl=`#define DISTANCE
uniform vec3 referencePosition;
uniform float nearDistance;
uniform float farDistance;
varying vec3 vWorldPosition;
#include <common>
#include <packing>
#include <uv_pars_fragment>
#include <map_pars_fragment>
#include <alphamap_pars_fragment>
#include <alphatest_pars_fragment>
#include <alphahash_pars_fragment>
#include <clipping_planes_pars_fragment>
void main () {
	vec4 diffuseColor = vec4( 1.0 );
	#include <clipping_planes_fragment>
	#include <map_fragment>
	#include <alphamap_fragment>
	#include <alphatest_fragment>
	#include <alphahash_fragment>
	float dist = length( vWorldPosition - referencePosition );
	dist = ( dist - nearDistance ) / ( farDistance - nearDistance );
	dist = saturate( dist );
	gl_FragColor = packDepthToRGBA( dist );
}`,El=`varying vec3 vWorldDirection;
#include <common>
void main() {
	vWorldDirection = transformDirection( position, modelMatrix );
	#include <begin_vertex>
	#include <project_vertex>
}`,Ml=`uniform sampler2D tEquirect;
varying vec3 vWorldDirection;
#include <common>
void main() {
	vec3 direction = normalize( vWorldDirection );
	vec2 sampleUV = equirectUv( direction );
	gl_FragColor = texture2D( tEquirect, sampleUV );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,Tl=`uniform float scale;
attribute float lineDistance;
varying float vLineDistance;
#include <common>
#include <uv_pars_vertex>
#include <color_pars_vertex>
#include <fog_pars_vertex>
#include <morphtarget_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
void main() {
	vLineDistance = scale * lineDistance;
	#include <uv_vertex>
	#include <color_vertex>
	#include <morphinstance_vertex>
	#include <morphcolor_vertex>
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <project_vertex>
	#include <logdepthbuf_vertex>
	#include <clipping_planes_vertex>
	#include <fog_vertex>
}`,xl=`uniform vec3 diffuse;
uniform float opacity;
uniform float dashSize;
uniform float totalSize;
varying float vLineDistance;
#include <common>
#include <color_pars_fragment>
#include <uv_pars_fragment>
#include <map_pars_fragment>
#include <fog_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
void main() {
	vec4 diffuseColor = vec4( diffuse, opacity );
	#include <clipping_planes_fragment>
	if ( mod( vLineDistance, totalSize ) > dashSize ) {
		discard;
	}
	vec3 outgoingLight = vec3( 0.0 );
	#include <logdepthbuf_fragment>
	#include <map_fragment>
	#include <color_fragment>
	outgoingLight = diffuseColor.rgb;
	#include <opaque_fragment>
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>
	#include <premultiplied_alpha_fragment>
}`,Al=`#include <common>
#include <batching_pars_vertex>
#include <uv_pars_vertex>
#include <envmap_pars_vertex>
#include <color_pars_vertex>
#include <fog_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
void main() {
	#include <uv_vertex>
	#include <color_vertex>
	#include <morphinstance_vertex>
	#include <morphcolor_vertex>
	#include <batching_vertex>
	#if defined ( USE_ENVMAP ) || defined ( USE_SKINNING )
		#include <beginnormal_vertex>
		#include <morphnormal_vertex>
		#include <skinbase_vertex>
		#include <skinnormal_vertex>
		#include <defaultnormal_vertex>
	#endif
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <skinning_vertex>
	#include <project_vertex>
	#include <logdepthbuf_vertex>
	#include <clipping_planes_vertex>
	#include <worldpos_vertex>
	#include <envmap_vertex>
	#include <fog_vertex>
}`,Rl=`uniform vec3 diffuse;
uniform float opacity;
#ifndef FLAT_SHADED
	varying vec3 vNormal;
#endif
#include <common>
#include <dithering_pars_fragment>
#include <color_pars_fragment>
#include <uv_pars_fragment>
#include <map_pars_fragment>
#include <alphamap_pars_fragment>
#include <alphatest_pars_fragment>
#include <alphahash_pars_fragment>
#include <aomap_pars_fragment>
#include <lightmap_pars_fragment>
#include <envmap_common_pars_fragment>
#include <envmap_pars_fragment>
#include <fog_pars_fragment>
#include <specularmap_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
void main() {
	vec4 diffuseColor = vec4( diffuse, opacity );
	#include <clipping_planes_fragment>
	#include <logdepthbuf_fragment>
	#include <map_fragment>
	#include <color_fragment>
	#include <alphamap_fragment>
	#include <alphatest_fragment>
	#include <alphahash_fragment>
	#include <specularmap_fragment>
	ReflectedLight reflectedLight = ReflectedLight( vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ) );
	#ifdef USE_LIGHTMAP
		vec4 lightMapTexel = texture2D( lightMap, vLightMapUv );
		reflectedLight.indirectDiffuse += lightMapTexel.rgb * lightMapIntensity * RECIPROCAL_PI;
	#else
		reflectedLight.indirectDiffuse += vec3( 1.0 );
	#endif
	#include <aomap_fragment>
	reflectedLight.indirectDiffuse *= diffuseColor.rgb;
	vec3 outgoingLight = reflectedLight.indirectDiffuse;
	#include <envmap_fragment>
	#include <opaque_fragment>
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>
	#include <premultiplied_alpha_fragment>
	#include <dithering_fragment>
}`,Cl=`#define LAMBERT
varying vec3 vViewPosition;
#include <common>
#include <batching_pars_vertex>
#include <uv_pars_vertex>
#include <displacementmap_pars_vertex>
#include <envmap_pars_vertex>
#include <color_pars_vertex>
#include <fog_pars_vertex>
#include <normal_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <shadowmap_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
void main() {
	#include <uv_vertex>
	#include <color_vertex>
	#include <morphinstance_vertex>
	#include <morphcolor_vertex>
	#include <batching_vertex>
	#include <beginnormal_vertex>
	#include <morphnormal_vertex>
	#include <skinbase_vertex>
	#include <skinnormal_vertex>
	#include <defaultnormal_vertex>
	#include <normal_vertex>
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <skinning_vertex>
	#include <displacementmap_vertex>
	#include <project_vertex>
	#include <logdepthbuf_vertex>
	#include <clipping_planes_vertex>
	vViewPosition = - mvPosition.xyz;
	#include <worldpos_vertex>
	#include <envmap_vertex>
	#include <shadowmap_vertex>
	#include <fog_vertex>
}`,bl=`#define LAMBERT
uniform vec3 diffuse;
uniform vec3 emissive;
uniform float opacity;
#include <common>
#include <packing>
#include <dithering_pars_fragment>
#include <color_pars_fragment>
#include <uv_pars_fragment>
#include <map_pars_fragment>
#include <alphamap_pars_fragment>
#include <alphatest_pars_fragment>
#include <alphahash_pars_fragment>
#include <aomap_pars_fragment>
#include <lightmap_pars_fragment>
#include <emissivemap_pars_fragment>
#include <envmap_common_pars_fragment>
#include <envmap_pars_fragment>
#include <fog_pars_fragment>
#include <bsdfs>
#include <lights_pars_begin>
#include <normal_pars_fragment>
#include <lights_lambert_pars_fragment>
#include <shadowmap_pars_fragment>
#include <bumpmap_pars_fragment>
#include <normalmap_pars_fragment>
#include <specularmap_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
void main() {
	vec4 diffuseColor = vec4( diffuse, opacity );
	#include <clipping_planes_fragment>
	ReflectedLight reflectedLight = ReflectedLight( vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ) );
	vec3 totalEmissiveRadiance = emissive;
	#include <logdepthbuf_fragment>
	#include <map_fragment>
	#include <color_fragment>
	#include <alphamap_fragment>
	#include <alphatest_fragment>
	#include <alphahash_fragment>
	#include <specularmap_fragment>
	#include <normal_fragment_begin>
	#include <normal_fragment_maps>
	#include <emissivemap_fragment>
	#include <lights_lambert_fragment>
	#include <lights_fragment_begin>
	#include <lights_fragment_maps>
	#include <lights_fragment_end>
	#include <aomap_fragment>
	vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;
	#include <envmap_fragment>
	#include <opaque_fragment>
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>
	#include <premultiplied_alpha_fragment>
	#include <dithering_fragment>
}`,Pl=`#define MATCAP
varying vec3 vViewPosition;
#include <common>
#include <batching_pars_vertex>
#include <uv_pars_vertex>
#include <color_pars_vertex>
#include <displacementmap_pars_vertex>
#include <fog_pars_vertex>
#include <normal_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
void main() {
	#include <uv_vertex>
	#include <color_vertex>
	#include <morphinstance_vertex>
	#include <morphcolor_vertex>
	#include <batching_vertex>
	#include <beginnormal_vertex>
	#include <morphnormal_vertex>
	#include <skinbase_vertex>
	#include <skinnormal_vertex>
	#include <defaultnormal_vertex>
	#include <normal_vertex>
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <skinning_vertex>
	#include <displacementmap_vertex>
	#include <project_vertex>
	#include <logdepthbuf_vertex>
	#include <clipping_planes_vertex>
	#include <fog_vertex>
	vViewPosition = - mvPosition.xyz;
}`,Ll=`#define MATCAP
uniform vec3 diffuse;
uniform float opacity;
uniform sampler2D matcap;
varying vec3 vViewPosition;
#include <common>
#include <dithering_pars_fragment>
#include <color_pars_fragment>
#include <uv_pars_fragment>
#include <map_pars_fragment>
#include <alphamap_pars_fragment>
#include <alphatest_pars_fragment>
#include <alphahash_pars_fragment>
#include <fog_pars_fragment>
#include <normal_pars_fragment>
#include <bumpmap_pars_fragment>
#include <normalmap_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
void main() {
	vec4 diffuseColor = vec4( diffuse, opacity );
	#include <clipping_planes_fragment>
	#include <logdepthbuf_fragment>
	#include <map_fragment>
	#include <color_fragment>
	#include <alphamap_fragment>
	#include <alphatest_fragment>
	#include <alphahash_fragment>
	#include <normal_fragment_begin>
	#include <normal_fragment_maps>
	vec3 viewDir = normalize( vViewPosition );
	vec3 x = normalize( vec3( viewDir.z, 0.0, - viewDir.x ) );
	vec3 y = cross( viewDir, x );
	vec2 uv = vec2( dot( x, normal ), dot( y, normal ) ) * 0.495 + 0.5;
	#ifdef USE_MATCAP
		vec4 matcapColor = texture2D( matcap, uv );
	#else
		vec4 matcapColor = vec4( vec3( mix( 0.2, 0.8, uv.y ) ), 1.0 );
	#endif
	vec3 outgoingLight = diffuseColor.rgb * matcapColor.rgb;
	#include <opaque_fragment>
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>
	#include <premultiplied_alpha_fragment>
	#include <dithering_fragment>
}`,Ul=`#define NORMAL
#if defined( FLAT_SHADED ) || defined( USE_BUMPMAP ) || defined( USE_NORMALMAP_TANGENTSPACE )
	varying vec3 vViewPosition;
#endif
#include <common>
#include <batching_pars_vertex>
#include <uv_pars_vertex>
#include <displacementmap_pars_vertex>
#include <normal_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
void main() {
	#include <uv_vertex>
	#include <batching_vertex>
	#include <beginnormal_vertex>
	#include <morphinstance_vertex>
	#include <morphnormal_vertex>
	#include <skinbase_vertex>
	#include <skinnormal_vertex>
	#include <defaultnormal_vertex>
	#include <normal_vertex>
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <skinning_vertex>
	#include <displacementmap_vertex>
	#include <project_vertex>
	#include <logdepthbuf_vertex>
	#include <clipping_planes_vertex>
#if defined( FLAT_SHADED ) || defined( USE_BUMPMAP ) || defined( USE_NORMALMAP_TANGENTSPACE )
	vViewPosition = - mvPosition.xyz;
#endif
}`,Dl=`#define NORMAL
uniform float opacity;
#if defined( FLAT_SHADED ) || defined( USE_BUMPMAP ) || defined( USE_NORMALMAP_TANGENTSPACE )
	varying vec3 vViewPosition;
#endif
#include <packing>
#include <uv_pars_fragment>
#include <normal_pars_fragment>
#include <bumpmap_pars_fragment>
#include <normalmap_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
void main() {
	vec4 diffuseColor = vec4( 0.0, 0.0, 0.0, opacity );
	#include <clipping_planes_fragment>
	#include <logdepthbuf_fragment>
	#include <normal_fragment_begin>
	#include <normal_fragment_maps>
	gl_FragColor = vec4( packNormalToRGB( normal ), diffuseColor.a );
	#ifdef OPAQUE
		gl_FragColor.a = 1.0;
	#endif
}`,wl=`#define PHONG
varying vec3 vViewPosition;
#include <common>
#include <batching_pars_vertex>
#include <uv_pars_vertex>
#include <displacementmap_pars_vertex>
#include <envmap_pars_vertex>
#include <color_pars_vertex>
#include <fog_pars_vertex>
#include <normal_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <shadowmap_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
void main() {
	#include <uv_vertex>
	#include <color_vertex>
	#include <morphcolor_vertex>
	#include <batching_vertex>
	#include <beginnormal_vertex>
	#include <morphinstance_vertex>
	#include <morphnormal_vertex>
	#include <skinbase_vertex>
	#include <skinnormal_vertex>
	#include <defaultnormal_vertex>
	#include <normal_vertex>
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <skinning_vertex>
	#include <displacementmap_vertex>
	#include <project_vertex>
	#include <logdepthbuf_vertex>
	#include <clipping_planes_vertex>
	vViewPosition = - mvPosition.xyz;
	#include <worldpos_vertex>
	#include <envmap_vertex>
	#include <shadowmap_vertex>
	#include <fog_vertex>
}`,Il=`#define PHONG
uniform vec3 diffuse;
uniform vec3 emissive;
uniform vec3 specular;
uniform float shininess;
uniform float opacity;
#include <common>
#include <packing>
#include <dithering_pars_fragment>
#include <color_pars_fragment>
#include <uv_pars_fragment>
#include <map_pars_fragment>
#include <alphamap_pars_fragment>
#include <alphatest_pars_fragment>
#include <alphahash_pars_fragment>
#include <aomap_pars_fragment>
#include <lightmap_pars_fragment>
#include <emissivemap_pars_fragment>
#include <envmap_common_pars_fragment>
#include <envmap_pars_fragment>
#include <fog_pars_fragment>
#include <bsdfs>
#include <lights_pars_begin>
#include <normal_pars_fragment>
#include <lights_phong_pars_fragment>
#include <shadowmap_pars_fragment>
#include <bumpmap_pars_fragment>
#include <normalmap_pars_fragment>
#include <specularmap_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
void main() {
	vec4 diffuseColor = vec4( diffuse, opacity );
	#include <clipping_planes_fragment>
	ReflectedLight reflectedLight = ReflectedLight( vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ) );
	vec3 totalEmissiveRadiance = emissive;
	#include <logdepthbuf_fragment>
	#include <map_fragment>
	#include <color_fragment>
	#include <alphamap_fragment>
	#include <alphatest_fragment>
	#include <alphahash_fragment>
	#include <specularmap_fragment>
	#include <normal_fragment_begin>
	#include <normal_fragment_maps>
	#include <emissivemap_fragment>
	#include <lights_phong_fragment>
	#include <lights_fragment_begin>
	#include <lights_fragment_maps>
	#include <lights_fragment_end>
	#include <aomap_fragment>
	vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + reflectedLight.directSpecular + reflectedLight.indirectSpecular + totalEmissiveRadiance;
	#include <envmap_fragment>
	#include <opaque_fragment>
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>
	#include <premultiplied_alpha_fragment>
	#include <dithering_fragment>
}`,yl=`#define STANDARD
varying vec3 vViewPosition;
#ifdef USE_TRANSMISSION
	varying vec3 vWorldPosition;
#endif
#include <common>
#include <batching_pars_vertex>
#include <uv_pars_vertex>
#include <displacementmap_pars_vertex>
#include <color_pars_vertex>
#include <fog_pars_vertex>
#include <normal_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <shadowmap_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
void main() {
	#include <uv_vertex>
	#include <color_vertex>
	#include <morphinstance_vertex>
	#include <morphcolor_vertex>
	#include <batching_vertex>
	#include <beginnormal_vertex>
	#include <morphnormal_vertex>
	#include <skinbase_vertex>
	#include <skinnormal_vertex>
	#include <defaultnormal_vertex>
	#include <normal_vertex>
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <skinning_vertex>
	#include <displacementmap_vertex>
	#include <project_vertex>
	#include <logdepthbuf_vertex>
	#include <clipping_planes_vertex>
	vViewPosition = - mvPosition.xyz;
	#include <worldpos_vertex>
	#include <shadowmap_vertex>
	#include <fog_vertex>
#ifdef USE_TRANSMISSION
	vWorldPosition = worldPosition.xyz;
#endif
}`,Nl=`#define STANDARD
#ifdef PHYSICAL
	#define IOR
	#define USE_SPECULAR
#endif
uniform vec3 diffuse;
uniform vec3 emissive;
uniform float roughness;
uniform float metalness;
uniform float opacity;
#ifdef IOR
	uniform float ior;
#endif
#ifdef USE_SPECULAR
	uniform float specularIntensity;
	uniform vec3 specularColor;
	#ifdef USE_SPECULAR_COLORMAP
		uniform sampler2D specularColorMap;
	#endif
	#ifdef USE_SPECULAR_INTENSITYMAP
		uniform sampler2D specularIntensityMap;
	#endif
#endif
#ifdef USE_CLEARCOAT
	uniform float clearcoat;
	uniform float clearcoatRoughness;
#endif
#ifdef USE_DISPERSION
	uniform float dispersion;
#endif
#ifdef USE_IRIDESCENCE
	uniform float iridescence;
	uniform float iridescenceIOR;
	uniform float iridescenceThicknessMinimum;
	uniform float iridescenceThicknessMaximum;
#endif
#ifdef USE_SHEEN
	uniform vec3 sheenColor;
	uniform float sheenRoughness;
	#ifdef USE_SHEEN_COLORMAP
		uniform sampler2D sheenColorMap;
	#endif
	#ifdef USE_SHEEN_ROUGHNESSMAP
		uniform sampler2D sheenRoughnessMap;
	#endif
#endif
#ifdef USE_ANISOTROPY
	uniform vec2 anisotropyVector;
	#ifdef USE_ANISOTROPYMAP
		uniform sampler2D anisotropyMap;
	#endif
#endif
varying vec3 vViewPosition;
#include <common>
#include <packing>
#include <dithering_pars_fragment>
#include <color_pars_fragment>
#include <uv_pars_fragment>
#include <map_pars_fragment>
#include <alphamap_pars_fragment>
#include <alphatest_pars_fragment>
#include <alphahash_pars_fragment>
#include <aomap_pars_fragment>
#include <lightmap_pars_fragment>
#include <emissivemap_pars_fragment>
#include <iridescence_fragment>
#include <cube_uv_reflection_fragment>
#include <envmap_common_pars_fragment>
#include <envmap_physical_pars_fragment>
#include <fog_pars_fragment>
#include <lights_pars_begin>
#include <normal_pars_fragment>
#include <lights_physical_pars_fragment>
#include <transmission_pars_fragment>
#include <shadowmap_pars_fragment>
#include <bumpmap_pars_fragment>
#include <normalmap_pars_fragment>
#include <clearcoat_pars_fragment>
#include <iridescence_pars_fragment>
#include <roughnessmap_pars_fragment>
#include <metalnessmap_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
void main() {
	vec4 diffuseColor = vec4( diffuse, opacity );
	#include <clipping_planes_fragment>
	ReflectedLight reflectedLight = ReflectedLight( vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ) );
	vec3 totalEmissiveRadiance = emissive;
	#include <logdepthbuf_fragment>
	#include <map_fragment>
	#include <color_fragment>
	#include <alphamap_fragment>
	#include <alphatest_fragment>
	#include <alphahash_fragment>
	#include <roughnessmap_fragment>
	#include <metalnessmap_fragment>
	#include <normal_fragment_begin>
	#include <normal_fragment_maps>
	#include <clearcoat_normal_fragment_begin>
	#include <clearcoat_normal_fragment_maps>
	#include <emissivemap_fragment>
	#include <lights_physical_fragment>
	#include <lights_fragment_begin>
	#include <lights_fragment_maps>
	#include <lights_fragment_end>
	#include <aomap_fragment>
	vec3 totalDiffuse = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
	vec3 totalSpecular = reflectedLight.directSpecular + reflectedLight.indirectSpecular;
	#include <transmission_fragment>
	vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;
	#ifdef USE_SHEEN
		float sheenEnergyComp = 1.0 - 0.157 * max3( material.sheenColor );
		outgoingLight = outgoingLight * sheenEnergyComp + sheenSpecularDirect + sheenSpecularIndirect;
	#endif
	#ifdef USE_CLEARCOAT
		float dotNVcc = saturate( dot( geometryClearcoatNormal, geometryViewDir ) );
		vec3 Fcc = F_Schlick( material.clearcoatF0, material.clearcoatF90, dotNVcc );
		outgoingLight = outgoingLight * ( 1.0 - material.clearcoat * Fcc ) + ( clearcoatSpecularDirect + clearcoatSpecularIndirect ) * material.clearcoat;
	#endif
	#include <opaque_fragment>
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>
	#include <premultiplied_alpha_fragment>
	#include <dithering_fragment>
}`,Ol=`#define TOON
varying vec3 vViewPosition;
#include <common>
#include <batching_pars_vertex>
#include <uv_pars_vertex>
#include <displacementmap_pars_vertex>
#include <color_pars_vertex>
#include <fog_pars_vertex>
#include <normal_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <shadowmap_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
void main() {
	#include <uv_vertex>
	#include <color_vertex>
	#include <morphinstance_vertex>
	#include <morphcolor_vertex>
	#include <batching_vertex>
	#include <beginnormal_vertex>
	#include <morphnormal_vertex>
	#include <skinbase_vertex>
	#include <skinnormal_vertex>
	#include <defaultnormal_vertex>
	#include <normal_vertex>
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <skinning_vertex>
	#include <displacementmap_vertex>
	#include <project_vertex>
	#include <logdepthbuf_vertex>
	#include <clipping_planes_vertex>
	vViewPosition = - mvPosition.xyz;
	#include <worldpos_vertex>
	#include <shadowmap_vertex>
	#include <fog_vertex>
}`,Fl=`#define TOON
uniform vec3 diffuse;
uniform vec3 emissive;
uniform float opacity;
#include <common>
#include <packing>
#include <dithering_pars_fragment>
#include <color_pars_fragment>
#include <uv_pars_fragment>
#include <map_pars_fragment>
#include <alphamap_pars_fragment>
#include <alphatest_pars_fragment>
#include <alphahash_pars_fragment>
#include <aomap_pars_fragment>
#include <lightmap_pars_fragment>
#include <emissivemap_pars_fragment>
#include <gradientmap_pars_fragment>
#include <fog_pars_fragment>
#include <bsdfs>
#include <lights_pars_begin>
#include <normal_pars_fragment>
#include <lights_toon_pars_fragment>
#include <shadowmap_pars_fragment>
#include <bumpmap_pars_fragment>
#include <normalmap_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
void main() {
	vec4 diffuseColor = vec4( diffuse, opacity );
	#include <clipping_planes_fragment>
	ReflectedLight reflectedLight = ReflectedLight( vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ) );
	vec3 totalEmissiveRadiance = emissive;
	#include <logdepthbuf_fragment>
	#include <map_fragment>
	#include <color_fragment>
	#include <alphamap_fragment>
	#include <alphatest_fragment>
	#include <alphahash_fragment>
	#include <normal_fragment_begin>
	#include <normal_fragment_maps>
	#include <emissivemap_fragment>
	#include <lights_toon_fragment>
	#include <lights_fragment_begin>
	#include <lights_fragment_maps>
	#include <lights_fragment_end>
	#include <aomap_fragment>
	vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;
	#include <opaque_fragment>
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>
	#include <premultiplied_alpha_fragment>
	#include <dithering_fragment>
}`,Bl=`uniform float size;
uniform float scale;
#include <common>
#include <color_pars_vertex>
#include <fog_pars_vertex>
#include <morphtarget_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
#ifdef USE_POINTS_UV
	varying vec2 vUv;
	uniform mat3 uvTransform;
#endif
void main() {
	#ifdef USE_POINTS_UV
		vUv = ( uvTransform * vec3( uv, 1 ) ).xy;
	#endif
	#include <color_vertex>
	#include <morphinstance_vertex>
	#include <morphcolor_vertex>
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <project_vertex>
	gl_PointSize = size;
	#ifdef USE_SIZEATTENUATION
		bool isPerspective = isPerspectiveMatrix( projectionMatrix );
		if ( isPerspective ) gl_PointSize *= ( scale / - mvPosition.z );
	#endif
	#include <logdepthbuf_vertex>
	#include <clipping_planes_vertex>
	#include <worldpos_vertex>
	#include <fog_vertex>
}`,Gl=`uniform vec3 diffuse;
uniform float opacity;
#include <common>
#include <color_pars_fragment>
#include <map_particle_pars_fragment>
#include <alphatest_pars_fragment>
#include <alphahash_pars_fragment>
#include <fog_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
void main() {
	vec4 diffuseColor = vec4( diffuse, opacity );
	#include <clipping_planes_fragment>
	vec3 outgoingLight = vec3( 0.0 );
	#include <logdepthbuf_fragment>
	#include <map_particle_fragment>
	#include <color_fragment>
	#include <alphatest_fragment>
	#include <alphahash_fragment>
	outgoingLight = diffuseColor.rgb;
	#include <opaque_fragment>
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>
	#include <premultiplied_alpha_fragment>
}`,Hl=`#include <common>
#include <batching_pars_vertex>
#include <fog_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <shadowmap_pars_vertex>
void main() {
	#include <batching_vertex>
	#include <beginnormal_vertex>
	#include <morphinstance_vertex>
	#include <morphnormal_vertex>
	#include <skinbase_vertex>
	#include <skinnormal_vertex>
	#include <defaultnormal_vertex>
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <skinning_vertex>
	#include <project_vertex>
	#include <logdepthbuf_vertex>
	#include <worldpos_vertex>
	#include <shadowmap_vertex>
	#include <fog_vertex>
}`,Vl=`uniform vec3 color;
uniform float opacity;
#include <common>
#include <packing>
#include <fog_pars_fragment>
#include <bsdfs>
#include <lights_pars_begin>
#include <logdepthbuf_pars_fragment>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>
void main() {
	#include <logdepthbuf_fragment>
	gl_FragColor = vec4( color, opacity * ( 1.0 - getShadowMask() ) );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>
}`,kl=`uniform float rotation;
uniform vec2 center;
#include <common>
#include <uv_pars_vertex>
#include <fog_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
void main() {
	#include <uv_vertex>
	vec4 mvPosition = modelViewMatrix[ 3 ];
	vec2 scale = vec2( length( modelMatrix[ 0 ].xyz ), length( modelMatrix[ 1 ].xyz ) );
	#ifndef USE_SIZEATTENUATION
		bool isPerspective = isPerspectiveMatrix( projectionMatrix );
		if ( isPerspective ) scale *= - mvPosition.z;
	#endif
	vec2 alignedPosition = ( position.xy - ( center - vec2( 0.5 ) ) ) * scale;
	vec2 rotatedPosition;
	rotatedPosition.x = cos( rotation ) * alignedPosition.x - sin( rotation ) * alignedPosition.y;
	rotatedPosition.y = sin( rotation ) * alignedPosition.x + cos( rotation ) * alignedPosition.y;
	mvPosition.xy += rotatedPosition;
	gl_Position = projectionMatrix * mvPosition;
	#include <logdepthbuf_vertex>
	#include <clipping_planes_vertex>
	#include <fog_vertex>
}`,zl=`uniform vec3 diffuse;
uniform float opacity;
#include <common>
#include <uv_pars_fragment>
#include <map_pars_fragment>
#include <alphamap_pars_fragment>
#include <alphatest_pars_fragment>
#include <alphahash_pars_fragment>
#include <fog_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
void main() {
	vec4 diffuseColor = vec4( diffuse, opacity );
	#include <clipping_planes_fragment>
	vec3 outgoingLight = vec3( 0.0 );
	#include <logdepthbuf_fragment>
	#include <map_fragment>
	#include <alphamap_fragment>
	#include <alphatest_fragment>
	#include <alphahash_fragment>
	outgoingLight = diffuseColor.rgb;
	#include <opaque_fragment>
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>
}`,Le={alphahash_fragment:fo,alphahash_pars_fragment:uo,alphamap_fragment:po,alphamap_pars_fragment:ho,alphatest_fragment:mo,alphatest_pars_fragment:_o,aomap_fragment:vo,aomap_pars_fragment:go,batching_pars_vertex:So,batching_vertex:Eo,begin_vertex:Mo,beginnormal_vertex:To,bsdfs:xo,iridescence_fragment:Ao,bumpmap_pars_fragment:Ro,clipping_planes_fragment:Co,clipping_planes_pars_fragment:bo,clipping_planes_pars_vertex:Po,clipping_planes_vertex:Lo,color_fragment:Uo,color_pars_fragment:Do,color_pars_vertex:wo,color_vertex:Io,common:yo,cube_uv_reflection_fragment:No,defaultnormal_vertex:Oo,displacementmap_pars_vertex:Fo,displacementmap_vertex:Bo,emissivemap_fragment:Go,emissivemap_pars_fragment:Ho,colorspace_fragment:Vo,colorspace_pars_fragment:ko,envmap_fragment:zo,envmap_common_pars_fragment:Wo,envmap_pars_fragment:Xo,envmap_pars_vertex:Yo,envmap_physical_pars_fragment:is,envmap_vertex:qo,fog_vertex:Ko,fog_pars_vertex:$o,fog_fragment:Zo,fog_pars_fragment:Qo,gradientmap_pars_fragment:Jo,lightmap_pars_fragment:jo,lights_lambert_fragment:es,lights_lambert_pars_fragment:ts,lights_pars_begin:ns,lights_toon_fragment:rs,lights_toon_pars_fragment:as,lights_phong_fragment:os,lights_phong_pars_fragment:ss,lights_physical_fragment:ls,lights_physical_pars_fragment:cs,lights_fragment_begin:fs,lights_fragment_maps:ds,lights_fragment_end:us,logdepthbuf_fragment:ps,logdepthbuf_pars_fragment:hs,logdepthbuf_pars_vertex:ms,logdepthbuf_vertex:_s,map_fragment:vs,map_pars_fragment:gs,map_particle_fragment:Ss,map_particle_pars_fragment:Es,metalnessmap_fragment:Ms,metalnessmap_pars_fragment:Ts,morphinstance_vertex:xs,morphcolor_vertex:As,morphnormal_vertex:Rs,morphtarget_pars_vertex:Cs,morphtarget_vertex:bs,normal_fragment_begin:Ps,normal_fragment_maps:Ls,normal_pars_fragment:Us,normal_pars_vertex:Ds,normal_vertex:ws,normalmap_pars_fragment:Is,clearcoat_normal_fragment_begin:ys,clearcoat_normal_fragment_maps:Ns,clearcoat_pars_fragment:Os,iridescence_pars_fragment:Fs,opaque_fragment:Bs,packing:Gs,premultiplied_alpha_fragment:Hs,project_vertex:Vs,dithering_fragment:ks,dithering_pars_fragment:zs,roughnessmap_fragment:Ws,roughnessmap_pars_fragment:Xs,shadowmap_pars_fragment:Ys,shadowmap_pars_vertex:qs,shadowmap_vertex:Ks,shadowmask_pars_fragment:$s,skinbase_vertex:Zs,skinning_pars_vertex:Qs,skinning_vertex:Js,skinnormal_vertex:js,specularmap_fragment:el,specularmap_pars_fragment:tl,tonemapping_fragment:nl,tonemapping_pars_fragment:il,transmission_fragment:rl,transmission_pars_fragment:al,uv_pars_fragment:ol,uv_pars_vertex:sl,uv_vertex:ll,worldpos_vertex:cl,background_vert:fl,background_frag:dl,backgroundCube_vert:ul,backgroundCube_frag:pl,cube_vert:hl,cube_frag:ml,depth_vert:_l,depth_frag:vl,distanceRGBA_vert:gl,distanceRGBA_frag:Sl,equirect_vert:El,equirect_frag:Ml,linedashed_vert:Tl,linedashed_frag:xl,meshbasic_vert:Al,meshbasic_frag:Rl,meshlambert_vert:Cl,meshlambert_frag:bl,meshmatcap_vert:Pl,meshmatcap_frag:Ll,meshnormal_vert:Ul,meshnormal_frag:Dl,meshphong_vert:wl,meshphong_frag:Il,meshphysical_vert:yl,meshphysical_frag:Nl,meshtoon_vert:Ol,meshtoon_frag:Fl,points_vert:Bl,points_frag:Gl,shadow_vert:Hl,shadow_frag:Vl,sprite_vert:kl,sprite_frag:zl},ee={common:{diffuse:{value:new Ke(16777215)},opacity:{value:1},map:{value:null},mapTransform:{value:new Fe},alphaMap:{value:null},alphaMapTransform:{value:new Fe},alphaTest:{value:0}},specularmap:{specularMap:{value:null},specularMapTransform:{value:new Fe}},envmap:{envMap:{value:null},envMapRotation:{value:new Fe},flipEnvMap:{value:-1},reflectivity:{value:1},ior:{value:1.5},refractionRatio:{value:.98}},aomap:{aoMap:{value:null},aoMapIntensity:{value:1},aoMapTransform:{value:new Fe}},lightmap:{lightMap:{value:null},lightMapIntensity:{value:1},lightMapTransform:{value:new Fe}},bumpmap:{bumpMap:{value:null},bumpMapTransform:{value:new Fe},bumpScale:{value:1}},normalmap:{normalMap:{value:null},normalMapTransform:{value:new Fe},normalScale:{value:new ft(1,1)}},displacementmap:{displacementMap:{value:null},displacementMapTransform:{value:new Fe},displacementScale:{value:1},displacementBias:{value:0}},emissivemap:{emissiveMap:{value:null},emissiveMapTransform:{value:new Fe}},metalnessmap:{metalnessMap:{value:null},metalnessMapTransform:{value:new Fe}},roughnessmap:{roughnessMap:{value:null},roughnessMapTransform:{value:new Fe}},gradientmap:{gradientMap:{value:null}},fog:{fogDensity:{value:25e-5},fogNear:{value:1},fogFar:{value:2e3},fogColor:{value:new Ke(16777215)}},lights:{ambientLightColor:{value:[]},lightProbe:{value:[]},directionalLights:{value:[],properties:{direction:{},color:{}}},directionalLightShadows:{value:[],properties:{shadowIntensity:1,shadowBias:{},shadowNormalBias:{},shadowRadius:{},shadowMapSize:{}}},directionalShadowMap:{value:[]},directionalShadowMatrix:{value:[]},spotLights:{value:[],properties:{color:{},position:{},direction:{},distance:{},coneCos:{},penumbraCos:{},decay:{}}},spotLightShadows:{value:[],properties:{shadowIntensity:1,shadowBias:{},shadowNormalBias:{},shadowRadius:{},shadowMapSize:{}}},spotLightMap:{value:[]},spotShadowMap:{value:[]},spotLightMatrix:{value:[]},pointLights:{value:[],properties:{color:{},position:{},decay:{},distance:{}}},pointLightShadows:{value:[],properties:{shadowIntensity:1,shadowBias:{},shadowNormalBias:{},shadowRadius:{},shadowMapSize:{},shadowCameraNear:{},shadowCameraFar:{}}},pointShadowMap:{value:[]},pointShadowMatrix:{value:[]},hemisphereLights:{value:[],properties:{direction:{},skyColor:{},groundColor:{}}},rectAreaLights:{value:[],properties:{color:{},position:{},width:{},height:{}}},ltc_1:{value:null},ltc_2:{value:null}},points:{diffuse:{value:new Ke(16777215)},opacity:{value:1},size:{value:1},scale:{value:1},map:{value:null},alphaMap:{value:null},alphaMapTransform:{value:new Fe},alphaTest:{value:0},uvTransform:{value:new Fe}},sprite:{diffuse:{value:new Ke(16777215)},opacity:{value:1},center:{value:new ft(.5,.5)},rotation:{value:0},map:{value:null},mapTransform:{value:new Fe},alphaMap:{value:null},alphaMapTransform:{value:new Fe},alphaTest:{value:0}}},gt={basic:{uniforms:lt([ee.common,ee.specularmap,ee.envmap,ee.aomap,ee.lightmap,ee.fog]),vertexShader:Le.meshbasic_vert,fragmentShader:Le.meshbasic_frag},lambert:{uniforms:lt([ee.common,ee.specularmap,ee.envmap,ee.aomap,ee.lightmap,ee.emissivemap,ee.bumpmap,ee.normalmap,ee.displacementmap,ee.fog,ee.lights,{emissive:{value:new Ke(0)}}]),vertexShader:Le.meshlambert_vert,fragmentShader:Le.meshlambert_frag},phong:{uniforms:lt([ee.common,ee.specularmap,ee.envmap,ee.aomap,ee.lightmap,ee.emissivemap,ee.bumpmap,ee.normalmap,ee.displacementmap,ee.fog,ee.lights,{emissive:{value:new Ke(0)},specular:{value:new Ke(1118481)},shininess:{value:30}}]),vertexShader:Le.meshphong_vert,fragmentShader:Le.meshphong_frag},standard:{uniforms:lt([ee.common,ee.envmap,ee.aomap,ee.lightmap,ee.emissivemap,ee.bumpmap,ee.normalmap,ee.displacementmap,ee.roughnessmap,ee.metalnessmap,ee.fog,ee.lights,{emissive:{value:new Ke(0)},roughness:{value:1},metalness:{value:0},envMapIntensity:{value:1}}]),vertexShader:Le.meshphysical_vert,fragmentShader:Le.meshphysical_frag},toon:{uniforms:lt([ee.common,ee.aomap,ee.lightmap,ee.emissivemap,ee.bumpmap,ee.normalmap,ee.displacementmap,ee.gradientmap,ee.fog,ee.lights,{emissive:{value:new Ke(0)}}]),vertexShader:Le.meshtoon_vert,fragmentShader:Le.meshtoon_frag},matcap:{uniforms:lt([ee.common,ee.bumpmap,ee.normalmap,ee.displacementmap,ee.fog,{matcap:{value:null}}]),vertexShader:Le.meshmatcap_vert,fragmentShader:Le.meshmatcap_frag},points:{uniforms:lt([ee.points,ee.fog]),vertexShader:Le.points_vert,fragmentShader:Le.points_frag},dashed:{uniforms:lt([ee.common,ee.fog,{scale:{value:1},dashSize:{value:1},totalSize:{value:2}}]),vertexShader:Le.linedashed_vert,fragmentShader:Le.linedashed_frag},depth:{uniforms:lt([ee.common,ee.displacementmap]),vertexShader:Le.depth_vert,fragmentShader:Le.depth_frag},normal:{uniforms:lt([ee.common,ee.bumpmap,ee.normalmap,ee.displacementmap,{opacity:{value:1}}]),vertexShader:Le.meshnormal_vert,fragmentShader:Le.meshnormal_frag},sprite:{uniforms:lt([ee.sprite,ee.fog]),vertexShader:Le.sprite_vert,fragmentShader:Le.sprite_frag},background:{uniforms:{uvTransform:{value:new Fe},t2D:{value:null},backgroundIntensity:{value:1}},vertexShader:Le.background_vert,fragmentShader:Le.background_frag},backgroundCube:{uniforms:{envMap:{value:null},flipEnvMap:{value:-1},backgroundBlurriness:{value:0},backgroundIntensity:{value:1},backgroundRotation:{value:new Fe}},vertexShader:Le.backgroundCube_vert,fragmentShader:Le.backgroundCube_frag},cube:{uniforms:{tCube:{value:null},tFlip:{value:-1},opacity:{value:1}},vertexShader:Le.cube_vert,fragmentShader:Le.cube_frag},equirect:{uniforms:{tEquirect:{value:null}},vertexShader:Le.equirect_vert,fragmentShader:Le.equirect_frag},distanceRGBA:{uniforms:lt([ee.common,ee.displacementmap,{referencePosition:{value:new ze},nearDistance:{value:1},farDistance:{value:1e3}}]),vertexShader:Le.distanceRGBA_vert,fragmentShader:Le.distanceRGBA_frag},shadow:{uniforms:lt([ee.lights,ee.fog,{color:{value:new Ke(0)},opacity:{value:1}}]),vertexShader:Le.shadow_vert,fragmentShader:Le.shadow_frag}};gt.physical={uniforms:lt([gt.standard.uniforms,{clearcoat:{value:0},clearcoatMap:{value:null},clearcoatMapTransform:{value:new Fe},clearcoatNormalMap:{value:null},clearcoatNormalMapTransform:{value:new Fe},clearcoatNormalScale:{value:new ft(1,1)},clearcoatRoughness:{value:0},clearcoatRoughnessMap:{value:null},clearcoatRoughnessMapTransform:{value:new Fe},dispersion:{value:0},iridescence:{value:0},iridescenceMap:{value:null},iridescenceMapTransform:{value:new Fe},iridescenceIOR:{value:1.3},iridescenceThicknessMinimum:{value:100},iridescenceThicknessMaximum:{value:400},iridescenceThicknessMap:{value:null},iridescenceThicknessMapTransform:{value:new Fe},sheen:{value:0},sheenColor:{value:new Ke(0)},sheenColorMap:{value:null},sheenColorMapTransform:{value:new Fe},sheenRoughness:{value:1},sheenRoughnessMap:{value:null},sheenRoughnessMapTransform:{value:new Fe},transmission:{value:0},transmissionMap:{value:null},transmissionMapTransform:{value:new Fe},transmissionSamplerSize:{value:new ft},transmissionSamplerMap:{value:null},thickness:{value:0},thicknessMap:{value:null},thicknessMapTransform:{value:new Fe},attenuationDistance:{value:0},attenuationColor:{value:new Ke(0)},specularColor:{value:new Ke(1,1,1)},specularColorMap:{value:null},specularColorMapTransform:{value:new Fe},specularIntensity:{value:1},specularIntensityMap:{value:null},specularIntensityMapTransform:{value:new Fe},anisotropyVector:{value:new ft},anisotropyMap:{value:null},anisotropyMapTransform:{value:new Fe}}]),vertexShader:Le.meshphysical_vert,fragmentShader:Le.meshphysical_frag};var rn={r:0,b:0,g:0},bt=new fr,Wl=new Vt;function Xl(e,n,t,i,l,o,h){let u=new Ke(0),C=o===!0?0:1,M,D,T=null,g=0,A=null;function O(x){let _=x.isScene===!0?x.background:null;return _&&_.isTexture&&(_=(x.backgroundBlurriness>0?t:n).get(_)),_}function L(x){let _=!1,H=O(x);H===null?r(u,C):H&&H.isColor&&(r(H,1),_=!0);let P=e.xr.getEnvironmentBlendMode();P==="additive"?i.buffers.color.setClear(0,0,0,1,h):P==="alpha-blend"&&i.buffers.color.setClear(0,0,0,0,h),(e.autoClear||_)&&(i.buffers.depth.setTest(!0),i.buffers.depth.setMask(!0),i.buffers.color.setMask(!0),e.clear(e.autoClearColor,e.autoClearDepth,e.autoClearStencil))}function c(x,_){let H=O(_);H&&(H.isCubeTexture||H.mapping===mn)?(D===void 0&&(D=new xt(new cr(1,1,1),new It({name:"BackgroundCubeMaterial",uniforms:oi(gt.backgroundCube.uniforms),vertexShader:gt.backgroundCube.vertexShader,fragmentShader:gt.backgroundCube.fragmentShader,side:mt,depthTest:!1,depthWrite:!1,fog:!1,allowOverride:!1})),D.geometry.deleteAttribute("normal"),D.geometry.deleteAttribute("uv"),D.onBeforeRender=function(P,y,G){this.matrixWorld.copyPosition(G.matrixWorld)},Object.defineProperty(D.material,"envMap",{get:function(){return this.uniforms.envMap.value}}),l.update(D)),bt.copy(_.backgroundRotation),bt.x*=-1,bt.y*=-1,bt.z*=-1,H.isCubeTexture&&H.isRenderTargetTexture===!1&&(bt.y*=-1,bt.z*=-1),D.material.uniforms.envMap.value=H,D.material.uniforms.flipEnvMap.value=H.isCubeTexture&&H.isRenderTargetTexture===!1?-1:1,D.material.uniforms.backgroundBlurriness.value=_.backgroundBlurriness,D.material.uniforms.backgroundIntensity.value=_.backgroundIntensity,D.material.uniforms.backgroundRotation.value.setFromMatrix4(Wl.makeRotationFromEuler(bt)),D.material.toneMapped=tt.getTransfer(H.colorSpace)!==Ye,(T!==H||g!==H.version||A!==e.toneMapping)&&(D.material.needsUpdate=!0,T=H,g=H.version,A=e.toneMapping),D.layers.enableAll(),x.unshift(D,D.geometry,D.material,0,0,null)):H&&H.isTexture&&(M===void 0&&(M=new xt(new dr(2,2),new It({name:"BackgroundMaterial",uniforms:oi(gt.background.uniforms),vertexShader:gt.background.vertexShader,fragmentShader:gt.background.fragmentShader,side:Zt,depthTest:!1,depthWrite:!1,fog:!1,allowOverride:!1})),M.geometry.deleteAttribute("normal"),Object.defineProperty(M.material,"map",{get:function(){return this.uniforms.t2D.value}}),l.update(M)),M.material.uniforms.t2D.value=H,M.material.uniforms.backgroundIntensity.value=_.backgroundIntensity,M.material.toneMapped=tt.getTransfer(H.colorSpace)!==Ye,H.matrixAutoUpdate===!0&&H.updateMatrix(),M.material.uniforms.uvTransform.value.copy(H.matrix),(T!==H||g!==H.version||A!==e.toneMapping)&&(M.material.needsUpdate=!0,T=H,g=H.version,A=e.toneMapping),M.layers.enableAll(),x.unshift(M,M.geometry,M.material,0,0,null))}function r(x,_){x.getRGB(rn,ur(e)),i.buffers.color.setClear(rn.r,rn.g,rn.b,_,h)}function U(){D!==void 0&&(D.geometry.dispose(),D.material.dispose(),D=void 0),M!==void 0&&(M.geometry.dispose(),M.material.dispose(),M=void 0)}return{getClearColor:function(){return u},setClearColor:function(x,_=1){u.set(x),C=_,r(u,C)},getClearAlpha:function(){return C},setClearAlpha:function(x){C=x,r(u,C)},render:L,addToRenderList:c,dispose:U}}function Yl(e,n){let t=e.getParameter(e.MAX_VERTEX_ATTRIBS),i={},l=g(null),o=l,h=!1;function u(f,R,q,V,Y){let Q=!1,W=T(V,q,R);o!==W&&(o=W,M(o.object)),Q=A(f,V,q,Y),Q&&O(f,V,q,Y),Y!==null&&n.update(Y,e.ELEMENT_ARRAY_BUFFER),(Q||h)&&(h=!1,_(f,R,q,V),Y!==null&&e.bindBuffer(e.ELEMENT_ARRAY_BUFFER,n.get(Y).buffer))}function C(){return e.createVertexArray()}function M(f){return e.bindVertexArray(f)}function D(f){return e.deleteVertexArray(f)}function T(f,R,q){let V=q.wireframe===!0,Y=i[f.id];Y===void 0&&(Y={},i[f.id]=Y);let Q=Y[R.id];Q===void 0&&(Q={},Y[R.id]=Q);let W=Q[V];return W===void 0&&(W=g(C()),Q[V]=W),W}function g(f){let R=[],q=[],V=[];for(let Y=0;Y<t;Y++)R[Y]=0,q[Y]=0,V[Y]=0;return{geometry:null,program:null,wireframe:!1,newAttributes:R,enabledAttributes:q,attributeDivisors:V,object:f,attributes:{},index:null}}function A(f,R,q,V){let Y=o.attributes,Q=R.attributes,W=0,j=q.getAttributes();for(let F in j)if(j[F].location>=0){let Ee=Y[F],Ue=Q[F];if(Ue===void 0&&(F==="instanceMatrix"&&f.instanceMatrix&&(Ue=f.instanceMatrix),F==="instanceColor"&&f.instanceColor&&(Ue=f.instanceColor)),Ee===void 0||Ee.attribute!==Ue||Ue&&Ee.data!==Ue.data)return!0;W++}return o.attributesNum!==W||o.index!==V}function O(f,R,q,V){let Y={},Q=R.attributes,W=0,j=q.getAttributes();for(let F in j)if(j[F].location>=0){let Ee=Q[F];Ee===void 0&&(F==="instanceMatrix"&&f.instanceMatrix&&(Ee=f.instanceMatrix),F==="instanceColor"&&f.instanceColor&&(Ee=f.instanceColor));let Ue={};Ue.attribute=Ee,Ee&&Ee.data&&(Ue.data=Ee.data),Y[F]=Ue,W++}o.attributes=Y,o.attributesNum=W,o.index=V}function L(){let f=o.newAttributes;for(let R=0,q=f.length;R<q;R++)f[R]=0}function c(f){r(f,0)}function r(f,R){let q=o.newAttributes,V=o.enabledAttributes,Y=o.attributeDivisors;q[f]=1,V[f]===0&&(e.enableVertexAttribArray(f),V[f]=1),Y[f]!==R&&(e.vertexAttribDivisor(f,R),Y[f]=R)}function U(){let f=o.newAttributes,R=o.enabledAttributes;for(let q=0,V=R.length;q<V;q++)R[q]!==f[q]&&(e.disableVertexAttribArray(q),R[q]=0)}function x(f,R,q,V,Y,Q,W){W===!0?e.vertexAttribIPointer(f,R,q,Y,Q):e.vertexAttribPointer(f,R,q,V,Y,Q)}function _(f,R,q,V){L();let Y=V.attributes,Q=q.getAttributes(),W=R.defaultAttributeValues;for(let j in Q){let F=Q[j];if(F.location>=0){let he=Y[j];if(he===void 0&&(j==="instanceMatrix"&&f.instanceMatrix&&(he=f.instanceMatrix),j==="instanceColor"&&f.instanceColor&&(he=f.instanceColor)),he!==void 0){let Ee=he.normalized,Ue=he.itemSize,Ge=n.get(he);if(Ge===void 0)continue;let Ze=Ge.buffer,z=Ge.type,J=Ge.bytesPerElement,de=z===e.INT||z===e.UNSIGNED_INT||he.gpuType===pr;if(he.isInterleavedBufferAttribute){let ne=he.data,ge=ne.stride,Be=he.offset;if(ne.isInstancedInterleavedBuffer){for(let xe=0;xe<F.locationSize;xe++)r(F.location+xe,ne.meshPerAttribute);f.isInstancedMesh!==!0&&V._maxInstanceCount===void 0&&(V._maxInstanceCount=ne.meshPerAttribute*ne.count)}else for(let xe=0;xe<F.locationSize;xe++)c(F.location+xe);e.bindBuffer(e.ARRAY_BUFFER,Ze);for(let xe=0;xe<F.locationSize;xe++)x(F.location+xe,Ue/F.locationSize,z,Ee,ge*J,(Be+Ue/F.locationSize*xe)*J,de)}else{if(he.isInstancedBufferAttribute){for(let ne=0;ne<F.locationSize;ne++)r(F.location+ne,he.meshPerAttribute);f.isInstancedMesh!==!0&&V._maxInstanceCount===void 0&&(V._maxInstanceCount=he.meshPerAttribute*he.count)}else for(let ne=0;ne<F.locationSize;ne++)c(F.location+ne);e.bindBuffer(e.ARRAY_BUFFER,Ze);for(let ne=0;ne<F.locationSize;ne++)x(F.location+ne,Ue/F.locationSize,z,Ee,Ue*J,Ue/F.locationSize*ne*J,de)}}else if(W!==void 0){let Ee=W[j];if(Ee!==void 0)switch(Ee.length){case 2:e.vertexAttrib2fv(F.location,Ee);break;case 3:e.vertexAttrib3fv(F.location,Ee);break;case 4:e.vertexAttrib4fv(F.location,Ee);break;default:e.vertexAttrib1fv(F.location,Ee)}}}}U()}function H(){G();for(let f in i){let R=i[f];for(let q in R){let V=R[q];for(let Y in V)D(V[Y].object),delete V[Y];delete R[q]}delete i[f]}}function P(f){if(i[f.id]===void 0)return;let R=i[f.id];for(let q in R){let V=R[q];for(let Y in V)D(V[Y].object),delete V[Y];delete R[q]}delete i[f.id]}function y(f){for(let R in i){let q=i[R];if(q[f.id]===void 0)continue;let V=q[f.id];for(let Y in V)D(V[Y].object),delete V[Y];delete q[f.id]}}function G(){p(),h=!0,o!==l&&(o=l,M(o.object))}function p(){l.geometry=null,l.program=null,l.wireframe=!1}return{setup:u,reset:G,resetDefaultState:p,dispose:H,releaseStatesOfGeometry:P,releaseStatesOfProgram:y,initAttributes:L,enableAttribute:c,disableUnusedAttributes:U}}function ql(e,n,t){let i;function l(M){i=M}function o(M,D){e.drawArrays(i,M,D),t.update(D,i,1)}function h(M,D,T){T!==0&&(e.drawArraysInstanced(i,M,D,T),t.update(D,i,T))}function u(M,D,T){if(T===0)return;n.get("WEBGL_multi_draw").multiDrawArraysWEBGL(i,M,0,D,0,T);let A=0;for(let O=0;O<T;O++)A+=D[O];t.update(A,i,1)}function C(M,D,T,g){if(T===0)return;let A=n.get("WEBGL_multi_draw");if(A===null)for(let O=0;O<M.length;O++)h(M[O],D[O],g[O]);else{A.multiDrawArraysInstancedWEBGL(i,M,0,D,0,g,0,T);let O=0;for(let L=0;L<T;L++)O+=D[L]*g[L];t.update(O,i,1)}}this.setMode=l,this.render=o,this.renderInstances=h,this.renderMultiDraw=u,this.renderMultiDrawInstances=C}function Kl(e,n,t,i){let l;function o(){if(l!==void 0)return l;if(n.has("EXT_texture_filter_anisotropic")===!0){let y=n.get("EXT_texture_filter_anisotropic");l=e.getParameter(y.MAX_TEXTURE_MAX_ANISOTROPY_EXT)}else l=0;return l}function h(y){return!(y!==Tt&&i.convert(y)!==e.getParameter(e.IMPLEMENTATION_COLOR_READ_FORMAT))}function u(y){let G=y===_n&&(n.has("EXT_color_buffer_half_float")||n.has("EXT_color_buffer_float"));return!(y!==yt&&i.convert(y)!==e.getParameter(e.IMPLEMENTATION_COLOR_READ_TYPE)&&y!==Dt&&!G)}function C(y){if(y==="highp"){if(e.getShaderPrecisionFormat(e.VERTEX_SHADER,e.HIGH_FLOAT).precision>0&&e.getShaderPrecisionFormat(e.FRAGMENT_SHADER,e.HIGH_FLOAT).precision>0)return"highp";y="mediump"}return y==="mediump"&&e.getShaderPrecisionFormat(e.VERTEX_SHADER,e.MEDIUM_FLOAT).precision>0&&e.getShaderPrecisionFormat(e.FRAGMENT_SHADER,e.MEDIUM_FLOAT).precision>0?"mediump":"lowp"}let M=t.precision!==void 0?t.precision:"highp",D=C(M);D!==M&&(console.warn("THREE.WebGLRenderer:",M,"not supported, using",D,"instead."),M=D);let T=t.logarithmicDepthBuffer===!0,g=t.reverseDepthBuffer===!0&&n.has("EXT_clip_control"),A=e.getParameter(e.MAX_TEXTURE_IMAGE_UNITS),O=e.getParameter(e.MAX_VERTEX_TEXTURE_IMAGE_UNITS),L=e.getParameter(e.MAX_TEXTURE_SIZE),c=e.getParameter(e.MAX_CUBE_MAP_TEXTURE_SIZE),r=e.getParameter(e.MAX_VERTEX_ATTRIBS),U=e.getParameter(e.MAX_VERTEX_UNIFORM_VECTORS),x=e.getParameter(e.MAX_VARYING_VECTORS),_=e.getParameter(e.MAX_FRAGMENT_UNIFORM_VECTORS),H=O>0,P=e.getParameter(e.MAX_SAMPLES);return{isWebGL2:!0,getMaxAnisotropy:o,getMaxPrecision:C,textureFormatReadable:h,textureTypeReadable:u,precision:M,logarithmicDepthBuffer:T,reverseDepthBuffer:g,maxTextures:A,maxVertexTextures:O,maxTextureSize:L,maxCubemapSize:c,maxAttributes:r,maxVertexUniforms:U,maxVaryings:x,maxFragmentUniforms:_,vertexTextures:H,maxSamples:P}}function $l(e){let n=this,t=null,i=0,l=!1,o=!1,h=new Br,u=new Fe,C={value:null,needsUpdate:!1};this.uniform=C,this.numPlanes=0,this.numIntersection=0,this.init=function(T,g){let A=T.length!==0||g||i!==0||l;return l=g,i=T.length,A},this.beginShadows=function(){o=!0,D(null)},this.endShadows=function(){o=!1},this.setGlobalState=function(T,g){t=D(T,g,0)},this.setState=function(T,g,A){let O=T.clippingPlanes,L=T.clipIntersection,c=T.clipShadows,r=e.get(T);if(!l||O===null||O.length===0||o&&!c)o?D(null):M();else{let U=o?0:i,x=U*4,_=r.clippingState||null;C.value=_,_=D(O,g,x,A);for(let H=0;H!==x;++H)_[H]=t[H];r.clippingState=_,this.numIntersection=L?this.numPlanes:0,this.numPlanes+=U}};function M(){C.value!==t&&(C.value=t,C.needsUpdate=i>0),n.numPlanes=i,n.numIntersection=0}function D(T,g,A,O){let L=T!==null?T.length:0,c=null;if(L!==0){if(c=C.value,O!==!0||c===null){let r=A+L*4,U=g.matrixWorldInverse;u.getNormalMatrix(U),(c===null||c.length<r)&&(c=new Float32Array(r));for(let x=0,_=A;x!==L;++x,_+=4)h.copy(T[x]).applyMatrix4(U,u),h.normal.toArray(c,_),c[_+3]=h.constant}C.value=c,C.needsUpdate=!0}return n.numPlanes=L,n.numIntersection=0,c}}function Zl(e){let n=new WeakMap;function t(h,u){return u===yn?h.mapping=Qt:u===Nn&&(h.mapping=kt),h}function i(h){if(h&&h.isTexture){let u=h.mapping;if(u===yn||u===Nn)if(n.has(h)){let C=n.get(h).texture;return t(C,h.mapping)}else{let C=h.image;if(C&&C.height>0){let M=new Gr(C.height);return M.fromEquirectangularTexture(e,h),n.set(h,M),h.addEventListener("dispose",l),t(M.texture,h.mapping)}else return null}}return h}function l(h){let u=h.target;u.removeEventListener("dispose",l);let C=n.get(u);C!==void 0&&(n.delete(u),C.dispose())}function o(){n=new WeakMap}return{get:i,dispose:o}}var Gt=4,Gi=[.125,.215,.35,.446,.526,.582],Ut=20,Pn=new Hr,Hi=new Ke,Ln=null,Un=0,Dn=0,wn=!1,Lt=(1+Math.sqrt(5))/2,Ot=1/Lt,Vi=[new ze(-Lt,Ot,0),new ze(Lt,Ot,0),new ze(-Ot,0,Lt),new ze(Ot,0,Lt),new ze(0,Lt,-Ot),new ze(0,Lt,Ot),new ze(-1,1,-1),new ze(1,1,-1),new ze(-1,1,1),new ze(1,1,1)],Ql=new ze,hn=class{constructor(n){this._renderer=n,this._pingPongRenderTarget=null,this._lodMax=0,this._cubeSize=0,this._lodPlanes=[],this._sizeLods=[],this._sigmas=[],this._blurMaterial=null,this._cubemapMaterial=null,this._equirectMaterial=null,this._compileMaterial(this._blurMaterial)}fromScene(n,t=0,i=.1,l=100,o={}){let{size:h=256,position:u=Ql}=o;Ln=this._renderer.getRenderTarget(),Un=this._renderer.getActiveCubeFace(),Dn=this._renderer.getActiveMipmapLevel(),wn=this._renderer.xr.enabled,this._renderer.xr.enabled=!1,this._setSize(h);let C=this._allocateTargets();return C.depthBuffer=!0,this._sceneToCubeUV(n,i,l,C,u),t>0&&this._blur(C,0,0,t),this._applyPMREM(C),this._cleanup(C),C}fromEquirectangular(n,t=null){return this._fromTexture(n,t)}fromCubemap(n,t=null){return this._fromTexture(n,t)}compileCubemapShader(){this._cubemapMaterial===null&&(this._cubemapMaterial=Wi(),this._compileMaterial(this._cubemapMaterial))}compileEquirectangularShader(){this._equirectMaterial===null&&(this._equirectMaterial=zi(),this._compileMaterial(this._equirectMaterial))}dispose(){this._dispose(),this._cubemapMaterial!==null&&this._cubemapMaterial.dispose(),this._equirectMaterial!==null&&this._equirectMaterial.dispose()}_setSize(n){this._lodMax=Math.floor(Math.log2(n)),this._cubeSize=Math.pow(2,this._lodMax)}_dispose(){this._blurMaterial!==null&&this._blurMaterial.dispose(),this._pingPongRenderTarget!==null&&this._pingPongRenderTarget.dispose();for(let n=0;n<this._lodPlanes.length;n++)this._lodPlanes[n].dispose()}_cleanup(n){this._renderer.setRenderTarget(Ln,Un,Dn),this._renderer.xr.enabled=wn,n.scissorTest=!1,an(n,0,0,n.width,n.height)}_fromTexture(n,t){n.mapping===Qt||n.mapping===kt?this._setSize(n.image.length===0?16:n.image[0].width||n.image[0].image.width):this._setSize(n.image.width/4),Ln=this._renderer.getRenderTarget(),Un=this._renderer.getActiveCubeFace(),Dn=this._renderer.getActiveMipmapLevel(),wn=this._renderer.xr.enabled,this._renderer.xr.enabled=!1;let i=t||this._allocateTargets();return this._textureToCubeUV(n,i),this._applyPMREM(i),this._cleanup(i),i}_allocateTargets(){let n=3*Math.max(this._cubeSize,112),t=4*this._cubeSize,i={magFilter:Bt,minFilter:Bt,generateMipmaps:!1,type:_n,format:Tt,colorSpace:vn,depthBuffer:!1},l=ki(n,t,i);if(this._pingPongRenderTarget===null||this._pingPongRenderTarget.width!==n||this._pingPongRenderTarget.height!==t){this._pingPongRenderTarget!==null&&this._dispose(),this._pingPongRenderTarget=ki(n,t,i);let{_lodMax:o}=this;({sizeLods:this._sizeLods,lodPlanes:this._lodPlanes,sigmas:this._sigmas}=Jl(o)),this._blurMaterial=jl(o,n,t)}return l}_compileMaterial(n){let t=new xt(this._lodPlanes[0],n);this._renderer.compile(t,Pn)}_sceneToCubeUV(n,t,i,l,o){let C=new sn(90,1,t,i),M=[1,-1,1,1,1,1],D=[1,1,1,-1,-1,-1],T=this._renderer,g=T.autoClear,A=T.toneMapping;T.getClearColor(Hi),T.toneMapping=At,T.autoClear=!1;let O=new Vr({name:"PMREM.Background",side:mt,depthWrite:!1,depthTest:!1}),L=new xt(new cr,O),c=!1,r=n.background;r?r.isColor&&(O.color.copy(r),n.background=null,c=!0):(O.color.copy(Hi),c=!0);for(let U=0;U<6;U++){let x=U%3;x===0?(C.up.set(0,M[U],0),C.position.set(o.x,o.y,o.z),C.lookAt(o.x+D[U],o.y,o.z)):x===1?(C.up.set(0,0,M[U]),C.position.set(o.x,o.y,o.z),C.lookAt(o.x,o.y+D[U],o.z)):(C.up.set(0,M[U],0),C.position.set(o.x,o.y,o.z),C.lookAt(o.x,o.y,o.z+D[U]));let _=this._cubeSize;an(l,x*_,U>2?_:0,_,_),T.setRenderTarget(l),c&&T.render(L,C),T.render(n,C)}L.geometry.dispose(),L.material.dispose(),T.toneMapping=A,T.autoClear=g,n.background=r}_textureToCubeUV(n,t){let i=this._renderer,l=n.mapping===Qt||n.mapping===kt;l?(this._cubemapMaterial===null&&(this._cubemapMaterial=Wi()),this._cubemapMaterial.uniforms.flipEnvMap.value=n.isRenderTargetTexture===!1?-1:1):this._equirectMaterial===null&&(this._equirectMaterial=zi());let o=l?this._cubemapMaterial:this._equirectMaterial,h=new xt(this._lodPlanes[0],o),u=o.uniforms;u.envMap.value=n;let C=this._cubeSize;an(t,0,0,3*C,2*C),i.setRenderTarget(t),i.render(h,Pn)}_applyPMREM(n){let t=this._renderer,i=t.autoClear;t.autoClear=!1;let l=this._lodPlanes.length;for(let o=1;o<l;o++){let h=Math.sqrt(this._sigmas[o]*this._sigmas[o]-this._sigmas[o-1]*this._sigmas[o-1]),u=Vi[(l-o-1)%Vi.length];this._blur(n,o-1,o,h,u)}t.autoClear=i}_blur(n,t,i,l,o){let h=this._pingPongRenderTarget;this._halfBlur(n,h,t,i,l,"latitudinal",o),this._halfBlur(h,n,i,i,l,"longitudinal",o)}_halfBlur(n,t,i,l,o,h,u){let C=this._renderer,M=this._blurMaterial;h!=="latitudinal"&&h!=="longitudinal"&&console.error("blur direction must be either latitudinal or longitudinal!");let D=3,T=new xt(this._lodPlanes[l],M),g=M.uniforms,A=this._sizeLods[i]-1,O=isFinite(o)?Math.PI/(2*A):2*Math.PI/(2*Ut-1),L=o/O,c=isFinite(o)?1+Math.floor(D*L):Ut;c>Ut&&console.warn(`sigmaRadians, ${o}, is too large and will clip, as it requested ${c} samples when the maximum is set to ${Ut}`);let r=[],U=0;for(let y=0;y<Ut;++y){let G=y/L,p=Math.exp(-G*G/2);r.push(p),y===0?U+=p:y<c&&(U+=2*p)}for(let y=0;y<r.length;y++)r[y]=r[y]/U;g.envMap.value=n.texture,g.samples.value=c,g.weights.value=r,g.latitudinal.value=h==="latitudinal",u&&(g.poleAxis.value=u);let{_lodMax:x}=this;g.dTheta.value=O,g.mipInt.value=x-i;let _=this._sizeLods[l],H=3*_*(l>x-Gt?l-x+Gt:0),P=4*(this._cubeSize-_);an(t,H,P,3*_,2*_),C.setRenderTarget(t),C.render(T,Pn)}};function Jl(e){let n=[],t=[],i=[],l=e,o=e-Gt+1+Gi.length;for(let h=0;h<o;h++){let u=Math.pow(2,l);t.push(u);let C=1/u;h>e-Gt?C=Gi[h-e+Gt-1]:h===0&&(C=0),i.push(C);let M=1/(u-2),D=-M,T=1+M,g=[D,D,T,D,T,T,D,D,T,T,D,T],A=6,O=6,L=3,c=2,r=1,U=new Float32Array(L*O*A),x=new Float32Array(c*O*A),_=new Float32Array(r*O*A);for(let P=0;P<A;P++){let y=P%3*2/3-1,G=P>2?0:-1,p=[y,G,0,y+2/3,G,0,y+2/3,G+1,0,y,G,0,y+2/3,G+1,0,y,G+1,0];U.set(p,L*O*P),x.set(g,c*O*P);let f=[P,P,P,P,P,P];_.set(f,r*O*P)}let H=new hr;H.setAttribute("position",new ln(U,L)),H.setAttribute("uv",new ln(x,c)),H.setAttribute("faceIndex",new ln(_,r)),n.push(H),l>Gt&&l--}return{lodPlanes:n,sizeLods:t,sigmas:i}}function ki(e,n,t){let i=new zt(e,n,t);return i.texture.mapping=mn,i.texture.name="PMREM.cubeUv",i.scissorTest=!0,i}function an(e,n,t,i,l){e.viewport.set(n,t,i,l),e.scissor.set(n,t,i,l)}function jl(e,n,t){let i=new Float32Array(Ut),l=new ze(0,1,0);return new It({name:"SphericalGaussianBlur",defines:{n:Ut,CUBEUV_TEXEL_WIDTH:1/n,CUBEUV_TEXEL_HEIGHT:1/t,CUBEUV_MAX_MIP:`${e}.0`},uniforms:{envMap:{value:null},samples:{value:1},weights:{value:i},latitudinal:{value:!1},dTheta:{value:0},mipInt:{value:0},poleAxis:{value:l}},vertexShader:Jn(),fragmentShader:`

			precision mediump float;
			precision mediump int;

			varying vec3 vOutputDirection;

			uniform sampler2D envMap;
			uniform int samples;
			uniform float weights[ n ];
			uniform bool latitudinal;
			uniform float dTheta;
			uniform float mipInt;
			uniform vec3 poleAxis;

			#define ENVMAP_TYPE_CUBE_UV
			#include <cube_uv_reflection_fragment>

			vec3 getSample( float theta, vec3 axis ) {

				float cosTheta = cos( theta );
				// Rodrigues' axis-angle rotation
				vec3 sampleDirection = vOutputDirection * cosTheta
					+ cross( axis, vOutputDirection ) * sin( theta )
					+ axis * dot( axis, vOutputDirection ) * ( 1.0 - cosTheta );

				return bilinearCubeUV( envMap, sampleDirection, mipInt );

			}

			void main() {

				vec3 axis = latitudinal ? poleAxis : cross( poleAxis, vOutputDirection );

				if ( all( equal( axis, vec3( 0.0 ) ) ) ) {

					axis = vec3( vOutputDirection.z, 0.0, - vOutputDirection.x );

				}

				axis = normalize( axis );

				gl_FragColor = vec4( 0.0, 0.0, 0.0, 1.0 );
				gl_FragColor.rgb += weights[ 0 ] * getSample( 0.0, axis );

				for ( int i = 1; i < n; i++ ) {

					if ( i >= samples ) {

						break;

					}

					float theta = dTheta * float( i );
					gl_FragColor.rgb += weights[ i ] * getSample( -1.0 * theta, axis );
					gl_FragColor.rgb += weights[ i ] * getSample( theta, axis );

				}

			}
		`,blending:wt,depthTest:!1,depthWrite:!1})}function zi(){return new It({name:"EquirectangularToCubeUV",uniforms:{envMap:{value:null}},vertexShader:Jn(),fragmentShader:`

			precision mediump float;
			precision mediump int;

			varying vec3 vOutputDirection;

			uniform sampler2D envMap;

			#include <common>

			void main() {

				vec3 outputDirection = normalize( vOutputDirection );
				vec2 uv = equirectUv( outputDirection );

				gl_FragColor = vec4( texture2D ( envMap, uv ).rgb, 1.0 );

			}
		`,blending:wt,depthTest:!1,depthWrite:!1})}function Wi(){return new It({name:"CubemapToCubeUV",uniforms:{envMap:{value:null},flipEnvMap:{value:-1}},vertexShader:Jn(),fragmentShader:`

			precision mediump float;
			precision mediump int;

			uniform float flipEnvMap;

			varying vec3 vOutputDirection;

			uniform samplerCube envMap;

			void main() {

				gl_FragColor = textureCube( envMap, vec3( flipEnvMap * vOutputDirection.x, vOutputDirection.yz ) );

			}
		`,blending:wt,depthTest:!1,depthWrite:!1})}function Jn(){return`

		precision mediump float;
		precision mediump int;

		attribute float faceIndex;

		varying vec3 vOutputDirection;

		// RH coordinate system; PMREM face-indexing convention
		vec3 getDirection( vec2 uv, float face ) {

			uv = 2.0 * uv - 1.0;

			vec3 direction = vec3( uv, 1.0 );

			if ( face == 0.0 ) {

				direction = direction.zyx; // ( 1, v, u ) pos x

			} else if ( face == 1.0 ) {

				direction = direction.xzy;
				direction.xz *= -1.0; // ( -u, 1, -v ) pos y

			} else if ( face == 2.0 ) {

				direction.x *= -1.0; // ( -u, v, 1 ) pos z

			} else if ( face == 3.0 ) {

				direction = direction.zyx;
				direction.xz *= -1.0; // ( -1, v, -u ) neg x

			} else if ( face == 4.0 ) {

				direction = direction.xzy;
				direction.xy *= -1.0; // ( -u, -1, v ) neg y

			} else if ( face == 5.0 ) {

				direction.z *= -1.0; // ( u, v, -1 ) neg z

			}

			return direction;

		}

		void main() {

			vOutputDirection = getDirection( uv, faceIndex );
			gl_Position = vec4( position, 1.0 );

		}
	`}function ec(e){let n=new WeakMap,t=null;function i(u){if(u&&u.isTexture){let C=u.mapping,M=C===yn||C===Nn,D=C===Qt||C===kt;if(M||D){let T=n.get(u),g=T!==void 0?T.texture.pmremVersion:0;if(u.isRenderTargetTexture&&u.pmremVersion!==g)return t===null&&(t=new hn(e)),T=M?t.fromEquirectangular(u,T):t.fromCubemap(u,T),T.texture.pmremVersion=u.pmremVersion,n.set(u,T),T.texture;if(T!==void 0)return T.texture;{let A=u.image;return M&&A&&A.height>0||D&&A&&l(A)?(t===null&&(t=new hn(e)),T=M?t.fromEquirectangular(u):t.fromCubemap(u),T.texture.pmremVersion=u.pmremVersion,n.set(u,T),u.addEventListener("dispose",o),T.texture):null}}}return u}function l(u){let C=0,M=6;for(let D=0;D<M;D++)u[D]!==void 0&&C++;return C===M}function o(u){let C=u.target;C.removeEventListener("dispose",o);let M=n.get(C);M!==void 0&&(n.delete(C),M.dispose())}function h(){n=new WeakMap,t!==null&&(t.dispose(),t=null)}return{get:i,dispose:h}}function tc(e){let n={};function t(i){if(n[i]!==void 0)return n[i];let l;switch(i){case"WEBGL_depth_texture":l=e.getExtension("WEBGL_depth_texture")||e.getExtension("MOZ_WEBGL_depth_texture")||e.getExtension("WEBKIT_WEBGL_depth_texture");break;case"EXT_texture_filter_anisotropic":l=e.getExtension("EXT_texture_filter_anisotropic")||e.getExtension("MOZ_EXT_texture_filter_anisotropic")||e.getExtension("WEBKIT_EXT_texture_filter_anisotropic");break;case"WEBGL_compressed_texture_s3tc":l=e.getExtension("WEBGL_compressed_texture_s3tc")||e.getExtension("MOZ_WEBGL_compressed_texture_s3tc")||e.getExtension("WEBKIT_WEBGL_compressed_texture_s3tc");break;case"WEBGL_compressed_texture_pvrtc":l=e.getExtension("WEBGL_compressed_texture_pvrtc")||e.getExtension("WEBKIT_WEBGL_compressed_texture_pvrtc");break;default:l=e.getExtension(i)}return n[i]=l,l}return{has:function(i){return t(i)!==null},init:function(){t("EXT_color_buffer_float"),t("WEBGL_clip_cull_distance"),t("OES_texture_float_linear"),t("EXT_color_buffer_half_float"),t("WEBGL_multisampled_render_to_texture"),t("WEBGL_render_shared_exponent")},get:function(i){let l=t(i);return l===null&&cn("THREE.WebGLRenderer: "+i+" extension not supported."),l}}}function nc(e,n,t,i){let l={},o=new WeakMap;function h(T){let g=T.target;g.index!==null&&n.remove(g.index);for(let O in g.attributes)n.remove(g.attributes[O]);g.removeEventListener("dispose",h),delete l[g.id];let A=o.get(g);A&&(n.remove(A),o.delete(g)),i.releaseStatesOfGeometry(g),g.isInstancedBufferGeometry===!0&&delete g._maxInstanceCount,t.memory.geometries--}function u(T,g){return l[g.id]===!0||(g.addEventListener("dispose",h),l[g.id]=!0,t.memory.geometries++),g}function C(T){let g=T.attributes;for(let A in g)n.update(g[A],e.ARRAY_BUFFER)}function M(T){let g=[],A=T.index,O=T.attributes.position,L=0;if(A!==null){let U=A.array;L=A.version;for(let x=0,_=U.length;x<_;x+=3){let H=U[x+0],P=U[x+1],y=U[x+2];g.push(H,P,P,y,y,H)}}else if(O!==void 0){let U=O.array;L=O.version;for(let x=0,_=U.length/3-1;x<_;x+=3){let H=x+0,P=x+1,y=x+2;g.push(H,P,P,y,y,H)}}else return;let c=new(Wr(g)?kr:zr)(g,1);c.version=L;let r=o.get(T);r&&n.remove(r),o.set(T,c)}function D(T){let g=o.get(T);if(g){let A=T.index;A!==null&&g.version<A.version&&M(T)}else M(T);return o.get(T)}return{get:u,update:C,getWireframeAttribute:D}}function ic(e,n,t){let i;function l(g){i=g}let o,h;function u(g){o=g.type,h=g.bytesPerElement}function C(g,A){e.drawElements(i,A,o,g*h),t.update(A,i,1)}function M(g,A,O){O!==0&&(e.drawElementsInstanced(i,A,o,g*h,O),t.update(A,i,O))}function D(g,A,O){if(O===0)return;n.get("WEBGL_multi_draw").multiDrawElementsWEBGL(i,A,0,o,g,0,O);let c=0;for(let r=0;r<O;r++)c+=A[r];t.update(c,i,1)}function T(g,A,O,L){if(O===0)return;let c=n.get("WEBGL_multi_draw");if(c===null)for(let r=0;r<g.length;r++)M(g[r]/h,A[r],L[r]);else{c.multiDrawElementsInstancedWEBGL(i,A,0,o,g,0,L,0,O);let r=0;for(let U=0;U<O;U++)r+=A[U]*L[U];t.update(r,i,1)}}this.setMode=l,this.setIndex=u,this.render=C,this.renderInstances=M,this.renderMultiDraw=D,this.renderMultiDrawInstances=T}function rc(e){let n={geometries:0,textures:0},t={frame:0,calls:0,triangles:0,points:0,lines:0};function i(o,h,u){switch(t.calls++,h){case e.TRIANGLES:t.triangles+=u*(o/3);break;case e.LINES:t.lines+=u*(o/2);break;case e.LINE_STRIP:t.lines+=u*(o-1);break;case e.LINE_LOOP:t.lines+=u*o;break;case e.POINTS:t.points+=u*o;break;default:console.error("THREE.WebGLInfo: Unknown draw mode:",h);break}}function l(){t.calls=0,t.triangles=0,t.points=0,t.lines=0}return{memory:n,render:t,programs:null,autoReset:!0,reset:l,update:i}}function ac(e,n,t){let i=new WeakMap,l=new ct;function o(h,u,C){let M=h.morphTargetInfluences,D=u.morphAttributes.position||u.morphAttributes.normal||u.morphAttributes.color,T=D!==void 0?D.length:0,g=i.get(u);if(g===void 0||g.count!==T){let p=function(){y.dispose(),i.delete(u),u.removeEventListener("dispose",p)};g!==void 0&&g.texture.dispose();let A=u.morphAttributes.position!==void 0,O=u.morphAttributes.normal!==void 0,L=u.morphAttributes.color!==void 0,c=u.morphAttributes.position||[],r=u.morphAttributes.normal||[],U=u.morphAttributes.color||[],x=0;A===!0&&(x=1),O===!0&&(x=2),L===!0&&(x=3);let _=u.attributes.position.count*x,H=1;_>n.maxTextureSize&&(H=Math.ceil(_/n.maxTextureSize),_=n.maxTextureSize);let P=new Float32Array(_*H*4*T),y=new mr(P,_,H,T);y.type=Dt,y.needsUpdate=!0;let G=x*4;for(let f=0;f<T;f++){let R=c[f],q=r[f],V=U[f],Y=_*H*4*f;for(let Q=0;Q<R.count;Q++){let W=Q*G;A===!0&&(l.fromBufferAttribute(R,Q),P[Y+W+0]=l.x,P[Y+W+1]=l.y,P[Y+W+2]=l.z,P[Y+W+3]=0),O===!0&&(l.fromBufferAttribute(q,Q),P[Y+W+4]=l.x,P[Y+W+5]=l.y,P[Y+W+6]=l.z,P[Y+W+7]=0),L===!0&&(l.fromBufferAttribute(V,Q),P[Y+W+8]=l.x,P[Y+W+9]=l.y,P[Y+W+10]=l.z,P[Y+W+11]=V.itemSize===4?l.w:1)}}g={count:T,texture:y,size:new ft(_,H)},i.set(u,g),u.addEventListener("dispose",p)}if(h.isInstancedMesh===!0&&h.morphTexture!==null)C.getUniforms().setValue(e,"morphTexture",h.morphTexture,t);else{let A=0;for(let L=0;L<M.length;L++)A+=M[L];let O=u.morphTargetsRelative?1:1-A;C.getUniforms().setValue(e,"morphTargetBaseInfluence",O),C.getUniforms().setValue(e,"morphTargetInfluences",M)}C.getUniforms().setValue(e,"morphTargetsTexture",g.texture,t),C.getUniforms().setValue(e,"morphTargetsTextureSize",g.size)}return{update:o}}function oc(e,n,t,i){let l=new WeakMap;function o(C){let M=i.render.frame,D=C.geometry,T=n.get(C,D);if(l.get(T)!==M&&(n.update(T),l.set(T,M)),C.isInstancedMesh&&(C.hasEventListener("dispose",u)===!1&&C.addEventListener("dispose",u),l.get(C)!==M&&(t.update(C.instanceMatrix,e.ARRAY_BUFFER),C.instanceColor!==null&&t.update(C.instanceColor,e.ARRAY_BUFFER),l.set(C,M))),C.isSkinnedMesh){let g=C.skeleton;l.get(g)!==M&&(g.update(),l.set(g,M))}return T}function h(){l=new WeakMap}function u(C){let M=C.target;M.removeEventListener("dispose",u),t.remove(M.instanceMatrix),M.instanceColor!==null&&t.remove(M.instanceColor)}return{update:o,dispose:h}}var Pr=new gr,Xi=new vr(1,1),Lr=new mr,Ur=new Yr,Dr=new Xr,Yi=[],qi=[],Ki=new Float32Array(16),$i=new Float32Array(9),Zi=new Float32Array(4);function Wt(e,n,t){let i=e[0];if(i<=0||i>0)return e;let l=n*t,o=Yi[l];if(o===void 0&&(o=new Float32Array(l),Yi[l]=o),n!==0){i.toArray(o,0);for(let h=1,u=0;h!==n;++h)u+=t,e[h].toArray(o,u)}return o}function nt(e,n){if(e.length!==n.length)return!1;for(let t=0,i=e.length;t<i;t++)if(e[t]!==n[t])return!1;return!0}function it(e,n){for(let t=0,i=n.length;t<i;t++)e[t]=n[t]}function gn(e,n){let t=qi[n];t===void 0&&(t=new Int32Array(n),qi[n]=t);for(let i=0;i!==n;++i)t[i]=e.allocateTextureUnit();return t}function sc(e,n){let t=this.cache;t[0]!==n&&(e.uniform1f(this.addr,n),t[0]=n)}function lc(e,n){let t=this.cache;if(n.x!==void 0)(t[0]!==n.x||t[1]!==n.y)&&(e.uniform2f(this.addr,n.x,n.y),t[0]=n.x,t[1]=n.y);else{if(nt(t,n))return;e.uniform2fv(this.addr,n),it(t,n)}}function cc(e,n){let t=this.cache;if(n.x!==void 0)(t[0]!==n.x||t[1]!==n.y||t[2]!==n.z)&&(e.uniform3f(this.addr,n.x,n.y,n.z),t[0]=n.x,t[1]=n.y,t[2]=n.z);else if(n.r!==void 0)(t[0]!==n.r||t[1]!==n.g||t[2]!==n.b)&&(e.uniform3f(this.addr,n.r,n.g,n.b),t[0]=n.r,t[1]=n.g,t[2]=n.b);else{if(nt(t,n))return;e.uniform3fv(this.addr,n),it(t,n)}}function fc(e,n){let t=this.cache;if(n.x!==void 0)(t[0]!==n.x||t[1]!==n.y||t[2]!==n.z||t[3]!==n.w)&&(e.uniform4f(this.addr,n.x,n.y,n.z,n.w),t[0]=n.x,t[1]=n.y,t[2]=n.z,t[3]=n.w);else{if(nt(t,n))return;e.uniform4fv(this.addr,n),it(t,n)}}function dc(e,n){let t=this.cache,i=n.elements;if(i===void 0){if(nt(t,n))return;e.uniformMatrix2fv(this.addr,!1,n),it(t,n)}else{if(nt(t,i))return;Zi.set(i),e.uniformMatrix2fv(this.addr,!1,Zi),it(t,i)}}function uc(e,n){let t=this.cache,i=n.elements;if(i===void 0){if(nt(t,n))return;e.uniformMatrix3fv(this.addr,!1,n),it(t,n)}else{if(nt(t,i))return;$i.set(i),e.uniformMatrix3fv(this.addr,!1,$i),it(t,i)}}function pc(e,n){let t=this.cache,i=n.elements;if(i===void 0){if(nt(t,n))return;e.uniformMatrix4fv(this.addr,!1,n),it(t,n)}else{if(nt(t,i))return;Ki.set(i),e.uniformMatrix4fv(this.addr,!1,Ki),it(t,i)}}function hc(e,n){let t=this.cache;t[0]!==n&&(e.uniform1i(this.addr,n),t[0]=n)}function mc(e,n){let t=this.cache;if(n.x!==void 0)(t[0]!==n.x||t[1]!==n.y)&&(e.uniform2i(this.addr,n.x,n.y),t[0]=n.x,t[1]=n.y);else{if(nt(t,n))return;e.uniform2iv(this.addr,n),it(t,n)}}function _c(e,n){let t=this.cache;if(n.x!==void 0)(t[0]!==n.x||t[1]!==n.y||t[2]!==n.z)&&(e.uniform3i(this.addr,n.x,n.y,n.z),t[0]=n.x,t[1]=n.y,t[2]=n.z);else{if(nt(t,n))return;e.uniform3iv(this.addr,n),it(t,n)}}function vc(e,n){let t=this.cache;if(n.x!==void 0)(t[0]!==n.x||t[1]!==n.y||t[2]!==n.z||t[3]!==n.w)&&(e.uniform4i(this.addr,n.x,n.y,n.z,n.w),t[0]=n.x,t[1]=n.y,t[2]=n.z,t[3]=n.w);else{if(nt(t,n))return;e.uniform4iv(this.addr,n),it(t,n)}}function gc(e,n){let t=this.cache;t[0]!==n&&(e.uniform1ui(this.addr,n),t[0]=n)}function Sc(e,n){let t=this.cache;if(n.x!==void 0)(t[0]!==n.x||t[1]!==n.y)&&(e.uniform2ui(this.addr,n.x,n.y),t[0]=n.x,t[1]=n.y);else{if(nt(t,n))return;e.uniform2uiv(this.addr,n),it(t,n)}}function Ec(e,n){let t=this.cache;if(n.x!==void 0)(t[0]!==n.x||t[1]!==n.y||t[2]!==n.z)&&(e.uniform3ui(this.addr,n.x,n.y,n.z),t[0]=n.x,t[1]=n.y,t[2]=n.z);else{if(nt(t,n))return;e.uniform3uiv(this.addr,n),it(t,n)}}function Mc(e,n){let t=this.cache;if(n.x!==void 0)(t[0]!==n.x||t[1]!==n.y||t[2]!==n.z||t[3]!==n.w)&&(e.uniform4ui(this.addr,n.x,n.y,n.z,n.w),t[0]=n.x,t[1]=n.y,t[2]=n.z,t[3]=n.w);else{if(nt(t,n))return;e.uniform4uiv(this.addr,n),it(t,n)}}function Tc(e,n,t){let i=this.cache,l=t.allocateTextureUnit();i[0]!==l&&(e.uniform1i(this.addr,l),i[0]=l);let o;this.type===e.SAMPLER_2D_SHADOW?(Xi.compareFunction=_r,o=Xi):o=Pr,t.setTexture2D(n||o,l)}function xc(e,n,t){let i=this.cache,l=t.allocateTextureUnit();i[0]!==l&&(e.uniform1i(this.addr,l),i[0]=l),t.setTexture3D(n||Ur,l)}function Ac(e,n,t){let i=this.cache,l=t.allocateTextureUnit();i[0]!==l&&(e.uniform1i(this.addr,l),i[0]=l),t.setTextureCube(n||Dr,l)}function Rc(e,n,t){let i=this.cache,l=t.allocateTextureUnit();i[0]!==l&&(e.uniform1i(this.addr,l),i[0]=l),t.setTexture2DArray(n||Lr,l)}function Cc(e){switch(e){case 5126:return sc;case 35664:return lc;case 35665:return cc;case 35666:return fc;case 35674:return dc;case 35675:return uc;case 35676:return pc;case 5124:case 35670:return hc;case 35667:case 35671:return mc;case 35668:case 35672:return _c;case 35669:case 35673:return vc;case 5125:return gc;case 36294:return Sc;case 36295:return Ec;case 36296:return Mc;case 35678:case 36198:case 36298:case 36306:case 35682:return Tc;case 35679:case 36299:case 36307:return xc;case 35680:case 36300:case 36308:case 36293:return Ac;case 36289:case 36303:case 36311:case 36292:return Rc}}function bc(e,n){e.uniform1fv(this.addr,n)}function Pc(e,n){let t=Wt(n,this.size,2);e.uniform2fv(this.addr,t)}function Lc(e,n){let t=Wt(n,this.size,3);e.uniform3fv(this.addr,t)}function Uc(e,n){let t=Wt(n,this.size,4);e.uniform4fv(this.addr,t)}function Dc(e,n){let t=Wt(n,this.size,4);e.uniformMatrix2fv(this.addr,!1,t)}function wc(e,n){let t=Wt(n,this.size,9);e.uniformMatrix3fv(this.addr,!1,t)}function Ic(e,n){let t=Wt(n,this.size,16);e.uniformMatrix4fv(this.addr,!1,t)}function yc(e,n){e.uniform1iv(this.addr,n)}function Nc(e,n){e.uniform2iv(this.addr,n)}function Oc(e,n){e.uniform3iv(this.addr,n)}function Fc(e,n){e.uniform4iv(this.addr,n)}function Bc(e,n){e.uniform1uiv(this.addr,n)}function Gc(e,n){e.uniform2uiv(this.addr,n)}function Hc(e,n){e.uniform3uiv(this.addr,n)}function Vc(e,n){e.uniform4uiv(this.addr,n)}function kc(e,n,t){let i=this.cache,l=n.length,o=gn(t,l);nt(i,o)||(e.uniform1iv(this.addr,o),it(i,o));for(let h=0;h!==l;++h)t.setTexture2D(n[h]||Pr,o[h])}function zc(e,n,t){let i=this.cache,l=n.length,o=gn(t,l);nt(i,o)||(e.uniform1iv(this.addr,o),it(i,o));for(let h=0;h!==l;++h)t.setTexture3D(n[h]||Ur,o[h])}function Wc(e,n,t){let i=this.cache,l=n.length,o=gn(t,l);nt(i,o)||(e.uniform1iv(this.addr,o),it(i,o));for(let h=0;h!==l;++h)t.setTextureCube(n[h]||Dr,o[h])}function Xc(e,n,t){let i=this.cache,l=n.length,o=gn(t,l);nt(i,o)||(e.uniform1iv(this.addr,o),it(i,o));for(let h=0;h!==l;++h)t.setTexture2DArray(n[h]||Lr,o[h])}function Yc(e){switch(e){case 5126:return bc;case 35664:return Pc;case 35665:return Lc;case 35666:return Uc;case 35674:return Dc;case 35675:return wc;case 35676:return Ic;case 5124:case 35670:return yc;case 35667:case 35671:return Nc;case 35668:case 35672:return Oc;case 35669:case 35673:return Fc;case 5125:return Bc;case 36294:return Gc;case 36295:return Hc;case 36296:return Vc;case 35678:case 36198:case 36298:case 36306:case 35682:return kc;case 35679:case 36299:case 36307:return zc;case 35680:case 36300:case 36308:case 36293:return Wc;case 36289:case 36303:case 36311:case 36292:return Xc}}var zn=class{constructor(n,t,i){this.id=n,this.addr=i,this.cache=[],this.type=t.type,this.setValue=Cc(t.type)}},Wn=class{constructor(n,t,i){this.id=n,this.addr=i,this.cache=[],this.type=t.type,this.size=t.size,this.setValue=Yc(t.type)}},Xn=class{constructor(n){this.id=n,this.seq=[],this.map={}}setValue(n,t,i){let l=this.seq;for(let o=0,h=l.length;o!==h;++o){let u=l[o];u.setValue(n,t[u.id],i)}}},In=/(\w+)(\])?(\[|\.)?/g;function Qi(e,n){e.seq.push(n),e.map[n.id]=n}function qc(e,n,t){let i=e.name,l=i.length;for(In.lastIndex=0;;){let o=In.exec(i),h=In.lastIndex,u=o[1],C=o[2]==="]",M=o[3];if(C&&(u=u|0),M===void 0||M==="["&&h+2===l){Qi(t,M===void 0?new zn(u,e,n):new Wn(u,e,n));break}else{let T=t.map[u];T===void 0&&(T=new Xn(u),Qi(t,T)),t=T}}}var Ht=class{constructor(n,t){this.seq=[],this.map={};let i=n.getProgramParameter(t,n.ACTIVE_UNIFORMS);for(let l=0;l<i;++l){let o=n.getActiveUniform(t,l),h=n.getUniformLocation(t,o.name);qc(o,h,this)}}setValue(n,t,i,l){let o=this.map[t];o!==void 0&&o.setValue(n,i,l)}setOptional(n,t,i){let l=t[i];l!==void 0&&this.setValue(n,i,l)}static upload(n,t,i,l){for(let o=0,h=t.length;o!==h;++o){let u=t[o],C=i[u.id];C.needsUpdate!==!1&&u.setValue(n,C.value,l)}}static seqWithValue(n,t){let i=[];for(let l=0,o=n.length;l!==o;++l){let h=n[l];h.id in t&&i.push(h)}return i}};function Ji(e,n,t){let i=e.createShader(n);return e.shaderSource(i,t),e.compileShader(i),i}var Kc=37297,$c=0;function Zc(e,n){let t=e.split(`
`),i=[],l=Math.max(n-6,0),o=Math.min(n+6,t.length);for(let h=l;h<o;h++){let u=h+1;i.push(`${u===n?">":" "} ${u}: ${t[h]}`)}return i.join(`
`)}var ji=new Fe;function Qc(e){tt._getMatrix(ji,tt.workingColorSpace,e);let n=`mat3( ${ji.elements.map(t=>t.toFixed(4))} )`;switch(tt.getTransfer(e)){case Er:return[n,"LinearTransferOETF"];case Ye:return[n,"sRGBTransferOETF"];default:return console.warn("THREE.WebGLProgram: Unsupported color space: ",e),[n,"LinearTransferOETF"]}}function er(e,n,t){let i=e.getShaderParameter(n,e.COMPILE_STATUS),l=e.getShaderInfoLog(n).trim();if(i&&l==="")return"";let o=/ERROR: 0:(\d+)/.exec(l);if(o){let h=parseInt(o[1]);return t.toUpperCase()+`

`+l+`

`+Zc(e.getShaderSource(n),h)}else return l}function Jc(e,n){let t=Qc(n);return[`vec4 ${e}( vec4 value ) {`,`	return ${t[1]}( vec4( value.rgb * ${t[0]}, value.a ) );`,"}"].join(`
`)}function jc(e,n){let t;switch(n){case ea:t="Linear";break;case jr:t="Reinhard";break;case Jr:t="Cineon";break;case Qr:t="ACESFilmic";break;case Zr:t="AgX";break;case $r:t="Neutral";break;case Kr:t="Custom";break;default:console.warn("THREE.WebGLProgram: Unsupported toneMapping:",n),t="Linear"}return"vec3 "+e+"( vec3 color ) { return "+t+"ToneMapping( color ); }"}var on=new ze;function ef(){tt.getLuminanceCoefficients(on);let e=on.x.toFixed(4),n=on.y.toFixed(4),t=on.z.toFixed(4);return["float luminance( const in vec3 rgb ) {",`	const vec3 weights = vec3( ${e}, ${n}, ${t} );`,"	return dot( weights, rgb );","}"].join(`
`)}function tf(e){return[e.extensionClipCullDistance?"#extension GL_ANGLE_clip_cull_distance : require":"",e.extensionMultiDraw?"#extension GL_ANGLE_multi_draw : require":""].filter(Kt).join(`
`)}function nf(e){let n=[];for(let t in e){let i=e[t];i!==!1&&n.push("#define "+t+" "+i)}return n.join(`
`)}function rf(e,n){let t={},i=e.getProgramParameter(n,e.ACTIVE_ATTRIBUTES);for(let l=0;l<i;l++){let o=e.getActiveAttrib(n,l),h=o.name,u=1;o.type===e.FLOAT_MAT2&&(u=2),o.type===e.FLOAT_MAT3&&(u=3),o.type===e.FLOAT_MAT4&&(u=4),t[h]={type:o.type,location:e.getAttribLocation(n,h),locationSize:u}}return t}function Kt(e){return e!==""}function tr(e,n){let t=n.numSpotLightShadows+n.numSpotLightMaps-n.numSpotLightShadowsWithMaps;return e.replace(/NUM_DIR_LIGHTS/g,n.numDirLights).replace(/NUM_SPOT_LIGHTS/g,n.numSpotLights).replace(/NUM_SPOT_LIGHT_MAPS/g,n.numSpotLightMaps).replace(/NUM_SPOT_LIGHT_COORDS/g,t).replace(/NUM_RECT_AREA_LIGHTS/g,n.numRectAreaLights).replace(/NUM_POINT_LIGHTS/g,n.numPointLights).replace(/NUM_HEMI_LIGHTS/g,n.numHemiLights).replace(/NUM_DIR_LIGHT_SHADOWS/g,n.numDirLightShadows).replace(/NUM_SPOT_LIGHT_SHADOWS_WITH_MAPS/g,n.numSpotLightShadowsWithMaps).replace(/NUM_SPOT_LIGHT_SHADOWS/g,n.numSpotLightShadows).replace(/NUM_POINT_LIGHT_SHADOWS/g,n.numPointLightShadows)}function nr(e,n){return e.replace(/NUM_CLIPPING_PLANES/g,n.numClippingPlanes).replace(/UNION_CLIPPING_PLANES/g,n.numClippingPlanes-n.numClipIntersection)}var af=/^[ \t]*#include +<([\w\d./]+)>/gm;function Yn(e){return e.replace(af,sf)}var of=new Map;function sf(e,n){let t=Le[n];if(t===void 0){let i=of.get(n);if(i!==void 0)t=Le[i],console.warn('THREE.WebGLRenderer: Shader chunk "%s" has been deprecated. Use "%s" instead.',n,i);else throw new Error("Can not resolve #include <"+n+">")}return Yn(t)}var lf=/#pragma unroll_loop_start\s+for\s*\(\s*int\s+i\s*=\s*(\d+)\s*;\s*i\s*<\s*(\d+)\s*;\s*i\s*\+\+\s*\)\s*{([\s\S]+?)}\s+#pragma unroll_loop_end/g;function ir(e){return e.replace(lf,cf)}function cf(e,n,t,i){let l="";for(let o=parseInt(n);o<parseInt(t);o++)l+=i.replace(/\[\s*i\s*\]/g,"[ "+o+" ]").replace(/UNROLLED_LOOP_INDEX/g,o);return l}function rr(e){let n=`precision ${e.precision} float;
	precision ${e.precision} int;
	precision ${e.precision} sampler2D;
	precision ${e.precision} samplerCube;
	precision ${e.precision} sampler3D;
	precision ${e.precision} sampler2DArray;
	precision ${e.precision} sampler2DShadow;
	precision ${e.precision} samplerCubeShadow;
	precision ${e.precision} sampler2DArrayShadow;
	precision ${e.precision} isampler2D;
	precision ${e.precision} isampler3D;
	precision ${e.precision} isamplerCube;
	precision ${e.precision} isampler2DArray;
	precision ${e.precision} usampler2D;
	precision ${e.precision} usampler3D;
	precision ${e.precision} usamplerCube;
	precision ${e.precision} usampler2DArray;
	`;return e.precision==="highp"?n+=`
#define HIGH_PRECISION`:e.precision==="mediump"?n+=`
#define MEDIUM_PRECISION`:e.precision==="lowp"&&(n+=`
#define LOW_PRECISION`),n}function ff(e){let n="SHADOWMAP_TYPE_BASIC";return e.shadowMapType===Sr?n="SHADOWMAP_TYPE_PCF":e.shadowMapType===qr?n="SHADOWMAP_TYPE_PCF_SOFT":e.shadowMapType===Et&&(n="SHADOWMAP_TYPE_VSM"),n}function df(e){let n="ENVMAP_TYPE_CUBE";if(e.envMap)switch(e.envMapMode){case Qt:case kt:n="ENVMAP_TYPE_CUBE";break;case mn:n="ENVMAP_TYPE_CUBE_UV";break}return n}function uf(e){let n="ENVMAP_MODE_REFLECTION";if(e.envMap)switch(e.envMapMode){case kt:n="ENVMAP_MODE_REFRACTION";break}return n}function pf(e){let n="ENVMAP_BLENDING_NONE";if(e.envMap)switch(e.combine){case ia:n="ENVMAP_BLENDING_MULTIPLY";break;case na:n="ENVMAP_BLENDING_MIX";break;case ta:n="ENVMAP_BLENDING_ADD";break}return n}function hf(e){let n=e.envMapCubeUVHeight;if(n===null)return null;let t=Math.log2(n)-2,i=1/n;return{texelWidth:1/(3*Math.max(Math.pow(2,t),112)),texelHeight:i,maxMip:t}}function mf(e,n,t,i){let l=e.getContext(),o=t.defines,h=t.vertexShader,u=t.fragmentShader,C=ff(t),M=df(t),D=uf(t),T=pf(t),g=hf(t),A=tf(t),O=nf(o),L=l.createProgram(),c,r,U=t.glslVersion?"#version "+t.glslVersion+`
`:"";t.isRawShaderMaterial?(c=["#define SHADER_TYPE "+t.shaderType,"#define SHADER_NAME "+t.shaderName,O].filter(Kt).join(`
`),c.length>0&&(c+=`
`),r=["#define SHADER_TYPE "+t.shaderType,"#define SHADER_NAME "+t.shaderName,O].filter(Kt).join(`
`),r.length>0&&(r+=`
`)):(c=[rr(t),"#define SHADER_TYPE "+t.shaderType,"#define SHADER_NAME "+t.shaderName,O,t.extensionClipCullDistance?"#define USE_CLIP_DISTANCE":"",t.batching?"#define USE_BATCHING":"",t.batchingColor?"#define USE_BATCHING_COLOR":"",t.instancing?"#define USE_INSTANCING":"",t.instancingColor?"#define USE_INSTANCING_COLOR":"",t.instancingMorph?"#define USE_INSTANCING_MORPH":"",t.useFog&&t.fog?"#define USE_FOG":"",t.useFog&&t.fogExp2?"#define FOG_EXP2":"",t.map?"#define USE_MAP":"",t.envMap?"#define USE_ENVMAP":"",t.envMap?"#define "+D:"",t.lightMap?"#define USE_LIGHTMAP":"",t.aoMap?"#define USE_AOMAP":"",t.bumpMap?"#define USE_BUMPMAP":"",t.normalMap?"#define USE_NORMALMAP":"",t.normalMapObjectSpace?"#define USE_NORMALMAP_OBJECTSPACE":"",t.normalMapTangentSpace?"#define USE_NORMALMAP_TANGENTSPACE":"",t.displacementMap?"#define USE_DISPLACEMENTMAP":"",t.emissiveMap?"#define USE_EMISSIVEMAP":"",t.anisotropy?"#define USE_ANISOTROPY":"",t.anisotropyMap?"#define USE_ANISOTROPYMAP":"",t.clearcoatMap?"#define USE_CLEARCOATMAP":"",t.clearcoatRoughnessMap?"#define USE_CLEARCOAT_ROUGHNESSMAP":"",t.clearcoatNormalMap?"#define USE_CLEARCOAT_NORMALMAP":"",t.iridescenceMap?"#define USE_IRIDESCENCEMAP":"",t.iridescenceThicknessMap?"#define USE_IRIDESCENCE_THICKNESSMAP":"",t.specularMap?"#define USE_SPECULARMAP":"",t.specularColorMap?"#define USE_SPECULAR_COLORMAP":"",t.specularIntensityMap?"#define USE_SPECULAR_INTENSITYMAP":"",t.roughnessMap?"#define USE_ROUGHNESSMAP":"",t.metalnessMap?"#define USE_METALNESSMAP":"",t.alphaMap?"#define USE_ALPHAMAP":"",t.alphaHash?"#define USE_ALPHAHASH":"",t.transmission?"#define USE_TRANSMISSION":"",t.transmissionMap?"#define USE_TRANSMISSIONMAP":"",t.thicknessMap?"#define USE_THICKNESSMAP":"",t.sheenColorMap?"#define USE_SHEEN_COLORMAP":"",t.sheenRoughnessMap?"#define USE_SHEEN_ROUGHNESSMAP":"",t.mapUv?"#define MAP_UV "+t.mapUv:"",t.alphaMapUv?"#define ALPHAMAP_UV "+t.alphaMapUv:"",t.lightMapUv?"#define LIGHTMAP_UV "+t.lightMapUv:"",t.aoMapUv?"#define AOMAP_UV "+t.aoMapUv:"",t.emissiveMapUv?"#define EMISSIVEMAP_UV "+t.emissiveMapUv:"",t.bumpMapUv?"#define BUMPMAP_UV "+t.bumpMapUv:"",t.normalMapUv?"#define NORMALMAP_UV "+t.normalMapUv:"",t.displacementMapUv?"#define DISPLACEMENTMAP_UV "+t.displacementMapUv:"",t.metalnessMapUv?"#define METALNESSMAP_UV "+t.metalnessMapUv:"",t.roughnessMapUv?"#define ROUGHNESSMAP_UV "+t.roughnessMapUv:"",t.anisotropyMapUv?"#define ANISOTROPYMAP_UV "+t.anisotropyMapUv:"",t.clearcoatMapUv?"#define CLEARCOATMAP_UV "+t.clearcoatMapUv:"",t.clearcoatNormalMapUv?"#define CLEARCOAT_NORMALMAP_UV "+t.clearcoatNormalMapUv:"",t.clearcoatRoughnessMapUv?"#define CLEARCOAT_ROUGHNESSMAP_UV "+t.clearcoatRoughnessMapUv:"",t.iridescenceMapUv?"#define IRIDESCENCEMAP_UV "+t.iridescenceMapUv:"",t.iridescenceThicknessMapUv?"#define IRIDESCENCE_THICKNESSMAP_UV "+t.iridescenceThicknessMapUv:"",t.sheenColorMapUv?"#define SHEEN_COLORMAP_UV "+t.sheenColorMapUv:"",t.sheenRoughnessMapUv?"#define SHEEN_ROUGHNESSMAP_UV "+t.sheenRoughnessMapUv:"",t.specularMapUv?"#define SPECULARMAP_UV "+t.specularMapUv:"",t.specularColorMapUv?"#define SPECULAR_COLORMAP_UV "+t.specularColorMapUv:"",t.specularIntensityMapUv?"#define SPECULAR_INTENSITYMAP_UV "+t.specularIntensityMapUv:"",t.transmissionMapUv?"#define TRANSMISSIONMAP_UV "+t.transmissionMapUv:"",t.thicknessMapUv?"#define THICKNESSMAP_UV "+t.thicknessMapUv:"",t.vertexTangents&&t.flatShading===!1?"#define USE_TANGENT":"",t.vertexColors?"#define USE_COLOR":"",t.vertexAlphas?"#define USE_COLOR_ALPHA":"",t.vertexUv1s?"#define USE_UV1":"",t.vertexUv2s?"#define USE_UV2":"",t.vertexUv3s?"#define USE_UV3":"",t.pointsUvs?"#define USE_POINTS_UV":"",t.flatShading?"#define FLAT_SHADED":"",t.skinning?"#define USE_SKINNING":"",t.morphTargets?"#define USE_MORPHTARGETS":"",t.morphNormals&&t.flatShading===!1?"#define USE_MORPHNORMALS":"",t.morphColors?"#define USE_MORPHCOLORS":"",t.morphTargetsCount>0?"#define MORPHTARGETS_TEXTURE_STRIDE "+t.morphTextureStride:"",t.morphTargetsCount>0?"#define MORPHTARGETS_COUNT "+t.morphTargetsCount:"",t.doubleSided?"#define DOUBLE_SIDED":"",t.flipSided?"#define FLIP_SIDED":"",t.shadowMapEnabled?"#define USE_SHADOWMAP":"",t.shadowMapEnabled?"#define "+C:"",t.sizeAttenuation?"#define USE_SIZEATTENUATION":"",t.numLightProbes>0?"#define USE_LIGHT_PROBES":"",t.logarithmicDepthBuffer?"#define USE_LOGDEPTHBUF":"",t.reverseDepthBuffer?"#define USE_REVERSEDEPTHBUF":"","uniform mat4 modelMatrix;","uniform mat4 modelViewMatrix;","uniform mat4 projectionMatrix;","uniform mat4 viewMatrix;","uniform mat3 normalMatrix;","uniform vec3 cameraPosition;","uniform bool isOrthographic;","#ifdef USE_INSTANCING","	attribute mat4 instanceMatrix;","#endif","#ifdef USE_INSTANCING_COLOR","	attribute vec3 instanceColor;","#endif","#ifdef USE_INSTANCING_MORPH","	uniform sampler2D morphTexture;","#endif","attribute vec3 position;","attribute vec3 normal;","attribute vec2 uv;","#ifdef USE_UV1","	attribute vec2 uv1;","#endif","#ifdef USE_UV2","	attribute vec2 uv2;","#endif","#ifdef USE_UV3","	attribute vec2 uv3;","#endif","#ifdef USE_TANGENT","	attribute vec4 tangent;","#endif","#if defined( USE_COLOR_ALPHA )","	attribute vec4 color;","#elif defined( USE_COLOR )","	attribute vec3 color;","#endif","#ifdef USE_SKINNING","	attribute vec4 skinIndex;","	attribute vec4 skinWeight;","#endif",`
`].filter(Kt).join(`
`),r=[rr(t),"#define SHADER_TYPE "+t.shaderType,"#define SHADER_NAME "+t.shaderName,O,t.useFog&&t.fog?"#define USE_FOG":"",t.useFog&&t.fogExp2?"#define FOG_EXP2":"",t.alphaToCoverage?"#define ALPHA_TO_COVERAGE":"",t.map?"#define USE_MAP":"",t.matcap?"#define USE_MATCAP":"",t.envMap?"#define USE_ENVMAP":"",t.envMap?"#define "+M:"",t.envMap?"#define "+D:"",t.envMap?"#define "+T:"",g?"#define CUBEUV_TEXEL_WIDTH "+g.texelWidth:"",g?"#define CUBEUV_TEXEL_HEIGHT "+g.texelHeight:"",g?"#define CUBEUV_MAX_MIP "+g.maxMip+".0":"",t.lightMap?"#define USE_LIGHTMAP":"",t.aoMap?"#define USE_AOMAP":"",t.bumpMap?"#define USE_BUMPMAP":"",t.normalMap?"#define USE_NORMALMAP":"",t.normalMapObjectSpace?"#define USE_NORMALMAP_OBJECTSPACE":"",t.normalMapTangentSpace?"#define USE_NORMALMAP_TANGENTSPACE":"",t.emissiveMap?"#define USE_EMISSIVEMAP":"",t.anisotropy?"#define USE_ANISOTROPY":"",t.anisotropyMap?"#define USE_ANISOTROPYMAP":"",t.clearcoat?"#define USE_CLEARCOAT":"",t.clearcoatMap?"#define USE_CLEARCOATMAP":"",t.clearcoatRoughnessMap?"#define USE_CLEARCOAT_ROUGHNESSMAP":"",t.clearcoatNormalMap?"#define USE_CLEARCOAT_NORMALMAP":"",t.dispersion?"#define USE_DISPERSION":"",t.iridescence?"#define USE_IRIDESCENCE":"",t.iridescenceMap?"#define USE_IRIDESCENCEMAP":"",t.iridescenceThicknessMap?"#define USE_IRIDESCENCE_THICKNESSMAP":"",t.specularMap?"#define USE_SPECULARMAP":"",t.specularColorMap?"#define USE_SPECULAR_COLORMAP":"",t.specularIntensityMap?"#define USE_SPECULAR_INTENSITYMAP":"",t.roughnessMap?"#define USE_ROUGHNESSMAP":"",t.metalnessMap?"#define USE_METALNESSMAP":"",t.alphaMap?"#define USE_ALPHAMAP":"",t.alphaTest?"#define USE_ALPHATEST":"",t.alphaHash?"#define USE_ALPHAHASH":"",t.sheen?"#define USE_SHEEN":"",t.sheenColorMap?"#define USE_SHEEN_COLORMAP":"",t.sheenRoughnessMap?"#define USE_SHEEN_ROUGHNESSMAP":"",t.transmission?"#define USE_TRANSMISSION":"",t.transmissionMap?"#define USE_TRANSMISSIONMAP":"",t.thicknessMap?"#define USE_THICKNESSMAP":"",t.vertexTangents&&t.flatShading===!1?"#define USE_TANGENT":"",t.vertexColors||t.instancingColor||t.batchingColor?"#define USE_COLOR":"",t.vertexAlphas?"#define USE_COLOR_ALPHA":"",t.vertexUv1s?"#define USE_UV1":"",t.vertexUv2s?"#define USE_UV2":"",t.vertexUv3s?"#define USE_UV3":"",t.pointsUvs?"#define USE_POINTS_UV":"",t.gradientMap?"#define USE_GRADIENTMAP":"",t.flatShading?"#define FLAT_SHADED":"",t.doubleSided?"#define DOUBLE_SIDED":"",t.flipSided?"#define FLIP_SIDED":"",t.shadowMapEnabled?"#define USE_SHADOWMAP":"",t.shadowMapEnabled?"#define "+C:"",t.premultipliedAlpha?"#define PREMULTIPLIED_ALPHA":"",t.numLightProbes>0?"#define USE_LIGHT_PROBES":"",t.decodeVideoTexture?"#define DECODE_VIDEO_TEXTURE":"",t.decodeVideoTextureEmissive?"#define DECODE_VIDEO_TEXTURE_EMISSIVE":"",t.logarithmicDepthBuffer?"#define USE_LOGDEPTHBUF":"",t.reverseDepthBuffer?"#define USE_REVERSEDEPTHBUF":"","uniform mat4 viewMatrix;","uniform vec3 cameraPosition;","uniform bool isOrthographic;",t.toneMapping!==At?"#define TONE_MAPPING":"",t.toneMapping!==At?Le.tonemapping_pars_fragment:"",t.toneMapping!==At?jc("toneMapping",t.toneMapping):"",t.dithering?"#define DITHERING":"",t.opaque?"#define OPAQUE":"",Le.colorspace_pars_fragment,Jc("linearToOutputTexel",t.outputColorSpace),ef(),t.useDepthPacking?"#define DEPTH_PACKING "+t.depthPacking:"",`
`].filter(Kt).join(`
`)),h=Yn(h),h=tr(h,t),h=nr(h,t),u=Yn(u),u=tr(u,t),u=nr(u,t),h=ir(h),u=ir(u),t.isRawShaderMaterial!==!0&&(U=`#version 300 es
`,c=[A,"#define attribute in","#define varying out","#define texture2D texture"].join(`
`)+`
`+c,r=["#define varying in",t.glslVersion===si?"":"layout(location = 0) out highp vec4 pc_fragColor;",t.glslVersion===si?"":"#define gl_FragColor pc_fragColor","#define gl_FragDepthEXT gl_FragDepth","#define texture2D texture","#define textureCube texture","#define texture2DProj textureProj","#define texture2DLodEXT textureLod","#define texture2DProjLodEXT textureProjLod","#define textureCubeLodEXT textureLod","#define texture2DGradEXT textureGrad","#define texture2DProjGradEXT textureProjGrad","#define textureCubeGradEXT textureGrad"].join(`
`)+`
`+r);let x=U+c+h,_=U+r+u,H=Ji(l,l.VERTEX_SHADER,x),P=Ji(l,l.FRAGMENT_SHADER,_);l.attachShader(L,H),l.attachShader(L,P),t.index0AttributeName!==void 0?l.bindAttribLocation(L,0,t.index0AttributeName):t.morphTargets===!0&&l.bindAttribLocation(L,0,"position"),l.linkProgram(L);function y(R){if(e.debug.checkShaderErrors){let q=l.getProgramInfoLog(L).trim(),V=l.getShaderInfoLog(H).trim(),Y=l.getShaderInfoLog(P).trim(),Q=!0,W=!0;if(l.getProgramParameter(L,l.LINK_STATUS)===!1)if(Q=!1,typeof e.debug.onShaderError=="function")e.debug.onShaderError(l,L,H,P);else{let j=er(l,H,"vertex"),F=er(l,P,"fragment");console.error("THREE.WebGLProgram: Shader Error "+l.getError()+" - VALIDATE_STATUS "+l.getProgramParameter(L,l.VALIDATE_STATUS)+`

Material Name: `+R.name+`
Material Type: `+R.type+`

Program Info Log: `+q+`
`+j+`
`+F)}else q!==""?console.warn("THREE.WebGLProgram: Program Info Log:",q):(V===""||Y==="")&&(W=!1);W&&(R.diagnostics={runnable:Q,programLog:q,vertexShader:{log:V,prefix:c},fragmentShader:{log:Y,prefix:r}})}l.deleteShader(H),l.deleteShader(P),G=new Ht(l,L),p=rf(l,L)}let G;this.getUniforms=function(){return G===void 0&&y(this),G};let p;this.getAttributes=function(){return p===void 0&&y(this),p};let f=t.rendererExtensionParallelShaderCompile===!1;return this.isReady=function(){return f===!1&&(f=l.getProgramParameter(L,Kc)),f},this.destroy=function(){i.releaseStatesOfProgram(this),l.deleteProgram(L),this.program=void 0},this.type=t.shaderType,this.name=t.shaderName,this.id=$c++,this.cacheKey=n,this.usedTimes=1,this.program=L,this.vertexShader=H,this.fragmentShader=P,this}var _f=0,qn=class{constructor(){this.shaderCache=new Map,this.materialCache=new Map}update(n){let t=n.vertexShader,i=n.fragmentShader,l=this._getShaderStage(t),o=this._getShaderStage(i),h=this._getShaderCacheForMaterial(n);return h.has(l)===!1&&(h.add(l),l.usedTimes++),h.has(o)===!1&&(h.add(o),o.usedTimes++),this}remove(n){let t=this.materialCache.get(n);for(let i of t)i.usedTimes--,i.usedTimes===0&&this.shaderCache.delete(i.code);return this.materialCache.delete(n),this}getVertexShaderID(n){return this._getShaderStage(n.vertexShader).id}getFragmentShaderID(n){return this._getShaderStage(n.fragmentShader).id}dispose(){this.shaderCache.clear(),this.materialCache.clear()}_getShaderCacheForMaterial(n){let t=this.materialCache,i=t.get(n);return i===void 0&&(i=new Set,t.set(n,i)),i}_getShaderStage(n){let t=this.shaderCache,i=t.get(n);return i===void 0&&(i=new Kn(n),t.set(n,i)),i}},Kn=class{constructor(n){this.id=_f++,this.code=n,this.usedTimes=0}};function vf(e,n,t,i,l,o,h){let u=new sa,C=new qn,M=new Set,D=[],T=l.logarithmicDepthBuffer,g=l.vertexTextures,A=l.precision,O={MeshDepthMaterial:"depth",MeshDistanceMaterial:"distanceRGBA",MeshNormalMaterial:"normal",MeshBasicMaterial:"basic",MeshLambertMaterial:"lambert",MeshPhongMaterial:"phong",MeshToonMaterial:"toon",MeshStandardMaterial:"physical",MeshPhysicalMaterial:"physical",MeshMatcapMaterial:"matcap",LineBasicMaterial:"basic",LineDashedMaterial:"dashed",PointsMaterial:"points",ShadowMaterial:"shadow",SpriteMaterial:"sprite"};function L(p){return M.add(p),p===0?"uv":`uv${p}`}function c(p,f,R,q,V){let Y=q.fog,Q=V.geometry,W=p.isMeshStandardMaterial?q.environment:null,j=(p.isMeshStandardMaterial?t:n).get(p.envMap||W),F=j&&j.mapping===mn?j.image.height:null,he=O[p.type];p.precision!==null&&(A=l.getMaxPrecision(p.precision),A!==p.precision&&console.warn("THREE.WebGLProgram.getParameters:",p.precision,"not supported, using",A,"instead."));let Ee=Q.morphAttributes.position||Q.morphAttributes.normal||Q.morphAttributes.color,Ue=Ee!==void 0?Ee.length:0,Ge=0;Q.morphAttributes.position!==void 0&&(Ge=1),Q.morphAttributes.normal!==void 0&&(Ge=2),Q.morphAttributes.color!==void 0&&(Ge=3);let Ze,z,J,de;if(he){let ke=gt[he];Ze=ke.vertexShader,z=ke.fragmentShader}else Ze=p.vertexShader,z=p.fragmentShader,C.update(p),J=C.getVertexShaderID(p),de=C.getFragmentShaderID(p);let ne=e.getRenderTarget(),ge=e.state.buffers.depth.getReversed(),Be=V.isInstancedMesh===!0,xe=V.isBatchedMesh===!0,je=!!p.map,$e=!!p.matcap,De=!!j,m=!!p.aoMap,ut=!!p.lightMap,ye=!!p.bumpMap,we=!!p.normalMap,me=!!p.displacementMap,Xe=!!p.emissiveMap,pe=!!p.metalnessMap,d=!!p.roughnessMap,a=p.anisotropy>0,b=p.clearcoat>0,k=p.dispersion>0,K=p.iridescence>0,B=p.sheen>0,ue=p.transmission>0,ie=a&&!!p.anisotropyMap,Se=b&&!!p.clearcoatMap,Me=b&&!!p.clearcoatNormalMap,$=b&&!!p.clearcoatRoughnessMap,le=K&&!!p.iridescenceMap,Te=K&&!!p.iridescenceThicknessMap,Re=B&&!!p.sheenColorMap,ce=B&&!!p.sheenRoughnessMap,Ie=!!p.specularMap,Pe=!!p.specularColorMap,We=!!p.specularIntensityMap,v=ue&&!!p.transmissionMap,re=ue&&!!p.thicknessMap,N=!!p.gradientMap,X=!!p.alphaMap,oe=p.alphaTest>0,ae=!!p.alphaHash,be=!!p.extensions,Qe=At;p.toneMapped&&(ne===null||ne.isXRRenderTarget===!0)&&(Qe=e.toneMapping);let at={shaderID:he,shaderType:p.type,shaderName:p.name,vertexShader:Ze,fragmentShader:z,defines:p.defines,customVertexShaderID:J,customFragmentShaderID:de,isRawShaderMaterial:p.isRawShaderMaterial===!0,glslVersion:p.glslVersion,precision:A,batching:xe,batchingColor:xe&&V._colorsTexture!==null,instancing:Be,instancingColor:Be&&V.instanceColor!==null,instancingMorph:Be&&V.morphTexture!==null,supportsVertexTextures:g,outputColorSpace:ne===null?e.outputColorSpace:ne.isXRRenderTarget===!0?ne.texture.colorSpace:vn,alphaToCoverage:!!p.alphaToCoverage,map:je,matcap:$e,envMap:De,envMapMode:De&&j.mapping,envMapCubeUVHeight:F,aoMap:m,lightMap:ut,bumpMap:ye,normalMap:we,displacementMap:g&&me,emissiveMap:Xe,normalMapObjectSpace:we&&p.normalMapType===oa,normalMapTangentSpace:we&&p.normalMapType===aa,metalnessMap:pe,roughnessMap:d,anisotropy:a,anisotropyMap:ie,clearcoat:b,clearcoatMap:Se,clearcoatNormalMap:Me,clearcoatRoughnessMap:$,dispersion:k,iridescence:K,iridescenceMap:le,iridescenceThicknessMap:Te,sheen:B,sheenColorMap:Re,sheenRoughnessMap:ce,specularMap:Ie,specularColorMap:Pe,specularIntensityMap:We,transmission:ue,transmissionMap:v,thicknessMap:re,gradientMap:N,opaque:p.transparent===!1&&p.blending===fn&&p.alphaToCoverage===!1,alphaMap:X,alphaTest:oe,alphaHash:ae,combine:p.combine,mapUv:je&&L(p.map.channel),aoMapUv:m&&L(p.aoMap.channel),lightMapUv:ut&&L(p.lightMap.channel),bumpMapUv:ye&&L(p.bumpMap.channel),normalMapUv:we&&L(p.normalMap.channel),displacementMapUv:me&&L(p.displacementMap.channel),emissiveMapUv:Xe&&L(p.emissiveMap.channel),metalnessMapUv:pe&&L(p.metalnessMap.channel),roughnessMapUv:d&&L(p.roughnessMap.channel),anisotropyMapUv:ie&&L(p.anisotropyMap.channel),clearcoatMapUv:Se&&L(p.clearcoatMap.channel),clearcoatNormalMapUv:Me&&L(p.clearcoatNormalMap.channel),clearcoatRoughnessMapUv:$&&L(p.clearcoatRoughnessMap.channel),iridescenceMapUv:le&&L(p.iridescenceMap.channel),iridescenceThicknessMapUv:Te&&L(p.iridescenceThicknessMap.channel),sheenColorMapUv:Re&&L(p.sheenColorMap.channel),sheenRoughnessMapUv:ce&&L(p.sheenRoughnessMap.channel),specularMapUv:Ie&&L(p.specularMap.channel),specularColorMapUv:Pe&&L(p.specularColorMap.channel),specularIntensityMapUv:We&&L(p.specularIntensityMap.channel),transmissionMapUv:v&&L(p.transmissionMap.channel),thicknessMapUv:re&&L(p.thicknessMap.channel),alphaMapUv:X&&L(p.alphaMap.channel),vertexTangents:!!Q.attributes.tangent&&(we||a),vertexColors:p.vertexColors,vertexAlphas:p.vertexColors===!0&&!!Q.attributes.color&&Q.attributes.color.itemSize===4,pointsUvs:V.isPoints===!0&&!!Q.attributes.uv&&(je||X),fog:!!Y,useFog:p.fog===!0,fogExp2:!!Y&&Y.isFogExp2,flatShading:p.flatShading===!0,sizeAttenuation:p.sizeAttenuation===!0,logarithmicDepthBuffer:T,reverseDepthBuffer:ge,skinning:V.isSkinnedMesh===!0,morphTargets:Q.morphAttributes.position!==void 0,morphNormals:Q.morphAttributes.normal!==void 0,morphColors:Q.morphAttributes.color!==void 0,morphTargetsCount:Ue,morphTextureStride:Ge,numDirLights:f.directional.length,numPointLights:f.point.length,numSpotLights:f.spot.length,numSpotLightMaps:f.spotLightMap.length,numRectAreaLights:f.rectArea.length,numHemiLights:f.hemi.length,numDirLightShadows:f.directionalShadowMap.length,numPointLightShadows:f.pointShadowMap.length,numSpotLightShadows:f.spotShadowMap.length,numSpotLightShadowsWithMaps:f.numSpotLightShadowsWithMaps,numLightProbes:f.numLightProbes,numClippingPlanes:h.numPlanes,numClipIntersection:h.numIntersection,dithering:p.dithering,shadowMapEnabled:e.shadowMap.enabled&&R.length>0,shadowMapType:e.shadowMap.type,toneMapping:Qe,decodeVideoTexture:je&&p.map.isVideoTexture===!0&&tt.getTransfer(p.map.colorSpace)===Ye,decodeVideoTextureEmissive:Xe&&p.emissiveMap.isVideoTexture===!0&&tt.getTransfer(p.emissiveMap.colorSpace)===Ye,premultipliedAlpha:p.premultipliedAlpha,doubleSided:p.side===Mt,flipSided:p.side===mt,useDepthPacking:p.depthPacking>=0,depthPacking:p.depthPacking||0,index0AttributeName:p.index0AttributeName,extensionClipCullDistance:be&&p.extensions.clipCullDistance===!0&&i.has("WEBGL_clip_cull_distance"),extensionMultiDraw:(be&&p.extensions.multiDraw===!0||xe)&&i.has("WEBGL_multi_draw"),rendererExtensionParallelShaderCompile:i.has("KHR_parallel_shader_compile"),customProgramCacheKey:p.customProgramCacheKey()};return at.vertexUv1s=M.has(1),at.vertexUv2s=M.has(2),at.vertexUv3s=M.has(3),M.clear(),at}function r(p){let f=[];if(p.shaderID?f.push(p.shaderID):(f.push(p.customVertexShaderID),f.push(p.customFragmentShaderID)),p.defines!==void 0)for(let R in p.defines)f.push(R),f.push(p.defines[R]);return p.isRawShaderMaterial===!1&&(U(f,p),x(f,p),f.push(e.outputColorSpace)),f.push(p.customProgramCacheKey),f.join()}function U(p,f){p.push(f.precision),p.push(f.outputColorSpace),p.push(f.envMapMode),p.push(f.envMapCubeUVHeight),p.push(f.mapUv),p.push(f.alphaMapUv),p.push(f.lightMapUv),p.push(f.aoMapUv),p.push(f.bumpMapUv),p.push(f.normalMapUv),p.push(f.displacementMapUv),p.push(f.emissiveMapUv),p.push(f.metalnessMapUv),p.push(f.roughnessMapUv),p.push(f.anisotropyMapUv),p.push(f.clearcoatMapUv),p.push(f.clearcoatNormalMapUv),p.push(f.clearcoatRoughnessMapUv),p.push(f.iridescenceMapUv),p.push(f.iridescenceThicknessMapUv),p.push(f.sheenColorMapUv),p.push(f.sheenRoughnessMapUv),p.push(f.specularMapUv),p.push(f.specularColorMapUv),p.push(f.specularIntensityMapUv),p.push(f.transmissionMapUv),p.push(f.thicknessMapUv),p.push(f.combine),p.push(f.fogExp2),p.push(f.sizeAttenuation),p.push(f.morphTargetsCount),p.push(f.morphAttributeCount),p.push(f.numDirLights),p.push(f.numPointLights),p.push(f.numSpotLights),p.push(f.numSpotLightMaps),p.push(f.numHemiLights),p.push(f.numRectAreaLights),p.push(f.numDirLightShadows),p.push(f.numPointLightShadows),p.push(f.numSpotLightShadows),p.push(f.numSpotLightShadowsWithMaps),p.push(f.numLightProbes),p.push(f.shadowMapType),p.push(f.toneMapping),p.push(f.numClippingPlanes),p.push(f.numClipIntersection),p.push(f.depthPacking)}function x(p,f){u.disableAll(),f.supportsVertexTextures&&u.enable(0),f.instancing&&u.enable(1),f.instancingColor&&u.enable(2),f.instancingMorph&&u.enable(3),f.matcap&&u.enable(4),f.envMap&&u.enable(5),f.normalMapObjectSpace&&u.enable(6),f.normalMapTangentSpace&&u.enable(7),f.clearcoat&&u.enable(8),f.iridescence&&u.enable(9),f.alphaTest&&u.enable(10),f.vertexColors&&u.enable(11),f.vertexAlphas&&u.enable(12),f.vertexUv1s&&u.enable(13),f.vertexUv2s&&u.enable(14),f.vertexUv3s&&u.enable(15),f.vertexTangents&&u.enable(16),f.anisotropy&&u.enable(17),f.alphaHash&&u.enable(18),f.batching&&u.enable(19),f.dispersion&&u.enable(20),f.batchingColor&&u.enable(21),p.push(u.mask),u.disableAll(),f.fog&&u.enable(0),f.useFog&&u.enable(1),f.flatShading&&u.enable(2),f.logarithmicDepthBuffer&&u.enable(3),f.reverseDepthBuffer&&u.enable(4),f.skinning&&u.enable(5),f.morphTargets&&u.enable(6),f.morphNormals&&u.enable(7),f.morphColors&&u.enable(8),f.premultipliedAlpha&&u.enable(9),f.shadowMapEnabled&&u.enable(10),f.doubleSided&&u.enable(11),f.flipSided&&u.enable(12),f.useDepthPacking&&u.enable(13),f.dithering&&u.enable(14),f.transmission&&u.enable(15),f.sheen&&u.enable(16),f.opaque&&u.enable(17),f.pointsUvs&&u.enable(18),f.decodeVideoTexture&&u.enable(19),f.decodeVideoTextureEmissive&&u.enable(20),f.alphaToCoverage&&u.enable(21),p.push(u.mask)}function _(p){let f=O[p.type],R;if(f){let q=gt[f];R=ra.clone(q.uniforms)}else R=p.uniforms;return R}function H(p,f){let R;for(let q=0,V=D.length;q<V;q++){let Y=D[q];if(Y.cacheKey===f){R=Y,++R.usedTimes;break}}return R===void 0&&(R=new mf(e,f,p,o),D.push(R)),R}function P(p){if(--p.usedTimes===0){let f=D.indexOf(p);D[f]=D[D.length-1],D.pop(),p.destroy()}}function y(p){C.remove(p)}function G(){C.dispose()}return{getParameters:c,getProgramCacheKey:r,getUniforms:_,acquireProgram:H,releaseProgram:P,releaseShaderCache:y,programs:D,dispose:G}}function gf(){let e=new WeakMap;function n(h){return e.has(h)}function t(h){let u=e.get(h);return u===void 0&&(u={},e.set(h,u)),u}function i(h){e.delete(h)}function l(h,u,C){e.get(h)[u]=C}function o(){e=new WeakMap}return{has:n,get:t,remove:i,update:l,dispose:o}}function Sf(e,n){return e.groupOrder!==n.groupOrder?e.groupOrder-n.groupOrder:e.renderOrder!==n.renderOrder?e.renderOrder-n.renderOrder:e.material.id!==n.material.id?e.material.id-n.material.id:e.z!==n.z?e.z-n.z:e.id-n.id}function ar(e,n){return e.groupOrder!==n.groupOrder?e.groupOrder-n.groupOrder:e.renderOrder!==n.renderOrder?e.renderOrder-n.renderOrder:e.z!==n.z?n.z-e.z:e.id-n.id}function or(){let e=[],n=0,t=[],i=[],l=[];function o(){n=0,t.length=0,i.length=0,l.length=0}function h(T,g,A,O,L,c){let r=e[n];return r===void 0?(r={id:T.id,object:T,geometry:g,material:A,groupOrder:O,renderOrder:T.renderOrder,z:L,group:c},e[n]=r):(r.id=T.id,r.object=T,r.geometry=g,r.material=A,r.groupOrder=O,r.renderOrder=T.renderOrder,r.z=L,r.group=c),n++,r}function u(T,g,A,O,L,c){let r=h(T,g,A,O,L,c);A.transmission>0?i.push(r):A.transparent===!0?l.push(r):t.push(r)}function C(T,g,A,O,L,c){let r=h(T,g,A,O,L,c);A.transmission>0?i.unshift(r):A.transparent===!0?l.unshift(r):t.unshift(r)}function M(T,g){t.length>1&&t.sort(T||Sf),i.length>1&&i.sort(g||ar),l.length>1&&l.sort(g||ar)}function D(){for(let T=n,g=e.length;T<g;T++){let A=e[T];if(A.id===null)break;A.id=null,A.object=null,A.geometry=null,A.material=null,A.group=null}}return{opaque:t,transmissive:i,transparent:l,init:o,push:u,unshift:C,finish:D,sort:M}}function Ef(){let e=new WeakMap;function n(i,l){let o=e.get(i),h;return o===void 0?(h=new or,e.set(i,[h])):l>=o.length?(h=new or,o.push(h)):h=o[l],h}function t(){e=new WeakMap}return{get:n,dispose:t}}function Mf(){let e={};return{get:function(n){if(e[n.id]!==void 0)return e[n.id];let t;switch(n.type){case"DirectionalLight":t={direction:new ze,color:new Ke};break;case"SpotLight":t={position:new ze,direction:new ze,color:new Ke,distance:0,coneCos:0,penumbraCos:0,decay:0};break;case"PointLight":t={position:new ze,color:new Ke,distance:0,decay:0};break;case"HemisphereLight":t={direction:new ze,skyColor:new Ke,groundColor:new Ke};break;case"RectAreaLight":t={color:new Ke,position:new ze,halfWidth:new ze,halfHeight:new ze};break}return e[n.id]=t,t}}}function Tf(){let e={};return{get:function(n){if(e[n.id]!==void 0)return e[n.id];let t;switch(n.type){case"DirectionalLight":t={shadowIntensity:1,shadowBias:0,shadowNormalBias:0,shadowRadius:1,shadowMapSize:new ft};break;case"SpotLight":t={shadowIntensity:1,shadowBias:0,shadowNormalBias:0,shadowRadius:1,shadowMapSize:new ft};break;case"PointLight":t={shadowIntensity:1,shadowBias:0,shadowNormalBias:0,shadowRadius:1,shadowMapSize:new ft,shadowCameraNear:1,shadowCameraFar:1e3};break}return e[n.id]=t,t}}}var xf=0;function Af(e,n){return(n.castShadow?2:0)-(e.castShadow?2:0)+(n.map?1:0)-(e.map?1:0)}function Rf(e){let n=new Mf,t=Tf(),i={version:0,hash:{directionalLength:-1,pointLength:-1,spotLength:-1,rectAreaLength:-1,hemiLength:-1,numDirectionalShadows:-1,numPointShadows:-1,numSpotShadows:-1,numSpotMaps:-1,numLightProbes:-1},ambient:[0,0,0],probe:[],directional:[],directionalShadow:[],directionalShadowMap:[],directionalShadowMatrix:[],spot:[],spotLightMap:[],spotShadow:[],spotShadowMap:[],spotLightMatrix:[],rectArea:[],rectAreaLTC1:null,rectAreaLTC2:null,point:[],pointShadow:[],pointShadowMap:[],pointShadowMatrix:[],hemi:[],numSpotLightShadowsWithMaps:0,numLightProbes:0};for(let M=0;M<9;M++)i.probe.push(new ze);let l=new ze,o=new Vt,h=new Vt;function u(M){let D=0,T=0,g=0;for(let p=0;p<9;p++)i.probe[p].set(0,0,0);let A=0,O=0,L=0,c=0,r=0,U=0,x=0,_=0,H=0,P=0,y=0;M.sort(Af);for(let p=0,f=M.length;p<f;p++){let R=M[p],q=R.color,V=R.intensity,Y=R.distance,Q=R.shadow&&R.shadow.map?R.shadow.map.texture:null;if(R.isAmbientLight)D+=q.r*V,T+=q.g*V,g+=q.b*V;else if(R.isLightProbe){for(let W=0;W<9;W++)i.probe[W].addScaledVector(R.sh.coefficients[W],V);y++}else if(R.isDirectionalLight){let W=n.get(R);if(W.color.copy(R.color).multiplyScalar(R.intensity),R.castShadow){let j=R.shadow,F=t.get(R);F.shadowIntensity=j.intensity,F.shadowBias=j.bias,F.shadowNormalBias=j.normalBias,F.shadowRadius=j.radius,F.shadowMapSize=j.mapSize,i.directionalShadow[A]=F,i.directionalShadowMap[A]=Q,i.directionalShadowMatrix[A]=R.shadow.matrix,U++}i.directional[A]=W,A++}else if(R.isSpotLight){let W=n.get(R);W.position.setFromMatrixPosition(R.matrixWorld),W.color.copy(q).multiplyScalar(V),W.distance=Y,W.coneCos=Math.cos(R.angle),W.penumbraCos=Math.cos(R.angle*(1-R.penumbra)),W.decay=R.decay,i.spot[L]=W;let j=R.shadow;if(R.map&&(i.spotLightMap[H]=R.map,H++,j.updateMatrices(R),R.castShadow&&P++),i.spotLightMatrix[L]=j.matrix,R.castShadow){let F=t.get(R);F.shadowIntensity=j.intensity,F.shadowBias=j.bias,F.shadowNormalBias=j.normalBias,F.shadowRadius=j.radius,F.shadowMapSize=j.mapSize,i.spotShadow[L]=F,i.spotShadowMap[L]=Q,_++}L++}else if(R.isRectAreaLight){let W=n.get(R);W.color.copy(q).multiplyScalar(V),W.halfWidth.set(R.width*.5,0,0),W.halfHeight.set(0,R.height*.5,0),i.rectArea[c]=W,c++}else if(R.isPointLight){let W=n.get(R);if(W.color.copy(R.color).multiplyScalar(R.intensity),W.distance=R.distance,W.decay=R.decay,R.castShadow){let j=R.shadow,F=t.get(R);F.shadowIntensity=j.intensity,F.shadowBias=j.bias,F.shadowNormalBias=j.normalBias,F.shadowRadius=j.radius,F.shadowMapSize=j.mapSize,F.shadowCameraNear=j.camera.near,F.shadowCameraFar=j.camera.far,i.pointShadow[O]=F,i.pointShadowMap[O]=Q,i.pointShadowMatrix[O]=R.shadow.matrix,x++}i.point[O]=W,O++}else if(R.isHemisphereLight){let W=n.get(R);W.skyColor.copy(R.color).multiplyScalar(V),W.groundColor.copy(R.groundColor).multiplyScalar(V),i.hemi[r]=W,r++}}c>0&&(e.has("OES_texture_float_linear")===!0?(i.rectAreaLTC1=ee.LTC_FLOAT_1,i.rectAreaLTC2=ee.LTC_FLOAT_2):(i.rectAreaLTC1=ee.LTC_HALF_1,i.rectAreaLTC2=ee.LTC_HALF_2)),i.ambient[0]=D,i.ambient[1]=T,i.ambient[2]=g;let G=i.hash;(G.directionalLength!==A||G.pointLength!==O||G.spotLength!==L||G.rectAreaLength!==c||G.hemiLength!==r||G.numDirectionalShadows!==U||G.numPointShadows!==x||G.numSpotShadows!==_||G.numSpotMaps!==H||G.numLightProbes!==y)&&(i.directional.length=A,i.spot.length=L,i.rectArea.length=c,i.point.length=O,i.hemi.length=r,i.directionalShadow.length=U,i.directionalShadowMap.length=U,i.pointShadow.length=x,i.pointShadowMap.length=x,i.spotShadow.length=_,i.spotShadowMap.length=_,i.directionalShadowMatrix.length=U,i.pointShadowMatrix.length=x,i.spotLightMatrix.length=_+H-P,i.spotLightMap.length=H,i.numSpotLightShadowsWithMaps=P,i.numLightProbes=y,G.directionalLength=A,G.pointLength=O,G.spotLength=L,G.rectAreaLength=c,G.hemiLength=r,G.numDirectionalShadows=U,G.numPointShadows=x,G.numSpotShadows=_,G.numSpotMaps=H,G.numLightProbes=y,i.version=xf++)}function C(M,D){let T=0,g=0,A=0,O=0,L=0,c=D.matrixWorldInverse;for(let r=0,U=M.length;r<U;r++){let x=M[r];if(x.isDirectionalLight){let _=i.directional[T];_.direction.setFromMatrixPosition(x.matrixWorld),l.setFromMatrixPosition(x.target.matrixWorld),_.direction.sub(l),_.direction.transformDirection(c),T++}else if(x.isSpotLight){let _=i.spot[A];_.position.setFromMatrixPosition(x.matrixWorld),_.position.applyMatrix4(c),_.direction.setFromMatrixPosition(x.matrixWorld),l.setFromMatrixPosition(x.target.matrixWorld),_.direction.sub(l),_.direction.transformDirection(c),A++}else if(x.isRectAreaLight){let _=i.rectArea[O];_.position.setFromMatrixPosition(x.matrixWorld),_.position.applyMatrix4(c),h.identity(),o.copy(x.matrixWorld),o.premultiply(c),h.extractRotation(o),_.halfWidth.set(x.width*.5,0,0),_.halfHeight.set(0,x.height*.5,0),_.halfWidth.applyMatrix4(h),_.halfHeight.applyMatrix4(h),O++}else if(x.isPointLight){let _=i.point[g];_.position.setFromMatrixPosition(x.matrixWorld),_.position.applyMatrix4(c),g++}else if(x.isHemisphereLight){let _=i.hemi[L];_.direction.setFromMatrixPosition(x.matrixWorld),_.direction.transformDirection(c),L++}}}return{setup:u,setupView:C,state:i}}function sr(e){let n=new Rf(e),t=[],i=[];function l(D){M.camera=D,t.length=0,i.length=0}function o(D){t.push(D)}function h(D){i.push(D)}function u(){n.setup(t)}function C(D){n.setupView(t,D)}let M={lightsArray:t,shadowsArray:i,camera:null,lights:n,transmissionRenderTarget:{}};return{init:l,state:M,setupLights:u,setupLightsView:C,pushLight:o,pushShadow:h}}function Cf(e){let n=new WeakMap;function t(l,o=0){let h=n.get(l),u;return h===void 0?(u=new sr(e),n.set(l,[u])):o>=h.length?(u=new sr(e),h.push(u)):u=h[o],u}function i(){n=new WeakMap}return{get:t,dispose:i}}var bf=`void main() {
	gl_Position = vec4( position, 1.0 );
}`,Pf=`uniform sampler2D shadow_pass;
uniform vec2 resolution;
uniform float radius;
#include <packing>
void main() {
	const float samples = float( VSM_SAMPLES );
	float mean = 0.0;
	float squared_mean = 0.0;
	float uvStride = samples <= 1.0 ? 0.0 : 2.0 / ( samples - 1.0 );
	float uvStart = samples <= 1.0 ? 0.0 : - 1.0;
	for ( float i = 0.0; i < samples; i ++ ) {
		float uvOffset = uvStart + i * uvStride;
		#ifdef HORIZONTAL_PASS
			vec2 distribution = unpackRGBATo2Half( texture2D( shadow_pass, ( gl_FragCoord.xy + vec2( uvOffset, 0.0 ) * radius ) / resolution ) );
			mean += distribution.x;
			squared_mean += distribution.y * distribution.y + distribution.x * distribution.x;
		#else
			float depth = unpackRGBAToDepth( texture2D( shadow_pass, ( gl_FragCoord.xy + vec2( 0.0, uvOffset ) * radius ) / resolution ) );
			mean += depth;
			squared_mean += depth * depth;
		#endif
	}
	mean = mean / samples;
	squared_mean = squared_mean / samples;
	float std_dev = sqrt( squared_mean - mean * mean );
	gl_FragColor = pack2HalfToRGBA( vec2( mean, std_dev ) );
}`;function Lf(e,n,t){let i=new Mr,l=new ft,o=new ft,h=new ct,u=new la({depthPacking:ca}),C=new fa,M={},D=t.maxTextureSize,T={[Zt]:mt,[mt]:Zt,[Mt]:Mt},g=new It({defines:{VSM_SAMPLES:8},uniforms:{shadow_pass:{value:null},resolution:{value:new ft},radius:{value:4}},vertexShader:bf,fragmentShader:Pf}),A=g.clone();A.defines.HORIZONTAL_PASS=1;let O=new hr;O.setAttribute("position",new ln(new Float32Array([-1,-1,.5,3,-1,.5,-1,3,.5]),3));let L=new xt(O,g),c=this;this.enabled=!1,this.autoUpdate=!0,this.needsUpdate=!1,this.type=Sr;let r=this.type;this.render=function(P,y,G){if(c.enabled===!1||c.autoUpdate===!1&&c.needsUpdate===!1||P.length===0)return;let p=e.getRenderTarget(),f=e.getActiveCubeFace(),R=e.getActiveMipmapLevel(),q=e.state;q.setBlending(wt),q.buffers.color.setClear(1,1,1,1),q.buffers.depth.setTest(!0),q.setScissorTest(!1);let V=r!==Et&&this.type===Et,Y=r===Et&&this.type!==Et;for(let Q=0,W=P.length;Q<W;Q++){let j=P[Q],F=j.shadow;if(F===void 0){console.warn("THREE.WebGLShadowMap:",j,"has no shadow.");continue}if(F.autoUpdate===!1&&F.needsUpdate===!1)continue;l.copy(F.mapSize);let he=F.getFrameExtents();if(l.multiply(he),o.copy(F.mapSize),(l.x>D||l.y>D)&&(l.x>D&&(o.x=Math.floor(D/he.x),l.x=o.x*he.x,F.mapSize.x=o.x),l.y>D&&(o.y=Math.floor(D/he.y),l.y=o.y*he.y,F.mapSize.y=o.y)),F.map===null||V===!0||Y===!0){let Ue=this.type!==Et?{minFilter:$t,magFilter:$t}:{};F.map!==null&&F.map.dispose(),F.map=new zt(l.x,l.y,Ue),F.map.texture.name=j.name+".shadowMap",F.camera.updateProjectionMatrix()}e.setRenderTarget(F.map),e.clear();let Ee=F.getViewportCount();for(let Ue=0;Ue<Ee;Ue++){let Ge=F.getViewport(Ue);h.set(o.x*Ge.x,o.y*Ge.y,o.x*Ge.z,o.y*Ge.w),q.viewport(h),F.updateMatrices(j,Ue),i=F.getFrustum(),_(y,G,F.camera,j,this.type)}F.isPointLightShadow!==!0&&this.type===Et&&U(F,G),F.needsUpdate=!1}r=this.type,c.needsUpdate=!1,e.setRenderTarget(p,f,R)};function U(P,y){let G=n.update(L);g.defines.VSM_SAMPLES!==P.blurSamples&&(g.defines.VSM_SAMPLES=P.blurSamples,A.defines.VSM_SAMPLES=P.blurSamples,g.needsUpdate=!0,A.needsUpdate=!0),P.mapPass===null&&(P.mapPass=new zt(l.x,l.y)),g.uniforms.shadow_pass.value=P.map.texture,g.uniforms.resolution.value=P.mapSize,g.uniforms.radius.value=P.radius,e.setRenderTarget(P.mapPass),e.clear(),e.renderBufferDirect(y,null,G,g,L,null),A.uniforms.shadow_pass.value=P.mapPass.texture,A.uniforms.resolution.value=P.mapSize,A.uniforms.radius.value=P.radius,e.setRenderTarget(P.map),e.clear(),e.renderBufferDirect(y,null,G,A,L,null)}function x(P,y,G,p){let f=null,R=G.isPointLight===!0?P.customDistanceMaterial:P.customDepthMaterial;if(R!==void 0)f=R;else if(f=G.isPointLight===!0?C:u,e.localClippingEnabled&&y.clipShadows===!0&&Array.isArray(y.clippingPlanes)&&y.clippingPlanes.length!==0||y.displacementMap&&y.displacementScale!==0||y.alphaMap&&y.alphaTest>0||y.map&&y.alphaTest>0||y.alphaToCoverage===!0){let q=f.uuid,V=y.uuid,Y=M[q];Y===void 0&&(Y={},M[q]=Y);let Q=Y[V];Q===void 0&&(Q=f.clone(),Y[V]=Q,y.addEventListener("dispose",H)),f=Q}if(f.visible=y.visible,f.wireframe=y.wireframe,p===Et?f.side=y.shadowSide!==null?y.shadowSide:y.side:f.side=y.shadowSide!==null?y.shadowSide:T[y.side],f.alphaMap=y.alphaMap,f.alphaTest=y.alphaToCoverage===!0?.5:y.alphaTest,f.map=y.map,f.clipShadows=y.clipShadows,f.clippingPlanes=y.clippingPlanes,f.clipIntersection=y.clipIntersection,f.displacementMap=y.displacementMap,f.displacementScale=y.displacementScale,f.displacementBias=y.displacementBias,f.wireframeLinewidth=y.wireframeLinewidth,f.linewidth=y.linewidth,G.isPointLight===!0&&f.isMeshDistanceMaterial===!0){let q=e.properties.get(f);q.light=G}return f}function _(P,y,G,p,f){if(P.visible===!1)return;if(P.layers.test(y.layers)&&(P.isMesh||P.isLine||P.isPoints)&&(P.castShadow||P.receiveShadow&&f===Et)&&(!P.frustumCulled||i.intersectsObject(P))){P.modelViewMatrix.multiplyMatrices(G.matrixWorldInverse,P.matrixWorld);let V=n.update(P),Y=P.material;if(Array.isArray(Y)){let Q=V.groups;for(let W=0,j=Q.length;W<j;W++){let F=Q[W],he=Y[F.materialIndex];if(he&&he.visible){let Ee=x(P,he,p,f);P.onBeforeShadow(e,P,y,G,V,Ee,F),e.renderBufferDirect(G,null,V,Ee,P,F),P.onAfterShadow(e,P,y,G,V,Ee,F)}}}else if(Y.visible){let Q=x(P,Y,p,f);P.onBeforeShadow(e,P,y,G,V,Q,null),e.renderBufferDirect(G,null,V,Q,P,null),P.onAfterShadow(e,P,y,G,V,Q,null)}}let q=P.children;for(let V=0,Y=q.length;V<Y;V++)_(q[V],y,G,p,f)}function H(P){P.target.removeEventListener("dispose",H);for(let G in M){let p=M[G],f=P.target.uuid;f in p&&(p[f].dispose(),delete p[f])}}}var Uf={[kn]:Vn,[Hn]:Fn,[Gn]:On,[dn]:Bn,[Vn]:kn,[Fn]:Hn,[On]:Gn,[Bn]:dn};function Df(e,n){function t(){let v=!1,re=new ct,N=null,X=new ct(0,0,0,0);return{setMask:function(oe){N!==oe&&!v&&(e.colorMask(oe,oe,oe,oe),N=oe)},setLocked:function(oe){v=oe},setClear:function(oe,ae,be,Qe,at){at===!0&&(oe*=Qe,ae*=Qe,be*=Qe),re.set(oe,ae,be,Qe),X.equals(re)===!1&&(e.clearColor(oe,ae,be,Qe),X.copy(re))},reset:function(){v=!1,N=null,X.set(-1,0,0,0)}}}function i(){let v=!1,re=!1,N=null,X=null,oe=null;return{setReversed:function(ae){if(re!==ae){let be=n.get("EXT_clip_control");ae?be.clipControlEXT(be.LOWER_LEFT_EXT,be.ZERO_TO_ONE_EXT):be.clipControlEXT(be.LOWER_LEFT_EXT,be.NEGATIVE_ONE_TO_ONE_EXT),re=ae;let Qe=oe;oe=null,this.setClear(Qe)}},getReversed:function(){return re},setTest:function(ae){ae?ne(e.DEPTH_TEST):ge(e.DEPTH_TEST)},setMask:function(ae){N!==ae&&!v&&(e.depthMask(ae),N=ae)},setFunc:function(ae){if(re&&(ae=Uf[ae]),X!==ae){switch(ae){case kn:e.depthFunc(e.NEVER);break;case Vn:e.depthFunc(e.ALWAYS);break;case Hn:e.depthFunc(e.LESS);break;case dn:e.depthFunc(e.LEQUAL);break;case Gn:e.depthFunc(e.EQUAL);break;case Bn:e.depthFunc(e.GEQUAL);break;case Fn:e.depthFunc(e.GREATER);break;case On:e.depthFunc(e.NOTEQUAL);break;default:e.depthFunc(e.LEQUAL)}X=ae}},setLocked:function(ae){v=ae},setClear:function(ae){oe!==ae&&(re&&(ae=1-ae),e.clearDepth(ae),oe=ae)},reset:function(){v=!1,N=null,X=null,oe=null,re=!1}}}function l(){let v=!1,re=null,N=null,X=null,oe=null,ae=null,be=null,Qe=null,at=null;return{setTest:function(ke){v||(ke?ne(e.STENCIL_TEST):ge(e.STENCIL_TEST))},setMask:function(ke){re!==ke&&!v&&(e.stencilMask(ke),re=ke)},setFunc:function(ke,_t,St){(N!==ke||X!==_t||oe!==St)&&(e.stencilFunc(ke,_t,St),N=ke,X=_t,oe=St)},setOp:function(ke,_t,St){(ae!==ke||be!==_t||Qe!==St)&&(e.stencilOp(ke,_t,St),ae=ke,be=_t,Qe=St)},setLocked:function(ke){v=ke},setClear:function(ke){at!==ke&&(e.clearStencil(ke),at=ke)},reset:function(){v=!1,re=null,N=null,X=null,oe=null,ae=null,be=null,Qe=null,at=null}}}let o=new t,h=new i,u=new l,C=new WeakMap,M=new WeakMap,D={},T={},g=new WeakMap,A=[],O=null,L=!1,c=null,r=null,U=null,x=null,_=null,H=null,P=null,y=new Ke(0,0,0),G=0,p=!1,f=null,R=null,q=null,V=null,Y=null,Q=e.getParameter(e.MAX_COMBINED_TEXTURE_IMAGE_UNITS),W=!1,j=0,F=e.getParameter(e.VERSION);F.indexOf("WebGL")!==-1?(j=parseFloat(/^WebGL (\d)/.exec(F)[1]),W=j>=1):F.indexOf("OpenGL ES")!==-1&&(j=parseFloat(/^OpenGL ES (\d)/.exec(F)[1]),W=j>=2);let he=null,Ee={},Ue=e.getParameter(e.SCISSOR_BOX),Ge=e.getParameter(e.VIEWPORT),Ze=new ct().fromArray(Ue),z=new ct().fromArray(Ge);function J(v,re,N,X){let oe=new Uint8Array(4),ae=e.createTexture();e.bindTexture(v,ae),e.texParameteri(v,e.TEXTURE_MIN_FILTER,e.NEAREST),e.texParameteri(v,e.TEXTURE_MAG_FILTER,e.NEAREST);for(let be=0;be<N;be++)v===e.TEXTURE_3D||v===e.TEXTURE_2D_ARRAY?e.texImage3D(re,0,e.RGBA,1,1,X,0,e.RGBA,e.UNSIGNED_BYTE,oe):e.texImage2D(re+be,0,e.RGBA,1,1,0,e.RGBA,e.UNSIGNED_BYTE,oe);return ae}let de={};de[e.TEXTURE_2D]=J(e.TEXTURE_2D,e.TEXTURE_2D,1),de[e.TEXTURE_CUBE_MAP]=J(e.TEXTURE_CUBE_MAP,e.TEXTURE_CUBE_MAP_POSITIVE_X,6),de[e.TEXTURE_2D_ARRAY]=J(e.TEXTURE_2D_ARRAY,e.TEXTURE_2D_ARRAY,1,1),de[e.TEXTURE_3D]=J(e.TEXTURE_3D,e.TEXTURE_3D,1,1),o.setClear(0,0,0,1),h.setClear(1),u.setClear(0),ne(e.DEPTH_TEST),h.setFunc(dn),ye(!1),we(li),ne(e.CULL_FACE),m(wt);function ne(v){D[v]!==!0&&(e.enable(v),D[v]=!0)}function ge(v){D[v]!==!1&&(e.disable(v),D[v]=!1)}function Be(v,re){return T[v]!==re?(e.bindFramebuffer(v,re),T[v]=re,v===e.DRAW_FRAMEBUFFER&&(T[e.FRAMEBUFFER]=re),v===e.FRAMEBUFFER&&(T[e.DRAW_FRAMEBUFFER]=re),!0):!1}function xe(v,re){let N=A,X=!1;if(v){N=g.get(re),N===void 0&&(N=[],g.set(re,N));let oe=v.textures;if(N.length!==oe.length||N[0]!==e.COLOR_ATTACHMENT0){for(let ae=0,be=oe.length;ae<be;ae++)N[ae]=e.COLOR_ATTACHMENT0+ae;N.length=oe.length,X=!0}}else N[0]!==e.BACK&&(N[0]=e.BACK,X=!0);X&&e.drawBuffers(N)}function je(v){return O!==v?(e.useProgram(v),O=v,!0):!1}let $e={[Yt]:e.FUNC_ADD,[ua]:e.FUNC_SUBTRACT,[da]:e.FUNC_REVERSE_SUBTRACT};$e[Da]=e.MIN,$e[wa]=e.MAX;let De={[ba]:e.ZERO,[Ca]:e.ONE,[Ra]:e.SRC_COLOR,[Aa]:e.SRC_ALPHA,[xa]:e.SRC_ALPHA_SATURATE,[Ta]:e.DST_COLOR,[Ma]:e.DST_ALPHA,[Ea]:e.ONE_MINUS_SRC_COLOR,[Sa]:e.ONE_MINUS_SRC_ALPHA,[ga]:e.ONE_MINUS_DST_COLOR,[va]:e.ONE_MINUS_DST_ALPHA,[_a]:e.CONSTANT_COLOR,[ma]:e.ONE_MINUS_CONSTANT_COLOR,[ha]:e.CONSTANT_ALPHA,[pa]:e.ONE_MINUS_CONSTANT_ALPHA};function m(v,re,N,X,oe,ae,be,Qe,at,ke){if(v===wt){L===!0&&(ge(e.BLEND),L=!1);return}if(L===!1&&(ne(e.BLEND),L=!0),v!==Ua){if(v!==c||ke!==p){if((r!==Yt||_!==Yt)&&(e.blendEquation(e.FUNC_ADD),r=Yt,_=Yt),ke)switch(v){case fn:e.blendFuncSeparate(e.ONE,e.ONE_MINUS_SRC_ALPHA,e.ONE,e.ONE_MINUS_SRC_ALPHA);break;case di:e.blendFunc(e.ONE,e.ONE);break;case fi:e.blendFuncSeparate(e.ZERO,e.ONE_MINUS_SRC_COLOR,e.ZERO,e.ONE);break;case ci:e.blendFuncSeparate(e.ZERO,e.SRC_COLOR,e.ZERO,e.SRC_ALPHA);break;default:console.error("THREE.WebGLState: Invalid blending: ",v);break}else switch(v){case fn:e.blendFuncSeparate(e.SRC_ALPHA,e.ONE_MINUS_SRC_ALPHA,e.ONE,e.ONE_MINUS_SRC_ALPHA);break;case di:e.blendFunc(e.SRC_ALPHA,e.ONE);break;case fi:e.blendFuncSeparate(e.ZERO,e.ONE_MINUS_SRC_COLOR,e.ZERO,e.ONE);break;case ci:e.blendFunc(e.ZERO,e.SRC_COLOR);break;default:console.error("THREE.WebGLState: Invalid blending: ",v);break}U=null,x=null,H=null,P=null,y.set(0,0,0),G=0,c=v,p=ke}return}oe=oe||re,ae=ae||N,be=be||X,(re!==r||oe!==_)&&(e.blendEquationSeparate($e[re],$e[oe]),r=re,_=oe),(N!==U||X!==x||ae!==H||be!==P)&&(e.blendFuncSeparate(De[N],De[X],De[ae],De[be]),U=N,x=X,H=ae,P=be),(Qe.equals(y)===!1||at!==G)&&(e.blendColor(Qe.r,Qe.g,Qe.b,at),y.copy(Qe),G=at),c=v,p=!1}function ut(v,re){v.side===Mt?ge(e.CULL_FACE):ne(e.CULL_FACE);let N=v.side===mt;re&&(N=!N),ye(N),v.blending===fn&&v.transparent===!1?m(wt):m(v.blending,v.blendEquation,v.blendSrc,v.blendDst,v.blendEquationAlpha,v.blendSrcAlpha,v.blendDstAlpha,v.blendColor,v.blendAlpha,v.premultipliedAlpha),h.setFunc(v.depthFunc),h.setTest(v.depthTest),h.setMask(v.depthWrite),o.setMask(v.colorWrite);let X=v.stencilWrite;u.setTest(X),X&&(u.setMask(v.stencilWriteMask),u.setFunc(v.stencilFunc,v.stencilRef,v.stencilFuncMask),u.setOp(v.stencilFail,v.stencilZFail,v.stencilZPass)),Xe(v.polygonOffset,v.polygonOffsetFactor,v.polygonOffsetUnits),v.alphaToCoverage===!0?ne(e.SAMPLE_ALPHA_TO_COVERAGE):ge(e.SAMPLE_ALPHA_TO_COVERAGE)}function ye(v){f!==v&&(v?e.frontFace(e.CW):e.frontFace(e.CCW),f=v)}function we(v){v!==Pa?(ne(e.CULL_FACE),v!==R&&(v===li?e.cullFace(e.BACK):v===La?e.cullFace(e.FRONT):e.cullFace(e.FRONT_AND_BACK))):ge(e.CULL_FACE),R=v}function me(v){v!==q&&(W&&e.lineWidth(v),q=v)}function Xe(v,re,N){v?(ne(e.POLYGON_OFFSET_FILL),(V!==re||Y!==N)&&(e.polygonOffset(re,N),V=re,Y=N)):ge(e.POLYGON_OFFSET_FILL)}function pe(v){v?ne(e.SCISSOR_TEST):ge(e.SCISSOR_TEST)}function d(v){v===void 0&&(v=e.TEXTURE0+Q-1),he!==v&&(e.activeTexture(v),he=v)}function a(v,re,N){N===void 0&&(he===null?N=e.TEXTURE0+Q-1:N=he);let X=Ee[N];X===void 0&&(X={type:void 0,texture:void 0},Ee[N]=X),(X.type!==v||X.texture!==re)&&(he!==N&&(e.activeTexture(N),he=N),e.bindTexture(v,re||de[v]),X.type=v,X.texture=re)}function b(){let v=Ee[he];v!==void 0&&v.type!==void 0&&(e.bindTexture(v.type,null),v.type=void 0,v.texture=void 0)}function k(){try{e.compressedTexImage2D(...arguments)}catch(v){console.error("THREE.WebGLState:",v)}}function K(){try{e.compressedTexImage3D(...arguments)}catch(v){console.error("THREE.WebGLState:",v)}}function B(){try{e.texSubImage2D(...arguments)}catch(v){console.error("THREE.WebGLState:",v)}}function ue(){try{e.texSubImage3D(...arguments)}catch(v){console.error("THREE.WebGLState:",v)}}function ie(){try{e.compressedTexSubImage2D(...arguments)}catch(v){console.error("THREE.WebGLState:",v)}}function Se(){try{e.compressedTexSubImage3D(...arguments)}catch(v){console.error("THREE.WebGLState:",v)}}function Me(){try{e.texStorage2D(...arguments)}catch(v){console.error("THREE.WebGLState:",v)}}function $(){try{e.texStorage3D(...arguments)}catch(v){console.error("THREE.WebGLState:",v)}}function le(){try{e.texImage2D(...arguments)}catch(v){console.error("THREE.WebGLState:",v)}}function Te(){try{e.texImage3D(...arguments)}catch(v){console.error("THREE.WebGLState:",v)}}function Re(v){Ze.equals(v)===!1&&(e.scissor(v.x,v.y,v.z,v.w),Ze.copy(v))}function ce(v){z.equals(v)===!1&&(e.viewport(v.x,v.y,v.z,v.w),z.copy(v))}function Ie(v,re){let N=M.get(re);N===void 0&&(N=new WeakMap,M.set(re,N));let X=N.get(v);X===void 0&&(X=e.getUniformBlockIndex(re,v.name),N.set(v,X))}function Pe(v,re){let X=M.get(re).get(v);C.get(re)!==X&&(e.uniformBlockBinding(re,X,v.__bindingPointIndex),C.set(re,X))}function We(){e.disable(e.BLEND),e.disable(e.CULL_FACE),e.disable(e.DEPTH_TEST),e.disable(e.POLYGON_OFFSET_FILL),e.disable(e.SCISSOR_TEST),e.disable(e.STENCIL_TEST),e.disable(e.SAMPLE_ALPHA_TO_COVERAGE),e.blendEquation(e.FUNC_ADD),e.blendFunc(e.ONE,e.ZERO),e.blendFuncSeparate(e.ONE,e.ZERO,e.ONE,e.ZERO),e.blendColor(0,0,0,0),e.colorMask(!0,!0,!0,!0),e.clearColor(0,0,0,0),e.depthMask(!0),e.depthFunc(e.LESS),h.setReversed(!1),e.clearDepth(1),e.stencilMask(4294967295),e.stencilFunc(e.ALWAYS,0,4294967295),e.stencilOp(e.KEEP,e.KEEP,e.KEEP),e.clearStencil(0),e.cullFace(e.BACK),e.frontFace(e.CCW),e.polygonOffset(0,0),e.activeTexture(e.TEXTURE0),e.bindFramebuffer(e.FRAMEBUFFER,null),e.bindFramebuffer(e.DRAW_FRAMEBUFFER,null),e.bindFramebuffer(e.READ_FRAMEBUFFER,null),e.useProgram(null),e.lineWidth(1),e.scissor(0,0,e.canvas.width,e.canvas.height),e.viewport(0,0,e.canvas.width,e.canvas.height),D={},he=null,Ee={},T={},g=new WeakMap,A=[],O=null,L=!1,c=null,r=null,U=null,x=null,_=null,H=null,P=null,y=new Ke(0,0,0),G=0,p=!1,f=null,R=null,q=null,V=null,Y=null,Ze.set(0,0,e.canvas.width,e.canvas.height),z.set(0,0,e.canvas.width,e.canvas.height),o.reset(),h.reset(),u.reset()}return{buffers:{color:o,depth:h,stencil:u},enable:ne,disable:ge,bindFramebuffer:Be,drawBuffers:xe,useProgram:je,setBlending:m,setMaterial:ut,setFlipSided:ye,setCullFace:we,setLineWidth:me,setPolygonOffset:Xe,setScissorTest:pe,activeTexture:d,bindTexture:a,unbindTexture:b,compressedTexImage2D:k,compressedTexImage3D:K,texImage2D:le,texImage3D:Te,updateUBOMapping:Ie,uniformBlockBinding:Pe,texStorage2D:Me,texStorage3D:$,texSubImage2D:B,texSubImage3D:ue,compressedTexSubImage2D:ie,compressedTexSubImage3D:Se,scissor:Re,viewport:ce,reset:We}}function wf(e,n,t,i,l,o,h){let u=n.has("WEBGL_multisampled_render_to_texture")?n.get("WEBGL_multisampled_render_to_texture"):null,C=typeof navigator>"u"?!1:/OculusBrowser/g.test(navigator.userAgent),M=new ft,D=new WeakMap,T,g=new WeakMap,A=!1;try{A=typeof OffscreenCanvas<"u"&&new OffscreenCanvas(1,1).getContext("2d")!==null}catch{}function O(d,a){return A?new OffscreenCanvas(d,a):Wa("canvas")}function L(d,a,b){let k=1,K=pe(d);if((K.width>b||K.height>b)&&(k=b/Math.max(K.width,K.height)),k<1)if(typeof HTMLImageElement<"u"&&d instanceof HTMLImageElement||typeof HTMLCanvasElement<"u"&&d instanceof HTMLCanvasElement||typeof ImageBitmap<"u"&&d instanceof ImageBitmap||typeof VideoFrame<"u"&&d instanceof VideoFrame){let B=Math.floor(k*K.width),ue=Math.floor(k*K.height);T===void 0&&(T=O(B,ue));let ie=a?O(B,ue):T;return ie.width=B,ie.height=ue,ie.getContext("2d").drawImage(d,0,0,B,ue),console.warn("THREE.WebGLRenderer: Texture has been resized from ("+K.width+"x"+K.height+") to ("+B+"x"+ue+")."),ie}else return"data"in d&&console.warn("THREE.WebGLRenderer: Image in DataTexture is too big ("+K.width+"x"+K.height+")."),d;return d}function c(d){return d.generateMipmaps}function r(d){e.generateMipmap(d)}function U(d){return d.isWebGLCubeRenderTarget?e.TEXTURE_CUBE_MAP:d.isWebGL3DRenderTarget?e.TEXTURE_3D:d.isWebGLArrayRenderTarget||d.isCompressedArrayTexture?e.TEXTURE_2D_ARRAY:e.TEXTURE_2D}function x(d,a,b,k,K=!1){if(d!==null){if(e[d]!==void 0)return e[d];console.warn("THREE.WebGLRenderer: Attempt to use non-existing WebGL internal format '"+d+"'")}let B=a;if(a===e.RED&&(b===e.FLOAT&&(B=e.R32F),b===e.HALF_FLOAT&&(B=e.R16F),b===e.UNSIGNED_BYTE&&(B=e.R8)),a===e.RED_INTEGER&&(b===e.UNSIGNED_BYTE&&(B=e.R8UI),b===e.UNSIGNED_SHORT&&(B=e.R16UI),b===e.UNSIGNED_INT&&(B=e.R32UI),b===e.BYTE&&(B=e.R8I),b===e.SHORT&&(B=e.R16I),b===e.INT&&(B=e.R32I)),a===e.RG&&(b===e.FLOAT&&(B=e.RG32F),b===e.HALF_FLOAT&&(B=e.RG16F),b===e.UNSIGNED_BYTE&&(B=e.RG8)),a===e.RG_INTEGER&&(b===e.UNSIGNED_BYTE&&(B=e.RG8UI),b===e.UNSIGNED_SHORT&&(B=e.RG16UI),b===e.UNSIGNED_INT&&(B=e.RG32UI),b===e.BYTE&&(B=e.RG8I),b===e.SHORT&&(B=e.RG16I),b===e.INT&&(B=e.RG32I)),a===e.RGB_INTEGER&&(b===e.UNSIGNED_BYTE&&(B=e.RGB8UI),b===e.UNSIGNED_SHORT&&(B=e.RGB16UI),b===e.UNSIGNED_INT&&(B=e.RGB32UI),b===e.BYTE&&(B=e.RGB8I),b===e.SHORT&&(B=e.RGB16I),b===e.INT&&(B=e.RGB32I)),a===e.RGBA_INTEGER&&(b===e.UNSIGNED_BYTE&&(B=e.RGBA8UI),b===e.UNSIGNED_SHORT&&(B=e.RGBA16UI),b===e.UNSIGNED_INT&&(B=e.RGBA32UI),b===e.BYTE&&(B=e.RGBA8I),b===e.SHORT&&(B=e.RGBA16I),b===e.INT&&(B=e.RGBA32I)),a===e.RGB&&b===e.UNSIGNED_INT_5_9_9_9_REV&&(B=e.RGB9_E5),a===e.RGBA){let ue=K?Er:tt.getTransfer(k);b===e.FLOAT&&(B=e.RGBA32F),b===e.HALF_FLOAT&&(B=e.RGBA16F),b===e.UNSIGNED_BYTE&&(B=ue===Ye?e.SRGB8_ALPHA8:e.RGBA8),b===e.UNSIGNED_SHORT_4_4_4_4&&(B=e.RGBA4),b===e.UNSIGNED_SHORT_5_5_5_1&&(B=e.RGB5_A1)}return(B===e.R16F||B===e.R32F||B===e.RG16F||B===e.RG32F||B===e.RGBA16F||B===e.RGBA32F)&&n.get("EXT_color_buffer_float"),B}function _(d,a){let b;return d?a===null||a===Jt||a===jt?b=e.DEPTH24_STENCIL8:a===Dt?b=e.DEPTH32F_STENCIL8:a===pn&&(b=e.DEPTH24_STENCIL8,console.warn("DepthTexture: 16 bit depth attachment is not supported with stencil. Using 24-bit attachment.")):a===null||a===Jt||a===jt?b=e.DEPTH_COMPONENT24:a===Dt?b=e.DEPTH_COMPONENT32F:a===pn&&(b=e.DEPTH_COMPONENT16),b}function H(d,a){return c(d)===!0||d.isFramebufferTexture&&d.minFilter!==$t&&d.minFilter!==Bt?Math.log2(Math.max(a.width,a.height))+1:d.mipmaps!==void 0&&d.mipmaps.length>0?d.mipmaps.length:d.isCompressedTexture&&Array.isArray(d.image)?a.mipmaps.length:1}function P(d){let a=d.target;a.removeEventListener("dispose",P),G(a),a.isVideoTexture&&D.delete(a)}function y(d){let a=d.target;a.removeEventListener("dispose",y),f(a)}function G(d){let a=i.get(d);if(a.__webglInit===void 0)return;let b=d.source,k=g.get(b);if(k){let K=k[a.__cacheKey];K.usedTimes--,K.usedTimes===0&&p(d),Object.keys(k).length===0&&g.delete(b)}i.remove(d)}function p(d){let a=i.get(d);e.deleteTexture(a.__webglTexture);let b=d.source,k=g.get(b);delete k[a.__cacheKey],h.memory.textures--}function f(d){let a=i.get(d);if(d.depthTexture&&(d.depthTexture.dispose(),i.remove(d.depthTexture)),d.isWebGLCubeRenderTarget)for(let k=0;k<6;k++){if(Array.isArray(a.__webglFramebuffer[k]))for(let K=0;K<a.__webglFramebuffer[k].length;K++)e.deleteFramebuffer(a.__webglFramebuffer[k][K]);else e.deleteFramebuffer(a.__webglFramebuffer[k]);a.__webglDepthbuffer&&e.deleteRenderbuffer(a.__webglDepthbuffer[k])}else{if(Array.isArray(a.__webglFramebuffer))for(let k=0;k<a.__webglFramebuffer.length;k++)e.deleteFramebuffer(a.__webglFramebuffer[k]);else e.deleteFramebuffer(a.__webglFramebuffer);if(a.__webglDepthbuffer&&e.deleteRenderbuffer(a.__webglDepthbuffer),a.__webglMultisampledFramebuffer&&e.deleteFramebuffer(a.__webglMultisampledFramebuffer),a.__webglColorRenderbuffer)for(let k=0;k<a.__webglColorRenderbuffer.length;k++)a.__webglColorRenderbuffer[k]&&e.deleteRenderbuffer(a.__webglColorRenderbuffer[k]);a.__webglDepthRenderbuffer&&e.deleteRenderbuffer(a.__webglDepthRenderbuffer)}let b=d.textures;for(let k=0,K=b.length;k<K;k++){let B=i.get(b[k]);B.__webglTexture&&(e.deleteTexture(B.__webglTexture),h.memory.textures--),i.remove(b[k])}i.remove(d)}let R=0;function q(){R=0}function V(){let d=R;return d>=l.maxTextures&&console.warn("THREE.WebGLTextures: Trying to use "+d+" texture units while this GPU supports only "+l.maxTextures),R+=1,d}function Y(d){let a=[];return a.push(d.wrapS),a.push(d.wrapT),a.push(d.wrapR||0),a.push(d.magFilter),a.push(d.minFilter),a.push(d.anisotropy),a.push(d.internalFormat),a.push(d.format),a.push(d.type),a.push(d.generateMipmaps),a.push(d.premultiplyAlpha),a.push(d.flipY),a.push(d.unpackAlignment),a.push(d.colorSpace),a.join()}function Q(d,a){let b=i.get(d);if(d.isVideoTexture&&me(d),d.isRenderTargetTexture===!1&&d.version>0&&b.__version!==d.version){let k=d.image;if(k===null)console.warn("THREE.WebGLRenderer: Texture marked for update but no image data found.");else if(k.complete===!1)console.warn("THREE.WebGLRenderer: Texture marked for update but image is incomplete");else{z(b,d,a);return}}t.bindTexture(e.TEXTURE_2D,b.__webglTexture,e.TEXTURE0+a)}function W(d,a){let b=i.get(d);if(d.version>0&&b.__version!==d.version){z(b,d,a);return}t.bindTexture(e.TEXTURE_2D_ARRAY,b.__webglTexture,e.TEXTURE0+a)}function j(d,a){let b=i.get(d);if(d.version>0&&b.__version!==d.version){z(b,d,a);return}t.bindTexture(e.TEXTURE_3D,b.__webglTexture,e.TEXTURE0+a)}function F(d,a){let b=i.get(d);if(d.version>0&&b.__version!==d.version){J(b,d,a);return}t.bindTexture(e.TEXTURE_CUBE_MAP,b.__webglTexture,e.TEXTURE0+a)}let he={[Na]:e.REPEAT,[ya]:e.CLAMP_TO_EDGE,[Ia]:e.MIRRORED_REPEAT},Ee={[$t]:e.NEAREST,[Oa]:e.NEAREST_MIPMAP_NEAREST,[nn]:e.NEAREST_MIPMAP_LINEAR,[Bt]:e.LINEAR,[Mn]:e.LINEAR_MIPMAP_NEAREST,[qt]:e.LINEAR_MIPMAP_LINEAR},Ue={[za]:e.NEVER,[ka]:e.ALWAYS,[Va]:e.LESS,[_r]:e.LEQUAL,[Ha]:e.EQUAL,[Ga]:e.GEQUAL,[Ba]:e.GREATER,[Fa]:e.NOTEQUAL};function Ge(d,a){if(a.type===Dt&&n.has("OES_texture_float_linear")===!1&&(a.magFilter===Bt||a.magFilter===Mn||a.magFilter===nn||a.magFilter===qt||a.minFilter===Bt||a.minFilter===Mn||a.minFilter===nn||a.minFilter===qt)&&console.warn("THREE.WebGLRenderer: Unable to use linear filtering with floating point textures. OES_texture_float_linear not supported on this device."),e.texParameteri(d,e.TEXTURE_WRAP_S,he[a.wrapS]),e.texParameteri(d,e.TEXTURE_WRAP_T,he[a.wrapT]),(d===e.TEXTURE_3D||d===e.TEXTURE_2D_ARRAY)&&e.texParameteri(d,e.TEXTURE_WRAP_R,he[a.wrapR]),e.texParameteri(d,e.TEXTURE_MAG_FILTER,Ee[a.magFilter]),e.texParameteri(d,e.TEXTURE_MIN_FILTER,Ee[a.minFilter]),a.compareFunction&&(e.texParameteri(d,e.TEXTURE_COMPARE_MODE,e.COMPARE_REF_TO_TEXTURE),e.texParameteri(d,e.TEXTURE_COMPARE_FUNC,Ue[a.compareFunction])),n.has("EXT_texture_filter_anisotropic")===!0){if(a.magFilter===$t||a.minFilter!==nn&&a.minFilter!==qt||a.type===Dt&&n.has("OES_texture_float_linear")===!1)return;if(a.anisotropy>1||i.get(a).__currentAnisotropy){let b=n.get("EXT_texture_filter_anisotropic");e.texParameterf(d,b.TEXTURE_MAX_ANISOTROPY_EXT,Math.min(a.anisotropy,l.getMaxAnisotropy())),i.get(a).__currentAnisotropy=a.anisotropy}}}function Ze(d,a){let b=!1;d.__webglInit===void 0&&(d.__webglInit=!0,a.addEventListener("dispose",P));let k=a.source,K=g.get(k);K===void 0&&(K={},g.set(k,K));let B=Y(a);if(B!==d.__cacheKey){K[B]===void 0&&(K[B]={texture:e.createTexture(),usedTimes:0},h.memory.textures++,b=!0),K[B].usedTimes++;let ue=K[d.__cacheKey];ue!==void 0&&(K[d.__cacheKey].usedTimes--,ue.usedTimes===0&&p(a)),d.__cacheKey=B,d.__webglTexture=K[B].texture}return b}function z(d,a,b){let k=e.TEXTURE_2D;(a.isDataArrayTexture||a.isCompressedArrayTexture)&&(k=e.TEXTURE_2D_ARRAY),a.isData3DTexture&&(k=e.TEXTURE_3D);let K=Ze(d,a),B=a.source;t.bindTexture(k,d.__webglTexture,e.TEXTURE0+b);let ue=i.get(B);if(B.version!==ue.__version||K===!0){t.activeTexture(e.TEXTURE0+b);let ie=tt.getPrimaries(tt.workingColorSpace),Se=a.colorSpace===Ft?null:tt.getPrimaries(a.colorSpace),Me=a.colorSpace===Ft||ie===Se?e.NONE:e.BROWSER_DEFAULT_WEBGL;e.pixelStorei(e.UNPACK_FLIP_Y_WEBGL,a.flipY),e.pixelStorei(e.UNPACK_PREMULTIPLY_ALPHA_WEBGL,a.premultiplyAlpha),e.pixelStorei(e.UNPACK_ALIGNMENT,a.unpackAlignment),e.pixelStorei(e.UNPACK_COLORSPACE_CONVERSION_WEBGL,Me);let $=L(a.image,!1,l.maxTextureSize);$=Xe(a,$);let le=o.convert(a.format,a.colorSpace),Te=o.convert(a.type),Re=x(a.internalFormat,le,Te,a.colorSpace,a.isVideoTexture);Ge(k,a);let ce,Ie=a.mipmaps,Pe=a.isVideoTexture!==!0,We=ue.__version===void 0||K===!0,v=B.dataReady,re=H(a,$);if(a.isDepthTexture)Re=_(a.format===un,a.type),We&&(Pe?t.texStorage2D(e.TEXTURE_2D,1,Re,$.width,$.height):t.texImage2D(e.TEXTURE_2D,0,Re,$.width,$.height,0,le,Te,null));else if(a.isDataTexture)if(Ie.length>0){Pe&&We&&t.texStorage2D(e.TEXTURE_2D,re,Re,Ie[0].width,Ie[0].height);for(let N=0,X=Ie.length;N<X;N++)ce=Ie[N],Pe?v&&t.texSubImage2D(e.TEXTURE_2D,N,0,0,ce.width,ce.height,le,Te,ce.data):t.texImage2D(e.TEXTURE_2D,N,Re,ce.width,ce.height,0,le,Te,ce.data);a.generateMipmaps=!1}else Pe?(We&&t.texStorage2D(e.TEXTURE_2D,re,Re,$.width,$.height),v&&t.texSubImage2D(e.TEXTURE_2D,0,0,0,$.width,$.height,le,Te,$.data)):t.texImage2D(e.TEXTURE_2D,0,Re,$.width,$.height,0,le,Te,$.data);else if(a.isCompressedTexture)if(a.isCompressedArrayTexture){Pe&&We&&t.texStorage3D(e.TEXTURE_2D_ARRAY,re,Re,Ie[0].width,Ie[0].height,$.depth);for(let N=0,X=Ie.length;N<X;N++)if(ce=Ie[N],a.format!==Tt)if(le!==null)if(Pe){if(v)if(a.layerUpdates.size>0){let oe=ui(ce.width,ce.height,a.format,a.type);for(let ae of a.layerUpdates){let be=ce.data.subarray(ae*oe/ce.data.BYTES_PER_ELEMENT,(ae+1)*oe/ce.data.BYTES_PER_ELEMENT);t.compressedTexSubImage3D(e.TEXTURE_2D_ARRAY,N,0,0,ae,ce.width,ce.height,1,le,be)}a.clearLayerUpdates()}else t.compressedTexSubImage3D(e.TEXTURE_2D_ARRAY,N,0,0,0,ce.width,ce.height,$.depth,le,ce.data)}else t.compressedTexImage3D(e.TEXTURE_2D_ARRAY,N,Re,ce.width,ce.height,$.depth,0,ce.data,0,0);else console.warn("THREE.WebGLRenderer: Attempt to load unsupported compressed texture format in .uploadTexture()");else Pe?v&&t.texSubImage3D(e.TEXTURE_2D_ARRAY,N,0,0,0,ce.width,ce.height,$.depth,le,Te,ce.data):t.texImage3D(e.TEXTURE_2D_ARRAY,N,Re,ce.width,ce.height,$.depth,0,le,Te,ce.data)}else{Pe&&We&&t.texStorage2D(e.TEXTURE_2D,re,Re,Ie[0].width,Ie[0].height);for(let N=0,X=Ie.length;N<X;N++)ce=Ie[N],a.format!==Tt?le!==null?Pe?v&&t.compressedTexSubImage2D(e.TEXTURE_2D,N,0,0,ce.width,ce.height,le,ce.data):t.compressedTexImage2D(e.TEXTURE_2D,N,Re,ce.width,ce.height,0,ce.data):console.warn("THREE.WebGLRenderer: Attempt to load unsupported compressed texture format in .uploadTexture()"):Pe?v&&t.texSubImage2D(e.TEXTURE_2D,N,0,0,ce.width,ce.height,le,Te,ce.data):t.texImage2D(e.TEXTURE_2D,N,Re,ce.width,ce.height,0,le,Te,ce.data)}else if(a.isDataArrayTexture)if(Pe){if(We&&t.texStorage3D(e.TEXTURE_2D_ARRAY,re,Re,$.width,$.height,$.depth),v)if(a.layerUpdates.size>0){let N=ui($.width,$.height,a.format,a.type);for(let X of a.layerUpdates){let oe=$.data.subarray(X*N/$.data.BYTES_PER_ELEMENT,(X+1)*N/$.data.BYTES_PER_ELEMENT);t.texSubImage3D(e.TEXTURE_2D_ARRAY,0,0,0,X,$.width,$.height,1,le,Te,oe)}a.clearLayerUpdates()}else t.texSubImage3D(e.TEXTURE_2D_ARRAY,0,0,0,0,$.width,$.height,$.depth,le,Te,$.data)}else t.texImage3D(e.TEXTURE_2D_ARRAY,0,Re,$.width,$.height,$.depth,0,le,Te,$.data);else if(a.isData3DTexture)Pe?(We&&t.texStorage3D(e.TEXTURE_3D,re,Re,$.width,$.height,$.depth),v&&t.texSubImage3D(e.TEXTURE_3D,0,0,0,0,$.width,$.height,$.depth,le,Te,$.data)):t.texImage3D(e.TEXTURE_3D,0,Re,$.width,$.height,$.depth,0,le,Te,$.data);else if(a.isFramebufferTexture){if(We)if(Pe)t.texStorage2D(e.TEXTURE_2D,re,Re,$.width,$.height);else{let N=$.width,X=$.height;for(let oe=0;oe<re;oe++)t.texImage2D(e.TEXTURE_2D,oe,Re,N,X,0,le,Te,null),N>>=1,X>>=1}}else if(Ie.length>0){if(Pe&&We){let N=pe(Ie[0]);t.texStorage2D(e.TEXTURE_2D,re,Re,N.width,N.height)}for(let N=0,X=Ie.length;N<X;N++)ce=Ie[N],Pe?v&&t.texSubImage2D(e.TEXTURE_2D,N,0,0,le,Te,ce):t.texImage2D(e.TEXTURE_2D,N,Re,le,Te,ce);a.generateMipmaps=!1}else if(Pe){if(We){let N=pe($);t.texStorage2D(e.TEXTURE_2D,re,Re,N.width,N.height)}v&&t.texSubImage2D(e.TEXTURE_2D,0,0,0,le,Te,$)}else t.texImage2D(e.TEXTURE_2D,0,Re,le,Te,$);c(a)&&r(k),ue.__version=B.version,a.onUpdate&&a.onUpdate(a)}d.__version=a.version}function J(d,a,b){if(a.image.length!==6)return;let k=Ze(d,a),K=a.source;t.bindTexture(e.TEXTURE_CUBE_MAP,d.__webglTexture,e.TEXTURE0+b);let B=i.get(K);if(K.version!==B.__version||k===!0){t.activeTexture(e.TEXTURE0+b);let ue=tt.getPrimaries(tt.workingColorSpace),ie=a.colorSpace===Ft?null:tt.getPrimaries(a.colorSpace),Se=a.colorSpace===Ft||ue===ie?e.NONE:e.BROWSER_DEFAULT_WEBGL;e.pixelStorei(e.UNPACK_FLIP_Y_WEBGL,a.flipY),e.pixelStorei(e.UNPACK_PREMULTIPLY_ALPHA_WEBGL,a.premultiplyAlpha),e.pixelStorei(e.UNPACK_ALIGNMENT,a.unpackAlignment),e.pixelStorei(e.UNPACK_COLORSPACE_CONVERSION_WEBGL,Se);let Me=a.isCompressedTexture||a.image[0].isCompressedTexture,$=a.image[0]&&a.image[0].isDataTexture,le=[];for(let X=0;X<6;X++)!Me&&!$?le[X]=L(a.image[X],!0,l.maxCubemapSize):le[X]=$?a.image[X].image:a.image[X],le[X]=Xe(a,le[X]);let Te=le[0],Re=o.convert(a.format,a.colorSpace),ce=o.convert(a.type),Ie=x(a.internalFormat,Re,ce,a.colorSpace),Pe=a.isVideoTexture!==!0,We=B.__version===void 0||k===!0,v=K.dataReady,re=H(a,Te);Ge(e.TEXTURE_CUBE_MAP,a);let N;if(Me){Pe&&We&&t.texStorage2D(e.TEXTURE_CUBE_MAP,re,Ie,Te.width,Te.height);for(let X=0;X<6;X++){N=le[X].mipmaps;for(let oe=0;oe<N.length;oe++){let ae=N[oe];a.format!==Tt?Re!==null?Pe?v&&t.compressedTexSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+X,oe,0,0,ae.width,ae.height,Re,ae.data):t.compressedTexImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+X,oe,Ie,ae.width,ae.height,0,ae.data):console.warn("THREE.WebGLRenderer: Attempt to load unsupported compressed texture format in .setTextureCube()"):Pe?v&&t.texSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+X,oe,0,0,ae.width,ae.height,Re,ce,ae.data):t.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+X,oe,Ie,ae.width,ae.height,0,Re,ce,ae.data)}}}else{if(N=a.mipmaps,Pe&&We){N.length>0&&re++;let X=pe(le[0]);t.texStorage2D(e.TEXTURE_CUBE_MAP,re,Ie,X.width,X.height)}for(let X=0;X<6;X++)if($){Pe?v&&t.texSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+X,0,0,0,le[X].width,le[X].height,Re,ce,le[X].data):t.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+X,0,Ie,le[X].width,le[X].height,0,Re,ce,le[X].data);for(let oe=0;oe<N.length;oe++){let be=N[oe].image[X].image;Pe?v&&t.texSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+X,oe+1,0,0,be.width,be.height,Re,ce,be.data):t.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+X,oe+1,Ie,be.width,be.height,0,Re,ce,be.data)}}else{Pe?v&&t.texSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+X,0,0,0,Re,ce,le[X]):t.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+X,0,Ie,Re,ce,le[X]);for(let oe=0;oe<N.length;oe++){let ae=N[oe];Pe?v&&t.texSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+X,oe+1,0,0,Re,ce,ae.image[X]):t.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+X,oe+1,Ie,Re,ce,ae.image[X])}}}c(a)&&r(e.TEXTURE_CUBE_MAP),B.__version=K.version,a.onUpdate&&a.onUpdate(a)}d.__version=a.version}function de(d,a,b,k,K,B){let ue=o.convert(b.format,b.colorSpace),ie=o.convert(b.type),Se=x(b.internalFormat,ue,ie,b.colorSpace),Me=i.get(a),$=i.get(b);if($.__renderTarget=a,!Me.__hasExternalTextures){let le=Math.max(1,a.width>>B),Te=Math.max(1,a.height>>B);K===e.TEXTURE_3D||K===e.TEXTURE_2D_ARRAY?t.texImage3D(K,B,Se,le,Te,a.depth,0,ue,ie,null):t.texImage2D(K,B,Se,le,Te,0,ue,ie,null)}t.bindFramebuffer(e.FRAMEBUFFER,d),we(a)?u.framebufferTexture2DMultisampleEXT(e.FRAMEBUFFER,k,K,$.__webglTexture,0,ye(a)):(K===e.TEXTURE_2D||K>=e.TEXTURE_CUBE_MAP_POSITIVE_X&&K<=e.TEXTURE_CUBE_MAP_NEGATIVE_Z)&&e.framebufferTexture2D(e.FRAMEBUFFER,k,K,$.__webglTexture,B),t.bindFramebuffer(e.FRAMEBUFFER,null)}function ne(d,a,b){if(e.bindRenderbuffer(e.RENDERBUFFER,d),a.depthBuffer){let k=a.depthTexture,K=k&&k.isDepthTexture?k.type:null,B=_(a.stencilBuffer,K),ue=a.stencilBuffer?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT,ie=ye(a);we(a)?u.renderbufferStorageMultisampleEXT(e.RENDERBUFFER,ie,B,a.width,a.height):b?e.renderbufferStorageMultisample(e.RENDERBUFFER,ie,B,a.width,a.height):e.renderbufferStorage(e.RENDERBUFFER,B,a.width,a.height),e.framebufferRenderbuffer(e.FRAMEBUFFER,ue,e.RENDERBUFFER,d)}else{let k=a.textures;for(let K=0;K<k.length;K++){let B=k[K],ue=o.convert(B.format,B.colorSpace),ie=o.convert(B.type),Se=x(B.internalFormat,ue,ie,B.colorSpace),Me=ye(a);b&&we(a)===!1?e.renderbufferStorageMultisample(e.RENDERBUFFER,Me,Se,a.width,a.height):we(a)?u.renderbufferStorageMultisampleEXT(e.RENDERBUFFER,Me,Se,a.width,a.height):e.renderbufferStorage(e.RENDERBUFFER,Se,a.width,a.height)}}e.bindRenderbuffer(e.RENDERBUFFER,null)}function ge(d,a){if(a&&a.isWebGLCubeRenderTarget)throw new Error("Depth Texture with cube render targets is not supported");if(t.bindFramebuffer(e.FRAMEBUFFER,d),!(a.depthTexture&&a.depthTexture.isDepthTexture))throw new Error("renderTarget.depthTexture must be an instance of THREE.DepthTexture");let k=i.get(a.depthTexture);k.__renderTarget=a,(!k.__webglTexture||a.depthTexture.image.width!==a.width||a.depthTexture.image.height!==a.height)&&(a.depthTexture.image.width=a.width,a.depthTexture.image.height=a.height,a.depthTexture.needsUpdate=!0),Q(a.depthTexture,0);let K=k.__webglTexture,B=ye(a);if(a.depthTexture.format===Qn)we(a)?u.framebufferTexture2DMultisampleEXT(e.FRAMEBUFFER,e.DEPTH_ATTACHMENT,e.TEXTURE_2D,K,0,B):e.framebufferTexture2D(e.FRAMEBUFFER,e.DEPTH_ATTACHMENT,e.TEXTURE_2D,K,0);else if(a.depthTexture.format===un)we(a)?u.framebufferTexture2DMultisampleEXT(e.FRAMEBUFFER,e.DEPTH_STENCIL_ATTACHMENT,e.TEXTURE_2D,K,0,B):e.framebufferTexture2D(e.FRAMEBUFFER,e.DEPTH_STENCIL_ATTACHMENT,e.TEXTURE_2D,K,0);else throw new Error("Unknown depthTexture format")}function Be(d){let a=i.get(d),b=d.isWebGLCubeRenderTarget===!0;if(a.__boundDepthTexture!==d.depthTexture){let k=d.depthTexture;if(a.__depthDisposeCallback&&a.__depthDisposeCallback(),k){let K=()=>{delete a.__boundDepthTexture,delete a.__depthDisposeCallback,k.removeEventListener("dispose",K)};k.addEventListener("dispose",K),a.__depthDisposeCallback=K}a.__boundDepthTexture=k}if(d.depthTexture&&!a.__autoAllocateDepthBuffer){if(b)throw new Error("target.depthTexture not supported in Cube render targets");let k=d.texture.mipmaps;k&&k.length>0?ge(a.__webglFramebuffer[0],d):ge(a.__webglFramebuffer,d)}else if(b){a.__webglDepthbuffer=[];for(let k=0;k<6;k++)if(t.bindFramebuffer(e.FRAMEBUFFER,a.__webglFramebuffer[k]),a.__webglDepthbuffer[k]===void 0)a.__webglDepthbuffer[k]=e.createRenderbuffer(),ne(a.__webglDepthbuffer[k],d,!1);else{let K=d.stencilBuffer?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT,B=a.__webglDepthbuffer[k];e.bindRenderbuffer(e.RENDERBUFFER,B),e.framebufferRenderbuffer(e.FRAMEBUFFER,K,e.RENDERBUFFER,B)}}else{let k=d.texture.mipmaps;if(k&&k.length>0?t.bindFramebuffer(e.FRAMEBUFFER,a.__webglFramebuffer[0]):t.bindFramebuffer(e.FRAMEBUFFER,a.__webglFramebuffer),a.__webglDepthbuffer===void 0)a.__webglDepthbuffer=e.createRenderbuffer(),ne(a.__webglDepthbuffer,d,!1);else{let K=d.stencilBuffer?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT,B=a.__webglDepthbuffer;e.bindRenderbuffer(e.RENDERBUFFER,B),e.framebufferRenderbuffer(e.FRAMEBUFFER,K,e.RENDERBUFFER,B)}}t.bindFramebuffer(e.FRAMEBUFFER,null)}function xe(d,a,b){let k=i.get(d);a!==void 0&&de(k.__webglFramebuffer,d,d.texture,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,0),b!==void 0&&Be(d)}function je(d){let a=d.texture,b=i.get(d),k=i.get(a);d.addEventListener("dispose",y);let K=d.textures,B=d.isWebGLCubeRenderTarget===!0,ue=K.length>1;if(ue||(k.__webglTexture===void 0&&(k.__webglTexture=e.createTexture()),k.__version=a.version,h.memory.textures++),B){b.__webglFramebuffer=[];for(let ie=0;ie<6;ie++)if(a.mipmaps&&a.mipmaps.length>0){b.__webglFramebuffer[ie]=[];for(let Se=0;Se<a.mipmaps.length;Se++)b.__webglFramebuffer[ie][Se]=e.createFramebuffer()}else b.__webglFramebuffer[ie]=e.createFramebuffer()}else{if(a.mipmaps&&a.mipmaps.length>0){b.__webglFramebuffer=[];for(let ie=0;ie<a.mipmaps.length;ie++)b.__webglFramebuffer[ie]=e.createFramebuffer()}else b.__webglFramebuffer=e.createFramebuffer();if(ue)for(let ie=0,Se=K.length;ie<Se;ie++){let Me=i.get(K[ie]);Me.__webglTexture===void 0&&(Me.__webglTexture=e.createTexture(),h.memory.textures++)}if(d.samples>0&&we(d)===!1){b.__webglMultisampledFramebuffer=e.createFramebuffer(),b.__webglColorRenderbuffer=[],t.bindFramebuffer(e.FRAMEBUFFER,b.__webglMultisampledFramebuffer);for(let ie=0;ie<K.length;ie++){let Se=K[ie];b.__webglColorRenderbuffer[ie]=e.createRenderbuffer(),e.bindRenderbuffer(e.RENDERBUFFER,b.__webglColorRenderbuffer[ie]);let Me=o.convert(Se.format,Se.colorSpace),$=o.convert(Se.type),le=x(Se.internalFormat,Me,$,Se.colorSpace,d.isXRRenderTarget===!0),Te=ye(d);e.renderbufferStorageMultisample(e.RENDERBUFFER,Te,le,d.width,d.height),e.framebufferRenderbuffer(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0+ie,e.RENDERBUFFER,b.__webglColorRenderbuffer[ie])}e.bindRenderbuffer(e.RENDERBUFFER,null),d.depthBuffer&&(b.__webglDepthRenderbuffer=e.createRenderbuffer(),ne(b.__webglDepthRenderbuffer,d,!0)),t.bindFramebuffer(e.FRAMEBUFFER,null)}}if(B){t.bindTexture(e.TEXTURE_CUBE_MAP,k.__webglTexture),Ge(e.TEXTURE_CUBE_MAP,a);for(let ie=0;ie<6;ie++)if(a.mipmaps&&a.mipmaps.length>0)for(let Se=0;Se<a.mipmaps.length;Se++)de(b.__webglFramebuffer[ie][Se],d,a,e.COLOR_ATTACHMENT0,e.TEXTURE_CUBE_MAP_POSITIVE_X+ie,Se);else de(b.__webglFramebuffer[ie],d,a,e.COLOR_ATTACHMENT0,e.TEXTURE_CUBE_MAP_POSITIVE_X+ie,0);c(a)&&r(e.TEXTURE_CUBE_MAP),t.unbindTexture()}else if(ue){for(let ie=0,Se=K.length;ie<Se;ie++){let Me=K[ie],$=i.get(Me);t.bindTexture(e.TEXTURE_2D,$.__webglTexture),Ge(e.TEXTURE_2D,Me),de(b.__webglFramebuffer,d,Me,e.COLOR_ATTACHMENT0+ie,e.TEXTURE_2D,0),c(Me)&&r(e.TEXTURE_2D)}t.unbindTexture()}else{let ie=e.TEXTURE_2D;if((d.isWebGL3DRenderTarget||d.isWebGLArrayRenderTarget)&&(ie=d.isWebGL3DRenderTarget?e.TEXTURE_3D:e.TEXTURE_2D_ARRAY),t.bindTexture(ie,k.__webglTexture),Ge(ie,a),a.mipmaps&&a.mipmaps.length>0)for(let Se=0;Se<a.mipmaps.length;Se++)de(b.__webglFramebuffer[Se],d,a,e.COLOR_ATTACHMENT0,ie,Se);else de(b.__webglFramebuffer,d,a,e.COLOR_ATTACHMENT0,ie,0);c(a)&&r(ie),t.unbindTexture()}d.depthBuffer&&Be(d)}function $e(d){let a=d.textures;for(let b=0,k=a.length;b<k;b++){let K=a[b];if(c(K)){let B=U(d),ue=i.get(K).__webglTexture;t.bindTexture(B,ue),r(B),t.unbindTexture()}}}let De=[],m=[];function ut(d){if(d.samples>0){if(we(d)===!1){let a=d.textures,b=d.width,k=d.height,K=e.COLOR_BUFFER_BIT,B=d.stencilBuffer?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT,ue=i.get(d),ie=a.length>1;if(ie)for(let Me=0;Me<a.length;Me++)t.bindFramebuffer(e.FRAMEBUFFER,ue.__webglMultisampledFramebuffer),e.framebufferRenderbuffer(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0+Me,e.RENDERBUFFER,null),t.bindFramebuffer(e.FRAMEBUFFER,ue.__webglFramebuffer),e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0+Me,e.TEXTURE_2D,null,0);t.bindFramebuffer(e.READ_FRAMEBUFFER,ue.__webglMultisampledFramebuffer);let Se=d.texture.mipmaps;Se&&Se.length>0?t.bindFramebuffer(e.DRAW_FRAMEBUFFER,ue.__webglFramebuffer[0]):t.bindFramebuffer(e.DRAW_FRAMEBUFFER,ue.__webglFramebuffer);for(let Me=0;Me<a.length;Me++){if(d.resolveDepthBuffer&&(d.depthBuffer&&(K|=e.DEPTH_BUFFER_BIT),d.stencilBuffer&&d.resolveStencilBuffer&&(K|=e.STENCIL_BUFFER_BIT)),ie){e.framebufferRenderbuffer(e.READ_FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.RENDERBUFFER,ue.__webglColorRenderbuffer[Me]);let $=i.get(a[Me]).__webglTexture;e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,$,0)}e.blitFramebuffer(0,0,b,k,0,0,b,k,K,e.NEAREST),C===!0&&(De.length=0,m.length=0,De.push(e.COLOR_ATTACHMENT0+Me),d.depthBuffer&&d.resolveDepthBuffer===!1&&(De.push(B),m.push(B),e.invalidateFramebuffer(e.DRAW_FRAMEBUFFER,m)),e.invalidateFramebuffer(e.READ_FRAMEBUFFER,De))}if(t.bindFramebuffer(e.READ_FRAMEBUFFER,null),t.bindFramebuffer(e.DRAW_FRAMEBUFFER,null),ie)for(let Me=0;Me<a.length;Me++){t.bindFramebuffer(e.FRAMEBUFFER,ue.__webglMultisampledFramebuffer),e.framebufferRenderbuffer(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0+Me,e.RENDERBUFFER,ue.__webglColorRenderbuffer[Me]);let $=i.get(a[Me]).__webglTexture;t.bindFramebuffer(e.FRAMEBUFFER,ue.__webglFramebuffer),e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0+Me,e.TEXTURE_2D,$,0)}t.bindFramebuffer(e.DRAW_FRAMEBUFFER,ue.__webglMultisampledFramebuffer)}else if(d.depthBuffer&&d.resolveDepthBuffer===!1&&C){let a=d.stencilBuffer?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT;e.invalidateFramebuffer(e.DRAW_FRAMEBUFFER,[a])}}}function ye(d){return Math.min(l.maxSamples,d.samples)}function we(d){let a=i.get(d);return d.samples>0&&n.has("WEBGL_multisampled_render_to_texture")===!0&&a.__useRenderToTexture!==!1}function me(d){let a=h.render.frame;D.get(d)!==a&&(D.set(d,a),d.update())}function Xe(d,a){let b=d.colorSpace,k=d.format,K=d.type;return d.isCompressedTexture===!0||d.isVideoTexture===!0||b!==vn&&b!==Ft&&(tt.getTransfer(b)===Ye?(k!==Tt||K!==yt)&&console.warn("THREE.WebGLTextures: sRGB encoded textures have to use RGBAFormat and UnsignedByteType."):console.error("THREE.WebGLTextures: Unsupported texture color space:",b)),a}function pe(d){return typeof HTMLImageElement<"u"&&d instanceof HTMLImageElement?(M.width=d.naturalWidth||d.width,M.height=d.naturalHeight||d.height):typeof VideoFrame<"u"&&d instanceof VideoFrame?(M.width=d.displayWidth,M.height=d.displayHeight):(M.width=d.width,M.height=d.height),M}this.allocateTextureUnit=V,this.resetTextureUnits=q,this.setTexture2D=Q,this.setTexture2DArray=W,this.setTexture3D=j,this.setTextureCube=F,this.rebindTextures=xe,this.setupRenderTarget=je,this.updateRenderTargetMipmap=$e,this.updateMultisampleRenderTarget=ut,this.setupDepthRenderbuffer=Be,this.setupFrameBufferTexture=de,this.useMultisampledRTT=we}function If(e,n){function t(i,l=Ft){let o,h=tt.getTransfer(l);if(i===yt)return e.UNSIGNED_BYTE;if(i===Tr)return e.UNSIGNED_SHORT_4_4_4_4;if(i===xr)return e.UNSIGNED_SHORT_5_5_5_1;if(i===Xa)return e.UNSIGNED_INT_5_9_9_9_REV;if(i===Ya)return e.BYTE;if(i===qa)return e.SHORT;if(i===pn)return e.UNSIGNED_SHORT;if(i===pr)return e.INT;if(i===Jt)return e.UNSIGNED_INT;if(i===Dt)return e.FLOAT;if(i===_n)return e.HALF_FLOAT;if(i===Ka)return e.ALPHA;if(i===$a)return e.RGB;if(i===Tt)return e.RGBA;if(i===Qn)return e.DEPTH_COMPONENT;if(i===un)return e.DEPTH_STENCIL;if(i===Za)return e.RED;if(i===Ar)return e.RED_INTEGER;if(i===Qa)return e.RG;if(i===Rr)return e.RG_INTEGER;if(i===Cr)return e.RGBA_INTEGER;if(i===Tn||i===xn||i===An||i===Rn)if(h===Ye)if(o=n.get("WEBGL_compressed_texture_s3tc_srgb"),o!==null){if(i===Tn)return o.COMPRESSED_SRGB_S3TC_DXT1_EXT;if(i===xn)return o.COMPRESSED_SRGB_ALPHA_S3TC_DXT1_EXT;if(i===An)return o.COMPRESSED_SRGB_ALPHA_S3TC_DXT3_EXT;if(i===Rn)return o.COMPRESSED_SRGB_ALPHA_S3TC_DXT5_EXT}else return null;else if(o=n.get("WEBGL_compressed_texture_s3tc"),o!==null){if(i===Tn)return o.COMPRESSED_RGB_S3TC_DXT1_EXT;if(i===xn)return o.COMPRESSED_RGBA_S3TC_DXT1_EXT;if(i===An)return o.COMPRESSED_RGBA_S3TC_DXT3_EXT;if(i===Rn)return o.COMPRESSED_RGBA_S3TC_DXT5_EXT}else return null;if(i===pi||i===hi||i===mi||i===_i)if(o=n.get("WEBGL_compressed_texture_pvrtc"),o!==null){if(i===pi)return o.COMPRESSED_RGB_PVRTC_4BPPV1_IMG;if(i===hi)return o.COMPRESSED_RGB_PVRTC_2BPPV1_IMG;if(i===mi)return o.COMPRESSED_RGBA_PVRTC_4BPPV1_IMG;if(i===_i)return o.COMPRESSED_RGBA_PVRTC_2BPPV1_IMG}else return null;if(i===vi||i===gi||i===Si)if(o=n.get("WEBGL_compressed_texture_etc"),o!==null){if(i===vi||i===gi)return h===Ye?o.COMPRESSED_SRGB8_ETC2:o.COMPRESSED_RGB8_ETC2;if(i===Si)return h===Ye?o.COMPRESSED_SRGB8_ALPHA8_ETC2_EAC:o.COMPRESSED_RGBA8_ETC2_EAC}else return null;if(i===Ei||i===Mi||i===Ti||i===xi||i===Ai||i===Ri||i===Ci||i===bi||i===Pi||i===Li||i===Ui||i===Di||i===wi||i===Ii)if(o=n.get("WEBGL_compressed_texture_astc"),o!==null){if(i===Ei)return h===Ye?o.COMPRESSED_SRGB8_ALPHA8_ASTC_4x4_KHR:o.COMPRESSED_RGBA_ASTC_4x4_KHR;if(i===Mi)return h===Ye?o.COMPRESSED_SRGB8_ALPHA8_ASTC_5x4_KHR:o.COMPRESSED_RGBA_ASTC_5x4_KHR;if(i===Ti)return h===Ye?o.COMPRESSED_SRGB8_ALPHA8_ASTC_5x5_KHR:o.COMPRESSED_RGBA_ASTC_5x5_KHR;if(i===xi)return h===Ye?o.COMPRESSED_SRGB8_ALPHA8_ASTC_6x5_KHR:o.COMPRESSED_RGBA_ASTC_6x5_KHR;if(i===Ai)return h===Ye?o.COMPRESSED_SRGB8_ALPHA8_ASTC_6x6_KHR:o.COMPRESSED_RGBA_ASTC_6x6_KHR;if(i===Ri)return h===Ye?o.COMPRESSED_SRGB8_ALPHA8_ASTC_8x5_KHR:o.COMPRESSED_RGBA_ASTC_8x5_KHR;if(i===Ci)return h===Ye?o.COMPRESSED_SRGB8_ALPHA8_ASTC_8x6_KHR:o.COMPRESSED_RGBA_ASTC_8x6_KHR;if(i===bi)return h===Ye?o.COMPRESSED_SRGB8_ALPHA8_ASTC_8x8_KHR:o.COMPRESSED_RGBA_ASTC_8x8_KHR;if(i===Pi)return h===Ye?o.COMPRESSED_SRGB8_ALPHA8_ASTC_10x5_KHR:o.COMPRESSED_RGBA_ASTC_10x5_KHR;if(i===Li)return h===Ye?o.COMPRESSED_SRGB8_ALPHA8_ASTC_10x6_KHR:o.COMPRESSED_RGBA_ASTC_10x6_KHR;if(i===Ui)return h===Ye?o.COMPRESSED_SRGB8_ALPHA8_ASTC_10x8_KHR:o.COMPRESSED_RGBA_ASTC_10x8_KHR;if(i===Di)return h===Ye?o.COMPRESSED_SRGB8_ALPHA8_ASTC_10x10_KHR:o.COMPRESSED_RGBA_ASTC_10x10_KHR;if(i===wi)return h===Ye?o.COMPRESSED_SRGB8_ALPHA8_ASTC_12x10_KHR:o.COMPRESSED_RGBA_ASTC_12x10_KHR;if(i===Ii)return h===Ye?o.COMPRESSED_SRGB8_ALPHA8_ASTC_12x12_KHR:o.COMPRESSED_RGBA_ASTC_12x12_KHR}else return null;if(i===Cn||i===yi||i===Ni)if(o=n.get("EXT_texture_compression_bptc"),o!==null){if(i===Cn)return h===Ye?o.COMPRESSED_SRGB_ALPHA_BPTC_UNORM_EXT:o.COMPRESSED_RGBA_BPTC_UNORM_EXT;if(i===yi)return o.COMPRESSED_RGB_BPTC_SIGNED_FLOAT_EXT;if(i===Ni)return o.COMPRESSED_RGB_BPTC_UNSIGNED_FLOAT_EXT}else return null;if(i===Ja||i===Oi||i===Fi||i===Bi)if(o=n.get("EXT_texture_compression_rgtc"),o!==null){if(i===Cn)return o.COMPRESSED_RED_RGTC1_EXT;if(i===Oi)return o.COMPRESSED_SIGNED_RED_RGTC1_EXT;if(i===Fi)return o.COMPRESSED_RED_GREEN_RGTC2_EXT;if(i===Bi)return o.COMPRESSED_SIGNED_RED_GREEN_RGTC2_EXT}else return null;return i===jt?e.UNSIGNED_INT_24_8:e[i]!==void 0?e[i]:null}return{convert:t}}var yf=`
void main() {

	gl_Position = vec4( position, 1.0 );

}`,Nf=`
uniform sampler2DArray depthColor;
uniform float depthWidth;
uniform float depthHeight;

void main() {

	vec2 coord = vec2( gl_FragCoord.x / depthWidth, gl_FragCoord.y / depthHeight );

	if ( coord.x >= 1.0 ) {

		gl_FragDepth = texture( depthColor, vec3( coord.x - 1.0, coord.y, 1 ) ).r;

	} else {

		gl_FragDepth = texture( depthColor, vec3( coord.x, coord.y, 0 ) ).r;

	}

}`,$n=class{constructor(){this.texture=null,this.mesh=null,this.depthNear=0,this.depthFar=0}init(n,t,i){if(this.texture===null){let l=new gr,o=n.properties.get(l);o.__webglTexture=t.texture,(t.depthNear!==i.depthNear||t.depthFar!==i.depthFar)&&(this.depthNear=t.depthNear,this.depthFar=t.depthFar),this.texture=l}}getMesh(n){if(this.texture!==null&&this.mesh===null){let t=n.cameras[0].viewport,i=new It({vertexShader:yf,fragmentShader:Nf,uniforms:{depthColor:{value:this.texture},depthWidth:{value:t.z},depthHeight:{value:t.w}}});this.mesh=new xt(new dr(20,20),i)}return this.mesh}reset(){this.texture=null,this.mesh=null}getDepthTexture(){return this.texture}},Zn=class extends ja{constructor(n,t){super();let i=this,l=null,o=1,h=null,u="local-floor",C=1,M=null,D=null,T=null,g=null,A=null,O=null,L=new $n,c=t.getContextAttributes(),r=null,U=null,x=[],_=[],H=new ft,P=null,y=new sn;y.viewport=new ct;let G=new sn;G.viewport=new ct;let p=[y,G],f=new eo,R=null,q=null;this.cameraAutoUpdate=!0,this.enabled=!1,this.isPresenting=!1,this.getController=function(z){let J=x[z];return J===void 0&&(J=new bn,x[z]=J),J.getTargetRaySpace()},this.getControllerGrip=function(z){let J=x[z];return J===void 0&&(J=new bn,x[z]=J),J.getGripSpace()},this.getHand=function(z){let J=x[z];return J===void 0&&(J=new bn,x[z]=J),J.getHandSpace()};function V(z){let J=_.indexOf(z.inputSource);if(J===-1)return;let de=x[J];de!==void 0&&(de.update(z.inputSource,z.frame,M||h),de.dispatchEvent({type:z.type,data:z.inputSource}))}function Y(){l.removeEventListener("select",V),l.removeEventListener("selectstart",V),l.removeEventListener("selectend",V),l.removeEventListener("squeeze",V),l.removeEventListener("squeezestart",V),l.removeEventListener("squeezeend",V),l.removeEventListener("end",Y),l.removeEventListener("inputsourceschange",Q);for(let z=0;z<x.length;z++){let J=_[z];J!==null&&(_[z]=null,x[z].disconnect(J))}R=null,q=null,L.reset(),n.setRenderTarget(r),A=null,g=null,T=null,l=null,U=null,Ze.stop(),i.isPresenting=!1,n.setPixelRatio(P),n.setSize(H.width,H.height,!1),i.dispatchEvent({type:"sessionend"})}this.setFramebufferScaleFactor=function(z){o=z,i.isPresenting===!0&&console.warn("THREE.WebXRManager: Cannot change framebuffer scale while presenting.")},this.setReferenceSpaceType=function(z){u=z,i.isPresenting===!0&&console.warn("THREE.WebXRManager: Cannot change reference space type while presenting.")},this.getReferenceSpace=function(){return M||h},this.setReferenceSpace=function(z){M=z},this.getBaseLayer=function(){return g!==null?g:A},this.getBinding=function(){return T},this.getFrame=function(){return O},this.getSession=function(){return l},this.setSession=async function(z){if(l=z,l!==null){if(r=n.getRenderTarget(),l.addEventListener("select",V),l.addEventListener("selectstart",V),l.addEventListener("selectend",V),l.addEventListener("squeeze",V),l.addEventListener("squeezestart",V),l.addEventListener("squeezeend",V),l.addEventListener("end",Y),l.addEventListener("inputsourceschange",Q),c.xrCompatible!==!0&&await t.makeXRCompatible(),P=n.getPixelRatio(),n.getSize(H),typeof XRWebGLBinding<"u"&&"createProjectionLayer"in XRWebGLBinding.prototype){let de=null,ne=null,ge=null;c.depth&&(ge=c.stencil?t.DEPTH24_STENCIL8:t.DEPTH_COMPONENT24,de=c.stencil?un:Qn,ne=c.stencil?jt:Jt);let Be={colorFormat:t.RGBA8,depthFormat:ge,scaleFactor:o};T=new XRWebGLBinding(l,t),g=T.createProjectionLayer(Be),l.updateRenderState({layers:[g]}),n.setPixelRatio(1),n.setSize(g.textureWidth,g.textureHeight,!1),U=new zt(g.textureWidth,g.textureHeight,{format:Tt,type:yt,depthTexture:new vr(g.textureWidth,g.textureHeight,ne,void 0,void 0,void 0,void 0,void 0,void 0,de),stencilBuffer:c.stencil,colorSpace:n.outputColorSpace,samples:c.antialias?4:0,resolveDepthBuffer:g.ignoreDepthValues===!1,resolveStencilBuffer:g.ignoreDepthValues===!1})}else{let de={antialias:c.antialias,alpha:!0,depth:c.depth,stencil:c.stencil,framebufferScaleFactor:o};A=new XRWebGLLayer(l,t,de),l.updateRenderState({baseLayer:A}),n.setPixelRatio(1),n.setSize(A.framebufferWidth,A.framebufferHeight,!1),U=new zt(A.framebufferWidth,A.framebufferHeight,{format:Tt,type:yt,colorSpace:n.outputColorSpace,stencilBuffer:c.stencil,resolveDepthBuffer:A.ignoreDepthValues===!1,resolveStencilBuffer:A.ignoreDepthValues===!1})}U.isXRRenderTarget=!0,this.setFoveation(C),M=null,h=await l.requestReferenceSpace(u),Ze.setContext(l),Ze.start(),i.isPresenting=!0,i.dispatchEvent({type:"sessionstart"})}},this.getEnvironmentBlendMode=function(){if(l!==null)return l.environmentBlendMode},this.getDepthTexture=function(){return L.getDepthTexture()};function Q(z){for(let J=0;J<z.removed.length;J++){let de=z.removed[J],ne=_.indexOf(de);ne>=0&&(_[ne]=null,x[ne].disconnect(de))}for(let J=0;J<z.added.length;J++){let de=z.added[J],ne=_.indexOf(de);if(ne===-1){for(let Be=0;Be<x.length;Be++)if(Be>=_.length){_.push(de),ne=Be;break}else if(_[Be]===null){_[Be]=de,ne=Be;break}if(ne===-1)break}let ge=x[ne];ge&&ge.connect(de)}}let W=new ze,j=new ze;function F(z,J,de){W.setFromMatrixPosition(J.matrixWorld),j.setFromMatrixPosition(de.matrixWorld);let ne=W.distanceTo(j),ge=J.projectionMatrix.elements,Be=de.projectionMatrix.elements,xe=ge[14]/(ge[10]-1),je=ge[14]/(ge[10]+1),$e=(ge[9]+1)/ge[5],De=(ge[9]-1)/ge[5],m=(ge[8]-1)/ge[0],ut=(Be[8]+1)/Be[0],ye=xe*m,we=xe*ut,me=ne/(-m+ut),Xe=me*-m;if(J.matrixWorld.decompose(z.position,z.quaternion,z.scale),z.translateX(Xe),z.translateZ(me),z.matrixWorld.compose(z.position,z.quaternion,z.scale),z.matrixWorldInverse.copy(z.matrixWorld).invert(),ge[10]===-1)z.projectionMatrix.copy(J.projectionMatrix),z.projectionMatrixInverse.copy(J.projectionMatrixInverse);else{let pe=xe+me,d=je+me,a=ye-Xe,b=we+(ne-Xe),k=$e*je/d*pe,K=De*je/d*pe;z.projectionMatrix.makePerspective(a,b,k,K,pe,d),z.projectionMatrixInverse.copy(z.projectionMatrix).invert()}}function he(z,J){J===null?z.matrixWorld.copy(z.matrix):z.matrixWorld.multiplyMatrices(J.matrixWorld,z.matrix),z.matrixWorldInverse.copy(z.matrixWorld).invert()}this.updateCamera=function(z){if(l===null)return;let J=z.near,de=z.far;L.texture!==null&&(L.depthNear>0&&(J=L.depthNear),L.depthFar>0&&(de=L.depthFar)),f.near=G.near=y.near=J,f.far=G.far=y.far=de,(R!==f.near||q!==f.far)&&(l.updateRenderState({depthNear:f.near,depthFar:f.far}),R=f.near,q=f.far),y.layers.mask=z.layers.mask|2,G.layers.mask=z.layers.mask|4,f.layers.mask=y.layers.mask|G.layers.mask;let ne=z.parent,ge=f.cameras;he(f,ne);for(let Be=0;Be<ge.length;Be++)he(ge[Be],ne);ge.length===2?F(f,y,G):f.projectionMatrix.copy(y.projectionMatrix),Ee(z,f,ne)};function Ee(z,J,de){de===null?z.matrix.copy(J.matrixWorld):(z.matrix.copy(de.matrixWorld),z.matrix.invert(),z.matrix.multiply(J.matrixWorld)),z.matrix.decompose(z.position,z.quaternion,z.scale),z.updateMatrixWorld(!0),z.projectionMatrix.copy(J.projectionMatrix),z.projectionMatrixInverse.copy(J.projectionMatrixInverse),z.isPerspectiveCamera&&(z.fov=to*2*Math.atan(1/z.projectionMatrix.elements[5]),z.zoom=1)}this.getCamera=function(){return f},this.getFoveation=function(){if(!(g===null&&A===null))return C},this.setFoveation=function(z){C=z,g!==null&&(g.fixedFoveation=z),A!==null&&A.fixedFoveation!==void 0&&(A.fixedFoveation=z)},this.hasDepthSensing=function(){return L.texture!==null},this.getDepthSensingMesh=function(){return L.getMesh(f)};let Ue=null;function Ge(z,J){if(D=J.getViewerPose(M||h),O=J,D!==null){let de=D.views;A!==null&&(n.setRenderTargetFramebuffer(U,A.framebuffer),n.setRenderTarget(U));let ne=!1;de.length!==f.cameras.length&&(f.cameras.length=0,ne=!0);for(let xe=0;xe<de.length;xe++){let je=de[xe],$e=null;if(A!==null)$e=A.getViewport(je);else{let m=T.getViewSubImage(g,je);$e=m.viewport,xe===0&&(n.setRenderTargetTextures(U,m.colorTexture,m.depthStencilTexture),n.setRenderTarget(U))}let De=p[xe];De===void 0&&(De=new sn,De.layers.enable(xe),De.viewport=new ct,p[xe]=De),De.matrix.fromArray(je.transform.matrix),De.matrix.decompose(De.position,De.quaternion,De.scale),De.projectionMatrix.fromArray(je.projectionMatrix),De.projectionMatrixInverse.copy(De.projectionMatrix).invert(),De.viewport.set($e.x,$e.y,$e.width,$e.height),xe===0&&(f.matrix.copy(De.matrix),f.matrix.decompose(f.position,f.quaternion,f.scale)),ne===!0&&f.cameras.push(De)}let ge=l.enabledFeatures;if(ge&&ge.includes("depth-sensing")&&l.depthUsage=="gpu-optimized"&&T){let xe=T.getDepthInformation(de[0]);xe&&xe.isValid&&xe.texture&&L.init(n,xe,l.renderState)}}for(let de=0;de<x.length;de++){let ne=_[de],ge=x[de];ne!==null&&ge!==void 0&&ge.update(ne,J,M||h)}Ue&&Ue(z,J),J.detectedPlanes&&i.dispatchEvent({type:"planesdetected",data:J}),O=null}let Ze=new br;Ze.setAnimationLoop(Ge),this.setAnimationLoop=function(z){Ue=z},this.dispose=function(){}}},Pt=new fr,Of=new Vt;function Ff(e,n){function t(c,r){c.matrixAutoUpdate===!0&&c.updateMatrix(),r.value.copy(c.matrix)}function i(c,r){r.color.getRGB(c.fogColor.value,ur(e)),r.isFog?(c.fogNear.value=r.near,c.fogFar.value=r.far):r.isFogExp2&&(c.fogDensity.value=r.density)}function l(c,r,U,x,_){r.isMeshBasicMaterial||r.isMeshLambertMaterial?o(c,r):r.isMeshToonMaterial?(o(c,r),T(c,r)):r.isMeshPhongMaterial?(o(c,r),D(c,r)):r.isMeshStandardMaterial?(o(c,r),g(c,r),r.isMeshPhysicalMaterial&&A(c,r,_)):r.isMeshMatcapMaterial?(o(c,r),O(c,r)):r.isMeshDepthMaterial?o(c,r):r.isMeshDistanceMaterial?(o(c,r),L(c,r)):r.isMeshNormalMaterial?o(c,r):r.isLineBasicMaterial?(h(c,r),r.isLineDashedMaterial&&u(c,r)):r.isPointsMaterial?C(c,r,U,x):r.isSpriteMaterial?M(c,r):r.isShadowMaterial?(c.color.value.copy(r.color),c.opacity.value=r.opacity):r.isShaderMaterial&&(r.uniformsNeedUpdate=!1)}function o(c,r){c.opacity.value=r.opacity,r.color&&c.diffuse.value.copy(r.color),r.emissive&&c.emissive.value.copy(r.emissive).multiplyScalar(r.emissiveIntensity),r.map&&(c.map.value=r.map,t(r.map,c.mapTransform)),r.alphaMap&&(c.alphaMap.value=r.alphaMap,t(r.alphaMap,c.alphaMapTransform)),r.bumpMap&&(c.bumpMap.value=r.bumpMap,t(r.bumpMap,c.bumpMapTransform),c.bumpScale.value=r.bumpScale,r.side===mt&&(c.bumpScale.value*=-1)),r.normalMap&&(c.normalMap.value=r.normalMap,t(r.normalMap,c.normalMapTransform),c.normalScale.value.copy(r.normalScale),r.side===mt&&c.normalScale.value.negate()),r.displacementMap&&(c.displacementMap.value=r.displacementMap,t(r.displacementMap,c.displacementMapTransform),c.displacementScale.value=r.displacementScale,c.displacementBias.value=r.displacementBias),r.emissiveMap&&(c.emissiveMap.value=r.emissiveMap,t(r.emissiveMap,c.emissiveMapTransform)),r.specularMap&&(c.specularMap.value=r.specularMap,t(r.specularMap,c.specularMapTransform)),r.alphaTest>0&&(c.alphaTest.value=r.alphaTest);let U=n.get(r),x=U.envMap,_=U.envMapRotation;x&&(c.envMap.value=x,Pt.copy(_),Pt.x*=-1,Pt.y*=-1,Pt.z*=-1,x.isCubeTexture&&x.isRenderTargetTexture===!1&&(Pt.y*=-1,Pt.z*=-1),c.envMapRotation.value.setFromMatrix4(Of.makeRotationFromEuler(Pt)),c.flipEnvMap.value=x.isCubeTexture&&x.isRenderTargetTexture===!1?-1:1,c.reflectivity.value=r.reflectivity,c.ior.value=r.ior,c.refractionRatio.value=r.refractionRatio),r.lightMap&&(c.lightMap.value=r.lightMap,c.lightMapIntensity.value=r.lightMapIntensity,t(r.lightMap,c.lightMapTransform)),r.aoMap&&(c.aoMap.value=r.aoMap,c.aoMapIntensity.value=r.aoMapIntensity,t(r.aoMap,c.aoMapTransform))}function h(c,r){c.diffuse.value.copy(r.color),c.opacity.value=r.opacity,r.map&&(c.map.value=r.map,t(r.map,c.mapTransform))}function u(c,r){c.dashSize.value=r.dashSize,c.totalSize.value=r.dashSize+r.gapSize,c.scale.value=r.scale}function C(c,r,U,x){c.diffuse.value.copy(r.color),c.opacity.value=r.opacity,c.size.value=r.size*U,c.scale.value=x*.5,r.map&&(c.map.value=r.map,t(r.map,c.uvTransform)),r.alphaMap&&(c.alphaMap.value=r.alphaMap,t(r.alphaMap,c.alphaMapTransform)),r.alphaTest>0&&(c.alphaTest.value=r.alphaTest)}function M(c,r){c.diffuse.value.copy(r.color),c.opacity.value=r.opacity,c.rotation.value=r.rotation,r.map&&(c.map.value=r.map,t(r.map,c.mapTransform)),r.alphaMap&&(c.alphaMap.value=r.alphaMap,t(r.alphaMap,c.alphaMapTransform)),r.alphaTest>0&&(c.alphaTest.value=r.alphaTest)}function D(c,r){c.specular.value.copy(r.specular),c.shininess.value=Math.max(r.shininess,1e-4)}function T(c,r){r.gradientMap&&(c.gradientMap.value=r.gradientMap)}function g(c,r){c.metalness.value=r.metalness,r.metalnessMap&&(c.metalnessMap.value=r.metalnessMap,t(r.metalnessMap,c.metalnessMapTransform)),c.roughness.value=r.roughness,r.roughnessMap&&(c.roughnessMap.value=r.roughnessMap,t(r.roughnessMap,c.roughnessMapTransform)),r.envMap&&(c.envMapIntensity.value=r.envMapIntensity)}function A(c,r,U){c.ior.value=r.ior,r.sheen>0&&(c.sheenColor.value.copy(r.sheenColor).multiplyScalar(r.sheen),c.sheenRoughness.value=r.sheenRoughness,r.sheenColorMap&&(c.sheenColorMap.value=r.sheenColorMap,t(r.sheenColorMap,c.sheenColorMapTransform)),r.sheenRoughnessMap&&(c.sheenRoughnessMap.value=r.sheenRoughnessMap,t(r.sheenRoughnessMap,c.sheenRoughnessMapTransform))),r.clearcoat>0&&(c.clearcoat.value=r.clearcoat,c.clearcoatRoughness.value=r.clearcoatRoughness,r.clearcoatMap&&(c.clearcoatMap.value=r.clearcoatMap,t(r.clearcoatMap,c.clearcoatMapTransform)),r.clearcoatRoughnessMap&&(c.clearcoatRoughnessMap.value=r.clearcoatRoughnessMap,t(r.clearcoatRoughnessMap,c.clearcoatRoughnessMapTransform)),r.clearcoatNormalMap&&(c.clearcoatNormalMap.value=r.clearcoatNormalMap,t(r.clearcoatNormalMap,c.clearcoatNormalMapTransform),c.clearcoatNormalScale.value.copy(r.clearcoatNormalScale),r.side===mt&&c.clearcoatNormalScale.value.negate())),r.dispersion>0&&(c.dispersion.value=r.dispersion),r.iridescence>0&&(c.iridescence.value=r.iridescence,c.iridescenceIOR.value=r.iridescenceIOR,c.iridescenceThicknessMinimum.value=r.iridescenceThicknessRange[0],c.iridescenceThicknessMaximum.value=r.iridescenceThicknessRange[1],r.iridescenceMap&&(c.iridescenceMap.value=r.iridescenceMap,t(r.iridescenceMap,c.iridescenceMapTransform)),r.iridescenceThicknessMap&&(c.iridescenceThicknessMap.value=r.iridescenceThicknessMap,t(r.iridescenceThicknessMap,c.iridescenceThicknessMapTransform))),r.transmission>0&&(c.transmission.value=r.transmission,c.transmissionSamplerMap.value=U.texture,c.transmissionSamplerSize.value.set(U.width,U.height),r.transmissionMap&&(c.transmissionMap.value=r.transmissionMap,t(r.transmissionMap,c.transmissionMapTransform)),c.thickness.value=r.thickness,r.thicknessMap&&(c.thicknessMap.value=r.thicknessMap,t(r.thicknessMap,c.thicknessMapTransform)),c.attenuationDistance.value=r.attenuationDistance,c.attenuationColor.value.copy(r.attenuationColor)),r.anisotropy>0&&(c.anisotropyVector.value.set(r.anisotropy*Math.cos(r.anisotropyRotation),r.anisotropy*Math.sin(r.anisotropyRotation)),r.anisotropyMap&&(c.anisotropyMap.value=r.anisotropyMap,t(r.anisotropyMap,c.anisotropyMapTransform))),c.specularIntensity.value=r.specularIntensity,c.specularColor.value.copy(r.specularColor),r.specularColorMap&&(c.specularColorMap.value=r.specularColorMap,t(r.specularColorMap,c.specularColorMapTransform)),r.specularIntensityMap&&(c.specularIntensityMap.value=r.specularIntensityMap,t(r.specularIntensityMap,c.specularIntensityMapTransform))}function O(c,r){r.matcap&&(c.matcap.value=r.matcap)}function L(c,r){let U=n.get(r).light;c.referencePosition.value.setFromMatrixPosition(U.matrixWorld),c.nearDistance.value=U.shadow.camera.near,c.farDistance.value=U.shadow.camera.far}return{refreshFogUniforms:i,refreshMaterialUniforms:l}}function Bf(e,n,t,i){let l={},o={},h=[],u=e.getParameter(e.MAX_UNIFORM_BUFFER_BINDINGS);function C(U,x){let _=x.program;i.uniformBlockBinding(U,_)}function M(U,x){let _=l[U.id];_===void 0&&(O(U),_=D(U),l[U.id]=_,U.addEventListener("dispose",c));let H=x.program;i.updateUBOMapping(U,H);let P=n.render.frame;o[U.id]!==P&&(g(U),o[U.id]=P)}function D(U){let x=T();U.__bindingPointIndex=x;let _=e.createBuffer(),H=U.__size,P=U.usage;return e.bindBuffer(e.UNIFORM_BUFFER,_),e.bufferData(e.UNIFORM_BUFFER,H,P),e.bindBuffer(e.UNIFORM_BUFFER,null),e.bindBufferBase(e.UNIFORM_BUFFER,x,_),_}function T(){for(let U=0;U<u;U++)if(h.indexOf(U)===-1)return h.push(U),U;return console.error("THREE.WebGLRenderer: Maximum number of simultaneously usable uniforms groups reached."),0}function g(U){let x=l[U.id],_=U.uniforms,H=U.__cache;e.bindBuffer(e.UNIFORM_BUFFER,x);for(let P=0,y=_.length;P<y;P++){let G=Array.isArray(_[P])?_[P]:[_[P]];for(let p=0,f=G.length;p<f;p++){let R=G[p];if(A(R,P,p,H)===!0){let q=R.__offset,V=Array.isArray(R.value)?R.value:[R.value],Y=0;for(let Q=0;Q<V.length;Q++){let W=V[Q],j=L(W);typeof W=="number"||typeof W=="boolean"?(R.__data[0]=W,e.bufferSubData(e.UNIFORM_BUFFER,q+Y,R.__data)):W.isMatrix3?(R.__data[0]=W.elements[0],R.__data[1]=W.elements[1],R.__data[2]=W.elements[2],R.__data[3]=0,R.__data[4]=W.elements[3],R.__data[5]=W.elements[4],R.__data[6]=W.elements[5],R.__data[7]=0,R.__data[8]=W.elements[6],R.__data[9]=W.elements[7],R.__data[10]=W.elements[8],R.__data[11]=0):(W.toArray(R.__data,Y),Y+=j.storage/Float32Array.BYTES_PER_ELEMENT)}e.bufferSubData(e.UNIFORM_BUFFER,q,R.__data)}}}e.bindBuffer(e.UNIFORM_BUFFER,null)}function A(U,x,_,H){let P=U.value,y=x+"_"+_;if(H[y]===void 0)return typeof P=="number"||typeof P=="boolean"?H[y]=P:H[y]=P.clone(),!0;{let G=H[y];if(typeof P=="number"||typeof P=="boolean"){if(G!==P)return H[y]=P,!0}else if(G.equals(P)===!1)return G.copy(P),!0}return!1}function O(U){let x=U.uniforms,_=0,H=16;for(let y=0,G=x.length;y<G;y++){let p=Array.isArray(x[y])?x[y]:[x[y]];for(let f=0,R=p.length;f<R;f++){let q=p[f],V=Array.isArray(q.value)?q.value:[q.value];for(let Y=0,Q=V.length;Y<Q;Y++){let W=V[Y],j=L(W),F=_%H,he=F%j.boundary,Ee=F+he;_+=he,Ee!==0&&H-Ee<j.storage&&(_+=H-Ee),q.__data=new Float32Array(j.storage/Float32Array.BYTES_PER_ELEMENT),q.__offset=_,_+=j.storage}}}let P=_%H;return P>0&&(_+=H-P),U.__size=_,U.__cache={},this}function L(U){let x={boundary:0,storage:0};return typeof U=="number"||typeof U=="boolean"?(x.boundary=4,x.storage=4):U.isVector2?(x.boundary=8,x.storage=8):U.isVector3||U.isColor?(x.boundary=16,x.storage=12):U.isVector4?(x.boundary=16,x.storage=16):U.isMatrix3?(x.boundary=48,x.storage=48):U.isMatrix4?(x.boundary=64,x.storage=64):U.isTexture?console.warn("THREE.WebGLRenderer: Texture samplers can not be part of an uniforms group."):console.warn("THREE.WebGLRenderer: Unsupported uniform value type.",U),x}function c(U){let x=U.target;x.removeEventListener("dispose",c);let _=h.indexOf(x.__bindingPointIndex);h.splice(_,1),e.deleteBuffer(l[x.id]),delete l[x.id],delete o[x.id]}function r(){for(let U in l)e.deleteBuffer(l[U]);h=[],l={},o={}}return{bind:C,update:M,dispose:r}}var lr=class{constructor(n={}){let{canvas:t=no(),context:i=null,depth:l=!0,stencil:o=!1,alpha:h=!1,antialias:u=!1,premultipliedAlpha:C=!0,preserveDrawingBuffer:M=!1,powerPreference:D="default",failIfMajorPerformanceCaveat:T=!1,reverseDepthBuffer:g=!1}=n;this.isWebGLRenderer=!0;let A;if(i!==null){if(typeof WebGLRenderingContext<"u"&&i instanceof WebGLRenderingContext)throw new Error("THREE.WebGLRenderer: WebGL 1 is not supported since r163.");A=i.getContextAttributes().alpha}else A=h;let O=new Uint32Array(4),L=new Int32Array(4),c=null,r=null,U=[],x=[];this.domElement=t,this.debug={checkShaderErrors:!0,onShaderError:null},this.autoClear=!0,this.autoClearColor=!0,this.autoClearDepth=!0,this.autoClearStencil=!0,this.sortObjects=!0,this.clippingPlanes=[],this.localClippingEnabled=!1,this.toneMapping=At,this.toneMappingExposure=1,this.transmissionResolutionScale=1;let _=this,H=!1;this._outputColorSpace=io;let P=0,y=0,G=null,p=-1,f=null,R=new ct,q=new ct,V=null,Y=new Ke(0),Q=0,W=t.width,j=t.height,F=1,he=null,Ee=null,Ue=new ct(0,0,W,j),Ge=new ct(0,0,W,j),Ze=!1,z=new Mr,J=!1,de=!1,ne=new Vt,ge=new Vt,Be=new ze,xe=new ct,je={background:null,fog:null,environment:null,overrideMaterial:null,isScene:!0},$e=!1;function De(){return G===null?F:1}let m=i;function ut(s,S){return t.getContext(s,S)}try{let s={alpha:!0,depth:l,stencil:o,antialias:u,premultipliedAlpha:C,preserveDrawingBuffer:M,powerPreference:D,failIfMajorPerformanceCaveat:T};if("setAttribute"in t&&t.setAttribute("data-engine",`three.js r${ro}`),t.addEventListener("webglcontextlost",X,!1),t.addEventListener("webglcontextrestored",oe,!1),t.addEventListener("webglcontextcreationerror",ae,!1),m===null){let S="webgl2";if(m=ut(S,s),m===null)throw ut(S)?new Error("Error creating WebGL context with your selected attributes."):new Error("Error creating WebGL context.")}}catch(s){throw console.error("THREE.WebGLRenderer: "+s.message),s}let ye,we,me,Xe,pe,d,a,b,k,K,B,ue,ie,Se,Me,$,le,Te,Re,ce,Ie,Pe,We,v;function re(){ye=new tc(m),ye.init(),Pe=new If(m,ye),we=new Kl(m,ye,n,Pe),me=new Df(m,ye),we.reverseDepthBuffer&&g&&me.buffers.depth.setReversed(!0),Xe=new rc(m),pe=new gf,d=new wf(m,ye,me,pe,we,Pe,Xe),a=new Zl(_),b=new ec(_),k=new co(m),We=new Yl(m,k),K=new nc(m,k,Xe,We),B=new oc(m,K,k,Xe),Re=new ac(m,we,d),$=new $l(pe),ue=new vf(_,a,b,ye,we,We,$),ie=new Ff(_,pe),Se=new Ef,Me=new Cf(ye),Te=new Xl(_,a,b,me,B,A,C),le=new Lf(_,B,we),v=new Bf(m,Xe,we,me),ce=new ql(m,ye,Xe),Ie=new ic(m,ye,Xe),Xe.programs=ue.programs,_.capabilities=we,_.extensions=ye,_.properties=pe,_.renderLists=Se,_.shadowMap=le,_.state=me,_.info=Xe}re();let N=new Zn(_,m);this.xr=N,this.getContext=function(){return m},this.getContextAttributes=function(){return m.getContextAttributes()},this.forceContextLoss=function(){let s=ye.get("WEBGL_lose_context");s&&s.loseContext()},this.forceContextRestore=function(){let s=ye.get("WEBGL_lose_context");s&&s.restoreContext()},this.getPixelRatio=function(){return F},this.setPixelRatio=function(s){s!==void 0&&(F=s,this.setSize(W,j,!1))},this.getSize=function(s){return s.set(W,j)},this.setSize=function(s,S,w=!0){if(N.isPresenting){console.warn("THREE.WebGLRenderer: Can't change size while VR device is presenting.");return}W=s,j=S,t.width=Math.floor(s*F),t.height=Math.floor(S*F),w===!0&&(t.style.width=s+"px",t.style.height=S+"px"),this.setViewport(0,0,s,S)},this.getDrawingBufferSize=function(s){return s.set(W*F,j*F).floor()},this.setDrawingBufferSize=function(s,S,w){W=s,j=S,F=w,t.width=Math.floor(s*w),t.height=Math.floor(S*w),this.setViewport(0,0,s,S)},this.getCurrentViewport=function(s){return s.copy(R)},this.getViewport=function(s){return s.copy(Ue)},this.setViewport=function(s,S,w,I){s.isVector4?Ue.set(s.x,s.y,s.z,s.w):Ue.set(s,S,w,I),me.viewport(R.copy(Ue).multiplyScalar(F).round())},this.getScissor=function(s){return s.copy(Ge)},this.setScissor=function(s,S,w,I){s.isVector4?Ge.set(s.x,s.y,s.z,s.w):Ge.set(s,S,w,I),me.scissor(q.copy(Ge).multiplyScalar(F).round())},this.getScissorTest=function(){return Ze},this.setScissorTest=function(s){me.setScissorTest(Ze=s)},this.setOpaqueSort=function(s){he=s},this.setTransparentSort=function(s){Ee=s},this.getClearColor=function(s){return s.copy(Te.getClearColor())},this.setClearColor=function(){Te.setClearColor(...arguments)},this.getClearAlpha=function(){return Te.getClearAlpha()},this.setClearAlpha=function(){Te.setClearAlpha(...arguments)},this.clear=function(s=!0,S=!0,w=!0){let I=0;if(s){let E=!1;if(G!==null){let Z=G.texture.format;E=Z===Cr||Z===Rr||Z===Ar}if(E){let Z=G.texture.type,te=Z===yt||Z===Jt||Z===pn||Z===jt||Z===Tr||Z===xr,se=Te.getClearColor(),fe=Te.getClearAlpha(),Ce=se.r,Ae=se.g,_e=se.b;te?(O[0]=Ce,O[1]=Ae,O[2]=_e,O[3]=fe,m.clearBufferuiv(m.COLOR,0,O)):(L[0]=Ce,L[1]=Ae,L[2]=_e,L[3]=fe,m.clearBufferiv(m.COLOR,0,L))}else I|=m.COLOR_BUFFER_BIT}S&&(I|=m.DEPTH_BUFFER_BIT),w&&(I|=m.STENCIL_BUFFER_BIT,this.state.buffers.stencil.setMask(4294967295)),m.clear(I)},this.clearColor=function(){this.clear(!0,!1,!1)},this.clearDepth=function(){this.clear(!1,!0,!1)},this.clearStencil=function(){this.clear(!1,!1,!0)},this.dispose=function(){t.removeEventListener("webglcontextlost",X,!1),t.removeEventListener("webglcontextrestored",oe,!1),t.removeEventListener("webglcontextcreationerror",ae,!1),Te.dispose(),Se.dispose(),Me.dispose(),pe.dispose(),a.dispose(),b.dispose(),B.dispose(),We.dispose(),v.dispose(),ue.dispose(),N.dispose(),N.removeEventListener("sessionstart",jn),N.removeEventListener("sessionend",ei),Rt.stop()};function X(s){s.preventDefault(),console.log("THREE.WebGLRenderer: Context Lost."),H=!0}function oe(){console.log("THREE.WebGLRenderer: Context Restored."),H=!1;let s=Xe.autoReset,S=le.enabled,w=le.autoUpdate,I=le.needsUpdate,E=le.type;re(),Xe.autoReset=s,le.enabled=S,le.autoUpdate=w,le.needsUpdate=I,le.type=E}function ae(s){console.error("THREE.WebGLRenderer: A WebGL context could not be created. Reason: ",s.statusMessage)}function be(s){let S=s.target;S.removeEventListener("dispose",be),Qe(S)}function Qe(s){at(s),pe.remove(s)}function at(s){let S=pe.get(s).programs;S!==void 0&&(S.forEach(function(w){ue.releaseProgram(w)}),s.isShaderMaterial&&ue.releaseShaderCache(s))}this.renderBufferDirect=function(s,S,w,I,E,Z){S===null&&(S=je);let te=E.isMesh&&E.matrixWorld.determinant()<0,se=wr(s,S,w,I,E);me.setMaterial(I,te);let fe=w.index,Ce=1;if(I.wireframe===!0){if(fe=K.getWireframeAttribute(w),fe===void 0)return;Ce=2}let Ae=w.drawRange,_e=w.attributes.position,Ne=Ae.start*Ce,He=(Ae.start+Ae.count)*Ce;Z!==null&&(Ne=Math.max(Ne,Z.start*Ce),He=Math.min(He,(Z.start+Z.count)*Ce)),fe!==null?(Ne=Math.max(Ne,0),He=Math.min(He,fe.count)):_e!=null&&(Ne=Math.max(Ne,0),He=Math.min(He,_e.count));let et=He-Ne;if(et<0||et===1/0)return;We.setup(E,I,se,w,fe);let Je,Oe=ce;if(fe!==null&&(Je=k.get(fe),Oe=Ie,Oe.setIndex(Je)),E.isMesh)I.wireframe===!0?(me.setLineWidth(I.wireframeLinewidth*De()),Oe.setMode(m.LINES)):Oe.setMode(m.TRIANGLES);else if(E.isLine){let ve=I.linewidth;ve===void 0&&(ve=1),me.setLineWidth(ve*De()),E.isLineSegments?Oe.setMode(m.LINES):E.isLineLoop?Oe.setMode(m.LINE_LOOP):Oe.setMode(m.LINE_STRIP)}else E.isPoints?Oe.setMode(m.POINTS):E.isSprite&&Oe.setMode(m.TRIANGLES);if(E.isBatchedMesh)if(E._multiDrawInstances!==null)cn("THREE.WebGLRenderer: renderMultiDrawInstances has been deprecated and will be removed in r184. Append to renderMultiDraw arguments and use indirection."),Oe.renderMultiDrawInstances(E._multiDrawStarts,E._multiDrawCounts,E._multiDrawCount,E._multiDrawInstances);else if(ye.get("WEBGL_multi_draw"))Oe.renderMultiDraw(E._multiDrawStarts,E._multiDrawCounts,E._multiDrawCount);else{let ve=E._multiDrawStarts,rt=E._multiDrawCounts,Ve=E._multiDrawCount,vt=fe?k.get(fe).bytesPerElement:1,Nt=pe.get(I).currentProgram.getUniforms();for(let dt=0;dt<Ve;dt++)Nt.setValue(m,"_gl_DrawID",dt),Oe.render(ve[dt]/vt,rt[dt])}else if(E.isInstancedMesh)Oe.renderInstances(Ne,et,E.count);else if(w.isInstancedBufferGeometry){let ve=w._maxInstanceCount!==void 0?w._maxInstanceCount:1/0,rt=Math.min(w.instanceCount,ve);Oe.renderInstances(Ne,et,rt)}else Oe.render(Ne,et)};function ke(s,S,w){s.transparent===!0&&s.side===Mt&&s.forceSinglePass===!1?(s.side=mt,s.needsUpdate=!0,tn(s,S,w),s.side=Zt,s.needsUpdate=!0,tn(s,S,w),s.side=Mt):tn(s,S,w)}this.compile=function(s,S,w=null){w===null&&(w=s),r=Me.get(w),r.init(S),x.push(r),w.traverseVisible(function(E){E.isLight&&E.layers.test(S.layers)&&(r.pushLight(E),E.castShadow&&r.pushShadow(E))}),s!==w&&s.traverseVisible(function(E){E.isLight&&E.layers.test(S.layers)&&(r.pushLight(E),E.castShadow&&r.pushShadow(E))}),r.setupLights();let I=new Set;return s.traverse(function(E){if(!(E.isMesh||E.isPoints||E.isLine||E.isSprite))return;let Z=E.material;if(Z)if(Array.isArray(Z))for(let te=0;te<Z.length;te++){let se=Z[te];ke(se,w,E),I.add(se)}else ke(Z,w,E),I.add(Z)}),r=x.pop(),I},this.compileAsync=function(s,S,w=null){let I=this.compile(s,S,w);return new Promise(E=>{function Z(){if(I.forEach(function(te){pe.get(te).currentProgram.isReady()&&I.delete(te)}),I.size===0){E(s);return}setTimeout(Z,10)}ye.get("KHR_parallel_shader_compile")!==null?Z():setTimeout(Z,10)})};let _t=null;function St(s){_t&&_t(s)}function jn(){Rt.stop()}function ei(){Rt.start()}let Rt=new br;Rt.setAnimationLoop(St),typeof self<"u"&&Rt.setContext(self),this.setAnimationLoop=function(s){_t=s,N.setAnimationLoop(s),s===null?Rt.stop():Rt.start()},N.addEventListener("sessionstart",jn),N.addEventListener("sessionend",ei),this.render=function(s,S){if(S!==void 0&&S.isCamera!==!0){console.error("THREE.WebGLRenderer.render: camera is not an instance of THREE.Camera.");return}if(H===!0)return;if(s.matrixWorldAutoUpdate===!0&&s.updateMatrixWorld(),S.parent===null&&S.matrixWorldAutoUpdate===!0&&S.updateMatrixWorld(),N.enabled===!0&&N.isPresenting===!0&&(N.cameraAutoUpdate===!0&&N.updateCamera(S),S=N.getCamera()),s.isScene===!0&&s.onBeforeRender(_,s,S,G),r=Me.get(s,x.length),r.init(S),x.push(r),ge.multiplyMatrices(S.projectionMatrix,S.matrixWorldInverse),z.setFromProjectionMatrix(ge),de=this.localClippingEnabled,J=$.init(this.clippingPlanes,de),c=Se.get(s,U.length),c.init(),U.push(c),N.enabled===!0&&N.isPresenting===!0){let Z=_.xr.getDepthSensingMesh();Z!==null&&Sn(Z,S,-1/0,_.sortObjects)}Sn(s,S,0,_.sortObjects),c.finish(),_.sortObjects===!0&&c.sort(he,Ee),$e=N.enabled===!1||N.isPresenting===!1||N.hasDepthSensing()===!1,$e&&Te.addToRenderList(c,s),this.info.render.frame++,J===!0&&$.beginShadows();let w=r.state.shadowsArray;le.render(w,s,S),J===!0&&$.endShadows(),this.info.autoReset===!0&&this.info.reset();let I=c.opaque,E=c.transmissive;if(r.setupLights(),S.isArrayCamera){let Z=S.cameras;if(E.length>0)for(let te=0,se=Z.length;te<se;te++){let fe=Z[te];ni(I,E,s,fe)}$e&&Te.render(s);for(let te=0,se=Z.length;te<se;te++){let fe=Z[te];ti(c,s,fe,fe.viewport)}}else E.length>0&&ni(I,E,s,S),$e&&Te.render(s),ti(c,s,S);G!==null&&y===0&&(d.updateMultisampleRenderTarget(G),d.updateRenderTargetMipmap(G)),s.isScene===!0&&s.onAfterRender(_,s,S),We.resetDefaultState(),p=-1,f=null,x.pop(),x.length>0?(r=x[x.length-1],J===!0&&$.setGlobalState(_.clippingPlanes,r.state.camera)):r=null,U.pop(),U.length>0?c=U[U.length-1]:c=null};function Sn(s,S,w,I){if(s.visible===!1)return;if(s.layers.test(S.layers)){if(s.isGroup)w=s.renderOrder;else if(s.isLOD)s.autoUpdate===!0&&s.update(S);else if(s.isLight)r.pushLight(s),s.castShadow&&r.pushShadow(s);else if(s.isSprite){if(!s.frustumCulled||z.intersectsSprite(s)){I&&xe.setFromMatrixPosition(s.matrixWorld).applyMatrix4(ge);let te=B.update(s),se=s.material;se.visible&&c.push(s,te,se,w,xe.z,null)}}else if((s.isMesh||s.isLine||s.isPoints)&&(!s.frustumCulled||z.intersectsObject(s))){let te=B.update(s),se=s.material;if(I&&(s.boundingSphere!==void 0?(s.boundingSphere===null&&s.computeBoundingSphere(),xe.copy(s.boundingSphere.center)):(te.boundingSphere===null&&te.computeBoundingSphere(),xe.copy(te.boundingSphere.center)),xe.applyMatrix4(s.matrixWorld).applyMatrix4(ge)),Array.isArray(se)){let fe=te.groups;for(let Ce=0,Ae=fe.length;Ce<Ae;Ce++){let _e=fe[Ce],Ne=se[_e.materialIndex];Ne&&Ne.visible&&c.push(s,te,Ne,w,xe.z,_e)}}else se.visible&&c.push(s,te,se,w,xe.z,null)}}let Z=s.children;for(let te=0,se=Z.length;te<se;te++)Sn(Z[te],S,w,I)}function ti(s,S,w,I){let E=s.opaque,Z=s.transmissive,te=s.transparent;r.setupLightsView(w),J===!0&&$.setGlobalState(_.clippingPlanes,w),I&&me.viewport(R.copy(I)),E.length>0&&en(E,S,w),Z.length>0&&en(Z,S,w),te.length>0&&en(te,S,w),me.buffers.depth.setTest(!0),me.buffers.depth.setMask(!0),me.buffers.color.setMask(!0),me.setPolygonOffset(!1)}function ni(s,S,w,I){if((w.isScene===!0?w.overrideMaterial:null)!==null)return;r.state.transmissionRenderTarget[I.id]===void 0&&(r.state.transmissionRenderTarget[I.id]=new zt(1,1,{generateMipmaps:!0,type:ye.has("EXT_color_buffer_half_float")||ye.has("EXT_color_buffer_float")?_n:yt,minFilter:qt,samples:4,stencilBuffer:o,resolveDepthBuffer:!1,resolveStencilBuffer:!1,colorSpace:tt.workingColorSpace}));let Z=r.state.transmissionRenderTarget[I.id],te=I.viewport||R;Z.setSize(te.z*_.transmissionResolutionScale,te.w*_.transmissionResolutionScale);let se=_.getRenderTarget();_.setRenderTarget(Z),_.getClearColor(Y),Q=_.getClearAlpha(),Q<1&&_.setClearColor(16777215,.5),_.clear(),$e&&Te.render(w);let fe=_.toneMapping;_.toneMapping=At;let Ce=I.viewport;if(I.viewport!==void 0&&(I.viewport=void 0),r.setupLightsView(I),J===!0&&$.setGlobalState(_.clippingPlanes,I),en(s,w,I),d.updateMultisampleRenderTarget(Z),d.updateRenderTargetMipmap(Z),ye.has("WEBGL_multisampled_render_to_texture")===!1){let Ae=!1;for(let _e=0,Ne=S.length;_e<Ne;_e++){let He=S[_e],et=He.object,Je=He.geometry,Oe=He.material,ve=He.group;if(Oe.side===Mt&&et.layers.test(I.layers)){let rt=Oe.side;Oe.side=mt,Oe.needsUpdate=!0,ii(et,w,I,Je,Oe,ve),Oe.side=rt,Oe.needsUpdate=!0,Ae=!0}}Ae===!0&&(d.updateMultisampleRenderTarget(Z),d.updateRenderTargetMipmap(Z))}_.setRenderTarget(se),_.setClearColor(Y,Q),Ce!==void 0&&(I.viewport=Ce),_.toneMapping=fe}function en(s,S,w){let I=S.isScene===!0?S.overrideMaterial:null;for(let E=0,Z=s.length;E<Z;E++){let te=s[E],se=te.object,fe=te.geometry,Ce=te.group,Ae=te.material;Ae.allowOverride===!0&&I!==null&&(Ae=I),se.layers.test(w.layers)&&ii(se,S,w,fe,Ae,Ce)}}function ii(s,S,w,I,E,Z){s.onBeforeRender(_,S,w,I,E,Z),s.modelViewMatrix.multiplyMatrices(w.matrixWorldInverse,s.matrixWorld),s.normalMatrix.getNormalMatrix(s.modelViewMatrix),E.onBeforeRender(_,S,w,I,s,Z),E.transparent===!0&&E.side===Mt&&E.forceSinglePass===!1?(E.side=mt,E.needsUpdate=!0,_.renderBufferDirect(w,S,I,E,s,Z),E.side=Zt,E.needsUpdate=!0,_.renderBufferDirect(w,S,I,E,s,Z),E.side=Mt):_.renderBufferDirect(w,S,I,E,s,Z),s.onAfterRender(_,S,w,I,E,Z)}function tn(s,S,w){S.isScene!==!0&&(S=je);let I=pe.get(s),E=r.state.lights,Z=r.state.shadowsArray,te=E.state.version,se=ue.getParameters(s,E.state,Z,S,w),fe=ue.getProgramCacheKey(se),Ce=I.programs;I.environment=s.isMeshStandardMaterial?S.environment:null,I.fog=S.fog,I.envMap=(s.isMeshStandardMaterial?b:a).get(s.envMap||I.environment),I.envMapRotation=I.environment!==null&&s.envMap===null?S.environmentRotation:s.envMapRotation,Ce===void 0&&(s.addEventListener("dispose",be),Ce=new Map,I.programs=Ce);let Ae=Ce.get(fe);if(Ae!==void 0){if(I.currentProgram===Ae&&I.lightsStateVersion===te)return ai(s,se),Ae}else se.uniforms=ue.getUniforms(s),s.onBeforeCompile(se,_),Ae=ue.acquireProgram(se,fe),Ce.set(fe,Ae),I.uniforms=se.uniforms;let _e=I.uniforms;return(!s.isShaderMaterial&&!s.isRawShaderMaterial||s.clipping===!0)&&(_e.clippingPlanes=$.uniform),ai(s,se),I.needsLights=yr(s),I.lightsStateVersion=te,I.needsLights&&(_e.ambientLightColor.value=E.state.ambient,_e.lightProbe.value=E.state.probe,_e.directionalLights.value=E.state.directional,_e.directionalLightShadows.value=E.state.directionalShadow,_e.spotLights.value=E.state.spot,_e.spotLightShadows.value=E.state.spotShadow,_e.rectAreaLights.value=E.state.rectArea,_e.ltc_1.value=E.state.rectAreaLTC1,_e.ltc_2.value=E.state.rectAreaLTC2,_e.pointLights.value=E.state.point,_e.pointLightShadows.value=E.state.pointShadow,_e.hemisphereLights.value=E.state.hemi,_e.directionalShadowMap.value=E.state.directionalShadowMap,_e.directionalShadowMatrix.value=E.state.directionalShadowMatrix,_e.spotShadowMap.value=E.state.spotShadowMap,_e.spotLightMatrix.value=E.state.spotLightMatrix,_e.spotLightMap.value=E.state.spotLightMap,_e.pointShadowMap.value=E.state.pointShadowMap,_e.pointShadowMatrix.value=E.state.pointShadowMatrix),I.currentProgram=Ae,I.uniformsList=null,Ae}function ri(s){if(s.uniformsList===null){let S=s.currentProgram.getUniforms();s.uniformsList=Ht.seqWithValue(S.seq,s.uniforms)}return s.uniformsList}function ai(s,S){let w=pe.get(s);w.outputColorSpace=S.outputColorSpace,w.batching=S.batching,w.batchingColor=S.batchingColor,w.instancing=S.instancing,w.instancingColor=S.instancingColor,w.instancingMorph=S.instancingMorph,w.skinning=S.skinning,w.morphTargets=S.morphTargets,w.morphNormals=S.morphNormals,w.morphColors=S.morphColors,w.morphTargetsCount=S.morphTargetsCount,w.numClippingPlanes=S.numClippingPlanes,w.numIntersection=S.numClipIntersection,w.vertexAlphas=S.vertexAlphas,w.vertexTangents=S.vertexTangents,w.toneMapping=S.toneMapping}function wr(s,S,w,I,E){S.isScene!==!0&&(S=je),d.resetTextureUnits();let Z=S.fog,te=I.isMeshStandardMaterial?S.environment:null,se=G===null?_.outputColorSpace:G.isXRRenderTarget===!0?G.texture.colorSpace:vn,fe=(I.isMeshStandardMaterial?b:a).get(I.envMap||te),Ce=I.vertexColors===!0&&!!w.attributes.color&&w.attributes.color.itemSize===4,Ae=!!w.attributes.tangent&&(!!I.normalMap||I.anisotropy>0),_e=!!w.morphAttributes.position,Ne=!!w.morphAttributes.normal,He=!!w.morphAttributes.color,et=At;I.toneMapped&&(G===null||G.isXRRenderTarget===!0)&&(et=_.toneMapping);let Je=w.morphAttributes.position||w.morphAttributes.normal||w.morphAttributes.color,Oe=Je!==void 0?Je.length:0,ve=pe.get(I),rt=r.state.lights;if(J===!0&&(de===!0||s!==f)){let ot=s===f&&I.id===p;$.setState(I,s,ot)}let Ve=!1;I.version===ve.__version?(ve.needsLights&&ve.lightsStateVersion!==rt.state.version||ve.outputColorSpace!==se||E.isBatchedMesh&&ve.batching===!1||!E.isBatchedMesh&&ve.batching===!0||E.isBatchedMesh&&ve.batchingColor===!0&&E.colorTexture===null||E.isBatchedMesh&&ve.batchingColor===!1&&E.colorTexture!==null||E.isInstancedMesh&&ve.instancing===!1||!E.isInstancedMesh&&ve.instancing===!0||E.isSkinnedMesh&&ve.skinning===!1||!E.isSkinnedMesh&&ve.skinning===!0||E.isInstancedMesh&&ve.instancingColor===!0&&E.instanceColor===null||E.isInstancedMesh&&ve.instancingColor===!1&&E.instanceColor!==null||E.isInstancedMesh&&ve.instancingMorph===!0&&E.morphTexture===null||E.isInstancedMesh&&ve.instancingMorph===!1&&E.morphTexture!==null||ve.envMap!==fe||I.fog===!0&&ve.fog!==Z||ve.numClippingPlanes!==void 0&&(ve.numClippingPlanes!==$.numPlanes||ve.numIntersection!==$.numIntersection)||ve.vertexAlphas!==Ce||ve.vertexTangents!==Ae||ve.morphTargets!==_e||ve.morphNormals!==Ne||ve.morphColors!==He||ve.toneMapping!==et||ve.morphTargetsCount!==Oe)&&(Ve=!0):(Ve=!0,ve.__version=I.version);let vt=ve.currentProgram;Ve===!0&&(vt=tn(I,S,E));let Nt=!1,dt=!1,Xt=!1,qe=vt.getUniforms(),pt=ve.uniforms;if(me.useProgram(vt.program)&&(Nt=!0,dt=!0,Xt=!0),I.id!==p&&(p=I.id,dt=!0),Nt||f!==s){me.buffers.depth.getReversed()?(ne.copy(s.projectionMatrix),ao(ne),oo(ne),qe.setValue(m,"projectionMatrix",ne)):qe.setValue(m,"projectionMatrix",s.projectionMatrix),qe.setValue(m,"viewMatrix",s.matrixWorldInverse);let st=qe.map.cameraPosition;st!==void 0&&st.setValue(m,Be.setFromMatrixPosition(s.matrixWorld)),we.logarithmicDepthBuffer&&qe.setValue(m,"logDepthBufFC",2/(Math.log(s.far+1)/Math.LN2)),(I.isMeshPhongMaterial||I.isMeshToonMaterial||I.isMeshLambertMaterial||I.isMeshBasicMaterial||I.isMeshStandardMaterial||I.isShaderMaterial)&&qe.setValue(m,"isOrthographic",s.isOrthographicCamera===!0),f!==s&&(f=s,dt=!0,Xt=!0)}if(E.isSkinnedMesh){qe.setOptional(m,E,"bindMatrix"),qe.setOptional(m,E,"bindMatrixInverse");let ot=E.skeleton;ot&&(ot.boneTexture===null&&ot.computeBoneTexture(),qe.setValue(m,"boneTexture",ot.boneTexture,d))}E.isBatchedMesh&&(qe.setOptional(m,E,"batchingTexture"),qe.setValue(m,"batchingTexture",E._matricesTexture,d),qe.setOptional(m,E,"batchingIdTexture"),qe.setValue(m,"batchingIdTexture",E._indirectTexture,d),qe.setOptional(m,E,"batchingColorTexture"),E._colorsTexture!==null&&qe.setValue(m,"batchingColorTexture",E._colorsTexture,d));let ht=w.morphAttributes;if((ht.position!==void 0||ht.normal!==void 0||ht.color!==void 0)&&Re.update(E,w,vt),(dt||ve.receiveShadow!==E.receiveShadow)&&(ve.receiveShadow=E.receiveShadow,qe.setValue(m,"receiveShadow",E.receiveShadow)),I.isMeshGouraudMaterial&&I.envMap!==null&&(pt.envMap.value=fe,pt.flipEnvMap.value=fe.isCubeTexture&&fe.isRenderTargetTexture===!1?-1:1),I.isMeshStandardMaterial&&I.envMap===null&&S.environment!==null&&(pt.envMapIntensity.value=S.environmentIntensity),dt&&(qe.setValue(m,"toneMappingExposure",_.toneMappingExposure),ve.needsLights&&Ir(pt,Xt),Z&&I.fog===!0&&ie.refreshFogUniforms(pt,Z),ie.refreshMaterialUniforms(pt,I,F,j,r.state.transmissionRenderTarget[s.id]),Ht.upload(m,ri(ve),pt,d)),I.isShaderMaterial&&I.uniformsNeedUpdate===!0&&(Ht.upload(m,ri(ve),pt,d),I.uniformsNeedUpdate=!1),I.isSpriteMaterial&&qe.setValue(m,"center",E.center),qe.setValue(m,"modelViewMatrix",E.modelViewMatrix),qe.setValue(m,"normalMatrix",E.normalMatrix),qe.setValue(m,"modelMatrix",E.matrixWorld),I.isShaderMaterial||I.isRawShaderMaterial){let ot=I.uniformsGroups;for(let st=0,En=ot.length;st<En;st++){let Ct=ot[st];v.update(Ct,vt),v.bind(Ct,vt)}}return vt}function Ir(s,S){s.ambientLightColor.needsUpdate=S,s.lightProbe.needsUpdate=S,s.directionalLights.needsUpdate=S,s.directionalLightShadows.needsUpdate=S,s.pointLights.needsUpdate=S,s.pointLightShadows.needsUpdate=S,s.spotLights.needsUpdate=S,s.spotLightShadows.needsUpdate=S,s.rectAreaLights.needsUpdate=S,s.hemisphereLights.needsUpdate=S}function yr(s){return s.isMeshLambertMaterial||s.isMeshToonMaterial||s.isMeshPhongMaterial||s.isMeshStandardMaterial||s.isShadowMaterial||s.isShaderMaterial&&s.lights===!0}this.getActiveCubeFace=function(){return P},this.getActiveMipmapLevel=function(){return y},this.getRenderTarget=function(){return G},this.setRenderTargetTextures=function(s,S,w){let I=pe.get(s);I.__autoAllocateDepthBuffer=s.resolveDepthBuffer===!1,I.__autoAllocateDepthBuffer===!1&&(I.__useRenderToTexture=!1),pe.get(s.texture).__webglTexture=S,pe.get(s.depthTexture).__webglTexture=I.__autoAllocateDepthBuffer?void 0:w,I.__hasExternalTextures=!0},this.setRenderTargetFramebuffer=function(s,S){let w=pe.get(s);w.__webglFramebuffer=S,w.__useDefaultFramebuffer=S===void 0};let Nr=m.createFramebuffer();this.setRenderTarget=function(s,S=0,w=0){G=s,P=S,y=w;let I=!0,E=null,Z=!1,te=!1;if(s){let fe=pe.get(s);if(fe.__useDefaultFramebuffer!==void 0)me.bindFramebuffer(m.FRAMEBUFFER,null),I=!1;else if(fe.__webglFramebuffer===void 0)d.setupRenderTarget(s);else if(fe.__hasExternalTextures)d.rebindTextures(s,pe.get(s.texture).__webglTexture,pe.get(s.depthTexture).__webglTexture);else if(s.depthBuffer){let _e=s.depthTexture;if(fe.__boundDepthTexture!==_e){if(_e!==null&&pe.has(_e)&&(s.width!==_e.image.width||s.height!==_e.image.height))throw new Error("WebGLRenderTarget: Attached DepthTexture is initialized to the incorrect size.");d.setupDepthRenderbuffer(s)}}let Ce=s.texture;(Ce.isData3DTexture||Ce.isDataArrayTexture||Ce.isCompressedArrayTexture)&&(te=!0);let Ae=pe.get(s).__webglFramebuffer;s.isWebGLCubeRenderTarget?(Array.isArray(Ae[S])?E=Ae[S][w]:E=Ae[S],Z=!0):s.samples>0&&d.useMultisampledRTT(s)===!1?E=pe.get(s).__webglMultisampledFramebuffer:Array.isArray(Ae)?E=Ae[w]:E=Ae,R.copy(s.viewport),q.copy(s.scissor),V=s.scissorTest}else R.copy(Ue).multiplyScalar(F).floor(),q.copy(Ge).multiplyScalar(F).floor(),V=Ze;if(w!==0&&(E=Nr),me.bindFramebuffer(m.FRAMEBUFFER,E)&&I&&me.drawBuffers(s,E),me.viewport(R),me.scissor(q),me.setScissorTest(V),Z){let fe=pe.get(s.texture);m.framebufferTexture2D(m.FRAMEBUFFER,m.COLOR_ATTACHMENT0,m.TEXTURE_CUBE_MAP_POSITIVE_X+S,fe.__webglTexture,w)}else if(te){let fe=pe.get(s.texture),Ce=S;m.framebufferTextureLayer(m.FRAMEBUFFER,m.COLOR_ATTACHMENT0,fe.__webglTexture,w,Ce)}else if(s!==null&&w!==0){let fe=pe.get(s.texture);m.framebufferTexture2D(m.FRAMEBUFFER,m.COLOR_ATTACHMENT0,m.TEXTURE_2D,fe.__webglTexture,w)}p=-1},this.readRenderTargetPixels=function(s,S,w,I,E,Z,te){if(!(s&&s.isWebGLRenderTarget)){console.error("THREE.WebGLRenderer.readRenderTargetPixels: renderTarget is not THREE.WebGLRenderTarget.");return}let se=pe.get(s).__webglFramebuffer;if(s.isWebGLCubeRenderTarget&&te!==void 0&&(se=se[te]),se){me.bindFramebuffer(m.FRAMEBUFFER,se);try{let fe=s.texture,Ce=fe.format,Ae=fe.type;if(!we.textureFormatReadable(Ce)){console.error("THREE.WebGLRenderer.readRenderTargetPixels: renderTarget is not in RGBA or implementation defined format.");return}if(!we.textureTypeReadable(Ae)){console.error("THREE.WebGLRenderer.readRenderTargetPixels: renderTarget is not in UnsignedByteType or implementation defined type.");return}S>=0&&S<=s.width-I&&w>=0&&w<=s.height-E&&m.readPixels(S,w,I,E,Pe.convert(Ce),Pe.convert(Ae),Z)}finally{let fe=G!==null?pe.get(G).__webglFramebuffer:null;me.bindFramebuffer(m.FRAMEBUFFER,fe)}}},this.readRenderTargetPixelsAsync=async function(s,S,w,I,E,Z,te){if(!(s&&s.isWebGLRenderTarget))throw new Error("THREE.WebGLRenderer.readRenderTargetPixels: renderTarget is not THREE.WebGLRenderTarget.");let se=pe.get(s).__webglFramebuffer;if(s.isWebGLCubeRenderTarget&&te!==void 0&&(se=se[te]),se)if(S>=0&&S<=s.width-I&&w>=0&&w<=s.height-E){me.bindFramebuffer(m.FRAMEBUFFER,se);let fe=s.texture,Ce=fe.format,Ae=fe.type;if(!we.textureFormatReadable(Ce))throw new Error("THREE.WebGLRenderer.readRenderTargetPixelsAsync: renderTarget is not in RGBA or implementation defined format.");if(!we.textureTypeReadable(Ae))throw new Error("THREE.WebGLRenderer.readRenderTargetPixelsAsync: renderTarget is not in UnsignedByteType or implementation defined type.");let _e=m.createBuffer();m.bindBuffer(m.PIXEL_PACK_BUFFER,_e),m.bufferData(m.PIXEL_PACK_BUFFER,Z.byteLength,m.STREAM_READ),m.readPixels(S,w,I,E,Pe.convert(Ce),Pe.convert(Ae),0);let Ne=G!==null?pe.get(G).__webglFramebuffer:null;me.bindFramebuffer(m.FRAMEBUFFER,Ne);let He=m.fenceSync(m.SYNC_GPU_COMMANDS_COMPLETE,0);return m.flush(),await so(m,He,4),m.bindBuffer(m.PIXEL_PACK_BUFFER,_e),m.getBufferSubData(m.PIXEL_PACK_BUFFER,0,Z),m.deleteBuffer(_e),m.deleteSync(He),Z}else throw new Error("THREE.WebGLRenderer.readRenderTargetPixelsAsync: requested read bounds are out of range.")},this.copyFramebufferToTexture=function(s,S=null,w=0){let I=Math.pow(2,-w),E=Math.floor(s.image.width*I),Z=Math.floor(s.image.height*I),te=S!==null?S.x:0,se=S!==null?S.y:0;d.setTexture2D(s,0),m.copyTexSubImage2D(m.TEXTURE_2D,w,0,0,te,se,E,Z),me.unbindTexture()};let Or=m.createFramebuffer(),Fr=m.createFramebuffer();this.copyTextureToTexture=function(s,S,w=null,I=null,E=0,Z=null){Z===null&&(E!==0?(cn("WebGLRenderer: copyTextureToTexture function signature has changed to support src and dst mipmap levels."),Z=E,E=0):Z=0);let te,se,fe,Ce,Ae,_e,Ne,He,et,Je=s.isCompressedTexture?s.mipmaps[Z]:s.image;if(w!==null)te=w.max.x-w.min.x,se=w.max.y-w.min.y,fe=w.isBox3?w.max.z-w.min.z:1,Ce=w.min.x,Ae=w.min.y,_e=w.isBox3?w.min.z:0;else{let ht=Math.pow(2,-E);te=Math.floor(Je.width*ht),se=Math.floor(Je.height*ht),s.isDataArrayTexture?fe=Je.depth:s.isData3DTexture?fe=Math.floor(Je.depth*ht):fe=1,Ce=0,Ae=0,_e=0}I!==null?(Ne=I.x,He=I.y,et=I.z):(Ne=0,He=0,et=0);let Oe=Pe.convert(S.format),ve=Pe.convert(S.type),rt;S.isData3DTexture?(d.setTexture3D(S,0),rt=m.TEXTURE_3D):S.isDataArrayTexture||S.isCompressedArrayTexture?(d.setTexture2DArray(S,0),rt=m.TEXTURE_2D_ARRAY):(d.setTexture2D(S,0),rt=m.TEXTURE_2D),m.pixelStorei(m.UNPACK_FLIP_Y_WEBGL,S.flipY),m.pixelStorei(m.UNPACK_PREMULTIPLY_ALPHA_WEBGL,S.premultiplyAlpha),m.pixelStorei(m.UNPACK_ALIGNMENT,S.unpackAlignment);let Ve=m.getParameter(m.UNPACK_ROW_LENGTH),vt=m.getParameter(m.UNPACK_IMAGE_HEIGHT),Nt=m.getParameter(m.UNPACK_SKIP_PIXELS),dt=m.getParameter(m.UNPACK_SKIP_ROWS),Xt=m.getParameter(m.UNPACK_SKIP_IMAGES);m.pixelStorei(m.UNPACK_ROW_LENGTH,Je.width),m.pixelStorei(m.UNPACK_IMAGE_HEIGHT,Je.height),m.pixelStorei(m.UNPACK_SKIP_PIXELS,Ce),m.pixelStorei(m.UNPACK_SKIP_ROWS,Ae),m.pixelStorei(m.UNPACK_SKIP_IMAGES,_e);let qe=s.isDataArrayTexture||s.isData3DTexture,pt=S.isDataArrayTexture||S.isData3DTexture;if(s.isDepthTexture){let ht=pe.get(s),ot=pe.get(S),st=pe.get(ht.__renderTarget),En=pe.get(ot.__renderTarget);me.bindFramebuffer(m.READ_FRAMEBUFFER,st.__webglFramebuffer),me.bindFramebuffer(m.DRAW_FRAMEBUFFER,En.__webglFramebuffer);for(let Ct=0;Ct<fe;Ct++)qe&&(m.framebufferTextureLayer(m.READ_FRAMEBUFFER,m.COLOR_ATTACHMENT0,pe.get(s).__webglTexture,E,_e+Ct),m.framebufferTextureLayer(m.DRAW_FRAMEBUFFER,m.COLOR_ATTACHMENT0,pe.get(S).__webglTexture,Z,et+Ct)),m.blitFramebuffer(Ce,Ae,te,se,Ne,He,te,se,m.DEPTH_BUFFER_BIT,m.NEAREST);me.bindFramebuffer(m.READ_FRAMEBUFFER,null),me.bindFramebuffer(m.DRAW_FRAMEBUFFER,null)}else if(E!==0||s.isRenderTargetTexture||pe.has(s)){let ht=pe.get(s),ot=pe.get(S);me.bindFramebuffer(m.READ_FRAMEBUFFER,Or),me.bindFramebuffer(m.DRAW_FRAMEBUFFER,Fr);for(let st=0;st<fe;st++)qe?m.framebufferTextureLayer(m.READ_FRAMEBUFFER,m.COLOR_ATTACHMENT0,ht.__webglTexture,E,_e+st):m.framebufferTexture2D(m.READ_FRAMEBUFFER,m.COLOR_ATTACHMENT0,m.TEXTURE_2D,ht.__webglTexture,E),pt?m.framebufferTextureLayer(m.DRAW_FRAMEBUFFER,m.COLOR_ATTACHMENT0,ot.__webglTexture,Z,et+st):m.framebufferTexture2D(m.DRAW_FRAMEBUFFER,m.COLOR_ATTACHMENT0,m.TEXTURE_2D,ot.__webglTexture,Z),E!==0?m.blitFramebuffer(Ce,Ae,te,se,Ne,He,te,se,m.COLOR_BUFFER_BIT,m.NEAREST):pt?m.copyTexSubImage3D(rt,Z,Ne,He,et+st,Ce,Ae,te,se):m.copyTexSubImage2D(rt,Z,Ne,He,Ce,Ae,te,se);me.bindFramebuffer(m.READ_FRAMEBUFFER,null),me.bindFramebuffer(m.DRAW_FRAMEBUFFER,null)}else pt?s.isDataTexture||s.isData3DTexture?m.texSubImage3D(rt,Z,Ne,He,et,te,se,fe,Oe,ve,Je.data):S.isCompressedArrayTexture?m.compressedTexSubImage3D(rt,Z,Ne,He,et,te,se,fe,Oe,Je.data):m.texSubImage3D(rt,Z,Ne,He,et,te,se,fe,Oe,ve,Je):s.isDataTexture?m.texSubImage2D(m.TEXTURE_2D,Z,Ne,He,te,se,Oe,ve,Je.data):s.isCompressedTexture?m.compressedTexSubImage2D(m.TEXTURE_2D,Z,Ne,He,Je.width,Je.height,Oe,Je.data):m.texSubImage2D(m.TEXTURE_2D,Z,Ne,He,te,se,Oe,ve,Je);m.pixelStorei(m.UNPACK_ROW_LENGTH,Ve),m.pixelStorei(m.UNPACK_IMAGE_HEIGHT,vt),m.pixelStorei(m.UNPACK_SKIP_PIXELS,Nt),m.pixelStorei(m.UNPACK_SKIP_ROWS,dt),m.pixelStorei(m.UNPACK_SKIP_IMAGES,Xt),Z===0&&S.generateMipmaps&&m.generateMipmap(rt),me.unbindTexture()},this.copyTextureToTexture3D=function(s,S,w=null,I=null,E=0){return cn('WebGLRenderer: copyTextureToTexture3D function has been deprecated. Use "copyTextureToTexture" instead.'),this.copyTextureToTexture(s,S,w,I,E)},this.initRenderTarget=function(s){pe.get(s).__webglFramebuffer===void 0&&d.setupRenderTarget(s)},this.initTexture=function(s){s.isCubeTexture?d.setTextureCube(s,0):s.isData3DTexture?d.setTexture3D(s,0):s.isDataArrayTexture||s.isCompressedArrayTexture?d.setTexture2DArray(s,0):d.setTexture2D(s,0),me.unbindTexture()},this.resetState=function(){P=0,y=0,G=null,me.reset(),We.reset()},typeof __THREE_DEVTOOLS__<"u"&&__THREE_DEVTOOLS__.dispatchEvent(new CustomEvent("observe",{detail:this}))}get coordinateSystem(){return lo}get outputColorSpace(){return this._outputColorSpace}set outputColorSpace(n){this._outputColorSpace=n;let t=this.getContext();t.drawingBufferColorSpace=tt._getDrawingBufferColorSpace(n),t.unpackColorSpace=tt._getUnpackColorSpace()}};export{Qr as ACESFilmicToneMapping,Yt as AddEquation,ta as AddOperation,kf as AdditiveAnimationBlendMode,di as AdditiveBlending,Zr as AgXToneMapping,Ka as AlphaFormat,ka as AlwaysCompare,Vn as AlwaysDepth,zf as AlwaysStencilFunc,Wf as AmbientLight,Xf as AnimationAction,Yf as AnimationClip,qf as AnimationLoader,Kf as AnimationMixer,$f as AnimationObjectGroup,Zf as AnimationUtils,Qf as ArcCurve,eo as ArrayCamera,Jf as ArrowHelper,jf as AttachedBindMode,ed as Audio,td as AudioAnalyser,nd as AudioContext,id as AudioListener,rd as AudioLoader,ad as AxesHelper,mt as BackSide,od as BasicDepthPacking,sd as BasicShadowMap,ld as BatchedMesh,cd as Bone,fd as BooleanKeyframeTrack,dd as Box2,ud as Box3,pd as Box3Helper,cr as BoxGeometry,hd as BoxHelper,ln as BufferAttribute,hr as BufferGeometry,md as BufferGeometryLoader,Ya as ByteType,_d as Cache,vd as Camera,gd as CameraHelper,Sd as CanvasTexture,Ed as CapsuleGeometry,Md as CatmullRomCurve3,Jr as CineonToneMapping,Td as CircleGeometry,ya as ClampToEdgeWrapping,xd as Clock,Ke as Color,Ad as ColorKeyframeTrack,tt as ColorManagement,Rd as CompressedArrayTexture,Cd as CompressedCubeTexture,bd as CompressedTexture,Pd as CompressedTextureLoader,Ld as ConeGeometry,ha as ConstantAlphaFactor,_a as ConstantColorFactor,Ud as Controls,Dd as CubeCamera,Qt as CubeReflectionMapping,kt as CubeRefractionMapping,Xr as CubeTexture,wd as CubeTextureLoader,mn as CubeUVReflectionMapping,Id as CubicBezierCurve,yd as CubicBezierCurve3,Nd as CubicInterpolant,li as CullFaceBack,La as CullFaceFront,Od as CullFaceFrontBack,Pa as CullFaceNone,Fd as Curve,Bd as CurvePath,Ua as CustomBlending,Kr as CustomToneMapping,Gd as CylinderGeometry,Hd as Cylindrical,Yr as Data3DTexture,mr as DataArrayTexture,Vd as DataTexture,kd as DataTextureLoader,zd as DataUtils,Wd as DecrementStencilOp,Xd as DecrementWrapStencilOp,Yd as DefaultLoadingManager,qd as DepthArrayTexture,Qn as DepthFormat,un as DepthStencilFormat,vr as DepthTexture,Kd as DetachedBindMode,$d as DirectionalLight,Zd as DirectionalLightHelper,Qd as DiscreteInterpolant,Jd as DodecahedronGeometry,Mt as DoubleSide,Ma as DstAlphaFactor,Ta as DstColorFactor,jd as DynamicCopyUsage,eu as DynamicDrawUsage,tu as DynamicReadUsage,nu as EdgesGeometry,iu as EllipseCurve,Ha as EqualCompare,Gn as EqualDepth,ru as EqualStencilFunc,yn as EquirectangularReflectionMapping,Nn as EquirectangularRefractionMapping,fr as Euler,ja as EventDispatcher,au as ExtrudeGeometry,ou as FileLoader,su as Float16BufferAttribute,lu as Float32BufferAttribute,Dt as FloatType,cu as Fog,fu as FogExp2,du as FramebufferTexture,Zt as FrontSide,Mr as Frustum,uu as FrustumArray,pu as GLBufferAttribute,hu as GLSL1,si as GLSL3,Ba as GreaterCompare,Fn as GreaterDepth,Ga as GreaterEqualCompare,Bn as GreaterEqualDepth,mu as GreaterEqualStencilFunc,_u as GreaterStencilFunc,vu as GridHelper,gu as Group,_n as HalfFloatType,Su as HemisphereLight,Eu as HemisphereLightHelper,Mu as IcosahedronGeometry,Tu as ImageBitmapLoader,xu as ImageLoader,Au as ImageUtils,Ru as IncrementStencilOp,Cu as IncrementWrapStencilOp,bu as InstancedBufferAttribute,Pu as InstancedBufferGeometry,Lu as InstancedInterleavedBuffer,Uu as InstancedMesh,Du as Int16BufferAttribute,wu as Int32BufferAttribute,Iu as Int8BufferAttribute,pr as IntType,yu as InterleavedBuffer,Nu as InterleavedBufferAttribute,Ou as Interpolant,Fu as InterpolateDiscrete,Bu as InterpolateLinear,Gu as InterpolateSmooth,Hu as InterpolationSamplingMode,Vu as InterpolationSamplingType,ku as InvertStencilOp,zu as KeepStencilOp,Wu as KeyframeTrack,Xu as LOD,Yu as LatheGeometry,sa as Layers,Va as LessCompare,Hn as LessDepth,_r as LessEqualCompare,dn as LessEqualDepth,qu as LessEqualStencilFunc,Ku as LessStencilFunc,$u as Light,Zu as LightProbe,Qu as Line,Ju as Line3,ju as LineBasicMaterial,ep as LineCurve,tp as LineCurve3,np as LineDashedMaterial,ip as LineLoop,rp as LineSegments,Bt as LinearFilter,ap as LinearInterpolant,op as LinearMipMapLinearFilter,sp as LinearMipMapNearestFilter,qt as LinearMipmapLinearFilter,Mn as LinearMipmapNearestFilter,vn as LinearSRGBColorSpace,ea as LinearToneMapping,Er as LinearTransfer,lp as Loader,cp as LoaderUtils,fp as LoadingManager,dp as LoopOnce,up as LoopPingPong,pp as LoopRepeat,hp as MOUSE,mp as Material,_p as MaterialLoader,vp as MathUtils,gp as Matrix2,Fe as Matrix3,Vt as Matrix4,wa as MaxEquation,xt as Mesh,Vr as MeshBasicMaterial,la as MeshDepthMaterial,fa as MeshDistanceMaterial,Sp as MeshLambertMaterial,Ep as MeshMatcapMaterial,Mp as MeshNormalMaterial,Tp as MeshPhongMaterial,xp as MeshPhysicalMaterial,Ap as MeshStandardMaterial,Rp as MeshToonMaterial,Da as MinEquation,Ia as MirroredRepeatWrapping,na as MixOperation,ci as MultiplyBlending,ia as MultiplyOperation,$t as NearestFilter,Cp as NearestMipMapLinearFilter,bp as NearestMipMapNearestFilter,nn as NearestMipmapLinearFilter,Oa as NearestMipmapNearestFilter,$r as NeutralToneMapping,za as NeverCompare,kn as NeverDepth,Pp as NeverStencilFunc,wt as NoBlending,Ft as NoColorSpace,At as NoToneMapping,Lp as NormalAnimationBlendMode,fn as NormalBlending,Fa as NotEqualCompare,On as NotEqualDepth,Up as NotEqualStencilFunc,Dp as NumberKeyframeTrack,wp as Object3D,Ip as ObjectLoader,oa as ObjectSpaceNormalMap,yp as OctahedronGeometry,Ca as OneFactor,pa as OneMinusConstantAlphaFactor,ma as OneMinusConstantColorFactor,va as OneMinusDstAlphaFactor,ga as OneMinusDstColorFactor,Sa as OneMinusSrcAlphaFactor,Ea as OneMinusSrcColorFactor,Hr as OrthographicCamera,Sr as PCFShadowMap,qr as PCFSoftShadowMap,hn as PMREMGenerator,Np as Path,sn as PerspectiveCamera,Br as Plane,dr as PlaneGeometry,Op as PlaneHelper,Fp as PointLight,Bp as PointLightHelper,Gp as Points,Hp as PointsMaterial,Vp as PolarGridHelper,kp as PolyhedronGeometry,zp as PositionalAudio,Wp as PropertyBinding,Xp as PropertyMixer,Yp as QuadraticBezierCurve,qp as QuadraticBezierCurve3,Kp as Quaternion,$p as QuaternionKeyframeTrack,Zp as QuaternionLinearInterpolant,Fi as RED_GREEN_RGTC2_Format,Ja as RED_RGTC1_Format,ro as REVISION,ca as RGBADepthPacking,Tt as RGBAFormat,Cr as RGBAIntegerFormat,Di as RGBA_ASTC_10x10_Format,Pi as RGBA_ASTC_10x5_Format,Li as RGBA_ASTC_10x6_Format,Ui as RGBA_ASTC_10x8_Format,wi as RGBA_ASTC_12x10_Format,Ii as RGBA_ASTC_12x12_Format,Ei as RGBA_ASTC_4x4_Format,Mi as RGBA_ASTC_5x4_Format,Ti as RGBA_ASTC_5x5_Format,xi as RGBA_ASTC_6x5_Format,Ai as RGBA_ASTC_6x6_Format,Ri as RGBA_ASTC_8x5_Format,Ci as RGBA_ASTC_8x6_Format,bi as RGBA_ASTC_8x8_Format,Cn as RGBA_BPTC_Format,Si as RGBA_ETC2_EAC_Format,_i as RGBA_PVRTC_2BPPV1_Format,mi as RGBA_PVRTC_4BPPV1_Format,xn as RGBA_S3TC_DXT1_Format,An as RGBA_S3TC_DXT3_Format,Rn as RGBA_S3TC_DXT5_Format,Qp as RGBDepthPacking,$a as RGBFormat,Jp as RGBIntegerFormat,yi as RGB_BPTC_SIGNED_Format,Ni as RGB_BPTC_UNSIGNED_Format,vi as RGB_ETC1_Format,gi as RGB_ETC2_Format,hi as RGB_PVRTC_2BPPV1_Format,pi as RGB_PVRTC_4BPPV1_Format,Tn as RGB_S3TC_DXT1_Format,jp as RGDepthPacking,Qa as RGFormat,Rr as RGIntegerFormat,eh as RawShaderMaterial,th as Ray,nh as Raycaster,ih as RectAreaLight,Za as RedFormat,Ar as RedIntegerFormat,jr as ReinhardToneMapping,rh as RenderTarget,ah as RenderTarget3D,oh as RenderTargetArray,Na as RepeatWrapping,sh as ReplaceStencilOp,da as ReverseSubtractEquation,lh as RingGeometry,Bi as SIGNED_RED_GREEN_RGTC2_Format,Oi as SIGNED_RED_RGTC1_Format,io as SRGBColorSpace,Ye as SRGBTransfer,ch as Scene,Le as ShaderChunk,gt as ShaderLib,It as ShaderMaterial,fh as ShadowMaterial,dh as Shape,uh as ShapeGeometry,ph as ShapePath,hh as ShapeUtils,qa as ShortType,mh as Skeleton,_h as SkeletonHelper,vh as SkinnedMesh,gh as Source,Sh as Sphere,Eh as SphereGeometry,Mh as Spherical,Th as SphericalHarmonics3,xh as SplineCurve,Ah as SpotLight,Rh as SpotLightHelper,Ch as Sprite,bh as SpriteMaterial,Aa as SrcAlphaFactor,xa as SrcAlphaSaturateFactor,Ra as SrcColorFactor,Ph as StaticCopyUsage,Lh as StaticDrawUsage,Uh as StaticReadUsage,Dh as StereoCamera,wh as StreamCopyUsage,Ih as StreamDrawUsage,yh as StreamReadUsage,Nh as StringKeyframeTrack,ua as SubtractEquation,fi as SubtractiveBlending,Oh as TOUCH,aa as TangentSpaceNormalMap,Fh as TetrahedronGeometry,gr as Texture,Bh as TextureLoader,Gh as TextureUtils,Hh as TimestampQuery,Vh as TorusGeometry,kh as TorusKnotGeometry,zh as Triangle,Wh as TriangleFanDrawMode,Xh as TriangleStripDrawMode,Yh as TrianglesDrawMode,qh as TubeGeometry,Kh as UVMapping,zr as Uint16BufferAttribute,kr as Uint32BufferAttribute,$h as Uint8BufferAttribute,Zh as Uint8ClampedBufferAttribute,Qh as Uniform,Jh as UniformsGroup,ee as UniformsLib,ra as UniformsUtils,yt as UnsignedByteType,jt as UnsignedInt248Type,Xa as UnsignedInt5999Type,Jt as UnsignedIntType,Tr as UnsignedShort4444Type,xr as UnsignedShort5551Type,pn as UnsignedShortType,Et as VSMShadowMap,ft as Vector2,ze as Vector3,ct as Vector4,jh as VectorKeyframeTrack,em as VideoFrameTexture,tm as VideoTexture,nm as WebGL3DRenderTarget,im as WebGLArrayRenderTarget,lo as WebGLCoordinateSystem,Gr as WebGLCubeRenderTarget,zt as WebGLRenderTarget,lr as WebGLRenderer,If as WebGLUtils,rm as WebGPUCoordinateSystem,bn as WebXRController,am as WireframeGeometry,om as WrapAroundEnding,sm as ZeroCurvatureEnding,ba as ZeroFactor,lm as ZeroSlopeEnding,cm as ZeroStencilOp,no as createCanvasElement};
/*! Bundled license information:

three/build/three.module.js:
  (**
   * @license
   * Copyright 2010-2025 Three.js Authors
   * SPDX-License-Identifier: MIT
   *)
*/
//# sourceMappingURL=three.mjs.map