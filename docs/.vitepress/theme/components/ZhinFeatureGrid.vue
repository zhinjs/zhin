<script setup lang="ts">
import { computed } from 'vue'
import { useData } from 'vitepress'

interface FeatureItem {
  title: string
  desc: string
}

const { lang } = useData()
const isEn = computed(() => lang.value.startsWith('en'))

withDefaults(defineProps<{
  heading?: string
  features?: FeatureItem[]
}>(), {
  heading: '为什么是 Zhin.js',
  features: () => [
    { title: '一套代码，20+ 平台', desc: 'QQ、微信、企业微信、钉钉、飞书、Discord、Telegram、Slack、KOOK、LINE……业务代码只面对一种统一消息，平台差异交给适配器。' },
    { title: '写功能 = 放一个文件', desc: '<code>commands/hello/index.ts</code> 就是 <code>/hello</code> 命令。中间件、组件、定时任务、AI 工具同理，不用手写注册代码。' },
    { title: '改代码不用重启', desc: '保存即热重载；正在处理的消息用旧版本跑完，新代码报错时旧版本继续服务，Bot 不会因为一次手滑而掉线。' },
    { title: '零账号也能开发', desc: '内置 Sandbox 模拟聊天窗口，不用申请任何平台账号或模型 Key，就能完整开发和测试。' },
    { title: '浏览器里管理', desc: '打开 <code>console.zhin.dev</code> 填入地址和 Token：发测试消息、看日志、改配置、管插件，无需部署前端。' },
    { title: 'AI 按需加装', desc: '默认不装任何大模型依赖。运行 <code>npx zhin setup --ai</code> 即可接入大模型、工具、记忆与 MCP。' },
  ],
})

const badges = computed(() => [
  isEn.value ? 'QQ · WeChat · Lark · Discord · TG' : 'QQ · 微信 · 飞书 · Discord · TG',
  'commands/hello/index.ts → /hello',
  'Gen #1 → Gen #2 · 0ms drop',
  'Sandbox · No Token Needed',
  'console.zhin.dev · Live UI',
  'LLM · Tools · 3-Layer Memory · MCP',
])

function onCardMove(e: MouseEvent) {
  const el = e.currentTarget as HTMLElement
  const rect = el.getBoundingClientRect()
  el.style.setProperty('--mx', `${((e.clientX - rect.left) / rect.width) * 100}%`)
  el.style.setProperty('--my', `${((e.clientY - rect.top) / rect.height) * 100}%`)
}
</script>

<template>
  <section class="zhin-section">
    <h2 v-if="heading" class="zhin-section__title">{{ heading }}</h2>
    <div class="zhin-grid">
      <div
        v-for="(feature, index) in features"
        :key="feature.title"
        class="zhin-card"
        @mousemove="onCardMove"
      >
        <div class="zhin-card__shine" aria-hidden="true"></div>
        <div class="zhin-card__top">
          <span class="zhin-card__icon" aria-hidden="true">
            <!-- 1: Multi-platform -->
            <svg v-if="index % 6 === 0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3.6 9h16.8M3.6 15h16.8"/><path d="M11.5 3a17 17 0 0 0 0 18M12.5 3a17 17 0 0 1 0 18"/></svg>
            <!-- 2: File-based -->
            <svg v-else-if="index % 6 === 1" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><path d="m9 15 2 2 4-4"/></svg>
            <!-- 3: Hot reload -->
            <svg v-else-if="index % 6 === 2" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
            <!-- 4: Sandbox -->
            <svg v-else-if="index % 6 === 3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
            <!-- 5: Browser Console -->
            <svg v-else-if="index % 6 === 4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 9h18"/><path d="M8 14h4"/></svg>
            <!-- 6: Opt-in AI -->
            <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2z"/></svg>
          </span>
          <span class="zhin-card__no">{{ String(index + 1).padStart(2, '0') }}</span>
        </div>

        <h3>{{ feature.title }}</h3>
        <p v-html="feature.desc"></p>
        <div v-if="badges[index]" class="zhin-card__pill">{{ badges[index] }}</div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.zhin-section {
  max-width: 1120px;
  margin: 0 auto;
  padding: 76px 24px 0;
}

.zhin-section__title {
  margin: 0 0 32px;
  font-size: clamp(24px, 3vw, 32px);
  font-weight: 800;
  letter-spacing: -0.025em;
  color: var(--zhin-ink);
  border: none;
}

.zhin-section__title::after {
  content: "";
  display: block;
  width: 54px;
  height: 3.5px;
  margin-top: 10px;
  border-radius: 999px;
  background: var(--zhin-rainbow);
}

.zhin-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 18px;
}

@media (max-width: 960px) { .zhin-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 640px) { .zhin-grid { grid-template-columns: 1fr; } }

