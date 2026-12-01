/* Вкладка «Профиль»: аватар, мои занятия, режим «Ясно и быстро», трофеи «Звёздного квеста», аккаунт
   (renderProfile, renderMyLessons, avatarGrid из static/js/app.js). */
import { useEffect, useMemo, useRef, type ChangeEvent } from "react";
import { BASE } from "../../../shared/api/base";
import { useTheme } from "../../../shared/theme/useTheme";
import { Icon } from "../../../shared/ui/Icon";
import { AVATAR_NAMES, avatarOrder, clockNow, currentPreset, lessonMeta, sortedLessons, trophies, trophyName, WEEKDAY_SHORT } from "../logic";
import {
  logoutAccount, pickMode, pickPreset, savePassword, togglePasswordForm, uploadPhoto, useCabinet, applyTelegramPhoto,
} from "../store";
import { Img } from "./bits";

/** Сетка аватаров: в «Созвездии» космические — первыми. */
export function AvatarGrid({ presets, selected, onPick }: { presets: string[]; selected: string | null; onPick: (p: string) => void }) {
  const theme = useTheme();
  return <>
    {avatarOrder(presets, theme).map((preset) => {
      const sel = preset === selected;
      return (
        <button key={preset} className={`av-opt ${sel ? "sel" : ""}`} role="radio" aria-checked={sel}
                aria-label={AVATAR_NAMES[preset] || preset} onClick={() => onPick(preset)}>
          <img src={`${BASE}/static/img/avatars/${preset}.svg`} alt="" />
          {sel ? <span className="av-check"><Icon name="check" className="ic ic-xs" /></span> : null}
        </button>
      );
    })}
  </>;
}

/** Выбор файла: поле сбрасывается, чтобы то же фото можно было выбрать снова. */
export function onPhotoChosen(event: ChangeEvent<HTMLInputElement>) {
  const file = event.target.files?.[0];
  event.target.value = "";
  void uploadPhoto(file);
}

