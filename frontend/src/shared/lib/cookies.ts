/* Значение cookie по имени (zv_school, zv_mode — выбор на устройстве). Заменяет getCookie из static/js/app.js
   и static/js/teacher.js. */
export function getCookie(name: string): string | null {
  const m = document.cookie.match(new RegExp("(?:^|; )" + name + "=([^;]*)"));
  return m ? decodeURIComponent(m[1]) : null;
}