.zhin-card {
  position: relative;
  display: flex;
  flex-direction: column;
  padding: 26px 24px 22px;
  border: 1.5px solid var(--zhin-glass-border-outer);
  border-radius: var(--zhin-glass-radius, 24px);
  background: var(--zhin-glass-bg);
  background-image:
    radial-gradient(circle at 100% 0%, var(--zhin-accent-glow, var(--zhin-c1-bg)), transparent 54%),
    var(--zhin-glass-sheen);
  -webkit-backdrop-filter: var(--zhin-glass-blur);
  backdrop-filter: var(--zhin-glass-blur);
  box-shadow: var(--zhin-glass-shadow);
  overflow: hidden;
  transition:
    transform 240ms cubic-bezier(0.2, 0, 0, 1),
    box-shadow 240ms cubic-bezier(0.2, 0, 0, 1),
    border-color 240ms cubic-bezier(0.2, 0, 0, 1),
    background-color 240ms cubic-bezier(0.2, 0, 0, 1);
}

.zhin-card__shine {
  position: absolute;
  inset: 0;
  pointer-events: none;
  opacity: 0;
  background: radial-gradient(240px circle at var(--mx, 50%) var(--my, 50%), rgba(255, 255, 255, 0.32), transparent 65%);
  transition: opacity 220ms ease;
}

.dark .zhin-card__shine {
  background: radial-gradient(240px circle at var(--mx, 50%) var(--my, 50%), rgba(255, 255, 255, 0.1), transparent 65%);
}

.zhin-card:hover .zhin-card__shine {
  opacity: 1;
}

.zhin-card::before {
  content: "";
  position: absolute;
  inset: 0 0 auto;
  height: 3px;
  background: linear-gradient(90deg, var(--zhin-accent, var(--zhin-c1)), transparent 85%);
  opacity: 0.72;
  transition: opacity 220ms ease;
}

.zhin-card:nth-child(6n + 1) { --zhin-accent: var(--zhin-c1); --zhin-accent-bg: var(--zhin-c1-bg); --zhin-accent-glow: rgba(47, 158, 110, 0.24); }
.zhin-card:nth-child(6n + 2) { --zhin-accent: var(--zhin-c2); --zhin-accent-bg: var(--zhin-c2-bg); --zhin-accent-glow: rgba(79, 143, 247, 0.24); }
.zhin-card:nth-child(6n + 3) { --zhin-accent: var(--zhin-c3); --zhin-accent-bg: var(--zhin-c3-bg); --zhin-accent-glow: rgba(139, 92, 246, 0.24); }
.zhin-card:nth-child(6n + 4) { --zhin-accent: var(--zhin-c4); --zhin-accent-bg: var(--zhin-c4-bg); --zhin-accent-glow: rgba(245, 158, 11, 0.24); }
.zhin-card:nth-child(6n + 5) { --zhin-accent: var(--zhin-c5); --zhin-accent-bg: var(--zhin-c5-bg); --zhin-accent-glow: rgba(236, 95, 143, 0.24); }
.zhin-card:nth-child(6n + 6) { --zhin-accent: var(--zhin-c6); --zhin-accent-bg: var(--zhin-c6-bg); --zhin-accent-glow: rgba(20, 184, 196, 0.24); }

.zhin-card:hover {
  transform: translateY(-6px);
  border-color: var(--zhin-accent);
  background-color: var(--zhin-glass-bg-strong);
  box-shadow: var(--zhin-glass-shadow-hover);
}

.zhin-card:hover::before {
  opacity: 1;
}

.zhin-card__top {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 18px;
}

.zhin-card__icon {
  display: inline-grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 14px;
  border: 1px solid var(--zhin-glass-border);
  color: var(--zhin-accent);
  background: var(--zhin-accent-glow, var(--zhin-accent-bg));
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.55);
  transition: transform 220ms cubic-bezier(0.2, 0, 0, 1);
}

.zhin-card:hover .zhin-card__icon {
  transform: scale(1.08) rotate(-3deg);
}

.zhin-card__icon svg {
  width: 20px;
  height: 20px;
}

.zhin-card__no {
  font-family: var(--vp-font-family-mono);
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.06em;
  color: var(--zhin-ink-2);
  opacity: 0.55;
}

.zhin-card h3 {
  position: relative;
  margin: 0 0 8px;
  font-size: 17px;
  font-weight: 800;
  letter-spacing: -0.01em;
  color: var(--zhin-ink);
  border: none;
}

.zhin-card p {
  position: relative;
  margin: 0 0 18px;
  font-size: 14px;
  line-height: 1.75;
  color: var(--zhin-ink-2);
}

.zhin-card p :deep(code) {
  padding: 1px 5px;
  border-radius: 5px;
  font-size: 0.86em;
  color: var(--vp-c-brand-darker);
  background: rgba(47, 158, 110, 0.12);
}

.dark .zhin-card p :deep(code) {
  color: var(--vp-c-brand-lighter);
  background: rgba(76, 195, 138, 0.14);
}

.zhin-card__pill {
  position: relative;
  margin-top: auto;
  padding: 6px 11px;
  border-radius: 10px;
  border: 1px solid var(--zhin-glass-border-outer);
  background: var(--zhin-glass-bg-subtle);
  font-family: var(--vp-font-family-mono);
  font-size: 11.5px;
  font-weight: 600;
  color: color-mix(in srgb, var(--zhin-accent) 72%, var(--zhin-ink));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dark .zhin-card__pill {
  color: var(--zhin-accent);
}

@media (prefers-reduced-motion: reduce) {
  .zhin-card,
  .zhin-card::before,
  .zhin-card__icon,
  .zhin-card__shine {
    animation: none !important;
    transition: none !important;
  }
}
</style>
