<script setup lang="ts">
interface RolePath {
  eyebrow: string
  title: string
  description: string
  href: string
  action: string
}

withDefaults(defineProps<{
  heading?: string
  intro?: string
  items?: RolePath[]
}>(), {
  heading: '你想做什么？',
  intro: '不需要先读完整套架构。挑一个眼下的目标，每条路径都能在一次会话内走完。',
  items: () => [
    { eyebrow: 'RUN', title: '跑起第一个 Bot', description: '不需要平台账号和模型 Key，在浏览器 Sandbox 里收到第一条回复。', href: '/getting-started/', action: '开始首跑' },
    { eyebrow: 'BUILD', title: '写自己的功能', description: '命令、关键词回复、定时推送、AI 工具——把文件放进约定目录就生效。', href: '/getting-started/first-plugin', action: '写第一个插件' },
    { eyebrow: 'SHIP', title: '接平台并上线', description: '选适配器接入 QQ / 微信 / Discord 等，再完成部署、监控与升级。', href: '/adapters/', action: '选择平台' },
    { eyebrow: 'OPERATE', title: '不写代码运营 Bot', description: '运营 / 群主：在 Console 里看消息、改配置、装功能、管群欢迎与公告审批。', href: '/customer/', action: '运营与群管指南' },
  ],
})
</script>

<template>
  <section class="role-paths" aria-labelledby="role-paths-title">
    <div class="role-paths__head">
      <h2 id="role-paths-title">{{ heading }}</h2>
      <p>{{ intro }}</p>
    </div>
    <div class="role-paths__grid">
      <a v-for="item in items" :key="item.title" :href="item.href" class="role-path">
        <span class="role-path__eyebrow">{{ item.eyebrow }}</span>
        <strong>{{ item.title }}</strong>
        <p>{{ item.description }}</p>
        <span class="role-path__action">{{ item.action }} <span aria-hidden="true">→</span></span>
      </a>
    </div>
  </section>
</template>

<style scoped>
.role-paths {
  max-width: 1080px;
  margin: 0 auto;
  padding: 64px 24px 0;
}

.role-paths__head {
  display: flex;
  align-items: end;
  justify-content: space-between;
  gap: 24px;
  margin-bottom: 24px;
}

.role-paths__head h2 {
  margin: 0;
  border: 0;
  color: var(--zhin-ink);
  font-size: clamp(24px, 3vw, 34px);
  letter-spacing: -0.03em;
}

.role-paths__head p {
  max-width: 420px;
  margin: 0;
  color: var(--zhin-ink-2);
  line-height: 1.7;
}

.role-paths__grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 16px;
}

.role-path {
  position: relative;
  overflow: hidden;
  display: flex;
  min-height: 232px;
  padding: 24px 22px 22px;
  flex-direction: column;
  color: inherit;
  text-decoration: none;
  border-radius: var(--zhin-glass-radius, 24px);
  border: 1.5px solid var(--zhin-glass-border-outer);
  background: var(--zhin-glass-bg);
  background-image:
    radial-gradient(circle at 100% 0%, var(--rp-bg, var(--zhin-c1-bg)), transparent 58%),
    var(--zhin-glass-sheen);
  -webkit-backdrop-filter: var(--zhin-glass-blur);
  backdrop-filter: var(--zhin-glass-blur);
  box-shadow: var(--zhin-glass-shadow);
  transition:
    transform 240ms cubic-bezier(0.2, 0, 0, 1),
    box-shadow 240ms cubic-bezier(0.2, 0, 0, 1),
    border-color 240ms cubic-bezier(0.2, 0, 0, 1),
    background-color 240ms cubic-bezier(0.2, 0, 0, 1);
}

.role-path::after {
  content: "";
  position: absolute;
  inset: 0 0 auto;
  height: 3px;
  background: linear-gradient(90deg, var(--rp-accent, var(--zhin-c1)), transparent 82%);
  opacity: 0.72;
  transition: opacity 220ms ease;
}

.role-path:nth-child(1) { --rp-accent: var(--zhin-c1); --rp-bg: color-mix(in srgb, var(--zhin-c1) 20%, transparent); }
.role-path:nth-child(2) { --rp-accent: var(--zhin-c6); --rp-bg: color-mix(in srgb, var(--zhin-c6) 20%, transparent); }
.role-path:nth-child(3) { --rp-accent: var(--zhin-c2); --rp-bg: color-mix(in srgb, var(--zhin-c2) 20%, transparent); }
.role-path:nth-child(4) { --rp-accent: var(--zhin-c3); --rp-bg: color-mix(in srgb, var(--zhin-c3) 20%, transparent); }

.role-path:hover {
  transform: translateY(-6px);
  border-color: var(--rp-accent, var(--vp-c-brand));
  background-color: var(--zhin-glass-bg-strong);
  box-shadow: var(--zhin-glass-shadow-hover);
}

.role-path:hover::after {
  opacity: 1;
}

.role-path:focus-visible { outline: 3px solid var(--vp-c-brand); outline-offset: 2px; }

.role-path__eyebrow {
  display: inline-flex;
  align-self: flex-start;
  margin-bottom: 20px;
  padding: 3px 10px;
  border-radius: 999px;
  background: var(--rp-bg, var(--zhin-c1-bg));
  color: color-mix(in srgb, var(--rp-accent, var(--vp-c-brand)) 72%, var(--zhin-ink));
  font-family: var(--vp-font-family-mono);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.08em;
}

.dark .role-path__eyebrow {
  color: var(--rp-accent, var(--vp-c-brand));
}

.role-path strong { color: var(--zhin-ink); font-size: 17px; letter-spacing: -0.01em; }
.role-path p { margin: 10px 0 22px; color: var(--zhin-ink-2); font-size: 14px; line-height: 1.72; }
.role-path__action {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-top: auto;
  color: var(--vp-c-brand-dark);
  font-size: 13px;
  font-weight: 700;
}
.role-path__action > span {
  transition: transform 180ms ease;
}
.role-path:hover .role-path__action > span {
  transform: translateX(4px);
}
.dark .role-path__action { color: var(--vp-c-brand-light); }

@media (max-width: 900px) {
  .role-paths__grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

@media (max-width: 600px) {
  .role-paths__head { align-items: start; flex-direction: column; }
  .role-paths__grid { grid-template-columns: 1fr; }
  .role-path { min-height: 0; }
  .role-path__eyebrow { margin-bottom: 14px; }
}

@media (prefers-reduced-motion: reduce) {
  .role-path,
  .role-path::after,
  .role-path__action > span {
    transition: none;
  }
}
</style>
