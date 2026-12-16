const stack = document.querySelector('#stack')
stack.onclick = () => {
  const joined = document.querySelector('figure').classList.toggle('stacked')
  stack.setAttribute('aria-pressed', String(joined))
  document.querySelector('#stack-label').textContent = joined ? 'Separate layers' : 'Assemble layers'
}
const examples = {
  '/plugins': ['model-echo     active', 'tool-hub       active', 'session-jsonl  active', 'All three plugins are ready.'],
  '/model': ['Models', 'model-echo  ·  Current', 'Manage providers', 'Enter a model ID or select a provider.'],
  '/storage': ['Session storage', 'session-jsonl  ·  Current', 'session-tree   ·  Available', 'Use /convert to change storage.'],
}
const commands = document.querySelectorAll('.commands button')
for (const button of commands) {
  button.onclick = () => {
    for (const other of commands) other.setAttribute('aria-pressed', String(button === other))
    document.querySelector('#prompt').textContent = button.textContent
    document.querySelector('#result').replaceChildren(...examples[button.textContent].map(text => {
      const row = document.createElement('div')
      row.textContent = text
      return row
    }))
  }
}
commands[0].click()
const copy = document.querySelector('#copy')
copy.onclick = async () => {
  try {
    await navigator.clipboard.writeText('pnpm install\npnpm demo')
    copy.textContent = 'Copied'
  } catch {
    const range = document.createRange()
    range.selectNodeContents(document.querySelector('.snippet code'))
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    copy.textContent = 'Ctrl/Cmd+C'
  }
  setTimeout(() => { copy.textContent = 'Copy' }, 2500)
}
