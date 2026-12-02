/** Table dressing for the floor plan and the welcome animation: an overhead floral centrepiece and a place setting. Pure SVG, in the brand's lilac, coral and ivory. */

const rot = (n: number, i: number, off = 0) => (360 / n) * i + off;

/** An overhead floral centrepiece: leaves, three rings of petals, a gold heart. `r` is its radius in the SVG's units. */
export function Centrepiece({ r = 22, cloth = false }: { r?: number; cloth?: boolean }) {
  const k = r / 22;
  return (
    <g aria-hidden="true">
      {cloth && <circle r={r * 1.35} fill="#f6ece5" stroke="#eadfd8" strokeWidth={1.2} />}
      {/* leaves */}
      {Array.from({ length: 9 }, (_, i) => (
        <ellipse key={`l${i}`} cx={0} cy={-15 * k} rx={3.4 * k} ry={9 * k} fill={i % 2 ? "#6f5a73" : "#8a9a86"} transform={`rotate(${rot(9, i, 10)})`} />
      ))}
      {/* outer petals: lilac */}
      {Array.from({ length: 8 }, (_, i) => (
        <ellipse key={`a${i}`} cx={0} cy={-10.5 * k} rx={5.2 * k} ry={8.2 * k} fill="#c9b5e8" stroke="#b49bd8" strokeWidth={0.5} transform={`rotate(${rot(8, i)})`} />
      ))}
      {/* middle petals: coral */}
      {Array.from({ length: 6 }, (_, i) => (
        <ellipse key={`b${i}`} cx={0} cy={-7 * k} rx={4.2 * k} ry={6.4 * k} fill="#f47c6c" stroke="#e4604f" strokeWidth={0.5} transform={`rotate(${rot(6, i, 30)})`} />
      ))}
      {/* inner petals: ivory */}
      {Array.from({ length: 5 }, (_, i) => (
        <ellipse key={`c${i}`} cx={0} cy={-4 * k} rx={3 * k} ry={4.4 * k} fill="#fff8f3" stroke="#eadfd8" strokeWidth={0.5} transform={`rotate(${rot(5, i, 12)})`} />
      ))}
      <circle r={2.2 * k} fill="#d9a441" />
    </g>
  );
}

/**
 * One place setting, drawn at (0,0) with the guest's chair toward +y (so rotate it to face the chair):
 * charger and plate, fork and knife, a folded lilac napkin and a glass. Units are SVG user units
 * (100 per metre on the floor plan).
 */
export function PlaceSetting({ s = 1 }: { s?: number }) {
  return (
    <g transform={`scale(${s})`} aria-hidden="true">
      {/* napkin */}
      <rect x={-21} y={-5} width={8} height={15} rx={1.6} fill="#c9b5e8" stroke="#b49bd8" strokeWidth={0.6} />
      <path d="M-21 0 H-13" stroke="#b49bd8" strokeWidth={0.6} />
      {/* fork */}
      <path d="M-10 -8 V8 M-11.6 -8 V-3 M-8.4 -8 V-3" stroke="#a89aa8" strokeWidth={1} strokeLinecap="round" fill="none" />
      {/* plate */}
      <circle r={11.5} fill="#ffffff" stroke="#d9cac1" strokeWidth={0.9} />
      <circle r={7.6} fill="none" stroke="#e2d4cb" strokeWidth={0.8} />
      <circle r={12.8} fill="none" stroke="#d9a441" strokeWidth={0.6} strokeOpacity={0.6} />
      {/* knife */}
      <path d="M10 -8 V8" stroke="#a89aa8" strokeWidth={1.6} strokeLinecap="round" />
      {/* glass */}
      <circle cx={16} cy={-13} r={4} fill="#f4effb" stroke="#c9b5e8" strokeWidth={0.9} />
    </g>
  );
}
