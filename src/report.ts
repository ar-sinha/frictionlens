// Renders a self-contained HTML report: screenshot with numbered pins on the left, ranked findings on the right.
import type { AuditResult, Capture, Finding } from "./types.js";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function boxesFor(f: Finding, cap: Capture) {
  const vp = cap.viewports.find((v) => v.viewport === f.viewport)!;
  const els = vp.elements.filter((e) => f.elementIds.includes(e.id)).map(({ x, y, w, h }) => ({ x, y, w, h }));
  return els.length ? els : f.box ? [f.box] : [];
}

export function renderReport(result: AuditResult, cap: Capture): string {
  const findings = result.findings.map((f, i) => ({ ...f, rank: i + 1, boxes: boxesFor(f, cap) }));
  const rejected = result.rejected.map((f) => ({ ...f, boxes: boxesFor(f, cap) }));
  const vps = cap.viewports.map((v) => ({ name: v.viewport, width: v.width, height: v.pageHeight, fold: v.foldHeight, img: `data:image/png;base64,${v.screenshot.toString("base64")}` }));
  const sev = ["", "Polish", "Moderate", "Major", "Critical"];
  const u = result.usage;
  const usage = u
    ? `${esc(result.model ?? "")} · ${u.inputTokens.toLocaleString()} in / ${u.outputTokens.toLocaleString()} out tokens · ${(u.latencyMs / 1000).toFixed(1)}s · ${Number.isFinite(u.costUSD) ? `$${u.costUSD.toFixed(4)} at paid list price` : "cost n/a"}`
    : "Measured checks only (no model)";

  const card = (f: (typeof findings)[number]) => `
    <li class="f" data-vp="${f.viewport}" data-rank="${f.rank}" tabindex="0">
      <div class="fh"><span class="num">${f.rank}</span><span class="t">${esc(f.title)}</span></div>
      <div class="meta"><span class="sev s${f.severity}">${sev[f.severity]}</span><span>${f.category}</span><span>${f.viewport}</span>
        <span class="src ${f.source}">${f.source === "measured" ? "measured" : f.verify?.status === "downgraded" ? "AI, partly verified" : "AI, verified"}</span>
        <span>confidence ${Math.round(f.confidence * 100)}%</span></div>
      ${f.quote ? `<blockquote>${esc(f.quote)}</blockquote>` : ""}
      <p><b>Evidence.</b> ${esc(f.evidence)}</p>
      <p><b>Why it matters.</b> ${esc(f.why)}</p>
      <p><b>Try.</b> ${esc(f.fix)}</p>
      ${f.elementIds.length ? `<p class="els">Elements #${f.elementIds.join(", #")}</p>` : ""}
    </li>`;

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>FrictionLens report · ${esc(cap.title || cap.url)}</title>
<style>
:root{--bg:#f7f7f5;--panel:#fff;--ink:#1b1b1a;--quiet:#6b6b66;--line:#e4e4df;--accent:#e0118a;--good:#1f7a4d;--warn:#b26b00;--bad:#c0262d}
@media (prefers-color-scheme:dark){:root{--bg:#141413;--panel:#1d1d1b;--ink:#ecece8;--quiet:#a3a39c;--line:#33332f}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,Roboto,sans-serif}
header{padding:20px 24px;border-bottom:1px solid var(--line);background:var(--panel)}h1{font-size:18px;margin:0 0 4px}header .sub{color:var(--quiet);font-size:13px;word-break:break-all}
.tabs{display:flex;gap:8px;margin-top:12px}.tabs button{border:1px solid var(--line);background:transparent;color:var(--ink);padding:6px 12px;border-radius:8px;cursor:pointer;font:inherit;font-size:13px}.tabs button.on{background:var(--ink);color:var(--bg)}
main{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(320px,1fr);gap:0;height:calc(100vh - 118px)}
.shot{overflow:auto;padding:16px;border-right:1px solid var(--line)}.frame{position:relative;margin:0 auto;box-shadow:0 0 0 1px var(--line)}.frame img{display:block;width:100%}
.fold{position:absolute;left:0;right:0;border-top:2px dashed var(--accent);opacity:.7}.fold span{position:absolute;right:4px;top:-20px;font-size:11px;background:var(--accent);color:#fff;padding:1px 6px;border-radius:4px}
.box{position:absolute;outline:2px solid var(--accent);outline-offset:1px;border-radius:2px;opacity:.25;transition:opacity .15s}.box.hi{opacity:1;background:rgba(224,17,138,.08)}
.pin{position:absolute;transform:translate(-50%,-50%);width:24px;height:24px;border-radius:50%;background:var(--accent);color:#fff;font:700 12px/24px sans-serif;text-align:center;cursor:pointer;box-shadow:0 1px 3px rgba(0,0,0,.35)}
.list{overflow:auto;padding:16px 20px}.list h2{font-size:14px;color:var(--quiet);font-weight:600;margin:4px 0 12px}
ol{list-style:none;padding:0;margin:0}.f{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin-bottom:10px;cursor:pointer}.f.hi{border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)}
.fh{display:flex;gap:10px;align-items:flex-start}.num{flex:none;width:24px;height:24px;border-radius:50%;background:var(--accent);color:#fff;font:700 12px/24px sans-serif;text-align:center}.t{font-weight:600}
.meta{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0 4px 34px;font-size:12px;color:var(--quiet)}.meta span{border:1px solid var(--line);border-radius:6px;padding:0 6px}
.sev.s4,.sev.s3{color:var(--bad);border-color:currentColor}.sev.s2{color:var(--warn);border-color:currentColor}.src.measured{color:var(--good);border-color:currentColor}
.f p,.f blockquote{margin:6px 0 0 34px;font-size:14px}.f blockquote{border-left:3px solid var(--line);padding-left:10px;color:var(--quiet);font-style:italic}.els{color:var(--quiet);font-size:12px!important}
details{margin-top:18px;color:var(--quiet);font-size:13px}details li{margin:6px 0}footer{font-size:12px;color:var(--quiet);margin-top:16px}
@media (max-width:860px){main{grid-template-columns:1fr;height:auto}.shot{border-right:0;border-bottom:1px solid var(--line);max-height:70vh}}
</style></head><body>
<header><h1>FrictionLens: ${esc(cap.title || "Untitled page")}</h1><div class="sub">${esc(cap.url)} · captured ${esc(cap.capturedAt.slice(0, 16).replace("T", " "))} UTC · ${usage}</div>
<div class="tabs">${vps.map((v, i) => `<button data-tab="${v.name}" class="${i === 0 ? "on" : ""}">${v.name} (${findings.filter((f) => f.viewport === v.name).length})</button>`).join("")}</div></header>
<main><section class="shot"><div class="frame" id="frame"><img id="img" alt="Screenshot of the audited page"></div></section>
<section class="list"><h2>${findings.length} findings, ranked by likely impact. Measured items are proven by code. AI items passed the verifier.</h2>
<ol>${findings.map(card).join("")}</ol>
${rejected.length ? `<details><summary>${rejected.length} AI finding${rejected.length > 1 ? "s" : ""} rejected by the verifier</summary><ul>${rejected.map((f) => `<li><b>${esc(f.title)}</b>: ${esc(f.verify?.notes.join("; ") ?? "")}</li>`).join("")}</ul></details>` : ""}
<footer>Findings are hypotheses worth testing, not guaranteed wins. Generated by FrictionLens.</footer></section></main>
<script>
const VPS=${JSON.stringify(vps)};const F=${JSON.stringify(findings.map((f) => ({ rank: f.rank, vp: f.viewport, boxes: f.boxes })))};
let cur=VPS[0].name;const frame=document.getElementById('frame'),img=document.getElementById('img');
function draw(){const v=VPS.find(x=>x.name===cur);img.src=v.img;frame.style.maxWidth=(v.name==='mobile'?390:v.width)+'px';frame.querySelectorAll('.box,.pin,.fold').forEach(n=>n.remove());
 const pct=(n,d)=>(n/d*100)+'%';const fold=document.createElement('div');fold.className='fold';fold.style.top=pct(v.fold,v.height);fold.innerHTML='<span>fold</span>';frame.appendChild(fold);
 for(const f of F.filter(f=>f.vp===cur)){f.boxes.forEach((b,i)=>{const d=document.createElement('div');d.className='box';d.dataset.rank=f.rank;Object.assign(d.style,{left:pct(b.x,v.width),top:pct(b.y,v.height),width:pct(b.w,v.width),height:pct(b.h,v.height)});frame.appendChild(d);
  if(i===0){const p=document.createElement('div');p.className='pin';p.textContent=f.rank;p.dataset.rank=f.rank;Object.assign(p.style,{left:pct(b.x,v.width),top:pct(b.y,v.height)});p.onclick=()=>select(f.rank,true);frame.appendChild(p);}})}
 document.querySelectorAll('.f').forEach(li=>li.style.display=li.dataset.vp===cur?'':'none');}
function select(rank,scrollList){document.querySelectorAll('.hi').forEach(n=>n.classList.remove('hi'));document.querySelectorAll('[data-rank="'+rank+'"]').forEach(n=>n.classList.add('hi'));
 const b=frame.querySelector('.box[data-rank="'+rank+'"]');if(b&&!scrollList)b.scrollIntoView({block:'center',behavior:'smooth'});const li=document.querySelector('.f[data-rank="'+rank+'"]');if(li&&scrollList)li.scrollIntoView({block:'nearest',behavior:'smooth'});}
document.querySelectorAll('.f').forEach(li=>{li.onclick=()=>select(li.dataset.rank,false);li.onkeydown=e=>{if(e.key==='Enter')select(li.dataset.rank,false)}});
document.querySelectorAll('.tabs button').forEach(b=>b.onclick=()=>{cur=b.dataset.tab;document.querySelectorAll('.tabs button').forEach(x=>x.classList.toggle('on',x===b));draw();});
draw();
</script></body></html>`;
}

export function renderMarkdown(result: AuditResult): string {
  const lines = [`# FrictionLens: ${result.title || result.url}`, "", `${result.url} · ${result.model ?? "measured checks only"}`, ""];
  result.findings.forEach((f, i) => {
    lines.push(`${i + 1}. **${f.title}** (${f.viewport}, ${f.category}, severity ${f.severity}, ${f.source})`);
    lines.push(`   ${f.evidence} ${f.fix}`);
  });
  if (result.rejected.length) lines.push("", `${result.rejected.length} AI findings rejected by the verifier.`);
  return lines.join("\n");
}
