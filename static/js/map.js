/* Карта OpenStreetMap в панели — Leaflet из static/vendor/leaflet (грузится, только когда карта нужна).

   schoolMap() — точка школы с кругом радиуса и точками, откуда отмечались преподаватели
   (окно «Место на карте», карточка школы); checkinMap() — школа с кругом и присланная точка
   с кругом её точности (лента отметок, окно урока).
   Подложка — tile.openstreetmap.org (бесплатно, без ключа), поиск адреса — Nominatim (checkin.js).
   Цвета — из токенов темы; стили Leaflet — сторонний файл, правила токенов на него не распространяются. */

const MAP_TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const MAP_HOME = [41.3111, 69.2797];          // Ташкент — пока точки нет
let leafletLoading = null;

/** Leaflet: скрипт и стили — один раз, по требованию. */
function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (!leafletLoading) {
    leafletLoading = new Promise((resolve, reject) => {
      const css = document.createElement("link");
      css.rel = "stylesheet";
      css.href = assetUrl("/static/vendor/leaflet/leaflet.css");
      document.head.appendChild(css);
      const script = document.createElement("script");
      script.src = assetUrl("/static/vendor/leaflet/leaflet.js");
      script.onload = () => resolve(window.L);
      script.onerror = () => {
        leafletLoading = null;
        reject(new Error("Карта не загрузилась — проверьте интернет и откройте ещё раз"));
      };
      document.head.appendChild(script);
    });
  }
  return leafletLoading;
}

