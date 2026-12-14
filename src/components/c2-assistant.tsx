"use client";

import { useEffect, useState } from "react";

type Message = { id: string; role: "user" | "assistant"; text: string; timestamp: string };
type Decision = { replyId: string; action: "accept" | "reject" | "revise"; srsRevision: number };

export function C2Assistant({ runId, condition = "C2" }: { runId: string; condition?: "C2" | "C3" }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [question, setQuestion] = useState("");
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState("");
  const [hintLevel, setHintLevel] = useState<0 | 1 | 2>(1);
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});
  const [decisionPending, setDecisionPending] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/assistant", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Conversation could not be loaded.");
        return response.json() as Promise<{ messages: Message[] }>;
      })
      .then((data) => setMessages((current) => {
        const loadedIds = new Set(data.messages.map((message) => message.id));
        return [...data.messages, ...current.filter((message) => !loadedIds.has(message.id))];
      }))
      .catch(() => { if (!controller.signal.aborted) setNotice("Conversation could not be loaded."); });
    fetch("/api/suggestions/decisions", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Decisions could not be loaded.");
        return response.json() as Promise<{ decisions: Decision[] }>;
      })
      .then((data) => setDecisions(Object.fromEntries(data.decisions.map((decision) => [decision.replyId, decision]))))
      .catch(() => { if (!controller.signal.aborted) setNotice("Decisions could not be loaded."); });
    return () => controller.abort();
  }, [runId]);

  const send = async () => {
    const text = question.trim();
    if (!text || sending) return;
    setSending(true);
    setNotice("");
    setQuestion("");
    try {
      const response = await fetch("/api/assistant", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ version: 1, taskRunId: runId, clientMessageId: crypto.randomUUID(), text,
          ...(condition === "C3" ? { hintLevel } : {}) }),
      });
      const data = await response.json() as {
        userMessage?: Message; assistantMessage?: Message; error?: { message: string };
      };
      setMessages((current) => [
        ...current,
        ...(data.userMessage ? [data.userMessage] : [{ id: crypto.randomUUID(), role: "user" as const, text, timestamp: new Date().toISOString() }]),
        ...(data.assistantMessage ? [data.assistantMessage] : []),
      ]);
      if (!response.ok) setNotice(data.error?.message ?? "Assistant unavailable. Please retry.");
    } catch {
      setQuestion(text);
      setNotice("Assistant unavailable. Please retry.");
    } finally { setSending(false); }
  };

  const decide = async (replyId: string, action: Decision["action"]) => {
    if (decisionPending || decisions[replyId]) return;
    setDecisionPending(replyId);
    setNotice("");
    try {
      const response = await fetch("/api/suggestions/decisions", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ version: 1, taskRunId: runId, replyId, action }),
      });
      const data = await response.json() as { decision?: Decision; error?: string };
      if (!response.ok || !data.decision) throw new Error(data.error ?? "Decision could not be saved.");
      setDecisions((current) => ({ ...current, [replyId]: data.decision! }));
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Decision could not be saved.");
    } finally { setDecisionPending(null); }
  };

  return (
    <section aria-label="AI assistant" className="mb-7 border-b border-[#e1e6ed] pb-7">
      <h2 className="text-lg font-semibold text-[#172f51]">AI assistant</h2>
      <p className="mt-1 text-xs text-[#667085]">{condition === "C3"
        ? "Share your draft or reasoning. Choose a hint level; complete documents are unavailable. Check each idea against your scenario."
        : "Ask for direct SRS suggestions. Review any suggestion before using it in your document."}</p>
      <div aria-live="polite" className="mt-4 max-h-80 space-y-3 overflow-y-auto" data-testid="assistant-messages">
        {messages.map((message) => (
          <article className="rounded-md bg-[#f6f8fb] p-3 text-sm" data-testid={`assistant-${message.role}-message`} key={message.id}>
            <p className="mb-1 text-[10px] font-semibold uppercase text-[#667085]">{message.role === "user" ? "You" : "AI assistant"}</p>
            <p className="whitespace-pre-wrap">{message.text}</p>
            {message.role === "assistant" ? <div className="mt-3 border-t border-[#e1e6ed] pt-2">
              {decisions[message.id] ? <p className="text-xs text-[#526277]" data-testid="suggestion-decision">
                Decision: {decisions[message.id].action} · SRS revision {decisions[message.id].srsRevision}
              </p> : <div className="flex flex-wrap gap-2" aria-label="Suggestion decision">
                {(["accept", "reject", "revise"] as const).map((action) =>
                  <button className="rounded border border-[#aab8ca] bg-white px-2 py-1 text-xs text-[#172f51] disabled:opacity-50"
                    disabled={decisionPending !== null} key={action} onClick={() => void decide(message.id, action)}
                    type="button" aria-label={`${action} suggestion`}>{action[0].toUpperCase() + action.slice(1)}</button>)}
              </div>}
            </div> : null}
          </article>
        ))}
      </div>
      {notice ? <p className="mt-3 text-xs text-[#b42318]" role="status">{notice}</p> : null}
      <label className="mt-4 block text-xs font-semibold" htmlFor="assistant-question">Ask for SRS help</label>
      <textarea id="assistant-question" className="mt-2 w-full rounded-md border border-[#d7dee8] p-3 text-sm" maxLength={4000}
        rows={3} value={question} onChange={(event) => setQuestion(event.target.value)} />
      {condition === "C3" ? <label className="mt-3 block text-xs font-semibold" htmlFor="assistant-hint-level">Hint level
        <select id="assistant-hint-level" className="mt-2 block w-full rounded-md border border-[#d7dee8] p-2 text-sm"
          value={hintLevel} onChange={(event) => setHintLevel(Number(event.target.value) as 0 | 1 | 2)}>
          <option value={0}>Reasoning prompt</option>
          <option value={1}>Hint</option>
          <option value={2}>Partial example</option>
        </select>
      </label> : null}
      <button className="mt-2 rounded-md bg-[#172f51] px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
        disabled={sending || !question.trim()} onClick={() => void send()} type="button">{sending ? "Sending…" : "Send"}</button>
    </section>
  );
}
