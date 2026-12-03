/* Коробка карты: пустой <div>, в который Leaflet рисует карту (React внутрь не лезет). lazy — карта создаётся, когда
   коробка подошла к экрану на 200 px (лента отметок: карт много) — как watchMaps из static/js/map.js (строки 193–212).
   Не загрузилась — вместо карты строка .loc-nomap с причиной. Новая карта — новый key у коробки. */
import { useEffect, useRef, useState } from "react";
import type { MapSchool } from "../lib/checkin";
import { checkinMap, removeMap, type LeafletMap } from "./map";

export function MapBox({ build, className, id, label, dataMap, lazy = false }: {
  build: (el: HTMLElement) => Promise<LeafletMap>;
  className: string;
  id?: string;
  label?: string;
  dataMap?: string;
  lazy?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const buildRef = useRef(build);
  buildRef.current = build;
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const el = ref.current!;
    let alive = true;
    let started = false;
    const run = () => {
      if (started) return;
      started = true;
      buildRef.current(el).then(
        (map) => { if (!alive) removeMap(el, map); },          // коробка ушла, пока грузился Leaflet
        (e: Error) => { if (alive) setError(e.message); },
      );
    };
    let watcher: IntersectionObserver | null = null;
    if (!lazy || !("IntersectionObserver" in window)) run();
    else {
      watcher = new IntersectionObserver((entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        watcher?.disconnect();
        run();
      }, { rootMargin: "200px" });
      watcher.observe(el);
    }
    return () => {
      alive = false;
      watcher?.disconnect();
      removeMap(el);
    };
  }, [lazy]);
  return (
    <div ref={ref} className={className} id={id} data-map={dataMap} aria-label={label}>
      {error ? <p className="loc-nomap">{error}</p> : null}
    </div>
  );
}

/** Карта присланной точки рядом со школой (лента отметок, окно урока, страница сотрудника). */
export function CheckinMapBox({ school, point, geo, id, dataMap, lazy = false }: {
  school?: MapSchool | null;
  point: { lat: number; lon: number; accuracy?: number | null };
  geo?: string | null;
  id?: string;
  dataMap?: string;
  lazy?: boolean;
}) {
  return (
    <MapBox className="ck-mapbox" id={id} dataMap={dataMap} lazy={lazy} label="Карта: школа и точка преподавателя"
            build={(el) => checkinMap(el, { school, point, geo })} />
  );
}
