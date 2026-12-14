export const SRS_WRITING_GUIDE: Record<string, readonly string[]> = {
  introduction: [
    "State the purpose, intended readers, scope, and explicit exclusions.",
    "Define important terms and separate scenario facts from your assumptions.",
  ],
  "overall-description": [
    "Name each actor and describe the main workflow from request to outcome.",
    "List relevant data, constraints, dependencies, and unresolved decisions.",
  ],
  "functional-requirements": [
    "Write one observable behavior per requirement with a unique ID and clear actor or trigger.",
    "Cover normal flow and failure cases; make each statement testable.",
  ],
  "external-interfaces": [
    "Describe only interfaces needed by the scenario; state exchanged data and expected behavior.",
    "If an external service is unspecified, mark it as an assumption rather than a fact.",
  ],
  "nonfunctional-requirements": [
    "Use measurable targets with a condition and a verification method.",
    "Consider performance, accessibility, security, and reliability where relevant.",
  ],
};
