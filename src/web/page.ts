// Single-page UI: form, live view (latest screenshot + narration + step strip), then the report inline.
export const PAGE = String.raw`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>FrictionLens QA</title>
<style>
:root{--bg:#f6f7f9;--card:#fff;--ink:#14171f;--mute:#5f6675;--line:#e3e6ec;--acc:#e0118a;--ok:#1b7f4b;--bad:#c62828}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){--bg:#0f1115;--card:#171a21;--ink:#e8eaef;--mute:#9aa1ae;--line:#2a2f3a}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 -apple-system,Segoe UI,Roboto,Arial,sans-serif}
.wrap{max-width:1180px;margin:0 auto;padding:28px 16px 64px}h1{font-size:28px;margin:0}h1 span{color:var(--acc)}
.tag{color:var(--mute);margin:4px 0 22px;max-width:46em}
form{display:grid;grid-template-columns:1fr auto auto auto;gap:10px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px}
input,select,button{font:inherit;padding:11px 12px;border-radius:10px;border:1px solid var(--line);background:var(--bg);color:var(--ink)}
button{background:var(--acc);border-color:var(--acc);color:#fff;font-weight:700;cursor:pointer}button:disabled{opacity:.5;cursor:default}
#code{display:none}.err{color:var(--bad);margin:10px 2px}
@media (max-width:760px){form{grid-template-columns:1fr 1fr}form input[name=url]{grid-column:1/-1}}
.live{display:none;grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);gap:14px;margin-top:18px}
@media (max-width:860px){.live{grid-template-columns:1fr}}
.panel{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px;min-width:0}
.screen{position:relative;background:#000;border-radius:10px;overflow:hidden;aspect-ratio:16/10;display:flex;align-items:center;justify-content:center}
.screen img{width:100%;height:100%;object-fit:contain}.screen .ph{color:#aaa}
.now{font-weight:600;margin:10px 2px 0}.status{color:var(--mute);font-size:13px;margin:2px}
#log{font:12.5px/1.45 ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;overflow:auto;max-height:420px;margin:0}
#log .bug{color:var(--bad);font-weight:600}#log .ok{color:var(--ok)}
.strip{display:flex;gap:8px;overflow-x:auto;margin-top:10px;padding-bottom:4px}.strip img{height:64px;border-radius:6px;border:2px solid var(--line);cursor:pointer}.strip img.hit{border-color:var(--bad)}
.done{display:none;margin-top:18px}.done .head{display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between}
.big{font-size:22px;font-weight:700}iframe{width:100%;height:85vh;border:1px solid var(--line);border-radius:14px;background:#fff;margin-top:12px}
a{color:var(--acc)}.rules{color:var(--mute);font-size:13px;margin-top:10px}
</style></head><body><div class="wrap">
<h1>Friction<span>Lens</span> QA</h1>
<p class="tag">An AI QA agent for live websites. Paste a URL and watch it click through the site. It reports only the bugs it can reproduce in a fresh browser, each with a screenshot, a fix and a Playwright test.</p>
<form id="f">
  <input name="url" type="url" required placeholder="https://www.example.com" autocomplete="url">
  <select name="viewport"><option value="desktop">Desktop</option><option value="mobile">Mobile</option></select>
  <select name="steps"><option value="10">10 clicks</option><option value="15" selected>15 clicks</option><option value="25">25 clicks</option></select>
  <input id="code" name="code" type="password" placeholder="Access code">
  <button id="go">Run</button>
</form>
<p class="rules">Read-only: it never types or submits forms, stays on the site, follows robots.txt and skips anything like Pay, Transfer, Apply or Log out. A 15-click run takes about 2 to 4 minutes.</p>
<div class="err" id="err"></div>
<div class="live" id="live">
  <div class="panel"><div class="screen" id="screen"><span class="ph">Starting browser...</span></div><div class="now" id="now"></div><div class="status" id="status"></div><div class="strip" id="strip"></div></div>
  <div class="panel"><pre id="log"></pre></div>
</div>
<div class="done" id="done"><div class="panel head"><div><div class="big" id="verdict"></div><div class="status" id="vsub"></div></div><a id="open" target="_blank">Open the full report in a new tab</a></div><iframe id="frame" title="QA report"></iframe></div>
</div>
<script>
const NEEDS_CODE = __NEEDS_CODE__;
const $ = (id) => document.getElementById(id);
if (NEEDS_CODE) { $("code").style.display = "block"; try { $("code").value = localStorage.getItem("fl_code") || ""; } catch (e) {} }
function logLine(t) { const d = document.createElement("div"); d.textContent = t; if (/^\s+(!!|! )/.test(t)) d.className = "bug"; if (/confirmed/.test(t)) d.className = "ok"; $("log").appendChild(d); $("log").scrollTop = 1e9; }
function watch(id) {
  $("live").style.display = "grid"; $("done").style.display = "none"; $("log").textContent = ""; $("strip").textContent = ""; $("go").disabled = true;
  const es = new EventSource("/api/run/" + id + "/events");
  es.onmessage = (m) => {
    const e = JSON.parse(m.data);
    if (e.type === "log") { logLine(e.line); if (/Replaying/.test(e.line)) $("now").textContent = "Replaying each bug in a fresh browser to confirm it..."; }
    if (e.type === "status") $("status").textContent = e.status === "queued" ? "Waiting for another run to finish (" + (e.position || 1) + " ahead)" : "Running";
    if (e.type === "step") {
      const src = "/runs/" + id + "/" + e.step.screenshot;
      $("screen").innerHTML = '<img alt="Current page">'; $("screen").firstChild.src = src;
      $("now").textContent = e.step.index + ". " + e.step.label;
      const t = document.createElement("img"); t.src = src; t.alt = "Step " + e.step.index; t.title = e.step.label; if (e.step.bugIds.length) t.className = "hit";
      t.onclick = () => { $("screen").firstChild.src = src; $("now").textContent = e.step.index + ". " + e.step.label; };
      $("strip").appendChild(t); t.scrollIntoView({ inline: "end", block: "nearest" });
    }
    if (e.type === "done") {
      es.close(); $("go").disabled = false; $("status").textContent = "Finished";
      const s = e.summary; $("done").style.display = "block";
      $("verdict").textContent = s.stopReason ? "Run stopped" : s.confirmed + " confirmed bug" + (s.confirmed === 1 ? "" : "s") + (s.high ? ", " + s.high + " high severity" : "");
      $("vsub").textContent = s.stopReason || "Each one reproduced in a fresh browser at least twice.";
      $("open").href = s.report; $("frame").src = s.report; $("done").scrollIntoView({ behavior: "smooth" });
    }
    if (e.type === "error") { es.close(); $("go").disabled = false; $("err").textContent = "The run failed: " + e.message; }
  };
  es.onerror = () => { $("status").textContent = "Connection lost. Refresh the page to reconnect."; };
}
$("f").onsubmit = async (ev) => {
  ev.preventDefault(); $("err").textContent = "";
  const fd = new FormData($("f")); const payload = Object.fromEntries(fd.entries());
  if (NEEDS_CODE) { try { localStorage.setItem("fl_code", payload.code); } catch (e) {} }
  const r = await fetch("/api/run", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { $("err").textContent = j.error || "Couldn't start the run."; return; }
  history.replaceState(null, "", "/r/" + j.id); watch(j.id);
};
const m = location.pathname.match(/^\/r\/([a-z0-9]+)/); if (m) watch(m[1]);
</script></body></html>`;
