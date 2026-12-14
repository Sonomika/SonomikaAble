const inkPalette=['#00ceff', '#39ec69', '#ff3020', '#ffce12', '#8054ff', '#ff38bc']
function inkRenderer(){
 const surface=document.createElement('canvas')
 const gl=surface.getContext('webgl2',{alpha:false,antialias:false,depth:false,premultipliedAlpha:false})
 if(!gl)return null
 const prog=gl.createProgram()
 function shader(kind,src){
  const obj=gl.createShader(kind)
  gl.shaderSource(obj,src);gl.compileShader(obj)
  if(!gl.getShaderParameter(obj,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(obj))
  gl.attachShader(prog,obj)
 }
 shader(gl.VERTEX_SHADER,`#version 300 es
 void main(){gl_Position=vec4(vec2((gl_VertexID<<1)&2,gl_VertexID&2)*2.-1.,0,1);}`)
 shader(gl.FRAGMENT_SHADER,`#version 300 es
 precision highp float;
 uniform sampler2D field;
 uniform vec2 size,origin;
 uniform float scale,t;
 uniform vec4 site[6];
 uniform vec2 motion[6];
 out vec4 colour;
 vec2 curl(vec2 q){
  return texture(field,q*(1./16.)).rg*2.-1.;
 }
 mat2 rotate(float a){float c=cos(a),s=sin(a);return mat2(c,s,-s,c);}
 uniform vec3 dyes[6];
 uniform float gain[6];
 vec3 pigment(float z,vec3 hue){
  vec3 shade=hue*hue*.23+vec3(.008,0.,.009);
  vec3 a=mix(vec3(0.),shade,smoothstep(.035,.29,z));
  a=mix(a,hue,smoothstep(.26,.78,z));
  vec3 highlight=mix(sqrt(hue),vec3(1.,.93,.81),.47);
  return mix(a,highlight,smoothstep(.78,1.27,z));
 }
 void main(){
  vec2 pos=(vec2(gl_FragCoord.x,size.y-gl_FragCoord.y)-.5*size)/scale;
  if(size.y>size.x)pos=vec2(pos.y,-pos.x);
  pos+=origin;
  vec2 drift=vec2(sin(t),cos(t));
  // Back-trace through eddies of increasing size. Fine folds ride on slower currents.
  vec2 q=pos;
  q+=.0007*curl(q*106.+drift);
  q+=.0017*curl(q*44.-drift*.7);
  q+=.004*curl(q*22.+drift*.5);
  vec2 fine=q;
  for(int j=0;j<5;j++){
   vec2 v=q*10.+.65*drift;
   q-=.006*curl(v-.07*curl(v));
  }
  for(int j=0;j<6;j++){
   vec2 v=q*4.9+vec2(6.,2.)-.46*drift;
   q+=.011*curl(v+.05*curl(v));
  }
  vec2 swept=q;
  q=mix(pos,q,.39);
  // Backtrace a shared current only where two expanding fronts meet.
  float coverage=0.,pairs=0.;
  vec2 push=vec2(0.);
  for(int i=0;i<6;i++){
   vec2 r=q-site[i].xy;
   float radius=(i<2?.316:.254)*motion[i].x;
   float dist=length(r);
   float shell=smoothstep(.06,.19,dist)*(1.-smoothstep(.65,1.38,dist/radius));
   pairs+=coverage*shell;
   coverage+=shell;
   push+=shell*r/max(.001,dist)*(.015+.052*site[i].z+.06*motion[i].y);
  }
  float contact=smoothstep(.01,.45,pairs);
  vec2 eddy=curl(swept*6.2+.38*drift);
  q+=contact*(.42*(swept-pos)+.024*eddy-push);
  float d=0.,mass=0.,weight=0.;vec3 tint=vec3(0.);
  for(int i=0;i<6;i++){
   float id=float(i);
   vec4 seed=site[i];
   float energy=seed.z;
   vec2 delta=q-seed.xy;
   float angle=id*2.4+.23*sin(t+id);
   vec2 axis=vec2(cos(angle),sin(angle));
   vec2 dir=vec2(-axis.y,axis.x);
   for(int k=0;k<2;k++){
     float side=k==0?-1.:1.;
     vec2 r=delta-axis*(.082+.025*sin(t+angle)+.047*energy)-side*dir*(.107+.035*motion[i].y);
     float spin=side*(5.1+1.45*cos(t+angle)+energy*1.1+motion[i].y*1.85)*exp(-dot(r,r)*88.);
     delta+=rotate(spin)*r-r;
   }
   vec2 offset=delta+.21*(swept-pos);
   float radius=(i==0||i==1?.316:.254)*motion[i].x;
   vec2 uv=rotate((id-2.)*.62+.25*sin(t+id))*offset/radius;
   uv.x*=1.13;
   uv.y*=.83;
   float front=motion[i].y;
   uv.y-=front*.21;
   uv.x+=front*.13*sin(uv.y*5.+id);
   if(i==3)uv+=.044*energy*curl(uv*3.7+drift);
   float r2=dot(uv,uv);
   if(r2>3.4)continue;
   // A dense leading lobe rolls outward, trailing fine filaments in its wake.
   float plume=exp(-r2*1.45);
   float spin=(.64+energy*.42)*exp(-r2*1.55);
   vec2 u=rotate(spin*(i%2==0?1.:-1.))*uv;
   vec2 a=vec2(u.x*1.75,u.y*.54)+vec2(id*2.5,.28*sin(t+id));
   vec2 m=curl(a+curl(a*1.7)*.27);
   float f=curl(a*2.1+.42*m).r;
   float streak=curl(a*vec2(9.,2.)+.48*m).g;
   float cap=length((u-vec2(.02,.17))*vec2(1.,1.16))+.115*m.r+.056*f+.013*streak;
   float edge=1.-smoothstep(.68,.87,cap);
   float ribbon=exp(-abs(f+.38*m.y)*9.);
   float lace=curl(a*vec2(25.,2.4)+.7*m+.24*f).r;
   float veins=curl(a*vec2(5.,1.2)+m*.35+vec2(.06*streak,.08*f)).x;
   float detail=.81+.16*m.y+.089*f+.07*streak+.053*ribbon+.028*lace+.14*veins;
   detail-=.20*smoothstep(.52,.85,veins)*smoothstep(.32,.7,cap);
   float wash=exp(-3.8*dot(u-vec2(.11,-.17),u-vec2(.11,-.17)));
   float density=(.29*plume+.46*edge+.46*wash)*detail*(.34+.74*seed.w+.11*energy);
   // Moving pressure boundaries divide the pigment without adding light.
   float reach=length(q-seed.xy)/radius;
   float score=density*exp(-.85*reach*reach+.32*m.x+.19*f);
   float amount=score*score;
   amount*=amount;
   weight+=amount;
   tint+=amount*dyes[i]*gain[i];
   d+=amount*density;
   mass+=amount*edge;
  }
  weight=max(1.e-12,weight);
  d/=weight;
  mass/=weight;
  float striation=curl(fine*32.+q*15.).g;
  float depth=d*(1.+.027*striation)+.046*mass;
  vec2 micro=curl(fine*78.+q*46.+drift*.6);
  depth*=1.-.19*smoothstep(1.08,1.33,length(micro))*smoothstep(.2,.65,d);
  vec3 ink=pigment(depth,tint/weight);
  float grain=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
  colour=vec4(ink+grain*.023*smoothstep(.01,.25,depth),1.);
 }`)
 gl.linkProgram(prog)
 if(!gl.getProgramParameter(prog,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(prog))
 gl.useProgram(prog)
 const loc=k=>gl.getUniformLocation(prog,k)
 gl.uniform3fv(loc('dyes[0]'),inkPalette.flatMap(hex=>hex.slice(1).match(/../g).map(v=>parseInt(v,16)/255)))
 const gain=loc('gain[0]')
 const uniforms=['size','origin','scale','t','site[0]','motion[0]'].map(loc)
 const N=512,tex=new Uint8Array(2*N*N)
 let seed=88234
 const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
 const waves=Array.from({length:56},()=>[Math.round(rand()*19-9),Math.round(rand()*19-9),rand()*T])
 const field=new Float32Array(N*N*2)
 for(const [dx,dy,phase] of waves){
  const k=.36/Math.sqrt(1+dx*dx+dy*dy)
  const table=Array.from({length:N},(_,j)=>k*cos(T*j/N+phase))
  for(let y=0;y<N;y++)for(let x=0;x<N;x++){
   const v=table[(x*dx+y*dy)&511],j=2*(y*N+x)
   field[j]+=dy*v;field[j+1]-=dx*v
  }
 }
 for(let j=0;j<tex.length;j++)tex[j]=128+126*Math.tanh(field[j]*.68)
 gl.bindTexture(gl.TEXTURE_2D,gl.createTexture())
 gl.texImage2D(gl.TEXTURE_2D,0,gl.RG8,N,N,0,gl.RG,gl.UNSIGNED_BYTE,tex)
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR)
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR)
 return (cells,origin,scale,p,run)=>{
  if(surface.width!==w||surface.height!==h){surface.width=w;surface.height=h;gl.viewport(0,0,w,h)}
  gl.uniform1fv(gain,brightness)
  gl.uniform2f(uniforms[0],w,h);gl.uniform2fv(uniforms[1],origin)
  gl.uniform1f(uniforms[2],scale);gl.uniform1f(uniforms[3],p)
  gl.uniform4fv(uniforms[4],cells.flatMap(([x,y],i)=>[x,y,pressure[i],run?Math.min(1,L[i]*1.4):.74]))
  gl.uniform2fv(uniforms[5],cells.flatMap(cell=>cell[3]))
  gl.drawArrays(gl.TRIANGLES,0,3)
  g.save();g.resetTransform();g.globalCompositeOperation='source-over';g.drawImage(surface,0,0);g.restore()
 }
}
let ink
try{ink=tankRenderer()}catch(e){console.error(e)}
if(!ink)try{ink=inkRenderer()}catch(e){console.error(e)}

