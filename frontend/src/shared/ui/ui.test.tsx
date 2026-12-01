/* Компоненты общего слоя: та же разметка, что у старых строковых помощников; текст — только текстом. */
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { Icon } from "./Icon";
import { Modal } from "./Modal";
import { PhoneLink } from "./PhoneLink";
import { PillStar } from "./PillStar";
import { Seg } from "./Seg";
import { ToastHost, toast } from "./Toast";
import { WeekBars } from "./WeekBars";

describe("Icon", () => {
  it("та же разметка, что icon()", () => {
    const { container } = render(<Icon name="star" className="ic ic-sm" />);
    expect(container.innerHTML).toBe('<svg class="ic ic-sm" aria-hidden="true"><use href="#i-star"></use></svg>');
  });
});

describe("PhoneLink", () => {
  it("ссылка tel: и текст как ввели, без HTML", () => {
    const { container } = render(<PhoneLink phone={'+998 90 <b>1</b>'} className="j-phone" />);
    const link = container.querySelector("a")!;
    expect(link.getAttribute("href")).toBe("tel:+998901");
    expect(link.textContent).toBe("+998 90 <b>1</b>");
    expect(link.querySelector("b")).toBeNull();
  });
  it("без цифр — ничего", () => {
    expect(render(<PhoneLink phone="доб." />).container.innerHTML).toBe("");
  });
});

describe("PillStar", () => {
  it("★ рядом с числом, тысячи с пробелом", () => {
    const { container } = render(<PillStar value={1250} />);
    expect(container.querySelector(".pill-star use")!.getAttribute("href")).toBe("#i-star");
    expect(container.querySelector(".pill-star b")!.textContent).toBe("1 250");
  });
});

describe("Seg", () => {
  it("переключает aria-checked", () => {
    function Demo() {
      const [v, setV] = useState<"a" | "b">("a");
      return <Seg label="Вид" value={v} onChange={setV} options={[{ value: "a", label: "Таблица" }, { value: "b", label: "План" }]} />;
    }
    render(<Demo />);
    const [a, b] = screen.getAllByRole("radio");
    expect(a.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(b);
    expect(b.getAttribute("aria-checked")).toBe("true");
    expect(a.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByRole("radiogroup").getAttribute("aria-label")).toBe("Вид");
  });
});

describe("Modal", () => {
  it("фокус в первое поле, Esc закрывает, фокус возвращается", async () => {
    vi.useFakeTimers();
    function Demo() {
      const [open, setOpen] = useState(false);
      return <>
        <button onClick={() => setOpen(true)}>Открыть</button>
        <Modal open={open} onClose={() => setOpen(false)} id="modalDemo">
          <div className="modal-title">Окно</div>
          <input aria-label="Имя" />
        </Modal>
      </>;
    }
    render(<Demo />);
    const opener = screen.getByText("Открыть");
    opener.focus();
    fireEvent.click(opener);
    const backdrop = document.getElementById("modalDemo")!;
    expect(backdrop.className).toBe("backdrop open");
    expect(backdrop.parentElement).toBe(document.body);
    act(() => { vi.advanceTimersByTime(40); });
    expect(document.activeElement).toBe(screen.getByLabelText("Имя"));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(document.getElementById("modalDemo")).toBeNull();
    expect(document.activeElement).toBe(opener);
    vi.useRealTimers();
  });
  it("без полей — фокус на само окно; щелчок по затемнению закрывает", () => {
    vi.useFakeTimers();
    const onClose = vi.fn();
    render(<Modal open onClose={onClose} id="modalRead"><p>Текст</p></Modal>);
    act(() => { vi.advanceTimersByTime(40); });
    expect(document.activeElement).toBe(document.querySelector("#modalRead .modal"));
    fireEvent.click(document.querySelector("#modalRead .modal")!);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(document.getElementById("modalRead")!);
    expect(onClose).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });
});

describe("Toast", () => {
  it("текст — текстом, ошибка — роль alert, уходит сама", () => {
    vi.useFakeTimers();
    render(<ToastHost duration={1000} />);
    act(() => toast("<img src=x onerror=alert(1)>", "error"));
    const el = document.querySelector("#toastHost .toast.error")!;
    expect(el.getAttribute("role")).toBe("alert");
    expect(el.textContent).toBe("<img src=x onerror=alert(1)>");
    expect(el.querySelector("img")).toBeNull();
    expect(el.querySelector(".toast-mark use")!.getAttribute("href")).toBe("#i-warning");
    act(() => toast("Сохранено", "success"));
    expect(document.querySelector("#toastHost .toast.success")!.getAttribute("role")).toBe("status");
    act(() => { vi.advanceTimersByTime(1300); });
    expect(document.querySelectorAll("#toastHost .toast").length).toBe(0);
    vi.useRealTimers();
  });
});

describe("WeekBars", () => {
  it("высота по максимуму, подписи через одну при 9+ неделях", () => {
    const weeks = Array.from({ length: 10 }, (_, i) => ({ week: `2026-09-${String(7 + i * 7 > 30 ? 30 : 7 + i).padStart(2, "0")}`, stars: i }));
    const { container } = render(<WeekBars weeks={weeks} tall />);
    const root = container.querySelector(".wk-bars")!;
    expect(root.className).toBe("wk-bars tall sparse");
    expect(root.getAttribute("role")).toBe("img");
    expect(root.getAttribute("aria-label")).toMatch(/^Звёзды по неделям\. неделя с 7 сент: 0 звёзд; /);
    const bars = container.querySelectorAll<HTMLElement>(".wk-bar");
    expect(bars[9].style.height).toMatch(/calc\(/);
    expect(bars[0].style.height).not.toBe(bars[9].style.height);
    expect(container.querySelectorAll(".wk-val")[0].textContent).toBe("");
    const labels = Array.from(container.querySelectorAll(".wk-x")).map((x) => x.textContent);
    expect(labels.filter(Boolean).length).toBe(5);
    expect(labels[9]).not.toBe("");
  });
});
