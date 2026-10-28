// The design page's bridge script and the page's headers (Stage 4.0a, D189; spec §8, §9).
//
// The server, not the app, puts one fixed <script> first in every design page it serves (withInspector): the canvas's
// <iframe> has an opaque origin (no allow-same-origin), so the app cannot reach into the page; the page talks to the
// app only through the MessageChannel port the inspector takes on the frame's first load (Stage 4.0c: DESIGN_INSPECTOR below; it
// first removes its own element, so the page's scripts never see it). The string is a
// constant: no user, page or session value is ever put into it, and HTMLRewriter places it (no string splicing of the
// page's markup).
//
// Where it goes: before the document's first element, or as the first child when that element is <html> — so it runs
// before any script of the page wherever the page put one (a <script> ahead of <head>, a page without <head> or
// <html>); after a doctype or a leading comment (a script before the doctype would put the page into quirks mode); a
// page without any element gets it at the end (after its doctype). For a usual page this is the first child of <html>,
// which the parser moves into <head> as its first child (the spec's "<head>'s first child").
//
// DESIGN_PAGE_HEADERS: the html route's (src/view.ts HTML_PREVIEW_HEADERS, Stage 3.8o, D155) with the CSP's sandbox
// tokens the same as the canvas's <iframe sandbox>: an HTML design gets allow-scripts only (no downloads behind the
// user's back), an Archify diagram allow-scripts allow-downloads (its own export menu). Never allow-same-origin.
import { HTML_PREVIEW_HEADERS } from "../view.ts";
import type { DesignSource } from "./limits.ts";

/*
 * The bridge script (Stage 4.0c; spec §8). Runs first in the page, before any of the page's scripts, and keeps the
 * functions it needs (addEventListener, closest, querySelectorAll, MessagePort's postMessage, MessageEvent's data / ports /
 * source getters) as they were then, so a page script that replaces them later cannot take the port.
 * 1. It removes its own element and listens for the app's hello on window (capture): only the first message from the
 *    parent whose data is {type: "piayn-design-hello", v: 1} with exactly one port; that one stops there (the page's
 *    listeners never see it) and the listener goes. From then on it talks to the app only through that port; the page
 *    cannot get the port, and the app never listens to window messages.
 * 2. App -> page (checked here too): {type: "piayn-design-mode", mode: "view" | "comment"}, {type: "piayn-design-pins",
 *    pins: [{n, kind, id?, selector?, at, resolved}] (at most 500)}, {type: "piayn-design-focus", n}.
 * 3. Page -> app: {type: "piayn-design-ready", ids, size} (the rendered page's ids), {type: "piayn-design-picked",
 *    target, rect} (comment mode: the element under a click; a touch needs a second tap on the same element). The app
 *    checks every field again (public/lib.d/design.js checkDesignMessage, src/design/target.ts).
 * Comment mode: an outline follows the pointer; pointer, mouse, touch and click events stop at window (capture) so the
 * page's own handlers do not run. Every mode: a link's navigation is prevented (another document has no bridge). Pins
 * and the outline live in a closed shadow root over the page (pointer-events none), styled by a <style> inside it.
 * One line, no "</script", no backtick (built from the parts below with "").
 */
