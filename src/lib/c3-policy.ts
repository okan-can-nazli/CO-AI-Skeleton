export type HintLevel = 0 | 1 | 2;
export type C3Rule = "full_document_redirect" | "draft_first" | "reasoning_prompt" | "hint" | "partial_example";
export type C3Scaffold = {
  rule: C3Rule;
  scaffoldType: "elicitation" | "hint" | "partial_example";
  requestClassification: "full_document" | "srs_help";
  planPresent: boolean;
  verificationPrompt: string;
  fallbackLevel: HintLevel;
  level: HintLevel;
};

// Synthetic C3 policy v1. The SRS requires this order to be pinned, but does not
// prescribe exact classifiers or numeric levels. Level 3 is deliberately absent.
const FULL_DOCUMENT = /\b(full|complete|entire|whole)\b.{0,80}\b(document|srs|specification)\b|\b(document|srs|specification)\b.{0,80}\b(full|complete|entire|whole)\b/i;
const VERIFICATION_PROMPT = "How would you justify this choice and verify it against the project scenario?";

export function selectC3Scaffold(text: string, planPresent: boolean, requestedLevel: HintLevel): C3Scaffold {
  const requestClassification = FULL_DOCUMENT.test(text) ? "full_document" : "srs_help";
  if (requestClassification === "full_document") return {
    rule: "full_document_redirect", scaffoldType: "elicitation", requestClassification,
    planPresent, verificationPrompt: VERIFICATION_PROMPT, fallbackLevel: 0, level: 0,
  };
  if (!planPresent) return {
    rule: "draft_first", scaffoldType: "elicitation", requestClassification,
    planPresent, verificationPrompt: VERIFICATION_PROMPT, fallbackLevel: 0, level: 0,
  };
  const rule = requestedLevel === 0 ? "reasoning_prompt" : requestedLevel === 1 ? "hint" : "partial_example";
  return {
    rule, scaffoldType: requestedLevel === 2 ? "partial_example" : requestedLevel === 1 ? "hint" : "elicitation",
    requestClassification, planPresent, verificationPrompt: VERIFICATION_PROMPT,
    fallbackLevel: requestedLevel, level: requestedLevel,
  };
}
