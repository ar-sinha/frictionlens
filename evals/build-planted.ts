// Builds the planted-defect eval set: clean landing pages plus variants with known, injected problems.
// Ground truth is known by construction, so recall can be scored on every run with no human labelling.
import { mkdirSync, writeFileSync } from "node:fs";

type Brand = {
  slug: string;
  name: string;
  headline: string;
  vagueHeadline: string;
  sub: string;
  jargonSub: string;
  cta: string;
  accent: string;
  features: [string, string][];
  testimonial: [string, string];
  logos: string[];
  price: string;
};

const BRANDS: Brand[] = [
  {
    slug: "paylo",
    name: "Paylo",
    headline: "Send invoices that get paid in 2 days, not 30",
    vagueHeadline: "Built for what's next",
    sub: "Paylo is invoicing for freelancers. Create an invoice in a minute, and clients pay by card or bank transfer from a single link.",
    jargonSub: "Leverage AI-native receivables orchestration to operationalize synergistic cash-flow outcomes across your value chain.",
    cta: "Create your first invoice",
    accent: "#2f5bea",
    features: [
      ["Invoice in 60 seconds", "Pick a client, add line items, send. Templates remember your rates."],
      ["Get paid faster", "Card, UPI and bank transfer from one link. Automatic reminders do the chasing."],
      ["Taxes sorted", "GST and VAT calculated for you, with exports your accountant will like."],
    ],
    testimonial: ["I used to wait six weeks for some clients. Now most pay the same week.", "Meera Iyer, brand designer"],
    logos: ["Upwork", "Toptal", "Contra", "Fiverr Pro"],
    price: "Free for 5 invoices a month, then $9/month",
  },
  {
    slug: "brewline",
    name: "Brewline",
    headline: "Fresh specialty coffee, roasted the week it ships",
    vagueHeadline: "Elevate every moment",
    sub: "Pick your taste and grind. We roast to order and deliver to your door every two or four weeks. Skip or cancel anytime.",
    jargonSub: "A curated, holistic beverage journey powered by next-generation sourcing paradigms and omnichannel freshness.",
    cta: "Build my subscription",
    accent: "#9a4b16",
    features: [
      ["Roasted to order", "Beans leave the roaster within 5 days of roasting, never from a warehouse shelf."],
      ["Matched to your taste", "Answer four questions and we pick from 30 single origins."],
      ["Flexible delivery", "Every 2 or 4 weeks. Pause, skip or cancel in two taps."],
    ],
    testimonial: ["Best coffee I've had at home, and I've stopped buying from the supermarket.", "Daniel Okafor, Leeds"],
    logos: ["The Guardian", "Wired", "Monocle", "Bon Appetit"],
    price: "From $14 per bag, free shipping",
  },
];

/** Defects. `tag` is written as data-defect on the faulty element. `match` lists finding categories that count as a hit.
 * `absence` defects have no element (something is missing), so any finding in a matching category on the page counts. */
export const DEFECTS = {
  vague_headline: { match: ["clarity", "hierarchy"], absence: false, judgement: true },
  jargon_sub: { match: ["clarity"], absence: false, judgement: true },
  cta_below_fold: { match: ["cta", "hierarchy", "mobile"], absence: false, judgement: false },
  low_contrast_cta: { match: ["cta", "accessibility", "hierarchy"], absence: false, judgement: false },
  competing_ctas: { match: ["cta", "hierarchy", "friction"], absence: false, judgement: true },
  long_form: { match: ["friction"], absence: false, judgement: false },
  no_social_proof: { match: ["trust"], absence: true, judgement: true },
  missing_alt: { match: ["accessibility"], absence: false, judgement: false },
  tiny_tap_targets: { match: ["mobile", "accessibility"], absence: false, judgement: false },
  wall_of_text: { match: ["hierarchy", "clarity"], absence: false, judgement: true },
} as const;
export type DefectId = keyof typeof DEFECTS;

