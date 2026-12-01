/* Иконка из набора, вшитого в страницу (static/img/icons.svg, сервер вставляет его на место {{ICONS}}).
   Заменяет icon() из static/js/common.js (строки 19–23): та же разметка <svg class="ic" aria-hidden><use href="#i-…">.
   decorative={false} — без aria-hidden (так написаны иконки прямо в HTML старых страниц). */

export function Icon({ name, className = "ic", decorative = true }: {
  name: string; className?: string; decorative?: boolean;
}) {
  return (
    <svg className={className} aria-hidden={decorative ? "true" : undefined}>
      <use href={`#i-${name}`} />
    </svg>
  );
}
