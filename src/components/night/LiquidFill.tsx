"use client";

import { useEffect, useRef } from "react";

const VERT = `attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}`;

// Жидкий хром: поле высот из шума, искривлённого самим собой (domain warping), читается как отражение —
// резкие светлые и тёмные полосы с бликами. Серый: цвет даёт слово над ним («clip» белым — серебро,
// «zy» жёлтым — золото). Курсор пускает по поверхности волны.
const FRAG = `precision highp float;
uniform vec2 uRes;uniform float uTime;uniform vec2 uMouse;uniform float uStir;
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.,1.)),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*noise(p);p=p*2.03+vec2(17.1,9.2);a*=.5;}return s;}
float field(vec2 p,float t){
  vec2 q=vec2(fbm(p*.8+vec2(0.,t)),fbm(p*.8+vec2(5.2,-t*1.2)));
  vec2 r=vec2(fbm(p*.95+2.2*q+vec2(1.7,9.2)+t*.6),fbm(p*.95+2.2*q+vec2(8.3,2.8)-t*.45));
  return fbm(p*.75+2.4*r);
}
void main(){
  vec2 p=(gl_FragCoord.xy-.5*uRes)/uRes.y;
  vec2 m=(uMouse-.5)*vec2(uRes.x/uRes.y,1.);
  float d=length(p-m);
  // волна от курсора: кольца расходятся и гаснут
  p+=normalize(p-m+1e-4)*.045*sin(d*22.-uTime*4.)*exp(-d*3.2)*uStir;
  float t=uTime*.085;
  float h=field(p,t);
  // наклон поверхности — из соседних точек: по нему и «отражается» окружение
  float e=.008;
  vec2 g=vec2(field(p+vec2(e,0.),t)-h,field(p+vec2(0.,e),t)-h)/e;
  vec3 n=normalize(vec3(-g*.5,1.));
  // окружение — широкие полосы света: студийные софтбоксы над жидким металлом
  float env=sin(n.x*4.2+n.y*1.8+h*5.+t*2.5);
  float lit=smoothstep(-.7,.8,env);
  // тёмные места — графит, а не чернота: буквы не разваливаются на куски
  vec3 col=mix(vec3(.2,.21,.24),vec3(.95,.96,1.),lit);
  col*=.8+.2*smoothstep(.25,.7,h);
  // узкие блики на гребнях
  float spec=pow(max(dot(n,normalize(vec3(.3,.45,.84))),0.),30.);
  col+=spec*.7;
  col+=pow(max(env,0.),18.)*.25;
  gl_FragColor=vec4(col,1.);
}`;

/**
 * Заливка букв заставки: жидкий хром на WebGL. Рисует, только пока заставка на экране и вкладка открыта;
 * с reduced-motion — один неподвижный кадр. Нет WebGL — остаётся фон из CSS (.n-mask-liquid).
 */
export default function LiquidFill({ className = "" }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const gl = canvas.getContext("webgl", { antialias: false, alpha: false, powerPreference: "high-performance" });
    if (!gl) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      return gl.getShaderParameter(sh, gl.COMPILE_STATUS) ? sh : null;
    };
    const vs = compile(gl.VERTEX_SHADER, VERT);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG);
    const prog = gl.createProgram();
    if (!vs || !fs || !prog) return;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); // один треугольник на весь экран
    const loc = gl.getAttribLocation(prog, "a");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const uRes = gl.getUniformLocation(prog, "uRes");
    const uTime = gl.getUniformLocation(prog, "uTime");
    const uMouse = gl.getUniformLocation(prog, "uMouse");
    const uStir = gl.getUniformLocation(prog, "uStir");
    canvas.dataset.live = "1"; // CSS убирает запасной фон

    const mouse = { x: 0.5, y: 0.5, tx: 0.5, ty: 0.5, stir: 0, tstir: 0 };
    let visible = false;
    let raf = 0;
    let last = 0;
    let time = Math.random() * 40; // каждый заход — свой рисунок

    const resize = () => {
      const r = canvas.getBoundingClientRect();
      // жидкость гладкая — половинного разрешения хватает, а телефону вчетверо легче
      const scale = Math.min(window.devicePixelRatio || 1, 2) * (r.width < 700 ? 0.6 : 0.5);
      const w = Math.max(Math.round(r.width * scale), 2);
      const h = Math.max(Math.round(r.height * scale), 2);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        gl.viewport(0, 0, w, h);
      }
      draw(0);
    };
    const draw = (dt: number) => {
      time += dt;
      const k = 1 - Math.exp(-dt * 5);
      mouse.x += (mouse.tx - mouse.x) * k;
      mouse.y += (mouse.ty - mouse.y) * k;
      mouse.tstir *= Math.exp(-dt * 0.9); // без движения волны затихают
      mouse.stir += (mouse.tstir - mouse.stir) * k;
      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform1f(uTime, time);
      gl.uniform2f(uMouse, mouse.x, mouse.y);
      gl.uniform1f(uStir, mouse.stir);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const loop = (now: number) => {
      const dt = last ? Math.min((now - last) / 1000, 0.05) : 0;
      last = now;
      draw(dt);
      raf = requestAnimationFrame(loop);
    };
    const run = () => {
      cancelAnimationFrame(raf);
      last = 0;
      if (visible && !still && !document.hidden) raf = requestAnimationFrame(loop);
    };

    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      run();
    });
    io.observe(canvas);
    const onMove = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      mouse.tx = (e.clientX - r.left) / r.width;
      mouse.ty = 1 - (e.clientY - r.top) / r.height;
      mouse.tstir = 1;
    };
    const onLost = (e: Event) => {
      e.preventDefault();
      cancelAnimationFrame(raf);
      delete canvas.dataset.live; // контекст потерян — возвращаем запасной фон
    };
    document.addEventListener("visibilitychange", run);
    window.addEventListener("pointermove", onMove, { passive: true });
    canvas.addEventListener("webglcontextlost", onLost);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      document.removeEventListener("visibilitychange", run);
      window.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("webglcontextlost", onLost);
    };
  }, []);

  return <canvas ref={ref} className={className} aria-hidden="true" />;
}
