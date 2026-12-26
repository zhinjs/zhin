<script setup lang="ts">
import { computed, ref } from 'vue'
import { useData } from 'vitepress'

withDefaults(defineProps<{ title?: string }>(), { title: 'zsh' })

const { lang } = useData()
const isEn = computed(() => lang.value === 'en-US')
const activeTab = ref(0)
const copied = ref(false)

const tabs = computed(() => isEn.value
  ? [
      {
        label: 'Full Project',
        cmd: 'npm create zhin-app my-bot -- -y && cd my-bot && pnpm dev',
        note: '✔ Bot started — open the Console link in your terminal and chat in the Sandbox',
      },
      {
        label: 'Add AI',
        cmd: 'npx zhin setup --ai',
        note: '✔ Paste one API key to unlock LLMs, tools, 3-layer memory, and MCP',
      },
      {
        label: 'Install Plugin',
        cmd: 'npx zhin install @zhin.js/plugin-group-suite',
        note: '✔ Installed & mounted — hot-reloaded without restarting your bot',
      },
    ]
  : [
      {
        label: '创建项目',
        cmd: 'npm create zhin-app my-bot -- -y && cd my-bot && pnpm dev',
        note: '✔ Bot 已启动 —— 打开终端里的 Console 链接即可在沙盒开聊（无需平台账号或模型 Key）',
      },
      {
        label: '一键加 AI',
        cmd: 'npx zhin setup --ai',
        note: '✔ 填一个 API Key 即可解锁多模型对话、工具调用、三层记忆与 MCP',
      },
      {
        label: '装官方插件',
        cmd: 'npx zhin install @zhin.js/plugin-group-suite',
        note: '✔ 自动安装并挂载，保存即热重载，无需重启机器人',
      },
    ])

const current = computed(() => tabs.value[activeTab.value]!)

async function handleCopy() {
  try {
    await navigator.clipboard.writeText(current.value.cmd)
    copied.value = true
    setTimeout(() => { copied.value = false }, 1800)
  } catch {
    // Clipboard unavailable
  }
}
</script>

<template>
  <div class="zhin-terminal-wrap">
    <div class="zhin-terminal-aura" aria-hidden="true"></div>
    <div class="zhin-terminal-shell">
      <div class="zhin-terminal">
        <div class="zhin-terminal__bar">
          <div class="zhin-terminal__dots" aria-hidden="true">
            <span class="r"></span><span class="y"></span><span class="g"></span>
          </div>

          <div class="zhin-terminal__tabs" role="tablist">
            <button
              v-for="(tab, idx) in tabs"
              :key="tab.label"
              type="button"
              role="tab"
              :aria-selected="activeTab === idx"
              :class="['zhin-terminal__tab', { 'is-active': activeTab === idx }]"
              @click="activeTab = idx; copied = false"
            >
              {{ tab.label }}
            </button>
          </div>

          <button
            type="button"
            class="zhin-terminal__copy"
            :aria-label="isEn ? 'Copy command' : '复制命令'"
            @click="handleCopy"
          >
            {{ copied ? (isEn ? 'Copied ✓' : '已复制 ✓') : (isEn ? 'Copy' : '复制') }}
          </button>
        </div>

        <pre><code><b>$</b> {{ current.cmd }}<br><span>{{ current.note }}</span></code></pre>
      </div>
    </div>
  </div>
</template>

<style scoped>
.zhin-terminal-wrap {
  position: relative;
  max-width: 820px;
  margin: 8px auto 0;
  padding: 0 24px;
}

.zhin-terminal-aura {
  position: absolute;
  inset: -14px 12px -18px;
  border-radius: 32px;
  background: linear-gradient(120deg,
    rgba(20, 184, 196, 0.34),
    rgba(79, 143, 247, 0.3),
    rgba(139, 92, 246, 0.28),
    rgba(47, 158, 110, 0.32));
  filter: blur(28px);
  opacity: 0.72;
  pointer-events: none;
}

.zhin-terminal-shell {
  position: relative;
  padding: 8px;
  border-radius: 26px;
  border: 1.5px solid var(--zhin-glass-border);
  background: var(--zhin-glass-bg);
  background-image: var(--zhin-glass-sheen);
  -webkit-backdrop-filter: var(--zhin-glass-blur);
  backdrop-filter: var(--zhin-glass-blur);
  box-shadow: var(--zhin-glass-shadow);
}

.zhin-terminal {
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 18px;
  overflow: hidden;
  background: linear-gradient(160deg, rgba(12, 22, 19, 0.94), rgba(14, 20, 28, 0.95));
}

.zhin-terminal__bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  background: rgba(255, 255, 255, 0.03);
}

.zhin-terminal__dots {
  display: inline-flex;
  gap: 7px;
}

.zhin-terminal__dots span {
  width: 10px;
  height: 10px;
  border-radius: 50%;
}

.zhin-terminal__dots .r { background: #ff5f57; }
.zhin-terminal__dots .y { background: #febc2e; }
.zhin-terminal__dots .g { background: #28c840; }

.zhin-terminal__tabs {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: 8px;
  padding: 3px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.08);
}

.zhin-terminal__tab {
  padding: 4px 12px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: #8ca89a;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: background 180ms ease, color 180ms ease, box-shadow 180ms ease;
}

.zhin-terminal__tab:hover {
  color: #d7efe2;
}

.zhin-terminal__tab:focus-visible,
.zhin-terminal__copy:focus-visible {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: 2px;
}

@media (max-width: 600px) {
  .zhin-terminal__tabs {
    margin-left: 0;
  }
}

.zhin-terminal__tab.is-active {
  background: linear-gradient(135deg, rgba(47, 158, 110, 0.42), rgba(20, 184, 196, 0.36));
  color: #f0fdf7;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.25);
}

.zhin-terminal__copy {
  margin-left: auto;
  padding: 4px 12px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(255, 255, 255, 0.07);
  color: #c4e4d4;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: background 140ms ease, border-color 140ms ease, color 140ms ease;
}

.zhin-terminal__copy:hover {
  border-color: var(--vp-c-brand-light);
  background: rgba(76, 195, 138, 0.24);
  color: #fff;
}

.zhin-terminal pre {
  margin: 0;
  padding: 20px 22px 22px;
  font-size: 14px;
  line-height: 1.95;
  overflow-x: auto;
}

.zhin-terminal code {
  font-family: var(--vp-font-family-mono);
  color: #e4f7ed;
  background: transparent;
}

.zhin-terminal code b {
  color: #5eead4;
  font-weight: 700;
}

.zhin-terminal code span {
  color: #82b89f;
}

.zhin-terminal code::after {
  content: "▌";
  margin-left: 3px;
  color: #5eead4;
  animation: zhin-caret-blink 1.1s steps(1) infinite;
}

@keyframes zhin-caret-blink {
  0%, 55% { opacity: 1; }
  56%, 100% { opacity: 0; }
}

@media (prefers-reduced-motion: reduce) {
  .zhin-terminal code::after {
    animation: none !important;
  }
}
</style>
