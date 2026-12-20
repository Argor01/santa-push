import { useCallback, useEffect, useState } from "react";
import {
  deleteSubscription,
  getVapidPublicKey,
  saveSubscription,
} from "./api";

const isPushSupported =
  "serviceWorker" in navigator &&
  "PushManager" in window &&
  "Notification" in window;

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) {
    bytes[i] = raw.charCodeAt(i);
  }
  return bytes;
}

export function usePushNotifications() {
  const [subscription, setSubscription] = useState<PushSubscription | null>(
    null
  );
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!isPushSupported) return;
    let active = true;

    navigator.serviceWorker
      .register("/sw.js")
      .then((reg) => reg.pushManager.getSubscription())
      .then((sub) => {
        if (active && Notification.permission === "granted") {
          setSubscription(sub);
        }
      })
      .catch((err) => {
        console.error("Service Worker registration failed:", err);
      });

    return () => {
      active = false;
    };
  }, []);

  const subscribe = useCallback(async () => {
    if (!isPushSupported) {
      throw new Error("Браузер не поддерживает Web Push уведомления");
    }

    if (Notification.permission === "denied") {
      throw new Error(
        "Уведомления заблокированы в настройках сайта слева от адресной строки"
      );
    }

    setLoading(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        throw new Error("Нужно разрешить уведомления в браузере");
      }

      const [publicKey, reg] = await Promise.all([
        getVapidPublicKey(),
        navigator.serviceWorker.ready,
      ]);

      const sub =
        (await reg.pushManager.getSubscription()) ||
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey),
        }));

      await saveSubscription(sub);
      setSubscription(sub);
      return sub;
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        throw new Error(
          "Push-сервис браузера недоступен (проверьте VPN или режим инкогнито)"
        );
      }
      throw err;
    } finally {
      setLoading(false);
    }
  }, []);

  const unsubscribe = useCallback(async () => {
    if (!subscription) return;

    setLoading(true);
    try {
      const { endpoint } = subscription;
      await subscription.unsubscribe();
      await deleteSubscription(endpoint).catch((err) => {
        console.error("Failed to delete subscription on server:", err);
      });
      setSubscription(null);
    } finally {
      setLoading(false);
    }
  }, [subscription]);

  return {
    isSupported: isPushSupported,
    subscription,
    loading,
    subscribe,
    unsubscribe,
  };
}