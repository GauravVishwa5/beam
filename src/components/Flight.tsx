/** Decorative artwork. The folded plane repeats the two points of the Beam mark. */
export function Flight() {
  return (
    <svg className="beam-flight" viewBox="0 0 460 184" aria-hidden="true" focusable="false">
      <ellipse cx="230" cy="163" rx="81" ry="7" fill="var(--flight-shadow)" />
      <path d="M9 140C115 169 145 66 91 75S97 166 203 103M312 83Q392 112 445 31"
        stroke="var(--flight-line)" strokeDasharray="5 8" strokeWidth="2" strokeLinecap="round" fill="none" />
      <g transform="rotate(-14 106 61)">
        <rect x="77" y="34" width="59" height="46" rx="8" fill="var(--flight-peach)" />
        <circle cx="117" cy="47" r="7" fill="var(--flight-sun)" />
        <path d="m77 66 18-17 16 17 9-8 16 14q0 8-8 8H85q-8 0-8-8Z" fill="var(--flight-coral)" />
      </g>
      <g transform="rotate(14 366 114)">
        <rect x="344" y="88" width="44" height="55" rx="7" fill="var(--flight-mint)" />
        <path d="M354 102h15m-15 11h24m-24 11h20" fill="none" stroke="var(--flight-teal)" strokeWidth="4" strokeLinecap="round"/>
      </g>
      <path fill="var(--flight-ink)" d="m205 96 10 57 101-135Z"/>
      <path fill="var(--flight-lilac)" d="m215 153 35-30-19-21Z"/>
      <g className="beam-wing">
        <path fill="var(--flight-purple)" d="M313 14q7-2 5 6l-38 126q-2 8-9 3l-48-42 67-69-86 59-61-19q-9-4 0-8Z"/>
        <path fill="var(--flight-light)" d="M313 14 204 97l-61-19q-9-4 0-8Z"/>
        <path fill="var(--flight-lilac)" d="m204 97 109-83-90 93-8 46Z"/>
        <path fill="var(--flight-mint)" d="m243 97 8 5-9 4-4-3 6-2-5-2Z"/>
        <path fill="var(--flight-paper)" d="m249 93 13 8-15 8-4-3 10-5-9-6Z"/>
      </g>
      <path d="M156 125h27m-15 12h15M376 34v16m-8-8h16M46 102v10m-5-5h10" stroke="var(--flight-line)" strokeLinecap="round" strokeWidth="3"/>
    </svg>
  )
}
