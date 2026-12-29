(() => {
  const SUPPORTED = ['en', 'zh-CN']
  const MESSAGES = {
    en: {
      htmlLang: 'en',
      title: 'Xation — Your agent. Your way.',
      description: 'A local-first agent harness where models, tools, memory, and even the loop are plugins.',
      skipIntro: 'Skip intro',
      introAria: 'Xation intro animation',
      homeAria: 'Xation home',
      langGroupAria: 'Language',
      themeGroupAria: 'Color theme',
      themeLight: 'Light',
      themeDark: 'Dark',
      themeSystem: 'Follow system',
      nav: {
        playground: 'Playground',
        architecture: 'Architecture',
        download: 'Download',
        github: 'GitHub',
      },
      hero: {
        eyebrow: 'Local-first agent harness',
        h1: 'Your agent<span>.</span> <br>Your <em>way.</em>',
        subtitle: 'Swap models, connect tools, even replace the agent loop. <br>Run it all from one terminal.',
        cta: 'Download v0.1.0 <span>→</span>',
        replay: 'Play intro',
      },
      terminal: {
        aria: 'Interactive terminal preview',
        you: 'You',
        agent: 'Agent',
        placeholder: 'Try /model or /storage',
        entryAria: 'Demo command',
        submitAria: 'Run demo command',
        hint: 'Simulated CLI · No API key',
        demoBadge: 'DEMO',
      },
      examples: {
        '/plugins': ['model-router   active', 'model-openai   active', 'tool-hub       active', 'session-jsonl  active', 'Showing four active plugins.'],
        '/model': ['Models', 'auto · chat-completions · anthropic · echo', 'Manage providers', 'Select a model or switch protocol.'],
        '/storage': ['Session storage', 'session-jsonl  ·  Current', 'session-tree   ·  Available', 'Use /convert to change storage.'],
        '/help': ['/plugins  Show active plugins', '/model    Choose a model', '/storage  Inspect session storage', 'Try a command below.'],
        unknown: ['Unknown demo command. Try /help.'],
      },
      architecture: {
        eyebrow: '01 \u00a0 / \u00a0 Architecture',
        heading: 'Even the loop is a plugin<span>.</span>',
        groupAria: 'Inspect a plugin',
        layers: ['Model', 'Tools', 'Memory', 'Agent loop'],
        components: [
          ['chat-model', 'Pick your model.', 'Route OpenAI-compatible, Anthropic, and offline echo backends behind one model router, and switch protocols without touching the conversation loop.'],
          ['tool', 'Connect your tools.', 'One tool hub brings file operations and MCP servers into the same conversation. Each plugin runs in its own process.'],
          ['session', 'Keep a history or branch it.', 'Start with linear storage. Install tree storage to branch a conversation, then use /convert to move between formats.'],
          ['chat-loop', 'Decide how a turn works.', 'The loop plugin decides when to call tools and continue a turn. The Go core handles dependencies and processes, not agent behavior.'],
        ],
      },
      guide: {
        eyebrow: '02 \u00a0 / \u00a0 Download & Quickstart',
        heading: 'Pick a preset<span>.</span>',
        lead: 'Download a v0.1.0 preview bundle with the Node.js runtime included, or run directly from a source checkout.',
        presetAria: 'Release preset',
        platformAria: 'Platform',
        presets: {
          standard: 'Standard',
          anthropic: 'Anthropic',
          full: 'Full',
          echo: 'Offline Echo',
        },
        presetNotes: {
          standard: 'OpenAI-compatible model, full default toolset, and linear JSONL sessions.',
          anthropic: 'Anthropic Claude model, full default toolset, and linear JSONL sessions.',
          full: 'OpenAI, Anthropic, and Echo backends side by side via model-router, plus tree sessions and usage calendar.',
          echo: 'Zero-config offline echo model. Try Xation immediately with no API key.',
        },
        platforms: {
          'darwin-arm64': 'macOS (Apple Silicon)',
          'darwin-x64': 'macOS (Intel)',
          'linux-x64': 'Linux (x64)',
          'windows-x64': 'Windows (x64)',
          source: 'From source',
        },
        platformNotes: {
          'darwin-arm64': 'Unsigned preview binary: run xattr once to clear macOS Gatekeeper quarantine. Verify checksum with SHA256SUMS.txt.',
          'darwin-x64': 'Unsigned preview binary: run xattr once to clear macOS Gatekeeper quarantine. Verify checksum with SHA256SUMS.txt.',
          'linux-x64': 'Includes bundled Node.js runtime. Verify checksum with SHA256SUMS.txt.',
          'windows-x64': 'Unsigned preview binary: if SmartScreen prompts, choose "More info → Run anyway". Verify checksum with SHA256SUMS.txt.',
          source: 'Requires Node.js 24+, pnpm, and Go 1.27+ (or Go 1.24+ to auto-download 1.27). On Windows Git Bash, use npm install && npm run demo.',
        },
        downloadLabel: file => `Download ${file} `,
        sourceLabel: 'View source on GitHub ',
        copy: 'Copy',
        copied: 'Copied',
        copyManually: 'Copy manually',
      },
      footer: {
        github: 'GitHub',
        releases: 'Releases',
        license: 'MITNC-1.1',
        top: 'Back to top ↑',
      },
    },
    'zh-CN': {
      htmlLang: 'zh-CN',
      title: 'Xation — 你的 Agent，你做主。',
      description: '本地优先的 Agent Harness：模型、工具、记忆，甚至主循环本身，都是插件。',
      skipIntro: '跳过片头',
      introAria: 'Xation 品牌开屏动画',
      homeAria: 'Xation 首页',
      langGroupAria: '语言',
      themeGroupAria: '配色主题',
      themeLight: '浅色',
      themeDark: '深色',
      themeSystem: '跟随系统',
      nav: {
        playground: '终端演示',
        architecture: '架构',
        download: '下载',
        github: 'GitHub',
      },
      hero: {
        eyebrow: '本地优先的 Agent Harness',
        h1: '你的 Agent<span>，</span><br>由你<em>掌控。</em>',
        subtitle: '自由切换模型、接入工具，甚至替换对话主循环。<br>一切都在同一个终端里运行。',
        cta: '下载 v0.1.0 <span>→</span>',
        replay: '重播片头',
      },
      terminal: {
        aria: '交互式终端预览',
        you: '你',
        agent: '助手',
        placeholder: '试试 /model 或 /storage',
        entryAria: '演示命令',
        submitAria: '运行演示命令',
        hint: '模拟终端 · 无需 API Key',
        demoBadge: '演示',
      },
      examples: {
        '/plugins': ['model-router   active', 'model-openai   active', 'tool-hub       active', 'session-jsonl  active', '当前已激活 4 个插件。'],
        '/model': ['模型列表', 'auto · chat-completions · anthropic · echo', '管理提供商', '选择模型或切换兼容协议。'],
        '/storage': ['会话存储', 'session-jsonl  ·  当前使用', 'session-tree   ·  可切换', '使用 /convert 在不同格式间转换。'],
        '/help': ['/plugins  查看已激活插件', '/model    选择或切换模型', '/storage  查看会话存储后端', '点击下方命令体验。'],
        unknown: ['未知的演示命令，试试 /help。'],
      },
      architecture: {
        eyebrow: '01 \u00a0 / \u00a0 架构',
        heading: '连主循环本身也是插件<span>。</span>',
        groupAria: '查看插件层',
        layers: ['模型层', '工具层', '记忆与会话', '主循环'],
        components: [
          ['chat-model', '模型由你挑。', '通过统一的模型路由接入 OpenAI 兼容、Anthropic 与离线回声后端，切换协议无需改动对话主循环。'],
          ['tool', '工具按需接。', '由工具聚合中心把文件操作、命令与 MCP 服务器接入同一场对话。每个插件都运行在独立进程中。'],
          ['session', '线性记录或分支树。', '默认使用线性 JSONL 存储；装上树形存储即可分叉会话，并随时用 /convert 在格式间转换。'],
          ['chat-loop', '决定每一轮如何运转。', '循环插件负责何时调用工具与继续下一轮。Go 微内核只管依赖与进程，不认识任何业务语义。'],
        ],
      },
      guide: {
        eyebrow: '02 \u00a0 / \u00a0 下载与快速开始',
        heading: '选择一套预设<span>。</span>',
        lead: '下载内置 Node.js 运行时的 v0.1.0 预览整合包，或直接从源码检出运行。',
        presetAria: '发行预设',
        platformAria: '运行平台',
        presets: {
          standard: '标准版',
          anthropic: 'Anthropic',
          full: '全家桶',
          echo: '离线回声',
        },
        presetNotes: {
          standard: 'OpenAI 兼容模型、完整默认工具集与线性 JSONL 会话。',
          anthropic: 'Anthropic Claude 模型、完整默认工具集与线性 JSONL 会话。',
          full: '通过 model-router 同时启用 OpenAI、Anthropic 与回声后端，并附带树形会话和用量日历。',
          echo: '零配置离线回声模型，无需 API Key，开箱即试玩。',
        },
        platforms: {
          'darwin-arm64': 'macOS (Apple Silicon)',
          'darwin-x64': 'macOS (Intel)',
          'linux-x64': 'Linux (x64)',
          'windows-x64': 'Windows (x64)',
          source: '从源码运行',
        },
        platformNotes: {
          'darwin-arm64': '预览版暂未正式签名：首次运行前执行一次 xattr 解除隔离标记，并建议用 SHA256SUMS.txt 校验哈希。',
          'darwin-x64': '预览版暂未正式签名：首次运行前执行一次 xattr 解除隔离标记，并建议用 SHA256SUMS.txt 校验哈希。',
          'linux-x64': '已内置 Node.js 运行时，建议用 SHA256SUMS.txt 校验哈希。',
          'windows-x64': '预览版暂未正式签名：如 SmartScreen 提示，点击「更多信息 → 仍要运行」。建议先校验 SHA256SUMS.txt。',
          source: '需要 Node.js 24+、pnpm 与 Go 1.27+（或 Go 1.24+ 自动下载校验 1.27）。Windows Git Bash 下请用 npm install && npm run demo。',
        },
        downloadLabel: file => `下载 ${file} `,
        sourceLabel: '在 GitHub 查看源码 ',
        copy: '复制',
        copied: '已复制',
        copyManually: '请手动复制',
      },
      footer: {
        github: 'GitHub',
        releases: '发布页',
        license: 'MITNC-1.1',
        top: '回到顶部 ↑',
      },
    },
  }

  function resolveInitialLang() {
    const query = new URLSearchParams(location.search).get('lang')
    if (query === 'zh' || query === 'zh-CN' || query === 'zh-cn') return 'zh-CN'
    if (query === 'en' || query === 'en-US' || query === 'en-us') return 'en'
    try {
      const saved = localStorage.getItem('xation-lang')
      if (saved && SUPPORTED.includes(saved)) return saved
    } catch {
      console.warn('Language storage unavailable. Using default language (en).')
    }
    return 'en'
  }

  let current = resolveInitialLang()
  const listeners = new Set()

  function getLang() {
    return current
  }

  function t() {
    return MESSAGES[current]
  }

  function setLang(next) {
    if (!SUPPORTED.includes(next)) return
    current = next
    document.documentElement.lang = MESSAGES[current].htmlLang
    try {
      localStorage.setItem('xation-lang', current)
    } catch {
      console.warn('Language changed for this page only. Storage is unavailable.')
    }
    applyStaticCopy()
    for (const fn of listeners) fn(current, MESSAGES[current])
  }

  function applyStaticCopy() {
    const m = MESSAGES[current]
    document.documentElement.lang = m.htmlLang
    document.title = m.title
    const desc = document.querySelector('meta[name="description"]')
    if (desc) desc.setAttribute('content', m.description)

    const intro = document.querySelector('#intro')
    if (intro) {
      intro.setAttribute('aria-label', m.introAria)
      const skip = intro.querySelector('button')
      if (skip) skip.textContent = m.skipIntro
    }

    for (const brand of document.querySelectorAll('.brand')) {
      brand.setAttribute('aria-label', m.homeAria)
    }

    const navLinks = document.querySelectorAll('header nav a')
    if (navLinks.length >= 4) {
      navLinks[0].textContent = m.nav.playground
      navLinks[1].textContent = m.nav.architecture
      navLinks[2].textContent = m.nav.download
      navLinks[3].textContent = m.nav.github
    }

    const langGroup = document.querySelector('.lang-switch')
    if (langGroup) {
      langGroup.setAttribute('aria-label', m.langGroupAria)
      for (const btn of langGroup.querySelectorAll('[data-lang]')) {
        btn.setAttribute('aria-pressed', String(btn.dataset.lang === current))
      }
    }

    const prefs = document.querySelector('.preferences')
    if (prefs) {
      prefs.setAttribute('aria-label', m.themeGroupAria)
      const light = prefs.querySelector('[data-mode="light"]')
      const dark = prefs.querySelector('[data-mode="dark"]')
      const sys = prefs.querySelector('[data-mode="system"]')
      if (light) { light.setAttribute('aria-label', m.themeLight); light.title = m.themeLight }
      if (dark) { dark.setAttribute('aria-label', m.themeDark); dark.title = m.themeDark }
      if (sys) { sys.setAttribute('aria-label', m.themeSystem); sys.title = m.themeSystem }
    }

    const heroEyebrow = document.querySelector('.hero .eyebrow')
    if (heroEyebrow) {
      const icon = heroEyebrow.querySelector('img')
      heroEyebrow.replaceChildren()
      if (icon) heroEyebrow.append(icon, ' ')
      heroEyebrow.append(m.hero.eyebrow)
    }
    const h1 = document.querySelector('.hero h1')
    if (h1) h1.innerHTML = m.hero.h1
    const heroP = document.querySelector('.hero p')
    if (heroP) heroP.innerHTML = m.hero.subtitle
    const cta = document.querySelector('.hero .primary')
    if (cta) cta.innerHTML = m.hero.cta
    const replay = document.querySelector('#replay')
    if (replay) {
      const svg = replay.querySelector('svg')
      replay.replaceChildren()
      if (svg) replay.append(svg)
      replay.append(m.hero.replay)
    }

    const term = document.querySelector('#terminal')
    if (term) {
      term.setAttribute('aria-label', m.terminal.aria)
      const badge = term.querySelector('.toolbar small')
      if (badge) badge.textContent = m.terminal.demoBadge
      const strongs = term.querySelectorAll('.line strong')
      if (strongs.length >= 2) {
        strongs[0].textContent = m.terminal.you
        strongs[1].textContent = m.terminal.agent
      }
      const entry = term.querySelector('#entry')
      if (entry) {
        entry.placeholder = m.terminal.placeholder
        entry.setAttribute('aria-label', m.terminal.entryAria)
      }
      const submit = term.querySelector('form button')
      if (submit) submit.setAttribute('aria-label', m.terminal.submitAria)
      const hint = term.querySelector('.commands span')
      if (hint) hint.textContent = m.terminal.hint
    }

    const arch = document.querySelector('#plugins')
    if (arch) {
      const eyebrow = arch.querySelector('.eyebrow')
      if (eyebrow) eyebrow.textContent = m.architecture.eyebrow
      const h2 = arch.querySelector('h2')
      if (h2) h2.innerHTML = m.architecture.heading
      const group = arch.querySelector('.layers')
      if (group) {
        group.setAttribute('aria-label', m.architecture.groupAria)
        const btns = group.querySelectorAll('button')
        m.architecture.layers.forEach((label, i) => {
          if (btns[i]) btns[i].textContent = label
        })
      }
    }

    const guide = document.querySelector('#guide')
    if (guide) {
      const eyebrow = guide.querySelector('.eyebrow')
      if (eyebrow) eyebrow.textContent = m.guide.eyebrow
      const h2 = guide.querySelector('h2')
      if (h2) h2.innerHTML = m.guide.heading
      const lead = guide.querySelector(':scope > p')
      if (lead) lead.textContent = m.guide.lead
      const presetGroup = guide.querySelector('.presets')
      if (presetGroup) {
        presetGroup.setAttribute('aria-label', m.guide.presetAria)
        for (const btn of presetGroup.querySelectorAll('[data-preset]')) {
          const key = btn.dataset.preset
          if (Object.hasOwn(m.guide.presets, key)) btn.textContent = m.guide.presets[key]
        }
      }
      const platGroup = guide.querySelector('.systems')
      if (platGroup) {
        platGroup.setAttribute('aria-label', m.guide.platformAria)
        for (const btn of platGroup.querySelectorAll('[data-platform]')) {
          const key = btn.dataset.platform
          if (Object.hasOwn(m.guide.platforms, key)) btn.textContent = m.guide.platforms[key]
        }
      }
    }

    const footerLinks = document.querySelectorAll('footer .footer-links a')
    if (footerLinks.length >= 4) {
      footerLinks[0].textContent = m.footer.github
      footerLinks[1].textContent = m.footer.releases
      footerLinks[2].textContent = m.footer.license
      footerLinks[3].textContent = m.footer.top
    }
  }

  window.xationI18n = {
    getLang,
    setLang,
    t,
    onChange(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  }

  document.documentElement.lang = MESSAGES[current].htmlLang
  document.addEventListener('DOMContentLoaded', () => {
    applyStaticCopy()
    for (const btn of document.querySelectorAll('.lang-switch [data-lang]')) {
      btn.onclick = () => setLang(btn.dataset.lang)
    }
  })
})()
