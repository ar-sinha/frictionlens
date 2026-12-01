// Runs inside the page. Draws numbered set-of-marks boxes over the elements found by extract.js.
((elements) => {
  const root = document.createElement("div");
  root.id = "__fl_overlay";
  root.style.cssText = "position:absolute;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none;";
  for (const e of elements) {
    const box = document.createElement("div");
    box.style.cssText = `position:absolute;left:${e.x}px;top:${e.y}px;width:${e.w}px;height:${e.h}px;outline:2px solid #e0118a;outline-offset:0;box-sizing:border-box;`;
    const tag = document.createElement("div");
    tag.textContent = String(e.id);
    const top = e.y >= 16 ? e.y - 16 : e.y;
    tag.style.cssText = `position:absolute;left:${Math.max(0, e.x)}px;top:${top}px;background:#e0118a;color:#fff;font:700 11px/16px Arial,sans-serif;padding:0 4px;border-radius:3px;`;
    root.appendChild(box);
    root.appendChild(tag);
  }
  document.body.appendChild(root);
});
