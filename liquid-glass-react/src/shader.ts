export const vertex = `#version 300 es
out vec2 uv;
void main() {
  vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
  uv=vec2(p.x,1.-p.y);
  gl_Position=vec4(p*2.-1.,0.,1.);
}`

export const fragment = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 frag;
uniform sampler2D scene;
uniform vec4 region; // 已上传的局部纹理在镜片坐标系中的起点和宽高
uniform vec4 arc;   // 弧线中心、左右跨度与下凹深度（CSS 像素）
uniform vec4 track; // 轨道中心相对镜片的位置和半尺寸，普通表面为零
uniform vec4 box;    // 宽高、圆角、抬起量
uniform vec4 optics; // IOR、相对厚度、曲率、色散
uniform vec4 light;  // 接触位置、运动方向、反射强度
uniform float source; // 0 环境光, 1 场景反射, 2 透射与反射
float sq(float v) { return v*v; }
float spot(float x, float width){return exp(-sq(x/width));}
vec3 sampleAt(vec2 pos){return texture(scene,(pos-region.xy)/region.zw).rgb;}

void main(){
  vec2 p=(uv-.5)*box.xy;
  float r=box.z;
  vec2 q=abs(p)-box.xy*.5+r;
  vec2 edge=max(q,0.);
  float dist=r-length(edge)-min(max(q.x,q.y),0.);
  vec2 axis=sign(p)*edge/max(.001,length(edge));
  float d=max(0.,dist/r);
  float cover=smoothstep(-.55,.55,dist);
  if(cover<.001) {frag=vec4(0.);return;}
  float slope=clamp((1.-d/.73)*optics.z,0.,.998);
  vec3 n=vec3(axis*slope,sqrt(1.-slope*slope));
  vec3 t=refract(vec3(0.,0.,-1.),n,1./optics.x);
  float depth=r*optics.y;
  vec2 offset=-t.xy/abs(t.z)*depth*(1.42*(1.-.4*sq(2.*p.x/box.x)))*smoothstep(0.,.19,d);
  offset-=clamp(p,vec2(-r),vec2(r))*.048*smoothstep(0.,.4,d)*(optics.x-1.)*2.;
  float fresnel=mix(sq((optics.x-1.)/(optics.x+1.)),1.,pow(1.-n.z,5.));
  vec2 look=(light.xy-.5)*2.+vec2(light.z,-.17);
  vec2 sun=normalize(look+vec2(.001,-.001));
  float incidence=dot(axis,sun);
  float rim=spot(dist-.78,.64);
  float strip=pow(max(0.,incidence),5.)+.8*pow(max(0.,-incidence),9.);
  float broad=.5+.5*cos(5.*incidence+.045*p.x+light.z*3.);
  float focus=spot(d-.135-.038*incidence,.047);
  float shine=(rim*(.22+strip*.86)+focus*(.06+strip*.24)+
    (.085+.18*broad)*slope*slope+fresnel*.4*slope)*light.w;
  float shade=(spot(dist-2.,1.05)*(.23-.14*strip)+spot(d-.245,.091)*.09)*light.w;
  // 轨道线由独立矢量轮廓绘制。沿同一条相切曲线只计算透光、聚光和暗部。
  if (arc.y+arc.z>0.) {
    float dx=p.x-arc.x;
    float influence=1.-smoothstep(0.,max(.01,dx<0.?arc.y:arc.z),abs(dx));
    float sag=influence*arc.w;
    float edgeDist=track.w-abs(p.y-track.y)-sag;
    float band=influence*smoothstep(0.,.11,d)*light.w;
    float soft=1.45+.6*(1.-influence);
    shine+=band*(.22+.14*incidence)*spot(edgeDist+.55,soft);
    shade+=band*.25*spot(edgeDist-2.05,soft+1.);
    offset.y=mix(offset.y,sign(p.y)*sag,spot(edgeDist,r*.16)*influence);
  } else if (track.w>0.) {
    float tr=min(track.z,track.w);
    vec2 rail=abs(p+offset-track.xy)-track.zw+tr;
    float edgeDist=tr-length(max(rail,0.))-min(max(rail.x,rail.y),0.);
    float thickness=max(.54,.55*fwidth(edgeDist));
    float fold=smoothstep(0.,.09,d)*(1.-smoothstep(.37,.6,d))*light.w;
    shine+=fold*spot(edgeDist-.45,thickness)*(.64+.25*incidence);
    shade+=fold*spot(edgeDist-2.6,thickness+1.1)*.32;
  }
  float a=clamp(shade+shine,0.,1.);
  vec3 color=mix(vec3(.83,.955,1.),vec3(1.,.969,.88),.5+.5*incidence)*shine;
  if(source>.5) {
    vec2 mirror=p-axis*depth*clamp(1.15-d*4.6,0.,1.)+vec2(light.z*r*.17,0.);
    vec3 environment=sampleAt(mirror);
    float weight=light.w*(.49+fresnel)*smoothstep(.0,.045,d)*(1.-smoothstep(.05,.275,d));
    color+=environment*weight*(1.-a);
    a+=weight*(1.-a);
    if(source>1.5) {
      vec2 split=offset*optics.w*smoothstep(.12,.55,slope);
      vec3 through=vec3(sampleAt(p+offset-split).r,sampleAt(p+offset).g,sampleAt(p+offset+split).b);
      color+=through*(1.-a);
      a=1.;
    }
  }
  frag=vec4(min(color,vec3(a)),a)*cover*box.w;
}`
