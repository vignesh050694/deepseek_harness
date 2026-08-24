// quogen 'q' monogram, traced from the supplied wordmark raster and centred in
// a 50x50 box so the glyph's 32:44 portrait ratio does not drive layout. The
// square box is what callers size against; ink rides currentColor.

import type { IconProps } from './icons/props.ts'

/**
 * Render the brand monogram.
 * @param props.size - box edge in px (default 24; the box is square).
 * @param props.className - extra class for layout placement.
 * @returns the monogram svg (aria-hidden; pair with the wordmark for accessibility).
 */
export function BrandMark({ size = 24, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      className={className}
      viewBox="0 0 50 50"
      fill="none"
      fillRule="evenodd"
      aria-hidden="true"
    >
      <path d="M23.79 3.05C26.15 3.1 28.44 3.22 30.61 4.26C31.28 4.57 32.35 5.53 32.94 5.71C33.61 5.92 32.81 4.04 33.37 3.97C35.12 3.75 36.89 3.82 38.65 3.77C39.76 3.75 39.61 6.59 39.62 6.63C39.7 7.14 39.92 7.62 40.01 8.13C40.12 8.83 40.09 9.56 40.2 10.26C40.29 10.85 40.51 11.41 40.59 12C40.78 13.47 40.88 14.94 41.02 16.41C41.02 26.57 41.43 36.75 41.02 46.9C41.01 47.31 40.21 46.99 39.81 46.9C38.35 46.57 36.66 45.78 35.7 44.58C33.04 41.26 34.17 35.31 33.91 31.85C33.9 31.7 33.6 31.79 33.47 31.85C33.29 31.93 33.2 32.13 33.04 32.24C32.73 32.43 32.37 32.53 32.07 32.72C31.26 33.22 30.49 33.79 29.6 34.12C27.07 35.09 22.27 35.36 19.77 34.32C12.63 32.96 8.32 25.08 8.98 18.1C9.31 14.62 8.93 15.59 9.8 13.84C10.07 12.54 10.72 11.38 11.4 10.31C14.28 5.74 18.11 3.26 23.79 3.05ZM24.56 9.44C21.81 9.54 19.1 10.93 17.69 13.41C17.49 13.76 17.39 14.16 17.21 14.52C16.86 15.19 16.45 15.85 16.38 16.6C16.24 18.32 16.38 20.05 16.38 21.78C16.63 22.31 16.74 22.89 16.96 23.43C17.81 25.45 17.19 23.77 17.93 24.83C19.63 27.24 21.88 28.17 24.76 28.51C30.12 28.34 32.89 25.22 33.91 19.99C33.91 18.45 34.1 17.25 33.62 15.83C32.66 13.05 30.28 9.87 27.08 9.49C26.25 9.39 25.4 9.45 24.56 9.44Z" fill="currentColor"/>
    </svg>
  )
}
