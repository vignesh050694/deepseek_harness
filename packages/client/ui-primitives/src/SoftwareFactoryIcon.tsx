/**
 * SoftwareFactoryIcon: Clean industrial tech / software factory icon.
 * @module @deepseek-ai/dsh-client-ui-primitives/SoftwareFactoryIcon
 */

import type { IconProps } from './icons/props.ts'

/**
 * Render the modern Software Factory icon (factory building + circuit / gears).
 * @param props.size - icon size in px (default 22).
 * @param props.className - extra class for layout placement.
 * @returns the SVG element.
 */
export function SoftwareFactoryIcon({ size = 22, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      {/* Factory Base & Chimneys */}
      <path
        d="M2 20H22"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M4 20V10L8.5 13.5V10L13 13.5V4L20 8.5V20H4Z"
        fill="currentColor"
        fillOpacity="0.15"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Tech / Digital Windows / Code brackets */}
      <circle cx="7" cy="16.5" r="1" fill="currentColor" />
      <circle cx="11" cy="16.5" r="1" fill="currentColor" />
      <circle cx="15" cy="16.5" r="1" fill="currentColor" />
      <rect x="15" y="11" width="2.5" height="2.5" rx="0.5" fill="currentColor" />
    </svg>
  )
}
