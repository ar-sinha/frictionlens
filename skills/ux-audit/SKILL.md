---
name: ux-audit
description: Audit a landing page or web page for conversion and UX friction with FrictionLens. Use when the user asks to audit, review, critique or roast a page, a URL or a localhost app.
---

# UX audit with FrictionLens

1. Call `capture_page` with the URL (localhost works). It returns numbered screenshots, an element table, issues already measured by code, and a review rubric.
2. Review the screenshots by that rubric. Every finding must cite element numbers from the table, and any wording must be quoted exactly as it appears. Skip anything already measured. Report at most 10 findings, most important first. Never pad.
3. Call `submit_findings` with the capture_id and your findings. The verifier drops findings that cite missing elements, misquote the page, or contradict a measurement.
4. Show the user the ranked list and the HTML report path. Mention how many findings the verifier rejected and why, briefly.
5. If the user is building this page in the current project, offer to fix the top findings in code, then re-run the audit to confirm.

If `GEMINI_API_KEY` or `ANTHROPIC_API_KEY` is set and the user prefers, `audit_page` runs the whole pipeline with that model instead.
