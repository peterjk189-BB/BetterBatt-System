/** Google Maps search link for a site address (opens the Maps app on a phone/iPad, a new tab on a computer). */
export function mapsHref(address: string | null | undefined, suburb?: string | null) {
  const parts = [address, suburb].map((s) => (s ?? "").trim()).filter(Boolean);
  if (!parts.length) return "";
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([...parts, "VIC"].join(", "))}`;
}

/** Small "Open in Maps" link. Shows nothing until there is an address or suburb. */
export default function MapsLink({
  address,
  suburb,
  className = "",
}: {
  address: string | null | undefined;
  suburb?: string | null;
  className?: string;
}) {
  const href = mapsHref(address, suburb);
  if (!href) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      onClick={(e) => e.stopPropagation()}
      className={`whitespace-nowrap text-xs font-semibold text-accent hover:underline ${className}`}
    >
      📍 Open in Maps
    </a>
  );
}
