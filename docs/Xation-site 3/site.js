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
  '/plugins': ['model-echo     active', 'tool-hub       active', 'session-jsonl  active', 'Showing three active plugins.'],
  '/model': ['Models', 'model-echo  ·  Current', 'Manage providers', 'Select a model or enter its ID.'],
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
  ['chat-model', 'Pick your model.', 'Use an OpenAI-compatible or Anthropic plugin. For an offline test, switch to the echo model without changing the conversation loop.'],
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

const systems = document.querySelectorAll('.systems button')
const snippet = document.querySelector('.snippet code')
const copy = document.querySelector('#copy')
systems.forEach((button, index) => {
  button.onclick = () => {
    for (const item of systems) item.setAttribute('aria-pressed', String(item === button))
    snippet.textContent = index ? 'npm install\nnpm run demo' : 'pnpm install\npnpm demo'
    document.querySelector('#requirement').textContent = index ? 'Requires Git Bash on Windows.' : 'Requires pnpm.'
    copy.textContent = 'Copy'
  }
})
systems[0].click()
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
