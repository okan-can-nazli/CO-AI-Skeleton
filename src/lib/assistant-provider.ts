import "server-only";
import type { C3Scaffold } from "@/lib/c3-policy";

export type ProviderRequest = { text: string; model: string; signal: AbortSignal; directAnswer: boolean; scaffold: C3Scaffold | null };
export type ProviderResult = { text: string; status: "completed"; metadata: { model: string; synthetic: true } };
export type AssistantProvider = { generate(request: ProviderRequest): Promise<ProviderResult> };

// This adapter has no credential path or network call. Reserved synthetic inputs exercise failure paths.
export const fakeProvider: AssistantProvider = {
  async generate({ text, model, signal, directAnswer, scaffold }) {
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
        : scaffold?.rule === "full_document_redirect"
          ? `I can help you work through one SRS section at a time. Share a draft requirement or describe the part you are working on. ${scaffold.verificationPrompt}`
          : scaffold?.rule === "draft_first"
            ? `Start with your own draft requirement or explain the problem you want to solve. ${scaffold.verificationPrompt}`
            : scaffold?.rule === "partial_example"
              ? `Partial example: "The system shall notify [actor] when [event] ..." Fill in the outcome and constraints for your scenario. ${scaffold.verificationPrompt}`
              : scaffold?.rule === "hint"
                ? `Hint: identify the actor, trigger, and observable outcome before writing the requirement. ${scaffold.verificationPrompt}`
                : `What actor and outcome would your requirement describe? ${scaffold?.verificationPrompt ?? ""}`,
      status: "completed",
      metadata: { model, synthetic: true },
    };
  },
};
