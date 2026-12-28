"use client";

import { useState } from "react";
import { copyText } from "@/lib/client";
import { externalPrompt } from "@/lib/prompt";
import { MAX_TRANSCRIPT_BYTES, parseTranscript, TRANSCRIPT_ACCEPT, wordCount } from "@/lib/transcript";
import { AutoTextarea } from "./fields";

export type Source =
  | { kind: "text"; raw: string; sensitive: boolean }
  | { kind: "audio"; file: File; sensitive: boolean }
  | { kind: "blank"; raw: string; sensitive: boolean };

/** For sermons that didn't arrive by themselves. */
export function StartAnother({ onStart }: { onStart: (source: Source) => void }) {
  const [raw, setRaw] = useState("");
  const [audio, setAudio] = useState<File | null>(null);
  const [sensitive, setSensitive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const text = raw.trim() ? parseTranscript(raw) : "";

  async function choose(file: File | undefined) {
    if (!file) return;
    setError(null);
    if (/^audio\//.test(file.type) || /\.(mp3|m4a|wav)$/i.test(file.name)) {
      setAudio(file);
      setRaw("");
      return;
    }
    if (file.size > MAX_TRANSCRIPT_BYTES) return setError(`"${file.name}" is too big to be a transcript.`);
    const content = await file.text().catch(() => "");
    // Word and PDF files read as binary noise, which would waste a draft.
    if (!content.trim() || content.includes("\u0000") || content.startsWith("%PDF")) {
      return setError(`Can't read "${file.name}". Use a .txt, .vtt or .srt file, or an mp3.`);
    }
    setAudio(null);
    setRaw(content);
  }

  return (
    <details className="card">
      <summary>Use a different recording or transcript</summary>

      <div className="field">
        <label htmlFor="source-file">Choose a file</label>
        <p className="hint">A transcript (.vtt, .srt, .txt) or the recording (.mp3, .m4a, .wav).</p>
        <input
          id="source-file"
          type="file"
          accept={`${TRANSCRIPT_ACCEPT},audio/*,.mp3,.m4a,.wav`}
          onChange={(e) => void choose(e.target.files?.[0])}
        />
        {audio && (
          <p className="muted">
            {audio.name}, {(audio.size / 1048576).toFixed(0)} MB
          </p>
        )}
      </div>

      {!audio && (
        <div className="field">
          <label htmlFor="source-text">Or paste the transcript</label>
          <AutoTextarea id="source-text" className="transcript" value={raw} onChange={setRaw} />
          {text && <p className="muted">{wordCount(text).toLocaleString()} words</p>}
        </div>
      )}

      <label className="check">
        <input type="checkbox" checked={sensitive} onChange={(e) => setSensitive(e.target.checked)} />
        <span>
          This sermon deals with something painful
          <span className="hint">The AI writes a short, careful recap and leaves the questions to you.</span>
        </span>
      </label>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="actions">
        <button
          type="button"
          onClick={() => {
            if (audio) onStart({ kind: "audio", file: audio, sensitive });
            else if (text) onStart({ kind: "text", raw, sensitive });
            else setError("Choose a file or paste the transcript first.");
          }}
        >
          Write the draft
        </button>
        <button type="button" className="secondary" onClick={() => onStart({ kind: "blank", raw, sensitive })}>
          Write it myself
        </button>
      </div>
      {text && (
        <p className="muted">
          AI not working?{" "}
          <button
            type="button"
            className="link"
            onClick={async () => {
              if (await copyText(externalPrompt(text))) {
                setCopied(true);
                setTimeout(() => setCopied(false), 2500);
              } else setError("Couldn't copy. Your browser may be blocking the clipboard.");
            }}
          >
            {copied ? "Copied" : "Copy the instructions and transcript"}
          </button>{" "}
          into another AI, then choose “Write it myself” and paste its answer.
        </p>
      )}
    </details>
  );
}
