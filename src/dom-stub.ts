// The few browser APIs the panel uses, so that its tests run in Node without a dependency.

export class StubElement {
  readonly attributes = new Map<string, string>()
  children: StubElement[] = []
  parent: StubElement | null = null
  onclick: (() => void) | null = null
  onkeydown: ((event: { key: string; preventDefault(): void }) => void) | null = null
  ontoggle: ((event: { currentTarget: StubElement }) => void) | null = null
  private text = ''

  constructor(readonly tag: string, private readonly page: StubDocument) {}

  get textContent(): string {
    return this.text + this.children.map(child => child.textContent).join('')
  }

  set textContent(text: string) {
    this.children = []
    this.text = text
  }

  get isConnected(): boolean {
    return this === this.page.body || (this.parent?.isConnected ?? false)
  }

  get id(): string {
    return this.getAttribute('id') ?? ''
  }

  get open(): boolean {
    return this.attributes.has('open')
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value)
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name)
  }

  remove(): void {
    if (this.parent)
      this.parent.children = this.parent.children.filter(child => child !== this)
    this.parent = null
    if (!this.page.activeElement.isConnected)
      this.page.activeElement = this.page.body
  }

  insertBefore(element: StubElement, before: StubElement | null): void {
    element.remove()
    const index = before ? this.children.indexOf(before) : this.children.length
    this.children.splice(index, 0, element)
    element.parent = this
  }

  focus(): void {
    this.page.activeElement = this
  }

  /** Itself and everything below it that a person could see. */
  visible(): StubElement[] {
    if (this.attributes.has('hidden'))
      return []
    const isClosed = this.tag === 'details' && !this.open
    const shown = isClosed ? this.children.filter(child => child.tag === 'summary') : this.children
    return [this, ...shown.flatMap(child => child.visible())]
  }
}

type Listener = (event?: object) => void

export class StubDocument {
  hidden = false
  readonly body: StubElement = new StubElement('body', this)
  activeElement: StubElement = this.body
  /** What was copied, unless `refusesCopy`. */
  clipboard = ''
  refusesCopy = false
  private readonly listeners = new Map<string, Set<Listener>>()

  createElement(tag: string): StubElement {
    return new StubElement(tag, this)
  }

  getElementById(id: string): StubElement | null {
    return this.body.visible().find(element => element.id === id) ?? null
  }

  addEventListener(name: string, listener: Listener): void {
    this.listeners.set(name, (this.listeners.get(name) ?? new Set()).add(listener))
  }

  removeEventListener(name: string, listener: Listener): void {
    this.listeners.get(name)?.delete(listener)
  }

  emit(name: string, event?: object): void {
    for (const listener of this.listeners.get(name) ?? [])
      listener(event)
  }

  execCommand(name: string): boolean {
    if (this.refusesCopy)
      return false
    const clipboardData = {
      setData: (_type: string, text: string) => {
        this.clipboard = text
      }
    }
    this.emit(name, { clipboardData, preventDefault: () => {} })
    return true
  }
}
