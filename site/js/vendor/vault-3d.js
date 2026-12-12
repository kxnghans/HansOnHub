var Jc="187";var $c=0,xo=1,Kc=2;var nr=1,Qc=2,ws=3,Mi=0,fn=1,pn=2,Vi=0,An=1,$n=2,vo=3,yo=4,jc=5;var Ts=100,eh=101,th=102,nh=103,ih=104,sh=200,rh=201,ah=202,oh=203,lh=204,ch=205,hh=206,uh=207,dh=208,fh=209,ph=210,mh=211,gh=212,_h=213,xh=214,vh=0,yh=1,Sh=2,So=3,Mh=4,bh=5,wh=6,Th=7,Eh=0,Ah=1,Rh=2,Kn=0,Mo=1,bo=2,wo=3,To=4,Eo=5,Ao=6,Ro=7;var ir=301,Es=302,na=303,ia=304,Ch=1000,sa=1001,Ph=1002,bi=1003,Ih=1004;var sr=1005;var Rn=1006,ra=1007;var wi=1008;var On=1009,Lh=1010,Nh=1011,rr=1012,Co=1013,Ti=1014,ci=1015,Qn=1016,Po=1017,Io=1018,Xi=1020,Dh=35902,Uh=35899,Fh=1021,Oh=1022,hi=1023,As=1026,Ei=1027,Bh=1028,Lo=1029,qi=1030,No=1031;var Do=1033,aa=33776,oa=33777,la=33778,ca=33779,Uo=35840,Fo=35841,Oo=35842,Bo=35843,zo=36196,Go=37492,ko=37496,Ho=37488,Wo=37489,ha=37490,Vo=37491,Xo=37808,qo=37809,Zo=37810,Yo=37811,Jo=37812,$o=37813,Ko=37814,Qo=37815,jo=37816,el=37817,tl=37818,nl=37819,il=37820,sl=37821,rl=36492,al=36494,ol=36495,ll=36283,cl=36284,ua=36285,hl=36286;var ul=0,zh=1,Zi="",ar="srgb",dl="srgb-linear",fl="linear",Ct="srgb";var Gh=512,kh=513,Hh=514,pl=515,Wh=516,Vh=517,ml=518,gl=519;var _l="300 es",xl=2000;function ld(e){for(let t=e.length-1;t>=0;--t)if(e[t]>=65535)return!0;return!1}function cd(e){return ArrayBuffer.isView(e)&&!(e instanceof DataView)}function Qs(e){return document.createElementNS("http://www.w3.org/1999/xhtml",e)}function Xh(){let e=Qs("canvas");return e.style.display="block",e}var mc={},Ss=null;function vl(...e){let t="THREE."+e.shift();if(Ss)Ss("log",t,...e);else console.log(t,...e)}function qh(e){let t=e[0];if(typeof t==="string"&&t.startsWith("TSL:")){let n=e[1];if(n&&n.isStackTrace)e[0]+=" "+n.getLocation();else e[1]='Stack trace not available. Enable "THREE.Node.captureStackTrace" to capture stack traces.'}return e}function Ye(...e){e=qh(e);let t="THREE."+e.shift();if(Ss)Ss("warn",t,...e);else{let n=e[0];if(n&&n.isStackTrace)console.warn(n.getError(t));else console.warn(t,...e)}}function Ke(...e){e=qh(e);let t="THREE."+e.shift();if(Ss)Ss("error",t,...e);else{let n=e[0];if(n&&n.isStackTrace)console.error(n.getError(t));else console.error(t,...e)}}function ki(...e){let t=e.join(" ");if(t in mc)return;mc[t]=!0,Ye(...e)}function Zh(e,t,n){return new Promise(function(i,s){function r(){switch(e.clientWaitSync(t,e.SYNC_FLUSH_COMMANDS_BIT,0)){case e.WAIT_FAILED:s();break;case e.TIMEOUT_EXPIRED:setTimeout(r,n);break;default:i()}}setTimeout(r,n)})}var Yh={[0]:0,[2]:6,[4]:4,[3]:5,[1]:1,[6]:2,[7]:7,[5]:3};class ui{addEventListener(e,t){if(this._listeners===void 0)this._listeners={};let n=this._listeners;if(n[e]===void 0)n[e]=[];if(n[e].indexOf(t)===-1)n[e].push(t)}hasEventListener(e,t){let n=this._listeners;if(n===void 0)return!1;return n[e]!==void 0&&n[e].indexOf(t)!==-1}removeEventListener(e,t){let n=this._listeners;if(n===void 0)return;let i=n[e];if(i!==void 0){let s=i.indexOf(t);if(s!==-1)i.splice(s,1)}}dispatchEvent(e){let t=this._listeners;if(t===void 0)return;let n=t[e.type];if(n!==void 0){e.target=this;let i=n.slice(0);for(let s=0,r=i.length;s<r;s++)i[s].call(this,e);e.target=null}}}var un=["00","01","02","03","04","05","06","07","08","09","0a","0b","0c","0d","0e","0f","10","11","12","13","14","15","16","17","18","19","1a","1b","1c","1d","1e","1f","20","21","22","23","24","25","26","27","28","29","2a","2b","2c","2d","2e","2f","30","31","32","33","34","35","36","37","38","39","3a","3b","3c","3d","3e","3f","40","41","42","43","44","45","46","47","48","49","4a","4b","4c","4d","4e","4f","50","51","52","53","54","55","56","57","58","59","5a","5b","5c","5d","5e","5f","60","61","62","63","64","65","66","67","68","69","6a","6b","6c","6d","6e","6f","70","71","72","73","74","75","76","77","78","79","7a","7b","7c","7d","7e","7f","80","81","82","83","84","85","86","87","88","89","8a","8b","8c","8d","8e","8f","90","91","92","93","94","95","96","97","98","99","9a","9b","9c","9d","9e","9f","a0","a1","a2","a3","a4","a5","a6","a7","a8","a9","aa","ab","ac","ad","ae","af","b0","b1","b2","b3","b4","b5","b6","b7","b8","b9","ba","bb","bc","bd","be","bf","c0","c1","c2","c3","c4","c5","c6","c7","c8","c9","ca","cb","cc","cd","ce","cf","d0","d1","d2","d3","d4","d5","d6","d7","d8","d9","da","db","dc","dd","de","df","e0","e1","e2","e3","e4","e5","e6","e7","e8","e9","ea","eb","ec","ed","ee","ef","f0","f1","f2","f3","f4","f5","f6","f7","f8","f9","fa","fb","fc","fd","fe","ff"],gc=1234567,Ys=Math.PI/180,Ms=180/Math.PI;function Yi(){let e=Math.random()*4294967295|0,t=Math.random()*4294967295|0,n=Math.random()*4294967295|0,i=Math.random()*4294967295|0;return(un[e&255]+un[e>>8&255]+un[e>>16&255]+un[e>>24&255]+"-"+un[t&255]+un[t>>8&255]+"-"+un[t>>16&15|64]+un[t>>24&255]+"-"+un[n&63|128]+un[n>>8&255]+"-"+un[n>>16&255]+un[n>>24&255]+un[i&255]+un[i>>8&255]+un[i>>16&255]+un[i>>24&255]).toLowerCase()}function dt(e,t,n){return Math.max(t,Math.min(n,e))}function yl(e,t){return(e%t+t)%t}function hd(e,t,n,i,s){return i+(e-t)*(s-i)/(n-t)}function ud(e,t,n){if(e!==t)return(n-e)/(t-e);else return 0}function Js(e,t,n){return(1-n)*e+n*t}function dd(e,t,n,i){return Js(e,t,1-Math.exp(-n*i))}function fd(e,t=1){return t-Math.abs(yl(e,t*2)-t)}function pd(e,t,n){if(e<=t)return 0;if(e>=n)return 1;return e=(e-t)/(n-t),e*e*(3-2*e)}function md(e,t,n){if(e<=t)return 0;if(e>=n)return 1;return e=(e-t)/(n-t),e*e*e*(e*(e*6-15)+10)}function gd(e,t){return e+Math.floor(Math.random()*(t-e+1))}function _d(e,t){return e+Math.random()*(t-e)}function xd(e){return e*(0.5-Math.random())}function vd(e){if(e!==void 0)gc=e;let t=gc+=1831565813;return t=Math.imul(t^t>>>15,t|1),t^=t+Math.imul(t^t>>>7,t|61),((t^t>>>14)>>>0)/4294967296}function yd(e){return e*Ys}function Sd(e){return e*Ms}function Md(e){return e>0&&Number.isInteger(e)&&2**Math.round(Math.log2(e))===e}function bd(e){return Math.pow(2,Math.ceil(Math.log(e)/Math.LN2))}function Sl(e){return Math.pow(2,Math.floor(Math.log(e)/Math.LN2))}function wd(e,t,n,i,s){let{cos:r,sin:a}=Math,o=r(n/2),l=a(n/2),c=r((t+i)/2),h=a((t+i)/2),d=r((t-i)/2),u=a((t-i)/2),f=r((i-t)/2),_=a((i-t)/2);switch(s){case"XYX":e.set(o*h,l*d,l*u,o*c);break;case"YZY":e.set(l*u,o*h,l*d,o*c);break;case"ZXZ":e.set(l*d,l*u,o*h,o*c);break;case"XZX":e.set(o*h,l*_,l*f,o*c);break;case"YXY":e.set(l*f,o*h,l*_,o*c);break;case"ZYZ":e.set(l*_,l*f,o*h,o*c);break;default:Ye("MathUtils: .setQuaternionFromProperEuler() encountered an unknown order: "+s)}}function Ml(e){switch(e.constructor){case Uint32Array:return 4294967295;case Uint16Array:return 65535;case Uint8Array:case Uint8ClampedArray:return 255;case Int32Array:return 2147483647;case Int16Array:return 32767;case Int8Array:return 127;default:return}}function Jh(e,t){if(t.constructor===Float32Array)return e;let n=Ml(t);if(n===void 0)throw Error("THREE.MathUtils: Invalid component type.");return Math.max(e/n,-1)}function $h(e,t){if(t.constructor===Float32Array)return e;let n=Ml(t);if(n===void 0)throw Error("THREE.MathUtils: Invalid component type.");return Math.round(e*n)}var Je={DEG2RAD:Ys,RAD2DEG:Ms,generateUUID:Yi,clamp:dt,euclideanModulo:yl,mapLinear:hd,inverseLerp:ud,lerp:Js,damp:dd,pingpong:fd,smoothstep:pd,smootherstep:md,randInt:gd,randFloat:_d,randFloatSpread:xd,seededRandom:vd,degToRad:yd,radToDeg:Sd,isPowerOfTwo:Md,ceilPowerOfTwo:bd,floorPowerOfTwo:Sl,setQuaternionFromProperEuler:wd,normalize:$h,denormalize:Jh};class ye{static{this.prototype.isVector2=!0}constructor(e=0,t=0){this.x=e,this.y=t}get width(){return this.x}set width(e){this.x=e}get height(){return this.y}set height(e){this.y=e}set(e,t){return this.x=e,this.y=t,this}setScalar(e){return this.x=e,this.y=e,this}setX(e){return this.x=e,this}setY(e){return this.y=e,this}setComponent(e,t){switch(e){case 0:this.x=t;break;case 1:this.y=t;break;default:throw Error("THREE.Vector2: index is out of range: "+e)}return this}getComponent(e){switch(e){case 0:return this.x;case 1:return this.y;default:throw Error("THREE.Vector2: index is out of range: "+e)}}clone(){return new this.constructor(this.x,this.y)}copy(e){return this.x=e.x,this.y=e.y,this}add(e){return this.x+=e.x,this.y+=e.y,this}addScalar(e){return this.x+=e,this.y+=e,this}addVectors(e,t){return this.x=e.x+t.x,this.y=e.y+t.y,this}addScaledVector(e,t){return this.x+=e.x*t,this.y+=e.y*t,this}sub(e){return this.x-=e.x,this.y-=e.y,this}subScalar(e){return this.x-=e,this.y-=e,this}subVectors(e,t){return this.x=e.x-t.x,this.y=e.y-t.y,this}multiply(e){return this.x*=e.x,this.y*=e.y,this}multiplyScalar(e){return this.x*=e,this.y*=e,this}divide(e){return this.x/=e.x,this.y/=e.y,this}divideScalar(e){return this.multiplyScalar(1/e)}applyMatrix3(e){let t=this.x,n=this.y,i=e.elements;return this.x=i[0]*t+i[3]*n+i[6],this.y=i[1]*t+i[4]*n+i[7],this}min(e){return this.x=Math.min(this.x,e.x),this.y=Math.min(this.y,e.y),this}max(e){return this.x=Math.max(this.x,e.x),this.y=Math.max(this.y,e.y),this}clamp(e,t){return this.x=dt(this.x,e.x,t.x),this.y=dt(this.y,e.y,t.y),this}clampScalar(e,t){return this.x=dt(this.x,e,t),this.y=dt(this.y,e,t),this}clampLength(e,t){let n=this.length();return this.divideScalar(n||1).multiplyScalar(dt(n,e,t))}floor(){return this.x=Math.floor(this.x),this.y=Math.floor(this.y),this}ceil(){return this.x=Math.ceil(this.x),this.y=Math.ceil(this.y),this}round(){return this.x=Math.round(this.x),this.y=Math.round(this.y),this}roundToZero(){return this.x=Math.trunc(this.x),this.y=Math.trunc(this.y),this}negate(){return this.x=-this.x,this.y=-this.y,this}dot(e){return this.x*e.x+this.y*e.y}cross(e){return this.x*e.y-this.y*e.x}lengthSq(){return this.x*this.x+this.y*this.y}length(){return Math.sqrt(this.x*this.x+this.y*this.y)}manhattanLength(){return Math.abs(this.x)+Math.abs(this.y)}normalize(){return this.divideScalar(this.length()||1)}angle(){return Math.atan2(-this.y,-this.x)+Math.PI}angleTo(e){let t=Math.sqrt(this.lengthSq()*e.lengthSq());if(t===0)return Math.PI/2;let n=this.dot(e)/t;return Math.acos(dt(n,-1,1))}distanceTo(e){return Math.sqrt(this.distanceToSquared(e))}distanceToSquared(e){let t=this.x-e.x,n=this.y-e.y;return t*t+n*n}manhattanDistanceTo(e){return Math.abs(this.x-e.x)+Math.abs(this.y-e.y)}setLength(e){return this.normalize().multiplyScalar(e)}lerp(e,t){return this.x+=(e.x-this.x)*t,this.y+=(e.y-this.y)*t,this}lerpVectors(e,t,n){return this.x=e.x+(t.x-e.x)*n,this.y=e.y+(t.y-e.y)*n,this}equals(e){return e.x===this.x&&e.y===this.y}fromArray(e,t=0){return this.x=e[t],this.y=e[t+1],this}toArray(e=[],t=0){return e[t]=this.x,e[t+1]=this.y,e}fromBufferAttribute(e,t){return this.x=e.getX(t),this.y=e.getY(t),this}rotateAround(e,t){let n=Math.cos(t),i=Math.sin(t),s=this.x-e.x,r=this.y-e.y;return this.x=s*n-r*i+e.x,this.y=s*i+r*n+e.y,this}random(){return this.x=Math.random(),this.y=Math.random(),this}*[Symbol.iterator](){yield this.x,yield this.y}}class di{constructor(e=0,t=0,n=0,i=1){this.isQuaternion=!0,this._x=e,this._y=t,this._z=n,this._w=i}static slerpFlat(e,t,n,i,s,r,a){let o=n[i+0],l=n[i+1],c=n[i+2],h=n[i+3],d=s[r+0],u=s[r+1],f=s[r+2],_=s[r+3];if(h!==_||o!==d||l!==u||c!==f){let S=o*d+l*u+c*f+h*_;if(S<0)d=-d,u=-u,f=-f,_=-_,S=-S;let p=1-a;if(S<0.9995){let m=Math.acos(S),b=Math.sin(m);p=Math.sin(p*m)/b,a=Math.sin(a*m)/b,o=o*p+d*a,l=l*p+u*a,c=c*p+f*a,h=h*p+_*a}else{o=o*p+d*a,l=l*p+u*a,c=c*p+f*a,h=h*p+_*a;let m=1/Math.sqrt(o*o+l*l+c*c+h*h);o*=m,l*=m,c*=m,h*=m}}e[t]=o,e[t+1]=l,e[t+2]=c,e[t+3]=h}static multiplyQuaternionsFlat(e,t,n,i,s,r){let a=n[i],o=n[i+1],l=n[i+2],c=n[i+3],h=s[r],d=s[r+1],u=s[r+2],f=s[r+3];return e[t]=a*f+c*h+o*u-l*d,e[t+1]=o*f+c*d+l*h-a*u,e[t+2]=l*f+c*u+a*d-o*h,e[t+3]=c*f-a*h-o*d-l*u,e}get x(){return this._x}set x(e){this._x=e,this._onChangeCallback()}get y(){return this._y}set y(e){this._y=e,this._onChangeCallback()}get z(){return this._z}set z(e){this._z=e,this._onChangeCallback()}get w(){return this._w}set w(e){this._w=e,this._onChangeCallback()}set(e,t,n,i){return this._x=e,this._y=t,this._z=n,this._w=i,this._onChangeCallback(),this}clone(){return new this.constructor(this._x,this._y,this._z,this._w)}copy(e){return this._x=e.x,this._y=e.y,this._z=e.z,this._w=e.w,this._onChangeCallback(),this}setFromEuler(e,t=!0){let{_x:n,_y:i,_z:s,_order:r}=e,{cos:a,sin:o}=Math,l=a(n/2),c=a(i/2),h=a(s/2),d=o(n/2),u=o(i/2),f=o(s/2);switch(r){case"XYZ":this._x=d*c*h+l*u*f,this._y=l*u*h-d*c*f,this._z=l*c*f+d*u*h,this._w=l*c*h-d*u*f;break;case"YXZ":this._x=d*c*h+l*u*f,this._y=l*u*h-d*c*f,this._z=l*c*f-d*u*h,this._w=l*c*h+d*u*f;break;case"ZXY":this._x=d*c*h-l*u*f,this._y=l*u*h+d*c*f,this._z=l*c*f+d*u*h,this._w=l*c*h-d*u*f;break;case"ZYX":this._x=d*c*h-l*u*f,this._y=l*u*h+d*c*f,this._z=l*c*f-d*u*h,this._w=l*c*h+d*u*f;break;case"YZX":this._x=d*c*h+l*u*f,this._y=l*u*h+d*c*f,this._z=l*c*f-d*u*h,this._w=l*c*h-d*u*f;break;case"XZY":this._x=d*c*h-l*u*f,this._y=l*u*h-d*c*f,this._z=l*c*f+d*u*h,this._w=l*c*h+d*u*f;break;default:Ye("Quaternion: .setFromEuler() encountered an unknown order: "+r)}if(t===!0)this._onChangeCallback();return this}setFromAxisAngle(e,t){let n=t/2,i=Math.sin(n);return this._x=e.x*i,this._y=e.y*i,this._z=e.z*i,this._w=Math.cos(n),this._onChangeCallback(),this}setFromRotationMatrix(e){let t=e.elements,n=t[0],i=t[4],s=t[8],r=t[1],a=t[5],o=t[9],l=t[2],c=t[6],h=t[10],d=n+a+h;if(d>0){let u=0.5/Math.sqrt(d+1);this._w=0.25/u,this._x=(c-o)*u,this._y=(s-l)*u,this._z=(r-i)*u}else if(n>a&&n>h){let u=2*Math.sqrt(1+n-a-h);this._w=(c-o)/u,this._x=0.25*u,this._y=(i+r)/u,this._z=(s+l)/u}else if(a>h){let u=2*Math.sqrt(1+a-n-h);this._w=(s-l)/u,this._x=(i+r)/u,this._y=0.25*u,this._z=(o+c)/u}else{let u=2*Math.sqrt(1+h-n-a);this._w=(r-i)/u,this._x=(s+l)/u,this._y=(o+c)/u,this._z=0.25*u}return this._onChangeCallback(),this}setFromUnitVectors(e,t){let n=e.dot(t)+1;if(n<0.00000001)if(n=0,Math.abs(e.x)>Math.abs(e.z))this._x=-e.y,this._y=e.x,this._z=0,this._w=n;else this._x=0,this._y=-e.z,this._z=e.y,this._w=n;else this._x=e.y*t.z-e.z*t.y,this._y=e.z*t.x-e.x*t.z,this._z=e.x*t.y-e.y*t.x,this._w=n;return this.normalize()}angleTo(e){return 2*Math.acos(Math.abs(dt(this.dot(e),-1,1)))}rotateTowards(e,t){let n=this.angleTo(e);if(n===0)return this;let i=Math.min(1,t/n);return this.slerp(e,i),this}identity(){return this.set(0,0,0,1)}invert(){return this.conjugate()}conjugate(){return this._x*=-1,this._y*=-1,this._z*=-1,this._onChangeCallback(),this}dot(e){return this._x*e._x+this._y*e._y+this._z*e._z+this._w*e._w}lengthSq(){return this._x*this._x+this._y*this._y+this._z*this._z+this._w*this._w}length(){return Math.sqrt(this._x*this._x+this._y*this._y+this._z*this._z+this._w*this._w)}normalize(){let e=this.length();if(e===0)this._x=0,this._y=0,this._z=0,this._w=1;else e=1/e,this._x=this._x*e,this._y=this._y*e,this._z=this._z*e,this._w=this._w*e;return this._onChangeCallback(),this}multiply(e){return this.multiplyQuaternions(this,e)}premultiply(e){return this.multiplyQuaternions(e,this)}multiplyQuaternions(e,t){let{_x:n,_y:i,_z:s,_w:r}=e,{_x:a,_y:o,_z:l,_w:c}=t;return this._x=n*c+r*a+i*l-s*o,this._y=i*c+r*o+s*a-n*l,this._z=s*c+r*l+n*o-i*a,this._w=r*c-n*a-i*o-s*l,this._onChangeCallback(),this}slerp(e,t){let{_x:n,_y:i,_z:s,_w:r}=e,a=this.dot(e);if(a<0)n=-n,i=-i,s=-s,r=-r,a=-a;let o=1-t;if(a<0.9995){let l=Math.acos(a),c=Math.sin(l);o=Math.sin(o*l)/c,t=Math.sin(t*l)/c,this._x=this._x*o+n*t,this._y=this._y*o+i*t,this._z=this._z*o+s*t,this._w=this._w*o+r*t,this._onChangeCallback()}else this._x=this._x*o+n*t,this._y=this._y*o+i*t,this._z=this._z*o+s*t,this._w=this._w*o+r*t,this.normalize();return this}slerpQuaternions(e,t,n){return this.copy(e).slerp(t,n)}random(){let e=2*Math.PI*Math.random(),t=2*Math.PI*Math.random(),n=Math.random(),i=Math.sqrt(1-n),s=Math.sqrt(n);return this.set(i*Math.sin(e),i*Math.cos(e),s*Math.sin(t),s*Math.cos(t))}equals(e){return e._x===this._x&&e._y===this._y&&e._z===this._z&&e._w===this._w}fromArray(e,t=0){return this._x=e[t],this._y=e[t+1],this._z=e[t+2],this._w=e[t+3],this._onChangeCallback(),this}toArray(e=[],t=0){return e[t]=this._x,e[t+1]=this._y,e[t+2]=this._z,e[t+3]=this._w,e}fromBufferAttribute(e,t){return this._x=e.getX(t),this._y=e.getY(t),this._z=e.getZ(t),this._w=e.getW(t),this._onChangeCallback(),this}toJSON(){return this.toArray()}_onChange(e){return this._onChangeCallback=e,this}_onChangeCallback(){}*[Symbol.iterator](){yield this._x,yield this._y,yield this._z,yield this._w}}class C{static{this.prototype.isVector3=!0}constructor(e=0,t=0,n=0){this.x=e,this.y=t,this.z=n}set(e,t,n){if(n===void 0)n=this.z;return this.x=e,this.y=t,this.z=n,this}setScalar(e){return this.x=e,this.y=e,this.z=e,this}setX(e){return this.x=e,this}setY(e){return this.y=e,this}setZ(e){return this.z=e,this}setComponent(e,t){switch(e){case 0:this.x=t;break;case 1:this.y=t;break;case 2:this.z=t;break;default:throw Error("THREE.Vector3: index is out of range: "+e)}return this}getComponent(e){switch(e){case 0:return this.x;case 1:return this.y;case 2:return this.z;default:throw Error("THREE.Vector3: index is out of range: "+e)}}clone(){return new this.constructor(this.x,this.y,this.z)}copy(e){return this.x=e.x,this.y=e.y,this.z=e.z,this}add(e){return this.x+=e.x,this.y+=e.y,this.z+=e.z,this}addScalar(e){return this.x+=e,this.y+=e,this.z+=e,this}addVectors(e,t){return this.x=e.x+t.x,this.y=e.y+t.y,this.z=e.z+t.z,this}addScaledVector(e,t){return this.x+=e.x*t,this.y+=e.y*t,this.z+=e.z*t,this}sub(e){return this.x-=e.x,this.y-=e.y,this.z-=e.z,this}subScalar(e){return this.x-=e,this.y-=e,this.z-=e,this}subVectors(e,t){return this.x=e.x-t.x,this.y=e.y-t.y,this.z=e.z-t.z,this}multiply(e){return this.x*=e.x,this.y*=e.y,this.z*=e.z,this}multiplyScalar(e){return this.x*=e,this.y*=e,this.z*=e,this}multiplyVectors(e,t){return this.x=e.x*t.x,this.y=e.y*t.y,this.z=e.z*t.z,this}applyEuler(e){return this.applyQuaternion(_c.setFromEuler(e))}applyAxisAngle(e,t){return this.applyQuaternion(_c.setFromAxisAngle(e,t))}applyMatrix3(e){let t=this.x,n=this.y,i=this.z,s=e.elements;return this.x=s[0]*t+s[3]*n+s[6]*i,this.y=s[1]*t+s[4]*n+s[7]*i,this.z=s[2]*t+s[5]*n+s[8]*i,this}applyNormalMatrix(e){return this.applyMatrix3(e).normalize()}applyMatrix4(e){let t=this.x,n=this.y,i=this.z,s=e.elements,r=1/(s[3]*t+s[7]*n+s[11]*i+s[15]);return this.x=(s[0]*t+s[4]*n+s[8]*i+s[12])*r,this.y=(s[1]*t+s[5]*n+s[9]*i+s[13])*r,this.z=(s[2]*t+s[6]*n+s[10]*i+s[14])*r,this}applyQuaternion(e){let t=this.x,n=this.y,i=this.z,{x:s,y:r,z:a,w:o}=e,l=2*(r*i-a*n),c=2*(a*t-s*i),h=2*(s*n-r*t);return this.x=t+o*l+r*h-a*c,this.y=n+o*c+a*l-s*h,this.z=i+o*h+s*c-r*l,this}project(e){return this.applyMatrix4(e.matrixWorldInverse).applyMatrix4(e.projectionMatrix)}unproject(e){return this.applyMatrix4(e.projectionMatrixInverse).applyMatrix4(e.matrixWorld)}transformDirection(e){let t=this.x,n=this.y,i=this.z,s=e.elements;return this.x=s[0]*t+s[4]*n+s[8]*i,this.y=s[1]*t+s[5]*n+s[9]*i,this.z=s[2]*t+s[6]*n+s[10]*i,this.normalize()}divide(e){return this.x/=e.x,this.y/=e.y,this.z/=e.z,this}divideScalar(e){return this.multiplyScalar(1/e)}min(e){return this.x=Math.min(this.x,e.x),this.y=Math.min(this.y,e.y),this.z=Math.min(this.z,e.z),this}max(e){return this.x=Math.max(this.x,e.x),this.y=Math.max(this.y,e.y),this.z=Math.max(this.z,e.z),this}clamp(e,t){return this.x=dt(this.x,e.x,t.x),this.y=dt(this.y,e.y,t.y),this.z=dt(this.z,e.z,t.z),this}clampScalar(e,t){return this.x=dt(this.x,e,t),this.y=dt(this.y,e,t),this.z=dt(this.z,e,t),this}clampLength(e,t){let n=this.length();return this.divideScalar(n||1).multiplyScalar(dt(n,e,t))}floor(){return this.x=Math.floor(this.x),this.y=Math.floor(this.y),this.z=Math.floor(this.z),this}ceil(){return this.x=Math.ceil(this.x),this.y=Math.ceil(this.y),this.z=Math.ceil(this.z),this}round(){return this.x=Math.round(this.x),this.y=Math.round(this.y),this.z=Math.round(this.z),this}roundToZero(){return this.x=Math.trunc(this.x),this.y=Math.trunc(this.y),this.z=Math.trunc(this.z),this}negate(){return this.x=-this.x,this.y=-this.y,this.z=-this.z,this}dot(e){return this.x*e.x+this.y*e.y+this.z*e.z}lengthSq(){return this.x*this.x+this.y*this.y+this.z*this.z}length(){return Math.sqrt(this.x*this.x+this.y*this.y+this.z*this.z)}manhattanLength(){return Math.abs(this.x)+Math.abs(this.y)+Math.abs(this.z)}normalize(){return this.divideScalar(this.length()||1)}setLength(e){return this.normalize().multiplyScalar(e)}lerp(e,t){return this.x+=(e.x-this.x)*t,this.y+=(e.y-this.y)*t,this.z+=(e.z-this.z)*t,this}lerpVectors(e,t,n){return this.x=e.x+(t.x-e.x)*n,this.y=e.y+(t.y-e.y)*n,this.z=e.z+(t.z-e.z)*n,this}cross(e){return this.crossVectors(this,e)}crossVectors(e,t){let{x:n,y:i,z:s}=e,{x:r,y:a,z:o}=t;return this.x=i*o-s*a,this.y=s*r-n*o,this.z=n*a-i*r,this}projectOnVector(e){let t=e.lengthSq();if(t===0)return this.set(0,0,0);let n=e.dot(this)/t;return this.copy(e).multiplyScalar(n)}projectOnPlane(e){return Va.copy(this).projectOnVector(e),this.sub(Va)}reflect(e){return this.sub(Va.copy(e).multiplyScalar(2*this.dot(e)))}angleTo(e){let t=Math.sqrt(this.lengthSq()*e.lengthSq());if(t===0)return Math.PI/2;let n=this.dot(e)/t;return Math.acos(dt(n,-1,1))}distanceTo(e){return Math.sqrt(this.distanceToSquared(e))}distanceToSquared(e){let t=this.x-e.x,n=this.y-e.y,i=this.z-e.z;return t*t+n*n+i*i}manhattanDistanceTo(e){return Math.abs(this.x-e.x)+Math.abs(this.y-e.y)+Math.abs(this.z-e.z)}setFromSpherical(e){return this.setFromSphericalCoords(e.radius,e.phi,e.theta)}setFromSphericalCoords(e,t,n){let i=Math.sin(t)*e;return this.x=i*Math.sin(n),this.y=Math.cos(t)*e,this.z=i*Math.cos(n),this}setFromCylindrical(e){return this.setFromCylindricalCoords(e.radius,e.theta,e.y)}setFromCylindricalCoords(e,t,n){return this.x=e*Math.sin(t),this.y=n,this.z=e*Math.cos(t),this}setFromMatrixPosition(e){let t=e.elements;return this.x=t[12],this.y=t[13],this.z=t[14],this}setFromMatrixScale(e){let t=this.setFromMatrixColumn(e,0).length(),n=this.setFromMatrixColumn(e,1).length(),i=this.setFromMatrixColumn(e,2).length();return this.x=t,this.y=n,this.z=i,this}setFromMatrixColumn(e,t){return this.fromArray(e.elements,t*4)}setFromMatrix3Column(e,t){return this.fromArray(e.elements,t*3)}setFromEuler(e){return this.x=e._x,this.y=e._y,this.z=e._z,this}setFromColor(e){return this.x=e.r,this.y=e.g,this.z=e.b,this}equals(e){return e.x===this.x&&e.y===this.y&&e.z===this.z}fromArray(e,t=0){return this.x=e[t],this.y=e[t+1],this.z=e[t+2],this}toArray(e=[],t=0){return e[t]=this.x,e[t+1]=this.y,e[t+2]=this.z,e}fromBufferAttribute(e,t){return this.x=e.getX(t),this.y=e.getY(t),this.z=e.getZ(t),this}random(){return this.x=Math.random(),this.y=Math.random(),this.z=Math.random(),this}randomDirection(){let e=Math.random()*Math.PI*2,t=Math.random()*2-1,n=Math.sqrt(1-t*t);return this.x=n*Math.cos(e),this.y=t,this.z=n*Math.sin(e),this}*[Symbol.iterator](){yield this.x,yield this.y,yield this.z}}var Va=new C,_c=new di;class st{static{this.prototype.isMatrix3=!0}constructor(e,t,n,i,s,r,a,o,l){if(this.elements=[1,0,0,0,1,0,0,0,1],e!==void 0)this.set(e,t,n,i,s,r,a,o,l)}set(e,t,n,i,s,r,a,o,l){let c=this.elements;return c[0]=e,c[1]=i,c[2]=a,c[3]=t,c[4]=s,c[5]=o,c[6]=n,c[7]=r,c[8]=l,this}identity(){return this.set(1,0,0,0,1,0,0,0,1),this}copy(e){let t=this.elements,n=e.elements;return t[0]=n[0],t[1]=n[1],t[2]=n[2],t[3]=n[3],t[4]=n[4],t[5]=n[5],t[6]=n[6],t[7]=n[7],t[8]=n[8],this}extractBasis(e,t,n){return e.setFromMatrix3Column(this,0),t.setFromMatrix3Column(this,1),n.setFromMatrix3Column(this,2),this}setFromMatrix4(e){let t=e.elements;return this.set(t[0],t[4],t[8],t[1],t[5],t[9],t[2],t[6],t[10]),this}multiply(e){return this.multiplyMatrices(this,e)}premultiply(e){return this.multiplyMatrices(e,this)}multiplyMatrices(e,t){let n=e.elements,i=t.elements,s=this.elements,r=n[0],a=n[3],o=n[6],l=n[1],c=n[4],h=n[7],d=n[2],u=n[5],f=n[8],_=i[0],S=i[3],p=i[6],m=i[1],b=i[4],w=i[7],y=i[2],E=i[5],R=i[8];return s[0]=r*_+a*m+o*y,s[3]=r*S+a*b+o*E,s[6]=r*p+a*w+o*R,s[1]=l*_+c*m+h*y,s[4]=l*S+c*b+h*E,s[7]=l*p+c*w+h*R,s[2]=d*_+u*m+f*y,s[5]=d*S+u*b+f*E,s[8]=d*p+u*w+f*R,this}multiplyScalar(e){let t=this.elements;return t[0]*=e,t[3]*=e,t[6]*=e,t[1]*=e,t[4]*=e,t[7]*=e,t[2]*=e,t[5]*=e,t[8]*=e,this}determinant(){let e=this.elements,t=e[0],n=e[1],i=e[2],s=e[3],r=e[4],a=e[5],o=e[6],l=e[7],c=e[8];return t*r*c-t*a*l-n*s*c+n*a*o+i*s*l-i*r*o}invert(){let e=this.elements,t=e[0],n=e[1],i=e[2],s=e[3],r=e[4],a=e[5],o=e[6],l=e[7],c=e[8],h=c*r-a*l,d=a*o-c*s,u=l*s-r*o,f=t*h+n*d+i*u;if(f===0)return this.set(0,0,0,0,0,0,0,0,0);let _=1/f;return e[0]=h*_,e[1]=(i*l-c*n)*_,e[2]=(a*n-i*r)*_,e[3]=d*_,e[4]=(c*t-i*o)*_,e[5]=(i*s-a*t)*_,e[6]=u*_,e[7]=(n*o-l*t)*_,e[8]=(r*t-n*s)*_,this}transpose(){let e,t=this.elements;return e=t[1],t[1]=t[3],t[3]=e,e=t[2],t[2]=t[6],t[6]=e,e=t[5],t[5]=t[7],t[7]=e,this}getNormalMatrix(e){return this.setFromMatrix4(e).invert().transpose()}transposeIntoArray(e){let t=this.elements;return e[0]=t[0],e[1]=t[3],e[2]=t[6],e[3]=t[1],e[4]=t[4],e[5]=t[7],e[6]=t[2],e[7]=t[5],e[8]=t[8],this}setUvTransform(e,t,n,i,s,r,a){let o=Math.cos(s),l=Math.sin(s);return this.set(n*o,n*l,-n*(o*r+l*a)+r+e,-i*l,i*o,-i*(-l*r+o*a)+a+t,0,0,1),this}scale(e,t){return ki("Matrix3: .scale() is deprecated. Use .makeScale() instead."),this.premultiply(Xa.makeScale(e,t)),this}rotate(e){return ki("Matrix3: .rotate() is deprecated. Use .makeRotation() instead."),this.premultiply(Xa.makeRotation(-e)),this}translate(e,t){return ki("Matrix3: .translate() is deprecated. Use .makeTranslation() instead."),this.premultiply(Xa.makeTranslation(e,t)),this}makeTranslation(e,t){if(e.isVector2)this.set(1,0,e.x,0,1,e.y,0,0,1);else this.set(1,0,e,0,1,t,0,0,1);return this}makeRotation(e){let t=Math.cos(e),n=Math.sin(e);return this.set(t,-n,0,n,t,0,0,0,1),this}makeScale(e,t){return this.set(e,0,0,0,t,0,0,0,1),this}equals(e){let t=this.elements,n=e.elements;for(let i=0;i<9;i++)if(t[i]!==n[i])return!1;return!0}fromArray(e,t=0){for(let n=0;n<9;n++)this.elements[n]=e[n+t];return this}toArray(e=[],t=0){let n=this.elements;return e[t]=n[0],e[t+1]=n[1],e[t+2]=n[2],e[t+3]=n[3],e[t+4]=n[4],e[t+5]=n[5],e[t+6]=n[6],e[t+7]=n[7],e[t+8]=n[8],e}clone(){return new this.constructor().fromArray(this.elements)}}var Xa=new st,xc=new st().set(0.4123908,0.3575843,0.1804808,0.212639,0.7151687,0.0721923,0.0193308,0.1191948,0.9505322),vc=new st().set(3.2409699,-1.5373832,-0.4986108,-0.9692436,1.8759675,0.0415551,0.0556301,-0.203977,1.0569715);function Td(){let e={enabled:!0,workingColorSpace:"srgb-linear",spaces:{},convert:function(s,r,a){if(this.enabled===!1||r===a||!r||!a)return s;if(this.spaces[r].transfer==="srgb")s.r=oi(s.r),s.g=oi(s.g),s.b=oi(s.b);if(this.spaces[r].primaries!==this.spaces[a].primaries)s.applyMatrix3(this.spaces[r].toXYZ),s.applyMatrix3(this.spaces[a].fromXYZ);if(this.spaces[a].transfer==="srgb")s.r=ys(s.r),s.g=ys(s.g),s.b=ys(s.b);return s},workingToColorSpace:function(s,r){return this.convert(s,this.workingColorSpace,r)},colorSpaceToWorking:function(s,r){return this.convert(s,r,this.workingColorSpace)},getPrimaries:function(s){return this.spaces[s].primaries},getTransfer:function(s){if(s==="")return"linear";return this.spaces[s].transfer},getToneMappingMode:function(s){return this.spaces[s].outputColorSpaceConfig.toneMappingMode||"standard"},getLuminanceCoefficients:function(s,r=this.workingColorSpace){return s.fromArray(this.spaces[r].luminanceCoefficients)},define:function(s){Object.assign(this.spaces,s)},_getMatrix:function(s,r,a){return s.copy(this.spaces[a].fromXYZ).multiply(this.spaces[r].toXYZ)},_getDrawingBufferColorSpace:function(s){return this.spaces[s].outputColorSpaceConfig.drawingBufferColorSpace},_getUnpackColorSpace:function(s=this.workingColorSpace){return this.spaces[s].workingColorSpaceConfig.unpackColorSpace}},t=[0.64,0.33,0.3,0.6,0.15,0.06],n=[0.2126,0.7152,0.0722],i=[0.3127,0.329];return e.define({["srgb-linear"]:{primaries:t,whitePoint:i,transfer:"linear",toXYZ:xc,fromXYZ:vc,luminanceCoefficients:n,workingColorSpaceConfig:{unpackColorSpace:"srgb"},outputColorSpaceConfig:{drawingBufferColorSpace:"srgb"}},["srgb"]:{primaries:t,whitePoint:i,transfer:"srgb",toXYZ:xc,fromXYZ:vc,luminanceCoefficients:n,outputColorSpaceConfig:{drawingBufferColorSpace:"srgb"}}}),e}var gt=Td();function oi(e){return e<0.04045?e*0.0773993808:Math.pow(e*0.9478672986+0.0521327014,2.4)}function ys(e){return e<0.0031308?e*12.92:1.055*Math.pow(e,0.41666)-0.055}var os;class bl{static getDataURL(e,t="image/png"){if(/^data:/i.test(e.src))return e.src;if(typeof HTMLCanvasElement>"u")return e.src;let n;if(e instanceof HTMLCanvasElement)n=e;else{if(os===void 0)os=Qs("canvas");os.width=e.width,os.height=e.height;let i=os.getContext("2d");if(e instanceof ImageData)i.putImageData(e,0,0);else i.drawImage(e,0,0,e.width,e.height);n=os}return n.toDataURL(t)}static sRGBToLinear(e){if(typeof HTMLImageElement<"u"&&e instanceof HTMLImageElement||typeof HTMLCanvasElement<"u"&&e instanceof HTMLCanvasElement||typeof ImageBitmap<"u"&&e instanceof ImageBitmap){let t=Qs("canvas");t.width=e.width,t.height=e.height;let n=t.getContext("2d");n.drawImage(e,0,0,e.width,e.height);let i=n.getImageData(0,0,e.width,e.height),s=i.data;for(let r=0;r<s.length;r++)s[r]=oi(s[r]/255)*255;return n.putImageData(i,0,0),t}else if(e.data){let t=e.data.slice(0);for(let n=0;n<t.length;n++)if(t instanceof Uint8Array||t instanceof Uint8ClampedArray)t[n]=Math.floor(oi(t[n]/255)*255);else t[n]=oi(t[n]);return{data:t,width:e.width,height:e.height}}else return Ye("ImageUtils.sRGBToLinear(): Unsupported image type. No color space conversion applied."),e}}var Ed=0;class or{constructor(e=null){this.isTextureSource=!0,Object.defineProperty(this,"id",{value:Ed++}),this.uuid=Yi(),this.data=e,this.dataReady=!0,this.version=0}getSize(e){let t=this.data;if(typeof HTMLVideoElement<"u"&&t instanceof HTMLVideoElement)e.set(t.videoWidth,t.videoHeight,0);else if(typeof VideoFrame<"u"&&t instanceof VideoFrame)e.set(t.displayWidth,t.displayHeight,0);else if(t!==null)e.set(t.width||0,t.height||0,t.depth||0);else e.set(0,0,0);return e}set needsUpdate(e){if(e===!0)this.version++}toJSON(e){let t=e===void 0||typeof e==="string";if(!t&&e.images[this.uuid]!==void 0)return e.images[this.uuid];let n={uuid:this.uuid,url:""},i=this.data;if(i!==null){let s;if(Array.isArray(i)){s=[];for(let r=0,a=i.length;r<a;r++)if(i[r].isDataTexture)s.push(qa(i[r].image));else s.push(qa(i[r]))}else s=qa(i);n.url=s}if(!t)e.images[this.uuid]=n;return n}}function qa(e){if(typeof HTMLImageElement<"u"&&e instanceof HTMLImageElement||typeof HTMLCanvasElement<"u"&&e instanceof HTMLCanvasElement||typeof ImageBitmap<"u"&&e instanceof ImageBitmap)return bl.getDataURL(e);else if(e.data)return{data:Array.from(e.data),width:e.width,height:e.height,type:e.data.constructor.name};else return Ye("Texture: Unable to serialize Texture."),{}}var Ad=0,Za=new C;class $t extends ui{constructor(e=$t.DEFAULT_IMAGE,t=$t.DEFAULT_MAPPING,n=1001,i=1001,s=1006,r=1008,a=1023,o=1009,l=$t.DEFAULT_ANISOTROPY,c=""){super();this.isTexture=!0,Object.defineProperty(this,"id",{value:Ad++}),this.uuid=Yi(),this.name="",this.source=new or(e),this.mipmaps=[],this.mapping=t,this.channel=0,this.wrapS=n,this.wrapT=i,this.magFilter=s,this.minFilter=r,this.anisotropy=l,this.format=a,this.internalFormat=null,this.type=o,this.offset=new ye(0,0),this.repeat=new ye(1,1),this.center=new ye(0,0),this.rotation=0,this.matrixAutoUpdate=!0,this.matrix=new st,this.generateMipmaps=!0,this.mipmapsAutoUpdate=!0,this.premultiplyAlpha=!1,this.flipY=!0,this.unpackAlignment=4,this.colorSpace=c,this.userData={},this.updateRanges=[],this.version=0,this.onUpdate=null,this.renderTarget=null,this.isRenderTargetTexture=!1,this.isArrayTexture=e&&e.depth&&e.depth>1?!0:!1,this.pmremVersion=0,this.isPMREMTexture=!1,this.normalized=!1}get width(){return this.source.getSize(Za).x}get height(){return this.source.getSize(Za).y}get depth(){return this.source.getSize(Za).z}get image(){return this.source.data}set image(e){this.source.data=e}updateMatrix(){this.matrix.setUvTransform(this.offset.x,this.offset.y,this.repeat.x,this.repeat.y,this.rotation,this.center.x,this.center.y)}addUpdateRange(e,t){this.updateRanges.push({start:e,count:t})}clearUpdateRanges(){this.updateRanges.length=0}clone(){return new this.constructor().copy(this)}copy(e){return this.name=e.name,this.source=e.source,this.mipmaps=e.mipmaps.slice(0),this.mapping=e.mapping,this.channel=e.channel,this.wrapS=e.wrapS,this.wrapT=e.wrapT,this.magFilter=e.magFilter,this.minFilter=e.minFilter,this.anisotropy=e.anisotropy,this.format=e.format,this.internalFormat=e.internalFormat,this.type=e.type,this.normalized=e.normalized,this.offset.copy(e.offset),this.repeat.copy(e.repeat),this.center.copy(e.center),this.rotation=e.rotation,this.matrixAutoUpdate=e.matrixAutoUpdate,this.matrix.copy(e.matrix),this.generateMipmaps=e.generateMipmaps,this.mipmapsAutoUpdate=e.mipmapsAutoUpdate,this.premultiplyAlpha=e.premultiplyAlpha,this.flipY=e.flipY,this.unpackAlignment=e.unpackAlignment,this.colorSpace=e.colorSpace,this.renderTarget=e.renderTarget,this.isRenderTargetTexture=e.isRenderTargetTexture,this.isPMREMTexture=e.isPMREMTexture,this.isArrayTexture=e.isArrayTexture,this.userData=JSON.parse(JSON.stringify(e.userData)),this.needsUpdate=!0,this}setValues(e){for(let t in e){let n=e[t];if(n===void 0){Ye(`Texture.setValues(): parameter '${t}' has value of undefined.`);continue}let i=this[t];if(i===void 0){Ye(`Texture.setValues(): property '${t}' does not exist.`);continue}if(i&&n&&(i.isVector2&&n.isVector2))i.copy(n);else if(i&&n&&(i.isVector3&&n.isVector3))i.copy(n);else if(i&&n&&(i.isMatrix3&&n.isMatrix3))i.copy(n);else this[t]=n}}toJSON(e){let t=e===void 0||typeof e==="string";if(!t&&e.textures[this.uuid]!==void 0)return e.textures[this.uuid];let n={metadata:{version:4.7,type:"Texture",generator:"Texture.toJSON"},uuid:this.uuid,name:this.name,image:this.source.toJSON(e).uuid,mapping:this.mapping,channel:this.channel,repeat:[this.repeat.x,this.repeat.y],offset:[this.offset.x,this.offset.y],center:[this.center.x,this.center.y],rotation:this.rotation,wrap:[this.wrapS,this.wrapT],format:this.format,internalFormat:this.internalFormat,type:this.type,normalized:this.normalized,colorSpace:this.colorSpace,minFilter:this.minFilter,magFilter:this.magFilter,anisotropy:this.anisotropy,flipY:this.flipY,generateMipmaps:this.generateMipmaps,mipmapsAutoUpdate:this.mipmapsAutoUpdate,premultiplyAlpha:this.premultiplyAlpha,unpackAlignment:this.unpackAlignment};if(Object.keys(this.userData).length>0)n.userData=this.userData;if(!t)e.textures[this.uuid]=n;return n}dispose(){this.dispatchEvent({type:"dispose"})}transformUv(e){if(this.mapping!==300)return e;if(e.applyMatrix3(this.matrix),e.x<0||e.x>1)switch(this.wrapS){case 1000:e.x=e.x-Math.floor(e.x);break;case 1001:e.x=e.x<0?0:1;break;case 1002:if(Math.abs(Math.floor(e.x)%2)===1)e.x=Math.ceil(e.x)-e.x;else e.x=e.x-Math.floor(e.x);break}if(e.y<0||e.y>1)switch(this.wrapT){case 1000:e.y=e.y-Math.floor(e.y);break;case 1001:e.y=e.y<0?0:1;break;case 1002:if(Math.abs(Math.floor(e.y)%2)===1)e.y=Math.ceil(e.y)-e.y;else e.y=e.y-Math.floor(e.y);break}if(this.flipY)e.y=1-e.y;return e}set needsUpdate(e){if(e===!0)this.version++,this.source.needsUpdate=!0}set needsPMREMUpdate(e){if(e===!0)this.pmremVersion++}}$t.DEFAULT_IMAGE=null;$t.DEFAULT_MAPPING=300;$t.DEFAULT_ANISOTROPY=1;class zt{static{this.prototype.isVector4=!0}constructor(e=0,t=0,n=0,i=1){this.x=e,this.y=t,this.z=n,this.w=i}get width(){return this.z}set width(e){this.z=e}get height(){return this.w}set height(e){this.w=e}set(e,t,n,i){return this.x=e,this.y=t,this.z=n,this.w=i,this}setScalar(e){return this.x=e,this.y=e,this.z=e,this.w=e,this}setX(e){return this.x=e,this}setY(e){return this.y=e,this}setZ(e){return this.z=e,this}setW(e){return this.w=e,this}setComponent(e,t){switch(e){case 0:this.x=t;break;case 1:this.y=t;break;case 2:this.z=t;break;case 3:this.w=t;break;default:throw Error("THREE.Vector4: index is out of range: "+e)}return this}getComponent(e){switch(e){case 0:return this.x;case 1:return this.y;case 2:return this.z;case 3:return this.w;default:throw Error("THREE.Vector4: index is out of range: "+e)}}clone(){return new this.constructor(this.x,this.y,this.z,this.w)}copy(e){return this.x=e.x,this.y=e.y,this.z=e.z,this.w=e.w!==void 0?e.w:1,this}add(e){return this.x+=e.x,this.y+=e.y,this.z+=e.z,this.w+=e.w,this}addScalar(e){return this.x+=e,this.y+=e,this.z+=e,this.w+=e,this}addVectors(e,t){return this.x=e.x+t.x,this.y=e.y+t.y,this.z=e.z+t.z,this.w=e.w+t.w,this}addScaledVector(e,t){return this.x+=e.x*t,this.y+=e.y*t,this.z+=e.z*t,this.w+=e.w*t,this}sub(e){return this.x-=e.x,this.y-=e.y,this.z-=e.z,this.w-=e.w,this}subScalar(e){return this.x-=e,this.y-=e,this.z-=e,this.w-=e,this}subVectors(e,t){return this.x=e.x-t.x,this.y=e.y-t.y,this.z=e.z-t.z,this.w=e.w-t.w,this}multiply(e){return this.x*=e.x,this.y*=e.y,this.z*=e.z,this.w*=e.w,this}multiplyScalar(e){return this.x*=e,this.y*=e,this.z*=e,this.w*=e,this}applyMatrix4(e){let t=this.x,n=this.y,i=this.z,s=this.w,r=e.elements;return this.x=r[0]*t+r[4]*n+r[8]*i+r[12]*s,this.y=r[1]*t+r[5]*n+r[9]*i+r[13]*s,this.z=r[2]*t+r[6]*n+r[10]*i+r[14]*s,this.w=r[3]*t+r[7]*n+r[11]*i+r[15]*s,this}divide(e){return this.x/=e.x,this.y/=e.y,this.z/=e.z,this.w/=e.w,this}divideScalar(e){return this.multiplyScalar(1/e)}setAxisAngleFromQuaternion(e){this.w=2*Math.acos(e.w);let t=Math.sqrt(1-e.w*e.w);if(t<0.0001)this.x=1,this.y=0,this.z=0;else this.x=e.x/t,this.y=e.y/t,this.z=e.z/t;return this}setAxisAngleFromRotationMatrix(e){let t,n,i,s,r=0.01,a=0.1,o=e.elements,l=o[0],c=o[4],h=o[8],d=o[1],u=o[5],f=o[9],_=o[2],S=o[6],p=o[10];if(Math.abs(c-d)<0.01&&Math.abs(h-_)<0.01&&Math.abs(f-S)<0.01){if(Math.abs(c+d)<0.1&&Math.abs(h+_)<0.1&&Math.abs(f+S)<0.1&&Math.abs(l+u+p-3)<0.1)return this.set(1,0,0,0),this;t=Math.PI;let b=(l+1)/2,w=(u+1)/2,y=(p+1)/2,E=(c+d)/4,R=(h+_)/4,g=(f+S)/4;if(b>w&&b>y)if(b<0.01)n=0,i=0.707106781,s=0.707106781;else n=Math.sqrt(b),i=E/n,s=R/n;else if(w>y)if(w<0.01)n=0.707106781,i=0,s=0.707106781;else i=Math.sqrt(w),n=E/i,s=g/i;else if(y<0.01)n=0.707106781,i=0.707106781,s=0;else s=Math.sqrt(y),n=R/s,i=g/s;return this.set(n,i,s,t),this}let m=Math.sqrt((S-f)*(S-f)+(h-_)*(h-_)+(d-c)*(d-c));if(Math.abs(m)<0.001)m=1;return this.x=(S-f)/m,this.y=(h-_)/m,this.z=(d-c)/m,this.w=Math.acos((l+u+p-1)/2),this}setFromMatrixPosition(e){let t=e.elements;return this.x=t[12],this.y=t[13],this.z=t[14],this.w=t[15],this}min(e){return this.x=Math.min(this.x,e.x),this.y=Math.min(this.y,e.y),this.z=Math.min(this.z,e.z),this.w=Math.min(this.w,e.w),this}max(e){return this.x=Math.max(this.x,e.x),this.y=Math.max(this.y,e.y),this.z=Math.max(this.z,e.z),this.w=Math.max(this.w,e.w),this}clamp(e,t){return this.x=dt(this.x,e.x,t.x),this.y=dt(this.y,e.y,t.y),this.z=dt(this.z,e.z,t.z),this.w=dt(this.w,e.w,t.w),this}clampScalar(e,t){return this.x=dt(this.x,e,t),this.y=dt(this.y,e,t),this.z=dt(this.z,e,t),this.w=dt(this.w,e,t),this}clampLength(e,t){let n=this.length();return this.divideScalar(n||1).multiplyScalar(dt(n,e,t))}floor(){return this.x=Math.floor(this.x),this.y=Math.floor(this.y),this.z=Math.floor(this.z),this.w=Math.floor(this.w),this}ceil(){return this.x=Math.ceil(this.x),this.y=Math.ceil(this.y),this.z=Math.ceil(this.z),this.w=Math.ceil(this.w),this}round(){return this.x=Math.round(this.x),this.y=Math.round(this.y),this.z=Math.round(this.z),this.w=Math.round(this.w),this}roundToZero(){return this.x=Math.trunc(this.x),this.y=Math.trunc(this.y),this.z=Math.trunc(this.z),this.w=Math.trunc(this.w),this}negate(){return this.x=-this.x,this.y=-this.y,this.z=-this.z,this.w=-this.w,this}dot(e){return this.x*e.x+this.y*e.y+this.z*e.z+this.w*e.w}lengthSq(){return this.x*this.x+this.y*this.y+this.z*this.z+this.w*this.w}length(){return Math.sqrt(this.x*this.x+this.y*this.y+this.z*this.z+this.w*this.w)}manhattanLength(){return Math.abs(this.x)+Math.abs(this.y)+Math.abs(this.z)+Math.abs(this.w)}normalize(){return this.divideScalar(this.length()||1)}setLength(e){return this.normalize().multiplyScalar(e)}lerp(e,t){return this.x+=(e.x-this.x)*t,this.y+=(e.y-this.y)*t,this.z+=(e.z-this.z)*t,this.w+=(e.w-this.w)*t,this}lerpVectors(e,t,n){return this.x=e.x+(t.x-e.x)*n,this.y=e.y+(t.y-e.y)*n,this.z=e.z+(t.z-e.z)*n,this.w=e.w+(t.w-e.w)*n,this}equals(e){return e.x===this.x&&e.y===this.y&&e.z===this.z&&e.w===this.w}fromArray(e,t=0){return this.x=e[t],this.y=e[t+1],this.z=e[t+2],this.w=e[t+3],this}toArray(e=[],t=0){return e[t]=this.x,e[t+1]=this.y,e[t+2]=this.z,e[t+3]=this.w,e}fromBufferAttribute(e,t){return this.x=e.getX(t),this.y=e.getY(t),this.z=e.getZ(t),this.w=e.getW(t),this}random(){return this.x=Math.random(),this.y=Math.random(),this.z=Math.random(),this.w=Math.random(),this}*[Symbol.iterator](){yield this.x,yield this.y,yield this.z,yield this.w}}class wl extends ui{constructor(e=1,t=1,n={}){super();n=Object.assign({generateMipmaps:!1,internalFormat:null,minFilter:1006,depthBuffer:!0,stencilBuffer:!1,resolveColorBuffer:!0,resolveDepthBuffer:!0,resolveStencilBuffer:!0,storeMultisampledColorBuffer:!0,storeMultisampledDepthBuffer:!0,storeMultisampledStencilBuffer:!0,depthTexture:null,samples:0,count:1,depth:1,multiview:!1,useArrayDepthTexture:!1},n),this.isRenderTarget=!0,this.width=e,this.height=t,this.depth=n.depth,this.scissor=new zt(0,0,e,t),this.scissorTest=!1,this.viewport=new zt(0,0,e,t),this.textures=[];let i=n.count;for(let s=0;s<i;s++)this.textures[s]=new $t({width:e,height:t,depth:n.depth}),this.textures[s].isRenderTargetTexture=!0,this.textures[s].renderTarget=this;this._setTextureOptions(n),this.depthBuffer=n.depthBuffer,this.stencilBuffer=n.stencilBuffer,this.resolveColorBuffer=n.resolveColorBuffer,this.resolveDepthBuffer=n.resolveDepthBuffer,this.resolveStencilBuffer=n.resolveStencilBuffer,this.storeMultisampledColorBuffer=n.storeMultisampledColorBuffer,this.storeMultisampledDepthBuffer=n.storeMultisampledDepthBuffer,this.storeMultisampledStencilBuffer=n.storeMultisampledStencilBuffer,this._depthTexture=null,this.depthTexture=n.depthTexture,this.samples=n.samples,this.multiview=n.multiview,this.useArrayDepthTexture=n.useArrayDepthTexture}_setTextureOptions(e={}){let t={minFilter:1006,generateMipmaps:!1,flipY:!1,internalFormat:null};if(e.mapping!==void 0)t.mapping=e.mapping;if(e.wrapS!==void 0)t.wrapS=e.wrapS;if(e.wrapT!==void 0)t.wrapT=e.wrapT;if(e.wrapR!==void 0)t.wrapR=e.wrapR;if(e.magFilter!==void 0)t.magFilter=e.magFilter;if(e.minFilter!==void 0)t.minFilter=e.minFilter;if(e.format!==void 0)t.format=e.format;if(e.type!==void 0)t.type=e.type;if(e.anisotropy!==void 0)t.anisotropy=e.anisotropy;if(e.colorSpace!==void 0)t.colorSpace=e.colorSpace;if(e.flipY!==void 0)t.flipY=e.flipY;if(e.generateMipmaps!==void 0)t.generateMipmaps=e.generateMipmaps;if(e.mipmapsAutoUpdate!==void 0)t.mipmapsAutoUpdate=e.mipmapsAutoUpdate;if(e.internalFormat!==void 0)t.internalFormat=e.internalFormat;for(let n=0;n<this.textures.length;n++)this.textures[n].setValues(t)}get texture(){return this.textures[0]}set texture(e){this.textures[0]=e}set depthTexture(e){if(this._depthTexture!==null&&this._depthTexture.renderTarget===this)this._depthTexture.renderTarget=null;if(e!==null&&e.renderTarget===null)e.renderTarget=this;this._depthTexture=e}get depthTexture(){return this._depthTexture}setSize(e,t,n=1){if(this.width!==e||this.height!==t||this.depth!==n){this.width=e,this.height=t,this.depth=n;for(let i=0,s=this.textures.length;i<s;i++)if(this.textures[i].image.width=e,this.textures[i].image.height=t,this.textures[i].image.depth=n,this.textures[i].isData3DTexture!==!0)this.textures[i].isArrayTexture=this.textures[i].image.depth>1;this.dispose()}this.viewport.set(0,0,e,t),this.scissor.set(0,0,e,t)}clone(){return new this.constructor().copy(this)}copy(e){this.width=e.width,this.height=e.height,this.depth=e.depth,this.scissor.copy(e.scissor),this.scissorTest=e.scissorTest,this.viewport.copy(e.viewport),this.textures.length=0;for(let t=0,n=e.textures.length;t<n;t++){this.textures[t]=e.textures[t].clone(),this.textures[t].isRenderTargetTexture=!0,this.textures[t].renderTarget=this;let i=Object.assign({},e.textures[t].image);this.textures[t].source=new or(i)}if(this.depthBuffer=e.depthBuffer,this.stencilBuffer=e.stencilBuffer,this.resolveColorBuffer=e.resolveColorBuffer,this.resolveDepthBuffer=e.resolveDepthBuffer,this.resolveStencilBuffer=e.resolveStencilBuffer,this.storeMultisampledColorBuffer=e.storeMultisampledColorBuffer,this.storeMultisampledDepthBuffer=e.storeMultisampledDepthBuffer,this.storeMultisampledStencilBuffer=e.storeMultisampledStencilBuffer,e.depthTexture!==null)if(e.depthTexture.renderTarget===e){let t=e.depthTexture.clone();t.renderTarget=null,this.depthTexture=t}else this.depthTexture=e.depthTexture;else this.depthTexture=null;return this.samples=e.samples,this.multiview=e.multiview,this.useArrayDepthTexture=e.useArrayDepthTexture,this}dispose(){this.dispatchEvent({type:"dispose"})}}class Cn extends wl{constructor(e=1,t=1,n={}){super(e,t,n);this.isWebGLRenderTarget=!0}}class da extends $t{constructor(e=null,t=1,n=1,i=1){super(null);this.isDataArrayTexture=!0,this.image={data:e,width:t,height:n,depth:i},this.magFilter=1003,this.minFilter=1003,this.wrapR=1001,this.generateMipmaps=!1,this.flipY=!1,this.unpackAlignment=1,this.layerUpdates=new Set}copy(e){return super.copy(e),this.wrapR=e.wrapR,this}addLayerUpdate(e){this.layerUpdates.add(e)}clearLayerUpdates(){this.layerUpdates.clear()}}class Tl extends $t{constructor(e=null,t=1,n=1,i=1){super(null);this.isData3DTexture=!0,this.image={data:e,width:t,height:n,depth:i},this.magFilter=1003,this.minFilter=1003,this.wrapR=1001,this.generateMipmaps=!1,this.flipY=!1,this.unpackAlignment=1}copy(e){return super.copy(e),this.wrapR=e.wrapR,this}}class Rt{static{this.prototype.isMatrix4=!0}constructor(e,t,n,i,s,r,a,o,l,c,h,d,u,f,_,S){if(this.elements=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1],e!==void 0)this.set(e,t,n,i,s,r,a,o,l,c,h,d,u,f,_,S)}set(e,t,n,i,s,r,a,o,l,c,h,d,u,f,_,S){let p=this.elements;return p[0]=e,p[4]=t,p[8]=n,p[12]=i,p[1]=s,p[5]=r,p[9]=a,p[13]=o,p[2]=l,p[6]=c,p[10]=h,p[14]=d,p[3]=u,p[7]=f,p[11]=_,p[15]=S,this}identity(){return this.set(1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1),this}clone(){return new Rt().fromArray(this.elements)}copy(e){let t=this.elements,n=e.elements;return t[0]=n[0],t[1]=n[1],t[2]=n[2],t[3]=n[3],t[4]=n[4],t[5]=n[5],t[6]=n[6],t[7]=n[7],t[8]=n[8],t[9]=n[9],t[10]=n[10],t[11]=n[11],t[12]=n[12],t[13]=n[13],t[14]=n[14],t[15]=n[15],this}copyPosition(e){let t=this.elements,n=e.elements;return t[12]=n[12],t[13]=n[13],t[14]=n[14],this}setFromMatrix3(e){let t=e.elements;return this.set(t[0],t[3],t[6],0,t[1],t[4],t[7],0,t[2],t[5],t[8],0,0,0,0,1),this}extractBasis(e,t,n){if(this.determinantAffine()===0)return e.set(1,0,0),t.set(0,1,0),n.set(0,0,1),this;return e.setFromMatrixColumn(this,0),t.setFromMatrixColumn(this,1),n.setFromMatrixColumn(this,2),this}makeBasis(e,t,n){return this.set(e.x,t.x,n.x,0,e.y,t.y,n.y,0,e.z,t.z,n.z,0,0,0,0,1),this}extractRotation(e){if(e.determinantAffine()===0)return this.identity();let t=this.elements,n=e.elements,i=1/ls.setFromMatrixColumn(e,0).length(),s=1/ls.setFromMatrixColumn(e,1).length(),r=1/ls.setFromMatrixColumn(e,2).length();return t[0]=n[0]*i,t[1]=n[1]*i,t[2]=n[2]*i,t[3]=0,t[4]=n[4]*s,t[5]=n[5]*s,t[6]=n[6]*s,t[7]=0,t[8]=n[8]*r,t[9]=n[9]*r,t[10]=n[10]*r,t[11]=0,t[12]=0,t[13]=0,t[14]=0,t[15]=1,this}makeRotationFromEuler(e){let t=this.elements,{x:n,y:i,z:s}=e,r=Math.cos(n),a=Math.sin(n),o=Math.cos(i),l=Math.sin(i),c=Math.cos(s),h=Math.sin(s);if(e.order==="XYZ"){let d=r*c,u=r*h,f=a*c,_=a*h;t[0]=o*c,t[4]=-o*h,t[8]=l,t[1]=u+f*l,t[5]=d-_*l,t[9]=-a*o,t[2]=_-d*l,t[6]=f+u*l,t[10]=r*o}else if(e.order==="YXZ"){let d=o*c,u=o*h,f=l*c,_=l*h;t[0]=d+_*a,t[4]=f*a-u,t[8]=r*l,t[1]=r*h,t[5]=r*c,t[9]=-a,t[2]=u*a-f,t[6]=_+d*a,t[10]=r*o}else if(e.order==="ZXY"){let d=o*c,u=o*h,f=l*c,_=l*h;t[0]=d-_*a,t[4]=-r*h,t[8]=f+u*a,t[1]=u+f*a,t[5]=r*c,t[9]=_-d*a,t[2]=-r*l,t[6]=a,t[10]=r*o}else if(e.order==="ZYX"){let d=r*c,u=r*h,f=a*c,_=a*h;t[0]=o*c,t[4]=f*l-u,t[8]=d*l+_,t[1]=o*h,t[5]=_*l+d,t[9]=u*l-f,t[2]=-l,t[6]=a*o,t[10]=r*o}else if(e.order==="YZX"){let d=r*o,u=r*l,f=a*o,_=a*l;t[0]=o*c,t[4]=_-d*h,t[8]=f*h+u,t[1]=h,t[5]=r*c,t[9]=-a*c,t[2]=-l*c,t[6]=u*h+f,t[10]=d-_*h}else if(e.order==="XZY"){let d=r*o,u=r*l,f=a*o,_=a*l;t[0]=o*c,t[4]=-h,t[8]=l*c,t[1]=d*h+_,t[5]=r*c,t[9]=u*h-f,t[2]=f*h-u,t[6]=a*c,t[10]=_*h+d}return t[3]=0,t[7]=0,t[11]=0,t[12]=0,t[13]=0,t[14]=0,t[15]=1,this}makeRotationFromQuaternion(e){return this.compose(Rd,e,Cd)}lookAt(e,t,n){let i=this.elements;if(bn.subVectors(e,t),bn.lengthSq()===0)bn.z=1;if(bn.normalize(),_i.crossVectors(n,bn),_i.lengthSq()===0){if(Math.abs(n.z)===1)bn.x+=0.0001;else bn.z+=0.0001;bn.normalize(),_i.crossVectors(n,bn)}return _i.normalize(),Pr.crossVectors(bn,_i),i[0]=_i.x,i[4]=Pr.x,i[8]=bn.x,i[1]=_i.y,i[5]=Pr.y,i[9]=bn.y,i[2]=_i.z,i[6]=Pr.z,i[10]=bn.z,this}multiply(e){return this.multiplyMatrices(this,e)}premultiply(e){return this.multiplyMatrices(e,this)}multiplyMatrices(e,t){let n=e.elements,i=t.elements,s=this.elements,r=n[0],a=n[4],o=n[8],l=n[12],c=n[1],h=n[5],d=n[9],u=n[13],f=n[2],_=n[6],S=n[10],p=n[14],m=n[3],b=n[7],w=n[11],y=n[15],E=i[0],R=i[4],g=i[8],M=i[12],I=i[1],O=i[5],N=i[9],G=i[13],j=i[2],A=i[6],X=i[10],Y=i[14],z=i[3],le=i[7],W=i[11],Z=i[15];return s[0]=r*E+a*I+o*j+l*z,s[4]=r*R+a*O+o*A+l*le,s[8]=r*g+a*N+o*X+l*W,s[12]=r*M+a*G+o*Y+l*Z,s[1]=c*E+h*I+d*j+u*z,s[5]=c*R+h*O+d*A+u*le,s[9]=c*g+h*N+d*X+u*W,s[13]=c*M+h*G+d*Y+u*Z,s[2]=f*E+_*I+S*j+p*z,s[6]=f*R+_*O+S*A+p*le,s[10]=f*g+_*N+S*X+p*W,s[14]=f*M+_*G+S*Y+p*Z,s[3]=m*E+b*I+w*j+y*z,s[7]=m*R+b*O+w*A+y*le,s[11]=m*g+b*N+w*X+y*W,s[15]=m*M+b*G+w*Y+y*Z,this}multiplyScalar(e){let t=this.elements;return t[0]*=e,t[4]*=e,t[8]*=e,t[12]*=e,t[1]*=e,t[5]*=e,t[9]*=e,t[13]*=e,t[2]*=e,t[6]*=e,t[10]*=e,t[14]*=e,t[3]*=e,t[7]*=e,t[11]*=e,t[15]*=e,this}determinant(){let e=this.elements,t=e[0],n=e[4],i=e[8],s=e[12],r=e[1],a=e[5],o=e[9],l=e[13],c=e[2],h=e[6],d=e[10],u=e[14],f=e[3],_=e[7],S=e[11],p=e[15],m=o*u-l*d,b=a*u-l*h,w=a*d-o*h,y=r*u-l*c,E=r*d-o*c,R=r*h-a*c;return t*(_*m-S*b+p*w)-n*(f*m-S*y+p*E)+i*(f*b-_*y+p*R)-s*(f*w-_*E+S*R)}determinantAffine(){let e=this.elements,t=e[0],n=e[4],i=e[8],s=e[1],r=e[5],a=e[9],o=e[2],l=e[6],c=e[10];return t*(r*c-a*l)-n*(s*c-a*o)+i*(s*l-r*o)}transpose(){let e=this.elements,t;return t=e[1],e[1]=e[4],e[4]=t,t=e[2],e[2]=e[8],e[8]=t,t=e[6],e[6]=e[9],e[9]=t,t=e[3],e[3]=e[12],e[12]=t,t=e[7],e[7]=e[13],e[13]=t,t=e[11],e[11]=e[14],e[14]=t,this}setPosition(e,t,n){let i=this.elements;if(e.isVector3)i[12]=e.x,i[13]=e.y,i[14]=e.z;else i[12]=e,i[13]=t,i[14]=n;return this}invert(){let e=this.elements,t=e[0],n=e[1],i=e[2],s=e[3],r=e[4],a=e[5],o=e[6],l=e[7],c=e[8],h=e[9],d=e[10],u=e[11],f=e[12],_=e[13],S=e[14],p=e[15],m=t*a-n*r,b=t*o-i*r,w=t*l-s*r,y=n*o-i*a,E=n*l-s*a,R=i*l-s*o,g=c*_-h*f,M=c*S-d*f,I=c*p-u*f,O=h*S-d*_,N=h*p-u*_,G=d*p-u*S,j=m*G-b*N+w*O+y*I-E*M+R*g;if(j===0)return this.set(0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0);let A=1/j;return e[0]=(a*G-o*N+l*O)*A,e[1]=(i*N-n*G-s*O)*A,e[2]=(_*R-S*E+p*y)*A,e[3]=(d*E-h*R-u*y)*A,e[4]=(o*I-r*G-l*M)*A,e[5]=(t*G-i*I+s*M)*A,e[6]=(S*w-f*R-p*b)*A,e[7]=(c*R-d*w+u*b)*A,e[8]=(r*N-a*I+l*g)*A,e[9]=(n*I-t*N-s*g)*A,e[10]=(f*E-_*w+p*m)*A,e[11]=(h*w-c*E-u*m)*A,e[12]=(a*M-r*O-o*g)*A,e[13]=(t*O-n*M+i*g)*A,e[14]=(_*b-f*y-S*m)*A,e[15]=(c*y-h*b+d*m)*A,this}scale(e){let t=this.elements,{x:n,y:i,z:s}=e;return t[0]*=n,t[4]*=i,t[8]*=s,t[1]*=n,t[5]*=i,t[9]*=s,t[2]*=n,t[6]*=i,t[10]*=s,t[3]*=n,t[7]*=i,t[11]*=s,this}getMaxScaleOnAxis(){let e=this.elements,t=e[0]*e[0]+e[1]*e[1]+e[2]*e[2],n=e[4]*e[4]+e[5]*e[5]+e[6]*e[6],i=e[8]*e[8]+e[9]*e[9]+e[10]*e[10];return Math.sqrt(Math.max(t,n,i))}makeTranslation(e,t,n){if(e.isVector3)this.set(1,0,0,e.x,0,1,0,e.y,0,0,1,e.z,0,0,0,1);else this.set(1,0,0,e,0,1,0,t,0,0,1,n,0,0,0,1);return this}makeRotationX(e){let t=Math.cos(e),n=Math.sin(e);return this.set(1,0,0,0,0,t,-n,0,0,n,t,0,0,0,0,1),this}makeRotationY(e){let t=Math.cos(e),n=Math.sin(e);return this.set(t,0,n,0,0,1,0,0,-n,0,t,0,0,0,0,1),this}makeRotationZ(e){let t=Math.cos(e),n=Math.sin(e);return this.set(t,-n,0,0,n,t,0,0,0,0,1,0,0,0,0,1),this}makeRotationAxis(e,t){let n=Math.cos(t),i=Math.sin(t),s=1-n,{x:r,y:a,z:o}=e,l=s*r,c=s*a;return this.set(l*r+n,l*a-i*o,l*o+i*a,0,l*a+i*o,c*a+n,c*o-i*r,0,l*o-i*a,c*o+i*r,s*o*o+n,0,0,0,0,1),this}makeScale(e,t,n){return this.set(e,0,0,0,0,t,0,0,0,0,n,0,0,0,0,1),this}makeShear(e,t,n,i,s,r){return this.set(1,n,s,0,e,1,r,0,t,i,1,0,0,0,0,1),this}compose(e,t,n){let i=this.elements,{_x:s,_y:r,_z:a,_w:o}=t,l=s+s,c=r+r,h=a+a,d=s*l,u=s*c,f=s*h,_=r*c,S=r*h,p=a*h,m=o*l,b=o*c,w=o*h,{x:y,y:E,z:R}=n;return i[0]=(1-(_+p))*y,i[1]=(u+w)*y,i[2]=(f-b)*y,i[3]=0,i[4]=(u-w)*E,i[5]=(1-(d+p))*E,i[6]=(S+m)*E,i[7]=0,i[8]=(f+b)*R,i[9]=(S-m)*R,i[10]=(1-(d+_))*R,i[11]=0,i[12]=e.x,i[13]=e.y,i[14]=e.z,i[15]=1,this}decompose(e,t,n){let i=this.elements;e.x=i[12],e.y=i[13],e.z=i[14];let s=this.determinantAffine();if(s===0)return n.set(1,1,1),t.identity(),this;let r=ls.set(i[0],i[1],i[2]).length(),a=ls.set(i[4],i[5],i[6]).length(),o=ls.set(i[8],i[9],i[10]).length();if(s<0)r=-r;Dn.copy(this);let l=1/r,c=1/a,h=1/o;return Dn.elements[0]*=l,Dn.elements[1]*=l,Dn.elements[2]*=l,Dn.elements[4]*=c,Dn.elements[5]*=c,Dn.elements[6]*=c,Dn.elements[8]*=h,Dn.elements[9]*=h,Dn.elements[10]*=h,t.setFromRotationMatrix(Dn),n.x=r,n.y=a,n.z=o,this}makePerspective(e,t,n,i,s,r,a=2000,o=!1){let l=this.elements,c=2*s/(t-e),h=2*s/(n-i),d=(t+e)/(t-e),u=(n+i)/(n-i),f,_;if(o)f=s/(r-s),_=r*s/(r-s);else if(a===2000)f=-(r+s)/(r-s),_=-2*r*s/(r-s);else if(a===2001)f=-r/(r-s),_=-r*s/(r-s);else throw Error("THREE.Matrix4.makePerspective(): Invalid coordinate system: "+a);return l[0]=c,l[4]=0,l[8]=d,l[12]=0,l[1]=0,l[5]=h,l[9]=u,l[13]=0,l[2]=0,l[6]=0,l[10]=f,l[14]=_,l[3]=0,l[7]=0,l[11]=-1,l[15]=0,this}makeOrthographic(e,t,n,i,s,r,a=2000,o=!1){let l=this.elements,c=2/(t-e),h=2/(n-i),d=-(t+e)/(t-e),u=-(n+i)/(n-i),f,_;if(o)f=1/(r-s),_=r/(r-s);else if(a===2000)f=-2/(r-s),_=-(r+s)/(r-s);else if(a===2001)f=-1/(r-s),_=-s/(r-s);else throw Error("THREE.Matrix4.makeOrthographic(): Invalid coordinate system: "+a);return l[0]=c,l[4]=0,l[8]=0,l[12]=d,l[1]=0,l[5]=h,l[9]=0,l[13]=u,l[2]=0,l[6]=0,l[10]=f,l[14]=_,l[3]=0,l[7]=0,l[11]=0,l[15]=1,this}equals(e){let t=this.elements,n=e.elements;for(let i=0;i<16;i++)if(t[i]!==n[i])return!1;return!0}fromArray(e,t=0){for(let n=0;n<16;n++)this.elements[n]=e[n+t];return this}toArray(e=[],t=0){let n=this.elements;return e[t]=n[0],e[t+1]=n[1],e[t+2]=n[2],e[t+3]=n[3],e[t+4]=n[4],e[t+5]=n[5],e[t+6]=n[6],e[t+7]=n[7],e[t+8]=n[8],e[t+9]=n[9],e[t+10]=n[10],e[t+11]=n[11],e[t+12]=n[12],e[t+13]=n[13],e[t+14]=n[14],e[t+15]=n[15],e}}var ls=new C,Dn=new Rt,Rd=new C(0,0,0),Cd=new C(1,1,1),_i=new C,Pr=new C,bn=new C,yc=new Rt,Sc=new di;class li{constructor(e=0,t=0,n=0,i=li.DEFAULT_ORDER){this.isEuler=!0,this._x=e,this._y=t,this._z=n,this._order=i}get x(){return this._x}set x(e){this._x=e,this._onChangeCallback()}get y(){return this._y}set y(e){this._y=e,this._onChangeCallback()}get z(){return this._z}set z(e){this._z=e,this._onChangeCallback()}get order(){return this._order}set order(e){this._order=e,this._onChangeCallback()}set(e,t,n,i=this._order){return this._x=e,this._y=t,this._z=n,this._order=i,this._onChangeCallback(),this}clone(){return new this.constructor(this._x,this._y,this._z,this._order)}copy(e){return this._x=e._x,this._y=e._y,this._z=e._z,this._order=e._order,this._onChangeCallback(),this}setFromRotationMatrix(e,t=this._order,n=!0){let i=e.elements,s=i[0],r=i[4],a=i[8],o=i[1],l=i[5],c=i[9],h=i[2],d=i[6],u=i[10];switch(t){case"XYZ":if(this._y=Math.asin(dt(a,-1,1)),Math.abs(a)<0.9999999)this._x=Math.atan2(-c,u),this._z=Math.atan2(-r,s);else this._x=Math.atan2(d,l),this._z=0;break;case"YXZ":if(this._x=Math.asin(-dt(c,-1,1)),Math.abs(c)<0.9999999)this._y=Math.atan2(a,u),this._z=Math.atan2(o,l);else this._y=Math.atan2(-h,s),this._z=0;break;case"ZXY":if(this._x=Math.asin(dt(d,-1,1)),Math.abs(d)<0.9999999)this._y=Math.atan2(-h,u),this._z=Math.atan2(-r,l);else this._y=0,this._z=Math.atan2(o,s);break;case"ZYX":if(this._y=Math.asin(-dt(h,-1,1)),Math.abs(h)<0.9999999)this._x=Math.atan2(d,u),this._z=Math.atan2(o,s);else this._x=0,this._z=Math.atan2(-r,l);break;case"YZX":if(this._z=Math.asin(dt(o,-1,1)),Math.abs(o)<0.9999999)this._x=Math.atan2(-c,l),this._y=Math.atan2(-h,s);else this._x=0,this._y=Math.atan2(a,u);break;case"XZY":if(this._z=Math.asin(-dt(r,-1,1)),Math.abs(r)<0.9999999)this._x=Math.atan2(d,l),this._y=Math.atan2(a,s);else this._x=Math.atan2(-c,u),this._y=0;break;default:Ye("Euler: .setFromRotationMatrix() encountered an unknown order: "+t)}if(this._order=t,n===!0)this._onChangeCallback();return this}setFromQuaternion(e,t,n){return yc.makeRotationFromQuaternion(e),this.setFromRotationMatrix(yc,t,n)}setFromVector3(e,t=this._order){return this.set(e.x,e.y,e.z,t)}reorder(e){return Sc.setFromEuler(this),this.setFromQuaternion(Sc,e)}equals(e){return e._x===this._x&&e._y===this._y&&e._z===this._z&&e._order===this._order}fromArray(e){if(this._x=e[0],this._y=e[1],this._z=e[2],e[3]!==void 0)this._order=e[3];return this._onChangeCallback(),this}toArray(e=[],t=0){return e[t]=this._x,e[t+1]=this._y,e[t+2]=this._z,e[t+3]=this._order,e}_onChange(e){return this._onChangeCallback=e,this}_onChangeCallback(){}*[Symbol.iterator](){yield this._x,yield this._y,yield this._z,yield this._order}}li.DEFAULT_ORDER="XYZ";class lr{constructor(){this.mask=1}set(e){this.mask=(1<<e|0)>>>0}enable(e){this.mask|=1<<e|0}enableAll(){this.mask=-1}toggle(e){this.mask^=1<<e|0}disable(e){this.mask&=~(1<<e|0)}disableAll(){this.mask=0}test(e){return(this.mask&e.mask)!==0}isEnabled(e){return(this.mask&(1<<e|0))!==0}}var Pd=0,Mc=new C,cs=new di,ni=new Rt,Ir=new C,Ws=new C,Id=new C,Ld=new di,bc=new C(1,0,0),wc=new C(0,1,0),Tc=new C(0,0,1),Ec={type:"added"},Nd={type:"removed"},hs={type:"childadded",child:null},Ya={type:"childremoved",child:null};class nn extends ui{constructor(){super();this.isObject3D=!0,Object.defineProperty(this,"id",{value:Pd++}),this.uuid=Yi(),this.name="",this.type="Object3D",this.parent=null,this.children=[],this.up=nn.DEFAULT_UP.clone();let e=new C,t=new li,n=new di,i=new C(1,1,1);function s(){n.setFromEuler(t,!1)}function r(){t.setFromQuaternion(n,void 0,!1)}t._onChange(s),n._onChange(r),Object.defineProperties(this,{position:{configurable:!0,enumerable:!0,value:e},rotation:{configurable:!0,enumerable:!0,value:t},quaternion:{configurable:!0,enumerable:!0,value:n},scale:{configurable:!0,enumerable:!0,value:i},modelViewMatrix:{value:new Rt},normalMatrix:{value:new st}}),this.matrix=new Rt,this.matrixWorld=new Rt,this.matrixAutoUpdate=nn.DEFAULT_MATRIX_AUTO_UPDATE,this.matrixWorldAutoUpdate=nn.DEFAULT_MATRIX_WORLD_AUTO_UPDATE,this.matrixWorldNeedsUpdate=!1,this.layers=new lr,this.visible=!0,this.castShadow=!1,this.receiveShadow=!1,this.frustumCulled=!0,this.renderOrder=0,this.animations=[],this.customDepthMaterial=void 0,this.customDistanceMaterial=void 0,this.static=!1,this.userData={},this.pivot=null}onBeforeShadow(){}onAfterShadow(){}onBeforeRender(){}onAfterRender(){}applyMatrix4(e){if(this.matrixAutoUpdate)this.updateMatrix();if(this.matrix.premultiply(e),this.matrix.decompose(this.position,this.quaternion,this.scale),this.pivot!==null)this.position.copy(this.pivot).applyMatrix4(this.matrix).sub(this.pivot)}applyQuaternion(e){return this.quaternion.premultiply(e),this}setRotationFromAxisAngle(e,t){this.quaternion.setFromAxisAngle(e,t)}setRotationFromEuler(e){this.quaternion.setFromEuler(e,!0)}setRotationFromMatrix(e){this.quaternion.setFromRotationMatrix(e)}setRotationFromQuaternion(e){this.quaternion.copy(e)}rotateOnAxis(e,t){return cs.setFromAxisAngle(e,t),this.quaternion.multiply(cs),this}rotateOnWorldAxis(e,t){return cs.setFromAxisAngle(e,t),this.quaternion.premultiply(cs),this}rotateX(e){return this.rotateOnAxis(bc,e)}rotateY(e){return this.rotateOnAxis(wc,e)}rotateZ(e){return this.rotateOnAxis(Tc,e)}translateOnAxis(e,t){return Mc.copy(e).applyQuaternion(this.quaternion),this.position.add(Mc.multiplyScalar(t)),this}translateX(e){return this.translateOnAxis(bc,e)}translateY(e){return this.translateOnAxis(wc,e)}translateZ(e){return this.translateOnAxis(Tc,e)}localToWorld(e){return this.updateWorldMatrix(!0,!1),e.applyMatrix4(this.matrixWorld)}worldToLocal(e){return this.updateWorldMatrix(!0,!1),e.applyMatrix4(ni.copy(this.matrixWorld).invert())}lookAt(e,t,n){if(e.isVector3)Ir.copy(e);else Ir.set(e,t,n);let i=this.parent;if(this.updateWorldMatrix(!0,!1),Ws.setFromMatrixPosition(this.matrixWorld),this.isCamera||this.isLight)ni.lookAt(Ws,Ir,this.up);else ni.lookAt(Ir,Ws,this.up);if(this.quaternion.setFromRotationMatrix(ni),i)ni.extractRotation(i.matrixWorld),cs.setFromRotationMatrix(ni),this.quaternion.premultiply(cs.invert())}add(e){if(arguments.length>1){for(let t=0;t<arguments.length;t++)this.add(arguments[t]);return this}if(e===this)return Ke("Object3D.add: object can't be added as a child of itself.",e),this;if(e&&e.isObject3D)e.removeFromParent(),e.parent=this,this.children.push(e),e.dispatchEvent(Ec),hs.child=e,this.dispatchEvent(hs),hs.child=null;else Ke("Object3D.add: object not an instance of THREE.Object3D.",e);return this}remove(e){if(arguments.length>1){for(let n=0;n<arguments.length;n++)this.remove(arguments[n]);return this}let t=this.children.indexOf(e);if(t!==-1)e.parent=null,this.children.splice(t,1),e.dispatchEvent(Nd),Ya.child=e,this.dispatchEvent(Ya),Ya.child=null;return this}removeFromParent(){let e=this.parent;if(e!==null)e.remove(this);return this}clear(){return this.remove(...this.children)}attach(e){if(this.updateWorldMatrix(!0,!1),ni.copy(this.matrixWorld).invert(),e.parent!==null)e.parent.updateWorldMatrix(!0,!1),ni.multiply(e.parent.matrixWorld);return e.applyMatrix4(ni),e.removeFromParent(),e.parent=this,this.children.push(e),e.updateWorldMatrix(!1,!0),e.dispatchEvent(Ec),hs.child=e,this.dispatchEvent(hs),hs.child=null,this}getObjectById(e){return this.getObjectByProperty("id",e)}getObjectByName(e){return this.getObjectByProperty("name",e)}getObjectByProperty(e,t){if(this[e]===t)return this;for(let n=0,i=this.children.length;n<i;n++){let r=this.children[n].getObjectByProperty(e,t);if(r!==void 0)return r}return}getObjectsByProperty(e,t,n=[]){if(this[e]===t)n.push(this);let i=this.children;for(let s=0,r=i.length;s<r;s++)i[s].getObjectsByProperty(e,t,n);return n}getWorldPosition(e){return this.updateWorldMatrix(!0,!1),e.setFromMatrixPosition(this.matrixWorld)}getWorldQuaternion(e){return this.updateWorldMatrix(!0,!1),this.matrixWorld.decompose(Ws,e,Id),e}getWorldScale(e){return this.updateWorldMatrix(!0,!1),this.matrixWorld.decompose(Ws,Ld,e),e}getWorldDirection(e){this.updateWorldMatrix(!0,!1);let t=this.matrixWorld.elements;return e.set(t[8],t[9],t[10]).normalize()}raycast(){}intersectsFrustum(){return!0}traverse(e){e(this);let t=this.children;for(let n=0,i=t.length;n<i;n++)t[n].traverse(e)}traverseVisible(e){if(this.visible===!1)return;e(this);let t=this.children;for(let n=0,i=t.length;n<i;n++)t[n].traverseVisible(e)}traverseAncestors(e){let t=this.parent;if(t!==null)e(t),t.traverseAncestors(e)}updateMatrix(){this.matrix.compose(this.position,this.quaternion,this.scale);let e=this.pivot;if(e!==null){let{x:t,y:n,z:i}=e,s=this.matrix.elements;s[12]+=t-s[0]*t-s[4]*n-s[8]*i,s[13]+=n-s[1]*t-s[5]*n-s[9]*i,s[14]+=i-s[2]*t-s[6]*n-s[10]*i}this.matrixWorldNeedsUpdate=!0}updateMatrixWorld(e){if(this.matrixAutoUpdate)this.updateMatrix();if(this.matrixWorldNeedsUpdate||e){if(this.matrixWorldAutoUpdate===!0)if(this.parent===null)this.matrixWorld.copy(this.matrix);else this.matrixWorld.multiplyMatrices(this.parent.matrixWorld,this.matrix);this.matrixWorldNeedsUpdate=!1,e=!0}let t=this.children;for(let n=0,i=t.length;n<i;n++)t[n].updateMatrixWorld(e)}updateWorldMatrix(e,t,n=!1){let i=this.parent;if(e===!0&&i!==null)i.updateWorldMatrix(!0,!1);if(this.matrixAutoUpdate)this.updateMatrix();if(this.matrixWorldNeedsUpdate||n){if(this.matrixWorldAutoUpdate===!0)if(this.parent===null)this.matrixWorld.copy(this.matrix);else this.matrixWorld.multiplyMatrices(this.parent.matrixWorld,this.matrix);this.matrixWorldNeedsUpdate=!1,n=!0}if(t===!0){let s=this.children;for(let r=0,a=s.length;r<a;r++)s[r].updateWorldMatrix(!1,!0,n)}}toJSON(e){let t=e===void 0||typeof e==="string",n={};if(t)e={geometries:{},materials:{},textures:{},images:{},shapes:{},skeletons:{},animations:{},nodes:{}},n.metadata={version:4.7,type:"Object",generator:"Object3D.toJSON"};let i={};if(i.uuid=this.uuid,i.type=this.type,i.name=this.name,i.castShadow=this.castShadow,i.receiveShadow=this.receiveShadow,i.visible=this.visible,i.frustumCulled=this.frustumCulled,i.renderOrder=this.renderOrder,i.static=this.static,i.matrixAutoUpdate=this.matrixAutoUpdate,Object.keys(this.userData).length>0)i.userData=this.userData;if(i.layers=this.layers.mask,i.matrix=this.matrix.toArray(),i.up=this.up.toArray(),this.pivot!==null)i.pivot=this.pivot.toArray();if(this.morphTargetDictionary!==void 0)i.morphTargetDictionary=Object.assign({},this.morphTargetDictionary);if(this.morphTargetInfluences!==void 0)i.morphTargetInfluences=this.morphTargetInfluences.slice();if(this.isInstancedMesh){if(i.type="InstancedMesh",i.count=this.count,i.instanceMatrix=this.instanceMatrix.toJSON(),this.instanceColor!==null)i.instanceColor=this.instanceColor.toJSON()}if(this.isBatchedMesh){if(i.type="BatchedMesh",i.perObjectFrustumCulled=this.perObjectFrustumCulled,i.sortObjects=this.sortObjects,i.drawRanges=this._drawRanges,i.reservedRanges=this._reservedRanges,i.geometryInfo=this._geometryInfo.map((a)=>({...a,boundingBox:a.boundingBox?a.boundingBox.toJSON():void 0,boundingSphere:a.boundingSphere?a.boundingSphere.toJSON():void 0})),i.instanceInfo=this._instanceInfo.map((a)=>({...a})),i.availableInstanceIds=this._availableInstanceIds.slice(),i.availableGeometryIds=this._availableGeometryIds.slice(),i.nextIndexStart=this._nextIndexStart,i.nextVertexStart=this._nextVertexStart,i.geometryCount=this._geometryCount,i.maxInstanceCount=this._maxInstanceCount,i.maxVertexCount=this._maxVertexCount,i.maxIndexCount=this._maxIndexCount,i.geometryInitialized=this._geometryInitialized,i.matricesTexture=this._matricesTexture.toJSON(e),i.indirectTexture=this._indirectTexture.toJSON(e),this._colorsTexture!==null)i.colorsTexture=this._colorsTexture.toJSON(e);if(this.boundingSphere!==null)i.boundingSphere=this.boundingSphere.toJSON();if(this.boundingBox!==null)i.boundingBox=this.boundingBox.toJSON()}function s(a,o){if(a[o.uuid]===void 0)a[o.uuid]=o.toJSON(e);return o.uuid}if(this.isScene){if(this.background){if(this.background.isColor)i.background=this.background.toJSON();else if(this.background.isTexture)i.background=this.background.toJSON(e).uuid}if(this.environment&&this.environment.isTexture&&this.environment.isRenderTargetTexture!==!0)i.environment=this.environment.toJSON(e).uuid}else if(this.isMesh||this.isLine||this.isPoints){i.geometry=s(e.geometries,this.geometry);let a=this.geometry.parameters;if(a!==void 0&&a.shapes!==void 0){let o=a.shapes;if(Array.isArray(o))for(let l=0,c=o.length;l<c;l++){let h=o[l];s(e.shapes,h)}else s(e.shapes,o)}}if(this.isSkinnedMesh){if(i.bindMode=this.bindMode,i.bindMatrix=this.bindMatrix.toArray(),this.skeleton!==void 0)s(e.skeletons,this.skeleton),i.skeleton=this.skeleton.uuid}if(this.material!==void 0)if(Array.isArray(this.material)){let a=[];for(let o=0,l=this.material.length;o<l;o++)a.push(s(e.materials,this.material[o]));i.material=a}else i.material=s(e.materials,this.material);if(this.children.length>0){i.children=[];for(let a=0;a<this.children.length;a++)i.children.push(this.children[a].toJSON(e).object)}if(this.animations.length>0){i.animations=[];for(let a=0;a<this.animations.length;a++){let o=this.animations[a];i.animations.push(s(e.animations,o))}}if(t){let a=r(e.geometries),o=r(e.materials),l=r(e.textures),c=r(e.images),h=r(e.shapes),d=r(e.skeletons),u=r(e.animations),f=r(e.nodes);if(a.length>0)n.geometries=a;if(o.length>0)n.materials=o;if(l.length>0)n.textures=l;if(c.length>0)n.images=c;if(h.length>0)n.shapes=h;if(d.length>0)n.skeletons=d;if(u.length>0)n.animations=u;if(f.length>0)n.nodes=f}return n.object=i,n;function r(a){let o=[];for(let l in a){let c=a[l];delete c.metadata,o.push(c)}return o}}clone(e){return new this.constructor().copy(this,e)}copy(e,t=!0){if(this.name=e.name,this.up.copy(e.up),this.position.copy(e.position),this.rotation.order=e.rotation.order,this.quaternion.copy(e.quaternion),this.scale.copy(e.scale),this.pivot=e.pivot!==null?e.pivot.clone():null,this.matrix.copy(e.matrix),this.matrixWorld.copy(e.matrixWorld),this.matrixAutoUpdate=e.matrixAutoUpdate,this.matrixWorldAutoUpdate=e.matrixWorldAutoUpdate,this.matrixWorldNeedsUpdate=e.matrixWorldNeedsUpdate,this.layers.mask=e.layers.mask,this.visible=e.visible,this.castShadow=e.castShadow,this.receiveShadow=e.receiveShadow,this.frustumCulled=e.frustumCulled,this.renderOrder=e.renderOrder,this.static=e.static,this.animations=e.animations.slice(),this.userData=JSON.parse(JSON.stringify(e.userData)),t===!0)for(let n=0;n<e.children.length;n++){let i=e.children[n];this.add(i.clone())}return this}dispose(){this.dispatchEvent({type:"dispose"})}}nn.DEFAULT_UP=new C(0,1,0);nn.DEFAULT_MATRIX_AUTO_UPDATE=!0;nn.DEFAULT_MATRIX_WORLD_AUTO_UPDATE=!0;class Jt extends nn{constructor(){super();this.isGroup=!0,this.type="Group"}}var Dd={type:"move"};class cr{constructor(){this._targetRay=null,this._grip=null,this._hand=null}getHandSpace(){if(this._hand===null)this._hand=new Jt,this._hand.matrixAutoUpdate=!1,this._hand.visible=!1,this._hand.joints={},this._hand.inputState={pinching:!1};return this._hand}getTargetRaySpace(){if(this._targetRay===null)this._targetRay=new Jt,this._targetRay.matrixAutoUpdate=!1,this._targetRay.visible=!1,this._targetRay.hasLinearVelocity=!1,this._targetRay.linearVelocity=new C,this._targetRay.hasAngularVelocity=!1,this._targetRay.angularVelocity=new C;return this._targetRay}getGripSpace(){if(this._grip===null)this._grip=new Jt,this._grip.matrixAutoUpdate=!1,this._grip.visible=!1,this._grip.hasLinearVelocity=!1,this._grip.linearVelocity=new C,this._grip.hasAngularVelocity=!1,this._grip.angularVelocity=new C,this._grip.eventsEnabled=!1;return this._grip}dispatchEvent(e){if(this._targetRay!==null)this._targetRay.dispatchEvent(e);if(this._grip!==null)this._grip.dispatchEvent(e);if(this._hand!==null)this._hand.dispatchEvent(e);return this}connect(e){if(e&&e.hand){let t=this._hand;if(t)for(let n of e.hand.values())this._getHandJoint(t,n)}return this.dispatchEvent({type:"connected",data:e}),this}disconnect(e){if(this.dispatchEvent({type:"disconnected",data:e}),this._targetRay!==null)this._targetRay.visible=!1;if(this._grip!==null)this._grip.visible=!1;if(this._hand!==null)this._hand.visible=!1;return this}update(e,t,n){let i=null,s=null,r=null,a=this._targetRay,o=this._grip,l=this._hand;if(e&&t.session.visibilityState!=="visible-blurred"){if(l&&e.hand){r=!0;for(let _ of e.hand.values()){let S=t.getJointPose(_,n),p=this._getHandJoint(l,_);if(S!==null)p.matrix.fromArray(S.transform.matrix),p.matrix.decompose(p.position,p.quaternion,p.scale),p.matrixWorldNeedsUpdate=!0,p.jointRadius=S.radius;p.visible=S!==null}let c=l.joints["index-finger-tip"],h=l.joints["thumb-tip"],d=c.position.distanceTo(h.position),u=0.02,f=0.005;if(l.inputState.pinching&&d>u+f)l.inputState.pinching=!1,this.dispatchEvent({type:"pinchend",handedness:e.handedness,target:this});else if(!l.inputState.pinching&&d<=u-f)l.inputState.pinching=!0,this.dispatchEvent({type:"pinchstart",handedness:e.handedness,target:this})}else if(o!==null&&e.gripSpace){if(s=t.getPose(e.gripSpace,n),s!==null){if(o.matrix.fromArray(s.transform.matrix),o.matrix.decompose(o.position,o.quaternion,o.scale),o.matrixWorldNeedsUpdate=!0,s.linearVelocity)o.hasLinearVelocity=!0,o.linearVelocity.copy(s.linearVelocity);else o.hasLinearVelocity=!1;if(s.angularVelocity)o.hasAngularVelocity=!0,o.angularVelocity.copy(s.angularVelocity);else o.hasAngularVelocity=!1;if(o.eventsEnabled)o.dispatchEvent({type:"gripUpdated",data:e,target:this})}}if(a!==null){if(i=t.getPose(e.targetRaySpace,n),i===null&&s!==null)i=s;if(i!==null){if(a.matrix.fromArray(i.transform.matrix),a.matrix.decompose(a.position,a.quaternion,a.scale),a.matrixWorldNeedsUpdate=!0,i.linearVelocity)a.hasLinearVelocity=!0,a.linearVelocity.copy(i.linearVelocity);else a.hasLinearVelocity=!1;if(i.angularVelocity)a.hasAngularVelocity=!0,a.angularVelocity.copy(i.angularVelocity);else a.hasAngularVelocity=!1;this.dispatchEvent(Dd)}}}if(a!==null)a.visible=i!==null;if(o!==null)o.visible=s!==null;if(l!==null)l.visible=r!==null;return this}_getHandJoint(e,t){if(e.joints[t.jointName]===void 0){let n=new Jt;n.matrixAutoUpdate=!1,n.visible=!1,e.joints[t.jointName]=n,e.add(n)}return e.joints[t.jointName]}}var Kh={aliceblue:15792383,antiquewhite:16444375,aqua:65535,aquamarine:8388564,azure:15794175,beige:16119260,bisque:16770244,black:0,blanchedalmond:16772045,blue:255,blueviolet:9055202,brown:10824234,burlywood:14596231,cadetblue:6266528,chartreuse:8388352,chocolate:13789470,coral:16744272,cornflowerblue:6591981,cornsilk:16775388,crimson:14423100,cyan:65535,darkblue:139,darkcyan:35723,darkgoldenrod:12092939,darkgray:11119017,darkgreen:25600,darkgrey:11119017,darkkhaki:12433259,darkmagenta:9109643,darkolivegreen:5597999,darkorange:16747520,darkorchid:10040012,darkred:9109504,darksalmon:15308410,darkseagreen:9419919,darkslateblue:4734347,darkslategray:3100495,darkslategrey:3100495,darkturquoise:52945,darkviolet:9699539,deeppink:16716947,deepskyblue:49151,dimgray:6908265,dimgrey:6908265,dodgerblue:2003199,firebrick:11674146,floralwhite:16775920,forestgreen:2263842,fuchsia:16711935,gainsboro:14474460,ghostwhite:16316671,gold:16766720,goldenrod:14329120,gray:8421504,green:32768,greenyellow:11403055,grey:8421504,honeydew:15794160,hotpink:16738740,indianred:13458524,indigo:4915330,ivory:16777200,khaki:15787660,lavender:15132410,lavenderblush:16773365,lawngreen:8190976,lemonchiffon:16775885,lightblue:11393254,lightcoral:15761536,lightcyan:14745599,lightgoldenrodyellow:16448210,lightgray:13882323,lightgreen:9498256,lightgrey:13882323,lightpink:16758465,lightsalmon:16752762,lightseagreen:2142890,lightskyblue:8900346,lightslategray:7833753,lightslategrey:7833753,lightsteelblue:11584734,lightyellow:16777184,lime:65280,limegreen:3329330,linen:16445670,magenta:16711935,maroon:8388608,mediumaquamarine:6737322,mediumblue:205,mediumorchid:12211667,mediumpurple:9662683,mediumseagreen:3978097,mediumslateblue:8087790,mediumspringgreen:64154,mediumturquoise:4772300,mediumvioletred:13047173,midnightblue:1644912,mintcream:16121850,mistyrose:16770273,moccasin:16770229,navajowhite:16768685,navy:128,oldlace:16643558,olive:8421376,olivedrab:7048739,orange:16753920,orangered:16729344,orchid:14315734,palegoldenrod:15657130,palegreen:10025880,paleturquoise:11529966,palevioletred:14381203,papayawhip:16773077,peachpuff:16767673,peru:13468991,pink:16761035,plum:14524637,powderblue:11591910,purple:8388736,rebeccapurple:6697881,red:16711680,rosybrown:12357519,royalblue:4286945,saddlebrown:9127187,salmon:16416882,sandybrown:16032864,seagreen:3050327,seashell:16774638,sienna:10506797,silver:12632256,skyblue:8900331,slateblue:6970061,slategray:7372944,slategrey:7372944,snow:16775930,springgreen:65407,steelblue:4620980,tan:13808780,teal:32896,thistle:14204888,tomato:16737095,turquoise:4251856,violet:15631086,wheat:16113331,white:16777215,whitesmoke:16119285,yellow:16776960,yellowgreen:10145074},xi={h:0,s:0,l:0},Lr={h:0,s:0,l:0};function Ja(e,t,n){if(n<0)n+=1;if(n>1)n-=1;if(n<0.16666666666666666)return e+(t-e)*6*n;if(n<0.5)return t;if(n<0.6666666666666666)return e+(t-e)*6*(0.6666666666666666-n);return e}class Ve{constructor(e,t,n){return this.isColor=!0,this.r=1,this.g=1,this.b=1,this.set(e,t,n)}set(e,t,n){if(t===void 0&&n===void 0){let i=e;if(i&&i.isColor)this.copy(i);else if(typeof i==="number")this.setHex(i);else if(typeof i==="string")this.setStyle(i)}else this.setRGB(e,t,n);return this}setScalar(e){return this.r=e,this.g=e,this.b=e,this}setHex(e,t="srgb"){return e=Math.floor(e),this.r=(e>>16&255)/255,this.g=(e>>8&255)/255,this.b=(e&255)/255,gt.colorSpaceToWorking(this,t),this}setRGB(e,t,n,i=gt.workingColorSpace){return this.r=e,this.g=t,this.b=n,gt.colorSpaceToWorking(this,i),this}setHSL(e,t,n,i=gt.workingColorSpace){if(e=yl(e,1),t=dt(t,0,1),n=dt(n,0,1),t===0)this.r=this.g=this.b=n;else{let s=n<=0.5?n*(1+t):n+t-n*t,r=2*n-s;this.r=Ja(r,s,e+0.3333333333333333),this.g=Ja(r,s,e),this.b=Ja(r,s,e-0.3333333333333333)}return gt.colorSpaceToWorking(this,i),this}setStyle(e,t="srgb"){function n(s){if(s===void 0)return;if(parseFloat(s)<1)Ye("Color: Alpha component of "+e+" will be ignored.")}let i;if(i=/^(\w+)\(([^\)]*)\)/.exec(e)){let s,r=i[1],a=i[2];switch(r){case"rgb":case"rgba":if(s=/^\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*(\d+(?:\.\d+)?|\.\d+)\s*)?$/.exec(a))return n(s[4]),this.setRGB(Math.min(255,parseInt(s[1],10))/255,Math.min(255,parseInt(s[2],10))/255,Math.min(255,parseInt(s[3],10))/255,t);if(s=/^\s*(\d+(?:\.\d+)?|\.\d+)\%\s*,\s*(\d+(?:\.\d+)?|\.\d+)\%\s*,\s*(\d+(?:\.\d+)?|\.\d+)\%\s*(?:,\s*(\d+(?:\.\d+)?|\.\d+)\s*)?$/.exec(a))return n(s[4]),this.setRGB(Math.min(100,parseFloat(s[1]))/100,Math.min(100,parseFloat(s[2]))/100,Math.min(100,parseFloat(s[3]))/100,t);break;case"hsl":case"hsla":if(s=/^\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*,\s*(\d+(?:\.\d+)?|\.\d+)\%\s*,\s*(\d+(?:\.\d+)?|\.\d+)\%\s*(?:,\s*(\d+(?:\.\d+)?|\.\d+)\s*)?$/.exec(a))return n(s[4]),this.setHSL(parseFloat(s[1])/360,parseFloat(s[2])/100,parseFloat(s[3])/100,t);break;default:Ye("Color: Unknown color model "+e)}}else if(i=/^\#([A-Fa-f\d]+)$/.exec(e)){let s=i[1],r=s.length;if(r===3)return this.setRGB(parseInt(s.charAt(0),16)/15,parseInt(s.charAt(1),16)/15,parseInt(s.charAt(2),16)/15,t);else if(r===6)return this.setHex(parseInt(s,16),t);else Ye("Color: Invalid hex color "+e)}else if(e&&e.length>0)return this.setColorName(e,t);return this}setColorName(e,t="srgb"){let n=Kh[e.toLowerCase()];if(n!==void 0)this.setHex(n,t);else Ye("Color: Unknown color "+e);return this}clone(){return new this.constructor(this.r,this.g,this.b)}copy(e){return this.r=e.r,this.g=e.g,this.b=e.b,this}copySRGBToLinear(e){return this.r=oi(e.r),this.g=oi(e.g),this.b=oi(e.b),this}copyLinearToSRGB(e){return this.r=ys(e.r),this.g=ys(e.g),this.b=ys(e.b),this}convertSRGBToLinear(){return this.copySRGBToLinear(this),this}convertLinearToSRGB(){return this.copyLinearToSRGB(this),this}getHex(e="srgb"){return gt.workingToColorSpace(dn.copy(this),e),Math.round(dt(dn.r*255,0,255))*65536+Math.round(dt(dn.g*255,0,255))*256+Math.round(dt(dn.b*255,0,255))}getHexString(e="srgb"){return("000000"+this.getHex(e).toString(16)).slice(-6)}getHSL(e,t=gt.workingColorSpace){gt.workingToColorSpace(dn.copy(this),t);let{r:n,g:i,b:s}=dn,r=Math.max(n,i,s),a=Math.min(n,i,s),o,l,c=(a+r)/2;if(a===r)o=0,l=0;else{let h=r-a;switch(l=c<=0.5?h/(r+a):h/(2-r-a),r){case n:o=(i-s)/h+(i<s?6:0);break;case i:o=(s-n)/h+2;break;case s:o=(n-i)/h+4;break}o/=6}return e.h=o,e.s=l,e.l=c,e}getRGB(e,t=gt.workingColorSpace){return gt.workingToColorSpace(dn.copy(this),t),e.r=dn.r,e.g=dn.g,e.b=dn.b,e}getStyle(e="srgb"){gt.workingToColorSpace(dn.copy(this),e);let{r:t,g:n,b:i}=dn;if(e!=="srgb")return`color(${e} ${t.toFixed(3)} ${n.toFixed(3)} ${i.toFixed(3)})`;return`rgb(${Math.round(t*255)},${Math.round(n*255)},${Math.round(i*255)})`}offsetHSL(e,t,n){return this.getHSL(xi),this.setHSL(xi.h+e,xi.s+t,xi.l+n)}add(e){return this.r+=e.r,this.g+=e.g,this.b+=e.b,this}addColors(e,t){return this.r=e.r+t.r,this.g=e.g+t.g,this.b=e.b+t.b,this}addScalar(e){return this.r+=e,this.g+=e,this.b+=e,this}sub(e){return this.r=Math.max(0,this.r-e.r),this.g=Math.max(0,this.g-e.g),this.b=Math.max(0,this.b-e.b),this}multiply(e){return this.r*=e.r,this.g*=e.g,this.b*=e.b,this}multiplyScalar(e){return this.r*=e,this.g*=e,this.b*=e,this}lerp(e,t){return this.r+=(e.r-this.r)*t,this.g+=(e.g-this.g)*t,this.b+=(e.b-this.b)*t,this}lerpColors(e,t,n){return this.r=e.r+(t.r-e.r)*n,this.g=e.g+(t.g-e.g)*n,this.b=e.b+(t.b-e.b)*n,this}lerpHSL(e,t){this.getHSL(xi),e.getHSL(Lr);let n=Js(xi.h,Lr.h,t),i=Js(xi.s,Lr.s,t),s=Js(xi.l,Lr.l,t);return this.setHSL(n,i,s),this}setFromVector3(e){return this.r=e.x,this.g=e.y,this.b=e.z,this}applyMatrix3(e){let t=this.r,n=this.g,i=this.b,s=e.elements;return this.r=s[0]*t+s[3]*n+s[6]*i,this.g=s[1]*t+s[4]*n+s[7]*i,this.b=s[2]*t+s[5]*n+s[8]*i,this}equals(e){return e.r===this.r&&e.g===this.g&&e.b===this.b}fromArray(e,t=0){return this.r=e[t],this.g=e[t+1],this.b=e[t+2],this}toArray(e=[],t=0){return e[t]=this.r,e[t+1]=this.g,e[t+2]=this.b,e}fromBufferAttribute(e,t){return this.r=e.getX(t),this.g=e.getY(t),this.b=e.getZ(t),this}toJSON(){return this.getHex()}*[Symbol.iterator](){yield this.r,yield this.g,yield this.b}}var dn=new Ve;Ve.NAMES=Kh;class fa extends nn{constructor(){super();if(this.isScene=!0,this.type="Scene",this.background=null,this.environment=null,this.fog=null,this.backgroundBlurriness=0,this.backgroundIntensity=1,this.backgroundRotation=new li,this.environmentIntensity=1,this.environmentRotation=new li,this.overrideMaterial=null,typeof __THREE_DEVTOOLS__<"u")__THREE_DEVTOOLS__.dispatchEvent(new CustomEvent("observe",{detail:this}))}copy(e,t){return super.copy(e,t),this.background=e.background!==null?e.background.clone():null,this.environment=e.environment!==null?e.environment.clone():null,this.fog=e.fog!==null?e.fog.clone():null,this.backgroundBlurriness=e.backgroundBlurriness,this.backgroundIntensity=e.backgroundIntensity,this.backgroundRotation.copy(e.backgroundRotation),this.environmentIntensity=e.environmentIntensity,this.environmentRotation.copy(e.environmentRotation),this.overrideMaterial=e.overrideMaterial!==null?e.overrideMaterial.clone():null,this.matrixAutoUpdate=e.matrixAutoUpdate,this}toJSON(e){let t=super.toJSON(e);if(this.fog!==null)t.object.fog=this.fog.toJSON();return t.object.backgroundBlurriness=this.backgroundBlurriness,t.object.backgroundIntensity=this.backgroundIntensity,t.object.backgroundRotation=this.backgroundRotation.toArray(),t.object.environmentIntensity=this.environmentIntensity,t.object.environmentRotation=this.environmentRotation.toArray(),t}}var Un=new C,ii=new C,$a=new C,si=new C,us=new C,ds=new C,Ac=new C,Ka=new C,Qa=new C,ja=new C,eo=new zt,to=new zt,no=new zt;class En{constructor(e=new C,t=new C,n=new C){this.a=e,this.b=t,this.c=n}static getNormal(e,t,n,i){i.subVectors(n,t),Un.subVectors(e,t),i.cross(Un);let s=i.lengthSq();if(s>0)return i.multiplyScalar(1/Math.sqrt(s));return i.set(0,0,0)}static getBarycoord(e,t,n,i,s){Un.subVectors(i,t),ii.subVectors(n,t),$a.subVectors(e,t);let r=Un.dot(Un),a=Un.dot(ii),o=Un.dot($a),l=ii.dot(ii),c=ii.dot($a),h=r*l-a*a;if(h===0)return s.set(0,0,0),null;let d=1/h,u=(l*o-a*c)*d,f=(r*c-a*o)*d;return s.set(1-u-f,f,u)}static containsPoint(e,t,n,i){if(this.getBarycoord(e,t,n,i,si)===null)return!1;return si.x>=0&&si.y>=0&&si.x+si.y<=1}static getInterpolation(e,t,n,i,s,r,a,o){if(this.getBarycoord(e,t,n,i,si)===null){if(o.x=0,o.y=0,"z"in o)o.z=0;if("w"in o)o.w=0;return null}return o.setScalar(0),o.addScaledVector(s,si.x),o.addScaledVector(r,si.y),o.addScaledVector(a,si.z),o}static getInterpolatedAttribute(e,t,n,i,s,r){return eo.setScalar(0),to.setScalar(0),no.setScalar(0),eo.fromBufferAttribute(e,t),to.fromBufferAttribute(e,n),no.fromBufferAttribute(e,i),r.setScalar(0),r.addScaledVector(eo,s.x),r.addScaledVector(to,s.y),r.addScaledVector(no,s.z),r}static isFrontFacing(e,t,n,i){return Un.subVectors(n,t),ii.subVectors(e,t),Un.cross(ii).dot(i)<0}set(e,t,n){return this.a.copy(e),this.b.copy(t),this.c.copy(n),this}setFromPointsAndIndices(e,t,n,i){return this.a.copy(e[t]),this.b.copy(e[n]),this.c.copy(e[i]),this}setFromAttributeAndIndices(e,t,n,i){return this.a.fromBufferAttribute(e,t),this.b.fromBufferAttribute(e,n),this.c.fromBufferAttribute(e,i),this}clone(){return new this.constructor().copy(this)}copy(e){return this.a.copy(e.a),this.b.copy(e.b),this.c.copy(e.c),this}getArea(){return Un.subVectors(this.c,this.b),ii.subVectors(this.a,this.b),Un.cross(ii).length()*0.5}getMidpoint(e){return e.addVectors(this.a,this.b).add(this.c).multiplyScalar(0.3333333333333333)}getNormal(e){return En.getNormal(this.a,this.b,this.c,e)}getPlane(e){return e.setFromCoplanarPoints(this.a,this.b,this.c)}getBarycoord(e,t){return En.getBarycoord(e,this.a,this.b,this.c,t)}getInterpolation(e,t,n,i,s){return En.getInterpolation(e,this.a,this.b,this.c,t,n,i,s)}containsPoint(e){return En.containsPoint(e,this.a,this.b,this.c)}isFrontFacing(e){return En.isFrontFacing(this.a,this.b,this.c,e)}intersectsBox(e){return e.intersectsTriangle(this)}closestPointToPoint(e,t){let n=this.a,i=this.b,s=this.c,r,a;us.subVectors(i,n),ds.subVectors(s,n),Ka.subVectors(e,n);let o=us.dot(Ka),l=ds.dot(Ka);if(o<=0&&l<=0)return t.copy(n);Qa.subVectors(e,i);let c=us.dot(Qa),h=ds.dot(Qa);if(c>=0&&h<=c)return t.copy(i);let d=o*h-c*l;if(d<=0&&o>=0&&c<=0&&o-c>0)return r=o/(o-c),t.copy(n).addScaledVector(us,r);ja.subVectors(e,s);let u=us.dot(ja),f=ds.dot(ja);if(f>=0&&u<=f)return t.copy(s);let _=u*l-o*f;if(_<=0&&l>=0&&f<=0)return a=l/(l-f),t.copy(n).addScaledVector(ds,a);let S=c*f-u*h;if(S<=0&&h-c>=0&&u-f>=0)return Ac.subVectors(s,i),a=(h-c)/(h-c+(u-f)),t.copy(i).addScaledVector(Ac,a);let p=1/(S+_+d);return r=_*p,a=d*p,t.copy(n).addScaledVector(us,r).addScaledVector(ds,a)}equals(e){return e.a.equals(this.a)&&e.b.equals(this.b)&&e.c.equals(this.c)}}class Ji{constructor(e=new C(1/0,1/0,1/0),t=new C(-1/0,-1/0,-1/0)){this.isBox3=!0,this.min=e,this.max=t}set(e,t){return this.min.copy(e),this.max.copy(t),this}setFromArray(e){this.makeEmpty();for(let t=0,n=e.length;t<n;t+=3)this.expandByPoint(Fn.fromArray(e,t));return this}setFromBufferAttribute(e){this.makeEmpty();for(let t=0,n=e.count;t<n;t++)this.expandByPoint(Fn.fromBufferAttribute(e,t));return this}setFromPoints(e){this.makeEmpty();for(let t=0,n=e.length;t<n;t++)this.expandByPoint(e[t]);return this}setFromCenterAndSize(e,t){let n=Fn.copy(t).multiplyScalar(0.5);return this.min.copy(e).sub(n),this.max.copy(e).add(n),this}setFromObject(e,t=!1){return this.makeEmpty(),this.expandByObject(e,t)}clone(){return new this.constructor().copy(this)}copy(e){return this.min.copy(e.min),this.max.copy(e.max),this}makeEmpty(){return this.min.x=this.min.y=this.min.z=1/0,this.max.x=this.max.y=this.max.z=-1/0,this}isEmpty(){return this.max.x<this.min.x||this.max.y<this.min.y||this.max.z<this.min.z}getCenter(e){return this.isEmpty()?e.set(0,0,0):e.addVectors(this.min,this.max).multiplyScalar(0.5)}getSize(e){return this.isEmpty()?e.set(0,0,0):e.subVectors(this.max,this.min)}expandByPoint(e){return this.min.min(e),this.max.max(e),this}expandByVector(e){return this.min.sub(e),this.max.add(e),this}expandByScalar(e){return this.min.addScalar(-e),this.max.addScalar(e),this}expandByObject(e,t=!1){e.updateWorldMatrix(!1,!1);let n=e.geometry;if(n!==void 0){let s=n.getAttribute("position");if(t===!0&&s!==void 0&&e.isInstancedMesh!==!0&&e.isBatchedMesh!==!0)for(let r=0,a=s.count;r<a;r++){if(e.isMesh===!0)e.getVertexPosition(r,Fn);else Fn.fromBufferAttribute(s,r);Fn.applyMatrix4(e.matrixWorld),this.expandByPoint(Fn)}else{if(e.boundingBox!==void 0){if(e.boundingBox===null)e.computeBoundingBox();Nr.copy(e.boundingBox)}else{if(n.boundingBox===null)n.computeBoundingBox();Nr.copy(n.boundingBox)}Nr.applyMatrix4(e.matrixWorld),this.union(Nr)}}let i=e.children;for(let s=0,r=i.length;s<r;s++)this.expandByObject(i[s],t);return this}containsPoint(e){return e.x>=this.min.x&&e.x<=this.max.x&&e.y>=this.min.y&&e.y<=this.max.y&&e.z>=this.min.z&&e.z<=this.max.z}containsBox(e){return this.min.x<=e.min.x&&e.max.x<=this.max.x&&this.min.y<=e.min.y&&e.max.y<=this.max.y&&this.min.z<=e.min.z&&e.max.z<=this.max.z}getParameter(e,t){return t.set((e.x-this.min.x)/(this.max.x-this.min.x),(e.y-this.min.y)/(this.max.y-this.min.y),(e.z-this.min.z)/(this.max.z-this.min.z))}intersectsBox(e){return e.max.x>=this.min.x&&e.min.x<=this.max.x&&e.max.y>=this.min.y&&e.min.y<=this.max.y&&e.max.z>=this.min.z&&e.min.z<=this.max.z}intersectsSphere(e){return this.clampPoint(e.center,Fn),Fn.distanceToSquared(e.center)<=e.radius*e.radius}intersectsPlane(e){let t,n;if(e.normal.x>0)t=e.normal.x*this.min.x,n=e.normal.x*this.max.x;else t=e.normal.x*this.max.x,n=e.normal.x*this.min.x;if(e.normal.y>0)t+=e.normal.y*this.min.y,n+=e.normal.y*this.max.y;else t+=e.normal.y*this.max.y,n+=e.normal.y*this.min.y;if(e.normal.z>0)t+=e.normal.z*this.min.z,n+=e.normal.z*this.max.z;else t+=e.normal.z*this.max.z,n+=e.normal.z*this.min.z;return t<=-e.constant&&n>=-e.constant}intersectsTriangle(e){if(this.isEmpty())return!1;this.getCenter(Vs),Dr.subVectors(this.max,Vs),fs.subVectors(e.a,Vs),ps.subVectors(e.b,Vs),ms.subVectors(e.c,Vs),vi.subVectors(ps,fs),yi.subVectors(ms,ps),Fi.subVectors(fs,ms);let t=[0,-vi.z,vi.y,0,-yi.z,yi.y,0,-Fi.z,Fi.y,vi.z,0,-vi.x,yi.z,0,-yi.x,Fi.z,0,-Fi.x,-vi.y,vi.x,0,-yi.y,yi.x,0,-Fi.y,Fi.x,0];if(!io(t,fs,ps,ms,Dr))return!1;if(t=[1,0,0,0,1,0,0,0,1],!io(t,fs,ps,ms,Dr))return!1;return Ur.crossVectors(vi,yi),t=[Ur.x,Ur.y,Ur.z],io(t,fs,ps,ms,Dr)}clampPoint(e,t){return t.copy(e).clamp(this.min,this.max)}distanceToPoint(e){return this.clampPoint(e,Fn).distanceTo(e)}getBoundingSphere(e){if(this.isEmpty())e.makeEmpty();else this.getCenter(e.center),e.radius=this.getSize(Fn).length()*0.5;return e}intersect(e){if(this.min.max(e.min),this.max.min(e.max),this.isEmpty())this.makeEmpty();return this}union(e){return this.min.min(e.min),this.max.max(e.max),this}applyMatrix4(e){if(this.isEmpty())return this;return ri[0].set(this.min.x,this.min.y,this.min.z).applyMatrix4(e),ri[1].set(this.min.x,this.min.y,this.max.z).applyMatrix4(e),ri[2].set(this.min.x,this.max.y,this.min.z).applyMatrix4(e),ri[3].set(this.min.x,this.max.y,this.max.z).applyMatrix4(e),ri[4].set(this.max.x,this.min.y,this.min.z).applyMatrix4(e),ri[5].set(this.max.x,this.min.y,this.max.z).applyMatrix4(e),ri[6].set(this.max.x,this.max.y,this.min.z).applyMatrix4(e),ri[7].set(this.max.x,this.max.y,this.max.z).applyMatrix4(e),this.setFromPoints(ri),this}translate(e){return this.min.add(e),this.max.add(e),this}equals(e){return e.min.equals(this.min)&&e.max.equals(this.max)}toJSON(){return{min:this.min.toArray(),max:this.max.toArray()}}fromJSON(e){return this.min.fromArray(e.min),this.max.fromArray(e.max),this}}var ri=[new C,new C,new C,new C,new C,new C,new C,new C],Fn=new C,Nr=new Ji,fs=new C,ps=new C,ms=new C,vi=new C,yi=new C,Fi=new C,Vs=new C,Dr=new C,Ur=new C,Oi=new C;function io(e,t,n,i,s){for(let r=0,a=e.length-3;r<=a;r+=3){Oi.fromArray(e,r);let o=s.x*Math.abs(Oi.x)+s.y*Math.abs(Oi.y)+s.z*Math.abs(Oi.z),l=t.dot(Oi),c=n.dot(Oi),h=i.dot(Oi);if(Math.max(-Math.max(l,c,h),Math.min(l,c,h))>o)return!1}return!0}var Yt=new C,Fr=new ye,Ud=0;class sn extends ui{constructor(e,t,n=!1){super();if(Array.isArray(e))throw TypeError("THREE.BufferAttribute: array should be a Typed Array.");this.isBufferAttribute=!0,Object.defineProperty(this,"id",{value:Ud++}),this.name="",this.array=e,this.itemSize=t,this.count=e!==void 0?e.length/t:0,this.normalized=n,this.usage=35044,this.updateRanges=[],this.gpuType=1015,this.version=0,this._normalizationScale=e!==void 0?Ml(e):void 0}onUploadCallback(){}set needsUpdate(e){if(e===!0)this.version++}setUsage(e){return this.usage=e,this}addUpdateRange(e,t){this.updateRanges.push({start:e,count:t})}clearUpdateRanges(){this.updateRanges.length=0}copy(e){return this.name=e.name,this.array=new e.array.constructor(e.array),this.itemSize=e.itemSize,this.count=e.count,this.normalized=e.normalized,this.usage=e.usage,this.gpuType=e.gpuType,this._normalizationScale=e._normalizationScale,this}copyAt(e,t,n){e*=this.itemSize,n*=t.itemSize;for(let i=0,s=this.itemSize;i<s;i++)this.array[e+i]=t.array[n+i];return this}copyArray(e){return this.array.set(e),this}applyMatrix3(e){if(this.itemSize===2)for(let t=0,n=this.count;t<n;t++)Fr.fromBufferAttribute(this,t),Fr.applyMatrix3(e),this.setXY(t,Fr.x,Fr.y);else if(this.itemSize===3)for(let t=0,n=this.count;t<n;t++)Yt.fromBufferAttribute(this,t),Yt.applyMatrix3(e),this.setXYZ(t,Yt.x,Yt.y,Yt.z);return this}applyMatrix4(e){for(let t=0,n=this.count;t<n;t++)Yt.fromBufferAttribute(this,t),Yt.applyMatrix4(e),this.setXYZ(t,Yt.x,Yt.y,Yt.z);return this}applyNormalMatrix(e){for(let t=0,n=this.count;t<n;t++)Yt.fromBufferAttribute(this,t),Yt.applyNormalMatrix(e),this.setXYZ(t,Yt.x,Yt.y,Yt.z);return this}transformDirection(e){for(let t=0,n=this.count;t<n;t++)Yt.fromBufferAttribute(this,t),Yt.transformDirection(e),this.setXYZ(t,Yt.x,Yt.y,Yt.z);return this}set(e,t=0){return this.array.set(e,t),this}getComponent(e,t){let n=this.array[e*this.itemSize+t];if(this.normalized)n=this._denormalize(n);return n}setComponent(e,t,n){if(this.normalized)n=this._normalize(n);return this.array[e*this.itemSize+t]=n,this}getX(e){let t=this.array[e*this.itemSize];if(this.normalized)t=this._denormalize(t);return t}setX(e,t){if(this.normalized)t=this._normalize(t);return this.array[e*this.itemSize]=t,this}getY(e){let t=this.array[e*this.itemSize+1];if(this.normalized)t=this._denormalize(t);return t}setY(e,t){if(this.normalized)t=this._normalize(t);return this.array[e*this.itemSize+1]=t,this}getZ(e){let t=this.array[e*this.itemSize+2];if(this.normalized)t=this._denormalize(t);return t}setZ(e,t){if(this.normalized)t=this._normalize(t);return this.array[e*this.itemSize+2]=t,this}getW(e){let t=this.array[e*this.itemSize+3];if(this.normalized)t=this._denormalize(t);return t}setW(e,t){if(this.normalized)t=this._normalize(t);return this.array[e*this.itemSize+3]=t,this}setXY(e,t,n){if(e*=this.itemSize,this.normalized)t=this._normalize(t),n=this._normalize(n);return this.array[e+0]=t,this.array[e+1]=n,this}setXYZ(e,t,n,i){if(e*=this.itemSize,this.normalized)t=this._normalize(t),n=this._normalize(n),i=this._normalize(i);return this.array[e+0]=t,this.array[e+1]=n,this.array[e+2]=i,this}setXYZW(e,t,n,i,s){if(e*=this.itemSize,this.normalized)t=this._normalize(t),n=this._normalize(n),i=this._normalize(i),s=this._normalize(s);return this.array[e+0]=t,this.array[e+1]=n,this.array[e+2]=i,this.array[e+3]=s,this}onUpload(e){return this.onUploadCallback=e,this}clone(){return new this.constructor(this.array,this.itemSize).copy(this)}toJSON(){let e={itemSize:this.itemSize,type:this.array.constructor.name,array:Array.from(this.array),normalized:this.normalized};return e.name=this.name,e.usage=this.usage,e.gpuType=this.gpuType,e}dispose(){this.dispatchEvent({type:"dispose"})}_denormalize(e){let t=this._normalizationScale;return t!==void 0?Math.max(e/t,-1):Jh(e,this.array)}_normalize(e){let t=this._normalizationScale;return t!==void 0?Math.round(e*t):$h(e,this.array)}}class pa extends sn{constructor(e,t,n){super(new Uint16Array(e),t,n)}}class ma extends sn{constructor(e,t,n){super(new Uint32Array(e),t,n)}}class Lt extends sn{constructor(e,t,n){super(new Float32Array(e),t,n)}}var Fd=new Ji,Xs=new C,so=new C;class Rs{constructor(e=new C,t=-1){this.isSphere=!0,this.center=e,this.radius=t}set(e,t){return this.center.copy(e),this.radius=t,this}setFromPoints(e,t){let n=this.center;if(t!==void 0)n.copy(t);else Fd.setFromPoints(e).getCenter(n);let i=0;for(let s=0,r=e.length;s<r;s++)i=Math.max(i,n.distanceToSquared(e[s]));return this.radius=Math.sqrt(i),this}copy(e){return this.center.copy(e.center),this.radius=e.radius,this}isEmpty(){return this.radius<0}makeEmpty(){return this.center.set(0,0,0),this.radius=-1,this}containsPoint(e){return e.distanceToSquared(this.center)<=this.radius*this.radius}distanceToPoint(e){return e.distanceTo(this.center)-this.radius}intersectsSphere(e){let t=this.radius+e.radius;return e.center.distanceToSquared(this.center)<=t*t}intersectsBox(e){return e.intersectsSphere(this)}intersectsPlane(e){return Math.abs(e.distanceToPoint(this.center))<=this.radius}clampPoint(e,t){let n=this.center.distanceToSquared(e);if(t.copy(e),n>this.radius*this.radius)t.sub(this.center).normalize(),t.multiplyScalar(this.radius).add(this.center);return t}getBoundingBox(e){if(this.isEmpty())return e.makeEmpty(),e;return e.set(this.center,this.center),e.expandByScalar(this.radius),e}applyMatrix4(e){return this.center.applyMatrix4(e),this.radius=this.radius*e.getMaxScaleOnAxis(),this}translate(e){return this.center.add(e),this}expandByPoint(e){if(this.isEmpty())return this.center.copy(e),this.radius=0,this;Xs.subVectors(e,this.center);let t=Xs.lengthSq();if(t>this.radius*this.radius){let n=Math.sqrt(t),i=(n-this.radius)*0.5;this.center.addScaledVector(Xs,i/n),this.radius+=i}return this}union(e){if(e.isEmpty())return this;if(this.isEmpty())return this.copy(e),this;if(this.center.equals(e.center)===!0)this.radius=Math.max(this.radius,e.radius);else so.subVectors(e.center,this.center).setLength(e.radius),this.expandByPoint(Xs.copy(e.center).add(so)),this.expandByPoint(Xs.copy(e.center).sub(so));return this}equals(e){return e.center.equals(this.center)&&e.radius===this.radius}clone(){return new this.constructor().copy(this)}toJSON(){return{radius:this.radius,center:this.center.toArray()}}fromJSON(e){return this.radius=e.radius,this.center.fromArray(e.center),this}}var Od=0,Tn=new Rt,ro=new nn,gs=new C,wn=new Ji,qs=new Ji,tn=new C;class rn extends ui{constructor(){super();this.isBufferGeometry=!0,Object.defineProperty(this,"id",{value:Od++}),this.uuid=Yi(),this.name="",this.type="BufferGeometry",this.index=null,this.indirect=null,this.indirectOffset=0,this.attributes={},this.morphAttributes={},this.morphTargetsRelative=!1,this.groups=[],this.boundingBox=null,this.boundingSphere=null,this.drawRange={start:0,count:1/0},this.userData={},this._transformed=!1}getIndex(){return this.index}setIndex(e){if(Array.isArray(e))this.index=new((ld(e))?ma:pa)(e,1);else this.index=e;return this}setIndirect(e,t=0){return this.indirect=e,this.indirectOffset=t,this}getIndirect(){return this.indirect}getAttribute(e){return this.attributes[e]}setAttribute(e,t){return this.attributes[e]=t,this}deleteAttribute(e){return delete this.attributes[e],this}hasAttribute(e){return this.attributes[e]!==void 0}addGroup(e,t,n=0){this.groups.push({start:e,count:t,materialIndex:n})}clearGroups(){this.groups=[]}setDrawRange(e,t){this.drawRange.start=e,this.drawRange.count=t}applyMatrix4(e){let t=this.attributes.position;if(t!==void 0)t.applyMatrix4(e),t.needsUpdate=!0;let n=this.attributes.normal;if(n!==void 0){let s=new st().getNormalMatrix(e);n.applyNormalMatrix(s),n.needsUpdate=!0}let i=this.attributes.tangent;if(i!==void 0)i.transformDirection(e),i.needsUpdate=!0;if(this.boundingBox!==null)this.computeBoundingBox();if(this.boundingSphere!==null)this.computeBoundingSphere();return this._transformed=!0,this}applyQuaternion(e){return Tn.makeRotationFromQuaternion(e),this.applyMatrix4(Tn),this}rotateX(e){return Tn.makeRotationX(e),this.applyMatrix4(Tn),this}rotateY(e){return Tn.makeRotationY(e),this.applyMatrix4(Tn),this}rotateZ(e){return Tn.makeRotationZ(e),this.applyMatrix4(Tn),this}translate(e,t,n){return Tn.makeTranslation(e,t,n),this.applyMatrix4(Tn),this}scale(e,t,n){return Tn.makeScale(e,t,n),this.applyMatrix4(Tn),this}lookAt(e){return ro.lookAt(e),ro.updateMatrix(),this.applyMatrix4(ro.matrix),this}center(){return this.computeBoundingBox(),this.boundingBox.getCenter(gs).negate(),this.translate(gs.x,gs.y,gs.z),this}setFromPoints(e){let t=this.getAttribute("position");if(t===void 0){let n=[];for(let i=0,s=e.length;i<s;i++){let r=e[i];n.push(r.x,r.y,r.z||0)}this.setAttribute("position",new Lt(n,3))}else{let n=Math.min(e.length,t.count);for(let i=0;i<n;i++){let s=e[i];t.setXYZ(i,s.x,s.y,s.z||0)}if(e.length>t.count)Ye("BufferGeometry: Buffer size too small for points data. Use .dispose() and create a new geometry.");t.needsUpdate=!0}return this}computeBoundingBox(){if(this.boundingBox===null)this.boundingBox=new Ji;let e=this.attributes.position,t=this.morphAttributes.position;if(e&&e.isGLBufferAttribute){Ke("BufferGeometry.computeBoundingBox(): GLBufferAttribute requires a manual bounding box.",this),this.boundingBox.set(new C(-1/0,-1/0,-1/0),new C(1/0,1/0,1/0));return}if(e!==void 0){if(this.boundingBox.setFromBufferAttribute(e),t)for(let n=0,i=t.length;n<i;n++){let s=t[n];if(wn.setFromBufferAttribute(s),this.morphTargetsRelative)tn.addVectors(this.boundingBox.min,wn.min),this.boundingBox.expandByPoint(tn),tn.addVectors(this.boundingBox.max,wn.max),this.boundingBox.expandByPoint(tn);else this.boundingBox.expandByPoint(wn.min),this.boundingBox.expandByPoint(wn.max)}}else this.boundingBox.makeEmpty();if(isNaN(this.boundingBox.min.x)||isNaN(this.boundingBox.min.y)||isNaN(this.boundingBox.min.z))Ke('BufferGeometry.computeBoundingBox(): Computed min/max have NaN values. The "position" attribute is likely to have NaN values.',this)}computeBoundingSphere(){if(this.boundingSphere===null)this.boundingSphere=new Rs;let e=this.attributes.position,t=this.morphAttributes.position;if(e&&e.isGLBufferAttribute){Ke("BufferGeometry.computeBoundingSphere(): GLBufferAttribute requires a manual bounding sphere.",this),this.boundingSphere.set(new C,1/0);return}if(e){let n=this.boundingSphere.center;if(wn.setFromBufferAttribute(e),t)for(let s=0,r=t.length;s<r;s++){let a=t[s];if(qs.setFromBufferAttribute(a),this.morphTargetsRelative)tn.addVectors(wn.min,qs.min),wn.expandByPoint(tn),tn.addVectors(wn.max,qs.max),wn.expandByPoint(tn);else wn.expandByPoint(qs.min),wn.expandByPoint(qs.max)}wn.getCenter(n);let i=0;for(let s=0,r=e.count;s<r;s++)tn.fromBufferAttribute(e,s),i=Math.max(i,n.distanceToSquared(tn));if(t)for(let s=0,r=t.length;s<r;s++){let a=t[s],o=this.morphTargetsRelative;for(let l=0,c=a.count;l<c;l++){if(tn.fromBufferAttribute(a,l),o)gs.fromBufferAttribute(e,l),tn.add(gs);i=Math.max(i,n.distanceToSquared(tn))}}if(this.boundingSphere.radius=Math.sqrt(i),isNaN(this.boundingSphere.radius))Ke('BufferGeometry.computeBoundingSphere(): Computed radius is NaN. The "position" attribute is likely to have NaN values.',this)}}computeTangents(){let e=this.index,t=this.attributes;if(e===null||t.position===void 0||t.normal===void 0||t.uv===void 0){Ke("BufferGeometry: .computeTangents() failed. Missing required attributes (index, position, normal or uv)");return}let{position:n,normal:i,uv:s}=t,r=this.getAttribute("tangent");if(r===void 0||r.count!==n.count)r=new sn(new Float32Array(4*n.count),4),this.setAttribute("tangent",r);let a=[],o=[],l=new Uint8Array(n.count);for(let M=0;M<n.count;M++)a[M]=new C,o[M]=new C;let c=new C,h=new C,d=new C,u=new ye,f=new ye,_=new ye,S=new C,p=new C;function m(M,I,O){l[M]=l[I]=l[O]=1,c.fromBufferAttribute(n,M),h.fromBufferAttribute(n,I),d.fromBufferAttribute(n,O),u.fromBufferAttribute(s,M),f.fromBufferAttribute(s,I),_.fromBufferAttribute(s,O),h.sub(c),d.sub(c),f.sub(u),_.sub(u);let N=1/(f.x*_.y-_.x*f.y);if(!isFinite(N))return;S.copy(h).multiplyScalar(_.y).addScaledVector(d,-f.y).multiplyScalar(N),p.copy(d).multiplyScalar(f.x).addScaledVector(h,-_.x).multiplyScalar(N),a[M].add(S),a[I].add(S),a[O].add(S),o[M].add(p),o[I].add(p),o[O].add(p)}let b=this.groups;if(b.length===0)b=[{start:0,count:e.count}];for(let M=0,I=b.length;M<I;++M){let O=b[M],{start:N,count:G}=O;for(let j=N,A=N+G;j<A;j+=3)m(e.getX(j+0),e.getX(j+1),e.getX(j+2))}let w=new C,y=new C,E=new C,R=new C;function g(M){E.fromBufferAttribute(i,M),R.copy(E);let I=a[M];w.copy(I),w.sub(E.multiplyScalar(E.dot(I))).normalize(),y.crossVectors(R,I);let N=y.dot(o[M])<0?-1:1;r.setXYZW(M,w.x,w.y,w.z,N)}for(let M=0,I=n.count;M<I;++M)if(l[M])g(M);this._transformed=!0}computeVertexNormals(){let e=this.index,t=this.getAttribute("position");if(t!==void 0){let n=this.getAttribute("normal");if(n===void 0||n.count!==t.count)n=new sn(new Float32Array(t.count*3),3),this.setAttribute("normal",n);else for(let d=0,u=n.count;d<u;d++)n.setXYZ(d,0,0,0);let i=new C,s=new C,r=new C,a=new C,o=new C,l=new C,c=new C,h=new C;if(e)for(let d=0,u=e.count;d<u;d+=3){let f=e.getX(d+0),_=e.getX(d+1),S=e.getX(d+2);i.fromBufferAttribute(t,f),s.fromBufferAttribute(t,_),r.fromBufferAttribute(t,S),c.subVectors(r,s),h.subVectors(i,s),c.cross(h),a.fromBufferAttribute(n,f),o.fromBufferAttribute(n,_),l.fromBufferAttribute(n,S),a.add(c),o.add(c),l.add(c),n.setXYZ(f,a.x,a.y,a.z),n.setXYZ(_,o.x,o.y,o.z),n.setXYZ(S,l.x,l.y,l.z)}else for(let d=0,u=t.count;d<u;d+=3)i.fromBufferAttribute(t,d+0),s.fromBufferAttribute(t,d+1),r.fromBufferAttribute(t,d+2),c.subVectors(r,s),h.subVectors(i,s),c.cross(h),n.setXYZ(d+0,c.x,c.y,c.z),n.setXYZ(d+1,c.x,c.y,c.z),n.setXYZ(d+2,c.x,c.y,c.z);this.normalizeNormals(),n.needsUpdate=!0}}normalizeNormals(){let e=this.attributes.normal;for(let t=0,n=e.count;t<n;t++)tn.fromBufferAttribute(e,t),tn.normalize(),e.setXYZ(t,tn.x,tn.y,tn.z)}toNonIndexed(){function e(a,o){let{array:l,itemSize:c,normalized:h}=a,d=new l.constructor(o.length*c),u=0,f=0;for(let _=0,S=o.length;_<S;_++){if(a.isInterleavedBufferAttribute)u=o[_]*a.data.stride+a.offset;else u=o[_]*c;for(let p=0;p<c;p++)d[f++]=l[u++]}return new sn(d,c,h)}if(this.index===null)return Ye("BufferGeometry.toNonIndexed(): BufferGeometry is already non-indexed."),this;let t=new rn,n=this.index.array,i=this.attributes;for(let a in i){let o=i[a],l=e(o,n);t.setAttribute(a,l)}let s=this.morphAttributes;for(let a in s){let o=[],l=s[a];for(let c=0,h=l.length;c<h;c++){let d=l[c],u=e(d,n);o.push(u)}t.morphAttributes[a]=o}t.morphTargetsRelative=this.morphTargetsRelative;let r=this.groups;for(let a=0,o=r.length;a<o;a++){let l=r[a];t.addGroup(l.start,l.count,l.materialIndex)}return t}toJSON(){let e={metadata:{version:4.7,type:"BufferGeometry",generator:"BufferGeometry.toJSON"}};if(e.uuid=this.uuid,e.type=this.parameters!==void 0&&this._transformed===!0?"BufferGeometry":this.type,e.name=this.name,Object.keys(this.userData).length>0)e.userData=this.userData;if(this.parameters!==void 0&&this._transformed!==!0){let o=this.parameters;for(let l in o)if(o[l]!==void 0)e[l]=o[l];return e}e.data={attributes:{}};let t=this.index;if(t!==null)e.data.index={type:t.array.constructor.name,array:Array.prototype.slice.call(t.array)};let n=this.attributes;for(let o in n){let l=n[o];e.data.attributes[o]=l.toJSON(e.data)}let i={},s=!1;for(let o in this.morphAttributes){let l=this.morphAttributes[o],c=[];for(let h=0,d=l.length;h<d;h++){let u=l[h];c.push(u.toJSON(e.data))}if(c.length>0)i[o]=c,s=!0}if(s)e.data.morphAttributes=i,e.data.morphTargetsRelative=this.morphTargetsRelative;let r=this.groups;if(r.length>0)e.data.groups=JSON.parse(JSON.stringify(r));let a=this.boundingSphere;if(a!==null)e.data.boundingSphere=a.toJSON();return e}clone(){return new this.constructor().copy(this)}copy(e){this.index=null,this.attributes={},this.morphAttributes={},this.groups=[],this.boundingBox=null,this.boundingSphere=null;let t={};this.name=e.name;let n=e.index;if(n!==null)this.setIndex(n.clone());let i=e.attributes;for(let l in i){let c=i[l];this.setAttribute(l,c.clone(t))}let s=e.morphAttributes;for(let l in s){let c=[],h=s[l];for(let d=0,u=h.length;d<u;d++)c.push(h[d].clone(t));this.morphAttributes[l]=c}this.morphTargetsRelative=e.morphTargetsRelative;let r=e.groups;for(let l=0,c=r.length;l<c;l++){let h=r[l];this.addGroup(h.start,h.count,h.materialIndex)}let a=e.boundingBox;if(a!==null)this.boundingBox=a.clone();let o=e.boundingSphere;if(o!==null)this.boundingSphere=o.clone();return this.drawRange.start=e.drawRange.start,this.drawRange.count=e.drawRange.count,this.userData=e.userData,this._transformed=e._transformed,this}dispose(){this.dispatchEvent({type:"dispose"})}}var ao=new C,Bd=new C,zd=new st;class Jn{constructor(e=new C(1,0,0),t=0){this.isPlane=!0,this.normal=e,this.constant=t}set(e,t){return this.normal.copy(e),this.constant=t,this}setComponents(e,t,n,i){return this.normal.set(e,t,n),this.constant=i,this}setFromNormalAndCoplanarPoint(e,t){return this.normal.copy(e),this.constant=-t.dot(this.normal),this}setFromCoplanarPoints(e,t,n){let i=ao.subVectors(n,t).cross(Bd.subVectors(e,t)).normalize();return this.setFromNormalAndCoplanarPoint(i,e),this}copy(e){return this.normal.copy(e.normal),this.constant=e.constant,this}normalize(){let e=1/this.normal.length();return this.normal.multiplyScalar(e),this.constant*=e,this}negate(){return this.constant*=-1,this.normal.negate(),this}distanceToPoint(e){return this.normal.dot(e)+this.constant}distanceToSphere(e){return this.distanceToPoint(e.center)-e.radius}projectPoint(e,t){return t.copy(e).addScaledVector(this.normal,-this.distanceToPoint(e))}intersectLine(e,t,n=!0){let i=e.delta(ao),s=this.normal.dot(i);if(s===0){if(this.distanceToPoint(e.start)===0)return t.copy(e.start);return null}let r=-(e.start.dot(this.normal)+this.constant)/s;if(n===!0&&(r<0||r>1))return null;return t.copy(e.start).addScaledVector(i,r)}intersectsLine(e){let t=this.distanceToPoint(e.start),n=this.distanceToPoint(e.end);return t<0&&n>0||n<0&&t>0}intersectsBox(e){return e.intersectsPlane(this)}intersectsSphere(e){return e.intersectsPlane(this)}coplanarPoint(e){return e.copy(this.normal).multiplyScalar(-this.constant)}applyMatrix4(e,t){let n=t||zd.getNormalMatrix(e),i=this.coplanarPoint(ao).applyMatrix4(e),s=this.normal.applyMatrix3(n).normalize();return this.constant=-i.dot(s),this}translate(e){return this.constant-=e.dot(this.normal),this}equals(e){return e.normal.equals(this.normal)&&e.constant===this.constant}clone(){return new this.constructor().copy(this)}toJSON(){return{normal:this.normal.toArray(),constant:this.constant}}fromJSON(e){return this.normal.fromArray(e.normal),this.constant=e.constant,this}}var Gd=0;class Bn extends ui{constructor(){super();this.isMaterial=!0,Object.defineProperty(this,"id",{value:Gd++}),this.uuid=Yi(),this.name="",this.type="Material",this.blending=1,this.side=0,this.vertexColors=!1,this.opacity=1,this.transparent=!1,this.alphaHash=!1,this.blendSrc=204,this.blendDst=205,this.blendEquation=100,this.blendSrcAlpha=null,this.blendDstAlpha=null,this.blendEquationAlpha=null,this.blendColor=new Ve(0,0,0),this.blendAlpha=0,this.depthFunc=3,this.depthTest=!0,this.depthWrite=!0,this.stencilWriteMask=255,this.stencilFunc=519,this.stencilRef=0,this.stencilFuncMask=255,this.stencilFail=7680,this.stencilZFail=7680,this.stencilZPass=7680,this.stencilWrite=!1,this.clippingPlanes=null,this.clipIntersection=!1,this.clipShadows=!1,this.shadowSide=null,this.colorWrite=!0,this.precision=null,this.polygonOffset=!1,this.polygonOffsetFactor=0,this.polygonOffsetUnits=0,this.dithering=!1,this.alphaToCoverage=!1,this.premultipliedAlpha=!1,this.forceSinglePass=!1,this.allowOverride=!0,this.visible=!0,this.toneMapped=!0,this.userData={},this.version=0,this._alphaTest=0}get alphaTest(){return this._alphaTest}set alphaTest(e){if(this._alphaTest>0!==e>0)this.version++;this._alphaTest=e}onBeforeRender(){}onBeforeCompile(){}customProgramCacheKey(){return this.onBeforeCompile.toString()}setValues(e){if(e===void 0)return;for(let t in e){let n=e[t];if(n===void 0){Ye(`Material: parameter '${t}' has value of undefined.`);continue}let i=this[t];if(i===void 0){Ye(`Material: '${t}' is not a property of THREE.${this.type}.`);continue}if(i&&i.isColor)i.set(n);else if(i&&i.isVector2&&(n&&n.isVector2)||i&&i.isEuler&&(n&&n.isEuler)||i&&i.isVector3&&(n&&n.isVector3))i.copy(n);else this[t]=n}}toJSON(e){let t=e===void 0||typeof e==="string";if(t)e={textures:{},images:{}};let n={metadata:{version:4.7,type:"Material",generator:"Material.toJSON"}};if(n.uuid=this.uuid,n.type=this.type,n.blending=this.blending,n.side=this.side,n.shadowSide=this.shadowSide,n.vertexColors=this.vertexColors,n.opacity=this.opacity,n.transparent=this.transparent,n.blendSrc=this.blendSrc,n.blendDst=this.blendDst,n.blendEquation=this.blendEquation,n.blendSrcAlpha=this.blendSrcAlpha,n.blendDstAlpha=this.blendDstAlpha,n.blendEquationAlpha=this.blendEquationAlpha,n.blendColor=this.blendColor.getHex(),n.blendAlpha=this.blendAlpha,n.depthFunc=this.depthFunc,n.depthTest=this.depthTest,n.depthWrite=this.depthWrite,n.colorWrite=this.colorWrite,n.clipIntersection=this.clipIntersection,n.clipShadows=this.clipShadows,n.stencilWriteMask=this.stencilWriteMask,n.stencilFunc=this.stencilFunc,n.stencilRef=this.stencilRef,n.stencilFuncMask=this.stencilFuncMask,n.stencilFail=this.stencilFail,n.stencilZFail=this.stencilZFail,n.stencilZPass=this.stencilZPass,n.stencilWrite=this.stencilWrite,n.polygonOffset=this.polygonOffset,n.polygonOffsetFactor=this.polygonOffsetFactor,n.polygonOffsetUnits=this.polygonOffsetUnits,n.dithering=this.dithering,n.alphaTest=this.alphaTest,n.alphaHash=this.alphaHash,n.alphaToCoverage=this.alphaToCoverage,n.premultipliedAlpha=this.premultipliedAlpha,n.forceSinglePass=this.forceSinglePass,n.allowOverride=this.allowOverride,n.visible=this.visible,n.toneMapped=this.toneMapped,n.name=this.name,this.color&&this.color.isColor)n.color=this.color.getHex();if(this.roughness!==void 0)n.roughness=this.roughness;if(this.metalness!==void 0)n.metalness=this.metalness;if(this.sheen!==void 0)n.sheen=this.sheen;if(this.sheenColor&&this.sheenColor.isColor)n.sheenColor=this.sheenColor.getHex();if(this.sheenRoughness!==void 0)n.sheenRoughness=this.sheenRoughness;if(this.emissive&&this.emissive.isColor)n.emissive=this.emissive.getHex();if(this.emissiveIntensity!==void 0)n.emissiveIntensity=this.emissiveIntensity;if(this.specular&&this.specular.isColor)n.specular=this.specular.getHex();if(this.specularIntensity!==void 0)n.specularIntensity=this.specularIntensity;if(this.specularColor&&this.specularColor.isColor)n.specularColor=this.specularColor.getHex();if(this.shininess!==void 0)n.shininess=this.shininess;if(this.clearcoat!==void 0)n.clearcoat=this.clearcoat;if(this.clearcoatRoughness!==void 0)n.clearcoatRoughness=this.clearcoatRoughness;if(this.diffuseRoughness!==void 0)n.diffuseRoughness=this.diffuseRoughness;if(this.diffuseRoughnessMap&&this.diffuseRoughnessMap.isTexture)n.diffuseRoughnessMap=this.diffuseRoughnessMap.toJSON(e).uuid;if(this.clearcoatMap&&this.clearcoatMap.isTexture)n.clearcoatMap=this.clearcoatMap.toJSON(e).uuid;if(this.clearcoatRoughnessMap&&this.clearcoatRoughnessMap.isTexture)n.clearcoatRoughnessMap=this.clearcoatRoughnessMap.toJSON(e).uuid;if(this.clearcoatNormalMap&&this.clearcoatNormalMap.isTexture)n.clearcoatNormalMap=this.clearcoatNormalMap.toJSON(e).uuid,n.clearcoatNormalScale=this.clearcoatNormalScale.toArray();if(this.sheenColorMap&&this.sheenColorMap.isTexture)n.sheenColorMap=this.sheenColorMap.toJSON(e).uuid;if(this.sheenRoughnessMap&&this.sheenRoughnessMap.isTexture)n.sheenRoughnessMap=this.sheenRoughnessMap.toJSON(e).uuid;if(this.dispersion!==void 0)n.dispersion=this.dispersion;if(this.retroreflectivity!==void 0)n.retroreflectivity=this.retroreflectivity;if(this.iridescence!==void 0)n.iridescence=this.iridescence;if(this.iridescenceIOR!==void 0)n.iridescenceIOR=this.iridescenceIOR;if(this.iridescenceThicknessMinimum!==void 0)n.iridescenceThicknessMinimum=this.iridescenceThicknessMinimum;if(this.iridescenceThicknessMaximum!==void 0)n.iridescenceThicknessMaximum=this.iridescenceThicknessMaximum;if(this.iridescenceMap&&this.iridescenceMap.isTexture)n.iridescenceMap=this.iridescenceMap.toJSON(e).uuid;if(this.iridescenceThicknessMap&&this.iridescenceThicknessMap.isTexture)n.iridescenceThicknessMap=this.iridescenceThicknessMap.toJSON(e).uuid;if(this.anisotropy!==void 0)n.anisotropy=this.anisotropy;if(this.anisotropyRotation!==void 0)n.anisotropyRotation=this.anisotropyRotation;if(this.anisotropyMap&&this.anisotropyMap.isTexture)n.anisotropyMap=this.anisotropyMap.toJSON(e).uuid;if(this.map&&this.map.isTexture)n.map=this.map.toJSON(e).uuid;if(this.matcap&&this.matcap.isTexture)n.matcap=this.matcap.toJSON(e).uuid;if(this.alphaMap&&this.alphaMap.isTexture)n.alphaMap=this.alphaMap.toJSON(e).uuid;if(this.lightMap&&this.lightMap.isTexture)n.lightMap=this.lightMap.toJSON(e).uuid,n.lightMapIntensity=this.lightMapIntensity;if(this.aoMap&&this.aoMap.isTexture)n.aoMap=this.aoMap.toJSON(e).uuid,n.aoMapIntensity=this.aoMapIntensity;if(this.bumpMap&&this.bumpMap.isTexture)n.bumpMap=this.bumpMap.toJSON(e).uuid,n.bumpScale=this.bumpScale;if(this.normalMap&&this.normalMap.isTexture)n.normalMap=this.normalMap.toJSON(e).uuid,n.normalMapType=this.normalMapType,n.normalScale=this.normalScale.toArray();if(this.displacementMap&&this.displacementMap.isTexture)n.displacementMap=this.displacementMap.toJSON(e).uuid,n.displacementScale=this.displacementScale,n.displacementBias=this.displacementBias;if(this.roughnessMap&&this.roughnessMap.isTexture)n.roughnessMap=this.roughnessMap.toJSON(e).uuid;if(this.metalnessMap&&this.metalnessMap.isTexture)n.metalnessMap=this.metalnessMap.toJSON(e).uuid;if(this.emissiveMap&&this.emissiveMap.isTexture)n.emissiveMap=this.emissiveMap.toJSON(e).uuid;if(this.specularMap&&this.specularMap.isTexture)n.specularMap=this.specularMap.toJSON(e).uuid;if(this.specularIntensityMap&&this.specularIntensityMap.isTexture)n.specularIntensityMap=this.specularIntensityMap.toJSON(e).uuid;if(this.specularColorMap&&this.specularColorMap.isTexture)n.specularColorMap=this.specularColorMap.toJSON(e).uuid;if(this.envMap&&this.envMap.isTexture){if(n.envMap=this.envMap.toJSON(e).uuid,this.combine!==void 0)n.combine=this.combine}if(this.envMapRotation!==void 0)n.envMapRotation=this.envMapRotation.toArray();if(this.envMapIntensity!==void 0)n.envMapIntensity=this.envMapIntensity;if(this.reflectivity!==void 0)n.reflectivity=this.reflectivity;if(this.refractionRatio!==void 0)n.refractionRatio=this.refractionRatio;if(this.gradientMap&&this.gradientMap.isTexture)n.gradientMap=this.gradientMap.toJSON(e).uuid;if(this.transmission!==void 0)n.transmission=this.transmission;if(this.transmissionMap&&this.transmissionMap.isTexture)n.transmissionMap=this.transmissionMap.toJSON(e).uuid;if(this.thickness!==void 0)n.thickness=this.thickness;if(this.thicknessMap&&this.thicknessMap.isTexture)n.thicknessMap=this.thicknessMap.toJSON(e).uuid;if(this.attenuationDistance!==void 0)n.attenuationDistance=this.attenuationDistance;if(this.attenuationColor!==void 0)n.attenuationColor=this.attenuationColor.getHex();if(this.size!==void 0)n.size=this.size;if(this.sizeAttenuation!==void 0)n.sizeAttenuation=this.sizeAttenuation;if(Array.isArray(this.clippingPlanes)&&this.clippingPlanes.length>0)n.clippingPlanes=this.clippingPlanes.map((s)=>s.toJSON());if(this.rotation!==void 0)n.rotation=this.rotation;if(this.depthPacking!==void 0)n.depthPacking=this.depthPacking;if(this.linewidth!==void 0)n.linewidth=this.linewidth;if(this.linecap!==void 0)n.linecap=this.linecap;if(this.linejoin!==void 0)n.linejoin=this.linejoin;if(this.dashSize!==void 0)n.dashSize=this.dashSize;if(this.gapSize!==void 0)n.gapSize=this.gapSize;if(this.scale!==void 0)n.scale=this.scale;if(this.wireframe!==void 0)n.wireframe=this.wireframe;if(this.wireframeLinewidth!==void 0)n.wireframeLinewidth=this.wireframeLinewidth;if(this.wireframeLinecap!==void 0)n.wireframeLinecap=this.wireframeLinecap;if(this.wireframeLinejoin!==void 0)n.wireframeLinejoin=this.wireframeLinejoin;if(this.flatShading!==void 0)n.flatShading=this.flatShading;if(this.fog!==void 0)n.fog=this.fog;if(Object.keys(this.userData).length>0)n.userData=this.userData;function i(s){let r=[];for(let a in s){let o=s[a];delete o.metadata,r.push(o)}return r}if(t){let s=i(e.textures),r=i(e.images);if(s.length>0)n.textures=s;if(r.length>0)n.images=r}return n}fromJSON(e,t){if(e.uuid!==void 0)this.uuid=e.uuid;if(e.name!==void 0)this.name=e.name;if(e.color!==void 0&&this.color!==void 0)this.color.setHex(e.color);if(e.roughness!==void 0)this.roughness=e.roughness;if(e.metalness!==void 0)this.metalness=e.metalness;if(e.sheen!==void 0)this.sheen=e.sheen;if(e.sheenColor!==void 0)this.sheenColor=new Ve().setHex(e.sheenColor);if(e.sheenRoughness!==void 0)this.sheenRoughness=e.sheenRoughness;if(e.emissive!==void 0&&this.emissive!==void 0)this.emissive.setHex(e.emissive);if(e.specular!==void 0&&this.specular!==void 0)this.specular.setHex(e.specular);if(e.specularIntensity!==void 0)this.specularIntensity=e.specularIntensity;if(e.specularColor!==void 0&&this.specularColor!==void 0)this.specularColor.setHex(e.specularColor);if(e.shininess!==void 0)this.shininess=e.shininess;if(e.clearcoat!==void 0)this.clearcoat=e.clearcoat;if(e.clearcoatRoughness!==void 0)this.clearcoatRoughness=e.clearcoatRoughness;if(e.diffuseRoughness!==void 0)this.diffuseRoughness=e.diffuseRoughness;if(e.dispersion!==void 0)this.dispersion=e.dispersion;if(e.retroreflectivity!==void 0)this.retroreflectivity=e.retroreflectivity;if(e.iridescence!==void 0)this.iridescence=e.iridescence;if(e.iridescenceIOR!==void 0)this.iridescenceIOR=e.iridescenceIOR;if(e.iridescenceThicknessMinimum!==void 0)this.iridescenceThicknessMinimum=e.iridescenceThicknessMinimum;if(e.iridescenceThicknessMaximum!==void 0)this.iridescenceThicknessMaximum=e.iridescenceThicknessMaximum;if(e.iridescenceThicknessRange!==void 0)this.iridescenceThicknessMinimum=e.iridescenceThicknessRange[0],this.iridescenceThicknessMaximum=e.iridescenceThicknessRange[1];if(e.transmission!==void 0)this.transmission=e.transmission;if(e.thickness!==void 0)this.thickness=e.thickness;if(e.attenuationDistance!==void 0)this.attenuationDistance=e.attenuationDistance;if(e.attenuationColor!==void 0&&this.attenuationColor!==void 0)this.attenuationColor.setHex(e.attenuationColor);if(e.anisotropy!==void 0)this.anisotropy=e.anisotropy;if(e.anisotropyRotation!==void 0)this.anisotropyRotation=e.anisotropyRotation;if(e.fog!==void 0)this.fog=e.fog;if(e.flatShading!==void 0)this.flatShading=e.flatShading;if(e.blending!==void 0)this.blending=e.blending;if(e.combine!==void 0)this.combine=e.combine;if(e.side!==void 0)this.side=e.side;if(e.shadowSide!==void 0)this.shadowSide=e.shadowSide;if(e.opacity!==void 0)this.opacity=e.opacity;if(e.transparent!==void 0)this.transparent=e.transparent;if(e.alphaTest!==void 0)this.alphaTest=e.alphaTest;if(e.alphaHash!==void 0)this.alphaHash=e.alphaHash;if(e.depthFunc!==void 0)this.depthFunc=e.depthFunc;if(e.depthTest!==void 0)this.depthTest=e.depthTest;if(e.depthWrite!==void 0)this.depthWrite=e.depthWrite;if(e.colorWrite!==void 0)this.colorWrite=e.colorWrite;if(e.clippingPlanes!==void 0)this.clippingPlanes=e.clippingPlanes.map((n)=>new Jn().fromJSON(n));if(e.clipIntersection!==void 0)this.clipIntersection=e.clipIntersection;if(e.clipShadows!==void 0)this.clipShadows=e.clipShadows;if(e.depthPacking!==void 0)this.depthPacking=e.depthPacking;if(e.blendSrc!==void 0)this.blendSrc=e.blendSrc;if(e.blendDst!==void 0)this.blendDst=e.blendDst;if(e.blendEquation!==void 0)this.blendEquation=e.blendEquation;if(e.blendSrcAlpha!==void 0)this.blendSrcAlpha=e.blendSrcAlpha;if(e.blendDstAlpha!==void 0)this.blendDstAlpha=e.blendDstAlpha;if(e.blendEquationAlpha!==void 0)this.blendEquationAlpha=e.blendEquationAlpha;if(e.blendColor!==void 0&&this.blendColor!==void 0)this.blendColor.setHex(e.blendColor);if(e.blendAlpha!==void 0)this.blendAlpha=e.blendAlpha;if(e.stencilWriteMask!==void 0)this.stencilWriteMask=e.stencilWriteMask;if(e.stencilFunc!==void 0)this.stencilFunc=e.stencilFunc;if(e.stencilRef!==void 0)this.stencilRef=e.stencilRef;if(e.stencilFuncMask!==void 0)this.stencilFuncMask=e.stencilFuncMask;if(e.stencilFail!==void 0)this.stencilFail=e.stencilFail;if(e.stencilZFail!==void 0)this.stencilZFail=e.stencilZFail;if(e.stencilZPass!==void 0)this.stencilZPass=e.stencilZPass;if(e.stencilWrite!==void 0)this.stencilWrite=e.stencilWrite;if(e.wireframe!==void 0)this.wireframe=e.wireframe;if(e.wireframeLinewidth!==void 0)this.wireframeLinewidth=e.wireframeLinewidth;if(e.wireframeLinecap!==void 0)this.wireframeLinecap=e.wireframeLinecap;if(e.wireframeLinejoin!==void 0)this.wireframeLinejoin=e.wireframeLinejoin;if(e.rotation!==void 0)this.rotation=e.rotation;if(e.linewidth!==void 0)this.linewidth=e.linewidth;if(e.linecap!==void 0)this.linecap=e.linecap;if(e.linejoin!==void 0)this.linejoin=e.linejoin;if(e.dashSize!==void 0)this.dashSize=e.dashSize;if(e.gapSize!==void 0)this.gapSize=e.gapSize;if(e.scale!==void 0)this.scale=e.scale;if(e.polygonOffset!==void 0)this.polygonOffset=e.polygonOffset;if(e.polygonOffsetFactor!==void 0)this.polygonOffsetFactor=e.polygonOffsetFactor;if(e.polygonOffsetUnits!==void 0)this.polygonOffsetUnits=e.polygonOffsetUnits;if(e.dithering!==void 0)this.dithering=e.dithering;if(e.alphaToCoverage!==void 0)this.alphaToCoverage=e.alphaToCoverage;if(e.premultipliedAlpha!==void 0)this.premultipliedAlpha=e.premultipliedAlpha;if(e.forceSinglePass!==void 0)this.forceSinglePass=e.forceSinglePass;if(e.allowOverride!==void 0)this.allowOverride=e.allowOverride;if(e.visible!==void 0)this.visible=e.visible;if(e.toneMapped!==void 0)this.toneMapped=e.toneMapped;if(e.userData!==void 0)this.userData=e.userData;if(e.vertexColors!==void 0)if(typeof e.vertexColors==="number")this.vertexColors=e.vertexColors>0;else this.vertexColors=e.vertexColors;if(e.size!==void 0)this.size=e.size;if(e.sizeAttenuation!==void 0)this.sizeAttenuation=e.sizeAttenuation;if(e.map!==void 0)this.map=t[e.map]||null;if(e.matcap!==void 0)this.matcap=t[e.matcap]||null;if(e.alphaMap!==void 0)this.alphaMap=t[e.alphaMap]||null;if(e.bumpMap!==void 0)this.bumpMap=t[e.bumpMap]||null;if(e.bumpScale!==void 0)this.bumpScale=e.bumpScale;if(e.normalMap!==void 0)this.normalMap=t[e.normalMap]||null;if(e.normalMapType!==void 0)this.normalMapType=e.normalMapType;if(e.normalScale!==void 0){let n=e.normalScale;if(Array.isArray(n)===!1)n=[n,n];this.normalScale=new ye().fromArray(n)}if(e.displacementMap!==void 0)this.displacementMap=t[e.displacementMap]||null;if(e.displacementScale!==void 0)this.displacementScale=e.displacementScale;if(e.displacementBias!==void 0)this.displacementBias=e.displacementBias;if(e.roughnessMap!==void 0)this.roughnessMap=t[e.roughnessMap]||null;if(e.metalnessMap!==void 0)this.metalnessMap=t[e.metalnessMap]||null;if(e.emissiveMap!==void 0)this.emissiveMap=t[e.emissiveMap]||null;if(e.emissiveIntensity!==void 0)this.emissiveIntensity=e.emissiveIntensity;if(e.specularMap!==void 0)this.specularMap=t[e.specularMap]||null;if(e.specularIntensityMap!==void 0)this.specularIntensityMap=t[e.specularIntensityMap]||null;if(e.specularColorMap!==void 0)this.specularColorMap=t[e.specularColorMap]||null;if(e.envMap!==void 0)this.envMap=t[e.envMap]||null;if(e.envMapRotation!==void 0)this.envMapRotation.fromArray(e.envMapRotation);if(e.envMapIntensity!==void 0)this.envMapIntensity=e.envMapIntensity;if(e.reflectivity!==void 0)this.reflectivity=e.reflectivity;if(e.refractionRatio!==void 0)this.refractionRatio=e.refractionRatio;if(e.lightMap!==void 0)this.lightMap=t[e.lightMap]||null;if(e.lightMapIntensity!==void 0)this.lightMapIntensity=e.lightMapIntensity;if(e.aoMap!==void 0)this.aoMap=t[e.aoMap]||null;if(e.aoMapIntensity!==void 0)this.aoMapIntensity=e.aoMapIntensity;if(e.gradientMap!==void 0)this.gradientMap=t[e.gradientMap]||null;if(e.clearcoatMap!==void 0)this.clearcoatMap=t[e.clearcoatMap]||null;if(e.clearcoatRoughnessMap!==void 0)this.clearcoatRoughnessMap=t[e.clearcoatRoughnessMap]||null;if(e.clearcoatNormalMap!==void 0)this.clearcoatNormalMap=t[e.clearcoatNormalMap]||null;if(e.clearcoatNormalScale!==void 0)this.clearcoatNormalScale=new ye().fromArray(e.clearcoatNormalScale);if(e.diffuseRoughnessMap!==void 0)this.diffuseRoughnessMap=t[e.diffuseRoughnessMap]||null;if(e.iridescenceMap!==void 0)this.iridescenceMap=t[e.iridescenceMap]||null;if(e.iridescenceThicknessMap!==void 0)this.iridescenceThicknessMap=t[e.iridescenceThicknessMap]||null;if(e.transmissionMap!==void 0)this.transmissionMap=t[e.transmissionMap]||null;if(e.thicknessMap!==void 0)this.thicknessMap=t[e.thicknessMap]||null;if(e.anisotropyMap!==void 0)this.anisotropyMap=t[e.anisotropyMap]||null;if(e.sheenColorMap!==void 0)this.sheenColorMap=t[e.sheenColorMap]||null;if(e.sheenRoughnessMap!==void 0)this.sheenRoughnessMap=t[e.sheenRoughnessMap]||null;return this}clone(){return new this.constructor().copy(this)}copy(e){this.name=e.name,this.blending=e.blending,this.side=e.side,this.vertexColors=e.vertexColors,this.opacity=e.opacity,this.transparent=e.transparent,this.blendSrc=e.blendSrc,this.blendDst=e.blendDst,this.blendEquation=e.blendEquation,this.blendSrcAlpha=e.blendSrcAlpha,this.blendDstAlpha=e.blendDstAlpha,this.blendEquationAlpha=e.blendEquationAlpha,this.blendColor.copy(e.blendColor),this.blendAlpha=e.blendAlpha,this.depthFunc=e.depthFunc,this.depthTest=e.depthTest,this.depthWrite=e.depthWrite,this.stencilWriteMask=e.stencilWriteMask,this.stencilFunc=e.stencilFunc,this.stencilRef=e.stencilRef,this.stencilFuncMask=e.stencilFuncMask,this.stencilFail=e.stencilFail,this.stencilZFail=e.stencilZFail,this.stencilZPass=e.stencilZPass,this.stencilWrite=e.stencilWrite;let t=e.clippingPlanes,n=null;if(t!==null){let i=t.length;n=Array(i);for(let s=0;s!==i;++s)n[s]=t[s].clone()}return this.clippingPlanes=n,this.clipIntersection=e.clipIntersection,this.clipShadows=e.clipShadows,this.shadowSide=e.shadowSide,this.colorWrite=e.colorWrite,this.precision=e.precision,this.polygonOffset=e.polygonOffset,this.polygonOffsetFactor=e.polygonOffsetFactor,this.polygonOffsetUnits=e.polygonOffsetUnits,this.dithering=e.dithering,this.alphaTest=e.alphaTest,this.alphaHash=e.alphaHash,this.alphaToCoverage=e.alphaToCoverage,this.premultipliedAlpha=e.premultipliedAlpha,this.forceSinglePass=e.forceSinglePass,this.allowOverride=e.allowOverride,this.visible=e.visible,this.toneMapped=e.toneMapped,this.userData=JSON.parse(JSON.stringify(e.userData)),this}dispose(){this.dispatchEvent({type:"dispose"})}set needsUpdate(e){if(e===!0)this.version++}}var ai=new C,oo=new C,Or=new C,Br=new C;class hr{constructor(e=new C,t=new C(0,0,-1)){this.origin=e,this.direction=t}set(e,t){return this.origin.copy(e),this.direction.copy(t),this}copy(e){return this.origin.copy(e.origin),this.direction.copy(e.direction),this}at(e,t){return t.copy(this.origin).addScaledVector(this.direction,e)}lookAt(e){return this.direction.copy(e).sub(this.origin).normalize(),this}recast(e){return this.origin.copy(this.at(e,ai)),this}closestPointToPoint(e,t){t.subVectors(e,this.origin);let n=t.dot(this.direction);if(n<0)return t.copy(this.origin);return t.copy(this.origin).addScaledVector(this.direction,n)}distanceToPoint(e){return Math.sqrt(this.distanceSqToPoint(e))}distanceSqToPoint(e){let t=ai.subVectors(e,this.origin).dot(this.direction);if(t<0)return this.origin.distanceToSquared(e);return ai.copy(this.origin).addScaledVector(this.direction,t),ai.distanceToSquared(e)}distanceSqToSegment(e,t,n,i){oo.copy(e).add(t).multiplyScalar(0.5),Or.copy(t).sub(e).normalize(),Br.copy(this.origin).sub(oo);let s=e.distanceTo(t)*0.5,r=-this.direction.dot(Or),a=Br.dot(this.direction),o=-Br.dot(Or),l=Br.lengthSq(),c=Math.abs(1-r*r),h,d,u,f;if(c>0)if(h=r*o-a,d=r*a-o,f=s*c,h>=0)if(d>=-f)if(d<=f){let _=1/c;h*=_,d*=_,u=h*(h+r*d+2*a)+d*(r*h+d+2*o)+l}else d=s,h=Math.max(0,-(r*d+a)),u=-h*h+d*(d+2*o)+l;else d=-s,h=Math.max(0,-(r*d+a)),u=-h*h+d*(d+2*o)+l;else if(d<=-f)h=Math.max(0,-(-r*s+a)),d=h>0?-s:Math.min(Math.max(-s,-o),s),u=-h*h+d*(d+2*o)+l;else if(d<=f)h=0,d=Math.min(Math.max(-s,-o),s),u=d*(d+2*o)+l;else h=Math.max(0,-(r*s+a)),d=h>0?s:Math.min(Math.max(-s,-o),s),u=-h*h+d*(d+2*o)+l;else d=r>0?-s:s,h=Math.max(0,-(r*d+a)),u=-h*h+d*(d+2*o)+l;if(n)n.copy(this.origin).addScaledVector(this.direction,h);if(i)i.copy(oo).addScaledVector(Or,d);return u}intersectSphere(e,t){if(e.radius<0)return null;ai.subVectors(e.center,this.origin);let n=ai.dot(this.direction),i=ai.dot(ai)-n*n,s=e.radius*e.radius;if(i>s)return null;let r=Math.sqrt(s-i),a=n-r,o=n+r;if(o<0)return null;if(a<0)return this.at(o,t);return this.at(a,t)}intersectsSphere(e){if(e.radius<0)return!1;return this.distanceSqToPoint(e.center)<=e.radius*e.radius}distanceToPlane(e){let t=e.normal.dot(this.direction);if(t===0){if(e.distanceToPoint(this.origin)===0)return 0;return null}let n=-(this.origin.dot(e.normal)+e.constant)/t;return n>=0?n:null}intersectPlane(e,t){let n=this.distanceToPlane(e);if(n===null)return null;return this.at(n,t)}intersectsPlane(e){let t=e.distanceToPoint(this.origin);if(t===0)return!0;if(e.normal.dot(this.direction)*t<0)return!0;return!1}intersectBox(e,t){let n,i,s,r,a,o,l=1/this.direction.x,c=1/this.direction.y,h=1/this.direction.z,d=this.origin;if(l>=0)n=(e.min.x-d.x)*l,i=(e.max.x-d.x)*l;else n=(e.max.x-d.x)*l,i=(e.min.x-d.x)*l;if(c>=0)s=(e.min.y-d.y)*c,r=(e.max.y-d.y)*c;else s=(e.max.y-d.y)*c,r=(e.min.y-d.y)*c;if(n>r||s>i)return null;if(s>n||isNaN(n))n=s;if(r<i||isNaN(i))i=r;if(h>=0)a=(e.min.z-d.z)*h,o=(e.max.z-d.z)*h;else a=(e.max.z-d.z)*h,o=(e.min.z-d.z)*h;if(n>o||a>i)return null;if(a>n||n!==n)n=a;if(o<i||i!==i)i=o;if(i<0)return null;return this.at(n>=0?n:i,t)}intersectsBox(e){return this.intersectBox(e,ai)!==null}intersectTriangle(e,t,n,i,s){let r=this.origin,a=this.direction,{x:o,y:l,z:c}=a,h=e.x-r.x,d=e.y-r.y,u=e.z-r.z,f=t.x-r.x,_=t.y-r.y,S=t.z-r.z,p=n.x-r.x,m=n.y-r.y,b=n.z-r.z,w=Math.abs(o),y=Math.abs(l),E=Math.abs(c),R,g,M,I,O,N,G,j,A,X,Y,z;if(w>=y&&w>=E)if(M=o,N=h,A=f,z=p,o>=0)R=l,g=c,I=d,O=u,G=_,j=S,X=m,Y=b;else R=c,g=l,I=u,O=d,G=S,j=_,X=b,Y=m;else if(y>=E)if(M=l,N=d,A=_,z=m,l>=0)R=c,g=o,I=u,O=h,G=S,j=f,X=b,Y=p;else R=o,g=c,I=h,O=u,G=f,j=S,X=p,Y=b;else if(M=c,N=u,A=S,z=b,c>=0)R=o,g=l,I=h,O=d,G=f,j=_,X=p,Y=m;else R=l,g=o,I=d,O=h,G=_,j=f,X=m,Y=p;if(M===0)return null;let le=R/M,W=g/M,Z=1/M,se=I-le*N,Re=O-W*N,J=G-le*A,ie=j-W*A,Pe=X-le*z,De=Y-W*z,Ue=Pe*ie-De*J,be=se*De-Re*Pe,ft=J*Re-ie*se;if(i){if(Ue<0||be<0||ft<0)return null}else if((Ue<0||be<0||ft<0)&&(Ue>0||be>0||ft>0))return null;let at=Ue+be+ft;if(at===0)return null;let Xe=Z*(Ue*N+be*A+ft*z);if(at>0?Xe<0:Xe>0)return null;return this.at(Xe/at,s)}applyMatrix4(e){return this.origin.applyMatrix4(e),this.direction.transformDirection(e),this}equals(e){return e.origin.equals(this.origin)&&e.direction.equals(this.direction)}clone(){return new this.constructor().copy(this)}}class Ai extends Bn{constructor(e){super();this.isMeshBasicMaterial=!0,this.type="MeshBasicMaterial",this.color=new Ve(16777215),this.map=null,this.lightMap=null,this.lightMapIntensity=1,this.aoMap=null,this.aoMapIntensity=1,this.specularMap=null,this.alphaMap=null,this.envMap=null,this.envMapRotation=new li,this.combine=0,this.reflectivity=1,this.refractionRatio=0.98,this.wireframe=!1,this.wireframeLinewidth=1,this.wireframeLinecap="round",this.wireframeLinejoin="round",this.fog=!0,this.setValues(e)}copy(e){return super.copy(e),this.color.copy(e.color),this.map=e.map,this.lightMap=e.lightMap,this.lightMapIntensity=e.lightMapIntensity,this.aoMap=e.aoMap,this.aoMapIntensity=e.aoMapIntensity,this.specularMap=e.specularMap,this.alphaMap=e.alphaMap,this.envMap=e.envMap,this.envMapRotation.copy(e.envMapRotation),this.combine=e.combine,this.reflectivity=e.reflectivity,this.refractionRatio=e.refractionRatio,this.wireframe=e.wireframe,this.wireframeLinewidth=e.wireframeLinewidth,this.wireframeLinecap=e.wireframeLinecap,this.wireframeLinejoin=e.wireframeLinejoin,this.fog=e.fog,this}}var Rc=new Rt,Bi=new hr,zr=new Rs,Cc=new C,Gr=new C,kr=new C,Hr=new C,lo=new C,Wr=new C,Pc=new C,Vr=new C;class Nt extends nn{constructor(e=new rn,t=new Ai){super();this.isMesh=!0,this.type="Mesh",this.geometry=e,this.material=t,this.morphTargetDictionary=void 0,this.morphTargetInfluences=void 0,this.count=1,this.updateMorphTargets()}copy(e,t){if(super.copy(e,t),e.morphTargetInfluences!==void 0)this.morphTargetInfluences=e.morphTargetInfluences.slice();else this.morphTargetInfluences=void 0;if(e.morphTargetDictionary!==void 0)this.morphTargetDictionary=Object.assign({},e.morphTargetDictionary);else this.morphTargetDictionary=void 0;return this.material=Array.isArray(e.material)?e.material.slice():e.material,this.geometry=e.geometry,this}updateMorphTargets(){let t=this.geometry.morphAttributes,n=Object.keys(t);if(n.length>0){let i=t[n[0]];if(i!==void 0){this.morphTargetInfluences=[],this.morphTargetDictionary={};for(let s=0,r=i.length;s<r;s++){let a=i[s].name||String(s);this.morphTargetInfluences.push(0),this.morphTargetDictionary[a]=s}}}}getVertexPosition(e,t){let n=this.geometry,i=n.attributes.position,s=n.morphAttributes.position,r=n.morphTargetsRelative;t.fromBufferAttribute(i,e);let a=this.morphTargetInfluences;if(s&&a){Wr.set(0,0,0);for(let o=0,l=s.length;o<l;o++){let c=a[o],h=s[o];if(c===0)continue;if(lo.fromBufferAttribute(h,e),r)Wr.addScaledVector(lo,c);else Wr.addScaledVector(lo.sub(t),c)}t.add(Wr)}return t}intersectsFrustum(e){return e.intersectsObject(this)}raycast(e,t){let n=this.geometry,i=this.material,s=this.matrixWorld;if(i===void 0)return;if(n.boundingSphere===null)n.computeBoundingSphere();if(zr.copy(n.boundingSphere),zr.applyMatrix4(s),Bi.copy(e.ray).recast(e.near),zr.containsPoint(Bi.origin)===!1){if(Bi.intersectSphere(zr,Cc)===null)return;if(Bi.origin.distanceToSquared(Cc)>(e.far-e.near)**2)return}if(Rc.copy(s).invert(),Bi.copy(e.ray).applyMatrix4(Rc),n.boundingBox!==null){if(Bi.intersectsBox(n.boundingBox)===!1)return}this._computeIntersections(e,t,Bi)}_computeIntersections(e,t,n){let i,s=this.geometry,r=this.material,a=s.index,o=s.attributes.position,l=s.attributes.uv,c=s.attributes.uv1,h=s.attributes.normal,{groups:d,drawRange:u}=s;if(a!==null)if(Array.isArray(r))for(let f=0,_=d.length;f<_;f++){let S=d[f],p=r[S.materialIndex],m=Math.max(S.start,u.start),b=Math.min(a.count,Math.min(S.start+S.count,u.start+u.count));for(let w=m,y=b;w<y;w+=3){let E=a.getX(w),R=a.getX(w+1),g=a.getX(w+2);if(i=Xr(this,p,e,n,l,c,h,E,R,g),i)i.faceIndex=Math.floor(w/3),i.face.materialIndex=S.materialIndex,t.push(i)}}else{let f=Math.max(0,u.start),_=Math.min(a.count,u.start+u.count);for(let S=f,p=_;S<p;S+=3){let m=a.getX(S),b=a.getX(S+1),w=a.getX(S+2);if(i=Xr(this,r,e,n,l,c,h,m,b,w),i)i.faceIndex=Math.floor(S/3),t.push(i)}}else if(o!==void 0)if(Array.isArray(r))for(let f=0,_=d.length;f<_;f++){let S=d[f],p=r[S.materialIndex],m=Math.max(S.start,u.start),b=Math.min(o.count,Math.min(S.start+S.count,u.start+u.count));for(let w=m,y=b;w<y;w+=3){let E=w,R=w+1,g=w+2;if(i=Xr(this,p,e,n,l,c,h,E,R,g),i)i.faceIndex=Math.floor(w/3),i.face.materialIndex=S.materialIndex,t.push(i)}}else{let f=Math.max(0,u.start),_=Math.min(o.count,u.start+u.count);for(let S=f,p=_;S<p;S+=3){let m=S,b=S+1,w=S+2;if(i=Xr(this,r,e,n,l,c,h,m,b,w),i)i.faceIndex=Math.floor(S/3),t.push(i)}}}}function kd(e,t,n,i,s,r,a,o){let l;if(t.side===1)l=i.intersectTriangle(a,r,s,!0,o);else l=i.intersectTriangle(s,r,a,t.side===0,o);if(l===null)return null;Vr.copy(o),Vr.applyMatrix4(e.matrixWorld);let c=n.ray.origin.distanceTo(Vr);if(c<n.near||c>n.far)return null;return{distance:c,point:Vr.clone(),object:e}}function Xr(e,t,n,i,s,r,a,o,l,c){e.getVertexPosition(o,Gr),e.getVertexPosition(l,kr),e.getVertexPosition(c,Hr);let h=kd(e,t,n,i,Gr,kr,Hr,Pc);if(h){let d=new C;if(En.getBarycoord(Pc,Gr,kr,Hr,d),s)h.uv=En.getInterpolatedAttribute(s,o,l,c,d,new ye);if(r)h.uv1=En.getInterpolatedAttribute(r,o,l,c,d,new ye);if(a){if(h.normal=En.getInterpolatedAttribute(a,o,l,c,d,new C),h.normal.dot(i.direction)>0)h.normal.multiplyScalar(-1)}let u={a:o,b:l,c,normal:new C,materialIndex:0};En.getNormal(Gr,kr,Hr,u.normal),h.face=u,h.barycoord=d}return h}class El extends $t{constructor(e=null,t=1,n=1,i,s,r,a,o,l=1003,c=1003,h,d){super(null,r,a,o,l,c,i,s,h,d);this.isDataTexture=!0,this.image={data:e,width:t,height:n},this.generateMipmaps=!1,this.flipY=!1,this.unpackAlignment=1}}var zi=new Rs,Hd=new ye(0.5,0.5),qr=new C;class Hi{constructor(e=new Jn,t=new Jn,n=new Jn,i=new Jn,s=new Jn,r=new Jn){this.planes=[e,t,n,i,s,r]}set(e,t,n,i,s,r){let a=this.planes;return a[0].copy(e),a[1].copy(t),a[2].copy(n),a[3].copy(i),a[4].copy(s),a[5].copy(r),this}copy(e){let t=this.planes;for(let n=0;n<6;n++)t[n].copy(e.planes[n]);return this}setFromProjectionMatrix(e,t=2000,n=!1){let i=this.planes,s=e.elements,r=s[0],a=s[1],o=s[2],l=s[3],c=s[4],h=s[5],d=s[6],u=s[7],f=s[8],_=s[9],S=s[10],p=s[11],m=s[12],b=s[13],w=s[14],y=s[15];if(i[0].setComponents(l-r,u-c,p-f,y-m).normalize(),i[1].setComponents(l+r,u+c,p+f,y+m).normalize(),i[2].setComponents(l+a,u+h,p+_,y+b).normalize(),i[3].setComponents(l-a,u-h,p-_,y-b).normalize(),n)i[4].setComponents(o,d,S,w).normalize(),i[5].setComponents(l-o,u-d,p-S,y-w).normalize();else if(i[4].setComponents(l-o,u-d,p-S,y-w).normalize(),t===2000)i[5].setComponents(l+o,u+d,p+S,y+w).normalize();else if(t===2001)i[5].setComponents(o,d,S,w).normalize();else throw Error("THREE.Frustum.setFromProjectionMatrix(): Invalid coordinate system: "+t);return this}intersectsObject(e){if(e.boundingSphere!==void 0){if(e.boundingSphere===null)e.computeBoundingSphere();zi.copy(e.boundingSphere).applyMatrix4(e.matrixWorld)}else{let t=e.geometry;if(t.boundingSphere===null)t.computeBoundingSphere();zi.copy(t.boundingSphere).applyMatrix4(e.matrixWorld)}return this.intersectsSphere(zi)}intersectsSprite(e){zi.center.set(0,0,0);let t=Hd.distanceTo(e.center);return zi.radius=0.7071067811865476+t,zi.applyMatrix4(e.matrixWorld),this.intersectsSphere(zi)}intersectsSphere(e){let t=this.planes,n=e.center,i=-e.radius;for(let s=0;s<6;s++)if(t[s].distanceToPoint(n)<i)return!1;return!0}intersectsBox(e){let t=this.planes;for(let n=0;n<6;n++){let i=t[n];if(qr.x=i.normal.x>0?e.max.x:e.min.x,qr.y=i.normal.y>0?e.max.y:e.min.y,qr.z=i.normal.z>0?e.max.z:e.min.z,i.distanceToPoint(qr)<0)return!1}return!0}containsPoint(e){let t=this.planes;for(let n=0;n<6;n++)if(t[n].distanceToPoint(e)<0)return!1;return!0}clone(){return new this.constructor().copy(this)}}var Ic=new Rt;class ga{constructor(){this.coordinateSystem=2000,this._frustums=[],this._count=0}setFromArrayCamera(e){let t=e.cameras,n=this._frustums;for(let i=0;i<t.length;i++){let s=t[i];if(Ic.multiplyMatrices(s.projectionMatrix,s.matrixWorldInverse),n[i]===void 0)n[i]=new Hi;n[i].setFromProjectionMatrix(Ic,s.coordinateSystem,s.reversedDepth)}return this._count=t.length,this}getFrustum(e){return this._frustums[e]}intersectsObject(e){let t=this._frustums;for(let n=0;n<this._count;n++)if(t[n].intersectsObject(e))return!0;return!1}intersectsSprite(e){let t=this._frustums;for(let n=0;n<this._count;n++)if(t[n].intersectsSprite(e))return!0;return!1}intersectsSphere(e){let t=this._frustums;for(let n=0;n<this._count;n++)if(t[n].intersectsSphere(e))return!0;return!1}intersectsBox(e){let t=this._frustums;for(let n=0;n<this._count;n++)if(t[n].intersectsBox(e))return!0;return!1}containsPoint(e){let t=this._frustums;for(let n=0;n<this._count;n++)if(t[n].containsPoint(e))return!0;return!1}copy(e){this.coordinateSystem=e.coordinateSystem;let t=this._frustums,n=e._frustums;for(let i=0;i<e._count;i++){if(t[i]===void 0)t[i]=new Hi;t[i].copy(n[i])}return this._count=e._count,this}clone(){return new ga().copy(this)}}class Al extends Bn{constructor(e){super();this.isPointsMaterial=!0,this.type="PointsMaterial",this.color=new Ve(16777215),this.map=null,this.alphaMap=null,this.size=1,this.sizeAttenuation=!0,this.fog=!0,this.setValues(e)}copy(e){return super.copy(e),this.color.copy(e.color),this.map=e.map,this.alphaMap=e.alphaMap,this.size=e.size,this.sizeAttenuation=e.sizeAttenuation,this.fog=e.fog,this}}var Lc=new Rt,po=new hr,Zr=new Rs,Yr=new C;class Cs extends nn{constructor(e=new rn,t=new Al){super();this.isPoints=!0,this.type="Points",this.geometry=e,this.material=t,this.morphTargetDictionary=void 0,this.morphTargetInfluences=void 0,this.updateMorphTargets()}copy(e,t){if(super.copy(e,t),e.morphTargetInfluences!==void 0)this.morphTargetInfluences=e.morphTargetInfluences.slice();else this.morphTargetInfluences=void 0;if(e.morphTargetDictionary!==void 0)this.morphTargetDictionary=Object.assign({},e.morphTargetDictionary);else this.morphTargetDictionary=void 0;return this.material=Array.isArray(e.material)?e.material.slice():e.material,this.geometry=e.geometry,this}intersectsFrustum(e){return e.intersectsObject(this)}raycast(e,t){let n=this.geometry,i=this.matrixWorld,s=e.params.Points.threshold,r=n.drawRange;if(n.boundingSphere===null)n.computeBoundingSphere();if(Zr.copy(n.boundingSphere),Zr.applyMatrix4(i),Zr.radius+=s,e.ray.intersectsSphere(Zr)===!1)return;Lc.copy(i).invert(),po.copy(e.ray).applyMatrix4(Lc);let a=s/((this.scale.x+this.scale.y+this.scale.z)/3),o=a*a,l=n.index,h=n.attributes.position;if(l!==null){let d=Math.max(0,r.start),u=Math.min(l.count,r.start+r.count);for(let f=d,_=u;f<_;f++){let S=l.getX(f);Yr.fromBufferAttribute(h,S),Nc(Yr,S,o,i,e,t,this)}}else{let d=Math.max(0,r.start),u=Math.min(h.count,r.start+r.count);for(let f=d,_=u;f<_;f++)Yr.fromBufferAttribute(h,f),Nc(Yr,f,o,i,e,t,this)}}updateMorphTargets(){let t=this.geometry.morphAttributes,n=Object.keys(t);if(n.length>0){let i=t[n[0]];if(i!==void 0){this.morphTargetInfluences=[],this.morphTargetDictionary={};for(let s=0,r=i.length;s<r;s++){let a=i[s].name||String(s);this.morphTargetInfluences.push(0),this.morphTargetDictionary[a]=s}}}}}function Nc(e,t,n,i,s,r,a){let o=po.distanceSqToPoint(e);if(o<n){let l=new C;po.closestPointToPoint(e,l),l.applyMatrix4(i);let c=s.ray.origin.distanceTo(l);if(c<s.near||c>s.far)return;r.push({distance:c,distanceToRay:Math.sqrt(o),point:l,index:t,face:null,faceIndex:null,barycoord:null,object:a})}}class _a extends $t{constructor(e=[],t=301,n,i,s,r,a,o,l,c){super(e,t,n,i,s,r,a,o,l,c);this.isCubeTexture=!0,this.flipY=!1}get images(){return this.image}set images(e){this.image=e}}class ur extends $t{constructor(e,t,n,i,s,r,a,o,l){super(e,t,n,i,s,r,a,o,l);this.isCanvasTexture=!0,this.needsUpdate=!0}}class Ri extends $t{constructor(e,t,n=1014,i,s,r,a=1003,o=1003,l,c=1026,h=1){if(c!==1026&&c!==1027)throw Error("THREE.DepthTexture: format must be either THREE.DepthFormat or THREE.DepthStencilFormat");let d={width:e,height:t,depth:h};super(d,i,s,r,a,o,c,n,l);this.isDepthTexture=!0,this.flipY=!1,this.generateMipmaps=!1,this.compareFunction=null}copy(e){return super.copy(e),this.source=new or(Object.assign({},e.image)),this.compareFunction=e.compareFunction,this}toJSON(e){let t=super.toJSON(e);return t.compareFunction=this.compareFunction,t}}class xa extends Ri{constructor(e,t=1014,n=301,i,s,r=1003,a=1003,o,l=1026){let c={width:e,height:e,depth:1},h=[c,c,c,c,c,c];super(e,e,t,n,i,s,r,a,o,l);this.image=h,this.isCubeDepthTexture=!0,this.isCubeTexture=!0}get images(){return this.image}set images(e){this.image=e}}class va extends $t{constructor(e=null){super();this.sourceTexture=e,this.isExternalTexture=!0}copy(e){return super.copy(e),this.sourceTexture=e.sourceTexture,this}}class Ps extends rn{constructor(e=1,t=1,n=1,i=1,s=1,r=1){super();this.type="BoxGeometry",this.parameters={width:e,height:t,depth:n,widthSegments:i,heightSegments:s,depthSegments:r};let a=this;i=Math.floor(i),s=Math.floor(s),r=Math.floor(r);let o=[],l=[],c=[],h=[],d=0,u=0;f("z","y","x",-1,-1,n,t,e,r,s,0),f("z","y","x",1,-1,n,t,-e,r,s,1),f("x","z","y",1,1,e,n,t,i,r,2),f("x","z","y",1,-1,e,n,-t,i,r,3),f("x","y","z",1,-1,e,t,n,i,s,4),f("x","y","z",-1,-1,e,t,-n,i,s,5),this.setIndex(o),this.setAttribute("position",new Lt(l,3)),this.setAttribute("normal",new Lt(c,3)),this.setAttribute("uv",new Lt(h,2));function f(_,S,p,m,b,w,y,E,R,g,M){let I=w/R,O=y/g,N=w/2,G=y/2,j=E/2,A=R+1,X=g+1,Y=0,z=0,le=new C;for(let W=0;W<X;W++){let Z=W*O-G;for(let se=0;se<A;se++){let Re=se*I-N;le[_]=Re*m,le[S]=Z*b,le[p]=j,l.push(le.x,le.y,le.z),le[_]=0,le[S]=0,le[p]=E>0?1:-1,c.push(le.x,le.y,le.z),h.push(se/R),h.push(1-W/g),Y+=1}}for(let W=0;W<g;W++)for(let Z=0;Z<R;Z++){let se=d+Z+A*W,Re=d+Z+A*(W+1),J=d+(Z+1)+A*(W+1),ie=d+(Z+1)+A*W;o.push(se,Re,ie),o.push(Re,J,ie),z+=6}a.addGroup(u,z,M),u+=z,d+=Y}}copy(e){return super.copy(e),this.parameters=Object.assign({},e.parameters),this}static fromJSON(e){return new Ps(e.width,e.height,e.depth,e.widthSegments,e.heightSegments,e.depthSegments)}}class dr extends rn{constructor(e=1,t=1,n=1,i=32,s=1,r=!1,a=0,o=Math.PI*2){super();this.type="CylinderGeometry",this.parameters={radiusTop:e,radiusBottom:t,height:n,radialSegments:i,heightSegments:s,openEnded:r,thetaStart:a,thetaLength:o};let l=this;i=Math.floor(i),s=Math.floor(s);let c=[],h=[],d=[],u=[],f=0,_=[],S=n/2,p=0;if(m(),r===!1){if(e>0)b(!0);if(t>0)b(!1)}this.setIndex(c),this.setAttribute("position",new Lt(h,3)),this.setAttribute("normal",new Lt(d,3)),this.setAttribute("uv",new Lt(u,2));function m(){let w=new C,y=new C,E=0,R=(t-e)/n;for(let g=0;g<=s;g++){let M=[],I=g/s,O=I*(t-e)+e;for(let N=0;N<=i;N++){let G=N/i,j=G*o+a,A=Math.sin(j),X=Math.cos(j);y.x=O*A,y.y=-I*n+S,y.z=O*X,h.push(y.x,y.y,y.z),w.set(A,R,X).normalize(),d.push(w.x,w.y,w.z),u.push(G,1-I),M.push(f++)}_.push(M)}for(let g=0;g<i;g++)for(let M=0;M<s;M++){let I=_[M][g],O=_[M+1][g],N=_[M+1][g+1],G=_[M][g+1];if(e>0||M!==0)c.push(I,O,G),E+=3;if(t>0||M!==s-1)c.push(O,N,G),E+=3}l.addGroup(p,E,0),p+=E}function b(w){let y=f,E=new ye,R=new C,g=0,M=w===!0?e:t,I=w===!0?1:-1;for(let N=1;N<=i;N++)h.push(0,S*I,0),d.push(0,I,0),u.push(0.5,0.5),f++;let O=f;for(let N=0;N<=i;N++){let j=N/i*o+a,A=Math.cos(j),X=Math.sin(j);R.x=M*X,R.y=S*I,R.z=M*A,h.push(R.x,R.y,R.z),d.push(0,I,0),E.x=A*0.5+0.5,E.y=X*0.5*I+0.5,u.push(E.x,E.y),f++}for(let N=0;N<i;N++){let G=y+N,j=O+N;if(w===!0)c.push(j,j+1,G);else c.push(j+1,j,G);g+=3}l.addGroup(p,g,w===!0?1:2),p+=g}}copy(e){return super.copy(e),this.parameters=Object.assign({},e.parameters),this}static fromJSON(e){return new dr(e.radiusTop,e.radiusBottom,e.height,e.radialSegments,e.heightSegments,e.openEnded,e.thetaStart,e.thetaLength)}}class Pn{constructor(){this.type="Curve",this.arcLengthDivisions=200,this.needsUpdate=!1,this.cacheArcLengths=null}getPoint(){Ye("Curve: .getPoint() not implemented.")}getPointAt(e,t){let n=this.getUtoTmapping(e);return this.getPoint(n,t)}getPoints(e=5){let t=[];for(let n=0;n<=e;n++)t.push(this.getPoint(n/e));return t}getSpacedPoints(e=5){let t=[];for(let n=0;n<=e;n++)t.push(this.getPointAt(n/e));return t}getLength(){let e=this.getLengths();return e[e.length-1]}getLengths(e=this.arcLengthDivisions){if(this.cacheArcLengths&&this.cacheArcLengths.length===e+1&&!this.needsUpdate)return this.cacheArcLengths;this.needsUpdate=!1;let t=[],n,i=this.getPoint(0),s=0;t.push(0);for(let r=1;r<=e;r++)n=this.getPoint(r/e),s+=n.distanceTo(i),t.push(s),i=n;return this.cacheArcLengths=t,t}updateArcLengths(){this.needsUpdate=!0,this.getLengths()}getUtoTmapping(e,t=null){let n=this.getLengths(),i=0,s=n.length,r;if(t)r=t;else r=e*n[s-1];let a=0,o=s-1,l;while(a<=o)if(i=Math.floor(a+(o-a)/2),l=n[i]-r,l<0)a=i+1;else if(l>0)o=i-1;else{o=i;break}if(i=o,n[i]===r)return i/(s-1);let c=n[i],d=n[i+1]-c,u=(r-c)/d;return(i+u)/(s-1)}getTangent(e,t){let i=e-0.0001,s=e+0.0001;if(i<0)i=0;if(s>1)s=1;let r=this.getPoint(i),a=this.getPoint(s),o=t||(r.isVector2?new ye:new C);return o.copy(a).sub(r).normalize(),o}getTangentAt(e,t){let n=this.getUtoTmapping(e);return this.getTangent(n,t)}computeFrenetFrames(e,t=!1){let n=new C,i=[],s=[],r=[],a=new C,o=new Rt;for(let u=0;u<=e;u++){let f=u/e;i[u]=this.getTangentAt(f,new C)}s[0]=new C,r[0]=new C;let l=Number.MAX_VALUE,c=Math.abs(i[0].x),h=Math.abs(i[0].y),d=Math.abs(i[0].z);if(c<=l)l=c,n.set(1,0,0);if(h<=l)l=h,n.set(0,1,0);if(d<=l)n.set(0,0,1);a.crossVectors(i[0],n).normalize(),s[0].crossVectors(i[0],a),r[0].crossVectors(i[0],s[0]);for(let u=1;u<=e;u++){if(s[u]=s[u-1].clone(),r[u]=r[u-1].clone(),a.crossVectors(i[u-1],i[u]),a.length()>Number.EPSILON){a.normalize();let f=Math.acos(dt(i[u-1].dot(i[u]),-1,1));s[u].applyMatrix4(o.makeRotationAxis(a,f))}r[u].crossVectors(i[u],s[u])}if(t===!0){let u=Math.acos(dt(s[0].dot(s[e]),-1,1));if(u/=e,i[0].dot(a.crossVectors(s[0],s[e]))>0)u=-u;for(let f=1;f<=e;f++)s[f].applyMatrix4(o.makeRotationAxis(i[f],u*f)),r[f].crossVectors(i[f],s[f])}return{tangents:i,normals:s,binormals:r}}clone(){return new this.constructor().copy(this)}copy(e){return this.arcLengthDivisions=e.arcLengthDivisions,this.cacheArcLengths=null,this}toJSON(){let e={metadata:{version:4.7,type:"Curve",generator:"Curve.toJSON"}};return e.arcLengthDivisions=this.arcLengthDivisions,e.type=this.type,e}fromJSON(e){return this.arcLengthDivisions=e.arcLengthDivisions,this.cacheArcLengths=null,this}}class fr extends Pn{constructor(e=0,t=0,n=1,i=1,s=0,r=Math.PI*2,a=!1,o=0){super();this.isEllipseCurve=!0,this.type="EllipseCurve",this.aX=e,this.aY=t,this.xRadius=n,this.yRadius=i,this.aStartAngle=s,this.aEndAngle=r,this.aClockwise=a,this.aRotation=o}getPoint(e,t=new ye){let n=t,i=Math.PI*2,s=this.aEndAngle-this.aStartAngle,r=Math.abs(s)<Number.EPSILON;while(s<0)s+=i;while(s>i)s-=i;if(s<Number.EPSILON)if(r)s=0;else s=i;if(this.aClockwise===!0&&!r)if(s===i)s=-i;else s=s-i;let a=this.aStartAngle+e*s,o=this.aX+this.xRadius*Math.cos(a),l=this.aY+this.yRadius*Math.sin(a);if(this.aRotation!==0){let c=Math.cos(this.aRotation),h=Math.sin(this.aRotation),d=o-this.aX,u=l-this.aY;o=d*c-u*h+this.aX,l=d*h+u*c+this.aY}return n.set(o,l)}copy(e){return super.copy(e),this.aX=e.aX,this.aY=e.aY,this.xRadius=e.xRadius,this.yRadius=e.yRadius,this.aStartAngle=e.aStartAngle,this.aEndAngle=e.aEndAngle,this.aClockwise=e.aClockwise,this.aRotation=e.aRotation,this}toJSON(){let e=super.toJSON();return e.aX=this.aX,e.aY=this.aY,e.xRadius=this.xRadius,e.yRadius=this.yRadius,e.aStartAngle=this.aStartAngle,e.aEndAngle=this.aEndAngle,e.aClockwise=this.aClockwise,e.aRotation=this.aRotation,e}fromJSON(e){return super.fromJSON(e),this.aX=e.aX,this.aY=e.aY,this.xRadius=e.xRadius,this.yRadius=e.yRadius,this.aStartAngle=e.aStartAngle,this.aEndAngle=e.aEndAngle,this.aClockwise=e.aClockwise,this.aRotation=e.aRotation,this}}class Rl extends fr{constructor(e,t,n,i,s,r){super(e,t,n,n,i,s,r);this.isArcCurve=!0,this.type="ArcCurve"}}function Cl(){let e=0,t=0,n=0,i=0;function s(r,a,o,l){e=r,t=o,n=-3*r+3*a-2*o-l,i=2*r-2*a+o+l}return{initCatmullRom:function(r,a,o,l,c){s(a,o,c*(o-r),c*(l-a))},initNonuniformCatmullRom:function(r,a,o,l,c,h,d){let u=(a-r)/c-(o-r)/(c+h)+(o-a)/h,f=(o-a)/h-(l-a)/(h+d)+(l-o)/d;u*=h,f*=h,s(a,o,u,f)},calc:function(r){let a=r*r,o=a*r;return e+t*r+n*a+i*o}}}var Dc=new C,Uc=new C,co=new Cl,ho=new Cl,uo=new Cl;class Pl extends Pn{constructor(e=[],t=!1,n="centripetal",i=0.5){super();this.isCatmullRomCurve3=!0,this.type="CatmullRomCurve3",this.points=e,this.closed=t,this.curveType=n,this.tension=i}getPoint(e,t=new C){let n=t,i=this.points,s=i.length,r=(s-(this.closed?0:1))*e,a=Math.floor(r),o=r-a;if(this.closed)a+=a>0?0:(Math.floor(Math.abs(a)/s)+1)*s;else if(o===0&&a===s-1)a=s-2,o=1;let l,c;if(this.closed||a>0)l=i[(a-1)%s];else Uc.subVectors(i[0],i[1]).add(i[0]),l=Uc;let h=i[a%s],d=i[(a+1)%s];if(this.closed||a+2<s)c=i[(a+2)%s];else Dc.subVectors(i[s-1],i[s-2]).add(i[s-1]),c=Dc;if(this.curveType==="centripetal"||this.curveType==="chordal"){let u=this.curveType==="chordal"?0.5:0.25,f=Math.pow(l.distanceToSquared(h),u),_=Math.pow(h.distanceToSquared(d),u),S=Math.pow(d.distanceToSquared(c),u);if(_<0.0001)_=1;if(f<0.0001)f=_;if(S<0.0001)S=_;co.initNonuniformCatmullRom(l.x,h.x,d.x,c.x,f,_,S),ho.initNonuniformCatmullRom(l.y,h.y,d.y,c.y,f,_,S),uo.initNonuniformCatmullRom(l.z,h.z,d.z,c.z,f,_,S)}else if(this.curveType==="catmullrom")co.initCatmullRom(l.x,h.x,d.x,c.x,this.tension),ho.initCatmullRom(l.y,h.y,d.y,c.y,this.tension),uo.initCatmullRom(l.z,h.z,d.z,c.z,this.tension);return n.set(co.calc(o),ho.calc(o),uo.calc(o)),n}copy(e){super.copy(e),this.points=[];for(let t=0,n=e.points.length;t<n;t++){let i=e.points[t];this.points.push(i.clone())}return this.closed=e.closed,this.curveType=e.curveType,this.tension=e.tension,this}toJSON(){let e=super.toJSON();e.points=[];for(let t=0,n=this.points.length;t<n;t++){let i=this.points[t];e.points.push(i.toArray())}return e.closed=this.closed,e.curveType=this.curveType,e.tension=this.tension,e}fromJSON(e){super.fromJSON(e),this.points=[];for(let t=0,n=e.points.length;t<n;t++){let i=e.points[t];this.points.push(new C().fromArray(i))}return this.closed=e.closed,this.curveType=e.curveType,this.tension=e.tension,this}}function Fc(e,t,n,i,s){let r=(i-t)*0.5,a=(s-n)*0.5,o=e*e,l=e*o;return(2*n-2*i+r+a)*l+(-3*n+3*i-2*r-a)*o+r*e+n}function Wd(e,t){let n=1-e;return n*n*t}function Vd(e,t){return 2*(1-e)*e*t}function Xd(e,t){return e*e*t}function $s(e,t,n,i){return Wd(e,t)+Vd(e,n)+Xd(e,i)}function qd(e,t){let n=1-e;return n*n*n*t}function Zd(e,t){let n=1-e;return 3*n*n*e*t}function Yd(e,t){return 3*(1-e)*e*e*t}function Jd(e,t){return e*e*e*t}function Ks(e,t,n,i,s){return qd(e,t)+Zd(e,n)+Yd(e,i)+Jd(e,s)}class ya extends Pn{constructor(e=new ye,t=new ye,n=new ye,i=new ye){super();this.isCubicBezierCurve=!0,this.type="CubicBezierCurve",this.v0=e,this.v1=t,this.v2=n,this.v3=i}getPoint(e,t=new ye){let n=t,i=this.v0,s=this.v1,r=this.v2,a=this.v3;return n.set(Ks(e,i.x,s.x,r.x,a.x),Ks(e,i.y,s.y,r.y,a.y)),n}copy(e){return super.copy(e),this.v0.copy(e.v0),this.v1.copy(e.v1),this.v2.copy(e.v2),this.v3.copy(e.v3),this}toJSON(){let e=super.toJSON();return e.v0=this.v0.toArray(),e.v1=this.v1.toArray(),e.v2=this.v2.toArray(),e.v3=this.v3.toArray(),e}fromJSON(e){return super.fromJSON(e),this.v0.fromArray(e.v0),this.v1.fromArray(e.v1),this.v2.fromArray(e.v2),this.v3.fromArray(e.v3),this}}class Is extends Pn{constructor(e=new C,t=new C,n=new C,i=new C){super();this.isCubicBezierCurve3=!0,this.type="CubicBezierCurve3",this.v0=e,this.v1=t,this.v2=n,this.v3=i}getPoint(e,t=new C){let n=t,i=this.v0,s=this.v1,r=this.v2,a=this.v3;return n.set(Ks(e,i.x,s.x,r.x,a.x),Ks(e,i.y,s.y,r.y,a.y),Ks(e,i.z,s.z,r.z,a.z)),n}copy(e){return super.copy(e),this.v0.copy(e.v0),this.v1.copy(e.v1),this.v2.copy(e.v2),this.v3.copy(e.v3),this}toJSON(){let e=super.toJSON();return e.v0=this.v0.toArray(),e.v1=this.v1.toArray(),e.v2=this.v2.toArray(),e.v3=this.v3.toArray(),e}fromJSON(e){return super.fromJSON(e),this.v0.fromArray(e.v0),this.v1.fromArray(e.v1),this.v2.fromArray(e.v2),this.v3.fromArray(e.v3),this}}class Sa extends Pn{constructor(e=new ye,t=new ye){super();this.isLineCurve=!0,this.type="LineCurve",this.v1=e,this.v2=t}getPoint(e,t=new ye){let n=t;if(e===1)n.copy(this.v2);else n.copy(this.v2).sub(this.v1),n.multiplyScalar(e).add(this.v1);return n}getPointAt(e,t){return this.getPoint(e,t)}getTangent(e,t=new ye){return t.subVectors(this.v2,this.v1).normalize()}getTangentAt(e,t){return this.getTangent(e,t)}copy(e){return super.copy(e),this.v1.copy(e.v1),this.v2.copy(e.v2),this}toJSON(){let e=super.toJSON();return e.v1=this.v1.toArray(),e.v2=this.v2.toArray(),e}fromJSON(e){return super.fromJSON(e),this.v1.fromArray(e.v1),this.v2.fromArray(e.v2),this}}class Il extends Pn{constructor(e=new C,t=new C){super();this.isLineCurve3=!0,this.type="LineCurve3",this.v1=e,this.v2=t}getPoint(e,t=new C){let n=t;if(e===1)n.copy(this.v2);else n.copy(this.v2).sub(this.v1),n.multiplyScalar(e).add(this.v1);return n}getPointAt(e,t){return this.getPoint(e,t)}getTangent(e,t=new C){return t.subVectors(this.v2,this.v1).normalize()}getTangentAt(e,t){return this.getTangent(e,t)}copy(e){return super.copy(e),this.v1.copy(e.v1),this.v2.copy(e.v2),this}toJSON(){let e=super.toJSON();return e.v1=this.v1.toArray(),e.v2=this.v2.toArray(),e}fromJSON(e){return super.fromJSON(e),this.v1.fromArray(e.v1),this.v2.fromArray(e.v2),this}}class Ma extends Pn{constructor(e=new ye,t=new ye,n=new ye){super();this.isQuadraticBezierCurve=!0,this.type="QuadraticBezierCurve",this.v0=e,this.v1=t,this.v2=n}getPoint(e,t=new ye){let n=t,i=this.v0,s=this.v1,r=this.v2;return n.set($s(e,i.x,s.x,r.x),$s(e,i.y,s.y,r.y)),n}copy(e){return super.copy(e),this.v0.copy(e.v0),this.v1.copy(e.v1),this.v2.copy(e.v2),this}toJSON(){let e=super.toJSON();return e.v0=this.v0.toArray(),e.v1=this.v1.toArray(),e.v2=this.v2.toArray(),e}fromJSON(e){return super.fromJSON(e),this.v0.fromArray(e.v0),this.v1.fromArray(e.v1),this.v2.fromArray(e.v2),this}}class ba extends Pn{constructor(e=new C,t=new C,n=new C){super();this.isQuadraticBezierCurve3=!0,this.type="QuadraticBezierCurve3",this.v0=e,this.v1=t,this.v2=n}getPoint(e,t=new C){let n=t,i=this.v0,s=this.v1,r=this.v2;return n.set($s(e,i.x,s.x,r.x),$s(e,i.y,s.y,r.y),$s(e,i.z,s.z,r.z)),n}copy(e){return super.copy(e),this.v0.copy(e.v0),this.v1.copy(e.v1),this.v2.copy(e.v2),this}toJSON(){let e=super.toJSON();return e.v0=this.v0.toArray(),e.v1=this.v1.toArray(),e.v2=this.v2.toArray(),e}fromJSON(e){return super.fromJSON(e),this.v0.fromArray(e.v0),this.v1.fromArray(e.v1),this.v2.fromArray(e.v2),this}}class wa extends Pn{constructor(e=[]){super();this.isSplineCurve=!0,this.type="SplineCurve",this.points=e}getPoint(e,t=new ye){let n=t,i=this.points,s=(i.length-1)*e,r=Math.floor(s),a=s-r,o=i[r===0?r:r-1],l=i[r],c=i[r>i.length-2?i.length-1:r+1],h=i[r>i.length-3?i.length-1:r+2];return n.set(Fc(a,o.x,l.x,c.x,h.x),Fc(a,o.y,l.y,c.y,h.y)),n}copy(e){super.copy(e),this.points=[];for(let t=0,n=e.points.length;t<n;t++){let i=e.points[t];this.points.push(i.clone())}return this}toJSON(){let e=super.toJSON();e.points=[];for(let t=0,n=this.points.length;t<n;t++){let i=this.points[t];e.points.push(i.toArray())}return e}fromJSON(e){super.fromJSON(e),this.points=[];for(let t=0,n=e.points.length;t<n;t++){let i=e.points[t];this.points.push(new ye().fromArray(i))}return this}}var ea=Object.freeze({__proto__:null,ArcCurve:Rl,CatmullRomCurve3:Pl,CubicBezierCurve:ya,CubicBezierCurve3:Is,EllipseCurve:fr,LineCurve:Sa,LineCurve3:Il,QuadraticBezierCurve:Ma,QuadraticBezierCurve3:ba,SplineCurve:wa});class Ll extends Pn{constructor(){super();this.type="CurvePath",this.curves=[],this.autoClose=!1,this.cacheLengths=null}add(e){this.curves.push(e)}closePath(){let e=this.curves[0].getPoint(0),t=this.curves[this.curves.length-1].getPoint(1);if(!e.equals(t)){let n=e.isVector2===!0?"LineCurve":"LineCurve3";this.curves.push(new ea[n](t,e))}return this}getPoint(e,t){let n=e*this.getLength(),i=this.getCurveLengths(),s=0;while(s<i.length){if(i[s]>=n){let r=i[s]-n,a=this.curves[s],o=a.getLength(),l=o===0?0:1-r/o;return a.getPointAt(l,t)}s++}return null}getLength(){let e=this.getCurveLengths();return e[e.length-1]}updateArcLengths(){this.needsUpdate=!0,this.cacheLengths=null,this.getCurveLengths()}getCurveLengths(){if(this.cacheLengths&&this.cacheLengths.length===this.curves.length)return this.cacheLengths;let e=[],t=0;for(let n=0,i=this.curves.length;n<i;n++)t+=this.curves[n].getLength(),e.push(t);return this.cacheLengths=e,e}getSpacedPoints(e=40){let t=[];for(let n=0;n<=e;n++)t.push(this.getPoint(n/e));if(this.autoClose)t.push(t[0]);return t}getPoints(e=12){let t=[],n;for(let i=0,s=this.curves;i<s.length;i++){let r=s[i],a=r.isEllipseCurve?e*2:r.isLineCurve||r.isLineCurve3?1:r.isSplineCurve?e*r.points.length:e,o=r.getPoints(a);for(let l=0;l<o.length;l++){let c=o[l];if(n&&n.equals(c))continue;t.push(c),n=c}}if(this.autoClose&&t.length>1&&!t[t.length-1].equals(t[0]))t.push(t[0]);return t}copy(e){super.copy(e),this.curves=[];for(let t=0,n=e.curves.length;t<n;t++){let i=e.curves[t];this.curves.push(i.clone())}return this.autoClose=e.autoClose,this.cacheLengths=null,this}toJSON(){let e=super.toJSON();e.autoClose=this.autoClose,e.curves=[];for(let t=0,n=this.curves.length;t<n;t++){let i=this.curves[t];e.curves.push(i.toJSON())}return e}fromJSON(e){super.fromJSON(e),this.autoClose=e.autoClose,this.curves=[];for(let t=0,n=e.curves.length;t<n;t++){let i=e.curves[t];this.curves.push(new ea[i.type]().fromJSON(i))}return this.cacheLengths=null,this}}class ta extends Ll{constructor(e){super();if(this.type="Path",this.currentPoint=new ye,e)this.setFromPoints(e)}setFromPoints(e){this.moveTo(e[0].x,e[0].y);for(let t=1,n=e.length;t<n;t++)this.lineTo(e[t].x,e[t].y);return this}moveTo(e,t){return this.currentPoint.set(e,t),this}lineTo(e,t){let n=new Sa(this.currentPoint.clone(),new ye(e,t));return this.curves.push(n),this.currentPoint.set(e,t),this}quadraticCurveTo(e,t,n,i){let s=new Ma(this.currentPoint.clone(),new ye(e,t),new ye(n,i));return this.curves.push(s),this.currentPoint.set(n,i),this}bezierCurveTo(e,t,n,i,s,r){let a=new ya(this.currentPoint.clone(),new ye(e,t),new ye(n,i),new ye(s,r));return this.curves.push(a),this.currentPoint.set(s,r),this}splineThru(e){let t=[this.currentPoint.clone()].concat(e),n=new wa(t);return this.curves.push(n),this.currentPoint.copy(e[e.length-1]),this}arc(e,t,n,i,s,r){let a=this.currentPoint.x,o=this.currentPoint.y;return this.absarc(e+a,t+o,n,i,s,r),this}absarc(e,t,n,i,s,r){return this.absellipse(e,t,n,n,i,s,r),this}ellipse(e,t,n,i,s,r,a,o){let l=this.currentPoint.x,c=this.currentPoint.y;return this.absellipse(e+l,t+c,n,i,s,r,a,o),this}absellipse(e,t,n,i,s,r,a,o){let l=new fr(e,t,n,i,s,r,a,o);if(this.curves.length>0){let h=l.getPoint(0);if(!h.equals(this.currentPoint))this.lineTo(h.x,h.y)}this.curves.push(l);let c=l.getPoint(1);return this.currentPoint.copy(c),this}copy(e){return super.copy(e),this.currentPoint.copy(e.currentPoint),this}toJSON(){let e=super.toJSON();return e.currentPoint=this.currentPoint.toArray(),e}fromJSON(e){return super.fromJSON(e),this.currentPoint.fromArray(e.currentPoint),this}}class Ls extends ta{constructor(e){super(e);this.uuid=Yi(),this.type="Shape",this.holes=[]}getPointsHoles(e){let t=[];for(let n=0,i=this.holes.length;n<i;n++)t[n]=this.holes[n].getPoints(e);return t}extractPoints(e){return{shape:this.getPoints(e),holes:this.getPointsHoles(e)}}copy(e){super.copy(e),this.holes=[];for(let t=0,n=e.holes.length;t<n;t++){let i=e.holes[t];this.holes.push(i.clone())}return this}toJSON(){let e=super.toJSON();e.uuid=this.uuid,e.holes=[];for(let t=0,n=this.holes.length;t<n;t++){let i=this.holes[t];e.holes.push(i.toJSON())}return e}fromJSON(e){super.fromJSON(e),this.uuid=e.uuid,this.holes=[];for(let t=0,n=e.holes.length;t<n;t++){let i=e.holes[t];this.holes.push(new ta().fromJSON(i))}return this}}function $d(e,t,n=2){let i=t&&t.length,s=i?t[0]*n:e.length,r=Qh(e,0,s,n,!0),a=[];if(!r||r.next===r.prev)return a;let o,l,c;if(i)r=tf(e,t,r,n);if(e.length>80*n){o=e[0],l=e[1];let h=o,d=l;for(let u=n;u<s;u+=n){let f=e[u],_=e[u+1];if(f<o)o=f;if(_<l)l=_;if(f>h)h=f;if(_>d)d=_}c=Math.max(h-o,d-l),c=c!==0?32767/c:0}return js(r,a,n,o,l,c,0),a}function Qh(e,t,n,i,s){let r;if(s===ff(e,t,n,i)>0)for(let a=t;a<n;a+=i)r=Oc(a/i|0,e[a],e[a+1],r);else for(let a=n-i;a>=t;a-=i)r=Oc(a/i|0,e[a],e[a+1],r);if(r&&bs(r,r.next))tr(r),r=r.next;return r}function Wi(e,t){if(!e)return e;if(!t)t=e;let n=e,i;do if(i=!1,!n.steiner&&(bs(n,n.next)||Bt(n.prev,n,n.next)===0)){if(tr(n),n=t=n.prev,n===n.next)break;i=!0}else n=n.next;while(i||n!==t);return t}function js(e,t,n,i,s,r,a){if(!e)return;if(!a&&r)of(e,i,s,r);let o=e;while(e.prev!==e.next){let l=e.prev,c=e.next;if(r?Qd(e,i,s,r):Kd(e)){t.push(l.i,e.i,c.i),tr(e),e=c.next,o=c.next;continue}if(e=c,e===o){if(!a)js(Wi(e),t,n,i,s,r,1);else if(a===1)e=jd(Wi(e),t),js(e,t,n,i,s,r,2);else if(a===2)ef(e,t,n,i,s,r);break}}}function Kd(e){let t=e.prev,n=e,i=e.next;if(Bt(t,n,i)>=0)return!1;let s=t.x,r=n.x,a=i.x,o=t.y,l=n.y,c=i.y,h=Math.min(s,r,a),d=Math.min(o,l,c),u=Math.max(s,r,a),f=Math.max(o,l,c),_=i.next;while(_!==t){if(_.x>=h&&_.x<=u&&_.y>=d&&_.y<=f&&Zs(s,o,r,l,a,c,_.x,_.y)&&Bt(_.prev,_,_.next)>=0)return!1;_=_.next}return!0}function Qd(e,t,n,i){let s=e.prev,r=e,a=e.next;if(Bt(s,r,a)>=0)return!1;let o=s.x,l=r.x,c=a.x,h=s.y,d=r.y,u=a.y,f=Math.min(o,l,c),_=Math.min(h,d,u),S=Math.max(o,l,c),p=Math.max(h,d,u),m=mo(f,_,t,n,i),b=mo(S,p,t,n,i),{prevZ:w,nextZ:y}=e;while(w&&w.z>=m&&y&&y.z<=b){if(w.x>=f&&w.x<=S&&w.y>=_&&w.y<=p&&w!==s&&w!==a&&Zs(o,h,l,d,c,u,w.x,w.y)&&Bt(w.prev,w,w.next)>=0)return!1;if(w=w.prevZ,y.x>=f&&y.x<=S&&y.y>=_&&y.y<=p&&y!==s&&y!==a&&Zs(o,h,l,d,c,u,y.x,y.y)&&Bt(y.prev,y,y.next)>=0)return!1;y=y.nextZ}while(w&&w.z>=m){if(w.x>=f&&w.x<=S&&w.y>=_&&w.y<=p&&w!==s&&w!==a&&Zs(o,h,l,d,c,u,w.x,w.y)&&Bt(w.prev,w,w.next)>=0)return!1;w=w.prevZ}while(y&&y.z<=b){if(y.x>=f&&y.x<=S&&y.y>=_&&y.y<=p&&y!==s&&y!==a&&Zs(o,h,l,d,c,u,y.x,y.y)&&Bt(y.prev,y,y.next)>=0)return!1;y=y.nextZ}return!0}function jd(e,t){let n=e;do{let i=n.prev,s=n.next.next;if(!bs(i,s)&&eu(i,n,n.next,s)&&er(i,s)&&er(s,i))t.push(i.i,n.i,s.i),tr(n),tr(n.next),n=e=s;n=n.next}while(n!==e);return Wi(n)}function ef(e,t,n,i,s,r){let a=e;do{let o=a.next.next;while(o!==a.prev){if(a.i!==o.i&&hf(a,o)){let l=tu(a,o);a=Wi(a,a.next),l=Wi(l,l.next),js(a,t,n,i,s,r,0),js(l,t,n,i,s,r,0);return}o=o.next}a=a.next}while(a!==e)}function tf(e,t,n,i){let s=[];for(let r=0,a=t.length;r<a;r++){let o=t[r]*i,l=r<a-1?t[r+1]*i:e.length,c=Qh(e,o,l,i,!1);if(c===c.next)c.steiner=!0;s.push(cf(c))}s.sort(nf);for(let r=0;r<s.length;r++)n=sf(s[r],n);return n}function nf(e,t){let n=e.x-t.x;if(n===0){if(n=e.y-t.y,n===0){let i=(e.next.y-e.y)/(e.next.x-e.x),s=(t.next.y-t.y)/(t.next.x-t.x);n=i-s}}return n}function sf(e,t){let n=rf(e,t);if(!n)return t;let i=tu(n,e);return Wi(i,i.next),Wi(n,n.next)}function rf(e,t){let n=t,{x:i,y:s}=e,r=-1/0,a;if(bs(e,n))return n;do{if(bs(e,n.next))return n.next;else if(s<=n.y&&s>=n.next.y&&n.next.y!==n.y){let d=n.x+(s-n.y)*(n.next.x-n.x)/(n.next.y-n.y);if(d<=i&&d>r){if(r=d,a=n.x<n.next.x?n:n.next,d===i)return a}}n=n.next}while(n!==t);if(!a)return null;let o=a,l=a.x,c=a.y,h=1/0;n=a;do{if(i>=n.x&&n.x>=l&&i!==n.x&&jh(s<c?i:r,s,l,c,s<c?r:i,s,n.x,n.y)){let d=Math.abs(s-n.y)/(i-n.x);if(er(n,e)&&(d<h||d===h&&(n.x>a.x||n.x===a.x&&af(a,n))))a=n,h=d}n=n.next}while(n!==o);return a}function af(e,t){return Bt(e.prev,e,t.prev)<0&&Bt(t.next,e,e.next)<0}function of(e,t,n,i){let s=e;do{if(s.z===0)s.z=mo(s.x,s.y,t,n,i);s.prevZ=s.prev,s.nextZ=s.next,s=s.next}while(s!==e);s.prevZ.nextZ=null,s.prevZ=null,lf(s)}function lf(e){let t,n=1;do{let i=e,s;e=null;let r=null;t=0;while(i){t++;let a=i,o=0;for(let c=0;c<n;c++)if(o++,a=a.nextZ,!a)break;let l=n;while(o>0||l>0&&a){if(o!==0&&(l===0||!a||i.z<=a.z))s=i,i=i.nextZ,o--;else s=a,a=a.nextZ,l--;if(r)r.nextZ=s;else e=s;s.prevZ=r,r=s}i=a}r.nextZ=null,n*=2}while(t>1);return e}function mo(e,t,n,i,s){return e=(e-n)*s|0,t=(t-i)*s|0,e=(e|e<<8)&16711935,e=(e|e<<4)&252645135,e=(e|e<<2)&858993459,e=(e|e<<1)&1431655765,t=(t|t<<8)&16711935,t=(t|t<<4)&252645135,t=(t|t<<2)&858993459,t=(t|t<<1)&1431655765,e|t<<1}function cf(e){let t=e,n=e;do{if(t.x<n.x||t.x===n.x&&t.y<n.y)n=t;t=t.next}while(t!==e);return n}function jh(e,t,n,i,s,r,a,o){return(s-a)*(t-o)>=(e-a)*(r-o)&&(e-a)*(i-o)>=(n-a)*(t-o)&&(n-a)*(r-o)>=(s-a)*(i-o)}function Zs(e,t,n,i,s,r,a,o){return!(e===a&&t===o)&&jh(e,t,n,i,s,r,a,o)}function hf(e,t){return e.next.i!==t.i&&e.prev.i!==t.i&&!uf(e,t)&&(er(e,t)&&er(t,e)&&df(e,t)&&(Bt(e.prev,e,t.prev)||Bt(e,t.prev,t))||bs(e,t)&&Bt(e.prev,e,e.next)>0&&Bt(t.prev,t,t.next)>0)}function Bt(e,t,n){return(t.y-e.y)*(n.x-t.x)-(t.x-e.x)*(n.y-t.y)}function bs(e,t){return e.x===t.x&&e.y===t.y}function eu(e,t,n,i){let s=$r(Bt(e,t,n)),r=$r(Bt(e,t,i)),a=$r(Bt(n,i,e)),o=$r(Bt(n,i,t));if(s!==r&&a!==o)return!0;if(s===0&&Jr(e,n,t))return!0;if(r===0&&Jr(e,i,t))return!0;if(a===0&&Jr(n,e,i))return!0;if(o===0&&Jr(n,t,i))return!0;return!1}function Jr(e,t,n){return t.x<=Math.max(e.x,n.x)&&t.x>=Math.min(e.x,n.x)&&t.y<=Math.max(e.y,n.y)&&t.y>=Math.min(e.y,n.y)}function $r(e){return e>0?1:e<0?-1:0}function uf(e,t){let n=e;do{if(n.i!==e.i&&n.next.i!==e.i&&n.i!==t.i&&n.next.i!==t.i&&eu(n,n.next,e,t))return!0;n=n.next}while(n!==e);return!1}function er(e,t){return Bt(e.prev,e,e.next)<0?Bt(e,t,e.next)>=0&&Bt(e,e.prev,t)>=0:Bt(e,t,e.prev)<0||Bt(e,e.next,t)<0}function df(e,t){let n=e,i=!1,s=(e.x+t.x)/2,r=(e.y+t.y)/2;do{if(n.y>r!==n.next.y>r&&n.next.y!==n.y&&s<(n.next.x-n.x)*(r-n.y)/(n.next.y-n.y)+n.x)i=!i;n=n.next}while(n!==e);return i}function tu(e,t){let n=go(e.i,e.x,e.y),i=go(t.i,t.x,t.y),s=e.next,r=t.prev;return e.next=t,t.prev=e,n.next=s,s.prev=n,i.next=n,n.prev=i,r.next=i,i.prev=r,i}function Oc(e,t,n,i){let s=go(e,t,n);if(!i)s.prev=s,s.next=s;else s.next=i.next,s.prev=i,i.next.prev=s,i.next=s;return s}function tr(e){if(e.next.prev=e.prev,e.prev.next=e.next,e.prevZ)e.prevZ.nextZ=e.nextZ;if(e.nextZ)e.nextZ.prevZ=e.prevZ}function go(e,t,n){return{i:e,x:t,y:n,prev:null,next:null,z:0,prevZ:null,nextZ:null,steiner:!1}}function ff(e,t,n,i){let s=0;for(let r=t,a=n-i;r<n;r+=i)s+=(e[a]-e[r])*(e[r+1]+e[a+1]),a=r;return s}class nu{static triangulate(e,t,n=2){return $d(e,t,n)}}class Gi{static area(e){let t=e.length,n=0;for(let i=t-1,s=0;s<t;i=s++)n+=e[i].x*e[s].y-e[s].x*e[i].y;return n*0.5}static isClockWise(e){return Gi.area(e)<0}static triangulateShape(e,t){let n=[],i=[],s=[];Bc(e),zc(n,e);let r=e.length;t.forEach(Bc);for(let o=0;o<t.length;o++)i.push(r),r+=t[o].length,zc(n,t[o]);let a=nu.triangulate(n,i);for(let o=0;o<a.length;o+=3)s.push(a.slice(o,o+3));return s}}function Bc(e){let t=e.length;if(t>2&&e[t-1].equals(e[0]))e.pop()}function zc(e,t){for(let n=0;n<t.length;n++)e.push(t[n].x),e.push(t[n].y)}class $i extends rn{constructor(e=new Ls([new ye(0.5,0.5),new ye(-0.5,0.5),new ye(-0.5,-0.5),new ye(0.5,-0.5)]),t={}){super();this.type="ExtrudeGeometry",this.parameters={shapes:e,options:t},e=Array.isArray(e)?e:[e];let n=this,i=[],s=[];for(let a=0,o=e.length;a<o;a++){let l=e[a];r(l)}this.setAttribute("position",new Lt(i,3)),this.setAttribute("uv",new Lt(s,2)),this.computeVertexNormals();function r(a){let o=[],l=t.curveSegments!==void 0?t.curveSegments:12,c=t.steps!==void 0?t.steps:1,h=t.depth!==void 0?t.depth:1,d=t.bevelEnabled!==void 0?t.bevelEnabled:!0,u=t.bevelThickness!==void 0?t.bevelThickness:0.2,f=t.bevelSize!==void 0?t.bevelSize:u-0.1,_=t.bevelOffset!==void 0?t.bevelOffset:0,S=t.bevelSegments!==void 0?t.bevelSegments:3,p=t.extrudePath,m=t.UVGenerator!==void 0?t.UVGenerator:pf,b,w=!1,y,E,R,g;if(p){b=p.getSpacedPoints(c),w=!0,d=!1;let ee=p.isCatmullRomCurve3?p.closed:!1;y=p.computeFrenetFrames(c,ee),E=new C,R=new C,g=new C}if(!d)S=0,u=0,f=0,_=0;let M=a.extractPoints(l),{shape:I,holes:O}=M;if(!Gi.isClockWise(I)){I=I.reverse();for(let ee=0,ce=O.length;ee<ce;ee++){let pe=O[ee];if(Gi.isClockWise(pe))O[ee]=pe.reverse()}}function G(ee){let Te=ee[0];for(let Ee=1;Ee<=ee.length;Ee++){let ze=Ee%ee.length,Fe=ee[ze],$e=Fe.x-Te.x,rt=Fe.y-Te.y,xt=$e*$e+rt*rt,D=Math.max(Math.abs(Fe.x),Math.abs(Fe.y),Math.abs(Te.x),Math.abs(Te.y)),Gt=0.000000000000000000010000000000000001*D*D;if(xt<=Gt){ee.splice(ze,1),Ee--;continue}Te=Fe}}G(I),O.forEach(G);let j=O.length,A=I;for(let ee=0;ee<j;ee++){let ce=O[ee];I=I.concat(ce)}function X(ee,ce,pe){if(!ce)Ke("ExtrudeGeometry: vec does not exist");return ee.clone().addScaledVector(ce,pe)}let Y=I.length;function z(ee,ce,pe){let Te,Ee,ze,Fe=ee.x-ce.x,$e=ee.y-ce.y,rt=pe.x-ee.x,xt=pe.y-ee.y,D=Fe*Fe+$e*$e,Gt=Fe*xt-$e*rt;if(Math.abs(Gt)>Number.EPSILON){let nt=Math.sqrt(D),Dt=Math.sqrt(rt*rt+xt*xt),xe=ce.x-$e/nt,St=ce.y+Fe/nt,We=pe.x-xt/Dt,Ze=pe.y+rt/Dt,Pt=((We-xe)*xt-(Ze-St)*rt)/(Fe*xt-$e*rt);Te=xe+Fe*Pt-ee.x,Ee=St+$e*Pt-ee.y;let T=Te*Te+Ee*Ee;if(T<=2)return new ye(Te,Ee);else ze=Math.sqrt(T/2)}else{let nt=!1;if(Fe>Number.EPSILON){if(rt>Number.EPSILON)nt=!0}else if(Fe<-Number.EPSILON){if(rt<-Number.EPSILON)nt=!0}else if(Math.sign($e)===Math.sign(xt))nt=!0;if(nt)Te=-$e,Ee=Fe,ze=Math.sqrt(D);else Te=Fe,Ee=$e,ze=Math.sqrt(D/2)}return new ye(Te/ze,Ee/ze)}let le=[];for(let ee=0,ce=A.length,pe=ce-1,Te=ee+1;ee<ce;ee++,pe++,Te++){if(pe===ce)pe=0;if(Te===ce)Te=0;le[ee]=z(A[ee],A[pe],A[Te])}let W=[],Z,se=le.concat();for(let ee=0,ce=j;ee<ce;ee++){let pe=O[ee];Z=[];for(let Te=0,Ee=pe.length,ze=Ee-1,Fe=Te+1;Te<Ee;Te++,ze++,Fe++){if(ze===Ee)ze=0;if(Fe===Ee)Fe=0;Z[Te]=z(pe[Te],pe[ze],pe[Fe])}W.push(Z),se=se.concat(Z)}let Re;if(S===0)Re=Gi.triangulateShape(A,O);else{let ee=[],ce=[];for(let pe=0;pe<S;pe++){let Te=pe/S,Ee=u*Math.cos(Te*Math.PI/2),ze=f*Math.sin(Te*Math.PI/2)+_;for(let Fe=0,$e=A.length;Fe<$e;Fe++){let rt=X(A[Fe],le[Fe],ze);if(be(rt.x,rt.y,-Ee),Te===0)ee.push(rt)}for(let Fe=0,$e=j;Fe<$e;Fe++){let rt=O[Fe];Z=W[Fe];let xt=[];for(let D=0,Gt=rt.length;D<Gt;D++){let nt=X(rt[D],Z[D],ze);if(be(nt.x,nt.y,-Ee),Te===0)xt.push(nt)}if(Te===0)ce.push(xt)}}Re=Gi.triangulateShape(ee,ce)}let J=Re.length,ie=f+_;for(let ee=0;ee<Y;ee++){let ce=d?X(I[ee],se[ee],ie):I[ee];if(!w)be(ce.x,ce.y,0);else R.copy(y.normals[0]).multiplyScalar(ce.x),E.copy(y.binormals[0]).multiplyScalar(ce.y),g.copy(b[0]).add(R).add(E),be(g.x,g.y,g.z)}for(let ee=1;ee<=c;ee++)for(let ce=0;ce<Y;ce++){let pe=d?X(I[ce],se[ce],ie):I[ce];if(!w)be(pe.x,pe.y,h/c*ee);else R.copy(y.normals[ee]).multiplyScalar(pe.x),E.copy(y.binormals[ee]).multiplyScalar(pe.y),g.copy(b[ee]).add(R).add(E),be(g.x,g.y,g.z)}for(let ee=S-1;ee>=0;ee--){let ce=ee/S,pe=u*Math.cos(ce*Math.PI/2),Te=f*Math.sin(ce*Math.PI/2)+_;for(let Ee=0,ze=A.length;Ee<ze;Ee++){let Fe=X(A[Ee],le[Ee],Te);be(Fe.x,Fe.y,h+pe)}for(let Ee=0,ze=O.length;Ee<ze;Ee++){let Fe=O[Ee];Z=W[Ee];for(let $e=0,rt=Fe.length;$e<rt;$e++){let xt=X(Fe[$e],Z[$e],Te);if(!w)be(xt.x,xt.y,h+pe);else be(xt.x,xt.y+b[c-1].y,b[c-1].x+pe)}}}Pe(),De();function Pe(){let ee=i.length/3;if(d){let ce=0,pe=Y*ce;for(let Te=0;Te<J;Te++){let Ee=Re[Te];ft(Ee[2]+pe,Ee[1]+pe,Ee[0]+pe)}ce=c+S*2,pe=Y*ce;for(let Te=0;Te<J;Te++){let Ee=Re[Te];ft(Ee[0]+pe,Ee[1]+pe,Ee[2]+pe)}}else{for(let ce=0;ce<J;ce++){let pe=Re[ce];ft(pe[2],pe[1],pe[0])}for(let ce=0;ce<J;ce++){let pe=Re[ce];ft(pe[0]+Y*c,pe[1]+Y*c,pe[2]+Y*c)}}n.addGroup(ee,i.length/3-ee,0)}function De(){let ee=i.length/3,ce=0;Ue(A,ce),ce+=A.length;for(let pe=0,Te=O.length;pe<Te;pe++){let Ee=O[pe];Ue(Ee,ce),ce+=Ee.length}n.addGroup(ee,i.length/3-ee,1)}function Ue(ee,ce){let pe=ee.length;while(--pe>=0){let Te=pe,Ee=pe-1;if(Ee<0)Ee=ee.length-1;for(let ze=0,Fe=c+S*2;ze<Fe;ze++){let $e=Y*ze,rt=Y*(ze+1),xt=ce+Te+$e,D=ce+Ee+$e,Gt=ce+Ee+rt,nt=ce+Te+rt;at(xt,D,Gt,nt)}}}function be(ee,ce,pe){o.push(ee),o.push(ce),o.push(pe)}function ft(ee,ce,pe){Xe(ee),Xe(ce),Xe(pe);let Te=i.length/3,Ee=m.generateTopUV(n,i,Te-3,Te-2,Te-1);ut(Ee[0]),ut(Ee[1]),ut(Ee[2])}function at(ee,ce,pe,Te){Xe(ee),Xe(ce),Xe(Te),Xe(ce),Xe(pe),Xe(Te);let Ee=i.length/3,ze=m.generateSideWallUV(n,i,Ee-6,Ee-3,Ee-2,Ee-1);ut(ze[0]),ut(ze[1]),ut(ze[3]),ut(ze[1]),ut(ze[2]),ut(ze[3])}function Xe(ee){i.push(o[ee*3+0]),i.push(o[ee*3+1]),i.push(o[ee*3+2])}function ut(ee){s.push(ee.x),s.push(ee.y)}}}copy(e){return super.copy(e),this.parameters=Object.assign({},e.parameters),this}toJSON(){let e=super.toJSON(),t=this.parameters.shapes,n=this.parameters.options;return mf(t,n,e)}static fromJSON(e,t){let n=[];for(let s=0,r=e.shapes.length;s<r;s++){let a=t[e.shapes[s]];n.push(a)}let i=e.options.extrudePath;if(i!==void 0)e.options.extrudePath=new ea[i.type]().fromJSON(i);return new $i(n,e.options)}}var pf={generateTopUV:function(e,t,n,i,s){let r=t[n*3],a=t[n*3+1],o=t[i*3],l=t[i*3+1],c=t[s*3],h=t[s*3+1];return[new ye(r,a),new ye(o,l),new ye(c,h)]},generateSideWallUV:function(e,t,n,i,s,r){let a=t[n*3],o=t[n*3+1],l=t[n*3+2],c=t[i*3],h=t[i*3+1],d=t[i*3+2],u=t[s*3],f=t[s*3+1],_=t[s*3+2],S=t[r*3],p=t[r*3+1],m=t[r*3+2];if(Math.abs(o-h)<Math.abs(a-c))return[new ye(a,1-l),new ye(c,1-d),new ye(u,1-_),new ye(S,1-m)];else return[new ye(o,1-l),new ye(h,1-d),new ye(f,1-_),new ye(p,1-m)]}};function mf(e,t,n){if(n.shapes=[],Array.isArray(e))for(let i=0,s=e.length;i<s;i++){let r=e[i];n.shapes.push(r.uuid)}else n.shapes.push(e.uuid);if(n.options=Object.assign({},t),t.extrudePath!==void 0)n.options.extrudePath=t.extrudePath.toJSON();return n}class Ki extends rn{constructor(e=1,t=1,n=1,i=1){super();this.type="PlaneGeometry",this.parameters={width:e,height:t,widthSegments:n,heightSegments:i};let s=e/2,r=t/2,a=Math.floor(n),o=Math.floor(i),l=a+1,c=o+1,h=e/a,d=t/o,u=[],f=[],_=[],S=[];for(let p=0;p<c;p++){let m=p*d-r;for(let b=0;b<l;b++){let w=b*h-s;f.push(w,-m,0),_.push(0,0,1),S.push(b/a),S.push(1-p/o)}}for(let p=0;p<o;p++)for(let m=0;m<a;m++){let b=m+l*p,w=m+l*(p+1),y=m+1+l*(p+1),E=m+1+l*p;u.push(b,w,E),u.push(w,y,E)}this.setIndex(u),this.setAttribute("position",new Lt(f,3)),this.setAttribute("normal",new Lt(_,3)),this.setAttribute("uv",new Lt(S,2))}copy(e){return super.copy(e),this.parameters=Object.assign({},e.parameters),this}static fromJSON(e){return new Ki(e.width,e.height,e.widthSegments,e.heightSegments)}}class fi extends rn{constructor(e=1,t=32,n=16,i=0,s=Math.PI*2,r=0,a=Math.PI){super();this.type="SphereGeometry",this.parameters={radius:e,widthSegments:t,heightSegments:n,phiStart:i,phiLength:s,thetaStart:r,thetaLength:a},t=Math.max(3,Math.floor(t)),n=Math.max(2,Math.floor(n));let o=Math.min(r+a,Math.PI),l=0,c=[],h=new C,d=new C,u=[],f=[],_=[],S=[];for(let p=0;p<=n;p++){let m=[],b=p/n,w=r+b*a,y=e*Math.cos(w),E=Math.sqrt(e*e-y*y),R=0;if(p===0&&r===0)R=0.5/t;else if(p===n&&o===Math.PI)R=-0.5/t;for(let g=0;g<=t;g++){let M=g/t,I=i+M*s;h.x=-E*Math.cos(I),h.y=y,h.z=E*Math.sin(I),f.push(h.x,h.y,h.z),d.copy(h).normalize(),_.push(d.x,d.y,d.z),S.push(M+R,1-b),m.push(l++)}c.push(m)}for(let p=0;p<n;p++)for(let m=0;m<t;m++){let b=c[p][m+1],w=c[p][m],y=c[p+1][m],E=c[p+1][m+1];if(p!==0||r>0)u.push(b,w,E);if(p!==n-1||o<Math.PI)u.push(w,y,E)}this.setIndex(u),this.setAttribute("position",new Lt(f,3)),this.setAttribute("normal",new Lt(_,3)),this.setAttribute("uv",new Lt(S,2))}copy(e){return super.copy(e),this.parameters=Object.assign({},e.parameters),this}static fromJSON(e){return new fi(e.radius,e.widthSegments,e.heightSegments,e.phiStart,e.phiLength,e.thetaStart,e.thetaLength)}}class Ns extends rn{constructor(e=1,t=0.4,n=12,i=48,s=Math.PI*2,r=0,a=Math.PI*2){super();this.type="TorusGeometry",this.parameters={radius:e,tube:t,radialSegments:n,tubularSegments:i,arc:s,thetaStart:r,thetaLength:a},n=Math.floor(n),i=Math.floor(i);let o=[],l=[],c=[],h=[],d=new C,u=new C,f=new C;for(let _=0;_<=n;_++){let S=r+_/n*a;for(let p=0;p<=i;p++){let m=p/i*s;u.x=(e+t*Math.cos(S))*Math.cos(m),u.y=(e+t*Math.cos(S))*Math.sin(m),u.z=t*Math.sin(S),l.push(u.x,u.y,u.z),d.x=e*Math.cos(m),d.y=e*Math.sin(m),f.subVectors(u,d).normalize(),c.push(f.x,f.y,f.z),h.push(p/i),h.push(_/n)}}for(let _=1;_<=n;_++)for(let S=1;S<=i;S++){let p=(i+1)*_+S-1,m=(i+1)*(_-1)+S-1,b=(i+1)*(_-1)+S,w=(i+1)*_+S;o.push(p,m,w),o.push(m,b,w)}this.setIndex(o),this.setAttribute("position",new Lt(l,3)),this.setAttribute("normal",new Lt(c,3)),this.setAttribute("uv",new Lt(h,2))}copy(e){return super.copy(e),this.parameters=Object.assign({},e.parameters),this}static fromJSON(e){return new Ns(e.radius,e.tube,e.radialSegments,e.tubularSegments,e.arc,e.thetaStart,e.thetaLength)}}class pr extends rn{constructor(e=new ba(new C(-1,-1,0),new C(-1,1,0),new C(1,1,0)),t=64,n=1,i=8,s=!1){super();this.type="TubeGeometry",this.parameters={path:e,tubularSegments:t,radius:n,radialSegments:i,closed:s};let r=e.computeFrenetFrames(t,s);this.tangents=r.tangents,this.normals=r.normals,this.binormals=r.binormals;let a=new C,o=new C,l=new ye,c=new C,h=[],d=[],u=[],f=[];_(),this.setIndex(f),this.setAttribute("position",new Lt(h,3)),this.setAttribute("normal",new Lt(d,3)),this.setAttribute("uv",new Lt(u,2));function _(){for(let b=0;b<t;b++)S(b);S(s===!1?t:0),m(),p()}function S(b){c=e.getPointAt(b/t,c);let w=r.normals[b],y=r.binormals[b];for(let E=0;E<=i;E++){let R=E/i*Math.PI*2,g=Math.sin(R),M=-Math.cos(R);o.x=M*w.x+g*y.x,o.y=M*w.y+g*y.y,o.z=M*w.z+g*y.z,o.normalize(),d.push(o.x,o.y,o.z),a.x=c.x+n*o.x,a.y=c.y+n*o.y,a.z=c.z+n*o.z,h.push(a.x,a.y,a.z)}}function p(){for(let b=1;b<=t;b++)for(let w=1;w<=i;w++){let y=(i+1)*(b-1)+(w-1),E=(i+1)*b+(w-1),R=(i+1)*b+w,g=(i+1)*(b-1)+w;f.push(y,E,g),f.push(E,R,g)}}function m(){for(let b=0;b<=t;b++)for(let w=0;w<=i;w++)l.x=b/t,l.y=w/i,u.push(l.x,l.y)}}copy(e){return super.copy(e),this.parameters=Object.assign({},e.parameters),this}toJSON(){let e=super.toJSON();return e.path=this.parameters.path.toJSON(),e}static fromJSON(e){return new pr(new ea[e.path.type]().fromJSON(e.path),e.tubularSegments,e.radius,e.radialSegments,e.closed)}}function Qi(e){let t={};for(let n in e){t[n]={};for(let i in e[n]){let s=e[n][i];if(Gc(s))if(s.isRenderTargetTexture)Ye("UniformsUtils: Textures of render targets cannot be cloned via cloneUniforms() or mergeUniforms()."),t[n][i]=null;else t[n][i]=s.clone();else if(Array.isArray(s))if(Gc(s[0])){let r=[];for(let a=0,o=s.length;a<o;a++)r[a]=s[a].clone();t[n][i]=r}else t[n][i]=s.slice();else t[n][i]=s}}return t}function mn(e){let t={};for(let n=0;n<e.length;n++){let i=Qi(e[n]);for(let s in i)t[s]=i[s]}return t}function Gc(e){return e&&(e.isColor||e.isMatrix3||e.isMatrix4||e.isVector2||e.isVector3||e.isVector4||e.isTexture||e.isQuaternion)}function gf(e){let t=[];for(let n=0;n<e.length;n++)t.push(e[n].clone());return t}function Nl(e){let t=e.getRenderTarget();if(t===null)return e.outputColorSpace;if(t.isXRRenderTarget===!0)return t.texture.colorSpace;return gt.workingColorSpace}var iu={clone:Qi,merge:mn},_f=`void main() {
	gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}`,xf=`void main() {
	gl_FragColor = vec4( 1.0, 0.0, 0.0, 1.0 );
}`;class an extends Bn{constructor(e){super();if(this.isShaderMaterial=!0,this.type="ShaderMaterial",this.defines={},this.uniforms={},this.uniformsGroups=[],this.vertexShader=_f,this.fragmentShader=xf,this.linewidth=1,this.wireframe=!1,this.wireframeLinewidth=1,this.fog=!1,this.lights=!1,this.clipping=!1,this.forceSinglePass=!0,this.extensions={clipCullDistance:!1,multiDraw:!1},this.defaultAttributeValues={color:[1,1,1],uv:[0,0],uv1:[0,0]},this.index0AttributeName=void 0,this.uniformsNeedUpdate=!1,this.glslVersion=null,e!==void 0)this.setValues(e)}copy(e){return super.copy(e),this.fragmentShader=e.fragmentShader,this.vertexShader=e.vertexShader,this.uniforms=Qi(e.uniforms),this.uniformsGroups=gf(e.uniformsGroups),this.defines=Object.assign({},e.defines),this.wireframe=e.wireframe,this.wireframeLinewidth=e.wireframeLinewidth,this.fog=e.fog,this.lights=e.lights,this.clipping=e.clipping,this.extensions=Object.assign({},e.extensions),this.glslVersion=e.glslVersion,this.defaultAttributeValues=Object.assign({},e.defaultAttributeValues),this.index0AttributeName=e.index0AttributeName,this.uniformsNeedUpdate=e.uniformsNeedUpdate,this}toJSON(e){let t=super.toJSON(e);t.glslVersion=this.glslVersion,t.uniforms={};for(let i in this.uniforms){let r=this.uniforms[i].value;if(r&&r.isTexture)t.uniforms[i]={type:"t",value:r.toJSON(e).uuid};else if(r&&r.isColor)t.uniforms[i]={type:"c",value:r.getHex()};else if(r&&r.isVector2)t.uniforms[i]={type:"v2",value:r.toArray()};else if(r&&r.isVector3)t.uniforms[i]={type:"v3",value:r.toArray()};else if(r&&r.isVector4)t.uniforms[i]={type:"v4",value:r.toArray()};else if(r&&r.isMatrix3)t.uniforms[i]={type:"m3",value:r.toArray()};else if(r&&r.isMatrix4)t.uniforms[i]={type:"m4",value:r.toArray()};else t.uniforms[i]={value:r}}if(Object.keys(this.defines).length>0)t.defines=this.defines;t.vertexShader=this.vertexShader,t.fragmentShader=this.fragmentShader,t.lights=this.lights,t.clipping=this.clipping;let n={};for(let i in this.extensions)if(this.extensions[i]===!0)n[i]=!0;if(Object.keys(n).length>0)t.extensions=n;return t}fromJSON(e,t){if(super.fromJSON(e,t),e.uniforms!==void 0)for(let n in e.uniforms){let i=e.uniforms[n];switch(this.uniforms[n]={},i.type){case"t":this.uniforms[n].value=t[i.value]||null;break;case"c":this.uniforms[n].value=new Ve().setHex(i.value);break;case"v2":this.uniforms[n].value=new ye().fromArray(i.value);break;case"v3":this.uniforms[n].value=new C().fromArray(i.value);break;case"v4":this.uniforms[n].value=new zt().fromArray(i.value);break;case"m3":this.uniforms[n].value=new st().fromArray(i.value);break;case"m4":this.uniforms[n].value=new Rt().fromArray(i.value);break;default:this.uniforms[n].value=i.value}}if(e.defines!==void 0)this.defines=e.defines;if(e.vertexShader!==void 0)this.vertexShader=e.vertexShader;if(e.fragmentShader!==void 0)this.fragmentShader=e.fragmentShader;if(e.glslVersion!==void 0)this.glslVersion=e.glslVersion;if(e.extensions!==void 0)for(let n in e.extensions)this.extensions[n]=e.extensions[n];if(e.lights!==void 0)this.lights=e.lights;if(e.clipping!==void 0)this.clipping=e.clipping;return this}}class Dl extends an{constructor(e){super(e);this.isRawShaderMaterial=!0,this.type="RawShaderMaterial"}}class mr extends Bn{constructor(e){super();this.isMeshStandardMaterial=!0,this.type="MeshStandardMaterial",this.defines={STANDARD:""},this.color=new Ve(16777215),this.roughness=1,this.metalness=0,this.map=null,this.lightMap=null,this.lightMapIntensity=1,this.aoMap=null,this.aoMapIntensity=1,this.emissive=new Ve(0),this.emissiveIntensity=1,this.emissiveMap=null,this.bumpMap=null,this.bumpScale=1,this.normalMap=null,this.normalMapType=0,this.normalScale=new ye(1,1),this.displacementMap=null,this.displacementScale=1,this.displacementBias=0,this.roughnessMap=null,this.metalnessMap=null,this.alphaMap=null,this.envMap=null,this.envMapRotation=new li,this.envMapIntensity=1,this.wireframe=!1,this.wireframeLinewidth=1,this.wireframeLinecap="round",this.wireframeLinejoin="round",this.flatShading=!1,this.fog=!0,this.setValues(e)}copy(e){return super.copy(e),this.defines={STANDARD:""},this.color.copy(e.color),this.roughness=e.roughness,this.metalness=e.metalness,this.map=e.map,this.lightMap=e.lightMap,this.lightMapIntensity=e.lightMapIntensity,this.aoMap=e.aoMap,this.aoMapIntensity=e.aoMapIntensity,this.emissive.copy(e.emissive),this.emissiveMap=e.emissiveMap,this.emissiveIntensity=e.emissiveIntensity,this.bumpMap=e.bumpMap,this.bumpScale=e.bumpScale,this.normalMap=e.normalMap,this.normalMapType=e.normalMapType,this.normalScale.copy(e.normalScale),this.displacementMap=e.displacementMap,this.displacementScale=e.displacementScale,this.displacementBias=e.displacementBias,this.roughnessMap=e.roughnessMap,this.metalnessMap=e.metalnessMap,this.alphaMap=e.alphaMap,this.envMap=e.envMap,this.envMapRotation.copy(e.envMapRotation),this.envMapIntensity=e.envMapIntensity,this.wireframe=e.wireframe,this.wireframeLinewidth=e.wireframeLinewidth,this.wireframeLinecap=e.wireframeLinecap,this.wireframeLinejoin=e.wireframeLinejoin,this.flatShading=e.flatShading,this.fog=e.fog,this}}class Ds extends mr{constructor(e){super();this.isMeshPhysicalMaterial=!0,this.defines={STANDARD:"",PHYSICAL:""},this.type="MeshPhysicalMaterial",this.anisotropyRotation=0,this.anisotropyMap=null,this.clearcoatMap=null,this.clearcoatRoughness=0,this.clearcoatRoughnessMap=null,this.clearcoatNormalScale=new ye(1,1),this.clearcoatNormalMap=null,this.diffuseRoughnessMap=null,this.ior=1.5,Object.defineProperty(this,"reflectivity",{get:function(){return dt(2.5*(this.ior-1)/(this.ior+1),0,1)},set:function(t){this.ior=(1+0.4*t)/(1-0.4*t)}}),this.iridescenceMap=null,this.iridescenceIOR=1.3,this.iridescenceThicknessMinimum=100,this.iridescenceThicknessMaximum=400,this.iridescenceThicknessMap=null,this.sheenColor=new Ve(0),this.sheenColorMap=null,this.sheenRoughness=1,this.sheenRoughnessMap=null,this.transmissionMap=null,this.thickness=0,this.thicknessMap=null,this.attenuationDistance=1/0,this.attenuationColor=new Ve(1,1,1),this.specularIntensity=1,this.specularIntensityMap=null,this.specularColor=new Ve(1,1,1),this.specularColorMap=null,this._anisotropy=0,this._clearcoat=0,this._diffuseRoughness=0,this._dispersion=0,this._iridescence=0,this._retroreflectivity=0,this._sheen=0,this._transmission=0,this.setValues(e)}get anisotropy(){return this._anisotropy}set anisotropy(e){if(this._anisotropy>0!==e>0)this.version++;this._anisotropy=e}get clearcoat(){return this._clearcoat}set clearcoat(e){if(this._clearcoat>0!==e>0)this.version++;this._clearcoat=e}get diffuseRoughness(){return this._diffuseRoughness}set diffuseRoughness(e){if(this._diffuseRoughness>0!==e>0)this.version++;this._diffuseRoughness=e}get iridescence(){return this._iridescence}set iridescence(e){if(this._iridescence>0!==e>0)this.version++;this._iridescence=e}get dispersion(){return this._dispersion}set dispersion(e){if(this._dispersion>0!==e>0)this.version++;this._dispersion=e}get retroreflectivity(){return this._retroreflectivity}set retroreflectivity(e){if(this._retroreflectivity>0!==e>0)this.version++;this._retroreflectivity=e}get sheen(){return this._sheen}set sheen(e){if(this._sheen>0!==e>0)this.version++;this._sheen=e}get transmission(){return this._transmission}set transmission(e){if(this._transmission>0!==e>0)this.version++;this._transmission=e}get iridescenceThicknessRange(){return ki('MeshPhysicalMaterial: The "iridescenceThicknessRange" property has been replaced by "iridescenceThicknessMinimum" and "iridescenceThicknessMaximum".'),[this.iridescenceThicknessMinimum,this.iridescenceThicknessMaximum]}set iridescenceThicknessRange(e){ki('MeshPhysicalMaterial: The "iridescenceThicknessRange" property has been replaced by "iridescenceThicknessMinimum" and "iridescenceThicknessMaximum".'),this.iridescenceThicknessMinimum=e[0],this.iridescenceThicknessMaximum=e[1]}copy(e){return super.copy(e),this.defines={STANDARD:"",PHYSICAL:""},this.anisotropy=e.anisotropy,this.anisotropyRotation=e.anisotropyRotation,this.anisotropyMap=e.anisotropyMap,this.clearcoat=e.clearcoat,this.clearcoatMap=e.clearcoatMap,this.clearcoatRoughness=e.clearcoatRoughness,this.clearcoatRoughnessMap=e.clearcoatRoughnessMap,this.clearcoatNormalMap=e.clearcoatNormalMap,this.clearcoatNormalScale.copy(e.clearcoatNormalScale),this.diffuseRoughness=e.diffuseRoughness,this.diffuseRoughnessMap=e.diffuseRoughnessMap,this.dispersion=e.dispersion,this.ior=e.ior,this.iridescence=e.iridescence,this.iridescenceMap=e.iridescenceMap,this.iridescenceIOR=e.iridescenceIOR,this.iridescenceThicknessMinimum=e.iridescenceThicknessMinimum,this.iridescenceThicknessMaximum=e.iridescenceThicknessMaximum,this.iridescenceThicknessMap=e.iridescenceThicknessMap,this.retroreflectivity=e.retroreflectivity,this.sheen=e.sheen,this.sheenColor.copy(e.sheenColor),this.sheenColorMap=e.sheenColorMap,this.sheenRoughness=e.sheenRoughness,this.sheenRoughnessMap=e.sheenRoughnessMap,this.transmission=e.transmission,this.transmissionMap=e.transmissionMap,this.thickness=e.thickness,this.thicknessMap=e.thicknessMap,this.attenuationDistance=e.attenuationDistance,this.attenuationColor.copy(e.attenuationColor),this.specularIntensity=e.specularIntensity,this.specularIntensityMap=e.specularIntensityMap,this.specularColor.copy(e.specularColor),this.specularColorMap=e.specularColorMap,this}}class Ul extends Bn{constructor(e){super();this.isMeshDepthMaterial=!0,this.type="MeshDepthMaterial",this.depthPacking=3200,this.map=null,this.alphaMap=null,this.displacementMap=null,this.displacementScale=1,this.displacementBias=0,this.wireframe=!1,this.wireframeLinewidth=1,this.setValues(e)}copy(e){return super.copy(e),this.depthPacking=e.depthPacking,this.map=e.map,this.alphaMap=e.alphaMap,this.displacementMap=e.displacementMap,this.displacementScale=e.displacementScale,this.displacementBias=e.displacementBias,this.wireframe=e.wireframe,this.wireframeLinewidth=e.wireframeLinewidth,this}}class Fl extends Bn{constructor(e){super();this.isMeshDistanceMaterial=!0,this.type="MeshDistanceMaterial",this.map=null,this.alphaMap=null,this.displacementMap=null,this.displacementScale=1,this.displacementBias=0,this.setValues(e)}copy(e){return super.copy(e),this.map=e.map,this.alphaMap=e.alphaMap,this.displacementMap=e.displacementMap,this.displacementScale=e.displacementScale,this.displacementBias=e.displacementBias,this}}function _s(e,t){if(!e||e.constructor===t)return e;if(typeof t.BYTES_PER_ELEMENT==="number")return new t(e);return Array.prototype.slice.call(e)}function Kr(e){return e!==void 0&&e.inTangents!==void 0&&e.outTangents!==void 0}class ji{constructor(e,t,n,i){this.parameterPositions=e,this._cachedIndex=0,this.resultBuffer=i!==void 0?i:new t.constructor(n),this.sampleValues=t,this.valueSize=n,this.settings=null,this.DefaultSettings_={}}evaluate(e){let t=this.parameterPositions,n=this._cachedIndex,i=t[n],s=t[n-1];n:{e:{let r;t:{i:if(!(e<i)){for(let a=n+2;;){if(i===void 0){if(e<s)break i;return n=t.length,this._cachedIndex=n,this.copySampleValue_(n-1)}if(n===a)break;if(s=i,i=t[++n],e<i)break e}r=t.length;break t}if(!(e>=s)){let a=t[1];if(e<a)n=2,s=a;for(let o=n-2;;){if(s===void 0)return this._cachedIndex=0,this.copySampleValue_(0);if(n===o)break;if(i=s,s=t[--n-1],e>=s)break e}r=n,n=0;break t}break n}while(n<r){let a=n+r>>>1;if(e<t[a])r=a;else n=a+1}if(i=t[n],s=t[n-1],s===void 0)return this._cachedIndex=0,this.copySampleValue_(0);if(i===void 0)return n=t.length,this._cachedIndex=n,this.copySampleValue_(n-1)}this._cachedIndex=n,this.intervalChanged_(n,s,i)}return this.interpolate_(n,s,e,i)}getSettings_(){return this.settings||this.DefaultSettings_}copySampleValue_(e){let t=this.resultBuffer,n=this.sampleValues,i=this.valueSize,s=e*i;for(let r=0;r!==i;++r)t[r]=n[s+r];return t}interpolate_(){throw Error("THREE.Interpolant: Call to abstract method.")}intervalChanged_(){}}class Ol extends ji{constructor(e,t,n,i){super(e,t,n,i);this._weightPrev=-0,this._offsetPrev=-0,this._weightNext=-0,this._offsetNext=-0,this.DefaultSettings_={endingStart:2400,endingEnd:2400}}intervalChanged_(e,t,n){let i=this.parameterPositions,s=e-2,r=e+1,a=i[s],o=i[r];if(a===void 0)switch(this.getSettings_().endingStart){case 2401:s=e,a=2*t-n;break;case 2402:s=i.length-2,a=t+i[s]-i[s+1];break;default:s=e,a=n}if(o===void 0)switch(this.getSettings_().endingEnd){case 2401:r=e,o=2*n-t;break;case 2402:r=1,o=n+i[1]-i[0];break;default:r=e-1,o=t}let l=(n-t)*0.5,c=this.valueSize;this._weightPrev=l/(t-a),this._weightNext=l/(o-n),this._offsetPrev=s*c,this._offsetNext=r*c}interpolate_(e,t,n,i){let s=this.resultBuffer,r=this.sampleValues,a=this.valueSize,o=e*a,l=o-a,c=this._offsetPrev,h=this._offsetNext,d=this._weightPrev,u=this._weightNext,f=(n-t)/(i-t),_=f*f,S=_*f,p=-d*S+2*d*_-d*f,m=(1+d)*S+(-1.5-2*d)*_+(-0.5+d)*f+1,b=(-1-u)*S+(1.5+u)*_+0.5*f,w=u*S-u*_;for(let y=0;y!==a;++y)s[y]=p*r[c+y]+m*r[l+y]+b*r[o+y]+w*r[h+y];return s}}class Bl extends ji{constructor(e,t,n,i){super(e,t,n,i)}interpolate_(e,t,n,i){let s=this.resultBuffer,r=this.sampleValues,a=this.valueSize,o=e*a,l=o-a,c=(n-t)/(i-t),h=1-c;for(let d=0;d!==a;++d)s[d]=r[l+d]*h+r[o+d]*c;return s}}class zl extends ji{constructor(e,t,n,i){super(e,t,n,i)}interpolate_(e){return this.copySampleValue_(e-1)}}class Gl extends ji{interpolate_(e,t,n,i){let s=this.resultBuffer,r=this.sampleValues,a=this.valueSize,o=e*a,l=o-a,c=this.inTangents,h=this.outTangents;if(!c||!h){let f=(n-t)/(i-t),_=1-f;for(let S=0;S!==a;++S)s[S]=r[l+S]*_+r[o+S]*f;return s}let d=a*2,u=e-1;for(let f=0;f!==a;++f){let _=r[l+f],S=r[o+f],p=u*d+f*2,m=h[p],b=h[p+1],w=e*d+f*2,y=c[w],E=c[w+1],R=yf(n,t,m,y,i);s[f]=su(R,_,b,E,S)}return s}}function su(e,t,n,i,s){let r=1-e;return r*r*r*t+3*r*r*e*n+3*r*e*e*i+e*e*e*s}function vf(e,t,n,i,s){let r=1-e;return 3*r*r*(n-t)+6*r*e*(i-n)+3*e*e*(s-i)}function yf(e,t,n,i,s){let r=(e-t)/(s-t);for(let a=0;a<8;a++){let o=su(r,t,n,i,s)-e;if(Math.abs(o)<0.0000000001)break;let l=vf(r,t,n,i,s);if(Math.abs(l)<0.0000000001)break;r=Math.max(0,Math.min(1,r-o/l))}return r}class In{constructor(e,t,n,i){if(e===void 0)throw Error("THREE.KeyframeTrack: track name is undefined");if(t===void 0||t.length===0)throw Error("THREE.KeyframeTrack: no keyframes in track named "+e);this.name=e,this.times=_s(t,this.TimeBufferType),this.values=_s(n,this.ValueBufferType),this.setInterpolation(i||this.DefaultInterpolation)}static toJSON(e){let t=e.constructor,n;if(t.toJSON!==this.toJSON)n=t.toJSON(e);else{n={name:e.name,times:_s(e.times,Array),values:_s(e.values,Array)};let i=e.getInterpolation();if(i!==e.DefaultInterpolation)n.interpolation=i;if(Kr(e.settings))n.settings={inTangents:_s(e.settings.inTangents,Array),outTangents:_s(e.settings.outTangents,Array)}}return n.type=e.ValueTypeName,n}InterpolantFactoryMethodDiscrete(e){return new zl(this.times,this.values,this.getValueSize(),e)}InterpolantFactoryMethodLinear(e){return new Bl(this.times,this.values,this.getValueSize(),e)}InterpolantFactoryMethodSmooth(e){return new Ol(this.times,this.values,this.getValueSize(),e)}InterpolantFactoryMethodBezier(e){let t=new Gl(this.times,this.values,this.getValueSize(),e);if(this.settings)t.inTangents=this.settings.inTangents,t.outTangents=this.settings.outTangents;return t}setInterpolation(e){let t;switch(e){case 2300:t=this.InterpolantFactoryMethodDiscrete;break;case 2301:t=this.InterpolantFactoryMethodLinear;break;case 2302:t=this.InterpolantFactoryMethodSmooth;break;case 2303:t=this.InterpolantFactoryMethodBezier;break}if(t===void 0){let n="unsupported interpolation for "+this.ValueTypeName+" keyframe track named "+this.name;if(this.createInterpolant===void 0)if(e!==this.DefaultInterpolation)this.setInterpolation(this.DefaultInterpolation);else throw Error(n);return Ye("KeyframeTrack:",n),this}return this.createInterpolant=t,this}getInterpolation(){switch(this.createInterpolant){case this.InterpolantFactoryMethodDiscrete:return 2300;case this.InterpolantFactoryMethodLinear:return 2301;case this.InterpolantFactoryMethodSmooth:return 2302;case this.InterpolantFactoryMethodBezier:return 2303}}getValueSize(){return this.values.length/this.times.length}shift(e){if(e!==0){let t=this.times;for(let n=0,i=t.length;n!==i;++n)t[n]+=e;if(Kr(this.settings))kc(this.settings.inTangents,e),kc(this.settings.outTangents,e)}return this}scale(e){if(e!==1){let t=this.times;for(let n=0,i=t.length;n!==i;++n)t[n]*=e;if(Kr(this.settings))Hc(this.settings.inTangents,e),Hc(this.settings.outTangents,e)}return this}trim(e,t){let n=this.times,i=n.length,s=0,r=i-1;while(s!==i&&n[s]<e)++s;while(r!==-1&&n[r]>t)--r;if(++r,s!==0||r!==i){if(s>=r)r=Math.max(r,1),s=r-1;let a=this.getValueSize();this.times=n.slice(s,r),this.values=this.values.slice(s*a,r*a)}return this}validate(){let e=!0,t=this.getValueSize();if(t-Math.floor(t)!==0)Ke("KeyframeTrack: Invalid value size in track.",this),e=!1;let n=this.times,i=this.values,s=n.length;if(s===0)Ke("KeyframeTrack: Track is empty.",this),e=!1;let r=null;for(let a=0;a!==s;a++){let o=n[a];if(typeof o==="number"&&isNaN(o)){Ke("KeyframeTrack: Time is not a valid number.",this,a,o),e=!1;break}if(r!==null&&r>o){Ke("KeyframeTrack: Out of order keys.",this,a,o,r),e=!1;break}r=o}if(i!==void 0){if(cd(i))for(let a=0,o=i.length;a!==o;++a){let l=i[a];if(isNaN(l)){Ke("KeyframeTrack: Value is not a valid number.",this,a,l),e=!1;break}}}return e}optimize(){let e=this.times.slice(),t=this.values.slice(),n=this.getValueSize(),i=this.getInterpolation()===2302,s=e.length-1,r=1;for(let a=1;a<s;++a){let o=!1,l=e[a],c=e[a+1];if(l!==c&&(a!==1||l!==e[0]))if(!i){let h=a*n,d=h-n,u=h+n;for(let f=0;f!==n;++f){let _=t[h+f];if(_!==t[d+f]||_!==t[u+f]){o=!0;break}}}else o=!0;if(o){if(a!==r){e[r]=e[a];let h=a*n,d=r*n;for(let u=0;u!==n;++u)t[d+u]=t[h+u]}++r}}if(s>0){e[r]=e[s];for(let a=s*n,o=r*n,l=0;l!==n;++l)t[o+l]=t[a+l];++r}if(r!==e.length)this.times=e.slice(0,r),this.values=t.slice(0,r*n);else this.times=e,this.values=t;return this}clone(){let e=this.times.slice(),t=this.values.slice(),i=new this.constructor(this.name,e,t);if(i.createInterpolant=this.createInterpolant,Kr(this.settings))i.settings={inTangents:this.settings.inTangents.slice(),outTangents:this.settings.outTangents.slice()};return i}}function kc(e,t){for(let n=0,i=e.length;n!==i;n+=2)e[n]+=t}function Hc(e,t){for(let n=0,i=e.length;n!==i;n+=2)e[n]*=t}In.prototype.ValueTypeName="";In.prototype.TimeBufferType=Float32Array;In.prototype.ValueBufferType=Float32Array;In.prototype.DefaultInterpolation=2301;class es extends In{constructor(e,t,n){super(e,t,n)}}es.prototype.ValueTypeName="bool";es.prototype.ValueBufferType=Array;es.prototype.DefaultInterpolation=2300;es.prototype.InterpolantFactoryMethodLinear=void 0;es.prototype.InterpolantFactoryMethodSmooth=void 0;class kl extends In{constructor(e,t,n,i){super(e,t,n,i)}}kl.prototype.ValueTypeName="color";class Hl extends In{constructor(e,t,n,i){super(e,t,n,i)}}Hl.prototype.ValueTypeName="number";class Wl extends ji{constructor(e,t,n,i){super(e,t,n,i)}interpolate_(e,t,n,i){let s=this.resultBuffer,r=this.sampleValues,a=this.valueSize,o=(n-t)/(i-t),l=e*a;for(let c=l+a;l!==c;l+=4)di.slerpFlat(s,0,r,l-a,r,l,o);return s}}class Ta extends In{constructor(e,t,n,i){super(e,t,n,i)}InterpolantFactoryMethodLinear(e){return new Wl(this.times,this.values,this.getValueSize(),e)}}Ta.prototype.ValueTypeName="quaternion";Ta.prototype.InterpolantFactoryMethodSmooth=void 0;class ts extends In{constructor(e,t,n){super(e,t,n)}}ts.prototype.ValueTypeName="string";ts.prototype.ValueBufferType=Array;ts.prototype.DefaultInterpolation=2300;ts.prototype.InterpolantFactoryMethodLinear=void 0;ts.prototype.InterpolantFactoryMethodSmooth=void 0;class Vl extends In{constructor(e,t,n,i){super(e,t,n,i)}}Vl.prototype.ValueTypeName="vector";class Xl{constructor(e,t,n){let i=this,s=!1,r=0,a=0,o=void 0,l=[];this.onStart=void 0,this.onLoad=e,this.onProgress=t,this.onError=n,this._abortController=null,this.itemStart=function(c){if(a++,s===!1){if(i.onStart!==void 0)i.onStart(c,r,a)}s=!0},this.itemEnd=function(c){if(r++,i.onProgress!==void 0)i.onProgress(c,r,a);if(r===a){if(s=!1,i.onLoad!==void 0)i.onLoad()}},this.itemError=function(c){if(i.onError!==void 0)i.onError(c)},this.resolveURL=function(c){if(c=c.normalize("NFC"),o)return o(c);return c},this.setURLModifier=function(c){return o=c,this},this.addHandler=function(c,h){return l.push(c,h),this},this.removeHandler=function(c){let h=l.indexOf(c);if(h!==-1)l.splice(h,2);return this},this.getHandler=function(c){for(let h=0,d=l.length;h<d;h+=2){let u=l[h],f=l[h+1];if(u.global)u.lastIndex=0;if(u.test(c))return f}return null},this.abort=function(){return this.abortController.abort(),this._abortController=null,this}}get abortController(){if(!this._abortController)this._abortController=new AbortController;return this._abortController}}var ru=new Xl;class ql{constructor(e){if(this.manager=e!==void 0?e:ru,this.crossOrigin="anonymous",this.withCredentials=!1,this.path="",this.resourcePath="",this.requestHeader={},this.priority="auto",this.cache="default",typeof __THREE_DEVTOOLS__<"u")__THREE_DEVTOOLS__.dispatchEvent(new CustomEvent("observe",{detail:this}))}load(){}loadAsync(e,t){let n=this;return new Promise(function(i,s){n.load(e,i,t,s)})}parse(){}setCrossOrigin(e){return this.crossOrigin=e,this}setWithCredentials(e){return this.withCredentials=e,this}setPath(e){return this.path=e,this}setResourcePath(e){return this.resourcePath=e,this}setRequestHeader(e){return this.requestHeader=e,this}setPriority(e){return this.priority=e,this}setCache(e){return this.cache=e,this}abort(){return this}}ql.DEFAULT_MATERIAL_NAME="__DEFAULT";class gr extends nn{static registerNode(e){this.prototype._lightNode=e}constructor(e,t=1){super();this.isLight=!0,this.type="Light",this.color=new Ve(e),this.intensity=t}copy(e,t){return super.copy(e,t),this.color.copy(e.color),this.intensity=e.intensity,this}toJSON(e){let t=super.toJSON(e);return t.object.color=this.color.getHex(),t.object.intensity=this.intensity,t}}var fo=new Rt,Wc=new C,Vc=new C;class Ea{constructor(e){this.camera=e,this.intensity=1,this.bias=0,this.biasNode=null,this.normalBias=0,this.radius=1,this.blurSamples=8,this.mapSize=new ye(512,512),this.mapType=1009,this.map=null,this.mapPass=null,this.matrix=new Rt,this.autoUpdate=!0,this.needsUpdate=!1,this._frustum=new Hi,this._frameExtents=new ye(1,1),this._viewportCount=1,this._viewports=[new zt(0,0,1,1)]}getViewportCount(){return this._viewportCount}getCamera(){return this.camera}getFrustum(){return this._frustum}updateMatrices(e){let t=this.camera;Wc.setFromMatrixPosition(e.matrixWorld),t.position.copy(Wc),Vc.setFromMatrixPosition(e.target.matrixWorld),t.lookAt(Vc),t.updateMatrixWorld(),this._updateMatrix(t,this.matrix,this._frustum)}_updateMatrix(e,t,n,i){fo.multiplyMatrices(e.projectionMatrix,e.matrixWorldInverse),n.setFromProjectionMatrix(fo,e.coordinateSystem,e.reversedDepth);let s=this._frameExtents,r=i?i.z/s.x:1,a=i?i.w/s.y:1,o=i?i.x/s.x:0,l=i?i.y/s.y:0;if(e.coordinateSystem===2001||e.reversedDepth)t.set(0.5*r,0,0,0.5*r+o,0,0.5*a,0,0.5*a+l,0,0,1,0,0,0,0,1);else t.set(0.5*r,0,0,0.5*r+o,0,0.5*a,0,0.5*a+l,0,0,0.5,0.5,0,0,0,1);t.multiply(fo)}getViewport(e){return this._viewports[e]}getFrameExtents(){return this._frameExtents}dispose(){if(this.map)this.map.dispose();if(this.mapPass)this.mapPass.dispose()}copy(e){return this.camera=e.camera.clone(),this.intensity=e.intensity,this.bias=e.bias,this.radius=e.radius,this.autoUpdate=e.autoUpdate,this.needsUpdate=e.needsUpdate,this.normalBias=e.normalBias,this.blurSamples=e.blurSamples,this.mapSize.copy(e.mapSize),this.mapType=e.mapType,this.biasNode=e.biasNode,this}clone(){return new this.constructor().copy(this)}toJSON(){let e={};return e.intensity=this.intensity,e.bias=this.bias,e.normalBias=this.normalBias,e.radius=this.radius,e.blurSamples=this.blurSamples,e.mapSize=this.mapSize.toArray(),e.mapType=this.mapType,e.camera=this.camera.toJSON(!1).object,delete e.camera.matrix,e}}var Qr=new C,jr=new di,Yn=new C;class Aa extends nn{constructor(){super();this.isCamera=!0,this.type="Camera",this.matrixWorldInverse=new Rt,this.projectionMatrix=new Rt,this.projectionMatrixInverse=new Rt,this.coordinateSystem=2000,this._reversedDepth=!1}get reversedDepth(){return this._reversedDepth}copy(e,t){return super.copy(e,t),this.matrixWorldInverse.copy(e.matrixWorldInverse),this.projectionMatrix.copy(e.projectionMatrix),this.projectionMatrixInverse.copy(e.projectionMatrixInverse),this.coordinateSystem=e.coordinateSystem,this}getWorldDirection(e){return super.getWorldDirection(e).negate()}updateMatrixWorld(e){if(super.updateMatrixWorld(e),this.matrixWorld.decompose(Qr,jr,Yn),Yn.x===1&&Yn.y===1&&Yn.z===1)this.matrixWorldInverse.copy(this.matrixWorld).invert();else this.matrixWorldInverse.compose(Qr,jr,Yn.set(1,1,1)).invert()}updateWorldMatrix(e,t,n=!1){if(super.updateWorldMatrix(e,t,n),this.matrixWorld.decompose(Qr,jr,Yn),Yn.x===1&&Yn.y===1&&Yn.z===1)this.matrixWorldInverse.copy(this.matrixWorld).invert();else this.matrixWorldInverse.compose(Qr,jr,Yn.set(1,1,1)).invert()}clone(){return new this.constructor().copy(this)}}var Si=new C,Xc=new ye,qc=new ye;class _n extends Aa{constructor(e=50,t=1,n=0.1,i=2000){super();this.isPerspectiveCamera=!0,this.type="PerspectiveCamera",this.fov=e,this.zoom=1,this.near=n,this.far=i,this.focus=10,this.aspect=t,this.view=null,this.filmGauge=35,this.filmOffset=0,this.updateProjectionMatrix()}copy(e,t){return super.copy(e,t),this.fov=e.fov,this.zoom=e.zoom,this.near=e.near,this.far=e.far,this.focus=e.focus,this.aspect=e.aspect,this.view=e.view===null?null:Object.assign({},e.view),this.filmGauge=e.filmGauge,this.filmOffset=e.filmOffset,this}setFocalLength(e){let t=0.5*this.getFilmHeight()/e;this.fov=Ms*2*Math.atan(t),this.updateProjectionMatrix()}getFocalLength(){let e=Math.tan(Ys*0.5*this.fov);return 0.5*this.getFilmHeight()/e}getEffectiveFOV(){return Ms*2*Math.atan(Math.tan(Ys*0.5*this.fov)/this.zoom)}getFilmWidth(){return this.filmGauge*Math.min(this.aspect,1)}getFilmHeight(){return this.filmGauge/Math.max(this.aspect,1)}getViewBounds(e,t,n){Si.set(-1,-1,0.5).applyMatrix4(this.projectionMatrixInverse),t.set(Si.x,Si.y).multiplyScalar(-e/Si.z),Si.set(1,1,0.5).applyMatrix4(this.projectionMatrixInverse),n.set(Si.x,Si.y).multiplyScalar(-e/Si.z)}getViewSize(e,t){return this.getViewBounds(e,Xc,qc),t.subVectors(qc,Xc)}setViewOffset(e,t,n,i,s,r){if(this.aspect=e/t,this.view===null)this.view={enabled:!0,fullWidth:1,fullHeight:1,offsetX:0,offsetY:0,width:1,height:1};this.view.enabled=!0,this.view.fullWidth=e,this.view.fullHeight=t,this.view.offsetX=n,this.view.offsetY=i,this.view.width=s,this.view.height=r,this.updateProjectionMatrix()}clearViewOffset(){if(this.view!==null)this.view.enabled=!1;this.updateProjectionMatrix()}updateProjectionMatrix(){let e=this.near,t=e*Math.tan(Ys*0.5*this.fov)/this.zoom,n=2*t,i=this.aspect*n,s=-0.5*i,r=this.view;if(this.view!==null&&this.view.enabled){let{fullWidth:o,fullHeight:l}=r;s+=r.offsetX*i/o,t-=r.offsetY*n/l,i*=r.width/o,n*=r.height/l}let a=this.filmOffset;if(a!==0)s+=e*a/this.getFilmWidth();this.projectionMatrix.makePerspective(s,s+i,t,t-n,e,this.far,this.coordinateSystem,this.reversedDepth),this.projectionMatrixInverse.copy(this.projectionMatrix).invert()}toJSON(e){let t=super.toJSON(e);if(t.object.fov=this.fov,t.object.zoom=this.zoom,t.object.near=this.near,t.object.far=this.far,t.object.focus=this.focus,t.object.aspect=this.aspect,this.view!==null)t.object.view=Object.assign({},this.view);return t.object.filmGauge=this.filmGauge,t.object.filmOffset=this.filmOffset,t}}class au extends Ea{constructor(){super(new _n(90,1,0.5,500));this.isPointLightShadow=!0}}class _r extends gr{constructor(e,t,n=0,i=2){super(e,t);this.isPointLight=!0,this.type="PointLight",this.distance=n,this.decay=i,this.shadow=new au}get power(){return this.intensity*4*Math.PI}set power(e){this.intensity=e/(4*Math.PI)}dispose(){super.dispose(),this.shadow.dispose()}copy(e,t){return super.copy(e,t),this.distance=e.distance,this.decay=e.decay,this.shadow=e.shadow.clone(),this}toJSON(e){let t=super.toJSON(e);return t.object.distance=this.distance,t.object.decay=this.decay,t.object.shadow=this.shadow.toJSON(),t}}class Ra extends Aa{constructor(e=-1,t=1,n=1,i=-1,s=0.1,r=2000){super();this.isOrthographicCamera=!0,this.type="OrthographicCamera",this.zoom=1,this.view=null,this.left=e,this.right=t,this.top=n,this.bottom=i,this.near=s,this.far=r,this.updateProjectionMatrix()}copy(e,t){return super.copy(e,t),this.left=e.left,this.right=e.right,this.top=e.top,this.bottom=e.bottom,this.near=e.near,this.far=e.far,this.zoom=e.zoom,this.view=e.view===null?null:Object.assign({},e.view),this}setViewOffset(e,t,n,i,s,r){if(this.view===null)this.view={enabled:!0,fullWidth:1,fullHeight:1,offsetX:0,offsetY:0,width:1,height:1};this.view.enabled=!0,this.view.fullWidth=e,this.view.fullHeight=t,this.view.offsetX=n,this.view.offsetY=i,this.view.width=s,this.view.height=r,this.updateProjectionMatrix()}clearViewOffset(){if(this.view!==null)this.view.enabled=!1;this.updateProjectionMatrix()}updateProjectionMatrix(){let e=(this.right-this.left)/(2*this.zoom),t=(this.top-this.bottom)/(2*this.zoom),n=(this.right+this.left)/2,i=(this.top+this.bottom)/2,s=n-e,r=n+e,a=i+t,o=i-t;if(this.view!==null&&this.view.enabled){let l=(this.right-this.left)/this.view.fullWidth/this.zoom,c=(this.top-this.bottom)/this.view.fullHeight/this.zoom;s+=l*this.view.offsetX,r=s+l*this.view.width,a-=c*this.view.offsetY,o=a-c*this.view.height}this.projectionMatrix.makeOrthographic(s,r,a,o,this.near,this.far,this.coordinateSystem,this.reversedDepth),this.projectionMatrixInverse.copy(this.projectionMatrix).invert()}toJSON(e){let t=super.toJSON(e);if(t.object.zoom=this.zoom,t.object.left=this.left,t.object.right=this.right,t.object.top=this.top,t.object.bottom=this.bottom,t.object.near=this.near,t.object.far=this.far,this.view!==null)t.object.view=Object.assign({},this.view);return t}}class ou extends Ea{constructor(){super(new Ra(-5,5,5,-5,0.5,500));this.isDirectionalLightShadow=!0}}class xr extends gr{constructor(e,t){super(e,t);this.isDirectionalLight=!0,this.type="DirectionalLight",this.position.copy(nn.DEFAULT_UP),this.updateMatrix(),this.target=new nn,this.shadow=new ou}dispose(){super.dispose(),this.shadow.dispose()}copy(e){return super.copy(e),this.target=e.target.clone(),this.shadow=e.shadow.clone(),this}toJSON(e){let t=super.toJSON(e);return t.object.shadow=this.shadow.toJSON(),t.object.target=this.target.uuid,t}}class Ca extends gr{constructor(e,t){super(e,t);this.isAmbientLight=!0,this.type="AmbientLight"}}var xs=-90,vs=1;class vr extends nn{constructor(e,t,n){super();this.type="CubeCamera",this.renderTarget=n,this.coordinateSystem=null,this.activeMipmapLevel=0;let i=new _n(xs,vs,e,t);i.layers=this.layers,this.add(i);let s=new _n(xs,vs,e,t);s.layers=this.layers,this.add(s);let r=new _n(xs,vs,e,t);r.layers=this.layers,this.add(r);let a=new _n(xs,vs,e,t);a.layers=this.layers,this.add(a);let o=new _n(xs,vs,e,t);o.layers=this.layers,this.add(o);let l=new _n(xs,vs,e,t);l.layers=this.layers,this.add(l)}updateCoordinateSystem(){let e=this.coordinateSystem,t=this.children.concat(),[n,i,s,r,a,o]=t;for(let l of t)this.remove(l);if(e===2000)n.up.set(0,1,0),n.lookAt(1,0,0),i.up.set(0,1,0),i.lookAt(-1,0,0),s.up.set(0,0,-1),s.lookAt(0,1,0),r.up.set(0,0,1),r.lookAt(0,-1,0),a.up.set(0,1,0),a.lookAt(0,0,1),o.up.set(0,1,0),o.lookAt(0,0,-1);else if(e===2001)n.up.set(0,-1,0),n.lookAt(-1,0,0),i.up.set(0,-1,0),i.lookAt(1,0,0),s.up.set(0,0,1),s.lookAt(0,1,0),r.up.set(0,0,-1),r.lookAt(0,-1,0),a.up.set(0,-1,0),a.lookAt(0,0,1),o.up.set(0,-1,0),o.lookAt(0,0,-1);else throw Error("THREE.CubeCamera.updateCoordinateSystem(): Invalid coordinate system: "+e);for(let l of t)this.add(l),l.updateMatrixWorld()}update(e,t){if(this.parent===null)this.updateMatrixWorld();let{renderTarget:n,activeMipmapLevel:i}=this;if(this.coordinateSystem!==e.coordinateSystem)this.coordinateSystem=e.coordinateSystem,this.updateCoordinateSystem();let[s,r,a,o,l,c]=this.children,h=e.getRenderTarget(),d=e.getActiveCubeFace(),u=e.getActiveMipmapLevel(),f=e.xr.enabled;e.xr.enabled=!1;let _=n.texture.mipmapsAutoUpdate;n.texture.mipmapsAutoUpdate=!1;let S=!1;if(e.isWebGLRenderer===!0)S=e.state.buffers.depth.getReversed();else S=e.reversedDepthBuffer;if(e.setRenderTarget(n,0,i),S&&e.autoClear===!1)e.clearDepth();if(e.render(t,s),e.setRenderTarget(n,1,i),S&&e.autoClear===!1)e.clearDepth();if(e.render(t,r),e.setRenderTarget(n,2,i),S&&e.autoClear===!1)e.clearDepth();if(e.render(t,a),e.setRenderTarget(n,3,i),S&&e.autoClear===!1)e.clearDepth();if(e.render(t,o),e.setRenderTarget(n,4,i),S&&e.autoClear===!1)e.clearDepth();if(e.render(t,l),n.texture.mipmapsAutoUpdate=_,e.setRenderTarget(n,5,i),S&&e.autoClear===!1)e.clearDepth();e.render(t,c),e.setRenderTarget(h,d,u),e.xr.enabled=f,n.texture.needsPMREMUpdate=!0}}class Zl extends _n{constructor(e=[]){super();this.isArrayCamera=!0,this.isMultiViewCamera=!1,this.cameras=e,this.perCameraFrustumCulled=!1}}var Yl="\\[\\]\\.:\\/",Sf=new RegExp("["+Yl+"]","g"),Jl="[^"+Yl+"]",Mf="[^"+Yl.replace("\\.","")+"]",bf=/((?:WC+[\/:])*)/.source.replace("WC",Jl),wf=/(WCOD+)?/.source.replace("WCOD",Mf),Tf=/(?:\.(WC+)(?:\[(.+)\])?)?/.source.replace("WC",Jl),Ef=/\.(WC+)(?:\[(.+)\])?/.source.replace("WC",Jl),Af=new RegExp("^"+bf+wf+Tf+Ef+"$"),Rf=["material","materials","bones","map"];class lu{constructor(e,t,n){let i=n||Et.parseTrackName(t);this._targetGroup=e,this._bindings=e.subscribe_(t,i)}getValue(e,t){this.bind();let n=this._targetGroup.nCachedObjects_,i=this._bindings[n];if(i!==void 0)i.getValue(e,t)}setValue(e,t){let n=this._bindings;for(let i=this._targetGroup.nCachedObjects_,s=n.length;i!==s;++i)n[i].setValue(e,t)}bind(){let e=this._bindings;for(let t=this._targetGroup.nCachedObjects_,n=e.length;t!==n;++t)e[t].bind()}unbind(){let e=this._bindings;for(let t=this._targetGroup.nCachedObjects_,n=e.length;t!==n;++t)e[t].unbind()}}class Et{constructor(e,t,n){this.path=t,this.parsedPath=n||Et.parseTrackName(t),this.node=Et.findNode(e,this.parsedPath.nodeName),this.rootNode=e,this.getValue=this._getValue_unbound,this.setValue=this._setValue_unbound}static create(e,t,n){if(!(e&&e.isAnimationObjectGroup))return new Et(e,t,n);else return new Et.Composite(e,t,n)}static sanitizeNodeName(e){return e.replace(/\s/g,"_").replace(Sf,"")}static parseTrackName(e){let t=Af.exec(e);if(t===null)throw Error("THREE.PropertyBinding: Cannot parse trackName: "+e);let n={nodeName:t[2],objectName:t[3],objectIndex:t[4],propertyName:t[5],propertyIndex:t[6]},i=n.nodeName&&n.nodeName.lastIndexOf(".");if(i!==void 0&&i!==-1){let s=n.nodeName.substring(i+1);if(Rf.indexOf(s)!==-1)n.nodeName=n.nodeName.substring(0,i),n.objectName=s}if(n.propertyName===null||n.propertyName.length===0)throw Error("THREE.PropertyBinding: can not parse propertyName from trackName: "+e);return n}static findNode(e,t){if(t===void 0||t===""||t==="."||t===-1||t===e.name||t===e.uuid)return e;if(e.skeleton){let n=e.skeleton.getBoneByName(t);if(n!==void 0)return n}if(e.children){let n=function(s){for(let r=0;r<s.length;r++){let a=s[r];if(a.name===t||a.uuid===t)return a;let o=n(a.children);if(o)return o}return null},i=n(e.children);if(i)return i}return null}_getValue_unavailable(){}_setValue_unavailable(){}_getValue_direct(e,t){e[t]=this.targetObject[this.propertyName]}_getValue_array(e,t){let n=this.resolvedProperty;for(let i=0,s=n.length;i!==s;++i)e[t++]=n[i]}_getValue_arrayElement(e,t){e[t]=this.resolvedProperty[this.propertyIndex]}_getValue_toArray(e,t){this.resolvedProperty.toArray(e,t)}_setValue_direct(e,t){this.targetObject[this.propertyName]=e[t]}_setValue_direct_setNeedsUpdate(e,t){this.targetObject[this.propertyName]=e[t],this.targetObject.needsUpdate=!0}_setValue_direct_setMatrixWorldNeedsUpdate(e,t){this.targetObject[this.propertyName]=e[t],this.targetObject.matrixWorldNeedsUpdate=!0}_setValue_array(e,t){let n=this.resolvedProperty;for(let i=0,s=n.length;i!==s;++i)n[i]=e[t++]}_setValue_array_setNeedsUpdate(e,t){let n=this.resolvedProperty;for(let i=0,s=n.length;i!==s;++i)n[i]=e[t++];this.targetObject.needsUpdate=!0}_setValue_array_setMatrixWorldNeedsUpdate(e,t){let n=this.resolvedProperty;for(let i=0,s=n.length;i!==s;++i)n[i]=e[t++];this.targetObject.matrixWorldNeedsUpdate=!0}_setValue_arrayElement(e,t){this.resolvedProperty[this.propertyIndex]=e[t]}_setValue_arrayElement_setNeedsUpdate(e,t){this.resolvedProperty[this.propertyIndex]=e[t],this.targetObject.needsUpdate=!0}_setValue_arrayElement_setMatrixWorldNeedsUpdate(e,t){this.resolvedProperty[this.propertyIndex]=e[t],this.targetObject.matrixWorldNeedsUpdate=!0}_setValue_fromArray(e,t){this.resolvedProperty.fromArray(e,t)}_setValue_fromArray_setNeedsUpdate(e,t){this.resolvedProperty.fromArray(e,t),this.targetObject.needsUpdate=!0}_setValue_fromArray_setMatrixWorldNeedsUpdate(e,t){this.resolvedProperty.fromArray(e,t),this.targetObject.matrixWorldNeedsUpdate=!0}_getValue_unbound(e,t){this.bind(),this.getValue(e,t)}_setValue_unbound(e,t){this.bind(),this.setValue(e,t)}bind(){let e=this.node,t=this.parsedPath,{objectName:n,propertyName:i,propertyIndex:s}=t;if(!e)e=Et.findNode(this.rootNode,t.nodeName),this.node=e;if(this.getValue=this._getValue_unavailable,this.setValue=this._setValue_unavailable,!e){Ye("PropertyBinding: No target node found for track: "+this.path+".");return}if(n){let l=t.objectIndex;switch(n){case"materials":if(!e.material){Ke("PropertyBinding: Can not bind to material as node does not have a material.",this);return}if(!e.material.materials){Ke("PropertyBinding: Can not bind to material.materials as node.material does not have a materials array.",this);return}e=e.material.materials;break;case"bones":if(!e.skeleton){Ke("PropertyBinding: Can not bind to bones as node does not have a skeleton.",this);return}e=e.skeleton.bones;for(let c=0;c<e.length;c++)if(e[c].name===l){l=c;break}break;case"map":if("map"in e){e=e.map;break}if(!e.material){Ke("PropertyBinding: Can not bind to material as node does not have a material.",this);return}if(!e.material.map){Ke("PropertyBinding: Can not bind to material.map as node.material does not have a map.",this);return}e=e.material.map;break;default:if(e[n]===void 0){Ke("PropertyBinding: Can not bind to objectName of node undefined.",this);return}e=e[n]}if(l!==void 0){if(e[l]===void 0){Ke("PropertyBinding: Trying to bind to objectIndex of objectName, but is undefined.",this,e);return}e=e[l]}}let r=e[i];if(r===void 0){let l=t.nodeName;Ke("PropertyBinding: Trying to update property for track: "+l+"."+i+" but it wasn't found.",e);return}let a=this.Versioning.None;if(this.targetObject=e,e.isMaterial===!0)a=this.Versioning.NeedsUpdate;else if(e.isObject3D===!0)a=this.Versioning.MatrixWorldNeedsUpdate;let o=this.BindingType.Direct;if(s!==void 0){if(i==="morphTargetInfluences"){if(!e.geometry){Ke("PropertyBinding: Can not bind to morphTargetInfluences because node does not have a geometry.",this);return}if(!e.geometry.morphAttributes){Ke("PropertyBinding: Can not bind to morphTargetInfluences because node does not have a geometry.morphAttributes.",this);return}if(e.morphTargetDictionary[s]!==void 0)s=e.morphTargetDictionary[s]}o=this.BindingType.ArrayElement,this.resolvedProperty=r,this.propertyIndex=s}else if(r.fromArray!==void 0&&r.toArray!==void 0)o=this.BindingType.HasFromToArray,this.resolvedProperty=r;else if(Array.isArray(r))o=this.BindingType.EntireArray,this.resolvedProperty=r;else this.propertyName=i;this.getValue=this.GetterByBindingType[o],this.setValue=this.SetterByBindingTypeAndVersioning[o][a]}unbind(){this.node=null,this.getValue=this._getValue_unbound,this.setValue=this._setValue_unbound}}Et.Composite=lu;Et.prototype.BindingType={Direct:0,EntireArray:1,ArrayElement:2,HasFromToArray:3};Et.prototype.Versioning={None:0,NeedsUpdate:1,MatrixWorldNeedsUpdate:2};Et.prototype.GetterByBindingType=[Et.prototype._getValue_direct,Et.prototype._getValue_array,Et.prototype._getValue_arrayElement,Et.prototype._getValue_toArray];Et.prototype.SetterByBindingTypeAndVersioning=[[Et.prototype._setValue_direct,Et.prototype._setValue_direct_setNeedsUpdate,Et.prototype._setValue_direct_setMatrixWorldNeedsUpdate],[Et.prototype._setValue_array,Et.prototype._setValue_array_setNeedsUpdate,Et.prototype._setValue_array_setMatrixWorldNeedsUpdate],[Et.prototype._setValue_arrayElement,Et.prototype._setValue_arrayElement_setNeedsUpdate,Et.prototype._setValue_arrayElement_setMatrixWorldNeedsUpdate],[Et.prototype._setValue_fromArray,Et.prototype._setValue_fromArray_setNeedsUpdate,Et.prototype._setValue_fromArray_setMatrixWorldNeedsUpdate]];var z_=new Float32Array(1);var Zc=new Rt;class Pa{constructor(e,t,n=0,i=1/0){this.ray=new hr(e,t),this.near=n,this.far=i,this.camera=null,this.layers=new lr,this.params={Mesh:{},Line:{threshold:1},LOD:{},Points:{threshold:1},Sprite:{}}}set(e,t){this.ray.set(e,t)}setFromCamera(e,t){if(t.isPerspectiveCamera)this.ray.origin.setFromMatrixPosition(t.matrixWorld),this.ray.direction.set(e.x,e.y,0.5).unproject(t).sub(this.ray.origin).normalize(),this.camera=t;else if(t.isOrthographicCamera)this.ray.origin.set(e.x,e.y,t.projectionMatrix.elements[14]).unproject(t),this.ray.direction.set(0,0,-1).transformDirection(t.matrixWorld),this.camera=t;else Ke("Raycaster: Unsupported camera type: "+t.type)}setFromXRController(e){return Zc.identity().extractRotation(e.matrixWorld),this.ray.origin.setFromMatrixPosition(e.matrixWorld),this.ray.direction.set(0,0,-1).applyMatrix4(Zc),this}intersectObject(e,t=!0,n=[]){return _o(e,this,n,t),n.sort(Yc),n}intersectObjects(e,t=!0,n=[]){for(let i=0,s=e.length;i<s;i++)_o(e[i],this,n,t);return n.sort(Yc),n}}function Yc(e,t){return e.distance-t.distance}function _o(e,t,n,i){let s=!0;if(e.layers.test(t.layers)){if(e.raycast(t,n)===!1)s=!1}if(s===!0&&i===!0){let r=e.children;for(let a=0,o=r.length;a<o;a++)_o(r[a],t,n,!0)}}class cu{static{this.prototype.isMatrix2=!0}constructor(e,t,n,i){if(this.elements=[1,0,0,1],e!==void 0)this.set(e,t,n,i)}identity(){return this.set(1,0,0,1),this}fromArray(e,t=0){for(let n=0;n<4;n++)this.elements[n]=e[n+t];return this}set(e,t,n,i){let s=this.elements;return s[0]=e,s[2]=t,s[1]=n,s[3]=i,this}}function $l(e,t,n,i){let s=Cf(i);switch(n){case 1021:return e*t;case 1028:return e*t/s.components*s.byteLength;case 1029:return e*t/s.components*s.byteLength;case 1030:return e*t*2/s.components*s.byteLength;case 1031:return e*t*2/s.components*s.byteLength;case 1022:return e*t*3/s.components*s.byteLength;case 1023:return e*t*4/s.components*s.byteLength;case 1033:return e*t*4/s.components*s.byteLength;case 33776:case 33777:return Math.floor((e+3)/4)*Math.floor((t+3)/4)*8;case 33778:case 33779:return Math.floor((e+3)/4)*Math.floor((t+3)/4)*16;case 35841:case 35843:return Math.max(e,16)*Math.max(t,8)/4;case 35840:case 35842:return Math.max(e,8)*Math.max(t,8)/2;case 36196:case 37492:case 37488:case 37489:return Math.floor((e+3)/4)*Math.floor((t+3)/4)*8;case 37496:case 37490:case 37491:return Math.floor((e+3)/4)*Math.floor((t+3)/4)*16;case 37808:return Math.floor((e+3)/4)*Math.floor((t+3)/4)*16;case 37809:return Math.floor((e+4)/5)*Math.floor((t+3)/4)*16;case 37810:return Math.floor((e+4)/5)*Math.floor((t+4)/5)*16;case 37811:return Math.floor((e+5)/6)*Math.floor((t+4)/5)*16;case 37812:return Math.floor((e+5)/6)*Math.floor((t+5)/6)*16;case 37813:return Math.floor((e+7)/8)*Math.floor((t+4)/5)*16;case 37814:return Math.floor((e+7)/8)*Math.floor((t+5)/6)*16;case 37815:return Math.floor((e+7)/8)*Math.floor((t+7)/8)*16;case 37816:return Math.floor((e+9)/10)*Math.floor((t+4)/5)*16;case 37817:return Math.floor((e+9)/10)*Math.floor((t+5)/6)*16;case 37818:return Math.floor((e+9)/10)*Math.floor((t+7)/8)*16;case 37819:return Math.floor((e+9)/10)*Math.floor((t+9)/10)*16;case 37820:return Math.floor((e+11)/12)*Math.floor((t+9)/10)*16;case 37821:return Math.floor((e+11)/12)*Math.floor((t+11)/12)*16;case 36492:case 36494:case 36495:return Math.ceil(e/4)*Math.ceil(t/4)*16;case 36283:case 36284:return Math.ceil(e/4)*Math.ceil(t/4)*8;case 36285:case 36286:return Math.ceil(e/4)*Math.ceil(t/4)*16}throw Error(`Unable to determine texture byte length for ${n} format.`)}function Cf(e){switch(e){case 1009:case 1010:return{byteLength:1,components:1};case 1012:case 1011:case 1016:return{byteLength:2,components:1};case 1017:case 1018:return{byteLength:2,components:4};case 1014:case 1013:case 1015:return{byteLength:4,components:1};case 35902:case 35899:return{byteLength:4,components:3}}throw Error(`THREE.TextureUtils: Unknown texture type ${e}.`)}if(typeof __THREE_DEVTOOLS__<"u")__THREE_DEVTOOLS__.dispatchEvent(new CustomEvent("register",{detail:{revision:"187"}}));if(typeof window<"u")if(window.__THREE__)Ye("WARNING: Multiple instances of Three.js being imported.");else window.__THREE__="187";function Iu(){let e=null,t=!1,n=null,i=null;function s(r,a){i=e.requestAnimationFrame(s),n(r,a)}return{start:function(){if(t===!0)return;if(n===null)return;if(e===null)return;i=e.requestAnimationFrame(s),t=!0},stop:function(){if(e!==null)e.cancelAnimationFrame(i);t=!1},setAnimationLoop:function(r){n=r},setContext:function(r){e=r}}}function Pf(e){let t=new WeakMap;function n(o,l){let{array:c,usage:h}=o,d=c.byteLength,u=e.createBuffer();e.bindBuffer(l,u),e.bufferData(l,c,h),o.onUploadCallback();let f;if(c instanceof Float32Array)f=e.FLOAT;else if(typeof Float16Array<"u"&&c instanceof Float16Array)f=e.HALF_FLOAT;else if(c instanceof Uint16Array)if(o.isFloat16BufferAttribute)f=e.HALF_FLOAT;else f=e.UNSIGNED_SHORT;else if(c instanceof Int16Array)f=e.SHORT;else if(c instanceof Uint32Array)f=e.UNSIGNED_INT;else if(c instanceof Int32Array)f=e.INT;else if(c instanceof Int8Array)f=e.BYTE;else if(c instanceof Uint8Array)f=e.UNSIGNED_BYTE;else if(c instanceof Uint8ClampedArray)f=e.UNSIGNED_BYTE;else throw Error("THREE.WebGLAttributes: Unsupported buffer data format: "+c);return{buffer:u,type:f,bytesPerElement:c.BYTES_PER_ELEMENT,version:o.version,size:d}}function i(o,l,c){let{array:h,updateRanges:d}=l;if(e.bindBuffer(c,o),d.length===0)e.bufferSubData(c,0,h);else{d.sort((f,_)=>f.start-_.start);let u=0;for(let f=1;f<d.length;f++){let _=d[u],S=d[f];if(S.start<=_.start+_.count+1)_.count=Math.max(_.count,S.start+S.count-_.start);else++u,d[u]=S}d.length=u+1;for(let f=0,_=d.length;f<_;f++){let S=d[f];e.bufferSubData(c,S.start*h.BYTES_PER_ELEMENT,h,S.start,S.count)}l.clearUpdateRanges()}l.onUploadCallback()}function s(o){if(o.isInterleavedBufferAttribute)o=o.data;return t.get(o)}function r(o){if(o.isInterleavedBufferAttribute)o=o.data;let l=t.get(o);if(l)e.deleteBuffer(l.buffer),t.delete(o)}function a(o,l){if(o.isInterleavedBufferAttribute)o=o.data;if(o.isGLBufferAttribute){let h=t.get(o);if(!h||h.version<o.version)t.set(o,{buffer:o.buffer,type:o.type,bytesPerElement:o.elementSize,version:o.version});return}let c=t.get(o);if(c===void 0)t.set(o,n(o,l));else if(c.version<o.version){if(c.size!==o.array.byteLength)throw Error("THREE.WebGLAttributes: The size of the buffer attribute's array buffer does not match the original size. Resizing buffer attributes is not supported.");i(c.buffer,o,l),c.version=o.version}}return{get:s,remove:r,update:a}}var If=`#ifdef USE_ALPHAHASH
	if ( diffuseColor.a < getAlphaHashThreshold( vPosition ) ) discard;
#endif`,Lf=`#ifdef USE_ALPHAHASH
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
#endif`,Nf=`#ifdef USE_ALPHAMAP
	diffuseColor.a *= texture2D( alphaMap, vAlphaMapUv ).g;
#endif`,Df=`#ifdef USE_ALPHAMAP
	uniform sampler2D alphaMap;
#endif`,Uf=`#ifdef USE_ALPHATEST
	#ifdef ALPHA_TO_COVERAGE
	diffuseColor.a = smoothstep( alphaTest, alphaTest + fwidth( diffuseColor.a ), diffuseColor.a );
	if ( diffuseColor.a == 0.0 ) discard;
	#else
	if ( diffuseColor.a < alphaTest ) discard;
	#endif
#endif`,Ff=`#ifdef USE_ALPHATEST
	uniform float alphaTest;
#endif`,Of=`#ifdef USE_AOMAP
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
#endif`,Bf=`#ifdef USE_AOMAP
	uniform sampler2D aoMap;
	uniform float aoMapIntensity;
#endif`,zf=`#ifdef USE_BATCHING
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
#endif`,Gf=`#ifdef USE_BATCHING
	mat4 batchingMatrix = getBatchingMatrix( getIndirectIndex( gl_DrawID ) );
#endif`,kf=`vec3 transformed = vec3( position );
#ifdef USE_ALPHAHASH
	vPosition = vec3( position );
#endif`,Hf=`vec3 objectNormal = vec3( normal );
#ifdef USE_TANGENT
	vec3 objectTangent = vec3( tangent.xyz );
#endif`,Wf=`float G_BlinnPhong_Implicit( ) {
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
} // validated`,Vf=`#ifdef USE_IRIDESCENCE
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
#endif`,Xf=`#ifdef USE_BUMPMAP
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
#endif`,qf=`#if NUM_CLIPPING_PLANES > 0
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
#endif`,Zf=`#if NUM_CLIPPING_PLANES > 0
	varying vec3 vClipPosition;
	uniform vec4 clippingPlanes[ NUM_CLIPPING_PLANES ];
#endif`,Yf=`#if NUM_CLIPPING_PLANES > 0
	varying vec3 vClipPosition;
#endif`,Jf=`#if NUM_CLIPPING_PLANES > 0
	vClipPosition = - mvPosition.xyz;
#endif`,$f=`#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
	diffuseColor *= vColor;
#endif`,Kf=`#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
	varying vec4 vColor;
#endif`,Qf=`#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA ) || defined( USE_INSTANCING_COLOR ) || defined( USE_BATCHING_COLOR )
	varying vec4 vColor;
#endif`,jf=`#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA ) || defined( USE_INSTANCING_COLOR ) || defined( USE_BATCHING_COLOR )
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
#endif`,ep=`#define PI 3.141592653589793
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
} // validated`,tp=`vec3 transformedNormal = objectNormal;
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
#endif`,np=`#ifdef USE_DISPLACEMENTMAP
	uniform sampler2D displacementMap;
	uniform float displacementScale;
	uniform float displacementBias;
#endif`,ip=`#ifdef USE_DISPLACEMENTMAP
	transformed += normalize( objectNormal ) * ( texture2D( displacementMap, vDisplacementMapUv ).x * displacementScale + displacementBias );
#endif`,sp=`#ifdef USE_EMISSIVEMAP
	vec4 emissiveColor = texture2D( emissiveMap, vEmissiveMapUv );
	#ifdef DECODE_VIDEO_TEXTURE_EMISSIVE
		emissiveColor = sRGBTransferEOTF( emissiveColor );
	#endif
	totalEmissiveRadiance *= emissiveColor.rgb;
#endif`,rp=`#ifdef USE_EMISSIVEMAP
	uniform sampler2D emissiveMap;
#endif`,ap="gl_FragColor = linearToOutputTexel( gl_FragColor );",op=`vec4 LinearTransferOETF( in vec4 value ) {
	return value;
}
vec4 sRGBTransferEOTF( in vec4 value ) {
	return vec4( mix( pow( value.rgb * 0.9478672986 + vec3( 0.0521327014 ), vec3( 2.4 ) ), value.rgb * 0.0773993808, vec3( lessThanEqual( value.rgb, vec3( 0.04045 ) ) ) ), value.a );
}
vec4 sRGBTransferOETF( in vec4 value ) {
	return vec4( mix( pow( value.rgb, vec3( 0.41666 ) ) * 1.055 - vec3( 0.055 ), value.rgb * 12.92, vec3( lessThanEqual( value.rgb, vec3( 0.0031308 ) ) ) ), value.a );
}`,lp=`#ifdef USE_ENVMAP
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
#endif`,cp=`#ifdef USE_ENVMAP
	uniform float envMapIntensity;
	uniform mat3 envMapRotation;
	uniform samplerCube envMap;
	#ifdef ENVMAP_TYPE_PMREM
		float roughnessToMip( const in float roughness ) {
			float r = clamp( roughness, 0.0, 1.0 );
			return ENVMAP_MAX_LOD * r * ( 2.0 - r );
		}
	#endif
#endif`,hp=`#ifdef USE_ENVMAP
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
#endif`,up=`#ifdef USE_ENVMAP
	#if defined( USE_BUMPMAP ) || defined( USE_NORMALMAP ) || defined( PHONG ) || defined( LAMBERT )
		#define ENV_WORLDPOS
	#endif
	#ifdef ENV_WORLDPOS
		
		varying vec3 vWorldPosition;
	#else
		varying vec3 vReflect;
		uniform float refractionRatio;
	#endif
#endif`,dp=`#ifdef USE_ENVMAP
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
#endif`,fp=`#ifdef USE_FOG
	vFogDepth = - mvPosition.z;
#endif`,pp=`#ifdef USE_FOG
	varying float vFogDepth;
#endif`,mp=`#ifdef USE_FOG
	#ifdef FOG_EXP2
		float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
	#else
		float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
	#endif
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif`,gp=`#ifdef USE_FOG
	uniform vec3 fogColor;
	varying float vFogDepth;
	#ifdef FOG_EXP2
		uniform float fogDensity;
	#else
		uniform float fogNear;
		uniform float fogFar;
	#endif
#endif`,_p=`#ifdef USE_GRADIENTMAP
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
}`,xp=`#ifdef USE_LIGHTMAP
	uniform sampler2D lightMap;
	uniform float lightMapIntensity;
#endif`,vp=`LambertMaterial material;
material.diffuseColor = diffuseColor.rgb;
material.specularStrength = specularStrength;`,yp=`varying vec3 vViewPosition;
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
#define RE_IndirectDiffuse		RE_IndirectDiffuse_Lambert`,Sp=`uniform bool receiveShadow;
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
#include <lightprobes_pars_fragment>`,Mp=`#ifdef USE_ENVMAP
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
#endif`,bp=`ToonMaterial material;
material.diffuseColor = diffuseColor.rgb;`,wp=`varying vec3 vViewPosition;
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
#define RE_IndirectDiffuse		RE_IndirectDiffuse_Toon`,Tp=`BlinnPhongMaterial material;
material.diffuseColor = diffuseColor.rgb;
material.specularColor = specular;
material.specularShininess = shininess;
material.specularStrength = specularStrength;`,Ep=`varying vec3 vViewPosition;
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
#define RE_IndirectDiffuse		RE_IndirectDiffuse_BlinnPhong`,Ap=`PhysicalMaterial material;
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
#endif`,Rp=`uniform sampler2D dfgLUT;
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
}`,Cp=`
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
#endif`,Pp=`#if defined( RE_IndirectDiffuse )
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
#endif`,Ip=`#if defined( RE_IndirectDiffuse )
	#if defined( LAMBERT ) || defined( PHONG )
		irradiance += iblIrradiance;
	#endif
	RE_IndirectDiffuse( irradiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
#endif
#if defined( RE_IndirectSpecular )
	RE_IndirectSpecular( radiance, iblIrradiance, clearcoatRadiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
#endif`,Lp=`#if NUM_LIGHT_PROBE_GRIDS > 0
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
#endif`,Np=`#if defined( USE_LOGARITHMIC_DEPTH_BUFFER )
	gl_FragDepth = vIsPerspective == 0.0 ? gl_FragCoord.z : log2( vFragDepth ) * logDepthBufFC * 0.5;
#endif`,Dp=`#if defined( USE_LOGARITHMIC_DEPTH_BUFFER )
	uniform float logDepthBufFC;
	varying float vFragDepth;
	varying float vIsPerspective;
#endif`,Up=`#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
	varying float vFragDepth;
	varying float vIsPerspective;
#endif`,Fp=`#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
	vFragDepth = 1.0 + gl_Position.w;
	vIsPerspective = float( isPerspectiveMatrix( projectionMatrix ) );
#endif`,Op=`#ifdef USE_MAP
	vec4 sampledDiffuseColor = texture2D( map, vMapUv );
	#ifdef DECODE_VIDEO_TEXTURE
		sampledDiffuseColor = sRGBTransferEOTF( sampledDiffuseColor );
	#endif
	diffuseColor *= sampledDiffuseColor;
#endif`,Bp=`#ifdef USE_MAP
	uniform sampler2D map;
#endif`,zp=`#if defined( USE_MAP ) || defined( USE_ALPHAMAP )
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
#endif`,Gp=`#if defined( USE_POINTS_UV )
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
#endif`,kp=`float metalnessFactor = metalness;
#ifdef USE_METALNESSMAP
	vec4 texelMetalness = texture2D( metalnessMap, vMetalnessMapUv );
	metalnessFactor *= texelMetalness.b;
#endif`,Hp=`#ifdef USE_METALNESSMAP
	uniform sampler2D metalnessMap;
#endif`,Wp=`#ifdef USE_INSTANCING_MORPH
	float morphTargetInfluences[ MORPHTARGETS_COUNT ];
	float morphTargetBaseInfluence = texelFetch( morphTexture, ivec2( 0, gl_InstanceID ), 0 ).r;
	for ( int i = 0; i < MORPHTARGETS_COUNT; i ++ ) {
		morphTargetInfluences[i] =  texelFetch( morphTexture, ivec2( i + 1, gl_InstanceID ), 0 ).r;
	}
#endif`,Vp=`#if defined( USE_MORPHCOLORS )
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
#endif`,Xp=`#ifdef USE_MORPHNORMALS
	objectNormal *= morphTargetBaseInfluence;
	for ( int i = 0; i < MORPHTARGETS_COUNT; i ++ ) {
		if ( morphTargetInfluences[ i ] != 0.0 ) objectNormal += getMorph( gl_VertexID, i, 1 ).xyz * morphTargetInfluences[ i ];
	}
#endif`,qp=`#ifdef USE_MORPHTARGETS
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
#endif`,Zp=`#ifdef USE_MORPHTARGETS
	transformed *= morphTargetBaseInfluence;
	for ( int i = 0; i < MORPHTARGETS_COUNT; i ++ ) {
		if ( morphTargetInfluences[ i ] != 0.0 ) transformed += getMorph( gl_VertexID, i, 0 ).xyz * morphTargetInfluences[ i ];
	}
#endif`,Yp=`float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;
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
vec3 nonPerturbedNormal = normal;`,Jp=`#ifdef USE_NORMALMAP_OBJECTSPACE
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
#endif`,$p=`#ifndef FLAT_SHADED
	varying vec3 vNormal;
	#ifdef USE_TANGENT
		varying vec3 vTangent;
		varying vec3 vBitangent;
	#endif
#endif`,Kp=`#ifndef FLAT_SHADED
	varying vec3 vNormal;
	#ifdef USE_TANGENT
		varying vec3 vTangent;
		varying vec3 vBitangent;
	#endif
#endif`,Qp=`#ifndef FLAT_SHADED
	vNormal = normalize( transformedNormal );
	#ifdef USE_TANGENT
		vTangent = normalize( transformedTangent );
		vBitangent = normalize( cross( vNormal, vTangent ) * tangent.w );
		#ifdef FLIP_SIDED
			vBitangent = - vBitangent;
		#endif
	#endif
#endif`,jp=`#ifdef USE_NORMALMAP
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
#endif`,em=`#ifdef USE_CLEARCOAT
	vec3 clearcoatNormal = nonPerturbedNormal;
#endif`,tm=`#ifdef USE_CLEARCOAT_NORMALMAP
	vec3 clearcoatMapN = texture2D( clearcoatNormalMap, vClearcoatNormalMapUv ).xyz * 2.0 - 1.0;
	clearcoatMapN.xy *= clearcoatNormalScale;
	clearcoatNormal = normalize( tbn2 * clearcoatMapN );
#endif`,nm=`#ifdef USE_CLEARCOATMAP
	uniform sampler2D clearcoatMap;
#endif
#ifdef USE_CLEARCOAT_NORMALMAP
	uniform sampler2D clearcoatNormalMap;
	uniform vec2 clearcoatNormalScale;
#endif
#ifdef USE_CLEARCOAT_ROUGHNESSMAP
	uniform sampler2D clearcoatRoughnessMap;
#endif`,im=`#ifdef USE_IRIDESCENCEMAP
	uniform sampler2D iridescenceMap;
#endif
#ifdef USE_IRIDESCENCE_THICKNESSMAP
	uniform sampler2D iridescenceThicknessMap;
#endif`,sm=`#ifdef OPAQUE
diffuseColor.a = 1.0;
#endif
#ifdef USE_TRANSMISSION
diffuseColor.a *= material.transmissionAlpha;
#endif
gl_FragColor = vec4( outgoingLight, diffuseColor.a );`,rm=`vec3 packNormalToRGB( const in vec3 normal ) {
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
}`,am=`#ifdef PREMULTIPLIED_ALPHA
	gl_FragColor.rgb *= gl_FragColor.a;
#endif`,om=`vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
	mvPosition = batchingMatrix * mvPosition;
#endif
#ifdef USE_INSTANCING
	mvPosition = instanceMatrix * mvPosition;
#endif
mvPosition = modelViewMatrix * mvPosition;
gl_Position = projectionMatrix * mvPosition;`,lm=`#ifdef DITHERING
	gl_FragColor.rgb = dithering( gl_FragColor.rgb );
#endif`,cm=`#ifdef DITHERING
	vec3 dithering( vec3 color ) {
		float grid_position = rand( gl_FragCoord.xy );
		vec3 dither_shift_RGB = vec3( 0.25 / 255.0, -0.25 / 255.0, 0.25 / 255.0 );
		dither_shift_RGB = mix( 2.0 * dither_shift_RGB, -2.0 * dither_shift_RGB, grid_position );
		return color + dither_shift_RGB;
	}
#endif`,hm=`float roughnessFactor = roughness;
#ifdef USE_ROUGHNESSMAP
	vec4 texelRoughness = texture2D( roughnessMap, vRoughnessMapUv );
	roughnessFactor *= texelRoughness.g;
#endif`,um=`#ifdef USE_ROUGHNESSMAP
	uniform sampler2D roughnessMap;
#endif`,dm=`#if NUM_SPOT_LIGHT_COORDS > 0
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
#endif`,fm=`#if NUM_SPOT_LIGHT_COORDS > 0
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
#endif`,pm=`#if ( defined( USE_SHADOWMAP ) && ( NUM_DIR_LIGHT_SHADOWS > 0 || NUM_SUN_LIGHT_SHADOWS > 0 || NUM_POINT_LIGHT_SHADOWS > 0 ) ) || ( NUM_SPOT_LIGHT_COORDS > 0 )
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
#endif`,mm=`float getShadowMask() {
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
}`,gm=`#ifdef USE_SKINNING
	mat4 boneMatX = getBoneMatrix( skinIndex.x );
	mat4 boneMatY = getBoneMatrix( skinIndex.y );
	mat4 boneMatZ = getBoneMatrix( skinIndex.z );
	mat4 boneMatW = getBoneMatrix( skinIndex.w );
#endif`,_m=`#ifdef USE_SKINNING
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
#endif`,xm=`#ifdef USE_SKINNING
	vec4 skinVertex = bindMatrix * vec4( transformed, 1.0 );
	vec4 skinned = vec4( 0.0 );
	skinned += boneMatX * skinVertex * skinWeight.x;
	skinned += boneMatY * skinVertex * skinWeight.y;
	skinned += boneMatZ * skinVertex * skinWeight.z;
	skinned += boneMatW * skinVertex * skinWeight.w;
	transformed = ( bindMatrixInverse * skinned ).xyz;
#endif`,vm=`#ifdef USE_SKINNING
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
#endif`,ym=`float specularStrength;
#ifdef USE_SPECULARMAP
	vec4 texelSpecular = texture2D( specularMap, vSpecularMapUv );
	specularStrength = texelSpecular.r;
#else
	specularStrength = 1.0;
#endif`,Sm=`#ifdef USE_SPECULARMAP
	uniform sampler2D specularMap;
#endif`,Mm=`#if defined( TONE_MAPPING )
	gl_FragColor.rgb = toneMapping( gl_FragColor.rgb );
#endif`,bm=`#ifndef saturate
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
vec3 CustomToneMapping( vec3 color ) { return color; }`,wm=`#ifdef USE_TRANSMISSION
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
#endif`,Tm=`#ifdef USE_TRANSMISSION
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
#endif`,Em=`#if defined( USE_UV ) || defined( USE_ANISOTROPY )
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
#endif`,Am=`#if defined( USE_UV ) || defined( USE_ANISOTROPY )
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
#endif`,Rm=`#if defined( USE_UV ) || defined( USE_ANISOTROPY )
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
#endif`;var Cm=`#if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0
	vec4 worldPosition = vec4( transformed, 1.0 );
	#ifdef USE_BATCHING
		worldPosition = batchingMatrix * worldPosition;
	#endif
	#ifdef USE_INSTANCING
		worldPosition = instanceMatrix * worldPosition;
	#endif
	worldPosition = modelMatrix * worldPosition;
#endif`,Pm=`varying vec2 vUv;
uniform mat3 uvTransform;
void main() {
	vUv = ( uvTransform * vec3( uv, 1 ) ).xy;
	gl_Position = vec4( position.xy, 1.0, 1.0 );
}`,Im=`uniform sampler2D t2D;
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
}`,Lm=`varying vec3 vWorldDirection;
#include <common>
void main() {
	vWorldDirection = transformDirection( position, modelMatrix );
	#include <begin_vertex>
	#include <project_vertex>
	gl_Position.z = gl_Position.w;
}`,Nm=`uniform float backgroundBlurriness;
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
}`,Dm=`varying vec3 vWorldDirection;
#include <common>
void main() {
	vWorldDirection = transformDirection( position, modelMatrix );
	#include <begin_vertex>
	#include <project_vertex>
	gl_Position.z = gl_Position.w;
}`,Um=`uniform samplerCube tCube;
uniform float tFlip;
uniform float opacity;
varying vec3 vWorldDirection;
void main() {
	vec4 texColor = textureCube( tCube, vec3( tFlip * vWorldDirection.x, vWorldDirection.yz ) );
	gl_FragColor = texColor;
	gl_FragColor.a *= opacity;
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,Fm=`#include <common>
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
}`,Om=`#if DEPTH_PACKING == 3200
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
}`,Bm=`#define DISTANCE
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
}`,zm=`#define DISTANCE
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
}`,Gm=`varying vec3 vWorldDirection;
#include <common>
void main() {
	vWorldDirection = transformDirection( position, modelMatrix );
	#include <begin_vertex>
	#include <project_vertex>
}`,km=`uniform sampler2D tEquirect;
varying vec3 vWorldDirection;
#include <common>
void main() {
	vec3 direction = normalize( vWorldDirection );
	vec2 sampleUV = equirectUv( direction );
	gl_FragColor = texture2D( tEquirect, sampleUV );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,Hm=`uniform float scale;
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
}`,Wm=`uniform vec3 diffuse;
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
}`,Vm=`#include <common>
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
}`,Xm=`uniform vec3 diffuse;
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
}`,qm=`#define LAMBERT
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
}`,Zm=`#define LAMBERT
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
}`,Ym=`#define MATCAP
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
}`,Jm=`#define MATCAP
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
}`,$m=`#define NORMAL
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
}`,Km=`#define NORMAL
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
}`,Qm=`#define PHONG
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
}`,jm=`#define PHONG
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
}`,e0=`#define STANDARD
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
}`,t0=`#define STANDARD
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
}`,n0=`#define TOON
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
}`,i0=`#define TOON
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
}`,s0=`uniform float size;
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
}`,r0=`uniform vec3 diffuse;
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
}`,a0=`#include <common>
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
}`,o0=`uniform vec3 color;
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
}`,l0=`uniform float rotation;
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
}`,c0=`uniform vec3 diffuse;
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
}`,ht={alphahash_fragment:If,alphahash_pars_fragment:Lf,alphamap_fragment:Nf,alphamap_pars_fragment:Df,alphatest_fragment:Uf,alphatest_pars_fragment:Ff,aomap_fragment:Of,aomap_pars_fragment:Bf,batching_pars_vertex:zf,batching_vertex:Gf,begin_vertex:kf,beginnormal_vertex:Hf,bsdfs:Wf,iridescence_fragment:Vf,bumpmap_pars_fragment:Xf,clipping_planes_fragment:qf,clipping_planes_pars_fragment:Zf,clipping_planes_pars_vertex:Yf,clipping_planes_vertex:Jf,color_fragment:$f,color_pars_fragment:Kf,color_pars_vertex:Qf,color_vertex:jf,common:ep,defaultnormal_vertex:tp,displacementmap_pars_vertex:np,displacementmap_vertex:ip,emissivemap_fragment:sp,emissivemap_pars_fragment:rp,colorspace_fragment:ap,colorspace_pars_fragment:op,envmap_fragment:lp,envmap_common_pars_fragment:cp,envmap_pars_fragment:hp,envmap_pars_vertex:up,envmap_physical_pars_fragment:Mp,envmap_vertex:dp,fog_vertex:fp,fog_pars_vertex:pp,fog_fragment:mp,fog_pars_fragment:gp,gradientmap_pars_fragment:_p,lightmap_pars_fragment:xp,lights_lambert_fragment:vp,lights_lambert_pars_fragment:yp,lights_pars_begin:Sp,lights_toon_fragment:bp,lights_toon_pars_fragment:wp,lights_phong_fragment:Tp,lights_phong_pars_fragment:Ep,lights_physical_fragment:Ap,lights_physical_pars_fragment:Rp,lights_fragment_begin:Cp,lights_fragment_maps:Pp,lights_fragment_end:Ip,lightprobes_pars_fragment:Lp,logdepthbuf_fragment:Np,logdepthbuf_pars_fragment:Dp,logdepthbuf_pars_vertex:Up,logdepthbuf_vertex:Fp,map_fragment:Op,map_pars_fragment:Bp,map_particle_fragment:zp,map_particle_pars_fragment:Gp,metalnessmap_fragment:kp,metalnessmap_pars_fragment:Hp,morphinstance_vertex:Wp,morphcolor_vertex:Vp,morphnormal_vertex:Xp,morphtarget_pars_vertex:qp,morphtarget_vertex:Zp,normal_fragment_begin:Yp,normal_fragment_maps:Jp,normal_pars_fragment:$p,normal_pars_vertex:Kp,normal_vertex:Qp,normalmap_pars_fragment:jp,clearcoat_normal_fragment_begin:em,clearcoat_normal_fragment_maps:tm,clearcoat_pars_fragment:nm,iridescence_pars_fragment:im,opaque_fragment:sm,packing:rm,premultiplied_alpha_fragment:am,project_vertex:om,dithering_fragment:lm,dithering_pars_fragment:cm,roughnessmap_fragment:hm,roughnessmap_pars_fragment:um,shadowmap_pars_fragment:dm,shadowmap_pars_vertex:fm,shadowmap_vertex:pm,shadowmask_pars_fragment:mm,skinbase_vertex:gm,skinning_pars_vertex:_m,skinning_vertex:xm,skinnormal_vertex:vm,specularmap_fragment:ym,specularmap_pars_fragment:Sm,tonemapping_fragment:Mm,tonemapping_pars_fragment:bm,transmission_fragment:wm,transmission_pars_fragment:Tm,uv_pars_fragment:Em,uv_pars_vertex:Am,uv_vertex:Rm,worldpos_vertex:Cm,background_vert:Pm,background_frag:Im,backgroundCube_vert:Lm,backgroundCube_frag:Nm,cube_vert:Dm,cube_frag:Um,depth_vert:Fm,depth_frag:Om,distance_vert:Bm,distance_frag:zm,equirect_vert:Gm,equirect_frag:km,linedashed_vert:Hm,linedashed_frag:Wm,meshbasic_vert:Vm,meshbasic_frag:Xm,meshlambert_vert:qm,meshlambert_frag:Zm,meshmatcap_vert:Ym,meshmatcap_frag:Jm,meshnormal_vert:$m,meshnormal_frag:Km,meshphong_vert:Qm,meshphong_frag:jm,meshphysical_vert:e0,meshphysical_frag:t0,meshtoon_vert:n0,meshtoon_frag:i0,points_vert:s0,points_frag:r0,shadow_vert:a0,shadow_frag:o0,sprite_vert:l0,sprite_frag:c0},we={common:{diffuse:{value:new Ve(16777215)},opacity:{value:1},map:{value:null},mapTransform:{value:new st},alphaMap:{value:null},alphaMapTransform:{value:new st},alphaTest:{value:0}},specularmap:{specularMap:{value:null},specularMapTransform:{value:new st}},envmap:{envMap:{value:null},envMapRotation:{value:new st},reflectivity:{value:1},ior:{value:1.5},refractionRatio:{value:0.98},dfgLUT:{value:null}},aomap:{aoMap:{value:null},aoMapIntensity:{value:1},aoMapTransform:{value:new st}},lightmap:{lightMap:{value:null},lightMapIntensity:{value:1},lightMapTransform:{value:new st}},bumpmap:{bumpMap:{value:null},bumpMapTransform:{value:new st},bumpScale:{value:1}},normalmap:{normalMap:{value:null},normalMapTransform:{value:new st},normalScale:{value:new ye(1,1)}},displacementmap:{displacementMap:{value:null},displacementMapTransform:{value:new st},displacementScale:{value:1},displacementBias:{value:0}},emissivemap:{emissiveMap:{value:null},emissiveMapTransform:{value:new st}},metalnessmap:{metalnessMap:{value:null},metalnessMapTransform:{value:new st}},roughnessmap:{roughnessMap:{value:null},roughnessMapTransform:{value:new st}},gradientmap:{gradientMap:{value:null}},fog:{fogDensity:{value:0.00025},fogNear:{value:1},fogFar:{value:2000},fogColor:{value:new Ve(16777215)}},lights:{ambientLightColor:{value:[]},lightProbe:{value:[]},sunLights:{value:[],properties:{direction:{},color:{}}},sunLightShadows:{value:[],properties:{shadowIntensity:1,shadowBias:{},shadowNormalBias:{},shadowRadius:{},shadowMapSize:{}}},sunShadowMatrix:{value:[]},sunShadowCascade:{value:[]},directionalLights:{value:[],properties:{direction:{},color:{}}},directionalLightShadows:{value:[],properties:{shadowIntensity:1,shadowBias:{},shadowNormalBias:{},shadowRadius:{},shadowMapSize:{}}},directionalShadowMatrix:{value:[]},spotLights:{value:[],properties:{color:{},position:{},direction:{},distance:{},coneCos:{},penumbraCos:{},decay:{}}},spotLightShadows:{value:[],properties:{shadowIntensity:1,shadowBias:{},shadowNormalBias:{},shadowRadius:{},shadowMapSize:{}}},spotLightMap:{value:[]},spotLightMatrix:{value:[]},pointLights:{value:[],properties:{color:{},position:{},decay:{},distance:{}}},pointLightShadows:{value:[],properties:{shadowIntensity:1,shadowBias:{},shadowNormalBias:{},shadowRadius:{},shadowMapSize:{},shadowCameraNear:{},shadowCameraFar:{}}},pointShadowMatrix:{value:[]},hemisphereLights:{value:[],properties:{direction:{},skyColor:{},groundColor:{}}},rectAreaLights:{value:[],properties:{color:{},position:{},width:{},height:{}}},ltc_1:{value:null},ltc_2:{value:null},probesSH:{value:[]},probesMin:{value:[]},probesMax:{value:[]},probesResolution:{value:[]}},points:{diffuse:{value:new Ve(16777215)},opacity:{value:1},size:{value:1},scale:{value:1},map:{value:null},alphaMap:{value:null},alphaMapTransform:{value:new st},alphaTest:{value:0},uvTransform:{value:new st}},sprite:{diffuse:{value:new Ve(16777215)},opacity:{value:1},center:{value:new ye(0.5,0.5)},rotation:{value:0},map:{value:null},mapTransform:{value:new st},alphaMap:{value:null},alphaMapTransform:{value:new st},alphaTest:{value:0}}},ei={basic:{uniforms:mn([we.common,we.specularmap,we.envmap,we.aomap,we.lightmap,we.fog]),vertexShader:ht.meshbasic_vert,fragmentShader:ht.meshbasic_frag},lambert:{uniforms:mn([we.common,we.specularmap,we.envmap,we.aomap,we.lightmap,we.emissivemap,we.bumpmap,we.normalmap,we.displacementmap,we.fog,we.lights,{emissive:{value:new Ve(0)},envMapIntensity:{value:1}}]),vertexShader:ht.meshlambert_vert,fragmentShader:ht.meshlambert_frag},phong:{uniforms:mn([we.common,we.specularmap,we.envmap,we.aomap,we.lightmap,we.emissivemap,we.bumpmap,we.normalmap,we.displacementmap,we.fog,we.lights,{emissive:{value:new Ve(0)},specular:{value:new Ve(1118481)},shininess:{value:30},envMapIntensity:{value:1}}]),vertexShader:ht.meshphong_vert,fragmentShader:ht.meshphong_frag},standard:{uniforms:mn([we.common,we.envmap,we.aomap,we.lightmap,we.emissivemap,we.bumpmap,we.normalmap,we.displacementmap,we.roughnessmap,we.metalnessmap,we.fog,we.lights,{emissive:{value:new Ve(0)},roughness:{value:1},metalness:{value:0},envMapIntensity:{value:1}}]),vertexShader:ht.meshphysical_vert,fragmentShader:ht.meshphysical_frag},toon:{uniforms:mn([we.common,we.aomap,we.lightmap,we.emissivemap,we.bumpmap,we.normalmap,we.displacementmap,we.gradientmap,we.fog,we.lights,{emissive:{value:new Ve(0)}}]),vertexShader:ht.meshtoon_vert,fragmentShader:ht.meshtoon_frag},matcap:{uniforms:mn([we.common,we.bumpmap,we.normalmap,we.displacementmap,we.fog,{matcap:{value:null}}]),vertexShader:ht.meshmatcap_vert,fragmentShader:ht.meshmatcap_frag},points:{uniforms:mn([we.points,we.fog]),vertexShader:ht.points_vert,fragmentShader:ht.points_frag},dashed:{uniforms:mn([we.common,we.fog,{scale:{value:1},dashSize:{value:1},totalSize:{value:2}}]),vertexShader:ht.linedashed_vert,fragmentShader:ht.linedashed_frag},depth:{uniforms:mn([we.common,we.displacementmap]),vertexShader:ht.depth_vert,fragmentShader:ht.depth_frag},normal:{uniforms:mn([we.common,we.bumpmap,we.normalmap,we.displacementmap,{opacity:{value:1}}]),vertexShader:ht.meshnormal_vert,fragmentShader:ht.meshnormal_frag},sprite:{uniforms:mn([we.sprite,we.fog]),vertexShader:ht.sprite_vert,fragmentShader:ht.sprite_frag},background:{uniforms:{uvTransform:{value:new st},t2D:{value:null},backgroundIntensity:{value:1}},vertexShader:ht.background_vert,fragmentShader:ht.background_frag},backgroundCube:{uniforms:{envMap:{value:null},backgroundBlurriness:{value:0},backgroundIntensity:{value:1},backgroundRotation:{value:new st}},vertexShader:ht.backgroundCube_vert,fragmentShader:ht.backgroundCube_frag},cube:{uniforms:{tCube:{value:null},tFlip:{value:-1},opacity:{value:1}},vertexShader:ht.cube_vert,fragmentShader:ht.cube_frag},equirect:{uniforms:{tEquirect:{value:null}},vertexShader:ht.equirect_vert,fragmentShader:ht.equirect_frag},distance:{uniforms:mn([we.common,we.displacementmap,{referencePosition:{value:new C},nearDistance:{value:1},farDistance:{value:1000}}]),vertexShader:ht.distance_vert,fragmentShader:ht.distance_frag},shadow:{uniforms:mn([we.lights,we.fog,{color:{value:new Ve(0)},opacity:{value:1}}]),vertexShader:ht.shadow_vert,fragmentShader:ht.shadow_frag}};ei.physical={uniforms:mn([ei.standard.uniforms,{clearcoat:{value:0},clearcoatMap:{value:null},clearcoatMapTransform:{value:new st},clearcoatNormalMap:{value:null},clearcoatNormalMapTransform:{value:new st},clearcoatNormalScale:{value:new ye(1,1)},clearcoatRoughness:{value:0},clearcoatRoughnessMap:{value:null},clearcoatRoughnessMapTransform:{value:new st},diffuseRoughness:{value:0},diffuseRoughnessMap:{value:null},diffuseRoughnessMapTransform:{value:new st},dispersion:{value:0},retroreflectivity:{value:0},iridescence:{value:0},iridescenceMap:{value:null},iridescenceMapTransform:{value:new st},iridescenceIOR:{value:1.3},iridescenceThicknessMinimum:{value:100},iridescenceThicknessMaximum:{value:400},iridescenceThicknessMap:{value:null},iridescenceThicknessMapTransform:{value:new st},sheen:{value:0},sheenColor:{value:new Ve(0)},sheenColorMap:{value:null},sheenColorMapTransform:{value:new st},sheenRoughness:{value:1},sheenRoughnessMap:{value:null},sheenRoughnessMapTransform:{value:new st},transmission:{value:0},transmissionMap:{value:null},transmissionMapTransform:{value:new st},transmissionSamplerSize:{value:new ye},transmissionSamplerMap:{value:null},thickness:{value:0},thicknessMap:{value:null},thicknessMapTransform:{value:new st},attenuationDistance:{value:0},attenuationColor:{value:new Ve(0)},specularColor:{value:new Ve(1,1,1)},specularColorMap:{value:null},specularColorMapTransform:{value:new st},specularIntensity:{value:1},specularIntensityMap:{value:null},specularIntensityMapTransform:{value:new st},anisotropyVector:{value:new ye},anisotropyMap:{value:null},anisotropyMapTransform:{value:new st}}]),vertexShader:ht.meshphysical_vert,fragmentShader:ht.meshphysical_frag};var Ia={r:0,b:0,g:0},h0=new Rt,Lu=new st;Lu.set(-1,0,0,0,1,0,0,0,1);function u0(e,t,n,i,s,r){let a=new Ve(0),o=s===!0?0:1,l,c,h=null,d=0,u=null;function f(b){let w=b.isScene===!0?b.background:null;if(w&&w.isTexture){let y=b.backgroundBlurriness>0;w=t.get(w,y)}return w}function _(b){let w=!1,y=f(b);if(y===null)p(a,o);else if(y&&y.isColor)p(y,1),w=!0;let E=e.xr.getEnvironmentBlendMode();if(E==="additive")n.buffers.color.setClear(0,0,0,1,r);else if(E==="alpha-blend")n.buffers.color.setClear(0,0,0,0,r);if(e.autoClear||w)n.buffers.depth.setTest(!0),n.buffers.depth.setMask(!0),n.buffers.color.setMask(!0),e.clear(e.autoClearColor,e.autoClearDepth,e.autoClearStencil)}function S(b,w){let y=f(w);if(y&&y.isCubeTexture){if(c===void 0)c=new Nt(new Ps(1,1,1),new an({name:"BackgroundCubeMaterial",uniforms:Qi(ei.backgroundCube.uniforms),vertexShader:ei.backgroundCube.vertexShader,fragmentShader:ei.backgroundCube.fragmentShader,side:fn,depthTest:!1,depthWrite:!1,fog:!1,allowOverride:!1})),c.geometry.deleteAttribute("normal"),c.geometry.deleteAttribute("uv"),c.onBeforeRender=function(E,R,g){this.matrixWorld.copyPosition(g.matrixWorld)},Object.defineProperty(c.material,"envMap",{get:function(){return this.uniforms.envMap.value}}),i.update(c);if(c.material.uniforms.envMap.value=y,c.material.uniforms.backgroundBlurriness.value=w.backgroundBlurriness,c.material.uniforms.backgroundIntensity.value=w.backgroundIntensity,c.material.uniforms.backgroundRotation.value.setFromMatrix4(h0.makeRotationFromEuler(w.backgroundRotation)).transpose(),y.isRenderTargetTexture===!1)c.material.uniforms.backgroundRotation.value.premultiply(Lu);if(c.material.toneMapped=gt.getTransfer(y.colorSpace)!==Ct,h!==y||d!==y.version||u!==e.toneMapping)c.material.needsUpdate=!0,h=y,d=y.version,u=e.toneMapping;c.layers.enableAll(),b.unshift(c,c.geometry,c.material,0,0,null)}else if(y&&y.isTexture){if(l===void 0)l=new Nt(new Ki(2,2),new an({name:"BackgroundMaterial",uniforms:Qi(ei.background.uniforms),vertexShader:ei.background.vertexShader,fragmentShader:ei.background.fragmentShader,side:Mi,depthTest:!1,depthWrite:!1,fog:!1,allowOverride:!1})),l.geometry.deleteAttribute("normal"),Object.defineProperty(l.material,"map",{get:function(){return this.uniforms.t2D.value}}),i.update(l);if(l.material.uniforms.t2D.value=y,l.material.uniforms.backgroundIntensity.value=w.backgroundIntensity,l.material.toneMapped=gt.getTransfer(y.colorSpace)!==Ct,y.matrixAutoUpdate===!0)y.updateMatrix();if(l.material.uniforms.uvTransform.value.copy(y.matrix),h!==y||d!==y.version||u!==e.toneMapping)l.material.needsUpdate=!0,h=y,d=y.version,u=e.toneMapping;l.layers.enableAll(),b.unshift(l,l.geometry,l.material,0,0,null)}}function p(b,w){b.getRGB(Ia,Nl(e)),n.buffers.color.setClear(Ia.r,Ia.g,Ia.b,w,r)}function m(){if(c!==void 0)c.geometry.dispose(),c.material.dispose(),c=void 0;if(l!==void 0)l.geometry.dispose(),l.material.dispose(),l=void 0}return{getClearColor:function(){return a},setClearColor:function(b,w=1){a.set(b),o=w,p(a,o)},getClearAlpha:function(){return o},setClearAlpha:function(b){o=b,p(a,o)},render:_,addToRenderList:S,dispose:m}}function d0(e,t){let n=e.getParameter(e.MAX_VERTEX_ATTRIBS),i={},s=u(null),r=s,a=!1;function o(N,G,j,A,X){let Y=!1,z=d(N,A,j,G);if(r!==z)r=z,c(r.object);if(Y=f(N,A,j,X),Y)_(N,A,j,X);if(X!==null)t.update(X,e.ELEMENT_ARRAY_BUFFER);if(Y||a){if(a=!1,y(N,G,j,A),X!==null)e.bindBuffer(e.ELEMENT_ARRAY_BUFFER,t.get(X).buffer)}}function l(){return e.createVertexArray()}function c(N){return e.bindVertexArray(N)}function h(N){return e.deleteVertexArray(N)}function d(N,G,j,A){let X=A.wireframe===!0,Y=i[G.id];if(Y===void 0)Y={},i[G.id]=Y;let z=N.isInstancedMesh===!0?N.id:0,le=Y[z];if(le===void 0)le={},Y[z]=le;let W=le[j.id];if(W===void 0)W={},le[j.id]=W;let Z=W[X];if(Z===void 0)Z=u(l()),W[X]=Z;return Z}function u(N){let G=[],j=[],A=[];for(let X=0;X<n;X++)G[X]=0,j[X]=0,A[X]=0;return{geometry:null,program:null,wireframe:!1,newAttributes:G,enabledAttributes:j,attributeDivisors:A,object:N,attributes:{},index:null}}function f(N,G,j,A){let X=r.attributes,Y=G.attributes,z=0,le=j.getAttributes();for(let W in le)if(le[W].location>=0){let se=X[W],Re=Y[W];if(Re===void 0){if(W==="instanceMatrix"&&N.instanceMatrix)Re=N.instanceMatrix;if(W==="instanceColor"&&N.instanceColor)Re=N.instanceColor}if(se===void 0)return!0;if(se.attribute!==Re)return!0;if(Re&&se.data!==Re.data)return!0;z++}if(r.attributesNum!==z)return!0;if(r.index!==A)return!0;return!1}function _(N,G,j,A){let X={},Y=G.attributes,z=0,le=j.getAttributes();for(let W in le)if(le[W].location>=0){let se=Y[W];if(se===void 0){if(W==="instanceMatrix"&&N.instanceMatrix)se=N.instanceMatrix;if(W==="instanceColor"&&N.instanceColor)se=N.instanceColor}let Re={};if(Re.attribute=se,se&&se.data)Re.data=se.data;X[W]=Re,z++}r.attributes=X,r.attributesNum=z,r.index=A}function S(){let N=r.newAttributes;for(let G=0,j=N.length;G<j;G++)N[G]=0}function p(N){m(N,0)}function m(N,G){let j=r.newAttributes,A=r.enabledAttributes,X=r.attributeDivisors;if(j[N]=1,A[N]===0)e.enableVertexAttribArray(N),A[N]=1;if(X[N]!==G)e.vertexAttribDivisor(N,G),X[N]=G}function b(){let N=r.newAttributes,G=r.enabledAttributes;for(let j=0,A=G.length;j<A;j++)if(G[j]!==N[j])e.disableVertexAttribArray(j),G[j]=0}function w(N,G,j,A,X,Y,z){if(z===!0)e.vertexAttribIPointer(N,G,j,X,Y);else e.vertexAttribPointer(N,G,j,A,X,Y)}function y(N,G,j,A){S();let X=A.attributes,Y=j.getAttributes(),z=G.defaultAttributeValues;for(let le in Y){let W=Y[le];if(W.location>=0){let Z=X[le];if(Z===void 0){if(le==="instanceMatrix"&&N.instanceMatrix)Z=N.instanceMatrix;if(le==="instanceColor"&&N.instanceColor)Z=N.instanceColor}if(Z!==void 0){let se=Z.normalized,Re=Z.itemSize,J=t.get(Z);if(J===void 0)continue;let{buffer:ie,type:Pe,bytesPerElement:De}=J,Ue=Pe===e.INT||Pe===e.UNSIGNED_INT||Z.gpuType===Co;if(Z.isInterleavedBufferAttribute){let be=Z.data,ft=be.isInterleavedBuffer===!0?be.stride:be.itemSize,at=Z.offset;if(be.isInstancedInterleavedBuffer||be.isInstancedBufferAttribute){for(let Xe=0;Xe<W.locationSize;Xe++)m(W.location+Xe,be.meshPerAttribute);if(N.isInstancedMesh!==!0&&A._maxInstanceCount===void 0)A._maxInstanceCount=be.meshPerAttribute*be.count}else for(let Xe=0;Xe<W.locationSize;Xe++)p(W.location+Xe);e.bindBuffer(e.ARRAY_BUFFER,ie);for(let Xe=0;Xe<W.locationSize;Xe++)w(W.location+Xe,Re/W.locationSize,Pe,se,ft*De,(at+Re/W.locationSize*Xe)*De,Ue)}else{if(Z.isInstancedBufferAttribute){for(let be=0;be<W.locationSize;be++)m(W.location+be,Z.meshPerAttribute);if(N.isInstancedMesh!==!0&&A._maxInstanceCount===void 0)A._maxInstanceCount=Z.meshPerAttribute*Z.count}else for(let be=0;be<W.locationSize;be++)p(W.location+be);e.bindBuffer(e.ARRAY_BUFFER,ie);for(let be=0;be<W.locationSize;be++)w(W.location+be,Re/W.locationSize,Pe,se,Re*De,Re/W.locationSize*be*De,Ue)}}else if(z!==void 0){let se=z[le];if(se!==void 0)switch(se.length){case 2:e.vertexAttrib2fv(W.location,se);break;case 3:e.vertexAttrib3fv(W.location,se);break;case 4:e.vertexAttrib4fv(W.location,se);break;default:e.vertexAttrib1fv(W.location,se)}}}}b()}function E(){I();for(let N in i){let G=i[N];for(let j in G){let A=G[j];for(let X in A){let Y=A[X];for(let z in Y)h(Y[z].object),delete Y[z];delete A[X]}}delete i[N]}}function R(N){if(i[N.id]===void 0)return;let G=i[N.id];for(let j in G){let A=G[j];for(let X in A){let Y=A[X];for(let z in Y)h(Y[z].object),delete Y[z];delete A[X]}}delete i[N.id]}function g(N){for(let G in i){let j=i[G];for(let A in j){let X=j[A];if(X[N.id]===void 0)continue;let Y=X[N.id];for(let z in Y)h(Y[z].object),delete Y[z];delete X[N.id]}}}function M(N){for(let G in i){let j=i[G],A=N.isInstancedMesh===!0?N.id:0,X=j[A];if(X===void 0)continue;for(let Y in X){let z=X[Y];for(let le in z)h(z[le].object),delete z[le];delete X[Y]}if(delete j[A],Object.keys(j).length===0)delete i[G]}}function I(){if(O(),a=!0,r===s)return;r=s,c(r.object)}function O(){s.geometry=null,s.program=null,s.wireframe=!1}return{setup:o,reset:I,resetDefaultState:O,dispose:E,releaseStatesOfGeometry:R,releaseStatesOfObject:M,releaseStatesOfProgram:g,initAttributes:S,enableAttribute:p,disableUnusedAttributes:b}}function f0(e,t,n){let i;function s(l){i=l}function r(l,c){e.drawArrays(i,l,c),n.update(c,i,1)}function a(l,c,h){if(h===0)return;e.drawArraysInstanced(i,l,c,h),n.update(c,i,h)}function o(l,c,h){if(h===0)return;t.get("WEBGL_multi_draw").multiDrawArraysWEBGL(i,l,0,c,0,h);let u=0;for(let f=0;f<h;f++)u+=c[f];n.update(u,i,1)}this.setMode=s,this.render=r,this.renderInstances=a,this.renderMultiDraw=o}function p0(e,t,n,i){let s;function r(){if(s!==void 0)return s;if(t.has("EXT_texture_filter_anisotropic")===!0){let g=t.get("EXT_texture_filter_anisotropic");s=e.getParameter(g.MAX_TEXTURE_MAX_ANISOTROPY_EXT)}else s=0;return s}function a(g){if(g!==hi&&i.convert(g)!==e.getParameter(e.IMPLEMENTATION_COLOR_READ_FORMAT))return!1;return!0}function o(g){let M=g===Qn&&(t.has("EXT_color_buffer_half_float")||t.has("EXT_color_buffer_float"));if(g!==On&&g!==ci&&!M&&i.convert(g)!==e.getParameter(e.IMPLEMENTATION_COLOR_READ_TYPE))return!1;return!0}function l(g){if(g==="highp"){if(e.getShaderPrecisionFormat(e.VERTEX_SHADER,e.HIGH_FLOAT).precision>0&&e.getShaderPrecisionFormat(e.FRAGMENT_SHADER,e.HIGH_FLOAT).precision>0)return"highp";g="mediump"}if(g==="mediump"){if(e.getShaderPrecisionFormat(e.VERTEX_SHADER,e.MEDIUM_FLOAT).precision>0&&e.getShaderPrecisionFormat(e.FRAGMENT_SHADER,e.MEDIUM_FLOAT).precision>0)return"mediump"}return"lowp"}let c=n.precision!==void 0?n.precision:"highp",h=l(c);if(h!==c)Ye("WebGLRenderer:",c,"not supported, using",h,"instead."),c=h;let d=n.reversedDepthBuffer===!0&&t.has("EXT_clip_control"),u=n.logarithmicDepthBuffer===!0&&d===!1;if(n.reversedDepthBuffer===!0&&d===!1)Ye("WebGLRenderer: Unable to use reversed depth buffer due to missing EXT_clip_control extension. Fallback to default depth buffer.");if(n.logarithmicDepthBuffer===!0&&d===!0)Ye("WebGLRenderer: Logarithmic depth buffer is ignored when reversed depth buffer is enabled.");let f=e.getParameter(e.MAX_TEXTURE_IMAGE_UNITS),_=e.getParameter(e.MAX_VERTEX_TEXTURE_IMAGE_UNITS),S=e.getParameter(e.MAX_TEXTURE_SIZE),p=e.getParameter(e.MAX_CUBE_MAP_TEXTURE_SIZE),m=e.getParameter(e.MAX_VERTEX_ATTRIBS),b=e.getParameter(e.MAX_VERTEX_UNIFORM_VECTORS),w=e.getParameter(e.MAX_VARYING_VECTORS),y=e.getParameter(e.MAX_FRAGMENT_UNIFORM_VECTORS),E=e.getParameter(e.MAX_SAMPLES),R=e.getParameter(e.SAMPLES);return{isWebGL2:!0,getMaxAnisotropy:r,getMaxPrecision:l,textureFormatReadable:a,textureTypeReadable:o,precision:c,logarithmicDepthBuffer:u,reversedDepthBuffer:d,maxTextures:f,maxVertexTextures:_,maxTextureSize:S,maxCubemapSize:p,maxAttributes:m,maxVertexUniforms:b,maxVaryings:w,maxFragmentUniforms:y,maxSamples:E,samples:R}}function m0(e){let t=this,n=null,i=0,s=!1,r=!1,a=new Jn,o=new st,l={value:null,needsUpdate:!1};this.uniform=l,this.numPlanes=0,this.numIntersection=0,this.init=function(d,u){let f=d.length!==0||u||i!==0||s;return s=u,i=d.length,f},this.beginShadows=function(){r=!0,h(null)},this.endShadows=function(){r=!1},this.setGlobalState=function(d,u){n=h(d,u,0)},this.setState=function(d,u,f){let{clippingPlanes:_,clipIntersection:S,clipShadows:p}=d,m=e.get(d);if(!s||_===null||_.length===0||r&&!p)if(r)h(null);else c();else{let b=r?0:i,w=b*4,y=m.clippingState||null;l.value=y,y=h(_,u,w,f);for(let E=0;E!==w;++E)y[E]=n[E];m.clippingState=y,this.numIntersection=S?this.numPlanes:0,this.numPlanes+=b}};function c(){if(l.value!==n)l.value=n,l.needsUpdate=i>0;t.numPlanes=i,t.numIntersection=0}function h(d,u,f,_){let S=d!==null?d.length:0,p=null;if(S!==0){if(p=l.value,_!==!0||p===null){let m=f+S*4,b=u.matrixWorldInverse;if(o.getNormalMatrix(b),p===null||p.length<m)p=new Float32Array(m);for(let w=0,y=f;w!==S;++w,y+=4)a.copy(d[w]).applyMatrix4(b,o),a.normal.toArray(p,y),p[y+3]=a.constant}l.value=p,l.needsUpdate=!0}return t.numPlanes=S,t.numIntersection=0,p}}class Da extends Cn{constructor(e=1,t={}){super(e,e,t);this.isWebGLCubeRenderTarget=!0;let n={width:e,height:e,depth:1},i=[n,n,n,n,n,n];this.texture=new _a(i),this._setTextureOptions(t),this.texture.isRenderTargetTexture=!0}fromEquirectangularTexture(e,t){this.texture.type=t.type,this.texture.colorSpace=t.colorSpace,this.texture.generateMipmaps=t.generateMipmaps,this.texture.minFilter=t.minFilter,this.texture.magFilter=t.magFilter;let n={uniforms:{tEquirect:{value:null}},vertexShader:`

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
			`},i=new Ps(5,5,5),s=new an({name:"CubemapFromEquirect",uniforms:Qi(n.uniforms),vertexShader:n.vertexShader,fragmentShader:n.fragmentShader,side:fn,blending:Vi});s.uniforms.tEquirect.value=t;let r=new Nt(i,s),a=t.minFilter;if(t.minFilter===wi)t.minFilter=Rn;return new vr(1,10,this).update(e,r),t.minFilter=a,r.geometry.dispose(),r.material.dispose(),this}clear(e,t=!0,n=!0,i=!0){let s=e.getRenderTarget();for(let r=0;r<6;r++)e.setRenderTarget(this,r),e.clear(t,n,i);e.setRenderTarget(s)}}var hu=256,g0=3,_0=20,Nu=256,Du=16,x0=3,v0=new C,y0=new Ve;class Na{constructor(e){this._renderer=e,this._cubeSize=0,this._sourceTarget=null,this._cubeCamera=new vr(1,10,null),this._boxMesh=new Nt(new Ps(5,5,5),null),this._cubemapMaterial=null,this._equirectMaterial=null,this._blurMaterial=null,this._ggxMaterial=null,this._integrationMaterial=null}fromScene(e,t=0,n=0.1,i=100,s={}){let{size:r=256,position:a=v0}=s,o=this._renderer;this._setSize(r);let l=this._allocateTarget(),c=this._getSourceTarget(!0);if(t>0)c.texture.mipmapsAutoUpdate=!1;let{autoClear:h,autoClearColor:d,autoClearDepth:u,autoClearStencil:f}=o,_=e.background;if(o.autoClear=!0,o.autoClearColor=!0,o.autoClearDepth=!0,o.autoClearStencil=!0,_===null)e.background=o.getClearColor(y0);let S=new vr(n,i,c);if(S.position.copy(a),S.update(o,e),o.autoClear=h,o.autoClearColor=d,o.autoClearDepth=u,o.autoClearStencil=f,e.background=_,t>0)c.texture.mipmapsAutoUpdate=!0,this._blur(l,t);return this._applyPMREM(l),l}fromEquirectangular(e,t=null){return this._fromTexture(e,t)}fromCubemap(e,t=null){return this._fromTexture(e,t)}compileCubemapShader(){if(this._cubemapMaterial===null)this._cubemapMaterial=fu(),this._compileMaterial(this._cubemapMaterial)}compileEquirectangularShader(){if(this._equirectMaterial===null)this._equirectMaterial=du(),this._compileMaterial(this._equirectMaterial)}dispose(){if(this._sourceTarget!==null)this._sourceTarget.dispose();if(this._cubemapMaterial!==null)this._cubemapMaterial.dispose();if(this._equirectMaterial!==null)this._equirectMaterial.dispose();if(this._blurMaterial!==null)this._blurMaterial.dispose();if(this._ggxMaterial!==null)this._ggxMaterial.dispose();if(this._integrationMaterial!==null)this._integrationMaterial.dispose();this._boxMesh.geometry.dispose()}static lodToRoughness(e,t){return t>0?1-Math.sqrt(1-e/t):0}_setSize(e){this._cubeSize=Math.max(hu,Sl(e))}_fromTexture(e,t){if(e.mapping===ir||e.mapping===Es)this._setSize(e.image.length===0?hu:e.image[0].width||e.image[0].image.width);else this._setSize(e.image.width/4);let n=t||this._allocateTarget();return this._textureToCubemap(e),this._applyPMREM(n),n}_allocateTarget(){let e=this._cubeSize,t=uu(e,!1,!1),n=Math.log2(e)-g0;for(let i=0;i<=n;i++)t.texture.mipmaps.push({width:e>>i,height:e>>i});return t.texture.name="PMREM",t.texture.isPMREMTexture=!0,t}_getSourceTarget(e=!1){let t=this._cubeSize,n=this._sourceTarget;if(n===null||n.width!==t||e&&n.depthBuffer===!1){if(n!==null)n.dispose();this._sourceTarget=uu(t,!0,e)}return this._sourceTarget}_compileMaterial(e){this._boxMesh.material=e,this._renderer.compile(this._boxMesh,this._cubeCamera.children[0])}_renderCube(e,t,n){let i=this._boxMesh,s=this._cubeCamera;i.material=n,s.renderTarget=e,s.activeMipmapLevel=t;let r=e.width>>t;e.viewport.set(0,0,r,r),s.update(this._renderer,i),e.viewport.set(0,0,e.width,e.height)}_textureToCubemap(e){let t;if(e.mapping===ir||e.mapping===Es){if(this._cubemapMaterial===null)this._cubemapMaterial=fu();t=this._cubemapMaterial,t.uniforms.flipEnvMap.value=e.isRenderTargetTexture===!1?-1:1}else{if(this._equirectMaterial===null)this._equirectMaterial=du();t=this._equirectMaterial}t.uniforms.envMap.value=e,this._renderCube(this._getSourceTarget(),0,t)}_applyPMREM(e){if(this._ggxMaterial===null)this._ggxMaterial=S0(),this._integrationMaterial=M0();let t=this._cubeSize,n=e.texture.mipmaps.length-1,i=this._ggxMaterial.uniforms;i.envMap.value=this._sourceTarget.texture;let s=this._integrationMaterial.uniforms;s.envMap.value=this._sourceTarget.texture,s.sourceLod.value=Math.log2(t/Du);for(let r=0;r<=n;r++){let a=Na.lodToRoughness(r,n);if(r>n-x0)s.roughness.value=a,this._renderCube(e,r,this._integrationMaterial);else{let o=a>0?Math.log2(t)+0.5*Math.log2(6/(Nu*Math.pow(a,4)))+0.5:0;i.roughness.value=a,i.lodBias.value=o,this._renderCube(e,r,this._ggxMaterial)}}}_blur(e,t){if(this._blurMaterial===null)this._blurMaterial=b0();let n=this._blurMaterial,i=n.uniforms,s=this._sourceTarget;i.sigma.value=Math.min(t,Math.PI)/Math.SQRT2,i.envMap.value=s.texture,this._renderCube(e,0,n),i.envMap.value=e.texture,this._renderCube(s,0,n)}}function uu(e,t,n){return new Da(e,{minFilter:wi,generateMipmaps:t,type:Qn,colorSpace:dl,depthBuffer:n})}function br(e,t,n){return new an({name:e,uniforms:t,vertexShader:ht.cube_vert,fragmentShader:n,side:fn,blending:Vi,depthTest:!1,depthWrite:!1})}function S0(){return br("PMREMGGXConvolution",{envMap:{value:null},roughness:{value:0},lodBias:{value:0}},`

		#define GGX_SAMPLES ${Nu}u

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
	`)}function M0(){return br("PMREMGGXIntegration",{envMap:{value:null},roughness:{value:0},sourceLod:{value:0},sourceSize:{value:Du}},`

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
	`)}function b0(){return br("PMREMSphericalGaussianBlur",{envMap:{value:null},sigma:{value:0}},`

		#define SAMPLES ${_0}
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
	`)}function du(){return br("PMREMEquirectangularToCubemap",{envMap:{value:null}},`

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
	`)}function fu(){return br("PMREMCubemapToCubemap",{envMap:{value:null},flipEnvMap:{value:-1}},`

		varying vec3 vWorldDirection;

		uniform samplerCube envMap;
		uniform float flipEnvMap;

		void main() {

			gl_FragColor = vec4( textureCube( envMap, vec3( flipEnvMap * vWorldDirection.x, vWorldDirection.yz ) ).rgb, 1.0 );

		}
	`)}function w0(e){let t=new WeakMap,n=new WeakMap,i=null;function s(u,f=!1){if(u===null||u===void 0)return null;if(f)return a(u);return r(u)}function r(u){if(u&&u.isTexture){let f=u.mapping;if(f===na||f===ia)if(t.has(u)){let _=t.get(u).texture;return o(_,u.mapping)}else{let _=u.image;if(_&&_.height>0){let S=new Da(_.height);return S.fromEquirectangularTexture(e,u),t.set(u,S),u.addEventListener("dispose",c),o(S.texture,u.mapping)}else return null}}return u}function a(u){if(u&&u.isTexture&&u.isPMREMTexture!==!0){let f=u.mapping,_=f===na||f===ia,S=f===ir||f===Es;if(_||S){let p=n.get(u),m=p!==void 0?p.texture.pmremVersion:0;if(u.isRenderTargetTexture&&u.pmremVersion!==m){if(i===null)i=new Na(e);return p=_?i.fromEquirectangular(u,p):i.fromCubemap(u,p),p.texture.pmremVersion=u.pmremVersion,n.set(u,p),p.texture}else if(p!==void 0)return p.texture;else{let b=u.image;if(_&&b&&b.height>0||S&&b&&l(b)){if(i===null)i=new Na(e);return p=_?i.fromEquirectangular(u):i.fromCubemap(u),p.texture.pmremVersion=u.pmremVersion,n.set(u,p),u.addEventListener("dispose",h),p.texture}else return null}}}return u}function o(u,f){if(f===na)u.mapping=ir;else if(f===ia)u.mapping=Es;return u}function l(u){let f=0,_=6;for(let S=0;S<_;S++)if(u[S]!==void 0)f++;return f===_}function c(u){let f=u.target;f.removeEventListener("dispose",c);let _=t.get(f);if(_!==void 0)t.delete(f),_.dispose()}function h(u){let f=u.target;f.removeEventListener("dispose",h);let _=n.get(f);if(_!==void 0)n.delete(f),_.dispose()}function d(){if(t=new WeakMap,n=new WeakMap,i!==null)i.dispose(),i=null}return{get:s,dispose:d}}function T0(e){let t={};function n(i){if(t[i]!==void 0)return t[i];let s=e.getExtension(i);return t[i]=s,s}return{has:function(i){return n(i)!==null},init:function(){n("EXT_color_buffer_float"),n("WEBGL_clip_cull_distance"),n("OES_texture_float_linear"),n("EXT_color_buffer_half_float"),n("WEBGL_multisampled_render_to_texture"),n("WEBGL_render_shared_exponent")},get:function(i){let s=n(i);if(s===null)ki("WebGLRenderer: "+i+" extension not supported.");return s}}}function E0(e,t,n,i){let s={},r=new WeakMap,a=new FinalizationRegistry((_)=>delete s[_]);function o(_){l(_.target)}function l(_){if(_.index!==null)t.remove(_.index);for(let p in _.attributes)t.remove(_.attributes[p]);_.removeEventListener("dispose",o),delete s[_.id],a.unregister(_);let S=r.get(_);if(S)t.remove(S),r.delete(_);if(i.releaseStatesOfGeometry(_),_.isInstancedBufferGeometry===!0)delete _._maxInstanceCount;n.memory.geometries--}function c(_,S){if(s[S.id]!==void 0)return S;return S.addEventListener("dispose",o),s[S.id]=new WeakRef(S),a.register(S,S.id,S),n.memory.geometries++,S}function h(_){let S=_.attributes;for(let p in S)t.update(S[p],e.ARRAY_BUFFER)}function d(_){let S=_.index,p=_.attributes.position,m=0;if(p===void 0)return;let b=S!==null?S.array.length:p.array.length/3-1,y=new(p.count>=65535?ma:pa)(Math.ceil(b/3)*6,1),E=y.array;if(S!==null){let g=S.array;m=S.version;for(let M=0,I=0;M<b;M+=3){let O=g[M+0],N=g[M+1],G=g[M+2];E[I++]=O,E[I++]=N,E[I++]=N,E[I++]=G,E[I++]=G,E[I++]=O}}else{m=p.version;for(let g=0,M=0;g<b;g+=3){let I=g+0,O=g+1,N=g+2;E[M++]=I,E[M++]=O,E[M++]=O,E[M++]=N,E[M++]=N,E[M++]=I}}y.version=m;let R=r.get(_);if(R)t.remove(R);r.set(_,y)}function u(_){let S=r.get(_);if(S){let p=_.index;if(p!==null){if(S.version<p.version)d(_)}}else d(_);return r.get(_)}function f(){for(let _ in s){let S=s[_].deref();if(S!==void 0)l(S)}}return{get:c,update:h,getWireframeAttribute:u,dispose:f}}function A0(e,t,n){let i;function s(d){i=d}let r,a;function o(d){r=d.type,a=d.bytesPerElement}function l(d,u){e.drawElements(i,u,r,d*a),n.update(u,i,1)}function c(d,u,f){if(f===0)return;e.drawElementsInstanced(i,u,r,d*a,f),n.update(u,i,f)}function h(d,u,f){if(f===0)return;t.get("WEBGL_multi_draw").multiDrawElementsWEBGL(i,u,0,r,d,0,f);let S=0;for(let p=0;p<f;p++)S+=u[p];n.update(S,i,1)}this.setMode=s,this.setIndex=o,this.render=l,this.renderInstances=c,this.renderMultiDraw=h}function R0(e){let t={geometries:0,textures:0},n={frame:0,calls:0,triangles:0,points:0,lines:0};function i(r,a,o){switch(n.calls++,a){case e.TRIANGLES:n.triangles+=o*(r/3);break;case e.LINES:n.lines+=o*(r/2);break;case e.LINE_STRIP:n.lines+=o*(r-1);break;case e.LINE_LOOP:n.lines+=o*r;break;case e.POINTS:n.points+=o*r;break;default:Ke("WebGLInfo: Unknown draw mode:",a);break}}function s(){n.calls=0,n.triangles=0,n.points=0,n.lines=0}return{memory:t,render:n,programs:null,autoReset:!0,reset:s,update:i}}function C0(e,t,n){let i=new WeakMap,s=new zt;function r(a,o,l){let c=a.morphTargetInfluences,h=o.morphAttributes.position||o.morphAttributes.normal||o.morphAttributes.color,d=h!==void 0?h.length:0,u=i.get(o);if(u===void 0||u.count!==d){let I=function(){g.dispose(),i.delete(o),o.removeEventListener("dispose",I)};if(u!==void 0)u.texture.dispose();let f=o.morphAttributes.position!==void 0,_=o.morphAttributes.normal!==void 0,S=o.morphAttributes.color!==void 0,p=o.morphAttributes.position||[],m=o.morphAttributes.normal||[],b=o.morphAttributes.color||[],w=0;if(f===!0)w=1;if(_===!0)w=2;if(S===!0)w=3;let y=o.attributes.position.count*w,E=1;if(y>t.maxTextureSize)E=Math.ceil(y/t.maxTextureSize),y=t.maxTextureSize;let R=new Float32Array(y*E*4*d),g=new da(R,y,E,d);g.type=ci,g.needsUpdate=!0;let M=w*4;for(let O=0;O<d;O++){let N=p[O],G=m[O],j=b[O],A=y*E*4*O;for(let X=0;X<N.count;X++){let Y=X*M;if(f===!0)s.fromBufferAttribute(N,X),R[A+Y+0]=s.x,R[A+Y+1]=s.y,R[A+Y+2]=s.z,R[A+Y+3]=0;if(_===!0)s.fromBufferAttribute(G,X),R[A+Y+4]=s.x,R[A+Y+5]=s.y,R[A+Y+6]=s.z,R[A+Y+7]=0;if(S===!0)s.fromBufferAttribute(j,X),R[A+Y+8]=s.x,R[A+Y+9]=s.y,R[A+Y+10]=s.z,R[A+Y+11]=j.itemSize===4?s.w:1}}u={count:d,texture:g,size:new ye(y,E)},i.set(o,u),o.addEventListener("dispose",I)}if(a.isInstancedMesh===!0&&a.morphTexture!==null)l.getUniforms().setValue(e,"morphTexture",a.morphTexture,n);else{let f=0;for(let S=0;S<c.length;S++)f+=c[S];let _=o.morphTargetsRelative?1:1-f;l.getUniforms().setValue(e,"morphTargetBaseInfluence",_),l.getUniforms().setValue(e,"morphTargetInfluences",c)}l.getUniforms().setValue(e,"morphTargetsTexture",u.texture,n),l.getUniforms().setValue(e,"morphTargetsTextureSize",u.size)}return{update:r}}function P0(e,t,n,i,s){let r=new WeakMap;function a(c){let h=s.render.frame,d=c.geometry,u=t.get(c,d);if(r.get(u)!==h)t.update(u),r.set(u,h);if(c.isInstancedMesh){if(c.hasEventListener("dispose",l)===!1)c.addEventListener("dispose",l);if(r.get(c)!==h){if(n.update(c.instanceMatrix,e.ARRAY_BUFFER),c.instanceColor!==null)n.update(c.instanceColor,e.ARRAY_BUFFER);r.set(c,h)}}if(c.isSkinnedMesh){let f=c.skeleton;if(r.get(f)!==h)f.update(),r.set(f,h)}return u}function o(){r=new WeakMap}function l(c){let h=c.target;if(h.removeEventListener("dispose",l),i.releaseStatesOfObject(h),n.remove(h.instanceMatrix),h.instanceColor!==null)n.remove(h.instanceColor)}return{update:a,dispose:o}}var I0={[Mo]:"LINEAR_TONE_MAPPING",[bo]:"REINHARD_TONE_MAPPING",[wo]:"CINEON_TONE_MAPPING",[To]:"ACES_FILMIC_TONE_MAPPING",[Ao]:"AGX_TONE_MAPPING",[Ro]:"NEUTRAL_TONE_MAPPING",[Eo]:"CUSTOM_TONE_MAPPING"};function L0(e,t,n,i,s,r){let a=new Cn(t,n,{type:e,depthBuffer:s,stencilBuffer:r,samples:i?4:0,storeMultisampledDepthBuffer:!1,storeMultisampledStencilBuffer:!1,resolveDepthBuffer:!1,resolveStencilBuffer:!1}),o=null,l=null,c=null,h=new rn;h.setAttribute("position",new Lt([-1,3,0,-1,-1,0,3,-1,0],3)),h.setAttribute("uv",new Lt([0,2,0,0,2,0],2));let d=new Dl({uniforms:{tDiffuse:{value:null}},vertexShader:`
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
			}`,depthTest:!1,depthWrite:!1}),u=new Nt(h,d),f=new Ra(-1,1,1,-1,0,1),_=null,S=null,p=!1,m,b=null,w=[],y=!1;this.setSize=function(E,R){if(a.setSize(E,R),o!==null)o.setSize(E,R);if(l!==null)l.setSize(E,R);for(let g=0;g<w.length;g++){let M=w[g];if(M.setSize)M.setSize(E,R)}},this.setEffects=function(E){w=E,y=w.length>0&&w[0].isRenderPass===!0;let{width:R,height:g}=a;if(w.length>0&&o===null)o=new Cn(R,g,{type:Qn,depthBuffer:!1,stencilBuffer:!1}),l=new Cn(R,g,{type:Qn,depthBuffer:!1,stencilBuffer:!1});let M=s===!0&&w.some((I)=>I.needsDepthTexture===!0);if(M!==(a.depthTexture!==null)){if(M===!0&&c===null){if(c=new Ri(R,g),r===!0)c.format=Ei,c.type=Xi}a.dispose(),a.depthTexture=M?c:null,a.resolveDepthBuffer=M,a.storeMultisampledDepthBuffer=M}for(let I=0;I<w.length;I++){let O=w[I];if(O.setSize)O.setSize(R,g);if(M&&O.needsDepthTexture===!0&&O.setDepthTexture)O.setDepthTexture(c)}},this.begin=function(E,R){if(p)return!1;if(E.toneMapping===Kn&&w.length===0)return!1;if(b=R,R!==null){let{width:g,height:M}=R;if(a.width!==g||a.height!==M)this.setSize(g,M)}if(y===!1)E.setRenderTarget(a);return m=E.toneMapping,E.toneMapping=Kn,!0},this.hasRenderPass=function(){return y},this.end=function(E,R){E.toneMapping=m,p=!0;let g=a,M=o;for(let I=0;I<w.length;I++){let O=w[I];if(O.enabled===!1)continue;if(O.render(E,M,g,R),O.needsSwap!==!1)g=M,M=M===o?l:o}if(_!==E.outputColorSpace||S!==E.toneMapping){if(_=E.outputColorSpace,S=E.toneMapping,d.defines={},gt.getTransfer(_)===Ct)d.defines.SRGB_TRANSFER="";let I=I0[S];if(I)d.defines[I]="";d.needsUpdate=!0}d.uniforms.tDiffuse.value=g.texture,E.setRenderTarget(b),E.render(u,f),b=null,p=!1},this.isCompositing=function(){return p},this.dispose=function(){if(a.dispose(),o!==null)o.dispose();if(l!==null)l.dispose();h.dispose(),d.dispose()}}var Uu=new $t,Fu=new Ri(1,1),Ou=new xa(1),Bu=new da,zu=new Tl,Gu=new _a,pu=[],mu=[],gu=new Float32Array(16),_u=new Float32Array(9),xu=new Float32Array(4);function Us(e,t,n){let i=e[0];if(i<=0||i>0)return e;let s=t*n,r=pu[s];if(r===void 0)r=new Float32Array(s),pu[s]=r;if(t!==0){i.toArray(r,0);for(let a=1,o=0;a!==t;++a)o+=n,e[a].toArray(r,o)}return r}function Kt(e,t){if(e.length!==t.length)return!1;for(let n=0,i=e.length;n<i;n++)if(e[n]!==t[n])return!1;return!0}function Qt(e,t){for(let n=0,i=t.length;n<i;n++)e[n]=t[n]}function Ua(e,t){let n=mu[t];if(n===void 0)n=new Int32Array(t),mu[t]=n;for(let i=0;i!==t;++i)n[i]=e.allocateTextureUnit();return n}function N0(e,t){let n=this.cache;if(n[0]===t)return;e.uniform1f(this.addr,t),n[0]=t}function D0(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y)e.uniform2f(this.addr,t.x,t.y),n[0]=t.x,n[1]=t.y}else{if(Kt(n,t))return;e.uniform2fv(this.addr,t),Qt(n,t)}}function U0(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y||n[2]!==t.z)e.uniform3f(this.addr,t.x,t.y,t.z),n[0]=t.x,n[1]=t.y,n[2]=t.z}else if(t.r!==void 0){if(n[0]!==t.r||n[1]!==t.g||n[2]!==t.b)e.uniform3f(this.addr,t.r,t.g,t.b),n[0]=t.r,n[1]=t.g,n[2]=t.b}else{if(Kt(n,t))return;e.uniform3fv(this.addr,t),Qt(n,t)}}function F0(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y||n[2]!==t.z||n[3]!==t.w)e.uniform4f(this.addr,t.x,t.y,t.z,t.w),n[0]=t.x,n[1]=t.y,n[2]=t.z,n[3]=t.w}else{if(Kt(n,t))return;e.uniform4fv(this.addr,t),Qt(n,t)}}function O0(e,t){let n=this.cache,i=t.elements;if(i===void 0){if(Kt(n,t))return;e.uniformMatrix2fv(this.addr,!1,t),Qt(n,t)}else{if(Kt(n,i))return;xu.set(i),e.uniformMatrix2fv(this.addr,!1,xu),Qt(n,i)}}function B0(e,t){let n=this.cache,i=t.elements;if(i===void 0){if(Kt(n,t))return;e.uniformMatrix3fv(this.addr,!1,t),Qt(n,t)}else{if(Kt(n,i))return;_u.set(i),e.uniformMatrix3fv(this.addr,!1,_u),Qt(n,i)}}function z0(e,t){let n=this.cache,i=t.elements;if(i===void 0){if(Kt(n,t))return;e.uniformMatrix4fv(this.addr,!1,t),Qt(n,t)}else{if(Kt(n,i))return;gu.set(i),e.uniformMatrix4fv(this.addr,!1,gu),Qt(n,i)}}function G0(e,t){let n=this.cache;if(n[0]===t)return;e.uniform1i(this.addr,t),n[0]=t}function k0(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y)e.uniform2i(this.addr,t.x,t.y),n[0]=t.x,n[1]=t.y}else{if(Kt(n,t))return;e.uniform2iv(this.addr,t),Qt(n,t)}}function H0(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y||n[2]!==t.z)e.uniform3i(this.addr,t.x,t.y,t.z),n[0]=t.x,n[1]=t.y,n[2]=t.z}else{if(Kt(n,t))return;e.uniform3iv(this.addr,t),Qt(n,t)}}function W0(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y||n[2]!==t.z||n[3]!==t.w)e.uniform4i(this.addr,t.x,t.y,t.z,t.w),n[0]=t.x,n[1]=t.y,n[2]=t.z,n[3]=t.w}else{if(Kt(n,t))return;e.uniform4iv(this.addr,t),Qt(n,t)}}function V0(e,t){let n=this.cache;if(n[0]===t)return;e.uniform1ui(this.addr,t),n[0]=t}function X0(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y)e.uniform2ui(this.addr,t.x,t.y),n[0]=t.x,n[1]=t.y}else{if(Kt(n,t))return;e.uniform2uiv(this.addr,t),Qt(n,t)}}function q0(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y||n[2]!==t.z)e.uniform3ui(this.addr,t.x,t.y,t.z),n[0]=t.x,n[1]=t.y,n[2]=t.z}else{if(Kt(n,t))return;e.uniform3uiv(this.addr,t),Qt(n,t)}}function Z0(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y||n[2]!==t.z||n[3]!==t.w)e.uniform4ui(this.addr,t.x,t.y,t.z,t.w),n[0]=t.x,n[1]=t.y,n[2]=t.z,n[3]=t.w}else{if(Kt(n,t))return;e.uniform4uiv(this.addr,t),Qt(n,t)}}function Fa(e){if(e.version===0)e.compareFunction=gl,e.needsUpdate=!0;return e}function Y0(e,t,n){let i=this.cache,s=n.allocateTextureUnit();if(i[0]!==s)e.uniform1i(this.addr,s),i[0]=s;let r;if(this.type===e.SAMPLER_2D_SHADOW)r=Fa(Fu);else r=Uu;n.setTexture2D(t||r,s)}function J0(e,t,n){let i=this.cache,s=n.allocateTextureUnit();if(i[0]!==s)e.uniform1i(this.addr,s),i[0]=s;n.setTexture3D(t||zu,s)}function $0(e,t,n){let i=this.cache,s=n.allocateTextureUnit();if(i[0]!==s)e.uniform1i(this.addr,s),i[0]=s;let r;if(this.type===e.SAMPLER_CUBE_SHADOW)r=Fa(Ou);else r=Gu;n.setTextureCube(t||r,s)}function K0(e,t,n){let i=this.cache,s=n.allocateTextureUnit();if(i[0]!==s)e.uniform1i(this.addr,s),i[0]=s;n.setTexture2DArray(t||Bu,s)}function Q0(e){switch(e){case 5126:return N0;case 35664:return D0;case 35665:return U0;case 35666:return F0;case 35674:return O0;case 35675:return B0;case 35676:return z0;case 5124:case 35670:return G0;case 35667:case 35671:return k0;case 35668:case 35672:return H0;case 35669:case 35673:return W0;case 5125:return V0;case 36294:return X0;case 36295:return q0;case 36296:return Z0;case 35678:case 36198:case 36298:case 36306:case 35682:return Y0;case 35679:case 36299:case 36307:return J0;case 35680:case 36300:case 36308:case 36293:return $0;case 36289:case 36303:case 36311:case 36292:return K0}}function j0(e,t){e.uniform1fv(this.addr,t)}function eg(e,t){let n=Us(t,this.size,2);e.uniform2fv(this.addr,n)}function tg(e,t){let n=Us(t,this.size,3);e.uniform3fv(this.addr,n)}function ng(e,t){let n=Us(t,this.size,4);e.uniform4fv(this.addr,n)}function ig(e,t){let n=Us(t,this.size,4);e.uniformMatrix2fv(this.addr,!1,n)}function sg(e,t){let n=Us(t,this.size,9);e.uniformMatrix3fv(this.addr,!1,n)}function rg(e,t){let n=Us(t,this.size,16);e.uniformMatrix4fv(this.addr,!1,n)}function ag(e,t){e.uniform1iv(this.addr,t)}function og(e,t){e.uniform2iv(this.addr,t)}function lg(e,t){e.uniform3iv(this.addr,t)}function cg(e,t){e.uniform4iv(this.addr,t)}function hg(e,t){e.uniform1uiv(this.addr,t)}function ug(e,t){e.uniform2uiv(this.addr,t)}function dg(e,t){e.uniform3uiv(this.addr,t)}function fg(e,t){e.uniform4uiv(this.addr,t)}function pg(e,t,n){let i=this.cache,s=t.length,r=Ua(n,s);if(!Kt(i,r))e.uniform1iv(this.addr,r),Qt(i,r);let a;if(this.type===e.SAMPLER_2D_SHADOW)a=Fa(Fu);else a=Uu;for(let o=0;o!==s;++o)n.setTexture2D(t[o]||a,r[o])}function mg(e,t,n){let i=this.cache,s=t.length,r=Ua(n,s);if(!Kt(i,r))e.uniform1iv(this.addr,r),Qt(i,r);for(let a=0;a!==s;++a)n.setTexture3D(t[a]||zu,r[a])}function gg(e,t,n){let i=this.cache,s=t.length,r=Ua(n,s);if(!Kt(i,r))e.uniform1iv(this.addr,r),Qt(i,r);let a;if(this.type===e.SAMPLER_CUBE_SHADOW)a=Fa(Ou);else a=Gu;for(let o=0;o!==s;++o)n.setTextureCube(t[o]||a,r[o])}function _g(e,t,n){let i=this.cache,s=t.length,r=Ua(n,s);if(!Kt(i,r))e.uniform1iv(this.addr,r),Qt(i,r);for(let a=0;a!==s;++a)n.setTexture2DArray(t[a]||Bu,r[a])}function xg(e){switch(e){case 5126:return j0;case 35664:return eg;case 35665:return tg;case 35666:return ng;case 35674:return ig;case 35675:return sg;case 35676:return rg;case 5124:case 35670:return ag;case 35667:case 35671:return og;case 35668:case 35672:return lg;case 35669:case 35673:return cg;case 5125:return hg;case 36294:return ug;case 36295:return dg;case 36296:return fg;case 35678:case 36198:case 36298:case 36306:case 35682:return pg;case 35679:case 36299:case 36307:return mg;case 35680:case 36300:case 36308:case 36293:return gg;case 36289:case 36303:case 36311:case 36292:return _g}}class ku{constructor(e,t,n){this.id=e,this.addr=n,this.cache=[],this.type=t.type,this.setValue=Q0(t.type)}}class Hu{constructor(e,t,n){this.id=e,this.addr=n,this.cache=[],this.type=t.type,this.size=t.size,this.setValue=xg(t.type)}}class Wu{constructor(e){this.id=e,this.seq=[],this.map={}}setValue(e,t,n){let i=this.seq;for(let s=0,r=i.length;s!==r;++s){let a=i[s];a.setValue(e,t[a.id],n)}}}var Kl=/(\w+)(\])?(\[|\.)?/g;function vu(e,t){e.seq.push(t),e.map[t.id]=t}function vg(e,t,n){let i=e.name,s=i.length;Kl.lastIndex=0;while(!0){let r=Kl.exec(i),a=Kl.lastIndex,o=r[1],l=r[2]==="]",c=r[3];if(l)o=o|0;if(c===void 0||c==="["&&a+2===s){vu(n,c===void 0?new ku(o,e,t):new Hu(o,e,t));break}else{let d=n.map[o];if(d===void 0)d=new Wu(o),vu(n,d);n=d}}}class Mr{constructor(e,t){this.seq=[],this.map={};let n=e.getProgramParameter(t,e.ACTIVE_UNIFORMS);for(let r=0;r<n;++r){let a=e.getActiveUniform(t,r),o=e.getUniformLocation(t,a.name);vg(a,o,this)}let i=[],s=[];for(let r of this.seq)if(r.type===e.SAMPLER_2D_SHADOW||r.type===e.SAMPLER_CUBE_SHADOW||r.type===e.SAMPLER_2D_ARRAY_SHADOW)i.push(r);else s.push(r);if(i.length>0)this.seq=i.concat(s)}setValue(e,t,n,i){let s=this.map[t];if(s!==void 0)s.setValue(e,n,i)}setOptional(e,t,n){let i=t[n];if(i!==void 0)this.setValue(e,n,i)}static upload(e,t,n,i){for(let s=0,r=t.length;s!==r;++s){let a=t[s],o=n[a.id];if(o.needsUpdate!==!1)a.setValue(e,o.value,i)}}static seqWithValue(e,t){let n=[];for(let i=0,s=e.length;i!==s;++i){let r=e[i];if(r.id in t)n.push(r)}return n}}function yu(e,t,n){let i=e.createShader(t);return e.shaderSource(i,n),e.compileShader(i),i}var yg=37297,Sg=0;function Mg(e,t){let n=e.split(`
`),i=[],s=Math.max(t-6,0),r=Math.min(t+6,n.length);for(let a=s;a<r;a++){let o=a+1;i.push(`${o===t?">":" "} ${o}: ${n[a]}`)}return i.join(`
`)}var Su=new st;function bg(e){gt._getMatrix(Su,gt.workingColorSpace,e);let t=`mat3( ${Su.elements.map((n)=>n.toFixed(4))} )`;switch(gt.getTransfer(e)){case fl:return[t,"LinearTransferOETF"];case Ct:return[t,"sRGBTransferOETF"];default:return Ye("WebGLProgram: Unsupported color space: ",e),[t,"LinearTransferOETF"]}}function Mu(e,t,n){let i=e.getShaderParameter(t,e.COMPILE_STATUS),r=(e.getShaderInfoLog(t)||"").trim();if(i&&r==="")return"";let a=/ERROR: 0:(\d+)/.exec(r);if(a){let o=parseInt(a[1]);return n.toUpperCase()+`

`+r+`

`+Mg(e.getShaderSource(t),o)}else return r}function wg(e,t){let n=bg(t);return[`vec4 ${e}( vec4 value ) {`,`	return ${n[1]}( vec4( ${n[0]} * value.rgb, value.a ) );`,"}"].join(`
`)}var Tg={[Mo]:"Linear",[bo]:"Reinhard",[wo]:"Cineon",[To]:"ACESFilmic",[Ao]:"AgX",[Ro]:"Neutral",[Eo]:"Custom"};function Eg(e,t){let n=Tg[t];if(n===void 0)return Ye("WebGLProgram: Unsupported toneMapping:",t),"vec3 "+e+"( vec3 color ) { return LinearToneMapping( color ); }";return"vec3 "+e+"( vec3 color ) { return "+n+"ToneMapping( color ); }"}var La=new C;function Ag(){gt.getLuminanceCoefficients(La);let e=La.x.toFixed(4),t=La.y.toFixed(4),n=La.z.toFixed(4);return["float luminance( const in vec3 rgb ) {",`	const vec3 weights = vec3( ${e}, ${t}, ${n} );`,"\treturn dot( weights, rgb );","}"].join(`
`)}function Rg(e){return[e.extensionClipCullDistance?"#extension GL_ANGLE_clip_cull_distance : require":"",e.extensionMultiDraw?"#extension GL_ANGLE_multi_draw : require":""].filter(Sr).join(`
`)}function Cg(e){let t=[];for(let n in e){let i=e[n];if(i===!1)continue;t.push("#define "+n+" "+i)}return t.join(`
`)}function Pg(e,t){let n={},i=e.getProgramParameter(t,e.ACTIVE_ATTRIBUTES);for(let s=0;s<i;s++){let r=e.getActiveAttrib(t,s),a=r.name,o=1;if(r.type===e.FLOAT_MAT2)o=2;if(r.type===e.FLOAT_MAT3)o=3;if(r.type===e.FLOAT_MAT4)o=4;n[a]={type:r.type,location:e.getAttribLocation(t,a),locationSize:o}}return n}function Sr(e){return e!==""}function bu(e,t){let n=t.numSpotLightShadows+t.numSpotLightMaps-t.numSpotLightShadowsWithMaps;return e.replace(/NUM_SUN_LIGHTS/g,t.numSunLights).replace(/NUM_DIR_LIGHTS/g,t.numDirLights).replace(/NUM_SPOT_LIGHTS/g,t.numSpotLights).replace(/NUM_SPOT_LIGHT_MAPS/g,t.numSpotLightMaps).replace(/NUM_SPOT_LIGHT_COORDS/g,n).replace(/NUM_RECT_AREA_LIGHTS/g,t.numRectAreaLights).replace(/NUM_POINT_LIGHTS/g,t.numPointLights).replace(/NUM_HEMI_LIGHTS/g,t.numHemiLights).replace(/NUM_SUN_LIGHT_SHADOWS/g,t.numSunLightShadows).replace(/NUM_DIR_LIGHT_SHADOWS/g,t.numDirLightShadows).replace(/NUM_SPOT_LIGHT_SHADOWS_WITH_MAPS/g,t.numSpotLightShadowsWithMaps).replace(/NUM_SPOT_LIGHT_SHADOWS/g,t.numSpotLightShadows).replace(/NUM_POINT_LIGHT_SHADOWS/g,t.numPointLightShadows).replace(/NUM_LIGHT_PROBE_GRIDS/g,t.numLightProbeGrids)}function wu(e,t){return e.replace(/NUM_CLIPPING_PLANES/g,t.numClippingPlanes).replace(/UNION_CLIPPING_PLANES/g,t.numClippingPlanes-t.numClipIntersection)}var Ig=/^[ \t]*#include +<([\w\d./]+)>/gm;function jl(e){return e.replace(Ig,Lg)}function Lg(e,t){let n=ht[t];if(n===void 0)throw Error("THREE.WebGLProgram: Can not resolve #include <"+t+">");return jl(n)}var Ng=/#pragma unroll_loop_start\s+for\s*\(\s*int\s+i\s*=\s*(\d+)\s*;\s*i\s*<\s*(\d+)\s*;\s*i\s*\+\+\s*\)\s*{([\s\S]+?)}\s+#pragma unroll_loop_end/g;function Tu(e){return e.replace(Ng,Dg)}function Dg(e,t,n,i){let s="";for(let r=parseInt(t);r<parseInt(n);r++)s+=i.replace(/\[\s*i\s*\]/g,"[ "+r+" ]").replace(/UNROLLED_LOOP_INDEX/g,r);return s}function Eu(e){let t=`precision ${e.precision} float;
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
#define LOW_PRECISION`;return t}var Ug={[nr]:"SHADOWMAP_TYPE_PCF",[ws]:"SHADOWMAP_TYPE_VSM"};function Fg(e){return Ug[e.shadowMapType]||"SHADOWMAP_TYPE_BASIC"}var Og={[Es]:"ENVMAP_MODE_REFRACTION"};function Bg(e){if(e.envMap===!1)return"ENVMAP_MODE_REFLECTION";return Og[e.envMapMode]||"ENVMAP_MODE_REFLECTION"}var zg={[Eh]:"ENVMAP_BLENDING_MULTIPLY",[Ah]:"ENVMAP_BLENDING_MIX",[Rh]:"ENVMAP_BLENDING_ADD"};function Gg(e){if(e.envMap===!1)return"ENVMAP_BLENDING_NONE";return zg[e.combine]||"ENVMAP_BLENDING_NONE"}function kg(e,t,n,i){let s=e.getContext(),{defines:r,vertexShader:a,fragmentShader:o}=n,l=Fg(n),c=n.envMapPMREM===!0?"ENVMAP_TYPE_PMREM":"ENVMAP_TYPE_CUBE",h=Bg(n),d=Gg(n),u=Rg(n),f=Cg(r),_=s.createProgram(),S,p,m=n.glslVersion?"#version "+n.glslVersion+`
`:"";if(n.isRawShaderMaterial){if(S=["#define SHADER_TYPE "+n.shaderType,"#define SHADER_NAME "+n.shaderName,f].filter(Sr).join(`
`),S.length>0)S+=`
`;if(p=["#define SHADER_TYPE "+n.shaderType,"#define SHADER_NAME "+n.shaderName,f].filter(Sr).join(`
`),p.length>0)p+=`
`}else S=[Eu(n),"#define SHADER_TYPE "+n.shaderType,"#define SHADER_NAME "+n.shaderName,f,n.extensionClipCullDistance?"#define USE_CLIP_DISTANCE":"",n.batching?"#define USE_BATCHING":"",n.batchingColor?"#define USE_BATCHING_COLOR":"",n.instancing?"#define USE_INSTANCING":"",n.instancingColor?"#define USE_INSTANCING_COLOR":"",n.instancingMorph?"#define USE_INSTANCING_MORPH":"",n.useFog&&n.fog?"#define USE_FOG":"",n.useFog&&n.fogExp2?"#define FOG_EXP2":"",n.map?"#define USE_MAP":"",n.envMap?"#define USE_ENVMAP":"",n.envMap?"#define "+h:"",n.lightMap?"#define USE_LIGHTMAP":"",n.aoMap?"#define USE_AOMAP":"",n.bumpMap?"#define USE_BUMPMAP":"",n.normalMap?"#define USE_NORMALMAP":"",n.normalMapObjectSpace?"#define USE_NORMALMAP_OBJECTSPACE":"",n.normalMapTangentSpace?"#define USE_NORMALMAP_TANGENTSPACE":"",n.displacementMap?"#define USE_DISPLACEMENTMAP":"",n.emissiveMap?"#define USE_EMISSIVEMAP":"",n.anisotropy?"#define USE_ANISOTROPY":"",n.anisotropyMap?"#define USE_ANISOTROPYMAP":"",n.clearcoatMap?"#define USE_CLEARCOATMAP":"",n.clearcoatRoughnessMap?"#define USE_CLEARCOAT_ROUGHNESSMAP":"",n.clearcoatNormalMap?"#define USE_CLEARCOAT_NORMALMAP":"",n.diffuseRoughnessMap?"#define USE_DIFFUSE_ROUGHNESSMAP":"",n.iridescenceMap?"#define USE_IRIDESCENCEMAP":"",n.iridescenceThicknessMap?"#define USE_IRIDESCENCE_THICKNESSMAP":"",n.specularMap?"#define USE_SPECULARMAP":"",n.specularColorMap?"#define USE_SPECULAR_COLORMAP":"",n.specularIntensityMap?"#define USE_SPECULAR_INTENSITYMAP":"",n.roughnessMap?"#define USE_ROUGHNESSMAP":"",n.metalnessMap?"#define USE_METALNESSMAP":"",n.alphaMap?"#define USE_ALPHAMAP":"",n.alphaHash?"#define USE_ALPHAHASH":"",n.transmission?"#define USE_TRANSMISSION":"",n.transmissionMap?"#define USE_TRANSMISSIONMAP":"",n.thicknessMap?"#define USE_THICKNESSMAP":"",n.sheenColorMap?"#define USE_SHEEN_COLORMAP":"",n.sheenRoughnessMap?"#define USE_SHEEN_ROUGHNESSMAP":"",n.mapUv?"#define MAP_UV "+n.mapUv:"",n.alphaMapUv?"#define ALPHAMAP_UV "+n.alphaMapUv:"",n.lightMapUv?"#define LIGHTMAP_UV "+n.lightMapUv:"",n.aoMapUv?"#define AOMAP_UV "+n.aoMapUv:"",n.emissiveMapUv?"#define EMISSIVEMAP_UV "+n.emissiveMapUv:"",n.bumpMapUv?"#define BUMPMAP_UV "+n.bumpMapUv:"",n.normalMapUv?"#define NORMALMAP_UV "+n.normalMapUv:"",n.displacementMapUv?"#define DISPLACEMENTMAP_UV "+n.displacementMapUv:"",n.metalnessMapUv?"#define METALNESSMAP_UV "+n.metalnessMapUv:"",n.roughnessMapUv?"#define ROUGHNESSMAP_UV "+n.roughnessMapUv:"",n.anisotropyMapUv?"#define ANISOTROPYMAP_UV "+n.anisotropyMapUv:"",n.clearcoatMapUv?"#define CLEARCOATMAP_UV "+n.clearcoatMapUv:"",n.clearcoatNormalMapUv?"#define CLEARCOAT_NORMALMAP_UV "+n.clearcoatNormalMapUv:"",n.clearcoatRoughnessMapUv?"#define CLEARCOAT_ROUGHNESSMAP_UV "+n.clearcoatRoughnessMapUv:"",n.diffuseRoughnessMapUv?"#define DIFFUSE_ROUGHNESSMAP_UV "+n.diffuseRoughnessMapUv:"",n.iridescenceMapUv?"#define IRIDESCENCEMAP_UV "+n.iridescenceMapUv:"",n.iridescenceThicknessMapUv?"#define IRIDESCENCE_THICKNESSMAP_UV "+n.iridescenceThicknessMapUv:"",n.sheenColorMapUv?"#define SHEEN_COLORMAP_UV "+n.sheenColorMapUv:"",n.sheenRoughnessMapUv?"#define SHEEN_ROUGHNESSMAP_UV "+n.sheenRoughnessMapUv:"",n.specularMapUv?"#define SPECULARMAP_UV "+n.specularMapUv:"",n.specularColorMapUv?"#define SPECULAR_COLORMAP_UV "+n.specularColorMapUv:"",n.specularIntensityMapUv?"#define SPECULAR_INTENSITYMAP_UV "+n.specularIntensityMapUv:"",n.transmissionMapUv?"#define TRANSMISSIONMAP_UV "+n.transmissionMapUv:"",n.thicknessMapUv?"#define THICKNESSMAP_UV "+n.thicknessMapUv:"",n.vertexTangents&&n.flatShading===!1?"#define USE_TANGENT":"",n.vertexNormals?"#define HAS_NORMAL":"",n.vertexColors?"#define USE_COLOR":"",n.vertexAlphas?"#define USE_COLOR_ALPHA":"",n.vertexUv1s?"#define USE_UV1":"",n.vertexUv2s?"#define USE_UV2":"",n.vertexUv3s?"#define USE_UV3":"",n.pointsUvs?"#define USE_POINTS_UV":"",n.flatShading?"#define FLAT_SHADED":"",n.skinning?"#define USE_SKINNING":"",n.morphTargets?"#define USE_MORPHTARGETS":"",n.morphNormals&&n.flatShading===!1?"#define USE_MORPHNORMALS":"",n.morphColors?"#define USE_MORPHCOLORS":"",n.morphTargetsCount>0?"#define MORPHTARGETS_TEXTURE_STRIDE "+n.morphTextureStride:"",n.morphTargetsCount>0?"#define MORPHTARGETS_COUNT "+n.morphTargetsCount:"",n.doubleSided?"#define DOUBLE_SIDED":"",n.flipSided?"#define FLIP_SIDED":"",n.shadowMapEnabled?"#define USE_SHADOWMAP":"",n.shadowMapEnabled?"#define "+l:"",n.sizeAttenuation?"#define USE_SIZEATTENUATION":"",n.numLightProbes>0?"#define USE_LIGHT_PROBES":"",n.logarithmicDepthBuffer?"#define USE_LOGARITHMIC_DEPTH_BUFFER":"",n.reversedDepthBuffer?"#define USE_REVERSED_DEPTH_BUFFER":"","uniform mat4 modelMatrix;","uniform mat4 modelViewMatrix;","uniform mat4 projectionMatrix;","uniform mat4 viewMatrix;","uniform mat3 normalMatrix;","uniform vec3 cameraPosition;","uniform bool isOrthographic;","#ifdef USE_INSTANCING","\tattribute mat4 instanceMatrix;","#endif","#ifdef USE_INSTANCING_COLOR","\tattribute vec3 instanceColor;","#endif","#ifdef USE_INSTANCING_MORPH","\tuniform sampler2D morphTexture;","#endif","attribute vec3 position;","attribute vec3 normal;","attribute vec2 uv;","#ifdef USE_UV1","\tattribute vec2 uv1;","#endif","#ifdef USE_UV2","\tattribute vec2 uv2;","#endif","#ifdef USE_UV3","\tattribute vec2 uv3;","#endif","#ifdef USE_TANGENT","\tattribute vec4 tangent;","#endif","#if defined( USE_COLOR_ALPHA )","\tattribute vec4 color;","#elif defined( USE_COLOR )","\tattribute vec3 color;","#endif","#ifdef USE_SKINNING","\tattribute vec4 skinIndex;","\tattribute vec4 skinWeight;","#endif",`
`].filter(Sr).join(`
`),p=[Eu(n),"#define SHADER_TYPE "+n.shaderType,"#define SHADER_NAME "+n.shaderName,f,n.useFog&&n.fog?"#define USE_FOG":"",n.useFog&&n.fogExp2?"#define FOG_EXP2":"",n.alphaToCoverage?"#define ALPHA_TO_COVERAGE":"",n.map?"#define USE_MAP":"",n.matcap?"#define USE_MATCAP":"",n.envMap?"#define USE_ENVMAP":"",n.envMap?"#define "+c:"",n.envMap?"#define "+h:"",n.envMap?"#define "+d:"",n.envMapPMREM?"#define ENVMAP_MAX_LOD "+n.envMapMaxLod+".0":"",n.envMapPMREM?"#define ENVMAP_SIZE "+n.envMapSize+".0":"",n.lightMap?"#define USE_LIGHTMAP":"",n.aoMap?"#define USE_AOMAP":"",n.bumpMap?"#define USE_BUMPMAP":"",n.normalMap?"#define USE_NORMALMAP":"",n.normalMapObjectSpace?"#define USE_NORMALMAP_OBJECTSPACE":"",n.normalMapTangentSpace?"#define USE_NORMALMAP_TANGENTSPACE":"",n.packedNormalMap?"#define USE_PACKED_NORMALMAP":"",n.emissiveMap?"#define USE_EMISSIVEMAP":"",n.anisotropy?"#define USE_ANISOTROPY":"",n.anisotropyMap?"#define USE_ANISOTROPYMAP":"",n.clearcoat?"#define USE_CLEARCOAT":"",n.clearcoatMap?"#define USE_CLEARCOATMAP":"",n.clearcoatRoughnessMap?"#define USE_CLEARCOAT_ROUGHNESSMAP":"",n.clearcoatNormalMap?"#define USE_CLEARCOAT_NORMALMAP":"",n.diffuseRoughness?"#define USE_DIFFUSE_ROUGHNESS":"",n.diffuseRoughnessMap?"#define USE_DIFFUSE_ROUGHNESSMAP":"",n.dispersion?"#define USE_DISPERSION":"",n.retroreflection?"#define USE_RETROREFLECTION":"",n.iridescence?"#define USE_IRIDESCENCE":"",n.iridescenceMap?"#define USE_IRIDESCENCEMAP":"",n.iridescenceThicknessMap?"#define USE_IRIDESCENCE_THICKNESSMAP":"",n.specularMap?"#define USE_SPECULARMAP":"",n.specularColorMap?"#define USE_SPECULAR_COLORMAP":"",n.specularIntensityMap?"#define USE_SPECULAR_INTENSITYMAP":"",n.roughnessMap?"#define USE_ROUGHNESSMAP":"",n.metalnessMap?"#define USE_METALNESSMAP":"",n.alphaMap?"#define USE_ALPHAMAP":"",n.alphaTest?"#define USE_ALPHATEST":"",n.alphaHash?"#define USE_ALPHAHASH":"",n.sheen?"#define USE_SHEEN":"",n.sheenColorMap?"#define USE_SHEEN_COLORMAP":"",n.sheenRoughnessMap?"#define USE_SHEEN_ROUGHNESSMAP":"",n.transmission?"#define USE_TRANSMISSION":"",n.transmissionMap?"#define USE_TRANSMISSIONMAP":"",n.thicknessMap?"#define USE_THICKNESSMAP":"",n.vertexTangents&&n.flatShading===!1?"#define USE_TANGENT":"",n.vertexColors||n.instancingColor?"#define USE_COLOR":"",n.vertexAlphas||n.batchingColor?"#define USE_COLOR_ALPHA":"",n.vertexUv1s?"#define USE_UV1":"",n.vertexUv2s?"#define USE_UV2":"",n.vertexUv3s?"#define USE_UV3":"",n.pointsUvs?"#define USE_POINTS_UV":"",n.gradientMap?"#define USE_GRADIENTMAP":"",n.flatShading?"#define FLAT_SHADED":"",n.doubleSided?"#define DOUBLE_SIDED":"",n.flipSided?"#define FLIP_SIDED":"",n.shadowMapEnabled?"#define USE_SHADOWMAP":"",n.shadowMapEnabled?"#define "+l:"",n.premultipliedAlpha?"#define PREMULTIPLIED_ALPHA":"",n.numLightProbes>0?"#define USE_LIGHT_PROBES":"",n.decodeVideoTexture?"#define DECODE_VIDEO_TEXTURE":"",n.decodeVideoTextureEmissive?"#define DECODE_VIDEO_TEXTURE_EMISSIVE":"",n.logarithmicDepthBuffer?"#define USE_LOGARITHMIC_DEPTH_BUFFER":"",n.reversedDepthBuffer?"#define USE_REVERSED_DEPTH_BUFFER":"","uniform mat4 viewMatrix;","uniform vec3 cameraPosition;","uniform bool isOrthographic;",n.toneMapping!==Kn?"#define TONE_MAPPING":"",n.toneMapping!==Kn?ht.tonemapping_pars_fragment:"",n.toneMapping!==Kn?Eg("toneMapping",n.toneMapping):"",n.dithering?"#define DITHERING":"",n.opaque?"#define OPAQUE":"",ht.colorspace_pars_fragment,wg("linearToOutputTexel",n.outputColorSpace),Ag(),n.useDepthPacking?"#define DEPTH_PACKING "+n.depthPacking:"",`
`].filter(Sr).join(`
`);if(a=jl(a),a=bu(a,n),a=wu(a,n),o=jl(o),o=bu(o,n),o=wu(o,n),a=Tu(a),o=Tu(o),n.isRawShaderMaterial!==!0)m=`#version 300 es
`,S=[u,"#define attribute in","#define varying out","#define texture2D texture"].join(`
`)+`
`+S,p=["#define varying in",n.glslVersion===_l?"":"layout(location = 0) out highp vec4 pc_fragColor;",n.glslVersion===_l?"":"#define gl_FragColor pc_fragColor","#define gl_FragDepthEXT gl_FragDepth","#define texture2D texture","#define textureCube texture","#define texture2DProj textureProj","#define texture2DLodEXT textureLod","#define texture2DProjLodEXT textureProjLod","#define textureCubeLodEXT textureLod","#define texture2DGradEXT textureGrad","#define texture2DProjGradEXT textureProjGrad","#define textureCubeGradEXT textureGrad"].join(`
`)+`
`+p;let b=m+S+a,w=m+p+o,y=yu(s,s.VERTEX_SHADER,b),E=yu(s,s.FRAGMENT_SHADER,w);if(s.attachShader(_,y),s.attachShader(_,E),n.index0AttributeName!==void 0)s.bindAttribLocation(_,0,n.index0AttributeName);else if(n.hasPositionAttribute===!0)s.bindAttribLocation(_,0,"position");s.linkProgram(_);function R(O){if(e.debug.checkShaderErrors){let N=s.getProgramInfoLog(_)||"",G=s.getShaderInfoLog(y)||"",j=s.getShaderInfoLog(E)||"",A=N.trim(),X=G.trim(),Y=j.trim(),z=!0,le=!0;if(s.getProgramParameter(_,s.LINK_STATUS)===!1)if(z=!1,typeof e.debug.onShaderError==="function")e.debug.onShaderError(s,_,y,E);else{let W=Mu(s,y,"vertex"),Z=Mu(s,E,"fragment");Ke("WebGLProgram: Shader Error "+s.getError()+" - VALIDATE_STATUS "+s.getProgramParameter(_,s.VALIDATE_STATUS)+`

Material Name: `+O.name+`
Material Type: `+O.type+`

Program Info Log: `+A+`
`+W+`
`+Z)}else if(A!=="")Ye("WebGLProgram: Program Info Log:",A);else if(X===""||Y==="")le=!1;if(le)O.diagnostics={runnable:z,programLog:A,vertexShader:{log:X,prefix:S},fragmentShader:{log:Y,prefix:p}}}s.deleteShader(y),s.deleteShader(E),g=new Mr(s,_),M=Pg(s,_)}let g;this.getUniforms=function(){if(g===void 0)R(this);return g};let M;this.getAttributes=function(){if(M===void 0)R(this);return M};let I=n.rendererExtensionParallelShaderCompile===!1;return this.isReady=function(){if(I===!1)I=s.getProgramParameter(_,yg);return I},this.destroy=function(){i.releaseStatesOfProgram(this),s.deleteProgram(_),this.program=void 0},this.type=n.shaderType,this.name=n.shaderName,this.id=Sg++,this.cacheKey=t,this.usedTimes=1,this.program=_,this.vertexShader=y,this.fragmentShader=E,this}var Hg=0;class Vu{constructor(){this.shaderCache=new Map,this.materialCache=new Map}update(e,t,n){let i=this._getShaderCacheForMaterial(e);if(i.has(t)===!1)i.add(t),t.usedTimes++;if(i.has(n)===!1)i.add(n),n.usedTimes++;return this}remove(e){let t=this.materialCache.get(e);for(let n of t)if(n.usedTimes--,n.usedTimes===0)this.shaderCache.delete(n.code);return this.materialCache.delete(e),this}getVertexShaderStage(e){return this._getShaderStage(e.vertexShader)}getFragmentShaderStage(e){return this._getShaderStage(e.fragmentShader)}dispose(){this.shaderCache.clear(),this.materialCache.clear()}_getShaderCacheForMaterial(e){let t=this.materialCache,n=t.get(e);if(n===void 0)n=new Set,t.set(e,n);return n}_getShaderStage(e){let t=this.shaderCache,n=t.get(e);if(n===void 0)n=new Xu(e),t.set(e,n);return n}}class Xu{constructor(e){this.id=Hg++,this.code=e,this.usedTimes=0}}function Wg(e){return e===qi||e===ha||e===ua}function Vg(e,t,n,i,s,r){let a=new lr,o=new Vu,l=new Set,c=[],h=new Map,d=i.logarithmicDepthBuffer,u={MeshDepthMaterial:"depth",MeshDistanceMaterial:"distance",MeshNormalMaterial:"normal",MeshBasicMaterial:"basic",MeshLambertMaterial:"lambert",MeshPhongMaterial:"phong",MeshToonMaterial:"toon",MeshStandardMaterial:"physical",MeshPhysicalMaterial:"physical",MeshMatcapMaterial:"matcap",LineBasicMaterial:"basic",LineDashedMaterial:"dashed",PointsMaterial:"points",ShadowMaterial:"shadow",SpriteMaterial:"sprite"};function f(g){if(l.add(g),g===0)return"uv";return`uv${g}`}function _(g,M,I,O,N,G){let j=O.fog,A=N.geometry,X=g.isMeshStandardMaterial||g.isMeshLambertMaterial||g.isMeshPhongMaterial?O.environment:null,Y=g.isMeshStandardMaterial||g.isMeshLambertMaterial&&!g.envMap||g.isMeshPhongMaterial&&!g.envMap,z=t.get(g.envMap||X,Y),le=u[g.type],W=i.precision;if(g.precision!==null){if(W=i.getMaxPrecision(g.precision),W!==g.precision)Ye("WebGLProgram.getParameters:",g.precision,"not supported, using",W,"instead.")}let Z=A.morphAttributes.position||A.morphAttributes.normal||A.morphAttributes.color,se=Z!==void 0?Z.length:0,Re=0;if(A.morphAttributes.position!==void 0)Re=1;if(A.morphAttributes.normal!==void 0)Re=2;if(A.morphAttributes.color!==void 0)Re=3;let J,ie,Pe,De;if(le){let ve=ei[le];J=ve.vertexShader,ie=ve.fragmentShader}else{J=g.vertexShader,ie=g.fragmentShader;let ve=o.getVertexShaderStage(g),Mt=o.getFragmentShaderStage(g);o.update(g,ve,Mt),Pe=ve.id,De=Mt.id}let Ue=e.getRenderTarget(),be=e.state.buffers.depth.getReversed(),ft=N.isInstancedMesh===!0,at=N.isBatchedMesh===!0,Xe=!!g.map,ut=!!g.matcap,ee=!!z,ce=ee&&z.isPMREMTexture===!0,pe=!!g.aoMap,Te=!!g.lightMap,Ee=!!g.bumpMap&&g.wireframe===!1,ze=!!g.normalMap,Fe=!!g.displacementMap,$e=!!g.emissiveMap,rt=!!g.metalnessMap,xt=!!g.roughnessMap,D=g.anisotropy>0,Gt=g.clearcoat>0,nt=g.diffuseRoughness>0,Dt=g.dispersion>0,xe=g.retroreflectivity>0,St=g.iridescence>0,We=g.sheen>0,Ze=g.transmission>0,Pt=D&&!!g.anisotropyMap,T=Gt&&!!g.clearcoatMap,x=Gt&&!!g.clearcoatNormalMap,U=Gt&&!!g.clearcoatRoughnessMap,ne=nt&&!!g.diffuseRoughnessMap,te=St&&!!g.iridescenceMap,ae=St&&!!g.iridescenceThicknessMap,ue=We&&!!g.sheenColorMap,k=We&&!!g.sheenRoughnessMap,K=!!g.specularMap,ge=!!g.specularColorMap,P=!!g.specularIntensityMap,Q=Ze&&!!g.transmissionMap,V=Ze&&!!g.thicknessMap,oe=!!g.gradientMap,re=!!g.alphaMap,me=g.alphaTest>0,Be=!!g.alphaHash,Oe=!!g.extensions,Me=Kn;if(g.toneMapped){if(Ue===null||Ue.isXRRenderTarget===!0)Me=e.toneMapping}let He=ce?z.isCompressedCubeTexture?z.image[0].mipmaps:z.mipmaps:null,Qe={shaderID:le,shaderType:g.type,shaderName:g.name,vertexShader:J,fragmentShader:ie,defines:g.defines,customVertexShaderID:Pe,customFragmentShaderID:De,isRawShaderMaterial:g.isRawShaderMaterial===!0,glslVersion:g.glslVersion,precision:W,batching:at,batchingColor:at&&N._colorsTexture!==null,instancing:ft,instancingColor:ft&&N.instanceColor!==null,instancingMorph:ft&&N.morphTexture!==null,outputColorSpace:Ue===null?e.outputColorSpace:Ue.isXRRenderTarget===!0?Ue.texture.colorSpace:gt.workingColorSpace,alphaToCoverage:!!g.alphaToCoverage,map:Xe,matcap:ut,envMap:ee,envMapMode:ee&&z.mapping,envMapPMREM:ce,envMapMaxLod:ce?He.length-1:null,envMapSize:ce?He[0].width:null,aoMap:pe,lightMap:Te,bumpMap:Ee,normalMap:ze,displacementMap:Fe,emissiveMap:$e,normalMapObjectSpace:ze&&g.normalMapType===zh,normalMapTangentSpace:ze&&g.normalMapType===ul,packedNormalMap:ze&&g.normalMapType===ul&&Wg(g.normalMap.format),metalnessMap:rt,roughnessMap:xt,anisotropy:D,anisotropyMap:Pt,clearcoat:Gt,clearcoatMap:T,clearcoatNormalMap:x,clearcoatRoughnessMap:U,diffuseRoughness:nt,diffuseRoughnessMap:ne,dispersion:Dt,retroreflection:xe,iridescence:St,iridescenceMap:te,iridescenceThicknessMap:ae,sheen:We,sheenColorMap:ue,sheenRoughnessMap:k,specularMap:K,specularColorMap:ge,specularIntensityMap:P,transmission:Ze,transmissionMap:Q,thicknessMap:V,gradientMap:oe,opaque:g.transparent===!1&&g.blending===An&&g.alphaToCoverage===!1,alphaMap:re,alphaTest:me,alphaHash:Be,combine:g.combine,mapUv:Xe&&f(g.map.channel),aoMapUv:pe&&f(g.aoMap.channel),lightMapUv:Te&&f(g.lightMap.channel),bumpMapUv:Ee&&f(g.bumpMap.channel),normalMapUv:ze&&f(g.normalMap.channel),displacementMapUv:Fe&&f(g.displacementMap.channel),emissiveMapUv:$e&&f(g.emissiveMap.channel),metalnessMapUv:rt&&f(g.metalnessMap.channel),roughnessMapUv:xt&&f(g.roughnessMap.channel),anisotropyMapUv:Pt&&f(g.anisotropyMap.channel),clearcoatMapUv:T&&f(g.clearcoatMap.channel),clearcoatNormalMapUv:x&&f(g.clearcoatNormalMap.channel),clearcoatRoughnessMapUv:U&&f(g.clearcoatRoughnessMap.channel),diffuseRoughnessMapUv:ne&&f(g.diffuseRoughnessMap.channel),iridescenceMapUv:te&&f(g.iridescenceMap.channel),iridescenceThicknessMapUv:ae&&f(g.iridescenceThicknessMap.channel),sheenColorMapUv:ue&&f(g.sheenColorMap.channel),sheenRoughnessMapUv:k&&f(g.sheenRoughnessMap.channel),specularMapUv:K&&f(g.specularMap.channel),specularColorMapUv:ge&&f(g.specularColorMap.channel),specularIntensityMapUv:P&&f(g.specularIntensityMap.channel),transmissionMapUv:Q&&f(g.transmissionMap.channel),thicknessMapUv:V&&f(g.thicknessMap.channel),alphaMapUv:re&&f(g.alphaMap.channel),vertexTangents:!!A.attributes.tangent&&(ze||D),vertexNormals:!!A.attributes.normal,vertexColors:g.vertexColors,vertexAlphas:g.vertexColors===!0&&!!A.attributes.color&&A.attributes.color.itemSize===4,pointsUvs:N.isPoints===!0&&!!A.attributes.uv&&(Xe||re),fog:!!j,useFog:g.fog===!0,fogExp2:!!j&&j.isFogExp2,flatShading:g.wireframe===!1&&(g.flatShading===!0||A.attributes.normal===void 0&&ze===!1&&(g.isMeshLambertMaterial||g.isMeshPhongMaterial||g.isMeshStandardMaterial||g.isMeshPhysicalMaterial)),sizeAttenuation:g.sizeAttenuation===!0,logarithmicDepthBuffer:d,reversedDepthBuffer:be,skinning:N.isSkinnedMesh===!0,hasPositionAttribute:A.attributes.position!==void 0,morphTargets:A.morphAttributes.position!==void 0,morphNormals:A.morphAttributes.normal!==void 0,morphColors:A.morphAttributes.color!==void 0,morphTargetsCount:se,morphTextureStride:Re,numSunLights:M.sun.length,numDirLights:M.directional.length,numPointLights:M.point.length,numSpotLights:M.spot.length,numSpotLightMaps:M.spotLightMap.length,numRectAreaLights:M.rectArea.length,numHemiLights:M.hemi.length,numSunLightShadows:M.sunShadowMap.length,numDirLightShadows:M.directionalShadowMap.length,numPointLightShadows:M.pointShadowMap.length,numSpotLightShadows:M.spotShadowMap.length,numSpotLightShadowsWithMaps:M.numSpotLightShadowsWithMaps,numLightProbes:M.numLightProbes,numLightProbeGrids:G.filter((ve)=>ve.texture!==null).length,numClippingPlanes:r.numPlanes,numClipIntersection:r.numIntersection,dithering:g.dithering,shadowMapEnabled:e.shadowMap.enabled&&I.length>0,shadowMapType:e.shadowMap.type,toneMapping:Me,decodeVideoTexture:Xe&&g.map.isVideoTexture===!0&&gt.getTransfer(g.map.colorSpace)===Ct,decodeVideoTextureEmissive:$e&&g.emissiveMap.isVideoTexture===!0&&gt.getTransfer(g.emissiveMap.colorSpace)===Ct,premultipliedAlpha:g.premultipliedAlpha,doubleSided:g.side===pn,flipSided:g.side===fn,useDepthPacking:g.depthPacking>=0,depthPacking:g.depthPacking||0,index0AttributeName:g.index0AttributeName,extensionClipCullDistance:Oe&&g.extensions.clipCullDistance===!0&&n.has("WEBGL_clip_cull_distance"),extensionMultiDraw:(Oe&&g.extensions.multiDraw===!0||at)&&n.has("WEBGL_multi_draw"),rendererExtensionParallelShaderCompile:n.has("KHR_parallel_shader_compile"),customProgramCacheKey:g.customProgramCacheKey()};return Qe.vertexUv1s=l.has(1),Qe.vertexUv2s=l.has(2),Qe.vertexUv3s=l.has(3),l.clear(),Qe}function S(g){let M=[];if(g.shaderID)M.push(g.shaderID);else M.push(g.customVertexShaderID),M.push(g.customFragmentShaderID);if(g.defines!==void 0)for(let I in g.defines)M.push(I),M.push(g.defines[I]);if(g.isRawShaderMaterial===!1)p(M,g),m(M,g),M.push(e.outputColorSpace);return M.push(g.customProgramCacheKey),M.join()}function p(g,M){g.push(M.precision),g.push(M.outputColorSpace),g.push(M.envMapMode),g.push(M.envMapPMREM),g.push(M.envMapMaxLod),g.push(M.envMapSize),g.push(M.mapUv),g.push(M.alphaMapUv),g.push(M.lightMapUv),g.push(M.aoMapUv),g.push(M.bumpMapUv),g.push(M.normalMapUv),g.push(M.displacementMapUv),g.push(M.emissiveMapUv),g.push(M.metalnessMapUv),g.push(M.roughnessMapUv),g.push(M.anisotropyMapUv),g.push(M.clearcoatMapUv),g.push(M.clearcoatNormalMapUv),g.push(M.clearcoatRoughnessMapUv),g.push(M.diffuseRoughnessMapUv),g.push(M.iridescenceMapUv),g.push(M.iridescenceThicknessMapUv),g.push(M.sheenColorMapUv),g.push(M.sheenRoughnessMapUv),g.push(M.specularMapUv),g.push(M.specularColorMapUv),g.push(M.specularIntensityMapUv),g.push(M.transmissionMapUv),g.push(M.thicknessMapUv),g.push(M.combine),g.push(M.fogExp2),g.push(M.sizeAttenuation),g.push(M.morphTargetsCount),g.push(M.numSunLights),g.push(M.numDirLights),g.push(M.numPointLights),g.push(M.numSpotLights),g.push(M.numSpotLightMaps),g.push(M.numHemiLights),g.push(M.numRectAreaLights),g.push(M.numSunLightShadows),g.push(M.numDirLightShadows),g.push(M.numPointLightShadows),g.push(M.numSpotLightShadows),g.push(M.numSpotLightShadowsWithMaps),g.push(M.numLightProbes),g.push(M.numLightProbeGrids),g.push(M.shadowMapType),g.push(M.toneMapping),g.push(M.numClippingPlanes),g.push(M.numClipIntersection),g.push(M.depthPacking)}function m(g,M){if(a.disableAll(),M.instancing)a.enable(0);if(M.instancingColor)a.enable(1);if(M.instancingMorph)a.enable(2);if(M.matcap)a.enable(3);if(M.envMap)a.enable(4);if(M.normalMapObjectSpace)a.enable(5);if(M.normalMapTangentSpace)a.enable(6);if(M.clearcoat)a.enable(7);if(M.iridescence)a.enable(8);if(M.alphaTest)a.enable(9);if(M.vertexColors)a.enable(10);if(M.vertexAlphas)a.enable(11);if(M.vertexUv1s)a.enable(12);if(M.vertexUv2s)a.enable(13);if(M.vertexUv3s)a.enable(14);if(M.vertexTangents)a.enable(15);if(M.anisotropy)a.enable(16);if(M.alphaHash)a.enable(17);if(M.batching)a.enable(18);if(M.dispersion)a.enable(19);if(M.retroreflection)a.enable(24);if(M.diffuseRoughness)a.enable(25);if(M.batchingColor)a.enable(20);if(M.gradientMap)a.enable(21);if(M.packedNormalMap)a.enable(22);if(M.vertexNormals)a.enable(23);if(g.push(a.mask),a.disableAll(),M.fog)a.enable(0);if(M.useFog)a.enable(1);if(M.flatShading)a.enable(2);if(M.logarithmicDepthBuffer)a.enable(3);if(M.reversedDepthBuffer)a.enable(4);if(M.skinning)a.enable(5);if(M.morphTargets)a.enable(6);if(M.morphNormals)a.enable(7);if(M.morphColors)a.enable(8);if(M.premultipliedAlpha)a.enable(9);if(M.shadowMapEnabled)a.enable(10);if(M.doubleSided)a.enable(11);if(M.flipSided)a.enable(12);if(M.useDepthPacking)a.enable(13);if(M.dithering)a.enable(14);if(M.transmission)a.enable(15);if(M.sheen)a.enable(16);if(M.opaque)a.enable(17);if(M.pointsUvs)a.enable(18);if(M.decodeVideoTexture)a.enable(19);if(M.decodeVideoTextureEmissive)a.enable(20);if(M.alphaToCoverage)a.enable(21);if(M.numLightProbeGrids>0)a.enable(22);if(M.hasPositionAttribute)a.enable(23);g.push(a.mask)}function b(g){let M=u[g.type],I;if(M){let O=ei[M];I=iu.clone(O.uniforms)}else I=g.uniforms;return I}function w(g,M){let I=h.get(M);if(I!==void 0)++I.usedTimes;else I=new kg(e,M,g,s),c.push(I),h.set(M,I);return I}function y(g){if(--g.usedTimes===0){let M=c.indexOf(g);c[M]=c[c.length-1],c.pop(),h.delete(g.cacheKey),g.destroy()}}function E(g){o.remove(g)}function R(){o.dispose()}return{getParameters:_,getProgramCacheKey:S,getUniforms:b,acquireProgram:w,releaseProgram:y,releaseShaderCache:E,programs:c,dispose:R}}function Xg(){let e=new WeakMap;function t(a){return e.has(a)}function n(a){let o=e.get(a);if(o===void 0)o={},e.set(a,o);return o}function i(a){e.delete(a)}function s(a,o,l){e.get(a)[o]=l}function r(){e=new WeakMap}return{has:t,get:n,remove:i,update:s,dispose:r}}function qg(e,t){if(e.groupOrder!==t.groupOrder)return e.groupOrder-t.groupOrder;else if(e.renderOrder!==t.renderOrder)return e.renderOrder-t.renderOrder;else if(e.material.id!==t.material.id)return e.material.id-t.material.id;else if(e.materialVariant!==t.materialVariant)return e.materialVariant-t.materialVariant;else if(e.z!==t.z)return e.z-t.z;else return e.id-t.id}function Au(e,t){if(e.groupOrder!==t.groupOrder)return e.groupOrder-t.groupOrder;else if(e.renderOrder!==t.renderOrder)return e.renderOrder-t.renderOrder;else if(e.z!==t.z)return t.z-e.z;else return e.id-t.id}function Ru(){let e=[],t=0,n=[],i=[],s=[];function r(){t=0,n.length=0,i.length=0,s.length=0}function a(u){let f=0;if(u.isInstancedMesh)f+=2;if(u.isSkinnedMesh)f+=1;return f}function o(u,f,_,S,p,m){let b=e[t];if(b===void 0)b={id:u.id,object:u,geometry:f,material:_,materialVariant:a(u),groupOrder:S,renderOrder:u.renderOrder,z:p,group:m},e[t]=b;else b.id=u.id,b.object=u,b.geometry=f,b.material=_,b.materialVariant=a(u),b.groupOrder=S,b.renderOrder=u.renderOrder,b.z=p,b.group=m;return t++,b}function l(u,f,_,S,p,m,b){if(b.reversedDepth===!0)p=-p;let w=o(u,f,_,S,p,m);if(_.transmission>0)i.push(w);else if(_.transparent===!0)s.push(w);else n.push(w)}function c(u,f,_,S,p,m){let b=o(u,f,_,S,p,m);if(_.transmission>0)i.unshift(b);else if(_.transparent===!0)s.unshift(b);else n.unshift(b)}function h(u,f){if(n.length>1)n.sort(u||qg);if(i.length>1)i.sort(f||Au);if(s.length>1)s.sort(f||Au)}function d(){for(let u=t,f=e.length;u<f;u++){let _=e[u];if(_.id===null)break;_.id=null,_.object=null,_.geometry=null,_.material=null,_.group=null}}return{opaque:n,transmissive:i,transparent:s,init:r,push:l,unshift:c,finish:d,sort:h}}function Zg(){let e=new WeakMap;function t(i,s){let r=e.get(i),a;if(r===void 0)a=new Ru,e.set(i,[a]);else if(s>=r.length)a=new Ru,r.push(a);else a=r[s];return a}function n(){e=new WeakMap}return{get:t,dispose:n}}function Yg(){let e={};return{get:function(t){if(e[t.id]!==void 0)return e[t.id];let n;switch(t.type){case"SunLight":case"DirectionalLight":n={direction:new C,color:new Ve};break;case"SpotLight":n={position:new C,direction:new C,color:new Ve,distance:0,coneCos:0,penumbraCos:0,decay:0};break;case"PointLight":n={position:new C,color:new Ve,distance:0,decay:0};break;case"HemisphereLight":n={direction:new C,skyColor:new Ve,groundColor:new Ve};break;case"RectAreaLight":n={color:new Ve,position:new C,halfWidth:new C,halfHeight:new C};break}return e[t.id]=n,n}}}function Jg(){let e={};return{get:function(t){if(e[t.id]!==void 0)return e[t.id];let n;switch(t.type){case"SunLight":case"DirectionalLight":n={shadowIntensity:1,shadowBias:0,shadowNormalBias:0,shadowRadius:1,shadowMapSize:new ye};break;case"SpotLight":n={shadowIntensity:1,shadowBias:0,shadowNormalBias:0,shadowRadius:1,shadowMapSize:new ye};break;case"PointLight":n={shadowIntensity:1,shadowBias:0,shadowNormalBias:0,shadowRadius:1,shadowMapSize:new ye,shadowCameraNear:1,shadowCameraFar:1000};break}return e[t.id]=n,n}}}var $g=0;function Kg(e,t){return(t.castShadow?2:0)-(e.castShadow?2:0)+(t.map?1:0)-(e.map?1:0)}function Qg(e){let t=new Yg,n=Jg(),i={version:0,hash:{sunLength:-1,directionalLength:-1,pointLength:-1,spotLength:-1,rectAreaLength:-1,hemiLength:-1,numSunShadows:-1,numDirectionalShadows:-1,numPointShadows:-1,numSpotShadows:-1,numSpotMaps:-1,numLightProbes:-1},ambient:[0,0,0],probe:[],sun:[],sunShadow:[],sunShadowMap:[],sunShadowMatrix:[],sunShadowCascade:[],directional:[],directionalShadow:[],directionalShadowMap:[],directionalShadowMatrix:[],spot:[],spotLightMap:[],spotShadow:[],spotShadowMap:[],spotLightMatrix:[],rectArea:[],rectAreaLTC1:null,rectAreaLTC2:null,point:[],pointShadow:[],pointShadowMap:[],pointShadowMatrix:[],hemi:[],numSpotLightShadowsWithMaps:0,numLightProbes:0};for(let c=0;c<9;c++)i.probe.push(new C);let s=new C,r=new Rt,a=new Rt;function o(c){let h=0,d=0,u=0;for(let G=0;G<9;G++)i.probe[G].set(0,0,0);let f=0,_=0,S=0,p=0,m=0,b=0,w=0,y=0,E=0,R=0,g=0,M=0,I=0,O=0;c.sort(Kg);for(let G=0,j=c.length;G<j;G++){let A=c[G],{color:X,intensity:Y,distance:z}=A,le=null;if(A.shadow&&A.shadow.map)if(A.shadow.map.texture.format===qi)le=A.shadow.map.texture;else le=A.shadow.map.depthTexture||A.shadow.map.texture;if(A.isAmbientLight)h+=X.r*Y,d+=X.g*Y,u+=X.b*Y;else if(A.isLightProbe){for(let W=0;W<9;W++)i.probe[W].addScaledVector(A.sh.coefficients[W],Y);O++}else if(A.isSunLight){let W=t.get(A);if(W.color.copy(A.color).multiplyScalar(A.intensity),A.castShadow){let Z=A.shadow,se=n.get(A);se.shadowIntensity=Z.intensity,se.shadowBias=Z.bias,se.shadowNormalBias=Z.normalBias,se.shadowRadius=Z.radius,se.shadowMapSize.copy(Z.mapSize).multiply(Z.getFrameExtents()),i.sunShadow[_]=se,i.sunShadowMap[_]=le;let Re=Z.getViewportCount();for(let J=0;J<Re;J++)i.sunShadowMatrix[S+J]=Z.getMatrix(J),i.sunShadowCascade[S+J]=Z._cascadeData[J];S+=Re,_++}i.sun[f]=W,f++}else if(A.isDirectionalLight){let W=t.get(A);if(W.color.copy(A.color).multiplyScalar(A.intensity),A.castShadow){let Z=A.shadow,se=n.get(A);se.shadowIntensity=Z.intensity,se.shadowBias=Z.bias,se.shadowNormalBias=Z.normalBias,se.shadowRadius=Z.radius,se.shadowMapSize=Z.mapSize,i.directionalShadow[p]=se,i.directionalShadowMap[p]=le,i.directionalShadowMatrix[p]=A.shadow.matrix,E++}i.directional[p]=W,p++}else if(A.isSpotLight){let W=t.get(A);W.position.setFromMatrixPosition(A.matrixWorld),W.color.copy(X).multiplyScalar(Y),W.distance=z,W.coneCos=Math.cos(A.angle),W.penumbraCos=Math.cos(A.angle*(1-A.penumbra)),W.decay=A.decay,i.spot[b]=W;let Z=A.shadow;if(A.map){if(i.spotLightMap[M]=A.map,M++,Z.updateMatrices(A),A.castShadow)I++}if(i.spotLightMatrix[b]=Z.matrix,A.castShadow){let se=n.get(A);se.shadowIntensity=Z.intensity,se.shadowBias=Z.bias,se.shadowNormalBias=Z.normalBias,se.shadowRadius=Z.radius,se.shadowMapSize=Z.mapSize,i.spotShadow[b]=se,i.spotShadowMap[b]=le,g++}b++}else if(A.isRectAreaLight){let W=t.get(A);W.color.copy(X).multiplyScalar(Y),W.halfWidth.set(A.width*0.5,0,0),W.halfHeight.set(0,A.height*0.5,0),i.rectArea[w]=W,w++}else if(A.isPointLight){let W=t.get(A);if(W.color.copy(A.color).multiplyScalar(A.intensity),W.distance=A.distance,W.decay=A.decay,A.castShadow){let Z=A.shadow,se=n.get(A);se.shadowIntensity=Z.intensity,se.shadowBias=Z.bias,se.shadowNormalBias=Z.normalBias,se.shadowRadius=Z.radius,se.shadowMapSize=Z.mapSize,se.shadowCameraNear=Z.camera.near,se.shadowCameraFar=Z.camera.far,i.pointShadow[m]=se,i.pointShadowMap[m]=le,i.pointShadowMatrix[m]=A.shadow.matrix,R++}i.point[m]=W,m++}else if(A.isHemisphereLight){let W=t.get(A);W.skyColor.copy(A.color).multiplyScalar(Y),W.groundColor.copy(A.groundColor).multiplyScalar(Y),i.hemi[y]=W,y++}}if(w>0)if(e.has("OES_texture_float_linear")===!0)i.rectAreaLTC1=we.LTC_FLOAT_1,i.rectAreaLTC2=we.LTC_FLOAT_2;else i.rectAreaLTC1=we.LTC_HALF_1,i.rectAreaLTC2=we.LTC_HALF_2;i.ambient[0]=h,i.ambient[1]=d,i.ambient[2]=u;let N=i.hash;if(N.sunLength!==f||N.directionalLength!==p||N.pointLength!==m||N.spotLength!==b||N.rectAreaLength!==w||N.hemiLength!==y||N.numSunShadows!==_||N.numDirectionalShadows!==E||N.numPointShadows!==R||N.numSpotShadows!==g||N.numSpotMaps!==M||N.numLightProbes!==O)i.sun.length=f,i.directional.length=p,i.spot.length=b,i.rectArea.length=w,i.point.length=m,i.hemi.length=y,i.sunShadow.length=_,i.sunShadowMap.length=_,i.sunShadowMatrix.length=S,i.sunShadowCascade.length=S,i.directionalShadow.length=E,i.directionalShadowMap.length=E,i.directionalShadowMatrix.length=E,i.pointShadow.length=R,i.pointShadowMap.length=R,i.pointShadowMatrix.length=R,i.spotShadow.length=g,i.spotShadowMap.length=g,i.spotLightMatrix.length=g+M-I,i.spotLightMap.length=M,i.numSpotLightShadowsWithMaps=I,i.numLightProbes=O,N.sunLength=f,N.directionalLength=p,N.pointLength=m,N.spotLength=b,N.rectAreaLength=w,N.hemiLength=y,N.numSunShadows=_,N.numDirectionalShadows=E,N.numPointShadows=R,N.numSpotShadows=g,N.numSpotMaps=M,N.numLightProbes=O,i.version=$g++}function l(c,h){let d=0,u=0,f=0,_=0,S=0,p=0,m=h.matrixWorldInverse;for(let b=0,w=c.length;b<w;b++){let y=c[b];if(y.isSunLight){let E=i.sun[d];E.direction.setFromMatrixPosition(y.matrixWorld),E.direction.transformDirection(m),d++}else if(y.isDirectionalLight){let E=i.directional[u];E.direction.setFromMatrixPosition(y.matrixWorld),s.setFromMatrixPosition(y.target.matrixWorld),E.direction.sub(s),E.direction.transformDirection(m),u++}else if(y.isSpotLight){let E=i.spot[_];E.position.setFromMatrixPosition(y.matrixWorld),E.position.applyMatrix4(m),E.direction.setFromMatrixPosition(y.matrixWorld),s.setFromMatrixPosition(y.target.matrixWorld),E.direction.sub(s),E.direction.transformDirection(m),_++}else if(y.isRectAreaLight){let E=i.rectArea[S];E.position.setFromMatrixPosition(y.matrixWorld),E.position.applyMatrix4(m),a.identity(),r.copy(y.matrixWorld),r.premultiply(m),a.extractRotation(r),E.halfWidth.set(y.width*0.5,0,0),E.halfHeight.set(0,y.height*0.5,0),E.halfWidth.applyMatrix4(a),E.halfHeight.applyMatrix4(a),S++}else if(y.isPointLight){let E=i.point[f];E.position.setFromMatrixPosition(y.matrixWorld),E.position.applyMatrix4(m),f++}else if(y.isHemisphereLight){let E=i.hemi[p];E.direction.setFromMatrixPosition(y.matrixWorld),E.direction.transformDirection(m),p++}}}return{setup:o,setupView:l,state:i}}function Cu(e){let t=new Qg(e),n=[],i=[],s=[];function r(d){h.camera=d,n.length=0,i.length=0,s.length=0}function a(d){if(d.isLightProbeGrid)s.push(d);else n.push(d)}function o(d){i.push(d)}function l(){t.setup(n),s.sort((d,u)=>d.priority-u.priority||d.id-u.id)}function c(d){t.setupView(n,d)}let h={lightsArray:n,shadowsArray:i,lightProbeGridArray:s,camera:null,lights:t,transmissionRenderTarget:{},textureUnits:0};return{init:r,state:h,setupLights:l,setupLightsView:c,pushLight:a,pushShadow:o}}function jg(e){let t=new WeakMap;function n(s,r=0){let a=t.get(s),o;if(a===void 0)o=new Cu(e),t.set(s,[o]);else if(r>=a.length)o=new Cu(e),a.push(o);else o=a[r];return o}function i(){t=new WeakMap}return{get:n,dispose:i}}var e_=`void main() {
	gl_Position = vec4( position, 1.0 );
}`,t_=`uniform sampler2D shadow_pass;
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
}`,n_=[new C(1,0,0),new C(-1,0,0),new C(0,1,0),new C(0,-1,0),new C(0,0,1),new C(0,0,-1)],i_=[new C(0,-1,0),new C(0,-1,0),new C(0,0,1),new C(0,0,-1),new C(0,-1,0),new C(0,-1,0)],Pu=new Rt,yr=new C,Ql=new C;function s_(e,t,n){let i=new Hi,s=new ye,r=new ye,a=new zt,o=new Ul,l=new Fl,c={},h=n.maxTextureSize,d={[Mi]:fn,[fn]:Mi,[pn]:pn},u=new an({defines:{VSM_SAMPLES:8},uniforms:{shadow_pass:{value:null},resolution:{value:new ye},radius:{value:4}},vertexShader:e_,fragmentShader:t_}),f=u.clone();f.defines.HORIZONTAL_PASS=1;let _=new rn;_.setAttribute("position",new sn(new Float32Array([-1,-1,0.5,3,-1,0.5,-1,3,0.5]),3));let S=new Nt(_,u),p=this;this.enabled=!1,this.autoUpdate=!0,this.needsUpdate=!1,this.type=nr;let m=this.type;this.render=function(R,g,M){if(p.enabled===!1)return;if(p.autoUpdate===!1&&p.needsUpdate===!1)return;if(R.length===0)return;if(this.type===Qc)Ye("WebGLShadowMap: PCFSoftShadowMap has been removed. Using PCFShadowMap instead."),this.type=nr;let I=e.getRenderTarget(),O=e.getActiveCubeFace(),N=e.getActiveMipmapLevel(),G=e.state;if(G.setBlending(Vi),G.buffers.depth.getReversed()===!0)G.buffers.color.setClear(0,0,0,0);else G.buffers.color.setClear(1,1,1,1);G.buffers.depth.setTest(!0),G.setScissorTest(!1);let j=m!==this.type;if(j)g.traverse(function(A){if(A.material)if(Array.isArray(A.material))A.material.forEach((X)=>X.needsUpdate=!0);else A.material.needsUpdate=!0});for(let A=0,X=R.length;A<X;A++){let Y=R[A],z=Y.shadow;if(z===void 0){Ye("WebGLShadowMap:",Y,"has no shadow.");continue}if(z.autoUpdate===!1&&z.needsUpdate===!1)continue;s.copy(z.mapSize);let le=z.getFrameExtents();if(s.multiply(le),r.copy(z.mapSize),s.x>h||s.y>h){if(s.x>h)r.x=Math.floor(h/le.x),s.x=r.x*le.x,z.mapSize.x=r.x;if(s.y>h)r.y=Math.floor(h/le.y),s.y=r.y*le.y,z.mapSize.y=r.y}let W=e.state.buffers.depth.getReversed();if(z.camera._reversedDepth=W,z.map===null||j===!0){if(z.map!==null){if(z.map.depthTexture!==null)z.map.depthTexture.dispose(),z.map.depthTexture=null;z.map.dispose()}if(this.type===ws){if(Y.isPointLight){Ye("WebGLShadowMap: VSM shadow maps are not supported for PointLights. Use PCF or BasicShadowMap instead.");continue}z.map=new Cn(s.x,s.y,{format:qi,type:Qn,minFilter:Rn,magFilter:Rn,generateMipmaps:!1}),z.map.texture.name=Y.name+".shadowMap",z.map.depthTexture=new Ri(s.x,s.y,ci),z.map.depthTexture.name=Y.name+".shadowMapDepth",z.map.depthTexture.format=As,z.map.depthTexture.compareFunction=null,z.map.depthTexture.minFilter=bi,z.map.depthTexture.magFilter=bi}else{if(Y.isPointLight)z.map=new Da(s.x),z.map.depthTexture=new xa(s.x,Ti);else z.map=new Cn(s.x,s.y),z.map.depthTexture=new Ri(s.x,s.y,Ti);if(z.map.depthTexture.name=Y.name+".shadowMap",z.map.depthTexture.format=As,this.type===nr)z.map.depthTexture.compareFunction=W?ml:pl,z.map.depthTexture.minFilter=Rn,z.map.depthTexture.magFilter=Rn;else z.map.depthTexture.compareFunction=null,z.map.depthTexture.minFilter=bi,z.map.depthTexture.magFilter=bi}z.camera.updateProjectionMatrix()}if(z.map.isWebGLCubeRenderTarget!==!0&&(z.map.width!==s.x||z.map.height!==s.y))z.map.setSize(s.x,s.y);let Z=z.map.isWebGLCubeRenderTarget?6:z.getViewportCount();if(Y.isPointLight!==!0)z.updateMatrices(Y,M);let se=(z.camera.layers.mask&4294967294)!==0?z.camera.layers:M.layers;for(let Re=0;Re<Z;Re++){let J=z.getCamera(Re);if(Y.isPointLight){let{camera:ie,matrix:Pe}=z,De=Y.distance||ie.far;if(De!==ie.far)ie.far=De,ie.updateProjectionMatrix();yr.setFromMatrixPosition(Y.matrixWorld),ie.position.copy(yr),Ql.copy(ie.position),Ql.add(n_[Re]),ie.up.copy(i_[Re]),ie.lookAt(Ql),ie.updateMatrixWorld(),Pe.makeTranslation(-yr.x,-yr.y,-yr.z),Pu.multiplyMatrices(ie.projectionMatrix,ie.matrixWorldInverse),z._frustum.setFromProjectionMatrix(Pu,ie.coordinateSystem,ie.reversedDepth)}if(z.map.isWebGLCubeRenderTarget)e.setRenderTarget(z.map,Re),e.clear();else{if(Re===0)e.setRenderTarget(z.map),e.clear();let ie=z.getViewport(Re);a.set(r.x*ie.x,r.y*ie.y,r.x*ie.z,r.y*ie.w),G.viewport(a)}i=z.getFrustum(Re),y(g,M,J,Y,se,this.type)}if(z.isPointLightShadow!==!0&&this.type===ws)b(z,M);z.needsUpdate=!1}m=this.type,p.needsUpdate=!1,e.setRenderTarget(I,O,N)};function b(R,g){let M=t.update(S);if(u.defines.VSM_SAMPLES!==R.blurSamples)u.defines.VSM_SAMPLES=R.blurSamples,f.defines.VSM_SAMPLES=R.blurSamples,u.needsUpdate=!0,f.needsUpdate=!0;if(R.mapPass===null)R.mapPass=new Cn(s.x,s.y,{format:qi,type:Qn});else if(R.mapPass.width!==R.map.width||R.mapPass.height!==R.map.height)R.mapPass.setSize(R.map.width,R.map.height);u.uniforms.shadow_pass.value=R.map.depthTexture,u.uniforms.resolution.value.set(R.map.width,R.map.height),u.uniforms.radius.value=R.radius,e.setRenderTarget(R.mapPass),e.clear(),e.renderBufferDirect(g,null,M,u,S,null),f.uniforms.shadow_pass.value=R.mapPass.texture,f.uniforms.resolution.value.set(R.map.width,R.map.height),f.uniforms.radius.value=R.radius,e.setRenderTarget(R.map),e.clear(),e.renderBufferDirect(g,null,M,f,S,null)}function w(R,g,M,I){let O=null,N=M.isPointLight===!0?R.customDistanceMaterial:R.customDepthMaterial;if(N!==void 0)O=N;else if(O=M.isPointLight===!0?l:o,e.localClippingEnabled&&g.clipShadows===!0&&Array.isArray(g.clippingPlanes)&&g.clippingPlanes.length!==0||g.displacementMap&&g.displacementScale!==0||g.alphaMap&&g.alphaTest>0||g.map&&g.alphaTest>0||g.alphaToCoverage===!0){let G=O.uuid,j=g.uuid,A=c[G];if(A===void 0)A={},c[G]=A;let X=A[j];if(X===void 0)X=O.clone(),A[j]=X,g.addEventListener("dispose",E);O=X}if(O.visible=g.visible,O.wireframe=g.wireframe,I===ws)O.side=g.shadowSide!==null?g.shadowSide:g.side;else O.side=g.shadowSide!==null?g.shadowSide:d[g.side];if(O.alphaMap=g.alphaMap,O.alphaTest=g.alphaToCoverage===!0?0.5:g.alphaTest,O.map=g.map,O.clipShadows=g.clipShadows,O.clippingPlanes=g.clippingPlanes,O.clipIntersection=g.clipIntersection,O.displacementMap=g.displacementMap,O.displacementScale=g.displacementScale,O.displacementBias=g.displacementBias,O.wireframeLinewidth=g.wireframeLinewidth,O.linewidth=g.linewidth,M.isPointLight===!0&&O.isMeshDistanceMaterial===!0){let G=e.properties.get(O);G.light=M}return O}function y(R,g,M,I,O,N){if(R.visible===!1)return;if(R.layers.test(O)&&(R.isMesh||R.isLine||R.isPoints)){if((R.castShadow||R.receiveShadow&&N===ws)&&(!R.frustumCulled||R.intersectsFrustum(i))){R.modelViewMatrix.multiplyMatrices(M.matrixWorldInverse,R.matrixWorld);let A=t.update(R),X=R.material;if(Array.isArray(X)){let Y=A.groups;for(let z=0,le=Y.length;z<le;z++){let W=Y[z],Z=X[W.materialIndex];if(Z&&Z.visible){let se=w(R,Z,I,N);R.onBeforeShadow(e,R,g,M,A,se,W),e.renderBufferDirect(M,null,A,se,R,W),R.onAfterShadow(e,R,g,M,A,se,W)}}}else if(X.visible){let Y=w(R,X,I,N);R.onBeforeShadow(e,R,g,M,A,Y,null),e.renderBufferDirect(M,null,A,Y,R,null),R.onAfterShadow(e,R,g,M,A,Y,null)}}}let j=R.children;for(let A=0,X=j.length;A<X;A++)y(j[A],g,M,I,O,N)}function E(R){R.target.removeEventListener("dispose",E);for(let M in c){let I=c[M],O=R.target.uuid;if(O in I)I[O].dispose(),delete I[O]}}}function r_(e,t){function n(){let P=!1,Q=new zt,V=null,oe=new zt(0,0,0,0);return{setMask:function(re){if(V!==re&&!P)e.colorMask(re,re,re,re),V=re},setLocked:function(re){P=re},setClear:function(re,me,Be,Oe,Me){if(Me===!0)re*=Oe,me*=Oe,Be*=Oe;if(Q.set(re,me,Be,Oe),oe.equals(Q)===!1)e.clearColor(re,me,Be,Oe),oe.copy(Q)},reset:function(){P=!1,V=null,oe.set(-1,0,0,0)}}}function i(){let P=!1,Q=!1,V=null,oe=null,re=null;return{setReversed:function(me){if(Q!==me){let Be=t.get("EXT_clip_control");if(me)Be.clipControlEXT(Be.LOWER_LEFT_EXT,Be.ZERO_TO_ONE_EXT);else Be.clipControlEXT(Be.LOWER_LEFT_EXT,Be.NEGATIVE_ONE_TO_ONE_EXT);Q=me;let Oe=re;re=null,this.setClear(Oe)}},getReversed:function(){return Q},setTest:function(me){if(me)be(e.DEPTH_TEST);else ft(e.DEPTH_TEST)},setMask:function(me){if(V!==me&&!P)e.depthMask(me),V=me},setFunc:function(me){if(Q)me=Yh[me];if(oe!==me){switch(me){case vh:e.depthFunc(e.NEVER);break;case yh:e.depthFunc(e.ALWAYS);break;case Sh:e.depthFunc(e.LESS);break;case So:e.depthFunc(e.LEQUAL);break;case Mh:e.depthFunc(e.EQUAL);break;case bh:e.depthFunc(e.GEQUAL);break;case wh:e.depthFunc(e.GREATER);break;case Th:e.depthFunc(e.NOTEQUAL);break;default:e.depthFunc(e.LEQUAL)}oe=me}},setLocked:function(me){P=me},setClear:function(me){if(re!==me){if(re=me,Q)me=1-me;e.clearDepth(me)}},reset:function(){P=!1,V=null,oe=null,re=null,Q=!1}}}function s(){let P=!1,Q=null,V=null,oe=null,re=null,me=null,Be=null,Oe=null,Me=null;return{setTest:function(He){if(!P)if(He)be(e.STENCIL_TEST);else ft(e.STENCIL_TEST)},setMask:function(He){if(Q!==He&&!P)e.stencilMask(He),Q=He},setFunc:function(He,Qe,ve){if(V!==He||oe!==Qe||re!==ve)e.stencilFunc(He,Qe,ve),V=He,oe=Qe,re=ve},setOp:function(He,Qe,ve){if(me!==He||Be!==Qe||Oe!==ve)e.stencilOp(He,Qe,ve),me=He,Be=Qe,Oe=ve},setLocked:function(He){P=He},setClear:function(He){if(Me!==He)e.clearStencil(He),Me=He},reset:function(){P=!1,Q=null,V=null,oe=null,re=null,me=null,Be=null,Oe=null,Me=null}}}let r=new n,a=new i,o=new s,l={},c=new WeakMap,h={},d={},u={},f=new WeakMap,_=[],S=null,p=!1,m=null,b=null,w=null,y=null,E=null,R=null,g=null,M=new Ve(0,0,0),I=0,O=!1,N=null,G=null,j=null,A=null,X=null,Y=e.getParameter(e.MAX_COMBINED_TEXTURE_IMAGE_UNITS),z=!1,le=0,W=e.getParameter(e.VERSION);if(W.indexOf("WebGL")!==-1)le=parseFloat(/^WebGL (\d)/.exec(W)[1]),z=le>=1;else if(W.indexOf("OpenGL ES")!==-1)le=parseFloat(/^OpenGL ES (\d)/.exec(W)[1]),z=le>=2;let Z=null,se={},Re=e.getParameter(e.SCISSOR_BOX),J=e.getParameter(e.VIEWPORT),ie=new zt().fromArray(Re),Pe=new zt().fromArray(J);function De(P,Q,V,oe){let re=new Uint8Array(4),me=e.createTexture();e.bindTexture(P,me),e.texParameteri(P,e.TEXTURE_MIN_FILTER,e.NEAREST),e.texParameteri(P,e.TEXTURE_MAG_FILTER,e.NEAREST);for(let Be=0;Be<V;Be++)if(P===e.TEXTURE_3D||P===e.TEXTURE_2D_ARRAY)e.texImage3D(Q,0,e.RGBA,1,1,oe,0,e.RGBA,e.UNSIGNED_BYTE,re);else e.texImage2D(Q+Be,0,e.RGBA,1,1,0,e.RGBA,e.UNSIGNED_BYTE,re);return me}let Ue={};Ue[e.TEXTURE_2D]=De(e.TEXTURE_2D,e.TEXTURE_2D,1),Ue[e.TEXTURE_CUBE_MAP]=De(e.TEXTURE_CUBE_MAP,e.TEXTURE_CUBE_MAP_POSITIVE_X,6),Ue[e.TEXTURE_2D_ARRAY]=De(e.TEXTURE_2D_ARRAY,e.TEXTURE_2D_ARRAY,1,1),Ue[e.TEXTURE_3D]=De(e.TEXTURE_3D,e.TEXTURE_3D,1,1),r.setClear(0,0,0,1),a.setClear(1),o.setClear(0),be(e.DEPTH_TEST),a.setFunc(So),Ee(!1),ze(xo),be(e.CULL_FACE),pe(Vi);function be(P){if(h[P]!==!0)e.enable(P),h[P]=!0}function ft(P){if(h[P]!==!1)e.disable(P),h[P]=!1}function at(P,Q){if(u[P]!==Q){if(e.bindFramebuffer(P,Q),u[P]=Q,P===e.DRAW_FRAMEBUFFER)u[e.FRAMEBUFFER]=Q;if(P===e.FRAMEBUFFER)u[e.DRAW_FRAMEBUFFER]=Q;return!0}return!1}function Xe(P,Q){let V=_,oe=!1;if(P){if(V=f.get(Q),V===void 0)V=[],f.set(Q,V);let re=P.textures;if(V.length!==re.length||V[0]!==e.COLOR_ATTACHMENT0){for(let me=0,Be=re.length;me<Be;me++)V[me]=e.COLOR_ATTACHMENT0+me;V.length=re.length,oe=!0}}else if(V[0]!==e.BACK)V[0]=e.BACK,oe=!0;if(oe)e.drawBuffers(V)}function ut(P){if(S!==P)return e.useProgram(P),S=P,!0;return!1}let ee={[Ts]:e.FUNC_ADD,[eh]:e.FUNC_SUBTRACT,[th]:e.FUNC_REVERSE_SUBTRACT};ee[nh]=e.MIN,ee[ih]=e.MAX;let ce={[sh]:e.ZERO,[rh]:e.ONE,[ah]:e.SRC_COLOR,[lh]:e.SRC_ALPHA,[ph]:e.SRC_ALPHA_SATURATE,[dh]:e.DST_COLOR,[hh]:e.DST_ALPHA,[oh]:e.ONE_MINUS_SRC_COLOR,[ch]:e.ONE_MINUS_SRC_ALPHA,[fh]:e.ONE_MINUS_DST_COLOR,[uh]:e.ONE_MINUS_DST_ALPHA,[mh]:e.CONSTANT_COLOR,[gh]:e.ONE_MINUS_CONSTANT_COLOR,[_h]:e.CONSTANT_ALPHA,[xh]:e.ONE_MINUS_CONSTANT_ALPHA};function pe(P,Q,V,oe,re,me,Be,Oe,Me,He){if(P===Vi){if(p===!0)ft(e.BLEND),p=!1;return}if(p===!1)be(e.BLEND),p=!0;if(P!==jc){if(P!==m||He!==O){if(b!==Ts||E!==Ts)e.blendEquation(e.FUNC_ADD),b=Ts,E=Ts;if(He)switch(P){case An:e.blendFuncSeparate(e.ONE,e.ONE_MINUS_SRC_ALPHA,e.ONE,e.ONE_MINUS_SRC_ALPHA);break;case $n:e.blendFunc(e.ONE,e.ONE);break;case vo:e.blendFuncSeparate(e.ZERO,e.ONE_MINUS_SRC_COLOR,e.ZERO,e.ONE);break;case yo:e.blendFuncSeparate(e.DST_COLOR,e.ONE_MINUS_SRC_ALPHA,e.ZERO,e.ONE);break;default:Ke("WebGLState: Invalid blending: ",P);break}else switch(P){case An:e.blendFuncSeparate(e.SRC_ALPHA,e.ONE_MINUS_SRC_ALPHA,e.ONE,e.ONE_MINUS_SRC_ALPHA);break;case $n:e.blendFuncSeparate(e.SRC_ALPHA,e.ONE,e.ONE,e.ONE);break;case vo:Ke("WebGLState: SubtractiveBlending requires material.premultipliedAlpha = true");break;case yo:Ke("WebGLState: MultiplyBlending requires material.premultipliedAlpha = true");break;default:Ke("WebGLState: Invalid blending: ",P);break}w=null,y=null,R=null,g=null,M.set(0,0,0),I=0,m=P,O=He}return}if(re=re||Q,me=me||V,Be=Be||oe,Q!==b||re!==E)e.blendEquationSeparate(ee[Q],ee[re]),b=Q,E=re;if(V!==w||oe!==y||me!==R||Be!==g)e.blendFuncSeparate(ce[V],ce[oe],ce[me],ce[Be]),w=V,y=oe,R=me,g=Be;if(Oe.equals(M)===!1||Me!==I)e.blendColor(Oe.r,Oe.g,Oe.b,Me),M.copy(Oe),I=Me;m=P,O=!1}function Te(P,Q){P.side===pn?ft(e.CULL_FACE):be(e.CULL_FACE);let V=P.side===fn;if(Q)V=!V;Ee(V),P.blending===An&&P.transparent===!1?pe(Vi):pe(P.blending,P.blendEquation,P.blendSrc,P.blendDst,P.blendEquationAlpha,P.blendSrcAlpha,P.blendDstAlpha,P.blendColor,P.blendAlpha,P.premultipliedAlpha),a.setFunc(P.depthFunc),a.setTest(P.depthTest),a.setMask(P.depthWrite),r.setMask(P.colorWrite);let oe=P.stencilWrite;if(o.setTest(oe),oe)o.setMask(P.stencilWriteMask),o.setFunc(P.stencilFunc,P.stencilRef,P.stencilFuncMask),o.setOp(P.stencilFail,P.stencilZFail,P.stencilZPass);$e(P.polygonOffset,P.polygonOffsetFactor,P.polygonOffsetUnits),P.alphaToCoverage===!0?be(e.SAMPLE_ALPHA_TO_COVERAGE):ft(e.SAMPLE_ALPHA_TO_COVERAGE)}function Ee(P){if(N!==P){if(P)e.frontFace(e.CW);else e.frontFace(e.CCW);N=P}}function ze(P){if(P!==$c){if(be(e.CULL_FACE),P!==G)if(P===xo)e.cullFace(e.BACK);else if(P===Kc)e.cullFace(e.FRONT);else e.cullFace(e.FRONT_AND_BACK)}else ft(e.CULL_FACE);G=P}function Fe(P){if(P!==j){if(z)e.lineWidth(P);j=P}}function $e(P,Q,V){if(P){if(be(e.POLYGON_OFFSET_FILL),A!==Q||X!==V){if(A=Q,X=V,a.getReversed())Q=-Q,V=-V;e.polygonOffset(Q,V)}}else ft(e.POLYGON_OFFSET_FILL)}function rt(P){if(P)be(e.SCISSOR_TEST);else ft(e.SCISSOR_TEST)}function xt(P){if(P===void 0)P=e.TEXTURE0+Y-1;if(Z!==P)e.activeTexture(P),Z=P}function D(P,Q,V){if(V===void 0)if(Z===null)V=e.TEXTURE0+Y-1;else V=Z;let oe=se[V];if(oe===void 0)oe={type:void 0,texture:void 0},se[V]=oe;if(oe.type!==P||oe.texture!==Q){if(Z!==V)e.activeTexture(V),Z=V;e.bindTexture(P,Q||Ue[P]),oe.type=P,oe.texture=Q}}function Gt(){let P=se[Z];if(P!==void 0&&P.type!==void 0)e.bindTexture(P.type,null),P.type=void 0,P.texture=void 0}function nt(){try{e.compressedTexImage2D(...arguments)}catch(P){Ke("WebGLState:",P)}}function Dt(){try{e.compressedTexImage3D(...arguments)}catch(P){Ke("WebGLState:",P)}}function xe(){try{e.texSubImage2D(...arguments)}catch(P){Ke("WebGLState:",P)}}function St(){try{e.texSubImage3D(...arguments)}catch(P){Ke("WebGLState:",P)}}function We(){try{e.compressedTexSubImage2D(...arguments)}catch(P){Ke("WebGLState:",P)}}function Ze(){try{e.compressedTexSubImage3D(...arguments)}catch(P){Ke("WebGLState:",P)}}function Pt(){try{e.texStorage2D(...arguments)}catch(P){Ke("WebGLState:",P)}}function T(){try{e.texStorage3D(...arguments)}catch(P){Ke("WebGLState:",P)}}function x(){try{e.texImage2D(...arguments)}catch(P){Ke("WebGLState:",P)}}function U(){try{e.texImage3D(...arguments)}catch(P){Ke("WebGLState:",P)}}function ne(P){if(d[P]!==void 0)return d[P];else return e.getParameter(P)}function te(P,Q){if(d[P]!==Q)e.pixelStorei(P,Q),d[P]=Q}function ae(P){if(ie.equals(P)===!1)e.scissor(P.x,P.y,P.z,P.w),ie.copy(P)}function ue(P){if(Pe.equals(P)===!1)e.viewport(P.x,P.y,P.z,P.w),Pe.copy(P)}function k(P,Q){let V=c.get(Q);if(V===void 0)V=new WeakMap,c.set(Q,V);let oe=V.get(P);if(oe===void 0)oe=e.getUniformBlockIndex(Q,P.name),e.uniformBlockBinding(Q,oe,oe),V.set(P,oe)}function K(P,Q,V){let re=c.get(Q).get(P);if(l[re]!==V)e.bindBufferBase(e.UNIFORM_BUFFER,re,V),l[re]=V}function ge(){e.disable(e.BLEND),e.disable(e.CULL_FACE),e.disable(e.DEPTH_TEST),e.disable(e.POLYGON_OFFSET_FILL),e.disable(e.SCISSOR_TEST),e.disable(e.STENCIL_TEST),e.disable(e.SAMPLE_ALPHA_TO_COVERAGE),e.blendEquation(e.FUNC_ADD),e.blendFunc(e.ONE,e.ZERO),e.blendFuncSeparate(e.ONE,e.ZERO,e.ONE,e.ZERO),e.blendColor(0,0,0,0),e.colorMask(!0,!0,!0,!0),e.clearColor(0,0,0,0),e.depthMask(!0),e.depthFunc(e.LESS),a.setReversed(!1),e.clearDepth(1),e.stencilMask(4294967295),e.stencilFunc(e.ALWAYS,0,4294967295),e.stencilOp(e.KEEP,e.KEEP,e.KEEP),e.clearStencil(0),e.cullFace(e.BACK),e.frontFace(e.CCW),e.polygonOffset(0,0),e.activeTexture(e.TEXTURE0),e.bindFramebuffer(e.FRAMEBUFFER,null),e.bindFramebuffer(e.DRAW_FRAMEBUFFER,null),e.bindFramebuffer(e.READ_FRAMEBUFFER,null),e.useProgram(null),e.lineWidth(1),e.scissor(0,0,e.canvas.width,e.canvas.height),e.viewport(0,0,e.canvas.width,e.canvas.height),e.pixelStorei(e.PACK_ALIGNMENT,4),e.pixelStorei(e.UNPACK_ALIGNMENT,4),e.pixelStorei(e.UNPACK_FLIP_Y_WEBGL,!1),e.pixelStorei(e.UNPACK_PREMULTIPLY_ALPHA_WEBGL,!1),e.pixelStorei(e.UNPACK_COLORSPACE_CONVERSION_WEBGL,e.BROWSER_DEFAULT_WEBGL),e.pixelStorei(e.PACK_ROW_LENGTH,0),e.pixelStorei(e.PACK_SKIP_PIXELS,0),e.pixelStorei(e.PACK_SKIP_ROWS,0),e.pixelStorei(e.UNPACK_ROW_LENGTH,0),e.pixelStorei(e.UNPACK_IMAGE_HEIGHT,0),e.pixelStorei(e.UNPACK_SKIP_PIXELS,0),e.pixelStorei(e.UNPACK_SKIP_ROWS,0),e.pixelStorei(e.UNPACK_SKIP_IMAGES,0),h={},d={},Z=null,se={},u={},l={},f=new WeakMap,_=[],S=null,p=!1,m=null,b=null,w=null,y=null,E=null,R=null,g=null,M=new Ve(0,0,0),I=0,O=!1,N=null,G=null,j=null,A=null,X=null,ie.set(0,0,e.canvas.width,e.canvas.height),Pe.set(0,0,e.canvas.width,e.canvas.height),r.reset(),a.reset(),o.reset()}return{buffers:{color:r,depth:a,stencil:o},enable:be,disable:ft,bindFramebuffer:at,drawBuffers:Xe,useProgram:ut,setBlending:pe,setMaterial:Te,setFlipSided:Ee,setCullFace:ze,setLineWidth:Fe,setPolygonOffset:$e,setScissorTest:rt,activeTexture:xt,bindTexture:D,unbindTexture:Gt,compressedTexImage2D:nt,compressedTexImage3D:Dt,texImage2D:x,texImage3D:U,pixelStorei:te,getParameter:ne,updateUBOMapping:k,uniformBlockBinding:K,texStorage2D:Pt,texStorage3D:T,texSubImage2D:xe,texSubImage3D:St,compressedTexSubImage2D:We,compressedTexSubImage3D:Ze,scissor:ae,viewport:ue,reset:ge}}function a_(e,t,n,i,s,r,a){let o=t.has("WEBGL_multisampled_render_to_texture")?t.get("WEBGL_multisampled_render_to_texture"):null,l=typeof navigator>"u"?!1:/OculusBrowser/g.test(navigator.userAgent),c=new ye,h=new WeakMap,d=new Set,u,f=new WeakMap,_=new Set,S=new FinalizationRegistry((T)=>_.delete(T)),p=!1;try{p=typeof OffscreenCanvas<"u"&&new OffscreenCanvas(1,1).getContext("2d")!==null}catch(T){}function m(T,x){return p?new OffscreenCanvas(T,x):Qs("canvas")}function b(T,x,U){let ne=1,te=Pt(T);if(te.width>U||te.height>U)ne=U/Math.max(te.width,te.height);if(ne<1)if(typeof HTMLImageElement<"u"&&T instanceof HTMLImageElement||typeof HTMLCanvasElement<"u"&&T instanceof HTMLCanvasElement||typeof ImageBitmap<"u"&&T instanceof ImageBitmap||typeof VideoFrame<"u"&&T instanceof VideoFrame){let ae=Math.floor(ne*te.width),ue=Math.floor(ne*te.height);if(u===void 0)u=m(ae,ue);let k=x?m(ae,ue):u;return k.width=ae,k.height=ue,k.getContext("2d").drawImage(T,0,0,ae,ue),Ye("WebGLRenderer: Texture has been resized from ("+te.width+"x"+te.height+") to ("+ae+"x"+ue+")."),k}else{if("data"in T)Ye("WebGLRenderer: Image in DataTexture is too big ("+te.width+"x"+te.height+").");return T}return T}function w(T){return T.generateMipmaps}function y(T){e.generateMipmap(T)}function E(T){if(T.isWebGLCubeRenderTarget)return e.TEXTURE_CUBE_MAP;if(T.isWebGL3DRenderTarget)return e.TEXTURE_3D;if(T.isWebGLArrayRenderTarget||T.isCompressedArrayTexture)return e.TEXTURE_2D_ARRAY;return e.TEXTURE_2D}function R(T,x,U,ne,te,ae=!1){if(T!==null){if(e[T]!==void 0)return e[T];Ye("WebGLRenderer: Attempt to use non-existing WebGL internal format '"+T+"'")}let ue;if(ne){if(ue=t.get("EXT_texture_norm16"),!ue)Ye("WebGLRenderer: Unable to use normalized textures without EXT_texture_norm16 extension")}let k=x;if(x===e.RED){if(U===e.FLOAT)k=e.R32F;if(U===e.HALF_FLOAT)k=e.R16F;if(U===e.UNSIGNED_BYTE)k=e.R8;if(U===e.UNSIGNED_SHORT&&ue)k=ue.R16_EXT;if(U===e.SHORT&&ue)k=ue.R16_SNORM_EXT}if(x===e.RED_INTEGER){if(U===e.UNSIGNED_BYTE)k=e.R8UI;if(U===e.UNSIGNED_SHORT)k=e.R16UI;if(U===e.UNSIGNED_INT)k=e.R32UI;if(U===e.BYTE)k=e.R8I;if(U===e.SHORT)k=e.R16I;if(U===e.INT)k=e.R32I}if(x===e.RG){if(U===e.FLOAT)k=e.RG32F;if(U===e.HALF_FLOAT)k=e.RG16F;if(U===e.UNSIGNED_BYTE)k=e.RG8;if(U===e.UNSIGNED_SHORT&&ue)k=ue.RG16_EXT;if(U===e.SHORT&&ue)k=ue.RG16_SNORM_EXT}if(x===e.RG_INTEGER){if(U===e.UNSIGNED_BYTE)k=e.RG8UI;if(U===e.UNSIGNED_SHORT)k=e.RG16UI;if(U===e.UNSIGNED_INT)k=e.RG32UI;if(U===e.BYTE)k=e.RG8I;if(U===e.SHORT)k=e.RG16I;if(U===e.INT)k=e.RG32I}if(x===e.RGB_INTEGER){if(U===e.UNSIGNED_BYTE)k=e.RGB8UI;if(U===e.UNSIGNED_SHORT)k=e.RGB16UI;if(U===e.UNSIGNED_INT)k=e.RGB32UI;if(U===e.BYTE)k=e.RGB8I;if(U===e.SHORT)k=e.RGB16I;if(U===e.INT)k=e.RGB32I}if(x===e.RGBA_INTEGER){if(U===e.UNSIGNED_BYTE)k=e.RGBA8UI;if(U===e.UNSIGNED_SHORT)k=e.RGBA16UI;if(U===e.UNSIGNED_INT)k=e.RGBA32UI;if(U===e.BYTE)k=e.RGBA8I;if(U===e.SHORT)k=e.RGBA16I;if(U===e.INT)k=e.RGBA32I}if(x===e.RGB){if(U===e.UNSIGNED_SHORT&&ue)k=ue.RGB16_EXT;if(U===e.SHORT&&ue)k=ue.RGB16_SNORM_EXT;if(U===e.UNSIGNED_INT_5_9_9_9_REV)k=e.RGB9_E5;if(U===e.UNSIGNED_INT_10F_11F_11F_REV)k=e.R11F_G11F_B10F}if(x===e.RGBA){let K=ae?fl:gt.getTransfer(te);if(U===e.FLOAT)k=e.RGBA32F;if(U===e.HALF_FLOAT)k=e.RGBA16F;if(U===e.UNSIGNED_BYTE)k=K===Ct?e.SRGB8_ALPHA8:e.RGBA8;if(U===e.UNSIGNED_SHORT&&ue)k=ue.RGBA16_EXT;if(U===e.SHORT&&ue)k=ue.RGBA16_SNORM_EXT;if(U===e.UNSIGNED_SHORT_4_4_4_4)k=e.RGBA4;if(U===e.UNSIGNED_SHORT_5_5_5_1)k=e.RGB5_A1}if(k===e.R16F||k===e.R32F||k===e.RG16F||k===e.RG32F||k===e.RGBA16F||k===e.RGBA32F)t.get("EXT_color_buffer_float");return k}function g(T,x){let U;if(T){if(x===null||x===Ti||x===Xi)U=e.DEPTH24_STENCIL8;else if(x===ci)U=e.DEPTH32F_STENCIL8;else if(x===rr)U=e.DEPTH24_STENCIL8,Ye("DepthTexture: 16 bit depth attachment is not supported with stencil. Using 24-bit attachment.")}else if(x===null||x===Ti||x===Xi)U=e.DEPTH_COMPONENT24;else if(x===ci)U=e.DEPTH_COMPONENT32F;else if(x===rr)U=e.DEPTH_COMPONENT16;return U}function M(T,x){if(w(T)===!0||T.isFramebufferTexture&&T.minFilter!==bi&&T.minFilter!==Rn)return Math.log2(Math.max(x.width,x.height))+1;else if(T.mipmaps.length>0)return T.mipmaps.length;else if(T.isCompressedTexture&&Array.isArray(T.image))return x.mipmaps.length;else return 1}function I(T){let x=new WeakRef(T);i.get(T).__ref=x,_.add(x),S.register(T,x,x)}function O(T){let x=i.get(T).__ref;if(x===void 0)return;_.delete(x),S.unregister(x)}function N(T){j(T.target)}function G(T){A(T.target)}function j(T){if(T.removeEventListener("dispose",N),O(T),Y(T),T.isVideoTexture)h.delete(T);if(T.isHTMLTexture)d.delete(T)}function A(T){T.removeEventListener("dispose",G),O(T),le(T)}function X(){for(let T of _){let x=T.deref();if(x===void 0)continue;if(x.isRenderTarget===!0)A(x);else j(x)}_.clear(),d.clear()}function Y(T){let x=i.get(T);if(x.__webglInit===void 0)return;let U=T.source,ne=f.get(U);if(ne){let te=ne[x.__cacheKey];if(te.usedTimes--,te.usedTimes===0)z(T);if(Object.keys(ne).length===0)f.delete(U)}i.remove(T)}function z(T){let x=i.get(T);e.deleteTexture(x.__webglTexture);let U=T.source,ne=f.get(U);delete ne[x.__cacheKey],a.memory.textures--}function le(T){let x=i.get(T);if(x.__depthDisposeCallback)x.__depthDisposeCallback();let U=T.depthTexture;if(U&&U.renderTarget===T)j(U);if(T.isWebGLCubeRenderTarget)for(let te=0;te<6;te++){if(Array.isArray(x.__webglFramebuffer[te]))for(let ae=0;ae<x.__webglFramebuffer[te].length;ae++)e.deleteFramebuffer(x.__webglFramebuffer[te][ae]);else e.deleteFramebuffer(x.__webglFramebuffer[te]);if(x.__webglDepthbuffer)e.deleteRenderbuffer(x.__webglDepthbuffer[te])}else{if(Array.isArray(x.__webglFramebuffer))for(let te=0;te<x.__webglFramebuffer.length;te++)e.deleteFramebuffer(x.__webglFramebuffer[te]);else e.deleteFramebuffer(x.__webglFramebuffer);if(x.__webglDepthbuffer)e.deleteRenderbuffer(x.__webglDepthbuffer);if(x.__webglMultisampledFramebuffer)e.deleteFramebuffer(x.__webglMultisampledFramebuffer);if(x.__webglColorRenderbuffer){for(let te=0;te<x.__webglColorRenderbuffer.length;te++)if(x.__webglColorRenderbuffer[te])e.deleteRenderbuffer(x.__webglColorRenderbuffer[te])}if(x.__webglDepthRenderbuffer)e.deleteRenderbuffer(x.__webglDepthRenderbuffer)}let ne=T.textures;for(let te=0,ae=ne.length;te<ae;te++){let ue=i.get(ne[te]);if(ue.__webglTexture)e.deleteTexture(ue.__webglTexture),a.memory.textures--;i.remove(ne[te])}i.remove(T)}let W=0;function Z(){W=0}function se(){return W}function Re(T){W=T}function J(){let T=W;if(T>=s.maxTextures)Ye("WebGLTextures: Trying to use "+(T+1)+" texture units while this GPU supports only "+s.maxTextures);return W+=1,T}function ie(T){let x=[];return x.push(T.wrapS),x.push(T.wrapT),x.push(T.wrapR||0),x.push(T.magFilter),x.push(T.minFilter),x.push(T.anisotropy),x.push(T.internalFormat),x.push(T.format),x.push(T.type),x.push(T.generateMipmaps),x.push(T.mipmapsAutoUpdate),x.push(T.premultiplyAlpha),x.push(T.flipY),x.push(T.unpackAlignment),x.push(T.colorSpace),x.join()}function Pe(T,x){let U=i.get(T);if(T.isVideoTexture)We(T);if(T.isRenderTargetTexture===!1&&T.isExternalTexture!==!0&&T.version>0&&U.__version!==T.version){let ne=T.image;if(ne===null)Ye("WebGLRenderer: Texture marked for update but no image data found.");else if(ne.complete===!1)Ye("WebGLRenderer: Texture marked for update but image is incomplete");else{Te(U,T,x);return}}else if(T.isExternalTexture)U.__webglTexture=T.sourceTexture?T.sourceTexture:null;n.bindTexture(e.TEXTURE_2D,U.__webglTexture,e.TEXTURE0+x)}function De(T,x){let U=i.get(T);if(T.isRenderTargetTexture===!1&&T.version>0&&U.__version!==T.version){Te(U,T,x);return}else if(T.isExternalTexture)U.__webglTexture=T.sourceTexture?T.sourceTexture:null;n.bindTexture(e.TEXTURE_2D_ARRAY,U.__webglTexture,e.TEXTURE0+x)}function Ue(T,x){let U=i.get(T);if(T.isRenderTargetTexture===!1&&T.version>0&&U.__version!==T.version){Te(U,T,x);return}n.bindTexture(e.TEXTURE_3D,U.__webglTexture,e.TEXTURE0+x)}function be(T,x){let U=i.get(T);if(T.version>0&&U.__version!==T.version){Ee(U,T,x);return}n.bindTexture(e.TEXTURE_CUBE_MAP,U.__webglTexture,e.TEXTURE0+x)}let ft={[Ch]:e.REPEAT,[sa]:e.CLAMP_TO_EDGE,[Ph]:e.MIRRORED_REPEAT},at={[bi]:e.NEAREST,[Ih]:e.NEAREST_MIPMAP_NEAREST,[sr]:e.NEAREST_MIPMAP_LINEAR,[Rn]:e.LINEAR,[ra]:e.LINEAR_MIPMAP_NEAREST,[wi]:e.LINEAR_MIPMAP_LINEAR},Xe={[Gh]:e.NEVER,[gl]:e.ALWAYS,[kh]:e.LESS,[pl]:e.LEQUAL,[Hh]:e.EQUAL,[ml]:e.GEQUAL,[Wh]:e.GREATER,[Vh]:e.NOTEQUAL};function ut(T,x){if(x.type===ci&&t.has("OES_texture_float_linear")===!1&&(x.magFilter===Rn||x.magFilter===ra||x.magFilter===sr||x.magFilter===wi||x.minFilter===Rn||x.minFilter===ra||x.minFilter===sr||x.minFilter===wi))Ye("WebGLRenderer: Unable to use linear filtering with floating point textures. OES_texture_float_linear not supported on this device.");if(e.texParameteri(T,e.TEXTURE_WRAP_S,ft[x.wrapS]),e.texParameteri(T,e.TEXTURE_WRAP_T,ft[x.wrapT]),T===e.TEXTURE_3D||T===e.TEXTURE_2D_ARRAY)e.texParameteri(T,e.TEXTURE_WRAP_R,ft[x.wrapR]);if(e.texParameteri(T,e.TEXTURE_MAG_FILTER,at[x.magFilter]),e.texParameteri(T,e.TEXTURE_MIN_FILTER,at[x.minFilter]),x.compareFunction)e.texParameteri(T,e.TEXTURE_COMPARE_MODE,e.COMPARE_REF_TO_TEXTURE),e.texParameteri(T,e.TEXTURE_COMPARE_FUNC,Xe[x.compareFunction]);if(t.has("EXT_texture_filter_anisotropic")===!0){if(x.magFilter===bi)return;if(x.minFilter!==sr&&x.minFilter!==wi)return;if(x.type===ci&&t.has("OES_texture_float_linear")===!1)return;if(x.anisotropy>1||i.get(x).__currentAnisotropy){let U=t.get("EXT_texture_filter_anisotropic");e.texParameterf(T,U.TEXTURE_MAX_ANISOTROPY_EXT,Math.min(x.anisotropy,s.getMaxAnisotropy())),i.get(x).__currentAnisotropy=x.anisotropy}}}function ee(T,x){let U=!1;if(T.__webglInit===void 0)T.__webglInit=!0,x.addEventListener("dispose",N),I(x);let ne=x.source,te=f.get(ne);if(te===void 0)te={},f.set(ne,te);let ae=ie(x);if(ae!==T.__cacheKey){if(te[ae]===void 0)te[ae]={texture:e.createTexture(),usedTimes:0},a.memory.textures++,U=!0;te[ae].usedTimes++;let ue=te[T.__cacheKey];if(ue!==void 0){if(te[T.__cacheKey].usedTimes--,ue.usedTimes===0)z(x)}T.__cacheKey=ae,T.__webglTexture=te[ae].texture}return U}function ce(T,x,U){return Math.floor(Math.floor(T/U)/x)}function pe(T,x,U,ne){let ae=T.updateRanges;if(ae.length===0)n.texSubImage2D(e.TEXTURE_2D,0,0,0,x.width,x.height,U,ne,x.data);else{ae.sort((P,Q)=>P.start-Q.start);let ue=0;for(let P=1;P<ae.length;P++){let Q=ae[ue],V=ae[P],oe=Q.start+Q.count,re=ce(V.start,x.width,4),me=ce(Q.start,x.width,4);if(V.start<=oe+1&&re===me&&ce(V.start+V.count-1,x.width,4)===re)Q.count=Math.max(Q.count,V.start+V.count-Q.start);else++ue,ae[ue]=V}ae.length=ue+1;let k=n.getParameter(e.UNPACK_ROW_LENGTH),K=n.getParameter(e.UNPACK_SKIP_PIXELS),ge=n.getParameter(e.UNPACK_SKIP_ROWS);n.pixelStorei(e.UNPACK_ROW_LENGTH,x.width);for(let P=0,Q=ae.length;P<Q;P++){let V=ae[P],oe=Math.floor(V.start/4),re=Math.ceil(V.count/4),me=oe%x.width,Be=Math.floor(oe/x.width),Oe=re,Me=1;n.pixelStorei(e.UNPACK_SKIP_PIXELS,me),n.pixelStorei(e.UNPACK_SKIP_ROWS,Be),n.texSubImage2D(e.TEXTURE_2D,0,me,Be,Oe,1,U,ne,x.data)}T.clearUpdateRanges(),n.pixelStorei(e.UNPACK_ROW_LENGTH,k),n.pixelStorei(e.UNPACK_SKIP_PIXELS,K),n.pixelStorei(e.UNPACK_SKIP_ROWS,ge)}}function Te(T,x,U){let ne=e.TEXTURE_2D;if(x.isDataArrayTexture||x.isCompressedArrayTexture)ne=e.TEXTURE_2D_ARRAY;if(x.isData3DTexture)ne=e.TEXTURE_3D;let te=ee(T,x),ae=x.source;n.bindTexture(ne,T.__webglTexture,e.TEXTURE0+U);let ue=i.get(ae);if(ae.version!==ue.__version||te===!0){if(n.activeTexture(e.TEXTURE0+U),(typeof ImageBitmap<"u"&&x.image instanceof ImageBitmap)===!1){let Me=gt.getPrimaries(gt.workingColorSpace),He=x.colorSpace===Zi?null:gt.getPrimaries(x.colorSpace),Qe=x.colorSpace===Zi||Me===He?e.NONE:e.BROWSER_DEFAULT_WEBGL;n.pixelStorei(e.UNPACK_FLIP_Y_WEBGL,x.flipY),n.pixelStorei(e.UNPACK_PREMULTIPLY_ALPHA_WEBGL,x.premultiplyAlpha),n.pixelStorei(e.UNPACK_COLORSPACE_CONVERSION_WEBGL,Qe)}n.pixelStorei(e.UNPACK_ALIGNMENT,x.unpackAlignment);let K=b(x.image,!1,s.maxTextureSize);K=Ze(x,K);let ge=r.convert(x.format,x.colorSpace),P=r.convert(x.type),Q=R(x.internalFormat,ge,P,x.normalized,x.colorSpace,x.isVideoTexture);ut(ne,x);let V,oe=x.mipmaps,re=x.isVideoTexture!==!0,me=ue.__version===void 0||te===!0,Be=ae.dataReady,Oe=M(x,K);if(x.isDepthTexture){if(Q=g(x.format===Ei,x.type),me)if(re)n.texStorage2D(e.TEXTURE_2D,1,Q,K.width,K.height);else n.texImage2D(e.TEXTURE_2D,0,Q,K.width,K.height,0,ge,P,null)}else if(x.isDataTexture)if(oe.length>0){if(re&&me)n.texStorage2D(e.TEXTURE_2D,Oe,Q,oe[0].width,oe[0].height);for(let Me=0,He=oe.length;Me<He;Me++)if(V=oe[Me],re){if(Be)n.texSubImage2D(e.TEXTURE_2D,Me,0,0,V.width,V.height,ge,P,V.data)}else n.texImage2D(e.TEXTURE_2D,Me,Q,V.width,V.height,0,ge,P,V.data);x.generateMipmaps=!1}else if(re){if(me)n.texStorage2D(e.TEXTURE_2D,Oe,Q,K.width,K.height);if(Be)pe(x,K,ge,P)}else n.texImage2D(e.TEXTURE_2D,0,Q,K.width,K.height,0,ge,P,K.data);else if(x.isCompressedTexture)if(x.isCompressedArrayTexture){if(re&&me)n.texStorage3D(e.TEXTURE_2D_ARRAY,Oe,Q,oe[0].width,oe[0].height,K.depth);for(let Me=0,He=oe.length;Me<He;Me++)if(V=oe[Me],x.format!==hi)if(ge!==null)if(re){if(Be)if(x.layerUpdates.size>0){let Qe=$l(V.width,V.height,x.format,x.type);for(let ve of x.layerUpdates){let Mt=V.data.subarray(ve*Qe/V.data.BYTES_PER_ELEMENT,(ve+1)*Qe/V.data.BYTES_PER_ELEMENT);n.compressedTexSubImage3D(e.TEXTURE_2D_ARRAY,Me,0,0,ve,V.width,V.height,1,ge,Mt)}}else n.compressedTexSubImage3D(e.TEXTURE_2D_ARRAY,Me,0,0,0,V.width,V.height,K.depth,ge,V.data)}else n.compressedTexImage3D(e.TEXTURE_2D_ARRAY,Me,Q,V.width,V.height,K.depth,0,V.data,0,0);else Ye("WebGLRenderer: Attempt to load unsupported compressed texture format in .uploadTexture()");else if(re){if(Be)n.texSubImage3D(e.TEXTURE_2D_ARRAY,Me,0,0,0,V.width,V.height,K.depth,ge,P,V.data)}else n.texImage3D(e.TEXTURE_2D_ARRAY,Me,Q,V.width,V.height,K.depth,0,ge,P,V.data);if(x.layerUpdates.size>0)x.clearLayerUpdates()}else{if(re&&me)n.texStorage2D(e.TEXTURE_2D,Oe,Q,oe[0].width,oe[0].height);for(let Me=0,He=oe.length;Me<He;Me++)if(V=oe[Me],x.format!==hi)if(ge!==null)if(re){if(Be)n.compressedTexSubImage2D(e.TEXTURE_2D,Me,0,0,V.width,V.height,ge,V.data)}else n.compressedTexImage2D(e.TEXTURE_2D,Me,Q,V.width,V.height,0,V.data);else Ye("WebGLRenderer: Attempt to load unsupported compressed texture format in .uploadTexture()");else if(re){if(Be)n.texSubImage2D(e.TEXTURE_2D,Me,0,0,V.width,V.height,ge,P,V.data)}else n.texImage2D(e.TEXTURE_2D,Me,Q,V.width,V.height,0,ge,P,V.data)}else if(x.isDataArrayTexture)if(re){if(me)n.texStorage3D(e.TEXTURE_2D_ARRAY,Oe,Q,K.width,K.height,K.depth);if(Be)if(x.layerUpdates.size>0){let Me=$l(K.width,K.height,x.format,x.type);for(let He of x.layerUpdates){let Qe=K.data.subarray(He*Me/K.data.BYTES_PER_ELEMENT,(He+1)*Me/K.data.BYTES_PER_ELEMENT);n.texSubImage3D(e.TEXTURE_2D_ARRAY,0,0,0,He,K.width,K.height,1,ge,P,Qe)}x.clearLayerUpdates()}else n.texSubImage3D(e.TEXTURE_2D_ARRAY,0,0,0,0,K.width,K.height,K.depth,ge,P,K.data)}else n.texImage3D(e.TEXTURE_2D_ARRAY,0,Q,K.width,K.height,K.depth,0,ge,P,K.data);else if(x.isData3DTexture)if(re){if(me)n.texStorage3D(e.TEXTURE_3D,Oe,Q,K.width,K.height,K.depth);if(Be)n.texSubImage3D(e.TEXTURE_3D,0,0,0,0,K.width,K.height,K.depth,ge,P,K.data)}else n.texImage3D(e.TEXTURE_3D,0,Q,K.width,K.height,K.depth,0,ge,P,K.data);else if(x.isFramebufferTexture){if(me)if(re)n.texStorage2D(e.TEXTURE_2D,Oe,Q,K.width,K.height);else{let Me=K.width,He=K.height;for(let Qe=0;Qe<Oe;Qe++)n.texImage2D(e.TEXTURE_2D,Qe,Q,Me,He,0,ge,P,null),Me>>=1,He>>=1}}else if(x.isHTMLTexture){if("texElementImage2D"in e){let Me=e.canvas;if(!Me.hasAttribute("layoutsubtree"))Me.setAttribute("layoutsubtree","true");if(K.parentNode!==Me){Me.appendChild(K),d.add(x),Me.onpaint=(He)=>{let Qe=He.changedElements;for(let ve of d)if(Qe.includes(ve.image))ve.needsUpdate=!0},Me.requestPaint();return}if(e.texElementImage2D.length===3)e.texElementImage2D(e.TEXTURE_2D,e.RGBA8,K);else{let{RGBA:Qe,RGBA:ve,UNSIGNED_BYTE:Mt}=e;e.texElementImage2D(e.TEXTURE_2D,0,Qe,ve,Mt,K)}e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE)}}else if(oe.length>0){if(re&&me){let Me=Pt(oe[0]);n.texStorage2D(e.TEXTURE_2D,Oe,Q,Me.width,Me.height)}for(let Me=0,He=oe.length;Me<He;Me++)if(V=oe[Me],re){if(Be)n.texSubImage2D(e.TEXTURE_2D,Me,0,0,ge,P,V)}else n.texImage2D(e.TEXTURE_2D,Me,Q,ge,P,V);x.generateMipmaps=!1}else if(re){if(me){let Me=Pt(K);n.texStorage2D(e.TEXTURE_2D,Oe,Q,Me.width,Me.height)}if(Be)n.texSubImage2D(e.TEXTURE_2D,0,0,0,ge,P,K)}else n.texImage2D(e.TEXTURE_2D,0,Q,ge,P,K);if(w(x)&&x.mipmapsAutoUpdate===!0)y(ne);if(ue.__version=ae.version,x.onUpdate)x.onUpdate(x)}T.__version=x.version}function Ee(T,x,U){if(x.image.length!==6)return;let ne=ee(T,x),te=x.source;n.bindTexture(e.TEXTURE_CUBE_MAP,T.__webglTexture,e.TEXTURE0+U);let ae=i.get(te);if(te.version!==ae.__version||ne===!0){n.activeTexture(e.TEXTURE0+U);let ue=gt.getPrimaries(gt.workingColorSpace),k=x.colorSpace===Zi?null:gt.getPrimaries(x.colorSpace),K=x.colorSpace===Zi||ue===k?e.NONE:e.BROWSER_DEFAULT_WEBGL;n.pixelStorei(e.UNPACK_FLIP_Y_WEBGL,x.flipY),n.pixelStorei(e.UNPACK_PREMULTIPLY_ALPHA_WEBGL,x.premultiplyAlpha),n.pixelStorei(e.UNPACK_ALIGNMENT,x.unpackAlignment),n.pixelStorei(e.UNPACK_COLORSPACE_CONVERSION_WEBGL,K);let ge=x.isCompressedTexture||x.image[0].isCompressedTexture,P=x.image[0]&&x.image[0].isDataTexture,Q=[];for(let ve=0;ve<6;ve++){if(!ge&&!P)Q[ve]=b(x.image[ve],!0,s.maxCubemapSize);else Q[ve]=P?x.image[ve].image:x.image[ve];Q[ve]=Ze(x,Q[ve])}let V=Q[0],oe=r.convert(x.format,x.colorSpace),re=r.convert(x.type),me=R(x.internalFormat,oe,re,x.normalized,x.colorSpace),Be=x.isVideoTexture!==!0,Oe=ae.__version===void 0||ne===!0,Me=te.dataReady,He=M(x,V);ut(e.TEXTURE_CUBE_MAP,x);let Qe;if(x.isDepthTexture){if(me=g(x.format===Ei,x.type),Oe)if(Be)n.texStorage2D(e.TEXTURE_CUBE_MAP,1,me,V.width,V.height);else for(let ve=0;ve<6;ve++)n.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ve,0,me,V.width,V.height,0,oe,re,null)}else if(ge){if(Be&&Oe)n.texStorage2D(e.TEXTURE_CUBE_MAP,He,me,V.width,V.height);for(let ve=0;ve<6;ve++){Qe=Q[ve].mipmaps;for(let Mt=0;Mt<Qe.length;Mt++){let kt=Qe[Mt];if(x.format!==hi)if(oe!==null)if(Be){if(Me)n.compressedTexSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ve,Mt,0,0,kt.width,kt.height,oe,kt.data)}else n.compressedTexImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ve,Mt,me,kt.width,kt.height,0,kt.data);else Ye("WebGLRenderer: Attempt to load unsupported compressed texture format in .setTextureCube()");else if(Be){if(Me)n.texSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ve,Mt,0,0,kt.width,kt.height,oe,re,kt.data)}else n.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ve,Mt,me,kt.width,kt.height,0,oe,re,kt.data)}}}else{if(Qe=x.mipmaps,Be&&Oe){if(Qe.length>0)He++;let ve=Pt(Q[0]);n.texStorage2D(e.TEXTURE_CUBE_MAP,He,me,ve.width,ve.height)}for(let ve=0;ve<6;ve++)if(P){if(Be){if(Me)n.texSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ve,0,0,0,Q[ve].width,Q[ve].height,oe,re,Q[ve].data)}else n.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ve,0,me,Q[ve].width,Q[ve].height,0,oe,re,Q[ve].data);for(let Mt=0;Mt<Qe.length;Mt++){let jt=Qe[Mt].image[ve].image;if(Be){if(Me)n.texSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ve,Mt+1,0,0,jt.width,jt.height,oe,re,jt.data)}else n.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ve,Mt+1,me,jt.width,jt.height,0,oe,re,jt.data)}}else{if(Be){if(Me)n.texSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ve,0,0,0,oe,re,Q[ve])}else n.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ve,0,me,oe,re,Q[ve]);for(let Mt=0;Mt<Qe.length;Mt++){let kt=Qe[Mt];if(Be){if(Me)n.texSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ve,Mt+1,0,0,oe,re,kt.image[ve])}else n.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ve,Mt+1,me,oe,re,kt.image[ve])}}}if(w(x)&&x.mipmapsAutoUpdate===!0)y(e.TEXTURE_CUBE_MAP);if(ae.__version=te.version,x.onUpdate)x.onUpdate(x)}T.__version=x.version}function ze(T,x,U,ne,te,ae){let ue=r.convert(U.format,U.colorSpace),k=r.convert(U.type),K=R(U.internalFormat,ue,k,U.normalized,U.colorSpace),ge=i.get(x),P=i.get(U);if(P.__renderTarget=x,!ge.__hasExternalTextures){let Q=Math.max(1,x.width>>ae),V=Math.max(1,x.height>>ae);if(te===e.TEXTURE_3D||te===e.TEXTURE_2D_ARRAY)n.texImage3D(te,ae,K,Q,V,x.depth,0,ue,k,null);else n.texImage2D(te,ae,K,Q,V,0,ue,k,null)}if(n.bindFramebuffer(e.FRAMEBUFFER,T),St(x))o.framebufferTexture2DMultisampleEXT(e.FRAMEBUFFER,ne,te,P.__webglTexture,0,xe(x));else if(te===e.TEXTURE_2D||te>=e.TEXTURE_CUBE_MAP_POSITIVE_X&&te<=e.TEXTURE_CUBE_MAP_NEGATIVE_Z)e.framebufferTexture2D(e.FRAMEBUFFER,ne,te,P.__webglTexture,ae);n.bindFramebuffer(e.FRAMEBUFFER,null)}function Fe(T,x,U){if(e.bindRenderbuffer(e.RENDERBUFFER,T),x.depthBuffer){let ne=x.depthTexture,te=ne&&ne.isDepthTexture?ne.type:null,ae=g(x.stencilBuffer,te),ue=x.stencilBuffer?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT;if(St(x))o.renderbufferStorageMultisampleEXT(e.RENDERBUFFER,xe(x),ae,x.width,x.height);else if(U)e.renderbufferStorageMultisample(e.RENDERBUFFER,xe(x),ae,x.width,x.height);else e.renderbufferStorage(e.RENDERBUFFER,ae,x.width,x.height);e.framebufferRenderbuffer(e.FRAMEBUFFER,ue,e.RENDERBUFFER,T)}else{let ne=x.textures;for(let te=0;te<ne.length;te++){let ae=ne[te],ue=r.convert(ae.format,ae.colorSpace),k=r.convert(ae.type),K=R(ae.internalFormat,ue,k,ae.normalized,ae.colorSpace);if(St(x))o.renderbufferStorageMultisampleEXT(e.RENDERBUFFER,xe(x),K,x.width,x.height);else if(U)e.renderbufferStorageMultisample(e.RENDERBUFFER,xe(x),K,x.width,x.height);else e.renderbufferStorage(e.RENDERBUFFER,K,x.width,x.height)}}e.bindRenderbuffer(e.RENDERBUFFER,null)}function $e(T,x,U){let ne=x.isWebGLCubeRenderTarget===!0;if(n.bindFramebuffer(e.FRAMEBUFFER,T),!(x.depthTexture&&x.depthTexture.isDepthTexture))throw Error("THREE.WebGLTextures: renderTarget.depthTexture must be an instance of THREE.DepthTexture.");let te=i.get(x.depthTexture);te.__renderTarget=x;let ae=ne?x.depthTexture.image[0]:x.depthTexture.image;if(!te.__webglTexture||ae.width!==x.width||ae.height!==x.height)ae.width=x.width,ae.height=x.height,x.depthTexture.needsUpdate=!0;if(ne)be(x.depthTexture,0);else Pe(x.depthTexture,0);let ue=te.__webglTexture,k=xe(x),K=ne?e.TEXTURE_CUBE_MAP_POSITIVE_X+U:e.TEXTURE_2D,ge=x.depthTexture.format===Ei?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT;if(x.depthTexture.format===As)if(St(x))o.framebufferTexture2DMultisampleEXT(e.FRAMEBUFFER,ge,K,ue,0,k);else e.framebufferTexture2D(e.FRAMEBUFFER,ge,K,ue,0);else if(x.depthTexture.format===Ei)if(St(x))o.framebufferTexture2DMultisampleEXT(e.FRAMEBUFFER,ge,K,ue,0,k);else e.framebufferTexture2D(e.FRAMEBUFFER,ge,K,ue,0);else throw Error("THREE.WebGLTextures: Unknown depthTexture format.")}function rt(T){let x=i.get(T),U=T.isWebGLCubeRenderTarget===!0;if(x.__boundDepthTexture!==T.depthTexture){let ne=T.depthTexture;if(x.__depthDisposeCallback)x.__depthDisposeCallback();if(ne){let te=()=>{delete x.__boundDepthTexture,delete x.__depthDisposeCallback,ne.removeEventListener("dispose",te)};ne.addEventListener("dispose",te),x.__depthDisposeCallback=te}x.__boundDepthTexture=ne}if(T.depthTexture&&!x.__autoAllocateDepthBuffer)if(U)for(let ne=0;ne<6;ne++)$e(x.__webglFramebuffer[ne],T,ne);else if(T.texture.mipmaps.length>0)$e(x.__webglFramebuffer[0],T,0);else $e(x.__webglFramebuffer,T,0);else if(U){x.__webglDepthbuffer=[];for(let ne=0;ne<6;ne++)if(n.bindFramebuffer(e.FRAMEBUFFER,x.__webglFramebuffer[ne]),x.__webglDepthbuffer[ne]===void 0)x.__webglDepthbuffer[ne]=e.createRenderbuffer(),Fe(x.__webglDepthbuffer[ne],T,!1);else{let te=T.stencilBuffer?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT,ae=x.__webglDepthbuffer[ne];e.bindRenderbuffer(e.RENDERBUFFER,ae),e.framebufferRenderbuffer(e.FRAMEBUFFER,te,e.RENDERBUFFER,ae)}}else{if(T.texture.mipmaps.length>0)n.bindFramebuffer(e.FRAMEBUFFER,x.__webglFramebuffer[0]);else n.bindFramebuffer(e.FRAMEBUFFER,x.__webglFramebuffer);if(x.__webglDepthbuffer===void 0)x.__webglDepthbuffer=e.createRenderbuffer(),Fe(x.__webglDepthbuffer,T,!1);else{let te=T.stencilBuffer?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT,ae=x.__webglDepthbuffer;e.bindRenderbuffer(e.RENDERBUFFER,ae),e.framebufferRenderbuffer(e.FRAMEBUFFER,te,e.RENDERBUFFER,ae)}}n.bindFramebuffer(e.FRAMEBUFFER,null)}function xt(T,x,U){let ne=i.get(T);if(x!==void 0)ze(ne.__webglFramebuffer,T,T.texture,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,0);if(U!==void 0)rt(T)}function D(T){let x=T.texture,U=i.get(T),ne=i.get(x);T.addEventListener("dispose",G),I(T);let te=T.textures,ae=T.isWebGLCubeRenderTarget===!0,ue=te.length>1;if(!ue){if(ne.__webglTexture===void 0)ne.__webglTexture=e.createTexture();ne.__version=x.version,a.memory.textures++}if(ae){U.__webglFramebuffer=[];for(let k=0;k<6;k++)if(x.mipmaps.length>0){U.__webglFramebuffer[k]=[];for(let K=0;K<x.mipmaps.length;K++)U.__webglFramebuffer[k][K]=e.createFramebuffer()}else U.__webglFramebuffer[k]=e.createFramebuffer()}else{if(x.mipmaps.length>0){U.__webglFramebuffer=[];for(let k=0;k<x.mipmaps.length;k++)U.__webglFramebuffer[k]=e.createFramebuffer()}else U.__webglFramebuffer=e.createFramebuffer();if(ue)for(let k=0,K=te.length;k<K;k++){let ge=i.get(te[k]);if(ge.__webglTexture===void 0)ge.__webglTexture=e.createTexture(),a.memory.textures++}if(T.samples>0&&St(T)===!1){U.__webglMultisampledFramebuffer=e.createFramebuffer(),U.__webglColorRenderbuffer=[],n.bindFramebuffer(e.FRAMEBUFFER,U.__webglMultisampledFramebuffer);for(let k=0;k<te.length;k++){let K=te[k];U.__webglColorRenderbuffer[k]=e.createRenderbuffer(),e.bindRenderbuffer(e.RENDERBUFFER,U.__webglColorRenderbuffer[k]);let ge=r.convert(K.format,K.colorSpace),P=r.convert(K.type),Q=R(K.internalFormat,ge,P,K.normalized,K.colorSpace,T.isXRRenderTarget===!0),V=xe(T);e.renderbufferStorageMultisample(e.RENDERBUFFER,V,Q,T.width,T.height),e.framebufferRenderbuffer(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0+k,e.RENDERBUFFER,U.__webglColorRenderbuffer[k])}if(e.bindRenderbuffer(e.RENDERBUFFER,null),T.depthBuffer)U.__webglDepthRenderbuffer=e.createRenderbuffer(),Fe(U.__webglDepthRenderbuffer,T,!0);n.bindFramebuffer(e.FRAMEBUFFER,null)}}if(ae){n.bindTexture(e.TEXTURE_CUBE_MAP,ne.__webglTexture),ut(e.TEXTURE_CUBE_MAP,x);for(let k=0;k<6;k++)if(x.mipmaps.length>0)for(let K=0;K<x.mipmaps.length;K++)ze(U.__webglFramebuffer[k][K],T,x,e.COLOR_ATTACHMENT0,e.TEXTURE_CUBE_MAP_POSITIVE_X+k,K);else ze(U.__webglFramebuffer[k],T,x,e.COLOR_ATTACHMENT0,e.TEXTURE_CUBE_MAP_POSITIVE_X+k,0);if(w(x))y(e.TEXTURE_CUBE_MAP);else if(x.mipmaps.length>0)e.texParameteri(e.TEXTURE_CUBE_MAP,e.TEXTURE_MAX_LEVEL,x.mipmaps.length-1);n.unbindTexture()}else if(ue){for(let k=0,K=te.length;k<K;k++){let ge=te[k],P=i.get(ge),Q=e.TEXTURE_2D;if(T.isWebGL3DRenderTarget||T.isWebGLArrayRenderTarget)Q=T.isWebGL3DRenderTarget?e.TEXTURE_3D:e.TEXTURE_2D_ARRAY;if(n.bindTexture(Q,P.__webglTexture),ut(Q,ge),ze(U.__webglFramebuffer,T,ge,e.COLOR_ATTACHMENT0+k,Q,0),w(ge))y(Q)}n.unbindTexture()}else{let k=e.TEXTURE_2D;if(T.isWebGL3DRenderTarget||T.isWebGLArrayRenderTarget)k=T.isWebGL3DRenderTarget?e.TEXTURE_3D:e.TEXTURE_2D_ARRAY;if(n.bindTexture(k,ne.__webglTexture),ut(k,x),x.mipmaps.length>0)for(let K=0;K<x.mipmaps.length;K++)ze(U.__webglFramebuffer[K],T,x,e.COLOR_ATTACHMENT0,k,K);else ze(U.__webglFramebuffer,T,x,e.COLOR_ATTACHMENT0,k,0);if(w(x))y(k);else if(x.mipmaps.length>0)e.texParameteri(k,e.TEXTURE_MAX_LEVEL,x.mipmaps.length-1);n.unbindTexture()}if(T.depthBuffer)rt(T)}function Gt(T){let x=T.textures;for(let U=0,ne=x.length;U<ne;U++){let te=x[U];if(w(te)&&te.mipmapsAutoUpdate===!0){let ae=E(T),ue=i.get(te).__webglTexture;n.bindTexture(ae,ue),y(ae),n.unbindTexture()}}}let nt=[];function Dt(T){if(T.samples>0){if(St(T)===!1){let{textures:x,width:U,height:ne}=T,te=e.COLOR_BUFFER_BIT,ae=T.stencilBuffer?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT,ue=i.get(T),k=x.length>1;if(k)for(let ge=0;ge<x.length;ge++)n.bindFramebuffer(e.FRAMEBUFFER,ue.__webglMultisampledFramebuffer),e.framebufferRenderbuffer(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0+ge,e.RENDERBUFFER,null),n.bindFramebuffer(e.FRAMEBUFFER,ue.__webglFramebuffer),e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0+ge,e.TEXTURE_2D,null,0);if(n.bindFramebuffer(e.READ_FRAMEBUFFER,ue.__webglMultisampledFramebuffer),T.texture.mipmaps.length>0)n.bindFramebuffer(e.DRAW_FRAMEBUFFER,ue.__webglFramebuffer[0]);else n.bindFramebuffer(e.DRAW_FRAMEBUFFER,ue.__webglFramebuffer);for(let ge=0;ge<x.length;ge++){if(T.resolveDepthBuffer){if(T.depthBuffer)te|=e.DEPTH_BUFFER_BIT;if(T.stencilBuffer&&T.resolveStencilBuffer)te|=e.STENCIL_BUFFER_BIT}if(k){e.framebufferRenderbuffer(e.READ_FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.RENDERBUFFER,ue.__webglColorRenderbuffer[ge]);let P=i.get(x[ge]).__webglTexture;e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,P,0)}if(e.blitFramebuffer(0,0,U,ne,0,0,U,ne,te,e.NEAREST),l===!0){if(nt.length=0,nt.push(e.COLOR_ATTACHMENT0+ge),T.depthBuffer&&T.storeMultisampledDepthBuffer===!1)nt.push(ae);e.invalidateFramebuffer(e.READ_FRAMEBUFFER,nt)}}if(n.bindFramebuffer(e.READ_FRAMEBUFFER,null),n.bindFramebuffer(e.DRAW_FRAMEBUFFER,null),k)for(let ge=0;ge<x.length;ge++){n.bindFramebuffer(e.FRAMEBUFFER,ue.__webglMultisampledFramebuffer),e.framebufferRenderbuffer(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0+ge,e.RENDERBUFFER,ue.__webglColorRenderbuffer[ge]);let P=i.get(x[ge]).__webglTexture;n.bindFramebuffer(e.FRAMEBUFFER,ue.__webglFramebuffer),e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0+ge,e.TEXTURE_2D,P,0)}n.bindFramebuffer(e.DRAW_FRAMEBUFFER,ue.__webglMultisampledFramebuffer)}else if(T.depthBuffer&&T.storeMultisampledDepthBuffer===!1&&l){let x=T.stencilBuffer?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT;e.invalidateFramebuffer(e.DRAW_FRAMEBUFFER,[x])}}}function xe(T){return Math.min(s.maxSamples,T.samples)}function St(T){let x=i.get(T);return T.samples>0&&t.has("WEBGL_multisampled_render_to_texture")===!0&&x.__useRenderToTexture!==!1}function We(T){let x=a.render.frame;if(h.get(T)!==x)h.set(T,x),T.update()}function Ze(T,x){let{colorSpace:U,format:ne,type:te}=T;if(T.isCompressedTexture===!0||T.isVideoTexture===!0)return x;if(U!==dl&&U!==Zi)if(gt.getTransfer(U)===Ct){if(ne!==hi||te!==On)Ye("WebGLTextures: sRGB encoded textures have to use RGBAFormat and UnsignedByteType.")}else Ke("WebGLTextures: Unsupported texture color space:",U);return x}function Pt(T){if(typeof HTMLImageElement<"u"&&T instanceof HTMLImageElement)c.width=T.naturalWidth||T.width,c.height=T.naturalHeight||T.height;else if(typeof VideoFrame<"u"&&T instanceof VideoFrame)c.width=T.displayWidth,c.height=T.displayHeight;else c.width=T.width,c.height=T.height;return c}this.allocateTextureUnit=J,this.resetTextureUnits=Z,this.getTextureUnits=se,this.setTextureUnits=Re,this.setTexture2D=Pe,this.setTexture2DArray=De,this.setTexture3D=Ue,this.setTextureCube=be,this.rebindTextures=xt,this.setupRenderTarget=D,this.updateRenderTargetMipmap=Gt,this.updateMultisampleRenderTarget=Dt,this.setupDepthRenderbuffer=rt,this.setupFrameBufferTexture=ze,this.useMultisampledRTT=St,this.dispose=X}function o_(e,t){function n(i,s=Zi){let r,a=gt.getTransfer(s);if(i===On)return e.UNSIGNED_BYTE;if(i===Po)return e.UNSIGNED_SHORT_4_4_4_4;if(i===Io)return e.UNSIGNED_SHORT_5_5_5_1;if(i===Dh)return e.UNSIGNED_INT_5_9_9_9_REV;if(i===Uh)return e.UNSIGNED_INT_10F_11F_11F_REV;if(i===Lh)return e.BYTE;if(i===Nh)return e.SHORT;if(i===rr)return e.UNSIGNED_SHORT;if(i===Co)return e.INT;if(i===Ti)return e.UNSIGNED_INT;if(i===ci)return e.FLOAT;if(i===Qn)return e.HALF_FLOAT;if(i===Fh)return e.ALPHA;if(i===Oh)return e.RGB;if(i===hi)return e.RGBA;if(i===As)return e.DEPTH_COMPONENT;if(i===Ei)return e.DEPTH_STENCIL;if(i===Bh)return e.RED;if(i===Lo)return e.RED_INTEGER;if(i===qi)return e.RG;if(i===No)return e.RG_INTEGER;if(i===Do)return e.RGBA_INTEGER;if(i===aa||i===oa||i===la||i===ca)if(a===Ct)if(r=t.get("WEBGL_compressed_texture_s3tc_srgb"),r!==null){if(i===aa)return r.COMPRESSED_SRGB_S3TC_DXT1_EXT;if(i===oa)return r.COMPRESSED_SRGB_ALPHA_S3TC_DXT1_EXT;if(i===la)return r.COMPRESSED_SRGB_ALPHA_S3TC_DXT3_EXT;if(i===ca)return r.COMPRESSED_SRGB_ALPHA_S3TC_DXT5_EXT}else return null;else if(r=t.get("WEBGL_compressed_texture_s3tc"),r!==null){if(i===aa)return r.COMPRESSED_RGB_S3TC_DXT1_EXT;if(i===oa)return r.COMPRESSED_RGBA_S3TC_DXT1_EXT;if(i===la)return r.COMPRESSED_RGBA_S3TC_DXT3_EXT;if(i===ca)return r.COMPRESSED_RGBA_S3TC_DXT5_EXT}else return null;if(i===Uo||i===Fo||i===Oo||i===Bo)if(r=t.get("WEBGL_compressed_texture_pvrtc"),r!==null){if(i===Uo)return r.COMPRESSED_RGB_PVRTC_4BPPV1_IMG;if(i===Fo)return r.COMPRESSED_RGB_PVRTC_2BPPV1_IMG;if(i===Oo)return r.COMPRESSED_RGBA_PVRTC_4BPPV1_IMG;if(i===Bo)return r.COMPRESSED_RGBA_PVRTC_2BPPV1_IMG}else return null;if(i===zo||i===Go||i===ko||i===Ho||i===Wo||i===ha||i===Vo)if(r=t.get("WEBGL_compressed_texture_etc"),r!==null){if(i===zo||i===Go)return a===Ct?r.COMPRESSED_SRGB8_ETC2:r.COMPRESSED_RGB8_ETC2;if(i===ko)return a===Ct?r.COMPRESSED_SRGB8_ALPHA8_ETC2_EAC:r.COMPRESSED_RGBA8_ETC2_EAC;if(i===Ho)return r.COMPRESSED_R11_EAC;if(i===Wo)return r.COMPRESSED_SIGNED_R11_EAC;if(i===ha)return r.COMPRESSED_RG11_EAC;if(i===Vo)return r.COMPRESSED_SIGNED_RG11_EAC}else return null;if(i===Xo||i===qo||i===Zo||i===Yo||i===Jo||i===$o||i===Ko||i===Qo||i===jo||i===el||i===tl||i===nl||i===il||i===sl)if(r=t.get("WEBGL_compressed_texture_astc"),r!==null){if(i===Xo)return a===Ct?r.COMPRESSED_SRGB8_ALPHA8_ASTC_4x4_KHR:r.COMPRESSED_RGBA_ASTC_4x4_KHR;if(i===qo)return a===Ct?r.COMPRESSED_SRGB8_ALPHA8_ASTC_5x4_KHR:r.COMPRESSED_RGBA_ASTC_5x4_KHR;if(i===Zo)return a===Ct?r.COMPRESSED_SRGB8_ALPHA8_ASTC_5x5_KHR:r.COMPRESSED_RGBA_ASTC_5x5_KHR;if(i===Yo)return a===Ct?r.COMPRESSED_SRGB8_ALPHA8_ASTC_6x5_KHR:r.COMPRESSED_RGBA_ASTC_6x5_KHR;if(i===Jo)return a===Ct?r.COMPRESSED_SRGB8_ALPHA8_ASTC_6x6_KHR:r.COMPRESSED_RGBA_ASTC_6x6_KHR;if(i===$o)return a===Ct?r.COMPRESSED_SRGB8_ALPHA8_ASTC_8x5_KHR:r.COMPRESSED_RGBA_ASTC_8x5_KHR;if(i===Ko)return a===Ct?r.COMPRESSED_SRGB8_ALPHA8_ASTC_8x6_KHR:r.COMPRESSED_RGBA_ASTC_8x6_KHR;if(i===Qo)return a===Ct?r.COMPRESSED_SRGB8_ALPHA8_ASTC_8x8_KHR:r.COMPRESSED_RGBA_ASTC_8x8_KHR;if(i===jo)return a===Ct?r.COMPRESSED_SRGB8_ALPHA8_ASTC_10x5_KHR:r.COMPRESSED_RGBA_ASTC_10x5_KHR;if(i===el)return a===Ct?r.COMPRESSED_SRGB8_ALPHA8_ASTC_10x6_KHR:r.COMPRESSED_RGBA_ASTC_10x6_KHR;if(i===tl)return a===Ct?r.COMPRESSED_SRGB8_ALPHA8_ASTC_10x8_KHR:r.COMPRESSED_RGBA_ASTC_10x8_KHR;if(i===nl)return a===Ct?r.COMPRESSED_SRGB8_ALPHA8_ASTC_10x10_KHR:r.COMPRESSED_RGBA_ASTC_10x10_KHR;if(i===il)return a===Ct?r.COMPRESSED_SRGB8_ALPHA8_ASTC_12x10_KHR:r.COMPRESSED_RGBA_ASTC_12x10_KHR;if(i===sl)return a===Ct?r.COMPRESSED_SRGB8_ALPHA8_ASTC_12x12_KHR:r.COMPRESSED_RGBA_ASTC_12x12_KHR}else return null;if(i===rl||i===al||i===ol)if(r=t.get("EXT_texture_compression_bptc"),r!==null){if(i===rl)return a===Ct?r.COMPRESSED_SRGB_ALPHA_BPTC_UNORM_EXT:r.COMPRESSED_RGBA_BPTC_UNORM_EXT;if(i===al)return r.COMPRESSED_RGB_BPTC_SIGNED_FLOAT_EXT;if(i===ol)return r.COMPRESSED_RGB_BPTC_UNSIGNED_FLOAT_EXT}else return null;if(i===ll||i===cl||i===ua||i===hl)if(r=t.get("EXT_texture_compression_rgtc"),r!==null){if(i===ll)return r.COMPRESSED_RED_RGTC1_EXT;if(i===cl)return r.COMPRESSED_SIGNED_RED_RGTC1_EXT;if(i===ua)return r.COMPRESSED_RED_GREEN_RGTC2_EXT;if(i===hl)return r.COMPRESSED_SIGNED_RED_GREEN_RGTC2_EXT}else return null;if(i===Xi)return e.UNSIGNED_INT_24_8;return e[i]!==void 0?e[i]:null}return{convert:n}}var l_=`
void main() {

	gl_Position = vec4( position, 1.0 );

}`,c_=`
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

}`;class qu{constructor(){this.texture=null,this.mesh=null,this.depthNear=0,this.depthFar=0}init(e,t){if(this.texture===null){let n=new va(e.texture);if(e.depthNear!==t.depthNear||e.depthFar!==t.depthFar)this.depthNear=e.depthNear,this.depthFar=e.depthFar;this.texture=n}}getMesh(e){if(this.texture!==null){if(this.mesh===null){let t=e.cameras[0].viewport,n=new an({vertexShader:l_,fragmentShader:c_,uniforms:{depthColor:{value:this.texture},depthWidth:{value:t.z},depthHeight:{value:t.w}}});this.mesh=new Nt(new Ki(20,20),n)}}return this.mesh}reset(){this.texture=null,this.mesh=null}getDepthTexture(){return this.texture}}class Zu extends ui{constructor(e,t){super();let n=this,i=null,s=1,r=null,a="local-floor",o=1,l=null,c=null,h=null,d=null,u=null,f=null,_=typeof XRWebGLBinding<"u",S=new qu,p={},m=t.getContextAttributes(),b=null,w=null,y=[],E=[],R=new ye,g=null,M=null,I=new _n;I.viewport=new zt;let O=new _n;O.viewport=new zt;let N=[I,O],G=new Zl,j=null,A=null;this.cameraAutoUpdate=!0,this.enabled=!1,this.isPresenting=!1,this.getController=function(J){let ie=y[J];if(ie===void 0)ie=new cr,y[J]=ie;return ie.getTargetRaySpace()},this.getControllerGrip=function(J){let ie=y[J];if(ie===void 0)ie=new cr,y[J]=ie;return ie.getGripSpace()},this.getHand=function(J){let ie=y[J];if(ie===void 0)ie=new cr,y[J]=ie;return ie.getHandSpace()};function X(J){let ie=E.indexOf(J.inputSource);if(ie===-1)return;let Pe=y[ie];if(Pe!==void 0)Pe.update(J.inputSource,J.frame,l||r),Pe.dispatchEvent({type:J.type,data:J.inputSource})}function Y(){i.removeEventListener("select",X),i.removeEventListener("selectstart",X),i.removeEventListener("selectend",X),i.removeEventListener("squeeze",X),i.removeEventListener("squeezestart",X),i.removeEventListener("squeezeend",X),i.removeEventListener("end",Y),i.removeEventListener("inputsourceschange",z);for(let J=0;J<y.length;J++){let ie=E[J];if(ie===null)continue;E[J]=null,y[J].disconnect(ie)}j=null,A=null,S.reset();for(let J in p)delete p[J];if(e.setRenderTarget(b),u=null,d=null,h=null,i=null,w=null,Re.stop(),n.isPresenting=!1,e.setPixelRatio(g),e.setSize(R.width,R.height,!1),M!==null){let J=M.camera;J.fov=M.fov,J.zoom=M.zoom,J.updateProjectionMatrix(),M=null}n.dispatchEvent({type:"sessionend"})}this.setFramebufferScaleFactor=function(J){if(s=J,n.isPresenting===!0)Ye("WebXRManager: Cannot change framebuffer scale while presenting.")},this.setReferenceSpaceType=function(J){if(a=J,n.isPresenting===!0)Ye("WebXRManager: Cannot change reference space type while presenting.")},this.getReferenceSpace=function(){return l||r},this.setReferenceSpace=function(J){l=J},this.getBaseLayer=function(){return d!==null?d:u},this.getBinding=function(){if(h===null&&_)h=new XRWebGLBinding(i,t);return h},this.getFrame=function(){return f},this.getSession=function(){return i},this.setSession=async function(J){if(i=J,i!==null){if(b=e.getRenderTarget(),i.addEventListener("select",X),i.addEventListener("selectstart",X),i.addEventListener("selectend",X),i.addEventListener("squeeze",X),i.addEventListener("squeezestart",X),i.addEventListener("squeezeend",X),i.addEventListener("end",Y),i.addEventListener("inputsourceschange",z),m.xrCompatible!==!0)await t.makeXRCompatible();if(g=e.getPixelRatio(),e.getSize(R),!(_&&("createProjectionLayer"in XRWebGLBinding.prototype))){let Pe={antialias:m.antialias,alpha:!0,depth:m.depth,stencil:m.stencil,framebufferScaleFactor:s};u=new XRWebGLLayer(i,t,Pe),i.updateRenderState({baseLayer:u}),e.setPixelRatio(1),e.setSize(u.framebufferWidth,u.framebufferHeight,!1),w=new Cn(u.framebufferWidth,u.framebufferHeight,{format:hi,type:On,colorSpace:e.outputColorSpace,stencilBuffer:m.stencil,resolveDepthBuffer:u.ignoreDepthValues===!1,resolveStencilBuffer:u.ignoreDepthValues===!1,storeMultisampledDepthBuffer:u.ignoreDepthValues===!1,storeMultisampledStencilBuffer:u.ignoreDepthValues===!1})}else{let Pe=null,De=null,Ue=null;if(m.depth)Ue=m.stencil?t.DEPTH24_STENCIL8:t.DEPTH_COMPONENT24,Pe=m.stencil?Ei:As,De=m.stencil?Xi:Ti;let be={colorFormat:t.RGBA8,depthFormat:Ue,scaleFactor:s};h=this.getBinding(),d=h.createProjectionLayer(be),i.updateRenderState({layers:[d]}),e.setPixelRatio(1),e.setSize(d.textureWidth,d.textureHeight,!1),w=new Cn(d.textureWidth,d.textureHeight,{format:hi,type:On,depthTexture:new Ri(d.textureWidth,d.textureHeight,De,void 0,void 0,void 0,void 0,void 0,void 0,Pe),stencilBuffer:m.stencil,colorSpace:e.outputColorSpace,samples:m.antialias?4:0,resolveDepthBuffer:d.ignoreDepthValues===!1,resolveStencilBuffer:d.ignoreDepthValues===!1,storeMultisampledDepthBuffer:d.ignoreDepthValues===!1,storeMultisampledStencilBuffer:d.ignoreDepthValues===!1})}w.isXRRenderTarget=!0,this.setFoveation(o),l=null,r=await i.requestReferenceSpace(a),Re.setContext(i),Re.start(),n.isPresenting=!0,n.dispatchEvent({type:"sessionstart"})}},this.getEnvironmentBlendMode=function(){if(i!==null)return i.environmentBlendMode},this.getDepthTexture=function(){return S.getDepthTexture()};function z(J){for(let ie=0;ie<J.removed.length;ie++){let Pe=J.removed[ie],De=E.indexOf(Pe);if(De>=0)E[De]=null,y[De].disconnect(Pe)}for(let ie=0;ie<J.added.length;ie++){let Pe=J.added[ie],De=E.indexOf(Pe);if(De===-1){for(let be=0;be<y.length;be++)if(be>=E.length){E.push(Pe),De=be;break}else if(E[be]===null){E[be]=Pe,De=be;break}if(De===-1)break}let Ue=y[De];if(Ue)Ue.connect(Pe)}}function le(J,ie){if(ie===null)J.matrixWorld.copy(J.matrix);else J.matrixWorld.multiplyMatrices(ie.matrixWorld,J.matrix);J.matrixWorldInverse.copy(J.matrixWorld).invert()}this.updateCamera=function(J){if(i===null)return;let{near:ie,far:Pe}=J;if(S.texture!==null){if(S.depthNear>0)ie=S.depthNear;if(S.depthFar>0)Pe=S.depthFar}if(G.near=O.near=I.near=ie,G.far=O.far=I.far=Pe,j!==G.near||A!==G.far)i.updateRenderState({depthNear:G.near,depthFar:G.far}),j=G.near,A=G.far;G.layers.mask=J.layers.mask|6,I.layers.mask=G.layers.mask&-5,O.layers.mask=G.layers.mask&-3;let De=J.parent,Ue=G.cameras;le(G,De);for(let be=0;be<Ue.length;be++)le(Ue[be],De);if(G.projectionMatrix.copy(I.projectionMatrix),G.projectionMatrixInverse.copy(I.projectionMatrixInverse),M===null&&J.isPerspectiveCamera)M={camera:J,fov:J.fov,zoom:J.zoom};W(J,G,De)};function W(J,ie,Pe){if(Pe===null)J.matrix.copy(ie.matrixWorld);else J.matrix.copy(Pe.matrixWorld),J.matrix.invert(),J.matrix.multiply(ie.matrixWorld);if(J.matrix.decompose(J.position,J.quaternion,J.scale),J.updateMatrixWorld(!0),J.projectionMatrix.copy(ie.projectionMatrix),J.projectionMatrixInverse.copy(ie.projectionMatrixInverse),J.isPerspectiveCamera)J.fov=Ms*2*Math.atan(1/J.projectionMatrix.elements[5]),J.zoom=1}this.getCamera=function(){return G},this.getFoveation=function(){if(d===null&&u===null)return;return o},this.setFoveation=function(J){if(o=J,d!==null)d.fixedFoveation=J;if(u!==null&&u.fixedFoveation!==void 0)u.fixedFoveation=J},this.hasDepthSensing=function(){return S.texture!==null},this.getDepthSensingMesh=function(){return S.getMesh(G)},this.getCameraTexture=function(J){return p[J]};let Z=null;function se(J,ie){if(c=ie.getViewerPose(l||r),f=ie,c!==null){let Pe=c.views;if(u!==null)e.setRenderTargetFramebuffer(w,u.framebuffer),e.setRenderTarget(w);let De=!1;if(Pe.length!==G.cameras.length)G.cameras.length=0,De=!0;for(let at=0;at<Pe.length;at++){let Xe=Pe[at],ut=null;if(u!==null)ut=u.getViewport(Xe);else{let ce=h.getViewSubImage(d,Xe);if(ut=ce.viewport,at===0)e.setRenderTargetTextures(w,ce.colorTexture,ce.depthStencilTexture),e.setRenderTarget(w)}let ee=N[at];if(ee===void 0)ee=new _n,ee.layers.enable(at),ee.viewport=new zt,N[at]=ee;if(ee.matrix.fromArray(Xe.transform.matrix),ee.matrix.decompose(ee.position,ee.quaternion,ee.scale),ee.projectionMatrix.fromArray(Xe.projectionMatrix),ee.projectionMatrixInverse.copy(ee.projectionMatrix).invert(),ee.viewport.set(ut.x,ut.y,ut.width,ut.height),at===0)G.matrix.copy(ee.matrix),G.matrix.decompose(G.position,G.quaternion,G.scale);if(De===!0)G.cameras.push(ee)}let Ue=i.enabledFeatures;if(Ue&&Ue.includes("depth-sensing")&&i.depthUsage=="gpu-optimized"&&_){h=n.getBinding();let at=h.getDepthInformation(Pe[0]);if(at&&at.isValid&&at.texture)S.init(at,i.renderState)}if(Ue&&Ue.includes("camera-access")&&_){e.state.unbindTexture(),h=n.getBinding();for(let at=0;at<Pe.length;at++){let Xe=Pe[at].camera;if(Xe){let ut=p[Xe];if(!ut)ut=new va,p[Xe]=ut;let ee=h.getCameraImage(Xe);ut.sourceTexture=ee}}}}for(let Pe=0;Pe<y.length;Pe++){let De=E[Pe],Ue=y[Pe];if(De!==null&&Ue!==void 0)Ue.update(De,ie,l||r)}if(Z)Z(J,ie);if(ie.detectedPlanes)n.dispatchEvent({type:"planesdetected",data:ie});f=null}let Re=new Iu;Re.setAnimationLoop(se),this.setAnimationLoop=function(J){Z=J},this.dispose=function(){}}}var h_=new Rt,Yu=new st;Yu.set(-1,0,0,0,1,0,0,0,1);function u_(e,t){function n(p,m){if(p.matrixAutoUpdate===!0)p.updateMatrix();m.value.copy(p.matrix)}function i(p,m){if(m.color.getRGB(p.fogColor.value,Nl(e)),m.isFog)p.fogNear.value=m.near,p.fogFar.value=m.far;else if(m.isFogExp2)p.fogDensity.value=m.density}function s(p,m,b,w,y){if(m.isNodeMaterial)m.uniformsNeedUpdate=!1;else if(m.isMeshBasicMaterial)r(p,m);else if(m.isMeshLambertMaterial){if(r(p,m),m.envMap)p.envMapIntensity.value=m.envMapIntensity}else if(m.isMeshToonMaterial)r(p,m),d(p,m);else if(m.isMeshPhongMaterial){if(r(p,m),h(p,m),m.envMap)p.envMapIntensity.value=m.envMapIntensity}else if(m.isMeshStandardMaterial){if(r(p,m),u(p,m),m.isMeshPhysicalMaterial)f(p,m,y)}else if(m.isMeshMatcapMaterial)r(p,m),_(p,m);else if(m.isMeshDepthMaterial)r(p,m);else if(m.isMeshDistanceMaterial)r(p,m),S(p,m);else if(m.isMeshNormalMaterial)r(p,m);else if(m.isLineBasicMaterial){if(a(p,m),m.isLineDashedMaterial)o(p,m)}else if(m.isPointsMaterial)l(p,m,b,w);else if(m.isSpriteMaterial)c(p,m);else if(m.isShadowMaterial)p.color.value.copy(m.color),p.opacity.value=m.opacity;else if(m.isShaderMaterial)m.uniformsNeedUpdate=!1}function r(p,m){if(p.opacity.value=m.opacity,m.color)p.diffuse.value.copy(m.color);if(m.emissive)p.emissive.value.copy(m.emissive).multiplyScalar(m.emissiveIntensity);if(m.map)p.map.value=m.map,n(m.map,p.mapTransform);if(m.alphaMap)p.alphaMap.value=m.alphaMap,n(m.alphaMap,p.alphaMapTransform);if(m.bumpMap){if(p.bumpMap.value=m.bumpMap,n(m.bumpMap,p.bumpMapTransform),p.bumpScale.value=m.bumpScale,m.side===fn)p.bumpScale.value*=-1}if(m.normalMap){if(p.normalMap.value=m.normalMap,n(m.normalMap,p.normalMapTransform),p.normalScale.value.copy(m.normalScale),m.side===fn)p.normalScale.value.negate()}if(m.displacementMap)p.displacementMap.value=m.displacementMap,n(m.displacementMap,p.displacementMapTransform),p.displacementScale.value=m.displacementScale,p.displacementBias.value=m.displacementBias;if(m.emissiveMap)p.emissiveMap.value=m.emissiveMap,n(m.emissiveMap,p.emissiveMapTransform);if(m.specularMap)p.specularMap.value=m.specularMap,n(m.specularMap,p.specularMapTransform);if(m.alphaTest>0)p.alphaTest.value=m.alphaTest;let b=t.get(m),{envMap:w,envMapRotation:y}=b;if(w){if(p.envMap.value=w,p.envMapRotation.value.setFromMatrix4(h_.makeRotationFromEuler(y)).transpose(),w.isCubeTexture&&w.isRenderTargetTexture===!1)p.envMapRotation.value.premultiply(Yu);p.reflectivity.value=m.reflectivity,p.ior.value=m.ior,p.refractionRatio.value=m.refractionRatio}if(m.lightMap)p.lightMap.value=m.lightMap,p.lightMapIntensity.value=m.lightMapIntensity,n(m.lightMap,p.lightMapTransform);if(m.aoMap)p.aoMap.value=m.aoMap,p.aoMapIntensity.value=m.aoMapIntensity,n(m.aoMap,p.aoMapTransform)}function a(p,m){if(p.diffuse.value.copy(m.color),p.opacity.value=m.opacity,m.map)p.map.value=m.map,n(m.map,p.mapTransform)}function o(p,m){p.dashSize.value=m.dashSize,p.totalSize.value=m.dashSize+m.gapSize,p.scale.value=m.scale}function l(p,m,b,w){if(p.diffuse.value.copy(m.color),p.opacity.value=m.opacity,p.size.value=m.size*b,p.scale.value=w*0.5,m.map)p.map.value=m.map,n(m.map,p.uvTransform);if(m.alphaMap)p.alphaMap.value=m.alphaMap,n(m.alphaMap,p.alphaMapTransform);if(m.alphaTest>0)p.alphaTest.value=m.alphaTest}function c(p,m){if(p.diffuse.value.copy(m.color),p.opacity.value=m.opacity,p.rotation.value=m.rotation,m.map)p.map.value=m.map,n(m.map,p.mapTransform);if(m.alphaMap)p.alphaMap.value=m.alphaMap,n(m.alphaMap,p.alphaMapTransform);if(m.alphaTest>0)p.alphaTest.value=m.alphaTest}function h(p,m){p.specular.value.copy(m.specular),p.shininess.value=Math.max(m.shininess,0.0001)}function d(p,m){if(m.gradientMap)p.gradientMap.value=m.gradientMap}function u(p,m){if(p.metalness.value=m.metalness,m.metalnessMap)p.metalnessMap.value=m.metalnessMap,n(m.metalnessMap,p.metalnessMapTransform);if(p.roughness.value=m.roughness,m.roughnessMap)p.roughnessMap.value=m.roughnessMap,n(m.roughnessMap,p.roughnessMapTransform);if(m.envMap)p.envMapIntensity.value=m.envMapIntensity}function f(p,m,b){if(p.ior.value=m.ior,m.diffuseRoughness>0){if(p.diffuseRoughness.value=m.diffuseRoughness,m.diffuseRoughnessMap)p.diffuseRoughnessMap.value=m.diffuseRoughnessMap,n(m.diffuseRoughnessMap,p.diffuseRoughnessMapTransform)}if(m.sheen>0){if(p.sheenColor.value.copy(m.sheenColor).multiplyScalar(m.sheen),p.sheenRoughness.value=m.sheenRoughness,m.sheenColorMap)p.sheenColorMap.value=m.sheenColorMap,n(m.sheenColorMap,p.sheenColorMapTransform);if(m.sheenRoughnessMap)p.sheenRoughnessMap.value=m.sheenRoughnessMap,n(m.sheenRoughnessMap,p.sheenRoughnessMapTransform)}if(m.clearcoat>0){if(p.clearcoat.value=m.clearcoat,p.clearcoatRoughness.value=m.clearcoatRoughness,m.clearcoatMap)p.clearcoatMap.value=m.clearcoatMap,n(m.clearcoatMap,p.clearcoatMapTransform);if(m.clearcoatRoughnessMap)p.clearcoatRoughnessMap.value=m.clearcoatRoughnessMap,n(m.clearcoatRoughnessMap,p.clearcoatRoughnessMapTransform);if(m.clearcoatNormalMap){if(p.clearcoatNormalMap.value=m.clearcoatNormalMap,n(m.clearcoatNormalMap,p.clearcoatNormalMapTransform),p.clearcoatNormalScale.value.copy(m.clearcoatNormalScale),m.side===fn)p.clearcoatNormalScale.value.negate()}}if(m.dispersion>0)p.dispersion.value=m.dispersion;if(m.retroreflectivity>0)p.retroreflectivity.value=m.retroreflectivity;if(m.iridescence>0){if(p.iridescence.value=m.iridescence,p.iridescenceIOR.value=m.iridescenceIOR,p.iridescenceThicknessMinimum.value=m.iridescenceThicknessMinimum,p.iridescenceThicknessMaximum.value=m.iridescenceThicknessMaximum,m.iridescenceMap)p.iridescenceMap.value=m.iridescenceMap,n(m.iridescenceMap,p.iridescenceMapTransform);if(m.iridescenceThicknessMap)p.iridescenceThicknessMap.value=m.iridescenceThicknessMap,n(m.iridescenceThicknessMap,p.iridescenceThicknessMapTransform)}if(m.transmission>0){if(p.transmission.value=m.transmission,p.transmissionSamplerMap.value=b.texture,p.transmissionSamplerSize.value.set(b.width,b.height),m.transmissionMap)p.transmissionMap.value=m.transmissionMap,n(m.transmissionMap,p.transmissionMapTransform);if(p.thickness.value=m.thickness,m.thicknessMap)p.thicknessMap.value=m.thicknessMap,n(m.thicknessMap,p.thicknessMapTransform);p.attenuationDistance.value=m.attenuationDistance,p.attenuationColor.value.copy(m.attenuationColor)}if(m.anisotropy>0){if(p.anisotropyVector.value.set(m.anisotropy*Math.cos(m.anisotropyRotation),m.anisotropy*Math.sin(m.anisotropyRotation)),m.anisotropyMap)p.anisotropyMap.value=m.anisotropyMap,n(m.anisotropyMap,p.anisotropyMapTransform)}if(p.specularIntensity.value=m.specularIntensity,p.specularColor.value.copy(m.specularColor),m.specularColorMap)p.specularColorMap.value=m.specularColorMap,n(m.specularColorMap,p.specularColorMapTransform);if(m.specularIntensityMap)p.specularIntensityMap.value=m.specularIntensityMap,n(m.specularIntensityMap,p.specularIntensityMapTransform)}function _(p,m){if(m.matcap)p.matcap.value=m.matcap}function S(p,m){let b=t.get(m).light;p.referencePosition.value.setFromMatrixPosition(b.matrixWorld),p.nearDistance.value=b.shadow.camera.near,p.farDistance.value=b.shadow.camera.far}return{refreshFogUniforms:i,refreshMaterialUniforms:s}}function d_(e,t,n,i){let s={},r={};function a(b,w){let y=w.program;i.uniformBlockBinding(b,y,s[b.id])}function o(b,w){let y=s[b.id];if(y===void 0)_(b),y=l(b),s[b.id]=y,b.addEventListener("dispose",p);let E=w.program;i.updateUBOMapping(b,E);let R=t.render.frame;if(r[b.id]!==R)c(b),r[b.id]=R}function l(b){let w=e.createBuffer(),{__size:y,usage:E}=b;return e.bindBuffer(e.UNIFORM_BUFFER,w),e.bufferData(e.UNIFORM_BUFFER,y,E),e.bindBuffer(e.UNIFORM_BUFFER,null),w}function c(b){let w=s[b.id],{uniforms:y,__cache:E}=b;e.bindBuffer(e.UNIFORM_BUFFER,w);for(let R=0,g=y.length;R<g;R++){let M=y[R];if(Array.isArray(M))for(let I=0,O=M.length;I<O;I++)h(M[I],R,I,E);else h(M,R,0,E)}e.bindBuffer(e.UNIFORM_BUFFER,null)}function h(b,w,y,E){if(u(b,w,y,E)===!0){let{__offset:R,value:g}=b;if(Array.isArray(g)){let M=0;for(let I=0;I<g.length;I++){let O=g[I],N=S(O,!0);d(O,b.__data,M),M+=N.storage/Float32Array.BYTES_PER_ELEMENT}}else d(g,b.__data,0);e.bufferSubData(e.UNIFORM_BUFFER,R,b.__data)}}function d(b,w,y){if(typeof b==="number"||typeof b==="boolean")w[y]=b;else if(b.isMatrix3)w[y]=b.elements[0],w[y+1]=b.elements[1],w[y+2]=b.elements[2],w[y+3]=0,w[y+4]=b.elements[3],w[y+5]=b.elements[4],w[y+6]=b.elements[5],w[y+7]=0,w[y+8]=b.elements[6],w[y+9]=b.elements[7],w[y+10]=b.elements[8],w[y+11]=0;else if(ArrayBuffer.isView(b))w.set(b.subarray(0,w.length-y),y);else b.toArray(w,y)}function u(b,w,y,E){let R=b.value,g=w+"_"+y;if(Array.isArray(R)){if(E[g]===void 0)E[g]=[];let M=E[g],I=!1;for(let O=0;O<R.length;O++)if(f(R[O],M,O)===!0)I=!0;return I}return f(R,E,g)}function f(b,w,y){if(w[y]===void 0){if(typeof b==="number"||typeof b==="boolean")w[y]=b;else if(ArrayBuffer.isView(b))w[y]=b.slice();else w[y]=b.clone();return!0}else{let E=w[y];if(typeof b==="number"||typeof b==="boolean"){if(E!==b)return w[y]=b,!0}else if(ArrayBuffer.isView(b))return!0;else if(E.equals(b)===!1)return E.copy(b),!0}return!1}function _(b){let w=b.uniforms,y=0,E=16;for(let g=0,M=w.length;g<M;g++){let I=Array.isArray(w[g])?w[g]:[w[g]];for(let O=0,N=I.length;O<N;O++){let G=I[O],j=Array.isArray(G.value)?G.value:[G.value],A=Array.isArray(w[g])||Array.isArray(G.value),X=y;for(let z=0,le=j.length;z<le;z++){let W=j[z],Z=S(W,A),se=y%E,Re=se%Z.boundary,J=se+Re;if(y+=Re,J!==0&&E-J<Z.storage)y+=E-J;if(z===0)X=y;y+=Z.storage}let Y=G.type==="int"?Int32Array:G.type==="uint"?Uint32Array:Float32Array;G.__data=new Y((y-X)/Float32Array.BYTES_PER_ELEMENT),G.__offset=X}}let R=y%E;if(R>0)y+=E-R;return b.__size=y,b.__cache={},this}function S(b,w){let y={boundary:0,storage:0};if(typeof b==="number"||typeof b==="boolean")y.boundary=4,y.storage=4;else if(b.isVector2)y.boundary=8,y.storage=8;else if(b.isVector3||b.isColor)y.boundary=16,y.storage=12;else if(b.isVector4)y.boundary=16,y.storage=16;else if(b.isMatrix3)y.boundary=16,y.storage=48;else if(b.isMatrix4)y.boundary=16,y.storage=64;else if(b.isTexture)Ye("WebGLRenderer: Texture samplers can not be part of an uniforms group.");else if(ArrayBuffer.isView(b))y.boundary=16,y.storage=b.byteLength;else Ye("WebGLRenderer: Unsupported uniform value type.",b);if(w===!0)y.boundary=16,y.storage=Math.ceil(y.storage/16)*16;return y}function p(b){let w=b.target;w.removeEventListener("dispose",p),e.deleteBuffer(s[w.id]),delete s[w.id],delete r[w.id]}function m(){for(let b in s)e.deleteBuffer(s[b]);s={},r={}}return{bind:a,update:o,dispose:m}}var f_=new Uint16Array([12469,15057,12620,14925,13266,14620,13807,14376,14323,13990,14545,13625,14713,13328,14840,12882,14931,12528,14996,12233,15039,11829,15066,11525,15080,11295,15085,10976,15082,10705,15073,10495,13880,14564,13898,14542,13977,14430,14158,14124,14393,13732,14556,13410,14702,12996,14814,12596,14891,12291,14937,11834,14957,11489,14958,11194,14943,10803,14921,10506,14893,10278,14858,9960,14484,14039,14487,14025,14499,13941,14524,13740,14574,13468,14654,13106,14743,12678,14818,12344,14867,11893,14889,11509,14893,11180,14881,10751,14852,10428,14812,10128,14765,9754,14712,9466,14764,13480,14764,13475,14766,13440,14766,13347,14769,13070,14786,12713,14816,12387,14844,11957,14860,11549,14868,11215,14855,10751,14825,10403,14782,10044,14729,9651,14666,9352,14599,9029,14967,12835,14966,12831,14963,12804,14954,12723,14936,12564,14917,12347,14900,11958,14886,11569,14878,11247,14859,10765,14828,10401,14784,10011,14727,9600,14660,9289,14586,8893,14508,8533,15111,12234,15110,12234,15104,12216,15092,12156,15067,12010,15028,11776,14981,11500,14942,11205,14902,10752,14861,10393,14812,9991,14752,9570,14682,9252,14603,8808,14519,8445,14431,8145,15209,11449,15208,11451,15202,11451,15190,11438,15163,11384,15117,11274,15055,10979,14994,10648,14932,10343,14871,9936,14803,9532,14729,9218,14645,8742,14556,8381,14461,8020,14365,7603,15273,10603,15272,10607,15267,10619,15256,10631,15231,10614,15182,10535,15118,10389,15042,10167,14963,9787,14883,9447,14800,9115,14710,8665,14615,8318,14514,7911,14411,7507,14279,7198,15314,9675,15313,9683,15309,9712,15298,9759,15277,9797,15229,9773,15166,9668,15084,9487,14995,9274,14898,8910,14800,8539,14697,8234,14590,7790,14479,7409,14367,7067,14178,6621,15337,8619,15337,8631,15333,8677,15325,8769,15305,8871,15264,8940,15202,8909,15119,8775,15022,8565,14916,8328,14804,8009,14688,7614,14569,7287,14448,6888,14321,6483,14088,6171,15350,7402,15350,7419,15347,7480,15340,7613,15322,7804,15287,7973,15229,8057,15148,8012,15046,7846,14933,7611,14810,7357,14682,7069,14552,6656,14421,6316,14251,5948,14007,5528,15356,5942,15356,5977,15353,6119,15348,6294,15332,6551,15302,6824,15249,7044,15171,7122,15070,7050,14949,6861,14818,6611,14679,6349,14538,6067,14398,5651,14189,5311,13935,4958,15359,4123,15359,4153,15356,4296,15353,4646,15338,5160,15311,5508,15263,5829,15188,6042,15088,6094,14966,6001,14826,5796,14678,5543,14527,5287,14377,4985,14133,4586,13869,4257,15360,1563,15360,1642,15358,2076,15354,2636,15341,3350,15317,4019,15273,4429,15203,4732,15105,4911,14981,4932,14836,4818,14679,4621,14517,4386,14359,4156,14083,3795,13808,3437,15360,122,15360,137,15358,285,15355,636,15344,1274,15322,2177,15281,2765,15215,3223,15120,3451,14995,3569,14846,3567,14681,3466,14511,3305,14344,3121,14037,2800,13753,2467,15360,0,15360,1,15359,21,15355,89,15346,253,15325,479,15287,796,15225,1148,15133,1492,15008,1749,14856,1882,14685,1886,14506,1783,14324,1608,13996,1398,13702,1183]),jn=null;function p_(){if(jn===null)jn=new El(f_,16,16,qi,Qn),jn.name="DFG_LUT",jn.minFilter=Rn,jn.magFilter=Rn,jn.wrapS=sa,jn.wrapT=sa,jn.generateMipmaps=!1,jn.needsUpdate=!0;return jn}class ec{constructor(e={}){let{canvas:t=Xh(),context:n=null,depth:i=!0,stencil:s=!1,alpha:r=!1,antialias:a=!1,premultipliedAlpha:o=!0,preserveDrawingBuffer:l=!1,powerPreference:c="default",failIfMajorPerformanceCaveat:h=!1,reversedDepthBuffer:d=!1,outputBufferType:u=On}=e;this.isWebGLRenderer=!0;let f;if(n!==null){if(typeof WebGLRenderingContext<"u"&&n instanceof WebGLRenderingContext)throw Error("THREE.WebGLRenderer: WebGL 1 is not supported since r163.");f=n.getContextAttributes().alpha}else f=r;let _=u,S=new Set([Do,No,Lo]),p=new Set([On,Ti,rr,Xi,Po,Io]),m=new Uint32Array(4),b=new Int32Array(4),w={textures:[],min:[],max:[],resolution:[]},y=null,E=null,R=[],g=[],M=null;this.domElement=t,this.debug={checkShaderErrors:!0,diagnostics:{keywords:!1},onShaderError:null},this.autoClear=!0,this.autoClearColor=!0,this.autoClearDepth=!0,this.autoClearStencil=!0,this.sortObjects=!0,this.clippingPlanes=[],this.localClippingEnabled=!1,this.toneMapping=Kn,this.toneMappingExposure=1,this.transmissionResolutionScale=1;let I=this,O=!1,N=null,G=null,j=null,A=null;this._outputColorSpace=ar;let X=0,Y=0,z=null,le=-1,W=null,Z=new zt,se=new zt,Re=null,J=new Ve(0),ie=0,{width:Pe,height:De}=t,Ue=1,be=null,ft=null,at=new zt(0,0,Pe,De),Xe=new zt(0,0,Pe,De),ut=!1,ee=new Hi,ce=new ga,pe=!1,Te=!1,Ee=new Rt,ze=new C,Fe=new zt,$e={background:null,fog:null,environment:null,overrideMaterial:null,isScene:!0},rt=!1;function xt(){return z===null?Ue:1}let D=n;function Gt(v,L){return t.getContext(v,L)}let nt,Dt,xe,St,We,Ze,Pt,T,x,U,ne,te,ae,ue,k,K,ge,P,Q,V,oe,re,me;try{let v={alpha:!0,depth:i,stencil:s,antialias:a,premultipliedAlpha:o,preserveDrawingBuffer:l,powerPreference:c,failIfMajorPerformanceCaveat:h};if("setAttribute"in t)t.setAttribute("data-engine",`three.js r${Jc}`);if(t.addEventListener("webglcontextlost",Me,!1),t.addEventListener("webglcontextrestored",He,!1),t.addEventListener("webglcontextcreationerror",Qe,!1),D===null){if(D=Gt("webgl2",v),D===null)if(Gt("webgl2"))throw Error("THREE.WebGLRenderer: Error creating WebGL context with your selected attributes.");else throw Error("THREE.WebGLRenderer: Error creating WebGL context.")}Be()}catch(v){throw t.removeEventListener("webglcontextlost",Me,!1),t.removeEventListener("webglcontextrestored",He,!1),t.removeEventListener("webglcontextcreationerror",Qe,!1),Ke("WebGLRenderer: "+v.message),v}function Be(){if(nt=new T0(D),nt.init(),oe=new o_(D,nt),Dt=new p0(D,nt,e,oe),xe=new r_(D,nt),Dt.reversedDepthBuffer&&d)xe.buffers.depth.setReversed(!0);G=D.createFramebuffer(),j=D.createFramebuffer(),A=D.createFramebuffer(),St=new R0(D),We=new Xg,Ze=new a_(D,nt,xe,We,Dt,oe,St),Pt=new w0(I),T=new Pf(D),re=new d0(D,T),x=new E0(D,T,St,re),U=new P0(D,x,T,re,St),P=new C0(D,Dt,Ze),k=new m0(We),ne=new Vg(I,Pt,nt,Dt,re,k),te=new u_(I,We),ae=new Zg,ue=new jg(nt),ge=new u0(I,Pt,xe,U,f,o),K=new s_(I,U,Dt),me=new d_(D,St,Dt,xe),Q=new f0(D,nt,St),V=new A0(D,nt,St),St.programs=ne.programs,I.capabilities=Dt,I.extensions=nt,I.properties=We,I.renderLists=ae,I.shadowMap=K,I.state=xe,I.info=St}if(_!==On)M=new L0(_,t.width,t.height,a,i,s);let Oe=new Zu(I,D);this.xr=Oe,this.getContext=function(){return D},this.getContextAttributes=function(){return D.getContextAttributes()},this.forceContextLoss=function(){let v=nt.get("WEBGL_lose_context");if(v)v.loseContext()},this.forceContextRestore=function(){let v=nt.get("WEBGL_lose_context");if(v)v.restoreContext()},this.getPixelRatio=function(){return Ue},this.setPixelRatio=function(v){if(v===void 0)return;Ue=v,this.setSize(Pe,De,!1)},this.getSize=function(v){return v.set(Pe,De)},this.setSize=function(v,L,H=!0){if(Oe.isPresenting){Ye("WebGLRenderer: Can't change size while VR device is presenting.");return}if(Pe=v,De=L,t.width=Math.floor(v*Ue),t.height=Math.floor(L*Ue),H===!0)t.style.width=v+"px",t.style.height=L+"px";if(M!==null)M.setSize(t.width,t.height);this.setViewport(0,0,v,L)},this.getDrawingBufferSize=function(v){return v.set(Pe*Ue,De*Ue).floor()},this.setDrawingBufferSize=function(v,L,H){Pe=v,De=L,Ue=H,t.width=Math.floor(v*H),t.height=Math.floor(L*H),this.setViewport(0,0,v,L)},this.setEffects=function(v){if(_===On){Ke("WebGLRenderer: setEffects() requires outputBufferType set to HalfFloatType or FloatType.");return}if(v){for(let L=0;L<v.length;L++)if(v[L].isOutputPass===!0){Ye("WebGLRenderer: OutputPass is not needed in setEffects(). Tone mapping and color space conversion are applied automatically.");break}}M.setEffects(v||[])},this.getCurrentViewport=function(v){return v.copy(Z)},this.getViewport=function(v){return v.copy(at)},this.setViewport=function(v,L,H,F){if(v.isVector4)at.set(v.x,v.y,v.z,v.w);else at.set(v,L,H,F);xe.viewport(Z.copy(at).multiplyScalar(xt()).round())},this.getScissor=function(v){return v.copy(Xe)},this.setScissor=function(v,L,H,F){if(v.isVector4)Xe.set(v.x,v.y,v.z,v.w);else Xe.set(v,L,H,F);xe.scissor(se.copy(Xe).multiplyScalar(xt()).round())},this.getScissorTest=function(){return ut},this.setScissorTest=function(v){xe.setScissorTest(ut=v)},this.setOpaqueSort=function(v){be=v},this.setTransparentSort=function(v){ft=v},this.getClearColor=function(v){return v.copy(ge.getClearColor())},this.setClearColor=function(){ge.setClearColor(...arguments)},this.getClearAlpha=function(){return ge.getClearAlpha()},this.setClearAlpha=function(){ge.setClearAlpha(...arguments)},this.clear=function(v=!0,L=!0,H=!0){let F=0;if(v){let B=!1;if(z!==null){let de=z.texture.format;B=S.has(de)}if(B){let de=z.texture.type,Ie=p.has(de),fe=ge.getClearColor(),Se=ge.getClearAlpha(),{r:Le,g:je,b:ot}=fe;if(Ie)m[0]=Le,m[1]=je,m[2]=ot,m[3]=Se,D.clearBufferuiv(D.COLOR,0,m);else b[0]=Le,b[1]=je,b[2]=ot,b[3]=Se,D.clearBufferiv(D.COLOR,0,b)}else F|=D.COLOR_BUFFER_BIT}if(L)F|=D.DEPTH_BUFFER_BIT,this.state.buffers.depth.setMask(!0);if(H)F|=D.STENCIL_BUFFER_BIT,this.state.buffers.stencil.setMask(4294967295);if(F!==0)D.clear(F)},this.clearColor=function(){this.clear(!0,!1,!1)},this.clearDepth=function(){this.clear(!1,!0,!1)},this.clearStencil=function(){this.clear(!1,!1,!0)},this.setNodesHandler=function(v){v.setRenderer(this),N=v},this.dispose=function(){t.removeEventListener("webglcontextlost",Me,!1),t.removeEventListener("webglcontextrestored",He,!1),t.removeEventListener("webglcontextcreationerror",Qe,!1),ge.dispose(),ae.dispose(),ue.dispose(),Ze.dispose(),We.dispose(),Pt.dispose(),U.dispose(),x.dispose(),re.dispose(),me.dispose(),ne.dispose(),Oe.dispose(),Oe.removeEventListener("sessionstart",Tr),Oe.removeEventListener("sessionend",Hn),Mn.stop()};function Me(v){v.preventDefault(),vl("WebGLRenderer: Context Lost."),O=!0}function He(){vl("WebGLRenderer: Context Restored."),O=!1;let v=St.autoReset,L=K.enabled,H=K.autoUpdate,F=K.needsUpdate,B=K.type;Be(),St.autoReset=v,K.enabled=L,K.autoUpdate=H,K.needsUpdate=F,K.type=B}function Qe(v){Ke("WebGLRenderer: A WebGL context could not be created. Reason: ",v.statusMessage)}function ve(v){let L=v.target;L.removeEventListener("dispose",ve),Mt(L)}function Mt(v){kt(v),We.remove(v)}function kt(v){let L=We.get(v).programs;if(L!==void 0){if(L.forEach(function(H){ne.releaseProgram(H)}),v.isShaderMaterial)ne.releaseShaderCache(v)}}this.renderBufferDirect=function(v,L,H,F,B,de){if(L===null)L=$e;let Ie=B.isMesh&&B.matrixWorld.determinantAffine()<0,fe=zs(v,L,H,F,B);xe.setMaterial(F,Ie);let Se=H.index,Le=1;if(F.wireframe===!0){if(Se=x.getWireframeAttribute(H),Se===void 0)return;Le=2}let je=H.drawRange,ot=H.attributes.position,Ae=je.start*Le,lt=(je.start+je.count)*Le;if(de!==null)Ae=Math.max(Ae,de.start*Le),lt=Math.min(lt,(de.start+de.count)*Le);if(Se!==null)Ae=Math.max(Ae,0),lt=Math.min(lt,Se.count);else if(ot!==void 0&&ot!==null)Ae=Math.max(Ae,0),lt=Math.min(lt,ot.count);let Ut=lt-Ae;if(Ut<0||Ut===1/0)return;re.setup(B,F,fe,H,Se);let Tt,wt=Q;if(Se!==null)Tt=T.get(Se),wt=V,wt.setIndex(Tt);if(B.isMesh)if(F.wireframe===!0)xe.setLineWidth(F.wireframeLinewidth*xt()),wt.setMode(D.LINES);else wt.setMode(D.TRIANGLES);else if(B.isLine){let Ft=F.linewidth;if(Ft===void 0)Ft=1;if(xe.setLineWidth(Ft*xt()),B.isLineSegments)wt.setMode(D.LINES);else if(B.isLineLoop)wt.setMode(D.LINE_LOOP);else wt.setMode(D.LINE_STRIP)}else if(B.isPoints)wt.setMode(D.POINTS);else if(B.isSprite)wt.setMode(D.TRIANGLES);if(B.isBatchedMesh)if(!nt.get("WEBGL_multi_draw")){let{_multiDrawStarts:Ft,_multiDrawCounts:_e,_multiDrawCount:Ot}=B,pt=Se?T.get(Se).bytesPerElement:1,en=We.get(F).currentProgram.getUniforms();for(let Vt=0;Vt<Ot;Vt++)en.setValue(D,"_gl_DrawID",Vt),wt.render(Ft[Vt]/pt,_e[Vt])}else wt.renderMultiDraw(B._multiDrawStarts,B._multiDrawCounts,B._multiDrawCount);else if(B.isInstancedMesh)wt.renderInstances(Ae,Ut,B.count);else if(H.isInstancedBufferGeometry){let Ft=H._maxInstanceCount!==void 0?H._maxInstanceCount:1/0,_e=Math.min(H.instanceCount,Ft);wt.renderInstances(Ae,Ut,_e)}else wt.render(Ae,Ut)};function jt(v,L,H,F){if(N!==null&&v.isNodeMaterial)N.setObject(F,v);if(pe===!0)k.setState(v,H,!1);if(v.transparent===!0&&v.side===pn&&v.forceSinglePass===!1)v.side=fn,v.needsUpdate=!0,xn(v,L,F),v.side=Mi,v.needsUpdate=!0,xn(v,L,F),v.side=pn;else xn(v,L,F)}this.compile=function(v,L,H=null){if(H===null)H=v;if(N!==null)N.renderStart(v,L,H);if(E=ue.get(H),E.init(L),g.push(E),H.traverseVisible(function(B){if(B.isLight&&B.layers.test(L.layers)){if(E.pushLight(B),B.castShadow)E.pushShadow(B)}}),v!==H)v.traverseVisible(function(B){if(B.isLight&&B.layers.test(L.layers)){if(E.pushLight(B),B.castShadow)E.pushShadow(B)}});if(E.setupLights(),N!==null)N.updateLights(E.state.lightsArray);if(Te=this.localClippingEnabled,pe=k.init(this.clippingPlanes,Te),pe===!0)k.setGlobalState(this.clippingPlanes,L);if(N!==null)K.render(E.state.shadowsArray,H,L);let F=new Set;if(v.traverse(function(B){if(!(B.isMesh||B.isPoints||B.isLine||B.isSprite))return;let de=B.material;if(de)if(Array.isArray(de))for(let Ie=0;Ie<de.length;Ie++){let fe=de[Ie];jt(fe,H,L,B),F.add(fe)}else jt(de,H,L,B),F.add(de)}),E=g.pop(),N!==null)N.renderEnd();return F},this.compileAsync=function(v,L,H=null){let F=this.compile(v,L,H);return new Promise((B)=>{function de(){if(F.forEach(function(Ie){let Se=We.get(Ie).currentProgram;if(Se===void 0||Se.isReady())F.delete(Ie)}),F.size===0){B(v);return}setTimeout(de,10)}if(nt.get("KHR_parallel_shader_compile")!==null)de();else setTimeout(de,10)})};let pi=null;function Oa(v){if(pi)pi(v)}function Tr(){Mn.stop()}function Hn(){Mn.start()}let Mn=new Iu;if(Mn.setAnimationLoop(Oa),typeof self<"u")Mn.setContext(self);this.setAnimationLoop=function(v){pi=v,Oe.setAnimationLoop(v),v===null?Mn.stop():Mn.start()},Oe.addEventListener("sessionstart",Tr),Oe.addEventListener("sessionend",Hn),this.render=function(v,L){if(L!==void 0&&L.isCamera!==!0){Ke("WebGLRenderer.render: camera is not an instance of THREE.Camera.");return}if(O===!0)return;if(N!==null)N.renderStart(v,L);let H=Oe.enabled===!0&&Oe.isPresenting===!0,F=M!==null&&(z===null||H)&&M.begin(I,z);if(v.matrixWorldAutoUpdate===!0)v.updateMatrixWorld();if(L.parent===null&&L.matrixWorldAutoUpdate===!0)L.updateMatrixWorld();if(Oe.enabled===!0&&Oe.isPresenting===!0&&(M===null||M.isCompositing()===!1)){if(Oe.cameraAutoUpdate===!0)Oe.updateCamera(L);L=Oe.getCamera()}if(v.isScene===!0)v.onBeforeRender(I,v,L,z);if(E=ue.get(v,g.length),E.init(L),E.state.textureUnits=Ze.getTextureUnits(),g.push(E),Ee.multiplyMatrices(L.projectionMatrix,L.matrixWorldInverse),L.isArrayCamera)ce.setFromArrayCamera(L);else ee.setFromProjectionMatrix(Ee,xl,L.reversedDepth);if(Te=this.localClippingEnabled,pe=k.init(this.clippingPlanes,Te),y=ae.get(v,R.length),y.init(),R.push(y),this.info.render.frame++,Oe.enabled===!0&&Oe.isPresenting===!0){let Ie=I.xr.getDepthSensingMesh();if(Ie!==null)mi(Ie,L,-1/0,I.sortObjects)}if(mi(v,L,0,I.sortObjects),y.finish(),N!==null)N.updateLights(E.state.lightsArray);if(I.sortObjects===!0)y.sort(be,ft);if(rt=Oe.enabled===!1||Oe.isPresenting===!1||Oe.hasDepthSensing()===!1,rt)ge.addToRenderList(y,v);if(this.info.autoReset===!0)this.info.reset();if(pe===!0)k.beginShadows();let B=E.state.shadowsArray;if(K.render(B,v,L),pe===!0)k.endShadows();if((F&&M.hasRenderPass())===!1){let Ie=y.opaque,fe=y.transmissive;if(E.setupLights(),L.isArrayCamera){let Se=L.cameras;if(fe.length>0)for(let Le=0,je=Se.length;Le<je;Le++){let ot=Se[Le];Pi(Ie,fe,v,ot)}if(rt)ge.render(v);for(let Le=0,je=Se.length;Le<je;Le++){let ot=Se[Le];Ci(y,v,ot,ot.viewport)}}else{if(fe.length>0)Pi(Ie,fe,v,L);if(rt)ge.render(v);Ci(y,v,L)}}if(z!==null&&Y===0)Ze.updateMultisampleRenderTarget(z),Ze.updateRenderTargetMipmap(z);if(F)M.end(I);if(v.isScene===!0)v.onAfterRender(I,v,L);if(re.resetDefaultState(),le=-1,W=null,g.pop(),g.length>0){if(E=g[g.length-1],Ze.setTextureUnits(E.state.textureUnits),pe===!0)k.setGlobalState(I.clippingPlanes,E.state.camera)}else E=null;if(R.pop(),R.length>0)y=R[R.length-1];else y=null;if(N!==null)N.renderEnd()};function mi(v,L,H,F){if(v.visible===!1)return;if(v.layers.test(L.layers)){if(v.isGroup)H=v.renderOrder;else if(v.isLOD){if(v.autoUpdate===!0)v.update(L)}else if(v.isLight){if(E.pushLight(v),v.castShadow)E.pushShadow(v)}else if(v.isSprite){let Ie=L.isArrayCamera?ce:ee;if(!v.frustumCulled||v.intersectsFrustum(Ie)){if(F)Fe.setFromMatrixPosition(v.matrixWorld).applyMatrix4(Ee);let fe=U.update(v),Se=v.material;if(Se.visible)y.push(v,fe,Se,H,Fe.z,null,L)}}else if(v.isMesh||v.isLine||v.isPoints){let Ie=L.isArrayCamera?ce:ee;if(!v.frustumCulled||v.intersectsFrustum(Ie)){let fe=U.update(v),Se=v.material;if(F){if(v.boundingSphere!==void 0){if(v.boundingSphere===null)v.computeBoundingSphere();Fe.copy(v.boundingSphere.center)}else{if(fe.boundingSphere===null)fe.computeBoundingSphere();Fe.copy(fe.boundingSphere.center)}Fe.applyMatrix4(v.matrixWorld).applyMatrix4(Ee)}if(Array.isArray(Se)){let Le=fe.groups;for(let je=0,ot=Le.length;je<ot;je++){let Ae=Le[je],lt=Se[Ae.materialIndex];if(lt&&lt.visible)y.push(v,fe,lt,H,Fe.z,Ae,L)}}else if(Se.visible)y.push(v,fe,Se,H,Fe.z,null,L)}}}let de=v.children;for(let Ie=0,fe=de.length;Ie<fe;Ie++)mi(de[Ie],L,H,F)}function Ci(v,L,H,F){let{opaque:B,transmissive:de,transparent:Ie}=v;if(E.setupLightsView(H),pe===!0)k.setGlobalState(I.clippingPlanes,H);if(F)xe.viewport(Z.copy(F));if(B.length>0)gi(B,L,H);if(de.length>0)gi(de,L,H);if(Ie.length>0)gi(Ie,L,H);xe.buffers.depth.setTest(!0),xe.buffers.depth.setMask(!0),xe.buffers.color.setMask(!0),xe.setPolygonOffset(!1)}function Pi(v,L,H,F){if((H.isScene===!0?H.overrideMaterial:null)!==null)return;if(E.state.transmissionRenderTarget[F.id]===void 0){let Ae=nt.has("EXT_color_buffer_half_float")||nt.has("EXT_color_buffer_float");E.state.transmissionRenderTarget[F.id]=new Cn(1,1,{generateMipmaps:!0,type:Ae?Qn:On,minFilter:wi,samples:Math.max(4,Dt.samples),stencilBuffer:s,resolveDepthBuffer:!1,resolveStencilBuffer:!1,storeMultisampledDepthBuffer:!1,storeMultisampledStencilBuffer:!1,colorSpace:gt.workingColorSpace})}let de=E.state.transmissionRenderTarget[F.id],Ie=F.viewport||Z;de.setSize(Ie.z*I.transmissionResolutionScale,Ie.w*I.transmissionResolutionScale);let fe=I.getRenderTarget(),Se=I.getActiveCubeFace(),Le=I.getActiveMipmapLevel();if(I.setRenderTarget(de),I.getClearColor(J),ie=I.getClearAlpha(),ie<1)I.setClearColor(16777215,0.5);if(I.clear(),rt)ge.render(H);let je=I.toneMapping;I.toneMapping=Kn;let ot=F.viewport;if(F.viewport!==void 0)F.viewport=void 0;if(E.setupLightsView(F),pe===!0)k.setGlobalState(I.clippingPlanes,F);if(gi(v,H,F),Ze.updateMultisampleRenderTarget(de),Ze.updateRenderTargetMipmap(de),nt.has("WEBGL_multisampled_render_to_texture")===!1){let Ae=!1;for(let lt=0,Ut=L.length;lt<Ut;lt++){let Tt=L[lt],{object:wt,geometry:Ft,material:_e,group:Ot}=Tt;if(_e.side===pn&&wt.layers.test(F.layers)){let pt=_e.side;_e.side=fn,_e.needsUpdate=!0,Os(wt,H,F,Ft,_e,Ot),_e.side=pt,_e.needsUpdate=!0,Ae=!0}}if(Ae===!0)Ze.updateMultisampleRenderTarget(de),Ze.updateRenderTargetMipmap(de)}if(I.setRenderTarget(fe,Se,Le),I.setClearColor(J,ie),ot!==void 0)F.viewport=ot;I.toneMapping=je}function gi(v,L,H){let F=L.isScene===!0?L.overrideMaterial:null;for(let B=0,de=v.length;B<de;B++){let Ie=v[B],{object:fe,geometry:Se,group:Le}=Ie,je=Ie.material;if(je.allowOverride===!0&&F!==null)je=F;if(fe.layers.test(H.layers))Os(fe,L,H,Se,je,Le)}}function Os(v,L,H,F,B,de){if(N!==null&&B.isNodeMaterial)N.setObject(v,B);if(v.onBeforeRender(I,L,H,F,B,de),v.modelViewMatrix.multiplyMatrices(H.matrixWorldInverse,v.matrixWorld),v.normalMatrix.getNormalMatrix(v.modelViewMatrix),B.onBeforeRender(I,L,H,F,v,de),B.transparent===!0&&B.side===pn&&B.forceSinglePass===!1)B.side=fn,B.needsUpdate=!0,I.renderBufferDirect(H,L,F,B,v,de),B.side=Mi,B.needsUpdate=!0,I.renderBufferDirect(H,L,F,B,v,de),B.side=pn;else I.renderBufferDirect(H,L,F,B,v,de);v.onAfterRender(I,L,H,F,B,de)}function Ii(v){let L=0;for(let H of v)if(H.texture!==null)L++;return L}function xn(v,L,H){if(L.isScene!==!0)L=$e;let F=We.get(v),B=E.state.lights,de=E.state.shadowsArray,Ie=B.state.version,fe=ne.getParameters(v,B.state,de,L,H,E.state.lightProbeGridArray),Se=ne.getProgramCacheKey(fe),Le=F.programs;F.environment=v.isMeshStandardMaterial||v.isMeshLambertMaterial||v.isMeshPhongMaterial?L.environment:null,F.fog=L.fog;let je=v.isMeshStandardMaterial||v.isMeshLambertMaterial&&!v.envMap||v.isMeshPhongMaterial&&!v.envMap;if(F.envMap=Pt.get(v.envMap||F.environment,je),F.envMapRotation=F.environment!==null&&v.envMap===null?L.environmentRotation:v.envMapRotation,Le===void 0)v.addEventListener("dispose",ve),Le=new Map,F.programs=Le,F.programVariants=new Map;let ot=Le.get(Se);if(ot!==void 0){if(F.currentProgram===ot&&F.lightsStateVersion===Ie)return Bs(v,fe),ot}else{if(fe.uniforms=ne.getUniforms(v),N!==null&&v.isNodeMaterial)N.build(v,H,fe);v.onBeforeCompile(fe,I),ot=ne.acquireProgram(fe,Se),Le.set(Se,ot),F.uniforms=fe.uniforms}let Ae=F.uniforms;if(!v.isShaderMaterial&&!v.isRawShaderMaterial||v.clipping===!0)Ae.clippingPlanes=k.uniform;if(Bs(v,fe),F.needsLights=za(v),F.lightsStateVersion=Ie,F.needsLights)Ae.ambientLightColor.value=B.state.ambient,Ae.lightProbe.value=B.state.probe,Ae.sunLights.value=B.state.sun,Ae.sunLightShadows.value=B.state.sunShadow,Ae.directionalLights.value=B.state.directional,Ae.directionalLightShadows.value=B.state.directionalShadow,Ae.spotLights.value=B.state.spot,Ae.spotLightShadows.value=B.state.spotShadow,Ae.rectAreaLights.value=B.state.rectArea,Ae.ltc_1.value=B.state.rectAreaLTC1,Ae.ltc_2.value=B.state.rectAreaLTC2,Ae.pointLights.value=B.state.point,Ae.pointLightShadows.value=B.state.pointShadow,Ae.hemisphereLights.value=B.state.hemi,Ae.sunShadowMatrix.value=B.state.sunShadowMatrix,Ae.sunShadowCascade.value=B.state.sunShadowCascade,Ae.directionalShadowMatrix.value=B.state.directionalShadowMatrix,Ae.spotLightMatrix.value=B.state.spotLightMatrix,Ae.spotLightMap.value=B.state.spotLightMap,Ae.pointShadowMatrix.value=B.state.pointShadowMatrix;return F.numLightProbeGrids=Ii(E.state.lightProbeGridArray),F.currentProgram=ot,F.uniformsList=null,ot}function is(v,L,H,F,B){let de=We.get(v),Ie=de.currentProgram.id+","+F+","+B,fe=de.programVariants.get(Ie);if(fe===void 0)fe=xn(v,L,H),de.programVariants.set(Ie,fe);else de.currentProgram=fe,de.uniformsList=null,de.outputColorSpace=F,de.toneMapping=B;return fe}function Li(v){if(v.uniformsList===null){let L=v.currentProgram.getUniforms();v.uniformsList=Mr.seqWithValue(L.seq,v.uniforms)}return v.uniformsList}function Bs(v,L){let H=We.get(v);H.outputColorSpace=L.outputColorSpace,H.batching=L.batching,H.batchingColor=L.batchingColor,H.instancing=L.instancing,H.instancingColor=L.instancingColor,H.instancingMorph=L.instancingMorph,H.skinning=L.skinning,H.morphTargets=L.morphTargets,H.morphNormals=L.morphNormals,H.morphColors=L.morphColors,H.morphTargetsCount=L.morphTargetsCount,H.numClippingPlanes=L.numClippingPlanes,H.numIntersection=L.numClipIntersection,H.vertexAlphas=L.vertexAlphas,H.vertexTangents=L.vertexTangents,H.toneMapping=L.toneMapping}function zs(v,L,H,F,B){if(L.isScene!==!0)L=$e;Ze.resetTextureUnits();let de=L.fog,Ie=F.isMeshStandardMaterial||F.isMeshLambertMaterial||F.isMeshPhongMaterial?L.environment:null,fe=z===null?I.outputColorSpace:z.isXRRenderTarget===!0?z.texture.colorSpace:gt.workingColorSpace,Se=F.isMeshStandardMaterial||F.isMeshLambertMaterial&&!F.envMap||F.isMeshPhongMaterial&&!F.envMap,Le=Pt.get(F.envMap||Ie,Se),je=F.vertexColors===!0&&!!H.attributes.color&&H.attributes.color.itemSize===4,ot=!!H.attributes.tangent&&(!!F.normalMap||F.anisotropy>0),Ae=!!H.morphAttributes.position,lt=!!H.morphAttributes.normal,Ut=!!H.morphAttributes.color,Tt=Kn;if(F.toneMapped){if(z===null||z.isXRRenderTarget===!0)Tt=I.toneMapping}let wt=H.morphAttributes.position||H.morphAttributes.normal||H.morphAttributes.color,Ft=wt!==void 0?wt.length:0,_e=We.get(F),Ot=E.state.lights;if(pe===!0){if(Te===!0||v!==W){let At=v===W&&F.id===le;k.setState(F,v,At)}}let pt=!1,en=!1;if(F.version===_e.__version){if(_e.needsLights&&_e.lightsStateVersion!==Ot.state.version)pt=!0;else if(B.isBatchedMesh&&_e.batching===!1)pt=!0;else if(!B.isBatchedMesh&&_e.batching===!0)pt=!0;else if(B.isBatchedMesh&&_e.batchingColor===!0&&B._colorsTexture===null)pt=!0;else if(B.isBatchedMesh&&_e.batchingColor===!1&&B._colorsTexture!==null)pt=!0;else if(B.isInstancedMesh&&_e.instancing===!1)pt=!0;else if(!B.isInstancedMesh&&_e.instancing===!0)pt=!0;else if(B.isSkinnedMesh&&_e.skinning===!1)pt=!0;else if(!B.isSkinnedMesh&&_e.skinning===!0)pt=!0;else if(B.isInstancedMesh&&_e.instancingColor===!0&&B.instanceColor===null)pt=!0;else if(B.isInstancedMesh&&_e.instancingColor===!1&&B.instanceColor!==null)pt=!0;else if(B.isInstancedMesh&&_e.instancingMorph===!0&&B.morphTexture===null)pt=!0;else if(B.isInstancedMesh&&_e.instancingMorph===!1&&B.morphTexture!==null)pt=!0;else if(_e.envMap!==Le)pt=!0;else if(F.fog===!0&&_e.fog!==de)pt=!0;else if(_e.numClippingPlanes!==void 0&&(_e.numClippingPlanes!==k.numPlanes||_e.numIntersection!==k.numIntersection))pt=!0;else if(_e.vertexAlphas!==je)pt=!0;else if(_e.vertexTangents!==ot)pt=!0;else if(_e.morphTargets!==Ae)pt=!0;else if(_e.morphNormals!==lt)pt=!0;else if(_e.morphColors!==Ut)pt=!0;else if(_e.morphTargetsCount!==Ft)pt=!0;else if(_e.numLightProbeGrids!==Ii(E.state.lightProbeGridArray))pt=!0;else if(_e.outputColorSpace!==fe||_e.toneMapping!==Tt)en=!0}else pt=!0,_e.__version=F.version;let Vt=_e.currentProgram;if(pt===!0||en===!0){if(Vt=en===!0?is(F,L,B,fe,Tt):xn(F,L,B),N&&F.isNodeMaterial)N.onUpdateProgram(F,Vt,_e)}let Xt=!1,qt=!1,Ln=!1,mt=Vt.getUniforms(),Ht=_e.uniforms;if(xe.useProgram(Vt.program))Xt=!0,qt=!0,Ln=!0;if(F.id!==le)le=F.id,qt=!0;if(Xt||W!==v){if(xe.buffers.depth.getReversed()&&v.reversedDepth!==!0)v._reversedDepth=!0,v.updateProjectionMatrix();mt.setValue(D,"projectionMatrix",v.projectionMatrix),mt.setValue(D,"viewMatrix",v.matrixWorldInverse);let bt=mt.map.cameraPosition;if(bt!==void 0)bt.setValue(D,ze.setFromMatrixPosition(v.matrixWorld));if(Dt.logarithmicDepthBuffer)mt.setValue(D,"logDepthBufFC",2/(Math.log(v.far+1)/Math.LN2));if(F.isMeshPhongMaterial||F.isMeshToonMaterial||F.isMeshLambertMaterial||F.isMeshBasicMaterial||F.isMeshStandardMaterial||F.isShaderMaterial)mt.setValue(D,"isOrthographic",v.isOrthographicCamera===!0);if(W!==v)W=v,qt=!0,Ln=!0}if(_e.needsLights){if(Ot.state.sunShadowMap.length>0)mt.setValue(D,"sunShadowMap",Ot.state.sunShadowMap,Ze);if(Ot.state.directionalShadowMap.length>0)mt.setValue(D,"directionalShadowMap",Ot.state.directionalShadowMap,Ze);if(Ot.state.spotShadowMap.length>0)mt.setValue(D,"spotShadowMap",Ot.state.spotShadowMap,Ze);if(Ot.state.pointShadowMap.length>0)mt.setValue(D,"pointShadowMap",Ot.state.pointShadowMap,Ze)}if(B.isSkinnedMesh){mt.setOptional(D,B,"bindMatrix"),mt.setOptional(D,B,"bindMatrixInverse");let At=B.skeleton;if(At){if(At.boneTexture===null)At.computeBoneTexture();mt.setValue(D,"boneTexture",At.boneTexture,Ze)}}if(B.isBatchedMesh){if(mt.setOptional(D,B,"batchingTexture"),mt.setValue(D,"batchingTexture",B._matricesTexture,Ze),mt.setOptional(D,B,"batchingIdTexture"),mt.setValue(D,"batchingIdTexture",B._indirectTexture,Ze),mt.setOptional(D,B,"batchingColorTexture"),B._colorsTexture!==null)mt.setValue(D,"batchingColorTexture",B._colorsTexture,Ze)}let gn=H.morphAttributes;if(gn.position!==void 0||gn.normal!==void 0||gn.color!==void 0)P.update(B,H,Vt);if(qt||_e.receiveShadow!==B.receiveShadow)_e.receiveShadow=B.receiveShadow,mt.setValue(D,"receiveShadow",B.receiveShadow);if((F.isMeshStandardMaterial||F.isMeshLambertMaterial||F.isMeshPhongMaterial)&&F.envMap===null&&L.environment!==null)Ht.envMapIntensity.value=L.environmentIntensity;if(Ht.dfgLUT!==void 0)Ht.dfgLUT.value=p_();if(qt){if(mt.setValue(D,"toneMappingExposure",I.toneMappingExposure),_e.needsLights)Ba(Ht,Ln);if(de&&F.fog===!0)te.refreshFogUniforms(Ht,de);if(te.refreshMaterialUniforms(Ht,F,Ue,De,E.state.transmissionRenderTarget[v.id]),_e.needsLights&&_e.numLightProbeGrids>0){let At=w,bt=0;for(let vn of E.state.lightProbeGridArray){if(vn.texture===null)continue;At.textures[bt]=vn.texture,At.min[bt]=vn.boundingBox.min,At.max[bt]=vn.boundingBox.max,At.resolution[bt]=vn.resolution,bt++}for(let vn in At)At[vn].length=bt;Ht.probesSH.value=At.textures,Ht.probesMin.value=At.min,Ht.probesMax.value=At.max,Ht.probesResolution.value=At.resolution}Mr.upload(D,Li(_e),Ht,Ze)}if(F.isShaderMaterial&&F.uniformsNeedUpdate===!0)Mr.upload(D,Li(_e),Ht,Ze),F.uniformsNeedUpdate=!1;if(F.isSpriteMaterial)mt.setValue(D,"center",B.center);if(mt.setValue(D,"modelViewMatrix",B.modelViewMatrix),mt.setValue(D,"normalMatrix",B.normalMatrix),mt.setValue(D,"modelMatrix",B.matrixWorld),F.uniformsGroups!==void 0){let At=F.uniformsGroups;for(let bt=0,vn=At.length;bt<vn;bt++){let Ni=At[bt];me.update(Ni,Vt),me.bind(Ni,Vt)}}return Vt}function Ba(v,L){v.ambientLightColor.needsUpdate=L,v.lightProbe.needsUpdate=L,v.sunLights.needsUpdate=L,v.sunLightShadows.needsUpdate=L,v.directionalLights.needsUpdate=L,v.directionalLightShadows.needsUpdate=L,v.pointLights.needsUpdate=L,v.pointLightShadows.needsUpdate=L,v.spotLights.needsUpdate=L,v.spotLightShadows.needsUpdate=L,v.rectAreaLights.needsUpdate=L,v.hemisphereLights.needsUpdate=L}function za(v){return v.isMeshLambertMaterial||v.isMeshToonMaterial||v.isMeshPhongMaterial||v.isMeshStandardMaterial||v.isShadowMaterial||v.isShaderMaterial&&v.lights===!0}this.getActiveCubeFace=function(){return X},this.getActiveMipmapLevel=function(){return Y},this.getRenderTarget=function(){return z},this.setRenderTargetTextures=function(v,L,H){let F=We.get(v);if(F.__autoAllocateDepthBuffer=v.resolveDepthBuffer===!1,F.__autoAllocateDepthBuffer===!1)F.__useRenderToTexture=!1;We.get(v.texture).__webglTexture=L,We.get(v.depthTexture).__webglTexture=F.__autoAllocateDepthBuffer?void 0:H,F.__hasExternalTextures=!0},this.setRenderTargetFramebuffer=function(v,L){let H=We.get(v);H.__webglFramebuffer=L,H.__useDefaultFramebuffer=L===void 0},this.setRenderTarget=function(v,L=0,H=0){z=v,X=L,Y=H;let F=null,B=!1,de=!1;if(v){let fe=We.get(v);if(fe.__useDefaultFramebuffer!==void 0){xe.bindFramebuffer(D.FRAMEBUFFER,fe.__webglFramebuffer),Z.copy(v.viewport),se.copy(v.scissor),Re=v.scissorTest,xe.viewport(Z),xe.scissor(se),xe.setScissorTest(Re),le=-1;return}else if(fe.__webglFramebuffer===void 0)Ze.setupRenderTarget(v);else if(fe.__hasExternalTextures)Ze.rebindTextures(v,We.get(v.texture).__webglTexture,We.get(v.depthTexture).__webglTexture);else if(v.depthBuffer){let je=v.depthTexture;if(fe.__boundDepthTexture!==je){if(je!==null&&We.has(je)&&(v.width!==je.image.width||v.height!==je.image.height))throw Error("THREE.WebGLRenderer: Attached DepthTexture is initialized to the incorrect size.");Ze.setupDepthRenderbuffer(v)}}let Se=v.texture;if(Se.isData3DTexture||Se.isDataArrayTexture||Se.isCompressedArrayTexture)de=!0;let Le=We.get(v).__webglFramebuffer;if(v.isWebGLCubeRenderTarget){if(Array.isArray(Le[L]))F=Le[L][H];else F=Le[L];B=!0}else if(v.samples>0&&Ze.useMultisampledRTT(v)===!1)F=We.get(v).__webglMultisampledFramebuffer;else if(Array.isArray(Le))F=Le[H];else F=Le;Z.copy(v.viewport),se.copy(v.scissor),Re=v.scissorTest}else Z.copy(at).multiplyScalar(Ue).floor(),se.copy(Xe).multiplyScalar(Ue).floor(),Re=ut;if(H!==0)F=G;if(xe.bindFramebuffer(D.FRAMEBUFFER,F))xe.drawBuffers(v,F);if(xe.viewport(Z),xe.scissor(se),xe.setScissorTest(Re),B){let fe=We.get(v.texture);D.framebufferTexture2D(D.FRAMEBUFFER,D.COLOR_ATTACHMENT0,D.TEXTURE_CUBE_MAP_POSITIVE_X+L,fe.__webglTexture,H)}else if(de){let fe=L;for(let Se=0;Se<v.textures.length;Se++){let Le=We.get(v.textures[Se]);D.framebufferTextureLayer(D.FRAMEBUFFER,D.COLOR_ATTACHMENT0+Se,Le.__webglTexture,H,fe)}}else if(v!==null&&H!==0){let fe=We.get(v.texture);D.framebufferTexture2D(D.FRAMEBUFFER,D.COLOR_ATTACHMENT0,D.TEXTURE_2D,fe.__webglTexture,H)}le=-1};function ti(v){let L=We.get(v);if(L.__readFormat!==v.format||L.__readType!==v.type)L.__readFormat=v.format,L.__readType=v.type,L.__formatReadable=Dt.textureFormatReadable(v.format),L.__typeReadable=Dt.textureTypeReadable(v.type);return L}if(this.readRenderTargetPixels=function(v,L,H,F,B,de,Ie,fe=0){if(!(v&&v.isWebGLRenderTarget)){Ke("WebGLRenderer.readRenderTargetPixels: renderTarget is not THREE.WebGLRenderTarget.");return}let Se=We.get(v).__webglFramebuffer;if(v.isWebGLCubeRenderTarget&&Ie!==void 0){if(Se=Se[Ie],Array.isArray(Se))Se=Se[0]}if(Se){xe.bindFramebuffer(D.FRAMEBUFFER,Se);try{let Le=v.textures[fe],{format:je,type:ot}=Le;if(v.textures.length>1)D.readBuffer(D.COLOR_ATTACHMENT0+fe);let Ae=ti(Le);if(Ae.__formatReadable===!1){Ke("WebGLRenderer.readRenderTargetPixels: renderTarget is not in RGBA or implementation defined format.");return}if(Ae.__typeReadable===!1){Ke("WebGLRenderer.readRenderTargetPixels: renderTarget is not in UnsignedByteType or implementation defined type.");return}if(L>=0&&L<=v.width-F&&(H>=0&&H<=v.height-B))D.readPixels(L,H,F,B,oe.convert(je),oe.convert(ot),de)}finally{let Le=z!==null?We.get(z).__webglFramebuffer:null;xe.bindFramebuffer(D.FRAMEBUFFER,Le)}}},this.readRenderTargetPixelsAsync=async function(v,L,H,F,B,de,Ie,fe=0){if(!(v&&v.isWebGLRenderTarget))throw Error("THREE.WebGLRenderer.readRenderTargetPixels: renderTarget is not THREE.WebGLRenderTarget.");let Se=We.get(v).__webglFramebuffer;if(v.isWebGLCubeRenderTarget&&Ie!==void 0){if(Se=Se[Ie],Array.isArray(Se))Se=Se[0]}if(Se)if(L>=0&&L<=v.width-F&&(H>=0&&H<=v.height-B)){xe.bindFramebuffer(D.FRAMEBUFFER,Se);let Le=v.textures[fe],{format:je,type:ot}=Le;if(v.textures.length>1)D.readBuffer(D.COLOR_ATTACHMENT0+fe);let Ae=ti(Le);if(Ae.__formatReadable===!1)throw Error("THREE.WebGLRenderer.readRenderTargetPixelsAsync: renderTarget is not in RGBA or implementation defined format.");if(Ae.__typeReadable===!1)throw Error("THREE.WebGLRenderer.readRenderTargetPixelsAsync: renderTarget is not in UnsignedByteType or implementation defined type.");let lt=D.createBuffer();D.bindBuffer(D.PIXEL_PACK_BUFFER,lt),D.bufferData(D.PIXEL_PACK_BUFFER,de.byteLength,D.STREAM_READ),D.readPixels(L,H,F,B,oe.convert(je),oe.convert(ot),0),D.bindBuffer(D.PIXEL_PACK_BUFFER,null);let Ut=z!==null?We.get(z).__webglFramebuffer:null;xe.bindFramebuffer(D.FRAMEBUFFER,Ut);let Tt=D.fenceSync(D.SYNC_GPU_COMMANDS_COMPLETE,0);return D.flush(),await Zh(D,Tt,4),D.bindBuffer(D.PIXEL_PACK_BUFFER,lt),D.getBufferSubData(D.PIXEL_PACK_BUFFER,0,de),D.bindBuffer(D.PIXEL_PACK_BUFFER,null),D.deleteBuffer(lt),D.deleteSync(Tt),de}else throw Error("THREE.WebGLRenderer.readRenderTargetPixelsAsync: requested read bounds are out of range.")},this.copyFramebufferToTexture=function(v,L=null,H=0){let F=Math.pow(2,-H),B=Math.floor(v.image.width*F),de=Math.floor(v.image.height*F),Ie=L!==null?L.x:0,fe=L!==null?L.y:0;Ze.setTexture2D(v,0),D.copyTexSubImage2D(D.TEXTURE_2D,H,0,0,Ie,fe,B,de),xe.unbindTexture()},this.copyTextureToTexture=function(v,L,H=null,F=null,B=0,de=0){let Ie,fe,Se,Le,je,ot,Ae,lt,Ut,Tt=v.isCompressedTexture?v.mipmaps[de]:v.image;if(H!==null)Ie=H.max.x-H.min.x,fe=H.max.y-H.min.y,Se=H.isBox3?H.max.z-H.min.z:1,Le=H.min.x,je=H.min.y,ot=H.isBox3?H.min.z:0;else{let mt=Math.pow(2,-B);if(Ie=Math.floor(Tt.width*mt),fe=Math.floor(Tt.height*mt),v.isDataArrayTexture)Se=Tt.depth;else if(v.isData3DTexture)Se=Math.floor(Tt.depth*mt);else Se=1;Le=0,je=0,ot=0}if(F!==null)Ae=F.x,lt=F.y,Ut=F.z;else Ae=0,lt=0,Ut=0;let wt=oe.convert(L.format),Ft=oe.convert(L.type),_e;if(L.isData3DTexture)Ze.setTexture3D(L,0),_e=D.TEXTURE_3D;else if(L.isDataArrayTexture||L.isCompressedArrayTexture)Ze.setTexture2DArray(L,0),_e=D.TEXTURE_2D_ARRAY;else Ze.setTexture2D(L,0),_e=D.TEXTURE_2D;xe.activeTexture(D.TEXTURE0),xe.pixelStorei(D.UNPACK_FLIP_Y_WEBGL,L.flipY),xe.pixelStorei(D.UNPACK_PREMULTIPLY_ALPHA_WEBGL,L.premultiplyAlpha),xe.pixelStorei(D.UNPACK_ALIGNMENT,L.unpackAlignment);let Ot=xe.getParameter(D.UNPACK_ROW_LENGTH),pt=xe.getParameter(D.UNPACK_IMAGE_HEIGHT),en=xe.getParameter(D.UNPACK_SKIP_PIXELS),Vt=xe.getParameter(D.UNPACK_SKIP_ROWS),Xt=xe.getParameter(D.UNPACK_SKIP_IMAGES);xe.pixelStorei(D.UNPACK_ROW_LENGTH,Tt.width),xe.pixelStorei(D.UNPACK_IMAGE_HEIGHT,Tt.height),xe.pixelStorei(D.UNPACK_SKIP_PIXELS,Le),xe.pixelStorei(D.UNPACK_SKIP_ROWS,je),xe.pixelStorei(D.UNPACK_SKIP_IMAGES,ot);let qt=v.isDataArrayTexture||v.isData3DTexture,Ln=L.isDataArrayTexture||L.isData3DTexture;if(v.isDepthTexture){let mt=We.get(v),Ht=We.get(L),gn=We.get(mt.__renderTarget),At=We.get(Ht.__renderTarget);xe.bindFramebuffer(D.READ_FRAMEBUFFER,gn.__webglFramebuffer),xe.bindFramebuffer(D.DRAW_FRAMEBUFFER,At.__webglFramebuffer);for(let bt=0;bt<Se;bt++){if(qt)D.framebufferTextureLayer(D.READ_FRAMEBUFFER,D.COLOR_ATTACHMENT0,We.get(v).__webglTexture,B,ot+bt),D.framebufferTextureLayer(D.DRAW_FRAMEBUFFER,D.COLOR_ATTACHMENT0,We.get(L).__webglTexture,de,Ut+bt);D.blitFramebuffer(Le,je,Le+Ie,je+fe,Ae,lt,Ae+Ie,lt+fe,D.DEPTH_BUFFER_BIT,D.NEAREST)}xe.bindFramebuffer(D.READ_FRAMEBUFFER,null),xe.bindFramebuffer(D.DRAW_FRAMEBUFFER,null)}else if(B!==0||v.isRenderTargetTexture||We.has(v)){let mt=We.get(v),Ht=We.get(L);xe.bindFramebuffer(D.READ_FRAMEBUFFER,j),xe.bindFramebuffer(D.DRAW_FRAMEBUFFER,A);for(let gn=0;gn<Se;gn++){if(qt)D.framebufferTextureLayer(D.READ_FRAMEBUFFER,D.COLOR_ATTACHMENT0,mt.__webglTexture,B,ot+gn);else D.framebufferTexture2D(D.READ_FRAMEBUFFER,D.COLOR_ATTACHMENT0,D.TEXTURE_2D,mt.__webglTexture,B);if(Ln)D.framebufferTextureLayer(D.DRAW_FRAMEBUFFER,D.COLOR_ATTACHMENT0,Ht.__webglTexture,de,Ut+gn);else D.framebufferTexture2D(D.DRAW_FRAMEBUFFER,D.COLOR_ATTACHMENT0,D.TEXTURE_2D,Ht.__webglTexture,de);if(B!==0)D.blitFramebuffer(Le,je,Le+Ie,je+fe,Ae,lt,Ae+Ie,lt+fe,D.COLOR_BUFFER_BIT,D.NEAREST);else if(Ln)D.copyTexSubImage3D(_e,de,Ae,lt,Ut+gn,Le,je,Ie,fe);else D.copyTexSubImage2D(_e,de,Ae,lt,Le,je,Ie,fe)}xe.bindFramebuffer(D.READ_FRAMEBUFFER,null),xe.bindFramebuffer(D.DRAW_FRAMEBUFFER,null)}else if(Ln)if(v.isDataTexture||v.isData3DTexture)D.texSubImage3D(_e,de,Ae,lt,Ut,Ie,fe,Se,wt,Ft,Tt.data);else if(L.isCompressedArrayTexture)D.compressedTexSubImage3D(_e,de,Ae,lt,Ut,Ie,fe,Se,wt,Tt.data);else D.texSubImage3D(_e,de,Ae,lt,Ut,Ie,fe,Se,wt,Ft,Tt);else if(v.isDataTexture)D.texSubImage2D(D.TEXTURE_2D,de,Ae,lt,Ie,fe,wt,Ft,Tt.data);else if(v.isCompressedTexture)D.compressedTexSubImage2D(D.TEXTURE_2D,de,Ae,lt,Tt.width,Tt.height,wt,Tt.data);else D.texSubImage2D(D.TEXTURE_2D,de,Ae,lt,Ie,fe,wt,Ft,Tt);if(xe.pixelStorei(D.UNPACK_ROW_LENGTH,Ot),xe.pixelStorei(D.UNPACK_IMAGE_HEIGHT,pt),xe.pixelStorei(D.UNPACK_SKIP_PIXELS,en),xe.pixelStorei(D.UNPACK_SKIP_ROWS,Vt),xe.pixelStorei(D.UNPACK_SKIP_IMAGES,Xt),de===0&&L.generateMipmaps===!0&&L.mipmapsAutoUpdate===!0)D.generateMipmap(_e);xe.unbindTexture()},this.initRenderTarget=function(v){if(We.get(v).__webglFramebuffer===void 0)Ze.setupRenderTarget(v)},this.initTexture=function(v){if(v.isCubeTexture)Ze.setTextureCube(v,0);else if(v.isData3DTexture)Ze.setTexture3D(v,0);else if(v.isDataArrayTexture||v.isCompressedArrayTexture)Ze.setTexture2DArray(v,0);else Ze.setTexture2D(v,0);xe.unbindTexture()},this.resetState=function(){X=0,Y=0,z=null,xe.reset(),re.reset()},typeof __THREE_DEVTOOLS__<"u")__THREE_DEVTOOLS__.dispatchEvent(new CustomEvent("observe",{detail:this}))}get coordinateSystem(){return xl}get outputColorSpace(){return this._outputColorSpace}set outputColorSpace(e){this._outputColorSpace=e;let t=this.getContext();t.drawingBufferColorSpace=gt._getDrawingBufferColorSpace(e),t.unpackColorSpace=gt._getUnpackColorSpace()}}var Ju=["M685 967l-2 3 -1 3 -12 -1 -13 0 -7 -2 -3 -1 13 0 12 0 4 -2 3 -2Z","M118 964l-11 1 -7 -2 -3 -2 -1 0 -3 -2 3 -2 11 1 5 2 5 2Z","M767 956l7 2 3 4 0 2 0 3 -8 2 -10 1 -10 2 -12 1 -14 0 -7 -2 1 -3 12 -1 5 -2 3 -3 3 -2 3 -2 4 -2 3 0 9 -1Z","M334 930l8 1 7 -1 -4 2 -5 1 -8 0 -6 -2 2 -2Z","M310 930l8 2 -3 0 -7 -1 -8 -1 4 -1Z","M461 921l6 1 6 -1 4 4 -5 -1 -7 0 -7 0 -7 0 -6 -1 -3 -2 3 -1 8 1Z","M635 916l0 2 -1 2 -1 3 -7 0 -6 1 -8 0 3 -2 -7 1 -6 1 -4 -2 -1 -2 7 -3 3 0 7 0 2 -3 0 -2 0 -5 3 -2 5 -1 3 2 2 2 2 3 2 2Z","M691 877l-3 1 -4 -1 -5 1 -4 1 -4 2 -3 1 0 3 0 2 3 2 -4 1 -6 0 -3 2 -3 2 -4 2 -1 3 2 2 3 2 5 1 4 2 3 2 1 2 2 2 2 2 2 2 1 6 2 2 0 2 2 2 -1 3 -3 3 -4 1 -7 1 -3 2 -3 2 -9 2 -7 1 -7 1 -8 2 -5 2 -9 0 -10 0 -9 0 -9 0 1 3 9 1 6 1 4 2 -6 2 -10 -1 -8 2 -1 2 0 2 7 2 1 2 7 3 12 0 11 2 8 2 10 2 14 0 14 2 10 2 10 2 6 2 3 2 7 -2 9 -1 10 -2 12 -1 10 -2 14 0 14 1 11 1 4 -2 8 -2 14 0 12 -2 10 -1 12 -1 13 -1 9 -1 -4 -2 -3 -2 0 -2 -11 0 -12 1 -11 0 -1 -2 0 -4 3 -2 8 -1 10 -1 7 -2 7 -2 5 -2 7 -1 8 -1 4 0 9 0 8 -1 7 -1 7 -1 6 -2 8 -2 5 -2 6 -1 1 -2 -6 -2 2 -2 4 -2 6 -1 6 -1 6 -2 5 -2 2 -3 4 -2 7 1 3 2 7 0 0 -2 3 -2 6 0 2 2 6 1 8 -1 7 -1 6 0 3 3 6 -2 6 -1 6 -1 7 -1 5 -1 7 -1 5 -1 3 -2 4 1 6 -1 4 3 4 2 6 -1 3 -2 5 -2 8 0 2 3 5 -3 6 0 7 0 6 0 6 0 6 1 3 2 3 1 7 -1 6 0 7 0 6 0 6 -1 6 -1 5 -1 5 -1 6 -1 4 -1 3 -3 4 -2 6 1 2 2 5 1 6 -1 4 2 4 2 6 -1 2 -3 5 -1 6 -2 5 -1 7 -1 4 -1 5 -1 5 -1 5 0 5 -2 4 -1 5 0 5 -2 1 -2 5 -1 4 -1 6 -1 5 -1 5 1 6 0 4 2 1 2 5 2 3 2 7 0 4 2 4 2 6 0 4 -1 5 -3 6 2 5 0 6 1 5 0 6 0 5 6 -1 2 0 2 -6 2 -4 2 1 2 6 0 -1 2 -3 2 -2 3 4 2 6 0 7 -1 3 -2 2 -2 3 -2 4 -2 1 -2 3 -2 4 -1 6 0 6 -1 6 -1 2 -2 2 -2 4 -2 6 -2 4 -1 4 -2 3 -1 4 -1 6 1 5 -1 5 0 7 0 4 -2 3 -3 2 1 2 3 5 1 6 0 5 0 6 0 5 0 4 0 5 0 4 1 5 0 6 0 5 -1 6 1 4 -2 3 -2 4 -2 7 -4 4 1 4 1 4 2 7 4 6 0 5 0 6 -1 6 -1 5 -1 4 -2 6 0 4 -1 5 1 3 2 4 1 6 0 4 2 7 1 7 1 6 -1 4 -2 4 -1 5 -1 5 1 6 1 5 -1 5 0 6 0 5 1 5 -1 6 -1 6 0 6 0 5 -1 6 0 1 -3 0 -2 4 1 1 3 2 2 2 2 5 1 6 0 8 -1 5 0 8 0 5 0 7 0 7 1 4 1 -1 3 3 1 6 2 7 1 7 1 8 1 6 1 6 0 4 -2 5 2 4 1 5 2 7 0 7 1 2 2 7 2 4 2 7 0 6 0 6 1 7 0 7 0 6 1 6 1 6 1 4 2 -1 2 -3 2 -2 3 -2 2 -3 2 -7 1 -4 2 -7 1 -3 2 -4 2 -4 2 -2 3 -1 2 -1 2 0 2 3 3 2 2 2 2 11 1 2 2 -10 1 -9 1 -11 0 -5 4 -1 2 -2 2 -3 2 8 2 2 3 5 2 7 2 8 2 9 1 13 2 3 3 16 1 1 1 4 1 16 -1 13 2 10 1 0 30 -2048 0 0 -30 5 -3 11 1 2 0 2 -1 1 0 1 -1 1 0 1 1 8 2 7 -2 1 -1 17 -1 6 2 2 0 9 2 16 2 13 1 22 2 16 -2 24 1 14 2 15 -2 16 -1 1 -3 -22 0 -19 -1 -4 -3 -16 -1 1 -2 2 -3 3 -2 -2 -2 -9 -2 -4 -2 -9 -2 14 1 13 -1 8 2 10 -2 9 -2 5 -2 -2 -2 -7 -2 -9 -2 -11 0 -11 -1 -11 0 -3 -2 -8 -2 -4 -2 -2 -7 3 1 5 2 9 -1 9 -1 5 3 9 -1 8 -1 7 -1 6 -2 9 -1 0 -2 -2 -2 1 -2 8 -1 3 2 9 -1 6 -2 8 0 8 -1 8 -1 6 -1 7 -1 4 0 4 0 9 0 7 1 8 0 7 -1 8 0 9 1 8 0 8 0 8 0 8 0 6 -2 7 -1 7 1 7 -1 6 -2 3 2 2 2 4 2 6 -2 7 2 8 1 6 2 8 -1 7 -1 9 1 8 0 7 1 3 -2 -3 -2 -3 -2 -7 0 -4 -3 -1 -2 -2 -4 5 1 7 0 7 0 7 1 6 1 2 2 8 1 7 -1 8 -1 7 -1 6 2 7 -1 5 -4 5 2 7 1 7 0 4 2 8 0 7 1 7 1 4 -2 2 -2 6 2 8 0 5 1 4 2 8 -1 6 -1 6 -1 7 -1 8 -1 7 -1 5 -1 4 -2 1 -2 -1 -2 -1 -3 -2 -2 -2 -2 -2 -2 0 -2 1 -3 2 -2 3 -2 0 -2 -1 -3 0 -2 2 -3 4 -1 3 -2 4 -2 5 -2 2 -2 3 -2 4 -1 5 -1 4 -1 4 -1 4 -1 4 -2 4 -1 4 -1 3 1 -2 2Z","M639 818l7 4 8 1 -3 3 -5 0 -3 -2 -2 3 -5 1 -6 0 -4 -2 -6 -1 -7 -3 -6 -3 -8 -6 5 1 8 4 7 2 3 -3 2 -4 6 -2 4 0 2 3Z","M691 803l4 2 -1 2 -8 2 -2 -2 -5 3 -3 -3 7 -3 5 1Z","M1424 795l-9 0 0 -3 1 -2 0 -1 4 1 5 1 0 1Z","M1851 744l6 2 3 -1 4 -1 4 1 0 6 -2 2 -1 5 -2 -2 -3 4 -2 0 -3 0 -4 -5 0 -4 -4 -5 0 -2Z","M2008 745l2 2 4 -2 1 2 0 3 -2 2 -4 4 -2 3 2 2 -5 1 -5 2 -1 3 -3 6 -5 3 -3 1 -5 0 -4 -2 -6 0 -1 -2 3 -4 7 -6 4 -1 4 -2 5 -3 4 -3 2 -4 2 -2 1 -3 4 -3Z","M2017 718l4 6 1 -4 2 1 1 5 5 2 3 0 4 -2 3 0 -2 5 -2 4 -4 0 -1 1 0 3 -1 1 -2 3 -3 4 -4 2 -1 -1 -2 -1 3 -5 -2 -3 -6 -2 0 -2 4 -2 1 -5 0 -3 -2 -4 0 -1 -3 -3 -5 -5 -2 -4 2 0 3 3 5 2Z","M1975 638l-2 1 -4 -1 -4 -3 -3 -3 -4 -4 -1 -2 3 0 3 2 2 2 2 2 5 3Z","M2039 611l2 1 -1 3 -4 1 -3 -1 0 -2 2 -2 2 1Z","M2044 608l-3 1 -1 -2 3 -2 2 0 3 -2 0 3Z","M0 606l0 -3 1 0Z","M1979 606l-2 0 -2 -2 0 -2Z","M1975 597l1 5 -2 -1 -1 0 -1 -1 0 -5Z","M1309 589l1 7 1 3 0 2 -1 2 -2 -3 -1 1 1 5 -1 2 -1 1 -1 5 -2 7 -3 8 -3 10 -3 8 -2 7 -5 1 -5 3 -3 -2 -4 -2 -2 -3 0 -5 -2 -4 -1 -5 1 -4 3 -1 0 -1 2 -5 1 -3 -1 -3 -1 -4 -1 -5 2 -3 1 -4 3 0 3 -1 2 -1 2 0 4 -3 4 -4 2 -3 -1 -2 3 0 3 -4 0 -3 2 -3 2 3 1 2Z","M1841 590l2 5 3 -2 2 2 3 2 -1 3 2 5 1 2 1 1 1 5 0 3 2 4 6 3 4 3 4 2 -1 1 3 4 3 6 2 -1 2 2 1 -1 1 6 4 4 3 2 5 5 1 4 0 4 0 3 3 5 -1 5 -1 3 -1 5 0 3 -1 4 -3 5 -4 3 -2 4 -2 3 -2 5 -2 3 -1 4 -1 4 0 2 -3 2 -6 0 -6 2 -2 3 -4 2 -4 -2 -4 -1 1 -3 -3 1 -5 4 -5 -2 -3 -1 -3 0 -6 -2 -4 -3 -1 -5 -1 -2 -3 -3 -5 0 2 -3 -2 -4 -3 4 -5 1 3 -4 1 -3 2 -3 0 -4 -5 5 -3 2 -2 4 -5 -2 0 -3 -3 -4 -3 -2 1 -1 -7 -4 -4 0 -6 -3 -10 1 -7 2 -7 2 -5 -1 -6 3 -5 2 -1 2 -3 3 -4 0 -4 0 -5 -1 -4 1 -4 0 -3 3 -2 0 -3 2 -3 1 -4 0 -4 0 -6 -3 -3 -1 0 -4 3 0 1 -2 0 -2 1 -4 -1 -3 -3 -6 -1 -3 0 -3 -2 -4 0 -2 -2 -2 -1 -4 -3 -5 -1 -2 2 2 -2 -5 3 1 2 3 0 -3 -3 -5 -1 -2 -1 -1 1 -4 1 -1 1 -3 -1 -3 2 -4 1 4 2 -4 5 -2 3 -2 4 -2 3 -1 1 1 5 -2 3 -1 1 -1 1 0 4 0 6 -2 3 -3 1 -3 3 -2 1 -3 0 -3 4 -5 2 5 3 -1 -2 -3 1 -2 3 1 1 -4 3 -3 1 -2 3 -1 0 -2 3 1 0 -2 2 -1 3 0 4 2 3 4 4 0 3 0 -1 -3 3 -5 2 -1 0 -1 2 -4 4 -2 2 1 5 -1 0 -3 -4 -2 3 -1 4 2 3 2 5 2 1 -1 4 2 3 -2 2 1 1 -2 3 3 -1 3 -3 3 -2 0 1 2 -2 3 -2 3 1 1 4 3 5 2 3 2 4 4 1 0 3 1 1 2 6 2 3 -2 2 -3 1 -3 0 -3 2 -4 -1 -3 1 -2 -1 -3 1 -4 1 -2 -1 -1 1 -3 1 -4 1 -1 2 -2 1 2 1 4 1 1 0 2 2 3 1 3Z","M1946 572l2 2 -4 0 -2 -4 3 1Z","M1711 570l-3 0 -7 -4 5 -1 3 2 2 2Z","M1939 568l-2 0 -4 0 -1 -1 1 -2 3 0 2 2Z","M1944 567l-1 1 -4 -5 -1 -4 1 0 3 5Z","M1732 570l-5 1 -1 -1 1 -2 2 -3 6 -2 1 -2 4 -1 4 0 2 -1 2 1 -2 1 -6 3 -4 1Z","M1695 558l2 2 3 -1 2 3 -7 1 -4 0 -3 0 2 -3 3 0Z","M1723 558l-1 3 -8 2 -8 -1 0 -2 5 -1 3 2 4 -1Z","M1934 559l0 2 -5 -3 -3 -2 -2 -2 1 0 3 1 4 3Z","M1920 554l-1 0 -2 -1 -3 -3 1 0 3 2Z","M1642 551l11 0 1 -2 11 3 2 3 8 1 7 4 -6 2 -7 -3 -5 1 -6 -1 -5 -1 -6 -2 -5 -1 -2 1 -10 -2 -1 -3 -6 0 4 -5 7 0 5 2 2 1Z","M1790 547l-2 4 -1 -4 1 -2 1 -2 1 2Z","M1911 551l-2 0 -2 -2 -3 -3 -1 -5 1 0 0 1 2 2 3 3 3 2Z","M1889 543l-3 1 -1 1 -3 2 -3 1 -3 0 -5 -2 -3 -1 0 -2 5 1 3 -1 1 -2 1 -1 1 3 3 0 2 -2 3 -2 -1 -3 3 0 2 1 0 3Z","M1748 532l-2 2 -4 -1 -1 -3 5 0Z","M1766 530l2 4 -4 -2 -5 -1 -3 1 -4 -1 1 -3 7 0Z","M1895 538l-2 1 -1 -3 -1 -2 -3 -2 -3 -3 -4 -1 2 -2 3 2 2 1 2 1 2 3 3 2Z","M1787 519l2 9 6 3 4 -6 7 -3 5 0 5 2 4 2 6 1 10 4 11 3 3 3 4 3 0 3 10 4 1 3 -5 0 1 4 5 4 4 6 3 0 0 2 5 1 -2 1 6 3 -1 1 -4 1 -1 -2 -5 -1 -6 0 -4 -4 -3 -3 -3 -5 -8 -3 -4 2 -4 2 1 4 -5 2 -3 -1 -6 0 -5 -5 -6 -1 -1 2 -7 0 2 -5 4 -1 -2 -7 -2 -4 -11 -5 -5 -1 -9 -5 -1 3 -2 0 -2 -2 0 -2 -4 -3 6 -2 4 0 0 -1 -9 0 -2 -4 -5 -1 -2 -3 7 -1 3 -2 9 2Z","M1736 504l-4 6 -4 1 -6 -1 -9 0 -5 1 -1 4 5 5 3 -3 11 -1 -1 2 -2 -1 -3 4 -5 2 6 7 -1 2 5 7 0 3 -3 2 -3 -2 3 -5 -5 3 -2 -2 1 -2 -4 -4 0 -5 -4 2 1 6 0 8 -3 1 -3 -1 2 -6 -1 -5 -3 0 -1 -4 2 -4 1 -4 3 -9 1 -2 5 -4 4 1 7 1 7 0 5 -4Z","M1756 506l0 5 -3 -1 -1 3 2 3 -1 1 -3 -3 -1 -8 1 -4 2 -2 0 3 4 0Z","M1626 545l-6 0 -5 -4 -7 -5 -3 -3 -4 -5 -3 -4 -4 -8 -5 -5 -2 -5 -2 -4 -5 -4 -3 -5 -4 -3 -6 -6 -1 -3 4 0 9 1 5 6 4 4 3 2 6 6 5 0 5 4 3 5 5 2 -3 5 4 2 2 0 1 4 2 3 4 1 3 3 -2 7Z","M1695 502l6 5 -7 1 -2 3 1 6 -6 3 0 6 -2 9 -1 -2 -7 2 -2 -3 -4 0 -3 -2 -6 2 -3 -3 -3 0 -5 0 -1 -8 -3 -2 -2 -4 -1 -5 0 -6 4 -3 4 2 4 -2 2 -4 2 -1 7 -2 4 -4 3 -4 2 -2 5 -3 4 -4 3 -4 2 0 3 2 1 3 3 2 5 1 0 2 -4 1 1 3 -4 1 -4 6 5 5Z","M1743 464l1 4 0 3 -2 5 -2 -5 -3 2 2 5 -2 2 -6 -3 -2 -4 2 -3 -4 -3 -2 3 -2 0 -4 3 -1 -2 2 -5 3 -1 4 -2 2 2 4 -1 1 -3 4 0 -1 -5 5 3 1 3Z","M1486 477l-5 1 -3 -4 -1 -9 3 -9 4 3 3 4 2 6 -1 6Z","M677 454l-4 1 -1 0 1 -2 0 -2 3 -1 2 0Z","M1729 454l-2 1 -2 4 -1 2 -4 -4 1 -2 2 -1 0 -4 4 0 -1 4 4 -6Z","M1698 459l-7 5 2 -4 4 -3 4 -4 3 -6 1 5 -4 3Z","M1717 444l4 2 3 0 0 2 -2 3 -4 2 0 -3 0 -3Z","M1738 443l2 6 -5 -1 0 2 2 3 -3 1 0 -4 -2 0 -1 -3 3 0 0 -2 -3 -4 5 0Z","M1715 438l-1 5 -3 -3 -2 -5 4 1Z","M1714 407l4 1 1 -1 1 1 -1 3 2 4 -2 4 -3 2 -1 5 2 4 3 1 2 -1 7 4 0 3 1 1 0 3 -5 -3 -2 -3 -1 2 -4 -3 -5 0 -3 -1 1 -2 1 -2 -1 -1 -1 2 -3 -3 -1 -3 0 -5 2 2 1 -9 2 -5Z","M651 408l-2 2 -4 0 -3 0 -1 -3 1 0 5 0 3 0Z","M587 410l-2 1 -3 -1 -4 -2 1 -1 2 0 2 0 4 0 3 2 1 1Z","M611 399l5 1 1 -1 4 0 4 1 1 0 1 2 3 0 0 2 3 0 2 2 -2 2 -2 -1 -3 0 -2 0 -1 1 -2 1 -1 -2 -2 1 -2 4 -2 -1 0 -2 -4 -1 -2 1 -4 -1 -3 1 -3 -1 1 -2 5 1 4 0 2 -1 -2 -3 0 -2 -4 -1 2 -1Z","M1652 406l-5 2 -5 -1 0 -5 3 -3 6 -1 3 0 2 2 -3 2Z","M139 403l-1 1 -1 0 0 -2 -1 -2 0 -1 1 -1 0 -1 1 0 2 1 1 0 1 1 1 2 -2 2Z","M136 395l-2 0 -1 -1 0 -1 -1 0 1 -1 2 1 2 1Z","M132 392l-3 0 0 -1Z","M127 391l-1 0 -2 0 0 -2 -1 0 2 -1 0 1Z","M118 387l-1 1 -2 -2 1 0 1 0Z","M571 382l2 3 5 -1 2 1 5 4 4 2 2 0 3 1 0 2 4 0 4 3 -1 1 -3 1 -4 0 -4 -1 -8 1 3 -3 -2 -2 -4 0 -1 -2 -2 -3 -3 0 -5 -1 -2 -1 -7 -1 -2 -1 2 -2 -6 0 -4 3 -2 0 -1 1 -3 1 -2 -1 3 -1 1 -2 2 -2 3 -1 5 0 1 -1 5 0 4 1Z","M583 377l-1 0 -2 -3 -2 -2 1 -3 2 0 2 5Z","M1713 382l-2 5 -3 -5 -1 -4 4 -6 4 -4 3 2 -1 3Z","M581 361l-6 1 0 -2 2 -1 4 0Z","M586 361l-1 4 -1 -1 0 -3 -3 -2 0 -1Z","M1790 318l1 2 -4 3 -2 -2 -3 2 -1 3 -4 -2 0 -2 3 -4 3 1 3 -2Z","M1221 309l-4 2 0 2 -5 2 -3 0 -1 -3 2 0 1 0 0 -1 5 0Z","M1159 309l3 2 4 -1 5 1 -1 1 4 -1 -1 2 -8 0 0 -1 -7 -1Z","M1112 295l-2 4 1 2 -1 3 -4 -2 -3 -1 -8 -3 1 -3 6 1 6 -1Z","M1076 278l4 4 -1 7 -3 0 -2 2 -2 -2 0 -7 -2 -3 4 0Z","M1826 301l-2 4 1 3 -3 4 -7 3 -10 0 -8 7 -4 -3 -1 -4 -9 1 -7 3 -7 0 6 4 -4 10 -4 2 -2 -2 1 -5 -3 -2 -3 -3 6 -2 3 -4 5 -3 4 -4 12 -1 6 1 6 -10 4 2 8 -5 3 -2 4 -7 -1 -7 2 -3 6 -1 3 7 0 5 -5 6Z","M1078 272l-1 5 -3 -2 -1 -3 1 -3 3 -2Z","M1843 261l4 1 4 -2 1 6 -8 1 -5 6 -9 -4 -3 6 -7 1 -1 -6 3 -5 6 0 2 -8 2 -4 6 6Z","M662 247l4 1 5 0 -3 2 -2 0 -7 -2 -1 -2 2 -2Z","M672 233l-2 0 -8 -2 -5 -3 2 0 7 1 6 3Z","M321 236l-2 1 -10 -3 -2 -2 -5 -2 -1 -1 -6 -1 -2 -4 1 -1 6 1 3 1 6 1 2 2 2 3 6 2Z","M705 224l-4 5 4 -2 3 1 -2 2 5 1 3 -1 6 2 -2 4 4 -1 1 3 1 4 -2 5 -2 0 -4 -1 1 -5 -2 -1 -6 5 -4 0 4 -3 -5 -1 -6 0 -11 0 -1 -1 4 -2 -3 -2 5 -3 6 -10 3 -3 5 -2 3 1 -1 1Z","M269 205l5 -1 -1 7 5 4 -3 0 -3 -2 -2 -3 -3 -2 -1 -2 0 -2Z","M1841 223l6 10 -8 -1 -4 8 6 6 -1 4 -4 -4 -4 5 -1 -5 1 -6 -1 -6 2 -4 0 -8 -3 -5 0 -8 5 -3 -2 -2 3 -1 1 3 2 6 0 6Z","M985 215l-10 3 -8 -1 5 -6 -3 -6 8 -4 4 -3 5 0 6 4 -3 4 1 4Z","M1096 196l-3 4 -6 -3 -1 -2 8 -2Z","M154 187l-6 2 -3 -1 -1 -3 5 -2 3 -1 4 1 2 1Z","M1007 178l-6 7 6 -1 6 0 -2 4 -5 6 6 0 6 7 4 1 3 7 2 2 7 1 -1 4 -3 1 2 3 -5 3 -7 0 -10 2 -3 -1 -4 2 -5 0 -4 2 -3 -1 8 -6 6 -2 -9 -1 -2 -2 6 -2 -3 -3 1 -3 8 0 1 -3 -4 -4 -7 -1 -1 -1 2 -3 -2 -1 -3 2 0 -5 -3 -3 2 -6 4 -5 5 1Z","M82 171l-3 1 -4 -1 -4 -2 6 -1 4 1Z","M573 158l-2 3 -3 0 -1 -2 2 -2 3 0Z","M558 155l-7 3 -4 0 -1 -1 4 -3 8 0Z","M47 149l4 1 3 0 5 1 5 1 0 1 -4 1 -5 -2 -2 -1 -5 1 -1 -1Z","M540 138l1 3 2 -1 4 2 6 2 7 1 0 3 4 0 4 1 -5 2 -9 -1 -3 -3 -5 3 -9 3 -1 -3 -8 1 5 -3 0 -5 2 -5Z","M941 134l-1 4 7 4 -8 4 -16 4 -5 1 -8 -1 -15 -2 5 -2 -12 -3 10 -1 0 -2 -12 -1 3 -4 9 -1 9 4 9 -3 7 2 9 -3Z","M592 130l-6 0 -1 -3 2 -3 5 0 5 1 0 3 -1 0Z","M28 133l4 2 -1 -5 15 1 11 6 -5 2 -10 1 0 5 -2 1 -5 0 -5 -2 -7 -1 -1 -3 -6 -1 -7 1 -3 -2 1 -2 -6 1 2 3 -3 2 0 -22 14 4 15 6Z","M480 119l-4 2 -7 -2 -5 1 -8 -3 5 -2 4 -2 6 2 4 1 1 1Z","M2048 109l-6 0 -1 -1 7 -3Z","M7 109l-7 0 0 -4 1 0 5 0 8 2 -1 0Z","M509 117l0 5 7 -4 7 4 -1 4 5 4 6 -4 4 -5 0 -7 9 1 8 1 8 3 0 2 -4 3 4 3 -1 3 -11 4 -8 1 -6 -2 -2 3 -5 5 -2 2 -6 4 -9 1 -4 2 0 4 -7 1 -7 4 -6 7 -2 4 -1 7 9 1 2 5 3 4 8 -1 10 3 6 2 4 2 7 2 6 2 10 1 6 0 -1 5 2 6 4 6 8 6 5 -2 3 -6 -3 -9 -4 -3 9 -3 6 -4 4 -4 -1 -3 -4 -5 -7 -5 7 -5 -2 -6 -2 -9 4 -1 9 2 6 0 5 -1 5 2 7 3 2 2 10 1 0 4 2 8 5 0 4 4 8 -3 6 -7 4 -2 4 5 7 7 7 7 -3 3 8 4 5 3 9 1 4 2 2 5 5 1 2 2 0 6 -4 2 -4 2 -9 3 -8 4 -9 1 -12 -1 -9 0 -6 0 -4 4 -8 3 -8 7 -7 6 5 -1 9 -8 12 -5 9 0 5 3 -5 4 1 6 2 4 8 3 9 -1 6 -6 0 4 4 2 -7 3 -13 4 -5 2 -7 4 -4 0 0 -5 9 -5 -9 1 -6 0 1 2 -6 3 -6 2 -6 1 -3 4 -1 1 0 3 2 3 2 0 0 -2 1 2 0 1 -4 1 -3 0 -4 1 -2 0 -4 1 -4 1 8 -1 2 1 -8 2 -4 0 0 -1 -1 2 1 0 -1 4 -4 4 -1 -1 -1 0 -2 -2 2 3 1 1 0 3 -2 2 -3 4 -1 0 2 -4 -3 -2 0 -5 -1 3 1 3 -4 -1 4 2 0 6 2 0 0 2 1 6 -3 4 -6 2 -4 3 -3 0 -3 2 -1 2 -6 4 -3 3 -3 3 -1 4 1 4 2 5 3 4 0 2 3 7 -1 4 0 2 -1 4 -2 0 -3 0 -1 -3 -2 -1 -3 -5 -2 -4 -1 -3 1 -3 -2 -4 -4 -4 -2 -1 -6 2 -1 0 -3 -3 -4 -1 -6 1 -5 -1 -4 1 -3 0 1 2 0 2 1 1 -1 1 -2 -1 -2 1 -4 0 -4 -3 -5 1 -4 -1 -4 0 -5 1 -5 5 -6 2 -3 3 -1 2 0 4 0 3 1 2 -2 5 -1 4 0 8 -1 2 1 3 2 3 1 5 4 4 1 3 2 3 6 1 3 3 5 -2 4 0 4 -1 4 -1 4 -3 1 -3 0 -5 1 -1 4 -2 6 -1 5 0 4 -1 1 2 0 2 -3 4 -1 3 1 1 -1 3 -2 4 -1 -1 -1 0 0 1 1 0 0 1 -1 3 0 1 0 2 -1 3 -1 1 -1 1 -1 2 2 1 0 -1 2 1 1 0 1 -1 2 0 1 0 3 0 2 0 2 0 1 -1 2 0 1 1 1 -1 2 0 2 1 1 0 2 1 1 1 2 1 2 2 -1 0 0 2 1 2 -2 2 0 2 0 2 0 2 0 2 -1 1 0 2 0 2 -1 1 0 2 1 1 2 3 2 2 2 3 2 2 0 1 3 0 2 1 2 0 3 -2 3 -1 2 -2 3 1 3 0 3 1 2 2 2 2 3 0 4 -4 2 -1 1 -2 1 -4 3 -3 3 0 1 -1 4 0 5 -3 2 -1 3 -3 2 1 1 1 -1 2 0 1 -3 1 2 3 -1 3 -2 3 2 4 3 0 1 -4 -2 -2 0 -4 7 -3 -1 -2 2 -2 2 4 4 0 4 3 0 2 5 0 6 -1 3 3 5 1 3 -2 0 -2 7 0 7 0 -5 2 2 2 5 1 4 3 1 4 3 0 2 1 4 2 3 4 0 3 3 0 3 3 2 2 7 1 0 -1 5 0 6 1 2 1 4 1 6 5 1 2 2 0 1 3 4 10 3 1 0 4 -4 5 1 1 10 1 1 6 4 -4 7 2 10 4 2 3 -1 3 7 -1 11 3 9 -1 8 5 7 6 5 2 4 0 3 2 1 7 1 4 -2 9 -3 4 -8 8 -3 6 -5 5 -1 0 -2 4 1 11 -2 9 0 4 -2 2 -1 7 -6 8 -1 6 -5 2 -1 4 -6 0 -9 2 -4 2 -6 2 -7 5 -5 5 -1 4 1 4 -1 5 -1 3 -4 3 -6 10 -5 5 -4 2 -3 6 -4 3 -2 4 -7 3 -4 -1 -3 0 -5 -2 -4 0 -3 -3 -1 3 7 5 0 4 3 2 0 3 -6 7 -8 3 -11 1 -7 0 2 3 -2 5 1 2 -3 2 -6 1 -5 -2 -2 2 0 5 4 2 3 -2 2 3 -5 2 -5 3 -1 6 -1 3 -5 0 -5 3 -1 4 5 5 6 1 -2 5 -7 3 -4 7 -5 2 -2 3 2 6 3 3 -2 0 -5 -1 -3 2 -5 2 -1 5 -2 0 -7 -1 -6 -4 -7 -4 -2 -3 1 -4 -2 -3 -1 -10 2 -6 6 -4 -8 -2 5 -5 2 -9 6 2 3 -12 -4 -1 -1 7 -4 -1 2 -8 2 -11 2 -4 -1 -5 -1 -7 3 0 3 -9 4 -9 3 -9 -2 -8 2 -5 -1 -7 4 -7 1 -11 1 -12 2 -12 0 -10 -1 -8 -6 -3 -1 -2 -11 -6 -10 -6 -4 -4 -3 -4 1 -2 -5 -7 -5 -11 -6 -11 -2 -3 -2 -4 -4 -4 -4 -2 2 -3 -3 -5 2 -4 4 -4 3 -4 -1 -2 -2 2 -4 -2 2 -2 -1 -5 2 -1 1 -3 2 -4 -1 -2 3 -2 4 -2 0 -2 2 0 0 -3 1 -2 3 0 2 -4 2 -3 -2 -1 1 -4 -1 -5 1 -1 -1 -5 -2 -3 -2 -2 -1 -3 1 -1 -1 -1 -1 -2 -3 -1 -3 0 -1 2 -2 2 -1 0 -1 1 3 3 -2 1 -1 1 -2 0 -1 -3 -1 0 -2 0 -1 -2 -2 -1 -2 0 -2 0 0 1 -1 -1 -3 -1 -1 -1 0 -1 0 -1 -1 -2 -3 -1 -2 -1 0 -1 -1 -1 0 1 -1 2 -1 -2 -2 -1 -1 -1 0 -1 1 -2 -2 -1 1 -1 -2 -2 -2 -2 -1 -2 -3 -2 -3 -2 1 -1 1 1 0 -1 -1 -2 -1 0 -1 1 -3 0 -2 0 -3 -2 -3 0 -2 -1 -2 -1 -4 0 -3 -1 -3 -3 -6 -6 -3 -2 -5 -1 -3 0 -4 2 -3 1 -4 -2 -5 -1 -5 -2 -4 -1 -7 -3 -4 -2 -2 -2 -3 0 -6 -2 -2 -3 -6 -3 -3 -3 -1 -3 1 -1 0 -1 1 -2 0 -2 -2 -2 0 -3 -2 -3 -5 -5 -6 -5 -3 -3 -5 -3 -1 -1 1 -3 -3 -2 -3 -3 -1 -3 -3 -1 -4 -3 -2 -3 -1 -1 -3 -5 -2 -4 0 -2 -4 -3 -2 1 -3 -2 -1 2 1 3 1 4 2 3 4 4 1 1 1 0 0 2 1 0 2 4 1 1 1 2 4 3 2 6 2 2 1 3 0 3 3 0 3 3 2 2 -1 1 -2 2 -1 0 -1 -3 -4 -4 -4 -2 -3 -2 0 -4 -1 -3 -3 -2 -3 -2 -1 0 -2 -1 -3 -1 -4 -4 1 0 2 0 2 -2 1 -3 -5 -4 -3 -1 -2 -4 -2 -3 -3 -5 -2 -5 -1 -3 -4 -3 -3 -1 0 -2 -3 0 -2 -1 -6 -1 -1 -1 -1 -3 -5 -6 -5 -8 0 -1 -2 -2 -5 -5 -1 -4 -3 -3 2 -5 -1 -5 -1 -4 2 -6 1 -10 -1 -8 -2 -4 -1 -3 0 -1 9 2 3 5 1 -1 -1 -5 -2 -5 -1 0 -11 -5 -4 -3 -10 -2 -3 -5 1 -4 -8 -2 -1 -5 -6 -4 -1 -3 -3 -2 -5 -2 -1 -5 -8 -4 -3 -6 -5 0 -9 0 -7 -2 -12 -6 -5 -1 -10 -2 -8 1 -11 -3 -7 -2 -6 1 1 4 -3 0 -7 1 -5 2 -6 1 -1 -3 3 -5 6 -2 -2 -2 -7 4 -4 3 -8 4 4 3 -5 4 -7 3 -5 1 -2 3 -9 3 -1 2 -7 3 -4 -1 -5 2 -6 2 -5 2 -9 1 -1 0 6 -3 5 -2 7 -3 7 -1 2 -2 8 -3 2 -2 4 -2 1 -4 3 -3 -7 2 -2 -1 -3 2 -4 -3 -1 2 -2 -3 -6 2 -3 0 -1 -3 1 -2 -4 -2 -7 1 -5 -3 -4 -1 0 -3 -4 -3 2 -3 5 -3 2 -3 4 -1 4 1 5 -2 4 0 4 -2 -1 -2 -3 -1 4 -3 -3 0 -6 2 -2 1 -4 -1 -8 0 -9 -1 -2 -2 -7 -4 8 -2 12 -3 5 0 -1 3 12 0 -4 -4 -7 -2 -4 -3 -6 -2 -8 -2 3 -3 11 0 7 -3 1 -2 6 -3 5 -1 11 -2 5 0 9 -3 9 1 4 3 2 -1 10 0 0 1 8 1 6 0 12 2 11 0 5 1 7 -1 9 2 6 0 11 2 9 3 5 0 5 -2 7 -2 9 1 8 -3 10 -1 4 2 4 -1 1 -3 4 1 10 5 7 -4 1 4 7 -1 2 -1 7 0 9 2 13 2 8 1 5 0 8 3 -8 3 10 1 16 -1 5 -1 6 4 6 -3 -6 -3 4 -2 7 0 4 0 5 1 5 3 7 0 10 2 9 -1 8 0 -1 -3 5 -1 9 2 0 5 4 -4 4 0 3 -6 -6 -3 -7 -3 1 -6 6 -4 8 1 6 2 7 7 -5 2Z","M375 96l-3 3 12 -2 8 3 7 -3 5 2 5 5 2 -2 -4 -6 5 -1 6 1 6 3 4 5 2 4 9 3 11 3 -1 2 -9 1 3 2 -2 2 -10 -1 -10 -2 -6 1 -11 2 -17 1 -8 0 -3 -3 -7 -1 -6 1 -7 -5 4 -1 9 -1 8 1 7 -1 -11 -2 -12 1 -8 0 -3 -2 13 -3 -8 0 -10 -1 5 -4 3 -3 16 -3Z","M430 94l-5 4 -9 -4 2 -1 7 0Z","M590 96l0 2 -6 0 -6 -1 -6 1 -2 0 -6 -3 0 -2 3 -1 13 1Z","M532 96l4 3 5 -4 15 -3 9 6 0 4 11 -2 5 -2 13 3 8 3 0 2 11 -1 6 4 14 2 5 2 5 5 -10 3 13 4 9 1 8 5 9 1 -2 4 -10 6 -7 -2 -9 -6 -7 1 -1 3 6 4 8 2 2 2 4 5 -2 4 -7 -1 -14 -5 8 5 6 4 1 2 -16 -3 -12 -3 -7 -3 2 -1 -8 -3 -9 -3 0 2 -16 1 -5 -2 4 -5 11 0 11 0 -2 -2 2 -3 8 -6 -2 -2 -2 -2 -9 -3 -11 -2 3 -1 -6 -4 -5 0 -4 -2 -3 2 -11 0 -20 -1 -12 -2 -10 -1 -4 -2 6 -2 -8 0 -2 -6 4 -5 6 -2 15 -2Z","M453 92l7 1 10 -1 1 2 -5 3 9 2 -1 5 -10 3 -5 -1 -4 -2 -14 -5 0 -1 12 0 -7 -3Z","M1841 96l-9 0 -11 -1 -1 0 5 -3 7 0 8 2Z","M494 98l-6 4 -7 0 -3 -5 0 -3 3 -2 5 -2 12 0 11 2 -8 5Z","M339 106l-15 3 -3 -3 -13 -3 2 -2 4 -4 5 -4 -6 -4 20 -1 8 2 14 0 6 2 6 2 -7 1 -14 4 -7 4Z","M1881 85l-6 2 -9 0 -11 -3 2 -1 10 0Z","M491 85l-3 3 -8 -1 -7 -1 3 -3 8 -1 5 2Z","M1849 82l-4 4 -21 0 -9 2 -12 -4 3 -4 8 -1 15 0Z","M464 76l4 2 0 3 -2 4 -10 1 -6 -1 0 -3 -9 0 0 -4 6 0 8 -2 8 0Z","M408 78l3 3 5 -1 6 0 1 3 -4 2 -19 1 -14 3 -9 0 -1 -2 12 -3 -26 1 -8 -1 8 -5 5 -2 16 2 11 3 10 1 -9 -6 6 -2 5 1Z","M1351 110l-3 0 -19 -1 -1 -2 -10 -2 -1 -3 6 -1 -1 -3 12 -5 -6 -1 14 -5 -2 -2 13 -3 19 -4 19 -1 10 -2 11 -1 4 3 -4 1 -20 3 -18 3 -17 5 -9 6 -9 5 1 5Z","M485 73l7 2 11 0 5 2 -2 2 7 2 4 1 7 0 9 1 9 -2 11 0 9 0 7 2 1 3 -4 1 -8 2 -7 -1 -17 1 -11 0 -10 -1 -15 -2 -2 -3 0 -3 -6 -2 -12 -1 -7 -2 3 -2Z","M363 70l-1 5 -4 2 -6 0 -10 2 -9 1 -8 -1 10 -4 11 -4 9 0Z","M1633 74l1 3 5 -1 17 0 13 2 4 3 -1 2 -6 2 -15 3 -5 2 7 1 9 1 5 -1 3 4 2 -2 9 -1 19 1 1 3 24 1 0 -4 12 1 9 -1 10 3 2 4 -3 3 7 4 9 2 5 -6 10 3 9 -2 11 2 4 -1 10 0 -4 -5 7 -2 51 3 5 4 15 4 23 -1 12 1 4 2 0 4 7 2 7 -1 10 0 11 1 11 -1 10 5 7 -2 -5 -3 3 -3 18 2 12 -1 16 3 8 3 0 22 -7 3 -8 -1 5 3 4 5 2 2 1 2 -1 2 -11 -2 -16 5 -5 0 -9 4 -8 4 -2 2 -8 -4 -15 5 -3 -2 -5 2 -8 -1 -1 4 -7 6 0 2 6 1 0 9 -6 0 -2 4 2 3 -10 3 -2 6 -8 2 -2 6 -8 5 -2 -4 -3 -8 -3 -13 3 -8 5 -3 0 -3 9 -1 10 -7 10 -6 10 -5 5 -8 -7 1 -4 4 -14 7 -5 -7 -14 2 -15 9 5 4 -13 1 -8 1 0 -5 -9 0 -7 2 -17 -1 -19 2 -18 11 -22 14 9 0 2 4 6 1 4 -3 6 1 8 6 0 5 -4 6 -1 6 -2 9 -9 9 -2 4 -7 6 -8 7 -4 3 -7 3 -4 1 -3 -3 -8 4 -1 2 -2 -1 -3 2 -1 2 0 4 -3 2 -1 1 -2 1 -4 1 -2 2 -1 2 0 1 2 1 3 2 5 7 1 4 1 6 -3 3 -5 2 -4 2 -5 0 -1 -3 1 -4 -3 -6 5 -1 -4 -5 -3 -1 -1 1 -1 1 -1 -1 -1 -1 -2 -1 2 -2 1 -1 0 -1 1 -3 0 -1 -3 -1 -3 -1 -8 2 -4 2 -6 2 3 -3 -2 -2 5 -4 -3 -3 -5 2 -6 4 -4 4 -5 0 -3 3 3 3 4 1 0 3 5 2 6 -4 5 2 4 0 1 3 -8 1 -3 4 -5 2 -3 4 6 4 2 5 4 5 4 5 -1 4 -3 1 1 4 4 1 -1 5 -2 4 -3 1 -4 6 -5 8 -5 6 -8 6 -8 4 -6 1 -4 3 -2 -2 -3 3 -8 2 -6 1 -2 6 -3 1 -1 -5 1 -2 -8 -2 -2 1 -8 5 -5 6 -1 4 4 6 6 7 5 4 3 4 3 11 -1 10 -5 3 -6 4 -5 5 -7 5 -2 -4 2 -3 -4 -4 -5 0 -3 -3 -2 -6 -6 -3 -4 0 0 -4 -5 0 0 6 -3 8 -2 5 0 4 4 1 2 5 2 5 3 3 3 1 3 3 1 0 4 4 2 3 0 4 0 3 0 2 1 3 2 2 2 5 0 2 -4 0 -5 -4 -7 -5 -1 -3 -3 -3 -1 -5 -2 -3 1 -4 -2 -3 -2 -2 -1 -3 -3 -3 -3 -3 -1 4 -1 -4 1 -3 2 -6 -1 -4 2 -4 -2 -3 0 -7 -2 -3 -2 -6 -1 -8 -2 -4 -4 3 -6 4 -4 -1 -3 -1 2 -7 -1 -6 -5 -6 1 -2 -3 -1 -5 -5 -1 -3 0 -2 -2 -3 -2 -4 -5 0 0 3 -1 3 -3 -1 -1 1 -1 -1 -3 0 0 2 -4 0 -7 1 0 4 -3 3 -8 4 -6 7 -5 3 -5 4 0 3 -3 1 -5 2 -3 1 -2 4 1 7 1 5 -3 5 0 10 -3 0 -2 5 2 2 -6 1 -2 4 -2 2 -5 -6 -3 -8 -2 -5 -2 -3 -3 -5 -2 -8 0 -3 -6 -8 -2 -11 -2 -7 0 -7 -1 -5 -8 3 -4 -1 -8 -7 3 -2 -1 -2 -7 -5 -4 -1 -2 -4 -4 -5 -11 1 -9 1 -8 0 -11 -1 -6 -2 -6 0 -3 -7 -3 -1 -4 1 -6 2 -7 -2 -5 -4 -6 -2 -4 -5 -4 -8 -3 1 -4 -1 -2 2 -3 -1 1 3 0 1 1 5 3 4 2 2 1 2 4 2 1 3 -1 1 1 2 1 2 1 2 1 1 0 -4 1 -3 2 -1 1 2 1 4 -2 3 1 2 1 0 1 1 4 -1 5 1 3 0 4 -4 4 -4 4 -3 2 -2 0 3 -1 1 1 4 2 4 4 2 4 1 3 1 3 3 1 2 2 1 0 1 -2 3 -1 2 -2 2 -2 4 -3 -1 -1 2 -1 3 1 4 -1 0 -2 0 -4 2 -1 3 -1 1 -3 0 -3 2 0 2 -2 2 -3 -1 -4 2 -3 0 -4 2 -1 2 0 2 -6 3 -9 2 -5 4 -3 1 -1 -1 -4 3 -3 1 -5 0 -1 0 -2 2 -1 0 -1 2 -3 0 -2 0 -4 0 -1 -3 0 -3 -1 -2 -1 -4 -2 -3 2 0 -1 -2 1 -2 -1 -2 0 -2 -2 -2 -1 -2 -2 -2 -3 -5 -2 -5 -4 -4 -3 -1 -3 -5 -1 -4 0 -3 -3 -7 -3 -2 -3 -1 -2 -3 1 -2 -2 -3 -2 -1 -2 -4 -3 -5 -3 -4 -3 0 1 -3 0 -2 1 -2 0 -1 -2 2 -1 5 -2 3 -1 1 -2 -2 -2 -3 -5 -8 0 1 2 6 4 5 4 9 2 3 2 4 5 6 -1 1 0 4 7 5 1 1 2 5 -2 1 1 6 2 7 2 2 4 2 3 6 1 5 3 3 8 6 3 3 4 3 1 2 3 2 1 2 0 2 -3 1 2 2 2 1 1 2 3 3 3 0 5 -2 6 -1 5 -1 3 -1 2 -1 3 0 2 0 3 -1 3 0 3 -2 2 0 0 1 -1 3 0 3 -1 3 -1 6 -3 6 -4 7 -5 9 -4 6 -7 8 -6 4 -8 6 -6 4 -6 7 -1 3 -1 2 -4 2 -2 2 -2 1 -1 4 -2 2 -1 4 -2 2 -3 7 1 3 3 2 1 1 -2 4 0 2 0 2 2 4 2 5 2 2 1 2 0 6 1 5 0 9 1 3 -2 4 -2 4 -4 3 -5 2 -6 3 -7 6 -2 1 -4 4 -2 2 -1 4 3 4 1 3 0 2 1 0 0 5 -1 3 2 1 -1 2 -3 2 -4 2 -7 3 -3 2 1 3 1 0 0 3 -2 4 0 5 -2 3 -4 2 -1 1 -2 3 -2 3 -3 4 -6 6 -4 3 -5 3 -6 2 -3 1 0 1 -4 -1 -3 1 -6 -1 -3 1 -3 0 -5 2 -5 1 -4 2 -2 0 -3 -2 -2 0 -2 -3 0 1 -1 -1 0 -4 -2 -3 2 -2 0 -4 -4 -5 -3 -5 -4 -7 -4 -5 -2 -4 -2 -5 -1 -5 -2 -8 0 -7 -1 -3 -2 -3 -3 -4 -3 -7 -1 -4 -5 -5 0 -5 -1 -3 1 -5 2 -5 0 -3 2 -5 1 -2 4 -4 2 -3 0 -4 0 -3 -2 -2 -1 -3 -2 -4 1 -1 1 -2 -1 -6 -2 -4 -2 -3 0 -1 -1 -2 -1 -4 -5 -6 -6 -6 -3 -5 -4 -6 0 -2 1 -1 2 -5 1 -4 -1 -1 2 -6 1 -4 -2 -4 -3 -1 -1 -3 -2 -1 0 -1 -6 2 -2 0 -2 1 -4 0 -3 -4 -2 -4 -4 -4 -5 0 -5 0 -4 1 -5 1 -9 4 -3 2 -5 1 -5 -1 -3 0 -4 -1 -3 0 -7 1 -4 1 -6 2 -1 0 -1 0 -6 -2 -5 -5 -5 -3 -4 -4 -2 0 -4 -2 -3 -3 -1 -2 0 -5 -3 -3 -2 -2 -2 -1 -1 -1 -1 -3 0 -1 -2 -1 -3 -2 -3 -1 -1 -1 0 -1 -2 -1 0 -1 -1 -5 1 -2 -2 -5 -3 -2 2 -1 3 -4 1 -3 0 -3 1 -3 1 -5 0 -6 -1 -2 0 -3 -1 -3 -3 -2 0 -3 0 -3 3 -1 1 -3 0 -2 2 -4 3 -4 2 0 2 -4 0 -3 2 -3 4 -2 3 -6 3 -3 6 0 4 -4 3 -2 5 -4 -2 -7 2 -5 1 -3 4 -4 5 -3 5 -2 3 -6 2 -3 4 0 4 2 5 0 6 1 3 0 5 -3 6 -1 4 -3 5 -1 10 -1 9 -1 3 1 6 -2 6 0 2 1 4 0 6 -2 4 0 0 3 5 -2 0 1 -3 3 0 2 2 2 -1 5 -3 3 1 3 3 0 1 3 2 0 7 2 2 0 5 1 8 2 2 6 6 1 8 2 6 3 2 -2 3 -2 -1 -5 2 -2 4 -3 4 -1 7 1 2 3 2 0 2 1 6 1 1 1 8 0 5 2 6 1 2 1 5 -1 2 -2 5 -1 4 1 2 3 1 -2 5 2 4 0 3 -2 2 -1 -1 -1 2 -2 1 -5 1 -1 2 -5 3 -4 -1 -4 2 -3 -2 -2 2 -3 -4 1 -5 -1 -3 3 -9 1 -5 -3 -6 -1 -1 3 -4 0 -6 -3 -6 0 -3 -5 -4 -3 2 -5 -3 -3 6 -5 9 0 2 -4 11 0 7 -3 7 -2 9 0 10 4 8 2 7 -1 5 1 6 -3 1 -3 -1 -4 -3 -2 -4 0 -2 -2 -7 -5 -6 -2 -5 -3 4 -1 5 -5 -4 -2 9 -3 0 -1 -6 1 -4 0 -4 2 -5 1 -5 2 0 3 3 2 6 -1 -1 2 -7 1 -7 4 -3 -2 1 -2 -6 -2 1 -1 5 -2 -2 -1 -8 -2 -1 -2 -5 1 -2 3 -5 4 1 2 -3 1 -2 -1 -2 7 -2 3 -3 4 2 3 1 2 5 2 -1 1 -7 1 -2 2 -5 3 -2 -3 0 -1 -3 0 -3 -1 -7 2 4 3 -3 1 -3 0 -3 -3 -1 1 1 3 3 3 -2 1 3 3 3 2 0 3 -6 -2 2 3 -3 1 2 5 -4 0 -5 -3 -2 -4 -1 -4 -2 -3 -3 -3 0 -1 -1 -1 0 -1 -4 -2 0 -3 0 -4 1 -1 -1 -1 -1 -1 -2 -2 -2 -1 -5 -2 -4 -2 -5 -2 -5 -4 1 0 -2 -3 0 -1 -4 -1 -2 2 -1 -2 0 -2 1 0 -4 -1 -5 2 0 3 0 1 2 3 5 3 3 5 6 4 5 0 1 2 -2 1 5 2 5 1 5 3 0 1 -1 3 -3 -3 -5 -1 -2 4 4 2 -1 3 -2 0 -3 5 -3 0 0 -1 1 -3 2 -2 -3 -3 -1 -3 -3 -1 -1 -2 -4 -1 -2 -2 -5 -1 -4 -2 -5 -4 -4 -3 -2 -6 -3 -1 -4 -1 -3 0 -3 3 -3 0 -5 4 -11 -2 -8 2 -1 3 0 4 -5 3 -7 2 -1 2 -3 3 -3 4 3 4 -4 2 -1 4 -4 1 -4 4 -7 0 -6 0 -3 2 -3 3 -2 -1 -2 -2 -2 -3 -5 -1 -3 1 -3 0 -3 0 1 -4 0 -4 -3 0 -1 -2 0 -4 3 -2 0 -2 1 -4 0 -2 -1 -2 0 -2 0 -4 -2 -3 8 -4 7 1 7 0 6 1 5 0 9 0 3 -3 1 -12 -6 -6 -4 -3 -9 -2 0 -4 7 -1 10 1 -2 -6 5 2 14 -4 1 -5 5 -1 5 -1 3 -2 5 -8 8 -2 4 0 1 -1 5 -1 1 1 4 -2 -1 -2 0 -4 -3 -3 0 -6 1 -1 2 -2 5 0 2 -2 4 -1 0 3 -2 1 1 2 3 1 -1 2 -2 -1 -4 4 1 3 1 2 5 2 0 2 6 -1 3 -2 7 2 2 2 4 -1 9 -3 7 -2 6 1 0 1 6 0 1 -2 8 -2 -1 -5 0 -4 3 -4 5 -2 5 5 4 0 1 -5 1 -3 -2 1 -4 -2 0 -4 7 -1 7 -1 6 1 6 0 7 -3 -6 -3 -11 0 -10 2 -9 2 -3 -4 -6 -1 2 -6 -3 -5 3 -3 5 -4 13 -6 3 -1 0 -3 -8 -3 -10 2 -5 4 1 4 -9 4 -11 5 -5 8 4 4 6 3 -5 7 -6 1 -2 9 -4 6 -7 -1 -3 5 -6 0 -2 -5 -5 -7 -4 -8 -4 -3 -11 6 -8 2 -8 -3 -2 -6 -2 -14 6 -3 15 -5 11 -6 10 -8 14 -11 10 -4 15 -7 13 -3 9 1 9 -5 10 0 10 -1 18 4 -7 2 6 3 6 -2 9 4 16 1 21 7 5 2 0 4 -6 3 -10 2 -25 -5 -4 1 9 4 1 9 7 1 5 2 0 -3 -3 -3 3 -2 14 4 5 -1 -4 -5 13 -5 6 0 5 2 3 -4 -4 -3 2 -4 -4 -3 16 2 3 3 -7 1 0 3 5 2 8 -1 2 -4 12 -3 20 -5 4 1 -6 3 7 1 4 -2 11 0 9 -3 6 4 6 -4 -5 -3 2 -2 17 1 8 2 21 7 4 -3 -6 -3 0 -2 -7 0 2 -3 -3 -4 -1 -2 11 -5 4 -5 4 -2 15 2 1 3 -5 5 3 2 2 4 -1 7 6 4 -2 4 -11 8 6 1 2 -2 7 -2 1 -3 5 -2 -3 -4 2 -3 -6 -1 -1 -3 4 -6 -7 -4 10 -4 -1 -4 3 0 3 3 -3 5 6 1 -2 -4 9 -2 12 0 11 3 -5 -5 -1 -6 10 -1 14 0 12 -1 -5 -3 7 -3 6 0 11 -3 16 -1 1 -2 15 0 5 1 13 -3 10 0 2 -2 5 -3 14 -2 9 2 -7 1Z","M1303 277l3 4 3 0 2 2 -5 0 -1 5 -1 2 -2 1 0 3 2 4 5 1 4 3 8 1 9 -1 1 -2 -1 -4 1 -6 -5 -2 2 -3 -4 -1 1 -5 5 2 5 -2 -4 -3 -1 -4 -5 2 -1 4 -1 -4 -1 -1 2 -2 -1 -2 -7 -2 -2 -5 -4 -2 0 -2 6 1 0 -4 5 -1 5 1 1 -6 -1 -4 -6 1 -5 -2 -6 3 -6 1 -2 3 -6 1 -5 6 5 6 -1 3 6 7Z","M490 71l-2 0 -11 0 -2 -2 12 0 4 1Z","M397 70l-10 2 -9 -2 5 -2 8 -1 8 1Z","M1165 69l-13 2 -10 -1 4 -1 -4 -2 12 -1 2 2Z","M400 65l-7 1 -9 0 0 -1 6 -2 3 1Z","M479 68l-9 1 -4 -1 -3 -2 0 -3 7 1 4 0 6 2Z","M455 66l2 3 -9 -1 -10 -2 -12 0 5 -2 -7 -1 0 -2 11 1 15 2Z","M1622 67l-32 2 10 -8 5 0 4 0 14 3Z","M1128 59l19 4 -15 2 -3 4 -5 1 -3 5 -6 0 -13 -3 5 -2 -8 -2 -11 -5 -5 -4 16 -2 3 2 8 0 2 -2 9 0Z","M1169 55l11 2 -9 3 -16 0 -17 -1 -1 -1 -8 0 -6 -3 17 -2 9 2 5 -2Z","M1315 54l-8 1 -5 0 -1 1 -6 1 -6 -2 3 -1 -13 0 11 -2 9 0 1 2 3 -1 6 -1 8 1Z","M1593 63l-13 1 -16 -2 -9 -2 -5 -4 -7 -1 14 -4 13 -1 11 3 13 5Z","M529 59l7 2 -8 1 -11 5 -10 0 -11 -1 -6 -2 0 -2 4 -2 -10 0 -7 -1 -3 -3 4 -3 4 -1 6 -1 -3 -1 13 0 8 3 9 1 9 1Z","M634 39l16 1 12 0 10 2 0 1 -14 3 -14 1 -5 1 12 0 -13 4 -9 1 -10 5 -12 1 -3 1 -18 1 8 0 -4 1 5 3 -5 2 -9 2 -3 2 -8 2 1 1 10 0 0 1 -15 4 -15 -2 -17 1 -8 -1 -11 0 -1 -3 11 -1 -3 -4 3 -1 16 3 -8 -4 -9 -1 4 -2 10 -1 2 -2 -8 -3 -3 -3 16 1 4 0 9 -2 -12 0 -20 0 -10 -2 -5 -2 -7 -2 -1 -2 8 -1 7 0 11 -1 9 -2 7 0 6 2 4 -3 8 -1 10 -1 17 0 3 0 17 -1 12 1Z","M870 37l35 4 -10 3 -22 0 -30 0 2 1 21 0 17 2 11 -2 4 2 -6 3 15 -2 27 -2 17 1 4 3 -24 4 -3 1 -18 1 13 0 -7 4 -4 4 0 6 7 4 -9 0 -9 2 10 3 2 5 -7 0 8 5 -13 1 7 2 -2 2 -8 1 -8 0 7 4 0 2 -11 -2 -3 2 8 1 7 3 2 5 -10 1 -4 -2 -7 -3 2 3 -7 3 15 1 8 0 -15 5 -16 4 -16 2 -7 0 -6 3 -8 6 -12 4 -4 0 -7 1 -8 2 -5 3 0 4 -3 4 -10 4 3 5 -3 5 -3 5 -8 0 -8 -4 -12 0 -5 -3 -4 -6 -10 -7 -3 -4 0 -5 -8 -5 2 -4 -4 -2 6 -7 8 -2 2 -2 2 -5 -7 2 -3 1 -5 1 -7 -2 0 -4 2 -3 5 0 12 2 -10 -4 -5 -2 -6 1 -5 -2 7 -5 -4 -2 -4 -4 -7 -6 -7 -2 0 -3 -16 -3 -12 0 -15 0 -14 0 -6 -2 -10 -3 15 -2 11 0 -24 -2 -13 -2 1 -2 21 -3 21 -3 2 -2 -15 -2 5 -2 20 -4 8 -1 -2 -2 13 -2 18 -1 17 0 6 2 15 -3 14 2 8 1 12 1 -14 -3 1 -2 19 -3 20 0 7 -2 20 -1Z"].join("");var m_={accent:"#7be8cc",accentDeep:"#1ea889",neutralLight:"#e4e4e7",shellGlass:"#d4d4d8",neckGlass:"#a1a1aa",ambientDust:"#a1a1aa",castGlowNeutral:"#d4d4d8",warm:"#f2b974",amberTrack:"#f6c478",lightAmberParticle:"#d97706",danger:"#ff7c7c",obsidian:"#121a1e",glass:"#18181b",mutedGlass:"#121215",pureWhite:"#ffffff"},g_={accent:"#0d9488",accentDeep:"#0f766e",neutralLight:"#ffffff",shellGlass:"#71717a",neckGlass:"#a1a1aa",ambientDust:"#71717a",castGlowNeutral:"#a1a1aa",warm:"#c25e00",amberTrack:"#b45309",lightAmberParticle:"#c25e00",danger:"#c4143b",obsidian:"#102027",glass:"#fafafa",mutedGlass:"#e4e4e7",pureWhite:"#ffffff"},__=0,x_=16777215;function zn(e,t){let n=e.getHex(),i=n>>16&255,s=n>>8&255,r=n&255;return`rgba(${i}, ${s}, ${r}, ${t})`}function tc(e){let t=e?g_:m_,n=getComputedStyle(document.documentElement),i=(s,r)=>{let a=n.getPropertyValue(s).trim();try{return new Ve(a||r)}catch{return new Ve(r)}};return{isLight:e,accent:new Ve(t.accent),allow:i("--portal-allow",t.accent),accentDeep:new Ve(t.accentDeep),neutralLight:new Ve(t.neutralLight),shellGlass:new Ve(t.shellGlass),neckGlass:new Ve(t.neckGlass),ambientDust:new Ve(t.ambientDust),castGlowNeutral:new Ve(t.castGlowNeutral),warm:e?new Ve(t.warm):i("--warm",t.warm),amberTrack:new Ve(t.amberTrack),lightAmberParticle:new Ve(t.lightAmberParticle),danger:i("--danger",t.danger),obsidian:new Ve(t.obsidian),glass:new Ve(t.glass),mutedGlass:new Ve(t.mutedGlass),pureWhite:new Ve(t.pureWhite),clearHex:__,neutralLightHex:x_}}function $u(e){if(e.isLight)return{landFill:"rgba(63, 63, 70, 0.23)",landEdge:"rgba(82, 82, 91, 0.2)"};return{landFill:"rgba(228, 228, 231, 0.2)",landEdge:"rgba(212, 212, 216, 0.2)"}}function Ku(e,t,n){let i=e.isLight,s=n?i?"rgba(255, 255, 255, 0.96)":"rgba(20, 20, 23, 0.9)":i?"rgba(244, 244, 245, 0.88)":"rgba(16, 16, 19, 0.78)",r=n?i?"rgba(255, 255, 255, 0.78)":"rgba(255, 255, 255, 0.08)":i?"rgba(255, 255, 255, 0.36)":"rgba(255, 255, 255, 0.03)",a=n?i?"rgba(244, 244, 245, 0.16)":"rgba(255, 255, 255, 0.02)":null,o=n?i?"rgba(228, 228, 231, 0.24)":"rgba(255, 255, 255, 0.03)":i?"rgba(212, 212, 216, 0.14)":"rgba(113, 113, 122, 0.03)",l=n?i?["rgba(113, 113, 122, 0.34)","rgba(113, 113, 122, 0.28)","rgba(113, 113, 122, 0.22)"]:["rgba(161, 161, 170, 0.34)","rgba(161, 161, 170, 0.28)","rgba(161, 161, 170, 0.22)"]:i?["rgba(113, 113, 122, 0.2)","rgba(113, 113, 122, 0.16)","rgba(113, 113, 122, 0.12)"]:["rgba(161, 161, 170, 0.2)","rgba(161, 161, 170, 0.16)","rgba(161, 161, 170, 0.12)"],c=n?i?"rgba(9, 9, 11, 0.1)":"rgba(255, 255, 255, 0.1)":i?"rgba(9, 9, 11, 0.05)":"rgba(255, 255, 255, 0.05)",h=n?i?"rgba(255, 255, 255, 0.9)":"rgba(255, 255, 255, 0.22)":i?"rgba(255, 255, 255, 0.4)":"rgba(255, 255, 255, 0.08)",d=n?i?"#09090b":"#fafafa":i?"rgba(63, 63, 70, 0.78)":"rgba(212, 212, 216, 0.76)",u=n?i?zn(t,1):"#fafafa":i?"rgba(82, 82, 91, 0.55)":"rgba(161, 161, 170, 0.55)";return{surfaceFill:s,sheenStart:r,sheenMid:a,sheenEnd:o,windowDots:l,sepZero:"rgba(255, 255, 255, 0)",sepPeak:c,rightGlowStart:zn(t,i?0.12:0.18),rightGlowEnd:zn(t,0),topHighlightZero:"rgba(255, 255, 255, 0)",topHighlightPeak:h,emojiShadow:"rgba(9, 9, 11, 0.18)",emojiFill:i?"#09090b":"#fafafa",domainFill:d,pillBg:zn(t,n?i?0.16:0.24:0.1),pillBorder:zn(t,n?i?0.64:0.72:0.28),pillIconStroke:u,dotGlowStart:zn(t,i?0.48:0.68),dotGlowEnd:zn(t,0),dotCore:zn(t,1),dotSpecular:"rgba(255, 255, 255, 0.78)",inactiveDot:i?"rgba(113, 113, 122, 0.42)":"rgba(161, 161, 170, 0.34)",accentLineZero:zn(t,0),accentLineStart:zn(t,i?0.36:0.42),accentLinePeak:zn(t,i?0.46:0.52),inactiveLineZero:"rgba(161, 161, 170, 0)",inactiveLinePeak:i?"rgba(113, 113, 122, 0.14)":"rgba(161, 161, 170, 0.12)",borderStroke:n?i?"rgba(9, 9, 11, 0.1)":"rgba(255, 255, 255, 0.1)":i?"rgba(9, 9, 11, 0.06)":"rgba(255, 255, 255, 0.06)"}}var vt=new C(-0.58,0,0),v_=new C(vt.x,vt.y-0.94,vt.z),y_=new C(vt.x-0.66,vt.y-1.04,vt.z),nc=new C(vt.x,vt.y+0.92,vt.z),Qu=new C(vt.x+0.55,vt.y-1.34,vt.z),Gn={read:new C(-2.46,0.9,0.34),approve:new C(-2.6,0,0.46),block:new C(-2.42,-0.9,0.28)},Fs=new C(1.42,0,0),ic=1.42,wr={read:new C(1.42,0.62,0.04),approve:new C(1.44,0,-0.02),block:new C(1.42,-0.62,0.04)},S_={read:{emoji:"\uD83C\uDF10",domain:"example.com"},approve:{emoji:"\uD83D\uDCB3",domain:"wallet.com"},block:{emoji:"✉️",domain:"mail.com"}},M_=[new C(-2.92,0,0.46),new C(-2.78,1,0.34),new C(-2.74,-1,0.28),new C(-2.74,0,-0.35),new C(-0.58,1.54,0),new C(-0.58,-1.24,0),new C(1.42,1.5,0),new C(1.42,-1.5,0),new C(1.42,0,1.48),new C(1.42,0,-1.48),new C(2.9,0,0),new C(2.46,1.05,0),new C(2.46,-1.05,0),new C(1.42,1.05,1.05),new C(1.42,-1.05,1.05),new C(1.42,1.05,-1.05),new C(1.42,-1.05,-1.05),new C(2.28,0.85,0.85),new C(2.28,-0.85,0.85),new C(2.28,0.85,-0.85),new C(2.28,-0.85,-0.85)],b_=[[[4,6.8],[12.2,6.8],[20.1,12.4],[20.1,27.2],[15.6,23.6],[15.6,15]],[[15.6,33.2],[22.68,33.2],[24.17,37.2],[20.1,37.2],[20.1,51.6],[12.2,57.2],[4,57.2],[15.6,49]],[[48.4,30.8],[41.32,30.8],[39.83,26.8],[43.9,26.8],[43.9,12.4],[51.8,6.8],[60,6.8],[48.4,15]],[[60,57.2],[51.8,57.2],[43.9,51.6],[43.9,36.8],[48.4,40.4],[48.4,49]]],w_=[[[10.35,13.4],[13.8,15.85],[13.8,30.8],[10.35,27.35]],[[15.6,23.2],[20.1,26.8],[24.17,26.8],[22.68,30.8],[15.6,30.8]],[[53.65,50.6],[50.2,48.15],[50.2,33.2],[53.65,36.65]],[[48.4,40.8],[43.9,37.2],[39.83,37.2],[41.32,33.2],[48.4,33.2]]];function on(e){let t=Math.sin(e*127.1+311.7)*43758.5453;return t-Math.floor(t)}function ju(e,t=0.025){let n=new Ls;return e.forEach(([i,s],r)=>{let a=(i-32)*t,o=-(s-32)*t;if(r===0)n.moveTo(a,o);else n.lineTo(a,o)}),n.closePath(),n}function T_(e,t,n){let i=new Ls,s=e*0.5,r=t*0.5,a=Math.min(n,s,r);return i.moveTo(-s+a,-r),i.lineTo(s-a,-r),i.quadraticCurveTo(s,-r,s,-r+a),i.lineTo(s,r-a),i.quadraticCurveTo(s,r,s-a,r),i.lineTo(-s+a,r),i.quadraticCurveTo(-s,r,-s,r-a),i.lineTo(-s,-r+a),i.quadraticCurveTo(-s,-r,-s+a,-r),i}function ed(e,t,n,i,s,r){let a=Math.min(r,i*0.5,s*0.5);e.beginPath(),e.moveTo(t+a,n),e.lineTo(t+i-a,n),e.quadraticCurveTo(t+i,n,t+i,n+a),e.lineTo(t+i,n+s-a),e.quadraticCurveTo(t+i,n+s,t+i-a,n+s),e.lineTo(t+a,n+s),e.quadraticCurveTo(t,n+s,t,n+s-a),e.lineTo(t,n+a),e.quadraticCurveTo(t,n,t+a,n),e.closePath()}function td(e,t){let{landFill:n,landEdge:i}=$u(t),s=new Path2D(Ju);e.clearRect(0,0,e.canvas.width,e.canvas.height),e.save(),e.fillStyle=n,e.fill(s,"evenodd"),e.strokeStyle=i,e.lineJoin="round",e.lineWidth=1.5,e.stroke(s),e.clip(s,"evenodd");for(let r of[6,14,26])e.globalAlpha=2/r,e.lineWidth=r,e.stroke(s);e.restore()}function E_(e,t,n,i,s){let r=e.canvas.width,a=e.canvas.height,o=n.isLight,l=S_[t],c=n.allow;if(t==="approve")if(i==="approved")c=n.allow;else if(i==="denied")c=n.danger;else c=n.warm;else if(t==="block")c=n.danger;let h=Ku(n,c,s);e.clearRect(0,0,r,a),e.save(),ed(e,2,2,r-4,a-4,30),e.clip(),e.fillStyle=h.surfaceFill,e.fillRect(0,0,r,a);let d=e.createLinearGradient(0,0,r,a);if(d.addColorStop(0,h.sheenStart),h.sheenMid)d.addColorStop(0.55,h.sheenMid);d.addColorStop(1,h.sheenEnd),e.fillStyle=d,e.fillRect(0,0,r,a);let u=26;for(let m=0;m<3;m+=1)e.fillStyle=h.windowDots[m],e.beginPath(),e.arc(30+m*16,u,3.8,0,Math.PI*2),e.fill();let f=104;if(s){let m=e.createRadialGradient(r-48,f,4,r-48,f,150);m.addColorStop(0,h.rightGlowStart),m.addColorStop(1,h.rightGlowEnd),e.fillStyle=m,e.fillRect(0,0,r,a)}let _='38px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif',S='700 40px "Inter", "Segoe UI", system-ui, -apple-system, sans-serif';if(e.textAlign="left",e.textBaseline="middle",e.save(),e.font=_,!s)e.globalAlpha=0.68,e.filter="grayscale(72%)";else if(o)e.shadowColor=h.emojiShadow,e.shadowBlur=2.5;e.fillStyle=h.emojiFill,e.fillText(l.emoji,32,f+1),e.restore(),e.font=S,e.fillStyle=h.domainFill;let p=t==="approve"&&i!=="pending"?r-198:r-166;if(e.fillText(l.domain,88,f+1,p),t==="approve"&&(i==="approved"||i==="denied")){let w=r-28-60,y=f-22,E=w+30;if(ed(e,w,y,60,44,22),e.fillStyle=h.pillBg,e.fill(),e.strokeStyle=h.pillIconStroke,e.lineWidth=3.5,e.lineCap="round",e.lineJoin="round",i==="approved")e.beginPath(),e.moveTo(E-8.5,f+0.5),e.lineTo(E-2,f+7),e.lineTo(E+9,f-6.5),e.stroke();else e.beginPath(),e.moveTo(E-7,f-7),e.lineTo(E+7,f+7),e.moveTo(E+7,f-7),e.lineTo(E-7,f+7),e.stroke()}else{let m=r-42;if(s){let b=e.createRadialGradient(m,f,2,m,f,26);b.addColorStop(0,h.dotGlowStart),b.addColorStop(1,h.dotGlowEnd),e.fillStyle=b,e.beginPath(),e.arc(m,f,26,0,Math.PI*2),e.fill(),e.fillStyle=h.dotCore,e.beginPath(),e.arc(m,f,8.2,0,Math.PI*2),e.fill(),e.fillStyle=h.dotSpecular,e.beginPath(),e.arc(m-2.2,f-2.2,2.2,0,Math.PI*2),e.fill()}else e.fillStyle=h.inactiveDot,e.beginPath(),e.arc(m,f,6.8,0,Math.PI*2),e.fill()}e.restore()}var sc=`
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
`,A_=`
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
`,nd=`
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
`,R_=`
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`,C_=`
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
`,P_=`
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
`,I_=`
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
`,L_=`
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
`,N_=`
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
`,kn=Math.PI*2,ns=4,id=[{amp:0.038,freq:1.2,rate:2.6,phase:0,spread:0.012,speed:0.4,fanY:0,fanZ:0},{amp:0.157,freq:1.6,rate:3.4,phase:0,spread:0.026,speed:0.31,fanY:0.1,fanZ:0.07},{amp:0.126,freq:2.1,rate:-3,phase:2.09,spread:0.022,speed:0.34,fanY:-0.11,fanZ:-0.05},{amp:0.096,freq:2.7,rate:4.1,phase:4.19,spread:0.02,speed:0.28,fanY:0,fanZ:0.12}],D_=[[0,208],[1,160],[2,160],[3,160],[ns,26],[ns,26]],U_=`
  varying float vLocalZ;
  void main() {
    vLocalZ = dot(position, vec3(modelViewMatrix[0].z, modelViewMatrix[1].z, modelViewMatrix[2].z));
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`,F_=`
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uRearOpacity;
  varying float vLocalZ;
  void main() {
    float frontMix = smoothstep(-0.13, 0.13, vLocalZ);
    float alpha = mix(uRearOpacity, 1.0, frontMix) * uOpacity;
    gl_FragColor = vec4(uColor, clamp(alpha, 0.0, 0.98));
  }
`,O_=`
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
`,B_=`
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
`;function _y(e){let{container:t,onProject:n,onInteract:i,onSelectSession:s}=e,r=document.documentElement.dataset.theme==="light",a=tc(r),o=new fa,l=new _n(36,1.6,0.1,40);l.position.set(0,0.12,8.2);function c(){return t.dataset.webgl="off",{setState:()=>{},setScrollProgress:()=>{},setTheme:()=>{},triggerApproveBurst:()=>{},resize:()=>{},destroy:()=>{delete t.dataset.webgl}}}let h;try{h=new ec({antialias:!0,alpha:!0,premultipliedAlpha:!0,preserveDrawingBuffer:!0,powerPreference:"high-performance"}),delete t.dataset.webgl}catch{return c()}h.setPixelRatio(Math.min(window.devicePixelRatio||1,2)),h.setClearColor(a.clearHex,0),h.domElement.className="winged-portal-canvas",h.domElement.setAttribute("aria-hidden","true"),t.prepend(h.domElement);let d=new Ca(a.neutralLightHex,r?1.24:0.84),u=new xr(a.neutralLight,r?1.25:1.75);u.position.set(-3.2,4.4,5.2);let f=new xr(a.neutralLightHex,r?0.76:1.32);f.position.set(4.5,-2,3.6);let _=new _r(a.neutralLightHex,r?0.45:0.95,3.8,1.8);_.position.copy(vt),o.add(d,u,f,_);let S=new Jt;o.add(S);let p=new Jt;p.position.copy(vt),p.rotation.y=0.44,S.add(p);let m=new Ds({color:a.accent,metalness:0.48,roughness:0.24,clearcoat:0.85,clearcoatRoughness:0.16,emissive:a.accentDeep,emissiveIntensity:r?0.16:0.34}),b=new Ds({color:a.obsidian,emissive:a.obsidian,emissiveIntensity:0,metalness:0.65,roughness:0.3,clearcoat:0.6,clearcoatRoughness:0.22}),w={depth:0.088,bevelEnabled:!0,bevelThickness:0.015,bevelSize:0.01,bevelSegments:3},y=new Jt;for(let q of b_){let he=new $i(ju(q),w);he.translate(0,0,-0.044),y.add(new Nt(he,m))}for(let q of w_){let he=new $i(ju(q),{...w,depth:0.074,bevelThickness:0.012,bevelSize:0.008});he.translate(0,0,-0.037),y.add(new Nt(he,b))}p.add(y);let E=new Jt;p.add(E);let R={uColor:{value:a.allow.clone()},uPower:{value:2.35},uOpacity:{value:r?0.54:0.74},uSheenOpacity:{value:r?0.16:0.24}},g=new an({vertexShader:sc,fragmentShader:nd,uniforms:R,transparent:!0,depthWrite:!1,side:pn}),M=0.232,I=new Nt(new fi(M,40,32),g);E.add(I);let O={uColor:{value:a.allow.clone()},uPower:{value:1.75},uOpacity:{value:r?0.44:0.62},uTime:{value:0},uLight:{value:Number(r)},uCoreFill:{value:r?0.1:0.2}},N=new an({vertexShader:sc,fragmentShader:A_,uniforms:O,transparent:!0,depthWrite:!1,side:pn}),G=new Nt(new fi(0.21,32,24),N);E.add(G);let j={uColor:{value:a.neckGlass.clone()},uOpacity:{value:r?0.22:0.28}},A=new an({vertexShader:O_,fragmentShader:B_,uniforms:j,transparent:!0,depthWrite:!1,side:pn}),X=new Nt(new dr(0.28,0.42,0.72,36,1,!0),A);X.rotation.z=Math.PI*0.5,X.position.set(Je.lerp(vt.x+0.12,Fs.x-ic+0.16,0.5),0,0),X.renderOrder=2,S.add(X);let Y=M+0.004,z=-0.72,le=0.41;function W(q,he=new C){return he.set(Math.cos(q),Math.sin(q),0).multiplyScalar(Y).applyQuaternion(Z.quaternion).add(vt)}let Z=new Jt;Z.position.copy(vt),Z.rotation.set(z,le,0),Z.visible=!1,S.add(Z);let se={uColor:{value:a.amberTrack.clone()},uOpacity:{value:0},uRearOpacity:{value:0.34}},Re=new an({vertexShader:U_,fragmentShader:F_,uniforms:se,transparent:!0,depthWrite:!1}),J=new Nt(new Ns(Y,0.0045,14,96),Re);J.renderOrder=3,Z.add(J);let ie=new Jt;ie.visible=!1,S.add(ie);let Pe=new Ai({color:a.amberTrack,transparent:!0,opacity:0,depthWrite:!1}),De=0.44,Ue=0.73;function be(q,he,Ce,Ne){let Ge=q*Math.PI*0.89,qe=q*he-Ge,ke=Y*qe/(Ue-De);function ct(Wn,hn){let yn=new C(-Math.sin(Wn),Math.cos(Wn),0).applyQuaternion(Z.quaternion);return W(Wn).addScaledVector(yn,ke*hn/3)}let It=Gn.approve,_t=new Is(It,It.clone().add(new C(0.83,0,-0.12)),ct(Ge,-De),W(Ge)),Wt=new Is(W(Ge+qe),ct(Ge+qe,1-Ue),Ce,Ne);return{start:Ge,sweep:qe,entry:_t,exit:Wt}}let ft=be(1,kn+1.1,nc.clone().add(new C(0,-0.34,0)),nc),at=ft.exit,Xe=new Nt(new pr(at,28,0.0056,8,!1),Pe);Xe.renderOrder=3;let ut=be(-1,kn+1.04,new C,Qu.clone());ie.add(Xe);let ee=new Jt;ee.position.set(vt.x-M,vt.y,vt.z+0.06),ee.rotation.y=0.58,ee.visible=!1,S.add(ee);let ce=new Ns(0.28,0.013,10,56),pe=[0,0.5].map((q)=>{let he=new mr({color:a.danger,emissive:a.danger,emissiveIntensity:r?0.72:1.2,metalness:0.25,roughness:0.2,transparent:!0,opacity:0,depthWrite:!1}),Ce=new Nt(ce,he);return ee.add(Ce),{mesh:Ce,mat:he,phaseOffset:q}}),Te=new Jt;S.add(Te);let Ee=new Jt;Ee.position.copy(Fs),Te.add(Ee);let ze=document.createElement("canvas");ze.width=2048,ze.height=1024;let Fe=ze.getContext("2d");if(Fe)td(Fe,a);let $e=new ur(ze);$e.colorSpace=ar,$e.anisotropy=Math.min(8,h.capabilities.getMaxAnisotropy()),$e.needsUpdate=!0;let rt=new Jt;rt.rotation.set(0.14,-2.05,0.12),Ee.add(rt);let xt=new Ai({map:$e,transparent:!0,opacity:r?0.2:0.22,depthWrite:!1,side:fn,toneMapped:!1}),D=new fi(ic-0.075,64,48),Gt=new Nt(D,xt);Gt.renderOrder=0;let nt=new Ai({map:$e,transparent:!0,opacity:r?0.34:0.36,depthWrite:!1,side:Mi,toneMapped:!1}),Dt=new Nt(D,nt);Dt.renderOrder=1,rt.add(Gt,Dt);let xe={uColor:{value:a.shellGlass.clone()},uPower:{value:3.25},uOpacity:{value:r?0.2:0.26},uSheenOpacity:{value:r?0.06:0.095}},St=new an({vertexShader:sc,fragmentShader:nd,uniforms:xe,transparent:!0,depthWrite:!1,side:pn}),We=new Nt(new fi(ic,48,36),St);We.scale.set(1,1,1),We.renderOrder=4,Ee.add(We);let Ze=new _r(a.castGlowNeutral,r?0.32:0.62,3.4,1.8);Ze.position.set(Fs.x+0.96,wr.read.y*0.72,0.08),Te.add(Ze);let Pt=new Jt;Pt.position.copy(Fs),Te.add(Pt);let T={uColor:{value:a.castGlowNeutral.clone()},uIntensity:{value:r?0.04:0.09}},x=new an({vertexShader:R_,fragmentShader:C_,uniforms:T,transparent:!0,depthWrite:!1,side:pn,blending:r?An:$n}),U=new Nt(new fi(1.38,28,22,Math.PI-0.62,1.24,Math.PI*0.5-0.56,1.12),x);U.renderOrder=1,Pt.add(U);let ne=wr.read.y*0.72,te=wr.read.z*0.35,ae=0,ue=0,k={},K=[],ge=new $i(T_(1.24,0.46,0.08),{depth:0.024,bevelEnabled:!0,bevelThickness:0.008,bevelSize:0.007,bevelSegments:2});ge.translate(0,0,-0.012);let P=new Ki(1.2,0.44),Q=Math.min(8,h.capabilities.getMaxAnisotropy()),V=a.mutedGlass.clone();for(let q of["read","approve","block"]){let he=new Jt;he.position.copy(wr[q]),he.rotation.y=-0.22;let Ce=q==="read",Ne=new Ds({color:Ce?a.glass.clone():V.clone(),emissive:a.castGlowNeutral.clone(),emissiveIntensity:Ce?r?0.03:0.07:0,metalness:0.06,roughness:0.24,clearcoat:r?0.35:0.65,clearcoatRoughness:0.18,transparent:!0,opacity:Ce?r?0.74:0.56:r?0.2:0.14}),Ge=Array.from({length:q==="approve"?4:2},()=>{let _t=document.createElement("canvas");_t.width=512,_t.height=188;let Wt=new ur(_t);return Wt.colorSpace=ar,Wt.anisotropy=Q,Wt}),qe=new C,ke=new Ai({map:Ge[0],transparent:!0,opacity:Ce?1:0.56,depthWrite:!1,toneMapped:!1});ke.onBeforeCompile=(_t)=>{_t.uniforms.uWeights={value:qe},_t.uniforms.uActive={value:Ge[1]},_t.uniforms.uApproved={value:Ge[2]??Ge[1]},_t.uniforms.uDenied={value:Ge[3]??Ge[1]},_t.fragmentShader=`
        uniform vec3 uWeights;
        uniform sampler2D uActive, uApproved, uDenied;
      `+_t.fragmentShader.replace("#include <map_fragment>",`
        diffuseColor *= texture2D(map, vMapUv) * (1.0 - dot(uWeights, vec3(1.0)))
          + texture2D(uActive, vMapUv) * uWeights.x
          + texture2D(uApproved, vMapUv) * uWeights.y
          + texture2D(uDenied, vMapUv) * uWeights.z;
      `)};let ct=new Nt(ge,Ne);ct.userData.sessionKey=q,ct.renderOrder=2,K.push(ct);let It=new Nt(P,ke);It.position.z=0.022,It.renderOrder=3,he.add(ct,It),Te.add(he),k[q]={group:he,glassMat:Ne,faceMat:ke,faces:Ge,weights:qe,hoverMix:0,basePos:wr[q].clone(),activeMix:Ce?1:0}}function oe(){for(let q of["read","approve","block"])k[q].faces.forEach((he,Ce)=>{let Ne=he.image.getContext("2d");if(Ne)E_(Ne,q,a,Ce===2?"approved":Ce===3?"denied":"pending",Ce>0);he.needsUpdate=!0})}oe();let re=150,me=new Float32Array(re*3),Be=new Float32Array(re*3),Oe=new Float32Array(re),Me=new Float32Array(re),He=new Float32Array(re);for(let q=0;q<re;q+=1){let he=on(q*3+1)*Math.PI*2,Ce=Math.acos(2*on(q*3+2)-1),Ne=0.4+on(q*3+3)*0.88,Ge=Fs.x+Math.sin(Ce)*Math.cos(he)*Ne,qe=Math.cos(Ce)*Ne,ke=Math.sin(Ce)*Math.sin(he)*Ne;me[q*3]=Ge,me[q*3+1]=qe,me[q*3+2]=ke,Be[q*3]=Ge,Be[q*3+1]=qe,Be[q*3+2]=ke,Oe[q]=0.5+on(q*5+7)*0.75,Me[q]=(r?0.07:0.14)+on(q*7+2)*(r?0.12:0.24),He[q]=on(q*11+4)*Math.PI*2}let Qe=new rn;Qe.setAttribute("position",new sn(Be,3)),Qe.setAttribute("aSize",new sn(Oe,1)),Qe.setAttribute("aAlpha",new sn(Me,1));let ve={uColor:{value:a.ambientDust.clone()},uPixelRatio:{value:h.getPixelRatio()},uBaseScale:{value:11.2},uSharpness:{value:r?0.3:0.2},uCoreGlow:{value:r?0.12:0.24}},Mt=new an({vertexShader:P_,fragmentShader:I_,uniforms:ve,transparent:!0,depthWrite:!1,blending:r?An:$n});S.add(new Cs(Qe,Mt));let kt=[Gn.read,Gn.approve],jt=[];for(let[q,he]of D_){let Ce=q===ns?jt.filter((Ne)=>Ne.strand===ns).length/he:0;for(let Ne=0;Ne<he;Ne+=1){let Ge=jt.length,qe=q===ns,ke=!qe&&Ne%11===5,ct=!ke&&(qe||Ne%3===1),It=id[q];jt.push({t:(Ne+on(Ge*13+1)*0.8)/he,speed:(It?It.speed:0.16)*(0.94+on(Ge*7+4)*0.12),phase:on(Ge*17+3)*kn,strand:q,wisp:Math.floor(Ce),jitY:(on(Ge*19+2)-0.5)*2,jitZ:(on(Ge*23+5)-0.5)*2,packet:ke,spark:ct,baseSize:ke?2.6+on(Ge*37+8)*0.7:ct?0.72+on(Ge*37+8)*0.46:1.28+on(Ge*37+8)*0.76,deflectAngle:0.04+on(Ge*41+3)*(ct?1.02:0.79),deflectPower:1.35+on(Ge*29+7)*0.91,deflectZ:(on(Ge*31+11)-0.5)*0.85})}}let pi=jt.length,Oa=Float32Array.from(jt,(q)=>q.phase),Tr=Float32Array.from(jt,(q)=>q.strand===ns?1:0),Hn={uNeutral:{value:a.ambientDust.clone()},uPixelRatio:{value:h.getPixelRatio()},uBaseScale:{value:11.2},uTime:{value:0},uSharpness:{value:r?0.34:0.22},uCoreGlow:{value:r?0.06:0.38}};function Mn(q,he="pending"){let Ce=he==="denied"?"block":he==="approved"?"approved":q,Ne=new rn,Ge=new sn(new Float32Array(pi*3),3),qe=new sn(new Float32Array(pi),1),ke=new sn(new Float32Array(pi),1);Ne.setAttribute("position",Ge),Ne.setAttribute("aSize",qe),Ne.setAttribute("aAlpha",ke),Ne.setAttribute("aPhase",new sn(Oa,1)),Ne.setAttribute("aNeutral",new sn(Tr,1));let ct=a.allow.clone(),It=new an({vertexShader:L_,fragmentShader:N_,uniforms:{...Hn,uColor:{value:ct}},transparent:!0,depthWrite:!1,blending:r?An:$n}),_t=new Cs(Ne,It);_t.frustumCulled=!1,S.add(_t);let Wt=Number(q==="read");return{key:q,decision:he,behavior:Ce,points:_t,color:ct,positions:Ge,sizes:qe,alphas:ke,weight:Wt,start:Wt}}let mi=Mn("approve"),Ci=Mn("approve","approved"),Pi=Mn("approve","denied"),gi=Mn("block"),Os=Mn("read"),Ii=[Os,mi,Ci,Pi,gi],xn={x:0,y:0,z:0,alpha:1,size:1},is=0,Li=0,Bs=vt.x-M;function zs(q,he,Ce,Ne,Ge){let qe=0.82+0.28*Math.sin(Ge*0.7+q.strand*1.9),ke=kn*he.freq*Ce-Ge*he.rate+he.phase;is=he.amp*qe*Ne*Math.sin(ke)+0.052*Ne*Math.sin(kn*0.8*Ce-Ge*1.3)+q.jitY*he.spread*Ne,Li=he.amp*0.85*qe*Ne*Math.cos(ke)+q.jitZ*he.spread*Ne}function Ba(q,he,Ce){let Ne=xn,Ge=q.t,qe=Ge*0.5,ke=Math.sin(Math.PI*Ge),ct=kn*1.8*Ge-he*2.2+q.phase,It=0.5+0.5*Math.sin(he*0.8+q.wisp*2.4+Ge*3);Ne.x=Je.lerp(Ce.x,vt.x-0.18,qe),Ne.y=Je.lerp(Ce.y,vt.y,qe)+0.05*ke*Math.sin(ct),Ne.z=Je.lerp(Ce.z,vt.z,qe)+0.04*ke*Math.cos(ct),Ne.alpha=0.55*ke*(0.35+0.65*It),Ne.size=0.9+0.3*It}function za(q,he,Ce,Ne,Ge,qe){let ke=xn,ct=id[q.strand],It=q.t,_t=It+0.05*Math.sin(Math.PI*It)*Math.sin(kn*2*It-he*1.1+q.strand*0.7),Wt=0.5+0.5*Math.sin(kn*1.5*It-he*2.8+q.strand*0.9),Wn=0.72+0.28*Math.sin(he*0.9+q.strand*1.7),hn=1,yn=1;if(Ce==="read"||Ce==="approved")if(_t<0.42){let tt=_t/0.42,yt=tt*tt*(3-2*tt);zs(q,ct,tt,Math.sin(Math.PI*tt)**2,he),ke.x=Je.lerp(Ne.x,vt.x,tt),ke.y=Je.lerp(Ne.y,vt.y,yt)+is,ke.z=Je.lerp(Ne.z,vt.z,yt)+Li,hn=Je.smoothstep(tt,0,0.1),yn=1-0.22*Je.smoothstep(tt,0.6,1)}else{let tt=(_t-0.42)/0.58,yt=Je.smoothstep(tt,0,0.22),Nn=yt*(1-Je.smoothstep(tt,0.6,1)),Sn=Math.sin(Math.PI*tt)*yt,Xn=Math.sin(kn*1.6*tt-he*ct.rate*0.8+ct.phase)*0.052*Sn;ke.x=Je.lerp(vt.x,Ge.x,tt),ke.y=Je.lerp(vt.y,Ge.y,Je.smoothstep(tt,0.16,1))+ct.fanY*Nn+ct.fanY*0.35*Sn+Xn,ke.z=Je.lerp(vt.z,Ge.z,tt)+ct.fanZ*Nn+Xn*0.8,hn=1-0.3*Je.smoothstep(tt,0.78,1),yn=0.78+0.3*Je.smoothstep(tt,0,0.5)}else if(Ce==="approve"){let tt=qe?ut:ft;if(_t<De){let yt=_t/De;tt.entry.getPoint(yt,bt),zs(q,ct,yt,0.68*Math.sin(Math.PI*yt)**2,he),bt.y+=is,bt.z+=Li,hn=Je.smoothstep(yt,0,0.1)}else if(_t<Ue){let yt=(_t-De)/(Ue-De);W(tt.start+tt.sweep*yt,bt),hn=0.48+0.52*Je.smoothstep(bt.z,-0.12,0.1),yn=0.9}else{let yt=(_t-Ue)/(1-Ue);tt.exit.getPoint(yt,bt);let Nn=Math.sin(Math.PI*yt)**2,Sn=0.5+0.5*Math.cos(kn*yt-he*5),Xn=ct.amp*0.17*Nn*Math.sin(yt*kn-he*4+q.phase);bt.x+=Xn,bt.y+=Xn*0.7,bt.z+=q.jitZ*ct.spread*Nn,hn=0.68+0.32*Sn,yn=0.86+0.34*Sn}ke.x=bt.x,ke.y=bt.y,ke.z=bt.z}else if(_t<0.34){let tt=_t/0.34,yt=tt*tt*0.35+tt*0.65;zs(q,ct,tt,Math.sin(Math.PI*tt)*(1-0.55*tt)*(1-0.5*tt),he),ke.x=Je.lerp(Ne.x,Bs,yt),ke.y=Je.lerp(Ne.y,vt.y,yt)+is,ke.z=Je.lerp(Ne.z,vt.z,yt)+Li,hn=Je.smoothstep(tt,0,0.1),yn=1-0.18*Je.smoothstep(tt,0.3,0.9)}else{let tt=(_t-0.34)/0.66,yt=q.deflectPower*tt*(1.42-0.42*tt);ke.x=Bs-yt*Math.cos(q.deflectAngle),ke.y=vt.y+yt*Math.sin(q.deflectAngle)-0.28*tt*tt,ke.z=vt.z+q.deflectZ*yt,hn=1-Je.smoothstep(tt,0.46,1),yn=1.12-0.28*tt+0.16*Math.exp(-24*tt)}let Ui=q.packet?0.72+0.28*Wt:q.spark?0.5+0.2*Wt:0.78+0.22*Wn,Vn=q.packet?0.82+0.5*Wt:q.spark?0.85+0.25*Wt:(0.85+0.3*Wn)*(0.92+0.16*Wt);ke.alpha=hn*Ui,ke.size=yn*Vn}let ti="read",v="pending",L=ti,H=v,F=-1/0,B=0,de=0,Ie=0,fe=0,Se=0,Le=0,je=0,ot=0,Ae=!1,lt=0,Ut=0,Tt=0,wt=0,Ft=a.allow.clone(),_e=typeof window.matchMedia==="function"&&window.matchMedia("(prefers-reduced-motion: reduce)").matches,Ot=960,pt=560,en=0,Vt=performance.now(),Xt=0,qt=!1,Ln=!1,mt=!1,Ht=8.8,gn=0,At=new C,bt=new C,vn=!0,Ni=typeof document<"u"&&document.hidden,rc=new Pa,ac=new ye,ss=!1,Ga=null,ka=null;function oc(){if(typeof window.matchMedia==="function")return window.matchMedia("(max-width: 640px)").matches;return window.innerWidth<=640}function sd(q,he,Ce,Ne){let Ge=Ot/Math.max(1,pt),qe=Math.tan(Je.degToRad(l.fov*0.5)),ke=qe*Ge,ct=Ot>=980,It=oc(),_t=It?-0.92:-0.88,Wt=It?0.91:0.88,Wn=ct?0.8:It?0.86:0.82;if(ct){let qn=Math.max(24,(Ot-1200)*0.5+24),ks=Je.clamp((Ge-1.65)*0.018,-0.015,0.015);_t=Je.clamp((qn+448)/Ot-ks,0.405,0.465)*2-1,Wt=0.85-Ne*0.03}let hn=(_t+Wt)*0.5,yn=Math.max(0.24,(Wt-_t)*0.5),Ui=0.135,Vn=Math.cos(q),tt=Math.sin(q),yt=Math.cos(he),Nn=Math.sin(he),Sn=ct?7.8:It?6.2:6.5;for(let qn of M_){let ks=qn.y*Vn-qn.z*tt,et=qn.y*tt+qn.z*Vn,it=qn.x*yt+et*Nn,ln=ks,Zt=-qn.x*Nn+et*yt,cn=it-Ui+hn*Zt*ke,Zn=ln+Ce-l.position.y;Sn=Math.max(Sn,Zt+Math.abs(cn)/(yn*ke)),Sn=Math.max(Sn,Zt+Math.abs(Zn)/(Wn*qe))}let Xn=Sn+Ne*0.42;return{rigOffsetX:hn*Xn*ke-Ui,camZ:Xn}}function Gs(){Ot=Math.max(280,t.clientWidth),pt=Math.max(240,t.clientHeight);let q=Math.min(window.devicePixelRatio||1,2);if(h.setPixelRatio(q),h.setSize(Ot,pt,!1),l.aspect=Ot/pt,l.updateProjectionMatrix(),ve.uPixelRatio.value=q,Hn.uPixelRatio.value=q,mt=!1,_e&&Ln&&!qt)Di(performance.now())}function rs(q){At.copy(q).applyMatrix4(S.matrixWorld).project(l);let he=(At.x*0.5+0.5)*Ot,Ce=(-At.y*0.5+0.5)*pt,Ne=Je.clamp(1.12-(At.z-0.72)*0.45,0.86,1.06);return{x:he,y:Ce,scale:Ne}}function Ha(q,he){let Ce=t.getBoundingClientRect();if(Ce.width<=0||Ce.height<=0)return null;ac.set((q-Ce.left)/Ce.width*2-1,-((he-Ce.top)/Ce.height)*2+1),rc.setFromCamera(ac,l);let Ge=rc.intersectObjects(K,!1)[0]?.object.userData.sessionKey;return Ge==="read"||Ge==="approve"||Ge==="block"?Ge:null}function Er(q){if(ka===q)return;ka=q,t.style.cursor=q?"pointer":""}function lc(q){if(q.target instanceof Element&&q.target.closest("button, a, input"))return;if(Ae=!0,ss=!1,lt=q.clientX,Ut=q.clientY,Tt=je,wt=ot,Ga=Ha(q.clientX,q.clientY),i?.(),typeof t.setPointerCapture==="function")try{t.setPointerCapture(q.pointerId)}catch{}}function cc(q){if(!Ae){if(q.target instanceof Element&&q.target.closest("button, a, input"))Er(null);else Er(Ha(q.clientX,q.clientY));return}let he=q.clientX-lt,Ce=q.clientY-Ut;if(!ss&&Math.hypot(he,Ce)>=6)ss=!0,Er(null),t.classList.add("is-orbiting");if(ss)je=Je.clamp(Tt+he*0.0042,-0.38,0.38),ot=Je.clamp(wt+Ce*0.0032,-0.24,0.24)}function Ar(q){if(!Ae)return;let he=Math.hypot(q.clientX-lt,q.clientY-Ut),Ne=q.type!=="pointercancel"&&!ss&&he<6?Ha(q.clientX,q.clientY)??Ga:null;if(Ae=!1,ss=!1,Ga=null,t.classList.remove("is-orbiting"),typeof t.releasePointerCapture==="function")try{t.releasePointerCapture(q.pointerId)}catch{}if(Ne)s?.(Ne)}function hc(){if(!Ae)Er(null)}t.addEventListener("pointerdown",lc),t.addEventListener("pointermove",cc),t.addEventListener("pointerup",Ar),t.addEventListener("pointercancel",Ar),t.addEventListener("pointerleave",hc);let uc=typeof ResizeObserver==="function"?new ResizeObserver(Gs):null;uc?.observe(t),window.addEventListener("resize",Gs);function dc(){if(qt||_e||!Ln)return;if(!(vn&&!Ni)){if(en)window.cancelAnimationFrame(en),en=0;return}if(!en)Vt=performance.now(),en=window.requestAnimationFrame(Di)}let fc=()=>{Ni=document.hidden,dc()};document.addEventListener("visibilitychange",fc);let pc=typeof IntersectionObserver==="function"?new IntersectionObserver((q)=>{let he=q[0];if(!he)return;vn=he.isIntersecting,dc()},{threshold:0.01}):null;pc?.observe(t);function Wa(q){if(qt){if(q)delete t.dataset.webgl;return}if(qt=!0,en)window.cancelAnimationFrame(en),en=0;t.removeEventListener("pointerdown",lc),t.removeEventListener("pointermove",cc),t.removeEventListener("pointerup",Ar),t.removeEventListener("pointercancel",Ar),t.removeEventListener("pointerleave",hc),t.classList.remove("is-orbiting"),t.style.cursor="",window.removeEventListener("resize",Gs),document.removeEventListener("visibilitychange",fc),uc?.disconnect(),pc?.disconnect();let he=new Set,Ce=new Set,Ne=new Set,Ge=(qe)=>{if(Ce.has(qe))return;if(Ce.add(qe),"map"in qe&&qe.map instanceof $t&&!Ne.has(qe.map))Ne.add(qe.map),qe.map.dispose();qe.dispose()};if(o.traverse((qe)=>{if(qe instanceof Nt||qe instanceof Cs){if(qe.geometry instanceof rn&&!he.has(qe.geometry))he.add(qe.geometry),qe.geometry.dispose();if(Array.isArray(qe.material)){for(let ke of qe.material)if(ke instanceof Bn)Ge(ke)}else if(qe.material instanceof Bn)Ge(qe.material)}}),!Ne.has($e))Ne.add($e),$e.dispose();for(let qe of["read","approve","block"]){let ke=k[qe];if(!ke)continue;for(let ct of ke.faces)if(ct&&!Ne.has(ct))Ne.add(ct),ct.dispose()}try{h.forceContextLoss()}catch{}try{h.dispose()}catch{}if(h.domElement.remove(),q)delete t.dataset.webgl}function Di(q){if(qt)return;let he=Math.min(0.05,Math.max(0.001,(q-Vt)/1000));if(Vt=q,!_e){if(Xt+=he,fe>0)fe=Math.max(0,fe-he*1.25)}let Ce=28,Ne=10.6,Ge=Ce*(B-de)-Ne*Ie;Ie+=Ge*he,de+=Ie*he,Se+=(je-Se)*Math.min(1,he*8.5),Le+=(ot-Le)*Math.min(1,he*8.5);let qe=_e?1:Je.smoothstep(q-F,0,650);Ft.setScalar(0);for(let et of Ii){let it=et.key===ti&&et.decision===v;if(et.weight=Je.lerp(et.start,Number(it),qe),et.points.visible=et.weight>0,!et.points.visible)continue;let ln=et.behavior==="approve",Zt=ln?a.warm:et.behavior==="block"?a.danger:a.allow;if(Ft.r+=Zt.r*et.weight,Ft.g+=Zt.g*et.weight,Ft.b+=Zt.b*et.weight,et.color.copy(r&&ln?a.lightAmberParticle:Zt),r)et.color.convertLinearToSRGB()}ae=mi.weight,ue=gi.weight+Pi.weight,_.color.copy(a.neutralLight).lerp(Ft,0.38),_.intensity=(r?0.45:0.95)*(1+0.18*ae+0.32*ue),Ze.color.copy(a.castGlowNeutral),T.uColor.value.copy(a.castGlowNeutral),O.uTime.value=_e?0:Xt,O.uLight.value=Number(r),O.uColor.value.copy(Ft),R.uColor.value.copy(a.shellGlass).lerp(Ft,0.36),j.uColor.value.copy(a.neckGlass);let ke=oc(),ct=-de*0.28,_t=(ke?-0.04:-0.14)+Se+de*0.34+(_e||Ae?0:Math.sin(Xt*0.36)*0.05),Wt=0.08+Le+de*0.14+(_e||Ae?0:Math.cos(Xt*0.28)*0.025),Wn=Math.hypot(Se,Le),hn=sd(Wt,_t,ct,Wn),yn=_e||!mt?1:Math.min(1,he*8.5);gn+=(hn.rigOffsetX-gn)*yn,Ht+=(hn.camZ-Ht)*yn,mt=!0,S.position.x=gn,S.position.y=ct,S.rotation.y=_t,S.rotation.x=Wt,l.position.z=Ht,l.lookAt(0,0,0);let Ui=Ht/8.2*(r?10.6:11.4);if(ve.uBaseScale.value=Ui,Hn.uBaseScale.value=Ui,!_e)rt.rotation.y+=he*0.06;let Vn=Math.sin(Math.PI*fe)*Ci.weight;O.uCoreFill.value=(r?0.05:0.1)+ae*(r?0.03:0.08)+ue*(r?0.17:0.3);let tt=1+Je.lerp(Math.sin(Xt*1.6)*0.014,Math.sin(Xt*3.8)*0.036,ae)+Vn*0.14;G.scale.setScalar(Math.min(1.08,tt));let yt=ae>0;if(Z.visible=yt,ie.visible=yt,yt){if(se.uOpacity.value=ae*(r?0.92:0.88),se.uRearOpacity.value=r?0.3:0.32,Pe.opacity=ae*(r?0.84:0.78),Xe.visible=!ke,ke){l.updateMatrixWorld();let{v2:et,v3:it}=ut.exit;S.localToWorld(it.copy(Qu)).project(l),it.y=-1,S.worldToLocal(it.unproject(l)),et.copy(it),et.x+=0.36,et.y*=0.58}}if(ee.visible=ue>0.01,ee.visible)for(let et of pe){let it=_e?0.35:(Xt*1.45+et.phaseOffset)%1,ln=0.42+it*1.05;et.mesh.scale.setScalar(ln);let Zt=Math.sin(it*Math.PI);et.mat.opacity=ue*Zt*(r?0.68:0.82),et.mat.emissiveIntensity=(r?0.72:1.25)*ue}for(let et of["read","approve","block"]){let it=k[et],Zt=ka===et&&et!==ti,cn=et==="approve"?mi.weight+Ci.weight+Pi.weight:et==="block"?gi.weight:Os.weight;it.activeMix=cn,it.hoverMix=Je.lerp(it.hoverMix,Number(Zt),_e?1:Math.min(1,he*12));let Zn=it.hoverMix*(1-cn);if(et==="approve")it.weights.set(mi.weight+Zn,Ci.weight,Pi.weight);else it.weights.set(cn+Zn,0,0);let Rr=Je.lerp(0.83,1.12,cn)+0.06*Zn;if(ke)it.group.scale.setScalar(Rr*1.03),it.group.rotation.y=Je.lerp(-0.12,-0.04,cn);else it.group.scale.setScalar(Rr),it.group.rotation.y=-0.22;let Cr=_e?0:Math.sin(Xt*0.9+it.basePos.y)*0.02;it.group.position.z=it.basePos.z+Je.lerp(-0.16,0.18,cn)+Cr,it.glassMat.color.copy(V).lerp(a.glass,cn),it.glassMat.emissive.copy(a.castGlowNeutral),it.glassMat.emissiveIntensity=Je.lerp(0,r?0.03:0.07,cn),it.glassMat.opacity=Je.lerp(r?0.2:0.14,r?0.74:0.56,cn),it.faceMat.opacity=Je.lerp(0.56,1,cn)+0.18*Zn}let Nn=k[ti].group.position,Sn=_e?1:Math.min(1,he*5.8);ne=Je.lerp(ne,Nn.y*0.72,Sn),te=Je.lerp(te,Nn.z*0.32,Sn);let Xn=_e?0:Math.sin(Xt*2.1)*0.008,qn=(r?0.035:0.085)+Vn*0.03+Xn;T.uIntensity.value=Je.lerp(T.uIntensity.value,qn,qe);let ks=r?0.28:0.58;if(Ze.intensity=Je.lerp(Ze.intensity,ks+Vn*0.45,qe),Ze.position.set(Fs.x+0.96,ne,te),Pt.rotation.z=Math.atan2(ne,1.38),Pt.rotation.y=Je.clamp(-te*0.18,-0.18,0.18),!_e){let et=Qe.getAttribute("position");for(let it=0;it<re;it+=1){let ln=He[it]??0,Zt=me[it*3]??1.4,cn=me[it*3+1]??0,Zn=me[it*3+2]??0;et.setXYZ(it,Zt+Math.sin(Xt*0.48+ln)*0.06,cn+Math.cos(Xt*0.42+ln)*0.06,Zn+Math.sin(Xt*0.36+ln*1.3)*0.05)}et.needsUpdate=!0}if(Hn.uTime.value=Xt,!_e)for(let et of jt)et.t=(et.t+he*et.speed*(1+Vn*0.95))%1;for(let et of Ii){if(!et.points.visible)continue;let{key:it,positions:ln,sizes:Zt,alphas:cn,behavior:Zn,weight:Rr}=et,Cr=Gn[it],ad=k[it].group.position;kt[0]=it==="read"?Gn.approve:Gn.read,kt[1]=it==="block"?Gn.approve:Gn.block;let od=(r?0.96:1)*(1+Vn*0.2);for(let as=0;as<pi;as+=1){let Hs=jt[as];if(Hs.strand===ns)Ba(Hs,Xt,kt[Hs.wisp]??Cr);else za(Hs,Xt,Zn,Cr,ad,ke);ln.setXYZ(as,xn.x,xn.y,xn.z),Zt.setX(as,Hs.baseSize*xn.size*od),cn.setX(as,Rr*(r?Math.min(0.96,xn.alpha*0.98):xn.alpha))}ln.needsUpdate=Zt.needsUpdate=cn.needsUpdate=!0}S.updateMatrixWorld(!0);try{h.render(o,l)}catch{Wa(!1),t.dataset.webgl="off";return}if(n){let et=(it)=>{let ln=k[it],Zt=rs(ln.group.position);return{x:Zt.x,y:Zt.y,scale:Je.clamp(ln.group.scale.x,0.82,1.14)}};n({agents:{read:rs(Gn.read),approve:rs(Gn.approve),block:rs(Gn.block)},sessions:{read:et("read"),approve:et("approve"),block:et("block")},gate:rs(ke?y_:v_),gateTop:rs(ke?ut.exit.v3:nc)})}if(!_e&&vn&&!Ni)en=window.requestAnimationFrame(Di);else en=0}try{Gs(),Z.visible=!0,ie.visible=!0,ee.visible=!0,h.compile(o,l),Z.visible=!1,ie.visible=!1,ee.visible=!1,Ln=!0,Di(performance.now())}catch{return Wa(!1),c()}if(qt)return c();return{setState(q,he){if(qt)return;if(L=ti,H=v,L===q&&H===he)return;ti=q,v=he;for(let Ce of Ii)Ce.start=Ce.weight;if(F=performance.now(),_e)Di(performance.now())},setScrollProgress(q){if(qt)return;if(B=Je.clamp(q,0,1),_e)de=B,Di(performance.now())},setTheme(q){if(qt)return;r=q,a=tc(r),d.intensity=r?1.24:0.84,u.color.copy(a.neutralLight),u.intensity=r?1.25:1.75,f.intensity=r?0.76:1.32,_.intensity=r?0.45:0.95,m.color.copy(a.accent),m.emissive.copy(a.accentDeep),m.emissiveIntensity=r?0.16:0.34,b.color.copy(a.obsidian),b.emissive.copy(a.obsidian),se.uColor.value.copy(a.amberTrack),Pe.color.copy(a.amberTrack);for(let Ce of pe)Ce.mat.color.copy(a.danger),Ce.mat.emissive.copy(a.danger);let he=Qe.getAttribute("aAlpha");for(let Ce=0;Ce<re;Ce+=1)he.setX(Ce,(r?0.07:0.14)+on(Ce*7+2)*(r?0.12:0.24));if(he.needsUpdate=!0,xe.uColor.value.copy(a.shellGlass),xe.uOpacity.value=r?0.2:0.26,xe.uSheenOpacity.value=r?0.06:0.095,R.uOpacity.value=r?0.54:0.74,R.uSheenOpacity.value=r?0.16:0.24,O.uOpacity.value=r?0.44:0.62,j.uColor.value.copy(a.neckGlass),j.uOpacity.value=r?0.22:0.28,xt.opacity=r?0.2:0.22,nt.opacity=r?0.34:0.36,Fe)td(Fe,a),$e.needsUpdate=!0;x.blending=r?An:$n,ve.uColor.value.copy(a.ambientDust),ve.uSharpness.value=r?0.3:0.2,ve.uCoreGlow.value=r?0.12:0.24,Mt.blending=r?An:$n,Hn.uNeutral.value.copy(a.ambientDust),Hn.uSharpness.value=r?0.34:0.22,Hn.uCoreGlow.value=r?0.06:0.38;for(let Ce of Ii)Ce.points.material.blending=r?An:$n;V.copy(a.mutedGlass);for(let Ce of["read","approve","block"])k[Ce].glassMat.color.copy(V).lerp(a.glass,k[Ce].activeMix);if(oe(),_e||!vn||Ni)Di(performance.now())},triggerApproveBurst(){if(qt)return;fe=1},resize(){if(qt)return;Gs()},destroy(){Wa(!0)}}}export{_y as createWingedPortalScene};
