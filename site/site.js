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

const i18n = window.xationI18n
const commands = document.querySelectorAll('.commands button')
const entry = document.querySelector('#entry')
let activeCommand = '/plugins'

function runDemo(command) {
  activeCommand = command
  const examples = i18n.t().examples
  const output = Object.hasOwn(examples, command) && command !== 'unknown' ? examples[command] : examples.unknown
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

const layers = document.querySelectorAll('.layers button')
let activeLayer = 0
function renderLayer(index) {
  activeLayer = index
  const components = i18n.t().architecture.components
  for (const [i, item] of layers.entries()) item.setAttribute('aria-pressed', String(i === index))
  const [name, title, description] = components[index]
  document.querySelector('#component').textContent = name
  document.querySelector('#title').textContent = title
  document.querySelector('#description').textContent = description
}
layers.forEach((button, index) => {
  button.onclick = () => renderLayer(index)
})
renderLayer(0)

const RELEASE_VERSION = '0.1.0'
const REPO_URL = 'https://github.com/windblood1667/xation'
const RELEASES_URL = `${REPO_URL}/releases/latest`

const platformSpec = {
  'darwin-arm64': {
    ext: 'tar.gz',
    cmd: file => `tar -xzf ${file}\nxattr -dr com.apple.quarantine ./xation\n./xation/xation`,
  },
  'darwin-x64': {
    ext: 'tar.gz',
    cmd: file => `tar -xzf ${file}\nxattr -dr com.apple.quarantine ./xation\n./xation/xation`,
  },
  'linux-x64': {
    ext: 'tar.gz',
    cmd: file => `tar -xzf ${file}\n./xation/xation`,
  },
  'windows-x64': {
    ext: 'zip',
    cmd: file => `Expand-Archive ${file} -DestinationPath .\n.\\xation\\xation.exe`,
  },
  source: {
    ext: null,
    cmd: () => `git clone ${REPO_URL}.git\ncd xation && pnpm install\npnpm demo`,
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
  const spec = platformSpec[platform]
  if (!spec.ext) return null
  return preset === 'standard'
    ? `xation-v${RELEASE_VERSION}-${platform}.${spec.ext}`
    : `xation-${preset}-v${RELEASE_VERSION}-${platform}.${spec.ext}`
}

function renderDownload() {
  const guide = i18n.t().guide
  for (const button of presetButtons) {
    button.setAttribute('aria-pressed', String(button.dataset.preset === activePreset))
  }
  for (const button of platformButtons) {
    button.setAttribute('aria-pressed', String(button.dataset.platform === activePlatform))
  }
  presetNote.textContent = guide.presetNotes[activePreset]
  const spec = platformSpec[activePlatform]
  const file = archiveName(activePreset, activePlatform)
  if (file) {
    downloadLink.href = RELEASES_URL
    downloadLink.replaceChildren(guide.downloadLabel(file), Object.assign(document.createElement('span'), { textContent: '→' }))
    snippet.textContent = spec.cmd(file)
  } else {
    downloadLink.href = REPO_URL
    downloadLink.replaceChildren(guide.sourceLabel, Object.assign(document.createElement('span'), { textContent: '→' }))
    snippet.textContent = spec.cmd()
  }
  requirement.textContent = guide.platformNotes[activePlatform]
  copy.textContent = guide.copy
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
  const guide = i18n.t().guide
  try {
    await navigator.clipboard.writeText(snippet.textContent)
    copy.textContent = guide.copied
  } catch {
    const range = document.createRange()
    range.selectNodeContents(snippet)
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    copy.textContent = guide.copyManually
  }
  setTimeout(() => { copy.textContent = i18n.t().guide.copy }, 2500)
}

i18n.onChange(() => {
  runDemo(activeCommand)
  renderLayer(activeLayer)
  renderDownload()
})
