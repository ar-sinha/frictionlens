# Decisions log

What I tried, what I chose, and why. Newest first.

## 2026-12-01

**Free models only.** I can't pay for API usage, so the default critic is Google's free Gemini tier, with Claude as an optional provider. The cost column in evals is what each run *would* cost at paid list prices, computed from real token counts. The Gemini client is set to one attempt, so a free-tier 429 stops the run instead of retrying.

**Claude Code plugin as the zero-key path.** In Claude Code, the host model does the critique on the user's existing plan. The MCP server splits the work into `capture_page` and `submit_findings`, so the host's output still goes through the same verifier. That keeps the quality story identical across entry points.

**Set-of-marks over coordinates.** Asking a model for pixel boxes is unreliable. Numbered overlays plus an element table let the model cite IDs, and IDs can be checked.

**Overlays drawn in the page, not on the image.** Injecting absolutely positioned divs and re-screenshotting needs no image library and keeps boxes pixel-aligned with the DOM.

**In-page scripts as plain JS strings.** Functions passed to `page.evaluate` from tsx pick up bundler helpers (`__name`) that don't exist in the browser. Reading `.js` files and evaluating them as strings avoids it.

**Measured checks own accessibility.** Contrast and alt text come from code with confidence 1. The model is told not to repeat them. This keeps model output on judgement, where it adds value.

**Verifier rules (v1):** reject if no cited element exists, reject if the quote isn't anywhere on the page, downgrade to 0.6 confidence if the quote is on the page but not in the cited element, reject if a measurable claim (below fold, low contrast, tap target, alt, form length, text size) contradicts the measurement.

**Planted-defect pages first, real pages second.** The cloud dev box can't reach most outside sites, and planted defects give objective recall for free. Real-page precision labelling comes next and runs on a local machine.

**2 brands for now, not the 12 in the PRD.** Enough to get the harness working. Overfitting risk noted: add more templates before quoting results publicly.

**Dropped for v1:** heatmaps, multi-page flows, code patches, competitor comparisons, accounts.
