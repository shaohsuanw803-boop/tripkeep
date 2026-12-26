import './cat-avatar.css'

// Keep the app icon and the assistant identical. The mask is in the original
// 96 × 96 viewBox. Only the left eye closes, once per pointer entry.
export function CatAvatar({ size, className }: { size: number; className?: string }) {
  return (
    <span className="catAvatar" aria-hidden="true">
      <img className={className} width={size} height={size} src="./green-cat.svg" alt="" />
      <svg className="catLid" viewBox="0 0 96 96" focusable="false">
        <ellipse cx="32" cy="55" rx="10" ry="11" fill="#101412" />
        <path
          d="M25 57 Q31 48 39 56"
          stroke="#faffdc"
          strokeWidth="4.2"
          strokeLinecap="round"
          fill="none"
        />
      </svg>
    </span>
  )
}
