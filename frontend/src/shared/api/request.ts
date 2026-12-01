/* JSON-запрос к серверу. Заменяет requestJson и errorText из static/js/common.js (строки 154–181).
   Вход (cookie учителя или токен ученика) добавляет обёртка страницы. */
import { BASE } from "./base";

/** Ошибка сервера: текст — для человека, status — код ответа. */
export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

/** Текст ошибки из ответа: строка или список проверок — иначе на экране был бы «[object Object]». */
export function errorText(detail: unknown): string {
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) return detail.map((d) => (d as { msg?: string })?.msg).filter(Boolean).join("; ");
  return "";
}

export interface RequestOptions extends Omit<RequestInit, "body"> {
  /** Тело JSON — сериализуется, Content-Type ставится сам. */
  json?: unknown;
  /** Тело как есть (FormData и т. п.). */
  body?: BodyInit | null;
}

export async function requestJson<T = unknown>(path: string, options: RequestOptions = {},
                                               fallbackError = "Что-то пошло не так"): Promise<T> {
  const { json, headers: given, ...rest } = options;
  const headers: Record<string, string> = { ...(given as Record<string, string> | undefined) };
  const init: RequestInit = { ...rest, headers };
  if (json !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(json);
  }
  const response = await fetch(BASE + path, init);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(errorText((payload as { detail?: unknown }).detail) || fallbackError, response.status);
  }
  return payload as T;
}
