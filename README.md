# FrictionLens

**Paste a URL and get the friction points on your landing page. Each one is pinned to the exact element, and none is shown unless it checks out against the page.**

Most AI page analyzers are confident and wrong. They quote headlines that aren't on the page, ask for CTAs that already exist, and give advice that fits any site. In one study GPT-4o's raw usability audit was right about a third of the time ([arXiv 2506.16345](https://arxiv.org/html/2506.16345v1)). In a [test of 11 commercial analyzers](https://www.crazyegg.com/blog/ai-landing-page-analyzers/), the best scored 5 out of 15.

FrictionLens competes on precision instead:

1. **Code measures, the model judges.** Contrast, tap targets, alt text, CTA position and form length are computed with Playwright and axe-core. The model only judges what code can't: clarity, CTA strategy, trust, hierarchy.
2. **Set-of-marks grounding.** Every meaningful element gets a numbered box on the screenshot, and the model has to cite those numbers.
3. **A verifier throws out what it can't prove.** Findings that cite missing elements, misquote the page, or contradict a measurement never reach the report. The rejects are counted, so hallucination rate is a metric, not a vibe.

## Run it

```bash
npm install                      # also installs Chromium for Playwright
npx tsx src/cli.ts https://example.com --measured-only     # no key needed
GEMINI_API_KEY=... npx tsx src/cli.ts https://example.com  # free Gemini tier
```

The report is a single HTML file in `reports/`. It shows the screenshot with numbered pins on the left and the ranked findings on the right.

**Models.** The default is Google's free Gemini tier (`gemini-3.5-flash`). Get a key at [aistudio.google.com/apikey](https://aistudio.google.com/apikey) and don't enable billing. On the free tier a rate-limit error just stops the run, nothing is charged, and FrictionLens never retries. Claude works too: set `ANTHROPIC_API_KEY` and pass `--model claude-opus-5-5`.

## Use it inside Claude Code (no API key)

FrictionLens ships as a Claude Code plugin with an MCP server. Claude does the critique on your existing plan and FrictionLens verifies it. It also works on `localhost`, so you can audit a page while you build it and have Claude fix the findings in the same session.

```
/plugin marketplace add ar-sinha/frictionlens
/plugin install frictionlens@frictionlens
> audit http://localhost:3000
```

Tools: `capture_page` (screenshots, element table, rubric), `submit_findings` (verify, rank, write the report), and `audit_page` (full pipeline with a configured model).

## Evals

`evals/` holds 14 planted-defect pages (2 brands × 6 broken variants + 2 clean originals, 40 defects). Defects are injected by construction, so recall is scored automatically. Judgement defects (vague headline, jargon, competing CTAs, missing social proof, wall of text) are tracked separately from mechanical ones (contrast, CTA below the fold, long forms, alt text, tap targets).

```bash
npx tsx evals/run.ts --measured-only
npx tsx evals/run.ts --models gemini-3.5-flash,gemini-3-flash-preview,gemini-3.1-flash-lite
npx tsx evals/run.ts --models gemini-3.5-flash --no-verify     # ablation: what the verifier removes
```

Current results are in [evals/results/latest.md](evals/results/latest.md). Measured checks alone catch 50% of planted defects and 0% of judgement defects, with zero severe false alarms on the clean pages. The model runs are next.

## How it works

```
URL → Playwright (1440px + 390px) → element table + axe-core + measured checks
    → numbered overlays, split into tiles → model critique (strict JSON)
    → verifier (elements exist, quotes match, claims agree with measurements)
    → dedupe, rank by severity × confidence × above-the-fold, cap at 10 → HTML / JSON / Markdown
```

See [docs/PRD.md](docs/PRD.md) for the product thinking and [DECISIONS.md](DECISIONS.md) for what was tried, dropped and why.

## Limits

- Static screenshots only: no hover states, flows, logged-in pages or real-user data.
- Findings are hypotheses worth testing, not guaranteed wins.
- Some sites block headless browsers.
