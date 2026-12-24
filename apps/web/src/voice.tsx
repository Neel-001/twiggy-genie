import { useEffect, useRef, useState } from "react";

type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult:
    | ((event: {
        results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
      }) => void)
    | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

const browser = window as Window & {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};

export function VoiceControls({
  busy,
  onTranscript,
  reply,
  language,
  onLanguageChange,
}: {
  busy: boolean;
  onTranscript: (text: string) => void;
  reply: string;
  language: string;
  onLanguageChange: (value: string) => void;
}) {
  const [status, setStatus] = useState("");
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const capture = useRef<Recognition | null>(null);
  const speech = useRef<SpeechSynthesisUtterance | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const RecognitionType =
    browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
  const synthesis =
    typeof window.SpeechSynthesisUtterance === "function"
      ? window.speechSynthesis
      : undefined;

  useEffect(
    () => () => {
      clearTimeout(timer.current);
      if (capture.current) {
        capture.current.onresult = null;
        capture.current.onerror = null;
        capture.current.onend = null;
        capture.current.abort();
        capture.current = null;
      }
      if (speech.current) {
        speech.current.onend = null;
        speech.current.onerror = null;
        synthesis?.cancel();
        speech.current = null;
      }
    },
    [synthesis],
  );

  function stopPlayback() {
    if (!speech.current) return;
    speech.current.onend = null;
    speech.current.onerror = null;
    speech.current = null;
    synthesis?.cancel();
    setSpeaking(false);
  }

  function record() {
    if (!RecognitionType || capture.current || busy) return;
    stopPlayback();
    let recognition: Recognition;
    try {
      recognition = new RecognitionType();
    } catch {
      setStatus("Could not start the microphone. You can type your message.");
      return;
    }
    capture.current = recognition;
    recognition.lang = language;
    recognition.continuous = false;
    recognition.interimResults = false;
    const finish = (message: string) => {
      if (capture.current !== recognition) return;
      clearTimeout(timer.current);
      capture.current = null;
      recognition.onresult = null;
      recognition.onend = null;
      recognition.onerror = null;
      setListening(false);
      setStatus(message);
    };
    recognition.onresult = ({ results }) => {
      if (capture.current !== recognition) return;
      const text = Array.from(results)
        .filter((result) => result.isFinal)
        .map((result) => result[0].transcript.trim())
        .filter(Boolean)
        .join(" ");
      if (!text) return;
      finish("Transcript added to the message. Review it before sending.");
      onTranscript(text);
      recognition.stop();
    };
    recognition.onerror = ({ error }) =>
      finish(
        error === "not-allowed" || error === "service-not-allowed"
          ? "Microphone permission is unavailable. You can type your message."
          : error === "no-speech"
            ? "No speech detected. Try the microphone again or type your message."
            : "Voice input is unavailable. You can type your message.",
      );
    recognition.onend = () =>
      finish(
        "Listening ended without a transcript. Try again or type your message.",
      );
    try {
      setStatus("Listening…");
      setListening(true);
      recognition.start();
      timer.current = setTimeout(() => {
        finish("Listening timed out. Try again or type your message.");
        recognition.abort();
      }, 18_000);
    } catch {
      finish("Could not start the microphone. You can type your message.");
    }
  }

  function play() {
    if (!synthesis || !reply || listening || busy) return;
    stopPlayback();
    const utterance = new SpeechSynthesisUtterance(reply);
    utterance.lang = language;
    speech.current = utterance;
    utterance.onend = () => {
      if (speech.current !== utterance) return;
      speech.current = null;
      setSpeaking(false);
    };
    utterance.onerror = () => {
      if (speech.current !== utterance) return;
      speech.current = null;
      setSpeaking(false);
      setStatus("Reply playback is unavailable. The reply is still in chat.");
    };
    setSpeaking(true);
    setStatus("");
    try {
      synthesis.speak(utterance);
    } catch {
      stopPlayback();
      setStatus("Reply playback is unavailable. The reply is still in chat.");
    }
  }

  return (
    <div className="voice-controls">
      <div className="voice-actions">
        {(RecognitionType || synthesis) && (
          <label>
            Voice language
            <select
              value={language}
              disabled={busy || listening || speaking}
              onChange={(event) => onLanguageChange(event.target.value)}
            >
              <option value="en-IN">English (India)</option>
              <option value="hi-IN">Hindi (India)</option>
            </select>
          </label>
        )}
        {RecognitionType ? (
          listening ? (
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setStatus("Finishing transcription…");
                capture.current?.stop();
              }}
            >
              Stop listening
            </button>
          ) : (
            <button
              type="button"
              className="secondary"
              disabled={busy}
              aria-describedby="voice-privacy"
              onClick={record}
            >
              Use microphone
            </button>
          )
        ) : (
          <span className="fine">
            Voice input is unavailable in this browser. Type your message.
          </span>
        )}
        {synthesis &&
          (speaking ? (
            <button type="button" className="quiet" onClick={stopPlayback}>
              Mute reply
            </button>
          ) : (
            <button
              type="button"
              className="quiet"
              disabled={!reply || busy || listening}
              onClick={play}
            >
              Read reply aloud
            </button>
          ))}
      </div>
      {RecognitionType && (
        <p id="voice-privacy" className="fine">
          Your browser may process speech online. Twiggy receives only text you
          send.
        </p>
      )}
      {status && (
        <p className="fine" role="status">
          {status}
        </p>
      )}
    </div>
  );
}
