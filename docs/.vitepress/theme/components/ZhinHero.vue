<script setup lang="ts">
import { computed, ref } from 'vue'
import { useData } from 'vitepress'

const { lang } = useData()
const isEn = computed(() => lang.value === 'en-US')

withDefaults(defineProps<{
  eyebrow?: string
  title?: string
  tagline?: string
  logo?: string
}>(), {
  eyebrow: 'TypeScript · ESM · Plugin Runtime',
  title: 'Zhin.js',
  tagline: '',
  logo: '/logo.svg',
})

const previewMode = ref<'native' | 'fallback'>('native')
const votes = ref({ yes: 18, wait: 6 })
const voted = ref<'yes' | 'wait' | null>(null)

const totalVotes = computed(() => votes.value.yes + votes.value.wait)
const yesPct = computed(() => Math.round((votes.value.yes / totalVotes.value) * 100))
const waitPct = computed(() => 100 - yesPct.value)

function castVote(choice: 'yes' | 'wait') {
  if (voted.value === choice) return
  if (voted.value) votes.value[voted.value] -= 1
  votes.value[choice] += 1
  voted.value = choice
}

const spotlight = ref({ x: 50, y: 50, active: false })
function onCardMove(e: MouseEvent) {
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
  spotlight.value = {
    x: ((e.clientX - rect.left) / rect.width) * 100,
    y: ((e.clientY - rect.top) / rect.height) * 100,
    active: true,
  }
}
function onCardLeave() {
  spotlight.value.active = false
}

const stats = computed(() => isEn.value
  ? [
      { value: '20+', label: 'Chat Platforms' },
      { value: '<10MB', label: 'IM Core Package' },
      { value: '0', label: 'Accounts to Start' },
    ]
  : [
      { value: '20+', label: '原生平台适配器' },
      { value: '<10MB', label: '纯 IM 核心包体' },
      { value: '0 门槛', label: '内置沙盒开箱即聊' },
    ])

const platforms = computed(() =>
  isEn.value
    ? ['QQ', 'WeChat', 'Lark', 'DingTalk', 'Discord', 'Telegram', 'Slack', 'KOOK']
    : ['QQ', '微信', '飞书', '钉钉', 'Discord', 'Telegram', 'Slack', 'KOOK'],
)
</script>

