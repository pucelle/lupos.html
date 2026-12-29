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
