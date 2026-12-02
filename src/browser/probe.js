// In-page probe for the QA agent. Evaluated as a string (see capture.ts for why).
// Returns the clickable candidates on the current page and page-level issues that code can prove.
(function probe(opts) {
  const maxCandidates = opts.maxCandidates || 120;
  // Mobile Chrome widens the layout viewport to fit overflowing content, so use the device width passed in.
  const vw = opts.viewportWidth || window.innerWidth;
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();

  function visible(el) {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== "hidden" && cs.display !== "none" && Number(cs.opacity) > 0.05;
  }
  function roleOf(el) {
    const r = el.getAttribute("role");
    if (r) return r;
    const t = el.tagName.toLowerCase();
    if (t === "a") return el.hasAttribute("href") ? "link" : "generic";
    if (t === "button" || (t === "input" && /^(submit|button|reset|image)$/i.test(el.type))) return "button";
    if (t === "summary") return "button";
    if (t === "select") return "combobox";
    return "generic";
  }
  function nameOf(el) {
    const label = el.getAttribute("aria-label");
    if (label) return clean(label);
    const lb = el.getAttribute("aria-labelledby");
    if (lb) {
      const t = lb.split(/\s+/).map((id) => document.getElementById(id)).filter(Boolean).map((n) => n.textContent).join(" ");
      if (clean(t)) return clean(t);
    }
    if (el.tagName === "INPUT") return clean(el.value || el.getAttribute("alt") || "");
    const txt = clean(el.innerText || el.textContent || "");
    if (txt) return txt.slice(0, 80);
    const img = el.querySelector("img[alt]");
    if (img) return clean(img.getAttribute("alt"));
    return clean(el.getAttribute("title") || "");
  }

  // Clickable candidates, with a role + accessible name + index locator that Playwright can replay.
  const seen = new Map();
  const candidates = [];
  const nodes = document.querySelectorAll("a[href], button, [role=button], [role=link], [role=tab], [role=menuitem], input[type=submit], input[type=button], summary, [onclick]");
  for (const el of nodes) {
    if (candidates.length >= maxCandidates) break;
    if (!visible(el) || el.closest("[aria-hidden=true]") || el.disabled) continue;
    const role = roleOf(el);
    const name = nameOf(el);
    if (!name || role === "generic") continue;
    if (/^skip (to|navigation)/i.test(name)) continue; // accessibility skip links are hidden until focused
    const key = role + "|" + name;
    const nth = seen.get(key) || 0;
    seen.set(key, nth + 1);
    const r = el.getBoundingClientRect();
    const href = el.tagName === "A" ? el.href : "";
    candidates.push({
      role, name, nth, href,
      rawHref: el.getAttribute("href") || "",
      target: el.getAttribute("target") || "",
      inNav: !!el.closest("nav, header, [role=navigation], [role=menubar]"),
      inFooter: !!el.closest("footer"),
      x: Math.round(r.left), y: Math.round(r.top + window.scrollY), w: Math.round(r.width), h: Math.round(r.height),
    });
  }

  // Page-level issues that code can prove.
  const issues = [];
  const imgs = [...document.images].filter((i) => i.complete && i.naturalWidth === 0 && i.currentSrc && visible(i));
  for (const i of imgs.slice(0, 10)) {
    const r = i.getBoundingClientRect();
    issues.push({ kind: "broken_image", detail: i.currentSrc.slice(0, 300), x: Math.round(r.left), y: Math.round(r.top + scrollY), w: Math.round(r.width), h: Math.round(r.height) });
  }

  const hasViewportMeta = !!document.querySelector('meta[name="viewport" i]');
  if (opts.mobile && !hasViewportMeta) {
    issues.push({ kind: "no_viewport_meta", detail: "No <meta name=\"viewport\"> tag, so phones render the desktop layout zoomed out" });
  }
  const docW = Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0);
  if (docW > vw + 8 && (hasViewportMeta || !opts.mobile)) {
    // Find the widest offender so the report can point at it.
    let worst = null, worstRight = vw;
    for (const el of document.body.querySelectorAll("*")) {
      const r = el.getBoundingClientRect();
      if (r.right > worstRight + 1 && r.width > 0 && visible(el) && getComputedStyle(el).position !== "fixed") { worst = el; worstRight = r.right; }
    }
    const r = worst ? worst.getBoundingClientRect() : { left: 0, top: 0, width: docW, height: 20 };
    issues.push({
      kind: "horizontal_overflow",
      detail: `Page is ${docW}px wide in a ${vw}px viewport` + (worst ? `; widest element <${worst.tagName.toLowerCase()}${worst.className && typeof worst.className === "string" ? " class=\"" + worst.className.slice(0, 60) + "\"" : ""}> ends at ${Math.round(worstRight)}px` : ""),
      x: Math.round(r.left), y: Math.round(r.top + scrollY), w: Math.round(r.width), h: Math.round(r.height),
    });
  }

  // Template leaks and broken values in visible text.
  const LEAK = /(\{\{[^}]{1,40}\}\}|\$\{[^}]{1,40}\}|\bundefined\b|\bNaN\b|\[object Object\]|\bnull\b(?= *(%|₹|Rs|INR|days|years|months))|lorem ipsum)/i;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let leaks = 0;
  while (walker.nextNode() && leaks < 5) {
    const n = walker.currentNode;
    const p = n.parentElement;
    if (!p || /^(SCRIPT|STYLE|NOSCRIPT|TEXTAREA|CODE|PRE)$/.test(p.tagName)) continue;
    const m = (n.textContent || "").match(LEAK);
    if (m && visible(p)) {
      const r = p.getBoundingClientRect();
      issues.push({ kind: "text_leak", detail: `"${clean(n.textContent).slice(0, 120)}" (matched ${m[0]})`, x: Math.round(r.left), y: Math.round(r.top + scrollY), w: Math.round(r.width), h: Math.round(r.height) });
      leaks++;
    }
  }

  if (location.protocol === "https:") {
    for (const f of document.forms) {
      const action = f.getAttribute("action") || "";
      if (/^http:\/\//i.test(action) && visible(f)) {
        const r = f.getBoundingClientRect();
        issues.push({ kind: "insecure_form", detail: `Form posts over plain HTTP to ${action.slice(0, 200)}`, x: Math.round(r.left), y: Math.round(r.top + scrollY), w: Math.round(r.width), h: Math.round(r.height) });
      }
    }
    const mixed = performance.getEntriesByType("resource").filter((e) => e.name.startsWith("http:")).slice(0, 5);
    for (const e of mixed) issues.push({ kind: "mixed_content", detail: e.name.slice(0, 300) });
  }

  const nav = performance.getEntriesByType("navigation")[0];
  const loadMs = nav ? Math.round(nav.loadEventEnd || nav.domContentLoadedEventEnd || 0) : 0;

  // Inputs without any accessible label: a real, provable form usability problem.
  let unlabeled = 0;
  for (const i of document.querySelectorAll("input:not([type=hidden]):not([type=submit]):not([type=button]), select, textarea")) {
    if (!visible(i)) continue;
    const has = i.getAttribute("aria-label") || i.getAttribute("aria-labelledby") || i.getAttribute("title") || (i.id && document.querySelector(`label[for="${CSS.escape(i.id)}"]`)) || i.closest("label");
    if (!has) unlabeled++;
  }
  if (unlabeled) issues.push({ kind: "unlabeled_inputs", detail: `${unlabeled} visible form field(s) have no label, so screen readers announce them as blank` });

  return {
    title: document.title,
    url: location.href,
    loadMs,
    pageHeight: Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0),
    candidates,
    issues,
  };
})
