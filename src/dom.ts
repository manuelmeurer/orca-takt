// Draws the panel and updates it in place, so that a refresh keeps focus, open rows and scroll
// positions. Texts only ever become text nodes: Takt's data is never read as HTML.

type Prop = string | number | boolean | undefined | ((event: Event) => void)
type Props = { key?: string; [name: string]: Prop }
export type View = { tag: string; props: Props; content: string | Child[] }
/** An empty child keeps its place, so that its siblings stay the same elements when it appears. */
export type Child = View | Child[] | null | undefined | false

export function view(tag: string, props: Props = {}, ...content: [string] | Child[]): View {
  const [first] = content
  return { tag, props, content: typeof first === 'string' ? first : (content as Child[]) }
}

type Drawn = { id: string; view: View }
const drawn = new WeakMap<Element, Drawn>()

function identify(children: Child[], prefix = ''): Drawn[] {
  return children.flatMap((child, index) => {
    if (!child)
      return []
    if (Array.isArray(child))
      return identify(child, `${prefix}${index}/`)
    return [{ id: `${prefix}${child.props.key ?? index}:${child.tag}`, view: child }]
  })
}

function setProp(element: Element, name: string, value: Prop): void {
  if (name === 'key')
    return
  if (name.startsWith('on'))
    Object.assign(element, { [name]: value ?? null })
  else if (name === 'value') {
    // The attribute is only the initial text. Writing the text that is there would move the caret.
    const input = element as HTMLInputElement
    if (input.value !== value)
      input.value = String(value ?? '')
  } else if (value === undefined || value === false)
    element.removeAttribute(name)
  else
    element.setAttribute(name, value === true ? '' : String(value))
}

/** Touches only what changed since the last draw, so what the person opened or closed stays so. */
function update(element: Element, next: Drawn): void {
  const last = drawn.get(element)?.view
  const { props, content } = next.view
  for (const name of Object.keys({ ...last?.props, ...props }))
    if (last?.props[name] !== props[name])
      setProp(element, name, props[name])
  if (typeof content === 'string') {
    if (last?.content !== content)
      element.textContent = content
  } else {
    if (typeof last?.content === 'string')
      element.textContent = ''
    drawChildren(element, content)
  }
  drawn.set(element, next)
}

function drawChildren(parent: Element, children: Child[]): void {
  const wanted = identify(children)
  const ids = new Set(wanted.map(({ id }) => id))
  const reusable = new Map<string, Element>()
  for (const element of Array.from(parent.children)) {
    const id = drawn.get(element)?.id
    if (id !== undefined && ids.has(id))
      reusable.set(id, element)
    else
      element.remove()
  }
  wanted.forEach((next, index) => {
    const element = reusable.get(next.id) ?? document.createElement(next.view.tag)
    update(element, next)
    const current = parent.children[index] ?? null
    if (current !== element)
      parent.insertBefore(element, current)
  })
}

export function draw(root: HTMLElement, children: Child[]): void {
  const focused = document.activeElement as HTMLElement | null
  drawChildren(root, children)
  if (!focused || document.activeElement === focused)
    return
  // Moving an element takes its focus, and one that went to another list is drawn anew there.
  const target = focused.isConnected || !focused.id ? focused : document.getElementById(focused.id)
  target?.focus({ preventScroll: true })
}
