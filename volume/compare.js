const $ = (id) => document.getElementById(id),
  pi = Math.PI,
  sin = Math.sin,
  cos = Math.cos,
  exp = Math.exp;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  sub = (a, b) => a.map((v, i) => v - b[i]),
  unit = (a) => a.map((v) => v / Math.hypot(...a)),
  cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
let kernels;
const header = "#version 300 es\nprecision highp float;\n",
  common = "uniform vec3 eye,R,U,F;uniform vec2 size;uniform float opacity;\n";
function setup(id, vs, fs) {
  const g = $(id).getContext("webgl2", { alpha: false, antialias: false });
  if (!g) throw Error("请使用支持 WebGL 2 的浏览器打开本地文件。");
  let p = g.createProgram();
  for (const [type, src] of [
    [g.VERTEX_SHADER, vs],
    [g.FRAGMENT_SHADER, fs],
  ]) {
    let s = g.createShader(type);
    g.shaderSource(s, header + common + src);
    g.compileShader(s);
    if (!g.getShaderParameter(s, g.COMPILE_STATUS))
      throw Error(g.getShaderInfoLog(s));
    g.attachShader(p, s);
  }
  g.linkProgram(p);
  if (!g.getProgramParameter(p, g.LINK_STATUS))
    throw Error(g.getProgramInfoLog(p));
  g.useProgram(p);
  const loc = (k) => g.getUniformLocation(p, k);
  return {
    g,
    set: (eye, R, U, F, opacity) => {
      let c = g.canvas,
        w = Math.round(
          c.clientWidth *
            Math.min(
              1.8,
              devicePixelRatio,
              Math.sqrt(265000 / (c.clientWidth * c.clientHeight)),
            ),
        ),
        h = Math.round((w * c.clientHeight) / c.clientWidth);
      if (c.width !== w || c.height !== h) {
        c.width = w;
        c.height = h;
      }
      g.viewport(0, 0, w, h);
      for (const [k, v] of Object.entries({ eye, R, U, F }))
        g.uniform3fv(loc(k), v);
      g.uniform2f(loc("size"), w, h);
      g.uniform1f(loc("opacity"), opacity);
      g.clearColor(0.021, 0.042, 0.08, 1);
      g.clear(g.COLOR_BUFFER_BIT);
    },
  };
}
function build(N, byte) {
  const A = setup(
    "ray",
    `void main(){gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);}`,
    `
 uniform highp sampler3D field;out vec4 frag;
 void main(){
 vec2 uv=(2.*gl_FragCoord.xy-size)/size.y;
 vec3 dir=normalize(F+.54*(R*uv.x+U*uv.y));
 vec3 inv=1./(dir+vec3(.0000001)),a=(-1.-eye)*inv,b=(1.-eye)*inv,m=min(a,b),M=max(a,b);
 float start=max(.025,max(max(m.x,m.y),m.z)),end=min(min(M.x,M.y),M.z);
 vec3 c=vec3(0);float tr=1.;const float stepSize=.011;
 for(int i=0;i<322;i++){
 float t=start+(float(i)+.5)*stepSize;if(t>end||tr<.006)break;
 vec4 d=texture(field,(eye+t*dir)*.5+.5);
 float alpha=1.-exp(-64.*stepSize*d.a*opacity);
 c+=tr*alpha*d.rgb/max(.0001,d.a);tr*=1.-alpha;
 }
 frag=vec4(c+tr*vec3(.021,.042,.08),1.);
 }`,
  );
  let g = A.g,
    tex = g.createTexture();
  g.bindTexture(g.TEXTURE_3D, tex);
  g.texImage3D(
    g.TEXTURE_3D,
    0,
    g.RGBA8,
    N,
    N,
    N,
    0,
    g.RGBA,
    g.UNSIGNED_BYTE,
    byte,
  );
  for (let k of [g.TEXTURE_MIN_FILTER, g.TEXTURE_MAG_FILTER])
    g.texParameteri(g.TEXTURE_3D, k, g.LINEAR);
  for (let k of [g.TEXTURE_WRAP_S, g.TEXTURE_WRAP_T, g.TEXTURE_WRAP_R])
    g.texParameteri(g.TEXTURE_3D, k, g.CLAMP_TO_EDGE);
  const B = setup(
    "splat",
    `
 layout(location=0)in vec3 pos;layout(location=1)in vec3 axis;layout(location=2)in vec3 params;layout(location=3)in vec3 color;
 out vec2 delta;out vec4 tint;flat out vec3 center;flat out vec3 tangent;flat out vec3 dims;
 void main(){
 vec3 q=pos-eye;float z=dot(q,F);center=q;tangent=axis;dims=params;
 float extent=3.2*params.y;
 if(z+extent<.025||abs(dot(q,R))>.54*size.x/size.y*(z+extent)+extent||abs(dot(q,U))>.54*(z+extent)+extent){gl_Position=vec4(3,3,0,1);return;}
 if(z<extent*1.6){
 int n=gl_VertexID;
 vec2 side=vec2((n==1||n==4||n==5)?1.:-1.,(n==2||n==3||n==5)?1.:-1.);
 vec2 edge=vec2(dot(q,R),dot(q,U))+side*extent;
 vec2 uvEdge=edge/mix(vec2(z+extent),vec2(max(.025,z-extent)),greaterThan(side*edge,vec2(0.)));
 gl_Position=vec4(clamp(uvEdge*vec2(size.y/size.x,1.)/.54,-1.,1.),0.,1.);
 tint=vec4(color,-1.);delta=vec2(0.);return;}
 vec2 uv=vec2(dot(q,R),dot(q,U))/z;
 vec3 x=R-F*uv.x,y=U-F*uv.y;
 float s=params.x,l=params.y,h=l*l-s*s;
 vec2 v=vec2(dot(axis,x),dot(axis,y));
 float a=s*s*dot(x,x)+h*v.x*v.x,b=s*s*dot(x,y)+h*v.x*v.y,c=s*s*dot(y,y)+h*v.y*v.y;
 float L=sqrt(a),J=b/L,K=sqrt(max(.0000000001,c-J*J));
 int i=gl_VertexID;delta=3.2*vec2((i==1||i==4||i==5)?1.:-1.,(i==2||i==3||i==5)?1.:-1.);
 vec2 d=vec2(L*delta.x,J*delta.x+K*delta.y);
 gl_Position=vec4((uv+d/z)*vec2(size.y/size.x,1.)/.54,0.,1.);
 tint=vec4(color,params.z*2.506628*s*s*l*length(q)/(z*L*K));
 }`,
    `in vec2 delta;in vec4 tint;flat in vec3 center;flat in vec3 tangent;flat in vec3 dims;out vec4 frag;
 void main(){if(tint.a<0.){
 vec2 xy=(gl_FragCoord.xy*2.-size)/size.y;
 vec3 dir=normalize(F+.54*(R*xy.x+U*xy.y));
 float k=dims.x*dims.x/(dims.y*dims.y)-1.;
 float c=dot(dir,tangent),v=dot(center,tangent),a=1.+k*c*c;
 float t=(dot(dir,center)+k*c*v)/a;
 vec3 d=center-dir*t;
 float d2=(dot(d,d)+k*dot(d,tangent)*dot(d,tangent))/(dims.x*dims.x);
 if(d2>10.24)discard;
 float sigma=dims.x*inversesqrt(a);
 float mass=smoothstep(-1.9,1.9,(t-.025/dot(dir,F))/sigma);
 frag=vec4(tint.rgb,1.-exp(-opacity*mass*dims.z*2.506628*sigma*exp(-.5*d2)));return;
 }
 float r=dot(delta,delta);if(r>10.24)discard;frag=vec4(tint.rgb,1.-exp(-opacity*tint.a*exp(-.5*r)));}`,
  );
  const b = B.g,
    buf = b.createBuffer(),
    data = new Float32Array(kernels.length * 12);
  b.bindBuffer(b.ARRAY_BUFFER, buf);
  b.bufferData(b.ARRAY_BUFFER, data.byteLength, b.DYNAMIC_DRAW);
  for (let i = 0; i < 4; i++) {
    b.enableVertexAttribArray(i);
    b.vertexAttribPointer(i, 3, b.FLOAT, false, 48, i * 12);
    b.vertexAttribDivisor(i, 1);
  }
  b.enable(b.BLEND);
  b.blendFunc(b.SRC_ALPHA, b.ONE_MINUS_SRC_ALPHA);
  return (eye, target) => {
    let F = unit(sub(target, eye)),
      R = unit(cross(F, [0, 1, 0])),
      U = cross(R, F),
      args = [eye, R, U, F, $("density").value / 100];
    A.set(...args);
    g.drawArrays(g.TRIANGLES, 0, 3);
    B.set(...args);
    for (let k of kernels) k.z = dot(k.p, F);
    kernels.sort((x, y) => y.z - x.z);
    let i = 0;
    for (let k of kernels) {
      data.set(k.p, i);
      data.set(k.u, i + 3);
      data[i + 6] = k.s;
      data[i + 7] = k.l;
      data[i + 8] = k.k;
      data.set(k.c, i + 9);
      i += 12;
    }
    b.bufferSubData(b.ARRAY_BUFFER, 0, data);
    b.drawArraysInstanced(b.TRIANGLES, 0, 6, kernels.length);
  };
}
function diagram(id, t) {
  const c = $(id),
    ctx = c.getContext("2d"),
    w = c.clientWidth,
    h = c.clientHeight;
  if (c.width !== 2 * w || c.height !== 2 * h) {
    c.width = 2 * w;
    c.height = 2 * h;
  }
  ctx.setTransform(w / 300, 0, 0, h / 45, 0, 0);
  ctx.clearRect(0, 0, 600, 90);
  function line(x, y, X, Y, color) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(X, Y);
    ctx.stroke();
  }
  function spot(x, y, a, b, angle, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(x, y, a, b, angle, 0, 2 * pi);
    ctx.fill();
  }
  const phase = (t % 3) / 3;
  if (id === "da") {
    for (let i = 0; i < 3; i++) {
      let y = 22 + i * 23;
      line(55, y, 545, y, "#365071");
      for (let j = 0; j < 24; j++) {
        const x = 96 + j * 18,
          s = phase * 25 - j;
        spot(
          x,
          y,
          s >= 0 ? 4 : 2.3,
          s >= 0 ? 4 : 2.3,
          0,
          s < 0
            ? "#4c6584"
            : j < 7 || j > 18
              ? "#398afa"
              : j < 13
                ? "#45e6cc"
                : "#ffb363",
        );
      }
      spot(
        551,
        y,
        7,
        7,
        0,
        phase < 0.32 ? "#398afa" : phase < 0.6 ? "#45e6cc" : "#ffb363",
      );
    }
    line(55, 12, 55, 78, "#58ead7");
    line(78 + phase * 450, 11, 78 + phase * 450, 79, "#e3f3ff");
  } else {
    line(519, 8, 519, 82, "#647e9b");
    for (let i = 0; i < 5; i++) {
      let x = 67 + 69 * i,
        y = 45 + 21 * sin(i * 4),
        col = ["#44ccff", "#1edab7", "#ff8841", "#ffda66", "#3c92ff"][i];
      line(x, y, 519, 45 + (y - 45) * 0.61, "#304664");
      spot(x, y, 23, 11, i * 0.72, col + "aa");
      let f = Math.min(1, Math.max(0, phase * 1.6 - i * 0.14));
      spot(
        x + (519 - x) * f,
        y + (45 - y) * 0.39 * f,
        23 - 13 * f,
        11 + 7 * f,
        i * 0.72,
        col + "99",
      );
    }
  }
}
const keys = [
  [0, 1.38, 0.72, 1.68, 0, 0, 0],
  [3, 1.82, 0.27, 1.14, 0, 0, 0],
  [7, 0.45, -0.26, 2.24, 0, 0, 0],
  [10, 0.16, 0.08, 1.53, 0.09, 0, 0.12],
  [13, 0.3, 0.02, 0.83, 0.18, 0, -0.26],
  [16, 0.11, -0.14, 0.23, 0.06, 0.02, -0.76],
  [19, -0.18, 0.04, -0.19, -0.1, 0, -1.25],
  [21, 0.09, 0.18, 1.49, 0, 0.03, 0.16],
  [24, 1.38, 0.72, 1.68, 0, 0, 0],
];