<template>
  <div class="zhin-hero">
    <div class="zhin-hero__orb zhin-hero__orb--1" aria-hidden="true"></div>
    <div class="zhin-hero__orb zhin-hero__orb--2" aria-hidden="true"></div>
    <div class="zhin-hero__orb zhin-hero__orb--3" aria-hidden="true"></div>

    <div class="zhin-hero__inner">
      <div class="zhin-hero__text">
        <p class="zhin-hero__eyebrow">
          <i class="zhin-hero__dot" aria-hidden="true"></i>
          <span>{{ eyebrow }}</span>
        </p>

        <div class="zhin-hero__brand-row">
          <div class="zhin-hero__mini-logo">
            <img :src="logo" :alt="title" />
          </div>
          <h1 class="zhin-hero__title">{{ title }}</h1>
        </div>

        <p class="zhin-hero__tagline"><slot>{{ tagline }}</slot></p>

        <div class="zhin-hero__actions">
          <a class="zhin-btn zhin-btn--brand" :href="isEn ? '/en/getting-started/' : '/getting-started/'">
            <span>{{ isEn ? 'Quick Start' : '快速开始' }}</span>
            <span class="zhin-btn__arrow" aria-hidden="true">→</span>
          </a>
          <a class="zhin-btn zhin-btn--ghost" :href="isEn ? '/en/getting-started/introduction#demo' : '/getting-started/introduction#demo'">
            {{ isEn ? '1-Min Demo' : '1 分钟演示' }}
          </a>
          <a class="zhin-btn zhin-btn--ghost" :href="isEn ? '/en/customer/' : '/customer/'">
            {{ isEn ? 'For Operators' : '运营 / 群主入口' }}
          </a>
          <a class="zhin-btn zhin-btn--ghost" href="https://github.com/zhinjs/zhin" target="_blank" rel="noreferrer">
            GitHub ↗
          </a>
        </div>

        <div class="zhin-hero__stats">
          <div v-for="stat in stats" :key="stat.label" class="zhin-hero__stat">
            <strong>{{ stat.value }}</strong>
            <span>{{ stat.label }}</span>
          </div>
        </div>
      </div>

      <!-- Right: Live Interactive Cross-Platform Liquid Glass Showcase -->
      <div class="zhin-hero__stage">
        <div class="zhin-hero__aurora-ring" aria-hidden="true"></div>

        <div
          class="zhin-showcase"
          :style="{
            '--mx': `${spotlight.x}%`,
            '--my': `${spotlight.y}%`,
            '--mo': spotlight.active ? 1 : 0,
          }"
          @mousemove="onCardMove"
          @mouseleave="onCardLeave"
        >
          <div class="zhin-showcase__shine" aria-hidden="true"></div>

          <!-- Top Bar: Live Platform Mode Switcher -->
          <div class="zhin-showcase__head">
            <div class="zhin-showcase__title">
              <span class="zhin-showcase__live" aria-hidden="true"></span>
              <span>{{ isEn ? 'Live JSX Card Projection' : '跨平台 JSX 互动卡 · 实时体验' }}</span>
            </div>
            <div class="zhin-showcase__switch" role="tablist">
              <button
                type="button"
                role="tab"
                :aria-selected="previewMode === 'native'"
                :class="['zhin-showcase__tab', { 'is-active': previewMode === 'native' }]"
                @click="previewMode = 'native'"
              >
                {{ isEn ? 'Buttons' : '原生按钮' }}
              </button>
              <button
                type="button"
                role="tab"
                :aria-selected="previewMode === 'fallback'"
                :class="['zhin-showcase__tab', { 'is-active': previewMode === 'fallback' }]"
                @click="previewMode = 'fallback'"
              >
                {{ isEn ? 'Text Fallback' : '纯文本降级' }}
              </button>
            </div>
          </div>

          <!-- Interactive Chat Message Bubble -->
          <div class="zhin-showcase__body">
            <div class="zhin-showcase__user-msg">
              <code>/poll {{ isEn ? 'Ship v1.12 today?' : '今天发版吗？' }}</code>
            </div>

            <div class="zhin-showcase__bot-card">
              <div class="zhin-showcase__card-head">
                <strong>📊 {{ isEn ? 'Ship v1.12 today?' : '今天发版吗？' }}</strong>
                <span class="zhin-showcase__count">{{ totalVotes }} {{ isEn ? 'votes' : '票' }}</span>
              </div>

              <!-- Animated Progress Bars -->
              <div class="zhin-showcase__bars">
                <div class="zhin-showcase__bar-row">
                  <div class="zhin-showcase__bar-meta">
                    <span>👍 {{ isEn ? 'Yes, ship it' : '赞成发版' }}</span>
                    <strong>{{ yesPct }}%</strong>
                  </div>
                  <div class="zhin-showcase__track">
                    <span class="zhin-showcase__fill zhin-showcase__fill--yes" :style="{ width: `${yesPct}%` }"></span>
                  </div>
                </div>
                <div class="zhin-showcase__bar-row">
                  <div class="zhin-showcase__bar-meta">
                    <span>🤔 {{ isEn ? 'Wait a bit' : '再议一下' }}</span>
                    <strong>{{ waitPct }}%</strong>
                  </div>
                  <div class="zhin-showcase__track">
                    <span class="zhin-showcase__fill zhin-showcase__fill--wait" :style="{ width: `${waitPct}%` }"></span>
                  </div>
                </div>
              </div>

              <!-- Mode A: Interactive Native Buttons -->
              <div v-if="previewMode === 'native'" class="zhin-showcase__btns">
                <button
                  type="button"
                  :class="['zhin-showcase__act', { 'is-picked': voted === 'yes' }]"
                  @click="castVote('yes')"
                >
                  👍 {{ isEn ? 'Yes' : '赞成' }}
                </button>
                <button
                  type="button"
                  :class="['zhin-showcase__act', { 'is-picked': voted === 'wait' }]"
                  @click="castVote('wait')"
                >
                  🤔 {{ isEn ? 'Wait' : '再议' }}
                </button>
              </div>

              <!-- Mode B: Automatic Plain-Text Number Fallback -->
              <div v-else class="zhin-showcase__fallback">
                <p>{{ isEn ? 'Reply with a number to vote:' : '纯文本平台自动降级，回复序号即可投票：' }}</p>
                <div class="zhin-showcase__fallback-opts">
                  <button type="button" :class="{ 'is-picked': voted === 'yes' }" @click="castVote('yes')">
                    <code>1</code> {{ isEn ? 'Yes' : '赞成' }}
                  </button>
                  <button type="button" :class="{ 'is-picked': voted === 'wait' }" @click="castVote('wait')">
                    <code>2</code> {{ isEn ? 'Wait' : '再议' }}
                  </button>
                </div>
              </div>
            </div>
          </div>

          <!-- Footer: Live Platform Pills -->
          <div class="zhin-showcase__foot">
            <span v-for="p in platforms" :key="p" class="zhin-showcase__plat">{{ p }}</span>
            <span class="zhin-showcase__plat zhin-showcase__plat--more">+12</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.zhin-hero {
  position: relative;
  overflow: hidden;
  margin: 0 -24px;
  padding: 108px 24px 56px;
}

