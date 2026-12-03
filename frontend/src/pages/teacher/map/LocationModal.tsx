/* Окно «Место на карте» (#modalLocation): точка школы и радиус для отметок — поиск адреса (Nominatim), щелчок по
   карте, координаты вручную или «Я в школе»; поверх — точки, откуда учителя отмечались за 30 дней. Открывают
   «Отметки» («Что мешает отметкам») и «Школы» (карточка школы) — openSchoolLocation(id). Заменяет openSchoolLocation,
   updateLocationPointsWarn, updateLocationPreview, setLocationRadius, searchSchoolAddress, pickLocationResult,
   useMyLocation, saveSchoolLocation из static/js/checkin.js (строки 92–260) и разметку static/teacher.html (856–914). */
import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { fmt, plural } from "../../../shared/lib/words";
import { Icon } from "../../../shared/ui/Icon";
import { Modal } from "../../../shared/ui/Modal";
import { toast } from "../../../shared/ui/Toast";
import { api, patchState, stateNow } from "../data/api";
import type { School } from "../data/types";
import { formatCoords, formatStamp, mapLink, parseCoords } from "../lib/checkin";
import { closeMenus, schoolOf } from "../shell/nav";
import { pointsCenter, removeMap, schoolMap, type MapPoint, type SchoolMapControl } from "./map";

const useLocation = create<{ target: number | null }>(() => ({ target: null }));

/** Открыть окно точки школы. */
export function openSchoolLocation(id: number | null) {
  closeMenus();
  if (!schoolOf(stateNow(), id)) return;
  useLocation.setState({ target: id });
}

function closeLocation() { useLocation.setState({ target: null }); }

interface Place { lat: string; lon: string; display_name: string }

/** Учителя кучно отмечаются в стороне от точки школы — подсказываем, что точка, скорее всего, не там. */
function PointsWarn({ points, coords, radius }: { points: MapPoint[] | null; coords: string; radius: number }) {
  let point: { lat: number; lon: number } | null = null;
  try { point = parseCoords(coords); } catch { point = null; }
  const center = points && point ? pointsCenter(points, point.lat, point.lon) : null;
  const hidden = !center || center.distance <= radius;
  return (
    <p className="loc-warn" id="locationPointsWarn" hidden={hidden}>
      {!hidden && center ? <><Icon name="warning" className="ic ic-xs" /><span>{center.count === 1
        ? `Учитель отмечался в ${fmt(center.distance)} м от этой точки — проверьте, что точка стоит на здании школы.`
        : `Учителя отмечаются примерно в ${fmt(center.distance)} м от этой точки (${fmt(center.count)} ${plural(center.count, "отметка", "отметки", "отметок")}) — похоже, точка школы стоит не на здании.`}</span></> : null}
    </p>
  );
}

