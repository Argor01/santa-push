const API_BASE = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/+$/, "");

export interface PushPayload {
  title: string;
  body: string;
  url?: string;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, init);
  const data = (await res.json().catch(() => null)) as
    | (T & { error?: string })
    | null;

  if (!res.ok) {
    throw new Error(data?.error || `Ошибка сервера (HTTP ${res.status})`);
  }

  return data as T;
}

export async function getVapidPublicKey(): Promise<string> {
  const { publicKey } = await request<{ publicKey?: string }>(
    "/api/vapid-public-key"
  );
  if (!publicKey) {
    throw new Error("На сервере не задан VAPID-ключ");
  }
  return publicKey;
}

export function saveSubscription(subscription: PushSubscription) {
  return request<{ ok: true }>("/api/subscriptions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ subscription }),
  });
}

export function deleteSubscription(endpoint: string) {
  return request<{ ok: true }>("/api/subscriptions", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ endpoint }),
  });
}

export function sendTestPush(
  subscription: PushSubscription,
  payload: PushPayload
) {
  return request<{ ok: true }>("/api/push/test", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ subscription, payload }),
  });
}