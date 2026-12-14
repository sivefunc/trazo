const reveal = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue
    entry.target.classList.add('visible')
    reveal.unobserve(entry.target)
  }
})
for (const element of document.querySelectorAll(
  '.reveal, section h2, .lead, .guides, .examples, .commands',
)) {
  element.classList.add('reveal')
  reveal.observe(element)
}

for (const button of document.querySelectorAll('.install, .copy')) {
  const parent = button.parentElement
  const command = parent.querySelector('code')
  const status = parent.querySelector('[role=status]')
  let reset
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(command.textContent)
      status.textContent = 'Copied'
    } catch {
      window.getSelection().selectAllChildren(command)
      status.textContent = 'Selected for copying'
    }
    clearTimeout(reset)
    reset = setTimeout(() => {
      status.textContent = ''
    }, 2000)
  })
}

for (const group of document.querySelectorAll('[role=group]')) {
  const options = group.querySelectorAll('button')
  for (const button of options) {
    button.addEventListener('click', () => {
      for (const option of options) {
        option.setAttribute('aria-pressed', option === button)
        const panel = option.getAttribute('aria-controls')
        if (panel) document.getElementById(panel).hidden = option !== button
      }
    })
  }
}

for (const map of document.querySelectorAll('.map')) {
  map.addEventListener('click', () => {
    const zoom = map.getAttribute('aria-pressed') !== 'true'
    map.setAttribute('aria-pressed', zoom)
  })
}

const commands = document.querySelectorAll('.commands pre code')
const bun = Array.from(commands, (code) => code.textContent)
for (const button of document.querySelectorAll('.commands .tabs button')) {
  button.addEventListener('click', () => {
    commands.forEach((code, index) => {
      code.textContent =
        button.textContent === 'Bun'
          ? bun[index]
          : bun[index].replace('bun add -d', 'npm install -D').replaceAll('bunx', 'npx')
    })
  })
}

const menu = document.querySelector('.menu')
const nav = document.querySelector('nav')
menu.addEventListener('click', () => {
  menu.setAttribute('aria-expanded', menu.getAttribute('aria-expanded') !== 'true')
})
document.addEventListener('click', (event) => {
  if (!menu.contains(event.target)) menu.setAttribute('aria-expanded', 'false')
})
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {
    menu.setAttribute('aria-expanded', 'false')
    menu.focus()
  }
})
nav.addEventListener('focusout', (event) => {
  if (!nav.contains(event.relatedTarget)) menu.setAttribute('aria-expanded', 'false')
})

const motion = matchMedia('(prefers-reduced-motion: no-preference) and (hover: hover)')
for (const button of document.querySelectorAll('.journey button')) {
  const device = button.querySelector('.device')
  let frame
  button.addEventListener('pointermove', (event) => {
    if (!motion.matches) return
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      const box = button.getBoundingClientRect()
      const x = (event.clientX - box.left) / box.width
      const y = (event.clientY - box.top) / box.height
      device.style.setProperty('--yaw', (x - 0.5) * 35 + 'deg')
      device.style.setProperty('--pitch', (0.5 - y) * 25 + 'deg')
    })
  })
  button.addEventListener('pointerleave', () => {
    cancelAnimationFrame(frame)
    device.style.removeProperty('--yaw')
    device.style.removeProperty('--pitch')
  })
}
