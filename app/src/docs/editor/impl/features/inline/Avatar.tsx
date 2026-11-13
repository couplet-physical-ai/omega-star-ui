// A person's picture over their initials (the initials stay visible when the picture is missing or fails).
const initials = (name: string) =>
  name
    .split(/[\s._@-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

export function Avatar({ name, src, size = 24 }: { name: string; src?: string | null; size?: number }) {
  return (
    <span className="os-in-avatar" style={{ width: size, height: size, fontSize: Math.round(size * 0.4) }} aria-hidden="true">
      {initials(name) || "?"}
      {src ? <img key={src} src={src} alt="" referrerPolicy="no-referrer" loading="lazy" onError={(e) => (e.currentTarget.hidden = true)} /> : null}
    </span>
  );
}
