import "server-only";

export type ProviderRequest = { text: string; model: string; signal: AbortSignal; directAnswer: boolean };
export type ProviderResult = { text: string; status: "completed"; metadata: { model: string; synthetic: true } };
export type AssistantProvider = { generate(request: ProviderRequest): Promise<ProviderResult> };

// This adapter has no credential path or network call. Reserved synthetic inputs exercise failure paths.
export const fakeProvider: AssistantProvider = {
  async generate({ text, model, signal, directAnswer }) {
    if (text === "[synthetic:timeout]") {
      await new Promise<never>((_resolve, reject) => {
        if (signal.aborted) return reject(signal.reason);
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    }
    if (signal.aborted) throw signal.reason;
    if (text === "[synthetic:invalid]") {
      return { text: "", status: "completed", metadata: { model, synthetic: true } };
    }
    return {
      text: directAnswer
        ? "Suggested SRS text: The system shall allow students to request available university rooms and shall allow authorized facilities staff to approve or reject booking requests."
        : `Synthetic assistant reply for: ${text}`,
      status: "completed",
      metadata: { model, synthetic: true },
    };
  },
};
