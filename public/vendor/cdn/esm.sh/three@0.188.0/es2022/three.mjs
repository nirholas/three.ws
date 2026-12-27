/* esm.sh - three@0.188.0 */
import{WebGLRenderTarget as Nt,CubeTexture as xr,BoxGeometry as jn,ShaderMaterial as $t,NoBlending as Yt,BackSide as St,cloneUniforms as Gn,Mesh as zt,LinearMipmapLinearFilter as fn,LinearFilter as Lt,CubeCamera as ei,CubeReflectionMapping as Qt,CubeRefractionMapping as Xt,LinearSRGBColorSpace as Tr,HalfFloatType as Ot,floorPowerOfTwo as Hn,Matrix3 as Oe,Vector2 as gt,Color as je,mergeUniforms as mt,Vector3 as ke,Matrix4 as Jt,ColorManagement as et,SRGBTransfer as Xe,PlaneGeometry as Ar,FrontSide as dn,getUnlitUniformColorSpace as Rr,EquirectangularReflectionMapping as vn,EquirectangularRefractionMapping as Sn,IntType as br,warn as Ve,UnsignedByteType as Ut,FloatType as It,RGBAFormat as Ht,Plane as da,warnOnce as Cr,Uint32BufferAttribute as ua,Uint16BufferAttribute as pa,error as Je,DataArrayTexture as Lr,Vector4 as _t,BufferGeometry as Pr,Float32BufferAttribute as ui,RawShaderMaterial as ha,OrthographicCamera as ma,DepthTexture as un,DepthStencilFormat as Gt,UnsignedInt248Type as jt,NoToneMapping as Ft,CustomToneMapping as Dr,NeutralToneMapping as wr,AgXToneMapping as Ur,ACESFilmicToneMapping as Nr,CineonToneMapping as Ir,ReinhardToneMapping as yr,LinearToneMapping as Fr,Data3DTexture as _a,AlwaysCompare as Or,Texture as ga,CubeDepthTexture as Br,GLSL3 as pi,VSMShadowMap as ln,PCFShadowMap as En,AddOperation as va,MixOperation as Sa,MultiplyOperation as Ea,LinearTransfer as Gr,UniformsUtils as Ma,DoubleSide as yt,NormalBlending as Mn,TangentSpaceNormalMap as hi,ObjectSpaceNormalMap as xa,Layers as Ta,RGFormat as en,RG11_EAC_Format as Vn,RED_GREEN_RGTC2_Format as Wn,MeshDepthMaterial as Aa,MeshDistanceMaterial as Ra,BufferAttribute as ba,PCFSoftShadowMap as Ca,DepthFormat as tn,NearestFilter as At,UnsignedIntType as qt,GreaterEqualCompare as Hr,LessEqualCompare as Vr,Frustum as Wr,LessEqualDepth as mi,ReverseSubtractEquation as La,SubtractEquation as Pa,AddEquation as on,OneMinusConstantAlphaFactor as Da,ConstantAlphaFactor as wa,OneMinusConstantColorFactor as Ua,ConstantColorFactor as Na,OneMinusDstAlphaFactor as Ia,OneMinusDstColorFactor as ya,OneMinusSrcAlphaFactor as Fa,OneMinusSrcColorFactor as Oa,DstAlphaFactor as Ba,DstColorFactor as Ga,SrcAlphaSaturateFactor as Ha,SrcAlphaFactor as Va,SrcColorFactor as Wa,OneFactor as ka,ZeroFactor as za,NotEqualDepth as Xa,GreaterDepth as qa,GreaterEqualDepth as Ka,EqualDepth as Ya,LessDepth as Za,AlwaysDepth as $a,NeverDepth as Qa,CullFaceNone as Ja,CullFaceBack as _i,CullFaceFront as ja,CustomBlending as eo,MultiplyBlending as gi,SubtractiveBlending as vi,AdditiveBlending as Si,ReversedDepthFuncs as to,MinEquation as no,MaxEquation as io,MirroredRepeatWrapping as ro,ClampToEdgeWrapping as kn,RepeatWrapping as ao,LinearMipmapNearestFilter as oo,NearestMipmapLinearFilter as Ei,NearestMipmapNearestFilter as Dn,NotEqualCompare as so,GreaterCompare as lo,EqualCompare as co,LessCompare as fo,NeverCompare as uo,NoColorSpace as Kt,getByteLength as Mi,UnsignedShortType as xn,createElementNS as po,UnsignedShort4444Type as kr,UnsignedShort5551Type as zr,UnsignedInt5999Type as ho,UnsignedInt101111Type as mo,ByteType as _o,ShortType as go,AlphaFormat as vo,RGBFormat as So,RedFormat as Eo,RedIntegerFormat as Xr,RGIntegerFormat as qr,RGBAIntegerFormat as Kr,RGB_S3TC_DXT1_Format as wn,RGBA_S3TC_DXT1_Format as Un,RGBA_S3TC_DXT3_Format as Nn,RGBA_S3TC_DXT5_Format as In,RGB_PVRTC_4BPPV1_Format as xi,RGB_PVRTC_2BPPV1_Format as Ti,RGBA_PVRTC_4BPPV1_Format as Ai,RGBA_PVRTC_2BPPV1_Format as Ri,RGB_ETC1_Format as bi,RGB_ETC2_Format as Ci,RGBA_ETC2_EAC_Format as Li,R11_EAC_Format as Pi,SIGNED_R11_EAC_Format as Di,SIGNED_RG11_EAC_Format as wi,RGBA_ASTC_4x4_Format as Ui,RGBA_ASTC_5x4_Format as Ni,RGBA_ASTC_5x5_Format as Ii,RGBA_ASTC_6x5_Format as yi,RGBA_ASTC_6x6_Format as Fi,RGBA_ASTC_8x5_Format as Oi,RGBA_ASTC_8x6_Format as Bi,RGBA_ASTC_8x8_Format as Gi,RGBA_ASTC_10x5_Format as Hi,RGBA_ASTC_10x6_Format as Vi,RGBA_ASTC_10x8_Format as Wi,RGBA_ASTC_10x10_Format as ki,RGBA_ASTC_12x10_Format as zi,RGBA_ASTC_12x12_Format as Xi,RGBA_BPTC_Format as qi,RGB_BPTC_SIGNED_Format as Ki,RGB_BPTC_UNSIGNED_Format as Yi,RED_RGTC1_Format as Zi,SIGNED_RED_RGTC1_Format as $i,SIGNED_RED_GREEN_RGTC2_Format as Qi,ExternalTexture as Yr,EventDispatcher as Mo,PerspectiveCamera as yn,ArrayCamera as xo,WebXRController as Fn,RAD2DEG as To,DataTexture as Ao,createCanvasElement as Ro,SRGBColorSpace as bo,REVISION as Co,log as Ji,FrustumArray as Lo,WebGLCoordinateSystem as ji,probeAsync as Po}from"/vendor/cdn/esm.sh/three@0.188.0/es2022/build/three.core.mjs";import{AdditiveAnimationBlendMode as xd,AlwaysStencilFunc as Td,AmbientLight as Ad,AnimationAction as Rd,AnimationClip as bd,AnimationLoader as Cd,AnimationMixer as Ld,AnimationObjectGroup as Pd,AnimationUtils as Dd,ArcCurve as wd,ArrowHelper as Ud,AttachedBindMode as Nd,Audio as Id,AudioAnalyser as yd,AudioContext as Fd,AudioListener as Od,AudioLoader as Bd,AxesHelper as Gd,BasicDepthPacking as Hd,BasicShadowMap as Vd,BatchedMesh as Wd,BezierInterpolant as kd,Bone as zd,BooleanKeyframeTrack as Xd,Box2 as qd,Box3 as Kd,Box3Helper as Yd,BoxHelper as Zd,BufferGeometryLoader as $d,Cache as Qd,Camera as Jd,CameraHelper as jd,CanvasTexture as eu,CapsuleGeometry as tu,CatmullRomCurve3 as nu,CircleGeometry as iu,Clock as ru,ColorKeyframeTrack as au,Compatibility as ou,CompressedArrayTexture as su,CompressedCubeTexture as lu,CompressedTexture as cu,CompressedTextureLoader as fu,ConeGeometry as du,Controls as uu,CubeTextureLoader as pu,CubicBezierCurve as hu,CubicBezierCurve3 as mu,CubicInterpolant as _u,CullFaceFrontBack as gu,Curve as vu,CurvePath as Su,CylinderGeometry as Eu,Cylindrical as Mu,DataTextureLoader as xu,DataUtils as Tu,DecrementStencilOp as Au,DecrementWrapStencilOp as Ru,DefaultLoadingManager as bu,DetachedBindMode as Cu,DirectionalLight as Lu,DirectionalLightHelper as Pu,DiscreteInterpolant as Du,DodecahedronGeometry as wu,DynamicCopyUsage as Uu,DynamicDrawUsage as Nu,DynamicReadUsage as Iu,EdgesGeometry as yu,EllipseCurve as Fu,EqualStencilFunc as Ou,Euler as Bu,ExtrudeGeometry as Gu,FileLoader as Hu,Float16BufferAttribute as Vu,Fog as Wu,FogExp2 as ku,FramebufferTexture as zu,GLBufferAttribute as Xu,GLSL1 as qu,GreaterEqualStencilFunc as Ku,GreaterStencilFunc as Yu,GridHelper as Zu,Group as $u,HTMLTexture as Qu,HemisphereLight as Ju,HemisphereLightHelper as ju,IcosahedronGeometry as ep,ImageBitmapLoader as tp,ImageLoader as np,ImageUtils as ip,IncrementStencilOp as rp,IncrementWrapStencilOp as ap,InstancedBufferAttribute as op,InstancedBufferGeometry as sp,InstancedInterleavedBuffer as lp,InstancedMesh as cp,Int16BufferAttribute as fp,Int32BufferAttribute as dp,Int8BufferAttribute as up,InterleavedBuffer as pp,InterleavedBufferAttribute as hp,Interpolant as mp,InterpolateBezier as _p,InterpolateDiscrete as gp,InterpolateLinear as vp,InterpolateSmooth as Sp,InterpolationSamplingMode as Ep,InterpolationSamplingType as Mp,InvertStencilOp as xp,KeepStencilOp as Tp,KeyframeTrack as Ap,LOD as Rp,LatheGeometry as bp,LessEqualStencilFunc as Cp,LessStencilFunc as Lp,Light as Pp,LightProbe as Dp,LightShadow as wp,Line as Up,Line3 as Np,LineBasicMaterial as Ip,LineCurve as yp,LineCurve3 as Fp,LineDashedMaterial as Op,LineLoop as Bp,LineSegments as Gp,LinearInterpolant as Hp,LinearMipMapLinearFilter as Vp,LinearMipMapNearestFilter as Wp,Loader as kp,LoaderUtils as zp,LoadingManager as Xp,LoopOnce as qp,LoopPingPong as Kp,LoopRepeat as Yp,MOUSE as Zp,Material as $p,MaterialBlending as Qp,MaterialLoader as Jp,MathUtils as jp,Matrix2 as eh,MeshBasicMaterial as th,MeshLambertMaterial as nh,MeshMatcapMaterial as ih,MeshNormalMaterial as rh,MeshPhongMaterial as ah,MeshPhysicalMaterial as oh,MeshStandardMaterial as sh,MeshToonMaterial as lh,NearestMipMapLinearFilter as ch,NearestMipMapNearestFilter as fh,NeverStencilFunc as dh,NoNormalPacking as uh,NormalAnimationBlendMode as ph,NormalGAPacking as hh,NormalRGPacking as mh,NotEqualStencilFunc as _h,NumberKeyframeTrack as gh,Object3D as vh,ObjectLoader as Sh,OctahedronGeometry as Eh,Path as Mh,PlaneHelper as xh,PointLight as Th,PointLightHelper as Ah,Points as Rh,PointsMaterial as bh,PolarGridHelper as Ch,PolyhedronGeometry as Lh,PositionalAudio as Ph,PropertyBinding as Dh,PropertyMixer as wh,QuadraticBezierCurve as Uh,QuadraticBezierCurve3 as Nh,Quaternion as Ih,QuaternionKeyframeTrack as yh,QuaternionLinearInterpolant as Fh,RGBADepthPacking as Oh,RGBDepthPacking as Bh,RGBIntegerFormat as Gh,RGDepthPacking as Hh,Ray as Vh,Raycaster as Wh,RectAreaLight as kh,RenderObjectRefreshType as zh,RenderTarget as Xh,RenderTarget3D as qh,ReplaceStencilOp as Kh,RingGeometry as Yh,Scene as Zh,ShadowMaterial as $h,Shape as Qh,ShapeGeometry as Jh,ShapePath as jh,ShapeUtils as em,Skeleton as tm,SkeletonHelper as nm,SkinnedMesh as im,Source as rm,Sphere as am,SphereGeometry as om,Spherical as sm,SphericalHarmonics3 as lm,SplineCurve as cm,SpotLight as fm,SpotLightHelper as dm,Sprite as um,SpriteMaterial as pm,StaticCopyUsage as hm,StaticDrawUsage as mm,StaticReadUsage as _m,StereoCamera as gm,StreamCopyUsage as vm,StreamDrawUsage as Sm,StreamReadUsage as Em,StringKeyframeTrack as Mm,TOUCH as xm,TetrahedronGeometry as Tm,TextureLoader as Am,TextureSource as Rm,TextureUtils as bm,Timer as Cm,TimestampQuery as Lm,TorusGeometry as Pm,TorusKnotGeometry as Dm,Triangle as wm,TriangleFanDrawMode as Um,TriangleStripDrawMode as Nm,TrianglesDrawMode as Im,TubeGeometry as ym,UVMapping as Fm,Uint8BufferAttribute as Om,Uint8ClampedBufferAttribute as Bm,Uniform as Gm,UniformsGroup as Hm,VectorKeyframeTrack as Vm,VideoFrameTexture as Wm,VideoTexture as km,WebGL3DRenderTarget as zm,WebGLArrayRenderTarget as Xm,WebGPUCoordinateSystem as qm,WireframeGeometry as Km,WrapAroundEnding as Ym,ZeroCurvatureEnding as Zm,ZeroSlopeEnding as $m,ZeroStencilOp as Qm,getConsoleFunction as Jm,setConsoleFunction as jm}from"/vendor/cdn/esm.sh/three@0.188.0/es2022/build/three.core.mjs";function Zr(){let e=null,n=!1,t=null,i=null;function c(s,u){i=e.requestAnimationFrame(c),t(s,u)}return{start:function(){n!==!0&&t!==null&&e!==null&&(i=e.requestAnimationFrame(c),n=!0)},stop:function(){e!==null&&e.cancelAnimationFrame(i),n=!1},setAnimationLoop:function(s){t=s},setContext:function(s){e=s}}}function Do(e){let n=new WeakMap;function t(A,w){let y=A.array,I=A.usage,g=y.byteLength,M=e.createBuffer();e.bindBuffer(w,M),e.bufferData(w,y,I),A.onUploadCallback();let T;if(y instanceof Float32Array)T=e.FLOAT;else if(typeof Float16Array<"u"&&y instanceof Float16Array)T=e.HALF_FLOAT;else if(y instanceof Uint16Array)T=e.UNSIGNED_SHORT;else if(y instanceof Int16Array)T=e.SHORT;else if(y instanceof Uint32Array)T=e.UNSIGNED_INT;else if(y instanceof Int32Array)T=e.INT;else if(y instanceof Int8Array)T=e.BYTE;else if(y instanceof Uint8Array)T=e.UNSIGNED_BYTE;else if(y instanceof Uint8ClampedArray)T=e.UNSIGNED_BYTE;else throw new Error("THREE.WebGLAttributes: Unsupported buffer data format: "+y);return{buffer:M,type:T,bytesPerElement:y.BYTES_PER_ELEMENT,version:A.version,size:g}}function i(A,w,y){let I=w.array,g=w.updateRanges;if(e.bindBuffer(y,A),g.length===0)e.bufferSubData(y,0,I);else{g.sort(c);let M=0;for(let T=1;T<g.length;T++){let B=g[M],f=g[T];f.start<=B.start+B.count+1?B.count=Math.max(B.count,f.start+f.count-B.start):(++M,g[M]=f)}g.length=M+1;for(let T=0,B=g.length;T<B;T++){let f=g[T];e.bufferSubData(y,f.start*I.BYTES_PER_ELEMENT,I,f.start,f.count)}w.clearUpdateRanges()}w.onUploadCallback()}function c(A,w){return A.start-w.start}function s(A){return A.isInterleavedBufferAttribute&&(A=A.data),n.get(A)}function u(A){A.isInterleavedBufferAttribute&&(A=A.data);let w=n.get(A);w&&(e.deleteBuffer(w.buffer),n.delete(A))}function E(A,w){if(A.isInterleavedBufferAttribute&&(A=A.data),A.isGLBufferAttribute){let I=n.get(A);(!I||I.version<A.version)&&n.set(A,{buffer:A.buffer,type:A.type,bytesPerElement:A.elementSize,version:A.version});return}let y=n.get(A);if(y===void 0)n.set(A,t(A,w));else if(y.version<A.version){if(y.size!==A.array.byteLength)throw new Error("THREE.WebGLAttributes: The size of the buffer attribute's array buffer does not match the original size. Resizing buffer attributes is not supported.");i(y.buffer,A,w),y.version=A.version}}return{get:s,remove:u,update:E}}var wo=`#ifdef USE_ALPHAHASH
	if ( diffuseColor.a < getAlphaHashThreshold( vPosition ) ) discard;
#endif`,Uo=`#ifdef USE_ALPHAHASH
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
#endif`,No=`#ifdef USE_ALPHAMAP
	diffuseColor.a *= texture2D( alphaMap, vAlphaMapUv ).g;
#endif`,Io=`#ifdef USE_ALPHAMAP
	uniform sampler2D alphaMap;
#endif`,yo=`#ifdef USE_ALPHATEST
	#ifdef ALPHA_TO_COVERAGE
	diffuseColor.a = smoothstep( alphaTest, alphaTest + fwidth( diffuseColor.a ), diffuseColor.a );
	if ( diffuseColor.a == 0.0 ) discard;
	#else
	if ( diffuseColor.a < alphaTest ) discard;
	#endif
#endif`,Fo=`#ifdef USE_ALPHATEST
	uniform float alphaTest;
#endif`,Oo=`#ifdef USE_AOMAP
	float ambientOcclusion = ( texture2D( aoMap, vAoMapUv ).r - 1.0 ) * aoMapIntensity + 1.0;
	#if defined( STANDARD )
		reflectedLight.indirectDiffuse *= computeMultiBounceOcclusion( ambientOcclusion, material.diffuseContribution );
	#else
		reflectedLight.indirectDiffuse *= ambientOcclusion;
	#endif
	#if defined( USE_CLEARCOAT ) 
		clearcoatSpecularIndirect *= computeSpecularOcclusion( saturate( dot( geometryClearcoatNormal, geometryViewDir ) ), ambientOcclusion, material.clearcoatRoughness );
	#endif
	#if defined( USE_SHEEN ) 
		sheenSpecularIndirect *= ambientOcclusion;
	#endif
	#if defined( STANDARD )
		float dotNV = saturate( dot( geometryNormal, geometryViewDir ) );
		float specularOcclusion = computeSpecularOcclusion( dotNV, ambientOcclusion, material.roughness );
		reflectedLight.indirectSpecular *= computeMultiBounceOcclusion( specularOcclusion, material.specularColorBlended );
	#endif
#endif`,Bo=`#ifdef USE_AOMAP
	uniform sampler2D aoMap;
	uniform float aoMapIntensity;
#endif`,Go=`#ifdef USE_BATCHING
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
	vec4 getBatchingColor( const in float i ) {
		int size = textureSize( batchingColorTexture, 0 ).x;
		int j = int( i );
		int x = j % size;
		int y = j / size;
		return texelFetch( batchingColorTexture, ivec2( x, y ), 0 );
	}
#endif`,Ho=`#ifdef USE_BATCHING
	mat4 batchingMatrix = getBatchingMatrix( getIndirectIndex( gl_DrawID ) );
#endif`,Vo=`vec3 transformed = vec3( position );
#ifdef USE_ALPHAHASH
	vPosition = vec3( position );
#endif`,Wo=`vec3 objectNormal = vec3( normal );
#ifdef USE_TANGENT
	vec3 objectTangent = vec3( tangent.xyz );
#endif`,ko=`float G_BlinnPhong_Implicit( ) {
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
} // validated`,zo=`#ifdef USE_IRIDESCENCE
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
#endif`,Xo=`#ifdef USE_BUMPMAP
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
#endif`,qo=`#if NUM_CLIPPING_PLANES > 0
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
#endif`,Ko=`#if NUM_CLIPPING_PLANES > 0
	varying vec3 vClipPosition;
	uniform vec4 clippingPlanes[ NUM_CLIPPING_PLANES ];
#endif`,Yo=`#if NUM_CLIPPING_PLANES > 0
	varying vec3 vClipPosition;
#endif`,Zo=`#if NUM_CLIPPING_PLANES > 0
	vClipPosition = - mvPosition.xyz;
#endif`,$o=`#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
	diffuseColor *= vColor;
#endif`,Qo=`#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
	varying vec4 vColor;
#endif`,Jo=`#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA ) || defined( USE_INSTANCING_COLOR ) || defined( USE_BATCHING_COLOR )
	varying vec4 vColor;
#endif`,jo=`#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA ) || defined( USE_INSTANCING_COLOR ) || defined( USE_BATCHING_COLOR )
	vColor = vec4( 1.0 );
#endif
#ifdef USE_COLOR_ALPHA
	vColor *= color;
#elif defined( USE_COLOR )
	vColor.rgb *= color;
#endif
#ifdef USE_INSTANCING_COLOR
	vColor.rgb *= instanceColor.rgb;
#endif
#ifdef USE_BATCHING_COLOR
	vColor *= getBatchingColor( getIndirectIndex( gl_DrawID ) );
#endif`,es=`#define PI 3.141592653589793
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
#define inverseTransformDirection transformDirectionByInverseViewMatrix
vec3 transformNormalByInverseViewMatrix( in vec3 normal, in mat4 viewMatrix ) {
	return normalize( ( vec4( normal, 0.0 ) * viewMatrix ).xyz );
}
vec3 transformDirectionByInverseViewMatrix( in vec3 dir, in mat4 viewMatrix ) {
	return normalize( ( vec4( dir, 0.0 ) * viewMatrix ).xyz );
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
} // validated`,ts=`vec3 transformedNormal = objectNormal;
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
#endif`,ns=`#ifdef USE_DISPLACEMENTMAP
	uniform sampler2D displacementMap;
	uniform float displacementScale;
	uniform float displacementBias;
#endif`,is=`#ifdef USE_DISPLACEMENTMAP
	transformed += normalize( objectNormal ) * ( texture2D( displacementMap, vDisplacementMapUv ).x * displacementScale + displacementBias );
#endif`,rs=`#ifdef USE_EMISSIVEMAP
	vec4 emissiveColor = texture2D( emissiveMap, vEmissiveMapUv );
	#ifdef DECODE_VIDEO_TEXTURE_EMISSIVE
		emissiveColor = sRGBTransferEOTF( emissiveColor );
	#endif
	totalEmissiveRadiance *= emissiveColor.rgb;
#endif`,as=`#ifdef USE_EMISSIVEMAP
	uniform sampler2D emissiveMap;
#endif`,os="gl_FragColor = linearToOutputTexel( gl_FragColor );",ss=`vec4 LinearTransferOETF( in vec4 value ) {
	return value;
}
vec4 sRGBTransferEOTF( in vec4 value ) {
	return vec4( mix( pow( value.rgb * 0.9478672986 + vec3( 0.0521327014 ), vec3( 2.4 ) ), value.rgb * 0.0773993808, vec3( lessThanEqual( value.rgb, vec3( 0.04045 ) ) ) ), value.a );
}
vec4 sRGBTransferOETF( in vec4 value ) {
	return vec4( mix( pow( value.rgb, vec3( 0.41666 ) ) * 1.055 - vec3( 0.055 ), value.rgb * 12.92, vec3( lessThanEqual( value.rgb, vec3( 0.0031308 ) ) ) ), value.a );
}`,ls=`#ifdef USE_ENVMAP
	#ifdef ENV_WORLDPOS
		vec3 cameraToFrag;
		if ( isOrthographic ) {
			cameraToFrag = normalize( vec3( - viewMatrix[ 0 ][ 2 ], - viewMatrix[ 1 ][ 2 ], - viewMatrix[ 2 ][ 2 ] ) );
		} else {
			cameraToFrag = normalize( vWorldPosition - cameraPosition );
		}
		vec3 worldNormal = transformNormalByInverseViewMatrix( normal, viewMatrix );
		#ifdef ENVMAP_MODE_REFLECTION
			vec3 reflectVec = reflect( cameraToFrag, worldNormal );
		#else
			vec3 reflectVec = refract( cameraToFrag, worldNormal, refractionRatio );
		#endif
	#else
		vec3 reflectVec = vReflect;
	#endif
	#ifdef ENVMAP_TYPE_CUBE
		vec4 envColor = textureCube( envMap, envMapRotation * reflectVec );
		#ifdef ENVMAP_BLENDING_MULTIPLY
			outgoingLight = mix( outgoingLight, outgoingLight * envColor.xyz, specularStrength * reflectivity );
		#elif defined( ENVMAP_BLENDING_MIX )
			outgoingLight = mix( outgoingLight, envColor.xyz, specularStrength * reflectivity );
		#elif defined( ENVMAP_BLENDING_ADD )
			outgoingLight += envColor.xyz * specularStrength * reflectivity;
		#endif
	#endif
#endif`,cs=`#ifdef USE_ENVMAP
	uniform float envMapIntensity;
	uniform mat3 envMapRotation;
	uniform samplerCube envMap;
	#ifdef ENVMAP_TYPE_PMREM
		float roughnessToMip( const in float roughness ) {
			float r = clamp( roughness, 0.0, 1.0 );
			return ENVMAP_MAX_LOD * r * ( 2.0 - r );
		}
	#endif
#endif`,fs=`#ifdef USE_ENVMAP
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
#endif`,ds=`#ifdef USE_ENVMAP
	#if defined( USE_BUMPMAP ) || defined( USE_NORMALMAP ) || defined( PHONG ) || defined( LAMBERT )
		#define ENV_WORLDPOS
	#endif
	#ifdef ENV_WORLDPOS
		
		varying vec3 vWorldPosition;
	#else
		varying vec3 vReflect;
		uniform float refractionRatio;
	#endif
#endif`,us=`#ifdef USE_ENVMAP
	#ifdef ENV_WORLDPOS
		vWorldPosition = worldPosition.xyz;
	#else
		vec3 cameraToVertex;
		if ( isOrthographic ) {
			cameraToVertex = normalize( vec3( - viewMatrix[ 0 ][ 2 ], - viewMatrix[ 1 ][ 2 ], - viewMatrix[ 2 ][ 2 ] ) );
		} else {
			cameraToVertex = normalize( worldPosition.xyz - cameraPosition );
		}
		vec3 worldNormal = transformNormalByInverseViewMatrix( transformedNormal, viewMatrix );
		#ifdef ENVMAP_MODE_REFLECTION
			vReflect = reflect( cameraToVertex, worldNormal );
		#else
			vReflect = refract( cameraToVertex, worldNormal, refractionRatio );
		#endif
	#endif
#endif`,ps=`#ifdef USE_FOG
	vFogDepth = - mvPosition.z;
#endif`,hs=`#ifdef USE_FOG
	varying float vFogDepth;
#endif`,ms=`#ifdef USE_FOG
	#ifdef FOG_EXP2
		float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
	#else
		float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
	#endif
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif`,_s=`#ifdef USE_FOG
	uniform vec3 fogColor;
	varying float vFogDepth;
	#ifdef FOG_EXP2
		uniform float fogDensity;
	#else
		uniform float fogNear;
		uniform float fogFar;
	#endif
#endif`,gs=`#ifdef USE_GRADIENTMAP
	uniform sampler2D gradientMap;
#endif
vec3 getGradientIrradiance( vec3 normal, vec3 lightDirection ) {
	float dotNL = dot( normal, lightDirection );
	vec2 coord = vec2( dotNL * 0.5 + 0.5, 0.0 );
	#ifdef USE_GRADIENTMAP
		return vec3( textureLod( gradientMap, coord, 0.0 ).r );
	#else
		vec2 fw = fwidth( coord ) * 0.5;
		return mix( vec3( 0.7 ), vec3( 1.0 ), smoothstep( 0.7 - fw.x, 0.7 + fw.x, coord.x ) );
	#endif
}`,vs=`#ifdef USE_LIGHTMAP
	uniform sampler2D lightMap;
	uniform float lightMapIntensity;
#endif`,Ss=`LambertMaterial material;
material.diffuseColor = diffuseColor.rgb;
material.specularStrength = specularStrength;`,Es=`varying vec3 vViewPosition;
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
#define RE_IndirectDiffuse		RE_IndirectDiffuse_Lambert`,Ms=`uniform bool receiveShadow;
uniform vec3 ambientLightColor;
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
#if NUM_SUN_LIGHTS > 0
	struct SunLight {
		vec3 direction;
		vec3 color;
	};
	uniform SunLight sunLights[ NUM_SUN_LIGHTS ];
	void getSunLightInfo( const in SunLight sunLight, out IncidentLight light ) {
		light.color = sunLight.color;
		light.direction = sunLight.direction;
		light.visible = true;
	}
#endif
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
	vec3 getHemisphereLightRadiance( const in HemisphereLight hemiLight, const in vec3 radianceVec, const in float roughness ) {
		float alpha = pow2( roughness );
		float t = 2.0 * alpha / ( 1.0 + alpha );
		float dotRL = dot( radianceVec, hemiLight.direction );
		float pixelHalfWidth = 0.5 * length( vec2( dFdx( dotRL ), dFdy( dotRL ) ) );
		float lobeWidth2 = pow2( t ) * ( 1.0 - pow2( dotRL ) );
		float upper = sqrt( pow2( dotRL + pixelHalfWidth ) + lobeWidth2 );
		float lower = sqrt( pow2( dotRL - pixelHalfWidth ) + lobeWidth2 );
		float hemiSpecularWeight = saturate( dotRL / max( upper + lower, 2e-4 ) + 0.5 );
		return mix( hemiLight.groundColor, hemiLight.skyColor, hemiSpecularWeight ) * RECIPROCAL_PI;
	}
#endif
vec3 getIndirectLightRadiance( const in vec3 lookupVec, const in vec3 lookupNormal, const in float roughness ) {
	vec3 radiance = getAmbientLightIrradiance( ambientLightColor ) * RECIPROCAL_PI;
	#if ( NUM_HEMI_LIGHTS > 0 )
		vec3 radianceVec = normalize( mix( lookupVec, lookupNormal, pow4( roughness ) ) );
		#pragma unroll_loop_start
		for ( int i = 0; i < NUM_HEMI_LIGHTS; i ++ ) {
			radiance += getHemisphereLightRadiance( hemisphereLights[ i ], radianceVec, roughness );
		}
		#pragma unroll_loop_end
	#endif
	return radiance;
}
#include <lightprobes_pars_fragment>`,xs=`#ifdef USE_ANISOTROPY
	vec3 getAnisotropyBentNormal( const in vec3 viewDir, const in vec3 normal, const in float roughness, const in vec3 bitangent, const in float anisotropy ) {
		vec3 bentNormal = cross( bitangent, viewDir );
		bentNormal = normalize( cross( bentNormal, bitangent ) );
		return normalize( mix( bentNormal, normal, pow2( pow2( 1.0 - anisotropy * ( 1.0 - roughness ) ) ) ) );
	}
#endif
#ifdef USE_ENVMAP
	vec3 getIBLIrradiance( const in vec3 normal ) {
		#ifdef ENVMAP_TYPE_PMREM
			vec3 worldNormal = transformNormalByInverseViewMatrix( normal, viewMatrix );
			vec4 envMapColor = textureLod( envMap, envMapRotation * worldNormal, ENVMAP_MAX_LOD );
			return PI * envMapColor.rgb * envMapIntensity;
		#else
			return vec3( 0.0 );
		#endif
	}
	vec3 getIBLRadiance( const in vec3 viewDir, const in vec3 normal, const in float roughness ) {
		#ifdef ENVMAP_TYPE_PMREM
			vec3 reflectVec = reflect( - viewDir, normal );
			reflectVec = normalize( mix( reflectVec, normal, pow4( roughness ) ) );
			reflectVec = transformDirectionByInverseViewMatrix( reflectVec, viewMatrix );
			vec4 envMapColor = textureLod( envMap, envMapRotation * reflectVec, roughnessToMip( roughness ) );
			return envMapColor.rgb * envMapIntensity;
		#else
			return vec3( 0.0 );
		#endif
	}
	#ifdef USE_RETROREFLECTION
		vec3 getIBLRetroRadiance( const in vec3 viewDir, const in vec3 normal, const in float roughness ) {
			#ifdef ENVMAP_TYPE_PMREM
				vec3 retroVec = normalize( mix( viewDir, normal, pow4( roughness ) ) );
				retroVec = transformDirectionByInverseViewMatrix( retroVec, viewMatrix );
				vec4 envMapColor = textureLod( envMap, envMapRotation * retroVec, roughnessToMip( roughness ) );
				return envMapColor.rgb * envMapIntensity;
			#else
				return vec3( 0.0 );
			#endif
		}
	#endif
	#ifdef USE_ANISOTROPY
		vec3 getIBLAnisotropyRadiance( const in vec3 viewDir, const in vec3 normal, const in float roughness, const in vec3 bitangent, const in float anisotropy ) {
			#ifdef ENVMAP_TYPE_PMREM
				return getIBLRadiance( viewDir, getAnisotropyBentNormal( viewDir, normal, roughness, bitangent, anisotropy ), roughness );
			#else
				return vec3( 0.0 );
			#endif
		}
		#ifdef USE_RETROREFLECTION
			vec3 getIBLAnisotropyRetroRadiance( const in vec3 viewDir, const in vec3 normal, const in float roughness, const in vec3 bitangent, const in float anisotropy ) {
				#ifdef ENVMAP_TYPE_PMREM
					return getIBLRetroRadiance( viewDir, getAnisotropyBentNormal( viewDir, normal, roughness, bitangent, anisotropy ), roughness );
				#else
					return vec3( 0.0 );
				#endif
			}
		#endif
	#endif
#endif`,Ts=`ToonMaterial material;
material.diffuseColor = diffuseColor.rgb;`,As=`varying vec3 vViewPosition;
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
#define RE_IndirectDiffuse		RE_IndirectDiffuse_Toon`,Rs=`BlinnPhongMaterial material;
material.diffuseColor = diffuseColor.rgb;
material.specularColor = specular;
material.specularShininess = shininess;
material.specularStrength = specularStrength;`,bs=`varying vec3 vViewPosition;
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
#define RE_IndirectDiffuse		RE_IndirectDiffuse_BlinnPhong`,Cs=`PhysicalMaterial material;
material.diffuseColor = diffuseColor.rgb;
material.diffuseContribution = diffuseColor.rgb * ( 1.0 - metalnessFactor );
material.metalness = metalnessFactor;
vec3 dxy = max( abs( dFdx( nonPerturbedNormal ) ), abs( dFdy( nonPerturbedNormal ) ) );
float geometryRoughness = max( max( dxy.x, dxy.y ), dxy.z );
material.roughness = max( roughnessFactor, 0.045 );
material.roughness += geometryRoughness;
material.roughness = min( material.roughness, 1.0 );
#ifdef USE_DIFFUSE_ROUGHNESS
	float diffuseRoughnessFactor = diffuseRoughness;
	#ifdef USE_DIFFUSE_ROUGHNESSMAP
		diffuseRoughnessFactor *= texture2D( diffuseRoughnessMap, vDiffuseRoughnessMapUv ).r;
	#endif
	material.diffuseRoughness = saturate( diffuseRoughnessFactor );
#endif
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
	material.specularColor = min( pow2( ( material.ior - 1.0 ) / ( material.ior + 1.0 ) ) * specularColorFactor, vec3( 1.0 ) ) * specularIntensityFactor;
	material.specularColorBlended = mix( material.specularColor, diffuseColor.rgb, metalnessFactor );
#else
	material.specularColor = vec3( 0.04 );
	material.specularColorBlended = mix( material.specularColor, diffuseColor.rgb, metalnessFactor );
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
	material.clearcoat = saturate( material.clearcoat );	material.clearcoatRoughness = max( material.clearcoatRoughness, 0.045 );
	material.clearcoatRoughness += geometryRoughness;
	material.clearcoatRoughness = min( material.clearcoatRoughness, 1.0 );
#endif
#ifdef USE_DISPERSION
	material.dispersion = dispersion;
#endif
#ifdef USE_RETROREFLECTION
	material.retroreflectivity = retroreflectivity;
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
	material.sheenRoughness = clamp( sheenRoughness, 0.0001, 1.0 );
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
#endif`,Ls=`uniform sampler2D dfgLUT;
struct PhysicalMaterial {
	vec3 diffuseColor;
	vec3 diffuseContribution;
	vec3 specularColor;
	vec3 specularColorBlended;
	float roughness;
	float metalness;
	float specularF90;
	float dispersion;
	vec2 dfg;
	vec3 multiScatteringCompensation;
	#ifdef USE_DIFFUSE_ROUGHNESS
		float diffuseRoughness;
	#endif
	#ifdef USE_RETROREFLECTION
		float retroreflectivity;
	#endif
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
		vec3 iridescenceF0Dielectric;
		vec3 iridescenceF0Metallic;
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
#ifdef USE_DIFFUSE_ROUGHNESS
	const float EON_EPSILON = 1e-7;
	float FON_DirectionalAlbedo( const in float mu, const in float roughness, const in float A ) {
		float muComp = 1.0 - mu;
		float gOverPi = muComp * ( 0.0571085289 + muComp * ( 0.491881867 + muComp * ( - 0.332181442 + muComp * 0.0714429953 ) ) );
		return A * ( 1.0 + roughness * gOverPi );
	}
	vec3 BRDF_EON( const in vec3 lightDir, const in vec3 viewDir, const in vec3 normal, const in vec3 diffuseColor, const in float roughness ) {
		vec3 rho = saturate( diffuseColor );
		if ( roughness <= EON_EPSILON ) return BRDF_Lambert( rho );
		float dotNL = saturate( dot( normal, lightDir ) );
		float dotNV = saturate( dot( normal, viewDir ) );
		float s = dot( lightDir, viewDir ) - dotNL * dotNV;
		float sOverT = ( s > 0.0 ) ? s / max( max( dotNL, dotNV ), EON_EPSILON ) : s;
		float A = 1.0 / ( 1.0 + ( 0.5 - 2.0 / ( 3.0 * PI ) ) * roughness );
		vec3 singleScatter = rho * RECIPROCAL_PI * A * ( 1.0 + roughness * sOverT );
		float averageAlbedo = A * ( 1.0 + ( 2.0 / 3.0 - 28.0 / ( 15.0 * PI ) ) * roughness );
		float albedoV = FON_DirectionalAlbedo( dotNV, roughness, A );
		float albedoL = FON_DirectionalAlbedo( dotNL, roughness, A );
		vec3 rhoMultiScatter = rho * rho * averageAlbedo / max( vec3( EON_EPSILON ), vec3( 1.0 ) - rho * ( 1.0 - averageAlbedo ) );
		vec3 multiScatter = rhoMultiScatter * RECIPROCAL_PI
			* max( EON_EPSILON, 1.0 - albedoV )
			* max( EON_EPSILON, 1.0 - albedoL )
			/ max( EON_EPSILON, 1.0 - averageAlbedo );
		return singleScatter + multiScatter;
	}
	vec3 EON_DirectionalAlbedo( const in vec3 diffuseColor, const in float roughness, const in float dotNV ) {
		vec3 rho = saturate( diffuseColor );
		if ( roughness <= EON_EPSILON ) return rho;
		float A = 1.0 / ( 1.0 + ( 0.5 - 2.0 / ( 3.0 * PI ) ) * roughness );
		float directionalAlbedo = FON_DirectionalAlbedo( dotNV, roughness, A );
		float averageAlbedo = A * ( 1.0 + ( 2.0 / 3.0 - 28.0 / ( 15.0 * PI ) ) * roughness );
		vec3 rhoMultiScatter = rho * rho * averageAlbedo / max( vec3( EON_EPSILON ), vec3( 1.0 ) - rho * ( 1.0 - averageAlbedo ) );
		return rho * directionalAlbedo + rhoMultiScatter * ( 1.0 - directionalAlbedo );
	}
#endif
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
		return 0.5 / max( gv + gl, EPSILON );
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
		float roughness = max( material.clearcoatRoughness, 0.045 );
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
	vec3 f0 = material.specularColorBlended;
	float f90 = material.specularF90;
	float roughness = max( material.roughness, 0.045 );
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
		float alphaT = max( material.alphaT, alpha );
		float V = V_GGX_SmithCorrelated_Anisotropic( alphaT, alpha, dotTV, dotBV, dotTL, dotBL, dotNV, dotNL );
		float D = D_GGX_Anisotropic( alphaT, alpha, dotNH, dotTH, dotBH );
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
	mat3 mat = mInv * transpose( mat3( T1, T2, N ) );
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
	float rInv = 1.0 / ( roughness + 0.1 );
	float a = -1.9362 + 1.0678 * roughness + 0.4573 * r2 - 0.8469 * rInv;
	float b = -0.6014 + 0.5538 * roughness - 0.4670 * r2 - 0.1255 * rInv;
	float DG = exp( a * dotNV + b );
	return saturate( DG );
}
vec3 EnvironmentBRDF( const in vec3 normal, const in vec3 viewDir, const in vec3 specularColor, const in float specularF90, const in float roughness ) {
	float dotNV = saturate( dot( normal, viewDir ) );
	vec2 fab = textureLod( dfgLUT, vec2( roughness, dotNV ), 0.0 ).rg;
	return specularColor * fab.x + specularF90 * fab.y;
}
#ifdef USE_IRIDESCENCE
void computeMultiscatteringIridescence( const in vec2 fab, const in vec3 specularColor, const in float specularF90, const in float iridescence, const in vec3 iridescenceF0, inout vec3 singleScatter, inout vec3 multiScatter ) {
#else
void computeMultiscattering( const in vec2 fab, const in vec3 specularColor, const in float specularF90, inout vec3 singleScatter, inout vec3 multiScatter ) {
#endif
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
		vec4 t1 = textureLod( ltc_1, uv, 0.0 );
		vec4 t2 = textureLod( ltc_2, uv, 0.0 );
		mat3 mInv = mat3(
			vec3( t1.x, 0, t1.y ),
			vec3(    0, 1,    0 ),
			vec3( t1.z, 0, t1.w )
		);
		vec3 fresnel = ( material.specularColorBlended * t2.x + ( material.specularF90 - material.specularColorBlended ) * t2.y );
		reflectedLight.directSpecular += lightColor * fresnel * LTC_Evaluate( normal, viewDir, position, mInv, rectCoords );
		reflectedLight.directDiffuse += lightColor * material.diffuseContribution * LTC_Evaluate( normal, viewDir, position, mat3( 1.0 ), rectCoords );
		#ifdef USE_CLEARCOAT
			vec3 Ncc = geometryClearcoatNormal;
			vec2 uvClearcoat = LTC_Uv( Ncc, viewDir, material.clearcoatRoughness );
			vec4 t1Clearcoat = textureLod( ltc_1, uvClearcoat, 0.0 );
			vec4 t2Clearcoat = textureLod( ltc_2, uvClearcoat, 0.0 );
			mat3 mInvClearcoat = mat3(
				vec3( t1Clearcoat.x, 0, t1Clearcoat.y ),
				vec3(             0, 1,             0 ),
				vec3( t1Clearcoat.z, 0, t1Clearcoat.w )
			);
			vec3 fresnelClearcoat = material.clearcoatF0 * t2Clearcoat.x + ( material.clearcoatF90 - material.clearcoatF0 ) * t2Clearcoat.y;
			clearcoatSpecularDirect += lightColor * fresnelClearcoat * LTC_Evaluate( Ncc, viewDir, position, mInvClearcoat, rectCoords );
		#endif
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
 
 		float sheenAlbedoV = IBLSheenBRDF( geometryNormal, geometryViewDir, material.sheenRoughness );
 		float sheenAlbedoL = IBLSheenBRDF( geometryNormal, directLight.direction, material.sheenRoughness );
 
 		float sheenEnergyComp = 1.0 - max3( material.sheenColor ) * max( sheenAlbedoV, sheenAlbedoL );
 
 		irradiance *= sheenEnergyComp;
 
 	#endif
	vec3 specularBRDF = BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, material );
	#ifdef USE_RETROREFLECTION
		vec3 retroViewDir = reflect( - geometryViewDir, geometryNormal );
		vec3 retroSpecularBRDF = BRDF_GGX( directLight.direction, retroViewDir, geometryNormal, material );
		specularBRDF = mix( specularBRDF, retroSpecularBRDF, saturate( material.retroreflectivity ) );
	#endif
	reflectedLight.directSpecular += irradiance * specularBRDF * material.multiScatteringCompensation;
	vec3 halfDir = normalize( directLight.direction + geometryViewDir );
	float dotVH = saturate( dot( geometryViewDir, halfDir ) );
	vec3 F = F_Schlick( material.specularColor, material.specularF90, dotVH );
	#ifdef USE_RETROREFLECTION
		vec3 retroHalfDir = normalize( directLight.direction + retroViewDir );
		float dotRetroVH = saturate( dot( retroViewDir, retroHalfDir ) );
		vec3 retroF = F_Schlick( material.specularColor, material.specularF90, dotRetroVH );
		F = mix( F, retroF, saturate( material.retroreflectivity ) );
	#endif
	#ifdef USE_DIFFUSE_ROUGHNESS
		vec3 diffuseBRDF = BRDF_EON( directLight.direction, geometryViewDir, geometryNormal, material.diffuseColor, material.diffuseRoughness ) * ( 1.0 - material.metalness );
	#else
		vec3 diffuseBRDF = BRDF_Lambert( material.diffuseContribution );
	#endif
	reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );
}
void RE_IndirectDiffuse_Physical( const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
	vec3 singleScattering = vec3( 0.0 );
	vec3 multiScattering = vec3( 0.0 );
	#ifdef USE_IRIDESCENCE
		computeMultiscatteringIridescence( material.dfg, material.specularColor, material.specularF90, material.iridescence, material.iridescenceF0Dielectric, singleScattering, multiScattering );
	#else
		computeMultiscattering( material.dfg, material.specularColor, material.specularF90, singleScattering, multiScattering );
	#endif
	#ifdef USE_DIFFUSE_ROUGHNESS
		float dotNV = saturate( dot( geometryNormal, geometryViewDir ) );
		vec3 diffuseAlbedo = EON_DirectionalAlbedo( material.diffuseColor, material.diffuseRoughness, dotNV ) * ( 1.0 - material.metalness );
		vec3 diffuse = irradiance * RECIPROCAL_PI * diffuseAlbedo * ( 1.0 - singleScattering - multiScattering );
	#else
		vec3 diffuse = irradiance * BRDF_Lambert( material.diffuseContribution ) * ( 1.0 - singleScattering - multiScattering );
	#endif
	#ifdef USE_SHEEN
		float sheenAlbedo = IBLSheenBRDF( geometryNormal, geometryViewDir, material.sheenRoughness );
		sheenSpecularIndirect += irradiance * material.sheenColor * sheenAlbedo * RECIPROCAL_PI;
		float sheenEnergyComp = 1.0 - max3( material.sheenColor ) * sheenAlbedo;
		diffuse *= sheenEnergyComp;
	#endif
	reflectedLight.indirectDiffuse += diffuse;
}
void RE_IndirectSpecular_Physical( const in vec3 radiance, const in vec3 clearcoatRadiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
	#ifdef USE_CLEARCOAT
		clearcoatSpecularIndirect += clearcoatRadiance * EnvironmentBRDF( geometryClearcoatNormal, geometryViewDir, material.clearcoatF0, material.clearcoatF90, material.clearcoatRoughness );
	#endif
	vec3 singleScatteringDielectric = vec3( 0.0 );
	vec3 multiScatteringDielectric = vec3( 0.0 );
	vec3 singleScatteringMetallic = vec3( 0.0 );
	vec3 multiScatteringMetallic = vec3( 0.0 );
	#ifdef USE_IRIDESCENCE
		computeMultiscatteringIridescence( material.dfg, material.specularColor, material.specularF90, material.iridescence, material.iridescenceF0Dielectric, singleScatteringDielectric, multiScatteringDielectric );
		computeMultiscatteringIridescence( material.dfg, material.diffuseColor, material.specularF90, material.iridescence, material.iridescenceF0Metallic, singleScatteringMetallic, multiScatteringMetallic );
	#else
		computeMultiscattering( material.dfg, material.specularColor, material.specularF90, singleScatteringDielectric, multiScatteringDielectric );
		computeMultiscattering( material.dfg, material.diffuseColor, material.specularF90, singleScatteringMetallic, multiScatteringMetallic );
	#endif
	vec3 singleScattering = mix( singleScatteringDielectric, singleScatteringMetallic, material.metalness );
	vec3 multiScattering = mix( multiScatteringDielectric, multiScatteringMetallic, material.metalness );
	vec3 indirectSpecular = radiance * ( singleScattering + multiScattering );
	#ifdef USE_SHEEN
		float sheenAlbedo = IBLSheenBRDF( geometryNormal, geometryViewDir, material.sheenRoughness );
		float sheenEnergyComp = 1.0 - max3( material.sheenColor ) * sheenAlbedo;
		indirectSpecular *= sheenEnergyComp;
	#endif
	reflectedLight.indirectSpecular += indirectSpecular;
}
#define RE_Direct				RE_Direct_Physical
#define RE_Direct_RectArea		RE_Direct_RectArea_Physical
#define RE_IndirectDiffuse		RE_IndirectDiffuse_Physical
#define RE_IndirectSpecular		RE_IndirectSpecular_Physical
float computeSpecularOcclusion( const in float dotNV, const in float ambientOcclusion, const in float roughness ) {
	return saturate( pow( dotNV + ambientOcclusion, exp2( - 16.0 * roughness - 1.0 ) ) - 1.0 + ambientOcclusion );
}
vec3 computeMultiBounceOcclusion( const in float visibility, const in vec3 albedo ) {
	vec3 a = 2.0404 * albedo - 0.3324;
	vec3 b = - 4.7951 * albedo + 0.6417;
	vec3 c = 2.7552 * albedo + 0.6903;
	return max( vec3( visibility ), ( ( visibility * a + b ) * visibility + c ) * visibility );
}`,Ps=`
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
		vec3 iridescenceFresnelDielectric = evalIridescence( 1.0, material.iridescenceIOR, dotNVi, material.iridescenceThickness, material.specularColor );
		vec3 iridescenceFresnelMetallic = evalIridescence( 1.0, material.iridescenceIOR, dotNVi, material.iridescenceThickness, material.diffuseColor );
		material.iridescenceFresnel = mix( iridescenceFresnelDielectric, iridescenceFresnelMetallic, material.metalness );
		material.iridescenceF0Dielectric = Schlick_to_F0( iridescenceFresnelDielectric, 1.0, dotNVi );
		material.iridescenceF0Metallic = Schlick_to_F0( iridescenceFresnelMetallic, 1.0, dotNVi );
	}
#endif
#ifdef STANDARD
	float dotNVms = saturate( dot( geometryNormal, geometryViewDir ) );
	material.dfg = textureLod( dfgLUT, vec2( material.roughness, dotNVms ), 0.0 ).rg;
	#if ( NUM_SUN_LIGHTS > 0 || NUM_DIR_LIGHTS > 0 || NUM_POINT_LIGHTS > 0 || NUM_SPOT_LIGHTS > 0 )
		float EssMs = material.dfg.x + material.dfg.y;
		material.multiScatteringCompensation = 1.0 + material.specularColorBlended * ( 1.0 / EssMs - 1.0 );
	#endif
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
		#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_POINT_LIGHT_SHADOWS ) && ( defined( SHADOWMAP_TYPE_PCF ) || defined( SHADOWMAP_TYPE_BASIC ) )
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
#if ( NUM_SUN_LIGHTS > 0 ) && defined( RE_Direct )
	SunLight sunLight;
	#if defined( USE_SHADOWMAP ) && NUM_SUN_LIGHT_SHADOWS > 0
	SunLightShadow sunLightShadow;
	#endif
	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_SUN_LIGHTS; i ++ ) {
		sunLight = sunLights[ i ];
		getSunLightInfo( sunLight, directLight );
		#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_SUN_LIGHT_SHADOWS )
		sunLightShadow = sunLightShadows[ i ];
		directLight.color *= ( directLight.visible && receiveShadow ) ? getSunShadow( sunShadowMap[ i ], sunLightShadow, UNROLLED_LOOP_INDEX ) : 1.0;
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
	vec3 irradiance = getAmbientLightIrradiance( ambientLightColor );
	#if ( NUM_HEMI_LIGHTS > 0 )
		#pragma unroll_loop_start
		for ( int i = 0; i < NUM_HEMI_LIGHTS; i ++ ) {
			irradiance += getHemisphereLightIrradiance( hemisphereLights[ i ], geometryNormal );
		}
		#pragma unroll_loop_end
	#endif
	#if NUM_LIGHT_PROBE_GRIDS > 0
		vec3 probeWorldPos = ( ( vec4( geometryPosition, 1.0 ) - viewMatrix[ 3 ] ) * viewMatrix ).xyz;
		vec3 probeWorldNormal = transformNormalByInverseViewMatrix( geometryNormal, viewMatrix );
		int probeGrid = - 1;
		#pragma unroll_loop_start
		for ( int i = 0; i < NUM_LIGHT_PROBE_GRIDS; i ++ ) {
			if ( isInsideLightProbeGrid( probeWorldPos, probeWorldNormal, probesMin[ i ], probesMax[ i ], probesResolution[ i ] ) ) probeGrid = UNROLLED_LOOP_INDEX;
		}
		#pragma unroll_loop_end
		#pragma unroll_loop_start
		for ( int i = 0; i < NUM_LIGHT_PROBE_GRIDS; i ++ ) {
			if ( probeGrid == UNROLLED_LOOP_INDEX ) irradiance += getLightProbeGridIrradiance( probesSH[ i ], probesMin[ i ], probesMax[ i ], probesResolution[ i ], probeWorldPos, probeWorldNormal ) * probesIntensity[ i ];
		}
		#pragma unroll_loop_end
	#endif
#endif
#if defined( RE_IndirectSpecular )
	#ifdef USE_ANISOTROPY
		vec3 radianceNormal = getAnisotropyBentNormal( geometryViewDir, geometryNormal, material.roughness, material.anisotropyB, material.anisotropy );
	#else
		vec3 radianceNormal = geometryNormal;
	#endif
	vec3 radiance = getIndirectLightRadiance( reflect( - geometryViewDir, radianceNormal ), radianceNormal, material.roughness );
	#ifdef USE_RETROREFLECTION
		radiance = mix( radiance, getIndirectLightRadiance( geometryViewDir, radianceNormal, material.roughness ), saturate( material.retroreflectivity ) );
	#endif
	vec3 clearcoatRadiance = vec3( 0.0 );
	#ifdef USE_CLEARCOAT
		clearcoatRadiance += getIndirectLightRadiance( reflect( - geometryViewDir, geometryClearcoatNormal ), geometryClearcoatNormal, material.clearcoatRoughness );
	#endif
#endif`,Ds=`#if defined( RE_IndirectDiffuse )
	#ifdef USE_LIGHTMAP
		vec4 lightMapTexel = texture2D( lightMap, vLightMapUv );
		vec3 lightMapIrradiance = lightMapTexel.rgb * lightMapIntensity;
		irradiance += lightMapIrradiance;
	#endif
	#if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_PMREM )
		#if defined( STANDARD ) || defined( LAMBERT ) || defined( PHONG )
			irradiance += getIBLIrradiance( geometryNormal );
		#endif
	#endif
#endif
#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
	#ifdef USE_ANISOTROPY
		vec3 iblRadiance = getIBLAnisotropyRadiance( geometryViewDir, geometryNormal, material.roughness, material.anisotropyB, material.anisotropy );
	#else
		vec3 iblRadiance = getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );
	#endif
	#ifdef USE_RETROREFLECTION
		#ifdef USE_ANISOTROPY
			vec3 retroIBLRadiance = getIBLAnisotropyRetroRadiance( geometryViewDir, geometryNormal, material.roughness, material.anisotropyB, material.anisotropy );
		#else
			vec3 retroIBLRadiance = getIBLRetroRadiance( geometryViewDir, geometryNormal, material.roughness );
		#endif
		iblRadiance = mix( iblRadiance, retroIBLRadiance, saturate( material.retroreflectivity ) );
	#endif
	radiance += iblRadiance;
	#ifdef USE_CLEARCOAT
		clearcoatRadiance += getIBLRadiance( geometryViewDir, geometryClearcoatNormal, material.clearcoatRoughness );
	#endif
#endif`,ws=`#if defined( RE_IndirectDiffuse )
	RE_IndirectDiffuse( irradiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
#endif
#if defined( RE_IndirectSpecular )
	RE_IndirectSpecular( radiance, clearcoatRadiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
#endif`,Us=`#if NUM_LIGHT_PROBE_GRIDS > 0
uniform highp sampler3D probesSH[ NUM_LIGHT_PROBE_GRIDS ];
uniform vec3 probesMin[ NUM_LIGHT_PROBE_GRIDS ];
uniform vec3 probesMax[ NUM_LIGHT_PROBE_GRIDS ];
uniform vec3 probesResolution[ NUM_LIGHT_PROBE_GRIDS ];
uniform float probesIntensity[ NUM_LIGHT_PROBE_GRIDS ];
bool isInsideLightProbeGrid( vec3 worldPos, vec3 worldNormal, vec3 probesMin, vec3 probesMax, vec3 probesResolution ) {
	vec3 spacing = ( probesMax - probesMin ) / probesResolution;
	vec3 samplePos = worldPos + worldNormal * spacing * 0.5 * step( 1.5, probesResolution );
	vec3 margin = spacing * 0.01;
	return all( greaterThanEqual( samplePos, probesMin - margin ) ) && all( lessThanEqual( samplePos, probesMax + margin ) );
}
vec3 getLightProbeGridIrradiance( highp sampler3D probesSH, vec3 probesMin, vec3 probesMax, vec3 probesResolution, vec3 worldPos, vec3 worldNormal ) {
	vec3 res = probesResolution;
	vec3 gridRange = probesMax - probesMin;
	vec3 probeSpacing = gridRange / res;
	vec3 samplePos = worldPos + worldNormal * probeSpacing * 0.5;
	vec3 uvw = clamp( ( samplePos - probesMin ) / gridRange, 0.5 / res, 1.0 - 0.5 / res );
	float nz          = res.z;
	float paddedSlices = nz + 2.0;
	float atlasDepth  = 7.0 * paddedSlices;
	float uvZBase     = uvw.z * nz + 1.0;
	vec4 s0 = textureLod( probesSH, vec3( uvw.xy, ( uvZBase                       ) / atlasDepth ), 0.0 );
	vec4 s1 = textureLod( probesSH, vec3( uvw.xy, ( uvZBase +       paddedSlices   ) / atlasDepth ), 0.0 );
	vec4 s2 = textureLod( probesSH, vec3( uvw.xy, ( uvZBase + 2.0 * paddedSlices   ) / atlasDepth ), 0.0 );
	vec4 s3 = textureLod( probesSH, vec3( uvw.xy, ( uvZBase + 3.0 * paddedSlices   ) / atlasDepth ), 0.0 );
	vec4 s4 = textureLod( probesSH, vec3( uvw.xy, ( uvZBase + 4.0 * paddedSlices   ) / atlasDepth ), 0.0 );
	vec4 s5 = textureLod( probesSH, vec3( uvw.xy, ( uvZBase + 5.0 * paddedSlices   ) / atlasDepth ), 0.0 );
	vec4 s6 = textureLod( probesSH, vec3( uvw.xy, ( uvZBase + 6.0 * paddedSlices   ) / atlasDepth ), 0.0 );
	vec3 c0 = s0.xyz;
	vec3 c1 = vec3( s0.w, s1.xy );
	vec3 c2 = vec3( s1.zw, s2.x );
	vec3 c3 = s2.yzw;
	vec3 c4 = s3.xyz;
	vec3 c5 = vec3( s3.w, s4.xy );
	vec3 c6 = vec3( s4.zw, s5.x );
	vec3 c7 = s5.yzw;
	vec3 c8 = s6.xyz;
	float x = worldNormal.x, y = worldNormal.y, z = worldNormal.z;
	vec3 result = c0 * 0.886227;
	result += c1 * 2.0 * 0.511664 * y;
	result += c2 * 2.0 * 0.511664 * z;
	result += c3 * 2.0 * 0.511664 * x;
	result += c4 * 2.0 * 0.429043 * x * y;
	result += c5 * 2.0 * 0.429043 * y * z;
	result += c6 * ( 0.743125 * z * z - 0.247708 );
	result += c7 * 2.0 * 0.429043 * x * z;
	result += c8 * 0.429043 * ( x * x - y * y );
	return max( result, vec3( 0.0 ) );
}
#endif`,Ns=`#if defined( USE_LOGARITHMIC_DEPTH_BUFFER )
	gl_FragDepth = vIsPerspective == 0.0 ? gl_FragCoord.z : log2( vFragDepth ) * logDepthBufFC * 0.5;
#endif`,Is=`#if defined( USE_LOGARITHMIC_DEPTH_BUFFER )
	uniform float logDepthBufFC;
	varying float vFragDepth;
	varying float vIsPerspective;
#endif`,ys=`#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
	varying float vFragDepth;
	varying float vIsPerspective;
#endif`,Fs=`#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
	vFragDepth = 1.0 + gl_Position.w;
	vIsPerspective = float( isPerspectiveMatrix( projectionMatrix ) );
#endif`,Os=`#ifdef USE_MAP
	vec4 sampledDiffuseColor = texture2D( map, vMapUv );
	#ifdef DECODE_VIDEO_TEXTURE
		sampledDiffuseColor = sRGBTransferEOTF( sampledDiffuseColor );
	#endif
	diffuseColor *= sampledDiffuseColor;
#endif`,Bs=`#ifdef USE_MAP
	uniform sampler2D map;
#endif`,Gs=`#if defined( USE_MAP ) || defined( USE_ALPHAMAP )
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
#endif`,Hs=`#if defined( USE_POINTS_UV )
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
#endif`,Vs=`float metalnessFactor = metalness;
#ifdef USE_METALNESSMAP
	vec4 texelMetalness = texture2D( metalnessMap, vMetalnessMapUv );
	metalnessFactor *= texelMetalness.b;
#endif`,Ws=`#ifdef USE_METALNESSMAP
	uniform sampler2D metalnessMap;
#endif`,ks=`#ifdef USE_INSTANCING_MORPH
	float morphTargetInfluences[ MORPHTARGETS_COUNT ];
	float morphTargetBaseInfluence = texelFetch( morphTexture, ivec2( 0, gl_InstanceID ), 0 ).r;
	for ( int i = 0; i < MORPHTARGETS_COUNT; i ++ ) {
		morphTargetInfluences[i] =  texelFetch( morphTexture, ivec2( i + 1, gl_InstanceID ), 0 ).r;
	}
#endif`,zs=`#if defined( USE_MORPHCOLORS )
	#if defined( USE_COLOR_ALPHA )
		vColor *= morphTargetBaseInfluence;
	#elif defined( USE_COLOR )
		vColor.rgb *= morphTargetBaseInfluence;
	#endif
	for ( int i = 0; i < MORPHTARGETS_COUNT; i ++ ) {
		#if defined( USE_COLOR_ALPHA )
			if ( morphTargetInfluences[ i ] != 0.0 ) vColor += getMorph( gl_VertexID, i, 2 ) * morphTargetInfluences[ i ];
		#elif defined( USE_COLOR )
			if ( morphTargetInfluences[ i ] != 0.0 ) vColor.rgb += getMorph( gl_VertexID, i, 2 ).rgb * morphTargetInfluences[ i ];
		#endif
	}
#endif`,Xs=`#ifdef USE_MORPHNORMALS
	objectNormal *= morphTargetBaseInfluence;
	for ( int i = 0; i < MORPHTARGETS_COUNT; i ++ ) {
		if ( morphTargetInfluences[ i ] != 0.0 ) objectNormal += getMorph( gl_VertexID, i, 1 ).xyz * morphTargetInfluences[ i ];
	}
#endif`,qs=`#ifdef USE_MORPHTARGETS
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
#endif`,Ks=`#ifdef USE_MORPHTARGETS
	transformed *= morphTargetBaseInfluence;
	for ( int i = 0; i < MORPHTARGETS_COUNT; i ++ ) {
		if ( morphTargetInfluences[ i ] != 0.0 ) transformed += getMorph( gl_VertexID, i, 0 ).xyz * morphTargetInfluences[ i ];
	}
#endif`,Ys=`float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;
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
	#ifdef DOUBLE_SIDED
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
	#ifdef DOUBLE_SIDED
		tbn2[0] *= faceDirection;
		tbn2[1] *= faceDirection;
	#endif
#endif
vec3 nonPerturbedNormal = normal;`,Zs=`#ifdef USE_NORMALMAP_OBJECTSPACE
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
	#if defined( USE_PACKED_NORMALMAP )
		mapN = vec3( mapN.xy, sqrt( saturate( 1.0 - dot( mapN.xy, mapN.xy ) ) ) );
	#endif
	mapN.xy *= normalScale;
	normal = normalize( tbn * mapN );
#elif defined( USE_BUMPMAP )
	normal = perturbNormalArb( - vViewPosition, normal, dHdxy_fwd(), faceDirection );
#endif`,$s=`#ifndef FLAT_SHADED
	varying vec3 vNormal;
	#ifdef USE_TANGENT
		varying vec3 vTangent;
		varying vec3 vBitangent;
	#endif
#endif`,Qs=`#ifndef FLAT_SHADED
	varying vec3 vNormal;
	#ifdef USE_TANGENT
		varying vec3 vTangent;
		varying vec3 vBitangent;
	#endif
#endif`,Js=`#ifndef FLAT_SHADED
	vNormal = normalize( transformedNormal );
	#ifdef USE_TANGENT
		vTangent = normalize( transformedTangent );
		vBitangent = normalize( cross( vNormal, vTangent ) * tangent.w );
		#ifdef FLIP_SIDED
			vBitangent = - vBitangent;
		#endif
	#endif
#endif`,js=`#ifdef USE_NORMALMAP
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
#endif`,el=`#ifdef USE_CLEARCOAT
	vec3 clearcoatNormal = nonPerturbedNormal;
#endif`,tl=`#ifdef USE_CLEARCOAT_NORMALMAP
	vec3 clearcoatMapN = texture2D( clearcoatNormalMap, vClearcoatNormalMapUv ).xyz * 2.0 - 1.0;
	clearcoatMapN.xy *= clearcoatNormalScale;
	clearcoatNormal = normalize( tbn2 * clearcoatMapN );
#endif`,nl=`#ifdef USE_CLEARCOATMAP
	uniform sampler2D clearcoatMap;
#endif
#ifdef USE_CLEARCOAT_NORMALMAP
	uniform sampler2D clearcoatNormalMap;
	uniform vec2 clearcoatNormalScale;
#endif
#ifdef USE_CLEARCOAT_ROUGHNESSMAP
	uniform sampler2D clearcoatRoughnessMap;
#endif`,il=`#ifdef USE_IRIDESCENCEMAP
	uniform sampler2D iridescenceMap;
#endif
#ifdef USE_IRIDESCENCE_THICKNESSMAP
	uniform sampler2D iridescenceThicknessMap;
#endif`,rl=`#ifdef OPAQUE
diffuseColor.a = 1.0;
#endif
#ifdef USE_TRANSMISSION
diffuseColor.a *= material.transmissionAlpha;
#endif
gl_FragColor = vec4( outgoingLight, diffuseColor.a );`,al=`vec3 packNormalToRGB( const in vec3 normal ) {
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
	#ifdef USE_REVERSED_DEPTH_BUFFER
	
		return depth * ( far - near ) - far;
	#else
		return depth * ( near - far ) - near;
	#endif
}
float viewZToPerspectiveDepth( const in float viewZ, const in float near, const in float far ) {
	return ( ( near + viewZ ) * far ) / ( ( far - near ) * viewZ );
}
float perspectiveDepthToViewZ( const in float depth, const in float near, const in float far ) {
	
	#ifdef USE_REVERSED_DEPTH_BUFFER
		return ( near * far ) / ( ( near - far ) * depth - near );
	#else
		return ( near * far ) / ( ( far - near ) * depth - far );
	#endif
}`,ol=`#ifdef PREMULTIPLIED_ALPHA
	gl_FragColor.rgb *= gl_FragColor.a;
#endif`,sl=`vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
	mvPosition = batchingMatrix * mvPosition;
#endif
#ifdef USE_INSTANCING
	mvPosition = instanceMatrix * mvPosition;
#endif
mvPosition = modelViewMatrix * mvPosition;
gl_Position = projectionMatrix * mvPosition;`,ll=`#ifdef DITHERING
	gl_FragColor.rgb = dithering( gl_FragColor.rgb );
#endif`,cl=`#ifdef DITHERING
	vec3 dithering( vec3 color ) {
		float grid_position = rand( gl_FragCoord.xy );
		vec3 dither_shift_RGB = vec3( 0.25 / 255.0, -0.25 / 255.0, 0.25 / 255.0 );
		dither_shift_RGB = mix( 2.0 * dither_shift_RGB, -2.0 * dither_shift_RGB, grid_position );
		return color + dither_shift_RGB;
	}
#endif`,fl=`float roughnessFactor = roughness;
#ifdef USE_ROUGHNESSMAP
	vec4 texelRoughness = texture2D( roughnessMap, vRoughnessMapUv );
	roughnessFactor *= texelRoughness.g;
#endif`,dl=`#ifdef USE_ROUGHNESSMAP
	uniform sampler2D roughnessMap;
#endif`,ul=`#if NUM_SPOT_LIGHT_COORDS > 0
	varying vec4 vSpotLightCoord[ NUM_SPOT_LIGHT_COORDS ];
#endif
#if NUM_SPOT_LIGHT_MAPS > 0
	uniform sampler2D spotLightMap[ NUM_SPOT_LIGHT_MAPS ];
#endif
#ifdef USE_SHADOWMAP
	#if NUM_SUN_LIGHT_SHADOWS > 0
		#define SUN_LIGHT_CASCADES 2
		#if defined( SHADOWMAP_TYPE_PCF )
			uniform sampler2DShadow sunShadowMap[ NUM_SUN_LIGHT_SHADOWS ];
		#else
			uniform sampler2D sunShadowMap[ NUM_SUN_LIGHT_SHADOWS ];
		#endif
		uniform mat4 sunShadowMatrix[ NUM_SUN_LIGHT_SHADOWS * SUN_LIGHT_CASCADES ];
		uniform vec4 sunShadowCascade[ NUM_SUN_LIGHT_SHADOWS * SUN_LIGHT_CASCADES ];
		varying vec4 vSunShadowWorldPosition;
		varying vec3 vSunShadowWorldNormal;
		struct SunLightShadow {
			float shadowIntensity;
			float shadowBias;
			float shadowNormalBias;
			float shadowRadius;
			vec2 shadowMapSize;
		};
		uniform SunLightShadow sunLightShadows[ NUM_SUN_LIGHT_SHADOWS ];
	#endif
	#if NUM_DIR_LIGHT_SHADOWS > 0
		#if defined( SHADOWMAP_TYPE_PCF )
			uniform sampler2DShadow directionalShadowMap[ NUM_DIR_LIGHT_SHADOWS ];
		#else
			uniform sampler2D directionalShadowMap[ NUM_DIR_LIGHT_SHADOWS ];
		#endif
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
		#if defined( SHADOWMAP_TYPE_PCF )
			uniform sampler2DShadow spotShadowMap[ NUM_SPOT_LIGHT_SHADOWS ];
		#else
			uniform sampler2D spotShadowMap[ NUM_SPOT_LIGHT_SHADOWS ];
		#endif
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
		#if defined( SHADOWMAP_TYPE_PCF )
			uniform samplerCubeShadow pointShadowMap[ NUM_POINT_LIGHT_SHADOWS ];
		#elif defined( SHADOWMAP_TYPE_BASIC )
			uniform samplerCube pointShadowMap[ NUM_POINT_LIGHT_SHADOWS ];
		#endif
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
	#if defined( SHADOWMAP_TYPE_PCF )
		float interleavedGradientNoise( vec2 position ) {
			return fract( 52.9829189 * fract( dot( position, vec2( 0.06711056, 0.00583715 ) ) ) );
		}
		vec2 vogelDiskSample( int sampleIndex, int samplesCount, float phi ) {
			const float goldenAngle = 2.399963229728653;
			float r = sqrt( ( float( sampleIndex ) + 0.5 ) / float( samplesCount ) );
			float theta = float( sampleIndex ) * goldenAngle + phi;
			return vec2( cos( theta ), sin( theta ) ) * r;
		}
	#endif
	#if defined( SHADOWMAP_TYPE_PCF )
		float getShadow( sampler2DShadow shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {
			float shadow = 1.0;
			shadowCoord.xyz /= shadowCoord.w;
			#ifdef USE_REVERSED_DEPTH_BUFFER
				shadowCoord.z -= shadowBias;
			#else
				shadowCoord.z += shadowBias;
			#endif
			bool inFrustum = shadowCoord.x >= 0.0 && shadowCoord.x <= 1.0 && shadowCoord.y >= 0.0 && shadowCoord.y <= 1.0;
			bool frustumTest = inFrustum && shadowCoord.z <= 1.0;
			if ( frustumTest ) {
				vec2 texelSize = vec2( 1.0 ) / shadowMapSize;
				vec2 radius = shadowRadius * texelSize;
				float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;
				shadow = (
					texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( 0, 5, phi ) * radius, shadowCoord.z ) ) +
					texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( 1, 5, phi ) * radius, shadowCoord.z ) ) +
					texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( 2, 5, phi ) * radius, shadowCoord.z ) ) +
					texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( 3, 5, phi ) * radius, shadowCoord.z ) ) +
					texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( 4, 5, phi ) * radius, shadowCoord.z ) )
				) * 0.2;
			}
			return mix( 1.0, shadow, shadowIntensity );
		}
	#elif defined( SHADOWMAP_TYPE_VSM )
		float getShadow( sampler2D shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {
			float shadow = 1.0;
			shadowCoord.xyz /= shadowCoord.w;
			#ifdef USE_REVERSED_DEPTH_BUFFER
				shadowCoord.z -= shadowBias;
			#else
				shadowCoord.z += shadowBias;
			#endif
			bool inFrustum = shadowCoord.x >= 0.0 && shadowCoord.x <= 1.0 && shadowCoord.y >= 0.0 && shadowCoord.y <= 1.0;
			bool frustumTest = inFrustum && shadowCoord.z <= 1.0;
			if ( frustumTest ) {
				vec2 distribution = textureLod( shadowMap, shadowCoord.xy, 0.0 ).rg;
				float mean = distribution.x;
				float variance = distribution.y * distribution.y;
				#ifdef USE_REVERSED_DEPTH_BUFFER
					float hard_shadow = step( mean, shadowCoord.z );
				#else
					float hard_shadow = step( shadowCoord.z, mean );
				#endif
				
				if ( hard_shadow == 1.0 ) {
					shadow = 1.0;
				} else {
					variance = max( variance, 0.0000001 );
					float d = shadowCoord.z - mean;
					float p_max = variance / ( variance + d * d );
					p_max = clamp( ( p_max - 0.3 ) / 0.65, 0.0, 1.0 );
					shadow = max( hard_shadow, p_max );
				}
			}
			return mix( 1.0, shadow, shadowIntensity );
		}
	#else
		float getShadow( sampler2D shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {
			float shadow = 1.0;
			shadowCoord.xyz /= shadowCoord.w;
			#ifdef USE_REVERSED_DEPTH_BUFFER
				shadowCoord.z -= shadowBias;
			#else
				shadowCoord.z += shadowBias;
			#endif
			bool inFrustum = shadowCoord.x >= 0.0 && shadowCoord.x <= 1.0 && shadowCoord.y >= 0.0 && shadowCoord.y <= 1.0;
			bool frustumTest = inFrustum && shadowCoord.z <= 1.0;
			if ( frustumTest ) {
				float depth = textureLod( shadowMap, shadowCoord.xy, 0.0 ).r;
				#ifdef USE_REVERSED_DEPTH_BUFFER
					shadow = step( depth, shadowCoord.z );
				#else
					shadow = step( shadowCoord.z, depth );
				#endif
			}
			return mix( 1.0, shadow, shadowIntensity );
		}
	#endif
	#if NUM_SUN_LIGHT_SHADOWS > 0
		float getSunShadow(
			#if defined( SHADOWMAP_TYPE_PCF )
				sampler2DShadow shadowMap,
			#else
				sampler2D shadowMap,
			#endif
			SunLightShadow sunLightShadow,
			int shadowIndex
		) {
			vec4 shadowWorldPosition = vec4( vSunShadowWorldPosition.xyz + vSunShadowWorldNormal * sunLightShadow.shadowNormalBias, 1.0 );
			float viewDepth = vSunShadowWorldPosition.w;
			int cascadeOffset = shadowIndex * SUN_LIGHT_CASCADES;
			float shadow = 1.0;
			for ( int i = SUN_LIGHT_CASCADES - 1; i >= 0; i -- ) {
				vec4 cascade = sunShadowCascade[ cascadeOffset + i ];
				if ( viewDepth >= cascade.x && viewDepth < cascade.y ) {
					float cascadeShadow = getShadow(
						shadowMap,
						sunLightShadow.shadowMapSize,
						sunLightShadow.shadowIntensity,
						sunLightShadow.shadowBias,
						sunLightShadow.shadowRadius,
						sunShadowMatrix[ cascadeOffset + i ] * shadowWorldPosition
					);
					shadow = mix( cascadeShadow, shadow, smoothstep( cascade.z, cascade.y, viewDepth ) );
				}
			}
			return shadow;
		}
	#endif
	#if NUM_POINT_LIGHT_SHADOWS > 0
	#if defined( SHADOWMAP_TYPE_PCF )
	float getPointShadow( samplerCubeShadow shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord, float shadowCameraNear, float shadowCameraFar ) {
		float shadow = 1.0;
		vec3 lightToPosition = shadowCoord.xyz;
		vec3 bd3D = normalize( lightToPosition );
		vec3 absVec = abs( lightToPosition );
		float viewSpaceZ = max( max( absVec.x, absVec.y ), absVec.z );
		if ( viewSpaceZ - shadowCameraFar <= 0.0 && viewSpaceZ - shadowCameraNear >= 0.0 ) {
			float lightDistance = length( lightToPosition );
			float depthRange = shadowCameraFar - shadowCameraNear;
			#ifdef USE_REVERSED_DEPTH_BUFFER
				float depthA = - shadowCameraNear / depthRange - shadowBias;
				float depthB = shadowCameraNear * shadowCameraFar / ( depthRange * lightDistance );
			#else
				float depthA = shadowCameraFar / depthRange + shadowBias;
				float depthB = - shadowCameraNear * shadowCameraFar / ( depthRange * lightDistance );
			#endif
			float texelSize = shadowRadius / shadowMapSize.x;
			vec3 absDir = abs( bd3D );
			vec3 tangent = absDir.x > absDir.z ? vec3( 0.0, 1.0, 0.0 ) : vec3( 1.0, 0.0, 0.0 );
			tangent = normalize( cross( bd3D, tangent ) );
			vec3 bitangent = cross( bd3D, tangent );
			float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;
			shadow = 0.0;
			for ( int i = 0; i < 5; i ++ ) {
				vec2 offset = vogelDiskSample( i, 5, phi );
				vec3 direction = bd3D + ( tangent * offset.x + bitangent * offset.y ) * texelSize;
				vec3 absDirection = abs( direction );
				float dp = depthA + depthB / max( max( absDirection.x, absDirection.y ), absDirection.z );
				shadow += texture( shadowMap, vec4( direction, dp ) );
			}
			shadow *= 0.2;
		}
		return mix( 1.0, shadow, shadowIntensity );
	}
	#elif defined( SHADOWMAP_TYPE_BASIC )
	float getPointShadow( samplerCube shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord, float shadowCameraNear, float shadowCameraFar ) {
		float shadow = 1.0;
		vec3 lightToPosition = shadowCoord.xyz;
		vec3 absVec = abs( lightToPosition );
		float viewSpaceZ = max( max( absVec.x, absVec.y ), absVec.z );
		if ( viewSpaceZ - shadowCameraFar <= 0.0 && viewSpaceZ - shadowCameraNear >= 0.0 ) {
			float dp = ( shadowCameraFar * ( viewSpaceZ - shadowCameraNear ) ) / ( viewSpaceZ * ( shadowCameraFar - shadowCameraNear ) );
			dp += shadowBias;
			vec3 bd3D = normalize( lightToPosition );
			float depth = textureLod( shadowMap, bd3D, 0.0 ).r;
			#ifdef USE_REVERSED_DEPTH_BUFFER
				depth = 1.0 - depth;
			#endif
			shadow = step( dp, depth );
		}
		return mix( 1.0, shadow, shadowIntensity );
	}
	#endif
	#endif
#endif`,pl=`#if NUM_SPOT_LIGHT_COORDS > 0
	uniform mat4 spotLightMatrix[ NUM_SPOT_LIGHT_COORDS ];
	varying vec4 vSpotLightCoord[ NUM_SPOT_LIGHT_COORDS ];
#endif
#ifdef USE_SHADOWMAP
	#if NUM_SUN_LIGHT_SHADOWS > 0
		varying vec4 vSunShadowWorldPosition;
		varying vec3 vSunShadowWorldNormal;
	#endif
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
#endif`,hl=`#if ( defined( USE_SHADOWMAP ) && ( NUM_DIR_LIGHT_SHADOWS > 0 || NUM_SUN_LIGHT_SHADOWS > 0 || NUM_POINT_LIGHT_SHADOWS > 0 ) ) || ( NUM_SPOT_LIGHT_COORDS > 0 )
	#ifdef HAS_NORMAL
		vec3 shadowWorldNormal = transformNormalByInverseViewMatrix( transformedNormal, viewMatrix );
	#else
		vec3 shadowWorldNormal = vec3( 0.0 );
	#endif
	vec4 shadowWorldPosition;
#endif
#if defined( USE_SHADOWMAP )
	#if NUM_SUN_LIGHT_SHADOWS > 0
		vSunShadowWorldPosition = vec4( worldPosition.xyz, - mvPosition.z );
		vSunShadowWorldNormal = shadowWorldNormal;
	#endif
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
#endif`,ml=`float getShadowMask() {
	float shadow = 1.0;
	#ifdef USE_SHADOWMAP
	#if NUM_SUN_LIGHT_SHADOWS > 0
	SunLightShadow sunLight;
	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_SUN_LIGHT_SHADOWS; i ++ ) {
		sunLight = sunLightShadows[ i ];
		shadow *= receiveShadow ? getSunShadow( sunShadowMap[ i ], sunLight, UNROLLED_LOOP_INDEX ) : 1.0;
	}
	#pragma unroll_loop_end
	#endif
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
	#if NUM_POINT_LIGHT_SHADOWS > 0 && ( defined( SHADOWMAP_TYPE_PCF ) || defined( SHADOWMAP_TYPE_BASIC ) )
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
}`,_l=`#ifdef USE_SKINNING
	mat4 boneMatX = getBoneMatrix( skinIndex.x );
	mat4 boneMatY = getBoneMatrix( skinIndex.y );
	mat4 boneMatZ = getBoneMatrix( skinIndex.z );
	mat4 boneMatW = getBoneMatrix( skinIndex.w );
#endif`,gl=`#ifdef USE_SKINNING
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
#endif`,vl=`#ifdef USE_SKINNING
	vec4 skinVertex = bindMatrix * vec4( transformed, 1.0 );
	vec4 skinned = vec4( 0.0 );
	skinned += boneMatX * skinVertex * skinWeight.x;
	skinned += boneMatY * skinVertex * skinWeight.y;
	skinned += boneMatZ * skinVertex * skinWeight.z;
	skinned += boneMatW * skinVertex * skinWeight.w;
	transformed = ( bindMatrixInverse * skinned ).xyz;
#endif`,Sl=`#ifdef USE_SKINNING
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
#endif`,El=`float specularStrength;
#ifdef USE_SPECULARMAP
	vec4 texelSpecular = texture2D( specularMap, vSpecularMapUv );
	specularStrength = texelSpecular.r;
#else
	specularStrength = 1.0;
#endif`,Ml=`#ifdef USE_SPECULARMAP
	uniform sampler2D specularMap;
#endif`,xl=`#if defined( TONE_MAPPING )
	gl_FragColor.rgb = toneMapping( gl_FragColor.rgb );
#endif`,Tl=`#ifndef saturate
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
vec3 CustomToneMapping( vec3 color ) { return color; }`,Al=`#ifdef USE_TRANSMISSION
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
	vec3 n = transformNormalByInverseViewMatrix( normal, viewMatrix );
	vec4 transmitted = getIBLVolumeRefraction(
		n, v, material.roughness, material.diffuseContribution, material.specularColorBlended, material.specularF90,
		pos, modelMatrix, viewMatrix, projectionMatrix, material.dispersion, material.ior, material.thickness,
		material.attenuationColor, material.attenuationDistance );
	material.transmissionAlpha = mix( material.transmissionAlpha, transmitted.a, material.transmission );
	totalDiffuse = mix( totalDiffuse, transmitted.rgb, material.transmission );
#endif`,Rl=`#ifdef USE_TRANSMISSION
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
#endif`,bl=`#if defined( USE_UV ) || defined( USE_ANISOTROPY )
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
#ifdef USE_DIFFUSE_ROUGHNESSMAP
	varying vec2 vDiffuseRoughnessMapUv;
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
#endif`,Cl=`#if defined( USE_UV ) || defined( USE_ANISOTROPY )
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
#ifdef USE_DIFFUSE_ROUGHNESSMAP
	uniform mat3 diffuseRoughnessMapTransform;
	varying vec2 vDiffuseRoughnessMapUv;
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
#endif`,Ll=`#if defined( USE_UV ) || defined( USE_ANISOTROPY )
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
#ifdef USE_DIFFUSE_ROUGHNESSMAP
	vDiffuseRoughnessMapUv = ( diffuseRoughnessMapTransform * vec3( DIFFUSE_ROUGHNESSMAP_UV, 1 ) ).xy;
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
#endif`,Pl=`#if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0
	vec4 worldPosition = vec4( transformed, 1.0 );
	#ifdef USE_BATCHING
		worldPosition = batchingMatrix * worldPosition;
	#endif
	#ifdef USE_INSTANCING
		worldPosition = instanceMatrix * worldPosition;
	#endif
	worldPosition = modelMatrix * worldPosition;
#endif`,Dl=`varying vec2 vUv;
uniform mat3 uvTransform;
void main() {
	vUv = ( uvTransform * vec3( uv, 1 ) ).xy;
	gl_Position = vec4( position.xy, 1.0, 1.0 );
}`,wl=`uniform sampler2D t2D;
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
}`,Ul=`varying vec3 vWorldDirection;
#include <common>
void main() {
	vWorldDirection = transformDirection( position, modelMatrix );
	#include <begin_vertex>
	#include <project_vertex>
	gl_Position.z = gl_Position.w;
}`,Nl=`uniform float backgroundBlurriness;
uniform float backgroundIntensity;
uniform mat3 backgroundRotation;
varying vec3 vWorldDirection;
#include <envmap_common_pars_fragment>
#ifndef ENVMAP_TYPE_PMREM
vec3 cubeDirection( int axis, float side, vec2 uv ) {
	vec3 d = vec3( 2.0 * uv - 1.0, side );
	return axis == 0 ? d.zxy : axis == 1 ? d.yzx : d;
}
vec4 sampleBlurred( vec3 direction ) {
	vec3 a = abs( direction );
	int axis = a.x > a.z && a.x > a.y ? 0 : a.z > a.y ? 2 : 1;
	vec3 d = direction / max( max( a.x, a.y ), a.z );
	float side = d[ axis ];
	vec2 uv = 0.5 * ( axis == 0 ? d.yz : axis == 1 ? d.zx : d.xy ) + 0.5;
	float size = float( textureSize( envMap, 0 ).x );
	vec2 p = uv * size - 0.5;
	vec2 i = floor( p );
	vec2 f = p - i;
	vec2 s1 = ( 1.0 + f * ( 3.0 + f * ( 3.0 - 2.0 * f ) ) ) / 6.0;
	vec2 s0 = 1.0 - s1;
	vec2 q = 1.0 - f;
	vec2 t0 = ( i + 0.5 - q * q * q / ( 6.0 * s0 ) ) / size;
	vec2 t1 = ( i + 1.5 + f * f * f / ( 6.0 * s1 ) ) / size;
	return mix(
		mix( textureCube( envMap, cubeDirection( axis, side, t0 ) ), textureCube( envMap, cubeDirection( axis, side, vec2( t1.x, t0.y ) ) ), s1.x ),
		mix( textureCube( envMap, cubeDirection( axis, side, vec2( t0.x, t1.y ) ) ), textureCube( envMap, cubeDirection( axis, side, t1 ) ), s1.x ),
		s1.y
	);
}
#endif
void main() {
	#ifdef ENVMAP_TYPE_PMREM
		vec4 texColor = textureLod( envMap, backgroundRotation * vWorldDirection, roughnessToMip( backgroundBlurriness ) );
	#else
		vec3 direction = backgroundRotation * vWorldDirection;
		vec4 texColor;
		if ( backgroundBlurriness > 0.0 ) {
			texColor = sampleBlurred( direction );
		} else {
			texColor = textureCube( envMap, direction );
		}
	#endif
	texColor.rgb *= backgroundIntensity;
	gl_FragColor = texColor;
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,Il=`varying vec3 vWorldDirection;
#include <common>
void main() {
	vWorldDirection = transformDirection( position, modelMatrix );
	#include <begin_vertex>
	#include <project_vertex>
	gl_Position.z = gl_Position.w;
}`,yl=`uniform samplerCube tCube;
uniform float tFlip;
uniform float opacity;
varying vec3 vWorldDirection;
void main() {
	vec4 texColor = textureCube( tCube, vec3( tFlip * vWorldDirection.x, vWorldDirection.yz ) );
	gl_FragColor = texColor;
	gl_FragColor.a *= opacity;
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,Fl=`#include <common>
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
}`,Ol=`#if DEPTH_PACKING == 3200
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
	#ifdef USE_REVERSED_DEPTH_BUFFER
		float fragCoordZ = vHighPrecisionZW[ 0 ] / vHighPrecisionZW[ 1 ];
	#else
		float fragCoordZ = 0.5 * vHighPrecisionZW[ 0 ] / vHighPrecisionZW[ 1 ] + 0.5;
	#endif
	#if DEPTH_PACKING == 3200
		gl_FragColor = vec4( vec3( 1.0 - fragCoordZ ), opacity );
	#elif DEPTH_PACKING == 3201
		gl_FragColor = packDepthToRGBA( fragCoordZ );
	#elif DEPTH_PACKING == 3202
		gl_FragColor = vec4( packDepthToRGB( fragCoordZ ), 1.0 );
	#elif DEPTH_PACKING == 3203
		gl_FragColor = vec4( packDepthToRG( fragCoordZ ), 0.0, 1.0 );
	#endif
}`,Bl=`#define DISTANCE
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
}`,Gl=`#define DISTANCE
uniform vec3 referencePosition;
uniform float nearDistance;
uniform float farDistance;
varying vec3 vWorldPosition;
#include <common>
#include <uv_pars_fragment>
#include <map_pars_fragment>
#include <alphamap_pars_fragment>
#include <alphatest_pars_fragment>
#include <alphahash_pars_fragment>
#include <clipping_planes_pars_fragment>
void main() {
	vec4 diffuseColor = vec4( 1.0 );
	#include <clipping_planes_fragment>
	#include <map_fragment>
	#include <alphamap_fragment>
	#include <alphatest_fragment>
	#include <alphahash_fragment>
	float dist = length( vWorldPosition - referencePosition );
	dist = ( dist - nearDistance ) / ( farDistance - nearDistance );
	dist = saturate( dist );
	gl_FragColor = vec4( dist, 0.0, 0.0, 1.0 );
}`,Hl=`varying vec3 vWorldDirection;
#include <common>
void main() {
	vWorldDirection = transformDirection( position, modelMatrix );
	#include <begin_vertex>
	#include <project_vertex>
}`,Vl=`uniform sampler2D tEquirect;
varying vec3 vWorldDirection;
#include <common>
void main() {
	vec3 direction = normalize( vWorldDirection );
	vec2 sampleUV = equirectUv( direction );
	gl_FragColor = texture2D( tEquirect, sampleUV );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,Wl=`uniform float scale;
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
}`,kl=`uniform vec3 diffuse;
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
}`,zl=`#include <common>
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
}`,Xl=`uniform vec3 diffuse;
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
}`,ql=`#define LAMBERT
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
}`,Kl=`#define LAMBERT
uniform vec3 diffuse;
uniform vec3 emissive;
uniform float opacity;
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
#include <emissivemap_pars_fragment>
#include <envmap_common_pars_fragment>
#include <envmap_pars_fragment>
#include <envmap_physical_pars_fragment>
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
}`,Yl=`#define MATCAP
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
}`,Zl=`#define MATCAP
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
}`,$l=`#define NORMAL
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
}`,Ql=`#define NORMAL
uniform float opacity;
#if defined( FLAT_SHADED ) || defined( USE_BUMPMAP ) || defined( USE_NORMALMAP_TANGENTSPACE )
	varying vec3 vViewPosition;
#endif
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
	gl_FragColor = vec4( normalize( normal ) * 0.5 + 0.5, diffuseColor.a );
	#ifdef OPAQUE
		gl_FragColor.a = 1.0;
	#endif
}`,Jl=`#define PHONG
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
}`,jl=`#define PHONG
uniform vec3 diffuse;
uniform vec3 emissive;
uniform vec3 specular;
uniform float shininess;
uniform float opacity;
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
#include <emissivemap_pars_fragment>
#include <envmap_common_pars_fragment>
#include <envmap_pars_fragment>
#include <envmap_physical_pars_fragment>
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
}`,ec=`#define STANDARD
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
}`,tc=`#define STANDARD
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
#ifdef USE_DIFFUSE_ROUGHNESS
	uniform float diffuseRoughness;
	#ifdef USE_DIFFUSE_ROUGHNESSMAP
		uniform sampler2D diffuseRoughnessMap;
	#endif
#endif
#ifdef USE_DISPERSION
	uniform float dispersion;
#endif
#ifdef USE_RETROREFLECTION
	uniform float retroreflectivity;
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
 
		outgoingLight = outgoingLight + sheenSpecularDirect + sheenSpecularIndirect;
 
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
}`,nc=`#define TOON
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
}`,ic=`#define TOON
uniform vec3 diffuse;
uniform vec3 emissive;
uniform float opacity;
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
}`,rc=`uniform float size;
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
}`,ac=`uniform vec3 diffuse;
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
}`,oc=`#include <common>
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
}`,sc=`uniform vec3 color;
uniform float opacity;
#include <common>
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
	#include <premultiplied_alpha_fragment>
}`,lc=`uniform float rotation;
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
}`,cc=`uniform vec3 diffuse;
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
}`,Ue={alphahash_fragment:wo,alphahash_pars_fragment:Uo,alphamap_fragment:No,alphamap_pars_fragment:Io,alphatest_fragment:yo,alphatest_pars_fragment:Fo,aomap_fragment:Oo,aomap_pars_fragment:Bo,batching_pars_vertex:Go,batching_vertex:Ho,begin_vertex:Vo,beginnormal_vertex:Wo,bsdfs:ko,iridescence_fragment:zo,bumpmap_pars_fragment:Xo,clipping_planes_fragment:qo,clipping_planes_pars_fragment:Ko,clipping_planes_pars_vertex:Yo,clipping_planes_vertex:Zo,color_fragment:$o,color_pars_fragment:Qo,color_pars_vertex:Jo,color_vertex:jo,common:es,defaultnormal_vertex:ts,displacementmap_pars_vertex:ns,displacementmap_vertex:is,emissivemap_fragment:rs,emissivemap_pars_fragment:as,colorspace_fragment:os,colorspace_pars_fragment:ss,envmap_fragment:ls,envmap_common_pars_fragment:cs,envmap_pars_fragment:fs,envmap_pars_vertex:ds,envmap_physical_pars_fragment:xs,envmap_vertex:us,fog_vertex:ps,fog_pars_vertex:hs,fog_fragment:ms,fog_pars_fragment:_s,gradientmap_pars_fragment:gs,lightmap_pars_fragment:vs,lights_lambert_fragment:Ss,lights_lambert_pars_fragment:Es,lights_pars_begin:Ms,lights_toon_fragment:Ts,lights_toon_pars_fragment:As,lights_phong_fragment:Rs,lights_phong_pars_fragment:bs,lights_physical_fragment:Cs,lights_physical_pars_fragment:Ls,lights_fragment_begin:Ps,lights_fragment_maps:Ds,lights_fragment_end:ws,lightprobes_pars_fragment:Us,logdepthbuf_fragment:Ns,logdepthbuf_pars_fragment:Is,logdepthbuf_pars_vertex:ys,logdepthbuf_vertex:Fs,map_fragment:Os,map_pars_fragment:Bs,map_particle_fragment:Gs,map_particle_pars_fragment:Hs,metalnessmap_fragment:Vs,metalnessmap_pars_fragment:Ws,morphinstance_vertex:ks,morphcolor_vertex:zs,morphnormal_vertex:Xs,morphtarget_pars_vertex:qs,morphtarget_vertex:Ks,normal_fragment_begin:Ys,normal_fragment_maps:Zs,normal_pars_fragment:$s,normal_pars_vertex:Qs,normal_vertex:Js,normalmap_pars_fragment:js,clearcoat_normal_fragment_begin:el,clearcoat_normal_fragment_maps:tl,clearcoat_pars_fragment:nl,iridescence_pars_fragment:il,opaque_fragment:rl,packing:al,premultiplied_alpha_fragment:ol,project_vertex:sl,dithering_fragment:ll,dithering_pars_fragment:cl,roughnessmap_fragment:fl,roughnessmap_pars_fragment:dl,shadowmap_pars_fragment:ul,shadowmap_pars_vertex:pl,shadowmap_vertex:hl,shadowmask_pars_fragment:ml,skinbase_vertex:_l,skinning_pars_vertex:gl,skinning_vertex:vl,skinnormal_vertex:Sl,specularmap_fragment:El,specularmap_pars_fragment:Ml,tonemapping_fragment:xl,tonemapping_pars_fragment:Tl,transmission_fragment:Al,transmission_pars_fragment:Rl,uv_pars_fragment:bl,uv_pars_vertex:Cl,uv_vertex:Ll,worldpos_vertex:Pl,background_vert:Dl,background_frag:wl,backgroundCube_vert:Ul,backgroundCube_frag:Nl,cube_vert:Il,cube_frag:yl,depth_vert:Fl,depth_frag:Ol,distance_vert:Bl,distance_frag:Gl,equirect_vert:Hl,equirect_frag:Vl,linedashed_vert:Wl,linedashed_frag:kl,meshbasic_vert:zl,meshbasic_frag:Xl,meshlambert_vert:ql,meshlambert_frag:Kl,meshmatcap_vert:Yl,meshmatcap_frag:Zl,meshnormal_vert:$l,meshnormal_frag:Ql,meshphong_vert:Jl,meshphong_frag:jl,meshphysical_vert:ec,meshphysical_frag:tc,meshtoon_vert:nc,meshtoon_frag:ic,points_vert:rc,points_frag:ac,shadow_vert:oc,shadow_frag:sc,sprite_vert:lc,sprite_frag:cc},pn=class extends Nt{constructor(n=1,t={}){super(n,n,t),this.isWebGLCubeRenderTarget=!0;let i={width:n,height:n,depth:1},c=[i,i,i,i,i,i];this.texture=new xr(c),this._setTextureOptions(t),this.texture.isRenderTargetTexture=!0}fromEquirectangularTexture(n,t){this.texture.type=t.type,this.texture.colorSpace=t.colorSpace,this.texture.generateMipmaps=t.generateMipmaps,this.texture.minFilter=t.minFilter,this.texture.magFilter=t.magFilter;let i={uniforms:{tEquirect:{value:null}},vertexShader:`

				varying vec3 vWorldDirection;

				vec3 transformDirection( in vec3 dir, in mat4 matrix ) {

					return normalize( ( matrix * vec4( dir, 0.0 ) ).xyz );

				}

				void main() {

					vWorldDirection = transformDirection( position, modelMatrix );

					#include <begin_vertex>
					#include <project_vertex>

				}
			`,fragmentShader:`

				uniform sampler2D tEquirect;

				varying vec3 vWorldDirection;

				#include <common>

				void main() {

					vec3 direction = normalize( vWorldDirection );

					vec2 sampleUV = equirectUv( direction );

					gl_FragColor = texture2D( tEquirect, sampleUV );

				}
			`},c=new jn(5,5,5),s=new $t({name:"CubemapFromEquirect",uniforms:Gn(i.uniforms),vertexShader:i.vertexShader,fragmentShader:i.fragmentShader,side:St,blending:Yt});s.uniforms.tEquirect.value=t;let u=new zt(c,s),E=t.minFilter;return t.minFilter===fn&&(t.minFilter=Lt),new ei(1,10,this).update(n,u),t.minFilter=E,u.geometry.dispose(),u.material.dispose(),this}clear(n,t=!0,i=!0,c=!0){let s=n.getRenderTarget();for(let u=0;u<6;u++)n.setRenderTarget(this,u),n.clear(t,i,c);n.setRenderTarget(s)}},Tn=class{constructor(n,t){this._renderer=n,this._name=t,this._cubeCamera=new ei(1,10,null),this._boxMesh=new zt(new jn(5,5,5),null),this._cubemapMaterial=null,this._equirectMaterial=null}fromTexture(n,t){let i;return n.mapping===Qt||n.mapping===Xt?(this._cubemapMaterial===null&&(this._cubemapMaterial=tr(this._name)),i=this._cubemapMaterial,i.uniforms.flipEnvMap.value=n.isRenderTargetTexture===!1?-1:1):(this._equirectMaterial===null&&(this._equirectMaterial=er(this._name)),i=this._equirectMaterial),i.uniforms.envMap.value=n,this.render(t,0,i),t}render(n,t,i){let c=this._boxMesh,s=this._cubeCamera;c.material=i,s.renderTarget=n,s.activeMipmapLevel=t;let u=n.width>>t;n.viewport.set(0,0,u,u),s.update(this._renderer,c),n.viewport.set(0,0,n.width,n.height)}compileCubemapShader(){this._cubemapMaterial===null&&(this._cubemapMaterial=tr(this._name),this._compileMaterial(this._cubemapMaterial))}compileEquirectangularShader(){this._equirectMaterial===null&&(this._equirectMaterial=er(this._name),this._compileMaterial(this._equirectMaterial))}dispose(){this._cubemapMaterial!==null&&this._cubemapMaterial.dispose(),this._equirectMaterial!==null&&this._equirectMaterial.dispose(),this._boxMesh.geometry.dispose()}_compileMaterial(n){this._boxMesh.material=n,this._renderer.compile(this._boxMesh,this._cubeCamera.children[0])}};function An(e,n,t){return new pn(e,{minFilter:fn,generateMipmaps:n,type:Ot,colorSpace:Tr,depthBuffer:t})}function nn(e,n,t){return new $t({name:e,uniforms:n,vertexShader:Ue.cube_vert,fragmentShader:t,side:St,blending:Yt,depthTest:!1,depthWrite:!1})}function er(e){return nn(e+"EquirectangularToCubemap",{envMap:{value:null}},`

		varying vec3 vWorldDirection;

		uniform sampler2D envMap;

		#include <common>

		void main() {

			// Average four subpixel samples to preserve small, bright features.
			vec3 direction = normalize( vWorldDirection );
			vec3 dx = dFdx( direction ) * 0.25;
			vec3 dy = dFdy( direction ) * 0.25;

			vec3 color = textureLod( envMap, equirectUv( normalize( direction - dx - dy ) ), 0.0 ).rgb;
			color += textureLod( envMap, equirectUv( normalize( direction + dx - dy ) ), 0.0 ).rgb;
			color += textureLod( envMap, equirectUv( normalize( direction - dx + dy ) ), 0.0 ).rgb;
			color += textureLod( envMap, equirectUv( normalize( direction + dx + dy ) ), 0.0 ).rgb;
			gl_FragColor = vec4( color * 0.25, 1.0 );

		}
	`)}function tr(e){return nn(e+"CubemapToCubemap",{envMap:{value:null},flipEnvMap:{value:-1}},`

		varying vec3 vWorldDirection;

		uniform samplerCube envMap;
		uniform float flipEnvMap;

		void main() {

			gl_FragColor = vec4( textureLod( envMap, vec3( flipEnvMap * vWorldDirection.x, vWorldDirection.yz ), 0.0 ).rgb, 1.0 );

		}
	`)}var fc=256,nr=256,dc=512,zn=class{constructor(n){this._cubeMapGenerator=new Tn(n,"BackgroundBlur"),this._sourceTarget=null,this._blurMaterial=null}fromTexture(n,t,i=null){let c=t*9-1,s=(c<0?Math.max(c+1,0):Math.pow(2,c))/64,u=Math.min(Math.max(Hn(6/s),16),fc),E=Math.min(2*u,nr),A=2/E,w=2/u,y=Math.max(Math.sqrt(Math.max(s*s-w*w/3-A*A/6,0)),.25*w);i!==null&&i.width!==u&&(i.dispose(),i=null),i===null&&(i=An(u,!1,!1),i.texture.minFilter=Lt);let I=this._getSourceTarget(n);this._blurMaterial===null&&(this._blurMaterial=uc());let g=this._blurMaterial.uniforms;return g.envMap.value=I.texture,g.falloff.value=-.5/(y*y),g.level.value=Math.log2(I.width/E),g.sourceSize.value=E,g.radius.value=u>16?Math.ceil(4*y/A):0,this._cubeMapGenerator.render(i,0,this._blurMaterial),i}dispose(){this._sourceTarget!==null&&this._sourceTarget.dispose(),this._blurMaterial!==null&&this._blurMaterial.dispose(),this._cubeMapGenerator.dispose()}_getSourceTarget(n){let t=n.image,c=n.mapping===Qt||n.mapping===Xt?t[0].width||t[0].image.width:t.width/8,s=Math.min(Math.max(Hn(c),nr),dc);return this._sourceTarget!==null&&this._sourceTarget.width!==s&&(this._sourceTarget.dispose(),this._sourceTarget=null),this._sourceTarget===null&&(this._sourceTarget=An(s,!0,!1)),this._cubeMapGenerator.fromTexture(n,this._sourceTarget),this._sourceTarget}};function uc(){return nn("BackgroundBlur",{envMap:{value:null},falloff:{value:0},level:{value:0},sourceSize:{value:0},radius:{value:0}},`

		#include <common>

		uniform samplerCube envMap;
		uniform float falloff;
		uniform float level;
		uniform int sourceSize;
		uniform int radius;

		varying vec3 vWorldDirection;

		// The texels of a cube map get smaller towards the edges of a face.
		// Taps read a coarser level there, so that they do not skip texels.
		vec3 sampleSource( vec3 tap ) {

			vec3 a = abs( tap );

			float m = max( a.x, max( a.y, a.z ) );

			return textureLod( envMap, tap, m < 1.0 ? level - 2.0 * log2( m ) : level ).rgb;

		}

		void main() {

			vec3 direction = normalize( vWorldDirection );
			float spacing = 2.0 / float( sourceSize );
			vec3 color = vec3( 0.0 );
			float weightSum = 0.0;

			if ( radius > 0 ) {

				vec3 up = abs( direction.z ) < 0.999 ? vec3( 0.0, 0.0, 1.0 ) : vec3( 1.0, 0.0, 0.0 );
				vec3 tangent = normalize( cross( up, direction ) );
				vec3 bitangent = cross( direction, tangent );

				// Weight tangent-plane taps by angular Gaussian and solid angle.
				// Uniform bounds prevent loop unrolling.
				int radius2 = radius * radius;

				for ( int i = - radius; i <= radius; i ++ ) {

					int jMax = int( sqrt( float( radius2 - i * i ) + 0.5 ) );
					float ox = float( i ) * spacing;
					vec3 row = direction + ox * tangent;

					for ( int j = 0; j <= jMax; j ++ ) {

						float oy = float( j ) * spacing;
						float r2 = ox * ox + oy * oy;
						float theta = atan( sqrt( r2 ) );
						float invR = inversesqrt( 1.0 + r2 );
						float weight = exp( falloff * theta * theta ) * invR * invR * invR;
						vec3 dy = oy * bitangent;

						color += weight * sampleSource( row + dy );
						weightSum += weight;

						// Mirrored taps share Gaussian and solid angle weights.
						if ( j > 0 ) {

							color += weight * sampleSource( row - dy );
							weightSum += weight;

						}

					}

				}

			} else {

				// Wide blurs pair every texel of the source with its antipode.
				for ( int axis = 0; axis < 3; axis ++ ) {

					for ( int y = 0; y < sourceSize; y ++ ) {

						for ( int x = 0; x < sourceSize; x ++ ) {

							vec2 st = ( vec2( float( x ), float( y ) ) + 0.5 ) * spacing - 1.0;

							vec3 d = axis == 0 ? vec3( 1.0, st ) : axis == 1 ? vec3( st.x, 1.0, st.y ) : vec3( st, 1.0 );
							float r2 = dot( d, d );
							float solidAngle = inversesqrt( r2 * r2 * r2 );
							float theta = acos( clamp( dot( direction, d * inversesqrt( r2 ) ), - 1.0, 1.0 ) );
							float weight = exp( falloff * theta * theta ) * solidAngle;

							color += weight * textureLod( envMap, d, level ).rgb;
							weightSum += weight;

							theta = PI - theta;
							weight = exp( falloff * theta * theta ) * solidAngle;

							color += weight * textureLod( envMap, - d, level ).rgb;
							weightSum += weight;

						}

					}

				}

			}

			gl_FragColor = vec4( color / weightSum, 1.0 );

		}
	`)}var de={common:{diffuse:{value:new je(16777215)},opacity:{value:1},map:{value:null},mapTransform:{value:new Oe},alphaMap:{value:null},alphaMapTransform:{value:new Oe},alphaTest:{value:0}},specularmap:{specularMap:{value:null},specularMapTransform:{value:new Oe}},envmap:{envMap:{value:null},envMapRotation:{value:new Oe},reflectivity:{value:1},ior:{value:1.5},refractionRatio:{value:.98},dfgLUT:{value:null}},aomap:{aoMap:{value:null},aoMapIntensity:{value:1},aoMapTransform:{value:new Oe}},lightmap:{lightMap:{value:null},lightMapIntensity:{value:1},lightMapTransform:{value:new Oe}},bumpmap:{bumpMap:{value:null},bumpMapTransform:{value:new Oe},bumpScale:{value:1}},normalmap:{normalMap:{value:null},normalMapTransform:{value:new Oe},normalScale:{value:new gt(1,1)}},displacementmap:{displacementMap:{value:null},displacementMapTransform:{value:new Oe},displacementScale:{value:1},displacementBias:{value:0}},emissivemap:{emissiveMap:{value:null},emissiveMapTransform:{value:new Oe}},metalnessmap:{metalnessMap:{value:null},metalnessMapTransform:{value:new Oe}},roughnessmap:{roughnessMap:{value:null},roughnessMapTransform:{value:new Oe}},gradientmap:{gradientMap:{value:null}},fog:{fogDensity:{value:25e-5},fogNear:{value:1},fogFar:{value:2e3},fogColor:{value:new je(16777215)}},lights:{ambientLightColor:{value:[]},sunLights:{value:[],properties:{direction:{},color:{}}},sunLightShadows:{value:[],properties:{shadowIntensity:1,shadowBias:{},shadowNormalBias:{},shadowRadius:{},shadowMapSize:{}}},sunShadowMatrix:{value:[]},sunShadowCascade:{value:[]},directionalLights:{value:[],properties:{direction:{},color:{}}},directionalLightShadows:{value:[],properties:{shadowIntensity:1,shadowBias:{},shadowNormalBias:{},shadowRadius:{},shadowMapSize:{}}},directionalShadowMatrix:{value:[]},spotLights:{value:[],properties:{color:{},position:{},direction:{},distance:{},coneCos:{},penumbraCos:{},decay:{}}},spotLightShadows:{value:[],properties:{shadowIntensity:1,shadowBias:{},shadowNormalBias:{},shadowRadius:{},shadowMapSize:{}}},spotLightMap:{value:[]},spotLightMatrix:{value:[]},pointLights:{value:[],properties:{color:{},position:{},decay:{},distance:{}}},pointLightShadows:{value:[],properties:{shadowIntensity:1,shadowBias:{},shadowNormalBias:{},shadowRadius:{},shadowMapSize:{},shadowCameraNear:{},shadowCameraFar:{}}},pointShadowMatrix:{value:[]},hemisphereLights:{value:[],properties:{direction:{},skyColor:{},groundColor:{}}},rectAreaLights:{value:[],properties:{color:{},position:{},width:{},height:{}}},ltc_1:{value:null},ltc_2:{value:null},probesSH:{value:[]},probesMin:{value:[]},probesMax:{value:[]},probesResolution:{value:[]},probesIntensity:{value:[]}},points:{diffuse:{value:new je(16777215)},opacity:{value:1},size:{value:1},scale:{value:1},map:{value:null},alphaMap:{value:null},alphaMapTransform:{value:new Oe},alphaTest:{value:0},uvTransform:{value:new Oe}},sprite:{diffuse:{value:new je(16777215)},opacity:{value:1},center:{value:new gt(.5,.5)},rotation:{value:0},map:{value:null},mapTransform:{value:new Oe},alphaMap:{value:null},alphaMapTransform:{value:new Oe},alphaTest:{value:0}}},wt={basic:{uniforms:mt([de.common,de.specularmap,de.envmap,de.aomap,de.lightmap,de.fog]),vertexShader:Ue.meshbasic_vert,fragmentShader:Ue.meshbasic_frag},lambert:{uniforms:mt([de.common,de.specularmap,de.envmap,de.aomap,de.lightmap,de.emissivemap,de.bumpmap,de.normalmap,de.displacementmap,de.fog,de.lights,{emissive:{value:new je(0)},envMapIntensity:{value:1}}]),vertexShader:Ue.meshlambert_vert,fragmentShader:Ue.meshlambert_frag},phong:{uniforms:mt([de.common,de.specularmap,de.envmap,de.aomap,de.lightmap,de.emissivemap,de.bumpmap,de.normalmap,de.displacementmap,de.fog,de.lights,{emissive:{value:new je(0)},specular:{value:new je(1118481)},shininess:{value:30},envMapIntensity:{value:1}}]),vertexShader:Ue.meshphong_vert,fragmentShader:Ue.meshphong_frag},standard:{uniforms:mt([de.common,de.envmap,de.aomap,de.lightmap,de.emissivemap,de.bumpmap,de.normalmap,de.displacementmap,de.roughnessmap,de.metalnessmap,de.fog,de.lights,{emissive:{value:new je(0)},roughness:{value:1},metalness:{value:0},envMapIntensity:{value:1}}]),vertexShader:Ue.meshphysical_vert,fragmentShader:Ue.meshphysical_frag},toon:{uniforms:mt([de.common,de.aomap,de.lightmap,de.emissivemap,de.bumpmap,de.normalmap,de.displacementmap,de.gradientmap,de.fog,de.lights,{emissive:{value:new je(0)}}]),vertexShader:Ue.meshtoon_vert,fragmentShader:Ue.meshtoon_frag},matcap:{uniforms:mt([de.common,de.bumpmap,de.normalmap,de.displacementmap,de.fog,{matcap:{value:null}}]),vertexShader:Ue.meshmatcap_vert,fragmentShader:Ue.meshmatcap_frag},points:{uniforms:mt([de.points,de.fog]),vertexShader:Ue.points_vert,fragmentShader:Ue.points_frag},dashed:{uniforms:mt([de.common,de.fog,{scale:{value:1},dashSize:{value:1},totalSize:{value:2}}]),vertexShader:Ue.linedashed_vert,fragmentShader:Ue.linedashed_frag},depth:{uniforms:mt([de.common,de.displacementmap]),vertexShader:Ue.depth_vert,fragmentShader:Ue.depth_frag},normal:{uniforms:mt([de.common,de.bumpmap,de.normalmap,de.displacementmap,{opacity:{value:1}}]),vertexShader:Ue.meshnormal_vert,fragmentShader:Ue.meshnormal_frag},sprite:{uniforms:mt([de.sprite,de.fog]),vertexShader:Ue.sprite_vert,fragmentShader:Ue.sprite_frag},background:{uniforms:{uvTransform:{value:new Oe},t2D:{value:null},backgroundIntensity:{value:1}},vertexShader:Ue.background_vert,fragmentShader:Ue.background_frag},backgroundCube:{uniforms:{envMap:{value:null},backgroundBlurriness:{value:0},backgroundIntensity:{value:1},backgroundRotation:{value:new Oe}},vertexShader:Ue.backgroundCube_vert,fragmentShader:Ue.backgroundCube_frag},cube:{uniforms:{tCube:{value:null},tFlip:{value:-1},opacity:{value:1}},vertexShader:Ue.cube_vert,fragmentShader:Ue.cube_frag},equirect:{uniforms:{tEquirect:{value:null}},vertexShader:Ue.equirect_vert,fragmentShader:Ue.equirect_frag},distance:{uniforms:mt([de.common,de.displacementmap,{referencePosition:{value:new ke},nearDistance:{value:1},farDistance:{value:1e3}}]),vertexShader:Ue.distance_vert,fragmentShader:Ue.distance_frag},shadow:{uniforms:mt([de.lights,de.fog,{color:{value:new je(0)},opacity:{value:1}}]),vertexShader:Ue.shadow_vert,fragmentShader:Ue.shadow_frag}};wt.physical={uniforms:mt([wt.standard.uniforms,{clearcoat:{value:0},clearcoatMap:{value:null},clearcoatMapTransform:{value:new Oe},clearcoatNormalMap:{value:null},clearcoatNormalMapTransform:{value:new Oe},clearcoatNormalScale:{value:new gt(1,1)},clearcoatRoughness:{value:0},clearcoatRoughnessMap:{value:null},clearcoatRoughnessMapTransform:{value:new Oe},diffuseRoughness:{value:0},diffuseRoughnessMap:{value:null},diffuseRoughnessMapTransform:{value:new Oe},dispersion:{value:0},retroreflectivity:{value:0},iridescence:{value:0},iridescenceMap:{value:null},iridescenceMapTransform:{value:new Oe},iridescenceIOR:{value:1.3},iridescenceThicknessMinimum:{value:100},iridescenceThicknessMaximum:{value:400},iridescenceThicknessMap:{value:null},iridescenceThicknessMapTransform:{value:new Oe},sheen:{value:0},sheenColor:{value:new je(0)},sheenColorMap:{value:null},sheenColorMapTransform:{value:new Oe},sheenRoughness:{value:1},sheenRoughnessMap:{value:null},sheenRoughnessMapTransform:{value:new Oe},transmission:{value:0},transmissionMap:{value:null},transmissionMapTransform:{value:new Oe},transmissionSamplerSize:{value:new gt},transmissionSamplerMap:{value:null},thickness:{value:0},thicknessMap:{value:null},thicknessMapTransform:{value:new Oe},attenuationDistance:{value:0},attenuationColor:{value:new je(0)},specularColor:{value:new je(1,1,1)},specularColorMap:{value:null},specularColorMapTransform:{value:new Oe},specularIntensity:{value:1},specularIntensityMap:{value:null},specularIntensityMapTransform:{value:new Oe},anisotropyVector:{value:new gt},anisotropyMap:{value:null},anisotropyMapTransform:{value:new Oe}}]),vertexShader:Ue.meshphysical_vert,fragmentShader:Ue.meshphysical_frag};var _n={r:0,b:0,g:0},pc=new Jt,$r=new Oe;$r.set(-1,0,0,0,1,0,0,0,1);function hc(e,n,t,i,c,s){let u=new je(0),E=c===!0?0:1,A,w,y=null,I=0,g=null,M=new WeakMap,T=null;function B(L){let m=L.isScene===!0?L.background:null;if(m&&m.isTexture){let r=m.mapping;(r===Qt||r===Xt||r===vn||r===Sn)&&L.backgroundBlurriness>0&&m.isPMREMTexture===!1?m=f(L):m=n.get(m)}return m}function f(L){let m=L.background,r=M.get(L);r===void 0&&(r={texture:null,version:0,blurriness:0,renderTarget:null,onTextureDispose:function(){r.texture.removeEventListener("dispose",r.onTextureDispose),r.texture=null,r.renderTarget.dispose(),r.renderTarget=null}},M.set(L,r));let p=L.backgroundBlurriness;if(r.texture!==m||r.version!==m.pmremVersion||r.blurriness!==p){let k=m.image;if(!(k&&(m.isCubeTexture===!0?k.length===6&&k.includes(void 0)===!1:k.height>0)))return null;T===null&&(T=new zn(e)),r.renderTarget=T.fromTexture(m,p,r.renderTarget),r.texture!==m&&(r.texture!==null&&r.texture.removeEventListener("dispose",r.onTextureDispose),m.addEventListener("dispose",r.onTextureDispose),r.texture=m),r.version=m.pmremVersion,r.blurriness=p}return r.renderTarget.texture}function l(L){let m=!1,r=B(L);r===null?N(u,E):r&&r.isColor&&(N(r,1),m=!0);let p=e.xr.getEnvironmentBlendMode();p==="additive"?t.buffers.color.setClear(0,0,0,1,s):p==="alpha-blend"&&t.buffers.color.setClear(0,0,0,0,s),(e.autoClear||m)&&(t.buffers.depth.setTest(!0),t.buffers.depth.setMask(!0),t.buffers.color.setMask(!0),e.clear(e.autoClearColor,e.autoClearDepth,e.autoClearStencil))}function S(L,m){let r=B(m);r&&r.isCubeTexture?(w===void 0&&(w=new zt(new jn(1,1,1),new $t({name:"BackgroundCubeMaterial",uniforms:Gn(wt.backgroundCube.uniforms),vertexShader:wt.backgroundCube.vertexShader,fragmentShader:wt.backgroundCube.fragmentShader,side:St,depthTest:!1,depthWrite:!1,fog:!1,allowOverride:!1})),w.geometry.deleteAttribute("normal"),w.geometry.deleteAttribute("uv"),w.onBeforeRender=function(p,k,x){this.matrixWorld.copyPosition(x.matrixWorld)},Object.defineProperty(w.material,"envMap",{get:function(){return this.uniforms.envMap.value}}),i.update(w)),w.material.uniforms.envMap.value=r,w.material.uniforms.backgroundBlurriness.value=m.backgroundBlurriness,w.material.uniforms.backgroundIntensity.value=m.backgroundIntensity,w.material.uniforms.backgroundRotation.value.setFromMatrix4(pc.makeRotationFromEuler(m.backgroundRotation)).transpose(),r.isRenderTargetTexture===!1&&w.material.uniforms.backgroundRotation.value.premultiply($r),w.material.toneMapped=et.getTransfer(r.colorSpace)!==Xe,(y!==r||I!==r.version||g!==e.toneMapping)&&(w.material.needsUpdate=!0,y=r,I=r.version,g=e.toneMapping),w.layers.enableAll(),L.unshift(w,w.geometry,w.material,0,0,null)):r&&r.isTexture&&(A===void 0&&(A=new zt(new Ar(2,2),new $t({name:"BackgroundMaterial",uniforms:Gn(wt.background.uniforms),vertexShader:wt.background.vertexShader,fragmentShader:wt.background.fragmentShader,side:dn,depthTest:!1,depthWrite:!1,fog:!1,allowOverride:!1})),A.geometry.deleteAttribute("normal"),Object.defineProperty(A.material,"map",{get:function(){return this.uniforms.t2D.value}}),i.update(A)),A.material.uniforms.t2D.value=r,A.material.uniforms.backgroundIntensity.value=m.backgroundIntensity,A.material.toneMapped=et.getTransfer(r.colorSpace)!==Xe,r.matrixAutoUpdate===!0&&r.updateMatrix(),A.material.uniforms.uvTransform.value.copy(r.matrix),(y!==r||I!==r.version||g!==e.toneMapping)&&(A.material.needsUpdate=!0,y=r,I=r.version,g=e.toneMapping),A.layers.enableAll(),L.unshift(A,A.geometry,A.material,0,0,null))}function N(L,m){L.getRGB(_n,Rr(e)),t.buffers.color.setClear(_n.r,_n.g,_n.b,m,s)}function R(){w!==void 0&&(w.geometry.dispose(),w.material.dispose(),w=void 0),A!==void 0&&(A.geometry.dispose(),A.material.dispose(),A=void 0),M=new WeakMap,T!==null&&(T.dispose(),T=null)}return{getClearColor:function(){return u},setClearColor:function(L,m=1){u.set(L),E=m,N(u,E)},getClearAlpha:function(){return E},setClearAlpha:function(L){E=L,N(u,E)},render:l,addToRenderList:S,dispose:R}}function mc(e,n){let t=e.getParameter(e.MAX_VERTEX_ATTRIBS),i={},c=g(null),s=c,u=!1;function E(F,q,P,W,J){let Q=!1,G=I(F,W,P,q);s!==G&&(s=G,w(s.object)),Q=M(F,W,P,J),Q&&T(F,W,P,J),J!==null&&n.update(J,e.ELEMENT_ARRAY_BUFFER),(Q||u)&&(u=!1,R(F,q,P,W),J!==null&&e.bindBuffer(e.ELEMENT_ARRAY_BUFFER,n.get(J).buffer))}function A(){return e.createVertexArray()}function w(F){return e.bindVertexArray(F)}function y(F){return e.deleteVertexArray(F)}function I(F,q,P,W){let J=W.wireframe===!0,Q=i[q.id];Q===void 0&&(Q={},i[q.id]=Q);let G=F.isInstancedMesh===!0?F.id:0,j=Q[G];j===void 0&&(j={},Q[G]=j);let K=j[P.id];K===void 0&&(K={},j[P.id]=K);let te=K[J];return te===void 0&&(te=g(A()),K[J]=te),te}function g(F){let q=[],P=[],W=[];for(let J=0;J<t;J++)q[J]=0,P[J]=0,W[J]=0;return{geometry:null,program:null,wireframe:!1,newAttributes:q,enabledAttributes:P,attributeDivisors:W,object:F,attributes:{},index:null}}function M(F,q,P,W){let J=s.attributes,Q=q.attributes,G=0,j=P.getAttributes();for(let K in j)if(j[K].location>=0){let Me=J[K],xe=Q[K];if(xe===void 0&&(K==="instanceMatrix"&&F.instanceMatrix&&(xe=F.instanceMatrix),K==="instanceColor"&&F.instanceColor&&(xe=F.instanceColor)),Me===void 0||Me.attribute!==xe||xe&&Me.data!==xe.data)return!0;G++}return s.attributesNum!==G||s.index!==W}function T(F,q,P,W){let J={},Q=q.attributes,G=0,j=P.getAttributes();for(let K in j)if(j[K].location>=0){let Me=Q[K];Me===void 0&&(K==="instanceMatrix"&&F.instanceMatrix&&(Me=F.instanceMatrix),K==="instanceColor"&&F.instanceColor&&(Me=F.instanceColor));let xe={};xe.attribute=Me,Me&&Me.data&&(xe.data=Me.data),J[K]=xe,G++}s.attributes=J,s.attributesNum=G,s.index=W}function B(){let F=s.newAttributes;for(let q=0,P=F.length;q<P;q++)F[q]=0}function f(F){l(F,0)}function l(F,q){let P=s.newAttributes,W=s.enabledAttributes,J=s.attributeDivisors;P[F]=1,W[F]===0&&(e.enableVertexAttribArray(F),W[F]=1),J[F]!==q&&(e.vertexAttribDivisor(F,q),J[F]=q)}function S(){let F=s.newAttributes,q=s.enabledAttributes;for(let P=0,W=q.length;P<W;P++)q[P]!==F[P]&&(e.disableVertexAttribArray(P),q[P]=0)}function N(F,q,P,W,J,Q,G){G===!0?e.vertexAttribIPointer(F,q,P,J,Q):e.vertexAttribPointer(F,q,P,W,J,Q)}function R(F,q,P,W){B();let J=W.attributes,Q=P.getAttributes(),G=q.defaultAttributeValues;for(let j in Q){let K=Q[j];if(K.location>=0){let te=J[j];if(te===void 0&&(j==="instanceMatrix"&&F.instanceMatrix&&(te=F.instanceMatrix),j==="instanceColor"&&F.instanceColor&&(te=F.instanceColor)),te!==void 0){let Me=te.normalized,xe=te.itemSize,He=n.get(te);if(He===void 0)continue;let X=He.buffer,pe=He.type,ve=He.bytesPerElement,be=pe===e.INT||pe===e.UNSIGNED_INT||te.gpuType===br;if(te.isInterleavedBufferAttribute){let he=te.data,Ie=he.isInterleavedBuffer===!0?he.stride:he.itemSize,ht=te.offset;if(he.isInstancedInterleavedBuffer||he.isInstancedBufferAttribute){for(let Le=0;Le<K.locationSize;Le++)l(K.location+Le,he.meshPerAttribute);F.isInstancedMesh!==!0&&W._maxInstanceCount===void 0&&(W._maxInstanceCount=he.meshPerAttribute*he.count)}else for(let Le=0;Le<K.locationSize;Le++)f(K.location+Le);e.bindBuffer(e.ARRAY_BUFFER,X);for(let Le=0;Le<K.locationSize;Le++)N(K.location+Le,xe/K.locationSize,pe,Me,Ie*ve,(ht+xe/K.locationSize*Le)*ve,be)}else{if(te.isInstancedBufferAttribute){for(let he=0;he<K.locationSize;he++)l(K.location+he,te.meshPerAttribute);F.isInstancedMesh!==!0&&W._maxInstanceCount===void 0&&(W._maxInstanceCount=te.meshPerAttribute*te.count)}else for(let he=0;he<K.locationSize;he++)f(K.location+he);e.bindBuffer(e.ARRAY_BUFFER,X);for(let he=0;he<K.locationSize;he++)N(K.location+he,xe/K.locationSize,pe,Me,xe*ve,xe/K.locationSize*he*ve,be)}}else if(G!==void 0){let Me=G[j];if(Me!==void 0)switch(Me.length){case 2:e.vertexAttrib2fv(K.location,Me);break;case 3:e.vertexAttrib3fv(K.location,Me);break;case 4:e.vertexAttrib4fv(K.location,Me);break;default:e.vertexAttrib1fv(K.location,Me)}}}}S()}function L(){k();for(let F in i){let q=i[F];for(let P in q){let W=q[P];for(let J in W){let Q=W[J];for(let G in Q)y(Q[G].object),delete Q[G];delete W[J]}}delete i[F]}}function m(F){if(i[F.id]===void 0)return;let q=i[F.id];for(let P in q){let W=q[P];for(let J in W){let Q=W[J];for(let G in Q)y(Q[G].object),delete Q[G];delete W[J]}}delete i[F.id]}function r(F){for(let q in i){let P=i[q];for(let W in P){let J=P[W];if(J[F.id]===void 0)continue;let Q=J[F.id];for(let G in Q)y(Q[G].object),delete Q[G];delete J[F.id]}}}function p(F){for(let q in i){let P=i[q],W=F.isInstancedMesh===!0?F.id:0,J=P[W];if(J!==void 0){for(let Q in J){let G=J[Q];for(let j in G)y(G[j].object),delete G[j];delete J[Q]}delete P[W],Object.keys(P).length===0&&delete i[q]}}}function k(){x(),u=!0,s!==c&&(s=c,w(s.object))}function x(){c.geometry=null,c.program=null,c.wireframe=!1}return{setup:E,reset:k,resetDefaultState:x,dispose:L,releaseStatesOfGeometry:m,releaseStatesOfObject:p,releaseStatesOfProgram:r,initAttributes:B,enableAttribute:f,disableUnusedAttributes:S}}function _c(e,n,t){let i;function c(A){i=A}function s(A,w){e.drawArrays(i,A,w),t.update(w,i,1)}function u(A,w,y){y!==0&&(e.drawArraysInstanced(i,A,w,y),t.update(w,i,y))}function E(A,w,y){if(y===0)return;n.get("WEBGL_multi_draw").multiDrawArraysWEBGL(i,A,0,w,0,y);let g=0;for(let M=0;M<y;M++)g+=w[M];t.update(g,i,1)}this.setMode=c,this.render=s,this.renderInstances=u,this.renderMultiDraw=E}function gc(e,n,t,i){let c;function s(){if(c!==void 0)return c;if(n.has("EXT_texture_filter_anisotropic")===!0){let r=n.get("EXT_texture_filter_anisotropic");c=e.getParameter(r.MAX_TEXTURE_MAX_ANISOTROPY_EXT)}else c=0;return c}function u(r){return!(r!==Ht&&i.convert(r)!==e.getParameter(e.IMPLEMENTATION_COLOR_READ_FORMAT))}function E(r){let p=r===Ot&&(n.has("EXT_color_buffer_half_float")||n.has("EXT_color_buffer_float"));return!(r!==Ut&&r!==It&&!p&&i.convert(r)!==e.getParameter(e.IMPLEMENTATION_COLOR_READ_TYPE))}function A(r){if(r==="highp"){if(e.getShaderPrecisionFormat(e.VERTEX_SHADER,e.HIGH_FLOAT).precision>0&&e.getShaderPrecisionFormat(e.FRAGMENT_SHADER,e.HIGH_FLOAT).precision>0)return"highp";r="mediump"}return r==="mediump"&&e.getShaderPrecisionFormat(e.VERTEX_SHADER,e.MEDIUM_FLOAT).precision>0&&e.getShaderPrecisionFormat(e.FRAGMENT_SHADER,e.MEDIUM_FLOAT).precision>0?"mediump":"lowp"}let w=t.precision!==void 0?t.precision:"highp",y=A(w);y!==w&&(Ve("WebGLRenderer:",w,"not supported, using",y,"instead."),w=y);let I=t.reversedDepthBuffer===!0&&n.has("EXT_clip_control"),g=t.logarithmicDepthBuffer===!0&&I===!1;t.reversedDepthBuffer===!0&&I===!1&&Ve("WebGLRenderer: Unable to use reversed depth buffer due to missing EXT_clip_control extension. Fallback to default depth buffer."),t.logarithmicDepthBuffer===!0&&I===!0&&Ve("WebGLRenderer: Logarithmic depth buffer is ignored when reversed depth buffer is enabled.");let M=e.getParameter(e.MAX_TEXTURE_IMAGE_UNITS),T=e.getParameter(e.MAX_VERTEX_TEXTURE_IMAGE_UNITS),B=e.getParameter(e.MAX_TEXTURE_SIZE),f=e.getParameter(e.MAX_CUBE_MAP_TEXTURE_SIZE),l=e.getParameter(e.MAX_VERTEX_ATTRIBS),S=e.getParameter(e.MAX_VERTEX_UNIFORM_VECTORS),N=e.getParameter(e.MAX_VARYING_VECTORS),R=e.getParameter(e.MAX_FRAGMENT_UNIFORM_VECTORS),L=e.getParameter(e.MAX_SAMPLES),m=e.getParameter(e.SAMPLES);return{isWebGL2:!0,getMaxAnisotropy:s,getMaxPrecision:A,textureFormatReadable:u,textureTypeReadable:E,precision:w,logarithmicDepthBuffer:g,reversedDepthBuffer:I,maxTextures:M,maxVertexTextures:T,maxTextureSize:B,maxCubemapSize:f,maxAttributes:l,maxVertexUniforms:S,maxVaryings:N,maxFragmentUniforms:R,maxSamples:L,samples:m}}function vc(e){let n=this,t=null,i=0,c=!1,s=!1,u=new da,E=new Oe,A={value:null,needsUpdate:!1};this.uniform=A,this.numPlanes=0,this.numIntersection=0,this.init=function(I,g){let M=I.length!==0||g||i!==0||c;return c=g,i=I.length,M},this.beginShadows=function(){s=!0,y(null)},this.endShadows=function(){s=!1},this.setGlobalState=function(I,g){t=y(I,g,0)},this.setState=function(I,g,M){let T=I.clippingPlanes,B=I.clipIntersection,f=I.clipShadows,l=e.get(I);if(!c||T===null||T.length===0||s&&!f)s?y(null):w();else{let S=s?0:i,N=S*4,R=l.clippingState||null;A.value=R,R=y(T,g,N,M);for(let L=0;L!==N;++L)R[L]=t[L];l.clippingState=R,this.numIntersection=B?this.numPlanes:0,this.numPlanes+=S}};function w(){A.value!==t&&(A.value=t,A.needsUpdate=i>0),n.numPlanes=i,n.numIntersection=0}function y(I,g,M,T){let B=I!==null?I.length:0,f=null;if(B!==0){if(f=A.value,T!==!0||f===null){let l=M+B*4,S=g.matrixWorldInverse;E.getNormalMatrix(S),(f===null||f.length<l)&&(f=new Float32Array(l));for(let N=0,R=M;N!==B;++N,R+=4)u.copy(I[N]).applyMatrix4(S,E),u.normal.toArray(f,R),f[R+3]=u.constant}A.value=f,A.needsUpdate=!0}return n.numPlanes=B,n.numIntersection=0,f}}var ir=256,Sc=3,Ec=20,Qr=256,Jr=16,Mc=3,xc=new ke,Tc=new je,Rn=class e{constructor(n){this._renderer=n,this._cubeSize=0,this._sourceTarget=null,this._cubeMapGenerator=new Tn(n,"PMREM"),this._blurMaterial=null,this._ggxMaterial=null,this._integrationMaterial=null}fromScene(n,t=0,i=.1,c=100,s={}){let{size:u=256,position:E=xc}=s,A=this._renderer;this._setSize(u);let w=this._allocateTarget(),y=this._getSourceTarget(!0);t>0&&(y.texture.mipmapsAutoUpdate=!1);let I=A.autoClear,g=A.autoClearColor,M=A.autoClearDepth,T=A.autoClearStencil,B=n.background;A.autoClear=!0,A.autoClearColor=!0,A.autoClearDepth=!0,A.autoClearStencil=!0,B===null&&(n.background=A.getClearColor(Tc));let f=new ei(i,c,y);return f.position.copy(E),f.update(A,n),A.autoClear=I,A.autoClearColor=g,A.autoClearDepth=M,A.autoClearStencil=T,n.background=B,t>0&&(y.texture.mipmapsAutoUpdate=!0,this._blur(w,t)),this._applyPMREM(w),w}fromEquirectangular(n,t=null){return this._fromTexture(n,t)}fromCubemap(n,t=null){return this._fromTexture(n,t)}compileCubemapShader(){this._cubeMapGenerator.compileCubemapShader()}compileEquirectangularShader(){this._cubeMapGenerator.compileEquirectangularShader()}dispose(){this._sourceTarget!==null&&this._sourceTarget.dispose(),this._blurMaterial!==null&&this._blurMaterial.dispose(),this._ggxMaterial!==null&&this._ggxMaterial.dispose(),this._integrationMaterial!==null&&this._integrationMaterial.dispose(),this._cubeMapGenerator.dispose()}static lodToRoughness(n,t){return t>0?1-Math.sqrt(1-n/t):0}_setSize(n){this._cubeSize=Math.max(ir,Hn(n))}_fromTexture(n,t){n.mapping===Qt||n.mapping===Xt?this._setSize(n.image.length===0?ir:n.image[0].width||n.image[0].image.width):this._setSize(n.image.width/4);let i=t||this._allocateTarget();return this._cubeMapGenerator.fromTexture(n,this._getSourceTarget()),this._applyPMREM(i),i}_allocateTarget(){let n=this._cubeSize,t=An(n,!1,!1),i=Math.log2(n)-Sc;for(let c=0;c<=i;c++)t.texture.mipmaps.push({width:n>>c,height:n>>c});return t.texture.name="PMREM",t.texture.isPMREMTexture=!0,t}_getSourceTarget(n=!1){let t=this._cubeSize,i=this._sourceTarget;return(i===null||i.width!==t||n&&i.depthBuffer===!1)&&(i!==null&&i.dispose(),this._sourceTarget=An(t,!0,n)),this._sourceTarget}_applyPMREM(n){this._ggxMaterial===null&&(this._ggxMaterial=Ac(),this._integrationMaterial=Rc());let t=this._cubeSize,i=n.texture.mipmaps.length-1,c=this._ggxMaterial.uniforms;c.envMap.value=this._sourceTarget.texture;let s=this._integrationMaterial.uniforms;s.envMap.value=this._sourceTarget.texture,s.sourceLod.value=Math.log2(t/Jr);for(let u=0;u<=i;u++){let E=e.lodToRoughness(u,i);if(u>i-Mc)s.roughness.value=E,this._cubeMapGenerator.render(n,u,this._integrationMaterial);else{let A=E>0?Math.log2(t)+.5*Math.log2(6/(Qr*Math.pow(E,4)))+.5:0;c.roughness.value=E,c.lodBias.value=A,this._cubeMapGenerator.render(n,u,this._ggxMaterial)}}}_blur(n,t){this._blurMaterial===null&&(this._blurMaterial=bc());let i=this._blurMaterial,c=i.uniforms,s=this._sourceTarget;c.sigma.value=Math.min(t,Math.PI)/Math.SQRT2,c.envMap.value=s.texture,this._cubeMapGenerator.render(n,0,i),c.envMap.value=n.texture,this._cubeMapGenerator.render(s,0,i)}};function Ac(){return nn("PMREMGGXConvolution",{envMap:{value:null},roughness:{value:0},lodBias:{value:0}},`

		#define GGX_SAMPLES ${Qr}u

		varying vec3 vWorldDirection;

		uniform samplerCube envMap;
		uniform float roughness;
		uniform float lodBias;

		#include <common>

		// Van der Corput radical inverse
		float radicalInverse_VdC( uint bits ) {

			bits = ( bits << 16u ) | ( bits >> 16u );
			bits = ( ( bits & 0x55555555u ) << 1u ) | ( ( bits & 0xAAAAAAAAu ) >> 1u );
			bits = ( ( bits & 0x33333333u ) << 2u ) | ( ( bits & 0xCCCCCCCCu ) >> 2u );
			bits = ( ( bits & 0x0F0F0F0Fu ) << 4u ) | ( ( bits & 0xF0F0F0F0u ) >> 4u );
			bits = ( ( bits & 0x00FF00FFu ) << 8u ) | ( ( bits & 0xFF00FF00u ) >> 8u );
			return float( bits ) * 2.3283064365386963e-10; // / 0x100000000

		}

		// Hammersley sequence
		vec2 hammersley( uint i, uint N ) {

			return vec2( float( i ) / float( N ), radicalInverse_VdC( i ) );

		}

		void main() {

			vec3 N = normalize( vWorldDirection );

			// For very low roughness, just sample the environment directly
			if ( roughness < 0.001 ) {

				gl_FragColor = vec4( textureLod( envMap, N, 0.0 ).rgb, 1.0 );
				return;

			}

			float alpha = roughness * roughness;
			float alpha2 = alpha * alpha;

			// Tangent space basis for VNDF sampling
			vec3 up = abs( N.z ) < 0.999 ? vec3( 0.0, 0.0, 1.0 ) : vec3( 1.0, 0.0, 0.0 );
			vec3 tangent = normalize( cross( up, N ) );
			vec3 bitangent = cross( N, tangent );

			vec3 prefilteredColor = vec3( 0.0 );
			float totalWeight = 0.0;

			for ( uint i = 0u; i < GGX_SAMPLES; i ++ ) {

				vec2 Xi = hammersley( i, GGX_SAMPLES );

				// With V = N, sample the reflected direction directly.
				float invQ = 1.0 / ( 1.0 - Xi.x + alpha2 * Xi.x );
				float NdotL = ( 1.0 - Xi.x - alpha2 * Xi.x ) * invQ;

				if ( NdotL > 0.0 ) {

					float phi = 2.0 * PI * Xi.y;
					float sinTheta = 2.0 * alpha * sqrt( Xi.x * ( 1.0 - Xi.x ) ) * invQ;
					vec3 L = N * NdotL + ( tangent * cos( phi ) + bitangent * sin( phi ) ) * sinTheta;

					// Match the source mip to the sample's solid angle. The terms
					// independent of the sample are precomputed in lodBias.
					float d = alpha2 * invQ;
					float lod = max( log2( d ) + lodBias, 0.0 );

					// Weight by NdotL for the split-sum approximation
					prefilteredColor += textureLod( envMap, L, lod ).rgb * NdotL;
					totalWeight += NdotL;

				}

			}

			gl_FragColor = vec4( prefilteredColor / totalWeight, 1.0 );

		}
	`)}function Rc(){return nn("PMREMGGXIntegration",{envMap:{value:null},roughness:{value:0},sourceLod:{value:0},sourceSize:{value:Jr}},`

		varying vec3 vWorldDirection;

		uniform samplerCube envMap;
		uniform float roughness;
		uniform float sourceLod;
		uniform int sourceSize;

		void main() {

			vec3 N = normalize( vWorldDirection );

			float alpha = roughness * roughness;
			float alpha2 = alpha * alpha;

			float texelSize = 2.0 / float( sourceSize );

			vec3 prefilteredColor = vec3( 0.0 );
			float totalWeight = 0.0;

			// Pair opposite texels: only the one in N's hemisphere contributes.
			for ( int face = 0; face < 3; face ++ ) {

				for ( int y = 0; y < sourceSize; y ++ ) {

					for ( int x = 0; x < sourceSize; x ++ ) {

						vec2 uv = ( vec2( x, y ) + 0.5 ) * texelSize - 1.0;
						vec3 texelDirection = face == 0 ? vec3( 1.0, uv ) : ( face == 1 ? vec3( uv.x, 1.0, uv.y ) : vec3( uv, 1.0 ) );

						float invDistance = inversesqrt( 1.0 + dot( uv, uv ) );
						float NdotL = dot( N, texelDirection );
						texelDirection *= NdotL < 0.0 ? - 1.0 : 1.0;
						NdotL = abs( NdotL ) * invDistance;

						// With V = N, NdotH squared is ( 1 + NdotL ) / 2. Common factors
						// in the GGX distribution and texel solid angle cancel when normalized.
						float d = 1.0 + alpha2 + ( alpha2 - 1.0 ) * NdotL;
						float weight = NdotL * invDistance * invDistance * invDistance / ( d * d );

						prefilteredColor += textureLod( envMap, texelDirection, sourceLod ).rgb * weight;
						totalWeight += weight;

					}

				}

			}

			gl_FragColor = vec4( prefilteredColor / totalWeight, 1.0 );

		}
	`)}function bc(){return nn("PMREMSphericalGaussianBlur",{envMap:{value:null},sigma:{value:0}},`

		#define SAMPLES ${Ec}
		#define GOLDEN_ANGLE 2.39996322973

		varying vec3 vWorldDirection;

		uniform samplerCube envMap;
		uniform float sigma;

		#include <common>

		void main() {

			vec3 outputDirection = normalize( vWorldDirection );

			vec3 up = abs( outputDirection.z ) < 0.999 ? vec3( 0.0, 0.0, 1.0 ) : vec3( 1.0, 0.0, 0.0 );
			vec3 tangent = normalize( cross( up, outputDirection ) );
			vec3 bitangent = cross( outputDirection, tangent );

			// Truncate the kernel at three standard deviations or at the antipode.
			float thetaMax = min( 3.0 * sigma, PI );
			float truncation = 1.0 - exp( - 0.5 * thetaMax * thetaMax / ( sigma * sigma ) );

			vec3 accumColor = vec3( 0.0 );
			float accumWeight = 0.0;

			for ( int i = 0; i < SAMPLES; i ++ ) {

				// Stratified inverse-CDF sampling of the Gaussian, placed on a golden-angle spiral.
				float stratum = ( float( i ) + 0.5 ) / float( SAMPLES );
				float theta = sigma * sqrt( - 2.0 * log( 1.0 - stratum * truncation ) );
				float phi = float( i ) * GOLDEN_ANGLE;

				vec3 offset = cos( phi ) * tangent + sin( phi ) * bitangent;
				vec3 sampleDirection = cos( theta ) * outputDirection + sin( theta ) * offset;

				// Correct the planar sample density to solid angle.
				float weight = sin( theta ) / theta;

				accumColor += weight * textureLod( envMap, sampleDirection, 0.0 ).rgb;
				accumWeight += weight;

			}

			gl_FragColor = vec4( accumColor / accumWeight, 1.0 );

		}
	`)}function Cc(e){let n=new WeakMap,t=new WeakMap,i=null;function c(g,M=!1){return g==null?null:M?u(g):s(g)}function s(g){if(g&&g.isTexture){let M=g.mapping;if(M===vn||M===Sn)if(n.has(g)){let T=n.get(g).texture;return E(T,g.mapping)}else{let T=g.image;if(T&&T.height>0){let B=new pn(T.height);return B.fromEquirectangularTexture(e,g),n.set(g,B),g.addEventListener("dispose",w),E(B.texture,g.mapping)}else return null}}return g}function u(g){if(g&&g.isTexture&&g.isPMREMTexture!==!0){let M=g.mapping,T=M===vn||M===Sn,B=M===Qt||M===Xt;if(T||B){let f=t.get(g),l=f!==void 0?f.texture.pmremVersion:0;if(g.isRenderTargetTexture&&g.pmremVersion!==l)return i===null&&(i=new Rn(e)),f=T?i.fromEquirectangular(g,f):i.fromCubemap(g,f),f.texture.pmremVersion=g.pmremVersion,t.set(g,f),f.texture;if(f!==void 0)return f.texture;{let S=g.image;return T&&S&&S.height>0||B&&S&&A(S)?(i===null&&(i=new Rn(e)),f=T?i.fromEquirectangular(g):i.fromCubemap(g),f.texture.pmremVersion=g.pmremVersion,t.set(g,f),g.addEventListener("dispose",y),f.texture):null}}}return g}function E(g,M){return M===vn?g.mapping=Qt:M===Sn&&(g.mapping=Xt),g}function A(g){let M=0,T=6;for(let B=0;B<T;B++)g[B]!==void 0&&M++;return M===T}function w(g){let M=g.target;M.removeEventListener("dispose",w);let T=n.get(M);T!==void 0&&(n.delete(M),T.dispose())}function y(g){let M=g.target;M.removeEventListener("dispose",y);let T=t.get(M);T!==void 0&&(t.delete(M),T.dispose())}function I(){n=new WeakMap,t=new WeakMap,i!==null&&(i.dispose(),i=null)}return{get:c,dispose:I}}function Lc(e){let n={};function t(i){if(n[i]!==void 0)return n[i];let c=e.getExtension(i);return n[i]=c,c}return{has:function(i){return t(i)!==null},init:function(){t("EXT_color_buffer_float"),t("WEBGL_clip_cull_distance"),t("OES_texture_float_linear"),t("EXT_color_buffer_half_float"),t("WEBGL_multisampled_render_to_texture"),t("WEBGL_render_shared_exponent")},get:function(i){let c=t(i);return c===null&&Cr("WebGLRenderer: "+i+" extension not supported."),c}}}function Pc(e,n,t,i){let c={},s=new WeakMap,u=new FinalizationRegistry(T=>delete c[T]);function E(T){A(T.target)}function A(T){T.index!==null&&n.remove(T.index);for(let f in T.attributes)n.remove(T.attributes[f]);T.removeEventListener("dispose",E),delete c[T.id],u.unregister(T);let B=s.get(T);B&&(n.remove(B),s.delete(T)),i.releaseStatesOfGeometry(T),T.isInstancedBufferGeometry===!0&&delete T._maxInstanceCount,t.memory.geometries--}function w(T,B){return c[B.id]!==void 0||(B.addEventListener("dispose",E),c[B.id]=new WeakRef(B),u.register(B,B.id,B),t.memory.geometries++),B}function y(T){let B=T.attributes;for(let f in B)n.update(B[f],e.ARRAY_BUFFER)}function I(T){let B=T.index,f=T.attributes.position,l=0;if(f===void 0)return;let S=B!==null?B.count:f.count-1,N=f.count>=65535?ua:pa,R=new N(Math.ceil(S/3)*6,1),L=R.array;if(B!==null){let r=B.array;l=B.version;for(let p=0,k=0;p<S;p+=3){let x=r[p+0],F=r[p+1],q=r[p+2];L[k++]=x,L[k++]=F,L[k++]=F,L[k++]=q,L[k++]=q,L[k++]=x}}else{l=f.version;for(let r=0,p=0;r<S;r+=3){let k=r+0,x=r+1,F=r+2;L[p++]=k,L[p++]=x,L[p++]=x,L[p++]=F,L[p++]=F,L[p++]=k}}R.version=l;let m=s.get(T);m&&n.remove(m),s.set(T,R)}function g(T){let B=s.get(T);if(B){let f=T.index;f!==null&&B.version<f.version&&I(T)}else I(T);return s.get(T)}function M(){for(let T in c){let B=c[T].deref();B!==void 0&&A(B)}}return{get:w,update:y,getWireframeAttribute:g,dispose:M}}function Dc(e,n,t){let i;function c(I){i=I}let s,u;function E(I){s=I.type,u=I.bytesPerElement}function A(I,g){e.drawElements(i,g,s,I*u),t.update(g,i,1)}function w(I,g,M){M!==0&&(e.drawElementsInstanced(i,g,s,I*u,M),t.update(g,i,M))}function y(I,g,M){if(M===0)return;n.get("WEBGL_multi_draw").multiDrawElementsWEBGL(i,g,0,s,I,0,M);let B=0;for(let f=0;f<M;f++)B+=g[f];t.update(B,i,1)}this.setMode=c,this.setIndex=E,this.render=A,this.renderInstances=w,this.renderMultiDraw=y}function wc(e){let n={geometries:0,textures:0},t={frame:0,calls:0,triangles:0,points:0,lines:0};function i(s,u,E){switch(t.calls++,u){case e.TRIANGLES:t.triangles+=E*(s/3);break;case e.LINES:t.lines+=E*(s/2);break;case e.LINE_STRIP:t.lines+=E*(s-1);break;case e.LINE_LOOP:t.lines+=E*s;break;case e.POINTS:t.points+=E*s;break;default:Je("WebGLInfo: Unknown draw mode:",u);break}}function c(){t.calls=0,t.triangles=0,t.points=0,t.lines=0}return{memory:n,render:t,programs:null,autoReset:!0,reset:c,update:i}}function Uc(e,n,t){let i=new WeakMap,c=new _t;function s(u,E,A){let w=u.morphTargetInfluences,y=E.morphAttributes.position||E.morphAttributes.normal||E.morphAttributes.color,I=y!==void 0?y.length:0,g=i.get(E);if(g===void 0||g.count!==I){let k=function(){r.dispose(),i.delete(E),E.removeEventListener("dispose",k)};g!==void 0&&g.texture.dispose();let M=E.morphAttributes.position!==void 0,T=E.morphAttributes.normal!==void 0,B=E.morphAttributes.color!==void 0,f=E.morphAttributes.position||[],l=E.morphAttributes.normal||[],S=E.morphAttributes.color||[],N=0;M===!0&&(N=1),T===!0&&(N=2),B===!0&&(N=3);let R=E.attributes.position.count*N,L=1;R>n.maxTextureSize&&(L=Math.ceil(R/n.maxTextureSize),R=n.maxTextureSize);let m=new Float32Array(R*L*4*I),r=new Lr(m,R,L,I);r.type=It,r.needsUpdate=!0;let p=N*4;for(let x=0;x<I;x++){let F=f[x],q=l[x],P=S[x],W=R*L*4*x;for(let J=0;J<F.count;J++){let Q=J*p;M===!0&&(c.fromBufferAttribute(F,J),m[W+Q+0]=c.x,m[W+Q+1]=c.y,m[W+Q+2]=c.z,m[W+Q+3]=0),T===!0&&(c.fromBufferAttribute(q,J),m[W+Q+4]=c.x,m[W+Q+5]=c.y,m[W+Q+6]=c.z,m[W+Q+7]=0),B===!0&&(c.fromBufferAttribute(P,J),m[W+Q+8]=c.x,m[W+Q+9]=c.y,m[W+Q+10]=c.z,m[W+Q+11]=P.itemSize===4?c.w:1)}}g={count:I,texture:r,size:new gt(R,L)},i.set(E,g),E.addEventListener("dispose",k)}if(u.isInstancedMesh===!0&&u.morphTexture!==null)A.getUniforms().setValue(e,"morphTexture",u.morphTexture,t);else{let M=0;for(let B=0;B<w.length;B++)M+=w[B];let T=E.morphTargetsRelative?1:1-M;A.getUniforms().setValue(e,"morphTargetBaseInfluence",T),A.getUniforms().setValue(e,"morphTargetInfluences",w)}A.getUniforms().setValue(e,"morphTargetsTexture",g.texture,t),A.getUniforms().setValue(e,"morphTargetsTextureSize",g.size)}return{update:s}}function Nc(e,n,t,i,c){let s=new WeakMap;function u(w){let y=c.render.frame,I=w.geometry,g=n.get(w,I);if(s.get(g)!==y&&(n.update(g),s.set(g,y)),w.isInstancedMesh&&(w.hasEventListener("dispose",A)===!1&&w.addEventListener("dispose",A),s.get(w)!==y&&(t.update(w.instanceMatrix,e.ARRAY_BUFFER),w.instanceColor!==null&&t.update(w.instanceColor,e.ARRAY_BUFFER),s.set(w,y))),w.isSkinnedMesh){let M=w.skeleton;s.get(M)!==y&&(M.update(),s.set(M,y))}return g}function E(){s=new WeakMap}function A(w){let y=w.target;y.removeEventListener("dispose",A),i.releaseStatesOfObject(y),t.remove(y.instanceMatrix),y.instanceColor!==null&&t.remove(y.instanceColor)}return{update:u,dispose:E}}var Ic={[Fr]:"LINEAR_TONE_MAPPING",[yr]:"REINHARD_TONE_MAPPING",[Ir]:"CINEON_TONE_MAPPING",[Nr]:"ACES_FILMIC_TONE_MAPPING",[Ur]:"AGX_TONE_MAPPING",[wr]:"NEUTRAL_TONE_MAPPING",[Dr]:"CUSTOM_TONE_MAPPING"};function yc(e,n,t,i,c,s){let u=new Nt(n,t,{type:e,depthBuffer:c,stencilBuffer:s,samples:i?4:0,storeMultisampledDepthBuffer:!1,storeMultisampledStencilBuffer:!1,resolveDepthBuffer:!1,resolveStencilBuffer:!1}),E=null,A=null,w=null,y=new Pr;y.setAttribute("position",new ui([-1,3,0,-1,-1,0,3,-1,0],3)),y.setAttribute("uv",new ui([0,2,0,0,2,0],2));let I=new ha({uniforms:{tDiffuse:{value:null}},vertexShader:`
			precision highp float;

			uniform mat4 modelViewMatrix;
			uniform mat4 projectionMatrix;

			attribute vec3 position;
			attribute vec2 uv;

			varying vec2 vUv;

			void main() {
				vUv = uv;
				gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
			}`,fragmentShader:`
			precision highp float;

			uniform sampler2D tDiffuse;

			varying vec2 vUv;

			#include <tonemapping_pars_fragment>
			#include <colorspace_pars_fragment>

			void main() {
				gl_FragColor = texture2D( tDiffuse, vUv );

				#ifdef LINEAR_TONE_MAPPING
					gl_FragColor.rgb = LinearToneMapping( gl_FragColor.rgb );
				#elif defined( REINHARD_TONE_MAPPING )
					gl_FragColor.rgb = ReinhardToneMapping( gl_FragColor.rgb );
				#elif defined( CINEON_TONE_MAPPING )
					gl_FragColor.rgb = CineonToneMapping( gl_FragColor.rgb );
				#elif defined( ACES_FILMIC_TONE_MAPPING )
					gl_FragColor.rgb = ACESFilmicToneMapping( gl_FragColor.rgb );
				#elif defined( AGX_TONE_MAPPING )
					gl_FragColor.rgb = AgXToneMapping( gl_FragColor.rgb );
				#elif defined( NEUTRAL_TONE_MAPPING )
					gl_FragColor.rgb = NeutralToneMapping( gl_FragColor.rgb );
				#elif defined( CUSTOM_TONE_MAPPING )
					gl_FragColor.rgb = CustomToneMapping( gl_FragColor.rgb );
				#endif

				#ifdef SRGB_TRANSFER
					gl_FragColor = sRGBTransferOETF( gl_FragColor );
				#endif
			}`,depthTest:!1,depthWrite:!1}),g=new zt(y,I),M=new ma(-1,1,1,-1,0,1),T=null,B=null,f=!1,l,S=null,N=[],R=!1,L=performance.now();this.setSize=function(m,r){u.setSize(m,r),E!==null&&E.setSize(m,r),A!==null&&A.setSize(m,r);for(let p=0;p<N.length;p++){let k=N[p];k.setSize&&k.setSize(m,r)}},this.setEffects=function(m){N=m,R=N.length>0&&N[0].isRenderPass===!0;let r=u.width,p=u.height;N.length>0&&E===null&&(E=new Nt(r,p,{type:Ot,depthBuffer:!1,stencilBuffer:!1}),A=new Nt(r,p,{type:Ot,depthBuffer:!1,stencilBuffer:!1}));let k=c===!0&&N.some(x=>x.needsDepthTexture===!0);k!==(u.depthTexture!==null)&&(k===!0&&w===null&&(w=new un(r,p),s===!0&&(w.format=Gt,w.type=jt)),u.dispose(),u.depthTexture=k?w:null,u.resolveDepthBuffer=k,u.storeMultisampledDepthBuffer=k);for(let x=0;x<N.length;x++){let F=N[x];F.setSize&&F.setSize(r,p),k&&F.needsDepthTexture===!0&&F.setDepthTexture&&F.setDepthTexture(w)}},this.begin=function(m,r){if(f||m.toneMapping===Ft&&N.length===0)return!1;if(S=r,r!==null){let p=r.width,k=r.height;(u.width!==p||u.height!==k)&&this.setSize(p,k)}return R===!1&&m.setRenderTarget(u),l=m.toneMapping,m.toneMapping=Ft,!0},this.hasRenderPass=function(){return R},this.end=function(m){m.toneMapping=l,f=!0;let r=performance.now(),p=(r-L)/1e3;L=r;let k=u,x=E;for(let F=0;F<N.length;F++){let q=N[F];q.enabled!==!1&&(q.render(m,x,k,p),q.needsSwap!==!1&&(k=x,x=x===E?A:E))}if(T!==m.outputColorSpace||B!==m.toneMapping){T=m.outputColorSpace,B=m.toneMapping,I.defines={},et.getTransfer(T)===Xe&&(I.defines.SRGB_TRANSFER="");let F=Ic[B];F&&(I.defines[F]=""),I.needsUpdate=!0}I.uniforms.tDiffuse.value=k.texture,m.setRenderTarget(S),m.render(g,M),S=null,f=!1},this.isCompositing=function(){return f},this.dispose=function(){u.dispose(),E!==null&&E.dispose(),A!==null&&A.dispose(),w!==null&&w.dispose(),y.dispose(),I.dispose()}}var jr=new ga,ea=new un(1,1),ta=new Br(1),na=new Lr,ia=new _a,ra=new xr,rr=[],ar=[],or=new Float32Array(16),sr=new Float32Array(9),lr=new Float32Array(4);function rn(e,n,t){let i=e[0];if(i<=0||i>0)return e;let c=n*t,s=rr[c];if(s===void 0&&(s=new Float32Array(c),rr[c]=s),n!==0){i.toArray(s,0);for(let u=1,E=0;u!==n;++u)E+=t,e[u].toArray(s,E)}return s}function ot(e,n){if(e.length!==n.length)return!1;for(let t=0,i=e.length;t<i;t++)if(e[t]!==n[t])return!1;return!0}function st(e,n){for(let t=0,i=n.length;t<i;t++)e[t]=n[t]}function bn(e,n){let t=ar[n];t===void 0&&(t=new Int32Array(n),ar[n]=t);for(let i=0;i!==n;++i)t[i]=e.allocateTextureUnit();return t}function Fc(e,n){let t=this.cache;t[0]!==n&&(e.uniform1f(this.addr,n),t[0]=n)}function Oc(e,n){let t=this.cache;if(n.x!==void 0)(t[0]!==n.x||t[1]!==n.y)&&(e.uniform2f(this.addr,n.x,n.y),t[0]=n.x,t[1]=n.y);else{if(ot(t,n))return;e.uniform2fv(this.addr,n),st(t,n)}}function Bc(e,n){let t=this.cache;if(n.x!==void 0)(t[0]!==n.x||t[1]!==n.y||t[2]!==n.z)&&(e.uniform3f(this.addr,n.x,n.y,n.z),t[0]=n.x,t[1]=n.y,t[2]=n.z);else if(n.r!==void 0)(t[0]!==n.r||t[1]!==n.g||t[2]!==n.b)&&(e.uniform3f(this.addr,n.r,n.g,n.b),t[0]=n.r,t[1]=n.g,t[2]=n.b);else{if(ot(t,n))return;e.uniform3fv(this.addr,n),st(t,n)}}function Gc(e,n){let t=this.cache;if(n.x!==void 0)(t[0]!==n.x||t[1]!==n.y||t[2]!==n.z||t[3]!==n.w)&&(e.uniform4f(this.addr,n.x,n.y,n.z,n.w),t[0]=n.x,t[1]=n.y,t[2]=n.z,t[3]=n.w);else{if(ot(t,n))return;e.uniform4fv(this.addr,n),st(t,n)}}function Hc(e,n){let t=this.cache,i=n.elements;if(i===void 0){if(ot(t,n))return;e.uniformMatrix2fv(this.addr,!1,n),st(t,n)}else{if(ot(t,i))return;lr.set(i),e.uniformMatrix2fv(this.addr,!1,lr),st(t,i)}}function Vc(e,n){let t=this.cache,i=n.elements;if(i===void 0){if(ot(t,n))return;e.uniformMatrix3fv(this.addr,!1,n),st(t,n)}else{if(ot(t,i))return;sr.set(i),e.uniformMatrix3fv(this.addr,!1,sr),st(t,i)}}function Wc(e,n){let t=this.cache,i=n.elements;if(i===void 0){if(ot(t,n))return;e.uniformMatrix4fv(this.addr,!1,n),st(t,n)}else{if(ot(t,i))return;or.set(i),e.uniformMatrix4fv(this.addr,!1,or),st(t,i)}}function kc(e,n){let t=this.cache;n=Number(n),t[0]!==n&&(e.uniform1i(this.addr,n),t[0]=n)}function zc(e,n){let t=this.cache;if(n.x!==void 0)(t[0]!==n.x||t[1]!==n.y)&&(e.uniform2i(this.addr,n.x,n.y),t[0]=n.x,t[1]=n.y);else{if(ot(t,n))return;e.uniform2iv(this.addr,n),st(t,n)}}function Xc(e,n){let t=this.cache;if(n.x!==void 0)(t[0]!==n.x||t[1]!==n.y||t[2]!==n.z)&&(e.uniform3i(this.addr,n.x,n.y,n.z),t[0]=n.x,t[1]=n.y,t[2]=n.z);else{if(ot(t,n))return;e.uniform3iv(this.addr,n),st(t,n)}}function qc(e,n){let t=this.cache;if(n.x!==void 0)(t[0]!==n.x||t[1]!==n.y||t[2]!==n.z||t[3]!==n.w)&&(e.uniform4i(this.addr,n.x,n.y,n.z,n.w),t[0]=n.x,t[1]=n.y,t[2]=n.z,t[3]=n.w);else{if(ot(t,n))return;e.uniform4iv(this.addr,n),st(t,n)}}function Kc(e,n){let t=this.cache;t[0]!==n&&(e.uniform1ui(this.addr,n),t[0]=n)}function Yc(e,n){let t=this.cache;if(n.x!==void 0)(t[0]!==n.x||t[1]!==n.y)&&(e.uniform2ui(this.addr,n.x,n.y),t[0]=n.x,t[1]=n.y);else{if(ot(t,n))return;e.uniform2uiv(this.addr,n),st(t,n)}}function Zc(e,n){let t=this.cache;if(n.x!==void 0)(t[0]!==n.x||t[1]!==n.y||t[2]!==n.z)&&(e.uniform3ui(this.addr,n.x,n.y,n.z),t[0]=n.x,t[1]=n.y,t[2]=n.z);else{if(ot(t,n))return;e.uniform3uiv(this.addr,n),st(t,n)}}function $c(e,n){let t=this.cache;if(n.x!==void 0)(t[0]!==n.x||t[1]!==n.y||t[2]!==n.z||t[3]!==n.w)&&(e.uniform4ui(this.addr,n.x,n.y,n.z,n.w),t[0]=n.x,t[1]=n.y,t[2]=n.z,t[3]=n.w);else{if(ot(t,n))return;e.uniform4uiv(this.addr,n),st(t,n)}}function Cn(e){return e.version===0&&(e.compareFunction=Or,e.needsUpdate=!0),e}function Qc(e,n,t){let i=this.cache,c=t.allocateTextureUnit();i[0]!==c&&(e.uniform1i(this.addr,c),i[0]=c);let s;this.type===e.SAMPLER_2D_SHADOW?s=Cn(ea):s=jr,t.setTexture2D(n||s,c)}function Jc(e,n,t){let i=this.cache,c=t.allocateTextureUnit();i[0]!==c&&(e.uniform1i(this.addr,c),i[0]=c),t.setTexture3D(n||ia,c)}function jc(e,n,t){let i=this.cache,c=t.allocateTextureUnit();i[0]!==c&&(e.uniform1i(this.addr,c),i[0]=c);let s;this.type===e.SAMPLER_CUBE_SHADOW?s=Cn(ta):s=ra,t.setTextureCube(n||s,c)}function ef(e,n,t){let i=this.cache,c=t.allocateTextureUnit();i[0]!==c&&(e.uniform1i(this.addr,c),i[0]=c),t.setTexture2DArray(n||na,c)}function tf(e){switch(e){case 5126:return Fc;case 35664:return Oc;case 35665:return Bc;case 35666:return Gc;case 35674:return Hc;case 35675:return Vc;case 35676:return Wc;case 5124:case 35670:return kc;case 35667:case 35671:return zc;case 35668:case 35672:return Xc;case 35669:case 35673:return qc;case 5125:return Kc;case 36294:return Yc;case 36295:return Zc;case 36296:return $c;case 35678:case 36198:case 36298:case 36306:case 35682:return Qc;case 35679:case 36299:case 36307:return Jc;case 35680:case 36300:case 36308:case 36293:return jc;case 36289:case 36303:case 36311:case 36292:return ef}}function nf(e,n){e.uniform1fv(this.addr,n)}function rf(e,n){let t=rn(n,this.size,2);e.uniform2fv(this.addr,t)}function af(e,n){let t=rn(n,this.size,3);e.uniform3fv(this.addr,t)}function of(e,n){let t=rn(n,this.size,4);e.uniform4fv(this.addr,t)}function sf(e,n){let t=rn(n,this.size,4);e.uniformMatrix2fv(this.addr,!1,t)}function lf(e,n){let t=rn(n,this.size,9);e.uniformMatrix3fv(this.addr,!1,t)}function cf(e,n){let t=rn(n,this.size,16);e.uniformMatrix4fv(this.addr,!1,t)}function ff(e,n){e.uniform1iv(this.addr,n)}function df(e,n){e.uniform2iv(this.addr,n)}function uf(e,n){e.uniform3iv(this.addr,n)}function pf(e,n){e.uniform4iv(this.addr,n)}function hf(e,n){e.uniform1uiv(this.addr,n)}function mf(e,n){e.uniform2uiv(this.addr,n)}function _f(e,n){e.uniform3uiv(this.addr,n)}function gf(e,n){e.uniform4uiv(this.addr,n)}function vf(e,n,t){let i=this.cache,c=n.length,s=bn(t,c);ot(i,s)||(e.uniform1iv(this.addr,s),st(i,s));let u;this.type===e.SAMPLER_2D_SHADOW?u=Cn(ea):u=jr;for(let E=0;E!==c;++E)t.setTexture2D(n[E]||u,s[E])}function Sf(e,n,t){let i=this.cache,c=n.length,s=bn(t,c);ot(i,s)||(e.uniform1iv(this.addr,s),st(i,s));for(let u=0;u!==c;++u)t.setTexture3D(n[u]||ia,s[u])}function Ef(e,n,t){let i=this.cache,c=n.length,s=bn(t,c);ot(i,s)||(e.uniform1iv(this.addr,s),st(i,s));let u;this.type===e.SAMPLER_CUBE_SHADOW?u=Cn(ta):u=ra;for(let E=0;E!==c;++E)t.setTextureCube(n[E]||u,s[E])}function Mf(e,n,t){let i=this.cache,c=n.length,s=bn(t,c);ot(i,s)||(e.uniform1iv(this.addr,s),st(i,s));for(let u=0;u!==c;++u)t.setTexture2DArray(n[u]||na,s[u])}function xf(e){switch(e){case 5126:return nf;case 35664:return rf;case 35665:return af;case 35666:return of;case 35674:return sf;case 35675:return lf;case 35676:return cf;case 5124:case 35670:return ff;case 35667:case 35671:return df;case 35668:case 35672:return uf;case 35669:case 35673:return pf;case 5125:return hf;case 36294:return mf;case 36295:return _f;case 36296:return gf;case 35678:case 36198:case 36298:case 36306:case 35682:return vf;case 35679:case 36299:case 36307:return Sf;case 35680:case 36300:case 36308:case 36293:return Ef;case 36289:case 36303:case 36311:case 36292:return Mf}}var Xn=class{constructor(n,t,i){this.id=n,this.addr=i,this.cache=[],this.type=t.type,this.setValue=tf(t.type)}},qn=class{constructor(n,t,i){this.id=n,this.addr=i,this.cache=[],this.type=t.type,this.size=t.size,this.setValue=xf(t.type)}},Kn=class{constructor(n){this.id=n,this.seq=[],this.map={}}setValue(n,t,i){let c=this.seq;for(let s=0,u=c.length;s!==u;++s){let E=c[s];E.setValue(n,t[E.id],i)}}},On=/(\w+)(\])?(\[|\.)?/g;function cr(e,n){e.seq.push(n),e.map[n.id]=n}function Tf(e,n,t){let i=e.name,c=i.length;for(On.lastIndex=0;;){let s=On.exec(i),u=On.lastIndex,E=s[1],A=s[2]==="]",w=s[3];if(A&&(E=E|0),w===void 0||w==="["&&u+2===c){cr(t,w===void 0?new Xn(E,e,n):new qn(E,e,n));break}else{let I=t.map[E];I===void 0&&(I=new Kn(E),cr(t,I)),t=I}}}var Zt=class{constructor(n,t){this.seq=[],this.map={};let i=n.getProgramParameter(t,n.ACTIVE_UNIFORMS);for(let u=0;u<i;++u){let E=n.getActiveUniform(t,u),A=n.getUniformLocation(t,E.name);Tf(E,A,this)}let c=[],s=[];for(let u of this.seq)u.type===n.SAMPLER_2D_SHADOW||u.type===n.SAMPLER_CUBE_SHADOW||u.type===n.SAMPLER_2D_ARRAY_SHADOW?c.push(u):s.push(u);c.length>0&&(this.seq=c.concat(s))}setValue(n,t,i,c){let s=this.map[t];s!==void 0&&s.setValue(n,i,c)}setOptional(n,t,i){let c=t[i];c!==void 0&&this.setValue(n,i,c)}static upload(n,t,i,c){for(let s=0,u=t.length;s!==u;++s){let E=t[s],A=i[E.id];A.needsUpdate!==!1&&E.setValue(n,A.value,c)}}static seqWithValue(n,t){let i=[];for(let c=0,s=n.length;c!==s;++c){let u=n[c];u.id in t&&i.push(u)}return i}};function fr(e,n,t){let i=e.createShader(n);return e.shaderSource(i,t),e.compileShader(i),i}var Af=37297,Rf=0;function bf(e,n){let t=e.split(`
`),i=[],c=Math.max(n-6,0),s=Math.min(n+6,t.length);for(let u=c;u<s;u++){let E=u+1;i.push(`${E===n?">":" "} ${E}: ${t[u]}`)}return i.join(`
`)}var dr=new Oe;function Cf(e){et._getMatrix(dr,et.workingColorSpace,e);let n=`mat3( ${dr.elements.map(t=>t.toFixed(4))} )`;switch(et.getTransfer(e)){case Gr:return[n,"LinearTransferOETF"];case Xe:return[n,"sRGBTransferOETF"];default:return Ve("WebGLProgram: Unsupported color space: ",e),[n,"LinearTransferOETF"]}}function ur(e,n,t){let i=e.getShaderParameter(n,e.COMPILE_STATUS),s=(e.getShaderInfoLog(n)||"").trim();if(i&&s==="")return"";let u=/ERROR: 0:(\d+)/.exec(s);if(u){let E=parseInt(u[1]);return t.toUpperCase()+`

`+s+`

`+bf(e.getShaderSource(n),E)}else return s}function Lf(e,n){let t=Cf(n);return[`vec4 ${e}( vec4 value ) {`,`	return ${t[1]}( vec4( ${t[0]} * value.rgb, value.a ) );`,"}"].join(`
`)}var Pf={[Fr]:"Linear",[yr]:"Reinhard",[Ir]:"Cineon",[Nr]:"ACESFilmic",[Ur]:"AgX",[wr]:"Neutral",[Dr]:"Custom"};function Df(e,n){let t=Pf[n];return t===void 0?(Ve("WebGLProgram: Unsupported toneMapping:",n),"vec3 "+e+"( vec3 color ) { return LinearToneMapping( color ); }"):"vec3 "+e+"( vec3 color ) { return "+t+"ToneMapping( color ); }"}var gn=new ke;function wf(){et.getLuminanceCoefficients(gn);let e=gn.x.toFixed(4),n=gn.y.toFixed(4),t=gn.z.toFixed(4);return["float luminance( const in vec3 rgb ) {",`	const vec3 weights = vec3( ${e}, ${n}, ${t} );`,"	return dot( weights, rgb );","}"].join(`
`)}function Uf(e){return[e.extensionClipCullDistance?"#extension GL_ANGLE_clip_cull_distance : require":"",e.extensionMultiDraw?"#extension GL_ANGLE_multi_draw : require":""].filter(cn).join(`
`)}function Nf(e){let n=[];for(let t in e){let i=e[t];i!==!1&&n.push("#define "+t+" "+i)}return n.join(`
`)}function If(e,n){let t={},i=e.getProgramParameter(n,e.ACTIVE_ATTRIBUTES);for(let c=0;c<i;c++){let s=e.getActiveAttrib(n,c),u=s.name,E=1;s.type===e.FLOAT_MAT2&&(E=2),s.type===e.FLOAT_MAT3&&(E=3),s.type===e.FLOAT_MAT4&&(E=4),t[u]={type:s.type,location:e.getAttribLocation(n,u),locationSize:E}}return t}function cn(e){return e!==""}function pr(e,n){let t=n.numSpotLightShadows+n.numSpotLightMaps-n.numSpotLightShadowsWithMaps;return e.replace(/NUM_SUN_LIGHTS/g,n.numSunLights).replace(/NUM_DIR_LIGHTS/g,n.numDirLights).replace(/NUM_SPOT_LIGHTS/g,n.numSpotLights).replace(/NUM_SPOT_LIGHT_MAPS/g,n.numSpotLightMaps).replace(/NUM_SPOT_LIGHT_COORDS/g,t).replace(/NUM_RECT_AREA_LIGHTS/g,n.numRectAreaLights).replace(/NUM_POINT_LIGHTS/g,n.numPointLights).replace(/NUM_HEMI_LIGHTS/g,n.numHemiLights).replace(/NUM_SUN_LIGHT_SHADOWS/g,n.numSunLightShadows).replace(/NUM_DIR_LIGHT_SHADOWS/g,n.numDirLightShadows).replace(/NUM_SPOT_LIGHT_SHADOWS_WITH_MAPS/g,n.numSpotLightShadowsWithMaps).replace(/NUM_SPOT_LIGHT_SHADOWS/g,n.numSpotLightShadows).replace(/NUM_POINT_LIGHT_SHADOWS/g,n.numPointLightShadows).replace(/NUM_LIGHT_PROBE_GRIDS/g,n.numLightProbeGrids)}function hr(e,n){return e.replace(/NUM_CLIPPING_PLANES/g,n.numClippingPlanes).replace(/UNION_CLIPPING_PLANES/g,n.numClippingPlanes-n.numClipIntersection)}var yf=/^[ \t]*#include +<([\w\d./]+)>/gm;function Yn(e){return e.replace(yf,Ff)}function Ff(e,n){let t=Ue[n];if(t===void 0)throw new Error("THREE.WebGLProgram: Can not resolve #include <"+n+">");return Yn(t)}var Of=/#pragma unroll_loop_start\s+for\s*\(\s*int\s+i\s*=\s*(\d+)\s*;\s*i\s*<\s*(\d+)\s*;\s*i\s*\+\+\s*\)\s*{([\s\S]+?)}\s+#pragma unroll_loop_end/g;function mr(e){return e.replace(Of,Bf)}function Bf(e,n,t,i){let c="";for(let s=parseInt(n);s<parseInt(t);s++)c+=i.replace(/\[\s*i\s*\]/g,"[ "+s+" ]").replace(/UNROLLED_LOOP_INDEX/g,s);return c}function _r(e){let n=`precision ${e.precision} float;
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
#define LOW_PRECISION`),n}var Gf={[En]:"SHADOWMAP_TYPE_PCF",[ln]:"SHADOWMAP_TYPE_VSM"};function Hf(e){return Gf[e.shadowMapType]||"SHADOWMAP_TYPE_BASIC"}var Vf={[Xt]:"ENVMAP_MODE_REFRACTION"};function Wf(e){return e.envMap===!1?"ENVMAP_MODE_REFLECTION":Vf[e.envMapMode]||"ENVMAP_MODE_REFLECTION"}var kf={[Ea]:"ENVMAP_BLENDING_MULTIPLY",[Sa]:"ENVMAP_BLENDING_MIX",[va]:"ENVMAP_BLENDING_ADD"};function zf(e){return e.envMap===!1?"ENVMAP_BLENDING_NONE":kf[e.combine]||"ENVMAP_BLENDING_NONE"}function Xf(e,n,t,i){let c=e.getContext(),s=t.defines,u=t.vertexShader,E=t.fragmentShader,A=Hf(t),w=t.envMapPMREM===!0?"ENVMAP_TYPE_PMREM":"ENVMAP_TYPE_CUBE",y=Wf(t),I=zf(t),g=Uf(t),M=Nf(s),T=c.createProgram(),B,f,l=t.glslVersion?"#version "+t.glslVersion+`
`:"";t.isRawShaderMaterial?(B=["#define SHADER_TYPE "+t.shaderType,"#define SHADER_NAME "+t.shaderName,M].filter(cn).join(`
`),B.length>0&&(B+=`
`),f=["#define SHADER_TYPE "+t.shaderType,"#define SHADER_NAME "+t.shaderName,M].filter(cn).join(`
`),f.length>0&&(f+=`
`)):(B=[_r(t),"#define SHADER_TYPE "+t.shaderType,"#define SHADER_NAME "+t.shaderName,M,t.extensionClipCullDistance?"#define USE_CLIP_DISTANCE":"",t.batching?"#define USE_BATCHING":"",t.batchingColor?"#define USE_BATCHING_COLOR":"",t.instancing?"#define USE_INSTANCING":"",t.instancingColor?"#define USE_INSTANCING_COLOR":"",t.instancingMorph?"#define USE_INSTANCING_MORPH":"",t.useFog&&t.fog?"#define USE_FOG":"",t.useFog&&t.fogExp2?"#define FOG_EXP2":"",t.map?"#define USE_MAP":"",t.envMap?"#define USE_ENVMAP":"",t.envMap?"#define "+y:"",t.lightMap?"#define USE_LIGHTMAP":"",t.aoMap?"#define USE_AOMAP":"",t.bumpMap?"#define USE_BUMPMAP":"",t.normalMap?"#define USE_NORMALMAP":"",t.normalMapObjectSpace?"#define USE_NORMALMAP_OBJECTSPACE":"",t.normalMapTangentSpace?"#define USE_NORMALMAP_TANGENTSPACE":"",t.displacementMap?"#define USE_DISPLACEMENTMAP":"",t.emissiveMap?"#define USE_EMISSIVEMAP":"",t.anisotropy?"#define USE_ANISOTROPY":"",t.anisotropyMap?"#define USE_ANISOTROPYMAP":"",t.clearcoatMap?"#define USE_CLEARCOATMAP":"",t.clearcoatRoughnessMap?"#define USE_CLEARCOAT_ROUGHNESSMAP":"",t.clearcoatNormalMap?"#define USE_CLEARCOAT_NORMALMAP":"",t.diffuseRoughnessMap?"#define USE_DIFFUSE_ROUGHNESSMAP":"",t.iridescenceMap?"#define USE_IRIDESCENCEMAP":"",t.iridescenceThicknessMap?"#define USE_IRIDESCENCE_THICKNESSMAP":"",t.specularMap?"#define USE_SPECULARMAP":"",t.specularColorMap?"#define USE_SPECULAR_COLORMAP":"",t.specularIntensityMap?"#define USE_SPECULAR_INTENSITYMAP":"",t.roughnessMap?"#define USE_ROUGHNESSMAP":"",t.metalnessMap?"#define USE_METALNESSMAP":"",t.alphaMap?"#define USE_ALPHAMAP":"",t.alphaHash?"#define USE_ALPHAHASH":"",t.transmission?"#define USE_TRANSMISSION":"",t.transmissionMap?"#define USE_TRANSMISSIONMAP":"",t.thicknessMap?"#define USE_THICKNESSMAP":"",t.sheenColorMap?"#define USE_SHEEN_COLORMAP":"",t.sheenRoughnessMap?"#define USE_SHEEN_ROUGHNESSMAP":"",t.mapUv?"#define MAP_UV "+t.mapUv:"",t.alphaMapUv?"#define ALPHAMAP_UV "+t.alphaMapUv:"",t.lightMapUv?"#define LIGHTMAP_UV "+t.lightMapUv:"",t.aoMapUv?"#define AOMAP_UV "+t.aoMapUv:"",t.emissiveMapUv?"#define EMISSIVEMAP_UV "+t.emissiveMapUv:"",t.bumpMapUv?"#define BUMPMAP_UV "+t.bumpMapUv:"",t.normalMapUv?"#define NORMALMAP_UV "+t.normalMapUv:"",t.displacementMapUv?"#define DISPLACEMENTMAP_UV "+t.displacementMapUv:"",t.metalnessMapUv?"#define METALNESSMAP_UV "+t.metalnessMapUv:"",t.roughnessMapUv?"#define ROUGHNESSMAP_UV "+t.roughnessMapUv:"",t.anisotropyMapUv?"#define ANISOTROPYMAP_UV "+t.anisotropyMapUv:"",t.clearcoatMapUv?"#define CLEARCOATMAP_UV "+t.clearcoatMapUv:"",t.clearcoatNormalMapUv?"#define CLEARCOAT_NORMALMAP_UV "+t.clearcoatNormalMapUv:"",t.clearcoatRoughnessMapUv?"#define CLEARCOAT_ROUGHNESSMAP_UV "+t.clearcoatRoughnessMapUv:"",t.diffuseRoughnessMapUv?"#define DIFFUSE_ROUGHNESSMAP_UV "+t.diffuseRoughnessMapUv:"",t.iridescenceMapUv?"#define IRIDESCENCEMAP_UV "+t.iridescenceMapUv:"",t.iridescenceThicknessMapUv?"#define IRIDESCENCE_THICKNESSMAP_UV "+t.iridescenceThicknessMapUv:"",t.sheenColorMapUv?"#define SHEEN_COLORMAP_UV "+t.sheenColorMapUv:"",t.sheenRoughnessMapUv?"#define SHEEN_ROUGHNESSMAP_UV "+t.sheenRoughnessMapUv:"",t.specularMapUv?"#define SPECULARMAP_UV "+t.specularMapUv:"",t.specularColorMapUv?"#define SPECULAR_COLORMAP_UV "+t.specularColorMapUv:"",t.specularIntensityMapUv?"#define SPECULAR_INTENSITYMAP_UV "+t.specularIntensityMapUv:"",t.transmissionMapUv?"#define TRANSMISSIONMAP_UV "+t.transmissionMapUv:"",t.thicknessMapUv?"#define THICKNESSMAP_UV "+t.thicknessMapUv:"",t.vertexTangents&&t.flatShading===!1?"#define USE_TANGENT":"",t.vertexNormals?"#define HAS_NORMAL":"",t.vertexColors?"#define USE_COLOR":"",t.vertexAlphas?"#define USE_COLOR_ALPHA":"",t.vertexUv1s?"#define USE_UV1":"",t.vertexUv2s?"#define USE_UV2":"",t.vertexUv3s?"#define USE_UV3":"",t.pointsUvs?"#define USE_POINTS_UV":"",t.flatShading?"#define FLAT_SHADED":"",t.skinning?"#define USE_SKINNING":"",t.morphTargets?"#define USE_MORPHTARGETS":"",t.morphNormals&&t.flatShading===!1?"#define USE_MORPHNORMALS":"",t.morphColors?"#define USE_MORPHCOLORS":"",t.morphTargetsCount>0?"#define MORPHTARGETS_TEXTURE_STRIDE "+t.morphTextureStride:"",t.morphTargetsCount>0?"#define MORPHTARGETS_COUNT "+t.morphTargetsCount:"",t.doubleSided?"#define DOUBLE_SIDED":"",t.flipSided?"#define FLIP_SIDED":"",t.shadowMapEnabled?"#define USE_SHADOWMAP":"",t.shadowMapEnabled?"#define "+A:"",t.sizeAttenuation?"#define USE_SIZEATTENUATION":"",t.logarithmicDepthBuffer?"#define USE_LOGARITHMIC_DEPTH_BUFFER":"",t.reversedDepthBuffer?"#define USE_REVERSED_DEPTH_BUFFER":"","uniform mat4 modelMatrix;","uniform mat4 modelViewMatrix;","uniform mat4 projectionMatrix;","uniform mat4 viewMatrix;","uniform mat3 normalMatrix;","uniform vec3 cameraPosition;","uniform bool isOrthographic;","#ifdef USE_INSTANCING","	attribute mat4 instanceMatrix;","#endif","#ifdef USE_INSTANCING_COLOR","	attribute vec3 instanceColor;","#endif","#ifdef USE_INSTANCING_MORPH","	uniform sampler2D morphTexture;","#endif","attribute vec3 position;","attribute vec3 normal;","attribute vec2 uv;","#ifdef USE_UV1","	attribute vec2 uv1;","#endif","#ifdef USE_UV2","	attribute vec2 uv2;","#endif","#ifdef USE_UV3","	attribute vec2 uv3;","#endif","#ifdef USE_TANGENT","	attribute vec4 tangent;","#endif","#if defined( USE_COLOR_ALPHA )","	attribute vec4 color;","#elif defined( USE_COLOR )","	attribute vec3 color;","#endif","#ifdef USE_SKINNING","	attribute vec4 skinIndex;","	attribute vec4 skinWeight;","#endif",`
`].filter(cn).join(`
`),f=[_r(t),"#define SHADER_TYPE "+t.shaderType,"#define SHADER_NAME "+t.shaderName,M,t.useFog&&t.fog?"#define USE_FOG":"",t.useFog&&t.fogExp2?"#define FOG_EXP2":"",t.alphaToCoverage?"#define ALPHA_TO_COVERAGE":"",t.map?"#define USE_MAP":"",t.matcap?"#define USE_MATCAP":"",t.envMap?"#define USE_ENVMAP":"",t.envMap?"#define "+w:"",t.envMap?"#define "+y:"",t.envMap?"#define "+I:"",t.envMapPMREM?"#define ENVMAP_MAX_LOD "+t.envMapMaxLod+".0":"",t.envMapPMREM?"#define ENVMAP_SIZE "+t.envMapSize+".0":"",t.lightMap?"#define USE_LIGHTMAP":"",t.aoMap?"#define USE_AOMAP":"",t.bumpMap?"#define USE_BUMPMAP":"",t.normalMap?"#define USE_NORMALMAP":"",t.normalMapObjectSpace?"#define USE_NORMALMAP_OBJECTSPACE":"",t.normalMapTangentSpace?"#define USE_NORMALMAP_TANGENTSPACE":"",t.packedNormalMap?"#define USE_PACKED_NORMALMAP":"",t.emissiveMap?"#define USE_EMISSIVEMAP":"",t.anisotropy?"#define USE_ANISOTROPY":"",t.anisotropyMap?"#define USE_ANISOTROPYMAP":"",t.clearcoat?"#define USE_CLEARCOAT":"",t.clearcoatMap?"#define USE_CLEARCOATMAP":"",t.clearcoatRoughnessMap?"#define USE_CLEARCOAT_ROUGHNESSMAP":"",t.clearcoatNormalMap?"#define USE_CLEARCOAT_NORMALMAP":"",t.diffuseRoughness?"#define USE_DIFFUSE_ROUGHNESS":"",t.diffuseRoughnessMap?"#define USE_DIFFUSE_ROUGHNESSMAP":"",t.dispersion?"#define USE_DISPERSION":"",t.retroreflection?"#define USE_RETROREFLECTION":"",t.iridescence?"#define USE_IRIDESCENCE":"",t.iridescenceMap?"#define USE_IRIDESCENCEMAP":"",t.iridescenceThicknessMap?"#define USE_IRIDESCENCE_THICKNESSMAP":"",t.specularMap?"#define USE_SPECULARMAP":"",t.specularColorMap?"#define USE_SPECULAR_COLORMAP":"",t.specularIntensityMap?"#define USE_SPECULAR_INTENSITYMAP":"",t.roughnessMap?"#define USE_ROUGHNESSMAP":"",t.metalnessMap?"#define USE_METALNESSMAP":"",t.alphaMap?"#define USE_ALPHAMAP":"",t.alphaTest?"#define USE_ALPHATEST":"",t.alphaHash?"#define USE_ALPHAHASH":"",t.sheen?"#define USE_SHEEN":"",t.sheenColorMap?"#define USE_SHEEN_COLORMAP":"",t.sheenRoughnessMap?"#define USE_SHEEN_ROUGHNESSMAP":"",t.transmission?"#define USE_TRANSMISSION":"",t.transmissionMap?"#define USE_TRANSMISSIONMAP":"",t.thicknessMap?"#define USE_THICKNESSMAP":"",t.vertexTangents&&t.flatShading===!1?"#define USE_TANGENT":"",t.vertexColors||t.instancingColor?"#define USE_COLOR":"",t.vertexAlphas||t.batchingColor?"#define USE_COLOR_ALPHA":"",t.vertexUv1s?"#define USE_UV1":"",t.vertexUv2s?"#define USE_UV2":"",t.vertexUv3s?"#define USE_UV3":"",t.pointsUvs?"#define USE_POINTS_UV":"",t.gradientMap?"#define USE_GRADIENTMAP":"",t.flatShading?"#define FLAT_SHADED":"",t.doubleSided?"#define DOUBLE_SIDED":"",t.flipSided?"#define FLIP_SIDED":"",t.shadowMapEnabled?"#define USE_SHADOWMAP":"",t.shadowMapEnabled?"#define "+A:"",t.premultipliedAlpha?"#define PREMULTIPLIED_ALPHA":"",t.decodeVideoTexture?"#define DECODE_VIDEO_TEXTURE":"",t.decodeVideoTextureEmissive?"#define DECODE_VIDEO_TEXTURE_EMISSIVE":"",t.logarithmicDepthBuffer?"#define USE_LOGARITHMIC_DEPTH_BUFFER":"",t.reversedDepthBuffer?"#define USE_REVERSED_DEPTH_BUFFER":"","uniform mat4 viewMatrix;","uniform vec3 cameraPosition;","uniform bool isOrthographic;",t.toneMapping!==Ft?"#define TONE_MAPPING":"",t.toneMapping!==Ft?Ue.tonemapping_pars_fragment:"",t.toneMapping!==Ft?Df("toneMapping",t.toneMapping):"",t.dithering?"#define DITHERING":"",t.opaque?"#define OPAQUE":"",Ue.colorspace_pars_fragment,Lf("linearToOutputTexel",t.outputColorSpace),wf(),t.useDepthPacking?"#define DEPTH_PACKING "+t.depthPacking:"",`
`].filter(cn).join(`
`)),u=Yn(u),u=pr(u,t),u=hr(u,t),E=Yn(E),E=pr(E,t),E=hr(E,t),u=mr(u),E=mr(E),t.isRawShaderMaterial!==!0&&(l=`#version 300 es
`,B=[g,"#define attribute in","#define varying out","#define texture2D texture"].join(`
`)+`
`+B,f=["#define varying in",t.glslVersion===pi?"":"layout(location = 0) out highp vec4 pc_fragColor;",t.glslVersion===pi?"":"#define gl_FragColor pc_fragColor","#define gl_FragDepthEXT gl_FragDepth","#define texture2D texture","#define textureCube texture","#define texture2DProj textureProj","#define texture2DLodEXT textureLod","#define texture2DProjLodEXT textureProjLod","#define textureCubeLodEXT textureLod","#define texture2DGradEXT textureGrad","#define texture2DProjGradEXT textureProjGrad","#define textureCubeGradEXT textureGrad"].join(`
`)+`
`+f);let S=l+B+u,N=l+f+E,R=fr(c,c.VERTEX_SHADER,S),L=fr(c,c.FRAGMENT_SHADER,N);c.attachShader(T,R),c.attachShader(T,L),t.index0AttributeName!==void 0?c.bindAttribLocation(T,0,t.index0AttributeName):t.hasPositionAttribute===!0&&c.bindAttribLocation(T,0,"position"),c.linkProgram(T);function m(x){if(e.debug.checkShaderErrors){let F=c.getProgramInfoLog(T)||"",q=c.getShaderInfoLog(R)||"",P=c.getShaderInfoLog(L)||"",W=F.trim(),J=q.trim(),Q=P.trim(),G=!0,j=!0;if(c.getProgramParameter(T,c.LINK_STATUS)===!1)if(G=!1,typeof e.debug.onShaderError=="function")e.debug.onShaderError(c,T,R,L);else{let K=ur(c,R,"vertex"),te=ur(c,L,"fragment");Je("WebGLProgram: Shader Error "+c.getError()+" - VALIDATE_STATUS "+c.getProgramParameter(T,c.VALIDATE_STATUS)+`

Material Name: `+x.name+`
Material Type: `+x.type+`

Program Info Log: `+W+`
`+K+`
`+te)}else W!==""?Ve("WebGLProgram: Program Info Log:",W):(J===""||Q==="")&&(j=!1);j&&(x.diagnostics={runnable:G,programLog:W,vertexShader:{log:J,prefix:B},fragmentShader:{log:Q,prefix:f}})}c.deleteShader(R),c.deleteShader(L),r=new Zt(c,T),p=If(c,T)}let r;this.getUniforms=function(){return r===void 0&&m(this),r};let p;this.getAttributes=function(){return p===void 0&&m(this),p};let k=t.rendererExtensionParallelShaderCompile===!1;return this.isReady=function(){return k===!1&&(k=c.getProgramParameter(T,Af)),k},this.destroy=function(){i.releaseStatesOfProgram(this),c.deleteProgram(T),this.program=void 0},this.type=t.shaderType,this.name=t.shaderName,this.id=Rf++,this.cacheKey=n,this.usedTimes=1,this.program=T,this.vertexShader=R,this.fragmentShader=L,this}var qf=0,Zn=class{constructor(){this.shaderCache=new Map,this.materialCache=new Map}update(n,t,i){let c=this._getShaderCacheForMaterial(n);return c.has(t)===!1&&(c.add(t),t.usedTimes++),c.has(i)===!1&&(c.add(i),i.usedTimes++),this}remove(n){let t=this.materialCache.get(n);for(let i of t)i.usedTimes--,i.usedTimes===0&&this.shaderCache.delete(i.code);return this.materialCache.delete(n),this}getVertexShaderStage(n){return this._getShaderStage(n.vertexShader)}getFragmentShaderStage(n){return this._getShaderStage(n.fragmentShader)}dispose(){this.shaderCache.clear(),this.materialCache.clear()}_getShaderCacheForMaterial(n){let t=this.materialCache,i=t.get(n);return i===void 0&&(i=new Set,t.set(n,i)),i}_getShaderStage(n){let t=this.shaderCache,i=t.get(n);return i===void 0&&(i=new $n(n),t.set(n,i)),i}},$n=class{constructor(n){this.id=qf++,this.code=n,this.usedTimes=0}};function Kf(e){return e===en||e===Vn||e===Wn}function Yf(e,n,t,i,c,s){let u=new Ta,E=new Zn,A=new Set,w=[],y=new Map,I=i.logarithmicDepthBuffer,g={MeshDepthMaterial:"depth",MeshDistanceMaterial:"distance",MeshNormalMaterial:"normal",MeshBasicMaterial:"basic",MeshLambertMaterial:"lambert",MeshPhongMaterial:"phong",MeshToonMaterial:"toon",MeshStandardMaterial:"physical",MeshPhysicalMaterial:"physical",MeshMatcapMaterial:"matcap",LineBasicMaterial:"basic",LineDashedMaterial:"dashed",PointsMaterial:"points",ShadowMaterial:"shadow",SpriteMaterial:"sprite"};function M(r){return A.add(r),r===0?"uv":`uv${r}`}function T(r,p,k,x,F,q){let P=x.fog,W=F.geometry,J=r.isMeshStandardMaterial||r.isMeshLambertMaterial||r.isMeshPhongMaterial?x.environment:null,Q=r.isMeshStandardMaterial||r.isMeshLambertMaterial&&!r.envMap||r.isMeshPhongMaterial&&!r.envMap,G=n.get(r.envMap||J,Q),j=g[r.type],K=i.precision;r.precision!==null&&(K=i.getMaxPrecision(r.precision),K!==r.precision&&Ve("WebGLProgram.getParameters:",r.precision,"not supported, using",K,"instead."));let te=W.morphAttributes.position||W.morphAttributes.normal||W.morphAttributes.color,Me=te!==void 0?te.length:0,xe=0;W.morphAttributes.position!==void 0&&(xe=1),W.morphAttributes.normal!==void 0&&(xe=2),W.morphAttributes.color!==void 0&&(xe=3);let He,X,pe,ve;if(j){let fe=wt[j];He=fe.vertexShader,X=fe.fragmentShader}else{He=r.vertexShader,X=r.fragmentShader;let fe=E.getVertexShaderStage(r),we=E.getFragmentShaderStage(r);E.update(r,fe,we),pe=fe.id,ve=we.id}let be=e.getRenderTarget(),he=e.state.buffers.depth.getReversed(),Ie=F.isInstancedMesh===!0,ht=F.isBatchedMesh===!0,Le=!!r.map,qe=!!r.matcap,Ye=!!G,ye=Ye&&G.isPMREMTexture===!0,ct=!!r.aoMap,tt=!!r.lightMap,Et=!!r.bumpMap&&r.wireframe===!1,Ze=!!r.normalMap,Rt=!!r.displacementMap,ft=!!r.emissiveMap,vt=!!r.metalnessMap,Mt=!!r.roughnessMap,xt=r.anisotropy>0,v=r.clearcoat>0,Tt=r.diffuseRoughness>0,$e=r.dispersion>0,Qe=r.retroreflectivity>0,re=r.iridescence>0,rt=r.sheen>0,Ae=r.transmission>0,Pe=xt&&!!r.anisotropyMap,d=v&&!!r.clearcoatMap,a=v&&!!r.clearcoatNormalMap,b=v&&!!r.clearcoatRoughnessMap,Y=Tt&&!!r.diffuseRoughnessMap,z=re&&!!r.iridescenceMap,ne=re&&!!r.iridescenceThicknessMap,ae=rt&&!!r.sheenColorMap,H=rt&&!!r.sheenRoughnessMap,V=!!r.specularMap,ie=!!r.specularColorMap,me=!!r.specularIntensityMap,h=Ae&&!!r.transmissionMap,O=Ae&&!!r.thicknessMap,Z=!!r.gradientMap,ee=!!r.alphaMap,le=r.alphaTest>0,ce=!!r.alphaHash,Re=!!r.extensions,$=Ft;r.toneMapped&&(be===null||be.isXRRenderTarget===!0)&&($=e.toneMapping);let De=ye?G.isCompressedCubeTexture?G.image[0].mipmaps:G.mipmaps:null,Ee={shaderID:j,shaderType:r.type,shaderName:r.name,vertexShader:He,fragmentShader:X,defines:r.defines,customVertexShaderID:pe,customFragmentShaderID:ve,isRawShaderMaterial:r.isRawShaderMaterial===!0,glslVersion:r.glslVersion,precision:K,batching:ht,batchingColor:ht&&F._colorsTexture!==null,instancing:Ie,instancingColor:Ie&&F.instanceColor!==null,instancingMorph:Ie&&F.morphTexture!==null,outputColorSpace:be===null?e.outputColorSpace:be.isXRRenderTarget===!0?be.texture.colorSpace:et.workingColorSpace,alphaToCoverage:!!r.alphaToCoverage,map:Le,matcap:qe,envMap:Ye,envMapMode:Ye&&G.mapping,envMapPMREM:ye,envMapMaxLod:ye?De.length-1:null,envMapSize:ye?De[0].width:null,aoMap:ct,lightMap:tt,bumpMap:Et,normalMap:Ze,displacementMap:Rt,emissiveMap:ft,normalMapObjectSpace:Ze&&r.normalMapType===xa,normalMapTangentSpace:Ze&&r.normalMapType===hi,packedNormalMap:Ze&&r.normalMapType===hi&&Kf(r.normalMap.format),metalnessMap:vt,roughnessMap:Mt,anisotropy:xt,anisotropyMap:Pe,clearcoat:v,clearcoatMap:d,clearcoatNormalMap:a,clearcoatRoughnessMap:b,diffuseRoughness:Tt,diffuseRoughnessMap:Y,dispersion:$e,retroreflection:Qe,iridescence:re,iridescenceMap:z,iridescenceThicknessMap:ne,sheen:rt,sheenColorMap:ae,sheenRoughnessMap:H,specularMap:V,specularColorMap:ie,specularIntensityMap:me,transmission:Ae,transmissionMap:h,thicknessMap:O,gradientMap:Z,opaque:r.transparent===!1&&r.blending===Mn&&r.alphaToCoverage===!1,alphaMap:ee,alphaTest:le,alphaHash:ce,combine:r.combine,mapUv:Le&&M(r.map.channel),aoMapUv:ct&&M(r.aoMap.channel),lightMapUv:tt&&M(r.lightMap.channel),bumpMapUv:Et&&M(r.bumpMap.channel),normalMapUv:Ze&&M(r.normalMap.channel),displacementMapUv:Rt&&M(r.displacementMap.channel),emissiveMapUv:ft&&M(r.emissiveMap.channel),metalnessMapUv:vt&&M(r.metalnessMap.channel),roughnessMapUv:Mt&&M(r.roughnessMap.channel),anisotropyMapUv:Pe&&M(r.anisotropyMap.channel),clearcoatMapUv:d&&M(r.clearcoatMap.channel),clearcoatNormalMapUv:a&&M(r.clearcoatNormalMap.channel),clearcoatRoughnessMapUv:b&&M(r.clearcoatRoughnessMap.channel),diffuseRoughnessMapUv:Y&&M(r.diffuseRoughnessMap.channel),iridescenceMapUv:z&&M(r.iridescenceMap.channel),iridescenceThicknessMapUv:ne&&M(r.iridescenceThicknessMap.channel),sheenColorMapUv:ae&&M(r.sheenColorMap.channel),sheenRoughnessMapUv:H&&M(r.sheenRoughnessMap.channel),specularMapUv:V&&M(r.specularMap.channel),specularColorMapUv:ie&&M(r.specularColorMap.channel),specularIntensityMapUv:me&&M(r.specularIntensityMap.channel),transmissionMapUv:h&&M(r.transmissionMap.channel),thicknessMapUv:O&&M(r.thicknessMap.channel),alphaMapUv:ee&&M(r.alphaMap.channel),vertexTangents:!!W.attributes.tangent&&(Ze||xt),vertexNormals:!!W.attributes.normal,vertexColors:r.vertexColors,vertexAlphas:r.vertexColors===!0&&!!W.attributes.color&&W.attributes.color.itemSize===4,pointsUvs:F.isPoints===!0&&!!W.attributes.uv&&(Le||ee),fog:!!P,useFog:r.fog===!0,fogExp2:!!P&&P.isFogExp2,flatShading:r.wireframe===!1&&(r.flatShading===!0||W.attributes.normal===void 0&&Ze===!1&&(r.isMeshLambertMaterial||r.isMeshPhongMaterial||r.isMeshStandardMaterial||r.isMeshPhysicalMaterial)),sizeAttenuation:r.sizeAttenuation===!0,logarithmicDepthBuffer:I,reversedDepthBuffer:he,skinning:F.isSkinnedMesh===!0,hasPositionAttribute:W.attributes.position!==void 0,morphTargets:W.morphAttributes.position!==void 0,morphNormals:W.morphAttributes.normal!==void 0,morphColors:W.morphAttributes.color!==void 0,morphTargetsCount:Me,morphTextureStride:xe,numSunLights:p.sun.length,numDirLights:p.directional.length,numPointLights:p.point.length,numSpotLights:p.spot.length,numSpotLightMaps:p.spotLightMap.length,numRectAreaLights:p.rectArea.length,numHemiLights:p.hemi.length,numSunLightShadows:p.sunShadowMap.length,numDirLightShadows:p.directionalShadowMap.length,numPointLightShadows:p.pointShadowMap.length,numSpotLightShadows:p.spotShadowMap.length,numSpotLightShadowsWithMaps:p.numSpotLightShadowsWithMaps,numLightProbeGrids:q.filter(fe=>fe.texture!==null).length,numClippingPlanes:s.numPlanes,numClipIntersection:s.numIntersection,dithering:r.dithering,shadowMapEnabled:e.shadowMap.enabled&&k.length>0,shadowMapType:e.shadowMap.type,toneMapping:$,decodeVideoTexture:Le&&r.map.isVideoTexture===!0&&et.getTransfer(r.map.colorSpace)===Xe,decodeVideoTextureEmissive:ft&&r.emissiveMap.isVideoTexture===!0&&et.getTransfer(r.emissiveMap.colorSpace)===Xe,premultipliedAlpha:r.premultipliedAlpha,doubleSided:r.side===yt,flipSided:r.side===St,useDepthPacking:r.depthPacking>=0,depthPacking:r.depthPacking||0,index0AttributeName:r.index0AttributeName,extensionClipCullDistance:Re&&r.extensions.clipCullDistance===!0&&t.has("WEBGL_clip_cull_distance"),extensionMultiDraw:(Re&&r.extensions.multiDraw===!0||ht)&&t.has("WEBGL_multi_draw"),rendererExtensionParallelShaderCompile:t.has("KHR_parallel_shader_compile"),customProgramCacheKey:r.customProgramCacheKey()};return Ee.vertexUv1s=A.has(1),Ee.vertexUv2s=A.has(2),Ee.vertexUv3s=A.has(3),A.clear(),Ee}function B(r){let p=[];if(r.shaderID?p.push(r.shaderID):(p.push(r.customVertexShaderID),p.push(r.customFragmentShaderID)),r.defines!==void 0)for(let k in r.defines)p.push(k),p.push(r.defines[k]);return r.isRawShaderMaterial===!1&&(f(p,r),l(p,r)),p.push(r.customProgramCacheKey),p.join()}function f(r,p){r.push(p.precision),r.push(p.outputColorSpace),r.push(p.envMapMode),r.push(p.envMapPMREM),r.push(p.envMapMaxLod),r.push(p.envMapSize),r.push(p.mapUv),r.push(p.alphaMapUv),r.push(p.lightMapUv),r.push(p.aoMapUv),r.push(p.bumpMapUv),r.push(p.normalMapUv),r.push(p.displacementMapUv),r.push(p.emissiveMapUv),r.push(p.metalnessMapUv),r.push(p.roughnessMapUv),r.push(p.anisotropyMapUv),r.push(p.clearcoatMapUv),r.push(p.clearcoatNormalMapUv),r.push(p.clearcoatRoughnessMapUv),r.push(p.diffuseRoughnessMapUv),r.push(p.iridescenceMapUv),r.push(p.iridescenceThicknessMapUv),r.push(p.sheenColorMapUv),r.push(p.sheenRoughnessMapUv),r.push(p.specularMapUv),r.push(p.specularColorMapUv),r.push(p.specularIntensityMapUv),r.push(p.transmissionMapUv),r.push(p.thicknessMapUv),r.push(p.combine),r.push(p.fogExp2),r.push(p.sizeAttenuation),r.push(p.morphTargetsCount),r.push(p.numSunLights),r.push(p.numDirLights),r.push(p.numPointLights),r.push(p.numSpotLights),r.push(p.numSpotLightMaps),r.push(p.numHemiLights),r.push(p.numRectAreaLights),r.push(p.numSunLightShadows),r.push(p.numDirLightShadows),r.push(p.numPointLightShadows),r.push(p.numSpotLightShadows),r.push(p.numSpotLightShadowsWithMaps),r.push(p.numLightProbeGrids),r.push(p.shadowMapType),r.push(p.toneMapping),r.push(p.numClippingPlanes),r.push(p.numClipIntersection),r.push(p.depthPacking)}function l(r,p){u.disableAll(),p.instancing&&u.enable(0),p.instancingColor&&u.enable(1),p.instancingMorph&&u.enable(2),p.matcap&&u.enable(3),p.envMap&&u.enable(4),p.normalMapObjectSpace&&u.enable(5),p.normalMapTangentSpace&&u.enable(6),p.clearcoat&&u.enable(7),p.iridescence&&u.enable(8),p.alphaTest&&u.enable(9),p.vertexColors&&u.enable(10),p.vertexAlphas&&u.enable(11),p.vertexUv1s&&u.enable(12),p.vertexUv2s&&u.enable(13),p.vertexUv3s&&u.enable(14),p.vertexTangents&&u.enable(15),p.anisotropy&&u.enable(16),p.alphaHash&&u.enable(17),p.batching&&u.enable(18),p.dispersion&&u.enable(19),p.retroreflection&&u.enable(24),p.diffuseRoughness&&u.enable(25),p.batchingColor&&u.enable(20),p.gradientMap&&u.enable(21),p.packedNormalMap&&u.enable(22),p.vertexNormals&&u.enable(23),r.push(u.mask),u.disableAll(),p.fog&&u.enable(0),p.useFog&&u.enable(1),p.flatShading&&u.enable(2),p.logarithmicDepthBuffer&&u.enable(3),p.reversedDepthBuffer&&u.enable(4),p.skinning&&u.enable(5),p.morphTargets&&u.enable(6),p.morphNormals&&u.enable(7),p.morphColors&&u.enable(8),p.premultipliedAlpha&&u.enable(9),p.shadowMapEnabled&&u.enable(10),p.doubleSided&&u.enable(11),p.flipSided&&u.enable(12),p.useDepthPacking&&u.enable(13),p.dithering&&u.enable(14),p.transmission&&u.enable(15),p.sheen&&u.enable(16),p.opaque&&u.enable(17),p.pointsUvs&&u.enable(18),p.decodeVideoTexture&&u.enable(19),p.decodeVideoTextureEmissive&&u.enable(20),p.alphaToCoverage&&u.enable(21),p.numLightProbeGrids>0&&u.enable(22),p.hasPositionAttribute&&u.enable(23),r.push(u.mask)}function S(r){let p=g[r.type],k;if(p){let x=wt[p];k=Ma.clone(x.uniforms)}else k=r.uniforms;return k}function N(r,p){let k=y.get(p);return k!==void 0?++k.usedTimes:(k=new Xf(e,p,r,c),w.push(k),y.set(p,k)),k}function R(r){if(--r.usedTimes===0){let p=w.indexOf(r);w[p]=w[w.length-1],w.pop(),y.delete(r.cacheKey),r.destroy()}}function L(r){E.remove(r)}function m(){E.dispose()}return{getParameters:T,getProgramCacheKey:B,getUniforms:S,acquireProgram:N,releaseProgram:R,releaseShaderCache:L,programs:w,dispose:m}}function Zf(){let e=new WeakMap;function n(u){return e.has(u)}function t(u){let E=e.get(u);return E===void 0&&(E={},e.set(u,E)),E}function i(u){e.delete(u)}function c(u,E,A){e.get(u)[E]=A}function s(){e=new WeakMap}return{has:n,get:t,remove:i,update:c,dispose:s}}function $f(e,n){return e.groupOrder!==n.groupOrder?e.groupOrder-n.groupOrder:e.renderOrder!==n.renderOrder?e.renderOrder-n.renderOrder:e.material.id!==n.material.id?e.material.id-n.material.id:e.materialVariant!==n.materialVariant?e.materialVariant-n.materialVariant:e.z!==n.z?e.z-n.z:e.id-n.id}function gr(e,n){return e.groupOrder!==n.groupOrder?e.groupOrder-n.groupOrder:e.renderOrder!==n.renderOrder?e.renderOrder-n.renderOrder:e.z!==n.z?n.z-e.z:e.id-n.id}function vr(){let e=[],n=0,t=[],i=[],c=[];function s(){n=0,t.length=0,i.length=0,c.length=0}function u(g){let M=0;return g.isInstancedMesh&&(M+=2),g.isSkinnedMesh&&(M+=1),M}function E(g,M,T,B,f,l){let S=e[n];return S===void 0?(S={id:g.id,object:g,geometry:M,material:T,materialVariant:u(g),groupOrder:B,renderOrder:g.renderOrder,z:f,group:l},e[n]=S):(S.id=g.id,S.object=g,S.geometry=M,S.material=T,S.materialVariant=u(g),S.groupOrder=B,S.renderOrder=g.renderOrder,S.z=f,S.group=l),n++,S}function A(g,M,T,B,f,l,S){S.reversedDepth===!0&&(f=-f);let N=E(g,M,T,B,f,l);T.transmission>0?i.push(N):T.transparent===!0?c.push(N):t.push(N)}function w(g,M,T,B,f,l){let S=E(g,M,T,B,f,l);T.transmission>0?i.unshift(S):T.transparent===!0?c.unshift(S):t.unshift(S)}function y(g,M){t.length>1&&t.sort(g||$f),i.length>1&&i.sort(M||gr),c.length>1&&c.sort(M||gr)}function I(){for(let g=n,M=e.length;g<M;g++){let T=e[g];if(T.id===null)break;T.id=null,T.object=null,T.geometry=null,T.material=null,T.group=null}}return{opaque:t,transmissive:i,transparent:c,init:s,push:A,unshift:w,finish:I,sort:y}}function Qf(){let e=new WeakMap;function n(i,c){let s=e.get(i),u;return s===void 0?(u=new vr,e.set(i,[u])):c>=s.length?(u=new vr,s.push(u)):u=s[c],u}function t(){e=new WeakMap}return{get:n,dispose:t}}function Jf(){let e={};return{get:function(n){if(e[n.id]!==void 0)return e[n.id];let t;switch(n.type){case"SunLight":case"DirectionalLight":t={direction:new ke,color:new je};break;case"SpotLight":t={position:new ke,direction:new ke,color:new je,distance:0,coneCos:0,penumbraCos:0,decay:0};break;case"PointLight":t={position:new ke,color:new je,distance:0,decay:0};break;case"HemisphereLight":t={direction:new ke,skyColor:new je,groundColor:new je};break;case"RectAreaLight":t={color:new je,position:new ke,halfWidth:new ke,halfHeight:new ke};break}return e[n.id]=t,t}}}function jf(){let e={};return{get:function(n){if(e[n.id]!==void 0)return e[n.id];let t;switch(n.type){case"SunLight":case"DirectionalLight":t={shadowIntensity:1,shadowBias:0,shadowNormalBias:0,shadowRadius:1,shadowMapSize:new gt};break;case"SpotLight":t={shadowIntensity:1,shadowBias:0,shadowNormalBias:0,shadowRadius:1,shadowMapSize:new gt};break;case"PointLight":t={shadowIntensity:1,shadowBias:0,shadowNormalBias:0,shadowRadius:1,shadowMapSize:new gt,shadowCameraNear:1,shadowCameraFar:1e3};break}return e[n.id]=t,t}}}var ed=0;function td(e,n){return(n.castShadow?2:0)-(e.castShadow?2:0)+(n.map?1:0)-(e.map?1:0)}function nd(e){let n=new Jf,t=jf(),i={version:0,hash:{sunLength:-1,directionalLength:-1,pointLength:-1,spotLength:-1,rectAreaLength:-1,hemiLength:-1,numSunShadows:-1,numDirectionalShadows:-1,numPointShadows:-1,numSpotShadows:-1,numSpotMaps:-1},ambient:[0,0,0],sun:[],sunShadow:[],sunShadowMap:[],sunShadowMatrix:[],sunShadowCascade:[],directional:[],directionalShadow:[],directionalShadowMap:[],directionalShadowMatrix:[],spot:[],spotLightMap:[],spotShadow:[],spotShadowMap:[],spotLightMatrix:[],rectArea:[],rectAreaLTC1:null,rectAreaLTC2:null,point:[],pointShadow:[],pointShadowMap:[],pointShadowMatrix:[],hemi:[],numSpotLightShadowsWithMaps:0},c=new ke,s=new Jt,u=new Jt;function E(w){let y=0,I=0,g=0,M=0,T=0,B=0,f=0,l=0,S=0,N=0,R=0,L=0,m=0,r=0,p=0,k=0;w.sort(td);for(let F=0,q=w.length;F<q;F++){let P=w[F],W=P.color,J=P.intensity,Q=P.distance,G=null;if(P.shadow&&P.shadow.map&&(P.shadow.map.texture.format===en?G=P.shadow.map.texture:G=P.shadow.map.depthTexture||P.shadow.map.texture),P.isAmbientLight)y+=W.r*J,I+=W.g*J,g+=W.b*J;else if(P.isSunLight){let j=n.get(P);if(j.color.copy(P.color).multiplyScalar(P.intensity),P.castShadow){let K=P.shadow,te=t.get(P);te.shadowIntensity=K.intensity,te.shadowBias=K.bias,te.shadowNormalBias=K.normalBias,te.shadowRadius=K.radius,te.shadowMapSize.copy(K.mapSize).multiply(K.getFrameExtents()),i.sunShadow[T]=te,i.sunShadowMap[T]=G;let Me=K.getViewportCount();for(let xe=0;xe<Me;xe++)i.sunShadowMatrix[B+xe]=K.getMatrix(xe),i.sunShadowCascade[B+xe]=K._cascadeData[xe];B+=Me,T++}i.sun[M]=j,M++}else if(P.isDirectionalLight){let j=n.get(P);if(j.color.copy(P.color).multiplyScalar(P.intensity),P.castShadow){let K=P.shadow,te=t.get(P);te.shadowIntensity=K.intensity,te.shadowBias=K.bias,te.shadowNormalBias=K.normalBias,te.shadowRadius=K.radius,te.shadowMapSize=K.mapSize,i.directionalShadow[f]=te,i.directionalShadowMap[f]=G,i.directionalShadowMatrix[f]=P.shadow.matrix,L++}i.directional[f]=j,f++}else if(P.isSpotLight){let j=n.get(P);j.position.setFromMatrixPosition(P.matrixWorld),j.color.copy(W).multiplyScalar(J),j.distance=Q,j.coneCos=Math.cos(P.angle),j.penumbraCos=Math.cos(P.angle*(1-P.penumbra)),j.decay=P.decay,i.spot[S]=j;let K=P.shadow;if(P.map&&(i.spotLightMap[p]=P.map,p++,K.updateMatrices(P),P.castShadow&&k++),i.spotLightMatrix[S]=K.matrix,P.castShadow){let te=t.get(P);te.shadowIntensity=K.intensity,te.shadowBias=K.bias,te.shadowNormalBias=K.normalBias,te.shadowRadius=K.radius,te.shadowMapSize=K.mapSize,i.spotShadow[S]=te,i.spotShadowMap[S]=G,r++}S++}else if(P.isRectAreaLight){let j=n.get(P);j.color.copy(W).multiplyScalar(J),j.halfWidth.set(P.width*.5,0,0),j.halfHeight.set(0,P.height*.5,0),i.rectArea[N]=j,N++}else if(P.isPointLight){let j=n.get(P);if(j.color.copy(P.color).multiplyScalar(P.intensity),j.distance=P.distance,j.decay=P.decay,P.castShadow){let K=P.shadow,te=t.get(P);te.shadowIntensity=K.intensity,te.shadowBias=K.bias,te.shadowNormalBias=K.normalBias,te.shadowRadius=K.radius,te.shadowMapSize=K.mapSize,te.shadowCameraNear=K.camera.near,te.shadowCameraFar=K.camera.far,i.pointShadow[l]=te,i.pointShadowMap[l]=G,i.pointShadowMatrix[l]=P.shadow.matrix,m++}i.point[l]=j,l++}else if(P.isHemisphereLight){let j=n.get(P);j.skyColor.copy(P.color).multiplyScalar(J),j.groundColor.copy(P.groundColor).multiplyScalar(J),i.hemi[R]=j,R++}}N>0&&(e.has("OES_texture_float_linear")===!0?(i.rectAreaLTC1=de.LTC_FLOAT_1,i.rectAreaLTC2=de.LTC_FLOAT_2):(i.rectAreaLTC1=de.LTC_HALF_1,i.rectAreaLTC2=de.LTC_HALF_2)),i.ambient[0]=y,i.ambient[1]=I,i.ambient[2]=g;let x=i.hash;(x.sunLength!==M||x.directionalLength!==f||x.pointLength!==l||x.spotLength!==S||x.rectAreaLength!==N||x.hemiLength!==R||x.numSunShadows!==T||x.numDirectionalShadows!==L||x.numPointShadows!==m||x.numSpotShadows!==r||x.numSpotMaps!==p)&&(i.sun.length=M,i.directional.length=f,i.spot.length=S,i.rectArea.length=N,i.point.length=l,i.hemi.length=R,i.sunShadow.length=T,i.sunShadowMap.length=T,i.sunShadowMatrix.length=B,i.sunShadowCascade.length=B,i.directionalShadow.length=L,i.directionalShadowMap.length=L,i.directionalShadowMatrix.length=L,i.pointShadow.length=m,i.pointShadowMap.length=m,i.pointShadowMatrix.length=m,i.spotShadow.length=r,i.spotShadowMap.length=r,i.spotLightMatrix.length=r+p-k,i.spotLightMap.length=p,i.numSpotLightShadowsWithMaps=k,x.sunLength=M,x.directionalLength=f,x.pointLength=l,x.spotLength=S,x.rectAreaLength=N,x.hemiLength=R,x.numSunShadows=T,x.numDirectionalShadows=L,x.numPointShadows=m,x.numSpotShadows=r,x.numSpotMaps=p,i.version=ed++)}function A(w,y){let I=0,g=0,M=0,T=0,B=0,f=0,l=y.matrixWorldInverse;for(let S=0,N=w.length;S<N;S++){let R=w[S];if(R.isSunLight){let L=i.sun[I];L.direction.setFromMatrixPosition(R.matrixWorld),L.direction.transformDirection(l),I++}else if(R.isDirectionalLight){let L=i.directional[g];L.direction.setFromMatrixPosition(R.matrixWorld),c.setFromMatrixPosition(R.target.matrixWorld),L.direction.sub(c),L.direction.transformDirection(l),g++}else if(R.isSpotLight){let L=i.spot[T];L.position.setFromMatrixPosition(R.matrixWorld),L.position.applyMatrix4(l),L.direction.setFromMatrixPosition(R.matrixWorld),c.setFromMatrixPosition(R.target.matrixWorld),L.direction.sub(c),L.direction.transformDirection(l),T++}else if(R.isRectAreaLight){let L=i.rectArea[B];L.position.setFromMatrixPosition(R.matrixWorld),L.position.applyMatrix4(l),u.identity(),s.copy(R.matrixWorld),s.premultiply(l),u.extractRotation(s),L.halfWidth.set(R.width*.5,0,0),L.halfHeight.set(0,R.height*.5,0),L.halfWidth.applyMatrix4(u),L.halfHeight.applyMatrix4(u),B++}else if(R.isPointLight){let L=i.point[M];L.position.setFromMatrixPosition(R.matrixWorld),L.position.applyMatrix4(l),M++}else if(R.isHemisphereLight){let L=i.hemi[f];L.direction.setFromMatrixPosition(R.matrixWorld),L.direction.transformDirection(l),f++}}}return{setup:E,setupView:A,state:i}}function Sr(e){let n=new nd(e),t=[],i=[],c=[];function s(I){y.camera=I,t.length=0,i.length=0,c.length=0}function u(I){I.isLightProbeGrid?c.push(I):t.push(I)}function E(I){i.push(I)}function A(){n.setup(t),c.sort((I,g)=>I.priority-g.priority||I.id-g.id)}function w(I){n.setupView(t,I)}let y={lightsArray:t,shadowsArray:i,lightProbeGridArray:c,camera:null,lights:n,transmissionRenderTarget:{},textureUnits:0};return{init:s,state:y,setupLights:A,setupLightsView:w,pushLight:u,pushShadow:E}}function id(e){let n=new WeakMap;function t(c,s=0){let u=n.get(c),E;return u===void 0?(E=new Sr(e),n.set(c,[E])):s>=u.length?(E=new Sr(e),u.push(E)):E=u[s],E}function i(){n=new WeakMap}return{get:t,dispose:i}}var rd=`void main() {
	gl_Position = vec4( position, 1.0 );
}`,ad=`uniform sampler2D shadow_pass;
uniform vec2 resolution;
uniform float radius;
void main() {
	const float samples = float( VSM_SAMPLES );
	float mean = 0.0;
	float squared_mean = 0.0;
	float uvStride = samples <= 1.0 ? 0.0 : 2.0 / ( samples - 1.0 );
	float uvStart = samples <= 1.0 ? 0.0 : - 1.0;
	for ( float i = 0.0; i < samples; i ++ ) {
		float uvOffset = uvStart + i * uvStride;
		#ifdef HORIZONTAL_PASS
			vec2 distribution = textureLod( shadow_pass, ( gl_FragCoord.xy + vec2( uvOffset, 0.0 ) * radius ) / resolution, 0.0 ).rg;
			mean += distribution.x;
			squared_mean += distribution.y * distribution.y + distribution.x * distribution.x;
		#else
			float depth = textureLod( shadow_pass, ( gl_FragCoord.xy + vec2( 0.0, uvOffset ) * radius ) / resolution, 0.0 ).r;
			mean += depth;
			squared_mean += depth * depth;
		#endif
	}
	mean = mean / samples;
	squared_mean = squared_mean / samples;
	float std_dev = sqrt( max( 0.0, squared_mean - mean * mean ) );
	gl_FragColor = vec4( mean, std_dev, 0.0, 1.0 );
}`,od=[new ke(1,0,0),new ke(-1,0,0),new ke(0,1,0),new ke(0,-1,0),new ke(0,0,1),new ke(0,0,-1)],sd=[new ke(0,-1,0),new ke(0,-1,0),new ke(0,0,1),new ke(0,0,-1),new ke(0,-1,0),new ke(0,-1,0)],Er=new Jt,sn=new ke,Bn=new ke;function ld(e,n,t){let i=new Wr,c=new gt,s=new gt,u=new _t,E=new Aa,A=new Ra,w={},y=t.maxTextureSize,I={[dn]:St,[St]:dn,[yt]:yt},g=new $t({defines:{VSM_SAMPLES:8},uniforms:{shadow_pass:{value:null},resolution:{value:new gt},radius:{value:4}},vertexShader:rd,fragmentShader:ad}),M=g.clone();M.defines.HORIZONTAL_PASS=1;let T=new Pr;T.setAttribute("position",new ba(new Float32Array([-1,-1,.5,3,-1,.5,-1,3,.5]),3));let B=new zt(T,g),f=this;this.enabled=!1,this.autoUpdate=!0,this.needsUpdate=!1,this.type=En;let l=this.type;this.render=function(m,r,p){if(f.enabled===!1||f.autoUpdate===!1&&f.needsUpdate===!1||m.length===0)return;this.type===Ca&&(Ve("WebGLShadowMap: PCFSoftShadowMap has been removed. Using PCFShadowMap instead."),this.type=En);let k=e.getRenderTarget(),x=e.getActiveCubeFace(),F=e.getActiveMipmapLevel(),q=e.state;q.setBlending(Yt),q.buffers.depth.getReversed()===!0?q.buffers.color.setClear(0,0,0,0):q.buffers.color.setClear(1,1,1,1),q.buffers.depth.setTest(!0),q.setScissorTest(!1);let P=l!==this.type;P&&r.traverse(function(W){W.material&&(Array.isArray(W.material)?W.material.forEach(J=>J.needsUpdate=!0):W.material.needsUpdate=!0)});for(let W=0,J=m.length;W<J;W++){let Q=m[W],G=Q.shadow;if(G===void 0){Ve("WebGLShadowMap:",Q,"has no shadow.");continue}if(G.autoUpdate===!1&&G.needsUpdate===!1)continue;c.copy(G.mapSize);let j=G.getFrameExtents();c.multiply(j),s.copy(G.mapSize),(c.x>y||c.y>y)&&(c.x>y&&(s.x=Math.floor(y/j.x),c.x=s.x*j.x,G.mapSize.x=s.x),c.y>y&&(s.y=Math.floor(y/j.y),c.y=s.y*j.y,G.mapSize.y=s.y));let K=e.state.buffers.depth.getReversed();if(G.camera._reversedDepth=K,G.map===null||P===!0){if(G.map!==null&&(G.map.depthTexture!==null&&(G.map.depthTexture.dispose(),G.map.depthTexture=null),G.map.dispose()),this.type===ln){if(Q.isPointLight){Ve("WebGLShadowMap: VSM shadow maps are not supported for PointLights. Use PCF or BasicShadowMap instead.");continue}G.map=new Nt(c.x,c.y,{format:en,type:Ot,minFilter:Lt,magFilter:Lt,generateMipmaps:!1}),G.map.texture.name=Q.name+".shadowMap",G.map.depthTexture=new un(c.x,c.y,It),G.map.depthTexture.name=Q.name+".shadowMapDepth",G.map.depthTexture.format=tn,G.map.depthTexture.compareFunction=null,G.map.depthTexture.minFilter=At,G.map.depthTexture.magFilter=At}else Q.isPointLight?(G.map=new pn(c.x),G.map.depthTexture=new Br(c.x,qt)):(G.map=new Nt(c.x,c.y),G.map.depthTexture=new un(c.x,c.y,qt)),G.map.depthTexture.name=Q.name+".shadowMap",G.map.depthTexture.format=tn,this.type===En?(G.map.depthTexture.compareFunction=K?Hr:Vr,G.map.depthTexture.minFilter=Lt,G.map.depthTexture.magFilter=Lt):(G.map.depthTexture.compareFunction=null,G.map.depthTexture.minFilter=At,G.map.depthTexture.magFilter=At);G.camera.updateProjectionMatrix()}G.map.isWebGLCubeRenderTarget!==!0&&(G.map.width!==c.x||G.map.height!==c.y)&&G.map.setSize(c.x,c.y);let te=G.map.isWebGLCubeRenderTarget?6:G.getViewportCount();Q.isPointLight!==!0&&G.updateMatrices(Q,p);let Me=(G.camera.layers.mask&4294967294)!==0?G.camera.layers:p.layers;for(let xe=0;xe<te;xe++){let He=G.getCamera(xe);if(Q.isPointLight){let X=G.camera,pe=G.matrix,ve=Q.distance||X.far;ve!==X.far&&(X.far=ve,X.updateProjectionMatrix()),sn.setFromMatrixPosition(Q.matrixWorld),X.position.copy(sn),Bn.copy(X.position),Bn.add(od[xe]),X.up.copy(sd[xe]),X.lookAt(Bn),X.updateMatrixWorld(),pe.makeTranslation(-sn.x,-sn.y,-sn.z),Er.multiplyMatrices(X.projectionMatrix,X.matrixWorldInverse),G._frustum.setFromProjectionMatrix(Er,X.coordinateSystem,X.reversedDepth)}if(G.map.isWebGLCubeRenderTarget)e.setRenderTarget(G.map,xe),e.clear();else{xe===0&&(e.setRenderTarget(G.map),e.clear());let X=G.getViewport(xe);u.set(s.x*X.x,s.y*X.y,s.x*X.z,s.y*X.w),q.viewport(u)}i=G.getFrustum(xe),R(r,p,He,Q,Me,this.type)}G.isPointLightShadow!==!0&&this.type===ln&&S(G,p),G.needsUpdate=!1}l=this.type,f.needsUpdate=!1,e.setRenderTarget(k,x,F)};function S(m,r){let p=n.update(B);g.defines.VSM_SAMPLES!==m.blurSamples&&(g.defines.VSM_SAMPLES=m.blurSamples,M.defines.VSM_SAMPLES=m.blurSamples,g.needsUpdate=!0,M.needsUpdate=!0),m.mapPass===null?m.mapPass=new Nt(c.x,c.y,{format:en,type:Ot}):(m.mapPass.width!==m.map.width||m.mapPass.height!==m.map.height)&&m.mapPass.setSize(m.map.width,m.map.height),g.uniforms.shadow_pass.value=m.map.depthTexture,g.uniforms.resolution.value.set(m.map.width,m.map.height),g.uniforms.radius.value=m.radius,e.setRenderTarget(m.mapPass),e.clear(),e.renderBufferDirect(r,null,p,g,B,null),M.uniforms.shadow_pass.value=m.mapPass.texture,M.uniforms.resolution.value.set(m.map.width,m.map.height),M.uniforms.radius.value=m.radius,e.setRenderTarget(m.map),e.clear(),e.renderBufferDirect(r,null,p,M,B,null)}function N(m,r,p,k){let x=null,F=p.isPointLight===!0?m.customDistanceMaterial:m.customDepthMaterial;if(F!==void 0)x=F;else if(x=p.isPointLight===!0?A:E,e.localClippingEnabled&&r.clipShadows===!0&&Array.isArray(r.clippingPlanes)&&r.clippingPlanes.length!==0||r.displacementMap&&r.displacementScale!==0||r.alphaMap&&r.alphaTest>0||r.map&&r.alphaTest>0||r.alphaToCoverage===!0){let q=x.uuid,P=r.uuid,W=w[q];W===void 0&&(W={},w[q]=W);let J=W[P];J===void 0&&(J=x.clone(),W[P]=J,r.addEventListener("dispose",L)),x=J}if(x.visible=r.visible,x.wireframe=r.wireframe,k===ln?x.side=r.shadowSide!==null?r.shadowSide:r.side:x.side=r.shadowSide!==null?r.shadowSide:I[r.side],x.alphaMap=r.alphaMap,x.alphaTest=r.alphaToCoverage===!0?.5:r.alphaTest,x.map=r.map,x.clipShadows=r.clipShadows,x.clippingPlanes=r.clippingPlanes,x.clipIntersection=r.clipIntersection,x.displacementMap=r.displacementMap,x.displacementScale=r.displacementScale,x.displacementBias=r.displacementBias,x.wireframeLinewidth=r.wireframeLinewidth,x.linewidth=r.linewidth,p.isPointLight===!0&&x.isMeshDistanceMaterial===!0){let q=e.properties.get(x);q.light=p}return x}function R(m,r,p,k,x,F){if(m.visible===!1)return;if(m.layers.test(x)&&(m.isMesh||m.isLine||m.isPoints)&&(m.castShadow||m.receiveShadow&&F===ln)&&(!m.frustumCulled||m.intersectsFrustum(i))){m.modelViewMatrix.multiplyMatrices(p.matrixWorldInverse,m.matrixWorld);let W=n.update(m),J=m.material;if(Array.isArray(J)){let Q=W.groups;for(let G=0,j=Q.length;G<j;G++){let K=Q[G],te=J[K.materialIndex];if(te&&te.visible){let Me=N(m,te,k,F);m.onBeforeShadow(e,m,r,p,W,Me,K),e.renderBufferDirect(p,null,W,Me,m,K),m.onAfterShadow(e,m,r,p,W,Me,K)}}}else if(J.visible){let Q=N(m,J,k,F);m.onBeforeShadow(e,m,r,p,W,Q,null),e.renderBufferDirect(p,null,W,Q,m,null),m.onAfterShadow(e,m,r,p,W,Q,null)}}let P=m.children;for(let W=0,J=P.length;W<J;W++)R(P[W],r,p,k,x,F)}function L(m){m.target.removeEventListener("dispose",L);for(let p in w){let k=w[p],x=m.target.uuid;x in k&&(k[x].dispose(),delete k[x])}}}function cd(e,n){function t(){let h=!1,O=new _t,Z=null,ee=new _t(0,0,0,0);return{setMask:function(le){Z!==le&&!h&&(e.colorMask(le,le,le,le),Z=le)},setLocked:function(le){h=le},setClear:function(le,ce,Re,$,De){De===!0&&(le*=$,ce*=$,Re*=$),O.set(le,ce,Re,$),ee.equals(O)===!1&&(e.clearColor(le,ce,Re,$),ee.copy(O))},reset:function(){h=!1,Z=null,ee.set(-1,0,0,0)}}}function i(){let h=!1,O=!1,Z=null,ee=null,le=null;return{setReversed:function(ce){if(O!==ce){let Re=n.get("EXT_clip_control");ce?Re.clipControlEXT(Re.LOWER_LEFT_EXT,Re.ZERO_TO_ONE_EXT):Re.clipControlEXT(Re.LOWER_LEFT_EXT,Re.NEGATIVE_ONE_TO_ONE_EXT),O=ce;let $=le;le=null,this.setClear($)}},getReversed:function(){return O},setTest:function(ce){ce?he(e.DEPTH_TEST):Ie(e.DEPTH_TEST)},setMask:function(ce){Z!==ce&&!h&&(e.depthMask(ce),Z=ce)},setFunc:function(ce){if(O&&(ce=to[ce]),ee!==ce){switch(ce){case Qa:e.depthFunc(e.NEVER);break;case $a:e.depthFunc(e.ALWAYS);break;case Za:e.depthFunc(e.LESS);break;case mi:e.depthFunc(e.LEQUAL);break;case Ya:e.depthFunc(e.EQUAL);break;case Ka:e.depthFunc(e.GEQUAL);break;case qa:e.depthFunc(e.GREATER);break;case Xa:e.depthFunc(e.NOTEQUAL);break;default:e.depthFunc(e.LEQUAL)}ee=ce}},setLocked:function(ce){h=ce},setClear:function(ce){le!==ce&&(le=ce,O&&(ce=1-ce),e.clearDepth(ce))},reset:function(){h=!1,Z=null,ee=null,le=null,O=!1}}}function c(){let h=!1,O=null,Z=null,ee=null,le=null,ce=null,Re=null,$=null,De=null;return{setTest:function(Ee){h||(Ee?he(e.STENCIL_TEST):Ie(e.STENCIL_TEST))},setMask:function(Ee){O!==Ee&&!h&&(e.stencilMask(Ee),O=Ee)},setFunc:function(Ee,fe,we){(Z!==Ee||ee!==fe||le!==we)&&(e.stencilFunc(Ee,fe,we),Z=Ee,ee=fe,le=we)},setOp:function(Ee,fe,we){(ce!==Ee||Re!==fe||$!==we)&&(e.stencilOp(Ee,fe,we),ce=Ee,Re=fe,$=we)},setLocked:function(Ee){h=Ee},setClear:function(Ee){De!==Ee&&(e.clearStencil(Ee),De=Ee)},reset:function(){h=!1,O=null,Z=null,ee=null,le=null,ce=null,Re=null,$=null,De=null}}}let s=new t,u=new i,E=new c,A={},w=new WeakMap,y={},I={},g={},M=new WeakMap,T=[],B=null,f=!1,l=null,S=null,N=null,R=null,L=null,m=null,r=null,p=new je(0,0,0),k=0,x=!1,F=null,q=null,P=null,W=null,J=null,Q=e.getParameter(e.MAX_COMBINED_TEXTURE_IMAGE_UNITS),G=!1,j=0,K=e.getParameter(e.VERSION);K.indexOf("WebGL")!==-1?(j=parseFloat(/^WebGL (\d)/.exec(K)[1]),G=j>=1):K.indexOf("OpenGL ES")!==-1&&(j=parseFloat(/^OpenGL ES (\d)/.exec(K)[1]),G=j>=2);let te=null,Me={},xe=e.getParameter(e.SCISSOR_BOX),He=e.getParameter(e.VIEWPORT),X=new _t().fromArray(xe),pe=new _t().fromArray(He);function ve(h,O,Z,ee){let le=new Uint8Array(4),ce=e.createTexture();e.bindTexture(h,ce),e.texParameteri(h,e.TEXTURE_MIN_FILTER,e.NEAREST),e.texParameteri(h,e.TEXTURE_MAG_FILTER,e.NEAREST);for(let Re=0;Re<Z;Re++)h===e.TEXTURE_3D||h===e.TEXTURE_2D_ARRAY?e.texImage3D(O,0,e.RGBA,1,1,ee,0,e.RGBA,e.UNSIGNED_BYTE,le):e.texImage2D(O+Re,0,e.RGBA,1,1,0,e.RGBA,e.UNSIGNED_BYTE,le);return ce}let be={};be[e.TEXTURE_2D]=ve(e.TEXTURE_2D,e.TEXTURE_2D,1),be[e.TEXTURE_CUBE_MAP]=ve(e.TEXTURE_CUBE_MAP,e.TEXTURE_CUBE_MAP_POSITIVE_X,6),be[e.TEXTURE_2D_ARRAY]=ve(e.TEXTURE_2D_ARRAY,e.TEXTURE_2D_ARRAY,1,1),be[e.TEXTURE_3D]=ve(e.TEXTURE_3D,e.TEXTURE_3D,1,1),s.setClear(0,0,0,1),u.setClear(1),E.setClear(0),he(e.DEPTH_TEST),u.setFunc(mi),Ze(!1),Rt(_i),he(e.CULL_FACE),tt(Yt);function he(h){y[h]!==!0&&(e.enable(h),y[h]=!0)}function Ie(h){y[h]!==!1&&(e.disable(h),y[h]=!1)}function ht(h,O){return h===e.FRAMEBUFFER?g[e.DRAW_FRAMEBUFFER]===O&&g[e.READ_FRAMEBUFFER]===O?!1:(e.bindFramebuffer(e.FRAMEBUFFER,O),g[e.DRAW_FRAMEBUFFER]=O,g[e.READ_FRAMEBUFFER]=O,!0):g[h]===O?!1:(e.bindFramebuffer(h,O),g[h]=O,!0)}function Le(h){return h===e.FRAMEBUFFER&&(h=e.DRAW_FRAMEBUFFER),g[h]||null}function qe(h,O){let Z=T,ee=!1;if(h){Z=M.get(O),Z===void 0&&(Z=[],M.set(O,Z));let le=h.textures;if(Z.length!==le.length||Z[0]!==e.COLOR_ATTACHMENT0){for(let ce=0,Re=le.length;ce<Re;ce++)Z[ce]=e.COLOR_ATTACHMENT0+ce;Z.length=le.length,ee=!0}}else Z[0]!==e.BACK&&(Z[0]=e.BACK,ee=!0);ee&&e.drawBuffers(Z)}function Ye(h){return B!==h?(e.useProgram(h),B=h,!0):!1}let ye={[on]:e.FUNC_ADD,[Pa]:e.FUNC_SUBTRACT,[La]:e.FUNC_REVERSE_SUBTRACT};ye[no]=e.MIN,ye[io]=e.MAX;let ct={[za]:e.ZERO,[ka]:e.ONE,[Wa]:e.SRC_COLOR,[Va]:e.SRC_ALPHA,[Ha]:e.SRC_ALPHA_SATURATE,[Ga]:e.DST_COLOR,[Ba]:e.DST_ALPHA,[Oa]:e.ONE_MINUS_SRC_COLOR,[Fa]:e.ONE_MINUS_SRC_ALPHA,[ya]:e.ONE_MINUS_DST_COLOR,[Ia]:e.ONE_MINUS_DST_ALPHA,[Na]:e.CONSTANT_COLOR,[Ua]:e.ONE_MINUS_CONSTANT_COLOR,[wa]:e.CONSTANT_ALPHA,[Da]:e.ONE_MINUS_CONSTANT_ALPHA};function tt(h,O,Z,ee,le,ce,Re,$,De,Ee){if(h===Yt){f===!0&&(Ie(e.BLEND),f=!1);return}if(f===!1&&(he(e.BLEND),f=!0),h!==eo){if(h!==l||Ee!==x){if((S!==on||L!==on)&&(e.blendEquation(e.FUNC_ADD),S=on,L=on),Ee)switch(h){case Mn:e.blendFuncSeparate(e.ONE,e.ONE_MINUS_SRC_ALPHA,e.ONE,e.ONE_MINUS_SRC_ALPHA);break;case Si:e.blendFunc(e.ONE,e.ONE);break;case vi:e.blendFuncSeparate(e.ZERO,e.ONE_MINUS_SRC_COLOR,e.ZERO,e.ONE);break;case gi:e.blendFuncSeparate(e.DST_COLOR,e.ONE_MINUS_SRC_ALPHA,e.ZERO,e.ONE);break;default:Je("WebGLState: Invalid blending: ",h);break}else switch(h){case Mn:e.blendFuncSeparate(e.SRC_ALPHA,e.ONE_MINUS_SRC_ALPHA,e.ONE,e.ONE_MINUS_SRC_ALPHA);break;case Si:e.blendFuncSeparate(e.SRC_ALPHA,e.ONE,e.ONE,e.ONE);break;case vi:Je("WebGLState: SubtractiveBlending requires material.premultipliedAlpha = true");break;case gi:Je("WebGLState: MultiplyBlending requires material.premultipliedAlpha = true");break;default:Je("WebGLState: Invalid blending: ",h);break}N=null,R=null,m=null,r=null,p.set(0,0,0),k=0,l=h,x=Ee}return}le=le||O,ce=ce||Z,Re=Re||ee,(O!==S||le!==L)&&(e.blendEquationSeparate(ye[O],ye[le]),S=O,L=le),(Z!==N||ee!==R||ce!==m||Re!==r)&&(e.blendFuncSeparate(ct[Z],ct[ee],ct[ce],ct[Re]),N=Z,R=ee,m=ce,r=Re),($.equals(p)===!1||De!==k)&&(e.blendColor($.r,$.g,$.b,De),p.copy($),k=De),l=h,x=!1}function Et(h,O){h.side===yt?Ie(e.CULL_FACE):he(e.CULL_FACE);let Z=h.side===St;O&&(Z=!Z),Ze(Z),h.blending===Mn&&h.transparent===!1?tt(Yt):tt(h.blending,h.blendEquation,h.blendSrc,h.blendDst,h.blendEquationAlpha,h.blendSrcAlpha,h.blendDstAlpha,h.blendColor,h.blendAlpha,h.premultipliedAlpha),u.setFunc(h.depthFunc),u.setTest(h.depthTest),u.setMask(h.depthWrite),s.setMask(h.colorWrite);let ee=h.stencilWrite;E.setTest(ee),ee&&(E.setMask(h.stencilWriteMask),E.setFunc(h.stencilFunc,h.stencilRef,h.stencilFuncMask),E.setOp(h.stencilFail,h.stencilZFail,h.stencilZPass)),vt(h.polygonOffset,h.polygonOffsetFactor,h.polygonOffsetUnits),h.alphaToCoverage===!0?he(e.SAMPLE_ALPHA_TO_COVERAGE):Ie(e.SAMPLE_ALPHA_TO_COVERAGE)}function Ze(h){F!==h&&(h?e.frontFace(e.CW):e.frontFace(e.CCW),F=h)}function Rt(h){h!==Ja?(he(e.CULL_FACE),h!==q&&(h===_i?e.cullFace(e.BACK):h===ja?e.cullFace(e.FRONT):e.cullFace(e.FRONT_AND_BACK))):Ie(e.CULL_FACE),q=h}function ft(h){h!==P&&(G&&e.lineWidth(h),P=h)}function vt(h,O,Z){h?(he(e.POLYGON_OFFSET_FILL),(W!==O||J!==Z)&&(W=O,J=Z,u.getReversed()&&(O=-O,Z=-Z),e.polygonOffset(O,Z))):Ie(e.POLYGON_OFFSET_FILL)}function Mt(h){h?he(e.SCISSOR_TEST):Ie(e.SCISSOR_TEST)}function xt(h){h===void 0&&(h=e.TEXTURE0+Q-1),te!==h&&(e.activeTexture(h),te=h)}function v(h,O,Z){Z===void 0&&(te===null?Z=e.TEXTURE0+Q-1:Z=te);let ee=Me[Z];ee===void 0&&(ee={type:void 0,texture:void 0},Me[Z]=ee),(ee.type!==h||ee.texture!==O)&&(te!==Z&&(e.activeTexture(Z),te=Z),e.bindTexture(h,O||be[h]),ee.type=h,ee.texture=O)}function Tt(){let h=Me[te];h!==void 0&&h.type!==void 0&&(e.bindTexture(h.type,null),h.type=void 0,h.texture=void 0)}function $e(){try{e.compressedTexImage2D(...arguments)}catch(h){Je("WebGLState:",h)}}function Qe(){try{e.compressedTexImage3D(...arguments)}catch(h){Je("WebGLState:",h)}}function re(){try{e.texSubImage2D(...arguments)}catch(h){Je("WebGLState:",h)}}function rt(){try{e.texSubImage3D(...arguments)}catch(h){Je("WebGLState:",h)}}function Ae(){try{e.compressedTexSubImage2D(...arguments)}catch(h){Je("WebGLState:",h)}}function Pe(){try{e.compressedTexSubImage3D(...arguments)}catch(h){Je("WebGLState:",h)}}function d(){try{e.texStorage2D(...arguments)}catch(h){Je("WebGLState:",h)}}function a(){try{e.texStorage3D(...arguments)}catch(h){Je("WebGLState:",h)}}function b(){try{e.texImage2D(...arguments)}catch(h){Je("WebGLState:",h)}}function Y(){try{e.texImage3D(...arguments)}catch(h){Je("WebGLState:",h)}}function z(h){return I[h]!==void 0?I[h]:e.getParameter(h)}function ne(h,O){I[h]!==O&&(e.pixelStorei(h,O),I[h]=O)}function ae(h){X.equals(h)===!1&&(e.scissor(h.x,h.y,h.z,h.w),X.copy(h))}function H(h){pe.equals(h)===!1&&(e.viewport(h.x,h.y,h.z,h.w),pe.copy(h))}function V(h,O){let Z=w.get(O);Z===void 0&&(Z=new WeakMap,w.set(O,Z));let ee=Z.get(h);ee===void 0&&(ee=e.getUniformBlockIndex(O,h.name),e.uniformBlockBinding(O,ee,ee),Z.set(h,ee))}function ie(h,O,Z){let le=w.get(O).get(h);A[le]!==Z&&(e.bindBufferBase(e.UNIFORM_BUFFER,le,Z),A[le]=Z)}function me(){e.disable(e.BLEND),e.disable(e.CULL_FACE),e.disable(e.DEPTH_TEST),e.disable(e.POLYGON_OFFSET_FILL),e.disable(e.SCISSOR_TEST),e.disable(e.STENCIL_TEST),e.disable(e.SAMPLE_ALPHA_TO_COVERAGE),e.blendEquation(e.FUNC_ADD),e.blendFunc(e.ONE,e.ZERO),e.blendFuncSeparate(e.ONE,e.ZERO,e.ONE,e.ZERO),e.blendColor(0,0,0,0),e.colorMask(!0,!0,!0,!0),e.clearColor(0,0,0,0),e.depthMask(!0),e.depthFunc(e.LESS),u.setReversed(!1),e.clearDepth(1),e.stencilMask(4294967295),e.stencilFunc(e.ALWAYS,0,4294967295),e.stencilOp(e.KEEP,e.KEEP,e.KEEP),e.clearStencil(0),e.cullFace(e.BACK),e.frontFace(e.CCW),e.polygonOffset(0,0),e.activeTexture(e.TEXTURE0),e.bindFramebuffer(e.FRAMEBUFFER,null),e.bindFramebuffer(e.DRAW_FRAMEBUFFER,null),e.bindFramebuffer(e.READ_FRAMEBUFFER,null),e.useProgram(null),e.lineWidth(1),e.scissor(0,0,e.canvas.width,e.canvas.height),e.viewport(0,0,e.canvas.width,e.canvas.height),e.pixelStorei(e.PACK_ALIGNMENT,4),e.pixelStorei(e.UNPACK_ALIGNMENT,4),e.pixelStorei(e.UNPACK_FLIP_Y_WEBGL,!1),e.pixelStorei(e.UNPACK_PREMULTIPLY_ALPHA_WEBGL,!1),e.pixelStorei(e.UNPACK_COLORSPACE_CONVERSION_WEBGL,e.BROWSER_DEFAULT_WEBGL),e.pixelStorei(e.PACK_ROW_LENGTH,0),e.pixelStorei(e.PACK_SKIP_PIXELS,0),e.pixelStorei(e.PACK_SKIP_ROWS,0),e.pixelStorei(e.UNPACK_ROW_LENGTH,0),e.pixelStorei(e.UNPACK_IMAGE_HEIGHT,0),e.pixelStorei(e.UNPACK_SKIP_PIXELS,0),e.pixelStorei(e.UNPACK_SKIP_ROWS,0),e.pixelStorei(e.UNPACK_SKIP_IMAGES,0),y={},I={},te=null,Me={},g={},A={},M=new WeakMap,T=[],B=null,f=!1,l=null,S=null,N=null,R=null,L=null,m=null,r=null,p=new je(0,0,0),k=0,x=!1,F=null,q=null,P=null,W=null,J=null,X.set(0,0,e.canvas.width,e.canvas.height),pe.set(0,0,e.canvas.width,e.canvas.height),s.reset(),u.reset(),E.reset()}return{buffers:{color:s,depth:u,stencil:E},enable:he,disable:Ie,bindFramebuffer:ht,getBoundFramebuffer:Le,drawBuffers:qe,useProgram:Ye,setBlending:tt,setMaterial:Et,setFlipSided:Ze,setCullFace:Rt,setLineWidth:ft,setPolygonOffset:vt,setScissorTest:Mt,activeTexture:xt,bindTexture:v,unbindTexture:Tt,compressedTexImage2D:$e,compressedTexImage3D:Qe,texImage2D:b,texImage3D:Y,pixelStorei:ne,getParameter:z,updateUBOMapping:V,uniformBlockBinding:ie,texStorage2D:d,texStorage3D:a,texSubImage2D:re,texSubImage3D:rt,compressedTexSubImage2D:Ae,compressedTexSubImage3D:Pe,scissor:ae,viewport:H,reset:me}}function fd(e,n,t,i,c,s,u){let E=n.has("WEBGL_multisampled_render_to_texture")?n.get("WEBGL_multisampled_render_to_texture"):null,A=typeof navigator>"u"?!1:/OculusBrowser/g.test(navigator.userAgent),w=new gt,y=new WeakMap,I=new Set,g,M=new WeakMap,T=new Set,B=new FinalizationRegistry(d=>T.delete(d)),f=!1;try{f=typeof OffscreenCanvas<"u"&&new OffscreenCanvas(1,1).getContext("2d")!==null}catch{}function l(d,a){return f?new OffscreenCanvas(d,a):po("canvas")}function S(d,a,b){let Y=1,z=Pe(d);if((z.width>b||z.height>b)&&(Y=b/Math.max(z.width,z.height)),Y<1)if(typeof HTMLImageElement<"u"&&d instanceof HTMLImageElement||typeof HTMLCanvasElement<"u"&&d instanceof HTMLCanvasElement||typeof ImageBitmap<"u"&&d instanceof ImageBitmap||typeof VideoFrame<"u"&&d instanceof VideoFrame){let ne=Math.floor(Y*z.width),ae=Math.floor(Y*z.height);g===void 0&&(g=l(ne,ae));let H=a?l(ne,ae):g;return H.width=ne,H.height=ae,H.getContext("2d").drawImage(d,0,0,ne,ae),Ve("WebGLRenderer: Texture has been resized from ("+z.width+"x"+z.height+") to ("+ne+"x"+ae+")."),H}else return"data"in d&&Ve("WebGLRenderer: Image in DataTexture is too big ("+z.width+"x"+z.height+")."),d;return d}function N(d){return d.type===It&&(n.has("OES_texture_float_linear")===!1||n.has("EXT_color_buffer_float")===!1)?!1:d.generateMipmaps}function R(d){e.generateMipmap(d)}function L(d){return d.isWebGLCubeRenderTarget?e.TEXTURE_CUBE_MAP:d.isWebGL3DRenderTarget?e.TEXTURE_3D:d.isWebGLArrayRenderTarget||d.isCompressedArrayTexture?e.TEXTURE_2D_ARRAY:e.TEXTURE_2D}function m(d,a,b,Y,z,ne=!1){if(d!==null){if(e[d]!==void 0)return e[d];Ve("WebGLRenderer: Attempt to use non-existing WebGL internal format '"+d+"'")}let ae;Y&&(ae=n.get("EXT_texture_norm16"),ae||Ve("WebGLRenderer: Unable to use normalized textures without EXT_texture_norm16 extension"));let H=a;if(a===e.RED&&(b===e.FLOAT&&(H=e.R32F),b===e.HALF_FLOAT&&(H=e.R16F),b===e.UNSIGNED_BYTE&&(H=e.R8),b===e.UNSIGNED_SHORT&&ae&&(H=ae.R16_EXT),b===e.SHORT&&ae&&(H=ae.R16_SNORM_EXT)),a===e.RED_INTEGER&&(b===e.UNSIGNED_BYTE&&(H=e.R8UI),b===e.UNSIGNED_SHORT&&(H=e.R16UI),b===e.UNSIGNED_INT&&(H=e.R32UI),b===e.BYTE&&(H=e.R8I),b===e.SHORT&&(H=e.R16I),b===e.INT&&(H=e.R32I)),a===e.RG&&(b===e.FLOAT&&(H=e.RG32F),b===e.HALF_FLOAT&&(H=e.RG16F),b===e.UNSIGNED_BYTE&&(H=e.RG8),b===e.UNSIGNED_SHORT&&ae&&(H=ae.RG16_EXT),b===e.SHORT&&ae&&(H=ae.RG16_SNORM_EXT)),a===e.RG_INTEGER&&(b===e.UNSIGNED_BYTE&&(H=e.RG8UI),b===e.UNSIGNED_SHORT&&(H=e.RG16UI),b===e.UNSIGNED_INT&&(H=e.RG32UI),b===e.BYTE&&(H=e.RG8I),b===e.SHORT&&(H=e.RG16I),b===e.INT&&(H=e.RG32I)),a===e.RGB_INTEGER&&(b===e.UNSIGNED_BYTE&&(H=e.RGB8UI),b===e.UNSIGNED_SHORT&&(H=e.RGB16UI),b===e.UNSIGNED_INT&&(H=e.RGB32UI),b===e.BYTE&&(H=e.RGB8I),b===e.SHORT&&(H=e.RGB16I),b===e.INT&&(H=e.RGB32I)),a===e.RGBA_INTEGER&&(b===e.UNSIGNED_BYTE&&(H=e.RGBA8UI),b===e.UNSIGNED_SHORT&&(H=e.RGBA16UI),b===e.UNSIGNED_INT&&(H=e.RGBA32UI),b===e.BYTE&&(H=e.RGBA8I),b===e.SHORT&&(H=e.RGBA16I),b===e.INT&&(H=e.RGBA32I)),a===e.RGB&&(b===e.UNSIGNED_SHORT&&ae&&(H=ae.RGB16_EXT),b===e.SHORT&&ae&&(H=ae.RGB16_SNORM_EXT),b===e.UNSIGNED_INT_5_9_9_9_REV&&(H=e.RGB9_E5),b===e.UNSIGNED_INT_10F_11F_11F_REV&&(H=e.R11F_G11F_B10F)),a===e.RGBA){let V=ne?Gr:et.getTransfer(z);b===e.FLOAT&&(H=e.RGBA32F),b===e.HALF_FLOAT&&(H=e.RGBA16F),b===e.UNSIGNED_BYTE&&(H=V===Xe?e.SRGB8_ALPHA8:e.RGBA8),b===e.UNSIGNED_SHORT&&ae&&(H=ae.RGBA16_EXT),b===e.SHORT&&ae&&(H=ae.RGBA16_SNORM_EXT),b===e.UNSIGNED_SHORT_4_4_4_4&&(H=e.RGBA4),b===e.UNSIGNED_SHORT_5_5_5_1&&(H=e.RGB5_A1)}return(H===e.R16F||H===e.R32F||H===e.RG16F||H===e.RG32F||H===e.RGBA16F||H===e.RGBA32F)&&n.get("EXT_color_buffer_float"),H}function r(d,a){let b;return d?a===null||a===qt||a===jt?b=e.DEPTH24_STENCIL8:a===It?b=e.DEPTH32F_STENCIL8:a===xn&&(b=e.DEPTH24_STENCIL8,Ve("DepthTexture: 16 bit depth attachment is not supported with stencil. Using 24-bit attachment.")):a===null||a===qt||a===jt?b=e.DEPTH_COMPONENT24:a===It?b=e.DEPTH_COMPONENT32F:a===xn&&(b=e.DEPTH_COMPONENT16),b}function p(d,a){return N(d)===!0||d.isFramebufferTexture&&d.minFilter!==At&&d.minFilter!==Lt?Math.log2(Math.max(a.width,a.height))+1:d.mipmaps.length>0?d.mipmaps.length:d.isCompressedTexture&&Array.isArray(d.image)?a.mipmaps.length:1}function k(d){let a=new WeakRef(d);i.get(d).__ref=a,T.add(a),B.register(d,a,a)}function x(d){let a=i.get(d).__ref;a!==void 0&&(T.delete(a),B.unregister(a))}function F(d){P(d.target)}function q(d){W(d.target)}function P(d){d.removeEventListener("dispose",F),x(d),Q(d),d.isVideoTexture&&y.delete(d),d.isHTMLTexture&&I.delete(d)}function W(d){d.removeEventListener("dispose",q),x(d),j(d)}function J(){for(let d of T){let a=d.deref();a!==void 0&&(a.isRenderTarget===!0?W(a):P(a))}T.clear(),I.clear()}function Q(d){let a=i.get(d);if(a.__webglInit===void 0)return;let b=d.source,Y=M.get(b);if(Y){let z=Y[a.__cacheKey];z.usedTimes--,z.usedTimes===0&&G(d),Object.keys(Y).length===0&&M.delete(b)}i.remove(d)}function G(d){let a=i.get(d);e.deleteTexture(a.__webglTexture);let b=d.source,Y=M.get(b);delete Y[a.__cacheKey],u.memory.textures--}function j(d){let a=i.get(d);a.__depthDisposeCallback&&a.__depthDisposeCallback();let b=d.depthTexture;if(b&&b.renderTarget===d&&P(b),d.isWebGLCubeRenderTarget)for(let z=0;z<6;z++){if(Array.isArray(a.__webglFramebuffer[z]))for(let ne=0;ne<a.__webglFramebuffer[z].length;ne++)e.deleteFramebuffer(a.__webglFramebuffer[z][ne]);else e.deleteFramebuffer(a.__webglFramebuffer[z]);a.__webglDepthbuffer&&e.deleteRenderbuffer(a.__webglDepthbuffer[z])}else{if(Array.isArray(a.__webglFramebuffer))for(let z=0;z<a.__webglFramebuffer.length;z++)e.deleteFramebuffer(a.__webglFramebuffer[z]);else e.deleteFramebuffer(a.__webglFramebuffer);if(a.__webglDepthbuffer&&e.deleteRenderbuffer(a.__webglDepthbuffer),a.__webglMultisampledFramebuffer&&e.deleteFramebuffer(a.__webglMultisampledFramebuffer),a.__webglColorRenderbuffer)for(let z=0;z<a.__webglColorRenderbuffer.length;z++)a.__webglColorRenderbuffer[z]&&e.deleteRenderbuffer(a.__webglColorRenderbuffer[z]);a.__webglDepthRenderbuffer&&e.deleteRenderbuffer(a.__webglDepthRenderbuffer)}let Y=d.textures;for(let z=0,ne=Y.length;z<ne;z++){let ae=i.get(Y[z]);ae.__webglTexture&&(e.deleteTexture(ae.__webglTexture),u.memory.textures--),i.remove(Y[z])}i.remove(d)}let K=0;function te(){K=0}function Me(){return K}function xe(d){K=d}function He(){let d=K;return d>=c.maxTextures&&Ve("WebGLTextures: Trying to use "+(d+1)+" texture units while this GPU supports only "+c.maxTextures),K+=1,d}function X(d){let a=[];return a.push(d.wrapS),a.push(d.wrapT),a.push(d.wrapR||0),a.push(d.magFilter),a.push(d.minFilter),a.push(d.anisotropy),a.push(d.internalFormat),a.push(d.format),a.push(d.type),a.push(d.generateMipmaps),a.push(d.mipmapsAutoUpdate),a.push(d.premultiplyAlpha),a.push(d.flipY),a.push(d.unpackAlignment),a.push(d.colorSpace),a.join()}function pe(d,a){let b=i.get(d);if(d.isVideoTexture&&rt(d),d.isRenderTargetTexture===!1&&d.isExternalTexture!==!0&&d.version>0&&b.__version!==d.version){let Y=d.image;if(Y===null)Ve("WebGLRenderer: Texture marked for update but no image data found.");else if(Y.complete===!1)Ve("WebGLRenderer: Texture marked for update but image is incomplete");else{tt(b,d,a);return}}else d.isExternalTexture&&(b.__webglTexture=d.sourceTexture?d.sourceTexture:null);t.bindTexture(e.TEXTURE_2D,b.__webglTexture,e.TEXTURE0+a)}function ve(d,a){let b=i.get(d);if(d.isRenderTargetTexture===!1&&d.version>0&&b.__version!==d.version){tt(b,d,a);return}else d.isExternalTexture&&(b.__webglTexture=d.sourceTexture?d.sourceTexture:null);t.bindTexture(e.TEXTURE_2D_ARRAY,b.__webglTexture,e.TEXTURE0+a)}function be(d,a){let b=i.get(d);if(d.isRenderTargetTexture===!1&&d.version>0&&b.__version!==d.version){tt(b,d,a);return}t.bindTexture(e.TEXTURE_3D,b.__webglTexture,e.TEXTURE0+a)}function he(d,a){let b=i.get(d);if(d.version>0&&b.__version!==d.version){Et(b,d,a);return}t.bindTexture(e.TEXTURE_CUBE_MAP,b.__webglTexture,e.TEXTURE0+a)}let Ie={[ao]:e.REPEAT,[kn]:e.CLAMP_TO_EDGE,[ro]:e.MIRRORED_REPEAT},ht={[At]:e.NEAREST,[Dn]:e.NEAREST_MIPMAP_NEAREST,[Ei]:e.NEAREST_MIPMAP_LINEAR,[Lt]:e.LINEAR,[oo]:e.LINEAR_MIPMAP_NEAREST,[fn]:e.LINEAR_MIPMAP_LINEAR},Le={[uo]:e.NEVER,[Or]:e.ALWAYS,[fo]:e.LESS,[Vr]:e.LEQUAL,[co]:e.EQUAL,[Hr]:e.GEQUAL,[lo]:e.GREATER,[so]:e.NOTEQUAL};function qe(d,a){let b=a.magFilter,Y=a.minFilter;if(a.type===It&&a.format!==tn&&a.format!==Gt&&n.has("OES_texture_float_linear")===!1&&((b!==At||Y!==At&&Y!==Dn)&&Cr("WebGLRenderer: Unable to use linear filtering with floating point textures. OES_texture_float_linear not supported on this device. Falling back to nearest filtering."),b=At,Y=Y!==At&&Y!==Lt&&a.mipmaps.length>0?Dn:At),e.texParameteri(d,e.TEXTURE_WRAP_S,Ie[a.wrapS]),e.texParameteri(d,e.TEXTURE_WRAP_T,Ie[a.wrapT]),(d===e.TEXTURE_3D||d===e.TEXTURE_2D_ARRAY)&&e.texParameteri(d,e.TEXTURE_WRAP_R,Ie[a.wrapR]),e.texParameteri(d,e.TEXTURE_MAG_FILTER,ht[b]),e.texParameteri(d,e.TEXTURE_MIN_FILTER,ht[Y]),a.compareFunction&&(e.texParameteri(d,e.TEXTURE_COMPARE_MODE,e.COMPARE_REF_TO_TEXTURE),e.texParameteri(d,e.TEXTURE_COMPARE_FUNC,Le[a.compareFunction])),n.has("EXT_texture_filter_anisotropic")===!0){if(a.magFilter===At||a.minFilter!==Ei&&a.minFilter!==fn||a.type===It&&n.has("OES_texture_float_linear")===!1)return;if(a.anisotropy>1||i.get(a).__currentAnisotropy){let z=n.get("EXT_texture_filter_anisotropic");e.texParameterf(d,z.TEXTURE_MAX_ANISOTROPY_EXT,Math.min(a.anisotropy,c.getMaxAnisotropy())),i.get(a).__currentAnisotropy=a.anisotropy}}}function Ye(d,a){let b=!1;d.__webglInit===void 0&&(d.__webglInit=!0,a.addEventListener("dispose",F),k(a));let Y=a.source,z=M.get(Y);z===void 0&&(z={},M.set(Y,z));let ne=X(a);if(ne!==d.__cacheKey){z[ne]===void 0&&(z[ne]={texture:e.createTexture(),usedTimes:0},u.memory.textures++,b=!0),z[ne].usedTimes++;let ae=z[d.__cacheKey];ae!==void 0&&(z[d.__cacheKey].usedTimes--,ae.usedTimes===0&&G(a)),d.__cacheKey=ne,d.__webglTexture=z[ne].texture}return b}function ye(d,a,b){return Math.floor(Math.floor(d/b)/a)}function ct(d,a,b,Y){let ne=d.updateRanges;if(ne.length===0)t.texSubImage2D(e.TEXTURE_2D,0,0,0,a.width,a.height,b,Y,a.data);else{ne.sort((me,h)=>me.start-h.start);let ae=0;for(let me=1;me<ne.length;me++){let h=ne[ae],O=ne[me],Z=h.start+h.count,ee=ye(O.start,a.width,4),le=ye(h.start,a.width,4);O.start<=Z+1&&ee===le&&ye(O.start+O.count-1,a.width,4)===ee?h.count=Math.max(h.count,O.start+O.count-h.start):(++ae,ne[ae]=O)}ne.length=ae+1;let H=t.getParameter(e.UNPACK_ROW_LENGTH),V=t.getParameter(e.UNPACK_SKIP_PIXELS),ie=t.getParameter(e.UNPACK_SKIP_ROWS);t.pixelStorei(e.UNPACK_ROW_LENGTH,a.width);for(let me=0,h=ne.length;me<h;me++){let O=ne[me],Z=Math.floor(O.start/4),ee=Math.ceil(O.count/4),le=Z%a.width,ce=Math.floor(Z/a.width),Re=ee,$=1;t.pixelStorei(e.UNPACK_SKIP_PIXELS,le),t.pixelStorei(e.UNPACK_SKIP_ROWS,ce),t.texSubImage2D(e.TEXTURE_2D,0,le,ce,Re,$,b,Y,a.data)}d.clearUpdateRanges(),t.pixelStorei(e.UNPACK_ROW_LENGTH,H),t.pixelStorei(e.UNPACK_SKIP_PIXELS,V),t.pixelStorei(e.UNPACK_SKIP_ROWS,ie)}}function tt(d,a,b){let Y=e.TEXTURE_2D;(a.isDataArrayTexture||a.isCompressedArrayTexture)&&(Y=e.TEXTURE_2D_ARRAY),a.isData3DTexture&&(Y=e.TEXTURE_3D);let z=Ye(d,a),ne=a.source;t.bindTexture(Y,d.__webglTexture,e.TEXTURE0+b);let ae=i.get(ne);if(ne.version!==ae.__version||z===!0){if(t.activeTexture(e.TEXTURE0+b),(typeof ImageBitmap<"u"&&a.image instanceof ImageBitmap)===!1){let $=et.getPrimaries(et.workingColorSpace),De=a.colorSpace===Kt?null:et.getPrimaries(a.colorSpace),Ee=a.colorSpace===Kt||$===De?e.NONE:e.BROWSER_DEFAULT_WEBGL;t.pixelStorei(e.UNPACK_FLIP_Y_WEBGL,a.flipY),t.pixelStorei(e.UNPACK_PREMULTIPLY_ALPHA_WEBGL,a.premultiplyAlpha),t.pixelStorei(e.UNPACK_COLORSPACE_CONVERSION_WEBGL,Ee)}t.pixelStorei(e.UNPACK_ALIGNMENT,a.unpackAlignment);let V=S(a.image,!1,c.maxTextureSize);V=Ae(a,V);let ie=s.convert(a.format,a.colorSpace),me=s.convert(a.type),h=m(a.internalFormat,ie,me,a.normalized,a.colorSpace,a.isVideoTexture);qe(Y,a);let O,Z=a.mipmaps,ee=a.isVideoTexture!==!0,le=ae.__version===void 0||z===!0,ce=ne.dataReady,Re=p(a,V);if(a.isDepthTexture)h=r(a.format===Gt,a.type),le&&(ee?t.texStorage2D(e.TEXTURE_2D,1,h,V.width,V.height):t.texImage2D(e.TEXTURE_2D,0,h,V.width,V.height,0,ie,me,null));else if(a.isDataTexture)if(Z.length>0){ee&&le&&t.texStorage2D(e.TEXTURE_2D,Re,h,Z[0].width,Z[0].height);for(let $=0,De=Z.length;$<De;$++)O=Z[$],ee?ce&&t.texSubImage2D(e.TEXTURE_2D,$,0,0,O.width,O.height,ie,me,O.data):t.texImage2D(e.TEXTURE_2D,$,h,O.width,O.height,0,ie,me,O.data);a.generateMipmaps=!1}else ee?(le&&t.texStorage2D(e.TEXTURE_2D,Re,h,V.width,V.height),ce&&ct(a,V,ie,me)):t.texImage2D(e.TEXTURE_2D,0,h,V.width,V.height,0,ie,me,V.data);else if(a.isCompressedTexture)if(a.isCompressedArrayTexture){ee&&le&&t.texStorage3D(e.TEXTURE_2D_ARRAY,Re,h,Z[0].width,Z[0].height,V.depth);for(let $=0,De=Z.length;$<De;$++)if(O=Z[$],a.format!==Ht)if(ie!==null)if(ee){if(ce)if(a.layerUpdates.size>0){let Ee=Mi(O.width,O.height,a.format,a.type);for(let fe of a.layerUpdates){let we=O.data.subarray(fe*Ee/O.data.BYTES_PER_ELEMENT,(fe+1)*Ee/O.data.BYTES_PER_ELEMENT);t.compressedTexSubImage3D(e.TEXTURE_2D_ARRAY,$,0,0,fe,O.width,O.height,1,ie,we)}}else t.compressedTexSubImage3D(e.TEXTURE_2D_ARRAY,$,0,0,0,O.width,O.height,V.depth,ie,O.data)}else t.compressedTexImage3D(e.TEXTURE_2D_ARRAY,$,h,O.width,O.height,V.depth,0,O.data,0,0);else Ve("WebGLRenderer: Attempt to load unsupported compressed texture format in .uploadTexture()");else ee?ce&&t.texSubImage3D(e.TEXTURE_2D_ARRAY,$,0,0,0,O.width,O.height,V.depth,ie,me,O.data):t.texImage3D(e.TEXTURE_2D_ARRAY,$,h,O.width,O.height,V.depth,0,ie,me,O.data);a.layerUpdates.size>0&&a.clearLayerUpdates()}else{ee&&le&&t.texStorage2D(e.TEXTURE_2D,Re,h,Z[0].width,Z[0].height);for(let $=0,De=Z.length;$<De;$++)O=Z[$],a.format!==Ht?ie!==null?ee?ce&&t.compressedTexSubImage2D(e.TEXTURE_2D,$,0,0,O.width,O.height,ie,O.data):t.compressedTexImage2D(e.TEXTURE_2D,$,h,O.width,O.height,0,O.data):Ve("WebGLRenderer: Attempt to load unsupported compressed texture format in .uploadTexture()"):ee?ce&&t.texSubImage2D(e.TEXTURE_2D,$,0,0,O.width,O.height,ie,me,O.data):t.texImage2D(e.TEXTURE_2D,$,h,O.width,O.height,0,ie,me,O.data)}else if(a.isDataArrayTexture)if(ee){if(le&&t.texStorage3D(e.TEXTURE_2D_ARRAY,Re,h,V.width,V.height,V.depth),ce)if(a.layerUpdates.size>0){let $=Mi(V.width,V.height,a.format,a.type);for(let De of a.layerUpdates){let Ee=V.data.subarray(De*$/V.data.BYTES_PER_ELEMENT,(De+1)*$/V.data.BYTES_PER_ELEMENT);t.texSubImage3D(e.TEXTURE_2D_ARRAY,0,0,0,De,V.width,V.height,1,ie,me,Ee)}a.clearLayerUpdates()}else t.texSubImage3D(e.TEXTURE_2D_ARRAY,0,0,0,0,V.width,V.height,V.depth,ie,me,V.data)}else t.texImage3D(e.TEXTURE_2D_ARRAY,0,h,V.width,V.height,V.depth,0,ie,me,V.data);else if(a.isData3DTexture)ee?(le&&t.texStorage3D(e.TEXTURE_3D,Re,h,V.width,V.height,V.depth),ce&&t.texSubImage3D(e.TEXTURE_3D,0,0,0,0,V.width,V.height,V.depth,ie,me,V.data)):t.texImage3D(e.TEXTURE_3D,0,h,V.width,V.height,V.depth,0,ie,me,V.data);else if(a.isFramebufferTexture){if(le)if(ee)t.texStorage2D(e.TEXTURE_2D,Re,h,V.width,V.height);else{let $=V.width,De=V.height;for(let Ee=0;Ee<Re;Ee++)t.texImage2D(e.TEXTURE_2D,Ee,h,$,De,0,ie,me,null),$>>=1,De>>=1}}else if(a.isHTMLTexture){if(typeof e.texElementSubImage2D=="function"){let $=e.canvas;if($.getAttribute("content")!=="drawable"&&$.setAttribute("content","drawable"),V.hasAttribute("drawable")||V.setAttribute("drawable",""),V.parentNode!==$){$.appendChild(V),I.add(a),$.onpaint=we=>{let it=we.changedElements;for(let bt of I)it.includes(bt.image)&&(bt.needsUpdate=!0)},$.requestPaint();return}let De;try{De=$.getElementImageDefaultSize(V)}catch(we){if(we.name!=="InvalidStateError")throw we;$.requestPaint();return}let Ee=Math.ceil(De.width),fe=Math.ceil(De.height);if(Ee===0||fe===0)return;(le||d.__width!==Ee||d.__height!==fe)&&(t.texImage2D(e.TEXTURE_2D,0,e.RGBA8,Ee,fe,0,e.RGBA,e.UNSIGNED_BYTE,null),d.__width=Ee,d.__height=fe),e.texElementSubImage2D(e.TEXTURE_2D,0,0,0,V,{width:Ee,height:fe}),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE)}}else if(Z.length>0){if(ee&&le){let $=Pe(Z[0]);t.texStorage2D(e.TEXTURE_2D,Re,h,$.width,$.height)}for(let $=0,De=Z.length;$<De;$++)O=Z[$],ee?ce&&t.texSubImage2D(e.TEXTURE_2D,$,0,0,ie,me,O):t.texImage2D(e.TEXTURE_2D,$,h,ie,me,O);a.generateMipmaps=!1}else if(ee){if(le){let $=Pe(V);t.texStorage2D(e.TEXTURE_2D,Re,h,$.width,$.height)}ce&&t.texSubImage2D(e.TEXTURE_2D,0,0,0,ie,me,V)}else t.texImage2D(e.TEXTURE_2D,0,h,ie,me,V);N(a)&&a.mipmapsAutoUpdate===!0&&R(Y),ae.__version=ne.version,a.onUpdate&&a.onUpdate(a)}d.__version=a.version}function Et(d,a,b){if(a.image.length!==6)return;let Y=Ye(d,a),z=a.source;t.bindTexture(e.TEXTURE_CUBE_MAP,d.__webglTexture,e.TEXTURE0+b);let ne=i.get(z);if(z.version!==ne.__version||Y===!0){t.activeTexture(e.TEXTURE0+b);let ae=et.getPrimaries(et.workingColorSpace),H=a.colorSpace===Kt?null:et.getPrimaries(a.colorSpace),V=a.colorSpace===Kt||ae===H?e.NONE:e.BROWSER_DEFAULT_WEBGL;t.pixelStorei(e.UNPACK_FLIP_Y_WEBGL,a.flipY),t.pixelStorei(e.UNPACK_PREMULTIPLY_ALPHA_WEBGL,a.premultiplyAlpha),t.pixelStorei(e.UNPACK_ALIGNMENT,a.unpackAlignment),t.pixelStorei(e.UNPACK_COLORSPACE_CONVERSION_WEBGL,V);let ie=a.isCompressedTexture||a.image[0].isCompressedTexture,me=a.image[0]&&a.image[0].isDataTexture,h=[];for(let fe=0;fe<6;fe++)!ie&&!me?h[fe]=S(a.image[fe],!0,c.maxCubemapSize):h[fe]=me?a.image[fe].image:a.image[fe],h[fe]=Ae(a,h[fe]);let O=h[0],Z=s.convert(a.format,a.colorSpace),ee=s.convert(a.type),le=m(a.internalFormat,Z,ee,a.normalized,a.colorSpace),ce=a.isVideoTexture!==!0,Re=ne.__version===void 0||Y===!0,$=z.dataReady,De=p(a,O);qe(e.TEXTURE_CUBE_MAP,a);let Ee;if(a.isDepthTexture){if(le=r(a.format===Gt,a.type),Re)if(ce)t.texStorage2D(e.TEXTURE_CUBE_MAP,1,le,O.width,O.height);else for(let fe=0;fe<6;fe++)t.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+fe,0,le,O.width,O.height,0,Z,ee,null)}else if(ie){ce&&Re&&t.texStorage2D(e.TEXTURE_CUBE_MAP,De,le,O.width,O.height);for(let fe=0;fe<6;fe++){Ee=h[fe].mipmaps;for(let we=0;we<Ee.length;we++){let it=Ee[we];a.format!==Ht?Z!==null?ce?$&&t.compressedTexSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+fe,we,0,0,it.width,it.height,Z,it.data):t.compressedTexImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+fe,we,le,it.width,it.height,0,it.data):Ve("WebGLRenderer: Attempt to load unsupported compressed texture format in .setTextureCube()"):ce?$&&t.texSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+fe,we,0,0,it.width,it.height,Z,ee,it.data):t.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+fe,we,le,it.width,it.height,0,Z,ee,it.data)}}}else{if(Ee=a.mipmaps,ce&&Re){Ee.length>0&&De++;let fe=Pe(h[0]);t.texStorage2D(e.TEXTURE_CUBE_MAP,De,le,fe.width,fe.height)}for(let fe=0;fe<6;fe++)if(me){ce?$&&t.texSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+fe,0,0,0,h[fe].width,h[fe].height,Z,ee,h[fe].data):t.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+fe,0,le,h[fe].width,h[fe].height,0,Z,ee,h[fe].data);for(let we=0;we<Ee.length;we++){let bt=Ee[we].image[fe].image;ce?$&&t.texSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+fe,we+1,0,0,bt.width,bt.height,Z,ee,bt.data):t.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+fe,we+1,le,bt.width,bt.height,0,Z,ee,bt.data)}}else{ce?$&&t.texSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+fe,0,0,0,Z,ee,h[fe]):t.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+fe,0,le,Z,ee,h[fe]);for(let we=0;we<Ee.length;we++){let it=Ee[we];ce?$&&t.texSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+fe,we+1,0,0,Z,ee,it.image[fe]):t.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+fe,we+1,le,Z,ee,it.image[fe])}}}N(a)&&a.mipmapsAutoUpdate===!0&&R(e.TEXTURE_CUBE_MAP),ne.__version=z.version,a.onUpdate&&a.onUpdate(a)}d.__version=a.version}function Ze(d,a,b,Y,z,ne){let ae=s.convert(b.format,b.colorSpace),H=s.convert(b.type),V=m(b.internalFormat,ae,H,b.normalized,b.colorSpace),ie=i.get(a),me=i.get(b);if(me.__renderTarget=a,!ie.__hasExternalTextures){let h=Math.max(1,a.width>>ne),O=Math.max(1,a.height>>ne);z===e.TEXTURE_3D||z===e.TEXTURE_2D_ARRAY?t.texImage3D(z,ne,V,h,O,a.depth,0,ae,H,null):t.texImage2D(z,ne,V,h,O,0,ae,H,null)}t.bindFramebuffer(e.FRAMEBUFFER,d),re(a)?E.framebufferTexture2DMultisampleEXT(e.FRAMEBUFFER,Y,z,me.__webglTexture,0,Qe(a)):(z===e.TEXTURE_2D||z>=e.TEXTURE_CUBE_MAP_POSITIVE_X&&z<=e.TEXTURE_CUBE_MAP_NEGATIVE_Z)&&e.framebufferTexture2D(e.FRAMEBUFFER,Y,z,me.__webglTexture,ne),t.bindFramebuffer(e.FRAMEBUFFER,null)}function Rt(d,a,b){if(e.bindRenderbuffer(e.RENDERBUFFER,d),a.depthBuffer){let Y=a.depthTexture,z=Y&&Y.isDepthTexture?Y.type:null,ne=r(a.stencilBuffer,z),ae=a.stencilBuffer?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT;re(a)?E.renderbufferStorageMultisampleEXT(e.RENDERBUFFER,Qe(a),ne,a.width,a.height):b?e.renderbufferStorageMultisample(e.RENDERBUFFER,Qe(a),ne,a.width,a.height):e.renderbufferStorage(e.RENDERBUFFER,ne,a.width,a.height),e.framebufferRenderbuffer(e.FRAMEBUFFER,ae,e.RENDERBUFFER,d)}else{let Y=a.textures;for(let z=0;z<Y.length;z++){let ne=Y[z],ae=s.convert(ne.format,ne.colorSpace),H=s.convert(ne.type),V=m(ne.internalFormat,ae,H,ne.normalized,ne.colorSpace);re(a)?E.renderbufferStorageMultisampleEXT(e.RENDERBUFFER,Qe(a),V,a.width,a.height):b?e.renderbufferStorageMultisample(e.RENDERBUFFER,Qe(a),V,a.width,a.height):e.renderbufferStorage(e.RENDERBUFFER,V,a.width,a.height)}}e.bindRenderbuffer(e.RENDERBUFFER,null)}function ft(d,a,b){let Y=a.isWebGLCubeRenderTarget===!0;if(t.bindFramebuffer(e.FRAMEBUFFER,d),!(a.depthTexture&&a.depthTexture.isDepthTexture))throw new Error("THREE.WebGLTextures: renderTarget.depthTexture must be an instance of THREE.DepthTexture.");let z=i.get(a.depthTexture);z.__renderTarget=a;let ne=Y?a.depthTexture.image[0]:a.depthTexture.image;(!z.__webglTexture||ne.width!==a.width||ne.height!==a.height)&&(ne.width=a.width,ne.height=a.height,a.depthTexture.needsUpdate=!0),Y?he(a.depthTexture,0):pe(a.depthTexture,0);let ae=z.__webglTexture,H=Qe(a),V=Y?e.TEXTURE_CUBE_MAP_POSITIVE_X+b:e.TEXTURE_2D,ie=a.depthTexture.format===Gt?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT;if(a.depthTexture.format===tn)re(a)?E.framebufferTexture2DMultisampleEXT(e.FRAMEBUFFER,ie,V,ae,0,H):e.framebufferTexture2D(e.FRAMEBUFFER,ie,V,ae,0);else if(a.depthTexture.format===Gt)re(a)?E.framebufferTexture2DMultisampleEXT(e.FRAMEBUFFER,ie,V,ae,0,H):e.framebufferTexture2D(e.FRAMEBUFFER,ie,V,ae,0);else throw new Error("THREE.WebGLTextures: Unknown depthTexture format.")}function vt(d){let a=i.get(d),b=d.isWebGLCubeRenderTarget===!0;if(a.__boundDepthTexture!==d.depthTexture){let Y=d.depthTexture;if(a.__depthDisposeCallback&&a.__depthDisposeCallback(),Y){let z=()=>{delete a.__boundDepthTexture,delete a.__depthDisposeCallback,Y.removeEventListener("dispose",z)};Y.addEventListener("dispose",z),a.__depthDisposeCallback=z}a.__boundDepthTexture=Y}if(d.depthTexture&&!a.__autoAllocateDepthBuffer)if(b)for(let Y=0;Y<6;Y++)ft(a.__webglFramebuffer[Y],d,Y);else d.texture.mipmaps.length>0?ft(a.__webglFramebuffer[0],d,0):ft(a.__webglFramebuffer,d,0);else if(b){a.__webglDepthbuffer=[];for(let Y=0;Y<6;Y++)if(t.bindFramebuffer(e.FRAMEBUFFER,a.__webglFramebuffer[Y]),a.__webglDepthbuffer[Y]===void 0)a.__webglDepthbuffer[Y]=e.createRenderbuffer(),Rt(a.__webglDepthbuffer[Y],d,!1);else{let z=d.stencilBuffer?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT,ne=a.__webglDepthbuffer[Y];e.bindRenderbuffer(e.RENDERBUFFER,ne),e.framebufferRenderbuffer(e.FRAMEBUFFER,z,e.RENDERBUFFER,ne)}}else if(d.texture.mipmaps.length>0?t.bindFramebuffer(e.FRAMEBUFFER,a.__webglFramebuffer[0]):t.bindFramebuffer(e.FRAMEBUFFER,a.__webglFramebuffer),a.__webglDepthbuffer===void 0)a.__webglDepthbuffer=e.createRenderbuffer(),Rt(a.__webglDepthbuffer,d,!1);else{let z=d.stencilBuffer?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT,ne=a.__webglDepthbuffer;e.bindRenderbuffer(e.RENDERBUFFER,ne),e.framebufferRenderbuffer(e.FRAMEBUFFER,z,e.RENDERBUFFER,ne)}t.bindFramebuffer(e.FRAMEBUFFER,null)}function Mt(d,a,b){let Y=i.get(d);a!==void 0&&Ze(Y.__webglFramebuffer,d,d.texture,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,0),b!==void 0&&vt(d)}function xt(d){let a=d.texture,b=i.get(d),Y=i.get(a);d.addEventListener("dispose",q),k(d);let z=d.textures,ne=d.isWebGLCubeRenderTarget===!0,ae=z.length>1;if(ae||(Y.__webglTexture===void 0&&(Y.__webglTexture=e.createTexture()),Y.__version=a.version,u.memory.textures++),ne){b.__webglFramebuffer=[];for(let H=0;H<6;H++)if(a.mipmaps.length>0){b.__webglFramebuffer[H]=[];for(let V=0;V<a.mipmaps.length;V++)b.__webglFramebuffer[H][V]=e.createFramebuffer()}else b.__webglFramebuffer[H]=e.createFramebuffer()}else{if(a.mipmaps.length>0){b.__webglFramebuffer=[];for(let H=0;H<a.mipmaps.length;H++)b.__webglFramebuffer[H]=e.createFramebuffer()}else b.__webglFramebuffer=e.createFramebuffer();if(ae)for(let H=0,V=z.length;H<V;H++){let ie=i.get(z[H]);ie.__webglTexture===void 0&&(ie.__webglTexture=e.createTexture(),u.memory.textures++)}if(d.samples>0&&re(d)===!1){b.__webglMultisampledFramebuffer=e.createFramebuffer(),b.__webglColorRenderbuffer=[],t.bindFramebuffer(e.FRAMEBUFFER,b.__webglMultisampledFramebuffer);for(let H=0;H<z.length;H++){let V=z[H];b.__webglColorRenderbuffer[H]=e.createRenderbuffer(),e.bindRenderbuffer(e.RENDERBUFFER,b.__webglColorRenderbuffer[H]);let ie=s.convert(V.format,V.colorSpace),me=s.convert(V.type),h=m(V.internalFormat,ie,me,V.normalized,V.colorSpace,d.isXRRenderTarget===!0),O=Qe(d);e.renderbufferStorageMultisample(e.RENDERBUFFER,O,h,d.width,d.height),e.framebufferRenderbuffer(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0+H,e.RENDERBUFFER,b.__webglColorRenderbuffer[H])}e.bindRenderbuffer(e.RENDERBUFFER,null),d.depthBuffer&&(b.__webglDepthRenderbuffer=e.createRenderbuffer(),Rt(b.__webglDepthRenderbuffer,d,!0)),t.bindFramebuffer(e.FRAMEBUFFER,null)}}if(ne){t.bindTexture(e.TEXTURE_CUBE_MAP,Y.__webglTexture),qe(e.TEXTURE_CUBE_MAP,a);for(let H=0;H<6;H++)if(a.mipmaps.length>0)for(let V=0;V<a.mipmaps.length;V++)Ze(b.__webglFramebuffer[H][V],d,a,e.COLOR_ATTACHMENT0,e.TEXTURE_CUBE_MAP_POSITIVE_X+H,V);else Ze(b.__webglFramebuffer[H],d,a,e.COLOR_ATTACHMENT0,e.TEXTURE_CUBE_MAP_POSITIVE_X+H,0);N(a)?R(e.TEXTURE_CUBE_MAP):a.mipmaps.length>0&&e.texParameteri(e.TEXTURE_CUBE_MAP,e.TEXTURE_MAX_LEVEL,a.mipmaps.length-1),t.unbindTexture()}else if(ae){for(let H=0,V=z.length;H<V;H++){let ie=z[H],me=i.get(ie),h=e.TEXTURE_2D;(d.isWebGL3DRenderTarget||d.isWebGLArrayRenderTarget)&&(h=d.isWebGL3DRenderTarget?e.TEXTURE_3D:e.TEXTURE_2D_ARRAY),t.bindTexture(h,me.__webglTexture),qe(h,ie),Ze(b.__webglFramebuffer,d,ie,e.COLOR_ATTACHMENT0+H,h,0),N(ie)&&R(h)}t.unbindTexture()}else{let H=e.TEXTURE_2D;if((d.isWebGL3DRenderTarget||d.isWebGLArrayRenderTarget)&&(H=d.isWebGL3DRenderTarget?e.TEXTURE_3D:e.TEXTURE_2D_ARRAY),t.bindTexture(H,Y.__webglTexture),qe(H,a),a.mipmaps.length>0)for(let V=0;V<a.mipmaps.length;V++)Ze(b.__webglFramebuffer[V],d,a,e.COLOR_ATTACHMENT0,H,V);else Ze(b.__webglFramebuffer,d,a,e.COLOR_ATTACHMENT0,H,0);N(a)?R(H):a.mipmaps.length>0&&e.texParameteri(H,e.TEXTURE_MAX_LEVEL,a.mipmaps.length-1),t.unbindTexture()}d.depthBuffer&&vt(d)}function v(d){let a=d.textures;for(let b=0,Y=a.length;b<Y;b++){let z=a[b];if(N(z)&&z.mipmapsAutoUpdate===!0){let ne=L(d),ae=i.get(z).__webglTexture;t.bindTexture(ne,ae),R(ne),t.unbindTexture()}}}let Tt=[];function $e(d){if(d.samples>0){if(re(d)===!1){let a=d.textures,b=d.width,Y=d.height,z=e.COLOR_BUFFER_BIT,ne=d.stencilBuffer?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT,ae=i.get(d),H=a.length>1;if(H)for(let ie=0;ie<a.length;ie++)t.bindFramebuffer(e.FRAMEBUFFER,ae.__webglMultisampledFramebuffer),e.framebufferRenderbuffer(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0+ie,e.RENDERBUFFER,null),t.bindFramebuffer(e.FRAMEBUFFER,ae.__webglFramebuffer),e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0+ie,e.TEXTURE_2D,null,0);t.bindFramebuffer(e.READ_FRAMEBUFFER,ae.__webglMultisampledFramebuffer),d.texture.mipmaps.length>0?t.bindFramebuffer(e.DRAW_FRAMEBUFFER,ae.__webglFramebuffer[0]):t.bindFramebuffer(e.DRAW_FRAMEBUFFER,ae.__webglFramebuffer);for(let ie=0;ie<a.length;ie++){if(d.resolveDepthBuffer&&(d.depthBuffer&&(z|=e.DEPTH_BUFFER_BIT),d.stencilBuffer&&d.resolveStencilBuffer&&(z|=e.STENCIL_BUFFER_BIT)),H){e.framebufferRenderbuffer(e.READ_FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.RENDERBUFFER,ae.__webglColorRenderbuffer[ie]);let me=i.get(a[ie]).__webglTexture;e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,me,0)}e.blitFramebuffer(0,0,b,Y,0,0,b,Y,z,e.NEAREST),A===!0&&(Tt.length=0,Tt.push(e.COLOR_ATTACHMENT0+ie),d.depthBuffer&&d.storeMultisampledDepthBuffer===!1&&Tt.push(ne),e.invalidateFramebuffer(e.READ_FRAMEBUFFER,Tt))}if(t.bindFramebuffer(e.READ_FRAMEBUFFER,null),t.bindFramebuffer(e.DRAW_FRAMEBUFFER,null),H)for(let ie=0;ie<a.length;ie++){t.bindFramebuffer(e.FRAMEBUFFER,ae.__webglMultisampledFramebuffer),e.framebufferRenderbuffer(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0+ie,e.RENDERBUFFER,ae.__webglColorRenderbuffer[ie]);let me=i.get(a[ie]).__webglTexture;t.bindFramebuffer(e.FRAMEBUFFER,ae.__webglFramebuffer),e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0+ie,e.TEXTURE_2D,me,0)}t.bindFramebuffer(e.DRAW_FRAMEBUFFER,ae.__webglMultisampledFramebuffer)}else if(d.depthBuffer&&d.storeMultisampledDepthBuffer===!1&&A){let a=d.stencilBuffer?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT;e.invalidateFramebuffer(e.DRAW_FRAMEBUFFER,[a])}}}function Qe(d){return Math.min(c.maxSamples,d.samples)}function re(d){let a=i.get(d);return d.samples>0&&n.has("WEBGL_multisampled_render_to_texture")===!0&&a.__useRenderToTexture!==!1}function rt(d){let a=u.render.frame;y.get(d)!==a&&(y.set(d,a),d.update())}function Ae(d,a){let b=d.colorSpace,Y=d.format,z=d.type;return d.isCompressedTexture===!0||d.isVideoTexture===!0||b!==Tr&&b!==Kt&&(et.getTransfer(b)===Xe?(Y!==Ht||z!==Ut)&&Ve("WebGLTextures: sRGB encoded textures have to use RGBAFormat and UnsignedByteType."):Je("WebGLTextures: Unsupported texture color space:",b)),a}function Pe(d){return typeof HTMLImageElement<"u"&&d instanceof HTMLImageElement?(w.width=d.naturalWidth||d.width,w.height=d.naturalHeight||d.height):typeof VideoFrame<"u"&&d instanceof VideoFrame?(w.width=d.displayWidth,w.height=d.displayHeight):(w.width=d.width,w.height=d.height),w}this.allocateTextureUnit=He,this.resetTextureUnits=te,this.getTextureUnits=Me,this.setTextureUnits=xe,this.setTexture2D=pe,this.setTexture2DArray=ve,this.setTexture3D=be,this.setTextureCube=he,this.rebindTextures=Mt,this.setupRenderTarget=xt,this.updateRenderTargetMipmap=v,this.updateMultisampleRenderTarget=$e,this.setupDepthRenderbuffer=vt,this.setupFrameBufferTexture=Ze,this.useMultisampledRTT=re,this.dispose=J}function dd(e,n){function t(i,c=Kt){let s,u=et.getTransfer(c);if(i===Ut)return e.UNSIGNED_BYTE;if(i===kr)return e.UNSIGNED_SHORT_4_4_4_4;if(i===zr)return e.UNSIGNED_SHORT_5_5_5_1;if(i===ho)return e.UNSIGNED_INT_5_9_9_9_REV;if(i===mo)return e.UNSIGNED_INT_10F_11F_11F_REV;if(i===_o)return e.BYTE;if(i===go)return e.SHORT;if(i===xn)return e.UNSIGNED_SHORT;if(i===br)return e.INT;if(i===qt)return e.UNSIGNED_INT;if(i===It)return e.FLOAT;if(i===Ot)return e.HALF_FLOAT;if(i===vo)return e.ALPHA;if(i===So)return e.RGB;if(i===Ht)return e.RGBA;if(i===tn)return e.DEPTH_COMPONENT;if(i===Gt)return e.DEPTH_STENCIL;if(i===Eo)return e.RED;if(i===Xr)return e.RED_INTEGER;if(i===en)return e.RG;if(i===qr)return e.RG_INTEGER;if(i===Kr)return e.RGBA_INTEGER;if(i===wn||i===Un||i===Nn||i===In)if(u===Xe)if(s=n.get("WEBGL_compressed_texture_s3tc_srgb"),s!==null){if(i===wn)return s.COMPRESSED_SRGB_S3TC_DXT1_EXT;if(i===Un)return s.COMPRESSED_SRGB_ALPHA_S3TC_DXT1_EXT;if(i===Nn)return s.COMPRESSED_SRGB_ALPHA_S3TC_DXT3_EXT;if(i===In)return s.COMPRESSED_SRGB_ALPHA_S3TC_DXT5_EXT}else return null;else if(s=n.get("WEBGL_compressed_texture_s3tc"),s!==null){if(i===wn)return s.COMPRESSED_RGB_S3TC_DXT1_EXT;if(i===Un)return s.COMPRESSED_RGBA_S3TC_DXT1_EXT;if(i===Nn)return s.COMPRESSED_RGBA_S3TC_DXT3_EXT;if(i===In)return s.COMPRESSED_RGBA_S3TC_DXT5_EXT}else return null;if(i===xi||i===Ti||i===Ai||i===Ri)if(s=n.get("WEBGL_compressed_texture_pvrtc"),s!==null){if(i===xi)return s.COMPRESSED_RGB_PVRTC_4BPPV1_IMG;if(i===Ti)return s.COMPRESSED_RGB_PVRTC_2BPPV1_IMG;if(i===Ai)return s.COMPRESSED_RGBA_PVRTC_4BPPV1_IMG;if(i===Ri)return s.COMPRESSED_RGBA_PVRTC_2BPPV1_IMG}else return null;if(i===bi||i===Ci||i===Li||i===Pi||i===Di||i===Vn||i===wi)if(s=n.get("WEBGL_compressed_texture_etc"),s!==null){if(i===bi||i===Ci)return u===Xe?s.COMPRESSED_SRGB8_ETC2:s.COMPRESSED_RGB8_ETC2;if(i===Li)return u===Xe?s.COMPRESSED_SRGB8_ALPHA8_ETC2_EAC:s.COMPRESSED_RGBA8_ETC2_EAC;if(i===Pi)return s.COMPRESSED_R11_EAC;if(i===Di)return s.COMPRESSED_SIGNED_R11_EAC;if(i===Vn)return s.COMPRESSED_RG11_EAC;if(i===wi)return s.COMPRESSED_SIGNED_RG11_EAC}else return null;if(i===Ui||i===Ni||i===Ii||i===yi||i===Fi||i===Oi||i===Bi||i===Gi||i===Hi||i===Vi||i===Wi||i===ki||i===zi||i===Xi)if(s=n.get("WEBGL_compressed_texture_astc"),s!==null){if(i===Ui)return u===Xe?s.COMPRESSED_SRGB8_ALPHA8_ASTC_4x4_KHR:s.COMPRESSED_RGBA_ASTC_4x4_KHR;if(i===Ni)return u===Xe?s.COMPRESSED_SRGB8_ALPHA8_ASTC_5x4_KHR:s.COMPRESSED_RGBA_ASTC_5x4_KHR;if(i===Ii)return u===Xe?s.COMPRESSED_SRGB8_ALPHA8_ASTC_5x5_KHR:s.COMPRESSED_RGBA_ASTC_5x5_KHR;if(i===yi)return u===Xe?s.COMPRESSED_SRGB8_ALPHA8_ASTC_6x5_KHR:s.COMPRESSED_RGBA_ASTC_6x5_KHR;if(i===Fi)return u===Xe?s.COMPRESSED_SRGB8_ALPHA8_ASTC_6x6_KHR:s.COMPRESSED_RGBA_ASTC_6x6_KHR;if(i===Oi)return u===Xe?s.COMPRESSED_SRGB8_ALPHA8_ASTC_8x5_KHR:s.COMPRESSED_RGBA_ASTC_8x5_KHR;if(i===Bi)return u===Xe?s.COMPRESSED_SRGB8_ALPHA8_ASTC_8x6_KHR:s.COMPRESSED_RGBA_ASTC_8x6_KHR;if(i===Gi)return u===Xe?s.COMPRESSED_SRGB8_ALPHA8_ASTC_8x8_KHR:s.COMPRESSED_RGBA_ASTC_8x8_KHR;if(i===Hi)return u===Xe?s.COMPRESSED_SRGB8_ALPHA8_ASTC_10x5_KHR:s.COMPRESSED_RGBA_ASTC_10x5_KHR;if(i===Vi)return u===Xe?s.COMPRESSED_SRGB8_ALPHA8_ASTC_10x6_KHR:s.COMPRESSED_RGBA_ASTC_10x6_KHR;if(i===Wi)return u===Xe?s.COMPRESSED_SRGB8_ALPHA8_ASTC_10x8_KHR:s.COMPRESSED_RGBA_ASTC_10x8_KHR;if(i===ki)return u===Xe?s.COMPRESSED_SRGB8_ALPHA8_ASTC_10x10_KHR:s.COMPRESSED_RGBA_ASTC_10x10_KHR;if(i===zi)return u===Xe?s.COMPRESSED_SRGB8_ALPHA8_ASTC_12x10_KHR:s.COMPRESSED_RGBA_ASTC_12x10_KHR;if(i===Xi)return u===Xe?s.COMPRESSED_SRGB8_ALPHA8_ASTC_12x12_KHR:s.COMPRESSED_RGBA_ASTC_12x12_KHR}else return null;if(i===qi||i===Ki||i===Yi)if(s=n.get("EXT_texture_compression_bptc"),s!==null){if(i===qi)return u===Xe?s.COMPRESSED_SRGB_ALPHA_BPTC_UNORM_EXT:s.COMPRESSED_RGBA_BPTC_UNORM_EXT;if(i===Ki)return s.COMPRESSED_RGB_BPTC_SIGNED_FLOAT_EXT;if(i===Yi)return s.COMPRESSED_RGB_BPTC_UNSIGNED_FLOAT_EXT}else return null;if(i===Zi||i===$i||i===Wn||i===Qi)if(s=n.get("EXT_texture_compression_rgtc"),s!==null){if(i===Zi)return s.COMPRESSED_RED_RGTC1_EXT;if(i===$i)return s.COMPRESSED_SIGNED_RED_RGTC1_EXT;if(i===Wn)return s.COMPRESSED_RED_GREEN_RGTC2_EXT;if(i===Qi)return s.COMPRESSED_SIGNED_RED_GREEN_RGTC2_EXT}else return null;return i===jt?e.UNSIGNED_INT_24_8:e[i]!==void 0?e[i]:null}return{convert:t}}var ud=`
void main() {

	gl_Position = vec4( position, 1.0 );

}`,pd=`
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

}`,Qn=class{constructor(){this.texture=null,this.mesh=null,this.depthNear=0,this.depthFar=0}init(n,t){if(this.texture===null){let i=new Yr(n.texture);(n.depthNear!==t.depthNear||n.depthFar!==t.depthFar)&&(this.depthNear=n.depthNear,this.depthFar=n.depthFar),this.texture=i}}getMesh(n){if(this.texture!==null&&this.mesh===null){let t=n.cameras[0].viewport,i=new $t({vertexShader:ud,fragmentShader:pd,uniforms:{depthColor:{value:this.texture},depthWidth:{value:t.z},depthHeight:{value:t.w}}});this.mesh=new zt(new Ar(20,20),i)}return this.mesh}reset(){this.texture=null,this.mesh=null}getDepthTexture(){return this.texture}},Jn=class extends Mo{constructor(n,t){super();let i=this,c=null,s=1,u=null,E="local-floor",A=1,w=null,y=null,I=null,g=null,M=null,T=null,B=typeof XRWebGLBinding<"u",f=new Qn,l={},S=t.getContextAttributes(),N=null,R=null,L=[],m=[],r=new gt,p=null,k=null,x=new yn;x.viewport=new _t;let F=new yn;F.viewport=new _t;let q=[x,F],P=new xo,W=null,J=null;this.cameraAutoUpdate=!0,this.enabled=!1,this.isPresenting=!1,this.getController=function(X){let pe=L[X];return pe===void 0&&(pe=new Fn,L[X]=pe),pe.getTargetRaySpace()},this.getControllerGrip=function(X){let pe=L[X];return pe===void 0&&(pe=new Fn,L[X]=pe),pe.getGripSpace()},this.getHand=function(X){let pe=L[X];return pe===void 0&&(pe=new Fn,L[X]=pe),pe.getHandSpace()};function Q(X){let pe=m.indexOf(X.inputSource);if(pe===-1)return;let ve=L[pe];ve!==void 0&&(ve.update(X.inputSource,X.frame,w||u),ve.dispatchEvent({type:X.type,data:X.inputSource}))}function G(){c.removeEventListener("select",Q),c.removeEventListener("selectstart",Q),c.removeEventListener("selectend",Q),c.removeEventListener("squeeze",Q),c.removeEventListener("squeezestart",Q),c.removeEventListener("squeezeend",Q),c.removeEventListener("end",G),c.removeEventListener("inputsourceschange",j);for(let X=0;X<L.length;X++){let pe=m[X];pe!==null&&(m[X]=null,L[X].disconnect(pe))}W=null,J=null,f.reset();for(let X in l)delete l[X];if(n.setRenderTarget(N),M=null,g=null,I=null,c=null,R=null,He.stop(),i.isPresenting=!1,n.setPixelRatio(p),n.setSize(r.width,r.height,!1),k!==null){let X=k.camera;X.fov=k.fov,X.zoom=k.zoom,X.updateProjectionMatrix(),k=null}i.dispatchEvent({type:"sessionend"})}this.setFramebufferScaleFactor=function(X){s=X,i.isPresenting===!0&&Ve("WebXRManager: Cannot change framebuffer scale while presenting.")},this.setReferenceSpaceType=function(X){E=X,i.isPresenting===!0&&Ve("WebXRManager: Cannot change reference space type while presenting.")},this.getReferenceSpace=function(){return w||u},this.setReferenceSpace=function(X){w=X},this.getBaseLayer=function(){return g!==null?g:M},this.getBinding=function(){return I===null&&B&&(I=new XRWebGLBinding(c,t)),I},this.getFrame=function(){return T},this.getSession=function(){return c},this.setSession=async function(X){if(c=X,c!==null){if(N=n.getRenderTarget(),c.addEventListener("select",Q),c.addEventListener("selectstart",Q),c.addEventListener("selectend",Q),c.addEventListener("squeeze",Q),c.addEventListener("squeezestart",Q),c.addEventListener("squeezeend",Q),c.addEventListener("end",G),c.addEventListener("inputsourceschange",j),S.xrCompatible!==!0&&await t.makeXRCompatible(),p=n.getPixelRatio(),n.getSize(r),B&&"createProjectionLayer"in XRWebGLBinding.prototype){let ve=null,be=null,he=null;S.depth&&(he=S.stencil?t.DEPTH24_STENCIL8:t.DEPTH_COMPONENT24,ve=S.stencil?Gt:tn,be=S.stencil?jt:qt);let Ie={colorFormat:t.RGBA8,depthFormat:he,scaleFactor:s};I=this.getBinding(),g=I.createProjectionLayer(Ie),c.updateRenderState({layers:[g]}),n.setPixelRatio(1),n.setSize(g.textureWidth,g.textureHeight,!1),R=new Nt(g.textureWidth,g.textureHeight,{format:Ht,type:Ut,depthTexture:new un(g.textureWidth,g.textureHeight,be,void 0,void 0,void 0,void 0,void 0,void 0,ve),stencilBuffer:S.stencil,colorSpace:n.outputColorSpace,samples:S.antialias?4:0,resolveDepthBuffer:g.ignoreDepthValues===!1,resolveStencilBuffer:g.ignoreDepthValues===!1,storeMultisampledDepthBuffer:g.ignoreDepthValues===!1,storeMultisampledStencilBuffer:g.ignoreDepthValues===!1})}else{let ve={antialias:S.antialias,alpha:!0,depth:S.depth,stencil:S.stencil,framebufferScaleFactor:s};M=new XRWebGLLayer(c,t,ve),c.updateRenderState({baseLayer:M}),n.setPixelRatio(1),n.setSize(M.framebufferWidth,M.framebufferHeight,!1),R=new Nt(M.framebufferWidth,M.framebufferHeight,{format:Ht,type:Ut,colorSpace:n.outputColorSpace,stencilBuffer:S.stencil,resolveDepthBuffer:M.ignoreDepthValues===!1,resolveStencilBuffer:M.ignoreDepthValues===!1,storeMultisampledDepthBuffer:M.ignoreDepthValues===!1,storeMultisampledStencilBuffer:M.ignoreDepthValues===!1})}R.isXRRenderTarget=!0,this.setFoveation(A),w=null,u=await c.requestReferenceSpace(E),He.setContext(c),He.start(),i.isPresenting=!0,i.dispatchEvent({type:"sessionstart"})}},this.getEnvironmentBlendMode=function(){if(c!==null)return c.environmentBlendMode},this.getDepthTexture=function(){return f.getDepthTexture()};function j(X){for(let pe=0;pe<X.removed.length;pe++){let ve=X.removed[pe],be=m.indexOf(ve);be>=0&&(m[be]=null,L[be].disconnect(ve))}for(let pe=0;pe<X.added.length;pe++){let ve=X.added[pe],be=m.indexOf(ve);if(be===-1){for(let Ie=0;Ie<L.length;Ie++)if(Ie>=m.length){m.push(ve),be=Ie;break}else if(m[Ie]===null){m[Ie]=ve,be=Ie;break}if(be===-1)break}let he=L[be];he&&he.connect(ve)}}function K(X,pe){pe===null?X.matrixWorld.copy(X.matrix):X.matrixWorld.multiplyMatrices(pe.matrixWorld,X.matrix),X.matrixWorldInverse.copy(X.matrixWorld).invert()}this.updateCamera=function(X){if(c===null)return;let pe=X.near,ve=X.far;f.texture!==null&&(f.depthNear>0&&(pe=f.depthNear),f.depthFar>0&&(ve=f.depthFar)),P.near=F.near=x.near=pe,P.far=F.far=x.far=ve,(W!==P.near||J!==P.far)&&(c.updateRenderState({depthNear:P.near,depthFar:P.far}),W=P.near,J=P.far),P.layers.mask=X.layers.mask|6,x.layers.mask=P.layers.mask&-5,F.layers.mask=P.layers.mask&-3;let be=X.parent,he=P.cameras;K(P,be);for(let Ie=0;Ie<he.length;Ie++)K(he[Ie],be);P.projectionMatrix.copy(x.projectionMatrix),P.projectionMatrixInverse.copy(x.projectionMatrixInverse),k===null&&X.isPerspectiveCamera&&(k={camera:X,fov:X.fov,zoom:X.zoom}),te(X,P,be)};function te(X,pe,ve){ve===null?X.matrix.copy(pe.matrixWorld):(X.matrix.copy(ve.matrixWorld),X.matrix.invert(),X.matrix.multiply(pe.matrixWorld)),X.matrix.decompose(X.position,X.quaternion,X.scale),X.updateMatrixWorld(!0),X.projectionMatrix.copy(pe.projectionMatrix),X.projectionMatrixInverse.copy(pe.projectionMatrixInverse),X.isPerspectiveCamera&&(X.fov=To*2*Math.atan(1/X.projectionMatrix.elements[5]),X.zoom=1)}this.getCamera=function(){return P},this.getFoveation=function(){if(!(g===null&&M===null))return A},this.setFoveation=function(X){A=X,g!==null&&(g.fixedFoveation=X),M!==null&&M.fixedFoveation!==void 0&&(M.fixedFoveation=X)},this.hasDepthSensing=function(){return f.texture!==null},this.getDepthSensingMesh=function(){return f.getMesh(P)},this.getCameraTexture=function(X){return l[X]};let Me=null;function xe(X,pe){if(y=pe.getViewerPose(w||u),T=pe,y!==null){let ve=y.views;M!==null&&(n.setRenderTargetFramebuffer(R,M.framebuffer),n.setRenderTarget(R));let be=!1;ve.length!==P.cameras.length&&(P.cameras.length=0,be=!0);for(let Le=0;Le<ve.length;Le++){let qe=ve[Le],Ye=null;if(M!==null)Ye=M.getViewport(qe);else{let ct=I.getViewSubImage(g,qe);Ye=ct.viewport,Le===0&&(n.setRenderTargetTextures(R,ct.colorTexture,ct.depthStencilTexture),n.setRenderTarget(R))}let ye=q[Le];ye===void 0&&(ye=new yn,ye.layers.enable(Le),ye.viewport=new _t,q[Le]=ye),ye.matrix.fromArray(qe.transform.matrix),ye.matrix.decompose(ye.position,ye.quaternion,ye.scale),ye.projectionMatrix.fromArray(qe.projectionMatrix),ye.projectionMatrixInverse.copy(ye.projectionMatrix).invert(),ye.viewport.set(Ye.x,Ye.y,Ye.width,Ye.height),Le===0&&(P.matrix.copy(ye.matrix),P.matrix.decompose(P.position,P.quaternion,P.scale)),be===!0&&P.cameras.push(ye)}let he=c.enabledFeatures;if(he&&he.includes("depth-sensing")&&c.depthUsage=="gpu-optimized"&&B){I=i.getBinding();let Le=I.getDepthInformation(ve[0]);Le&&Le.isValid&&Le.texture&&f.init(Le,c.renderState)}if(he&&he.includes("camera-access")&&B){n.state.unbindTexture(),I=i.getBinding();for(let Le=0;Le<ve.length;Le++){let qe=ve[Le].camera;if(qe){let Ye=l[qe];Ye||(Ye=new Yr,l[qe]=Ye);let ye=I.getCameraImage(qe);Ye.sourceTexture=ye}}}}for(let ve=0;ve<L.length;ve++){let be=m[ve],he=L[ve];be!==null&&he!==void 0&&he.update(be,pe,w||u)}Me&&Me(X,pe),pe.detectedPlanes&&i.dispatchEvent({type:"planesdetected",data:pe}),T=null}let He=new Zr;He.setAnimationLoop(xe),this.setAnimationLoop=function(X){Me=X},this.dispose=function(){}}},hd=new Jt,aa=new Oe;aa.set(-1,0,0,0,1,0,0,0,1);function md(e,n){function t(f,l){f.matrixAutoUpdate===!0&&f.updateMatrix(),l.value.copy(f.matrix)}function i(f,l){l.color.getRGB(f.fogColor.value,Rr(e)),l.isFog?(f.fogNear.value=l.near,f.fogFar.value=l.far):l.isFogExp2&&(f.fogDensity.value=l.density)}function c(f,l,S,N,R){l.isNodeMaterial?l.uniformsNeedUpdate=!1:l.isMeshBasicMaterial?s(f,l):l.isMeshLambertMaterial?(s(f,l),l.envMap&&(f.envMapIntensity.value=l.envMapIntensity)):l.isMeshToonMaterial?(s(f,l),I(f,l)):l.isMeshPhongMaterial?(s(f,l),y(f,l),l.envMap&&(f.envMapIntensity.value=l.envMapIntensity)):l.isMeshStandardMaterial?(s(f,l),g(f,l),l.isMeshPhysicalMaterial&&M(f,l,R)):l.isMeshMatcapMaterial?(s(f,l),T(f,l)):l.isMeshDepthMaterial?s(f,l):l.isMeshDistanceMaterial?(s(f,l),B(f,l)):l.isMeshNormalMaterial?s(f,l):l.isLineBasicMaterial?(u(f,l),l.isLineDashedMaterial&&E(f,l)):l.isPointsMaterial?A(f,l,S,N):l.isSpriteMaterial?w(f,l):l.isShadowMaterial?(f.color.value.copy(l.color),f.opacity.value=l.opacity):l.isShaderMaterial&&(l.uniformsNeedUpdate=!1)}function s(f,l){f.opacity.value=l.opacity,l.color&&f.diffuse.value.copy(l.color),l.emissive&&f.emissive.value.copy(l.emissive).multiplyScalar(l.emissiveIntensity),l.map&&(f.map.value=l.map,t(l.map,f.mapTransform)),l.alphaMap&&(f.alphaMap.value=l.alphaMap,t(l.alphaMap,f.alphaMapTransform)),l.bumpMap&&(f.bumpMap.value=l.bumpMap,t(l.bumpMap,f.bumpMapTransform),f.bumpScale.value=l.bumpScale,l.side===St&&(f.bumpScale.value*=-1)),l.normalMap&&(f.normalMap.value=l.normalMap,t(l.normalMap,f.normalMapTransform),f.normalScale.value.copy(l.normalScale),l.side===St&&f.normalScale.value.negate()),l.displacementMap&&(f.displacementMap.value=l.displacementMap,t(l.displacementMap,f.displacementMapTransform),f.displacementScale.value=l.displacementScale,f.displacementBias.value=l.displacementBias),l.emissiveMap&&(f.emissiveMap.value=l.emissiveMap,t(l.emissiveMap,f.emissiveMapTransform)),l.specularMap&&(f.specularMap.value=l.specularMap,t(l.specularMap,f.specularMapTransform)),l.alphaTest>0&&(f.alphaTest.value=l.alphaTest);let S=n.get(l),N=S.envMap,R=S.envMapRotation;N&&(f.envMap.value=N,f.envMapRotation.value.setFromMatrix4(hd.makeRotationFromEuler(R)).transpose(),N.isCubeTexture&&N.isRenderTargetTexture===!1&&f.envMapRotation.value.premultiply(aa),f.reflectivity.value=l.reflectivity,f.ior.value=l.ior,f.refractionRatio.value=l.refractionRatio),l.lightMap&&(f.lightMap.value=l.lightMap,f.lightMapIntensity.value=l.lightMapIntensity,t(l.lightMap,f.lightMapTransform)),l.aoMap&&(f.aoMap.value=l.aoMap,f.aoMapIntensity.value=l.aoMapIntensity,t(l.aoMap,f.aoMapTransform))}function u(f,l){f.diffuse.value.copy(l.color),f.opacity.value=l.opacity,l.map&&(f.map.value=l.map,t(l.map,f.mapTransform))}function E(f,l){f.dashSize.value=l.dashSize,f.totalSize.value=l.dashSize+l.gapSize,f.scale.value=l.scale}function A(f,l,S,N){f.diffuse.value.copy(l.color),f.opacity.value=l.opacity,f.size.value=l.size*S,f.scale.value=N*.5,l.map&&(f.map.value=l.map,t(l.map,f.uvTransform)),l.alphaMap&&(f.alphaMap.value=l.alphaMap,t(l.alphaMap,f.alphaMapTransform)),l.alphaTest>0&&(f.alphaTest.value=l.alphaTest)}function w(f,l){f.diffuse.value.copy(l.color),f.opacity.value=l.opacity,f.rotation.value=l.rotation,l.map&&(f.map.value=l.map,t(l.map,f.mapTransform)),l.alphaMap&&(f.alphaMap.value=l.alphaMap,t(l.alphaMap,f.alphaMapTransform)),l.alphaTest>0&&(f.alphaTest.value=l.alphaTest)}function y(f,l){f.specular.value.copy(l.specular),f.shininess.value=Math.max(l.shininess,1e-4)}function I(f,l){l.gradientMap&&(f.gradientMap.value=l.gradientMap)}function g(f,l){f.metalness.value=l.metalness,l.metalnessMap&&(f.metalnessMap.value=l.metalnessMap,t(l.metalnessMap,f.metalnessMapTransform)),f.roughness.value=l.roughness,l.roughnessMap&&(f.roughnessMap.value=l.roughnessMap,t(l.roughnessMap,f.roughnessMapTransform)),l.envMap&&(f.envMapIntensity.value=l.envMapIntensity)}function M(f,l,S){f.ior.value=l.ior,l.diffuseRoughness>0&&(f.diffuseRoughness.value=l.diffuseRoughness,l.diffuseRoughnessMap&&(f.diffuseRoughnessMap.value=l.diffuseRoughnessMap,t(l.diffuseRoughnessMap,f.diffuseRoughnessMapTransform))),l.sheen>0&&(f.sheenColor.value.copy(l.sheenColor).multiplyScalar(l.sheen),f.sheenRoughness.value=l.sheenRoughness,l.sheenColorMap&&(f.sheenColorMap.value=l.sheenColorMap,t(l.sheenColorMap,f.sheenColorMapTransform)),l.sheenRoughnessMap&&(f.sheenRoughnessMap.value=l.sheenRoughnessMap,t(l.sheenRoughnessMap,f.sheenRoughnessMapTransform))),l.clearcoat>0&&(f.clearcoat.value=l.clearcoat,f.clearcoatRoughness.value=l.clearcoatRoughness,l.clearcoatMap&&(f.clearcoatMap.value=l.clearcoatMap,t(l.clearcoatMap,f.clearcoatMapTransform)),l.clearcoatRoughnessMap&&(f.clearcoatRoughnessMap.value=l.clearcoatRoughnessMap,t(l.clearcoatRoughnessMap,f.clearcoatRoughnessMapTransform)),l.clearcoatNormalMap&&(f.clearcoatNormalMap.value=l.clearcoatNormalMap,t(l.clearcoatNormalMap,f.clearcoatNormalMapTransform),f.clearcoatNormalScale.value.copy(l.clearcoatNormalScale),l.side===St&&f.clearcoatNormalScale.value.negate())),l.dispersion>0&&(f.dispersion.value=l.dispersion),l.retroreflectivity>0&&(f.retroreflectivity.value=l.retroreflectivity),l.iridescence>0&&(f.iridescence.value=l.iridescence,f.iridescenceIOR.value=l.iridescenceIOR,f.iridescenceThicknessMinimum.value=l.iridescenceThicknessMinimum,f.iridescenceThicknessMaximum.value=l.iridescenceThicknessMaximum,l.iridescenceMap&&(f.iridescenceMap.value=l.iridescenceMap,t(l.iridescenceMap,f.iridescenceMapTransform)),l.iridescenceThicknessMap&&(f.iridescenceThicknessMap.value=l.iridescenceThicknessMap,t(l.iridescenceThicknessMap,f.iridescenceThicknessMapTransform))),l.transmission>0&&(f.transmission.value=l.transmission,f.transmissionSamplerMap.value=S.texture,f.transmissionSamplerSize.value.set(S.width,S.height),l.transmissionMap&&(f.transmissionMap.value=l.transmissionMap,t(l.transmissionMap,f.transmissionMapTransform)),f.thickness.value=l.thickness,l.thicknessMap&&(f.thicknessMap.value=l.thicknessMap,t(l.thicknessMap,f.thicknessMapTransform)),f.attenuationDistance.value=l.attenuationDistance,f.attenuationColor.value.copy(l.attenuationColor)),l.anisotropy>0&&(f.anisotropyVector.value.set(l.anisotropy*Math.cos(l.anisotropyRotation),l.anisotropy*Math.sin(l.anisotropyRotation)),l.anisotropyMap&&(f.anisotropyMap.value=l.anisotropyMap,t(l.anisotropyMap,f.anisotropyMapTransform))),f.specularIntensity.value=l.specularIntensity,f.specularColor.value.copy(l.specularColor),l.specularColorMap&&(f.specularColorMap.value=l.specularColorMap,t(l.specularColorMap,f.specularColorMapTransform)),l.specularIntensityMap&&(f.specularIntensityMap.value=l.specularIntensityMap,t(l.specularIntensityMap,f.specularIntensityMapTransform))}function T(f,l){l.matcap&&(f.matcap.value=l.matcap)}function B(f,l){let S=n.get(l).light;f.referencePosition.value.setFromMatrixPosition(S.matrixWorld),f.nearDistance.value=S.shadow.camera.near,f.farDistance.value=S.shadow.camera.far}return{refreshFogUniforms:i,refreshMaterialUniforms:c}}function _d(e,n,t,i){let c={},s={};function u(S,N){let R=N.program;i.uniformBlockBinding(S,R,c[S.id])}function E(S,N){let R=c[S.id];R===void 0&&(T(S),R=A(S),c[S.id]=R,S.addEventListener("dispose",f));let L=N.program;i.updateUBOMapping(S,L);let m=n.render.frame;s[S.id]!==m&&(w(S),s[S.id]=m)}function A(S){let N=e.createBuffer(),R=S.__size,L=S.usage;return e.bindBuffer(e.UNIFORM_BUFFER,N),e.bufferData(e.UNIFORM_BUFFER,R,L),e.bindBuffer(e.UNIFORM_BUFFER,null),N}function w(S){let N=c[S.id],R=S.uniforms,L=S.__cache;e.bindBuffer(e.UNIFORM_BUFFER,N);for(let m=0,r=R.length;m<r;m++){let p=R[m];if(Array.isArray(p))for(let k=0,x=p.length;k<x;k++)y(p[k],m,k,L);else y(p,m,0,L)}e.bindBuffer(e.UNIFORM_BUFFER,null)}function y(S,N,R,L){if(g(S,N,R,L)===!0){let m=S.__offset,r=S.value;if(Array.isArray(r)){let p=0;for(let k=0;k<r.length;k++){let x=r[k],F=B(x,!0);I(x,S.__data,p),p+=F.storage/Float32Array.BYTES_PER_ELEMENT}}else I(r,S.__data,0);e.bufferSubData(e.UNIFORM_BUFFER,m,S.__data)}}function I(S,N,R){typeof S=="number"||typeof S=="boolean"?N[R]=S:S.isMatrix3?(N[R]=S.elements[0],N[R+1]=S.elements[1],N[R+2]=S.elements[2],N[R+3]=0,N[R+4]=S.elements[3],N[R+5]=S.elements[4],N[R+6]=S.elements[5],N[R+7]=0,N[R+8]=S.elements[6],N[R+9]=S.elements[7],N[R+10]=S.elements[8],N[R+11]=0):ArrayBuffer.isView(S)?N.set(S.subarray(0,N.length-R),R):S.toArray(N,R)}function g(S,N,R,L){let m=S.value,r=N+"_"+R;if(Array.isArray(m)){L[r]===void 0&&(L[r]=[]);let p=L[r],k=!1;for(let x=0;x<m.length;x++)M(m[x],p,x)===!0&&(k=!0);return k}return M(m,L,r)}function M(S,N,R){if(N[R]===void 0)return typeof S=="number"||typeof S=="boolean"?N[R]=S:ArrayBuffer.isView(S)?N[R]=S.slice():N[R]=S.clone(),!0;{let L=N[R];if(typeof S=="number"||typeof S=="boolean"){if(L!==S)return N[R]=S,!0}else{if(ArrayBuffer.isView(S))return!0;if(L.equals(S)===!1)return L.copy(S),!0}}return!1}function T(S){let N=S.uniforms,R=0,L=16;for(let r=0,p=N.length;r<p;r++){let k=Array.isArray(N[r])?N[r]:[N[r]];for(let x=0,F=k.length;x<F;x++){let q=k[x],P=Array.isArray(q.value)?q.value:[q.value],W=Array.isArray(N[r])||Array.isArray(q.value),J=R;for(let G=0,j=P.length;G<j;G++){let K=P[G],te=B(K,W),Me=R%L,xe=Me%te.boundary,He=Me+xe;R+=xe,He!==0&&L-He<te.storage&&(R+=L-He),G===0&&(J=R),R+=te.storage}let Q=q.type==="int"?Int32Array:q.type==="uint"?Uint32Array:Float32Array;q.__data=new Q((R-J)/Float32Array.BYTES_PER_ELEMENT),q.__offset=J}}let m=R%L;return m>0&&(R+=L-m),S.__size=R,S.__cache={},this}function B(S,N){let R={boundary:0,storage:0};return typeof S=="number"||typeof S=="boolean"?(R.boundary=4,R.storage=4):S.isVector2?(R.boundary=8,R.storage=8):S.isVector3||S.isColor?(R.boundary=16,R.storage=12):S.isVector4?(R.boundary=16,R.storage=16):S.isMatrix3?(R.boundary=16,R.storage=48):S.isMatrix4?(R.boundary=16,R.storage=64):S.isTexture?Ve("WebGLRenderer: Texture samplers can not be part of an uniforms group."):ArrayBuffer.isView(S)?(R.boundary=16,R.storage=S.byteLength):Ve("WebGLRenderer: Unsupported uniform value type.",S),N===!0&&(R.boundary=16,R.storage=Math.ceil(R.storage/16)*16),R}function f(S){let N=S.target;N.removeEventListener("dispose",f),e.deleteBuffer(c[N.id]),delete c[N.id],delete s[N.id]}function l(){for(let S in c)e.deleteBuffer(c[S]);c={},s={}}return{bind:u,update:E,dispose:l}}var gd=new Uint16Array([12469,15057,12620,14925,13266,14620,13807,14376,14323,13990,14545,13625,14713,13328,14840,12882,14931,12528,14996,12233,15039,11829,15066,11525,15080,11295,15085,10976,15082,10705,15073,10495,13880,14564,13898,14542,13977,14430,14158,14124,14393,13732,14556,13410,14702,12996,14814,12596,14891,12291,14937,11834,14957,11489,14958,11194,14943,10803,14921,10506,14893,10278,14858,9960,14484,14039,14487,14025,14499,13941,14524,13740,14574,13468,14654,13106,14743,12678,14818,12344,14867,11893,14889,11509,14893,11180,14881,10751,14852,10428,14812,10128,14765,9754,14712,9466,14764,13480,14764,13475,14766,13440,14766,13347,14769,13070,14786,12713,14816,12387,14844,11957,14860,11549,14868,11215,14855,10751,14825,10403,14782,10044,14729,9651,14666,9352,14599,9029,14967,12835,14966,12831,14963,12804,14954,12723,14936,12564,14917,12347,14900,11958,14886,11569,14878,11247,14859,10765,14828,10401,14784,10011,14727,9600,14660,9289,14586,8893,14508,8533,15111,12234,15110,12234,15104,12216,15092,12156,15067,12010,15028,11776,14981,11500,14942,11205,14902,10752,14861,10393,14812,9991,14752,9570,14682,9252,14603,8808,14519,8445,14431,8145,15209,11449,15208,11451,15202,11451,15190,11438,15163,11384,15117,11274,15055,10979,14994,10648,14932,10343,14871,9936,14803,9532,14729,9218,14645,8742,14556,8381,14461,8020,14365,7603,15273,10603,15272,10607,15267,10619,15256,10631,15231,10614,15182,10535,15118,10389,15042,10167,14963,9787,14883,9447,14800,9115,14710,8665,14615,8318,14514,7911,14411,7507,14279,7198,15314,9675,15313,9683,15309,9712,15298,9759,15277,9797,15229,9773,15166,9668,15084,9487,14995,9274,14898,8910,14800,8539,14697,8234,14590,7790,14479,7409,14367,7067,14178,6621,15337,8619,15337,8631,15333,8677,15325,8769,15305,8871,15264,8940,15202,8909,15119,8775,15022,8565,14916,8328,14804,8009,14688,7614,14569,7287,14448,6888,14321,6483,14088,6171,15350,7402,15350,7419,15347,7480,15340,7613,15322,7804,15287,7973,15229,8057,15148,8012,15046,7846,14933,7611,14810,7357,14682,7069,14552,6656,14421,6316,14251,5948,14007,5528,15356,5942,15356,5977,15353,6119,15348,6294,15332,6551,15302,6824,15249,7044,15171,7122,15070,7050,14949,6861,14818,6611,14679,6349,14538,6067,14398,5651,14189,5311,13935,4958,15359,4123,15359,4153,15356,4296,15353,4646,15338,5160,15311,5508,15263,5829,15188,6042,15088,6094,14966,6001,14826,5796,14678,5543,14527,5287,14377,4985,14133,4586,13869,4257,15360,1563,15360,1642,15358,2076,15354,2636,15341,3350,15317,4019,15273,4429,15203,4732,15105,4911,14981,4932,14836,4818,14679,4621,14517,4386,14359,4156,14083,3795,13808,3437,15360,122,15360,137,15358,285,15355,636,15344,1274,15322,2177,15281,2765,15215,3223,15120,3451,14995,3569,14846,3567,14681,3466,14511,3305,14344,3121,14037,2800,13753,2467,15360,0,15360,1,15359,21,15355,89,15346,253,15325,479,15287,796,15225,1148,15133,1492,15008,1749,14856,1882,14685,1886,14506,1783,14324,1608,13996,1398,13702,1183]),Dt=null;function vd(){return Dt===null&&(Dt=new Ao(gd,16,16,en,Ot),Dt.name="DFG_LUT",Dt.minFilter=Lt,Dt.magFilter=Lt,Dt.wrapS=kn,Dt.wrapT=kn,Dt.generateMipmaps=!1,Dt.needsUpdate=!0),Dt}var Mr=class{constructor(n={}){let{canvas:t=Ro(),context:i=null,depth:c=!0,stencil:s=!1,alpha:u=!1,antialias:E=!1,premultipliedAlpha:A=!0,preserveDrawingBuffer:w=!1,powerPreference:y="default",failIfMajorPerformanceCaveat:I=!1,reversedDepthBuffer:g=!1,outputBufferType:M=Ut}=n;this.isWebGLRenderer=!0;let T;if(i!==null){if(typeof WebGLRenderingContext<"u"&&i instanceof WebGLRenderingContext)throw new Error("THREE.WebGLRenderer: WebGL 1 is not supported since r163.");T=i.getContextAttributes().alpha}else T=u;let B=M,f=new Set([Kr,qr,Xr]),l=new Set([Ut,qt,xn,jt,kr,zr]),S=new Uint32Array(4),N=new Int32Array(4),R={textures:[],min:[],max:[],resolution:[],intensity:[]},L=null,m=null,r=[],p=[],k=null;this.domElement=t,this.debug={checkShaderErrors:!0,diagnostics:{keywords:!1},onShaderError:null},this.autoClear=!0,this.autoClearColor=!0,this.autoClearDepth=!0,this.autoClearStencil=!0,this.sortObjects=!0,this.clippingPlanes=[],this.localClippingEnabled=!1,this.toneMapping=Ft,this.toneMappingExposure=1,this.transmissionResolutionScale=1;let x=this,F=!1,q=null,P=null,W=null,J=null;this._outputColorSpace=bo;let Q=0,G=0,j=null,K=-1,te=null,Me=new _t,xe=new _t,He=null,X=new je(0),pe=0,ve=t.width,be=t.height,he=1,Ie=null,ht=null,Le=new _t(0,0,ve,be),qe=new _t(0,0,ve,be),Ye=!1,ye=new Wr,ct=new Lo,tt=!1,Et=!1,Ze=new Jt,Rt=new ke,ft=new _t,vt={background:null,fog:null,environment:null,overrideMaterial:null,isScene:!0},Mt=!1;function xt(){return j===null?he:1}let v=i;function Tt(o,_){return t.getContext(o,_)}let $e,Qe,re,rt,Ae,Pe,d,a,b,Y,z,ne,ae,H,V,ie,me,h,O,Z,ee,le,ce;try{let o={alpha:!0,depth:c,stencil:s,antialias:E,premultipliedAlpha:A,preserveDrawingBuffer:w,powerPreference:y,failIfMajorPerformanceCaveat:I};if("setAttribute"in t&&t.setAttribute("data-engine",`three.js r${Co}`),t.addEventListener("webglcontextlost",De,!1),t.addEventListener("webglcontextrestored",Ee,!1),t.addEventListener("webglcontextcreationerror",fe,!1),v===null){let _="webgl2";if(v=Tt(_,o),v===null)throw Tt(_)?new Error("THREE.WebGLRenderer: Error creating WebGL context with your selected attributes."):new Error("THREE.WebGLRenderer: Error creating WebGL context.")}Re()}catch(o){throw t.removeEventListener("webglcontextlost",De,!1),t.removeEventListener("webglcontextrestored",Ee,!1),t.removeEventListener("webglcontextcreationerror",fe,!1),Je("WebGLRenderer: "+o.message),o}function Re(){$e=new Lc(v),$e.init(),ee=new dd(v,$e),Qe=new gc(v,$e,n,ee),re=new cd(v,$e),Qe.reversedDepthBuffer&&g&&re.buffers.depth.setReversed(!0),P=v.createFramebuffer(),W=v.createFramebuffer(),J=v.createFramebuffer(),rt=new wc(v),Ae=new Zf,Pe=new fd(v,$e,re,Ae,Qe,ee,rt),d=new Cc(x),a=new Do(v),le=new mc(v,a),b=new Pc(v,a,rt,le),Y=new Nc(v,b,a,le,rt),h=new Uc(v,Qe,Pe),V=new vc(Ae),z=new Yf(x,d,$e,Qe,le,V),ne=new md(x,Ae),ae=new Qf,H=new id($e),me=new hc(x,d,re,Y,T,A),ie=new ld(x,Y,Qe),ce=new _d(v,rt,Qe,re),O=new _c(v,$e,rt),Z=new Dc(v,$e,rt),rt.programs=z.programs,x.capabilities=Qe,x.extensions=$e,x.properties=Ae,x.renderLists=ae,x.shadowMap=ie,x.state=re,x.info=rt}B!==Ut&&(k=new yc(B,t.width,t.height,E,c,s));let $=new Jn(x,v);this.xr=$,this.getContext=function(){return v},this.getContextAttributes=function(){return v.getContextAttributes()},this.forceContextLoss=function(){let o=$e.get("WEBGL_lose_context");o&&o.loseContext()},this.forceContextRestore=function(){let o=$e.get("WEBGL_lose_context");o&&o.restoreContext()},this.getPixelRatio=function(){return he},this.setPixelRatio=function(o){o===void 0||o===he||(he=o,this.setSize(ve,be,!1))},this.getSize=function(o){return o.set(ve,be)},this.setSize=function(o,_,U=!0){if($.isPresenting){Ve("WebGLRenderer: Can't change size while VR device is presenting.");return}ve=o,be=_,t.width=Math.floor(o*he),t.height=Math.floor(_*he),U===!0&&(t.style.width=o+"px",t.style.height=_+"px"),k!==null&&k.setSize(t.width,t.height),this.setViewport(0,0,o,_)},this.getDrawingBufferSize=function(o){return o.set(ve*he,be*he).floor()},this.setDrawingBufferSize=function(o,_,U){ve=o,be=_,he=U,t.width=Math.floor(o*U),t.height=Math.floor(_*U),k!==null&&k.setSize(t.width,t.height),this.setViewport(0,0,o,_)},this.setEffects=function(o){if(B===Ut){Je("WebGLRenderer: setEffects() requires outputBufferType set to HalfFloatType or FloatType.");return}if(o){for(let _=0;_<o.length;_++)if(o[_].isOutputPass===!0){Ve("WebGLRenderer: OutputPass is not needed in setEffects(). Tone mapping and color space conversion are applied automatically.");break}}k.setEffects(o||[])},this.getCurrentViewport=function(o){return o.copy(Me)},this.getViewport=function(o){return o.copy(Le)},this.setViewport=function(o,_,U,C){o.isVector4?Le.set(o.x,o.y,o.z,o.w):Le.set(o,_,U,C),re.viewport(Me.copy(Le).multiplyScalar(xt()).round())},this.getScissor=function(o){return o.copy(qe)},this.setScissor=function(o,_,U,C){o.isVector4?qe.set(o.x,o.y,o.z,o.w):qe.set(o,_,U,C),re.scissor(xe.copy(qe).multiplyScalar(xt()).round())},this.getScissorTest=function(){return Ye},this.setScissorTest=function(o){re.setScissorTest(Ye=o)},this.setOpaqueSort=function(o){Ie=o},this.setTransparentSort=function(o){ht=o},this.getClearColor=function(o){return o.copy(me.getClearColor())},this.setClearColor=function(){me.setClearColor(...arguments)},this.getClearAlpha=function(){return me.getClearAlpha()},this.setClearAlpha=function(){me.setClearAlpha(...arguments)},this.clear=function(o=!0,_=!0,U=!0){let C=0;if(o){let D=!1;if(j!==null){let oe=j.texture.format;D=f.has(oe)}if(D){let oe=j.texture.type,_e=l.has(oe),se=me.getClearColor(),ue=me.getClearAlpha(),Te=se.r,Ce=se.g,Fe=se.b;_e?(S[0]=Te,S[1]=Ce,S[2]=Fe,S[3]=ue,v.clearBufferuiv(v.COLOR,0,S)):(N[0]=Te,N[1]=Ce,N[2]=Fe,N[3]=ue,v.clearBufferiv(v.COLOR,0,N))}else C|=v.COLOR_BUFFER_BIT}_&&(C|=v.DEPTH_BUFFER_BIT,this.state.buffers.depth.setMask(!0)),U&&(C|=v.STENCIL_BUFFER_BIT,this.state.buffers.stencil.setMask(4294967295)),C!==0&&v.clear(C)},this.clearColor=function(){this.clear(!0,!1,!1)},this.clearDepth=function(){this.clear(!1,!0,!1)},this.clearStencil=function(){this.clear(!1,!1,!0)},this.setNodesHandler=function(o){o.setRenderer(this),q=o},this.dispose=function(){t.removeEventListener("webglcontextlost",De,!1),t.removeEventListener("webglcontextrestored",Ee,!1),t.removeEventListener("webglcontextcreationerror",fe,!1),k!==null&&k.dispose(),me.dispose(),ae.dispose(),H.dispose(),Pe.dispose(),Ae.dispose(),d.dispose(),Y.dispose(),b.dispose(),le.dispose(),ce.dispose(),z.dispose(),$.dispose(),$.removeEventListener("sessionstart",ni),$.removeEventListener("sessionend",ii),Vt.stop()};function De(o){o.preventDefault(),Ji("WebGLRenderer: Context Lost."),F=!0}function Ee(){Ji("WebGLRenderer: Context Restored."),F=!1;let o=rt.autoReset,_=ie.enabled,U=ie.autoUpdate,C=ie.needsUpdate,D=ie.type;Re(),rt.autoReset=o,ie.enabled=_,ie.autoUpdate=U,ie.needsUpdate=C,ie.type=D}function fe(o){Je("WebGLRenderer: A WebGL context could not be created. Reason: ",o.statusMessage)}function we(o){let _=o.target;_.removeEventListener("dispose",we),it(_)}function it(o){bt(o),Ae.remove(o)}function bt(o){let _=Ae.get(o).programs;_!==void 0&&(_.forEach(function(U){z.releaseProgram(U)}),(o.isShaderMaterial||o.isNodeMaterial)&&z.releaseShaderCache(o))}this.renderBufferDirect=function(o,_,U,C,D,oe){_===null&&(_=vt);let _e=D.isMesh&&D.matrixWorld.determinantAffine()<0,se=la(o,_,U,C,D);re.setMaterial(C,_e);let ue=U.index,Te=1;if(C.wireframe===!0){if(ue=b.getWireframeAttribute(U),ue===void 0)return;Te=2}let Ce=U.drawRange,Fe=U.attributes.position,Se=Ce.start*Te,Ne=(Ce.start+Ce.count)*Te;oe!==null&&(Se=Math.max(Se,oe.start*Te),Ne=Math.min(Ne,(oe.start+oe.count)*Te)),ue!==null?(Se=Math.max(Se,0),Ne=Math.min(Ne,ue.count)):Fe!=null&&(Se=Math.max(Se,0),Ne=Math.min(Ne,Fe.count));let nt=Ne-Se;if(nt<0||nt===1/0)return;le.setup(D,C,se,U,ue);let ze,We=O;if(ue!==null&&(ze=a.get(ue),We=Z,We.setIndex(ze)),D.isMesh)C.wireframe===!0?(re.setLineWidth(C.wireframeLinewidth*xt()),We.setMode(v.LINES)):We.setMode(v.TRIANGLES);else if(D.isLine){let dt=C.linewidth;dt===void 0&&(dt=1),re.setLineWidth(dt*xt()),D.isLineSegments?We.setMode(v.LINES):D.isLineLoop?We.setMode(v.LINE_LOOP):We.setMode(v.LINE_STRIP)}else D.isPoints?We.setMode(v.POINTS):D.isSprite&&We.setMode(v.TRIANGLES);if(D.isBatchedMesh)if($e.get("WEBGL_multi_draw"))We.renderMultiDraw(D._multiDrawStarts,D._multiDrawCounts,D._multiDrawCount);else{let dt=D._multiDrawStarts,ge=D._multiDrawCounts,pt=D._multiDrawCount,Ge=ue?a.get(ue).bytesPerElement:1,Wt=Ae.get(C).currentProgram.getUniforms();for(let ut=0;ut<pt;ut++)Wt.setValue(v,"_gl_DrawID",ut),We.render(dt[ut]/Ge,ge[ut])}else if(D.isInstancedMesh)We.renderInstances(Se,nt,D.count);else if(U.isInstancedBufferGeometry){let dt=U._maxInstanceCount!==void 0?U._maxInstanceCount:1/0,ge=Math.min(U.instanceCount,dt);We.renderInstances(Se,nt,ge)}else We.render(Se,nt)};function ti(o,_,U,C){q!==null&&o.isNodeMaterial&&q.setObject(C,o),tt===!0&&V.setState(o,U,!1),o.transparent===!0&&o.side===yt&&o.forceSinglePass===!1?(o.side=St,o.needsUpdate=!0,an(o,_,C),o.side=dn,o.needsUpdate=!0,an(o,_,C),o.side=yt):an(o,_,C)}this.compile=function(o,_,U=null){U===null&&(U=o),q!==null&&q.renderStart(o,_,U),m=H.get(U),m.init(_),p.push(m),U.traverseVisible(function(D){D.isLight&&D.layers.test(_.layers)&&(m.pushLight(D),D.castShadow&&m.pushShadow(D))}),o!==U&&o.traverseVisible(function(D){D.isLight&&D.layers.test(_.layers)&&(m.pushLight(D),D.castShadow&&m.pushShadow(D))}),m.setupLights(),q!==null&&q.updateLights(m.state.lightsArray),Et=this.localClippingEnabled,tt=V.init(this.clippingPlanes,Et),tt===!0&&V.setGlobalState(this.clippingPlanes,_),q!==null&&ie.render(m.state.shadowsArray,U,_);let C=new Set;return o.traverse(function(D){if(!(D.isMesh||D.isPoints||D.isLine||D.isSprite))return;let oe=D.material;if(oe)if(Array.isArray(oe))for(let _e=0;_e<oe.length;_e++){let se=oe[_e];ti(se,U,_,D),C.add(se)}else ti(oe,U,_,D),C.add(oe)}),m=p.pop(),q!==null&&q.renderEnd(),C},this.compileAsync=function(o,_,U=null){let C=this.compile(o,_,U);return new Promise(D=>{function oe(){if(C.forEach(function(_e){let ue=Ae.get(_e).currentProgram;(ue===void 0||ue.isReady())&&C.delete(_e)}),C.size===0){D(o);return}setTimeout(oe,10)}$e.get("KHR_parallel_shader_compile")!==null?oe():setTimeout(oe,10)})};let Ln=null;function oa(o){Ln&&Ln(o)}function ni(){Vt.stop()}function ii(){Vt.start()}let Vt=new Zr;Vt.setAnimationLoop(oa),typeof self<"u"&&Vt.setContext(self),this.setAnimationLoop=function(o){Ln=o,$.setAnimationLoop(o),o===null?Vt.stop():Vt.start()},$.addEventListener("sessionstart",ni),$.addEventListener("sessionend",ii),this.render=function(o,_){if(_!==void 0&&_.isCamera!==!0){Je("WebGLRenderer.render: camera is not an instance of THREE.Camera.");return}if(F===!0)return;q!==null&&q.renderStart(o,_);let U=$.enabled===!0&&$.isPresenting===!0,C=k!==null&&(j===null||U)&&k.begin(x,j);if(o.matrixWorldAutoUpdate===!0&&o.updateMatrixWorld(),_.parent===null&&_.matrixWorldAutoUpdate===!0&&_.updateMatrixWorld(),$.enabled===!0&&$.isPresenting===!0&&(k===null||k.isCompositing()===!1)&&($.cameraAutoUpdate===!0&&$.updateCamera(_),_=$.getCamera()),o.isScene===!0&&o.onBeforeRender(x,o,_,j),m=H.get(o,p.length),m.init(_),m.state.textureUnits=Pe.getTextureUnits(),p.push(m),Ze.multiplyMatrices(_.projectionMatrix,_.matrixWorldInverse),_.isArrayCamera?ct.setFromArrayCamera(_):ye.setFromProjectionMatrix(Ze,ji,_.reversedDepth),Et=this.localClippingEnabled,tt=V.init(this.clippingPlanes,Et),L=ae.get(o,r.length),L.init(),r.push(L),this.info.render.frame++,$.enabled===!0&&$.isPresenting===!0){let _e=x.xr.getDepthSensingMesh();_e!==null&&Pn(_e,_,-1/0,x.sortObjects)}Pn(o,_,0,x.sortObjects),L.finish(),q!==null&&q.updateLights(m.state.lightsArray),x.sortObjects===!0&&L.sort(Ie,ht),Mt=$.enabled===!1||$.isPresenting===!1||$.hasDepthSensing()===!1,Mt&&me.addToRenderList(L,o),this.info.autoReset===!0&&this.info.reset(),tt===!0&&V.beginShadows();let D=m.state.shadowsArray;if(ie.render(D,o,_),tt===!0&&V.endShadows(),(C&&k.hasRenderPass())===!1){let _e=L.opaque,se=L.transmissive;if(m.setupLights(),_.isArrayCamera){let ue=_.cameras;if(se.length>0)for(let Te=0,Ce=ue.length;Te<Ce;Te++){let Fe=ue[Te];ai(_e,se,o,Fe)}Mt&&me.render(o);for(let Te=0,Ce=ue.length;Te<Ce;Te++){let Fe=ue[Te];ri(L,o,Fe,Fe.viewport)}}else se.length>0&&ai(_e,se,o,_),Mt&&me.render(o),ri(L,o,_)}j!==null&&G===0&&(Pe.updateMultisampleRenderTarget(j),Pe.updateRenderTargetMipmap(j)),C&&k.end(x),o.isScene===!0&&o.onAfterRender(x,o,_),le.resetDefaultState(),K=-1,te=null,p.pop(),p.length>0?(m=p[p.length-1],Pe.setTextureUnits(m.state.textureUnits),tt===!0&&V.setGlobalState(x.clippingPlanes,m.state.camera)):m=null,r.pop(),r.length>0?L=r[r.length-1]:L=null,q!==null&&q.renderEnd()};function Pn(o,_,U,C){if(o.visible===!1)return;if(o.layers.test(_.layers)){if(o.isGroup)U=o.renderOrder;else if(o.isLOD)o.autoUpdate===!0&&o.update(_);else if(o.isLight)m.pushLight(o),o.castShadow&&m.pushShadow(o);else if(o.isSprite){let _e=_.isArrayCamera?ct:ye;if(!o.frustumCulled||o.intersectsFrustum(_e)){C&&ft.setFromMatrixPosition(o.matrixWorld).applyMatrix4(Ze);let se=Y.update(o),ue=o.material;ue.visible&&L.push(o,se,ue,U,ft.z,null,_)}}else if(o.isMesh||o.isLine||o.isPoints){let _e=_.isArrayCamera?ct:ye;if(!o.frustumCulled||o.intersectsFrustum(_e)){let se=Y.update(o),ue=o.material;if(C&&(o.boundingSphere!==void 0?(o.boundingSphere===null&&o.computeBoundingSphere(),ft.copy(o.boundingSphere.center)):(se.boundingSphere===null&&se.computeBoundingSphere(),ft.copy(se.boundingSphere.center)),ft.applyMatrix4(o.matrixWorld).applyMatrix4(Ze)),Array.isArray(ue)){let Te=se.groups;for(let Ce=0,Fe=Te.length;Ce<Fe;Ce++){let Se=Te[Ce],Ne=ue[Se.materialIndex];Ne&&Ne.visible&&L.push(o,se,Ne,U,ft.z,Se,_)}}else ue.visible&&L.push(o,se,ue,U,ft.z,null,_)}}}let oe=o.children;for(let _e=0,se=oe.length;_e<se;_e++)Pn(oe[_e],_,U,C)}function ri(o,_,U,C){let{opaque:D,transmissive:oe,transparent:_e}=o;m.setupLightsView(U),tt===!0&&V.setGlobalState(x.clippingPlanes,U),C&&re.viewport(Me.copy(C)),D.length>0&&hn(D,_,U),oe.length>0&&hn(oe,_,U),_e.length>0&&hn(_e,_,U),re.buffers.depth.setTest(!0),re.buffers.depth.setMask(!0),re.buffers.color.setMask(!0),re.setPolygonOffset(!1)}function ai(o,_,U,C){if((U.isScene===!0?U.overrideMaterial:null)!==null)return;if(m.state.transmissionRenderTarget[C.id]===void 0){let Se=$e.has("EXT_color_buffer_half_float")||$e.has("EXT_color_buffer_float");m.state.transmissionRenderTarget[C.id]=new Nt(1,1,{generateMipmaps:!0,type:Se?Ot:Ut,minFilter:fn,samples:Math.max(4,Qe.samples),stencilBuffer:s,resolveDepthBuffer:!1,resolveStencilBuffer:!1,storeMultisampledDepthBuffer:!1,storeMultisampledStencilBuffer:!1,colorSpace:et.workingColorSpace})}let oe=m.state.transmissionRenderTarget[C.id],_e=C.viewport||Me;oe.setSize(_e.z*x.transmissionResolutionScale,_e.w*x.transmissionResolutionScale);let se=x.getRenderTarget(),ue=x.getActiveCubeFace(),Te=x.getActiveMipmapLevel();x.setRenderTarget(oe),x.getClearColor(X),pe=x.getClearAlpha(),pe<1&&x.setClearColor(16777215,.5),x.clear(),Mt&&me.render(U);let Ce=x.toneMapping;x.toneMapping=Ft;let Fe=C.viewport;if(C.viewport!==void 0&&(C.viewport=void 0),m.setupLightsView(C),tt===!0&&V.setGlobalState(x.clippingPlanes,C),hn(o,U,C),Pe.updateMultisampleRenderTarget(oe),Pe.updateRenderTargetMipmap(oe),$e.has("WEBGL_multisampled_render_to_texture")===!1){let Se=!1;for(let Ne=0,nt=_.length;Ne<nt;Ne++){let ze=_[Ne],{object:We,geometry:dt,material:ge,group:pt}=ze;if(ge.side===yt&&We.layers.test(C.layers)){let Ge=ge.side;ge.side=St,ge.needsUpdate=!0,oi(We,U,C,dt,ge,pt),ge.side=Ge,ge.needsUpdate=!0,Se=!0}}Se===!0&&(Pe.updateMultisampleRenderTarget(oe),Pe.updateRenderTargetMipmap(oe))}x.setRenderTarget(se,ue,Te),x.setClearColor(X,pe),Fe!==void 0&&(C.viewport=Fe),x.toneMapping=Ce}function hn(o,_,U){let C=_.isScene===!0?_.overrideMaterial:null;for(let D=0,oe=o.length;D<oe;D++){let _e=o[D],{object:se,geometry:ue,group:Te}=_e,Ce=_e.material;Ce.allowOverride===!0&&C!==null&&(Ce=C),se.layers.test(U.layers)&&oi(se,_,U,ue,Ce,Te)}}function oi(o,_,U,C,D,oe){q!==null&&D.isNodeMaterial&&q.setObject(o,D),o.onBeforeRender(x,_,U,C,D,oe),o.modelViewMatrix.multiplyMatrices(U.matrixWorldInverse,o.matrixWorld),o.normalMatrix.getNormalMatrix(o.modelViewMatrix),D.onBeforeRender(x,_,U,C,o,oe),D.transparent===!0&&D.side===yt&&D.forceSinglePass===!1?(D.side=St,D.needsUpdate=!0,x.renderBufferDirect(U,_,C,D,o,oe),D.side=dn,D.needsUpdate=!0,x.renderBufferDirect(U,_,C,D,o,oe),D.side=yt):x.renderBufferDirect(U,_,C,D,o,oe),o.onAfterRender(x,_,U,C,D,oe)}function si(o){let _=0;for(let U of o)U.texture!==null&&_++;return _}function an(o,_,U){_.isScene!==!0&&(_=vt);let C=Ae.get(o),D=m.state.lights,oe=m.state.shadowsArray,_e=D.state.version,se=z.getParameters(o,D.state,oe,_,U,m.state.lightProbeGridArray),ue=z.getProgramCacheKey(se),Te=C.programs;C.environment=o.isMeshStandardMaterial||o.isMeshLambertMaterial||o.isMeshPhongMaterial?_.environment:null,C.fog=_.fog;let Ce=o.isMeshStandardMaterial||o.isMeshLambertMaterial&&!o.envMap||o.isMeshPhongMaterial&&!o.envMap;C.envMap=d.get(o.envMap||C.environment,Ce),C.envMapRotation=C.environment!==null&&o.envMap===null?_.environmentRotation:o.envMapRotation,Te===void 0&&(o.addEventListener("dispose",we),Te=new Map,C.programs=Te,C.programVariants=new Map);let Fe=Te.get(ue);if(Fe!==void 0){if(C.currentProgram===Fe&&C.lightsStateVersion===_e)return ci(o,se),Fe}else se.uniforms=z.getUniforms(o),q!==null&&o.isNodeMaterial&&q.build(o,U,se),o.onBeforeCompile(se,x),Fe=z.acquireProgram(se,ue),Te.set(ue,Fe),C.uniforms=se.uniforms;let Se=C.uniforms;return(!o.isShaderMaterial&&!o.isRawShaderMaterial||o.clipping===!0)&&(Se.clippingPlanes=V.uniform),ci(o,se),C.needsLights=fa(o),C.lightsStateVersion=_e,C.needsLights&&(Se.ambientLightColor.value=D.state.ambient,Se.sunLights.value=D.state.sun,Se.sunLightShadows.value=D.state.sunShadow,Se.directionalLights.value=D.state.directional,Se.directionalLightShadows.value=D.state.directionalShadow,Se.spotLights.value=D.state.spot,Se.spotLightShadows.value=D.state.spotShadow,Se.rectAreaLights.value=D.state.rectArea,Se.ltc_1.value=D.state.rectAreaLTC1,Se.ltc_2.value=D.state.rectAreaLTC2,Se.pointLights.value=D.state.point,Se.pointLightShadows.value=D.state.pointShadow,Se.hemisphereLights.value=D.state.hemi,Se.sunShadowMatrix.value=D.state.sunShadowMatrix,Se.sunShadowCascade.value=D.state.sunShadowCascade,Se.directionalShadowMatrix.value=D.state.directionalShadowMatrix,Se.spotLightMatrix.value=D.state.spotLightMatrix,Se.spotLightMap.value=D.state.spotLightMap,Se.pointShadowMatrix.value=D.state.pointShadowMatrix),C.numLightProbeGrids=si(m.state.lightProbeGridArray),C.currentProgram=Fe,C.uniformsList=null,Fe}function sa(o,_,U,C,D){let oe=Ae.get(o),_e=oe.currentProgram.id+","+C+","+D,se=oe.programVariants.get(_e);return se===void 0?(se=an(o,_,U),oe.programVariants.set(_e,se)):(oe.currentProgram=se,oe.uniformsList=null,oe.outputColorSpace=C,oe.toneMapping=D),se}function li(o){if(o.uniformsList===null){let _=o.currentProgram.getUniforms();o.uniformsList=Zt.seqWithValue(_.seq,o.uniforms)}return o.uniformsList}function ci(o,_){let U=Ae.get(o);U.outputColorSpace=_.outputColorSpace,U.batching=_.batching,U.batchingColor=_.batchingColor,U.instancing=_.instancing,U.instancingColor=_.instancingColor,U.instancingMorph=_.instancingMorph,U.skinning=_.skinning,U.morphTargets=_.morphTargets,U.morphNormals=_.morphNormals,U.morphColors=_.morphColors,U.morphTargetsCount=_.morphTargetsCount,U.numClippingPlanes=_.numClippingPlanes,U.numIntersection=_.numClipIntersection,U.vertexAlphas=_.vertexAlphas,U.vertexTangents=_.vertexTangents,U.toneMapping=_.toneMapping}function la(o,_,U,C,D){_.isScene!==!0&&(_=vt),Pe.resetTextureUnits();let oe=_.fog,_e=C.isMeshStandardMaterial||C.isMeshLambertMaterial||C.isMeshPhongMaterial?_.environment:null,se=j===null?x.outputColorSpace:j.isXRRenderTarget===!0?j.texture.colorSpace:et.workingColorSpace,ue=C.isMeshStandardMaterial||C.isMeshLambertMaterial&&!C.envMap||C.isMeshPhongMaterial&&!C.envMap,Te=d.get(C.envMap||_e,ue),Ce=C.vertexColors===!0&&!!U.attributes.color&&U.attributes.color.itemSize===4,Fe=!!U.attributes.tangent&&(!!C.normalMap||C.anisotropy>0),Se=!!U.morphAttributes.position,Ne=!!U.morphAttributes.normal,nt=!!U.morphAttributes.color,ze=Ft;C.toneMapped&&(j===null||j.isXRRenderTarget===!0)&&(ze=x.toneMapping);let We=U.morphAttributes.position||U.morphAttributes.normal||U.morphAttributes.color,dt=We!==void 0?We.length:0,ge=Ae.get(C),pt=m.state.lights;if(tt===!0&&(Et===!0||o!==te)){let Ke=o===te&&C.id===K;V.setState(C,o,Ke)}let Ge=!1,Wt=!1;C.version===ge.__version?ge.needsLights&&ge.lightsStateVersion!==pt.state.version||D.isBatchedMesh&&ge.batching===!1||!D.isBatchedMesh&&ge.batching===!0||D.isBatchedMesh&&ge.batchingColor===!0&&D._colorsTexture===null||D.isBatchedMesh&&ge.batchingColor===!1&&D._colorsTexture!==null||D.isInstancedMesh&&ge.instancing===!1||!D.isInstancedMesh&&ge.instancing===!0||D.isSkinnedMesh&&ge.skinning===!1||!D.isSkinnedMesh&&ge.skinning===!0||D.isInstancedMesh&&ge.instancingColor===!0&&D.instanceColor===null||D.isInstancedMesh&&ge.instancingColor===!1&&D.instanceColor!==null||D.isInstancedMesh&&ge.instancingMorph===!0&&D.morphTexture===null||D.isInstancedMesh&&ge.instancingMorph===!1&&D.morphTexture!==null||ge.envMap!==Te||C.fog===!0&&ge.fog!==oe||ge.numClippingPlanes!==void 0&&(ge.numClippingPlanes!==V.numPlanes||ge.numIntersection!==V.numIntersection)||ge.vertexAlphas!==Ce||ge.vertexTangents!==Fe||ge.morphTargets!==Se||ge.morphNormals!==Ne||ge.morphColors!==nt||ge.morphTargetsCount!==dt||ge.numLightProbeGrids!==si(m.state.lightProbeGridArray)?Ge=!0:(ge.outputColorSpace!==se||ge.toneMapping!==ze)&&(Wt=!0):(Ge=!0,ge.__version=C.version);let ut=ge.currentProgram;(Ge===!0||Wt===!0)&&(ut=Wt===!0?sa(C,_,D,se,ze):an(C,_,D),q&&C.isNodeMaterial&&q.onUpdateProgram(C,ut,ge));let mn=!1,Bt=!1,kt=!1,Be=ut.getUniforms(),lt=ge.uniforms;if(re.useProgram(ut.program)&&(mn=!0,Bt=!0,kt=!0),C.id!==K&&(K=C.id,Bt=!0),mn||te!==o){re.buffers.depth.getReversed()&&o.reversedDepth!==!0&&(o._reversedDepth=!0,o.updateProjectionMatrix()),Be.setValue(v,"projectionMatrix",o.projectionMatrix),Be.setValue(v,"viewMatrix",o.matrixWorldInverse);let at=Be.map.cameraPosition;at!==void 0&&at.setValue(v,Rt.setFromMatrixPosition(o.matrixWorld)),Qe.logarithmicDepthBuffer&&Be.setValue(v,"logDepthBufFC",2/(Math.log(o.far+1)/Math.LN2)),(C.isMeshPhongMaterial||C.isMeshToonMaterial||C.isMeshLambertMaterial||C.isMeshBasicMaterial||C.isMeshStandardMaterial||C.isShaderMaterial)&&Be.setValue(v,"isOrthographic",o.isOrthographicCamera===!0),te!==o&&(te=o,Bt=!0,kt=!0)}if(ge.needsLights&&(pt.state.sunShadowMap.length>0&&Be.setValue(v,"sunShadowMap",pt.state.sunShadowMap,Pe),pt.state.directionalShadowMap.length>0&&Be.setValue(v,"directionalShadowMap",pt.state.directionalShadowMap,Pe),pt.state.spotShadowMap.length>0&&Be.setValue(v,"spotShadowMap",pt.state.spotShadowMap,Pe),pt.state.pointShadowMap.length>0&&Be.setValue(v,"pointShadowMap",pt.state.pointShadowMap,Pe)),D.isSkinnedMesh){Be.setOptional(v,D,"bindMatrix"),Be.setOptional(v,D,"bindMatrixInverse");let Ke=D.skeleton;Ke&&(Ke.boneTexture===null&&Ke.computeBoneTexture(),Be.setValue(v,"boneTexture",Ke.boneTexture,Pe))}D.isBatchedMesh&&(Be.setOptional(v,D,"batchingTexture"),Be.setValue(v,"batchingTexture",D._matricesTexture,Pe),Be.setOptional(v,D,"batchingIdTexture"),Be.setValue(v,"batchingIdTexture",D._indirectTexture,Pe),Be.setOptional(v,D,"batchingColorTexture"),D._colorsTexture!==null&&Be.setValue(v,"batchingColorTexture",D._colorsTexture,Pe));let Ct=U.morphAttributes;if((Ct.position!==void 0||Ct.normal!==void 0||Ct.color!==void 0)&&h.update(D,U,ut),(Bt||ge.receiveShadow!==D.receiveShadow)&&(ge.receiveShadow=D.receiveShadow,Be.setValue(v,"receiveShadow",D.receiveShadow)),(C.isMeshStandardMaterial||C.isMeshLambertMaterial||C.isMeshPhongMaterial)&&C.envMap===null&&_.environment!==null&&(lt.envMapIntensity.value=_.environmentIntensity),lt.dfgLUT!==void 0&&(lt.dfgLUT.value=vd()),Bt){if(Be.setValue(v,"toneMappingExposure",x.toneMappingExposure),ge.needsLights&&ca(lt,kt),oe&&C.fog===!0&&ne.refreshFogUniforms(lt,oe),ne.refreshMaterialUniforms(lt,C,he,be,m.state.transmissionRenderTarget[o.id]),ge.needsLights&&ge.numLightProbeGrids>0){let Ke=R,at=0;for(let Pt of m.state.lightProbeGridArray)Pt.texture!==null&&(Ke.textures[at]=Pt.texture,Ke.min[at]=Pt.boundingBox.min,Ke.max[at]=Pt.boundingBox.max,Ke.resolution[at]=Pt.resolution,Ke.intensity[at]=Pt.intensity,at++);for(let Pt in Ke)Ke[Pt].length=at;lt.probesSH.value=Ke.textures,lt.probesMin.value=Ke.min,lt.probesMax.value=Ke.max,lt.probesResolution.value=Ke.resolution,lt.probesIntensity.value=Ke.intensity}Zt.upload(v,li(ge),lt,Pe)}if(C.isShaderMaterial&&C.uniformsNeedUpdate===!0&&(Zt.upload(v,li(ge),lt,Pe),C.uniformsNeedUpdate=!1),C.isSpriteMaterial&&Be.setValue(v,"center",D.center),Be.setValue(v,"modelViewMatrix",D.modelViewMatrix),Be.setValue(v,"normalMatrix",D.normalMatrix),Be.setValue(v,"modelMatrix",D.matrixWorld),C.uniformsGroups!==void 0){let Ke=C.uniformsGroups;for(let at=0,Pt=Ke.length;at<Pt;at++){let di=Ke[at];ce.update(di,ut),ce.bind(di,ut)}}return ut}function ca(o,_){o.ambientLightColor.needsUpdate=_,o.sunLights.needsUpdate=_,o.sunLightShadows.needsUpdate=_,o.directionalLights.needsUpdate=_,o.directionalLightShadows.needsUpdate=_,o.pointLights.needsUpdate=_,o.pointLightShadows.needsUpdate=_,o.spotLights.needsUpdate=_,o.spotLightShadows.needsUpdate=_,o.rectAreaLights.needsUpdate=_,o.hemisphereLights.needsUpdate=_}function fa(o){return o.isMeshLambertMaterial||o.isMeshToonMaterial||o.isMeshPhongMaterial||o.isMeshStandardMaterial||o.isShadowMaterial||o.isShaderMaterial&&o.lights===!0}this.getActiveCubeFace=function(){return Q},this.getActiveMipmapLevel=function(){return G},this.getRenderTarget=function(){return j},this.setRenderTargetTextures=function(o,_,U){let C=Ae.get(o);C.__autoAllocateDepthBuffer=o.resolveDepthBuffer===!1,C.__autoAllocateDepthBuffer===!1&&(C.__useRenderToTexture=!1),Ae.get(o.texture).__webglTexture=_,Ae.get(o.depthTexture).__webglTexture=C.__autoAllocateDepthBuffer?void 0:U,C.__hasExternalTextures=!0},this.setRenderTargetFramebuffer=function(o,_){let U=Ae.get(o);U.__webglFramebuffer=_,U.__useDefaultFramebuffer=_===void 0},this.setRenderTarget=function(o,_=0,U=0){j=o,Q=_,G=U;let C=null,D=!1,oe=!1;if(o){let se=Ae.get(o);if(se.__useDefaultFramebuffer!==void 0){re.bindFramebuffer(v.FRAMEBUFFER,se.__webglFramebuffer),Me.copy(o.viewport),xe.copy(o.scissor),He=o.scissorTest,re.viewport(Me),re.scissor(xe),re.setScissorTest(He),K=-1;return}else if(se.__webglFramebuffer===void 0)Pe.setupRenderTarget(o);else if(se.__hasExternalTextures)Pe.rebindTextures(o,Ae.get(o.texture).__webglTexture,Ae.get(o.depthTexture).__webglTexture);else if(o.depthBuffer){let Ce=o.depthTexture;if(se.__boundDepthTexture!==Ce){if(Ce!==null&&Ae.has(Ce)&&(o.width!==Ce.image.width||o.height!==Ce.image.height))throw new Error("THREE.WebGLRenderer: Attached DepthTexture is initialized to the incorrect size.");Pe.setupDepthRenderbuffer(o)}}let ue=o.texture;(ue.isData3DTexture||ue.isDataArrayTexture||ue.isCompressedArrayTexture)&&(oe=!0);let Te=Ae.get(o).__webglFramebuffer;o.isWebGLCubeRenderTarget?(Array.isArray(Te[_])?C=Te[_][U]:C=Te[_],D=!0):o.samples>0&&Pe.useMultisampledRTT(o)===!1?C=Ae.get(o).__webglMultisampledFramebuffer:Array.isArray(Te)?C=Te[U]:C=Te,Me.copy(o.viewport),xe.copy(o.scissor),He=o.scissorTest}else Me.copy(Le).multiplyScalar(he).round(),xe.copy(qe).multiplyScalar(he).round(),He=Ye;if(U!==0&&(C=P),re.bindFramebuffer(v.FRAMEBUFFER,C)&&re.drawBuffers(o,C),re.viewport(Me),re.scissor(xe),re.setScissorTest(He),D){let se=Ae.get(o.texture);v.framebufferTexture2D(v.FRAMEBUFFER,v.COLOR_ATTACHMENT0,v.TEXTURE_CUBE_MAP_POSITIVE_X+_,se.__webglTexture,U)}else if(oe){let se=_;for(let ue=0;ue<o.textures.length;ue++){let Te=Ae.get(o.textures[ue]);v.framebufferTextureLayer(v.FRAMEBUFFER,v.COLOR_ATTACHMENT0+ue,Te.__webglTexture,U,se)}}else if(o!==null&&U!==0){let se=Ae.get(o.texture);v.framebufferTexture2D(v.FRAMEBUFFER,v.COLOR_ATTACHMENT0,v.TEXTURE_2D,se.__webglTexture,U)}K=-1};function fi(o){let _=Ae.get(o);return(_.__readFormat!==o.format||_.__readType!==o.type)&&(_.__readFormat=o.format,_.__readType=o.type,_.__formatReadable=Qe.textureFormatReadable(o.format),_.__typeReadable=Qe.textureTypeReadable(o.type)),_}this.readRenderTargetPixels=function(o,_,U,C,D,oe,_e,se=0){if(!(o&&o.isWebGLRenderTarget)){Je("WebGLRenderer.readRenderTargetPixels: renderTarget is not THREE.WebGLRenderTarget.");return}let ue=Ae.get(o).__webglFramebuffer;if(o.isWebGLCubeRenderTarget&&_e!==void 0&&(ue=ue[_e]),Array.isArray(ue)&&(ue=ue[0]),ue){let Te=re.getBoundFramebuffer(v.READ_FRAMEBUFFER);re.bindFramebuffer(v.READ_FRAMEBUFFER,ue);try{let Ce=o.textures[se],Fe=Ce.format,Se=Ce.type;o.textures.length>1&&v.readBuffer(v.COLOR_ATTACHMENT0+se);let Ne=fi(Ce);if(Ne.__formatReadable===!1){Je("WebGLRenderer.readRenderTargetPixels: renderTarget is not in RGBA or implementation defined format.");return}if(Ne.__typeReadable===!1){Je("WebGLRenderer.readRenderTargetPixels: renderTarget is not in UnsignedByteType or implementation defined type.");return}_>=0&&_<=o.width-C&&U>=0&&U<=o.height-D&&v.readPixels(_,U,C,D,ee.convert(Fe),ee.convert(Se),oe)}finally{re.bindFramebuffer(v.READ_FRAMEBUFFER,Te)}}},this.readRenderTargetPixelsAsync=async function(o,_,U,C,D,oe,_e,se=0){if(!(o&&o.isWebGLRenderTarget))throw new Error("THREE.WebGLRenderer.readRenderTargetPixels: renderTarget is not THREE.WebGLRenderTarget.");let ue=Ae.get(o).__webglFramebuffer;if(o.isWebGLCubeRenderTarget&&_e!==void 0&&(ue=ue[_e]),Array.isArray(ue)&&(ue=ue[0]),ue)if(_>=0&&_<=o.width-C&&U>=0&&U<=o.height-D){let Te=re.getBoundFramebuffer(v.READ_FRAMEBUFFER);re.bindFramebuffer(v.READ_FRAMEBUFFER,ue);let Ce=o.textures[se],Fe=Ce.format,Se=Ce.type;o.textures.length>1&&v.readBuffer(v.COLOR_ATTACHMENT0+se);let Ne=fi(Ce);if(Ne.__formatReadable===!1)throw new Error("THREE.WebGLRenderer.readRenderTargetPixelsAsync: renderTarget is not in RGBA or implementation defined format.");if(Ne.__typeReadable===!1)throw new Error("THREE.WebGLRenderer.readRenderTargetPixelsAsync: renderTarget is not in UnsignedByteType or implementation defined type.");let nt=v.createBuffer();v.bindBuffer(v.PIXEL_PACK_BUFFER,nt),v.bufferData(v.PIXEL_PACK_BUFFER,oe.byteLength,v.STREAM_READ),v.readPixels(_,U,C,D,ee.convert(Fe),ee.convert(Se),0),v.bindBuffer(v.PIXEL_PACK_BUFFER,null),re.bindFramebuffer(v.READ_FRAMEBUFFER,Te);let ze=v.fenceSync(v.SYNC_GPU_COMMANDS_COMPLETE,0);return v.flush(),await Po(v,ze,4),v.bindBuffer(v.PIXEL_PACK_BUFFER,nt),v.getBufferSubData(v.PIXEL_PACK_BUFFER,0,oe),v.bindBuffer(v.PIXEL_PACK_BUFFER,null),v.deleteBuffer(nt),v.deleteSync(ze),oe}else throw new Error("THREE.WebGLRenderer.readRenderTargetPixelsAsync: requested read bounds are out of range.")},this.copyFramebufferToTexture=function(o,_=null,U=0){let C=Math.pow(2,-U),D=Math.floor(o.image.width*C),oe=Math.floor(o.image.height*C),_e=_!==null?_.x:0,se=_!==null?_.y:0;Pe.setTexture2D(o,0),re.activeTexture(v.TEXTURE0),v.copyTexSubImage2D(v.TEXTURE_2D,U,0,0,_e,se,D,oe),re.unbindTexture()},this.copyTextureToTexture=function(o,_,U=null,C=null,D=0,oe=0){let _e,se,ue,Te,Ce,Fe,Se,Ne,nt,ze=o.isCompressedTexture?o.mipmaps[oe]:o.image;if(U!==null)_e=U.max.x-U.min.x,se=U.max.y-U.min.y,ue=U.isBox3?U.max.z-U.min.z:1,Te=U.min.x,Ce=U.min.y,Fe=U.isBox3?U.min.z:0;else{let Be=Math.pow(2,-D);_e=Math.floor(o.width*Be),se=Math.floor(o.height*Be),o.isDataArrayTexture?ue=ze.depth:o.isData3DTexture?ue=Math.floor(ze.depth*Be):ue=1,Te=0,Ce=0,Fe=0}C!==null?(Se=C.x,Ne=C.y,nt=C.z):(Se=0,Ne=0,nt=0);let We=ee.convert(_.format),dt=ee.convert(_.type),ge;_.isData3DTexture?(Pe.setTexture3D(_,0),ge=v.TEXTURE_3D):_.isDataArrayTexture||_.isCompressedArrayTexture?(Pe.setTexture2DArray(_,0),ge=v.TEXTURE_2D_ARRAY):(Pe.setTexture2D(_,0),ge=v.TEXTURE_2D),re.activeTexture(v.TEXTURE0),re.pixelStorei(v.UNPACK_FLIP_Y_WEBGL,_.flipY),re.pixelStorei(v.UNPACK_PREMULTIPLY_ALPHA_WEBGL,_.premultiplyAlpha),re.pixelStorei(v.UNPACK_ALIGNMENT,_.unpackAlignment);let pt=re.getParameter(v.UNPACK_ROW_LENGTH),Ge=re.getParameter(v.UNPACK_IMAGE_HEIGHT),Wt=re.getParameter(v.UNPACK_SKIP_PIXELS),ut=re.getParameter(v.UNPACK_SKIP_ROWS),mn=re.getParameter(v.UNPACK_SKIP_IMAGES);re.pixelStorei(v.UNPACK_ROW_LENGTH,ze.width),re.pixelStorei(v.UNPACK_IMAGE_HEIGHT,ze.height),re.pixelStorei(v.UNPACK_SKIP_PIXELS,Te),re.pixelStorei(v.UNPACK_SKIP_ROWS,Ce),re.pixelStorei(v.UNPACK_SKIP_IMAGES,Fe);let Bt=o.isDataArrayTexture||o.isData3DTexture,kt=_.isDataArrayTexture||_.isData3DTexture;if(o.isDepthTexture){let Be=Ae.get(o),lt=Ae.get(_),Ct=Ae.get(Be.__renderTarget),Ke=Ae.get(lt.__renderTarget);re.bindFramebuffer(v.READ_FRAMEBUFFER,Ct.__webglFramebuffer),re.bindFramebuffer(v.DRAW_FRAMEBUFFER,Ke.__webglFramebuffer);for(let at=0;at<ue;at++)Bt&&(v.framebufferTextureLayer(v.READ_FRAMEBUFFER,v.COLOR_ATTACHMENT0,Ae.get(o).__webglTexture,D,Fe+at),v.framebufferTextureLayer(v.DRAW_FRAMEBUFFER,v.COLOR_ATTACHMENT0,Ae.get(_).__webglTexture,oe,nt+at)),v.blitFramebuffer(Te,Ce,Te+_e,Ce+se,Se,Ne,Se+_e,Ne+se,v.DEPTH_BUFFER_BIT,v.NEAREST);re.bindFramebuffer(v.READ_FRAMEBUFFER,null),re.bindFramebuffer(v.DRAW_FRAMEBUFFER,null)}else if(D!==0||o.isRenderTargetTexture||Ae.has(o)){let Be=Ae.get(o),lt=Ae.get(_);re.bindFramebuffer(v.READ_FRAMEBUFFER,W),re.bindFramebuffer(v.DRAW_FRAMEBUFFER,J);for(let Ct=0;Ct<ue;Ct++)Bt?v.framebufferTextureLayer(v.READ_FRAMEBUFFER,v.COLOR_ATTACHMENT0,Be.__webglTexture,D,Fe+Ct):v.framebufferTexture2D(v.READ_FRAMEBUFFER,v.COLOR_ATTACHMENT0,v.TEXTURE_2D,Be.__webglTexture,D),kt?v.framebufferTextureLayer(v.DRAW_FRAMEBUFFER,v.COLOR_ATTACHMENT0,lt.__webglTexture,oe,nt+Ct):v.framebufferTexture2D(v.DRAW_FRAMEBUFFER,v.COLOR_ATTACHMENT0,v.TEXTURE_2D,lt.__webglTexture,oe),D!==0?v.blitFramebuffer(Te,Ce,Te+_e,Ce+se,Se,Ne,Se+_e,Ne+se,v.COLOR_BUFFER_BIT,v.NEAREST):kt?v.copyTexSubImage3D(ge,oe,Se,Ne,nt+Ct,Te,Ce,_e,se):v.copyTexSubImage2D(ge,oe,Se,Ne,Te,Ce,_e,se);re.bindFramebuffer(v.READ_FRAMEBUFFER,null),re.bindFramebuffer(v.DRAW_FRAMEBUFFER,null)}else kt?o.isDataTexture||o.isData3DTexture?v.texSubImage3D(ge,oe,Se,Ne,nt,_e,se,ue,We,dt,ze.data):_.isCompressedArrayTexture?v.compressedTexSubImage3D(ge,oe,Se,Ne,nt,ze.width,ze.height,ue,We,ze.data):v.texSubImage3D(ge,oe,Se,Ne,nt,_e,se,ue,We,dt,ze):o.isDataTexture?v.texSubImage2D(v.TEXTURE_2D,oe,Se,Ne,_e,se,We,dt,ze.data):o.isCompressedTexture?v.compressedTexSubImage2D(v.TEXTURE_2D,oe,Se,Ne,ze.width,ze.height,We,ze.data):v.texSubImage2D(v.TEXTURE_2D,oe,Se,Ne,_e,se,We,dt,ze);re.pixelStorei(v.UNPACK_ROW_LENGTH,pt),re.pixelStorei(v.UNPACK_IMAGE_HEIGHT,Ge),re.pixelStorei(v.UNPACK_SKIP_PIXELS,Wt),re.pixelStorei(v.UNPACK_SKIP_ROWS,ut),re.pixelStorei(v.UNPACK_SKIP_IMAGES,mn),oe===0&&_.generateMipmaps===!0&&_.mipmapsAutoUpdate===!0&&v.generateMipmap(ge),re.unbindTexture()},this.initRenderTarget=function(o){Ae.get(o).__webglFramebuffer===void 0&&Pe.setupRenderTarget(o)},this.initTexture=function(o){o.isCubeTexture?Pe.setTextureCube(o,0):o.isData3DTexture?Pe.setTexture3D(o,0):o.isDataArrayTexture||o.isCompressedArrayTexture?Pe.setTexture2DArray(o,0):Pe.setTexture2D(o,0),re.unbindTexture()},this.resetState=function(){Q=0,G=0,j=null,re.reset(),le.reset()},typeof __THREE_DEVTOOLS__<"u"&&__THREE_DEVTOOLS__.dispatchEvent(new CustomEvent("observe",{detail:this}))}get coordinateSystem(){return ji}get outputColorSpace(){return this._outputColorSpace}set outputColorSpace(n){this._outputColorSpace=n;let t=this.getContext();t.drawingBufferColorSpace=et._getDrawingBufferColorSpace(n),t.unpackColorSpace=et._getUnpackColorSpace()}};export{Nr as ACESFilmicToneMapping,on as AddEquation,va as AddOperation,xd as AdditiveAnimationBlendMode,Si as AdditiveBlending,Ur as AgXToneMapping,vo as AlphaFormat,Or as AlwaysCompare,$a as AlwaysDepth,Td as AlwaysStencilFunc,Ad as AmbientLight,Rd as AnimationAction,bd as AnimationClip,Cd as AnimationLoader,Ld as AnimationMixer,Pd as AnimationObjectGroup,Dd as AnimationUtils,wd as ArcCurve,xo as ArrayCamera,Ud as ArrowHelper,Nd as AttachedBindMode,Id as Audio,yd as AudioAnalyser,Fd as AudioContext,Od as AudioListener,Bd as AudioLoader,Gd as AxesHelper,St as BackSide,Hd as BasicDepthPacking,Vd as BasicShadowMap,Wd as BatchedMesh,kd as BezierInterpolant,zd as Bone,Xd as BooleanKeyframeTrack,qd as Box2,Kd as Box3,Yd as Box3Helper,jn as BoxGeometry,Zd as BoxHelper,ba as BufferAttribute,Pr as BufferGeometry,$d as BufferGeometryLoader,_o as ByteType,Qd as Cache,Jd as Camera,jd as CameraHelper,eu as CanvasTexture,tu as CapsuleGeometry,nu as CatmullRomCurve3,Ir as CineonToneMapping,iu as CircleGeometry,kn as ClampToEdgeWrapping,ru as Clock,je as Color,au as ColorKeyframeTrack,et as ColorManagement,ou as Compatibility,su as CompressedArrayTexture,lu as CompressedCubeTexture,cu as CompressedTexture,fu as CompressedTextureLoader,du as ConeGeometry,wa as ConstantAlphaFactor,Na as ConstantColorFactor,uu as Controls,ei as CubeCamera,Br as CubeDepthTexture,Qt as CubeReflectionMapping,Xt as CubeRefractionMapping,xr as CubeTexture,pu as CubeTextureLoader,hu as CubicBezierCurve,mu as CubicBezierCurve3,_u as CubicInterpolant,_i as CullFaceBack,ja as CullFaceFront,gu as CullFaceFrontBack,Ja as CullFaceNone,vu as Curve,Su as CurvePath,eo as CustomBlending,Dr as CustomToneMapping,Eu as CylinderGeometry,Mu as Cylindrical,_a as Data3DTexture,Lr as DataArrayTexture,Ao as DataTexture,xu as DataTextureLoader,Tu as DataUtils,Au as DecrementStencilOp,Ru as DecrementWrapStencilOp,bu as DefaultLoadingManager,tn as DepthFormat,Gt as DepthStencilFormat,un as DepthTexture,Cu as DetachedBindMode,Lu as DirectionalLight,Pu as DirectionalLightHelper,Du as DiscreteInterpolant,wu as DodecahedronGeometry,yt as DoubleSide,Ba as DstAlphaFactor,Ga as DstColorFactor,Uu as DynamicCopyUsage,Nu as DynamicDrawUsage,Iu as DynamicReadUsage,yu as EdgesGeometry,Fu as EllipseCurve,co as EqualCompare,Ya as EqualDepth,Ou as EqualStencilFunc,vn as EquirectangularReflectionMapping,Sn as EquirectangularRefractionMapping,Bu as Euler,Mo as EventDispatcher,Yr as ExternalTexture,Gu as ExtrudeGeometry,Hu as FileLoader,Vu as Float16BufferAttribute,ui as Float32BufferAttribute,It as FloatType,Wu as Fog,ku as FogExp2,zu as FramebufferTexture,dn as FrontSide,Wr as Frustum,Lo as FrustumArray,Xu as GLBufferAttribute,qu as GLSL1,pi as GLSL3,lo as GreaterCompare,qa as GreaterDepth,Hr as GreaterEqualCompare,Ka as GreaterEqualDepth,Ku as GreaterEqualStencilFunc,Yu as GreaterStencilFunc,Zu as GridHelper,$u as Group,Qu as HTMLTexture,Ot as HalfFloatType,Ju as HemisphereLight,ju as HemisphereLightHelper,ep as IcosahedronGeometry,tp as ImageBitmapLoader,np as ImageLoader,ip as ImageUtils,rp as IncrementStencilOp,ap as IncrementWrapStencilOp,op as InstancedBufferAttribute,sp as InstancedBufferGeometry,lp as InstancedInterleavedBuffer,cp as InstancedMesh,fp as Int16BufferAttribute,dp as Int32BufferAttribute,up as Int8BufferAttribute,br as IntType,pp as InterleavedBuffer,hp as InterleavedBufferAttribute,mp as Interpolant,_p as InterpolateBezier,gp as InterpolateDiscrete,vp as InterpolateLinear,Sp as InterpolateSmooth,Ep as InterpolationSamplingMode,Mp as InterpolationSamplingType,xp as InvertStencilOp,Tp as KeepStencilOp,Ap as KeyframeTrack,Rp as LOD,bp as LatheGeometry,Ta as Layers,fo as LessCompare,Za as LessDepth,Vr as LessEqualCompare,mi as LessEqualDepth,Cp as LessEqualStencilFunc,Lp as LessStencilFunc,Pp as Light,Dp as LightProbe,wp as LightShadow,Up as Line,Np as Line3,Ip as LineBasicMaterial,yp as LineCurve,Fp as LineCurve3,Op as LineDashedMaterial,Bp as LineLoop,Gp as LineSegments,Lt as LinearFilter,Hp as LinearInterpolant,Vp as LinearMipMapLinearFilter,Wp as LinearMipMapNearestFilter,fn as LinearMipmapLinearFilter,oo as LinearMipmapNearestFilter,Tr as LinearSRGBColorSpace,Fr as LinearToneMapping,Gr as LinearTransfer,kp as Loader,zp as LoaderUtils,Xp as LoadingManager,qp as LoopOnce,Kp as LoopPingPong,Yp as LoopRepeat,Zp as MOUSE,$p as Material,Qp as MaterialBlending,Jp as MaterialLoader,jp as MathUtils,eh as Matrix2,Oe as Matrix3,Jt as Matrix4,io as MaxEquation,zt as Mesh,th as MeshBasicMaterial,Aa as MeshDepthMaterial,Ra as MeshDistanceMaterial,nh as MeshLambertMaterial,ih as MeshMatcapMaterial,rh as MeshNormalMaterial,ah as MeshPhongMaterial,oh as MeshPhysicalMaterial,sh as MeshStandardMaterial,lh as MeshToonMaterial,no as MinEquation,ro as MirroredRepeatWrapping,Sa as MixOperation,gi as MultiplyBlending,Ea as MultiplyOperation,At as NearestFilter,ch as NearestMipMapLinearFilter,fh as NearestMipMapNearestFilter,Ei as NearestMipmapLinearFilter,Dn as NearestMipmapNearestFilter,wr as NeutralToneMapping,uo as NeverCompare,Qa as NeverDepth,dh as NeverStencilFunc,Yt as NoBlending,Kt as NoColorSpace,uh as NoNormalPacking,Ft as NoToneMapping,ph as NormalAnimationBlendMode,Mn as NormalBlending,hh as NormalGAPacking,mh as NormalRGPacking,so as NotEqualCompare,Xa as NotEqualDepth,_h as NotEqualStencilFunc,gh as NumberKeyframeTrack,vh as Object3D,Sh as ObjectLoader,xa as ObjectSpaceNormalMap,Eh as OctahedronGeometry,ka as OneFactor,Da as OneMinusConstantAlphaFactor,Ua as OneMinusConstantColorFactor,Ia as OneMinusDstAlphaFactor,ya as OneMinusDstColorFactor,Fa as OneMinusSrcAlphaFactor,Oa as OneMinusSrcColorFactor,ma as OrthographicCamera,En as PCFShadowMap,Ca as PCFSoftShadowMap,Rn as PMREMGenerator,Mh as Path,yn as PerspectiveCamera,da as Plane,Ar as PlaneGeometry,xh as PlaneHelper,Th as PointLight,Ah as PointLightHelper,Rh as Points,bh as PointsMaterial,Ch as PolarGridHelper,Lh as PolyhedronGeometry,Ph as PositionalAudio,Dh as PropertyBinding,wh as PropertyMixer,Uh as QuadraticBezierCurve,Nh as QuadraticBezierCurve3,Ih as Quaternion,yh as QuaternionKeyframeTrack,Fh as QuaternionLinearInterpolant,Pi as R11_EAC_Format,Wn as RED_GREEN_RGTC2_Format,Zi as RED_RGTC1_Format,Co as REVISION,Vn as RG11_EAC_Format,Oh as RGBADepthPacking,Ht as RGBAFormat,Kr as RGBAIntegerFormat,ki as RGBA_ASTC_10x10_Format,Hi as RGBA_ASTC_10x5_Format,Vi as RGBA_ASTC_10x6_Format,Wi as RGBA_ASTC_10x8_Format,zi as RGBA_ASTC_12x10_Format,Xi as RGBA_ASTC_12x12_Format,Ui as RGBA_ASTC_4x4_Format,Ni as RGBA_ASTC_5x4_Format,Ii as RGBA_ASTC_5x5_Format,yi as RGBA_ASTC_6x5_Format,Fi as RGBA_ASTC_6x6_Format,Oi as RGBA_ASTC_8x5_Format,Bi as RGBA_ASTC_8x6_Format,Gi as RGBA_ASTC_8x8_Format,qi as RGBA_BPTC_Format,Li as RGBA_ETC2_EAC_Format,Ri as RGBA_PVRTC_2BPPV1_Format,Ai as RGBA_PVRTC_4BPPV1_Format,Un as RGBA_S3TC_DXT1_Format,Nn as RGBA_S3TC_DXT3_Format,In as RGBA_S3TC_DXT5_Format,Bh as RGBDepthPacking,So as RGBFormat,Gh as RGBIntegerFormat,Ki as RGB_BPTC_SIGNED_Format,Yi as RGB_BPTC_UNSIGNED_Format,bi as RGB_ETC1_Format,Ci as RGB_ETC2_Format,Ti as RGB_PVRTC_2BPPV1_Format,xi as RGB_PVRTC_4BPPV1_Format,wn as RGB_S3TC_DXT1_Format,Hh as RGDepthPacking,en as RGFormat,qr as RGIntegerFormat,ha as RawShaderMaterial,Vh as Ray,Wh as Raycaster,kh as RectAreaLight,Eo as RedFormat,Xr as RedIntegerFormat,yr as ReinhardToneMapping,zh as RenderObjectRefreshType,Xh as RenderTarget,qh as RenderTarget3D,ao as RepeatWrapping,Kh as ReplaceStencilOp,La as ReverseSubtractEquation,Yh as RingGeometry,Di as SIGNED_R11_EAC_Format,Qi as SIGNED_RED_GREEN_RGTC2_Format,$i as SIGNED_RED_RGTC1_Format,wi as SIGNED_RG11_EAC_Format,bo as SRGBColorSpace,Xe as SRGBTransfer,Zh as Scene,Ue as ShaderChunk,wt as ShaderLib,$t as ShaderMaterial,$h as ShadowMaterial,Qh as Shape,Jh as ShapeGeometry,jh as ShapePath,em as ShapeUtils,go as ShortType,tm as Skeleton,nm as SkeletonHelper,im as SkinnedMesh,rm as Source,am as Sphere,om as SphereGeometry,sm as Spherical,lm as SphericalHarmonics3,cm as SplineCurve,fm as SpotLight,dm as SpotLightHelper,um as Sprite,pm as SpriteMaterial,Va as SrcAlphaFactor,Ha as SrcAlphaSaturateFactor,Wa as SrcColorFactor,hm as StaticCopyUsage,mm as StaticDrawUsage,_m as StaticReadUsage,gm as StereoCamera,vm as StreamCopyUsage,Sm as StreamDrawUsage,Em as StreamReadUsage,Mm as StringKeyframeTrack,Pa as SubtractEquation,vi as SubtractiveBlending,xm as TOUCH,hi as TangentSpaceNormalMap,Tm as TetrahedronGeometry,ga as Texture,Am as TextureLoader,Rm as TextureSource,bm as TextureUtils,Cm as Timer,Lm as TimestampQuery,Pm as TorusGeometry,Dm as TorusKnotGeometry,wm as Triangle,Um as TriangleFanDrawMode,Nm as TriangleStripDrawMode,Im as TrianglesDrawMode,ym as TubeGeometry,Fm as UVMapping,pa as Uint16BufferAttribute,ua as Uint32BufferAttribute,Om as Uint8BufferAttribute,Bm as Uint8ClampedBufferAttribute,Gm as Uniform,Hm as UniformsGroup,de as UniformsLib,Ma as UniformsUtils,Ut as UnsignedByteType,mo as UnsignedInt101111Type,jt as UnsignedInt248Type,ho as UnsignedInt5999Type,qt as UnsignedIntType,kr as UnsignedShort4444Type,zr as UnsignedShort5551Type,xn as UnsignedShortType,ln as VSMShadowMap,gt as Vector2,ke as Vector3,_t as Vector4,Vm as VectorKeyframeTrack,Wm as VideoFrameTexture,km as VideoTexture,zm as WebGL3DRenderTarget,Xm as WebGLArrayRenderTarget,ji as WebGLCoordinateSystem,pn as WebGLCubeRenderTarget,Nt as WebGLRenderTarget,Mr as WebGLRenderer,dd as WebGLUtils,qm as WebGPUCoordinateSystem,Fn as WebXRController,Km as WireframeGeometry,Ym as WrapAroundEnding,Zm as ZeroCurvatureEnding,za as ZeroFactor,$m as ZeroSlopeEnding,Qm as ZeroStencilOp,Ro as createCanvasElement,Je as error,Jm as getConsoleFunction,Ji as log,jm as setConsoleFunction,Ve as warn,Cr as warnOnce};
/*! Bundled license information:

three/build/three.module.js:
  (**
   * @license
   * Copyright 2010-2026 Three.js Authors
   * SPDX-License-Identifier: MIT
   *)
*/
//# sourceMappingURL=three.mjs.map