/** Расстояние по поверхности Земли, м — как backend/checkin/domain.distance_m. */
function geoDistance(lat1, lon1, lat2, lon2) {
  const rad = (x) => (x * Math.PI) / 180;
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2
    + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Середина облака точек (медиана широт и долгот) и расстояние от неё до точки школы:
 *  учителя кучно отмечаются в стороне — значит, точка школы стоит не там. null — точек нет. */
function pointsCenter(points, lat, lon) {
  const usable = (points || []).filter((p) => p.lat !== null && p.lat !== undefined);
  if (!usable.length || lat === null || lat === undefined) return null;
  const median = (values) => {
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  };
  const center = { lat: median(usable.map((p) => p.lat)), lon: median(usable.map((p) => p.lon)) };
  return { ...center, count: usable.length, distance: Math.round(geoDistance(lat, lon, center.lat, center.lon)) };
}

function mapToken(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function mapColors() {
  return { school: mapToken("--primary"), ok: mapToken("--success"), far: mapToken("--danger"),
           ring: mapToken("--surface"), muted: mapToken("--muted") };
}

/** Тёмная тема: фон страницы тёмный — подложку карты тоже затемняем (класс map-dark),
 *  иначе светлые цвета темы теряются на светлых плитках. */
function pageIsDark() {
  const rgb = (getComputedStyle(document.body).backgroundColor.match(/\d+(\.\d+)?/g) || []).map(Number);
  if (rgb.length < 3) return false;
  return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255 < 0.4;
}

function baseMap(L, el) {
  if (el._leaflet) el._leaflet.remove();
  el.classList.toggle("map-dark", pageIsDark());
  const map = L.map(el, { scrollWheelZoom: false });
  L.tileLayer(MAP_TILES, {
    maxZoom: 19,
    attribution: '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a>',
    referrerPolicy: "strict-origin-when-cross-origin",
  }).addTo(map);
  map.attributionControl.setPrefix(false);
  el._leaflet = map;
  // Карта в только что открытом окне или карточке: размер известен после отрисовки
  requestAnimationFrame(() => map.invalidateSize());
  return map;
}

function schoolPin(L, colors, draggable, title) {
  return L.marker([0, 0], {
    draggable, keyboard: false, title,
    icon: L.divIcon({ className: "map-pin", iconSize: [18, 18], iconAnchor: [9, 9] }),
  });
}

/** Точка школы и круг радиуса; points — отметки преподавателей; editable — щелчок по карте
 *  и перетаскивание метки ставят точку (onPick(lat, lon)). Возвращает управление картой. */
async function schoolMap(el, { lat = null, lon = null, radius = 150, points = [], editable = false, onPick } = {}) {
  const L = await loadLeaflet();
  const colors = mapColors();
  const map = baseMap(L, el);
  const pin = schoolPin(L, colors, editable, "Точка школы");
  const circle = L.circle([0, 0], { radius, color: colors.school, weight: 2, fillColor: colors.school,
                                    fillOpacity: 0.12, interactive: false });
  const dots = L.layerGroup().addTo(map);
  let current = { lat, lon, radius };
  if (editable) {
    pin.on("dragend", () => { const p = pin.getLatLng(); onPick?.(p.lat, p.lng); });
    map.on("click", (event) => onPick?.(event.latlng.lat, event.latlng.lng));
  }
  const control = {
    map,
    /** Поставить точку и радиус (null — точки нет). */
    set(newLat, newLon, newRadius = current.radius) {
      current = { lat: newLat, lon: newLon, radius: newRadius };
      if (newLat === null || newLat === undefined) {
        pin.remove();
        circle.remove();
        return;
      }
      pin.setLatLng([newLat, newLon]).addTo(map);
      circle.setLatLng([newLat, newLon]).setRadius(newRadius).addTo(map);
    },
    setPoints(list) {
      dots.clearLayers();
      for (const p of list || []) {
        const far = p.geo === "far";
        L.circleMarker([p.lat, p.lon], { radius: 6, color: colors.ring, weight: 2, fillColor: far ? colors.far : colors.ok,
                                         fillOpacity: 1 })
          .bindTooltip(`${escapeHtml(p.teacher || "")}${p.label ? ` · ${escapeHtml(p.label)}` : ""}`)
          .addTo(dots);
      }
      control.points = list || [];
    },
    /** Показать школу с кругом и точки учителей целиком. */
    fit() {
      const parts = [];
      if (current.lat !== null && current.lat !== undefined) {
        parts.push(L.latLng(current.lat, current.lon).toBounds(current.radius * 2.4));
      }
      for (const p of control.points || []) parts.push(L.latLng(p.lat, p.lon).toBounds(60));
      if (!parts.length) {
        map.setView(MAP_HOME, 11);
        return;
      }
      const bounds = parts.reduce((all, b) => all.extend(b), L.latLngBounds(parts[0].getSouthWest(), parts[0].getNorthEast()));
      map.fitBounds(bounds, { padding: [16, 16], maxZoom: 18 });
    },
    focus(focusLat, focusLon, zoom = 18) {
      map.setView([focusLat, focusLon], zoom);
    },
    points: [],
  };
  control.set(lat, lon, radius);
  control.setPoints(points);
  control.fit();
  return control;
}

/** Присланная точка рядом со школой: круг школы, точка (зелёная — в радиусе, красная — далеко),
 *  круг точности телефона, если он известен. */
async function checkinMap(el, { school, point, geo }) {
  const L = await loadLeaflet();
  const colors = mapColors();
  const map = baseMap(L, el);
  const parts = [];
  if (school && school.lat !== null && school.lat !== undefined) {
    L.circle([school.lat, school.lon], { radius: school.radius_m || 150, color: colors.school, weight: 2,
                                         fillColor: colors.school, fillOpacity: 0.12, interactive: false }).addTo(map);
    schoolPin(L, colors, false, "Точка школы").setLatLng([school.lat, school.lon]).addTo(map);
    parts.push(L.latLng(school.lat, school.lon).toBounds((school.radius_m || 150) * 2.4));
  }
  if (point && point.lat !== null && point.lat !== undefined) {
    if (point.accuracy) {
      L.circle([point.lat, point.lon], { radius: point.accuracy, color: colors.muted, weight: 1, dashArray: "4 4",
                                         fill: false, interactive: false }).addTo(map);
    }
    L.circleMarker([point.lat, point.lon], { radius: 7, color: colors.ring, weight: 2,
                                             fillColor: geo === "far" ? colors.far : colors.ok, fillOpacity: 1 })
      .bindTooltip("Точка преподавателя").addTo(map);
    parts.push(L.latLng(point.lat, point.lon).toBounds(Math.max(80, (point.accuracy || 0) * 2)));
  }
  if (!parts.length) {
    map.setView(MAP_HOME, 11);
    return map;
  }
  const bounds = parts.reduce((all, b) => all.extend(b), L.latLngBounds(parts[0].getSouthWest(), parts[0].getNorthEast()));
  map.fitBounds(bounds, { padding: [12, 12], maxZoom: 18 });
  return map;
}

/** Карты в списке (лента): создаются, когда карточка показалась на экране. */
let mapWatcher = null;

function watchMaps(root, build) {
  if (mapWatcher) mapWatcher.disconnect();
  const boxes = [...root.querySelectorAll("[data-map]")];
  if (!boxes.length) return;
  if (!("IntersectionObserver" in window)) {
    boxes.forEach((box) => build(box));
    return;
  }
  mapWatcher = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      mapWatcher.unobserve(entry.target);
      build(entry.target);
    }
  }, { rootMargin: "200px" });
  boxes.forEach((box) => mapWatcher.observe(box));
}