.zhin-hero__orb {
  position: absolute;
  border-radius: 50%;
  filter: blur(78px);
  pointer-events: none;
  opacity: 0.78;
}

.zhin-hero__orb--1 {
  width: 540px;
  height: 540px;
  top: -160px;
  left: -80px;
  background: radial-gradient(circle, rgba(20, 184, 196, 0.44), rgba(47, 158, 110, 0.18) 58%, transparent 74%);
  animation: zhin-orb-drift 14s ease-in-out infinite;
}

.zhin-hero__orb--2 {
  width: 580px;
  height: 580px;
  top: -110px;
  right: -60px;
  background: radial-gradient(circle, rgba(139, 92, 246, 0.36), rgba(79, 143, 247, 0.3) 54%, transparent 74%);
  animation: zhin-orb-drift 18s ease-in-out infinite reverse;
}

.zhin-hero__orb--3 {
  width: 440px;
  height: 440px;
  bottom: -180px;
  left: 36%;
  background: radial-gradient(circle, rgba(236, 95, 143, 0.26), rgba(245, 158, 11, 0.14) 55%, transparent 72%);
  animation: zhin-orb-drift 16s ease-in-out infinite;
}

@keyframes zhin-orb-drift {
  0%, 100% { transform: translate(0, 0) scale(1); }
  50% { transform: translate(24px, -18px) scale(1.08); }
}

.zhin-hero__inner {
  position: relative;
  max-width: 1140px;
  margin: 0 auto;
  display: grid;
  grid-template-columns: minmax(0, 1.08fr) minmax(0, 0.92fr);
  align-items: center;
  gap: 48px;
}

.zhin-hero__text {
  min-width: 0;
}

.zhin-hero__eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  margin: 0 0 18px;
  padding: 6px 16px;
  border-radius: 999px;
  border: 1px solid var(--zhin-glass-border);
  background: var(--zhin-glass-bg);
  background-image: var(--zhin-glass-sheen);
  -webkit-backdrop-filter: var(--zhin-glass-blur-sm);
  backdrop-filter: var(--zhin-glass-blur-sm);
  box-shadow: var(--zhin-glass-shadow);
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.11em;
  text-transform: uppercase;
  color: var(--vp-c-brand-dark);
}

