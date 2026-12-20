import { useState, type CSSProperties, type FormEvent } from "react";
import { sendTestPush } from "./api";
import { usePushNotifications } from "./usePushNotifications";
import "./styles.css";

interface StatusMessage {
  kind: "" | "ok" | "err";
  text: string;
}

const PRESETS = [
  {
    icon: "/icons/gift.png",
    title: "Подарок упакован",
    body: "Эльфы собрали GeForce RTX 5090, она уже летит к тебе",
  },
  {
    icon: "/icons/gingerbread.png",
    title: "Ты в списке плохих детей",
    body: "В этом году кто-то останется без подарка, так как плохо себя вел...",
  },
  {
    icon: "/icons/cocoa.png",
    title: "Пора заваривать какао",
    body: "И добавить пару маршмеллоу.",
  },
];

const BULB_COLORS = ["#d92b2b", "#f2b705", "#1f7a4d", "#4ea8de", "#ff8fa3"];
const CONFETTI_COLORS = ["#d92b2b", "#f2b705", "#1f7a4d", "#ff8fa3", "#4ea8de"];

const FLAKES = Array.from({ length: 30 }, (_, i) => ({
  glyph: i % 6 === 0,
  style: {
    "--x": `${(i * 37 + 13) % 100}%`,
    "--size": `${4 + ((i * 13) % 5)}px`,
    "--dur": `${10 + ((i * 7) % 12)}s`,
    "--delay": `${-((i * 5) % 21)}s`,
    "--op": `${0.3 + ((i * 17) % 55) / 100}`,
    "--drift": `${(i % 2 ? 1 : -1) * (30 + ((i * 11) % 70))}px`,
    fontSize: `${13 + ((i * 7) % 11)}px`,
  } as CSSProperties,
}));

function errorText(err: unknown, fallback: string) {
  return err instanceof Error && err.message ? err.message : fallback;
}

export function App() {
  const { isSupported, subscription, loading, subscribe, unsubscribe } =
    usePushNotifications();
  const [title, setTitle] = useState(PRESETS[0].title);
  const [body, setBody] = useState(PRESETS[0].body);
  const [status, setStatus] = useState<StatusMessage>({ kind: "", text: "" });
  const [sending, setSending] = useState(false);
  const [burst, setBurst] = useState(0);

  async function handleToggleSubscription() {
    if (loading) return;
    setStatus({ kind: "", text: "" });

    try {
      if (subscription) {
        await unsubscribe();
        setStatus({ kind: "ok", text: "Пуши отключены" });
      } else {
        await subscribe();
        setStatus({ kind: "ok", text: "Пуши включены 🎅" });
      }
    } catch (err) {
      setStatus({
        kind: "err",
        text: errorText(err, "Не удалось обновить подписку"),
      });
    }
  }

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    if (sending) return;

    const trimmedTitle = title.trim();
    const trimmedBody = body.trim();
    if (!trimmedTitle || !trimmedBody) {
      setStatus({
        kind: "err",
        text: "Заполните заголовок и текст уведомления",
      });
      return;
    }

    if (!subscription) {
      setStatus({
        kind: "err",
        text: isSupported
          ? "Сначала нажмите «Включить пуши»"
          : "Браузер не поддерживает Web Push уведомления",
      });
      return;
    }

    setSending(true);
    setStatus({ kind: "", text: "Отправляем..." });

    try {
      await sendTestPush(subscription, {
        title: trimmedTitle,
        body: trimmedBody,
        url: "/",
      });
      setStatus({ kind: "ok", text: "Тестовый пуш отправлен, йо-хо-хо 🎅" });
      setBurst((b) => b + 1);
    } catch (err) {
      setStatus({
        kind: "err",
        text: errorText(err, "Не удалось связаться с сервером"),
      });
    } finally {
      setSending(false);
    }
  }

  return (
    <>
      <div className="snow" aria-hidden="true">
        {FLAKES.map((f, i) => (
          <span
            key={i}
            className={f.glyph ? "flake glyph" : "flake"}
            style={f.style}
          >
            {f.glyph ? <img src="/icons/snowflake.png" alt="" /> : ""}
          </span>
        ))}
      </div>

      <div className="scene">
        <main className="card">
          <div className="garland" aria-hidden="true">
            {Array.from({ length: 12 }, (_, i) => (
              <i
                key={i}
                className="bulb"
                style={
                  {
                    "--c": BULB_COLORS[i % BULB_COLORS.length],
                    "--i": i,
                  } as CSSProperties
                }
              />
            ))}
          </div>

          <div className="col">
            <header className="card-header">
              <h1>
                <img className="px-icon" src="/icons/candy-cane.png" alt="" />
                Пуши от Санты
              </h1>
            </header>

            <div className="presets">
              {PRESETS.map((p) => (
                <button
                  key={p.title}
                  type="button"
                  className={title === p.title ? "preset active" : "preset"}
                  onClick={() => {
                    setTitle(p.title);
                    setBody(p.body);
                  }}
                >
                  <img className="px-icon" src={p.icon} alt="" />
                  {p.title}
                </button>
              ))}
            </div>

            <div className="preview">
              <span className="avatar">
                <img className="px-icon" src="/icons/bell.png" alt="" />
              </span>
              <span className="text">
                <strong>{title || "Заголовок"}</strong>
                <span>{body || "Текст уведомления"}</span>
              </span>
              <span className="when">только что</span>
            </div>
          </div>

          <form className="col col-right" onSubmit={handleSend}>
            <div>
              <label className="field-label" htmlFor="push-title">
                Заголовок
              </label>
              <input
                id="push-title"
                maxLength={100}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>

            <div>
              <label className="field-label" htmlFor="push-body">
                Текст уведомления
              </label>
              <textarea
                id="push-body"
                maxLength={300}
                value={body}
                onChange={(e) => setBody(e.target.value)}
              />
            </div>

            <div className="actions">
              <button
                type="button"
                className={subscription ? "btn btn-sub is-active" : "btn btn-sub"}
                onClick={handleToggleSubscription}
                disabled={loading || !isSupported}
              >
                <img
                  className="px-icon icon-bell"
                  src="/icons/bell.png"
                  alt=""
                />
                {loading
                  ? "Обновляем..."
                  : subscription
                    ? "Отключить пуши"
                    : "Включить пуши"}
              </button>
              <button
                type="submit"
                className="btn btn-send"
                disabled={sending}
              >
                <img className="px-icon" src="/icons/star.png" alt="" />
                {sending ? "Отправляем..." : "Отправить"}
                <span className="shine" />
              </button>
            </div>

            <div className="status-wrap">
              {burst > 0 && (
                <span className="confetti" key={burst} aria-hidden="true">
                  {Array.from({ length: 18 }, (_, i) => (
                    <i
                      key={i}
                      style={
                        {
                          "--c": CONFETTI_COLORS[i % CONFETTI_COLORS.length],
                          "--x": `${(i - 9) * 26 + ((i % 3) - 1) * 18}px`,
                          "--y": `${70 + ((i * 37) % 90)}px`,
                          "--rot": `${(i % 2 ? 1 : -1) * (180 + i * 24)}deg`,
                          "--d": `${(i % 5) * 45}ms`,
                        } as CSSProperties
                      }
                    />
                  ))}
                </span>
              )}
              <p className={`status ${status.kind}`}>{status.text}</p>
            </div>
          </form>
        </main>
      </div>
    </>
  );
}