let render,
  t = 0,
  running = !matchMedia("(prefers-reduced-motion: reduce)").matches,
  last = 0,
  dirty = true,
  frame = 0;
function refresh() {
  dirty = true;
  if (render && !frame && !document.hidden) frame = requestAnimationFrame(loop);
}
function loop(now) {
  frame = 0;
  if (document.hidden) return;
  if (dirty || now - last >= 32) {
    if (running && !dirty)
      t = (t + (now - last) * 0.001 * Number($("speed").value)) % 24;
    last = now;
    dirty = false;
    paint();
  }
  if (running) frame = requestAnimationFrame(loop);
}
function paint() {
  const k = keys.findIndex((x) => x[0] > t),
    i = k < 0 ? keys.length - 1 : k,
    a = keys[i - 1],
    b = keys[i];
  let f = (t - a[0]) / (b[0] - a[0]);
  f = f * f * (3 - 2 * f);
  const m = a.map((x, j) => x + f * (b[j] - x));
  render(m.slice(1, 4), m.slice(4));
  diagram("da", t);
  diagram("db", t);
  $("seek").value = t;
  $("clock").textContent = String(Math.floor(t)).padStart(2, "0") + " / 24s";
  const idx = t < 7 ? 0 : t < 13 ? 1 : t < 19 ? 2 : 3;
  document.querySelectorAll("[data-t]").forEach((btn, j) => {
    btn.classList.toggle("on", j === idx);
    if (j === idx)
      $("stage").textContent = "0" + (j + 1) + "　" + btn.textContent;
  });
}
function run(flag) {
  running = flag;
  refresh();
  $("play").textContent = flag ? "Ⅱ 暂停" : "▶ 播放";
}
$("play").onclick = () => run(!running);
$("seek").oninput = (e) => {
  t = +e.target.value;
  run(false);
};
$("density").oninput = (e) => {
  $("percent").textContent = e.target.value + "%";
  refresh();
};
document.querySelectorAll("[data-t]").forEach(
  (b) =>
    (b.onclick = () => {
      t = +b.dataset.t;
      refresh();
    }),
);
window.onresize = () => refresh();
document.onvisibilitychange = () => refresh();