.dark .zhin-hero__eyebrow {
  color: var(--vp-c-brand-light);
}

.zhin-hero__dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--vp-c-brand);
  box-shadow: 0 0 12px var(--vp-c-brand);
  animation: zhin-dot-pulse 2.2s ease-in-out infinite;
}

@keyframes zhin-dot-pulse {
  0%, 100% { transform: scale(1); opacity: 1; }
  50% { transform: scale(1.35); opacity: 0.65; }
}

.zhin-hero__brand-row {
  display: flex;
  align-items: center;
  gap: 16px;
  margin-bottom: 18px;
}

.zhin-hero__mini-logo {
  display: grid;
  place-items: center;
  width: 64px;
  height: 64px;
  flex-shrink: 0;
  border-radius: 20px;
  border: 1.5px solid var(--zhin-glass-border);
  background: var(--zhin-glass-bg-strong);
  background-image: var(--zhin-glass-sheen);
  -webkit-backdrop-filter: var(--zhin-glass-blur-sm);
  backdrop-filter: var(--zhin-glass-blur-sm);
  box-shadow: var(--zhin-glass-shadow);
}

.zhin-hero__mini-logo img {
  width: 42px;
  height: 42px;
  filter: drop-shadow(0 6px 14px rgba(79, 143, 247, 0.35));
}

.zhin-hero__title {
  margin: 0;
  font-size: clamp(48px, 6.4vw, 76px);
  font-weight: 900;
  line-height: 1.02;
  letter-spacing: -0.035em;
  background: linear-gradient(115deg,
    #1c8f62 0%, #0ea5b7 24%, #3b82f6 48%, #8b5cf6 72%, #ec4899 90%, #1c8f62 100%);
  background-size: 280% 100%;
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  border: none;
  animation: zhin-gradient-shift 10s ease-in-out infinite;
}

.dark .zhin-hero__title {
  background: linear-gradient(115deg,
    #a7f3d0 0%, #5eead4 24%, #93c5fd 48%, #c4b5fd 72%, #f9a8d4 90%, #a7f3d0 100%);
  background-size: 280% 100%;
  -webkit-background-clip: text;
  background-clip: text;
}

@keyframes zhin-gradient-shift {
  0%, 100% { background-position: 0% 50%; }
  50% { background-position: 100% 50%; }
}

.zhin-hero__tagline {
  margin: 0 0 28px;
  font-size: clamp(15.5px, 1.8vw, 18px);
  line-height: 1.82;
  color: var(--zhin-ink-2);
}

.zhin-hero__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}

.zhin-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 11px 22px;
  border-radius: 999px;
  font-size: 14.5px;
  font-weight: 700;
  text-decoration: none !important;
  transition: transform 200ms cubic-bezier(0.2, 0, 0, 1), box-shadow 200ms ease, background 200ms ease, border-color 200ms ease;
}

.zhin-btn__arrow {
  transition: transform 180ms ease;
}

.zhin-btn:hover .zhin-btn__arrow {
  transform: translateX(4px);
}

