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
        h1: 'Your agent<span>.</span> <br>Your <em>way.</em>',
        subtitle: 'Swap models, connect tools, even replace the agent loop. <br>Run it all from one terminal.',
        cta: 'Try Nightly <span>→</span>',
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
      eip: {
        eyebrow: '02 \u00a0 / \u00a0 EIP',
        heading: 'Everything is a plugin<span>.</span>',
        body: 'A tiny native Go core only loads, sorts, supervises, and registers. Models, tools, sessions, UI, and even the conversation loop are independent plugins you can cleanly swap for a newer one. Inspired by <a class="inline-link" href="https://github.com/deepseek-ai/deepseek-harness" target="_blank" rel="noopener noreferrer">DeepSeek Harness (dsh)</a>.',
      },
      open: {
        eyebrow: '03 \u00a0 / \u00a0 Open',
        heading: 'No lock-in<span>.</span>',
        body: 'Route OpenAI-compatible endpoints, Anthropic, local servers, or your own protocol behind one stable interface. Customization comes first—switch providers whenever you like without rewriting your workflow.',
      },
      yours: {
        eyebrow: '04 \u00a0 / \u00a0 Yours',
        heading: 'Make it yours<span>.</span>',
        body: 'Tune models, modes, UI layout, subagent identities, and permissions through declarative config—or simply ask Xation itself to adjust and reload its own setup with previewed approval.',
        cmd: 'adjust layout & status bar',
      },
      guide: {
        eyebrow: '05 \u00a0 / \u00a0 Download',
        heading: 'Get it on GitHub<span>.</span>',
        nightlyLabel: 'Try Nightly <span>→</span>',
        githubLabel: 'GitHub <span>→</span>',
      },
      nightlyWarning: {
        badge: 'WARNING',
        title: 'Unstable Nightly Build',
        body: [
          'v0.1.0 has not been released yet.',
          'This nightly build is compiled directly from <code>main</code> without formal release testing. It may contain severe bugs, breaking changes, or risk data loss. It is currently Windows x64 portable only and is unsigned.',
          'Back up your <code>.xation</code> directory before running.',
        ],
        cancel: 'Cancel',
        confirm: 'Continue to Nightly <span>→</span>',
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
        h1: '你的 Agent<span>，</span><br>由你<em>掌控。</em>',
        subtitle: '自由切换模型、接入工具，甚至替换对话主循环。<br>一切都在同一个终端里运行。',
        cta: '试用 Nightly <span>→</span>',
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
      eip: {
        eyebrow: '02 \u00a0 / \u00a0 EIP',
        heading: '一切皆插件<span>。</span>',
        body: '原生 Go 微内核只负责装载、排序、监督与登记。模型、工具、会话、界面，甚至对话主循环本身都是独立插件，可以干净地替换为新的实现。架构灵感来自 <a class="inline-link" href="https://github.com/deepseek-ai/deepseek-harness" target="_blank" rel="noopener noreferrer">DeepSeek Harness (dsh)</a>。',
      },
      open: {
        eyebrow: '03 \u00a0 / \u00a0 Open',
        heading: '不被绑定<span>。</span>',
        body: '把 OpenAI 兼容端点、Anthropic、本地服务乃至你自己的自定义协议统一接入同一路由接口。自定义优先，随时切换厂商而不必重写工作流。',
      },
      yours: {
        eyebrow: '04 \u00a0 / \u00a0 Yours',
        heading: '完全归你<span>。</span>',
        body: '通过声明式配置自由调整模型、模式、界面排版、子代理身份与权限边界——也可以直接指挥 Xation 读取、预览并修改自己的配置。',
        cmd: '调整排版与状态栏',
      },
      guide: {
        eyebrow: '05 \u00a0 / \u00a0 下载',
        heading: '前往 GitHub 下载<span>。</span>',
        nightlyLabel: '试用 Nightly <span>→</span>',
        githubLabel: 'GitHub <span>→</span>',
      },
      nightlyWarning: {
        badge: '风险警告',
        title: '不稳定 Nightly 构建',
        body: [
          'v0.1.0 正式版尚未发布。',
          '当前 Nightly 构建直接来自 <code>main</code> 开发分支，未经正式发布测试，可能存在严重缺陷、破坏性变更或数据丢失风险；目前仅提供未签名的 Windows x64 便携包。',
          '运行前请先备份你的 <code>.xation</code> 数据目录。',
        ],
        cancel: '取消',
        confirm: '我已知晓，前往 Nightly <span>→</span>',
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

    for (const [id, key] of [['eip', 'eip'], ['open', 'open'], ['yours', 'yours']]) {
      const section = document.querySelector(`#${id}`)
      if (!section) continue
      const copy = m[key]
      const eyebrow = section.querySelector('.eyebrow')
      if (eyebrow) eyebrow.textContent = copy.eyebrow
      const h2 = section.querySelector('h2')
      if (h2) h2.innerHTML = copy.heading
      const desc = section.querySelector(`#${id}-desc`)
      if (desc) desc.innerHTML = copy.body
    }
    const yoursCmd = document.querySelector('.yours-cmd .cmd-text')
    if (yoursCmd) yoursCmd.textContent = m.yours.cmd

    const guide = document.querySelector('#guide')
    if (guide) {
      const eyebrow = guide.querySelector('.eyebrow')
      if (eyebrow) eyebrow.textContent = m.guide.eyebrow
      const h2 = guide.querySelector('h2')
      if (h2) h2.innerHTML = m.guide.heading
      const nightlyBtn = guide.querySelector('#nightly-btn')
      if (nightlyBtn) nightlyBtn.innerHTML = m.guide.nightlyLabel
      const githubLink = guide.querySelector('#github-link')
      if (githubLink) githubLink.innerHTML = m.guide.githubLabel
    }

    const warning = document.querySelector('#nightly-warning')
    if (warning) {
      const badge = warning.querySelector('#nightly-warning-badge')
      if (badge) badge.textContent = m.nightlyWarning.badge
      const title = warning.querySelector('#nightly-warning-title')
      if (title) title.textContent = m.nightlyWarning.title
      const body = warning.querySelector('#nightly-warning-desc')
      if (body) {
        body.replaceChildren(...m.nightlyWarning.body.map(html => {
          const p = document.createElement('p')
          p.innerHTML = html
          return p
        }))
      }
      const cancel = warning.querySelector('#nightly-cancel')
      if (cancel) cancel.textContent = m.nightlyWarning.cancel
      const confirm = warning.querySelector('#nightly-confirm')
      if (confirm) confirm.innerHTML = m.nightlyWarning.confirm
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