export const DESIGN_INSPECTOR = [
  '/* piayn-design inspector */(function(){"use strict";',
  'var me=document.currentScript;if(me&&me.parentNode)me.parentNode.removeChild(me);',
  'var W=window,D=document,P=W.parent,EP=EventTarget.prototype,add=EP.addEventListener,rem=EP.removeEventListener;',
  'var closest=Element.prototype.closest,qsa=Document.prototype.querySelectorAll,qs=Document.prototype.querySelector,box=Element.prototype.getBoundingClientRect;',
  'var send=MessagePort.prototype.postMessage,startPort=MessagePort.prototype.start,raf=W.requestAnimationFrame.bind(W);',
  'var ME=MessageEvent.prototype,gd=Object.getOwnPropertyDescriptor,evData=gd(ME,"data").get,evPorts=gd(ME,"ports").get,evSource=gd(ME,"source").get,halt=Event.prototype.stopImmediatePropagation;',
  'var ID=/^[A-Za-z0-9_.:-]{1,100}$/,MAX=2000,port=null,mode="view",pins=[],ui=null,armed=null,touch=false,queued=0;',
  'function say(m){if(port)try{send.call(port,m);}catch(e){}}',
  'function clamp(v){return v>0?(v<1?v:1):0;}',
  'function attr(n,a){var v=n.getAttribute(a);return v!==null&&ID.test(v)?v:null;}',
  'function list(sel,a,b){var out=[],seen={},ns=qsa.call(D,sel);for(var i=0;i<ns.length&&out.length<MAX;i++){var v=attr(ns[i],a)||(b?attr(ns[i],b):null);if(v&&!seen[v]){seen[v]=1;out.push(v);}}return out;}',
  'function ids(){return{pid:list("[data-pid]","data-pid"),node:list("[data-node-id]","data-node-id"),edge:list("[data-edge-id],[data-edge-key]","data-edge-id","data-edge-key"),block:list("[data-block-type][id]","id")};}',
  'function path(el){var parts=[];for(var n=el;n&&n.nodeType===1&&n!==D.documentElement&&parts.length<8;n=n.parentElement){var t=n.tagName.toLowerCase(),k=1;for(var s=n.previousElementSibling;s;s=s.previousElementSibling)if(s.tagName===n.tagName)k++;parts.unshift(t+":nth-of-type("+k+")");}',
  'var out=parts.join(" > ");while(out.length>300&&parts.length>1){parts.shift();out=parts.join(" > ");}return out.length<=300?out:"";}',
  'function owner(el){var n,v;',
  'if((n=closest.call(el,"[data-pid]"))&&(v=attr(n,"data-pid")))return{n:n,kind:"pid",id:v};',
  'if((n=closest.call(el,"[data-node-id]"))&&(v=attr(n,"data-node-id")))return{n:n,kind:"node",id:v};',
  'if((n=closest.call(el,"[data-edge-id],[data-edge-key]"))&&(v=attr(n,"data-edge-id")||attr(n,"data-edge-key")))return{n:n,kind:"edge",id:v};',
  'if((n=closest.call(el,"[data-block-type][id]"))&&(v=attr(n,"id")))return{n:n,kind:"block",id:v};',
  'var sel=path(el);return sel?{n:el,kind:"selector",selector:sel}:null;}',
  'function targetOf(o,x,y){var r=box.call(o.n),tag=String(o.n.tagName||"").toLowerCase();if(!/^[a-z][a-z0-9-]{0,30}$/.test(tag))tag="div";',
  'var t={kind:o.kind,tag:tag,text:String(o.n.textContent||"").replace(/\s+/g," ").trim().slice(0,200),at:{x:r.width?clamp((x-r.left)/r.width):0,y:r.height?clamp((y-r.top)/r.height):0}};',
  'if(o.kind==="selector")t.selector=o.selector;else t.id=o.id;return{target:t,rect:{x:r.left,y:r.top,w:r.width,h:r.height}};}',
  'function find(p){var q=p.kind==="pid"?"[data-pid=\\""+p.id+"\\"]":p.kind==="node"?"[data-node-id=\\""+p.id+"\\"]":p.kind==="edge"?"[data-edge-id=\\""+p.id+"\\"],[data-edge-key=\\""+p.id+"\\"]":p.kind==="block"?"[data-block-type][id=\\""+p.id+"\\"]":p.selector;',
  'if(p.kind!=="selector"&&!ID.test(p.id||""))return null;try{return qs.call(D,q);}catch(e){return null;}}',
  'function layer(){if(ui)return ui;var host=D.createElement("piayn-design-layer"),root=host.attachShadow({mode:"closed"}),st=D.createElement("style");',
  'st.textContent=":host{all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647}.o{position:fixed;border:2px solid #2563eb;border-radius:6px;background:#2563eb14;display:none;box-sizing:border-box}.o b{position:absolute;top:-20px;left:-2px;background:#2563eb;color:#fff;font:11px/1 ui-monospace,monospace;padding:4px 6px;border-radius:4px;white-space:nowrap}.p{position:fixed;width:24px;height:24px;margin:-20px 0 0 -4px;border-radius:50% 50% 50% 0;background:#2563eb;color:#fff;font:700 12px/24px system-ui,sans-serif;text-align:center;box-shadow:0 2px 6px #0006}.p.d{background:#71717a}.p.f{outline:3px solid #f59e0b}";',
  'var o=D.createElement("div");o.className="o";o.appendChild(D.createElement("b"));var pl=D.createElement("div");root.appendChild(st);root.appendChild(o);root.appendChild(pl);',
  'D.documentElement.appendChild(host);ui={o:o,pins:pl};return ui;}',
  'function outline(el){var u=layer();if(!el){u.o.style.display="none";return;}var w=owner(el);if(!w){u.o.style.display="none";return;}var r=box.call(w.n);',
  'u.o.style.display="block";u.o.style.left=r.left+"px";u.o.style.top=r.top+"px";u.o.style.width=r.width+"px";u.o.style.height=r.height+"px";',
  'u.o.firstChild.textContent=w.n.tagName.toLowerCase()+(w.id?"["+w.kind+"="+w.id+"]":"");}',
  'function draw(){queued=0;var u=layer();while(u.pins.firstChild)u.pins.removeChild(u.pins.firstChild);',
  'for(var i=0;i<pins.length;i++){var p=pins[i],n=find(p);if(!n)continue;var r=box.call(n),d=D.createElement("div");d.className="p"+(p.resolved?" d":"");d.textContent=String(p.n);d.dataset.n=String(p.n);',
  'd.style.left=(r.left+p.at.x*r.width)+"px";d.style.top=(r.top+p.at.y*r.height)+"px";u.pins.appendChild(d);}}',
  'function later(){if(!queued)queued=raf(draw);}',
  'function fromApp(e){var d=evData.call(e);if(!d||typeof d!=="object")return;',
  'if(d.type==="piayn-design-mode"&&(d.mode==="view"||d.mode==="comment")){mode=d.mode;armed=null;if(mode!=="comment")outline(null);return;}',
  'if(d.type==="piayn-design-pins"&&Array.isArray(d.pins)){pins=[];for(var i=0;i<d.pins.length&&i<500;i++){var p=d.pins[i];if(!p||typeof p!=="object"||!(p.n>0)||!p.at)continue;pins.push({n:Math.floor(p.n),kind:String(p.kind),id:String(p.id||""),selector:String(p.selector||"").slice(0,300),at:{x:clamp(+p.at.x||0),y:clamp(+p.at.y||0)},resolved:!!p.resolved});}draw();return;}',
  'if(d.type==="piayn-design-focus"){for(var j=0;j<pins.length;j++)if(pins[j].n===d.n){var n=find(pins[j]);if(n){n.scrollIntoView({block:"center"});draw();var f=layer().pins.querySelector("[data-n=\\""+pins[j].n+"\\"]");if(f){f.className+=" f";setTimeout(function(){f.className=f.className.replace(" f","");},1200);}}}}}',
  'function hello(e){if(port||evSource.call(e)!==P)return;var d=evData.call(e),ps=evPorts.call(e);if(!d||d.type!=="piayn-design-hello"||d.v!==1||!ps||ps.length!==1)return;',
  'halt.call(e);rem.call(W,"message",hello,true);port=ps[0];add.call(port,"message",fromApp);startPort.call(port);',
  'say({type:"piayn-design-ready",ids:ids(),size:{w:W.innerWidth,h:W.innerHeight}});}',
  'add.call(W,"message",hello,true);',
  'function stop(e){if(mode!=="comment")return;e.stopImmediatePropagation();e.stopPropagation();if(e.type!=="touchstart"&&e.type!=="touchmove"&&e.cancelable)e.preventDefault();}',
  'add.call(W,"pointerdown",function(e){touch=e.pointerType!=="mouse";},true);',
  'var STOP=["pointerdown","pointerup","mousedown","mouseup","dblclick","auxclick","contextmenu","touchstart","touchend","submit"];for(var i=0;i<STOP.length;i++)add.call(W,STOP[i],stop,true);',
  'add.call(W,"pointermove",function(e){if(mode==="comment"&&e.pointerType==="mouse")outline(e.target&&e.target.nodeType===1?e.target:null);},true);',
  'add.call(W,"click",function(e){var el=e.target&&e.target.nodeType===1?e.target:null;',
  'if(mode!=="comment"){if(el&&closest.call(el,"a[href],area[href]"))e.preventDefault();return;}',
  'e.preventDefault();e.stopImmediatePropagation();if(!el)return;var o=owner(el);if(!o)return;',
  'if(touch&&armed!==o.n){armed=o.n;outline(el);return;}armed=null;var t=targetOf(o,e.clientX,e.clientY);say({type:"piayn-design-picked",target:t.target,rect:t.rect});},true);',
  'add.call(W,"scroll",later,true);add.call(W,"resize",later);',
  '})();',
].join("");
const TAG = `<script data-piayn-design="inspector">${DESIGN_INSPECTOR}</script>`;

/** The page with the inspector first (see the head of this file). */
export function withInspector(html: string): string {
  let done = false;
  return new HTMLRewriter()
    .on("*", {
      element(e) {
        if (done) return;
        done = true;
        if (e.tagName === "html") e.prepend(TAG, { html: true }); else e.before(TAG, { html: true });
      },
    })
    .onDocument({ end(d) { if (!done) d.append(TAG, { html: true }); } })
    .transform(html);
}

/** The sandbox tokens of a source's page: the CSP's and the <iframe>'s (Stage 4.0b uses the same). */
export const designSandbox = (source: DesignSource) => source === "archify" ? "allow-scripts allow-downloads" : "allow-scripts";

/** The served page's headers (see the head of this file). */
export function DESIGN_PAGE_HEADERS(source: DesignSource): Record<string, string> {
  const csp = HTML_PREVIEW_HEADERS["content-security-policy"].replace(/^sandbox [^;]*;/, `sandbox ${designSandbox(source)};`);
  return { ...HTML_PREVIEW_HEADERS, "content-security-policy": csp };
}
