import { useId } from 'react'
import { cap, ring, tail, uite } from './logo-shapes.js'

// On dark the blues are lighter, or the letters would sink into it.
const blue = {
  light: 'light-dark(#4a80f5, #8fb0ff)',
  top: 'light-dark(#3a6cf0, #7ea2ff)',
  middle: 'light-dark(#2f60e2, #6e96ff)',
  tail: 'light-dark(#2a58d6, #5c88fa)',
  bottom: 'light-dark(#2652cc, #5c88fa)',
  deep: 'light-dark(#1d45bd, #4f7df5)',
}

function Q() {
  const id = useId()
  return (
    <>
      <linearGradient id={`${id}ring`} gradientUnits="userSpaceOnUse" x1="150" y1="620" x2="640" y2="180">
        <stop offset="0" stopColor={blue.light} />
        <stop offset="0.5" stopColor={blue.middle} />
        <stop offset="1" stopColor={blue.deep} />
      </linearGradient>
      <linearGradient id={`${id}tail`} gradientUnits="userSpaceOnUse" x1="400" y1="400" x2="700" y2="690">
        <stop offset="0" stopColor={blue.tail} />
        <stop offset="1" stopColor={blue.light} />
      </linearGradient>
      <path d={ring} fill={`url(#${id}ring)`} />
      <path d={tail} fill={`url(#${id}tail)`} />
    </>
  )
}

/** The whole logo. */
export function Logo({ height = 26 }) {
  const id = useId()
  return (
    <svg className="logo" width={(height * 2400) / 478} height={height} viewBox="0 0 2400 478" role="img" aria-label="Quitecap">
      <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="0" y1="4" x2="0" y2="474">
        <stop offset="0" stopColor={blue.top} />
        <stop offset="1" stopColor={blue.bottom} />
      </linearGradient>
      <g transform="translate(-30.2 -43.2) scale(0.6857)"><Q /></g>
      <path d={uite} fill="light-dark(#15203b, #ffffff)" />
      <path d={cap} fill={`url(#${id})`} />
    </svg>
  )
}

/** The Q alone, where there is no room for the name. */
export function Mark({ width = 30 }) {
  return (
    <svg className="mark" width={width} height={(width * 615) / 728} viewBox="50 69 728 615" role="img" aria-label="Quitecap"><Q /></svg>
  )
}
