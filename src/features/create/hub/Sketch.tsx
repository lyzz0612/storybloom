import styles from "./Hub.module.css";

export function Sketch({ kind }: { kind: "story" | "draft" }) {
  return <svg aria-hidden viewBox="0 0 196 150" className={styles.sketch} fill="none" stroke="currentColor"
    strokeWidth="2" strokeLinejoin="round" strokeLinecap="round">
    <ellipse cx="97" cy="126" rx="77" ry="8" fill="currentColor" opacity=".12" stroke="none" />
    {kind === "story" ? <g transform="rotate(7 96 76)">
      <path d="M22 48 99 59 173 48V122Q138 113 98 128 58 113 22 122Z" fill="currentColor" />
      <path d="M26 44Q70 33 98 58 132 32 170 44V115Q131 109 98 123 65 109 26 115Z" fill="var(--sb-paper)" />
      <path d="M32 37Q70 32 98 55 125 33 163 37V109Q129 103 98 120 65 103 32 109Z" fill="var(--sb-surface)" />
      <path d="M98 55V120M44 55Q66 54 85 65M44 66Q66 65 85 76M44 77Q66 76 85 87M44 88Q58 87 69 91" />
      <path d="M110 74 123 57 132 64 142 50 153 57V87Q129 85 110 96Z" fill="currentColor" opacity=".28" />
      <path d="M110 99Q130 89 152 90M110 69 124 55 131 60 143 48 153 54M132 103 142 101V126L137 123 132 128Z" fill="currentColor" />
      <path d="M98 9Q97 23 84 26 98 27 100 42 102 27 114 25 100 24 98 9Z" fill="var(--sb-paper)" />
      <path d="M65 14V29M57 21H72M137 13V25M131 19H143" />
    </g> : <>
      <path d="M61 34 143 20 161 110 78 126Z" fill="currentColor" opacity=".3" />
      <g transform="rotate(-11 96 70)">
        <path d="M51 17H133V122H51Z" fill="var(--sb-surface)" />
        <path d="M62 29H122V71H62Z" fill="var(--sb-sage-soft)" />
        <path d="M62 64 83 45 101 61 113 51 122 58V71H62Z" fill="currentColor" opacity=".55" />
        <circle cx="106" cy="41" r="5" fill="var(--sb-paper)" />
        <path d="M62 83H111M62 93H99M62 103H81" />
      </g>
      <path d="M106 106 113 85 157 32Q166 31 170 42L126 96Z" fill="var(--sb-paper)" />
      <path d="M113 85 125 95M117 89 159 38M151 40 164 50M106 106 110 98 114 102Z" fill="currentColor" />
      <path d="M30 42V62M21 52H40M163 83V95M157 89H169" />
    </>}
  </svg>;
}
