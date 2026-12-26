<script setup lang="ts">
import { computed } from 'vue'
import { useData } from 'vitepress'

withDefaults(defineProps<{ heading?: string }>(), { heading: '' })

const { lang } = useData()
const isEn = computed(() => lang.value === 'en-US')
</script>

<template>
  <section class="zhin-duo-section">
    <h2 v-if="heading" class="zhin-duo-section__title">{{ heading }}</h2>
    <div class="zhin-duo">
      <div class="zhin-duo__col"><slot name="left" /></div>
      <div class="zhin-duo__col"><slot name="right" /></div>
    </div>
    <p v-if="$slots.default" class="zhin-duo-section__more"><slot /></p>

    <!-- Closing Liquid Glass CTA Banner -->
    <div class="zhin-cta-banner">
      <div class="zhin-cta-banner__text">
        <h3>{{ isEn ? 'Ready to ship your first cross-platform bot?' : '准备好 1 分钟跑起你的第一个跨平台 Bot 了吗？' }}</h3>
        <p>{{ isEn ? 'Zero platform accounts required to develop locally — connect 20+ platforms when ready.' : '内置沙盒零账号即可开写，准备好后再接入 QQ、微信、飞书、Discord 等 20+ 平台。' }}</p>
      </div>
      <div class="zhin-cta-banner__actions">
        <a class="zhin-cta-btn zhin-cta-btn--primary" :href="isEn ? '/en/getting-started/' : '/getting-started/'">
          {{ isEn ? 'Start Building →' : '立即快速开始 →' }}
        </a>
        <a class="zhin-cta-btn zhin-cta-btn--glass" href="https://console.zhin.dev" target="_blank" rel="noreferrer">
          {{ isEn ? 'Open Remote Console ↗' : '打开 Remote Console ↗' }}
        </a>
      </div>
    </div>
  </section>
</template>

<style scoped>
.zhin-duo-section {
  max-width: 1120px;
  margin: 0 auto;
  padding: 76px 24px 0;
}

.zhin-duo-section__title {
  margin: 0 0 32px;
  font-size: clamp(24px, 3vw, 32px);
  font-weight: 800;
  letter-spacing: -0.025em;
  color: var(--zhin-ink);
  border: none;
}

.zhin-duo-section__title::after {
  content: "";
  display: block;
  width: 54px;
  height: 3.5px;
  margin-top: 10px;
  border-radius: 999px;
  background: var(--zhin-rainbow);
}

.zhin-duo {
  display: grid;
  grid-template-columns: minmax(0, 1.18fr) minmax(0, 0.82fr);
  gap: 20px;
}

@media (max-width: 900px) { .zhin-duo { grid-template-columns: 1fr; } }

.zhin-duo__col {
  position: relative;
  overflow: hidden;
  min-width: 0;
  padding: 26px 26px 24px;
  border-radius: 26px;
  border: 1.5px solid var(--zhin-glass-border-outer);
  background: var(--zhin-glass-bg);
  background-image:
    radial-gradient(circle at 0% 0%, color-mix(in srgb, var(--zhin-c6) 16%, transparent), transparent 48%),
    var(--zhin-glass-sheen);
  -webkit-backdrop-filter: var(--zhin-glass-blur);
  backdrop-filter: var(--zhin-glass-blur);
  box-shadow: var(--zhin-glass-shadow);
}

.zhin-duo__col:last-child {
  background-image:
    radial-gradient(circle at 100% 0%, color-mix(in srgb, var(--zhin-c3) 16%, transparent), transparent 48%),
    var(--zhin-glass-sheen);
}

.zhin-duo__col :deep(p:first-child) {
  margin-top: 0;
  font-size: 14px;
  color: var(--zhin-ink-2);
}

.zhin-duo__col :deep([class*='language-']) {
  margin-top: 12px;
  font-size: 13px;
}

.zhin-duo-section__more {
  margin-top: 20px;
  font-size: 14px;
  color: var(--zhin-ink-2);
}

.zhin-duo-section__more :deep(a) {
  color: var(--vp-c-brand-dark);
  font-weight: 500;
}

.dark .zhin-duo-section__more :deep(a) {
  color: var(--vp-c-brand-light);
}

/* Closing Liquid Glass CTA Banner */
.zhin-cta-banner {
  margin-top: 48px;
  padding: 32px 34px;
  border-radius: 28px;
  border: 1.5px solid var(--zhin-glass-border);
  background: var(--zhin-glass-bg-strong);
  background-image:
    radial-gradient(ellipse 60% 100% at 10% 0%, color-mix(in srgb, var(--zhin-c6) 22%, transparent), transparent 65%),
    radial-gradient(ellipse 60% 100% at 90% 100%, color-mix(in srgb, var(--zhin-c3) 20%, transparent), transparent 65%),
    var(--zhin-glass-sheen);
  -webkit-backdrop-filter: var(--zhin-glass-blur);
  backdrop-filter: var(--zhin-glass-blur);
  box-shadow: var(--zhin-glass-shadow);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
}

.zhin-cta-banner__text h3 {
  margin: 0 0 6px;
  font-size: clamp(20px, 2.6vw, 25px);
  font-weight: 800;
  letter-spacing: -0.02em;
  color: var(--zhin-ink);
  border: none;
}

.zhin-cta-banner__text p {
  margin: 0;
  font-size: 14.5px;
  color: var(--zhin-ink-2);
}

.zhin-cta-banner__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}

.zhin-cta-btn {
  display: inline-flex;
  align-items: center;
  padding: 11px 22px;
  border-radius: 999px;
  font-size: 14.5px;
  font-weight: 700;
  text-decoration: none !important;
  transition: transform 180ms ease, box-shadow 180ms ease, border-color 180ms ease;
}

.zhin-cta-btn:focus-visible {
  outline: 2.5px solid var(--vp-c-brand-1);
  outline-offset: 2px;
}

@media (max-width: 768px) {
  .zhin-duo__col {
    padding: 18px 16px;
  }
  .zhin-cta-banner {
    padding: 22px 20px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .zhin-cta-btn {
    transition: none;
  }
}

.zhin-cta-btn--primary {
  color: #fff !important;
  border: 1px solid rgba(255, 255, 255, 0.35);
  background: linear-gradient(135deg, #229a6b 0%, #10b2c0 55%, #3b82f6 100%);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.5), 0 12px 28px -8px rgba(20, 168, 150, 0.5);
}

.zhin-cta-btn--primary:hover {
  transform: translateY(-2px);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.65), 0 16px 34px -6px rgba(20, 168, 150, 0.62);
}

.zhin-cta-btn--glass {
  color: var(--zhin-ink) !important;
  border: 1px solid var(--zhin-glass-border);
  background: var(--zhin-glass-bg);
  box-shadow: var(--zhin-glass-shadow);
}

.zhin-cta-btn--glass:hover {
  transform: translateY(-2px);
  border-color: var(--vp-c-brand);
}
</style>
