// A little bull in shades for the blind round.
export function Mascot() {
  return (
    <svg className="mascot" aria-hidden="true" viewBox="0 0 128 94">
      <g stroke="#25232a" strokeWidth="2.7" strokeLinecap="round" strokeLinejoin="round">
        <g transform="rotate(-9 68 52)">
          <path fill="#fff7da" d="M46 36Q30 35 25 13C14 27 19 47 38 52M85 34Q96 30 101 14Q114 39 92 47" />
          <path fill="#ffbb22" d="M35 46Q20 38 12 50Q14 67 35 59M93 42Q104 37 116 46Q112 62 90 57" />
          <path d="M18 52Q24 50 27 54M109 48L102 51" stroke="#9f5d21" fill="none" strokeWidth="2" />
          <path
            fill="#ffcf28"
            d="M30 51Q32 28 53 25L51 19L62 23L68 17L73 25Q95 26 99 49C101 69 91 81 64 82C45 83 24 72 30 51Z"
          />
          <path fill="#ffaf20" d="M36 62Q42 73 65 77Q86 77 94 65Q86 82 59 80Q41 79 36 62" stroke="none" />
          <path
            fill="#ffdf8a"
            d="M39 63C42 54 54 53 66 55C83 55 88 62 85 71C81 82 50 84 42 76Q36 71 39 63Z"
          />
          <path d="M51 64L52 66M70 64L69 66" strokeWidth="3.8" />
          <path fill="none" d="M55 72Q60 76 66 71" strokeWidth="2.1" />
          <path
            fill="#24242a"
            d="M25 39Q35 37 61 40L67 40L99 38L99 42L95 43Q93 57 83 57Q71 59 67 45L61 45Q58 58 47 58Q34 59 32 43L25 43Z"
          />
          <path d="M39 50L45 44M45 52L52 45M74 50L80 44M80 52L87 45" stroke="#fff" strokeWidth="2.5" />
          <path
            fill="#38353a"
            d="M78 84Q72 81 74 74Q75 69 79 69L84 70L87 67Q92 66 95 72L97 78Q90 86 78 84Z"
          />
          <path stroke="#15151a" d="M84 70L85 75" />
        </g>
        <path
          fill="#ffca20"
          stroke="#f3b601"
          strokeWidth="1.5"
          d="M11 14L13 20L19 22L13 24L11 30L9 24L3 22L9 20Z"
        />
        <path
          d="M108 11C109 3 121 4 120 11C119 16 113 15 114 20M114 26V26.2"
          strokeWidth="3.6"
          stroke="var(--ink)"
          fill="none"
          transform="rotate(13 114 17)"
        />
      </g>
    </svg>
  )
}

export function Fire() {
  return (
    <svg width="20" height="22" viewBox="0 0 24 26" aria-hidden="true">
      <path
        d="M12 24C5 24 2 19 3 14C4 11 6 9 6 7C8 8 9 10 9 11C13 7 10 3 14 1C14 6 21 9 21 15C21 20 18 24 12 24Z"
        fill="#ff812e"
      />
      <path
        d="M12 24C6 23 7 17 10 15C10 17 11 17 12 18C14 16 14 14 14 13C20 20 15 24 12 24Z"
        fill="#ffd13a"
      />
    </svg>
  )
}
