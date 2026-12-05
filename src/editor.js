const L=new Set(["display","scene","data","source","region","group","stack","text","image","list","button","chart","input","spacer","on"]);function v(t){return t.replace(/[&<>]/g,o=>({"&":"&amp;","<":"&lt;",">":"&gt;"})[o])}function a(t,o){return`<span class="tok-${t}">${v(o)}</span>`}function S(t){let o="",n=0;const s=t.length,h=l=>/[A-Za-z_$]/.test(l),w=l=>/[A-Za-z0-9_$\-]/.test(l);for(;n<s;){const l=t[n];if(l==="/"&&t[n+1]==="/"){let e=n;for(;e<s&&t[e]!==`
`;)e++;o+=a("cmt",t.slice(n,e)),n=e;continue}if(l==="/"&&t[n+1]==="*"){let e=n+2;for(;e<s&&!(t[e]==="*"&&t[e+1]==="/");)e++;e=Math.min(s,e+2),o+=a("cmt",t.slice(n,e)),n=e;continue}if(l==='"'||l==="'"||l==="`"){let e=n+1;for(;e<s&&t[e]!==l;)t[e]==="\\"&&e++,e++;e++,o+=a("str",t.slice(n,Math.min(s,e))),n=Math.min(s,e);continue}if(/[0-9]/.test(l)){let e=n;for(;e<s&&/[0-9.]/.test(t[e]);)e++;o+=a("num",t.slice(n,e)),n=e;continue}if(h(l)){let e=n;for(;e<s&&w(t[e]);)e++;const i=t.slice(n,e);let r="id";if(L.has(i))r="kw";else{let c=e;for(;c<s&&/\s/.test(t[c]);)c++;t[c]===":"?r="prop":t[c]==="="?r="bind":r="sym"}o+=a(r,i),n=e;continue}if("{}():,.".includes(l)){o+=a("punc",l),n++;continue}if(l==="="||l===":"){o+=a(l==="="?"bind":"prop",l),n++;continue}if(l==="+"||l==="-"||l==="*"||l==="/"){o+=a("op",l),n++;continue}if(l===`
`){o+=`
`,n++;continue}if(/\s/.test(l)){let e=n;for(;e<s&&/\s/.test(t[e]);)e++;o+=v(t.slice(n,e)),n=e;continue}o+=v(l),n++}return o+`
`}function y(t,{value:o="",onChange:n,onCursorLine:s}={}){t.classList.add("lumen-editor"),t.innerHTML=`
    <div class="le-gutter"></div>
    <div class="le-scroll">
      <pre class="le-highlight"><code></code></pre>
      <textarea class="le-input" spellcheck="false" autocomplete="off" autocapitalize="off" wrap="off"></textarea>
    </div>`;const h=t.querySelector(".le-gutter"),w=t.querySelector(".le-scroll"),l=t.querySelector(".le-highlight"),e=l.querySelector("code"),i=t.querySelector(".le-input");function r(f){const p=f.split(`
`).length;let d="";for(let u=1;u<=p;u++)d+=u+`
`;h.textContent=d}function c(){e.innerHTML=S(i.value),r(i.value)}i.value=o,c(),i.addEventListener("input",()=>{c(),n?.(i.value)}),i.addEventListener("scroll",()=>{l.scrollTop=i.scrollTop,l.scrollLeft=i.scrollLeft,h.scrollTop=i.scrollTop}),i.addEventListener("keyup",g),i.addEventListener("click",g);function g(){if(!s)return;const f=i.selectionStart,p=i.value.slice(0,f);s(p.split(`
`).length)}function m(f){const p=i.value.split(`
`);let d=0;for(let u=0;u<f-1&&u<p.length;u++)d+=p[u].length+1;i.focus(),i.setSelectionRange(d,d),g()}return{get value(){return i.value},set value(f){i.value=f,c()},focus:()=>i.focus(),refresh:c,setCursorLine:m}}export{y as createEditor,S as highlight};