function MyLessons() {
  const data = useCabinet((s) => s.data);
  const list = useMemo(() => sortedLessons(data?.schedule || []), [data]);
  const { weekday } = clockNow(new Date());
  return (
    <div className="sub-block" id="lessonsBlock" hidden={!list.length}>
      <h2 className="eyebrow">Мои занятия</h2>
      <div className="card my-lessons" id="myLessons">
        {list.map((e, i) => {
          const meta = lessonMeta(e);
          const today = e.weekday === weekday;
          return (
            <div key={i} className={`ml-row ${today ? "today" : ""}`}>
              <b className="ml-day">{WEEKDAY_SHORT[e.weekday - 1]}</b>
              <span className="ml-mid"><span className="ml-time">{`${e.start}–${e.end}`}</span>{meta ? <span className="ml-meta">{meta}</span> : null}</span>
              {today ? <span className="ml-today">сегодня</span> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Account() {
  const data = useCabinet((s) => s.data);
  const isPreview = useCabinet((s) => s.isPreview);
  const open = useCabinet((s) => s.passwordOpen);
  const current = useRef<HTMLInputElement>(null);
  const next = useRef<HTMLInputElement>(null);
  // Учитель в предпросмотре видит блок таким, каким его видит ребёнок, но кнопки неактивны:
  // иначе он сменил бы пароль или отвязал Telegram настоящего ученика (сервер такие запросы тоже отклоняет)
  const off = Boolean(data) && isPreview;
  const wasOpen = useRef(open);
  useEffect(() => {
    if (open && !wasOpen.current) current.current?.focus();
    wasOpen.current = open;
  }, [open]);

  async function save() {
    if (await savePassword(current.current!.value, next.current!.value.trim())) {
      current.current!.value = "";
      next.current!.value = "";
    }
  }

  return (
    <div className="sub-block" id="logoutBlock">
      <h2 className="eyebrow">Аккаунт</h2>
      <div className="card account">
        <div className="acc-row"><span className="muted">Логин для входа с сайта</span><span className="code-chip" id="infoLogin">{data?.student.login || "—"}</span></div>
        <button className="btn btn-ghost btn-block" onClick={togglePasswordForm} disabled={off}>
          <svg className="ic"><use href="#i-key" /></svg>Сменить пароль
        </button>
        <div className="pass-form" id="passwordForm" hidden={!open}>
          <input type="password" id="passCurrent" placeholder="Текущий пароль" autoComplete="current-password" ref={current} disabled={off} />
          <input type="password" id="passNew" placeholder="Новый пароль, минимум 5 символов" autoComplete="new-password" ref={next} disabled={off} />
          <button className="btn btn-block" onClick={save} disabled={off}><svg className="ic"><use href="#i-check" /></svg>Сохранить пароль</button>
        </div>
        <p className="hint ruled-top">Выход открепит твой Telegram от карточки. Звёзды и аватар останутся —
              чтобы вернуться, отсканируй QR со своей карточки или пришли код боту.</p>
        <button className="btn btn-danger-quiet btn-block" onClick={logoutAccount} disabled={off}>
          <svg className="ic"><use href="#i-logout" /></svg>Выйти из аккаунта
        </button>
        <p className="preview-note" id="previewNote" hidden={!off}>
          <svg className="ic ic-sm"><use href="#i-info" /></svg>
          <span>Так этот блок видит ученик. В предпросмотре кнопки не работают —
              сменить пароль ученику можно в журнале, в окне «Данные для входа».</span>
        </p>
      </div>
    </div>
  );
}

export function ProfileView({ className }: { className: string }) {
  const data = useCabinet((s) => s.data);
  const photoUrl = useCabinet((s) => s.telegramPhotoUrl);
  const modeCookie = useCabinet((s) => s.modeCookie);
  const trophy = data ? trophies(data) : null;
  return (
    <section className={className} id="view-profile">
      <div className="pad col-gap14">
        <div className="avatar-block col-gap14">
          <h2 className="eyebrow">Мой аватар</h2>
          <div className="card profile-card">
            <p className="muted">Выбери героя или поставь своё фото.</p>
            <div className="avatar-grid" id="avatarGrid" role="radiogroup" aria-label="Аватар">
              {data ? <AvatarGrid presets={data.avatar_presets} selected={currentPreset(data)} onPick={(p) => void pickPreset(p)} /> : null}
            </div>
            <div className="photo-btns">
              <label className="btn btn-ghost btn-lg btn-block">
                <svg className="ic"><use href="#i-camera" /></svg>Своё фото
                <input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={onPhotoChosen} />
              </label>
              <button className="btn btn-ghost btn-lg btn-block" id="tgPhotoBtn" onClick={() => void applyTelegramPhoto()} hidden={!photoUrl}>
                <svg className="ic"><use href="#i-send" /></svg>Фото из Telegram
              </button>
            </div>
          </div>
        </div>

        <MyLessons />

        <div className="only-clear sub-block">
          <h2 className="eyebrow">Тема оформления</h2>
          <div className="seg seg-3" role="radiogroup" aria-label="Тема" id="modeSeg">
            {(["auto", "light", "dark"] as const).map((mode) => (
              <button key={mode} role="radio" data-mode={mode} onClick={() => pickMode(mode)}
                      aria-checked={data ? modeCookie === mode : undefined}>
                {mode === "auto" ? "Авто" : mode === "light" ? "Светлая" : "Тёмная"}
              </button>
            ))}
          </div>
          <p className="hint">«Авто» — как в Telegram или в настройках телефона.</p>
        </div>

        <div className="only-q sub-block">
          <h2 className="eyebrow" id="trophyTitle">{trophy ? trophy.title : "Мои призы"}</h2>
          <div className="trophies" id="trophies">
            {trophy?.shown.map((p) => (
              <div key={p.id} className={`trophy ${p.got ? "got" : ""}`}>
                <span className="trophy-img"><Img src={p.image} /></span>
                <span className="trophy-name">{trophyName(p.name)}</span>
              </div>
            ))}
          </div>
        </div>

        <Account />
      </div>
    </section>
  );
}
