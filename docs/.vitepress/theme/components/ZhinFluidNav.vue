<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue'

let cleanup: (() => void) | undefined

onMounted(() => {
  if (typeof window === 'undefined') return
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
  if (reduced.matches) return

  let activeNav: HTMLElement | null = null

  const onPointerMove = (e: PointerEvent) => {
    const target = e.target as HTMLElement | null
    const nav = target?.closest('.VPNavBar') as HTMLElement | null
    if (!nav) {
      if (activeNav) {
        activeNav.style.setProperty('--nav-mo', '0')
        activeNav = null
      }
      return
    }
    const rect = nav.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    const x = ((e.clientX - rect.left) / rect.width) * 100
    const y = ((e.clientY - rect.top) / rect.height) * 100
    nav.style.setProperty('--nav-mx', `${x.toFixed(1)}%`)
    nav.style.setProperty('--nav-my', `${y.toFixed(1)}%`)
    nav.style.setProperty('--nav-mo', '1')
    activeNav = nav
  }

  const onPointerLeave = () => {
    if (activeNav) {
      activeNav.style.setProperty('--nav-mo', '0')
      activeNav = null
    }
  }

  window.addEventListener('pointermove', onPointerMove, { passive: true })
  document.addEventListener('pointerleave', onPointerLeave, { passive: true })
  cleanup = () => {
    window.removeEventListener('pointermove', onPointerMove)
    document.removeEventListener('pointerleave', onPointerLeave)
  }
})

onUnmounted(() => {
  cleanup?.()
})
</script>

<template>
  <!-- Subtle SVG optical refraction filter for Fluid Liquid Glass specular surfaces -->
  <svg
    aria-hidden="true"
    focusable="false"
    style="position:fixed;width:0;height:0;overflow:hidden;pointer-events:none"
  >
    <defs>
      <filter id="zhin-liquid-refract" x="-5%" y="-5%" width="110%" height="110%">
        <feTurbulence
          type="fractalNoise"
          baseFrequency="0.012 0.032"
          numOctaves="2"
          seed="7"
          result="noise"
        />
        <feGaussianBlur in="noise" stdDeviation="1.4" result="smoothNoise" />
        <feDisplacementMap
          in="SourceGraphic"
          in2="smoothNoise"
          scale="3.2"
          xChannelSelector="R"
          yChannelSelector="G"
        />
      </filter>
    </defs>
  </svg>
</template>
