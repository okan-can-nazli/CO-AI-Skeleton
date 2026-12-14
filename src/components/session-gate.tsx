"use client";

import { useEffect, useState } from "react";
import { Workspace } from "@/components/workspace";

type SessionInfo = {
  notice: { version: string; text: string };
  internalTestMode: boolean;
  session: { participantId: string; condition: string; taskRunId: string } | null;
};

export function SessionGate() {
  const [info, setInfo] = useState<SessionInfo | null>(null);
  const [token, setToken] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [condition, setCondition] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    fetch("/api/session", { cache: "no-store" })
      .then((response) => response.json())
      .then(setInfo)
      .catch(() => setError("Session status could not be loaded."));
  }, []);

  if (info?.session) return <Workspace />;
  if (!info) return <main className="p-8">{error || "Loading session…"}</main>;

  const start = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setError("");
    try {
      const response = await fetch("/api/session", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, noticeAcknowledged: accepted, noticeVersion: info.notice.version,
          ...(condition ? { condition } : {}) }),
      });
      if (!response.ok) {
        const result = await response.json();
        throw new Error(result.error ?? "Session could not be started.");
      }
      const session = await response.json();
      setInfo({ ...info, session });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Session could not be started.");
    } finally { setSubmitting(false); }
  };

  return <main className="mx-auto max-w-xl p-8">
    <h1 className="text-2xl font-semibold">Synthetic participant session</h1>
    <p className="mt-4">Notice version: {info.notice.version}</p>
    <p className="mt-2">{info.notice.text}</p>
    <form onSubmit={start} className="mt-6 flex flex-col gap-4">
      <label>Issued synthetic token
        <input className="block w-full rounded border p-2" value={token}
          onChange={(event) => setToken(event.target.value)} required autoComplete="off" />
      </label>
      <label className="flex gap-2"><input type="checkbox" checked={accepted}
        onChange={(event) => setAccepted(event.target.checked)} />I acknowledge this notice.</label>
      {info.internalTestMode && <label>Internal test condition override
        <select className="block w-full rounded border p-2" value={condition}
          onChange={(event) => setCondition(event.target.value)}>
          <option value="">Use issued assignment</option><option value="C2">C2</option><option value="C3">C3</option>
        </select>
      </label>}
      {error && <p role="alert">{error}</p>}
      <button className="rounded bg-blue-700 p-2 text-white disabled:opacity-50"
        disabled={!accepted || !token.trim() || submitting}>Start session</button>
    </form>
  </main>;
}