const VARIANTS: { id: string; defects: DefectId[] }[] = [
  { id: "clean", defects: [] },
  { id: "v1", defects: ["vague_headline", "low_contrast_cta", "long_form"] },
  { id: "v2", defects: ["jargon_sub", "cta_below_fold", "no_social_proof"] },
  { id: "v3", defects: ["competing_ctas", "missing_alt", "tiny_tap_targets"] },
  { id: "v4", defects: ["wall_of_text", "no_social_proof", "low_contrast_cta"] },
  { id: "v5", defects: ["vague_headline", "jargon_sub", "competing_ctas", "long_form"] },
  { id: "v6", defects: ["cta_below_fold", "missing_alt", "tiny_tap_targets", "wall_of_text"] },
];

function page(b: Brand, d: Set<DefectId>): string {
  const tag = (id: DefectId) => (d.has(id) ? ` data-defect="${id}"` : "");
  const btn = (label: string, primary = true) =>
    `<a href="#signup" class="btn ${primary ? "primary" : "secondary"}"${d.has("low_contrast_cta") && primary ? tag("low_contrast_cta") : ""}>${label}</a>`;
  const heroCtas = d.has("cta_below_fold")
    ? ""
    : d.has("competing_ctas")
      ? `<div class="ctas"${tag("competing_ctas")}>${["Start free trial", "Book a demo", "Watch the video", "See pricing"].map((l) => `<a href="#" class="btn primary">${l}</a>`).join("")}</div>`
      : `<div class="ctas">${btn(b.cta)}<span class="note">${b.price}</span></div>`;
  const heroImg = `<img src="data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' width='560' height='360'><rect width='560' height='360' rx='16' fill='#eef0f4'/><rect x='40' y='40' width='300' height='24' rx='6' fill='${b.accent}' opacity='.8'/><rect x='40' y='84' width='480' height='14' rx='4' fill='#c9ced8'/><rect x='40' y='110' width='420' height='14' rx='4' fill='#c9ced8'/><rect x='40' y='160' width='220' height='150' rx='10' fill='#dde2ea'/><rect x='280' y='160' width='240' height='150' rx='10' fill='#dde2ea'/></svg>`
  )}" ${d.has("missing_alt") ? tag("missing_alt") : `alt="${b.name} product screenshot"`} width="560" height="360">`;
  const wall = d.has("wall_of_text")
    ? `<p class="wall"${tag("wall_of_text")}>${b.name} was started because we believed there had to be a better way, and after years of talking to people just like you, listening carefully to what they told us about the problems they faced every single day, and thinking deeply about how the experience could be improved from the ground up, we built something that we think you will love, combining thoughtful design, reliable technology and a genuine commitment to customer happiness that runs through everything we do, from the first moment you arrive to every interaction that follows, because we know that you have a choice and we want to earn your trust over time.</p>`
    : "";
  const formFields = d.has("long_form")
    ? ["Full name", "Work email", "Phone", "Company", "Job title", "Company size", "Country", "How did you hear about us?", "What are you hoping to achieve?"]
    : ["Email"];
  const proof = d.has("no_social_proof")
    ? ""
    : `<section class="proof"><p class="logos-label">Trusted by people working with</p><div class="logos">${b.logos.map((l) => `<span>${l}</span>`).join("")}</div>
       <blockquote>"${b.testimonial[0]}"<cite>${b.testimonial[1]}</cite></blockquote></section>`;
  const navClass = d.has("tiny_tap_targets") ? ` class="tiny"${tag("tiny_tap_targets")}` : "";

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${b.name}</title>
<style>
*{box-sizing:border-box}body{margin:0;font:17px/1.55 -apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#1d2230;background:#fff}
nav{display:flex;align-items:center;justify-content:space-between;padding:18px 6vw}nav .logo{font-weight:800;font-size:20px;color:${b.accent}}
nav ul{display:flex;gap:22px;list-style:none;margin:0;padding:0}nav a{color:#1d2230;text-decoration:none;padding:10px 4px;display:inline-block}
nav ul.tiny a{font-size:10px;padding:0 1px;line-height:12px}
.hero{display:grid;grid-template-columns:1.1fr 1fr;gap:48px;align-items:center;padding:56px 6vw 64px}
h1{font-size:52px;line-height:1.1;margin:0 0 18px;letter-spacing:-.02em}.sub{font-size:20px;color:#4a5163;margin:0 0 28px;max-width:34em}
.ctas{display:flex;flex-wrap:wrap;gap:12px;align-items:center}.note{color:#6b7280;font-size:14px}
.btn{display:inline-block;padding:14px 22px;border-radius:10px;font-weight:700;text-decoration:none}
.btn.primary{background:${b.accent};color:#fff}.btn.secondary{border:1.5px solid #c9ced8;color:#1d2230}
.btn.primary[data-defect="low_contrast_cta"]{background:#e9ecf1;color:#c4c9d2}
.hero img{width:100%;height:auto;border-radius:16px}
.wall{font-size:15px;color:#4a5163;max-width:40em}
.features{display:grid;grid-template-columns:repeat(3,1fr);gap:28px;padding:64px 6vw;background:#f7f8fa}
.features h3{margin:0 0 8px;font-size:20px}.features p{margin:0;color:#4a5163}
.proof{padding:56px 6vw;text-align:center}.logos-label{color:#6b7280;font-size:14px;margin:0 0 14px}.logos{display:flex;justify-content:center;gap:40px;font-weight:700;color:#5b6170;font-size:18px;flex-wrap:wrap}
.proof blockquote{font-size:22px;max-width:32em;margin:36px auto 0}.proof cite{display:block;font-size:15px;color:#6b7280;font-style:normal;margin-top:10px}
.signup{padding:64px 6vw;background:#0f172a;color:#fff;text-align:center}.signup h2{font-size:34px;margin:0 0 20px}
form{display:grid;gap:12px;max-width:420px;margin:0 auto}input{padding:13px 14px;border-radius:9px;border:1px solid #334155;font:inherit;background:#fff;color:#111}
form .btn{border:0;cursor:pointer;font:inherit;font-weight:700}
footer{padding:28px 6vw;color:#6b7280;font-size:14px}
@media (max-width:760px){.hero{grid-template-columns:1fr;padding:32px 20px}h1{font-size:36px}.features{grid-template-columns:1fr;padding:40px 20px}nav{padding:14px 20px}nav ul{gap:10px}.hero img{order:-1}
${d.has("cta_below_fold") ? "" : ""}}
</style></head><body>
<nav><span class="logo">${b.name}</span><ul${navClass}><li><a href="#features">Features</a></li><li><a href="#pricing">Pricing</a></li><li><a href="#signup">Log in</a></li></ul></nav>
<section class="hero"><div>
<h1${tag("vague_headline")}>${d.has("vague_headline") ? b.vagueHeadline : b.headline}</h1>
<p class="sub"${tag("jargon_sub")}>${d.has("jargon_sub") ? b.jargonSub : b.sub}</p>
${wall}${heroCtas}</div>${heroImg}</section>
<section class="features" id="features">${b.features.map(([h, p]) => `<div><h3>${h}</h3><p>${p}</p></div>`).join("")}</section>
${proof}
${d.has("cta_below_fold") ? `<div style="padding:24px 6vw;text-align:center"${tag("cta_below_fold")}>${btn(b.cta)}</div>` : ""}
<section class="signup" id="signup"><h2>${d.has("vague_headline") ? "Get started today" : b.cta}</h2>
<form onsubmit="return false"${d.has("long_form") ? tag("long_form") : ""}>${formFields.map((f) => `<input aria-label="${f}" placeholder="${f}">`).join("")}<button class="btn primary">${b.cta}</button></form>
<p id="pricing" style="color:#cbd5e1;font-size:15px;margin-top:18px">${b.price}</p></section>
<footer>&copy; 2026 ${b.name}. A test page for FrictionLens evals.</footer>
</body></html>`;
}

const manifest: { page: string; brand: string; variant: string; defects: DefectId[] }[] = [];
mkdirSync("evals/pages", { recursive: true });
for (const b of BRANDS) {
  for (const v of VARIANTS) {
    const file = `${b.slug}-${v.id}.html`;
    writeFileSync(`evals/pages/${file}`, page(b, new Set(v.defects)));
    manifest.push({ page: file, brand: b.slug, variant: v.id, defects: v.defects });
  }
}
writeFileSync("evals/pages/manifest.json", JSON.stringify(manifest, null, 2));
console.log(`Wrote ${manifest.length} pages (${manifest.reduce((s, m) => s + m.defects.length, 0)} planted defects) to evals/pages/`);
