const wave = document.querySelector('#wave')
const group = document.createElementNS(wave.namespaceURI, 'g')
for (let index = 0; index < 46; index++) {
  const curve = document.createElementNS(wave.namespaceURI, 'path')
  const offset = index * 4
  curve.setAttribute('d', `M-20 ${140+offset} C210 ${530-offset*1.4} 260 ${80+offset*2} 560 423 S1150 ${-20+offset*2} 1330 ${248+offset} S1550 ${270-offset} 1640 ${95+offset}`)
  curve.setAttribute('opacity', String(.28 + .38*Math.sin(index/46*Math.PI)))
  group.append(curve)
}
wave.append(group)

const examples = {
  '/plugins': ['model-router   active', 'model-openai   active', 'tool-hub       active', 'session-jsonl  active', 'Showing four active plugins.'],
  '/model': ['Models', 'auto · chat-completions · anthropic · echo', 'Manage providers', 'Select a model or switch protocol.'],
  '/storage': ['Session storage', 'session-jsonl  ·  Current', 'session-tree   ·  Available', 'Use /convert to change storage.'],
  '/help': ['/plugins  Show active plugins', '/model    Choose a model', '/storage  Inspect session storage', 'Try a command below.'],
}
const commands = document.querySelectorAll('.commands button')
const entry = document.querySelector('#entry')
function runDemo(command) {
  const output = Object.hasOwn(examples, command) ? examples[command] : ['Unknown demo command. Try /help.']
  for (const button of commands) button.setAttribute('aria-pressed', String(button.textContent === command))
  document.querySelector('#prompt').textContent = command
  document.querySelector('#result').replaceChildren(...output.map((text, index) => {
    const row = document.createElement('div')
    row.style.animationDelay = `${index*60}ms`
    row.textContent = text
    return row
  }))
  entry.value = ''
}
for (const button of commands) button.onclick = () => runDemo(button.textContent)
document.querySelector('#command').onsubmit = event => {
  event.preventDefault()
  runDemo(entry.value.trim() || '/help')
}
runDemo('/plugins')

const components = [
  ['chat-model', 'Pick your model.', 'Route OpenAI-compatible, Anthropic, and offline echo backends behind one model router, and switch protocols without touching the conversation loop.'],
  ['tool', 'Connect your tools.', 'One tool hub brings file operations and MCP servers into the same conversation. Each plugin runs in its own process.'],
  ['session', 'Keep a history or branch it.', 'Start with linear storage. Install tree storage to branch a conversation, then use /convert to move between formats.'],
  ['chat-loop', 'Decide how a turn works.', 'The loop plugin decides when to call tools and continue a turn. The Go core handles dependencies and processes, not agent behavior.'],
]
const layers = document.querySelectorAll('.layers button')
layers.forEach((button, index) => {
  button.onclick = () => {
    for (const item of layers) item.setAttribute('aria-pressed', String(item === button))
    const [name, title, description] = components[index]
    document.querySelector('#component').textContent = name
    document.querySelector('#title').textContent = title
    document.querySelector('#description').textContent = description
  }
})
layers[0].click()

const RELEASE_VERSION = '0.1.0'
const REPO_URL = 'https://github.com/windblood1667/xation'
const RELEASES_URL = `${REPO_URL}/releases/latest`

const presetMeta = {
  standard: 'OpenAI-compatible model, full default toolset, and linear JSONL sessions.',
  anthropic: 'Anthropic Claude model, full default toolset, and linear JSONL sessions.',
  full: 'OpenAI, Anthropic, and Echo backends side by side via model-router, plus tree sessions and usage calendar.',
  echo: 'Zero-config offline echo model. Try Xation immediately with no API key.',
}

const platformMeta = {
  'darwin-arm64': {
    ext: 'tar.gz',
    cmd: file => `tar -xzf ${file}\nxattr -dr com.apple.quarantine ./xation\n./xation/xation`,
    note: 'Unsigned preview binary: run xattr once to clear macOS Gatekeeper quarantine. Verify checksum with SHA256SUMS.txt.',
  },
  'darwin-x64': {
    ext: 'tar.gz',
    cmd: file => `tar -xzf ${file}\nxattr -dr com.apple.quarantine ./xation\n./xation/xation`,
    note: 'Unsigned preview binary: run xattr once to clear macOS Gatekeeper quarantine. Verify checksum with SHA256SUMS.txt.',
  },
  'linux-x64': {
    ext: 'tar.gz',
    cmd: file => `tar -xzf ${file}\n./xation/xation`,
    note: 'Includes bundled Node.js runtime. Verify checksum with SHA256SUMS.txt.',
  },
  'windows-x64': {
    ext: 'zip',
    cmd: file => `Expand-Archive ${file} -DestinationPath .\n.\\xation\\xation.exe`,
    note: 'Unsigned preview binary: if SmartScreen prompts, choose "More info → Run anyway". Verify checksum with SHA256SUMS.txt.',
  },
  source: {
    ext: null,
    cmd: () => `git clone ${REPO_URL}.git\ncd xation && pnpm install\npnpm demo`,
    note: 'Requires Node.js 24+, pnpm, and Go 1.27+ (or Go 1.24+ to auto-download 1.27). On Windows Git Bash, use npm install && npm run demo.',
  },
}

let activePreset = 'standard'
let activePlatform = 'darwin-arm64'

const presetButtons = document.querySelectorAll('.presets button')
const platformButtons = document.querySelectorAll('.systems button')
const presetNote = document.querySelector('#preset-note')
const downloadLink = document.querySelector('#download')
const snippet = document.querySelector('.snippet code')
const requirement = document.querySelector('#requirement')
const copy = document.querySelector('#copy')

function archiveName(preset, platform) {
  const meta = platformMeta[platform]
  if (!meta.ext) return null
  return preset === 'standard'
    ? `xation-v${RELEASE_VERSION}-${platform}.${meta.ext}`
    : `xation-${preset}-v${RELEASE_VERSION}-${platform}.${meta.ext}`
}

function renderDownload() {
  for (const button of presetButtons) {
    button.setAttribute('aria-pressed', String(button.dataset.preset === activePreset))
  }
  for (const button of platformButtons) {
    button.setAttribute('aria-pressed', String(button.dataset.platform === activePlatform))
  }
  presetNote.textContent = presetMeta[activePreset]
  const meta = platformMeta[activePlatform]
  const file = archiveName(activePreset, activePlatform)
  if (file) {
    downloadLink.href = RELEASES_URL
    downloadLink.replaceChildren(`Download ${file} `, Object.assign(document.createElement('span'), { textContent: '→' }))
    snippet.textContent = meta.cmd(file)
  } else {
    downloadLink.href = REPO_URL
    downloadLink.replaceChildren('View source on GitHub ', Object.assign(document.createElement('span'), { textContent: '→' }))
    snippet.textContent = meta.cmd()
  }
  requirement.textContent = meta.note
  copy.textContent = 'Copy'
}

for (const button of presetButtons) {
  button.onclick = () => {
    activePreset = button.dataset.preset
    renderDownload()
  }
}
for (const button of platformButtons) {
  button.onclick = () => {
    activePlatform = button.dataset.platform
    renderDownload()
  }
}
renderDownload()

copy.onclick = async () => {
  try {
    await navigator.clipboard.writeText(snippet.textContent)
    copy.textContent = 'Copied'
  } catch {
    const range = document.createRange()
    range.selectNodeContents(snippet)
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    copy.textContent = 'Copy manually'
  }
  setTimeout(() => { copy.textContent = 'Copy' }, 2500)
}
