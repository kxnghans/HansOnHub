var th="187";var nh=0,bo=1,ih=2;var ir=1,sh=2,vs=3,_i=0,cn=1,hn=2,Gi=0,Cn=1,qn=2,wo=3,To=4,rh=5;var ys=100,ah=101,oh=102,lh=103,ch=104,hh=200,uh=201,dh=202,fh=203,ph=204,mh=205,gh=206,_h=207,xh=208,vh=209,yh=210,Sh=211,Mh=212,bh=213,wh=214,Th=0,Eh=1,Ah=2,Eo=3,Rh=4,Ch=5,Ph=6,Ih=7,Lh=0,Nh=1,Dh=2,Zn=0,Ao=1,Ro=2,Co=3,Po=4,Io=5,Lo=6,No=7;var sr=301,Ss=302,sa=303,ra=304,Uh=1000,aa=1001,Fh=1002,xi=1003,Oh=1004;var rr=1005;var Pn=1006,oa=1007;var vi=1008;var zn=1009,Bh=1010,zh=1011,ar=1012,Do=1013,yi=1014,ai=1015,Yn=1016,Uo=1017,Fo=1018,ki=1020,Gh=35902,kh=35899,Hh=1021,Wh=1022,oi=1023,Ms=1026,Si=1027,Vh=1028,Oo=1029,Hi=1030,Bo=1031;var zo=1033,la=33776,ca=33777,ha=33778,ua=33779,Go=35840,ko=35841,Ho=35842,Wo=35843,Vo=36196,Xo=37492,qo=37496,Zo=37488,Yo=37489,da=37490,Jo=37491,$o=37808,Ko=37809,Qo=37810,jo=37811,el=37812,tl=37813,nl=37814,il=37815,sl=37816,rl=37817,al=37818,ol=37819,ll=37820,cl=37821,hl=36492,ul=36494,dl=36495,fl=36283,pl=36284,fa=36285,ml=36286;var gl=0,Xh=1,Wi="",bs="srgb",_l="srgb-linear",xl="linear",At="srgb";var qh=512,Zh=513,Yh=514,vl=515,Jh=516,$h=517,yl=518,Sl=519;var Ml="300 es",bl=2000;function pd(e){for(let t=e.length-1;t>=0;--t)if(e[t]>=65535)return!0;return!1}function md(e){return ArrayBuffer.isView(e)&&!(e instanceof DataView)}function js(e){return document.createElementNS("http://www.w3.org/1999/xhtml",e)}function Kh(){let e=js("canvas");return e.style.display="block",e}var Sc={},gs=null;function wl(...e){let t="THREE."+e.shift();if(gs)gs("log",t,...e);else console.log(t,...e)}function Qh(e){let t=e[0];if(typeof t==="string"&&t.startsWith("TSL:")){let n=e[1];if(n&&n.isStackTrace)e[0]+=" "+n.getLocation();else e[1]='Stack trace not available. Enable "THREE.Node.captureStackTrace" to capture stack traces.'}return e}function Je(...e){e=Qh(e);let t="THREE."+e.shift();if(gs)gs("warn",t,...e);else{let n=e[0];if(n&&n.isStackTrace)console.warn(n.getError(t));else console.warn(t,...e)}}function Ke(...e){e=Qh(e);let t="THREE."+e.shift();if(gs)gs("error",t,...e);else{let n=e[0];if(n&&n.isStackTrace)console.error(n.getError(t));else console.error(t,...e)}}function Oi(...e){let t=e.join(" ");if(t in Sc)return;Sc[t]=!0,Je(...e)}function jh(e,t,n){return new Promise(function(i,s){function r(){switch(e.clientWaitSync(t,e.SYNC_FLUSH_COMMANDS_BIT,0)){case e.WAIT_FAILED:s();break;case e.TIMEOUT_EXPIRED:setTimeout(r,n);break;default:i()}}setTimeout(r,n)})}var eu={[0]:0,[2]:6,[4]:4,[3]:5,[1]:1,[6]:2,[7]:7,[5]:3};class li{addEventListener(e,t){if(this._listeners===void 0)this._listeners={};let n=this._listeners;if(n[e]===void 0)n[e]=[];if(n[e].indexOf(t)===-1)n[e].push(t)}hasEventListener(e,t){let n=this._listeners;if(n===void 0)return!1;return n[e]!==void 0&&n[e].indexOf(t)!==-1}removeEventListener(e,t){let n=this._listeners;if(n===void 0)return;let i=n[e];if(i!==void 0){let s=i.indexOf(t);if(s!==-1)i.splice(s,1)}}dispatchEvent(e){let t=this._listeners;if(t===void 0)return;let n=t[e.type];if(n!==void 0){e.target=this;let i=n.slice(0);for(let s=0,r=i.length;s<r;s++)i[s].call(this,e);e.target=null}}}var on=["00","01","02","03","04","05","06","07","08","09","0a","0b","0c","0d","0e","0f","10","11","12","13","14","15","16","17","18","19","1a","1b","1c","1d","1e","1f","20","21","22","23","24","25","26","27","28","29","2a","2b","2c","2d","2e","2f","30","31","32","33","34","35","36","37","38","39","3a","3b","3c","3d","3e","3f","40","41","42","43","44","45","46","47","48","49","4a","4b","4c","4d","4e","4f","50","51","52","53","54","55","56","57","58","59","5a","5b","5c","5d","5e","5f","60","61","62","63","64","65","66","67","68","69","6a","6b","6c","6d","6e","6f","70","71","72","73","74","75","76","77","78","79","7a","7b","7c","7d","7e","7f","80","81","82","83","84","85","86","87","88","89","8a","8b","8c","8d","8e","8f","90","91","92","93","94","95","96","97","98","99","9a","9b","9c","9d","9e","9f","a0","a1","a2","a3","a4","a5","a6","a7","a8","a9","aa","ab","ac","ad","ae","af","b0","b1","b2","b3","b4","b5","b6","b7","b8","b9","ba","bb","bc","bd","be","bf","c0","c1","c2","c3","c4","c5","c6","c7","c8","c9","ca","cb","cc","cd","ce","cf","d0","d1","d2","d3","d4","d5","d6","d7","d8","d9","da","db","dc","dd","de","df","e0","e1","e2","e3","e4","e5","e6","e7","e8","e9","ea","eb","ec","ed","ee","ef","f0","f1","f2","f3","f4","f5","f6","f7","f8","f9","fa","fb","fc","fd","fe","ff"],Mc=1234567,Js=Math.PI/180,_s=180/Math.PI;function Vi(){let e=Math.random()*4294967295|0,t=Math.random()*4294967295|0,n=Math.random()*4294967295|0,i=Math.random()*4294967295|0;return(on[e&255]+on[e>>8&255]+on[e>>16&255]+on[e>>24&255]+"-"+on[t&255]+on[t>>8&255]+"-"+on[t>>16&15|64]+on[t>>24&255]+"-"+on[n&63|128]+on[n>>8&255]+"-"+on[n>>16&255]+on[n>>24&255]+on[i&255]+on[i>>8&255]+on[i>>16&255]+on[i>>24&255]).toLowerCase()}function dt(e,t,n){return Math.max(t,Math.min(n,e))}function Tl(e,t){return(e%t+t)%t}function gd(e,t,n,i,s){return i+(e-t)*(s-i)/(n-t)}function _d(e,t,n){if(e!==t)return(n-e)/(t-e);else return 0}function $s(e,t,n){return(1-n)*e+n*t}function xd(e,t,n,i){return $s(e,t,1-Math.exp(-n*i))}function vd(e,t=1){return t-Math.abs(Tl(e,t*2)-t)}function yd(e,t,n){if(e<=t)return 0;if(e>=n)return 1;return e=(e-t)/(n-t),e*e*(3-2*e)}function Sd(e,t,n){if(e<=t)return 0;if(e>=n)return 1;return e=(e-t)/(n-t),e*e*e*(e*(e*6-15)+10)}function Md(e,t){return e+Math.floor(Math.random()*(t-e+1))}function bd(e,t){return e+Math.random()*(t-e)}function wd(e){return e*(0.5-Math.random())}function Td(e){if(e!==void 0)Mc=e;let t=Mc+=1831565813;return t=Math.imul(t^t>>>15,t|1),t^=t+Math.imul(t^t>>>7,t|61),((t^t>>>14)>>>0)/4294967296}function Ed(e){return e*Js}function Ad(e){return e*_s}function Rd(e){return e>0&&Number.isInteger(e)&&2**Math.round(Math.log2(e))===e}function Cd(e){return Math.pow(2,Math.ceil(Math.log(e)/Math.LN2))}function El(e){return Math.pow(2,Math.floor(Math.log(e)/Math.LN2))}function Pd(e,t,n,i,s){let{cos:r,sin:a}=Math,o=r(n/2),l=a(n/2),c=r((t+i)/2),h=a((t+i)/2),d=r((t-i)/2),u=a((t-i)/2),f=r((i-t)/2),_=a((i-t)/2);switch(s){case"XYX":e.set(o*h,l*d,l*u,o*c);break;case"YZY":e.set(l*u,o*h,l*d,o*c);break;case"ZXZ":e.set(l*d,l*u,o*h,o*c);break;case"XZX":e.set(o*h,l*_,l*f,o*c);break;case"YXY":e.set(l*f,o*h,l*_,o*c);break;case"ZYZ":e.set(l*_,l*f,o*h,o*c);break;default:Je("MathUtils: .setQuaternionFromProperEuler() encountered an unknown order: "+s)}}function Al(e){switch(e.constructor){case Uint32Array:return 4294967295;case Uint16Array:return 65535;case Uint8Array:case Uint8ClampedArray:return 255;case Int32Array:return 2147483647;case Int16Array:return 32767;case Int8Array:return 127;default:return}}function tu(e,t){if(t.constructor===Float32Array)return e;let n=Al(t);if(n===void 0)throw Error("THREE.MathUtils: Invalid component type.");return Math.max(e/n,-1)}function nu(e,t){if(t.constructor===Float32Array)return e;let n=Al(t);if(n===void 0)throw Error("THREE.MathUtils: Invalid component type.");return Math.round(e*n)}var nt={DEG2RAD:Js,RAD2DEG:_s,generateUUID:Vi,clamp:dt,euclideanModulo:Tl,mapLinear:gd,inverseLerp:_d,lerp:$s,damp:xd,pingpong:vd,smoothstep:yd,smootherstep:Sd,randInt:Md,randFloat:bd,randFloatSpread:wd,seededRandom:Td,degToRad:Ed,radToDeg:Ad,isPowerOfTwo:Rd,ceilPowerOfTwo:Cd,floorPowerOfTwo:El,setQuaternionFromProperEuler:Pd,normalize:nu,denormalize:tu};class ve{static{this.prototype.isVector2=!0}constructor(e=0,t=0){this.x=e,this.y=t}get width(){return this.x}set width(e){this.x=e}get height(){return this.y}set height(e){this.y=e}set(e,t){return this.x=e,this.y=t,this}setScalar(e){return this.x=e,this.y=e,this}setX(e){return this.x=e,this}setY(e){return this.y=e,this}setComponent(e,t){switch(e){case 0:this.x=t;break;case 1:this.y=t;break;default:throw Error("THREE.Vector2: index is out of range: "+e)}return this}getComponent(e){switch(e){case 0:return this.x;case 1:return this.y;default:throw Error("THREE.Vector2: index is out of range: "+e)}}clone(){return new this.constructor(this.x,this.y)}copy(e){return this.x=e.x,this.y=e.y,this}add(e){return this.x+=e.x,this.y+=e.y,this}addScalar(e){return this.x+=e,this.y+=e,this}addVectors(e,t){return this.x=e.x+t.x,this.y=e.y+t.y,this}addScaledVector(e,t){return this.x+=e.x*t,this.y+=e.y*t,this}sub(e){return this.x-=e.x,this.y-=e.y,this}subScalar(e){return this.x-=e,this.y-=e,this}subVectors(e,t){return this.x=e.x-t.x,this.y=e.y-t.y,this}multiply(e){return this.x*=e.x,this.y*=e.y,this}multiplyScalar(e){return this.x*=e,this.y*=e,this}divide(e){return this.x/=e.x,this.y/=e.y,this}divideScalar(e){return this.multiplyScalar(1/e)}applyMatrix3(e){let t=this.x,n=this.y,i=e.elements;return this.x=i[0]*t+i[3]*n+i[6],this.y=i[1]*t+i[4]*n+i[7],this}min(e){return this.x=Math.min(this.x,e.x),this.y=Math.min(this.y,e.y),this}max(e){return this.x=Math.max(this.x,e.x),this.y=Math.max(this.y,e.y),this}clamp(e,t){return this.x=dt(this.x,e.x,t.x),this.y=dt(this.y,e.y,t.y),this}clampScalar(e,t){return this.x=dt(this.x,e,t),this.y=dt(this.y,e,t),this}clampLength(e,t){let n=this.length();return this.divideScalar(n||1).multiplyScalar(dt(n,e,t))}floor(){return this.x=Math.floor(this.x),this.y=Math.floor(this.y),this}ceil(){return this.x=Math.ceil(this.x),this.y=Math.ceil(this.y),this}round(){return this.x=Math.round(this.x),this.y=Math.round(this.y),this}roundToZero(){return this.x=Math.trunc(this.x),this.y=Math.trunc(this.y),this}negate(){return this.x=-this.x,this.y=-this.y,this}dot(e){return this.x*e.x+this.y*e.y}cross(e){return this.x*e.y-this.y*e.x}lengthSq(){return this.x*this.x+this.y*this.y}length(){return Math.sqrt(this.x*this.x+this.y*this.y)}manhattanLength(){return Math.abs(this.x)+Math.abs(this.y)}normalize(){return this.divideScalar(this.length()||1)}angle(){return Math.atan2(-this.y,-this.x)+Math.PI}angleTo(e){let t=Math.sqrt(this.lengthSq()*e.lengthSq());if(t===0)return Math.PI/2;let n=this.dot(e)/t;return Math.acos(dt(n,-1,1))}distanceTo(e){return Math.sqrt(this.distanceToSquared(e))}distanceToSquared(e){let t=this.x-e.x,n=this.y-e.y;return t*t+n*n}manhattanDistanceTo(e){return Math.abs(this.x-e.x)+Math.abs(this.y-e.y)}setLength(e){return this.normalize().multiplyScalar(e)}lerp(e,t){return this.x+=(e.x-this.x)*t,this.y+=(e.y-this.y)*t,this}lerpVectors(e,t,n){return this.x=e.x+(t.x-e.x)*n,this.y=e.y+(t.y-e.y)*n,this}equals(e){return e.x===this.x&&e.y===this.y}fromArray(e,t=0){return this.x=e[t],this.y=e[t+1],this}toArray(e=[],t=0){return e[t]=this.x,e[t+1]=this.y,e}fromBufferAttribute(e,t){return this.x=e.getX(t),this.y=e.getY(t),this}rotateAround(e,t){let n=Math.cos(t),i=Math.sin(t),s=this.x-e.x,r=this.y-e.y;return this.x=s*n-r*i+e.x,this.y=s*i+r*n+e.y,this}random(){return this.x=Math.random(),this.y=Math.random(),this}*[Symbol.iterator](){yield this.x,yield this.y}}class ci{constructor(e=0,t=0,n=0,i=1){this.isQuaternion=!0,this._x=e,this._y=t,this._z=n,this._w=i}static slerpFlat(e,t,n,i,s,r,a){let o=n[i+0],l=n[i+1],c=n[i+2],h=n[i+3],d=s[r+0],u=s[r+1],f=s[r+2],_=s[r+3];if(h!==_||o!==d||l!==u||c!==f){let S=o*d+l*u+c*f+h*_;if(S<0)d=-d,u=-u,f=-f,_=-_,S=-S;let p=1-a;if(S<0.9995){let m=Math.acos(S),b=Math.sin(m);p=Math.sin(p*m)/b,a=Math.sin(a*m)/b,o=o*p+d*a,l=l*p+u*a,c=c*p+f*a,h=h*p+_*a}else{o=o*p+d*a,l=l*p+u*a,c=c*p+f*a,h=h*p+_*a;let m=1/Math.sqrt(o*o+l*l+c*c+h*h);o*=m,l*=m,c*=m,h*=m}}e[t]=o,e[t+1]=l,e[t+2]=c,e[t+3]=h}static multiplyQuaternionsFlat(e,t,n,i,s,r){let a=n[i],o=n[i+1],l=n[i+2],c=n[i+3],h=s[r],d=s[r+1],u=s[r+2],f=s[r+3];return e[t]=a*f+c*h+o*u-l*d,e[t+1]=o*f+c*d+l*h-a*u,e[t+2]=l*f+c*u+a*d-o*h,e[t+3]=c*f-a*h-o*d-l*u,e}get x(){return this._x}set x(e){this._x=e,this._onChangeCallback()}get y(){return this._y}set y(e){this._y=e,this._onChangeCallback()}get z(){return this._z}set z(e){this._z=e,this._onChangeCallback()}get w(){return this._w}set w(e){this._w=e,this._onChangeCallback()}set(e,t,n,i){return this._x=e,this._y=t,this._z=n,this._w=i,this._onChangeCallback(),this}clone(){return new this.constructor(this._x,this._y,this._z,this._w)}copy(e){return this._x=e.x,this._y=e.y,this._z=e.z,this._w=e.w,this._onChangeCallback(),this}setFromEuler(e,t=!0){let{_x:n,_y:i,_z:s,_order:r}=e,{cos:a,sin:o}=Math,l=a(n/2),c=a(i/2),h=a(s/2),d=o(n/2),u=o(i/2),f=o(s/2);switch(r){case"XYZ":this._x=d*c*h+l*u*f,this._y=l*u*h-d*c*f,this._z=l*c*f+d*u*h,this._w=l*c*h-d*u*f;break;case"YXZ":this._x=d*c*h+l*u*f,this._y=l*u*h-d*c*f,this._z=l*c*f-d*u*h,this._w=l*c*h+d*u*f;break;case"ZXY":this._x=d*c*h-l*u*f,this._y=l*u*h+d*c*f,this._z=l*c*f+d*u*h,this._w=l*c*h-d*u*f;break;case"ZYX":this._x=d*c*h-l*u*f,this._y=l*u*h+d*c*f,this._z=l*c*f-d*u*h,this._w=l*c*h+d*u*f;break;case"YZX":this._x=d*c*h+l*u*f,this._y=l*u*h+d*c*f,this._z=l*c*f-d*u*h,this._w=l*c*h-d*u*f;break;case"XZY":this._x=d*c*h-l*u*f,this._y=l*u*h-d*c*f,this._z=l*c*f+d*u*h,this._w=l*c*h+d*u*f;break;default:Je("Quaternion: .setFromEuler() encountered an unknown order: "+r)}if(t===!0)this._onChangeCallback();return this}setFromAxisAngle(e,t){let n=t/2,i=Math.sin(n);return this._x=e.x*i,this._y=e.y*i,this._z=e.z*i,this._w=Math.cos(n),this._onChangeCallback(),this}setFromRotationMatrix(e){let t=e.elements,n=t[0],i=t[4],s=t[8],r=t[1],a=t[5],o=t[9],l=t[2],c=t[6],h=t[10],d=n+a+h;if(d>0){let u=0.5/Math.sqrt(d+1);this._w=0.25/u,this._x=(c-o)*u,this._y=(s-l)*u,this._z=(r-i)*u}else if(n>a&&n>h){let u=2*Math.sqrt(1+n-a-h);this._w=(c-o)/u,this._x=0.25*u,this._y=(i+r)/u,this._z=(s+l)/u}else if(a>h){let u=2*Math.sqrt(1+a-n-h);this._w=(s-l)/u,this._x=(i+r)/u,this._y=0.25*u,this._z=(o+c)/u}else{let u=2*Math.sqrt(1+h-n-a);this._w=(r-i)/u,this._x=(s+l)/u,this._y=(o+c)/u,this._z=0.25*u}return this._onChangeCallback(),this}setFromUnitVectors(e,t){let n=e.dot(t)+1;if(n<0.00000001)if(n=0,Math.abs(e.x)>Math.abs(e.z))this._x=-e.y,this._y=e.x,this._z=0,this._w=n;else this._x=0,this._y=-e.z,this._z=e.y,this._w=n;else this._x=e.y*t.z-e.z*t.y,this._y=e.z*t.x-e.x*t.z,this._z=e.x*t.y-e.y*t.x,this._w=n;return this.normalize()}angleTo(e){return 2*Math.acos(Math.abs(dt(this.dot(e),-1,1)))}rotateTowards(e,t){let n=this.angleTo(e);if(n===0)return this;let i=Math.min(1,t/n);return this.slerp(e,i),this}identity(){return this.set(0,0,0,1)}invert(){return this.conjugate()}conjugate(){return this._x*=-1,this._y*=-1,this._z*=-1,this._onChangeCallback(),this}dot(e){return this._x*e._x+this._y*e._y+this._z*e._z+this._w*e._w}lengthSq(){return this._x*this._x+this._y*this._y+this._z*this._z+this._w*this._w}length(){return Math.sqrt(this._x*this._x+this._y*this._y+this._z*this._z+this._w*this._w)}normalize(){let e=this.length();if(e===0)this._x=0,this._y=0,this._z=0,this._w=1;else e=1/e,this._x=this._x*e,this._y=this._y*e,this._z=this._z*e,this._w=this._w*e;return this._onChangeCallback(),this}multiply(e){return this.multiplyQuaternions(this,e)}premultiply(e){return this.multiplyQuaternions(e,this)}multiplyQuaternions(e,t){let{_x:n,_y:i,_z:s,_w:r}=e,{_x:a,_y:o,_z:l,_w:c}=t;return this._x=n*c+r*a+i*l-s*o,this._y=i*c+r*o+s*a-n*l,this._z=s*c+r*l+n*o-i*a,this._w=r*c-n*a-i*o-s*l,this._onChangeCallback(),this}slerp(e,t){let{_x:n,_y:i,_z:s,_w:r}=e,a=this.dot(e);if(a<0)n=-n,i=-i,s=-s,r=-r,a=-a;let o=1-t;if(a<0.9995){let l=Math.acos(a),c=Math.sin(l);o=Math.sin(o*l)/c,t=Math.sin(t*l)/c,this._x=this._x*o+n*t,this._y=this._y*o+i*t,this._z=this._z*o+s*t,this._w=this._w*o+r*t,this._onChangeCallback()}else this._x=this._x*o+n*t,this._y=this._y*o+i*t,this._z=this._z*o+s*t,this._w=this._w*o+r*t,this.normalize();return this}slerpQuaternions(e,t,n){return this.copy(e).slerp(t,n)}random(){let e=2*Math.PI*Math.random(),t=2*Math.PI*Math.random(),n=Math.random(),i=Math.sqrt(1-n),s=Math.sqrt(n);return this.set(i*Math.sin(e),i*Math.cos(e),s*Math.sin(t),s*Math.cos(t))}equals(e){return e._x===this._x&&e._y===this._y&&e._z===this._z&&e._w===this._w}fromArray(e,t=0){return this._x=e[t],this._y=e[t+1],this._z=e[t+2],this._w=e[t+3],this._onChangeCallback(),this}toArray(e=[],t=0){return e[t]=this._x,e[t+1]=this._y,e[t+2]=this._z,e[t+3]=this._w,e}fromBufferAttribute(e,t){return this._x=e.getX(t),this._y=e.getY(t),this._z=e.getZ(t),this._w=e.getW(t),this._onChangeCallback(),this}toJSON(){return this.toArray()}_onChange(e){return this._onChangeCallback=e,this}_onChangeCallback(){}*[Symbol.iterator](){yield this._x,yield this._y,yield this._z,yield this._w}}class C{static{this.prototype.isVector3=!0}constructor(e=0,t=0,n=0){this.x=e,this.y=t,this.z=n}set(e,t,n){if(n===void 0)n=this.z;return this.x=e,this.y=t,this.z=n,this}setScalar(e){return this.x=e,this.y=e,this.z=e,this}setX(e){return this.x=e,this}setY(e){return this.y=e,this}setZ(e){return this.z=e,this}setComponent(e,t){switch(e){case 0:this.x=t;break;case 1:this.y=t;break;case 2:this.z=t;break;default:throw Error("THREE.Vector3: index is out of range: "+e)}return this}getComponent(e){switch(e){case 0:return this.x;case 1:return this.y;case 2:return this.z;default:throw Error("THREE.Vector3: index is out of range: "+e)}}clone(){return new this.constructor(this.x,this.y,this.z)}copy(e){return this.x=e.x,this.y=e.y,this.z=e.z,this}add(e){return this.x+=e.x,this.y+=e.y,this.z+=e.z,this}addScalar(e){return this.x+=e,this.y+=e,this.z+=e,this}addVectors(e,t){return this.x=e.x+t.x,this.y=e.y+t.y,this.z=e.z+t.z,this}addScaledVector(e,t){return this.x+=e.x*t,this.y+=e.y*t,this.z+=e.z*t,this}sub(e){return this.x-=e.x,this.y-=e.y,this.z-=e.z,this}subScalar(e){return this.x-=e,this.y-=e,this.z-=e,this}subVectors(e,t){return this.x=e.x-t.x,this.y=e.y-t.y,this.z=e.z-t.z,this}multiply(e){return this.x*=e.x,this.y*=e.y,this.z*=e.z,this}multiplyScalar(e){return this.x*=e,this.y*=e,this.z*=e,this}multiplyVectors(e,t){return this.x=e.x*t.x,this.y=e.y*t.y,this.z=e.z*t.z,this}applyEuler(e){return this.applyQuaternion(bc.setFromEuler(e))}applyAxisAngle(e,t){return this.applyQuaternion(bc.setFromAxisAngle(e,t))}applyMatrix3(e){let t=this.x,n=this.y,i=this.z,s=e.elements;return this.x=s[0]*t+s[3]*n+s[6]*i,this.y=s[1]*t+s[4]*n+s[7]*i,this.z=s[2]*t+s[5]*n+s[8]*i,this}applyNormalMatrix(e){return this.applyMatrix3(e).normalize()}applyMatrix4(e){let t=this.x,n=this.y,i=this.z,s=e.elements,r=1/(s[3]*t+s[7]*n+s[11]*i+s[15]);return this.x=(s[0]*t+s[4]*n+s[8]*i+s[12])*r,this.y=(s[1]*t+s[5]*n+s[9]*i+s[13])*r,this.z=(s[2]*t+s[6]*n+s[10]*i+s[14])*r,this}applyQuaternion(e){let t=this.x,n=this.y,i=this.z,{x:s,y:r,z:a,w:o}=e,l=2*(r*i-a*n),c=2*(a*t-s*i),h=2*(s*n-r*t);return this.x=t+o*l+r*h-a*c,this.y=n+o*c+a*l-s*h,this.z=i+o*h+s*c-r*l,this}project(e){return this.applyMatrix4(e.matrixWorldInverse).applyMatrix4(e.projectionMatrix)}unproject(e){return this.applyMatrix4(e.projectionMatrixInverse).applyMatrix4(e.matrixWorld)}transformDirection(e){let t=this.x,n=this.y,i=this.z,s=e.elements;return this.x=s[0]*t+s[4]*n+s[8]*i,this.y=s[1]*t+s[5]*n+s[9]*i,this.z=s[2]*t+s[6]*n+s[10]*i,this.normalize()}divide(e){return this.x/=e.x,this.y/=e.y,this.z/=e.z,this}divideScalar(e){return this.multiplyScalar(1/e)}min(e){return this.x=Math.min(this.x,e.x),this.y=Math.min(this.y,e.y),this.z=Math.min(this.z,e.z),this}max(e){return this.x=Math.max(this.x,e.x),this.y=Math.max(this.y,e.y),this.z=Math.max(this.z,e.z),this}clamp(e,t){return this.x=dt(this.x,e.x,t.x),this.y=dt(this.y,e.y,t.y),this.z=dt(this.z,e.z,t.z),this}clampScalar(e,t){return this.x=dt(this.x,e,t),this.y=dt(this.y,e,t),this.z=dt(this.z,e,t),this}clampLength(e,t){let n=this.length();return this.divideScalar(n||1).multiplyScalar(dt(n,e,t))}floor(){return this.x=Math.floor(this.x),this.y=Math.floor(this.y),this.z=Math.floor(this.z),this}ceil(){return this.x=Math.ceil(this.x),this.y=Math.ceil(this.y),this.z=Math.ceil(this.z),this}round(){return this.x=Math.round(this.x),this.y=Math.round(this.y),this.z=Math.round(this.z),this}roundToZero(){return this.x=Math.trunc(this.x),this.y=Math.trunc(this.y),this.z=Math.trunc(this.z),this}negate(){return this.x=-this.x,this.y=-this.y,this.z=-this.z,this}dot(e){return this.x*e.x+this.y*e.y+this.z*e.z}lengthSq(){return this.x*this.x+this.y*this.y+this.z*this.z}length(){return Math.sqrt(this.x*this.x+this.y*this.y+this.z*this.z)}manhattanLength(){return Math.abs(this.x)+Math.abs(this.y)+Math.abs(this.z)}normalize(){return this.divideScalar(this.length()||1)}setLength(e){return this.normalize().multiplyScalar(e)}lerp(e,t){return this.x+=(e.x-this.x)*t,this.y+=(e.y-this.y)*t,this.z+=(e.z-this.z)*t,this}lerpVectors(e,t,n){return this.x=e.x+(t.x-e.x)*n,this.y=e.y+(t.y-e.y)*n,this.z=e.z+(t.z-e.z)*n,this}cross(e){return this.crossVectors(this,e)}crossVectors(e,t){let{x:n,y:i,z:s}=e,{x:r,y:a,z:o}=t;return this.x=i*o-s*a,this.y=s*r-n*o,this.z=n*a-i*r,this}projectOnVector(e){let t=e.lengthSq();if(t===0)return this.set(0,0,0);let n=e.dot(this)/t;return this.copy(e).multiplyScalar(n)}projectOnPlane(e){return Ja.copy(this).projectOnVector(e),this.sub(Ja)}reflect(e){return this.sub(Ja.copy(e).multiplyScalar(2*this.dot(e)))}angleTo(e){let t=Math.sqrt(this.lengthSq()*e.lengthSq());if(t===0)return Math.PI/2;let n=this.dot(e)/t;return Math.acos(dt(n,-1,1))}distanceTo(e){return Math.sqrt(this.distanceToSquared(e))}distanceToSquared(e){let t=this.x-e.x,n=this.y-e.y,i=this.z-e.z;return t*t+n*n+i*i}manhattanDistanceTo(e){return Math.abs(this.x-e.x)+Math.abs(this.y-e.y)+Math.abs(this.z-e.z)}setFromSpherical(e){return this.setFromSphericalCoords(e.radius,e.phi,e.theta)}setFromSphericalCoords(e,t,n){let i=Math.sin(t)*e;return this.x=i*Math.sin(n),this.y=Math.cos(t)*e,this.z=i*Math.cos(n),this}setFromCylindrical(e){return this.setFromCylindricalCoords(e.radius,e.theta,e.y)}setFromCylindricalCoords(e,t,n){return this.x=e*Math.sin(t),this.y=n,this.z=e*Math.cos(t),this}setFromMatrixPosition(e){let t=e.elements;return this.x=t[12],this.y=t[13],this.z=t[14],this}setFromMatrixScale(e){let t=this.setFromMatrixColumn(e,0).length(),n=this.setFromMatrixColumn(e,1).length(),i=this.setFromMatrixColumn(e,2).length();return this.x=t,this.y=n,this.z=i,this}setFromMatrixColumn(e,t){return this.fromArray(e.elements,t*4)}setFromMatrix3Column(e,t){return this.fromArray(e.elements,t*3)}setFromEuler(e){return this.x=e._x,this.y=e._y,this.z=e._z,this}setFromColor(e){return this.x=e.r,this.y=e.g,this.z=e.b,this}equals(e){return e.x===this.x&&e.y===this.y&&e.z===this.z}fromArray(e,t=0){return this.x=e[t],this.y=e[t+1],this.z=e[t+2],this}toArray(e=[],t=0){return e[t]=this.x,e[t+1]=this.y,e[t+2]=this.z,e}fromBufferAttribute(e,t){return this.x=e.getX(t),this.y=e.getY(t),this.z=e.getZ(t),this}random(){return this.x=Math.random(),this.y=Math.random(),this.z=Math.random(),this}randomDirection(){let e=Math.random()*Math.PI*2,t=Math.random()*2-1,n=Math.sqrt(1-t*t);return this.x=n*Math.cos(e),this.y=t,this.z=n*Math.sin(e),this}*[Symbol.iterator](){yield this.x,yield this.y,yield this.z}}var Ja=new C,bc=new ci;class it{static{this.prototype.isMatrix3=!0}constructor(e,t,n,i,s,r,a,o,l){if(this.elements=[1,0,0,0,1,0,0,0,1],e!==void 0)this.set(e,t,n,i,s,r,a,o,l)}set(e,t,n,i,s,r,a,o,l){let c=this.elements;return c[0]=e,c[1]=i,c[2]=a,c[3]=t,c[4]=s,c[5]=o,c[6]=n,c[7]=r,c[8]=l,this}identity(){return this.set(1,0,0,0,1,0,0,0,1),this}copy(e){let t=this.elements,n=e.elements;return t[0]=n[0],t[1]=n[1],t[2]=n[2],t[3]=n[3],t[4]=n[4],t[5]=n[5],t[6]=n[6],t[7]=n[7],t[8]=n[8],this}extractBasis(e,t,n){return e.setFromMatrix3Column(this,0),t.setFromMatrix3Column(this,1),n.setFromMatrix3Column(this,2),this}setFromMatrix4(e){let t=e.elements;return this.set(t[0],t[4],t[8],t[1],t[5],t[9],t[2],t[6],t[10]),this}multiply(e){return this.multiplyMatrices(this,e)}premultiply(e){return this.multiplyMatrices(e,this)}multiplyMatrices(e,t){let n=e.elements,i=t.elements,s=this.elements,r=n[0],a=n[3],o=n[6],l=n[1],c=n[4],h=n[7],d=n[2],u=n[5],f=n[8],_=i[0],S=i[3],p=i[6],m=i[1],b=i[4],w=i[7],y=i[2],E=i[5],R=i[8];return s[0]=r*_+a*m+o*y,s[3]=r*S+a*b+o*E,s[6]=r*p+a*w+o*R,s[1]=l*_+c*m+h*y,s[4]=l*S+c*b+h*E,s[7]=l*p+c*w+h*R,s[2]=d*_+u*m+f*y,s[5]=d*S+u*b+f*E,s[8]=d*p+u*w+f*R,this}multiplyScalar(e){let t=this.elements;return t[0]*=e,t[3]*=e,t[6]*=e,t[1]*=e,t[4]*=e,t[7]*=e,t[2]*=e,t[5]*=e,t[8]*=e,this}determinant(){let e=this.elements,t=e[0],n=e[1],i=e[2],s=e[3],r=e[4],a=e[5],o=e[6],l=e[7],c=e[8];return t*r*c-t*a*l-n*s*c+n*a*o+i*s*l-i*r*o}invert(){let e=this.elements,t=e[0],n=e[1],i=e[2],s=e[3],r=e[4],a=e[5],o=e[6],l=e[7],c=e[8],h=c*r-a*l,d=a*o-c*s,u=l*s-r*o,f=t*h+n*d+i*u;if(f===0)return this.set(0,0,0,0,0,0,0,0,0);let _=1/f;return e[0]=h*_,e[1]=(i*l-c*n)*_,e[2]=(a*n-i*r)*_,e[3]=d*_,e[4]=(c*t-i*o)*_,e[5]=(i*s-a*t)*_,e[6]=u*_,e[7]=(n*o-l*t)*_,e[8]=(r*t-n*s)*_,this}transpose(){let e,t=this.elements;return e=t[1],t[1]=t[3],t[3]=e,e=t[2],t[2]=t[6],t[6]=e,e=t[5],t[5]=t[7],t[7]=e,this}getNormalMatrix(e){return this.setFromMatrix4(e).invert().transpose()}transposeIntoArray(e){let t=this.elements;return e[0]=t[0],e[1]=t[3],e[2]=t[6],e[3]=t[1],e[4]=t[4],e[5]=t[7],e[6]=t[2],e[7]=t[5],e[8]=t[8],this}setUvTransform(e,t,n,i,s,r,a){let o=Math.cos(s),l=Math.sin(s);return this.set(n*o,n*l,-n*(o*r+l*a)+r+e,-i*l,i*o,-i*(-l*r+o*a)+a+t,0,0,1),this}scale(e,t){return Oi("Matrix3: .scale() is deprecated. Use .makeScale() instead."),this.premultiply($a.makeScale(e,t)),this}rotate(e){return Oi("Matrix3: .rotate() is deprecated. Use .makeRotation() instead."),this.premultiply($a.makeRotation(-e)),this}translate(e,t){return Oi("Matrix3: .translate() is deprecated. Use .makeTranslation() instead."),this.premultiply($a.makeTranslation(e,t)),this}makeTranslation(e,t){if(e.isVector2)this.set(1,0,e.x,0,1,e.y,0,0,1);else this.set(1,0,e,0,1,t,0,0,1);return this}makeRotation(e){let t=Math.cos(e),n=Math.sin(e);return this.set(t,-n,0,n,t,0,0,0,1),this}makeScale(e,t){return this.set(e,0,0,0,t,0,0,0,1),this}equals(e){let t=this.elements,n=e.elements;for(let i=0;i<9;i++)if(t[i]!==n[i])return!1;return!0}fromArray(e,t=0){for(let n=0;n<9;n++)this.elements[n]=e[n+t];return this}toArray(e=[],t=0){let n=this.elements;return e[t]=n[0],e[t+1]=n[1],e[t+2]=n[2],e[t+3]=n[3],e[t+4]=n[4],e[t+5]=n[5],e[t+6]=n[6],e[t+7]=n[7],e[t+8]=n[8],e}clone(){return new this.constructor().fromArray(this.elements)}}var $a=new it,wc=new it().set(0.4123908,0.3575843,0.1804808,0.212639,0.7151687,0.0721923,0.0193308,0.1191948,0.9505322),Tc=new it().set(3.2409699,-1.5373832,-0.4986108,-0.9692436,1.8759675,0.0415551,0.0556301,-0.203977,1.0569715);function Id(){let e={enabled:!0,workingColorSpace:"srgb-linear",spaces:{},convert:function(s,r,a){if(this.enabled===!1||r===a||!r||!a)return s;if(this.spaces[r].transfer==="srgb")s.r=si(s.r),s.g=si(s.g),s.b=si(s.b);if(this.spaces[r].primaries!==this.spaces[a].primaries)s.applyMatrix3(this.spaces[r].toXYZ),s.applyMatrix3(this.spaces[a].fromXYZ);if(this.spaces[a].transfer==="srgb")s.r=ms(s.r),s.g=ms(s.g),s.b=ms(s.b);return s},workingToColorSpace:function(s,r){return this.convert(s,this.workingColorSpace,r)},colorSpaceToWorking:function(s,r){return this.convert(s,r,this.workingColorSpace)},getPrimaries:function(s){return this.spaces[s].primaries},getTransfer:function(s){if(s==="")return"linear";return this.spaces[s].transfer},getToneMappingMode:function(s){return this.spaces[s].outputColorSpaceConfig.toneMappingMode||"standard"},getLuminanceCoefficients:function(s,r=this.workingColorSpace){return s.fromArray(this.spaces[r].luminanceCoefficients)},define:function(s){Object.assign(this.spaces,s)},_getMatrix:function(s,r,a){return s.copy(this.spaces[a].fromXYZ).multiply(this.spaces[r].toXYZ)},_getDrawingBufferColorSpace:function(s){return this.spaces[s].outputColorSpaceConfig.drawingBufferColorSpace},_getUnpackColorSpace:function(s=this.workingColorSpace){return this.spaces[s].workingColorSpaceConfig.unpackColorSpace}},t=[0.64,0.33,0.3,0.6,0.15,0.06],n=[0.2126,0.7152,0.0722],i=[0.3127,0.329];return e.define({["srgb-linear"]:{primaries:t,whitePoint:i,transfer:"linear",toXYZ:wc,fromXYZ:Tc,luminanceCoefficients:n,workingColorSpaceConfig:{unpackColorSpace:"srgb"},outputColorSpaceConfig:{drawingBufferColorSpace:"srgb"}},["srgb"]:{primaries:t,whitePoint:i,transfer:"srgb",toXYZ:wc,fromXYZ:Tc,luminanceCoefficients:n,outputColorSpaceConfig:{drawingBufferColorSpace:"srgb"}}}),e}var mt=Id();function si(e){return e<0.04045?e*0.0773993808:Math.pow(e*0.9478672986+0.0521327014,2.4)}function ms(e){return e<0.0031308?e*12.92:1.055*Math.pow(e,0.41666)-0.055}var ns;class Rl{static getDataURL(e,t="image/png"){if(/^data:/i.test(e.src))return e.src;if(typeof HTMLCanvasElement>"u")return e.src;let n;if(e instanceof HTMLCanvasElement)n=e;else{if(ns===void 0)ns=js("canvas");ns.width=e.width,ns.height=e.height;let i=ns.getContext("2d");if(e instanceof ImageData)i.putImageData(e,0,0);else i.drawImage(e,0,0,e.width,e.height);n=ns}return n.toDataURL(t)}static sRGBToLinear(e){if(typeof HTMLImageElement<"u"&&e instanceof HTMLImageElement||typeof HTMLCanvasElement<"u"&&e instanceof HTMLCanvasElement||typeof ImageBitmap<"u"&&e instanceof ImageBitmap){let t=js("canvas");t.width=e.width,t.height=e.height;let n=t.getContext("2d");n.drawImage(e,0,0,e.width,e.height);let i=n.getImageData(0,0,e.width,e.height),s=i.data;for(let r=0;r<s.length;r++)s[r]=si(s[r]/255)*255;return n.putImageData(i,0,0),t}else if(e.data){let t=e.data.slice(0);for(let n=0;n<t.length;n++)if(t instanceof Uint8Array||t instanceof Uint8ClampedArray)t[n]=Math.floor(si(t[n]/255)*255);else t[n]=si(t[n]);return{data:t,width:e.width,height:e.height}}else return Je("ImageUtils.sRGBToLinear(): Unsupported image type. No color space conversion applied."),e}}var Ld=0;class or{constructor(e=null){this.isTextureSource=!0,Object.defineProperty(this,"id",{value:Ld++}),this.uuid=Vi(),this.data=e,this.dataReady=!0,this.version=0}getSize(e){let t=this.data;if(typeof HTMLVideoElement<"u"&&t instanceof HTMLVideoElement)e.set(t.videoWidth,t.videoHeight,0);else if(typeof VideoFrame<"u"&&t instanceof VideoFrame)e.set(t.displayWidth,t.displayHeight,0);else if(t!==null)e.set(t.width||0,t.height||0,t.depth||0);else e.set(0,0,0);return e}set needsUpdate(e){if(e===!0)this.version++}toJSON(e){let t=e===void 0||typeof e==="string";if(!t&&e.images[this.uuid]!==void 0)return e.images[this.uuid];let n={uuid:this.uuid,url:""},i=this.data;if(i!==null){let s;if(Array.isArray(i)){s=[];for(let r=0,a=i.length;r<a;r++)if(i[r].isDataTexture)s.push(Ka(i[r].image));else s.push(Ka(i[r]))}else s=Ka(i);n.url=s}if(!t)e.images[this.uuid]=n;return n}}function Ka(e){if(typeof HTMLImageElement<"u"&&e instanceof HTMLImageElement||typeof HTMLCanvasElement<"u"&&e instanceof HTMLCanvasElement||typeof ImageBitmap<"u"&&e instanceof ImageBitmap)return Rl.getDataURL(e);else if(e.data)return{data:Array.from(e.data),width:e.width,height:e.height,type:e.data.constructor.name};else return Je("Texture: Unable to serialize Texture."),{}}var Nd=0,Qa=new C;class Jt extends li{constructor(e=Jt.DEFAULT_IMAGE,t=Jt.DEFAULT_MAPPING,n=1001,i=1001,s=1006,r=1008,a=1023,o=1009,l=Jt.DEFAULT_ANISOTROPY,c=""){super();this.isTexture=!0,Object.defineProperty(this,"id",{value:Nd++}),this.uuid=Vi(),this.name="",this.source=new or(e),this.mipmaps=[],this.mapping=t,this.channel=0,this.wrapS=n,this.wrapT=i,this.magFilter=s,this.minFilter=r,this.anisotropy=l,this.format=a,this.internalFormat=null,this.type=o,this.offset=new ve(0,0),this.repeat=new ve(1,1),this.center=new ve(0,0),this.rotation=0,this.matrixAutoUpdate=!0,this.matrix=new it,this.generateMipmaps=!0,this.mipmapsAutoUpdate=!0,this.premultiplyAlpha=!1,this.flipY=!0,this.unpackAlignment=4,this.colorSpace=c,this.userData={},this.updateRanges=[],this.version=0,this.onUpdate=null,this.renderTarget=null,this.isRenderTargetTexture=!1,this.isArrayTexture=e&&e.depth&&e.depth>1?!0:!1,this.pmremVersion=0,this.isPMREMTexture=!1,this.normalized=!1}get width(){return this.source.getSize(Qa).x}get height(){return this.source.getSize(Qa).y}get depth(){return this.source.getSize(Qa).z}get image(){return this.source.data}set image(e){this.source.data=e}updateMatrix(){this.matrix.setUvTransform(this.offset.x,this.offset.y,this.repeat.x,this.repeat.y,this.rotation,this.center.x,this.center.y)}addUpdateRange(e,t){this.updateRanges.push({start:e,count:t})}clearUpdateRanges(){this.updateRanges.length=0}clone(){return new this.constructor().copy(this)}copy(e){return this.name=e.name,this.source=e.source,this.mipmaps=e.mipmaps.slice(0),this.mapping=e.mapping,this.channel=e.channel,this.wrapS=e.wrapS,this.wrapT=e.wrapT,this.magFilter=e.magFilter,this.minFilter=e.minFilter,this.anisotropy=e.anisotropy,this.format=e.format,this.internalFormat=e.internalFormat,this.type=e.type,this.normalized=e.normalized,this.offset.copy(e.offset),this.repeat.copy(e.repeat),this.center.copy(e.center),this.rotation=e.rotation,this.matrixAutoUpdate=e.matrixAutoUpdate,this.matrix.copy(e.matrix),this.generateMipmaps=e.generateMipmaps,this.mipmapsAutoUpdate=e.mipmapsAutoUpdate,this.premultiplyAlpha=e.premultiplyAlpha,this.flipY=e.flipY,this.unpackAlignment=e.unpackAlignment,this.colorSpace=e.colorSpace,this.renderTarget=e.renderTarget,this.isRenderTargetTexture=e.isRenderTargetTexture,this.isPMREMTexture=e.isPMREMTexture,this.isArrayTexture=e.isArrayTexture,this.userData=JSON.parse(JSON.stringify(e.userData)),this.needsUpdate=!0,this}setValues(e){for(let t in e){let n=e[t];if(n===void 0){Je(`Texture.setValues(): parameter '${t}' has value of undefined.`);continue}let i=this[t];if(i===void 0){Je(`Texture.setValues(): property '${t}' does not exist.`);continue}if(i&&n&&(i.isVector2&&n.isVector2))i.copy(n);else if(i&&n&&(i.isVector3&&n.isVector3))i.copy(n);else if(i&&n&&(i.isMatrix3&&n.isMatrix3))i.copy(n);else this[t]=n}}toJSON(e){let t=e===void 0||typeof e==="string";if(!t&&e.textures[this.uuid]!==void 0)return e.textures[this.uuid];let n={metadata:{version:4.7,type:"Texture",generator:"Texture.toJSON"},uuid:this.uuid,name:this.name,image:this.source.toJSON(e).uuid,mapping:this.mapping,channel:this.channel,repeat:[this.repeat.x,this.repeat.y],offset:[this.offset.x,this.offset.y],center:[this.center.x,this.center.y],rotation:this.rotation,wrap:[this.wrapS,this.wrapT],format:this.format,internalFormat:this.internalFormat,type:this.type,normalized:this.normalized,colorSpace:this.colorSpace,minFilter:this.minFilter,magFilter:this.magFilter,anisotropy:this.anisotropy,flipY:this.flipY,generateMipmaps:this.generateMipmaps,mipmapsAutoUpdate:this.mipmapsAutoUpdate,premultiplyAlpha:this.premultiplyAlpha,unpackAlignment:this.unpackAlignment};if(Object.keys(this.userData).length>0)n.userData=this.userData;if(!t)e.textures[this.uuid]=n;return n}dispose(){this.dispatchEvent({type:"dispose"})}transformUv(e){if(this.mapping!==300)return e;if(e.applyMatrix3(this.matrix),e.x<0||e.x>1)switch(this.wrapS){case 1000:e.x=e.x-Math.floor(e.x);break;case 1001:e.x=e.x<0?0:1;break;case 1002:if(Math.abs(Math.floor(e.x)%2)===1)e.x=Math.ceil(e.x)-e.x;else e.x=e.x-Math.floor(e.x);break}if(e.y<0||e.y>1)switch(this.wrapT){case 1000:e.y=e.y-Math.floor(e.y);break;case 1001:e.y=e.y<0?0:1;break;case 1002:if(Math.abs(Math.floor(e.y)%2)===1)e.y=Math.ceil(e.y)-e.y;else e.y=e.y-Math.floor(e.y);break}if(this.flipY)e.y=1-e.y;return e}set needsUpdate(e){if(e===!0)this.version++,this.source.needsUpdate=!0}set needsPMREMUpdate(e){if(e===!0)this.pmremVersion++}}Jt.DEFAULT_IMAGE=null;Jt.DEFAULT_MAPPING=300;Jt.DEFAULT_ANISOTROPY=1;class Ht{static{this.prototype.isVector4=!0}constructor(e=0,t=0,n=0,i=1){this.x=e,this.y=t,this.z=n,this.w=i}get width(){return this.z}set width(e){this.z=e}get height(){return this.w}set height(e){this.w=e}set(e,t,n,i){return this.x=e,this.y=t,this.z=n,this.w=i,this}setScalar(e){return this.x=e,this.y=e,this.z=e,this.w=e,this}setX(e){return this.x=e,this}setY(e){return this.y=e,this}setZ(e){return this.z=e,this}setW(e){return this.w=e,this}setComponent(e,t){switch(e){case 0:this.x=t;break;case 1:this.y=t;break;case 2:this.z=t;break;case 3:this.w=t;break;default:throw Error("THREE.Vector4: index is out of range: "+e)}return this}getComponent(e){switch(e){case 0:return this.x;case 1:return this.y;case 2:return this.z;case 3:return this.w;default:throw Error("THREE.Vector4: index is out of range: "+e)}}clone(){return new this.constructor(this.x,this.y,this.z,this.w)}copy(e){return this.x=e.x,this.y=e.y,this.z=e.z,this.w=e.w!==void 0?e.w:1,this}add(e){return this.x+=e.x,this.y+=e.y,this.z+=e.z,this.w+=e.w,this}addScalar(e){return this.x+=e,this.y+=e,this.z+=e,this.w+=e,this}addVectors(e,t){return this.x=e.x+t.x,this.y=e.y+t.y,this.z=e.z+t.z,this.w=e.w+t.w,this}addScaledVector(e,t){return this.x+=e.x*t,this.y+=e.y*t,this.z+=e.z*t,this.w+=e.w*t,this}sub(e){return this.x-=e.x,this.y-=e.y,this.z-=e.z,this.w-=e.w,this}subScalar(e){return this.x-=e,this.y-=e,this.z-=e,this.w-=e,this}subVectors(e,t){return this.x=e.x-t.x,this.y=e.y-t.y,this.z=e.z-t.z,this.w=e.w-t.w,this}multiply(e){return this.x*=e.x,this.y*=e.y,this.z*=e.z,this.w*=e.w,this}multiplyScalar(e){return this.x*=e,this.y*=e,this.z*=e,this.w*=e,this}applyMatrix4(e){let t=this.x,n=this.y,i=this.z,s=this.w,r=e.elements;return this.x=r[0]*t+r[4]*n+r[8]*i+r[12]*s,this.y=r[1]*t+r[5]*n+r[9]*i+r[13]*s,this.z=r[2]*t+r[6]*n+r[10]*i+r[14]*s,this.w=r[3]*t+r[7]*n+r[11]*i+r[15]*s,this}divide(e){return this.x/=e.x,this.y/=e.y,this.z/=e.z,this.w/=e.w,this}divideScalar(e){return this.multiplyScalar(1/e)}setAxisAngleFromQuaternion(e){this.w=2*Math.acos(e.w);let t=Math.sqrt(1-e.w*e.w);if(t<0.0001)this.x=1,this.y=0,this.z=0;else this.x=e.x/t,this.y=e.y/t,this.z=e.z/t;return this}setAxisAngleFromRotationMatrix(e){let t,n,i,s,r=0.01,a=0.1,o=e.elements,l=o[0],c=o[4],h=o[8],d=o[1],u=o[5],f=o[9],_=o[2],S=o[6],p=o[10];if(Math.abs(c-d)<0.01&&Math.abs(h-_)<0.01&&Math.abs(f-S)<0.01){if(Math.abs(c+d)<0.1&&Math.abs(h+_)<0.1&&Math.abs(f+S)<0.1&&Math.abs(l+u+p-3)<0.1)return this.set(1,0,0,0),this;t=Math.PI;let b=(l+1)/2,w=(u+1)/2,y=(p+1)/2,E=(c+d)/4,R=(h+_)/4,g=(f+S)/4;if(b>w&&b>y)if(b<0.01)n=0,i=0.707106781,s=0.707106781;else n=Math.sqrt(b),i=E/n,s=R/n;else if(w>y)if(w<0.01)n=0.707106781,i=0,s=0.707106781;else i=Math.sqrt(w),n=E/i,s=g/i;else if(y<0.01)n=0.707106781,i=0.707106781,s=0;else s=Math.sqrt(y),n=R/s,i=g/s;return this.set(n,i,s,t),this}let m=Math.sqrt((S-f)*(S-f)+(h-_)*(h-_)+(d-c)*(d-c));if(Math.abs(m)<0.001)m=1;return this.x=(S-f)/m,this.y=(h-_)/m,this.z=(d-c)/m,this.w=Math.acos((l+u+p-1)/2),this}setFromMatrixPosition(e){let t=e.elements;return this.x=t[12],this.y=t[13],this.z=t[14],this.w=t[15],this}min(e){return this.x=Math.min(this.x,e.x),this.y=Math.min(this.y,e.y),this.z=Math.min(this.z,e.z),this.w=Math.min(this.w,e.w),this}max(e){return this.x=Math.max(this.x,e.x),this.y=Math.max(this.y,e.y),this.z=Math.max(this.z,e.z),this.w=Math.max(this.w,e.w),this}clamp(e,t){return this.x=dt(this.x,e.x,t.x),this.y=dt(this.y,e.y,t.y),this.z=dt(this.z,e.z,t.z),this.w=dt(this.w,e.w,t.w),this}clampScalar(e,t){return this.x=dt(this.x,e,t),this.y=dt(this.y,e,t),this.z=dt(this.z,e,t),this.w=dt(this.w,e,t),this}clampLength(e,t){let n=this.length();return this.divideScalar(n||1).multiplyScalar(dt(n,e,t))}floor(){return this.x=Math.floor(this.x),this.y=Math.floor(this.y),this.z=Math.floor(this.z),this.w=Math.floor(this.w),this}ceil(){return this.x=Math.ceil(this.x),this.y=Math.ceil(this.y),this.z=Math.ceil(this.z),this.w=Math.ceil(this.w),this}round(){return this.x=Math.round(this.x),this.y=Math.round(this.y),this.z=Math.round(this.z),this.w=Math.round(this.w),this}roundToZero(){return this.x=Math.trunc(this.x),this.y=Math.trunc(this.y),this.z=Math.trunc(this.z),this.w=Math.trunc(this.w),this}negate(){return this.x=-this.x,this.y=-this.y,this.z=-this.z,this.w=-this.w,this}dot(e){return this.x*e.x+this.y*e.y+this.z*e.z+this.w*e.w}lengthSq(){return this.x*this.x+this.y*this.y+this.z*this.z+this.w*this.w}length(){return Math.sqrt(this.x*this.x+this.y*this.y+this.z*this.z+this.w*this.w)}manhattanLength(){return Math.abs(this.x)+Math.abs(this.y)+Math.abs(this.z)+Math.abs(this.w)}normalize(){return this.divideScalar(this.length()||1)}setLength(e){return this.normalize().multiplyScalar(e)}lerp(e,t){return this.x+=(e.x-this.x)*t,this.y+=(e.y-this.y)*t,this.z+=(e.z-this.z)*t,this.w+=(e.w-this.w)*t,this}lerpVectors(e,t,n){return this.x=e.x+(t.x-e.x)*n,this.y=e.y+(t.y-e.y)*n,this.z=e.z+(t.z-e.z)*n,this.w=e.w+(t.w-e.w)*n,this}equals(e){return e.x===this.x&&e.y===this.y&&e.z===this.z&&e.w===this.w}fromArray(e,t=0){return this.x=e[t],this.y=e[t+1],this.z=e[t+2],this.w=e[t+3],this}toArray(e=[],t=0){return e[t]=this.x,e[t+1]=this.y,e[t+2]=this.z,e[t+3]=this.w,e}fromBufferAttribute(e,t){return this.x=e.getX(t),this.y=e.getY(t),this.z=e.getZ(t),this.w=e.getW(t),this}random(){return this.x=Math.random(),this.y=Math.random(),this.z=Math.random(),this.w=Math.random(),this}*[Symbol.iterator](){yield this.x,yield this.y,yield this.z,yield this.w}}class Cl extends li{constructor(e=1,t=1,n={}){super();n=Object.assign({generateMipmaps:!1,internalFormat:null,minFilter:1006,depthBuffer:!0,stencilBuffer:!1,resolveColorBuffer:!0,resolveDepthBuffer:!0,resolveStencilBuffer:!0,storeMultisampledColorBuffer:!0,storeMultisampledDepthBuffer:!0,storeMultisampledStencilBuffer:!0,depthTexture:null,samples:0,count:1,depth:1,multiview:!1,useArrayDepthTexture:!1},n),this.isRenderTarget=!0,this.width=e,this.height=t,this.depth=n.depth,this.scissor=new Ht(0,0,e,t),this.scissorTest=!1,this.viewport=new Ht(0,0,e,t),this.textures=[];let i=n.count;for(let s=0;s<i;s++)this.textures[s]=new Jt({width:e,height:t,depth:n.depth}),this.textures[s].isRenderTargetTexture=!0,this.textures[s].renderTarget=this;this._setTextureOptions(n),this.depthBuffer=n.depthBuffer,this.stencilBuffer=n.stencilBuffer,this.resolveColorBuffer=n.resolveColorBuffer,this.resolveDepthBuffer=n.resolveDepthBuffer,this.resolveStencilBuffer=n.resolveStencilBuffer,this.storeMultisampledColorBuffer=n.storeMultisampledColorBuffer,this.storeMultisampledDepthBuffer=n.storeMultisampledDepthBuffer,this.storeMultisampledStencilBuffer=n.storeMultisampledStencilBuffer,this._depthTexture=null,this.depthTexture=n.depthTexture,this.samples=n.samples,this.multiview=n.multiview,this.useArrayDepthTexture=n.useArrayDepthTexture}_setTextureOptions(e={}){let t={minFilter:1006,generateMipmaps:!1,flipY:!1,internalFormat:null};if(e.mapping!==void 0)t.mapping=e.mapping;if(e.wrapS!==void 0)t.wrapS=e.wrapS;if(e.wrapT!==void 0)t.wrapT=e.wrapT;if(e.wrapR!==void 0)t.wrapR=e.wrapR;if(e.magFilter!==void 0)t.magFilter=e.magFilter;if(e.minFilter!==void 0)t.minFilter=e.minFilter;if(e.format!==void 0)t.format=e.format;if(e.type!==void 0)t.type=e.type;if(e.anisotropy!==void 0)t.anisotropy=e.anisotropy;if(e.colorSpace!==void 0)t.colorSpace=e.colorSpace;if(e.flipY!==void 0)t.flipY=e.flipY;if(e.generateMipmaps!==void 0)t.generateMipmaps=e.generateMipmaps;if(e.mipmapsAutoUpdate!==void 0)t.mipmapsAutoUpdate=e.mipmapsAutoUpdate;if(e.internalFormat!==void 0)t.internalFormat=e.internalFormat;for(let n=0;n<this.textures.length;n++)this.textures[n].setValues(t)}get texture(){return this.textures[0]}set texture(e){this.textures[0]=e}set depthTexture(e){if(this._depthTexture!==null&&this._depthTexture.renderTarget===this)this._depthTexture.renderTarget=null;if(e!==null&&e.renderTarget===null)e.renderTarget=this;this._depthTexture=e}get depthTexture(){return this._depthTexture}setSize(e,t,n=1){if(this.width!==e||this.height!==t||this.depth!==n){this.width=e,this.height=t,this.depth=n;for(let i=0,s=this.textures.length;i<s;i++)if(this.textures[i].image.width=e,this.textures[i].image.height=t,this.textures[i].image.depth=n,this.textures[i].isData3DTexture!==!0)this.textures[i].isArrayTexture=this.textures[i].image.depth>1;this.dispose()}this.viewport.set(0,0,e,t),this.scissor.set(0,0,e,t)}clone(){return new this.constructor().copy(this)}copy(e){this.width=e.width,this.height=e.height,this.depth=e.depth,this.scissor.copy(e.scissor),this.scissorTest=e.scissorTest,this.viewport.copy(e.viewport),this.textures.length=0;for(let t=0,n=e.textures.length;t<n;t++){this.textures[t]=e.textures[t].clone(),this.textures[t].isRenderTargetTexture=!0,this.textures[t].renderTarget=this;let i=Object.assign({},e.textures[t].image);this.textures[t].source=new or(i)}if(this.depthBuffer=e.depthBuffer,this.stencilBuffer=e.stencilBuffer,this.resolveColorBuffer=e.resolveColorBuffer,this.resolveDepthBuffer=e.resolveDepthBuffer,this.resolveStencilBuffer=e.resolveStencilBuffer,this.storeMultisampledColorBuffer=e.storeMultisampledColorBuffer,this.storeMultisampledDepthBuffer=e.storeMultisampledDepthBuffer,this.storeMultisampledStencilBuffer=e.storeMultisampledStencilBuffer,e.depthTexture!==null)if(e.depthTexture.renderTarget===e){let t=e.depthTexture.clone();t.renderTarget=null,this.depthTexture=t}else this.depthTexture=e.depthTexture;else this.depthTexture=null;return this.samples=e.samples,this.multiview=e.multiview,this.useArrayDepthTexture=e.useArrayDepthTexture,this}dispose(){this.dispatchEvent({type:"dispose"})}}class In extends Cl{constructor(e=1,t=1,n={}){super(e,t,n);this.isWebGLRenderTarget=!0}}class pa extends Jt{constructor(e=null,t=1,n=1,i=1){super(null);this.isDataArrayTexture=!0,this.image={data:e,width:t,height:n,depth:i},this.magFilter=1003,this.minFilter=1003,this.wrapR=1001,this.generateMipmaps=!1,this.flipY=!1,this.unpackAlignment=1,this.layerUpdates=new Set}copy(e){return super.copy(e),this.wrapR=e.wrapR,this}addLayerUpdate(e){this.layerUpdates.add(e)}clearLayerUpdates(){this.layerUpdates.clear()}}class Pl extends Jt{constructor(e=null,t=1,n=1,i=1){super(null);this.isData3DTexture=!0,this.image={data:e,width:t,height:n,depth:i},this.magFilter=1003,this.minFilter=1003,this.wrapR=1001,this.generateMipmaps=!1,this.flipY=!1,this.unpackAlignment=1}copy(e){return super.copy(e),this.wrapR=e.wrapR,this}}class Et{static{this.prototype.isMatrix4=!0}constructor(e,t,n,i,s,r,a,o,l,c,h,d,u,f,_,S){if(this.elements=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1],e!==void 0)this.set(e,t,n,i,s,r,a,o,l,c,h,d,u,f,_,S)}set(e,t,n,i,s,r,a,o,l,c,h,d,u,f,_,S){let p=this.elements;return p[0]=e,p[4]=t,p[8]=n,p[12]=i,p[1]=s,p[5]=r,p[9]=a,p[13]=o,p[2]=l,p[6]=c,p[10]=h,p[14]=d,p[3]=u,p[7]=f,p[11]=_,p[15]=S,this}identity(){return this.set(1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1),this}clone(){return new Et().fromArray(this.elements)}copy(e){let t=this.elements,n=e.elements;return t[0]=n[0],t[1]=n[1],t[2]=n[2],t[3]=n[3],t[4]=n[4],t[5]=n[5],t[6]=n[6],t[7]=n[7],t[8]=n[8],t[9]=n[9],t[10]=n[10],t[11]=n[11],t[12]=n[12],t[13]=n[13],t[14]=n[14],t[15]=n[15],this}copyPosition(e){let t=this.elements,n=e.elements;return t[12]=n[12],t[13]=n[13],t[14]=n[14],this}setFromMatrix3(e){let t=e.elements;return this.set(t[0],t[3],t[6],0,t[1],t[4],t[7],0,t[2],t[5],t[8],0,0,0,0,1),this}extractBasis(e,t,n){if(this.determinantAffine()===0)return e.set(1,0,0),t.set(0,1,0),n.set(0,0,1),this;return e.setFromMatrixColumn(this,0),t.setFromMatrixColumn(this,1),n.setFromMatrixColumn(this,2),this}makeBasis(e,t,n){return this.set(e.x,t.x,n.x,0,e.y,t.y,n.y,0,e.z,t.z,n.z,0,0,0,0,1),this}extractRotation(e){if(e.determinantAffine()===0)return this.identity();let t=this.elements,n=e.elements,i=1/is.setFromMatrixColumn(e,0).length(),s=1/is.setFromMatrixColumn(e,1).length(),r=1/is.setFromMatrixColumn(e,2).length();return t[0]=n[0]*i,t[1]=n[1]*i,t[2]=n[2]*i,t[3]=0,t[4]=n[4]*s,t[5]=n[5]*s,t[6]=n[6]*s,t[7]=0,t[8]=n[8]*r,t[9]=n[9]*r,t[10]=n[10]*r,t[11]=0,t[12]=0,t[13]=0,t[14]=0,t[15]=1,this}makeRotationFromEuler(e){let t=this.elements,{x:n,y:i,z:s}=e,r=Math.cos(n),a=Math.sin(n),o=Math.cos(i),l=Math.sin(i),c=Math.cos(s),h=Math.sin(s);if(e.order==="XYZ"){let d=r*c,u=r*h,f=a*c,_=a*h;t[0]=o*c,t[4]=-o*h,t[8]=l,t[1]=u+f*l,t[5]=d-_*l,t[9]=-a*o,t[2]=_-d*l,t[6]=f+u*l,t[10]=r*o}else if(e.order==="YXZ"){let d=o*c,u=o*h,f=l*c,_=l*h;t[0]=d+_*a,t[4]=f*a-u,t[8]=r*l,t[1]=r*h,t[5]=r*c,t[9]=-a,t[2]=u*a-f,t[6]=_+d*a,t[10]=r*o}else if(e.order==="ZXY"){let d=o*c,u=o*h,f=l*c,_=l*h;t[0]=d-_*a,t[4]=-r*h,t[8]=f+u*a,t[1]=u+f*a,t[5]=r*c,t[9]=_-d*a,t[2]=-r*l,t[6]=a,t[10]=r*o}else if(e.order==="ZYX"){let d=r*c,u=r*h,f=a*c,_=a*h;t[0]=o*c,t[4]=f*l-u,t[8]=d*l+_,t[1]=o*h,t[5]=_*l+d,t[9]=u*l-f,t[2]=-l,t[6]=a*o,t[10]=r*o}else if(e.order==="YZX"){let d=r*o,u=r*l,f=a*o,_=a*l;t[0]=o*c,t[4]=_-d*h,t[8]=f*h+u,t[1]=h,t[5]=r*c,t[9]=-a*c,t[2]=-l*c,t[6]=u*h+f,t[10]=d-_*h}else if(e.order==="XZY"){let d=r*o,u=r*l,f=a*o,_=a*l;t[0]=o*c,t[4]=-h,t[8]=l*c,t[1]=d*h+_,t[5]=r*c,t[9]=u*h-f,t[2]=f*h-u,t[6]=a*c,t[10]=_*h+d}return t[3]=0,t[7]=0,t[11]=0,t[12]=0,t[13]=0,t[14]=0,t[15]=1,this}makeRotationFromQuaternion(e){return this.compose(Dd,e,Ud)}lookAt(e,t,n){let i=this.elements;if(yn.subVectors(e,t),yn.lengthSq()===0)yn.z=1;if(yn.normalize(),di.crossVectors(n,yn),di.lengthSq()===0){if(Math.abs(n.z)===1)yn.x+=0.0001;else yn.z+=0.0001;yn.normalize(),di.crossVectors(n,yn)}return di.normalize(),Lr.crossVectors(yn,di),i[0]=di.x,i[4]=Lr.x,i[8]=yn.x,i[1]=di.y,i[5]=Lr.y,i[9]=yn.y,i[2]=di.z,i[6]=Lr.z,i[10]=yn.z,this}multiply(e){return this.multiplyMatrices(this,e)}premultiply(e){return this.multiplyMatrices(e,this)}multiplyMatrices(e,t){let n=e.elements,i=t.elements,s=this.elements,r=n[0],a=n[4],o=n[8],l=n[12],c=n[1],h=n[5],d=n[9],u=n[13],f=n[2],_=n[6],S=n[10],p=n[14],m=n[3],b=n[7],w=n[11],y=n[15],E=i[0],R=i[4],g=i[8],M=i[12],I=i[1],B=i[5],N=i[9],G=i[13],j=i[2],A=i[6],X=i[10],Y=i[14],z=i[3],oe=i[7],W=i[11],Z=i[15];return s[0]=r*E+a*I+o*j+l*z,s[4]=r*R+a*B+o*A+l*oe,s[8]=r*g+a*N+o*X+l*W,s[12]=r*M+a*G+o*Y+l*Z,s[1]=c*E+h*I+d*j+u*z,s[5]=c*R+h*B+d*A+u*oe,s[9]=c*g+h*N+d*X+u*W,s[13]=c*M+h*G+d*Y+u*Z,s[2]=f*E+_*I+S*j+p*z,s[6]=f*R+_*B+S*A+p*oe,s[10]=f*g+_*N+S*X+p*W,s[14]=f*M+_*G+S*Y+p*Z,s[3]=m*E+b*I+w*j+y*z,s[7]=m*R+b*B+w*A+y*oe,s[11]=m*g+b*N+w*X+y*W,s[15]=m*M+b*G+w*Y+y*Z,this}multiplyScalar(e){let t=this.elements;return t[0]*=e,t[4]*=e,t[8]*=e,t[12]*=e,t[1]*=e,t[5]*=e,t[9]*=e,t[13]*=e,t[2]*=e,t[6]*=e,t[10]*=e,t[14]*=e,t[3]*=e,t[7]*=e,t[11]*=e,t[15]*=e,this}determinant(){let e=this.elements,t=e[0],n=e[4],i=e[8],s=e[12],r=e[1],a=e[5],o=e[9],l=e[13],c=e[2],h=e[6],d=e[10],u=e[14],f=e[3],_=e[7],S=e[11],p=e[15],m=o*u-l*d,b=a*u-l*h,w=a*d-o*h,y=r*u-l*c,E=r*d-o*c,R=r*h-a*c;return t*(_*m-S*b+p*w)-n*(f*m-S*y+p*E)+i*(f*b-_*y+p*R)-s*(f*w-_*E+S*R)}determinantAffine(){let e=this.elements,t=e[0],n=e[4],i=e[8],s=e[1],r=e[5],a=e[9],o=e[2],l=e[6],c=e[10];return t*(r*c-a*l)-n*(s*c-a*o)+i*(s*l-r*o)}transpose(){let e=this.elements,t;return t=e[1],e[1]=e[4],e[4]=t,t=e[2],e[2]=e[8],e[8]=t,t=e[6],e[6]=e[9],e[9]=t,t=e[3],e[3]=e[12],e[12]=t,t=e[7],e[7]=e[13],e[13]=t,t=e[11],e[11]=e[14],e[14]=t,this}setPosition(e,t,n){let i=this.elements;if(e.isVector3)i[12]=e.x,i[13]=e.y,i[14]=e.z;else i[12]=e,i[13]=t,i[14]=n;return this}invert(){let e=this.elements,t=e[0],n=e[1],i=e[2],s=e[3],r=e[4],a=e[5],o=e[6],l=e[7],c=e[8],h=e[9],d=e[10],u=e[11],f=e[12],_=e[13],S=e[14],p=e[15],m=t*a-n*r,b=t*o-i*r,w=t*l-s*r,y=n*o-i*a,E=n*l-s*a,R=i*l-s*o,g=c*_-h*f,M=c*S-d*f,I=c*p-u*f,B=h*S-d*_,N=h*p-u*_,G=d*p-u*S,j=m*G-b*N+w*B+y*I-E*M+R*g;if(j===0)return this.set(0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0);let A=1/j;return e[0]=(a*G-o*N+l*B)*A,e[1]=(i*N-n*G-s*B)*A,e[2]=(_*R-S*E+p*y)*A,e[3]=(d*E-h*R-u*y)*A,e[4]=(o*I-r*G-l*M)*A,e[5]=(t*G-i*I+s*M)*A,e[6]=(S*w-f*R-p*b)*A,e[7]=(c*R-d*w+u*b)*A,e[8]=(r*N-a*I+l*g)*A,e[9]=(n*I-t*N-s*g)*A,e[10]=(f*E-_*w+p*m)*A,e[11]=(h*w-c*E-u*m)*A,e[12]=(a*M-r*B-o*g)*A,e[13]=(t*B-n*M+i*g)*A,e[14]=(_*b-f*y-S*m)*A,e[15]=(c*y-h*b+d*m)*A,this}scale(e){let t=this.elements,{x:n,y:i,z:s}=e;return t[0]*=n,t[4]*=i,t[8]*=s,t[1]*=n,t[5]*=i,t[9]*=s,t[2]*=n,t[6]*=i,t[10]*=s,t[3]*=n,t[7]*=i,t[11]*=s,this}getMaxScaleOnAxis(){let e=this.elements,t=e[0]*e[0]+e[1]*e[1]+e[2]*e[2],n=e[4]*e[4]+e[5]*e[5]+e[6]*e[6],i=e[8]*e[8]+e[9]*e[9]+e[10]*e[10];return Math.sqrt(Math.max(t,n,i))}makeTranslation(e,t,n){if(e.isVector3)this.set(1,0,0,e.x,0,1,0,e.y,0,0,1,e.z,0,0,0,1);else this.set(1,0,0,e,0,1,0,t,0,0,1,n,0,0,0,1);return this}makeRotationX(e){let t=Math.cos(e),n=Math.sin(e);return this.set(1,0,0,0,0,t,-n,0,0,n,t,0,0,0,0,1),this}makeRotationY(e){let t=Math.cos(e),n=Math.sin(e);return this.set(t,0,n,0,0,1,0,0,-n,0,t,0,0,0,0,1),this}makeRotationZ(e){let t=Math.cos(e),n=Math.sin(e);return this.set(t,-n,0,0,n,t,0,0,0,0,1,0,0,0,0,1),this}makeRotationAxis(e,t){let n=Math.cos(t),i=Math.sin(t),s=1-n,{x:r,y:a,z:o}=e,l=s*r,c=s*a;return this.set(l*r+n,l*a-i*o,l*o+i*a,0,l*a+i*o,c*a+n,c*o-i*r,0,l*o-i*a,c*o+i*r,s*o*o+n,0,0,0,0,1),this}makeScale(e,t,n){return this.set(e,0,0,0,0,t,0,0,0,0,n,0,0,0,0,1),this}makeShear(e,t,n,i,s,r){return this.set(1,n,s,0,e,1,r,0,t,i,1,0,0,0,0,1),this}compose(e,t,n){let i=this.elements,{_x:s,_y:r,_z:a,_w:o}=t,l=s+s,c=r+r,h=a+a,d=s*l,u=s*c,f=s*h,_=r*c,S=r*h,p=a*h,m=o*l,b=o*c,w=o*h,{x:y,y:E,z:R}=n;return i[0]=(1-(_+p))*y,i[1]=(u+w)*y,i[2]=(f-b)*y,i[3]=0,i[4]=(u-w)*E,i[5]=(1-(d+p))*E,i[6]=(S+m)*E,i[7]=0,i[8]=(f+b)*R,i[9]=(S-m)*R,i[10]=(1-(d+_))*R,i[11]=0,i[12]=e.x,i[13]=e.y,i[14]=e.z,i[15]=1,this}decompose(e,t,n){let i=this.elements;e.x=i[12],e.y=i[13],e.z=i[14];let s=this.determinantAffine();if(s===0)return n.set(1,1,1),t.identity(),this;let r=is.set(i[0],i[1],i[2]).length(),a=is.set(i[4],i[5],i[6]).length(),o=is.set(i[8],i[9],i[10]).length();if(s<0)r=-r;Fn.copy(this);let l=1/r,c=1/a,h=1/o;return Fn.elements[0]*=l,Fn.elements[1]*=l,Fn.elements[2]*=l,Fn.elements[4]*=c,Fn.elements[5]*=c,Fn.elements[6]*=c,Fn.elements[8]*=h,Fn.elements[9]*=h,Fn.elements[10]*=h,t.setFromRotationMatrix(Fn),n.x=r,n.y=a,n.z=o,this}makePerspective(e,t,n,i,s,r,a=2000,o=!1){let l=this.elements,c=2*s/(t-e),h=2*s/(n-i),d=(t+e)/(t-e),u=(n+i)/(n-i),f,_;if(o)f=s/(r-s),_=r*s/(r-s);else if(a===2000)f=-(r+s)/(r-s),_=-2*r*s/(r-s);else if(a===2001)f=-r/(r-s),_=-r*s/(r-s);else throw Error("THREE.Matrix4.makePerspective(): Invalid coordinate system: "+a);return l[0]=c,l[4]=0,l[8]=d,l[12]=0,l[1]=0,l[5]=h,l[9]=u,l[13]=0,l[2]=0,l[6]=0,l[10]=f,l[14]=_,l[3]=0,l[7]=0,l[11]=-1,l[15]=0,this}makeOrthographic(e,t,n,i,s,r,a=2000,o=!1){let l=this.elements,c=2/(t-e),h=2/(n-i),d=-(t+e)/(t-e),u=-(n+i)/(n-i),f,_;if(o)f=1/(r-s),_=r/(r-s);else if(a===2000)f=-2/(r-s),_=-(r+s)/(r-s);else if(a===2001)f=-1/(r-s),_=-s/(r-s);else throw Error("THREE.Matrix4.makeOrthographic(): Invalid coordinate system: "+a);return l[0]=c,l[4]=0,l[8]=0,l[12]=d,l[1]=0,l[5]=h,l[9]=0,l[13]=u,l[2]=0,l[6]=0,l[10]=f,l[14]=_,l[3]=0,l[7]=0,l[11]=0,l[15]=1,this}equals(e){let t=this.elements,n=e.elements;for(let i=0;i<16;i++)if(t[i]!==n[i])return!1;return!0}fromArray(e,t=0){for(let n=0;n<16;n++)this.elements[n]=e[n+t];return this}toArray(e=[],t=0){let n=this.elements;return e[t]=n[0],e[t+1]=n[1],e[t+2]=n[2],e[t+3]=n[3],e[t+4]=n[4],e[t+5]=n[5],e[t+6]=n[6],e[t+7]=n[7],e[t+8]=n[8],e[t+9]=n[9],e[t+10]=n[10],e[t+11]=n[11],e[t+12]=n[12],e[t+13]=n[13],e[t+14]=n[14],e[t+15]=n[15],e}}var is=new C,Fn=new Et,Dd=new C(0,0,0),Ud=new C(1,1,1),di=new C,Lr=new C,yn=new C,Ec=new Et,Ac=new ci;class ri{constructor(e=0,t=0,n=0,i=ri.DEFAULT_ORDER){this.isEuler=!0,this._x=e,this._y=t,this._z=n,this._order=i}get x(){return this._x}set x(e){this._x=e,this._onChangeCallback()}get y(){return this._y}set y(e){this._y=e,this._onChangeCallback()}get z(){return this._z}set z(e){this._z=e,this._onChangeCallback()}get order(){return this._order}set order(e){this._order=e,this._onChangeCallback()}set(e,t,n,i=this._order){return this._x=e,this._y=t,this._z=n,this._order=i,this._onChangeCallback(),this}clone(){return new this.constructor(this._x,this._y,this._z,this._order)}copy(e){return this._x=e._x,this._y=e._y,this._z=e._z,this._order=e._order,this._onChangeCallback(),this}setFromRotationMatrix(e,t=this._order,n=!0){let i=e.elements,s=i[0],r=i[4],a=i[8],o=i[1],l=i[5],c=i[9],h=i[2],d=i[6],u=i[10];switch(t){case"XYZ":if(this._y=Math.asin(dt(a,-1,1)),Math.abs(a)<0.9999999)this._x=Math.atan2(-c,u),this._z=Math.atan2(-r,s);else this._x=Math.atan2(d,l),this._z=0;break;case"YXZ":if(this._x=Math.asin(-dt(c,-1,1)),Math.abs(c)<0.9999999)this._y=Math.atan2(a,u),this._z=Math.atan2(o,l);else this._y=Math.atan2(-h,s),this._z=0;break;case"ZXY":if(this._x=Math.asin(dt(d,-1,1)),Math.abs(d)<0.9999999)this._y=Math.atan2(-h,u),this._z=Math.atan2(-r,l);else this._y=0,this._z=Math.atan2(o,s);break;case"ZYX":if(this._y=Math.asin(-dt(h,-1,1)),Math.abs(h)<0.9999999)this._x=Math.atan2(d,u),this._z=Math.atan2(o,s);else this._x=0,this._z=Math.atan2(-r,l);break;case"YZX":if(this._z=Math.asin(dt(o,-1,1)),Math.abs(o)<0.9999999)this._x=Math.atan2(-c,l),this._y=Math.atan2(-h,s);else this._x=0,this._y=Math.atan2(a,u);break;case"XZY":if(this._z=Math.asin(-dt(r,-1,1)),Math.abs(r)<0.9999999)this._x=Math.atan2(d,l),this._y=Math.atan2(a,s);else this._x=Math.atan2(-c,u),this._y=0;break;default:Je("Euler: .setFromRotationMatrix() encountered an unknown order: "+t)}if(this._order=t,n===!0)this._onChangeCallback();return this}setFromQuaternion(e,t,n){return Ec.makeRotationFromQuaternion(e),this.setFromRotationMatrix(Ec,t,n)}setFromVector3(e,t=this._order){return this.set(e.x,e.y,e.z,t)}reorder(e){return Ac.setFromEuler(this),this.setFromQuaternion(Ac,e)}equals(e){return e._x===this._x&&e._y===this._y&&e._z===this._z&&e._order===this._order}fromArray(e){if(this._x=e[0],this._y=e[1],this._z=e[2],e[3]!==void 0)this._order=e[3];return this._onChangeCallback(),this}toArray(e=[],t=0){return e[t]=this._x,e[t+1]=this._y,e[t+2]=this._z,e[t+3]=this._order,e}_onChange(e){return this._onChangeCallback=e,this}_onChangeCallback(){}*[Symbol.iterator](){yield this._x,yield this._y,yield this._z,yield this._order}}ri.DEFAULT_ORDER="XYZ";class lr{constructor(){this.mask=1}set(e){this.mask=(1<<e|0)>>>0}enable(e){this.mask|=1<<e|0}enableAll(){this.mask=-1}toggle(e){this.mask^=1<<e|0}disable(e){this.mask&=~(1<<e|0)}disableAll(){this.mask=0}test(e){return(this.mask&e.mask)!==0}isEnabled(e){return(this.mask&(1<<e|0))!==0}}var Fd=0,Rc=new C,ss=new ci,jn=new Et,Nr=new C,Vs=new C,Od=new C,Bd=new ci,Cc=new C(1,0,0),Pc=new C(0,1,0),Ic=new C(0,0,1),Lc={type:"added"},zd={type:"removed"},rs={type:"childadded",child:null},ja={type:"childremoved",child:null};class jt extends li{constructor(){super();this.isObject3D=!0,Object.defineProperty(this,"id",{value:Fd++}),this.uuid=Vi(),this.name="",this.type="Object3D",this.parent=null,this.children=[],this.up=jt.DEFAULT_UP.clone();let e=new C,t=new ri,n=new ci,i=new C(1,1,1);function s(){n.setFromEuler(t,!1)}function r(){t.setFromQuaternion(n,void 0,!1)}t._onChange(s),n._onChange(r),Object.defineProperties(this,{position:{configurable:!0,enumerable:!0,value:e},rotation:{configurable:!0,enumerable:!0,value:t},quaternion:{configurable:!0,enumerable:!0,value:n},scale:{configurable:!0,enumerable:!0,value:i},modelViewMatrix:{value:new Et},normalMatrix:{value:new it}}),this.matrix=new Et,this.matrixWorld=new Et,this.matrixAutoUpdate=jt.DEFAULT_MATRIX_AUTO_UPDATE,this.matrixWorldAutoUpdate=jt.DEFAULT_MATRIX_WORLD_AUTO_UPDATE,this.matrixWorldNeedsUpdate=!1,this.layers=new lr,this.visible=!0,this.castShadow=!1,this.receiveShadow=!1,this.frustumCulled=!0,this.renderOrder=0,this.animations=[],this.customDepthMaterial=void 0,this.customDistanceMaterial=void 0,this.static=!1,this.userData={},this.pivot=null}onBeforeShadow(){}onAfterShadow(){}onBeforeRender(){}onAfterRender(){}applyMatrix4(e){if(this.matrixAutoUpdate)this.updateMatrix();if(this.matrix.premultiply(e),this.matrix.decompose(this.position,this.quaternion,this.scale),this.pivot!==null)this.position.copy(this.pivot).applyMatrix4(this.matrix).sub(this.pivot)}applyQuaternion(e){return this.quaternion.premultiply(e),this}setRotationFromAxisAngle(e,t){this.quaternion.setFromAxisAngle(e,t)}setRotationFromEuler(e){this.quaternion.setFromEuler(e,!0)}setRotationFromMatrix(e){this.quaternion.setFromRotationMatrix(e)}setRotationFromQuaternion(e){this.quaternion.copy(e)}rotateOnAxis(e,t){return ss.setFromAxisAngle(e,t),this.quaternion.multiply(ss),this}rotateOnWorldAxis(e,t){return ss.setFromAxisAngle(e,t),this.quaternion.premultiply(ss),this}rotateX(e){return this.rotateOnAxis(Cc,e)}rotateY(e){return this.rotateOnAxis(Pc,e)}rotateZ(e){return this.rotateOnAxis(Ic,e)}translateOnAxis(e,t){return Rc.copy(e).applyQuaternion(this.quaternion),this.position.add(Rc.multiplyScalar(t)),this}translateX(e){return this.translateOnAxis(Cc,e)}translateY(e){return this.translateOnAxis(Pc,e)}translateZ(e){return this.translateOnAxis(Ic,e)}localToWorld(e){return this.updateWorldMatrix(!0,!1),e.applyMatrix4(this.matrixWorld)}worldToLocal(e){return this.updateWorldMatrix(!0,!1),e.applyMatrix4(jn.copy(this.matrixWorld).invert())}lookAt(e,t,n){if(e.isVector3)Nr.copy(e);else Nr.set(e,t,n);let i=this.parent;if(this.updateWorldMatrix(!0,!1),Vs.setFromMatrixPosition(this.matrixWorld),this.isCamera||this.isLight)jn.lookAt(Vs,Nr,this.up);else jn.lookAt(Nr,Vs,this.up);if(this.quaternion.setFromRotationMatrix(jn),i)jn.extractRotation(i.matrixWorld),ss.setFromRotationMatrix(jn),this.quaternion.premultiply(ss.invert())}add(e){if(arguments.length>1){for(let t=0;t<arguments.length;t++)this.add(arguments[t]);return this}if(e===this)return Ke("Object3D.add: object can't be added as a child of itself.",e),this;if(e&&e.isObject3D)e.removeFromParent(),e.parent=this,this.children.push(e),e.dispatchEvent(Lc),rs.child=e,this.dispatchEvent(rs),rs.child=null;else Ke("Object3D.add: object not an instance of THREE.Object3D.",e);return this}remove(e){if(arguments.length>1){for(let n=0;n<arguments.length;n++)this.remove(arguments[n]);return this}let t=this.children.indexOf(e);if(t!==-1)e.parent=null,this.children.splice(t,1),e.dispatchEvent(zd),ja.child=e,this.dispatchEvent(ja),ja.child=null;return this}removeFromParent(){let e=this.parent;if(e!==null)e.remove(this);return this}clear(){return this.remove(...this.children)}attach(e){if(this.updateWorldMatrix(!0,!1),jn.copy(this.matrixWorld).invert(),e.parent!==null)e.parent.updateWorldMatrix(!0,!1),jn.multiply(e.parent.matrixWorld);return e.applyMatrix4(jn),e.removeFromParent(),e.parent=this,this.children.push(e),e.updateWorldMatrix(!1,!0),e.dispatchEvent(Lc),rs.child=e,this.dispatchEvent(rs),rs.child=null,this}getObjectById(e){return this.getObjectByProperty("id",e)}getObjectByName(e){return this.getObjectByProperty("name",e)}getObjectByProperty(e,t){if(this[e]===t)return this;for(let n=0,i=this.children.length;n<i;n++){let r=this.children[n].getObjectByProperty(e,t);if(r!==void 0)return r}return}getObjectsByProperty(e,t,n=[]){if(this[e]===t)n.push(this);let i=this.children;for(let s=0,r=i.length;s<r;s++)i[s].getObjectsByProperty(e,t,n);return n}getWorldPosition(e){return this.updateWorldMatrix(!0,!1),e.setFromMatrixPosition(this.matrixWorld)}getWorldQuaternion(e){return this.updateWorldMatrix(!0,!1),this.matrixWorld.decompose(Vs,e,Od),e}getWorldScale(e){return this.updateWorldMatrix(!0,!1),this.matrixWorld.decompose(Vs,Bd,e),e}getWorldDirection(e){this.updateWorldMatrix(!0,!1);let t=this.matrixWorld.elements;return e.set(t[8],t[9],t[10]).normalize()}raycast(){}intersectsFrustum(){return!0}traverse(e){e(this);let t=this.children;for(let n=0,i=t.length;n<i;n++)t[n].traverse(e)}traverseVisible(e){if(this.visible===!1)return;e(this);let t=this.children;for(let n=0,i=t.length;n<i;n++)t[n].traverseVisible(e)}traverseAncestors(e){let t=this.parent;if(t!==null)e(t),t.traverseAncestors(e)}updateMatrix(){this.matrix.compose(this.position,this.quaternion,this.scale);let e=this.pivot;if(e!==null){let{x:t,y:n,z:i}=e,s=this.matrix.elements;s[12]+=t-s[0]*t-s[4]*n-s[8]*i,s[13]+=n-s[1]*t-s[5]*n-s[9]*i,s[14]+=i-s[2]*t-s[6]*n-s[10]*i}this.matrixWorldNeedsUpdate=!0}updateMatrixWorld(e){if(this.matrixAutoUpdate)this.updateMatrix();if(this.matrixWorldNeedsUpdate||e){if(this.matrixWorldAutoUpdate===!0)if(this.parent===null)this.matrixWorld.copy(this.matrix);else this.matrixWorld.multiplyMatrices(this.parent.matrixWorld,this.matrix);this.matrixWorldNeedsUpdate=!1,e=!0}let t=this.children;for(let n=0,i=t.length;n<i;n++)t[n].updateMatrixWorld(e)}updateWorldMatrix(e,t,n=!1){let i=this.parent;if(e===!0&&i!==null)i.updateWorldMatrix(!0,!1);if(this.matrixAutoUpdate)this.updateMatrix();if(this.matrixWorldNeedsUpdate||n){if(this.matrixWorldAutoUpdate===!0)if(this.parent===null)this.matrixWorld.copy(this.matrix);else this.matrixWorld.multiplyMatrices(this.parent.matrixWorld,this.matrix);this.matrixWorldNeedsUpdate=!1,n=!0}if(t===!0){let s=this.children;for(let r=0,a=s.length;r<a;r++)s[r].updateWorldMatrix(!1,!0,n)}}toJSON(e){let t=e===void 0||typeof e==="string",n={};if(t)e={geometries:{},materials:{},textures:{},images:{},shapes:{},skeletons:{},animations:{},nodes:{}},n.metadata={version:4.7,type:"Object",generator:"Object3D.toJSON"};let i={};if(i.uuid=this.uuid,i.type=this.type,i.name=this.name,i.castShadow=this.castShadow,i.receiveShadow=this.receiveShadow,i.visible=this.visible,i.frustumCulled=this.frustumCulled,i.renderOrder=this.renderOrder,i.static=this.static,i.matrixAutoUpdate=this.matrixAutoUpdate,Object.keys(this.userData).length>0)i.userData=this.userData;if(i.layers=this.layers.mask,i.matrix=this.matrix.toArray(),i.up=this.up.toArray(),this.pivot!==null)i.pivot=this.pivot.toArray();if(this.morphTargetDictionary!==void 0)i.morphTargetDictionary=Object.assign({},this.morphTargetDictionary);if(this.morphTargetInfluences!==void 0)i.morphTargetInfluences=this.morphTargetInfluences.slice();if(this.isInstancedMesh){if(i.type="InstancedMesh",i.count=this.count,i.instanceMatrix=this.instanceMatrix.toJSON(),this.instanceColor!==null)i.instanceColor=this.instanceColor.toJSON()}if(this.isBatchedMesh){if(i.type="BatchedMesh",i.perObjectFrustumCulled=this.perObjectFrustumCulled,i.sortObjects=this.sortObjects,i.drawRanges=this._drawRanges,i.reservedRanges=this._reservedRanges,i.geometryInfo=this._geometryInfo.map((a)=>({...a,boundingBox:a.boundingBox?a.boundingBox.toJSON():void 0,boundingSphere:a.boundingSphere?a.boundingSphere.toJSON():void 0})),i.instanceInfo=this._instanceInfo.map((a)=>({...a})),i.availableInstanceIds=this._availableInstanceIds.slice(),i.availableGeometryIds=this._availableGeometryIds.slice(),i.nextIndexStart=this._nextIndexStart,i.nextVertexStart=this._nextVertexStart,i.geometryCount=this._geometryCount,i.maxInstanceCount=this._maxInstanceCount,i.maxVertexCount=this._maxVertexCount,i.maxIndexCount=this._maxIndexCount,i.geometryInitialized=this._geometryInitialized,i.matricesTexture=this._matricesTexture.toJSON(e),i.indirectTexture=this._indirectTexture.toJSON(e),this._colorsTexture!==null)i.colorsTexture=this._colorsTexture.toJSON(e);if(this.boundingSphere!==null)i.boundingSphere=this.boundingSphere.toJSON();if(this.boundingBox!==null)i.boundingBox=this.boundingBox.toJSON()}function s(a,o){if(a[o.uuid]===void 0)a[o.uuid]=o.toJSON(e);return o.uuid}if(this.isScene){if(this.background){if(this.background.isColor)i.background=this.background.toJSON();else if(this.background.isTexture)i.background=this.background.toJSON(e).uuid}if(this.environment&&this.environment.isTexture&&this.environment.isRenderTargetTexture!==!0)i.environment=this.environment.toJSON(e).uuid}else if(this.isMesh||this.isLine||this.isPoints){i.geometry=s(e.geometries,this.geometry);let a=this.geometry.parameters;if(a!==void 0&&a.shapes!==void 0){let o=a.shapes;if(Array.isArray(o))for(let l=0,c=o.length;l<c;l++){let h=o[l];s(e.shapes,h)}else s(e.shapes,o)}}if(this.isSkinnedMesh){if(i.bindMode=this.bindMode,i.bindMatrix=this.bindMatrix.toArray(),this.skeleton!==void 0)s(e.skeletons,this.skeleton),i.skeleton=this.skeleton.uuid}if(this.material!==void 0)if(Array.isArray(this.material)){let a=[];for(let o=0,l=this.material.length;o<l;o++)a.push(s(e.materials,this.material[o]));i.material=a}else i.material=s(e.materials,this.material);if(this.children.length>0){i.children=[];for(let a=0;a<this.children.length;a++)i.children.push(this.children[a].toJSON(e).object)}if(this.animations.length>0){i.animations=[];for(let a=0;a<this.animations.length;a++){let o=this.animations[a];i.animations.push(s(e.animations,o))}}if(t){let a=r(e.geometries),o=r(e.materials),l=r(e.textures),c=r(e.images),h=r(e.shapes),d=r(e.skeletons),u=r(e.animations),f=r(e.nodes);if(a.length>0)n.geometries=a;if(o.length>0)n.materials=o;if(l.length>0)n.textures=l;if(c.length>0)n.images=c;if(h.length>0)n.shapes=h;if(d.length>0)n.skeletons=d;if(u.length>0)n.animations=u;if(f.length>0)n.nodes=f}return n.object=i,n;function r(a){let o=[];for(let l in a){let c=a[l];delete c.metadata,o.push(c)}return o}}clone(e){return new this.constructor().copy(this,e)}copy(e,t=!0){if(this.name=e.name,this.up.copy(e.up),this.position.copy(e.position),this.rotation.order=e.rotation.order,this.quaternion.copy(e.quaternion),this.scale.copy(e.scale),this.pivot=e.pivot!==null?e.pivot.clone():null,this.matrix.copy(e.matrix),this.matrixWorld.copy(e.matrixWorld),this.matrixAutoUpdate=e.matrixAutoUpdate,this.matrixWorldAutoUpdate=e.matrixWorldAutoUpdate,this.matrixWorldNeedsUpdate=e.matrixWorldNeedsUpdate,this.layers.mask=e.layers.mask,this.visible=e.visible,this.castShadow=e.castShadow,this.receiveShadow=e.receiveShadow,this.frustumCulled=e.frustumCulled,this.renderOrder=e.renderOrder,this.static=e.static,this.animations=e.animations.slice(),this.userData=JSON.parse(JSON.stringify(e.userData)),t===!0)for(let n=0;n<e.children.length;n++){let i=e.children[n];this.add(i.clone())}return this}dispose(){this.dispatchEvent({type:"dispose"})}}jt.DEFAULT_UP=new C(0,1,0);jt.DEFAULT_MATRIX_AUTO_UPDATE=!0;jt.DEFAULT_MATRIX_WORLD_AUTO_UPDATE=!0;class Yt extends jt{constructor(){super();this.isGroup=!0,this.type="Group"}}var Gd={type:"move"};class cr{constructor(){this._targetRay=null,this._grip=null,this._hand=null}getHandSpace(){if(this._hand===null)this._hand=new Yt,this._hand.matrixAutoUpdate=!1,this._hand.visible=!1,this._hand.joints={},this._hand.inputState={pinching:!1};return this._hand}getTargetRaySpace(){if(this._targetRay===null)this._targetRay=new Yt,this._targetRay.matrixAutoUpdate=!1,this._targetRay.visible=!1,this._targetRay.hasLinearVelocity=!1,this._targetRay.linearVelocity=new C,this._targetRay.hasAngularVelocity=!1,this._targetRay.angularVelocity=new C;return this._targetRay}getGripSpace(){if(this._grip===null)this._grip=new Yt,this._grip.matrixAutoUpdate=!1,this._grip.visible=!1,this._grip.hasLinearVelocity=!1,this._grip.linearVelocity=new C,this._grip.hasAngularVelocity=!1,this._grip.angularVelocity=new C,this._grip.eventsEnabled=!1;return this._grip}dispatchEvent(e){if(this._targetRay!==null)this._targetRay.dispatchEvent(e);if(this._grip!==null)this._grip.dispatchEvent(e);if(this._hand!==null)this._hand.dispatchEvent(e);return this}connect(e){if(e&&e.hand){let t=this._hand;if(t)for(let n of e.hand.values())this._getHandJoint(t,n)}return this.dispatchEvent({type:"connected",data:e}),this}disconnect(e){if(this.dispatchEvent({type:"disconnected",data:e}),this._targetRay!==null)this._targetRay.visible=!1;if(this._grip!==null)this._grip.visible=!1;if(this._hand!==null)this._hand.visible=!1;return this}update(e,t,n){let i=null,s=null,r=null,a=this._targetRay,o=this._grip,l=this._hand;if(e&&t.session.visibilityState!=="visible-blurred"){if(l&&e.hand){r=!0;for(let _ of e.hand.values()){let S=t.getJointPose(_,n),p=this._getHandJoint(l,_);if(S!==null)p.matrix.fromArray(S.transform.matrix),p.matrix.decompose(p.position,p.quaternion,p.scale),p.matrixWorldNeedsUpdate=!0,p.jointRadius=S.radius;p.visible=S!==null}let c=l.joints["index-finger-tip"],h=l.joints["thumb-tip"],d=c.position.distanceTo(h.position),u=0.02,f=0.005;if(l.inputState.pinching&&d>u+f)l.inputState.pinching=!1,this.dispatchEvent({type:"pinchend",handedness:e.handedness,target:this});else if(!l.inputState.pinching&&d<=u-f)l.inputState.pinching=!0,this.dispatchEvent({type:"pinchstart",handedness:e.handedness,target:this})}else if(o!==null&&e.gripSpace){if(s=t.getPose(e.gripSpace,n),s!==null){if(o.matrix.fromArray(s.transform.matrix),o.matrix.decompose(o.position,o.quaternion,o.scale),o.matrixWorldNeedsUpdate=!0,s.linearVelocity)o.hasLinearVelocity=!0,o.linearVelocity.copy(s.linearVelocity);else o.hasLinearVelocity=!1;if(s.angularVelocity)o.hasAngularVelocity=!0,o.angularVelocity.copy(s.angularVelocity);else o.hasAngularVelocity=!1;if(o.eventsEnabled)o.dispatchEvent({type:"gripUpdated",data:e,target:this})}}if(a!==null){if(i=t.getPose(e.targetRaySpace,n),i===null&&s!==null)i=s;if(i!==null){if(a.matrix.fromArray(i.transform.matrix),a.matrix.decompose(a.position,a.quaternion,a.scale),a.matrixWorldNeedsUpdate=!0,i.linearVelocity)a.hasLinearVelocity=!0,a.linearVelocity.copy(i.linearVelocity);else a.hasLinearVelocity=!1;if(i.angularVelocity)a.hasAngularVelocity=!0,a.angularVelocity.copy(i.angularVelocity);else a.hasAngularVelocity=!1;this.dispatchEvent(Gd)}}}if(a!==null)a.visible=i!==null;if(o!==null)o.visible=s!==null;if(l!==null)l.visible=r!==null;return this}_getHandJoint(e,t){if(e.joints[t.jointName]===void 0){let n=new Yt;n.matrixAutoUpdate=!1,n.visible=!1,e.joints[t.jointName]=n,e.add(n)}return e.joints[t.jointName]}}var iu={aliceblue:15792383,antiquewhite:16444375,aqua:65535,aquamarine:8388564,azure:15794175,beige:16119260,bisque:16770244,black:0,blanchedalmond:16772045,blue:255,blueviolet:9055202,brown:10824234,burlywood:14596231,cadetblue:6266528,chartreuse:8388352,chocolate:13789470,coral:16744272,cornflowerblue:6591981,cornsilk:16775388,crimson:14423100,cyan:65535,darkblue:139,darkcyan:35723,darkgoldenrod:12092939,darkgray:11119017,darkgreen:25600,darkgrey:11119017,darkkhaki:12433259,darkmagenta:9109643,darkolivegreen:5597999,darkorange:16747520,darkorchid:10040012,darkred:9109504,darksalmon:15308410,darkseagreen:9419919,darkslateblue:4734347,darkslategray:3100495,darkslategrey:3100495,darkturquoise:52945,darkviolet:9699539,deeppink:16716947,deepskyblue:49151,dimgray:6908265,dimgrey:6908265,dodgerblue:2003199,firebrick:11674146,floralwhite:16775920,forestgreen:2263842,fuchsia:16711935,gainsboro:14474460,ghostwhite:16316671,gold:16766720,goldenrod:14329120,gray:8421504,green:32768,greenyellow:11403055,grey:8421504,honeydew:15794160,hotpink:16738740,indianred:13458524,indigo:4915330,ivory:16777200,khaki:15787660,lavender:15132410,lavenderblush:16773365,lawngreen:8190976,lemonchiffon:16775885,lightblue:11393254,lightcoral:15761536,lightcyan:14745599,lightgoldenrodyellow:16448210,lightgray:13882323,lightgreen:9498256,lightgrey:13882323,lightpink:16758465,lightsalmon:16752762,lightseagreen:2142890,lightskyblue:8900346,lightslategray:7833753,lightslategrey:7833753,lightsteelblue:11584734,lightyellow:16777184,lime:65280,limegreen:3329330,linen:16445670,magenta:16711935,maroon:8388608,mediumaquamarine:6737322,mediumblue:205,mediumorchid:12211667,mediumpurple:9662683,mediumseagreen:3978097,mediumslateblue:8087790,mediumspringgreen:64154,mediumturquoise:4772300,mediumvioletred:13047173,midnightblue:1644912,mintcream:16121850,mistyrose:16770273,moccasin:16770229,navajowhite:16768685,navy:128,oldlace:16643558,olive:8421376,olivedrab:7048739,orange:16753920,orangered:16729344,orchid:14315734,palegoldenrod:15657130,palegreen:10025880,paleturquoise:11529966,palevioletred:14381203,papayawhip:16773077,peachpuff:16767673,peru:13468991,pink:16761035,plum:14524637,powderblue:11591910,purple:8388736,rebeccapurple:6697881,red:16711680,rosybrown:12357519,royalblue:4286945,saddlebrown:9127187,salmon:16416882,sandybrown:16032864,seagreen:3050327,seashell:16774638,sienna:10506797,silver:12632256,skyblue:8900331,slateblue:6970061,slategray:7372944,slategrey:7372944,snow:16775930,springgreen:65407,steelblue:4620980,tan:13808780,teal:32896,thistle:14204888,tomato:16737095,turquoise:4251856,violet:15631086,wheat:16113331,white:16777215,whitesmoke:16119285,yellow:16776960,yellowgreen:10145074},fi={h:0,s:0,l:0},Dr={h:0,s:0,l:0};function eo(e,t,n){if(n<0)n+=1;if(n>1)n-=1;if(n<0.16666666666666666)return e+(t-e)*6*n;if(n<0.5)return t;if(n<0.6666666666666666)return e+(t-e)*6*(0.6666666666666666-n);return e}class Ve{constructor(e,t,n){return this.isColor=!0,this.r=1,this.g=1,this.b=1,this.set(e,t,n)}set(e,t,n){if(t===void 0&&n===void 0){let i=e;if(i&&i.isColor)this.copy(i);else if(typeof i==="number")this.setHex(i);else if(typeof i==="string")this.setStyle(i)}else this.setRGB(e,t,n);return this}setScalar(e){return this.r=e,this.g=e,this.b=e,this}setHex(e,t="srgb"){return e=Math.floor(e),this.r=(e>>16&255)/255,this.g=(e>>8&255)/255,this.b=(e&255)/255,mt.colorSpaceToWorking(this,t),this}setRGB(e,t,n,i=mt.workingColorSpace){return this.r=e,this.g=t,this.b=n,mt.colorSpaceToWorking(this,i),this}setHSL(e,t,n,i=mt.workingColorSpace){if(e=Tl(e,1),t=dt(t,0,1),n=dt(n,0,1),t===0)this.r=this.g=this.b=n;else{let s=n<=0.5?n*(1+t):n+t-n*t,r=2*n-s;this.r=eo(r,s,e+0.3333333333333333),this.g=eo(r,s,e),this.b=eo(r,s,e-0.3333333333333333)}return mt.colorSpaceToWorking(this,i),this}setStyle(e,t="srgb"){function n(s){if(s===void 0)return;if(parseFloat(s)<1)Je("Color: Alpha component of "+e+" will be ignored.")}let i;if(i=/^(\w+)\(([^\)]*)\)/.exec(e)){let s,r=i[1],a=i[2];switch(r){case"rgb":case"rgba":if(s=/^\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*(\d+(?:\.\d+)?|\.\d+)\s*)?$/.exec(a))return n(s[4]),this.setRGB(Math.min(255,parseInt(s[1],10))/255,Math.min(255,parseInt(s[2],10))/255,Math.min(255,parseInt(s[3],10))/255,t);if(s=/^\s*(\d+(?:\.\d+)?|\.\d+)\%\s*,\s*(\d+(?:\.\d+)?|\.\d+)\%\s*,\s*(\d+(?:\.\d+)?|\.\d+)\%\s*(?:,\s*(\d+(?:\.\d+)?|\.\d+)\s*)?$/.exec(a))return n(s[4]),this.setRGB(Math.min(100,parseFloat(s[1]))/100,Math.min(100,parseFloat(s[2]))/100,Math.min(100,parseFloat(s[3]))/100,t);break;case"hsl":case"hsla":if(s=/^\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*,\s*(\d+(?:\.\d+)?|\.\d+)\%\s*,\s*(\d+(?:\.\d+)?|\.\d+)\%\s*(?:,\s*(\d+(?:\.\d+)?|\.\d+)\s*)?$/.exec(a))return n(s[4]),this.setHSL(parseFloat(s[1])/360,parseFloat(s[2])/100,parseFloat(s[3])/100,t);break;default:Je("Color: Unknown color model "+e)}}else if(i=/^\#([A-Fa-f\d]+)$/.exec(e)){let s=i[1],r=s.length;if(r===3)return this.setRGB(parseInt(s.charAt(0),16)/15,parseInt(s.charAt(1),16)/15,parseInt(s.charAt(2),16)/15,t);else if(r===6)return this.setHex(parseInt(s,16),t);else Je("Color: Invalid hex color "+e)}else if(e&&e.length>0)return this.setColorName(e,t);return this}setColorName(e,t="srgb"){let n=iu[e.toLowerCase()];if(n!==void 0)this.setHex(n,t);else Je("Color: Unknown color "+e);return this}clone(){return new this.constructor(this.r,this.g,this.b)}copy(e){return this.r=e.r,this.g=e.g,this.b=e.b,this}copySRGBToLinear(e){return this.r=si(e.r),this.g=si(e.g),this.b=si(e.b),this}copyLinearToSRGB(e){return this.r=ms(e.r),this.g=ms(e.g),this.b=ms(e.b),this}convertSRGBToLinear(){return this.copySRGBToLinear(this),this}convertLinearToSRGB(){return this.copyLinearToSRGB(this),this}getHex(e="srgb"){return mt.workingToColorSpace(ln.copy(this),e),Math.round(dt(ln.r*255,0,255))*65536+Math.round(dt(ln.g*255,0,255))*256+Math.round(dt(ln.b*255,0,255))}getHexString(e="srgb"){return("000000"+this.getHex(e).toString(16)).slice(-6)}getHSL(e,t=mt.workingColorSpace){mt.workingToColorSpace(ln.copy(this),t);let{r:n,g:i,b:s}=ln,r=Math.max(n,i,s),a=Math.min(n,i,s),o,l,c=(a+r)/2;if(a===r)o=0,l=0;else{let h=r-a;switch(l=c<=0.5?h/(r+a):h/(2-r-a),r){case n:o=(i-s)/h+(i<s?6:0);break;case i:o=(s-n)/h+2;break;case s:o=(n-i)/h+4;break}o/=6}return e.h=o,e.s=l,e.l=c,e}getRGB(e,t=mt.workingColorSpace){return mt.workingToColorSpace(ln.copy(this),t),e.r=ln.r,e.g=ln.g,e.b=ln.b,e}getStyle(e="srgb"){mt.workingToColorSpace(ln.copy(this),e);let{r:t,g:n,b:i}=ln;if(e!=="srgb")return`color(${e} ${t.toFixed(3)} ${n.toFixed(3)} ${i.toFixed(3)})`;return`rgb(${Math.round(t*255)},${Math.round(n*255)},${Math.round(i*255)})`}offsetHSL(e,t,n){return this.getHSL(fi),this.setHSL(fi.h+e,fi.s+t,fi.l+n)}add(e){return this.r+=e.r,this.g+=e.g,this.b+=e.b,this}addColors(e,t){return this.r=e.r+t.r,this.g=e.g+t.g,this.b=e.b+t.b,this}addScalar(e){return this.r+=e,this.g+=e,this.b+=e,this}sub(e){return this.r=Math.max(0,this.r-e.r),this.g=Math.max(0,this.g-e.g),this.b=Math.max(0,this.b-e.b),this}multiply(e){return this.r*=e.r,this.g*=e.g,this.b*=e.b,this}multiplyScalar(e){return this.r*=e,this.g*=e,this.b*=e,this}lerp(e,t){return this.r+=(e.r-this.r)*t,this.g+=(e.g-this.g)*t,this.b+=(e.b-this.b)*t,this}lerpColors(e,t,n){return this.r=e.r+(t.r-e.r)*n,this.g=e.g+(t.g-e.g)*n,this.b=e.b+(t.b-e.b)*n,this}lerpHSL(e,t){this.getHSL(fi),e.getHSL(Dr);let n=$s(fi.h,Dr.h,t),i=$s(fi.s,Dr.s,t),s=$s(fi.l,Dr.l,t);return this.setHSL(n,i,s),this}setFromVector3(e){return this.r=e.x,this.g=e.y,this.b=e.z,this}applyMatrix3(e){let t=this.r,n=this.g,i=this.b,s=e.elements;return this.r=s[0]*t+s[3]*n+s[6]*i,this.g=s[1]*t+s[4]*n+s[7]*i,this.b=s[2]*t+s[5]*n+s[8]*i,this}equals(e){return e.r===this.r&&e.g===this.g&&e.b===this.b}fromArray(e,t=0){return this.r=e[t],this.g=e[t+1],this.b=e[t+2],this}toArray(e=[],t=0){return e[t]=this.r,e[t+1]=this.g,e[t+2]=this.b,e}fromBufferAttribute(e,t){return this.r=e.getX(t),this.g=e.getY(t),this.b=e.getZ(t),this}toJSON(){return this.getHex()}*[Symbol.iterator](){yield this.r,yield this.g,yield this.b}}var ln=new Ve;Ve.NAMES=iu;class ma extends jt{constructor(){super();if(this.isScene=!0,this.type="Scene",this.background=null,this.environment=null,this.fog=null,this.backgroundBlurriness=0,this.backgroundIntensity=1,this.backgroundRotation=new ri,this.environmentIntensity=1,this.environmentRotation=new ri,this.overrideMaterial=null,typeof __THREE_DEVTOOLS__<"u")__THREE_DEVTOOLS__.dispatchEvent(new CustomEvent("observe",{detail:this}))}copy(e,t){return super.copy(e,t),this.background=e.background!==null?e.background.clone():null,this.environment=e.environment!==null?e.environment.clone():null,this.fog=e.fog!==null?e.fog.clone():null,this.backgroundBlurriness=e.backgroundBlurriness,this.backgroundIntensity=e.backgroundIntensity,this.backgroundRotation.copy(e.backgroundRotation),this.environmentIntensity=e.environmentIntensity,this.environmentRotation.copy(e.environmentRotation),this.overrideMaterial=e.overrideMaterial!==null?e.overrideMaterial.clone():null,this.matrixAutoUpdate=e.matrixAutoUpdate,this}toJSON(e){let t=super.toJSON(e);if(this.fog!==null)t.object.fog=this.fog.toJSON();return t.object.backgroundBlurriness=this.backgroundBlurriness,t.object.backgroundIntensity=this.backgroundIntensity,t.object.backgroundRotation=this.backgroundRotation.toArray(),t.object.environmentIntensity=this.environmentIntensity,t.object.environmentRotation=this.environmentRotation.toArray(),t}}var On=new C,ei=new C,to=new C,ti=new C,as=new C,os=new C,Nc=new C,no=new C,io=new C,so=new C,ro=new Ht,ao=new Ht,oo=new Ht;class Rn{constructor(e=new C,t=new C,n=new C){this.a=e,this.b=t,this.c=n}static getNormal(e,t,n,i){i.subVectors(n,t),On.subVectors(e,t),i.cross(On);let s=i.lengthSq();if(s>0)return i.multiplyScalar(1/Math.sqrt(s));return i.set(0,0,0)}static getBarycoord(e,t,n,i,s){On.subVectors(i,t),ei.subVectors(n,t),to.subVectors(e,t);let r=On.dot(On),a=On.dot(ei),o=On.dot(to),l=ei.dot(ei),c=ei.dot(to),h=r*l-a*a;if(h===0)return s.set(0,0,0),null;let d=1/h,u=(l*o-a*c)*d,f=(r*c-a*o)*d;return s.set(1-u-f,f,u)}static containsPoint(e,t,n,i){if(this.getBarycoord(e,t,n,i,ti)===null)return!1;return ti.x>=0&&ti.y>=0&&ti.x+ti.y<=1}static getInterpolation(e,t,n,i,s,r,a,o){if(this.getBarycoord(e,t,n,i,ti)===null){if(o.x=0,o.y=0,"z"in o)o.z=0;if("w"in o)o.w=0;return null}return o.setScalar(0),o.addScaledVector(s,ti.x),o.addScaledVector(r,ti.y),o.addScaledVector(a,ti.z),o}static getInterpolatedAttribute(e,t,n,i,s,r){return ro.setScalar(0),ao.setScalar(0),oo.setScalar(0),ro.fromBufferAttribute(e,t),ao.fromBufferAttribute(e,n),oo.fromBufferAttribute(e,i),r.setScalar(0),r.addScaledVector(ro,s.x),r.addScaledVector(ao,s.y),r.addScaledVector(oo,s.z),r}static isFrontFacing(e,t,n,i){return On.subVectors(n,t),ei.subVectors(e,t),On.cross(ei).dot(i)<0}set(e,t,n){return this.a.copy(e),this.b.copy(t),this.c.copy(n),this}setFromPointsAndIndices(e,t,n,i){return this.a.copy(e[t]),this.b.copy(e[n]),this.c.copy(e[i]),this}setFromAttributeAndIndices(e,t,n,i){return this.a.fromBufferAttribute(e,t),this.b.fromBufferAttribute(e,n),this.c.fromBufferAttribute(e,i),this}clone(){return new this.constructor().copy(this)}copy(e){return this.a.copy(e.a),this.b.copy(e.b),this.c.copy(e.c),this}getArea(){return On.subVectors(this.c,this.b),ei.subVectors(this.a,this.b),On.cross(ei).length()*0.5}getMidpoint(e){return e.addVectors(this.a,this.b).add(this.c).multiplyScalar(0.3333333333333333)}getNormal(e){return Rn.getNormal(this.a,this.b,this.c,e)}getPlane(e){return e.setFromCoplanarPoints(this.a,this.b,this.c)}getBarycoord(e,t){return Rn.getBarycoord(e,this.a,this.b,this.c,t)}getInterpolation(e,t,n,i,s){return Rn.getInterpolation(e,this.a,this.b,this.c,t,n,i,s)}containsPoint(e){return Rn.containsPoint(e,this.a,this.b,this.c)}isFrontFacing(e){return Rn.isFrontFacing(this.a,this.b,this.c,e)}intersectsBox(e){return e.intersectsTriangle(this)}closestPointToPoint(e,t){let n=this.a,i=this.b,s=this.c,r,a;as.subVectors(i,n),os.subVectors(s,n),no.subVectors(e,n);let o=as.dot(no),l=os.dot(no);if(o<=0&&l<=0)return t.copy(n);io.subVectors(e,i);let c=as.dot(io),h=os.dot(io);if(c>=0&&h<=c)return t.copy(i);let d=o*h-c*l;if(d<=0&&o>=0&&c<=0&&o-c>0)return r=o/(o-c),t.copy(n).addScaledVector(as,r);so.subVectors(e,s);let u=as.dot(so),f=os.dot(so);if(f>=0&&u<=f)return t.copy(s);let _=u*l-o*f;if(_<=0&&l>=0&&f<=0)return a=l/(l-f),t.copy(n).addScaledVector(os,a);let S=c*f-u*h;if(S<=0&&h-c>=0&&u-f>=0)return Nc.subVectors(s,i),a=(h-c)/(h-c+(u-f)),t.copy(i).addScaledVector(Nc,a);let p=1/(S+_+d);return r=_*p,a=d*p,t.copy(n).addScaledVector(as,r).addScaledVector(os,a)}equals(e){return e.a.equals(this.a)&&e.b.equals(this.b)&&e.c.equals(this.c)}}class Xi{constructor(e=new C(1/0,1/0,1/0),t=new C(-1/0,-1/0,-1/0)){this.isBox3=!0,this.min=e,this.max=t}set(e,t){return this.min.copy(e),this.max.copy(t),this}setFromArray(e){this.makeEmpty();for(let t=0,n=e.length;t<n;t+=3)this.expandByPoint(Bn.fromArray(e,t));return this}setFromBufferAttribute(e){this.makeEmpty();for(let t=0,n=e.count;t<n;t++)this.expandByPoint(Bn.fromBufferAttribute(e,t));return this}setFromPoints(e){this.makeEmpty();for(let t=0,n=e.length;t<n;t++)this.expandByPoint(e[t]);return this}setFromCenterAndSize(e,t){let n=Bn.copy(t).multiplyScalar(0.5);return this.min.copy(e).sub(n),this.max.copy(e).add(n),this}setFromObject(e,t=!1){return this.makeEmpty(),this.expandByObject(e,t)}clone(){return new this.constructor().copy(this)}copy(e){return this.min.copy(e.min),this.max.copy(e.max),this}makeEmpty(){return this.min.x=this.min.y=this.min.z=1/0,this.max.x=this.max.y=this.max.z=-1/0,this}isEmpty(){return this.max.x<this.min.x||this.max.y<this.min.y||this.max.z<this.min.z}getCenter(e){return this.isEmpty()?e.set(0,0,0):e.addVectors(this.min,this.max).multiplyScalar(0.5)}getSize(e){return this.isEmpty()?e.set(0,0,0):e.subVectors(this.max,this.min)}expandByPoint(e){return this.min.min(e),this.max.max(e),this}expandByVector(e){return this.min.sub(e),this.max.add(e),this}expandByScalar(e){return this.min.addScalar(-e),this.max.addScalar(e),this}expandByObject(e,t=!1){e.updateWorldMatrix(!1,!1);let n=e.geometry;if(n!==void 0){let s=n.getAttribute("position");if(t===!0&&s!==void 0&&e.isInstancedMesh!==!0&&e.isBatchedMesh!==!0)for(let r=0,a=s.count;r<a;r++){if(e.isMesh===!0)e.getVertexPosition(r,Bn);else Bn.fromBufferAttribute(s,r);Bn.applyMatrix4(e.matrixWorld),this.expandByPoint(Bn)}else{if(e.boundingBox!==void 0){if(e.boundingBox===null)e.computeBoundingBox();Ur.copy(e.boundingBox)}else{if(n.boundingBox===null)n.computeBoundingBox();Ur.copy(n.boundingBox)}Ur.applyMatrix4(e.matrixWorld),this.union(Ur)}}let i=e.children;for(let s=0,r=i.length;s<r;s++)this.expandByObject(i[s],t);return this}containsPoint(e){return e.x>=this.min.x&&e.x<=this.max.x&&e.y>=this.min.y&&e.y<=this.max.y&&e.z>=this.min.z&&e.z<=this.max.z}containsBox(e){return this.min.x<=e.min.x&&e.max.x<=this.max.x&&this.min.y<=e.min.y&&e.max.y<=this.max.y&&this.min.z<=e.min.z&&e.max.z<=this.max.z}getParameter(e,t){return t.set((e.x-this.min.x)/(this.max.x-this.min.x),(e.y-this.min.y)/(this.max.y-this.min.y),(e.z-this.min.z)/(this.max.z-this.min.z))}intersectsBox(e){return e.max.x>=this.min.x&&e.min.x<=this.max.x&&e.max.y>=this.min.y&&e.min.y<=this.max.y&&e.max.z>=this.min.z&&e.min.z<=this.max.z}intersectsSphere(e){return this.clampPoint(e.center,Bn),Bn.distanceToSquared(e.center)<=e.radius*e.radius}intersectsPlane(e){let t,n;if(e.normal.x>0)t=e.normal.x*this.min.x,n=e.normal.x*this.max.x;else t=e.normal.x*this.max.x,n=e.normal.x*this.min.x;if(e.normal.y>0)t+=e.normal.y*this.min.y,n+=e.normal.y*this.max.y;else t+=e.normal.y*this.max.y,n+=e.normal.y*this.min.y;if(e.normal.z>0)t+=e.normal.z*this.min.z,n+=e.normal.z*this.max.z;else t+=e.normal.z*this.max.z,n+=e.normal.z*this.min.z;return t<=-e.constant&&n>=-e.constant}intersectsTriangle(e){if(this.isEmpty())return!1;this.getCenter(Xs),Fr.subVectors(this.max,Xs),ls.subVectors(e.a,Xs),cs.subVectors(e.b,Xs),hs.subVectors(e.c,Xs),pi.subVectors(cs,ls),mi.subVectors(hs,cs),Li.subVectors(ls,hs);let t=[0,-pi.z,pi.y,0,-mi.z,mi.y,0,-Li.z,Li.y,pi.z,0,-pi.x,mi.z,0,-mi.x,Li.z,0,-Li.x,-pi.y,pi.x,0,-mi.y,mi.x,0,-Li.y,Li.x,0];if(!lo(t,ls,cs,hs,Fr))return!1;if(t=[1,0,0,0,1,0,0,0,1],!lo(t,ls,cs,hs,Fr))return!1;return Or.crossVectors(pi,mi),t=[Or.x,Or.y,Or.z],lo(t,ls,cs,hs,Fr)}clampPoint(e,t){return t.copy(e).clamp(this.min,this.max)}distanceToPoint(e){return this.clampPoint(e,Bn).distanceTo(e)}getBoundingSphere(e){if(this.isEmpty())e.makeEmpty();else this.getCenter(e.center),e.radius=this.getSize(Bn).length()*0.5;return e}intersect(e){if(this.min.max(e.min),this.max.min(e.max),this.isEmpty())this.makeEmpty();return this}union(e){return this.min.min(e.min),this.max.max(e.max),this}applyMatrix4(e){if(this.isEmpty())return this;return ni[0].set(this.min.x,this.min.y,this.min.z).applyMatrix4(e),ni[1].set(this.min.x,this.min.y,this.max.z).applyMatrix4(e),ni[2].set(this.min.x,this.max.y,this.min.z).applyMatrix4(e),ni[3].set(this.min.x,this.max.y,this.max.z).applyMatrix4(e),ni[4].set(this.max.x,this.min.y,this.min.z).applyMatrix4(e),ni[5].set(this.max.x,this.min.y,this.max.z).applyMatrix4(e),ni[6].set(this.max.x,this.max.y,this.min.z).applyMatrix4(e),ni[7].set(this.max.x,this.max.y,this.max.z).applyMatrix4(e),this.setFromPoints(ni),this}translate(e){return this.min.add(e),this.max.add(e),this}equals(e){return e.min.equals(this.min)&&e.max.equals(this.max)}toJSON(){return{min:this.min.toArray(),max:this.max.toArray()}}fromJSON(e){return this.min.fromArray(e.min),this.max.fromArray(e.max),this}}var ni=[new C,new C,new C,new C,new C,new C,new C,new C],Bn=new C,Ur=new Xi,ls=new C,cs=new C,hs=new C,pi=new C,mi=new C,Li=new C,Xs=new C,Fr=new C,Or=new C,Ni=new C;function lo(e,t,n,i,s){for(let r=0,a=e.length-3;r<=a;r+=3){Ni.fromArray(e,r);let o=s.x*Math.abs(Ni.x)+s.y*Math.abs(Ni.y)+s.z*Math.abs(Ni.z),l=t.dot(Ni),c=n.dot(Ni),h=i.dot(Ni);if(Math.max(-Math.max(l,c,h),Math.min(l,c,h))>o)return!1}return!0}var qt=new C,Br=new ve,kd=0;class en extends li{constructor(e,t,n=!1){super();if(Array.isArray(e))throw TypeError("THREE.BufferAttribute: array should be a Typed Array.");this.isBufferAttribute=!0,Object.defineProperty(this,"id",{value:kd++}),this.name="",this.array=e,this.itemSize=t,this.count=e!==void 0?e.length/t:0,this.normalized=n,this.usage=35044,this.updateRanges=[],this.gpuType=1015,this.version=0,this._normalizationScale=e!==void 0?Al(e):void 0}onUploadCallback(){}set needsUpdate(e){if(e===!0)this.version++}setUsage(e){return this.usage=e,this}addUpdateRange(e,t){this.updateRanges.push({start:e,count:t})}clearUpdateRanges(){this.updateRanges.length=0}copy(e){return this.name=e.name,this.array=new e.array.constructor(e.array),this.itemSize=e.itemSize,this.count=e.count,this.normalized=e.normalized,this.usage=e.usage,this.gpuType=e.gpuType,this._normalizationScale=e._normalizationScale,this}copyAt(e,t,n){e*=this.itemSize,n*=t.itemSize;for(let i=0,s=this.itemSize;i<s;i++)this.array[e+i]=t.array[n+i];return this}copyArray(e){return this.array.set(e),this}applyMatrix3(e){if(this.itemSize===2)for(let t=0,n=this.count;t<n;t++)Br.fromBufferAttribute(this,t),Br.applyMatrix3(e),this.setXY(t,Br.x,Br.y);else if(this.itemSize===3)for(let t=0,n=this.count;t<n;t++)qt.fromBufferAttribute(this,t),qt.applyMatrix3(e),this.setXYZ(t,qt.x,qt.y,qt.z);return this}applyMatrix4(e){for(let t=0,n=this.count;t<n;t++)qt.fromBufferAttribute(this,t),qt.applyMatrix4(e),this.setXYZ(t,qt.x,qt.y,qt.z);return this}applyNormalMatrix(e){for(let t=0,n=this.count;t<n;t++)qt.fromBufferAttribute(this,t),qt.applyNormalMatrix(e),this.setXYZ(t,qt.x,qt.y,qt.z);return this}transformDirection(e){for(let t=0,n=this.count;t<n;t++)qt.fromBufferAttribute(this,t),qt.transformDirection(e),this.setXYZ(t,qt.x,qt.y,qt.z);return this}set(e,t=0){return this.array.set(e,t),this}getComponent(e,t){let n=this.array[e*this.itemSize+t];if(this.normalized)n=this._denormalize(n);return n}setComponent(e,t,n){if(this.normalized)n=this._normalize(n);return this.array[e*this.itemSize+t]=n,this}getX(e){let t=this.array[e*this.itemSize];if(this.normalized)t=this._denormalize(t);return t}setX(e,t){if(this.normalized)t=this._normalize(t);return this.array[e*this.itemSize]=t,this}getY(e){let t=this.array[e*this.itemSize+1];if(this.normalized)t=this._denormalize(t);return t}setY(e,t){if(this.normalized)t=this._normalize(t);return this.array[e*this.itemSize+1]=t,this}getZ(e){let t=this.array[e*this.itemSize+2];if(this.normalized)t=this._denormalize(t);return t}setZ(e,t){if(this.normalized)t=this._normalize(t);return this.array[e*this.itemSize+2]=t,this}getW(e){let t=this.array[e*this.itemSize+3];if(this.normalized)t=this._denormalize(t);return t}setW(e,t){if(this.normalized)t=this._normalize(t);return this.array[e*this.itemSize+3]=t,this}setXY(e,t,n){if(e*=this.itemSize,this.normalized)t=this._normalize(t),n=this._normalize(n);return this.array[e+0]=t,this.array[e+1]=n,this}setXYZ(e,t,n,i){if(e*=this.itemSize,this.normalized)t=this._normalize(t),n=this._normalize(n),i=this._normalize(i);return this.array[e+0]=t,this.array[e+1]=n,this.array[e+2]=i,this}setXYZW(e,t,n,i,s){if(e*=this.itemSize,this.normalized)t=this._normalize(t),n=this._normalize(n),i=this._normalize(i),s=this._normalize(s);return this.array[e+0]=t,this.array[e+1]=n,this.array[e+2]=i,this.array[e+3]=s,this}onUpload(e){return this.onUploadCallback=e,this}clone(){return new this.constructor(this.array,this.itemSize).copy(this)}toJSON(){let e={itemSize:this.itemSize,type:this.array.constructor.name,array:Array.from(this.array),normalized:this.normalized};return e.name=this.name,e.usage=this.usage,e.gpuType=this.gpuType,e}dispose(){this.dispatchEvent({type:"dispose"})}_denormalize(e){let t=this._normalizationScale;return t!==void 0?Math.max(e/t,-1):tu(e,this.array)}_normalize(e){let t=this._normalizationScale;return t!==void 0?Math.round(e*t):nu(e,this.array)}}class ga extends en{constructor(e,t,n){super(new Uint16Array(e),t,n)}}class _a extends en{constructor(e,t,n){super(new Uint32Array(e),t,n)}}class Dt extends en{constructor(e,t,n){super(new Float32Array(e),t,n)}}var Hd=new Xi,qs=new C,co=new C;class ws{constructor(e=new C,t=-1){this.isSphere=!0,this.center=e,this.radius=t}set(e,t){return this.center.copy(e),this.radius=t,this}setFromPoints(e,t){let n=this.center;if(t!==void 0)n.copy(t);else Hd.setFromPoints(e).getCenter(n);let i=0;for(let s=0,r=e.length;s<r;s++)i=Math.max(i,n.distanceToSquared(e[s]));return this.radius=Math.sqrt(i),this}copy(e){return this.center.copy(e.center),this.radius=e.radius,this}isEmpty(){return this.radius<0}makeEmpty(){return this.center.set(0,0,0),this.radius=-1,this}containsPoint(e){return e.distanceToSquared(this.center)<=this.radius*this.radius}distanceToPoint(e){return e.distanceTo(this.center)-this.radius}intersectsSphere(e){let t=this.radius+e.radius;return e.center.distanceToSquared(this.center)<=t*t}intersectsBox(e){return e.intersectsSphere(this)}intersectsPlane(e){return Math.abs(e.distanceToPoint(this.center))<=this.radius}clampPoint(e,t){let n=this.center.distanceToSquared(e);if(t.copy(e),n>this.radius*this.radius)t.sub(this.center).normalize(),t.multiplyScalar(this.radius).add(this.center);return t}getBoundingBox(e){if(this.isEmpty())return e.makeEmpty(),e;return e.set(this.center,this.center),e.expandByScalar(this.radius),e}applyMatrix4(e){return this.center.applyMatrix4(e),this.radius=this.radius*e.getMaxScaleOnAxis(),this}translate(e){return this.center.add(e),this}expandByPoint(e){if(this.isEmpty())return this.center.copy(e),this.radius=0,this;qs.subVectors(e,this.center);let t=qs.lengthSq();if(t>this.radius*this.radius){let n=Math.sqrt(t),i=(n-this.radius)*0.5;this.center.addScaledVector(qs,i/n),this.radius+=i}return this}union(e){if(e.isEmpty())return this;if(this.isEmpty())return this.copy(e),this;if(this.center.equals(e.center)===!0)this.radius=Math.max(this.radius,e.radius);else co.subVectors(e.center,this.center).setLength(e.radius),this.expandByPoint(qs.copy(e.center).add(co)),this.expandByPoint(qs.copy(e.center).sub(co));return this}equals(e){return e.center.equals(this.center)&&e.radius===this.radius}clone(){return new this.constructor().copy(this)}toJSON(){return{radius:this.radius,center:this.center.toArray()}}fromJSON(e){return this.radius=e.radius,this.center.fromArray(e.center),this}}var Wd=0,An=new Et,ho=new jt,us=new C,Sn=new Xi,Zs=new Xi,Qt=new C;class tn extends li{constructor(){super();this.isBufferGeometry=!0,Object.defineProperty(this,"id",{value:Wd++}),this.uuid=Vi(),this.name="",this.type="BufferGeometry",this.index=null,this.indirect=null,this.indirectOffset=0,this.attributes={},this.morphAttributes={},this.morphTargetsRelative=!1,this.groups=[],this.boundingBox=null,this.boundingSphere=null,this.drawRange={start:0,count:1/0},this.userData={},this._transformed=!1}getIndex(){return this.index}setIndex(e){if(Array.isArray(e))this.index=new((pd(e))?_a:ga)(e,1);else this.index=e;return this}setIndirect(e,t=0){return this.indirect=e,this.indirectOffset=t,this}getIndirect(){return this.indirect}getAttribute(e){return this.attributes[e]}setAttribute(e,t){return this.attributes[e]=t,this}deleteAttribute(e){return delete this.attributes[e],this}hasAttribute(e){return this.attributes[e]!==void 0}addGroup(e,t,n=0){this.groups.push({start:e,count:t,materialIndex:n})}clearGroups(){this.groups=[]}setDrawRange(e,t){this.drawRange.start=e,this.drawRange.count=t}applyMatrix4(e){let t=this.attributes.position;if(t!==void 0)t.applyMatrix4(e),t.needsUpdate=!0;let n=this.attributes.normal;if(n!==void 0){let s=new it().getNormalMatrix(e);n.applyNormalMatrix(s),n.needsUpdate=!0}let i=this.attributes.tangent;if(i!==void 0)i.transformDirection(e),i.needsUpdate=!0;if(this.boundingBox!==null)this.computeBoundingBox();if(this.boundingSphere!==null)this.computeBoundingSphere();return this._transformed=!0,this}applyQuaternion(e){return An.makeRotationFromQuaternion(e),this.applyMatrix4(An),this}rotateX(e){return An.makeRotationX(e),this.applyMatrix4(An),this}rotateY(e){return An.makeRotationY(e),this.applyMatrix4(An),this}rotateZ(e){return An.makeRotationZ(e),this.applyMatrix4(An),this}translate(e,t,n){return An.makeTranslation(e,t,n),this.applyMatrix4(An),this}scale(e,t,n){return An.makeScale(e,t,n),this.applyMatrix4(An),this}lookAt(e){return ho.lookAt(e),ho.updateMatrix(),this.applyMatrix4(ho.matrix),this}center(){return this.computeBoundingBox(),this.boundingBox.getCenter(us).negate(),this.translate(us.x,us.y,us.z),this}setFromPoints(e){let t=this.getAttribute("position");if(t===void 0){let n=[];for(let i=0,s=e.length;i<s;i++){let r=e[i];n.push(r.x,r.y,r.z||0)}this.setAttribute("position",new Dt(n,3))}else{let n=Math.min(e.length,t.count);for(let i=0;i<n;i++){let s=e[i];t.setXYZ(i,s.x,s.y,s.z||0)}if(e.length>t.count)Je("BufferGeometry: Buffer size too small for points data. Use .dispose() and create a new geometry.");t.needsUpdate=!0}return this}computeBoundingBox(){if(this.boundingBox===null)this.boundingBox=new Xi;let e=this.attributes.position,t=this.morphAttributes.position;if(e&&e.isGLBufferAttribute){Ke("BufferGeometry.computeBoundingBox(): GLBufferAttribute requires a manual bounding box.",this),this.boundingBox.set(new C(-1/0,-1/0,-1/0),new C(1/0,1/0,1/0));return}if(e!==void 0){if(this.boundingBox.setFromBufferAttribute(e),t)for(let n=0,i=t.length;n<i;n++){let s=t[n];if(Sn.setFromBufferAttribute(s),this.morphTargetsRelative)Qt.addVectors(this.boundingBox.min,Sn.min),this.boundingBox.expandByPoint(Qt),Qt.addVectors(this.boundingBox.max,Sn.max),this.boundingBox.expandByPoint(Qt);else this.boundingBox.expandByPoint(Sn.min),this.boundingBox.expandByPoint(Sn.max)}}else this.boundingBox.makeEmpty();if(isNaN(this.boundingBox.min.x)||isNaN(this.boundingBox.min.y)||isNaN(this.boundingBox.min.z))Ke('BufferGeometry.computeBoundingBox(): Computed min/max have NaN values. The "position" attribute is likely to have NaN values.',this)}computeBoundingSphere(){if(this.boundingSphere===null)this.boundingSphere=new ws;let e=this.attributes.position,t=this.morphAttributes.position;if(e&&e.isGLBufferAttribute){Ke("BufferGeometry.computeBoundingSphere(): GLBufferAttribute requires a manual bounding sphere.",this),this.boundingSphere.set(new C,1/0);return}if(e){let n=this.boundingSphere.center;if(Sn.setFromBufferAttribute(e),t)for(let s=0,r=t.length;s<r;s++){let a=t[s];if(Zs.setFromBufferAttribute(a),this.morphTargetsRelative)Qt.addVectors(Sn.min,Zs.min),Sn.expandByPoint(Qt),Qt.addVectors(Sn.max,Zs.max),Sn.expandByPoint(Qt);else Sn.expandByPoint(Zs.min),Sn.expandByPoint(Zs.max)}Sn.getCenter(n);let i=0;for(let s=0,r=e.count;s<r;s++)Qt.fromBufferAttribute(e,s),i=Math.max(i,n.distanceToSquared(Qt));if(t)for(let s=0,r=t.length;s<r;s++){let a=t[s],o=this.morphTargetsRelative;for(let l=0,c=a.count;l<c;l++){if(Qt.fromBufferAttribute(a,l),o)us.fromBufferAttribute(e,l),Qt.add(us);i=Math.max(i,n.distanceToSquared(Qt))}}if(this.boundingSphere.radius=Math.sqrt(i),isNaN(this.boundingSphere.radius))Ke('BufferGeometry.computeBoundingSphere(): Computed radius is NaN. The "position" attribute is likely to have NaN values.',this)}}computeTangents(){let e=this.index,t=this.attributes;if(e===null||t.position===void 0||t.normal===void 0||t.uv===void 0){Ke("BufferGeometry: .computeTangents() failed. Missing required attributes (index, position, normal or uv)");return}let{position:n,normal:i,uv:s}=t,r=this.getAttribute("tangent");if(r===void 0||r.count!==n.count)r=new en(new Float32Array(4*n.count),4),this.setAttribute("tangent",r);let a=[],o=[],l=new Uint8Array(n.count);for(let M=0;M<n.count;M++)a[M]=new C,o[M]=new C;let c=new C,h=new C,d=new C,u=new ve,f=new ve,_=new ve,S=new C,p=new C;function m(M,I,B){l[M]=l[I]=l[B]=1,c.fromBufferAttribute(n,M),h.fromBufferAttribute(n,I),d.fromBufferAttribute(n,B),u.fromBufferAttribute(s,M),f.fromBufferAttribute(s,I),_.fromBufferAttribute(s,B),h.sub(c),d.sub(c),f.sub(u),_.sub(u);let N=1/(f.x*_.y-_.x*f.y);if(!isFinite(N))return;S.copy(h).multiplyScalar(_.y).addScaledVector(d,-f.y).multiplyScalar(N),p.copy(d).multiplyScalar(f.x).addScaledVector(h,-_.x).multiplyScalar(N),a[M].add(S),a[I].add(S),a[B].add(S),o[M].add(p),o[I].add(p),o[B].add(p)}let b=this.groups;if(b.length===0)b=[{start:0,count:e.count}];for(let M=0,I=b.length;M<I;++M){let B=b[M],{start:N,count:G}=B;for(let j=N,A=N+G;j<A;j+=3)m(e.getX(j+0),e.getX(j+1),e.getX(j+2))}let w=new C,y=new C,E=new C,R=new C;function g(M){E.fromBufferAttribute(i,M),R.copy(E);let I=a[M];w.copy(I),w.sub(E.multiplyScalar(E.dot(I))).normalize(),y.crossVectors(R,I);let N=y.dot(o[M])<0?-1:1;r.setXYZW(M,w.x,w.y,w.z,N)}for(let M=0,I=n.count;M<I;++M)if(l[M])g(M);this._transformed=!0}computeVertexNormals(){let e=this.index,t=this.getAttribute("position");if(t!==void 0){let n=this.getAttribute("normal");if(n===void 0||n.count!==t.count)n=new en(new Float32Array(t.count*3),3),this.setAttribute("normal",n);else for(let d=0,u=n.count;d<u;d++)n.setXYZ(d,0,0,0);let i=new C,s=new C,r=new C,a=new C,o=new C,l=new C,c=new C,h=new C;if(e)for(let d=0,u=e.count;d<u;d+=3){let f=e.getX(d+0),_=e.getX(d+1),S=e.getX(d+2);i.fromBufferAttribute(t,f),s.fromBufferAttribute(t,_),r.fromBufferAttribute(t,S),c.subVectors(r,s),h.subVectors(i,s),c.cross(h),a.fromBufferAttribute(n,f),o.fromBufferAttribute(n,_),l.fromBufferAttribute(n,S),a.add(c),o.add(c),l.add(c),n.setXYZ(f,a.x,a.y,a.z),n.setXYZ(_,o.x,o.y,o.z),n.setXYZ(S,l.x,l.y,l.z)}else for(let d=0,u=t.count;d<u;d+=3)i.fromBufferAttribute(t,d+0),s.fromBufferAttribute(t,d+1),r.fromBufferAttribute(t,d+2),c.subVectors(r,s),h.subVectors(i,s),c.cross(h),n.setXYZ(d+0,c.x,c.y,c.z),n.setXYZ(d+1,c.x,c.y,c.z),n.setXYZ(d+2,c.x,c.y,c.z);this.normalizeNormals(),n.needsUpdate=!0}}normalizeNormals(){let e=this.attributes.normal;for(let t=0,n=e.count;t<n;t++)Qt.fromBufferAttribute(e,t),Qt.normalize(),e.setXYZ(t,Qt.x,Qt.y,Qt.z)}toNonIndexed(){function e(a,o){let{array:l,itemSize:c,normalized:h}=a,d=new l.constructor(o.length*c),u=0,f=0;for(let _=0,S=o.length;_<S;_++){if(a.isInterleavedBufferAttribute)u=o[_]*a.data.stride+a.offset;else u=o[_]*c;for(let p=0;p<c;p++)d[f++]=l[u++]}return new en(d,c,h)}if(this.index===null)return Je("BufferGeometry.toNonIndexed(): BufferGeometry is already non-indexed."),this;let t=new tn,n=this.index.array,i=this.attributes;for(let a in i){let o=i[a],l=e(o,n);t.setAttribute(a,l)}let s=this.morphAttributes;for(let a in s){let o=[],l=s[a];for(let c=0,h=l.length;c<h;c++){let d=l[c],u=e(d,n);o.push(u)}t.morphAttributes[a]=o}t.morphTargetsRelative=this.morphTargetsRelative;let r=this.groups;for(let a=0,o=r.length;a<o;a++){let l=r[a];t.addGroup(l.start,l.count,l.materialIndex)}return t}toJSON(){let e={metadata:{version:4.7,type:"BufferGeometry",generator:"BufferGeometry.toJSON"}};if(e.uuid=this.uuid,e.type=this.parameters!==void 0&&this._transformed===!0?"BufferGeometry":this.type,e.name=this.name,Object.keys(this.userData).length>0)e.userData=this.userData;if(this.parameters!==void 0&&this._transformed!==!0){let o=this.parameters;for(let l in o)if(o[l]!==void 0)e[l]=o[l];return e}e.data={attributes:{}};let t=this.index;if(t!==null)e.data.index={type:t.array.constructor.name,array:Array.prototype.slice.call(t.array)};let n=this.attributes;for(let o in n){let l=n[o];e.data.attributes[o]=l.toJSON(e.data)}let i={},s=!1;for(let o in this.morphAttributes){let l=this.morphAttributes[o],c=[];for(let h=0,d=l.length;h<d;h++){let u=l[h];c.push(u.toJSON(e.data))}if(c.length>0)i[o]=c,s=!0}if(s)e.data.morphAttributes=i,e.data.morphTargetsRelative=this.morphTargetsRelative;let r=this.groups;if(r.length>0)e.data.groups=JSON.parse(JSON.stringify(r));let a=this.boundingSphere;if(a!==null)e.data.boundingSphere=a.toJSON();return e}clone(){return new this.constructor().copy(this)}copy(e){this.index=null,this.attributes={},this.morphAttributes={},this.groups=[],this.boundingBox=null,this.boundingSphere=null;let t={};this.name=e.name;let n=e.index;if(n!==null)this.setIndex(n.clone());let i=e.attributes;for(let l in i){let c=i[l];this.setAttribute(l,c.clone(t))}let s=e.morphAttributes;for(let l in s){let c=[],h=s[l];for(let d=0,u=h.length;d<u;d++)c.push(h[d].clone(t));this.morphAttributes[l]=c}this.morphTargetsRelative=e.morphTargetsRelative;let r=e.groups;for(let l=0,c=r.length;l<c;l++){let h=r[l];this.addGroup(h.start,h.count,h.materialIndex)}let a=e.boundingBox;if(a!==null)this.boundingBox=a.clone();let o=e.boundingSphere;if(o!==null)this.boundingSphere=o.clone();return this.drawRange.start=e.drawRange.start,this.drawRange.count=e.drawRange.count,this.userData=e.userData,this._transformed=e._transformed,this}dispose(){this.dispatchEvent({type:"dispose"})}}var uo=new C,Vd=new C,Xd=new it;class Xn{constructor(e=new C(1,0,0),t=0){this.isPlane=!0,this.normal=e,this.constant=t}set(e,t){return this.normal.copy(e),this.constant=t,this}setComponents(e,t,n,i){return this.normal.set(e,t,n),this.constant=i,this}setFromNormalAndCoplanarPoint(e,t){return this.normal.copy(e),this.constant=-t.dot(this.normal),this}setFromCoplanarPoints(e,t,n){let i=uo.subVectors(n,t).cross(Vd.subVectors(e,t)).normalize();return this.setFromNormalAndCoplanarPoint(i,e),this}copy(e){return this.normal.copy(e.normal),this.constant=e.constant,this}normalize(){let e=1/this.normal.length();return this.normal.multiplyScalar(e),this.constant*=e,this}negate(){return this.constant*=-1,this.normal.negate(),this}distanceToPoint(e){return this.normal.dot(e)+this.constant}distanceToSphere(e){return this.distanceToPoint(e.center)-e.radius}projectPoint(e,t){return t.copy(e).addScaledVector(this.normal,-this.distanceToPoint(e))}intersectLine(e,t,n=!0){let i=e.delta(uo),s=this.normal.dot(i);if(s===0){if(this.distanceToPoint(e.start)===0)return t.copy(e.start);return null}let r=-(e.start.dot(this.normal)+this.constant)/s;if(n===!0&&(r<0||r>1))return null;return t.copy(e.start).addScaledVector(i,r)}intersectsLine(e){let t=this.distanceToPoint(e.start),n=this.distanceToPoint(e.end);return t<0&&n>0||n<0&&t>0}intersectsBox(e){return e.intersectsPlane(this)}intersectsSphere(e){return e.intersectsPlane(this)}coplanarPoint(e){return e.copy(this.normal).multiplyScalar(-this.constant)}applyMatrix4(e,t){let n=t||Xd.getNormalMatrix(e),i=this.coplanarPoint(uo).applyMatrix4(e),s=this.normal.applyMatrix3(n).normalize();return this.constant=-i.dot(s),this}translate(e){return this.constant-=e.dot(this.normal),this}equals(e){return e.normal.equals(this.normal)&&e.constant===this.constant}clone(){return new this.constructor().copy(this)}toJSON(){return{normal:this.normal.toArray(),constant:this.constant}}fromJSON(e){return this.normal.fromArray(e.normal),this.constant=e.constant,this}}var qd=0;class Gn extends li{constructor(){super();this.isMaterial=!0,Object.defineProperty(this,"id",{value:qd++}),this.uuid=Vi(),this.name="",this.type="Material",this.blending=1,this.side=0,this.vertexColors=!1,this.opacity=1,this.transparent=!1,this.alphaHash=!1,this.blendSrc=204,this.blendDst=205,this.blendEquation=100,this.blendSrcAlpha=null,this.blendDstAlpha=null,this.blendEquationAlpha=null,this.blendColor=new Ve(0,0,0),this.blendAlpha=0,this.depthFunc=3,this.depthTest=!0,this.depthWrite=!0,this.stencilWriteMask=255,this.stencilFunc=519,this.stencilRef=0,this.stencilFuncMask=255,this.stencilFail=7680,this.stencilZFail=7680,this.stencilZPass=7680,this.stencilWrite=!1,this.clippingPlanes=null,this.clipIntersection=!1,this.clipShadows=!1,this.shadowSide=null,this.colorWrite=!0,this.precision=null,this.polygonOffset=!1,this.polygonOffsetFactor=0,this.polygonOffsetUnits=0,this.dithering=!1,this.alphaToCoverage=!1,this.premultipliedAlpha=!1,this.forceSinglePass=!1,this.allowOverride=!0,this.visible=!0,this.toneMapped=!0,this.userData={},this.version=0,this._alphaTest=0}get alphaTest(){return this._alphaTest}set alphaTest(e){if(this._alphaTest>0!==e>0)this.version++;this._alphaTest=e}onBeforeRender(){}onBeforeCompile(){}customProgramCacheKey(){return this.onBeforeCompile.toString()}setValues(e){if(e===void 0)return;for(let t in e){let n=e[t];if(n===void 0){Je(`Material: parameter '${t}' has value of undefined.`);continue}let i=this[t];if(i===void 0){Je(`Material: '${t}' is not a property of THREE.${this.type}.`);continue}if(i&&i.isColor)i.set(n);else if(i&&i.isVector2&&(n&&n.isVector2)||i&&i.isEuler&&(n&&n.isEuler)||i&&i.isVector3&&(n&&n.isVector3))i.copy(n);else this[t]=n}}toJSON(e){let t=e===void 0||typeof e==="string";if(t)e={textures:{},images:{}};let n={metadata:{version:4.7,type:"Material",generator:"Material.toJSON"}};if(n.uuid=this.uuid,n.type=this.type,n.blending=this.blending,n.side=this.side,n.shadowSide=this.shadowSide,n.vertexColors=this.vertexColors,n.opacity=this.opacity,n.transparent=this.transparent,n.blendSrc=this.blendSrc,n.blendDst=this.blendDst,n.blendEquation=this.blendEquation,n.blendSrcAlpha=this.blendSrcAlpha,n.blendDstAlpha=this.blendDstAlpha,n.blendEquationAlpha=this.blendEquationAlpha,n.blendColor=this.blendColor.getHex(),n.blendAlpha=this.blendAlpha,n.depthFunc=this.depthFunc,n.depthTest=this.depthTest,n.depthWrite=this.depthWrite,n.colorWrite=this.colorWrite,n.clipIntersection=this.clipIntersection,n.clipShadows=this.clipShadows,n.stencilWriteMask=this.stencilWriteMask,n.stencilFunc=this.stencilFunc,n.stencilRef=this.stencilRef,n.stencilFuncMask=this.stencilFuncMask,n.stencilFail=this.stencilFail,n.stencilZFail=this.stencilZFail,n.stencilZPass=this.stencilZPass,n.stencilWrite=this.stencilWrite,n.polygonOffset=this.polygonOffset,n.polygonOffsetFactor=this.polygonOffsetFactor,n.polygonOffsetUnits=this.polygonOffsetUnits,n.dithering=this.dithering,n.alphaTest=this.alphaTest,n.alphaHash=this.alphaHash,n.alphaToCoverage=this.alphaToCoverage,n.premultipliedAlpha=this.premultipliedAlpha,n.forceSinglePass=this.forceSinglePass,n.allowOverride=this.allowOverride,n.visible=this.visible,n.toneMapped=this.toneMapped,n.name=this.name,this.color&&this.color.isColor)n.color=this.color.getHex();if(this.roughness!==void 0)n.roughness=this.roughness;if(this.metalness!==void 0)n.metalness=this.metalness;if(this.sheen!==void 0)n.sheen=this.sheen;if(this.sheenColor&&this.sheenColor.isColor)n.sheenColor=this.sheenColor.getHex();if(this.sheenRoughness!==void 0)n.sheenRoughness=this.sheenRoughness;if(this.emissive&&this.emissive.isColor)n.emissive=this.emissive.getHex();if(this.emissiveIntensity!==void 0)n.emissiveIntensity=this.emissiveIntensity;if(this.specular&&this.specular.isColor)n.specular=this.specular.getHex();if(this.specularIntensity!==void 0)n.specularIntensity=this.specularIntensity;if(this.specularColor&&this.specularColor.isColor)n.specularColor=this.specularColor.getHex();if(this.shininess!==void 0)n.shininess=this.shininess;if(this.clearcoat!==void 0)n.clearcoat=this.clearcoat;if(this.clearcoatRoughness!==void 0)n.clearcoatRoughness=this.clearcoatRoughness;if(this.diffuseRoughness!==void 0)n.diffuseRoughness=this.diffuseRoughness;if(this.diffuseRoughnessMap&&this.diffuseRoughnessMap.isTexture)n.diffuseRoughnessMap=this.diffuseRoughnessMap.toJSON(e).uuid;if(this.clearcoatMap&&this.clearcoatMap.isTexture)n.clearcoatMap=this.clearcoatMap.toJSON(e).uuid;if(this.clearcoatRoughnessMap&&this.clearcoatRoughnessMap.isTexture)n.clearcoatRoughnessMap=this.clearcoatRoughnessMap.toJSON(e).uuid;if(this.clearcoatNormalMap&&this.clearcoatNormalMap.isTexture)n.clearcoatNormalMap=this.clearcoatNormalMap.toJSON(e).uuid,n.clearcoatNormalScale=this.clearcoatNormalScale.toArray();if(this.sheenColorMap&&this.sheenColorMap.isTexture)n.sheenColorMap=this.sheenColorMap.toJSON(e).uuid;if(this.sheenRoughnessMap&&this.sheenRoughnessMap.isTexture)n.sheenRoughnessMap=this.sheenRoughnessMap.toJSON(e).uuid;if(this.dispersion!==void 0)n.dispersion=this.dispersion;if(this.retroreflectivity!==void 0)n.retroreflectivity=this.retroreflectivity;if(this.iridescence!==void 0)n.iridescence=this.iridescence;if(this.iridescenceIOR!==void 0)n.iridescenceIOR=this.iridescenceIOR;if(this.iridescenceThicknessMinimum!==void 0)n.iridescenceThicknessMinimum=this.iridescenceThicknessMinimum;if(this.iridescenceThicknessMaximum!==void 0)n.iridescenceThicknessMaximum=this.iridescenceThicknessMaximum;if(this.iridescenceMap&&this.iridescenceMap.isTexture)n.iridescenceMap=this.iridescenceMap.toJSON(e).uuid;if(this.iridescenceThicknessMap&&this.iridescenceThicknessMap.isTexture)n.iridescenceThicknessMap=this.iridescenceThicknessMap.toJSON(e).uuid;if(this.anisotropy!==void 0)n.anisotropy=this.anisotropy;if(this.anisotropyRotation!==void 0)n.anisotropyRotation=this.anisotropyRotation;if(this.anisotropyMap&&this.anisotropyMap.isTexture)n.anisotropyMap=this.anisotropyMap.toJSON(e).uuid;if(this.map&&this.map.isTexture)n.map=this.map.toJSON(e).uuid;if(this.matcap&&this.matcap.isTexture)n.matcap=this.matcap.toJSON(e).uuid;if(this.alphaMap&&this.alphaMap.isTexture)n.alphaMap=this.alphaMap.toJSON(e).uuid;if(this.lightMap&&this.lightMap.isTexture)n.lightMap=this.lightMap.toJSON(e).uuid,n.lightMapIntensity=this.lightMapIntensity;if(this.aoMap&&this.aoMap.isTexture)n.aoMap=this.aoMap.toJSON(e).uuid,n.aoMapIntensity=this.aoMapIntensity;if(this.bumpMap&&this.bumpMap.isTexture)n.bumpMap=this.bumpMap.toJSON(e).uuid,n.bumpScale=this.bumpScale;if(this.normalMap&&this.normalMap.isTexture)n.normalMap=this.normalMap.toJSON(e).uuid,n.normalMapType=this.normalMapType,n.normalScale=this.normalScale.toArray();if(this.displacementMap&&this.displacementMap.isTexture)n.displacementMap=this.displacementMap.toJSON(e).uuid,n.displacementScale=this.displacementScale,n.displacementBias=this.displacementBias;if(this.roughnessMap&&this.roughnessMap.isTexture)n.roughnessMap=this.roughnessMap.toJSON(e).uuid;if(this.metalnessMap&&this.metalnessMap.isTexture)n.metalnessMap=this.metalnessMap.toJSON(e).uuid;if(this.emissiveMap&&this.emissiveMap.isTexture)n.emissiveMap=this.emissiveMap.toJSON(e).uuid;if(this.specularMap&&this.specularMap.isTexture)n.specularMap=this.specularMap.toJSON(e).uuid;if(this.specularIntensityMap&&this.specularIntensityMap.isTexture)n.specularIntensityMap=this.specularIntensityMap.toJSON(e).uuid;if(this.specularColorMap&&this.specularColorMap.isTexture)n.specularColorMap=this.specularColorMap.toJSON(e).uuid;if(this.envMap&&this.envMap.isTexture){if(n.envMap=this.envMap.toJSON(e).uuid,this.combine!==void 0)n.combine=this.combine}if(this.envMapRotation!==void 0)n.envMapRotation=this.envMapRotation.toArray();if(this.envMapIntensity!==void 0)n.envMapIntensity=this.envMapIntensity;if(this.reflectivity!==void 0)n.reflectivity=this.reflectivity;if(this.refractionRatio!==void 0)n.refractionRatio=this.refractionRatio;if(this.gradientMap&&this.gradientMap.isTexture)n.gradientMap=this.gradientMap.toJSON(e).uuid;if(this.transmission!==void 0)n.transmission=this.transmission;if(this.transmissionMap&&this.transmissionMap.isTexture)n.transmissionMap=this.transmissionMap.toJSON(e).uuid;if(this.thickness!==void 0)n.thickness=this.thickness;if(this.thicknessMap&&this.thicknessMap.isTexture)n.thicknessMap=this.thicknessMap.toJSON(e).uuid;if(this.attenuationDistance!==void 0)n.attenuationDistance=this.attenuationDistance;if(this.attenuationColor!==void 0)n.attenuationColor=this.attenuationColor.getHex();if(this.size!==void 0)n.size=this.size;if(this.sizeAttenuation!==void 0)n.sizeAttenuation=this.sizeAttenuation;if(Array.isArray(this.clippingPlanes)&&this.clippingPlanes.length>0)n.clippingPlanes=this.clippingPlanes.map((s)=>s.toJSON());if(this.rotation!==void 0)n.rotation=this.rotation;if(this.depthPacking!==void 0)n.depthPacking=this.depthPacking;if(this.linewidth!==void 0)n.linewidth=this.linewidth;if(this.linecap!==void 0)n.linecap=this.linecap;if(this.linejoin!==void 0)n.linejoin=this.linejoin;if(this.dashSize!==void 0)n.dashSize=this.dashSize;if(this.gapSize!==void 0)n.gapSize=this.gapSize;if(this.scale!==void 0)n.scale=this.scale;if(this.wireframe!==void 0)n.wireframe=this.wireframe;if(this.wireframeLinewidth!==void 0)n.wireframeLinewidth=this.wireframeLinewidth;if(this.wireframeLinecap!==void 0)n.wireframeLinecap=this.wireframeLinecap;if(this.wireframeLinejoin!==void 0)n.wireframeLinejoin=this.wireframeLinejoin;if(this.flatShading!==void 0)n.flatShading=this.flatShading;if(this.fog!==void 0)n.fog=this.fog;if(Object.keys(this.userData).length>0)n.userData=this.userData;function i(s){let r=[];for(let a in s){let o=s[a];delete o.metadata,r.push(o)}return r}if(t){let s=i(e.textures),r=i(e.images);if(s.length>0)n.textures=s;if(r.length>0)n.images=r}return n}fromJSON(e,t){if(e.uuid!==void 0)this.uuid=e.uuid;if(e.name!==void 0)this.name=e.name;if(e.color!==void 0&&this.color!==void 0)this.color.setHex(e.color);if(e.roughness!==void 0)this.roughness=e.roughness;if(e.metalness!==void 0)this.metalness=e.metalness;if(e.sheen!==void 0)this.sheen=e.sheen;if(e.sheenColor!==void 0)this.sheenColor=new Ve().setHex(e.sheenColor);if(e.sheenRoughness!==void 0)this.sheenRoughness=e.sheenRoughness;if(e.emissive!==void 0&&this.emissive!==void 0)this.emissive.setHex(e.emissive);if(e.specular!==void 0&&this.specular!==void 0)this.specular.setHex(e.specular);if(e.specularIntensity!==void 0)this.specularIntensity=e.specularIntensity;if(e.specularColor!==void 0&&this.specularColor!==void 0)this.specularColor.setHex(e.specularColor);if(e.shininess!==void 0)this.shininess=e.shininess;if(e.clearcoat!==void 0)this.clearcoat=e.clearcoat;if(e.clearcoatRoughness!==void 0)this.clearcoatRoughness=e.clearcoatRoughness;if(e.diffuseRoughness!==void 0)this.diffuseRoughness=e.diffuseRoughness;if(e.dispersion!==void 0)this.dispersion=e.dispersion;if(e.retroreflectivity!==void 0)this.retroreflectivity=e.retroreflectivity;if(e.iridescence!==void 0)this.iridescence=e.iridescence;if(e.iridescenceIOR!==void 0)this.iridescenceIOR=e.iridescenceIOR;if(e.iridescenceThicknessMinimum!==void 0)this.iridescenceThicknessMinimum=e.iridescenceThicknessMinimum;if(e.iridescenceThicknessMaximum!==void 0)this.iridescenceThicknessMaximum=e.iridescenceThicknessMaximum;if(e.iridescenceThicknessRange!==void 0)this.iridescenceThicknessMinimum=e.iridescenceThicknessRange[0],this.iridescenceThicknessMaximum=e.iridescenceThicknessRange[1];if(e.transmission!==void 0)this.transmission=e.transmission;if(e.thickness!==void 0)this.thickness=e.thickness;if(e.attenuationDistance!==void 0)this.attenuationDistance=e.attenuationDistance;if(e.attenuationColor!==void 0&&this.attenuationColor!==void 0)this.attenuationColor.setHex(e.attenuationColor);if(e.anisotropy!==void 0)this.anisotropy=e.anisotropy;if(e.anisotropyRotation!==void 0)this.anisotropyRotation=e.anisotropyRotation;if(e.fog!==void 0)this.fog=e.fog;if(e.flatShading!==void 0)this.flatShading=e.flatShading;if(e.blending!==void 0)this.blending=e.blending;if(e.combine!==void 0)this.combine=e.combine;if(e.side!==void 0)this.side=e.side;if(e.shadowSide!==void 0)this.shadowSide=e.shadowSide;if(e.opacity!==void 0)this.opacity=e.opacity;if(e.transparent!==void 0)this.transparent=e.transparent;if(e.alphaTest!==void 0)this.alphaTest=e.alphaTest;if(e.alphaHash!==void 0)this.alphaHash=e.alphaHash;if(e.depthFunc!==void 0)this.depthFunc=e.depthFunc;if(e.depthTest!==void 0)this.depthTest=e.depthTest;if(e.depthWrite!==void 0)this.depthWrite=e.depthWrite;if(e.colorWrite!==void 0)this.colorWrite=e.colorWrite;if(e.clippingPlanes!==void 0)this.clippingPlanes=e.clippingPlanes.map((n)=>new Xn().fromJSON(n));if(e.clipIntersection!==void 0)this.clipIntersection=e.clipIntersection;if(e.clipShadows!==void 0)this.clipShadows=e.clipShadows;if(e.depthPacking!==void 0)this.depthPacking=e.depthPacking;if(e.blendSrc!==void 0)this.blendSrc=e.blendSrc;if(e.blendDst!==void 0)this.blendDst=e.blendDst;if(e.blendEquation!==void 0)this.blendEquation=e.blendEquation;if(e.blendSrcAlpha!==void 0)this.blendSrcAlpha=e.blendSrcAlpha;if(e.blendDstAlpha!==void 0)this.blendDstAlpha=e.blendDstAlpha;if(e.blendEquationAlpha!==void 0)this.blendEquationAlpha=e.blendEquationAlpha;if(e.blendColor!==void 0&&this.blendColor!==void 0)this.blendColor.setHex(e.blendColor);if(e.blendAlpha!==void 0)this.blendAlpha=e.blendAlpha;if(e.stencilWriteMask!==void 0)this.stencilWriteMask=e.stencilWriteMask;if(e.stencilFunc!==void 0)this.stencilFunc=e.stencilFunc;if(e.stencilRef!==void 0)this.stencilRef=e.stencilRef;if(e.stencilFuncMask!==void 0)this.stencilFuncMask=e.stencilFuncMask;if(e.stencilFail!==void 0)this.stencilFail=e.stencilFail;if(e.stencilZFail!==void 0)this.stencilZFail=e.stencilZFail;if(e.stencilZPass!==void 0)this.stencilZPass=e.stencilZPass;if(e.stencilWrite!==void 0)this.stencilWrite=e.stencilWrite;if(e.wireframe!==void 0)this.wireframe=e.wireframe;if(e.wireframeLinewidth!==void 0)this.wireframeLinewidth=e.wireframeLinewidth;if(e.wireframeLinecap!==void 0)this.wireframeLinecap=e.wireframeLinecap;if(e.wireframeLinejoin!==void 0)this.wireframeLinejoin=e.wireframeLinejoin;if(e.rotation!==void 0)this.rotation=e.rotation;if(e.linewidth!==void 0)this.linewidth=e.linewidth;if(e.linecap!==void 0)this.linecap=e.linecap;if(e.linejoin!==void 0)this.linejoin=e.linejoin;if(e.dashSize!==void 0)this.dashSize=e.dashSize;if(e.gapSize!==void 0)this.gapSize=e.gapSize;if(e.scale!==void 0)this.scale=e.scale;if(e.polygonOffset!==void 0)this.polygonOffset=e.polygonOffset;if(e.polygonOffsetFactor!==void 0)this.polygonOffsetFactor=e.polygonOffsetFactor;if(e.polygonOffsetUnits!==void 0)this.polygonOffsetUnits=e.polygonOffsetUnits;if(e.dithering!==void 0)this.dithering=e.dithering;if(e.alphaToCoverage!==void 0)this.alphaToCoverage=e.alphaToCoverage;if(e.premultipliedAlpha!==void 0)this.premultipliedAlpha=e.premultipliedAlpha;if(e.forceSinglePass!==void 0)this.forceSinglePass=e.forceSinglePass;if(e.allowOverride!==void 0)this.allowOverride=e.allowOverride;if(e.visible!==void 0)this.visible=e.visible;if(e.toneMapped!==void 0)this.toneMapped=e.toneMapped;if(e.userData!==void 0)this.userData=e.userData;if(e.vertexColors!==void 0)if(typeof e.vertexColors==="number")this.vertexColors=e.vertexColors>0;else this.vertexColors=e.vertexColors;if(e.size!==void 0)this.size=e.size;if(e.sizeAttenuation!==void 0)this.sizeAttenuation=e.sizeAttenuation;if(e.map!==void 0)this.map=t[e.map]||null;if(e.matcap!==void 0)this.matcap=t[e.matcap]||null;if(e.alphaMap!==void 0)this.alphaMap=t[e.alphaMap]||null;if(e.bumpMap!==void 0)this.bumpMap=t[e.bumpMap]||null;if(e.bumpScale!==void 0)this.bumpScale=e.bumpScale;if(e.normalMap!==void 0)this.normalMap=t[e.normalMap]||null;if(e.normalMapType!==void 0)this.normalMapType=e.normalMapType;if(e.normalScale!==void 0){let n=e.normalScale;if(Array.isArray(n)===!1)n=[n,n];this.normalScale=new ve().fromArray(n)}if(e.displacementMap!==void 0)this.displacementMap=t[e.displacementMap]||null;if(e.displacementScale!==void 0)this.displacementScale=e.displacementScale;if(e.displacementBias!==void 0)this.displacementBias=e.displacementBias;if(e.roughnessMap!==void 0)this.roughnessMap=t[e.roughnessMap]||null;if(e.metalnessMap!==void 0)this.metalnessMap=t[e.metalnessMap]||null;if(e.emissiveMap!==void 0)this.emissiveMap=t[e.emissiveMap]||null;if(e.emissiveIntensity!==void 0)this.emissiveIntensity=e.emissiveIntensity;if(e.specularMap!==void 0)this.specularMap=t[e.specularMap]||null;if(e.specularIntensityMap!==void 0)this.specularIntensityMap=t[e.specularIntensityMap]||null;if(e.specularColorMap!==void 0)this.specularColorMap=t[e.specularColorMap]||null;if(e.envMap!==void 0)this.envMap=t[e.envMap]||null;if(e.envMapRotation!==void 0)this.envMapRotation.fromArray(e.envMapRotation);if(e.envMapIntensity!==void 0)this.envMapIntensity=e.envMapIntensity;if(e.reflectivity!==void 0)this.reflectivity=e.reflectivity;if(e.refractionRatio!==void 0)this.refractionRatio=e.refractionRatio;if(e.lightMap!==void 0)this.lightMap=t[e.lightMap]||null;if(e.lightMapIntensity!==void 0)this.lightMapIntensity=e.lightMapIntensity;if(e.aoMap!==void 0)this.aoMap=t[e.aoMap]||null;if(e.aoMapIntensity!==void 0)this.aoMapIntensity=e.aoMapIntensity;if(e.gradientMap!==void 0)this.gradientMap=t[e.gradientMap]||null;if(e.clearcoatMap!==void 0)this.clearcoatMap=t[e.clearcoatMap]||null;if(e.clearcoatRoughnessMap!==void 0)this.clearcoatRoughnessMap=t[e.clearcoatRoughnessMap]||null;if(e.clearcoatNormalMap!==void 0)this.clearcoatNormalMap=t[e.clearcoatNormalMap]||null;if(e.clearcoatNormalScale!==void 0)this.clearcoatNormalScale=new ve().fromArray(e.clearcoatNormalScale);if(e.diffuseRoughnessMap!==void 0)this.diffuseRoughnessMap=t[e.diffuseRoughnessMap]||null;if(e.iridescenceMap!==void 0)this.iridescenceMap=t[e.iridescenceMap]||null;if(e.iridescenceThicknessMap!==void 0)this.iridescenceThicknessMap=t[e.iridescenceThicknessMap]||null;if(e.transmissionMap!==void 0)this.transmissionMap=t[e.transmissionMap]||null;if(e.thicknessMap!==void 0)this.thicknessMap=t[e.thicknessMap]||null;if(e.anisotropyMap!==void 0)this.anisotropyMap=t[e.anisotropyMap]||null;if(e.sheenColorMap!==void 0)this.sheenColorMap=t[e.sheenColorMap]||null;if(e.sheenRoughnessMap!==void 0)this.sheenRoughnessMap=t[e.sheenRoughnessMap]||null;return this}clone(){return new this.constructor().copy(this)}copy(e){this.name=e.name,this.blending=e.blending,this.side=e.side,this.vertexColors=e.vertexColors,this.opacity=e.opacity,this.transparent=e.transparent,this.blendSrc=e.blendSrc,this.blendDst=e.blendDst,this.blendEquation=e.blendEquation,this.blendSrcAlpha=e.blendSrcAlpha,this.blendDstAlpha=e.blendDstAlpha,this.blendEquationAlpha=e.blendEquationAlpha,this.blendColor.copy(e.blendColor),this.blendAlpha=e.blendAlpha,this.depthFunc=e.depthFunc,this.depthTest=e.depthTest,this.depthWrite=e.depthWrite,this.stencilWriteMask=e.stencilWriteMask,this.stencilFunc=e.stencilFunc,this.stencilRef=e.stencilRef,this.stencilFuncMask=e.stencilFuncMask,this.stencilFail=e.stencilFail,this.stencilZFail=e.stencilZFail,this.stencilZPass=e.stencilZPass,this.stencilWrite=e.stencilWrite;let t=e.clippingPlanes,n=null;if(t!==null){let i=t.length;n=Array(i);for(let s=0;s!==i;++s)n[s]=t[s].clone()}return this.clippingPlanes=n,this.clipIntersection=e.clipIntersection,this.clipShadows=e.clipShadows,this.shadowSide=e.shadowSide,this.colorWrite=e.colorWrite,this.precision=e.precision,this.polygonOffset=e.polygonOffset,this.polygonOffsetFactor=e.polygonOffsetFactor,this.polygonOffsetUnits=e.polygonOffsetUnits,this.dithering=e.dithering,this.alphaTest=e.alphaTest,this.alphaHash=e.alphaHash,this.alphaToCoverage=e.alphaToCoverage,this.premultipliedAlpha=e.premultipliedAlpha,this.forceSinglePass=e.forceSinglePass,this.allowOverride=e.allowOverride,this.visible=e.visible,this.toneMapped=e.toneMapped,this.userData=JSON.parse(JSON.stringify(e.userData)),this}dispose(){this.dispatchEvent({type:"dispose"})}set needsUpdate(e){if(e===!0)this.version++}}var ii=new C,fo=new C,zr=new C,Gr=new C;class hr{constructor(e=new C,t=new C(0,0,-1)){this.origin=e,this.direction=t}set(e,t){return this.origin.copy(e),this.direction.copy(t),this}copy(e){return this.origin.copy(e.origin),this.direction.copy(e.direction),this}at(e,t){return t.copy(this.origin).addScaledVector(this.direction,e)}lookAt(e){return this.direction.copy(e).sub(this.origin).normalize(),this}recast(e){return this.origin.copy(this.at(e,ii)),this}closestPointToPoint(e,t){t.subVectors(e,this.origin);let n=t.dot(this.direction);if(n<0)return t.copy(this.origin);return t.copy(this.origin).addScaledVector(this.direction,n)}distanceToPoint(e){return Math.sqrt(this.distanceSqToPoint(e))}distanceSqToPoint(e){let t=ii.subVectors(e,this.origin).dot(this.direction);if(t<0)return this.origin.distanceToSquared(e);return ii.copy(this.origin).addScaledVector(this.direction,t),ii.distanceToSquared(e)}distanceSqToSegment(e,t,n,i){fo.copy(e).add(t).multiplyScalar(0.5),zr.copy(t).sub(e).normalize(),Gr.copy(this.origin).sub(fo);let s=e.distanceTo(t)*0.5,r=-this.direction.dot(zr),a=Gr.dot(this.direction),o=-Gr.dot(zr),l=Gr.lengthSq(),c=Math.abs(1-r*r),h,d,u,f;if(c>0)if(h=r*o-a,d=r*a-o,f=s*c,h>=0)if(d>=-f)if(d<=f){let _=1/c;h*=_,d*=_,u=h*(h+r*d+2*a)+d*(r*h+d+2*o)+l}else d=s,h=Math.max(0,-(r*d+a)),u=-h*h+d*(d+2*o)+l;else d=-s,h=Math.max(0,-(r*d+a)),u=-h*h+d*(d+2*o)+l;else if(d<=-f)h=Math.max(0,-(-r*s+a)),d=h>0?-s:Math.min(Math.max(-s,-o),s),u=-h*h+d*(d+2*o)+l;else if(d<=f)h=0,d=Math.min(Math.max(-s,-o),s),u=d*(d+2*o)+l;else h=Math.max(0,-(r*s+a)),d=h>0?s:Math.min(Math.max(-s,-o),s),u=-h*h+d*(d+2*o)+l;else d=r>0?-s:s,h=Math.max(0,-(r*d+a)),u=-h*h+d*(d+2*o)+l;if(n)n.copy(this.origin).addScaledVector(this.direction,h);if(i)i.copy(fo).addScaledVector(zr,d);return u}intersectSphere(e,t){if(e.radius<0)return null;ii.subVectors(e.center,this.origin);let n=ii.dot(this.direction),i=ii.dot(ii)-n*n,s=e.radius*e.radius;if(i>s)return null;let r=Math.sqrt(s-i),a=n-r,o=n+r;if(o<0)return null;if(a<0)return this.at(o,t);return this.at(a,t)}intersectsSphere(e){if(e.radius<0)return!1;return this.distanceSqToPoint(e.center)<=e.radius*e.radius}distanceToPlane(e){let t=e.normal.dot(this.direction);if(t===0){if(e.distanceToPoint(this.origin)===0)return 0;return null}let n=-(this.origin.dot(e.normal)+e.constant)/t;return n>=0?n:null}intersectPlane(e,t){let n=this.distanceToPlane(e);if(n===null)return null;return this.at(n,t)}intersectsPlane(e){let t=e.distanceToPoint(this.origin);if(t===0)return!0;if(e.normal.dot(this.direction)*t<0)return!0;return!1}intersectBox(e,t){let n,i,s,r,a,o,l=1/this.direction.x,c=1/this.direction.y,h=1/this.direction.z,d=this.origin;if(l>=0)n=(e.min.x-d.x)*l,i=(e.max.x-d.x)*l;else n=(e.max.x-d.x)*l,i=(e.min.x-d.x)*l;if(c>=0)s=(e.min.y-d.y)*c,r=(e.max.y-d.y)*c;else s=(e.max.y-d.y)*c,r=(e.min.y-d.y)*c;if(n>r||s>i)return null;if(s>n||isNaN(n))n=s;if(r<i||isNaN(i))i=r;if(h>=0)a=(e.min.z-d.z)*h,o=(e.max.z-d.z)*h;else a=(e.max.z-d.z)*h,o=(e.min.z-d.z)*h;if(n>o||a>i)return null;if(a>n||n!==n)n=a;if(o<i||i!==i)i=o;if(i<0)return null;return this.at(n>=0?n:i,t)}intersectsBox(e){return this.intersectBox(e,ii)!==null}intersectTriangle(e,t,n,i,s){let r=this.origin,a=this.direction,{x:o,y:l,z:c}=a,h=e.x-r.x,d=e.y-r.y,u=e.z-r.z,f=t.x-r.x,_=t.y-r.y,S=t.z-r.z,p=n.x-r.x,m=n.y-r.y,b=n.z-r.z,w=Math.abs(o),y=Math.abs(l),E=Math.abs(c),R,g,M,I,B,N,G,j,A,X,Y,z;if(w>=y&&w>=E)if(M=o,N=h,A=f,z=p,o>=0)R=l,g=c,I=d,B=u,G=_,j=S,X=m,Y=b;else R=c,g=l,I=u,B=d,G=S,j=_,X=b,Y=m;else if(y>=E)if(M=l,N=d,A=_,z=m,l>=0)R=c,g=o,I=u,B=h,G=S,j=f,X=b,Y=p;else R=o,g=c,I=h,B=u,G=f,j=S,X=p,Y=b;else if(M=c,N=u,A=S,z=b,c>=0)R=o,g=l,I=h,B=d,G=f,j=_,X=p,Y=m;else R=l,g=o,I=d,B=h,G=_,j=f,X=m,Y=p;if(M===0)return null;let oe=R/M,W=g/M,Z=1/M,se=I-oe*N,Ee=B-W*N,K=G-oe*A,ie=j-W*A,Ce=X-oe*z,Ue=Y-W*z,Fe=Ce*ie-Ue*K,Me=se*Ue-Ee*Ce,ft=K*Ee-ie*se;if(i){if(Fe<0||Me<0||ft<0)return null}else if((Fe<0||Me<0||ft<0)&&(Fe>0||Me>0||ft>0))return null;let at=Fe+Me+ft;if(at===0)return null;let Xe=Z*(Fe*N+Me*A+ft*z);if(at>0?Xe<0:Xe>0)return null;return this.at(Xe/at,s)}applyMatrix4(e){return this.origin.applyMatrix4(e),this.direction.transformDirection(e),this}equals(e){return e.origin.equals(this.origin)&&e.direction.equals(this.direction)}clone(){return new this.constructor().copy(this)}}class Mi extends Gn{constructor(e){super();this.isMeshBasicMaterial=!0,this.type="MeshBasicMaterial",this.color=new Ve(16777215),this.map=null,this.lightMap=null,this.lightMapIntensity=1,this.aoMap=null,this.aoMapIntensity=1,this.specularMap=null,this.alphaMap=null,this.envMap=null,this.envMapRotation=new ri,this.combine=0,this.reflectivity=1,this.refractionRatio=0.98,this.wireframe=!1,this.wireframeLinewidth=1,this.wireframeLinecap="round",this.wireframeLinejoin="round",this.fog=!0,this.setValues(e)}copy(e){return super.copy(e),this.color.copy(e.color),this.map=e.map,this.lightMap=e.lightMap,this.lightMapIntensity=e.lightMapIntensity,this.aoMap=e.aoMap,this.aoMapIntensity=e.aoMapIntensity,this.specularMap=e.specularMap,this.alphaMap=e.alphaMap,this.envMap=e.envMap,this.envMapRotation.copy(e.envMapRotation),this.combine=e.combine,this.reflectivity=e.reflectivity,this.refractionRatio=e.refractionRatio,this.wireframe=e.wireframe,this.wireframeLinewidth=e.wireframeLinewidth,this.wireframeLinecap=e.wireframeLinecap,this.wireframeLinejoin=e.wireframeLinejoin,this.fog=e.fog,this}}var Dc=new Et,Di=new hr,kr=new ws,Uc=new C,Hr=new C,Wr=new C,Vr=new C,po=new C,Xr=new C,Fc=new C,qr=new C;class Ut extends jt{constructor(e=new tn,t=new Mi){super();this.isMesh=!0,this.type="Mesh",this.geometry=e,this.material=t,this.morphTargetDictionary=void 0,this.morphTargetInfluences=void 0,this.count=1,this.updateMorphTargets()}copy(e,t){if(super.copy(e,t),e.morphTargetInfluences!==void 0)this.morphTargetInfluences=e.morphTargetInfluences.slice();else this.morphTargetInfluences=void 0;if(e.morphTargetDictionary!==void 0)this.morphTargetDictionary=Object.assign({},e.morphTargetDictionary);else this.morphTargetDictionary=void 0;return this.material=Array.isArray(e.material)?e.material.slice():e.material,this.geometry=e.geometry,this}updateMorphTargets(){let t=this.geometry.morphAttributes,n=Object.keys(t);if(n.length>0){let i=t[n[0]];if(i!==void 0){this.morphTargetInfluences=[],this.morphTargetDictionary={};for(let s=0,r=i.length;s<r;s++){let a=i[s].name||String(s);this.morphTargetInfluences.push(0),this.morphTargetDictionary[a]=s}}}}getVertexPosition(e,t){let n=this.geometry,i=n.attributes.position,s=n.morphAttributes.position,r=n.morphTargetsRelative;t.fromBufferAttribute(i,e);let a=this.morphTargetInfluences;if(s&&a){Xr.set(0,0,0);for(let o=0,l=s.length;o<l;o++){let c=a[o],h=s[o];if(c===0)continue;if(po.fromBufferAttribute(h,e),r)Xr.addScaledVector(po,c);else Xr.addScaledVector(po.sub(t),c)}t.add(Xr)}return t}intersectsFrustum(e){return e.intersectsObject(this)}raycast(e,t){let n=this.geometry,i=this.material,s=this.matrixWorld;if(i===void 0)return;if(n.boundingSphere===null)n.computeBoundingSphere();if(kr.copy(n.boundingSphere),kr.applyMatrix4(s),Di.copy(e.ray).recast(e.near),kr.containsPoint(Di.origin)===!1){if(Di.intersectSphere(kr,Uc)===null)return;if(Di.origin.distanceToSquared(Uc)>(e.far-e.near)**2)return}if(Dc.copy(s).invert(),Di.copy(e.ray).applyMatrix4(Dc),n.boundingBox!==null){if(Di.intersectsBox(n.boundingBox)===!1)return}this._computeIntersections(e,t,Di)}_computeIntersections(e,t,n){let i,s=this.geometry,r=this.material,a=s.index,o=s.attributes.position,l=s.attributes.uv,c=s.attributes.uv1,h=s.attributes.normal,{groups:d,drawRange:u}=s;if(a!==null)if(Array.isArray(r))for(let f=0,_=d.length;f<_;f++){let S=d[f],p=r[S.materialIndex],m=Math.max(S.start,u.start),b=Math.min(a.count,Math.min(S.start+S.count,u.start+u.count));for(let w=m,y=b;w<y;w+=3){let E=a.getX(w),R=a.getX(w+1),g=a.getX(w+2);if(i=Zr(this,p,e,n,l,c,h,E,R,g),i)i.faceIndex=Math.floor(w/3),i.face.materialIndex=S.materialIndex,t.push(i)}}else{let f=Math.max(0,u.start),_=Math.min(a.count,u.start+u.count);for(let S=f,p=_;S<p;S+=3){let m=a.getX(S),b=a.getX(S+1),w=a.getX(S+2);if(i=Zr(this,r,e,n,l,c,h,m,b,w),i)i.faceIndex=Math.floor(S/3),t.push(i)}}else if(o!==void 0)if(Array.isArray(r))for(let f=0,_=d.length;f<_;f++){let S=d[f],p=r[S.materialIndex],m=Math.max(S.start,u.start),b=Math.min(o.count,Math.min(S.start+S.count,u.start+u.count));for(let w=m,y=b;w<y;w+=3){let E=w,R=w+1,g=w+2;if(i=Zr(this,p,e,n,l,c,h,E,R,g),i)i.faceIndex=Math.floor(w/3),i.face.materialIndex=S.materialIndex,t.push(i)}}else{let f=Math.max(0,u.start),_=Math.min(o.count,u.start+u.count);for(let S=f,p=_;S<p;S+=3){let m=S,b=S+1,w=S+2;if(i=Zr(this,r,e,n,l,c,h,m,b,w),i)i.faceIndex=Math.floor(S/3),t.push(i)}}}}function Zd(e,t,n,i,s,r,a,o){let l;if(t.side===1)l=i.intersectTriangle(a,r,s,!0,o);else l=i.intersectTriangle(s,r,a,t.side===0,o);if(l===null)return null;qr.copy(o),qr.applyMatrix4(e.matrixWorld);let c=n.ray.origin.distanceTo(qr);if(c<n.near||c>n.far)return null;return{distance:c,point:qr.clone(),object:e}}function Zr(e,t,n,i,s,r,a,o,l,c){e.getVertexPosition(o,Hr),e.getVertexPosition(l,Wr),e.getVertexPosition(c,Vr);let h=Zd(e,t,n,i,Hr,Wr,Vr,Fc);if(h){let d=new C;if(Rn.getBarycoord(Fc,Hr,Wr,Vr,d),s)h.uv=Rn.getInterpolatedAttribute(s,o,l,c,d,new ve);if(r)h.uv1=Rn.getInterpolatedAttribute(r,o,l,c,d,new ve);if(a){if(h.normal=Rn.getInterpolatedAttribute(a,o,l,c,d,new C),h.normal.dot(i.direction)>0)h.normal.multiplyScalar(-1)}let u={a:o,b:l,c,normal:new C,materialIndex:0};Rn.getNormal(Hr,Wr,Vr,u.normal),h.face=u,h.barycoord=d}return h}class Il extends Jt{constructor(e=null,t=1,n=1,i,s,r,a,o,l=1003,c=1003,h,d){super(null,r,a,o,l,c,i,s,h,d);this.isDataTexture=!0,this.image={data:e,width:t,height:n},this.generateMipmaps=!1,this.flipY=!1,this.unpackAlignment=1}}var Ui=new ws,Yd=new ve(0.5,0.5),Yr=new C;class Bi{constructor(e=new Xn,t=new Xn,n=new Xn,i=new Xn,s=new Xn,r=new Xn){this.planes=[e,t,n,i,s,r]}set(e,t,n,i,s,r){let a=this.planes;return a[0].copy(e),a[1].copy(t),a[2].copy(n),a[3].copy(i),a[4].copy(s),a[5].copy(r),this}copy(e){let t=this.planes;for(let n=0;n<6;n++)t[n].copy(e.planes[n]);return this}setFromProjectionMatrix(e,t=2000,n=!1){let i=this.planes,s=e.elements,r=s[0],a=s[1],o=s[2],l=s[3],c=s[4],h=s[5],d=s[6],u=s[7],f=s[8],_=s[9],S=s[10],p=s[11],m=s[12],b=s[13],w=s[14],y=s[15];if(i[0].setComponents(l-r,u-c,p-f,y-m).normalize(),i[1].setComponents(l+r,u+c,p+f,y+m).normalize(),i[2].setComponents(l+a,u+h,p+_,y+b).normalize(),i[3].setComponents(l-a,u-h,p-_,y-b).normalize(),n)i[4].setComponents(o,d,S,w).normalize(),i[5].setComponents(l-o,u-d,p-S,y-w).normalize();else if(i[4].setComponents(l-o,u-d,p-S,y-w).normalize(),t===2000)i[5].setComponents(l+o,u+d,p+S,y+w).normalize();else if(t===2001)i[5].setComponents(o,d,S,w).normalize();else throw Error("THREE.Frustum.setFromProjectionMatrix(): Invalid coordinate system: "+t);return this}intersectsObject(e){if(e.boundingSphere!==void 0){if(e.boundingSphere===null)e.computeBoundingSphere();Ui.copy(e.boundingSphere).applyMatrix4(e.matrixWorld)}else{let t=e.geometry;if(t.boundingSphere===null)t.computeBoundingSphere();Ui.copy(t.boundingSphere).applyMatrix4(e.matrixWorld)}return this.intersectsSphere(Ui)}intersectsSprite(e){Ui.center.set(0,0,0);let t=Yd.distanceTo(e.center);return Ui.radius=0.7071067811865476+t,Ui.applyMatrix4(e.matrixWorld),this.intersectsSphere(Ui)}intersectsSphere(e){let t=this.planes,n=e.center,i=-e.radius;for(let s=0;s<6;s++)if(t[s].distanceToPoint(n)<i)return!1;return!0}intersectsBox(e){let t=this.planes;for(let n=0;n<6;n++){let i=t[n];if(Yr.x=i.normal.x>0?e.max.x:e.min.x,Yr.y=i.normal.y>0?e.max.y:e.min.y,Yr.z=i.normal.z>0?e.max.z:e.min.z,i.distanceToPoint(Yr)<0)return!1}return!0}containsPoint(e){let t=this.planes;for(let n=0;n<6;n++)if(t[n].distanceToPoint(e)<0)return!1;return!0}clone(){return new this.constructor().copy(this)}}var Oc=new Et;class xa{constructor(){this.coordinateSystem=2000,this._frustums=[],this._count=0}setFromArrayCamera(e){let t=e.cameras,n=this._frustums;for(let i=0;i<t.length;i++){let s=t[i];if(Oc.multiplyMatrices(s.projectionMatrix,s.matrixWorldInverse),n[i]===void 0)n[i]=new Bi;n[i].setFromProjectionMatrix(Oc,s.coordinateSystem,s.reversedDepth)}return this._count=t.length,this}getFrustum(e){return this._frustums[e]}intersectsObject(e){let t=this._frustums;for(let n=0;n<this._count;n++)if(t[n].intersectsObject(e))return!0;return!1}intersectsSprite(e){let t=this._frustums;for(let n=0;n<this._count;n++)if(t[n].intersectsSprite(e))return!0;return!1}intersectsSphere(e){let t=this._frustums;for(let n=0;n<this._count;n++)if(t[n].intersectsSphere(e))return!0;return!1}intersectsBox(e){let t=this._frustums;for(let n=0;n<this._count;n++)if(t[n].intersectsBox(e))return!0;return!1}containsPoint(e){let t=this._frustums;for(let n=0;n<this._count;n++)if(t[n].containsPoint(e))return!0;return!1}copy(e){this.coordinateSystem=e.coordinateSystem;let t=this._frustums,n=e._frustums;for(let i=0;i<e._count;i++){if(t[i]===void 0)t[i]=new Bi;t[i].copy(n[i])}return this._count=e._count,this}clone(){return new xa().copy(this)}}class Ll extends Gn{constructor(e){super();this.isPointsMaterial=!0,this.type="PointsMaterial",this.color=new Ve(16777215),this.map=null,this.alphaMap=null,this.size=1,this.sizeAttenuation=!0,this.fog=!0,this.setValues(e)}copy(e){return super.copy(e),this.color.copy(e.color),this.map=e.map,this.alphaMap=e.alphaMap,this.size=e.size,this.sizeAttenuation=e.sizeAttenuation,this.fog=e.fog,this}}var Bc=new Et,vo=new hr,Jr=new ws,$r=new C;class Ts extends jt{constructor(e=new tn,t=new Ll){super();this.isPoints=!0,this.type="Points",this.geometry=e,this.material=t,this.morphTargetDictionary=void 0,this.morphTargetInfluences=void 0,this.updateMorphTargets()}copy(e,t){if(super.copy(e,t),e.morphTargetInfluences!==void 0)this.morphTargetInfluences=e.morphTargetInfluences.slice();else this.morphTargetInfluences=void 0;if(e.morphTargetDictionary!==void 0)this.morphTargetDictionary=Object.assign({},e.morphTargetDictionary);else this.morphTargetDictionary=void 0;return this.material=Array.isArray(e.material)?e.material.slice():e.material,this.geometry=e.geometry,this}intersectsFrustum(e){return e.intersectsObject(this)}raycast(e,t){let n=this.geometry,i=this.matrixWorld,s=e.params.Points.threshold,r=n.drawRange;if(n.boundingSphere===null)n.computeBoundingSphere();if(Jr.copy(n.boundingSphere),Jr.applyMatrix4(i),Jr.radius+=s,e.ray.intersectsSphere(Jr)===!1)return;Bc.copy(i).invert(),vo.copy(e.ray).applyMatrix4(Bc);let a=s/((this.scale.x+this.scale.y+this.scale.z)/3),o=a*a,l=n.index,h=n.attributes.position;if(l!==null){let d=Math.max(0,r.start),u=Math.min(l.count,r.start+r.count);for(let f=d,_=u;f<_;f++){let S=l.getX(f);$r.fromBufferAttribute(h,S),zc($r,S,o,i,e,t,this)}}else{let d=Math.max(0,r.start),u=Math.min(h.count,r.start+r.count);for(let f=d,_=u;f<_;f++)$r.fromBufferAttribute(h,f),zc($r,f,o,i,e,t,this)}}updateMorphTargets(){let t=this.geometry.morphAttributes,n=Object.keys(t);if(n.length>0){let i=t[n[0]];if(i!==void 0){this.morphTargetInfluences=[],this.morphTargetDictionary={};for(let s=0,r=i.length;s<r;s++){let a=i[s].name||String(s);this.morphTargetInfluences.push(0),this.morphTargetDictionary[a]=s}}}}}function zc(e,t,n,i,s,r,a){let o=vo.distanceSqToPoint(e);if(o<n){let l=new C;vo.closestPointToPoint(e,l),l.applyMatrix4(i);let c=s.ray.origin.distanceTo(l);if(c<s.near||c>s.far)return;r.push({distance:c,distanceToRay:Math.sqrt(o),point:l,index:t,face:null,faceIndex:null,barycoord:null,object:a})}}class va extends Jt{constructor(e=[],t=301,n,i,s,r,a,o,l,c){super(e,t,n,i,s,r,a,o,l,c);this.isCubeTexture=!0,this.flipY=!1}get images(){return this.image}set images(e){this.image=e}}class Es extends Jt{constructor(e,t,n,i,s,r,a,o,l){super(e,t,n,i,s,r,a,o,l);this.isCanvasTexture=!0,this.needsUpdate=!0}}class bi extends Jt{constructor(e,t,n=1014,i,s,r,a=1003,o=1003,l,c=1026,h=1){if(c!==1026&&c!==1027)throw Error("THREE.DepthTexture: format must be either THREE.DepthFormat or THREE.DepthStencilFormat");let d={width:e,height:t,depth:h};super(d,i,s,r,a,o,c,n,l);this.isDepthTexture=!0,this.flipY=!1,this.generateMipmaps=!1,this.compareFunction=null}copy(e){return super.copy(e),this.source=new or(Object.assign({},e.image)),this.compareFunction=e.compareFunction,this}toJSON(e){let t=super.toJSON(e);return t.compareFunction=this.compareFunction,t}}class ya extends bi{constructor(e,t=1014,n=301,i,s,r=1003,a=1003,o,l=1026){let c={width:e,height:e,depth:1},h=[c,c,c,c,c,c];super(e,e,t,n,i,s,r,a,o,l);this.image=h,this.isCubeDepthTexture=!0,this.isCubeTexture=!0}get images(){return this.image}set images(e){this.image=e}}class Sa extends Jt{constructor(e=null){super();this.sourceTexture=e,this.isExternalTexture=!0}copy(e){return super.copy(e),this.sourceTexture=e.sourceTexture,this}}class As extends tn{constructor(e=1,t=1,n=1,i=1,s=1,r=1){super();this.type="BoxGeometry",this.parameters={width:e,height:t,depth:n,widthSegments:i,heightSegments:s,depthSegments:r};let a=this;i=Math.floor(i),s=Math.floor(s),r=Math.floor(r);let o=[],l=[],c=[],h=[],d=0,u=0;f("z","y","x",-1,-1,n,t,e,r,s,0),f("z","y","x",1,-1,n,t,-e,r,s,1),f("x","z","y",1,1,e,n,t,i,r,2),f("x","z","y",1,-1,e,n,-t,i,r,3),f("x","y","z",1,-1,e,t,n,i,s,4),f("x","y","z",-1,-1,e,t,-n,i,s,5),this.setIndex(o),this.setAttribute("position",new Dt(l,3)),this.setAttribute("normal",new Dt(c,3)),this.setAttribute("uv",new Dt(h,2));function f(_,S,p,m,b,w,y,E,R,g,M){let I=w/R,B=y/g,N=w/2,G=y/2,j=E/2,A=R+1,X=g+1,Y=0,z=0,oe=new C;for(let W=0;W<X;W++){let Z=W*B-G;for(let se=0;se<A;se++){let Ee=se*I-N;oe[_]=Ee*m,oe[S]=Z*b,oe[p]=j,l.push(oe.x,oe.y,oe.z),oe[_]=0,oe[S]=0,oe[p]=E>0?1:-1,c.push(oe.x,oe.y,oe.z),h.push(se/R),h.push(1-W/g),Y+=1}}for(let W=0;W<g;W++)for(let Z=0;Z<R;Z++){let se=d+Z+A*W,Ee=d+Z+A*(W+1),K=d+(Z+1)+A*(W+1),ie=d+(Z+1)+A*W;o.push(se,Ee,ie),o.push(Ee,K,ie),z+=6}a.addGroup(u,z,M),u+=z,d+=Y}}copy(e){return super.copy(e),this.parameters=Object.assign({},e.parameters),this}static fromJSON(e){return new As(e.width,e.height,e.depth,e.widthSegments,e.heightSegments,e.depthSegments)}}class ur extends tn{constructor(e=1,t=1,n=1,i=32,s=1,r=!1,a=0,o=Math.PI*2){super();this.type="CylinderGeometry",this.parameters={radiusTop:e,radiusBottom:t,height:n,radialSegments:i,heightSegments:s,openEnded:r,thetaStart:a,thetaLength:o};let l=this;i=Math.floor(i),s=Math.floor(s);let c=[],h=[],d=[],u=[],f=0,_=[],S=n/2,p=0;if(m(),r===!1){if(e>0)b(!0);if(t>0)b(!1)}this.setIndex(c),this.setAttribute("position",new Dt(h,3)),this.setAttribute("normal",new Dt(d,3)),this.setAttribute("uv",new Dt(u,2));function m(){let w=new C,y=new C,E=0,R=(t-e)/n;for(let g=0;g<=s;g++){let M=[],I=g/s,B=I*(t-e)+e;for(let N=0;N<=i;N++){let G=N/i,j=G*o+a,A=Math.sin(j),X=Math.cos(j);y.x=B*A,y.y=-I*n+S,y.z=B*X,h.push(y.x,y.y,y.z),w.set(A,R,X).normalize(),d.push(w.x,w.y,w.z),u.push(G,1-I),M.push(f++)}_.push(M)}for(let g=0;g<i;g++)for(let M=0;M<s;M++){let I=_[M][g],B=_[M+1][g],N=_[M+1][g+1],G=_[M][g+1];if(e>0||M!==0)c.push(I,B,G),E+=3;if(t>0||M!==s-1)c.push(B,N,G),E+=3}l.addGroup(p,E,0),p+=E}function b(w){let y=f,E=new ve,R=new C,g=0,M=w===!0?e:t,I=w===!0?1:-1;for(let N=1;N<=i;N++)h.push(0,S*I,0),d.push(0,I,0),u.push(0.5,0.5),f++;let B=f;for(let N=0;N<=i;N++){let j=N/i*o+a,A=Math.cos(j),X=Math.sin(j);R.x=M*X,R.y=S*I,R.z=M*A,h.push(R.x,R.y,R.z),d.push(0,I,0),E.x=A*0.5+0.5,E.y=X*0.5*I+0.5,u.push(E.x,E.y),f++}for(let N=0;N<i;N++){let G=y+N,j=B+N;if(w===!0)c.push(j,j+1,G);else c.push(j+1,j,G);g+=3}l.addGroup(p,g,w===!0?1:2),p+=g}}copy(e){return super.copy(e),this.parameters=Object.assign({},e.parameters),this}static fromJSON(e){return new ur(e.radiusTop,e.radiusBottom,e.height,e.radialSegments,e.heightSegments,e.openEnded,e.thetaStart,e.thetaLength)}}class Ln{constructor(){this.type="Curve",this.arcLengthDivisions=200,this.needsUpdate=!1,this.cacheArcLengths=null}getPoint(){Je("Curve: .getPoint() not implemented.")}getPointAt(e,t){let n=this.getUtoTmapping(e);return this.getPoint(n,t)}getPoints(e=5){let t=[];for(let n=0;n<=e;n++)t.push(this.getPoint(n/e));return t}getSpacedPoints(e=5){let t=[];for(let n=0;n<=e;n++)t.push(this.getPointAt(n/e));return t}getLength(){let e=this.getLengths();return e[e.length-1]}getLengths(e=this.arcLengthDivisions){if(this.cacheArcLengths&&this.cacheArcLengths.length===e+1&&!this.needsUpdate)return this.cacheArcLengths;this.needsUpdate=!1;let t=[],n,i=this.getPoint(0),s=0;t.push(0);for(let r=1;r<=e;r++)n=this.getPoint(r/e),s+=n.distanceTo(i),t.push(s),i=n;return this.cacheArcLengths=t,t}updateArcLengths(){this.needsUpdate=!0,this.getLengths()}getUtoTmapping(e,t=null){let n=this.getLengths(),i=0,s=n.length,r;if(t)r=t;else r=e*n[s-1];let a=0,o=s-1,l;while(a<=o)if(i=Math.floor(a+(o-a)/2),l=n[i]-r,l<0)a=i+1;else if(l>0)o=i-1;else{o=i;break}if(i=o,n[i]===r)return i/(s-1);let c=n[i],d=n[i+1]-c,u=(r-c)/d;return(i+u)/(s-1)}getTangent(e,t){let i=e-0.0001,s=e+0.0001;if(i<0)i=0;if(s>1)s=1;let r=this.getPoint(i),a=this.getPoint(s),o=t||(r.isVector2?new ve:new C);return o.copy(a).sub(r).normalize(),o}getTangentAt(e,t){let n=this.getUtoTmapping(e);return this.getTangent(n,t)}computeFrenetFrames(e,t=!1){let n=new C,i=[],s=[],r=[],a=new C,o=new Et;for(let u=0;u<=e;u++){let f=u/e;i[u]=this.getTangentAt(f,new C)}s[0]=new C,r[0]=new C;let l=Number.MAX_VALUE,c=Math.abs(i[0].x),h=Math.abs(i[0].y),d=Math.abs(i[0].z);if(c<=l)l=c,n.set(1,0,0);if(h<=l)l=h,n.set(0,1,0);if(d<=l)n.set(0,0,1);a.crossVectors(i[0],n).normalize(),s[0].crossVectors(i[0],a),r[0].crossVectors(i[0],s[0]);for(let u=1;u<=e;u++){if(s[u]=s[u-1].clone(),r[u]=r[u-1].clone(),a.crossVectors(i[u-1],i[u]),a.length()>Number.EPSILON){a.normalize();let f=Math.acos(dt(i[u-1].dot(i[u]),-1,1));s[u].applyMatrix4(o.makeRotationAxis(a,f))}r[u].crossVectors(i[u],s[u])}if(t===!0){let u=Math.acos(dt(s[0].dot(s[e]),-1,1));if(u/=e,i[0].dot(a.crossVectors(s[0],s[e]))>0)u=-u;for(let f=1;f<=e;f++)s[f].applyMatrix4(o.makeRotationAxis(i[f],u*f)),r[f].crossVectors(i[f],s[f])}return{tangents:i,normals:s,binormals:r}}clone(){return new this.constructor().copy(this)}copy(e){return this.arcLengthDivisions=e.arcLengthDivisions,this.cacheArcLengths=null,this}toJSON(){let e={metadata:{version:4.7,type:"Curve",generator:"Curve.toJSON"}};return e.arcLengthDivisions=this.arcLengthDivisions,e.type=this.type,e}fromJSON(e){return this.arcLengthDivisions=e.arcLengthDivisions,this.cacheArcLengths=null,this}}class dr extends Ln{constructor(e=0,t=0,n=1,i=1,s=0,r=Math.PI*2,a=!1,o=0){super();this.isEllipseCurve=!0,this.type="EllipseCurve",this.aX=e,this.aY=t,this.xRadius=n,this.yRadius=i,this.aStartAngle=s,this.aEndAngle=r,this.aClockwise=a,this.aRotation=o}getPoint(e,t=new ve){let n=t,i=Math.PI*2,s=this.aEndAngle-this.aStartAngle,r=Math.abs(s)<Number.EPSILON;while(s<0)s+=i;while(s>i)s-=i;if(s<Number.EPSILON)if(r)s=0;else s=i;if(this.aClockwise===!0&&!r)if(s===i)s=-i;else s=s-i;let a=this.aStartAngle+e*s,o=this.aX+this.xRadius*Math.cos(a),l=this.aY+this.yRadius*Math.sin(a);if(this.aRotation!==0){let c=Math.cos(this.aRotation),h=Math.sin(this.aRotation),d=o-this.aX,u=l-this.aY;o=d*c-u*h+this.aX,l=d*h+u*c+this.aY}return n.set(o,l)}copy(e){return super.copy(e),this.aX=e.aX,this.aY=e.aY,this.xRadius=e.xRadius,this.yRadius=e.yRadius,this.aStartAngle=e.aStartAngle,this.aEndAngle=e.aEndAngle,this.aClockwise=e.aClockwise,this.aRotation=e.aRotation,this}toJSON(){let e=super.toJSON();return e.aX=this.aX,e.aY=this.aY,e.xRadius=this.xRadius,e.yRadius=this.yRadius,e.aStartAngle=this.aStartAngle,e.aEndAngle=this.aEndAngle,e.aClockwise=this.aClockwise,e.aRotation=this.aRotation,e}fromJSON(e){return super.fromJSON(e),this.aX=e.aX,this.aY=e.aY,this.xRadius=e.xRadius,this.yRadius=e.yRadius,this.aStartAngle=e.aStartAngle,this.aEndAngle=e.aEndAngle,this.aClockwise=e.aClockwise,this.aRotation=e.aRotation,this}}class Nl extends dr{constructor(e,t,n,i,s,r){super(e,t,n,n,i,s,r);this.isArcCurve=!0,this.type="ArcCurve"}}function Dl(){let e=0,t=0,n=0,i=0;function s(r,a,o,l){e=r,t=o,n=-3*r+3*a-2*o-l,i=2*r-2*a+o+l}return{initCatmullRom:function(r,a,o,l,c){s(a,o,c*(o-r),c*(l-a))},initNonuniformCatmullRom:function(r,a,o,l,c,h,d){let u=(a-r)/c-(o-r)/(c+h)+(o-a)/h,f=(o-a)/h-(l-a)/(h+d)+(l-o)/d;u*=h,f*=h,s(a,o,u,f)},calc:function(r){let a=r*r,o=a*r;return e+t*r+n*a+i*o}}}var Gc=new C,kc=new C,mo=new Dl,go=new Dl,_o=new Dl;class Ul extends Ln{constructor(e=[],t=!1,n="centripetal",i=0.5){super();this.isCatmullRomCurve3=!0,this.type="CatmullRomCurve3",this.points=e,this.closed=t,this.curveType=n,this.tension=i}getPoint(e,t=new C){let n=t,i=this.points,s=i.length,r=(s-(this.closed?0:1))*e,a=Math.floor(r),o=r-a;if(this.closed)a+=a>0?0:(Math.floor(Math.abs(a)/s)+1)*s;else if(o===0&&a===s-1)a=s-2,o=1;let l,c;if(this.closed||a>0)l=i[(a-1)%s];else kc.subVectors(i[0],i[1]).add(i[0]),l=kc;let h=i[a%s],d=i[(a+1)%s];if(this.closed||a+2<s)c=i[(a+2)%s];else Gc.subVectors(i[s-1],i[s-2]).add(i[s-1]),c=Gc;if(this.curveType==="centripetal"||this.curveType==="chordal"){let u=this.curveType==="chordal"?0.5:0.25,f=Math.pow(l.distanceToSquared(h),u),_=Math.pow(h.distanceToSquared(d),u),S=Math.pow(d.distanceToSquared(c),u);if(_<0.0001)_=1;if(f<0.0001)f=_;if(S<0.0001)S=_;mo.initNonuniformCatmullRom(l.x,h.x,d.x,c.x,f,_,S),go.initNonuniformCatmullRom(l.y,h.y,d.y,c.y,f,_,S),_o.initNonuniformCatmullRom(l.z,h.z,d.z,c.z,f,_,S)}else if(this.curveType==="catmullrom")mo.initCatmullRom(l.x,h.x,d.x,c.x,this.tension),go.initCatmullRom(l.y,h.y,d.y,c.y,this.tension),_o.initCatmullRom(l.z,h.z,d.z,c.z,this.tension);return n.set(mo.calc(o),go.calc(o),_o.calc(o)),n}copy(e){super.copy(e),this.points=[];for(let t=0,n=e.points.length;t<n;t++){let i=e.points[t];this.points.push(i.clone())}return this.closed=e.closed,this.curveType=e.curveType,this.tension=e.tension,this}toJSON(){let e=super.toJSON();e.points=[];for(let t=0,n=this.points.length;t<n;t++){let i=this.points[t];e.points.push(i.toArray())}return e.closed=this.closed,e.curveType=this.curveType,e.tension=this.tension,e}fromJSON(e){super.fromJSON(e),this.points=[];for(let t=0,n=e.points.length;t<n;t++){let i=e.points[t];this.points.push(new C().fromArray(i))}return this.closed=e.closed,this.curveType=e.curveType,this.tension=e.tension,this}}function Hc(e,t,n,i,s){let r=(i-t)*0.5,a=(s-n)*0.5,o=e*e,l=e*o;return(2*n-2*i+r+a)*l+(-3*n+3*i-2*r-a)*o+r*e+n}function Jd(e,t){let n=1-e;return n*n*t}function $d(e,t){return 2*(1-e)*e*t}function Kd(e,t){return e*e*t}function Ks(e,t,n,i){return Jd(e,t)+$d(e,n)+Kd(e,i)}function Qd(e,t){let n=1-e;return n*n*n*t}function jd(e,t){let n=1-e;return 3*n*n*e*t}function ef(e,t){return 3*(1-e)*e*e*t}function tf(e,t){return e*e*e*t}function Qs(e,t,n,i,s){return Qd(e,t)+jd(e,n)+ef(e,i)+tf(e,s)}class Ma extends Ln{constructor(e=new ve,t=new ve,n=new ve,i=new ve){super();this.isCubicBezierCurve=!0,this.type="CubicBezierCurve",this.v0=e,this.v1=t,this.v2=n,this.v3=i}getPoint(e,t=new ve){let n=t,i=this.v0,s=this.v1,r=this.v2,a=this.v3;return n.set(Qs(e,i.x,s.x,r.x,a.x),Qs(e,i.y,s.y,r.y,a.y)),n}copy(e){return super.copy(e),this.v0.copy(e.v0),this.v1.copy(e.v1),this.v2.copy(e.v2),this.v3.copy(e.v3),this}toJSON(){let e=super.toJSON();return e.v0=this.v0.toArray(),e.v1=this.v1.toArray(),e.v2=this.v2.toArray(),e.v3=this.v3.toArray(),e}fromJSON(e){return super.fromJSON(e),this.v0.fromArray(e.v0),this.v1.fromArray(e.v1),this.v2.fromArray(e.v2),this.v3.fromArray(e.v3),this}}class Rs extends Ln{constructor(e=new C,t=new C,n=new C,i=new C){super();this.isCubicBezierCurve3=!0,this.type="CubicBezierCurve3",this.v0=e,this.v1=t,this.v2=n,this.v3=i}getPoint(e,t=new C){let n=t,i=this.v0,s=this.v1,r=this.v2,a=this.v3;return n.set(Qs(e,i.x,s.x,r.x,a.x),Qs(e,i.y,s.y,r.y,a.y),Qs(e,i.z,s.z,r.z,a.z)),n}copy(e){return super.copy(e),this.v0.copy(e.v0),this.v1.copy(e.v1),this.v2.copy(e.v2),this.v3.copy(e.v3),this}toJSON(){let e=super.toJSON();return e.v0=this.v0.toArray(),e.v1=this.v1.toArray(),e.v2=this.v2.toArray(),e.v3=this.v3.toArray(),e}fromJSON(e){return super.fromJSON(e),this.v0.fromArray(e.v0),this.v1.fromArray(e.v1),this.v2.fromArray(e.v2),this.v3.fromArray(e.v3),this}}class ba extends Ln{constructor(e=new ve,t=new ve){super();this.isLineCurve=!0,this.type="LineCurve",this.v1=e,this.v2=t}getPoint(e,t=new ve){let n=t;if(e===1)n.copy(this.v2);else n.copy(this.v2).sub(this.v1),n.multiplyScalar(e).add(this.v1);return n}getPointAt(e,t){return this.getPoint(e,t)}getTangent(e,t=new ve){return t.subVectors(this.v2,this.v1).normalize()}getTangentAt(e,t){return this.getTangent(e,t)}copy(e){return super.copy(e),this.v1.copy(e.v1),this.v2.copy(e.v2),this}toJSON(){let e=super.toJSON();return e.v1=this.v1.toArray(),e.v2=this.v2.toArray(),e}fromJSON(e){return super.fromJSON(e),this.v1.fromArray(e.v1),this.v2.fromArray(e.v2),this}}class Fl extends Ln{constructor(e=new C,t=new C){super();this.isLineCurve3=!0,this.type="LineCurve3",this.v1=e,this.v2=t}getPoint(e,t=new C){let n=t;if(e===1)n.copy(this.v2);else n.copy(this.v2).sub(this.v1),n.multiplyScalar(e).add(this.v1);return n}getPointAt(e,t){return this.getPoint(e,t)}getTangent(e,t=new C){return t.subVectors(this.v2,this.v1).normalize()}getTangentAt(e,t){return this.getTangent(e,t)}copy(e){return super.copy(e),this.v1.copy(e.v1),this.v2.copy(e.v2),this}toJSON(){let e=super.toJSON();return e.v1=this.v1.toArray(),e.v2=this.v2.toArray(),e}fromJSON(e){return super.fromJSON(e),this.v1.fromArray(e.v1),this.v2.fromArray(e.v2),this}}class wa extends Ln{constructor(e=new ve,t=new ve,n=new ve){super();this.isQuadraticBezierCurve=!0,this.type="QuadraticBezierCurve",this.v0=e,this.v1=t,this.v2=n}getPoint(e,t=new ve){let n=t,i=this.v0,s=this.v1,r=this.v2;return n.set(Ks(e,i.x,s.x,r.x),Ks(e,i.y,s.y,r.y)),n}copy(e){return super.copy(e),this.v0.copy(e.v0),this.v1.copy(e.v1),this.v2.copy(e.v2),this}toJSON(){let e=super.toJSON();return e.v0=this.v0.toArray(),e.v1=this.v1.toArray(),e.v2=this.v2.toArray(),e}fromJSON(e){return super.fromJSON(e),this.v0.fromArray(e.v0),this.v1.fromArray(e.v1),this.v2.fromArray(e.v2),this}}class Ta extends Ln{constructor(e=new C,t=new C,n=new C){super();this.isQuadraticBezierCurve3=!0,this.type="QuadraticBezierCurve3",this.v0=e,this.v1=t,this.v2=n}getPoint(e,t=new C){let n=t,i=this.v0,s=this.v1,r=this.v2;return n.set(Ks(e,i.x,s.x,r.x),Ks(e,i.y,s.y,r.y),Ks(e,i.z,s.z,r.z)),n}copy(e){return super.copy(e),this.v0.copy(e.v0),this.v1.copy(e.v1),this.v2.copy(e.v2),this}toJSON(){let e=super.toJSON();return e.v0=this.v0.toArray(),e.v1=this.v1.toArray(),e.v2=this.v2.toArray(),e}fromJSON(e){return super.fromJSON(e),this.v0.fromArray(e.v0),this.v1.fromArray(e.v1),this.v2.fromArray(e.v2),this}}class Ea extends Ln{constructor(e=[]){super();this.isSplineCurve=!0,this.type="SplineCurve",this.points=e}getPoint(e,t=new ve){let n=t,i=this.points,s=(i.length-1)*e,r=Math.floor(s),a=s-r,o=i[r===0?r:r-1],l=i[r],c=i[r>i.length-2?i.length-1:r+1],h=i[r>i.length-3?i.length-1:r+2];return n.set(Hc(a,o.x,l.x,c.x,h.x),Hc(a,o.y,l.y,c.y,h.y)),n}copy(e){super.copy(e),this.points=[];for(let t=0,n=e.points.length;t<n;t++){let i=e.points[t];this.points.push(i.clone())}return this}toJSON(){let e=super.toJSON();e.points=[];for(let t=0,n=this.points.length;t<n;t++){let i=this.points[t];e.points.push(i.toArray())}return e}fromJSON(e){super.fromJSON(e),this.points=[];for(let t=0,n=e.points.length;t<n;t++){let i=e.points[t];this.points.push(new ve().fromArray(i))}return this}}var na=Object.freeze({__proto__:null,ArcCurve:Nl,CatmullRomCurve3:Ul,CubicBezierCurve:Ma,CubicBezierCurve3:Rs,EllipseCurve:dr,LineCurve:ba,LineCurve3:Fl,QuadraticBezierCurve:wa,QuadraticBezierCurve3:Ta,SplineCurve:Ea});class Ol extends Ln{constructor(){super();this.type="CurvePath",this.curves=[],this.autoClose=!1,this.cacheLengths=null}add(e){this.curves.push(e)}closePath(){let e=this.curves[0].getPoint(0),t=this.curves[this.curves.length-1].getPoint(1);if(!e.equals(t)){let n=e.isVector2===!0?"LineCurve":"LineCurve3";this.curves.push(new na[n](t,e))}return this}getPoint(e,t){let n=e*this.getLength(),i=this.getCurveLengths(),s=0;while(s<i.length){if(i[s]>=n){let r=i[s]-n,a=this.curves[s],o=a.getLength(),l=o===0?0:1-r/o;return a.getPointAt(l,t)}s++}return null}getLength(){let e=this.getCurveLengths();return e[e.length-1]}updateArcLengths(){this.needsUpdate=!0,this.cacheLengths=null,this.getCurveLengths()}getCurveLengths(){if(this.cacheLengths&&this.cacheLengths.length===this.curves.length)return this.cacheLengths;let e=[],t=0;for(let n=0,i=this.curves.length;n<i;n++)t+=this.curves[n].getLength(),e.push(t);return this.cacheLengths=e,e}getSpacedPoints(e=40){let t=[];for(let n=0;n<=e;n++)t.push(this.getPoint(n/e));if(this.autoClose)t.push(t[0]);return t}getPoints(e=12){let t=[],n;for(let i=0,s=this.curves;i<s.length;i++){let r=s[i],a=r.isEllipseCurve?e*2:r.isLineCurve||r.isLineCurve3?1:r.isSplineCurve?e*r.points.length:e,o=r.getPoints(a);for(let l=0;l<o.length;l++){let c=o[l];if(n&&n.equals(c))continue;t.push(c),n=c}}if(this.autoClose&&t.length>1&&!t[t.length-1].equals(t[0]))t.push(t[0]);return t}copy(e){super.copy(e),this.curves=[];for(let t=0,n=e.curves.length;t<n;t++){let i=e.curves[t];this.curves.push(i.clone())}return this.autoClose=e.autoClose,this.cacheLengths=null,this}toJSON(){let e=super.toJSON();e.autoClose=this.autoClose,e.curves=[];for(let t=0,n=this.curves.length;t<n;t++){let i=this.curves[t];e.curves.push(i.toJSON())}return e}fromJSON(e){super.fromJSON(e),this.autoClose=e.autoClose,this.curves=[];for(let t=0,n=e.curves.length;t<n;t++){let i=e.curves[t];this.curves.push(new na[i.type]().fromJSON(i))}return this.cacheLengths=null,this}}class ia extends Ol{constructor(e){super();if(this.type="Path",this.currentPoint=new ve,e)this.setFromPoints(e)}setFromPoints(e){this.moveTo(e[0].x,e[0].y);for(let t=1,n=e.length;t<n;t++)this.lineTo(e[t].x,e[t].y);return this}moveTo(e,t){return this.currentPoint.set(e,t),this}lineTo(e,t){let n=new ba(this.currentPoint.clone(),new ve(e,t));return this.curves.push(n),this.currentPoint.set(e,t),this}quadraticCurveTo(e,t,n,i){let s=new wa(this.currentPoint.clone(),new ve(e,t),new ve(n,i));return this.curves.push(s),this.currentPoint.set(n,i),this}bezierCurveTo(e,t,n,i,s,r){let a=new Ma(this.currentPoint.clone(),new ve(e,t),new ve(n,i),new ve(s,r));return this.curves.push(a),this.currentPoint.set(s,r),this}splineThru(e){let t=[this.currentPoint.clone()].concat(e),n=new Ea(t);return this.curves.push(n),this.currentPoint.copy(e[e.length-1]),this}arc(e,t,n,i,s,r){let a=this.currentPoint.x,o=this.currentPoint.y;return this.absarc(e+a,t+o,n,i,s,r),this}absarc(e,t,n,i,s,r){return this.absellipse(e,t,n,n,i,s,r),this}ellipse(e,t,n,i,s,r,a,o){let l=this.currentPoint.x,c=this.currentPoint.y;return this.absellipse(e+l,t+c,n,i,s,r,a,o),this}absellipse(e,t,n,i,s,r,a,o){let l=new dr(e,t,n,i,s,r,a,o);if(this.curves.length>0){let h=l.getPoint(0);if(!h.equals(this.currentPoint))this.lineTo(h.x,h.y)}this.curves.push(l);let c=l.getPoint(1);return this.currentPoint.copy(c),this}copy(e){return super.copy(e),this.currentPoint.copy(e.currentPoint),this}toJSON(){let e=super.toJSON();return e.currentPoint=this.currentPoint.toArray(),e}fromJSON(e){return super.fromJSON(e),this.currentPoint.fromArray(e.currentPoint),this}}class Cs extends ia{constructor(e){super(e);this.uuid=Vi(),this.type="Shape",this.holes=[]}getPointsHoles(e){let t=[];for(let n=0,i=this.holes.length;n<i;n++)t[n]=this.holes[n].getPoints(e);return t}extractPoints(e){return{shape:this.getPoints(e),holes:this.getPointsHoles(e)}}copy(e){super.copy(e),this.holes=[];for(let t=0,n=e.holes.length;t<n;t++){let i=e.holes[t];this.holes.push(i.clone())}return this}toJSON(){let e=super.toJSON();e.uuid=this.uuid,e.holes=[];for(let t=0,n=this.holes.length;t<n;t++){let i=this.holes[t];e.holes.push(i.toJSON())}return e}fromJSON(e){super.fromJSON(e),this.uuid=e.uuid,this.holes=[];for(let t=0,n=e.holes.length;t<n;t++){let i=e.holes[t];this.holes.push(new ia().fromJSON(i))}return this}}function nf(e,t,n=2){let i=t&&t.length,s=i?t[0]*n:e.length,r=su(e,0,s,n,!0),a=[];if(!r||r.next===r.prev)return a;let o,l,c;if(i)r=lf(e,t,r,n);if(e.length>80*n){o=e[0],l=e[1];let h=o,d=l;for(let u=n;u<s;u+=n){let f=e[u],_=e[u+1];if(f<o)o=f;if(_<l)l=_;if(f>h)h=f;if(_>d)d=_}c=Math.max(h-o,d-l),c=c!==0?32767/c:0}return er(r,a,n,o,l,c,0),a}function su(e,t,n,i,s){let r;if(s===vf(e,t,n,i)>0)for(let a=t;a<n;a+=i)r=Wc(a/i|0,e[a],e[a+1],r);else for(let a=n-i;a>=t;a-=i)r=Wc(a/i|0,e[a],e[a+1],r);if(r&&xs(r,r.next))nr(r),r=r.next;return r}function zi(e,t){if(!e)return e;if(!t)t=e;let n=e,i;do if(i=!1,!n.steiner&&(xs(n,n.next)||kt(n.prev,n,n.next)===0)){if(nr(n),n=t=n.prev,n===n.next)break;i=!0}else n=n.next;while(i||n!==t);return t}function er(e,t,n,i,s,r,a){if(!e)return;if(!a&&r)ff(e,i,s,r);let o=e;while(e.prev!==e.next){let l=e.prev,c=e.next;if(r?rf(e,i,s,r):sf(e)){t.push(l.i,e.i,c.i),nr(e),e=c.next,o=c.next;continue}if(e=c,e===o){if(!a)er(zi(e),t,n,i,s,r,1);else if(a===1)e=af(zi(e),t),er(e,t,n,i,s,r,2);else if(a===2)of(e,t,n,i,s,r);break}}}function sf(e){let t=e.prev,n=e,i=e.next;if(kt(t,n,i)>=0)return!1;let s=t.x,r=n.x,a=i.x,o=t.y,l=n.y,c=i.y,h=Math.min(s,r,a),d=Math.min(o,l,c),u=Math.max(s,r,a),f=Math.max(o,l,c),_=i.next;while(_!==t){if(_.x>=h&&_.x<=u&&_.y>=d&&_.y<=f&&Ys(s,o,r,l,a,c,_.x,_.y)&&kt(_.prev,_,_.next)>=0)return!1;_=_.next}return!0}function rf(e,t,n,i){let s=e.prev,r=e,a=e.next;if(kt(s,r,a)>=0)return!1;let o=s.x,l=r.x,c=a.x,h=s.y,d=r.y,u=a.y,f=Math.min(o,l,c),_=Math.min(h,d,u),S=Math.max(o,l,c),p=Math.max(h,d,u),m=yo(f,_,t,n,i),b=yo(S,p,t,n,i),{prevZ:w,nextZ:y}=e;while(w&&w.z>=m&&y&&y.z<=b){if(w.x>=f&&w.x<=S&&w.y>=_&&w.y<=p&&w!==s&&w!==a&&Ys(o,h,l,d,c,u,w.x,w.y)&&kt(w.prev,w,w.next)>=0)return!1;if(w=w.prevZ,y.x>=f&&y.x<=S&&y.y>=_&&y.y<=p&&y!==s&&y!==a&&Ys(o,h,l,d,c,u,y.x,y.y)&&kt(y.prev,y,y.next)>=0)return!1;y=y.nextZ}while(w&&w.z>=m){if(w.x>=f&&w.x<=S&&w.y>=_&&w.y<=p&&w!==s&&w!==a&&Ys(o,h,l,d,c,u,w.x,w.y)&&kt(w.prev,w,w.next)>=0)return!1;w=w.prevZ}while(y&&y.z<=b){if(y.x>=f&&y.x<=S&&y.y>=_&&y.y<=p&&y!==s&&y!==a&&Ys(o,h,l,d,c,u,y.x,y.y)&&kt(y.prev,y,y.next)>=0)return!1;y=y.nextZ}return!0}function af(e,t){let n=e;do{let i=n.prev,s=n.next.next;if(!xs(i,s)&&au(i,n,n.next,s)&&tr(i,s)&&tr(s,i))t.push(i.i,n.i,s.i),nr(n),nr(n.next),n=e=s;n=n.next}while(n!==e);return zi(n)}function of(e,t,n,i,s,r){let a=e;do{let o=a.next.next;while(o!==a.prev){if(a.i!==o.i&&gf(a,o)){let l=ou(a,o);a=zi(a,a.next),l=zi(l,l.next),er(a,t,n,i,s,r,0),er(l,t,n,i,s,r,0);return}o=o.next}a=a.next}while(a!==e)}function lf(e,t,n,i){let s=[];for(let r=0,a=t.length;r<a;r++){let o=t[r]*i,l=r<a-1?t[r+1]*i:e.length,c=su(e,o,l,i,!1);if(c===c.next)c.steiner=!0;s.push(mf(c))}s.sort(cf);for(let r=0;r<s.length;r++)n=hf(s[r],n);return n}function cf(e,t){let n=e.x-t.x;if(n===0){if(n=e.y-t.y,n===0){let i=(e.next.y-e.y)/(e.next.x-e.x),s=(t.next.y-t.y)/(t.next.x-t.x);n=i-s}}return n}function hf(e,t){let n=uf(e,t);if(!n)return t;let i=ou(n,e);return zi(i,i.next),zi(n,n.next)}function uf(e,t){let n=t,{x:i,y:s}=e,r=-1/0,a;if(xs(e,n))return n;do{if(xs(e,n.next))return n.next;else if(s<=n.y&&s>=n.next.y&&n.next.y!==n.y){let d=n.x+(s-n.y)*(n.next.x-n.x)/(n.next.y-n.y);if(d<=i&&d>r){if(r=d,a=n.x<n.next.x?n:n.next,d===i)return a}}n=n.next}while(n!==t);if(!a)return null;let o=a,l=a.x,c=a.y,h=1/0;n=a;do{if(i>=n.x&&n.x>=l&&i!==n.x&&ru(s<c?i:r,s,l,c,s<c?r:i,s,n.x,n.y)){let d=Math.abs(s-n.y)/(i-n.x);if(tr(n,e)&&(d<h||d===h&&(n.x>a.x||n.x===a.x&&df(a,n))))a=n,h=d}n=n.next}while(n!==o);return a}function df(e,t){return kt(e.prev,e,t.prev)<0&&kt(t.next,e,e.next)<0}function ff(e,t,n,i){let s=e;do{if(s.z===0)s.z=yo(s.x,s.y,t,n,i);s.prevZ=s.prev,s.nextZ=s.next,s=s.next}while(s!==e);s.prevZ.nextZ=null,s.prevZ=null,pf(s)}function pf(e){let t,n=1;do{let i=e,s;e=null;let r=null;t=0;while(i){t++;let a=i,o=0;for(let c=0;c<n;c++)if(o++,a=a.nextZ,!a)break;let l=n;while(o>0||l>0&&a){if(o!==0&&(l===0||!a||i.z<=a.z))s=i,i=i.nextZ,o--;else s=a,a=a.nextZ,l--;if(r)r.nextZ=s;else e=s;s.prevZ=r,r=s}i=a}r.nextZ=null,n*=2}while(t>1);return e}function yo(e,t,n,i,s){return e=(e-n)*s|0,t=(t-i)*s|0,e=(e|e<<8)&16711935,e=(e|e<<4)&252645135,e=(e|e<<2)&858993459,e=(e|e<<1)&1431655765,t=(t|t<<8)&16711935,t=(t|t<<4)&252645135,t=(t|t<<2)&858993459,t=(t|t<<1)&1431655765,e|t<<1}function mf(e){let t=e,n=e;do{if(t.x<n.x||t.x===n.x&&t.y<n.y)n=t;t=t.next}while(t!==e);return n}function ru(e,t,n,i,s,r,a,o){return(s-a)*(t-o)>=(e-a)*(r-o)&&(e-a)*(i-o)>=(n-a)*(t-o)&&(n-a)*(r-o)>=(s-a)*(i-o)}function Ys(e,t,n,i,s,r,a,o){return!(e===a&&t===o)&&ru(e,t,n,i,s,r,a,o)}function gf(e,t){return e.next.i!==t.i&&e.prev.i!==t.i&&!_f(e,t)&&(tr(e,t)&&tr(t,e)&&xf(e,t)&&(kt(e.prev,e,t.prev)||kt(e,t.prev,t))||xs(e,t)&&kt(e.prev,e,e.next)>0&&kt(t.prev,t,t.next)>0)}function kt(e,t,n){return(t.y-e.y)*(n.x-t.x)-(t.x-e.x)*(n.y-t.y)}function xs(e,t){return e.x===t.x&&e.y===t.y}function au(e,t,n,i){let s=Qr(kt(e,t,n)),r=Qr(kt(e,t,i)),a=Qr(kt(n,i,e)),o=Qr(kt(n,i,t));if(s!==r&&a!==o)return!0;if(s===0&&Kr(e,n,t))return!0;if(r===0&&Kr(e,i,t))return!0;if(a===0&&Kr(n,e,i))return!0;if(o===0&&Kr(n,t,i))return!0;return!1}function Kr(e,t,n){return t.x<=Math.max(e.x,n.x)&&t.x>=Math.min(e.x,n.x)&&t.y<=Math.max(e.y,n.y)&&t.y>=Math.min(e.y,n.y)}function Qr(e){return e>0?1:e<0?-1:0}function _f(e,t){let n=e;do{if(n.i!==e.i&&n.next.i!==e.i&&n.i!==t.i&&n.next.i!==t.i&&au(n,n.next,e,t))return!0;n=n.next}while(n!==e);return!1}function tr(e,t){return kt(e.prev,e,e.next)<0?kt(e,t,e.next)>=0&&kt(e,e.prev,t)>=0:kt(e,t,e.prev)<0||kt(e,e.next,t)<0}function xf(e,t){let n=e,i=!1,s=(e.x+t.x)/2,r=(e.y+t.y)/2;do{if(n.y>r!==n.next.y>r&&n.next.y!==n.y&&s<(n.next.x-n.x)*(r-n.y)/(n.next.y-n.y)+n.x)i=!i;n=n.next}while(n!==e);return i}function ou(e,t){let n=So(e.i,e.x,e.y),i=So(t.i,t.x,t.y),s=e.next,r=t.prev;return e.next=t,t.prev=e,n.next=s,s.prev=n,i.next=n,n.prev=i,r.next=i,i.prev=r,i}function Wc(e,t,n,i){let s=So(e,t,n);if(!i)s.prev=s,s.next=s;else s.next=i.next,s.prev=i,i.next.prev=s,i.next=s;return s}function nr(e){if(e.next.prev=e.prev,e.prev.next=e.next,e.prevZ)e.prevZ.nextZ=e.nextZ;if(e.nextZ)e.nextZ.prevZ=e.prevZ}function So(e,t,n){return{i:e,x:t,y:n,prev:null,next:null,z:0,prevZ:null,nextZ:null,steiner:!1}}function vf(e,t,n,i){let s=0;for(let r=t,a=n-i;r<n;r+=i)s+=(e[a]-e[r])*(e[r+1]+e[a+1]),a=r;return s}class lu{static triangulate(e,t,n=2){return nf(e,t,n)}}class Fi{static area(e){let t=e.length,n=0;for(let i=t-1,s=0;s<t;i=s++)n+=e[i].x*e[s].y-e[s].x*e[i].y;return n*0.5}static isClockWise(e){return Fi.area(e)<0}static triangulateShape(e,t){let n=[],i=[],s=[];Vc(e),Xc(n,e);let r=e.length;t.forEach(Vc);for(let o=0;o<t.length;o++)i.push(r),r+=t[o].length,Xc(n,t[o]);let a=lu.triangulate(n,i);for(let o=0;o<a.length;o+=3)s.push(a.slice(o,o+3));return s}}function Vc(e){let t=e.length;if(t>2&&e[t-1].equals(e[0]))e.pop()}function Xc(e,t){for(let n=0;n<t.length;n++)e.push(t[n].x),e.push(t[n].y)}class qi extends tn{constructor(e=new Cs([new ve(0.5,0.5),new ve(-0.5,0.5),new ve(-0.5,-0.5),new ve(0.5,-0.5)]),t={}){super();this.type="ExtrudeGeometry",this.parameters={shapes:e,options:t},e=Array.isArray(e)?e:[e];let n=this,i=[],s=[];for(let a=0,o=e.length;a<o;a++){let l=e[a];r(l)}this.setAttribute("position",new Dt(i,3)),this.setAttribute("uv",new Dt(s,2)),this.computeVertexNormals();function r(a){let o=[],l=t.curveSegments!==void 0?t.curveSegments:12,c=t.steps!==void 0?t.steps:1,h=t.depth!==void 0?t.depth:1,d=t.bevelEnabled!==void 0?t.bevelEnabled:!0,u=t.bevelThickness!==void 0?t.bevelThickness:0.2,f=t.bevelSize!==void 0?t.bevelSize:u-0.1,_=t.bevelOffset!==void 0?t.bevelOffset:0,S=t.bevelSegments!==void 0?t.bevelSegments:3,p=t.extrudePath,m=t.UVGenerator!==void 0?t.UVGenerator:yf,b,w=!1,y,E,R,g;if(p){b=p.getSpacedPoints(c),w=!0,d=!1;let ee=p.isCatmullRomCurve3?p.closed:!1;y=p.computeFrenetFrames(c,ee),E=new C,R=new C,g=new C}if(!d)S=0,u=0,f=0,_=0;let M=a.extractPoints(l),{shape:I,holes:B}=M;if(!Fi.isClockWise(I)){I=I.reverse();for(let ee=0,ce=B.length;ee<ce;ee++){let de=B[ee];if(Fi.isClockWise(de))B[ee]=de.reverse()}}function G(ee){let we=ee[0];for(let Te=1;Te<=ee.length;Te++){let ze=Te%ee.length,Oe=ee[ze],$e=Oe.x-we.x,rt=Oe.y-we.y,xt=$e*$e+rt*rt,D=Math.max(Math.abs(Oe.x),Math.abs(Oe.y),Math.abs(we.x),Math.abs(we.y)),Wt=0.000000000000000000010000000000000001*D*D;if(xt<=Wt){ee.splice(ze,1),Te--;continue}we=Oe}}G(I),B.forEach(G);let j=B.length,A=I;for(let ee=0;ee<j;ee++){let ce=B[ee];I=I.concat(ce)}function X(ee,ce,de){if(!ce)Ke("ExtrudeGeometry: vec does not exist");return ee.clone().addScaledVector(ce,de)}let Y=I.length;function z(ee,ce,de){let we,Te,ze,Oe=ee.x-ce.x,$e=ee.y-ce.y,rt=de.x-ee.x,xt=de.y-ee.y,D=Oe*Oe+$e*$e,Wt=Oe*xt-$e*rt;if(Math.abs(Wt)>Number.EPSILON){let tt=Math.sqrt(D),Ft=Math.sqrt(rt*rt+xt*xt),_e=ce.x-$e/tt,St=ce.y+Oe/tt,We=de.x-xt/Ft,qe=de.y+rt/Ft,Pt=((We-_e)*xt-(qe-St)*rt)/(Oe*xt-$e*rt);we=_e+Oe*Pt-ee.x,Te=St+$e*Pt-ee.y;let T=we*we+Te*Te;if(T<=2)return new ve(we,Te);else ze=Math.sqrt(T/2)}else{let tt=!1;if(Oe>Number.EPSILON){if(rt>Number.EPSILON)tt=!0}else if(Oe<-Number.EPSILON){if(rt<-Number.EPSILON)tt=!0}else if(Math.sign($e)===Math.sign(xt))tt=!0;if(tt)we=-$e,Te=Oe,ze=Math.sqrt(D);else we=Oe,Te=$e,ze=Math.sqrt(D/2)}return new ve(we/ze,Te/ze)}let oe=[];for(let ee=0,ce=A.length,de=ce-1,we=ee+1;ee<ce;ee++,de++,we++){if(de===ce)de=0;if(we===ce)we=0;oe[ee]=z(A[ee],A[de],A[we])}let W=[],Z,se=oe.concat();for(let ee=0,ce=j;ee<ce;ee++){let de=B[ee];Z=[];for(let we=0,Te=de.length,ze=Te-1,Oe=we+1;we<Te;we++,ze++,Oe++){if(ze===Te)ze=0;if(Oe===Te)Oe=0;Z[we]=z(de[we],de[ze],de[Oe])}W.push(Z),se=se.concat(Z)}let Ee;if(S===0)Ee=Fi.triangulateShape(A,B);else{let ee=[],ce=[];for(let de=0;de<S;de++){let we=de/S,Te=u*Math.cos(we*Math.PI/2),ze=f*Math.sin(we*Math.PI/2)+_;for(let Oe=0,$e=A.length;Oe<$e;Oe++){let rt=X(A[Oe],oe[Oe],ze);if(Me(rt.x,rt.y,-Te),we===0)ee.push(rt)}for(let Oe=0,$e=j;Oe<$e;Oe++){let rt=B[Oe];Z=W[Oe];let xt=[];for(let D=0,Wt=rt.length;D<Wt;D++){let tt=X(rt[D],Z[D],ze);if(Me(tt.x,tt.y,-Te),we===0)xt.push(tt)}if(we===0)ce.push(xt)}}Ee=Fi.triangulateShape(ee,ce)}let K=Ee.length,ie=f+_;for(let ee=0;ee<Y;ee++){let ce=d?X(I[ee],se[ee],ie):I[ee];if(!w)Me(ce.x,ce.y,0);else R.copy(y.normals[0]).multiplyScalar(ce.x),E.copy(y.binormals[0]).multiplyScalar(ce.y),g.copy(b[0]).add(R).add(E),Me(g.x,g.y,g.z)}for(let ee=1;ee<=c;ee++)for(let ce=0;ce<Y;ce++){let de=d?X(I[ce],se[ce],ie):I[ce];if(!w)Me(de.x,de.y,h/c*ee);else R.copy(y.normals[ee]).multiplyScalar(de.x),E.copy(y.binormals[ee]).multiplyScalar(de.y),g.copy(b[ee]).add(R).add(E),Me(g.x,g.y,g.z)}for(let ee=S-1;ee>=0;ee--){let ce=ee/S,de=u*Math.cos(ce*Math.PI/2),we=f*Math.sin(ce*Math.PI/2)+_;for(let Te=0,ze=A.length;Te<ze;Te++){let Oe=X(A[Te],oe[Te],we);Me(Oe.x,Oe.y,h+de)}for(let Te=0,ze=B.length;Te<ze;Te++){let Oe=B[Te];Z=W[Te];for(let $e=0,rt=Oe.length;$e<rt;$e++){let xt=X(Oe[$e],Z[$e],we);if(!w)Me(xt.x,xt.y,h+de);else Me(xt.x,xt.y+b[c-1].y,b[c-1].x+de)}}}Ce(),Ue();function Ce(){let ee=i.length/3;if(d){let ce=0,de=Y*ce;for(let we=0;we<K;we++){let Te=Ee[we];ft(Te[2]+de,Te[1]+de,Te[0]+de)}ce=c+S*2,de=Y*ce;for(let we=0;we<K;we++){let Te=Ee[we];ft(Te[0]+de,Te[1]+de,Te[2]+de)}}else{for(let ce=0;ce<K;ce++){let de=Ee[ce];ft(de[2],de[1],de[0])}for(let ce=0;ce<K;ce++){let de=Ee[ce];ft(de[0]+Y*c,de[1]+Y*c,de[2]+Y*c)}}n.addGroup(ee,i.length/3-ee,0)}function Ue(){let ee=i.length/3,ce=0;Fe(A,ce),ce+=A.length;for(let de=0,we=B.length;de<we;de++){let Te=B[de];Fe(Te,ce),ce+=Te.length}n.addGroup(ee,i.length/3-ee,1)}function Fe(ee,ce){let de=ee.length;while(--de>=0){let we=de,Te=de-1;if(Te<0)Te=ee.length-1;for(let ze=0,Oe=c+S*2;ze<Oe;ze++){let $e=Y*ze,rt=Y*(ze+1),xt=ce+we+$e,D=ce+Te+$e,Wt=ce+Te+rt,tt=ce+we+rt;at(xt,D,Wt,tt)}}}function Me(ee,ce,de){o.push(ee),o.push(ce),o.push(de)}function ft(ee,ce,de){Xe(ee),Xe(ce),Xe(de);let we=i.length/3,Te=m.generateTopUV(n,i,we-3,we-2,we-1);ht(Te[0]),ht(Te[1]),ht(Te[2])}function at(ee,ce,de,we){Xe(ee),Xe(ce),Xe(we),Xe(ce),Xe(de),Xe(we);let Te=i.length/3,ze=m.generateSideWallUV(n,i,Te-6,Te-3,Te-2,Te-1);ht(ze[0]),ht(ze[1]),ht(ze[3]),ht(ze[1]),ht(ze[2]),ht(ze[3])}function Xe(ee){i.push(o[ee*3+0]),i.push(o[ee*3+1]),i.push(o[ee*3+2])}function ht(ee){s.push(ee.x),s.push(ee.y)}}}copy(e){return super.copy(e),this.parameters=Object.assign({},e.parameters),this}toJSON(){let e=super.toJSON(),t=this.parameters.shapes,n=this.parameters.options;return Sf(t,n,e)}static fromJSON(e,t){let n=[];for(let s=0,r=e.shapes.length;s<r;s++){let a=t[e.shapes[s]];n.push(a)}let i=e.options.extrudePath;if(i!==void 0)e.options.extrudePath=new na[i.type]().fromJSON(i);return new qi(n,e.options)}}var yf={generateTopUV:function(e,t,n,i,s){let r=t[n*3],a=t[n*3+1],o=t[i*3],l=t[i*3+1],c=t[s*3],h=t[s*3+1];return[new ve(r,a),new ve(o,l),new ve(c,h)]},generateSideWallUV:function(e,t,n,i,s,r){let a=t[n*3],o=t[n*3+1],l=t[n*3+2],c=t[i*3],h=t[i*3+1],d=t[i*3+2],u=t[s*3],f=t[s*3+1],_=t[s*3+2],S=t[r*3],p=t[r*3+1],m=t[r*3+2];if(Math.abs(o-h)<Math.abs(a-c))return[new ve(a,1-l),new ve(c,1-d),new ve(u,1-_),new ve(S,1-m)];else return[new ve(o,1-l),new ve(h,1-d),new ve(f,1-_),new ve(p,1-m)]}};function Sf(e,t,n){if(n.shapes=[],Array.isArray(e))for(let i=0,s=e.length;i<s;i++){let r=e[i];n.shapes.push(r.uuid)}else n.shapes.push(e.uuid);if(n.options=Object.assign({},t),t.extrudePath!==void 0)n.options.extrudePath=t.extrudePath.toJSON();return n}class Zi extends tn{constructor(e=1,t=1,n=1,i=1){super();this.type="PlaneGeometry",this.parameters={width:e,height:t,widthSegments:n,heightSegments:i};let s=e/2,r=t/2,a=Math.floor(n),o=Math.floor(i),l=a+1,c=o+1,h=e/a,d=t/o,u=[],f=[],_=[],S=[];for(let p=0;p<c;p++){let m=p*d-r;for(let b=0;b<l;b++){let w=b*h-s;f.push(w,-m,0),_.push(0,0,1),S.push(b/a),S.push(1-p/o)}}for(let p=0;p<o;p++)for(let m=0;m<a;m++){let b=m+l*p,w=m+l*(p+1),y=m+1+l*(p+1),E=m+1+l*p;u.push(b,w,E),u.push(w,y,E)}this.setIndex(u),this.setAttribute("position",new Dt(f,3)),this.setAttribute("normal",new Dt(_,3)),this.setAttribute("uv",new Dt(S,2))}copy(e){return super.copy(e),this.parameters=Object.assign({},e.parameters),this}static fromJSON(e){return new Zi(e.width,e.height,e.widthSegments,e.heightSegments)}}class hi extends tn{constructor(e=1,t=32,n=16,i=0,s=Math.PI*2,r=0,a=Math.PI){super();this.type="SphereGeometry",this.parameters={radius:e,widthSegments:t,heightSegments:n,phiStart:i,phiLength:s,thetaStart:r,thetaLength:a},t=Math.max(3,Math.floor(t)),n=Math.max(2,Math.floor(n));let o=Math.min(r+a,Math.PI),l=0,c=[],h=new C,d=new C,u=[],f=[],_=[],S=[];for(let p=0;p<=n;p++){let m=[],b=p/n,w=r+b*a,y=e*Math.cos(w),E=Math.sqrt(e*e-y*y),R=0;if(p===0&&r===0)R=0.5/t;else if(p===n&&o===Math.PI)R=-0.5/t;for(let g=0;g<=t;g++){let M=g/t,I=i+M*s;h.x=-E*Math.cos(I),h.y=y,h.z=E*Math.sin(I),f.push(h.x,h.y,h.z),d.copy(h).normalize(),_.push(d.x,d.y,d.z),S.push(M+R,1-b),m.push(l++)}c.push(m)}for(let p=0;p<n;p++)for(let m=0;m<t;m++){let b=c[p][m+1],w=c[p][m],y=c[p+1][m],E=c[p+1][m+1];if(p!==0||r>0)u.push(b,w,E);if(p!==n-1||o<Math.PI)u.push(w,y,E)}this.setIndex(u),this.setAttribute("position",new Dt(f,3)),this.setAttribute("normal",new Dt(_,3)),this.setAttribute("uv",new Dt(S,2))}copy(e){return super.copy(e),this.parameters=Object.assign({},e.parameters),this}static fromJSON(e){return new hi(e.radius,e.widthSegments,e.heightSegments,e.phiStart,e.phiLength,e.thetaStart,e.thetaLength)}}class Ps extends tn{constructor(e=1,t=0.4,n=12,i=48,s=Math.PI*2,r=0,a=Math.PI*2){super();this.type="TorusGeometry",this.parameters={radius:e,tube:t,radialSegments:n,tubularSegments:i,arc:s,thetaStart:r,thetaLength:a},n=Math.floor(n),i=Math.floor(i);let o=[],l=[],c=[],h=[],d=new C,u=new C,f=new C;for(let _=0;_<=n;_++){let S=r+_/n*a;for(let p=0;p<=i;p++){let m=p/i*s;u.x=(e+t*Math.cos(S))*Math.cos(m),u.y=(e+t*Math.cos(S))*Math.sin(m),u.z=t*Math.sin(S),l.push(u.x,u.y,u.z),d.x=e*Math.cos(m),d.y=e*Math.sin(m),f.subVectors(u,d).normalize(),c.push(f.x,f.y,f.z),h.push(p/i),h.push(_/n)}}for(let _=1;_<=n;_++)for(let S=1;S<=i;S++){let p=(i+1)*_+S-1,m=(i+1)*(_-1)+S-1,b=(i+1)*(_-1)+S,w=(i+1)*_+S;o.push(p,m,w),o.push(m,b,w)}this.setIndex(o),this.setAttribute("position",new Dt(l,3)),this.setAttribute("normal",new Dt(c,3)),this.setAttribute("uv",new Dt(h,2))}copy(e){return super.copy(e),this.parameters=Object.assign({},e.parameters),this}static fromJSON(e){return new Ps(e.radius,e.tube,e.radialSegments,e.tubularSegments,e.arc,e.thetaStart,e.thetaLength)}}class fr extends tn{constructor(e=new Ta(new C(-1,-1,0),new C(-1,1,0),new C(1,1,0)),t=64,n=1,i=8,s=!1){super();this.type="TubeGeometry",this.parameters={path:e,tubularSegments:t,radius:n,radialSegments:i,closed:s};let r=e.computeFrenetFrames(t,s);this.tangents=r.tangents,this.normals=r.normals,this.binormals=r.binormals;let a=new C,o=new C,l=new ve,c=new C,h=[],d=[],u=[],f=[];_(),this.setIndex(f),this.setAttribute("position",new Dt(h,3)),this.setAttribute("normal",new Dt(d,3)),this.setAttribute("uv",new Dt(u,2));function _(){for(let b=0;b<t;b++)S(b);S(s===!1?t:0),m(),p()}function S(b){c=e.getPointAt(b/t,c);let w=r.normals[b],y=r.binormals[b];for(let E=0;E<=i;E++){let R=E/i*Math.PI*2,g=Math.sin(R),M=-Math.cos(R);o.x=M*w.x+g*y.x,o.y=M*w.y+g*y.y,o.z=M*w.z+g*y.z,o.normalize(),d.push(o.x,o.y,o.z),a.x=c.x+n*o.x,a.y=c.y+n*o.y,a.z=c.z+n*o.z,h.push(a.x,a.y,a.z)}}function p(){for(let b=1;b<=t;b++)for(let w=1;w<=i;w++){let y=(i+1)*(b-1)+(w-1),E=(i+1)*b+(w-1),R=(i+1)*b+w,g=(i+1)*(b-1)+w;f.push(y,E,g),f.push(E,R,g)}}function m(){for(let b=0;b<=t;b++)for(let w=0;w<=i;w++)l.x=b/t,l.y=w/i,u.push(l.x,l.y)}}copy(e){return super.copy(e),this.parameters=Object.assign({},e.parameters),this}toJSON(){let e=super.toJSON();return e.path=this.parameters.path.toJSON(),e}static fromJSON(e){return new fr(new na[e.path.type]().fromJSON(e.path),e.tubularSegments,e.radius,e.radialSegments,e.closed)}}function Yi(e){let t={};for(let n in e){t[n]={};for(let i in e[n]){let s=e[n][i];if(qc(s))if(s.isRenderTargetTexture)Je("UniformsUtils: Textures of render targets cannot be cloned via cloneUniforms() or mergeUniforms()."),t[n][i]=null;else t[n][i]=s.clone();else if(Array.isArray(s))if(qc(s[0])){let r=[];for(let a=0,o=s.length;a<o;a++)r[a]=s[a].clone();t[n][i]=r}else t[n][i]=s.slice();else t[n][i]=s}}return t}function un(e){let t={};for(let n=0;n<e.length;n++){let i=Yi(e[n]);for(let s in i)t[s]=i[s]}return t}function qc(e){return e&&(e.isColor||e.isMatrix3||e.isMatrix4||e.isVector2||e.isVector3||e.isVector4||e.isTexture||e.isQuaternion)}function Mf(e){let t=[];for(let n=0;n<e.length;n++)t.push(e[n].clone());return t}function Bl(e){let t=e.getRenderTarget();if(t===null)return e.outputColorSpace;if(t.isXRRenderTarget===!0)return t.texture.colorSpace;return mt.workingColorSpace}var cu={clone:Yi,merge:un},bf=`void main() {
	gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}`,wf=`void main() {
	gl_FragColor = vec4( 1.0, 0.0, 0.0, 1.0 );
}`;class nn extends Gn{constructor(e){super();if(this.isShaderMaterial=!0,this.type="ShaderMaterial",this.defines={},this.uniforms={},this.uniformsGroups=[],this.vertexShader=bf,this.fragmentShader=wf,this.linewidth=1,this.wireframe=!1,this.wireframeLinewidth=1,this.fog=!1,this.lights=!1,this.clipping=!1,this.forceSinglePass=!0,this.extensions={clipCullDistance:!1,multiDraw:!1},this.defaultAttributeValues={color:[1,1,1],uv:[0,0],uv1:[0,0]},this.index0AttributeName=void 0,this.uniformsNeedUpdate=!1,this.glslVersion=null,e!==void 0)this.setValues(e)}copy(e){return super.copy(e),this.fragmentShader=e.fragmentShader,this.vertexShader=e.vertexShader,this.uniforms=Yi(e.uniforms),this.uniformsGroups=Mf(e.uniformsGroups),this.defines=Object.assign({},e.defines),this.wireframe=e.wireframe,this.wireframeLinewidth=e.wireframeLinewidth,this.fog=e.fog,this.lights=e.lights,this.clipping=e.clipping,this.extensions=Object.assign({},e.extensions),this.glslVersion=e.glslVersion,this.defaultAttributeValues=Object.assign({},e.defaultAttributeValues),this.index0AttributeName=e.index0AttributeName,this.uniformsNeedUpdate=e.uniformsNeedUpdate,this}toJSON(e){let t=super.toJSON(e);t.glslVersion=this.glslVersion,t.uniforms={};for(let i in this.uniforms){let r=this.uniforms[i].value;if(r&&r.isTexture)t.uniforms[i]={type:"t",value:r.toJSON(e).uuid};else if(r&&r.isColor)t.uniforms[i]={type:"c",value:r.getHex()};else if(r&&r.isVector2)t.uniforms[i]={type:"v2",value:r.toArray()};else if(r&&r.isVector3)t.uniforms[i]={type:"v3",value:r.toArray()};else if(r&&r.isVector4)t.uniforms[i]={type:"v4",value:r.toArray()};else if(r&&r.isMatrix3)t.uniforms[i]={type:"m3",value:r.toArray()};else if(r&&r.isMatrix4)t.uniforms[i]={type:"m4",value:r.toArray()};else t.uniforms[i]={value:r}}if(Object.keys(this.defines).length>0)t.defines=this.defines;t.vertexShader=this.vertexShader,t.fragmentShader=this.fragmentShader,t.lights=this.lights,t.clipping=this.clipping;let n={};for(let i in this.extensions)if(this.extensions[i]===!0)n[i]=!0;if(Object.keys(n).length>0)t.extensions=n;return t}fromJSON(e,t){if(super.fromJSON(e,t),e.uniforms!==void 0)for(let n in e.uniforms){let i=e.uniforms[n];switch(this.uniforms[n]={},i.type){case"t":this.uniforms[n].value=t[i.value]||null;break;case"c":this.uniforms[n].value=new Ve().setHex(i.value);break;case"v2":this.uniforms[n].value=new ve().fromArray(i.value);break;case"v3":this.uniforms[n].value=new C().fromArray(i.value);break;case"v4":this.uniforms[n].value=new Ht().fromArray(i.value);break;case"m3":this.uniforms[n].value=new it().fromArray(i.value);break;case"m4":this.uniforms[n].value=new Et().fromArray(i.value);break;default:this.uniforms[n].value=i.value}}if(e.defines!==void 0)this.defines=e.defines;if(e.vertexShader!==void 0)this.vertexShader=e.vertexShader;if(e.fragmentShader!==void 0)this.fragmentShader=e.fragmentShader;if(e.glslVersion!==void 0)this.glslVersion=e.glslVersion;if(e.extensions!==void 0)for(let n in e.extensions)this.extensions[n]=e.extensions[n];if(e.lights!==void 0)this.lights=e.lights;if(e.clipping!==void 0)this.clipping=e.clipping;return this}}class zl extends nn{constructor(e){super(e);this.isRawShaderMaterial=!0,this.type="RawShaderMaterial"}}class pr extends Gn{constructor(e){super();this.isMeshStandardMaterial=!0,this.type="MeshStandardMaterial",this.defines={STANDARD:""},this.color=new Ve(16777215),this.roughness=1,this.metalness=0,this.map=null,this.lightMap=null,this.lightMapIntensity=1,this.aoMap=null,this.aoMapIntensity=1,this.emissive=new Ve(0),this.emissiveIntensity=1,this.emissiveMap=null,this.bumpMap=null,this.bumpScale=1,this.normalMap=null,this.normalMapType=0,this.normalScale=new ve(1,1),this.displacementMap=null,this.displacementScale=1,this.displacementBias=0,this.roughnessMap=null,this.metalnessMap=null,this.alphaMap=null,this.envMap=null,this.envMapRotation=new ri,this.envMapIntensity=1,this.wireframe=!1,this.wireframeLinewidth=1,this.wireframeLinecap="round",this.wireframeLinejoin="round",this.flatShading=!1,this.fog=!0,this.setValues(e)}copy(e){return super.copy(e),this.defines={STANDARD:""},this.color.copy(e.color),this.roughness=e.roughness,this.metalness=e.metalness,this.map=e.map,this.lightMap=e.lightMap,this.lightMapIntensity=e.lightMapIntensity,this.aoMap=e.aoMap,this.aoMapIntensity=e.aoMapIntensity,this.emissive.copy(e.emissive),this.emissiveMap=e.emissiveMap,this.emissiveIntensity=e.emissiveIntensity,this.bumpMap=e.bumpMap,this.bumpScale=e.bumpScale,this.normalMap=e.normalMap,this.normalMapType=e.normalMapType,this.normalScale.copy(e.normalScale),this.displacementMap=e.displacementMap,this.displacementScale=e.displacementScale,this.displacementBias=e.displacementBias,this.roughnessMap=e.roughnessMap,this.metalnessMap=e.metalnessMap,this.alphaMap=e.alphaMap,this.envMap=e.envMap,this.envMapRotation.copy(e.envMapRotation),this.envMapIntensity=e.envMapIntensity,this.wireframe=e.wireframe,this.wireframeLinewidth=e.wireframeLinewidth,this.wireframeLinecap=e.wireframeLinecap,this.wireframeLinejoin=e.wireframeLinejoin,this.flatShading=e.flatShading,this.fog=e.fog,this}}class Is extends pr{constructor(e){super();this.isMeshPhysicalMaterial=!0,this.defines={STANDARD:"",PHYSICAL:""},this.type="MeshPhysicalMaterial",this.anisotropyRotation=0,this.anisotropyMap=null,this.clearcoatMap=null,this.clearcoatRoughness=0,this.clearcoatRoughnessMap=null,this.clearcoatNormalScale=new ve(1,1),this.clearcoatNormalMap=null,this.diffuseRoughnessMap=null,this.ior=1.5,Object.defineProperty(this,"reflectivity",{get:function(){return dt(2.5*(this.ior-1)/(this.ior+1),0,1)},set:function(t){this.ior=(1+0.4*t)/(1-0.4*t)}}),this.iridescenceMap=null,this.iridescenceIOR=1.3,this.iridescenceThicknessMinimum=100,this.iridescenceThicknessMaximum=400,this.iridescenceThicknessMap=null,this.sheenColor=new Ve(0),this.sheenColorMap=null,this.sheenRoughness=1,this.sheenRoughnessMap=null,this.transmissionMap=null,this.thickness=0,this.thicknessMap=null,this.attenuationDistance=1/0,this.attenuationColor=new Ve(1,1,1),this.specularIntensity=1,this.specularIntensityMap=null,this.specularColor=new Ve(1,1,1),this.specularColorMap=null,this._anisotropy=0,this._clearcoat=0,this._diffuseRoughness=0,this._dispersion=0,this._iridescence=0,this._retroreflectivity=0,this._sheen=0,this._transmission=0,this.setValues(e)}get anisotropy(){return this._anisotropy}set anisotropy(e){if(this._anisotropy>0!==e>0)this.version++;this._anisotropy=e}get clearcoat(){return this._clearcoat}set clearcoat(e){if(this._clearcoat>0!==e>0)this.version++;this._clearcoat=e}get diffuseRoughness(){return this._diffuseRoughness}set diffuseRoughness(e){if(this._diffuseRoughness>0!==e>0)this.version++;this._diffuseRoughness=e}get iridescence(){return this._iridescence}set iridescence(e){if(this._iridescence>0!==e>0)this.version++;this._iridescence=e}get dispersion(){return this._dispersion}set dispersion(e){if(this._dispersion>0!==e>0)this.version++;this._dispersion=e}get retroreflectivity(){return this._retroreflectivity}set retroreflectivity(e){if(this._retroreflectivity>0!==e>0)this.version++;this._retroreflectivity=e}get sheen(){return this._sheen}set sheen(e){if(this._sheen>0!==e>0)this.version++;this._sheen=e}get transmission(){return this._transmission}set transmission(e){if(this._transmission>0!==e>0)this.version++;this._transmission=e}get iridescenceThicknessRange(){return Oi('MeshPhysicalMaterial: The "iridescenceThicknessRange" property has been replaced by "iridescenceThicknessMinimum" and "iridescenceThicknessMaximum".'),[this.iridescenceThicknessMinimum,this.iridescenceThicknessMaximum]}set iridescenceThicknessRange(e){Oi('MeshPhysicalMaterial: The "iridescenceThicknessRange" property has been replaced by "iridescenceThicknessMinimum" and "iridescenceThicknessMaximum".'),this.iridescenceThicknessMinimum=e[0],this.iridescenceThicknessMaximum=e[1]}copy(e){return super.copy(e),this.defines={STANDARD:"",PHYSICAL:""},this.anisotropy=e.anisotropy,this.anisotropyRotation=e.anisotropyRotation,this.anisotropyMap=e.anisotropyMap,this.clearcoat=e.clearcoat,this.clearcoatMap=e.clearcoatMap,this.clearcoatRoughness=e.clearcoatRoughness,this.clearcoatRoughnessMap=e.clearcoatRoughnessMap,this.clearcoatNormalMap=e.clearcoatNormalMap,this.clearcoatNormalScale.copy(e.clearcoatNormalScale),this.diffuseRoughness=e.diffuseRoughness,this.diffuseRoughnessMap=e.diffuseRoughnessMap,this.dispersion=e.dispersion,this.ior=e.ior,this.iridescence=e.iridescence,this.iridescenceMap=e.iridescenceMap,this.iridescenceIOR=e.iridescenceIOR,this.iridescenceThicknessMinimum=e.iridescenceThicknessMinimum,this.iridescenceThicknessMaximum=e.iridescenceThicknessMaximum,this.iridescenceThicknessMap=e.iridescenceThicknessMap,this.retroreflectivity=e.retroreflectivity,this.sheen=e.sheen,this.sheenColor.copy(e.sheenColor),this.sheenColorMap=e.sheenColorMap,this.sheenRoughness=e.sheenRoughness,this.sheenRoughnessMap=e.sheenRoughnessMap,this.transmission=e.transmission,this.transmissionMap=e.transmissionMap,this.thickness=e.thickness,this.thicknessMap=e.thicknessMap,this.attenuationDistance=e.attenuationDistance,this.attenuationColor.copy(e.attenuationColor),this.specularIntensity=e.specularIntensity,this.specularIntensityMap=e.specularIntensityMap,this.specularColor.copy(e.specularColor),this.specularColorMap=e.specularColorMap,this}}class Gl extends Gn{constructor(e){super();this.isMeshDepthMaterial=!0,this.type="MeshDepthMaterial",this.depthPacking=3200,this.map=null,this.alphaMap=null,this.displacementMap=null,this.displacementScale=1,this.displacementBias=0,this.wireframe=!1,this.wireframeLinewidth=1,this.setValues(e)}copy(e){return super.copy(e),this.depthPacking=e.depthPacking,this.map=e.map,this.alphaMap=e.alphaMap,this.displacementMap=e.displacementMap,this.displacementScale=e.displacementScale,this.displacementBias=e.displacementBias,this.wireframe=e.wireframe,this.wireframeLinewidth=e.wireframeLinewidth,this}}class kl extends Gn{constructor(e){super();this.isMeshDistanceMaterial=!0,this.type="MeshDistanceMaterial",this.map=null,this.alphaMap=null,this.displacementMap=null,this.displacementScale=1,this.displacementBias=0,this.setValues(e)}copy(e){return super.copy(e),this.map=e.map,this.alphaMap=e.alphaMap,this.displacementMap=e.displacementMap,this.displacementScale=e.displacementScale,this.displacementBias=e.displacementBias,this}}function ds(e,t){if(!e||e.constructor===t)return e;if(typeof t.BYTES_PER_ELEMENT==="number")return new t(e);return Array.prototype.slice.call(e)}function jr(e){return e!==void 0&&e.inTangents!==void 0&&e.outTangents!==void 0}class Ji{constructor(e,t,n,i){this.parameterPositions=e,this._cachedIndex=0,this.resultBuffer=i!==void 0?i:new t.constructor(n),this.sampleValues=t,this.valueSize=n,this.settings=null,this.DefaultSettings_={}}evaluate(e){let t=this.parameterPositions,n=this._cachedIndex,i=t[n],s=t[n-1];n:{e:{let r;t:{i:if(!(e<i)){for(let a=n+2;;){if(i===void 0){if(e<s)break i;return n=t.length,this._cachedIndex=n,this.copySampleValue_(n-1)}if(n===a)break;if(s=i,i=t[++n],e<i)break e}r=t.length;break t}if(!(e>=s)){let a=t[1];if(e<a)n=2,s=a;for(let o=n-2;;){if(s===void 0)return this._cachedIndex=0,this.copySampleValue_(0);if(n===o)break;if(i=s,s=t[--n-1],e>=s)break e}r=n,n=0;break t}break n}while(n<r){let a=n+r>>>1;if(e<t[a])r=a;else n=a+1}if(i=t[n],s=t[n-1],s===void 0)return this._cachedIndex=0,this.copySampleValue_(0);if(i===void 0)return n=t.length,this._cachedIndex=n,this.copySampleValue_(n-1)}this._cachedIndex=n,this.intervalChanged_(n,s,i)}return this.interpolate_(n,s,e,i)}getSettings_(){return this.settings||this.DefaultSettings_}copySampleValue_(e){let t=this.resultBuffer,n=this.sampleValues,i=this.valueSize,s=e*i;for(let r=0;r!==i;++r)t[r]=n[s+r];return t}interpolate_(){throw Error("THREE.Interpolant: Call to abstract method.")}intervalChanged_(){}}class Hl extends Ji{constructor(e,t,n,i){super(e,t,n,i);this._weightPrev=-0,this._offsetPrev=-0,this._weightNext=-0,this._offsetNext=-0,this.DefaultSettings_={endingStart:2400,endingEnd:2400}}intervalChanged_(e,t,n){let i=this.parameterPositions,s=e-2,r=e+1,a=i[s],o=i[r];if(a===void 0)switch(this.getSettings_().endingStart){case 2401:s=e,a=2*t-n;break;case 2402:s=i.length-2,a=t+i[s]-i[s+1];break;default:s=e,a=n}if(o===void 0)switch(this.getSettings_().endingEnd){case 2401:r=e,o=2*n-t;break;case 2402:r=1,o=n+i[1]-i[0];break;default:r=e-1,o=t}let l=(n-t)*0.5,c=this.valueSize;this._weightPrev=l/(t-a),this._weightNext=l/(o-n),this._offsetPrev=s*c,this._offsetNext=r*c}interpolate_(e,t,n,i){let s=this.resultBuffer,r=this.sampleValues,a=this.valueSize,o=e*a,l=o-a,c=this._offsetPrev,h=this._offsetNext,d=this._weightPrev,u=this._weightNext,f=(n-t)/(i-t),_=f*f,S=_*f,p=-d*S+2*d*_-d*f,m=(1+d)*S+(-1.5-2*d)*_+(-0.5+d)*f+1,b=(-1-u)*S+(1.5+u)*_+0.5*f,w=u*S-u*_;for(let y=0;y!==a;++y)s[y]=p*r[c+y]+m*r[l+y]+b*r[o+y]+w*r[h+y];return s}}class Wl extends Ji{constructor(e,t,n,i){super(e,t,n,i)}interpolate_(e,t,n,i){let s=this.resultBuffer,r=this.sampleValues,a=this.valueSize,o=e*a,l=o-a,c=(n-t)/(i-t),h=1-c;for(let d=0;d!==a;++d)s[d]=r[l+d]*h+r[o+d]*c;return s}}class Vl extends Ji{constructor(e,t,n,i){super(e,t,n,i)}interpolate_(e){return this.copySampleValue_(e-1)}}class Xl extends Ji{interpolate_(e,t,n,i){let s=this.resultBuffer,r=this.sampleValues,a=this.valueSize,o=e*a,l=o-a,c=this.inTangents,h=this.outTangents;if(!c||!h){let f=(n-t)/(i-t),_=1-f;for(let S=0;S!==a;++S)s[S]=r[l+S]*_+r[o+S]*f;return s}let d=a*2,u=e-1;for(let f=0;f!==a;++f){let _=r[l+f],S=r[o+f],p=u*d+f*2,m=h[p],b=h[p+1],w=e*d+f*2,y=c[w],E=c[w+1],R=Ef(n,t,m,y,i);s[f]=hu(R,_,b,E,S)}return s}}function hu(e,t,n,i,s){let r=1-e;return r*r*r*t+3*r*r*e*n+3*r*e*e*i+e*e*e*s}function Tf(e,t,n,i,s){let r=1-e;return 3*r*r*(n-t)+6*r*e*(i-n)+3*e*e*(s-i)}function Ef(e,t,n,i,s){let r=(e-t)/(s-t);for(let a=0;a<8;a++){let o=hu(r,t,n,i,s)-e;if(Math.abs(o)<0.0000000001)break;let l=Tf(r,t,n,i,s);if(Math.abs(l)<0.0000000001)break;r=Math.max(0,Math.min(1,r-o/l))}return r}class Nn{constructor(e,t,n,i){if(e===void 0)throw Error("THREE.KeyframeTrack: track name is undefined");if(t===void 0||t.length===0)throw Error("THREE.KeyframeTrack: no keyframes in track named "+e);this.name=e,this.times=ds(t,this.TimeBufferType),this.values=ds(n,this.ValueBufferType),this.setInterpolation(i||this.DefaultInterpolation)}static toJSON(e){let t=e.constructor,n;if(t.toJSON!==this.toJSON)n=t.toJSON(e);else{n={name:e.name,times:ds(e.times,Array),values:ds(e.values,Array)};let i=e.getInterpolation();if(i!==e.DefaultInterpolation)n.interpolation=i;if(jr(e.settings))n.settings={inTangents:ds(e.settings.inTangents,Array),outTangents:ds(e.settings.outTangents,Array)}}return n.type=e.ValueTypeName,n}InterpolantFactoryMethodDiscrete(e){return new Vl(this.times,this.values,this.getValueSize(),e)}InterpolantFactoryMethodLinear(e){return new Wl(this.times,this.values,this.getValueSize(),e)}InterpolantFactoryMethodSmooth(e){return new Hl(this.times,this.values,this.getValueSize(),e)}InterpolantFactoryMethodBezier(e){let t=new Xl(this.times,this.values,this.getValueSize(),e);if(this.settings)t.inTangents=this.settings.inTangents,t.outTangents=this.settings.outTangents;return t}setInterpolation(e){let t;switch(e){case 2300:t=this.InterpolantFactoryMethodDiscrete;break;case 2301:t=this.InterpolantFactoryMethodLinear;break;case 2302:t=this.InterpolantFactoryMethodSmooth;break;case 2303:t=this.InterpolantFactoryMethodBezier;break}if(t===void 0){let n="unsupported interpolation for "+this.ValueTypeName+" keyframe track named "+this.name;if(this.createInterpolant===void 0)if(e!==this.DefaultInterpolation)this.setInterpolation(this.DefaultInterpolation);else throw Error(n);return Je("KeyframeTrack:",n),this}return this.createInterpolant=t,this}getInterpolation(){switch(this.createInterpolant){case this.InterpolantFactoryMethodDiscrete:return 2300;case this.InterpolantFactoryMethodLinear:return 2301;case this.InterpolantFactoryMethodSmooth:return 2302;case this.InterpolantFactoryMethodBezier:return 2303}}getValueSize(){return this.values.length/this.times.length}shift(e){if(e!==0){let t=this.times;for(let n=0,i=t.length;n!==i;++n)t[n]+=e;if(jr(this.settings))Zc(this.settings.inTangents,e),Zc(this.settings.outTangents,e)}return this}scale(e){if(e!==1){let t=this.times;for(let n=0,i=t.length;n!==i;++n)t[n]*=e;if(jr(this.settings))Yc(this.settings.inTangents,e),Yc(this.settings.outTangents,e)}return this}trim(e,t){let n=this.times,i=n.length,s=0,r=i-1;while(s!==i&&n[s]<e)++s;while(r!==-1&&n[r]>t)--r;if(++r,s!==0||r!==i){if(s>=r)r=Math.max(r,1),s=r-1;let a=this.getValueSize();this.times=n.slice(s,r),this.values=this.values.slice(s*a,r*a)}return this}validate(){let e=!0,t=this.getValueSize();if(t-Math.floor(t)!==0)Ke("KeyframeTrack: Invalid value size in track.",this),e=!1;let n=this.times,i=this.values,s=n.length;if(s===0)Ke("KeyframeTrack: Track is empty.",this),e=!1;let r=null;for(let a=0;a!==s;a++){let o=n[a];if(typeof o==="number"&&isNaN(o)){Ke("KeyframeTrack: Time is not a valid number.",this,a,o),e=!1;break}if(r!==null&&r>o){Ke("KeyframeTrack: Out of order keys.",this,a,o,r),e=!1;break}r=o}if(i!==void 0){if(md(i))for(let a=0,o=i.length;a!==o;++a){let l=i[a];if(isNaN(l)){Ke("KeyframeTrack: Value is not a valid number.",this,a,l),e=!1;break}}}return e}optimize(){let e=this.times.slice(),t=this.values.slice(),n=this.getValueSize(),i=this.getInterpolation()===2302,s=e.length-1,r=1;for(let a=1;a<s;++a){let o=!1,l=e[a],c=e[a+1];if(l!==c&&(a!==1||l!==e[0]))if(!i){let h=a*n,d=h-n,u=h+n;for(let f=0;f!==n;++f){let _=t[h+f];if(_!==t[d+f]||_!==t[u+f]){o=!0;break}}}else o=!0;if(o){if(a!==r){e[r]=e[a];let h=a*n,d=r*n;for(let u=0;u!==n;++u)t[d+u]=t[h+u]}++r}}if(s>0){e[r]=e[s];for(let a=s*n,o=r*n,l=0;l!==n;++l)t[o+l]=t[a+l];++r}if(r!==e.length)this.times=e.slice(0,r),this.values=t.slice(0,r*n);else this.times=e,this.values=t;return this}clone(){let e=this.times.slice(),t=this.values.slice(),i=new this.constructor(this.name,e,t);if(i.createInterpolant=this.createInterpolant,jr(this.settings))i.settings={inTangents:this.settings.inTangents.slice(),outTangents:this.settings.outTangents.slice()};return i}}function Zc(e,t){for(let n=0,i=e.length;n!==i;n+=2)e[n]+=t}function Yc(e,t){for(let n=0,i=e.length;n!==i;n+=2)e[n]*=t}Nn.prototype.ValueTypeName="";Nn.prototype.TimeBufferType=Float32Array;Nn.prototype.ValueBufferType=Float32Array;Nn.prototype.DefaultInterpolation=2301;class $i extends Nn{constructor(e,t,n){super(e,t,n)}}$i.prototype.ValueTypeName="bool";$i.prototype.ValueBufferType=Array;$i.prototype.DefaultInterpolation=2300;$i.prototype.InterpolantFactoryMethodLinear=void 0;$i.prototype.InterpolantFactoryMethodSmooth=void 0;class ql extends Nn{constructor(e,t,n,i){super(e,t,n,i)}}ql.prototype.ValueTypeName="color";class Zl extends Nn{constructor(e,t,n,i){super(e,t,n,i)}}Zl.prototype.ValueTypeName="number";class Yl extends Ji{constructor(e,t,n,i){super(e,t,n,i)}interpolate_(e,t,n,i){let s=this.resultBuffer,r=this.sampleValues,a=this.valueSize,o=(n-t)/(i-t),l=e*a;for(let c=l+a;l!==c;l+=4)ci.slerpFlat(s,0,r,l-a,r,l,o);return s}}class Aa extends Nn{constructor(e,t,n,i){super(e,t,n,i)}InterpolantFactoryMethodLinear(e){return new Yl(this.times,this.values,this.getValueSize(),e)}}Aa.prototype.ValueTypeName="quaternion";Aa.prototype.InterpolantFactoryMethodSmooth=void 0;class Ki extends Nn{constructor(e,t,n){super(e,t,n)}}Ki.prototype.ValueTypeName="string";Ki.prototype.ValueBufferType=Array;Ki.prototype.DefaultInterpolation=2300;Ki.prototype.InterpolantFactoryMethodLinear=void 0;Ki.prototype.InterpolantFactoryMethodSmooth=void 0;class Jl extends Nn{constructor(e,t,n,i){super(e,t,n,i)}}Jl.prototype.ValueTypeName="vector";class $l{constructor(e,t,n){let i=this,s=!1,r=0,a=0,o=void 0,l=[];this.onStart=void 0,this.onLoad=e,this.onProgress=t,this.onError=n,this._abortController=null,this.itemStart=function(c){if(a++,s===!1){if(i.onStart!==void 0)i.onStart(c,r,a)}s=!0},this.itemEnd=function(c){if(r++,i.onProgress!==void 0)i.onProgress(c,r,a);if(r===a){if(s=!1,i.onLoad!==void 0)i.onLoad()}},this.itemError=function(c){if(i.onError!==void 0)i.onError(c)},this.resolveURL=function(c){if(c=c.normalize("NFC"),o)return o(c);return c},this.setURLModifier=function(c){return o=c,this},this.addHandler=function(c,h){return l.push(c,h),this},this.removeHandler=function(c){let h=l.indexOf(c);if(h!==-1)l.splice(h,2);return this},this.getHandler=function(c){for(let h=0,d=l.length;h<d;h+=2){let u=l[h],f=l[h+1];if(u.global)u.lastIndex=0;if(u.test(c))return f}return null},this.abort=function(){return this.abortController.abort(),this._abortController=null,this}}get abortController(){if(!this._abortController)this._abortController=new AbortController;return this._abortController}}var uu=new $l;class Kl{constructor(e){if(this.manager=e!==void 0?e:uu,this.crossOrigin="anonymous",this.withCredentials=!1,this.path="",this.resourcePath="",this.requestHeader={},this.priority="auto",this.cache="default",typeof __THREE_DEVTOOLS__<"u")__THREE_DEVTOOLS__.dispatchEvent(new CustomEvent("observe",{detail:this}))}load(){}loadAsync(e,t){let n=this;return new Promise(function(i,s){n.load(e,i,t,s)})}parse(){}setCrossOrigin(e){return this.crossOrigin=e,this}setWithCredentials(e){return this.withCredentials=e,this}setPath(e){return this.path=e,this}setResourcePath(e){return this.resourcePath=e,this}setRequestHeader(e){return this.requestHeader=e,this}setPriority(e){return this.priority=e,this}setCache(e){return this.cache=e,this}abort(){return this}}Kl.DEFAULT_MATERIAL_NAME="__DEFAULT";class mr extends jt{static registerNode(e){this.prototype._lightNode=e}constructor(e,t=1){super();this.isLight=!0,this.type="Light",this.color=new Ve(e),this.intensity=t}copy(e,t){return super.copy(e,t),this.color.copy(e.color),this.intensity=e.intensity,this}toJSON(e){let t=super.toJSON(e);return t.object.color=this.color.getHex(),t.object.intensity=this.intensity,t}}var xo=new Et,Jc=new C,$c=new C;class Ra{constructor(e){this.camera=e,this.intensity=1,this.bias=0,this.biasNode=null,this.normalBias=0,this.radius=1,this.blurSamples=8,this.mapSize=new ve(512,512),this.mapType=1009,this.map=null,this.mapPass=null,this.matrix=new Et,this.autoUpdate=!0,this.needsUpdate=!1,this._frustum=new Bi,this._frameExtents=new ve(1,1),this._viewportCount=1,this._viewports=[new Ht(0,0,1,1)]}getViewportCount(){return this._viewportCount}getCamera(){return this.camera}getFrustum(){return this._frustum}updateMatrices(e){let t=this.camera;Jc.setFromMatrixPosition(e.matrixWorld),t.position.copy(Jc),$c.setFromMatrixPosition(e.target.matrixWorld),t.lookAt($c),t.updateMatrixWorld(),this._updateMatrix(t,this.matrix,this._frustum)}_updateMatrix(e,t,n,i){xo.multiplyMatrices(e.projectionMatrix,e.matrixWorldInverse),n.setFromProjectionMatrix(xo,e.coordinateSystem,e.reversedDepth);let s=this._frameExtents,r=i?i.z/s.x:1,a=i?i.w/s.y:1,o=i?i.x/s.x:0,l=i?i.y/s.y:0;if(e.coordinateSystem===2001||e.reversedDepth)t.set(0.5*r,0,0,0.5*r+o,0,0.5*a,0,0.5*a+l,0,0,1,0,0,0,0,1);else t.set(0.5*r,0,0,0.5*r+o,0,0.5*a,0,0.5*a+l,0,0,0.5,0.5,0,0,0,1);t.multiply(xo)}getViewport(e){return this._viewports[e]}getFrameExtents(){return this._frameExtents}dispose(){if(this.map)this.map.dispose();if(this.mapPass)this.mapPass.dispose()}copy(e){return this.camera=e.camera.clone(),this.intensity=e.intensity,this.bias=e.bias,this.radius=e.radius,this.autoUpdate=e.autoUpdate,this.needsUpdate=e.needsUpdate,this.normalBias=e.normalBias,this.blurSamples=e.blurSamples,this.mapSize.copy(e.mapSize),this.mapType=e.mapType,this.biasNode=e.biasNode,this}clone(){return new this.constructor().copy(this)}toJSON(){let e={};return e.intensity=this.intensity,e.bias=this.bias,e.normalBias=this.normalBias,e.radius=this.radius,e.blurSamples=this.blurSamples,e.mapSize=this.mapSize.toArray(),e.mapType=this.mapType,e.camera=this.camera.toJSON(!1).object,delete e.camera.matrix,e}}var ea=new C,ta=new ci,Vn=new C;class Ca extends jt{constructor(){super();this.isCamera=!0,this.type="Camera",this.matrixWorldInverse=new Et,this.projectionMatrix=new Et,this.projectionMatrixInverse=new Et,this.coordinateSystem=2000,this._reversedDepth=!1}get reversedDepth(){return this._reversedDepth}copy(e,t){return super.copy(e,t),this.matrixWorldInverse.copy(e.matrixWorldInverse),this.projectionMatrix.copy(e.projectionMatrix),this.projectionMatrixInverse.copy(e.projectionMatrixInverse),this.coordinateSystem=e.coordinateSystem,this}getWorldDirection(e){return super.getWorldDirection(e).negate()}updateMatrixWorld(e){if(super.updateMatrixWorld(e),this.matrixWorld.decompose(ea,ta,Vn),Vn.x===1&&Vn.y===1&&Vn.z===1)this.matrixWorldInverse.copy(this.matrixWorld).invert();else this.matrixWorldInverse.compose(ea,ta,Vn.set(1,1,1)).invert()}updateWorldMatrix(e,t,n=!1){if(super.updateWorldMatrix(e,t,n),this.matrixWorld.decompose(ea,ta,Vn),Vn.x===1&&Vn.y===1&&Vn.z===1)this.matrixWorldInverse.copy(this.matrixWorld).invert();else this.matrixWorldInverse.compose(ea,ta,Vn.set(1,1,1)).invert()}clone(){return new this.constructor().copy(this)}}var gi=new C,Kc=new ve,Qc=new ve;class fn extends Ca{constructor(e=50,t=1,n=0.1,i=2000){super();this.isPerspectiveCamera=!0,this.type="PerspectiveCamera",this.fov=e,this.zoom=1,this.near=n,this.far=i,this.focus=10,this.aspect=t,this.view=null,this.filmGauge=35,this.filmOffset=0,this.updateProjectionMatrix()}copy(e,t){return super.copy(e,t),this.fov=e.fov,this.zoom=e.zoom,this.near=e.near,this.far=e.far,this.focus=e.focus,this.aspect=e.aspect,this.view=e.view===null?null:Object.assign({},e.view),this.filmGauge=e.filmGauge,this.filmOffset=e.filmOffset,this}setFocalLength(e){let t=0.5*this.getFilmHeight()/e;this.fov=_s*2*Math.atan(t),this.updateProjectionMatrix()}getFocalLength(){let e=Math.tan(Js*0.5*this.fov);return 0.5*this.getFilmHeight()/e}getEffectiveFOV(){return _s*2*Math.atan(Math.tan(Js*0.5*this.fov)/this.zoom)}getFilmWidth(){return this.filmGauge*Math.min(this.aspect,1)}getFilmHeight(){return this.filmGauge/Math.max(this.aspect,1)}getViewBounds(e,t,n){gi.set(-1,-1,0.5).applyMatrix4(this.projectionMatrixInverse),t.set(gi.x,gi.y).multiplyScalar(-e/gi.z),gi.set(1,1,0.5).applyMatrix4(this.projectionMatrixInverse),n.set(gi.x,gi.y).multiplyScalar(-e/gi.z)}getViewSize(e,t){return this.getViewBounds(e,Kc,Qc),t.subVectors(Qc,Kc)}setViewOffset(e,t,n,i,s,r){if(this.aspect=e/t,this.view===null)this.view={enabled:!0,fullWidth:1,fullHeight:1,offsetX:0,offsetY:0,width:1,height:1};this.view.enabled=!0,this.view.fullWidth=e,this.view.fullHeight=t,this.view.offsetX=n,this.view.offsetY=i,this.view.width=s,this.view.height=r,this.updateProjectionMatrix()}clearViewOffset(){if(this.view!==null)this.view.enabled=!1;this.updateProjectionMatrix()}updateProjectionMatrix(){let e=this.near,t=e*Math.tan(Js*0.5*this.fov)/this.zoom,n=2*t,i=this.aspect*n,s=-0.5*i,r=this.view;if(this.view!==null&&this.view.enabled){let{fullWidth:o,fullHeight:l}=r;s+=r.offsetX*i/o,t-=r.offsetY*n/l,i*=r.width/o,n*=r.height/l}let a=this.filmOffset;if(a!==0)s+=e*a/this.getFilmWidth();this.projectionMatrix.makePerspective(s,s+i,t,t-n,e,this.far,this.coordinateSystem,this.reversedDepth),this.projectionMatrixInverse.copy(this.projectionMatrix).invert()}toJSON(e){let t=super.toJSON(e);if(t.object.fov=this.fov,t.object.zoom=this.zoom,t.object.near=this.near,t.object.far=this.far,t.object.focus=this.focus,t.object.aspect=this.aspect,this.view!==null)t.object.view=Object.assign({},this.view);return t.object.filmGauge=this.filmGauge,t.object.filmOffset=this.filmOffset,t}}class du extends Ra{constructor(){super(new fn(90,1,0.5,500));this.isPointLightShadow=!0}}class gr extends mr{constructor(e,t,n=0,i=2){super(e,t);this.isPointLight=!0,this.type="PointLight",this.distance=n,this.decay=i,this.shadow=new du}get power(){return this.intensity*4*Math.PI}set power(e){this.intensity=e/(4*Math.PI)}dispose(){super.dispose(),this.shadow.dispose()}copy(e,t){return super.copy(e,t),this.distance=e.distance,this.decay=e.decay,this.shadow=e.shadow.clone(),this}toJSON(e){let t=super.toJSON(e);return t.object.distance=this.distance,t.object.decay=this.decay,t.object.shadow=this.shadow.toJSON(),t}}class Pa extends Ca{constructor(e=-1,t=1,n=1,i=-1,s=0.1,r=2000){super();this.isOrthographicCamera=!0,this.type="OrthographicCamera",this.zoom=1,this.view=null,this.left=e,this.right=t,this.top=n,this.bottom=i,this.near=s,this.far=r,this.updateProjectionMatrix()}copy(e,t){return super.copy(e,t),this.left=e.left,this.right=e.right,this.top=e.top,this.bottom=e.bottom,this.near=e.near,this.far=e.far,this.zoom=e.zoom,this.view=e.view===null?null:Object.assign({},e.view),this}setViewOffset(e,t,n,i,s,r){if(this.view===null)this.view={enabled:!0,fullWidth:1,fullHeight:1,offsetX:0,offsetY:0,width:1,height:1};this.view.enabled=!0,this.view.fullWidth=e,this.view.fullHeight=t,this.view.offsetX=n,this.view.offsetY=i,this.view.width=s,this.view.height=r,this.updateProjectionMatrix()}clearViewOffset(){if(this.view!==null)this.view.enabled=!1;this.updateProjectionMatrix()}updateProjectionMatrix(){let e=(this.right-this.left)/(2*this.zoom),t=(this.top-this.bottom)/(2*this.zoom),n=(this.right+this.left)/2,i=(this.top+this.bottom)/2,s=n-e,r=n+e,a=i+t,o=i-t;if(this.view!==null&&this.view.enabled){let l=(this.right-this.left)/this.view.fullWidth/this.zoom,c=(this.top-this.bottom)/this.view.fullHeight/this.zoom;s+=l*this.view.offsetX,r=s+l*this.view.width,a-=c*this.view.offsetY,o=a-c*this.view.height}this.projectionMatrix.makeOrthographic(s,r,a,o,this.near,this.far,this.coordinateSystem,this.reversedDepth),this.projectionMatrixInverse.copy(this.projectionMatrix).invert()}toJSON(e){let t=super.toJSON(e);if(t.object.zoom=this.zoom,t.object.left=this.left,t.object.right=this.right,t.object.top=this.top,t.object.bottom=this.bottom,t.object.near=this.near,t.object.far=this.far,this.view!==null)t.object.view=Object.assign({},this.view);return t}}class fu extends Ra{constructor(){super(new Pa(-5,5,5,-5,0.5,500));this.isDirectionalLightShadow=!0}}class _r extends mr{constructor(e,t){super(e,t);this.isDirectionalLight=!0,this.type="DirectionalLight",this.position.copy(jt.DEFAULT_UP),this.updateMatrix(),this.target=new jt,this.shadow=new fu}dispose(){super.dispose(),this.shadow.dispose()}copy(e){return super.copy(e),this.target=e.target.clone(),this.shadow=e.shadow.clone(),this}toJSON(e){let t=super.toJSON(e);return t.object.shadow=this.shadow.toJSON(),t.object.target=this.target.uuid,t}}class Ia extends mr{constructor(e,t){super(e,t);this.isAmbientLight=!0,this.type="AmbientLight"}}var fs=-90,ps=1;class xr extends jt{constructor(e,t,n){super();this.type="CubeCamera",this.renderTarget=n,this.coordinateSystem=null,this.activeMipmapLevel=0;let i=new fn(fs,ps,e,t);i.layers=this.layers,this.add(i);let s=new fn(fs,ps,e,t);s.layers=this.layers,this.add(s);let r=new fn(fs,ps,e,t);r.layers=this.layers,this.add(r);let a=new fn(fs,ps,e,t);a.layers=this.layers,this.add(a);let o=new fn(fs,ps,e,t);o.layers=this.layers,this.add(o);let l=new fn(fs,ps,e,t);l.layers=this.layers,this.add(l)}updateCoordinateSystem(){let e=this.coordinateSystem,t=this.children.concat(),[n,i,s,r,a,o]=t;for(let l of t)this.remove(l);if(e===2000)n.up.set(0,1,0),n.lookAt(1,0,0),i.up.set(0,1,0),i.lookAt(-1,0,0),s.up.set(0,0,-1),s.lookAt(0,1,0),r.up.set(0,0,1),r.lookAt(0,-1,0),a.up.set(0,1,0),a.lookAt(0,0,1),o.up.set(0,1,0),o.lookAt(0,0,-1);else if(e===2001)n.up.set(0,-1,0),n.lookAt(-1,0,0),i.up.set(0,-1,0),i.lookAt(1,0,0),s.up.set(0,0,1),s.lookAt(0,1,0),r.up.set(0,0,-1),r.lookAt(0,-1,0),a.up.set(0,-1,0),a.lookAt(0,0,1),o.up.set(0,-1,0),o.lookAt(0,0,-1);else throw Error("THREE.CubeCamera.updateCoordinateSystem(): Invalid coordinate system: "+e);for(let l of t)this.add(l),l.updateMatrixWorld()}update(e,t){if(this.parent===null)this.updateMatrixWorld();let{renderTarget:n,activeMipmapLevel:i}=this;if(this.coordinateSystem!==e.coordinateSystem)this.coordinateSystem=e.coordinateSystem,this.updateCoordinateSystem();let[s,r,a,o,l,c]=this.children,h=e.getRenderTarget(),d=e.getActiveCubeFace(),u=e.getActiveMipmapLevel(),f=e.xr.enabled;e.xr.enabled=!1;let _=n.texture.mipmapsAutoUpdate;n.texture.mipmapsAutoUpdate=!1;let S=!1;if(e.isWebGLRenderer===!0)S=e.state.buffers.depth.getReversed();else S=e.reversedDepthBuffer;if(e.setRenderTarget(n,0,i),S&&e.autoClear===!1)e.clearDepth();if(e.render(t,s),e.setRenderTarget(n,1,i),S&&e.autoClear===!1)e.clearDepth();if(e.render(t,r),e.setRenderTarget(n,2,i),S&&e.autoClear===!1)e.clearDepth();if(e.render(t,a),e.setRenderTarget(n,3,i),S&&e.autoClear===!1)e.clearDepth();if(e.render(t,o),e.setRenderTarget(n,4,i),S&&e.autoClear===!1)e.clearDepth();if(e.render(t,l),n.texture.mipmapsAutoUpdate=_,e.setRenderTarget(n,5,i),S&&e.autoClear===!1)e.clearDepth();e.render(t,c),e.setRenderTarget(h,d,u),e.xr.enabled=f,n.texture.needsPMREMUpdate=!0}}class Ql extends fn{constructor(e=[]){super();this.isArrayCamera=!0,this.isMultiViewCamera=!1,this.cameras=e,this.perCameraFrustumCulled=!1}}var jl="\\[\\]\\.:\\/",Af=new RegExp("["+jl+"]","g"),ec="[^"+jl+"]",Rf="[^"+jl.replace("\\.","")+"]",Cf=/((?:WC+[\/:])*)/.source.replace("WC",ec),Pf=/(WCOD+)?/.source.replace("WCOD",Rf),If=/(?:\.(WC+)(?:\[(.+)\])?)?/.source.replace("WC",ec),Lf=/\.(WC+)(?:\[(.+)\])?/.source.replace("WC",ec),Nf=new RegExp("^"+Cf+Pf+If+Lf+"$"),Df=["material","materials","bones","map"];class pu{constructor(e,t,n){let i=n||wt.parseTrackName(t);this._targetGroup=e,this._bindings=e.subscribe_(t,i)}getValue(e,t){this.bind();let n=this._targetGroup.nCachedObjects_,i=this._bindings[n];if(i!==void 0)i.getValue(e,t)}setValue(e,t){let n=this._bindings;for(let i=this._targetGroup.nCachedObjects_,s=n.length;i!==s;++i)n[i].setValue(e,t)}bind(){let e=this._bindings;for(let t=this._targetGroup.nCachedObjects_,n=e.length;t!==n;++t)e[t].bind()}unbind(){let e=this._bindings;for(let t=this._targetGroup.nCachedObjects_,n=e.length;t!==n;++t)e[t].unbind()}}class wt{constructor(e,t,n){this.path=t,this.parsedPath=n||wt.parseTrackName(t),this.node=wt.findNode(e,this.parsedPath.nodeName),this.rootNode=e,this.getValue=this._getValue_unbound,this.setValue=this._setValue_unbound}static create(e,t,n){if(!(e&&e.isAnimationObjectGroup))return new wt(e,t,n);else return new wt.Composite(e,t,n)}static sanitizeNodeName(e){return e.replace(/\s/g,"_").replace(Af,"")}static parseTrackName(e){let t=Nf.exec(e);if(t===null)throw Error("THREE.PropertyBinding: Cannot parse trackName: "+e);let n={nodeName:t[2],objectName:t[3],objectIndex:t[4],propertyName:t[5],propertyIndex:t[6]},i=n.nodeName&&n.nodeName.lastIndexOf(".");if(i!==void 0&&i!==-1){let s=n.nodeName.substring(i+1);if(Df.indexOf(s)!==-1)n.nodeName=n.nodeName.substring(0,i),n.objectName=s}if(n.propertyName===null||n.propertyName.length===0)throw Error("THREE.PropertyBinding: can not parse propertyName from trackName: "+e);return n}static findNode(e,t){if(t===void 0||t===""||t==="."||t===-1||t===e.name||t===e.uuid)return e;if(e.skeleton){let n=e.skeleton.getBoneByName(t);if(n!==void 0)return n}if(e.children){let n=function(s){for(let r=0;r<s.length;r++){let a=s[r];if(a.name===t||a.uuid===t)return a;let o=n(a.children);if(o)return o}return null},i=n(e.children);if(i)return i}return null}_getValue_unavailable(){}_setValue_unavailable(){}_getValue_direct(e,t){e[t]=this.targetObject[this.propertyName]}_getValue_array(e,t){let n=this.resolvedProperty;for(let i=0,s=n.length;i!==s;++i)e[t++]=n[i]}_getValue_arrayElement(e,t){e[t]=this.resolvedProperty[this.propertyIndex]}_getValue_toArray(e,t){this.resolvedProperty.toArray(e,t)}_setValue_direct(e,t){this.targetObject[this.propertyName]=e[t]}_setValue_direct_setNeedsUpdate(e,t){this.targetObject[this.propertyName]=e[t],this.targetObject.needsUpdate=!0}_setValue_direct_setMatrixWorldNeedsUpdate(e,t){this.targetObject[this.propertyName]=e[t],this.targetObject.matrixWorldNeedsUpdate=!0}_setValue_array(e,t){let n=this.resolvedProperty;for(let i=0,s=n.length;i!==s;++i)n[i]=e[t++]}_setValue_array_setNeedsUpdate(e,t){let n=this.resolvedProperty;for(let i=0,s=n.length;i!==s;++i)n[i]=e[t++];this.targetObject.needsUpdate=!0}_setValue_array_setMatrixWorldNeedsUpdate(e,t){let n=this.resolvedProperty;for(let i=0,s=n.length;i!==s;++i)n[i]=e[t++];this.targetObject.matrixWorldNeedsUpdate=!0}_setValue_arrayElement(e,t){this.resolvedProperty[this.propertyIndex]=e[t]}_setValue_arrayElement_setNeedsUpdate(e,t){this.resolvedProperty[this.propertyIndex]=e[t],this.targetObject.needsUpdate=!0}_setValue_arrayElement_setMatrixWorldNeedsUpdate(e,t){this.resolvedProperty[this.propertyIndex]=e[t],this.targetObject.matrixWorldNeedsUpdate=!0}_setValue_fromArray(e,t){this.resolvedProperty.fromArray(e,t)}_setValue_fromArray_setNeedsUpdate(e,t){this.resolvedProperty.fromArray(e,t),this.targetObject.needsUpdate=!0}_setValue_fromArray_setMatrixWorldNeedsUpdate(e,t){this.resolvedProperty.fromArray(e,t),this.targetObject.matrixWorldNeedsUpdate=!0}_getValue_unbound(e,t){this.bind(),this.getValue(e,t)}_setValue_unbound(e,t){this.bind(),this.setValue(e,t)}bind(){let e=this.node,t=this.parsedPath,{objectName:n,propertyName:i,propertyIndex:s}=t;if(!e)e=wt.findNode(this.rootNode,t.nodeName),this.node=e;if(this.getValue=this._getValue_unavailable,this.setValue=this._setValue_unavailable,!e){Je("PropertyBinding: No target node found for track: "+this.path+".");return}if(n){let l=t.objectIndex;switch(n){case"materials":if(!e.material){Ke("PropertyBinding: Can not bind to material as node does not have a material.",this);return}if(!e.material.materials){Ke("PropertyBinding: Can not bind to material.materials as node.material does not have a materials array.",this);return}e=e.material.materials;break;case"bones":if(!e.skeleton){Ke("PropertyBinding: Can not bind to bones as node does not have a skeleton.",this);return}e=e.skeleton.bones;for(let c=0;c<e.length;c++)if(e[c].name===l){l=c;break}break;case"map":if("map"in e){e=e.map;break}if(!e.material){Ke("PropertyBinding: Can not bind to material as node does not have a material.",this);return}if(!e.material.map){Ke("PropertyBinding: Can not bind to material.map as node.material does not have a map.",this);return}e=e.material.map;break;default:if(e[n]===void 0){Ke("PropertyBinding: Can not bind to objectName of node undefined.",this);return}e=e[n]}if(l!==void 0){if(e[l]===void 0){Ke("PropertyBinding: Trying to bind to objectIndex of objectName, but is undefined.",this,e);return}e=e[l]}}let r=e[i];if(r===void 0){let l=t.nodeName;Ke("PropertyBinding: Trying to update property for track: "+l+"."+i+" but it wasn't found.",e);return}let a=this.Versioning.None;if(this.targetObject=e,e.isMaterial===!0)a=this.Versioning.NeedsUpdate;else if(e.isObject3D===!0)a=this.Versioning.MatrixWorldNeedsUpdate;let o=this.BindingType.Direct;if(s!==void 0){if(i==="morphTargetInfluences"){if(!e.geometry){Ke("PropertyBinding: Can not bind to morphTargetInfluences because node does not have a geometry.",this);return}if(!e.geometry.morphAttributes){Ke("PropertyBinding: Can not bind to morphTargetInfluences because node does not have a geometry.morphAttributes.",this);return}if(e.morphTargetDictionary[s]!==void 0)s=e.morphTargetDictionary[s]}o=this.BindingType.ArrayElement,this.resolvedProperty=r,this.propertyIndex=s}else if(r.fromArray!==void 0&&r.toArray!==void 0)o=this.BindingType.HasFromToArray,this.resolvedProperty=r;else if(Array.isArray(r))o=this.BindingType.EntireArray,this.resolvedProperty=r;else this.propertyName=i;this.getValue=this.GetterByBindingType[o],this.setValue=this.SetterByBindingTypeAndVersioning[o][a]}unbind(){this.node=null,this.getValue=this._getValue_unbound,this.setValue=this._setValue_unbound}}wt.Composite=pu;wt.prototype.BindingType={Direct:0,EntireArray:1,ArrayElement:2,HasFromToArray:3};wt.prototype.Versioning={None:0,NeedsUpdate:1,MatrixWorldNeedsUpdate:2};wt.prototype.GetterByBindingType=[wt.prototype._getValue_direct,wt.prototype._getValue_array,wt.prototype._getValue_arrayElement,wt.prototype._getValue_toArray];wt.prototype.SetterByBindingTypeAndVersioning=[[wt.prototype._setValue_direct,wt.prototype._setValue_direct_setNeedsUpdate,wt.prototype._setValue_direct_setMatrixWorldNeedsUpdate],[wt.prototype._setValue_array,wt.prototype._setValue_array_setNeedsUpdate,wt.prototype._setValue_array_setMatrixWorldNeedsUpdate],[wt.prototype._setValue_arrayElement,wt.prototype._setValue_arrayElement_setNeedsUpdate,wt.prototype._setValue_arrayElement_setMatrixWorldNeedsUpdate],[wt.prototype._setValue_fromArray,wt.prototype._setValue_fromArray_setNeedsUpdate,wt.prototype._setValue_fromArray_setMatrixWorldNeedsUpdate]];var V_=new Float32Array(1);var jc=new Et;class La{constructor(e,t,n=0,i=1/0){this.ray=new hr(e,t),this.near=n,this.far=i,this.camera=null,this.layers=new lr,this.params={Mesh:{},Line:{threshold:1},LOD:{},Points:{threshold:1},Sprite:{}}}set(e,t){this.ray.set(e,t)}setFromCamera(e,t){if(t.isPerspectiveCamera)this.ray.origin.setFromMatrixPosition(t.matrixWorld),this.ray.direction.set(e.x,e.y,0.5).unproject(t).sub(this.ray.origin).normalize(),this.camera=t;else if(t.isOrthographicCamera)this.ray.origin.set(e.x,e.y,t.projectionMatrix.elements[14]).unproject(t),this.ray.direction.set(0,0,-1).transformDirection(t.matrixWorld),this.camera=t;else Ke("Raycaster: Unsupported camera type: "+t.type)}setFromXRController(e){return jc.identity().extractRotation(e.matrixWorld),this.ray.origin.setFromMatrixPosition(e.matrixWorld),this.ray.direction.set(0,0,-1).applyMatrix4(jc),this}intersectObject(e,t=!0,n=[]){return Mo(e,this,n,t),n.sort(eh),n}intersectObjects(e,t=!0,n=[]){for(let i=0,s=e.length;i<s;i++)Mo(e[i],this,n,t);return n.sort(eh),n}}function eh(e,t){return e.distance-t.distance}function Mo(e,t,n,i){let s=!0;if(e.layers.test(t.layers)){if(e.raycast(t,n)===!1)s=!1}if(s===!0&&i===!0){let r=e.children;for(let a=0,o=r.length;a<o;a++)Mo(r[a],t,n,!0)}}class mu{static{this.prototype.isMatrix2=!0}constructor(e,t,n,i){if(this.elements=[1,0,0,1],e!==void 0)this.set(e,t,n,i)}identity(){return this.set(1,0,0,1),this}fromArray(e,t=0){for(let n=0;n<4;n++)this.elements[n]=e[n+t];return this}set(e,t,n,i){let s=this.elements;return s[0]=e,s[2]=t,s[1]=n,s[3]=i,this}}function tc(e,t,n,i){let s=Uf(i);switch(n){case 1021:return e*t;case 1028:return e*t/s.components*s.byteLength;case 1029:return e*t/s.components*s.byteLength;case 1030:return e*t*2/s.components*s.byteLength;case 1031:return e*t*2/s.components*s.byteLength;case 1022:return e*t*3/s.components*s.byteLength;case 1023:return e*t*4/s.components*s.byteLength;case 1033:return e*t*4/s.components*s.byteLength;case 33776:case 33777:return Math.floor((e+3)/4)*Math.floor((t+3)/4)*8;case 33778:case 33779:return Math.floor((e+3)/4)*Math.floor((t+3)/4)*16;case 35841:case 35843:return Math.max(e,16)*Math.max(t,8)/4;case 35840:case 35842:return Math.max(e,8)*Math.max(t,8)/2;case 36196:case 37492:case 37488:case 37489:return Math.floor((e+3)/4)*Math.floor((t+3)/4)*8;case 37496:case 37490:case 37491:return Math.floor((e+3)/4)*Math.floor((t+3)/4)*16;case 37808:return Math.floor((e+3)/4)*Math.floor((t+3)/4)*16;case 37809:return Math.floor((e+4)/5)*Math.floor((t+3)/4)*16;case 37810:return Math.floor((e+4)/5)*Math.floor((t+4)/5)*16;case 37811:return Math.floor((e+5)/6)*Math.floor((t+4)/5)*16;case 37812:return Math.floor((e+5)/6)*Math.floor((t+5)/6)*16;case 37813:return Math.floor((e+7)/8)*Math.floor((t+4)/5)*16;case 37814:return Math.floor((e+7)/8)*Math.floor((t+5)/6)*16;case 37815:return Math.floor((e+7)/8)*Math.floor((t+7)/8)*16;case 37816:return Math.floor((e+9)/10)*Math.floor((t+4)/5)*16;case 37817:return Math.floor((e+9)/10)*Math.floor((t+5)/6)*16;case 37818:return Math.floor((e+9)/10)*Math.floor((t+7)/8)*16;case 37819:return Math.floor((e+9)/10)*Math.floor((t+9)/10)*16;case 37820:return Math.floor((e+11)/12)*Math.floor((t+9)/10)*16;case 37821:return Math.floor((e+11)/12)*Math.floor((t+11)/12)*16;case 36492:case 36494:case 36495:return Math.ceil(e/4)*Math.ceil(t/4)*16;case 36283:case 36284:return Math.ceil(e/4)*Math.ceil(t/4)*8;case 36285:case 36286:return Math.ceil(e/4)*Math.ceil(t/4)*16}throw Error(`Unable to determine texture byte length for ${n} format.`)}function Uf(e){switch(e){case 1009:case 1010:return{byteLength:1,components:1};case 1012:case 1011:case 1016:return{byteLength:2,components:1};case 1017:case 1018:return{byteLength:2,components:4};case 1014:case 1013:case 1015:return{byteLength:4,components:1};case 35902:case 35899:return{byteLength:4,components:3}}throw Error(`THREE.TextureUtils: Unknown texture type ${e}.`)}if(typeof __THREE_DEVTOOLS__<"u")__THREE_DEVTOOLS__.dispatchEvent(new CustomEvent("register",{detail:{revision:"187"}}));if(typeof window<"u")if(window.__THREE__)Je("WARNING: Multiple instances of Three.js being imported.");else window.__THREE__="187";function Ou(){let e=null,t=!1,n=null,i=null;function s(r,a){i=e.requestAnimationFrame(s),n(r,a)}return{start:function(){if(t===!0)return;if(n===null)return;if(e===null)return;i=e.requestAnimationFrame(s),t=!0},stop:function(){if(e!==null)e.cancelAnimationFrame(i);t=!1},setAnimationLoop:function(r){n=r},setContext:function(r){e=r}}}function Ff(e){let t=new WeakMap;function n(o,l){let{array:c,usage:h}=o,d=c.byteLength,u=e.createBuffer();e.bindBuffer(l,u),e.bufferData(l,c,h),o.onUploadCallback();let f;if(c instanceof Float32Array)f=e.FLOAT;else if(typeof Float16Array<"u"&&c instanceof Float16Array)f=e.HALF_FLOAT;else if(c instanceof Uint16Array)if(o.isFloat16BufferAttribute)f=e.HALF_FLOAT;else f=e.UNSIGNED_SHORT;else if(c instanceof Int16Array)f=e.SHORT;else if(c instanceof Uint32Array)f=e.UNSIGNED_INT;else if(c instanceof Int32Array)f=e.INT;else if(c instanceof Int8Array)f=e.BYTE;else if(c instanceof Uint8Array)f=e.UNSIGNED_BYTE;else if(c instanceof Uint8ClampedArray)f=e.UNSIGNED_BYTE;else throw Error("THREE.WebGLAttributes: Unsupported buffer data format: "+c);return{buffer:u,type:f,bytesPerElement:c.BYTES_PER_ELEMENT,version:o.version,size:d}}function i(o,l,c){let{array:h,updateRanges:d}=l;if(e.bindBuffer(c,o),d.length===0)e.bufferSubData(c,0,h);else{d.sort((f,_)=>f.start-_.start);let u=0;for(let f=1;f<d.length;f++){let _=d[u],S=d[f];if(S.start<=_.start+_.count+1)_.count=Math.max(_.count,S.start+S.count-_.start);else++u,d[u]=S}d.length=u+1;for(let f=0,_=d.length;f<_;f++){let S=d[f];e.bufferSubData(c,S.start*h.BYTES_PER_ELEMENT,h,S.start,S.count)}l.clearUpdateRanges()}l.onUploadCallback()}function s(o){if(o.isInterleavedBufferAttribute)o=o.data;return t.get(o)}function r(o){if(o.isInterleavedBufferAttribute)o=o.data;let l=t.get(o);if(l)e.deleteBuffer(l.buffer),t.delete(o)}function a(o,l){if(o.isInterleavedBufferAttribute)o=o.data;if(o.isGLBufferAttribute){let h=t.get(o);if(!h||h.version<o.version)t.set(o,{buffer:o.buffer,type:o.type,bytesPerElement:o.elementSize,version:o.version});return}let c=t.get(o);if(c===void 0)t.set(o,n(o,l));else if(c.version<o.version){if(c.size!==o.array.byteLength)throw Error("THREE.WebGLAttributes: The size of the buffer attribute's array buffer does not match the original size. Resizing buffer attributes is not supported.");i(c.buffer,o,l),c.version=o.version}}return{get:s,remove:r,update:a}}var Of=`#ifdef USE_ALPHAHASH
	if ( diffuseColor.a < getAlphaHashThreshold( vPosition ) ) discard;
#endif`,Bf=`#ifdef USE_ALPHAHASH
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
#endif`,zf=`#ifdef USE_ALPHAMAP
	diffuseColor.a *= texture2D( alphaMap, vAlphaMapUv ).g;
#endif`,Gf=`#ifdef USE_ALPHAMAP
	uniform sampler2D alphaMap;
#endif`,kf=`#ifdef USE_ALPHATEST
	#ifdef ALPHA_TO_COVERAGE
	diffuseColor.a = smoothstep( alphaTest, alphaTest + fwidth( diffuseColor.a ), diffuseColor.a );
	if ( diffuseColor.a == 0.0 ) discard;
	#else
	if ( diffuseColor.a < alphaTest ) discard;
	#endif
#endif`,Hf=`#ifdef USE_ALPHATEST
	uniform float alphaTest;
#endif`,Wf=`#ifdef USE_AOMAP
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
#endif`,Vf=`#ifdef USE_AOMAP
	uniform sampler2D aoMap;
	uniform float aoMapIntensity;
#endif`,Xf=`#ifdef USE_BATCHING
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
#endif`,qf=`#ifdef USE_BATCHING
	mat4 batchingMatrix = getBatchingMatrix( getIndirectIndex( gl_DrawID ) );
#endif`,Zf=`vec3 transformed = vec3( position );
#ifdef USE_ALPHAHASH
	vPosition = vec3( position );
#endif`,Yf=`vec3 objectNormal = vec3( normal );
#ifdef USE_TANGENT
	vec3 objectTangent = vec3( tangent.xyz );
#endif`,Jf=`float G_BlinnPhong_Implicit( ) {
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
} // validated`,$f=`#ifdef USE_IRIDESCENCE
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
#endif`,Kf=`#ifdef USE_BUMPMAP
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
#endif`,Qf=`#if NUM_CLIPPING_PLANES > 0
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
#endif`,jf=`#if NUM_CLIPPING_PLANES > 0
	varying vec3 vClipPosition;
	uniform vec4 clippingPlanes[ NUM_CLIPPING_PLANES ];
#endif`,ep=`#if NUM_CLIPPING_PLANES > 0
	varying vec3 vClipPosition;
#endif`,tp=`#if NUM_CLIPPING_PLANES > 0
	vClipPosition = - mvPosition.xyz;
#endif`,np=`#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
	diffuseColor *= vColor;
#endif`,ip=`#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
	varying vec4 vColor;
#endif`,sp=`#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA ) || defined( USE_INSTANCING_COLOR ) || defined( USE_BATCHING_COLOR )
	varying vec4 vColor;
#endif`,rp=`#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA ) || defined( USE_INSTANCING_COLOR ) || defined( USE_BATCHING_COLOR )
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
#endif`,ap=`#define PI 3.141592653589793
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
} // validated`,op=`vec3 transformedNormal = objectNormal;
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
#endif`,lp=`#ifdef USE_DISPLACEMENTMAP
	uniform sampler2D displacementMap;
	uniform float displacementScale;
	uniform float displacementBias;
#endif`,cp=`#ifdef USE_DISPLACEMENTMAP
	transformed += normalize( objectNormal ) * ( texture2D( displacementMap, vDisplacementMapUv ).x * displacementScale + displacementBias );
#endif`,hp=`#ifdef USE_EMISSIVEMAP
	vec4 emissiveColor = texture2D( emissiveMap, vEmissiveMapUv );
	#ifdef DECODE_VIDEO_TEXTURE_EMISSIVE
		emissiveColor = sRGBTransferEOTF( emissiveColor );
	#endif
	totalEmissiveRadiance *= emissiveColor.rgb;
#endif`,up=`#ifdef USE_EMISSIVEMAP
	uniform sampler2D emissiveMap;
#endif`,dp="gl_FragColor = linearToOutputTexel( gl_FragColor );",fp=`vec4 LinearTransferOETF( in vec4 value ) {
	return value;
}
vec4 sRGBTransferEOTF( in vec4 value ) {
	return vec4( mix( pow( value.rgb * 0.9478672986 + vec3( 0.0521327014 ), vec3( 2.4 ) ), value.rgb * 0.0773993808, vec3( lessThanEqual( value.rgb, vec3( 0.04045 ) ) ) ), value.a );
}
vec4 sRGBTransferOETF( in vec4 value ) {
	return vec4( mix( pow( value.rgb, vec3( 0.41666 ) ) * 1.055 - vec3( 0.055 ), value.rgb * 12.92, vec3( lessThanEqual( value.rgb, vec3( 0.0031308 ) ) ) ), value.a );
}`,pp=`#ifdef USE_ENVMAP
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
#endif`,mp=`#ifdef USE_ENVMAP
	uniform float envMapIntensity;
	uniform mat3 envMapRotation;
	uniform samplerCube envMap;
	#ifdef ENVMAP_TYPE_PMREM
		float roughnessToMip( const in float roughness ) {
			float r = clamp( roughness, 0.0, 1.0 );
			return ENVMAP_MAX_LOD * r * ( 2.0 - r );
		}
	#endif
#endif`,gp=`#ifdef USE_ENVMAP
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
#endif`,_p=`#ifdef USE_ENVMAP
	#if defined( USE_BUMPMAP ) || defined( USE_NORMALMAP ) || defined( PHONG ) || defined( LAMBERT )
		#define ENV_WORLDPOS
	#endif
	#ifdef ENV_WORLDPOS
		
		varying vec3 vWorldPosition;
	#else
		varying vec3 vReflect;
		uniform float refractionRatio;
	#endif
#endif`,xp=`#ifdef USE_ENVMAP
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
#endif`,vp=`#ifdef USE_FOG
	vFogDepth = - mvPosition.z;
#endif`,yp=`#ifdef USE_FOG
	varying float vFogDepth;
#endif`,Sp=`#ifdef USE_FOG
	#ifdef FOG_EXP2
		float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
	#else
		float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
	#endif
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif`,Mp=`#ifdef USE_FOG
	uniform vec3 fogColor;
	varying float vFogDepth;
	#ifdef FOG_EXP2
		uniform float fogDensity;
	#else
		uniform float fogNear;
		uniform float fogFar;
	#endif
#endif`,bp=`#ifdef USE_GRADIENTMAP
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
}`,wp=`#ifdef USE_LIGHTMAP
	uniform sampler2D lightMap;
	uniform float lightMapIntensity;
#endif`,Tp=`LambertMaterial material;
material.diffuseColor = diffuseColor.rgb;
material.specularStrength = specularStrength;`,Ep=`varying vec3 vViewPosition;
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
#define RE_IndirectDiffuse		RE_IndirectDiffuse_Lambert`,Ap=`uniform bool receiveShadow;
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
	vec3 worldNormal = transformNormalByInverseViewMatrix( normal, viewMatrix );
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
#endif
#include <lightprobes_pars_fragment>`,Rp=`#ifdef USE_ENVMAP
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
				vec3 bentNormal = cross( bitangent, viewDir );
				bentNormal = normalize( cross( bentNormal, bitangent ) );
				bentNormal = normalize( mix( bentNormal, normal, pow2( pow2( 1.0 - anisotropy * ( 1.0 - roughness ) ) ) ) );
				return getIBLRadiance( viewDir, bentNormal, roughness );
			#else
				return vec3( 0.0 );
			#endif
		}
		#ifdef USE_RETROREFLECTION
			vec3 getIBLAnisotropyRetroRadiance( const in vec3 viewDir, const in vec3 normal, const in float roughness, const in vec3 bitangent, const in float anisotropy ) {
				#ifdef ENVMAP_TYPE_PMREM
					vec3 bentNormal = cross( bitangent, viewDir );
					bentNormal = normalize( cross( bentNormal, bitangent ) );
					bentNormal = normalize( mix( bentNormal, normal, pow2( pow2( 1.0 - anisotropy * ( 1.0 - roughness ) ) ) ) );
					return getIBLRetroRadiance( viewDir, bentNormal, roughness );
				#else
					return vec3( 0.0 );
				#endif
			}
		#endif
	#endif
#endif`,Cp=`ToonMaterial material;
material.diffuseColor = diffuseColor.rgb;`,Pp=`varying vec3 vViewPosition;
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
#define RE_IndirectDiffuse		RE_IndirectDiffuse_Toon`,Ip=`BlinnPhongMaterial material;
material.diffuseColor = diffuseColor.rgb;
material.specularColor = specular;
material.specularShininess = shininess;
material.specularStrength = specularStrength;`,Lp=`varying vec3 vViewPosition;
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
#define RE_IndirectDiffuse		RE_IndirectDiffuse_BlinnPhong`,Np=`PhysicalMaterial material;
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
#endif`,Dp=`uniform sampler2D dfgLUT;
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
	vec2 fab = texture2D( dfgLUT, vec2( roughness, dotNV ) ).rg;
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
		vec4 t1 = texture2D( ltc_1, uv );
		vec4 t2 = texture2D( ltc_2, uv );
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
			vec4 t1Clearcoat = texture2D( ltc_1, uvClearcoat );
			vec4 t2Clearcoat = texture2D( ltc_2, uvClearcoat );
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
void RE_IndirectSpecular_Physical( const in vec3 radiance, const in vec3 irradiance, const in vec3 clearcoatRadiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
	#ifdef USE_CLEARCOAT
		clearcoatSpecularIndirect += clearcoatRadiance * EnvironmentBRDF( geometryClearcoatNormal, geometryViewDir, material.clearcoatF0, material.clearcoatF90, material.clearcoatRoughness );
	#endif
	#ifdef USE_SHEEN
		sheenSpecularIndirect += irradiance * material.sheenColor * IBLSheenBRDF( geometryNormal, geometryViewDir, material.sheenRoughness ) * RECIPROCAL_PI;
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
	vec3 totalScatteringDielectric = singleScatteringDielectric + multiScatteringDielectric;
	#ifdef USE_DIFFUSE_ROUGHNESS
		float dotNV = saturate( dot( geometryNormal, geometryViewDir ) );
		vec3 diffuse = EON_DirectionalAlbedo( material.diffuseColor, material.diffuseRoughness, dotNV ) * ( 1.0 - material.metalness ) * ( 1.0 - totalScatteringDielectric );
	#else
		vec3 diffuse = material.diffuseContribution * ( 1.0 - totalScatteringDielectric );
	#endif
	vec3 cosineWeightedIrradiance = irradiance * RECIPROCAL_PI;
	vec3 indirectSpecular = radiance * singleScattering;
	indirectSpecular += multiScattering * cosineWeightedIrradiance;
	vec3 indirectDiffuse = diffuse * cosineWeightedIrradiance;
	#ifdef USE_SHEEN
		float sheenAlbedo = IBLSheenBRDF( geometryNormal, geometryViewDir, material.sheenRoughness );
		float sheenEnergyComp = 1.0 - max3( material.sheenColor ) * sheenAlbedo;
		indirectSpecular *= sheenEnergyComp;
		indirectDiffuse *= sheenEnergyComp;
	#endif
	reflectedLight.indirectSpecular += indirectSpecular;
	reflectedLight.indirectDiffuse += indirectDiffuse;
}
#define RE_Direct				RE_Direct_Physical
#define RE_Direct_RectArea		RE_Direct_RectArea_Physical
#define RE_IndirectDiffuse		RE_IndirectDiffuse_Physical
#define RE_IndirectSpecular		RE_IndirectSpecular_Physical
float computeSpecularOcclusion( const in float dotNV, const in float ambientOcclusion, const in float roughness ) {
	return saturate( pow( dotNV + ambientOcclusion, exp2( - 16.0 * roughness - 1.0 ) ) - 1.0 + ambientOcclusion );
}`,Up=`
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
	material.dfg = texture2D( dfgLUT, vec2( material.roughness, dotNVms ) ).rg;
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
			if ( probeGrid == UNROLLED_LOOP_INDEX ) irradiance += getLightProbeGridIrradiance( probesSH[ i ], probesMin[ i ], probesMax[ i ], probesResolution[ i ], probeWorldPos, probeWorldNormal );
		}
		#pragma unroll_loop_end
	#endif
#endif
#if defined( RE_IndirectSpecular )
	vec3 radiance = vec3( 0.0 );
	vec3 clearcoatRadiance = vec3( 0.0 );
#endif`,Fp=`#if defined( RE_IndirectDiffuse )
	#ifdef USE_LIGHTMAP
		vec4 lightMapTexel = texture2D( lightMap, vLightMapUv );
		vec3 lightMapIrradiance = lightMapTexel.rgb * lightMapIntensity;
		irradiance += lightMapIrradiance;
	#endif
	#if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_PMREM )
		#if defined( STANDARD ) || defined( LAMBERT ) || defined( PHONG )
			iblIrradiance += getIBLIrradiance( geometryNormal );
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
#endif`,Op=`#if defined( RE_IndirectDiffuse )
	#if defined( LAMBERT ) || defined( PHONG )
		irradiance += iblIrradiance;
	#endif
	RE_IndirectDiffuse( irradiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
#endif
#if defined( RE_IndirectSpecular )
	RE_IndirectSpecular( radiance, iblIrradiance, clearcoatRadiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
#endif`,Bp=`#if NUM_LIGHT_PROBE_GRIDS > 0
uniform highp sampler3D probesSH[ NUM_LIGHT_PROBE_GRIDS ];
uniform vec3 probesMin[ NUM_LIGHT_PROBE_GRIDS ];
uniform vec3 probesMax[ NUM_LIGHT_PROBE_GRIDS ];
uniform vec3 probesResolution[ NUM_LIGHT_PROBE_GRIDS ];
bool isInsideLightProbeGrid( vec3 worldPos, vec3 worldNormal, vec3 probesMin, vec3 probesMax, vec3 probesResolution ) {
	vec3 spacing = ( probesMax - probesMin ) / probesResolution;
	vec3 samplePos = worldPos + worldNormal * spacing * 0.5;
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
	vec4 s0 = texture( probesSH, vec3( uvw.xy, ( uvZBase                       ) / atlasDepth ) );
	vec4 s1 = texture( probesSH, vec3( uvw.xy, ( uvZBase +       paddedSlices   ) / atlasDepth ) );
	vec4 s2 = texture( probesSH, vec3( uvw.xy, ( uvZBase + 2.0 * paddedSlices   ) / atlasDepth ) );
	vec4 s3 = texture( probesSH, vec3( uvw.xy, ( uvZBase + 3.0 * paddedSlices   ) / atlasDepth ) );
	vec4 s4 = texture( probesSH, vec3( uvw.xy, ( uvZBase + 4.0 * paddedSlices   ) / atlasDepth ) );
	vec4 s5 = texture( probesSH, vec3( uvw.xy, ( uvZBase + 5.0 * paddedSlices   ) / atlasDepth ) );
	vec4 s6 = texture( probesSH, vec3( uvw.xy, ( uvZBase + 6.0 * paddedSlices   ) / atlasDepth ) );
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
#endif`,zp=`#if defined( USE_LOGARITHMIC_DEPTH_BUFFER )
	gl_FragDepth = vIsPerspective == 0.0 ? gl_FragCoord.z : log2( vFragDepth ) * logDepthBufFC * 0.5;
#endif`,Gp=`#if defined( USE_LOGARITHMIC_DEPTH_BUFFER )
	uniform float logDepthBufFC;
	varying float vFragDepth;
	varying float vIsPerspective;
#endif`,kp=`#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
	varying float vFragDepth;
	varying float vIsPerspective;
#endif`,Hp=`#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
	vFragDepth = 1.0 + gl_Position.w;
	vIsPerspective = float( isPerspectiveMatrix( projectionMatrix ) );
#endif`,Wp=`#ifdef USE_MAP
	vec4 sampledDiffuseColor = texture2D( map, vMapUv );
	#ifdef DECODE_VIDEO_TEXTURE
		sampledDiffuseColor = sRGBTransferEOTF( sampledDiffuseColor );
	#endif
	diffuseColor *= sampledDiffuseColor;
#endif`,Vp=`#ifdef USE_MAP
	uniform sampler2D map;
#endif`,Xp=`#if defined( USE_MAP ) || defined( USE_ALPHAMAP )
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
#endif`,qp=`#if defined( USE_POINTS_UV )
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
#endif`,Zp=`float metalnessFactor = metalness;
#ifdef USE_METALNESSMAP
	vec4 texelMetalness = texture2D( metalnessMap, vMetalnessMapUv );
	metalnessFactor *= texelMetalness.b;
#endif`,Yp=`#ifdef USE_METALNESSMAP
	uniform sampler2D metalnessMap;
#endif`,Jp=`#ifdef USE_INSTANCING_MORPH
	float morphTargetInfluences[ MORPHTARGETS_COUNT ];
	float morphTargetBaseInfluence = texelFetch( morphTexture, ivec2( 0, gl_InstanceID ), 0 ).r;
	for ( int i = 0; i < MORPHTARGETS_COUNT; i ++ ) {
		morphTargetInfluences[i] =  texelFetch( morphTexture, ivec2( i + 1, gl_InstanceID ), 0 ).r;
	}
#endif`,$p=`#if defined( USE_MORPHCOLORS )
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
#endif`,Kp=`#ifdef USE_MORPHNORMALS
	objectNormal *= morphTargetBaseInfluence;
	for ( int i = 0; i < MORPHTARGETS_COUNT; i ++ ) {
		if ( morphTargetInfluences[ i ] != 0.0 ) objectNormal += getMorph( gl_VertexID, i, 1 ).xyz * morphTargetInfluences[ i ];
	}
#endif`,Qp=`#ifdef USE_MORPHTARGETS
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
#endif`,jp=`#ifdef USE_MORPHTARGETS
	transformed *= morphTargetBaseInfluence;
	for ( int i = 0; i < MORPHTARGETS_COUNT; i ++ ) {
		if ( morphTargetInfluences[ i ] != 0.0 ) transformed += getMorph( gl_VertexID, i, 0 ).xyz * morphTargetInfluences[ i ];
	}
#endif`,em=`float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;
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
vec3 nonPerturbedNormal = normal;`,tm=`#ifdef USE_NORMALMAP_OBJECTSPACE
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
#endif`,nm=`#ifndef FLAT_SHADED
	varying vec3 vNormal;
	#ifdef USE_TANGENT
		varying vec3 vTangent;
		varying vec3 vBitangent;
	#endif
#endif`,im=`#ifndef FLAT_SHADED
	varying vec3 vNormal;
	#ifdef USE_TANGENT
		varying vec3 vTangent;
		varying vec3 vBitangent;
	#endif
#endif`,sm=`#ifndef FLAT_SHADED
	vNormal = normalize( transformedNormal );
	#ifdef USE_TANGENT
		vTangent = normalize( transformedTangent );
		vBitangent = normalize( cross( vNormal, vTangent ) * tangent.w );
		#ifdef FLIP_SIDED
			vBitangent = - vBitangent;
		#endif
	#endif
#endif`,rm=`#ifdef USE_NORMALMAP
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
#endif`,am=`#ifdef USE_CLEARCOAT
	vec3 clearcoatNormal = nonPerturbedNormal;
#endif`,om=`#ifdef USE_CLEARCOAT_NORMALMAP
	vec3 clearcoatMapN = texture2D( clearcoatNormalMap, vClearcoatNormalMapUv ).xyz * 2.0 - 1.0;
	clearcoatMapN.xy *= clearcoatNormalScale;
	clearcoatNormal = normalize( tbn2 * clearcoatMapN );
#endif`,lm=`#ifdef USE_CLEARCOATMAP
	uniform sampler2D clearcoatMap;
#endif
#ifdef USE_CLEARCOAT_NORMALMAP
	uniform sampler2D clearcoatNormalMap;
	uniform vec2 clearcoatNormalScale;
#endif
#ifdef USE_CLEARCOAT_ROUGHNESSMAP
	uniform sampler2D clearcoatRoughnessMap;
#endif`,cm=`#ifdef USE_IRIDESCENCEMAP
	uniform sampler2D iridescenceMap;
#endif
#ifdef USE_IRIDESCENCE_THICKNESSMAP
	uniform sampler2D iridescenceThicknessMap;
#endif`,hm=`#ifdef OPAQUE
diffuseColor.a = 1.0;
#endif
#ifdef USE_TRANSMISSION
diffuseColor.a *= material.transmissionAlpha;
#endif
gl_FragColor = vec4( outgoingLight, diffuseColor.a );`,um=`vec3 packNormalToRGB( const in vec3 normal ) {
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
}`,dm=`#ifdef PREMULTIPLIED_ALPHA
	gl_FragColor.rgb *= gl_FragColor.a;
#endif`,fm=`vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
	mvPosition = batchingMatrix * mvPosition;
#endif
#ifdef USE_INSTANCING
	mvPosition = instanceMatrix * mvPosition;
#endif
mvPosition = modelViewMatrix * mvPosition;
gl_Position = projectionMatrix * mvPosition;`,pm=`#ifdef DITHERING
	gl_FragColor.rgb = dithering( gl_FragColor.rgb );
#endif`,mm=`#ifdef DITHERING
	vec3 dithering( vec3 color ) {
		float grid_position = rand( gl_FragCoord.xy );
		vec3 dither_shift_RGB = vec3( 0.25 / 255.0, -0.25 / 255.0, 0.25 / 255.0 );
		dither_shift_RGB = mix( 2.0 * dither_shift_RGB, -2.0 * dither_shift_RGB, grid_position );
		return color + dither_shift_RGB;
	}
#endif`,gm=`float roughnessFactor = roughness;
#ifdef USE_ROUGHNESSMAP
	vec4 texelRoughness = texture2D( roughnessMap, vRoughnessMapUv );
	roughnessFactor *= texelRoughness.g;
#endif`,_m=`#ifdef USE_ROUGHNESSMAP
	uniform sampler2D roughnessMap;
#endif`,xm=`#if NUM_SPOT_LIGHT_COORDS > 0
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
				vec2 distribution = texture2D( shadowMap, shadowCoord.xy ).rg;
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
				float depth = texture2D( shadowMap, shadowCoord.xy ).r;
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
			float depth = textureCube( shadowMap, bd3D ).r;
			#ifdef USE_REVERSED_DEPTH_BUFFER
				depth = 1.0 - depth;
			#endif
			shadow = step( dp, depth );
		}
		return mix( 1.0, shadow, shadowIntensity );
	}
	#endif
	#endif
#endif`,vm=`#if NUM_SPOT_LIGHT_COORDS > 0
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
#endif`,ym=`#if ( defined( USE_SHADOWMAP ) && ( NUM_DIR_LIGHT_SHADOWS > 0 || NUM_SUN_LIGHT_SHADOWS > 0 || NUM_POINT_LIGHT_SHADOWS > 0 ) ) || ( NUM_SPOT_LIGHT_COORDS > 0 )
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
#endif`,Sm=`float getShadowMask() {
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
}`,Mm=`#ifdef USE_SKINNING
	mat4 boneMatX = getBoneMatrix( skinIndex.x );
	mat4 boneMatY = getBoneMatrix( skinIndex.y );
	mat4 boneMatZ = getBoneMatrix( skinIndex.z );
	mat4 boneMatW = getBoneMatrix( skinIndex.w );
#endif`,bm=`#ifdef USE_SKINNING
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
#endif`,wm=`#ifdef USE_SKINNING
	vec4 skinVertex = bindMatrix * vec4( transformed, 1.0 );
	vec4 skinned = vec4( 0.0 );
	skinned += boneMatX * skinVertex * skinWeight.x;
	skinned += boneMatY * skinVertex * skinWeight.y;
	skinned += boneMatZ * skinVertex * skinWeight.z;
	skinned += boneMatW * skinVertex * skinWeight.w;
	transformed = ( bindMatrixInverse * skinned ).xyz;
#endif`,Tm=`#ifdef USE_SKINNING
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
#endif`,Em=`float specularStrength;
#ifdef USE_SPECULARMAP
	vec4 texelSpecular = texture2D( specularMap, vSpecularMapUv );
	specularStrength = texelSpecular.r;
#else
	specularStrength = 1.0;
#endif`,Am=`#ifdef USE_SPECULARMAP
	uniform sampler2D specularMap;
#endif`,Rm=`#if defined( TONE_MAPPING )
	gl_FragColor.rgb = toneMapping( gl_FragColor.rgb );
#endif`,Cm=`#ifndef saturate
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
vec3 CustomToneMapping( vec3 color ) { return color; }`,Pm=`#ifdef USE_TRANSMISSION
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
#endif`,Im=`#ifdef USE_TRANSMISSION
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
#endif`,Lm=`#if defined( USE_UV ) || defined( USE_ANISOTROPY )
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
#endif`,Nm=`#if defined( USE_UV ) || defined( USE_ANISOTROPY )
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
#endif`,Dm=`#if defined( USE_UV ) || defined( USE_ANISOTROPY )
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
#endif`;var Um=`#if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0
	vec4 worldPosition = vec4( transformed, 1.0 );
	#ifdef USE_BATCHING
		worldPosition = batchingMatrix * worldPosition;
	#endif
	#ifdef USE_INSTANCING
		worldPosition = instanceMatrix * worldPosition;
	#endif
	worldPosition = modelMatrix * worldPosition;
#endif`,Fm=`varying vec2 vUv;
uniform mat3 uvTransform;
void main() {
	vUv = ( uvTransform * vec3( uv, 1 ) ).xy;
	gl_Position = vec4( position.xy, 1.0, 1.0 );
}`,Om=`uniform sampler2D t2D;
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
}`,Bm=`varying vec3 vWorldDirection;
#include <common>
void main() {
	vWorldDirection = transformDirection( position, modelMatrix );
	#include <begin_vertex>
	#include <project_vertex>
	gl_Position.z = gl_Position.w;
}`,zm=`uniform float backgroundBlurriness;
uniform float backgroundIntensity;
uniform mat3 backgroundRotation;
varying vec3 vWorldDirection;
#include <envmap_common_pars_fragment>
void main() {
	#ifdef ENVMAP_TYPE_PMREM
		vec4 texColor = textureLod( envMap, backgroundRotation * vWorldDirection, roughnessToMip( backgroundBlurriness ) );
	#else
		vec4 texColor = textureCube( envMap, backgroundRotation * vWorldDirection );
	#endif
	texColor.rgb *= backgroundIntensity;
	gl_FragColor = texColor;
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,Gm=`varying vec3 vWorldDirection;
#include <common>
void main() {
	vWorldDirection = transformDirection( position, modelMatrix );
	#include <begin_vertex>
	#include <project_vertex>
	gl_Position.z = gl_Position.w;
}`,km=`uniform samplerCube tCube;
uniform float tFlip;
uniform float opacity;
varying vec3 vWorldDirection;
void main() {
	vec4 texColor = textureCube( tCube, vec3( tFlip * vWorldDirection.x, vWorldDirection.yz ) );
	gl_FragColor = texColor;
	gl_FragColor.a *= opacity;
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,Hm=`#include <common>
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
}`,Wm=`#if DEPTH_PACKING == 3200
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
}`,Vm=`#define DISTANCE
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
}`,Xm=`#define DISTANCE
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
}`,qm=`varying vec3 vWorldDirection;
#include <common>
void main() {
	vWorldDirection = transformDirection( position, modelMatrix );
	#include <begin_vertex>
	#include <project_vertex>
}`,Zm=`uniform sampler2D tEquirect;
varying vec3 vWorldDirection;
#include <common>
void main() {
	vec3 direction = normalize( vWorldDirection );
	vec2 sampleUV = equirectUv( direction );
	gl_FragColor = texture2D( tEquirect, sampleUV );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,Ym=`uniform float scale;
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
}`,Jm=`uniform vec3 diffuse;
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
}`,$m=`#include <common>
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
}`,Km=`uniform vec3 diffuse;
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
}`,Qm=`#define LAMBERT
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
}`,jm=`#define LAMBERT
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
}`,e0=`#define MATCAP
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
}`,t0=`#define MATCAP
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
}`,n0=`#define NORMAL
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
}`,i0=`#define NORMAL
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
}`,s0=`#define PHONG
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
}`,r0=`#define PHONG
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
}`,a0=`#define STANDARD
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
}`,o0=`#define STANDARD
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
}`,l0=`#define TOON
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
}`,c0=`#define TOON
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
}`,h0=`uniform float size;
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
}`,u0=`uniform vec3 diffuse;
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
}`,d0=`#include <common>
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
}`,f0=`uniform vec3 color;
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
}`,p0=`uniform float rotation;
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
}`,m0=`uniform vec3 diffuse;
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
}`,ct={alphahash_fragment:Of,alphahash_pars_fragment:Bf,alphamap_fragment:zf,alphamap_pars_fragment:Gf,alphatest_fragment:kf,alphatest_pars_fragment:Hf,aomap_fragment:Wf,aomap_pars_fragment:Vf,batching_pars_vertex:Xf,batching_vertex:qf,begin_vertex:Zf,beginnormal_vertex:Yf,bsdfs:Jf,iridescence_fragment:$f,bumpmap_pars_fragment:Kf,clipping_planes_fragment:Qf,clipping_planes_pars_fragment:jf,clipping_planes_pars_vertex:ep,clipping_planes_vertex:tp,color_fragment:np,color_pars_fragment:ip,color_pars_vertex:sp,color_vertex:rp,common:ap,defaultnormal_vertex:op,displacementmap_pars_vertex:lp,displacementmap_vertex:cp,emissivemap_fragment:hp,emissivemap_pars_fragment:up,colorspace_fragment:dp,colorspace_pars_fragment:fp,envmap_fragment:pp,envmap_common_pars_fragment:mp,envmap_pars_fragment:gp,envmap_pars_vertex:_p,envmap_physical_pars_fragment:Rp,envmap_vertex:xp,fog_vertex:vp,fog_pars_vertex:yp,fog_fragment:Sp,fog_pars_fragment:Mp,gradientmap_pars_fragment:bp,lightmap_pars_fragment:wp,lights_lambert_fragment:Tp,lights_lambert_pars_fragment:Ep,lights_pars_begin:Ap,lights_toon_fragment:Cp,lights_toon_pars_fragment:Pp,lights_phong_fragment:Ip,lights_phong_pars_fragment:Lp,lights_physical_fragment:Np,lights_physical_pars_fragment:Dp,lights_fragment_begin:Up,lights_fragment_maps:Fp,lights_fragment_end:Op,lightprobes_pars_fragment:Bp,logdepthbuf_fragment:zp,logdepthbuf_pars_fragment:Gp,logdepthbuf_pars_vertex:kp,logdepthbuf_vertex:Hp,map_fragment:Wp,map_pars_fragment:Vp,map_particle_fragment:Xp,map_particle_pars_fragment:qp,metalnessmap_fragment:Zp,metalnessmap_pars_fragment:Yp,morphinstance_vertex:Jp,morphcolor_vertex:$p,morphnormal_vertex:Kp,morphtarget_pars_vertex:Qp,morphtarget_vertex:jp,normal_fragment_begin:em,normal_fragment_maps:tm,normal_pars_fragment:nm,normal_pars_vertex:im,normal_vertex:sm,normalmap_pars_fragment:rm,clearcoat_normal_fragment_begin:am,clearcoat_normal_fragment_maps:om,clearcoat_pars_fragment:lm,iridescence_pars_fragment:cm,opaque_fragment:hm,packing:um,premultiplied_alpha_fragment:dm,project_vertex:fm,dithering_fragment:pm,dithering_pars_fragment:mm,roughnessmap_fragment:gm,roughnessmap_pars_fragment:_m,shadowmap_pars_fragment:xm,shadowmap_pars_vertex:vm,shadowmap_vertex:ym,shadowmask_pars_fragment:Sm,skinbase_vertex:Mm,skinning_pars_vertex:bm,skinning_vertex:wm,skinnormal_vertex:Tm,specularmap_fragment:Em,specularmap_pars_fragment:Am,tonemapping_fragment:Rm,tonemapping_pars_fragment:Cm,transmission_fragment:Pm,transmission_pars_fragment:Im,uv_pars_fragment:Lm,uv_pars_vertex:Nm,uv_vertex:Dm,worldpos_vertex:Um,background_vert:Fm,background_frag:Om,backgroundCube_vert:Bm,backgroundCube_frag:zm,cube_vert:Gm,cube_frag:km,depth_vert:Hm,depth_frag:Wm,distance_vert:Vm,distance_frag:Xm,equirect_vert:qm,equirect_frag:Zm,linedashed_vert:Ym,linedashed_frag:Jm,meshbasic_vert:$m,meshbasic_frag:Km,meshlambert_vert:Qm,meshlambert_frag:jm,meshmatcap_vert:e0,meshmatcap_frag:t0,meshnormal_vert:n0,meshnormal_frag:i0,meshphong_vert:s0,meshphong_frag:r0,meshphysical_vert:a0,meshphysical_frag:o0,meshtoon_vert:l0,meshtoon_frag:c0,points_vert:h0,points_frag:u0,shadow_vert:d0,shadow_frag:f0,sprite_vert:p0,sprite_frag:m0},be={common:{diffuse:{value:new Ve(16777215)},opacity:{value:1},map:{value:null},mapTransform:{value:new it},alphaMap:{value:null},alphaMapTransform:{value:new it},alphaTest:{value:0}},specularmap:{specularMap:{value:null},specularMapTransform:{value:new it}},envmap:{envMap:{value:null},envMapRotation:{value:new it},reflectivity:{value:1},ior:{value:1.5},refractionRatio:{value:0.98},dfgLUT:{value:null}},aomap:{aoMap:{value:null},aoMapIntensity:{value:1},aoMapTransform:{value:new it}},lightmap:{lightMap:{value:null},lightMapIntensity:{value:1},lightMapTransform:{value:new it}},bumpmap:{bumpMap:{value:null},bumpMapTransform:{value:new it},bumpScale:{value:1}},normalmap:{normalMap:{value:null},normalMapTransform:{value:new it},normalScale:{value:new ve(1,1)}},displacementmap:{displacementMap:{value:null},displacementMapTransform:{value:new it},displacementScale:{value:1},displacementBias:{value:0}},emissivemap:{emissiveMap:{value:null},emissiveMapTransform:{value:new it}},metalnessmap:{metalnessMap:{value:null},metalnessMapTransform:{value:new it}},roughnessmap:{roughnessMap:{value:null},roughnessMapTransform:{value:new it}},gradientmap:{gradientMap:{value:null}},fog:{fogDensity:{value:0.00025},fogNear:{value:1},fogFar:{value:2000},fogColor:{value:new Ve(16777215)}},lights:{ambientLightColor:{value:[]},lightProbe:{value:[]},sunLights:{value:[],properties:{direction:{},color:{}}},sunLightShadows:{value:[],properties:{shadowIntensity:1,shadowBias:{},shadowNormalBias:{},shadowRadius:{},shadowMapSize:{}}},sunShadowMatrix:{value:[]},sunShadowCascade:{value:[]},directionalLights:{value:[],properties:{direction:{},color:{}}},directionalLightShadows:{value:[],properties:{shadowIntensity:1,shadowBias:{},shadowNormalBias:{},shadowRadius:{},shadowMapSize:{}}},directionalShadowMatrix:{value:[]},spotLights:{value:[],properties:{color:{},position:{},direction:{},distance:{},coneCos:{},penumbraCos:{},decay:{}}},spotLightShadows:{value:[],properties:{shadowIntensity:1,shadowBias:{},shadowNormalBias:{},shadowRadius:{},shadowMapSize:{}}},spotLightMap:{value:[]},spotLightMatrix:{value:[]},pointLights:{value:[],properties:{color:{},position:{},decay:{},distance:{}}},pointLightShadows:{value:[],properties:{shadowIntensity:1,shadowBias:{},shadowNormalBias:{},shadowRadius:{},shadowMapSize:{},shadowCameraNear:{},shadowCameraFar:{}}},pointShadowMatrix:{value:[]},hemisphereLights:{value:[],properties:{direction:{},skyColor:{},groundColor:{}}},rectAreaLights:{value:[],properties:{color:{},position:{},width:{},height:{}}},ltc_1:{value:null},ltc_2:{value:null},probesSH:{value:[]},probesMin:{value:[]},probesMax:{value:[]},probesResolution:{value:[]}},points:{diffuse:{value:new Ve(16777215)},opacity:{value:1},size:{value:1},scale:{value:1},map:{value:null},alphaMap:{value:null},alphaMapTransform:{value:new it},alphaTest:{value:0},uvTransform:{value:new it}},sprite:{diffuse:{value:new Ve(16777215)},opacity:{value:1},center:{value:new ve(0.5,0.5)},rotation:{value:0},map:{value:null},mapTransform:{value:new it},alphaMap:{value:null},alphaMapTransform:{value:new it},alphaTest:{value:0}}},$n={basic:{uniforms:un([be.common,be.specularmap,be.envmap,be.aomap,be.lightmap,be.fog]),vertexShader:ct.meshbasic_vert,fragmentShader:ct.meshbasic_frag},lambert:{uniforms:un([be.common,be.specularmap,be.envmap,be.aomap,be.lightmap,be.emissivemap,be.bumpmap,be.normalmap,be.displacementmap,be.fog,be.lights,{emissive:{value:new Ve(0)},envMapIntensity:{value:1}}]),vertexShader:ct.meshlambert_vert,fragmentShader:ct.meshlambert_frag},phong:{uniforms:un([be.common,be.specularmap,be.envmap,be.aomap,be.lightmap,be.emissivemap,be.bumpmap,be.normalmap,be.displacementmap,be.fog,be.lights,{emissive:{value:new Ve(0)},specular:{value:new Ve(1118481)},shininess:{value:30},envMapIntensity:{value:1}}]),vertexShader:ct.meshphong_vert,fragmentShader:ct.meshphong_frag},standard:{uniforms:un([be.common,be.envmap,be.aomap,be.lightmap,be.emissivemap,be.bumpmap,be.normalmap,be.displacementmap,be.roughnessmap,be.metalnessmap,be.fog,be.lights,{emissive:{value:new Ve(0)},roughness:{value:1},metalness:{value:0},envMapIntensity:{value:1}}]),vertexShader:ct.meshphysical_vert,fragmentShader:ct.meshphysical_frag},toon:{uniforms:un([be.common,be.aomap,be.lightmap,be.emissivemap,be.bumpmap,be.normalmap,be.displacementmap,be.gradientmap,be.fog,be.lights,{emissive:{value:new Ve(0)}}]),vertexShader:ct.meshtoon_vert,fragmentShader:ct.meshtoon_frag},matcap:{uniforms:un([be.common,be.bumpmap,be.normalmap,be.displacementmap,be.fog,{matcap:{value:null}}]),vertexShader:ct.meshmatcap_vert,fragmentShader:ct.meshmatcap_frag},points:{uniforms:un([be.points,be.fog]),vertexShader:ct.points_vert,fragmentShader:ct.points_frag},dashed:{uniforms:un([be.common,be.fog,{scale:{value:1},dashSize:{value:1},totalSize:{value:2}}]),vertexShader:ct.linedashed_vert,fragmentShader:ct.linedashed_frag},depth:{uniforms:un([be.common,be.displacementmap]),vertexShader:ct.depth_vert,fragmentShader:ct.depth_frag},normal:{uniforms:un([be.common,be.bumpmap,be.normalmap,be.displacementmap,{opacity:{value:1}}]),vertexShader:ct.meshnormal_vert,fragmentShader:ct.meshnormal_frag},sprite:{uniforms:un([be.sprite,be.fog]),vertexShader:ct.sprite_vert,fragmentShader:ct.sprite_frag},background:{uniforms:{uvTransform:{value:new it},t2D:{value:null},backgroundIntensity:{value:1}},vertexShader:ct.background_vert,fragmentShader:ct.background_frag},backgroundCube:{uniforms:{envMap:{value:null},backgroundBlurriness:{value:0},backgroundIntensity:{value:1},backgroundRotation:{value:new it}},vertexShader:ct.backgroundCube_vert,fragmentShader:ct.backgroundCube_frag},cube:{uniforms:{tCube:{value:null},tFlip:{value:-1},opacity:{value:1}},vertexShader:ct.cube_vert,fragmentShader:ct.cube_frag},equirect:{uniforms:{tEquirect:{value:null}},vertexShader:ct.equirect_vert,fragmentShader:ct.equirect_frag},distance:{uniforms:un([be.common,be.displacementmap,{referencePosition:{value:new C},nearDistance:{value:1},farDistance:{value:1000}}]),vertexShader:ct.distance_vert,fragmentShader:ct.distance_frag},shadow:{uniforms:un([be.lights,be.fog,{color:{value:new Ve(0)},opacity:{value:1}}]),vertexShader:ct.shadow_vert,fragmentShader:ct.shadow_frag}};$n.physical={uniforms:un([$n.standard.uniforms,{clearcoat:{value:0},clearcoatMap:{value:null},clearcoatMapTransform:{value:new it},clearcoatNormalMap:{value:null},clearcoatNormalMapTransform:{value:new it},clearcoatNormalScale:{value:new ve(1,1)},clearcoatRoughness:{value:0},clearcoatRoughnessMap:{value:null},clearcoatRoughnessMapTransform:{value:new it},diffuseRoughness:{value:0},diffuseRoughnessMap:{value:null},diffuseRoughnessMapTransform:{value:new it},dispersion:{value:0},retroreflectivity:{value:0},iridescence:{value:0},iridescenceMap:{value:null},iridescenceMapTransform:{value:new it},iridescenceIOR:{value:1.3},iridescenceThicknessMinimum:{value:100},iridescenceThicknessMaximum:{value:400},iridescenceThicknessMap:{value:null},iridescenceThicknessMapTransform:{value:new it},sheen:{value:0},sheenColor:{value:new Ve(0)},sheenColorMap:{value:null},sheenColorMapTransform:{value:new it},sheenRoughness:{value:1},sheenRoughnessMap:{value:null},sheenRoughnessMapTransform:{value:new it},transmission:{value:0},transmissionMap:{value:null},transmissionMapTransform:{value:new it},transmissionSamplerSize:{value:new ve},transmissionSamplerMap:{value:null},thickness:{value:0},thicknessMap:{value:null},thicknessMapTransform:{value:new it},attenuationDistance:{value:0},attenuationColor:{value:new Ve(0)},specularColor:{value:new Ve(1,1,1)},specularColorMap:{value:null},specularColorMapTransform:{value:new it},specularIntensity:{value:1},specularIntensityMap:{value:null},specularIntensityMapTransform:{value:new it},anisotropyVector:{value:new ve},anisotropyMap:{value:null},anisotropyMapTransform:{value:new it}}]),vertexShader:ct.meshphysical_vert,fragmentShader:ct.meshphysical_frag};var Na={r:0,b:0,g:0},g0=new Et,Bu=new it;Bu.set(-1,0,0,0,1,0,0,0,1);function _0(e,t,n,i,s,r){let a=new Ve(0),o=s===!0?0:1,l,c,h=null,d=0,u=null;function f(b){let w=b.isScene===!0?b.background:null;if(w&&w.isTexture){let y=b.backgroundBlurriness>0;w=t.get(w,y)}return w}function _(b){let w=!1,y=f(b);if(y===null)p(a,o);else if(y&&y.isColor)p(y,1),w=!0;let E=e.xr.getEnvironmentBlendMode();if(E==="additive")n.buffers.color.setClear(0,0,0,1,r);else if(E==="alpha-blend")n.buffers.color.setClear(0,0,0,0,r);if(e.autoClear||w)n.buffers.depth.setTest(!0),n.buffers.depth.setMask(!0),n.buffers.color.setMask(!0),e.clear(e.autoClearColor,e.autoClearDepth,e.autoClearStencil)}function S(b,w){let y=f(w);if(y&&y.isCubeTexture){if(c===void 0)c=new Ut(new As(1,1,1),new nn({name:"BackgroundCubeMaterial",uniforms:Yi($n.backgroundCube.uniforms),vertexShader:$n.backgroundCube.vertexShader,fragmentShader:$n.backgroundCube.fragmentShader,side:cn,depthTest:!1,depthWrite:!1,fog:!1,allowOverride:!1})),c.geometry.deleteAttribute("normal"),c.geometry.deleteAttribute("uv"),c.onBeforeRender=function(E,R,g){this.matrixWorld.copyPosition(g.matrixWorld)},Object.defineProperty(c.material,"envMap",{get:function(){return this.uniforms.envMap.value}}),i.update(c);if(c.material.uniforms.envMap.value=y,c.material.uniforms.backgroundBlurriness.value=w.backgroundBlurriness,c.material.uniforms.backgroundIntensity.value=w.backgroundIntensity,c.material.uniforms.backgroundRotation.value.setFromMatrix4(g0.makeRotationFromEuler(w.backgroundRotation)).transpose(),y.isRenderTargetTexture===!1)c.material.uniforms.backgroundRotation.value.premultiply(Bu);if(c.material.toneMapped=mt.getTransfer(y.colorSpace)!==At,h!==y||d!==y.version||u!==e.toneMapping)c.material.needsUpdate=!0,h=y,d=y.version,u=e.toneMapping;c.layers.enableAll(),b.unshift(c,c.geometry,c.material,0,0,null)}else if(y&&y.isTexture){if(l===void 0)l=new Ut(new Zi(2,2),new nn({name:"BackgroundMaterial",uniforms:Yi($n.background.uniforms),vertexShader:$n.background.vertexShader,fragmentShader:$n.background.fragmentShader,side:_i,depthTest:!1,depthWrite:!1,fog:!1,allowOverride:!1})),l.geometry.deleteAttribute("normal"),Object.defineProperty(l.material,"map",{get:function(){return this.uniforms.t2D.value}}),i.update(l);if(l.material.uniforms.t2D.value=y,l.material.uniforms.backgroundIntensity.value=w.backgroundIntensity,l.material.toneMapped=mt.getTransfer(y.colorSpace)!==At,y.matrixAutoUpdate===!0)y.updateMatrix();if(l.material.uniforms.uvTransform.value.copy(y.matrix),h!==y||d!==y.version||u!==e.toneMapping)l.material.needsUpdate=!0,h=y,d=y.version,u=e.toneMapping;l.layers.enableAll(),b.unshift(l,l.geometry,l.material,0,0,null)}}function p(b,w){b.getRGB(Na,Bl(e)),n.buffers.color.setClear(Na.r,Na.g,Na.b,w,r)}function m(){if(c!==void 0)c.geometry.dispose(),c.material.dispose(),c=void 0;if(l!==void 0)l.geometry.dispose(),l.material.dispose(),l=void 0}return{getClearColor:function(){return a},setClearColor:function(b,w=1){a.set(b),o=w,p(a,o)},getClearAlpha:function(){return o},setClearAlpha:function(b){o=b,p(a,o)},render:_,addToRenderList:S,dispose:m}}function x0(e,t){let n=e.getParameter(e.MAX_VERTEX_ATTRIBS),i={},s=u(null),r=s,a=!1;function o(N,G,j,A,X){let Y=!1,z=d(N,A,j,G);if(r!==z)r=z,c(r.object);if(Y=f(N,A,j,X),Y)_(N,A,j,X);if(X!==null)t.update(X,e.ELEMENT_ARRAY_BUFFER);if(Y||a){if(a=!1,y(N,G,j,A),X!==null)e.bindBuffer(e.ELEMENT_ARRAY_BUFFER,t.get(X).buffer)}}function l(){return e.createVertexArray()}function c(N){return e.bindVertexArray(N)}function h(N){return e.deleteVertexArray(N)}function d(N,G,j,A){let X=A.wireframe===!0,Y=i[G.id];if(Y===void 0)Y={},i[G.id]=Y;let z=N.isInstancedMesh===!0?N.id:0,oe=Y[z];if(oe===void 0)oe={},Y[z]=oe;let W=oe[j.id];if(W===void 0)W={},oe[j.id]=W;let Z=W[X];if(Z===void 0)Z=u(l()),W[X]=Z;return Z}function u(N){let G=[],j=[],A=[];for(let X=0;X<n;X++)G[X]=0,j[X]=0,A[X]=0;return{geometry:null,program:null,wireframe:!1,newAttributes:G,enabledAttributes:j,attributeDivisors:A,object:N,attributes:{},index:null}}function f(N,G,j,A){let X=r.attributes,Y=G.attributes,z=0,oe=j.getAttributes();for(let W in oe)if(oe[W].location>=0){let se=X[W],Ee=Y[W];if(Ee===void 0){if(W==="instanceMatrix"&&N.instanceMatrix)Ee=N.instanceMatrix;if(W==="instanceColor"&&N.instanceColor)Ee=N.instanceColor}if(se===void 0)return!0;if(se.attribute!==Ee)return!0;if(Ee&&se.data!==Ee.data)return!0;z++}if(r.attributesNum!==z)return!0;if(r.index!==A)return!0;return!1}function _(N,G,j,A){let X={},Y=G.attributes,z=0,oe=j.getAttributes();for(let W in oe)if(oe[W].location>=0){let se=Y[W];if(se===void 0){if(W==="instanceMatrix"&&N.instanceMatrix)se=N.instanceMatrix;if(W==="instanceColor"&&N.instanceColor)se=N.instanceColor}let Ee={};if(Ee.attribute=se,se&&se.data)Ee.data=se.data;X[W]=Ee,z++}r.attributes=X,r.attributesNum=z,r.index=A}function S(){let N=r.newAttributes;for(let G=0,j=N.length;G<j;G++)N[G]=0}function p(N){m(N,0)}function m(N,G){let j=r.newAttributes,A=r.enabledAttributes,X=r.attributeDivisors;if(j[N]=1,A[N]===0)e.enableVertexAttribArray(N),A[N]=1;if(X[N]!==G)e.vertexAttribDivisor(N,G),X[N]=G}function b(){let N=r.newAttributes,G=r.enabledAttributes;for(let j=0,A=G.length;j<A;j++)if(G[j]!==N[j])e.disableVertexAttribArray(j),G[j]=0}function w(N,G,j,A,X,Y,z){if(z===!0)e.vertexAttribIPointer(N,G,j,X,Y);else e.vertexAttribPointer(N,G,j,A,X,Y)}function y(N,G,j,A){S();let X=A.attributes,Y=j.getAttributes(),z=G.defaultAttributeValues;for(let oe in Y){let W=Y[oe];if(W.location>=0){let Z=X[oe];if(Z===void 0){if(oe==="instanceMatrix"&&N.instanceMatrix)Z=N.instanceMatrix;if(oe==="instanceColor"&&N.instanceColor)Z=N.instanceColor}if(Z!==void 0){let se=Z.normalized,Ee=Z.itemSize,K=t.get(Z);if(K===void 0)continue;let{buffer:ie,type:Ce,bytesPerElement:Ue}=K,Fe=Ce===e.INT||Ce===e.UNSIGNED_INT||Z.gpuType===Do;if(Z.isInterleavedBufferAttribute){let Me=Z.data,ft=Me.isInterleavedBuffer===!0?Me.stride:Me.itemSize,at=Z.offset;if(Me.isInstancedInterleavedBuffer||Me.isInstancedBufferAttribute){for(let Xe=0;Xe<W.locationSize;Xe++)m(W.location+Xe,Me.meshPerAttribute);if(N.isInstancedMesh!==!0&&A._maxInstanceCount===void 0)A._maxInstanceCount=Me.meshPerAttribute*Me.count}else for(let Xe=0;Xe<W.locationSize;Xe++)p(W.location+Xe);e.bindBuffer(e.ARRAY_BUFFER,ie);for(let Xe=0;Xe<W.locationSize;Xe++)w(W.location+Xe,Ee/W.locationSize,Ce,se,ft*Ue,(at+Ee/W.locationSize*Xe)*Ue,Fe)}else{if(Z.isInstancedBufferAttribute){for(let Me=0;Me<W.locationSize;Me++)m(W.location+Me,Z.meshPerAttribute);if(N.isInstancedMesh!==!0&&A._maxInstanceCount===void 0)A._maxInstanceCount=Z.meshPerAttribute*Z.count}else for(let Me=0;Me<W.locationSize;Me++)p(W.location+Me);e.bindBuffer(e.ARRAY_BUFFER,ie);for(let Me=0;Me<W.locationSize;Me++)w(W.location+Me,Ee/W.locationSize,Ce,se,Ee*Ue,Ee/W.locationSize*Me*Ue,Fe)}}else if(z!==void 0){let se=z[oe];if(se!==void 0)switch(se.length){case 2:e.vertexAttrib2fv(W.location,se);break;case 3:e.vertexAttrib3fv(W.location,se);break;case 4:e.vertexAttrib4fv(W.location,se);break;default:e.vertexAttrib1fv(W.location,se)}}}}b()}function E(){I();for(let N in i){let G=i[N];for(let j in G){let A=G[j];for(let X in A){let Y=A[X];for(let z in Y)h(Y[z].object),delete Y[z];delete A[X]}}delete i[N]}}function R(N){if(i[N.id]===void 0)return;let G=i[N.id];for(let j in G){let A=G[j];for(let X in A){let Y=A[X];for(let z in Y)h(Y[z].object),delete Y[z];delete A[X]}}delete i[N.id]}function g(N){for(let G in i){let j=i[G];for(let A in j){let X=j[A];if(X[N.id]===void 0)continue;let Y=X[N.id];for(let z in Y)h(Y[z].object),delete Y[z];delete X[N.id]}}}function M(N){for(let G in i){let j=i[G],A=N.isInstancedMesh===!0?N.id:0,X=j[A];if(X===void 0)continue;for(let Y in X){let z=X[Y];for(let oe in z)h(z[oe].object),delete z[oe];delete X[Y]}if(delete j[A],Object.keys(j).length===0)delete i[G]}}function I(){if(B(),a=!0,r===s)return;r=s,c(r.object)}function B(){s.geometry=null,s.program=null,s.wireframe=!1}return{setup:o,reset:I,resetDefaultState:B,dispose:E,releaseStatesOfGeometry:R,releaseStatesOfObject:M,releaseStatesOfProgram:g,initAttributes:S,enableAttribute:p,disableUnusedAttributes:b}}function v0(e,t,n){let i;function s(l){i=l}function r(l,c){e.drawArrays(i,l,c),n.update(c,i,1)}function a(l,c,h){if(h===0)return;e.drawArraysInstanced(i,l,c,h),n.update(c,i,h)}function o(l,c,h){if(h===0)return;t.get("WEBGL_multi_draw").multiDrawArraysWEBGL(i,l,0,c,0,h);let u=0;for(let f=0;f<h;f++)u+=c[f];n.update(u,i,1)}this.setMode=s,this.render=r,this.renderInstances=a,this.renderMultiDraw=o}function y0(e,t,n,i){let s;function r(){if(s!==void 0)return s;if(t.has("EXT_texture_filter_anisotropic")===!0){let g=t.get("EXT_texture_filter_anisotropic");s=e.getParameter(g.MAX_TEXTURE_MAX_ANISOTROPY_EXT)}else s=0;return s}function a(g){if(g!==oi&&i.convert(g)!==e.getParameter(e.IMPLEMENTATION_COLOR_READ_FORMAT))return!1;return!0}function o(g){let M=g===Yn&&(t.has("EXT_color_buffer_half_float")||t.has("EXT_color_buffer_float"));if(g!==zn&&g!==ai&&!M&&i.convert(g)!==e.getParameter(e.IMPLEMENTATION_COLOR_READ_TYPE))return!1;return!0}function l(g){if(g==="highp"){if(e.getShaderPrecisionFormat(e.VERTEX_SHADER,e.HIGH_FLOAT).precision>0&&e.getShaderPrecisionFormat(e.FRAGMENT_SHADER,e.HIGH_FLOAT).precision>0)return"highp";g="mediump"}if(g==="mediump"){if(e.getShaderPrecisionFormat(e.VERTEX_SHADER,e.MEDIUM_FLOAT).precision>0&&e.getShaderPrecisionFormat(e.FRAGMENT_SHADER,e.MEDIUM_FLOAT).precision>0)return"mediump"}return"lowp"}let c=n.precision!==void 0?n.precision:"highp",h=l(c);if(h!==c)Je("WebGLRenderer:",c,"not supported, using",h,"instead."),c=h;let d=n.reversedDepthBuffer===!0&&t.has("EXT_clip_control"),u=n.logarithmicDepthBuffer===!0&&d===!1;if(n.reversedDepthBuffer===!0&&d===!1)Je("WebGLRenderer: Unable to use reversed depth buffer due to missing EXT_clip_control extension. Fallback to default depth buffer.");if(n.logarithmicDepthBuffer===!0&&d===!0)Je("WebGLRenderer: Logarithmic depth buffer is ignored when reversed depth buffer is enabled.");let f=e.getParameter(e.MAX_TEXTURE_IMAGE_UNITS),_=e.getParameter(e.MAX_VERTEX_TEXTURE_IMAGE_UNITS),S=e.getParameter(e.MAX_TEXTURE_SIZE),p=e.getParameter(e.MAX_CUBE_MAP_TEXTURE_SIZE),m=e.getParameter(e.MAX_VERTEX_ATTRIBS),b=e.getParameter(e.MAX_VERTEX_UNIFORM_VECTORS),w=e.getParameter(e.MAX_VARYING_VECTORS),y=e.getParameter(e.MAX_FRAGMENT_UNIFORM_VECTORS),E=e.getParameter(e.MAX_SAMPLES),R=e.getParameter(e.SAMPLES);return{isWebGL2:!0,getMaxAnisotropy:r,getMaxPrecision:l,textureFormatReadable:a,textureTypeReadable:o,precision:c,logarithmicDepthBuffer:u,reversedDepthBuffer:d,maxTextures:f,maxVertexTextures:_,maxTextureSize:S,maxCubemapSize:p,maxAttributes:m,maxVertexUniforms:b,maxVaryings:w,maxFragmentUniforms:y,maxSamples:E,samples:R}}function S0(e){let t=this,n=null,i=0,s=!1,r=!1,a=new Xn,o=new it,l={value:null,needsUpdate:!1};this.uniform=l,this.numPlanes=0,this.numIntersection=0,this.init=function(d,u){let f=d.length!==0||u||i!==0||s;return s=u,i=d.length,f},this.beginShadows=function(){r=!0,h(null)},this.endShadows=function(){r=!1},this.setGlobalState=function(d,u){n=h(d,u,0)},this.setState=function(d,u,f){let{clippingPlanes:_,clipIntersection:S,clipShadows:p}=d,m=e.get(d);if(!s||_===null||_.length===0||r&&!p)if(r)h(null);else c();else{let b=r?0:i,w=b*4,y=m.clippingState||null;l.value=y,y=h(_,u,w,f);for(let E=0;E!==w;++E)y[E]=n[E];m.clippingState=y,this.numIntersection=S?this.numPlanes:0,this.numPlanes+=b}};function c(){if(l.value!==n)l.value=n,l.needsUpdate=i>0;t.numPlanes=i,t.numIntersection=0}function h(d,u,f,_){let S=d!==null?d.length:0,p=null;if(S!==0){if(p=l.value,_!==!0||p===null){let m=f+S*4,b=u.matrixWorldInverse;if(o.getNormalMatrix(b),p===null||p.length<m)p=new Float32Array(m);for(let w=0,y=f;w!==S;++w,y+=4)a.copy(d[w]).applyMatrix4(b,o),a.normal.toArray(p,y),p[y+3]=a.constant}l.value=p,l.needsUpdate=!0}return t.numPlanes=S,t.numIntersection=0,p}}class Fa extends In{constructor(e=1,t={}){super(e,e,t);this.isWebGLCubeRenderTarget=!0;let n={width:e,height:e,depth:1},i=[n,n,n,n,n,n];this.texture=new va(i),this._setTextureOptions(t),this.texture.isRenderTargetTexture=!0}fromEquirectangularTexture(e,t){this.texture.type=t.type,this.texture.colorSpace=t.colorSpace,this.texture.generateMipmaps=t.generateMipmaps,this.texture.minFilter=t.minFilter,this.texture.magFilter=t.magFilter;let n={uniforms:{tEquirect:{value:null}},vertexShader:`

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
			`},i=new As(5,5,5),s=new nn({name:"CubemapFromEquirect",uniforms:Yi(n.uniforms),vertexShader:n.vertexShader,fragmentShader:n.fragmentShader,side:cn,blending:Gi});s.uniforms.tEquirect.value=t;let r=new Ut(i,s),a=t.minFilter;if(t.minFilter===vi)t.minFilter=Pn;return new xr(1,10,this).update(e,r),t.minFilter=a,r.geometry.dispose(),r.material.dispose(),this}clear(e,t=!0,n=!0,i=!0){let s=e.getRenderTarget();for(let r=0;r<6;r++)e.setRenderTarget(this,r),e.clear(t,n,i);e.setRenderTarget(s)}}var gu=256,M0=3,b0=20,zu=256,Gu=16,w0=3,T0=new C,E0=new Ve;class Ua{constructor(e){this._renderer=e,this._cubeSize=0,this._sourceTarget=null,this._cubeCamera=new xr(1,10,null),this._boxMesh=new Ut(new As(5,5,5),null),this._cubemapMaterial=null,this._equirectMaterial=null,this._blurMaterial=null,this._ggxMaterial=null,this._integrationMaterial=null}fromScene(e,t=0,n=0.1,i=100,s={}){let{size:r=256,position:a=T0}=s,o=this._renderer;this._setSize(r);let l=this._allocateTarget(),c=this._getSourceTarget(!0);if(t>0)c.texture.mipmapsAutoUpdate=!1;let{autoClear:h,autoClearColor:d,autoClearDepth:u,autoClearStencil:f}=o,_=e.background;if(o.autoClear=!0,o.autoClearColor=!0,o.autoClearDepth=!0,o.autoClearStencil=!0,_===null)e.background=o.getClearColor(E0);let S=new xr(n,i,c);if(S.position.copy(a),S.update(o,e),o.autoClear=h,o.autoClearColor=d,o.autoClearDepth=u,o.autoClearStencil=f,e.background=_,t>0)c.texture.mipmapsAutoUpdate=!0,this._blur(l,t);return this._applyPMREM(l),l}fromEquirectangular(e,t=null){return this._fromTexture(e,t)}fromCubemap(e,t=null){return this._fromTexture(e,t)}compileCubemapShader(){if(this._cubemapMaterial===null)this._cubemapMaterial=vu(),this._compileMaterial(this._cubemapMaterial)}compileEquirectangularShader(){if(this._equirectMaterial===null)this._equirectMaterial=xu(),this._compileMaterial(this._equirectMaterial)}dispose(){if(this._sourceTarget!==null)this._sourceTarget.dispose();if(this._cubemapMaterial!==null)this._cubemapMaterial.dispose();if(this._equirectMaterial!==null)this._equirectMaterial.dispose();if(this._blurMaterial!==null)this._blurMaterial.dispose();if(this._ggxMaterial!==null)this._ggxMaterial.dispose();if(this._integrationMaterial!==null)this._integrationMaterial.dispose();this._boxMesh.geometry.dispose()}static lodToRoughness(e,t){return t>0?1-Math.sqrt(1-e/t):0}_setSize(e){this._cubeSize=Math.max(gu,El(e))}_fromTexture(e,t){if(e.mapping===sr||e.mapping===Ss)this._setSize(e.image.length===0?gu:e.image[0].width||e.image[0].image.width);else this._setSize(e.image.width/4);let n=t||this._allocateTarget();return this._textureToCubemap(e),this._applyPMREM(n),n}_allocateTarget(){let e=this._cubeSize,t=_u(e,!1,!1),n=Math.log2(e)-M0;for(let i=0;i<=n;i++)t.texture.mipmaps.push({width:e>>i,height:e>>i});return t.texture.name="PMREM",t.texture.isPMREMTexture=!0,t}_getSourceTarget(e=!1){let t=this._cubeSize,n=this._sourceTarget;if(n===null||n.width!==t||e&&n.depthBuffer===!1){if(n!==null)n.dispose();this._sourceTarget=_u(t,!0,e)}return this._sourceTarget}_compileMaterial(e){this._boxMesh.material=e,this._renderer.compile(this._boxMesh,this._cubeCamera.children[0])}_renderCube(e,t,n){let i=this._boxMesh,s=this._cubeCamera;i.material=n,s.renderTarget=e,s.activeMipmapLevel=t;let r=e.width>>t;e.viewport.set(0,0,r,r),s.update(this._renderer,i),e.viewport.set(0,0,e.width,e.height)}_textureToCubemap(e){let t;if(e.mapping===sr||e.mapping===Ss){if(this._cubemapMaterial===null)this._cubemapMaterial=vu();t=this._cubemapMaterial,t.uniforms.flipEnvMap.value=e.isRenderTargetTexture===!1?-1:1}else{if(this._equirectMaterial===null)this._equirectMaterial=xu();t=this._equirectMaterial}t.uniforms.envMap.value=e,this._renderCube(this._getSourceTarget(),0,t)}_applyPMREM(e){if(this._ggxMaterial===null)this._ggxMaterial=A0(),this._integrationMaterial=R0();let t=this._cubeSize,n=e.texture.mipmaps.length-1,i=this._ggxMaterial.uniforms;i.envMap.value=this._sourceTarget.texture;let s=this._integrationMaterial.uniforms;s.envMap.value=this._sourceTarget.texture,s.sourceLod.value=Math.log2(t/Gu);for(let r=0;r<=n;r++){let a=Ua.lodToRoughness(r,n);if(r>n-w0)s.roughness.value=a,this._renderCube(e,r,this._integrationMaterial);else{let o=a>0?Math.log2(t)+0.5*Math.log2(6/(zu*Math.pow(a,4)))+0.5:0;i.roughness.value=a,i.lodBias.value=o,this._renderCube(e,r,this._ggxMaterial)}}}_blur(e,t){if(this._blurMaterial===null)this._blurMaterial=C0();let n=this._blurMaterial,i=n.uniforms,s=this._sourceTarget;i.sigma.value=Math.min(t,Math.PI)/Math.SQRT2,i.envMap.value=s.texture,this._renderCube(e,0,n),i.envMap.value=e.texture,this._renderCube(s,0,n)}}function _u(e,t,n){return new Fa(e,{minFilter:vi,generateMipmaps:t,type:Yn,colorSpace:_l,depthBuffer:n})}function Mr(e,t,n){return new nn({name:e,uniforms:t,vertexShader:ct.cube_vert,fragmentShader:n,side:cn,blending:Gi,depthTest:!1,depthWrite:!1})}function A0(){return Mr("PMREMGGXConvolution",{envMap:{value:null},roughness:{value:0},lodBias:{value:0}},`

		#define GGX_SAMPLES ${zu}u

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
	`)}function R0(){return Mr("PMREMGGXIntegration",{envMap:{value:null},roughness:{value:0},sourceLod:{value:0},sourceSize:{value:Gu}},`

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
	`)}function C0(){return Mr("PMREMSphericalGaussianBlur",{envMap:{value:null},sigma:{value:0}},`

		#define SAMPLES ${b0}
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
	`)}function xu(){return Mr("PMREMEquirectangularToCubemap",{envMap:{value:null}},`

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
	`)}function vu(){return Mr("PMREMCubemapToCubemap",{envMap:{value:null},flipEnvMap:{value:-1}},`

		varying vec3 vWorldDirection;

		uniform samplerCube envMap;
		uniform float flipEnvMap;

		void main() {

			gl_FragColor = vec4( textureCube( envMap, vec3( flipEnvMap * vWorldDirection.x, vWorldDirection.yz ) ).rgb, 1.0 );

		}
	`)}function P0(e){let t=new WeakMap,n=new WeakMap,i=null;function s(u,f=!1){if(u===null||u===void 0)return null;if(f)return a(u);return r(u)}function r(u){if(u&&u.isTexture){let f=u.mapping;if(f===sa||f===ra)if(t.has(u)){let _=t.get(u).texture;return o(_,u.mapping)}else{let _=u.image;if(_&&_.height>0){let S=new Fa(_.height);return S.fromEquirectangularTexture(e,u),t.set(u,S),u.addEventListener("dispose",c),o(S.texture,u.mapping)}else return null}}return u}function a(u){if(u&&u.isTexture&&u.isPMREMTexture!==!0){let f=u.mapping,_=f===sa||f===ra,S=f===sr||f===Ss;if(_||S){let p=n.get(u),m=p!==void 0?p.texture.pmremVersion:0;if(u.isRenderTargetTexture&&u.pmremVersion!==m){if(i===null)i=new Ua(e);return p=_?i.fromEquirectangular(u,p):i.fromCubemap(u,p),p.texture.pmremVersion=u.pmremVersion,n.set(u,p),p.texture}else if(p!==void 0)return p.texture;else{let b=u.image;if(_&&b&&b.height>0||S&&b&&l(b)){if(i===null)i=new Ua(e);return p=_?i.fromEquirectangular(u):i.fromCubemap(u),p.texture.pmremVersion=u.pmremVersion,n.set(u,p),u.addEventListener("dispose",h),p.texture}else return null}}}return u}function o(u,f){if(f===sa)u.mapping=sr;else if(f===ra)u.mapping=Ss;return u}function l(u){let f=0,_=6;for(let S=0;S<_;S++)if(u[S]!==void 0)f++;return f===_}function c(u){let f=u.target;f.removeEventListener("dispose",c);let _=t.get(f);if(_!==void 0)t.delete(f),_.dispose()}function h(u){let f=u.target;f.removeEventListener("dispose",h);let _=n.get(f);if(_!==void 0)n.delete(f),_.dispose()}function d(){if(t=new WeakMap,n=new WeakMap,i!==null)i.dispose(),i=null}return{get:s,dispose:d}}function I0(e){let t={};function n(i){if(t[i]!==void 0)return t[i];let s=e.getExtension(i);return t[i]=s,s}return{has:function(i){return n(i)!==null},init:function(){n("EXT_color_buffer_float"),n("WEBGL_clip_cull_distance"),n("OES_texture_float_linear"),n("EXT_color_buffer_half_float"),n("WEBGL_multisampled_render_to_texture"),n("WEBGL_render_shared_exponent")},get:function(i){let s=n(i);if(s===null)Oi("WebGLRenderer: "+i+" extension not supported.");return s}}}function L0(e,t,n,i){let s={},r=new WeakMap,a=new FinalizationRegistry((_)=>delete s[_]);function o(_){l(_.target)}function l(_){if(_.index!==null)t.remove(_.index);for(let p in _.attributes)t.remove(_.attributes[p]);_.removeEventListener("dispose",o),delete s[_.id],a.unregister(_);let S=r.get(_);if(S)t.remove(S),r.delete(_);if(i.releaseStatesOfGeometry(_),_.isInstancedBufferGeometry===!0)delete _._maxInstanceCount;n.memory.geometries--}function c(_,S){if(s[S.id]!==void 0)return S;return S.addEventListener("dispose",o),s[S.id]=new WeakRef(S),a.register(S,S.id,S),n.memory.geometries++,S}function h(_){let S=_.attributes;for(let p in S)t.update(S[p],e.ARRAY_BUFFER)}function d(_){let S=_.index,p=_.attributes.position,m=0;if(p===void 0)return;let b=S!==null?S.array.length:p.array.length/3-1,y=new(p.count>=65535?_a:ga)(Math.ceil(b/3)*6,1),E=y.array;if(S!==null){let g=S.array;m=S.version;for(let M=0,I=0;M<b;M+=3){let B=g[M+0],N=g[M+1],G=g[M+2];E[I++]=B,E[I++]=N,E[I++]=N,E[I++]=G,E[I++]=G,E[I++]=B}}else{m=p.version;for(let g=0,M=0;g<b;g+=3){let I=g+0,B=g+1,N=g+2;E[M++]=I,E[M++]=B,E[M++]=B,E[M++]=N,E[M++]=N,E[M++]=I}}y.version=m;let R=r.get(_);if(R)t.remove(R);r.set(_,y)}function u(_){let S=r.get(_);if(S){let p=_.index;if(p!==null){if(S.version<p.version)d(_)}}else d(_);return r.get(_)}function f(){for(let _ in s){let S=s[_].deref();if(S!==void 0)l(S)}}return{get:c,update:h,getWireframeAttribute:u,dispose:f}}function N0(e,t,n){let i;function s(d){i=d}let r,a;function o(d){r=d.type,a=d.bytesPerElement}function l(d,u){e.drawElements(i,u,r,d*a),n.update(u,i,1)}function c(d,u,f){if(f===0)return;e.drawElementsInstanced(i,u,r,d*a,f),n.update(u,i,f)}function h(d,u,f){if(f===0)return;t.get("WEBGL_multi_draw").multiDrawElementsWEBGL(i,u,0,r,d,0,f);let S=0;for(let p=0;p<f;p++)S+=u[p];n.update(S,i,1)}this.setMode=s,this.setIndex=o,this.render=l,this.renderInstances=c,this.renderMultiDraw=h}function D0(e){let t={geometries:0,textures:0},n={frame:0,calls:0,triangles:0,points:0,lines:0};function i(r,a,o){switch(n.calls++,a){case e.TRIANGLES:n.triangles+=o*(r/3);break;case e.LINES:n.lines+=o*(r/2);break;case e.LINE_STRIP:n.lines+=o*(r-1);break;case e.LINE_LOOP:n.lines+=o*r;break;case e.POINTS:n.points+=o*r;break;default:Ke("WebGLInfo: Unknown draw mode:",a);break}}function s(){n.calls=0,n.triangles=0,n.points=0,n.lines=0}return{memory:t,render:n,programs:null,autoReset:!0,reset:s,update:i}}function U0(e,t,n){let i=new WeakMap,s=new Ht;function r(a,o,l){let c=a.morphTargetInfluences,h=o.morphAttributes.position||o.morphAttributes.normal||o.morphAttributes.color,d=h!==void 0?h.length:0,u=i.get(o);if(u===void 0||u.count!==d){let I=function(){g.dispose(),i.delete(o),o.removeEventListener("dispose",I)};if(u!==void 0)u.texture.dispose();let f=o.morphAttributes.position!==void 0,_=o.morphAttributes.normal!==void 0,S=o.morphAttributes.color!==void 0,p=o.morphAttributes.position||[],m=o.morphAttributes.normal||[],b=o.morphAttributes.color||[],w=0;if(f===!0)w=1;if(_===!0)w=2;if(S===!0)w=3;let y=o.attributes.position.count*w,E=1;if(y>t.maxTextureSize)E=Math.ceil(y/t.maxTextureSize),y=t.maxTextureSize;let R=new Float32Array(y*E*4*d),g=new pa(R,y,E,d);g.type=ai,g.needsUpdate=!0;let M=w*4;for(let B=0;B<d;B++){let N=p[B],G=m[B],j=b[B],A=y*E*4*B;for(let X=0;X<N.count;X++){let Y=X*M;if(f===!0)s.fromBufferAttribute(N,X),R[A+Y+0]=s.x,R[A+Y+1]=s.y,R[A+Y+2]=s.z,R[A+Y+3]=0;if(_===!0)s.fromBufferAttribute(G,X),R[A+Y+4]=s.x,R[A+Y+5]=s.y,R[A+Y+6]=s.z,R[A+Y+7]=0;if(S===!0)s.fromBufferAttribute(j,X),R[A+Y+8]=s.x,R[A+Y+9]=s.y,R[A+Y+10]=s.z,R[A+Y+11]=j.itemSize===4?s.w:1}}u={count:d,texture:g,size:new ve(y,E)},i.set(o,u),o.addEventListener("dispose",I)}if(a.isInstancedMesh===!0&&a.morphTexture!==null)l.getUniforms().setValue(e,"morphTexture",a.morphTexture,n);else{let f=0;for(let S=0;S<c.length;S++)f+=c[S];let _=o.morphTargetsRelative?1:1-f;l.getUniforms().setValue(e,"morphTargetBaseInfluence",_),l.getUniforms().setValue(e,"morphTargetInfluences",c)}l.getUniforms().setValue(e,"morphTargetsTexture",u.texture,n),l.getUniforms().setValue(e,"morphTargetsTextureSize",u.size)}return{update:r}}function F0(e,t,n,i,s){let r=new WeakMap;function a(c){let h=s.render.frame,d=c.geometry,u=t.get(c,d);if(r.get(u)!==h)t.update(u),r.set(u,h);if(c.isInstancedMesh){if(c.hasEventListener("dispose",l)===!1)c.addEventListener("dispose",l);if(r.get(c)!==h){if(n.update(c.instanceMatrix,e.ARRAY_BUFFER),c.instanceColor!==null)n.update(c.instanceColor,e.ARRAY_BUFFER);r.set(c,h)}}if(c.isSkinnedMesh){let f=c.skeleton;if(r.get(f)!==h)f.update(),r.set(f,h)}return u}function o(){r=new WeakMap}function l(c){let h=c.target;if(h.removeEventListener("dispose",l),i.releaseStatesOfObject(h),n.remove(h.instanceMatrix),h.instanceColor!==null)n.remove(h.instanceColor)}return{update:a,dispose:o}}var O0={[Ao]:"LINEAR_TONE_MAPPING",[Ro]:"REINHARD_TONE_MAPPING",[Co]:"CINEON_TONE_MAPPING",[Po]:"ACES_FILMIC_TONE_MAPPING",[Lo]:"AGX_TONE_MAPPING",[No]:"NEUTRAL_TONE_MAPPING",[Io]:"CUSTOM_TONE_MAPPING"};function B0(e,t,n,i,s,r){let a=new In(t,n,{type:e,depthBuffer:s,stencilBuffer:r,samples:i?4:0,storeMultisampledDepthBuffer:!1,storeMultisampledStencilBuffer:!1,resolveDepthBuffer:!1,resolveStencilBuffer:!1}),o=null,l=null,c=null,h=new tn;h.setAttribute("position",new Dt([-1,3,0,-1,-1,0,3,-1,0],3)),h.setAttribute("uv",new Dt([0,2,0,0,2,0],2));let d=new zl({uniforms:{tDiffuse:{value:null}},vertexShader:`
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
			}`,depthTest:!1,depthWrite:!1}),u=new Ut(h,d),f=new Pa(-1,1,1,-1,0,1),_=null,S=null,p=!1,m,b=null,w=[],y=!1;this.setSize=function(E,R){if(a.setSize(E,R),o!==null)o.setSize(E,R);if(l!==null)l.setSize(E,R);for(let g=0;g<w.length;g++){let M=w[g];if(M.setSize)M.setSize(E,R)}},this.setEffects=function(E){w=E,y=w.length>0&&w[0].isRenderPass===!0;let{width:R,height:g}=a;if(w.length>0&&o===null)o=new In(R,g,{type:Yn,depthBuffer:!1,stencilBuffer:!1}),l=new In(R,g,{type:Yn,depthBuffer:!1,stencilBuffer:!1});let M=s===!0&&w.some((I)=>I.needsDepthTexture===!0);if(M!==(a.depthTexture!==null)){if(M===!0&&c===null){if(c=new bi(R,g),r===!0)c.format=Si,c.type=ki}a.dispose(),a.depthTexture=M?c:null,a.resolveDepthBuffer=M,a.storeMultisampledDepthBuffer=M}for(let I=0;I<w.length;I++){let B=w[I];if(B.setSize)B.setSize(R,g);if(M&&B.needsDepthTexture===!0&&B.setDepthTexture)B.setDepthTexture(c)}},this.begin=function(E,R){if(p)return!1;if(E.toneMapping===Zn&&w.length===0)return!1;if(b=R,R!==null){let{width:g,height:M}=R;if(a.width!==g||a.height!==M)this.setSize(g,M)}if(y===!1)E.setRenderTarget(a);return m=E.toneMapping,E.toneMapping=Zn,!0},this.hasRenderPass=function(){return y},this.end=function(E,R){E.toneMapping=m,p=!0;let g=a,M=o;for(let I=0;I<w.length;I++){let B=w[I];if(B.enabled===!1)continue;if(B.render(E,M,g,R),B.needsSwap!==!1)g=M,M=M===o?l:o}if(_!==E.outputColorSpace||S!==E.toneMapping){if(_=E.outputColorSpace,S=E.toneMapping,d.defines={},mt.getTransfer(_)===At)d.defines.SRGB_TRANSFER="";let I=O0[S];if(I)d.defines[I]="";d.needsUpdate=!0}d.uniforms.tDiffuse.value=g.texture,E.setRenderTarget(b),E.render(u,f),b=null,p=!1},this.isCompositing=function(){return p},this.dispose=function(){if(a.dispose(),o!==null)o.dispose();if(l!==null)l.dispose();h.dispose(),d.dispose()}}var ku=new Jt,Hu=new bi(1,1),Wu=new ya(1),Vu=new pa,Xu=new Pl,qu=new va,yu=[],Su=[],Mu=new Float32Array(16),bu=new Float32Array(9),wu=new Float32Array(4);function Ls(e,t,n){let i=e[0];if(i<=0||i>0)return e;let s=t*n,r=yu[s];if(r===void 0)r=new Float32Array(s),yu[s]=r;if(t!==0){i.toArray(r,0);for(let a=1,o=0;a!==t;++a)o+=n,e[a].toArray(r,o)}return r}function $t(e,t){if(e.length!==t.length)return!1;for(let n=0,i=e.length;n<i;n++)if(e[n]!==t[n])return!1;return!0}function Kt(e,t){for(let n=0,i=t.length;n<i;n++)e[n]=t[n]}function Oa(e,t){let n=Su[t];if(n===void 0)n=new Int32Array(t),Su[t]=n;for(let i=0;i!==t;++i)n[i]=e.allocateTextureUnit();return n}function z0(e,t){let n=this.cache;if(n[0]===t)return;e.uniform1f(this.addr,t),n[0]=t}function G0(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y)e.uniform2f(this.addr,t.x,t.y),n[0]=t.x,n[1]=t.y}else{if($t(n,t))return;e.uniform2fv(this.addr,t),Kt(n,t)}}function k0(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y||n[2]!==t.z)e.uniform3f(this.addr,t.x,t.y,t.z),n[0]=t.x,n[1]=t.y,n[2]=t.z}else if(t.r!==void 0){if(n[0]!==t.r||n[1]!==t.g||n[2]!==t.b)e.uniform3f(this.addr,t.r,t.g,t.b),n[0]=t.r,n[1]=t.g,n[2]=t.b}else{if($t(n,t))return;e.uniform3fv(this.addr,t),Kt(n,t)}}function H0(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y||n[2]!==t.z||n[3]!==t.w)e.uniform4f(this.addr,t.x,t.y,t.z,t.w),n[0]=t.x,n[1]=t.y,n[2]=t.z,n[3]=t.w}else{if($t(n,t))return;e.uniform4fv(this.addr,t),Kt(n,t)}}function W0(e,t){let n=this.cache,i=t.elements;if(i===void 0){if($t(n,t))return;e.uniformMatrix2fv(this.addr,!1,t),Kt(n,t)}else{if($t(n,i))return;wu.set(i),e.uniformMatrix2fv(this.addr,!1,wu),Kt(n,i)}}function V0(e,t){let n=this.cache,i=t.elements;if(i===void 0){if($t(n,t))return;e.uniformMatrix3fv(this.addr,!1,t),Kt(n,t)}else{if($t(n,i))return;bu.set(i),e.uniformMatrix3fv(this.addr,!1,bu),Kt(n,i)}}function X0(e,t){let n=this.cache,i=t.elements;if(i===void 0){if($t(n,t))return;e.uniformMatrix4fv(this.addr,!1,t),Kt(n,t)}else{if($t(n,i))return;Mu.set(i),e.uniformMatrix4fv(this.addr,!1,Mu),Kt(n,i)}}function q0(e,t){let n=this.cache;if(n[0]===t)return;e.uniform1i(this.addr,t),n[0]=t}function Z0(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y)e.uniform2i(this.addr,t.x,t.y),n[0]=t.x,n[1]=t.y}else{if($t(n,t))return;e.uniform2iv(this.addr,t),Kt(n,t)}}function Y0(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y||n[2]!==t.z)e.uniform3i(this.addr,t.x,t.y,t.z),n[0]=t.x,n[1]=t.y,n[2]=t.z}else{if($t(n,t))return;e.uniform3iv(this.addr,t),Kt(n,t)}}function J0(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y||n[2]!==t.z||n[3]!==t.w)e.uniform4i(this.addr,t.x,t.y,t.z,t.w),n[0]=t.x,n[1]=t.y,n[2]=t.z,n[3]=t.w}else{if($t(n,t))return;e.uniform4iv(this.addr,t),Kt(n,t)}}function $0(e,t){let n=this.cache;if(n[0]===t)return;e.uniform1ui(this.addr,t),n[0]=t}function K0(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y)e.uniform2ui(this.addr,t.x,t.y),n[0]=t.x,n[1]=t.y}else{if($t(n,t))return;e.uniform2uiv(this.addr,t),Kt(n,t)}}function Q0(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y||n[2]!==t.z)e.uniform3ui(this.addr,t.x,t.y,t.z),n[0]=t.x,n[1]=t.y,n[2]=t.z}else{if($t(n,t))return;e.uniform3uiv(this.addr,t),Kt(n,t)}}function j0(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y||n[2]!==t.z||n[3]!==t.w)e.uniform4ui(this.addr,t.x,t.y,t.z,t.w),n[0]=t.x,n[1]=t.y,n[2]=t.z,n[3]=t.w}else{if($t(n,t))return;e.uniform4uiv(this.addr,t),Kt(n,t)}}function Ba(e){if(e.version===0)e.compareFunction=Sl,e.needsUpdate=!0;return e}function eg(e,t,n){let i=this.cache,s=n.allocateTextureUnit();if(i[0]!==s)e.uniform1i(this.addr,s),i[0]=s;let r;if(this.type===e.SAMPLER_2D_SHADOW)r=Ba(Hu);else r=ku;n.setTexture2D(t||r,s)}function tg(e,t,n){let i=this.cache,s=n.allocateTextureUnit();if(i[0]!==s)e.uniform1i(this.addr,s),i[0]=s;n.setTexture3D(t||Xu,s)}function ng(e,t,n){let i=this.cache,s=n.allocateTextureUnit();if(i[0]!==s)e.uniform1i(this.addr,s),i[0]=s;let r;if(this.type===e.SAMPLER_CUBE_SHADOW)r=Ba(Wu);else r=qu;n.setTextureCube(t||r,s)}function ig(e,t,n){let i=this.cache,s=n.allocateTextureUnit();if(i[0]!==s)e.uniform1i(this.addr,s),i[0]=s;n.setTexture2DArray(t||Vu,s)}function sg(e){switch(e){case 5126:return z0;case 35664:return G0;case 35665:return k0;case 35666:return H0;case 35674:return W0;case 35675:return V0;case 35676:return X0;case 5124:case 35670:return q0;case 35667:case 35671:return Z0;case 35668:case 35672:return Y0;case 35669:case 35673:return J0;case 5125:return $0;case 36294:return K0;case 36295:return Q0;case 36296:return j0;case 35678:case 36198:case 36298:case 36306:case 35682:return eg;case 35679:case 36299:case 36307:return tg;case 35680:case 36300:case 36308:case 36293:return ng;case 36289:case 36303:case 36311:case 36292:return ig}}function rg(e,t){e.uniform1fv(this.addr,t)}function ag(e,t){let n=Ls(t,this.size,2);e.uniform2fv(this.addr,n)}function og(e,t){let n=Ls(t,this.size,3);e.uniform3fv(this.addr,n)}function lg(e,t){let n=Ls(t,this.size,4);e.uniform4fv(this.addr,n)}function cg(e,t){let n=Ls(t,this.size,4);e.uniformMatrix2fv(this.addr,!1,n)}function hg(e,t){let n=Ls(t,this.size,9);e.uniformMatrix3fv(this.addr,!1,n)}function ug(e,t){let n=Ls(t,this.size,16);e.uniformMatrix4fv(this.addr,!1,n)}function dg(e,t){e.uniform1iv(this.addr,t)}function fg(e,t){e.uniform2iv(this.addr,t)}function pg(e,t){e.uniform3iv(this.addr,t)}function mg(e,t){e.uniform4iv(this.addr,t)}function gg(e,t){e.uniform1uiv(this.addr,t)}function _g(e,t){e.uniform2uiv(this.addr,t)}function xg(e,t){e.uniform3uiv(this.addr,t)}function vg(e,t){e.uniform4uiv(this.addr,t)}function yg(e,t,n){let i=this.cache,s=t.length,r=Oa(n,s);if(!$t(i,r))e.uniform1iv(this.addr,r),Kt(i,r);let a;if(this.type===e.SAMPLER_2D_SHADOW)a=Ba(Hu);else a=ku;for(let o=0;o!==s;++o)n.setTexture2D(t[o]||a,r[o])}function Sg(e,t,n){let i=this.cache,s=t.length,r=Oa(n,s);if(!$t(i,r))e.uniform1iv(this.addr,r),Kt(i,r);for(let a=0;a!==s;++a)n.setTexture3D(t[a]||Xu,r[a])}function Mg(e,t,n){let i=this.cache,s=t.length,r=Oa(n,s);if(!$t(i,r))e.uniform1iv(this.addr,r),Kt(i,r);let a;if(this.type===e.SAMPLER_CUBE_SHADOW)a=Ba(Wu);else a=qu;for(let o=0;o!==s;++o)n.setTextureCube(t[o]||a,r[o])}function bg(e,t,n){let i=this.cache,s=t.length,r=Oa(n,s);if(!$t(i,r))e.uniform1iv(this.addr,r),Kt(i,r);for(let a=0;a!==s;++a)n.setTexture2DArray(t[a]||Vu,r[a])}function wg(e){switch(e){case 5126:return rg;case 35664:return ag;case 35665:return og;case 35666:return lg;case 35674:return cg;case 35675:return hg;case 35676:return ug;case 5124:case 35670:return dg;case 35667:case 35671:return fg;case 35668:case 35672:return pg;case 35669:case 35673:return mg;case 5125:return gg;case 36294:return _g;case 36295:return xg;case 36296:return vg;case 35678:case 36198:case 36298:case 36306:case 35682:return yg;case 35679:case 36299:case 36307:return Sg;case 35680:case 36300:case 36308:case 36293:return Mg;case 36289:case 36303:case 36311:case 36292:return bg}}class Zu{constructor(e,t,n){this.id=e,this.addr=n,this.cache=[],this.type=t.type,this.setValue=sg(t.type)}}class Yu{constructor(e,t,n){this.id=e,this.addr=n,this.cache=[],this.type=t.type,this.size=t.size,this.setValue=wg(t.type)}}class Ju{constructor(e){this.id=e,this.seq=[],this.map={}}setValue(e,t,n){let i=this.seq;for(let s=0,r=i.length;s!==r;++s){let a=i[s];a.setValue(e,t[a.id],n)}}}var nc=/(\w+)(\])?(\[|\.)?/g;function Tu(e,t){e.seq.push(t),e.map[t.id]=t}function Tg(e,t,n){let i=e.name,s=i.length;nc.lastIndex=0;while(!0){let r=nc.exec(i),a=nc.lastIndex,o=r[1],l=r[2]==="]",c=r[3];if(l)o=o|0;if(c===void 0||c==="["&&a+2===s){Tu(n,c===void 0?new Zu(o,e,t):new Yu(o,e,t));break}else{let d=n.map[o];if(d===void 0)d=new Ju(o),Tu(n,d);n=d}}}class Sr{constructor(e,t){this.seq=[],this.map={};let n=e.getProgramParameter(t,e.ACTIVE_UNIFORMS);for(let r=0;r<n;++r){let a=e.getActiveUniform(t,r),o=e.getUniformLocation(t,a.name);Tg(a,o,this)}let i=[],s=[];for(let r of this.seq)if(r.type===e.SAMPLER_2D_SHADOW||r.type===e.SAMPLER_CUBE_SHADOW||r.type===e.SAMPLER_2D_ARRAY_SHADOW)i.push(r);else s.push(r);if(i.length>0)this.seq=i.concat(s)}setValue(e,t,n,i){let s=this.map[t];if(s!==void 0)s.setValue(e,n,i)}setOptional(e,t,n){let i=t[n];if(i!==void 0)this.setValue(e,n,i)}static upload(e,t,n,i){for(let s=0,r=t.length;s!==r;++s){let a=t[s],o=n[a.id];if(o.needsUpdate!==!1)a.setValue(e,o.value,i)}}static seqWithValue(e,t){let n=[];for(let i=0,s=e.length;i!==s;++i){let r=e[i];if(r.id in t)n.push(r)}return n}}function Eu(e,t,n){let i=e.createShader(t);return e.shaderSource(i,n),e.compileShader(i),i}var Eg=37297,Ag=0;function Rg(e,t){let n=e.split(`
`),i=[],s=Math.max(t-6,0),r=Math.min(t+6,n.length);for(let a=s;a<r;a++){let o=a+1;i.push(`${o===t?">":" "} ${o}: ${n[a]}`)}return i.join(`
`)}var Au=new it;function Cg(e){mt._getMatrix(Au,mt.workingColorSpace,e);let t=`mat3( ${Au.elements.map((n)=>n.toFixed(4))} )`;switch(mt.getTransfer(e)){case xl:return[t,"LinearTransferOETF"];case At:return[t,"sRGBTransferOETF"];default:return Je("WebGLProgram: Unsupported color space: ",e),[t,"LinearTransferOETF"]}}function Ru(e,t,n){let i=e.getShaderParameter(t,e.COMPILE_STATUS),r=(e.getShaderInfoLog(t)||"").trim();if(i&&r==="")return"";let a=/ERROR: 0:(\d+)/.exec(r);if(a){let o=parseInt(a[1]);return n.toUpperCase()+`

`+r+`

`+Rg(e.getShaderSource(t),o)}else return r}function Pg(e,t){let n=Cg(t);return[`vec4 ${e}( vec4 value ) {`,`	return ${n[1]}( vec4( ${n[0]} * value.rgb, value.a ) );`,"}"].join(`
`)}var Ig={[Ao]:"Linear",[Ro]:"Reinhard",[Co]:"Cineon",[Po]:"ACESFilmic",[Lo]:"AgX",[No]:"Neutral",[Io]:"Custom"};function Lg(e,t){let n=Ig[t];if(n===void 0)return Je("WebGLProgram: Unsupported toneMapping:",t),"vec3 "+e+"( vec3 color ) { return LinearToneMapping( color ); }";return"vec3 "+e+"( vec3 color ) { return "+n+"ToneMapping( color ); }"}var Da=new C;function Ng(){mt.getLuminanceCoefficients(Da);let e=Da.x.toFixed(4),t=Da.y.toFixed(4),n=Da.z.toFixed(4);return["float luminance( const in vec3 rgb ) {",`	const vec3 weights = vec3( ${e}, ${t}, ${n} );`,"\treturn dot( weights, rgb );","}"].join(`
`)}function Dg(e){return[e.extensionClipCullDistance?"#extension GL_ANGLE_clip_cull_distance : require":"",e.extensionMultiDraw?"#extension GL_ANGLE_multi_draw : require":""].filter(yr).join(`
`)}function Ug(e){let t=[];for(let n in e){let i=e[n];if(i===!1)continue;t.push("#define "+n+" "+i)}return t.join(`
`)}function Fg(e,t){let n={},i=e.getProgramParameter(t,e.ACTIVE_ATTRIBUTES);for(let s=0;s<i;s++){let r=e.getActiveAttrib(t,s),a=r.name,o=1;if(r.type===e.FLOAT_MAT2)o=2;if(r.type===e.FLOAT_MAT3)o=3;if(r.type===e.FLOAT_MAT4)o=4;n[a]={type:r.type,location:e.getAttribLocation(t,a),locationSize:o}}return n}function yr(e){return e!==""}function Cu(e,t){let n=t.numSpotLightShadows+t.numSpotLightMaps-t.numSpotLightShadowsWithMaps;return e.replace(/NUM_SUN_LIGHTS/g,t.numSunLights).replace(/NUM_DIR_LIGHTS/g,t.numDirLights).replace(/NUM_SPOT_LIGHTS/g,t.numSpotLights).replace(/NUM_SPOT_LIGHT_MAPS/g,t.numSpotLightMaps).replace(/NUM_SPOT_LIGHT_COORDS/g,n).replace(/NUM_RECT_AREA_LIGHTS/g,t.numRectAreaLights).replace(/NUM_POINT_LIGHTS/g,t.numPointLights).replace(/NUM_HEMI_LIGHTS/g,t.numHemiLights).replace(/NUM_SUN_LIGHT_SHADOWS/g,t.numSunLightShadows).replace(/NUM_DIR_LIGHT_SHADOWS/g,t.numDirLightShadows).replace(/NUM_SPOT_LIGHT_SHADOWS_WITH_MAPS/g,t.numSpotLightShadowsWithMaps).replace(/NUM_SPOT_LIGHT_SHADOWS/g,t.numSpotLightShadows).replace(/NUM_POINT_LIGHT_SHADOWS/g,t.numPointLightShadows).replace(/NUM_LIGHT_PROBE_GRIDS/g,t.numLightProbeGrids)}function Pu(e,t){return e.replace(/NUM_CLIPPING_PLANES/g,t.numClippingPlanes).replace(/UNION_CLIPPING_PLANES/g,t.numClippingPlanes-t.numClipIntersection)}var Og=/^[ \t]*#include +<([\w\d./]+)>/gm;function sc(e){return e.replace(Og,Bg)}function Bg(e,t){let n=ct[t];if(n===void 0)throw Error("THREE.WebGLProgram: Can not resolve #include <"+t+">");return sc(n)}var zg=/#pragma unroll_loop_start\s+for\s*\(\s*int\s+i\s*=\s*(\d+)\s*;\s*i\s*<\s*(\d+)\s*;\s*i\s*\+\+\s*\)\s*{([\s\S]+?)}\s+#pragma unroll_loop_end/g;function Iu(e){return e.replace(zg,Gg)}function Gg(e,t,n,i){let s="";for(let r=parseInt(t);r<parseInt(n);r++)s+=i.replace(/\[\s*i\s*\]/g,"[ "+r+" ]").replace(/UNROLLED_LOOP_INDEX/g,r);return s}function Lu(e){let t=`precision ${e.precision} float;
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
	`;if(e.precision==="highp")t+=`
#define HIGH_PRECISION`;else if(e.precision==="mediump")t+=`
#define MEDIUM_PRECISION`;else if(e.precision==="lowp")t+=`
#define LOW_PRECISION`;return t}var kg={[ir]:"SHADOWMAP_TYPE_PCF",[vs]:"SHADOWMAP_TYPE_VSM"};function Hg(e){return kg[e.shadowMapType]||"SHADOWMAP_TYPE_BASIC"}var Wg={[Ss]:"ENVMAP_MODE_REFRACTION"};function Vg(e){if(e.envMap===!1)return"ENVMAP_MODE_REFLECTION";return Wg[e.envMapMode]||"ENVMAP_MODE_REFLECTION"}var Xg={[Lh]:"ENVMAP_BLENDING_MULTIPLY",[Nh]:"ENVMAP_BLENDING_MIX",[Dh]:"ENVMAP_BLENDING_ADD"};function qg(e){if(e.envMap===!1)return"ENVMAP_BLENDING_NONE";return Xg[e.combine]||"ENVMAP_BLENDING_NONE"}function Zg(e,t,n,i){let s=e.getContext(),{defines:r,vertexShader:a,fragmentShader:o}=n,l=Hg(n),c=n.envMapPMREM===!0?"ENVMAP_TYPE_PMREM":"ENVMAP_TYPE_CUBE",h=Vg(n),d=qg(n),u=Dg(n),f=Ug(r),_=s.createProgram(),S,p,m=n.glslVersion?"#version "+n.glslVersion+`
`:"";if(n.isRawShaderMaterial){if(S=["#define SHADER_TYPE "+n.shaderType,"#define SHADER_NAME "+n.shaderName,f].filter(yr).join(`
`),S.length>0)S+=`
`;if(p=["#define SHADER_TYPE "+n.shaderType,"#define SHADER_NAME "+n.shaderName,f].filter(yr).join(`
`),p.length>0)p+=`
`}else S=[Lu(n),"#define SHADER_TYPE "+n.shaderType,"#define SHADER_NAME "+n.shaderName,f,n.extensionClipCullDistance?"#define USE_CLIP_DISTANCE":"",n.batching?"#define USE_BATCHING":"",n.batchingColor?"#define USE_BATCHING_COLOR":"",n.instancing?"#define USE_INSTANCING":"",n.instancingColor?"#define USE_INSTANCING_COLOR":"",n.instancingMorph?"#define USE_INSTANCING_MORPH":"",n.useFog&&n.fog?"#define USE_FOG":"",n.useFog&&n.fogExp2?"#define FOG_EXP2":"",n.map?"#define USE_MAP":"",n.envMap?"#define USE_ENVMAP":"",n.envMap?"#define "+h:"",n.lightMap?"#define USE_LIGHTMAP":"",n.aoMap?"#define USE_AOMAP":"",n.bumpMap?"#define USE_BUMPMAP":"",n.normalMap?"#define USE_NORMALMAP":"",n.normalMapObjectSpace?"#define USE_NORMALMAP_OBJECTSPACE":"",n.normalMapTangentSpace?"#define USE_NORMALMAP_TANGENTSPACE":"",n.displacementMap?"#define USE_DISPLACEMENTMAP":"",n.emissiveMap?"#define USE_EMISSIVEMAP":"",n.anisotropy?"#define USE_ANISOTROPY":"",n.anisotropyMap?"#define USE_ANISOTROPYMAP":"",n.clearcoatMap?"#define USE_CLEARCOATMAP":"",n.clearcoatRoughnessMap?"#define USE_CLEARCOAT_ROUGHNESSMAP":"",n.clearcoatNormalMap?"#define USE_CLEARCOAT_NORMALMAP":"",n.diffuseRoughnessMap?"#define USE_DIFFUSE_ROUGHNESSMAP":"",n.iridescenceMap?"#define USE_IRIDESCENCEMAP":"",n.iridescenceThicknessMap?"#define USE_IRIDESCENCE_THICKNESSMAP":"",n.specularMap?"#define USE_SPECULARMAP":"",n.specularColorMap?"#define USE_SPECULAR_COLORMAP":"",n.specularIntensityMap?"#define USE_SPECULAR_INTENSITYMAP":"",n.roughnessMap?"#define USE_ROUGHNESSMAP":"",n.metalnessMap?"#define USE_METALNESSMAP":"",n.alphaMap?"#define USE_ALPHAMAP":"",n.alphaHash?"#define USE_ALPHAHASH":"",n.transmission?"#define USE_TRANSMISSION":"",n.transmissionMap?"#define USE_TRANSMISSIONMAP":"",n.thicknessMap?"#define USE_THICKNESSMAP":"",n.sheenColorMap?"#define USE_SHEEN_COLORMAP":"",n.sheenRoughnessMap?"#define USE_SHEEN_ROUGHNESSMAP":"",n.mapUv?"#define MAP_UV "+n.mapUv:"",n.alphaMapUv?"#define ALPHAMAP_UV "+n.alphaMapUv:"",n.lightMapUv?"#define LIGHTMAP_UV "+n.lightMapUv:"",n.aoMapUv?"#define AOMAP_UV "+n.aoMapUv:"",n.emissiveMapUv?"#define EMISSIVEMAP_UV "+n.emissiveMapUv:"",n.bumpMapUv?"#define BUMPMAP_UV "+n.bumpMapUv:"",n.normalMapUv?"#define NORMALMAP_UV "+n.normalMapUv:"",n.displacementMapUv?"#define DISPLACEMENTMAP_UV "+n.displacementMapUv:"",n.metalnessMapUv?"#define METALNESSMAP_UV "+n.metalnessMapUv:"",n.roughnessMapUv?"#define ROUGHNESSMAP_UV "+n.roughnessMapUv:"",n.anisotropyMapUv?"#define ANISOTROPYMAP_UV "+n.anisotropyMapUv:"",n.clearcoatMapUv?"#define CLEARCOATMAP_UV "+n.clearcoatMapUv:"",n.clearcoatNormalMapUv?"#define CLEARCOAT_NORMALMAP_UV "+n.clearcoatNormalMapUv:"",n.clearcoatRoughnessMapUv?"#define CLEARCOAT_ROUGHNESSMAP_UV "+n.clearcoatRoughnessMapUv:"",n.diffuseRoughnessMapUv?"#define DIFFUSE_ROUGHNESSMAP_UV "+n.diffuseRoughnessMapUv:"",n.iridescenceMapUv?"#define IRIDESCENCEMAP_UV "+n.iridescenceMapUv:"",n.iridescenceThicknessMapUv?"#define IRIDESCENCE_THICKNESSMAP_UV "+n.iridescenceThicknessMapUv:"",n.sheenColorMapUv?"#define SHEEN_COLORMAP_UV "+n.sheenColorMapUv:"",n.sheenRoughnessMapUv?"#define SHEEN_ROUGHNESSMAP_UV "+n.sheenRoughnessMapUv:"",n.specularMapUv?"#define SPECULARMAP_UV "+n.specularMapUv:"",n.specularColorMapUv?"#define SPECULAR_COLORMAP_UV "+n.specularColorMapUv:"",n.specularIntensityMapUv?"#define SPECULAR_INTENSITYMAP_UV "+n.specularIntensityMapUv:"",n.transmissionMapUv?"#define TRANSMISSIONMAP_UV "+n.transmissionMapUv:"",n.thicknessMapUv?"#define THICKNESSMAP_UV "+n.thicknessMapUv:"",n.vertexTangents&&n.flatShading===!1?"#define USE_TANGENT":"",n.vertexNormals?"#define HAS_NORMAL":"",n.vertexColors?"#define USE_COLOR":"",n.vertexAlphas?"#define USE_COLOR_ALPHA":"",n.vertexUv1s?"#define USE_UV1":"",n.vertexUv2s?"#define USE_UV2":"",n.vertexUv3s?"#define USE_UV3":"",n.pointsUvs?"#define USE_POINTS_UV":"",n.flatShading?"#define FLAT_SHADED":"",n.skinning?"#define USE_SKINNING":"",n.morphTargets?"#define USE_MORPHTARGETS":"",n.morphNormals&&n.flatShading===!1?"#define USE_MORPHNORMALS":"",n.morphColors?"#define USE_MORPHCOLORS":"",n.morphTargetsCount>0?"#define MORPHTARGETS_TEXTURE_STRIDE "+n.morphTextureStride:"",n.morphTargetsCount>0?"#define MORPHTARGETS_COUNT "+n.morphTargetsCount:"",n.doubleSided?"#define DOUBLE_SIDED":"",n.flipSided?"#define FLIP_SIDED":"",n.shadowMapEnabled?"#define USE_SHADOWMAP":"",n.shadowMapEnabled?"#define "+l:"",n.sizeAttenuation?"#define USE_SIZEATTENUATION":"",n.numLightProbes>0?"#define USE_LIGHT_PROBES":"",n.logarithmicDepthBuffer?"#define USE_LOGARITHMIC_DEPTH_BUFFER":"",n.reversedDepthBuffer?"#define USE_REVERSED_DEPTH_BUFFER":"","uniform mat4 modelMatrix;","uniform mat4 modelViewMatrix;","uniform mat4 projectionMatrix;","uniform mat4 viewMatrix;","uniform mat3 normalMatrix;","uniform vec3 cameraPosition;","uniform bool isOrthographic;","#ifdef USE_INSTANCING","\tattribute mat4 instanceMatrix;","#endif","#ifdef USE_INSTANCING_COLOR","\tattribute vec3 instanceColor;","#endif","#ifdef USE_INSTANCING_MORPH","\tuniform sampler2D morphTexture;","#endif","attribute vec3 position;","attribute vec3 normal;","attribute vec2 uv;","#ifdef USE_UV1","\tattribute vec2 uv1;","#endif","#ifdef USE_UV2","\tattribute vec2 uv2;","#endif","#ifdef USE_UV3","\tattribute vec2 uv3;","#endif","#ifdef USE_TANGENT","\tattribute vec4 tangent;","#endif","#if defined( USE_COLOR_ALPHA )","\tattribute vec4 color;","#elif defined( USE_COLOR )","\tattribute vec3 color;","#endif","#ifdef USE_SKINNING","\tattribute vec4 skinIndex;","\tattribute vec4 skinWeight;","#endif",`
`].filter(yr).join(`
`),p=[Lu(n),"#define SHADER_TYPE "+n.shaderType,"#define SHADER_NAME "+n.shaderName,f,n.useFog&&n.fog?"#define USE_FOG":"",n.useFog&&n.fogExp2?"#define FOG_EXP2":"",n.alphaToCoverage?"#define ALPHA_TO_COVERAGE":"",n.map?"#define USE_MAP":"",n.matcap?"#define USE_MATCAP":"",n.envMap?"#define USE_ENVMAP":"",n.envMap?"#define "+c:"",n.envMap?"#define "+h:"",n.envMap?"#define "+d:"",n.envMapPMREM?"#define ENVMAP_MAX_LOD "+n.envMapMaxLod+".0":"",n.envMapPMREM?"#define ENVMAP_SIZE "+n.envMapSize+".0":"",n.lightMap?"#define USE_LIGHTMAP":"",n.aoMap?"#define USE_AOMAP":"",n.bumpMap?"#define USE_BUMPMAP":"",n.normalMap?"#define USE_NORMALMAP":"",n.normalMapObjectSpace?"#define USE_NORMALMAP_OBJECTSPACE":"",n.normalMapTangentSpace?"#define USE_NORMALMAP_TANGENTSPACE":"",n.packedNormalMap?"#define USE_PACKED_NORMALMAP":"",n.emissiveMap?"#define USE_EMISSIVEMAP":"",n.anisotropy?"#define USE_ANISOTROPY":"",n.anisotropyMap?"#define USE_ANISOTROPYMAP":"",n.clearcoat?"#define USE_CLEARCOAT":"",n.clearcoatMap?"#define USE_CLEARCOATMAP":"",n.clearcoatRoughnessMap?"#define USE_CLEARCOAT_ROUGHNESSMAP":"",n.clearcoatNormalMap?"#define USE_CLEARCOAT_NORMALMAP":"",n.diffuseRoughness?"#define USE_DIFFUSE_ROUGHNESS":"",n.diffuseRoughnessMap?"#define USE_DIFFUSE_ROUGHNESSMAP":"",n.dispersion?"#define USE_DISPERSION":"",n.retroreflection?"#define USE_RETROREFLECTION":"",n.iridescence?"#define USE_IRIDESCENCE":"",n.iridescenceMap?"#define USE_IRIDESCENCEMAP":"",n.iridescenceThicknessMap?"#define USE_IRIDESCENCE_THICKNESSMAP":"",n.specularMap?"#define USE_SPECULARMAP":"",n.specularColorMap?"#define USE_SPECULAR_COLORMAP":"",n.specularIntensityMap?"#define USE_SPECULAR_INTENSITYMAP":"",n.roughnessMap?"#define USE_ROUGHNESSMAP":"",n.metalnessMap?"#define USE_METALNESSMAP":"",n.alphaMap?"#define USE_ALPHAMAP":"",n.alphaTest?"#define USE_ALPHATEST":"",n.alphaHash?"#define USE_ALPHAHASH":"",n.sheen?"#define USE_SHEEN":"",n.sheenColorMap?"#define USE_SHEEN_COLORMAP":"",n.sheenRoughnessMap?"#define USE_SHEEN_ROUGHNESSMAP":"",n.transmission?"#define USE_TRANSMISSION":"",n.transmissionMap?"#define USE_TRANSMISSIONMAP":"",n.thicknessMap?"#define USE_THICKNESSMAP":"",n.vertexTangents&&n.flatShading===!1?"#define USE_TANGENT":"",n.vertexColors||n.instancingColor?"#define USE_COLOR":"",n.vertexAlphas||n.batchingColor?"#define USE_COLOR_ALPHA":"",n.vertexUv1s?"#define USE_UV1":"",n.vertexUv2s?"#define USE_UV2":"",n.vertexUv3s?"#define USE_UV3":"",n.pointsUvs?"#define USE_POINTS_UV":"",n.gradientMap?"#define USE_GRADIENTMAP":"",n.flatShading?"#define FLAT_SHADED":"",n.doubleSided?"#define DOUBLE_SIDED":"",n.flipSided?"#define FLIP_SIDED":"",n.shadowMapEnabled?"#define USE_SHADOWMAP":"",n.shadowMapEnabled?"#define "+l:"",n.premultipliedAlpha?"#define PREMULTIPLIED_ALPHA":"",n.numLightProbes>0?"#define USE_LIGHT_PROBES":"",n.decodeVideoTexture?"#define DECODE_VIDEO_TEXTURE":"",n.decodeVideoTextureEmissive?"#define DECODE_VIDEO_TEXTURE_EMISSIVE":"",n.logarithmicDepthBuffer?"#define USE_LOGARITHMIC_DEPTH_BUFFER":"",n.reversedDepthBuffer?"#define USE_REVERSED_DEPTH_BUFFER":"","uniform mat4 viewMatrix;","uniform vec3 cameraPosition;","uniform bool isOrthographic;",n.toneMapping!==Zn?"#define TONE_MAPPING":"",n.toneMapping!==Zn?ct.tonemapping_pars_fragment:"",n.toneMapping!==Zn?Lg("toneMapping",n.toneMapping):"",n.dithering?"#define DITHERING":"",n.opaque?"#define OPAQUE":"",ct.colorspace_pars_fragment,Pg("linearToOutputTexel",n.outputColorSpace),Ng(),n.useDepthPacking?"#define DEPTH_PACKING "+n.depthPacking:"",`
`].filter(yr).join(`
`);if(a=sc(a),a=Cu(a,n),a=Pu(a,n),o=sc(o),o=Cu(o,n),o=Pu(o,n),a=Iu(a),o=Iu(o),n.isRawShaderMaterial!==!0)m=`#version 300 es
`,S=[u,"#define attribute in","#define varying out","#define texture2D texture"].join(`
`)+`
`+S,p=["#define varying in",n.glslVersion===Ml?"":"layout(location = 0) out highp vec4 pc_fragColor;",n.glslVersion===Ml?"":"#define gl_FragColor pc_fragColor","#define gl_FragDepthEXT gl_FragDepth","#define texture2D texture","#define textureCube texture","#define texture2DProj textureProj","#define texture2DLodEXT textureLod","#define texture2DProjLodEXT textureProjLod","#define textureCubeLodEXT textureLod","#define texture2DGradEXT textureGrad","#define texture2DProjGradEXT textureProjGrad","#define textureCubeGradEXT textureGrad"].join(`
`)+`
`+p;let b=m+S+a,w=m+p+o,y=Eu(s,s.VERTEX_SHADER,b),E=Eu(s,s.FRAGMENT_SHADER,w);if(s.attachShader(_,y),s.attachShader(_,E),n.index0AttributeName!==void 0)s.bindAttribLocation(_,0,n.index0AttributeName);else if(n.hasPositionAttribute===!0)s.bindAttribLocation(_,0,"position");s.linkProgram(_);function R(B){if(e.debug.checkShaderErrors){let N=s.getProgramInfoLog(_)||"",G=s.getShaderInfoLog(y)||"",j=s.getShaderInfoLog(E)||"",A=N.trim(),X=G.trim(),Y=j.trim(),z=!0,oe=!0;if(s.getProgramParameter(_,s.LINK_STATUS)===!1)if(z=!1,typeof e.debug.onShaderError==="function")e.debug.onShaderError(s,_,y,E);else{let W=Ru(s,y,"vertex"),Z=Ru(s,E,"fragment");Ke("WebGLProgram: Shader Error "+s.getError()+" - VALIDATE_STATUS "+s.getProgramParameter(_,s.VALIDATE_STATUS)+`

Material Name: `+B.name+`
Material Type: `+B.type+`

Program Info Log: `+A+`
`+W+`
`+Z)}else if(A!=="")Je("WebGLProgram: Program Info Log:",A);else if(X===""||Y==="")oe=!1;if(oe)B.diagnostics={runnable:z,programLog:A,vertexShader:{log:X,prefix:S},fragmentShader:{log:Y,prefix:p}}}s.deleteShader(y),s.deleteShader(E),g=new Sr(s,_),M=Fg(s,_)}let g;this.getUniforms=function(){if(g===void 0)R(this);return g};let M;this.getAttributes=function(){if(M===void 0)R(this);return M};let I=n.rendererExtensionParallelShaderCompile===!1;return this.isReady=function(){if(I===!1)I=s.getProgramParameter(_,Eg);return I},this.destroy=function(){i.releaseStatesOfProgram(this),s.deleteProgram(_),this.program=void 0},this.type=n.shaderType,this.name=n.shaderName,this.id=Ag++,this.cacheKey=t,this.usedTimes=1,this.program=_,this.vertexShader=y,this.fragmentShader=E,this}var Yg=0;class $u{constructor(){this.shaderCache=new Map,this.materialCache=new Map}update(e,t,n){let i=this._getShaderCacheForMaterial(e);if(i.has(t)===!1)i.add(t),t.usedTimes++;if(i.has(n)===!1)i.add(n),n.usedTimes++;return this}remove(e){let t=this.materialCache.get(e);for(let n of t)if(n.usedTimes--,n.usedTimes===0)this.shaderCache.delete(n.code);return this.materialCache.delete(e),this}getVertexShaderStage(e){return this._getShaderStage(e.vertexShader)}getFragmentShaderStage(e){return this._getShaderStage(e.fragmentShader)}dispose(){this.shaderCache.clear(),this.materialCache.clear()}_getShaderCacheForMaterial(e){let t=this.materialCache,n=t.get(e);if(n===void 0)n=new Set,t.set(e,n);return n}_getShaderStage(e){let t=this.shaderCache,n=t.get(e);if(n===void 0)n=new Ku(e),t.set(e,n);return n}}class Ku{constructor(e){this.id=Yg++,this.code=e,this.usedTimes=0}}function Jg(e){return e===Hi||e===da||e===fa}function $g(e,t,n,i,s,r){let a=new lr,o=new $u,l=new Set,c=[],h=new Map,d=i.logarithmicDepthBuffer,u={MeshDepthMaterial:"depth",MeshDistanceMaterial:"distance",MeshNormalMaterial:"normal",MeshBasicMaterial:"basic",MeshLambertMaterial:"lambert",MeshPhongMaterial:"phong",MeshToonMaterial:"toon",MeshStandardMaterial:"physical",MeshPhysicalMaterial:"physical",MeshMatcapMaterial:"matcap",LineBasicMaterial:"basic",LineDashedMaterial:"dashed",PointsMaterial:"points",ShadowMaterial:"shadow",SpriteMaterial:"sprite"};function f(g){if(l.add(g),g===0)return"uv";return`uv${g}`}function _(g,M,I,B,N,G){let j=B.fog,A=N.geometry,X=g.isMeshStandardMaterial||g.isMeshLambertMaterial||g.isMeshPhongMaterial?B.environment:null,Y=g.isMeshStandardMaterial||g.isMeshLambertMaterial&&!g.envMap||g.isMeshPhongMaterial&&!g.envMap,z=t.get(g.envMap||X,Y),oe=u[g.type],W=i.precision;if(g.precision!==null){if(W=i.getMaxPrecision(g.precision),W!==g.precision)Je("WebGLProgram.getParameters:",g.precision,"not supported, using",W,"instead.")}let Z=A.morphAttributes.position||A.morphAttributes.normal||A.morphAttributes.color,se=Z!==void 0?Z.length:0,Ee=0;if(A.morphAttributes.position!==void 0)Ee=1;if(A.morphAttributes.normal!==void 0)Ee=2;if(A.morphAttributes.color!==void 0)Ee=3;let K,ie,Ce,Ue;if(oe){let xe=$n[oe];K=xe.vertexShader,ie=xe.fragmentShader}else{K=g.vertexShader,ie=g.fragmentShader;let xe=o.getVertexShaderStage(g),gt=o.getFragmentShaderStage(g);o.update(g,xe,gt),Ce=xe.id,Ue=gt.id}let Fe=e.getRenderTarget(),Me=e.state.buffers.depth.getReversed(),ft=N.isInstancedMesh===!0,at=N.isBatchedMesh===!0,Xe=!!g.map,ht=!!g.matcap,ee=!!z,ce=ee&&z.isPMREMTexture===!0,de=!!g.aoMap,we=!!g.lightMap,Te=!!g.bumpMap&&g.wireframe===!1,ze=!!g.normalMap,Oe=!!g.displacementMap,$e=!!g.emissiveMap,rt=!!g.metalnessMap,xt=!!g.roughnessMap,D=g.anisotropy>0,Wt=g.clearcoat>0,tt=g.diffuseRoughness>0,Ft=g.dispersion>0,_e=g.retroreflectivity>0,St=g.iridescence>0,We=g.sheen>0,qe=g.transmission>0,Pt=D&&!!g.anisotropyMap,T=Wt&&!!g.clearcoatMap,x=Wt&&!!g.clearcoatNormalMap,O=Wt&&!!g.clearcoatRoughnessMap,ne=tt&&!!g.diffuseRoughnessMap,te=St&&!!g.iridescenceMap,le=St&&!!g.iridescenceThicknessMap,fe=We&&!!g.sheenColorMap,H=We&&!!g.sheenRoughnessMap,Q=!!g.specularMap,pe=!!g.specularColorMap,P=!!g.specularIntensityMap,J=qe&&!!g.transmissionMap,V=qe&&!!g.thicknessMap,re=!!g.gradientMap,he=!!g.alphaMap,ue=g.alphaTest>0,De=!!g.alphaHash,Ne=!!g.extensions,ye=Zn;if(g.toneMapped){if(Fe===null||Fe.isXRRenderTarget===!0)ye=e.toneMapping}let Ge=ce?z.isCompressedCubeTexture?z.image[0].mipmaps:z.mipmaps:null,st={shaderID:oe,shaderType:g.type,shaderName:g.name,vertexShader:K,fragmentShader:ie,defines:g.defines,customVertexShaderID:Ce,customFragmentShaderID:Ue,isRawShaderMaterial:g.isRawShaderMaterial===!0,glslVersion:g.glslVersion,precision:W,batching:at,batchingColor:at&&N._colorsTexture!==null,instancing:ft,instancingColor:ft&&N.instanceColor!==null,instancingMorph:ft&&N.morphTexture!==null,outputColorSpace:Fe===null?e.outputColorSpace:Fe.isXRRenderTarget===!0?Fe.texture.colorSpace:mt.workingColorSpace,alphaToCoverage:!!g.alphaToCoverage,map:Xe,matcap:ht,envMap:ee,envMapMode:ee&&z.mapping,envMapPMREM:ce,envMapMaxLod:ce?Ge.length-1:null,envMapSize:ce?Ge[0].width:null,aoMap:de,lightMap:we,bumpMap:Te,normalMap:ze,displacementMap:Oe,emissiveMap:$e,normalMapObjectSpace:ze&&g.normalMapType===Xh,normalMapTangentSpace:ze&&g.normalMapType===gl,packedNormalMap:ze&&g.normalMapType===gl&&Jg(g.normalMap.format),metalnessMap:rt,roughnessMap:xt,anisotropy:D,anisotropyMap:Pt,clearcoat:Wt,clearcoatMap:T,clearcoatNormalMap:x,clearcoatRoughnessMap:O,diffuseRoughness:tt,diffuseRoughnessMap:ne,dispersion:Ft,retroreflection:_e,iridescence:St,iridescenceMap:te,iridescenceThicknessMap:le,sheen:We,sheenColorMap:fe,sheenRoughnessMap:H,specularMap:Q,specularColorMap:pe,specularIntensityMap:P,transmission:qe,transmissionMap:J,thicknessMap:V,gradientMap:re,opaque:g.transparent===!1&&g.blending===Cn&&g.alphaToCoverage===!1,alphaMap:he,alphaTest:ue,alphaHash:De,combine:g.combine,mapUv:Xe&&f(g.map.channel),aoMapUv:de&&f(g.aoMap.channel),lightMapUv:we&&f(g.lightMap.channel),bumpMapUv:Te&&f(g.bumpMap.channel),normalMapUv:ze&&f(g.normalMap.channel),displacementMapUv:Oe&&f(g.displacementMap.channel),emissiveMapUv:$e&&f(g.emissiveMap.channel),metalnessMapUv:rt&&f(g.metalnessMap.channel),roughnessMapUv:xt&&f(g.roughnessMap.channel),anisotropyMapUv:Pt&&f(g.anisotropyMap.channel),clearcoatMapUv:T&&f(g.clearcoatMap.channel),clearcoatNormalMapUv:x&&f(g.clearcoatNormalMap.channel),clearcoatRoughnessMapUv:O&&f(g.clearcoatRoughnessMap.channel),diffuseRoughnessMapUv:ne&&f(g.diffuseRoughnessMap.channel),iridescenceMapUv:te&&f(g.iridescenceMap.channel),iridescenceThicknessMapUv:le&&f(g.iridescenceThicknessMap.channel),sheenColorMapUv:fe&&f(g.sheenColorMap.channel),sheenRoughnessMapUv:H&&f(g.sheenRoughnessMap.channel),specularMapUv:Q&&f(g.specularMap.channel),specularColorMapUv:pe&&f(g.specularColorMap.channel),specularIntensityMapUv:P&&f(g.specularIntensityMap.channel),transmissionMapUv:J&&f(g.transmissionMap.channel),thicknessMapUv:V&&f(g.thicknessMap.channel),alphaMapUv:he&&f(g.alphaMap.channel),vertexTangents:!!A.attributes.tangent&&(ze||D),vertexNormals:!!A.attributes.normal,vertexColors:g.vertexColors,vertexAlphas:g.vertexColors===!0&&!!A.attributes.color&&A.attributes.color.itemSize===4,pointsUvs:N.isPoints===!0&&!!A.attributes.uv&&(Xe||he),fog:!!j,useFog:g.fog===!0,fogExp2:!!j&&j.isFogExp2,flatShading:g.wireframe===!1&&(g.flatShading===!0||A.attributes.normal===void 0&&ze===!1&&(g.isMeshLambertMaterial||g.isMeshPhongMaterial||g.isMeshStandardMaterial||g.isMeshPhysicalMaterial)),sizeAttenuation:g.sizeAttenuation===!0,logarithmicDepthBuffer:d,reversedDepthBuffer:Me,skinning:N.isSkinnedMesh===!0,hasPositionAttribute:A.attributes.position!==void 0,morphTargets:A.morphAttributes.position!==void 0,morphNormals:A.morphAttributes.normal!==void 0,morphColors:A.morphAttributes.color!==void 0,morphTargetsCount:se,morphTextureStride:Ee,numSunLights:M.sun.length,numDirLights:M.directional.length,numPointLights:M.point.length,numSpotLights:M.spot.length,numSpotLightMaps:M.spotLightMap.length,numRectAreaLights:M.rectArea.length,numHemiLights:M.hemi.length,numSunLightShadows:M.sunShadowMap.length,numDirLightShadows:M.directionalShadowMap.length,numPointLightShadows:M.pointShadowMap.length,numSpotLightShadows:M.spotShadowMap.length,numSpotLightShadowsWithMaps:M.numSpotLightShadowsWithMaps,numLightProbes:M.numLightProbes,numLightProbeGrids:G.filter((xe)=>xe.texture!==null).length,numClippingPlanes:r.numPlanes,numClipIntersection:r.numIntersection,dithering:g.dithering,shadowMapEnabled:e.shadowMap.enabled&&I.length>0,shadowMapType:e.shadowMap.type,toneMapping:ye,decodeVideoTexture:Xe&&g.map.isVideoTexture===!0&&mt.getTransfer(g.map.colorSpace)===At,decodeVideoTextureEmissive:$e&&g.emissiveMap.isVideoTexture===!0&&mt.getTransfer(g.emissiveMap.colorSpace)===At,premultipliedAlpha:g.premultipliedAlpha,doubleSided:g.side===hn,flipSided:g.side===cn,useDepthPacking:g.depthPacking>=0,depthPacking:g.depthPacking||0,index0AttributeName:g.index0AttributeName,extensionClipCullDistance:Ne&&g.extensions.clipCullDistance===!0&&n.has("WEBGL_clip_cull_distance"),extensionMultiDraw:(Ne&&g.extensions.multiDraw===!0||at)&&n.has("WEBGL_multi_draw"),rendererExtensionParallelShaderCompile:n.has("KHR_parallel_shader_compile"),customProgramCacheKey:g.customProgramCacheKey()};return st.vertexUv1s=l.has(1),st.vertexUv2s=l.has(2),st.vertexUv3s=l.has(3),l.clear(),st}function S(g){let M=[];if(g.shaderID)M.push(g.shaderID);else M.push(g.customVertexShaderID),M.push(g.customFragmentShaderID);if(g.defines!==void 0)for(let I in g.defines)M.push(I),M.push(g.defines[I]);if(g.isRawShaderMaterial===!1)p(M,g),m(M,g),M.push(e.outputColorSpace);return M.push(g.customProgramCacheKey),M.join()}function p(g,M){g.push(M.precision),g.push(M.outputColorSpace),g.push(M.envMapMode),g.push(M.envMapPMREM),g.push(M.envMapMaxLod),g.push(M.envMapSize),g.push(M.mapUv),g.push(M.alphaMapUv),g.push(M.lightMapUv),g.push(M.aoMapUv),g.push(M.bumpMapUv),g.push(M.normalMapUv),g.push(M.displacementMapUv),g.push(M.emissiveMapUv),g.push(M.metalnessMapUv),g.push(M.roughnessMapUv),g.push(M.anisotropyMapUv),g.push(M.clearcoatMapUv),g.push(M.clearcoatNormalMapUv),g.push(M.clearcoatRoughnessMapUv),g.push(M.diffuseRoughnessMapUv),g.push(M.iridescenceMapUv),g.push(M.iridescenceThicknessMapUv),g.push(M.sheenColorMapUv),g.push(M.sheenRoughnessMapUv),g.push(M.specularMapUv),g.push(M.specularColorMapUv),g.push(M.specularIntensityMapUv),g.push(M.transmissionMapUv),g.push(M.thicknessMapUv),g.push(M.combine),g.push(M.fogExp2),g.push(M.sizeAttenuation),g.push(M.morphTargetsCount),g.push(M.numSunLights),g.push(M.numDirLights),g.push(M.numPointLights),g.push(M.numSpotLights),g.push(M.numSpotLightMaps),g.push(M.numHemiLights),g.push(M.numRectAreaLights),g.push(M.numSunLightShadows),g.push(M.numDirLightShadows),g.push(M.numPointLightShadows),g.push(M.numSpotLightShadows),g.push(M.numSpotLightShadowsWithMaps),g.push(M.numLightProbes),g.push(M.numLightProbeGrids),g.push(M.shadowMapType),g.push(M.toneMapping),g.push(M.numClippingPlanes),g.push(M.numClipIntersection),g.push(M.depthPacking)}function m(g,M){if(a.disableAll(),M.instancing)a.enable(0);if(M.instancingColor)a.enable(1);if(M.instancingMorph)a.enable(2);if(M.matcap)a.enable(3);if(M.envMap)a.enable(4);if(M.normalMapObjectSpace)a.enable(5);if(M.normalMapTangentSpace)a.enable(6);if(M.clearcoat)a.enable(7);if(M.iridescence)a.enable(8);if(M.alphaTest)a.enable(9);if(M.vertexColors)a.enable(10);if(M.vertexAlphas)a.enable(11);if(M.vertexUv1s)a.enable(12);if(M.vertexUv2s)a.enable(13);if(M.vertexUv3s)a.enable(14);if(M.vertexTangents)a.enable(15);if(M.anisotropy)a.enable(16);if(M.alphaHash)a.enable(17);if(M.batching)a.enable(18);if(M.dispersion)a.enable(19);if(M.retroreflection)a.enable(24);if(M.diffuseRoughness)a.enable(25);if(M.batchingColor)a.enable(20);if(M.gradientMap)a.enable(21);if(M.packedNormalMap)a.enable(22);if(M.vertexNormals)a.enable(23);if(g.push(a.mask),a.disableAll(),M.fog)a.enable(0);if(M.useFog)a.enable(1);if(M.flatShading)a.enable(2);if(M.logarithmicDepthBuffer)a.enable(3);if(M.reversedDepthBuffer)a.enable(4);if(M.skinning)a.enable(5);if(M.morphTargets)a.enable(6);if(M.morphNormals)a.enable(7);if(M.morphColors)a.enable(8);if(M.premultipliedAlpha)a.enable(9);if(M.shadowMapEnabled)a.enable(10);if(M.doubleSided)a.enable(11);if(M.flipSided)a.enable(12);if(M.useDepthPacking)a.enable(13);if(M.dithering)a.enable(14);if(M.transmission)a.enable(15);if(M.sheen)a.enable(16);if(M.opaque)a.enable(17);if(M.pointsUvs)a.enable(18);if(M.decodeVideoTexture)a.enable(19);if(M.decodeVideoTextureEmissive)a.enable(20);if(M.alphaToCoverage)a.enable(21);if(M.numLightProbeGrids>0)a.enable(22);if(M.hasPositionAttribute)a.enable(23);g.push(a.mask)}function b(g){let M=u[g.type],I;if(M){let B=$n[M];I=cu.clone(B.uniforms)}else I=g.uniforms;return I}function w(g,M){let I=h.get(M);if(I!==void 0)++I.usedTimes;else I=new Zg(e,M,g,s),c.push(I),h.set(M,I);return I}function y(g){if(--g.usedTimes===0){let M=c.indexOf(g);c[M]=c[c.length-1],c.pop(),h.delete(g.cacheKey),g.destroy()}}function E(g){o.remove(g)}function R(){o.dispose()}return{getParameters:_,getProgramCacheKey:S,getUniforms:b,acquireProgram:w,releaseProgram:y,releaseShaderCache:E,programs:c,dispose:R}}function Kg(){let e=new WeakMap;function t(a){return e.has(a)}function n(a){let o=e.get(a);if(o===void 0)o={},e.set(a,o);return o}function i(a){e.delete(a)}function s(a,o,l){e.get(a)[o]=l}function r(){e=new WeakMap}return{has:t,get:n,remove:i,update:s,dispose:r}}function Qg(e,t){if(e.groupOrder!==t.groupOrder)return e.groupOrder-t.groupOrder;else if(e.renderOrder!==t.renderOrder)return e.renderOrder-t.renderOrder;else if(e.material.id!==t.material.id)return e.material.id-t.material.id;else if(e.materialVariant!==t.materialVariant)return e.materialVariant-t.materialVariant;else if(e.z!==t.z)return e.z-t.z;else return e.id-t.id}function Nu(e,t){if(e.groupOrder!==t.groupOrder)return e.groupOrder-t.groupOrder;else if(e.renderOrder!==t.renderOrder)return e.renderOrder-t.renderOrder;else if(e.z!==t.z)return t.z-e.z;else return e.id-t.id}function Du(){let e=[],t=0,n=[],i=[],s=[];function r(){t=0,n.length=0,i.length=0,s.length=0}function a(u){let f=0;if(u.isInstancedMesh)f+=2;if(u.isSkinnedMesh)f+=1;return f}function o(u,f,_,S,p,m){let b=e[t];if(b===void 0)b={id:u.id,object:u,geometry:f,material:_,materialVariant:a(u),groupOrder:S,renderOrder:u.renderOrder,z:p,group:m},e[t]=b;else b.id=u.id,b.object=u,b.geometry=f,b.material=_,b.materialVariant=a(u),b.groupOrder=S,b.renderOrder=u.renderOrder,b.z=p,b.group=m;return t++,b}function l(u,f,_,S,p,m,b){if(b.reversedDepth===!0)p=-p;let w=o(u,f,_,S,p,m);if(_.transmission>0)i.push(w);else if(_.transparent===!0)s.push(w);else n.push(w)}function c(u,f,_,S,p,m){let b=o(u,f,_,S,p,m);if(_.transmission>0)i.unshift(b);else if(_.transparent===!0)s.unshift(b);else n.unshift(b)}function h(u,f){if(n.length>1)n.sort(u||Qg);if(i.length>1)i.sort(f||Nu);if(s.length>1)s.sort(f||Nu)}function d(){for(let u=t,f=e.length;u<f;u++){let _=e[u];if(_.id===null)break;_.id=null,_.object=null,_.geometry=null,_.material=null,_.group=null}}return{opaque:n,transmissive:i,transparent:s,init:r,push:l,unshift:c,finish:d,sort:h}}function jg(){let e=new WeakMap;function t(i,s){let r=e.get(i),a;if(r===void 0)a=new Du,e.set(i,[a]);else if(s>=r.length)a=new Du,r.push(a);else a=r[s];return a}function n(){e=new WeakMap}return{get:t,dispose:n}}function e_(){let e={};return{get:function(t){if(e[t.id]!==void 0)return e[t.id];let n;switch(t.type){case"SunLight":case"DirectionalLight":n={direction:new C,color:new Ve};break;case"SpotLight":n={position:new C,direction:new C,color:new Ve,distance:0,coneCos:0,penumbraCos:0,decay:0};break;case"PointLight":n={position:new C,color:new Ve,distance:0,decay:0};break;case"HemisphereLight":n={direction:new C,skyColor:new Ve,groundColor:new Ve};break;case"RectAreaLight":n={color:new Ve,position:new C,halfWidth:new C,halfHeight:new C};break}return e[t.id]=n,n}}}function t_(){let e={};return{get:function(t){if(e[t.id]!==void 0)return e[t.id];let n;switch(t.type){case"SunLight":case"DirectionalLight":n={shadowIntensity:1,shadowBias:0,shadowNormalBias:0,shadowRadius:1,shadowMapSize:new ve};break;case"SpotLight":n={shadowIntensity:1,shadowBias:0,shadowNormalBias:0,shadowRadius:1,shadowMapSize:new ve};break;case"PointLight":n={shadowIntensity:1,shadowBias:0,shadowNormalBias:0,shadowRadius:1,shadowMapSize:new ve,shadowCameraNear:1,shadowCameraFar:1000};break}return e[t.id]=n,n}}}var n_=0;function i_(e,t){return(t.castShadow?2:0)-(e.castShadow?2:0)+(t.map?1:0)-(e.map?1:0)}function s_(e){let t=new e_,n=t_(),i={version:0,hash:{sunLength:-1,directionalLength:-1,pointLength:-1,spotLength:-1,rectAreaLength:-1,hemiLength:-1,numSunShadows:-1,numDirectionalShadows:-1,numPointShadows:-1,numSpotShadows:-1,numSpotMaps:-1,numLightProbes:-1},ambient:[0,0,0],probe:[],sun:[],sunShadow:[],sunShadowMap:[],sunShadowMatrix:[],sunShadowCascade:[],directional:[],directionalShadow:[],directionalShadowMap:[],directionalShadowMatrix:[],spot:[],spotLightMap:[],spotShadow:[],spotShadowMap:[],spotLightMatrix:[],rectArea:[],rectAreaLTC1:null,rectAreaLTC2:null,point:[],pointShadow:[],pointShadowMap:[],pointShadowMatrix:[],hemi:[],numSpotLightShadowsWithMaps:0,numLightProbes:0};for(let c=0;c<9;c++)i.probe.push(new C);let s=new C,r=new Et,a=new Et;function o(c){let h=0,d=0,u=0;for(let G=0;G<9;G++)i.probe[G].set(0,0,0);let f=0,_=0,S=0,p=0,m=0,b=0,w=0,y=0,E=0,R=0,g=0,M=0,I=0,B=0;c.sort(i_);for(let G=0,j=c.length;G<j;G++){let A=c[G],{color:X,intensity:Y,distance:z}=A,oe=null;if(A.shadow&&A.shadow.map)if(A.shadow.map.texture.format===Hi)oe=A.shadow.map.texture;else oe=A.shadow.map.depthTexture||A.shadow.map.texture;if(A.isAmbientLight)h+=X.r*Y,d+=X.g*Y,u+=X.b*Y;else if(A.isLightProbe){for(let W=0;W<9;W++)i.probe[W].addScaledVector(A.sh.coefficients[W],Y);B++}else if(A.isSunLight){let W=t.get(A);if(W.color.copy(A.color).multiplyScalar(A.intensity),A.castShadow){let Z=A.shadow,se=n.get(A);se.shadowIntensity=Z.intensity,se.shadowBias=Z.bias,se.shadowNormalBias=Z.normalBias,se.shadowRadius=Z.radius,se.shadowMapSize.copy(Z.mapSize).multiply(Z.getFrameExtents()),i.sunShadow[_]=se,i.sunShadowMap[_]=oe;let Ee=Z.getViewportCount();for(let K=0;K<Ee;K++)i.sunShadowMatrix[S+K]=Z.getMatrix(K),i.sunShadowCascade[S+K]=Z._cascadeData[K];S+=Ee,_++}i.sun[f]=W,f++}else if(A.isDirectionalLight){let W=t.get(A);if(W.color.copy(A.color).multiplyScalar(A.intensity),A.castShadow){let Z=A.shadow,se=n.get(A);se.shadowIntensity=Z.intensity,se.shadowBias=Z.bias,se.shadowNormalBias=Z.normalBias,se.shadowRadius=Z.radius,se.shadowMapSize=Z.mapSize,i.directionalShadow[p]=se,i.directionalShadowMap[p]=oe,i.directionalShadowMatrix[p]=A.shadow.matrix,E++}i.directional[p]=W,p++}else if(A.isSpotLight){let W=t.get(A);W.position.setFromMatrixPosition(A.matrixWorld),W.color.copy(X).multiplyScalar(Y),W.distance=z,W.coneCos=Math.cos(A.angle),W.penumbraCos=Math.cos(A.angle*(1-A.penumbra)),W.decay=A.decay,i.spot[b]=W;let Z=A.shadow;if(A.map){if(i.spotLightMap[M]=A.map,M++,Z.updateMatrices(A),A.castShadow)I++}if(i.spotLightMatrix[b]=Z.matrix,A.castShadow){let se=n.get(A);se.shadowIntensity=Z.intensity,se.shadowBias=Z.bias,se.shadowNormalBias=Z.normalBias,se.shadowRadius=Z.radius,se.shadowMapSize=Z.mapSize,i.spotShadow[b]=se,i.spotShadowMap[b]=oe,g++}b++}else if(A.isRectAreaLight){let W=t.get(A);W.color.copy(X).multiplyScalar(Y),W.halfWidth.set(A.width*0.5,0,0),W.halfHeight.set(0,A.height*0.5,0),i.rectArea[w]=W,w++}else if(A.isPointLight){let W=t.get(A);if(W.color.copy(A.color).multiplyScalar(A.intensity),W.distance=A.distance,W.decay=A.decay,A.castShadow){let Z=A.shadow,se=n.get(A);se.shadowIntensity=Z.intensity,se.shadowBias=Z.bias,se.shadowNormalBias=Z.normalBias,se.shadowRadius=Z.radius,se.shadowMapSize=Z.mapSize,se.shadowCameraNear=Z.camera.near,se.shadowCameraFar=Z.camera.far,i.pointShadow[m]=se,i.pointShadowMap[m]=oe,i.pointShadowMatrix[m]=A.shadow.matrix,R++}i.point[m]=W,m++}else if(A.isHemisphereLight){let W=t.get(A);W.skyColor.copy(A.color).multiplyScalar(Y),W.groundColor.copy(A.groundColor).multiplyScalar(Y),i.hemi[y]=W,y++}}if(w>0)if(e.has("OES_texture_float_linear")===!0)i.rectAreaLTC1=be.LTC_FLOAT_1,i.rectAreaLTC2=be.LTC_FLOAT_2;else i.rectAreaLTC1=be.LTC_HALF_1,i.rectAreaLTC2=be.LTC_HALF_2;i.ambient[0]=h,i.ambient[1]=d,i.ambient[2]=u;let N=i.hash;if(N.sunLength!==f||N.directionalLength!==p||N.pointLength!==m||N.spotLength!==b||N.rectAreaLength!==w||N.hemiLength!==y||N.numSunShadows!==_||N.numDirectionalShadows!==E||N.numPointShadows!==R||N.numSpotShadows!==g||N.numSpotMaps!==M||N.numLightProbes!==B)i.sun.length=f,i.directional.length=p,i.spot.length=b,i.rectArea.length=w,i.point.length=m,i.hemi.length=y,i.sunShadow.length=_,i.sunShadowMap.length=_,i.sunShadowMatrix.length=S,i.sunShadowCascade.length=S,i.directionalShadow.length=E,i.directionalShadowMap.length=E,i.directionalShadowMatrix.length=E,i.pointShadow.length=R,i.pointShadowMap.length=R,i.pointShadowMatrix.length=R,i.spotShadow.length=g,i.spotShadowMap.length=g,i.spotLightMatrix.length=g+M-I,i.spotLightMap.length=M,i.numSpotLightShadowsWithMaps=I,i.numLightProbes=B,N.sunLength=f,N.directionalLength=p,N.pointLength=m,N.spotLength=b,N.rectAreaLength=w,N.hemiLength=y,N.numSunShadows=_,N.numDirectionalShadows=E,N.numPointShadows=R,N.numSpotShadows=g,N.numSpotMaps=M,N.numLightProbes=B,i.version=n_++}function l(c,h){let d=0,u=0,f=0,_=0,S=0,p=0,m=h.matrixWorldInverse;for(let b=0,w=c.length;b<w;b++){let y=c[b];if(y.isSunLight){let E=i.sun[d];E.direction.setFromMatrixPosition(y.matrixWorld),E.direction.transformDirection(m),d++}else if(y.isDirectionalLight){let E=i.directional[u];E.direction.setFromMatrixPosition(y.matrixWorld),s.setFromMatrixPosition(y.target.matrixWorld),E.direction.sub(s),E.direction.transformDirection(m),u++}else if(y.isSpotLight){let E=i.spot[_];E.position.setFromMatrixPosition(y.matrixWorld),E.position.applyMatrix4(m),E.direction.setFromMatrixPosition(y.matrixWorld),s.setFromMatrixPosition(y.target.matrixWorld),E.direction.sub(s),E.direction.transformDirection(m),_++}else if(y.isRectAreaLight){let E=i.rectArea[S];E.position.setFromMatrixPosition(y.matrixWorld),E.position.applyMatrix4(m),a.identity(),r.copy(y.matrixWorld),r.premultiply(m),a.extractRotation(r),E.halfWidth.set(y.width*0.5,0,0),E.halfHeight.set(0,y.height*0.5,0),E.halfWidth.applyMatrix4(a),E.halfHeight.applyMatrix4(a),S++}else if(y.isPointLight){let E=i.point[f];E.position.setFromMatrixPosition(y.matrixWorld),E.position.applyMatrix4(m),f++}else if(y.isHemisphereLight){let E=i.hemi[p];E.direction.setFromMatrixPosition(y.matrixWorld),E.direction.transformDirection(m),p++}}}return{setup:o,setupView:l,state:i}}function Uu(e){let t=new s_(e),n=[],i=[],s=[];function r(d){h.camera=d,n.length=0,i.length=0,s.length=0}function a(d){if(d.isLightProbeGrid)s.push(d);else n.push(d)}function o(d){i.push(d)}function l(){t.setup(n),s.sort((d,u)=>d.priority-u.priority||d.id-u.id)}function c(d){t.setupView(n,d)}let h={lightsArray:n,shadowsArray:i,lightProbeGridArray:s,camera:null,lights:t,transmissionRenderTarget:{},textureUnits:0};return{init:r,state:h,setupLights:l,setupLightsView:c,pushLight:a,pushShadow:o}}function r_(e){let t=new WeakMap;function n(s,r=0){let a=t.get(s),o;if(a===void 0)o=new Uu(e),t.set(s,[o]);else if(r>=a.length)o=new Uu(e),a.push(o);else o=a[r];return o}function i(){t=new WeakMap}return{get:n,dispose:i}}var a_=`void main() {
	gl_Position = vec4( position, 1.0 );
}`,o_=`uniform sampler2D shadow_pass;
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
			vec2 distribution = texture2D( shadow_pass, ( gl_FragCoord.xy + vec2( uvOffset, 0.0 ) * radius ) / resolution ).rg;
			mean += distribution.x;
			squared_mean += distribution.y * distribution.y + distribution.x * distribution.x;
		#else
			float depth = texture2D( shadow_pass, ( gl_FragCoord.xy + vec2( 0.0, uvOffset ) * radius ) / resolution ).r;
			mean += depth;
			squared_mean += depth * depth;
		#endif
	}
	mean = mean / samples;
	squared_mean = squared_mean / samples;
	float std_dev = sqrt( max( 0.0, squared_mean - mean * mean ) );
	gl_FragColor = vec4( mean, std_dev, 0.0, 1.0 );
}`,l_=[new C(1,0,0),new C(-1,0,0),new C(0,1,0),new C(0,-1,0),new C(0,0,1),new C(0,0,-1)],c_=[new C(0,-1,0),new C(0,-1,0),new C(0,0,1),new C(0,0,-1),new C(0,-1,0),new C(0,-1,0)],Fu=new Et,vr=new C,ic=new C;function h_(e,t,n){let i=new Bi,s=new ve,r=new ve,a=new Ht,o=new Gl,l=new kl,c={},h=n.maxTextureSize,d={[_i]:cn,[cn]:_i,[hn]:hn},u=new nn({defines:{VSM_SAMPLES:8},uniforms:{shadow_pass:{value:null},resolution:{value:new ve},radius:{value:4}},vertexShader:a_,fragmentShader:o_}),f=u.clone();f.defines.HORIZONTAL_PASS=1;let _=new tn;_.setAttribute("position",new en(new Float32Array([-1,-1,0.5,3,-1,0.5,-1,3,0.5]),3));let S=new Ut(_,u),p=this;this.enabled=!1,this.autoUpdate=!0,this.needsUpdate=!1,this.type=ir;let m=this.type;this.render=function(R,g,M){if(p.enabled===!1)return;if(p.autoUpdate===!1&&p.needsUpdate===!1)return;if(R.length===0)return;if(this.type===sh)Je("WebGLShadowMap: PCFSoftShadowMap has been removed. Using PCFShadowMap instead."),this.type=ir;let I=e.getRenderTarget(),B=e.getActiveCubeFace(),N=e.getActiveMipmapLevel(),G=e.state;if(G.setBlending(Gi),G.buffers.depth.getReversed()===!0)G.buffers.color.setClear(0,0,0,0);else G.buffers.color.setClear(1,1,1,1);G.buffers.depth.setTest(!0),G.setScissorTest(!1);let j=m!==this.type;if(j)g.traverse(function(A){if(A.material)if(Array.isArray(A.material))A.material.forEach((X)=>X.needsUpdate=!0);else A.material.needsUpdate=!0});for(let A=0,X=R.length;A<X;A++){let Y=R[A],z=Y.shadow;if(z===void 0){Je("WebGLShadowMap:",Y,"has no shadow.");continue}if(z.autoUpdate===!1&&z.needsUpdate===!1)continue;s.copy(z.mapSize);let oe=z.getFrameExtents();if(s.multiply(oe),r.copy(z.mapSize),s.x>h||s.y>h){if(s.x>h)r.x=Math.floor(h/oe.x),s.x=r.x*oe.x,z.mapSize.x=r.x;if(s.y>h)r.y=Math.floor(h/oe.y),s.y=r.y*oe.y,z.mapSize.y=r.y}let W=e.state.buffers.depth.getReversed();if(z.camera._reversedDepth=W,z.map===null||j===!0){if(z.map!==null){if(z.map.depthTexture!==null)z.map.depthTexture.dispose(),z.map.depthTexture=null;z.map.dispose()}if(this.type===vs){if(Y.isPointLight){Je("WebGLShadowMap: VSM shadow maps are not supported for PointLights. Use PCF or BasicShadowMap instead.");continue}z.map=new In(s.x,s.y,{format:Hi,type:Yn,minFilter:Pn,magFilter:Pn,generateMipmaps:!1}),z.map.texture.name=Y.name+".shadowMap",z.map.depthTexture=new bi(s.x,s.y,ai),z.map.depthTexture.name=Y.name+".shadowMapDepth",z.map.depthTexture.format=Ms,z.map.depthTexture.compareFunction=null,z.map.depthTexture.minFilter=xi,z.map.depthTexture.magFilter=xi}else{if(Y.isPointLight)z.map=new Fa(s.x),z.map.depthTexture=new ya(s.x,yi);else z.map=new In(s.x,s.y),z.map.depthTexture=new bi(s.x,s.y,yi);if(z.map.depthTexture.name=Y.name+".shadowMap",z.map.depthTexture.format=Ms,this.type===ir)z.map.depthTexture.compareFunction=W?yl:vl,z.map.depthTexture.minFilter=Pn,z.map.depthTexture.magFilter=Pn;else z.map.depthTexture.compareFunction=null,z.map.depthTexture.minFilter=xi,z.map.depthTexture.magFilter=xi}z.camera.updateProjectionMatrix()}if(z.map.isWebGLCubeRenderTarget!==!0&&(z.map.width!==s.x||z.map.height!==s.y))z.map.setSize(s.x,s.y);let Z=z.map.isWebGLCubeRenderTarget?6:z.getViewportCount();if(Y.isPointLight!==!0)z.updateMatrices(Y,M);let se=(z.camera.layers.mask&4294967294)!==0?z.camera.layers:M.layers;for(let Ee=0;Ee<Z;Ee++){let K=z.getCamera(Ee);if(Y.isPointLight){let{camera:ie,matrix:Ce}=z,Ue=Y.distance||ie.far;if(Ue!==ie.far)ie.far=Ue,ie.updateProjectionMatrix();vr.setFromMatrixPosition(Y.matrixWorld),ie.position.copy(vr),ic.copy(ie.position),ic.add(l_[Ee]),ie.up.copy(c_[Ee]),ie.lookAt(ic),ie.updateMatrixWorld(),Ce.makeTranslation(-vr.x,-vr.y,-vr.z),Fu.multiplyMatrices(ie.projectionMatrix,ie.matrixWorldInverse),z._frustum.setFromProjectionMatrix(Fu,ie.coordinateSystem,ie.reversedDepth)}if(z.map.isWebGLCubeRenderTarget)e.setRenderTarget(z.map,Ee),e.clear();else{if(Ee===0)e.setRenderTarget(z.map),e.clear();let ie=z.getViewport(Ee);a.set(r.x*ie.x,r.y*ie.y,r.x*ie.z,r.y*ie.w),G.viewport(a)}i=z.getFrustum(Ee),y(g,M,K,Y,se,this.type)}if(z.isPointLightShadow!==!0&&this.type===vs)b(z,M);z.needsUpdate=!1}m=this.type,p.needsUpdate=!1,e.setRenderTarget(I,B,N)};function b(R,g){let M=t.update(S);if(u.defines.VSM_SAMPLES!==R.blurSamples)u.defines.VSM_SAMPLES=R.blurSamples,f.defines.VSM_SAMPLES=R.blurSamples,u.needsUpdate=!0,f.needsUpdate=!0;if(R.mapPass===null)R.mapPass=new In(s.x,s.y,{format:Hi,type:Yn});else if(R.mapPass.width!==R.map.width||R.mapPass.height!==R.map.height)R.mapPass.setSize(R.map.width,R.map.height);u.uniforms.shadow_pass.value=R.map.depthTexture,u.uniforms.resolution.value.set(R.map.width,R.map.height),u.uniforms.radius.value=R.radius,e.setRenderTarget(R.mapPass),e.clear(),e.renderBufferDirect(g,null,M,u,S,null),f.uniforms.shadow_pass.value=R.mapPass.texture,f.uniforms.resolution.value.set(R.map.width,R.map.height),f.uniforms.radius.value=R.radius,e.setRenderTarget(R.map),e.clear(),e.renderBufferDirect(g,null,M,f,S,null)}function w(R,g,M,I){let B=null,N=M.isPointLight===!0?R.customDistanceMaterial:R.customDepthMaterial;if(N!==void 0)B=N;else if(B=M.isPointLight===!0?l:o,e.localClippingEnabled&&g.clipShadows===!0&&Array.isArray(g.clippingPlanes)&&g.clippingPlanes.length!==0||g.displacementMap&&g.displacementScale!==0||g.alphaMap&&g.alphaTest>0||g.map&&g.alphaTest>0||g.alphaToCoverage===!0){let G=B.uuid,j=g.uuid,A=c[G];if(A===void 0)A={},c[G]=A;let X=A[j];if(X===void 0)X=B.clone(),A[j]=X,g.addEventListener("dispose",E);B=X}if(B.visible=g.visible,B.wireframe=g.wireframe,I===vs)B.side=g.shadowSide!==null?g.shadowSide:g.side;else B.side=g.shadowSide!==null?g.shadowSide:d[g.side];if(B.alphaMap=g.alphaMap,B.alphaTest=g.alphaToCoverage===!0?0.5:g.alphaTest,B.map=g.map,B.clipShadows=g.clipShadows,B.clippingPlanes=g.clippingPlanes,B.clipIntersection=g.clipIntersection,B.displacementMap=g.displacementMap,B.displacementScale=g.displacementScale,B.displacementBias=g.displacementBias,B.wireframeLinewidth=g.wireframeLinewidth,B.linewidth=g.linewidth,M.isPointLight===!0&&B.isMeshDistanceMaterial===!0){let G=e.properties.get(B);G.light=M}return B}function y(R,g,M,I,B,N){if(R.visible===!1)return;if(R.layers.test(B)&&(R.isMesh||R.isLine||R.isPoints)){if((R.castShadow||R.receiveShadow&&N===vs)&&(!R.frustumCulled||R.intersectsFrustum(i))){R.modelViewMatrix.multiplyMatrices(M.matrixWorldInverse,R.matrixWorld);let A=t.update(R),X=R.material;if(Array.isArray(X)){let Y=A.groups;for(let z=0,oe=Y.length;z<oe;z++){let W=Y[z],Z=X[W.materialIndex];if(Z&&Z.visible){let se=w(R,Z,I,N);R.onBeforeShadow(e,R,g,M,A,se,W),e.renderBufferDirect(M,null,A,se,R,W),R.onAfterShadow(e,R,g,M,A,se,W)}}}else if(X.visible){let Y=w(R,X,I,N);R.onBeforeShadow(e,R,g,M,A,Y,null),e.renderBufferDirect(M,null,A,Y,R,null),R.onAfterShadow(e,R,g,M,A,Y,null)}}}let j=R.children;for(let A=0,X=j.length;A<X;A++)y(j[A],g,M,I,B,N)}function E(R){R.target.removeEventListener("dispose",E);for(let M in c){let I=c[M],B=R.target.uuid;if(B in I)I[B].dispose(),delete I[B]}}}function u_(e,t){function n(){let P=!1,J=new Ht,V=null,re=new Ht(0,0,0,0);return{setMask:function(he){if(V!==he&&!P)e.colorMask(he,he,he,he),V=he},setLocked:function(he){P=he},setClear:function(he,ue,De,Ne,ye){if(ye===!0)he*=Ne,ue*=Ne,De*=Ne;if(J.set(he,ue,De,Ne),re.equals(J)===!1)e.clearColor(he,ue,De,Ne),re.copy(J)},reset:function(){P=!1,V=null,re.set(-1,0,0,0)}}}function i(){let P=!1,J=!1,V=null,re=null,he=null;return{setReversed:function(ue){if(J!==ue){let De=t.get("EXT_clip_control");if(ue)De.clipControlEXT(De.LOWER_LEFT_EXT,De.ZERO_TO_ONE_EXT);else De.clipControlEXT(De.LOWER_LEFT_EXT,De.NEGATIVE_ONE_TO_ONE_EXT);J=ue;let Ne=he;he=null,this.setClear(Ne)}},getReversed:function(){return J},setTest:function(ue){if(ue)Me(e.DEPTH_TEST);else ft(e.DEPTH_TEST)},setMask:function(ue){if(V!==ue&&!P)e.depthMask(ue),V=ue},setFunc:function(ue){if(J)ue=eu[ue];if(re!==ue){switch(ue){case Th:e.depthFunc(e.NEVER);break;case Eh:e.depthFunc(e.ALWAYS);break;case Ah:e.depthFunc(e.LESS);break;case Eo:e.depthFunc(e.LEQUAL);break;case Rh:e.depthFunc(e.EQUAL);break;case Ch:e.depthFunc(e.GEQUAL);break;case Ph:e.depthFunc(e.GREATER);break;case Ih:e.depthFunc(e.NOTEQUAL);break;default:e.depthFunc(e.LEQUAL)}re=ue}},setLocked:function(ue){P=ue},setClear:function(ue){if(he!==ue){if(he=ue,J)ue=1-ue;e.clearDepth(ue)}},reset:function(){P=!1,V=null,re=null,he=null,J=!1}}}function s(){let P=!1,J=null,V=null,re=null,he=null,ue=null,De=null,Ne=null,ye=null;return{setTest:function(Ge){if(!P)if(Ge)Me(e.STENCIL_TEST);else ft(e.STENCIL_TEST)},setMask:function(Ge){if(J!==Ge&&!P)e.stencilMask(Ge),J=Ge},setFunc:function(Ge,st,xe){if(V!==Ge||re!==st||he!==xe)e.stencilFunc(Ge,st,xe),V=Ge,re=st,he=xe},setOp:function(Ge,st,xe){if(ue!==Ge||De!==st||Ne!==xe)e.stencilOp(Ge,st,xe),ue=Ge,De=st,Ne=xe},setLocked:function(Ge){P=Ge},setClear:function(Ge){if(ye!==Ge)e.clearStencil(Ge),ye=Ge},reset:function(){P=!1,J=null,V=null,re=null,he=null,ue=null,De=null,Ne=null,ye=null}}}let r=new n,a=new i,o=new s,l={},c=new WeakMap,h={},d={},u={},f=new WeakMap,_=[],S=null,p=!1,m=null,b=null,w=null,y=null,E=null,R=null,g=null,M=new Ve(0,0,0),I=0,B=!1,N=null,G=null,j=null,A=null,X=null,Y=e.getParameter(e.MAX_COMBINED_TEXTURE_IMAGE_UNITS),z=!1,oe=0,W=e.getParameter(e.VERSION);if(W.indexOf("WebGL")!==-1)oe=parseFloat(/^WebGL (\d)/.exec(W)[1]),z=oe>=1;else if(W.indexOf("OpenGL ES")!==-1)oe=parseFloat(/^OpenGL ES (\d)/.exec(W)[1]),z=oe>=2;let Z=null,se={},Ee=e.getParameter(e.SCISSOR_BOX),K=e.getParameter(e.VIEWPORT),ie=new Ht().fromArray(Ee),Ce=new Ht().fromArray(K);function Ue(P,J,V,re){let he=new Uint8Array(4),ue=e.createTexture();e.bindTexture(P,ue),e.texParameteri(P,e.TEXTURE_MIN_FILTER,e.NEAREST),e.texParameteri(P,e.TEXTURE_MAG_FILTER,e.NEAREST);for(let De=0;De<V;De++)if(P===e.TEXTURE_3D||P===e.TEXTURE_2D_ARRAY)e.texImage3D(J,0,e.RGBA,1,1,re,0,e.RGBA,e.UNSIGNED_BYTE,he);else e.texImage2D(J+De,0,e.RGBA,1,1,0,e.RGBA,e.UNSIGNED_BYTE,he);return ue}let Fe={};Fe[e.TEXTURE_2D]=Ue(e.TEXTURE_2D,e.TEXTURE_2D,1),Fe[e.TEXTURE_CUBE_MAP]=Ue(e.TEXTURE_CUBE_MAP,e.TEXTURE_CUBE_MAP_POSITIVE_X,6),Fe[e.TEXTURE_2D_ARRAY]=Ue(e.TEXTURE_2D_ARRAY,e.TEXTURE_2D_ARRAY,1,1),Fe[e.TEXTURE_3D]=Ue(e.TEXTURE_3D,e.TEXTURE_3D,1,1),r.setClear(0,0,0,1),a.setClear(1),o.setClear(0),Me(e.DEPTH_TEST),a.setFunc(Eo),Te(!1),ze(bo),Me(e.CULL_FACE),de(Gi);function Me(P){if(h[P]!==!0)e.enable(P),h[P]=!0}function ft(P){if(h[P]!==!1)e.disable(P),h[P]=!1}function at(P,J){if(u[P]!==J){if(e.bindFramebuffer(P,J),u[P]=J,P===e.DRAW_FRAMEBUFFER)u[e.FRAMEBUFFER]=J;if(P===e.FRAMEBUFFER)u[e.DRAW_FRAMEBUFFER]=J;return!0}return!1}function Xe(P,J){let V=_,re=!1;if(P){if(V=f.get(J),V===void 0)V=[],f.set(J,V);let he=P.textures;if(V.length!==he.length||V[0]!==e.COLOR_ATTACHMENT0){for(let ue=0,De=he.length;ue<De;ue++)V[ue]=e.COLOR_ATTACHMENT0+ue;V.length=he.length,re=!0}}else if(V[0]!==e.BACK)V[0]=e.BACK,re=!0;if(re)e.drawBuffers(V)}function ht(P){if(S!==P)return e.useProgram(P),S=P,!0;return!1}let ee={[ys]:e.FUNC_ADD,[ah]:e.FUNC_SUBTRACT,[oh]:e.FUNC_REVERSE_SUBTRACT};ee[lh]=e.MIN,ee[ch]=e.MAX;let ce={[hh]:e.ZERO,[uh]:e.ONE,[dh]:e.SRC_COLOR,[ph]:e.SRC_ALPHA,[yh]:e.SRC_ALPHA_SATURATE,[xh]:e.DST_COLOR,[gh]:e.DST_ALPHA,[fh]:e.ONE_MINUS_SRC_COLOR,[mh]:e.ONE_MINUS_SRC_ALPHA,[vh]:e.ONE_MINUS_DST_COLOR,[_h]:e.ONE_MINUS_DST_ALPHA,[Sh]:e.CONSTANT_COLOR,[Mh]:e.ONE_MINUS_CONSTANT_COLOR,[bh]:e.CONSTANT_ALPHA,[wh]:e.ONE_MINUS_CONSTANT_ALPHA};function de(P,J,V,re,he,ue,De,Ne,ye,Ge){if(P===Gi){if(p===!0)ft(e.BLEND),p=!1;return}if(p===!1)Me(e.BLEND),p=!0;if(P!==rh){if(P!==m||Ge!==B){if(b!==ys||E!==ys)e.blendEquation(e.FUNC_ADD),b=ys,E=ys;if(Ge)switch(P){case Cn:e.blendFuncSeparate(e.ONE,e.ONE_MINUS_SRC_ALPHA,e.ONE,e.ONE_MINUS_SRC_ALPHA);break;case qn:e.blendFunc(e.ONE,e.ONE);break;case wo:e.blendFuncSeparate(e.ZERO,e.ONE_MINUS_SRC_COLOR,e.ZERO,e.ONE);break;case To:e.blendFuncSeparate(e.DST_COLOR,e.ONE_MINUS_SRC_ALPHA,e.ZERO,e.ONE);break;default:Ke("WebGLState: Invalid blending: ",P);break}else switch(P){case Cn:e.blendFuncSeparate(e.SRC_ALPHA,e.ONE_MINUS_SRC_ALPHA,e.ONE,e.ONE_MINUS_SRC_ALPHA);break;case qn:e.blendFuncSeparate(e.SRC_ALPHA,e.ONE,e.ONE,e.ONE);break;case wo:Ke("WebGLState: SubtractiveBlending requires material.premultipliedAlpha = true");break;case To:Ke("WebGLState: MultiplyBlending requires material.premultipliedAlpha = true");break;default:Ke("WebGLState: Invalid blending: ",P);break}w=null,y=null,R=null,g=null,M.set(0,0,0),I=0,m=P,B=Ge}return}if(he=he||J,ue=ue||V,De=De||re,J!==b||he!==E)e.blendEquationSeparate(ee[J],ee[he]),b=J,E=he;if(V!==w||re!==y||ue!==R||De!==g)e.blendFuncSeparate(ce[V],ce[re],ce[ue],ce[De]),w=V,y=re,R=ue,g=De;if(Ne.equals(M)===!1||ye!==I)e.blendColor(Ne.r,Ne.g,Ne.b,ye),M.copy(Ne),I=ye;m=P,B=!1}function we(P,J){P.side===hn?ft(e.CULL_FACE):Me(e.CULL_FACE);let V=P.side===cn;if(J)V=!V;Te(V),P.blending===Cn&&P.transparent===!1?de(Gi):de(P.blending,P.blendEquation,P.blendSrc,P.blendDst,P.blendEquationAlpha,P.blendSrcAlpha,P.blendDstAlpha,P.blendColor,P.blendAlpha,P.premultipliedAlpha),a.setFunc(P.depthFunc),a.setTest(P.depthTest),a.setMask(P.depthWrite),r.setMask(P.colorWrite);let re=P.stencilWrite;if(o.setTest(re),re)o.setMask(P.stencilWriteMask),o.setFunc(P.stencilFunc,P.stencilRef,P.stencilFuncMask),o.setOp(P.stencilFail,P.stencilZFail,P.stencilZPass);$e(P.polygonOffset,P.polygonOffsetFactor,P.polygonOffsetUnits),P.alphaToCoverage===!0?Me(e.SAMPLE_ALPHA_TO_COVERAGE):ft(e.SAMPLE_ALPHA_TO_COVERAGE)}function Te(P){if(N!==P){if(P)e.frontFace(e.CW);else e.frontFace(e.CCW);N=P}}function ze(P){if(P!==nh){if(Me(e.CULL_FACE),P!==G)if(P===bo)e.cullFace(e.BACK);else if(P===ih)e.cullFace(e.FRONT);else e.cullFace(e.FRONT_AND_BACK)}else ft(e.CULL_FACE);G=P}function Oe(P){if(P!==j){if(z)e.lineWidth(P);j=P}}function $e(P,J,V){if(P){if(Me(e.POLYGON_OFFSET_FILL),A!==J||X!==V){if(A=J,X=V,a.getReversed())J=-J,V=-V;e.polygonOffset(J,V)}}else ft(e.POLYGON_OFFSET_FILL)}function rt(P){if(P)Me(e.SCISSOR_TEST);else ft(e.SCISSOR_TEST)}function xt(P){if(P===void 0)P=e.TEXTURE0+Y-1;if(Z!==P)e.activeTexture(P),Z=P}function D(P,J,V){if(V===void 0)if(Z===null)V=e.TEXTURE0+Y-1;else V=Z;let re=se[V];if(re===void 0)re={type:void 0,texture:void 0},se[V]=re;if(re.type!==P||re.texture!==J){if(Z!==V)e.activeTexture(V),Z=V;e.bindTexture(P,J||Fe[P]),re.type=P,re.texture=J}}function Wt(){let P=se[Z];if(P!==void 0&&P.type!==void 0)e.bindTexture(P.type,null),P.type=void 0,P.texture=void 0}function tt(){try{e.compressedTexImage2D(...arguments)}catch(P){Ke("WebGLState:",P)}}function Ft(){try{e.compressedTexImage3D(...arguments)}catch(P){Ke("WebGLState:",P)}}function _e(){try{e.texSubImage2D(...arguments)}catch(P){Ke("WebGLState:",P)}}function St(){try{e.texSubImage3D(...arguments)}catch(P){Ke("WebGLState:",P)}}function We(){try{e.compressedTexSubImage2D(...arguments)}catch(P){Ke("WebGLState:",P)}}function qe(){try{e.compressedTexSubImage3D(...arguments)}catch(P){Ke("WebGLState:",P)}}function Pt(){try{e.texStorage2D(...arguments)}catch(P){Ke("WebGLState:",P)}}function T(){try{e.texStorage3D(...arguments)}catch(P){Ke("WebGLState:",P)}}function x(){try{e.texImage2D(...arguments)}catch(P){Ke("WebGLState:",P)}}function O(){try{e.texImage3D(...arguments)}catch(P){Ke("WebGLState:",P)}}function ne(P){if(d[P]!==void 0)return d[P];else return e.getParameter(P)}function te(P,J){if(d[P]!==J)e.pixelStorei(P,J),d[P]=J}function le(P){if(ie.equals(P)===!1)e.scissor(P.x,P.y,P.z,P.w),ie.copy(P)}function fe(P){if(Ce.equals(P)===!1)e.viewport(P.x,P.y,P.z,P.w),Ce.copy(P)}function H(P,J){let V=c.get(J);if(V===void 0)V=new WeakMap,c.set(J,V);let re=V.get(P);if(re===void 0)re=e.getUniformBlockIndex(J,P.name),e.uniformBlockBinding(J,re,re),V.set(P,re)}function Q(P,J,V){let he=c.get(J).get(P);if(l[he]!==V)e.bindBufferBase(e.UNIFORM_BUFFER,he,V),l[he]=V}function pe(){e.disable(e.BLEND),e.disable(e.CULL_FACE),e.disable(e.DEPTH_TEST),e.disable(e.POLYGON_OFFSET_FILL),e.disable(e.SCISSOR_TEST),e.disable(e.STENCIL_TEST),e.disable(e.SAMPLE_ALPHA_TO_COVERAGE),e.blendEquation(e.FUNC_ADD),e.blendFunc(e.ONE,e.ZERO),e.blendFuncSeparate(e.ONE,e.ZERO,e.ONE,e.ZERO),e.blendColor(0,0,0,0),e.colorMask(!0,!0,!0,!0),e.clearColor(0,0,0,0),e.depthMask(!0),e.depthFunc(e.LESS),a.setReversed(!1),e.clearDepth(1),e.stencilMask(4294967295),e.stencilFunc(e.ALWAYS,0,4294967295),e.stencilOp(e.KEEP,e.KEEP,e.KEEP),e.clearStencil(0),e.cullFace(e.BACK),e.frontFace(e.CCW),e.polygonOffset(0,0),e.activeTexture(e.TEXTURE0),e.bindFramebuffer(e.FRAMEBUFFER,null),e.bindFramebuffer(e.DRAW_FRAMEBUFFER,null),e.bindFramebuffer(e.READ_FRAMEBUFFER,null),e.useProgram(null),e.lineWidth(1),e.scissor(0,0,e.canvas.width,e.canvas.height),e.viewport(0,0,e.canvas.width,e.canvas.height),e.pixelStorei(e.PACK_ALIGNMENT,4),e.pixelStorei(e.UNPACK_ALIGNMENT,4),e.pixelStorei(e.UNPACK_FLIP_Y_WEBGL,!1),e.pixelStorei(e.UNPACK_PREMULTIPLY_ALPHA_WEBGL,!1),e.pixelStorei(e.UNPACK_COLORSPACE_CONVERSION_WEBGL,e.BROWSER_DEFAULT_WEBGL),e.pixelStorei(e.PACK_ROW_LENGTH,0),e.pixelStorei(e.PACK_SKIP_PIXELS,0),e.pixelStorei(e.PACK_SKIP_ROWS,0),e.pixelStorei(e.UNPACK_ROW_LENGTH,0),e.pixelStorei(e.UNPACK_IMAGE_HEIGHT,0),e.pixelStorei(e.UNPACK_SKIP_PIXELS,0),e.pixelStorei(e.UNPACK_SKIP_ROWS,0),e.pixelStorei(e.UNPACK_SKIP_IMAGES,0),h={},d={},Z=null,se={},u={},l={},f=new WeakMap,_=[],S=null,p=!1,m=null,b=null,w=null,y=null,E=null,R=null,g=null,M=new Ve(0,0,0),I=0,B=!1,N=null,G=null,j=null,A=null,X=null,ie.set(0,0,e.canvas.width,e.canvas.height),Ce.set(0,0,e.canvas.width,e.canvas.height),r.reset(),a.reset(),o.reset()}return{buffers:{color:r,depth:a,stencil:o},enable:Me,disable:ft,bindFramebuffer:at,drawBuffers:Xe,useProgram:ht,setBlending:de,setMaterial:we,setFlipSided:Te,setCullFace:ze,setLineWidth:Oe,setPolygonOffset:$e,setScissorTest:rt,activeTexture:xt,bindTexture:D,unbindTexture:Wt,compressedTexImage2D:tt,compressedTexImage3D:Ft,texImage2D:x,texImage3D:O,pixelStorei:te,getParameter:ne,updateUBOMapping:H,uniformBlockBinding:Q,texStorage2D:Pt,texStorage3D:T,texSubImage2D:_e,texSubImage3D:St,compressedTexSubImage2D:We,compressedTexSubImage3D:qe,scissor:le,viewport:fe,reset:pe}}function d_(e,t,n,i,s,r,a){let o=t.has("WEBGL_multisampled_render_to_texture")?t.get("WEBGL_multisampled_render_to_texture"):null,l=typeof navigator>"u"?!1:/OculusBrowser/g.test(navigator.userAgent),c=new ve,h=new WeakMap,d=new Set,u,f=new WeakMap,_=new Set,S=new FinalizationRegistry((T)=>_.delete(T)),p=!1;try{p=typeof OffscreenCanvas<"u"&&new OffscreenCanvas(1,1).getContext("2d")!==null}catch(T){}function m(T,x){return p?new OffscreenCanvas(T,x):js("canvas")}function b(T,x,O){let ne=1,te=Pt(T);if(te.width>O||te.height>O)ne=O/Math.max(te.width,te.height);if(ne<1)if(typeof HTMLImageElement<"u"&&T instanceof HTMLImageElement||typeof HTMLCanvasElement<"u"&&T instanceof HTMLCanvasElement||typeof ImageBitmap<"u"&&T instanceof ImageBitmap||typeof VideoFrame<"u"&&T instanceof VideoFrame){let le=Math.floor(ne*te.width),fe=Math.floor(ne*te.height);if(u===void 0)u=m(le,fe);let H=x?m(le,fe):u;return H.width=le,H.height=fe,H.getContext("2d").drawImage(T,0,0,le,fe),Je("WebGLRenderer: Texture has been resized from ("+te.width+"x"+te.height+") to ("+le+"x"+fe+")."),H}else{if("data"in T)Je("WebGLRenderer: Image in DataTexture is too big ("+te.width+"x"+te.height+").");return T}return T}function w(T){return T.generateMipmaps}function y(T){e.generateMipmap(T)}function E(T){if(T.isWebGLCubeRenderTarget)return e.TEXTURE_CUBE_MAP;if(T.isWebGL3DRenderTarget)return e.TEXTURE_3D;if(T.isWebGLArrayRenderTarget||T.isCompressedArrayTexture)return e.TEXTURE_2D_ARRAY;return e.TEXTURE_2D}function R(T,x,O,ne,te,le=!1){if(T!==null){if(e[T]!==void 0)return e[T];Je("WebGLRenderer: Attempt to use non-existing WebGL internal format '"+T+"'")}let fe;if(ne){if(fe=t.get("EXT_texture_norm16"),!fe)Je("WebGLRenderer: Unable to use normalized textures without EXT_texture_norm16 extension")}let H=x;if(x===e.RED){if(O===e.FLOAT)H=e.R32F;if(O===e.HALF_FLOAT)H=e.R16F;if(O===e.UNSIGNED_BYTE)H=e.R8;if(O===e.UNSIGNED_SHORT&&fe)H=fe.R16_EXT;if(O===e.SHORT&&fe)H=fe.R16_SNORM_EXT}if(x===e.RED_INTEGER){if(O===e.UNSIGNED_BYTE)H=e.R8UI;if(O===e.UNSIGNED_SHORT)H=e.R16UI;if(O===e.UNSIGNED_INT)H=e.R32UI;if(O===e.BYTE)H=e.R8I;if(O===e.SHORT)H=e.R16I;if(O===e.INT)H=e.R32I}if(x===e.RG){if(O===e.FLOAT)H=e.RG32F;if(O===e.HALF_FLOAT)H=e.RG16F;if(O===e.UNSIGNED_BYTE)H=e.RG8;if(O===e.UNSIGNED_SHORT&&fe)H=fe.RG16_EXT;if(O===e.SHORT&&fe)H=fe.RG16_SNORM_EXT}if(x===e.RG_INTEGER){if(O===e.UNSIGNED_BYTE)H=e.RG8UI;if(O===e.UNSIGNED_SHORT)H=e.RG16UI;if(O===e.UNSIGNED_INT)H=e.RG32UI;if(O===e.BYTE)H=e.RG8I;if(O===e.SHORT)H=e.RG16I;if(O===e.INT)H=e.RG32I}if(x===e.RGB_INTEGER){if(O===e.UNSIGNED_BYTE)H=e.RGB8UI;if(O===e.UNSIGNED_SHORT)H=e.RGB16UI;if(O===e.UNSIGNED_INT)H=e.RGB32UI;if(O===e.BYTE)H=e.RGB8I;if(O===e.SHORT)H=e.RGB16I;if(O===e.INT)H=e.RGB32I}if(x===e.RGBA_INTEGER){if(O===e.UNSIGNED_BYTE)H=e.RGBA8UI;if(O===e.UNSIGNED_SHORT)H=e.RGBA16UI;if(O===e.UNSIGNED_INT)H=e.RGBA32UI;if(O===e.BYTE)H=e.RGBA8I;if(O===e.SHORT)H=e.RGBA16I;if(O===e.INT)H=e.RGBA32I}if(x===e.RGB){if(O===e.UNSIGNED_SHORT&&fe)H=fe.RGB16_EXT;if(O===e.SHORT&&fe)H=fe.RGB16_SNORM_EXT;if(O===e.UNSIGNED_INT_5_9_9_9_REV)H=e.RGB9_E5;if(O===e.UNSIGNED_INT_10F_11F_11F_REV)H=e.R11F_G11F_B10F}if(x===e.RGBA){let Q=le?xl:mt.getTransfer(te);if(O===e.FLOAT)H=e.RGBA32F;if(O===e.HALF_FLOAT)H=e.RGBA16F;if(O===e.UNSIGNED_BYTE)H=Q===At?e.SRGB8_ALPHA8:e.RGBA8;if(O===e.UNSIGNED_SHORT&&fe)H=fe.RGBA16_EXT;if(O===e.SHORT&&fe)H=fe.RGBA16_SNORM_EXT;if(O===e.UNSIGNED_SHORT_4_4_4_4)H=e.RGBA4;if(O===e.UNSIGNED_SHORT_5_5_5_1)H=e.RGB5_A1}if(H===e.R16F||H===e.R32F||H===e.RG16F||H===e.RG32F||H===e.RGBA16F||H===e.RGBA32F)t.get("EXT_color_buffer_float");return H}function g(T,x){let O;if(T){if(x===null||x===yi||x===ki)O=e.DEPTH24_STENCIL8;else if(x===ai)O=e.DEPTH32F_STENCIL8;else if(x===ar)O=e.DEPTH24_STENCIL8,Je("DepthTexture: 16 bit depth attachment is not supported with stencil. Using 24-bit attachment.")}else if(x===null||x===yi||x===ki)O=e.DEPTH_COMPONENT24;else if(x===ai)O=e.DEPTH_COMPONENT32F;else if(x===ar)O=e.DEPTH_COMPONENT16;return O}function M(T,x){if(w(T)===!0||T.isFramebufferTexture&&T.minFilter!==xi&&T.minFilter!==Pn)return Math.log2(Math.max(x.width,x.height))+1;else if(T.mipmaps.length>0)return T.mipmaps.length;else if(T.isCompressedTexture&&Array.isArray(T.image))return x.mipmaps.length;else return 1}function I(T){let x=new WeakRef(T);i.get(T).__ref=x,_.add(x),S.register(T,x,x)}function B(T){let x=i.get(T).__ref;if(x===void 0)return;_.delete(x),S.unregister(x)}function N(T){j(T.target)}function G(T){A(T.target)}function j(T){if(T.removeEventListener("dispose",N),B(T),Y(T),T.isVideoTexture)h.delete(T);if(T.isHTMLTexture)d.delete(T)}function A(T){T.removeEventListener("dispose",G),B(T),oe(T)}function X(){for(let T of _){let x=T.deref();if(x===void 0)continue;if(x.isRenderTarget===!0)A(x);else j(x)}_.clear(),d.clear()}function Y(T){let x=i.get(T);if(x.__webglInit===void 0)return;let O=T.source,ne=f.get(O);if(ne){let te=ne[x.__cacheKey];if(te.usedTimes--,te.usedTimes===0)z(T);if(Object.keys(ne).length===0)f.delete(O)}i.remove(T)}function z(T){let x=i.get(T);e.deleteTexture(x.__webglTexture);let O=T.source,ne=f.get(O);delete ne[x.__cacheKey],a.memory.textures--}function oe(T){let x=i.get(T);if(x.__depthDisposeCallback)x.__depthDisposeCallback();let O=T.depthTexture;if(O&&O.renderTarget===T)j(O);if(T.isWebGLCubeRenderTarget)for(let te=0;te<6;te++){if(Array.isArray(x.__webglFramebuffer[te]))for(let le=0;le<x.__webglFramebuffer[te].length;le++)e.deleteFramebuffer(x.__webglFramebuffer[te][le]);else e.deleteFramebuffer(x.__webglFramebuffer[te]);if(x.__webglDepthbuffer)e.deleteRenderbuffer(x.__webglDepthbuffer[te])}else{if(Array.isArray(x.__webglFramebuffer))for(let te=0;te<x.__webglFramebuffer.length;te++)e.deleteFramebuffer(x.__webglFramebuffer[te]);else e.deleteFramebuffer(x.__webglFramebuffer);if(x.__webglDepthbuffer)e.deleteRenderbuffer(x.__webglDepthbuffer);if(x.__webglMultisampledFramebuffer)e.deleteFramebuffer(x.__webglMultisampledFramebuffer);if(x.__webglColorRenderbuffer){for(let te=0;te<x.__webglColorRenderbuffer.length;te++)if(x.__webglColorRenderbuffer[te])e.deleteRenderbuffer(x.__webglColorRenderbuffer[te])}if(x.__webglDepthRenderbuffer)e.deleteRenderbuffer(x.__webglDepthRenderbuffer)}let ne=T.textures;for(let te=0,le=ne.length;te<le;te++){let fe=i.get(ne[te]);if(fe.__webglTexture)e.deleteTexture(fe.__webglTexture),a.memory.textures--;i.remove(ne[te])}i.remove(T)}let W=0;function Z(){W=0}function se(){return W}function Ee(T){W=T}function K(){let T=W;if(T>=s.maxTextures)Je("WebGLTextures: Trying to use "+(T+1)+" texture units while this GPU supports only "+s.maxTextures);return W+=1,T}function ie(T){let x=[];return x.push(T.wrapS),x.push(T.wrapT),x.push(T.wrapR||0),x.push(T.magFilter),x.push(T.minFilter),x.push(T.anisotropy),x.push(T.internalFormat),x.push(T.format),x.push(T.type),x.push(T.generateMipmaps),x.push(T.mipmapsAutoUpdate),x.push(T.premultiplyAlpha),x.push(T.flipY),x.push(T.unpackAlignment),x.push(T.colorSpace),x.join()}function Ce(T,x){let O=i.get(T);if(T.isVideoTexture)We(T);if(T.isRenderTargetTexture===!1&&T.isExternalTexture!==!0&&T.version>0&&O.__version!==T.version){let ne=T.image;if(ne===null)Je("WebGLRenderer: Texture marked for update but no image data found.");else if(ne.complete===!1)Je("WebGLRenderer: Texture marked for update but image is incomplete");else{we(O,T,x);return}}else if(T.isExternalTexture)O.__webglTexture=T.sourceTexture?T.sourceTexture:null;n.bindTexture(e.TEXTURE_2D,O.__webglTexture,e.TEXTURE0+x)}function Ue(T,x){let O=i.get(T);if(T.isRenderTargetTexture===!1&&T.version>0&&O.__version!==T.version){we(O,T,x);return}else if(T.isExternalTexture)O.__webglTexture=T.sourceTexture?T.sourceTexture:null;n.bindTexture(e.TEXTURE_2D_ARRAY,O.__webglTexture,e.TEXTURE0+x)}function Fe(T,x){let O=i.get(T);if(T.isRenderTargetTexture===!1&&T.version>0&&O.__version!==T.version){we(O,T,x);return}n.bindTexture(e.TEXTURE_3D,O.__webglTexture,e.TEXTURE0+x)}function Me(T,x){let O=i.get(T);if(T.version>0&&O.__version!==T.version){Te(O,T,x);return}n.bindTexture(e.TEXTURE_CUBE_MAP,O.__webglTexture,e.TEXTURE0+x)}let ft={[Uh]:e.REPEAT,[aa]:e.CLAMP_TO_EDGE,[Fh]:e.MIRRORED_REPEAT},at={[xi]:e.NEAREST,[Oh]:e.NEAREST_MIPMAP_NEAREST,[rr]:e.NEAREST_MIPMAP_LINEAR,[Pn]:e.LINEAR,[oa]:e.LINEAR_MIPMAP_NEAREST,[vi]:e.LINEAR_MIPMAP_LINEAR},Xe={[qh]:e.NEVER,[Sl]:e.ALWAYS,[Zh]:e.LESS,[vl]:e.LEQUAL,[Yh]:e.EQUAL,[yl]:e.GEQUAL,[Jh]:e.GREATER,[$h]:e.NOTEQUAL};function ht(T,x){if(x.type===ai&&t.has("OES_texture_float_linear")===!1&&(x.magFilter===Pn||x.magFilter===oa||x.magFilter===rr||x.magFilter===vi||x.minFilter===Pn||x.minFilter===oa||x.minFilter===rr||x.minFilter===vi))Je("WebGLRenderer: Unable to use linear filtering with floating point textures. OES_texture_float_linear not supported on this device.");if(e.texParameteri(T,e.TEXTURE_WRAP_S,ft[x.wrapS]),e.texParameteri(T,e.TEXTURE_WRAP_T,ft[x.wrapT]),T===e.TEXTURE_3D||T===e.TEXTURE_2D_ARRAY)e.texParameteri(T,e.TEXTURE_WRAP_R,ft[x.wrapR]);if(e.texParameteri(T,e.TEXTURE_MAG_FILTER,at[x.magFilter]),e.texParameteri(T,e.TEXTURE_MIN_FILTER,at[x.minFilter]),x.compareFunction)e.texParameteri(T,e.TEXTURE_COMPARE_MODE,e.COMPARE_REF_TO_TEXTURE),e.texParameteri(T,e.TEXTURE_COMPARE_FUNC,Xe[x.compareFunction]);if(t.has("EXT_texture_filter_anisotropic")===!0){if(x.magFilter===xi)return;if(x.minFilter!==rr&&x.minFilter!==vi)return;if(x.type===ai&&t.has("OES_texture_float_linear")===!1)return;if(x.anisotropy>1||i.get(x).__currentAnisotropy){let O=t.get("EXT_texture_filter_anisotropic");e.texParameterf(T,O.TEXTURE_MAX_ANISOTROPY_EXT,Math.min(x.anisotropy,s.getMaxAnisotropy())),i.get(x).__currentAnisotropy=x.anisotropy}}}function ee(T,x){let O=!1;if(T.__webglInit===void 0)T.__webglInit=!0,x.addEventListener("dispose",N),I(x);let ne=x.source,te=f.get(ne);if(te===void 0)te={},f.set(ne,te);let le=ie(x);if(le!==T.__cacheKey){if(te[le]===void 0)te[le]={texture:e.createTexture(),usedTimes:0},a.memory.textures++,O=!0;te[le].usedTimes++;let fe=te[T.__cacheKey];if(fe!==void 0){if(te[T.__cacheKey].usedTimes--,fe.usedTimes===0)z(x)}T.__cacheKey=le,T.__webglTexture=te[le].texture}return O}function ce(T,x,O){return Math.floor(Math.floor(T/O)/x)}function de(T,x,O,ne){let le=T.updateRanges;if(le.length===0)n.texSubImage2D(e.TEXTURE_2D,0,0,0,x.width,x.height,O,ne,x.data);else{le.sort((P,J)=>P.start-J.start);let fe=0;for(let P=1;P<le.length;P++){let J=le[fe],V=le[P],re=J.start+J.count,he=ce(V.start,x.width,4),ue=ce(J.start,x.width,4);if(V.start<=re+1&&he===ue&&ce(V.start+V.count-1,x.width,4)===he)J.count=Math.max(J.count,V.start+V.count-J.start);else++fe,le[fe]=V}le.length=fe+1;let H=n.getParameter(e.UNPACK_ROW_LENGTH),Q=n.getParameter(e.UNPACK_SKIP_PIXELS),pe=n.getParameter(e.UNPACK_SKIP_ROWS);n.pixelStorei(e.UNPACK_ROW_LENGTH,x.width);for(let P=0,J=le.length;P<J;P++){let V=le[P],re=Math.floor(V.start/4),he=Math.ceil(V.count/4),ue=re%x.width,De=Math.floor(re/x.width),Ne=he,ye=1;n.pixelStorei(e.UNPACK_SKIP_PIXELS,ue),n.pixelStorei(e.UNPACK_SKIP_ROWS,De),n.texSubImage2D(e.TEXTURE_2D,0,ue,De,Ne,1,O,ne,x.data)}T.clearUpdateRanges(),n.pixelStorei(e.UNPACK_ROW_LENGTH,H),n.pixelStorei(e.UNPACK_SKIP_PIXELS,Q),n.pixelStorei(e.UNPACK_SKIP_ROWS,pe)}}function we(T,x,O){let ne=e.TEXTURE_2D;if(x.isDataArrayTexture||x.isCompressedArrayTexture)ne=e.TEXTURE_2D_ARRAY;if(x.isData3DTexture)ne=e.TEXTURE_3D;let te=ee(T,x),le=x.source;n.bindTexture(ne,T.__webglTexture,e.TEXTURE0+O);let fe=i.get(le);if(le.version!==fe.__version||te===!0){if(n.activeTexture(e.TEXTURE0+O),(typeof ImageBitmap<"u"&&x.image instanceof ImageBitmap)===!1){let ye=mt.getPrimaries(mt.workingColorSpace),Ge=x.colorSpace===Wi?null:mt.getPrimaries(x.colorSpace),st=x.colorSpace===Wi||ye===Ge?e.NONE:e.BROWSER_DEFAULT_WEBGL;n.pixelStorei(e.UNPACK_FLIP_Y_WEBGL,x.flipY),n.pixelStorei(e.UNPACK_PREMULTIPLY_ALPHA_WEBGL,x.premultiplyAlpha),n.pixelStorei(e.UNPACK_COLORSPACE_CONVERSION_WEBGL,st)}n.pixelStorei(e.UNPACK_ALIGNMENT,x.unpackAlignment);let Q=b(x.image,!1,s.maxTextureSize);Q=qe(x,Q);let pe=r.convert(x.format,x.colorSpace),P=r.convert(x.type),J=R(x.internalFormat,pe,P,x.normalized,x.colorSpace,x.isVideoTexture);ht(ne,x);let V,re=x.mipmaps,he=x.isVideoTexture!==!0,ue=fe.__version===void 0||te===!0,De=le.dataReady,Ne=M(x,Q);if(x.isDepthTexture){if(J=g(x.format===Si,x.type),ue)if(he)n.texStorage2D(e.TEXTURE_2D,1,J,Q.width,Q.height);else n.texImage2D(e.TEXTURE_2D,0,J,Q.width,Q.height,0,pe,P,null)}else if(x.isDataTexture)if(re.length>0){if(he&&ue)n.texStorage2D(e.TEXTURE_2D,Ne,J,re[0].width,re[0].height);for(let ye=0,Ge=re.length;ye<Ge;ye++)if(V=re[ye],he){if(De)n.texSubImage2D(e.TEXTURE_2D,ye,0,0,V.width,V.height,pe,P,V.data)}else n.texImage2D(e.TEXTURE_2D,ye,J,V.width,V.height,0,pe,P,V.data);x.generateMipmaps=!1}else if(he){if(ue)n.texStorage2D(e.TEXTURE_2D,Ne,J,Q.width,Q.height);if(De)de(x,Q,pe,P)}else n.texImage2D(e.TEXTURE_2D,0,J,Q.width,Q.height,0,pe,P,Q.data);else if(x.isCompressedTexture)if(x.isCompressedArrayTexture){if(he&&ue)n.texStorage3D(e.TEXTURE_2D_ARRAY,Ne,J,re[0].width,re[0].height,Q.depth);for(let ye=0,Ge=re.length;ye<Ge;ye++)if(V=re[ye],x.format!==oi)if(pe!==null)if(he){if(De)if(x.layerUpdates.size>0){let st=tc(V.width,V.height,x.format,x.type);for(let xe of x.layerUpdates){let gt=V.data.subarray(xe*st/V.data.BYTES_PER_ELEMENT,(xe+1)*st/V.data.BYTES_PER_ELEMENT);n.compressedTexSubImage3D(e.TEXTURE_2D_ARRAY,ye,0,0,xe,V.width,V.height,1,pe,gt)}}else n.compressedTexSubImage3D(e.TEXTURE_2D_ARRAY,ye,0,0,0,V.width,V.height,Q.depth,pe,V.data)}else n.compressedTexImage3D(e.TEXTURE_2D_ARRAY,ye,J,V.width,V.height,Q.depth,0,V.data,0,0);else Je("WebGLRenderer: Attempt to load unsupported compressed texture format in .uploadTexture()");else if(he){if(De)n.texSubImage3D(e.TEXTURE_2D_ARRAY,ye,0,0,0,V.width,V.height,Q.depth,pe,P,V.data)}else n.texImage3D(e.TEXTURE_2D_ARRAY,ye,J,V.width,V.height,Q.depth,0,pe,P,V.data);if(x.layerUpdates.size>0)x.clearLayerUpdates()}else{if(he&&ue)n.texStorage2D(e.TEXTURE_2D,Ne,J,re[0].width,re[0].height);for(let ye=0,Ge=re.length;ye<Ge;ye++)if(V=re[ye],x.format!==oi)if(pe!==null)if(he){if(De)n.compressedTexSubImage2D(e.TEXTURE_2D,ye,0,0,V.width,V.height,pe,V.data)}else n.compressedTexImage2D(e.TEXTURE_2D,ye,J,V.width,V.height,0,V.data);else Je("WebGLRenderer: Attempt to load unsupported compressed texture format in .uploadTexture()");else if(he){if(De)n.texSubImage2D(e.TEXTURE_2D,ye,0,0,V.width,V.height,pe,P,V.data)}else n.texImage2D(e.TEXTURE_2D,ye,J,V.width,V.height,0,pe,P,V.data)}else if(x.isDataArrayTexture)if(he){if(ue)n.texStorage3D(e.TEXTURE_2D_ARRAY,Ne,J,Q.width,Q.height,Q.depth);if(De)if(x.layerUpdates.size>0){let ye=tc(Q.width,Q.height,x.format,x.type);for(let Ge of x.layerUpdates){let st=Q.data.subarray(Ge*ye/Q.data.BYTES_PER_ELEMENT,(Ge+1)*ye/Q.data.BYTES_PER_ELEMENT);n.texSubImage3D(e.TEXTURE_2D_ARRAY,0,0,0,Ge,Q.width,Q.height,1,pe,P,st)}x.clearLayerUpdates()}else n.texSubImage3D(e.TEXTURE_2D_ARRAY,0,0,0,0,Q.width,Q.height,Q.depth,pe,P,Q.data)}else n.texImage3D(e.TEXTURE_2D_ARRAY,0,J,Q.width,Q.height,Q.depth,0,pe,P,Q.data);else if(x.isData3DTexture)if(he){if(ue)n.texStorage3D(e.TEXTURE_3D,Ne,J,Q.width,Q.height,Q.depth);if(De)n.texSubImage3D(e.TEXTURE_3D,0,0,0,0,Q.width,Q.height,Q.depth,pe,P,Q.data)}else n.texImage3D(e.TEXTURE_3D,0,J,Q.width,Q.height,Q.depth,0,pe,P,Q.data);else if(x.isFramebufferTexture){if(ue)if(he)n.texStorage2D(e.TEXTURE_2D,Ne,J,Q.width,Q.height);else{let ye=Q.width,Ge=Q.height;for(let st=0;st<Ne;st++)n.texImage2D(e.TEXTURE_2D,st,J,ye,Ge,0,pe,P,null),ye>>=1,Ge>>=1}}else if(x.isHTMLTexture){if("texElementImage2D"in e){let ye=e.canvas;if(!ye.hasAttribute("layoutsubtree"))ye.setAttribute("layoutsubtree","true");if(Q.parentNode!==ye){ye.appendChild(Q),d.add(x),ye.onpaint=(Ge)=>{let st=Ge.changedElements;for(let xe of d)if(st.includes(xe.image))xe.needsUpdate=!0},ye.requestPaint();return}if(e.texElementImage2D.length===3)e.texElementImage2D(e.TEXTURE_2D,e.RGBA8,Q);else{let{RGBA:st,RGBA:xe,UNSIGNED_BYTE:gt}=e;e.texElementImage2D(e.TEXTURE_2D,0,st,xe,gt,Q)}e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE)}}else if(re.length>0){if(he&&ue){let ye=Pt(re[0]);n.texStorage2D(e.TEXTURE_2D,Ne,J,ye.width,ye.height)}for(let ye=0,Ge=re.length;ye<Ge;ye++)if(V=re[ye],he){if(De)n.texSubImage2D(e.TEXTURE_2D,ye,0,0,pe,P,V)}else n.texImage2D(e.TEXTURE_2D,ye,J,pe,P,V);x.generateMipmaps=!1}else if(he){if(ue){let ye=Pt(Q);n.texStorage2D(e.TEXTURE_2D,Ne,J,ye.width,ye.height)}if(De)n.texSubImage2D(e.TEXTURE_2D,0,0,0,pe,P,Q)}else n.texImage2D(e.TEXTURE_2D,0,J,pe,P,Q);if(w(x)&&x.mipmapsAutoUpdate===!0)y(ne);if(fe.__version=le.version,x.onUpdate)x.onUpdate(x)}T.__version=x.version}function Te(T,x,O){if(x.image.length!==6)return;let ne=ee(T,x),te=x.source;n.bindTexture(e.TEXTURE_CUBE_MAP,T.__webglTexture,e.TEXTURE0+O);let le=i.get(te);if(te.version!==le.__version||ne===!0){n.activeTexture(e.TEXTURE0+O);let fe=mt.getPrimaries(mt.workingColorSpace),H=x.colorSpace===Wi?null:mt.getPrimaries(x.colorSpace),Q=x.colorSpace===Wi||fe===H?e.NONE:e.BROWSER_DEFAULT_WEBGL;n.pixelStorei(e.UNPACK_FLIP_Y_WEBGL,x.flipY),n.pixelStorei(e.UNPACK_PREMULTIPLY_ALPHA_WEBGL,x.premultiplyAlpha),n.pixelStorei(e.UNPACK_ALIGNMENT,x.unpackAlignment),n.pixelStorei(e.UNPACK_COLORSPACE_CONVERSION_WEBGL,Q);let pe=x.isCompressedTexture||x.image[0].isCompressedTexture,P=x.image[0]&&x.image[0].isDataTexture,J=[];for(let xe=0;xe<6;xe++){if(!pe&&!P)J[xe]=b(x.image[xe],!0,s.maxCubemapSize);else J[xe]=P?x.image[xe].image:x.image[xe];J[xe]=qe(x,J[xe])}let V=J[0],re=r.convert(x.format,x.colorSpace),he=r.convert(x.type),ue=R(x.internalFormat,re,he,x.normalized,x.colorSpace),De=x.isVideoTexture!==!0,Ne=le.__version===void 0||ne===!0,ye=te.dataReady,Ge=M(x,V);ht(e.TEXTURE_CUBE_MAP,x);let st;if(x.isDepthTexture){if(ue=g(x.format===Si,x.type),Ne)if(De)n.texStorage2D(e.TEXTURE_CUBE_MAP,1,ue,V.width,V.height);else for(let xe=0;xe<6;xe++)n.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+xe,0,ue,V.width,V.height,0,re,he,null)}else if(pe){if(De&&Ne)n.texStorage2D(e.TEXTURE_CUBE_MAP,Ge,ue,V.width,V.height);for(let xe=0;xe<6;xe++){st=J[xe].mipmaps;for(let gt=0;gt<st.length;gt++){let Xt=st[gt];if(x.format!==oi)if(re!==null)if(De){if(ye)n.compressedTexSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+xe,gt,0,0,Xt.width,Xt.height,re,Xt.data)}else n.compressedTexImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+xe,gt,ue,Xt.width,Xt.height,0,Xt.data);else Je("WebGLRenderer: Attempt to load unsupported compressed texture format in .setTextureCube()");else if(De){if(ye)n.texSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+xe,gt,0,0,Xt.width,Xt.height,re,he,Xt.data)}else n.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+xe,gt,ue,Xt.width,Xt.height,0,re,he,Xt.data)}}}else{if(st=x.mipmaps,De&&Ne){if(st.length>0)Ge++;let xe=Pt(J[0]);n.texStorage2D(e.TEXTURE_CUBE_MAP,Ge,ue,xe.width,xe.height)}for(let xe=0;xe<6;xe++)if(P){if(De){if(ye)n.texSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+xe,0,0,0,J[xe].width,J[xe].height,re,he,J[xe].data)}else n.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+xe,0,ue,J[xe].width,J[xe].height,0,re,he,J[xe].data);for(let gt=0;gt<st.length;gt++){let vn=st[gt].image[xe].image;if(De){if(ye)n.texSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+xe,gt+1,0,0,vn.width,vn.height,re,he,vn.data)}else n.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+xe,gt+1,ue,vn.width,vn.height,0,re,he,vn.data)}}else{if(De){if(ye)n.texSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+xe,0,0,0,re,he,J[xe])}else n.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+xe,0,ue,re,he,J[xe]);for(let gt=0;gt<st.length;gt++){let Xt=st[gt];if(De){if(ye)n.texSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+xe,gt+1,0,0,re,he,Xt.image[xe])}else n.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+xe,gt+1,ue,re,he,Xt.image[xe])}}}if(w(x)&&x.mipmapsAutoUpdate===!0)y(e.TEXTURE_CUBE_MAP);if(le.__version=te.version,x.onUpdate)x.onUpdate(x)}T.__version=x.version}function ze(T,x,O,ne,te,le){let fe=r.convert(O.format,O.colorSpace),H=r.convert(O.type),Q=R(O.internalFormat,fe,H,O.normalized,O.colorSpace),pe=i.get(x),P=i.get(O);if(P.__renderTarget=x,!pe.__hasExternalTextures){let J=Math.max(1,x.width>>le),V=Math.max(1,x.height>>le);if(te===e.TEXTURE_3D||te===e.TEXTURE_2D_ARRAY)n.texImage3D(te,le,Q,J,V,x.depth,0,fe,H,null);else n.texImage2D(te,le,Q,J,V,0,fe,H,null)}if(n.bindFramebuffer(e.FRAMEBUFFER,T),St(x))o.framebufferTexture2DMultisampleEXT(e.FRAMEBUFFER,ne,te,P.__webglTexture,0,_e(x));else if(te===e.TEXTURE_2D||te>=e.TEXTURE_CUBE_MAP_POSITIVE_X&&te<=e.TEXTURE_CUBE_MAP_NEGATIVE_Z)e.framebufferTexture2D(e.FRAMEBUFFER,ne,te,P.__webglTexture,le);n.bindFramebuffer(e.FRAMEBUFFER,null)}function Oe(T,x,O){if(e.bindRenderbuffer(e.RENDERBUFFER,T),x.depthBuffer){let ne=x.depthTexture,te=ne&&ne.isDepthTexture?ne.type:null,le=g(x.stencilBuffer,te),fe=x.stencilBuffer?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT;if(St(x))o.renderbufferStorageMultisampleEXT(e.RENDERBUFFER,_e(x),le,x.width,x.height);else if(O)e.renderbufferStorageMultisample(e.RENDERBUFFER,_e(x),le,x.width,x.height);else e.renderbufferStorage(e.RENDERBUFFER,le,x.width,x.height);e.framebufferRenderbuffer(e.FRAMEBUFFER,fe,e.RENDERBUFFER,T)}else{let ne=x.textures;for(let te=0;te<ne.length;te++){let le=ne[te],fe=r.convert(le.format,le.colorSpace),H=r.convert(le.type),Q=R(le.internalFormat,fe,H,le.normalized,le.colorSpace);if(St(x))o.renderbufferStorageMultisampleEXT(e.RENDERBUFFER,_e(x),Q,x.width,x.height);else if(O)e.renderbufferStorageMultisample(e.RENDERBUFFER,_e(x),Q,x.width,x.height);else e.renderbufferStorage(e.RENDERBUFFER,Q,x.width,x.height)}}e.bindRenderbuffer(e.RENDERBUFFER,null)}function $e(T,x,O){let ne=x.isWebGLCubeRenderTarget===!0;if(n.bindFramebuffer(e.FRAMEBUFFER,T),!(x.depthTexture&&x.depthTexture.isDepthTexture))throw Error("THREE.WebGLTextures: renderTarget.depthTexture must be an instance of THREE.DepthTexture.");let te=i.get(x.depthTexture);te.__renderTarget=x;let le=ne?x.depthTexture.image[0]:x.depthTexture.image;if(!te.__webglTexture||le.width!==x.width||le.height!==x.height)le.width=x.width,le.height=x.height,x.depthTexture.needsUpdate=!0;if(ne)Me(x.depthTexture,0);else Ce(x.depthTexture,0);let fe=te.__webglTexture,H=_e(x),Q=ne?e.TEXTURE_CUBE_MAP_POSITIVE_X+O:e.TEXTURE_2D,pe=x.depthTexture.format===Si?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT;if(x.depthTexture.format===Ms)if(St(x))o.framebufferTexture2DMultisampleEXT(e.FRAMEBUFFER,pe,Q,fe,0,H);else e.framebufferTexture2D(e.FRAMEBUFFER,pe,Q,fe,0);else if(x.depthTexture.format===Si)if(St(x))o.framebufferTexture2DMultisampleEXT(e.FRAMEBUFFER,pe,Q,fe,0,H);else e.framebufferTexture2D(e.FRAMEBUFFER,pe,Q,fe,0);else throw Error("THREE.WebGLTextures: Unknown depthTexture format.")}function rt(T){let x=i.get(T),O=T.isWebGLCubeRenderTarget===!0;if(x.__boundDepthTexture!==T.depthTexture){let ne=T.depthTexture;if(x.__depthDisposeCallback)x.__depthDisposeCallback();if(ne){let te=()=>{delete x.__boundDepthTexture,delete x.__depthDisposeCallback,ne.removeEventListener("dispose",te)};ne.addEventListener("dispose",te),x.__depthDisposeCallback=te}x.__boundDepthTexture=ne}if(T.depthTexture&&!x.__autoAllocateDepthBuffer)if(O)for(let ne=0;ne<6;ne++)$e(x.__webglFramebuffer[ne],T,ne);else if(T.texture.mipmaps.length>0)$e(x.__webglFramebuffer[0],T,0);else $e(x.__webglFramebuffer,T,0);else if(O){x.__webglDepthbuffer=[];for(let ne=0;ne<6;ne++)if(n.bindFramebuffer(e.FRAMEBUFFER,x.__webglFramebuffer[ne]),x.__webglDepthbuffer[ne]===void 0)x.__webglDepthbuffer[ne]=e.createRenderbuffer(),Oe(x.__webglDepthbuffer[ne],T,!1);else{let te=T.stencilBuffer?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT,le=x.__webglDepthbuffer[ne];e.bindRenderbuffer(e.RENDERBUFFER,le),e.framebufferRenderbuffer(e.FRAMEBUFFER,te,e.RENDERBUFFER,le)}}else{if(T.texture.mipmaps.length>0)n.bindFramebuffer(e.FRAMEBUFFER,x.__webglFramebuffer[0]);else n.bindFramebuffer(e.FRAMEBUFFER,x.__webglFramebuffer);if(x.__webglDepthbuffer===void 0)x.__webglDepthbuffer=e.createRenderbuffer(),Oe(x.__webglDepthbuffer,T,!1);else{let te=T.stencilBuffer?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT,le=x.__webglDepthbuffer;e.bindRenderbuffer(e.RENDERBUFFER,le),e.framebufferRenderbuffer(e.FRAMEBUFFER,te,e.RENDERBUFFER,le)}}n.bindFramebuffer(e.FRAMEBUFFER,null)}function xt(T,x,O){let ne=i.get(T);if(x!==void 0)ze(ne.__webglFramebuffer,T,T.texture,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,0);if(O!==void 0)rt(T)}function D(T){let x=T.texture,O=i.get(T),ne=i.get(x);T.addEventListener("dispose",G),I(T);let te=T.textures,le=T.isWebGLCubeRenderTarget===!0,fe=te.length>1;if(!fe){if(ne.__webglTexture===void 0)ne.__webglTexture=e.createTexture();ne.__version=x.version,a.memory.textures++}if(le){O.__webglFramebuffer=[];for(let H=0;H<6;H++)if(x.mipmaps.length>0){O.__webglFramebuffer[H]=[];for(let Q=0;Q<x.mipmaps.length;Q++)O.__webglFramebuffer[H][Q]=e.createFramebuffer()}else O.__webglFramebuffer[H]=e.createFramebuffer()}else{if(x.mipmaps.length>0){O.__webglFramebuffer=[];for(let H=0;H<x.mipmaps.length;H++)O.__webglFramebuffer[H]=e.createFramebuffer()}else O.__webglFramebuffer=e.createFramebuffer();if(fe)for(let H=0,Q=te.length;H<Q;H++){let pe=i.get(te[H]);if(pe.__webglTexture===void 0)pe.__webglTexture=e.createTexture(),a.memory.textures++}if(T.samples>0&&St(T)===!1){O.__webglMultisampledFramebuffer=e.createFramebuffer(),O.__webglColorRenderbuffer=[],n.bindFramebuffer(e.FRAMEBUFFER,O.__webglMultisampledFramebuffer);for(let H=0;H<te.length;H++){let Q=te[H];O.__webglColorRenderbuffer[H]=e.createRenderbuffer(),e.bindRenderbuffer(e.RENDERBUFFER,O.__webglColorRenderbuffer[H]);let pe=r.convert(Q.format,Q.colorSpace),P=r.convert(Q.type),J=R(Q.internalFormat,pe,P,Q.normalized,Q.colorSpace,T.isXRRenderTarget===!0),V=_e(T);e.renderbufferStorageMultisample(e.RENDERBUFFER,V,J,T.width,T.height),e.framebufferRenderbuffer(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0+H,e.RENDERBUFFER,O.__webglColorRenderbuffer[H])}if(e.bindRenderbuffer(e.RENDERBUFFER,null),T.depthBuffer)O.__webglDepthRenderbuffer=e.createRenderbuffer(),Oe(O.__webglDepthRenderbuffer,T,!0);n.bindFramebuffer(e.FRAMEBUFFER,null)}}if(le){n.bindTexture(e.TEXTURE_CUBE_MAP,ne.__webglTexture),ht(e.TEXTURE_CUBE_MAP,x);for(let H=0;H<6;H++)if(x.mipmaps.length>0)for(let Q=0;Q<x.mipmaps.length;Q++)ze(O.__webglFramebuffer[H][Q],T,x,e.COLOR_ATTACHMENT0,e.TEXTURE_CUBE_MAP_POSITIVE_X+H,Q);else ze(O.__webglFramebuffer[H],T,x,e.COLOR_ATTACHMENT0,e.TEXTURE_CUBE_MAP_POSITIVE_X+H,0);if(w(x))y(e.TEXTURE_CUBE_MAP);else if(x.mipmaps.length>0)e.texParameteri(e.TEXTURE_CUBE_MAP,e.TEXTURE_MAX_LEVEL,x.mipmaps.length-1);n.unbindTexture()}else if(fe){for(let H=0,Q=te.length;H<Q;H++){let pe=te[H],P=i.get(pe),J=e.TEXTURE_2D;if(T.isWebGL3DRenderTarget||T.isWebGLArrayRenderTarget)J=T.isWebGL3DRenderTarget?e.TEXTURE_3D:e.TEXTURE_2D_ARRAY;if(n.bindTexture(J,P.__webglTexture),ht(J,pe),ze(O.__webglFramebuffer,T,pe,e.COLOR_ATTACHMENT0+H,J,0),w(pe))y(J)}n.unbindTexture()}else{let H=e.TEXTURE_2D;if(T.isWebGL3DRenderTarget||T.isWebGLArrayRenderTarget)H=T.isWebGL3DRenderTarget?e.TEXTURE_3D:e.TEXTURE_2D_ARRAY;if(n.bindTexture(H,ne.__webglTexture),ht(H,x),x.mipmaps.length>0)for(let Q=0;Q<x.mipmaps.length;Q++)ze(O.__webglFramebuffer[Q],T,x,e.COLOR_ATTACHMENT0,H,Q);else ze(O.__webglFramebuffer,T,x,e.COLOR_ATTACHMENT0,H,0);if(w(x))y(H);else if(x.mipmaps.length>0)e.texParameteri(H,e.TEXTURE_MAX_LEVEL,x.mipmaps.length-1);n.unbindTexture()}if(T.depthBuffer)rt(T)}function Wt(T){let x=T.textures;for(let O=0,ne=x.length;O<ne;O++){let te=x[O];if(w(te)&&te.mipmapsAutoUpdate===!0){let le=E(T),fe=i.get(te).__webglTexture;n.bindTexture(le,fe),y(le),n.unbindTexture()}}}let tt=[];function Ft(T){if(T.samples>0){if(St(T)===!1){let{textures:x,width:O,height:ne}=T,te=e.COLOR_BUFFER_BIT,le=T.stencilBuffer?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT,fe=i.get(T),H=x.length>1;if(H)for(let pe=0;pe<x.length;pe++)n.bindFramebuffer(e.FRAMEBUFFER,fe.__webglMultisampledFramebuffer),e.framebufferRenderbuffer(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0+pe,e.RENDERBUFFER,null),n.bindFramebuffer(e.FRAMEBUFFER,fe.__webglFramebuffer),e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0+pe,e.TEXTURE_2D,null,0);if(n.bindFramebuffer(e.READ_FRAMEBUFFER,fe.__webglMultisampledFramebuffer),T.texture.mipmaps.length>0)n.bindFramebuffer(e.DRAW_FRAMEBUFFER,fe.__webglFramebuffer[0]);else n.bindFramebuffer(e.DRAW_FRAMEBUFFER,fe.__webglFramebuffer);for(let pe=0;pe<x.length;pe++){if(T.resolveDepthBuffer){if(T.depthBuffer)te|=e.DEPTH_BUFFER_BIT;if(T.stencilBuffer&&T.resolveStencilBuffer)te|=e.STENCIL_BUFFER_BIT}if(H){e.framebufferRenderbuffer(e.READ_FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.RENDERBUFFER,fe.__webglColorRenderbuffer[pe]);let P=i.get(x[pe]).__webglTexture;e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,P,0)}if(e.blitFramebuffer(0,0,O,ne,0,0,O,ne,te,e.NEAREST),l===!0){if(tt.length=0,tt.push(e.COLOR_ATTACHMENT0+pe),T.depthBuffer&&T.storeMultisampledDepthBuffer===!1)tt.push(le);e.invalidateFramebuffer(e.READ_FRAMEBUFFER,tt)}}if(n.bindFramebuffer(e.READ_FRAMEBUFFER,null),n.bindFramebuffer(e.DRAW_FRAMEBUFFER,null),H)for(let pe=0;pe<x.length;pe++){n.bindFramebuffer(e.FRAMEBUFFER,fe.__webglMultisampledFramebuffer),e.framebufferRenderbuffer(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0+pe,e.RENDERBUFFER,fe.__webglColorRenderbuffer[pe]);let P=i.get(x[pe]).__webglTexture;n.bindFramebuffer(e.FRAMEBUFFER,fe.__webglFramebuffer),e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0+pe,e.TEXTURE_2D,P,0)}n.bindFramebuffer(e.DRAW_FRAMEBUFFER,fe.__webglMultisampledFramebuffer)}else if(T.depthBuffer&&T.storeMultisampledDepthBuffer===!1&&l){let x=T.stencilBuffer?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT;e.invalidateFramebuffer(e.DRAW_FRAMEBUFFER,[x])}}}function _e(T){return Math.min(s.maxSamples,T.samples)}function St(T){let x=i.get(T);return T.samples>0&&t.has("WEBGL_multisampled_render_to_texture")===!0&&x.__useRenderToTexture!==!1}function We(T){let x=a.render.frame;if(h.get(T)!==x)h.set(T,x),T.update()}function qe(T,x){let{colorSpace:O,format:ne,type:te}=T;if(T.isCompressedTexture===!0||T.isVideoTexture===!0)return x;if(O!==_l&&O!==Wi)if(mt.getTransfer(O)===At){if(ne!==oi||te!==zn)Je("WebGLTextures: sRGB encoded textures have to use RGBAFormat and UnsignedByteType.")}else Ke("WebGLTextures: Unsupported texture color space:",O);return x}function Pt(T){if(typeof HTMLImageElement<"u"&&T instanceof HTMLImageElement)c.width=T.naturalWidth||T.width,c.height=T.naturalHeight||T.height;else if(typeof VideoFrame<"u"&&T instanceof VideoFrame)c.width=T.displayWidth,c.height=T.displayHeight;else c.width=T.width,c.height=T.height;return c}this.allocateTextureUnit=K,this.resetTextureUnits=Z,this.getTextureUnits=se,this.setTextureUnits=Ee,this.setTexture2D=Ce,this.setTexture2DArray=Ue,this.setTexture3D=Fe,this.setTextureCube=Me,this.rebindTextures=xt,this.setupRenderTarget=D,this.updateRenderTargetMipmap=Wt,this.updateMultisampleRenderTarget=Ft,this.setupDepthRenderbuffer=rt,this.setupFrameBufferTexture=ze,this.useMultisampledRTT=St,this.dispose=X}function f_(e,t){function n(i,s=Wi){let r,a=mt.getTransfer(s);if(i===zn)return e.UNSIGNED_BYTE;if(i===Uo)return e.UNSIGNED_SHORT_4_4_4_4;if(i===Fo)return e.UNSIGNED_SHORT_5_5_5_1;if(i===Gh)return e.UNSIGNED_INT_5_9_9_9_REV;if(i===kh)return e.UNSIGNED_INT_10F_11F_11F_REV;if(i===Bh)return e.BYTE;if(i===zh)return e.SHORT;if(i===ar)return e.UNSIGNED_SHORT;if(i===Do)return e.INT;if(i===yi)return e.UNSIGNED_INT;if(i===ai)return e.FLOAT;if(i===Yn)return e.HALF_FLOAT;if(i===Hh)return e.ALPHA;if(i===Wh)return e.RGB;if(i===oi)return e.RGBA;if(i===Ms)return e.DEPTH_COMPONENT;if(i===Si)return e.DEPTH_STENCIL;if(i===Vh)return e.RED;if(i===Oo)return e.RED_INTEGER;if(i===Hi)return e.RG;if(i===Bo)return e.RG_INTEGER;if(i===zo)return e.RGBA_INTEGER;if(i===la||i===ca||i===ha||i===ua)if(a===At)if(r=t.get("WEBGL_compressed_texture_s3tc_srgb"),r!==null){if(i===la)return r.COMPRESSED_SRGB_S3TC_DXT1_EXT;if(i===ca)return r.COMPRESSED_SRGB_ALPHA_S3TC_DXT1_EXT;if(i===ha)return r.COMPRESSED_SRGB_ALPHA_S3TC_DXT3_EXT;if(i===ua)return r.COMPRESSED_SRGB_ALPHA_S3TC_DXT5_EXT}else return null;else if(r=t.get("WEBGL_compressed_texture_s3tc"),r!==null){if(i===la)return r.COMPRESSED_RGB_S3TC_DXT1_EXT;if(i===ca)return r.COMPRESSED_RGBA_S3TC_DXT1_EXT;if(i===ha)return r.COMPRESSED_RGBA_S3TC_DXT3_EXT;if(i===ua)return r.COMPRESSED_RGBA_S3TC_DXT5_EXT}else return null;if(i===Go||i===ko||i===Ho||i===Wo)if(r=t.get("WEBGL_compressed_texture_pvrtc"),r!==null){if(i===Go)return r.COMPRESSED_RGB_PVRTC_4BPPV1_IMG;if(i===ko)return r.COMPRESSED_RGB_PVRTC_2BPPV1_IMG;if(i===Ho)return r.COMPRESSED_RGBA_PVRTC_4BPPV1_IMG;if(i===Wo)return r.COMPRESSED_RGBA_PVRTC_2BPPV1_IMG}else return null;if(i===Vo||i===Xo||i===qo||i===Zo||i===Yo||i===da||i===Jo)if(r=t.get("WEBGL_compressed_texture_etc"),r!==null){if(i===Vo||i===Xo)return a===At?r.COMPRESSED_SRGB8_ETC2:r.COMPRESSED_RGB8_ETC2;if(i===qo)return a===At?r.COMPRESSED_SRGB8_ALPHA8_ETC2_EAC:r.COMPRESSED_RGBA8_ETC2_EAC;if(i===Zo)return r.COMPRESSED_R11_EAC;if(i===Yo)return r.COMPRESSED_SIGNED_R11_EAC;if(i===da)return r.COMPRESSED_RG11_EAC;if(i===Jo)return r.COMPRESSED_SIGNED_RG11_EAC}else return null;if(i===$o||i===Ko||i===Qo||i===jo||i===el||i===tl||i===nl||i===il||i===sl||i===rl||i===al||i===ol||i===ll||i===cl)if(r=t.get("WEBGL_compressed_texture_astc"),r!==null){if(i===$o)return a===At?r.COMPRESSED_SRGB8_ALPHA8_ASTC_4x4_KHR:r.COMPRESSED_RGBA_ASTC_4x4_KHR;if(i===Ko)return a===At?r.COMPRESSED_SRGB8_ALPHA8_ASTC_5x4_KHR:r.COMPRESSED_RGBA_ASTC_5x4_KHR;if(i===Qo)return a===At?r.COMPRESSED_SRGB8_ALPHA8_ASTC_5x5_KHR:r.COMPRESSED_RGBA_ASTC_5x5_KHR;if(i===jo)return a===At?r.COMPRESSED_SRGB8_ALPHA8_ASTC_6x5_KHR:r.COMPRESSED_RGBA_ASTC_6x5_KHR;if(i===el)return a===At?r.COMPRESSED_SRGB8_ALPHA8_ASTC_6x6_KHR:r.COMPRESSED_RGBA_ASTC_6x6_KHR;if(i===tl)return a===At?r.COMPRESSED_SRGB8_ALPHA8_ASTC_8x5_KHR:r.COMPRESSED_RGBA_ASTC_8x5_KHR;if(i===nl)return a===At?r.COMPRESSED_SRGB8_ALPHA8_ASTC_8x6_KHR:r.COMPRESSED_RGBA_ASTC_8x6_KHR;if(i===il)return a===At?r.COMPRESSED_SRGB8_ALPHA8_ASTC_8x8_KHR:r.COMPRESSED_RGBA_ASTC_8x8_KHR;if(i===sl)return a===At?r.COMPRESSED_SRGB8_ALPHA8_ASTC_10x5_KHR:r.COMPRESSED_RGBA_ASTC_10x5_KHR;if(i===rl)return a===At?r.COMPRESSED_SRGB8_ALPHA8_ASTC_10x6_KHR:r.COMPRESSED_RGBA_ASTC_10x6_KHR;if(i===al)return a===At?r.COMPRESSED_SRGB8_ALPHA8_ASTC_10x8_KHR:r.COMPRESSED_RGBA_ASTC_10x8_KHR;if(i===ol)return a===At?r.COMPRESSED_SRGB8_ALPHA8_ASTC_10x10_KHR:r.COMPRESSED_RGBA_ASTC_10x10_KHR;if(i===ll)return a===At?r.COMPRESSED_SRGB8_ALPHA8_ASTC_12x10_KHR:r.COMPRESSED_RGBA_ASTC_12x10_KHR;if(i===cl)return a===At?r.COMPRESSED_SRGB8_ALPHA8_ASTC_12x12_KHR:r.COMPRESSED_RGBA_ASTC_12x12_KHR}else return null;if(i===hl||i===ul||i===dl)if(r=t.get("EXT_texture_compression_bptc"),r!==null){if(i===hl)return a===At?r.COMPRESSED_SRGB_ALPHA_BPTC_UNORM_EXT:r.COMPRESSED_RGBA_BPTC_UNORM_EXT;if(i===ul)return r.COMPRESSED_RGB_BPTC_SIGNED_FLOAT_EXT;if(i===dl)return r.COMPRESSED_RGB_BPTC_UNSIGNED_FLOAT_EXT}else return null;if(i===fl||i===pl||i===fa||i===ml)if(r=t.get("EXT_texture_compression_rgtc"),r!==null){if(i===fl)return r.COMPRESSED_RED_RGTC1_EXT;if(i===pl)return r.COMPRESSED_SIGNED_RED_RGTC1_EXT;if(i===fa)return r.COMPRESSED_RED_GREEN_RGTC2_EXT;if(i===ml)return r.COMPRESSED_SIGNED_RED_GREEN_RGTC2_EXT}else return null;if(i===ki)return e.UNSIGNED_INT_24_8;return e[i]!==void 0?e[i]:null}return{convert:n}}var p_=`
void main() {

	gl_Position = vec4( position, 1.0 );

}`,m_=`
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

}`;class Qu{constructor(){this.texture=null,this.mesh=null,this.depthNear=0,this.depthFar=0}init(e,t){if(this.texture===null){let n=new Sa(e.texture);if(e.depthNear!==t.depthNear||e.depthFar!==t.depthFar)this.depthNear=e.depthNear,this.depthFar=e.depthFar;this.texture=n}}getMesh(e){if(this.texture!==null){if(this.mesh===null){let t=e.cameras[0].viewport,n=new nn({vertexShader:p_,fragmentShader:m_,uniforms:{depthColor:{value:this.texture},depthWidth:{value:t.z},depthHeight:{value:t.w}}});this.mesh=new Ut(new Zi(20,20),n)}}return this.mesh}reset(){this.texture=null,this.mesh=null}getDepthTexture(){return this.texture}}class ju extends li{constructor(e,t){super();let n=this,i=null,s=1,r=null,a="local-floor",o=1,l=null,c=null,h=null,d=null,u=null,f=null,_=typeof XRWebGLBinding<"u",S=new Qu,p={},m=t.getContextAttributes(),b=null,w=null,y=[],E=[],R=new ve,g=null,M=null,I=new fn;I.viewport=new Ht;let B=new fn;B.viewport=new Ht;let N=[I,B],G=new Ql,j=null,A=null;this.cameraAutoUpdate=!0,this.enabled=!1,this.isPresenting=!1,this.getController=function(K){let ie=y[K];if(ie===void 0)ie=new cr,y[K]=ie;return ie.getTargetRaySpace()},this.getControllerGrip=function(K){let ie=y[K];if(ie===void 0)ie=new cr,y[K]=ie;return ie.getGripSpace()},this.getHand=function(K){let ie=y[K];if(ie===void 0)ie=new cr,y[K]=ie;return ie.getHandSpace()};function X(K){let ie=E.indexOf(K.inputSource);if(ie===-1)return;let Ce=y[ie];if(Ce!==void 0)Ce.update(K.inputSource,K.frame,l||r),Ce.dispatchEvent({type:K.type,data:K.inputSource})}function Y(){i.removeEventListener("select",X),i.removeEventListener("selectstart",X),i.removeEventListener("selectend",X),i.removeEventListener("squeeze",X),i.removeEventListener("squeezestart",X),i.removeEventListener("squeezeend",X),i.removeEventListener("end",Y),i.removeEventListener("inputsourceschange",z);for(let K=0;K<y.length;K++){let ie=E[K];if(ie===null)continue;E[K]=null,y[K].disconnect(ie)}j=null,A=null,S.reset();for(let K in p)delete p[K];if(e.setRenderTarget(b),u=null,d=null,h=null,i=null,w=null,Ee.stop(),n.isPresenting=!1,e.setPixelRatio(g),e.setSize(R.width,R.height,!1),M!==null){let K=M.camera;K.fov=M.fov,K.zoom=M.zoom,K.updateProjectionMatrix(),M=null}n.dispatchEvent({type:"sessionend"})}this.setFramebufferScaleFactor=function(K){if(s=K,n.isPresenting===!0)Je("WebXRManager: Cannot change framebuffer scale while presenting.")},this.setReferenceSpaceType=function(K){if(a=K,n.isPresenting===!0)Je("WebXRManager: Cannot change reference space type while presenting.")},this.getReferenceSpace=function(){return l||r},this.setReferenceSpace=function(K){l=K},this.getBaseLayer=function(){return d!==null?d:u},this.getBinding=function(){if(h===null&&_)h=new XRWebGLBinding(i,t);return h},this.getFrame=function(){return f},this.getSession=function(){return i},this.setSession=async function(K){if(i=K,i!==null){if(b=e.getRenderTarget(),i.addEventListener("select",X),i.addEventListener("selectstart",X),i.addEventListener("selectend",X),i.addEventListener("squeeze",X),i.addEventListener("squeezestart",X),i.addEventListener("squeezeend",X),i.addEventListener("end",Y),i.addEventListener("inputsourceschange",z),m.xrCompatible!==!0)await t.makeXRCompatible();if(g=e.getPixelRatio(),e.getSize(R),!(_&&("createProjectionLayer"in XRWebGLBinding.prototype))){let Ce={antialias:m.antialias,alpha:!0,depth:m.depth,stencil:m.stencil,framebufferScaleFactor:s};u=new XRWebGLLayer(i,t,Ce),i.updateRenderState({baseLayer:u}),e.setPixelRatio(1),e.setSize(u.framebufferWidth,u.framebufferHeight,!1),w=new In(u.framebufferWidth,u.framebufferHeight,{format:oi,type:zn,colorSpace:e.outputColorSpace,stencilBuffer:m.stencil,resolveDepthBuffer:u.ignoreDepthValues===!1,resolveStencilBuffer:u.ignoreDepthValues===!1,storeMultisampledDepthBuffer:u.ignoreDepthValues===!1,storeMultisampledStencilBuffer:u.ignoreDepthValues===!1})}else{let Ce=null,Ue=null,Fe=null;if(m.depth)Fe=m.stencil?t.DEPTH24_STENCIL8:t.DEPTH_COMPONENT24,Ce=m.stencil?Si:Ms,Ue=m.stencil?ki:yi;let Me={colorFormat:t.RGBA8,depthFormat:Fe,scaleFactor:s};h=this.getBinding(),d=h.createProjectionLayer(Me),i.updateRenderState({layers:[d]}),e.setPixelRatio(1),e.setSize(d.textureWidth,d.textureHeight,!1),w=new In(d.textureWidth,d.textureHeight,{format:oi,type:zn,depthTexture:new bi(d.textureWidth,d.textureHeight,Ue,void 0,void 0,void 0,void 0,void 0,void 0,Ce),stencilBuffer:m.stencil,colorSpace:e.outputColorSpace,samples:m.antialias?4:0,resolveDepthBuffer:d.ignoreDepthValues===!1,resolveStencilBuffer:d.ignoreDepthValues===!1,storeMultisampledDepthBuffer:d.ignoreDepthValues===!1,storeMultisampledStencilBuffer:d.ignoreDepthValues===!1})}w.isXRRenderTarget=!0,this.setFoveation(o),l=null,r=await i.requestReferenceSpace(a),Ee.setContext(i),Ee.start(),n.isPresenting=!0,n.dispatchEvent({type:"sessionstart"})}},this.getEnvironmentBlendMode=function(){if(i!==null)return i.environmentBlendMode},this.getDepthTexture=function(){return S.getDepthTexture()};function z(K){for(let ie=0;ie<K.removed.length;ie++){let Ce=K.removed[ie],Ue=E.indexOf(Ce);if(Ue>=0)E[Ue]=null,y[Ue].disconnect(Ce)}for(let ie=0;ie<K.added.length;ie++){let Ce=K.added[ie],Ue=E.indexOf(Ce);if(Ue===-1){for(let Me=0;Me<y.length;Me++)if(Me>=E.length){E.push(Ce),Ue=Me;break}else if(E[Me]===null){E[Me]=Ce,Ue=Me;break}if(Ue===-1)break}let Fe=y[Ue];if(Fe)Fe.connect(Ce)}}function oe(K,ie){if(ie===null)K.matrixWorld.copy(K.matrix);else K.matrixWorld.multiplyMatrices(ie.matrixWorld,K.matrix);K.matrixWorldInverse.copy(K.matrixWorld).invert()}this.updateCamera=function(K){if(i===null)return;let{near:ie,far:Ce}=K;if(S.texture!==null){if(S.depthNear>0)ie=S.depthNear;if(S.depthFar>0)Ce=S.depthFar}if(G.near=B.near=I.near=ie,G.far=B.far=I.far=Ce,j!==G.near||A!==G.far)i.updateRenderState({depthNear:G.near,depthFar:G.far}),j=G.near,A=G.far;G.layers.mask=K.layers.mask|6,I.layers.mask=G.layers.mask&-5,B.layers.mask=G.layers.mask&-3;let Ue=K.parent,Fe=G.cameras;oe(G,Ue);for(let Me=0;Me<Fe.length;Me++)oe(Fe[Me],Ue);if(G.projectionMatrix.copy(I.projectionMatrix),G.projectionMatrixInverse.copy(I.projectionMatrixInverse),M===null&&K.isPerspectiveCamera)M={camera:K,fov:K.fov,zoom:K.zoom};W(K,G,Ue)};function W(K,ie,Ce){if(Ce===null)K.matrix.copy(ie.matrixWorld);else K.matrix.copy(Ce.matrixWorld),K.matrix.invert(),K.matrix.multiply(ie.matrixWorld);if(K.matrix.decompose(K.position,K.quaternion,K.scale),K.updateMatrixWorld(!0),K.projectionMatrix.copy(ie.projectionMatrix),K.projectionMatrixInverse.copy(ie.projectionMatrixInverse),K.isPerspectiveCamera)K.fov=_s*2*Math.atan(1/K.projectionMatrix.elements[5]),K.zoom=1}this.getCamera=function(){return G},this.getFoveation=function(){if(d===null&&u===null)return;return o},this.setFoveation=function(K){if(o=K,d!==null)d.fixedFoveation=K;if(u!==null&&u.fixedFoveation!==void 0)u.fixedFoveation=K},this.hasDepthSensing=function(){return S.texture!==null},this.getDepthSensingMesh=function(){return S.getMesh(G)},this.getCameraTexture=function(K){return p[K]};let Z=null;function se(K,ie){if(c=ie.getViewerPose(l||r),f=ie,c!==null){let Ce=c.views;if(u!==null)e.setRenderTargetFramebuffer(w,u.framebuffer),e.setRenderTarget(w);let Ue=!1;if(Ce.length!==G.cameras.length)G.cameras.length=0,Ue=!0;for(let at=0;at<Ce.length;at++){let Xe=Ce[at],ht=null;if(u!==null)ht=u.getViewport(Xe);else{let ce=h.getViewSubImage(d,Xe);if(ht=ce.viewport,at===0)e.setRenderTargetTextures(w,ce.colorTexture,ce.depthStencilTexture),e.setRenderTarget(w)}let ee=N[at];if(ee===void 0)ee=new fn,ee.layers.enable(at),ee.viewport=new Ht,N[at]=ee;if(ee.matrix.fromArray(Xe.transform.matrix),ee.matrix.decompose(ee.position,ee.quaternion,ee.scale),ee.projectionMatrix.fromArray(Xe.projectionMatrix),ee.projectionMatrixInverse.copy(ee.projectionMatrix).invert(),ee.viewport.set(ht.x,ht.y,ht.width,ht.height),at===0)G.matrix.copy(ee.matrix),G.matrix.decompose(G.position,G.quaternion,G.scale);if(Ue===!0)G.cameras.push(ee)}let Fe=i.enabledFeatures;if(Fe&&Fe.includes("depth-sensing")&&i.depthUsage=="gpu-optimized"&&_){h=n.getBinding();let at=h.getDepthInformation(Ce[0]);if(at&&at.isValid&&at.texture)S.init(at,i.renderState)}if(Fe&&Fe.includes("camera-access")&&_){e.state.unbindTexture(),h=n.getBinding();for(let at=0;at<Ce.length;at++){let Xe=Ce[at].camera;if(Xe){let ht=p[Xe];if(!ht)ht=new Sa,p[Xe]=ht;let ee=h.getCameraImage(Xe);ht.sourceTexture=ee}}}}for(let Ce=0;Ce<y.length;Ce++){let Ue=E[Ce],Fe=y[Ce];if(Ue!==null&&Fe!==void 0)Fe.update(Ue,ie,l||r)}if(Z)Z(K,ie);if(ie.detectedPlanes)n.dispatchEvent({type:"planesdetected",data:ie});f=null}let Ee=new Ou;Ee.setAnimationLoop(se),this.setAnimationLoop=function(K){Z=K},this.dispose=function(){}}}var g_=new Et,ed=new it;ed.set(-1,0,0,0,1,0,0,0,1);function __(e,t){function n(p,m){if(p.matrixAutoUpdate===!0)p.updateMatrix();m.value.copy(p.matrix)}function i(p,m){if(m.color.getRGB(p.fogColor.value,Bl(e)),m.isFog)p.fogNear.value=m.near,p.fogFar.value=m.far;else if(m.isFogExp2)p.fogDensity.value=m.density}function s(p,m,b,w,y){if(m.isNodeMaterial)m.uniformsNeedUpdate=!1;else if(m.isMeshBasicMaterial)r(p,m);else if(m.isMeshLambertMaterial){if(r(p,m),m.envMap)p.envMapIntensity.value=m.envMapIntensity}else if(m.isMeshToonMaterial)r(p,m),d(p,m);else if(m.isMeshPhongMaterial){if(r(p,m),h(p,m),m.envMap)p.envMapIntensity.value=m.envMapIntensity}else if(m.isMeshStandardMaterial){if(r(p,m),u(p,m),m.isMeshPhysicalMaterial)f(p,m,y)}else if(m.isMeshMatcapMaterial)r(p,m),_(p,m);else if(m.isMeshDepthMaterial)r(p,m);else if(m.isMeshDistanceMaterial)r(p,m),S(p,m);else if(m.isMeshNormalMaterial)r(p,m);else if(m.isLineBasicMaterial){if(a(p,m),m.isLineDashedMaterial)o(p,m)}else if(m.isPointsMaterial)l(p,m,b,w);else if(m.isSpriteMaterial)c(p,m);else if(m.isShadowMaterial)p.color.value.copy(m.color),p.opacity.value=m.opacity;else if(m.isShaderMaterial)m.uniformsNeedUpdate=!1}function r(p,m){if(p.opacity.value=m.opacity,m.color)p.diffuse.value.copy(m.color);if(m.emissive)p.emissive.value.copy(m.emissive).multiplyScalar(m.emissiveIntensity);if(m.map)p.map.value=m.map,n(m.map,p.mapTransform);if(m.alphaMap)p.alphaMap.value=m.alphaMap,n(m.alphaMap,p.alphaMapTransform);if(m.bumpMap){if(p.bumpMap.value=m.bumpMap,n(m.bumpMap,p.bumpMapTransform),p.bumpScale.value=m.bumpScale,m.side===cn)p.bumpScale.value*=-1}if(m.normalMap){if(p.normalMap.value=m.normalMap,n(m.normalMap,p.normalMapTransform),p.normalScale.value.copy(m.normalScale),m.side===cn)p.normalScale.value.negate()}if(m.displacementMap)p.displacementMap.value=m.displacementMap,n(m.displacementMap,p.displacementMapTransform),p.displacementScale.value=m.displacementScale,p.displacementBias.value=m.displacementBias;if(m.emissiveMap)p.emissiveMap.value=m.emissiveMap,n(m.emissiveMap,p.emissiveMapTransform);if(m.specularMap)p.specularMap.value=m.specularMap,n(m.specularMap,p.specularMapTransform);if(m.alphaTest>0)p.alphaTest.value=m.alphaTest;let b=t.get(m),{envMap:w,envMapRotation:y}=b;if(w){if(p.envMap.value=w,p.envMapRotation.value.setFromMatrix4(g_.makeRotationFromEuler(y)).transpose(),w.isCubeTexture&&w.isRenderTargetTexture===!1)p.envMapRotation.value.premultiply(ed);p.reflectivity.value=m.reflectivity,p.ior.value=m.ior,p.refractionRatio.value=m.refractionRatio}if(m.lightMap)p.lightMap.value=m.lightMap,p.lightMapIntensity.value=m.lightMapIntensity,n(m.lightMap,p.lightMapTransform);if(m.aoMap)p.aoMap.value=m.aoMap,p.aoMapIntensity.value=m.aoMapIntensity,n(m.aoMap,p.aoMapTransform)}function a(p,m){if(p.diffuse.value.copy(m.color),p.opacity.value=m.opacity,m.map)p.map.value=m.map,n(m.map,p.mapTransform)}function o(p,m){p.dashSize.value=m.dashSize,p.totalSize.value=m.dashSize+m.gapSize,p.scale.value=m.scale}function l(p,m,b,w){if(p.diffuse.value.copy(m.color),p.opacity.value=m.opacity,p.size.value=m.size*b,p.scale.value=w*0.5,m.map)p.map.value=m.map,n(m.map,p.uvTransform);if(m.alphaMap)p.alphaMap.value=m.alphaMap,n(m.alphaMap,p.alphaMapTransform);if(m.alphaTest>0)p.alphaTest.value=m.alphaTest}function c(p,m){if(p.diffuse.value.copy(m.color),p.opacity.value=m.opacity,p.rotation.value=m.rotation,m.map)p.map.value=m.map,n(m.map,p.mapTransform);if(m.alphaMap)p.alphaMap.value=m.alphaMap,n(m.alphaMap,p.alphaMapTransform);if(m.alphaTest>0)p.alphaTest.value=m.alphaTest}function h(p,m){p.specular.value.copy(m.specular),p.shininess.value=Math.max(m.shininess,0.0001)}function d(p,m){if(m.gradientMap)p.gradientMap.value=m.gradientMap}function u(p,m){if(p.metalness.value=m.metalness,m.metalnessMap)p.metalnessMap.value=m.metalnessMap,n(m.metalnessMap,p.metalnessMapTransform);if(p.roughness.value=m.roughness,m.roughnessMap)p.roughnessMap.value=m.roughnessMap,n(m.roughnessMap,p.roughnessMapTransform);if(m.envMap)p.envMapIntensity.value=m.envMapIntensity}function f(p,m,b){if(p.ior.value=m.ior,m.diffuseRoughness>0){if(p.diffuseRoughness.value=m.diffuseRoughness,m.diffuseRoughnessMap)p.diffuseRoughnessMap.value=m.diffuseRoughnessMap,n(m.diffuseRoughnessMap,p.diffuseRoughnessMapTransform)}if(m.sheen>0){if(p.sheenColor.value.copy(m.sheenColor).multiplyScalar(m.sheen),p.sheenRoughness.value=m.sheenRoughness,m.sheenColorMap)p.sheenColorMap.value=m.sheenColorMap,n(m.sheenColorMap,p.sheenColorMapTransform);if(m.sheenRoughnessMap)p.sheenRoughnessMap.value=m.sheenRoughnessMap,n(m.sheenRoughnessMap,p.sheenRoughnessMapTransform)}if(m.clearcoat>0){if(p.clearcoat.value=m.clearcoat,p.clearcoatRoughness.value=m.clearcoatRoughness,m.clearcoatMap)p.clearcoatMap.value=m.clearcoatMap,n(m.clearcoatMap,p.clearcoatMapTransform);if(m.clearcoatRoughnessMap)p.clearcoatRoughnessMap.value=m.clearcoatRoughnessMap,n(m.clearcoatRoughnessMap,p.clearcoatRoughnessMapTransform);if(m.clearcoatNormalMap){if(p.clearcoatNormalMap.value=m.clearcoatNormalMap,n(m.clearcoatNormalMap,p.clearcoatNormalMapTransform),p.clearcoatNormalScale.value.copy(m.clearcoatNormalScale),m.side===cn)p.clearcoatNormalScale.value.negate()}}if(m.dispersion>0)p.dispersion.value=m.dispersion;if(m.retroreflectivity>0)p.retroreflectivity.value=m.retroreflectivity;if(m.iridescence>0){if(p.iridescence.value=m.iridescence,p.iridescenceIOR.value=m.iridescenceIOR,p.iridescenceThicknessMinimum.value=m.iridescenceThicknessMinimum,p.iridescenceThicknessMaximum.value=m.iridescenceThicknessMaximum,m.iridescenceMap)p.iridescenceMap.value=m.iridescenceMap,n(m.iridescenceMap,p.iridescenceMapTransform);if(m.iridescenceThicknessMap)p.iridescenceThicknessMap.value=m.iridescenceThicknessMap,n(m.iridescenceThicknessMap,p.iridescenceThicknessMapTransform)}if(m.transmission>0){if(p.transmission.value=m.transmission,p.transmissionSamplerMap.value=b.texture,p.transmissionSamplerSize.value.set(b.width,b.height),m.transmissionMap)p.transmissionMap.value=m.transmissionMap,n(m.transmissionMap,p.transmissionMapTransform);if(p.thickness.value=m.thickness,m.thicknessMap)p.thicknessMap.value=m.thicknessMap,n(m.thicknessMap,p.thicknessMapTransform);p.attenuationDistance.value=m.attenuationDistance,p.attenuationColor.value.copy(m.attenuationColor)}if(m.anisotropy>0){if(p.anisotropyVector.value.set(m.anisotropy*Math.cos(m.anisotropyRotation),m.anisotropy*Math.sin(m.anisotropyRotation)),m.anisotropyMap)p.anisotropyMap.value=m.anisotropyMap,n(m.anisotropyMap,p.anisotropyMapTransform)}if(p.specularIntensity.value=m.specularIntensity,p.specularColor.value.copy(m.specularColor),m.specularColorMap)p.specularColorMap.value=m.specularColorMap,n(m.specularColorMap,p.specularColorMapTransform);if(m.specularIntensityMap)p.specularIntensityMap.value=m.specularIntensityMap,n(m.specularIntensityMap,p.specularIntensityMapTransform)}function _(p,m){if(m.matcap)p.matcap.value=m.matcap}function S(p,m){let b=t.get(m).light;p.referencePosition.value.setFromMatrixPosition(b.matrixWorld),p.nearDistance.value=b.shadow.camera.near,p.farDistance.value=b.shadow.camera.far}return{refreshFogUniforms:i,refreshMaterialUniforms:s}}function x_(e,t,n,i){let s={},r={};function a(b,w){let y=w.program;i.uniformBlockBinding(b,y,s[b.id])}function o(b,w){let y=s[b.id];if(y===void 0)_(b),y=l(b),s[b.id]=y,b.addEventListener("dispose",p);let E=w.program;i.updateUBOMapping(b,E);let R=t.render.frame;if(r[b.id]!==R)c(b),r[b.id]=R}function l(b){let w=e.createBuffer(),{__size:y,usage:E}=b;return e.bindBuffer(e.UNIFORM_BUFFER,w),e.bufferData(e.UNIFORM_BUFFER,y,E),e.bindBuffer(e.UNIFORM_BUFFER,null),w}function c(b){let w=s[b.id],{uniforms:y,__cache:E}=b;e.bindBuffer(e.UNIFORM_BUFFER,w);for(let R=0,g=y.length;R<g;R++){let M=y[R];if(Array.isArray(M))for(let I=0,B=M.length;I<B;I++)h(M[I],R,I,E);else h(M,R,0,E)}e.bindBuffer(e.UNIFORM_BUFFER,null)}function h(b,w,y,E){if(u(b,w,y,E)===!0){let{__offset:R,value:g}=b;if(Array.isArray(g)){let M=0;for(let I=0;I<g.length;I++){let B=g[I],N=S(B,!0);d(B,b.__data,M),M+=N.storage/Float32Array.BYTES_PER_ELEMENT}}else d(g,b.__data,0);e.bufferSubData(e.UNIFORM_BUFFER,R,b.__data)}}function d(b,w,y){if(typeof b==="number"||typeof b==="boolean")w[y]=b;else if(b.isMatrix3)w[y]=b.elements[0],w[y+1]=b.elements[1],w[y+2]=b.elements[2],w[y+3]=0,w[y+4]=b.elements[3],w[y+5]=b.elements[4],w[y+6]=b.elements[5],w[y+7]=0,w[y+8]=b.elements[6],w[y+9]=b.elements[7],w[y+10]=b.elements[8],w[y+11]=0;else if(ArrayBuffer.isView(b))w.set(b.subarray(0,w.length-y),y);else b.toArray(w,y)}function u(b,w,y,E){let R=b.value,g=w+"_"+y;if(Array.isArray(R)){if(E[g]===void 0)E[g]=[];let M=E[g],I=!1;for(let B=0;B<R.length;B++)if(f(R[B],M,B)===!0)I=!0;return I}return f(R,E,g)}function f(b,w,y){if(w[y]===void 0){if(typeof b==="number"||typeof b==="boolean")w[y]=b;else if(ArrayBuffer.isView(b))w[y]=b.slice();else w[y]=b.clone();return!0}else{let E=w[y];if(typeof b==="number"||typeof b==="boolean"){if(E!==b)return w[y]=b,!0}else if(ArrayBuffer.isView(b))return!0;else if(E.equals(b)===!1)return E.copy(b),!0}return!1}function _(b){let w=b.uniforms,y=0,E=16;for(let g=0,M=w.length;g<M;g++){let I=Array.isArray(w[g])?w[g]:[w[g]];for(let B=0,N=I.length;B<N;B++){let G=I[B],j=Array.isArray(G.value)?G.value:[G.value],A=Array.isArray(w[g])||Array.isArray(G.value),X=y;for(let z=0,oe=j.length;z<oe;z++){let W=j[z],Z=S(W,A),se=y%E,Ee=se%Z.boundary,K=se+Ee;if(y+=Ee,K!==0&&E-K<Z.storage)y+=E-K;if(z===0)X=y;y+=Z.storage}let Y=G.type==="int"?Int32Array:G.type==="uint"?Uint32Array:Float32Array;G.__data=new Y((y-X)/Float32Array.BYTES_PER_ELEMENT),G.__offset=X}}let R=y%E;if(R>0)y+=E-R;return b.__size=y,b.__cache={},this}function S(b,w){let y={boundary:0,storage:0};if(typeof b==="number"||typeof b==="boolean")y.boundary=4,y.storage=4;else if(b.isVector2)y.boundary=8,y.storage=8;else if(b.isVector3||b.isColor)y.boundary=16,y.storage=12;else if(b.isVector4)y.boundary=16,y.storage=16;else if(b.isMatrix3)y.boundary=16,y.storage=48;else if(b.isMatrix4)y.boundary=16,y.storage=64;else if(b.isTexture)Je("WebGLRenderer: Texture samplers can not be part of an uniforms group.");else if(ArrayBuffer.isView(b))y.boundary=16,y.storage=b.byteLength;else Je("WebGLRenderer: Unsupported uniform value type.",b);if(w===!0)y.boundary=16,y.storage=Math.ceil(y.storage/16)*16;return y}function p(b){let w=b.target;w.removeEventListener("dispose",p),e.deleteBuffer(s[w.id]),delete s[w.id],delete r[w.id]}function m(){for(let b in s)e.deleteBuffer(s[b]);s={},r={}}return{bind:a,update:o,dispose:m}}var v_=new Uint16Array([12469,15057,12620,14925,13266,14620,13807,14376,14323,13990,14545,13625,14713,13328,14840,12882,14931,12528,14996,12233,15039,11829,15066,11525,15080,11295,15085,10976,15082,10705,15073,10495,13880,14564,13898,14542,13977,14430,14158,14124,14393,13732,14556,13410,14702,12996,14814,12596,14891,12291,14937,11834,14957,11489,14958,11194,14943,10803,14921,10506,14893,10278,14858,9960,14484,14039,14487,14025,14499,13941,14524,13740,14574,13468,14654,13106,14743,12678,14818,12344,14867,11893,14889,11509,14893,11180,14881,10751,14852,10428,14812,10128,14765,9754,14712,9466,14764,13480,14764,13475,14766,13440,14766,13347,14769,13070,14786,12713,14816,12387,14844,11957,14860,11549,14868,11215,14855,10751,14825,10403,14782,10044,14729,9651,14666,9352,14599,9029,14967,12835,14966,12831,14963,12804,14954,12723,14936,12564,14917,12347,14900,11958,14886,11569,14878,11247,14859,10765,14828,10401,14784,10011,14727,9600,14660,9289,14586,8893,14508,8533,15111,12234,15110,12234,15104,12216,15092,12156,15067,12010,15028,11776,14981,11500,14942,11205,14902,10752,14861,10393,14812,9991,14752,9570,14682,9252,14603,8808,14519,8445,14431,8145,15209,11449,15208,11451,15202,11451,15190,11438,15163,11384,15117,11274,15055,10979,14994,10648,14932,10343,14871,9936,14803,9532,14729,9218,14645,8742,14556,8381,14461,8020,14365,7603,15273,10603,15272,10607,15267,10619,15256,10631,15231,10614,15182,10535,15118,10389,15042,10167,14963,9787,14883,9447,14800,9115,14710,8665,14615,8318,14514,7911,14411,7507,14279,7198,15314,9675,15313,9683,15309,9712,15298,9759,15277,9797,15229,9773,15166,9668,15084,9487,14995,9274,14898,8910,14800,8539,14697,8234,14590,7790,14479,7409,14367,7067,14178,6621,15337,8619,15337,8631,15333,8677,15325,8769,15305,8871,15264,8940,15202,8909,15119,8775,15022,8565,14916,8328,14804,8009,14688,7614,14569,7287,14448,6888,14321,6483,14088,6171,15350,7402,15350,7419,15347,7480,15340,7613,15322,7804,15287,7973,15229,8057,15148,8012,15046,7846,14933,7611,14810,7357,14682,7069,14552,6656,14421,6316,14251,5948,14007,5528,15356,5942,15356,5977,15353,6119,15348,6294,15332,6551,15302,6824,15249,7044,15171,7122,15070,7050,14949,6861,14818,6611,14679,6349,14538,6067,14398,5651,14189,5311,13935,4958,15359,4123,15359,4153,15356,4296,15353,4646,15338,5160,15311,5508,15263,5829,15188,6042,15088,6094,14966,6001,14826,5796,14678,5543,14527,5287,14377,4985,14133,4586,13869,4257,15360,1563,15360,1642,15358,2076,15354,2636,15341,3350,15317,4019,15273,4429,15203,4732,15105,4911,14981,4932,14836,4818,14679,4621,14517,4386,14359,4156,14083,3795,13808,3437,15360,122,15360,137,15358,285,15355,636,15344,1274,15322,2177,15281,2765,15215,3223,15120,3451,14995,3569,14846,3567,14681,3466,14511,3305,14344,3121,14037,2800,13753,2467,15360,0,15360,1,15359,21,15355,89,15346,253,15325,479,15287,796,15225,1148,15133,1492,15008,1749,14856,1882,14685,1886,14506,1783,14324,1608,13996,1398,13702,1183]),Jn=null;function y_(){if(Jn===null)Jn=new Il(v_,16,16,Hi,Yn),Jn.name="DFG_LUT",Jn.minFilter=Pn,Jn.magFilter=Pn,Jn.wrapS=aa,Jn.wrapT=aa,Jn.generateMipmaps=!1,Jn.needsUpdate=!0;return Jn}class rc{constructor(e={}){let{canvas:t=Kh(),context:n=null,depth:i=!0,stencil:s=!1,alpha:r=!1,antialias:a=!1,premultipliedAlpha:o=!0,preserveDrawingBuffer:l=!1,powerPreference:c="default",failIfMajorPerformanceCaveat:h=!1,reversedDepthBuffer:d=!1,outputBufferType:u=zn}=e;this.isWebGLRenderer=!0;let f;if(n!==null){if(typeof WebGLRenderingContext<"u"&&n instanceof WebGLRenderingContext)throw Error("THREE.WebGLRenderer: WebGL 1 is not supported since r163.");f=n.getContextAttributes().alpha}else f=r;let _=u,S=new Set([zo,Bo,Oo]),p=new Set([zn,yi,ar,ki,Uo,Fo]),m=new Uint32Array(4),b=new Int32Array(4),w={textures:[],min:[],max:[],resolution:[]},y=null,E=null,R=[],g=[],M=null;this.domElement=t,this.debug={checkShaderErrors:!0,diagnostics:{keywords:!1},onShaderError:null},this.autoClear=!0,this.autoClearColor=!0,this.autoClearDepth=!0,this.autoClearStencil=!0,this.sortObjects=!0,this.clippingPlanes=[],this.localClippingEnabled=!1,this.toneMapping=Zn,this.toneMappingExposure=1,this.transmissionResolutionScale=1;let I=this,B=!1,N=null,G=null,j=null,A=null;this._outputColorSpace=bs;let X=0,Y=0,z=null,oe=-1,W=null,Z=new Ht,se=new Ht,Ee=null,K=new Ve(0),ie=0,{width:Ce,height:Ue}=t,Fe=1,Me=null,ft=null,at=new Ht(0,0,Ce,Ue),Xe=new Ht(0,0,Ce,Ue),ht=!1,ee=new Bi,ce=new xa,de=!1,we=!1,Te=new Et,ze=new C,Oe=new Ht,$e={background:null,fog:null,environment:null,overrideMaterial:null,isScene:!0},rt=!1;function xt(){return z===null?Fe:1}let D=n;function Wt(v,L){return t.getContext(v,L)}let tt,Ft,_e,St,We,qe,Pt,T,x,O,ne,te,le,fe,H,Q,pe,P,J,V,re,he,ue;try{let v={alpha:!0,depth:i,stencil:s,antialias:a,premultipliedAlpha:o,preserveDrawingBuffer:l,powerPreference:c,failIfMajorPerformanceCaveat:h};if("setAttribute"in t)t.setAttribute("data-engine",`three.js r${th}`);if(t.addEventListener("webglcontextlost",ye,!1),t.addEventListener("webglcontextrestored",Ge,!1),t.addEventListener("webglcontextcreationerror",st,!1),D===null){if(D=Wt("webgl2",v),D===null)if(Wt("webgl2"))throw Error("THREE.WebGLRenderer: Error creating WebGL context with your selected attributes.");else throw Error("THREE.WebGLRenderer: Error creating WebGL context.")}De()}catch(v){throw t.removeEventListener("webglcontextlost",ye,!1),t.removeEventListener("webglcontextrestored",Ge,!1),t.removeEventListener("webglcontextcreationerror",st,!1),Ke("WebGLRenderer: "+v.message),v}function De(){if(tt=new I0(D),tt.init(),re=new f_(D,tt),Ft=new y0(D,tt,e,re),_e=new u_(D,tt),Ft.reversedDepthBuffer&&d)_e.buffers.depth.setReversed(!0);G=D.createFramebuffer(),j=D.createFramebuffer(),A=D.createFramebuffer(),St=new D0(D),We=new Kg,qe=new d_(D,tt,_e,We,Ft,re,St),Pt=new P0(I),T=new Ff(D),he=new x0(D,T),x=new L0(D,T,St,he),O=new F0(D,x,T,he,St),P=new U0(D,Ft,qe),H=new S0(We),ne=new $g(I,Pt,tt,Ft,he,H),te=new __(I,We),le=new jg,fe=new r_(tt),pe=new _0(I,Pt,_e,O,f,o),Q=new h_(I,O,Ft),ue=new x_(D,St,Ft,_e),J=new v0(D,tt,St),V=new N0(D,tt,St),St.programs=ne.programs,I.capabilities=Ft,I.extensions=tt,I.properties=We,I.renderLists=le,I.shadowMap=Q,I.state=_e,I.info=St}if(_!==zn)M=new B0(_,t.width,t.height,a,i,s);let Ne=new ju(I,D);this.xr=Ne,this.getContext=function(){return D},this.getContextAttributes=function(){return D.getContextAttributes()},this.forceContextLoss=function(){let v=tt.get("WEBGL_lose_context");if(v)v.loseContext()},this.forceContextRestore=function(){let v=tt.get("WEBGL_lose_context");if(v)v.restoreContext()},this.getPixelRatio=function(){return Fe},this.setPixelRatio=function(v){if(v===void 0)return;Fe=v,this.setSize(Ce,Ue,!1)},this.getSize=function(v){return v.set(Ce,Ue)},this.setSize=function(v,L,k=!0){if(Ne.isPresenting){Je("WebGLRenderer: Can't change size while VR device is presenting.");return}if(Ce=v,Ue=L,t.width=Math.floor(v*Fe),t.height=Math.floor(L*Fe),k===!0)t.style.width=v+"px",t.style.height=L+"px";if(M!==null)M.setSize(t.width,t.height);this.setViewport(0,0,v,L)},this.getDrawingBufferSize=function(v){return v.set(Ce*Fe,Ue*Fe).floor()},this.setDrawingBufferSize=function(v,L,k){Ce=v,Ue=L,Fe=k,t.width=Math.floor(v*k),t.height=Math.floor(L*k),this.setViewport(0,0,v,L)},this.setEffects=function(v){if(_===zn){Ke("WebGLRenderer: setEffects() requires outputBufferType set to HalfFloatType or FloatType.");return}if(v){for(let L=0;L<v.length;L++)if(v[L].isOutputPass===!0){Je("WebGLRenderer: OutputPass is not needed in setEffects(). Tone mapping and color space conversion are applied automatically.");break}}M.setEffects(v||[])},this.getCurrentViewport=function(v){return v.copy(Z)},this.getViewport=function(v){return v.copy(at)},this.setViewport=function(v,L,k,F){if(v.isVector4)at.set(v.x,v.y,v.z,v.w);else at.set(v,L,k,F);_e.viewport(Z.copy(at).multiplyScalar(xt()).round())},this.getScissor=function(v){return v.copy(Xe)},this.setScissor=function(v,L,k,F){if(v.isVector4)Xe.set(v.x,v.y,v.z,v.w);else Xe.set(v,L,k,F);_e.scissor(se.copy(Xe).multiplyScalar(xt()).round())},this.getScissorTest=function(){return ht},this.setScissorTest=function(v){_e.setScissorTest(ht=v)},this.setOpaqueSort=function(v){Me=v},this.setTransparentSort=function(v){ft=v},this.getClearColor=function(v){return v.copy(pe.getClearColor())},this.setClearColor=function(){pe.setClearColor(...arguments)},this.getClearAlpha=function(){return pe.getClearAlpha()},this.setClearAlpha=function(){pe.setClearAlpha(...arguments)},this.clear=function(v=!0,L=!0,k=!0){let F=0;if(v){let U=!1;if(z!==null){let me=z.texture.format;U=S.has(me)}if(U){let me=z.texture.type,Ae=p.has(me),ge=pe.getClearColor(),Se=pe.getClearAlpha(),{r:Pe,g:Qe,b:lt}=ge;if(Ae)m[0]=Pe,m[1]=Qe,m[2]=lt,m[3]=Se,D.clearBufferuiv(D.COLOR,0,m);else b[0]=Pe,b[1]=Qe,b[2]=lt,b[3]=Se,D.clearBufferiv(D.COLOR,0,b)}else F|=D.COLOR_BUFFER_BIT}if(L)F|=D.DEPTH_BUFFER_BIT,this.state.buffers.depth.setMask(!0);if(k)F|=D.STENCIL_BUFFER_BIT,this.state.buffers.stencil.setMask(4294967295);if(F!==0)D.clear(F)},this.clearColor=function(){this.clear(!0,!1,!1)},this.clearDepth=function(){this.clear(!1,!0,!1)},this.clearStencil=function(){this.clear(!1,!1,!0)},this.setNodesHandler=function(v){v.setRenderer(this),N=v},this.dispose=function(){t.removeEventListener("webglcontextlost",ye,!1),t.removeEventListener("webglcontextrestored",Ge,!1),t.removeEventListener("webglcontextcreationerror",st,!1),pe.dispose(),le.dispose(),fe.dispose(),qe.dispose(),We.dispose(),Pt.dispose(),O.dispose(),x.dispose(),he.dispose(),ue.dispose(),ne.dispose(),Ne.dispose(),Ne.removeEventListener("sessionstart",wr),Ne.removeEventListener("sessionend",Tr),Kn.stop()};function ye(v){v.preventDefault(),wl("WebGLRenderer: Context Lost."),B=!0}function Ge(){wl("WebGLRenderer: Context Restored."),B=!1;let v=St.autoReset,L=Q.enabled,k=Q.autoUpdate,F=Q.needsUpdate,U=Q.type;De(),St.autoReset=v,Q.enabled=L,Q.autoUpdate=k,Q.needsUpdate=F,Q.type=U}function st(v){Ke("WebGLRenderer: A WebGL context could not be created. Reason: ",v.statusMessage)}function xe(v){let L=v.target;L.removeEventListener("dispose",xe),gt(L)}function gt(v){Xt(v),We.remove(v)}function Xt(v){let L=We.get(v).programs;if(L!==void 0){if(L.forEach(function(k){ne.releaseProgram(k)}),v.isShaderMaterial)ne.releaseShaderCache(v)}}this.renderBufferDirect=function(v,L,k,F,U,me){if(L===null)L=$e;let Ae=U.isMesh&&U.matrixWorld.determinantAffine()<0,ge=Bs(v,L,k,F,U);_e.setMaterial(F,Ae);let Se=k.index,Pe=1;if(F.wireframe===!0){if(Se=x.getWireframeAttribute(k),Se===void 0)return;Pe=2}let Qe=k.drawRange,lt=k.attributes.position,Ie=Qe.start*Pe,ut=(Qe.start+Qe.count)*Pe;if(me!==null)Ie=Math.max(Ie,me.start*Pe),ut=Math.min(ut,(me.start+me.count)*Pe);if(Se!==null)Ie=Math.max(Ie,0),ut=Math.min(ut,Se.count);else if(lt!==void 0&&lt!==null)Ie=Math.max(Ie,0),ut=Math.min(ut,lt.count);let It=ut-Ie;if(It<0||It===1/0)return;he.setup(U,F,ge,k,Se);let yt,je=J;if(Se!==null)yt=T.get(Se),je=V,je.setIndex(yt);if(U.isMesh)if(F.wireframe===!0)_e.setLineWidth(F.wireframeLinewidth*xt()),je.setMode(D.LINES);else je.setMode(D.TRIANGLES);else if(U.isLine){let Lt=F.linewidth;if(Lt===void 0)Lt=1;if(_e.setLineWidth(Lt*xt()),U.isLineSegments)je.setMode(D.LINES);else if(U.isLineLoop)je.setMode(D.LINE_LOOP);else je.setMode(D.LINE_STRIP)}else if(U.isPoints)je.setMode(D.POINTS);else if(U.isSprite)je.setMode(D.TRIANGLES);if(U.isBatchedMesh)if(!tt.get("WEBGL_multi_draw")){let{_multiDrawStarts:Lt,_multiDrawCounts:Re,_multiDrawCount:Rt}=U,_t=Se?T.get(Se).bytesPerElement:1,zt=We.get(F).currentProgram.getUniforms();for(let Tt=0;Tt<Rt;Tt++)zt.setValue(D,"_gl_DrawID",Tt),je.render(Lt[Tt]/_t,Re[Tt])}else je.renderMultiDraw(U._multiDrawStarts,U._multiDrawCounts,U._multiDrawCount);else if(U.isInstancedMesh)je.renderInstances(Ie,It,U.count);else if(k.isInstancedBufferGeometry){let Lt=k._maxInstanceCount!==void 0?k._maxInstanceCount:1/0,Re=Math.min(k.instanceCount,Lt);je.renderInstances(Ie,It,Re)}else je.render(Ie,It)};function vn(v,L,k,F){if(N!==null&&v.isNodeMaterial)N.setObject(F,v);if(de===!0)H.setState(v,k,!1);if(v.transparent===!0&&v.side===hn&&v.forceSinglePass===!1)v.side=cn,v.needsUpdate=!0,pn(v,L,F),v.side=_i,v.needsUpdate=!0,pn(v,L,F),v.side=hn;else pn(v,L,F)}this.compile=function(v,L,k=null){if(k===null)k=v;if(N!==null)N.renderStart(v,L,k);if(E=fe.get(k),E.init(L),g.push(E),k.traverseVisible(function(U){if(U.isLight&&U.layers.test(L.layers)){if(E.pushLight(U),U.castShadow)E.pushShadow(U)}}),v!==k)v.traverseVisible(function(U){if(U.isLight&&U.layers.test(L.layers)){if(E.pushLight(U),U.castShadow)E.pushShadow(U)}});if(E.setupLights(),N!==null)N.updateLights(E.state.lightsArray);if(we=this.localClippingEnabled,de=H.init(this.clippingPlanes,we),de===!0)H.setGlobalState(this.clippingPlanes,L);if(N!==null)Q.render(E.state.shadowsArray,k,L);let F=new Set;if(v.traverse(function(U){if(!(U.isMesh||U.isPoints||U.isLine||U.isSprite))return;let me=U.material;if(me)if(Array.isArray(me))for(let Ae=0;Ae<me.length;Ae++){let ge=me[Ae];vn(ge,k,L,U),F.add(ge)}else vn(me,k,L,U),F.add(me)}),E=g.pop(),N!==null)N.renderEnd();return F},this.compileAsync=function(v,L,k=null){let F=this.compile(v,L,k);return new Promise((U)=>{function me(){if(F.forEach(function(Ae){let Se=We.get(Ae).currentProgram;if(Se===void 0||Se.isReady())F.delete(Ae)}),F.size===0){U(v);return}setTimeout(me,10)}if(tt.get("KHR_parallel_shader_compile")!==null)me();else setTimeout(me,10)})};let Mn=null;function Ei(v){if(Mn)Mn(v)}function wr(){Kn.stop()}function Tr(){Kn.start()}let Kn=new Ou;if(Kn.setAnimationLoop(Ei),typeof self<"u")Kn.setContext(self);this.setAnimationLoop=function(v){Mn=v,Ne.setAnimationLoop(v),v===null?Kn.stop():Kn.start()},Ne.addEventListener("sessionstart",wr),Ne.addEventListener("sessionend",Tr),this.render=function(v,L){if(L!==void 0&&L.isCamera!==!0){Ke("WebGLRenderer.render: camera is not an instance of THREE.Camera.");return}if(B===!0)return;if(N!==null)N.renderStart(v,L);let k=Ne.enabled===!0&&Ne.isPresenting===!0,F=M!==null&&(z===null||k)&&M.begin(I,z);if(v.matrixWorldAutoUpdate===!0)v.updateMatrixWorld();if(L.parent===null&&L.matrixWorldAutoUpdate===!0)L.updateMatrixWorld();if(Ne.enabled===!0&&Ne.isPresenting===!0&&(M===null||M.isCompositing()===!1)){if(Ne.cameraAutoUpdate===!0)Ne.updateCamera(L);L=Ne.getCamera()}if(v.isScene===!0)v.onBeforeRender(I,v,L,z);if(E=fe.get(v,g.length),E.init(L),E.state.textureUnits=qe.getTextureUnits(),g.push(E),Te.multiplyMatrices(L.projectionMatrix,L.matrixWorldInverse),L.isArrayCamera)ce.setFromArrayCamera(L);else ee.setFromProjectionMatrix(Te,bl,L.reversedDepth);if(we=this.localClippingEnabled,de=H.init(this.clippingPlanes,we),y=le.get(v,R.length),y.init(),R.push(y),this.info.render.frame++,Ne.enabled===!0&&Ne.isPresenting===!0){let Ae=I.xr.getDepthSensingMesh();if(Ae!==null)Ds(Ae,L,-1/0,I.sortObjects)}if(Ds(v,L,0,I.sortObjects),y.finish(),N!==null)N.updateLights(E.state.lightsArray);if(I.sortObjects===!0)y.sort(Me,ft);if(rt=Ne.enabled===!1||Ne.isPresenting===!1||Ne.hasDepthSensing()===!1,rt)pe.addToRenderList(y,v);if(this.info.autoReset===!0)this.info.reset();if(de===!0)H.beginShadows();let U=E.state.shadowsArray;if(Q.render(U,v,L),de===!0)H.endShadows();if((F&&M.hasRenderPass())===!1){let Ae=y.opaque,ge=y.transmissive;if(E.setupLights(),L.isArrayCamera){let Se=L.cameras;if(ge.length>0)for(let Pe=0,Qe=Se.length;Pe<Qe;Pe++){let lt=Se[Pe];bn(Ae,ge,v,lt)}if(rt)pe.render(v);for(let Pe=0,Qe=Se.length;Pe<Qe;Pe++){let lt=Se[Pe];Er(y,v,lt,lt.viewport)}}else{if(ge.length>0)bn(Ae,ge,v,L);if(rt)pe.render(v);Er(y,v,L)}}if(z!==null&&Y===0)qe.updateMultisampleRenderTarget(z),qe.updateRenderTargetMipmap(z);if(F)M.end(I);if(v.isScene===!0)v.onAfterRender(I,v,L);if(he.resetDefaultState(),oe=-1,W=null,g.pop(),g.length>0){if(E=g[g.length-1],qe.setTextureUnits(E.state.textureUnits),de===!0)H.setGlobalState(I.clippingPlanes,E.state.camera)}else E=null;if(R.pop(),R.length>0)y=R[R.length-1];else y=null;if(N!==null)N.renderEnd()};function Ds(v,L,k,F){if(v.visible===!1)return;if(v.layers.test(L.layers)){if(v.isGroup)k=v.renderOrder;else if(v.isLOD){if(v.autoUpdate===!0)v.update(L)}else if(v.isLight){if(E.pushLight(v),v.castShadow)E.pushShadow(v)}else if(v.isSprite){let Ae=L.isArrayCamera?ce:ee;if(!v.frustumCulled||v.intersectsFrustum(Ae)){if(F)Oe.setFromMatrixPosition(v.matrixWorld).applyMatrix4(Te);let ge=O.update(v),Se=v.material;if(Se.visible)y.push(v,ge,Se,k,Oe.z,null,L)}}else if(v.isMesh||v.isLine||v.isPoints){let Ae=L.isArrayCamera?ce:ee;if(!v.frustumCulled||v.intersectsFrustum(Ae)){let ge=O.update(v),Se=v.material;if(F){if(v.boundingSphere!==void 0){if(v.boundingSphere===null)v.computeBoundingSphere();Oe.copy(v.boundingSphere.center)}else{if(ge.boundingSphere===null)ge.computeBoundingSphere();Oe.copy(ge.boundingSphere.center)}Oe.applyMatrix4(v.matrixWorld).applyMatrix4(Te)}if(Array.isArray(Se)){let Pe=ge.groups;for(let Qe=0,lt=Pe.length;Qe<lt;Qe++){let Ie=Pe[Qe],ut=Se[Ie.materialIndex];if(ut&&ut.visible)y.push(v,ge,ut,k,Oe.z,Ie,L)}}else if(Se.visible)y.push(v,ge,Se,k,Oe.z,null,L)}}}let me=v.children;for(let Ae=0,ge=me.length;Ae<ge;Ae++)Ds(me[Ae],L,k,F)}function Er(v,L,k,F){let{opaque:U,transmissive:me,transparent:Ae}=v;if(E.setupLightsView(k),de===!0)H.setGlobalState(I.clippingPlanes,k);if(F)_e.viewport(Z.copy(F));if(U.length>0)dn(U,L,k);if(me.length>0)dn(me,L,k);if(Ae.length>0)dn(Ae,L,k);_e.buffers.depth.setTest(!0),_e.buffers.depth.setMask(!0),_e.buffers.color.setMask(!0),_e.setPolygonOffset(!1)}function bn(v,L,k,F){if((k.isScene===!0?k.overrideMaterial:null)!==null)return;if(E.state.transmissionRenderTarget[F.id]===void 0){let Ie=tt.has("EXT_color_buffer_half_float")||tt.has("EXT_color_buffer_float");E.state.transmissionRenderTarget[F.id]=new In(1,1,{generateMipmaps:!0,type:Ie?Yn:zn,minFilter:vi,samples:Math.max(4,Ft.samples),stencilBuffer:s,resolveDepthBuffer:!1,resolveStencilBuffer:!1,storeMultisampledDepthBuffer:!1,storeMultisampledStencilBuffer:!1,colorSpace:mt.workingColorSpace})}let me=E.state.transmissionRenderTarget[F.id],Ae=F.viewport||Z;me.setSize(Ae.z*I.transmissionResolutionScale,Ae.w*I.transmissionResolutionScale);let ge=I.getRenderTarget(),Se=I.getActiveCubeFace(),Pe=I.getActiveMipmapLevel();if(I.setRenderTarget(me),I.getClearColor(K),ie=I.getClearAlpha(),ie<1)I.setClearColor(16777215,0.5);if(I.clear(),rt)pe.render(k);let Qe=I.toneMapping;I.toneMapping=Zn;let lt=F.viewport;if(F.viewport!==void 0)F.viewport=void 0;if(E.setupLightsView(F),de===!0)H.setGlobalState(I.clippingPlanes,F);if(dn(v,k,F),qe.updateMultisampleRenderTarget(me),qe.updateRenderTargetMipmap(me),tt.has("WEBGL_multisampled_render_to_texture")===!1){let Ie=!1;for(let ut=0,It=L.length;ut<It;ut++){let yt=L[ut],{object:je,geometry:Lt,material:Re,group:Rt}=yt;if(Re.side===hn&&je.layers.test(F.layers)){let _t=Re.side;Re.side=cn,Re.needsUpdate=!0,Us(je,k,F,Lt,Re,Rt),Re.side=_t,Re.needsUpdate=!0,Ie=!0}}if(Ie===!0)qe.updateMultisampleRenderTarget(me),qe.updateRenderTargetMipmap(me)}if(I.setRenderTarget(ge,Se,Pe),I.setClearColor(K,ie),lt!==void 0)F.viewport=lt;I.toneMapping=Qe}function dn(v,L,k){let F=L.isScene===!0?L.overrideMaterial:null;for(let U=0,me=v.length;U<me;U++){let Ae=v[U],{object:ge,geometry:Se,group:Pe}=Ae,Qe=Ae.material;if(Qe.allowOverride===!0&&F!==null)Qe=F;if(ge.layers.test(k.layers))Us(ge,L,k,Se,Qe,Pe)}}function Us(v,L,k,F,U,me){if(N!==null&&U.isNodeMaterial)N.setObject(v,U);if(v.onBeforeRender(I,L,k,F,U,me),v.modelViewMatrix.multiplyMatrices(k.matrixWorldInverse,v.matrixWorld),v.normalMatrix.getNormalMatrix(v.modelViewMatrix),U.onBeforeRender(I,L,k,F,v,me),U.transparent===!0&&U.side===hn&&U.forceSinglePass===!1)U.side=cn,U.needsUpdate=!0,I.renderBufferDirect(k,L,F,U,v,me),U.side=_i,U.needsUpdate=!0,I.renderBufferDirect(k,L,F,U,v,me),U.side=hn;else I.renderBufferDirect(k,L,F,U,v,me);v.onAfterRender(I,L,k,F,U,me)}function Fs(v){let L=0;for(let k of v)if(k.texture!==null)L++;return L}function pn(v,L,k){if(L.isScene!==!0)L=$e;let F=We.get(v),U=E.state.lights,me=E.state.shadowsArray,Ae=U.state.version,ge=ne.getParameters(v,U.state,me,L,k,E.state.lightProbeGridArray),Se=ne.getProgramCacheKey(ge),Pe=F.programs;F.environment=v.isMeshStandardMaterial||v.isMeshLambertMaterial||v.isMeshPhongMaterial?L.environment:null,F.fog=L.fog;let Qe=v.isMeshStandardMaterial||v.isMeshLambertMaterial&&!v.envMap||v.isMeshPhongMaterial&&!v.envMap;if(F.envMap=Pt.get(v.envMap||F.environment,Qe),F.envMapRotation=F.environment!==null&&v.envMap===null?L.environmentRotation:v.envMapRotation,Pe===void 0)v.addEventListener("dispose",xe),Pe=new Map,F.programs=Pe,F.programVariants=new Map;let lt=Pe.get(Se);if(lt!==void 0){if(F.currentProgram===lt&&F.lightsStateVersion===Ae)return Os(v,ge),lt}else{if(ge.uniforms=ne.getUniforms(v),N!==null&&v.isNodeMaterial)N.build(v,k,ge);v.onBeforeCompile(ge,I),lt=ne.acquireProgram(ge,Se),Pe.set(Se,lt),F.uniforms=ge.uniforms}let Ie=F.uniforms;if(!v.isShaderMaterial&&!v.isRawShaderMaterial||v.clipping===!0)Ie.clippingPlanes=H.uniform;if(Os(v,ge),F.needsLights=ka(v),F.lightsStateVersion=Ae,F.needsLights)Ie.ambientLightColor.value=U.state.ambient,Ie.lightProbe.value=U.state.probe,Ie.sunLights.value=U.state.sun,Ie.sunLightShadows.value=U.state.sunShadow,Ie.directionalLights.value=U.state.directional,Ie.directionalLightShadows.value=U.state.directionalShadow,Ie.spotLights.value=U.state.spot,Ie.spotLightShadows.value=U.state.spotShadow,Ie.rectAreaLights.value=U.state.rectArea,Ie.ltc_1.value=U.state.rectAreaLTC1,Ie.ltc_2.value=U.state.rectAreaLTC2,Ie.pointLights.value=U.state.point,Ie.pointLightShadows.value=U.state.pointShadow,Ie.hemisphereLights.value=U.state.hemi,Ie.sunShadowMatrix.value=U.state.sunShadowMatrix,Ie.sunShadowCascade.value=U.state.sunShadowCascade,Ie.directionalShadowMatrix.value=U.state.directionalShadowMatrix,Ie.spotLightMatrix.value=U.state.spotLightMatrix,Ie.spotLightMap.value=U.state.spotLightMap,Ie.pointShadowMatrix.value=U.state.pointShadowMatrix;return F.numLightProbeGrids=Fs(E.state.lightProbeGridArray),F.currentProgram=lt,F.uniformsList=null,lt}function Qi(v,L,k,F,U){let me=We.get(v),Ae=me.currentProgram.id+","+F+","+U,ge=me.programVariants.get(Ae);if(ge===void 0)ge=pn(v,L,k),me.programVariants.set(Ae,ge);else me.currentProgram=ge,me.uniformsList=null,me.outputColorSpace=F,me.toneMapping=U;return ge}function Ai(v){if(v.uniformsList===null){let L=v.currentProgram.getUniforms();v.uniformsList=Sr.seqWithValue(L.seq,v.uniforms)}return v.uniformsList}function Os(v,L){let k=We.get(v);k.outputColorSpace=L.outputColorSpace,k.batching=L.batching,k.batchingColor=L.batchingColor,k.instancing=L.instancing,k.instancingColor=L.instancingColor,k.instancingMorph=L.instancingMorph,k.skinning=L.skinning,k.morphTargets=L.morphTargets,k.morphNormals=L.morphNormals,k.morphColors=L.morphColors,k.morphTargetsCount=L.morphTargetsCount,k.numClippingPlanes=L.numClippingPlanes,k.numIntersection=L.numClipIntersection,k.vertexAlphas=L.vertexAlphas,k.vertexTangents=L.vertexTangents,k.toneMapping=L.toneMapping}function Bs(v,L,k,F,U){if(L.isScene!==!0)L=$e;qe.resetTextureUnits();let me=L.fog,Ae=F.isMeshStandardMaterial||F.isMeshLambertMaterial||F.isMeshPhongMaterial?L.environment:null,ge=z===null?I.outputColorSpace:z.isXRRenderTarget===!0?z.texture.colorSpace:mt.workingColorSpace,Se=F.isMeshStandardMaterial||F.isMeshLambertMaterial&&!F.envMap||F.isMeshPhongMaterial&&!F.envMap,Pe=Pt.get(F.envMap||Ae,Se),Qe=F.vertexColors===!0&&!!k.attributes.color&&k.attributes.color.itemSize===4,lt=!!k.attributes.tangent&&(!!F.normalMap||F.anisotropy>0),Ie=!!k.morphAttributes.position,ut=!!k.morphAttributes.normal,It=!!k.morphAttributes.color,yt=Zn;if(F.toneMapped){if(z===null||z.isXRRenderTarget===!0)yt=I.toneMapping}let je=k.morphAttributes.position||k.morphAttributes.normal||k.morphAttributes.color,Lt=je!==void 0?je.length:0,Re=We.get(F),Rt=E.state.lights;if(de===!0){if(we===!0||v!==W){let Ct=v===W&&F.id===oe;H.setState(F,v,Ct)}}let _t=!1,zt=!1;if(F.version===Re.__version){if(Re.needsLights&&Re.lightsStateVersion!==Rt.state.version)_t=!0;else if(U.isBatchedMesh&&Re.batching===!1)_t=!0;else if(!U.isBatchedMesh&&Re.batching===!0)_t=!0;else if(U.isBatchedMesh&&Re.batchingColor===!0&&U._colorsTexture===null)_t=!0;else if(U.isBatchedMesh&&Re.batchingColor===!1&&U._colorsTexture!==null)_t=!0;else if(U.isInstancedMesh&&Re.instancing===!1)_t=!0;else if(!U.isInstancedMesh&&Re.instancing===!0)_t=!0;else if(U.isSkinnedMesh&&Re.skinning===!1)_t=!0;else if(!U.isSkinnedMesh&&Re.skinning===!0)_t=!0;else if(U.isInstancedMesh&&Re.instancingColor===!0&&U.instanceColor===null)_t=!0;else if(U.isInstancedMesh&&Re.instancingColor===!1&&U.instanceColor!==null)_t=!0;else if(U.isInstancedMesh&&Re.instancingMorph===!0&&U.morphTexture===null)_t=!0;else if(U.isInstancedMesh&&Re.instancingMorph===!1&&U.morphTexture!==null)_t=!0;else if(Re.envMap!==Pe)_t=!0;else if(F.fog===!0&&Re.fog!==me)_t=!0;else if(Re.numClippingPlanes!==void 0&&(Re.numClippingPlanes!==H.numPlanes||Re.numIntersection!==H.numIntersection))_t=!0;else if(Re.vertexAlphas!==Qe)_t=!0;else if(Re.vertexTangents!==lt)_t=!0;else if(Re.morphTargets!==Ie)_t=!0;else if(Re.morphNormals!==ut)_t=!0;else if(Re.morphColors!==It)_t=!0;else if(Re.morphTargetsCount!==Lt)_t=!0;else if(Re.numLightProbeGrids!==Fs(E.state.lightProbeGridArray))_t=!0;else if(Re.outputColorSpace!==ge||Re.toneMapping!==yt)zt=!0}else _t=!0,Re.__version=F.version;let Tt=Re.currentProgram;if(_t===!0||zt===!0){if(Tt=zt===!0?Qi(F,L,U,ge,yt):pn(F,L,U),N&&F.isNodeMaterial)N.onUpdateProgram(F,Tt,Re)}let ui=!1,wn=!1,Tn=!1,pt=Tt.getUniforms(),Vt=Re.uniforms;if(_e.useProgram(Tt.program))ui=!0,wn=!0,Tn=!0;if(F.id!==oe)oe=F.id,wn=!0;if(ui||W!==v){if(_e.buffers.depth.getReversed()&&v.reversedDepth!==!0)v._reversedDepth=!0,v.updateProjectionMatrix();pt.setValue(D,"projectionMatrix",v.projectionMatrix),pt.setValue(D,"viewMatrix",v.matrixWorldInverse);let Gt=pt.map.cameraPosition;if(Gt!==void 0)Gt.setValue(D,ze.setFromMatrixPosition(v.matrixWorld));if(Ft.logarithmicDepthBuffer)pt.setValue(D,"logDepthBufFC",2/(Math.log(v.far+1)/Math.LN2));if(F.isMeshPhongMaterial||F.isMeshToonMaterial||F.isMeshLambertMaterial||F.isMeshBasicMaterial||F.isMeshStandardMaterial||F.isShaderMaterial)pt.setValue(D,"isOrthographic",v.isOrthographicCamera===!0);if(W!==v)W=v,wn=!0,Tn=!0}if(Re.needsLights){if(Rt.state.sunShadowMap.length>0)pt.setValue(D,"sunShadowMap",Rt.state.sunShadowMap,qe);if(Rt.state.directionalShadowMap.length>0)pt.setValue(D,"directionalShadowMap",Rt.state.directionalShadowMap,qe);if(Rt.state.spotShadowMap.length>0)pt.setValue(D,"spotShadowMap",Rt.state.spotShadowMap,qe);if(Rt.state.pointShadowMap.length>0)pt.setValue(D,"pointShadowMap",Rt.state.pointShadowMap,qe)}if(U.isSkinnedMesh){pt.setOptional(D,U,"bindMatrix"),pt.setOptional(D,U,"bindMatrixInverse");let Ct=U.skeleton;if(Ct){if(Ct.boneTexture===null)Ct.computeBoneTexture();pt.setValue(D,"boneTexture",Ct.boneTexture,qe)}}if(U.isBatchedMesh){if(pt.setOptional(D,U,"batchingTexture"),pt.setValue(D,"batchingTexture",U._matricesTexture,qe),pt.setOptional(D,U,"batchingIdTexture"),pt.setValue(D,"batchingIdTexture",U._indirectTexture,qe),pt.setOptional(D,U,"batchingColorTexture"),U._colorsTexture!==null)pt.setValue(D,"batchingColorTexture",U._colorsTexture,qe)}let Ot=k.morphAttributes;if(Ot.position!==void 0||Ot.normal!==void 0||Ot.color!==void 0)P.update(U,k,Tt);if(wn||Re.receiveShadow!==U.receiveShadow)Re.receiveShadow=U.receiveShadow,pt.setValue(D,"receiveShadow",U.receiveShadow);if((F.isMeshStandardMaterial||F.isMeshLambertMaterial||F.isMeshPhongMaterial)&&F.envMap===null&&L.environment!==null)Vt.envMapIntensity.value=L.environmentIntensity;if(Vt.dfgLUT!==void 0)Vt.dfgLUT.value=y_();if(wn){if(pt.setValue(D,"toneMappingExposure",I.toneMappingExposure),Re.needsLights)Ga(Vt,Tn);if(me&&F.fog===!0)te.refreshFogUniforms(Vt,me);if(te.refreshMaterialUniforms(Vt,F,Fe,Ue,E.state.transmissionRenderTarget[v.id]),Re.needsLights&&Re.numLightProbeGrids>0){let Ct=w,Gt=0;for(let mn of E.state.lightProbeGridArray){if(mn.texture===null)continue;Ct.textures[Gt]=mn.texture,Ct.min[Gt]=mn.boundingBox.min,Ct.max[Gt]=mn.boundingBox.max,Ct.resolution[Gt]=mn.resolution,Gt++}for(let mn in Ct)Ct[mn].length=Gt;Vt.probesSH.value=Ct.textures,Vt.probesMin.value=Ct.min,Vt.probesMax.value=Ct.max,Vt.probesResolution.value=Ct.resolution}Sr.upload(D,Ai(Re),Vt,qe)}if(F.isShaderMaterial&&F.uniformsNeedUpdate===!0)Sr.upload(D,Ai(Re),Vt,qe),F.uniformsNeedUpdate=!1;if(F.isSpriteMaterial)pt.setValue(D,"center",U.center);if(pt.setValue(D,"modelViewMatrix",U.modelViewMatrix),pt.setValue(D,"normalMatrix",U.normalMatrix),pt.setValue(D,"modelMatrix",U.matrixWorld),F.uniformsGroups!==void 0){let Ct=F.uniformsGroups;for(let Gt=0,mn=Ct.length;Gt<mn;Gt++){let zs=Ct[Gt];ue.update(zs,Tt),ue.bind(zs,Tt)}}return Tt}function Ga(v,L){v.ambientLightColor.needsUpdate=L,v.lightProbe.needsUpdate=L,v.sunLights.needsUpdate=L,v.sunLightShadows.needsUpdate=L,v.directionalLights.needsUpdate=L,v.directionalLightShadows.needsUpdate=L,v.pointLights.needsUpdate=L,v.pointLightShadows.needsUpdate=L,v.spotLights.needsUpdate=L,v.spotLightShadows.needsUpdate=L,v.rectAreaLights.needsUpdate=L,v.hemisphereLights.needsUpdate=L}function ka(v){return v.isMeshLambertMaterial||v.isMeshToonMaterial||v.isMeshPhongMaterial||v.isMeshStandardMaterial||v.isShadowMaterial||v.isShaderMaterial&&v.lights===!0}this.getActiveCubeFace=function(){return X},this.getActiveMipmapLevel=function(){return Y},this.getRenderTarget=function(){return z},this.setRenderTargetTextures=function(v,L,k){let F=We.get(v);if(F.__autoAllocateDepthBuffer=v.resolveDepthBuffer===!1,F.__autoAllocateDepthBuffer===!1)F.__useRenderToTexture=!1;We.get(v.texture).__webglTexture=L,We.get(v.depthTexture).__webglTexture=F.__autoAllocateDepthBuffer?void 0:k,F.__hasExternalTextures=!0},this.setRenderTargetFramebuffer=function(v,L){let k=We.get(v);k.__webglFramebuffer=L,k.__useDefaultFramebuffer=L===void 0},this.setRenderTarget=function(v,L=0,k=0){z=v,X=L,Y=k;let F=null,U=!1,me=!1;if(v){let ge=We.get(v);if(ge.__useDefaultFramebuffer!==void 0){_e.bindFramebuffer(D.FRAMEBUFFER,ge.__webglFramebuffer),Z.copy(v.viewport),se.copy(v.scissor),Ee=v.scissorTest,_e.viewport(Z),_e.scissor(se),_e.setScissorTest(Ee),oe=-1;return}else if(ge.__webglFramebuffer===void 0)qe.setupRenderTarget(v);else if(ge.__hasExternalTextures)qe.rebindTextures(v,We.get(v.texture).__webglTexture,We.get(v.depthTexture).__webglTexture);else if(v.depthBuffer){let Qe=v.depthTexture;if(ge.__boundDepthTexture!==Qe){if(Qe!==null&&We.has(Qe)&&(v.width!==Qe.image.width||v.height!==Qe.image.height))throw Error("THREE.WebGLRenderer: Attached DepthTexture is initialized to the incorrect size.");qe.setupDepthRenderbuffer(v)}}let Se=v.texture;if(Se.isData3DTexture||Se.isDataArrayTexture||Se.isCompressedArrayTexture)me=!0;let Pe=We.get(v).__webglFramebuffer;if(v.isWebGLCubeRenderTarget){if(Array.isArray(Pe[L]))F=Pe[L][k];else F=Pe[L];U=!0}else if(v.samples>0&&qe.useMultisampledRTT(v)===!1)F=We.get(v).__webglMultisampledFramebuffer;else if(Array.isArray(Pe))F=Pe[k];else F=Pe;Z.copy(v.viewport),se.copy(v.scissor),Ee=v.scissorTest}else Z.copy(at).multiplyScalar(Fe).floor(),se.copy(Xe).multiplyScalar(Fe).floor(),Ee=ht;if(k!==0)F=G;if(_e.bindFramebuffer(D.FRAMEBUFFER,F))_e.drawBuffers(v,F);if(_e.viewport(Z),_e.scissor(se),_e.setScissorTest(Ee),U){let ge=We.get(v.texture);D.framebufferTexture2D(D.FRAMEBUFFER,D.COLOR_ATTACHMENT0,D.TEXTURE_CUBE_MAP_POSITIVE_X+L,ge.__webglTexture,k)}else if(me){let ge=L;for(let Se=0;Se<v.textures.length;Se++){let Pe=We.get(v.textures[Se]);D.framebufferTextureLayer(D.FRAMEBUFFER,D.COLOR_ATTACHMENT0+Se,Pe.__webglTexture,k,ge)}}else if(v!==null&&k!==0){let ge=We.get(v.texture);D.framebufferTexture2D(D.FRAMEBUFFER,D.COLOR_ATTACHMENT0,D.TEXTURE_2D,ge.__webglTexture,k)}oe=-1};function Dn(v){let L=We.get(v);if(L.__readFormat!==v.format||L.__readType!==v.type)L.__readFormat=v.format,L.__readType=v.type,L.__formatReadable=Ft.textureFormatReadable(v.format),L.__typeReadable=Ft.textureTypeReadable(v.type);return L}if(this.readRenderTargetPixels=function(v,L,k,F,U,me,Ae,ge=0){if(!(v&&v.isWebGLRenderTarget)){Ke("WebGLRenderer.readRenderTargetPixels: renderTarget is not THREE.WebGLRenderTarget.");return}let Se=We.get(v).__webglFramebuffer;if(v.isWebGLCubeRenderTarget&&Ae!==void 0){if(Se=Se[Ae],Array.isArray(Se))Se=Se[0]}if(Se){_e.bindFramebuffer(D.FRAMEBUFFER,Se);try{let Pe=v.textures[ge],{format:Qe,type:lt}=Pe;if(v.textures.length>1)D.readBuffer(D.COLOR_ATTACHMENT0+ge);let Ie=Dn(Pe);if(Ie.__formatReadable===!1){Ke("WebGLRenderer.readRenderTargetPixels: renderTarget is not in RGBA or implementation defined format.");return}if(Ie.__typeReadable===!1){Ke("WebGLRenderer.readRenderTargetPixels: renderTarget is not in UnsignedByteType or implementation defined type.");return}if(L>=0&&L<=v.width-F&&(k>=0&&k<=v.height-U))D.readPixels(L,k,F,U,re.convert(Qe),re.convert(lt),me)}finally{let Pe=z!==null?We.get(z).__webglFramebuffer:null;_e.bindFramebuffer(D.FRAMEBUFFER,Pe)}}},this.readRenderTargetPixelsAsync=async function(v,L,k,F,U,me,Ae,ge=0){if(!(v&&v.isWebGLRenderTarget))throw Error("THREE.WebGLRenderer.readRenderTargetPixels: renderTarget is not THREE.WebGLRenderTarget.");let Se=We.get(v).__webglFramebuffer;if(v.isWebGLCubeRenderTarget&&Ae!==void 0){if(Se=Se[Ae],Array.isArray(Se))Se=Se[0]}if(Se)if(L>=0&&L<=v.width-F&&(k>=0&&k<=v.height-U)){_e.bindFramebuffer(D.FRAMEBUFFER,Se);let Pe=v.textures[ge],{format:Qe,type:lt}=Pe;if(v.textures.length>1)D.readBuffer(D.COLOR_ATTACHMENT0+ge);let Ie=Dn(Pe);if(Ie.__formatReadable===!1)throw Error("THREE.WebGLRenderer.readRenderTargetPixelsAsync: renderTarget is not in RGBA or implementation defined format.");if(Ie.__typeReadable===!1)throw Error("THREE.WebGLRenderer.readRenderTargetPixelsAsync: renderTarget is not in UnsignedByteType or implementation defined type.");let ut=D.createBuffer();D.bindBuffer(D.PIXEL_PACK_BUFFER,ut),D.bufferData(D.PIXEL_PACK_BUFFER,me.byteLength,D.STREAM_READ),D.readPixels(L,k,F,U,re.convert(Qe),re.convert(lt),0),D.bindBuffer(D.PIXEL_PACK_BUFFER,null);let It=z!==null?We.get(z).__webglFramebuffer:null;_e.bindFramebuffer(D.FRAMEBUFFER,It);let yt=D.fenceSync(D.SYNC_GPU_COMMANDS_COMPLETE,0);return D.flush(),await jh(D,yt,4),D.bindBuffer(D.PIXEL_PACK_BUFFER,ut),D.getBufferSubData(D.PIXEL_PACK_BUFFER,0,me),D.bindBuffer(D.PIXEL_PACK_BUFFER,null),D.deleteBuffer(ut),D.deleteSync(yt),me}else throw Error("THREE.WebGLRenderer.readRenderTargetPixelsAsync: requested read bounds are out of range.")},this.copyFramebufferToTexture=function(v,L=null,k=0){let F=Math.pow(2,-k),U=Math.floor(v.image.width*F),me=Math.floor(v.image.height*F),Ae=L!==null?L.x:0,ge=L!==null?L.y:0;qe.setTexture2D(v,0),D.copyTexSubImage2D(D.TEXTURE_2D,k,0,0,Ae,ge,U,me),_e.unbindTexture()},this.copyTextureToTexture=function(v,L,k=null,F=null,U=0,me=0){let Ae,ge,Se,Pe,Qe,lt,Ie,ut,It,yt=v.isCompressedTexture?v.mipmaps[me]:v.image;if(k!==null)Ae=k.max.x-k.min.x,ge=k.max.y-k.min.y,Se=k.isBox3?k.max.z-k.min.z:1,Pe=k.min.x,Qe=k.min.y,lt=k.isBox3?k.min.z:0;else{let pt=Math.pow(2,-U);if(Ae=Math.floor(yt.width*pt),ge=Math.floor(yt.height*pt),v.isDataArrayTexture)Se=yt.depth;else if(v.isData3DTexture)Se=Math.floor(yt.depth*pt);else Se=1;Pe=0,Qe=0,lt=0}if(F!==null)Ie=F.x,ut=F.y,It=F.z;else Ie=0,ut=0,It=0;let je=re.convert(L.format),Lt=re.convert(L.type),Re;if(L.isData3DTexture)qe.setTexture3D(L,0),Re=D.TEXTURE_3D;else if(L.isDataArrayTexture||L.isCompressedArrayTexture)qe.setTexture2DArray(L,0),Re=D.TEXTURE_2D_ARRAY;else qe.setTexture2D(L,0),Re=D.TEXTURE_2D;_e.activeTexture(D.TEXTURE0),_e.pixelStorei(D.UNPACK_FLIP_Y_WEBGL,L.flipY),_e.pixelStorei(D.UNPACK_PREMULTIPLY_ALPHA_WEBGL,L.premultiplyAlpha),_e.pixelStorei(D.UNPACK_ALIGNMENT,L.unpackAlignment);let Rt=_e.getParameter(D.UNPACK_ROW_LENGTH),_t=_e.getParameter(D.UNPACK_IMAGE_HEIGHT),zt=_e.getParameter(D.UNPACK_SKIP_PIXELS),Tt=_e.getParameter(D.UNPACK_SKIP_ROWS),ui=_e.getParameter(D.UNPACK_SKIP_IMAGES);_e.pixelStorei(D.UNPACK_ROW_LENGTH,yt.width),_e.pixelStorei(D.UNPACK_IMAGE_HEIGHT,yt.height),_e.pixelStorei(D.UNPACK_SKIP_PIXELS,Pe),_e.pixelStorei(D.UNPACK_SKIP_ROWS,Qe),_e.pixelStorei(D.UNPACK_SKIP_IMAGES,lt);let wn=v.isDataArrayTexture||v.isData3DTexture,Tn=L.isDataArrayTexture||L.isData3DTexture;if(v.isDepthTexture){let pt=We.get(v),Vt=We.get(L),Ot=We.get(pt.__renderTarget),Ct=We.get(Vt.__renderTarget);_e.bindFramebuffer(D.READ_FRAMEBUFFER,Ot.__webglFramebuffer),_e.bindFramebuffer(D.DRAW_FRAMEBUFFER,Ct.__webglFramebuffer);for(let Gt=0;Gt<Se;Gt++){if(wn)D.framebufferTextureLayer(D.READ_FRAMEBUFFER,D.COLOR_ATTACHMENT0,We.get(v).__webglTexture,U,lt+Gt),D.framebufferTextureLayer(D.DRAW_FRAMEBUFFER,D.COLOR_ATTACHMENT0,We.get(L).__webglTexture,me,It+Gt);D.blitFramebuffer(Pe,Qe,Pe+Ae,Qe+ge,Ie,ut,Ie+Ae,ut+ge,D.DEPTH_BUFFER_BIT,D.NEAREST)}_e.bindFramebuffer(D.READ_FRAMEBUFFER,null),_e.bindFramebuffer(D.DRAW_FRAMEBUFFER,null)}else if(U!==0||v.isRenderTargetTexture||We.has(v)){let pt=We.get(v),Vt=We.get(L);_e.bindFramebuffer(D.READ_FRAMEBUFFER,j),_e.bindFramebuffer(D.DRAW_FRAMEBUFFER,A);for(let Ot=0;Ot<Se;Ot++){if(wn)D.framebufferTextureLayer(D.READ_FRAMEBUFFER,D.COLOR_ATTACHMENT0,pt.__webglTexture,U,lt+Ot);else D.framebufferTexture2D(D.READ_FRAMEBUFFER,D.COLOR_ATTACHMENT0,D.TEXTURE_2D,pt.__webglTexture,U);if(Tn)D.framebufferTextureLayer(D.DRAW_FRAMEBUFFER,D.COLOR_ATTACHMENT0,Vt.__webglTexture,me,It+Ot);else D.framebufferTexture2D(D.DRAW_FRAMEBUFFER,D.COLOR_ATTACHMENT0,D.TEXTURE_2D,Vt.__webglTexture,me);if(U!==0)D.blitFramebuffer(Pe,Qe,Pe+Ae,Qe+ge,Ie,ut,Ie+Ae,ut+ge,D.COLOR_BUFFER_BIT,D.NEAREST);else if(Tn)D.copyTexSubImage3D(Re,me,Ie,ut,It+Ot,Pe,Qe,Ae,ge);else D.copyTexSubImage2D(Re,me,Ie,ut,Pe,Qe,Ae,ge)}_e.bindFramebuffer(D.READ_FRAMEBUFFER,null),_e.bindFramebuffer(D.DRAW_FRAMEBUFFER,null)}else if(Tn)if(v.isDataTexture||v.isData3DTexture)D.texSubImage3D(Re,me,Ie,ut,It,Ae,ge,Se,je,Lt,yt.data);else if(L.isCompressedArrayTexture)D.compressedTexSubImage3D(Re,me,Ie,ut,It,Ae,ge,Se,je,yt.data);else D.texSubImage3D(Re,me,Ie,ut,It,Ae,ge,Se,je,Lt,yt);else if(v.isDataTexture)D.texSubImage2D(D.TEXTURE_2D,me,Ie,ut,Ae,ge,je,Lt,yt.data);else if(v.isCompressedTexture)D.compressedTexSubImage2D(D.TEXTURE_2D,me,Ie,ut,yt.width,yt.height,je,yt.data);else D.texSubImage2D(D.TEXTURE_2D,me,Ie,ut,Ae,ge,je,Lt,yt);if(_e.pixelStorei(D.UNPACK_ROW_LENGTH,Rt),_e.pixelStorei(D.UNPACK_IMAGE_HEIGHT,_t),_e.pixelStorei(D.UNPACK_SKIP_PIXELS,zt),_e.pixelStorei(D.UNPACK_SKIP_ROWS,Tt),_e.pixelStorei(D.UNPACK_SKIP_IMAGES,ui),me===0&&L.generateMipmaps===!0&&L.mipmapsAutoUpdate===!0)D.generateMipmap(Re);_e.unbindTexture()},this.initRenderTarget=function(v){if(We.get(v).__webglFramebuffer===void 0)qe.setupRenderTarget(v)},this.initTexture=function(v){if(v.isCubeTexture)qe.setTextureCube(v,0);else if(v.isData3DTexture)qe.setTexture3D(v,0);else if(v.isDataArrayTexture||v.isCompressedArrayTexture)qe.setTexture2DArray(v,0);else qe.setTexture2D(v,0);_e.unbindTexture()},this.resetState=function(){X=0,Y=0,z=null,_e.reset(),he.reset()},typeof __THREE_DEVTOOLS__<"u")__THREE_DEVTOOLS__.dispatchEvent(new CustomEvent("observe",{detail:this}))}get coordinateSystem(){return bl}get outputColorSpace(){return this._outputColorSpace}set outputColorSpace(e){this._outputColorSpace=e;let t=this.getContext();t.drawingBufferColorSpace=mt._getDrawingBufferColorSpace(e),t.unpackColorSpace=mt._getUnpackColorSpace()}}var td=["M685 967l-2 3 -1 3 -12 -1 -13 0 -7 -2 -3 -1 13 0 12 0 4 -2 3 -2Z","M118 964l-11 1 -7 -2 -3 -2 -1 0 -3 -2 3 -2 11 1 5 2 5 2Z","M767 956l7 2 3 4 0 2 0 3 -8 2 -10 1 -10 2 -12 1 -14 0 -7 -2 1 -3 12 -1 5 -2 3 -3 3 -2 3 -2 4 -2 3 0 9 -1Z","M334 930l8 1 7 -1 -4 2 -5 1 -8 0 -6 -2 2 -2Z","M310 930l8 2 -3 0 -7 -1 -8 -1 4 -1Z","M461 921l6 1 6 -1 4 4 -5 -1 -7 0 -7 0 -7 0 -6 -1 -3 -2 3 -1 8 1Z","M635 916l0 2 -1 2 -1 3 -7 0 -6 1 -8 0 3 -2 -7 1 -6 1 -4 -2 -1 -2 7 -3 3 0 7 0 2 -3 0 -2 0 -5 3 -2 5 -1 3 2 2 2 2 3 2 2Z","M691 877l-3 1 -4 -1 -5 1 -4 1 -4 2 -3 1 0 3 0 2 3 2 -4 1 -6 0 -3 2 -3 2 -4 2 -1 3 2 2 3 2 5 1 4 2 3 2 1 2 2 2 2 2 2 2 1 6 2 2 0 2 2 2 -1 3 -3 3 -4 1 -7 1 -3 2 -3 2 -9 2 -7 1 -7 1 -8 2 -5 2 -9 0 -10 0 -9 0 -9 0 1 3 9 1 6 1 4 2 -6 2 -10 -1 -8 2 -1 2 0 2 7 2 1 2 7 3 12 0 11 2 8 2 10 2 14 0 14 2 10 2 10 2 6 2 3 2 7 -2 9 -1 10 -2 12 -1 10 -2 14 0 14 1 11 1 4 -2 8 -2 14 0 12 -2 10 -1 12 -1 13 -1 9 -1 -4 -2 -3 -2 0 -2 -11 0 -12 1 -11 0 -1 -2 0 -4 3 -2 8 -1 10 -1 7 -2 7 -2 5 -2 7 -1 8 -1 4 0 9 0 8 -1 7 -1 7 -1 6 -2 8 -2 5 -2 6 -1 1 -2 -6 -2 2 -2 4 -2 6 -1 6 -1 6 -2 5 -2 2 -3 4 -2 7 1 3 2 7 0 0 -2 3 -2 6 0 2 2 6 1 8 -1 7 -1 6 0 3 3 6 -2 6 -1 6 -1 7 -1 5 -1 7 -1 5 -1 3 -2 4 1 6 -1 4 3 4 2 6 -1 3 -2 5 -2 8 0 2 3 5 -3 6 0 7 0 6 0 6 0 6 1 3 2 3 1 7 -1 6 0 7 0 6 0 6 -1 6 -1 5 -1 5 -1 6 -1 4 -1 3 -3 4 -2 6 1 2 2 5 1 6 -1 4 2 4 2 6 -1 2 -3 5 -1 6 -2 5 -1 7 -1 4 -1 5 -1 5 -1 5 0 5 -2 4 -1 5 0 5 -2 1 -2 5 -1 4 -1 6 -1 5 -1 5 1 6 0 4 2 1 2 5 2 3 2 7 0 4 2 4 2 6 0 4 -1 5 -3 6 2 5 0 6 1 5 0 6 0 5 6 -1 2 0 2 -6 2 -4 2 1 2 6 0 -1 2 -3 2 -2 3 4 2 6 0 7 -1 3 -2 2 -2 3 -2 4 -2 1 -2 3 -2 4 -1 6 0 6 -1 6 -1 2 -2 2 -2 4 -2 6 -2 4 -1 4 -2 3 -1 4 -1 6 1 5 -1 5 0 7 0 4 -2 3 -3 2 1 2 3 5 1 6 0 5 0 6 0 5 0 4 0 5 0 4 1 5 0 6 0 5 -1 6 1 4 -2 3 -2 4 -2 7 -4 4 1 4 1 4 2 7 4 6 0 5 0 6 -1 6 -1 5 -1 4 -2 6 0 4 -1 5 1 3 2 4 1 6 0 4 2 7 1 7 1 6 -1 4 -2 4 -1 5 -1 5 1 6 1 5 -1 5 0 6 0 5 1 5 -1 6 -1 6 0 6 0 5 -1 6 0 1 -3 0 -2 4 1 1 3 2 2 2 2 5 1 6 0 8 -1 5 0 8 0 5 0 7 0 7 1 4 1 -1 3 3 1 6 2 7 1 7 1 8 1 6 1 6 0 4 -2 5 2 4 1 5 2 7 0 7 1 2 2 7 2 4 2 7 0 6 0 6 1 7 0 7 0 6 1 6 1 6 1 4 2 -1 2 -3 2 -2 3 -2 2 -3 2 -7 1 -4 2 -7 1 -3 2 -4 2 -4 2 -2 3 -1 2 -1 2 0 2 3 3 2 2 2 2 11 1 2 2 -10 1 -9 1 -11 0 -5 4 -1 2 -2 2 -3 2 8 2 2 3 5 2 7 2 8 2 9 1 13 2 3 3 16 1 1 1 4 1 16 -1 13 2 10 1 0 30 -2048 0 0 -30 5 -3 11 1 2 0 2 -1 1 0 1 -1 1 0 1 1 8 2 7 -2 1 -1 17 -1 6 2 2 0 9 2 16 2 13 1 22 2 16 -2 24 1 14 2 15 -2 16 -1 1 -3 -22 0 -19 -1 -4 -3 -16 -1 1 -2 2 -3 3 -2 -2 -2 -9 -2 -4 -2 -9 -2 14 1 13 -1 8 2 10 -2 9 -2 5 -2 -2 -2 -7 -2 -9 -2 -11 0 -11 -1 -11 0 -3 -2 -8 -2 -4 -2 -2 -7 3 1 5 2 9 -1 9 -1 5 3 9 -1 8 -1 7 -1 6 -2 9 -1 0 -2 -2 -2 1 -2 8 -1 3 2 9 -1 6 -2 8 0 8 -1 8 -1 6 -1 7 -1 4 0 4 0 9 0 7 1 8 0 7 -1 8 0 9 1 8 0 8 0 8 0 8 0 6 -2 7 -1 7 1 7 -1 6 -2 3 2 2 2 4 2 6 -2 7 2 8 1 6 2 8 -1 7 -1 9 1 8 0 7 1 3 -2 -3 -2 -3 -2 -7 0 -4 -3 -1 -2 -2 -4 5 1 7 0 7 0 7 1 6 1 2 2 8 1 7 -1 8 -1 7 -1 6 2 7 -1 5 -4 5 2 7 1 7 0 4 2 8 0 7 1 7 1 4 -2 2 -2 6 2 8 0 5 1 4 2 8 -1 6 -1 6 -1 7 -1 8 -1 7 -1 5 -1 4 -2 1 -2 -1 -2 -1 -3 -2 -2 -2 -2 -2 -2 0 -2 1 -3 2 -2 3 -2 0 -2 -1 -3 0 -2 2 -3 4 -1 3 -2 4 -2 5 -2 2 -2 3 -2 4 -1 5 -1 4 -1 4 -1 4 -1 4 -2 4 -1 4 -1 3 1 -2 2Z","M639 818l7 4 8 1 -3 3 -5 0 -3 -2 -2 3 -5 1 -6 0 -4 -2 -6 -1 -7 -3 -6 -3 -8 -6 5 1 8 4 7 2 3 -3 2 -4 6 -2 4 0 2 3Z","M691 803l4 2 -1 2 -8 2 -2 -2 -5 3 -3 -3 7 -3 5 1Z","M1424 795l-9 0 0 -3 1 -2 0 -1 4 1 5 1 0 1Z","M1851 744l6 2 3 -1 4 -1 4 1 0 6 -2 2 -1 5 -2 -2 -3 4 -2 0 -3 0 -4 -5 0 -4 -4 -5 0 -2Z","M2008 745l2 2 4 -2 1 2 0 3 -2 2 -4 4 -2 3 2 2 -5 1 -5 2 -1 3 -3 6 -5 3 -3 1 -5 0 -4 -2 -6 0 -1 -2 3 -4 7 -6 4 -1 4 -2 5 -3 4 -3 2 -4 2 -2 1 -3 4 -3Z","M2017 718l4 6 1 -4 2 1 1 5 5 2 3 0 4 -2 3 0 -2 5 -2 4 -4 0 -1 1 0 3 -1 1 -2 3 -3 4 -4 2 -1 -1 -2 -1 3 -5 -2 -3 -6 -2 0 -2 4 -2 1 -5 0 -3 -2 -4 0 -1 -3 -3 -5 -5 -2 -4 2 0 3 3 5 2Z","M1975 638l-2 1 -4 -1 -4 -3 -3 -3 -4 -4 -1 -2 3 0 3 2 2 2 2 2 5 3Z","M2039 611l2 1 -1 3 -4 1 -3 -1 0 -2 2 -2 2 1Z","M2044 608l-3 1 -1 -2 3 -2 2 0 3 -2 0 3Z","M0 606l0 -3 1 0Z","M1979 606l-2 0 -2 -2 0 -2Z","M1975 597l1 5 -2 -1 -1 0 -1 -1 0 -5Z","M1309 589l1 7 1 3 0 2 -1 2 -2 -3 -1 1 1 5 -1 2 -1 1 -1 5 -2 7 -3 8 -3 10 -3 8 -2 7 -5 1 -5 3 -3 -2 -4 -2 -2 -3 0 -5 -2 -4 -1 -5 1 -4 3 -1 0 -1 2 -5 1 -3 -1 -3 -1 -4 -1 -5 2 -3 1 -4 3 0 3 -1 2 -1 2 0 4 -3 4 -4 2 -3 -1 -2 3 0 3 -4 0 -3 2 -3 2 3 1 2Z","M1841 590l2 5 3 -2 2 2 3 2 -1 3 2 5 1 2 1 1 1 5 0 3 2 4 6 3 4 3 4 2 -1 1 3 4 3 6 2 -1 2 2 1 -1 1 6 4 4 3 2 5 5 1 4 0 4 0 3 3 5 -1 5 -1 3 -1 5 0 3 -1 4 -3 5 -4 3 -2 4 -2 3 -2 5 -2 3 -1 4 -1 4 0 2 -3 2 -6 0 -6 2 -2 3 -4 2 -4 -2 -4 -1 1 -3 -3 1 -5 4 -5 -2 -3 -1 -3 0 -6 -2 -4 -3 -1 -5 -1 -2 -3 -3 -5 0 2 -3 -2 -4 -3 4 -5 1 3 -4 1 -3 2 -3 0 -4 -5 5 -3 2 -2 4 -5 -2 0 -3 -3 -4 -3 -2 1 -1 -7 -4 -4 0 -6 -3 -10 1 -7 2 -7 2 -5 -1 -6 3 -5 2 -1 2 -3 3 -4 0 -4 0 -5 -1 -4 1 -4 0 -3 3 -2 0 -3 2 -3 1 -4 0 -4 0 -6 -3 -3 -1 0 -4 3 0 1 -2 0 -2 1 -4 -1 -3 -3 -6 -1 -3 0 -3 -2 -4 0 -2 -2 -2 -1 -4 -3 -5 -1 -2 2 2 -2 -5 3 1 2 3 0 -3 -3 -5 -1 -2 -1 -1 1 -4 1 -1 1 -3 -1 -3 2 -4 1 4 2 -4 5 -2 3 -2 4 -2 3 -1 1 1 5 -2 3 -1 1 -1 1 0 4 0 6 -2 3 -3 1 -3 3 -2 1 -3 0 -3 4 -5 2 5 3 -1 -2 -3 1 -2 3 1 1 -4 3 -3 1 -2 3 -1 0 -2 3 1 0 -2 2 -1 3 0 4 2 3 4 4 0 3 0 -1 -3 3 -5 2 -1 0 -1 2 -4 4 -2 2 1 5 -1 0 -3 -4 -2 3 -1 4 2 3 2 5 2 1 -1 4 2 3 -2 2 1 1 -2 3 3 -1 3 -3 3 -2 0 1 2 -2 3 -2 3 1 1 4 3 5 2 3 2 4 4 1 0 3 1 1 2 6 2 3 -2 2 -3 1 -3 0 -3 2 -4 -1 -3 1 -2 -1 -3 1 -4 1 -2 -1 -1 1 -3 1 -4 1 -1 2 -2 1 2 1 4 1 1 0 2 2 3 1 3Z","M1946 572l2 2 -4 0 -2 -4 3 1Z","M1711 570l-3 0 -7 -4 5 -1 3 2 2 2Z","M1939 568l-2 0 -4 0 -1 -1 1 -2 3 0 2 2Z","M1944 567l-1 1 -4 -5 -1 -4 1 0 3 5Z","M1732 570l-5 1 -1 -1 1 -2 2 -3 6 -2 1 -2 4 -1 4 0 2 -1 2 1 -2 1 -6 3 -4 1Z","M1695 558l2 2 3 -1 2 3 -7 1 -4 0 -3 0 2 -3 3 0Z","M1723 558l-1 3 -8 2 -8 -1 0 -2 5 -1 3 2 4 -1Z","M1934 559l0 2 -5 -3 -3 -2 -2 -2 1 0 3 1 4 3Z","M1920 554l-1 0 -2 -1 -3 -3 1 0 3 2Z","M1642 551l11 0 1 -2 11 3 2 3 8 1 7 4 -6 2 -7 -3 -5 1 -6 -1 -5 -1 -6 -2 -5 -1 -2 1 -10 -2 -1 -3 -6 0 4 -5 7 0 5 2 2 1Z","M1790 547l-2 4 -1 -4 1 -2 1 -2 1 2Z","M1911 551l-2 0 -2 -2 -3 -3 -1 -5 1 0 0 1 2 2 3 3 3 2Z","M1889 543l-3 1 -1 1 -3 2 -3 1 -3 0 -5 -2 -3 -1 0 -2 5 1 3 -1 1 -2 1 -1 1 3 3 0 2 -2 3 -2 -1 -3 3 0 2 1 0 3Z","M1748 532l-2 2 -4 -1 -1 -3 5 0Z","M1766 530l2 4 -4 -2 -5 -1 -3 1 -4 -1 1 -3 7 0Z","M1895 538l-2 1 -1 -3 -1 -2 -3 -2 -3 -3 -4 -1 2 -2 3 2 2 1 2 1 2 3 3 2Z","M1787 519l2 9 6 3 4 -6 7 -3 5 0 5 2 4 2 6 1 10 4 11 3 3 3 4 3 0 3 10 4 1 3 -5 0 1 4 5 4 4 6 3 0 0 2 5 1 -2 1 6 3 -1 1 -4 1 -1 -2 -5 -1 -6 0 -4 -4 -3 -3 -3 -5 -8 -3 -4 2 -4 2 1 4 -5 2 -3 -1 -6 0 -5 -5 -6 -1 -1 2 -7 0 2 -5 4 -1 -2 -7 -2 -4 -11 -5 -5 -1 -9 -5 -1 3 -2 0 -2 -2 0 -2 -4 -3 6 -2 4 0 0 -1 -9 0 -2 -4 -5 -1 -2 -3 7 -1 3 -2 9 2Z","M1736 504l-4 6 -4 1 -6 -1 -9 0 -5 1 -1 4 5 5 3 -3 11 -1 -1 2 -2 -1 -3 4 -5 2 6 7 -1 2 5 7 0 3 -3 2 -3 -2 3 -5 -5 3 -2 -2 1 -2 -4 -4 0 -5 -4 2 1 6 0 8 -3 1 -3 -1 2 -6 -1 -5 -3 0 -1 -4 2 -4 1 -4 3 -9 1 -2 5 -4 4 1 7 1 7 0 5 -4Z","M1756 506l0 5 -3 -1 -1 3 2 3 -1 1 -3 -3 -1 -8 1 -4 2 -2 0 3 4 0Z","M1626 545l-6 0 -5 -4 -7 -5 -3 -3 -4 -5 -3 -4 -4 -8 -5 -5 -2 -5 -2 -4 -5 -4 -3 -5 -4 -3 -6 -6 -1 -3 4 0 9 1 5 6 4 4 3 2 6 6 5 0 5 4 3 5 5 2 -3 5 4 2 2 0 1 4 2 3 4 1 3 3 -2 7Z","M1695 502l6 5 -7 1 -2 3 1 6 -6 3 0 6 -2 9 -1 -2 -7 2 -2 -3 -4 0 -3 -2 -6 2 -3 -3 -3 0 -5 0 -1 -8 -3 -2 -2 -4 -1 -5 0 -6 4 -3 4 2 4 -2 2 -4 2 -1 7 -2 4 -4 3 -4 2 -2 5 -3 4 -4 3 -4 2 0 3 2 1 3 3 2 5 1 0 2 -4 1 1 3 -4 1 -4 6 5 5Z","M1743 464l1 4 0 3 -2 5 -2 -5 -3 2 2 5 -2 2 -6 -3 -2 -4 2 -3 -4 -3 -2 3 -2 0 -4 3 -1 -2 2 -5 3 -1 4 -2 2 2 4 -1 1 -3 4 0 -1 -5 5 3 1 3Z","M1486 477l-5 1 -3 -4 -1 -9 3 -9 4 3 3 4 2 6 -1 6Z","M677 454l-4 1 -1 0 1 -2 0 -2 3 -1 2 0Z","M1729 454l-2 1 -2 4 -1 2 -4 -4 1 -2 2 -1 0 -4 4 0 -1 4 4 -6Z","M1698 459l-7 5 2 -4 4 -3 4 -4 3 -6 1 5 -4 3Z","M1717 444l4 2 3 0 0 2 -2 3 -4 2 0 -3 0 -3Z","M1738 443l2 6 -5 -1 0 2 2 3 -3 1 0 -4 -2 0 -1 -3 3 0 0 -2 -3 -4 5 0Z","M1715 438l-1 5 -3 -3 -2 -5 4 1Z","M1714 407l4 1 1 -1 1 1 -1 3 2 4 -2 4 -3 2 -1 5 2 4 3 1 2 -1 7 4 0 3 1 1 0 3 -5 -3 -2 -3 -1 2 -4 -3 -5 0 -3 -1 1 -2 1 -2 -1 -1 -1 2 -3 -3 -1 -3 0 -5 2 2 1 -9 2 -5Z","M651 408l-2 2 -4 0 -3 0 -1 -3 1 0 5 0 3 0Z","M587 410l-2 1 -3 -1 -4 -2 1 -1 2 0 2 0 4 0 3 2 1 1Z","M611 399l5 1 1 -1 4 0 4 1 1 0 1 2 3 0 0 2 3 0 2 2 -2 2 -2 -1 -3 0 -2 0 -1 1 -2 1 -1 -2 -2 1 -2 4 -2 -1 0 -2 -4 -1 -2 1 -4 -1 -3 1 -3 -1 1 -2 5 1 4 0 2 -1 -2 -3 0 -2 -4 -1 2 -1Z","M1652 406l-5 2 -5 -1 0 -5 3 -3 6 -1 3 0 2 2 -3 2Z","M139 403l-1 1 -1 0 0 -2 -1 -2 0 -1 1 -1 0 -1 1 0 2 1 1 0 1 1 1 2 -2 2Z","M136 395l-2 0 -1 -1 0 -1 -1 0 1 -1 2 1 2 1Z","M132 392l-3 0 0 -1Z","M127 391l-1 0 -2 0 0 -2 -1 0 2 -1 0 1Z","M118 387l-1 1 -2 -2 1 0 1 0Z","M571 382l2 3 5 -1 2 1 5 4 4 2 2 0 3 1 0 2 4 0 4 3 -1 1 -3 1 -4 0 -4 -1 -8 1 3 -3 -2 -2 -4 0 -1 -2 -2 -3 -3 0 -5 -1 -2 -1 -7 -1 -2 -1 2 -2 -6 0 -4 3 -2 0 -1 1 -3 1 -2 -1 3 -1 1 -2 2 -2 3 -1 5 0 1 -1 5 0 4 1Z","M583 377l-1 0 -2 -3 -2 -2 1 -3 2 0 2 5Z","M1713 382l-2 5 -3 -5 -1 -4 4 -6 4 -4 3 2 -1 3Z","M581 361l-6 1 0 -2 2 -1 4 0Z","M586 361l-1 4 -1 -1 0 -3 -3 -2 0 -1Z","M1790 318l1 2 -4 3 -2 -2 -3 2 -1 3 -4 -2 0 -2 3 -4 3 1 3 -2Z","M1221 309l-4 2 0 2 -5 2 -3 0 -1 -3 2 0 1 0 0 -1 5 0Z","M1159 309l3 2 4 -1 5 1 -1 1 4 -1 -1 2 -8 0 0 -1 -7 -1Z","M1112 295l-2 4 1 2 -1 3 -4 -2 -3 -1 -8 -3 1 -3 6 1 6 -1Z","M1076 278l4 4 -1 7 -3 0 -2 2 -2 -2 0 -7 -2 -3 4 0Z","M1826 301l-2 4 1 3 -3 4 -7 3 -10 0 -8 7 -4 -3 -1 -4 -9 1 -7 3 -7 0 6 4 -4 10 -4 2 -2 -2 1 -5 -3 -2 -3 -3 6 -2 3 -4 5 -3 4 -4 12 -1 6 1 6 -10 4 2 8 -5 3 -2 4 -7 -1 -7 2 -3 6 -1 3 7 0 5 -5 6Z","M1078 272l-1 5 -3 -2 -1 -3 1 -3 3 -2Z","M1843 261l4 1 4 -2 1 6 -8 1 -5 6 -9 -4 -3 6 -7 1 -1 -6 3 -5 6 0 2 -8 2 -4 6 6Z","M662 247l4 1 5 0 -3 2 -2 0 -7 -2 -1 -2 2 -2Z","M672 233l-2 0 -8 -2 -5 -3 2 0 7 1 6 3Z","M321 236l-2 1 -10 -3 -2 -2 -5 -2 -1 -1 -6 -1 -2 -4 1 -1 6 1 3 1 6 1 2 2 2 3 6 2Z","M705 224l-4 5 4 -2 3 1 -2 2 5 1 3 -1 6 2 -2 4 4 -1 1 3 1 4 -2 5 -2 0 -4 -1 1 -5 -2 -1 -6 5 -4 0 4 -3 -5 -1 -6 0 -11 0 -1 -1 4 -2 -3 -2 5 -3 6 -10 3 -3 5 -2 3 1 -1 1Z","M269 205l5 -1 -1 7 5 4 -3 0 -3 -2 -2 -3 -3 -2 -1 -2 0 -2Z","M1841 223l6 10 -8 -1 -4 8 6 6 -1 4 -4 -4 -4 5 -1 -5 1 -6 -1 -6 2 -4 0 -8 -3 -5 0 -8 5 -3 -2 -2 3 -1 1 3 2 6 0 6Z","M985 215l-10 3 -8 -1 5 -6 -3 -6 8 -4 4 -3 5 0 6 4 -3 4 1 4Z","M1096 196l-3 4 -6 -3 -1 -2 8 -2Z","M154 187l-6 2 -3 -1 -1 -3 5 -2 3 -1 4 1 2 1Z","M1007 178l-6 7 6 -1 6 0 -2 4 -5 6 6 0 6 7 4 1 3 7 2 2 7 1 -1 4 -3 1 2 3 -5 3 -7 0 -10 2 -3 -1 -4 2 -5 0 -4 2 -3 -1 8 -6 6 -2 -9 -1 -2 -2 6 -2 -3 -3 1 -3 8 0 1 -3 -4 -4 -7 -1 -1 -1 2 -3 -2 -1 -3 2 0 -5 -3 -3 2 -6 4 -5 5 1Z","M82 171l-3 1 -4 -1 -4 -2 6 -1 4 1Z","M573 158l-2 3 -3 0 -1 -2 2 -2 3 0Z","M558 155l-7 3 -4 0 -1 -1 4 -3 8 0Z","M47 149l4 1 3 0 5 1 5 1 0 1 -4 1 -5 -2 -2 -1 -5 1 -1 -1Z","M540 138l1 3 2 -1 4 2 6 2 7 1 0 3 4 0 4 1 -5 2 -9 -1 -3 -3 -5 3 -9 3 -1 -3 -8 1 5 -3 0 -5 2 -5Z","M941 134l-1 4 7 4 -8 4 -16 4 -5 1 -8 -1 -15 -2 5 -2 -12 -3 10 -1 0 -2 -12 -1 3 -4 9 -1 9 4 9 -3 7 2 9 -3Z","M592 130l-6 0 -1 -3 2 -3 5 0 5 1 0 3 -1 0Z","M28 133l4 2 -1 -5 15 1 11 6 -5 2 -10 1 0 5 -2 1 -5 0 -5 -2 -7 -1 -1 -3 -6 -1 -7 1 -3 -2 1 -2 -6 1 2 3 -3 2 0 -22 14 4 15 6Z","M480 119l-4 2 -7 -2 -5 1 -8 -3 5 -2 4 -2 6 2 4 1 1 1Z","M2048 109l-6 0 -1 -1 7 -3Z","M7 109l-7 0 0 -4 1 0 5 0 8 2 -1 0Z","M509 117l0 5 7 -4 7 4 -1 4 5 4 6 -4 4 -5 0 -7 9 1 8 1 8 3 0 2 -4 3 4 3 -1 3 -11 4 -8 1 -6 -2 -2 3 -5 5 -2 2 -6 4 -9 1 -4 2 0 4 -7 1 -7 4 -6 7 -2 4 -1 7 9 1 2 5 3 4 8 -1 10 3 6 2 4 2 7 2 6 2 10 1 6 0 -1 5 2 6 4 6 8 6 5 -2 3 -6 -3 -9 -4 -3 9 -3 6 -4 4 -4 -1 -3 -4 -5 -7 -5 7 -5 -2 -6 -2 -9 4 -1 9 2 6 0 5 -1 5 2 7 3 2 2 10 1 0 4 2 8 5 0 4 4 8 -3 6 -7 4 -2 4 5 7 7 7 7 -3 3 8 4 5 3 9 1 4 2 2 5 5 1 2 2 0 6 -4 2 -4 2 -9 3 -8 4 -9 1 -12 -1 -9 0 -6 0 -4 4 -8 3 -8 7 -7 6 5 -1 9 -8 12 -5 9 0 5 3 -5 4 1 6 2 4 8 3 9 -1 6 -6 0 4 4 2 -7 3 -13 4 -5 2 -7 4 -4 0 0 -5 9 -5 -9 1 -6 0 1 2 -6 3 -6 2 -6 1 -3 4 -1 1 0 3 2 3 2 0 0 -2 1 2 0 1 -4 1 -3 0 -4 1 -2 0 -4 1 -4 1 8 -1 2 1 -8 2 -4 0 0 -1 -1 2 1 0 -1 4 -4 4 -1 -1 -1 0 -2 -2 2 3 1 1 0 3 -2 2 -3 4 -1 0 2 -4 -3 -2 0 -5 -1 3 1 3 -4 -1 4 2 0 6 2 0 0 2 1 6 -3 4 -6 2 -4 3 -3 0 -3 2 -1 2 -6 4 -3 3 -3 3 -1 4 1 4 2 5 3 4 0 2 3 7 -1 4 0 2 -1 4 -2 0 -3 0 -1 -3 -2 -1 -3 -5 -2 -4 -1 -3 1 -3 -2 -4 -4 -4 -2 -1 -6 2 -1 0 -3 -3 -4 -1 -6 1 -5 -1 -4 1 -3 0 1 2 0 2 1 1 -1 1 -2 -1 -2 1 -4 0 -4 -3 -5 1 -4 -1 -4 0 -5 1 -5 5 -6 2 -3 3 -1 2 0 4 0 3 1 2 -2 5 -1 4 0 8 -1 2 1 3 2 3 1 5 4 4 1 3 2 3 6 1 3 3 5 -2 4 0 4 -1 4 -1 4 -3 1 -3 0 -5 1 -1 4 -2 6 -1 5 0 4 -1 1 2 0 2 -3 4 -1 3 1 1 -1 3 -2 4 -1 -1 -1 0 0 1 1 0 0 1 -1 3 0 1 0 2 -1 3 -1 1 -1 1 -1 2 2 1 0 -1 2 1 1 0 1 -1 2 0 1 0 3 0 2 0 2 0 1 -1 2 0 1 1 1 -1 2 0 2 1 1 0 2 1 1 1 2 1 2 2 -1 0 0 2 1 2 -2 2 0 2 0 2 0 2 0 2 -1 1 0 2 0 2 -1 1 0 2 1 1 2 3 2 2 2 3 2 2 0 1 3 0 2 1 2 0 3 -2 3 -1 2 -2 3 1 3 0 3 1 2 2 2 2 3 0 4 -4 2 -1 1 -2 1 -4 3 -3 3 0 1 -1 4 0 5 -3 2 -1 3 -3 2 1 1 1 -1 2 0 1 -3 1 2 3 -1 3 -2 3 2 4 3 0 1 -4 -2 -2 0 -4 7 -3 -1 -2 2 -2 2 4 4 0 4 3 0 2 5 0 6 -1 3 3 5 1 3 -2 0 -2 7 0 7 0 -5 2 2 2 5 1 4 3 1 4 3 0 2 1 4 2 3 4 0 3 3 0 3 3 2 2 7 1 0 -1 5 0 6 1 2 1 4 1 6 5 1 2 2 0 1 3 4 10 3 1 0 4 -4 5 1 1 10 1 1 6 4 -4 7 2 10 4 2 3 -1 3 7 -1 11 3 9 -1 8 5 7 6 5 2 4 0 3 2 1 7 1 4 -2 9 -3 4 -8 8 -3 6 -5 5 -1 0 -2 4 1 11 -2 9 0 4 -2 2 -1 7 -6 8 -1 6 -5 2 -1 4 -6 0 -9 2 -4 2 -6 2 -7 5 -5 5 -1 4 1 4 -1 5 -1 3 -4 3 -6 10 -5 5 -4 2 -3 6 -4 3 -2 4 -7 3 -4 -1 -3 0 -5 -2 -4 0 -3 -3 -1 3 7 5 0 4 3 2 0 3 -6 7 -8 3 -11 1 -7 0 2 3 -2 5 1 2 -3 2 -6 1 -5 -2 -2 2 0 5 4 2 3 -2 2 3 -5 2 -5 3 -1 6 -1 3 -5 0 -5 3 -1 4 5 5 6 1 -2 5 -7 3 -4 7 -5 2 -2 3 2 6 3 3 -2 0 -5 -1 -3 2 -5 2 -1 5 -2 0 -7 -1 -6 -4 -7 -4 -2 -3 1 -4 -2 -3 -1 -10 2 -6 6 -4 -8 -2 5 -5 2 -9 6 2 3 -12 -4 -1 -1 7 -4 -1 2 -8 2 -11 2 -4 -1 -5 -1 -7 3 0 3 -9 4 -9 3 -9 -2 -8 2 -5 -1 -7 4 -7 1 -11 1 -12 2 -12 0 -10 -1 -8 -6 -3 -1 -2 -11 -6 -10 -6 -4 -4 -3 -4 1 -2 -5 -7 -5 -11 -6 -11 -2 -3 -2 -4 -4 -4 -4 -2 2 -3 -3 -5 2 -4 4 -4 3 -4 -1 -2 -2 2 -4 -2 2 -2 -1 -5 2 -1 1 -3 2 -4 -1 -2 3 -2 4 -2 0 -2 2 0 0 -3 1 -2 3 0 2 -4 2 -3 -2 -1 1 -4 -1 -5 1 -1 -1 -5 -2 -3 -2 -2 -1 -3 1 -1 -1 -1 -1 -2 -3 -1 -3 0 -1 2 -2 2 -1 0 -1 1 3 3 -2 1 -1 1 -2 0 -1 -3 -1 0 -2 0 -1 -2 -2 -1 -2 0 -2 0 0 1 -1 -1 -3 -1 -1 -1 0 -1 0 -1 -1 -2 -3 -1 -2 -1 0 -1 -1 -1 0 1 -1 2 -1 -2 -2 -1 -1 -1 0 -1 1 -2 -2 -1 1 -1 -2 -2 -2 -2 -1 -2 -3 -2 -3 -2 1 -1 1 1 0 -1 -1 -2 -1 0 -1 1 -3 0 -2 0 -3 -2 -3 0 -2 -1 -2 -1 -4 0 -3 -1 -3 -3 -6 -6 -3 -2 -5 -1 -3 0 -4 2 -3 1 -4 -2 -5 -1 -5 -2 -4 -1 -7 -3 -4 -2 -2 -2 -3 0 -6 -2 -2 -3 -6 -3 -3 -3 -1 -3 1 -1 0 -1 1 -2 0 -2 -2 -2 0 -3 -2 -3 -5 -5 -6 -5 -3 -3 -5 -3 -1 -1 1 -3 -3 -2 -3 -3 -1 -3 -3 -1 -4 -3 -2 -3 -1 -1 -3 -5 -2 -4 0 -2 -4 -3 -2 1 -3 -2 -1 2 1 3 1 4 2 3 4 4 1 1 1 0 0 2 1 0 2 4 1 1 1 2 4 3 2 6 2 2 1 3 0 3 3 0 3 3 2 2 -1 1 -2 2 -1 0 -1 -3 -4 -4 -4 -2 -3 -2 0 -4 -1 -3 -3 -2 -3 -2 -1 0 -2 -1 -3 -1 -4 -4 1 0 2 0 2 -2 1 -3 -5 -4 -3 -1 -2 -4 -2 -3 -3 -5 -2 -5 -1 -3 -4 -3 -3 -1 0 -2 -3 0 -2 -1 -6 -1 -1 -1 -1 -3 -5 -6 -5 -8 0 -1 -2 -2 -5 -5 -1 -4 -3 -3 2 -5 -1 -5 -1 -4 2 -6 1 -10 -1 -8 -2 -4 -1 -3 0 -1 9 2 3 5 1 -1 -1 -5 -2 -5 -1 0 -11 -5 -4 -3 -10 -2 -3 -5 1 -4 -8 -2 -1 -5 -6 -4 -1 -3 -3 -2 -5 -2 -1 -5 -8 -4 -3 -6 -5 0 -9 0 -7 -2 -12 -6 -5 -1 -10 -2 -8 1 -11 -3 -7 -2 -6 1 1 4 -3 0 -7 1 -5 2 -6 1 -1 -3 3 -5 6 -2 -2 -2 -7 4 -4 3 -8 4 4 3 -5 4 -7 3 -5 1 -2 3 -9 3 -1 2 -7 3 -4 -1 -5 2 -6 2 -5 2 -9 1 -1 0 6 -3 5 -2 7 -3 7 -1 2 -2 8 -3 2 -2 4 -2 1 -4 3 -3 -7 2 -2 -1 -3 2 -4 -3 -1 2 -2 -3 -6 2 -3 0 -1 -3 1 -2 -4 -2 -7 1 -5 -3 -4 -1 0 -3 -4 -3 2 -3 5 -3 2 -3 4 -1 4 1 5 -2 4 0 4 -2 -1 -2 -3 -1 4 -3 -3 0 -6 2 -2 1 -4 -1 -8 0 -9 -1 -2 -2 -7 -4 8 -2 12 -3 5 0 -1 3 12 0 -4 -4 -7 -2 -4 -3 -6 -2 -8 -2 3 -3 11 0 7 -3 1 -2 6 -3 5 -1 11 -2 5 0 9 -3 9 1 4 3 2 -1 10 0 0 1 8 1 6 0 12 2 11 0 5 1 7 -1 9 2 6 0 11 2 9 3 5 0 5 -2 7 -2 9 1 8 -3 10 -1 4 2 4 -1 1 -3 4 1 10 5 7 -4 1 4 7 -1 2 -1 7 0 9 2 13 2 8 1 5 0 8 3 -8 3 10 1 16 -1 5 -1 6 4 6 -3 -6 -3 4 -2 7 0 4 0 5 1 5 3 7 0 10 2 9 -1 8 0 -1 -3 5 -1 9 2 0 5 4 -4 4 0 3 -6 -6 -3 -7 -3 1 -6 6 -4 8 1 6 2 7 7 -5 2Z","M375 96l-3 3 12 -2 8 3 7 -3 5 2 5 5 2 -2 -4 -6 5 -1 6 1 6 3 4 5 2 4 9 3 11 3 -1 2 -9 1 3 2 -2 2 -10 -1 -10 -2 -6 1 -11 2 -17 1 -8 0 -3 -3 -7 -1 -6 1 -7 -5 4 -1 9 -1 8 1 7 -1 -11 -2 -12 1 -8 0 -3 -2 13 -3 -8 0 -10 -1 5 -4 3 -3 16 -3Z","M430 94l-5 4 -9 -4 2 -1 7 0Z","M590 96l0 2 -6 0 -6 -1 -6 1 -2 0 -6 -3 0 -2 3 -1 13 1Z","M532 96l4 3 5 -4 15 -3 9 6 0 4 11 -2 5 -2 13 3 8 3 0 2 11 -1 6 4 14 2 5 2 5 5 -10 3 13 4 9 1 8 5 9 1 -2 4 -10 6 -7 -2 -9 -6 -7 1 -1 3 6 4 8 2 2 2 4 5 -2 4 -7 -1 -14 -5 8 5 6 4 1 2 -16 -3 -12 -3 -7 -3 2 -1 -8 -3 -9 -3 0 2 -16 1 -5 -2 4 -5 11 0 11 0 -2 -2 2 -3 8 -6 -2 -2 -2 -2 -9 -3 -11 -2 3 -1 -6 -4 -5 0 -4 -2 -3 2 -11 0 -20 -1 -12 -2 -10 -1 -4 -2 6 -2 -8 0 -2 -6 4 -5 6 -2 15 -2Z","M453 92l7 1 10 -1 1 2 -5 3 9 2 -1 5 -10 3 -5 -1 -4 -2 -14 -5 0 -1 12 0 -7 -3Z","M1841 96l-9 0 -11 -1 -1 0 5 -3 7 0 8 2Z","M494 98l-6 4 -7 0 -3 -5 0 -3 3 -2 5 -2 12 0 11 2 -8 5Z","M339 106l-15 3 -3 -3 -13 -3 2 -2 4 -4 5 -4 -6 -4 20 -1 8 2 14 0 6 2 6 2 -7 1 -14 4 -7 4Z","M1881 85l-6 2 -9 0 -11 -3 2 -1 10 0Z","M491 85l-3 3 -8 -1 -7 -1 3 -3 8 -1 5 2Z","M1849 82l-4 4 -21 0 -9 2 -12 -4 3 -4 8 -1 15 0Z","M464 76l4 2 0 3 -2 4 -10 1 -6 -1 0 -3 -9 0 0 -4 6 0 8 -2 8 0Z","M408 78l3 3 5 -1 6 0 1 3 -4 2 -19 1 -14 3 -9 0 -1 -2 12 -3 -26 1 -8 -1 8 -5 5 -2 16 2 11 3 10 1 -9 -6 6 -2 5 1Z","M1351 110l-3 0 -19 -1 -1 -2 -10 -2 -1 -3 6 -1 -1 -3 12 -5 -6 -1 14 -5 -2 -2 13 -3 19 -4 19 -1 10 -2 11 -1 4 3 -4 1 -20 3 -18 3 -17 5 -9 6 -9 5 1 5Z","M485 73l7 2 11 0 5 2 -2 2 7 2 4 1 7 0 9 1 9 -2 11 0 9 0 7 2 1 3 -4 1 -8 2 -7 -1 -17 1 -11 0 -10 -1 -15 -2 -2 -3 0 -3 -6 -2 -12 -1 -7 -2 3 -2Z","M363 70l-1 5 -4 2 -6 0 -10 2 -9 1 -8 -1 10 -4 11 -4 9 0Z","M1633 74l1 3 5 -1 17 0 13 2 4 3 -1 2 -6 2 -15 3 -5 2 7 1 9 1 5 -1 3 4 2 -2 9 -1 19 1 1 3 24 1 0 -4 12 1 9 -1 10 3 2 4 -3 3 7 4 9 2 5 -6 10 3 9 -2 11 2 4 -1 10 0 -4 -5 7 -2 51 3 5 4 15 4 23 -1 12 1 4 2 0 4 7 2 7 -1 10 0 11 1 11 -1 10 5 7 -2 -5 -3 3 -3 18 2 12 -1 16 3 8 3 0 22 -7 3 -8 -1 5 3 4 5 2 2 1 2 -1 2 -11 -2 -16 5 -5 0 -9 4 -8 4 -2 2 -8 -4 -15 5 -3 -2 -5 2 -8 -1 -1 4 -7 6 0 2 6 1 0 9 -6 0 -2 4 2 3 -10 3 -2 6 -8 2 -2 6 -8 5 -2 -4 -3 -8 -3 -13 3 -8 5 -3 0 -3 9 -1 10 -7 10 -6 10 -5 5 -8 -7 1 -4 4 -14 7 -5 -7 -14 2 -15 9 5 4 -13 1 -8 1 0 -5 -9 0 -7 2 -17 -1 -19 2 -18 11 -22 14 9 0 2 4 6 1 4 -3 6 1 8 6 0 5 -4 6 -1 6 -2 9 -9 9 -2 4 -7 6 -8 7 -4 3 -7 3 -4 1 -3 -3 -8 4 -1 2 -2 -1 -3 2 -1 2 0 4 -3 2 -1 1 -2 1 -4 1 -2 2 -1 2 0 1 2 1 3 2 5 7 1 4 1 6 -3 3 -5 2 -4 2 -5 0 -1 -3 1 -4 -3 -6 5 -1 -4 -5 -3 -1 -1 1 -1 1 -1 -1 -1 -1 -2 -1 2 -2 1 -1 0 -1 1 -3 0 -1 -3 -1 -3 -1 -8 2 -4 2 -6 2 3 -3 -2 -2 5 -4 -3 -3 -5 2 -6 4 -4 4 -5 0 -3 3 3 3 4 1 0 3 5 2 6 -4 5 2 4 0 1 3 -8 1 -3 4 -5 2 -3 4 6 4 2 5 4 5 4 5 -1 4 -3 1 1 4 4 1 -1 5 -2 4 -3 1 -4 6 -5 8 -5 6 -8 6 -8 4 -6 1 -4 3 -2 -2 -3 3 -8 2 -6 1 -2 6 -3 1 -1 -5 1 -2 -8 -2 -2 1 -8 5 -5 6 -1 4 4 6 6 7 5 4 3 4 3 11 -1 10 -5 3 -6 4 -5 5 -7 5 -2 -4 2 -3 -4 -4 -5 0 -3 -3 -2 -6 -6 -3 -4 0 0 -4 -5 0 0 6 -3 8 -2 5 0 4 4 1 2 5 2 5 3 3 3 1 3 3 1 0 4 4 2 3 0 4 0 3 0 2 1 3 2 2 2 5 0 2 -4 0 -5 -4 -7 -5 -1 -3 -3 -3 -1 -5 -2 -3 1 -4 -2 -3 -2 -2 -1 -3 -3 -3 -3 -3 -1 4 -1 -4 1 -3 2 -6 -1 -4 2 -4 -2 -3 0 -7 -2 -3 -2 -6 -1 -8 -2 -4 -4 3 -6 4 -4 -1 -3 -1 2 -7 -1 -6 -5 -6 1 -2 -3 -1 -5 -5 -1 -3 0 -2 -2 -3 -2 -4 -5 0 0 3 -1 3 -3 -1 -1 1 -1 -1 -3 0 0 2 -4 0 -7 1 0 4 -3 3 -8 4 -6 7 -5 3 -5 4 0 3 -3 1 -5 2 -3 1 -2 4 1 7 1 5 -3 5 0 10 -3 0 -2 5 2 2 -6 1 -2 4 -2 2 -5 -6 -3 -8 -2 -5 -2 -3 -3 -5 -2 -8 0 -3 -6 -8 -2 -11 -2 -7 0 -7 -1 -5 -8 3 -4 -1 -8 -7 3 -2 -1 -2 -7 -5 -4 -1 -2 -4 -4 -5 -11 1 -9 1 -8 0 -11 -1 -6 -2 -6 0 -3 -7 -3 -1 -4 1 -6 2 -7 -2 -5 -4 -6 -2 -4 -5 -4 -8 -3 1 -4 -1 -2 2 -3 -1 1 3 0 1 1 5 3 4 2 2 1 2 4 2 1 3 -1 1 1 2 1 2 1 2 1 1 0 -4 1 -3 2 -1 1 2 1 4 -2 3 1 2 1 0 1 1 4 -1 5 1 3 0 4 -4 4 -4 4 -3 2 -2 0 3 -1 1 1 4 2 4 4 2 4 1 3 1 3 3 1 2 2 1 0 1 -2 3 -1 2 -2 2 -2 4 -3 -1 -1 2 -1 3 1 4 -1 0 -2 0 -4 2 -1 3 -1 1 -3 0 -3 2 0 2 -2 2 -3 -1 -4 2 -3 0 -4 2 -1 2 0 2 -6 3 -9 2 -5 4 -3 1 -1 -1 -4 3 -3 1 -5 0 -1 0 -2 2 -1 0 -1 2 -3 0 -2 0 -4 0 -1 -3 0 -3 -1 -2 -1 -4 -2 -3 2 0 -1 -2 1 -2 -1 -2 0 -2 -2 -2 -1 -2 -2 -2 -3 -5 -2 -5 -4 -4 -3 -1 -3 -5 -1 -4 0 -3 -3 -7 -3 -2 -3 -1 -2 -3 1 -2 -2 -3 -2 -1 -2 -4 -3 -5 -3 -4 -3 0 1 -3 0 -2 1 -2 0 -1 -2 2 -1 5 -2 3 -1 1 -2 -2 -2 -3 -5 -8 0 1 2 6 4 5 4 9 2 3 2 4 5 6 -1 1 0 4 7 5 1 1 2 5 -2 1 1 6 2 7 2 2 4 2 3 6 1 5 3 3 8 6 3 3 4 3 1 2 3 2 1 2 0 2 -3 1 2 2 2 1 1 2 3 3 3 0 5 -2 6 -1 5 -1 3 -1 2 -1 3 0 2 0 3 -1 3 0 3 -2 2 0 0 1 -1 3 0 3 -1 3 -1 6 -3 6 -4 7 -5 9 -4 6 -7 8 -6 4 -8 6 -6 4 -6 7 -1 3 -1 2 -4 2 -2 2 -2 1 -1 4 -2 2 -1 4 -2 2 -3 7 1 3 3 2 1 1 -2 4 0 2 0 2 2 4 2 5 2 2 1 2 0 6 1 5 0 9 1 3 -2 4 -2 4 -4 3 -5 2 -6 3 -7 6 -2 1 -4 4 -2 2 -1 4 3 4 1 3 0 2 1 0 0 5 -1 3 2 1 -1 2 -3 2 -4 2 -7 3 -3 2 1 3 1 0 0 3 -2 4 0 5 -2 3 -4 2 -1 1 -2 3 -2 3 -3 4 -6 6 -4 3 -5 3 -6 2 -3 1 0 1 -4 -1 -3 1 -6 -1 -3 1 -3 0 -5 2 -5 1 -4 2 -2 0 -3 -2 -2 0 -2 -3 0 1 -1 -1 0 -4 -2 -3 2 -2 0 -4 -4 -5 -3 -5 -4 -7 -4 -5 -2 -4 -2 -5 -1 -5 -2 -8 0 -7 -1 -3 -2 -3 -3 -4 -3 -7 -1 -4 -5 -5 0 -5 -1 -3 1 -5 2 -5 0 -3 2 -5 1 -2 4 -4 2 -3 0 -4 0 -3 -2 -2 -1 -3 -2 -4 1 -1 1 -2 -1 -6 -2 -4 -2 -3 0 -1 -1 -2 -1 -4 -5 -6 -6 -6 -3 -5 -4 -6 0 -2 1 -1 2 -5 1 -4 -1 -1 2 -6 1 -4 -2 -4 -3 -1 -1 -3 -2 -1 0 -1 -6 2 -2 0 -2 1 -4 0 -3 -4 -2 -4 -4 -4 -5 0 -5 0 -4 1 -5 1 -9 4 -3 2 -5 1 -5 -1 -3 0 -4 -1 -3 0 -7 1 -4 1 -6 2 -1 0 -1 0 -6 -2 -5 -5 -5 -3 -4 -4 -2 0 -4 -2 -3 -3 -1 -2 0 -5 -3 -3 -2 -2 -2 -1 -1 -1 -1 -3 0 -1 -2 -1 -3 -2 -3 -1 -1 -1 0 -1 -2 -1 0 -1 -1 -5 1 -2 -2 -5 -3 -2 2 -1 3 -4 1 -3 0 -3 1 -3 1 -5 0 -6 -1 -2 0 -3 -1 -3 -3 -2 0 -3 0 -3 3 -1 1 -3 0 -2 2 -4 3 -4 2 0 2 -4 0 -3 2 -3 4 -2 3 -6 3 -3 6 0 4 -4 3 -2 5 -4 -2 -7 2 -5 1 -3 4 -4 5 -3 5 -2 3 -6 2 -3 4 0 4 2 5 0 6 1 3 0 5 -3 6 -1 4 -3 5 -1 10 -1 9 -1 3 1 6 -2 6 0 2 1 4 0 6 -2 4 0 0 3 5 -2 0 1 -3 3 0 2 2 2 -1 5 -3 3 1 3 3 0 1 3 2 0 7 2 2 0 5 1 8 2 2 6 6 1 8 2 6 3 2 -2 3 -2 -1 -5 2 -2 4 -3 4 -1 7 1 2 3 2 0 2 1 6 1 1 1 8 0 5 2 6 1 2 1 5 -1 2 -2 5 -1 4 1 2 3 1 -2 5 2 4 0 3 -2 2 -1 -1 -1 2 -2 1 -5 1 -1 2 -5 3 -4 -1 -4 2 -3 -2 -2 2 -3 -4 1 -5 -1 -3 3 -9 1 -5 -3 -6 -1 -1 3 -4 0 -6 -3 -6 0 -3 -5 -4 -3 2 -5 -3 -3 6 -5 9 0 2 -4 11 0 7 -3 7 -2 9 0 10 4 8 2 7 -1 5 1 6 -3 1 -3 -1 -4 -3 -2 -4 0 -2 -2 -7 -5 -6 -2 -5 -3 4 -1 5 -5 -4 -2 9 -3 0 -1 -6 1 -4 0 -4 2 -5 1 -5 2 0 3 3 2 6 -1 -1 2 -7 1 -7 4 -3 -2 1 -2 -6 -2 1 -1 5 -2 -2 -1 -8 -2 -1 -2 -5 1 -2 3 -5 4 1 2 -3 1 -2 -1 -2 7 -2 3 -3 4 2 3 1 2 5 2 -1 1 -7 1 -2 2 -5 3 -2 -3 0 -1 -3 0 -3 -1 -7 2 4 3 -3 1 -3 0 -3 -3 -1 1 1 3 3 3 -2 1 3 3 3 2 0 3 -6 -2 2 3 -3 1 2 5 -4 0 -5 -3 -2 -4 -1 -4 -2 -3 -3 -3 0 -1 -1 -1 0 -1 -4 -2 0 -3 0 -4 1 -1 -1 -1 -1 -1 -2 -2 -2 -1 -5 -2 -4 -2 -5 -2 -5 -4 1 0 -2 -3 0 -1 -4 -1 -2 2 -1 -2 0 -2 1 0 -4 -1 -5 2 0 3 0 1 2 3 5 3 3 5 6 4 5 0 1 2 -2 1 5 2 5 1 5 3 0 1 -1 3 -3 -3 -5 -1 -2 4 4 2 -1 3 -2 0 -3 5 -3 0 0 -1 1 -3 2 -2 -3 -3 -1 -3 -3 -1 -1 -2 -4 -1 -2 -2 -5 -1 -4 -2 -5 -4 -4 -3 -2 -6 -3 -1 -4 -1 -3 0 -3 3 -3 0 -5 4 -11 -2 -8 2 -1 3 0 4 -5 3 -7 2 -1 2 -3 3 -3 4 3 4 -4 2 -1 4 -4 1 -4 4 -7 0 -6 0 -3 2 -3 3 -2 -1 -2 -2 -2 -3 -5 -1 -3 1 -3 0 -3 0 1 -4 0 -4 -3 0 -1 -2 0 -4 3 -2 0 -2 1 -4 0 -2 -1 -2 0 -2 0 -4 -2 -3 8 -4 7 1 7 0 6 1 5 0 9 0 3 -3 1 -12 -6 -6 -4 -3 -9 -2 0 -4 7 -1 10 1 -2 -6 5 2 14 -4 1 -5 5 -1 5 -1 3 -2 5 -8 8 -2 4 0 1 -1 5 -1 1 1 4 -2 -1 -2 0 -4 -3 -3 0 -6 1 -1 2 -2 5 0 2 -2 4 -1 0 3 -2 1 1 2 3 1 -1 2 -2 -1 -4 4 1 3 1 2 5 2 0 2 6 -1 3 -2 7 2 2 2 4 -1 9 -3 7 -2 6 1 0 1 6 0 1 -2 8 -2 -1 -5 0 -4 3 -4 5 -2 5 5 4 0 1 -5 1 -3 -2 1 -4 -2 0 -4 7 -1 7 -1 6 1 6 0 7 -3 -6 -3 -11 0 -10 2 -9 2 -3 -4 -6 -1 2 -6 -3 -5 3 -3 5 -4 13 -6 3 -1 0 -3 -8 -3 -10 2 -5 4 1 4 -9 4 -11 5 -5 8 4 4 6 3 -5 7 -6 1 -2 9 -4 6 -7 -1 -3 5 -6 0 -2 -5 -5 -7 -4 -8 -4 -3 -11 6 -8 2 -8 -3 -2 -6 -2 -14 6 -3 15 -5 11 -6 10 -8 14 -11 10 -4 15 -7 13 -3 9 1 9 -5 10 0 10 -1 18 4 -7 2 6 3 6 -2 9 4 16 1 21 7 5 2 0 4 -6 3 -10 2 -25 -5 -4 1 9 4 1 9 7 1 5 2 0 -3 -3 -3 3 -2 14 4 5 -1 -4 -5 13 -5 6 0 5 2 3 -4 -4 -3 2 -4 -4 -3 16 2 3 3 -7 1 0 3 5 2 8 -1 2 -4 12 -3 20 -5 4 1 -6 3 7 1 4 -2 11 0 9 -3 6 4 6 -4 -5 -3 2 -2 17 1 8 2 21 7 4 -3 -6 -3 0 -2 -7 0 2 -3 -3 -4 -1 -2 11 -5 4 -5 4 -2 15 2 1 3 -5 5 3 2 2 4 -1 7 6 4 -2 4 -11 8 6 1 2 -2 7 -2 1 -3 5 -2 -3 -4 2 -3 -6 -1 -1 -3 4 -6 -7 -4 10 -4 -1 -4 3 0 3 3 -3 5 6 1 -2 -4 9 -2 12 0 11 3 -5 -5 -1 -6 10 -1 14 0 12 -1 -5 -3 7 -3 6 0 11 -3 16 -1 1 -2 15 0 5 1 13 -3 10 0 2 -2 5 -3 14 -2 9 2 -7 1Z","M1303 277l3 4 3 0 2 2 -5 0 -1 5 -1 2 -2 1 0 3 2 4 5 1 4 3 8 1 9 -1 1 -2 -1 -4 1 -6 -5 -2 2 -3 -4 -1 1 -5 5 2 5 -2 -4 -3 -1 -4 -5 2 -1 4 -1 -4 -1 -1 2 -2 -1 -2 -7 -2 -2 -5 -4 -2 0 -2 6 1 0 -4 5 -1 5 1 1 -6 -1 -4 -6 1 -5 -2 -6 3 -6 1 -2 3 -6 1 -5 6 5 6 -1 3 6 7Z","M490 71l-2 0 -11 0 -2 -2 12 0 4 1Z","M397 70l-10 2 -9 -2 5 -2 8 -1 8 1Z","M1165 69l-13 2 -10 -1 4 -1 -4 -2 12 -1 2 2Z","M400 65l-7 1 -9 0 0 -1 6 -2 3 1Z","M479 68l-9 1 -4 -1 -3 -2 0 -3 7 1 4 0 6 2Z","M455 66l2 3 -9 -1 -10 -2 -12 0 5 -2 -7 -1 0 -2 11 1 15 2Z","M1622 67l-32 2 10 -8 5 0 4 0 14 3Z","M1128 59l19 4 -15 2 -3 4 -5 1 -3 5 -6 0 -13 -3 5 -2 -8 -2 -11 -5 -5 -4 16 -2 3 2 8 0 2 -2 9 0Z","M1169 55l11 2 -9 3 -16 0 -17 -1 -1 -1 -8 0 -6 -3 17 -2 9 2 5 -2Z","M1315 54l-8 1 -5 0 -1 1 -6 1 -6 -2 3 -1 -13 0 11 -2 9 0 1 2 3 -1 6 -1 8 1Z","M1593 63l-13 1 -16 -2 -9 -2 -5 -4 -7 -1 14 -4 13 -1 11 3 13 5Z","M529 59l7 2 -8 1 -11 5 -10 0 -11 -1 -6 -2 0 -2 4 -2 -10 0 -7 -1 -3 -3 4 -3 4 -1 6 -1 -3 -1 13 0 8 3 9 1 9 1Z","M634 39l16 1 12 0 10 2 0 1 -14 3 -14 1 -5 1 12 0 -13 4 -9 1 -10 5 -12 1 -3 1 -18 1 8 0 -4 1 5 3 -5 2 -9 2 -3 2 -8 2 1 1 10 0 0 1 -15 4 -15 -2 -17 1 -8 -1 -11 0 -1 -3 11 -1 -3 -4 3 -1 16 3 -8 -4 -9 -1 4 -2 10 -1 2 -2 -8 -3 -3 -3 16 1 4 0 9 -2 -12 0 -20 0 -10 -2 -5 -2 -7 -2 -1 -2 8 -1 7 0 11 -1 9 -2 7 0 6 2 4 -3 8 -1 10 -1 17 0 3 0 17 -1 12 1Z","M870 37l35 4 -10 3 -22 0 -30 0 2 1 21 0 17 2 11 -2 4 2 -6 3 15 -2 27 -2 17 1 4 3 -24 4 -3 1 -18 1 13 0 -7 4 -4 4 0 6 7 4 -9 0 -9 2 10 3 2 5 -7 0 8 5 -13 1 7 2 -2 2 -8 1 -8 0 7 4 0 2 -11 -2 -3 2 8 1 7 3 2 5 -10 1 -4 -2 -7 -3 2 3 -7 3 15 1 8 0 -15 5 -16 4 -16 2 -7 0 -6 3 -8 6 -12 4 -4 0 -7 1 -8 2 -5 3 0 4 -3 4 -10 4 3 5 -3 5 -3 5 -8 0 -8 -4 -12 0 -5 -3 -4 -6 -10 -7 -3 -4 0 -5 -8 -5 2 -4 -4 -2 6 -7 8 -2 2 -2 2 -5 -7 2 -3 1 -5 1 -7 -2 0 -4 2 -3 5 0 12 2 -10 -4 -5 -2 -6 1 -5 -2 7 -5 -4 -2 -4 -4 -7 -6 -7 -2 0 -3 -16 -3 -12 0 -15 0 -14 0 -6 -2 -10 -3 15 -2 11 0 -24 -2 -13 -2 1 -2 21 -3 21 -3 2 -2 -15 -2 5 -2 20 -4 8 -1 -2 -2 13 -2 18 -1 17 0 6 2 15 -3 14 2 8 1 12 1 -14 -3 1 -2 19 -3 20 0 7 -2 20 -1Z"].join("");var S_={accent:"#7be8cc",accentDeep:"#1ea889",neutralLight:"#e4e4e7",shellGlass:"#d4d4d8",neckGlass:"#a1a1aa",ambientDust:"#a1a1aa",castGlowNeutral:"#d4d4d8",warm:"#f2b974",amberTrack:"#f6c478",lightAmberParticle:"#d97706",danger:"#ff7c7c",obsidian:"#121a1e",glass:"#18181b",mutedGlass:"#121215",pureWhite:"#ffffff"},M_={accent:"#0d9488",accentDeep:"#0f766e",neutralLight:"#ffffff",shellGlass:"#71717a",neckGlass:"#a1a1aa",ambientDust:"#71717a",castGlowNeutral:"#a1a1aa",warm:"#c25e00",amberTrack:"#b45309",lightAmberParticle:"#c25e00",danger:"#c4143b",obsidian:"#102027",glass:"#fafafa",mutedGlass:"#e4e4e7",pureWhite:"#ffffff"},b_=0,w_=16777215;function kn(e,t){let n=e.getHex(),i=n>>16&255,s=n>>8&255,r=n&255;return`rgba(${i}, ${s}, ${r}, ${t})`}function ac(e){let t=e?M_:S_,n=getComputedStyle(document.documentElement),i=(s,r)=>{let a=n.getPropertyValue(s).trim();try{return new Ve(a||r)}catch{return new Ve(r)}};return{isLight:e,accent:new Ve(t.accent),allow:i("--portal-allow",t.accent),accentDeep:new Ve(t.accentDeep),neutralLight:new Ve(t.neutralLight),shellGlass:new Ve(t.shellGlass),neckGlass:new Ve(t.neckGlass),ambientDust:new Ve(t.ambientDust),castGlowNeutral:new Ve(t.castGlowNeutral),warm:e?new Ve(t.warm):i("--warm",t.warm),amberTrack:new Ve(t.amberTrack),lightAmberParticle:new Ve(t.lightAmberParticle),danger:i("--danger",t.danger),obsidian:new Ve(t.obsidian),glass:new Ve(t.glass),mutedGlass:new Ve(t.mutedGlass),pureWhite:new Ve(t.pureWhite),clearHex:b_,neutralLightHex:w_}}function nd(e){if(e.isLight)return{landFill:"rgba(63, 63, 70, 0.23)",landEdge:"rgba(82, 82, 91, 0.2)"};return{landFill:"rgba(228, 228, 231, 0.2)",landEdge:"rgba(212, 212, 216, 0.2)"}}function id(e,t,n){let i=e.isLight,s=n?i?"rgba(255, 255, 255, 0.96)":"rgba(20, 20, 23, 0.9)":i?"rgba(244, 244, 245, 0.88)":"rgba(16, 16, 19, 0.78)",r=n?i?"rgba(255, 255, 255, 0.78)":"rgba(255, 255, 255, 0.08)":i?"rgba(255, 255, 255, 0.36)":"rgba(255, 255, 255, 0.03)",a=n?i?"rgba(244, 244, 245, 0.16)":"rgba(255, 255, 255, 0.02)":null,o=n?i?"rgba(228, 228, 231, 0.24)":"rgba(255, 255, 255, 0.03)":i?"rgba(212, 212, 216, 0.14)":"rgba(113, 113, 122, 0.03)",l=n?i?["rgba(113, 113, 122, 0.34)","rgba(113, 113, 122, 0.28)","rgba(113, 113, 122, 0.22)"]:["rgba(161, 161, 170, 0.34)","rgba(161, 161, 170, 0.28)","rgba(161, 161, 170, 0.22)"]:i?["rgba(113, 113, 122, 0.2)","rgba(113, 113, 122, 0.16)","rgba(113, 113, 122, 0.12)"]:["rgba(161, 161, 170, 0.2)","rgba(161, 161, 170, 0.16)","rgba(161, 161, 170, 0.12)"],c=n?i?"rgba(9, 9, 11, 0.1)":"rgba(255, 255, 255, 0.1)":i?"rgba(9, 9, 11, 0.05)":"rgba(255, 255, 255, 0.05)",h=n?i?"rgba(255, 255, 255, 0.9)":"rgba(255, 255, 255, 0.22)":i?"rgba(255, 255, 255, 0.4)":"rgba(255, 255, 255, 0.08)",d=n?i?"#09090b":"#fafafa":i?"rgba(63, 63, 70, 0.78)":"rgba(212, 212, 216, 0.76)",u=n?i?kn(t,1):"#fafafa":i?"rgba(82, 82, 91, 0.55)":"rgba(161, 161, 170, 0.55)";return{surfaceFill:s,sheenStart:r,sheenMid:a,sheenEnd:o,windowDots:l,sepZero:"rgba(255, 255, 255, 0)",sepPeak:c,rightGlowStart:kn(t,i?0.12:0.18),rightGlowEnd:kn(t,0),topHighlightZero:"rgba(255, 255, 255, 0)",topHighlightPeak:h,emojiShadow:"rgba(9, 9, 11, 0.18)",emojiFill:i?"#09090b":"#fafafa",domainFill:d,pillBg:kn(t,n?i?0.16:0.24:0.1),pillBorder:kn(t,n?i?0.64:0.72:0.28),pillIconStroke:u,dotGlowStart:kn(t,i?0.48:0.68),dotGlowEnd:kn(t,0),dotCore:kn(t,1),dotSpecular:"rgba(255, 255, 255, 0.78)",inactiveDot:i?"rgba(113, 113, 122, 0.42)":"rgba(161, 161, 170, 0.34)",accentLineZero:kn(t,0),accentLineStart:kn(t,i?0.36:0.42),accentLinePeak:kn(t,i?0.46:0.52),inactiveLineZero:"rgba(161, 161, 170, 0)",inactiveLinePeak:i?"rgba(113, 113, 122, 0.14)":"rgba(161, 161, 170, 0.12)",borderStroke:n?i?"rgba(9, 9, 11, 0.1)":"rgba(255, 255, 255, 0.1)":i?"rgba(9, 9, 11, 0.06)":"rgba(255, 255, 255, 0.06)"}}var vt=new C(-0.58,0,0),T_=new C(vt.x,vt.y-0.94,vt.z),E_=new C(vt.x-0.66,vt.y-1.04,vt.z),oc=new C(vt.x,vt.y+0.92,vt.z),sd=new C(vt.x+0.55,vt.y-1.34,vt.z),wi={read:new C(-2.46,0.9,0.34),approve:new C(-2.6,0,0.46),block:new C(-2.42,-0.9,0.28)},Ns=new C(1.42,0,0),lc=1.42,br={read:new C(1.42,0.62,0.04),approve:new C(1.44,0,-0.02),block:new C(1.42,-0.62,0.04)},A_={read:{emoji:"\uD83C\uDF10",domain:"example.com"},approve:{emoji:"\uD83D\uDCB3",domain:"wallet.com"},block:{emoji:"✉️",domain:"mail.com"}},R_=[new C(-2.92,0,0.46),new C(-2.78,1,0.34),new C(-2.74,-1,0.28),new C(-2.74,0,-0.35),new C(-0.58,1.54,0),new C(-0.58,-1.24,0),new C(1.42,1.5,0),new C(1.42,-1.5,0),new C(1.42,0,1.48),new C(1.42,0,-1.48),new C(2.9,0,0),new C(2.46,1.05,0),new C(2.46,-1.05,0),new C(1.42,1.05,1.05),new C(1.42,-1.05,1.05),new C(1.42,1.05,-1.05),new C(1.42,-1.05,-1.05),new C(2.28,0.85,0.85),new C(2.28,-0.85,0.85),new C(2.28,0.85,-0.85),new C(2.28,-0.85,-0.85)],C_=[[[4,6.8],[12.2,6.8],[20.1,12.4],[20.1,27.2],[15.6,23.6],[15.6,15]],[[15.6,33.2],[22.68,33.2],[24.17,37.2],[20.1,37.2],[20.1,51.6],[12.2,57.2],[4,57.2],[15.6,49]],[[48.4,30.8],[41.32,30.8],[39.83,26.8],[43.9,26.8],[43.9,12.4],[51.8,6.8],[60,6.8],[48.4,15]],[[60,57.2],[51.8,57.2],[43.9,51.6],[43.9,36.8],[48.4,40.4],[48.4,49]]],P_=[[[10.35,13.4],[13.8,15.85],[13.8,30.8],[10.35,27.35]],[[15.6,23.2],[20.1,26.8],[24.17,26.8],[22.68,30.8],[15.6,30.8]],[[53.65,50.6],[50.2,48.15],[50.2,33.2],[53.65,36.65]],[[48.4,40.8],[43.9,37.2],[39.83,37.2],[41.32,33.2],[48.4,33.2]]];function sn(e){let t=Math.sin(e*127.1+311.7)*43758.5453;return t-Math.floor(t)}function rd(e,t=0.025){let n=new Cs;return e.forEach(([i,s],r)=>{let a=(i-32)*t,o=-(s-32)*t;if(r===0)n.moveTo(a,o);else n.lineTo(a,o)}),n.closePath(),n}function I_(e,t,n){let i=new Cs,s=e*0.5,r=t*0.5,a=Math.min(n,s,r);return i.moveTo(-s+a,-r),i.lineTo(s-a,-r),i.quadraticCurveTo(s,-r,s,-r+a),i.lineTo(s,r-a),i.quadraticCurveTo(s,r,s-a,r),i.lineTo(-s+a,r),i.quadraticCurveTo(-s,r,-s,r-a),i.lineTo(-s,-r+a),i.quadraticCurveTo(-s,-r,-s+a,-r),i}function ad(e,t,n,i,s,r){let a=Math.min(r,i*0.5,s*0.5);e.beginPath(),e.moveTo(t+a,n),e.lineTo(t+i-a,n),e.quadraticCurveTo(t+i,n,t+i,n+a),e.lineTo(t+i,n+s-a),e.quadraticCurveTo(t+i,n+s,t+i-a,n+s),e.lineTo(t+a,n+s),e.quadraticCurveTo(t,n+s,t,n+s-a),e.lineTo(t,n+a),e.quadraticCurveTo(t,n,t+a,n),e.closePath()}function od(e,t){let{landFill:n,landEdge:i}=nd(t),s=new Path2D(td);e.clearRect(0,0,e.canvas.width,e.canvas.height),e.save(),e.fillStyle=n,e.fill(s,"evenodd"),e.strokeStyle=i,e.lineJoin="round",e.lineWidth=1.5,e.stroke(s),e.clip(s,"evenodd");for(let r of[6,14,26])e.globalAlpha=2/r,e.lineWidth=r,e.stroke(s);e.restore()}function za(e,t,n,i,s){let r=e.canvas.width,a=e.canvas.height,o=n.isLight,l=A_[t],c=n.allow;if(t==="approve")if(i==="approved")c=n.allow;else if(i==="denied")c=n.danger;else c=n.warm;else if(t==="block")c=n.danger;let h=id(n,c,s);e.clearRect(0,0,r,a),e.save(),ad(e,2,2,r-4,a-4,30),e.clip(),e.fillStyle=h.surfaceFill,e.fillRect(0,0,r,a);let d=e.createLinearGradient(0,0,r,a);if(d.addColorStop(0,h.sheenStart),h.sheenMid)d.addColorStop(0.55,h.sheenMid);d.addColorStop(1,h.sheenEnd),e.fillStyle=d,e.fillRect(0,0,r,a);let u=26;for(let m=0;m<3;m+=1)e.fillStyle=h.windowDots[m],e.beginPath(),e.arc(30+m*16,u,3.8,0,Math.PI*2),e.fill();let f=104;if(s){let m=e.createRadialGradient(r-48,f,4,r-48,f,150);m.addColorStop(0,h.rightGlowStart),m.addColorStop(1,h.rightGlowEnd),e.fillStyle=m,e.fillRect(0,0,r,a)}let _='38px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif',S='700 40px "Inter", "Segoe UI", system-ui, -apple-system, sans-serif';if(e.textAlign="left",e.textBaseline="middle",e.save(),e.font=_,!s)e.globalAlpha=0.68,e.filter="grayscale(72%)";else if(o)e.shadowColor=h.emojiShadow,e.shadowBlur=2.5;e.fillStyle=h.emojiFill,e.fillText(l.emoji,32,f+1),e.restore(),e.font=S,e.fillStyle=h.domainFill;let p=t==="approve"&&i!=="pending"?r-198:r-166;if(e.fillText(l.domain,88,f+1,p),t==="approve"&&(i==="approved"||i==="denied")){let w=r-28-60,y=f-22,E=w+30;if(ad(e,w,y,60,44,22),e.fillStyle=h.pillBg,e.fill(),e.strokeStyle=h.pillIconStroke,e.lineWidth=3.5,e.lineCap="round",e.lineJoin="round",i==="approved")e.beginPath(),e.moveTo(E-8.5,f+0.5),e.lineTo(E-2,f+7),e.lineTo(E+9,f-6.5),e.stroke();else e.beginPath(),e.moveTo(E-7,f-7),e.lineTo(E+7,f+7),e.moveTo(E+7,f-7),e.lineTo(E-7,f+7),e.stroke()}else{let m=r-42;if(s){let b=e.createRadialGradient(m,f,2,m,f,26);b.addColorStop(0,h.dotGlowStart),b.addColorStop(1,h.dotGlowEnd),e.fillStyle=b,e.beginPath(),e.arc(m,f,26,0,Math.PI*2),e.fill(),e.fillStyle=h.dotCore,e.beginPath(),e.arc(m,f,8.2,0,Math.PI*2),e.fill(),e.fillStyle=h.dotSpecular,e.beginPath(),e.arc(m-2.2,f-2.2,2.2,0,Math.PI*2),e.fill()}else e.fillStyle=h.inactiveDot,e.beginPath(),e.arc(m,f,6.8,0,Math.PI*2),e.fill()}e.restore()}var cc=`
  varying vec3 vSurface;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  void main() {
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vSurface = normal;
    vNormal = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`,L_=`
  uniform vec3 uColor;
  uniform float uPower;
  uniform float uOpacity;
  uniform float uCoreFill;
  uniform float uTime;
  uniform float uLight;
  varying vec3 vSurface;

  // Filter each engraving in screen space so the lines taper cleanly at the limb.
  float etch(float distanceToLine) {
    float width = max(0.003, fwidth(distanceToLine));
    return 1.0 - smoothstep(0.0, 1.26 * width, abs(distanceToLine));
  }
  varying vec3 vNormal;
  varying vec3 vViewDir;
  void main() {
    float ndotv = abs(dot(normalize(vNormal), normalize(vViewDir)));
    float fresnel = pow(max(0.0001, 1.0 - clamp(ndotv, 0.0, 1.0)), uPower);
    vec3 p = normalize(vSurface);
    p.yz = mat2(0.98, 0.2, -0.2, 0.98) * p.yz;
    float spin = uTime * 0.16;
    p.xz = mat2(cos(spin), sin(spin), -sin(spin), cos(spin)) * p.xz;

    // Three great circles meet at the poles. Fade the back hemisphere through the glass.
    float meridian = max(etch(p.x), max(etch(0.5*p.x + 0.866*p.z), etch(0.5*p.x - 0.866*p.z)));
    float latitude = max(etch(p.y), 0.78 * etch(abs(p.y) - 0.55));
    float lines = max(meridian, latitude) * smoothstep(0.05, 0.48, ndotv);
    float pulse = 0.92 + 0.08 * sin(uTime * 2.2);
    float ink = lines * pulse * (gl_FrontFacing ? 0.86 : 0.18);
    float depth = ndotv * ndotv * pulse * 0.11;
    vec3 tint = mix(uColor, vec3(1.0 - uLight), ink * mix(0.62, 0.26, uLight));
    gl_FragColor = vec4(tint, clamp(fresnel * uOpacity + uCoreFill + depth + ink, 0.0, 0.96));
  }
`,ld=`
  uniform vec3 uColor;
  uniform float uPower;
  uniform float uOpacity;
  uniform float uSheenOpacity;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  void main() {
    vec3 n = normalize(vNormal);
    vec3 v = normalize(vViewDir);
    float ndotv = abs(dot(n, v));
    float rim = pow(max(0.0001, 1.0 - clamp(ndotv, 0.0, 1.0)), uPower);
    // Subtle secondary studio sheen across the upper-left glass curvature.
    vec3 keyHalf = normalize(vec3(-0.42, 0.62, 0.66) + v);
    float primarySheen = pow(max(0.0001, dot(n, keyHalf)), 22.0) * uSheenOpacity;
    vec3 backHalf = normalize(vec3(0.55, -0.35, 0.58) + v);
    float secondarySheen = pow(max(0.0001, dot(n, backHalf)), 14.0) * (uSheenOpacity * 0.45);
    float alpha = clamp(rim * uOpacity + primarySheen + secondarySheen, 0.0, 0.68);
    vec3 tint = mix(uColor, vec3(1.0), clamp((primarySheen + secondarySheen) * 2.2, 0.0, 0.42));
    gl_FragColor = vec4(tint, alpha);
  }
`,N_=`
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`,D_=`
  uniform vec3 uColor;
  uniform float uIntensity;
  varying vec2 vUv;
  void main() {
    vec2 centered = (vUv - vec2(0.5)) * 2.0;
    float r = length(centered);
    float radial = exp(-r * r * 3.3) * (1.0 - smoothstep(0.1, 1.0, r));
    float alpha = clamp(radial * uIntensity, 0.0, 0.48);
    gl_FragColor = vec4(uColor, alpha);
  }
`,U_=`
  attribute float aSize;
  attribute float aAlpha;
  varying float vAlpha;
  uniform float uPixelRatio;
  uniform float uBaseScale;
  void main() {
    vAlpha = aAlpha;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * uPixelRatio * (uBaseScale / max(1.5, -mvPos.z));
    gl_Position = projectionMatrix * mvPos;
  }
`,F_=`
  uniform vec3 uColor;
  uniform float uSharpness;
  uniform float uCoreGlow;
  varying float vAlpha;
  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float d = length(uv);
    if (d > 0.5) discard;
    float soft = 1.0 - smoothstep(uSharpness, 0.5, d);
    float core = 1.0 - smoothstep(0.0, 0.24, d);
    vec3 col = mix(uColor, vec3(1.0), core * uCoreGlow);
    gl_FragColor = vec4(col, clamp(soft * vAlpha, 0.0, 1.0));
  }
`,O_=`
  attribute float aSize;
  attribute float aAlpha;
  attribute float aPhase;
  attribute float aNeutral;
  varying float vAlpha;
  varying float vShim;
  varying float vNeutral;
  varying float vBig;
  uniform float uPixelRatio;
  uniform float uBaseScale;
  uniform float uTime;
  void main() {
    float freq = 2.2 + fract(aPhase * 0.6366) * 3.4;
    float shim = 0.5 + 0.5 * sin(uTime * freq + aPhase);
    vShim = shim;
    vNeutral = aNeutral;
    vBig = clamp((aSize - 2.0) * 0.8, 0.0, 1.0);
    vAlpha = aAlpha * (0.84 + 0.16 * shim);
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * (0.9 + 0.2 * shim) * uPixelRatio * (uBaseScale / max(1.5, -mvPos.z));
    gl_Position = projectionMatrix * mvPos;
  }
`,B_=`
  uniform vec3 uColor;
  uniform vec3 uNeutral;
  uniform float uSharpness;
  uniform float uCoreGlow;
  varying float vAlpha;
  varying float vShim;
  varying float vNeutral;
  varying float vBig;
  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float d = length(uv);
    if (d > 0.5) discard;
    // Packet nodes get a wider soft halo; micro-sparks stay crisp pinpoints.
    float soft = 1.0 - smoothstep(uSharpness * (1.0 - 0.24 * vBig), 0.5, d);
    float core = 1.0 - smoothstep(0.0, 0.24, d);
    vec3 base = mix(uColor, uNeutral, vNeutral);
    float glow = clamp(core * uCoreGlow * (0.65 + 0.7 * vShim) * (1.0 + 0.6 * vBig), 0.0, 1.0);
    gl_FragColor = vec4(mix(base, vec3(1.0), glow), clamp(soft * vAlpha, 0.0, 1.0));
  }
`,Hn=Math.PI*2,Ti=4,cd=[{amp:0.038,freq:1.2,rate:2.6,phase:0,spread:0.012,speed:0.4,fanY:0,fanZ:0},{amp:0.157,freq:1.6,rate:3.4,phase:0,spread:0.026,speed:0.31,fanY:0.1,fanZ:0.07},{amp:0.126,freq:2.1,rate:-3,phase:2.09,spread:0.022,speed:0.34,fanY:-0.11,fanZ:-0.05},{amp:0.096,freq:2.7,rate:4.1,phase:4.19,spread:0.02,speed:0.28,fanY:0,fanZ:0.12}],z_=[[0,208],[1,160],[2,160],[3,160],[Ti,26],[Ti,26]],G_=`
  varying float vLocalZ;
  void main() {
    vLocalZ = dot(position, vec3(modelViewMatrix[0].z, modelViewMatrix[1].z, modelViewMatrix[2].z));
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`,k_=`
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uRearOpacity;
  varying float vLocalZ;
  void main() {
    float frontMix = smoothstep(-0.13, 0.13, vLocalZ);
    float alpha = mix(uRearOpacity, 1.0, frontMix) * uOpacity;
    gl_FragColor = vec4(uColor, clamp(alpha, 0.0, 0.98));
  }
`,H_=`
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`,W_=`
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  void main() {
    float ndotv = abs(dot(normalize(vNormal), normalize(vViewDir)));
    float fresnel = pow(max(0.0001, 1.0 - clamp(ndotv, 0.0, 1.0)), 1.6);
    float endFade = smoothstep(0.0, 0.28, vUv.y) * smoothstep(1.0, 0.72, vUv.y);
    float alpha = clamp((0.28 + fresnel * 0.72) * endFade * uOpacity, 0.0, 0.46);
    vec3 col = mix(uColor, vec3(1.0), fresnel * 0.26);
    gl_FragColor = vec4(col, alpha);
  }
`;function My(e){let{container:t,onProject:n,onInteract:i,onSelectSession:s}=e,r=document.documentElement.dataset.theme==="light",a=ac(r),o=new ma,l=new fn(36,1.6,0.1,40);l.position.set(0,0.12,8.2);function c(){return t.dataset.webgl="off",{setState:()=>{},setScrollProgress:()=>{},setTheme:()=>{},triggerApproveBurst:()=>{},resize:()=>{},destroy:()=>{delete t.dataset.webgl}}}let h;try{h=new rc({antialias:!0,alpha:!0,premultipliedAlpha:!0,preserveDrawingBuffer:!0,powerPreference:"high-performance"}),delete t.dataset.webgl}catch{return c()}h.setPixelRatio(Math.min(window.devicePixelRatio||1,2)),h.setClearColor(a.clearHex,0),h.domElement.className="winged-portal-canvas",h.domElement.setAttribute("aria-hidden","true"),t.prepend(h.domElement);let d=new Ia(a.neutralLightHex,r?1.24:0.84),u=new _r(a.neutralLight,r?1.25:1.75);u.position.set(-3.2,4.4,5.2);let f=new _r(a.neutralLightHex,r?0.76:1.32);f.position.set(4.5,-2,3.6);let _=new gr(a.neutralLightHex,r?0.45:0.95,3.8,1.8);_.position.copy(vt),o.add(d,u,f,_);let S=new Yt;o.add(S);let p=new Yt;p.position.copy(vt),p.rotation.y=0.44,S.add(p);let m=new Is({color:a.accent,metalness:0.48,roughness:0.24,clearcoat:0.85,clearcoatRoughness:0.16,emissive:a.accentDeep,emissiveIntensity:r?0.16:0.34}),b=new Is({color:a.obsidian,emissive:a.obsidian,emissiveIntensity:0,metalness:0.65,roughness:0.3,clearcoat:0.6,clearcoatRoughness:0.22}),w={depth:0.088,bevelEnabled:!0,bevelThickness:0.015,bevelSize:0.01,bevelSegments:3},y=new Yt;for(let q of C_){let ae=new qi(rd(q),w);ae.translate(0,0,-0.044),y.add(new Ut(ae,m))}for(let q of P_){let ae=new qi(rd(q),{...w,depth:0.074,bevelThickness:0.012,bevelSize:0.008});ae.translate(0,0,-0.037),y.add(new Ut(ae,b))}p.add(y);let E=new Yt;p.add(E);let R={uColor:{value:a.allow.clone()},uPower:{value:2.35},uOpacity:{value:r?0.54:0.74},uSheenOpacity:{value:r?0.16:0.24}},g=new nn({vertexShader:cc,fragmentShader:ld,uniforms:R,transparent:!0,depthWrite:!1,side:hn}),M=0.232,I=new Ut(new hi(M,40,32),g);E.add(I);let B={uColor:{value:a.allow.clone()},uPower:{value:1.75},uOpacity:{value:r?0.44:0.62},uTime:{value:0},uLight:{value:Number(r)},uCoreFill:{value:r?0.1:0.2}},N=new nn({vertexShader:cc,fragmentShader:L_,uniforms:B,transparent:!0,depthWrite:!1,side:hn}),G=new Ut(new hi(0.21,32,24),N);E.add(G);let j={uColor:{value:a.neckGlass.clone()},uOpacity:{value:r?0.22:0.28}},A=new nn({vertexShader:H_,fragmentShader:W_,uniforms:j,transparent:!0,depthWrite:!1,side:hn}),X=new Ut(new ur(0.28,0.42,0.72,36,1,!0),A);X.rotation.z=Math.PI*0.5,X.position.set(nt.lerp(vt.x+0.12,Ns.x-lc+0.16,0.5),0,0),X.renderOrder=2,S.add(X);let Y=M+0.004,z=-0.72,oe=0.41;function W(q,ae=new C){return ae.set(Math.cos(q),Math.sin(q),0).multiplyScalar(Y).applyQuaternion(Z.quaternion).add(vt)}let Z=new Yt;Z.position.copy(vt),Z.rotation.set(z,oe,0),Z.visible=!1,S.add(Z);let se={uColor:{value:a.amberTrack.clone()},uOpacity:{value:0},uRearOpacity:{value:0.34}},Ee=new nn({vertexShader:G_,fragmentShader:k_,uniforms:se,transparent:!0,depthWrite:!1}),K=new Ut(new Ps(Y,0.0045,14,96),Ee);K.renderOrder=3,Z.add(K);let ie=new Yt;ie.visible=!1,S.add(ie);let Ce=new Mi({color:a.amberTrack,transparent:!0,opacity:0,depthWrite:!1}),Ue=0.44,Fe=0.73;function Me(q,ae,Le,Ze){let Ye=q*Math.PI*0.89,ke=q*ae-Ye,Be=Y*ke/(Fe-Ue);function ot(an,Zt){let gn=new C(-Math.sin(an),Math.cos(an),0).applyQuaternion(Z.quaternion);return W(an).addScaledVector(gn,Be*Zt/3)}let Nt=wi.approve,Bt=new Rs(Nt,Nt.clone().add(new C(0.83,0,-0.12)),ot(Ye,-Ue),W(Ye)),rn=new Rs(W(Ye+ke),ot(Ye+ke,1-Fe),Le,Ze);return{start:Ye,sweep:ke,entry:Bt,exit:rn}}let ft=Me(1,Hn+1.1,oc.clone().add(new C(0,-0.34,0)),oc),at=ft.exit,Xe=new Ut(new fr(at,28,0.0056,8,!1),Ce);Xe.renderOrder=3;let ht=Me(-1,Hn+1.04,new C,sd.clone());ie.add(Xe);let ee=new Yt;ee.position.set(vt.x-M,vt.y,vt.z+0.06),ee.rotation.y=0.58,ee.visible=!1,S.add(ee);let ce=new Ps(0.28,0.013,10,56),de=[0,0.5].map((q)=>{let ae=new pr({color:a.danger,emissive:a.danger,emissiveIntensity:r?0.72:1.2,metalness:0.25,roughness:0.2,transparent:!0,opacity:0,depthWrite:!1}),Le=new Ut(ce,ae);return ee.add(Le),{mesh:Le,mat:ae,phaseOffset:q}}),we=new Yt;S.add(we);let Te=new Yt;Te.position.copy(Ns),we.add(Te);let ze=document.createElement("canvas");ze.width=2048,ze.height=1024;let Oe=ze.getContext("2d");if(Oe)od(Oe,a);let $e=new Es(ze);$e.colorSpace=bs,$e.anisotropy=Math.min(8,h.capabilities.getMaxAnisotropy()),$e.needsUpdate=!0;let rt=new Yt;rt.rotation.set(0.14,-2.05,0.12),Te.add(rt);let xt=new Mi({map:$e,transparent:!0,opacity:r?0.2:0.22,depthWrite:!1,side:cn,toneMapped:!1}),D=new hi(lc-0.075,64,48),Wt=new Ut(D,xt);Wt.renderOrder=0;let tt=new Mi({map:$e,transparent:!0,opacity:r?0.34:0.36,depthWrite:!1,side:_i,toneMapped:!1}),Ft=new Ut(D,tt);Ft.renderOrder=1,rt.add(Wt,Ft);let _e={uColor:{value:a.shellGlass.clone()},uPower:{value:3.25},uOpacity:{value:r?0.2:0.26},uSheenOpacity:{value:r?0.06:0.095}},St=new nn({vertexShader:cc,fragmentShader:ld,uniforms:_e,transparent:!0,depthWrite:!1,side:hn}),We=new Ut(new hi(lc,48,36),St);We.scale.set(1,1,1),We.renderOrder=4,Te.add(We);let qe=new gr(a.castGlowNeutral,r?0.32:0.62,3.4,1.8);qe.position.set(Ns.x+0.96,br.read.y*0.72,0.08),we.add(qe);let Pt=new Yt;Pt.position.copy(Ns),we.add(Pt);let T={uColor:{value:a.castGlowNeutral.clone()},uIntensity:{value:r?0.04:0.09}},x=new nn({vertexShader:N_,fragmentShader:D_,uniforms:T,transparent:!0,depthWrite:!1,side:hn,blending:r?Cn:qn}),O=new Ut(new hi(1.38,28,22,Math.PI-0.62,1.24,Math.PI*0.5-0.56,1.12),x);O.renderOrder=1,Pt.add(O);let ne=br.read.y*0.72,te=br.read.z*0.35,le=0,fe=0,H={},Q=[],pe=new qi(I_(1.24,0.46,0.08),{depth:0.024,bevelEnabled:!0,bevelThickness:0.008,bevelSize:0.007,bevelSegments:2});pe.translate(0,0,-0.012);let P=new Zi(1.2,0.44),J=Math.min(8,h.capabilities.getMaxAnisotropy()),V=a.mutedGlass.clone();for(let q of["read","approve","block"]){let ae=new Yt;ae.position.copy(br[q]),ae.rotation.y=-0.22;let Le=q==="read",Ze=new Is({color:Le?a.glass.clone():V.clone(),emissive:a.castGlowNeutral.clone(),emissiveIntensity:Le?r?0.03:0.07:0,metalness:0.06,roughness:0.24,clearcoat:r?0.35:0.65,clearcoatRoughness:0.18,transparent:!0,opacity:Le?r?0.74:0.56:r?0.2:0.14}),Ye=document.createElement("canvas");Ye.width=512,Ye.height=188;let ke=Ye.getContext("2d");if(ke)za(ke,q,a,"pending",!0);let Be=new Es(Ye);Be.colorSpace=bs,Be.anisotropy=J,Be.needsUpdate=!0;let ot=document.createElement("canvas");ot.width=512,ot.height=188;let Nt=ot.getContext("2d");if(Nt)za(Nt,q,a,"pending",!1);let Bt=new Es(ot);Bt.colorSpace=bs,Bt.anisotropy=J,Bt.needsUpdate=!0;let rn=new Mi({map:Le?Be:Bt,transparent:!0,opacity:Le?1:0.56,depthWrite:!1,toneMapped:!1}),an=new Ut(pe,Ze);an.userData.sessionKey=q,an.renderOrder=2,Q.push(an);let Zt=new Ut(P,rn);Zt.position.z=0.022,Zt.renderOrder=3,ae.add(an,Zt),we.add(ae),H[q]={group:ae,glassMat:Ze,faceMat:rn,activeTexture:Be,activeCtx:ke,mutedTexture:Bt,mutedCtx:Nt,showingActive:Le,basePos:br[q].clone(),targetScale:Le?1.12:0.83,currentScale:Le?1.12:0.83,currentZOffset:Le?0.18:-0.16,activeMix:Le?1:0}}function re(q){let ae=H[q];if(ae.activeCtx)za(ae.activeCtx,q,a,v,!0),ae.activeTexture.needsUpdate=!0;if(ae.mutedCtx)za(ae.mutedCtx,q,a,v,!1),ae.mutedTexture.needsUpdate=!0}function he(){re("read"),re("approve"),re("block")}let ue=150,De=new Float32Array(ue*3),Ne=new Float32Array(ue*3),ye=new Float32Array(ue),Ge=new Float32Array(ue),st=new Float32Array(ue);for(let q=0;q<ue;q+=1){let ae=sn(q*3+1)*Math.PI*2,Le=Math.acos(2*sn(q*3+2)-1),Ze=0.4+sn(q*3+3)*0.88,Ye=Ns.x+Math.sin(Le)*Math.cos(ae)*Ze,ke=Math.cos(Le)*Ze,Be=Math.sin(Le)*Math.sin(ae)*Ze;De[q*3]=Ye,De[q*3+1]=ke,De[q*3+2]=Be,Ne[q*3]=Ye,Ne[q*3+1]=ke,Ne[q*3+2]=Be,ye[q]=0.5+sn(q*5+7)*0.75,Ge[q]=(r?0.07:0.14)+sn(q*7+2)*(r?0.12:0.24),st[q]=sn(q*11+4)*Math.PI*2}let xe=new tn;xe.setAttribute("position",new en(Ne,3)),xe.setAttribute("aSize",new en(ye,1)),xe.setAttribute("aAlpha",new en(Ge,1));let gt={uColor:{value:a.ambientDust.clone()},uPixelRatio:{value:h.getPixelRatio()},uBaseScale:{value:11.2},uSharpness:{value:r?0.3:0.2},uCoreGlow:{value:r?0.12:0.24}},Xt=new nn({vertexShader:U_,fragmentShader:F_,uniforms:gt,transparent:!0,depthWrite:!1,blending:r?Cn:qn});S.add(new Ts(xe,Xt));let vn=[wi.read,wi.approve],Mn=[];for(let[q,ae]of z_){let Le=q===Ti?Mn.filter((Ze)=>Ze.strand===Ti).length/ae:0;for(let Ze=0;Ze<ae;Ze+=1){let Ye=Mn.length,ke=q===Ti,Be=!ke&&Ze%11===5,ot=!Be&&(ke||Ze%3===1),Nt=cd[q];Mn.push({t:(Ze+sn(Ye*13+1)*0.8)/ae,speed:(Nt?Nt.speed:0.16)*(0.94+sn(Ye*7+4)*0.12),phase:sn(Ye*17+3)*Hn,strand:q,wisp:Math.floor(Le),jitY:(sn(Ye*19+2)-0.5)*2,jitZ:(sn(Ye*23+5)-0.5)*2,packet:Be,spark:ot,baseSize:Be?2.6+sn(Ye*37+8)*0.7:ot?0.72+sn(Ye*37+8)*0.46:1.28+sn(Ye*37+8)*0.76,deflectAngle:0.04+sn(Ye*41+3)*(ot?1.02:0.79),deflectPower:1.35+sn(Ye*29+7)*0.91,deflectZ:(sn(Ye*31+11)-0.5)*0.85})}}let Ei=Mn.length,wr=new Float32Array(Ei*3),Tr=new Float32Array(Ei),Kn=new Float32Array(Ei),Ds=Float32Array.from(Mn,(q)=>q.phase),Er=Float32Array.from(Mn,(q)=>q.strand===Ti?1:0),bn=new tn;bn.setAttribute("position",new en(wr,3)),bn.setAttribute("aSize",new en(Tr,1)),bn.setAttribute("aAlpha",new en(Kn,1)),bn.setAttribute("aPhase",new en(Ds,1)),bn.setAttribute("aNeutral",new en(Er,1));let dn={uColor:{value:a.allow.clone()},uNeutral:{value:a.ambientDust.clone()},uPixelRatio:{value:h.getPixelRatio()},uBaseScale:{value:11.2},uTime:{value:0},uSharpness:{value:r?0.34:0.22},uCoreGlow:{value:r?0.06:0.38}},Us=new nn({vertexShader:O_,fragmentShader:B_,uniforms:dn,transparent:!0,depthWrite:!1,blending:r?Cn:qn}),Fs=new Ts(bn,Us);Fs.frustumCulled=!1,S.add(Fs);let pn={x:0,y:0,z:0,alpha:1,size:1},Qi=0,Ai=0,Os=vt.x-M;function Bs(q,ae,Le,Ze,Ye){let ke=0.82+0.28*Math.sin(Ye*0.7+q.strand*1.9),Be=Hn*ae.freq*Le-Ye*ae.rate+ae.phase;Qi=ae.amp*ke*Ze*Math.sin(Be)+0.052*Ze*Math.sin(Hn*0.8*Le-Ye*1.3)+q.jitY*ae.spread*Ze,Ai=ae.amp*0.85*ke*Ze*Math.cos(Be)+q.jitZ*ae.spread*Ze}function Ga(q,ae,Le){let Ze=pn,Ye=q.t,ke=Ye*0.5,Be=Math.sin(Math.PI*Ye),ot=Hn*1.8*Ye-ae*2.2+q.phase,Nt=0.5+0.5*Math.sin(ae*0.8+q.wisp*2.4+Ye*3);Ze.x=nt.lerp(Le.x,vt.x-0.18,ke),Ze.y=nt.lerp(Le.y,vt.y,ke)+0.05*Be*Math.sin(ot),Ze.z=nt.lerp(Le.z,vt.z,ke)+0.04*Be*Math.cos(ot),Ze.alpha=0.55*Be*(0.35+0.65*Nt),Ze.size=0.9+0.3*Nt}function ka(q,ae,Le,Ze,Ye,ke){let Be=pn,ot=cd[q.strand],Nt=q.t,Bt=Nt+0.05*Math.sin(Math.PI*Nt)*Math.sin(Hn*2*Nt-ae*1.1+q.strand*0.7),rn=0.5+0.5*Math.sin(Hn*1.5*Nt-ae*2.8+q.strand*0.9),an=0.72+0.28*Math.sin(ae*0.9+q.strand*1.7),Zt=1,gn=1;if(Le==="read"||Le==="approved")if(Bt<0.42){let et=Bt/0.42,Mt=et*et*(3-2*et);Bs(q,ot,et,Math.sin(Math.PI*et)**2,ae),Be.x=nt.lerp(Ze.x,vt.x,et),Be.y=nt.lerp(Ze.y,vt.y,Mt)+Qi,Be.z=nt.lerp(Ze.z,vt.z,Mt)+Ai,Zt=nt.smoothstep(et,0,0.1),gn=1-0.22*nt.smoothstep(et,0.6,1)}else{let et=(Bt-0.42)/0.58,Mt=nt.smoothstep(et,0,0.22),En=Mt*(1-nt.smoothstep(et,0.6,1)),_n=Math.sin(Math.PI*et)*Mt,Un=Math.sin(Hn*1.6*et-ae*ot.rate*0.8+ot.phase)*0.052*_n;Be.x=nt.lerp(vt.x,Ye.x,et),Be.y=nt.lerp(vt.y,Ye.y,nt.smoothstep(et,0.16,1))+ot.fanY*En+ot.fanY*0.35*_n+Un,Be.z=nt.lerp(vt.z,Ye.z,et)+ot.fanZ*En+Un*0.8,Zt=1-0.3*nt.smoothstep(et,0.78,1),gn=0.78+0.3*nt.smoothstep(et,0,0.5)}else if(Le==="approve"){let et=ke?ht:ft;if(Bt<Ue){let Mt=Bt/Ue;et.entry.getPoint(Mt,Ot),Bs(q,ot,Mt,0.68*Math.sin(Math.PI*Mt)**2,ae),Ot.y+=Qi,Ot.z+=Ai,Zt=nt.smoothstep(Mt,0,0.1)}else if(Bt<Fe){let Mt=(Bt-Ue)/(Fe-Ue);W(et.start+et.sweep*Mt,Ot),Zt=0.48+0.52*nt.smoothstep(Ot.z,-0.12,0.1),gn=0.9}else{let Mt=(Bt-Fe)/(1-Fe);et.exit.getPoint(Mt,Ot);let En=Math.sin(Math.PI*Mt)**2,_n=0.5+0.5*Math.cos(Hn*Mt-ae*5),Un=ot.amp*0.17*En*Math.sin(Mt*Hn-ae*4+q.phase);Ot.x+=Un,Ot.y+=Un*0.7,Ot.z+=q.jitZ*ot.spread*En,Zt=0.68+0.32*_n,gn=0.86+0.34*_n}Be.x=Ot.x,Be.y=Ot.y,Be.z=Ot.z}else if(Bt<0.34){let et=Bt/0.34,Mt=et*et*0.35+et*0.65;Bs(q,ot,et,Math.sin(Math.PI*et)*(1-0.55*et)*(1-0.5*et),ae),Be.x=nt.lerp(Ze.x,Os,Mt),Be.y=nt.lerp(Ze.y,vt.y,Mt)+Qi,Be.z=nt.lerp(Ze.z,vt.z,Mt)+Ai,Zt=nt.smoothstep(et,0,0.1),gn=1-0.18*nt.smoothstep(et,0.3,0.9)}else{let et=(Bt-0.34)/0.66,Mt=q.deflectPower*et*(1.42-0.42*et);Be.x=Os-Mt*Math.cos(q.deflectAngle),Be.y=vt.y+Mt*Math.sin(q.deflectAngle)-0.28*et*et,Be.z=vt.z+q.deflectZ*Mt,Zt=1-nt.smoothstep(et,0.46,1),gn=1.12-0.28*et+0.16*Math.exp(-24*et)}let Ci=q.packet?0.72+0.28*rn:q.spark?0.5+0.2*rn:0.78+0.22*an,Pi=q.packet?0.82+0.5*rn:q.spark?0.85+0.25*rn:(0.85+0.3*an)*(0.92+0.16*rn);Be.alpha=Zt*Ci,Be.size=gn*Pi}let Dn="read",v="pending",L=0,k=0,F=0,U=0,me=0,Ae=0,ge=0,Se=0,Pe=!1,Qe=0,lt=0,Ie=0,ut=0,It=a.allow.clone(),yt=a.allow.clone(),je=typeof window.matchMedia==="function"&&window.matchMedia("(prefers-reduced-motion: reduce)").matches,Lt=960,Re=560,Rt=0,_t=performance.now(),zt=0,Tt=!1,ui=!1,wn=!1,Tn=8.8,pt=0,Vt=new C,Ot=new C,Ct=a.lightAmberParticle.clone(),Gt=!0,mn=typeof document<"u"&&document.hidden,zs=new La,hc=new ve,ji=!1,Ha=null,Wa=null;function uc(){if(typeof window.matchMedia==="function")return window.matchMedia("(max-width: 640px)").matches;return window.innerWidth<=640}function hd(q,ae,Le,Ze){let Ye=Lt/Math.max(1,Re),ke=Math.tan(nt.degToRad(l.fov*0.5)),Be=ke*Ye,ot=Lt>=980,Nt=uc(),Bt=Nt?-0.92:-0.88,rn=Nt?0.91:0.88,an=ot?0.8:Nt?0.86:0.82;if(ot){let Qn=Math.max(24,(Lt-1200)*0.5+24),ks=nt.clamp((Ye-1.65)*0.018,-0.015,0.015);Bt=nt.clamp((Qn+448)/Lt-ks,0.405,0.465)*2-1,rn=0.85-Ze*0.03}let Zt=(Bt+rn)*0.5,gn=Math.max(0.24,(rn-Bt)*0.5),Ci=0.135,Pi=Math.cos(q),et=Math.sin(q),Mt=Math.cos(ae),En=Math.sin(ae),_n=ot?7.8:Nt?6.2:6.5;for(let Qn of R_){let ks=Qn.y*Pi-Qn.z*et,Hs=Qn.y*et+Qn.z*Pi,Cr=Qn.x*Mt+Hs*En,Za=ks,ts=-Qn.x*En+Hs*Mt,Pr=Cr-Ci+Zt*ts*Be,Ir=Za+Le-l.position.y;_n=Math.max(_n,ts+Math.abs(Pr)/(gn*Be)),_n=Math.max(_n,ts+Math.abs(Ir)/(an*ke))}let Un=_n+Ze*0.42;return{rigOffsetX:Zt*Un*Be-Ci,camZ:Un}}function dc(){if(Dn==="approve"){if(v==="approved")return"approved";if(v==="denied")return"block";return"approve"}return Dn}function Va(){let q=dc();if(q==="approve")yt.copy(a.warm);else if(q==="block")yt.copy(a.danger);else yt.copy(a.allow)}function Gs(){Lt=Math.max(280,t.clientWidth),Re=Math.max(240,t.clientHeight);let q=Math.min(window.devicePixelRatio||1,2);if(h.setPixelRatio(q),h.setSize(Lt,Re,!1),l.aspect=Lt/Re,l.updateProjectionMatrix(),gt.uPixelRatio.value=q,dn.uPixelRatio.value=q,wn=!1,je&&ui&&!Tt)Ri(performance.now())}function es(q){Vt.copy(q).applyMatrix4(S.matrixWorld).project(l);let ae=(Vt.x*0.5+0.5)*Lt,Le=(-Vt.y*0.5+0.5)*Re,Ze=nt.clamp(1.12-(Vt.z-0.72)*0.45,0.86,1.06);return{x:ae,y:Le,scale:Ze}}function Xa(q,ae){let Le=t.getBoundingClientRect();if(Le.width<=0||Le.height<=0)return null;hc.set((q-Le.left)/Le.width*2-1,-((ae-Le.top)/Le.height)*2+1),zs.setFromCamera(hc,l);let Ye=zs.intersectObjects(Q,!1)[0]?.object.userData.sessionKey;return Ye==="read"||Ye==="approve"||Ye==="block"?Ye:null}function Ar(q){if(Wa===q)return;Wa=q,t.style.cursor=q?"pointer":""}function fc(q){if(q.target instanceof Element&&q.target.closest("button, a, input"))return;if(Pe=!0,ji=!1,Qe=q.clientX,lt=q.clientY,Ie=ge,ut=Se,Ha=Xa(q.clientX,q.clientY),i?.(),typeof t.setPointerCapture==="function")try{t.setPointerCapture(q.pointerId)}catch{}}function pc(q){if(!Pe){if(q.target instanceof Element&&q.target.closest("button, a, input"))Ar(null);else Ar(Xa(q.clientX,q.clientY));return}let ae=q.clientX-Qe,Le=q.clientY-lt;if(!ji&&Math.hypot(ae,Le)>=6)ji=!0,Ar(null),t.classList.add("is-orbiting");if(ji)ge=nt.clamp(Ie+ae*0.0042,-0.38,0.38),Se=nt.clamp(ut+Le*0.0032,-0.24,0.24)}function Rr(q){if(!Pe)return;let ae=Math.hypot(q.clientX-Qe,q.clientY-lt),Ze=q.type!=="pointercancel"&&!ji&&ae<6?Xa(q.clientX,q.clientY)??Ha:null;if(Pe=!1,ji=!1,Ha=null,t.classList.remove("is-orbiting"),typeof t.releasePointerCapture==="function")try{t.releasePointerCapture(q.pointerId)}catch{}if(Ze)s?.(Ze)}function mc(){if(!Pe)Ar(null)}t.addEventListener("pointerdown",fc),t.addEventListener("pointermove",pc),t.addEventListener("pointerup",Rr),t.addEventListener("pointercancel",Rr),t.addEventListener("pointerleave",mc);let gc=typeof ResizeObserver==="function"?new ResizeObserver(Gs):null;gc?.observe(t),window.addEventListener("resize",Gs);function _c(){if(Tt||je||!ui)return;if(!(Gt&&!mn)){if(Rt)window.cancelAnimationFrame(Rt),Rt=0;return}if(!Rt)_t=performance.now(),Rt=window.requestAnimationFrame(Ri)}let xc=()=>{mn=document.hidden,_c()};document.addEventListener("visibilitychange",xc);let vc=typeof IntersectionObserver==="function"?new IntersectionObserver((q)=>{let ae=q[0];if(!ae)return;Gt=ae.isIntersecting,_c()},{threshold:0.01}):null;vc?.observe(t);function qa(q){if(Tt){if(q)delete t.dataset.webgl;return}if(Tt=!0,Rt)window.cancelAnimationFrame(Rt),Rt=0;t.removeEventListener("pointerdown",fc),t.removeEventListener("pointermove",pc),t.removeEventListener("pointerup",Rr),t.removeEventListener("pointercancel",Rr),t.removeEventListener("pointerleave",mc),t.classList.remove("is-orbiting"),t.style.cursor="",window.removeEventListener("resize",Gs),document.removeEventListener("visibilitychange",xc),gc?.disconnect(),vc?.disconnect();let ae=new Set,Le=new Set,Ze=new Set,Ye=(ke)=>{if(Le.has(ke))return;if(Le.add(ke),"map"in ke&&ke.map instanceof Jt&&!Ze.has(ke.map))Ze.add(ke.map),ke.map.dispose();ke.dispose()};if(o.traverse((ke)=>{if(ke instanceof Ut||ke instanceof Ts){if(ke.geometry instanceof tn&&!ae.has(ke.geometry))ae.add(ke.geometry),ke.geometry.dispose();if(Array.isArray(ke.material)){for(let Be of ke.material)if(Be instanceof Gn)Ye(Be)}else if(ke.material instanceof Gn)Ye(ke.material)}}),!Ze.has($e))Ze.add($e),$e.dispose();for(let ke of["read","approve","block"]){let Be=H[ke];if(!Be)continue;for(let ot of[Be.activeTexture,Be.mutedTexture])if(ot&&!Ze.has(ot))Ze.add(ot),ot.dispose()}try{h.forceContextLoss()}catch{}try{h.dispose()}catch{}if(h.domElement.remove(),q)delete t.dataset.webgl}function Ri(q){if(Tt)return;let ae=Math.min(0.05,Math.max(0.001,(q-_t)/1000));if(_t=q,!je){if(zt+=ae,U>0)U=Math.max(0,U-ae*1.25)}let Le=28,Ze=10.6,Ye=Le*(L-k)-Ze*F;F+=Ye*ae,k+=F*ae,me+=(ge-me)*Math.min(1,ae*8.5),Ae+=(Se-Ae)*Math.min(1,ae*8.5),It.lerp(yt,je?1:Math.min(1,ae*6.5)),qe.color.copy(a.castGlowNeutral),T.uColor.value.copy(a.castGlowNeutral),B.uTime.value=je?0:zt,B.uLight.value=Number(r),B.uColor.value.copy(It),R.uColor.value.copy(a.shellGlass).lerp(It,0.36),j.uColor.value.copy(a.neckGlass);let ke=dc();if(r)if(ke==="approve")dn.uColor.value.copy(Ct).convertLinearToSRGB();else dn.uColor.value.copy(yt).convertLinearToSRGB();else dn.uColor.value.copy(yt);let Be=je?1:Math.min(1,ae*7),ot=uc(),Nt=-k*0.28,rn=(ot?-0.04:-0.14)+me+k*0.34+(je||Pe?0:Math.sin(zt*0.36)*0.05),an=0.08+Ae+k*0.14+(je||Pe?0:Math.cos(zt*0.28)*0.025),Zt=Math.hypot(me,Ae),gn=hd(an,rn,Nt,Zt),Ci=je||!wn?1:Math.min(1,ae*8.5);pt+=(gn.rigOffsetX-pt)*Ci,Tn+=(gn.camZ-Tn)*Ci,wn=!0,S.position.x=pt,S.position.y=Nt,S.rotation.y=rn,S.rotation.x=an,l.position.z=Tn,l.lookAt(0,0,0);let Pi=Tn/8.2*(r?10.6:11.4);if(gt.uBaseScale.value=Pi,dn.uBaseScale.value=Pi,!je)rt.rotation.y+=ae*0.06;let et=ke==="block"?r?0.22:0.4:ke==="approve"?r?0.08:0.18:r?0.05:0.1;B.uCoreFill.value=nt.lerp(B.uCoreFill.value,et,Be);let Mt=1+(ke==="approve"?Math.sin(zt*3.8)*0.036:Math.sin(zt*1.6)*0.014)+U*0.14;G.scale.setScalar(Math.min(1.08,Mt)),le+=((ke==="approve"?1:0)-le)*Be;let En=ke==="approve";if(Z.visible=En,ie.visible=En,En){if(se.uOpacity.value=le*(r?0.92:0.88),se.uRearOpacity.value=r?0.3:0.32,Ce.opacity=le*(r?0.84:0.78),Xe.visible=!ot,ot){l.updateMatrixWorld();let{v2:bt,v3:He}=ht.exit;S.localToWorld(He.copy(sd)).project(l),He.y=-1,S.worldToLocal(He.unproject(l)),bt.copy(He),bt.x+=0.36,bt.y*=0.58}}if(fe+=((ke==="block"?1:0)-fe)*Be,ee.visible=fe>0.01,ee.visible)for(let bt of de){let He=je?0.35:(zt*1.45+bt.phaseOffset)%1,xn=0.42+He*1.05;bt.mesh.scale.setScalar(xn);let Wn=Math.sin(He*Math.PI);bt.mat.opacity=fe*Wn*(r?0.68:0.82),bt.mat.emissiveIntensity=(r?0.72:1.25)*fe}for(let bt of["read","approve","block"]){let He=H[bt],xn=bt===Dn,Wn=Wa===bt&&!xn;He.activeMix+=((xn?1:0)-He.activeMix)*Be;let Ii=He.activeMix,Ws=xn||Wn;if(He.showingActive!==Ws)He.showingActive=Ws,He.faceMat.map=Ws?He.activeTexture:He.mutedTexture,He.faceMat.needsUpdate=!0;if(He.targetScale=xn?1.12:Wn?0.89:0.83,He.currentScale+=(He.targetScale-He.currentScale)*Be,ot)He.group.scale.setScalar(He.currentScale*1.03),He.group.rotation.y=nt.lerp(-0.12,-0.04,Ii);else He.group.scale.setScalar(He.currentScale),He.group.rotation.y=-0.22;let dd=xn?0.18:-0.16;He.currentZOffset+=(dd-He.currentZOffset)*Be;let fd=je?0:Math.sin(zt*0.9+He.basePos.y)*0.02;He.group.position.z=He.basePos.z+He.currentZOffset+fd,He.glassMat.color.copy(V).lerp(a.glass,Ii),He.glassMat.emissive.copy(a.castGlowNeutral),He.glassMat.emissiveIntensity=nt.lerp(0,r?0.03:0.07,Ii),He.glassMat.opacity=nt.lerp(r?0.2:0.14,r?0.74:0.56,Ii),He.faceMat.opacity=nt.lerp(Wn?0.74:0.56,1,Ii)}let _n=H[Dn].group.position,Un=je?1:Math.min(1,ae*5.8);ne=nt.lerp(ne,_n.y*0.72,Un),te=nt.lerp(te,_n.z*0.32,Un);let yc=je?0:Math.sin(zt*2.1)*0.008,ks=(r?0.035:0.085)+U*0.03+yc;T.uIntensity.value=nt.lerp(T.uIntensity.value,ks,Be);let Hs=r?0.28:0.58;if(qe.intensity=nt.lerp(qe.intensity,Hs+U*0.45,Be),qe.position.set(Ns.x+0.96,ne,te),Pt.rotation.z=Math.atan2(ne,1.38),Pt.rotation.y=nt.clamp(-te*0.18,-0.18,0.18),!je){let bt=xe.getAttribute("position");for(let He=0;He<ue;He+=1){let xn=st[He]??0,Wn=De[He*3]??1.4,Ii=De[He*3+1]??0,Ws=De[He*3+2]??0;bt.setXYZ(He,Wn+Math.sin(zt*0.48+xn)*0.06,Ii+Math.cos(zt*0.42+xn)*0.06,Ws+Math.sin(zt*0.36+xn*1.3)*0.05)}bt.needsUpdate=!0}let Cr=wi[Dn],Za=H[Dn].group.position,ts=bn.getAttribute("position"),Pr=bn.getAttribute("aSize"),Ir=bn.getAttribute("aAlpha"),ud=r?0.96:1;dn.uTime.value=zt;let Ya=0;for(let bt of["read","approve","block"])if(bt!==Dn&&Ya<vn.length)vn[Ya]=wi[bt],Ya+=1;for(let bt=0;bt<Ei;bt+=1){let He=Mn[bt];if(!je)He.t=(He.t+ae*He.speed*(U>0?1.95:1))%1;if(He.strand===Ti)Ga(He,zt,vn[He.wisp]??Cr);else ka(He,zt,ke,Cr,Za,ot);ts.setXYZ(bt,pn.x,pn.y,pn.z),Pr.setX(bt,He.baseSize*pn.size*ud*(U>0?1.2:1)),Ir.setX(bt,r?Math.min(0.96,pn.alpha*0.98):pn.alpha)}ts.needsUpdate=!0,Pr.needsUpdate=!0,Ir.needsUpdate=!0,S.updateMatrixWorld(!0);try{h.render(o,l)}catch{qa(!1),t.dataset.webgl="off";return}if(n){let bt=(He)=>{let xn=H[He],Wn=es(xn.group.position);return{x:Wn.x,y:Wn.y,scale:nt.clamp(xn.currentScale,0.82,1.14)}};n({agents:{read:es(wi.read),approve:es(wi.approve),block:es(wi.block)},sessions:{read:bt("read"),approve:bt("approve"),block:bt("block")},gate:es(ot?E_:T_),gateTop:es(ot?ht.exit.v3:oc)})}if(!je&&Gt&&!mn)Rt=window.requestAnimationFrame(Ri);else Rt=0}try{Gs(),Va(),Z.visible=!0,ie.visible=!0,ee.visible=!0,h.compile(o,l),Z.visible=!1,ie.visible=!1,ee.visible=!1,ui=!0,Ri(performance.now())}catch{return qa(!1),c()}if(Tt)return c();return{setState(q,ae){if(Tt)return;let Le=v!==ae;if(Dn=q,v=ae,Le)re("approve");if(Va(),je)Ri(performance.now())},setScrollProgress(q){if(Tt)return;if(L=nt.clamp(q,0,1),je)k=L,Ri(performance.now())},setTheme(q){if(Tt)return;r=q,a=ac(r),Ct.copy(a.lightAmberParticle),Va(),d.intensity=r?1.24:0.84,u.color.copy(a.neutralLight),u.intensity=r?1.25:1.75,f.intensity=r?0.76:1.32,_.intensity=r?0.45:0.95,m.color.copy(a.accent),m.emissive.copy(a.accentDeep),m.emissiveIntensity=r?0.16:0.34,b.color.copy(a.obsidian),b.emissive.copy(a.obsidian),se.uColor.value.copy(a.amberTrack),Ce.color.copy(a.amberTrack);for(let Le of de)Le.mat.color.copy(a.danger),Le.mat.emissive.copy(a.danger);let ae=xe.getAttribute("aAlpha");for(let Le=0;Le<ue;Le+=1)ae.setX(Le,(r?0.07:0.14)+sn(Le*7+2)*(r?0.12:0.24));if(ae.needsUpdate=!0,_e.uColor.value.copy(a.shellGlass),_e.uOpacity.value=r?0.2:0.26,_e.uSheenOpacity.value=r?0.06:0.095,R.uOpacity.value=r?0.54:0.74,R.uSheenOpacity.value=r?0.16:0.24,B.uOpacity.value=r?0.44:0.62,j.uColor.value.copy(a.neckGlass),j.uOpacity.value=r?0.22:0.28,xt.opacity=r?0.2:0.22,tt.opacity=r?0.34:0.36,Oe)od(Oe,a),$e.needsUpdate=!0;x.blending=r?Cn:qn,gt.uColor.value.copy(a.ambientDust),gt.uSharpness.value=r?0.3:0.2,gt.uCoreGlow.value=r?0.12:0.24,Xt.blending=r?Cn:qn,dn.uNeutral.value.copy(a.ambientDust),dn.uSharpness.value=r?0.34:0.22,dn.uCoreGlow.value=r?0.06:0.38,Us.blending=r?Cn:qn,V.copy(a.mutedGlass);for(let Le of["read","approve","block"])H[Le].glassMat.color.copy(V).lerp(a.glass,H[Le].activeMix);if(he(),je||!Gt||mn)Ri(performance.now())},triggerApproveBurst(){if(Tt)return;U=1,It.lerp(a.allow,0.65);for(let q=0;q<Ei;q+=1){let ae=Mn[q];if(ae.strand<Ti&&ae.t>=0.46)ae.t=0.46+(ae.t-0.46)*0.65}},resize(){if(Tt)return;Gs()},destroy(){qa(!0)}}}export{My as createWingedPortalScene};
