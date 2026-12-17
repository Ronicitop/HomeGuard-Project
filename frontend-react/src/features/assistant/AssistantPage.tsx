import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import {
  Bot,
  Send,
  Wrench,
  Sparkles,
  Mic,
  MicOff,
  Volume2,
  Square,
} from "lucide-react";
import { api, errorMessage, refreshData } from "../../shared/api";
import { Notice } from "../../shared/ui";

type Message = {
  role: "user" | "assistant";
  content: string;
  provider?: string;
  tools?: Array<{ name: string; arguments: Record<string, unknown> }>;
};

type SpeechRecognitionAlternativeLike = {
  transcript: string;
};

type SpeechRecognitionResultLike = {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
};

type SpeechRecognitionEventLike = {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
};

type SpeechRecognitionErrorEventLike = {
  error?: string;
};

type SpeechRecognitionInstance = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

const QUICK_PROMPTS = [
  "¿Cuál es el estado actual de mi hogar?",
  "Muéstrame los últimos eventos registrados",
  "Activa el modo ausencia (AWAY)",
  "Desarma el sistema de seguridad",
];

function getSpeechRecognitionConstructor(): SpeechRecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

function cleanTextForSpeech(markdownText: string): string {
  return String(markdownText ?? "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/^\s*(?:•|-|\*)\s+/gm, "")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\n{2,}/g, ". ")
    .replace(/\n/g, ", ")
    .trim();
}

function renderInlineMarkdown(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const tokenRegex = /(\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let lastIndex = 0;
  let match;
  let key = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      parts.push(<strong key={key++}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith("*") && token.endsWith("*")) {
      parts.push(<em key={key++}>{token.slice(1, -1)}</em>);
    } else {
      parts.push(token);
    }
    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }

  return parts;
}

function renderMessageContent(content: string): ReactNode {
  const lines = String(content ?? "").split(/\r?\n/);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      {lines.map((line, idx) => {
        if (!line.trim()) {
          return <div key={idx} style={{ height: 6 }} />;
        }
        const bulletMatch = line.match(/^(\s*(?:•|-|\*)\s+)(.*)$/);
        if (bulletMatch) {
          const cleanPrefix = bulletMatch[1].replace(/^\s*\*\s+/, "• ");
          return (
            <div key={idx} style={{ paddingLeft: 8 }}>
              <span>{cleanPrefix}</span>
              {renderInlineMarkdown(bulletMatch[2])}
            </div>
          );
        }
        return <div key={idx}>{renderInlineMarkdown(line)}</div>;
      })}
    </div>
  );
}

