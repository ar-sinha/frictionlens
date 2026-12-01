# FrictionLens PRD (summary)

The working PRD lives in a shared doc. This is the short version that ships with the code.

## Problem
Most landing pages never get a real UX review. Research-backed audits cost money and take weeks, behaviour tools need traffic, and free checkers (Lighthouse, axe) can't judge whether the headline makes sense. LLMs can look at a page, but raw LLM audits are noisy: about 34% precision for GPT-4o in one study ([arXiv 2506.16345](https://arxiv.org/html/2506.16345v1)), and the best of 11 commercial AI analyzers scored 5/15 in [Crazy Egg's test](https://www.crazyegg.com/blog/ai-landing-page-analyzers/).

## Bet
Win on precision, not volume. Code measures what it can prove, the model judges the rest, and a verifier drops anything that can't be tied to the page.

## Users
1. Builders shipping pages with AI tools (primary: reached through the Claude Code plugin, localhost audits).
2. Indie founders and solo marketers.
3. PMs and designers wanting a second opinion.
4. Agencies doing prospect audits.

## v1 scope
Desktop + mobile capture, element table, axe-core and measured checks, set-of-marks critique, verifier, ranked top-10 report (HTML, JSON, Markdown). CLI, MCP server and Claude Code plugin. Planted-defect eval harness.
Out: multi-page flows, logged-in pages, code patches, heatmaps, accounts.

## Evals
| Metric | Target |
| --- | --- |
| Grounding (AI findings that pass the verifier) | ≥ 95% after the verifier, pre-verifier rate reported |
| Planted-defect recall | ≥ 80% |
| Precision on real pages (human-labelled valid) | ≥ 70% |
| Generic findings | ≤ 10% |
| Severe findings on clean pages | ≤ 1 per page |
| Stability across 3 runs | Jaccard ≥ 0.7 |
| Cost per page and p50 latency | reported per model |

## Success metrics
North star: findings marked useful per audit. Supporting: re-audits of the same URL within 14 days, MCP installs, GitHub stars.

## Risks
Hallucinated findings, generic advice, bot blocking, free-tier rate limits, advice applied blindly, eval overfitting to my own planted defects.