.zhin-btn--brand {
  position: relative;
  overflow: hidden;
  color: #fff !important;
  border: 1px solid rgba(255, 255, 255, 0.38);
  background: linear-gradient(135deg, #229a6b 0%, #10b2c0 55%, #3b82f6 100%);
  box-shadow:
    inset 0 1.5px 1px rgba(255, 255, 255, 0.55),
    0 14px 34px -8px rgba(20, 168, 150, 0.55);
}

.zhin-btn--brand::after {
  content: "";
  position: absolute;
  inset: 0;
  background: linear-gradient(105deg, transparent 28%, rgba(255, 255, 255, 0.48) 50%, transparent 72%);
  transform: translateX(-120%);
  transition: transform 0.6s ease;
}

.zhin-btn--brand:hover {
  transform: translateY(-2px) scale(1.015);
  box-shadow:
    inset 0 1.5px 1px rgba(255, 255, 255, 0.72),
    0 20px 42px -8px rgba(20, 168, 150, 0.68);
}

.zhin-btn--brand:hover::after {
  transform: translateX(120%);
}

.zhin-btn--ghost {
  color: var(--zhin-ink) !important;
  border: 1px solid var(--zhin-glass-border);
  background: var(--zhin-glass-bg);
  background-image: var(--zhin-glass-sheen);
  -webkit-backdrop-filter: var(--zhin-glass-blur-sm);
  backdrop-filter: var(--zhin-glass-blur-sm);
  box-shadow: var(--zhin-glass-shadow);
}

.zhin-btn--ghost:hover {
  transform: translateY(-2px);
  border-color: var(--vp-c-brand);
  background: var(--zhin-glass-bg-strong);
  color: var(--vp-c-brand-dark) !important;
  box-shadow: var(--zhin-glass-shadow-hover);
}

.dark .zhin-btn--ghost:hover {
  color: var(--vp-c-brand-light) !important;
}

.zhin-hero__stats {
  display: inline-grid;
  grid-template-columns: repeat(3, auto);
  gap: 22px;
  margin-top: 28px;
  padding: 14px 22px;
  border-radius: 20px;
  border: 1px solid var(--zhin-glass-border);
  background: var(--zhin-glass-bg);
  background-image: var(--zhin-glass-sheen);
  -webkit-backdrop-filter: var(--zhin-glass-blur);
  backdrop-filter: var(--zhin-glass-blur);
  box-shadow: var(--zhin-glass-shadow);
}

.zhin-hero__stat {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.zhin-hero__stat + .zhin-hero__stat {
  padding-left: 22px;
  border-left: 1px solid var(--zhin-glass-border-outer);
}

.zhin-hero__stat strong {
  font-size: 20px;
  font-weight: 800;
  letter-spacing: -0.02em;
  color: var(--zhin-ink);
  font-variant-numeric: tabular-nums;
}

.zhin-hero__stat span {
  font-size: 12px;
  font-weight: 500;
  color: var(--zhin-ink-2);
}

/* ── Right: Live Interactive Liquid Glass Showcase ── */
.zhin-hero__stage {
  position: relative;
  min-width: 0;
}

.zhin-hero__aurora-ring {
  position: absolute;
  inset: -18px;
  border-radius: 36px;
  background: conic-gradient(
    from 0deg,
    rgba(47, 158, 110, 0.45),
    rgba(20, 184, 196, 0.48),
    rgba(79, 143, 247, 0.48),
    rgba(139, 92, 246, 0.45),
    rgba(236, 95, 143, 0.4),
    rgba(47, 158, 110, 0.45)
  );
  filter: blur(38px);
  opacity: 0.56;
  pointer-events: none;
  animation: zhin-ring-spin 20s linear infinite;
}

@keyframes zhin-ring-spin {
  to { transform: rotate(360deg); }
}

.zhin-showcase {
  position: relative;
  overflow: hidden;
  border-radius: 28px;
  border: 1.5px solid var(--zhin-glass-border);
  background: var(--zhin-glass-bg-strong);
  background-image: var(--zhin-glass-sheen);
  -webkit-backdrop-filter: var(--zhin-glass-blur);
  backdrop-filter: var(--zhin-glass-blur);
  box-shadow:
    inset 0 2px 2px rgba(255, 255, 255, 0.92),
    inset 0 -2px 8px rgba(79, 143, 247, 0.14),
    0 32px 76px -22px rgba(15, 36, 32, 0.34);
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.dark .zhin-showcase {
  box-shadow:
    inset 0 1.5px 2px rgba(255, 255, 255, 0.24),
    inset 0 -2px 8px rgba(58, 200, 212, 0.14),
    0 36px 84px -18px rgba(0, 0, 0, 0.84);
}

.zhin-showcase__shine {
  position: absolute;
  inset: 0;
  pointer-events: none;
  opacity: var(--mo, 0);
  background: radial-gradient(280px circle at var(--mx, 50%) var(--my, 50%), rgba(255, 255, 255, 0.36), transparent 65%);
  transition: opacity 220ms ease;
}

.dark .zhin-showcase__shine {
  background: radial-gradient(280px circle at var(--mx, 50%) var(--my, 50%), rgba(255, 255, 255, 0.12), transparent 65%);
}

.zhin-showcase__head {
  position: relative;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.zhin-showcase__title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  font-weight: 700;
  color: var(--zhin-ink);
}

.zhin-showcase__live {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--zhin-c1);
  box-shadow: 0 0 10px var(--zhin-c1);
}

.zhin-showcase__switch {
  display: inline-flex;
  padding: 3px;
  border-radius: 999px;
  border: 1px solid var(--zhin-glass-border-outer);
  background: var(--zhin-glass-bg-subtle);
}

.zhin-showcase__tab {
  padding: 4px 11px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--zhin-ink-2);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  transition: background 180ms ease, color 180ms ease, box-shadow 180ms ease;
}

.zhin-showcase__tab.is-active {
  background: linear-gradient(135deg, var(--zhin-c1), var(--zhin-c6));
  color: #fff;
  box-shadow: 0 4px 12px -2px rgba(20, 184, 196, 0.45);
}

.dark .zhin-showcase__tab.is-active {
  color: #061812;
}

.zhin-btn:focus-visible,
.zhin-showcase__tab:focus-visible,
.zhin-showcase__act:focus-visible,
.zhin-showcase__fallback-opts button:focus-visible {
  outline: 2.5px solid var(--vp-c-brand-1);
  outline-offset: 2px;
}

.zhin-showcase__body {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.zhin-showcase__user-msg {
  align-self: flex-end;
  padding: 7px 14px;
  border-radius: 16px 16px 4px 16px;
  background: linear-gradient(135deg, #229a6b, #14b8c4);
  color: #fff;
  font-size: 13px;
  font-weight: 600;
  box-shadow: 0 8px 20px -6px rgba(20, 168, 150, 0.45);
}

.zhin-showcase__user-msg code {
  font-family: var(--vp-font-family-mono);
  color: inherit;
  background: transparent;
}

.zhin-showcase__bot-card {
  padding: 16px;
  border-radius: 20px;
  border: 1px solid var(--zhin-glass-border);
  background: var(--zhin-glass-bg);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.55);
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.dark .zhin-showcase__bot-card {
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1);
}

.zhin-showcase__card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.zhin-showcase__card-head strong {
  font-size: 15px;
  font-weight: 800;
  color: var(--zhin-ink);
}

.zhin-showcase__count {
  padding: 2px 10px;
  border-radius: 999px;
  background: var(--zhin-c2-bg);
  color: color-mix(in srgb, var(--zhin-c2) 72%, var(--zhin-ink));
  font-size: 12px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.dark .zhin-showcase__count {
  color: var(--zhin-c2);
}

.zhin-showcase__bars {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.zhin-showcase__bar-row {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.zhin-showcase__bar-meta {
  display: flex;
  justify-content: space-between;
  font-size: 12.5px;
  color: var(--zhin-ink-2);
}

.zhin-showcase__bar-meta strong {
  color: var(--zhin-ink);
  font-variant-numeric: tabular-nums;
}

.zhin-showcase__track {
  height: 8px;
  border-radius: 999px;
  background: rgba(29, 43, 36, 0.08);
  overflow: hidden;
}

.dark .zhin-showcase__track {
  background: rgba(255, 255, 255, 0.1);
}

.zhin-showcase__fill {
  display: block;
  height: 100%;
  border-radius: 999px;
  transition: width 360ms cubic-bezier(0.2, 0, 0, 1);
}

.zhin-showcase__fill--yes {
  background: linear-gradient(90deg, var(--zhin-c1), var(--zhin-c6));
}

.zhin-showcase__fill--wait {
  background: linear-gradient(90deg, var(--zhin-c2), var(--zhin-c3));
}

.zhin-showcase__btns {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.zhin-showcase__act {
  padding: 9px 14px;
  border-radius: 12px;
  border: 1px solid var(--zhin-glass-border);
  background: var(--zhin-glass-bg-strong);
  color: var(--zhin-ink);
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  transition: transform 160ms ease, border-color 160ms ease, background 160ms ease, box-shadow 160ms ease;
}

.zhin-showcase__act:hover {
  transform: translateY(-1px);
  border-color: var(--vp-c-brand);
}

.zhin-showcase__act.is-picked {
  border-color: var(--vp-c-brand);
  background: linear-gradient(135deg, var(--zhin-c1-bg), var(--zhin-c6-bg));
  color: var(--vp-c-brand-dark);
  box-shadow: 0 6px 16px -4px rgba(47, 158, 110, 0.35);
}

.dark .zhin-showcase__act.is-picked {
  color: var(--vp-c-brand-light);
}

.zhin-showcase__fallback p {
  margin: 0 0 8px;
  font-size: 12px;
  color: var(--zhin-ink-2);
}

.zhin-showcase__fallback-opts {
  display: flex;
  gap: 8px;
}

.zhin-showcase__fallback-opts button {
  flex: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 7px 10px;
  border-radius: 10px;
  border: 1px dashed var(--zhin-glass-border-outer);
  background: var(--zhin-glass-bg-subtle);
  color: var(--zhin-ink);
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
}

.zhin-showcase__fallback-opts button.is-picked {
  border-style: solid;
  border-color: var(--vp-c-brand);
  background: var(--zhin-c1-bg);
}

.zhin-showcase__fallback-opts code {
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--zhin-c6-bg);
  color: color-mix(in srgb, var(--zhin-c6) 70%, var(--zhin-ink));
  font-family: var(--vp-font-family-mono);
  font-weight: 800;
}

.dark .zhin-showcase__fallback-opts code {
  color: var(--zhin-c6);
}

.zhin-showcase__foot {
  position: relative;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding-top: 4px;
  border-top: 1px solid var(--zhin-glass-border-outer);
}

.zhin-showcase__plat {
  padding: 3px 9px;
  border-radius: 999px;
  background: var(--zhin-glass-bg-subtle);
  border: 1px solid var(--zhin-glass-border-outer);
  font-size: 11px;
  font-weight: 600;
  color: var(--zhin-ink-2);
}

.zhin-showcase__plat--more {
  color: var(--vp-c-brand-dark);
  background: var(--zhin-c1-bg);
  border-color: transparent;
}

.dark .zhin-showcase__plat--more {
  color: var(--vp-c-brand-light);
}

@media (prefers-reduced-motion: reduce) {
  .zhin-hero__title,
  .zhin-hero__orb,
  .zhin-hero__dot,
  .zhin-hero__aurora-ring,
  .zhin-btn,
  .zhin-showcase__act,
  .zhin-showcase__fill {
    animation: none !important;
    transition: none !important;
  }
}

@media (max-width: 960px) {
  .zhin-hero {
    padding: 72px 24px 44px;
  }
  .zhin-hero__inner {
    grid-template-columns: 1fr;
    gap: 32px;
  }
  .zhin-hero__text {
    text-align: center;
  }
  .zhin-hero__brand-row,
  .zhin-hero__actions,
  .zhin-hero__stats {
    justify-content: center;
  }
}

@media (max-width: 560px) {
  .zhin-hero__stats {
    grid-template-columns: 1fr;
    gap: 12px;
    width: 100%;
  }
  .zhin-hero__stat + .zhin-hero__stat {
    padding-left: 0;
    padding-top: 12px;
    border-left: 0;
    border-top: 1px solid var(--zhin-glass-border-outer);
  }
}
</style>