// @entry: The page owns both contexts. Only the worker builds the shared field.
const controls = document.querySelectorAll("button,input,select");
controls.forEach((c) => (c.disabled = true));
function fail(message) {
  $("warning").textContent = message;
}
function start() {
  const worker = new Worker(new URL("../src/renderer/volume/vortex.worker.ts", import.meta.url), { type: "module" });
  worker.onerror = () => fail("无法生成涡环，请重新加载。");
  worker.onmessage = ({ data }) => {
    try {
      if (!data.ok) return fail(data.error);
      const { kernels: values, size, voxels } = data.field;
      kernels = [];
      for (let i = 0; i < values.length; i += 12) {
        kernels.push({ p: values.subarray(i, i + 3), s: values[i + 3], u: values.subarray(i + 4, i + 7),
          l: values[i + 7], c: values.subarray(i + 8, i + 11), k: values[i + 11] });
      }
      render = build(size, voxels);
      $("count").textContent = kernels.length.toLocaleString() + " 核";
      $("warning").textContent = "";
      controls.forEach((c) => (c.disabled = false));
      run(running);
    } catch (error) {
      fail(error.message);
    }
  };
  window.addEventListener(
    "pagehide",
    () => {
      worker.terminate();
      cancelAnimationFrame(frame);
      frame = 0;
    },
    { once: true },
  );
}
window.addEventListener("pageshow", (event) => {
  if (event.persisted) {
    if (render) refresh();
    else start();
  }
});
start();
