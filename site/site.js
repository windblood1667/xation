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

const nightlyDialog = document.querySelector('#nightly-warning')
const nightlyCancel = document.querySelector('#nightly-cancel')
const nightlyConfirm = document.querySelector('#nightly-confirm')
const nightlyTriggers = document.querySelectorAll('[data-open-nightly]')
const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
let nightlyCloseTimer = 0

function openNightlyModal() {
  if (!nightlyDialog || typeof nightlyDialog.showModal !== 'function') return
  clearTimeout(nightlyCloseTimer)
  nightlyDialog.classList.remove('is-closing')
  if (!nightlyDialog.open) nightlyDialog.showModal()
  nightlyCancel?.focus()
}

function closeNightlyModal() {
  if (!nightlyDialog || !nightlyDialog.open) return
  if (prefersReducedMotion.matches) {
    nightlyDialog.classList.remove('is-closing')
    nightlyDialog.close()
    return
  }
  if (nightlyDialog.classList.contains('is-closing')) return
  nightlyDialog.classList.add('is-closing')
  nightlyCloseTimer = window.setTimeout(() => {
    nightlyDialog.classList.remove('is-closing')
    nightlyDialog.close()
  }, 220)
}

for (const trigger of nightlyTriggers) {
  trigger.onclick = openNightlyModal
}

if (nightlyCancel) {
  nightlyCancel.onclick = closeNightlyModal
}

if (nightlyConfirm) {
  nightlyConfirm.onclick = () => {
    clearTimeout(nightlyCloseTimer)
    nightlyDialog?.classList.remove('is-closing')
    nightlyDialog?.close()
  }
}

if (nightlyDialog) {
  nightlyDialog.addEventListener('cancel', event => {
    event.preventDefault()
    closeNightlyModal()
  })
  nightlyDialog.addEventListener('click', event => {
    if (event.target === nightlyDialog) closeNightlyModal()
  })
}

i18n.onChange(() => {
  runDemo(activeCommand)
  renderLayer(activeLayer)
})