function LocationForm({ school }: { school: School }) {
  const [coords, setCoords] = useState(formatCoords(school.lat, school.lon));
  const [radiusText, setRadiusText] = useState(String(school.radius_m || 150));
  const [range, setRange] = useState(String(Math.min(1000, school.radius_m || 150)));
  const [radius, setRadius] = useState(school.radius_m || 150);     // последний правильный радиус — у круга на карте
  const [address, setAddress] = useState(school.address || "");
  const [search, setSearch] = useState("");
  const [found, setFound] = useState<Place[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [locating, setLocating] = useState(false);
  const [points, setPoints] = useState<MapPoint[] | null>(null);
  const [mapError, setMapError] = useState<string | null>(null);
  const mapRef = useRef<SchoolMapControl | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const coordsRef = useRef(coords);
  coordsRef.current = coords;

  let point: { lat: number; lon: number } | null | undefined;
  let error = "";
  try { point = parseCoords(coords); } catch (exc) { point = undefined; error = (exc as Error).message; }

  // Карта: точка школы (правится щелчком и перетаскиванием) и точки, откуда отмечались учителя
  useEffect(() => {
    let alive = true;
    const el = boxRef.current!;
    void (async () => {
      let control: SchoolMapControl;
      try {
        let start: { lat: number; lon: number } | null = null;
        try { start = parseCoords(coordsRef.current); } catch { start = null; }
        control = await schoolMap(el, {
          lat: start ? start.lat : null, lon: start ? start.lon : null, radius, editable: true,
          onPick: (lat, lon) => setCoords(formatCoords(lat, lon)),
        });
      } catch (exc) {
        if (alive) setMapError((exc as Error).message);
        return;
      }
      if (!alive) { removeMap(el, control.map); return; }
      mapRef.current = control;
      try {
        const { points: list } = await api<{ points: Array<MapPoint & { at?: string; distance_m?: number | null }> }>(`/api/checkin/schools/${school.id}/points`);
        if (!alive) return;
        control.setPoints(list.map((p) => ({
          ...p, label: `${formatStamp(p.at)}${p.distance_m !== null && p.distance_m !== undefined ? `, ${fmt(p.distance_m)} м` : ""}`,
        })));
        if (list.length) control.fit();
        setPoints(control.points);
      } catch { /* без точек учителей карта всё равно работает */ }
    })();
    return () => {
      alive = false;
      if (mapRef.current) removeMap(el, mapRef.current.map);
      mapRef.current = null;
    };
  }, [school.id]);    // eslint-disable-line react-hooks/exhaustive-deps

  // Точка и радиус — сразу на карте
  useEffect(() => {
    if (point === undefined) return;
    mapRef.current?.set(point ? point.lat : null, point ? point.lon : null, radius);
  }, [coords, radius]);    // eslint-disable-line react-hooks/exhaustive-deps

  /** Координаты набрали руками: карта переезжает к ним. */
  function typeCoords(value: string) {
    setCoords(value);
    try {
      const typed = parseCoords(value);
      if (typed && mapRef.current) {
        mapRef.current.set(typed.lat, typed.lon, radius);
        mapRef.current.focus(typed.lat, typed.lon, 17);
      }
    } catch { /* ошибка — под полем */ }
  }

  /** Радиус: ползунок и поле — одно и то же, круг на карте меняется сразу. */
  function setLocationRadius(value: string, fromNumber: boolean) {
    const next = parseInt(value, 10);
    if (!fromNumber) { setRange(value); setRadiusText(String(next)); }
    else {
      setRadiusText(value);
      if (next >= 30) setRange(String(Math.min(1000, next)));
    }
    if (!(next >= 30 && next <= 2000)) return;
    setRadius(next);
  }

  /** Поиск адреса — Nominatim (OpenStreetMap): бесплатно, не чаще раза в секунду — только по кнопке. */
  async function searchAddress() {
    const query = search.trim();
    if (query.length < 3) { toast("Напишите адрес или название — хотя бы 3 буквы", "error"); return; }
    setSearching(true);
    try {
      const url = "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&countrycodes=uz&accept-language=ru&q="
        + encodeURIComponent(query);
      const response = await fetch(url, { referrerPolicy: "strict-origin-when-cross-origin", headers: { Accept: "application/json" } });
      if (!response.ok) throw new Error(String(response.status));
      setFound(await response.json());
    } catch {
      toast("Поиск по адресу сейчас не отвечает — найдите школу на карте и нажмите на здание", "error");
    } finally {
      setTimeout(() => setSearching(false), 1000);
    }
  }

  function pickResult(place: Place) {
    const lat = Number(place.lat);
    const lon = Number(place.lon);
    setCoords(formatCoords(lat, lon));
    if (!address.trim()) setAddress(place.display_name.split(",").slice(0, 3).join(",").trim().slice(0, 255));
    setFound(null);
    if (mapRef.current) {
      mapRef.current.set(lat, lon, radius);
      mapRef.current.focus(lat, lon, 18);
    }
    toast("Проверьте на карте: если метка встала рядом, нажмите на само здание школы", "success");
  }

  function useMyLocation() {
    setLocating(true);
    navigator.geolocation.getCurrentPosition((position) => {
      setLocating(false);
      typeCoords(formatCoords(position.coords.latitude, position.coords.longitude));
      toast(`Точка определена с точностью около ${fmt(Math.round(position.coords.accuracy))} м`, "success");
    }, () => {
      setLocating(false);
      toast("Браузер не дал определить место — найдите школу на карте", "error");
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
  }

  async function save() {
    if (point === undefined) { toast(error, "error"); return; }
    const value = parseInt(radiusText, 10);
    if (!(value >= 30 && value <= 2000)) { toast("Радиус — от 30 до 2000 метров", "error"); return; }
    try {
      const result = await api<{ school: Partial<School> & { rechecked?: number } }>(`/api/checkin/schools/${school.id}/location`, {
        method: "PUT",
        json: { address: address.trim(), lat: point ? point.lat : null, lon: point ? point.lon : null, radius_m: value },
      });
      patchState((s) => ({ ...s, schools: s.schools.map((sc) => (sc.id === school.id ? { ...sc, ...result.school } : sc)) }));
      closeLocation();
      // Отметки «у школы нет координат» и «далеко от школы» сервер сверил заново по новой точке
      const rechecked = result.school?.rechecked || 0;
      toast(!point ? "Координаты школы очищены"
        : rechecked ? `Точка школы сохранена. Отметок сверено заново: ${rechecked}`
        : "Точка школы сохранена", "success");
    } catch (exc) {
      toast((exc as Error).message, "error");
    }
  }

  const canLocate = Boolean(navigator.geolocation && window.isSecureContext);
  return <>
    <div>
      <div className="modal-title" id="locationTitle">Место на карте</div>
      <p className="modal-sub">{"Школа "}<b id="locationSchool">{school.name}</b>{". Преподаватель отмечается в боте геолокацией: дальше радиуса от этой точки — отметка уйдёт на проверку."}</p>
    </div>
    <div className="field">
      <label htmlFor="locationSearch">Найти по адресу или названию</label>
      <div className="loc-row">
        <input type="search" id="locationSearch" placeholder="Ташкент, Чиланзар, 5-й квартал, 12" autoComplete="off" value={search}
               onChange={(e) => setSearch(e.target.value)}
               onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void searchAddress(); } }} />
        <button type="button" className="btn btn-ghost" id="locationSearchBtn" disabled={searching} onClick={() => void searchAddress()}>
          <Icon name="pin" className="ic ic-sm" decorative={false} />Найти</button>
      </div>
      <div className="loc-results" id="locationResults" hidden={found === null}>
        {found === null ? null : found.length ? found.map((place, i) => (
          <button key={i} type="button" className="loc-result" onClick={() => pickResult(place)}>
            <Icon name="pin" className="ic ic-sm" /><span>{place.display_name}</span></button>
        )) : <p className="field-hint">Ничего не нашлось. Попробуйте улицу и номер дома — или найдите школу на карте и нажмите на здание.</p>}
      </div>
    </div>
    <div className="loc-mapbox" id="locationMapBox" aria-label="Карта: нажмите на здание школы" ref={boxRef}>
      {mapError ? <p className="loc-nomap">{mapError}</p> : null}
    </div>
    <p className="field-hint loc-legend">{"Нажмите на здание школы — точка встанет туда, метку можно перетащить."}
      <span><i className="loc-dot school" aria-hidden="true" />школа и радиус</span>
      <span id="locationPointsLegend" hidden={!points?.length}><i className="loc-dot ok" aria-hidden="true" />отметки учителей
        <i className="loc-dot far" aria-hidden="true" />«далеко»</span></p>
    <PointsWarn points={points} coords={coords} radius={parseInt(radiusText, 10) || 150} />
    <div className="field">
      <label htmlFor="locationRadius">Радиус, метров</label>
      <div className="loc-row loc-radius">
        <input type="range" id="locationRadiusRange" min="30" max="1000" step="10" value={range}
               aria-label="Радиус, метров" onChange={(e) => setLocationRadius(e.target.value, false)} />
        <input type="number" id="locationRadius" min="30" max="2000" step="10" value={radiusText} inputMode="numeric"
               onChange={(e) => setLocationRadius(e.target.value, true)} />
      </div>
      <p className="field-hint">Отметка внутри круга — «на месте». 150–300 м хватает на здание с двором.</p>
    </div>
    <details className="loc-manual">
      <summary>Координаты вручную</summary>
      <div className="field">
        <label htmlFor="locationCoords">Координаты</label>
        <div className="loc-row">
          <input type="text" id="locationCoords" className="input-mono" placeholder="41.311081, 69.279737"
                 autoComplete="off" spellCheck={false} value={coords} onChange={(e) => typeCoords(e.target.value)} />
          <button type="button" className="btn btn-ghost" id="locationHere" hidden={!canLocate} disabled={locating} onClick={useMyLocation}>
            <Icon name="target" className="ic ic-sm" decorative={false} />Я в школе</button>
        </div>
        <p className="field-hint">Можно вставить ссылку из Google или Яндекс Карт с меткой на здании.</p>
        <p className="field-error" id="locationError" hidden={!error}>{error}</p>
        <a className="loc-map" id="locationMap" href={point ? mapLink(point.lat, point.lon) : "#"} target="_blank" rel="noopener" hidden={!point}>
          <Icon name="pin" className="ic ic-sm" decorative={false} />Открыть на openstreetmap.org</a>
      </div>
    </details>
    <div className="field">
      <label htmlFor="locationAddress">Адрес <span className="muted">— по желанию</span></label>
      <input type="text" id="locationAddress" maxLength={255} placeholder="Чиланзар, 5-й квартал, 12" value={address}
             onChange={(e) => setAddress(e.target.value)} />
    </div>
    <div className="modal-actions">
      <button className="btn btn-ghost" onClick={closeLocation}>Отмена</button>
      <button className="btn" onClick={() => void save()}>Сохранить</button>
    </div>
  </>;
}

/** Окно «Место на карте» — в каркасе панели (его открывают разные разделы). */
export function LocationModal() {
  const target = useLocation((s) => s.target);
  const school = target === null ? null : schoolOf(stateNow(), target);
  return (
    <Modal open={Boolean(school)} onClose={closeLocation} id="modalLocation" className="loc-modal" labelledBy="locationTitle">
      {school ? <LocationForm key={school.id} school={school} /> : null}
    </Modal>
  );
}
