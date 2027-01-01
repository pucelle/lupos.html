import {UpdateQueue} from 'lupos'
import {Component, html, HTMLMaker} from 'lupos.html'
import {describe, it, expect} from 'vitest'
import {hydrateCom} from './utils'


describe('Hydration for component', () => {
	it('hydrates component properties', async () => {
		class Test extends Component {
			prop: string = 'abc'
			override render() {
				return html`<template prop=${this.prop}>Text</template>`
			}
		}

		let {com, compare} = await hydrateCom(Test)
		com.prop = 'def'
		await UpdateQueue.untilComplete()

		compare()
		expect(com.el.getAttribute('prop')).toBe('def')
	})


	it.each(['1234', 'A-_0'])('matches the literal component hash %s', hash => {
		let maker = new HTMLMaker(`<div com="${hash}"></div>`)
		let first = maker.make(undefined).childAt(0) as Element
		expect(first.getAttribute('com')).toBe(hash)
		expect(maker.make([first]).childAt(0)).toBe(first)

		first.setAttribute('com', '5678')
		let replaced = maker.make([first]).childAt(0) as Element
		expect(replaced).not.toBe(first)
		expect(replaced.getAttribute('com')).toBe(hash)
	})


	it('replaces a runtime-selected named host and preserves its projected children', async () => {
		class First extends Component {}
		class Second extends Component {}
		let Selected = First

		class Page extends Component {
			protected override render() {
				return html`<Selected><span>Child</span></Selected>`
			}
		}

		let original: Element
		let child: Element
		let {com} = await hydrateCom(Page, Page, el => {
			original = el.firstElementChild!
			child = el.querySelector('span')!
			expect(original.getAttribute('com')).toBe(First.HydrationHash)
			Selected = Second
		})
		await UpdateQueue.untilComplete()
		expect(com.el.firstElementChild).not.toBe(original!)
		expect(com.el.firstElementChild!.getAttribute('com')).toBe(Second.HydrationHash)
		expect(com.el.querySelector('span')).toBe(child!)
	})


	it('hydrates child component', async () => {
		class Test extends Component {
			override render() {
				return html`<TestChild></TestChild>`
			}
		}

		class TestChild extends Component {
			override render() {
				return html`Child`
			}
		}

		let {com, compare} = await hydrateCom(Test, Test, el => {
			expect(el.getAttribute('com')).toBe(Test.HydrationHash)
			expect(el.firstElementChild!.getAttribute('com')).toBe(TestChild.HydrationHash)
		})
		await UpdateQueue.untilComplete()
		compare()
		expect(com.el.firstElementChild!.getAttribute('com')).toBe(TestChild.HydrationHash)
	})


	it('hydrates child component with tagName specified', async () => {
		class Test extends Component {
			override render() {
				return html`<TestChild tagName="span"></TestChild>`
			}
		}

		class TestChild extends Component {
			override render() {
				return html`Child`
			}
		}

		let {compare} = await hydrateCom(Test)
		await UpdateQueue.untilComplete()
		compare()
	})


	it('rebuilds only the sidebar contents when its projection marker is stale', async () => {
		class Sidebar extends Component {
			declare static tagName: 'nav'
		}

		class Page extends Component {
			label = 'Stories'

			protected render() {
				return html`<Sidebar><ul><li>${this.label}</li></ul></Sidebar><main>Article</main>`
			}
		}

		let sidebar: Element
		let article: Element

		let {com} = await hydrateCom(Page, Page, el => {
			sidebar = el.querySelector('nav')!
			article = el.querySelector('main')!
			expect(sidebar.firstChild!.nodeType).toBe(Node.COMMENT_NODE)
			sidebar.firstChild!.textContent = 'old-marker'
		})

		com.label = 'Updated stories'
		await UpdateQueue.untilComplete()

		expect(com.el.querySelector('nav')).toBe(sidebar!)
		expect(com.el.querySelector('main')).toBe(article!)
		expect(sidebar!.querySelectorAll('ul')).toHaveLength(1)
		expect(sidebar!.textContent).toBe('Updated stories')
	})



	it.each(['nested', 'missing end', 'misplaced', 'nested slot'])('rebuilds only a projection with a %s marker', async mismatch => {
		class Group extends Component {}

		class Page extends Component {
			selected = ''

			protected override render() {
				let labels = ['All', 'Campfires', 'Buffs']
				return html`
					<Group>
						${labels.map(label => html`<button @click=${() => this.selected = label}>${label}</button>`)}
					</Group>
					<main>${this.selected}</main>
				`
			}
		}

		let group: Element
		let article: Element
		let original: Element
		let {com} = await hydrateCom(Page, Page, el => {
			group = el.firstElementChild!
			article = el.lastElementChild!
			let start = group.firstChild!
			let end = group.lastChild!
			let button = group.querySelector('button')!
			original = button

			// An older build reused the current projection ID inside each button.
			if (mismatch === 'nested') {
				button.prepend(document.createComment(start.textContent!))
				start.textContent = end.textContent
				end.textContent = 'old-end'
			}
			else if (mismatch === 'missing end') {
				end.textContent = 'old-end'
			}
			else if (mismatch === 'misplaced') {
				group.prepend(document.createComment('old-start'))
			}
			else {
				let slot = document.createElement('slot')
				slot.append(start.cloneNode(), end.cloneNode())
				button.setAttribute('com', 'nested')
				button.append(slot)
				start.textContent = 'old-start'
			}
		})

		await UpdateQueue.untilComplete()
		expect(com.el.firstElementChild).toBe(group!)
		expect(com.el.lastElementChild).toBe(article!)
		expect(group!.querySelectorAll('button')).toHaveLength(3)
		expect(group!.firstElementChild).not.toBe(original!)
		expect(group!.querySelector('button button')).toBeNull()
		let last = group!.lastElementChild as HTMLButtonElement
		last.click()
		await UpdateQueue.untilComplete()
		expect(article!.textContent).toBe('Buffs')
	})

	it('hydrates <slot>', async () => {
		class Parent extends Component {
			protected render() {
				return html`<Child>projected content</Child>`
			}
		}
		
		class Child extends Component {
			protected render() {
				return html`<div><slot /></div>`
			}
		}

		let {com, compare} = await hydrateCom(Parent)
		await UpdateQueue.untilComplete()

		compare()
		expect(com.el.firstElementChild!.firstElementChild!.textContent).toBe('projected content')
	})
})
