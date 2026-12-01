// Runs inside the page. Plain JS on purpose: it is evaluated as a string so bundler helpers never leak in.
// Returns the element table plus page stats for one viewport.
(({ maxHeight, foldHeight, maxMarks }) => {
  const parseRGB = (s) => {
    const m = s && s.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  const lum = ({ r, g, b }) => {
    const f = (v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const contrast = (a, b) => {
    const l1 = lum(a), l2 = lum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  const effectiveBg = (el) => {
    let n = el;
    while (n && n.nodeType === 1) {
      const c = parseRGB(getComputedStyle(n).backgroundColor);
      if (c && c.a > 0.5) return c;
      n = n.parentElement;
    }
    return { r: 255, g: 255, b: 255, a: 1 };
  };
  const visible = (el, r) => {
    if (r.width < 4 || r.height < 4) return false;
    const s = getComputedStyle(el);
    if (s.visibility === "hidden" || s.display === "none" || Number(s.opacity) < 0.1) return false;
    return true;
  };
  const clean = (t) => (t || "").replace(/\s+/g, " ").trim().slice(0, 140);
  const textOf = (el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === "img") return el.getAttribute("alt") === null ? "[image, no alt attribute]" : `[image] ${clean(el.getAttribute("alt")) || "(empty alt)"}`;
    if (tag === "input" || tag === "textarea" || tag === "select") {
      const label = el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      return clean(
        `[${el.type || tag}] ` +
          (el.getAttribute("aria-label") || (label && label.innerText) || el.getAttribute("placeholder") || el.value || el.name || "")
      );
    }
    return clean(el.innerText || el.getAttribute("aria-label") || el.getAttribute("title") || "");
  };

  const priority = (el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === "h1") return 0;
    if (tag === "button" || el.getAttribute("role") === "button") return 1;
    if (["input", "select", "textarea"].includes(tag)) return 1;
    if (tag === "h2") return 2;
    if (tag === "a") return 3;
    if (tag === "img") return 3;
    if (tag === "h3") return 4;
    return 5;
  };

  const sel = "h1,h2,h3,p,li,a,button,[role=button],input:not([type=hidden]),select,textarea,img,summary,blockquote,label";
  const scrollY = window.scrollY;
  const raw = [];
  for (const el of document.querySelectorAll(sel)) {
    const r = el.getBoundingClientRect();
    if (!visible(el, r)) continue;
    const y = r.top + scrollY;
    if (y > maxHeight || y + r.height < 0) continue;
    const tag = el.tagName.toLowerCase();
    // Skip low-value elements.
    if (tag === "img" && r.width * r.height < 2500) continue;
    if ((tag === "p" || tag === "li" || tag === "label" || tag === "blockquote") && clean(el.innerText).length < 3) continue;
    if (tag === "li" && el.querySelector("a,button")) continue;
    // Prefer the button over a wrapping link, and the link over a wrapping list item.
    if (tag === "a" && el.querySelector("button")) continue;
    raw.push({ el, r, y, tag, pri: priority(el) });
  }
  raw.sort((a, b) => a.pri - b.pri || a.y - b.y);
  const picked = raw.slice(0, maxMarks).sort((a, b) => a.y - b.y || a.r.left - b.r.left);

  const elements = picked.map(({ el, r, y, tag }, i) => {
    const s = getComputedStyle(el);
    const fg = parseRGB(s.color) || { r: 0, g: 0, b: 0, a: 1 };
    const ownBg = parseRGB(s.backgroundColor);
    const bg = effectiveBg(el);
    const parentBg = el.parentElement ? effectiveBg(el.parentElement) : bg;
    const interactive = ["a", "button", "input", "select", "textarea", "summary"].includes(tag) || el.getAttribute("role") === "button";
    const text = textOf(el);
    const filled = ownBg && ownBg.a > 0.5 && contrast(ownBg, parentBg) > 1.3;
    const bordered = parseFloat(s.borderTopWidth) >= 1 && s.borderTopStyle !== "none" && r.height >= 32;
    const ctaLike =
      (tag === "button" || tag === "a" || el.getAttribute("role") === "button") &&
      (filled || bordered) &&
      text.length > 0 &&
      text.length < 40 &&
      r.width >= 60;
    const isText = !["img", "input", "select", "textarea"].includes(tag) && text.length > 0;
    const defectEl = el.closest("[data-defect]");
    return {
      id: i + 1,
      tag,
      role: el.getAttribute("role") || "",
      text,
      x: Math.round(r.left),
      y: Math.round(y),
      w: Math.round(r.width),
      h: Math.round(r.height),
      fontSize: parseFloat(s.fontSize),
      fontWeight: Number(s.fontWeight) || 400,
      color: s.color,
      background: `rgb(${bg.r}, ${bg.g}, ${bg.b})`,
      contrast: isText ? Math.round(contrast(fg, bg) * 100) / 100 : null,
      aboveFold: y < foldHeight,
      interactive,
      ctaLike,
      defectTag: defectEl ? defectEl.getAttribute("data-defect") : undefined,
      _el: el,
    };
  });

  // Forms: any container with 3+ visible fields.
  const forms = [];
  const containers = new Set();
  for (const f of document.querySelectorAll("input:not([type=hidden]):not([type=submit]):not([type=button]),select,textarea")) {
    const c = f.closest("form") || f.parentElement?.parentElement;
    if (c) containers.add(c);
  }
  for (const c of containers) {
    const fields = [...c.querySelectorAll("input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=checkbox]),select,textarea")].filter((f) =>
      visible(f, f.getBoundingClientRect())
    );
    if (fields.length >= 3) forms.push({ fields: fields.length, elementIds: elements.filter((e) => fields.includes(e._el)).map((e) => e.id) });
  }

  const h1Count = [...document.querySelectorAll("h1")].filter((h) => visible(h, h.getBoundingClientRect())).length;
  const res = performance.getEntriesByType("resource");
  const nav = performance.getEntriesByType("navigation")[0];
  const transferKB = Math.round((res.reduce((s, e) => s + (e.transferSize || 0), 0) + (nav ? nav.transferSize || 0 : 0)) / 1024);
  const loadMs = nav ? Math.round(nav.loadEventEnd || nav.domContentLoadedEventEnd) : 0;

  window.__flEls = elements.map((e) => e._el);
  return {
    elements: elements.map(({ _el, ...rest }) => rest),
    forms,
    h1Count,
    transferKB,
    loadMs,
    pageHeight: Math.min(document.documentElement.scrollHeight, maxHeight),
  };
});