export function AssistantPage() {
  const [messages, setMessages] = useState<Message[]>([
    {
      role: "assistant",
      content:
        "Hola, soy **HomeGuard AI**. Puedo consultar el estado en tiempo real de tus sensores, revisar alertas recientes o cambiar el modo de seguridad por ti. ¿En qué te ayudo?",
    },
  ]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  const [listening, setListening] = useState(false);
  const [autoSpeak, setAutoSpeak] = useState(false);
  const [speakingIndex, setSpeakingIndex] = useState<number | null>(null);

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const speechSupported = Boolean(getSpeechRecognitionConstructor());
  const ttsSupported =
    typeof window !== "undefined" && "speechSynthesis" in window;

  function stopSpeaking() {
    if (!ttsSupported) return;
    window.speechSynthesis.cancel();
    setSpeakingIndex(null);
  }

  function speakText(text: string, index: number | null = null) {
    if (!ttsSupported) {
      setError("Este navegador no soporta lectura en voz alta (TTS).");
      return;
    }
    const plain = cleanTextForSpeech(text);
    if (!plain) return;

    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(plain);
    utterance.lang = "es-ES";
    utterance.rate = 1.0;

    utterance.onstart = () => {
      setSpeakingIndex(index);
    };
    utterance.onend = () => {
      setSpeakingIndex(null);
    };
    utterance.onerror = () => {
      setSpeakingIndex(null);
    };

    window.speechSynthesis.speak(utterance);
  }

  function toggleListening() {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }

    const SpeechRec = getSpeechRecognitionConstructor();
    if (!SpeechRec) {
      setError(
        "El reconocimiento de voz no está disponible en este navegador. Prueba en Chrome o Edge.",
      );
      return;
    }

    stopSpeaking();
    setError("");

    const recognition = new SpeechRec();
    recognition.lang = "es-ES";
    recognition.interimResults = true;
    recognition.continuous = false;

    const baseText = input.trim() ? `${input.trim()} ` : "";

    recognition.onresult = (event: SpeechRecognitionEventLike) => {
      let transcript = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        transcript += event.results[i][0]?.transcript ?? "";
      }
      setInput(`${baseText}${transcript}`.trimStart());
    };

    recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
      setListening(false);
      if (event.error === "not-allowed") {
        setError("Permiso de micrófono denegado en el navegador.");
      } else if (event.error && event.error !== "no-speech") {
        setError(`Error de dictado por voz: ${event.error}`);
      }
    };

    recognition.onend = () => {
      setListening(false);
    };

    recognitionRef.current = recognition;
    setListening(true);
    try {
      recognition.start();
    } catch {
      setListening(false);
      setError("No se pudo iniciar el micrófono.");
    }
  }

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  async function sendMessage(text: string) {
    const clean = text.trim();
    if (!clean || sending) return;

    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
    }
    stopSpeaking();

    const nextHistory: Message[] = [
      ...messages,
      { role: "user", content: clean },
    ];
    setMessages(nextHistory);
    setInput("");
    setError("");
    setSending(true);

    try {
      const response = await api.post<{
        reply: string;
        provider: string;
        tools_executed: Array<{
          name: string;
          arguments: Record<string, unknown>;
        }>;
      }>("/assistant/chat", {
        message: clean,
        history: nextHistory.slice(-10).map((m) => ({
          role: m.role,
          content: m.content,
        })),
      });

      const nextMessages: Message[] = [
        ...nextHistory,
        {
          role: "assistant",
          content: response.reply,
          provider: response.provider,
          tools: response.tools_executed,
        },
      ];
      setMessages(nextMessages);

      if (autoSpeak && response.reply) {
        speakText(response.reply, nextMessages.length - 1);
      }

      if (response.tools_executed?.length > 0) {
        refreshData();
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSending(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void sendMessage(input);
  }

  return (
    <div className="page-stack" style={{ maxWidth: 920 }}>
      <div className="page-header">
        <div>
          <span className="eyebrow">INTELIGENCIA ARTIFICIAL · AGENTE AUTÓNOMO</span>
          <h1>Asistente HomeGuard AI</h1>
          <p className="muted">
            Consulta telemetría, diagnostica incidentes y ejecuta acciones sobre tu hogar mediante lenguaje natural o voz.
          </p>
        </div>

        {ttsSupported && (
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button
              type="button"
              className={`btn ${autoSpeak ? "btn-primary" : "btn-secondary"}`}
              style={{ fontSize: 13 }}
              onClick={() => {
                const next = !autoSpeak;
                setAutoSpeak(next);
                if (!next) stopSpeaking();
              }}
            >
              <Volume2 size={15} style={{ marginRight: 6 }} />
              {autoSpeak ? "Leer respuestas: ON" : "Leer respuestas"}
            </button>

            {speakingIndex !== null && (
              <button
                type="button"
                className="btn btn-secondary"
                style={{ fontSize: 13 }}
                onClick={stopSpeaking}
              >
                <Square size={14} style={{ marginRight: 6 }} />
                Detener
              </button>
            )}
          </div>
        )}
      </div>

      {error && <Notice tone="error">{error}</Notice>}

      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: 8,
          marginBottom: 12,
        }}
      >
        {QUICK_PROMPTS.map((prompt) => (
          <button
            key={prompt}
            type="button"
            className="btn btn-secondary"
            style={{ fontSize: 13 }}
            disabled={sending}
            onClick={() => void sendMessage(prompt)}
          >
            <Sparkles size={14} style={{ marginRight: 6 }} />
            {prompt}
          </button>
        ))}
      </div>

      <div
        className="card"
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 14,
          minHeight: 380,
          maxHeight: 520,
          overflowY: "auto",
          padding: 20,
        }}
      >
        {messages.map((msg, idx) => {
          const isSpeakingThis = speakingIndex === idx;
          return (
            <div
              key={idx}
              style={{
                alignSelf: msg.role === "user" ? "flex-end" : "flex-start",
                maxWidth: "82%",
                background:
                  msg.role === "user" ? "var(--accent, #166534)" : "#f4f6f5",
                color: msg.role === "user" ? "#ffffff" : "#18221d",
                padding: "12px 16px",
                borderRadius: 14,
                whiteSpace: "pre-wrap",
                lineHeight: 1.5,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  fontSize: 12,
                  opacity: 0.8,
                  marginBottom: 4,
                  fontWeight: 600,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  {msg.role === "assistant" && <Bot size={14} />}
                  <span>{msg.role === "user" ? "Tú" : "HomeGuard AI"}</span>
                  {msg.provider && (
                    <span
                      style={{
                        marginLeft: 4,
                        padding: "1px 6px",
                        borderRadius: 6,
                        background: "rgba(0,0,0,0.08)",
                        fontSize: 11,
                      }}
                    >
                      {msg.provider}
                    </span>
                  )}
                </div>

                {msg.role === "assistant" && ttsSupported && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{
                      padding: "2px 8px",
                      fontSize: 11,
                      lineHeight: 1.2,
                    }}
                    onClick={() =>
                      isSpeakingThis
                        ? stopSpeaking()
                        : speakText(msg.content, idx)
                    }
                    title={isSpeakingThis ? "Detener lectura" : "Leer en voz alta"}
                  >
                    {isSpeakingThis ? (
                      <>
                        <Square size={11} style={{ marginRight: 4 }} />
                        Detener
                      </>
                    ) : (
                      <>
                        <Volume2 size={11} style={{ marginRight: 4 }} />
                        Escuchar
                      </>
                    )}
                  </button>
                )}
              </div>

              <div>{renderMessageContent(msg.content)}</div>

              {msg.tools && msg.tools.length > 0 && (
                <div
                  style={{
                    marginTop: 8,
                    paddingTop: 6,
                    borderTop: "1px solid rgba(0,0,0,0.08)",
                    fontSize: 12,
                    display: "flex",
                    flexWrap: "wrap",
                    gap: 6,
                  }}
                >
                  {msg.tools.map((t, i) => (
                    <span
                      key={i}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                        background: "#e6efe9",
                        color: "#14532d",
                        padding: "2px 8px",
                        borderRadius: 999,
                      }}
                    >
                      <Wrench size={12} />
                      Tool: <code>{t.name}</code>
                    </span>
                  ))}
                </div>
              )}
            </div>
          );
        })}
        {sending && (
          <div className="muted" style={{ fontSize: 13 }}>
            El agente está consultando herramientas del hogar...
          </div>
        )}
      </div>

      <form
        onSubmit={handleSubmit}
        style={{ display: "flex", gap: 10, marginTop: 12 }}
      >
        <button
          type="button"
          className={`btn ${listening ? "btn-primary" : "btn-secondary"}`}
          disabled={sending || !speechSupported}
          onClick={toggleListening}
          title={
            speechSupported
              ? listening
                ? "Detener dictado"
                : "Dictar por voz"
              : "Dictado no soportado en este navegador"
          }
        >
          {listening ? <MicOff size={16} /> : <Mic size={16} />}
        </button>

        <input
          className="input"
          style={{ flex: 1 }}
          placeholder={
            listening
              ? "Escuchando... habla ahora"
              : "Escribe o dicta una consulta (ej. ¿Qué pasó hoy? o Activa modo ausencia)..."
          }
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={sending}
        />
        <button
          type="submit"
          className="btn btn-primary"
          disabled={sending || !input.trim()}
        >
          <Send size={16} style={{ marginRight: 6 }} />
          Enviar
        </button>
      </form>
    </div>
  );
}