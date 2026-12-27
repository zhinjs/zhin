<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue'

let cleanup: (() => void) | undefined

onMounted(() => {
  if (typeof window === 'undefined') return
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

  let activeEl: HTMLElement | null = null

  const onPointerMove = (e: PointerEvent) => {
    const target = e.target as HTMLElement | null
    const surface = target?.closest('.VPNavBar, .VPMenu') as HTMLElement | null
    if (activeEl && activeEl !== surface) {
      activeEl.style.setProperty('--nav-mo', '0')
      activeEl = null
    }
    if (!surface) return
    const rect = surface.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    const x = ((e.clientX - rect.left) / rect.width) * 100
    const y = ((e.clientY - rect.top) / rect.height) * 100
    surface.style.setProperty('--nav-mx', `${x.toFixed(1)}%`)
    surface.style.setProperty('--nav-my', `${y.toFixed(1)}%`)
    surface.style.setProperty('--nav-mo', '1')
    activeEl = surface
  }

  const onPointerLeave = () => {
    if (activeEl) {
      activeEl.style.setProperty('--nav-mo', '0')
      activeEl = null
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

<template></template>
