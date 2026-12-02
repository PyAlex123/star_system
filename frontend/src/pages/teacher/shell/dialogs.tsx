/* Окна «Подтвердите действие» (#modalConfirm) и сообщение (#modalInfo). Заменяют confirmAction и showInfo из
   static/js/teacher.js (строки 128–143, 2469–2473): текст — React-содержимое, а не HTML-строка. */
import type { ReactNode } from "react";
import { create } from "zustand";
import { Modal } from "../../../shared/ui/Modal";
import { toast } from "../../../shared/ui/Toast";
import { closeMenus } from "./nav";

interface ConfirmState { title: string; text: ReactNode; button: string; onConfirm: () => unknown | Promise<unknown> }
interface InfoState { title: string; body: ReactNode }

export const useDialogs = create<{ confirm: ConfirmState | null; info: InfoState | null }>(() => ({ confirm: null, info: null }));

/** Подтверждение опасного действия. Ошибка действия — уведомлением. */
export function confirmAction(title: string, text: ReactNode, onConfirm: ConfirmState["onConfirm"], button = "Да, продолжить") {
  closeMenus();
  useDialogs.setState({ confirm: { title, text, button, onConfirm } });
}

/** То же промисом: true — согласились. */
export function confirmAsk(title: string, text: ReactNode, button = "Да, продолжить"): Promise<boolean> {
  return new Promise((resolve) => {
    let answered = false;
    confirmAction(title, text, () => { answered = true; resolve(true); }, button);
    const stop = useDialogs.subscribe((s) => { if (!s.confirm) { stop(); if (!answered) resolve(false); } });
  });
}

export function showInfo(title: string, body: ReactNode) {
  closeMenus();
  useDialogs.setState({ info: { title, body } });
}

export function Dialogs() {
  const confirm = useDialogs((s) => s.confirm);
  const info = useDialogs((s) => s.info);
  const closeConfirm = () => useDialogs.setState({ confirm: null });
  async function yes() {
    const action = confirm!.onConfirm;
    closeConfirm();
    try {
      await action();
    } catch (error) {
      toast((error as Error).message, "error");
    }
  }
  return <>
    <Modal open={Boolean(info)} onClose={() => useDialogs.setState({ info: null })} id="modalInfo" style={{ maxWidth: 460 }} role={null}>
      <div className="modal-title" id="infoTitle">{info?.title}</div>
      <div className="info-body" id="infoBody">{info?.body}</div>
      <div className="modal-actions">
        <button className="btn" onClick={() => useDialogs.setState({ info: null })}>Понятно</button>
      </div>
    </Modal>
    <Modal open={Boolean(confirm)} onClose={closeConfirm} id="modalConfirm" className="danger" style={{ maxWidth: 440 }}
           role="alertdialog" labelledBy="confirmTitle">
      <div className="modal-title" id="confirmTitle">{confirm?.title}</div>
      <p className="confirm-text" id="confirmText">{confirm?.text}</p>
      <div className="modal-actions">
        <button className="btn btn-ghost" onClick={closeConfirm}>Отмена</button>
        <button className="btn btn-danger" id="confirmBtn" onClick={() => void yes()}>{confirm?.button}</button>
      </div>
    </Modal>
  </>;
}
