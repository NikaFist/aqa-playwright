// Запрос из одного сервиса в другой («синхронный» вызов по HTTP).
// Сам передаёт X-Request-Id — чтобы запрос был виден в логах обоих сервисов под одним номером.
import { urlOf, type ServiceName } from "./config.ts";
import { currentRequestId } from "./log.ts";

export class ServiceUnavailable extends Error {
  constructor(public service: string, reason: string) { super(`${service} недоступен: ${reason}`); }
}

export async function callService<T = any>(service: ServiceName, path: string,
  init: { method?: string; body?: unknown; timeoutMs?: number } = {}): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = { "X-Request-Id": currentRequestId() ?? "", "X-Caller": process.env.SERVICE_NAME ?? "" };
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  let res: Response;
  try {
    res = await fetch(`${urlOf(service)}${path}`, {
      method: init.method ?? (init.body !== undefined ? "POST" : "GET"), headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(init.timeoutMs ?? 3000),
    });
  } catch (e) {
    throw new ServiceUnavailable(service, (e as Error).name === "TimeoutError" ? "таймаут" : "нет связи");
  }
  if (res.status >= 500) throw new ServiceUnavailable(service, `ответ ${res.status}`);
  const text = await res.text();
  let data: unknown = text;
  try { data = JSON.parse(text); } catch { /* не JSON — оставляем текст */ }
  return { status: res.status, data: data as T };
}
