/* Запросы панели учителя и снимок /api/state. Заменяет loginUrl, api, sessionSwitched, reportSwitchedLogin и loadState
   из static/js/teacher.js (строки 53–103, 183–205). Сессия — cookie учителя. Снимок — один запрос TanStack Query
   ['state']: обновляется только по требованию (после изменений — reloadState(), как прежний loadState()). */
import { QueryClient, useQuery } from "@tanstack/react-query";
import { BASE } from "../../../shared/api/base";
import { ApiError, requestJson, type RequestOptions } from "../../../shared/api/request";
import type { PanelState } from "./types";

export const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: Infinity, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false } },
});

export const STATE_KEY = ["state"] as const;

/** Куда вести, когда сессия истекла: панель открыта из Telegram-бота — снова вход по подписи (?tg=1). */
export function loginUrl(base = BASE): string {
  let telegram = false;
  try { telegram = sessionStorage.getItem("zv_tg") === "1"; } catch { /* приватный режим */ }
  return `${base}/login${telegram ? "?tg=1" : ""}`;
}

/** Переход на другую страницу сайта (в тестах подменяется). */
export const go = { to(url: string) { window.location.href = url; }, reload() { window.location.reload(); } };

/** Запрос от имени учителя. Истекла сессия — на вход; отказ в правах — возможно, в другой вкладке вошли
 *  под другим логином (вход у браузера один на все вкладки): тогда панель перестраивается под него. */
export async function api<T = unknown>(path: string, options: RequestOptions = {}): Promise<T> {
  try {
    return await requestJson<T>(path, options, "Не удалось выполнить действие");
  } catch (error) {
    const status = (error as ApiError).status;
    if (status === 401) {
      go.to(loginUrl());
      throw new Error("Сессия истекла");
    }
    if (status === 403 && await sessionSwitched()) throw new Error("Вход сменился");
    throw error;
  }
}

export function stateNow(): PanelState | undefined {
  return queryClient.getQueryData<PanelState>(STATE_KEY);
}

/** В другой вкладке вошли под другим логином? Перезагружаем панель под ним и после перезагрузки объясняем. */
export async function sessionSwitched(): Promise<boolean> {
  const me = stateNow()?.me;
  if (!me) return false;
  try {
    const fresh = await requestJson<PanelState>("/api/state");
    if (fresh.me && fresh.me.id !== me.id) {
      try { sessionStorage.setItem("zv_switched", JSON.stringify({ now: fresh.me.login, was: me.login })); } catch { /* приватный режим */ }
      go.reload();
      return true;
    }
  } catch (error) {
    if ((error as ApiError).status === 401) { go.to(loginUrl()); return true; }
  }
  return false;
}

/** Сообщение после перезагрузки из-за смены входа: { was, now } или null. */
export function takeSwitchedLogin(): { was?: string; now: string } | null {
  let info: { was?: string; now?: string } | null = null;
  try {
    info = JSON.parse(sessionStorage.getItem("zv_switched") || "null");
    sessionStorage.removeItem("zv_switched");
  } catch { /* приватный режим */ }
  return info?.now ? { was: info.was, now: info.now } : null;
}

export function useStateQuery() {
  return useQuery({ queryKey: STATE_KEY, queryFn: () => api<PanelState>("/api/state") });
}

/** Перечитать снимок (после изменений). Завершается, когда новые данные уже в кеше. */
export async function reloadState(): Promise<PanelState> {
  await queryClient.refetchQueries({ queryKey: STATE_KEY, exact: true }, { throwOnError: true });
  return stateNow()!;
}

/** Поправить снимок без запроса (сервер уже принял изменение). */
export function patchState(update: (state: PanelState) => PanelState): void {
  queryClient.setQueryData<PanelState>(STATE_KEY, (old) => (old ? update(old) : old));
}
