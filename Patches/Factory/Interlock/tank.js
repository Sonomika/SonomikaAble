function tankRenderer(){
 const surface=document.createElement('canvas')
 const gl=surface.getContext('webgl2',{alpha:false,antialias:false,depth:false})
 if(!gl||!gl.getExtension('EXT_color_buffer_float'))return null
 const G=gl,tex=G.TEXTURE_2D,fb=G.FRAMEBUFFER
 function target(n,format=G.RG16F){
  const f=G.createFramebuffer(),image=G.createTexture()
  G.bindTexture(tex,image)
  G.texStorage2D(tex,1,format,n*2,n)
  for(const key of [G.TEXTURE_MIN_FILTER,G.TEXTURE_MAG_FILTER])G.texParameteri(tex,key,G.LINEAR)
  for(const key of [G.TEXTURE_WRAP_S,G.TEXTURE_WRAP_T])G.texParameteri(tex,key,G.CLAMP_TO_EDGE)
  G.bindFramebuffer(fb,f)
  G.framebufferTexture2D(fb,G.COLOR_ATTACHMENT0,tex,image,0)
  if(G.checkFramebufferStatus(fb)!==G.FRAMEBUFFER_COMPLETE)throw Error('Fluid buffer unavailable')
  return {f,image,n}
 }
 const vel=[target(224),target(224)],pr=[target(224,G.R16F),target(224,G.R16F)]
 const div=target(224,G.R16F),dye=[target(640,G.RGBA16F),target(640,G.RGBA16F)]
 // Preserve all six pigment concentrations even after the colours mix.
 for(const layer of dye){
  layer.other=target(640,G.RGBA16F)
  layer.flow={f:G.createFramebuffer(),n:layer.n}
  G.bindFramebuffer(fb,layer.flow.f)
  G.framebufferTexture2D(fb,G.COLOR_ATTACHMENT0,tex,layer.image,0)
  G.framebufferTexture2D(fb,G.COLOR_ATTACHMENT1,tex,layer.other.image,0)
  G.drawBuffers([G.COLOR_ATTACHMENT0,G.COLOR_ATTACHMENT1])
  if(G.checkFramebufferStatus(fb)!==G.FRAMEBUFFER_COMPLETE)throw Error('Pigment buffers unavailable')
 }
 const colours=inkPalette.flatMap(hex=>hex.slice(1).match(/../g).map(v=>parseInt(v,16)/255))
 const sites=new Float32Array(24),pulses=new Float32Array(12)
 // Repeating 3D samples keep the fine structure stable while the gas drifts.
 const volume=G.createTexture(),voxels=new Uint8Array(64**3*4)
 let seed=13591
 for(let i=0;i<voxels.length;i++){
  seed=(Math.imul(1664525,seed)+1013904223)>>>0
  voxels[i]=seed>>>24
 }
 G.activeTexture(G.TEXTURE3);G.bindTexture(G.TEXTURE_3D,volume)
 G.texImage3D(G.TEXTURE_3D,0,G.RGBA8,64,64,64,0,G.RGBA,G.UNSIGNED_BYTE,voxels)
 G.texParameteri(G.TEXTURE_3D,G.TEXTURE_MIN_FILTER,G.LINEAR)
 G.texParameteri(G.TEXTURE_3D,G.TEXTURE_MAG_FILTER,G.LINEAR)
 let time=0,step=0
 function pass(code,dual=false,helpers=''){
  const program=G.createProgram()
  function attach(type,src){
   const shader=G.createShader(type)
   G.shaderSource(shader,'#version 300 es\n'+src)
   G.compileShader(shader)
   if(!G.getShaderParameter(shader,G.COMPILE_STATUS))throw Error(G.getShaderInfoLog(shader))
   G.attachShader(program,shader);G.deleteShader(shader)
  }
  attach(G.VERTEX_SHADER,`out vec2 uv;
   void main(){uv=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(uv*2.-1.,0.,1.);}`)
  attach(G.FRAGMENT_SHADER,`precision highp float;
   in vec2 uv;layout(location=0) out vec4 result;
   ${dual?'layout(location=1) out vec4 other;':''}
   uniform highp sampler2D A,B,C;
   uniform float flash[6],brightness[6];
   uniform vec4 site[6];uniform vec2 pulse[6];uniform vec3 colour[6];
   uniform float t,dt,scale;uniform vec2 size,origin;
   const vec2 span=vec2(2.24,1.12),X=vec2(1./448.,0.),Y=vec2(0.,1./224.);
   vec2 axis(int i){
    if(i==2)return vec2(cos(.67*t),sin(.67*t));
    float k=float(i);
    float angle=.62*sin(.8*t+2.3*k)+.27*cos(1.37*t+k);
    return mat2(cos(angle),sin(angle),-sin(angle),cos(angle))*normalize(-site[i].xy);
   }
   vec2 backtrace(){
    vec2 halfStep=uv-.5*dt*texture(A,uv).xy/span;
    return uv-dt*texture(A,halfStep).xy/span;
   }
   ${helpers}
   void main(){${code}}`)
  G.linkProgram(program)
  if(!G.getProgramParameter(program,G.LINK_STATUS))throw Error(G.getProgramInfoLog(program))
  const loc=name=>G.getUniformLocation(program,name)
  G.useProgram(program);G.uniform1i(loc('A'),0);G.uniform1i(loc('B'),1)
  G.uniform3fv(loc('colour[0]'),colours)
  const light=loc('flash[0]'),gain=loc('brightness[0]')
  if(dual)G.uniform1i(loc('C'),2)
  if(helpers)G.uniform1i(loc('gas'),3)
  const u=['site[0]','pulse[0]','t','dt','size','origin','scale','turn'].map(loc)
  return (out,a,b,origin,scale)=>{
   G.useProgram(program)
   G.bindFramebuffer(fb,out?.f??null)
   G.viewport(0,0,out?out.n*2:w,out?out.n:h)
   G.activeTexture(G.TEXTURE0);G.bindTexture(tex,a.image)
   G.activeTexture(G.TEXTURE1);G.bindTexture(tex,b?.image??null)
   if(dual){G.activeTexture(G.TEXTURE2);G.bindTexture(tex,b.other.image)}
   if(light)G.uniform1fv(light,flashes)
   if(gain)G.uniform1fv(gain,brightness)
   if(u[0])G.uniform4fv(u[0],sites)
   if(u[1])G.uniform2fv(u[1],pulses)
   if(u[2])G.uniform1f(u[2],time)
   if(u[3])G.uniform1f(u[3],step)
   if(origin){G.uniform2f(u[4],w,h);G.uniform2fv(u[5],origin);G.uniform1f(u[6],scale)}
   if(u[7])G.uniform2f(u[7],Math.cos(cloudAngle),Math.sin(cloudAngle))
   G.drawArrays(G.TRIANGLES,0,3)
  }
 }
 // Transport momentum, then inject six narrow jets into the same water.
 const drive=pass(`
  vec2 v=texture(A,backtrace()).xy*exp(-1.04*dt);
  vec2 pos=(uv-.5)*span;
  for(int i=0;i<6;i++){
   vec2 dir=axis(i),side=vec2(-dir.y,dir.x);
   vec2 r=pos-site[i].xy;
   float a=dot(r,dir),b=dot(r,side),power=site[i].z;
   float hit=pulse[i].y;
   float force=.22+3.3*power+5.9*hit;
   float width=(.041+.034*power)*(i==0?1.28:i==1?.68:i==5?1.38:1.);
   float jet=exp(-a*a*55.-b*b/(width*width));
   v+=dt*force*jet*(dir+side*.4*sin(43.*a+3.*t+float(i)))*(i==2?.25:1.);
   float rr=dot(r,r);
   if(i==2){
    // Push on the attack, then pull the core back as the tail decays.
    float recoil=max(0.,power-site[i].w);
    v+=dt*r*(205.*hit-88.*recoil)*exp(-rr*41.);
   }else if(i==3){
    float ripple=sin(104.*length(r)+hit*5.+b*22.);
    v+=dt*side*hit*7.*ripple*exp(-rr*39.);
   }else if(i==1){
    v+=dt*dir*hit*8.*exp(-a*a*28.-b*b*1050.);
   }else if(i==5){
    v+=dt*vec2(-r.y,r.x)*hit*57.*exp(-rr*32.);
   }
   // A jet sheds a pair of counter-rotating eddies along its leading lip.
   for(int j=0;j<2;j++){
    float signum=j==0?-1.:1.;
    float phase=t*2.7+float(i)*3.8+signum;
    vec2 d=r-dir*(.14+.058*sin(phase))-side*signum*(.085+.024*cos(phase));
    v+=dt*force*signum*vec2(-d.y,d.x)*39.*exp(-dot(d,d)*147.);
   }
  }
  v*=1.-smoothstep(.43,.5,max(abs(uv.x-.5),abs(uv.y-.5)));
  result=vec4(v/max(1.,length(v)/1.04),0.,1.);
 `)
 const divergence=pass(`
  vec2 x=texture(A,uv+X).xy-texture(A,uv-X).xy;
  vec2 y=texture(A,uv+Y).xy-texture(A,uv-Y).xy;
  result=vec4(.5*(x.x+y.y),0.,0.,1.);
 `)
 const pressurePass=pass(`
  float p=texture(A,uv+X).r+texture(A,uv-X).r+texture(A,uv+Y).r+texture(A,uv-Y).r;
  result=vec4(.25*(p-texture(B,uv).r),0.,0.,1.);
 `)
 const project=pass(`
  vec2 grad=vec2(texture(B,uv+X).r-texture(B,uv-X).r,texture(B,uv+Y).r-texture(B,uv-Y).r);
  result=vec4(texture(A,uv).xy-.5*grad,0.,1.);
 `)
 // Both sets of pigments follow exactly the same flow. Alpha stores total density.
 const transport=pass(`
  vec2 pos=(uv-.5)*span;
  vec2 past=backtrace();
  float fade=exp(-dt*.85);
  vec4 ink=texture(B,past)*fade;
  vec3 ink2=texture(C,past).rgb*fade;
  vec4 feed=vec4(0.);vec3 feed2=vec3(0.);float total=0.;
  for(int i=0;i<6;i++){
   vec2 dir=axis(i),r=pos-site[i].xy;
   float energy=site[i].z;
   float radius=(i<2?.18:i==2?.165:.144)*pulse[i].x;
   if(dot(r,r)>radius*radius*4.)continue;
   vec2 z=vec2(dot(r,dir),dot(r,vec2(-dir.y,dir.x)))/radius;
   float id=float(i);
   z.y+=.14*sin(3.*z.x+t+id)+.06*sin(7.*z.x-t);
   // Let the current stretch a soft, off-centre deposit into filaments.
   vec2 lobe=z-vec2(.17*sin(t+id),.19*cos(.73*t+id));
   float wash=exp(-dot(lobe,lobe)*6.);
   float core=dot(z*vec2(.81,1.15),z*vec2(.81,1.15));
   float rate=exp(-5.8*core)*(.45+site[i].w*1.55+2.1*pulse[i].y);
   if(i==2)rate*=1.+2.3*pulse[i].y;
   float concentration=(.41+.58*site[i].w+.21*energy)*(.91+.15*wash);
   float amount=concentration*rate;
   if(i<3)feed[i]=amount;else feed2[i-3]=amount;
   feed.a+=amount;total+=rate;
  }
  float blend=1.-exp(-dt*10.*total);
  result=mix(ink,feed/max(.00001,total),blend);
  other=vec4(mix(ink2,feed2/max(.00001,total),blend),0.);
 `,true)
 const cloudFunctions=`
  uniform highp sampler3D gas;
  uniform vec2 turn;
  vec4 eddies(vec3 p){
   return textureLod(gas,p,0.)-.5;
  }
 `
 const cloud=`
  // Integrate translucent pigment front to back instead of intersecting a shell.
  vec3 light=vec3(0.);
  float through=1.;
  float jitter=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  vec3 current=vec3(.018*sin(.72*t),.012*cos(.9*t),.016*t);
  vec3 energyA=vec3(brightness[0],brightness[1],brightness[2]*(.26+.74*beat));
  vec3 energyB=vec3(brightness[3],brightness[4],brightness[5]);
  vec3 hitsA=vec3(flash[0],flash[1],flash[2]);
  vec3 hitsB=vec3(flash[3],flash[4],flash[5]);
  vec2 drift=vec2(.18*sin(.85*t),.14*cos(.69*t))+.29*vec2(turn.y,turn.x);
  float extent=dot(world*vec2(.99,1.69),world*vec2(.99,1.69));
  for(int j=0;j<26;j++){
   float z=.39-(float(j)+jitter)*.03;
   vec3 q=vec3(world+drift*z,z);
   vec4 broad=eddies(q*.081+current);
   vec3 folded=q+.115*broad.xyz;
   vec4 billow=eddies(folded*.192-current*.62);
   vec4 thread=eddies((folded+.047*billow.xyz)*.46+current);
   float structure=broad.w+.53*billow.y+.26*thread.z+.12*eddies(folded*1.17).x;
   float envelope=1.-extent-5.8*z*z+.57*structure;
   if(envelope<.05)continue;
   vec2 coord=(folded.xy+.052*billow.xz+.016*thread.xy)/span+.5;
   vec3 a=textureLod(A,coord,0.).rgb*energyA;
   vec3 b=textureLod(B,coord,0.).rgb*energyB;
   float density=dot(a+b,vec3(1.));
   if(density<.003)continue;
   vec3 tint=(a.r*colour[0]+a.g*colour[1]+a.b*colour[2]
             +b.r*colour[3]+b.g*colour[4]+b.b*colour[5])/density;
   float spark=(dot(a,hitsA)+dot(b,hitsB))/density;
   float mist=smoothstep(.05,.69,envelope)*smoothstep(-.24,.35,structure+.16*density);
   float alpha=1.-exp(-.29*density*mist);
   float shade=clamp(.54+z+.92*structure+.26*billow.z,.15,1.25);
   vec3 lit=mix(tint*tint,tint,.76)*shade;
   lit=mix(lit,mix(sqrt(tint),vec3(1.),.71),.46*smoothstep(.51,1.25,density)*shade);
   lit=mix(lit,mix(tint,vec3(1.),.23)*1.24,.78*spark);
   light+=through*alpha*lit;
   through*=1.-alpha;
   if(through<.012)break;
  }
  result=vec4(clamp(light*1.34+(jitter-.5)/255.,0.,1.),1.);
 `
 const makeDisplay=solid=>pass(`
  vec2 pos=(vec2(gl_FragCoord.x,size.y-gl_FragCoord.y)-.5*size)/scale;
  if(size.y>size.x)pos=vec2(pos.y,-pos.x);
  // A short elastic displacement keeps the downbeat visible even at slow flow speeds.
  // Inverse camera roll about the current shot's centre.
  ${solid?`
   pos=mat2(turn.x,-turn.y,turn.y,turn.x)*pos;
  `:''}
  vec2 world=pos+origin;
  vec2 r=world-site[2].xy;
  float beat=site[2].w*brightness[2];
  float contraction=clamp(site[2].z-site[2].w,0.,.5);
  float squeeze=(.24+.38*contraction)*brightness[2]-.72*beat;
  world+=r*squeeze*exp(-dot(r,r)*16.);
  ${solid?cloud:`
  vec2 p=world/span+.5;
  vec4 v=texture(A,p);
  vec3 first=v.rgb,second=texture(B,p).rgb;
  // Dim each pigment before mixing so a loud neighbour cannot light up a silent colour.
  float density=max(.001,dot(first+second,vec3(1.)));
  first*=vec3(brightness[0],brightness[1],brightness[2]);
  first.b*=.26+.74*beat;
  second*=vec3(brightness[3],brightness[4],brightness[5]);
  float lit=dot(first+second,vec3(1.));
  float sum=max(.001,lit);
  vec3 hue=clamp((first.r*colour[0]+first.g*colour[1]+first.b*colour[2]
                 +second.r*colour[3]+second.g*colour[4]+second.b*colour[5])/sum,0.,1.);
  vec2 e=vec2(.0028,0.);
  float diff=texture(A,p+e).a-texture(A,p-e).a+.65*(texture(A,p+e.yx).a-texture(A,p-e.yx).a);
  float depth=max(0.,v.a+.15*diff);
  vec3 mid=mix(hue*hue*.37,hue,smoothstep(.055,.60,depth));
  vec3 high=mix(sqrt(hue),vec3(1.,.96,.91),.64);
  vec3 image=mix(mid,high,smoothstep(.40,1.40,depth));
  float accent=(dot(first,vec3(flash[0],flash[1],flash[2]))+
                dot(second,vec3(flash[3],flash[4],flash[5])))/sum;
  image=mix(image,mix(hue,vec3(1.),.23)*1.18,.82*accent*smoothstep(.025,.23,depth));
  // Subtle dithering before 8-bit output, masked off in pure black.
  float dither=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
  result=vec4((image*min(1.,lit/density)+dither/255.)*smoothstep(.02,.245,depth),1.);
  `}
 `,false,solid?cloudFunctions:'')
 const display=makeDisplay(false)
 let solidDisplay
 try{solidDisplay=makeDisplay(true)}catch(error){console.error(error)}
 let lastBeat=null,wasRunning=false
 function simulate(dt){
  step=dt
  drive(vel[1],vel[0]);divergence(div,vel[1])
  for(let j=0;j<10;j++)pressurePass(pr[1-j%2],pr[j%2],div)
  project(vel[0],vel[1],pr[0])
  transport(dye[1].flow,vel[0],dye[0]);dye.reverse()
 }
 function draw(cells,origin,scale,p,run,dt,beat){
  if(surface.width!==w||surface.height!==h){surface.width=w;surface.height=h}
  cells.forEach(([x,y,,motion],i)=>{
   sites.set([x,y,run?pressure[i]:.43,run?Math.min(1,L[i]*1.35):.74],4*i)
   pulses.set(motion,2*i)
  })
  const previousTime=time
  time=p
  if(lastBeat===null||Math.abs(beat-lastBeat)>1.1||(!run&&(wasRunning||beat!==lastBeat))){
   for(const buffer of [vel[0],dye[0].flow,pr[0]]){G.bindFramebuffer(fb,buffer.f);G.clear(G.COLOR_BUFFER_BIT)}
   for(let j=0;j<12;j++)simulate(.046)
  }else if(run){
   // Keep fast flow from pulling a whole frame of pigment in one long step.
   const n=Math.max(1,Math.ceil(dt/.022))
   for(let j=1;j<=n;j++){
    time=previousTime+(p-previousTime)*j/n
    simulate(dt/n)
   }
  }
  lastBeat=beat;wasRunning=run
  const render=(renderSettings?.objectMode??objectMode)&&solidDisplay?solidDisplay:display
  render(null,dye[0],dye[0].other,origin,scale)
  g.save();g.resetTransform();g.globalCompositeOperation='source-over';g.drawImage(surface,0,0);g.restore()
 }
 // Snapshot the field at record-in so offline rendering starts from the same water.
 let saved
 function copy(src,dst){
  G.bindFramebuffer(G.READ_FRAMEBUFFER,src.f);G.bindFramebuffer(G.DRAW_FRAMEBUFFER,dst.f)
  G.blitFramebuffer(0,0,src.n*2,src.n,0,0,dst.n*2,dst.n,G.COLOR_BUFFER_BIT,G.NEAREST)
 }
 draw.snapshot=()=>{
  saved??=[target(224),target(224,G.R16F),target(640,G.RGBA16F),target(640,G.RGBA16F)]
  ;[vel[0],pr[0],dye[0],dye[0].other].forEach((src,j)=>copy(src,saved[j]))
  return {lastBeat,wasRunning,time}
 }
 draw.restore=state=>{
  ;[vel[0],pr[0],dye[0],dye[0].other].forEach((dst,j)=>copy(saved[j],dst))
  lastBeat=state.lastBeat;wasRunning=state.wasRunning;time=state.time
 }
 draw.supports3D=!!solidDisplay
 return draw
}
