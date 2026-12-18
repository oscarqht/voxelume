import { concealedEntrance, cottage, switchboard } from './designs.ts'

export const mechanical =
  /(?:button|lever).{0,24}(?:lamp|door|light)|(?:lamp|door|light).{0,24}(?:lever|button)|redstone|retract|piston|secret (entrance|door|passage)|(hidden|concealed) (entrance|door|basement|passage)|moving floor|switchable|controlled light|toggle (lamp|light)|pressure plate|lever.controlled/i
export function questions(text: string, previous = '') {
  const result: { title: string; choices: string[]; reason: string }[] = []
  if (
    (!mechanical.test(text) &&
      !(
        mechanical.test(previous) &&
        /change (the )?(control|activation|timing|access)|switch to (a )?button/i.test(text)
      )) ||
    /you decide|choose for me|ai decides/i.test(text)
  )
    return result
  const context = previous + ' ' + text
  const ask = (title: string, choices: string[], reason: string) =>
    result.push({ title, choices, reason })
  const floor = /floor|basement|cellar/i.test(context)
  if (!/floor|door|entrance|light|lamp|passage|bridge|gate|trap|farm|elevator|stairs/i.test(context))
    ask(
      'What should move or respond?',
      ['Piston door', 'Switched lamp', 'Retractable floor'],
      'A doorway needs just two blocks of headroom.',
    )
  if (!/button|lever|plate|sensor|automatic/i.test(context))
    ask(
      'How should it activate?',
      floor
        ? ['Two buttons · upstairs and basement', 'Lever', 'Pressure plate']
        : ['Lever', 'Button', 'Pressure plate'],
      floor ? 'Keep a way out from below.' : 'A lever holds its state without a timer.',
    )
  if (floor && !/\d+\s*[x×]\s*\d+|whole floor|entire|full.floor/i.test(context))
    ask(
      'How much floor should move?',
      ['Entire 2×6 floor', 'Entire 2×4 floor'],
      'Two opposing piston banks clear the full width.',
    )
  if (/button/i.test(context) && !/toggle|stay|until|pulse|second|timed/i.test(context))
    ask(
      'After a press?',
      ['Toggle until pressed again', 'One second pulse'],
      'A toggle leaves time to cross safely.',
    )
  if (/entrance|passage/i.test(text) && !/conceal|hidden|secret|exposed|visible/i.test(context))
    ask('Where should wiring go?', ['Concealed', 'Exposed'], 'Hide the circuit behind a service wall.')
  return result
}

export function preset(text: string) {
  const request = text.replace(/\nHow should it activate\?: /, ' ')
  if (
    /^(?:build |make )?(?:a )?(?:hidden|secret|concealed) (?:door|entrance|passage)(?: with a)? lever$/i.test(
      request,
    )
  )
    return concealedEntrance()
  if (!mechanical.test(text) || /custom|pulse|timed|automatic|sensor|exposed/i.test(text)) return
  if (
    /castle|tower|modern|large|pool|garden|fireplace|chimney|secret door|ladder|bedroom|rooms|balcony|floating|medieval|timber frame|automatic|stone cottage|mansion/i.test(
      text,
    )
  )
    return
  if (
    /cottage/i.test(text) &&
    /floor/i.test(text) &&
    /button/i.test(text) &&
    /toggle|until|stay/i.test(text) &&
    !/plate|lever/i.test(text)
  ) {
    const size = text.match(/(\d+)\s*[x×]\s*(\d+)/i)
    if (size && size[1] !== '2') return
    return cottage(size ? Number(size[2]) : 6, text.match(/spruce|birch|cherry/i)?.[0].toLowerCase())
  }
  if (
    /^(?:build |make )?(?:a )?(?:redstone |piston |switched )?(?:door|lamp|light)(?: with a)? (lever|button|pressure plate)$/i.test(
      text.replace(/\nHow should it activate\?: /, ' '),
    )
  )
    return switchboard(
      /door/i.test(text),
      /plate/i.test(text) ? 'stone_pressure_plate' : /button/i.test(text) ? 'stone_button' : 'lever',
    )
}

export function interview(prompt: HTMLTextAreaElement) {
  const box = document.createElement('div')
  box.id = 'interview'
  prompt.after(box)
  const answers = new Map<string, string>()
  function clear() {
    box.replaceChildren()
    answers.clear()
  }
  prompt.addEventListener('input', clear)
  function resolve(text: string, previous = ''): string | undefined {
    box.replaceChildren()
    const pending = questions(text, previous).filter((q) => !answers.has(q.title))
    if (!pending.length) return text
    const heading = document.createElement('strong')
    heading.textContent = 'Before we build'
    box.append(heading)
    for (const q of pending) {
      const group = document.createElement('fieldset'),
        title = document.createElement('legend'),
        why = document.createElement('small'),
        custom = document.createElement('input')
      title.textContent = q.title
      why.textContent = 'Recommended: ' + q.choices[0] + '. ' + q.reason
      custom.placeholder = 'Custom answer'
      custom.maxLength = 160
      custom.ariaLabel = q.title + ' Custom answer'
      group.append(title, why)
      const select = (v: string) => {
        if (v.trim()) answers.set(q.title, v.trim())
        else answers.delete(q.title)
        group.querySelectorAll('button').forEach((b) => (b.ariaPressed = String(b.textContent === v)))
      }
      for (const value of [...q.choices, 'Let AI decide']) {
        const option = document.createElement('button')
        option.type = 'button'
        option.textContent = value
        option.onclick = () => {
          custom.value = ''
          select(value === 'Let AI decide' ? q.choices[0] : value)
        }
        group.append(option)
      }
      custom.oninput = () => select(custom.value)
      group.append(custom)
      box.append(group)
    }
    box.scrollIntoView({ block: 'nearest' })
    return
  }
  return {
    clear,
    resolve(text: string, previous = '') {
      const lines = [...answers].map(([title, value]) => {
        return title + ': ' + value
      })
      return resolve([text, ...lines].join('\n'), previous)
    },
  }
}
