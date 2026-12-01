// Planted defect catalogue, shared by the page builder and the scorer.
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
